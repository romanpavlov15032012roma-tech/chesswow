'use strict';
// Отрисовка ChessWow на canvas: доска, фигуры, события, частицы, катсцена.
(function () {
  const S = 80, W = 640;
  const LIGHT = '#eeeed2', DARK = '#769656';
  const rand = (a, b) => a + Math.random() * (b - a);

  // ---------- фигуры: векторные силуэты в единичных координатах (-0.5..0.5)
  const BASE = 'M-0.30,0.30H0.30V0.38Q0.30,0.42 0.26,0.42H-0.26Q-0.30,0.42 -0.30,0.38Z';
  const circ = (x, y, r) => `M${x - r},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
  const QBODY = 'M-0.09,-0.16H0.09Q0.12,0.16 0.26,0.30H-0.26Q-0.12,0.16 -0.09,-0.16Z';
  const PIECE_DEF = {
    P: { shapes: ['M-0.11,-0.04L0.11,-0.04Q0.13,0.16 0.22,0.30L-0.22,0.30Q-0.13,0.16 -0.11,-0.04Z', 'M-0.16,-0.09H0.16V-0.03H-0.16Z', circ(0, -0.22, 0.125), BASE] },
    R: { shapes: ['M-0.24,-0.42H-0.14V-0.36H-0.05V-0.42H0.05V-0.36H0.14V-0.42H0.24V-0.26L0.15,-0.20L0.19,0.22L0.27,0.30H-0.27L-0.19,0.22L-0.15,-0.20L-0.24,-0.26Z', BASE] },
    B: { shapes: ['M-0.07,-0.04L0.07,-0.04Q0.11,0.18 0.25,0.30L-0.25,0.30Q-0.11,0.18 -0.07,-0.04Z', 'M-0.15,-0.09H0.15V-0.03H-0.15Z', 'M0,-0.44C0.15,-0.33 0.17,-0.19 0.10,-0.09L-0.10,-0.09C-0.17,-0.19 -0.15,-0.33 0,-0.44Z', circ(0, -0.46, 0.04), BASE], lines: ['M0.0,-0.33L0.07,-0.22'] },
    N: { shapes: ['M-0.27,0.30L-0.21,0.04Q-0.36,0.03 -0.36,-0.05Q-0.35,-0.13 -0.21,-0.20L-0.17,-0.34L-0.08,-0.27L-0.02,-0.43L0.07,-0.28Q0.28,-0.20 0.28,0.08L0.30,0.30Z', BASE], lines: ['M-0.02,-0.30Q0.12,-0.2 0.14,0.0'], dots: [[-0.15, -0.14, 0.028]] },
    Q: { shapes: [QBODY, 'M-0.22,-0.16L-0.27,-0.38L-0.13,-0.25L-0.06,-0.42L0,-0.26L0.06,-0.42L0.13,-0.25L0.27,-0.38L0.22,-0.16Z', BASE], dots: [[-0.27, -0.4, 0.035], [-0.06, -0.44, 0.035], [0.06, -0.44, 0.035], [0.27, -0.4, 0.035]] },
    K: { shapes: [QBODY, 'M-0.20,-0.14L-0.23,-0.28Q0,-0.35 0.23,-0.28L0.20,-0.14Z', 'M-0.03,-0.52H0.03V-0.46H0.10V-0.40H0.03V-0.30H-0.03V-0.40H-0.10V-0.46H-0.03Z', BASE] },
  };
  const paths = {};
  function pathsFor(kind) {
    if (!paths[kind]) {
      const d = PIECE_DEF[kind];
      paths[kind] = { shapes: d.shapes.map((s) => new Path2D(s)), lines: (d.lines || []).map((s) => new Path2D(s)), dots: d.dots || [] };
    }
    return paths[kind];
  }

  function drawPiece(ctx, kind, color, x, y, size, opts = {}) {
    const p = pathsFor(kind);
    const white = color === 'w';
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    if (opts.shadow !== false) {
      ctx.fillStyle = `rgba(0,0,0,${opts.lift ? 0.22 : 0.3})`;
      ctx.beginPath();
      ctx.ellipse(opts.lift ? 0.06 : 0.02, 0.41 + (opts.lift ? 0.05 : 0), 0.33, 0.07, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.translate(0, opts.lift ? -0.07 : 0);
    const g = ctx.createLinearGradient(0, -0.45, 0, 0.42);
    if (white) { g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#cdc8b4'); } else { g.addColorStop(0, '#5a5a63'); g.addColorStop(1, '#0b0b0d'); }
    ctx.fillStyle = g;
    ctx.strokeStyle = white ? '#1b1b1d' : '#f4f4f4';
    ctx.lineWidth = 0.03;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const s of p.shapes) { ctx.fill(s); ctx.stroke(s); }
    ctx.lineWidth = 0.026;
    for (const l of p.lines) ctx.stroke(l);
    ctx.fillStyle = white ? '#1b1b1d' : '#f4f4f4';
    for (const [dx, dy, r] of p.dots) { ctx.beginPath(); ctx.arc(dx, dy, r, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }

  // ---------- примитивы
  function rrect(ctx, x, y, w, h, r, fill, stroke, lw) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 2; ctx.stroke(); }
  }
  function circle(ctx, x, y, r, fill, stroke, lw) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 2; ctx.stroke(); }
  }
  function line(ctx, x1, y1, x2, y2, color, lw) {
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.strokeStyle = color; ctx.lineWidth = lw || 2; ctx.lineCap = 'round'; ctx.stroke();
  }
  function poly(ctx, pts, fill, stroke, lw) {
    ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 2; ctx.stroke(); }
  }
  function ellipse(ctx, x, y, rx, ry, fill, rot) {
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, rot || 0, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill();
  }

  // ---------- объекты событий (порт из Python-версии)
  function drawWall(ctx, x, y) {
    const w = S - 10, h = S - 24, l = x - w / 2, t = y - h / 2;
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 4;
    rrect(ctx, l, t, w, h, 3, '#bd1f1f'); ctx.restore();
    for (let i = 1; i < 4; i++) {
      const yy = t + (i * h) / 4;
      line(ctx, l, yy, l + w, yy, '#f0968c', 2);
      const off = i % 2 ? 0 : w / 4;
      for (let xx = l + off + w / 2; xx < l + w; xx += w / 2) line(ctx, xx, yy - h / 4, xx, yy, '#f0968c', 2);
    }
    rrect(ctx, l, t, w, h, 3, null, '#6e0a0a', 2.5);
  }
  function drawCatapult(ctx, x, y, t) {
    const gray = '#5f5f64', dark = '#2d2d32';
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 3;
    rrect(ctx, x - 26, y - 32, 52, 64, 3, null, dark, 4); ctx.restore();
    for (let i = -2; i < 3; i++) line(ctx, x - 26, y + i * 12, x + 26, y + i * 12, gray, 3);
    line(ctx, x - 26, y - 32, x + 26, y + 32, dark, 3); line(ctx, x + 26, y - 32, x - 26, y + 32, dark, 3);
    const swing = Math.sin(t * 6) * 0.04;
    line(ctx, x, y + 20, x - 16 + swing * 30, y - 34, '#78502a', 6);
    circle(ctx, x - 16 + swing * 30, y - 36, 7, '#463c37');
    for (const dx of [-30, 30]) circle(ctx, x + dx, y + 30, 8, dark);
  }
  function drawHammer(ctx, x, y, t) {
    ctx.save(); ctx.translate(x, y + Math.sin(t * 3) * 2); ctx.rotate(-0.3);
    line(ctx, -18, 14, 12, -8, '#78502a', 6);
    poly(ctx, [[4, -20], [26, -6], [18, 6], [-4, -8]], '#46464b', '#222', 1.5);
    ctx.restore();
  }
  function drawBomb(ctx, x, y, left) {
    const blink = Math.floor(Math.max(left, 0) * (left < 1 ? 16 : 6)) % 2 === 0;
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 4;
    circle(ctx, x, y + 5, 17, '#19191c'); ctx.restore();
    circle(ctx, x - 6, y - 1, 4, '#5a5a5f');
    if (blink) circle(ctx, x, y + 5, 17, null, '#e63228', 3);
    line(ctx, x + 7, y - 9, x + 15, y - 21, '#966e3c', 3);
    circle(ctx, x + 16, y - 23, 5, blink ? '#ffd23c' : '#ff781e');
  }
  function drawCar(ctx, x, y, d) {
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 5;
    rrect(ctx, x - 65, y - 28, 130, 56, 22, '#fafafa'); ctx.restore();
    rrect(ctx, x - 65, y - 28, 130, 56, 22, null, '#3c3c41', 2);
    rrect(ctx, x + d * 12 - 21, y - 22, 42, 44, 10, '#19191e');
    rrect(ctx, x - d * 44 - 12, y - 18, 24, 36, 6, '#19191e');
    for (const dx of [-38, 38]) for (const dy of [-30, 30]) rrect(ctx, x + dx - 11, y + dy - 4, 22, 8, 3, '#141414');
    circle(ctx, x + d * 62, y - 16, 4, '#ffe9a0'); circle(ctx, x + d * 62, y + 16, 4, '#ffe9a0');
  }
  function drawCorgi(ctx, x, y, d, ph) {
    const orange = '#e88228', white = '#faf5eb';
    for (const [i, off] of [-14, -6, 8, 16].entries()) line(ctx, x + d * off, y + 8, x + d * off + Math.sin(ph + i * 1.6) * 8, y + 22, orange, 5);
    ellipse(ctx, x, y, 26, 14, orange);
    ellipse(ctx, x, y + 7, 18, 6, white);
    const hx = x + d * 28;
    circle(ctx, hx, y - 12, 13, orange); circle(ctx, hx + d * 5, y - 8, 7, white);
    poly(ctx, [[hx - 8, y - 22], [hx - 2, y - 36], [hx + 4, y - 22]], orange);
    poly(ctx, [[hx + 2, y - 22], [hx + 10, y - 34], [hx + 14, y - 20]], orange);
    circle(ctx, hx + d * 9, y - 14, 2, '#141414'); circle(ctx, hx + d * 12, y - 8, 3, '#141414');
  }
  function drawGun(ctx, g, sx, sy, tx, ty) {
    let d, start;
    if (g.self) { d = [-1, 0]; start = [sx + 52, sy - 16]; } else {
      const a = Math.atan2(ty - sy, tx - sx); d = [Math.cos(a), Math.sin(a)]; start = [sx + d[0] * 16, sy + d[1] * 16 - 4];
    }
    const end = [start[0] + d[0] * 40, start[1] + d[1] * 40];
    line(ctx, start[0] - d[0] * 18, start[1] - d[1] * 18, start[0], start[1], '#6e4628', 9);
    line(ctx, start[0], start[1], end[0], end[1], '#19191c', 7);
    const fired = g.age - 0.7;
    if (fired < 0) {
      if (!g.self && Math.floor(g.age * 10) % 2 === 0) line(ctx, end[0], end[1], tx, ty, 'rgba(230,60,60,.8)', 1.5);
    } else {
      if (fired < 0.15) { circle(ctx, end[0], end[1], 16, '#ff961e'); circle(ctx, end[0], end[1], 8, '#fff5c8'); }
      if (fired < 0.12 && !g.self) line(ctx, end[0], end[1], tx, ty, '#fff078', 3);
    }
  }

  // ---------- сцена-катсцена: проигравший вдали, победитель с дробовиком
  function drawRoom(ctx) {
    const g = ctx.createLinearGradient(0, 0, 0, 420); g.addColorStop(0, '#efeae2'); g.addColorStop(1, '#dcd6cc');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, W);
    rrect(ctx, 60, 50, 200, 260, 0, '#f6f6f4'); rrect(ctx, 60, 50, 200, 260, 0, null, '#c8c4be', 6);
    line(ctx, 160, 50, 160, 310, '#c8c4be', 4);
    line(ctx, 400, 0, 400, 70, '#1e1e1e', 3);
    poly(ctx, [[370, 92], [430, 92], [418, 70], [382, 70]], '#232326'); ellipse(ctx, 400, 92, 30, 8, '#232326');
    rrect(ctx, 330, 330, 250, 12, 0, '#be966e');
    for (const lx of [345, 560]) rrect(ctx, lx, 342, 8, 70, 0, '#aa825a');
  }
  function drawFloor(ctx) {
    const hz = 400;
    ctx.fillStyle = LIGHT; ctx.fillRect(0, hz, W, W - hz);
    const rows = 9;
    for (let k = 0; k < rows; k++) {
      const t0 = Math.pow(k / rows, 1.6), t1 = Math.pow((k + 1) / rows, 1.6);
      const y0 = hz + (W - hz) * t0, y1 = hz + (W - hz) * t1, w0 = 40 + 140 * t0, w1 = 40 + 140 * t1;
      for (let j = -9; j < 9; j++) if ((j + k) % 2) poly(ctx, [[W / 2 + j * w0, y0], [W / 2 + (j + 1) * w0, y0], [W / 2 + (j + 1) * w1, y1], [W / 2 + j * w1, y1]], DARK);
    }
  }
  function drawShowdown(ctx, t, winner) {
    const loser = winner === 'w' ? 'b' : 'w';
    ctx.save();
    if (t > 2.6 && t < 2.9) ctx.translate(rand(-6, 6), rand(-6, 6));
    drawRoom(ctx); drawFloor(ctx);
    const k = Math.min(1, t / 2.6), size = 52 + 40 * k, tip = Math.max(0, t - 2.85);
    ctx.save();
    ctx.translate(300 + 30 * k, 392 + 40 * k + Math.min(tip, 0.3) * 40);
    ctx.rotate((Math.min(90, tip * 420) * Math.PI / 180) * (loser === 'w' ? 1 : -1));
    drawPiece(ctx, 'K', loser, 0, 0, size * 1.6);
    ctx.restore();
    const recoil = t > 2.6 ? 16 * Math.max(0, 1 - (t - 2.6) * 6) : 0;
    drawPiece(ctx, 'K', winner, 510, 560 + recoil, 520, { shadow: false });
    poly(ctx, [[560, 560 + recoil], [60, 505], [58, 488], [560, 520 + recoil]], '#1e1e22');
    poly(ctx, [[560, 560 + recoil], [640, 600 + recoil], [640, 650 + recoil], [520, 610 + recoil]], '#5a3c28');
    if (t > 2.6 && t < 2.85) { circle(ctx, 60, 500, 60, '#ff961e'); circle(ctx, 60, 500, 38, '#ffdc50'); circle(ctx, 60, 500, 20, '#fffff0'); }
    ctx.restore();
  }
  function drawWin(ctx, t, winner) {
    const sq = 213, off = (t * 20) % (sq * 2);
    for (let r = -1; r < 4; r++) for (let c = -1; c < 5; c++) { ctx.fillStyle = (r + c) % 2 === 0 ? LIGHT : DARK; ctx.fillRect(c * sq - (off % sq), r * sq - 10, sq + 1, sq + 1); }
    const txt = winner === 'w' ? 'WHITE WINS' : winner === 'b' ? 'BLACK WINS' : 'DRAW';
    ctx.font = "bold 58px 'Courier New', monospace"; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#000'; for (const [dx, dy] of [[-3, 0], [3, 0], [0, -3], [0, 3], [3, 3]]) ctx.fillText(txt, W / 2 + dx, 70 + dy);
    ctx.fillStyle = '#fafafa'; ctx.fillText(txt, W / 2, 70);
    if (winner) drawPiece(ctx, 'K', winner, W / 2, 380 + Math.sin(t * 3) * 10, 400);
  }

  // ---------- Renderer
  class Renderer {
    constructor(canvas) {
      this.canvas = canvas; this.ctx = canvas.getContext('2d');
      this.flip = false; this.pieces = new Map();
      this.obst = []; this.items = []; this.cars = []; this.corgis = []; this.shots = []; this.guns = []; this.bombs = [];
      this.parts = []; this.last = null; this.selected = null; this.hints = []; this.turn = 'w';
      this.t = 0; this.shake = 0; this.mode = 'board'; this.sceneT = 0; this.winner = null; this.onSound = () => {}; this.onSceneDone = null;
      this.resize();
    }
    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const css = this.canvas.clientWidth || W;
      this.canvas.width = this.canvas.height = Math.round(css * dpr);
      this.scale = (css * dpr) / W;
    }
    reset(color) {
      this.flip = color === 'b'; this.pieces.clear();
      this.obst = []; this.items = []; this.cars = []; this.corgis = []; this.shots = []; this.guns = []; this.bombs = [];
      this.parts = []; this.last = null; this.selected = null; this.hints = []; this.mode = 'board'; this.winner = null; this.turn = 'w';
    }
    X(u) { return this.flip ? W - u * S : u * S; }
    Y(u) { return this.flip ? W - u * S : u * S; }
    squareAt(px, py) { // px,py в логических координатах 0..640
      let c = Math.floor(px / S), r = Math.floor(py / S);
      if (this.flip) { c = 7 - c; r = 7 - r; }
      return c >= 0 && c < 8 && r >= 0 && r < 8 ? [r, c] : null;
    }
    burst(x, y, n, colors, speed, size) {
      for (let i = 0; i < n; i++) {
        const a = rand(0, Math.PI * 2), v = rand(speed * 0.2, speed);
        this.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.35, 0.9), max: 0.9, c: colors[Math.floor(Math.random() * colors.length)], s: rand(size * 0.5, size) });
      }
    }
    applySnap(m) {
      this.turn = m.turn;
      const seen = new Set();
      for (const [id, r, c, color, kind] of m.p) {
        seen.add(id);
        let p = this.pieces.get(id);
        const tx = this.X(c + 0.5), ty = this.Y(r + 0.5);
        if (!p) { p = { id, x: tx, y: ty }; this.pieces.set(id, p); }
        if (p.kind && p.kind !== kind) this.burst(tx, ty, 14, ['#ffd23c', '#fff6b0'], 160, 4);
        Object.assign(p, { color, kind, r, c, tx, ty });
      }
      for (const id of [...this.pieces.keys()]) if (!seen.has(id)) this.pieces.delete(id);
      this.obst = m.o.map(([r, c, type]) => ({ r, c, type }));
      this.items = m.i.map(([r, c]) => ({ r, c }));
      this.cars = m.c.map(([x, row, d]) => ({ x, row, d }));
      this.corgis = m.d.map(([x, row, d, ph]) => ({ x, row, d, ph }));
      this.shots = m.s.map(([sx, sy, id, t]) => ({ sx, sy, id, t }));
      this.guns = m.g.map(([sid, tid, age, tx, ty]) => ({ sid, tid, age, tx, ty, self: sid === tid }));
      this.bombs = m.b.map(([r, c, left]) => ({ r, c, left }));
      for (const e of m.ev || []) this.event(e);
    }
    event(e) {
      const [kind] = e;
      if (kind === 'move') {
        this.last = { fr: Math.floor(e[1]), fc: Math.floor(e[2]), tr: Math.floor(e[3]), tc: Math.floor(e[4]) };
        this.onSound(e[5] ? 'capture' : 'move');
      } else if (kind === 'kill') {
        const x = this.X(e[1]), y = this.Y(e[2]);
        this.burst(x, y, 18, e[3] === 'w' ? ['#fff', '#ddd', '#bbb'] : ['#222', '#444', '#666'], 240, 5);
        this.onSound('kill');
      } else if (kind === 'boom') {
        const x = this.X(e[1]), y = this.Y(e[2]);
        this.burst(x, y, 60, ['#ff8c1e', '#ffdc50', '#5a5a5a', '#e63c1e'], 420, 8); this.shake = 0.35; this.onSound('boom');
      } else if (kind === 'gun') { this.shake = 0.18; this.onSound('gun'); }
      else if (kind === 'portal') {
        for (const [x, y] of [[e[1], e[2]], [e[3], e[4]]]) this.burst(this.X(x), this.Y(y), 16, ['#a05bff', '#6ad0ff', '#fff'], 200, 5);
        this.onSound('portal');
      } else if (kind === 'upgrade') { this.onSound('upgrade'); }
      else if (kind === 'car') this.onSound('car');
      else if (kind === 'catapult') this.onSound('catapult');
      else if (kind === 'timeout') this.onSound('timeout');
    }
    startScene(winner, onDone) { this.mode = 'showdown'; this.sceneT = 0; this.winner = winner; this.onSceneDone = onDone; this.onSound('fanfare'); }
    update(dt) {
      this.t += dt;
      const k = 1 - Math.exp(-dt * 13);
      for (const p of this.pieces.values()) { p.x += (p.tx - p.x) * k; p.y += (p.ty - p.y) * k; p.lift = Math.hypot(p.tx - p.x, p.ty - p.y) > 3; }
      for (const c of this.cars) c.x += c.d * 7 * dt;
      for (const d of this.corgis) { d.x += d.d * 3.75 * dt; d.ph += dt * 18; }
      for (const s of this.shots) s.t = Math.min(1, s.t + dt / 0.7);
      for (const g of this.guns) g.age += dt;
      for (const b of this.bombs) b.left -= dt;
      for (const p of this.parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.96; p.vy *= 0.96; p.life -= dt; }
      this.parts = this.parts.filter((p) => p.life > 0);
      this.shake = Math.max(0, this.shake - dt);
      if (this.mode !== 'board') {
        this.sceneT += dt;
        if (this.mode === 'showdown' && this.sceneT > 4.6) { this.mode = 'win'; this.sceneT = 0; }
        if (this.mode === 'win' && this.sceneT > 1.6 && this.onSceneDone) { const f = this.onSceneDone; this.onSceneDone = null; f(); }
      }
    }
    draw() {
      const ctx = this.ctx;
      ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
      if (this.mode === 'showdown') { drawShowdown(ctx, this.sceneT, this.winner); return; }
      if (this.mode === 'win') { drawWin(ctx, this.sceneT, this.winner); return; }
      ctx.save();
      if (this.shake > 0) ctx.translate(rand(-5, 5) * this.shake * 3, rand(-5, 5) * this.shake * 3);
      this.drawBoard(ctx);
      for (const it of this.items) drawHammer(ctx, this.X(it.c + 0.5), this.Y(it.r + 0.5), this.t);
      for (const b of this.bombs) drawBomb(ctx, this.X(b.c + 0.5), this.Y(b.r + 0.5), b.left);
      for (const o of this.obst) { const x = this.X(o.c + 0.5), y = this.Y(o.r + 0.5); if (o.type === 'wall') drawWall(ctx, x, y); else drawCatapult(ctx, x, y, this.t); }
      const list = [...this.pieces.values()].sort((a, b) => (a.lift ? 1 : 0) - (b.lift ? 1 : 0) || a.y - b.y);
      for (const p of list) drawPiece(ctx, p.kind, p.color, p.x, p.y, S * 0.92, { lift: p.lift });
      for (const d of this.corgis) drawCorgi(ctx, this.X(d.x), this.Y(d.row + 0.5), this.flip ? -d.d : d.d, d.ph);
      for (const g of this.guns) {
        const s = this.pieces.get(g.sid); if (!s) continue;
        drawGun(ctx, g, s.x, s.y, this.X(g.tx), this.Y(g.ty));
      }
      for (const s of this.shots) {
        const t = this.pieces.get(s.id); if (!t) continue;
        const sx = this.X(s.sx), sy = this.Y(s.sy);
        const x = sx + (t.x - sx) * s.t, y = sy + (t.y - sy) * s.t - Math.sin(s.t * Math.PI) * 110;
        circle(ctx, x, y, 9, '#463c37'); circle(ctx, x - 2, y - 2, 4, '#96826e');
      }
      for (const c of this.cars) drawCar(ctx, this.X(c.x), this.Y(c.row + 0.5), this.flip ? -c.d : c.d);
      for (const p of this.parts) { ctx.globalAlpha = Math.max(0, Math.min(1, p.life / p.max)); circle(ctx, p.x, p.y, Math.max(0.5, p.s * (p.life / p.max + 0.3)), p.c); }
      ctx.globalAlpha = 1;
      ctx.restore();
    }
    drawBoard(ctx) {
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
        const sc = this.flip ? 7 - c : c, sr = this.flip ? 7 - r : r;
        ctx.fillStyle = (r + c) % 2 === 0 ? LIGHT : DARK; ctx.fillRect(sc * S, sr * S, S + 0.5, S + 0.5);
      }
      ctx.font = "600 11px 'Segoe UI', Arial, sans-serif"; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
      for (let i = 0; i < 8; i++) {
        const rank = this.flip ? i + 1 : 8 - i, file = 'abcdefgh'[this.flip ? 7 - i : i];
        ctx.fillStyle = i % 2 === 0 ? DARK : LIGHT; ctx.fillText(String(rank), 4, i * S + 3);
        ctx.fillStyle = (i + 7) % 2 === 0 ? DARK : LIGHT; ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic'; ctx.fillText(file, i * S + S - 4, W - 5); ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      }
      const mark = (r, c, col) => { ctx.fillStyle = col; ctx.fillRect(this.X(c + 0.5) - S / 2, this.Y(r + 0.5) - S / 2, S, S); };
      if (this.last) { mark(this.last.fr, this.last.fc, 'rgba(255,235,60,.32)'); mark(this.last.tr, this.last.tc, 'rgba(255,235,60,.42)'); }
      if (this.selected) mark(this.selected[0], this.selected[1], 'rgba(255,235,60,.55)');
      for (const [r, c] of this.hints) {
        const x = this.X(c + 0.5), y = this.Y(r + 0.5), occupied = [...this.pieces.values()].some((p) => p.r === r && p.c === c);
        if (occupied) circle(ctx, x, y, S / 2 - 4, null, 'rgba(220,50,40,.75)', 5); else circle(ctx, x, y, 10, 'rgba(20,20,20,.3)');
      }
    }
  }

  window.CW = Object.assign(window.CW || {}, { Renderer, drawPiece, W, S });
})();
