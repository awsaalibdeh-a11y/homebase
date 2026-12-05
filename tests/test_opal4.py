"""Opal 8.4: family friend links and money jars."""
import os
import sys
import tempfile
import unittest

if "DATABASE_URL" not in os.environ:
    os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(tempfile.mkdtemp(), 'opal4.db')}"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as server  # noqa: E402


class Opal4(unittest.TestCase):
    def setUp(self):
        server._hits.clear()
        self.c = server.app.test_client()
        d = self.c.post("/api/family", json={"family": "Jar Test", "name": "Mum", "emoji": "👩"}).get_json()
        self.mum = {"Authorization": f"Bearer {d['token']}"}
        code = self.c.post("/api/invite", headers=self.mum, json={"role": "child"}).get_json()["code"]
        k = self.c.post("/api/join", json={"code": code, "name": "Sam", "emoji": "🧒"}).get_json()
        self.kid, self.kid_id = {"Authorization": f"Bearer {k['token']}"}, k["me"]["id"]

    def test_friend_link(self):
        self.assertEqual(self.c.post("/api/opal/friends", headers=self.kid, json={"member": self.kid_id, "name": "Gran"}).status_code, 403)
        url = self.c.post("/api/opal/friends", headers=self.mum, json={"member": self.kid_id, "name": "Gran"}).get_json()["url"]
        path = "/f/" + url.rsplit("/f/", 1)[1]
        page = self.c.get(path).get_data(as_text=True)
        self.assertIn("Hello Gran", page)
        self.assertNotIn("lat", page.lower().replace("relat", ""))
        r = self.c.post(path, data={"note": "Proud of you!", "minutes": "20"}).get_data(as_text=True)
        self.assertIn("Sent!", r)
        self.c.post(path, data={"note": "", "minutes": "20"})      # only 10 left this week
        self.assertEqual(self.c.get("/api/opal/bank", headers=self.kid).get_json()["balance"], 30)
        self.assertIn("0 left this week", self.c.get(path).get_data(as_text=True))
        self.assertEqual(self.c.get("/f/nope").status_code, 404)
        fid = self.c.get("/api/opal/friends", headers=self.mum).get_json()["friends"][0]["id"]
        self.c.delete(f"/api/opal/friends/{fid}", headers=self.mum)
        self.assertEqual(self.c.get(path).status_code, 404)

    def test_jars(self):
        j = lambda who, **b: self.c.post("/api/opal/jars", headers=who, json={"member": self.kid_id, **b})
        self.assertEqual(j(self.kid, act="add", amount=10).status_code, 400)
        self.assertEqual(j(self.mum, act="add", amount=10, why="Allowance").get_json()["cents"], {"spend": 500, "save": 400, "give": 100})
        self.assertEqual(j(self.kid, act="move", **{"from": "save", "to": "spend"}, amount=1).status_code, 400)
        self.assertEqual(j(self.kid, act="move", **{"from": "save", "to": "spend"}, amount=1, sure=True).get_json()["cents"]["spend"], 600)
        self.assertEqual(j(self.kid, act="split", spend=50, save=50, give=10).status_code, 400)
        j(self.kid, act="split", spend=30, save=60, give=10)
        self.assertEqual(j(self.mum, act="payout", jar="give", amount=1).get_json()["cents"]["give"], 0)
        v = self.c.get(f"/api/opal/jars?member={self.kid_id}", headers=self.mum).get_json()
        self.assertEqual((v["split"]["save"], len(v["history"])), (60, 3))


if __name__ == "__main__":
    unittest.main()
