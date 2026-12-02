'use strict';
// ChessWow online: HTTP-статика + WebSocket-игра. Без зависимостей: node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ws = require('./lib/ws');
const store = require('./lib/store');
const { Match } = require('./lib/game');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const GRACE = 30000;                                  // мс на переподключение
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8' };

// ------------------------------------------------------------------ HTTP
const server = http.createServer((req, res) => {
  let url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  if (url === '/') url = '/index.html';
  const file = path.normalize(path.join(PUBLIC, url));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': url.endsWith('.html') ? 'no-cache' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  });
});

// ------------------------------------------------------------------ состояние
const clients = new Set();
const online = new Map();          // key -> Client
const queue = [];                  // {client, since}
const rooms = new Map();           // code -> {code, host, guest, ready}
const games = new Map();           // id -> Game
const byUser = new Map();          // key -> Game
const guestTokens = new Map();     // token -> {key, nick}: гость возвращается в партию только по токену
let gameSeq = 1;

const send = (c, obj) => { if (c && c.ws && c.ws.open) c.ws.send(JSON.stringify(obj)); };
const err = (c, msg) => send(c, { t: 'error', msg });
const me = (c) => (c.guest ? { nick: c.nick, guest: true } : Object.assign(store.user(c.key), { guest: false }));

const authHits = new Map();
// считаем только НЕУДАЧНЫЕ попытки входа (в общей сети с одним IP может сидеть много игроков)
function authBlocked(ip) {
  const h = authHits.get(ip);
  return !!h && Date.now() <= h.reset && h.n >= 10;
}
function authFailed(ip) {
  const now = Date.now();
  let h = authHits.get(ip);
  if (!h || now > h.reset) h = { n: 0, reset: now + 60000 };
  h.n++; authHits.set(ip, h);
}
setInterval(() => { const now = Date.now(); for (const [k, h] of authHits) if (now > h.reset) authHits.delete(k); }, 60000).unref();

// ------------------------------------------------------------------ подключения
server.on('upgrade', (req, socket) => {
  if (req.url !== '/ws') return socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
  const sock = ws.accept(req, socket, 4096);
  if (!sock) return;
  const ip = String(req.headers['x-forwarded-for'] || socket.remoteAddress || '').split(',')[0].trim();
  const c = { ws: sock, ip, key: null, nick: null, guest: false, token: null, room: null, game: null, color: null, queued: false, bucket: 60, last: Date.now() };
  clients.add(c);
  send(c, { t: 'hello', online: clients.size });
  sock.on('message', (raw) => {
    const now = Date.now();
    c.bucket = Math.min(60, c.bucket + (now - c.last) / 1000 * 30); c.last = now;
    if (c.bucket < 1) return;                       // слишком часто - игнорируем
    c.bucket -= 1;
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    Promise.resolve(handle(c, m)).catch((e) => { console.error('handler error', e); });
  });
  sock.on('close', () => onClose(c));
});

function attach(c, key, nick, guest, token) {
  const old = online.get(key);
  if (old && old !== c) {
    err(old, 'Вход выполнен в другой вкладке.');
    leaveQueue(old);
    if (!(old.game && !old.game.ended)) leaveRoom(old, true);
    old.room = null; old.key = null; online.delete(key); old.ws.close();
  }
  c.key = key; c.nick = nick; c.guest = guest; c.token = token || null;
  online.set(key, c);
  send(c, { t: 'authed', user: me(c), token: c.token });
  const g = byUser.get(key);
  if (g && !g.ended) rejoin(c, g);
}

async function handle(c, m) {
  const t = m.t;
  if (t === 'ping') return send(c, { t: 'pong' });
  if (['register', 'login', 'guest', 'auth'].includes(t)) {
    if (authBlocked(c.ip)) return err(c, 'Слишком много неудачных попыток. Подождите минуту.');
    if (c.key) return;
    try {
      if (t === 'register') { const key = await store.register(String(m.nick || ''), String(m.pass || '')); return attach(c, key, m.nick, false, store.newSession(key)); }
      if (t === 'login') { const key = await store.login(m.nick, m.pass); return attach(c, key, store.user(key).nick, false, store.newSession(key)); }
      if (t === 'auth') {
        const gt = guestTokens.get(String(m.token));
        if (gt) return attach(c, gt.key, gt.nick, true, m.token);
        const key = store.sessionUser(m.token);
        if (!key) return send(c, { t: 'authfail' });
        return attach(c, key, store.user(key).nick, false, m.token);
      }
      // гость
      let nick = String(m.nick || '').trim();
      if (!store.validNick(nick)) nick = 'Гость' + Math.floor(1000 + Math.random() * 9000);
      let key = 'g:' + nick.toLowerCase();
      if (online.has(key) || byUser.has(key) || store.user(nick.toLowerCase())) nick += Math.floor(10 + Math.random() * 90);
      key = 'g:' + nick.toLowerCase();
      const gtoken = crypto.randomBytes(16).toString('hex');
      guestTokens.set(gtoken, { key, nick });
      if (guestTokens.size > 5000) guestTokens.delete(guestTokens.keys().next().value);
      return attach(c, key, nick, true, gtoken);
    } catch (e) { authFailed(c.ip); return send(c, { t: 'authfail', msg: e.message }); }
  }
  if (!c.key) return err(c, 'Сначала войдите.');

  switch (t) {
    case 'logout': if (c.token) { store.dropSession(c.token); guestTokens.delete(c.token); } leaveAll(c); online.delete(c.key); c.key = null; c.token = null; return send(c, { t: 'loggedout' });
    case 'queue': return joinQueue(c);
    case 'unqueue': return leaveQueue(c, true);
    case 'bot': return startBot(c);
    case 'create': return createRoom(c);
    case 'join': return joinRoom(c, String(m.code || '').toUpperCase().trim());
    case 'leave': return leaveRoom(c);
    case 'ready': return setReady(c, !!m.v);
    case 'start': return startRoom(c);
    case 'move': if (c.game && !c.game.ended) { c.game.match.tryMove(c.color, m.f, m.to); } return;
    case 'resign': if (c.game && !c.game.ended) c.game.match.resign(c.color); return;
    case 'top': return send(c, { t: 'top', list: store.top(20) });
    case 'profile': return send(c, { t: 'profile', user: me(c), recent: c.guest ? [] : store.recent(c.nick) });
    default:
  }
}

function onClose(c) {
  clients.delete(c);
  leaveQueue(c);
  if (c.game && !c.game.ended) {                      // партия идёт: даём время вернуться
    const seat = c.game.seats[c.color];
    if (seat && seat.client === c) { seat.client = null; seat.discAt = Date.now(); }
  }
  if (!(c.game && !c.game.ended)) leaveRoom(c, true);   // из лобби при идущей партии не выходим
  if (c.key && online.get(c.key) === c) online.delete(c.key);
}

function leaveAll(c) { leaveQueue(c); leaveRoom(c); }

// ------------------------------------------------------------------ комнаты по коду
function roomState(r) {
  const info = (x) => (x ? { nick: x.nick, rating: x.guest ? null : store.user(x.key).rating } : null);
  return { host: info(r.host), guest: info(r.guest), ready: r.ready };
}
function pushRoom(r) { for (const p of [r.host, r.guest]) if (p) send(p, Object.assign({ t: 'room', code: r.code, you: p === r.host ? 'host' : 'guest' }, roomState(r))); }

function busy(c) { return c.queued || c.room || (c.game && !c.game.ended); }

function createRoom(c) {
  if (busy(c)) return err(c, 'Сначала закончите текущее действие.');
  let code;
  do { code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join(''); } while (rooms.has(code));
  const r = { code, host: c, guest: null, ready: false };
  rooms.set(code, r); c.room = code; pushRoom(r);
}
function joinRoom(c, code) {
  if (busy(c)) return err(c, 'Сначала закончите текущее действие.');
  const r = rooms.get(code);
  if (!r) return err(c, `Лобби ${code || '?'} не найдено.`);
  if (r.guest) return err(c, 'В этом лобби уже есть второй игрок.');
  r.guest = c; r.ready = false; c.room = code; pushRoom(r);
}
function leaveRoom(c, quiet) {
  const r = c.room && rooms.get(c.room);
  if (!r) { c.room = null; return; }
  if (c.game && !c.game.ended && !quiet) return;      // нельзя выйти из лобби во время партии
  c.room = null;
  if (r.host === c) {
    rooms.delete(r.code);
    if (r.guest) { r.guest.room = null; send(r.guest, { t: 'room', closed: true, msg: 'Хост закрыл лобби.' }); }
    if (!quiet) send(c, { t: 'room', closed: true });
  } else if (r.guest === c) {
    r.guest = null; r.ready = false; pushRoom(r);
    if (!quiet) send(c, { t: 'room', closed: true });
  }
}
function setReady(c, v) { const r = rooms.get(c.room); if (r && r.guest === c) { r.ready = v; pushRoom(r); } }
function startRoom(c) {
  const r = rooms.get(c.room);
  if (!r || r.host !== c) return;
  if (!r.guest || !r.ready) return err(c, 'Ждём второго игрока и его готовности.');
  startGame(seatOf(r.host), seatOf(r.guest), 'pvp', false, r);
}

// ------------------------------------------------------------------ матчмейкинг
function joinQueue(c) {
  if (c.guest) return err(c, 'Рейтинговые игры доступны только зарегистрированным игрокам.');
  if (busy(c)) return err(c, 'Сначала закончите текущее действие.');
  c.queued = true; queue.push({ client: c, since: Date.now() });
  send(c, { t: 'queued' });
}
function leaveQueue(c, notify) {
  const i = queue.findIndex((q) => q.client === c);
  if (i >= 0) queue.splice(i, 1);
  if (c.queued) { c.queued = false; if (notify) send(c, { t: 'unqueued' }); }
}
setInterval(() => {
  const now = Date.now();
  const win = (q) => Math.min(2000, 100 + 40 * ((now - q.since) / 1000));
  for (let i = 0; i < queue.length; i++) {
    const a = queue[i];
    let best = -1, bd = 1e9;
    for (let j = 0; j < queue.length; j++) {
      if (j === i) continue;
      const b = queue[j];
      const d = Math.abs(store.user(a.client.key).rating - store.user(b.client.key).rating);
      if (d <= Math.min(win(a), win(b)) && d < bd) { bd = d; best = j; }
    }
    if (best >= 0) {
      const b = queue[best];
      queue.splice(Math.max(i, best), 1); queue.splice(Math.min(i, best), 1);
      a.client.queued = b.client.queued = false;
      const [w, bl] = Math.random() < 0.5 ? [a.client, b.client] : [b.client, a.client];
      startGame(seatOf(w), seatOf(bl), 'pvp', true, null);
      i = -1;
    }
  }
}, 1000).unref();

// ------------------------------------------------------------------ партии
function seatOf(c) { return { key: c.key, nick: c.nick, guest: c.guest, rating: c.guest ? null : store.user(c.key).rating, client: c, discAt: null }; }
const botSeat = () => ({ key: 'bot', nick: 'Компьютер', guest: true, bot: true, rating: null, client: null, discAt: null });

function startBot(c) {
  if (busy(c)) return err(c, 'Сначала закончите текущее действие.');
  startGame(seatOf(c), botSeat(), 'bot', false, null);
}

function startGame(w, b, mode, ranked, room) {
  const g = { id: gameSeq++, match: new Match(mode), seats: { w, b }, ranked, room, ended: false, last: Date.now(), tick: 0 };
  games.set(g.id, g);
  for (const col of ['w', 'b']) {
    const s = g.seats[col];
    if (s.client) { s.client.game = g; s.client.color = col; byUser.set(s.key, g); sendStart(g, col); }
  }
}
function sendStart(g, col) {
  const s = g.seats[col];
  const info = (x) => ({ nick: x.nick, rating: x.rating, bot: !!x.bot });
  send(s.client, { t: 'start', id: g.id, you: col, ranked: g.ranked, mode: g.match.mode, white: info(g.seats.w), black: info(g.seats.b) });
  send(s.client, g.match.snapshot());
}
function rejoin(c, g) {
  for (const col of ['w', 'b']) {
    const s = g.seats[col];
    if (s.key === c.key) {
      s.client = c; s.discAt = null; c.game = g; c.color = col;
      const r = g.room && rooms.get(g.room.code);
      if (r) { if (r.host.key === c.key) r.host = c; else if (r.guest && r.guest.key === c.key) r.guest = c; c.room = r.code; }
      sendStart(g, col);
    }
  }
}

function endGame(g) {
  g.ended = true;
  const m = g.match;
  let res = null;
  if (g.ranked && !g.seats.w.guest && !g.seats.b.guest) res = store.recordGame(g.seats.w.key, g.seats.b.key, m.winner, m.reason);
  for (const col of ['w', 'b']) {
    const s = g.seats[col];
    byUser.delete(s.key);
    if (s.client) {
      s.client.game = null; s.client.color = null;
      send(s.client, { t: 'end', winner: m.winner, reason: m.reason, you: col, ranked: g.ranked, delta: res ? res[col].delta : null, rating: res ? res[col].rating : null });
    }
  }
  games.delete(g.id);
  if (g.room) {
    const r = rooms.get(g.room.code);
    if (r) {
      r.ready = false;
      if (!r.host.ws.open) leaveRoom(r.host, true);                // хост ушёл - лобби закрывается
      else { if (r.guest && !r.guest.ws.open) r.guest = null; pushRoom(r); }
    }
  }
}

setInterval(() => {
  const now = Date.now();
  for (const g of [...games.values()]) {
    const dt = Math.min(0.1, (now - g.last) / 1000); g.last = now;
    // отключившиеся игроки
    for (const col of ['w', 'b']) {
      const s = g.seats[col];
      if (!s.bot && !s.client && s.discAt && now - s.discAt > GRACE && !g.match.over) {
        if (g.match.mode === 'bot') { g.match.finish(null, 'abandoned'); } else g.match.resign(col);
        g.match.reason = g.match.mode === 'bot' ? 'abandoned' : 'disconnect';
      }
    }
    g.match.update(dt);
    g.tick++;
    if (g.tick % 2 === 0 || g.match.over) {
      const snap = JSON.stringify(g.match.snapshot());
      for (const col of ['w', 'b']) { const s = g.seats[col]; if (s.client && s.client.ws.open) s.client.ws.send(snap); }
    }
    if (g.match.over) endGame(g);
  }
}, 33).unref();

module.exports = { server };
if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => console.log(`ChessWow online: http://localhost:${PORT}`));
}
