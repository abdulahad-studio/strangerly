'use strict';
/* Strangerly — anonymous stranger text chat. Made by Abdul Ahad. */
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const app = express();
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));
app.get('/health', (req, res) => res.json({ ok: true, online: clients.size, queued: queue.length }));
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8192 });

/* ---------- contact masking ---------- */
const BN = '০১২৩৪৫৬৭৮৯';
function maskContacts(text) {
  let t = String(text);
  // emails
  t = t.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[hidden]');
  // urls (http, www, bare domains with common tlds)
  t = t.replace(/\b(?:https?:\/\/|www\.)[^\s]+/gi, '[hidden]');
  t = t.replace(/\b[a-z0-9-]+\.(?:com|net|org|io|me|bd|info|xyz|site|online|app|dev|co|tv|gg|link|page)\b[^\s]*/gi, '[hidden]');
  // social handles / messenger apps with handle
  t = t.replace(/\b(?:whatsapp|telegram|imo|messenger|facebook|instagram|snapchat|viber|signal)\s*[:@]?\s*@?[A-Za-z0-9._-]{3,}/gi, '[hidden]');
  t = t.replace(/(^|\s)@[A-Za-z0-9._]{3,}/g, '$1[hidden]');
  // phone-like: sequences of digits (EN or BN) with spaces/dashes/dots, 7+ digits total
  t = t.replace(new RegExp(`[+${BN}0-9][${BN}0-9\\s.\\-()]{5,}[${BN}0-9]`, 'g'), (m) => {
    const digits = m.replace(/[^0-9০-৯]/g, '');
    return digits.length >= 7 ? '[hidden]' : m;
  });
  // spelled-out-ish long digit runs already covered; bkash/nagad word + number handled by phone rule
  return t;
}

/* ---------- profanity / sexual-content masking ---------- */
// English + Banglish stems. Matched as whole words only (so "class",
// "hello", "assessment" are untouched), with common evasions handled:
// spaced/dotted letters (s e x, s.e.x), leet (s3x, fvck via u/v), repeats (fuuuck).
const PROFANITY_STEMS = [
  'sex', 'sexy', 'fuck', 'pussy', 'dick', 'cock', 'penis', 'vagina', 'nipple',
  'boob', 'tit', 'asshole', 'bitch', 'bastard', 'slut', 'whore', 'porn', 'porno',
  'horny', 'cum', 'masturbat', 'orgasm', 'nude', 'naked', 'rape', 'rapist',
  'anal', 'blowjob', 'handjob', 'dildo', 'condom', 'erection', 'sperm', 'milf',
  'motherfucker', 'bullshit', 'shit', 'piss', 'cunt', 'wank', 'jerkoff',
  // Banglish vulgar / sexual slang
  'chud', 'chudi', 'choda', 'chod', 'magi', 'randi', 'khanki', 'bainchod',
  'benchod', 'banchod', 'madarchod', 'putki', 'dhon', 'nunu', 'hoga',
  'bhoda', 'voda', 'laura', 'leura', 'chutmarani',
];
// Bengali-script vulgar stems (substring match; these are specific enough
// not to hit normal Bengali words).
const PROFANITY_BN = [
  'চুদ', 'চোদ', 'মাগী', 'রেন্ডি', 'খানকি', 'বাইনচোদ', 'মাদারচোদ', 'পুটকি',
  'ধোন', 'নুনু', 'হোগা', 'গুদ', 'ভোদা', 'ল্যাওড়া', 'চুতমারানি', 'হারামি',
  'শুয়োরের বাচ্চা', 'কুত্তার বাচ্চা',
];
const LEET = { a: 'a@4', e: 'e3', i: 'i1!|', o: 'o0', s: 's$5', t: 't7', l: 'l1', g: 'g9', b: 'b8', u: 'uv', c: 'ck', k: 'kc' };
function stemPattern(stem) {
  return stem.split('').map((ch) => `[${LEET[ch] || ch}]+`).join('[^a-z0-9]{0,2}');
}
const PROFANITY_RE = new RegExp(
  `(?<![a-z0-9])(${PROFANITY_STEMS.map(stemPattern).join('|')})(?:s|es|ing|ed|er|ers|y)?(?![a-z0-9])`,
  'gi'
);
const PROFANITY_PHRASES = [
  /\bsend\s+(?:me\s+)?nudes?\b/gi,
  /\bkill\s+yourself\b/gi,
  /\bkys\b/gi,
];
function maskProfanity(text) {
  let t = String(text);
  for (const re of PROFANITY_PHRASES) t = t.replace(re, '•••');
  t = t.replace(PROFANITY_RE, '•••');
  for (const w of PROFANITY_BN) t = t.split(w).join('•••');
  return t;
}
function maskText(text) { return maskProfanity(maskContacts(text)); }

/* ---------- state (in-memory only) ---------- */
const clients = new Set();
let queue = []; // waiting clients
const reports = []; // {at, reason, lastMessages:[masked]} capped, in-memory
const ipHits = new Map(); // hashedIp -> {count, resetAt, blockedUntil}

function hashIp(ip) {
  return crypto.createHash('sha256').update(String(ip || 'unknown')).digest('hex').slice(0, 16);
}
function ipAllowed(h) {
  const now = Date.now();
  let r = ipHits.get(h);
  if (!r || now > r.resetAt) { r = { count: 0, resetAt: now + 60000, blockedUntil: 0 }; ipHits.set(h, r); }
  if (now < r.blockedUntil) return false;
  r.count++;
  if (r.count > 30) { r.blockedUntil = now + 5 * 60000; return false; } // 30 connects/min per IP
  return true;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of ipHits) if (now > v.resetAt && now > v.blockedUntil) ipHits.delete(k); }, 300000).unref();

function send(ws, obj) { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function onlineCount() { return clients.size; }
function broadcastOnline() { for (const c of clients) send(c.ws, { type: 'online', count: onlineCount() }); }

function compatible(a, b) {
  if (a === b) return false;
  if (a.blocked.has(b.id) || b.blocked.has(a.id)) return false;
  return true;
}
function score(a, b) {
  let s = 0;
  if (a.intent && b.intent && a.intent === b.intent) s += 2;
  if (a.intent === 'listen' && b.intent === 'vent') s += 3;
  if (a.intent === 'vent' && b.intent === 'listen') s += 3;
  const shared = a.interests.filter((i) => b.interests.includes(i)).length;
  s += shared;
  if (a.mood && b.mood && a.mood === b.mood) s += 2;
  if (a.campus && b.campus && a.campus === b.campus) s += 4;
  return s;
}
function tryMatch(client) {
  // best compatible partner in queue; if none with score>0 and client waited, caller decides fallback
  let best = null, bestScore = -1;
  for (const other of queue) {
    if (!compatible(client, other)) continue;
    const s = score(client, other);
    if (s > bestScore) { bestScore = s; best = other; }
  }
  if (!best) return false;
  if (bestScore === 0 && Date.now() - client.queuedAt < 8000 && queue.length > 1) return false; // brief wait for better match
  queue = queue.filter((c) => c !== best && c !== client);
  pair(client, best);
  return true;
}
function pair(a, b) {
  a.partner = b; b.partner = a;
  a.state = b.state = 'chatting';
  a.history = []; b.history = [];
  const shared = a.interests.filter((i) => b.interests.includes(i));
  const sameCampus = !!(a.campus && b.campus && a.campus === b.campus);
  send(a.ws, { type: 'matched', shared, sameCampus });
  send(b.ws, { type: 'matched', shared, sameCampus });
}
function enqueue(client) {
  client.state = 'queued'; client.queuedAt = Date.now(); client.partner = null;
  if (!queue.includes(client)) queue.push(client);
  send(client.ws, { type: 'queued', online: onlineCount() });
  if (!tryMatch(client)) {
    // fallback: after 8s match anyone compatible
    client.fallbackTimer = setTimeout(() => { if (client.state === 'queued') tryMatch(client); }, 8100);
  }
}
function leavePartner(client, notifyType) {
  const p = client.partner;
  client.partner = null;
  if (p) {
    p.partner = null; p.state = 'idle';
    send(p.ws, { type: notifyType || 'partner-left' });
  }
}

function applyPrefs(client, m) {
  if (!m || typeof m !== 'object') return;
  if (typeof m.intent === 'string') client.intent = ['listen', 'vent', 'adda', 'deep'].includes(m.intent) ? m.intent : '';
  if (typeof m.mood === 'string') client.mood = ['sad', 'chat', 'english', 'probashi', 'culture'].includes(m.mood) ? m.mood : '';
  if (Array.isArray(m.interests)) client.interests = m.interests.filter((x) => typeof x === 'string' && x.length <= 20).slice(0, 5);
  if (typeof m.campus === 'string') client.campus = m.campus.trim().toLowerCase().slice(0, 60);
}
const GAME_KINDS = new Set(['invite', 'accept', 'decline', 'story-line', 'match-choice', 'quiz-answer']);
function sanitizeGame(p) {
  if (!p || typeof p !== 'object' || !GAME_KINDS.has(p.kind)) return null;
  const out = { kind: p.kind };
  if (['story', 'match', 'quiz'].includes(p.game)) out.game = p.game;
  if (p.story && typeof p.story === 'object') out.story = { title: maskText(String(p.story.title || '').slice(0, 80)), opening: maskText(String(p.story.opening || '').slice(0, 300)) };
  if (Array.isArray(p.pairs)) out.pairs = p.pairs.slice(0, 5).map((x) => Array.isArray(x) ? x.slice(0, 2).map((y) => maskText(String(y).slice(0, 60))) : []);
  if (Array.isArray(p.qids)) out.qids = p.qids.filter((x) => Number.isInteger(x) && x >= 0 && x < 1000).slice(0, 5);
  if (typeof p.text === 'string') out.text = maskText(p.text.trim().slice(0, 220));
  if (Number.isInteger(p.round) && p.round >= 0 && p.round < 10) out.round = p.round;
  if (Number.isInteger(p.choice) && p.choice >= 0 && p.choice < 10) out.choice = p.choice;
  return out;
}
wss.on('connection', (ws, req) => {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const h = hashIp(ip);
  if (!ipAllowed(h)) { send(ws, { type: 'error', message: 'Too many connections. Please wait a few minutes.' }); ws.close(1013, 'rate limit'); return; }
  const client = {
    id: crypto.randomBytes(8).toString('hex'), ws, ipHash: h,
    state: 'idle', partner: null, intent: '', mood: '', campus: '', interests: [],
    blocked: new Set(), history: [], msgTimes: [], queuedAt: 0, fallbackTimer: null, alive: true,
  };
  clients.add(client);
  send(ws, { type: 'welcome', online: onlineCount() });
  broadcastOnline();

  ws.on('pong', () => { client.alive = true; });
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    if (!m || typeof m.type !== 'string') return;
    switch (m.type) {
      case 'find': {
        if (client.state === 'chatting') leavePartner(client, 'partner-left');
        applyPrefs(client, m);
        enqueue(client);
        break;
      }
      case 'next': {
        queue = queue.filter((c) => c !== client);
        leavePartner(client, 'partner-left');
        applyPrefs(client, m);
        enqueue(client);
        break;
      }
      case 'stop': {
        queue = queue.filter((c) => c !== client);
        leavePartner(client, 'partner-left');
        client.state = 'idle';
        break;
      }
      case 'message': {
        if (!client.partner) return;
        const now = Date.now();
        client.msgTimes = client.msgTimes.filter((t) => now - t < 10000);
        if (client.msgTimes.length >= 15) { send(ws, { type: 'error', message: 'Slow down a little.' }); return; }
        client.msgTimes.push(now);
        let text = typeof m.text === 'string' ? m.text.trim().slice(0, 1000) : '';
        if (!text) return;
        text = maskText(text);
        const quote = typeof m.quote === 'string' ? maskText(m.quote.slice(0, 200)) : '';
        client.history.push(text); if (client.history.length > 20) client.history.shift();
        if (client.partner) { client.partner.history.push(text); if (client.partner.history.length > 20) client.partner.history.shift(); }
        send(client.partner.ws, { type: 'message', text, quote: quote || undefined, id: m.id });
        send(ws, { type: 'sent', id: m.id, text });
        break;
      }
      case 'typing': {
        if (client.partner) send(client.partner.ws, { type: 'typing', typing: !!m.typing });
        break;
      }
      case 'reaction': {
        if (client.partner && typeof m.emoji === 'string' && m.emoji.length <= 8)
          send(client.partner.ws, { type: 'reaction', emoji: m.emoji, id: m.id });
        break;
      }
      case 'game': {
        if (!client.partner) return;
        const now = Date.now();
        client.msgTimes = client.msgTimes.filter((t) => now - t < 10000);
        if (client.msgTimes.length >= 30) return;
        client.msgTimes.push(now);
        const payload = sanitizeGame(m.payload);
        if (payload) send(client.partner.ws, { type: 'game', payload });
        break;
      }
      case 'kind-goodbye': {
        if (client.partner) send(client.partner.ws, { type: 'kind-goodbye' });
        break;
      }
      case 'report': {
        const p = client.partner;
        if (p) {
          client.blocked.add(p.id); p.blocked.add(client.id);
          reports.push({ at: new Date().toISOString(), reason: String(m.reason || 'report').slice(0, 60), lastMessages: client.history.slice(-10) });
          if (reports.length > 500) reports.shift();
          leavePartner(client, 'partner-left');
        }
        send(ws, { type: 'reported' });
        enqueue(client);
        break;
      }
      case 'block': {
        const p = client.partner;
        if (p) { client.blocked.add(p.id); p.blocked.add(client.id); leavePartner(client, 'partner-left'); }
        enqueue(client);
        break;
      }
    }
  });
  ws.on('close', () => {
    queue = queue.filter((c) => c !== client);
    if (client.fallbackTimer) clearTimeout(client.fallbackTimer);
    leavePartner(client, 'partner-left');
    clients.delete(client);
    broadcastOnline();
  });
  ws.on('error', () => {});
});

setInterval(() => {
  for (const c of clients) {
    if (!c.alive) { c.ws.terminate(); continue; }
    c.alive = false; try { c.ws.ping(); } catch {}
  }
}, 30000).unref();

server.listen(PORT, () => console.log(`Strangerly listening on ${PORT}`));
module.exports = { maskContacts, maskProfanity, maskText };
