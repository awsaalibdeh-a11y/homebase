"""Opal's three big features, on top of the family server in app.py.

  Smart routines   if this, then that, for the family: "when Lina arrives at School, pause games",
                   "every school night at 21:30 lock Zain's devices for an hour", "when Omar leaves Work, tell me".
  Opal assistant   ask in plain words: "where is Zain?", "what did I miss in the chat?", "remind Lina at 5 to practise".
                   It answers from the family's own data and can set reminders, jobs, plans and messages for you.
  Weekly report    every Sunday a story of the week: screen time per child per day, moods, jobs done, places, highlights.

Routines and reminders run from app.housekeeping() (every 15 s). Nothing here is silent: every routine that fires,
every reminder and every action the assistant takes leaves a line in the family chat."""

import datetime
import json
import os
import re
import secrets
import time

import requests
from flask import g, jsonify, request
from werkzeug.security import check_password_hash, generate_password_hash
from sqlalchemy import Column, Float, Integer, String, Table, Text

TRIGGERS = ("arrive", "leave", "time", "limit")          # arrive/leave a place, a time of day, a child reaching their daily limit
ACTIONS = ("pause_games", "lock", "notify", "message")


def register(core):
    app, db = core.app, core.db
    select, insert, update, delete = core.select, core.insert, core.update, core.delete
    need, parent_only, err, clean = core.need, core.parent_only, core.err, core.clean

    routines = Table("opal_routines", db.meta,
        Column("id", Integer, primary_key=True), Column("family_id", Integer, index=True), Column("created_by", Integer),
        Column("name", String(80)), Column("trigger", Text), Column("action", Text), Column("enabled", Integer, default=1),
        Column("last_run", Float, default=0), Column("runs", Integer, default=0), Column("created", Float), extend_existing=True)
    reminders = Table("opal_reminders", db.meta,
        Column("id", Integer, primary_key=True), Column("family_id", Integer, index=True), Column("member_id", Integer, index=True),
        Column("by_id", Integer), Column("text", String(200)), Column("at", Float, index=True), Column("done", Integer, default=0), extend_existing=True)
    reports = Table("opal_reports", db.meta,
        Column("id", Integer, primary_key=True), Column("family_id", Integer, index=True), Column("week", String(10)),
        Column("data", Text), Column("created", Float), extend_existing=True)
    logins = Table("opal_logins", db.meta,                         # a username + password that signs the same person in on a tablet or laptop
        Column("id", Integer, primary_key=True), Column("member_id", Integer, unique=True), Column("username", String(40), unique=True),
        Column("pw_hash", String(255)), Column("created", Float), extend_existing=True)
    answers = Table("opal_answers", db.meta,                       # the daily family question: one answer each per day
        Column("id", Integer, primary_key=True), Column("family_id", Integer, index=True), Column("day", String(10), index=True),
        Column("member_id", Integer), Column("text", String(200)), Column("at", Float), extend_existing=True)
    medical = Table("opal_medical", db.meta,                       # Medical ID: what a helper needs to know in an emergency
        Column("member_id", Integer, primary_key=True), Column("family_id", Integer, index=True), Column("data", Text), Column("updated", Float), extend_existing=True)
    challenges = Table("opal_challenges", db.meta,                 # family challenges: "read 20 minutes a day for a week"
        Column("id", Integer, primary_key=True), Column("family_id", Integer, index=True), Column("title", String(80)), Column("emoji", String(16)),
        Column("days", Integer), Column("points", Integer, default=0), Column("start", String(10)), Column("created_by", Integer), Column("created", Float), extend_existing=True)
    checks = Table("opal_challenge_checks", db.meta,
        Column("id", Integer, primary_key=True), Column("challenge_id", Integer, index=True), Column("member_id", Integer), Column("day", String(10)), Column("at", Float), extend_existing=True)
    db.meta.create_all(db.engine, tables=[routines, reminders, reports, logins, answers, medical, challenges, checks])

    def members(fid):
        return core.family_members(fid)

    def local_now(m):
        return datetime.datetime.utcfromtimestamp(time.time() - (m.get("tz_offset") or 0) * 60)

    def fmt_clock(ts, m):
        return time.strftime("%H:%M", time.gmtime(ts - (m.get("tz_offset") or 0) * 60))

    # ---------------------------------------------------------------- routines
    def routine_view(r):
        return {"id": r["id"], "name": r["name"], "trigger": json.loads(r["trigger"] or "{}"), "action": json.loads(r["action"] or "{}"),
                "enabled": bool(r["enabled"]), "last_run": r["last_run"], "runs": r["runs"]}

    def check_trigger(t, fid):
        kind = t.get("kind")
        if kind not in TRIGGERS:
            return "Pick when it should happen."
        ids = {m["id"] for m in members(fid)}
        if kind in ("arrive", "leave", "limit") and t.get("member") not in ids and t.get("member") != 0:
            return "Pick who it is about."
        if kind in ("arrive", "leave"):
            p = db.one(select(db.places).where(db.places.c.id == t.get("place"), db.places.c.family_id == fid)) if str(t.get("place", "")).isdigit() else None
            if not p:
                return "Pick a place."
        if kind == "time":
            hm = str(t.get("at") or "")
            if len(hm) != 5 or hm[2] != ":" or not hm.replace(":", "").isdigit() or int(hm[:2]) > 23 or int(hm[3:]) > 59:
                return "Pick a time like 21:30."
            if not isinstance(t.get("days"), list) or not t["days"] or any(d not in range(7) for d in t["days"]):
                return "Pick at least one day."
        return ""

    def check_action(a, fid):
        kind = a.get("kind")
        if kind not in ACTIONS:
            return "Pick what should happen."
        ids = {m["id"]: m for m in members(fid)}
        if kind in ("pause_games", "lock"):
            target = ids.get(a.get("member"))
            if not target or target["role"] != "child":
                return "Pick a child."
            if not 5 <= int(a.get("minutes") or 0) <= 240:
                return "Between 5 minutes and 4 hours."
        if kind in ("notify", "message"):
            if not clean(a.get("text"), 200):
                return "Write what it should say."
            if kind == "notify" and a.get("to") not in ids:
                return "Pick who to tell."
        return ""

    @app.get("/api/routines")
    @need
    def list_routines():
        rows = db.many(select(routines).where(routines.c.family_id == g.m["family_id"]).order_by(routines.c.id))
        return jsonify(routines=[routine_view(r) for r in rows])

    @app.post("/api/routines")
    @parent_only
    def add_routine():
        b = request.get_json(silent=True) or {}
        t, a = b.get("trigger") or {}, b.get("action") or {}
        for problem in (check_trigger(t, g.m["family_id"]), check_action(a, g.m["family_id"])):
            if problem:
                return err(problem)
        name = clean(b.get("name"), 80) or describe(t, a, g.m["family_id"])
        rid = db.run(insert(routines).values(family_id=g.m["family_id"], created_by=g.m["id"], name=name, trigger=json.dumps(t), action=json.dumps(a), created=time.time()))
        core.say(g.m["family_id"], g.m["id"], f"{g.m['name']} added a routine: {name}")
        return jsonify(ok=True, id=rid, name=name)

    @app.post("/api/routines/<int:rid>")
    @parent_only
    def toggle_routine(rid):
        r = db.one(select(routines).where(routines.c.id == rid, routines.c.family_id == g.m["family_id"]))
        if not r:
            return err("Not found.", 404)
        on = bool((request.get_json(silent=True) or {}).get("enabled"))
        db.run(update(routines).where(routines.c.id == rid).values(enabled=1 if on else 0))
        return jsonify(ok=True, enabled=on)

    @app.delete("/api/routines/<int:rid>")
    @parent_only
    def delete_routine(rid):
        db.run(delete(routines).where(routines.c.id == rid, routines.c.family_id == g.m["family_id"]))
        return jsonify(ok=True)

    def who(mid, fid):
        for m in members(fid):
            if m["id"] == mid:
                return m
        return None

    def describe(t, a, fid):
        m, place = who(t.get("member"), fid), None
        if t.get("kind") in ("arrive", "leave"):
            place = db.one(select(db.places).where(db.places.c.id == t.get("place")))
        days = t.get("days") or []
        when = {"arrive": f"When {m['name'] if m else 'anyone'} arrives at {place['name'] if place else 'a place'}",
                "leave": f"When {m['name'] if m else 'anyone'} leaves {place['name'] if place else 'a place'}",
                "limit": f"When {m['name'] if m else 'a child'} reaches their daily limit",
                "time": f"At {t.get('at')} on {'every day' if len(days) == 7 else 'school nights' if sorted(days) == [0, 1, 2, 3, 6] else 'weekdays' if sorted(days) == [0, 1, 2, 3, 4] else ', '.join('Mon Tue Wed Thu Fri Sat Sun'.split()[d] for d in sorted(days))}"}[t.get("kind")]
        target = who(a.get("member"), fid) or who(a.get("to"), fid)
        then = {"pause_games": f"pause {target['name'] if target else ''}'s games for {a.get('minutes')} min",
                "lock": f"lock {target['name'] if target else ''}'s devices for {a.get('minutes')} min",
                "notify": f"tell {target['name'] if target else 'someone'}", "message": "post in the family chat"}[a.get("kind")]
        return f"{when}, {then}"[:80]

    GAMES = ["roblox", "minecraft", "fortnite", "youtube", "tiktok", "brawl stars", "clash royale", "among us", "steam", "epic games", "valorant", "league of legends", "pubg", "free fire", "netflix"]

    def run_action(r, a, fid, why):
        owner = who(r["created_by"], fid) or {"id": 0, "name": "Opal", "family_id": fid}
        kind = a.get("kind")
        if kind == "pause_games":
            target = who(a.get("member"), fid)
            if target:
                core.make_blocks(owner, target, GAMES, int(a.get("minutes") or 30))
        elif kind == "lock":
            target = who(a.get("member"), fid)
            now = time.time()
            if target and not core.active_lock(target, now):
                until = now + min(240, int(a.get("minutes") or 30)) * 60
                db.run(insert(db.locks).values(member_id=target["id"], by_id=owner["id"], family_id=fid, start=now, until=until, reason=f"Routine: {r['name']}"[:120]))
                core.push_family(fid, "member", {"id": target["id"], "lock": {"until": until}})
        elif kind == "notify":
            to = who(a.get("to"), fid)
            if to:
                core.say(fid, owner["id"], f"🔔 {clean(a.get('text'), 200)}", to_id=to["id"])
                core.push(to["id"], "opal", {"name": "Opal", "text": clean(a.get("text"), 200)})
        elif kind == "message":
            core.say(fid, owner["id"], f"✨ {clean(a.get('text'), 200)}")
            core.push_family(fid, "message", {"name": "Opal"})
        db.run(update(routines).where(routines.c.id == r["id"]).values(last_run=time.time(), runs=(r["runs"] or 0) + 1))
        core.say(fid, owner["id"], f"⚙️ Routine ran: {r['name']} ({why})")
        core.push_family(fid, "routine", {"id": r["id"], "name": r["name"]})

    def on_place(m, place, kind):
        """Called by app.check_places when someone arrives at or leaves a place."""
        for r in db.many(select(routines).where(routines.c.family_id == m["family_id"], routines.c.enabled == 1)):
            t = json.loads(r["trigger"] or "{}")
            if t.get("kind") == kind and t.get("place") == place["id"] and t.get("member") in (0, m["id"]) and time.time() - (r["last_run"] or 0) > 120:
                run_action(r, json.loads(r["action"] or "{}"), m["family_id"], f"{m['name']} {'arrived at' if kind == 'arrive' else 'left'} {place['name']}")

    def tick():
        """Called from app.housekeeping(): time routines, daily-limit routines, reminders, and the Sunday report."""
        now = time.time()
        for r in db.many(select(routines).where(routines.c.enabled == 1)):
            t = json.loads(r["trigger"] or "{}")
            if t.get("kind") == "time":
                ref = (members(r["family_id"]) or [None])[0]
                if not ref:
                    continue
                ln = local_now(ref)
                if ln.weekday() in (t.get("days") or []) and ln.strftime("%H:%M") == t.get("at") and now - (r["last_run"] or 0) > 120:
                    run_action(r, json.loads(r["action"] or "{}"), r["family_id"], f"it is {t.get('at')}")
            elif t.get("kind") == "limit":
                m = who(t.get("member"), r["family_id"])
                if not m:
                    continue
                limit = limit_of(m)
                if limit and core.day_total(m["id"], today(m)) >= limit * 60 and now - (r["last_run"] or 0) > 12 * 3600:
                    run_action(r, json.loads(r["action"] or "{}"), r["family_id"], f"{m['name']} reached {limit} min")
        for rem in db.many(select(reminders).where(reminders.c.done == 0, reminders.c.at <= now)):
            db.run(update(reminders).where(reminders.c.id == rem["id"]).values(done=1))
            core.say(rem["family_id"], rem["by_id"] or rem["member_id"], f"⏰ Reminder: {rem['text']}", to_id=rem["member_id"])
            core.push(rem["member_id"], "opal", {"name": "Reminder", "text": rem["text"]})
        weekly_tick()

    def today(m):
        return time.strftime("%Y-%m-%d", time.gmtime(time.time() - (m.get("tz_offset") or 0) * 60))

    def limit_of(m):
        return int(core.limit_of(m) or 0)

    # ---------------------------------------------------------------- reminders
    @app.get("/api/reminders")
    @need
    def list_reminders():
        q = select(reminders).where(reminders.c.family_id == g.m["family_id"], reminders.c.done == 0)
        if g.m["role"] != "parent":
            q = q.where(reminders.c.member_id == g.m["id"])
        return jsonify(reminders=[{"id": r["id"], "member": r["member_id"], "text": r["text"], "at": r["at"]} for r in db.many(q.order_by(reminders.c.at))])

    def add_reminder(by, member_id, text, at):
        target = who(member_id, by["family_id"])
        if not target:
            return "Pick who to remind."
        if by["role"] != "parent" and target["id"] != by["id"]:
            return "You can only set reminders for yourself."
        if not clean(text, 200) or not (time.time() - 60 < at < time.time() + 366 * 86400):
            return "Say what and when."
        db.run(insert(reminders).values(family_id=by["family_id"], member_id=target["id"], by_id=by["id"], text=clean(text, 200), at=at))
        return ""

    @app.post("/api/reminders")
    @need
    def post_reminder():
        b = request.get_json(silent=True) or {}
        try:
            at = float(b.get("at"))
        except (TypeError, ValueError):
            return err("When?")
        problem = add_reminder(g.m, int(b.get("member") or g.m["id"]), b.get("text"), at)
        return err(problem) if problem else jsonify(ok=True)

    @app.delete("/api/reminders/<int:rid>")
    @need
    def delete_reminder(rid):
        r = db.one(select(reminders).where(reminders.c.id == rid, reminders.c.family_id == g.m["family_id"]))
        if not r or (g.m["role"] != "parent" and r["member_id"] != g.m["id"]):
            return err("Not found.", 404)
        db.run(delete(reminders).where(reminders.c.id == rid))
        return jsonify(ok=True)

    # ---------------------------------------------------------------- the weekly report
    def week_key(ts=None):
        d = datetime.datetime.utcfromtimestamp(ts or time.time())
        start = d - datetime.timedelta(days=(d.weekday() + 1) % 7)            # weeks run Sunday to Saturday
        return start.strftime("%Y-%m-%d")

    def build_report(fid, week):
        start = datetime.datetime.strptime(week, "%Y-%m-%d")
        days = [(start + datetime.timedelta(days=i)).strftime("%Y-%m-%d") for i in range(7)]
        t0, t1 = start.timestamp(), (start + datetime.timedelta(days=7)).timestamp()
        fam = members(fid)
        kids = [m for m in fam if m["role"] == "child"]
        screen = {}
        for k in kids:
            if not core.perms_of(k).get("screentime", True):
                screen[k["id"]] = {"name": k["name"], "hidden": True}
                continue
            rows = db.many(select(db.screentime).where(db.screentime.c.member_id == k["id"], db.screentime.c.day >= days[0], db.screentime.c.day <= days[-1]))
            per_day = {d: 0 for d in days}
            apps = {}
            for r in rows:
                per_day[r["day"]] = per_day.get(r["day"], 0) + r["sec"]
                apps[r["label"] or r["pkg"]] = apps.get(r["label"] or r["pkg"], 0) + r["sec"]
            screen[k["id"]] = {"name": k["name"], "emoji": k["emoji"], "days": [per_day[d] for d in days], "total": sum(per_day.values()),
                               "top": sorted(apps.items(), key=lambda x: -x[1])[:3]}
        chores_done = db.many(select(db.chores).where(db.chores.c.family_id == fid, db.chores.c.approved_at >= t0, db.chores.c.approved_at < t1))
        jobs = {}
        for c in chores_done:
            jobs[c["done_by"]] = jobs.get(c["done_by"], 0) + 1
        moods = {}
        for r in db.many(select(db.moods).where(db.moods.c.family_id == fid, db.moods.c.day >= days[0], db.moods.c.day <= days[-1], db.moods.c.private == False)):  # noqa: E712
            moods.setdefault(r["member_id"], []).append(r["mood"] or 0)
        visits = db.many(select(db.visits).where(db.visits.c.family_id == fid, db.visits.c.at >= t0, db.visits.c.at < t1, db.visits.c.kind == "arrive"))
        places = {}
        for v in visits:
            places[v["place"]] = places.get(v["place"], 0) + 1
        msgs = db.many(select(db.messages.c.from_id, db.messages.c.kind).where(db.messages.c.family_id == fid, db.messages.c.created >= t0, db.messages.c.created < t1))
        chat = sum(1 for x in msgs if x["kind"] != "system")
        names = {m["id"]: m["name"] for m in fam}
        highlights = []
        if jobs:
            best = max(jobs.items(), key=lambda x: x[1])
            highlights.append(f"🏆 {names.get(best[0], 'Someone')} did the most jobs ({best[1]})")
        for k in kids:
            s = screen.get(k["id"]) or {}
            if s.get("days") and any(s["days"]):
                calm = min((v, i) for i, v in enumerate(s["days"]) if v >= 0)
                highlights.append(f"🌿 {k['name']}'s calmest day was {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][calm[1]]} ({calm[0] // 60} min)")
        if places:
            top = max(places.items(), key=lambda x: x[1])
            highlights.append(f"📍 Most visited: {top[0]} ({top[1]} {'time' if top[1] == 1 else 'times'})")
        highlights.append(f"💬 {chat} {'message' if chat == 1 else 'messages'} in the family chat")
        return {"week": week, "days": days, "screen": screen, "jobs": {str(k): v for k, v in jobs.items()}, "names": {str(k): v for k, v in names.items()},
                "moods": {str(k): sum(v) / len(v) for k, v in moods.items() if v}, "places": places, "chat": chat, "highlights": highlights}

    @app.get("/api/report")
    @need
    def get_report():
        week = request.args.get("week") or week_key(time.time() - 7 * 86400 if datetime.datetime.utcnow().weekday() != 6 else time.time())
        if request.args.get("live") == "1":
            week = week_key()
        try:
            datetime.datetime.strptime(week, "%Y-%m-%d")
        except ValueError:
            return err("Which week?")
        data = build_report(g.m["family_id"], week)
        if g.m["role"] != "parent":                                       # a child sees their own numbers and the family highlights
            data["screen"] = {k: v for k, v in data["screen"].items() if int(k) == g.m["id"]}
        return jsonify(data)

    def weekly_tick():
        n = datetime.datetime.utcnow()
        if n.weekday() != 6 or n.hour < 17:                                 # Sunday evening
            return
        wk = week_key(time.time() - 86400)
        for fam in db.many(select(db.families)):
            if db.one(select(reports).where(reports.c.family_id == fam["id"], reports.c.week == wk)):
                continue
            try:
                data = build_report(fam["id"], wk)
            except Exception:
                continue
            db.run(insert(reports).values(family_id=fam["id"], week=wk, data=json.dumps(data), created=time.time()))
            core.say(fam["id"], 0, "📊 Your weekly family report is ready. Open Opal → Report.")
            core.push_family(fam["id"], "opal", {"name": "Opal", "text": "Your weekly family report is ready"})

    # ---------------------------------------------------------------- the assistant
    def context_for(m):
        fid, now = m["family_id"], time.time()
        fam = members(fid)
        places = {p["id"]: p for p in db.many(select(db.places).where(db.places.c.family_id == fid))}
        lines = [f"Today is {local_now(m).strftime('%A %d %B %Y, %H:%M')} for {m['name']} (a {m['role']})."]
        for x in fam:
            v = core.member_view(x, m)
            where = ""
            if v.get("location"):
                inside = [places[s["place_id"]]["name"] for s in db.many(select(db.place_state).where(db.place_state.c.member_id == x["id"], db.place_state.c.inside == 1)) if s["place_id"] in places]
                ago = int((now - (v["location"].get("at") or now)) // 60)
                where = f"at {', '.join(inside)}" if inside else f"seen on the map {ago} min ago, not at a saved place"
            status = v.get("status") or {}
            bits = [f"id {x['id']}", x["role"], where, f"battery {v['battery']}%" if (v.get("battery") or -1) >= 0 else "",
                    f"status: {status.get('emoji', '')} {status.get('text', '')}" if status else "",
                    f"screen time today {v['screen']['today'] // 60} min (top: {v['screen']['top']})" if v.get("screen") and not v["screen"].get("hidden") else "",
                    "LOCKED" if v.get("lock") else "", "SOS ON" if v.get("sos") else ""]
            lines.append(f"- {x['name']} {x['emoji']}: " + "; ".join(b for b in bits if b))
        jobs = db.many(select(db.chores).where(db.chores.c.family_id == fid, db.chores.c.status != "approved").limit(20))
        if jobs:
            lines.append("Open jobs: " + "; ".join(f"{j['title']} ({j['points']} pts, {j['status']})" for j in jobs))
        plans = db.many(select(db.plans).where(db.plans.c.family_id == fid, db.plans.c.start > now - 3600).order_by(db.plans.c.start).limit(8))
        if plans:
            lines.append("Coming up: " + "; ".join(f"{p['title']} on {time.strftime('%a %d %b %H:%M', time.gmtime(p['start'] - (m.get('tz_offset') or 0) * 60))}" for p in plans))
        names = {x["id"]: x["name"] for x in fam}
        recent = db.many(select(db.messages).where(db.messages.c.family_id == fid, db.messages.c.kind != "system", db.messages.c.to_id.in_([0, m["id"]])).order_by(db.messages.c.id.desc()).limit(40))
        if recent:
            lines.append("Recent family chat (newest last):")
            for r in reversed(recent):
                lines.append(f"  [{time.strftime('%a %H:%M', time.gmtime(r['created'] - (m.get('tz_offset') or 0) * 60))}] {names.get(r['from_id'], '?')}: {(r['body'] or '')[:160] if r['kind'] in ('text', 'heart') else '(' + r['kind'] + ')'}")
        return "\n".join(lines)

    SYSTEM = """You are Opal, the warm, brief assistant inside a family app. Answer ONLY from the family data given.
If you don't know something, say so. Never invent locations. Keep answers under 80 words, friendly, plain.
You can also do things. Reply as JSON: {"answer": "...", "actions": [ ... ]} where each action is one of:
  {"type":"reminder","member":<id>,"text":"...","at":"YYYY-MM-DD HH:MM"}   (local time; a child may only remind themselves)
  {"type":"job","member":<id or 0>,"title":"...","points":5-50}           (parents only)
  {"type":"plan","title":"...","at":"YYYY-MM-DD HH:MM"}
  {"type":"message","text":"..."}                                         (posts in the family chat as the person asking)
Only add actions the person clearly asked for. Otherwise "actions": []."""

    def parse_local(s, m):
        try:
            d = datetime.datetime.strptime(str(s), "%Y-%m-%d %H:%M")
        except ValueError:
            return 0
        return (d - datetime.datetime(1970, 1, 1)).total_seconds() + (m.get("tz_offset") or 0) * 60

    def do_actions(m, actions):
        done = []
        for a in (actions or [])[:5]:
            t = a.get("type")
            if t == "reminder":
                at = parse_local(a.get("at"), m)
                problem = add_reminder(m, int(a.get("member") or m["id"]), a.get("text"), at)
                if not problem:
                    target = who(int(a.get("member") or m["id"]), m["family_id"])
                    done.append(f"⏰ Reminder for {target['name'] if target else 'you'} at {fmt_clock(at, m)}: {clean(a.get('text'), 80)}")
            elif t == "job" and m["role"] == "parent" and clean(a.get("title"), 80):
                to = int(a.get("member") or 0)
                if to == 0 or who(to, m["family_id"]):
                    db.run(insert(db.chores).values(family_id=m["family_id"], title=clean(a.get("title"), 80), points=max(5, min(50, int(a.get("points") or 10))), to_id=to, created_by=m["id"], created=time.time()))
                    core.push_family(m["family_id"], "chores", {})
                    done.append(f"🧹 New job: {clean(a.get('title'), 80)}")
            elif t == "plan" and clean(a.get("title"), 60):
                at = parse_local(a.get("at"), m)
                if time.time() - 86400 < at < time.time() + 2 * 365 * 86400:
                    db.run(insert(db.plans).values(family_id=m["family_id"], created_by=m["id"], title=clean(a.get("title"), 60), start=at, created=time.time(), rsvp=json.dumps({str(m["id"]): "in"})))
                    done.append(f"📅 Plan added: {clean(a.get('title'), 60)}")
            elif t == "message" and clean(a.get("text"), 600):
                core.say(m["family_id"], m["id"], clean(a.get("text"), 600), kind="text")
                core.push_family(m["family_id"], "message", {"name": m["name"]}, skip=m["id"])
                done.append("💬 Sent to the family chat")
        return done

    @app.post("/api/opal/ask")
    @need
    def ask():
        q = clean((request.get_json(silent=True) or {}).get("q"), 500)
        if not q:
            return err("Ask me something.")
        if core.limited(f"opal:{g.m['id']}", 40):
            return err("That's a lot of questions. Try again in a bit.", 429)
        key = os.environ.get("OPENAI_API_KEY", "")
        if not key:
            return err("The assistant isn't switched on yet.", 503)
        try:
            r = requests.post("https://api.openai.com/v1/chat/completions", timeout=28, headers={"Authorization": "Bearer " + key}, json={
                "model": os.environ.get("OPAL_MODEL", "gpt-5-mini"), "reasoning_effort": "low", "response_format": {"type": "json_object"},
                "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": context_for(g.m) + "\n\nQuestion from " + g.m["name"] + ": " + q}]})
            data = r.json()
            out = json.loads(data["choices"][0]["message"]["content"])
        except Exception:
            return err("I couldn't think just now. Try again.", 502)
        done = do_actions(g.m, out.get("actions"))
        return jsonify(answer=str(out.get("answer") or "")[:900], done=done)

    # ------------------------------------------------------------ password sign-in on other devices (30 days each)
    SIGNIN_DAYS = 30

    @app.get("/api/signin")
    @need
    def signin_status():
        row = db.one(select(logins).where(logins.c.member_id == g.m["id"]))
        devs = db.many(select(db.devices).where(db.devices.c.member_id == g.m["id"], db.devices.c.kind == "signin").order_by(db.devices.c.id))
        return jsonify(username=row["username"] if row else None, days=SIGNIN_DAYS,
                       devices=[{"id": d["id"], "name": d["name"], "created": d["created"], "last_seen": d["last_seen"],
                                 "expires": (d["created"] or 0) + SIGNIN_DAYS * 86400} for d in devs])

    @app.post("/api/signin/setup")
    @need
    def signin_setup():
        b = request.get_json(silent=True) or {}
        user = re.sub(r"[^a-z0-9._-]", "", str(b.get("username") or "").strip().lower())[:40]
        pw = str(b.get("password") or "")
        if len(user) < 3:
            return err("Pick a username with at least 3 letters or numbers.")
        if len(pw) < 8:
            return err("Use a password with at least 8 characters.")
        taken = db.one(select(logins).where(logins.c.username == user))
        if taken and taken["member_id"] != g.m["id"]:
            return err("That username is taken. Try another.", 409)
        h = generate_password_hash(pw)
        if db.one(select(logins).where(logins.c.member_id == g.m["id"])):
            db.run(update(logins).where(logins.c.member_id == g.m["id"]).values(username=user, pw_hash=h))
            db.run(delete(db.devices).where(db.devices.c.member_id == g.m["id"], db.devices.c.kind == "signin"))   # a new password signs the old devices out
        else:
            db.run(insert(logins).values(member_id=g.m["id"], username=user, pw_hash=h, created=time.time()))
        return jsonify(ok=True, username=user)

    @app.delete("/api/signin")
    @need
    def signin_remove():
        db.run(delete(logins).where(logins.c.member_id == g.m["id"]))
        db.run(delete(db.devices).where(db.devices.c.member_id == g.m["id"], db.devices.c.kind == "signin"))
        return jsonify(ok=True)

    @app.delete("/api/signin/<int:did>")
    @need
    def signin_forget(did):
        db.run(delete(db.devices).where(db.devices.c.id == did, db.devices.c.member_id == g.m["id"], db.devices.c.kind == "signin"))
        return jsonify(ok=True)

    @app.post("/api/signin/login")
    def signin_login():
        b = request.get_json(silent=True) or {}
        user = str(b.get("username") or "").strip().lower()[:40]
        ip = (request.headers.get("X-Forwarded-For", request.remote_addr or "") or "").split(",")[0].strip()
        if core.limited(f"signin-ip:{ip}", 20) or core.limited(f"signin-user:{user}", 10):
            return err("Too many tries. Wait a while and try again.", 429)
        row = db.one(select(logins).where(logins.c.username == user)) if user else None
        if not row or not check_password_hash(row["pw_hash"], str(b.get("password") or "")):
            return err("That username and password don't match.", 401)
        m = db.one(select(db.members).where(db.members.c.id == row["member_id"]))
        if not m:
            return err("That account is gone.", 404)
        token = secrets.token_urlsafe(32)
        db.run(insert(db.devices).values(member_id=m["id"], token_hash=db.hash_token(token), name=clean(b.get("device"), 60) or "Signed-in device",
                                         kind="signin", created=time.time(), last_seen=time.time()))
        return jsonify(token=token, name=m["name"], days=SIGNIN_DAYS)

    # ------------------------------------------------------------ fun: waves and the daily family question
    WAVES = ("👋", "❤️", "🤗", "😘", "🎉", "🌟", "😂", "💪")

    @app.post("/api/opal/wave")
    @need
    def send_wave():
        b = request.get_json(silent=True) or {}
        to = core.same_family(int(b.get("to") or 0)) if str(b.get("to") or "").isdigit() else None
        if not to or to["id"] == g.m["id"]:
            return err("Pick someone in your family.")
        if core.limited(f"wave:{g.m['id']}", 40):
            return err("That's a lot of waves! Try again later.", 429)
        emoji = b.get("emoji") if b.get("emoji") in WAVES else "👋"
        core.push(to["id"], "wave", {"from": g.m["id"], "name": g.m["name"], "emoji": emoji})
        return jsonify(ok=True)

    QUESTIONS = ["What made you smile today?", "What's one thing you're looking forward to?", "If we had a free day tomorrow, what should we do?",
                 "What's the best thing you ate this week?", "Who helped you today, and how?", "What song is stuck in your head?",
                 "What's something new you learned?", "If you could have any superpower for a day, what would it be?",
                 "What's your favourite family memory?", "What should we have for dinner this weekend?", "What was the hardest part of your day?",
                 "Which animal would be the best pet for our family?", "What are you proud of this week?", "Where should our next trip be?",
                 "What's a game we should play together?", "What would you name a family band?", "What's one kind thing someone did for you?",
                 "If you could live in any film, which one?", "What made you laugh this week?", "What's one thing you want to get better at?",
                 "Describe today in three emojis.", "What's the best place we've ever been together?", "What would your perfect Saturday look like?"]

    def today_key(m):
        return datetime.date.today().isoformat()

    def streak_for(fid):
        days = {r["day"] for r in db.many(select(answers.c.day).where(answers.c.family_id == fid, answers.c.at > time.time() - 120 * 86400))}
        d, n = datetime.date.today(), 0
        if d.isoformat() not in days:
            d -= datetime.timedelta(days=1)
        while d.isoformat() in days:
            n += 1; d -= datetime.timedelta(days=1)
        return n

    @app.get("/api/opal/question")
    @need
    def get_question():
        day = today_key(g.m)
        q = QUESTIONS[(datetime.date.today().toordinal() + g.m["family_id"]) % len(QUESTIONS)]
        rows = db.many(select(answers).where(answers.c.family_id == g.m["family_id"], answers.c.day == day).order_by(answers.c.id))
        mine = next((r for r in rows if r["member_id"] == g.m["id"]), None)
        return jsonify(day=day, question=q, answered=bool(mine), count=len(rows), streak=streak_for(g.m["family_id"]),
                       answers=[{"member": r["member_id"], "text": r["text"], "at": r["at"]} for r in rows] if mine else [])

    @app.post("/api/opal/question")
    @need
    def answer_question():
        text = clean((request.get_json(silent=True) or {}).get("text"), 200)
        if not text:
            return err("Write an answer first.")
        day = today_key(g.m)
        row = db.one(select(answers).where(answers.c.family_id == g.m["family_id"], answers.c.day == day, answers.c.member_id == g.m["id"]))
        if row:
            db.run(update(answers).where(answers.c.id == row["id"]).values(text=text, at=time.time()))
        else:
            db.run(insert(answers).values(family_id=g.m["family_id"], day=day, member_id=g.m["id"], text=text, at=time.time()))
            core.push_family(g.m["family_id"], "question", {"name": g.m["name"]}, skip=g.m["id"])
        return jsonify(ok=True, streak=streak_for(g.m["family_id"]))

    # ------------------------------------------------------------ 8.0: Medical ID
    MED_FIELDS = {"blood": 8, "allergies": 200, "conditions": 200, "medicines": 200, "doctor": 80, "doctor_phone": 30, "contact": 80, "contact_phone": 30, "notes": 300}

    def med_view(fid):
        rows = {r["member_id"]: r for r in db.many(select(medical).where(medical.c.family_id == fid))}
        out = []
        for m in members(fid):
            d = json.loads(rows[m["id"]]["data"]) if m["id"] in rows else {}
            out.append({"member": m["id"], "data": d, "updated": rows[m["id"]]["updated"] if m["id"] in rows else 0})
        return out

    @app.get("/api/opal/medical")
    @need
    def get_medical():
        return jsonify(people=med_view(g.m["family_id"]))

    @app.post("/api/opal/medical")
    @need
    def set_medical():
        b = request.get_json(silent=True) or {}
        who = core.same_family(int(b.get("member") or g.m["id"])) if str(b.get("member") or g.m["id"]).isdigit() else None
        if not who:
            return err("Not found.", 404)
        if who["id"] != g.m["id"] and not (g.m["role"] == "parent" and who["role"] == "child"):
            return err("You can edit your own Medical ID, or a child's if you are a parent.", 403)
        data = {k: clean(b.get(k), n) for k, n in MED_FIELDS.items() if clean(b.get(k), n)}
        db.run(delete(medical).where(medical.c.member_id == who["id"]))
        db.run(insert(medical).values(member_id=who["id"], family_id=g.m["family_id"], data=json.dumps(data), updated=time.time()))
        return jsonify(ok=True, data=data)

    # ------------------------------------------------------------ 8.0: family challenges
    def day_list(start, n):
        d = datetime.date.fromisoformat(start)
        return [(d + datetime.timedelta(days=i)).isoformat() for i in range(n)]

    def challenge_view(c):
        rows = db.many(select(checks).where(checks.c.challenge_id == c["id"]))
        by = {}
        for r in rows:
            by.setdefault(r["member_id"], []).append(r["day"])
        days = day_list(c["start"], c["days"])
        today = datetime.date.today().isoformat()
        return {"id": c["id"], "title": c["title"], "emoji": c["emoji"], "days": c["days"], "start": c["start"], "end": days[-1], "points": c["points"],
                "created_by": c["created_by"], "today": today, "active": c["start"] <= today <= days[-1], "done": today > days[-1],
                "checks": {str(k): sorted(v) for k, v in by.items()}}

    @app.get("/api/opal/challenges")
    @need
    def list_challenges():
        rows = db.many(select(challenges).where(challenges.c.family_id == g.m["family_id"]).order_by(challenges.c.id.desc()).limit(20))
        return jsonify(challenges=[challenge_view(c) for c in rows])

    @app.post("/api/opal/challenges")
    @need
    def add_challenge():
        b = request.get_json(silent=True) or {}
        title = clean(b.get("title"), 80)
        if not title:
            return err("Give the challenge a name.")
        days = max(1, min(60, int(b["days"]))) if str(b.get("days", "")).isdigit() else 7
        pts = max(0, min(500, int(b["points"]))) if str(b.get("points", "")).isdigit() and g.m["role"] == "parent" else 0
        start = b.get("start") if isinstance(b.get("start"), str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", b.get("start") or "") else datetime.date.today().isoformat()
        cid = db.run(insert(challenges).values(family_id=g.m["family_id"], title=title, emoji=clean(b.get("emoji"), 16) or "🏁", days=days, points=pts,
                                               start=start, created_by=g.m["id"], created=time.time()))
        core.say(g.m["family_id"], g.m["id"], f"{g.m['name']} started a family challenge: {title} ({days} days)")
        core.push_family(g.m["family_id"], "challenge", {"id": cid}, skip=g.m["id"])
        return jsonify(id=cid)

    @app.delete("/api/opal/challenges/<int:cid>")
    @need
    def delete_challenge(cid):
        c = db.one(select(challenges).where(challenges.c.id == cid, challenges.c.family_id == g.m["family_id"]))
        if not c:
            return err("Not found.", 404)
        if c["created_by"] != g.m["id"] and g.m["role"] != "parent":
            return err("Only who started it, or a parent, can remove it.", 403)
        db.run(delete(checks).where(checks.c.challenge_id == cid)); db.run(delete(challenges).where(challenges.c.id == cid))
        return jsonify(ok=True)

    @app.post("/api/opal/challenges/<int:cid>/check")
    @need
    def check_challenge(cid):
        c = db.one(select(challenges).where(challenges.c.id == cid, challenges.c.family_id == g.m["family_id"]))
        if not c:
            return err("Not found.", 404)
        v = challenge_view(c)
        if not v["active"]:
            return err("This challenge isn't running today.")
        today = v["today"]
        row = db.one(select(checks).where(checks.c.challenge_id == cid, checks.c.member_id == g.m["id"], checks.c.day == today))
        if row:
            db.run(delete(checks).where(checks.c.id == row["id"]))
            return jsonify(ok=True, checked=False)
        db.run(insert(checks).values(challenge_id=cid, member_id=g.m["id"], day=today, at=time.time()))
        mine = len(v["checks"].get(str(g.m["id"]), [])) + 1
        if mine == c["days"]:
            core.say(g.m["family_id"], g.m["id"], f"🏆 {g.m['name']} finished the challenge: {c['title']}!")
            if c["points"] and g.m["role"] == "child":
                now = time.time()                                   # paid as an approved job, so it counts like any other points
                db.run(insert(db.chores).values(family_id=g.m["family_id"], title="Challenge: " + c["title"], emoji=c["emoji"], points=c["points"], to_id=g.m["id"],
                                                created_by=c["created_by"], created=now, status="approved", done_by=g.m["id"], done_at=now, approved_by=c["created_by"], approved_at=now))
        core.push_family(g.m["family_id"], "challenge", {"id": cid}, skip=g.m["id"])
        return jsonify(ok=True, checked=True, count=mine)

    # ------------------------------------------------------------ app updates: the installed app asks "is there a newer Opal?"
    WEB_VERSION, WEB_NAME = 80, "8.0"
    WHATS_NEW = [
        {"version": 80, "name": "8.0", "items": [["🎨", "A new, lighter design", "Smaller and calmer on computers, and a real app feel on phones."],
                                                 ["📱", "Android app = Opal", "The Android app now shows the new Opal and gets every update straight away."],
                                                 ["🚶", "Safe arrival", "Start a walk-me-home timer, or ask to be told when a child gets somewhere."],
                                                 ["🩺", "Medical ID", "Allergies, medicines and contacts for everyone, shown with every SOS."],
                                                 ["🏁", "Family challenges", "Daily goals you do together, with progress, streaks and points."],
                                                 ["🗓️", "Month calendar", "See the whole month, with countdowns to the days you can't wait for."],
                                                 ["📈", "Screen time insights", "Two weeks of screen time, top apps and this week against last."],
                                                 ["🧵", "Today's trail", "See where someone has been today on the map."],
                                                 ["🔎", "Search everything", "Ctrl+K (or the search button) to jump to anyone, anything, anywhere."],
                                                 ["🖼️", "Slideshow and On this day", "Play the family album, and see photos from this day before."],
                                                 ["🌈", "Your colours", "Pick an accent colour and a compact or comfy layout."],
                                                 ["🧒", "Kid home", "Kids get their own home: jobs, points, challenges and screen time at a glance."]]},
        {"version": 73, "name": "7.3", "items": [["🔄", "Updates, not reinstalls", "Opal now tells you when a new version is ready. One tap and you're up to date."],
                                                 ["⏰", "Reminders", "Set reminders for yourself or the kids in Family → Reminders."],
                                                 ["💬", "Quick replies", "\"On my way\", \"OK 👍\", \"Call me\": one tap in the chat."],
                                                 ["🧭", "Directions", "Get directions to anyone on the map, straight from their card."]]},
        {"version": 72, "name": "7.2", "items": [["🚨", "Full-screen SOS", "Everyone's screen shows who needs help and where, for 10 seconds."],
                                                 ["👋", "Waves", "Send someone a wave, a hug or a heart."],
                                                 ["💬", "Question of the day", "Answer together and keep your family streak going."]]},
    ]

    @app.get("/api/opal/version")
    def web_version():
        return jsonify(version=WEB_VERSION, name=WEB_NAME, notes=WHATS_NEW)

    core.opal_on_place = on_place
    core.opal_tick = tick
