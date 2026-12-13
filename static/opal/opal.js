/* Opal: the family app, rebuilt from scratch. One file, no build step.
   Views: Home, Map, Chat, Kids (parents) / Me (children), Family (calendar, album, places, routines, report, moods), Assistant, Settings.
   It talks to the same family server as before (same accounts), rests at night and when idle so the free server keeps its hours. */
"use strict";
const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } };
const VERSION = 90;
// screenshots of the made-up test family on a developer's own computer only: /app#t=<token>&v=<view>
if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.hash.startsWith("#t=")) { const h = new URLSearchParams(location.hash.slice(1)); try { localStorage.setItem("hb_token", h.get("t")); if (h.get("v")) localStorage.setItem("opal_view", h.get("v")); if (h.get("s")) localStorage.setItem("opal_sub", h.get("s")); if (h.get("th")) localStorage.setItem("opal_look", h.get("th")); if (h.get("g")) localStorage.setItem("opal_gate", "1"); if (h.get("sos")) window.OPAL_SOS_TEST = true; } catch (e) { } window.OPAL_SHOT = true; try { sessionStorage.setItem("legion.splash", "1"); } catch (e) { } history.replaceState(null, "", location.pathname); }
const S = { token: store("hb_token") || "", me: null, fam: null, members: [], places: [], view: store("opal_view") || "home", sub: store("opal_sub") || "calendar", thread: 0, msgs: [], cursor: -1, rest: { quiet: 7, until: 0 }, lastInput: Date.now(), running: false, map: null, mini: null, imgs: {}, ai: [], sosSeen: {} };

/* Opal 8: inside the Android app the page and the phone share one sign-in */
const inAndroid = /OpalAndroid/.test(navigator.userAgent) && !!window.OpalAndroid;
// On a Windows PC, Opal is a real app (Opal for Windows): its own window, plus screen time, locks and SOS on that computer.
// In a browser on Windows, Opal offers the app (Overview card + once after signing up). Inside the app (OpalPC) it never does.
const inWinApp = /OpalPC\//.test(navigator.userAgent);
const onWinPC = /Windows NT/.test(navigator.userAgent) && !inAndroid && !inWinApp;
function hasWinTracker() { const now = Date.now() / 1000; return ((S.me && S.me.devices) || []).some(d => d.kind === "windows" && now - (d.last_seen || 0) < 3 * 86400); }
function wantWinCard() { return onWinPC && !hasWinTracker() && !(Date.now() - (+store("opal_win_dl") || 0) < 7 * 864e5) && !(Date.now() - (+store("opal_win_later") || 0) < 7 * 864e5); }
async function getWinTracker() {
  const r = await go(() => api("/api/devices/code", "POST", {}));
  if (!r) return;
  store("opal_win_dl", String(Date.now()));
  location.href = "/download/windows?c=" + r.code;                       // Opal-<code>.exe: it links itself to this person, nobody types the code
  sheet(`<h2>The Opal app is downloading</h2>
    <ol class="winsteps"><li><b>Open the file</b> <span class="muted">Opal-${esc(r.code)}.exe, in Downloads or the bar at the top of the browser.</span></li>
    <li><b>If Windows says "Windows protected your PC"</b> <span class="muted">click More info, then Run anyway. It's a small program that isn't signed by a big company yet.</span></li>
    <li><b>That's it</b> <span class="muted">Opal opens in its own window, signed in as ${esc(first(S.me.name))}. The Opal icon is on your desktop and in Start, and it starts with Windows.</span></li></ol>
    <p class="tiny faint">The link in the file works once, for 15 minutes. If it runs out, tap the button again.</p>
    <div class="acts"><button class="btn primary" data-close>Done</button></div>`);
}
function winOffer() {
  sheet(`<h2>Get the Opal app for this PC</h2><p class="muted">Opal in a browser can't count screen time, lock this computer or show SOS alerts on it. The Opal app for Windows does all of that in its own window. One download, about a minute.</p>
    <div class="acts"><button class="btn" data-close id="wlater">Later</button><button class="btn primary" id="wget">Get the app</button></div>`,
    (sc, close) => { $("#wget", sc).onclick = () => { close(); getWinTracker(); }; $("#wlater", sc).onclick = () => { store("opal_win_later", String(Date.now())); close(); }; });
}
function androidSave(t) { try { if (inAndroid) window.OpalAndroid.saveToken(t || ""); } catch (e) { } }
if (!S.token && inAndroid) { try { S.token = window.OpalAndroid.token() || ""; if (S.token) store("hb_token", S.token); } catch (e) { } }
if (inAndroid) document.documentElement.classList.add("android");
/* your colours: accent and layout size */
const ACCENTS = { cobalt: ["#2563EB", "Cobalt"], forest: ["#059669", "Emerald"], clay: ["#D97706", "Amber"], teal: ["#0D9488", "Teal"], rose: ["#E11D48", "Rose"], ink: ["#334155", "Slate"] };
function applyTheme() {
  const t = store("opal_look"), dark = t === "night" || (t === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  if (dark) document.documentElement.dataset.look = "night"; else delete document.documentElement.dataset.look;
}
try { matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme); } catch (e) { }
function applyLook() {
  const a = ACCENTS[store("opal_accent")], r = document.documentElement;
  if (a) { r.style.setProperty("--accent", a[0]); r.style.setProperty("--accent-soft", a[0] + "1a"); } else { r.style.removeProperty("--accent"); r.style.removeProperty("--accent-soft"); }
  r.dataset.density = store("opal_density") || "compact";
}
applyLook();

const I = {
  home: '<svg viewBox="0 0 24 24"><path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/></svg>',
  map: '<svg viewBox="0 0 24 24"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><path d="M20 12.5a7.5 7.5 0 0 1-11.2 6.5L4 20l1.1-4.4A7.5 7.5 0 1 1 20 12.5z"/></svg>',
  kids: '<svg viewBox="0 0 24 24"><path d="M12 3 4.5 6v5.5c0 4.7 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.8 7.5-9.5V6z"/><path d="m9 12 2.2 2.2L15.5 10"/></svg>',
  family: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3 19.5c.6-3.4 3-5.5 6-5.5s5.4 2.1 6 5.5"/><circle cx="17.2" cy="9.2" r="2.4"/><path d="M15.8 14.3c2.6.2 4.5 2 5.2 5"/></svg>',
  spark: '<svg viewBox="0 0 24 24"><path d="M12 3.5 13.9 9l5.6 1.9-5.6 2L12 18.5l-1.9-5.6-5.6-2L10.1 9z" fill="currentColor" stroke="none"/><path d="M18.5 3.5v3M17 5h3M5.5 17.5v3M4 19h3"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  send: '<svg viewBox="0 0 24 24"><path d="M4 12 20 4l-6 16-2.5-6.5z"/></svg>',
  photo: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="14" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m20.5 16-4.5-4.5L7 19"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg>',
  check: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.2 2.4 2.4 4.6-4.8"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19.5h14"/></svg>',
  upload: '<svg viewBox="0 0 24 24"><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 19.5h14"/></svg>',
  print: '<svg viewBox="0 0 24 24"><path d="M7 9V4h10v5M7 17H5a1.5 1.5 0 0 1-1.5-1.5v-5A1.5 1.5 0 0 1 5 9h14a1.5 1.5 0 0 1 1.5 1.5v5A1.5 1.5 0 0 1 19 17h-2"/><path d="M7 14h10v6H7z"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/></svg>',
  alert: '<svg viewBox="0 0 24 24"><path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.2M12 17.2v.1"/></svg>',
  car: '<svg viewBox="0 0 24 24"><path d="M5 16.5V12l2-5h10l2 5v4.5M3.5 12h17M5 16.5h14v2H5z"/><circle cx="8" cy="14.3" r=".6"/><circle cx="16" cy="14.3" r=".6"/></svg>',
  walk: '<svg viewBox="0 0 24 24"><circle cx="13" cy="4.8" r="1.8"/><path d="m10 21 2-6-2.5-2.5 1-4.5 3 2.5 3 1M9.5 8 7 11m5.5 4 2.5 6"/></svg>',
  bubble: '<svg viewBox="0 0 24 24"><path d="M4.5 6.5h15v9h-8l-4 3.5v-3.5h-3z"/></svg>',
  cross: '<svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M12 8v8M8 12h8"/></svg>',
  cal: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  listi: '<svg viewBox="0 0 24 24"><path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.1M4.5 12h.1M4.5 17.5h.1"/></svg>',
  screen: '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="11.5" rx="2"/><path d="M9 20h6M12 16v4"/></svg>',
  chart: '<svg viewBox="0 0 24 24"><path d="M4.5 19.5h15M7.5 16v-5M12 16V7M16.5 16v-8"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><rect x="6.5" y="5" width="3.5" height="14" rx="1"/><rect x="14" y="5" width="3.5" height="14" rx="1"/></svg>',
  timer: '<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 1.5M9.5 2.5h5"/></svg>',
  laptop: '<svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M2.5 18.5h19"/></svg>',
  trend: '<svg viewBox="0 0 24 24"><path d="m4 16 5-5 3.5 3.5L20 7m0 0h-5m5 0v5"/></svg>',
  user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c.9-3.8 3.9-6 7.5-6s6.6 2.2 7.5 6"/></svg>',
  orb: '<svg viewBox="0 0 24 24"><path d="M12 3.5 13.9 9l5.6 1.9-5.6 2L12 18.5l-1.9-5.6-5.6-2L10.1 9z" fill="#2a2233" stroke="none"/></svg>',
};

/* ---------------------------------------------------------------- talking to the server */
async function api(path, method = "GET", body) {
  let r;
  try { r = await fetch(path, { method, headers: { "Content-Type": "application/json", "X-Homebase-Version": String(VERSION), ...(S.token ? { Authorization: "Bearer " + S.token } : {}) }, body: body ? JSON.stringify(body) : undefined }); }
  catch (e) { throw new Error("Opal can't reach the server. Check your internet."); }
  readRest(r);
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && S.token) { signOut(); throw new Error("Please sign in again."); }
  if (!r.ok) throw new Error(d.error || "Something went wrong.");
  return d;
}
function readRest(r) {                                             // the server says when to rest: "quiet-until-hour;rest-until-unix"
  const h = r.headers.get("X-Rest"); if (!h) return;
  const [q, u] = h.split(";"); S.rest = { quiet: +q || 0, until: +u || 0 };
}
const resting = () => { const now = new Date(); return now.getHours() < S.rest.quiet || S.rest.until * 1000 > Date.now() || Date.now() - S.lastInput > 30 * 60e3 || document.hidden; };
async function authImg(url, el) {                                   // photos and avatars need the sign-in token
  if (!url) return;
  if (S.imgs[url]) { el.src = S.imgs[url]; return; }
  try { const r = await fetch(url, { headers: { Authorization: "Bearer " + S.token } }); if (!r.ok) return; S.imgs[url] = URL.createObjectURL(await r.blob()); el.src = S.imgs[url]; } catch (e) { /* leave the emoji */ }
}
const fileToData = f => new Promise((ok, no) => {                   // shrink photos before sending them (the free server counts bandwidth)
  const img = new Image(), url = URL.createObjectURL(f);
  img.onload = () => { const k = Math.min(1, 1400 / Math.max(img.width, img.height)), c = document.createElement("canvas"); c.width = img.width * k; c.height = img.height * k; c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); ok(c.toDataURL("image/jpeg", .82)); };
  img.onerror = () => no(new Error("That isn't a photo Opal can use.")); img.src = url;
});
/* emoji rain: waves, approved jobs, a full question streak */
function rain(emoji, n = 26) {
  const box = document.createElement("div"); box.className = "rain";
  for (let i = 0; i < n; i++) { const e = document.createElement("span"); e.textContent = emoji; e.style.left = Math.random() * 100 + "vw"; e.style.animationDelay = Math.random() * .9 + "s"; e.style.fontSize = 22 + Math.random() * 26 + "px"; e.style.setProperty("--x", (Math.random() * 120 - 60) + "px"); box.append(e); }
  document.body.append(box); setTimeout(() => box.remove(), 3600);
}
/* someone pressed SOS: every family screen goes full screen with who and where, for 10 seconds */
function sosOverlay(p) {
  const who = byId(p.from || p.member) || { name: p.name || "Someone", emoji: p.emoji || "🙂" };
  if (who.id === (S.me && S.me.id)) return;
  $$(".sosx").forEach(e => e.remove());
  const lat = p.lat ?? (who.location && who.location.lat), lng = p.lng ?? (who.location && who.location.lng);
  const place = lat != null ? S.places.find(x => !x.pending && metres(lat, lng, x.lat, x.lng) <= x.radius) : null;
  const where = place ? `${place.emoji} At ${place.name}` : lat != null ? `📍 ${(+lat).toFixed(4)}, ${(+lng).toFixed(4)}` : "Location not shared";
  const el = document.createElement("div"); el.className = "sosx";
  el.innerHTML = `<div class="sosx-in"><div class="sosx-av">${who.avatar ? `<img data-src="${esc(who.avatar)}" alt="">` : esc(who.emoji || "🙂")}</div>
    <div class="sosx-tag">🚨 SOS</div><h1>${esc(first(who.name))} needs help</h1><div class="sosx-where">${esc(where)}</div>
    ${lat != null ? `<div class="sosx-map" id="sosmap"></div>` : ""}
    <div class="row" style="justify-content:center;margin-top:22px;gap:12px"><button class="btn primary" id="sosgo">Open the map</button><button class="btn" id="sosmsg">Message ${esc(first(who.name))}</button></div>
    <div class="sosx-bar"><i></i></div><div class="tiny" style="opacity:.75;margin-top:8px">Closes in 10 seconds · tap anywhere outside to close</div></div>`;
  document.body.append(el); hydrate(el); sosMedical(el, who);
  try { navigator.vibrate && navigator.vibrate([400, 150, 400, 150, 400]); } catch (e) { }
  try { const ac = new (window.AudioContext || window.webkitAudioContext)(); [0, .45, .9].forEach(t => { const o = ac.createOscillator(), g = ac.createGain(); o.type = "square"; o.frequency.value = 880; g.gain.value = .06; o.connect(g); g.connect(ac.destination); o.start(ac.currentTime + t); o.stop(ac.currentTime + t + .28); }); } catch (e) { }
  let map = null;
  if (lat != null && window.L) setTimeout(() => { const m = $("#sosmap", el); if (!m) return; map = L.map(m, { zoomControl: false, attributionControl: false, dragging: false, scrollWheelZoom: false }).setView([lat, lng], 16); L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(map); L.marker([lat, lng], { icon: L.divIcon({ className: "", iconSize: [46, 46], iconAnchor: [23, 23], html: `<div class="pin sos">${esc(who.emoji || "🙂")}</div>` }) }).addTo(map); }, 40);
  const close = () => { if (map) map.remove(); el.remove(); clearTimeout(t); };
  const t = setTimeout(close, 10000);
  el.addEventListener("click", e => { if (e.target === el) close(); });
  $("#sosgo", el).onclick = () => { close(); if (!$("#main")) return; show("map"); if (lat != null) setTimeout(() => S.map && S.map.setView([lat, lng], 17), 250); };
  $("#sosmsg", el).onclick = () => { close(); if (!$("#main")) return; S.thread = who.id || 0; show("chat"); };
}
function checkSOS() {                                              // an SOS already going on when Opal opens (or comes back) gets the alert too
  for (const m of S.members) {
    if (m.id === S.me.id) continue;
    if (m.sos && !S.sosSeen[m.id]) { S.sosSeen[m.id] = 1; sosOverlay({ from: m.id }); }
    if (!m.sos) delete S.sosSeen[m.id];
  }
}
function toast(t) { const el = document.createElement("div"); el.className = "toast"; el.textContent = t; document.body.append(el); setTimeout(() => el.remove(), 2800); }

/* ---------------------------------------------------------------- little helpers */
const meIs = r => S.me && S.me.role === r;
const byId = id => S.members.find(m => m.id === id);
const first = n => String(n || "").split(" ")[0];
function avatar(m, cls = "") {
  const dot = m.sos ? "sos" : (Date.now() / 1000 - (m.last_seen || 0) < 900 ? "" : "off");
  return `<div class="av ${cls}" data-av="${m.id}">${m.avatar ? `<img alt="" data-src="${esc(m.avatar)}">` : esc(m.emoji || "🙂")}<i class="dot ${dot}"></i></div>`;
}
function hydrate(root = document) { $$("img[data-src]", root).forEach(img => { authImg(img.dataset.src, img); img.removeAttribute("data-src"); }); }
function metres(a, b, c, d) { const R = 6371e3, r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }
function placeOf(m) {
  if (!m.location) return null;
  return S.places.find(p => !p.pending && metres(m.location.lat, m.location.lng, p.lat, p.lng) <= p.radius) || null;
}
function ago(ts) { const s = Date.now() / 1000 - ts; return s < 90 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; }
function whereText(m) {
  if (m.sos) return "🚨 SOS: needs help";
  if (m.walk) return `🚶 Walking to ${m.walk.place}`;
  if (m.share === "off") return "Location off";
  if (m.share === "paused") return "Location paused";
  const p = placeOf(m);
  if (p) return `${p.emoji} At ${p.name}`;
  if (m.location) return `📍 Out · ${ago(m.location.at)}`;
  return "No location yet";
}
const mins = s => s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round(s % 3600 / 60)}m` : `${Math.round(s / 60)}m`;
const clock = ts => new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const dayName = ts => new Date(ts * 1000).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
function greet() { const h = new Date().getHours(); return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; }

function sheet(html, setup) {
  const sc = document.createElement("div"); sc.className = "scrim"; sc.innerHTML = `<div class="card sheet">${html}</div>`;
  document.body.append(sc);
  const close = () => sc.remove();
  sc.addEventListener("click", e => { if (e.target === sc) close(); });
  $$("[data-close]", sc).forEach(b => b.onclick = close);
  setup && setup(sc, close);
  return close;
}
function ask(title, text, ok = "OK") { return new Promise(res => sheet(`<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p><div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="okb">${esc(ok)}</button></div>`, (sc, close) => { $("#okb", sc).onclick = () => { close(); res(true); }; sc.addEventListener("click", e => { if (e.target === sc) res(false); }); $("[data-close]", sc).addEventListener("click", () => res(false)); })); }
const go = async (fn, ok) => { try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toast(e.message); } };

/* ---------------------------------------------------------------- welcome: start a family, join one, or sign in */
function welcome(mode = "start") {
  const invite = new URLSearchParams(location.search).get("join") || "";
  if (invite && mode === "start") mode = "join";
  $("#root").innerHTML = `<div class="welcome"><div class="story dk"><div class="gem-lg">${I.orb}</div>
      <h1>Your family,<br><em>calm and close.</em></h1>
      <p class="muted" style="max-width:440px;font-size:16px;margin:0;position:relative;z-index:1">See where everyone is, talk, keep screens in balance and let Opal handle the little things.</p>
      <ol class="feat2"><li><b>See where everyone is</b>Arrivals at home, school and work, and a safe walk home.</li><li><b>One button for help</b>Hold SOS and every screen in the family shows who and where.</li><li><b>Screens in balance</b>Daily limits, locks and pauses on phones and computers.</li><li><b>Plan the week together</b>A shared calendar with repeats, reminders and clash warnings.</li></ol>
      <button class="btn primary wgo" id="wgo">Get started</button>
      <button class="privlink" id="wpriv">${I.lock}<span>Private by design: no ads, nothing sold, no card details.</span></button></div>
    <div class="formside"><div class="card">
      <div class="seg" style="margin-bottom:6px"><button data-m="start" class="${mode === "start" ? "on" : ""}">New family</button><button data-m="join" class="${mode === "join" ? "on" : ""}">Join</button><button data-m="signin" class="${mode === "signin" ? "on" : ""}">Sign in</button></div>
      ${mode === "signin" ? `<form id="sf"><label class="lbl">Username</label><input class="field" name="username" autocomplete="username" autocapitalize="none" required>
        <label class="lbl">Password</label><input class="field" name="password" type="password" autocomplete="current-password" required>
        <button class="btn primary block" style="margin-top:24px">Sign in</button>
        <p class="tiny faint" style="margin-top:14px;text-align:center">Make a username and password in Opal on your main device: Settings → Sign in on other devices. Each device stays signed in for 30 days.</p></form>` : `
      <form id="wf">
        ${mode === "start" ? `<label class="lbl">Family name</label><input class="field" name="family" placeholder="The Rivers" maxlength="40" required>` : `<label class="lbl">Invite code</label><input class="field" name="code" value="${esc(invite)}" placeholder="From a parent's Opal" required style="text-transform:uppercase;letter-spacing:.15em">`}
        <label class="lbl">Your name</label><input class="field" name="name" maxlength="30" required>
        <label class="lbl">Your emoji</label><div class="row wrap" id="emos" style="gap:8px">${["👩", "👨", "🧒", "👧", "👦", "👵", "👴", "🧑", "🐱", "🦊"].map((e, i) => `<button type="button" class="chip ${i === 0 ? "on" : ""}" data-e="${e}">${e}</button>`).join("")}</div>
        <button class="btn primary block" style="margin-top:24px">${mode === "start" ? "Make our family" : "Join the family"}</button>
      </form>`}</div></div></div>`;
  $$("[data-m]").forEach(b => b.onclick = () => welcome(b.dataset.m));
  $("#wgo").onclick = () => { const w = $(".welcome"), f = $(".formside"), y0 = w.scrollTop; f.scrollIntoView({ behavior: "smooth", block: "start" }); setTimeout(() => { if (w.scrollTop === y0) w.scrollTop += f.getBoundingClientRect().top - w.getBoundingClientRect().top; }, 450); };
  $("#wpriv").onclick = () => sheet(`<h2>Privacy, said plainly</h2>${privacyHtml()}<div class="acts"><button class="btn primary" data-close>Got it</button></div>`);
  if (mode === "signin") {
    $("#sf").onsubmit = async e => {
      e.preventDefault(); const f = new FormData(e.target);
      const dev = /iPad|Tablet|Android(?!.*Mobile)/i.test(navigator.userAgent) ? "Tablet" : /Mobile|Android|iPhone/i.test(navigator.userAgent) ? "Phone" : "Laptop";
      const d = await go(() => api("/api/signin/login", "POST", { username: f.get("username"), password: f.get("password"), device: dev }));
      if (d && d.token) { S.token = d.token; store("hb_token", d.token); androidSave(d.token); history.replaceState(null, "", location.pathname); start(); }
    };
    return;
  }
  let emoji = "👩";
  $$("#emos button").forEach(b => b.onclick = () => { emoji = b.dataset.e; $$("#emos button").forEach(x => x.classList.toggle("on", x === b)); });
  $("#wf").onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target);
    const d = await go(() => mode === "start" ? api("/api/family", "POST", { family: f.get("family"), name: f.get("name"), emoji }) : api("/api/join", "POST", { code: String(f.get("code")).trim().toUpperCase(), name: f.get("name"), emoji }));
    if (d && d.token) { S.token = d.token; store("hb_token", d.token); androidSave(d.token); if (mode === "start") store("opal_gate", "1"); if (onWinPC) store("opal_win_offer", "1"); history.replaceState(null, "", location.pathname); start(); }
  };
}
function signOut() { androidSave(""); store("hb_token", null); store("opal_gate", null); S.token = ""; S.running = false; location.reload(); }

/* ---------------------------------------------------------------- the download gate: a family made on the website carries on in the app */
const installed = () => inAndroid || matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: window-controls-overlay)").matches || navigator.standalone === true;
let installEvt = null;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; });
addEventListener("appinstalled", () => { const s = $("#gState"); if (s) s.innerHTML = "✅ <b>Opal is installed.</b> Open it from your desktop, Start menu or home screen: you're already signed in."; });
function installSteps() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/i.test(ua)) return "In Safari tap <b>Share</b>, then <b>Add to Home Screen</b>.";
  if (/Android/i.test(ua)) return "Tap <b>Install</b>, or open Chrome's <b>⋮</b> menu and pick <b>Add to Home screen</b>.";
  if (/Firefox/i.test(ua)) return "Firefox can't install apps: open this page in <b>Chrome</b> or <b>Edge</b>, then click Install.";
  return "Click <b>Install</b>, or the install icon at the right end of the address bar.";
}
function gate() {
  const phone = /Mobile|Android|iPhone|iPad/i.test(navigator.userAgent);
  $("#root").innerHTML = `<div class="gate dk"><div class="in">
    <div class="gem-lg" style="margin:0 auto">${I.orb}</div>
    <h1>Download <span class="opal-text">Opal</span></h1>
    <p class="muted" style="font-size:16px;max-width:540px;margin:0 auto">${esc(S.fam ? S.fam.name : "Your family")} is ready. Opal lives in the app, not the website: install it to carry on.</p>
    <div class="opts">
      <div class="card opt"><div class="t-ic">${phone ? "📲" : "💻"}</div><h3>${phone ? "This phone or tablet" : "This computer"}</h3><div class="steps" id="gSteps">${installSteps()}</div><button class="btn primary" id="gInstall">Install Opal</button></div>
      <div class="card opt"><div class="t-ic">🤖</div><h3>Android app</h3><div class="steps">Location, SOS alerts and screen time, built for the phone.</div><a class="btn ${phone ? "primary" : ""}" href="/download">Download for Android</a></div>
      <div class="card opt"><div class="t-ic">🪟</div><h3>Windows</h3><div class="steps">Screen time and locks on a PC, with an Opal shortcut. It links to you by itself.</div><button class="btn" id="gWin">Download for Windows</button></div>
    </div>
    <p class="small muted" id="gState" style="margin-top:28px">Once it's installed, open Opal from your apps. You'll already be signed in.</p>
    <button class="tiny faint" id="gOut" style="margin-top:6px;text-decoration:underline">Not you? Sign out</button></div></div>`;
  $("#gInstall").onclick = async () => {
    if (installEvt) { installEvt.prompt(); const c = await installEvt.userChoice.catch(() => null); installEvt = null; if (c && c.outcome === "accepted") return; }
    $("#gSteps").innerHTML = installSteps(); toast("Follow the steps on the card");
  };
  $("#gWin").onclick = async () => { const r = await go(() => api("/api/devices/code", "POST", {})); location.href = "/download/windows" + (r ? "?c=" + r.code : ""); };
  $("#gOut").onclick = async () => { if (await ask("Sign out?", "You can sign back in with an invite code or your password.", "Sign out")) signOut(); };
}

/* ---------------------------------------------------------------- the shell */
const NAV = () => [["home", "Home", I.home], ["map", "Map", I.map], ["chat", "Chat", I.chat], [meIs("parent") ? "kids" : "me", meIs("parent") ? "Kids" : "Me", I.kids], ["family", "Family", I.family]];
function shell() {
  $("#root").innerHTML = `<div class="app app9"><main class="main" id="main"></main>
    <nav class="dock" aria-label="Main"><span class="pill9"></span>${DOCK().map(([k, t, ic]) => `<button data-v="${k}" class="${k === "copilot" ? "orb" : ""}" aria-label="${t}"><span class="dk-ic">${ic}</span><span class="dk-t">${t}</span></button>`).join("")}</nav></div>`;
  $$(".dock [data-v]").forEach(b => b.onclick = () => show(b.dataset.v));
}
function paintFamMini() {
  const el = $("#fammini"); if (!el) return;
  el.innerHTML = S.members.map(m => `<button data-p="${m.id}">${avatar(m)}<div class="grow"><div class="n">${esc(first(m.name))}${m.id === S.me.id ? ' <span class="faint">· you</span>' : ""}</div><div class="w">${esc(whereText(m))}</div></div></button>`).join("");
  $$("[data-p]", el).forEach(b => b.onclick = () => personSheet(byId(+b.dataset.p))); hydrate(el);
}
function show(v, sub) {
  if (v === "copilot") { copilotSheet(); return; }
  if (v === "kids" && !meIs("parent")) v = "me";
  if (v === "me" && meIs("parent")) v = "kids";
  S.view = v; store("opal_view", v); if (sub) { S.sub = sub; store("opal_sub", sub); }
  $$(".dock [data-v]").forEach(b => b.classList.toggle("on", b.dataset.v === (DOCK_OF[v] || ""))); requestAnimationFrame(dockPill);
  if (S.smap && v !== "safety") { S.smap.remove(); S.smap = null; }
  const main = $("#main"); main.scrollTop = 0;
  if (S.map && v !== "map") { S.map.remove(); S.map = null; }
  if (S.mini && v !== "home") { S.mini.remove(); S.mini = null; }
  ({ home: viewHome, activity: viewActivity, controls: viewControls, safety: viewSafety, map: viewMap, chat: viewChat, kids: viewKids, me: viewMe, family: viewFamily, ai: viewAI, settings: viewSettings, privacy: viewPrivacy })[v]();
  hydrate(main); paintFamMini();
}
const header = (title, sub, right = "") => `${topbar()}<div class="top"><div class="grow"><h1>${title}</h1>${sub ? `<div class="muted small" style="margin-top:2px">${sub}</div>` : ""}</div>${right}</div>`;
function wireHeader() {
  const g = $("#gear"); if (g) g.onclick = () => show("settings");
  $$("[data-ai]").forEach(b => b.onclick = () => show("ai")); $$("[data-srch]").forEach(b => b.onclick = palette);
  $$("[data-chat9]").forEach(b => b.onclick = () => show("chat")); $$("[data-log9]").forEach(b => b.onclick = () => show("family", "log"));
  $$("[data-kid]").forEach(b => b.onclick = () => { if (b.classList.contains("on")) return personSheet(byId(+b.dataset.kid)); store("opal_kid", b.dataset.kid); S.sync9 = ""; show(S.view); });
  $$("[data-me9]").forEach(b => b.onclick = () => personSheet(S.me));
  if (kidSel()) paintSync();
}

/* ---------------------------------------------------------------- Home */
function briefLines(chores, plans, rems) {
  const me = S.me, out = [], others = S.members.filter(m => m.id !== me.id);
  for (const m of S.members) if (m.sos) out.push(`🚨 ${first(m.name)} sent an SOS. Open the map.`);
  const at = others.map(m => { const p = placeOf(m); return p ? `${first(m.name)} is at ${p.name}` : null; }).filter(Boolean);
  if (at.length) out.push(at.slice(0, 3).join(", ") + ".");
  const next = (plans || []).find(p => p.start > Date.now() / 1000 - 1800 && p.start < Date.now() / 1000 + 2 * 86400);
  if (next) out.push(`${next.title} ${new Date(next.start * 1000).toDateString() === new Date().toDateString() ? "today" : "tomorrow"} at ${clock(next.start)}.`);
  const toApprove = (chores || []).filter(c => c.status === "done").length, mine = (chores || []).filter(c => c.status === "open" && (!c.to || c.to === me.id)).length;
  if (meIs("parent") && toApprove) out.push(`${toApprove} job${toApprove === 1 ? "" : "s"} waiting for your OK.`);
  if (!meIs("parent") && mine) out.push(`You have ${mine} job${mine === 1 ? "" : "s"} to earn points.`);
  const low = others.filter(m => (m.battery ?? 100) < 20 && m.battery >= 0);
  if (low.length) out.push(`🔋 ${low.map(m => first(m.name)).join(" and ")} ${low.length === 1 ? "is" : "are"} low on battery.`);
  const locked = S.members.filter(m => m.lock);
  if (locked.length && meIs("parent")) out.push(`🔒 ${locked.map(m => first(m.name)).join(", ")} locked until ${clock(locked[0].lock.until)}.`);
  const rem = (rems || [])[0]; if (rem && rem.at < Date.now() / 1000 + 86400) out.push(`⏰ ${rem.text} at ${clock(rem.at)}.`);
  if (!out.length) out.push(others.length ? "All calm. Nothing needs you right now." : "Invite your family from Settings to see them here.");
  return out.slice(0, 4);
}
async function viewHome() {
  const me = S.me, kids = S.members.filter(m => m.role === "child");
  $("#main").innerHTML = `<div class="view">
    ${topbar()}${wantWinCard() ? `<div class="card wincard" id="wincard"><div class="grow"><h3>Get the Opal app for Windows</h3><div class="muted small">A real app in its own window, with screen time, locks and SOS alerts on this computer. One download, about a minute.</div></div><div class="row"><button class="btn sm" id="wcno">Not now</button><button class="btn sm primary" id="wcget">Download</button></div></div>` : ""}<div class="bento" id="bento9"></div>
    <div class="card dk hero"><div style="position:relative;z-index:1"><h1>${greet()}, ${esc(first(me.name))}</h1>
        <div class="meta"><span>${new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}</span><span id="wxchip" class="hidden"></span>${me.status ? `<span>${esc(me.status.emoji || "")} ${esc(me.status.text || "")}</span>` : ""}</div>
        <div class="brief" id="brief"><div>Getting your day ready…</div></div></div>
      <div class="quick"><button class="sos" id="sosb"><span class="fill"></span><span class="ic">${I.alert}</span>Hold for SOS</button><button id="okb"><span class="ic">${I.check}</span>I'm OK</button>${meIs("parent") ? `<button id="omw"><span class="ic">${I.car}</span>On my way</button>` : `<button id="pku"><span class="ic">${I.car}</span>Pick me up</button>`}<button id="wkb" class="${me.walk ? "on" : ""}"><span class="ic">${I.walk}</span>${me.walk ? "Walking…" : "Safe walk"}</button><button id="stb"><span class="ic">${I.bubble}</span>${me.status ? "Status" : "Set status"}</button><button id="mdb"><span class="ic">${I.cross}</span>Medical ID</button></div></div>
    ${meIs("child") ? `<div class="card kidhome" id="kidhome"><div class="skel-line"></div><div class="skel-line" style="width:60%"></div></div>` : ""}
    <div class="homegrid">
      <div class="card people">${S.members.map(m => `<button class="person" data-p="${m.id}">${avatar(m)}<div class="grow"><h3>${esc(first(m.name))}${m.id === me.id ? ' <span class="faint small">· you</span>' : ""}</h3><div class="where">${esc(whereText(m))}</div>${m.status ? `<div class="stat">${esc(m.status.emoji || "")} ${esc(m.status.text || "")}</div>` : m.lock ? `<div class="stat" style="color:var(--warn)">🔒 Locked</div>` : ""}</div>${(m.battery ?? -1) >= 0 ? `<span class="bat ${m.battery < 20 ? "low" : ""}" style="--v:${m.battery / 100}"><i></i>${m.battery}%</span>` : ""}</button>`).join("")}
        ${S.members.length < 2 && meIs("parent") ? `<button class="btn sm" id="invh" style="margin:10px 12px 4px">+ Invite your family</button>` : ""}</div>
      <div class="card minimap"><div class="map" id="mini"></div></div>
    </div>
    <div class="card qotd" id="qotd"><div class="skel-line" style="width:30%"></div><div class="skel-line" style="height:22px;width:70%"></div><div class="skel-line" style="height:44px"></div></div>
    <div class="sec-h"><h2>Today</h2></div><div class="tiles" id="today"><div class="card tile skel"></div><div class="card tile skel"></div><div class="card tile skel"></div><div class="card tile skel"></div></div>
    <div class="sec-h"><h2>What's been happening</h2><button data-goto="chat">Open chat</button></div><div class="card feed" id="feed"><div class="skel-line"></div><div class="skel-line"></div><div class="skel-line" style="width:60%"></div></div>
  </div>`;
  wireHeader(); paintBento($("#bento9"));
  $$("[data-p]").forEach(b => b.onclick = () => personSheet(byId(+b.dataset.p)));
  holdSOS($("#sosb")); $("#okb").onclick = checkIn; $("#stb").onclick = statusSheet; $("#wkb").onclick = walkSheet; $("#mdb").onclick = () => show("family", "medical");
  if (meIs("child")) paintKidHome();
  const omw = $("#omw"); if (omw) omw.onclick = onMyWay; const pku = $("#pku"); if (pku) pku.onclick = pickMeUp;
  paintQuestion();
  const inv = $("#invh"); if (inv) inv.onclick = () => show("settings");
  if ($("#wcget")) { $("#wcget").onclick = () => { $("#wincard").remove(); getWinTracker(); }; $("#wcno").onclick = () => { store("opal_win_later", String(Date.now())); $("#wincard").remove(); }; }
  if (store("opal_win_offer")) { store("opal_win_offer", null); if (onWinPC && !hasWinTracker()) setTimeout(winOffer, 600); }
  $$("[data-goto]").forEach(b => b.onclick = () => show(b.dataset.goto));
  setTimeout(() => { S.mini = drawMap("mini", true); }, 30);
  const now0 = Date.now() / 1000;
  const [plans, chores, rems, rep, list, wx, msgs] = await Promise.all([api(`/api/opal/calendar?from=${now0 - 3600}&to=${now0 + 30 * 86400}&tz=${new Date().getTimezoneOffset()}`).then(d => ({ plans: d.events })).catch(() => ({ plans: [] })), api("/api/chores").catch(() => ({ chores: [] })), api("/api/reminders").catch(() => ({ reminders: [] })), api("/api/report?live=1").catch(() => null), api("/api/list").catch(() => ({ items: [] })), api("/api/weather").catch(() => null), api("/api/messages").catch(() => ({ messages: [] }))]);
  if (S.view !== "home" || !$("#brief")) return;
  $("#brief").innerHTML = briefLines(chores.chores, plans.plans, rems.reminders).map(l => `<div>${esc(l)}</div>`).join("");
  if (wx && wx.temp !== undefined) { const c = $("#wxchip"); c.textContent = `${wx.icon} ${wx.temp}° ${wx.words}`; c.classList.remove("hidden"); }
  const next = (plans.plans || []).find(p => p.start > Date.now() / 1000 - 3600);
  const toApprove = (chores.chores || []).filter(c => c.status === "done").length, open = (chores.chores || []).filter(c => c.status === "open" && (meIs("parent") || !c.to || c.to === me.id)).length;
  const screen = kids.filter(k => k.screen && !k.screen.hidden).reduce((s, k) => s + k.screen.today, 0);
  const myScreen = me.screen && !me.screen.hidden ? me.screen.today : 0;
  const need = (list.items || []).filter(i => !i.done);
  const tiles = [
    `<button class="card tile" data-go="family:calendar"><div class="t-ic">${I.cal}</div><div class="t-big">${next ? esc(next.title) : "Nothing planned"}</div><div class="t-sub">${next ? dayName(next.start) + " · " + clock(next.start) : "Add to the family calendar"}</div></button>`,
    `<button class="card tile" data-go="${meIs("parent") ? "kids" : "me"}"><div class="t-ic">${I.listi}</div><div class="t-big">${meIs("parent") ? (toApprove ? `${toApprove} to approve` : `${open} open job${open === 1 ? "" : "s"}`) : `${open} job${open === 1 ? "" : "s"}`}</div><div class="t-sub">${meIs("parent") ? "Jobs and points" : "Earn points for rewards"}</div></button>`,
    `<button class="card tile" data-go="${meIs("parent") ? "kids" : "me"}"><div class="t-ic">${I.screen}</div><div class="t-big">${mins(meIs("parent") ? screen : myScreen)}</div><div class="t-sub">${meIs("parent") ? "Screen time today, all kids" : "Your screen time today"}</div></button>`,
    `<button class="card tile" data-go="family:lists"><div class="t-ic">${I.listi}</div><div class="t-big">${need.length ? `${need.length} to get` : "List is clear"}</div><div class="t-sub">${need.length ? esc(need.slice(0, 3).map(i => i.text).join(", ")) : "Add what the house needs"}</div></button>`,
    rep ? `<button class="card tile" data-go="family:report"><div class="t-ic">${I.chart}</div><div class="t-big">This week</div><div class="t-sub">${esc((rep.highlights || [])[0] || "Your family's week at a glance")}</div></button>` : "",
  ];
  $("#today").innerHTML = tiles.join("");
  $$("[data-go]", $("#today")).forEach(b => b.onclick = () => { const [v, s] = b.dataset.go.split(":"); show(v, s); });
  const day0 = new Date(); day0.setHours(0, 0, 0, 0);
  const evs = (msgs.messages || []).filter(m => m.at * 1000 >= day0 - 864e5 && ["system", "sos", "checkin", "image"].includes(m.kind)).slice(-8).reverse();
  $("#feed").innerHTML = evs.length ? evs.map(m => { const w = byId(m.from); const t = m.kind === "sos" ? `🚨 ${w ? first(w.name) : "Someone"} sent an SOS` : m.kind === "checkin" ? `✅ ${w ? first(w.name) : ""} checked in: OK` : m.kind === "image" ? `🖼️ ${w ? first(w.name) : ""} shared a photo` : m.body; return `<div class="ev"><time>${clock(m.at)}</time><div class="grow">${esc(t)}</div></div>`; }).join("") : `<div class="empty small">Arrivals, check-ins, routines and photos show up here.</div>`;
}
async function pickMeUp() {
  if (!await ask("Ask for a pick-up?", "Your family gets an alert with where you are.", "Pick me up")) return;
  const pos = await here().catch(() => null), p = pos ? S.places.find(x => metres(pos.lat, pos.lng, x.lat, x.lng) <= x.radius) : null;
  await go(() => api("/api/messages", "POST", { kind: "pickup", body: "🚙 Can someone pick me up" + (p ? " from " + p.name : "") + "?", ...(pos ? { lat: pos.lat, lng: pos.lng } : {}) }), "Your family has been asked");
}
async function paintQuestion() {
  const box = $("#qotd"); if (!box) return;
  const q = await api("/api/opal/question").catch(() => null); if (!q || !$("#qotd")) { if (box) box.remove(); return; }
  box.innerHTML = `<div class="row between"><div class="tiny" style="font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:var(--mute)">💬 Question of the day</div>${q.streak ? `<span class="streak">🔥 ${q.streak} day${q.streak === 1 ? "" : "s"}</span>` : ""}</div>
    <h2 style="margin:10px 0 14px">${esc(q.question)}</h2>
    ${q.answered ? `<div class="list">${q.answers.map(a => { const m = byId(a.member); return `<div class="row" style="align-items:flex-start">${m ? avatar(m, "sm") : ""}<div class="grow"><div class="small" style="font-weight:800">${esc(m ? first(m.name) : "")}</div><div>${esc(a.text)}</div></div></div>`; }).join("")}</div>
      ${q.count < S.members.length ? `<div class="tiny muted" style="margin-top:12px">${S.members.length - q.count} still to answer</div>` : `<div class="tiny accent" style="margin-top:12px;font-weight:800">Everyone answered today 🎉</div>`}`
      : `<form class="row" id="qf"><input class="field" id="qa" maxlength="200" placeholder="Your answer… others' answers appear after you send yours" autocomplete="off"><button class="btn primary">Send</button></form><div class="tiny muted" style="margin-top:10px">${q.count ? `${q.count} answered so far` : "Be the first to answer"}</div>`}`;
  hydrate(box);
  const f = $("#qf", box); if (f) f.onsubmit = async e => { e.preventDefault(); const t = $("#qa", box).value.trim(); if (!t) return; const r = await go(() => api("/api/opal/question", "POST", { text: t })); if (r) { rain(r.streak >= 3 ? "🔥" : "💬", 18); paintQuestion(); } };
}
async function onMyWay() {
  const home = S.places.find(p => /home/i.test(p.name)), pos = await here().catch(() => null);
  let txt = "🚗 On my way" + (home ? " home" : "");
  if (home && pos) { const km = metres(pos.lat, pos.lng, home.lat, home.lng) / 1000; if (km > .3) txt += ` · about ${Math.max(2, Math.round(km / 30 * 60 + 2))} min (${km.toFixed(1)} km)`; }
  await go(() => api("/api/messages", "POST", { body: txt }), "Your family knows you're on the way");
  if (pos) api("/api/location", "POST", { lat: pos.lat, lng: pos.lng, acc: pos.acc }).catch(() => { });
}
function holdSOS(btn) {
  let t = 0;
  const down = e => { e.preventDefault(); btn.classList.add("holding"); t = setTimeout(sendSOS, 2000); };
  const up = () => { btn.classList.remove("holding"); clearTimeout(t); };
  btn.addEventListener("pointerdown", down); ["pointerup", "pointerleave", "pointercancel"].forEach(ev => btn.addEventListener(ev, up));
}
async function sendSOS() {
  const pos = await here().catch(() => null);
  await go(() => api("/api/messages", "POST", { kind: "sos", body: "SOS: I need help", ...(pos ? { lat: pos.lat, lng: pos.lng } : {}) }), "SOS sent to your family");
  if (pos) api("/api/location", "POST", { lat: pos.lat, lng: pos.lng, acc: pos.acc }).catch(() => { });
  refresh();
}
async function checkIn() {
  const pos = await here().catch(() => null);
  await go(() => api("/api/messages", "POST", { kind: "checkin", body: "I'm OK", ...(pos ? { lat: pos.lat, lng: pos.lng } : {}) }), "Your family knows you're OK");
  if (S.me.sos) await api("/api/sos/clear", "POST").catch(() => { });
  refresh();
}
const here = () => new Promise((ok, no) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }), no, { enableHighAccuracy: true, timeout: 9000 }) : no());
function statusSheet() {
  const opts = [["📚", "Studying"], ["🚗", "Driving"], ["🏫", "At school"], ["💼", "At work"], ["😴", "Sleeping"], ["🏃", "Working out"], ["🎮", "Gaming"], ["🍽️", "Eating"]];
  sheet(`<h2>What are you up to?</h2><p class="muted small">Your family sees it next to your name.</p>
    <div class="row wrap" style="margin-top:16px">${opts.map(([e, t]) => `<button class="chip" data-s="${e}|${t}">${e} ${t}</button>`).join("")}</div>
    <label class="lbl">Or write your own</label><div class="row"><input class="field" id="se" style="width:70px;text-align:center" maxlength="4" placeholder="💭"><input class="field" id="st" maxlength="40" placeholder="Back in 10"></div>
    <label class="lbl">For</label><div class="seg" id="sd"><button data-d="30">30 min</button><button data-d="120" class="on">2 hours</button><button data-d="480">Today</button></div>
    <div class="acts">${S.me.status ? '<button class="btn" id="sclr">Clear</button>' : '<button class="btn" data-close>Cancel</button>'}<button class="btn primary" id="sok">Set</button></div>`, (sc, close) => {
    let dur = 120;
    $$("#sd button", sc).forEach(b => b.onclick = () => { dur = +b.dataset.d; $$("#sd button", sc).forEach(x => x.classList.toggle("on", x === b)); });
    $$("[data-s]", sc).forEach(b => b.onclick = () => { const [e, t] = b.dataset.s.split("|"); $("#se", sc).value = e; $("#st", sc).value = t; });
    $("#sok", sc).onclick = async () => { if (await go(() => api("/api/status", "POST", { emoji: $("#se", sc).value, text: $("#st", sc).value, minutes: dur }), "Status set")) { close(); refresh(); } };
    const c = $("#sclr", sc); if (c) c.onclick = async () => { await go(() => api("/api/status", "DELETE")); close(); refresh(); };
  });
}
function personSheet(m) {
  if (!m) return;
  const p = placeOf(m), mine = m.id === S.me.id;
  sheet(`<div class="row">${avatar(m, "lg")}<div class="grow"><h2>${esc(m.name)}</h2><div class="muted small">${esc(whereText(m))}${m.location ? " · " + ago(m.location.at) : ""}</div>${m.status ? `<div class="small" style="margin-top:4px">${esc(m.status.emoji)} ${esc(m.status.text)}</div>` : ""}</div></div>
    <div class="grid" style="grid-template-columns:repeat(3,1fr);margin-top:20px;gap:12px">
      <div class="well" style="text-align:center"><b>${(m.battery ?? -1) >= 0 ? m.battery + "%" : "—"}</b><div class="tiny muted">battery</div></div>
      <div class="well" style="text-align:center"><b>${p ? esc(p.emoji) : "📍"}</b><div class="tiny muted">${p ? esc(p.name) : "not at a place"}</div></div>
      <div class="well" style="text-align:center"><b>${m.screen && !m.screen.hidden ? mins(m.screen.today) : "—"}</b><div class="tiny muted">screen today</div></div></div>
    <div class="acts" style="flex-wrap:wrap">${!mine ? `<button class="btn" id="pchat">Message</button>` : ""}${m.location ? `<button class="btn" id="pmap">On the map</button>` : ""}${m.location && !mine ? `<a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${m.location.lat},${m.location.lng}">Directions</a>` : ""}${!mine && !m.location ? `<button class="btn" id="pping">Ask where</button>` : ""}${!mine ? `<button class="btn" id="pkudos">Say thanks</button>` : ""}
      ${meIs("parent") && m.role === "child" ? `<button class="btn" id="pcrit">Ask them to check in</button><button class="btn" id="pexp">Tell me when they arrive</button>` : ""}${mine || (meIs("parent") && m.role === "child") ? `<button class="btn" id="ptrail">Today's trail</button>` : ""}${meIs("parent") || mine ? `<button class="btn" id="pprof">Profile</button>` : ""}${mine || meIs("parent") ? `<button class="btn" id="pring">Ring phone</button>` : ""}</div>
    ${m.walk ? `<div class="well row" style="margin-top:14px"><span style="font-size:22px">🚶</span><div class="grow"><b>Walking to ${esc(m.walk.place)}</b><div class="tiny muted">Started ${clock(m.walk.started)} · expected by ${clock(m.walk.until)}</div></div></div>` : ""}
    ${!mine ? `<label class="lbl">Send ${esc(first(m.name))} something</label><div class="row wrap waves">${["👋", "❤️", "🤗", "😘", "🎉", "🌟", "😂", "💪"].map(e => `<button class="chip" data-wave="${e}">${e}</button>`).join("")}</div>` : ""}
    <div id="ptl"></div>`, (sc, close) => {
    $$("[data-wave]", sc).forEach(b => b.onclick = async () => { if (await go(() => api("/api/opal/wave", "POST", { to: m.id, emoji: b.dataset.wave }), `Sent ${b.dataset.wave} to ${first(m.name)}`)) rain(b.dataset.wave, 12); });
    api(`/api/timeline${mine ? "" : "?member=" + m.id}`).then(t => { const el = $("#ptl", sc); if (el && t.items && t.items.length) el.innerHTML = `<label class="lbl">Today</label><div class="feed">${t.items.slice(-8).reverse().map(i => `<div class="ev"><time>${clock(i.at)}</time><div class="grow">${esc(i.emoji || "📍")} ${i.kind === "arrive" ? "Arrived at" : "Left"} ${esc(i.place)}</div></div>`).join("")}</div>`; }).catch(() => { });
    const on = (id, f) => { const b = $(id, sc); if (b) b.onclick = () => { close(); f(); }; };
    on("#pchat", () => { S.thread = m.id; show("chat"); });
    on("#pmap", () => { show("map"); setTimeout(() => S.map && S.map.setView([m.location.lat, m.location.lng], 16), 200); });
    on("#pping", () => go(() => api("/api/ping", "POST", { to: m.id }), `Asked ${first(m.name)} where they are`));
    on("#pkudos", () => go(() => api("/api/kudos", "POST", { to: m.id, emoji: "💜", reason: "Thank you!" }), `Sent ${first(m.name)} a thank-you`));
    on("#pexp", () => expectSheet(m));
    on("#pprof", () => show("family", "profiles"));
    on("#ptrail", () => showTrail(m)); on("#pring", () => ringSheet(m));
    on("#pcrit", () => go(() => api(`/api/members/${m.id}/critical`, "POST"), `${first(m.name)} will be asked to check in`));
  });
}

/* ---------------------------------------------------------------- Map */
function drawMap(id, mini) {
  const el = document.getElementById(id); if (!el || !window.L) return null;
  const map = L.map(el, { zoomControl: !mini, attributionControl: !mini, dragging: !mini || !matchMedia("(pointer:coarse)").matches, scrollWheelZoom: !mini });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
  const pts = [];
  for (const p of S.places) { if (p.pending) continue; L.circle([p.lat, p.lng], { radius: p.radius, color: "#10B981", weight: 1.5, fillOpacity: .12 }).addTo(map).bindTooltip(`${p.emoji} ${p.name}`); pts.push([p.lat, p.lng]); }
  for (const m of S.members) {
    if (!m.location) continue;
    const icon = L.divIcon({ className: "", iconSize: [46, 46], iconAnchor: [23, 23], html: `<div class="pin ${m.sos ? "sos" : ""}">${m.avatar ? `<img data-src="${esc(m.avatar)}">` : esc(m.emoji)}</div>` });
    L.marker([m.location.lat, m.location.lng], { icon }).addTo(map).on("click", () => personSheet(m));
    pts.push([m.location.lat, m.location.lng]);
  }
  if (S.mapKeep && !mini) { map.setView(S.mapKeep.c, S.mapKeep.z); S.mapKeep = null; }
  else if (pts.length) map.fitBounds(pts, { padding: [40, 40], maxZoom: 15 }); else map.setView([25, 20], 2);
  setTimeout(() => { map.invalidateSize(); hydrate(el); }, 60);
  return map;
}
function viewMap() {
  $("#main").innerHTML = `<div class="mapview"><div class="map" id="bigmap"></div><div class="card map-sheet">
    <div class="row between"><h2>Where everyone is</h2><button class="icon-btn" id="gear" aria-label="Settings">${I.gear}</button></div>
    ${S.members.map(m => `<button class="item" data-p="${m.id}">${avatar(m, "sm")}<div class="grow"><div class="t1">${esc(first(m.name))}</div><div class="t2">${esc(whereText(m))}</div></div>${m.location ? `<span class="tiny faint">${ago(m.location.at)}</span>` : ""}</button>`).join("")}
    <div class="sec-h" style="margin:10px 2px 0"><h2>Places</h2><button id="addp">+ Add</button></div>
    ${S.places.length ? S.places.map(p => `<div class="item"><div class="t-ic" style="font-size:20px">${esc(p.emoji)}</div><div class="grow"><div class="t1">${esc(p.name)}</div><div class="t2">${p.pending ? "Waiting for a parent" : p.radius + " m around it"}</div></div>${meIs("parent") ? `<button class="btn sm" data-delp="${p.id}">Remove</button>` : ""}</div>`).join("") : `<div class="empty small">Add Home, school or work: everyone hears when someone arrives or leaves.</div>`}
  </div></div>`;
  wireHeader();
  setTimeout(() => { S.map = drawMap("bigmap"); }, 20);
  $$("[data-p]").forEach(b => b.onclick = () => { const m = byId(+b.dataset.p); if (m.location && S.map) S.map.setView([m.location.lat, m.location.lng], 16); personSheet(m); });
  $("#addp").onclick = addPlace;
  $$("[data-delp]").forEach(b => b.onclick = async () => { if (await ask("Remove this place?", "Arrive and leave notices for it stop.", "Remove")) { await go(() => api(`/api/places/${b.dataset.delp}`, "DELETE"), "Removed"); await refresh(); show("map"); } });
}
function addPlace() {
  toast("Tap the map where the place is");
  const map = S.map; if (!map) return;
  map.once("click", e => {
    sheet(`<h2>New place</h2><label class="lbl">Name</label><input class="field" id="pn" maxlength="40" placeholder="School">
      <label class="lbl">Emoji</label><div class="row wrap" id="pe">${["🏠", "🏫", "💼", "🏋️", "⚽", "🕌", "🛒", "👵"].map((x, i) => `<button class="chip ${i ? "" : "on"}" data-e="${x}">${x}</button>`).join("")}</div>
      <label class="lbl">Size</label><div class="seg" id="pr"><button data-r="100">Small</button><button data-r="150" class="on">Medium</button><button data-r="300">Large</button></div>
      <label class="row" style="margin-top:16px;gap:10px"><input type="checkbox" id="ph"> This is our Home</label>
      <div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pok">Save</button></div>`, (sc, close) => {
      let em = "🏠", r = 150;
      $$("#pe button", sc).forEach(b => b.onclick = () => { em = b.dataset.e; $$("#pe button", sc).forEach(x => x.classList.toggle("on", x === b)); });
      $$("#pr button", sc).forEach(b => b.onclick = () => { r = +b.dataset.r; $$("#pr button", sc).forEach(x => x.classList.toggle("on", x === b)); });
      $("#pok", sc).onclick = async () => {
        const home = $("#ph", sc).checked;
        const ok = await go(() => home ? api("/api/home", "POST", { lat: e.latlng.lat, lng: e.latlng.lng }) : api("/api/places", "POST", { name: $("#pn", sc).value, emoji: em, lat: e.latlng.lat, lng: e.latlng.lng, radius: r }), "Place saved");
        if (ok) { close(); await refresh(); show("map"); }
      };
    });
  });
}

/* ---------------------------------------------------------------- Chat */
async function viewChat() {
  const others = S.members.filter(m => m.id !== S.me.id);
  $("#main").innerHTML = `<div class="view">${header("Chat", "")}
    <div class="thread-bar"><button class="chip ${S.thread ? "" : "on"}" data-t="0">🏠 Family</button>${others.map(m => `<button class="chip ${S.thread === m.id ? "on" : ""}" data-t="${m.id}">${esc(m.emoji)} ${esc(first(m.name))}</button>`).join("")}</div>
    <div class="chat card" style="padding:12px"><div class="msgs" id="msgs"><div class="empty">Loading…</div></div>
      <div class="quickr" id="qr">${["🚗 On my way", "👍 OK", "📞 Call me", "⏱️ 5 more minutes", "🏠 Home soon", "❤️ Love you"].map(t => `<button class="chip" type="button">${t}</button>`).join("")}</div>
      <form class="composer" id="cmp"><label class="icon-btn" title="Photo">${I.photo}<input type="file" accept="image/*" id="cph" hidden></label><input class="field" id="ctext" placeholder="Message ${S.thread ? esc(first(byId(S.thread)?.name)) : "the family"}" autocomplete="off" maxlength="600"><button class="icon-btn" style="color:var(--accent)">${I.send}</button></form></div></div>`;
  wireHeader();
  $$("[data-t]").forEach(b => b.onclick = () => { S.thread = +b.dataset.t; viewChat(); });
  $$("#qr button").forEach(b => b.onclick = async () => { await go(() => api("/api/messages", "POST", { body: b.textContent, to: S.thread || undefined })); loadMsgs(); });
  $("#cmp").onsubmit = async e => {
    e.preventDefault(); const t = $("#ctext").value.trim(); if (!t) return;
    if (!(await rethink(t))) return;
    $("#ctext").value = "";
    await go(() => api("/api/messages", "POST", { body: t, to: S.thread || undefined }));
    loadMsgs();
  };
  $("#cph").onchange = async () => {
    const f = $("#cph").files[0]; if (!f) return;
    const d = await go(async () => api("/api/images", "POST", { image: await fileToData(f) }));
    if (d && d.url) { await go(() => api("/api/messages", "POST", { kind: "image", body: d.url, to: S.thread || undefined })); await api("/api/album", "POST", { url: d.url }).catch(() => { }); loadMsgs(); }
  };
  loadMsgs();
}
async function loadMsgs() {
  const box = $("#msgs"); if (!box) return;
  const d = await api(`/api/messages${S.thread ? "?with=" + S.thread : ""}`).catch(() => null); if (!d) return;
  S.msgs = d.messages;
  box.innerHTML = d.messages.length ? d.messages.map(msgHtml).join("") : `<div class="empty"><div class="big">💬</div>Say hello!</div>`;
  hydrate(box); box.scrollTop = box.scrollHeight;
  $$(".bubble[data-id]", box).forEach(b => b.addEventListener("contextmenu", e => { e.preventDefault(); reactPick(+b.dataset.id, e.clientX, e.clientY); }));
  $$(".bubble[data-id]", box).forEach(b => { let t; b.addEventListener("touchstart", e => { t = setTimeout(() => reactPick(+b.dataset.id, e.touches[0].clientX, e.touches[0].clientY), 500); }, { passive: true }); b.addEventListener("touchend", () => clearTimeout(t)); });
}
function msgHtml(m) {
  const who = byId(m.from), mine = m.from === S.me.id;
  if (m.kind === "system") return `<div class="sysmsg">${esc(m.body)}</div>`;
  if (m.kind === "sos") return `<div class="sysmsg alert">🚨 ${esc(who ? who.name : "Someone")} sent an SOS · ${clock(m.at)}</div>`;
  if (m.kind === "checkin") return `<div class="sysmsg">✅ ${esc(who ? first(who.name) : "")} checked in: OK · ${clock(m.at)}</div>`;
  let body = esc(m.body);
  if (m.kind === "image") body = `<img data-src="${esc(m.body)}" alt="photo">`;
  else if (m.kind === "heart") body = "❤️";
  else if (m.kind === "voice") body = "🎤 Voice note";
  else if (m.kind === "gif") body = `<img src="${esc(m.body)}" alt="gif">`;
  const reacts = Object.entries(m.reactions || {}).filter(([, v]) => v && v.length);
  return `<div class="msg ${mine ? "me" : ""}">${!mine && who ? avatar(who, "sm") : ""}<div class="bubble" data-id="${m.id}">${!mine && who && !S.thread ? `<div class="who">${esc(first(who.name))}</div>` : ""}${body}<div class="time">${clock(m.at)}</div>${reacts.length ? `<div class="reacts">${reacts.map(([e, v]) => e + (v.length > 1 ? v.length : "")).join(" ")}</div>` : ""}</div></div>`;
}
function reactPick(id, x, y) {
  $$(".react-pick").forEach(e => e.remove());
  const el = document.createElement("div"); el.className = "react-pick"; el.style.left = Math.min(innerWidth - 280, x - 120) + "px"; el.style.top = Math.max(10, y - 60) + "px";
  el.innerHTML = ["❤️", "😂", "👍", "😮", "😢", "🙏"].map(e => `<button>${e}</button>`).join("");
  document.body.append(el);
  $$("button", el).forEach(b => b.onclick = async () => { el.remove(); await go(() => api(`/api/messages/${id}/react`, "POST", { emoji: b.textContent })); loadMsgs(); });
  setTimeout(() => document.addEventListener("click", () => el.remove(), { once: true }), 10);
}

/* ---------------------------------------------------------------- Kids (parents) */
async function viewKids() {
  const kids = S.members.filter(m => m.role === "child");
  $("#main").innerHTML = `<div class="view">${header("Kids", "Screen time, locks, jobs and rules")}${kids.length ? "" : `<div class="card empty"><div class="big">🧒</div>No children in the family yet. Invite them from Settings.</div>`}<div id="asks82"></div><div id="wait83"></div><div id="risk82"></div><div id="board"></div><div class="grid" id="kidl"></div>
    <div class="acts left" style="margin-top:14px"><button class="btn" id="ets"><span class="ic">${I.clock}</span>Earned time</button><button class="btn" id="elog"><span class="ic">${I.listi}</span>Activity log</button><button class="btn" id="efoc"><span class="ic">${I.pause}</span>Family time</button><button class="btn" id="egrd"><span class="ic">${I.lock}</span>Phone protections</button><button class="btn" id="etools"><span class="ic">${I.more}</span>Family tools</button></div>
    <div class="sec-h"><h2>Jobs</h2><button id="addj">+ New job</button></div><div class="list" id="jobs"></div>
    <div class="sec-h"><h2>Rewards</h2><button id="addr">+ New reward</button></div><div class="list" id="rewards"></div>
    <div class="sec-h"><h2>House rules</h2><button id="editr">Edit</button></div><div class="card" id="rules"><span class="muted">Loading…</span></div></div>`;
  wireHeader();
  const [rules, chores, rewards] = await Promise.all([api("/api/rules").catch(() => ({ limits: {}, text: "" })), api("/api/chores").catch(() => ({ chores: [], points: {} })), api("/api/rewards").catch(() => ({ rewards: [], requests: [], balance: {} }))]);
  const weeks = await Promise.all(kids.map(k => k.screen && k.screen.hidden ? null : api(`/api/screentime?member=${k.id}&days=7`).catch(() => null)));
  $("#kidl").innerHTML = kids.map((k, i) => {
    const lim = (rules.limits || {})[k.id] || 0, today = k.screen && !k.screen.hidden ? (k.screen.fun ?? k.screen.today) : 0, pct = lim ? Math.min(100, today / (lim * 60) * 100) : Math.min(100, today / 7200 * 100);
    const w = weeks[i], days = [];
    for (let d = 6; d >= 0; d--) { const key = new Date(Date.now() - d * 864e5).toISOString().slice(0, 10), row = w && w.days.find(x => x.day === key); days.push({ key, sec: row ? row.total : 0 }); }
    const top = Math.max(1, ...days.map(d => d.sec), lim * 60);
    return `<div class="card kid"><div style="display:flex;flex-direction:column;align-items:center;gap:10px">${avatar(k, "lg")}<div class="ring" style="--p:${pct};--c:${pct >= 100 ? "var(--warn)" : "var(--good)"}"><span>${k.screen && k.screen.hidden ? "off" : mins(today)}<small>${lim ? "of " + mins(lim * 60) : "today"}</small></span></div></div>
      <div><div class="row between"><div><h2>${esc(k.name)}</h2><div class="muted small">${esc(whereText(k))}${k.screen && k.screen.top ? " · most: " + esc(k.screen.top) : ""}</div></div><span class="pts">${(chores.points || {})[k.id] || (rewards.balance || {})[k.id] || 0} pts</span></div>
        ${k.screen && k.screen.hidden ? `<div class="lockbar" style="color:var(--mute)">${esc(first(k.name))} switched screen time sharing off</div>` : `<div class="bars">${days.map(d => `<div><i class="${lim && d.sec > lim * 60 ? "over" : ""}" style="height:${Math.max(3, d.sec / top * 100)}%"></i><span>${new Date(d.key).toLocaleDateString([], { weekday: "narrow" })}</span></div>`).join("")}</div>`}
        ${k.lock ? `<div class="lockbar">🔒 Locked until ${clock(k.lock.until)} <button class="btn sm" data-unlock="${k.id}" style="margin-left:auto">Unlock</button></div>` : ""}
        ${(k.blocks || []).length ? `<div class="lockbar">⏸ Paused: ${k.blocks.map(b => esc(b.label || b.key)).slice(0, 4).join(", ")}${k.blocks.length > 4 ? "…" : ""} <button class="btn sm" data-unblock="${k.id}" style="margin-left:auto">Resume</button></div>` : ""}
        <div class="kid-actions"><button data-lock="${k.id}"><span class="ic">${I.lock}</span>Lock devices</button><button data-pause="${k.id}"><span class="ic">${I.pause}</span>Pause games</button><button data-limit="${k.id}"><span class="ic">${I.timer}</span>Daily limit</button><button data-devs="${k.id}"><span class="ic">${I.laptop}</span>Computers</button><button data-ins="${k.id}"><span class="ic">${I.trend}</span>Insights</button><button data-act="${k.id}"><span class="ic">${I.chart}</span>Activity</button></div></div></div>`;
  }).join("");
  $$("[data-lock]").forEach(b => b.onclick = () => lockSheet(byId(+b.dataset.lock)));
  $$("[data-pause]").forEach(b => b.onclick = () => pauseSheet(byId(+b.dataset.pause)));
  $$("[data-limit]").forEach(b => b.onclick = () => limitSheet(byId(+b.dataset.limit), rules));
  $$("[data-devs]").forEach(b => b.onclick = () => devicesSheet(byId(+b.dataset.devs)));
  $$("[data-ins]").forEach(b => b.onclick = () => insightsSheet(byId(+b.dataset.ins), (rules.limits || {})[+b.dataset.ins] || 0));
  $$("[data-unlock]").forEach(b => b.onclick = async () => { await go(() => api(`/api/lock/${b.dataset.unlock}/release`, "POST"), "Unlocked"); await refresh(); viewKids(); });
  $$("[data-unblock]").forEach(b => b.onclick = async () => { const k = byId(+b.dataset.unblock); for (const bl of k.blocks || []) await api(`/api/blocks/${bl.id}`, "DELETE").catch(() => { }); toast("Games back on"); await refresh(); viewKids(); });
  $$("[data-act]").forEach(b => b.onclick = () => activitySheet(byId(+b.dataset.act)));
  $("#ets").onclick = timeSettingsSheet; $("#elog").onclick = () => show("family", "log"); $("#efoc").onclick = focusSheet;
  paintAsks($("#asks82")); paintRisk($("#risk82")); paintWaiting83($("#wait83"));
  $("#egrd").onclick = guardSheet; $("#etools").onclick = () => show("family", "tools");
  jobsList(chores, kids); rewardsList(rewards); leaderboard(kids, chores, rewards);
  $("#rules").innerHTML = rules.text ? `<div style="white-space:pre-wrap;line-height:1.7">${esc(rules.text)}</div>` : `<span class="muted">No rules yet. Write a few the whole family can see.</span>`;
  $("#editr").onclick = () => sheet(`<h2>House rules</h2><p class="muted small">Everyone in the family can read these.</p><textarea class="field" id="rt" rows="7" maxlength="1500">${esc(rules.text || "")}</textarea><div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="rok">Save</button></div>`, (sc, close) => { $("#rok", sc).onclick = async () => { if (await go(() => api("/api/rules", "POST", { text: $("#rt", sc).value }), "Rules saved")) { close(); viewKids(); } }; });
  $("#addj").onclick = () => jobSheet(kids); $("#addr").onclick = rewardSheet;
}
async function leaderboard(kids, chores, rewards) {
  const el = $("#board"); if (!el || kids.length < 1) return;
  const rep = await api("/api/report?live=1").catch(() => null); if (!$("#board")) return;
  const rows = kids.map(k => ({ k, jobs: (rep && rep.jobs && rep.jobs[k.id]) || 0, pts: (chores.points || {})[k.id] || (rewards.balance || {})[k.id] || 0 })).sort((a, b) => b.jobs - a.jobs || b.pts - a.pts);
  const medal = ["🥇", "🥈", "🥉"];
  el.innerHTML = `<div class="card dk board"><div class="row between"><div><div class="tiny" style="font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:var(--mute)">🏆 This week's helpers</div><h2 style="margin-top:6px">${rows[0].jobs ? esc(first(rows[0].k.name)) + " is leading!" : "Who'll do the first job?"}</h2></div></div>
    <div class="podium">${rows.slice(0, 4).map((r, i) => `<div class="pod"><span class="medal">${medal[i] || "⭐"}</span>${avatar(r.k)}<b>${esc(first(r.k.name))}</b><span class="small muted">${r.jobs} job${r.jobs === 1 ? "" : "s"} · ${r.pts} pts</span></div>`).join("")}</div></div>`;
  hydrate(el);
}
function jobsList(chores, kids) {
  const el = $("#jobs"); if (!el) return;
  const list = chores.chores || [];
  el.innerHTML = list.length ? list.map(c => {
    const to = c.to ? byId(c.to) : null, by = c.done_by ? byId(c.done_by) : null;
    const right = c.status === "done" && meIs("parent") ? `<button class="btn sm primary" data-ok="${c.id}">Approve</button><button class="btn sm" data-redo="${c.id}">Redo</button>`
      : c.status === "open" && !meIs("parent") ? `<button class="btn sm primary" data-did="${c.id}">Done</button>` : `<span class="tiny muted">${c.status === "done" ? "waiting" : c.status === "approved" ? "✓ approved" : ""}</span>`;
    return `<div class="item"><div class="t-ic" style="font-size:22px">${esc(c.emoji || "🧹")}</div><div class="grow"><div class="t1">${esc(c.title)}</div><div class="t2">${to ? "For " + esc(first(to.name)) : "Anyone"}${by ? " · done by " + esc(first(by.name)) : ""}${c.repeats ? " · " + c.repeats : ""}</div></div><span class="pts">+${c.points}</span>${right}${meIs("parent") ? `<button class="btn sm" data-delj="${c.id}" aria-label="Delete">✕</button>` : ""}</div>`;
  }).join("") : `<div class="card empty">${meIs("parent") ? "Give the kids jobs: they earn points to spend on rewards." : "No jobs right now. 🎉"}</div>`;
  const reload = () => meIs("parent") ? viewKids() : viewMe();
  $$("[data-ok]", el).forEach(b => b.onclick = async () => { if (await go(() => api(`/api/chores/${b.dataset.ok}/approve`, "POST", { ok: true }), "Approved: points added")) rain("⭐", 22); reload(); });
  $$("[data-redo]", el).forEach(b => b.onclick = async () => { await go(() => api(`/api/chores/${b.dataset.redo}/approve`, "POST", { ok: false }), "Sent back"); reload(); });
  $$("[data-did]", el).forEach(b => b.onclick = async () => { if (await go(() => api(`/api/chores/${b.dataset.did}/done`, "POST"), "Nice! A parent will approve it")) rain("🎉", 22); reload(); });
  $$("[data-delj]", el).forEach(b => b.onclick = async () => { await go(() => api(`/api/chores/${b.dataset.delj}`, "DELETE")); reload(); });
}
function rewardsList(r) {
  const el = $("#rewards"); if (!el) return;
  const reqs = (r.requests || []).filter(q => q.status === "pending");
  el.innerHTML = reqs.map(q => { const k = byId(q.member || q.member_id); const rw = (r.rewards || []).find(x => x.id === (q.reward || q.reward_id)); return `<div class="item" style="box-shadow:var(--in-sm)"><div class="t-ic">🎁</div><div class="grow"><div class="t1">${esc(k ? first(k.name) : "A child")} wants ${esc(rw ? rw.title : "a reward")}</div><div class="t2">${rw ? rw.cost + " points" : ""}</div></div>${meIs("parent") ? `<button class="btn sm primary" data-yes="${q.id}">Yes</button><button class="btn sm" data-no="${q.id}">Not now</button>` : '<span class="tiny muted">waiting</span>'}</div>`; }).join("")
    + ((r.rewards || []).length ? (r.rewards || []).map(x => `<div class="item"><div class="t-ic" style="font-size:22px">${esc(x.emoji || "🎁")}</div><div class="grow"><div class="t1">${esc(x.title)}</div><div class="t2">${x.minutes ? `+${x.minutes} min screen time` : ""}</div></div><span class="pts">${x.cost} pts</span>${!meIs("parent") ? `<button class="btn sm primary" data-buy="${x.id}">Get it</button>` : `<button class="btn sm" data-delr="${x.id}">✕</button>`}</div>`).join("") : `<div class="card empty">${meIs("parent") ? "Add rewards kids can spend points on." : "No rewards yet."}</div>`);
  const reload = () => meIs("parent") ? viewKids() : viewMe();
  $$("[data-yes]", el).forEach(b => b.onclick = async () => { await go(() => api(`/api/redemptions/${b.dataset.yes}/decide`, "POST", { ok: true }), "Approved"); reload(); });
  $$("[data-no]", el).forEach(b => b.onclick = async () => { await go(() => api(`/api/redemptions/${b.dataset.no}/decide`, "POST", { ok: false })); reload(); });
  $$("[data-buy]", el).forEach(b => b.onclick = async () => { await go(() => api(`/api/rewards/${b.dataset.buy}/redeem`, "POST"), "Asked a parent"); reload(); });
  $$("[data-delr]", el).forEach(b => b.onclick = async () => { await go(() => api(`/api/rewards/${b.dataset.delr}`, "DELETE")); reload(); });
}
function jobSheet(kids) {
  sheet(`<h2>New job</h2><label class="lbl">What</label><input class="field" id="jt" maxlength="80" placeholder="Empty the dishwasher">
    <label class="lbl">For</label><div class="row wrap" id="jk"><button class="chip on" data-k="0">Anyone</button>${kids.map(k => `<button class="chip" data-k="${k.id}">${esc(k.emoji)} ${esc(first(k.name))}</button>`).join("")}</div>
    <label class="lbl">Points</label><div class="seg" id="jp">${[5, 10, 20, 30].map(p => `<button data-p="${p}" class="${p === 10 ? "on" : ""}">${p}</button>`).join("")}</div>
    <div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="jok">Add job</button></div>`, (sc, close) => {
    let to = 0, pts = 10;
    $$("#jk button", sc).forEach(b => b.onclick = () => { to = +b.dataset.k; $$("#jk button", sc).forEach(x => x.classList.toggle("on", x === b)); });
    $$("#jp button", sc).forEach(b => b.onclick = () => { pts = +b.dataset.p; $$("#jp button", sc).forEach(x => x.classList.toggle("on", x === b)); });
    $("#jok", sc).onclick = async () => { if (await go(() => api("/api/chores", "POST", { title: $("#jt", sc).value, points: pts, to: to || undefined }), "Job added")) { close(); viewKids(); } };
  });
}
function rewardSheet() {
  sheet(`<h2>New reward</h2><label class="lbl">Reward</label><input class="field" id="rwt" maxlength="60" placeholder="Pick the movie"><label class="lbl">Emoji</label><input class="field" id="rwe" maxlength="4" placeholder="🎬" style="width:90px;text-align:center">
    <label class="lbl">Cost in points</label><div class="seg" id="rwc">${[20, 50, 100, 200].map(p => `<button data-p="${p}" class="${p === 50 ? "on" : ""}">${p}</button>`).join("")}</div>
    <label class="lbl">Extra screen time (optional)</label><div class="seg" id="rwm">${[0, 15, 30, 60].map(p => `<button data-m="${p}" class="${p ? "" : "on"}">${p ? p + " min" : "None"}</button>`).join("")}</div>
    <div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="rwok">Add</button></div>`, (sc, close) => {
    let cost = 50, mn = 0;
    $$("#rwc button", sc).forEach(b => b.onclick = () => { cost = +b.dataset.p; $$("#rwc button", sc).forEach(x => x.classList.toggle("on", x === b)); });
    $$("#rwm button", sc).forEach(b => b.onclick = () => { mn = +b.dataset.m; $$("#rwm button", sc).forEach(x => x.classList.toggle("on", x === b)); });
    $("#rwok", sc).onclick = async () => { if (await go(() => api("/api/rewards", "POST", { title: $("#rwt", sc).value, emoji: $("#rwe", sc).value || "🎁", cost, minutes: mn }), "Reward added")) { close(); viewKids(); } };
  });
}
function lockSheet(k) {
  sheet(`<h2>Lock ${esc(first(k.name))}'s devices</h2><p class="muted small">Their phone and computers show a lock screen. They can always ask you to unlock, and SOS still works. Up to 4 hours a day.</p>
    <div class="seg" id="lm" style="margin-top:16px">${[15, 30, 60, 120].map(m => `<button data-m="${m}" class="${m === 30 ? "on" : ""}">${m < 60 ? m + " min" : m / 60 + " h"}</button>`).join("")}</div>
    <label class="lbl">Reason (they see it)</label><input class="field" id="lr" maxlength="120" placeholder="Dinner time">
    <div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="lok">Lock</button></div>`, (sc, close) => {
    let m = 30; $$("#lm button", sc).forEach(b => b.onclick = () => { m = +b.dataset.m; $$("#lm button", sc).forEach(x => x.classList.toggle("on", x === b)); });
    $("#lok", sc).onclick = async () => { if (await go(() => api("/api/lock", "POST", { member: k.id, minutes: m, reason: $("#lr", sc).value }), "Locked")) { close(); await refresh(); viewKids(); } };
  });
}
async function pauseSheet(k) {
  const devs = await api(`/api/devices?member=${k.id}`).catch(() => ({ devices: [] }));
  const seen = new Set(); (devs.devices || []).forEach(d => { try { (JSON.parse(d.apps || "[]") || []).forEach(a => seen.add(typeof a === "string" ? a : (a.label || a.key))); } catch (e) { /* ignore */ } });
  const apps = [...new Set(["Roblox", "Minecraft", "Fortnite", "YouTube", "TikTok", "Brawl Stars", ...seen])].slice(0, 24);
  sheet(`<h2>Pause games for ${esc(first(k.name))}</h2><p class="muted small">The picked apps close on their computer and phone until the time is up.</p>
    <div class="row wrap" id="pa" style="margin-top:14px">${apps.map(a => `<button class="chip" data-a="${esc(a)}">${esc(a)}</button>`).join("")}</div>
    <label class="lbl">For</label><div class="seg" id="pm">${[30, 60, 180, 1440].map(m => `<button data-m="${m}" class="${m === 60 ? "on" : ""}">${m < 60 ? m + " min" : m < 1440 ? m / 60 + " h" : "Today"}</button>`).join("")}</div>
    <div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pok">Pause</button></div>`, (sc, close) => {
    let m = 60; const pick = new Set();
    $$("#pa button", sc).forEach(b => b.onclick = () => { b.classList.toggle("on"); b.classList.contains("on") ? pick.add(b.dataset.a) : pick.delete(b.dataset.a); });
    $$("#pm button", sc).forEach(b => b.onclick = () => { m = +b.dataset.m; $$("#pm button", sc).forEach(x => x.classList.toggle("on", x === b)); });
    $("#pok", sc).onclick = async () => { if (!pick.size) return toast("Pick at least one app"); if (await go(() => api("/api/blocks", "POST", { member: k.id, minutes: m, apps: [...pick] }), "Paused")) { close(); await refresh(); viewKids(); } };
  });
}
function limitSheet(k, rules) {
  const cur = (rules.limits || {})[k.id] || 0;
  sheet(`<h2>${esc(first(k.name))}'s daily limit</h2><p class="muted small">Only real playing and watching counts. Opal tells you when it's reached (and a routine can act on it).</p>
    <div class="seg" id="dl" style="margin-top:16px">${[0, 60, 90, 120, 180].map(m => `<button data-m="${m}" class="${m === cur ? "on" : ""}">${m ? mins(m * 60) : "None"}</button>`).join("")}</div>
    <div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="dok">Save</button></div>`, (sc, close) => {
    let m = cur; $$("#dl button", sc).forEach(b => b.onclick = () => { m = +b.dataset.m; $$("#dl button", sc).forEach(x => x.classList.toggle("on", x === b)); });
    $("#dok", sc).onclick = async () => { if (await go(() => api("/api/rules", "POST", { limits: { [k.id]: m } }), "Limit saved")) { close(); viewKids(); } };
  });
}
async function devicesSheet(k) {
  const d = await api(`/api/devices?member=${k.id}`).catch(() => ({ devices: [] }));
  sheet(`<h2>${esc(first(k.name))}'s computers</h2><p class="muted small">The Opal tracker counts screen time and applies locks on Windows.</p>
    <div class="list" style="margin-top:14px">${(d.devices || []).map(x => `<div class="item"><div class="t-ic">💻</div><div class="grow"><div class="t1">${esc(x.name || "Computer")}</div><div class="t2">${x.last_seen ? "seen " + ago(x.last_seen) : "never seen"}${x.status ? " · " + esc(x.status) : ""}</div></div></div>`).join("") || `<div class="empty small">No computer linked yet.</div>`}</div>
    <div class="acts"><button class="btn primary" id="dwin">Download for ${esc(first(k.name))}'s PC</button><button class="btn" id="dcode">Get a link code</button></div><p class="small muted" id="codeout" style="text-align:center;margin-top:12px"></p>`, sc => {
    $("#dwin", sc).onclick = async () => { const r = await go(() => api("/api/devices/code", "POST", { member: k.id })); if (r) { location.href = "/download/windows?c=" + r.code; $("#codeout", sc).innerHTML = "Run the downloaded Opal file on " + esc(first(k.name)) + "'s computer within 15 minutes: it links itself."; } };
    $("#dcode", sc).onclick = async () => { const r = await go(() => api("/api/devices/code", "POST", { member: k.id })); if (r) $("#codeout", sc).innerHTML = `Type <b class="opal-text" style="font-size:22px;letter-spacing:.2em">${esc(r.code)}</b> into the tracker on ${esc(first(k.name))}'s computer`; };
  });
}

/* ---------------------------------------------------------------- Me (children) */
async function viewMe() {
  const me = S.me;
  $("#main").innerHTML = `<div class="view">${header("Me", "Your time, jobs and rewards")}<div class="card empty">Loading…</div></div>`; wireHeader();
  const [chores, rewards, rules, st] = await Promise.all([api("/api/chores").catch(() => ({ chores: [] })), api("/api/rewards").catch(() => ({ rewards: [] })), api("/api/rules").catch(() => ({})), api("/api/screentime?days=7").catch(() => null)]);
  const lim = (rules.limits || {})[me.id] || 0, today = me.screen ? (me.screen.fun ?? me.screen.today) : 0;
  $("#main").innerHTML = `<div class="view">${header("Me", "Your time, jobs and rewards")}
    ${me.lock ? `<div class="card" style="margin-bottom:18px"><div class="row"><div class="t-ic" style="font-size:28px">🔒</div><div class="grow"><h2>Locked until ${clock(me.lock.until)}</h2><div class="muted small">${esc(me.lock.reason || "A parent locked your devices for a bit.")}</div></div><button class="btn" id="askun">Ask to unlock</button></div></div>` : ""}
    <div class="card kid"><div class="ring" style="--p:${lim ? Math.min(100, today / (lim * 60) * 100) : 0}"><span>${mins(today)}<small>${lim ? "of " + mins(lim * 60) : "today"}</small></span></div>
      <div><h2>Screen time</h2><div class="muted small">Games, videos and social count towards your limit. Work and school never do.${me.screen && me.screen.top ? " Most today: " + esc(me.screen.top) : ""}</div>${me.screen && me.screen.today > today ? `<div class="small" style="margin-top:6px">All screen time today: <b>${mins(me.screen.today)}</b>${me.screen.work ? ` · work and school ${mins(me.screen.work)}` : ""}</div>` : ""}
        <div class="row wrap" style="margin-top:12px">${st && st.days && st.days[0] ? st.days[0].apps.slice(0, 5).map(a => `<span class="chip">${esc(a.label)} · ${mins(a.sec)}</span>`).join("") : '<span class="muted small">Nothing counted today.</span>'}</div></div></div>
    ${meIs("child") ? `<div class="sec-h"><h2>Time bank</h2><button id="mylog">Activity log</button></div><div class="card" id="bank82"></div>` : ""}
    <div class="sec-h"><h2>My jobs</h2><span class="pts">${(rewards.mine && rewards.mine.balance) || (chores.points || {})[me.id] || 0} pts</span></div><div class="list" id="jobs"></div>
    <div class="sec-h"><h2>Rewards</h2></div><div class="list" id="rewards"></div>
    <div class="sec-h"><h2>Our rules</h2></div><div class="card">${rules.text ? `<div style="white-space:pre-wrap;line-height:1.7">${esc(rules.text)}</div>` : '<span class="muted">No rules yet.</span>'}</div></div>`;
  wireHeader();
  const a = $("#askun"); if (a) a.onclick = () => go(() => api("/api/lock/ask", "POST", {}), "Asked your parents");
  jobsList(chores, []); rewardsList(rewards);
  if (meIs("child")) { paintBank($("#bank82")); $("#mylog").onclick = () => show("family", "log"); }
}

/* ---------------------------------------------------------------- Family: calendar, album, places, routines, report, moods */
const SUBS = [["calendar", "Calendar"], ["profiles", "Profiles"], ["challenges", "Challenges"], ["lists", "Lists"], ["reminders", "Reminders"], ["album", "Album"], ["medical", "Medical ID"], ["routines", "Routines"], ["report", "Report"], ["moods", "Moods"], ["log", "Activity log"], ["checkin", "Check-in"], ["bounties", "Bounties"], ["contract", "Agreement"], ["queue", "Watch list"], ["tools", "Tools"]];
function viewFamily() {
  $("#main").innerHTML = `<div class="view">${header("Family", esc(S.fam.name))}<div class="subnav">${SUBS.map(([k, t]) => `<button class="chip ${S.sub === k ? "on" : ""}" data-s="${k}">${t}</button>`).join("")}</div><div id="sub"></div></div>`;
  wireHeader();
  $$("[data-s]").forEach(b => b.onclick = () => show("family", b.dataset.s));
  const SUBV = { calendar: subCalendar, profiles: subProfiles, challenges: subChallenges, medical: subMedical, lists: subLists, reminders: subReminders, album: subAlbum, routines: subRoutines, report: subReport, moods: subMoods, log: subLog, checkin: subCheckin, bounties: subBounties, contract: subContract, queue: subQueue, tools: subTools };
  (SUBV[S.sub] || subCalendar)();
}
async function subReminders() {
  const d = await api("/api/reminders").catch(() => ({ reminders: [] })), list = d.reminders || [];
  if (!$("#sub")) return;
  const people = meIs("parent") ? S.members : [S.me];
  $("#sub").innerHTML = `<div class="card"><h2>New reminder</h2><div class="muted small" style="margin-bottom:14px">${meIs("parent") ? "For you or anyone in the family. Opal pings them at the time." : "Opal pings you at the time."}</div>
      <form id="rmf"><input class="field" id="rmt" maxlength="200" placeholder="Practise piano, take medicine, bring PE kit…" autocomplete="off">
      <div class="row wrap" style="margin-top:12px;gap:8px" id="rmw">${people.map((m, i) => `<button type="button" class="chip ${m.id === S.me.id ? "on" : ""}" data-m="${m.id}">${esc(m.emoji)} ${esc(first(m.name))}</button>`).join("")}</div>
      <div class="row wrap" style="margin-top:12px;gap:8px" id="rmq"><button type="button" class="chip" data-q="15">In 15 min</button><button type="button" class="chip" data-q="60">In 1 hour</button><button type="button" class="chip" data-q="tonight">Tonight 7 pm</button><button type="button" class="chip" data-q="tomorrow">Tomorrow 8 am</button></div>
      <div class="row" style="margin-top:12px"><input class="field" type="datetime-local" id="rmd"><button class="btn primary">Set</button></div></form></div>
    <div class="sec-h"><h2>Coming up</h2></div>
    <div class="list">${list.map(r => { const m = byId(r.member); return `<div class="item"><div class="t-ic">⏰</div><div class="grow"><div class="t1">${esc(r.text)}</div><div class="t2">${m ? esc(m.emoji + " " + first(m.name)) + " · " : ""}${dayName(r.at)} · ${clock(r.at)}</div></div><button class="btn sm" data-delrm="${r.id}" aria-label="Delete">✕</button></div>`; }).join("") || `<div class="card empty small">No reminders yet.</div>`}</div>`;
  let who = S.me.id;
  const dt = $("#rmd"), setAt = d => { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60e3); dt.value = z.toISOString().slice(0, 16); };
  setAt(new Date(Date.now() + 60 * 60e3));
  $$("#rmw button").forEach(b => b.onclick = () => { who = +b.dataset.m; $$("#rmw button").forEach(x => x.classList.toggle("on", x === b)); });
  $$("#rmq button").forEach(b => b.onclick = () => { const q = b.dataset.q, d = new Date(); if (q === "tonight") { d.setHours(19, 0, 0, 0); if (d < new Date()) d.setDate(d.getDate() + 1); } else if (q === "tomorrow") { d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); } else d.setTime(Date.now() + +q * 60e3); setAt(d); $$("#rmq button").forEach(x => x.classList.toggle("on", x === b)); });
  $("#rmf").onsubmit = async e => { e.preventDefault(); const at = new Date(dt.value).getTime() / 1000; if (await go(() => api("/api/reminders", "POST", { member: who, text: $("#rmt").value, at }), "Reminder set ⏰")) subReminders(); };
  $$("[data-delrm]").forEach(b => b.onclick = async () => { await go(() => api(`/api/reminders/${b.dataset.delrm}`, "DELETE")); subReminders(); });
}
async function subLists() {
  const d = await api("/api/list").catch(() => ({ items: [] })), items = d.items || [];
  if (!$("#sub")) return;
  $("#sub").innerHTML = `<div class="card"><div class="row between" style="margin-bottom:14px"><div><h2>Shopping list</h2><div class="muted small">Everyone can add. Tick it when it's in the bag.</div></div>${items.some(i => i.done) ? '<button class="btn sm" id="lclr">Clear ticked</button>' : ""}</div>
    <form class="row" id="lf"><input class="field" id="lt" maxlength="120" placeholder="Milk, bread, batteries…" autocomplete="off"><button class="btn primary">Add</button></form>
    <div class="list" style="margin-top:16px">${items.map(i => { const by = byId(i.by), got = byId(i.done_by); return `<div class="item ${i.done ? "done" : ""}"><button class="check ${i.done ? "on" : ""}" data-tick="${i.id}" data-done="${i.done ? 1 : 0}" aria-label="Tick">✓</button><div class="grow"><div class="t1">${esc(i.text)}</div><div class="t2">${by ? "Added by " + esc(first(by.name)) : ""}${i.done && got ? " · got by " + esc(first(got.name)) : ""}</div></div><button class="btn sm" data-deli="${i.id}" aria-label="Remove">✕</button></div>`; }).join("") || `<div class="empty small">The list is empty. Add what the house needs.</div>`}</div></div>`;
  $("#lf").onsubmit = async e => { e.preventDefault(); const t = $("#lt").value.trim(); if (!t) return; if (await go(() => api("/api/list", "POST", { text: t }))) subLists(); };
  $$("[data-tick]").forEach(b => b.onclick = async () => { await go(() => api(`/api/list/${b.dataset.tick}`, "POST", { done: b.dataset.done !== "1" })); subLists(); });
  $$("[data-deli]").forEach(b => b.onclick = async () => { await go(() => api(`/api/list/${b.dataset.deli}`, "DELETE")); subLists(); });
  const c = $("#lclr"); if (c) c.onclick = async () => { await go(() => api("/api/list/clear", "POST"), "Cleared"); subLists(); };
  $("#lt").focus();
}
function dateSheet(title, ph, save, after, dayOnly) {
  const d = new Date(Date.now() + 864e5); const iso = d.toISOString().slice(0, 10);
  sheet(`<h2>${title}</h2><label class="lbl">What</label><input class="field" id="dt" maxlength="60" placeholder="${ph}"><label class="lbl">Emoji</label><div class="row wrap" id="de">${["📅", "🎂", "⚽", "✈️", "🍽️", "🎉", "🏥", "🎓"].map((x, i) => `<button class="chip ${i ? "" : "on"}" data-e="${x}">${x}</button>`).join("")}</div>
    <label class="lbl">When</label><div class="row"><input class="field" type="date" id="dd" value="${iso}">${dayOnly ? "" : '<input class="field" type="time" id="dh" value="18:00">'}</div>
    <div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="dok">Save</button></div>`, (sc, close) => {
    let em = "📅"; $$("#de button", sc).forEach(b => b.onclick = () => { em = b.dataset.e; $$("#de button", sc).forEach(x => x.classList.toggle("on", x === b)); });
    $("#dok", sc).onclick = async () => { const ts = new Date(`${$("#dd", sc).value}T${dayOnly ? "09:00" : $("#dh", sc).value}`).getTime() / 1000; if (await go(() => save($("#dt", sc).value, ts, em), "Saved")) { close(); after(); } };
  });
}
async function subAlbum() {
  const d = await api("/api/album").catch(() => ({ photos: [] }));
  $("#sub").innerHTML = `<div class="sec-h"><h2>Family album</h2><label class="btn sm" style="cursor:pointer">${I.plus} Add photos<input type="file" accept="image/*" multiple id="alf" hidden></label></div>
    ${(d.photos || []).length ? `<div class="album">${d.photos.map(p => `<button data-full="${esc(p.url)}"><img data-src="${esc(p.url)}" alt=""></button>`).join("")}</div>` : `<div class="card empty"><div class="big">🖼️</div>Photos sent in the chat land here. Add your favourites too.</div>`}`;
  const ph = d.photos || [];
  if (ph.length) {
    const now = new Date(), otd = ph.filter(x => { const t = new Date(x.at * 1000); return t.getDate() === now.getDate() && (t.getMonth() !== now.getMonth() || t.getFullYear() !== now.getFullYear()); });
    const wk = otd.length ? otd : ph.filter(x => Math.abs(Date.now() / 1000 - x.at - 7 * 86400) < 86400);
    $("#sub").insertAdjacentHTML("afterbegin", `<div class="card dk otd"><div class="grow"><div class="tiny" style="font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:var(--accent)">${otd.length ? "On this day" : wk.length ? "A week ago" : "Your album"}</div>
      <h2 style="margin-top:4px">${otd.length ? `${otd.length} photo${otd.length === 1 ? "" : "s"} from this day` : wk.length ? "Remember this week?" : `${ph.length} family photo${ph.length === 1 ? "" : "s"}`}</h2>
      <div class="otd-strip">${(wk.length ? wk : ph).slice(0, 6).map(x => `<img data-src="${esc(x.url)}" alt="">`).join("")}</div></div><button class="btn primary" id="slide">▶ Slideshow</button></div>`);
    $("#slide").onclick = () => slideshow(wk.length ? wk.concat(ph.filter(x => !wk.includes(x))) : ph);
  }
  hydrate($("#sub"));
  $("#alf").onchange = async () => { for (const f of $("#alf").files) { const r = await go(async () => api("/api/images", "POST", { image: await fileToData(f) })); if (r && r.url) await api("/api/album", "POST", { url: r.url }).catch(() => { }); } toast("Added to the album"); subAlbum(); };
  $$("[data-full]").forEach(b => b.onclick = () => sheet(`<img id="fullimg" style="width:100%;border-radius:16px" alt=""><div class="acts"><button class="btn" data-close>Close</button></div>`, sc => authImg(b.dataset.full, $("#fullimg", sc))));
}
async function subRoutines() {
  const d = await api("/api/routines").catch(() => ({ routines: [] }));
  $("#sub").innerHTML = `<div class="card dk report-hero" style="margin-bottom:18px"><div class="row"><div style="font-size:34px">⚙️</div><div class="grow"><h2>Smart routines</h2><div class="muted small">If this happens, Opal does that. Like "when Lina gets to school, pause games".</div></div>${meIs("parent") ? '<button class="btn opal" id="addro">+ New routine</button>' : ""}</div></div>
    <div class="list">${(d.routines || []).map(r => `<div class="card routine"><div class="grow"><h3>${esc(r.name)}</h3><div class="flow" style="margin-top:8px"><span>${trigText(r.trigger)}</span><em>→</em><span>${actText(r.action)}</span></div><div class="tiny faint" style="margin-top:8px">${r.runs ? `Ran ${r.runs} time${r.runs === 1 ? "" : "s"} · last ${ago(r.last_run)}` : "Hasn't run yet"}</div></div>${meIs("parent") ? `<button class="toggle ${r.enabled ? "on" : ""}" data-tog="${r.id}" aria-label="On or off"></button><button class="btn sm" data-delro="${r.id}">✕</button>` : ""}</div>`).join("") || `<div class="card empty">${meIs("parent") ? "No routines yet. Make your first one: it runs by itself." : "Your parents haven't set any routines."}</div>`}</div>
    ${meIs("parent") ? `<div class="sec-h"><h2>Ideas</h2></div><div class="row wrap">${[["🏫", "School → pause games"], ["🌙", "Bedtime → lock devices"], ["🏠", "Home → tell me"], ["⏱️", "Limit reached → lock"]].map(([e, t], i) => `<button class="chip" data-idea="${i}">${e} ${t}</button>`).join("")}</div>` : ""}`;
  const b = $("#addro"); if (b) b.onclick = () => routineSheet();
  $$("[data-idea]").forEach(x => x.onclick = () => routineSheet(+x.dataset.idea));
  $$("[data-tog]").forEach(x => x.onclick = async () => { const on = !x.classList.contains("on"); x.classList.toggle("on", on); await go(() => api(`/api/routines/${x.dataset.tog}`, "POST", { enabled: on })); });
  $$("[data-delro]").forEach(x => x.onclick = async () => { if (await ask("Delete this routine?", "It stops running.", "Delete")) { await go(() => api(`/api/routines/${x.dataset.delro}`, "DELETE")); subRoutines(); } });
}
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
function trigText(t) {
  const m = t.member ? byId(t.member) : null, p = S.places.find(x => x.id === t.place);
  if (t.kind === "arrive") return `${m ? esc(m.emoji) + " " + esc(first(m.name)) : "Anyone"} arrives at ${p ? esc(p.emoji + " " + p.name) : "a place"}`;
  if (t.kind === "leave") return `${m ? esc(m.emoji) + " " + esc(first(m.name)) : "Anyone"} leaves ${p ? esc(p.emoji + " " + p.name) : "a place"}`;
  if (t.kind === "limit") return `${m ? esc(first(m.name)) : "A child"} hits the daily limit`;
  return `🕒 ${esc(t.at)} · ${(t.days || []).length === 7 ? "every day" : (t.days || []).map(d => DAYS[d]).join(" ")}`;
}
function actText(a) {
  const m = a.member ? byId(a.member) : a.to ? byId(a.to) : null;
  return { pause_games: `⏸ Pause ${m ? esc(first(m.name)) + "'s" : ""} games ${a.minutes} min`, lock: `🔒 Lock ${m ? esc(first(m.name)) + "'s" : ""} devices ${a.minutes} min`, notify: `🔔 Tell ${m ? esc(first(m.name)) : ""}: "${esc(a.text)}"`, message: `💬 Post: "${esc(a.text)}"` }[a.kind] || "";
}
function routineSheet(idea) {
  const kids = S.members.filter(m => m.role === "child"), places = S.places.filter(p => !p.pending);
  const T = { kind: ["arrive", "time", "arrive", "limit"][idea] || "arrive", member: kids[0] ? kids[0].id : 0, place: (places.find(p => /school/i.test(p.name)) || places[0] || {}).id, at: idea === 1 ? "21:30" : "18:00", days: idea === 1 ? [6, 0, 1, 2, 3] : [0, 1, 2, 3, 4, 5, 6] };
  if (idea === 2) { T.place = (places.find(p => /home/i.test(p.name)) || places[0] || {}).id; T.member = 0; }
  const A = { kind: ["pause_games", "lock", "notify", "lock"][idea] || "pause_games", member: kids[0] ? kids[0].id : 0, minutes: idea === 1 ? 600 > 240 ? 240 : 60 : 60, to: S.me.id, text: idea === 2 ? "Someone just got home 🏠" : "Time to take a break" };
  const draw = sc => {
    const s = $("#rbody", sc);
    s.innerHTML = `<label class="lbl">When</label><div class="seg" id="tk">${[["arrive", "Arrives"], ["leave", "Leaves"], ["time", "At a time"], ["limit", "Limit hit"]].map(([k, t]) => `<button data-k="${k}" class="${T.kind === k ? "on" : ""}">${t}</button>`).join("")}</div>
      ${T.kind !== "time" ? `<label class="lbl">Who</label><div class="row wrap" id="tm">${T.kind !== "limit" ? `<button class="chip ${T.member === 0 ? "on" : ""}" data-m="0">Anyone</button>` : ""}${(T.kind === "limit" ? kids : S.members).map(m => `<button class="chip ${T.member === m.id ? "on" : ""}" data-m="${m.id}">${esc(m.emoji)} ${esc(first(m.name))}</button>`).join("")}</div>` : ""}
      ${T.kind === "arrive" || T.kind === "leave" ? `<label class="lbl">Place</label><div class="row wrap" id="tp">${places.map(p => `<button class="chip ${T.place === p.id ? "on" : ""}" data-p="${p.id}">${esc(p.emoji)} ${esc(p.name)}</button>`).join("") || '<span class="muted small">Add a place on the Map first.</span>'}</div>` : ""}
      ${T.kind === "time" ? `<label class="lbl">Time</label><input class="field" type="time" id="tat" value="${T.at}"><label class="lbl">Days</label><div class="row wrap" id="td">${DAYS.map((d, i) => `<button class="chip ${T.days.includes(i) ? "on" : ""}" data-d="${i}">${d}</button>`).join("")}</div>` : ""}
      <label class="lbl">Then</label><div class="seg" id="ak">${[["pause_games", "Pause games"], ["lock", "Lock"], ["notify", "Tell someone"], ["message", "Post"]].map(([k, t]) => `<button data-k="${k}" class="${A.kind === k ? "on" : ""}">${t}</button>`).join("")}</div>
      ${A.kind === "pause_games" || A.kind === "lock" ? `<label class="lbl">Whose devices</label><div class="row wrap" id="am">${kids.map(m => `<button class="chip ${A.member === m.id ? "on" : ""}" data-m="${m.id}">${esc(m.emoji)} ${esc(first(m.name))}</button>`).join("")}</div><label class="lbl">For</label><div class="seg" id="amin">${[30, 60, 120, 240].map(x => `<button data-x="${x}" class="${A.minutes === x ? "on" : ""}">${x < 60 ? x + " min" : x / 60 + " h"}</button>`).join("")}</div>` : ""}
      ${A.kind === "notify" ? `<label class="lbl">Tell</label><div class="row wrap" id="ato">${S.members.map(m => `<button class="chip ${A.to === m.id ? "on" : ""}" data-m="${m.id}">${esc(m.emoji)} ${esc(first(m.name))}</button>`).join("")}</div>` : ""}
      ${A.kind === "notify" || A.kind === "message" ? `<label class="lbl">Saying</label><input class="field" id="atx" maxlength="200" value="${esc(A.text)}">` : ""}
      <div class="well small" style="margin-top:18px"><b>${trigText(T)}</b> <span class="opal-text">→</span> <b>${actText(A)}</b></div>`;
    const pickOne = (sel, attr, set) => $$(sel + " button", s).forEach(b => b.onclick = () => { set(b.dataset[attr]); draw(sc); });
    pickOne("#tk", "k", v => { T.kind = v; if (v === "limit" && !kids.find(k => k.id === T.member)) T.member = kids[0] ? kids[0].id : 0; });
    pickOne("#tm", "m", v => T.member = +v); pickOne("#tp", "p", v => T.place = +v); pickOne("#ak", "k", v => A.kind = v);
    pickOne("#am", "m", v => A.member = +v); pickOne("#amin", "x", v => A.minutes = +v); pickOne("#ato", "m", v => A.to = +v);
    $$("#td button", s).forEach(b => b.onclick = () => { const d = +b.dataset.d; T.days = T.days.includes(d) ? T.days.filter(x => x !== d) : [...T.days, d]; draw(sc); });
    const at = $("#tat", s); if (at) at.onchange = () => { T.at = at.value; draw(sc); };
    const tx = $("#atx", s); if (tx) tx.oninput = () => { A.text = tx.value; };
  };
  sheet(`<h2>New routine</h2><p class="muted small">Opal runs it by itself and always tells the family when it does.</p><div id="rbody"></div><div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="rok">Create</button></div>`, (sc, close) => {
    draw(sc);
    $("#rok", sc).onclick = async () => { if (await go(() => api("/api/routines", "POST", { trigger: T, action: A }), "Routine created")) { close(); subRoutines(); } };
  });
}
async function subReport() {
  const d = await api("/api/report?live=1").catch(() => null);
  if (!d) { $("#sub").innerHTML = `<div class="card empty">The report isn't ready yet.</div>`; return; }
  const kids = Object.entries(d.screen || {});
  $("#sub").innerHTML = `<div class="card dk report-hero"><div class="muted small" style="font-weight:700;letter-spacing:.06em;text-transform:uppercase">This week · from ${new Date(d.week).toLocaleDateString([], { day: "numeric", month: "long" })}</div><h1 style="margin:6px 0 14px">Your family's week</h1>
      <div class="grid" style="gap:10px">${(d.highlights || []).map(h => `<div class="hl">${esc(h)}</div>`).join("")}</div><div class="small muted" style="margin-top:14px">A full report arrives every Sunday evening.</div></div>
    <div class="sec-h"><h2>Screen time</h2></div>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">${kids.map(([id, s]) => s.hidden ? `<div class="card"><h3>${esc(s.name)}</h3><p class="muted small">Sharing is off.</p></div>` : (() => { const top = Math.max(1, ...s.days); return `<div class="card"><div class="row between"><h3>${esc(s.emoji || "")} ${esc(s.name)}</h3><span class="pts">${mins(s.total)}</span></div><div class="bars">${s.days.map((v, i) => `<div><i style="height:${Math.max(3, v / top * 100)}%"></i><span>${"SMTWTFS"[i]}</span></div>`).join("")}</div><div class="row wrap small" style="margin-top:10px">${(s.top || []).map(([n, v]) => `<span class="chip">${esc(n)} · ${mins(v)}</span>`).join("")}</div></div>`; })()).join("") || `<div class="card empty small">No children yet.</div>`}</div>
    <div class="sec-h"><h2>Jobs done</h2></div><div class="row wrap">${Object.entries(d.jobs || {}).map(([id, n]) => `<div class="card row" style="padding:14px 18px">${esc(byId(+id)?.emoji || "🧒")}<b>${esc(d.names[id] || "")}</b><span class="pts">${n} job${n === 1 ? "" : "s"}</span></div>`).join("") || '<span class="muted">No jobs approved yet this week.</span>'}</div>
    <div class="sec-h"><h2>Places</h2></div><div class="row wrap">${Object.entries(d.places || {}).map(([p, n]) => `<span class="chip">📍 ${esc(p)} · ${n}×</span>`).join("") || '<span class="muted">No arrivals yet this week.</span>'}</div>`;
}
async function subMoods() {
  const k = await api("/api/kudos").catch(() => ({ recent: [] }));
  const faces = ["😣", "😕", "😐", "🙂", "😄"];
  $("#sub").innerHTML = `<div class="card"><h2>How are you today?</h2><p class="muted small">Only you and your parents see it.</p><div class="row" style="justify-content:space-between;margin-top:16px;max-width:420px">${faces.map((f, i) => `<button class="av" style="font-size:30px" data-mood="${i + 1}">${f}</button>`).join("")}</div></div>
    <div class="sec-h"><h2>Thank-yous</h2><button id="kud">+ Say thanks</button></div>
    <div class="list">${(k.recent || []).map(x => `<div class="item"><div class="t-ic">${esc(x.emoji || "💜")}</div><div class="grow"><div class="t1">${esc(byId(x.from)?.name || "")} → ${esc(byId(x.to)?.name || "")}</div><div class="t2">${esc(x.reason || "")} · ${ago(x.at)}</div></div></div>`).join("") || `<div class="card empty small">Thank someone for something kind they did.</div>`}</div>`;
  $$("[data-mood]").forEach(b => b.onclick = () => go(() => api("/api/mood", "POST", { mood: +b.dataset.mood }), "Thanks for sharing 💜"));
  $("#kud").onclick = () => sheet(`<h2>Say thanks</h2><div class="row wrap" id="kt">${S.members.filter(m => m.id !== S.me.id).map((m, i) => `<button class="chip ${i ? "" : "on"}" data-m="${m.id}">${esc(m.emoji)} ${esc(first(m.name))}</button>`).join("")}</div><label class="lbl">For</label><input class="field" id="kr" maxlength="80" placeholder="Helping with dinner"><div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="kok">Send 💜</button></div>`, (sc, close) => {
    let to = (S.members.find(m => m.id !== S.me.id) || {}).id;
    $$("#kt button", sc).forEach(b => b.onclick = () => { to = +b.dataset.m; $$("#kt button", sc).forEach(x => x.classList.toggle("on", x === b)); });
    $("#kok", sc).onclick = async () => { if (await go(() => api("/api/kudos", "POST", { to, emoji: "💜", reason: $("#kr", sc).value }), "Sent")) { close(); subMoods(); } };
  });
}

/* ---------------------------------------------------------------- the assistant */
function viewAI() {
  const someone = first((S.members.find(m => m.id !== S.me.id) || S.me).name);
  const sugg = [`Where is ${someone}?`, "What did I miss in the chat?", "What's coming up this week?", meIs("parent") ? "Remind everyone about dinner at 7" : "Remind me to practise at 5", meIs("parent") ? "How much screen time did the kids have today?" : "How many points do I have?"];
  $("#main").innerHTML = `<div class="view">${header("Ask Opal", "Your family's assistant")}<div class="ai"><div class="ai-log" id="ailog">${S.ai.length ? "" : `<div class="ai-orb">${I.orb}</div><h2 style="text-align:center">How can I help?</h2><p class="muted" style="text-align:center;margin:6px 0 18px">I know where everyone is, what's planned and what's been said. I can set reminders, jobs and plans for you.</p><div class="ai-sugg">${sugg.map(s => `<button class="chip" data-q="${esc(s)}">${esc(s)}</button>`).join("")}</div>`}</div>
    <form class="composer" id="aiq"><input class="field" id="aitext" placeholder="Ask anything about your family" autocomplete="off" maxlength="500"><button class="icon-btn" style="color:var(--accent)">${I.send}</button></form></div></div>`;
  wireHeader();
  const log = $("#ailog");
  const paint = () => { if (!S.ai.length) return; log.innerHTML = S.ai.map(x => x.q ? `<div class="ai-q">${esc(x.q)}</div>` : `<div class="card ai-a">${x.wait ? '<div class="typing"><i></i><i></i><i></i></div>' : esc(x.a)}${x.done && x.done.length ? `<div class="done">${x.done.map(d => `<div>${esc(d)}</div>`).join("")}</div>` : ""}</div>`).join(""); log.scrollTop = log.scrollHeight; };
  const askIt = async q => {
    if (!q.trim()) return;
    S.ai.push({ q }); const slot = { wait: true }; S.ai.push(slot); paint();
    try { const r = await api("/api/opal/ask", "POST", { q }); slot.wait = false; slot.a = r.answer; slot.done = r.done; if (r.done && r.done.length) refresh(); }
    catch (e) { slot.wait = false; slot.a = e.message; }
    paint();
  };
  paint();
  $$("[data-q]", log).forEach(b => b.onclick = () => askIt(b.dataset.q));
  $("#aiq").onsubmit = e => { e.preventDefault(); const t = $("#aitext").value; $("#aitext").value = ""; askIt(t); };
}

/* ---------------------------------------------------------------- Settings */
async function viewSettings() {
  const me = S.me, look = store("opal_look") || "opal";
  $("#main").innerHTML = `<div class="view" style="max-width:720px">${header("Settings", "")}
    <div class="card dk row">${avatar(me, "lg")}<div class="grow"><h2>${esc(me.name)}</h2><div class="muted small">${me.role === "parent" ? "Parent" : "Child"} in ${esc(S.fam.name)}</div></div><label class="btn sm" style="cursor:pointer">Photo<input type="file" accept="image/*" id="pfp" hidden></label><button class="btn sm" id="ename">Edit</button></div>
    <div class="sec-h"><h2>Look</h2></div><div class="card"><div class="seg" id="th"><button data-t="opal" class="${look === "opal" ? "on" : ""}">Light</button><button data-t="night" class="${look === "night" ? "on" : ""}">Dark</button><button data-t="auto" class="${look === "auto" ? "on" : ""}">Auto</button></div>
      <label class="lbl">Accent colour</label><div class="row wrap swatches">${Object.entries(ACCENTS).map(([k, [c, n]]) => `<button class="sw ${(store("opal_accent") || "cobalt") === k ? "on" : ""}" data-acc="${k}" style="--c:${c}" title="${n}" aria-label="${n}"></button>`).join("")}<button class="btn sm" data-acc="">Default</button></div>
      <label class="lbl">Layout</label><div class="seg" id="dens"><button data-d="compact" class="${(store("opal_density") || "compact") === "compact" ? "on" : ""}">Compact</button><button data-d="comfy" class="${store("opal_density") === "comfy" ? "on" : ""}">Comfy</button></div></div>
    ${inAndroid ? `<div class="sec-h"><h2>This phone</h2></div><div class="card"><div class="list"><button class="item" id="aperm"><div class="t-ic">📱</div><div class="grow"><div class="t1">Phone permissions</div><div class="t2">Location in the background, notifications, battery, screen time</div></div></button><button class="item" id="ascreen"><div class="t-ic">${I.screen}</div><div class="grow"><div class="t1">Screen time on this phone</div><div class="t2">What counts, what's paused, and today's apps</div></div></button></div></div>` : ""}
    <div class="sec-h"><h2>Location</h2></div><div class="card"><div class="row between"><div><h3>Share my location</h3><div class="muted small">${me.share === "on" ? "Your family can see where you are." : me.share === "paused" ? "Paused for now." : "Off: your family can't see you on the map."}</div></div><button class="toggle ${me.share === "on" ? "on" : ""}" id="shr"></button></div>
      <div class="row wrap" style="margin-top:14px"><button class="chip" data-pause="60">Pause 1 hour</button><button class="chip" data-pause="180">Pause 3 hours</button><button class="chip" id="locnow">📍 Update from this device</button></div></div>
    ${meIs("parent") ? `<div class="sec-h"><h2>Family</h2></div><div class="card"><div class="row between"><div><h3>Invite someone</h3><div class="muted small">They type the code in Opal on their phone or laptop.</div></div><div class="row"><button class="btn sm" data-inv="child">Child</button><button class="btn sm" data-inv="parent">Parent</button></div></div><div id="invout" style="margin-top:12px"></div></div>` : ""}
    <div class="sec-h"><h2>Notifications</h2></div><div class="card row between"><div><h3>Alerts on this device</h3><div class="muted small">SOS, arrivals, messages, routines and reminders, even when Opal is closed.</div></div><button class="btn sm" id="pushb">Turn on</button></div>
    <div class="sec-h"><h2>Sign in on other devices</h2></div><div class="card" id="signin"><div class="muted small">Loading…</div></div>
    <div class="sec-h"><h2>Account</h2></div><div class="card row between"><div><h3>Shared account</h3><div class="muted small">One sign-in you can use in other apps too.</div></div><button class="btn sm" id="legion">Open</button></div>
    <div class="sec-h"><h2>Apps</h2></div><div class="card"><div class="list"><a class="item" href="/download" style="text-decoration:none;color:inherit"><div class="t-ic">🤖</div><div class="grow"><div class="t1">Opal for Android</div><div class="t2">Location, SOS and screen time on the phone</div></div></a><a class="item" href="#" id="dlwin" style="text-decoration:none;color:inherit"><div class="t-ic">💻</div><div class="grow"><div class="t1">Opal tracker for Windows</div><div class="t2">Screen time, locks and paused games on computers</div></div></a></div></div>
    <div class="sec-h"><h2>Privacy</h2></div><div class="card"><div class="list"><button class="item" id="privb">${I.lock}<div class="grow"><div class="t1">How Opal keeps your family's data private</div><div class="t2">No ads, nothing sold, no card details, location kept 7 days</div></div></button></div></div>
    <div class="acts" style="margin-top:26px"><button class="btn danger" id="out">Sign out</button><button class="btn danger" id="leavef">Leave the family and delete my data</button></div><p class="tiny faint" style="text-align:center;margin-top:18px">Opal ${(VERSION / 10).toFixed(1)} · <button class="tiny accent" id="chkup" style="font-weight:800">Check for updates</button></p></div>`;
  wireHeader();
  $$("#th button").forEach(b => b.onclick = () => { store("opal_look", b.dataset.t); applyTheme(); viewSettings(); });
  $$("[data-acc]").forEach(b => b.onclick = () => { store("opal_accent", b.dataset.acc || null); applyLook(); viewSettings(); });
  $$("#dens button").forEach(b => b.onclick = () => { store("opal_density", b.dataset.d); applyLook(); viewSettings(); });
  if (inAndroid) { $("#aperm").onclick = () => window.OpalAndroid.openPhoneSettings(); $("#ascreen").onclick = () => window.OpalAndroid.openScreenTime(); $$('a[href="/download"]').forEach(a => a.remove()); const pb = $("#pushb"); if (pb) { const cd = pb.closest(".card"); if (cd.previousElementSibling) cd.previousElementSibling.remove(); cd.remove(); } }
  $("#shr").onclick = async () => { await go(() => api("/api/sharing", "POST", { state: me.share === "on" ? "off" : "on" })); await refresh(); viewSettings(); };
  $$("[data-pause]").forEach(b => b.onclick = async () => { await go(() => api("/api/sharing", "POST", { state: "paused", minutes: +b.dataset.pause }), "Paused"); await refresh(); viewSettings(); });
  $("#locnow").onclick = async () => { const p = await here().catch(() => null); if (!p) return toast("This device didn't share its location"); await go(() => api("/api/location", "POST", { lat: p.lat, lng: p.lng, acc: p.acc }), "Location updated"); refresh(); };
  $$("[data-inv]").forEach(b => b.onclick = async () => { const r = await go(() => api("/api/invite", "POST", { role: b.dataset.inv })); if (r) $("#invout").innerHTML = `<div class="well" style="text-align:center"><div class="muted small">Invite code for a ${b.dataset.inv}</div><div class="opal-text" style="font-size:30px;font-weight:800;letter-spacing:.2em">${esc(r.code)}</div><div class="tiny muted">or open ${esc(location.origin)}/app?join=${esc(r.code)}</div></div>`; });
  $("#pfp").onchange = async () => { const f = $("#pfp").files[0]; if (!f) return; await go(async () => api("/api/avatar", "POST", { image: await fileToData(f) }), "Photo saved"); await refresh(); viewSettings(); };
  $("#ename").onclick = () => sheet(`<h2>Your name and emoji</h2><label class="lbl">Name</label><input class="field" id="nn" value="${esc(me.name)}" maxlength="30"><label class="lbl">Emoji</label><input class="field" id="ne" value="${esc(me.emoji)}" maxlength="4" style="width:90px;text-align:center"><div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="nok">Save</button></div>`, (sc, close) => { $("#nok", sc).onclick = async () => { if (await go(() => api("/api/me", "PATCH", { name: $("#nn", sc).value, emoji: $("#ne", sc).value }), "Saved")) { close(); await refresh(); viewSettings(); } }; });
  $("#pushb").onclick = () => go(enablePush, "Alerts are on");
  $("#legion").onclick = () => window.HUB && window.HUB.open ? window.HUB.open() : toast("Not available right now");
  paintSignin();
  $("#chkup").onclick = () => checkUpdate(true);
  if ($("#dlwin")) $("#dlwin").onclick = e => { e.preventDefault(); getWinTracker(); };
  $("#privb").onclick = () => show("privacy");
  $("#leavef").onclick = async () => { if (await ask("Leave the family?", "This deletes you, your location history, your profile and your Medical ID from Opal. It can't be undone. If you're the last parent, the whole family is deleted.", "Leave and delete")) { if (await go(() => api("/api/me", "DELETE"), "You've left the family")) signOut(); } };
  $("#out").onclick = async () => { if (await ask("Sign out?", "You can join again with an invite code.", "Sign out")) signOut(); };
}
async function paintSignin() {
  const box = $("#signin"); if (!box) return;
  let st; try { st = await api("/api/signin"); } catch (e) { box.innerHTML = `<div class="muted small">${esc(e.message)}</div>`; return; }
  const day = t => new Date(t * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  box.innerHTML = `<h3>${st.username ? `Username: <span class="opal-text">${esc(st.username)}</span>` : "Use this account on your tablet or laptop"}</h3>
    <div class="muted small" style="margin:6px 0 14px">${st.username ? "On another device open Opal, tap <b>Sign in</b> and use this username and password." : "Make a username and password, then pick <b>Sign in</b> on Opal's start screen on the other device."} Each device stays signed in for ${st.days} days, then asks for the password again.</div>
    <form id="sif" class="row wrap" style="gap:10px"><input class="field" name="username" placeholder="Username" value="${esc(st.username || "")}" autocapitalize="none" autocomplete="username" style="flex:1;min-width:150px;margin:0">
      <input class="field" name="password" type="password" placeholder="${st.username ? "New password" : "Password (8+ characters)"}" autocomplete="new-password" style="flex:1;min-width:150px;margin:0">
      <button class="btn primary sm">${st.username ? "Change" : "Save"}</button></form>
    ${st.devices.length ? `<div class="list" style="margin-top:14px">${st.devices.map(d => `<div class="item"><div class="t-ic">📱</div><div class="grow"><div class="t1">${esc(d.name)}</div><div class="t2">Signed in ${day(d.created)} · until ${day(d.expires)}</div></div><button class="btn sm" data-forget="${d.id}">Sign out</button></div>`).join("")}</div>` : ""}
    ${st.username ? `<div class="acts" style="margin-top:12px"><button class="btn sm danger" id="sioff">Turn off password sign-in</button></div>` : ""}`;
  $("#sif").onsubmit = async e => { e.preventDefault(); const f = new FormData(e.target); const r = await go(() => api("/api/signin/setup", "POST", { username: f.get("username"), password: f.get("password") }), "Saved: sign in with it on your other devices"); if (r) paintSignin(); };
  $$("[data-forget]", box).forEach(b => b.onclick = async () => { await go(() => api("/api/signin/" + b.dataset.forget, "DELETE"), "Signed out"); paintSignin(); });
  const off = $("#sioff"); if (off) off.onclick = async () => { if (await ask("Turn off password sign-in?", "Your other devices that used it will be signed out.", "Turn off")) { await go(() => api("/api/signin", "DELETE"), "Turned off"); paintSignin(); } };
}
async function enablePush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("This browser can't show alerts.");
  if (await Notification.requestPermission() !== "granted") throw new Error("Alerts were blocked in the browser. Allow notifications for this site in the address bar.");
  const brave = navigator.brave && await navigator.brave.isBrave().catch(() => false);
  const reg = await navigator.serviceWorker.ready; let sub = await reg.pushManager.getSubscription();
  if (!sub) { const { key } = await api("/api/push/key"); const raw = atob(key.replace(/-/g, "+").replace(/_/g, "/")); try { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0)) }); } catch (e) { throw new Error(brave ? "In Brave, open brave://settings/privacy and turn on \"Use Google services for push messaging\", then try again." : "This browser couldn't turn on alerts: " + e.message); } }
  await api("/api/push/subscribe", "POST", { subscription: sub.toJSON() });
}

/* ---------------------------------------------------------------- live updates (resting when nobody is looking) */
async function refresh() {
  const d = await api("/api/family");
  S.fam = d.family; S.members = d.members; S.places = d.places || []; S.me = S.members.find(m => m.id === d.me);
  return d;
}
function softShow(v) {
  const m = $("#main"), a = document.activeElement;
  if (m && a && m.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;      // they're typing: don't pull the page away
  if (v === "map" && S.map) S.mapKeep = { c: S.map.getCenter(), z: S.map.getZoom() };
  const y = m ? m.scrollTop : 0;
  show(v);
  const back = () => { const mm = $("#main"); if (mm && S.view === v) { mm.style.scrollBehavior = "auto"; mm.scrollTop = y; mm.style.scrollBehavior = ""; } };
  back(); setTimeout(back, 350); setTimeout(back, 1200);
}
const REDRAW = { walk: ["home", "map"], walk_done: ["home", "map"], challenge: ["family"], location: ["home", "map", "safety"], member: ["home", "kids", "me", "map", "safety", "controls"], place: ["home", "map", "safety"], status: ["home"], chores: ["kids", "me", "controls"], ask: ["kids", "controls"], bounty: ["family"], contract: ["family"], hll: ["family"], queue: ["family"], routine: ["family"], list: ["home", "family"] };
async function loop() {
  while (S.running) {
    if (resting()) { await new Promise(r => setTimeout(r, 15000)); continue; }
    try {
      const d = await api(`/api/events?after=${S.cursor}&wait=25`);
      S.cursor = d.cursor;
      let need = false, views = new Set();
      for (const e of d.events) {
        if (e.type === "message" || e.type === "sos") {
          const p = e.payload || {};
          if (S.view === "chat") loadMsgs();
          if (p.kind === "sos" || e.type === "sos") { S.sosSeen[p.from] = 1; sosOverlay(p); need = true; views.add("home"); }
          else if (p.kind === "pickup") { toast(`🚙 ${p.name || "Someone"} needs a pick-up`); rain("🚙", 8); }
        }
        if (e.type === "wave") { rain(e.payload.emoji || "👋", 30); toast(`${e.payload.emoji || "👋"} ${e.payload.name || "Someone"} sent you this`); }
        if (e.type === "question" && S.view === "home") paintQuestion();
        if ((e.type === "walk" || e.type === "walk_done" || e.type === "expect_ok") && e.payload && e.payload.title) toast(e.payload.title);
        if (e.type === "focus") { S.focus = { until: e.payload.until || 0 }; focusBar(); if (e.payload.by !== S.me.id) toast(e.payload.until ? `${e.payload.name} started family time` : "Family time ended"); }
        if (e.type === "kudos" && e.payload && e.payload.title && !e.payload.member) toast(e.payload.title);
        if (e.type === "opal") toast("✨ " + (e.payload.text || ""));
        if (e.type === "place") toast(`${e.payload.emoji || "📍"} ${e.payload.name} ${e.payload.kind === "arrive" ? "arrived at" : "left"} ${e.payload.place}`);
        for (const v of REDRAW[e.type] || []) views.add(v);
        if (REDRAW[e.type]) need = true;
      }
      if (need) { await refresh(); checkSOS(); if (views.has(S.view) && !document.querySelector(".scrim")) softShow(S.view); }
    } catch (e) { await new Promise(r => setTimeout(r, 8000)); }
  }
}
["pointerdown", "keydown", "wheel", "touchstart"].forEach(ev => addEventListener(ev, () => { const was = Date.now() - S.lastInput > 30 * 60e3; S.lastInput = Date.now(); if (was && S.running) refresh().then(() => softShow(S.view)); }, { passive: true }));
document.addEventListener("visibilitychange", () => { if (document.hidden && S.pendingUpdate) applyUpdate(); if (!document.hidden && S.running) checkUpdate(); if (!document.hidden && S.running) refresh().then(() => { checkSOS(); if (!document.querySelector(".scrim")) softShow(S.view); }).catch(() => { }); });

/* ---------------------------------------------------------------- updates: the installed app updates itself, it is never reinstalled */
const installedApp = () => inAndroid || matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: window-controls-overlay)").matches || navigator.standalone === true;
let updateShown = false;
async function applyUpdate() {
  try { const reg = await navigator.serviceWorker.getRegistration(); if (reg) { await reg.update().catch(() => { }); if (reg.waiting) reg.waiting.postMessage({ type: "update-now" }); } } catch (e) { }
  try { for (const k of await caches.keys()) if (k.startsWith("opal-v")) await caches.delete(k); } catch (e) { }
  store("opal_updating", "1"); setTimeout(() => location.reload(), 350);
}
async function checkUpdate(manual) {
  const v = await fetch("/api/opal/version", { cache: "no-store" }).then(r => r.json()).catch(() => null);
  if (!v) { if (manual) toast("Couldn't check for updates right now"); return null; }
  if (v.version <= VERSION) { if (manual) toast(`You have the newest Opal (${v.name}) ✓`); return v; }
  if (!installedApp() && !manual) { if (document.hidden) applyUpdate(); else S.pendingUpdate = true; return v; }      // in a browser tab: quietly take the new version next time the tab is in the background
  if (updateShown) return v; updateShown = true;
  const bar = document.createElement("div"); bar.className = "updbar dk";
  bar.innerHTML = `<div class="gem">${I.orb}</div><div class="grow"><b>Opal ${esc(v.name)} is ready</b><div class="small muted">${esc((v.notes[0] && v.notes[0].items.map(i => i[1]).join(" · ")) || "New features and fixes")}</div></div><button class="btn primary sm" id="updgo">Update</button><button class="icon-btn" id="updx" aria-label="Later" style="width:34px;height:34px">✕</button>`;
  document.body.append(bar);
  $("#updgo", bar).onclick = () => { $("#updgo", bar).textContent = "Updating…"; applyUpdate(); };
  $("#updx", bar).onclick = () => bar.remove();
  return v;
}
async function whatsNew() {                                        // once, right after an update (never on a first install: that already has everything)
  const seen = +store("opal_seen") || (store("opal_view") ? 72 : 0); store("opal_seen", String(VERSION));      // used Opal before this check existed: that was 7.2
  const updating = store("opal_updating"); store("opal_updating", null);
  if (!seen || seen >= VERSION) { if (updating) toast("Opal is up to date ✓"); return; }
  const v = await fetch("/api/opal/version").then(r => r.json()).catch(() => null); if (!v) return;
  const fresh = v.notes.filter(n => n.version > seen && n.version <= VERSION);
  if (!fresh.length) return;
  sheet(`<div class="row" style="gap:14px"><div class="gem-lg" style="width:54px;height:54px;border-radius:18px">${I.orb}</div><div><div class="tiny muted" style="font-weight:800;letter-spacing:.1em;text-transform:uppercase">Updated</div><h2>What's new in Opal ${esc(fresh[0].name)}</h2></div></div>
    <ol class="priv" style="margin-top:16px">${fresh.flatMap(n => n.items).map(([e, t, d]) => `<li><b>${esc(t)}</b><p>${esc(d)}</p></li>`).join("")}</ol>
    <div class="acts"><button class="btn primary" data-close>Let's go</button></div>`);
}
/* ================================================================ Opal 8 */
/* back button on Android (and Esc everywhere): close what's open, then go home */
window.opalBack = () => {
  const x = $(".slides") || $(".pal") || $$(".scrim").pop() || $(".sosx");
  if (x) { x.remove(); return true; }
  if ($("#main") && S.view !== "home") { show("home"); return true; }
  return false;
};
addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); if ($("#main")) palette(); }
  else if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || "") && $("#main") && !$(".pal") && !$(".scrim")) { e.preventDefault(); palette(); }
  else if (e.key === "Escape" && ($(".pal") || $(".slides"))) { ($(".pal") || $(".slides")).remove(); }
});

/* ---- search everything */
function palette() {
  if ($(".pal")) return;
  const views = [["🏠", "Home", () => show("home")], ["📍", "Map", () => show("map")], ["💬", "Chat", () => show("chat")], [meIs("parent") ? "🛡️" : "🙂", meIs("parent") ? "Kids" : "Me", () => show(meIs("parent") ? "kids" : "me")],
    ["✨", "Ask Opal", () => show("ai")], ["⚙️", "Settings", () => show("settings")], ...SUBS.map(([k, t]) => ["·", t, () => show("family", k)])];
  const acts = [["✅", "Check in: I'm OK", checkIn], ["🚶", "Start a safe walk", walkSheet], ["💭", "Set my status", statusSheet], ["🏁", "New family challenge", () => { show("family", "challenges"); setTimeout(() => challengeSheet(), 250); }],
    ["⏸", "Start family time", focusSheet], ...(meIs("child") ? [["⏱", "Ask for more time", () => askTimeSheet()], ["📝", "Study quiz", () => quizSheet()]] : []), ["⏰", "New reminder", () => show("family", "reminders")], ["🖼️", "Play the album slideshow", async () => { const d = await api("/api/album").catch(() => ({ photos: [] })); (d.photos || []).length ? slideshow(d.photos) : toast("No photos yet"); }],
    ["🌙", "Switch light / dark", () => { store("opal_look", document.documentElement.dataset.look === "night" ? "opal" : "night"); applyTheme(); }]];
  const el = document.createElement("div"); el.className = "pal scrim";
  el.innerHTML = `<div class="card pal-box"><div class="pal-in">${I.search}<input id="palq" placeholder="Search people, places, pages, actions…" autocomplete="off"><kbd>Esc</kbd></div><div class="pal-list" id="pall"></div></div>`;
  document.body.append(el);
  const q = $("#palq", el), list = $("#pall", el); let sel = 0, rows = [];
  const close = () => el.remove();
  el.addEventListener("click", e => { if (e.target === el) close(); });
  const paint = () => {
    const t = q.value.trim().toLowerCase(), hit = s => !t || s.toLowerCase().includes(t);
    rows = [
      ...S.members.filter(m => hit(m.name)).map(m => ({ g: "People", ic: m.emoji, t: m.name, d: whereText(m), f: () => personSheet(m) })),
      ...S.places.filter(p => !p.pending && hit(p.name)).map(p => ({ g: "Places", ic: p.emoji, t: p.name, d: S.members.filter(m => placeOf(m) === p).map(m => first(m.name)).join(", ") || "Nobody there now", f: () => { show("map"); setTimeout(() => S.map && S.map.setView([p.lat, p.lng], 16), 250); } })),
      ...views.filter(v => hit(v[1])).map(v => ({ g: "Go to", ic: v[0], t: v[1], d: "", f: v[2] })),
      ...acts.filter(a => hit(a[1])).map(a => ({ g: "Do", ic: a[0], t: a[1], d: "", f: a[2] })),
    ];
    const raw = q.value.trim();
    if (raw) rows.push({ g: "Do", ic: "✨", t: `Ask Opal: "${raw}"`, d: "", f: () => { show("ai"); setTimeout(() => { const a = $("#aitext"); if (a) { a.value = raw; $("#aiq").requestSubmit(); } }, 150); } },
                       { g: "Do", ic: "🛒", t: `Add "${raw}" to the shopping list`, d: "", f: () => go(() => api("/api/list", "POST", { text: raw }), "Added to the list 🛒") });
    sel = Math.max(0, Math.min(sel, rows.length - 1));
    let g0 = "";
    list.innerHTML = rows.map((r, i) => `${r.g !== g0 ? `<div class="pal-g">${(g0 = r.g)}</div>` : ""}<button class="pal-row ${i === sel ? "on" : ""}" data-i="${i}"><span class="pal-ic">${esc(r.ic)}</span><span class="grow"><b>${esc(r.t)}</b>${r.d ? `<small>${esc(r.d)}</small>` : ""}</span></button>`).join("") || `<div class="empty small">Nothing found.</div>`;
    $$("[data-i]", list).forEach(b => b.onclick = () => run(+b.dataset.i));
    const on = $(".pal-row.on", list); if (on) on.scrollIntoView({ block: "nearest" });
  };
  const run = i => { const r = rows[i]; if (!r) return; close(); r.f(); };
  q.oninput = () => { sel = 0; paint(); };
  q.onkeydown = e => { if (e.key === "ArrowDown") { sel = Math.min(rows.length - 1, sel + 1); paint(); e.preventDefault(); } else if (e.key === "ArrowUp") { sel = Math.max(0, sel - 1); paint(); e.preventDefault(); } else if (e.key === "Enter") run(sel); };
  paint(); setTimeout(() => q.focus(), 30);
}

/* ---- safe walk: live until you get there */
function pickRow(sc, sel, cb) { $$(sel + " button", sc).forEach(b => b.onclick = () => { cb(b); $$(sel + " button", sc).forEach(x => x.classList.toggle("on", x === b)); }); }
function walkSheet() {
  const me = S.me;
  if (me.walk) return sheet(`<div class="row"><div class="t-ic" style="font-size:30px">🚶</div><div class="grow"><h2>Walking to ${esc(me.walk.place)}</h2><div class="muted small">Your family can follow you live. Expected by ${clock(me.walk.until)}.</div></div></div>
      <div class="acts"><button class="btn" id="wstop">Stop the walk</button><button class="btn primary" id="wsafe">✅ I'm here safe</button></div>`, (sc, close) => {
    const end = async msg => { if (await go(() => api("/api/walk/stop", "POST"), msg)) { close(); await refresh(); show(S.view); } };
    $("#wstop", sc).onclick = () => end("Walk stopped"); $("#wsafe", sc).onclick = () => end("Your family knows you're safe 💜");
  });
  const places = S.places.filter(p => !p.pending);
  if (!places.length) return toast("Add a place on the map first (like Home)");
  sheet(`<h2>🚶 Safe walk</h2><p class="muted small">Your family follows you on the map until you arrive. If you're late, they're told.</p>
    <label class="lbl">Where to</label><div class="row wrap" id="wp">${places.map((p, i) => `<button class="chip ${i ? "" : "on"}" data-p="${p.id}">${esc(p.emoji)} ${esc(p.name)}</button>`).join("")}</div>
    <label class="lbl">About how long</label><div class="seg" id="wm">${[10, 20, 30, 45, 60].map(m => `<button data-m="${m}" class="${m === 20 ? "on" : ""}">${m} min</button>`).join("")}</div>
    <div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="wgo">Start walking</button></div>`, (sc, close) => {
    let place = places[0].id, minutes = 20;
    pickRow(sc, "#wp", b => place = +b.dataset.p); pickRow(sc, "#wm", b => minutes = +b.dataset.m);
    $("#wgo", sc).onclick = async () => {
      const pos = await here().catch(() => null); if (pos) api("/api/location", "POST", { lat: pos.lat, lng: pos.lng, acc: pos.acc }).catch(() => { });
      if (await go(() => api("/api/walk", "POST", { place, minutes }), "Safe walk started 🚶")) { close(); await refresh(); show(S.view); }
    };
  });
}
function expectSheet(kid) {
  const places = S.places.filter(p => !p.pending);
  if (!places.length) return toast("Add a place on the map first");
  sheet(`<h2>🔔 Tell me when ${esc(first(kid.name))} arrives</h2><p class="muted small">You get an alert when they get there, and another if they're late.</p>
    <label class="lbl">Where</label><div class="row wrap" id="ep">${places.map((p, i) => `<button class="chip ${i ? "" : "on"}" data-p="${p.id}">${esc(p.emoji)} ${esc(p.name)}</button>`).join("")}</div>
    <label class="lbl">Expected within</label><div class="seg" id="em">${[15, 30, 60, 120].map(m => `<button data-m="${m}" class="${m === 30 ? "on" : ""}">${m < 60 ? m + " min" : m / 60 + " h"}</button>`).join("")}</div>
    <div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ego">Tell me</button></div>`, (sc, close) => {
    let place = places[0].id, minutes = 30;
    pickRow(sc, "#ep", b => place = +b.dataset.p); pickRow(sc, "#em", b => minutes = +b.dataset.m);
    $("#ego", sc).onclick = async () => { if (await go(() => api("/api/expect", "POST", { member: kid.id, place, minutes }), `You'll be told when ${first(kid.name)} arrives`)) close(); };
  });
}

/* ---- today's trail on the map */
async function showTrail(m) {
  const d = await go(() => api(`/api/history?member=${m.id}&hours=24`)); if (!d) return;
  const day0 = new Date(); day0.setHours(0, 0, 0, 0);
  const pts = (d.points || []).filter(p => p.at * 1000 >= day0);
  if (pts.length < 2) return toast(`No trail for ${first(m.name)} today yet`);
  show("map");
  setTimeout(() => {
    if (!S.map) return;
    const ll = pts.map(p => [p.lat, p.lng]);
    let km = 0; for (let i = 1; i < pts.length; i++) km += metres(pts[i - 1].lat, pts[i - 1].lng, pts[i].lat, pts[i].lng) / 1000;
    const line = L.polyline(ll, { color: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#6d4fb3", weight: 5, opacity: .85, lineCap: "round" }).addTo(S.map);
    const dot = L.circleMarker(ll[0], { radius: 7, color: "#fff", weight: 3, fillColor: "#2f9a6c", fillOpacity: 1 }).addTo(S.map).bindTooltip(`Start · ${clock(pts[0].at)}`);
    S.map.fitBounds(line.getBounds(), { padding: [50, 50] });
    const bar = document.createElement("div"); bar.className = "trailbar card dk";
    bar.innerHTML = `<span style="font-size:20px">🧵</span><div class="grow"><b>${esc(first(m.name))}'s day</b><div class="tiny muted">${clock(pts[0].at)} – ${clock(pts[pts.length - 1].at)} · about ${km.toFixed(1)} km</div></div><button class="btn sm" id="trx">Hide</button>`;
    $(".mapview").append(bar);
    $("#trx").onclick = () => { if (S.map) { S.map.removeLayer(line); S.map.removeLayer(dot); } bar.remove(); };
  }, 300);
}

/* ---- screen time insights */
async function insightsSheet(k, limit) {
  if (!k) return;
  const d = await go(() => api(`/api/screentime?member=${k.id}&days=14`)); if (!d) return;
  const days = [];
  for (let i = 13; i >= 0; i--) { const key = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10), row = (d.days || []).find(x => x.day === key); days.push({ key, sec: row ? row.total : 0, apps: row ? row.apps : [] }); }
  const thisW = days.slice(7).reduce((s, x) => s + x.sec, 0), lastW = days.slice(0, 7).reduce((s, x) => s + x.sec, 0);
  const change = lastW ? Math.round((thisW - lastW) / lastW * 100) : 0, top = Math.max(1, ...days.map(x => x.sec), limit * 60);
  const apps = {}; days.forEach(x => x.apps.forEach(a => { apps[a.label] = (apps[a.label] || 0) + a.sec; }));
  const topApps = Object.entries(apps).sort((a, b) => b[1] - a[1]).slice(0, 6), appMax = Math.max(1, ...topApps.map(a => a[1]));
  const busiest = days.slice().sort((a, b) => b.sec - a.sec)[0], over = limit ? days.filter(x => x.sec > limit * 60).length : 0;
  sheet(`<div class="row">${avatar(k)}<div class="grow"><h2>${esc(first(k.name))}'s screen time</h2><div class="muted small">The last two weeks</div></div></div>
    <div class="stats3"><div class="well"><b>${mins(thisW / 7)}</b><small>a day this week</small></div><div class="well"><b style="color:${change > 0 ? "var(--bad)" : "var(--good)"}">${lastW ? (change > 0 ? "▲ " : "▼ ") + Math.abs(change) + "%" : "—"}</b><small>vs last week</small></div><div class="well"><b>${limit ? over : "—"}</b><small>days over limit</small></div></div>
    <div class="bars bars14">${days.map((x, i) => `<div title="${x.key}: ${mins(x.sec)}"><i class="${limit && x.sec > limit * 60 ? "over" : ""} ${i < 7 ? "old" : ""}" style="height:${Math.max(3, x.sec / top * 100)}%"></i><span>${new Date(x.key).toLocaleDateString([], { weekday: "narrow" })}</span></div>`).join("")}</div>
    <div class="tiny muted" style="text-align:center;margin-top:4px">Last week faded · this week solid${busiest && busiest.sec ? ` · busiest: ${new Date(busiest.key).toLocaleDateString([], { weekday: "long" })} (${mins(busiest.sec)})` : ""}</div>
    <label class="lbl">Top apps</label>${topApps.length ? `<div class="appbars">${topApps.map(([n, sec]) => `<div><span>${esc(n)}</span><i style="width:${sec / appMax * 100}%"></i><b>${mins(sec)}</b></div>`).join("")}</div>` : `<div class="muted small">Nothing counted yet.</div>`}
    <div class="acts"><button class="btn primary" data-close>Done</button></div>`);
}

/* ---- album slideshow */
function slideshow(photos) {
  if (!photos.length) return;
  let i = 0, timer = 0, playing = true;
  const el = document.createElement("div"); el.className = "slides"; el.tabIndex = -1;
  el.innerHTML = `<img class="s-img a" alt=""><img class="s-img b" alt=""><div class="s-cap"><b id="scap"></b><small id="sby"></small></div>
    <button class="s-x" aria-label="Close">✕</button><button class="s-nav l" aria-label="Previous">‹</button><button class="s-nav r" aria-label="Next">›</button><button class="s-play" id="splay" aria-label="Pause">❚❚</button><div class="s-dots" id="sdots"></div>`;
  document.body.append(el); el.focus();
  const imgs = [$(".s-img.a", el), $(".s-img.b", el)]; let front = 0;
  const showI = async () => {
    const p = photos[i], back = imgs[1 - front];
    await authImg(p.url, back); back.classList.add("on"); imgs[front].classList.remove("on"); front = 1 - front;
    $("#scap", el).textContent = p.caption || ""; $("#sby", el).textContent = `${p.name ? p.name + " · " : ""}${new Date(p.at * 1000).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" })}`;
    $("#sdots", el).innerHTML = photos.length <= 30 ? photos.map((_, j) => `<i class="${j === i ? "on" : ""}"></i>`).join("") : `${i + 1} / ${photos.length}`;
  };
  const next = d => { i = (i + d + photos.length) % photos.length; showI(); };
  const tick = () => { clearInterval(timer); if (playing) timer = setInterval(() => { if (!document.body.contains(el)) return clearInterval(timer); next(1); }, 4200); };
  $(".s-x", el).onclick = () => { clearInterval(timer); el.remove(); };
  $(".s-nav.l", el).onclick = () => { next(-1); tick(); }; $(".s-nav.r", el).onclick = () => { next(1); tick(); };
  $("#splay", el).onclick = () => { playing = !playing; $("#splay", el).textContent = playing ? "❚❚" : "▶"; tick(); };
  el.addEventListener("keydown", e => { if (e.key === "ArrowRight") { next(1); tick(); } if (e.key === "ArrowLeft") { next(-1); tick(); } });
  let sx = 0; el.addEventListener("touchstart", e => { sx = e.touches[0].clientX; }, { passive: true }); el.addEventListener("touchend", e => { const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 50) { next(dx < 0 ? 1 : -1); tick(); } });
  showI(); tick();
}

/* ---- family challenges */
async function subChallenges() {
  const d = await api("/api/opal/challenges").catch(() => ({ challenges: [] })), list = d.challenges || [];
  if (!$("#sub")) return;
  const card = c => {
    const days = []; const s0 = new Date(c.start + "T12:00:00"); for (let i = 0; i < c.days; i++) days.push(new Date(s0.getTime() + i * 864e5).toISOString().slice(0, 10));
    const mineToday = (c.checks[S.me.id] || []).includes(c.today);
    return `<div class="card chal ${c.done ? "over" : ""}"><div class="row"><div class="chal-ic">${esc(c.emoji)}</div><div class="grow"><h3>${esc(c.title)}</h3><div class="tiny muted">${c.days} days · ${c.done ? "finished" : c.active ? `day ${Math.min(c.days, days.indexOf(c.today) + 1)} of ${c.days}` : "starts " + new Date(c.start + "T12:00:00").toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}${c.points ? ` · ${c.points} pts for kids who finish` : ""}</div></div>
        ${c.active ? `<button class="btn ${mineToday ? "" : "primary"} sm" data-chk="${c.id}">${mineToday ? "✓ Done today" : "Mark today done"}</button>` : ""}${c.created_by === S.me.id || meIs("parent") ? `<button class="icon-btn" style="width:32px;height:32px" data-delch="${c.id}" aria-label="Remove">✕</button>` : ""}</div>
      <div class="chal-rows">${S.members.map(m => { const got = c.checks[m.id] || []; return `<div class="chal-row"><span class="who">${esc(m.emoji)} ${esc(first(m.name))}</span><div class="dots">${days.map(x => `<i class="${got.includes(x) ? "on" : x === c.today ? "now" : x < c.today ? "miss" : ""}"></i>`).join("")}</div><b>${got.length}/${c.days}</b></div>`; }).join("")}</div></div>`;
  };
  const act = list.filter(c => !c.done), old = list.filter(c => c.done);
  $("#sub").innerHTML = `<div class="card dk report-hero" style="margin-bottom:14px"><div class="row"><div style="font-size:28px">🏁</div><div class="grow"><h2>Family challenges</h2><div class="muted small">Daily goals you do together. Tick each day and watch the dots fill up.</div></div><button class="btn primary" id="addch">+ New</button></div></div>
    <div class="list">${act.map(card).join("") || `<div class="card empty small">No challenge running. Start one, or pick an idea below.</div>`}</div>
    <div class="sec-h"><h2>Ideas</h2></div><div class="row wrap" style="gap:8px">${[["📚", "Read 20 minutes", 7], ["🚶", "10,000 steps", 7], ["📵", "No phones at dinner", 14], ["💧", "Drink 6 glasses of water", 7], ["🛏️", "Make your bed", 14], ["🙏", "Say one kind thing", 7]].map(([e, t, n]) => `<button class="chip" data-idea="${e}|${t}|${n}">${e} ${t}</button>`).join("")}</div>
    ${old.length ? `<div class="sec-h"><h2>Finished</h2></div><div class="list">${old.map(card).join("")}</div>` : ""}`;
  $("#addch").onclick = () => challengeSheet();
  $$("[data-idea]").forEach(b => b.onclick = () => { const [e, t, n] = b.dataset.idea.split("|"); challengeSheet({ emoji: e, title: t, days: +n }); });
  $$("[data-chk]").forEach(b => b.onclick = async () => { const r = await go(() => api(`/api/opal/challenges/${b.dataset.chk}/check`, "POST")); if (r && r.checked) { rain("⭐", 14); const c = list.find(x => x.id === +b.dataset.chk); if (c && r.count === c.days) { rain("🏆", 30); toast("You finished the challenge! 🏆"); } } subChallenges(); });
  $$("[data-delch]").forEach(b => b.onclick = async () => { if (await ask("Remove this challenge?", "Everyone's progress on it goes too.", "Remove")) { await go(() => api(`/api/opal/challenges/${b.dataset.delch}`, "DELETE")); subChallenges(); } });
}
function challengeSheet(idea = {}) {
  sheet(`<h2>New family challenge</h2><label class="lbl">What</label><input class="field" id="cht" maxlength="80" placeholder="Read 20 minutes" value="${esc(idea.title || "")}">
    <label class="lbl">Emoji</label><div class="row wrap" id="che">${["🏁", "📚", "🚶", "📵", "💧", "🛏️", "🥦", "🙏", "🎹", "⚽"].map(x => `<button class="chip ${x === (idea.emoji || "🏁") ? "on" : ""}" data-e="${x}">${x}</button>`).join("")}</div>
    <label class="lbl">How many days</label><div class="seg" id="chd">${[3, 7, 14, 30].map(n => `<button data-n="${n}" class="${n === (idea.days || 7) ? "on" : ""}">${n} days</button>`).join("")}</div>
    ${meIs("parent") ? `<label class="lbl">Points for kids who finish</label><div class="seg" id="chp">${[0, 10, 25, 50].map(n => `<button data-n="${n}" class="${n === 10 ? "on" : ""}">${n || "None"}</button>`).join("")}</div>` : ""}
    <div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="chgo">Start it</button></div>`, (sc, close) => {
    let emoji = idea.emoji || "🏁", days = idea.days || 7, points = 10;
    pickRow(sc, "#che", b => emoji = b.dataset.e); pickRow(sc, "#chd", b => days = +b.dataset.n); pickRow(sc, "#chp", b => points = +b.dataset.n);
    $("#chgo", sc).onclick = async () => { if (await go(() => api("/api/opal/challenges", "POST", { title: $("#cht", sc).value, emoji, days, points }), "Challenge started 🏁")) { close(); if (S.view === "family") subChallenges(); } };
  });
}

/* ---- Medical ID */
const MED = [["blood", "Blood type", "O+"], ["allergies", "Allergies", "Peanuts, penicillin…"], ["conditions", "Conditions", "Asthma…"], ["medicines", "Medicines", "Inhaler, twice a day…"], ["doctor", "Doctor", "Dr. Name"], ["doctor_phone", "Doctor's phone", ""], ["contact", "Emergency contact", "Grandma"], ["contact_phone", "Their phone", ""], ["notes", "Anything else", ""]];
async function subMedical() {
  const d = await api("/api/opal/medical").catch(() => ({ people: [] })); S.med = d.people || [];
  if (!$("#sub")) return;
  const can = m => m.id === S.me.id || (meIs("parent") && m.role === "child");
  $("#sub").innerHTML = `<div class="card dk report-hero" style="margin-bottom:14px"><div class="row"><div style="font-size:28px">🩺</div><div class="grow"><h2>Medical ID</h2><div class="muted small">What a helper needs to know in an emergency. Everyone in the family can see it, and it shows up with every SOS.</div></div></div></div>
    <div class="medgrid">${S.members.map(m => { const x = (S.med.find(p => p.member === m.id) || { data: {} }).data, any = MED.some(([k]) => x[k]);
      return `<div class="card med"><div class="row">${avatar(m, "sm")}<div class="grow"><h3>${esc(m.name)}</h3><div class="tiny muted">${any ? "Medical ID" : "Not filled in yet"}</div></div>${x.blood ? `<span class="blood">${esc(x.blood)}</span>` : ""}${can(m) ? `<button class="btn sm" data-med="${m.id}">${any ? "Edit" : "Fill in"}</button>` : ""}</div>
        ${any ? `<div class="medrows">${MED.slice(1).filter(([k]) => x[k]).map(([k, l]) => `<div><span>${l}</span><b>${/phone/.test(k) ? `<a href="tel:${esc(x[k])}">${esc(x[k])}</a>` : esc(x[k])}</b></div>`).join("")}</div>` : ""}</div>`; }).join("")}</div>`;
  hydrate($("#sub"));
  $$("[data-med]").forEach(b => b.onclick = () => {
    const m = byId(+b.dataset.med), x = (S.med.find(p => p.member === m.id) || { data: {} }).data;
    sheet(`<h2>🩺 ${esc(first(m.name))}'s Medical ID</h2><div class="medform">${MED.map(([k, l, ph]) => `<div class="${k === "notes" ? "wide" : ""}"><label class="lbl">${l}</label><input class="field" data-k="${k}" value="${esc(x[k] || "")}" placeholder="${esc(ph)}" ${/phone/.test(k) ? 'type="tel"' : ""}></div>`).join("")}</div>
      <div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="medok">Save</button></div>`, (sc, close) => {
      $("#medok", sc).onclick = async () => { const body = { member: m.id }; $$("[data-k]", sc).forEach(i => body[i.dataset.k] = i.value); if (await go(() => api("/api/opal/medical", "POST", body), "Medical ID saved")) { close(); subMedical(); } };
    });
  });
}

/* ---- kid home: jobs, points, screen time and the challenge at a glance */
async function paintKidHome() {
  const me = S.me;
  const [chores, rewards, rules, ch] = await Promise.all([api("/api/chores").catch(() => ({ chores: [] })), api("/api/rewards").catch(() => ({})), api("/api/rules").catch(() => ({})), api("/api/opal/challenges").catch(() => ({ challenges: [] }))]);
  const el = $("#kidhome"); if (!el) return;
  const pts = (rewards.mine && rewards.mine.balance) || (rewards.balance || {})[me.id] || (chores.points || {})[me.id] || 0;
  const jobs = (chores.chores || []).filter(c => c.status === "open" && (!c.to || c.to === me.id));
  const lim = (rules.limits || {})[me.id] || 0, today = me.screen ? (me.screen.fun ?? me.screen.today) : 0, pct = lim ? Math.min(100, today / (lim * 60) * 100) : 0;
  const c = (ch.challenges || []).find(x => x.active), doneToday = c && (c.checks[me.id] || []).includes(c.today);
  const next = (rewards.rewards || []).filter(r => r.cost > pts).sort((a, b) => a.cost - b.cost)[0];
  el.innerHTML = `<div class="kh"><div class="kh-pts"><b>${pts}</b><small>points</small>${next ? `<div class="kh-next">${next.cost - pts} more for ${esc(next.emoji || "🎁")} ${esc(next.title)}</div>` : ""}</div>
      <div class="kh-ring"><div class="ring sm" style="--p:${pct};--c:${pct >= 100 ? "var(--warn)" : "var(--good)"}"><span>${mins(today)}<small>${lim ? "of " + mins(lim * 60) : "today"}</small></span></div></div>
      <div class="kh-jobs"><b>${jobs.length ? `${jobs.length} job${jobs.length === 1 ? "" : "s"} to do` : "No jobs right now 🎉"}</b>${jobs.slice(0, 3).map(j => `<div class="small">${esc(j.emoji || "🧹")} ${esc(j.title)} <span class="accent">+${j.points}</span></div>`).join("")}<button class="btn sm" id="khme" style="margin-top:8px">Open Me</button></div></div>
    ${c ? `<div class="kh-ch"><span style="font-size:22px">${esc(c.emoji)}</span><div class="grow"><b>${esc(c.title)}</b><div class="tiny muted">${(c.checks[me.id] || []).length} of ${c.days} days</div></div><button class="btn ${doneToday ? "" : "primary"} sm" id="khch">${doneToday ? "✓ Done today" : "Mark today done"}</button></div>` : ""}<div id="khbank"></div>`;
  paintBank($("#khbank"), true);
  $("#khme").onclick = () => show("me");
  const b = $("#khch"); if (b) b.onclick = async () => { const r = await go(() => api(`/api/opal/challenges/${c.id}/check`, "POST")); if (r && r.checked) rain("⭐", 14); paintKidHome(); };
}

/* ---- the SOS screen also shows the Medical ID */
async function sosMedical(el, who) {
  if (!who || !who.id) return;
  const d = await api("/api/opal/medical").catch(() => null); if (!d || !document.body.contains(el)) return;
  const x = ((d.people || []).find(p => p.member === who.id) || { data: {} }).data;
  const bits = [x.blood && "🩸 " + x.blood, x.allergies && "⚠️ " + x.allergies, x.conditions, x.medicines && "💊 " + x.medicines, x.contact_phone && "📞 " + (x.contact || "Contact") + " " + x.contact_phone].filter(Boolean);
  if (bits.length) $(".sosx-where", el).insertAdjacentHTML("afterend", `<div class="sosx-med">${bits.map(b => `<span>${esc(b)}</span>`).join("")}</div>`);
}

/* ================================================================ Opal 8.1: the calendar */
const CATS = { "": ["#8a8378", "Other"], family: ["#8c5a3c", "Family"], school: ["#3d6e8a", "School"], sport: ["#2f7d55", "Sport"], health: ["#b4473e", "Health"], work: ["#9a6a1f", "Work"], fun: ["#a24d6b", "Fun"], chores: ["#6d675d", "Chores"], travel: ["#2c7a74", "Travel"] };
const PCOL = ["#2f7d55", "#b4673e", "#3d6e8a", "#a24d6b", "#9a6a1f", "#2c7a74", "#7a6a55", "#5f6f3c"];
const pcol = id => { const i = S.members.findIndex(m => m.id === id); return PCOL[(i < 0 ? 0 : i) % PCOL.length]; };
const CAL = { view: store("opal_calv") || "month", at: new Date(), who: [], q: "", sel: null, items: [] };
const sod = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addD = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const dkey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hm = ts => new Date(ts * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const narrow = () => innerWidth < 720;
const REPEAT_TXT = { "": "Doesn't repeat", daily: "Every day", weekdays: "Every weekday", weekly: "Every week", biweekly: "Every two weeks", monthly: "Every month", yearly: "Every year" };

function calRange() {
  const a = sod(CAL.at);
  if (CAL.view === "month") { const f = new Date(a.getFullYear(), a.getMonth(), 1), s = addD(f, -((f.getDay() + 6) % 7)); return [s, addD(s, 42)]; }
  if (CAL.view === "week") { const s = addD(a, -((a.getDay() + 6) % 7)); return [s, addD(s, 7)]; }
  if (CAL.view === "day") return [a, addD(a, 1)];
  return [a, addD(a, 45)];
}
async function calItems(a, b) {
  const tz = new Date().getTimezoneOffset();
  const [ev, cd, rm] = await Promise.all([api(`/api/opal/calendar?from=${a / 1000}&to=${b / 1000}&tz=${tz}`), api("/api/countdowns").catch(() => ({ countdowns: [] })), api("/api/reminders").catch(() => ({ reminders: [] }))]);
  if (!S.wx) S.wx = await api("/api/weather").catch(() => null);
  const items = (ev.events || []).map(e => ({ ...e, kind: "plan" }));
  for (const c of cd.countdowns || []) if (c.at * 1000 >= a && c.at * 1000 < b) items.push({ kind: "countdown", id: "c" + c.id, cid: c.id, title: c.title, start: sod(new Date(c.at * 1000)) / 1000, all_day: true, who: [], category: "fun" });
  for (const m of S.members) {
    if (!m.birthday) continue;
    const [mo, d] = m.birthday.split("-").slice(-2).map(Number);
    for (let y = new Date(a).getFullYear(); y <= new Date(b).getFullYear(); y++) {
      let t = new Date(y, mo - 1, d); if (t.getMonth() !== mo - 1) t = new Date(y, 1, 28);                      // 29 February in a year without one
      if (t < a || t >= b) continue;
      let turns = "";
      if (m.age != null) { const now = new Date(), had = now >= new Date(now.getFullYear(), mo - 1, d); const born = now.getFullYear() - m.age - (had ? 0 : 1); turns = ` (${y - born})`; }
      items.push({ kind: "birthday", id: `b${m.id}-${y}`, title: `${first(m.name)}'s birthday${turns}`, start: t / 1000, all_day: true, who: [m.id], category: "family" });
    }
  }
  for (const r of rm.reminders || []) if (r.at * 1000 >= a && r.at * 1000 < b) items.push({ kind: "reminder", id: "r" + r.id, title: r.text, start: r.at, who: [r.member], category: "chores" });
  items.sort((x, y) => (x.all_day === y.all_day ? x.start - y.start : x.all_day ? -1 : 1));
  return items;
}
const visible = it => (!CAL.who.length || !it.who || !it.who.length || it.who.some(w => CAL.who.includes(w))) && (!CAL.q || `${it.title} ${it.location || ""} ${it.note || ""}`.toLowerCase().includes(CAL.q.toLowerCase()));
const onDay = (it, d) => { const s = sod(d) / 1000, e = s + 86400, end = it.end && it.end > it.start ? it.end : it.start + (it.all_day ? 1 : 0); return it.start < e && (end > s || it.start >= s); };
const colorOf = it => (it.who && it.who.length === 1 && it.kind === "plan") ? pcol(it.who[0]) : CATS[it.category || ""][0];
function timeTxt(it) {
  if (it.all_day) return it.end && sod(new Date(it.end * 1000)) > sod(new Date(it.start * 1000)) ? `All day, until ${new Date(it.end * 1000).toLocaleDateString([], { day: "numeric", month: "short" })}` : "All day";
  return it.end ? `${hm(it.start)} – ${hm(it.end)}` : hm(it.start);
}

async function subCalendar() {
  const box = $("#sub"); if (!box) return;
  const [a, b] = calRange();
  const title = CAL.view === "month" ? CAL.at.toLocaleDateString([], { month: "long", year: "numeric" })
    : CAL.view === "week" ? `${a.toLocaleDateString([], { day: "numeric", month: "short" })} – ${addD(b, -1).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}`
    : CAL.view === "day" ? CAL.at.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" }) : `From ${a.toLocaleDateString([], { day: "numeric", month: "long" })}`;
  box.innerHTML = `<div class="cal">
    <div class="cal-bar"><div class="row" style="gap:6px"><button class="icon-btn" id="cprev" aria-label="Back">${I.back}</button><button class="btn sm" id="ctoday">Today</button><button class="icon-btn" id="cnext" aria-label="Forward"><span style="transform:scaleX(-1);display:grid">${I.back}</span></button></div>
      <h2 class="cal-title">${esc(title)}</h2>
      <div class="seg cal-views">${[["month", "Month"], ["week", "Week"], ["day", "Day"], ["agenda", "List"]].map(([k, t]) => `<button data-cv="${k}" class="${CAL.view === k ? "on" : ""}">${t}</button>`).join("")}</div>
      <div class="row" style="gap:6px"><button class="btn primary sm" id="cadd">${I.plus} Plan</button><button class="icon-btn" id="cmore" aria-label="More">${I.more}</button></div></div>
    <div class="cal-filter"><button class="pchip ${CAL.who.length ? "" : "on"}" data-cw="0">Everyone</button>${S.members.map(m => `<button class="pchip ${CAL.who.includes(m.id) ? "on" : ""}" data-cw="${m.id}"><i style="background:${pcol(m.id)}"></i>${esc(first(m.name))}</button>`).join("")}
      ${CAL.view === "agenda" ? `<input class="field cal-q" id="cq" placeholder="Search plans" value="${esc(CAL.q)}">` : ""}</div>
    <div id="cbody"><div class="card"><div class="skel-line"></div><div class="skel-line" style="width:70%"></div><div class="skel-line" style="width:50%"></div></div></div>
    <div id="cside"></div></div>`;
  const nav = d => { const x = new Date(CAL.at); if (CAL.view === "month") { x.setDate(1); x.setMonth(x.getMonth() + d); } else x.setDate(x.getDate() + d * (CAL.view === "week" ? 7 : CAL.view === "day" ? 1 : 30)); CAL.at = x; subCalendar(); };
  $("#cprev").onclick = () => nav(-1); $("#cnext").onclick = () => nav(1); $("#ctoday").onclick = () => { CAL.at = new Date(); CAL.sel = null; subCalendar(); };
  $$("[data-cv]").forEach(x => x.onclick = () => { CAL.view = x.dataset.cv; store("opal_calv", CAL.view); subCalendar(); });
  $$("[data-cw]").forEach(x => x.onclick = () => { const id = +x.dataset.cw; CAL.who = !id ? [] : CAL.who.includes(id) ? CAL.who.filter(w => w !== id) : [...CAL.who, id]; subCalendar(); });
  $("#cadd").onclick = () => planSheet(null, CAL.view === "day" || CAL.sel ? (CAL.sel || CAL.at) : null);
  $("#cmore").onclick = calMenu;
  const q = $("#cq"); if (q) q.oninput = () => { CAL.q = q.value; paintCal(); };
  try { CAL.items = await calItems(a, b); } catch (e) { $("#cbody").innerHTML = `<div class="card empty small">${esc(e.message)}</div>`; return; }
  if (!$("#cbody")) return;
  paintCal();
}
function wxFor(d) { const w = S.wx && (S.wx.days || []).find(x => x.day === dkey(d)); return w ? `<span class="wx" title="${esc(w.words)}">${esc(w.icon)} ${w.max}°</span>` : ""; }
function paintCal() {
  const body = $("#cbody"); if (!body) return;
  const items = CAL.items.filter(visible), [a, b] = calRange(), today = sod(new Date());
  if (CAL.view === "month") {
    const cur = CAL.at.getMonth(); let cells = "";
    for (let i = 0; i < 42; i++) {
      const d = addD(a, i), its = items.filter(it => onDay(it, d)), sel = CAL.sel && dkey(CAL.sel) === dkey(d);
      cells += `<button class="mc ${d.getMonth() !== cur ? "out" : ""} ${+d === +today ? "today" : ""} ${sel ? "sel" : ""}" data-day="${dkey(d)}"><div class="mc-h"><b>${d.getDate()}</b>${wxFor(d)}</div>
        <div class="mc-ev">${its.slice(0, 3).map(it => `<span class="pill ${it.all_day ? "allday" : ""}" style="--c:${colorOf(it)}">${it.all_day ? "" : `<em>${hm(it.start).replace(/:00/, "")}</em>`}${esc(it.title)}</span>`).join("")}${its.length > 3 ? `<span class="more">+${its.length - 3} more</span>` : ""}</div>
        <div class="mc-dots">${its.slice(0, 4).map(it => `<i style="background:${colorOf(it)}"></i>`).join("")}</div></button>`;
    }
    body.innerHTML = `<div class="card month2"><div class="mgrid2 mhead2">${DAYS.map(x => `<div>${narrow() ? x[0] : x}</div>`).join("")}</div><div class="mgrid2">${cells}</div></div>`;
    $$("[data-day]", body).forEach(x => x.onclick = () => { CAL.sel = new Date(x.dataset.day + "T12:00:00"); $$("[data-day]", body).forEach(y => y.classList.toggle("sel", y === x)); dayList(CAL.sel); });
    dayList(CAL.sel && CAL.sel >= a && CAL.sel < b ? CAL.sel : (today >= a && today < b ? today : addD(a, 7)));
  } else if (CAL.view === "agenda" || (CAL.view === "week" && narrow())) {
    let html = "", n = CAL.view === "week" ? 7 : 45;
    for (let i = 0; i < n; i++) {
      const d = addD(a, i), its = items.filter(it => onDay(it, d));
      if (!its.length && CAL.view === "agenda") continue;
      html += `<div class="ag-day ${+d === +today ? "today" : ""}"><div class="ag-h"><b>${+d === +today ? "Today" : +d === +addD(today, 1) ? "Tomorrow" : d.toLocaleDateString([], { weekday: "long" })}</b><span>${d.toLocaleDateString([], { day: "numeric", month: "long" })}</span>${wxFor(d)}</div>
        ${its.length ? its.map(evRow).join("") : `<div class="ag-empty">Nothing planned</div>`}</div>`;
    }
    body.innerHTML = `<div class="card agenda">${html || `<div class="empty small">${CAL.q ? "No plans match that search." : "Nothing planned in the next six weeks."}</div>`}</div>`;
    wireRows(body); $("#cside").innerHTML = "";
  } else {
    const days = CAL.view === "week" ? 7 : 1, H0 = 6, H1 = 23, PX = 44;
    let cols = "", alld = "";
    for (let i = 0; i < days; i++) {
      const d = addD(a, i), its = items.filter(it => onDay(it, d));
      alld += `<div class="tg-ad">${its.filter(it => it.all_day).map(it => `<button class="pill allday" style="--c:${colorOf(it)}" data-ev="${esc(it.id)}" data-st="${it.start}">${esc(it.title)}</button>`).join("")}</div>`;
      const timed = its.filter(it => !it.all_day).map(it => { const s = Math.max(it.start, sod(d) / 1000 + H0 * 3600), e = Math.max(s + 1800, Math.min(it.end || it.start + 3600, sod(d) / 1000 + H1 * 3600)); return { it, s, e }; });
      const lanes = []; timed.forEach(t => { let l = lanes.findIndex(end => end <= t.s); if (l < 0) { l = lanes.length; lanes.push(0); } lanes[l] = t.e; t.l = l; });
      const L = Math.max(1, lanes.length), base = sod(d) / 1000 + H0 * 3600;
      const nowLine = +sod(d) === +today ? (() => { const y = (Date.now() / 1000 - base) / 3600 * PX; return y > 0 && y < (H1 - H0) * PX ? `<div class="tg-now" style="top:${y}px"></div>` : ""; })() : "";
      cols += `<div class="tg-col ${+sod(d) === +today ? "today" : ""}" data-col="${dkey(d)}">${nowLine}${timed.map(t => `<button class="tg-ev" data-ev="${esc(t.it.id)}" data-st="${t.it.start}" style="--c:${colorOf(t.it)};top:${(t.s - base) / 3600 * PX}px;height:${Math.max(22, (t.e - t.s) / 3600 * PX - 2)}px;left:${t.l / L * 100}%;width:${100 / L}%"><b>${esc(t.it.title)}</b><small>${hm(t.it.start)}</small></button>`).join("")}</div>`;
    }
    const heads = Array.from({ length: days }, (_, i) => { const d = addD(a, i); return `<div class="tg-dh ${+d === +today ? "today" : ""}" data-gotoday="${dkey(d)}"><small>${d.toLocaleDateString([], { weekday: "short" })}</small><b>${d.getDate()}</b>${wxFor(d)}</div>`; }).join("");
    body.innerHTML = `<div class="card tgrid" style="--days:${days}"><div class="tg-head"><div></div>${heads}</div><div class="tg-allday"><div class="tg-lab">all day</div>${alld}</div>
      <div class="tg-scroll"><div class="tg-body" style="height:${(H1 - H0) * PX}px"><div class="tg-hours">${Array.from({ length: H1 - H0 }, (_, i) => `<div style="height:${PX}px">${new Date(2000, 0, 1, H0 + i).toLocaleTimeString([], { hour: "numeric" })}</div>`).join("")}</div>${cols}</div></div></div>`;
    wireRows(body);
    $$("[data-gotoday]", body).forEach(x => x.onclick = () => { CAL.at = new Date(x.dataset.gotoday + "T12:00:00"); CAL.view = "day"; store("opal_calv", "day"); subCalendar(); });
    $$("[data-col]", body).forEach(c => c.addEventListener("dblclick", e => { if (e.target !== c) return; const h = H0 + Math.floor(e.offsetY / PX); const d = new Date(c.dataset.col + "T00:00:00"); d.setHours(h); planSheet(null, d, true); }));
    const sc = $(".tg-scroll", body); if (sc) sc.scrollTop = Math.max(0, ((new Date().getHours() || 8) - H0 - 1) * PX);
    $("#cside").innerHTML = "";
  }
}
function evRow(it) {
  const who = (it.who || []).map(byId).filter(Boolean);
  return `<button class="ev-row" data-ev="${esc(it.id)}" data-st="${it.start}" style="--c:${colorOf(it)}"><span class="ev-time">${it.all_day ? "All day" : hm(it.start)}${it.end && !it.all_day ? `<small>${hm(it.end)}</small>` : ""}</span>
    <span class="grow"><b>${esc(it.title)}</b><small>${[it.kind === "birthday" ? "Birthday" : it.kind === "countdown" ? "Countdown" : it.kind === "reminder" ? "Reminder" : CATS[it.category || ""][1], it.location, it.repeat ? REPEAT_TXT[it.repeat] : ""].filter(Boolean).map(esc).join(" · ")}</small></span>
    <span class="ev-who">${who.slice(0, 4).map(m => `<i title="${esc(m.name)}" style="background:${pcol(m.id)}">${esc(first(m.name)[0])}</i>`).join("")}</span></button>`;
}
function wireRows(root) { $$("[data-ev]", root).forEach(x => x.onclick = e => { e.stopPropagation(); const it = CAL.items.find(i => String(i.id) === x.dataset.ev && String(i.start) === x.dataset.st) || CAL.items.find(i => String(i.id) === x.dataset.ev); if (it) eventSheet(it); }); }
function dayList(d) {
  const side = $("#cside"); if (!side || !d) return;
  const its = CAL.items.filter(visible).filter(it => onDay(it, d));
  side.innerHTML = `<div class="card dayl"><div class="row between"><div><h3>${d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}</h3><div class="tiny muted">${its.length ? `${its.length} thing${its.length === 1 ? "" : "s"}` : "Nothing planned"}</div></div><button class="btn sm" id="dadd">${I.plus} Add</button></div>
    <div class="dayl-list">${its.map(evRow).join("")}</div></div>`;
  wireRows(side); $("#dadd").onclick = () => planSheet(null, d);
}

/* ---- one plan: details, going or not, directions, edit */
function eventSheet(it) {
  const who = (it.who || []).map(byId).filter(Boolean), mine = it.by === S.me.id || meIs("parent");
  if (it.kind !== "plan") {
    return sheet(`<div class="ev-head" style="--c:${colorOf(it)}"><h2>${esc(it.title)}</h2><div class="muted small">${new Date(it.start * 1000).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · ${timeTxt(it)}</div></div>
      <div class="acts">${it.kind === "countdown" ? `<button class="btn danger" id="cdel">Remove countdown</button>` : ""}<button class="btn primary" data-close>Close</button></div>`, (sc, close) => { const x = $("#cdel", sc); if (x) x.onclick = async () => { await go(() => api(`/api/countdowns/${it.cid}`, "DELETE"), "Removed"); close(); subCalendar(); }; });
  }
  const goingTxt = it.in.length ? it.in.map(id => byId(id)).filter(Boolean).map(m => first(m.name)).join(", ") : "Nobody yet";
  sheet(`<div class="ev-head" style="--c:${colorOf(it)}"><div class="tiny muted" style="text-transform:uppercase;letter-spacing:.08em;font-weight:700">${esc(CATS[it.category || ""][1])}${it.repeat ? " · " + REPEAT_TXT[it.repeat] : ""}</div><h2>${esc(it.title)}</h2>
      <div class="muted small">${new Date(it.start * 1000).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · ${timeTxt(it)}</div></div>
    <dl class="ev-dl">
      ${it.location ? `<div><dt>Where</dt><dd>${esc(it.location)} · <a target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(it.location)}">Directions</a></dd></div>` : ""}
      ${who.length ? `<div><dt>Who</dt><dd class="row wrap" style="gap:6px">${who.map(m => `<span class="pchip on"><i style="background:${pcol(m.id)}"></i>${esc(first(m.name))}</span>`).join("")}</dd></div>` : ""}
      <div><dt>Going</dt><dd>${esc(goingTxt)}${it.out.length ? ` <span class="muted">· can't: ${esc(it.out.map(byId).filter(Boolean).map(m => first(m.name)).join(", "))}</span>` : ""}</dd></div>
      ${it.remind ? `<div><dt>Reminder</dt><dd>${it.remind >= 1440 ? it.remind / 1440 + " day before" : it.remind >= 60 ? it.remind / 60 + " h before" : it.remind + " min before"}</dd></div>` : ""}
      ${it.note ? `<div><dt>Notes</dt><dd style="white-space:pre-wrap">${esc(it.note)}</dd></div>` : ""}
      ${it.by ? `<div><dt>Added by</dt><dd>${esc((byId(it.by) || {}).name || "Someone")}${it.via ? " via " + esc(it.via) : ""}</dd></div>` : ""}
    </dl>
    <div class="seg" id="rsvp" style="margin-top:14px"><button data-r="in" class="${it.mine === "in" ? "on" : ""}">I'm going</button><button data-r="out" class="${it.mine === "out" ? "on" : ""}">Can't make it</button></div>
    <div class="acts">${mine ? `<button class="btn danger" id="edel">Delete</button><button class="btn" id="eedit">Edit</button>` : ""}${inAndroid ? "" : `<button class="btn" id="eics">Add to my calendar</button>`}<button class="btn primary" data-close>Done</button></div>`, (sc, close) => {
    $$("#rsvp button", sc).forEach(x => x.onclick = async () => { const ans = it.mine === x.dataset.r ? "" : x.dataset.r; if (await go(() => api(`/api/plans/${it.id}/rsvp`, "POST", { answer: ans }), ans === "in" ? "You're going" : ans === "out" ? "Marked as can't make it" : "Answer cleared")) { close(); subCalendar(); } });
    const ed = $("#eedit", sc); if (ed) ed.onclick = () => { close(); planSheet(it); };
    const ics = $("#eics", sc); if (ics) ics.onclick = () => saveIcs([it], it.title);
    const dl = $("#edel", sc); if (dl) dl.onclick = async () => {
      if (it.repeat) {
        close();
        sheet(`<h2>Delete a repeating plan</h2><p class="muted small">${esc(it.title)} repeats ${REPEAT_TXT[it.repeat].toLowerCase()}.</p><div class="acts"><button class="btn" id="d1">Just this one</button><button class="btn danger" id="dall">Every time</button></div>`, (s2, c2) => {
          $("#d1", s2).onclick = async () => { await go(() => api(`/api/opal/plans/${it.id}`, "POST", { skip: it.start }), "Removed that day"); c2(); subCalendar(); };
          $("#dall", s2).onclick = async () => { await go(() => api(`/api/opal/plans/${it.id}`, "DELETE"), "Deleted"); c2(); subCalendar(); };
        });
      } else if (await ask("Delete this plan?", it.title, "Delete")) { await go(() => api(`/api/opal/plans/${it.id}`, "DELETE"), "Deleted"); close(); subCalendar(); }
    };
  });
}

/* ---- add or edit a plan */
const dIn = d => dkey(d), tIn = d => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
function planSheet(it, day, exact) {
  const now = new Date(), st = it ? new Date(it.start * 1000) : (() => { const d = day ? new Date(day) : new Date(now); if (!exact) { if (day) d.setHours(18, 0, 0, 0); else { d.setHours(d.getHours() + 1, 0, 0, 0); } } return d; })();
  const en = it && it.end ? new Date(it.end * 1000) : new Date(st.getTime() + 3600e3);
  let who = it ? [...(it.who || [])] : [S.me.id], cat = it ? it.category || "" : "", allDay = it ? it.all_day : false;
  sheet(`<h2>${it ? "Edit plan" : "New plan"}</h2>
    <input class="field big" id="pt" maxlength="60" placeholder="What's happening?" value="${esc(it ? it.title : "")}" autocomplete="off">
    <label class="row tog" style="margin-top:14px"><input type="checkbox" id="pad" ${allDay ? "checked" : ""}><span>All day</span></label>
    <div class="pform">
      <div><label class="lbl">Starts</label><div class="row"><input class="field" type="date" id="pd" value="${dIn(st)}"><input class="field ptime" type="time" id="ph" value="${tIn(st)}"></div></div>
      <div><label class="lbl">Ends</label><div class="row"><input class="field" type="date" id="ped" value="${dIn(en)}"><input class="field ptime" type="time" id="peh" value="${tIn(en)}"></div></div>
    </div>
    <label class="lbl">Who's it for</label><div class="row wrap" id="pw" style="gap:6px">${S.members.map(m => `<button type="button" class="pchip ${who.includes(m.id) ? "on" : ""}" data-m="${m.id}"><i style="background:${pcol(m.id)}"></i>${esc(first(m.name))}</button>`).join("")}</div>
    <label class="lbl">Kind</label><div class="row wrap" id="pc" style="gap:6px">${Object.entries(CATS).filter(([k]) => k).map(([k, [c, n]]) => `<button type="button" class="pchip ${cat === k ? "on" : ""}" data-c="${k}"><i style="background:${c}"></i>${n}</button>`).join("")}</div>
    <div class="pform">
      <div><label class="lbl">Repeats</label><select class="field" id="pr">${Object.entries(REPEAT_TXT).map(([k, t]) => `<option value="${k}" ${it && it.repeat === k ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      <div id="puw" class="${it && it.repeat ? "" : "hidden"}"><label class="lbl">Until (optional)</label><input class="field" type="date" id="pu" value="${it && it.until ? dIn(new Date(it.until * 1000)) : ""}"></div>
    </div>
    <div class="pform">
      <div><label class="lbl">Where</label><input class="field" id="pl" maxlength="120" placeholder="Address or place" value="${esc(it ? it.location : "")}"></div>
      <div><label class="lbl">Remind</label><select class="field" id="prm">${[[0, "No reminder"], [10, "10 min before"], [30, "30 min before"], [60, "1 hour before"], [180, "3 hours before"], [1440, "1 day before"]].map(([v, t]) => `<option value="${v}" ${it && it.remind === v ? "selected" : ""}>${t}</option>`).join("")}</select></div>
    </div>
    <label class="lbl">Notes</label><textarea class="field" id="pn" maxlength="120" rows="2" placeholder="Bring shin pads, pick up at 5…">${esc(it ? it.note : "")}</textarea>
    <div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="psave">${it ? "Save changes" : "Add to calendar"}</button></div>`, (sc, close) => {
    const pad = $("#pad", sc), times = () => $$(".ptime", sc).forEach(x => x.classList.toggle("hidden", pad.checked));
    pad.onchange = times; times();
    $("#pd", sc).onchange = () => { if ($("#ped", sc).value < $("#pd", sc).value) $("#ped", sc).value = $("#pd", sc).value; };
    $("#ph", sc).onchange = () => { const [h, m] = $("#ph", sc).value.split(":").map(Number); const e = new Date(2000, 0, 1, h + 1, m); if ($("#ped", sc).value === $("#pd", sc).value) $("#peh", sc).value = tIn(e); };
    $("#pr", sc).onchange = () => $("#puw", sc).classList.toggle("hidden", !$("#pr", sc).value);
    $$("#pw [data-m]", sc).forEach(x => x.onclick = () => { const id = +x.dataset.m; who = who.includes(id) ? who.filter(w => w !== id) : [...who, id]; x.classList.toggle("on", who.includes(id)); });
    $$("#pc [data-c]", sc).forEach(x => x.onclick = () => { cat = cat === x.dataset.c ? "" : x.dataset.c; $$("#pc [data-c]", sc).forEach(y => y.classList.toggle("on", y.dataset.c === cat)); });
    setTimeout(() => $("#pt", sc).focus(), 50);
    $("#psave", sc).onclick = async () => {
      const ad = pad.checked;
      let start = new Date(`${$("#pd", sc).value}T${ad ? "00:00" : $("#ph", sc).value || "00:00"}`).getTime() / 1000;
      let end = new Date(`${$("#ped", sc).value}T${ad ? "23:59" : $("#peh", sc).value || "00:00"}`).getTime() / 1000;
      if (!$("#pd", sc).value || isNaN(start)) return toast("Pick a day");
      if (isNaN(end) || end <= start) end = ad ? start + 86340 : start + 3600;
      if (it && it.repeat && it.base !== it.start) { const d = start - it.start; start = it.base + d; end = end - it.start + it.base; }      // a repeating plan keeps its first date: only the time moves
      const body = { title: $("#pt", sc).value, start, end, all_day: ad, who, category: cat, repeat: $("#pr", sc).value, until: $("#pu", sc).value ? new Date($("#pu", sc).value + "T23:59").getTime() / 1000 : 0,
        location: $("#pl", sc).value, remind: +$("#prm", sc).value, note: $("#pn", sc).value, emoji: it ? it.emoji : "📅" };
      const r = await go(() => it ? api(`/api/opal/plans/${it.id}`, "POST", body) : api("/api/opal/plans", "POST", body), it ? "Saved" : "Added to the calendar");
      if (!r) return;
      close();
      if (r.clashes && r.clashes.length) sheet(`<h2>Heads up: a clash</h2><p class="muted small">This overlaps with:</p><div class="list">${r.clashes.map(c => `<div class="item"><div class="grow"><div class="t1">${esc(c.title)}</div><div class="t2">${dayName(c.start)} · ${hm(c.start)} · ${c.who.map(byId).filter(Boolean).map(m => first(m.name)).join(", ")}</div></div></div>`).join("")}</div><div class="acts"><button class="btn primary" data-close>OK, keep both</button></div>`);
      CAL.at = new Date(start * 1000); if (S.view === "family" && S.sub === "calendar") subCalendar();
    };
  });
}

/* ---- more: free evenings, countdown, import, export */
function calMenu() {
  sheet(`<h2>Calendar</h2><div class="list menu">
      <button class="item" id="mfree">${I.check}<div class="grow"><div class="t1">Find a free evening</div><div class="t2">Evenings this week when nobody you pick is busy</div></div></button>
      <button class="item" id="mcd">${I.clock}<div class="grow"><div class="t1">Add a countdown</div><div class="t2">Days until a trip, the holidays, a big day</div></div></button>
      <label class="item" style="cursor:pointer">${I.download}<div class="grow"><div class="t1">Import a calendar file</div><div class="t2">An .ics file from Google Calendar, Outlook or Apple</div></div><input type="file" accept=".ics,text/calendar" id="mimp" hidden></label>
      ${inAndroid ? "" : `<button class="item" id="mexp">${I.upload}<div class="grow"><div class="t1">Save the next 3 months</div><div class="t2">As an .ics file you can open in any calendar app</div></div></button>`}
      <button class="item" id="mpr">${I.print}<div class="grow"><div class="t1">Print this view</div><div class="t2">For the fridge</div></div></button>
    </div><div class="acts"><button class="btn" data-close>Close</button></div>`, (sc, close) => {
    $("#mfree", sc).onclick = () => { close(); freeEvenings(); };
    $("#mcd", sc).onclick = () => { close(); dateSheet("New countdown", "Summer trip", async (title, ts, emoji) => api("/api/countdowns", "POST", { title, at: ts, emoji }), subCalendar, true); };
    $("#mimp", sc).onchange = async () => { const f = $("#mimp", sc).files[0]; if (!f) return; close(); importIcs(await f.text()); };
    const ex = $("#mexp", sc); if (ex) ex.onclick = async () => { const a = sod(new Date()); const items = await calItems(a, addD(a, 92)).catch(() => []); saveIcs(items.filter(i => i.kind === "plan" || i.kind === "birthday"), "Opal family calendar"); close(); };
    $("#mpr", sc).onclick = () => { close(); setTimeout(() => print(), 200); };
  });
}
async function freeEvenings() {
  const a = sod(new Date()), b = addD(a, 7);
  const items = (await calItems(a, b).catch(() => [])).filter(i => i.kind === "plan" && !(i.all_day && i.category !== "travel"));
  let pick = S.members.map(m => m.id);
  const draw = sc => {
    const rows = [];
    for (let i = 0; i < 7; i++) {
      const d = addD(a, i), s = new Date(d).setHours(17, 0, 0, 0) / 1000, e = new Date(d).setHours(21, 0, 0, 0) / 1000;
      if (e < Date.now() / 1000) continue;
      const busy = items.filter(it => it.start < e && (it.end || it.start + 3600) > s && (!it.who.length || it.who.some(w => pick.includes(w))));
      rows.push(`<div class="item"><div class="grow"><div class="t1">${i === 0 ? "Tonight" : d.toLocaleDateString([], { weekday: "long" })}</div><div class="t2">${busy.length ? "Busy: " + esc(busy.map(x => x.title).join(", ")) : "Everyone free, 5 – 9 pm"}</div></div>${busy.length ? `<span class="tag">Busy</span>` : `<button class="btn sm primary" data-plan="${dkey(d)}">Plan</button>`}</div>`);
    }
    $("#frl", sc).innerHTML = rows.join("") || `<div class="empty small">No evenings left this week.</div>`;
    $$("[data-plan]", sc).forEach(x => x.onclick = () => { $(".scrim").remove(); const d = new Date(x.dataset.plan + "T18:00:00"); planSheet(null, d, true); });
  };
  sheet(`<h2>Free evenings this week</h2><p class="muted small">Who needs to be free?</p><div class="row wrap" id="frw" style="gap:6px">${S.members.map(m => `<button class="pchip on" data-m="${m.id}"><i style="background:${pcol(m.id)}"></i>${esc(first(m.name))}</button>`).join("")}</div>
    <div class="list" id="frl" style="margin-top:14px"></div><div class="acts"><button class="btn" data-close>Close</button></div>`, sc => {
    $$("#frw [data-m]", sc).forEach(x => x.onclick = () => { const id = +x.dataset.m; pick = pick.includes(id) ? pick.filter(w => w !== id) : [...pick, id]; x.classList.toggle("on", pick.includes(id)); draw(sc); });
    draw(sc);
  });
}
function icsDate(ts, allDay) { const d = new Date(ts * 1000); return allDay ? dkey(d).replace(/-/g, "") : d.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, ""); }
function saveIcs(items, name) {
  const esc2 = t => String(t || "").replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Opal//Family calendar//EN", `X-WR-CALNAME:${esc2(name)}`];
  for (const it of items) {
    lines.push("BEGIN:VEVENT", `UID:opal-${it.id}-${Math.round(it.start)}@opal`, `DTSTAMP:${icsDate(Date.now() / 1000)}`);
    if (it.all_day) { lines.push(`DTSTART;VALUE=DATE:${icsDate(it.start, true)}`, `DTEND;VALUE=DATE:${icsDate((it.end && it.end > it.start ? it.end : it.start) + 86400, true)}`); }
    else lines.push(`DTSTART:${icsDate(it.start)}`, `DTEND:${icsDate(it.end || it.start + 3600)}`);
    lines.push(`SUMMARY:${esc2(it.title)}`); if (it.location) lines.push(`LOCATION:${esc2(it.location)}`); if (it.note) lines.push(`DESCRIPTION:${esc2(it.note)}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/calendar" })); a.download = (name || "opal").replace(/[^\w ]+/g, "").trim().replace(/ +/g, "-").toLowerCase() + ".ics"; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function parseIcsDate(v, params) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v.trim()); if (!m) return null;
  const allDay = !m[4] || /VALUE=DATE(?!-)/.test(params);
  if (allDay) return { ts: new Date(+m[1], m[2] - 1, +m[3]).getTime() / 1000, allDay: true };
  const args = [+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)];
  return { ts: (m[7] ? Date.UTC(...args) : new Date(...args).getTime()) / 1000, allDay: false };
}
async function importIcs(text) {
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/), evs = []; let cur = null;
  for (const ln of lines) {
    if (ln === "BEGIN:VEVENT") cur = {}; else if (ln === "END:VEVENT") { if (cur) evs.push(cur); cur = null; }
    else if (cur) { const i = ln.indexOf(":"); if (i < 0) continue; const [k, ...p] = ln.slice(0, i).split(";"); cur[k.toUpperCase()] = { v: ln.slice(i + 1).replace(/\\n/g, "\n").replace(/\\([,;\\])/g, "$1"), p: p.join(";") }; }
  }
  const now = Date.now() / 1000, keep = [];
  for (const e of evs) {
    if (!e.DTSTART || !e.SUMMARY) continue;
    const s = parseIcsDate(e.DTSTART.v, e.DTSTART.p); if (!s) continue;
    const en = e.DTEND ? parseIcsDate(e.DTEND.v, e.DTEND.p) : null;
    let repeat = "", until = 0;
    if (e.RRULE) { const r = Object.fromEntries(e.RRULE.v.split(";").map(x => x.split("="))); repeat = r.FREQ === "DAILY" ? "daily" : r.FREQ === "WEEKLY" ? (r.INTERVAL === "2" ? "biweekly" : r.BYDAY === "MO,TU,WE,TH,FR" ? "weekdays" : "weekly") : r.FREQ === "MONTHLY" ? "monthly" : r.FREQ === "YEARLY" ? "yearly" : ""; if (r.UNTIL) { const u = parseIcsDate(r.UNTIL, ""); until = u ? u.ts : 0; } }
    if (!repeat && (s.ts < now - 30 * 86400 || s.ts > now + 2 * 365 * 86400)) continue;
    if (repeat && until && until < now) continue;
    keep.push({ title: e.SUMMARY.v.slice(0, 60), start: s.ts, end: en ? (s.allDay ? en.ts - 60 : en.ts) : 0, all_day: s.allDay, location: e.LOCATION ? e.LOCATION.v.slice(0, 120) : "", note: e.DESCRIPTION ? e.DESCRIPTION.v.slice(0, 120) : "", repeat, until, who: [S.me.id] });
  }
  if (!keep.length) return toast("No upcoming plans found in that file");
  if (!await ask(`Import ${Math.min(keep.length, 150)} plan${keep.length === 1 ? "" : "s"}?`, "They're added to the family calendar for you. You can edit who each one is for afterwards.", "Import")) return;
  let ok = 0; for (const b of keep.slice(0, 150)) { try { await api("/api/opal/plans", "POST", b); ok++; } catch (e) { } }
  toast(`Imported ${ok} plan${ok === 1 ? "" : "s"}`); subCalendar();
}

/* ================================================================ Opal 8.1: profiles a parent keeps */
const PF = [["full_name", "Full name", "As on their passport"], ["dob", "Date of birth", ""], ["id_type", "ID type", "National ID, passport…"], ["id_number", "ID number", ""], ["school", "School", ""], ["grade", "Year / grade", ""],
  ["teacher", "Teacher", ""], ["phone", "Phone", ""], ["address", "Address", ""], ["height", "Height", "e.g. 142 cm"], ["weight", "Weight", "e.g. 35 kg"], ["shoe", "Shoe size", ""], ["clothes", "Clothes size", "e.g. 9–10 years"],
  ["allergy_food", "Foods to avoid", ""], ["likes", "Likes", "Favourite food, colour, hobbies"], ["notes", "Notes", ""]];
const ageFrom = dob => { if (!dob) return null; const d = new Date(dob + "T12:00:00"), n = new Date(); let a = n.getFullYear() - d.getFullYear(); if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) a--; return a; };
async function subProfiles() {
  const d = await api("/api/opal/profiles").catch(() => ({ profiles: [] })); if (!$("#sub")) return;
  const list = d.profiles || [];
  $("#sub").innerHTML = `<div class="note-bar">${I.lock}<div><b>${meIs("parent") ? "Only parents see this." : "Only you and your parents see your profile."}</b> ID numbers stay hidden until you tap Show. Opal never stores bank card details. <button class="link" data-goto="privacy">How Opal keeps things private</button></div></div>
    <div class="profiles">${list.map(p => { const m = byId(p.member); if (!m) return ""; const x = p.data, age = ageFrom(x.dob);
      return `<div class="card prof"><div class="row">${avatar(m)}<div class="grow"><h3>${esc(x.full_name || m.name)}</h3><div class="tiny muted">${[m.role === "parent" ? "Parent" : "Child", age != null ? `${age} years old` : "", x.dob ? "born " + new Date(x.dob + "T12:00:00").toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" }) : ""].filter(Boolean).join(" · ")}</div></div>${p.can_edit ? `<button class="btn sm" data-pedit="${m.id}">${Object.keys(x).length ? "Edit" : "Fill in"}</button>` : ""}</div>
        ${Object.keys(x).length ? `<dl class="ev-dl prof-dl">${x.id_number ? `<div><dt>${esc(x.id_type || "ID number")}</dt><dd><span class="mono" id="idn${m.id}">${esc(x.id_number)}</span> <button class="link" data-reveal="${m.id}">Show</button></dd></div>` : ""}
          ${PF.filter(([k]) => !["full_name", "dob", "id_type", "id_number"].includes(k) && x[k]).map(([k, l]) => `<div><dt>${l}</dt><dd>${k === "phone" ? `<a href="tel:${esc(x[k])}">${esc(x[k])}</a>` : esc(x[k])}</dd></div>`).join("")}</dl>` : `<div class="muted small" style="margin-top:10px">Nothing saved yet.</div>`}</div>`; }).join("")}</div>`;
  hydrate($("#sub"));
  $$("[data-goto]", $("#sub")).forEach(b => b.onclick = () => show(b.dataset.goto));
  $$("[data-reveal]").forEach(b => b.onclick = async () => { const el = $("#idn" + b.dataset.reveal); if (b.textContent === "Hide") { subProfiles(); return; } const r = await go(() => api(`/api/opal/profiles/${b.dataset.reveal}/id`)); if (r) { el.textContent = r.id_number; b.textContent = "Hide"; setTimeout(() => { if (document.body.contains(el)) subProfiles(); }, 20000); } });
  $$("[data-pedit]").forEach(b => b.onclick = () => {
    const m = byId(+b.dataset.pedit), x = (list.find(p => p.member === m.id) || { data: {} }).data;
    sheet(`<h2>${esc(first(m.name))}'s profile</h2><p class="muted small">Only parents${m.id === S.me.id && !meIs("parent") ? " and you" : ""} can see this. Please don't type card numbers: Opal refuses them.</p>
      <div class="medform">${PF.map(([k, l, ph]) => `<div class="${["address", "likes", "notes", "full_name"].includes(k) ? "wide" : ""}"><label class="lbl">${l}</label><input class="field" data-k="${k}" ${k === "dob" ? 'type="date"' : k === "phone" ? 'type="tel"' : ""} value="${esc(x[k] || "")}" placeholder="${esc(ph)}" autocomplete="off"></div>`).join("")}</div>
      <div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pfok">Save</button></div>`, (sc, close) => {
      $("#pfok", sc).onclick = async () => { const body = { member: m.id }; $$("[data-k]", sc).forEach(i => body[i.dataset.k] = i.value); if (await go(() => api("/api/opal/profiles", "POST", body), "Profile saved")) { close(); await refresh(); subProfiles(); } };
    });
  });
}

/* ================================================================ Opal 8.1: privacy, said plainly */
const PRIVACY = [
  ["Your family's data is your family's", "Opal has no ads and sells nothing to anyone. What you put in is only used to run Opal for your family."],
  ["Location", "Only your family sees where you are. You can pause or turn it off any time in Settings. Opal keeps the trail for 7 days, then deletes it, and you can delete yours sooner."],
  ["Profiles and ID numbers", "Only parents (and the person themselves) can see a profile. ID numbers are hidden until a parent taps Show, and hide again after 20 seconds."],
  ["No bank cards, ever", "Opal doesn't ask for card details and refuses to save anything that looks like a card number, even in a note."],
  ["Children can see what's shared", "Children see what their parents can see about them: their location, screen time and locks. Nothing is secret."],
  ["Passwords", "Passwords are stored scrambled (hashed), never as plain text. Each extra device stays signed in for 30 days."],
  ["Leaving", "Sign out removes Opal from one device. Leave the family (in Settings) deletes you, your location history, your profile and your Medical ID. When the last parent leaves, the whole family is deleted."],
];
const privacyHtml = () => `<ol class="priv">${PRIVACY.map(([t, d]) => `<li><b>${esc(t)}</b><p>${esc(d)}</p></li>`).join("")}</ol>`;
function viewPrivacy() {
  $("#main").innerHTML = `<div class="view" style="max-width:720px">${header("Privacy", "What Opal keeps, who sees it, and what it never does")}<div class="card">${privacyHtml()}</div>
    <div class="acts"><button class="btn" id="pvback">Back to Settings</button></div></div>`;
  wireHeader(); $("#pvback").onclick = () => show("settings");
}

/* ---------------------------------------------------------------- 8.2: earned time, asks, activity, safety cards, the shared log, family time */
const BADGE = { productive: "Productive", creative: "Creative", social: "Social", passive: "Passive" };
const SUBJECTS = [["maths", "Maths"], ["science", "Science"], ["english", "English"], ["history", "History"], ["geography", "Geography"]];

async function paintBank(el, compact) {
  if (!el) return;
  const [b, a] = await Promise.all([api("/api/opal/bank").catch(() => null), api("/api/opal/asks").catch(() => ({ asks: [] }))]);
  if (!b) { el.innerHTML = ""; return; }
  const s = b.settings || {}, open = (a.asks || []).filter(x => x.status === "open");
  const earn = [s.reading && `<button class="btn sm" data-b="read"><span class="ic">${I.listi}</span>I read</button>`, s.homework && `<button class="btn sm" data-b="hw"><span class="ic">${I.check}</span>Homework photo</button>`,
    s.quiz && `<button class="btn sm" data-b="quiz"><span class="ic">${I.bubble}</span>Quiz</button>`].filter(Boolean).join("");
  el.innerHTML = `<div class="bank"><div class="bank-n"><b>${b.balance}</b><small>min saved</small></div>
      <div class="grow"><div class="acts left">${s.asks ? `<button class="btn primary sm" data-b="ask"><span class="ic">${I.clock}</span>Ask for time</button>` : ""}${s.grace ? `<button class="btn sm" data-b="grace" ${b.grace_used ? "disabled" : ""}><span class="ic">${I.timer}</span>${b.grace_used ? "Round finished" : "Finish the round +10"}</button>` : ""}${b.balance >= 5 ? `<button class="btn sm" data-b="spend">Use saved time</button>` : ""}</div>
        ${earn ? `<div class="acts left" style="margin-top:6px">${earn}${compact ? "" : `<button class="btn sm" data-b="help"><span class="ic">${I.bubble}</span>Study helper</button><button class="btn sm" data-b="refl">Explain what I learned</button><button class="btn sm" data-b="prop">Propose a new limit</button><button class="btn sm" data-b="brk">Break idea</button>`}</div>` : ""}
        ${open.length ? `<div class="tiny muted" style="margin-top:6px">Waiting for a parent: ${open.map(x => x.kind === "time" ? `${x.minutes} min` : x.kind === "reading" ? "reading" : "homework").join(", ")}</div>` : ""}</div></div>
    ${!compact && (b.history || []).length ? `<div class="ledger">${b.history.slice(0, 6).map(h => `<div><span class="${h.delta > 0 ? "accent" : ""}">${h.delta > 0 ? "+" : ""}${h.delta}</span>${esc(h.why)}<time>${ago(h.at)}</time></div>`).join("")}</div>` : ""}`;
  const on = (k, f) => { const x = $(`[data-b="${k}"]`, el); if (x) x.onclick = f; };
  const again = () => paintBank(el, compact);
  on("ask", () => askTimeSheet(again));
  on("grace", async () => { const r = await go(() => api("/api/opal/grace", "POST"), "+10 minutes to finish the round"); if (r) again(); });
  on("spend", () => sheet(`<h2>Use saved time</h2><p class="muted small">You have ${b.balance} minutes saved. They're added to today.</p><div class="row wrap" id="sp">${[5, 10, 15, 30, 60].filter(n => n <= b.balance).map(n => `<button class="chip" data-n="${n}">${n} min</button>`).join("")}</div><div class="acts"><button class="btn" data-close>Cancel</button></div>`,
    (sc, close) => $$("[data-n]", sc).forEach(x => x.onclick = async () => { if (await go(() => api("/api/opal/bank/spend", "POST", { minutes: +x.dataset.n }), `+${x.dataset.n} min today`)) { close(); again(); } })));
  on("read", () => sheet(`<h2>I read</h2><p class="muted small">A parent checks it, then half the minutes you read go into your bank.</p><label class="lbl">How long?</label><div class="row wrap" id="rm">${[15, 20, 30, 45, 60].map(n => `<button class="chip" data-n="${n}">${n} min</button>`).join("")}</div><label class="lbl">What did you read?</label><input class="field" id="rn" maxlength="120" placeholder="Book or chapter"><div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="rok">Send</button></div>`,
    (sc, close) => { let n = 0; pickRow(sc, "#rm", x => n = +x.dataset.n); $("#rok", sc).onclick = async () => { if (!n) return toast("How long did you read?"); if (await go(() => api("/api/opal/asks", "POST", { kind: "reading", minutes: n, note: $("#rn", sc).value }), "Sent to your parents")) { close(); again(); } }; }));
  on("hw", () => sheet(`<h2>Homework done</h2><p class="muted small">Take a photo of your finished homework. When a parent says yes, you get 15 minutes.</p><input type="file" accept="image/*" capture="environment" id="hf" class="field"><div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="hok">Send</button></div>`,
    (sc, close) => { $("#hok", sc).onclick = async () => { const f = $("#hf", sc).files[0]; if (!f) return toast("Add a photo first"); const up = await go(async () => api("/api/images", "POST", { image: await fileToData(f) })); if (up && up.url && await go(() => api("/api/opal/asks", "POST", { kind: "homework", image: up.url }), "Sent to your parents")) { close(); again(); } }; }));
  on("quiz", () => quizSheet(again));
  on("help", tutorSheet); on("refl", reflectSheet); on("prop", proposalSheet);
  on("brk", async () => { const r = await go(() => api("/api/opal/break")); if (r) sheet(`<h2>Break idea</h2><p style="font-size:17px;line-height:1.5">${esc(r.idea)}</p><div class="acts"><button class="btn" id="bn">Another</button><button class="btn primary" data-close>Done</button></div>`, (sc, close) => { $("#bn", sc).onclick = async () => { const n = await api("/api/opal/break").catch(() => null); if (n) $("p", sc).textContent = n.idea; }; }); });
}

async function askTimeSheet(after) {
  const st = await api("/api/opal/settings").catch(() => ({ reasons: [] }));
  sheet(`<h2>Ask for more time</h2><label class="lbl">How much?</label><div class="row wrap" id="am">${[10, 15, 20, 30, 45, 60].map(n => `<button class="chip" data-n="${n}">${n} min</button>`).join("")}</div>
    <label class="lbl">Why?</label><div class="row wrap" id="ar">${(st.reasons || []).map(r => `<button class="chip" data-r="${esc(r)}">${esc(r)}</button>`).join("")}</div>
    <input class="field" id="an" maxlength="160" placeholder="Anything else? (optional)" style="margin-top:10px"><div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="aok">Ask</button></div>`, (sc, close) => {
    let n = 0, r = ""; pickRow(sc, "#am", x => n = +x.dataset.n); pickRow(sc, "#ar", x => r = x.dataset.r);
    $("#aok", sc).onclick = async () => { if (!n) return toast("How many minutes?"); if (await go(() => api("/api/opal/asks", "POST", { kind: "time", minutes: n, reason: r, note: $("#an", sc).value }), "Asked your parents")) { close(); after && after(); } };
  });
}

function quizSheet(after) {
  sheet(`<h2>Study quiz</h2><p class="muted small">Get all three right to earn 15 minutes (up to twice a day).</p><div class="row wrap" id="qs">${SUBJECTS.map(([k, t], i) => `<button class="chip ${i ? "" : "on"}" data-k="${k}">${t}</button>`).join("")}</div><div id="qq" style="margin-top:12px"></div><div class="acts"><button class="btn" data-close>Close</button><button class="btn primary" id="qgo">Start</button></div>`, (sc, close) => {
    let subj = "maths", quiz = null; pickRow(sc, "#qs", x => subj = x.dataset.k);
    $("#qgo", sc).onclick = async () => {
      if (!quiz) {
        $("#qgo", sc).disabled = true; quiz = await go(() => api("/api/opal/quiz", "POST", { subject: subj })); $("#qgo", sc).disabled = false; if (!quiz) return;
        $("#qq", sc).innerHTML = (quiz.subject !== subj ? `<div class="tiny muted">The ${subj} helper is off, so here's maths.</div>` : "") + quiz.questions.map((q, i) => `<div class="qz"><b>${i + 1}. ${esc(q.q)}</b>${q.options.length ? `<div class="row wrap" data-qo="${i}">${q.options.map(o => `<button class="chip" data-v="${esc(o)}">${esc(o)}</button>`).join("")}</div>` : `<input class="field" data-qi="${i}" inputmode="numeric" autocomplete="off">`}</div>`).join("");
        quiz.questions.forEach((q, i) => { if (q.options.length) pickRow(sc, `[data-qo="${i}"]`, x => (quiz.pick = quiz.pick || [])[i] = x.dataset.v); });
        $("#qgo", sc).textContent = "Check"; return;
      }
      if (quiz.done) return close();
      const answers = quiz.questions.map((q, i) => q.options.length ? (quiz.pick || [])[i] || "" : $(`[data-qi="${i}"]`, sc).value);
      const r = await go(() => api(`/api/opal/quiz/${quiz.id}`, "POST", { answers })); if (!r) return;
      quiz.done = true;
      $$(".qz", sc).forEach((el, i) => el.insertAdjacentHTML("beforeend", `<div class="tiny ${r.marks[i] ? "accent" : "bad"}">${r.marks[i] ? "Right" : "Answer: " + esc(r.answers[i])}</div>`));
      $("#qq", sc).insertAdjacentHTML("beforeend", `<p><b>${r.score} of ${r.of}.</b> ${r.minutes ? `+${r.minutes} minutes in your bank.` : r.score === r.of ? "Great work (today's quiz minutes are used up)." : "Try another one!"}</p>`);
      if (r.minutes) rain("⭐", 14);
      $("#qgo", sc).textContent = "Done"; after && after();
    };
  });
}

function tutorSheet() {
  sheet(`<h2>Study helper</h2><p class="muted small">It explains and gives hints. It won't just do your homework.</p><textarea class="field" id="tq" rows="3" maxlength="600" placeholder="What are you stuck on?"></textarea><div id="ta" class="tutor"></div><div class="acts"><button class="btn" data-close>Close</button><button class="btn primary" id="tok">Ask</button></div>`, (sc) => {
    $("#tok", sc).onclick = async () => { const q = $("#tq", sc).value.trim(); if (!q) return; $("#ta", sc).textContent = "Thinking…"; const r = await go(() => api("/api/opal/tutor", "POST", { q })); $("#ta", sc).textContent = r ? r.answer : ""; };
  });
}

/* ---- parents: requests, safety cards, settings, activity */
async function paintAsks(el) {
  if (!el) return;
  const a = await api("/api/opal/asks").catch(() => ({ asks: [] }));
  const open = (a.asks || []).filter(x => x.status === "open");
  if (!open.length) { el.innerHTML = ""; return; }
  el.innerHTML = `<div class="sec-h"><h2>Waiting for you</h2></div><div class="list">${open.map(x => { const k = byId(x.member); return `<div class="item ask"><span>${k ? avatar(k) : ""}</span><div class="grow"><b>${esc(k ? first(k.name) : "")} ${x.kind === "time" ? `asks for ${x.minutes} more minutes` : x.kind === "reading" ? `read for ${x.minutes} minutes` : "finished their homework"}</b>
      <div class="muted small">${[x.reason, x.note].filter(Boolean).map(esc).join(" · ") || ago(x.at)}${x.kind === "reading" ? ` · earns ${Math.max(5, Math.floor(x.minutes / 2))} min` : x.kind === "homework" ? " · earns 15 min" : ""}</div>${x.image ? `<img class="hwimg" data-src="${esc(x.image)}" alt="Homework photo">` : ""}</div>
      <div class="acts"><button class="btn sm" data-no="${x.id}">No</button><button class="btn primary sm" data-yes="${x.id}">Yes</button></div></div>`; }).join("")}</div>`;
  hydrate(el);
  $$("[data-yes],[data-no]", el).forEach(b => b.onclick = async () => { const ok = !!b.dataset.yes; if (await go(() => api(`/api/opal/asks/${b.dataset.yes || b.dataset.no}`, "POST", { ok }), ok ? "Said yes" : "Said no")) paintAsks(el); });
}

const RISK_HELP = { self_harm: "Find a quiet moment and ask how they're feeling. Listen first. If you think they're in danger, call your local emergency number.", bullying: "Ask about their friends and online groups, without taking the phone. Save screenshots if it continues and talk to the school.",
  adult: "Stay calm. Explain why some things aren't OK to send or ask for, and that they can always come to you without getting in trouble.", grooming: "Ask gently who they've been talking to. Don't confront the other person; keep the messages and report the account.",
  scam: "Remind them never to share passwords or codes, and that free game currency offers are almost always scams." };
async function paintRisk(el) {
  if (!el) return;
  const r = await api("/api/risk").catch(() => ({ alerts: [] }));
  const fresh = (r.alerts || []).filter(a => !a.seen).slice(0, 4);
  if (!fresh.length) { el.innerHTML = ""; return; }
  el.innerHTML = `<div class="sec-h"><h2>Worth a gentle chat</h2></div><div class="list">${fresh.map(a => `<div class="item risk"><span class="ic">${I.alert}</span><div class="grow"><b>${esc(first(a.name))}: ${esc(a.what)}</b>
      <div class="muted small">${a.where ? esc(a.where) + " · " : ""}${ago(a.at)}. ${esc(RISK_HELP[a.cat] || "Check in with them.")}</div>
      <div class="snip hidden">${esc(a.snippet || "")}</div></div><div class="acts"><button class="btn sm" data-snip>Show words</button><button class="btn sm" data-seen="${a.id}">Done</button></div></div>`).join("")}</div>
    <div class="tiny muted" style="margin-top:6px">Opal only flags a short snippet when it matches a safety pattern. Everything else stays private.</div>`;
  $$("[data-snip]", el).forEach(b => b.onclick = () => { const s = b.closest(".item").querySelector(".snip"); s.classList.toggle("hidden"); b.textContent = s.classList.contains("hidden") ? "Show words" : "Hide"; });
  $$("[data-seen]", el).forEach(b => b.onclick = async () => { await api(`/api/risk/${b.dataset.seen}/seen`, "POST").catch(() => { }); paintRisk(el); });
}

const TOGGLE_TXT = { asks: ["Asking for more time", "Kids can ask with a reason; you say yes or no"], grace: ["Finish the round", "+10 minutes once a day so a match isn't cut off"], rollover: ["Weekend rollover", "Up to 30 unused weekday minutes move to the weekend"],
  reading: ["Reading earns minutes", "Half the time they read, after you confirm"], homework: ["Homework photos", "15 minutes for finished homework you approve"], quiz: ["Study quizzes", "15 minutes for three right answers, twice a day"],
  creative: ["Creating bonus", "10 minutes for every 30 spent making things (drawing, music, video)"], lowbattery: ["Last ping at 3%", "You get their location before the phone dies"] };
async function timeSettingsSheet() {
  const st = await go(() => api("/api/opal/settings")); if (!st) return;
  sheet(`<h2>Earned time</h2><p class="muted small">Ways kids can earn or ask for screen time. Every change shows in the activity log, for you and them.</p><div class="toggles">${Object.entries(TOGGLE_TXT).map(([k, [t, d]]) => `<label class="tg"><div class="grow"><b>${t}</b><div class="muted small">${d}</div></div><input type="checkbox" data-t="${k}" ${st.settings[k] ? "checked" : ""}></label>`).join("")}</div><div class="acts"><button class="btn primary" data-close>Done</button></div>`,
    sc => $$("[data-t]", sc).forEach(x => x.onchange = () => go(() => api("/api/opal/settings", "POST", { [x.dataset.t]: x.checked }), "Saved")));
}

async function activitySheet(k) {
  if (!k) return;
  const d = await go(() => api(`/api/opal/activity?member=${k.id}`)); if (!d) return;
  const t = d.today, sums = t.sums, tot = Math.max(1, t.total);
  const seg = ["productive", "creative", "social", "passive"].map(b => sums[b] ? `<i class="b-${b}" style="width:${sums[b] / tot * 100}%" title="${BADGE[b]} ${mins(sums[b])}"></i>` : "").join("");
  sheet(`<div class="row">${avatar(k)}<div class="grow"><h2>${esc(first(k.name))} today</h2><div class="muted small">From app names only. Opal never sees what's inside an app.</div></div><div class="score"><b>${t.score === null ? "–" : t.score}</b><small>usefulness</small></div></div>
    <ol class="digest">${d.digest.map(x => `<li>${esc(x)}</li>`).join("")}</ol>
    ${t.total ? `<div class="mix">${seg}</div><div class="mix-key">${Object.keys(BADGE).map(b => `<span><i class="b-${b}"></i>${BADGE[b]} ${mins(sums[b])}</span>`).join("")}</div>` : ""}
    <label class="lbl">Apps today</label>${t.apps.length ? `<div class="tl">${t.apps.map(a => `<div><span class="badge b-${a.badge}">${BADGE[a.badge]}</span><div class="grow"><b>${esc(a.label)}</b><div class="tiny muted">${a.device ? `<span class="dev">${esc(a.device)}</span> ` : ""}${esc(a.context)} · last used ${clock(a.last)}</div></div><b>${mins(a.sec)}</b></div>`).join("")}</div>` : `<div class="muted small">Nothing counted today.</div>`}
    <label class="lbl">Usefulness this week</label><div class="bars">${d.week.slice().reverse().map(w => `<div title="${w.day}: ${w.score === null ? "no screen time" : w.score}"><i style="height:${w.score === null ? 3 : Math.max(3, w.score)}%"></i><span>${new Date(w.day).toLocaleDateString([], { weekday: "narrow" })}</span></div>`).join("")}</div>
    ${d.advice.length ? `<label class="lbl">Suggestions</label><div class="list">${d.advice.map((a, i) => `<div class="item"><div class="grow"><b>${esc(a.title)}</b><div class="muted small">${esc(a.text)}</div></div><button class="btn sm" data-adv="${i}">${a.action === "bonus" ? "Give it" : a.action === "toggle" ? "Turn on" : "Open"}</button></div>`).join("")}</div>` : ""}
    <label class="lbl">Talk about it</label><div class="well">${esc(d.prompt)}</div>
    <div class="tiny muted" style="margin-top:8px">Score: learning and creating count fully, messaging half, watching and games don't.</div>
    <div class="acts"><button class="btn primary" data-close>Done</button></div>`, (sc, close) => {
    activityExtras(k, sc); devicesStrip(k, sc);
    $$("[data-adv]", sc).forEach(b => b.onclick = async () => { const a = d.advice[+b.dataset.adv];
      if (a.action === "routines") { close(); return show("family", "routines"); }
      if (a.action === "limit") { close(); const rules = await api("/api/rules").catch(() => ({ limits: {} })); return limitSheet(k, rules); }
      if (await go(() => api("/api/opal/advice", "POST", { member: k.id, ...a }), "Done")) b.disabled = true; });
  });
}

/* ---- the activity log (both ways) */
async function subLog() {
  const el = $("#sub"); el.innerHTML = `<div class="card empty">Loading…</div>`;
  const d = await api("/api/opal/audit").catch(() => ({ items: [] }));
  el.innerHTML = `<p class="muted small" style="margin:0 0 12px">${meIs("parent") ? "Every rule change, lock and request. Kids see the entries about them too." : "Every change your parents make to your rules shows here, and so do your requests."}</p>
    ${(d.items || []).length ? `<div class="card feed">${d.items.map(i => `<div class="ev"><time>${new Date(i.at * 1000).toLocaleDateString([], { day: "numeric", month: "short" })} ${clock(i.at)}</time><div class="grow">${esc(i.text)}</div></div>`).join("")}</div>` : `<div class="card empty">Nothing yet. Changes to rules, locks and requests will appear here.</div>`}`;
}

/* ---- family time (focus mode) */
function focusSheet() {
  const on = S.focus && S.focus.until > Date.now() / 1000;
  sheet(`<h2>Family time</h2><p class="muted small">Dinner, homework or a film: notifications that can wait are held for everyone until it ends. SOS and safety alerts always come through.</p>
    ${on ? `<p><b>On until ${clock(S.focus.until)}</b></p><div class="acts"><button class="btn" data-close>Keep it on</button><button class="btn primary" id="fend">End now</button></div>` : `<div class="row wrap" id="fm">${[30, 60, 90, 120].map(n => `<button class="chip" data-n="${n}">${n} min</button>`).join("")}</div><div class="acts"><button class="btn" data-close>Cancel</button></div>`}`, (sc, close) => {
    const f = async n => { const r = await go(() => api("/api/opal/focus", "POST", { minutes: n }), n ? "Family time started" : "Family time ended"); if (r) { S.focus = { until: r.until }; close(); focusBar(); } };
    $$("[data-n]", sc).forEach(b => b.onclick = () => f(+b.dataset.n)); const e = $("#fend", sc); if (e) e.onclick = () => f(0);
  });
}
async function loadFocus() { const s = await api("/api/opal/settings").catch(() => null); if (s) S.focus = { until: s.focus_until || 0 }; focusBar(); }
function focusBar() {
  let bar = $("#focusbar"); const on = S.focus && S.focus.until > Date.now() / 1000;
  if (!on) { if (bar) bar.remove(); return; }
  if (!bar) { bar = document.createElement("button"); bar.id = "focusbar"; bar.className = "focusbar"; bar.onclick = focusSheet; document.body.append(bar); }
  bar.innerHTML = `<span class="ic">${I.pause}</span>Family time until ${clock(S.focus.until)}`;
  clearTimeout(focusBar.t); focusBar.t = setTimeout(focusBar, Math.max(5000, (S.focus.until - Date.now() / 1000) * 1000 + 500));
}

/* ---------------------------------------------------------------- 8.3: phone protections, agreement, bounties, check-ins, family tools */
const DROID = () => !!(window.OpalAndroid && window.OpalAndroid.protections);
const droid = (fn, ...a) => { try { return window.OpalAndroid[fn](...a); } catch (e) { return null; } };
const UNKIND_RE = /\b(kill yourself|kys|go die|nobody (likes|wants) you|everyone hates you|you'?re (so )?(ugly|fat|worthless|pathetic|a loser|disgusting|stupid)|shut up|idiot|loser|i hate you)\b/i;
const GUARD_GROUPS = [
  ["Screen and content", [["darkpatterns", "Game-trick badges", "Calm label when a game uses timers, loot boxes or streak pressure"], ["leak", "Personal-info reminders", "Before typing a phone number, address or card into another app"], ["aihomework", "AI homework coach", "During school and study time, AI chat apps send kids to Opal's hint-only helper"], ["links", "Scam-link warnings", "Fake prizes, free Robux / V-Bucks, look-alike sites in messages"], ["tone", "Unkind-message nudges", "A kind note to your child; you hear only if it keeps happening"], ["radar", "Group-chat radar", "Tells you when they're added to a group (never the messages)"], ["livelock", "Going-live lock", "Pauses the \"Go live\" button in social apps until you allow it"], ["adbadge", "Ad labels", "A small note when a post or video is a paid ad"]]],
  ["Habits", [["speedbump", "Scroll speed bump", "A pause card every 20 minutes of feeds and videos"], ["cooldown", "App cool-down", "15 minutes off after a long game or feed before the next one"], ["eyebreak", "20-20-20 eye breaks", "Every 20 minutes: look 20 feet away for 20 seconds"], ["slowfeed", "Slow feed", "Social notifications arrive in 3 digests (12:00, 16:00, 20:00)"], ["dmcurfew", "Night message curfew", "After bedtime: chats and live streams rest; music and books still work"], ["taper", "Bedtime taper", "Last 45 minutes before bed: volume and brightness come down, screen gets warmer"]]],
  ["Body and safety", [["hearing", "Hearing guard", "Turns down an hour of loud headphones"], ["crash", "Crash check", "After a hard impact in a car: 15 seconds to say I'm OK, then SOS"], ["driving", "Driving mode", "Holds notifications when moving fast (passengers tap one button)"], ["dock", "Charging dock check", "Tells you if the phone isn't charging at bedtime"], ["installs", "New-app alerts", "When a new app is installed, with a link to its store page"], ["vault", "Lock-screen medical card", "Medical ID on the lock screen for first responders"], ["steps", "Steps bonus", "10 minutes at 8,000 steps, 10 more at 12,000"], ["audio", "Bedside audio mode", "Kids can black out the screen for stories and music at night"]]]];

async function guardSheet() {
  const d = await go(() => api("/api/opal/guard")); if (!d) return;
  const gd = d.guard, mo = gd.morning, sb = gd.sabbath, sc = gd.school;
  const tg = (k, t, s) => `<label class="tg"><div class="grow"><b>${t}</b><div class="muted small">${s}</div></div><input type="checkbox" data-g="${k}" ${gd[k] ? "checked" : ""}></label>`;
  sheet(`<h2>Phone protections</h2><p class="muted small">These run on your child's Android phone. Screen contents never leave the phone; you only see the app, the time and what kind of thing happened. Your child can see these settings too.</p>
    ${d.freeze_until > Date.now() / 1000 ? `<div class="well">The debate is paused until ${clock(d.freeze_until)}. Changes wait until then.</div>` : ""}
    <label class="lbl">Screen Shield</label><div class="row wrap" id="shl">${[["off", "Off"], ["strict", "Strict (younger kids)"], ["balanced", "Balanced (pre-teens)"], ["high", "High-risk only (teens)"]].map(([k, t]) => `<button class="chip ${gd.shield === k ? "on" : ""}" data-v="${k}">${t}</button>`).join("")}</div>
    <div class="muted small" style="margin-top:6px">Reads on-screen text in games, videos, feeds, browsers and chats; closes the app for 15 seconds on explicit, violent, self-harm, hateful or scam content. Your child can mark a mistake.</div>
    <label class="lbl">Never scan these apps</label><textarea class="field" id="gex" rows="2" placeholder="One app ID per line, e.g. com.google.android.apps.classroom">${esc((gd.exempt || []).join("\n"))}</textarea>
    ${GUARD_GROUPS.map(([h, list]) => `<label class="lbl">${h}</label><div class="toggles">${list.map(x => tg(...x)).join("")}</div>`).join("")}
    <label class="lbl">Schedules</label><div class="toggles">
      <label class="tg"><div class="grow"><b>Morning first</b><div class="muted small">Games and feeds stay locked until a checklist is done or they step outside (daylight sensor), until <input class="field inl" id="mou" type="number" min="5" max="14" value="${mo.until}">:00</div><input class="field" id="moi" value="${esc(mo.items.join(", "))}" placeholder="Brush teeth, Get dressed" style="margin-top:6px"></div><input type="checkbox" id="mon" ${mo.on ? "checked" : ""}></label>
      <label class="tg"><div class="grow"><b>Offline time</b><div class="muted small">Every <select class="field inl" id="sbd">${DAYS.map((x, i) => `<option value="${i}" ${sb.day === i ? "selected" : ""}>${x}</option>`).join("")}</select> from <input class="field inl" id="sbf" type="number" min="0" max="23" value="${sb.from}">:00 to <input class="field inl" id="sbt" type="number" min="1" max="24" value="${sb.to}">:00. Camera, music, maps and calls still work.</div></div><input type="checkbox" id="sbn" ${sb.on ? "checked" : ""}></label>
      <label class="tg"><div class="grow"><b>School hours</b><div class="muted small">Weekdays from <input class="field inl" id="scf" type="time" value="${sc.from}"> to <input class="field inl" id="sct" type="time" value="${sc.to}">: only calls, maps, calculator and school apps.</div></div><input type="checkbox" id="scn" ${sc.on ? "checked" : ""}></label>
    </div>
    ${gd.livelock ? `<div class="well row" style="margin-top:12px"><div class="grow small">${gd.live_until > Date.now() / 1000 ? `Going live is allowed until ${clock(gd.live_until)}.` : "Going live is locked."}</div><button class="btn sm" id="glive">${gd.live_until > Date.now() / 1000 ? "Lock again" : "Allow for 1 hour"}</button></div>` : ""}
    <div class="acts"><button class="btn" data-close>Close</button><button class="btn primary" id="gsave">Save</button></div>`, (s, close) => {
    let shield = gd.shield; pickRow(s, "#shl", b => shield = b.dataset.v);
    const gl = $("#glive", s); if (gl) gl.onclick = async () => { if (await go(() => api("/api/opal/guard", "POST", { live_until: gd.live_until > Date.now() / 1000 ? 0 : 60 }), "Updated")) { close(); guardSheet(); } };
    $("#gsave", s).onclick = async () => {
      const body = { shield, exempt: $("#gex", s).value.split(/\s+/).filter(Boolean),
        morning: { on: $("#mon", s).checked, until: +$("#mou", s).value || 11, items: $("#moi", s).value.split(",").map(x => x.trim()).filter(Boolean) },
        sabbath: { on: $("#sbn", s).checked, day: +$("#sbd", s).value, from: +$("#sbf", s).value, to: +$("#sbt", s).value },
        school: { on: $("#scn", s).checked, days: [0, 1, 2, 3, 4], from: $("#scf", s).value || "08:00", to: $("#sct", s).value || "15:00" } };
      $$("[data-g]", s).forEach(x => body[x.dataset.g] = x.checked);
      if (await go(() => api("/api/opal/guard", "POST", body), "Protections saved")) close();
    };
  });
}

/* ---- parents: waiting proposals, finished bounties, wishes */
async function paintWaiting83(el) {
  if (!el) return;
  const [p, b, w] = await Promise.all([api("/api/opal/proposals").catch(() => ({ proposals: [] })), api("/api/opal/bounties").catch(() => ({ bounties: [] })), api("/api/opal/wishes").catch(() => ({ wishes: [] }))]);
  const rows = [
    ...(p.proposals || []).filter(x => x.status === "open").map(x => ({ who: x.member, t: `proposes ${mins(x.minutes * 60)} a day`, s: x.text, yes: `p:${x.id}` })),
    ...(b.bounties || []).filter(x => x.status === "done").map(x => ({ who: x.taker, t: `finished "${x.title}"`, s: [x.minutes ? `${x.minutes} min` : "", x.cash ? (x.cash / 100).toFixed(2) + " cash" : ""].filter(Boolean).join(" + "), yes: `b:${x.id}` })),
    ...(w.wishes || []).filter(x => x.status === "asked").map(x => ({ who: x.member, t: `still wants ${x.title}`, s: `${x.price.toFixed(2)} · about ${x.hours} hours of jobs · asked after 3 days`, yes: `w:${x.id}` }))];
  if (!rows.length) { el.innerHTML = ""; return; }
  el.innerHTML = `<div class="list" style="margin-top:10px">${rows.map(r => { const k = byId(r.who); return `<div class="item ask"><span>${k ? avatar(k) : ""}</span><div class="grow"><b>${esc(k ? first(k.name) : "")} ${esc(r.t)}</b><div class="muted small">${esc(r.s || "")}</div></div><div class="acts"><button class="btn sm" data-n83="${r.yes}">No</button><button class="btn primary sm" data-y83="${r.yes}">Yes</button></div></div>`; }).join("")}</div>`;
  $$("[data-y83],[data-n83]", el).forEach(btn => btn.onclick = async () => {
    const ok = !!btn.dataset.y83, [t, id] = (btn.dataset.y83 || btn.dataset.n83).split(":");
    const call = t === "p" ? () => api(`/api/opal/proposals/${id}`, "POST", { ok }) : t === "b" ? () => api(`/api/opal/bounties/${id}/${ok ? "pay" : "reject"}`, "POST") : () => api(`/api/opal/wishes/${id}`, "POST", { act: ok ? "yes" : "no" });
    if (await go(call, ok ? "Done" : "Said no")) paintWaiting83(el);
  });
}

/* ---- activity sheet extras: Screen Shield incidents, spotlight, sleep and steps */
async function activityExtras(k, sc) {
  const [inc, sp, h] = await Promise.all([api("/api/opal/incidents").catch(() => ({ incidents: [] })), api(`/api/opal/spotlight?member=${k.id}`).catch(() => ({ spotlight: [] })), api(`/api/opal/health?member=${k.id}`).catch(() => null)]);
  const mine = (inc.incidents || []).filter(i => i.member === k.id).slice(0, 5);
  const box = document.createElement("div");
  box.innerHTML = `${(sp.spotlight || []).length ? `<label class="lbl">Spotlight</label><div class="list">${sp.spotlight.map(s => `<div class="item"><div class="grow"><b>${esc(s.app)}</b><div class="muted small">${esc(s.idea)}</div></div></div>`).join("")}</div>` : ""}
    ${mine.length ? `<label class="lbl">Screen Shield</label><div class="tl">${mine.map(i => `<div><span class="badge b-passive">${esc(i.what)}</span><div class="grow"><b>${esc(i.app)}</b><div class="tiny muted">${new Date(i.at * 1000).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}${i.mistake ? " · they said it was an accidental pop-up" : ""}</div></div></div>`).join("")}</div>` : ""}
    ${h && (h.sleep.length || Object.keys(h.steps).length) ? `<label class="lbl">Sleep and steps</label><div class="well">${h.sleep.length ? `Last night about ${h.sleep[0].hours} h (they need about ${h.need} h). Sleep debt this week: ${h.debt} h. ` : ""}${Object.values(h.steps)[0] ? `Steps today: ${Object.values(h.steps)[0].toLocaleString()}.` : ""}</div>` : ""}`;
  const at = $(".digest", sc); if (at) at.after(box);
}

/* ---- kid: proposal, reflection */
function proposalSheet() {
  sheet(`<h2>Propose a new limit</h2><p class="muted small">Opal writes a fair proposal using your usefulness score and how often you stayed within your limit. A parent says yes or no.</p>
    <label class="lbl">Daily limit you'd like</label><div class="row wrap" id="pm">${[60, 90, 120, 150, 180, 240].map(n => `<button class="chip" data-n="${n}">${mins(n * 60)}</button>`).join("")}</div>
    <label class="lbl">Why?</label><textarea class="field" id="pw" rows="3" maxlength="300" placeholder="e.g. I've finished homework every day this week, and weekends are when I play with friends"></textarea><div id="pout"></div>
    <div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pok">Send</button></div>`, (s, close) => {
    let n = 0; pickRow(s, "#pm", b => n = +b.dataset.n);
    $("#pok", s).onclick = async () => { if (!n) return toast("Pick a limit"); $("#pok", s).disabled = true; const r = await go(() => api("/api/opal/proposals", "POST", { minutes: n, why: $("#pw", s).value })); $("#pok", s).disabled = false; if (r) { $("#pout", s).innerHTML = `<div class="well" style="margin-top:10px"><b>Sent:</b> ${esc(r.text)}</div>`; $("#pok", s).textContent = "Done"; $("#pok", s).onclick = close; } };
  });
}
function reflectSheet() {
  sheet(`<h2>Explain what you learned</h2><p class="muted small">Just finished a lesson or tutorial? Explain it in a couple of sentences (type it, or use your keyboard's microphone). A real explanation earns 10 minutes, once a day.</p>
    <textarea class="field" id="rf" rows="4" maxlength="800" placeholder="What did you learn? What surprised you?"></textarea><div id="rout"></div>
    <div class="acts"><button class="btn" data-close>Close</button><button class="btn primary" id="rok">Send</button></div>`, s => {
    $("#rok", s).onclick = async () => { const r = await go(() => api("/api/opal/reflect", "POST", { text: $("#rf", s).value })); if (r) { $("#rout", s).innerHTML = `<div class="well" style="margin-top:10px">${esc(r.reply)}${r.minutes ? `<br><b>+${r.minutes} minutes in your bank.</b>` : ""}</div>`; if (r.minutes) rain("⭐", 12); } };
  });
}

/* ---- Family → Agreement */
async function subContract() {
  const el = $("#sub"); el.innerHTML = `<div class="card empty">Loading…</div>`;
  const d = await api("/api/opal/contract").catch(() => null); if (!d) return;
  const signed = Object.keys(d.signs || {}).map(Number), me = S.me.id;
  el.innerHTML = `<div class="card"><div class="contract">${esc(d.text)}</div></div>
    <div class="sec-h"><h2>Signed by</h2></div><div class="card"><div class="row wrap">${S.members.map(m => `<span class="chip ${signed.includes(m.id) ? "on" : ""}">${signed.includes(m.id) ? "✓ " : ""}${esc(first(m.name))}</span>`).join("")}</div>
    <div class="muted small" style="margin-top:8px">${d.draft ? "This is a starting point. A parent can change the wording; everyone signs again after a change." : `Last changed ${ago(d.updated)}. Changing the wording asks everyone to sign again.`}</div></div>
    <div class="acts left" style="margin-top:12px">${signed.includes(me) ? "" : `<button class="btn primary" id="csign">I agree and sign</button>`}${meIs("parent") ? `<button class="btn" id="cedit">Edit the wording</button>` : `<button class="btn" id="cprop">Propose a change</button>`}<button class="btn" id="cprint"><span class="ic">${I.print}</span>Print</button></div>`;
  const s = $("#csign"); if (s) s.onclick = async () => { if (await go(() => api("/api/opal/contract", "POST", { sign: true }), "Signed")) subContract(); };
  const e = $("#cedit"); if (e) e.onclick = () => sheet(`<h2>Family tech agreement</h2><textarea class="field" id="ct" rows="14" maxlength="4000">${esc(d.text)}</textarea><div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="cok">Save</button></div>`, (sc, close) => { $("#cok", sc).onclick = async () => { if (await go(() => api("/api/opal/contract", "POST", { text: $("#ct", sc).value }), "Saved; everyone signs again")) { close(); subContract(); } }; });
  const p = $("#cprop"); if (p) p.onclick = () => show("chat");
  $("#cprint").onclick = () => { const w = window.open("", "_blank"); if (w) { w.document.write(`<pre style="font:16px/1.6 Georgia,serif;white-space:pre-wrap;max-width:640px;margin:40px auto">${esc(d.text)}\n\nSigned: ${S.members.filter(m => signed.includes(m.id)).map(m => esc(m.name)).join(", ")}</pre>`); w.print(); } };
}

/* ---- Family → Bounties */
async function subBounties() {
  const el = $("#sub"); el.innerHTML = `<div class="card empty">Loading…</div>`;
  const d = await api("/api/opal/bounties").catch(() => ({ bounties: [] }));
  const st = { open: "Up for grabs", taken: "Being done", done: "Waiting for a parent", paid: "Paid" };
  el.innerHTML = `<p class="muted small" style="margin:0 0 12px">Real-world jobs with a reward in screen minutes or cash. ${meIs("parent") ? "Post one; kids claim it, finish it, and you pay." : "Claim one, do it, then tap Finished."}</p>
    ${meIs("parent") ? `<div class="acts left" style="margin-bottom:12px"><button class="btn primary" id="badd">+ New bounty</button></div>` : ""}
    <div class="list">${(d.bounties || []).map(b => { const k = byId(b.taker); return `<div class="item"><div class="grow"><b>${esc(b.title)}</b><div class="muted small">${[b.minutes ? `${b.minutes} min` : "", b.cash ? (b.cash / 100).toFixed(2) + " cash" : ""].filter(Boolean).join(" + ")} · ${st[b.status]}${k ? " · " + esc(first(k.name)) : ""}</div></div>
      <div class="acts">${b.status === "open" && meIs("child") ? `<button class="btn primary sm" data-ba="claim:${b.id}">Claim</button>` : ""}${b.status === "taken" && b.taker === S.me.id ? `<button class="btn primary sm" data-ba="done:${b.id}">Finished</button>` : ""}${b.status === "done" && meIs("parent") ? `<button class="btn sm" data-ba="reject:${b.id}">Not yet</button><button class="btn primary sm" data-ba="pay:${b.id}">Pay</button>` : ""}${meIs("parent") && b.status !== "paid" ? `<button class="btn sm" data-ba="delete:${b.id}">Remove</button>` : ""}</div></div>`; }).join("") || `<div class="card empty">No bounties yet.</div>`}</div>`;
  $$("[data-ba]").forEach(b => b.onclick = async () => { const [a, id] = b.dataset.ba.split(":"); if (await go(() => api(`/api/opal/bounties/${id}/${a}`, "POST"))) subBounties(); });
  const a = $("#badd"); if (a) a.onclick = () => sheet(`<h2>New bounty</h2><input class="field" id="bt" maxlength="80" placeholder="Walk the dog, practise piano 30 min…"><label class="lbl">Screen minutes</label><input class="field" id="bm" type="number" min="0" max="180" value="20"><label class="lbl">Cash (optional, in cents)</label><input class="field" id="bc" type="number" min="0" value="0"><div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="bok">Post</button></div>`,
    (sc, close) => { $("#bok", sc).onclick = async () => { if (await go(() => api("/api/opal/bounties", "POST", { title: $("#bt", sc).value, minutes: +$("#bm", sc).value, cash: +$("#bc", sc).value }), "Posted")) { close(); subBounties(); } }; });
}

/* ---- Family → Check-in (High / Low / Learned) */
async function subCheckin() {
  const el = $("#sub"); el.innerHTML = `<div class="card empty">Loading…</div>`;
  const d = await api("/api/opal/hll").catch(() => ({ entries: [] }));
  const mine = (d.entries || []).find(e => e.member === S.me.id && e.day === d.today);
  const days = {}; (d.entries || []).forEach(e => (days[e.day] = days[e.day] || []).push(e));
  el.innerHTML = `<div class="card"><h2 style="margin-top:0">Today</h2><p class="muted small">One highlight, one hard thing, one cool thing you learned (online or off). Takes ten seconds.</p>
      <label class="lbl">High</label><input class="field" id="hh" maxlength="200" value="${esc(mine ? mine.high : "")}"><label class="lbl">Low</label><input class="field" id="hl" maxlength="200" value="${esc(mine ? mine.low : "")}"><label class="lbl">Learned</label><input class="field" id="hn" maxlength="200" value="${esc(mine ? mine.learned : "")}">
      <div class="acts left"><button class="btn primary" id="hok">${mine ? "Update" : "Share with the family"}</button></div></div>
    ${Object.entries(days).slice(0, 7).map(([day, es]) => `<div class="sec-h"><h2>${new Date(day).toLocaleDateString([], { weekday: "long", day: "numeric", month: "short" })}</h2></div><div class="list">${es.map(e => { const k = byId(e.member); return `<div class="item hll"><span>${k ? avatar(k) : ""}</span><div class="grow"><b>${esc(k ? first(k.name) : "")}</b>${HLL_ROWS(e)}</div></div>`; }).join("")}</div>`).join("")}`;
  $("#hok").onclick = async () => { if (await go(() => api("/api/opal/hll", "POST", { high: $("#hh").value, low: $("#hl").value, learned: $("#hn").value }), "Shared")) subCheckin(); };
}
const HLL_ROWS = e => [["High", e.high], ["Low", e.low], ["Learned", e.learned]].filter(x => x[1]).map(([t, v]) => `<div class="small"><span class="muted">${t}:</span> ${esc(v)}</div>`).join("");

/* ---- Family → Watch list */
async function subQueue() {
  const el = $("#sub");
  const d = await api("/api/opal/queue").catch(() => ({ items: [] }));
  el.innerHTML = `<p class="muted small" style="margin:0 0 12px">Videos, articles and podcasts to watch or talk about together, maybe over dinner.</p>
    <form class="row" id="qf"><input class="field grow" id="qu" placeholder="Paste a link or type a title"><button class="btn primary">Add</button></form>
    <div class="list" style="margin-top:12px">${(d.items || []).map(i => { const k = byId(i.by); return `<div class="item ${i.done ? "done" : ""}"><input type="checkbox" data-qd="${i.id}" ${i.done ? "checked" : ""}><div class="grow">${i.url ? `<a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a>` : `<b>${esc(i.title)}</b>`}<div class="tiny muted">${k ? "Added by " + esc(first(k.name)) + " · " : ""}${ago(i.at)}</div></div><button class="btn sm" data-qx="${i.id}">Remove</button></div>`; }).join("") || `<div class="card empty">Nothing saved yet.</div>`}</div>`;
  $("#qf").onsubmit = async e => { e.preventDefault(); const v = $("#qu").value.trim(); if (!v) return; await go(() => api("/api/opal/queue", "POST", /^https?:|\.\w{2,}\//.test(v) || /^[\w-]+\.\w{2,}/.test(v) ? { url: v } : { title: v })); subQueue(); };
  $$("[data-qd]").forEach(x => x.onchange = () => api(`/api/opal/queue/${x.dataset.qd}`, "POST", { done: x.checked }).then(subQueue));
  $$("[data-qx]").forEach(x => x.onclick = () => api(`/api/opal/queue/${x.dataset.qx}`, "POST", { delete: true }).then(subQueue));
}

/* ---- Family → Tools */
const RESETS = [["YouTube", "Library → History → Clear all watch history, then pause watch history for a fresh feed. Tap ⋮ → Not interested on anything unwanted.", "https://myactivity.google.com/product/youtube"],
  ["TikTok", "Profile → ☰ → Settings → Content preferences → Refresh your For You feed. Add filter keywords for topics you don't want.", ""],
  ["Instagram", "Settings → Suggested content → Reset suggested content. Mark posts Not interested.", ""],
  ["Google search", "Delete search history and turn on SafeSearch.", "https://myactivity.google.com/"]];
async function subTools() {
  const el = $("#sub"); const kids = S.members.filter(m => m.role === "child"), par = meIs("parent");
  el.innerHTML = `<div class="tools">
    ${DROID() ? `<div class="card"><h2>This phone</h2><div id="ph83"></div></div>` : ""}
    <div class="card"><h2>Check a claim</h2><p class="muted small">Saw something wild online? Opal explains in plain words whether it holds up, and how to check things like it.</p><textarea class="field" id="clt" rows="2" maxlength="600" placeholder="Paste the claim"></textarea><div class="acts left"><button class="btn primary" id="clok">Check</button></div><div id="clout" class="tutor"></div></div>
    <div class="card"><h2>Study together</h2><p class="muted small">A shared silent timer: games and feeds pause on every phone in the session until it ends.</p><div class="row wrap" id="cwm">${S.members.map(m => `<button class="chip ${m.id === S.me.id ? "on" : ""}" data-m="${m.id}">${esc(first(m.name))}</button>`).join("")}</div><div class="acts left">${[25, 45, 60].map(n => `<button class="btn" data-cw="${n}">${n} min</button>`).join("")}<button class="btn" data-cw="0">End</button></div></div>
    <div class="card"><h2>Pause the debate</h2><p class="muted small">Arguing about screen time? Anyone can freeze rule changes for 2 hours so everyone can cool down.</p><div class="acts left"><button class="btn" id="frz"><span class="ic">${I.pause}</span>Pause rule changes</button></div></div>
    <div class="card"><h2>Wishlist</h2><p class="muted small">Want a skin, game or gadget? Add it here. After 3 days of thinking it over you can ask. Prices show in hours of jobs.</p><div id="wl"></div></div>
    <div class="card"><h2>Play together</h2><p class="muted small">Co-op games picked from what ${par ? "your kids" : "you"} already play.</p><div class="row wrap">${(par ? kids : [S.me]).map(k => `<button class="chip" data-cp="${k.id}">${esc(first(k.name))}</button>`).join("")}</div><div id="cpo"></div></div>
    <div class="card"><h2>Money jars</h2><p class="muted small">Spend, Save and Give. New money splits by your own percentages.</p>${par ? `<div class="row wrap" id="jk">${kids.map((k, i) => `<button class="chip ${i ? "" : "on"}" data-k="${k.id}">${esc(first(k.name))}</button>`).join("")}</div>` : ""}<div id="jars84" style="margin-top:8px"></div></div>
    <div class="card"><h2>Focus video</h2><p class="muted small">Paste a YouTube link for school or a tutorial: just that video, with no feed or autoplay next to it.</p><div class="row"><input class="field grow" id="fvu" placeholder="https://youtube.com/watch?v=…"><button class="btn primary" id="fvgo">Play</button></div><div id="fvbox" style="margin-top:8px"></div></div>
    <div class="card"><h2>Reset a feed</h2><p class="muted small">When a feed turns toxic or repetitive, these reset what the app recommends.</p><div class="list">${RESETS.map(([n, t, u]) => `<div class="item"><div class="grow"><b>${n}</b><div class="muted small">${t}</div></div>${u ? `<a class="btn sm" href="${u}" target="_blank" rel="noopener">Open</a>` : ""}</div>`).join("")}</div></div>
    ${par ? `<div class="card"><h2>Fair limits by age</h2><div id="tiers"></div></div>
    <div class="card"><h2>Travel and exam presets</h2><div id="pres"></div></div>
    <div class="card"><h2>Trusted-adult arrival link</h2><p class="muted small">For a carpool, practice or sleepover: a link that shows only arrivals and departures at your saved places, for a few hours. No live location, no account needed.</p><div class="row wrap" id="wk">${kids.map((k, i) => `<button class="chip ${i ? "" : "on"}" data-k="${k.id}">${esc(first(k.name))}</button>`).join("")}</div><input class="field" id="wlab" placeholder="Who is it for? e.g. Coach Sam" style="margin-top:8px"><div class="acts left">${[2, 4, 12, 24].map(h => `<button class="btn" data-wh="${h}">${h} h</button>`).join("")}</div><div id="wout"></div></div>
    <div class="card"><h2>Grandparents and mentors</h2><p class="muted small">A link for a grandparent, aunt or coach: they can send a note or gift up to 30 minutes a week. They can't see locations, messages or rules.</p><div id="fr84"></div></div>
    <div class="card"><h2>Digital footprint check</h2><p class="muted small">A guided look at what strangers can find about your child, and a privacy checklist to go through together.</p><div id="fp84"></div></div>
    <div class="card"><h2>Free-trial reminders</h2><p class="muted small">Add a trial and Opal reminds you 2 days before it starts charging.</p><div id="tri"></div></div>` : ""}
    <div class="card"><h2>Your data</h2><p class="muted small">Download your streaks, earned minutes, check-ins and the log about you as a file. Yours to keep, for example when you're old enough to manage things yourself.</p><div class="acts left"><button class="btn" id="exp"><span class="ic">${I.download}</span>Download my data</button></div></div>
  </div>`;
  $("#clok").onclick = async () => { const t = $("#clt").value.trim(); if (!t) return; $("#clout").textContent = "Checking…"; const r = await go(() => api("/api/opal/claim", "POST", { text: t })); $("#clout").textContent = r ? r.answer : ""; };
  let cw = [S.me.id]; $$("#cwm button").forEach(b => b.onclick = () => { const id = +b.dataset.m; cw = cw.includes(id) ? cw.filter(x => x !== id) : [...cw, id]; b.classList.toggle("on", cw.includes(id)); });
  $$("[data-cw]").forEach(b => b.onclick = () => go(() => api("/api/opal/cowork", "POST", { minutes: +b.dataset.cw, members: cw }), +b.dataset.cw ? "Study session started" : "Ended"));
  $("#frz").onclick = async () => { const r = await go(() => api("/api/opal/freeze", "POST")); if (r) toast(r.until ? `Paused until ${clock(r.until)}` : "Pause ended"); };
  $$("[data-cp]").forEach(b => b.onclick = async () => { $("#cpo").innerHTML = `<div class="muted small">Thinking…</div>`; const r = await go(() => api(`/api/opal/coplay?member=${b.dataset.cp}`)); if (r) $("#cpo").innerHTML = `<div class="list" style="margin-top:8px">${r.ideas.map(i => `<div class="item"><div class="grow"><b>${esc(i.game)}</b><div class="muted small">${esc(i.why)}</div></div></div>`).join("")}</div>`; });
  $("#exp").onclick = async () => { const r = await fetch("/api/opal/export", { headers: { Authorization: "Bearer " + S.token } }); const blob = await r.blob(); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `opal-${first(S.me.name).toLowerCase()}.json`; a.click(); };
  paintWishes(); if (DROID()) paintPhone(); wireFocus84(el);
  if (par && kids.length) { let jk = kids[0]; pickRow(el, "#jk", b => { jk = byId(+b.dataset.k); paintJars84($("#jars84"), jk); }); paintJars84($("#jars84"), jk); } else if (!par) paintJars84($("#jars84"), S.me); else $("#jars84").innerHTML = `<div class="muted small">Add a child first.</div>`;
  if (par) { paintFriends84($("#fr84")); wireFootprint84($("#fp84")); }
  if (par) { paintTiers(); paintPresets(); paintTrials();
    let wk = kids[0] && kids[0].id; pickRow(el, "#wk", b => wk = +b.dataset.k);
    $$("[data-wh]").forEach(b => b.onclick = async () => { const r = await go(() => api("/api/opal/watch", "POST", { member: wk, hours: +b.dataset.wh, label: $("#wlab").value })); if (r) { $("#wout").innerHTML = `<div class="well" style="margin-top:8px;word-break:break-all">${esc(r.url)}</div><div class="acts left"><button class="btn sm" id="wcopy">Copy link</button>${navigator.share ? `<button class="btn sm" id="wshare">Share</button>` : ""}</div>`; $("#wcopy").onclick = () => navigator.clipboard.writeText(r.url).then(() => toast("Copied")); const sh = $("#wshare"); if (sh) sh.onclick = () => navigator.share({ url: r.url, title: "Arrivals" }).catch(() => { }); } }); }
}
async function paintWishes() {
  const el = $("#wl"); if (!el) return;
  const d = await api("/api/opal/wishes").catch(() => ({ wishes: [] }));
  const now = Date.now() / 1000;
  el.innerHTML = `<div class="list">${(d.wishes || []).map(w => { const k = byId(w.member); return `<div class="item"><div class="grow"><b>${esc(w.title)}</b><div class="muted small">${w.price.toFixed(2)} = about ${w.hours} hours of jobs${meIs("parent") && k ? " · " + esc(first(k.name)) : ""} · ${w.status === "wait" ? (now < w.ready_at ? `can ask ${new Date(w.ready_at * 1000).toLocaleDateString([], { weekday: "long" })}` : "ready to ask") : w.status === "asked" ? "asked" : w.status === "yes" ? "yes!" : "not this time"}</div></div>
    <div class="acts">${w.status === "wait" && w.member === S.me.id && now >= w.ready_at ? `<button class="btn primary sm" data-wa="ask:${w.id}">Ask now</button>` : ""}<button class="btn sm" data-wa="drop:${w.id}">Remove</button></div></div>`; }).join("")}</div>
    ${meIs("child") ? `<form class="row" id="wf" style="margin-top:8px"><input class="field grow" id="wt" placeholder="What is it?"><input class="field" id="wp" type="number" step="0.01" min="0" placeholder="Price" style="max-width:110px"><button class="btn">Add</button></form>` : `<div class="row" style="margin-top:8px"><span class="muted small grow">One hour of jobs is worth</span><input class="field" id="wr" type="number" step="0.5" min="0.5" value="${d.rate}" style="max-width:90px"><button class="btn sm" id="wrs">Save</button></div>`}`;
  $$("[data-wa]", el).forEach(b => b.onclick = async () => { const [act, id] = b.dataset.wa.split(":"); if (await go(() => api(`/api/opal/wishes/${id}`, "POST", { act }))) paintWishes(); });
  const f = $("#wf"); if (f) f.onsubmit = async e => { e.preventDefault(); if (await go(() => api("/api/opal/wishes", "POST", { title: $("#wt").value, price: $("#wp").value }), "Added. Think it over for 3 days")) paintWishes(); };
  const r = $("#wrs"); if (r) r.onclick = async () => { if (await go(() => api("/api/opal/wishes", "POST", { rate: +$("#wr").value }), "Saved")) paintWishes(); };
}
async function paintTiers() {
  const d = await api("/api/opal/tiers").catch(() => null); if (!d || !$("#tiers")) return;
  $("#tiers").innerHTML = `<p class="muted small">${esc(d.note)}</p><table class="tbl"><tr><th>Ages</th><th>Daily base</th></tr>${d.tiers.map(t => `<tr><td>${t.ages}</td><td>${mins(t.minutes * 60)}</td></tr>`).join("")}</table>
    <div class="list" style="margin-top:10px">${d.kids.map(k => `<div class="item"><div class="grow"><b>${esc(first(k.name))}</b><div class="muted small">${k.age !== null ? "Age " + k.age + " · " : "Add a birthday in Profiles · "}${k.tier}: ${mins(k.suggested * 60)} suggested · now ${k.limit ? mins(k.limit * 60) : "no limit"}</div></div></div>`).join("")}</div>
    <div class="acts left"><button class="btn" id="tap">Use age limits for everyone</button></div>`;
  $("#tap").onclick = async () => { if (await ask("Use age limits?", "Every child's daily limit is set from their age group.", "Apply") && await go(() => api("/api/opal/tiers", "POST"), "Limits updated")) paintTiers(); };
}
async function paintPresets() {
  const d = await api("/api/opal/presets").catch(() => null); if (!d || !$("#pres")) return;
  $("#pres").innerHTML = `${d.active ? `<div class="well"><b>${esc(d.active.name)}</b> is on until ${new Date(d.active.until * 1000).toLocaleDateString([], { weekday: "long", day: "numeric", month: "short" })}. <button class="btn sm" id="poff">Switch off</button></div>` : ""}
    <div class="list">${d.presets.map(p => `<div class="item"><div class="grow"><b>${esc(p.name)}</b><div class="muted small">${esc(p.text)} (${p.change > 0 ? "+" : ""}${p.change} min a day)</div></div><select class="field inl" data-pd="${p.key}">${[1, 2, 3, 5, 7, 14].map(n => `<option value="${n}" ${n === 3 ? "selected" : ""}>${n} day${n > 1 ? "s" : ""}</option>`).join("")}</select><button class="btn sm" data-pk="${p.key}">Start</button></div>`).join("")}</div>`;
  $$("[data-pk]").forEach(b => b.onclick = async () => { if (await go(() => api("/api/opal/preset", "POST", { key: b.dataset.pk, days: +$(`[data-pd="${b.dataset.pk}"]`).value }), "Preset on")) paintPresets(); });
  const o = $("#poff"); if (o) o.onclick = async () => { if (await go(() => api("/api/opal/preset", "POST", { key: null }), "Back to normal")) paintPresets(); };
}
async function paintTrials() {
  const d = await api("/api/opal/trials").catch(() => ({ trials: [] })); const el = $("#tri"); if (!el) return;
  el.innerHTML = `<div class="list">${(d.trials || []).map(t => `<div class="item"><div class="grow"><b>${esc(t.name)}</b><div class="muted small">Ends ${new Date(t.ends * 1000).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}${t.price ? " · then " + esc(t.price) : ""}</div></div><button class="btn sm" data-tx="${t.id}">Remove</button></div>`).join("")}</div>
    <form class="row wrap" id="tf" style="margin-top:8px"><input class="field grow" id="tn" placeholder="App or service"><input class="field" id="td" type="date" style="max-width:160px"><input class="field" id="tp" placeholder="Price after" style="max-width:120px"><button class="btn">Add</button></form>`;
  $$("[data-tx]", el).forEach(b => b.onclick = () => api(`/api/opal/trials/${b.dataset.tx}`, "DELETE").then(paintTrials));
  $("#tf").onsubmit = async e => { e.preventDefault(); const dd = $("#td").value; if (!dd) return toast("When does it end?"); if (await go(() => api("/api/opal/trials", "POST", { name: $("#tn").value, ends: new Date(dd + "T09:00").getTime() / 1000, price: $("#tp").value }), "Reminder set")) paintTrials(); };
}

/* ---- this phone (Android app only): setup, pass the phone, permission audit */
function paintPhone() {
  const el = $("#ph83"); if (!el) return;
  let p = {}; try { p = JSON.parse(droid("protections") || "{}"); } catch (e) { }
  const row = (on, t, s, fn) => `<div class="item"><span class="dot ${on ? "ok" : ""}"></span><div class="grow"><b>${t}</b><div class="muted small">${s}</div></div>${on ? `<span class="muted small">On</span>` : `<button class="btn sm" data-ph="${fn}">Turn on</button>`}</div>`;
  el.innerHTML = meIs("child") ? `<p class="muted small">What your parents switched on works only after these are allowed on this phone. You can read what each one does in Android settings.</p><div class="list">
      ${row(p.usage, "Usage access", "Lets Opal see which app is open (for limits and breaks)", "openUsage")}${row(p.overlay, "Display over other apps", "For break cards and the lock screen", "openOverlay")}
      ${row(p.shield, "Screen Shield", "Accessibility: reads on-screen text on this phone only, never uploaded", "openShield")}${row(p.listener, "Notification access", "For digests, unkind-message nudges and scam-link warnings", "openListener")}
      ${row(p.writeSettings, "Modify system settings", "For dimming the screen before bed", "openWriteSettings")}${row(p.steps, "Physical activity", "For the steps bonus", "askSteps")}</div>
    <div class="sec-h"><h2>Pass the phone</h2></div><p class="muted small">Lending your phone to a younger brother or sister? Pick one app; everything else stays locked, and it doesn't count as your screen time.</p>
    ${p.guest ? `<div class="well">Guest mode until ${clock(p.guestUntil / 1000)} <button class="btn sm" id="gend">End now</button></div>` : `<div class="row"><select class="field grow" id="gapp"></select><select class="field" id="gmin" style="max-width:110px"><option>10</option><option selected>20</option><option>30</option></select><button class="btn primary" id="gstart">Start</button></div>`}
    ${p.audio !== false ? `<div class="sec-h"><h2>Bedside audio</h2></div><p class="muted small">Listening to a story or music in bed? Black out the screen so no light keeps you awake. Hold anywhere to leave.</p><div class="acts left"><button class="btn" id="aud84">Start audio mode</button></div>` : ""}` :
    `<p class="muted small">You're a parent on this phone, so protections don't run here. Check which apps can use the location, microphone or camera:</p><div class="acts left"><button class="btn" id="paud">Check app permissions</button></div><div id="paudo"></div>`;
  $$("[data-ph]", el).forEach(b => b.onclick = () => { droid(b.dataset.ph); setTimeout(paintPhone, 4000); });
  const au = $("#aud84"); if (au) au.onclick = () => { if (!p.overlay) return toast("Turn on Display over other apps first"); droid("startAudioMode"); };
  const sel = $("#gapp"); if (sel) { let apps = []; try { apps = JSON.parse(droid("apps") || "[]"); } catch (e) { } sel.innerHTML = apps.map(a => `<option value="${esc(a.pkg)}">${esc(a.label)}</option>`).join(""); }
  const gs = $("#gstart"); if (gs) gs.onclick = () => { droid("startGuest", $("#gapp").value, +$("#gmin").value); setTimeout(paintPhone, 800); };
  const ge = $("#gend"); if (ge) ge.onclick = () => { droid("stopGuest"); paintPhone(); };
  const pa = $("#paud"); if (pa) pa.onclick = () => { let a = []; try { a = JSON.parse(droid("permissionAudit") || "[]"); } catch (e) { } $("#paudo").innerHTML = `<div class="list" style="margin-top:8px">${a.map(x => `<div class="item"><div class="grow"><b>${esc(x.label)}</b><div class="muted small">${x.perms.map(esc).join(", ")}</div></div><button class="btn sm" data-aps="${esc(x.pkg)}">Manage</button></div>`).join("") || `<div class="muted small">No apps with those permissions.</div>`}</div>`; $$("[data-aps]").forEach(b => b.onclick = () => droid("openAppSettings", b.dataset.aps)); };
}

/* ---- linked devices: one child, every screen */
async function devicesStrip(k, sc) {
  const d = await api(`/api/opal/devices?member=${k.id}`).catch(() => null); if (!d || !d.devices.length) return;
  const el = document.createElement("div");
  el.innerHTML = `<label class="lbl">Linked devices</label><div class="row wrap">${d.devices.map(x => `<span class="pill ${x.status === "Active now" ? "live" : ""}">${esc(x.name)} · ${x.status}${x.battery >= 0 ? " · " + x.battery + "%" : ""}</span>`).join("")}</div>
    ${Object.keys(d.today).length > 1 ? `<div class="tiny muted" style="margin-top:6px">Today: ${Object.entries(d.today).map(([n, sec]) => `${esc(n)} ${mins(sec)}`).join(" + ")} = ${mins(d.total)}, all from one daily allowance.</div>` : ""}`;
  const h = $(".row", sc); if (h) h.after(el);
}

/* ---- chat: pause and rethink before sending something unkind */
async function rethink(t) {
  if (!UNKIND_RE.test(t)) return true;
  return ask("Pause and rethink?", "This might hurt someone's feelings. You can still send it, but maybe say how you feel instead?", "Send anyway");
}

/* ================================================================ 8.4: jars, family friends, focus video, footprint, ring */
const JAR_NAMES = { spend: ["Spend", "For now"], save: ["Save", "For later"], give: ["Give", "For others"] };
const money = c => (c / 100).toFixed(2);

async function paintJars84(el, kid) {
  if (!el || !kid) return;
  const d = await api(`/api/opal/jars?member=${kid.id}`).catch(() => null); if (!d) { el.innerHTML = ""; return; }
  const par = meIs("parent"), c = d.cents, goal = d.goal;
  el.innerHTML = `<div class="jars">${Object.keys(JAR_NAMES).map(k => `<div class="jar"><div class="tiny muted">${JAR_NAMES[k][1]}</div><b>${money(c[k])}</b><div class="small">${JAR_NAMES[k][0]} · ${d.split[k]}%</div></div>`).join("")}</div>
    ${goal ? `<div class="well" style="margin-top:8px"><b>Saving for ${esc(goal.title)}</b><div class="bar"><i style="width:${Math.min(100, goal.cents ? c.save / goal.cents * 100 : 0)}%"></i></div><div class="tiny muted">${money(c.save)} of ${money(goal.cents)}</div></div>` : ""}
    <div class="acts left" style="flex-wrap:wrap">${par ? `<button class="btn primary sm" data-j="add">Add money</button><button class="btn sm" data-j="payout">Pay out</button>` : ""}<button class="btn sm" data-j="move">Move between jars</button><button class="btn sm" data-j="split">Change split</button><button class="btn sm" data-j="goal">Savings goal</button></div>
    ${d.history.length ? `<div class="feed" style="margin-top:8px">${d.history.slice(0, 6).map(h => `<div class="ev"><time>${clock(h.at)}</time><div class="grow">${esc(h.text)}${h.cents ? ` · ${h.cents > 0 ? "+" : ""}${money(h.cents)}` : ""}</div></div>`).join("")}</div>` : ""}`;
  const post = async (body, msg) => { if (await go(() => api("/api/opal/jars", "POST", { member: kid.id, ...body }), msg)) paintJars84(el, kid); };
  const jarSel = id => `<select class="field" id="${id}">${Object.keys(JAR_NAMES).map(k => `<option value="${k}">${JAR_NAMES[k][0]}</option>`).join("")}</select>`;
  $$("[data-j]", el).forEach(b => b.onclick = () => {
    const a = b.dataset.j;
    if (a === "add") sheet(`<h2>Add to ${esc(first(kid.name))}'s jars</h2><p class="muted small">Split ${d.split.spend}% Spend, ${d.split.save}% Save, ${d.split.give}% Give.</p><input class="field" id="ja" type="number" min="0.01" step="0.01" placeholder="Amount"><input class="field" id="jw" placeholder="What for? e.g. Weekly allowance" style="margin-top:8px"><div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="jok">Add</button></div>`,
      (s, close) => $("#jok", s).onclick = () => { close(); post({ act: "add", amount: +$("#ja", s).value, why: $("#jw", s).value }, "Added"); });
    if (a === "payout") sheet(`<h2>Pay out</h2><p class="muted small">Mark money as handed over or spent.</p>${jarSel("jj")}<input class="field" id="ja" type="number" min="0.01" step="0.01" placeholder="Amount" style="margin-top:8px"><input class="field" id="jw" placeholder="What for?" style="margin-top:8px"><div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="jok">Pay out</button></div>`,
      (s, close) => $("#jok", s).onclick = () => { close(); post({ act: "payout", jar: $("#jj", s).value, amount: +$("#ja", s).value, why: $("#jw", s).value }, "Paid out"); });
    if (a === "move") sheet(`<h2>Move money</h2><div class="row">${jarSel("jf")}<span>to</span>${jarSel("jt")}</div><input class="field" id="ja" type="number" min="0.01" step="0.01" placeholder="Amount" style="margin-top:8px">${par ? "" : `<label class="tg" style="margin-top:8px"><div class="grow small">I'm sure about taking money out of Save</div><input type="checkbox" id="jsure"></label>`}<div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="jok">Move</button></div>`,
      (s, close) => { $("#jt", s).value = "save"; $("#jok", s).onclick = () => { close(); post({ act: "move", from: $("#jf", s).value, to: $("#jt", s).value, amount: +$("#ja", s).value, sure: !!($("#jsure", s) || {}).checked }, "Moved"); }; });
    if (a === "split") sheet(`<h2>How new money splits</h2><p class="muted small">The three need to add up to 100%.</p>${Object.keys(JAR_NAMES).map(k => `<label class="tg"><div class="grow"><b>${JAR_NAMES[k][0]}</b></div><input class="field inl" type="number" min="0" max="100" data-sp="${k}" value="${d.split[k]}">%</label>`).join("")}<div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="jok">Save</button></div>`,
      (s, close) => $("#jok", s).onclick = () => { const body = { act: "split" }; $$("[data-sp]", s).forEach(x => body[x.dataset.sp] = +x.value); close(); post(body, "Split saved"); });
    if (a === "goal") sheet(`<h2>Savings goal</h2><input class="field" id="jg" placeholder="What are you saving for?" value="${esc(goal ? goal.title : "")}"><input class="field" id="ja" type="number" min="1" step="0.01" placeholder="How much it costs" value="${goal ? money(goal.cents) : ""}" style="margin-top:8px"><div class="acts"><button class="btn" data-close>Cancel</button>${goal ? `<button class="btn" id="jclr">Remove goal</button>` : ""}<button class="btn primary" id="jok">Save</button></div>`,
      (s, close) => { $("#jok", s).onclick = () => { close(); post({ act: "goal", title: $("#jg", s).value, amount: +$("#ja", s).value }, "Goal saved"); }; const c2 = $("#jclr", s); if (c2) c2.onclick = () => { close(); post({ act: "goal" }, "Goal removed"); }; });
  });
}

async function paintFriends84(el) {
  if (!el) return;
  const kids = S.members.filter(m => m.role === "child");
  const d = await api("/api/opal/friends").catch(() => ({ friends: [] }));
  el.innerHTML = `${d.friends.length ? `<div class="list">${d.friends.map(f => { const k = byId(f.member); return `<div class="item"><div class="grow"><b>${esc(f.name)}</b><div class="muted small">for ${esc(k ? first(k.name) : "")} · ${f.gifts} sent</div></div><button class="btn sm" data-fdel="${f.id}">Turn off</button></div>`; }).join("")}</div>` : ""}
    <div class="row wrap" id="fk" style="margin-top:8px">${kids.map((k, i) => `<button class="chip ${i ? "" : "on"}" data-k="${k.id}">${esc(first(k.name))}</button>`).join("")}</div>
    <div class="row" style="margin-top:8px"><input class="field grow" id="fname" maxlength="40" placeholder="Who is it for? e.g. Grandma Rose"><button class="btn primary" id="fadd">Make link</button></div><div id="fout"></div>`;
  let fk = kids[0] && kids[0].id; pickRow(el, "#fk", b => fk = +b.dataset.k);
  $("#fadd", el).onclick = async () => {
    const r = await go(() => api("/api/opal/friends", "POST", { member: fk, name: $("#fname", el).value })); if (!r) return;
    $("#fout", el).innerHTML = `<div class="well" style="margin-top:8px;word-break:break-all">${esc(r.url)}</div><div class="acts left"><button class="btn sm" id="fcopy">Copy link</button>${navigator.share ? `<button class="btn sm" id="fshare">Share</button>` : ""}</div>`;
    $("#fcopy", el).onclick = () => navigator.clipboard.writeText(r.url).then(() => toast("Copied"));
    const sh = $("#fshare", el); if (sh) sh.onclick = () => navigator.share({ url: r.url, title: "Send a note" }).catch(() => { });
    setTimeout(() => paintFriends84(el), 30000);
  };
  $$("[data-fdel]", el).forEach(b => b.onclick = async () => { if (await go(() => api(`/api/opal/friends/${b.dataset.fdel}`, "DELETE"), "Link turned off")) paintFriends84(el); });
}

/* Focus player: one video, no recommendations around it, no autoplay into the next one. */
function ytId(u) { const m = String(u).match(/(?:youtu\.be\/|v=|embed\/|shorts\/|live\/)([\w-]{11})/); return m ? m[1] : /^[\w-]{11}$/.test(u.trim()) ? u.trim() : ""; }
function wireFocus84(el) {
  if (!el) return;
  $("#fvgo", el).onclick = () => {
    const id = ytId($("#fvu", el).value); if (!id) return toast("That doesn't look like a YouTube link");
    $("#fvbox", el).innerHTML = `<div class="fv"><iframe src="https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1&playsinline=1&iv_load_policy=3" title="Focus video" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div><div class="tiny muted" style="margin-top:6px">No feed, comments or autoplay next to it. When it ends, that's it.</div>`;
  };
}

const FOOTPRINT = [["Search their name", "In quotes, with your town or school. Look at the first two pages and Images.", n => `https://www.google.com/search?q=${encodeURIComponent('"' + n + '"')}`],
  ["Search their usernames", "Gamertags and handles are often easier to find than real names.", null],
  ["Check for leaked emails", "See if their email appeared in a data breach, then change those passwords.", () => "https://haveibeenpwned.com/"],
  ["Remove results about them", "Google can remove search results showing a minor's photos, phone number or address.", () => "https://support.google.com/websearch/answer/10949130"]];
const PRIVACY84 = ["Accounts set to private (Instagram, TikTok, Snapchat)", "Snap Map in Ghost Mode", "No school name, team or street in bios", "Location tags off on posts", "Old accounts they no longer use deleted", "Profile photo doesn't show the school uniform or house number", "Two-step sign-in on email and game accounts"];
function wireFootprint84(el) {
  if (!el) return;
  const done = JSON.parse(localStorage.getItem("opal-fp") || "[]");
  el.innerHTML = `<input class="field" id="fpn" placeholder="Their name (stays on this device)"><div class="list" style="margin-top:8px">${FOOTPRINT.map(([t, s, u], i) => `<div class="item"><div class="grow"><b>${t}</b><div class="muted small">${s}</div></div>${u ? `<button class="btn sm" data-fp="${i}">Open</button>` : ""}</div>`).join("")}</div>
    <label class="lbl">Privacy checklist</label><div class="toggles">${PRIVACY84.map((t, i) => `<label class="tg"><div class="grow small">${t}</div><input type="checkbox" data-pv="${i}" ${done.includes(i) ? "checked" : ""}></label>`).join("")}</div>
    <div class="tiny muted" id="fps" style="margin-top:6px"></div>`;
  const score = () => { const n = $$("[data-pv]:checked", el).length; $("#fps", el).textContent = `${n} of ${PRIVACY84.length} done. Do this together with your child: it works better than doing it for them.`; };
  $$("[data-fp]", el).forEach(b => b.onclick = () => { const n = $("#fpn", el).value.trim(), [, , u] = FOOTPRINT[+b.dataset.fp]; if (!n && +b.dataset.fp === 0) return toast("Type their name first"); window.open(u(n), "_blank", "noopener"); });
  $$("[data-pv]", el).forEach(x => x.onchange = () => { localStorage.setItem("opal-fp", JSON.stringify($$("[data-pv]:checked", el).map(y => +y.dataset.pv))); score(); });
  score();
}

function ringSheet(m) {
  sheet(`<h2>Ring ${m.id === S.me.id ? "my phone" : esc(first(m.name)) + "'s phone"}</h2><p class="muted small">It rings loudly even on silent, with your note on the lock screen, until someone taps Found it.</p>
    <input class="field" id="rnote" maxlength="120" placeholder="Note on the lock screen, e.g. Call Mum, dinner's ready"><div class="acts"><button class="btn" data-close>Cancel</button><button class="btn primary" id="rok">Ring now</button></div>`,
    (s, close) => $("#rok", s).onclick = async () => { if (await go(() => api(`/api/members/${m.id}/ring`, "POST", { note: $("#rnote", s).value }), "Ringing")) close(); });
}

/* ================================================================ 9.0 "Soft Tactile": floating dock, top bar, Overview / Activity / Controls / Safety / Co-Pilot */
I.sliders = '<svg viewBox="0 0 24 24"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/></svg>';
I.pulse = '<svg viewBox="0 0 24 24"><path d="M3 12h4l2.5-6 4 12 2.5-6H21"/></svg>';
I.shield = '<svg viewBox="0 0 24 24"><path d="M12 3 4.5 6v5.5c0 4.7 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.8 7.5-9.5V6z"/></svg>';
I.chev = '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>';
I.phone = '<svg viewBox="0 0 24 24"><rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/></svg>';
I.tablet = '<svg viewBox="0 0 24 24"><rect x="4.5" y="3" width="15" height="18" rx="2.5"/><path d="M11 18h2"/></svg>';

const DOCK = () => [["home", "Overview", I.home], ["activity", "Activity", I.pulse], ["copilot", "Co-Pilot", I.spark], ["controls", meIs("parent") ? "Controls" : "Me", I.sliders], ["safety", "Safety", I.shield]];
const DOCK_OF = { home: "home", activity: "activity", controls: "controls", safety: "safety", map: "safety", chat: "home", kids: "controls", me: "controls", family: "controls", ai: "copilot" };
const kidsOf = () => S.members.filter(m => m.role === "child");
function kidSel() {
  if (!meIs("parent")) return S.me;
  const ks = kidsOf(); return ks.find(k => k.id === +store("opal_kid")) || ks[0] || null;
}
function dockPill() {
  const on = $(".dock button.on:not(.orb)"), pill = $(".dock .pill9");
  if (!pill) return;
  if (!on) { pill.style.opacity = 0; return; }
  pill.style.opacity = 1; pill.style.width = on.offsetWidth + "px"; pill.style.transform = `translateX(${on.offsetLeft}px)`;
}
addEventListener("resize", () => dockPill());

/* the top bar: child switcher, live sync badge, log + chat + settings */
function topbar() {
  const par = meIs("parent"), ks = kidsOf(), sel = kidSel();
  const who = par && ks.length ? ks.map(k => `<button class="kav ${sel && sel.id === k.id ? "on" : ""}" data-kid="${k.id}" title="${esc(first(k.name))}" aria-label="Show ${esc(first(k.name))}">${avatar(k)}</button>`).join("") : `<button class="kav on" data-me9 aria-label="My card">${avatar(S.me)}</button>`;
  return `<div class="top9"><div class="who9">${who}</div>
    <button class="sync9" id="sync9" title="Linked devices"><i></i><span>${S.sync9 ? S.sync9 : "Syncing"}</span></button>
    <div class="acts9"><button class="icon-btn" data-srch aria-label="Search">${I.search}</button><button class="icon-btn" data-chat9 aria-label="Chat">${I.chat}</button><button class="icon-btn" data-log9 aria-label="Activity log">${I.listi}</button><button class="icon-btn" id="gear" aria-label="Settings">${I.gear}</button></div></div>`;
}
async function paintSync() {
  const k = kidSel(), el = $("#sync9 span"); if (!k || !el) return;
  const fresh = S.syncD && S.syncK === k.id && Date.now() - S.syncT < 30000;
  const d = fresh ? S.syncD : await api(`/api/opal/devices?member=${k.id}`).catch(() => null); if (!d) return;
  S.syncD = d; S.syncK = k.id; if (!fresh) S.syncT = Date.now();
  const n = d.devices.length, live = d.devices.filter(x => x.status !== "Offline").length;
  S.sync9 = n ? `${n}<span class="lg"> device${n === 1 ? "" : "s"}</span> synced` : "No devices";
  const b = $("#sync9"); if (!b) return;
  b.querySelector("span").innerHTML = S.sync9; b.classList.toggle("live", live > 0);
  b.onclick = () => sheet(`<h2>${esc(first(k.name))}'s devices</h2><p class="muted small">One allowance across every screen. Minutes from each device add up.</p>
    <div class="list" style="margin-top:12px">${d.devices.map(x => `<div class="item"><span class="dot9 ${x.status === "Active now" ? "live" : x.status === "Idle" ? "idle" : ""}"></span><div class="grow"><b>${esc(x.name)}</b><div class="muted small">${x.status}${x.battery >= 0 ? " · " + x.battery + "%" : ""}${x.seen ? " · seen " + ago(x.seen) : ""}</div></div><b class="tab">${mins((d.today || {})[x.name] || 0)}</b></div>`).join("") || `<div class="empty small">Nothing linked yet. Install Opal on their phone, or link a computer from Controls.</div>`}</div>
    <div class="acts"><button class="btn primary" data-close>Done</button></div>`);
}

/* ---- Overview: the bento block on top of Home */
function devDots(devs) {
  const want = [["Phone", I.phone, x => x.kind === "android" || /phone/i.test(x.name)], ["Tablet", I.tablet, x => /tablet|ipad/i.test(x.name)], ["Laptop", I.laptop, x => x.kind === "windows" || /laptop|computer|pc|windows|mac/i.test(x.name)]];
  return want.map(([n, ic, f]) => { const d = devs.find(f); const st = d ? d.status : "Not linked";
    return `<div class="devd ${d ? (st === "Active now" ? "live" : st === "Idle" ? "idle" : "off") : "none"}"><span class="ic">${ic}</span><div><b>${n}</b><small>${st}</small></div><i></i></div>`; }).join("");
}
async function paintBento(el) {
  if (!el) return;
  const k = kidSel(), par = meIs("parent");
  if (!k) { el.innerHTML = par ? `<div class="card b-full empty">Add a child from Settings to see their day here.</div>` : ""; return; }
  const hit = S.bento && S.bento.k === k.id && Date.now() - S.bento.t < 20000;
  if (!hit) el.innerHTML = (S.bentoHtml && S.bento && S.bento.k === k.id) ? S.bentoHtml : `<div class="card b-full skel" style="height:150px"></div><div class="card skel" style="height:150px"></div><div class="card skel" style="height:150px"></div>`;
  const [dev, act, bank, rules] = hit ? S.bento.d : await Promise.all([api(`/api/opal/devices?member=${k.id}`).catch(() => ({ devices: [] })), api(`/api/opal/activity?member=${k.id}`).catch(() => null),
    api(`/api/opal/bank?member=${k.id}`).catch(() => null), api("/api/rules").catch(() => ({ limits: {} }))]);
  if (!hit) S.bento = { k: k.id, t: Date.now(), d: [dev, act, bank, rules] };
  if (!el.isConnected) return;
  const t = act ? act.today : { score: null, total: 0, sums: {} }, sc = t.score, lim = (rules.limits || {})[k.id] || 0, today = Math.max(k.screen && !k.screen.hidden ? k.screen.today : 0, t.total || 0), fun9 = k.screen && !k.screen.hidden && k.screen.fun != null ? k.screen.fun : today;
  const kids = kidsOf(), allLocked = kids.length && kids.every(x => x.lock), fam = S.focus && S.focus.until > Date.now() / 1000;
  const tot = Math.max(1, t.total), seg = ["productive", "creative", "social", "passive"].map(b => (t.sums || {})[b] ? `<i class="b-${b}" style="width:${t.sums[b] / tot * 100}%"></i>` : "").join("");
  el.innerHTML = `
    <div class="card b-full prof9"><div class="row">${avatar(k, "lg")}<div class="grow"><h2>${esc(k.name)}</h2><div class="muted small">${esc(whereText(k))}</div></div>${par && kids.length > 1 ? `<button class="btn sm" id="kswap">Switch</button>` : ""}</div>
      <div class="devs9">${devDots(dev.devices || [])}</div></div>
    <div class="card stat9"><div class="ring ${sc === null ? "" : sc >= 50 ? "good" : "warn"}" style="--p:${sc || 0}"><span class="tab">${sc === null ? "–" : sc}<small>of 100</small></span></div><div class="st-l">Usefulness today</div></div>
    <div class="card stat9"><div class="big9 tab">${bank ? bank.balance : 0}<small>min</small></div><div class="track9"><i style="width:${Math.min(100, (bank ? bank.balance : 0) / 120 * 100)}%"></i></div><div class="st-l">Screen Bank</div></div>
    <div class="card stat9"><div class="big9 tab">${mins(today)}</div><div class="track9 ${lim && fun9 >= lim * 60 ? "over" : ""}"><i style="width:${lim ? Math.min(100, fun9 / (lim * 60) * 100) : Math.min(100, fun9 / 7200 * 100)}%"></i></div><div class="st-l">${lim ? "Screen time today · games " + mins(fun9) + " of " + mins(lim * 60) : "Screen time today"}</div></div>
    <div class="card stat9"><div class="big9 tab">${(dev.devices || []).filter(x => x.status !== "Offline").length}<small>/ ${(dev.devices || []).length}</small></div><div class="track9"><i style="width:${(dev.devices || []).length ? (dev.devices.filter(x => x.status !== "Offline").length / dev.devices.length * 100) : 0}%"></i></div><div class="st-l">Devices online</div></div>
    ${t.total ? `<div class="card b-full"><div class="row between"><b>Today's mix</b><button class="btn sm" data-goto9="activity">Timeline</button></div><div class="mix" style="margin-top:10px">${seg}</div><div class="mix-key">${Object.keys(BADGE).map(b => `<span><i class="b-${b}"></i>${BADGE[b]} <span class="tab">${mins((t.sums || {})[b] || 0)}</span></span>`).join("")}</div></div>` : ""}
    ${par ? `<div class="card b-full sw9"><label class="tg"><div class="grow"><b>Pause all devices</b><div class="muted small">${allLocked ? "Every child's devices are locked." : "Locks every child's phone and computer for an hour."}</div></div><input type="checkbox" id="pall" ${allLocked ? "checked" : ""}></label>
      <label class="tg"><div class="grow"><b>Family mode</b><div class="muted small">${fam ? "On until " + clock(S.focus.until) + ". Only what matters gets through." : "Holds notifications that can wait, for everyone. SOS always comes through."}</div></div><input type="checkbox" id="fmode" ${fam ? "checked" : ""}></label></div>` : ""}`;
  hydrate(el); S.bentoHtml = el.innerHTML;
  const sw = $("#kswap", el); if (sw) sw.onclick = () => { const i = kids.findIndex(x => x.id === k.id); store("opal_kid", String(kids[(i + 1) % kids.length].id)); show(S.view); };
  $$("[data-goto9]", el).forEach(b => b.onclick = () => show(b.dataset.goto9));
  const pa = $("#pall", el); if (pa) pa.onchange = async () => {
    pa.disabled = true;
    for (const x of kids) await (pa.checked ? api("/api/lock", "POST", { member: x.id, minutes: 60, reason: "Paused for a bit from Overview" }) : x.lock ? api(`/api/lock/${x.id}/release`, "POST") : null)?.catch(() => { });
    toast(pa.checked ? "All devices paused for an hour" : "All devices unlocked"); S.bento = null; await refresh(); show(S.view);
  };
  const fm = $("#fmode", el); if (fm) fm.onchange = async () => { const r = await go(() => api("/api/opal/focus", "POST", { minutes: fm.checked ? 60 : 0 }), fm.checked ? "Family mode on for an hour" : "Family mode off"); if (r) { S.focus = { until: r.until }; focusBar(); } S.bento = null; paintBento(el); };
}

/* ---- Activity: one timeline across every screen */
async function viewActivity() {
  const k = kidSel();
  $("#main").innerHTML = `<div class="view">${header("Activity", k ? `What ${esc(first(k.name))} did today, on every screen` : "")}<div id="act9"><div class="card skel" style="height:220px"></div></div></div>`; wireHeader();
  if (!k) { $("#act9").innerHTML = `<div class="card empty">No children in the family yet.</div>`; return; }
  const [d, dev, rules] = await Promise.all([api(`/api/opal/activity?member=${k.id}`).catch(() => null), api(`/api/opal/devices?member=${k.id}`).catch(() => ({ devices: [], today: {} })), api("/api/rules").catch(() => ({ limits: {} }))]);
  const el = $("#act9"); if (!el || S.view !== "activity") return;
  if (!d) { el.innerHTML = `<div class="card empty">Couldn't load activity. Pull to refresh in a moment.</div>`; return; }
  const t = d.today, tot = Math.max(1, t.total), devs = [...new Set(t.apps.map(a => a.device || "Phone"))];
  const seg = ["productive", "creative", "social", "passive"].map(b => t.sums[b] ? `<i class="b-${b}" style="width:${t.sums[b] / tot * 100}%"></i>` : "").join("");
  const top = t.apps.slice().sort((a, b) => b.sec - a.sec)[0];
  el.innerHTML = `<div class="bento">
      <div class="card stat9"><div class="ring ${t.score === null ? "" : t.score >= 50 ? "good" : "warn"}" style="--p:${t.score || 0}"><span class="tab">${t.score === null ? "–" : t.score}<small>of 100</small></span></div><div class="st-l">Usefulness</div></div>
      <div class="card stat9"><div class="big9 tab">${mins(t.total)}</div><div class="st-l">Across ${devs.length || 0} device${devs.length === 1 ? "" : "s"}</div></div>
      <div class="card stat9"><div class="big9 sm9">${top ? esc(top.label) : "–"}</div><div class="st-l">${top ? "Most used · " + mins(top.sec) : "Most used"}</div></div>
      <div class="card stat9"><div class="big9 tab">${Math.round(((t.sums.productive || 0) + (t.sums.creative || 0)) / tot * 100)}<small>%</small></div><div class="st-l">Learning and making</div></div>
      ${t.total ? `<div class="card b-full"><b>Productive, creative or passive</b><div class="mix" style="margin-top:10px">${seg}</div><div class="mix-key">${Object.keys(BADGE).map(b => `<span><i class="b-${b}"></i>${BADGE[b]} <span class="tab">${mins(t.sums[b])}</span></span>`).join("")}</div></div>` : ""}
      <div class="card b-full"><b>Daily digest</b><ol class="digest">${d.digest.map(x => `<li>${esc(x)}</li>`).join("")}</ol><div id="ext9"></div></div>
      <div class="card b-full"><div class="row between wrap"><b>Today, every screen</b><div class="row wrap" id="dvf"><button class="chip on" data-d="">All</button>${devs.map(x => `<button class="chip" data-d="${esc(x)}">${esc(x)}</button>`).join("")}</div></div>
        <div class="tl9" id="tl9"></div></div>
      <div class="card b-full"><b>Usefulness this week</b><div class="bars">${d.week.slice().reverse().map(w => `<div title="${w.day}: ${w.score === null ? "no screen time" : w.score}"><i style="height:${w.score === null ? 3 : Math.max(3, w.score)}%"></i><span>${new Date(w.day).toLocaleDateString([], { weekday: "narrow" })}</span></div>`).join("")}</div></div>
      ${d.advice.length ? `<div class="card b-full"><b>Suggestions</b><div class="list" style="margin-top:8px">${d.advice.map((a, i) => `<div class="item"><div class="grow"><b>${esc(a.title)}</b><div class="muted small">${esc(a.text)}</div></div><button class="btn sm" data-adv="${i}">${a.action === "bonus" ? "Give it" : a.action === "toggle" ? "Turn on" : "Open"}</button></div>`).join("")}</div></div>` : ""}
      <div class="card b-full"><b>Talk about it</b><div class="well" style="margin-top:8px">${esc(d.prompt)}</div>
        <div class="acts left" style="flex-wrap:wrap">${meIs("parent") ? `<button class="btn sm" id="ains">Two-week insights</button>` : ""}<button class="btn sm" data-log9>Activity log</button><button class="btn sm" id="arep">Weekly report</button></div></div>
    </div><div class="tiny muted" style="margin:10px 4px">From app names and categories only: Opal never reads what's inside an app. Score: learning and creating count fully, messaging half, watching and games don't.</div>`;
  const paintTl = f => {
    const rows = t.apps.filter(a => !f || (a.device || "Phone") === f).sort((a, b) => b.last - a.last);
    $("#tl9").innerHTML = rows.length ? rows.map(a => `<div class="tl9-r"><time class="tab">${clock(a.last)}</time><span class="tl9-dot b-${a.badge}"></span><div class="grow"><b>${esc(a.label)}</b><div class="tiny muted"><span class="badge b-${a.badge}">${BADGE[a.badge]}</span> ${esc(a.context)}${a.device ? ` · <span class="dev">${esc(a.device)}</span>` : ""}</div></div><b class="tab">${mins(a.sec)}</b></div>`).join("") : `<div class="muted small" style="padding:10px 0">Nothing counted yet today.</div>`;
  };
  paintTl(""); pickRow(el, "#dvf", b => paintTl(b.dataset.d));
  activityExtras(k, el); wireHeader();
  const ins = $("#ains"); if (ins) ins.onclick = () => insightsSheet(k, (rules.limits || {})[k.id] || 0);
  $("#arep").onclick = () => show("family", "report");
  $$("[data-adv]", el).forEach(b => b.onclick = async () => { const a = d.advice[+b.dataset.adv];
    if (a.action === "routines") return show("family", "routines");
    if (a.action === "limit") return limitSheet(k, rules);
    if (await go(() => api("/api/opal/advice", "POST", { member: k.id, ...a }), "Done")) b.disabled = true; });
}

/* ---- Controls: every rule and tool, sorted into five groups, searchable */
const CTRL_CATS = [["screen", "Screen Time"], ["ai", "AI & Safety"], ["school", "School & Focus"], ["health", "Health & Sleep"], ["family", "Family & Economy"]];
function ctrlItems(rules) {
  const k = kidSel(), fam = s => () => show("family", s), tools = fam("tools"), kn = k ? first(k.name) : "your child";
  const G = (g, t, s) => ({ g, t, s }), O = (t, s, open, btn) => ({ t, s, open, btn }), T = (set, t, s) => ({ set, t, s });
  return {
    screen: [O("Kids dashboard", "Every child's screen time, locks, jobs, rewards and house rules on one page", () => show("kids"), "Open"),
      O(`Daily limit for ${kn}`, "Only playing and watching count; schoolwork never does", () => k && limitSheet(k, rules)),
      O(`Lock ${kn}'s devices`, "Phone and computer, for a set time, with a reason", () => k && lockSheet(k)),
      O(`Pause games for ${kn}`, "Pick apps to close until the time is up", () => k && pauseSheet(k)),
      O("Computers and tablets", "Link a Windows PC or another device to the same allowance", () => k && devicesSheet(k)),
      T("asks", ...TOGGLE_TXT.asks), T("grace", ...TOGGLE_TXT.grace), T("rollover", ...TOGGLE_TXT.rollover), T("reading", ...TOGGLE_TXT.reading), T("homework", ...TOGGLE_TXT.homework), T("quiz", ...TOGGLE_TXT.quiz), T("creative", ...TOGGLE_TXT.creative),
      G("speedbump", "Scroll speed bump", "A pause card every 20 minutes of feeds and videos"), G("cooldown", "App cool-down", "15 minutes off after a long game or feed"),
      O("Fair limits by age, and presets", "Suggested limits, plus road-trip, camp, exam and holiday presets", tools)],
    ai: [{ shield: 1, t: "Screen Shield auto-close", s: "Reads on-screen text on the phone only and closes explicit, violent, self-harm, hateful or scam pages for 15 seconds" },
      O("All phone protections", "Every protection, schedules and apps that are never scanned", guardSheet),
      G("links", "Scam-link warnings", "Fake prizes, free Robux, crypto 'giveaways', look-alike sites"), G("livelock", "Going-live lock", "The Go live button waits until you allow an hour"), G("adbadge", "Ad labels", "A small note when a post is a paid ad"),
      G("tone", "Unkind-message nudges", "A kind note to your child; you hear only if it keeps happening"), G("radar", "Group-chat radar", "When they're added to a group, never the messages"), G("leak", "Personal-info reminders", "Before typing a phone number or address into another app"),
      G("darkpatterns", "Game-trick badges", "Timers, loot boxes and streak pressure, labelled calmly"), G("installs", "New-app alerts", "With a link to the store page"),
      T("lowbattery", ...TOGGLE_TXT.lowbattery), O("Safety alerts", "Triage cards, Screen Shield blocks and where everyone is", () => show("safety"), "Open"),
      O("Two-way activity log", "Every rule change and lock, visible to the kids it's about", fam("log"), "Open"),
      O("Digital footprint check", "What strangers can find, and a privacy checklist", tools), O("Grandparents and mentors", "A link to send notes and gift minutes, nothing more", tools)],
    school: [O("Family mode", "Hold notifications that can wait, for everyone", focusSheet), O("School hours", "Weekdays: only calls, maps, calculator and school apps", guardSheet),
      G("aihomework", "AI homework coach", "During study time, AI chat apps send kids to Opal's hint-only helper"), G("eyebreak", "20-20-20 eye breaks", "Look 20 feet away for 20 seconds, every 20 minutes"),
      O("Study helper", "Hints and questions, never the answers", tutorSheet), O("Study together, focus video, check a claim", "Shared silent timers, one video with no feed, and plain-words fact checks", tools)],
    health: [G("taper", "Bedtime wind-down", "The last 45 minutes: quieter, dimmer and warmer screen, then bed"), G("dmcurfew", "Night message curfew", "After bedtime chats and live streams rest; music and books still work"),
      G("slowfeed", "Slow feed", "Social notifications in 3 digests a day"), G("audio", "Bedside audio mode", "A black screen for stories and music at night"),
      O("Morning first and offline day", "Checklist or daylight before games; a weekly offline day", guardSheet),
      G("hearing", "Hearing guard", "Turns down an hour of loud headphones"), G("steps", "Steps bonus", "10 minutes at 8,000 steps, 10 more at 12,000"), G("dock", "Charging dock check", "If the phone isn't charging at bedtime"),
      G("crash", "Crash check", "After a hard impact: 15 seconds to say I'm OK, then SOS"), G("driving", "Driving mode", "Holds notifications when moving fast"), G("vault", "Lock-screen medical card", "For first responders"),
      O("Routines", "When this happens, do that: bedtime, arrivals, limits", fam("routines")), O("Moods and check-ins", "How everyone's feeling, and High, Low, Learned", fam("checkin"))],
    family: [O("Jobs and rewards", "Points for jobs, rewards to spend them on", () => show("kids"), "Open"), O("Bounties", "Real-world jobs for minutes or cash", fam("bounties")), O("Family agreement", "A tech contract everyone signs", fam("contract")),
      O("Money jars and wishlist", "Spend, Save and Give; wishes with a 3-day cool-off", tools), O("Watch list", "Shows and games to share, approved together", fam("queue")),
      O("Calendar", "Plans, clashes and free evenings", fam("calendar")), O("Lists and reminders", "Shopping, packing, to-dos, timed reminders", fam("lists")), O("Album", "Family photos and On this day", fam("album")),
      O("Medical ID and profiles", "Allergies, medicines, sizes and school details", fam("medical")), O("Challenges", "Daily goals you do together", fam("challenges")), O("Weekly report", "The family's week in one page", fam("report"))]
  };
}
async function viewControls() {
  if (!meIs("parent")) return viewMe();
  const open = new Set(JSON.parse(store("opal_ctrl_open") || '["screen"]'));
  $("#main").innerHTML = `<div class="view">${header("Controls", "Every rule and tool, sorted")}<div id="asks82"></div><div id="wait83"></div>
    <div class="search9"><span class="ic">${I.search}</span><input class="field" id="cq" placeholder="Search controls: bedtime, shield, jars…" autocomplete="off"></div>
    <div class="row wrap pills9" id="cpills"><button class="chip on" data-c="">All</button>${CTRL_CATS.map(([k, t]) => `<button class="chip" data-c="${k}">${t}</button>`).join("")}</div><div id="acc9"><div class="card skel" style="height:240px"></div></div></div>`;
  wireHeader(); paintAsks($("#asks82")); paintWaiting83($("#wait83"));
  const [gd, st, rules] = await Promise.all([api("/api/opal/guard").catch(() => ({ guard: {} })), api("/api/opal/settings").catch(() => ({ settings: {} })), api("/api/rules").catch(() => ({ limits: {} }))]);
  if (S.view !== "controls" || !$("#acc9")) return;
  const items = ctrlItems(rules), g = gd.guard || {}, sets = st.settings || {};
  let cat = S.ccat || "", q = S.cq || "";
  if (q) $("#cq").value = q; if (cat) $$("#cpills button").forEach(b => b.classList.toggle("on", b.dataset.c === cat));
  const row = (it, i, c) => {
    const ctl = it.shield ? `<div class="seg sm9" data-sh>${[["off", "Off"], ["strict", "Strict"], ["balanced", "Balanced"], ["high", "Teens"]].map(([k, t]) => `<button data-v="${k}" class="${(g.shield || "off") === k ? "on" : ""}">${t}</button>`).join("")}</div>`
      : it.g ? `<input type="checkbox" data-gk="${it.g}" ${g[it.g] ? "checked" : ""}>` : it.set ? `<input type="checkbox" data-sk="${it.set}" ${sets[it.set] ? "checked" : ""}>` : `<button class="btn sm" data-op="${c}:${i}">${it.btn || "Set up"}</button>`;
    return `<label class="tg c9 ${it.shield ? "col" : ""}"><div class="grow"><b>${esc(it.t)}</b><div class="muted small">${esc(it.s)}</div></div>${ctl}</label>`;
  };
  const paint = () => {
    const ql = q.toLowerCase();
    $("#acc9").innerHTML = CTRL_CATS.filter(([k]) => !cat || k === cat).map(([k, t]) => {
      const list = items[k].map((it, i) => [it, i]).filter(([it]) => !ql || (it.t + " " + it.s + " " + t).toLowerCase().includes(ql));
      if (!list.length) return "";
      const isOpen = ql || cat || open.has(k), on = list.filter(([it]) => (it.g && g[it.g]) || (it.set && sets[it.set]) || (it.shield && g.shield && g.shield !== "off")).length;
      return `<div class="card acc9 ${isOpen ? "open" : ""}" data-k="${k}"><button class="acc9-h"><span class="grow"><b>${t}</b><small>${list.length} controls${on ? ` · ${on} on` : ""}</small></span><span class="chev">${I.chev}</span></button>
        <div class="acc9-b"><div class="toggles">${list.map(([it, i]) => row(it, i, k)).join("")}</div></div></div>`;
    }).join("") || `<div class="card empty">Nothing matches "${esc(q)}".</div>`;
    $$(".acc9-h").forEach(h => h.onclick = () => { const c = h.closest(".acc9"); c.classList.toggle("open"); const k = c.dataset.k; c.classList.contains("open") ? open.add(k) : open.delete(k); store("opal_ctrl_open", JSON.stringify([...open])); });
    $$("[data-gk]").forEach(x => x.onchange = async () => { const r = await go(() => api("/api/opal/guard", "POST", { [x.dataset.gk]: x.checked }), "Saved"); if (r) g[x.dataset.gk] = x.checked; else x.checked = !x.checked; });
    $$("[data-sk]").forEach(x => x.onchange = async () => { const r = await go(() => api("/api/opal/settings", "POST", { [x.dataset.sk]: x.checked }), "Saved"); if (r) sets[x.dataset.sk] = x.checked; else x.checked = !x.checked; });
    $$("[data-sh] button").forEach(b => b.onclick = async e => { e.preventDefault(); if (await go(() => api("/api/opal/guard", "POST", { shield: b.dataset.v }), "Screen Shield: " + b.textContent)) { g.shield = b.dataset.v; $$("[data-sh] button").forEach(x => x.classList.toggle("on", x === b)); } });
    $$("[data-op]").forEach(b => b.onclick = e => { e.preventDefault(); const [c, i] = b.dataset.op.split(":"); items[c][+i].open(); });
  };
  paint();
  $("#cq").oninput = e => { q = S.cq = e.target.value.trim(); paint(); };
  pickRow($("#main"), "#cpills", b => { cat = S.ccat = b.dataset.c; paint(); });
}

/* ---- Safety: map, safe zones, battery, SOS, triage */
async function viewSafety() {
  const par = meIs("parent"), kids = kidsOf();
  $("#main").innerHTML = `<div class="view">${header("Safety", "Where everyone is, and anything that needs a look")}
    <div class="bento">
      <div class="card b-full map9"><div class="map" id="smap"></div><div class="map9-bar"><div class="grow small"><b>${S.members.filter(m => m.location).length} of ${S.members.length}</b> sharing location</div><button class="btn sm" id="fullmap">Full map</button></div></div>
      <button class="card act9 sos9" id="sos9"><span class="fill"></span><span class="ic">${I.alert}</span><b>Hold for SOS</b><small>2 seconds</small></button>
      <button class="card act9" id="ok9"><span class="ic">${I.check}</span><b>I'm OK</b><small>Tell the family</small></button>
      <button class="card act9" id="walk9"><span class="ic">${I.walk}</span><b>${S.me.walk ? "Walking…" : "Safe walk"}</b><small>Walk-me-home timer</small></button>
      <button class="card act9" id="med9"><span class="ic">${I.cross}</span><b>Medical ID</b><small>Shown with every SOS</small></button>
      <div class="card b-full"><div class="row between"><b>Safe zones</b><button class="btn sm" id="addpl">Add place</button></div><div class="list" style="margin-top:8px">${S.places.filter(p => !p.pending).map(p => { const here = S.members.filter(m => placeOf(m) === p);
        return `<div class="item"><span class="t-ic">${esc(p.emoji || "📍")}</span><div class="grow"><b>${esc(p.name)}</b><div class="muted small">${here.length ? here.map(m => esc(first(m.name))).join(", ") + " here now" : "Nobody here right now"} · ${p.radius} m</div></div>${here.length ? `<span class="dot9 live"></span>` : ""}</div>`; }).join("") || `<div class="muted small">No places yet. Add home and school to get arrival alerts.</div>`}</div></div>
      <div class="card"><b>Battery</b><div class="list" style="margin-top:8px">${S.members.filter(m => (m.battery ?? -1) >= 0).map(m => `<div class="item">${avatar(m)}<div class="grow"><b>${esc(first(m.name))}</b><div class="track9 ${m.battery < 20 ? "over" : ""}"><i style="width:${m.battery}%"></i></div></div><b class="tab">${m.battery}%</b></div>`).join("") || `<div class="muted small">No phones reporting battery yet.</div>`}</div>
        <div class="tiny muted" style="margin-top:8px" id="lbp">Last ping at 3%: …</div></div>
      <div class="card"><b>Silent SOS</b><p class="muted small" style="margin:6px 0 0">On Android, add the <b>Silent SOS</b> tile to Quick Settings (swipe down twice, tap the pencil). Two taps send an SOS with the location; the phone makes no sound and shows nothing big.</p>
        <div class="well small" style="margin-top:10px">For emergencies, always call your local emergency number first.</div></div>
      ${par ? `<div class="card b-full" id="tri9"><b>Safety triage</b><div id="risk82"></div><div id="inc9"><div class="muted small" style="margin-top:8px">Loading…</div></div></div>` : ""}
    </div></div>`;
  wireHeader();
  setTimeout(() => { S.smap = drawMap("smap", true); }, 30);
  holdSOS($("#sos9")); $("#ok9").onclick = checkIn; $("#walk9").onclick = walkSheet; $("#med9").onclick = () => show("family", "medical");
  $("#fullmap").onclick = () => show("map"); $("#addpl").onclick = () => { show("map"); setTimeout(addPlace, 400); };
  api("/api/opal/settings").then(s => { const el = $("#lbp"); if (el) el.innerHTML = `Last ping at 3%: <b>${s.settings.lowbattery ? "on" : "off"}</b>. ${s.settings.lowbattery ? "You get a location before a phone dies." : par ? "Turn it on in Controls, AI & Safety." : ""}`; }).catch(() => { });
  if (par) {
    paintRisk($("#risk82"));
    const inc = await api("/api/opal/incidents").catch(() => ({ incidents: [] })), el = $("#inc9"); if (!el) return;
    const list = (inc.incidents || []).slice(0, 8);
    el.innerHTML = list.length ? `<label class="lbl">Screen Shield, recent</label><div class="tl9">${list.map(i => { const k = byId(i.member); return `<div class="tl9-r"><time class="tab">${clock(i.at)}</time><span class="tl9-dot b-passive"></span><div class="grow"><b>${esc(i.app)}</b><div class="tiny muted">${esc(i.what)}${k ? " · " + esc(first(k.name)) : ""}${i.mistake ? " · marked as an accidental pop-up" : ""}</div></div></div>`; }).join("")}</div>`
      : `<div class="well small" style="margin-top:8px">All calm. No Screen Shield blocks or safety flags${kids.length ? " for " + kids.map(k => esc(first(k.name))).join(" or ") : ""} lately.</div>`;
  }
}

/* ---- AI Co-Pilot: digest, rule advisor, study buddy, in a slide-up sheet */
function copilotSheet() {
  const k = kidSel(), par = meIs("parent");
  sheet(`<div class="row cp9h"><div class="orb9">${I.spark}</div><div class="grow"><h2>Co-Pilot</h2><div class="muted small">${k ? (par ? "For " + esc(first(k.name)) : "Just for you") : "Your family's assistant"}</div></div></div>
    <div class="seg" id="cpt" style="margin-top:14px"><button data-t="digest" class="on">Daily digest</button><button data-t="advice">${par ? "Rule advisor" : "Ideas"}</button><button data-t="study">Study buddy</button></div>
    <div id="cpb" style="min-height:160px;margin-top:14px"></div>
    <div class="acts"><button class="btn" data-close>Close</button><button class="btn primary" id="cpai">${I.bubble} Ask Opal anything</button></div>`, (sc, close) => {
    $("#cpai", sc).onclick = () => { close(); show("ai"); };
    const body = $("#cpb", sc); let act = null;
    const load = async () => act || (act = k ? await api(`/api/opal/activity?member=${k.id}`).catch(() => null) : null);
    const tabs = {
      digest: async () => { body.innerHTML = `<div class="skel-line"></div><div class="skel-line" style="width:70%"></div>`; const d = await load(); if (!d) { body.innerHTML = `<div class="muted small">No activity yet today.</div>`; return; }
        body.innerHTML = `<ol class="digest">${d.digest.map(x => `<li>${esc(x)}</li>`).join("")}</ol><label class="lbl">Talk about it</label><div class="well">${esc(d.prompt)}</div>`; },
      advice: async () => { body.innerHTML = `<div class="skel-line"></div>`; const [d, p] = await Promise.all([load(), par ? api("/api/opal/proposals").catch(() => ({ proposals: [] })) : null]);
        const props = p ? (p.proposals || []).filter(x => x.status === "open") : [];
        body.innerHTML = `${props.map(x => `<div class="item"><div class="grow"><b>${esc(first((byId(x.member) || {}).name || ""))} proposes ${mins(x.minutes * 60)} a day</b><div class="muted small">${esc(x.text)}</div></div><button class="btn sm" data-goto9="controls">Review</button></div>`).join("")}
          ${d && d.advice.length ? `<div class="list">${d.advice.map((a, i) => `<div class="item"><div class="grow"><b>${esc(a.title)}</b><div class="muted small">${esc(a.text)}</div></div>${par ? `<button class="btn sm" data-adv="${i}">${a.action === "bonus" ? "Give it" : a.action === "toggle" ? "Turn on" : "Open"}</button>` : ""}</div>`).join("")}</div>` : props.length ? "" : `<div class="well small">Nothing to change today. The current rules look like they're working.</div>`}`;
        $$("[data-goto9]", body).forEach(b => b.onclick = () => { close(); show(b.dataset.goto9); });
        $$("[data-adv]", body).forEach(b => b.onclick = async () => { const a = d.advice[+b.dataset.adv];
          if (a.action === "routines") { close(); return show("family", "routines"); }
          if (a.action === "limit") { close(); const rules = await api("/api/rules").catch(() => ({ limits: {} })); return limitSheet(k, rules); }
          if (await go(() => api("/api/opal/advice", "POST", { member: k.id, ...a }), "Done")) b.disabled = true; }); },
      study: () => { body.innerHTML = `<p class="muted small" style="margin-top:0">${par ? "Kids get hints and questions, never the answers. You can try it too." : "Stuck? Get a hint, not the answer. Earn minutes with a quiz."}</p>
          <div class="cpgrid"><button class="card act9" data-st="tutor"><span class="ic">${I.bubble}</span><b>Homework hint</b><small>Explain the step</small></button>
          ${par ? `<button class="card act9" data-st="together"><span class="ic">${I.clock}</span><b>Study together</b><small>Shared silent timer</small></button>` : `<button class="card act9" data-st="quiz"><span class="ic">${I.check}</span><b>Quiz me</b><small>+15 min for 3 right</small></button><button class="card act9" data-st="refl"><span class="ic">${I.listi}</span><b>What I learned</b><small>+10 min once a day</small></button>`}
          <button class="card act9" data-st="break"><span class="ic">${I.walk}</span><b>Break idea</b><small>Something offline</small></button></div>`;
        $$("[data-st]", body).forEach(b => b.onclick = async () => { const s = b.dataset.st; close();
          if (s === "tutor") tutorSheet(); else if (s === "quiz") quizSheet(() => { }); else if (s === "refl") reflectSheet(); else if (s === "together") show("family", "tools");
          else { const r = await go(() => api("/api/opal/break")); if (r) sheet(`<h2>Break idea</h2><p style="font-size:17px;line-height:1.5">${esc(r.idea)}</p><div class="acts"><button class="btn primary" data-close>Done</button></div>`); } }); }
    };
    pickRow(sc, "#cpt", b => tabs[b.dataset.t]());
    tabs[par || !k ? "digest" : "study"](); if (!par && k) $$("#cpt button", sc).forEach(x => x.classList.toggle("on", x.dataset.t === "study"));
  });
  sheetClass9();
}
function sheetClass9() { const s = $$(".sheet").pop(); if (s) s.classList.add("cp9"); }

async function start() {
  if (!S.token) return welcome(new URLSearchParams(location.search).get("join") ? "join" : "start");
  try { await refresh(); } catch (e) { if (!S.token) return; $("#root").innerHTML = `<div class="gate dk"><div class="in"><div class="gem-lg" style="margin:0 auto">${I.orb}</div><h1 style="font-size:32px">Opal can't reach the server</h1><p class="muted">${esc(e.message)}</p><button class="btn primary" onclick="location.reload()">Try again</button></div></div>`; return; }
  if (store("opal_gate") === "1" && !installed()) return gate();
  androidSave(S.token);
  shell(); show(S.view); checkSOS(); loadFocus();
  if (!window.OPAL_SHOT) { whatsNew(); setTimeout(() => checkUpdate(), 4000); setInterval(() => checkUpdate(), 30 * 60e3); }
  if (window.OPAL_SOS_TEST) { const k = S.members.find(m => m.id !== S.me.id) || S.me; setTimeout(() => sosOverlay({ from: k.id, name: k.name, emoji: k.emoji, lat: k.location && k.location.lat, lng: k.location && k.location.lng, test: 1 }), 300); }
  S.running = !window.OPAL_SHOT; if (S.running) loop();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => { });
}
start();
