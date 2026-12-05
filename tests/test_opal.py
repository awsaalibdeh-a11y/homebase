"""Opal: smart routines, reminders, the weekly report and the assistant (with the AI faked)."""
import json
import os
import sys
import tempfile
import time
import unittest
from unittest import mock

if "DATABASE_URL" not in os.environ:
    os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(tempfile.mkdtemp(), 'opal.db')}"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as server  # noqa: E402
import db  # noqa: E402


class Opal(unittest.TestCase):
    def setUp(self):
        server._hits.clear()
        self.c = server.app.test_client()
        d = self.c.post("/api/family", json={"family": "Opal Test", "name": "Mum", "emoji": "👩"}).get_json()
        self.mum, self.mum_id = {"Authorization": f"Bearer {d['token']}"}, d["me"]["id"]
        code = self.c.post("/api/invite", headers=self.mum, json={"role": "child"}).get_json()["code"]
        k = self.c.post("/api/join", json={"code": code, "name": "Sam", "emoji": "🧒"}).get_json()
        self.kid, self.kid_id = {"Authorization": f"Bearer {k['token']}"}, k["me"]["id"]
        self.c.post("/api/places", headers=self.mum, json={"name": "School", "emoji": "🏫", "lat": 51.5, "lng": -0.12, "radius": 150})
        self.school = next(p for p in self.c.get("/api/family", headers=self.mum).get_json().get("places", []) or [{"id": 0}] if p.get("name") == "School") if False else None
        rows = db.many(db.select(db.places).where(db.places.c.name == "School"))
        self.school = rows[-1]["id"]

    def chat(self):
        return [m["body"] for m in self.c.get("/api/messages", headers=self.mum).get_json()["messages"]]

    def test_arrival_routine_pauses_games(self):
        r = self.c.post("/api/routines", headers=self.mum, json={"trigger": {"kind": "arrive", "member": self.kid_id, "place": self.school},
                                                                   "action": {"kind": "pause_games", "member": self.kid_id, "minutes": 60}})
        self.assertEqual(r.status_code, 200, r.get_json())
        self.assertIn("arrives at School", r.get_json()["name"])
        self.assertEqual(self.c.post("/api/routines", headers=self.kid, json={}).status_code, 403)       # parents only
        self.c.post("/api/location", headers=self.kid, json={"lat": 51.5001, "lng": -0.1201, "acc": 10, "battery": 50})
        blocks = db.many(db.select(db.blocks).where(db.blocks.c.member_id == self.kid_id))
        self.assertTrue(any("roblox" in (b["key"] or "").lower() for b in blocks))
        self.assertTrue(any("Routine ran" in b for b in self.chat()))
        lst = self.c.get("/api/routines", headers=self.kid).get_json()["routines"]
        self.assertEqual(lst[0]["runs"], 1)

    def test_bad_routines_are_refused(self):
        self.assertEqual(self.c.post("/api/routines", headers=self.mum, json={"trigger": {"kind": "time", "at": "25:00", "days": [0]}, "action": {"kind": "message", "text": "hi"}}).status_code, 400)
        self.assertEqual(self.c.post("/api/routines", headers=self.mum, json={"trigger": {"kind": "time", "at": "21:30", "days": [0]}, "action": {"kind": "lock", "member": self.mum_id, "minutes": 30}}).status_code, 400)

    def test_time_routine_and_toggle(self):
        import datetime
        now = datetime.datetime.utcnow()
        r = self.c.post("/api/routines", headers=self.mum, json={"trigger": {"kind": "time", "at": now.strftime("%H:%M"), "days": list(range(7))},
                                                                   "action": {"kind": "lock", "member": self.kid_id, "minutes": 30}}).get_json()
        server._house["at"] = 0; server.housekeeping()
        self.assertIsNotNone(server.active_lock(db.one(db.select(db.members).where(db.members.c.id == self.kid_id))))
        self.c.post(f"/api/routines/{r['id']}", headers=self.mum, json={"enabled": False})
        self.assertFalse(self.c.get("/api/routines", headers=self.mum).get_json()["routines"][0]["enabled"])
        self.assertEqual(self.c.delete(f"/api/routines/{r['id']}", headers=self.mum).status_code, 200)

    def test_reminders(self):
        self.assertEqual(self.c.post("/api/reminders", headers=self.kid, json={"member": self.mum_id, "text": "x", "at": time.time() + 60}).status_code, 400)  # a child only reminds themselves
        self.assertEqual(self.c.post("/api/reminders", headers=self.mum, json={"member": self.kid_id, "text": "Practise piano", "at": time.time() + 1}).status_code, 200)
        self.assertEqual(len(self.c.get("/api/reminders", headers=self.kid).get_json()["reminders"]), 1)
        time.sleep(1.1); server._house["at"] = 0; server.housekeeping()
        self.assertEqual(len(self.c.get("/api/reminders", headers=self.kid).get_json()["reminders"]), 0)
        self.assertTrue(any("Practise piano" in b for b in [m["body"] for m in self.c.get(f"/api/messages?with={self.mum_id}", headers=self.kid).get_json()["messages"]]))

    def test_weekly_report(self):
        day = time.strftime("%Y-%m-%d", time.gmtime())
        self.c.post("/api/screentime", headers=self.kid, json={"day": day, "apps": [{"pkg": "com.roblox.client", "label": "Roblox", "cat": "play", "sec": 1800}]})
        d = self.c.get("/api/report?live=1", headers=self.mum).get_json()
        self.assertEqual(d["screen"][str(self.kid_id)]["total"], 1800)
        self.assertTrue(d["highlights"])
        kid_view = self.c.get("/api/report?live=1", headers=self.kid).get_json()
        self.assertEqual(list(kid_view["screen"].keys()), [str(self.kid_id)])

    def test_assistant_answers_and_acts(self):
        fake = mock.Mock(); fake.json.return_value = {"choices": [{"message": {"content": json.dumps({"answer": "Sam is at School.", "actions": [
            {"type": "reminder", "member": self.kid_id, "text": "Bring PE kit", "at": time.strftime("%Y-%m-%d %H:%M", time.gmtime(time.time() + 3600))},
            {"type": "job", "member": self.kid_id, "title": "Feed the cat", "points": 10}]})}}]}
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": "sk-test"}), mock.patch("opal.requests.post", return_value=fake) as p:
            r = self.c.post("/api/opal/ask", headers=self.mum, json={"q": "Where is Sam? Remind him about PE kit and give him a job to feed the cat"}).get_json()
        self.assertEqual(r["answer"], "Sam is at School.")
        self.assertEqual(len(r["done"]), 2)
        self.assertIn("Sam", p.call_args.kwargs["json"]["messages"][1]["content"])
        self.assertTrue(any(c["title"] == "Feed the cat" for c in self.c.get("/api/chores", headers=self.mum).get_json()["chores"]))
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": ""}):
            self.assertEqual(self.c.post("/api/opal/ask", headers=self.mum, json={"q": "hi"}).status_code, 503)

    def test_password_signin_same_account_for_30_days(self):
        u = "mum" + str(int(time.time() * 1000) % 100000)
        self.assertEqual(self.c.post("/api/signin/setup", headers=self.mum, json={"username": u, "password": "short"}).status_code, 400)
        self.assertEqual(self.c.post("/api/signin/setup", headers=self.mum, json={"username": u, "password": "longenough1"}).status_code, 200)
        self.assertEqual(self.c.post("/api/signin/setup", headers=self.kid, json={"username": u, "password": "longenough1"}).status_code, 409)
        self.assertEqual(self.c.post("/api/signin/login", json={"username": u, "password": "wrongpass1"}).status_code, 401)
        r = self.c.post("/api/signin/login", json={"username": u.upper(), "password": "longenough1", "device": "Tablet"}).get_json()
        tab = {"Authorization": f"Bearer {r['token']}"}
        self.assertEqual(self.c.get("/api/me", headers=tab).get_json()["me"]["id"], self.mum_id)
        st = self.c.get("/api/signin", headers=self.mum).get_json()
        self.assertEqual(st["username"], u); self.assertEqual(len(st["devices"]), 1)
        self.assertEqual(self.c.get("/api/devices", headers=self.mum).get_json()["devices"], [])            # not a "computer"
        db.run(db.update(db.devices).where(db.devices.c.kind == "signin").values(created=time.time() - 31 * 86400))
        self.assertEqual(self.c.get("/api/me", headers=tab).status_code, 401)                               # 30 days later it asks again

    def test_parent_gets_link_code_for_child_and_named_download(self):
        code = self.c.post("/api/devices/code", headers=self.mum, json={"member": self.kid_id}).get_json()["code"]
        row = db.one(db.select(db.pair_codes).where(db.pair_codes.c.code == code))
        self.assertEqual(row["member_id"], self.kid_id)
        self.assertEqual(self.c.post("/api/devices/code", headers=self.kid, json={"member": self.mum_id}).status_code, 403)
        r = self.c.get("/download/windows?c=" + code)
        self.assertIn(f"Opal-{code}.exe", r.headers.get("Content-Disposition", ""))

    def test_parent_sees_childs_computers_but_child_cannot_see_parents(self):
        code = self.c.post("/api/devices/code", headers=self.mum, json={"member": self.kid_id}).get_json()["code"]
        self.c.post("/api/devices/claim", json={"code": code, "name": "Sam's PC"})
        names = [d["name"] for d in self.c.get(f"/api/devices?member={self.kid_id}", headers=self.mum).get_json()["devices"]]
        self.assertIn("Sam's PC", names)
        self.assertEqual(self.c.get(f"/api/devices?member={self.mum_id}", headers=self.kid).status_code, 403)

    def test_waves_and_the_daily_question(self):
        self.assertEqual(self.c.post("/api/opal/wave", headers=self.mum, json={"to": self.kid_id, "emoji": "🤗"}).status_code, 200)
        self.assertEqual(self.c.post("/api/opal/wave", headers=self.mum, json={"to": self.mum_id}).status_code, 400)
        q = self.c.get("/api/opal/question", headers=self.kid).get_json()
        self.assertTrue(q["question"]); self.assertFalse(q["answered"]); self.assertEqual(q["answers"], [])
        self.c.post("/api/opal/question", headers=self.mum, json={"text": "Pizza night"})
        self.assertEqual(self.c.get("/api/opal/question", headers=self.kid).get_json()["answers"], [], "answers stay hidden until you answer")
        r = self.c.post("/api/opal/question", headers=self.kid, json={"text": "Football"}).get_json()
        self.assertEqual(r["streak"], 1)
        self.assertEqual(len(self.c.get("/api/opal/question", headers=self.kid).get_json()["answers"]), 2)

    def test_medical_id_and_challenges(self):
        r = self.c.post("/api/opal/medical", headers=self.mum, json={"member": self.kid_id, "blood": "O+", "allergies": "Peanuts", "junk": "x"})
        self.assertEqual(r.status_code, 200); self.assertNotIn("junk", r.get_json()["data"])
        self.assertEqual(self.c.post("/api/opal/medical", headers=self.kid, json={"member": self.mum_id, "blood": "A"}).status_code, 403)
        people = {p["member"]: p for p in self.c.get("/api/opal/medical", headers=self.kid).get_json()["people"]}
        self.assertEqual(people[self.kid_id]["data"]["allergies"], "Peanuts")
        cid = self.c.post("/api/opal/challenges", headers=self.mum, json={"title": "Read 20 min", "emoji": "📚", "days": 1, "points": 15}).get_json()["id"]
        r = self.c.post(f"/api/opal/challenges/{cid}/check", headers=self.kid).get_json()
        self.assertTrue(r["checked"]); self.assertEqual(r["count"], 1)
        ch = self.c.get("/api/opal/challenges", headers=self.mum).get_json()["challenges"][0]
        self.assertTrue(ch["active"]); self.assertEqual(len(ch["checks"][str(self.kid_id)]), 1)
        self.assertTrue(any("finished the challenge" in b for b in self.chat()))
        self.assertEqual(server.balances(db.one(db.select(db.members).where(db.members.c.id == self.kid_id))["family_id"]).get(self.kid_id), 15, "points paid once")
        self.assertFalse(self.c.post(f"/api/opal/challenges/{cid}/check", headers=self.kid).get_json()["checked"], "tapping again undoes today")
        self.assertEqual(self.c.delete(f"/api/opal/challenges/{cid}", headers=self.kid).status_code, 403)
        self.assertEqual(self.c.delete(f"/api/opal/challenges/{cid}", headers=self.mum).status_code, 200)

    def test_calendar_repeats_clashes_and_profiles(self):
        import datetime
        now = time.time()
        t0 = now + 86400
        r = self.c.post("/api/opal/plans", headers=self.mum, json={"title": "Football", "emoji": "⚽", "start": t0, "end": t0 + 3600, "who": [self.kid_id],
                                                                   "repeat": "weekly", "category": "sport", "location": "Park", "remind": 30}).get_json()
        pid = r["id"]; self.assertEqual(r["clashes"], [])
        ev = self.c.get(f"/api/opal/calendar?from={now}&to={now + 28.5 * 86400}&tz=0", headers=self.kid).get_json()["events"]
        foot = [e for e in ev if e["id"] == pid]
        self.assertEqual(len(foot), 4); self.assertEqual(foot[1]["start"] - foot[0]["start"], 7 * 86400); self.assertEqual(foot[0]["end"] - foot[0]["start"], 3600)
        self.assertEqual(foot[0]["location"], "Park"); self.assertEqual(foot[0]["who"], [self.kid_id])
        later = self.c.get(f"/api/opal/calendar?from={now + 60 * 86400}&to={now + 90 * 86400}&tz=0", headers=self.kid).get_json()["events"]
        self.assertTrue(any(e["id"] == pid for e in later), "a repeating plan shows months later")
        c = self.c.post("/api/opal/plans", headers=self.mum, json={"title": "Dentist", "start": t0 + 1800, "end": t0 + 5400, "who": [self.kid_id]}).get_json()
        self.assertEqual(c["clashes"][0]["id"], pid)
        self.assertEqual(self.c.post(f"/api/opal/plans/{pid}", headers=self.mum, json={"skip": foot[1]["start"]}).status_code, 200)
        ev = self.c.get(f"/api/opal/calendar?from={now}&to={now + 28.5 * 86400}&tz=0", headers=self.kid).get_json()["events"]
        self.assertEqual(len([e for e in ev if e["id"] == pid]), 3, "just that one date skipped")
        self.assertEqual(self.c.post(f"/api/opal/plans/{pid}", headers=self.kid, json={"title": "x", "start": t0}).status_code, 403)
        self.assertEqual(self.c.post("/api/opal/plans", headers=self.mum, json={"title": "Bad", "start": t0, "end": t0 - 10}).status_code, 400)
        self.assertEqual(self.c.delete(f"/api/opal/plans/{pid}", headers=self.mum).status_code, 200)
        # profiles: parents see, ID masked, no card numbers, date of birth feeds birthdays
        r = self.c.post("/api/opal/profiles", headers=self.mum, json={"member": self.kid_id, "full_name": "Sam Rivers", "dob": "2015-03-09", "id_number": "1234567890"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.c.post("/api/opal/profiles", headers=self.mum, json={"member": self.kid_id, "notes": "card 4111 1111 1111 1111"}).status_code, 400)
        self.assertEqual(self.c.post("/api/opal/profiles", headers=self.kid, json={"member": self.mum_id, "full_name": "x"}).status_code, 403)
        p = {x["member"]: x for x in self.c.get("/api/opal/profiles", headers=self.mum).get_json()["profiles"]}
        self.assertEqual(p[self.kid_id]["data"]["id_number"], "••••••7890")
        self.assertEqual(self.c.get(f"/api/opal/profiles/{self.kid_id}/id", headers=self.mum).get_json()["id_number"], "1234567890")
        kidview = self.c.get("/api/opal/profiles", headers=self.kid).get_json()["profiles"]
        self.assertEqual([x["member"] for x in kidview], [self.kid_id], "a child sees only their own")
        self.assertEqual(self.c.get(f"/api/opal/profiles/{self.mum_id}/id", headers=self.kid).status_code, 404)
        self.c.post("/api/opal/profiles", headers=self.mum, json={"member": self.kid_id, "full_name": "Sam Rivers", "dob": "2015-03-09", "id_number": "••••••7890"})
        self.assertEqual(self.c.get(f"/api/opal/profiles/{self.kid_id}/id", headers=self.mum).get_json()["id_number"], "1234567890", "masked value kept the real one")
        kid = next(m for m in self.c.get("/api/family", headers=self.mum).get_json()["members"] if m["id"] == self.kid_id)
        self.assertEqual(kid["birthday"], "03-09")

if __name__ == "__main__":
    unittest.main()
