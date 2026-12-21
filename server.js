'use strict';
/* Strangerly BD — anonymous stranger text chat for Bangladesh. Made by Abdul Ahad. */
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const zlib = require('zlib');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const app = express();
app.disable('x-powered-by');
// Never let phones cache the HTML: a stale cached page once kept a broken
// script alive after the fix was already live (empty chips/search/countdown).
/* Animated warning-character videos. The GitHub connector can only push
   UTF-8 text, so each MP4 is stored base64-encoded in assets/warnN.mp4.b64
   and decoded once here, then served as a normal video file with range
   support so phones can start playing instantly. */
const warnVideoCache = {};
function warnVideo(step, ext) {
  const key = step + '.' + ext;
  if (warnVideoCache[key] !== undefined) return warnVideoCache[key];
  try {
    const b64 = fs.readFileSync(path.join(__dirname, 'assets', `warn${step}.${ext}.b64`), 'utf8');
    warnVideoCache[key] = Buffer.from(b64.replace(/\s+/g, ''), 'base64');
  } catch { warnVideoCache[key] = null; }
  return warnVideoCache[key];
}
app.get('/assets/warn:step(\\d).:ext(mp4|webm)', (req, res) => {
  const step = Number(req.params.step);
  const buf = step >= 1 && step <= 6 ? warnVideo(step, req.params.ext) : null;
  if (!buf) return res.status(404).json({ error: 'not found' });
  res.setHeader('Content-Type', req.params.ext === 'webm' ? 'video/webm' : 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  const range = req.headers.range;
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range);
  if (m) {
    let start = m[1] === '' ? buf.length - Number(m[2] || 0) : Number(m[1]);
    let end = m[1] === '' || m[2] === '' ? buf.length - 1 : Math.min(Number(m[2]), buf.length - 1);
    if (!(start >= 0 && start <= end && start < buf.length)) {
      res.setHeader('Content-Range', `bytes */${buf.length}`);
      return res.status(416).end();
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${buf.length}`);
    res.setHeader('Content-Length', end - start + 1);
    return res.end(buf.subarray(start, end + 1));
  }
  res.setHeader('Content-Length', buf.length);
  return res.end(buf);
});
/* Share/favicon images, same base64-in-repo pattern as the warning videos,
   so Messenger/Facebook link previews get a real og:image. */
const imageCache = {};
app.get('/assets/:name(og-image\\.jpg|icon-512\\.png|apple-touch-icon\\.png)', (req, res) => {
  const name = req.params.name;
  if (imageCache[name] === undefined) {
    try {
      const b64 = fs.readFileSync(path.join(__dirname, 'assets', name + '.b64'), 'utf8');
      imageCache[name] = Buffer.from(b64.replace(/\s+/g, ''), 'base64');
    } catch { imageCache[name] = null; }
  }
  const buf = imageCache[name];
  if (!buf) return res.status(404).json({ error: 'not found' });
  res.setHeader('Content-Type', name.endsWith('.jpg') ? 'image/jpeg' : 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('Content-Length', buf.length);
  return res.end(buf);
});
/* ---- speed: gzip text responses (HTML 483KB -> ~130KB after extracting
   embedded warning audio/stills to lazy /assets; gzip cuts it further) ---- */
const gzipCache = new Map();
function sendGz(req, res, body, type, cache) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', cache);
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '') && buf.length > 512) {
    const key = type + ':' + buf.length + ':' + crypto.createHash('sha1').update(buf).digest('hex');
    if (!gzipCache.has(key)) { if (gzipCache.size > 8) gzipCache.clear(); gzipCache.set(key, zlib.gzipSync(buf, { level: 9 })); }
    const gz = gzipCache.get(key);
    res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', gz.length); return res.end(gz);
  }
  res.setHeader('Content-Length', buf.length); return res.end(buf);
}
app.get(['/', '/index.html'], (req, res) => {
  try { sendGz(req, res, fs.readFileSync(path.join(__dirname, 'public', 'index.html')), 'text/html; charset=utf-8', 'no-cache'); }
  catch { res.status(500).send('error'); }
});
/* ---- PWA: manifest + service worker (shell cache, offline fallback) ---- */
app.get('/manifest.webmanifest', (req, res) => sendGz(req, res, JSON.stringify({
  name: 'Strangerly BD', short_name: 'Strangerly BD', start_url: '/', scope: '/', display: 'standalone',
  background_color: '#05231b', theme_color: '#05231b', lang: 'en', dir: 'ltr',
  description: 'Anonymous chat with a stranger from anywhere in Bangladesh. 18+ only.',
  icons: [
    { src: '/assets/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/assets/apple-touch-icon.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
  ],
}), 'application/manifest+json', 'public, max-age=86400'));
app.get('/sw.js', (req, res) => sendGz(req, res, `
const C='strangerly-v7';const SHELL=['/','/manifest.webmanifest','/assets/icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);
 if(e.request.method!=='GET'||u.pathname.startsWith('/api/')||u.pathname==='/health')return;
 if(u.pathname.startsWith('/assets/')){e.respondWith(caches.match(e.request).then(h=>h||fetch(e.request).then(r=>{const cl=r.clone();caches.open(C).then(c=>c.put(e.request,cl));return r})));return;}
 e.respondWith(fetch(e.request).then(r=>{const cl=r.clone();caches.open(C).then(c=>c.put('/',cl));return r}).catch(()=>caches.match('/')));});
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(clients.matchAll({type:'window'}).then(ws=>ws[0]?ws[0].focus():clients.openWindow('/')))});`,
  'text/javascript; charset=utf-8', 'no-cache'));
/* lazy warning audio + stills (were embedded base64 in HTML) */
app.get('/assets/:name(warn-audio[1-6]\.mp3|warn-girl\.webp|warn-boy\.webp)', (req, res) => {
  const name = req.params.name;
  if (imageCache[name] === undefined) {
    try { imageCache[name] = Buffer.from(fs.readFileSync(path.join(__dirname, 'assets', name + '.b64'), 'utf8').replace(/\s+/g, ''), 'base64'); }
    catch { imageCache[name] = null; }
  }
  const buf = imageCache[name];
  if (!buf) return res.status(404).json({ error: 'not found' });
  res.setHeader('Content-Type', name.endsWith('.mp3') ? 'audio/mpeg' : 'image/webp');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('Content-Length', buf.length);
  return res.end(buf);
});
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    else res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
  }
}));
app.get('/health', (req, res) => res.json({ ok: true, online: clients.size, queued: queue.length }));
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 420000 });

/* ---------- contact masking ---------- */
const BN = '০১২৩৪৫৬৭৮৯';
// Normalize emoji / decorative digits to plain digits so they can be masked:
// keycap 0️⃣1️⃣..., circled ①②, dingbat ❶❷, fullwidth ０１, superscript, 🔟 etc.
const EMOJI_DIGITS = {
  '⓪':'0','①':'1','②':'2','③':'3','④':'4','⑤':'5','⑥':'6','⑦':'7','⑧':'8','⑨':'9',
  '⓿':'0','❶':'1','❷':'2','❸':'3','❹':'4','❺':'5','❻':'6','❼':'7','❽':'8','❾':'9','❿':'10',
  '➀':'1','➁':'2','➂':'3','➃':'4','➄':'5','➅':'6','➆':'7','➇':'8','➈':'9','➉':'10',
  '⓵':'1','⓶':'2','⓷':'3','⓸':'4','⓹':'5','⓺':'6','⓻':'7','⓼':'8','⓽':'9','⓾':'10',
  '⁰':'0','¹':'1','²':'2','³':'3','⁴':'4','⁵':'5','⁶':'6','⁷':'7','⁸':'8','⁹':'9',
  '₀':'0','₁':'1','₂':'2','₃':'3','₄':'4','₅':'5','₆':'6','₇':'7','₈':'8','₉':'9',
  '🔟':'10','🄀':'0',
};
function normalizeDigits(text) {
  let t = String(text);
  // keycap sequences: digit + variation selector + combining enclosing keycap
  t = t.replace(/([0-9#*])\uFE0F?\u20E3/g, '$1');
  t = t.replace(/[\uFE0F\u20E3]/g, '');
  // fullwidth digits
  t = t.replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xFF10));
  // circled numbers ⑩-⑳ etc.
  t = t.replace(/[⑩-⑳]/g, (c) => String(c.charCodeAt(0) - 0x2469 + 10));
  for (const [k, v] of Object.entries(EMOJI_DIGITS)) t = t.split(k).join(v);
  return t;
}
// Spelled-out digits (English / Banglish / Bengali), used for long sequences
const SPELLED_DIGITS = {
  zero:'0', one:'1', two:'2', three:'3', four:'4', five:'5', six:'6', seven:'7', eight:'8', nine:'9',
  shunno:'0', ek:'1', dui:'2', tin:'3', char:'4', panch:'5', pach:'5', choy:'6', sat:'7', aat:'8', at:'8', noy:'9',
  'শূন্য':'0', 'এক':'1', 'দুই':'2', 'তিন':'3', 'চার':'4', 'পাঁচ':'5', 'ছয়':'6', 'সাত':'7', 'আট':'8', 'নয়':'9',
};
function spelledDigitCount(text) {
  const tokens = String(text).toLowerCase().split(/[^a-z\u0980-\u09FF]+/).filter(Boolean);
  return tokens.filter((w) => w in SPELLED_DIGITS).length;
}
function extractDigits(text) {
  const t = normalizeDigits(text);
  let d = '';
  for (const ch of t) {
    if (ch >= '0' && ch <= '9') d += ch;
    else if (BN.includes(ch)) d += String(BN.indexOf(ch));
  }
  return d;
}
function maskContactsDetailed(text) {
  let t = normalizeDigits(text);
  const violations = [];
  const addV = (word) => {
    const v = { category: 'Sharing personal info', word,
      reason: 'sharing personal information is not allowed' };
    if (!violations.some((x) => x.word === word)) violations.push(v);
  };
  // emails (store only the type, never the address itself)
  t = t.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, () => { addV('email address'); return '[hidden]'; });
  // urls (http, www, bare domains with common tlds)
  t = t.replace(/\b(?:https?:\/\/|www\.)[^\s]+/gi, () => { addV('link'); return '[hidden]'; });
  t = t.replace(/\b[a-z0-9-]+\.(?:com|net|org|io|me|bd|info|xyz|site|online|app|dev|co|tv|gg|link|page)\b[^\s]*/gi, () => { addV('link'); return '[hidden]'; });
  // social handles / messenger apps with handle
  t = t.replace(/\b(?:whatsapp|telegram|imo|messenger|facebook|instagram|snapchat|viber|signal|bkash|nagad|rocket|upay)\s*[:@]?\s*@?[A-Za-z0-9._-]{3,}/gi, () => { addV('social username'); return '[hidden]'; });
  t = t.replace(/(^|\s)@[A-Za-z0-9._]{3,}/g, (m, p1) => { addV('social username'); return p1 + '[hidden]'; });
  // username-like tokens: word.word or word_word, letters on both sides
  t = t.replace(/\b[A-Za-z][A-Za-z0-9]{1,}(?:[._][A-Za-z0-9]+)+\b/g, (m) => {
    if (m.length >= 5) { addV('social username'); return '[hidden]'; } return m;
  });
  // spelled-out digit sequences: 7+ digit words in a row
  const spelledWords = Object.keys(SPELLED_DIGITS).join('|');
  t = t.replace(new RegExp(`\\b(?:${spelledWords})(?:[\\s,\\-]+(?:${spelledWords})){6,}\\b`, 'gi'),
    () => { addV('phone number'); return '[hidden]'; });
  // phone-like: sequences of digits (EN or BN) with spaces/dashes/dots, 7+ digits total
  t = t.replace(new RegExp(`[+${BN}0-9][${BN}0-9\\s.\\-()]{5,}[${BN}0-9]`, 'g'), (m) => {
    const digits = m.replace(/[^0-9০-৯]/g, '');
    if (digits.length >= 7) { addV('phone number'); return '[hidden]'; } return m;
  });
  // digits separated by emojis/symbols: 017🍑7427😂864, 0*1*7*..., 017#7427#864
  t = t.replace(new RegExp(`[+${BN}0-9](?:[^\\p{L}${BN}0-9]{0,4}[${BN}0-9]){6,}`, 'gu'), (m) => {
    const digits = m.replace(/[^0-9০-৯]/g, '');
    if (digits.length >= 7) { addV('phone number'); return '[hidden]'; } return m;
  });
  const reasons = [...new Set(violations.map((v) => v.reason))];
  return { text: t, reasons, violations };
}
function maskContacts(text) { return maskContactsDetailed(text).text; }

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
  'chud', 'chudi', 'choda', 'chod', 'magi', 'randi', 'khanki', 'kanki', 'bainchod',
  'magibaz', 'fuki', 'choddobeshi', 'haramzaada', 'haramzadi', 'chuddobeshi',
  'benchod', 'banchod', 'madarchod', 'putki', 'dhon', 'nunu', 'hoga',
  'bhoda', 'voda', 'laura', 'leura', 'chutmarani', 'sona', 'chusa', 'chosha',
  'chus', 'chos', 'gandu', 'harami', 'haramjada', 'kutta', 'kutte', 'shuor',
  'shuyor', 'bal', 'khankir', 'magir', 'randir', 'chodna', 'chudna', 'chudir',
  'magibaj', 'lund', 'lauda', 'bhosda', 'chut', 'choot', 'gaand', 'gand',
  'bainchot', 'madarchot', 'khankimagi',
  // expanded English vulgar / sexual / harassment stems
  'fuckin','fucker','fuckboy','fuckgirl','motherfuck','shithead','shitface','shitbag','bullshitting',
  'ass','arse','arsehole','asshat','asswipe','dumbass','jackass','fatass',
  'bitchy','bitching','sonofabitch','bastards','dickhead','dickface','dickpic','cockhead','cocksucker',
  'pussies','pussyhole','vag','clit','clitoris','labia','scrotum','testicle','ballsack','nuttsack',
  'boobie','boobies','titty','titties','tits','nipples','areola','boner','hardon','erections',
  'jizz','semen','precum','facial','creampie','deepthroat','throatfuck','gangbang','threesome','orgy',
  'foursome','hooker','prostitute','lapdance','sexting','sext','nudes','nudity',
  'pornstar','pornhub','xvideo','xvideos','onlyfans','camgirl','camboy','webcamsex','phonesex','cybersex',
  'hornyy','aroused','arousal','kinky','fetish','bdsm','dominatrix','submissive',
  'incest','pedophile','paedophile','pedo','molest','molester','raping','raped','gangrape','daterape',
  'whorehouse','slutty','sluts','thot','skank','tramp','floozy','harlot','trollop',
  'cuntface','twat','prick','wanker','tosser','bollocks','bugger','sodoff','pisshead','pissoff',
  'hellhole','bitchass','punkass','lameass',
  'suckmydick','eatmyass','fuckyou','fuckoff','fuckme','fuckit','shitshow','clusterfuck','mindfuck',
  'dildo','vibrator','buttplug','fleshlight','condoms','lubricant','viagra','cialis','aphrodisiac',
  'hymen','virginity','deflower','sodomize','sodomy','bestiality','necrophilia','exhibitionist','voyeur',
  'upskirt','downblouse',
  'pervert','perverted','perv','creepo','sexist','misogynist','womanizer','playboy','gigolo','casanova',
  'killurself','killyourself','diebitch','gohang','hangyourself','cutyourself','selfharm','suicidal',
  'retard','retarded','cripple','faggot','fag','dyke','tranny','shemale','ladyboy','queerbash',
  'nigger','nigga','negro','coon','chink','gook','paki','raghead','towelhead',
  'bhenchod','behenchod','bhenchodd','madarchodd','chutiya','chutiyapa','gandu','gaandu','lodu','loduchand',
  'randibaaz','randibaz','haramkhor','haramkhori','kamina','kaminey','kamine','nalayak','besharam','behaya',
  'launda','laundiya','laundiyabaz','chakka','hijra','hijda','meetha','gandmara','gandmasti','chutmari',
  'bhosdi','bhosdike','bhosdiwala','madarjaat','behenkelund','terimaa','maakichut','behenkichut','gandphad',
  'lundbazi','lundbaaz','chootmarani','choot','chutmarani','bur','burr','phudi','phuddi','tatte','tatta',
  'jhaant','jhaantu','jhantu','ullukepatthe','gadha','gadhe','suarkebachche','kuttekamine','haramipana',
  // expanded Banglish gali / sexual slang + variants
  'chodachudi','chodachudir','chudachudi','chudachudir','chudirbhai','chudirvai','chudirpo','chudirput',
  'magirpo','magirput','magirbeta','khankirpo','khankirput','khankirbeta','randirpo','randirput',
  'bainchodir','madarchodir','khankimagi','randimagi','magichudi','chodamagi','baler','balerbeta',
  'balerpo','balchal','balchul','chulbal','dhonbal','sonabal','putkimara','putkimar','hogamara','hogamar',
  'gudmara','gudmar','bhudamara','vodamara','lauramara','dhonmara','nunumara','sonamara','chusamara',
  'chushamara','chumma','chummachati','chatachati','chatamara','leura','leuramara','lewra','lewramara',
  'fuckbaj','fuckbaji','sexbaj','sexbaji','pornbaj','nangta','nangto','nangti','nangtapana','nengta',
  'lengta','lengto','nudepic','nudephoto','nudevideo','sexvideo','sexpic','sexphoto','sexchat','sexcall',
  'videocallsex','hotchat','hotpic','hotphoto','hotvideo','garamchat','goromchat',
  'bhodai','bhodaimara','bhodaiya','chagol','chagoler','pagolchoda','paglachoda','bokachoda','bokachudi',
  'bolod','bolodchoda','shuyorerbaccha','shuorerbaccha','kuttarbaccha','kuttarbacha',
  'haramjadar','haramjadarpo','haramjadabeta','bejonma','bejonmar','jaroj','jarojer','jarojbeta','jarojpo',
  'nikrishto','nosto','nostomeye','nostochele','charitrahin','charitrahin','bessha','beshya','bessharpo',
  'potita','potitarpo','ganika','ganikar','dehobebsha','shorirbebsha','malaun','malauner','kafir','kafirer','murtad','nastik','nastiker','dhormohin','beiman','beimaner',
  'gaddar','gaddarer','mirjafor','mirjaforer','rajakar','rajakarer','dalal','dalaler','chamcha','chamchar',
  'chapabaj','chapabaji','bhanda','bhandami','thokbaj','thokbaji','batpar','batpari','cheatbaj','fraudbaj',
  'gushkhor','gushkhori','chor','chorer','dakait','dakaiter','chintai','chintaikari','mastan','mastaner',
  'gunda','gundami','gundabaj','sontashi','sontash','killer','khuni','khunir','hotyakari',
  // Banglish forms of every Bengali-script stem below (audit pair list)
  'vuda','bhuda','buda','vudai','bhudai','bhodai','rendi','rendir','khankire','magire',
  'luccha','luchcha','lucchami','luchchami','maigga','maiga','maigya','bhatar','vatar','bhatari','vatari',
  'porokiya','porokia','dhorshok','dhorshon','dhorshonkari','oshobho','oshobbho','janoar','janwar','janowar',
  'chotolok','chhotolok','beyadob','beadob','fajil','fajlami','itor','itrami','poshu','poshur','shial','sial',
  'hayena','sotin','shotin','rokkhita','rokkhitar','upopotni','upopatni','lompot','lampot','kamuk','kamona',
  'chokka','chhakka','nang','nanger','oshlil','oshlilota','jouno','jounota','jounohoyrani',
  'borbor','borborta','kukurerbaccha','kukurerbachcha','nongrakotha','galigalaj','mukhkarap','mukhkharap',
  'lund','lunda','lauda','lawda','bhosda','bhosdi','chutiya','chutiyapa','haramkhor','kamina','nalayek',
  'besharam','behaya','gadha','gadhar','ullu','ullur','chagolchoda','bhodaimara','vudamara','bhudamara',
  'magibaj','magibaji','randibaj','khankibaj','sonabaj','dhonbaj','balbaj','chudbaj','chodbaj',
  'dehobebsha','shorirbebsha','dehobyabsha','ganika','potita','bessha','beshya','nostomeye','nostochele',
  'charitrahin','bejonma','jaroj','malaun','kafir','murtad','nastik','beiman','gaddar','mirjafor','rajakar',
  'dalal','chamcha','chapabaj','bhondo','bhanda','thokbaj','batpar','gushkhor','chor','dakait','chintaikari',
  'mastan','gunda','khuni','hotyakari','sontashi','chumma','chatachati','nangta','lengta','bokachoda',
  'bolod','pagolchoda','paglachoda','balchal','baler','putkimara','hogamara','gudmara','lauramara',
  'dhonmara','chusamara','chushamara','sonamara','nunumara','haramjada','haramjadar','shuorerbaccha',
  'kuttarbaccha','shuyorerbaccha','kuttar','shuorer','shuyorer','gandu','gaandu','chusa','chosha','chus',
  'sona','dhon','nunu','hoga','gud','putki','laura','leura','lewra','chutmarani','harami','kutta','shuor',
  'shuyor','bal','magi','khanki','randi','bainchod','madarchod','chud','chudi','choda','chod','bhoda','voda',
];
// Bengali-script vulgar stems (substring match; these are specific enough
// not to hit normal Bengali words).
const PROFANITY_BN = [
  'চুদ', 'চোদ', 'মাগী', 'রেন্ডি', 'খানকি', 'বাইনচোদ', 'মাদারচোদ', 'পুটকি',
  'ধোন', 'নুনু', 'হোগা', 'গুদ', 'ভোদা', 'ল্যাওড়া', 'চুতমারানি', 'হারামি',
  'শুয়োরের বাচ্চা', 'কুত্তার বাচ্চা', 'সোনা', 'চোষা', 'চুষ', 'গাণ্ডু', 'কুত্তা',
  'শুয়োর', 'বাল', 'মাগি', 'খানকির', 'মাগীর', 'চুদি', 'চোদা', 'গাঁড়', 'চুত',
  'হারামজাদা', 'ল্যাওড়া', 'ভোদা',
  'চোদাচুদি','চুদাচুদি','চুদির ভাই','চুদির পো','মাগীর পো','খানকির পো','রেন্ডির পো','বাইঞ্চোদ','মাদারচোদের',
  'বালের','বালছাল','পুটকিমারা','হোগামারা','গুদমারা','ভোদামারা','ল্যাওড়ামারা','ধোনমারা','চোষামারা','চুম্মা',
  'চাটাচাটি','ন্যাংটা','নাংটা','লেংটা','গরম চ্যাট','সেক্স ভিডিও','নুড ছবি','বোকাচোদা','বলদচোদা','পাগলচোদা',
  'শুয়োরেরবাচ্চা','কুত্তারবাচ্চা','হারামজাদার','বেজন্মা','জারজ','জারজের','নষ্ট মেয়ে','চরিত্রহীন','বেশ্যা','বেশ্যার পো',
  'পতিতা','গণিকা','দেহ ব্যবসা','মালাউন','কাফির','মুরতাদ','নাস্তিক','বেইমান','গাদ্দার','মীরজাফর','রাজাকার','দালাল',
  'চামচা','চাপাবাজ','ভণ্ড','ঠকবাজ','বাটপার','ঘুষখোর','চোরের','ডাকাত','ছিনতাইকারী','মাস্তান','গুণ্ডা','খুনি',
  'হত্যাকারী','ধর্ষক','ধর্ষণ','যৌন হয়রানি','অশ্লীল','নোংরা কথা','গালিগালাজ','মুখ খারাপ','ছোটলোক','ইতর','ইতরামি',
  'ফাজিল','ফাজলামি','বেয়াদব','বেয়াদব','অসভ্য','বর্বর','জানোয়ার','পশু','কুকুরের বাচ্চা','শিয়াল','হায়েনা',
  'লুচ্চা','লুচ্চামি','লম্পট','কামুক','কামনা','যৌনতা','ছক্কা','মাইগ্যা','মাইগা',
  'ভাতার','ভাতারি','নাং','নাঙ','পরকীয়া','পরকিয়া','রক্ষিতা','উপপত্নী','সতীন',
  'ভুদা','ভূদা','ভুদাই','ভোদাই','রেন্ডির','মাগিরে','খানকিরে','লুচ্চামি','মাইগা','ভাতারি','কানকি','মাগিবাজ','ফুকি','ছদ্দবেশী','হারামজাদি',
  'লুন্ড','লাউডা','ভোসদা','চুতিয়া','হারামখোর','কামিনা','নালায়েক','বেশরম','বেহায়া','গাধা','উল্লু',
  'মাগিবাজ','রেন্ডিবাজ','খানকিবাজ','সোনাবাজ','ধোনবাজ','বালবাজ','চুদবাজ','দেহব্যবসা','শরীর ব্যবসা',
  'নষ্ট ছেলে','ভণ্ডামি','গুণ্ডামি','সন্ত্রাসী','ছিনতাই','ঘুষখোরি','বাটপারি','ঠকবাজি','চাপাবাজি',
  'ডিক','কক','পুসি','সেক্স','ফাক','বিচ','হোর','স্লাট','পর্ন','নুড','হর্নি','বুব','টিট','নিপল',
];
const LEET = { a: 'a@4', e: 'e3', i: 'i1!|', o: 'o0', s: 's$5', t: 't7', l: 'l1', g: 'g9', b: 'b8', u: 'uv', c: 'ck', k: 'kc' };
function stemPattern(stem) {
  return stem.split('').map((ch, i, a) => `[${LEET[ch] || ch}]${i < a.length - 1 ? '+' : ''}`).join('[^a-z0-9]{0,2}');
}
const PROFANITY_RE = new RegExp(
  `(?<![a-z0-9])(${PROFANITY_STEMS.map(stemPattern).join('|')})(?:s|es|ing|ed|ers|er|y|ir|gula|gulo|gulare|gular|ra|der|derke|ta|tare|tate|tay|re|ke|te|i{1,2}|a{1,2}|u{1,2})?(?![a-z0-9])`,
  'gi'
);
/* Category for a matched stem: sexual vs plain disrespect. */
const SEXUAL_STEMS = new Set(('sex sexy fuck pussy dick cock penis vagina nipple boob tit slut whore porn porno horny cum masturbat orgasm nude naked rape rapist anal blowjob handjob dildo condom erection sperm milf cunt wank jerkoff chud chudi choda chod bainchod benchod banchod madarchod putki dhon nunu hoga bhoda voda laura leura chutmarani sona chusa chosha chus chos gandu chodna chudna chudir lund lauda bhosda chut choot gaand gand bainchot madarchot fuckin fucker fuckboy fuckgirl motherfuck dickhead dickpic cocksucker pussies clit clitoris labia scrotum testicle ballsack boobie boobies titty titties tits nipples areola boner hardon jizz semen precum facial creampie deepthroat throatfuck gangbang threesome orgy foursome hooker prostitute lapdance sexting sext nudes nudity pornstar pornhub xvideo xvideos onlyfans camgirl camboy webcamsex phonesex cybersex kinky fetish bdsm dominatrix incest pedophile paedophile pedo molest molester raping raped gangrape whorehouse slutty sluts thot skank tramp harlot twat prick wanker suckmydick fuckyou fuckoff fuckme vibrator buttplug fleshlight condoms viagra hymen virginity sodomize sodomy bestiality necrophilia exhibitionist voyeur upskirt downblouse pervert perverted perv bhenchod behenchod chutiya chutiyapa gaandu randibaaz randibaz laundiyabaz chakka gandmara chutmari bhosdi bhosdike madarjaat behenkelund maakichut behenkichut gandphad lundbazi lundbaaz chootmarani phudi phuddi chodachudi chodachudir chudachudi chudachudir chudirbhai chudirvai chudirpo chudirput magirpo magirput magirbeta khankirpo khankirput khankirbeta randirpo randirput bainchodir madarchodir putkimara putkimar hogamara hogamar gudmara gudmar bhudamara vodamara lauramara dhonmara nunumara sonamara chusamara chushamara chumma chummachati chatachati chatamara leuramara lewramara fuckbaj fuckbaji sexbaj sexbaji pornbaj nangta nangto nangti nangtapana nengta lengta lengto nudepic nudephoto nudevideo sexvideo sexpic sexphoto sexchat sexcall videocallsex hotchat hotpic hotphoto hotvideo garamchat goromchat vuda bhuda buda vudai bhudai bhodai dhorshok dhorshon dhorshonkari lompot lampot kamuk kamona chokka chhakka nang nanger oshlil oshlilota jouno jounota jounohoyrani lunda lawda bhosdi haramkhor sonabaj dhonbaj chudbaj chodbaj gand').split(' '));
const SEXUAL_BN = new Set(['চুদ','চোদ','বাইনচোদ','মাদারচোদ','পুটকি','ধোন','নুনু','হোগা','গুদ','ভোদা','ল্যাওড়া','চুতমারানি','সোনা','চোষা','চুষ','গাণ্ডু','চুদি','চোদা','গাঁড়','চুত','চোদাচুদি','চুদাচুদি','পুটকিমারা','হোগামারা','গুদমারা','ভোদামারা','ল্যাওড়ামারা','ধোনমারা','চোষামারা','চুম্মা','চাটাচাটি','ন্যাংটা','নাংটা','লেংটা','বোকাচোদা','ধর্ষক','ধর্ষণ','যৌন হয়রানি','অশ্লীল','লম্পট','কামুক','কামনা','যৌনতা','ছক্কা','ভুদা','ভূদা','ভুদাই','ভোদাই','ডিক','কক','পুসি','সেক্স','ফাক','হোর','স্লাট','পর্ন','নুড','হর্নি','বুব','টিট','নিপল','সোনাবাজ','ধোনবাজ','চুদবাজ','দেহব্যবসা']);
function normalizeStemWord(w) {
  return String(w).toLowerCase()
    .replace(/[@4]/g, 'a').replace(/3/g, 'e').replace(/[1!|]/g, 'i')
    .replace(/0/g, 'o').replace(/[$5]/g, 's').replace(/7/g, 't')
    .replace(/9/g, 'g').replace(/8/g, 'b').replace(/v/g, 'u')
    .replace(/[^a-z]/g, '').replace(/(.)\1+/g, '$1');
}
const STEM_NORM = [...new Set(PROFANITY_STEMS.map(normalizeStemWord))].sort((a, b) => b.length - a.length);
function categoryForWord(word) {
  const n = normalizeStemWord(word);
  const stem = STEM_NORM.find((st) => st.length >= 3 && n.startsWith(st));
  if (stem && [...SEXUAL_STEMS].some((x) => normalizeStemWord(x) === stem)) return 'Sexual content';
  return 'Disrespecting people';
}
/* Phrase rules with categories. Own wording; context patterns, not just words.
   NOTE false-positive care: "ashole" (= actually) and "dhongsho" (= destruction,
   e.g. "shob dhongsho hoye gelo") are normal words and are NOT banned alone —
   only clearly abusive/threatening patterns with them are. */
const PHRASE_RULES = [
  { re: /\bsend\s+(?:me\s+)?nudes?\b/gi, cat: 'Sexual content' },
  { re: /\bshow\s+(?:me\s+)?(?:your\s+)?(?:body|boobs?|tits?|pussy|dick|nudes?)\b/gi, cat: 'Sexual content' },
  { re: /\bvideo\s*call\s*(?:sex|koro|kor|koren)?\b/gi, cat: 'Sexual content' },
  { re: /\bsex\s*(?:chat|call|video|pic|photo|koro|korbo|korbi|chai|lagbe)\b/gi, cat: 'Sexual content' },
  { re: /\bkill\s+yourself\b/gi, cat: 'Harassment or threats' },
  { re: /\bkys\b/gi, cat: 'Harassment or threats' },
  { re: /\bgo\s+(?:die|hang\s+yourself)\b/gi, cat: 'Harassment or threats' },
  { re: /\b(?:tor|tomar|apnar)\s+(?:ma|maa|bon|bap|baap)\s*(?:ke|re)?\s*(?:chudi|chodi|lagabo|marbo)?\b/gi, cat: 'Disrespecting people' },
  { re: /\b(?:send|dao|pathao|de|den)\b[^.!?]{0,24}\b(?:pic|photo|chobi|selfie|video)\b/gi, cat: 'Asking for photos or personal info' },
  { re: /\b(?:pic|photo|chobi|selfie)\s*(?:dao|pathao|de|den|send)\b/gi, cat: 'Asking for photos or personal info' },
  { re: /\bvideo\s*call\s*(?:e|a)?\s*(?:aso|asho|come|koro|korbo)\b/gi, cat: 'Asking for photos or personal info' },
  { re: /\b(?:rate|dam|price)\s*(?:koto|bolo|bolen)\b/gi, cat: 'Sexual solicitation' },
  { re: /\b(?:taka|tk|money)\s*(?:dibo|pathabo|offer)\b/gi, cat: 'Sexual solicitation' },
  { re: /\b(?:meet|dekha)\s*(?:koro|korbo|kori|korben|hobe)\b[^.!?]{0,20}\b(?:kothay|where|hotel|basha|basa|room)\b/gi, cat: 'Sexual solicitation' },
  { re: /\b(?:fb|facebook|insta|instagram|imo|whatsapp|telegram|tiktok)\s*(?:id|account|profile|link)?\s*(?:dao|de|den|bolo|bolen|ki)\b/gi, cat: 'Asking for personal info' },
  { re: /\b(?:number|num|phone|mobile|sim)\s*(?:dao|de|den|bolo|bolen|ki|ta)\b/gi, cat: 'Asking for personal info' },
  { re: /\b(?:basha|basa|address|thikana|location)\s*(?:dao|de|den|bolo|bolen|kothay|ki)\b/gi, cat: 'Asking for personal info' },
  { re: /\b(?:tumi|apni|tui)\s+(?:chele|meye|male|female|boy|girl)\s*(?:na|naki|\?)/gi, cat: 'Asking for personal info' },
  { re: /\b(?:boyos|age|boyosh)\s*(?:koto|ki)\b/gi, cat: 'Asking for personal info' },
  { re: /\b(?:single|biye|married|bf|gf|boyfriend|girlfriend)\s*(?:acho|achen|ase|ache|naki|\?)/gi, cat: 'Asking for personal info' },
  // dhongsho / asholew only in clearly abusive patterns
  { re: /\b(?:tui|tumi|tor|tore|tomar|apni|apnar)\b[^.!?]{0,16}\bdhongsho\b/gi, cat: 'Disrespecting people' },
  { re: /\bdhongsho\s+(?:hobi|hobe|hoye\s+jabi|hoye\s+jabe|korbo|kore\s+dibo|kore\s+debo)\b/gi, cat: 'Harassment or threats' },
  { re: /\basholew+\s+dhongsho\b/gi, cat: 'Disrespecting people' },
];
const PROFANITY_PHRASES = PHRASE_RULES.map((r) => r.re);
const CATEGORY_REASONS = {
  'Disrespecting people': 'abusive or insulting language is not allowed',
  'Sexual content': 'sexual language is not allowed',
  'Sexual solicitation': 'sexual solicitation is not allowed',
  'Harassment or threats': 'harassment or threats are not allowed',
  'Sharing personal info': 'sharing personal information is not allowed',
  'Asking for personal info': 'asking for personal information is not allowed',
  'Asking for photos or personal info': 'asking for photos or personal information is not allowed',
};
function maskProfanityDetailed(text) {
  let t = String(text).normalize('NFKC').replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '');
  const violations = [];
  const addV = (category, word) => {
    const w = String(word).trim().slice(0, 60);
    if (w && !violations.some((x) => x.category === category && x.word.toLowerCase() === w.toLowerCase()))
      violations.push({ category, word: w, reason: CATEGORY_REASONS[category] || 'rule-breaking language is not allowed' });
  };
  for (const rule of PHRASE_RULES) t = t.replace(rule.re, (m) => { addV(rule.cat, m); return '•••'; });
  t = t.replace(PROFANITY_RE, (m) => { addV(categoryForWord(m), m); return '•••'; });
  for (const w of [...PROFANITY_BN].sort((a, b) => b.length - a.length)) {
    if (t.includes(w)) { addV(SEXUAL_BN.has(w) ? 'Sexual content' : 'Disrespecting people', w); t = t.split(w).join('•••'); }
  }
  const bnRules = [
    { re: /(ছবি|সেলফি|ভিডিও)\s*(দাও|পাঠাও|দে|দেন)/g, cat: 'Asking for photos or personal info' },
    { re: /(নম্বর|নাম্বার|ফোন|ফেসবুক|আইডি|ঠিকানা|বাসা)\s*(দাও|দে|দেন|বলো|বলেন|কী|কি|কোথায়)/g, cat: 'Asking for personal info' },
    { re: /ভিডিও\s*কলে?\s*(আসো|আসেন|করো)/g, cat: 'Asking for photos or personal info' },
    { re: /(তুমি|আপনি)\s*(ছেলে|মেয়ে)\s*(না|নাকি)/g, cat: 'Asking for personal info' },
    { re: /(তুই|তুমি|তোর|তোমার|আপনি|আপনার)[^।.!?]{0,16}ধ্বংস/g, cat: 'Disrespecting people' },
    { re: /ধ্বংস\s*(হবি|হবে|হয়ে যাবি|হয়ে যাবে|করে দেব|করে দিব)/g, cat: 'Harassment or threats' },
  ];
  for (const rule of bnRules) t = t.replace(rule.re, (m) => { addV(rule.cat, m); return '•••'; });
  return { text: t, violations };
}
function maskProfanity(text) { return maskProfanityDetailed(text).text; }
function maskTextDetailed(text) {
  const c = maskContactsDetailed(text);
  const p = maskProfanityDetailed(c.text);
  const violations = [...c.violations, ...p.violations];
  const reasons = [...new Set(violations.map((v) => v.reason))];
  return { text: p.text, reasons, violations };
}
function maskText(text) { return maskTextDetailed(text).text; }


/* Split-number guard: digits sent across several messages in one chat
   (e.g. 4 digits, then 6, then 1) are accumulated per sender for 2 minutes.
   Once the cumulative sequence reaches 7+ digits, digit chunks in the
   current (and following, within window) messages are masked. */
const DIGIT_WINDOW_MS = 120000;
function guardSplitDigits(client, rawText, maskedText) {
  const now = Date.now();
  client.digitLog = (client.digitLog || []).filter((e) => now - e.t < DIGIT_WINDOW_MS);
  const digits = extractDigits(rawText);
  const spelled = spelledDigitCount(rawText);
  const count = digits.length + spelled;
  const letters = (normalizeDigits(rawText).match(/[A-Za-z\u0980-\u09FF]/g) || []).length;
  const digitDominant = count >= 3 && letters <= count;
  if (!digitDominant) {
    // after a split-number block, mask even single trailing digits (4+6+1)
    if (count && client.digitBlockedUntil && now < client.digitBlockedUntil) {
      return { text: maskedText.replace(new RegExp(`[${BN}0-9]+`, 'g'), '[hidden]'), blocked: true };
    }
    return { text: maskedText, blocked: false };
  }
  const prior = client.digitLog.reduce((a, e) => a + e.count, 0);
  client.digitLog.push({ t: now, count });
  if (prior + count >= 7 && prior >= 3) {
    client.digitBlockedUntil = now + DIGIT_WINDOW_MS;
    let t = maskedText.replace(new RegExp(`[+${BN}0-9][${BN}0-9\\s.\\-()]*[${BN}0-9]|[${BN}0-9]+`, 'g'), '[hidden]');
    return { text: t, blocked: true };
  }
  return { text: maskedText, blocked: false };
}

/* ---------- strikes & escalating bans ----------
   Each shield violation = 1 warning (max 1 per message), recorded with its
   category, the exact word/phrase matched and a timestamp.
   Warnings 1-5 show the character; the 6th = a ban. Ban length escalates
   when bans repeat in a chain (each within 7 days of the previous):
   1st ban 1 hour -> 2nd 24 hours -> 3rd 7 days -> 4th permanent.
   Identity = hashed IP + persistent client ID (localStorage, sent as ?cid=).
   Stored in bans.json next to server.js. NOTE: Render free filesystem is
   ephemeral — a restart/redeploy clears bans.json, so bans/history may not
   survive a restart. VPN / new device / cleared storage can also evade, and
   a shared IP (same Wi-Fi/mobile network) can be caught by someone else's ban. */
const BAN_LIMIT = 6, STRIKE_WINDOW_MS = 24 * 60 * 60 * 1000;
const BAN_DURATIONS = [3600e3, 24 * 3600e3, 7 * 24 * 3600e3, null]; // null = permanent
const BAN_LABELS = ['1 hour', '24 hours', '7 days', 'permanent'];
const BAN_CHAIN_MS = 7 * 24 * 3600e3;
const CATEGORY_EXPLANATIONS = {
  'Disrespecting people': 'Rude or insulting words were sent again and again, even after the warnings.',
  'Sexual content': 'Sexual words or content were sent again and again, even after the warnings.',
  'Sexual solicitation': 'Money, meeting or sexual offers were made again and again, even after the warnings.',
  'Harassment or threats': 'Threatening or harassing words were sent again and again, even after the warnings.',
  'Sharing personal info': 'Personal information (number, link or username) was shared again and again, even after the warnings.',
  'Asking for personal info': 'Personal information was asked for again and again, even after the warnings.',
  'Asking for photos or personal info': 'Photos or personal information were asked for again and again, even after the warnings.',
};
const BAN_FILE = process.env.STRANGERLY_BAN_FILE || path.join(__dirname, 'bans.json');
let banStore = { bans: [], strikes: {}, history: [] };
try {
  const raw = JSON.parse(fs.readFileSync(BAN_FILE, 'utf8'));
  if (raw && Array.isArray(raw.bans)) {
    banStore = { bans: raw.bans, strikes: raw.strikes || {},
      history: Array.isArray(raw.history) ? raw.history
        : raw.bans.map((b) => ({ id: b.id, ipHash: b.ipHash, cidHash: b.cidHash, created: b.created, until: b.until, level: 1 })) };
  }
} catch {}
let banSaveTimer = null;
function saveBans() {
  if (banSaveTimer) return;
  banSaveTimer = setTimeout(() => { banSaveTimer = null;
    try { fs.writeFileSync(BAN_FILE, JSON.stringify(banStore)); } catch {}
  }, 250); banSaveTimer.unref && banSaveTimer.unref();
}
function sameIdentity(rec, ipHash, cidHash) {
  return !!((cidHash && rec.cidHash === cidHash) || (ipHash && rec.ipHash === ipHash));
}
function activeBan(ipHash, cidHash) {
  const now = Date.now();
  banStore.bans = banStore.bans.filter((b) => b.permanent || b.until > now);
  return banStore.bans.find((b) => sameIdentity(b, ipHash, cidHash)) || null;
}
/* Level of the NEXT ban: count the chain of past bans for this identity,
   each within 7 days of the next one. 0=1h, 1=24h, 2=7d, 3=permanent. */
function nextBanLevel(ipHash, cidHash, now) {
  now = now || Date.now();
  const past = banStore.history
    .filter((b) => sameIdentity(b, ipHash, cidHash) && b.created <= now)
    .sort((a, b) => b.created - a.created);
  let level = 0, cursor = now;
  for (const b of past) {
    if (cursor - b.created <= BAN_CHAIN_MS) { level++; cursor = b.created; }
    else break;
  }
  return Math.min(level, 3);
}
function nextBanInfo(client) {
  const level = nextBanLevel(client.ipHash, client.cidHash);
  return { level, durationMs: BAN_DURATIONS[level], label: BAN_LABELS[level],
    permanent: BAN_DURATIONS[level] === null,
    afterLabel: level < 3 ? BAN_LABELS[level + 1] : null };
}
function banPayload(b) {
  const label = b.durationLabel || BAN_LABELS[b.level || 0] || '24 hours';
  return { type: 'banned', banId: b.id, reason: b.reason, reasons: b.reasons,
    category: b.category || 'Disrespecting people',
    explanation: b.explanation || CATEGORY_EXPLANATIONS[b.category] || '',
    words: b.words || [], violations: b.violations || [],
    level: b.level || 0, durationLabel: label, permanent: !!b.permanent,
    nextBanLabel: (b.level || 0) < 3 ? BAN_LABELS[(b.level || 0) + 1] : null,
    until: b.permanent ? null : b.until,
    remainingMs: b.permanent ? null : Math.max(0, b.until - Date.now()),
    appealEmail: 'abdulahadshamim45@gmail.com',
    message: b.permanent
      ? 'You are permanently banned from Strangerly BD.'
      : `You are banned from Strangerly BD for ${label}.` };
}
function strikeKeys(client) {
  const keys = ['ip:' + client.ipHash];
  if (client.cidHash) keys.push('cid:' + client.cidHash);
  return keys;
}
function normalizeViolations(input) {
  if (!input) return [];
  const arr = Array.isArray(input) ? input : [input];
  return arr.map((v) => typeof v === 'string'
    ? { category: 'Disrespecting people', word: '', reason: v }
    : { category: v.category || 'Disrespecting people', word: String(v.word || '').slice(0, 60),
        reason: v.reason || CATEGORY_REASONS[v.category] || 'rule-breaking language is not allowed' })
    .filter((v) => v.reason);
}
function recordViolation(client, input) {
  const violations = normalizeViolations(input);
  if (!violations.length) return null;
  const now = Date.now();
  const reasons = [...new Set(violations.map((v) => v.reason))];
  let count = 0;
  const allEvents = [];
  for (const k of strikeKeys(client)) {
    let r = banStore.strikes[k];
    if (!r || now - r.updated > STRIKE_WINDOW_MS) r = { count: 0, reasons: [], events: [], updated: now };
    r.count++; r.updated = now;
    r.reasons = [...new Set([...(r.reasons || []), ...reasons])].slice(-6);
    r.events = [...(r.events || []),
      ...violations.map((v) => ({ category: v.category, word: v.word, reason: v.reason, at: now, count: r.count }))].slice(-40);
    banStore.strikes[k] = r; count = Math.max(count, r.count);
    allEvents.push(...r.events);
  }
  saveBans();
  const reason = reasons.join('; ');
  const category = violations[0].category;
  const words = [...new Set(violations.map((v) => v.word).filter(Boolean))];
  if (count >= BAN_LIMIT) {
    const info = nextBanInfo(client);
    // aggregate every recorded violation in this warning run, deduped
    const seen = new Set(), events = [];
    for (const e of allEvents.sort((a, b) => a.at - b.at)) {
      const key = e.at + '|' + e.category + '|' + e.word.toLowerCase();
      if (!seen.has(key)) { seen.add(key); events.push(e); }
    }
    const catCount = {};
    for (const e of events) catCount[e.category] = (catCount[e.category] || 0) + 1;
    const topCategory = Object.entries(catCount).sort((a, b) => b[1] - a[1])[0][0];
    const banWords = [...new Set(events.map((e) => e.word).filter(Boolean))].slice(0, 10);
    const ban = { id: 'ST-' + crypto.randomBytes(4).toString('hex').toUpperCase(),
      ipHash: client.ipHash, cidHash: client.cidHash || '', reason,
      reasons: [...new Set(events.map((e) => e.reason))],
      category: topCategory, explanation: CATEGORY_EXPLANATIONS[topCategory] || '',
      words: banWords, violations: events.slice(-20),
      level: info.level, durationMs: info.durationMs, durationLabel: info.label,
      permanent: info.permanent, created: now,
      until: info.permanent ? null : now + info.durationMs };
    banStore.bans.push(ban);
    banStore.history.push({ id: ban.id, ipHash: ban.ipHash, cidHash: ban.cidHash,
      created: now, until: ban.until, permanent: ban.permanent, level: ban.level,
      category: ban.category, words: ban.words });
    if (banStore.history.length > 2000) banStore.history = banStore.history.slice(-2000);
    for (const k of strikeKeys(client)) delete banStore.strikes[k];
    saveBans();
    return { count, limit: BAN_LIMIT, reason, category, words, ban, nextBan: info };
  }
  return { count, limit: BAN_LIMIT, reason, category, words, ban: null, nextBan: nextBanInfo(client) };
}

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
  if (a.district && b.district && a.district === b.district) s += 10;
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
/* Country flag only: derive a 2-letter country code from proxy headers,
   else a cached IP lookup. City/IP are never shown or stored. */
const countryCache = new Map(); // ipHash -> {code, exp}
function validCountry(c) {
  c = String(c || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(c) && c !== 'XX' && c !== 'T1' ? c : '';
}
function headerCountry(req) {
  for (const h of ['cf-ipcountry', 'x-vercel-ip-country', 'cloudfront-viewer-country', 'x-country-code', 'x-geo-country', 'x-appengine-country']) {
    const c = validCountry(req.headers[h]);
    if (c) return c;
  }
  return '';
}
function isPrivateIp(ip) {
  return !ip || ip === '::1' || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::ffff:127\.|fe80:)/i.test(ip);
}
async function lookupCountry(ip, ipHash) {
  if (isPrivateIp(ip)) return '';
  const hit = countryCache.get(ipHash);
  if (hit && hit.exp > Date.now()) return hit.code;
  let code = '';
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    const r = await fetch('https://ipwho.is/' + encodeURIComponent(ip) + '?fields=success,country_code', { signal: ctrl.signal });
    clearTimeout(t);
    if (r.ok) { const j = await r.json(); if (j && j.success !== false) code = validCountry(j.country_code); }
  } catch { code = ''; }
  if (countryCache.size > 5000) countryCache.clear();
  countryCache.set(ipHash, { code, exp: Date.now() + 24 * 3600 * 1000 });
  return code;
}
function pair(a, b) {
  a.partner = b; b.partner = a;
  a.lastPartner = b; b.lastPartner = a; a.waitingAgain = b.waitingAgain = false;
  a.state = b.state = 'chatting';
  a.history = []; b.history = []; a.digitLog = []; b.digitLog = []; a.digitBlockedUntil = 0; b.digitBlockedUntil = 0;
  const shared = a.interests.filter((i) => b.interests.includes(i));
  const sameDistrict = !!(a.district && b.district && a.district === b.district);
  send(a.ws, { type: 'matched', shared, sameDistrict, partnerCountry: b.country || '' });
  send(b.ws, { type: 'matched', shared, sameDistrict, partnerCountry: a.country || '' });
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

const DISTRICTS = ["bagerhat", "bandarban", "barguna", "barishal", "bhola", "bogura", "brahmanbaria", "chandpur", "chapai-nawabganj", "chattogram", "chuadanga", "coxs-bazar", "cumilla", "dhaka", "dinajpur", "faridpur", "feni", "gaibandha", "gazipur", "gopalganj", "habiganj", "jamalpur", "jashore", "jhalokati", "jhenaidah", "joypurhat", "khagrachhari", "khulna", "kishoreganj", "kurigram", "kushtia", "lakshmipur", "lalmonirhat", "madaripur", "magura", "manikganj", "meherpur", "moulvibazar", "munshiganj", "mymensingh", "naogaon", "narail", "narayanganj", "narsingdi", "natore", "netrokona", "nilphamari", "noakhali", "pabna", "panchagarh", "patuakhali", "pirojpur", "rajbari", "rajshahi", "rangamati", "rangpur", "satkhira", "shariatpur", "sherpur", "sirajganj", "sunamganj", "sylhet", "tangail", "thakurgaon"];
function applyPrefs(client, m) {
  if (!m || typeof m !== 'object') return;
  if (typeof m.intent === 'string') client.intent = ['listen', 'vent', 'adda', 'deep'].includes(m.intent) ? m.intent : '';
  // mood removed from UI; ignore it from old clients
  if (Array.isArray(m.interests)) client.interests = m.interests.filter((x) => ['Music','Football','Cricket','Tech','Film','Series','K-Drama','Anime','Books','Gaming','Travel','Food','Study','Work','Life'].includes(x)).slice(0, 6);
  if (typeof m.district === 'string') client.district = DISTRICTS.includes(m.district) ? m.district : '';
}
const GAME_KINDS = new Set(['invite', 'accept', 'decline', 'story-line', 'match-choice', 'quiz-answer']);
let lastGameReasons = [];
let lastGameViolations = [];
function sanitizeGame(p) {
  lastGameReasons = []; lastGameViolations = [];
  const mt = (x) => { const d = maskTextDetailed(x); lastGameReasons.push(...d.reasons); lastGameViolations.push(...d.violations); return d.text; };
  if (!p || typeof p !== 'object' || !GAME_KINDS.has(p.kind)) return null;
  const out = { kind: p.kind };
  if (['story', 'match', 'quiz'].includes(p.game)) out.game = p.game;
  if (p.story && typeof p.story === 'object') out.story = { title: mt(String(p.story.title || '').slice(0, 80)), opening: mt(String(p.story.opening || '').slice(0, 300)) };
  if (Array.isArray(p.pairs)) out.pairs = p.pairs.slice(0, 5).map((x) => Array.isArray(x) ? x.slice(0, 2).map((y) => mt(String(y).slice(0, 60))) : []);
  if (Array.isArray(p.qids)) out.qids = p.qids.filter((x) => Number.isInteger(x) && x >= 0 && x < 1000).slice(0, 5);
  if (typeof p.text === 'string') out.text = mt(p.text.trim().slice(0, 220));
  if (Number.isInteger(p.round) && p.round >= 0 && p.round < 10) out.round = p.round;
  if (Number.isInteger(p.choice) && p.choice >= 0 && p.choice < 10) out.choice = p.choice;
  return out;
}
wss.on('connection', (ws, req) => {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const h = hashIp(ip);
  let cid = '';
  try { cid = new URL(req.url, 'http://x').searchParams.get('cid') || ''; } catch {}
  cid = String(cid).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  const cidHash = cid ? hashIp('cid:' + cid) : '';
  const existingBan = activeBan(h, cidHash);
  if (existingBan) { send(ws, banPayload(existingBan)); ws.close(1008, 'banned'); return; }
  if (!ipAllowed(h)) { send(ws, { type: 'error', message: 'Too many connections. Please wait a few minutes.' }); ws.close(1013, 'rate limit'); return; }
  const client = {
    id: crypto.randomBytes(8).toString('hex'), ws, ipHash: h, cidHash,
    state: 'idle', partner: null, intent: '', district: '', interests: [],
    blocked: new Set(), history: [], msgTimes: [], digitLog: [], queuedAt: 0, fallbackTimer: null, alive: true, actionTimes: [], suspicious: 0, dupMap: new Map(), imgTimes: [], uaHash: hashIp('ua:' + (req.headers['user-agent'] || '')),
    country: headerCountry(req),
  };
  clients.add(client);
  { const fp = h + ':' + client.uaHash; const now = Date.now();
    const arr = (global.__fpHits || (global.__fpHits = new Map())).get(fp) || [];
    const recent = arr.filter((t) => now - t < 600000); recent.push(now);
    global.__fpHits.set(fp, recent);
    if (recent.length > 40) client.suspicious += 3; // shared IP alone never blocks; only adds scrutiny
  }
  if (!client.country) {
    lookupCountry(ip, h).then((code) => {
      if (!code) return;
      client.country = code;
      send(client.ws, { type: 'own-country', country: code });
      if (client.partner) send(client.partner.ws, { type: 'partner-country', country: code });
    }).catch(() => {});
  }
  send(ws, { type: 'welcome', online: onlineCount(), country: client.country || '' });
  broadcastOnline();

  const applyViolation = (violations) => {
    const v = recordViolation(client, violations);
    if (!v) return false;
    if (v.ban) {
      queue = queue.filter((c) => c !== client);
      leavePartner(client, 'partner-left');
      client.state = 'banned';
      send(ws, banPayload(v.ban));
      setTimeout(() => { try { ws.close(1008, 'banned'); } catch {} }, 300);
      return true;
    }
    send(ws, { type: 'warning', count: v.count, limit: v.limit, reason: v.reason,
      category: v.category, words: v.words, nextBanLabel: v.nextBan.label,
      message: `Warning ${v.count}/${v.limit}: ${v.category}. ${v.limit - v.count} more violation(s) = ${v.nextBan.label} ban.` });
    return false;
  };
  const checkBanned = () => {
    const b = activeBan(client.ipHash, client.cidHash);
    if (b) { send(ws, banPayload(b)); setTimeout(() => { try { ws.close(1008, 'banned'); } catch {} }, 300); return true; }
    return false;
  };
  ws.on('pong', () => { client.alive = true; });
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    if (!m || typeof m.type !== 'string') return;
    switch (m.type) {
      case 'find': {
        if (checkBanned()) return;
        { const cd = botGate(client, m, 'find'); if (cd) { send(ws, { type: 'cooldown', seconds: cd, message: 'একটু ধীরে — ' + cd + ' সেকেন্ড পর আবার চেষ্টা করুন।' }); return; } }
        if (client.state === 'chatting') leavePartner(client, 'partner-left');
        applyPrefs(client, m);
        enqueue(client);
        break;
      }
      case 'next': {
        if (checkBanned()) return;
        { const cd = botGate(client, m, 'next'); if (cd) { send(ws, { type: 'cooldown', seconds: cd, message: 'একটু ধীরে — ' + cd + ' সেকেন্ড পর আবার চেষ্টা করুন।' }); return; } }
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
        { const key = text.toLowerCase().replace(/\s+/g, ' ');
          const arr = (client.dupMap.get(key) || []).filter((t) => now - t < 30000);
          arr.push(now); client.dupMap.set(key, arr);
          if (arr.length >= 4) { send(ws, { type: 'error', message: 'একই message বারবার পাঠানো যাবে না।' }); return; } }
        const detailed = maskTextDetailed(text);
        const guarded = guardSplitDigits(client, text, detailed.text);
        text = guarded.text;
        const violations = [...detailed.violations];
        if (guarded.blocked && !violations.some((v) => v.word === 'phone number'))
          violations.push({ category: 'Sharing personal info', word: 'phone number', reason: 'sharing personal information is not allowed' });
        const quote = typeof m.quote === 'string' ? maskText(m.quote.slice(0, 200)) : '';
        client.history.push(text); if (client.history.length > 20) client.history.shift();
        if (client.partner) { client.partner.history.push(text); if (client.partner.history.length > 20) client.partner.history.shift(); }
        send(client.partner.ws, { type: 'message', text, quote: quote || undefined, id: m.id });
        send(ws, { type: 'sent', id: m.id, text });
        applyViolation(violations);
        break;
      }
      case 'image': {
        if (!client.partner) return;
        const now = Date.now();
        client.imgTimes = client.imgTimes.filter((t) => now - t < 60000);
        if (client.imgTimes.length >= 6) { send(ws, { type: 'error', message: 'ছবি পাঠানোর সীমা শেষ, একটু পর আবার।' }); return; }
        const data = typeof m.data === 'string' ? m.data : '';
        // JPEG only (client re-encodes via canvas: EXIF stripped), size capped
        if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(data) || data.length > 360000) {
          send(ws, { type: 'error', message: 'ছবিটা পাঠানো গেল না (বড় বা ভুল ধরন)।' }); return;
        }
        const buf = Buffer.from(data.slice(23), 'base64');
        if (buf.length < 100 || buf[0] !== 0xFF || buf[1] !== 0xD8) { send(ws, { type: 'error', message: 'ছবিটা ঠিক নেই।' }); return; }
        client.imgTimes.push(now);
        const id = typeof m.id === 'string' ? m.id.slice(0, 32) : '';
        send(client.partner.ws, { type: 'image', data, id });
        send(ws, { type: 'image-sent', id });
        break;
      }
      case 'image-reveal-request': {
        if (client.partner && typeof m.id === 'string') send(client.partner.ws, { type: 'image-reveal-request', id: m.id.slice(0, 32) });
        break;
      }
      case 'image-reveal-decline': {
        if (client.partner && typeof m.id === 'string') send(client.partner.ws, { type: 'image-reveal-decline', id: m.id.slice(0, 32) });
        break;
      }
      case 'image-reveal-approve': {
        if (client.partner && typeof m.id === 'string') send(client.partner.ws, { type: 'image-reveal-approve', id: m.id.slice(0, 32) });
        break;
      }
      case 'voice-request':
      case 'voice-accept':
      case 'voice-decline':
      case 'voice-cancel':
      case 'voice-end': {
        if (!client.partner) return;
        const now = Date.now();
        client.voiceTimes = (client.voiceTimes || []).filter((t) => now - t < 60000);
        if (client.voiceTimes.length >= 20) return;
        client.voiceTimes.push(now);
        send(client.partner.ws, { type: m.type });
        break;
      }
      case 'voice-signal': {
        if (!client.partner) return;
        const now = Date.now();
        client.sigTimes = (client.sigTimes || []).filter((t) => now - t < 60000);
        if (client.sigTimes.length >= 120) return;
        client.sigTimes.push(now);
        const sig = m.signal;
        if (!sig || typeof sig !== 'object') return;
        const raw = JSON.stringify(sig);
        if (raw.length > 24000) return;
        const ok = (sig.sdp && (sig.sdp.type === 'offer' || sig.sdp.type === 'answer') && typeof sig.sdp.sdp === 'string')
          || (sig.ice && typeof sig.ice.candidate === 'string' && sig.ice.candidate.length < 1000);
        if (!ok) return;
        send(client.partner.ws, { type: 'voice-signal', signal: sig });
        break;
      }
      case 'seen': {
        if (client.partner && typeof m.id === 'string' && m.id.length <= 32)
          send(client.partner.ws, { type: 'seen', id: m.id });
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
        if (payload) { send(client.partner.ws, { type: 'game', payload }); applyViolation(lastGameViolations); }
        break;
      }
      case 'save-request': {
        if (client.partner) send(client.partner.ws, { type: 'save-invite' });
        break;
      }
      case 'save-accept': {
        const p = client.partner || client.lastPartner;
        if (p) { client.savedWith = p; p.savedWith = client;
          send(p.ws, { type: 'save-accepted' }); send(ws, { type: 'save-accepted' }); }
        break;
      }
      case 'save-decline': {
        const p = client.partner || client.lastPartner;
        if (p) send(p.ws, { type: 'save-declined' });
        break;
      }
      case 'talk-again': {
        const p = client.lastPartner;
        if (!p || !clients.has(p) || p.partner || p === client || client.blocked.has(p.id) || p.blocked.has(client.id)) {
          send(ws, { type: 'talk-again-unavailable' }); break;
        }
        queue = queue.filter((c) => c !== client);
        client.state = 'waiting-again'; client.waitingAgain = true;
        send(p.ws, { type: 'talk-again-invite' });
        break;
      }
      case 'talk-again-accept': {
        const p = client.lastPartner;
        if (!p || !clients.has(p) || client.partner || (p.partner && p.partner !== client)) {
          send(ws, { type: 'talk-again-unavailable' }); break;
        }
        queue = queue.filter((c) => c !== client && c !== p);
        pair(p, client);
        break;
      }
      case 'talk-again-decline': {
        const p = client.lastPartner;
        if (p) { p.waitingAgain = false; send(p.ws, { type: 'talk-again-declined' }); }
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

/* ---------- confession wall (in-memory; restart clears until a DB) ---------- */
const confessions = []; // {id,text,at,hearts:Set(cidHash),reports:Set,hidden}
const confessionHits = new Map();
function confessionRate(key, limit, windowMs) {
  const now = Date.now(); const arr = (confessionHits.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) { confessionHits.set(key, arr); return false; }
  arr.push(now); confessionHits.set(key, arr); return true;
}
function pruneConfessions() {
  const cut = Date.now() - 7 * 24 * 3600 * 1000;
  for (let i = confessions.length - 1; i >= 0; i--) if (confessions[i].at < cut) confessions.splice(i, 1);
  if (confessions.length > 300) confessions.splice(0, confessions.length - 300);
}
app.use('/api', (req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');if(req.method==='OPTIONS')return res.sendStatus(204);next();});
app.use('/api', express.json({ limit: '8kb' }));
app.get('/api/confessions', (req, res) => {
  pruneConfessions();
  res.setHeader('Cache-Control', 'no-store');
  res.json({ items: confessions.filter((c) => !c.hidden).slice(-60).reverse()
    .map((c) => ({ id: c.id, text: c.text, at: c.at, hearts: c.hearts.size })) });
});
app.post('/api/confessions', (req, res) => {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const cid = String((req.body && req.body.cid) || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  if (!cid) return res.status(400).json({ error: 'missing id' });
  if (req.body.hp) return res.status(400).json({ error: 'rejected' }); // honeypot
  if (!confessionRate(hashIp(ip) + ':' + hashIp('cid:' + cid), 3, 3600000))
    return res.status(429).json({ error: 'এক ঘণ্টায় সর্বোচ্চ ৩টা confession দেওয়া যাবে।' });
  let text = String((req.body && req.body.text) || '').trim().slice(0, 400);
  if (text.length < 3) return res.status(400).json({ error: 'আরেকটু লিখুন।' });
  const d = maskTextDetailed(text);
  if (d.reasons.length || d.text !== text)
    return res.status(400).json({ error: 'নম্বর, লিংক, পরিচয় বা খারাপ ভাষা confession-এ দেওয়া যাবে না।' });
  pruneConfessions();
  const item = { id: crypto.randomBytes(6).toString('hex'), text, at: Date.now(), hearts: new Set(), reports: new Set(), hidden: false };
  confessions.push(item);
  res.json({ item: { id: item.id, text: item.text, at: item.at, hearts: 0 } });
});
app.post('/api/confessions/:id/:action(heart|report)', (req, res) => {
  const cid = String((req.body && req.body.cid) || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  const item = confessions.find((c) => c.id === req.params.id);
  if (!cid || !item) return res.status(404).json({ error: 'not found' });
  const key = hashIp('cid:' + cid);
  if (req.params.action === 'heart') { item.hearts.has(key) ? item.hearts.delete(key) : item.hearts.add(key); }
  else { item.reports.add(key); if (item.reports.size >= 3) item.hidden = true; }
  res.json({ hearts: item.hearts.size, hidden: item.hidden });
});

/* ---------- bot / fake-user graduated limits ---------- */
function botGate(client, m, kind) {
  const now = Date.now();
  if (m && m.hp) return 60; // honeypot filled = bot
  if (m && typeof m.t0 === 'number' && m.t0 > 0 && now - m.t0 < 700) client.suspicious = (client.suspicious || 0) + 1;
  client.actionTimes = (client.actionTimes || []).filter((t) => now - t < 60000);
  client.actionTimes.push(now);
  const limit = kind === 'next' ? 10 : 12;
  if (client.actionTimes.length > limit) return 20;
  if ((client.suspicious || 0) >= 5) return 30;
  return 0;
}

setInterval(() => {
  for (const c of clients) {
    if (!c.alive) { c.ws.terminate(); continue; }
    c.alive = false; try { c.ws.ping(); } catch {}
  }
}, 30000).unref();

server.listen(PORT, () => console.log(`Strangerly BD listening on ${PORT}`));
module.exports = { maskContacts, maskProfanity, maskText, maskTextDetailed, maskProfanityDetailed, normalizeDigits, extractDigits, guardSplitDigits, PROFANITY_STEMS, PROFANITY_BN, recordViolation, activeBan, banPayload, nextBanLevel, nextBanInfo, BAN_DURATIONS, BAN_LABELS, banStore };
