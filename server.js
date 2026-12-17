/* Když se soubory nahrály bez složek (plochý upload na GitHub), srovná je sám do public/ */
(function ensurePublic() {
  const fs0 = require('fs'), path0 = require('path');
  const root = __dirname, pub = path0.join(root, 'public');
  if (!fs0.existsSync(path0.join(root, 'landing.html'))) return; // správná struktura – není co řešit
  const move = (name, sub) => {
    const from = path0.join(root, name);
    if (!fs0.existsSync(from)) return;
    const dir = path0.join(pub, sub);
    fs0.mkdirSync(dir, { recursive: true });
    fs0.copyFileSync(from, path0.join(dir, name));
  };
  ['landing.html','host.html','dj.html','tv.html','info.html','animations.html','style.css','common.js','host.js','dj.js','tv.js','animations.js','sw.js','manifest.webmanifest','artists.json'].forEach((n) => move(n, ''));
  ['icon-192.png','icon-512.png'].forEach((n) => move(n, 'icons'));
  move('jsqr.js', 'vendor');
})();

const path = require('path');
const http = require('http');
const https = require('https');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');
const express = require('express');
const { Server } = require('socket.io');
const webpush = require('web-push');

const PORT = process.env.PORT || 3000;

// Anti-spam / moderace
const MAX_ACTIVE = parseInt(process.env.MAX_ACTIVE || '3', 10);   // max aktivních žádostí na hosta
const COOLDOWN_MS = parseInt(process.env.COOLDOWN_MS || '30000', 10);
const BAN_AFTER = parseInt(process.env.BAN_AFTER || '3', 10);      // prohřešky do automatického vyhození
const SPAM_MAX = parseInt(process.env.SPAM_MAX || '4', 10);        // rychlé spamy (cooldown/limit) do prohřešku
const FIRE_WINDOW = 120000;                                        // okno „pálení parketu"
const FIRE_COOLDOWN = 10000;                                       // jak často může jeden host 🔥
const CONTEST_LIMIT = 8;                                           // max skladeb ve „Skladbě večera"

const app = express();
app.disable('x-powered-by');
/* Bezpečnostní hlavičky + CSP */
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Robots-Tag': 'noindex, nofollow',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://api.qrserver.com; connect-src 'self' ws: wss:; manifest-src 'self'; frame-ancestors 'self'",
  });
  next();
});
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'landing.html')));
app.get('/host', (req, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));
app.get('/dj', (req, res) => res.sendFile(path.join(__dirname, 'public', 'dj.html')));
app.get('/tv', (req, res) => res.sendFile(path.join(__dirname, 'public', 'tv.html')));
app.get('/info', (req, res) => res.sendFile(path.join(__dirname, 'public', 'info.html')));
app.get('/manifest.webmanifest', (req, res) =>
  res.type('application/manifest+json').sendFile(path.join(__dirname, 'public', 'manifest.webmanifest')));

/* Aktuální veřejná adresa (zapisuje ji tunnel.sh do data/public-url.txt) */
app.get('/public-url', (req, res) => {
  try {
    const u = fs.readFileSync(path.join(__dirname, 'data', 'public-url.txt'), 'utf8').trim();
    if (u) return res.send(u);
  } catch (e) { /* soubor zatím není */ }
  res.status(404).end();
});

/* ---------- Web Push (VAPID) – notifikace na mobil ---------- */
const VAPID_FILE = path.join(__dirname, 'data', 'vapid.json');
const PUSH_MAILTO = 'mailto:club@d123.cz';
let VAPID_PUBLIC = null;

function ensureVapid() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    VAPID_PUBLIC = process.env.VAPID_PUBLIC_KEY;
    webpush.setVapidDetails(PUSH_MAILTO, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
    return;
  }
  try {
    const k = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
    if (k && k.publicKey && k.privateKey) {
      VAPID_PUBLIC = k.publicKey;
      webpush.setVapidDetails(PUSH_MAILTO, k.publicKey, k.privateKey);
      return;
    }
  } catch (e) { /* první spuštění */ }
  const k = webpush.generateVAPIDKeys();
  VAPID_PUBLIC = k.publicKey;
  try {
    fs.mkdirSync(path.dirname(VAPID_FILE), { recursive: true });
    fs.writeFileSync(VAPID_FILE, JSON.stringify(k));
  } catch (e) { console.error('Uložení VAPID klíčů selhalo:', e.message); }
  webpush.setVapidDetails(PUSH_MAILTO, k.publicKey, k.privateKey);
  console.error('  Web Push: vygenerovány nové VAPID klíče (data/vapid.json).');
}
ensureVapid();

app.get('/vapid-public', (req, res) => res.json({ key: VAPID_PUBLIC }));

const server = http.createServer(app);
const io = new Server(server);

/* ---------------------------------------------------------------
   Data model
   Event: { code, name, createdAt, seq, open, maxHosts,
            requests: Map<id, Req>, hosts: Map<socketId,*>, djs: Set, cooldown: Map<hostId,ts>,
            nicks: Map<hostId,{name,at}>, bans: Map<hostId,{reason,at}>,
            offenses: Map<hostId,count>, spamHits: Map<hostId,count>,
            announce: {text,at}|null, fires:[ts], fireAt: Map<hostId,ts>,
            contest: {active,startedAt,closedAt,songs:[{id,title}],votes:Map,hostVoted:Map,winner}|null }
   Req:   { id, hostId, title, artist, nick, msg, bpm, bpmSource, status, queueIndex,
            requestedAt, decidedAt, playedAt, votes: Map<hostId,dir> }
--------------------------------------------------------------- */

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
function genCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s.toUpperCase();
}

function makeEvent(code, name) {
  return {
    code,
    name: String(name || `D123 · ${code.toUpperCase()}`).trim().slice(0, 60) || `D123 · ${code.toUpperCase()}`,
    createdAt: Date.now(),
    seq: 0,
    open: true,
    maxHosts: 0,
    pin: null,
    dj: null, // login majitele (DJ účet) – když je přiřazen, vlastník obejde PIN
    theme: null, // { preset?, accent? } vlastní téma obrazovky
    requests: new Map(),
    hosts: new Map(),
    djs: new Set(),
    cooldown: new Map(),
    nicks: new Map(),
    bans: new Map(),
    offenses: new Map(),
    offWarnings: new Map(), // hostId → seznam nevhodných slov/událostí
    spamHits: new Map(),
    announce: null,
    rules: { limitPerHour: 3, blocked: [] }, // pravidla DJe: limit žádostí na hosta za hodinu, seznam „nehraju“
    fires: [],
    fireAt: new Map(),
    contest: null,
  };
}

function genPin() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

const events = new Map();

/* ---------- DJ účty (trvalé přihlášení) ---------- */
const djAccounts = new Map();   // login → { login, name, salt, passHash, createdAt }
const djSessions = new Map();   // token → login
const DJ_LOGIN_RE = /^[a-zA-Z0-9._@+-]{3,64}$/;

function hashPass(pw, salt) {
  return crypto.scryptSync(String(pw || ''), salt, 32).toString('hex');
}
function genSession(login) {
  const token = crypto.randomBytes(24).toString('hex');
  djSessions.set(token, login);
  return token;
}

function roomOf(code) { return 'ev:' + code.toUpperCase(); }

function createEvent(code, name) {
  const c = (code || '').toUpperCase().trim() || genCode();
  const ev = makeEvent(c, name);
  events.set(c, ev);
  saveStore();
  return ev;
}

function sanitize(s, max = 120) {
  return typeof s === 'string' ? s.trim().replace(/\s+/g, ' ').slice(0, max) : '';
}

/* ---------- Zákazová slova (diakritika + leet + tvrdohlavé separátory) ---------- */
let BANNED = new Set();
let BANNED_LOOSE = new Set(); // diakritika dole, mezery dorovnány
let BANNED_TIGHT = new Set(); // bez mezer/duplicit + leet (chytré obcházení)

const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g', '@': 'a', '$': 's', '!': 'i', '+': 't', '#': 'h', '€': 'e', '<': 'c', '&': 'e' };

function stripDiac(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
function fixLeet(s) { return String(s || '').split('').map((c) => LEET[c] || c).join(''); }
function tighten(s) {
  let out = '', prev = '';
  for (const c of fixLeet(stripDiac(s))) {
    if (!/[a-z0-9]/.test(c)) continue;
    if (c === prev) continue; // „kurvvva" → „kurva"
    out += c; prev = c;
  }
  return out;
}

function loadBanned() {
  try {
    BANNED = new Set(
      fs.readFileSync(path.join(__dirname, 'banned-words.txt'), 'utf8')
        .split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith('#'))
    );
    if (!BANNED.size) throw new Error('prázdný seznam');
  } catch (e) { BANNED = new Set(['kurva', 'debil']); }
  BANNED_LOOSE = new Set([...BANNED].map((w) => stripDiac(w).replace(/\s+/g, ' ').trim()).filter(Boolean));
  BANNED_TIGHT = new Set([...BANNED].map(tighten).filter((w) => w.length >= 3));
}
loadBanned();

function norm(s) { return stripDiac(s).replace(/\s+/g, ' ').trim(); }

function badWord(s) {
  const loose = norm(s);
  for (const w of BANNED_LOOSE) if (loose.includes(w)) return w;
  if (loose.length >= 3) {
    const tight = tighten(s);
    for (const w of BANNED_TIGHT) if (tight.includes(w)) return w;
  }
  return null;
}

/* ---------- Serializace ---------- */
/* Veřejné ID hosta: ostatní nikdy nevidí skutečné clientId (jinak by se za něj mohli vydávat). */
function pub(hostId) {
  if (String(hostId).startsWith('demo')) return hostId;
  return 'h_' + crypto.createHash('sha256').update(String(hostId)).digest('hex').slice(0, 16);
}

function votesOf(r) {
  let up = 0, down = 0;
  r.votes.forEach((dir) => (dir === 1 ? up++ : down++));
  return { up, down };
}

function ser(ev, r) {
  return {
    id: r.id,
    hostId: pub(r.hostId),
    title: r.title,
    artist: r.artist,
    nick: r.nick || (ev.nicks.get(r.hostId) || {}).name || null,
    msg: r.msg || null,
    bpm: r.bpm,
    bpmSource: r.bpmSource,
    status: r.status,
    queueIndex: r.queueIndex,
    requestedAt: r.requestedAt,
    decidedAt: r.decidedAt,
    playedAt: r.playedAt,
    votes: votesOf(r),
  };
}

function floorCount(ev) {
  const cut = Date.now() - FIRE_WINDOW;
  return ev.fires.filter((t) => t > cut).length;
}

function serializeContest(ev) {
  if (!ev.contest) return null;
  const c = ev.contest;
  return {
    active: c.active,
    startedAt: c.startedAt,
    closedAt: c.closedAt || null,
    songs: c.songs.map((s) => ({ id: s.id, title: s.title, votes: c.votes.get(s.id) || 0 })),
    winner: c.winner || null,
  };
}

function cleanRules(r) {
  const limit = Number.isFinite(Number(r && r.limitPerHour)) ? Math.max(0, Math.min(30, Math.floor(Number(r.limitPerHour)))) : 3;
  const seen = new Set();
  const blocked = [];
  (Array.isArray(r && r.blocked) ? r.blocked : []).forEach((x) => {
    const w = sanitize(String(x || ''), 40);
    const k = normTxt(w);
    if (w && k && !seen.has(k) && blocked.length < 100) { seen.add(k); blocked.push(w); }
  });
  return { limitPerHour: limit, blocked };
}

/* srovnání textu bez diakritiky a interpunkce (pro seznam „nehraju“) */
function normTxt(s) {
  return ' ' + String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
}
function blockedHit(ev, title, artist) {
  const hay = normTxt(artist + ' ' + title);
  return (ev.rules.blocked || []).find((w) => { const k = normTxt(w); return k.trim() && hay.includes(k); }) || null;
}

function serializeEvent(ev) {
  return {
    rules: ev.rules,
    code: ev.code,
    name: ev.name,
    open: ev.open,
    theme: ev.theme,
    hosts: ev.hosts.size,
    maxHosts: ev.maxHosts,
    banCount: ev.bans.size,
    announce: ev.announce,
    contest: serializeContest(ev),
    fire: floorCount(ev),
    requests: [...ev.requests.values()].map((r) => ser(ev, r)),
  };
}

/* ---------- Moderace ---------- */
function addOffense(ev, hostId, reason) {
  const c = (ev.offenses.get(hostId) || 0) + 1;
  ev.offenses.set(hostId, c);
  const q = String(reason).match(/„([^”]+)“/) || String(reason).match(/\(([^)]+)\)/);
  if (q) {
    const w = q[1];
    const list = ev.offWarnings.get(hostId) || [];
    if (list.indexOf(w) < 0) list.push(w);
    ev.offWarnings.set(hostId, list);
  }
  saveStore();
  if (c >= BAN_AFTER) {
    banHost(ev, hostId, `automatický ban (${c}× nevhodný obsah)`, ev.offWarnings.get(hostId) || []);
  }
  return c;
}

function banHost(ev, hostId, reason, words) {
  const nick = (ev.nicks.get(hostId) || {}).name || null;
  ev.bans.set(hostId, { reason, nick, at: Date.now(), words: words && words.length ? words : null });
  saveStore();
  broadcastBans(ev);
  for (const s of io.sockets.sockets.values()) {
    if (s.data.ev === ev && s.data.clientId === hostId) {
      s.emit('you:banned', { reason });
      s.leave(roomOf(ev.code));
    }
  }
}

function isBanned(ev, hostId) { return ev.bans.has(hostId); }

/* ---------- Web Push – odběry a rozesílání ---------- */
const pushSubs = new Map(); // Map<kód eventu, [{subscription, role, clientId, at}]>

function addPushSub(ev, role, clientId, subscription) {
  if (!subscription || !subscription.endpoint) return;
  const list = pushSubs.get(ev.code) || [];
  const i = list.findIndex((s) => s.subscription.endpoint === subscription.endpoint);
  if (i >= 0) list[i] = { subscription, role, clientId: clientId || null, at: Date.now() };
  else list.push({ subscription, role, clientId: clientId || null, at: Date.now() });
  pushSubs.set(ev.code, list);
  saveStore();
}

function removePushSub(endpoint) {
  for (const [code, list] of pushSubs) {
    const i = list.findIndex((s) => s.subscription.endpoint === endpoint);
    if (i >= 0) {
      list.splice(i, 1);
      pushSubs.set(code, list);
      saveStore();
      return;
    }
  }
}

function notifyRole(ev, role, payload, clientId) {
  if (!VAPID_PUBLIC) return;
  const list = pushSubs.get(ev.code) || [];
  const targets = list.filter((s) => s.role === role && (!clientId || s.clientId === clientId));
  targets.forEach(({ subscription }) => {
    webpush.sendNotification(subscription, JSON.stringify(payload)).catch((err) => {
      if (err && (err.statusCode === 404 || err.statusCode === 410)) removePushSub(subscription.endpoint);
    });
  });
}

/* ---------- Persistence – na disk, ať restart nezažene noc ---------- */
const DATA_FILE = path.join(__dirname, 'data', 'store.json');

function loadStore() {
  try {
    const j = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    (j.events || []).forEach((e) => {
      const ev = makeEvent(e.code, e.name);
      Object.assign(ev, {
        createdAt: e.createdAt || Date.now(),
        seq: e.seq || 0,
        open: e.open !== false,
        maxHosts: e.maxHosts || 0,
        pin: e.pin || null,
        announce: e.announce || null,
        dj: e.dj || null,
        theme: e.theme || null,
        rules: cleanRules(e.rules),
      });
      (e.requestRows || e.requests || []).forEach((r) => {
        const rq = {
          id: r.id, hostId: r.hostId, title: r.title, artist: r.artist,
          nick: r.nick || null, msg: r.msg || null,
          bpm: r.bpm, bpmSource: r.bpmSource, status: r.status,
          queueIndex: r.queueIndex, requestedAt: r.requestedAt,
          decidedAt: r.decidedAt, playedAt: r.playedAt, votes: new Map(),
        };
        if (r.votes && typeof r.votes === 'object') Object.entries(r.votes).forEach(([h, d]) => rq.votes.set(h, d));
        ev.requests.set(rq.id, rq);
      });
      Object.entries(e.nicks || {}).forEach(([h, v]) => ev.nicks.set(h, v));
      Object.entries(e.bans || {}).forEach(([h, v]) => ev.bans.set(h, v));
      Object.entries(e.offenses || {}).forEach(([h, v]) => ev.offenses.set(h, v));
      Object.entries(e.offWarnings || {}).forEach(([h, v]) => ev.offWarnings.set(h, Array.isArray(v) ? v : []));
      if (e.contest) {
        const c = {
          active: !!e.contest.active,
          startedAt: e.contest.startedAt,
          closedAt: e.contest.closedAt || null,
          songs: e.contest.songs || [],
          votes: new Map(), hostVoted: new Map(),
          winner: e.contest.winner || null,
        };
        Object.entries(e.contest.votes || {}).forEach(([id, n]) => c.votes.set(id, n));
        Object.entries(e.contest.hostVoted || {}).forEach(([h, id]) => c.hostVoted.set(h, id));
        ev.contest = c;
      }
      events.set(ev.code, ev);
    });
    (j.pushSubs || []).forEach((s) => {
      if (!s || !s.subscription || !s.subscription.endpoint) return;
      const ev = events.get(String(s.code || '').toUpperCase().trim());
      if (ev) addPushSub(ev, s.role === 'dj' ? 'dj' : 'host', s.clientId || null, s.subscription);
    });
    (j.djAccounts || []).forEach((a) => {
      if (a && a.login && a.passHash) djAccounts.set(String(a.login).toLowerCase(), a);
    });
    Object.entries(j.djSessions || {}).forEach(([t, login]) => {
      if (t && login && djAccounts.get(login)) djSessions.set(t, login);
    });
  } catch (e) { /* prázdný/chybějící soubor – nová noc */ }
}

let saveTimer = null;
function saveStore() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
      const data = {
        events: [...events.values()].map((ev) => ({
          code: ev.code, name: ev.name, createdAt: ev.createdAt, seq: ev.seq,
          open: ev.open, maxHosts: ev.maxHosts, pin: ev.pin, announce: ev.announce, dj: ev.dj, theme: ev.theme, rules: ev.rules,
          nicks: Object.fromEntries(ev.nicks),
          bans: Object.fromEntries(ev.bans),
          offenses: Object.fromEntries(ev.offenses),
          offWarnings: Object.fromEntries(ev.offWarnings),
          contest: ev.contest ? {
            active: ev.contest.active, startedAt: ev.contest.startedAt, closedAt: ev.contest.closedAt,
            songs: ev.contest.songs, winner: ev.contest.winner,
            votes: Object.fromEntries(ev.contest.votes), hostVoted: Object.fromEntries(ev.contest.hostVoted),
          } : null,
          requests: [...ev.requests.values()].map((r) => ({
            id: r.id, hostId: r.hostId, title: r.title, artist: r.artist,
            nick: r.nick, msg: r.msg, bpm: r.bpm, bpmSource: r.bpmSource, status: r.status,
            queueIndex: r.queueIndex, requestedAt: r.requestedAt, decidedAt: r.decidedAt, playedAt: r.playedAt,
            votes: Object.fromEntries(r.votes),
          })),
        })),
        pushSubs: [...pushSubs.entries()].flatMap(([code, list]) =>
          list.map((s) => ({ code, role: s.role, clientId: s.clientId, subscription: s.subscription }))),
        djAccounts: [...djAccounts.values()],
        djSessions: Object.fromEntries(djSessions),
      };
      fs.writeFileSync(DATA_FILE, JSON.stringify(data));
    } catch (e) { console.error('Uložení dat selhalo:', e.message); }
  }, 400);
}
loadStore();

/* ---------------------------------------------------------------
   Historie noci + denní rekordy (data/history.json)
--------------------------------------------------------------- */
const HISTORY_FILE = path.join(__dirname, 'data', 'history.json');
const HISTORY = { days: {} };

function loadHistory() {
  try {
    const j = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    HISTORY.days = (j && j.days) || {};
  } catch (e) { HISTORY.days = {}; }
}
loadHistory();

let histTimer = null;
function saveHistory() {
  if (histTimer) clearTimeout(histTimer);
  histTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
      fs.writeFileSync(HISTORY_FILE, JSON.stringify(HISTORY));
    } catch (e) { console.error('Uložení historie selhalo:', e.message); }
  }, 400);
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dayBucket(evCode) {
  const day = todayKey();
  HISTORY.days[day] = HISTORY.days[day] || {};
  HISTORY.days[day][evCode] = HISTORY.days[day][evCode] || { played: [], requests: 0, hosts: 0 };
  return HISTORY.days[day][evCode];
}

function recordRequest(ev) {
  const b = dayBucket(ev.code);
  b.requests++;
  saveHistory();
}

function recordPlay(ev, r) {
  const b = dayBucket(ev.code);
  b.played.push({
    title: r.title, artist: r.artist || null,
    nick: r.nick || (ev.nicks.get(r.hostId) || {}).name || null,
    at: Date.now(),
  });
  saveHistory();
}

function recordHosts(ev, count) {
  const b = dayBucket(ev.code);
  if (count > b.hosts) { b.hosts = count; saveHistory(); }
}

function historyFor(evCode) {
  const allPlayed = [];
  const nights = [];
  for (const day of Object.keys(HISTORY.days).sort()) {
    const d = HISTORY.days[day][evCode];
    if (!d) continue;
    allPlayed.push(...(d.played || []));
    const counts = {};
    (d.played || []).forEach((p) => {
      const k = (p.title || '').toLowerCase();
      counts[k] = counts[k] || { title: p.title, n: 0 };
      counts[k].n++;
    });
    nights.push({
      day,
      played: (d.played || []).length,
      requests: d.requests || 0,
      hosts: d.hosts || 0,
      top: Object.values(counts).sort((a, b) => b.n - a.n).slice(0, 3),
    });
  }
  const ac = {};
  allPlayed.forEach((p) => {
    const k = (p.title || '').toLowerCase();
    ac[k] = ac[k] || { title: p.title, n: 0 };
    ac[k].n++;
  });
  return {
    nights,
    allCount: allPlayed.length,
    allTop: Object.values(ac).sort((a, b) => b.n - a.n).slice(0, 5),
  };
}

/* ---------------------------------------------------------------
   BPM lookup – Spotify Web API (client-credentials, zdarma)
--------------------------------------------------------------- */
function readEnv() {
  try {
    const txt = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
    txt.split('\n').forEach((line) => {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    });
  } catch (e) { /* .env chybí – BPM zadává DJ ručně */ }
}
readEnv();

const SPOTIFY = {
  clientId: process.env.SPOTIFY_CLIENT_ID,
  clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
  token: null,
  tokenAt: 0,
};
const SPOTIFY_ON = !!(SPOTIFY.clientId && SPOTIFY.clientSecret);

function getJson(url, headers = {}) {
  return new Promise((resolve) => {
    const req = https.get(url, { headers: { 'User-Agent': 'DJRequest/1.0', ...headers } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        try { resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: JSON.parse(body) }); }
        catch { resolve({ ok: false, status: res.statusCode, data: null }); }
      });
    });
    req.setTimeout(8000, () => { req.destroy(); resolve({ ok: false, status: 0, data: null }); });
    req.on('error', () => resolve({ ok: false, status: 0, data: null }));
  });
}

function postForm(url, data, auth) {
  return new Promise((resolve) => {
    const body = new URLSearchParams(data).toString();
    const u = new URL(url);
    const req = https.request({
      hostname: u.hostname, port: u.port, path: u.path, method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
        ...(auth ? { Authorization: 'Basic ' + Buffer.from(auth).toString('base64') } : {}),
      },
    }, (res) => {
      let b = '';
      res.on('data', (c) => (b += c));
      res.on('end', () => {
        try { resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, data: JSON.parse(b) }); }
        catch { resolve({ ok: false, data: null }); }
      });
    });
    req.setTimeout(8000, () => { req.destroy(); resolve({ ok: false, data: null }); });
    req.on('error', () => resolve({ ok: false, data: null }));
    req.write(body);
    req.end();
  });
}

async function spotifyToken() {
  if (Date.now() - SPOTIFY.tokenAt < 55 * 60 * 1000) return SPOTIFY.token;
  const res = await postForm('https://accounts.spotify.com/api/token', { grant_type: 'client_credentials' }, `${SPOTIFY.clientId}:${SPOTIFY.clientSecret}`);
  if (res.ok && res.data && res.data.access_token) {
    SPOTIFY.token = res.data.access_token;
    SPOTIFY.tokenAt = Date.now();
    return SPOTIFY.token;
  }
  return null;
}

async function spotifyBpm(title, artist) {
  const token = await spotifyToken();
  if (!token) return { bpm: null, autoTitle: null, autoArtist: null };
  const q = encodeURIComponent(`${title} ${artist}`.trim());
  const search = await getJson(`https://api.spotify.com/v1/search?q=${q}&type=track&limit=1`, { Authorization: `Bearer ${token}` });
  const track = search.ok && search.data && search.data.tracks && search.data.tracks.items && search.data.tracks.items[0];
  if (!track) return { bpm: null, autoTitle: null, autoArtist: null };
  const feat = await getJson(`https://api.spotify.com/v1/audio-features/${track.id}`, { Authorization: `Bearer ${token}` });
  const bpm = feat.ok && feat.data && feat.data.tempo ? Math.round(feat.data.tempo) : null;
  return { bpm, autoTitle: track.name || null, autoArtist: track.artists && track.artists[0] ? track.artists[0].name : null };
}

async function lookupBpm(title, artist) {
  if (SPOTIFY_ON) return spotifyBpm(title, artist);
  return { bpm: null, autoTitle: null, autoArtist: null };
}

function broadcast(ev, event, payload) {
  io.to(roomOf(ev.code)).emit(event, payload);
}
function broadcastBans(ev) {
  broadcast(ev, 'bans:count', { count: ev.bans.size });
}

/* ---------------------------------------------------------------
   Socket.IO
--------------------------------------------------------------- */

/* ---------- Omezení rychlosti (anti-flood / ochrana PINu) ---------- */
const rateMap = new Map(); // klíč → { n, t }
setInterval(() => {
  const now = Date.now();
  for (const [k, r] of rateMap) if (now - r.t > 120000) rateMap.delete(k);
}, 60000).unref();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const r = rateMap.get(key) || { n: 0, t: now };
  if (now - r.t > windowMs) { r.n = 0; r.t = now; }
  r.n++;
  rateMap.set(key, r);
  return r.n <= max;
}
function ipOf(socket) {
  const h = socket.handshake || {};
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(h.address);
  const fwd = ((local || process.env.RENDER) && h.headers && (h.headers['cf-connecting-ip'] || h.headers['x-forwarded-for'])) || '';
  return String(fwd).split(',')[0].trim() || h.address || '?';
}

io.on('connection', (socket) => {
  socket.data = {};
  /* každý handler prožene try/catch, aby poškozená/neplatná zpráva neshodila server */
  const origOn = socket.on.bind(socket);
  socket.on = function (event, fn) {
    return origOn(event, function (...args) {
      try { return fn.apply(this, args); }
      catch (e) { console.error('CHYBA zprávy [' + event + ']:', e && e.message); }
    });
  };

  /* -- DJ se připojí / vytvoří event ------------------------- */
  socket.on('dj:join', ({ code, name, pin, session }, ack) => {
    code = String(code || '').toUpperCase().trim();
    console.log('[join-dj] code=' + (code || '(náhodný)') + ' name=' + String(name || '').slice(0, 20));
    const login = (session && djSessions.get(session)) || null;
    if (!rateLimit('dj:' + ipOf(socket), 20, 60000)) {
      return ack && ack({ ok: false, error: 'Příliš mnoho pokusů. Zkus to za chvíli.' });
    }
    const joinOrCreate = (ev, created) => {
      socket.join(roomOf(ev.code));
      socket.data = { role: 'dj', code: ev.code, ev };
      ev.djs.add(socket.id);
      saveStore();
      ack && ack({ ok: true, created: !!created, pin: ev.pin, event: serializeEvent(ev) });
    };
    if (code) {
      if (events.has(code)) {
        const ev = events.get(code);
        const isOwner = login && ev.dj === login;
        if (ev.pin && !isOwner && String(pin || '') !== ev.pin) {
          return ack && ack({ ok: false, needPin: true, error: 'Zadej PIN k tomuto eventu.' });
        }
        if (!ev.pin) { ev.pin = genPin(); saveStore(); }
        return joinOrCreate(ev, false);
      }
      if (code.length >= 3) {
        const ev = createEvent(code, name);
        ev.pin = String(pin || '').trim() || genPin();
        ev.dj = login || null;
        saveStore();
        return joinOrCreate(ev, true);
      }
      return ack && ack({ ok: false, error: 'Kód musí mít alespoň 3 znaky.' });
    }
    const ev = createEvent('', name);
    ev.pin = String(pin || '').trim() || genPin();
    ev.dj = login || null;
    saveStore();
    joinOrCreate(ev, true);
  });

  /* -- DJ účet: registrace / přihlášení / návrat --------------- */
  const myEventList = (login) => [...events.values()]
    .filter((ev) => ev.dj === login)
    .map((ev) => ({
      code: ev.code, name: ev.name, open: ev.open,
      createdAt: ev.createdAt, seq: ev.seq, hosts: ev.hosts.size,
    }))
    .sort((a, b) => b.createdAt - a.createdAt);

  socket.on('dj:register', ({ login, name, password }, ack) => {
    login = String(login || '').toLowerCase().trim();
    password = String(password || '');
    if (!rateLimit('reg:' + ipOf(socket), 5, 60000)) {
      return ack && ack({ ok: false, error: 'Příliš mnoho pokusů. Zkus to za chvíli.' });
    }
    if (!DJ_LOGIN_RE.test(login)) {
      return ack && ack({ ok: false, error: 'Účet musí mít 3–64 znaků (písmena, číslice, . _ @ + -).' });
    }
    if (password.length < 5) {
      return ack && ack({ ok: false, error: 'Heslo musí mít aspoň 5 znaků.' });
    }
    if (djAccounts.has(login)) {
      return ack && ack({ ok: false, error: 'Účet už existuje. Zkus se přihlásit.' });
    }
    const salt = crypto.randomBytes(8).toString('hex');
    const acc = { login, name: sanitize(name, 60) || login, salt, passHash: hashPass(password, salt), createdAt: Date.now() };
    djAccounts.set(login, acc);
    saveStore();
    const session = genSession(login);
    saveStore();
    ack && ack({ ok: true, session, name: acc.name, events: myEventList(login) });
  });

  socket.on('dj:login', ({ login, password }, ack) => {
    login = String(login || '').toLowerCase().trim();
    if (!rateLimit('login:' + ipOf(socket), 6, 30000)) {
      return ack && ack({ ok: false, error: 'Příliš mnoho pokusů. Zkus to za chvíli.' });
    }
    const acc = djAccounts.get(login);
    if (!acc || hashPass(String(password || ''), acc.salt) !== acc.passHash) {
      return ack && ack({ ok: false, error: 'Špatný účet nebo heslo.' });
    }
    const session = genSession(login);
    saveStore();
    ack && ack({ ok: true, session, name: acc.name, events: myEventList(login) });
  });

  socket.on('dj:me', ({ session }, ack) => {
    const login = session && djSessions.get(session);
    const acc = login && djAccounts.get(login);
    if (!acc) return ack && ack({ ok: false });
    ack && ack({ ok: true, name: acc.name, events: myEventList(login) });
  });

  socket.on('dj:logout', ({ session }, ack) => {
    if (session) djSessions.delete(session);
    saveStore();
    ack && ack({ ok: true });
  });

  /* -- DJ nastaví téma obrazovky (barvy atd.) ---------------- */
  socket.on('dj:theme', ({ code, theme }, ack) => {
    const ev = djGuard();
    if (!ev) { ack && ack({ ok: false }); return; }
    const th = (theme && theme.accent) ? { accent: String(theme.accent).slice(0, 9), preset: theme.preset || null } : null;
    ev.theme = th;
    saveStore();
    broadcast(ev, 'theme', th);
    ack && ack({ ok: true, theme: th });
  });

  /* -- Host se připojí k eventu ------------------------------ */
  socket.on('host:join', ({ code, clientId, nick }, ack) => {
    code = String(code || '').toUpperCase().trim();
    const remote = ipOf(socket);
    console.log('[join] host', remote, 'code=' + String(code), 'clientId=' + String(clientId).slice(0, 8));
    if (!rateLimit('host:' + remote, 300, 60000)) {
      console.log('[join] RATE-LIMIT pro', remote);
      return ack && ack({ ok: false, error: 'Příliš mnoho pokusů. Zkus to za chvíli.' });
    }
    const ev = events.get(code);
    if (!ev) {
      console.log('[join] neexistuje event', code);
      ack && ack({ ok: false, error: 'Event s tímto kódem neexistuje. Zkontroluj kód od DJe.' });
      return;
    }
    const hostId = clientId || socket.id;
    const ackBanned = (ack, fallback) => {
      const ban = ev.bans.get(hostId);
      ack && ack({ ok: false, banned: true, error: fallback || 'Tvůj přístup k akci byl zakázán.', reason: ban ? ban.reason : undefined });
    };
    if (isBanned(ev, hostId)) {
      console.log('[join] BANUTY host', String(hostId).slice(0, 8), 'event', code);
      return ackBanned(ack);
    }
    let nickErr = null, nickBanned = false;
    if (nick) {
      const r2 = trySetNick(ev, hostId, nick);
      if (r2 && r2.error) { nickErr = r2.error; nickBanned = !!r2.banned; }
    }
    if (isBanned(ev, hostId)) {
      return ackBanned(ack, 'Byl jsi vyhozen: nevhodné jméno.');
    }
    socket.join(roomOf(ev.code));
    socket.data = { role: 'host', code: ev.code, ev, clientId: hostId };
    ev.hosts.set(socket.id, { joinedAt: Date.now() });
    if (ev.hosts.size > ev.maxHosts) { ev.maxHosts = ev.hosts.size; saveStore(); }
    recordHosts(ev, ev.hosts.size);
    const mine = [...ev.requests.values()].filter((r) => r.hostId === hostId).map((r) => ser(ev, r));
    const myNick = (ev.nicks.get(hostId) || {}).name || null;
    const offenses = ev.offenses.get(hostId) || 0;
    const floor = [...ev.requests.values()].filter((r) => ['pending', 'accepted', 'playing'].includes(r.status)).map((r) => ser(ev, r));
    ack && ack({ ok: true, me: pub(hostId), event: { code: ev.code, name: ev.name, open: ev.open, announce: ev.announce, theme: ev.theme, rules: ev.rules, fire: floorCount(ev), contest: serializeContest(ev) }, requests: mine, floor, myNick, offenses, nickErr, nickBanned });
    broadcast(ev, 'hosts:count', { hosts: ev.hosts.size });
  });

  /* -- Host smaže svá data (GDPR: „právo být zapomenut") ---- */
  socket.on('host:forget', (_p, ack) => {
    const ev = socket.data.ev;
    if (!ev || socket.data.role !== 'host') { ack && ack({ ok: false }); return; }
    const hostId = socket.data.clientId;
    for (const [id, r] of [...ev.requests]) {
      if (r.hostId === hostId) {
        ev.requests.delete(id);
        broadcast(ev, 'request:delete', { id });
      }
    }
    for (const r of ev.requests.values()) r.votes.delete(hostId);
    ev.nicks.delete(hostId);
    ev.bans.delete(hostId);
    ev.offenses.delete(hostId);
    ev.offWarnings.delete(hostId);
    ev.hosts.delete(socket.id);
    socket.leave(roomOf(ev.code));
    const list = pushSubs.get(ev.code) || [];
    pushSubs.set(ev.code, list.filter((s) => !(s.role === 'host' && s.clientId === hostId)));
    if (ev.contest) {
      ev.contest.hostVoted.delete(hostId);
      ev.contest.votes.delete(hostId);
    }
    saveStore();
    broadcastBans(ev);
    broadcast(ev, 'hosts:count', { hosts: ev.hosts.size });
    ack && ack({ ok: true });
  });

  /* -- TV obrazovka (read-only) ------------------------------ */
  socket.on('view:join', ({ code }, ack) => {
    code = String(code || '').toUpperCase().trim();
    const ev = events.get(code);
    if (!ev) { ack && ack({ ok: false, error: 'Event neexistuje.' }); return; }
    socket.join(roomOf(ev.code));
    socket.data = { role: 'view', code: ev.code, ev };
    ack && ack({ ok: true, event: serializeEvent(ev) });
  });

  /* ---------------------------------------------------------
     HOST: profil (přezdívka)
     --------------------------------------------------------- */
  function trySetNick(ev, hostId, nick) {
    if (isBanned(ev, hostId)) return false;
    const clean = sanitize(nick, 20);
    if (!clean) return false;
    const w = badWord(clean);
    if (w) {
      const off = addOffense(ev, hostId, `nevhodné jméno (${w})`);
      return { error: `Jméno obsahuje nevhodné slovo (${w}).${isBanned(ev, hostId) ? ' Byl jsi vyhozen.' : ''}`, banned: isBanned(ev, hostId), offenses: off };
    }
    const last = ev.nicks.get(hostId);
    if (last && last.name === clean) return true;      // opětovné připojení se stejným jménem
    if (last && Date.now() - last.at < 30000) return false; // jiná změna jména max 1×/30 s
    ev.nicks.set(hostId, { name: clean, at: Date.now() });
    saveStore();
    broadcast(ev, 'host:nick', { hostId: pub(hostId), name: clean });
    return true;
  }
  socket.on('host:profile', ({ code, nick }, ack) => {
    if (socket.data.role !== 'host' || !socket.data.ev) { ack && ack({ ok: false }); return; }
    const ev = socket.data.ev;
    const r = trySetNick(ev, socket.data.clientId, nick);
    if (r && r.error) return ack && ack({ ok: false, error: r.error, banned: !!r.banned, offenses: r.offenses });
    ack && ack({ ok: !!r, nick: (ev.nicks.get(socket.data.clientId) || {}).name || null });
  });

  /* ---------------------------------------------------------
     HOST: žádost o skladbu (anti-spam + moderace)
     --------------------------------------------------------- */
  socket.on('host:request', async ({ title, artist, nick, msg }, ack) => {
    const ev = socket.data.role === 'host' ? socket.data.ev : null;
    if (!ev) { ack && ack({ ok: false, error: 'Event neexistuje. Připoj se nejdřív.' }); return; }
    const hostId = socket.data.clientId;
    if (!rateLimit('req:' + ipOf(socket), 40, 60000)) { ack && ack({ ok: false, error: 'Příliš mnoho pokusů. Zkus to za chvíli.' }); return; }
    if (isBanned(ev, hostId)) { ack && ack({ ok: false, banned: true, error: 'Tvůj přístup byl zakázán.' }); return; }

    title = sanitize(title);
    artist = sanitize(artist);
    msg = sanitize(msg, 60);
    if (!title) { ack && ack({ ok: false, error: 'Zadej název skladby.' }); return; }

    // moderace obsahu
    const bad = badWord(`${title} ${artist} ${msg}`);
    if (bad) {
      const off = addOffense(ev, hostId, `nevhodné slovo „${bad}“`);
      const banned = isBanned(ev, hostId);
      ack && ack({
        ok: false, offenses: off, banned,
        error: banned
          ? `Byl jsi vyhozen: opakovaný nevhodný obsah. Najdi prosím DJe osobně.`
          : `Text obsahuje nevhodné slovo (${bad}). Pošli to prosím jinak.`,
      });
      return;
    }

    // seznam „tohle nehraju“
    const blockedWord = blockedHit(ev, title, artist);
    if (blockedWord) {
      ack && ack({ ok: false, error: `DJ tohle dnes nehraje: „${blockedWord}“. Zkus něco jiného.` });
      return;
    }

    // anti-spam
    if (!ev.open) { ack && ack({ ok: false, error: 'DJ má momentálně uzavřeno. Zkus to za pár minut.' }); return; }
    const now = Date.now();
    const waitMs = COOLDOWN_MS - (now - (ev.cooldown.get(hostId) || 0));
    if (waitMs > 0) {
      const hits = (ev.spamHits.get(hostId) || 0) + 1;
      ev.spamHits.set(hostId, hits);
      if (hits >= SPAM_MAX) { ev.spamHits.delete(hostId); addOffense(ev, hostId, 'opakovaný spam'); }
      ack && ack({ ok: false, error: `Zkus to za ${Math.ceil(waitMs / 1000)} s.` });
      return;
    }
    // limit žádostí na hosta za hodinu (nastavuje DJ)
    const limit = ev.rules.limitPerHour;
    if (limit > 0) {
      const recent = [...ev.requests.values()]
        .filter((r) => r.hostId === hostId && now - r.requestedAt < 3600000)
        .map((r) => r.requestedAt).sort((a, b) => a - b);
      if (recent.length >= limit) {
        const mins = Math.max(1, Math.ceil((recent[recent.length - limit] + 3600000 - now) / 60000));
        ack && ack({ ok: false, error: `Limit je ${limit} žádosti za hodinu. Další můžeš poslat za ${mins} min.` });
        return;
      }
    }
    const activeForHost = [...ev.requests.values()]
      .filter((r) => r.hostId === hostId && ['pending', 'accepted', 'playing'].includes(r.status)).length;
    if (activeForHost >= MAX_ACTIVE) {
      const hits = (ev.spamHits.get(hostId) || 0) + 1;
      ev.spamHits.set(hostId, hits);
      if (hits >= SPAM_MAX) { ev.spamHits.delete(hostId); addOffense(ev, hostId, 'opakovaný spam'); }
      ack && ack({ ok: false, error: `Už máš ${activeForHost} aktivní žádosti (max ${MAX_ACTIVE}).` });
      return;
    }

    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8).toUpperCase();
    const nickClean = sanitize(nick, 20);
    const req = {
      id, hostId, title, artist,
      nick: nickClean || null, msg: msg || null,
      bpm: null, bpmSource: 'none', status: 'pending', queueIndex: null,
      requestedAt: now, votes: new Map(),
    };
    if (nickClean) { ev.nicks.set(hostId, { name: nickClean, at: now }); }

    const info = await lookupBpm(title, artist);
    if (info.bpm) { req.bpm = info.bpm; req.bpmSource = 'auto'; }
    req.autoMatch = info.autoTitle && info.autoTitle.toLowerCase() !== title.toLowerCase()
      ? { title: info.autoTitle, artist: info.autoArtist } : null;

    ev.cooldown.set(hostId, now);
    ev.spamHits.delete(hostId);
    ev.requests.set(id, req);
    saveStore();
    recordRequest(ev);
    broadcast(ev, 'request:new', ser(ev, req));
    notifyRole(ev, 'dj', { title: '🎵 Nová žádost', body: `${req.title}${req.artist ? ' – ' + req.artist : ''}${req.nick ? ' (' + req.nick + ')' : ''}`, url: '/dj', tag: 'newreq-' + ev.code });
    ack && ack({ ok: true, id: req.id, request: ser(ev, req) });
  });

  /* -- HOST: univerzální kontrola role (host + ev + ban) ------ */
  function hostGuard() {
    if (socket.data.role !== 'host' || !socket.data.ev) return null;
    if (isBanned(socket.data.ev, socket.data.clientId)) return null;
    return socket.data.ev;
  }

  /* -- Host hlasuje o skladbu (👍/👎) ------------------------- */
  socket.on('host:vote', ({ id, dir }, ack) => {
    const ev = hostGuard();
    if (!ev) { ack && ack({ ok: false }); return; }
    const r = ev.requests.get(id);
    if (!r) { ack && ack({ ok: false, error: 'Žádost neexistuje.' }); return; }
    const d = dir === 1 ? 1 : -1;
    const hostId = socket.data.clientId;
    if (r.votes.get(hostId) === d) r.votes.delete(hostId);
    else r.votes.set(hostId, d);
    saveStore();
    broadcast(ev, 'request:update', ser(ev, r));
    ack && ack({ ok: true, myVote: r.votes.get(hostId) || null, request: ser(ev, r) });
  });

  /* -- Host: 🔥 pálení parketu -------------------------------- */
  socket.on('host:fire', (_p, ack) => {
    const ev = hostGuard();
    if (!ev) { ack && ack({ ok: false }); return; }
    const now = Date.now();
    const hostId = socket.data.clientId;
    if (now - (ev.fireAt.get(hostId) || 0) < FIRE_COOLDOWN) {
      ack && ack({ ok: false, error: 'Klid, vteřinku.' });
      return;
    }
    ev.fireAt.set(hostId, now);
    ev.fires.push(now);
    broadcast(ev, 'floorfire', { count: floorCount(ev) });
    ack && ack({ ok: true, count: floorCount(ev) });
  });

  /* -- Host: hlas ve „Skladbě večera" -------------------------- */
  socket.on('host:contestvote', ({ id }, ack) => {
    const ev = hostGuard();
    if (!ev) { ack && ack({ ok: false }); return; }
    const c = ev.contest;
    const hostId = socket.data.clientId;
    if (!c || !c.active) { ack && ack({ ok: false, error: 'Soutěž není aktivní.' }); return; }
    if (c.hostVoted.has(hostId)) { ack && ack({ ok: false, error: 'Už jsi hlasoval.' }); return; }
    if (!c.songs.some((s) => s.id === id)) { ack && ack({ ok: false, error: 'Tahle skladba v soutěži není.' }); return; }
    c.hostVoted.set(hostId, id);
    c.votes.set(id, (c.votes.get(id) || 0) + 1);
    saveStore();
    broadcast(ev, 'contest', serializeContest(ev));
    const song = c.songs.find((s) => s.id === id);
    broadcast(ev, 'contest:vote', {
      nick: (ev.nicks.get(hostId) || {}).name || null,
      title: song ? song.title : '',
      votes: c.votes.get(id) || 0,
    });
    ack && ack({ ok: true, myId: id, contest: serializeContest(ev) });
  });

  /* -- Registrace odběru push notifikací ---------------------- */
  socket.on('push:subscribe', ({ code, role, clientId, subscription }, ack) => {
    const ev = events.get(String(code || '').toUpperCase().trim());
    if (!ev || !subscription || !subscription.endpoint) { ack && ack({ ok: false }); return; }
    if (socket.data.ev !== ev || (role === 'dj' && socket.data.role !== 'dj')) { ack && ack({ ok: false }); return; }
    addPushSub(ev, role === 'dj' ? 'dj' : 'host', socket.data.clientId || null, subscription);
    ack && ack({ ok: true });
  });

  socket.on('push:unsubscribe', ({ subscription }, ack) => {
    if (subscription && subscription.endpoint) removePushSub(subscription.endpoint);
    ack && ack({ ok: true });
  });

  /* ---------------------------------------------------------
     DJ
     --------------------------------------------------------- */
  function djGuard() {
    if (socket.data.role !== 'dj') return null;
    return socket.data.ev;
  }

  socket.on('dj:decide', ({ id, action }, ack) => {
    const ev = djGuard();
    const r = ev && ev.requests.get(id);
    if (!r) { ack && ack({ ok: false, error: 'Žádost neexistuje.' }); return; }
    if (action === 'accept') {
      r.status = 'accepted'; r.queueIndex = ++ev.seq;
    } else if (action === 'reject') {
      r.status = 'rejected';
    } else { ack && ack({ ok: false, error: 'Neznámá akce.' }); return; }
    r.decidedAt = Date.now();
    saveStore();
    broadcast(ev, 'request:update', ser(ev, r));
    notifyRole(ev, 'host',
      { title: r.status === 'accepted' ? '✓ Přijato!' : '✕ Zamítnuto', body: `${r.title}${r.artist ? ' – ' + r.artist : ''}`, url: '/host?code=' + ev.code, tag: 'my-' + ev.code },
      r.hostId);
    ack && ack({ ok: true });
  });

  socket.on('dj:nowplaying', ({ id }, ack) => {
    const ev = djGuard();
    const r = ev && ev.requests.get(id);
    if (!r || r.status !== 'accepted') { ack && ack({ ok: false }); return; }
    [...ev.requests.values()].forEach((x) => {
      if (x.status === 'playing') { x.status = 'accepted'; broadcast(ev, 'request:update', ser(ev, x)); }
    });
    r.status = 'playing';
    saveStore();
    broadcast(ev, 'request:update', ser(ev, r));
    notifyRole(ev, 'host',
      { title: '▶ Teď tě hraju!', body: `${r.title}${r.artist ? ' – ' + r.artist : ''}`, url: '/host?code=' + ev.code, tag: 'my-' + ev.code },
      r.hostId);
    ack && ack({ ok: true });
  });

  socket.on('dj:reorder', ({ ids }, ack) => {
    const ev = djGuard();
    if (!ev || !Array.isArray(ids)) { ack && ack({ ok: false }); return; }
    const active = [...ev.requests.values()]
      .filter((r) => r.status === 'accepted' || r.status === 'playing')
      .sort((a, b) => a.queueIndex - b.queueIndex);
    const byId = new Map(active.map((r) => [r.id, r]));
    const seen = new Set();
    const order = [];
    ids.forEach((id) => { if (byId.has(id) && !seen.has(id)) { seen.add(id); order.push(byId.get(id)); } });
    active.forEach((r) => { if (!seen.has(r.id)) order.push(r); });
    const slots = active.map((r) => r.queueIndex);
    const changed = [];
    order.forEach((r, i) => { if (r.queueIndex !== slots[i]) { r.queueIndex = slots[i]; changed.push(r); } });
    if (changed.length) {
      saveStore();
      changed.forEach((r) => broadcast(ev, 'request:update', ser(ev, r)));
    }
    ack && ack({ ok: true });
  });

  socket.on('dj:bpm', ({ id, bpm }, ack) => {
    const ev = djGuard();
    const r = ev && ev.requests.get(id);
    if (!r) { ack && ack({ ok: false }); return; }
    const n = parseInt(bpm, 10);
    if (isNaN(n) || n < 20 || n > 240) { ack && ack({ ok: false, error: 'BPM musí být 20–240.' }); return; }
    r.bpm = n; r.bpmSource = 'manual';
    saveStore();
    broadcast(ev, 'request:update', ser(ev, r));
    ack && ack({ ok: true });
  });

  socket.on('dj:play', ({ id }, ack) => {
    const ev = djGuard();
    const r = ev && ev.requests.get(id);
    if (!r) { ack && ack({ ok: false }); return; }
    r.status = 'played'; r.playedAt = Date.now();
    saveStore();
    recordPlay(ev, r);
    broadcast(ev, 'request:update', ser(ev, r));
    notifyRole(ev, 'host',
      { title: '🏁 Odehráno', body: `${r.title}${r.artist ? ' – ' + r.artist : ''} · díky za skladbu!`, url: '/host?code=' + ev.code, tag: 'my-' + ev.code },
      r.hostId);
    ack && ack({ ok: true });
  });

  socket.on('dj:delete', ({ id }, ack) => {
    const ev = djGuard();
    if (!ev) { ack && ack({ ok: false }); return; }
    if (ev.requests.delete(id)) {
      saveStore();
      broadcast(ev, 'request:delete', { id });
      ack && ack({ ok: true });
    } else ack && ack({ ok: false });
  });

  socket.on('dj:open', ({ open }, ack) => {
    const ev = djGuard();
    if (!ev) { ack && ack({ ok: false }); return; }
    ev.open = !!open;
    saveStore();
    broadcast(ev, 'event:open', { open: ev.open });
    ack && ack({ ok: true, open: ev.open });
  });

  socket.on('dj:history', (_p, ack) => {
    const ev = djGuard();
    if (!ev) { ack && ack({ ok: false }); return; }
    ack && ack({ ok: true, history: historyFor(ev.code) });
  });

  /* -- DJ hláška hostům -------------------------------------- */
  socket.on('dj:rules', (data, ack) => {
    const ev = djGuard();
    if (!ev) { ack && ack({ ok: false }); return; }
    ev.rules = cleanRules(data);
    saveStore();
    broadcast(ev, 'rules', ev.rules);
    ack && ack({ ok: true, rules: ev.rules });
  });

  socket.on('dj:announce', ({ text }, ack) => {
    const ev = djGuard();
    if (!ev) { ack && ack({ ok: false }); return; }
    const t = sanitize(text, 120);
    if (!t) {
      // prázdná hláška → zrušení
      ev.announce = null;
      saveStore();
      broadcast(ev, 'announce', null);
      ack && ack({ ok: true, cleared: true });
      return;
    }
    const w = badWord(t);
    if (w) { ack && ack({ ok: false, error: `Hláška obsahuje nevhodné slovo (${w}).` }); return; }
    ev.announce = { text: t, at: Date.now() };
    saveStore();
    broadcast(ev, 'announce', ev.announce);
    notifyRole(ev, 'host',
      { title: '📢 Zpráva z DJe', body: t, url: '/host?code=' + ev.code, tag: 'ann-' + ev.code });
    ack && ack({ ok: true });
  });

  /* -- Soutěž „Skladba večera" -------------------------------- */
  socket.on('dj:contest', ({ action }, ack) => {
    const ev = djGuard();
    if (!ev) { ack && ack({ ok: false }); return; }
    if (action === 'open') {
      if (ev.contest && ev.contest.active) return ack && ack({ ok: false, error: 'Soutěž už běží.' });
      const pool = [...ev.requests.values()]
        .filter((r) => r.status === 'accepted' || r.status === 'playing')
        .sort((a, b) => (b.votes.size - a.votes.size) || (a.requestedAt - b.requestedAt))
        .slice(0, CONTEST_LIMIT);
      if (pool.length < 2) return ack && ack({ ok: false, error: 'Potřebuju aspoň 2 přijaté skladby.' });
      ev.contest = {
        active: true, startedAt: Date.now(), closedAt: null,
        songs: pool.map((r) => ({ id: r.id, title: r.title })),
        votes: new Map(), hostVoted: new Map(), winner: null,
      };
      saveStore();
      broadcast(ev, 'contest', serializeContest(ev));
      notifyRole(ev, 'host',
        { title: '🏆 Skladba večera!', body: 'Zahlasujte v aplikaci.', url: '/host?code=' + ev.code, tag: 'ct-' + ev.code });
      ack && ack({ ok: true, contest: serializeContest(ev) });
    } else if (action === 'close') {
      const c = ev.contest;
      if (!c || !c.active) return ack && ack({ ok: false, error: 'Soutěž neběží.' });
      c.active = false; c.closedAt = Date.now();
      let bestId = null, best = 0;
      c.songs.forEach((s) => {
        const v = c.votes.get(s.id) || 0;
        if (v > best) { best = v; bestId = s.id; }
      });
      if (bestId) {
        const r = ev.requests.get(bestId);
        c.winner = { id: bestId, title: (r && r.title) || '', nick: r ? (r.nick || (ev.nicks.get(r.hostId) || {}).name) : null, votes: best };
      }
      saveStore();
      broadcast(ev, 'contest', serializeContest(ev));
      ack && ack({ ok: true, contest: serializeContest(ev) });
    } else ack && ack({ ok: false });
  });

  /* -- DJ ban hosta (odznak zamykání) ------------------------- */
  socket.on('dj:ban', ({ hostId, reason }, ack) => {
    const ev = djGuard();
    if (!ev || !hostId) { ack && ack({ ok: false }); return; }
    const known = [...ev.nicks.keys(), ...[...ev.requests.values()].map((r) => r.hostId)];
    hostId = known.find((h) => pub(h) === hostId) || hostId;
    banHost(ev, hostId, String(reason || 'ručně DJem').trim() || 'ručně DJem');
    ack && ack({ ok: true });
  });

  /* -- DJ: seznam banovaných hostů --------------------------- */
  socket.on('dj:bans', (_p, ack) => {
    const ev = djGuard();
    if (!ev) { ack && ack({ ok: false }); return; }
    ack && ack({
      ok: true,
      bans: [...ev.bans.entries()]
        .map(([hostId, b]) => ({
          hostId,
          nick: b.nick || (ev.nicks.get(hostId) || {}).name || null,
          reason: b.reason || '',
          words: b.words || [],
          at: b.at || 0,
        }))
        .sort((a, b) => b.at - a.at),
    });
  });

  /* -- DJ: odbanování hosta ---------------------------------- */
  socket.on('dj:unban', ({ hostId }, ack) => {
    const ev = djGuard();
    if (!ev || !hostId) { ack && ack({ ok: false }); return; }
    const removed = ev.bans.delete(hostId);
    ev.offenses.delete(hostId);
    ev.offWarnings.delete(hostId);
    saveStore();
    broadcastBans(ev);
    ack && ack({ ok: true, removed });
  });

  /* -- Demo žádost -------------------------------------------- */
  socket.on('dj:demo', (_p, ack) => {
    const ev = djGuard();
    if (!ev) { ack && ack({ ok: false }); return; }
    const SONGS = [
      { t: 'Jump Around', a: 'House of Pain' },
      { t: 'Sandstorm', a: 'Darude' },
      { t: 'Levels', a: 'Avicii' },
      { t: 'Blue (Da Ba Dee)', a: 'Eiffel 65' },
      { t: 'Around the World', a: 'Daft Punk' },
      { t: 'Destination Calabria', a: 'Alex Gaudino' },
      { t: 'Children', a: 'Robert Miles' },
      { t: 'Be Faithful', a: 'Fatman Scoop' },
    ];
    const s = SONGS[Math.floor(Math.random() * SONGS.length)];
    const req = {
      id: 'demo' + Date.now().toString(36),
      hostId: 'demo:' + socket.id, title: s.t, artist: s.a,
      nick: 'Demo', msg: null, bpm: null, bpmSource: 'none', status: 'pending',
      queueIndex: null, requestedAt: Date.now(), votes: new Map(),
    };
    ev.requests.set(req.id, req);
    saveStore();
    broadcast(ev, 'request:new', ser(ev, req));
    ack && ack({ ok: true });
  });

  socket.on('disconnect', () => {
    if (socket.data.ev) {
      const ev = socket.data.ev;
      ev.hosts.delete(socket.id);
      ev.djs.delete(socket.id);
      if (socket.data.role === 'host') {
        recordHosts(ev, ev.hosts.size);
        broadcast(ev, 'hosts:count', { hosts: ev.hosts.size });
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`\n  D123 · DJ Request v${require('./package.json').version} běží:  http://localhost:${PORT}`);
  console.log(`  Rozcestník:   ${PORT} /`);
  console.log(`  Host:         http://localhost:${PORT}/host`);
  console.log(`  DJ:           http://localhost:${PORT}/dj`);
  console.log(`  TV:           http://localhost:${PORT}/tv`);
  console.log(`  Auto BPM: ${SPOTIFY_ON ? 'ZAPNUTO' : 'vypnuto (DJ zadá ručně → .env.example)'}`);
  console.log(`  Zákazová slova: ${BANNED.size}, ban po ${BAN_AFTER} prohřešcích`);
  console.log(`  Push: ${VAPID_PUBLIC ? 'VAPID OK' : 'vypnuto'} · vyžaduje HTTPS (localhost/tunel)`);
  startAutoTunnel();
  console.log(`  ⚠ Když měníš kód, restartuj server (Ctrl+C, npm start)!\n`);
});

/* ---------- Auto-tunel (Cloudflare Quick Tunnel spravovaný serverem) ----------
   Spustí se při AUTO_TUNNEL=1 (viz deploy/install-macos.sh). Veřejná adresa
   se uloží do data/public-url.txt a zobrazí v DJ obrazovce. Tunel se sám
   restartuje, když spadne. */
const PUB_URL_FILE = path.join(__dirname, 'data', 'public-url.txt');
let autoTunnelChild = null;
let autoTunnelURL = null;
function startAutoTunnel() {
  if (process.env.AUTO_TUNNEL !== '1') return;
  const cf = path.join(__dirname, 'cloudflared');
  if (!fs.existsSync(cf)) { console.log('  Auto-tunel: cloudflared chybí (stáhne se přes ./tunnel.sh)'); return; }
  const logURL = (chunk) => {
    const m = String(chunk).match(/https:\/\/[a-z0-9.-]+\.trycloudflare\.com/);
    if (m && m[0] !== autoTunnelURL) {
      autoTunnelURL = m[0];
      try {
        fs.mkdirSync(path.dirname(PUB_URL_FILE), { recursive: true });
        fs.writeFileSync(PUB_URL_FILE, autoTunnelURL);
      } catch (e) { /* bez zápisu */ }
      console.log(`  Veřejná adresa: ${autoTunnelURL}  (rozešli hostům)`);
    }
  };
  const spawnTunnel = () => {
    autoTunnelChild = spawn(cf, ['tunnel', '--no-autoupdate', '--url', 'http://localhost:' + PORT], { stdio: ['ignore', 'pipe', 'pipe'] });
    autoTunnelChild.stdout.on('data', logURL);
    autoTunnelChild.stderr.on('data', logURL);
    autoTunnelChild.on('exit', () => {
      console.log('  ↻ Tunel spadl, restartuji za 3 s…');
      setTimeout(spawnTunnel, 3000);
    });
  };
  spawnTunnel();
  const killTunnel = () => { try { autoTunnelChild && autoTunnelChild.kill(); } catch (e) { /* */ } };
  process.on('exit', killTunnel);
  process.on('SIGTERM', () => { killTunnel(); process.exit(0); });
  process.on('SIGINT', () => { killTunnel(); process.exit(0); });
}