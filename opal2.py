"""Opal 8.2: screen time that teaches and trusts.

  Time requests      a child asks for extra minutes with a reason ("finishing homework", "mid-game"); a parent says yes or no
  Finish the round   once a day a child can add 10 minutes so a match isn't cut off
  Screen bank        minutes earned by reading, a homework photo, a study quiz, creating things, or left over on weekdays (rolled to the weekend);
                     a child spends them when they want
  Activity           every app tagged Productive, Creative, Social or Passive, with a daily usefulness score (0-100)
  Digest & advisor   three plain bullets about a child's day, and rule tweaks suggested from streaks
  Focus mode         dinner / family time: notifications that can wait are held for everyone
  Activity log       rule changes and alerts, visible to parents AND the child they are about
  Last ping          at 3% battery, parents get a final location
Everything is per family and can be switched off by a parent (opal_settings)."""

import datetime
import json
import os
import random
import re
import secrets
import time

import requests
from flask import g, jsonify, request
from sqlalchemy import Column, Float, Integer, String, Table, Text

REASONS = ("Finishing homework", "Mid-game", "Talking to a friend", "Watching with family", "Something else")
TOGGLES = {"grace": True, "rollover": True, "reading": True, "homework": True, "quiz": True, "creative": True, "lowbattery": True, "asks": True}
PRODUCTIVE = r"classroom|docs|word|excel|sheets|slides|powerpoint|onenote|notion|khan|duolingo|quizlet|photomath|brainly|calculator|dictionary|wikipedia|coursera|teams|zoom|outlook|gmail|drive|scholar|mathway|desmos|grammarly|edmodo|seesaw|kindle|books|libby|audible|code|studio|terminal|python"
CREATIVE = r"canva|capcut|picsart|garageband|fl studio|procreate|ibis|sketch|photoshop|lightroom|krita|blender|scratch|musescore|inshot|vn |vllo|imovie|clipchamp|paint|draw|camera|piano|guitar|minecraft education|tinkercad|roblox studio|unity|godot|audacity|bandlab"
SOCIAL = r"whatsapp|messenger|instagram|snapchat|telegram|discord|facetime|signal|messages|facebook|skype|viber|line|wechat|threads|bereal|x\.com|twitter"
SHORTS = r"tiktok|reels|shorts|likee|triller"
VIDEO = r"youtube|netflix|twitch|disney|prime video|hulu|max|plex|crunchyroll|vimeo|tv"
BROWSER = r"chrome|brave|edge|firefox|safari|opera|browser"
PROMPTS = ["What was the best thing you did offline this week?", "Which app made you feel good this week, and which didn't?", "If we had a phone-free hour every day, when should it be?",
           "What's one thing you made or learned this week that you're proud of?", "What should our family's screen-free activity be this weekend?",
           "Is there a game or show we could enjoy together?", "When does screen time feel too much? How can we notice sooner?"]


def classify(label, pkg, cat):
    """(badge, context) from what we know: the app's name and the device's own category. We never see what's inside an app."""
    t = f"{label or ''} {pkg or ''}".lower()
    if re.search(PRODUCTIVE, t):
        return "productive", "Schoolwork and learning"
    if re.search(CREATIVE, t):
        return "creative", "Making things"
    if cat == "work":
        return "productive", "Work and school"
    if re.search(SOCIAL, t) or cat == "social":
        return "social", "Messaging and social"
    if re.search(SHORTS, t):
        return "passive", "Short-form videos"
    if re.search(VIDEO, t) or cat == "watch":
        return "passive", "Watching videos"
    if re.search(BROWSER, t):
        return "passive", "Web browsing"
    return "passive", "Games" if cat == "play" else "Other apps"          # misc lands here


def register(core):
    app, db = core.app, core.db
    select, insert, update, delete = core.select, core.insert, core.update, core.delete
    need, parent_only, err, clean = core.need, core.parent_only, core.err, core.clean

    settings = Table("opal_settings", db.meta, Column("family_id", Integer, primary_key=True), Column("data", Text, default="{}"), extend_existing=True)
    asks = Table("opal_time_asks", db.meta,
        Column("id", Integer, primary_key=True), Column("family_id", Integer, index=True), Column("member_id", Integer, index=True), Column("kind", String(12)),   # time | reading | homework
        Column("minutes", Integer, default=0), Column("reason", String(40), default=""), Column("note", String(160), default=""), Column("image", String(200), default=""),
        Column("status", String(10), default="open"), Column("created", Float), Column("decided_by", Integer, default=0), Column("decided_at", Float, default=0), extend_existing=True)
    bank = Table("opal_bank", db.meta,
        Column("id", Integer, primary_key=True), Column("member_id", Integer, index=True), Column("delta", Integer), Column("why", String(80)), Column("key", String(40), default="", index=True),
        Column("at", Float), extend_existing=True)
    audit = Table("opal_audit", db.meta,
        Column("id", Integer, primary_key=True), Column("family_id", Integer, index=True), Column("about", Integer, default=0), Column("actor", Integer, default=0),
        Column("kind", String(20)), Column("text", String(200)), Column("at", Float, index=True), extend_existing=True)
    quizzes = Table("opal_quizzes", db.meta,
        Column("id", String(24), primary_key=True), Column("member_id", Integer, index=True), Column("subject", String(20)), Column("answers", Text), Column("created", Float),
        Column("done", Integer, default=0), Column("score", Integer, default=0), extend_existing=True)
    db.meta.create_all(db.engine, tables=[settings, asks, bank, audit, quizzes])

    members = core.family_members

    # ------------------------------------------------------------ settings
    def conf(fid):
        row = db.one(select(settings).where(settings.c.family_id == fid))
        d = dict(TOGGLES)
        if row:
            try:
                d.update(json.loads(row["data"] or "{}"))
            except ValueError:
                pass
        return d

    def save_conf(fid, d):
        db.run(delete(settings).where(settings.c.family_id == fid))
        db.run(insert(settings).values(family_id=fid, data=json.dumps(d)))

    @app.get("/api/opal/settings")
    @need
    def get_settings():
        d = conf(g.m["family_id"])
        return jsonify(settings={k: bool(d.get(k)) for k in TOGGLES}, focus_until=d.get("focus_until", 0), focus_by=d.get("focus_by", 0), reasons=REASONS)

    @app.post("/api/opal/settings")
    @parent_only
    def set_settings():
        b = request.get_json(silent=True) or {}
        d = conf(g.m["family_id"])
        changed = [k for k in TOGGLES if k in b and bool(b[k]) != bool(d.get(k))]
        for k in changed:
            d[k] = bool(b[k])
        save_conf(g.m["family_id"], d)
        for k in changed:
            log(g.m["family_id"], 0, g.m["id"], "rule", f"{g.m['name']} turned {'on' if d[k] else 'off'} {NAMES[k]}")
        return jsonify(ok=True)

    NAMES = {"grace": "Finish the round", "rollover": "weekend rollover", "reading": "reading for minutes", "homework": "homework photos for minutes",
             "quiz": "study quizzes for minutes", "creative": "the creating bonus", "lowbattery": "low-battery last ping", "asks": "asking for more time"}

    # ------------------------------------------------------------ the activity log: shared, so nothing about a child is hidden from them
    def log(fid, about, actor, kind, text):
        db.run(insert(audit).values(family_id=fid, about=about or 0, actor=actor or 0, kind=kind, text=clean(text, 200), at=time.time()))

    core.opal_log = log

    @app.get("/api/opal/audit")
    @need
    def get_audit():
        t = audit.c
        q = select(audit).where(t.family_id == g.m["family_id"])
        if g.m["role"] != "parent":
            q = q.where((t.about == g.m["id"]) | (t.about == 0))
        rows = db.many(q.order_by(t.id.desc()).limit(120))
        return jsonify(items=[{"id": r["id"], "about": r["about"], "actor": r["actor"], "kind": r["kind"], "text": r["text"], "at": r["at"]} for r in rows])

    WATCH = {("POST", "/api/lock"): "lock", ("POST", "/api/rules"): "rules", ("POST", "/api/blocks"): "pause", ("POST", "/api/routines"): "routine"}

    @app.after_request
    def audit_hook(resp):
        """Rule changes made anywhere in Opal land in the shared log."""
        try:
            m = getattr(g, "m", None)
            if not m or resp.status_code != 200 or request.method not in ("POST", "DELETE"):
                return resp
            path, fid, b = request.path, m["family_id"], (request.get_json(silent=True) or {})
            name = lambda i: next((x["name"] for x in members(fid) if x["id"] == i), "someone")
            if path == "/api/lock" and request.method == "POST":
                who = int(b.get("member") or 0) if str(b.get("member") or "").isdigit() else 0
                log(fid, who, m["id"], "lock", f"{m['name']} locked {name(who)}'s devices for {b.get('minutes') or 'a while'} min" + (f": {clean(b.get('reason'), 60)}" if b.get("reason") else ""))
            elif re.fullmatch(r"/api/lock/\d+/release", path):
                who = int(path.split("/")[3]); log(fid, who, m["id"], "unlock", f"{m['name']} unlocked {name(who)}'s devices")
            elif path == "/api/lock/ask":
                log(fid, m["id"], m["id"], "ask", f"{m['name']} asked to be unlocked")
            elif path == "/api/rules" and request.method == "POST":
                lims = b.get("limits") or {}
                txt = ", ".join(f"{name(int(k))}: {v} min a day" if v else f"{name(int(k))}: no limit" for k, v in lims.items() if str(k).isdigit())
                log(fid, int(next(iter(lims))) if len(lims) == 1 and str(next(iter(lims))).isdigit() else 0, m["id"], "rule", f"{m['name']} changed the daily limits" + (f" ({txt})" if txt else "") if lims else f"{m['name']} updated the house rules")
            elif path == "/api/blocks" and request.method == "POST":
                who = int(b.get("member") or 0) if str(b.get("member") or "").isdigit() else 0
                log(fid, who, m["id"], "pause", f"{m['name']} paused games for {name(who)}" + (f" for {b.get('minutes')} min" if b.get("minutes") else ""))
            elif re.fullmatch(r"/api/blocks/\d+", path) and request.method == "DELETE":
                log(fid, 0, m["id"], "pause", f"{m['name']} resumed paused apps")
            elif path == "/api/routines" and request.method == "POST":
                log(fid, 0, m["id"], "routine", f"{m['name']} added a smart routine")
            elif path == "/api/location" and request.method == "POST":
                last_ping(m, b)
        except Exception:
            pass
        return resp

    # ------------------------------------------------------------ last ping at 3% battery
    def last_ping(m, b):
        try:
            bat = int(b.get("battery")) if b.get("battery") is not None else -1
        except (TypeError, ValueError):
            return
        if not (0 < bat <= 3) or not conf(m["family_id"]).get("lowbattery") or m["role"] != "child":
            return
        key = "ping:" + datetime.date.today().isoformat()
        if db.one(select(bank).where(bank.c.member_id == m["id"], bank.c.key == key)):
            return
        db.run(insert(bank).values(member_id=m["id"], delta=0, why="last ping", key=key, at=time.time()))
        shared = core.sharing_state(m) == "on"
        lat, lng = (b.get("lat"), b.get("lng")) if shared else (None, None)
        for p in members(m["family_id"]):
            if p["role"] == "parent":
                core.push(p["id"], "kudos", {"title": f"\U0001FAAB {m['name']}'s phone is almost flat ({bat}%)", "text": "Here's where it was last. It may switch off soon." if shared else "It may switch off soon."})
        core.say(m["family_id"], m["id"], f"\U0001FAAB {m['name']}'s phone is at {bat}%." + (" Last location saved." if shared else ""), kind="checkin", lat=lat, lng=lng)
        log(m["family_id"], m["id"], m["id"], "alert", f"Low-battery last ping from {m['name']} at {bat}%")

    # ------------------------------------------------------------ the screen bank
    def balance(mid):
        return sum(r["delta"] for r in db.many(select(bank.c.delta).where(bank.c.member_id == mid)))

    def credit(m, minutes, why, key=""):
        if key and db.one(select(bank).where(bank.c.member_id == m["id"], bank.c.key == key)):
            return 0
        db.run(insert(bank).values(member_id=m["id"], delta=int(minutes), why=why[:80], key=key, at=time.time()))
        return int(minutes)

    def kid_limit(m):
        row = db.one(select(db.members).where(db.members.c.id == m["id"]))
        return core.limit_of(row) if row else 0

    def auto_credits(m):
        """Weekday leftovers roll to the weekend; creating earns minutes. Worked out when the bank is opened, once per day."""
        if m["role"] != "child":
            return
        c = conf(m["family_id"])
        today = datetime.date.fromisoformat(core.kid_today(m))
        lim = kid_limit(m)
        rows = db.many(select(db.screentime).where(db.screentime.c.member_id == m["id"], db.screentime.c.day >= (today - datetime.timedelta(days=8)).isoformat()))
        by = {}
        for r in rows:
            by.setdefault(r["day"], []).append(r)
        if c.get("rollover") and lim and today.weekday() >= 5:      # at the weekend: unused weekday minutes (Mon-Fri this week), at most 30 in all
            monday = today - datetime.timedelta(days=today.weekday())
            left = sum(max(0, lim - sum(r["sec"] for r in by.get((monday + datetime.timedelta(days=i)).isoformat(), []) if r["cat"] in core.LIMITED) / 60)
                       for i in range(5) if by.get((monday + datetime.timedelta(days=i)).isoformat()))
            left = int(min(30, left) // 5 * 5)
            if left:
                credit(m, left, "Saved from this week's school days", f"roll:{monday.isoformat()}")
        for i in range(1, 8):
            d = today - datetime.timedelta(days=i)
            apps = by.get(d.isoformat(), [])
            lang = sum(r["sec"] for r in apps if re.search(r"duolingo|babbel|memrise|busuu|lingq|rosetta|drops|mondly|hellotalk|tandem|pimsleur", f"{r['label']} {r['pkg']}".lower())) / 60
            if lang >= 10:                                          # learning a language earns a bonus on top (half the time again, up to 20)
                credit(m, min(20, int(lang // 2)), f"Language practice on {d.strftime('%A')}", f"lang:{d.isoformat()}")
            if c.get("creative"):
                made = sum(r["sec"] for r in apps if classify(r["label"], r["pkg"], r["cat"])[0] == "creative") / 60
                n = int(made // 30)
                if n:
                    credit(m, min(30, n * 10), f"Created for {int(made)} min on {d.strftime('%A')}", f"make:{d.isoformat()}")

    @app.get("/api/opal/bank")
    @need
    def get_bank():
        who = core.same_family(int(request.args.get("member") or g.m["id"])) if str(request.args.get("member") or g.m["id"]).isdigit() else None
        if not who or (who["id"] != g.m["id"] and g.m["role"] != "parent"):
            return err("Not found.", 404)
        auto_credits(who)
        rows = db.many(select(bank).where(bank.c.member_id == who["id"], bank.c.delta != 0).order_by(bank.c.id.desc()).limit(30))
        day = core.kid_today(who)
        grace = bool(db.one(select(bank).where(bank.c.member_id == who["id"], bank.c.key == "grace:" + day)))
        return jsonify(balance=balance(who["id"]), history=[{"delta": r["delta"], "why": r["why"], "at": r["at"]} for r in rows], grace_used=grace, settings=conf(who["family_id"]))

    @app.post("/api/opal/bank/spend")
    @need
    def spend_bank():
        m = g.m
        mins = int((request.get_json(silent=True) or {}).get("minutes") or 0)
        if mins < 5 or mins > 120:
            return err("Pick between 5 and 120 minutes.")
        if balance(m["id"]) < mins:
            return err("You don't have that many minutes saved.")
        db.run(insert(bank).values(member_id=m["id"], delta=-mins, why="Spent today", key="", at=time.time()))
        db.run(insert(db.bonus).values(member_id=m["id"], day=core.kid_today(m), minutes=mins, created=time.time()))
        log(m["family_id"], m["id"], m["id"], "bank", f"{m['name']} used {mins} saved minutes")
        core.push_family(m["family_id"], "member", {"id": m["id"]})
        return jsonify(ok=True, balance=balance(m["id"]))

    @app.post("/api/opal/grace")
    @need
    def finish_round():
        m = g.m
        if m["role"] != "child":
            return err("Finish the round is for kids.")
        if not conf(m["family_id"]).get("grace"):
            return err("Your parents turned this off.")
        day = core.kid_today(m)
        if db.one(select(bank).where(bank.c.member_id == m["id"], bank.c.key == "grace:" + day)):
            return err("You've used Finish the round today. Ask a parent for more time.")
        db.run(insert(bank).values(member_id=m["id"], delta=0, why="Finish the round", key="grace:" + day, at=time.time()))
        db.run(insert(db.bonus).values(member_id=m["id"], day=day, minutes=10, created=time.time()))
        log(m["family_id"], m["id"], m["id"], "bank", f"{m['name']} used Finish the round (+10 min)")
        core.push_family(m["family_id"], "member", {"id": m["id"]})
        return jsonify(ok=True, minutes=10)

    # ------------------------------------------------------------ asks: more time, reading, homework photo
    def ask_view(r):
        return {"id": r["id"], "member": r["member_id"], "kind": r["kind"], "minutes": r["minutes"], "reason": r["reason"], "note": r["note"], "image": r["image"],
                "status": r["status"], "at": r["created"], "decided_by": r["decided_by"]}

    @app.get("/api/opal/asks")
    @need
    def list_asks():
        t = asks.c
        q = select(asks).where(t.family_id == g.m["family_id"], t.created > time.time() - 7 * 86400)
        if g.m["role"] != "parent":
            q = q.where(t.member_id == g.m["id"])
        return jsonify(asks=[ask_view(r) for r in db.many(q.order_by(t.id.desc()).limit(40))])

    @app.post("/api/opal/asks")
    @need
    def make_ask():
        m, b = g.m, request.get_json(silent=True) or {}
        kind = b.get("kind") if b.get("kind") in ("time", "reading", "homework") else "time"
        c = conf(m["family_id"])
        if m["role"] != "child":
            return err("This is for kids.")
        if not c.get({"time": "asks", "reading": "reading", "homework": "homework"}[kind]):
            return err("Your parents turned this off.")
        if core.limited(f"ask:{m['id']}", 12):
            return err("That's a lot of asks. Wait a bit.", 429)
        mins = int(b.get("minutes") or 0) if str(b.get("minutes") or "").isdigit() else 0
        if kind == "time" and not 5 <= mins <= 60:
            return err("Ask for 5 to 60 minutes.")
        if kind == "reading" and not 5 <= mins <= 180:
            return err("How many minutes did you read?")
        image = str(b.get("image") or "")
        if kind == "homework" and not re.fullmatch(r"/api/img/[\w-]{8,80}", image):
            return err("Add a photo of your homework first.")
        reason = b.get("reason") if b.get("reason") in REASONS else ""
        if kind == "homework":
            mins = 15
        aid = db.run(insert(asks).values(family_id=m["family_id"], member_id=m["id"], kind=kind, minutes=mins, reason=reason, note=clean(b.get("note"), 160), image=image, status="open", created=time.time()))
        what = {"time": f"asks for {mins} more minutes" + (f" ({reason.lower()})" if reason else ""), "reading": f"read for {mins} minutes" + (f": {clean(b.get('note'), 60)}" if b.get("note") else ""),
                "homework": "finished their homework (photo)"}[kind]
        for p in members(m["family_id"]):
            if p["role"] == "parent":
                core.push(p["id"], "kudos", {"title": f"{m['name']} {what}", "text": "Open Opal to say yes or no."})
                core.push(p["id"], "ask", {"id": aid})
        log(m["family_id"], m["id"], m["id"], "ask", f"{m['name']} {what}")
        return jsonify(id=aid)

    @app.post("/api/opal/asks/<int:aid>")
    @parent_only
    def decide_ask(aid):
        r = db.one(select(asks).where(asks.c.id == aid, asks.c.family_id == g.m["family_id"]))
        if not r or r["status"] != "open":
            return err("That's already been answered.", 404)
        kid = core.same_family(r["member_id"])
        if not kid:
            return err("Not found.", 404)
        ok = bool((request.get_json(silent=True) or {}).get("ok"))
        db.run(update(asks).where(asks.c.id == aid).values(status="yes" if ok else "no", decided_by=g.m["id"], decided_at=time.time()))
        got = 0
        if ok:
            if r["kind"] == "time":
                db.run(insert(db.bonus).values(member_id=kid["id"], day=core.kid_today(kid), minutes=r["minutes"], created=time.time())); got = r["minutes"]
            elif r["kind"] == "reading":
                got = credit(kid, max(5, r["minutes"] // 2), f"Read for {r['minutes']} min")
            else:
                got = credit(kid, 15, "Homework done")
        what = {"time": f"{r['minutes']} more minutes", "reading": "reading minutes", "homework": "the homework photo"}[r["kind"]]
        core.push(kid["id"], "kudos", {"title": (f"Yes! +{got} min" if ok else "Not this time") + f" for {what}", "text": f"From {g.m['name']}"})
        core.push_family(g.m["family_id"], "member", {"id": kid["id"]})
        log(g.m["family_id"], kid["id"], g.m["id"], "ask", f"{g.m['name']} said {'yes' if ok else 'no'} to {kid['name']}'s {what}" + (f" (+{got} min)" if ok and got else ""))
        return jsonify(ok=True, minutes=got)

    # ------------------------------------------------------------ study quiz: three right answers earn 15 minutes (twice a day)
    def math_q(age):
        hard = (age or 10) >= 11
        kind = random.choice(["times", "add", "sub", "div"] + (["frac", "pct"] if hard else []))
        if kind == "times":
            a, b = random.randint(2, 12), random.randint(2, 12); return f"{a} × {b} = ?", str(a * b)
        if kind == "add":
            a, b = random.randint(12, 499 if hard else 99), random.randint(12, 499 if hard else 99); return f"{a} + {b} = ?", str(a + b)
        if kind == "sub":
            a = random.randint(30, 500 if hard else 100); b = random.randint(5, a - 1); return f"{a} − {b} = ?", str(a - b)
        if kind == "div":
            b, c = random.randint(2, 12), random.randint(2, 12); return f"{b * c} ÷ {b} = ?", str(c)
        if kind == "frac":
            d = random.choice([2, 4, 5, 10]); n = random.randint(1, d - 1); w = d * random.randint(2, 9); return f"What is {n}/{d} of {w}?", str(w * n // d)
        p = random.choice([10, 20, 25, 50]); w = random.choice([20, 40, 60, 80, 100, 120, 200]); return f"What is {p}% of {w}?", str(w * p // 100)

    def ai_questions(subject, age):
        key = os.environ.get("OPENAI_API_KEY", "")
        if not key:
            return None
        try:
            r = requests.post("https://api.openai.com/v1/chat/completions", timeout=20, headers={"Authorization": "Bearer " + key}, json={
                "model": os.environ.get("OPAL_MODEL", "gpt-5-mini"), "reasoning_effort": "low", "response_format": {"type": "json_object"},
                "messages": [{"role": "system", "content": "You write short school quiz questions for a child. Reply as JSON {\"questions\":[{\"q\":\"...\",\"options\":[\"...\",\"...\",\"...\"],\"answer\":0}]} with exactly 3 multiple-choice questions, 3 options each, answer is the index of the right option. Kind, age-appropriate, factual, no trick questions."},
                             {"role": "user", "content": f"Subject: {subject}. Age: {age or 10}."}]})
            qs = json.loads(r.json()["choices"][0]["message"]["content"])["questions"][:3]
            out = []
            for q in qs:
                opts = [str(o)[:80] for o in q["options"]][:3]
                if len(opts) == 3 and int(q["answer"]) in (0, 1, 2):
                    out.append({"q": str(q["q"])[:200], "options": opts, "answer": opts[int(q["answer"])]})
            return out if len(out) == 3 else None
        except Exception:
            return None

    @app.post("/api/opal/quiz")
    @need
    def new_quiz():
        m = g.m
        if not conf(m["family_id"]).get("quiz"):
            return err("Your parents turned quizzes off.")
        subject = (request.get_json(silent=True) or {}).get("subject")
        subject = subject if subject in ("maths", "science", "english", "history", "geography") else "maths"
        if core.limited(f"quiz:{m['id']}", 20):
            return err("Take a little break first.", 429)
        age = core.age_of(m.get("birthday"), m.get("birth_year") or 0)
        qs = ai_questions(subject, age) if subject != "maths" else None
        if not qs:
            subject = "maths" if subject == "maths" or not qs else subject
            qs = []
            for _ in range(3):
                q, a = math_q(age); qs.append({"q": q, "options": [], "answer": a})
        qid = secrets.token_urlsafe(12)
        db.run(insert(quizzes).values(id=qid, member_id=m["id"], subject=subject, answers=json.dumps([q["answer"] for q in qs]), created=time.time()))
        return jsonify(id=qid, subject=subject, questions=[{"q": q["q"], "options": q["options"]} for q in qs])

    @app.post("/api/opal/quiz/<qid>")
    @need
    def check_quiz(qid):
        m = g.m
        row = db.one(select(quizzes).where(quizzes.c.id == qid, quizzes.c.member_id == m["id"]))
        if not row or row["done"] or time.time() - row["created"] > 1800:
            return err("That quiz has ended. Start a new one.", 404)
        given = (request.get_json(silent=True) or {}).get("answers") or []
        right = json.loads(row["answers"])
        marks = [str(given[i]).strip().replace(" ", "").lower() == str(right[i]).replace(" ", "").lower() if i < len(given) else False for i in range(len(right))]
        score = sum(marks)
        db.run(update(quizzes).where(quizzes.c.id == qid).values(done=1, score=score))
        got = 0
        if score == len(right) and m["role"] == "child":
            day = core.kid_today(m)
            n = len([1 for r in db.many(select(bank.c.key).where(bank.c.member_id == m["id"], bank.c.key.like(f"quiz:{day}:%")))])
            if n < 2:
                got = credit(m, 15, f"Aced a {row['subject']} quiz", f"quiz:{day}:{n}")
                log(m["family_id"], m["id"], m["id"], "bank", f"{m['name']} aced a {row['subject']} quiz (+15 min)")
        return jsonify(score=score, of=len(right), marks=marks, answers=right, minutes=got)

    @app.post("/api/opal/tutor")
    @need
    def tutor():
        """Homework help that explains and gives hints, never just the answer."""
        q = clean((request.get_json(silent=True) or {}).get("q"), 600)
        if not q:
            return err("What are you working on?")
        if core.limited(f"tutor:{g.m['id']}", 30):
            return err("Take a short break, then ask again.", 429)
        key = os.environ.get("OPENAI_API_KEY", "")
        if not key:
            return err("The study helper isn't switched on yet.", 503)
        age = core.age_of(g.m.get("birthday"), g.m.get("birth_year") or 0)
        try:
            r = requests.post("https://api.openai.com/v1/chat/completions", timeout=25, headers={"Authorization": "Bearer " + key}, json={
                "model": os.environ.get("OPAL_MODEL", "gpt-5-mini"), "reasoning_effort": "low",
                "messages": [{"role": "system", "content": f"You are a friendly study buddy for a {age or 10}-year-old. Help them understand: explain the idea, give a hint or a similar worked example, then ask them to try the next step. Never just give the final answer to homework. Keep it under 120 words. If they seem upset or unsafe, kindly suggest talking to a parent."},
                             {"role": "user", "content": q}]})
            text = r.json()["choices"][0]["message"]["content"]
        except Exception:
            return err("I couldn't think just now. Try again.", 502)
        return jsonify(answer=str(text)[:1200])

    BREAKS = ["Stretch for two minutes: reach up, touch your toes, roll your shoulders.", "Drink a glass of water and look out of a window for a minute.", "Draw something you can see from where you're sitting.",
              "Do 15 star jumps.", "Go and say something kind to someone at home.", "Read two pages of a book.", "Tidy one small thing: your desk, your bag, your shelf.",
              "Step outside and find three different sounds.", "Build something out of whatever is near you.", "Practise an instrument or sing a song you like."]

    @app.get("/api/opal/break")
    @need
    def break_idea():
        return jsonify(idea=random.choice(BREAKS))

    # ------------------------------------------------------------ activity, usefulness, digest, advisor
    def day_activity(kid, day):
        rows = db.many(select(db.screentime).where(db.screentime.c.member_id == kid["id"], db.screentime.c.day == day).order_by(db.screentime.c.sec.desc()))
        apps, sums = [], {"productive": 0, "creative": 0, "social": 0, "passive": 0}
        for r in rows:
            badge, ctx = classify(r["label"], r["pkg"], r["cat"])
            sums[badge] += r["sec"]
            apps.append({"label": r["label"] or r["pkg"], "sec": r["sec"], "badge": badge, "context": ctx, "last": r["updated"], "device": r.get("device") or ""})
        total = sum(sums.values())
        score = round((sums["productive"] + sums["creative"] + .5 * sums["social"]) / total * 100) if total else None
        return {"day": day, "total": total, "sums": sums, "score": score, "apps": apps}

    def may_see_kid(kid):
        return kid and (kid["id"] == g.m["id"] or (g.m["role"] == "parent" and kid["role"] == "child"))

    @app.get("/api/opal/activity")
    @need
    def activity():
        kid = core.same_family(int(request.args.get("member") or g.m["id"])) if str(request.args.get("member") or g.m["id"]).isdigit() else None
        if not may_see_kid(kid):
            return err("Not found.", 404)
        today = datetime.date.fromisoformat(core.kid_today(kid))
        days = [day_activity(kid, (today - datetime.timedelta(days=i)).isoformat()) for i in range(7)]
        return jsonify(member=kid["id"], today=days[0], week=[{"day": d["day"], "total": d["total"], "score": d["score"], "sums": d["sums"]} for d in days],
                       digest=digest(kid, days), advice=advice(kid, days), prompt=PROMPTS[today.isocalendar()[1] % len(PROMPTS)])

    def mins(sec):
        sec = int(sec); return f"{sec // 3600}h {sec % 3600 // 60}m" if sec >= 3600 else f"{sec // 60}m"

    def digest(kid, days):
        t, rest = days[0], [d for d in days[1:] if d["total"]]
        out = []
        good = t["sums"]["productive"] + t["sums"]["creative"]
        if good:
            top = next((a for a in t["apps"] if a["badge"] in ("productive", "creative")), None)
            out.append(f"{mins(good)} learning or creating today" + (f", mostly {top['label']}" if top else "") + ".")
        else:
            out.append("No learning or creating apps used today yet." if t["total"] else "No screen time counted today yet.")
        if rest:
            avg = sum(d["total"] for d in rest) / len(rest)
            diff = t["total"] - avg
            out.append(f"{mins(t['total'])} on screens today, " + ("about the same as usual." if abs(diff) < 900 else f"{mins(abs(diff))} {'more' if diff > 0 else 'less'} than their daily average ({mins(avg)})."))
        else:
            out.append(f"{mins(t['total'])} on screens today.")
        lim = kid_limit(kid)
        if lim:
            under = sum(1 for d in days if d["total"] and d["total"] <= lim * 60)
            out.append(f"Stayed within the {lim}-minute limit on {under} of the last {len([d for d in days if d['total']])} days with screen time.")
        else:
            out.append(f"Usefulness score today: {t['score']}." if t["score"] is not None else "Set a daily limit to see how they're doing against it.")
        return out[:3]

    def advice(kid, days):
        out, lim = [], kid_limit(kid)
        counted = [d for d in days if d["total"]]
        if lim and len(counted) >= 5:
            under = sum(1 for d in counted if d["total"] <= lim * 60)
            if under >= 5:
                out.append({"id": "weekend30", "title": f"Reward {first(kid['name'])}'s week", "text": f"{under} days within the limit. Add 30 bonus minutes for the weekend?", "action": "bonus", "minutes": 30})
            over = sum(1 for d in counted if d["total"] > lim * 60)
            if over >= 3:
                out.append({"id": "pause", "title": "The limit is often going over", "text": f"Over on {over} days. A routine that pauses games at homework time can help.", "action": "routines"})
        cr = sum(d["sums"]["creative"] for d in counted)
        if cr >= 3600 and not conf(kid["family_id"]).get("creative"):
            out.append({"id": "creative", "title": "They're making things", "text": f"{mins(cr)} creating this week. Turn on the creating bonus?", "action": "toggle", "key": "creative"})
        passive = sum(d["sums"]["passive"] for d in counted); total = sum(d["total"] for d in counted)
        if total and passive / total > .8 and total > 5 * 3600:
            out.append({"id": "quiz", "title": "Mostly watching and scrolling", "text": "Study quizzes let them earn time by learning instead.", "action": "toggle", "key": "quiz"})
        if not lim and counted:
            out.append({"id": "limit", "title": "No daily limit yet", "text": f"They average {mins(total / len(counted))} a day. Setting a limit turns on rollover and streaks.", "action": "limit"})
        return out[:3]

    def first(n):
        return str(n or "").split(" ")[0]

    @app.post("/api/opal/advice")
    @parent_only
    def apply_advice():
        b = request.get_json(silent=True) or {}
        kid = core.same_family(int(b.get("member") or 0)) if str(b.get("member") or "").isdigit() else None
        if not kid or kid["role"] != "child":
            return err("Not found.", 404)
        if b.get("action") == "bonus":
            today = datetime.date.fromisoformat(core.kid_today(kid))
            sat = today + datetime.timedelta(days=(5 - today.weekday()) % 7)
            mins_ = max(5, min(60, int(b.get("minutes") or 30)))
            db.run(insert(db.bonus).values(member_id=kid["id"], day=sat.isoformat(), minutes=mins_, created=time.time()))
            core.push(kid["id"], "kudos", {"title": f"\U0001F389 +{mins_} min this Saturday", "text": f"{g.m['name']} says well done for this week."})
            log(kid["family_id"], kid["id"], g.m["id"], "bank", f"{g.m['name']} gave {kid['name']} {mins_} bonus minutes for Saturday")
            return jsonify(ok=True)
        if b.get("action") == "toggle" and b.get("key") in TOGGLES:
            d = conf(kid["family_id"]); d[b["key"]] = True; save_conf(kid["family_id"], d)
            log(kid["family_id"], 0, g.m["id"], "rule", f"{g.m['name']} turned on {NAMES[b['key']]}")
            return jsonify(ok=True)
        return err("Nothing to do.")

    # ------------------------------------------------------------ family focus mode
    QUIET_KINDS = {"wave", "question", "kudos", "challenge", "plan", "list", "chores", "message", "walk", "ask"}

    @app.post("/api/opal/focus")
    @need
    def set_focus():
        b = request.get_json(silent=True) or {}
        minutes = int(b.get("minutes") or 0) if str(b.get("minutes") or "0").isdigit() else 0
        d = conf(g.m["family_id"])
        d["focus_until"] = time.time() + min(240, minutes) * 60 if minutes else 0
        d["focus_by"] = g.m["id"]
        save_conf(g.m["family_id"], d)
        text = f"{g.m['name']} started family time for {minutes} min: notifications that can wait are held" if minutes else f"{g.m['name']} ended family time"
        core.say(g.m["family_id"], g.m["id"], text)
        core.push_family(g.m["family_id"], "focus", {"until": d["focus_until"], "by": g.m["id"], "name": g.m["name"]})
        log(g.m["family_id"], 0, g.m["id"], "focus", text)
        return jsonify(ok=True, until=d["focus_until"])

    real_note = core.web_note

    def quiet_note(kind, payload):
        """During family time, the notifications that can wait don't buzz (they still arrive in the app). SOS and safety always get through."""
        note = real_note(kind, payload)
        if not note or kind not in QUIET_KINDS or (payload or {}).get("urgent") or (payload or {}).get("kind") in ("sos", "pickup", "late"):
            return note
        fid = (payload or {}).get("_fid")
        return note if not fid or conf(fid).get("focus_until", 0) < time.time() else None

    core.web_note = quiet_note
    real_push = core.push

    def push_with_family(member_id, kind, payload):
        if kind in QUIET_KINDS and isinstance(payload, dict) and "_fid" not in payload:
            row = db.one(select(db.members.c.family_id).where(db.members.c.id == member_id))
            if row and conf(row["family_id"]).get("focus_until", 0) > time.time():
                payload = {**payload, "_fid": row["family_id"]}
        return real_push(member_id, kind, payload)

    core.push = push_with_family
