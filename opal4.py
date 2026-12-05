"""Opal 8.4: grandparents and mentors without admin access, and money jars (Spend / Save / Give).

Family friend links  a parent makes a link for a grandparent, aunt or mentor. On that page (no account) they can send a child a note
                     or a book idea (it appears in the family chat) and gift screen minutes, at most 30 a week, which land in the time bank.
                     They see nothing else: no map, no chat history, no rules.
Money jars           each child has Spend, Save and Give jars (in cents). Parents add allowance or a bounty's cash, split by the child's
                     own percentages; the child moves money between jars; a parent marks money as paid out."""

import datetime
import json
import secrets
import time

from flask import Response, g, jsonify, request
from sqlalchemy import Column, Float, Integer, String, Table, Text

JARS = ("spend", "save", "give")


def register(core):
    app, db = core.app, core.db
    select, insert, update, delete = core.select, core.insert, core.update, core.delete
    need, parent_only, err, clean = core.need, core.parent_only, core.err, core.clean
    members, log = core.family_members, core.opal_log

    friends = Table("opal_friends", db.meta, Column("id", Integer, primary_key=True), Column("family_id", Integer, index=True), Column("member_id", Integer),
                    Column("token", String(40), index=True), Column("name", String(40)), Column("by", Integer), Column("created", Float), Column("gifts", Text, default="[]"), extend_existing=True)
    jars = Table("opal_jars", db.meta, Column("member_id", Integer, primary_key=True), Column("family_id", Integer, index=True), Column("data", Text, default="{}"), extend_existing=True)
    jar_log = Table("opal_jar_log", db.meta, Column("id", Integer, primary_key=True), Column("member_id", Integer, index=True), Column("text", String(120)), Column("cents", Integer),
                    Column("at", Float), extend_existing=True)
    db.meta.create_all(db.engine, tables=[friends, jars, jar_log])
    bank = db.meta.tables["opal_bank"]

    def first(n):
        return str(n or "").split(" ")[0]

    # ------------------------------------------------------------ family friend links
    @app.post("/api/opal/friends")
    @parent_only
    def add_friend():
        b = request.get_json(silent=True) or {}
        kid = core.same_family(int(b.get("member") or 0)) if str(b.get("member") or "").isdigit() else None
        name = clean(b.get("name"), 40)
        if not kid or kid["role"] != "child" or not name:
            return err("Pick a child and say who it's for.")
        tok = secrets.token_urlsafe(18)
        db.run(insert(friends).values(family_id=g.m["family_id"], member_id=kid["id"], token=tok, name=name, by=g.m["id"], created=time.time(), gifts="[]"))
        log(g.m["family_id"], kid["id"], g.m["id"], "share", f"{g.m['name']} made a family friend link for {name} ({kid['name']})")
        return jsonify(url=f"{request.host_url.rstrip('/')}/f/{tok}")

    @app.get("/api/opal/friends")
    @parent_only
    def list_friends():
        rows = db.many(select(friends).where(friends.c.family_id == g.m["family_id"]))
        return jsonify(friends=[{"id": r["id"], "member": r["member_id"], "name": r["name"], "created": r["created"], "gifts": len(json.loads(r["gifts"] or "[]"))} for r in rows])

    @app.delete("/api/opal/friends/<int:fid>")
    @parent_only
    def del_friend(fid):
        db.run(delete(friends).where(friends.c.id == fid, friends.c.family_id == g.m["family_id"]))
        return jsonify(ok=True)

    def page(body, status=200):
        html = ("<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'><meta name=robots content=noindex><title>Opal</title>"
                "<style>body{font:16px/1.5 system-ui,sans-serif;background:#f4f1ea;color:#1b1a17;max-width:560px;margin:40px auto;padding:0 20px}h1{font-family:Georgia,serif;font-weight:600}"
                "textarea,input,select{width:100%;box-sizing:border-box;font:inherit;padding:10px;border:1px solid #0002;border-radius:10px;background:#fffdf8;margin:6px 0 12px}"
                "button{font:600 15px system-ui;padding:11px 18px;border:0;border-radius:10px;background:#1e6b4c;color:#fff}.s{color:#6d675d;font-size:13px}.ok{background:#e3efe8;padding:12px;border-radius:10px}</style>" + body)
        return Response(html, status=status, mimetype="text/html", headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})

    esc = lambda s: str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")

    @app.route("/f/<tok>", methods=["GET", "POST"])
    def friend_page(tok):
        r = db.one(select(friends).where(friends.c.token == tok))
        if not r:
            return page("<h1>This link isn't active</h1><p>Ask the family for a new one.</p>", 404)
        kid = db.one(select(db.members).where(db.members.c.id == r["member_id"]))
        if not kid:
            return page("<h1>This link isn't active</h1>", 404)
        gifts = [x for x in json.loads(r["gifts"] or "[]") if x > time.time() - 7 * 86400]
        done = ""
        if request.method == "POST":
            if core.limited(f"friend:{r['id']}", 20):
                return page("<h1>Slow down a little</h1><p>Try again later.</p>", 429)
            note = clean(request.form.get("note"), 400)
            mins = max(0, min(30, int(request.form.get("minutes") or 0))) if str(request.form.get("minutes") or "0").isdigit() else 0
            week = db.many(select(bank.c.delta).where(bank.c.member_id == kid["id"], bank.c.key.like(f"friend:{r['id']}:%"), bank.c.at > time.time() - 7 * 86400))
            left = max(0, 30 - sum(x["delta"] for x in week))
            mins = min(mins, left)
            if not note and not mins:
                done = "<p class=ok>Write a note or pick some minutes.</p>"
            else:
                if note:
                    core.say(kid["family_id"], kid["id"], f"From {r['name']} to {first(kid['name'])}: {note}")
                if mins:
                    db.run(insert(bank).values(member_id=kid["id"], delta=mins, why=f"Gift from {r['name']}", key=f"friend:{r['id']}:{secrets.token_hex(4)}", at=time.time()))
                core.push(kid["id"], "kudos", {"title": f"{r['name']} sent you " + (f"{mins} minutes" if mins else "a note"), "text": note[:120] or "Check your time bank."})
                log(kid["family_id"], kid["id"], 0, "bank", f"{r['name']} sent {kid['name']} " + ", ".join(x for x in [f"{mins} minutes" if mins else "", "a note" if note else ""] if x))
                gifts.append(time.time())
                db.run(update(friends).where(friends.c.id == r["id"]).values(gifts=json.dumps(gifts[-50:])))
                done = f"<p class=ok>Sent! {esc(first(kid['name']))} will see it in Opal.</p>"
                left -= mins
        else:
            week = db.many(select(bank.c.delta).where(bank.c.member_id == kid["id"], bank.c.key.like(f"friend:{r['id']}:%"), bank.c.at > time.time() - 7 * 86400))
            left = max(0, 30 - sum(x["delta"] for x in week))
        opts = "".join(f"<option value={n}>{n} minutes</option>" for n in (0, 5, 10, 15, 20, 30) if n <= left)
        return page(f"<h1>Hello {esc(r['name'])}</h1><p>Send {esc(first(kid['name']))} a note, a book or video idea, or a little screen time as a gift. "
                    f"The note appears in their family's chat.</p>{done}<form method=post><label>Your note</label><textarea name=note rows=4 maxlength=400 placeholder='Proud of you! Have you read...'></textarea>"
                    f"<label>Gift screen minutes ({left} left this week)</label><select name=minutes>{opts}</select><button>Send</button></form>"
                    "<p class=s>This page can only send notes and gifts. It can't see where anyone is, read messages or change rules.</p>")

    # ------------------------------------------------------------ money jars
    def get_jars(mid, fid):
        r = db.one(select(jars).where(jars.c.member_id == mid))
        d = json.loads(r["data"]) if r else {}
        d.setdefault("cents", {k: 0 for k in JARS})
        d.setdefault("split", {"spend": 50, "save": 40, "give": 10})
        return d

    def put_jars(mid, fid, d):
        db.run(delete(jars).where(jars.c.member_id == mid))
        db.run(insert(jars).values(member_id=mid, family_id=fid, data=json.dumps(d)))

    def jar_note(mid, text, cents):
        db.run(insert(jar_log).values(member_id=mid, text=text[:120], cents=cents, at=time.time()))

    def credit_jars(kid, cents, why):
        d = get_jars(kid["id"], kid["family_id"])
        sp = d["split"]
        parts = {k: cents * sp[k] // 100 for k in JARS}
        parts["spend"] += cents - sum(parts.values())
        for k in JARS:
            d["cents"][k] += parts[k]
        put_jars(kid["id"], kid["family_id"], d)
        jar_note(kid["id"], why, cents)
        return d

    core.opal_credit_jars = credit_jars

    @app.get("/api/opal/jars")
    @need
    def jars_view():
        kid = core.same_family(int(request.args.get("member") or g.m["id"])) if str(request.args.get("member") or g.m["id"]).isdigit() else None
        if not kid or (kid["id"] != g.m["id"] and g.m["role"] != "parent"):
            return err("Not found.", 404)
        d = get_jars(kid["id"], kid["family_id"])
        hist = db.many(select(jar_log).where(jar_log.c.member_id == kid["id"]).order_by(jar_log.c.id.desc()).limit(20))
        return jsonify(member=kid["id"], cents=d["cents"], split=d["split"], goal=d.get("goal"), history=[{"text": h["text"], "cents": h["cents"], "at": h["at"]} for h in hist])

    @app.post("/api/opal/jars")
    @need
    def jars_act():
        b = request.get_json(silent=True) or {}
        act = b.get("act")
        kid = core.same_family(int(b.get("member") or g.m["id"])) if str(b.get("member") or g.m["id"]).isdigit() else None
        if not kid or kid["role"] != "child" or (kid["id"] != g.m["id"] and g.m["role"] != "parent"):
            return err("Not found.", 404)
        d = get_jars(kid["id"], kid["family_id"])
        try:
            cents = int(round(float(b.get("amount") or 0) * 100))
        except (TypeError, ValueError):
            return err("How much?")
        if act == "add":
            if g.m["role"] != "parent" or not 0 < cents <= 100000:
                return err("Only a parent can add money (up to 1000).")
            d = credit_jars(kid, cents, clean(b.get("why"), 80) or f"From {g.m['name']}")
            core.push(kid["id"], "kudos", {"title": f"+{cents / 100:.2f} in your jars", "text": clean(b.get("why"), 80) or f"From {g.m['name']}"})
        elif act == "move":
            a, z = b.get("from"), b.get("to")
            if a not in JARS or z not in JARS or a == z or not 0 < cents <= d["cents"][a]:
                return err("You don't have that much in that jar.")
            if a == "save" and g.m["role"] != "parent" and not b.get("sure"):
                return err("Taking money out of Save? Ask a parent, or tick that you're sure.")
            d["cents"][a] -= cents; d["cents"][z] += cents
            put_jars(kid["id"], kid["family_id"], d)
            jar_note(kid["id"], f"Moved {a} to {z}", 0)
        elif act == "split":
            sp = {k: max(0, min(100, int(b.get(k) or 0))) for k in JARS}
            if sum(sp.values()) != 100:
                return err("The three jars need to add up to 100%.")
            d["split"] = sp
            put_jars(kid["id"], kid["family_id"], d)
        elif act == "goal":
            d["goal"] = {"title": clean(b.get("title"), 60), "cents": max(0, cents)} if b.get("title") else None
            put_jars(kid["id"], kid["family_id"], d)
        elif act == "payout":
            jar = b.get("jar")
            if g.m["role"] != "parent" or jar not in JARS or not 0 < cents <= d["cents"][jar]:
                return err("Only a parent can pay out, up to what's in the jar.")
            d["cents"][jar] -= cents
            put_jars(kid["id"], kid["family_id"], d)
            jar_note(kid["id"], f"Paid out from {jar}" + (f": {clean(b.get('why'), 60)}" if b.get("why") else ""), -cents)
            log(kid["family_id"], kid["id"], g.m["id"], "bank", f"{g.m['name']} paid out {cents / 100:.2f} from {kid['name']}'s {jar} jar")
        else:
            return err("Unknown action.")
        return jsonify(ok=True, cents=d["cents"], split=d["split"])
