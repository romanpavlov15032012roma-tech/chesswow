'use strict';
// Серверный движок ChessWow: правила, хаотичные события, бот. Всё считает сервер.
const BACK = 'RNBQKBNR';
const TURN_TIME = 60;          // секунд на ход (pvp)
const MAX_GAME = 900;          // 15 минут - ничья
const r2 = (x) => Math.round(x * 100) / 100;
const other = (c) => (c === 'w' ? 'b' : 'w');
const inb = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;
const pick = (a) => a[Math.floor(Math.random() * a.length)];

class Match {
  constructor(mode) {
    this.mode = mode;                       // 'pvp' | 'bot'
    this.board = new Array(64).fill(null);
    this.pieces = new Map();
    this.obst = new Map();                  // key -> {type, until, next}
    this.items = new Set();                 // key (молотки)
    this.cars = []; this.corgis = []; this.shots = []; this.guns = []; this.bombs = [];
    this.events = [];
    this.nextId = 1;
    this.t = 0;
    this.turn = 'w';
    this.over = false; this.winner = null; this.reason = null;
    this.nextEvent = 2.5;
    this.nextMove = 1;
    this.nextPassCheck = 0;
    this.deadline = TURN_TIME;
    this.timeouts = { w: 0, b: 0 };
    this.moveCount = 0;
    for (let c = 0; c < 8; c++) {
      this.add('b', BACK[c], 0, c); this.add('b', 'P', 1, c);
      this.add('w', 'P', 6, c); this.add('w', BACK[c], 7, c);
    }
  }

  add(color, kind, r, c) {
    const p = { id: this.nextId++, color, kind, r, c };
    this.pieces.set(p.id, p); this.board[r * 8 + c] = p; return p;
  }
  at(r, c) { return this.board[r * 8 + c]; }
  ev(...a) { this.events.push(a.map((x) => (typeof x === 'number' ? r2(x) : x))); }
  blocked(r, c) { return this.obst.has(r * 8 + c); }

  // ---- правила (без шахов: игра идёт до взятия короля)
  moves(p) {
    const out = [];
    const { r, c } = p;
    const ok = (rr, cc) => inb(rr, cc) && !this.blocked(rr, cc) && (!this.at(rr, cc) || this.at(rr, cc).color !== p.color);
    if (p.kind === 'P') {
      const d = p.color === 'w' ? -1 : 1, start = p.color === 'w' ? 6 : 1;
      if (inb(r + d, c) && !this.at(r + d, c) && !this.blocked(r + d, c)) {
        out.push([r + d, c]);
        if (r === start && !this.at(r + 2 * d, c) && !this.blocked(r + 2 * d, c)) out.push([r + 2 * d, c]);
      }
      for (const dc of [-1, 1]) {
        const t = inb(r + d, c + dc) && this.at(r + d, c + dc);
        if (t && t.color !== p.color) out.push([r + d, c + dc]);
      }
    } else if (p.kind === 'N') {
      for (const [dr, dc] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]) if (ok(r + dr, c + dc)) out.push([r + dr, c + dc]);
    } else if (p.kind === 'K') {
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if ((dr || dc) && ok(r + dr, c + dc)) out.push([r + dr, c + dc]);
    } else {
      const dirs = [];
      if ('RQ'.includes(p.kind)) dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);
      if ('BQ'.includes(p.kind)) dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
      for (const [dr, dc] of dirs) {
        let rr = r + dr, cc = c + dc;
        while (inb(rr, cc) && !this.blocked(rr, cc)) {
          const t = this.at(rr, cc);
          if (t) { if (t.color !== p.color) out.push([rr, cc]); break; }
          out.push([rr, cc]); rr += dr; cc += dc;
        }
      }
    }
    return out;
  }

  hasMoves(color) {
    for (const p of this.pieces.values()) if (p.color === color && this.moves(p).length) return true;
    return false;
  }

  finish(winner, reason) {
    if (this.over) return;
    this.over = true; this.winner = winner; this.reason = reason;
  }

  kill(p) {
    if (!this.pieces.has(p.id)) return;
    this.pieces.delete(p.id);
    if (this.board[p.r * 8 + p.c] === p) this.board[p.r * 8 + p.c] = null;
    this.ev('kill', p.c + 0.5, p.r + 0.5, p.color, p.kind);
    if (p.kind === 'K') this.finish(other(p.color), 'king');
  }

  apply(p, r, c) {
    const fr = p.r, fc = p.c;
    const victim = this.at(r, c);
    this.board[fr * 8 + fc] = null;
    if (victim) this.kill(victim);
    p.r = r; p.c = c; this.board[r * 8 + c] = p;
    this.ev('move', fr + 0.5, fc + 0.5, r + 0.5, c + 0.5, victim ? 1 : 0);
    if (p.kind === 'P' && (r === 0 || r === 7)) { p.kind = 'Q'; this.ev('upgrade', c + 0.5, r + 0.5, p.color); }
    const k = r * 8 + c;
    if (this.items.has(k)) {                // молоток бьёт соседа
      this.items.delete(k);
      const vs = [...this.pieces.values()].filter((q) => q.color !== p.color && q.kind !== 'K' && Math.max(Math.abs(q.r - r), Math.abs(q.c - c)) === 1);
      if (vs.length) this.kill(pick(vs));
    }
  }

  // ход игрока; возвращает true, если принят
  tryMove(color, f, to) {
    if (this.over || this.turn !== color) return false;
    if (!Array.isArray(f) || !Array.isArray(to)) return false;
    const [fr, fc] = f.map(Number), [tr, tc] = to.map(Number);
    if (![fr, fc, tr, tc].every(Number.isInteger) || !inb(fr, fc) || !inb(tr, tc)) return false;
    const p = this.at(fr, fc);
    if (!p || p.color !== color) return false;
    if (!this.moves(p).some(([r, c]) => r === tr && c === tc)) return false;
    this.apply(p, tr, tc);
    this.afterMove(color);
    return true;
  }

  afterMove(color) {
    this.moveCount++;
    this.timeouts[color] = 0;
    this.turn = other(color);
    this.deadline = this.t + TURN_TIME;
    if (this.mode === 'bot') this.nextMove = this.t + 0.7 + Math.random() * 0.6;
  }

  botMove() {
    const mine = [];
    for (const p of this.pieces.values()) if (p.color === this.turn) for (const [r, c] of this.moves(p)) mine.push({ p, r, c });
    if (!mine.length) { this.turn = other(this.turn); return; }
    const ek = [...this.pieces.values()].find((q) => q.kind === 'K' && q.color !== this.turn);
    const caps = mine.filter((m) => this.at(m.r, m.c));
    const kcaps = caps.filter((m) => this.at(m.r, m.c).kind === 'K');
    let m;
    if (kcaps.length) m = pick(kcaps);
    else if (caps.length && Math.random() < 0.8) m = pick(caps);
    else if (ek && Math.random() < 0.55) {
      let best = null, bd = 1e9;
      for (const x of mine) { const d = Math.max(Math.abs(x.r - ek.r), Math.abs(x.c - ek.c)) + Math.random(); if (d < bd) { bd = d; best = x; } }
      m = best;
    } else m = pick(mine);
    const color = this.turn;
    this.apply(m.p, m.r, m.c);
    this.afterMove(color);
  }

  autoMove() {                              // таймаут хода: случайный допустимый ход
    const mine = [];
    for (const p of this.pieces.values()) if (p.color === this.turn) for (const [r, c] of this.moves(p)) mine.push({ p, r, c });
    if (!mine.length) { this.turn = other(this.turn); this.deadline = this.t + TURN_TIME; return; }
    const m = pick(mine), color = this.turn;
    this.apply(m.p, m.r, m.c);
    this.afterMove(color);
    this.timeouts[color]++;                 // afterMove обнуляет счётчик - вернём
  }

  resign(color) { this.finish(other(color), 'resign'); }

  // ---- хаос
  emptySquares() {
    const out = [];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (!this.at(r, c) && !this.obst.has(r * 8 + c) && !this.items.has(r * 8 + c)) out.push([r, c]);
    return out;
  }

  spawnEvent() {
    const kind = pick(['car', 'corgi', 'corgi', 'catapult', 'wall', 'wall', 'hammer', 'kingshot', 'kingshot', 'kingshot', 'bomb', 'bomb', 'portal', 'upgrade']);
    const free = this.emptySquares();
    const count = (type) => [...this.obst.values()].filter((o) => o.type === type).length;
    if (kind === 'car' && this.cars.length < 2) {
      const d = pick([-1, 1]);
      this.cars.push({ x: d > 0 ? -0.9 : 8.9, row: Math.floor(Math.random() * 8), d });
      this.ev('car');
    } else if (kind === 'corgi' && this.corgis.length < 3) {
      const d = pick([-1, 1]);
      this.corgis.push({ x: d > 0 ? -0.5 : 8.5, row: Math.floor(Math.random() * 8), d, ph: Math.random() * 6 });
    } else if (free.length && kind === 'catapult' && count('cat') < 2) {
      const [r, c] = pick(free); this.obst.set(r * 8 + c, { type: 'cat', until: this.t + 7, next: this.t + 1 });
    } else if (free.length && kind === 'wall' && count('wall') < 3) {
      const [r, c] = pick(free); this.obst.set(r * 8 + c, { type: 'wall', until: this.t + 9 });
    } else if (free.length && kind === 'hammer' && this.items.size < 3) {
      const [r, c] = pick(free); this.items.add(r * 8 + c);
    } else if (kind === 'kingshot' && this.guns.length < 2) {
      const kings = [...this.pieces.values()].filter((p) => p.kind === 'K');
      if (kings.length) {
        const s = pick(kings), t = pick([...this.pieces.values()]);
        this.guns.push({ s, t, age: 0, fired: false, self: s === t, tx: t.c + 0.5, ty: t.r + 0.5 });
      }
    } else if (free.length && kind === 'bomb' && this.bombs.length < 3) {
      const [r, c] = pick(free); this.bombs.push({ r, c, left: 2.5 });
    } else if (kind === 'portal' && this.pieces.size >= 2) {
      const all = [...this.pieces.values()];
      const a = pick(all); let b = pick(all); while (b === a) b = pick(all);
      const ar = a.r, ac = a.c;
      this.board[a.r * 8 + a.c] = b; this.board[b.r * 8 + b.c] = a;
      a.r = b.r; a.c = b.c; b.r = ar; b.c = ac;
      this.ev('portal', a.c + 0.5, a.r + 0.5, b.c + 0.5, b.r + 0.5);
    } else if (kind === 'upgrade') {
      const pawns = [...this.pieces.values()].filter((p) => p.kind === 'P');
      if (pawns.length) { const p = pick(pawns); p.kind = 'Q'; this.ev('upgrade', p.c + 0.5, p.r + 0.5, p.color); }
    }
  }

  update(dt) {
    if (this.over) return;
    this.t += dt;
    if (this.t > MAX_GAME) { this.finish(null, 'time'); return; }

    // ходы: бот / пропуск / таймер
    if (this.mode === 'bot' && this.turn === 'b') {
      if (this.t >= this.nextMove) this.botMove();
    } else if (this.t >= this.nextPassCheck) {
      this.nextPassCheck = this.t + 0.5;
      if (!this.hasMoves(this.turn)) { this.turn = other(this.turn); this.deadline = this.t + TURN_TIME; }
    }
    if (this.mode === 'pvp' && this.t >= this.deadline && !this.over) {
      const who = this.turn;
      if (this.timeouts[who] >= 1) { this.finish(other(who), 'timeout'); return; }
      this.ev('timeout', who);
      this.autoMove();
    }

    if (this.t >= this.nextEvent) { this.spawnEvent(); this.nextEvent = this.t + 1.0 + Math.random() * 1.2; }

    for (const [k, o] of [...this.obst]) {
      if (this.t >= o.until) this.obst.delete(k);
      else if (o.type === 'cat' && this.t >= o.next) {
        o.next = this.t + 1.6;
        const ts = [...this.pieces.values()].filter((p) => p.kind !== 'K');
        if (ts.length) { this.shots.push({ sx: (k % 8) + 0.5, sy: Math.floor(k / 8) + 0.5, target: pick(ts), t: 0 }); this.ev('catapult'); }
      }
    }
    for (const s of this.shots) { s.t += dt / 0.7; if (s.t >= 1 && this.pieces.has(s.target.id)) this.kill(s.target); }
    this.shots = this.shots.filter((s) => s.t < 1);

    for (const car of this.cars) {
      car.x += car.d * 7 * dt;
      for (const p of [...this.pieces.values()]) if (p.kind !== 'K' && Math.abs(p.r - car.row) < 0.45 && Math.abs(p.c + 0.5 - car.x) < 0.75) this.kill(p);
    }
    this.cars = this.cars.filter((c) => c.x > -1.9 && c.x < 9.9);

    for (const dog of this.corgis) {
      dog.x += dog.d * 3.75 * dt; dog.ph += dt * 18;
      for (const p of [...this.pieces.values()]) if (p.kind === 'P' && Math.abs(p.r - dog.row) < 0.4 && Math.abs(p.c + 0.5 - dog.x) < 0.425) this.kill(p);
    }
    this.corgis = this.corgis.filter((d) => d.x > -1.5 && d.x < 9.5);

    for (const g of this.guns) {
      g.age += dt;
      if (this.pieces.has(g.t.id)) { g.tx = g.t.c + 0.5; g.ty = g.t.r + 0.5; }
      if (!g.fired && g.age >= 0.7) {
        g.fired = true; this.ev('gun');
        if (this.pieces.has(g.t.id) && this.pieces.has(g.s.id)) this.kill(g.t);
      }
    }
    this.guns = this.guns.filter((g) => g.age < 1.0 && this.pieces.has(g.s.id));

    for (const b of this.bombs) {
      b.left -= dt;
      if (b.left <= 0) {
        this.ev('boom', b.c + 0.5, b.r + 0.5);
        for (const p of [...this.pieces.values()]) if (p.kind !== 'K' && Math.max(Math.abs(p.r - b.r), Math.abs(p.c - b.c)) <= 1) this.kill(p);
      }
    }
    this.bombs = this.bombs.filter((b) => b.left > 0);
  }

  snapshot() {
    const ev = this.events; this.events = [];
    return {
      t: 'snap', turn: this.turn, over: this.over, mc: this.moveCount,
      tl: this.mode === 'pvp' ? Math.max(0, Math.round(this.deadline - this.t)) : null,
      p: [...this.pieces.values()].map((p) => [p.id, p.r, p.c, p.color, p.kind]),
      o: [...this.obst].map(([k, o]) => [Math.floor(k / 8), k % 8, o.type]),
      i: [...this.items].map((k) => [Math.floor(k / 8), k % 8]),
      c: this.cars.map((c) => [r2(c.x), c.row, c.d]),
      d: this.corgis.map((d) => [r2(d.x), d.row, d.d, r2(d.ph)]),
      s: this.shots.map((s) => [s.sx, s.sy, s.target.id, r2(s.t)]),
      g: this.guns.map((g) => [g.s.id, g.t.id, r2(g.age), r2(g.tx), r2(g.ty)]),
      b: this.bombs.map((b) => [b.r, b.c, r2(b.left)]),
      ev,
    };
  }
}

module.exports = { Match, TURN_TIME };
