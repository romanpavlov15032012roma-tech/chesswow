'use strict';
// Подсказки ходов на клиенте (сервер всё равно проверяет каждый ход сам).
(function () {
  const inb = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;
  // pieces: [{r,c,color,kind}], obst: [{r,c}]
  function legalMoves(pieces, obst, r, c) {
    const grid = new Array(64).fill(null);
    for (const p of pieces) grid[p.r * 8 + p.c] = p;
    const blocked = new Set(obst.map((o) => o.r * 8 + o.c));
    const p = grid[r * 8 + c];
    if (!p) return [];
    const at = (rr, cc) => grid[rr * 8 + cc];
    const ok = (rr, cc) => inb(rr, cc) && !blocked.has(rr * 8 + cc) && (!at(rr, cc) || at(rr, cc).color !== p.color);
    const out = [];
    if (p.kind === 'P') {
      const d = p.color === 'w' ? -1 : 1, start = p.color === 'w' ? 6 : 1;
      if (inb(r + d, c) && !at(r + d, c) && !blocked.has((r + d) * 8 + c)) {
        out.push([r + d, c]);
        if (r === start && !at(r + 2 * d, c) && !blocked.has((r + 2 * d) * 8 + c)) out.push([r + 2 * d, c]);
      }
      for (const dc of [-1, 1]) { const t = inb(r + d, c + dc) && at(r + d, c + dc); if (t && t.color !== p.color) out.push([r + d, c + dc]); }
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
        while (inb(rr, cc) && !blocked.has(rr * 8 + cc)) {
          const t = at(rr, cc);
          if (t) { if (t.color !== p.color) out.push([rr, cc]); break; }
          out.push([rr, cc]); rr += dr; cc += dc;
        }
      }
    }
    return out;
  }
  window.CW = Object.assign(window.CW || {}, { legalMoves });
})();
