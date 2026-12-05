"""Opal 8.3: the phone protects, the family agrees.

Phone protections (set by a parent, enforced on the child's Android phone, reported back here):
  Screen Shield (on-device text scan + auto-close), cool-down between high-stimulation apps, morning first-unlock checklist, weekend offline time,
  school hours, slow-feed notification digests, late-night DM curfew, bedtime volume & light taper, hearing guard, crash check, driving mode,
  scroll speed bump, 20-20-20 eye breaks, new-app alerts, charging dock check, steps bonus, tamper & VPN checks, personal-info warnings.
Family tools: screen-time proposals (AI-assisted), a family tech contract, a bounty board, age tiers, trusted-adult arrival links, travel presets,
  High / Low / Learned, a watch & discuss queue, pause-the-debate, a wishlist with a 72-hour cool-off and real-hours prices, free-trial reminders,
  explain-what-you-learned, check-a-claim, co-play ideas, graduation export, study-together rooms.
Nothing here stores screen contents: the phone reports only the app, the time and the category."""

import datetime
import json
import os
import re
import secrets
import time

import requests
from flask import Response, g, jsonify, request
from sqlalchemy import Boolean, Column, Float, Integer, String, Table, Text

GUARD = {"shield": "off", "exempt": [], "cooldown": False, "morning": {"on": False, "items": ["Brush teeth", "Get dressed", "Make your bed"], "until": 11},
         "sabbath": {"on": False, "day": 6, "from": 9, "to": 13}, "school": {"on": False, "days": [0, 1, 2, 3, 4], "from": "08:00", "to": "15:00"},
         "slowfeed": False, "dmcurfew": False, "tone": True, "links": True, "radar": True, "taper": False, "hearing": True, "crash": False, "driving": False,
         "speedbump": True, "eyebreak": False, "installs": True, "dock": False, "steps": False, "vault": False, "leak": True, "darkpatterns": True, "aihomework": True,
         "livelock": False, "live_until": 0, "adbadge": True, "audio": True}
TIERS = [(0, 5, 60, "Under 6"), (6, 9, 90, "6 to 9"), (10, 12, 120, "10 to 12"), (13, 15, 150, "13 to 15"), (16, 99, 180, "16 and up")]
PRESETS = {"roadtrip": ("Road trip", 60, {"slowfeed": False, "speedbump": False}, "More screen time for the car, no speed bumps."),
           "camp": ("Summer camp", -30, {"dmcurfew": True, "slowfeed": True}, "Less screen time, quiet messages at night, notifications in digests."),
           "exams": ("Exam week", -45, {"cooldown": True, "eyebreak": True, "slowfeed": True}, "Less leisure time, cool-downs and eye breaks on, notifications held."),
           "holiday": ("Holiday", 30, {}, "A bit of extra time every day.")}
HLL = ("high", "low", "learned")
CATS = {"explicit": "Explicit content", "violence": "Graphic violence", "selfharm": "Self-harm content", "hate": "Hate or bullying", "scam": "Scam or phishing", "live": "Going live"}


def register(core):
    app, db = core.app, core.db
    select, insert, update, delete = core.select, core.insert, core.update, core.delete
    need, parent_only, err, clean = core.need, core.parent_only, core.err, core.clean
    members, log = core.family_members, core.opal_log

    T = lambda name, *cols: Table(name, db.meta, Column("id", Integer, primary_key=True), *cols, extend_existing=True)
    state = Table("opal_device_state", db.meta, Column("member_id", Integer, primary_key=True), Column("data", Text, default="{}"), extend_existing=True)
    incidents = T("opal_incidents", Column("family_id", Integer, index=True), Column("member_id", Integer, index=True), Column("app", String(60)), Column("cat", String(20)),
                  Column("mistake", Boolean, default=False), Column("at", Float))
    proposals = T("opal_proposals", Column("family_id", Integer, index=True), Column("member_id", Integer), Column("minutes", Integer), Column("why", String(300)),
                  Column("text", Text), Column("status", String(8), default="open"), Column("at", Float))
    contract = Table("opal_contract", db.meta, Column("family_id", Integer, primary_key=True), Column("text", Text), Column("signs", Text, default="{}"), Column("updated", Float), extend_existing=True)
    bounties = T("opal_bounties", Column("family_id", Integer, index=True), Column("title", String(80)), Column("minutes", Integer, default=0), Column("cash", Integer, default=0),
                 Column("by", Integer), Column("taker", Integer, default=0), Column("status", String(8), default="open"), Column("at", Float))
    watches = T("opal_watch_links", Column("family_id", Integer, index=True), Column("member_id", Integer), Column("token", String(40), index=True), Column("label", String(60)),
                Column("until", Float), Column("by", Integer))
    hll = T("opal_hll", Column("family_id", Integer, index=True), Column("member_id", Integer), Column("day", String(10)), Column("data", Text), Column("at", Float))
    queue = T("opal_queue", Column("family_id", Integer, index=True), Column("by", Integer), Column("url", String(400)), Column("title", String(120)), Column("done", Boolean, default=False), Column("at", Float))
    wishes = T("opal_wishes", Column("family_id", Integer, index=True), Column("member_id", Integer), Column("title", String(80)), Column("price", Float, default=0),
               Column("status", String(8), default="wait"), Column("at", Float))
    trials = T("opal_trials", Column("family_id", Integer, index=True), Column("member_id", Integer, default=0), Column("name", String(60)), Column("price", String(20), default=""),
               Column("ends", Float), Column("by", Integer), Column("at", Float))
    daily = T("opal_daily", Column("member_id", Integer, index=True), Column("day", String(10), index=True), Column("kind", String(10)), Column("value", Text))
    db.meta.create_all(db.engine, tables=[state, incidents, proposals, contract, bounties, watches, hll, queue, wishes, trials, daily])

    settings = db.meta.tables["opal_settings"]

    def conf(fid):
        row = db.one(select(settings).where(settings.c.family_id == fid))
        try:
            return json.loads(row["data"] or "{}") if row else {}
        except ValueError:
            return {}

    def save_conf(fid, d):
        db.run(delete(settings).where(settings.c.family_id == fid))
        db.run(insert(settings).values(family_id=fid, data=json.dumps(d)))

    def guard_of(fid):
        d = conf(fid).get("guard") or {}
        out = json.loads(json.dumps(GUARD))
        for k, v in d.items():
            if k in out:
                out[k] = {**out[k], **v} if isinstance(out[k], dict) and isinstance(v, dict) else v
        return out

    def first(n):
        return str(n or "").split(" ")[0]

    def parents(fid):
        return [p for p in members(fid) if p["role"] == "parent"]

    def tell_parents(fid, title, text):
        for p in parents(fid):
            core.push(p["id"], "kudos", {"title": title, "text": text})

    def kid_of(mid):
        k = core.same_family(mid) if str(mid).isdigit() else None
        return k if k and k["role"] == "child" else None

    def today(m):
        return core.kid_today(m)

    def now_local(m):
        return datetime.datetime.utcfromtimestamp(time.time() - (m.get("tz_offset") or 0) * 60)

    def bank_credit(m, minutes, why, key=""):
        bank = db.meta.tables["opal_bank"]
        if key and db.one(select(bank).where(bank.c.member_id == m["id"], bank.c.key == key)):
            return 0
        db.run(insert(bank).values(member_id=m["id"], delta=int(minutes), why=why[:80], key=key, at=time.time()))
        return int(minutes)

    def frozen(fid):
        return conf(fid).get("freeze_until", 0) > time.time()

    # ------------------------------------------------------------ phone protections (parents set, the child's phone reads)
    @app.get("/api/opal/guard")
    @need
    def get_guard():
        fid, c = g.m["family_id"], conf(g.m["family_id"])
        cw = c.get("cowork") or {}
        return jsonify(guard=guard_of(fid), focus_until=c.get("focus_until", 0), freeze_until=c.get("freeze_until", 0), preset=c.get("preset") or None,
                       cowork={"until": cw.get("until", 0), "members": cw.get("members", []), "by": cw.get("by", 0)},
                       bedtime={"from": g.m.get("bed_from") if g.m.get("bed_from") is not None else -1, "to": g.m.get("bed_to") if g.m.get("bed_to") is not None else -1},
                       state=json.loads((db.one(select(state).where(state.c.member_id == g.m["id"])) or {}).get("data") or "{}"))

    @app.post("/api/opal/guard")
    @parent_only
    def set_guard():
        b = request.get_json(silent=True) or {}
        c = conf(g.m["family_id"])
        cur = c.get("guard") or {}
        changed = []
        for k, v in b.items():
            if k not in GUARD:
                continue
            if k == "shield" and v not in ("off", "strict", "balanced", "high"):
                continue
            if k == "exempt":
                v = [clean(x, 120) for x in v if isinstance(x, str)][:40] if isinstance(v, list) else []
            elif isinstance(GUARD[k], dict):
                if not isinstance(v, dict):
                    continue
                v = {kk: vv for kk, vv in v.items() if kk in GUARD[k]}
                if "items" in v:
                    v["items"] = [clean(x, 40) for x in v["items"] if str(x).strip()][:6]
            elif isinstance(GUARD[k], bool):
                v = bool(v)
            elif k == "live_until":
                v = time.time() + max(0, min(240, int(v or 0))) * 60 if int(v or 0) else 0
            if cur.get(k) != v:
                cur[k] = v; changed.append(k)
        c["guard"] = cur
        save_conf(g.m["family_id"], c)
        if changed:
            log(g.m["family_id"], 0, g.m["id"], "rule", f"{g.m['name']} changed phone protections: " + ", ".join(NAMES.get(k, k) for k in changed))
            core.push_family(g.m["family_id"], "guard", {"by": g.m["id"]})
        return jsonify(ok=True, guard=guard_of(g.m["family_id"]))

    NAMES = {"shield": "Screen Shield", "exempt": "Shield exemptions", "cooldown": "app cool-down", "morning": "morning checklist", "sabbath": "offline time",
             "school": "school hours", "slowfeed": "slow feed", "dmcurfew": "night message curfew", "tone": "unkind-message nudges", "links": "scam-link warnings",
             "radar": "group-chat radar", "taper": "bedtime taper", "hearing": "hearing guard", "crash": "crash check", "driving": "driving mode", "speedbump": "scroll speed bump",
             "eyebreak": "20-20-20 eye breaks", "installs": "new-app alerts", "dock": "charging dock check", "steps": "steps bonus", "vault": "lock-screen medical card",
             "leak": "personal-info warnings", "darkpatterns": "game-trick badges", "aihomework": "AI homework coach",
             "livelock": "going-live lock", "live_until": "a going-live window", "adbadge": "ad labels", "audio": "bedside audio mode"}

    # ------------------------------------------------------------ what the phone reports back
    def get_state(mid):
        try:
            return json.loads((db.one(select(state).where(state.c.member_id == mid)) or {}).get("data") or "{}")
        except ValueError:
            return {}

    def put_state(mid, d):
        db.run(delete(state).where(state.c.member_id == mid))
        db.run(insert(state).values(member_id=mid, data=json.dumps(d)))

    PROTECT = {"usage": "screen-time access", "overlay": "the lock screen permission", "shield": "Screen Shield (accessibility)", "listener": "notification access"}

    @app.post("/api/opal/device")
    @need
    def device_report():
        m, b = g.m, request.get_json(silent=True) or {}
        kind, fid = str(b.get("kind") or ""), m["family_id"]
        if m["role"] != "child":
            return jsonify(ok=True)
        if core.limited(f"dev:{m['id']}", 240):
            return err("Too many reports.", 429)
        app_name = clean(b.get("app"), 60)
        st = get_state(m["id"])
        day = today(m)
        once = lambda key: st.get("once", {}).get(key) != day and not st.setdefault("once", {}).update({key: day})
        out = {"ok": True}
        if kind == "state":
            new = {k: bool(b.get(k)) for k in ("safe_mode", "usage", "overlay", "shield", "listener", "vpn")}
            new["cloners"] = [clean(x, 60) for x in (b.get("cloners") or [])][:10]
            old = st.get("device") or {}
            lost = [PROTECT[k] for k in PROTECT if old.get(k) and not new[k]]
            if lost:
                tell_parents(fid, f"{first(m['name'])}'s phone: protection turned off", "Turned off: " + ", ".join(lost) + ". It may just need setting up again.")
                log(fid, m["id"], m["id"], "alert", f"On {m['name']}'s phone, turned off: " + ", ".join(lost))
            if new["safe_mode"] and not old.get("safe_mode"):
                tell_parents(fid, f"{first(m['name'])}'s phone started in safe mode", "Opal can't protect it in safe mode. A restart fixes it.")
                log(fid, m["id"], m["id"], "alert", f"{m['name']}'s phone started in safe mode")
            if new["vpn"] and not old.get("vpn"):
                log(fid, m["id"], m["id"], "alert", f"A VPN switched on on {m['name']}'s phone")
                if once("vpn"):
                    tell_parents(fid, f"A VPN is on on {first(m['name'])}'s phone", "VPNs can be fine (school, privacy) but can also get around filters. Worth a chat.")
            fresh = [x for x in new["cloners"] if x not in (old.get("cloners") or [])]
            if fresh:
                tell_parents(fid, f"App cloner found on {first(m['name'])}'s phone", ", ".join(fresh) + " can run hidden copies of apps.")
                log(fid, m["id"], m["id"], "alert", f"App cloner on {m['name']}'s phone: " + ", ".join(fresh))
            st["device"] = new
        elif kind == "incident":
            cat = b.get("cat") if b.get("cat") in CATS else "explicit"
            iid = db.run(insert(incidents).values(family_id=fid, member_id=m["id"], app=app_name, cat=cat, mistake=False, at=time.time()))
            log(fid, m["id"], m["id"], "shield", f"Screen Shield closed {app_name} on {m['name']}'s phone ({CATS[cat].lower()})")
            for p in parents(fid):
                core.push(p["id"], "kudos", {"title": f"Screen Shield: {CATS[cat]} blocked", "text": f"In {app_name} on {first(m['name'])}'s phone. No screenshot was kept."})
            out["id"] = iid
        elif kind == "mistake":
            r = db.one(select(incidents).where(incidents.c.id == int(b.get("id") or 0), incidents.c.member_id == m["id"]))
            if r:
                db.run(update(incidents).where(incidents.c.id == r["id"]).values(mistake=True))
                log(fid, m["id"], m["id"], "shield", f"{m['name']} said the Screen Shield block in {r['app']} was an accidental pop-up")
        elif kind == "session":
            mins = int(b.get("minutes") or 0)
            if mins >= 30 and once("session:" + app_name):
                log(fid, m["id"], m["id"], "alert", f"{m['name']} scrolled {app_name} for {mins} minutes without a break")
                tell_parents(fid, f"{first(m['name'])}: {mins} min straight on {app_name}", "Long unbroken sessions are where feeds pull kids into loops. Maybe check in about what they're watching.")
        elif kind == "install":
            log(fid, m["id"], m["id"], "install", f"{m['name']} installed {app_name}")
            pkg = clean(b.get("pkg"), 120)
            tell_parents(fid, f"{first(m['name'])} installed {app_name}", "Check its age rating and whether it has in-app purchases" + (f": play.google.com/store/apps/details?id={pkg}" if pkg else "."))
        elif kind == "dock":
            ok = bool(b.get("charging"))
            log(fid, m["id"], m["id"], "dock", f"{m['name']}'s phone at bedtime: " + ("charging" if ok else "not charging"))
            if not ok and once("dock"):
                tell_parents(fid, f"{first(m['name'])}'s phone isn't charging at bedtime", "It may still be in their room rather than on the charger.")
        elif kind == "tone":
            tones = [t for t in st.get("tones", []) if t > time.time() - 86400] + [time.time()]
            st["tones"] = tones
            log(fid, m["id"], m["id"], "tone", f"An unkind message reached {m['name']} in {app_name}")
            if (len(tones) >= 3 or b.get("severe")) and once("tone"):
                tell_parents(fid, f"{first(m['name'])} may be getting picked on", f"{len(tones)} unkind messages in a day ({app_name}). The words stay private on their phone. Maybe ask how things are with friends.")
        elif kind == "link":
            log(fid, m["id"], m["id"], "link", f"Opal warned {m['name']} about a suspicious link ({clean(b.get('domain'), 80)}) in {app_name}")
        elif kind == "radar":
            log(fid, m["id"], m["id"], "radar", f"{m['name']} was added to a group chat in {app_name}")
            if once("radar:" + app_name):
                tell_parents(fid, f"{first(m['name'])} joined a group in {app_name}", "Opal can't see the messages. Ask who's in it.")
        elif kind == "leak":
            log(fid, m["id"], m["id"], "leak", f"Opal reminded {m['name']} not to share a {clean(b.get('what'), 30)} in {app_name}")
        elif kind == "hearing":
            log(fid, m["id"], m["id"], "hearing", f"Hearing guard lowered loud headphone volume on {m['name']}'s phone")
        elif kind == "driving":
            log(fid, m["id"], m["id"], "driving", f"{m['name']}: " + ("driving mode on" if b.get("on") else "said they're a passenger"))
        elif kind == "crash":
            log(fid, m["id"], m["id"], "alert", f"Crash check on {m['name']}'s phone: " + ("they're OK" if b.get("ok") else "no answer, SOS sent"))
        elif kind == "steps":
            steps = max(0, min(100000, int(b.get("steps") or 0)))
            db.run(delete(daily).where(daily.c.member_id == m["id"], daily.c.day == day, daily.c.kind == "steps"))
            db.run(insert(daily).values(member_id=m["id"], day=day, kind="steps", value=str(steps)))
            if guard_of(fid)["steps"]:
                got = 0
                if steps >= 8000:
                    got += bank_credit(m, 10, f"{steps} steps", f"steps:{day}:1")
                if steps >= 12000:
                    got += bank_credit(m, 10, "12,000 steps", f"steps:{day}:2")
                out["minutes"] = got
        elif kind == "sleep":
            db.run(delete(daily).where(daily.c.member_id == m["id"], daily.c.day == day, daily.c.kind == "sleep"))
            db.run(insert(daily).values(member_id=m["id"], day=day, kind="sleep", value=json.dumps({"last": float(b.get("last") or 0), "first": float(b.get("first") or 0)})))
        elif kind == "morning":
            log(fid, m["id"], m["id"], "morning", f"{m['name']} finished the morning checklist" + (" (went outside)" if b.get("outside") else ""))
        elif kind == "guest":
            log(fid, m["id"], m["id"], "guest", f"{m['name']} passed the phone to someone for {int(b.get('minutes') or 20)} min ({app_name} only)")
        elif kind == "aihomework":
            log(fid, m["id"], m["id"], "shield", f"{m['name']} opened {app_name} during homework time; Opal sent them to the study helper")
        else:
            return err("Unknown report.")
        put_state(m["id"], st)
        return jsonify(out)

    @app.get("/api/opal/incidents")
    @parent_only
    def list_incidents():
        rows = db.many(select(incidents).where(incidents.c.family_id == g.m["family_id"]).order_by(incidents.c.id.desc()).limit(50))
        return jsonify(incidents=[{"id": r["id"], "member": r["member_id"], "app": r["app"], "cat": r["cat"], "what": CATS.get(r["cat"], r["cat"]), "mistake": r["mistake"], "at": r["at"]} for r in rows])

    @app.get("/api/opal/health")
    @need
    def opal_health():
        kid = core.same_family(int(request.args.get("member") or g.m["id"])) if str(request.args.get("member") or g.m["id"]).isdigit() else None
        if not kid or (kid["id"] != g.m["id"] and g.m["role"] != "parent"):
            return err("Not found.", 404)
        rows = db.many(select(daily).where(daily.c.member_id == kid["id"]).order_by(daily.c.id.desc()).limit(40))
        steps = {r["day"]: int(r["value"]) for r in rows if r["kind"] == "steps"}
        sleeps = []
        for r in rows:
            if r["kind"] == "sleep":
                v = json.loads(r["value"])
                if v["last"] and v["first"] and v["first"] > v["last"]:
                    sleeps.append({"day": r["day"], "hours": round((v["first"] - v["last"]) / 3600, 1), "last": v["last"], "first": v["first"]})
        need_h = 9.5 if (core.age_of(kid.get("birthday"), kid.get("birth_year") or 0) or 12) < 13 else 8.5
        week = sleeps[:7]
        debt = round(sum(max(0, need_h - s["hours"]) for s in week), 1)
        tip = ("Screens off an hour earlier this week would help." if debt > 5 else "Sleep is looking pretty good." if week else "Sleep shows here once the phone has seen a couple of nights.")
        return jsonify(steps=steps, sleep=week, need=need_h, debt=debt, tip=tip)

    # ------------------------------------------------------------ freeze rule changes: "pause the debate"
    @app.before_request
    def freeze_guard():
        m = None
        if request.method == "POST" and request.path in ("/api/rules", "/api/opal/settings", "/api/opal/guard", "/api/blocks", "/api/opal/preset"):
            try:
                m = core.current()
            except Exception:
                m = None
        if m and frozen(m["family_id"]):
            until = conf(m["family_id"]).get("freeze_until", 0)
            return err("The debate is paused. Rules can change again " + datetime.datetime.utcfromtimestamp(until - (m.get("tz_offset") or 0) * 60).strftime("at %H:%M") + ".", 423)

    @app.post("/api/opal/freeze")
    @need
    def freeze():
        c = conf(g.m["family_id"])
        if c.get("freeze_until", 0) > time.time():
            if g.m["role"] != "parent":
                return err("It's already paused.")
            c["freeze_until"] = 0; text = f"{g.m['name']} ended the pause"
        else:
            c["freeze_until"] = time.time() + 2 * 3600; text = f"{g.m['name']} paused the screen-time debate for 2 hours. No rule changes until everyone's calm."
        save_conf(g.m["family_id"], c)
        core.say(g.m["family_id"], g.m["id"], text)
        log(g.m["family_id"], 0, g.m["id"], "rule", text)
        core.push_family(g.m["family_id"], "guard", {"by": g.m["id"]})
        return jsonify(ok=True, until=c["freeze_until"])

    # ------------------------------------------------------------ proposals: a fair case for a new limit
    def kid_stats(kid):
        t0 = (datetime.date.fromisoformat(today(kid)) - datetime.timedelta(days=7)).isoformat()
        rows = db.many(select(db.screentime).where(db.screentime.c.member_id == kid["id"], db.screentime.c.day >= t0))
        from opal2 import classify
        by = {}
        for r in rows:
            d = by.setdefault(r["day"], {"t": 0, "u": 0})
            d["t"] += r["sec"]; badge = classify(r["label"], r["pkg"], r["cat"])[0]
            d["u"] += r["sec"] if badge in ("productive", "creative") else r["sec"] * .5 if badge == "social" else 0
        lim = core.limit_of(db.one(select(db.members).where(db.members.c.id == kid["id"])))
        scores = [round(d["u"] / d["t"] * 100) for d in by.values() if d["t"]]
        under = sum(1 for d in by.values() if lim and d["t"] <= lim * 60)
        return {"limit": lim, "score": round(sum(scores) / len(scores)) if scores else None, "under": under, "days": len(by)}

    @app.post("/api/opal/proposals")
    @need
    def make_proposal():
        m, b = g.m, request.get_json(silent=True) or {}
        if m["role"] != "child":
            return err("This is for kids.")
        mins = int(b.get("minutes") or 0) if str(b.get("minutes") or "").isdigit() else 0
        if not 15 <= mins <= 600:
            return err("Pick a daily limit between 15 minutes and 10 hours.")
        why = clean(b.get("why"), 300)
        s = kid_stats(m)
        facts = [f"I'm asking for {mins} minutes a day" + (f" instead of {s['limit']}." if s["limit"] else ".")]
        if s["score"] is not None:
            facts.append(f"My usefulness score this week averages {s['score']}.")
        if s["limit"] and s["days"]:
            facts.append(f"I stayed within my limit on {s['under']} of the last {s['days']} days.")
        text = " ".join(facts) + (f" Why: {why}" if why else "")
        key = os.environ.get("OPENAI_API_KEY", "")
        if key and not core.limited(f"prop:{m['id']}", 6):
            try:
                r = requests.post("https://api.openai.com/v1/chat/completions", timeout=20, headers={"Authorization": "Bearer " + key}, json={
                    "model": os.environ.get("OPAL_MODEL", "gpt-5-mini"), "reasoning_effort": "low",
                    "messages": [{"role": "system", "content": "Turn a child's request into a short, fair, polite proposal to their parent (max 70 words, first person, plain words). Use only the facts given. Offer one reasonable promise in return (e.g. homework first, phone away at bedtime). No emoji."},
                                 {"role": "user", "content": text}]})
                text = str(r.json()["choices"][0]["message"]["content"])[:700] or text
            except Exception:
                pass
        pid = db.run(insert(proposals).values(family_id=m["family_id"], member_id=m["id"], minutes=mins, why=why, text=text, status="open", at=time.time()))
        tell_parents(m["family_id"], f"{first(m['name'])} sent a screen-time proposal", text[:140])
        log(m["family_id"], m["id"], m["id"], "ask", f"{m['name']} proposed a daily limit of {mins} minutes")
        return jsonify(id=pid, text=text)

    @app.get("/api/opal/proposals")
    @need
    def list_proposals():
        q = select(proposals).where(proposals.c.family_id == g.m["family_id"])
        if g.m["role"] != "parent":
            q = q.where(proposals.c.member_id == g.m["id"])
        return jsonify(proposals=[{"id": r["id"], "member": r["member_id"], "minutes": r["minutes"], "text": r["text"], "status": r["status"], "at": r["at"]} for r in db.many(q.order_by(proposals.c.id.desc()).limit(20))])

    @app.post("/api/opal/proposals/<int:pid>")
    @parent_only
    def decide_proposal(pid):
        r = db.one(select(proposals).where(proposals.c.id == pid, proposals.c.family_id == g.m["family_id"]))
        if not r or r["status"] != "open":
            return err("Already answered.", 404)
        if frozen(g.m["family_id"]):
            return err("The debate is paused. Try again later.", 423)
        ok = bool((request.get_json(silent=True) or {}).get("ok"))
        db.run(update(proposals).where(proposals.c.id == pid).values(status="yes" if ok else "no"))
        kid = core.same_family(r["member_id"])
        if ok and kid:
            db.run(update(db.members).where(db.members.c.id == kid["id"]).values(rules=json.dumps({"limit": r["minutes"]})))
            core.push_family(g.m["family_id"], "member", {"id": kid["id"]})
        if kid:
            core.push(kid["id"], "kudos", {"title": f"Your proposal: {'yes' if ok else 'not this time'}", "text": f"{g.m['name']} {'set your limit to ' + str(r['minutes']) + ' minutes' if ok else 'said no for now'}."})
            log(g.m["family_id"], kid["id"], g.m["id"], "rule", f"{g.m['name']} said {'yes' if ok else 'no'} to {kid['name']}'s proposal ({r['minutes']} min a day)")
        return jsonify(ok=True)

    # ------------------------------------------------------------ the family tech contract
    DEFAULT_CONTRACT = """Our family tech agreement

1. Phones charge outside bedrooms at night.
2. Homework and jobs come before games and videos.
3. No phones at the dinner table, for anyone (grown-ups too).
4. We don't share our address, school or passwords online.
5. If something online feels wrong or scary, we tell someone. Nobody gets in trouble for telling.
6. Screen time can be earned by reading, homework and helping out.
7. Breaking an agreement means a calm talk first, then a pause on screens if it happens again.
8. Parents explain rule changes, and kids can propose changes too."""

    @app.get("/api/opal/contract")
    @need
    def get_contract():
        r = db.one(select(contract).where(contract.c.family_id == g.m["family_id"]))
        return jsonify(text=r["text"] if r else DEFAULT_CONTRACT, signs=json.loads(r["signs"] or "{}") if r else {}, updated=r["updated"] if r else 0, draft=not r)

    @app.post("/api/opal/contract")
    @need
    def edit_contract():
        b = request.get_json(silent=True) or {}
        fid = g.m["family_id"]
        r = db.one(select(contract).where(contract.c.family_id == fid))
        text, signs = (r["text"], json.loads(r["signs"] or "{}")) if r else (DEFAULT_CONTRACT, {})
        if "text" in b:
            if g.m["role"] != "parent":
                return err("Only a parent can change the wording. Ask them, or send a proposal.")
            text, signs = str(b["text"])[:4000].strip() or DEFAULT_CONTRACT, {}
            log(fid, 0, g.m["id"], "rule", f"{g.m['name']} updated the family tech agreement (everyone signs again)")
        if b.get("sign"):
            signs[str(g.m["id"])] = time.time()
            log(fid, 0, g.m["id"], "rule", f"{g.m['name']} signed the family tech agreement")
        db.run(delete(contract).where(contract.c.family_id == fid))
        db.run(insert(contract).values(family_id=fid, text=text, signs=json.dumps(signs), updated=time.time()))
        core.push_family(fid, "contract", {})
        return jsonify(ok=True)

    # ------------------------------------------------------------ bounty board: real-world tasks for minutes or cash
    def bounty_view(r):
        return {"id": r["id"], "title": r["title"], "minutes": r["minutes"], "cash": r["cash"], "by": r["by"], "taker": r["taker"], "status": r["status"], "at": r["at"]}

    @app.get("/api/opal/bounties")
    @need
    def list_bounties():
        rows = db.many(select(bounties).where(bounties.c.family_id == g.m["family_id"], (bounties.c.status != "paid") | (bounties.c.at > time.time() - 7 * 86400)).order_by(bounties.c.id.desc()).limit(40))
        return jsonify(bounties=[bounty_view(r) for r in rows])

    @app.post("/api/opal/bounties")
    @parent_only
    def add_bounty():
        b = request.get_json(silent=True) or {}
        title = clean(b.get("title"), 80)
        mins, cash = max(0, min(180, int(b.get("minutes") or 0))), max(0, min(10000, int(b.get("cash") or 0)))
        if not title or not (mins or cash):
            return err("Add a task and a reward.")
        bid = db.run(insert(bounties).values(family_id=g.m["family_id"], title=title, minutes=mins, cash=cash, by=g.m["id"], status="open", at=time.time()))
        for k in members(g.m["family_id"]):
            if k["role"] == "child":
                core.push(k["id"], "kudos", {"title": f"New bounty: {title}", "text": " and ".join(x for x in [f"{mins} min" if mins else "", f"{cash / 100:.2f} cash" if cash else ""] if x)})
        return jsonify(id=bid)

    @app.post("/api/opal/bounties/<int:bid>/<act>")
    @need
    def bounty_act(bid, act):
        r = db.one(select(bounties).where(bounties.c.id == bid, bounties.c.family_id == g.m["family_id"]))
        if not r:
            return err("Not found.", 404)
        m = g.m
        if act == "claim" and r["status"] == "open" and m["role"] == "child":
            db.run(update(bounties).where(bounties.c.id == bid).values(taker=m["id"], status="taken"))
        elif act == "done" and r["status"] == "taken" and r["taker"] == m["id"]:
            db.run(update(bounties).where(bounties.c.id == bid).values(status="done"))
            tell_parents(m["family_id"], f"{first(m['name'])} finished: {r['title']}", "Open Opal to check it and pay the bounty.")
        elif act in ("pay", "reject") and m["role"] == "parent" and r["status"] == "done":
            kid = core.same_family(r["taker"])
            if act == "pay":
                db.run(update(bounties).where(bounties.c.id == bid).values(status="paid", at=time.time()))
                if kid and r["minutes"]:
                    bank_credit(kid, r["minutes"], f"Bounty: {r['title']}")
                if kid:
                    core.push(kid["id"], "kudos", {"title": f"Bounty paid: {r['title']}", "text": (f"+{r['minutes']} min in your bank. " if r["minutes"] else "") + (f"{r['cash'] / 100:.2f} cash from {m['name']}." if r["cash"] else "")})
                    log(m["family_id"], kid["id"], m["id"], "bank", f"{m['name']} paid {kid['name']} for \"{r['title']}\"")
            else:
                db.run(update(bounties).where(bounties.c.id == bid).values(status="taken"))
                if kid:
                    core.push(kid["id"], "kudos", {"title": f"Not quite done: {r['title']}", "text": f"{m['name']} asked you to finish it."})
        elif act == "delete" and m["role"] == "parent":
            db.run(delete(bounties).where(bounties.c.id == bid))
        else:
            return err("You can't do that now.")
        core.push_family(m["family_id"], "bounty", {})
        return jsonify(ok=True)

    # ------------------------------------------------------------ age tiers: fair limits by age
    def tier(age):
        return next((t for t in TIERS if t[0] <= (age if age is not None else 10) <= t[1]), TIERS[2])

    @app.get("/api/opal/tiers")
    @need
    def get_tiers():
        kids = [k for k in members(g.m["family_id"]) if k["role"] == "child"]
        out = []
        for k in kids:
            age = core.age_of(k.get("birthday"), k.get("birth_year") or 0)
            t = tier(age)
            out.append({"id": k["id"], "name": k["name"], "age": age, "tier": t[3], "suggested": t[2], "limit": core.limit_of(k)})
        return jsonify(kids=out, tiers=[{"ages": t[3], "minutes": t[2]} for t in TIERS],
                       note="Older kids get a bit more time and more say. Everyone in the same age group gets the same base limit; extra time is earned the same way by everyone.")

    @app.post("/api/opal/tiers")
    @parent_only
    def apply_tiers():
        if frozen(g.m["family_id"]):
            return err("The debate is paused.", 423)
        n = 0
        for k in members(g.m["family_id"]):
            if k["role"] == "child":
                t = tier(core.age_of(k.get("birthday"), k.get("birth_year") or 0))
                db.run(update(db.members).where(db.members.c.id == k["id"]).values(rules=json.dumps({"limit": t[2]}))); n += 1
        log(g.m["family_id"], 0, g.m["id"], "rule", f"{g.m['name']} set every child's daily limit by age group")
        core.push_family(g.m["family_id"], "member", {})
        return jsonify(ok=True, kids=n)

    # ------------------------------------------------------------ presets: road trip, camp, exam week
    @app.get("/api/opal/presets")
    @need
    def get_presets():
        c = conf(g.m["family_id"])
        return jsonify(presets=[{"key": k, "name": v[0], "change": v[1], "text": v[3]} for k, v in PRESETS.items()], active=c.get("preset") or None)

    @app.post("/api/opal/preset")
    @parent_only
    def set_preset():
        b = request.get_json(silent=True) or {}
        fid, c = g.m["family_id"], conf(g.m["family_id"])
        old = c.get("preset")
        if old:                                                   # undo the last preset first
            for mid, lim in (old.get("limits") or {}).items():
                db.run(update(db.members).where(db.members.c.id == int(mid), db.members.c.family_id == fid).values(rules=json.dumps({"limit": lim})))
            c["guard"] = {**(c.get("guard") or {}), **(old.get("guard") or {})}
            c["preset"] = None
        key = b.get("key")
        if key in PRESETS:
            name, delta, gset, _ = PRESETS[key]
            days = max(1, min(30, int(b.get("days") or 3)))
            kids = [k for k in members(fid) if k["role"] == "child"]
            saved = {str(k["id"]): core.limit_of(k) for k in kids}
            for k in kids:
                base = saved[str(k["id"])] or tier(core.age_of(k.get("birthday"), k.get("birth_year") or 0))[2]
                db.run(update(db.members).where(db.members.c.id == k["id"]).values(rules=json.dumps({"limit": max(15, base + delta)})))
            gnow = guard_of(fid)
            c["preset"] = {"key": key, "name": name, "until": time.time() + days * 86400, "limits": saved, "guard": {k: gnow[k] for k in gset}}
            c["guard"] = {**(c.get("guard") or {}), **gset}
            text = f"{g.m['name']} switched on {name} for {days} day{'s' if days > 1 else ''}"
        else:
            text = f"{g.m['name']} switched off {old['name']}" if old else ""
        save_conf(fid, c)
        if text:
            log(fid, 0, g.m["id"], "rule", text); core.say(fid, g.m["id"], text)
        core.push_family(fid, "member", {}); core.push_family(fid, "guard", {})
        return jsonify(ok=True, active=c.get("preset"))

    def preset_expiry(fid):
        c = conf(fid)
        p = c.get("preset")
        if p and p.get("until", 0) < time.time():
            for mid, lim in (p.get("limits") or {}).items():
                db.run(update(db.members).where(db.members.c.id == int(mid), db.members.c.family_id == fid).values(rules=json.dumps({"limit": lim})))
            c["guard"] = {**(c.get("guard") or {}), **(p.get("guard") or {})}
            c["preset"] = None
            save_conf(fid, c)
            log(fid, 0, 0, "rule", f"{p['name']} ended; the usual rules are back")

    # ------------------------------------------------------------ trusted-adult arrival links (carpool, sleepover, practice)
    @app.post("/api/opal/watch")
    @parent_only
    def make_watch():
        b = request.get_json(silent=True) or {}
        kid = kid_of(b.get("member"))
        if not kid:
            return err("Pick a child.")
        hours = max(1, min(48, int(b.get("hours") or 4)))
        tok = secrets.token_urlsafe(18)
        db.run(insert(watches).values(family_id=g.m["family_id"], member_id=kid["id"], token=tok, label=clean(b.get("label"), 60) or "Trusted adult", until=time.time() + hours * 3600, by=g.m["id"]))
        log(g.m["family_id"], kid["id"], g.m["id"], "share", f"{g.m['name']} shared {kid['name']}'s arrivals with {clean(b.get('label'), 60) or 'a trusted adult'} for {hours} h")
        return jsonify(url=f"{request.host_url.rstrip('/')}/w/{tok}", hours=hours)

    @app.get("/api/opal/watch")
    @parent_only
    def list_watch():
        rows = db.many(select(watches).where(watches.c.family_id == g.m["family_id"], watches.c.until > time.time()))
        return jsonify(links=[{"id": r["id"], "member": r["member_id"], "label": r["label"], "until": r["until"]} for r in rows])

    @app.delete("/api/opal/watch/<int:wid>")
    @parent_only
    def end_watch(wid):
        db.run(delete(watches).where(watches.c.id == wid, watches.c.family_id == g.m["family_id"]))
        return jsonify(ok=True)

    @app.get("/w/<tok>")
    def watch_page(tok):
        r = db.one(select(watches).where(watches.c.token == tok))
        esc = lambda s: str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        if not r or r["until"] < time.time():
            body = "<h1>This link has ended</h1><p>Ask the parent for a new one.</p>"
        else:
            kid = db.one(select(db.members).where(db.members.c.id == r["member_id"]))
            vis = db.many(select(db.visits).where(db.visits.c.member_id == r["member_id"], db.visits.c.at > time.time() - 12 * 3600).order_by(db.visits.c.id.desc()).limit(12))
            off = (kid.get("tz_offset") or 0) * 60
            rows = "".join(f"<li><b>{datetime.datetime.utcfromtimestamp(v['at'] - off).strftime('%H:%M')}</b> {'arrived at' if v['kind'] == 'arrive' else 'left'} {esc(v['place'])}</li>" for v in vis) or "<li>No arrivals or departures yet.</li>"
            body = (f"<h1>{esc(first(kid['name']))}'s arrivals</h1><p>Shared with {esc(r['label'])} until {datetime.datetime.utcfromtimestamp(r['until'] - off).strftime('%H:%M')}. "
                    f"Only arrivals and departures at the family's saved places are shown, never a live location.</p><ul>{rows}</ul><p class=s>This page refreshes every minute. Opal family safety.</p>")
        html = ("<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'><meta http-equiv=refresh content=60><meta name=robots content=noindex><title>Opal</title>"
                "<style>body{font:16px/1.5 system-ui,sans-serif;background:#f4f1ea;color:#1b1a17;max-width:560px;margin:40px auto;padding:0 20px}h1{font-family:Georgia,serif;font-weight:600}"
                "ul{padding:0;list-style:none;border-top:1px solid #0001}li{padding:10px 0;border-bottom:1px solid #0001}.s{color:#6d675d;font-size:13px}</style>" + body)
        return Response(html, mimetype="text/html", headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})

    # ------------------------------------------------------------ late-night unknown place, route drift (location hook)
    @app.after_request
    def place_watch(resp):
        try:
            m = getattr(g, "m", None)
            if not m or request.path != "/api/location" or request.method != "POST" or resp.status_code != 200 or m["role"] != "child":
                return resp
            b = request.get_json(silent=True) or {}
            lat, lng = float(b["lat"]), float(b["lng"])
            preset_expiry(m["family_id"])
            st = get_state(m["id"])
            places = db.many(select(db.places).where(db.places.c.family_id == m["family_id"], db.places.c.pending.is_(False)))
            known = any(core.metres(lat, lng, p["lat"], p["lng"]) <= (p["radius"] or 150) + 80 for p in places)
            hour = now_local(m).hour
            if (hour >= 22 or hour < 5) and not known and places:
                since = st.get("away_since") or time.time()
                st["away_since"] = since
                night = (now_local(m) - datetime.timedelta(hours=6)).date().isoformat()
                if time.time() - since > 30 * 60 and st.get("late_told") != night:
                    st["late_told"] = night
                    core.push(m["id"], "kudos", {"title": "Just checking in", "text": "You're somewhere new late at night. Tap I'm OK in Opal, or Hold for SOS if you need help."})
                    log(m["family_id"], m["id"], 0, "alert", f"Opal checked in with {m['name']}: at an unfamiliar place late at night")
                    tell_parents(m["family_id"], f"{first(m['name'])} is somewhere new late at night", "Opal asked them to check in. You can see where on the map.")
            else:
                st.pop("away_since", None)
            for e in db.many(select(db.expects).where(db.expects.c.member_id == m["id"], db.expects.c.done.is_(False), db.expects.c.created > time.time() - 4 * 3600)):
                p = next((x for x in places if x["id"] == e["place_id"]), None)
                if not p:
                    continue
                d = core.metres(lat, lng, p["lat"], p["lng"])
                key = f"exp:{e['id']}"
                best = min(st.get(key, d), d)
                st[key] = best
                if d - best > 1500 and not st.get(key + ":told"):
                    st[key + ":told"] = 1
                    core.push(e["set_by"], "kudos", {"title": f"{first(m['name'])} may be off route", "text": f"They're {d / 1000:.1f} km from {p['name']}, further than a while ago."})
                    core.push(m["id"], "kudos", {"title": f"Heading to {p['name']}?", "text": "Looks like you're going a different way. All OK?"})
                    log(m["family_id"], m["id"], 0, "alert", f"{m['name']} drifted off the way to {p['name']}")
            put_state(m["id"], st)
        except Exception:
            pass
        return resp

    # ------------------------------------------------------------ High / Low / Learned
    @app.get("/api/opal/hll")
    @need
    def get_hll():
        rows = db.many(select(hll).where(hll.c.family_id == g.m["family_id"]).order_by(hll.c.id.desc()).limit(40))
        return jsonify(today=today(g.m), entries=[{"member": r["member_id"], "day": r["day"], **json.loads(r["data"]), "at": r["at"]} for r in rows])

    @app.post("/api/opal/hll")
    @need
    def post_hll():
        b = request.get_json(silent=True) or {}
        data = {k: clean(b.get(k), 200) for k in HLL}
        if not any(data.values()):
            return err("Share at least one.")
        day = today(g.m)
        db.run(delete(hll).where(hll.c.member_id == g.m["id"], hll.c.day == day))
        db.run(insert(hll).values(family_id=g.m["family_id"], member_id=g.m["id"], day=day, data=json.dumps(data), at=time.time()))
        core.push_family(g.m["family_id"], "hll", {}, skip=g.m["id"])
        return jsonify(ok=True)

    # ------------------------------------------------------------ watch & discuss queue
    @app.get("/api/opal/queue")
    @need
    def get_queue():
        rows = db.many(select(queue).where(queue.c.family_id == g.m["family_id"]).order_by(queue.c.done, queue.c.id.desc()).limit(50))
        return jsonify(items=[{"id": r["id"], "by": r["by"], "url": r["url"], "title": r["title"], "done": r["done"], "at": r["at"]} for r in rows])

    @app.post("/api/opal/queue")
    @need
    def add_queue():
        b = request.get_json(silent=True) or {}
        url = str(b.get("url") or "").strip()[:400]
        if url and not re.match(r"https?://", url):
            url = "https://" + url
        title = clean(b.get("title"), 120) or re.sub(r"^https?://(www\.)?", "", url)[:120]
        if not title:
            return err("Add a link or a title.")
        qid = db.run(insert(queue).values(family_id=g.m["family_id"], by=g.m["id"], url=url, title=title, done=False, at=time.time()))
        core.push_family(g.m["family_id"], "queue", {}, skip=g.m["id"])
        return jsonify(id=qid)

    @app.post("/api/opal/queue/<int:qid>")
    @need
    def queue_act(qid):
        b = request.get_json(silent=True) or {}
        if b.get("delete"):
            db.run(delete(queue).where(queue.c.id == qid, queue.c.family_id == g.m["family_id"]))
        else:
            db.run(update(queue).where(queue.c.id == qid, queue.c.family_id == g.m["family_id"]).values(done=bool(b.get("done"))))
        return jsonify(ok=True)

    # ------------------------------------------------------------ wishlist: 72-hour cool-off, prices in real hours
    @app.get("/api/opal/wishes")
    @need
    def get_wishes():
        q = select(wishes).where(wishes.c.family_id == g.m["family_id"])
        if g.m["role"] != "parent":
            q = q.where(wishes.c.member_id == g.m["id"])
        rate = float(conf(g.m["family_id"]).get("hour_rate") or 5)
        rows = db.many(q.order_by(wishes.c.id.desc()).limit(40))
        return jsonify(rate=rate, wishes=[{"id": r["id"], "member": r["member_id"], "title": r["title"], "price": r["price"], "hours": round(r["price"] / rate, 1) if rate else None,
                                           "status": r["status"], "at": r["at"], "ready_at": r["at"] + 72 * 3600} for r in rows])

    @app.post("/api/opal/wishes")
    @need
    def add_wish():
        b = request.get_json(silent=True) or {}
        if g.m["role"] == "parent" and "rate" in b:
            c = conf(g.m["family_id"]); c["hour_rate"] = max(0.5, min(100, float(b.get("rate") or 5))); save_conf(g.m["family_id"], c)
            return jsonify(ok=True)
        title = clean(b.get("title"), 80)
        try:
            price = max(0.0, min(10000.0, float(b.get("price") or 0)))
        except (TypeError, ValueError):
            return err("What does it cost?")
        if not title:
            return err("What is it?")
        wid = db.run(insert(wishes).values(family_id=g.m["family_id"], member_id=g.m["id"], title=title, price=price, status="wait", at=time.time()))
        return jsonify(id=wid)

    @app.post("/api/opal/wishes/<int:wid>")
    @need
    def wish_act(wid):
        r = db.one(select(wishes).where(wishes.c.id == wid, wishes.c.family_id == g.m["family_id"]))
        if not r:
            return err("Not found.", 404)
        act = (request.get_json(silent=True) or {}).get("act")
        if act == "ask" and r["member_id"] == g.m["id"]:
            if time.time() < r["at"] + 72 * 3600:
                return err("Still cooling off. If you still want it in 3 days, ask then.")
            db.run(update(wishes).where(wishes.c.id == wid).values(status="asked"))
            tell_parents(g.m["family_id"], f"{first(g.m['name'])} still wants: {r['title']}", f"After 3 days of thinking it over. Price {r['price']:.2f}.")
        elif act in ("yes", "no") and g.m["role"] == "parent" and r["status"] == "asked":
            db.run(update(wishes).where(wishes.c.id == wid).values(status=act))
            core.push(r["member_id"], "kudos", {"title": f"{r['title']}: {'yes!' if act == 'yes' else 'not this time'}", "text": f"From {g.m['name']}"})
        elif act == "drop" and (r["member_id"] == g.m["id"] or g.m["role"] == "parent"):
            db.run(delete(wishes).where(wishes.c.id == wid))
        else:
            return err("You can't do that now.")
        return jsonify(ok=True)

    # ------------------------------------------------------------ free-trial reminders
    @app.get("/api/opal/trials")
    @parent_only
    def get_trials():
        rows = db.many(select(trials).where(trials.c.family_id == g.m["family_id"], trials.c.ends > time.time() - 86400).order_by(trials.c.ends))
        return jsonify(trials=[{"id": r["id"], "member": r["member_id"], "name": r["name"], "price": r["price"], "ends": r["ends"]} for r in rows])

    @app.post("/api/opal/trials")
    @parent_only
    def add_trial():
        b = request.get_json(silent=True) or {}
        name = clean(b.get("name"), 60)
        try:
            ends = float(b.get("ends"))
        except (TypeError, ValueError):
            return err("When does the trial end?")
        if not name or ends < time.time():
            return err("Add the app and a future end date.")
        tid = db.run(insert(trials).values(family_id=g.m["family_id"], member_id=int(b.get("member") or 0), name=name, price=clean(b.get("price"), 20), ends=ends, by=g.m["id"], at=time.time()))
        at = max(time.time() + 60, ends - 48 * 3600)
        try:
            core.add_reminder(g.m, g.m["id"], f"{name} free trial ends in 2 days" + (f" ({clean(b.get('price'), 20)} after)" if b.get("price") else "") + ". Cancel it if you don't want to pay.", at)
        except Exception:
            pass
        return jsonify(id=tid, remind_at=at)

    @app.delete("/api/opal/trials/<int:tid>")
    @parent_only
    def del_trial(tid):
        db.run(delete(trials).where(trials.c.id == tid, trials.c.family_id == g.m["family_id"]))
        return jsonify(ok=True)

    # ------------------------------------------------------------ AI helpers: explain-what-you-learned, check a claim, co-play ideas
    def ai(system, user, timeout=20):
        key = os.environ.get("OPENAI_API_KEY", "")
        if not key:
            return None
        try:
            r = requests.post("https://api.openai.com/v1/chat/completions", timeout=timeout, headers={"Authorization": "Bearer " + key}, json={
                "model": os.environ.get("OPAL_MODEL", "gpt-5-mini"), "reasoning_effort": "low", "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]})
            return str(r.json()["choices"][0]["message"]["content"]).strip()
        except Exception:
            return None

    @app.post("/api/opal/reflect")
    @need
    def reflect():
        m = g.m
        text = clean((request.get_json(silent=True) or {}).get("text"), 800)
        if len(text.split()) < 12:
            return err("Tell it in a couple of sentences: what did you learn, and one thing that surprised you?")
        if core.limited(f"reflect:{m['id']}", 10):
            return err("Take a break first.", 429)
        verdict = ai("A child explains what they just learned. Reply as JSON {\"ok\":true|false,\"reply\":\"...\"}. ok is true if it is a genuine, specific summary of something learned (any subject), false if it is empty, copied filler or nonsense. reply: one warm sentence of feedback plus one follow-up question. Under 50 words.", text)
        ok, reply = True, "Nice explaining! What would you like to learn next about it?"
        if verdict:
            try:
                v = json.loads(re.sub(r"^```(json)?|```$", "", verdict.strip()))
                ok, reply = bool(v.get("ok")), str(v.get("reply") or reply)[:300]
            except ValueError:
                pass
        got = 0
        if ok and m["role"] == "child":
            got = bank_credit(m, 10, "Explained what I learned", f"reflect:{today(m)}")
            if got:
                log(m["family_id"], m["id"], m["id"], "bank", f"{m['name']} explained what they learned (+10 min)")
        return jsonify(ok=ok, reply=reply, minutes=got)

    @app.post("/api/opal/claim")
    @need
    def check_claim():
        text = clean((request.get_json(silent=True) or {}).get("text"), 600)
        if not text:
            return err("Paste or type the claim.")
        if core.limited(f"claim:{g.m['id']}", 20):
            return err("Take a short break.", 429)
        out = ai("You help a young person think critically about a claim they saw online. In plain kid-friendly words (max 110 words): say whether it's likely true, false, misleading or unclear based on well-established knowledge; explain why briefly; and give two questions they can ask to check things like this themselves (who posted it, is it on a trusted news or science site). Say clearly when you can't know something recent. Never invent sources.", text)
        if out is None:
            return err("The claim checker isn't switched on yet.", 503)
        return jsonify(answer=out[:1500])

    COPLAY = [("Minecraft", "Build a house together in creative mode, then survive one night in survival."), ("Mario Kart 8", "Four-player races; easy to pick up for grown-ups."),
              ("Overcooked 2", "Chaotic co-op cooking: talk and plan together."), ("It Takes Two", "A co-op adventure made for two players (12+)."),
              ("Stardew Valley", "Run a farm together at a calm pace."), ("Just Dance", "Gets everyone moving."), ("Rocket League", "Car football, team up 2 v 2."),
              ("Unrailed!", "Build a railway together before the train catches up."), ("Lego games", "Gentle co-op for younger kids."), ("Jackbox Party Packs", "Party games on phones; great for mixed ages.")]

    @app.get("/api/opal/coplay")
    @need
    def coplay():
        kid = core.same_family(int(request.args.get("member") or g.m["id"])) if str(request.args.get("member") or g.m["id"]).isdigit() else None
        if not kid:
            return err("Not found.", 404)
        rows = db.many(select(db.screentime).where(db.screentime.c.member_id == kid["id"], db.screentime.c.cat == "play").order_by(db.screentime.c.sec.desc()).limit(30))
        top = []
        for r in rows:
            if (r["label"] or r["pkg"]) not in top:
                top.append(r["label"] or r["pkg"])
        age = core.age_of(kid.get("birthday"), kid.get("birth_year") or 0)
        out = ai("Suggest 4 local co-op or couch multiplayer games a parent and child can play together, based on games the child already likes. Age-appropriate. Reply as lines 'Game: one short reason'. No emoji, no extra text.",
                 f"Child age {age or 'unknown'}. Plays: {', '.join(top[:6]) or 'nothing recorded yet'}.") if top else None
        ideas = [{"game": l.split(":", 1)[0].strip(" -*"), "why": l.split(":", 1)[1].strip()} for l in (out or "").splitlines() if ":" in l][:4]
        return jsonify(plays=top[:6], ideas=ideas or [{"game": a, "why": b} for a, b in COPLAY[:4] if not (age and age < 12 and a == "It Takes Two")])

    # ------------------------------------------------------------ study together
    @app.post("/api/opal/cowork")
    @need
    def cowork():
        b = request.get_json(silent=True) or {}
        c = conf(g.m["family_id"])
        minutes = max(0, min(180, int(b.get("minutes") or 0)))
        who = [int(x) for x in (b.get("members") or []) if str(x).isdigit()] or [g.m["id"]]
        who = [x for x in who if any(k["id"] == x for k in members(g.m["family_id"]))]
        c["cowork"] = {"until": time.time() + minutes * 60 if minutes else 0, "members": who if minutes else [], "by": g.m["id"]}
        save_conf(g.m["family_id"], c)
        names = ", ".join(first(k["name"]) for k in members(g.m["family_id"]) if k["id"] in who)
        text = f"{g.m['name']} started a {minutes}-minute study session with {names}. Games and feeds are paused for everyone in it." if minutes else f"{g.m['name']} ended the study session"
        core.say(g.m["family_id"], g.m["id"], text)
        core.push_family(g.m["family_id"], "guard", {"by": g.m["id"]})
        log(g.m["family_id"], 0, g.m["id"], "focus", text)
        return jsonify(ok=True, cowork=c["cowork"])

    # ------------------------------------------------------------ graduation export
    @app.get("/api/opal/export")
    @need
    def export():
        m = g.m
        bank = db.meta.tables["opal_bank"]
        audit = db.meta.tables["opal_audit"]
        st = db.many(select(db.screentime).where(db.screentime.c.member_id == m["id"]))
        from opal2 import classify
        sums = {}
        for r in st:
            b_ = classify(r["label"], r["pkg"], r["cat"])[0]
            sums[b_] = sums.get(b_, 0) + r["sec"]
        data = {"name": m["name"], "exported": datetime.datetime.utcnow().isoformat() + "Z",
                "screen_time_minutes_by_kind": {k: round(v / 60) for k, v in sums.items()}, "days_tracked": len({r["day"] for r in st}),
                "earned_minutes": sum(r["delta"] for r in db.many(select(bank).where(bank.c.member_id == m["id"], bank.c.delta > 0))),
                "earned_from": [r["why"] for r in db.many(select(bank).where(bank.c.member_id == m["id"], bank.c.delta > 0).order_by(bank.c.id.desc()).limit(200))],
                "high_low_learned": [json.loads(r["data"]) | {"day": r["day"]} for r in db.many(select(hll).where(hll.c.member_id == m["id"]).order_by(hll.c.id.desc()).limit(365))],
                "log_about_me": [{"at": r["at"], "text": r["text"]} for r in db.many(select(audit).where(audit.c.about == m["id"]).order_by(audit.c.id.desc()).limit(500))]}
        return Response(json.dumps(data, ensure_ascii=False, indent=2), mimetype="application/json", headers={"Content-Disposition": f"attachment; filename=opal-{first(m['name']).lower() or 'me'}.json"})

    # ------------------------------------------------------------ talent spotlight (from app names: learning and making apps on the rise)
    @app.get("/api/opal/spotlight")
    @need
    def spotlight():
        kid = core.same_family(int(request.args.get("member") or g.m["id"])) if str(request.args.get("member") or g.m["id"]).isdigit() else None
        if not kid or (kid["id"] != g.m["id"] and g.m["role"] != "parent"):
            return err("Not found.", 404)
        from opal2 import classify
        d0 = datetime.date.fromisoformat(today(kid))
        rows = db.many(select(db.screentime).where(db.screentime.c.member_id == kid["id"], db.screentime.c.day >= (d0 - datetime.timedelta(days=14)).isoformat()))
        week, prev = {}, {}
        for r in rows:
            badge, ctx = classify(r["label"], r["pkg"], r["cat"])
            if badge not in ("productive", "creative"):
                continue
            tgt = week if r["day"] > (d0 - datetime.timedelta(days=7)).isoformat() else prev
            k = r["label"] or r["pkg"]
            tgt[k] = tgt.get(k, 0) + r["sec"]
        out = []
        for k, sec in sorted(week.items(), key=lambda x: -x[1]):
            if sec >= 2 * 3600 or sec >= 2 * prev.get(k, 0) + 1800:
                out.append({"app": k, "minutes": round(sec / 60), "before": round(prev.get(k, 0) / 60),
                            "idea": f"{first(kid['name'])} spent {round(sec / 60)} minutes in {k} this week" + (f" (up from {round(prev.get(k, 0) / 60)})" if prev.get(k) else "") + ". A club, class or a real-world project could grow this."})
        return jsonify(spotlight=out[:3])

    # ------------------------------------------------------------ linked devices: one child, every screen
    @app.get("/api/opal/devices")
    @need
    def linked_devices():
        kid = core.same_family(int(request.args.get("member") or g.m["id"])) if str(request.args.get("member") or g.m["id"]).isdigit() else None
        if not kid or (kid["id"] != g.m["id"] and g.m["role"] != "parent"):
            return err("Not found.", 404)
        now = time.time()
        status = lambda t: "Active now" if now - (t or 0) < 150 else "Idle" if now - (t or 0) < 1800 else "Offline"
        out = []
        if (kid.get("app_version") or 0) > 0:
            out.append({"name": "Phone", "kind": "android", "status": status(kid.get("last_seen")), "battery": kid.get("battery") if kid.get("battery") is not None else -1, "seen": kid.get("last_seen") or 0})
        for d in db.many(select(db.devices).where(db.devices.c.member_id == kid["id"])):
            kind = "browser" if d["kind"] == "signin" else d["kind"]
            out.append({"id": d["id"], "name": d["name"] or kind.title(), "kind": kind, "status": status(d["last_seen"]), "battery": -1, "seen": d["last_seen"] or 0, "detail": d["status"] or ""})
        day = today(kid)
        per = {}
        for r in db.many(select(db.screentime).where(db.screentime.c.member_id == kid["id"], db.screentime.c.day == day)):
            per[r.get("device") or "Phone"] = per.get(r.get("device") or "Phone", 0) + r["sec"]
        return jsonify(devices=out, today=per, total=sum(per.values()))
