"""Opal 8.3: phone protections, device reports, proposals, contract, bounties, tiers, presets, watch links, freeze, wishes."""
import os
import sys
import tempfile
import time
import unittest

if "DATABASE_URL" not in os.environ:
    os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(tempfile.mkdtemp(), 'opal3.db')}"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as server  # noqa: E402
import db  # noqa: E402


class Opal3(unittest.TestCase):
    def setUp(self):
        server._hits.clear()
        self.c = server.app.test_client()
        d = self.c.post("/api/family", json={"family": "Guard Test", "name": "Mum", "emoji": "👩"}).get_json()
        self.mum, self.mum_id = {"Authorization": f"Bearer {d['token']}"}, d["me"]["id"]
        code = self.c.post("/api/invite", headers=self.mum, json={"role": "child"}).get_json()["code"]
        k = self.c.post("/api/join", json={"code": code, "name": "Sam", "emoji": "🧒"}).get_json()
        self.kid, self.kid_id = {"Authorization": f"Bearer {k['token']}"}, k["me"]["id"]

    def log(self):
        return [i["text"] for i in self.c.get("/api/opal/audit", headers=self.mum).get_json()["items"]]

    def test_guard_and_reports(self):
        self.assertEqual(self.c.post("/api/opal/guard", headers=self.kid, json={"shield": "strict"}).status_code, 403)
        g = self.c.post("/api/opal/guard", headers=self.mum, json={"shield": "balanced", "sabbath": {"on": True, "day": 5}, "bogus": 1}).get_json()["guard"]
        self.assertEqual((g["shield"], g["sabbath"]["on"], g["sabbath"]["from"]), ("balanced", True, 9))
        self.assertEqual(self.c.get("/api/opal/guard", headers=self.kid).get_json()["guard"]["shield"], "balanced")
        dev = lambda **b: self.c.post("/api/opal/device", headers=self.kid, json=b)
        dev(kind="state", usage=True, overlay=True, shield=True, listener=True)
        dev(kind="state", usage=True, overlay=True, shield=False, listener=True, vpn=True)
        iid = dev(kind="incident", app="Chrome", cat="explicit").get_json()["id"]
        dev(kind="mistake", id=iid)
        inc = self.c.get("/api/opal/incidents", headers=self.mum).get_json()["incidents"]
        self.assertEqual((inc[0]["app"], inc[0]["mistake"]), ("Chrome", True))
        self.assertEqual(self.c.get("/api/opal/incidents", headers=self.kid).status_code, 403)
        for _ in range(3):
            dev(kind="tone", app="WhatsApp")
        self.assertNotIn("minutes", dev(kind="steps", steps=9000).get_json())        # steps bonus off by default
        log = self.log()
        self.assertTrue(any("Screen Shield (accessibility)" in t for t in log) and any("VPN" in t for t in log) and any("accidental" in t for t in log), log)
        self.assertEqual(dev(kind="nope").status_code, 400)

    def test_proposal_freeze_and_tiers(self):
        p = self.c.post("/api/opal/proposals", headers=self.kid, json={"minutes": 90, "why": "Weekend film night"}).get_json()
        self.assertIn("90 minutes", p["text"])
        self.c.post("/api/opal/freeze", headers=self.kid)
        self.assertEqual(self.c.post("/api/rules", headers=self.mum, json={"limits": {str(self.kid_id): 30}}).status_code, 423)
        self.assertEqual(self.c.post(f"/api/opal/proposals/{p['id']}", headers=self.mum, json={"ok": True}).status_code, 423)
        self.c.post("/api/opal/freeze", headers=self.mum)                                    # a parent can end it
        self.assertEqual(self.c.post(f"/api/opal/proposals/{p['id']}", headers=self.mum, json={"ok": True}).status_code, 200)
        self.assertEqual(self.c.get("/api/rules", headers=self.mum).get_json()["limits"][str(self.kid_id)], 90)
        self.assertEqual(self.c.post("/api/opal/tiers", headers=self.mum).get_json()["kids"], 1)
        t = self.c.get("/api/opal/tiers", headers=self.mum).get_json()["kids"][0]
        self.assertEqual(t["limit"], t["suggested"])

    def test_contract_bounty_wish_watch_preset(self):
        self.c.post("/api/opal/contract", headers=self.kid, json={"sign": True})
        self.assertEqual(self.c.post("/api/opal/contract", headers=self.kid, json={"text": "no rules"}).status_code, 400)
        self.assertIn(str(self.kid_id), self.c.get("/api/opal/contract", headers=self.mum).get_json()["signs"])
        bid = self.c.post("/api/opal/bounties", headers=self.mum, json={"title": "Walk the dog", "minutes": 20}).get_json()["id"]
        for who, act in ((self.kid, "claim"), (self.kid, "done"), (self.mum, "pay")):
            self.assertEqual(self.c.post(f"/api/opal/bounties/{bid}/{act}", headers=who).status_code, 200, act)
        self.assertEqual(self.c.get("/api/opal/bank", headers=self.kid).get_json()["balance"], 20)
        wid = self.c.post("/api/opal/wishes", headers=self.kid, json={"title": "Skin", "price": 10}).get_json()["id"]
        self.assertEqual(self.c.post(f"/api/opal/wishes/{wid}", headers=self.kid, json={"act": "ask"}).status_code, 400)   # cooling off
        self.assertEqual(self.c.get("/api/opal/wishes", headers=self.kid).get_json()["wishes"][0]["hours"], 2.0)
        url = self.c.post("/api/opal/watch", headers=self.mum, json={"member": self.kid_id, "label": "Coach", "hours": 2}).get_json()["url"]
        page = self.c.get("/w/" + url.rsplit("/", 1)[1]).get_data(as_text=True)
        self.assertIn("Sam's arrivals", page)
        self.assertIn("ended", self.c.get("/w/nope").get_data(as_text=True))
        self.c.post("/api/rules", headers=self.mum, json={"limits": {str(self.kid_id): 100}})
        self.c.post("/api/opal/preset", headers=self.mum, json={"key": "exams", "days": 3})
        self.assertEqual(self.c.get("/api/rules", headers=self.mum).get_json()["limits"][str(self.kid_id)], 55)
        self.assertTrue(self.c.get("/api/opal/guard", headers=self.kid).get_json()["guard"]["cooldown"])
        self.c.post("/api/opal/preset", headers=self.mum, json={"key": None})
        self.assertEqual(self.c.get("/api/rules", headers=self.mum).get_json()["limits"][str(self.kid_id)], 100)
        self.assertFalse(self.c.get("/api/opal/guard", headers=self.kid).get_json()["guard"]["cooldown"])

    def test_hll_queue_reflect_export(self):
        self.assertEqual(self.c.post("/api/opal/hll", headers=self.kid, json={"high": "Won the match", "learned": "Volcanoes"}).status_code, 200)
        self.assertEqual(self.c.get("/api/opal/hll", headers=self.mum).get_json()["entries"][0]["high"], "Won the match")
        self.c.post("/api/opal/queue", headers=self.kid, json={"url": "youtube.com/watch?v=x"})
        self.assertTrue(self.c.get("/api/opal/queue", headers=self.mum).get_json()["items"][0]["url"].startswith("https://"))
        self.assertEqual(self.c.post("/api/opal/reflect", headers=self.kid, json={"text": "short"}).status_code, 400)
        r = self.c.post("/api/opal/reflect", headers=self.kid, json={"text": "Today I learned that volcanoes form where tectonic plates pull apart or push together and magma rises up"}).get_json()
        self.assertEqual(r["minutes"], 10)
        self.assertIn("high_low_learned", self.c.get("/api/opal/export", headers=self.kid).get_json())
        self.assertTrue(self.c.get("/api/opal/coplay", headers=self.kid).get_json()["ideas"])

    def test_devices_count_separately(self):
        day = server.kid_today(db.one(db.select(db.members).where(db.members.c.id == self.kid_id)))
        yt = [{"pkg": "com.google.android.youtube", "label": "YouTube", "cat": "watch", "sec": 600}]
        self.c.post("/api/screentime", headers={**self.kid, "X-Homebase-Version": "21"}, json={"day": day, "apps": yt})
        self.c.post("/api/screentime", headers={**self.kid, "X-Opal-Device": "Tablet"}, json={"day": day, "apps": [{**yt[0], "sec": 900}]})
        d = self.c.get(f"/api/opal/devices?member={self.kid_id}", headers=self.mum).get_json()
        self.assertEqual((d["today"], d["total"]), ({"Phone": 600, "Tablet": 900}, 1500))
        self.c.post("/api/screentime", headers={**self.kid, "X-Homebase-Version": "21"}, json={"day": day, "apps": [{**yt[0], "sec": 700}]})
        self.assertEqual(self.c.get(f"/api/opal/devices?member={self.kid_id}", headers=self.mum).get_json()["total"], 1600)
        texts = [e["payload"] for e in self.c.get("/api/events?after=0&wait=0", headers=self.kid).get_json()["events"] if e["type"] == "nudge"]
        self.assertTrue(any("Two screens" in str(t) for t in texts), texts)


if __name__ == "__main__":
    unittest.main()
