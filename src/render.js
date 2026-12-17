// Everything you see on the canvas.
import { W, CELL, COLS, ROWS, TOP, CAMPS, METERS, ZONES, zoneAt, hash2 } from './world.js';
import { LINK_DIST, CODE } from './climber.js';

const ROCK = [
  { h: 28, s: 14, l: 38 }, // foothills: warm brown-grey
  { h: 212, s: 14, l: 46 }, // glacier: blue-grey
  { h: 8, s: 16, l: 27 }, // peak: dark volcanic
];
const SMOOTH = ['#b7ad9f', '#c9ecf7', '#2a2433'];
const LEDGE_TOP = ['#6fa04a', '#f2f6fa', '#8d8580'];
const SKY = [
  ['#f6c98b', '#8fb8d8'],
  ['#9cc7e6', '#4d7fb8'],
  ['#3b4a86', '#1a1838'],
];

export const PALETTE = ['#ef6f4c', '#4cb7ef', '#f2c43d', '#7bd66b', '#c77dff', '#ff8fc7', '#4ce0c2', '#ffa24c'];
export function colorFor(id) {
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.camY = 0;
    this.time = 0;
    this.toasts = [];
    this.parts = Array.from({ length: 46 }, () => ({ x: Math.random(), y: Math.random(), s: Math.random() }));
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.w = innerWidth;
    this.h = innerHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.vw = Math.min(this.w, this.h * 0.62);
    this.s = this.vw / W;
    this.ox = (this.w - this.vw) / 2;
    this.baseY = this.h * 0.64;
    const probe = document.getElementById('safe');
    this.safeTop = probe ? parseFloat(getComputedStyle(probe).paddingTop) || 0 : 0;
  }

  sx(x) { return this.ox + x * this.s; }
  sy(y) { return this.baseY - (y - this.camY) * this.s; }

  toast(text, color = '#fff') {
    this.toasts.push({ text, color, t: 0 });
    if (this.toasts.length > 3) this.toasts.shift();
  }

  follow(y, dt) {
    this.camY += (y - this.camY) * Math.min(1, dt * 5);
  }

  /** world, me (Climber or null), others [{id,name,x,y,m,face,anim}], game {fogY, pitons, rocks, wind, ...} */
  draw(dt, world, me, others, game) {
    this.time += dt;
    const { ctx } = this;
    this.drawSky();
    this.drawWall(world);
    this.drawLedges(world, me);
    this.drawPitons(game.pitons);
    this.drawRopes(me, others);
    for (const o of others) this.drawClimber(o, colorFor(o.id), o.name, false);
    if (me) this.drawClimber({ x: me.x, y: me.y, m: CODE[me.mode], face: me.face, anim: me.anim, moving: me.moving }, game.myColor, null, true);
    this.drawRocks(game.rocks);
    this.drawFog(game.fogY);
    this.drawParticles(dt, game.wind);
    if (game.hud) this.drawHud(dt, me, others, game);
    ctx.globalAlpha = 1;
  }

  drawSky() {
    const { ctx, w, h } = this;
    const alt = Math.max(0, Math.min(1, this.camY / TOP));
    const z = alt < 0.33 ? 0 : alt < 0.66 ? 1 : 2;
    const k = (alt * 3) % 1;
    const next = Math.min(2, z + 1);
    const mix = (a, b, t) => lerpColor(a, b, z === next ? 0 : smooth(Math.max(0, (t - 0.7) / 0.3)));
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, mix(SKY[z][1], SKY[next][1], k));
    g.addColorStop(1, mix(SKY[z][0], SKY[next][0], k));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // Distant ranges, slow parallax.
    for (let layer = 0; layer < 2; layer++) {
      const par = 0.08 + layer * 0.08;
      const base = h * (0.75 + layer * 0.12) + this.camY * par * this.s;
      ctx.fillStyle = layer ? 'rgba(40,40,70,.35)' : 'rgba(60,60,100,.22)';
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i <= 12; i++) {
        const x = (i / 12) * w;
        const peak = hash2(i, layer + 7) * 160 + 60;
        ctx.lineTo(x, base - (i % 2 ? peak : peak * 0.4));
      }
      ctx.lineTo(w, h);
      ctx.fill();
    }
  }

  drawWall(world) {
    const { ctx, s } = this;
    const yTop = this.camY + this.baseY / s;
    const yBot = this.camY - (this.h - this.baseY) / s;
    const r0 = Math.max(0, Math.floor(yBot / CELL));
    const r1 = Math.min(ROWS - 1, Math.ceil(yTop / CELL));
    const cs = CELL * s + 0.6;
    for (let row = r0; row <= r1; row++) {
      const z = zoneAt(row * CELL);
      const rock = ROCK[z];
      const sy = this.sy((row + 1) * CELL);
      for (let c = 0; c < COLS; c++) {
        const sx = this.sx(c * CELL);
        const n = hash2(c, row);
        if (world.grid[row * COLS + c] === 0) {
          ctx.fillStyle = `hsl(${rock.h} ${rock.s}% ${rock.l + (n - 0.5) * 9}%)`;
          ctx.fillRect(sx, sy, cs, cs);
          if (n < 0.4) {
            // a hand-hold pocket
            ctx.fillStyle = `hsl(${rock.h} ${rock.s}% ${rock.l - 12}%)`;
            ctx.beginPath();
            ctx.ellipse(sx + cs * (0.3 + n), sy + cs * (0.35 + n * 0.6), cs * 0.16, cs * 0.09, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = `hsl(${rock.h} ${rock.s}% ${rock.l + 10}%)`;
            ctx.fillRect(sx + cs * (0.2 + n), sy + cs * (0.22 + n * 0.6), cs * 0.3, cs * 0.05);
          }
        } else {
          ctx.fillStyle = SMOOTH[z];
          ctx.fillRect(sx, sy, cs, cs);
          ctx.strokeStyle = z === 2 ? 'rgba(190,120,255,.28)' : 'rgba(255,255,255,.55)';
          ctx.lineWidth = 2;
          if (n < 0.6) {
            ctx.beginPath();
            ctx.moveTo(sx + cs * 0.15, sy + cs * 0.85);
            ctx.lineTo(sx + cs * 0.55, sy + cs * 0.2);
            ctx.stroke();
          }
        }
      }
    }
    // Soft shade on the wall edges.
    const g = ctx.createLinearGradient(this.ox, 0, this.ox + this.vw, 0);
    g.addColorStop(0, 'rgba(0,0,0,.35)');
    g.addColorStop(0.08, 'rgba(0,0,0,0)');
    g.addColorStop(0.92, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,.35)');
    ctx.fillStyle = g;
    const top = Math.max(0, this.sy(TOP));
    ctx.fillRect(this.ox, top, this.vw, this.h - top);
  }

  drawLedges(world, me) {
    const { ctx, s } = this;
    for (const l of world.ledges) {
      const sy = this.sy(l.y);
      if (sy < -80 || sy > this.h + 400) continue;
      const x0 = this.sx(l.x0), x1 = this.sx(l.x1);
      const z = l.kind === 'summit' ? 1 : zoneAt(l.y - 1);
      if (l.kind === 'base') {
        ctx.fillStyle = '#4f7a35';
        ctx.fillRect(0, sy, this.w, this.h - sy + 10);
        ctx.fillStyle = '#6fa04a';
        ctx.fillRect(0, sy, this.w, 5 * s);
        for (let i = 0; i < 7; i++) this.drawPine(i * 60 - 10 + hash2(i, 3) * 30, l.y, 0.8 + hash2(i, 4) * 0.5);
        this.drawTent(W * 0.72, l.y, '#e07a3c');
        continue;
      }
      ctx.fillStyle = 'rgba(0,0,0,.25)';
      ctx.fillRect(x0 + 3, sy + 10 * s, x1 - x0 - 6, 5 * s);
      ctx.fillStyle = l.kind === 'camp' ? '#5a3d28' : `hsl(${ROCK[z].h} ${ROCK[z].s}% ${ROCK[z].l - 10}%)`;
      roundRect(ctx, x0, sy - 1, x1 - x0, 11 * s, 4 * s);
      ctx.fill();
      ctx.fillStyle = l.kind === 'camp' ? '#8a6040' : LEDGE_TOP[l.kind === 'summit' ? 1 : z];
      roundRect(ctx, x0, sy - 2, x1 - x0, 4.5 * s, 2 * s);
      ctx.fill();
      if (l.kind === 'camp') {
        this.drawTent(W * 0.2, l.y, l.i === 1 ? '#3c8de0' : '#d64545');
        this.drawFire(W * 0.5, l.y, me?.campsSeen?.has(l.i));
        ctx.fillStyle = 'rgba(255,255,255,.75)';
        ctx.font = `700 ${11 * s}px system-ui`;
        ctx.textAlign = 'center';
        ctx.fillText(`ЛАГЕРЬ ${l.i} · ${l.y / METERS} м`, this.sx(W * 0.78), sy + 26 * s);
      }
      if (l.kind === 'summit') this.drawFlag(W * 0.62, l.y);
    }
    for (const it of world.items) {
      if (me?.eaten?.has(it.id)) continue;
      const sx = this.sx(it.x), sy = this.sy(it.y);
      if (sy < -20 || sy > this.h + 20) continue;
      ctx.fillStyle = '#3f7d3a';
      ctx.beginPath();
      ctx.arc(sx, sy - 5 * s, 7 * s, Math.PI, 0);
      ctx.fill();
      ctx.fillStyle = '#e8384f';
      for (const [dx, dy] of [[-3, -7], [2, -9], [4, -5], [-1, -4]]) {
        ctx.beginPath();
        ctx.arc(sx + dx * s, sy + dy * s, 1.8 * s, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  drawPine(x, y, k) {
    const { ctx, s } = this;
    const sx = this.sx(x), sy = this.sy(y);
    ctx.fillStyle = '#5c4030';
    ctx.fillRect(sx - 2 * s, sy - 8 * s * k, 4 * s, 8 * s * k);
    ctx.fillStyle = '#2f5a33';
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(sx - (14 - i * 3) * s * k, sy - (6 + i * 10) * s * k);
      ctx.lineTo(sx + (14 - i * 3) * s * k, sy - (6 + i * 10) * s * k);
      ctx.lineTo(sx, sy - (22 + i * 10) * s * k);
      ctx.fill();
    }
  }

  drawTent(x, y, color) {
    const { ctx, s } = this;
    const sx = this.sx(x), sy = this.sy(y) - 2;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(sx - 20 * s, sy);
    ctx.lineTo(sx, sy - 22 * s);
    ctx.lineTo(sx + 20 * s, sy);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    ctx.beginPath();
    ctx.moveTo(sx - 5 * s, sy);
    ctx.lineTo(sx, sy - 12 * s);
    ctx.lineTo(sx + 5 * s, sy);
    ctx.fill();
  }

  drawFire(x, y, lit) {
    const { ctx, s } = this;
    const sx = this.sx(x), sy = this.sy(y) - 2;
    ctx.strokeStyle = '#4a2e1c';
    ctx.lineWidth = 3 * s;
    ctx.beginPath();
    ctx.moveTo(sx - 9 * s, sy);
    ctx.lineTo(sx + 9 * s, sy - 4 * s);
    ctx.moveTo(sx + 9 * s, sy);
    ctx.lineTo(sx - 9 * s, sy - 4 * s);
    ctx.stroke();
    const t = this.time;
    const glow = ctx.createRadialGradient(sx, sy - 8 * s, 2, sx, sy - 8 * s, 60 * s);
    glow.addColorStop(0, lit ? 'rgba(255,170,60,.45)' : 'rgba(255,170,60,.18)');
    glow.addColorStop(1, 'rgba(255,170,60,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(sx - 60 * s, sy - 68 * s, 120 * s, 120 * s);
    const size = lit ? 1 : 0.55;
    for (let i = 0; i < 3; i++) {
      const f = Math.sin(t * 9 + i * 2) * 2 * s;
      ctx.fillStyle = ['#ff5a1f', '#ffa21f', '#ffe27a'][i];
      ctx.beginPath();
      ctx.ellipse(sx + f * 0.5, sy - (8 + i * 2) * s * size, (7 - i * 2) * s * size, (11 - i * 2.5) * s * size + f, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawFlag(x, y) {
    const { ctx, s } = this;
    const sx = this.sx(x), sy = this.sy(y);
    ctx.strokeStyle = '#ddd';
    ctx.lineWidth = 2 * s;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx, sy - 56 * s);
    ctx.stroke();
    ctx.fillStyle = '#ef6f4c';
    ctx.beginPath();
    ctx.moveTo(sx, sy - 56 * s);
    for (let i = 0; i <= 8; i++) {
      const fx = sx + i * 4 * s;
      ctx.lineTo(fx, sy - 56 * s + Math.sin(this.time * 5 + i * 0.7) * 2.5 * s);
    }
    for (let i = 8; i >= 0; i--) {
      const fx = sx + i * 4 * s;
      ctx.lineTo(fx, sy - 38 * s + Math.sin(this.time * 5 + i * 0.7) * 2.5 * s);
    }
    ctx.fill();
  }

  drawPitons(pitons) {
    const { ctx, s } = this;
    for (const p of pitons) {
      const sx = this.sx(p.x), sy = this.sy(p.y);
      if (sy < -30 || sy > this.h + 30) continue;
      ctx.strokeStyle = 'rgba(255,230,160,.35)';
      ctx.setLineDash([4 * s, 4 * s]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(sx - 56 * s, sy + 4 * s);
      ctx.quadraticCurveTo(sx, sy + 22 * s, sx + 56 * s, sy + 4 * s);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#c9ced6';
      ctx.beginPath();
      ctx.moveTo(sx - 4 * s, sy - 6 * s);
      ctx.lineTo(sx + 4 * s, sy - 6 * s);
      ctx.lineTo(sx, sy + 3 * s);
      ctx.fill();
      ctx.strokeStyle = '#f2c43d';
      ctx.lineWidth = 2 * s;
      ctx.beginPath();
      ctx.arc(sx, sy + 5 * s, 3.5 * s, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  drawRopes(me, others) {
    const { ctx, s } = this;
    const list = others.filter((o) => o.m !== 'g');
    if (me && me.alive) list.push({ x: me.x, y: me.y });
    ctx.strokeStyle = '#d9b77a';
    ctx.lineWidth = 2.2 * s;
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d > LINK_DIST) continue;
        const ax = this.sx(a.x), ay = this.sy(a.y + 12), bx = this.sx(b.x), by = this.sy(b.y + 12);
        const sag = (LINK_DIST - d) * 0.35 * s;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.quadraticCurveTo((ax + bx) / 2, (ay + by) / 2 + sag, bx, by);
        ctx.stroke();
      }
  }

  drawClimber(p, color, name, isMe) {
    const { ctx, s } = this;
    const sx = this.sx(p.x), sy = this.sy(p.y);
    if (sy < -60 || sy > this.h + 60) return;
    const m = p.m;
    const t = p.anim ?? this.time;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(s, s);
    if (m === 'g') {
      ctx.globalAlpha = 0.55;
      const bob = Math.sin(this.time * 3) * 2;
      ctx.fillStyle = '#eef3ff';
      ctx.beginPath();
      ctx.arc(0, -18 + bob, 9, Math.PI, 0);
      ctx.lineTo(9, -6 + bob);
      for (let i = 0; i < 4; i++) ctx.lineTo(9 - (i + 0.5) * 4.5, -6 + bob + (i % 2 ? 3 : -1));
      ctx.lineTo(-9, -6 + bob);
      ctx.fill();
      ctx.fillStyle = '#222';
      ctx.fillRect(-4, -20 + bob, 2, 3);
      ctx.fillRect(2, -20 + bob, 2, 3);
      ctx.fillStyle = color;
      ctx.fillRect(-7, -27 + bob, 14, 3);
      ctx.restore();
      ctx.globalAlpha = 1;
      if (name) this.label(name, sx, sy - 36 * s, 0.6);
      return;
    }
    const dark = shade(color, -0.35);
    const climbing = m === 'c';
    const step = p.moving ? Math.sin(t * 12) : 0;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#2b2b33';
    ctx.lineWidth = 3.2;
    // legs
    ctx.beginPath();
    if (m === 'f') {
      ctx.moveTo(-3, -8); ctx.lineTo(-7, -1 + Math.sin(this.time * 20) * 2);
      ctx.moveTo(3, -8); ctx.lineTo(7, -1 - Math.sin(this.time * 20) * 2);
    } else {
      ctx.moveTo(-3, -8); ctx.lineTo(-4, 0 - (climbing ? step * 2 : Math.max(0, step) * 2));
      ctx.moveTo(3, -8); ctx.lineTo(4, 0 + (climbing ? step * 2 : -Math.min(0, step) * 2));
    }
    ctx.stroke();
    // arms
    ctx.strokeStyle = color;
    ctx.beginPath();
    if (climbing) {
      ctx.moveTo(-5, -17); ctx.lineTo(-8, -26 + step * 2);
      ctx.moveTo(5, -17); ctx.lineTo(8, -26 - step * 2);
    } else if (m === 'f' || m === 't') {
      const wave = Math.sin(this.time * (m === 'f' ? 22 : 8)) * 3;
      ctx.moveTo(-5, -17); ctx.lineTo(-10, -27 + wave);
      ctx.moveTo(5, -17); ctx.lineTo(10, -27 - wave);
    } else {
      ctx.moveTo(-5, -17); ctx.lineTo(-7, -9);
      ctx.moveTo(5, -17); ctx.lineTo(7, -9);
    }
    ctx.stroke();
    // body
    ctx.fillStyle = color;
    roundRect(ctx, -6, -20, 12, 13, 4);
    ctx.fill();
    // backpack
    ctx.fillStyle = dark;
    if (climbing) {
      roundRect(ctx, -5, -20, 10, 11, 3);
      ctx.fill();
      ctx.fillStyle = shade(color, -0.15);
      ctx.fillRect(-3, -14, 6, 2);
    } else {
      const f = p.face || 1;
      roundRect(ctx, -f * 10, -20, 6, 11, 2);
      ctx.fill();
    }
    // head
    ctx.fillStyle = climbing ? '#3a2a22' : '#f1c9a5';
    ctx.beginPath();
    ctx.arc(0, -25, 5.2, 0, Math.PI * 2);
    ctx.fill();
    if (!climbing) {
      ctx.fillStyle = '#222';
      ctx.fillRect((p.face || 1) * 2 - 1, -26, 1.6, 1.8);
    }
    // beanie
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, -26, 5.4, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(0, -32, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    if (isMe) {
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.moveTo(sx - 4, sy - 44 * s);
      ctx.lineTo(sx + 4, sy - 44 * s);
      ctx.lineTo(sx, sy - 39 * s);
      ctx.fill();
    }
    if (name) this.label(name, sx, sy - 40 * s, 1, p.s);
  }

  label(text, x, y, alpha, st) {
    const { ctx } = this;
    ctx.globalAlpha = alpha;
    ctx.font = '600 12px system-ui';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    const w = ctx.measureText(text).width + 10;
    roundRect(ctx, x - w / 2, y - 13, w, 17, 6);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(text, x, y);
    if (st != null) {
      ctx.fillStyle = 'rgba(0,0,0,.5)';
      ctx.fillRect(x - w / 2 + 3, y + 5, w - 6, 3);
      ctx.fillStyle = st < 0.25 ? '#ff5a4c' : '#ffd84c';
      ctx.fillRect(x - w / 2 + 3, y + 5, (w - 6) * Math.max(0, Math.min(1, st)), 3);
    }
    ctx.globalAlpha = 1;
  }

  drawRocks(rocks) {
    const { ctx, s } = this;
    for (const r of rocks) {
      const sx = this.sx(r.x), sy = this.sy(r.y);
      if (sy > this.h + 30) continue;
      if (sy < 0) {
        if (sy > -900) {
          // Warning at the top of the screen.
          const a = 0.5 + 0.5 * Math.sin(this.time * 18);
          ctx.fillStyle = `rgba(255,80,60,${0.4 + a * 0.5})`;
          ctx.font = `900 ${20}px system-ui`;
          ctx.textAlign = 'center';
          ctx.fillText('▼', sx, 70 + this.safeTop);
        }
        continue;
      }
      ctx.fillStyle = 'rgba(80,60,60,.35)';
      ctx.fillRect(sx - 3 * s, sy - 40 * s, 6 * s, 36 * s);
      ctx.fillStyle = '#3a2f2c';
      ctx.beginPath();
      ctx.arc(sx, sy, 9 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#5e4c46';
      ctx.beginPath();
      ctx.arc(sx - 2 * s, sy - 2 * s, 4 * s, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawFog(fogY) {
    const { ctx, w, h } = this;
    const sy = this.sy(fogY);
    if (sy > h + 80) return;
    const edge = 70 * this.s;
    const g = ctx.createLinearGradient(0, sy - edge, 0, sy + edge * 0.6);
    g.addColorStop(0, 'rgba(120,96,160,0)');
    g.addColorStop(0.6, 'rgba(110,88,150,.75)');
    g.addColorStop(1, 'rgba(70,52,100,.95)');
    ctx.fillStyle = g;
    ctx.fillRect(0, sy - edge, w, h - sy + edge + 10);
    ctx.fillStyle = 'rgba(70,52,100,.95)';
    if (sy + edge * 0.6 < h) ctx.fillRect(0, sy + edge * 0.6, w, h);
    // drifting wisps
    ctx.fillStyle = 'rgba(200,180,235,.22)';
    for (let i = 0; i < 6; i++) {
      const x = ((i * 137 + this.time * (14 + i * 5)) % (w + 200)) - 100;
      const y = sy - edge * 0.25 + Math.sin(this.time + i) * 10 + (i % 3) * 18;
      ctx.beginPath();
      ctx.ellipse(x, y, 90, 14, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawParticles(dt, wind) {
    const { ctx, w, h } = this;
    const z = zoneAt(this.camY);
    if (z === 0) return;
    const dy = (this.camY - (this.lastCam ?? this.camY)) * this.s;
    this.lastCam = this.camY;
    for (const p of this.parts) {
      p.y += ((z === 1 ? 40 : -25) * (0.5 + p.s) * dt + dy) / h;
      p.x += ((wind * 260 + Math.sin(this.time + p.s * 9) * 10) * dt) / w;
      p.x = ((p.x % 1) + 1) % 1;
      p.y = ((p.y % 1) + 1) % 1;
      if (z === 1) {
        ctx.fillStyle = 'rgba(255,255,255,.8)';
        ctx.fillRect(p.x * w, p.y * h, 2 + p.s * 2, 2 + p.s * 2);
      } else {
        ctx.fillStyle = `rgba(255,${120 + p.s * 80},60,${0.5 + p.s * 0.4})`;
        ctx.fillRect(p.x * w, p.y * h, 2, 2);
      }
      if (Math.abs(wind) > 0.3 && p.s > 0.6) {
        ctx.strokeStyle = 'rgba(255,255,255,.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(p.x * w, p.y * h);
        ctx.lineTo(p.x * w - wind * 60, p.y * h);
        ctx.stroke();
      }
    }
  }

  drawHud(dt, me, others, game) {
    const { ctx, w, h } = this;
    const top = this.safeTop + 10;
    const pad = 14;

    // Altitude and zone
    const y = me ? me.y : 0;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fff';
    ctx.shadowColor = 'rgba(0,0,0,.5)';
    ctx.shadowBlur = 6;
    ctx.font = '800 26px system-ui';
    ctx.fillText(`${Math.floor(y / METERS)} м`, pad, top + 24);
    ctx.font = '600 12px system-ui';
    ctx.fillStyle = 'rgba(255,255,255,.8)';
    ctx.fillText(`${ZONES[zoneAt(y)].name} · цель ${TOP / METERS} м`, pad, top + 42);
    ctx.textAlign = 'right';
    ctx.font = '700 18px system-ui';
    ctx.fillStyle = '#fff';
    ctx.fillText(formatTime(game.time), w - pad - 34, top + 22);
    ctx.shadowBlur = 0;

    // Stamina bar
    if (me && me.alive) {
      const bw = Math.min(w - pad * 2 - 30, 340), bh = 14;
      const bx = pad, by = top + 52;
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      roundRect(ctx, bx - 2, by - 2, bw + 4, bh + 4, 9);
      ctx.fill();
      const inj = (100 - me.max) / 100;
      if (inj > 0) {
        ctx.fillStyle = '#7a2a35';
        roundRect(ctx, bx + bw * (1 - inj), by, bw * inj, bh, 7);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,.3)';
        ctx.lineWidth = 2;
        for (let x = bx + bw * (1 - inj) + 4; x < bx + bw; x += 7) {
          ctx.beginPath();
          ctx.moveTo(x, by + bh);
          ctx.lineTo(x + 5, by);
          ctx.stroke();
        }
      }
      const k = me.st / 100;
      const low = me.st / Math.max(1, me.max) < 0.25;
      ctx.fillStyle = low && Math.sin(this.time * 16) > 0 ? '#ff5a4c' : k > 0.5 ? '#9be15d' : k > 0.25 ? '#f2c43d' : '#ff7a4c';
      if (k > 0) {
        roundRect(ctx, bx, by, Math.max(bh, bw * k), bh, 7);
        ctx.fill();
      }
      ctx.font = '700 11px system-ui';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#fff';
      const tags = [];
      if (me.linked) tags.push('🤝 в связке: силы −40%');
      if (inj > 0.05) tags.push(`травма −${Math.round(inj * 100)}`);
      if (game.wind && Math.abs(game.wind) > 0.3) tags.push('💨 ветер!');
      ctx.fillText(tags.join('  ·  '), bx + 2, by + bh + 16);
    }

    // Fog warning
    if (me && me.alive && me.mode !== 'summit' && game.time > 8) {
      const gap = (me.y - game.fogY) / METERS;
      if (gap < 30) {
        const a = 0.6 + 0.4 * Math.sin(this.time * 10);
        ctx.textAlign = 'center';
        ctx.font = '800 16px system-ui';
        ctx.fillStyle = `rgba(255,120,140,${a})`;
        ctx.fillText(gap < 0 ? 'ТЫ ВО МГЛЕ! ВВЕРХ!' : `Мгла в ${Math.max(0, Math.round(gap))} м`, w / 2, h * 0.86);
      }
    }

    // Altitude track on the right
    const tx = w - 12, ty0 = h * 0.82, ty1 = top + 40;
    const ty = (yy) => ty0 + (ty1 - ty0) * Math.max(0, Math.min(1, yy / TOP));
    ctx.strokeStyle = 'rgba(255,255,255,.35)';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(tx, ty0);
    ctx.lineTo(tx, ty1);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(150,110,200,.9)';
    ctx.beginPath();
    ctx.moveTo(tx, ty0);
    ctx.lineTo(tx, ty(Math.max(0, game.fogY)));
    ctx.stroke();
    ctx.fillStyle = '#ffa21f';
    for (const c of CAMPS) ctx.fillRect(tx - 6, ty(c) - 1, 12, 2);
    ctx.fillStyle = '#fff';
    ctx.fillRect(tx - 6, ty(TOP) - 1, 12, 2);
    for (const o of others) {
      ctx.fillStyle = o.m === 'g' ? 'rgba(255,255,255,.5)' : colorFor(o.id);
      ctx.beginPath();
      ctx.arc(tx, ty(o.y), 4, 0, Math.PI * 2);
      ctx.fill();
    }
    if (me) {
      ctx.fillStyle = game.myColor;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tx, ty(me.y), 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Off-screen teammates
    for (const o of others) {
      const sy = this.sy(o.y);
      if (sy > 30 && sy < h - 30) continue;
      const above = sy <= 30;
      const sx = Math.max(30, Math.min(w - 40, this.sx(o.x)));
      const ay = above ? top + 92 : h - 150;
      ctx.fillStyle = colorFor(o.id);
      ctx.globalAlpha = o.m === 'g' ? 0.5 : 0.9;
      ctx.beginPath();
      ctx.moveTo(sx, ay + (above ? -8 : 8));
      ctx.lineTo(sx - 7, ay + (above ? 2 : -2));
      ctx.lineTo(sx + 7, ay + (above ? 2 : -2));
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.font = '600 11px system-ui';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fff';
      const dm = Math.round(Math.abs(o.y - (me?.y ?? 0)) / METERS);
      ctx.fillText(`${o.name} ${dm} м`, sx, ay + (above ? 16 : -10));
    }

    // Toasts
    let i = 0;
    for (const t of this.toasts) {
      t.t += dt;
      const a = t.t < 0.2 ? t.t / 0.2 : t.t > 2.2 ? Math.max(0, 1 - (t.t - 2.2) / 0.5) : 1;
      ctx.globalAlpha = a;
      ctx.font = '800 17px system-ui';
      ctx.textAlign = 'center';
      const yy = h * 0.3 + i * 28 - (1 - a) * 10;
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(0,0,0,.55)';
      ctx.strokeText(t.text, w / 2, yy);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, w / 2, yy);
      i++;
    }
    ctx.globalAlpha = 1;
    this.toasts = this.toasts.filter((t) => t.t < 2.7);
  }
}

export function formatTime(t) {
  t = Math.max(0, t);
  const m = Math.floor(t / 60), s = Math.floor(t % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function lerpColor(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
}
function shade(hex, k) {
  const c = hexToRgb(hex).map((v) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k));
  return `rgb(${c.join(',')})`;
}
