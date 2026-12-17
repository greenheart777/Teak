// The mountain: a seeded grid of rock / smooth cells plus ledges to stand on.
// y grows upward; y = 0 is base camp, y = TOP is the summit.

export const W = 360;
export const CELL = 24;
export const COLS = W / CELL; // 15
export const TOP = 3600;
export const ROWS = TOP / CELL; // 150
export const CAMPS = [1200, 2400];
export const METERS = 10; // world units per metre
export const EDGE = 10; // a ledge is this much wider to stand on than it looks

export const ZONES = [
  { name: 'Предгорье', from: 0, smooth: 0.1, gap: [4, 7], len: [3, 6], two: 0.55, berry: 0.4, drain: 1, fog: 19 },
  { name: 'Ледник', from: 1200, smooth: 0.24, gap: [5, 8], len: [3, 5], two: 0.5, berry: 0.35, drain: 1.15, fog: 23 },
  { name: 'Пик', from: 2400, smooth: 0.18, gap: [5, 8], len: [2, 4], two: 0.45, berry: 0.3, drain: 1.3, fog: 27 },
];
export const zoneAt = (y) => (y >= CAMPS[1] ? 2 : y >= CAMPS[0] ? 1 : 0);

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(x, y) {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function makeWorld(seed) {
  const r = rng(seed);
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const grid = new Uint8Array(COLS * ROWS); // 0 = rock (grip), 1 = smooth (no grip)
  const set = (c, row, v) => {
    if (c >= 0 && c < COLS && row >= 0 && row < ROWS) grid[row * COLS + c] = v;
  };

  // Smooth slabs / ice sheets: blobs you cannot hold on to.
  for (let row = 4; row < ROWS - 3; row++) {
    const z = ZONES[zoneAt(row * CELL)];
    for (let c = 0; c < COLS; c++) {
      if (r() > z.smooth * 0.22) continue;
      const w = int(1, 4), h = int(2, 6);
      for (let dy = 0; dy < h; dy++)
        for (let dx = 0; dx < w; dx++) {
          const corner = (dx === 0 || dx === w - 1) && (dy === 0 || dy === h - 1);
          if (corner && r() < 0.5) continue;
          set(c + dx, row + dy, 1);
        }
    }
  }

  // A guaranteed winding route of rock, two cells wide, from bottom to top.
  let col = int(3, COLS - 5);
  for (let row = 0; row < ROWS; row++) {
    if (r() < 0.25) col = Math.max(1, Math.min(COLS - 3, col + (r() < 0.5 ? -1 : 1)));
    set(col, row, 0);
    set(col + 1, row, 0);
  }

  // Near camps and the summit, the rock is friendly.
  for (const y of [...CAMPS, TOP]) {
    const row = y / CELL;
    for (let dr = -2; dr <= 1; dr++) for (let c = 0; c < COLS; c++) set(c, row + dr, 0);
  }

  // Ledges: places to stand and get your breath back.
  const ledges = [
    { y: 0, x0: 0, x1: W, kind: 'base' },
    { y: CAMPS[0], x0: 0, x1: W, kind: 'camp', i: 1 },
    { y: CAMPS[1], x0: 0, x1: W, kind: 'camp', i: 2 },
    { y: TOP, x0: 0, x1: W, kind: 'summit' },
  ];
  const items = [];
  let row = 5;
  while (row < ROWS - 3) {
    const y = row * CELL;
    const z = ZONES[zoneAt(y)];
    const nearSpecial = [...CAMPS, TOP].some((s) => Math.abs(s - y) < CELL * 3);
    if (!nearSpecial) {
      const count = r() < z.two ? 2 : 1;
      let used = -10;
      for (let k = 0; k < count; k++) {
        const len = int(z.len[0], z.len[1]);
        let c0 = int(0, COLS - len);
        if (Math.abs(c0 - used) < len + 1) c0 = (c0 + Math.floor(COLS / 2)) % (COLS - len + 1);
        used = c0;
        const ledge = { y, x0: c0 * CELL, x1: (c0 + len) * CELL, kind: 'ledge', z: zoneAt(y) };
        ledges.push(ledge);
        // The rock right above and below a ledge is always holdable: you can climb onto it and on from it.
        for (let c = c0; c < c0 + len; c++) {
          set(c, row, 0);
          set(c, row - 1, 0);
        }
        if (r() < z.berry) items.push({ id: items.length, x: ledge.x0 + 10 + r() * (ledge.x1 - ledge.x0 - 20), y });
      }
    }
    row += int(z.gap[0], z.gap[1]);
  }
  ledges.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  // Two ledges in one row that touch (or nearly) become one, so there is no seam to slip through.
  for (let i = ledges.length - 1; i > 0; i--) {
    const a = ledges[i - 1], b = ledges[i];
    if (a.kind === 'ledge' && b.kind === 'ledge' && a.y === b.y && b.x0 <= a.x1 + CELL) {
      a.x1 = Math.max(a.x1, b.x1);
      ledges.splice(i, 1);
    }
  }

  // Every ledge must be reachable by climbing from the bottom. If one sits in a pocket
  // walled off by smooth rock, cut a rock channel down from it until it meets the open wall.
  const reach = new Uint8Array(COLS * ROWS);
  const flood = () => {
    reach.fill(0);
    const q = [];
    for (let c = 0; c < COLS; c++) if (grid[c] === 0) { reach[c] = 1; q.push(c); }
    for (let i = 0; i < q.length; i++) {
      const id = q[i], c = id % COLS, rw = (id - c) / COLS;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nc = c + dc, nr = rw + dr;
        if (nc < 0 || nc >= COLS || nr < 0 || nr >= ROWS) continue;
        const n = nr * COLS + nc;
        if (reach[n] || grid[n] !== 0) continue;
        reach[n] = 1;
        q.push(n);
      }
    }
  };
  flood();
  for (const l of ledges) {
    if (l.kind !== 'ledge') continue;
    const row = l.y / CELL, c0 = l.x0 / CELL, c1 = l.x1 / CELL;
    let ok = false;
    for (let c = c0; c < c1 && !ok; c++) ok = reach[row * COLS + c] || reach[(row - 1) * COLS + c];
    if (ok) continue;
    const c = Math.floor((c0 + c1) / 2);
    for (let rw = row - 1; rw >= 0 && !reach[rw * COLS + c]; rw--) set(c, rw, 0);
    flood();
  }

  const isRock = (x, y) => {
    if (x < 0 || x >= W) return false;
    if (y < 0) return true;
    const c = Math.floor(x / CELL), rw = Math.floor(y / CELL);
    if (rw >= ROWS) return false;
    return grid[rw * COLS + c] === 0;
  };

  // EDGE: how far past a ledge end you still count as standing on it (about half a climber).
  const ledgeAt = (x, y, eps = 1.5) => ledges.find((l) => Math.abs(l.y - y) <= eps && x >= l.x0 - EDGE && x <= l.x1 + EDGE);

  return { seed, grid, ledges, items, isRock, ledgeAt };
}
