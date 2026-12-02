'use strict';
// Хранилище: аккаунты, сессии, рейтинг Elo, история партий. Файл db.json в DATA_DIR.
// ВАЖНО: на бесплатных хостингах диск часто временный - подключите постоянный диск (DATA_DIR).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'db.json');
const START_RATING = 1000;
const K = 32;

let db = { users: {}, sessions: {}, games: [] };
try {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  db = Object.assign(db, JSON.parse(fs.readFileSync(FILE, 'utf8')));
} catch (e) { /* новый файл */ }

let timer = null;
function save() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    const tmp = FILE + '.tmp';
    fs.writeFile(tmp, JSON.stringify(db), (err) => {
      if (!err) fs.rename(tmp, FILE, () => {});
    });
  }, 500);
}
function flushSync() {
  try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(db)); fs.renameSync(FILE + '.tmp', FILE); } catch (e) { /* ignore */ }
}
process.on('SIGTERM', () => { flushSync(); process.exit(0); });
process.on('SIGINT', () => { flushSync(); process.exit(0); });

const NICK_RE = /^[A-Za-zА-Яа-яЁё0-9_\-]{3,16}$/;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function validNick(n) { return typeof n === 'string' && NICK_RE.test(n); }
function validPass(p) { return typeof p === 'string' && p.length >= 6 && p.length <= 64; }

async function hash(pass, salt) { return (await scrypt(pass, salt, 32)).toString('hex'); }

async function register(nick, pass) {
  if (!validNick(nick)) throw new Error('Ник: 3-16 символов (буквы, цифры, _ и -).');
  if (!validPass(pass)) throw new Error('Пароль: от 6 до 64 символов.');
  const key = nick.toLowerCase();
  if (db.users[key]) throw new Error('Такой ник уже занят.');
  const salt = crypto.randomBytes(16).toString('hex');
  db.users[key] = { nick, salt, hash: await hash(pass, salt), rating: START_RATING, wins: 0, losses: 0, draws: 0, created: Date.now() };
  save();
  return key;
}

async function login(nick, pass) {
  const u = db.users[String(nick || '').toLowerCase()];
  const salt = u ? u.salt : 'x'.repeat(32);
  const h = await hash(String(pass || ''), salt);     // время одинаково и для несуществующего ника
  if (!u || !crypto.timingSafeEqual(Buffer.from(h), Buffer.from(u.hash))) throw new Error('Неверный ник или пароль.');
  return nick.toLowerCase();
}

function newSession(key) {
  const token = crypto.randomBytes(24).toString('hex');
  db.sessions[sha(token)] = { key, created: Date.now() };
  // ограничим число сессий на аккаунт
  const mine = Object.entries(db.sessions).filter(([, s]) => s.key === key).sort((a, b) => a[1].created - b[1].created);
  while (mine.length > 5) delete db.sessions[mine.shift()[0]];
  save();
  return token;
}
function sessionUser(token) {
  const s = db.sessions[sha(String(token || ''))];
  return s && db.users[s.key] ? s.key : null;
}
function dropSession(token) { delete db.sessions[sha(String(token || ''))]; save(); }

const pub = (u) => ({ nick: u.nick, rating: u.rating, wins: u.wins, losses: u.losses, draws: u.draws });
function user(key) { return db.users[key] ? pub(db.users[key]) : null; }

// winner: 'w' | 'b' | null (ничья). Возвращает { w:{delta,rating}, b:{delta,rating} }
function recordGame(wKey, bKey, winner, reason) {
  const w = db.users[wKey], b = db.users[bKey];
  if (!w || !b) return null;
  const sw = winner === 'w' ? 1 : winner === 'b' ? 0 : 0.5;
  const ew = 1 / (1 + Math.pow(10, (b.rating - w.rating) / 400));
  const dw = Math.round(K * (sw - ew));
  const db_ = -dw;
  w.rating = Math.max(100, w.rating + dw);
  b.rating = Math.max(100, b.rating + db_);
  if (winner === 'w') { w.wins++; b.losses++; } else if (winner === 'b') { b.wins++; w.losses++; } else { w.draws++; b.draws++; }
  db.games.push({ t: Date.now(), w: w.nick, b: b.nick, winner, reason, dw, wr: w.rating, br: b.rating });
  if (db.games.length > 1000) db.games.splice(0, db.games.length - 1000);
  save();
  return { w: { delta: dw, rating: w.rating }, b: { delta: db_, rating: b.rating } };
}

function top(n = 20) {
  return Object.values(db.users).filter((u) => u.wins + u.losses + u.draws > 0)
    .sort((a, b) => b.rating - a.rating).slice(0, n).map(pub);
}
function recent(nick, n = 8) {
  return db.games.filter((g) => g.w === nick || g.b === nick).slice(-n).reverse();
}

module.exports = { register, login, newSession, sessionUser, dropSession, user, recordGame, top, recent, validNick, START_RATING };
