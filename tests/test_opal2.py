"""Opal 8.2: asks, the screen bank, quizzes, activity, focus, the shared log, the last ping."""
import os
import sys
import tempfile
import time
import unittest

if "DATABASE_URL" not in os.environ:
    os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(tempfile.mkdtemp(), 'opal2.db')}"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as server  # noqa: E402
import db  # noqa: E402


class Opal2(unittest.TestCase):
    def setUp(self):
        server._hits.clear()
        self.c = server.app.test_client()
        d = self.c.post("/api/family", json={"family": "Bank Test", "name": "Mum", "emoji": "👩"}).get_json()
        self.mum, self.mum_id = {"Authorization": f"Bearer {d['token']}"}, d["me"]["id"]
        code = self.c.post("/api/invite", headers=self.mum, json={"role": "child"}).get_json()["code"]
        k = self.c.post("/api/join", json={"code": code, "name": "Sam", "emoji": "🧒"}).get_json()
        self.kid, self.kid_id = {"Authorization": f"Bearer {k['token']}"}, k["me"]["id"]

    def bonus(self):
        return sum(r["minutes"] for r in db.many(db.select(db.bonus).where(db.bonus.c.member_id == self.kid_id)))

    def test_time_ask_and_grace(self):
        r = self.c.post("/api/opal/asks", headers=self.kid, json={"kind": "time", "minutes": 20, "reason": "Finishing homework"})
        self.assertEqual(r.status_code, 200, r.get_json())
        aid = r.get_json()["id"]
        self.assertEqual(self.c.post(f"/api/opal/asks/{aid}", headers=self.kid, json={"ok": True}).status_code, 403)
        self.assertEqual(self.c.get("/api/opal/asks", headers=self.mum).get_json()["asks"][0]["reason"], "Finishing homework")
        self.assertEqual(self.c.post(f"/api/opal/asks/{aid}", headers=self.mum, json={"ok": True}).get_json()["minutes"], 20)
        self.assertEqual(self.bonus(), 20)
        self.assertEqual(self.c.post(f"/api/opal/asks/{aid}", headers=self.mum, json={"ok": True}).status_code, 404)   # answered once
        self.assertEqual(self.c.post("/api/opal/grace", headers=self.kid).status_code, 200)
        self.assertEqual(self.c.post("/api/opal/grace", headers=self.kid).status_code, 400)                          # once a day
        self.assertEqual(self.bonus(), 30)
        self.c.post("/api/opal/settings", headers=self.mum, json={"grace": False, "asks": False})
        self.assertEqual(self.c.post("/api/opal/asks", headers=self.kid, json={"kind": "time", "minutes": 10}).status_code, 400)
        log = [i["text"] for i in self.c.get("/api/opal/audit", headers=self.kid).get_json()["items"]]
        self.assertTrue(any("said yes" in t for t in log) and any("turned off" in t for t in log), log)

    def test_reading_bank_and_spend(self):
        aid = self.c.post("/api/opal/asks", headers=self.kid, json={"kind": "reading", "minutes": 40, "note": "Matilda"}).get_json()["id"]
        self.c.post(f"/api/opal/asks/{aid}", headers=self.mum, json={"ok": True})
        b = self.c.get("/api/opal/bank", headers=self.kid).get_json()
        self.assertEqual(b["balance"], 20)
        self.assertEqual(self.c.post("/api/opal/bank/spend", headers=self.kid, json={"minutes": 30}).status_code, 400)
        self.assertEqual(self.c.post("/api/opal/bank/spend", headers=self.kid, json={"minutes": 15}).get_json()["balance"], 5)
        self.assertEqual(self.bonus(), 15)
        self.assertEqual(self.c.post("/api/opal/asks", headers=self.kid, json={"kind": "homework", "image": "nope"}).status_code, 400)

    def test_quiz_pays_once_correct(self):
        q = self.c.post("/api/opal/quiz", headers=self.kid, json={"subject": "maths"}).get_json()
        self.assertEqual(len(q["questions"]), 3)
        t = db.meta.tables["opal_quizzes"]
        row = db.one(db.select(t).where(t.c.id == q["id"]))
        import json
        answers = json.loads(row["answers"])
        r = self.c.post(f"/api/opal/quiz/{q['id']}", headers=self.kid, json={"answers": answers}).get_json()
        self.assertEqual((r["score"], r["minutes"]), (3, 15))
        self.assertEqual(self.c.post(f"/api/opal/quiz/{q['id']}", headers=self.kid, json={"answers": answers}).status_code, 404)

    def test_activity_tags_and_digest(self):
        day = server.kid_today(db.one(db.select(db.members).where(db.members.c.id == self.kid_id)))
        for pkg, label, cat, sec in (("com.google.android.apps.docs", "Docs", "play", 1800), ("com.zhiliaoapp.musically", "TikTok", "watch", 1800), ("com.canva.editor", "Canva", "play", 1200)):
            db.run(db.insert(db.screentime).values(member_id=self.kid_id, day=day, pkg=pkg, label=label, cat=cat, sec=sec, updated=time.time()))
        a = self.c.get(f"/api/opal/activity?member={self.kid_id}", headers=self.mum).get_json()
        badges = {x["label"]: x["badge"] for x in a["today"]["apps"]}
        self.assertEqual(badges, {"Docs": "productive", "TikTok": "passive", "Canva": "creative"})
        self.assertEqual(a["today"]["score"], 62)
        self.assertEqual(len(a["digest"]), 3)
        self.assertTrue(a["prompt"])
        self.assertEqual(self.c.get(f"/api/opal/activity?member={self.mum_id}", headers=self.kid).status_code, 404)

    def test_focus_and_last_ping(self):
        self.assertEqual(self.c.post("/api/opal/focus", headers=self.kid, json={"minutes": 30}).status_code, 200)
        self.assertGreater(self.c.get("/api/opal/settings", headers=self.mum).get_json()["focus_until"], time.time())
        for _ in range(2):
            self.c.post("/api/location", headers=self.kid, json={"lat": 51.5, "lng": -0.12, "acc": 10, "battery": 3})
        log = [i["text"] for i in self.c.get("/api/opal/audit", headers=self.mum).get_json()["items"]]
        self.assertEqual(sum("Low-battery" in t for t in log), 1, log)


if __name__ == "__main__":
    unittest.main()
