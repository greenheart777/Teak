// Headless balance check: a path-finding bot climbs generated mountains.
// It rests on ledges when tired, like a careful human would. Prints height and time.
import { makeWorld, CELL, COLS, ROWS, TOP, ZONES, zoneAt } from '../src/world.js';
import { Climber } from '../src/climber.js';

function nextStep(w, c, wantLedge) {
  const sc = Math.floor(c.x / CELL), sr = Math.floor((c.y + 12) / CELL);
  const start = sr * COLS + sc;
  const prev = new Int32Array(COLS * ROWS).fill(-2);
  const q = [start];
  prev[start] = -1;
  const isLedge = (r, col) => w.ledges.some((l) => l.kind !== 'base' && l.y === r * CELL && col * CELL >= l.x0 && col * CELL < l.x1);
  let best = start, goal = -1;
  for (let i = 0; i < q.length; i++) {
    const cur = q[i], r = Math.floor(cur / COLS), col = cur % COLS;
    if (wantLedge && cur !== start && isLedge(r, col) && r * CELL > c.y) { goal = cur; break; }
    if (r > Math.floor(best / COLS)) best = cur;
    for (const [dc, dr] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
      const nc = col + dc, nr = r + dr;
      if (nc < 0 || nc >= COLS || nr < 0 || nr >= ROWS) continue;
      const id = nr * COLS + nc;
      if (prev[id] !== -2 || w.grid[id] !== 0) continue;
      prev[id] = cur;
      q.push(id);
    }
  }
  let cur = goal >= 0 ? goal : best;
  while (prev[cur] >= 0 && prev[cur] !== start) cur = prev[cur];
  return { x: (cur % COLS) * CELL + 12, y: Math.floor(cur / COLS) * CELL + 12 };
}

export function run(seed, fogOn, trace = false) {
  const w = makeWorld(seed);
  const c = new Climber(w);
  const ev = [];
  let t = 0, fog = -160;
  const inp = { x: 0, y: 1, jump: false };
  for (; t < 400 && c.mode !== 'summit' && c.mode !== 'ghost'; t += 1 / 60) {
    if (fogOn && t > 10) fog = Math.min(TOP - 70, fog + ZONES[zoneAt(Math.max(0, fog))].fog / 60);
    inp.jump = false; inp.x = 0; inp.y = 0;
    const safe = c.y - fog > 100;
    if (c.mode === 'stand' && c.y > 0 && c.st < c.max * 0.9 && safe) {
      // rest
    } else if (c.mode === 'climb' || c.mode === 'stand') {
      const n = nextStep(w, c, c.mode === 'climb' && c.st < c.max * 0.45);
      const dx = n.x - c.x, dy = n.y - (c.y + 12);
      if (Math.abs(dx) > 2) inp.x = Math.sign(dx);
      if (Math.abs(dy) > 2) inp.y = Math.sign(dy);
      else if (Math.abs(dx) <= 2) inp.y = 1; // push through the cell edge (mantle onto ledges)
      if ((c.mode === "stand" && !inp.y) || c.y + 12 >= (ROWS - 1) * CELL) inp.y = 1;
    }
    const n0 = ev.length, m0 = c.mode;
    c.update(1 / 60, { input: inp, fogY: fog, buddies: [], pitons: [], wind: 0, events: ev });
    if (trace && (c.mode !== m0 || ev.length > n0))
      console.log(t.toFixed(2), m0, '->', c.mode, Math.round(c.x), Math.round(c.y), 'st', Math.round(c.st), Math.round(c.max), ev.slice(n0).map((e) => e.type).join());
  }
  const count = ev.reduce((a, e) => ((a[e.type] = (a[e.type] || 0) + 1), a), {});
  return { seed, mode: c.mode, m: Math.round(c.y / 10), t: Math.round(t), max: Math.round(c.max), ...count };
}

const one = process.argv[2];
if (one) console.log(run(Number(one), process.argv[3] === 'fog', true));
else
  for (const fog of [false, true]) {
    console.log(fog ? '--- with fog' : '--- no fog');
    for (let s = 1; s <= 10; s++) console.log(JSON.stringify(run(s * 7919, fog)));
  }
