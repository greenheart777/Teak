// The local player's climber: movement, stamina, falls, catches.
import { W, TOP, ZONES, EDGE, zoneAt } from './world.js';

export const GRIP = 12; // hands are this far above the feet
export const LINK_DIST = 84; // closer than this, teammates are roped together
const CLIMB_X = 74, CLIMB_UP = 70, CLIMB_DOWN = 90, WALK = 95;
const GRAVITY = 950, REGRAB_SPEED = 270, GHOST_SPEED = 180;
const HARD_LANDING = 470;
const SETTLE = 14; // let go of the stick this close above a ledge and you stand on it

export class Climber {
  constructor(world, x = W / 2) {
    this.world = world;
    this.x = x;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.mode = 'stand'; // stand | climb | fall | ghost | summit
    this.st = 100; // stamina
    this.max = 100; // max stamina; injuries lower it
    this.grabLock = 0;
    this.face = 1;
    this.linked = false;
    this.eaten = new Set();
    this.campsSeen = new Set();
    this.anim = 0;
  }

  get alive() {
    return this.mode !== 'ghost';
  }

  /**
   * ctx: { input, fogY, buddies: [{id, x, y, m}], pitons: [{x, y}], wind, events }
   * events is an array; we push things like { type: 'land', hurt } for the game to react to.
   */
  update(dt, ctx) {
    const { input, events } = ctx;
    const w = this.world;
    const prevY = this.y;
    this.anim += dt;
    this.grabLock = Math.max(0, this.grabLock - dt);
    if (Math.abs(input.x) > 0.2) this.face = Math.sign(input.x);

    this.linked = this.alive && ctx.buddies.some((b) => b.m !== 'g' && Math.hypot(b.x - this.x, b.y - this.y) < LINK_DIST);
    const zone = ZONES[zoneAt(this.y)];

    switch (this.mode) {
      case 'ghost': {
        this.x = clamp(this.x + input.x * GHOST_SPEED * dt, 10, W - 10);
        this.y = clamp(this.y + input.y * GHOST_SPEED * dt, 0, TOP + 120);
        return;
      }
      case 'summit': {
        this.x = clamp(this.x + input.x * WALK * dt, 10, W - 10);
        this.st = Math.min(this.max, this.st + 30 * dt);
        return;
      }
      case 'stand': {
        const ledge = w.ledgeAt(this.x, this.y, 3);
        if (!ledge) { this.startFall(0); break; }
        this.y = ledge.y;
        this.vx = input.x * WALK + ctx.wind * 40;
        this.x = clamp(this.x + this.vx * dt, 8, W - 8);
        this.st = Math.min(this.max, this.st + 30 * dt);
        this.eat(events);

        if (ledge.kind === 'summit') { this.mode = 'summit'; events.push({ type: 'summit' }); return; }
        if (ledge.kind === 'camp' && !this.campsSeen.has(ledge.i)) {
          this.campsSeen.add(ledge.i);
          this.max = 100;
          this.st = 100;
          events.push({ type: 'camp', i: ledge.i });
        }

        if (input.jump) {
          const cost = 6;
          if (this.st >= cost) {
            this.st -= cost;
            this.vy = 340;
            this.vx = input.x * 160;
            this.mode = 'fall';
            this.grabLock = 0.22;
            events.push({ type: 'jump' });
          }
        } else if (input.y > 0.55 && this.st >= 8 && w.isRock(this.x, this.y + GRIP + 2)) {
          this.mode = 'climb';
          this.y += 1;
        } else if (input.y < -0.6 && ledge.kind !== 'base') {
          this.y = ledge.y - 1;
          if (w.isRock(this.x, this.y + GRIP) && this.st > 0) this.mode = 'climb';
          else this.startFall(0);
        } else if (this.x < ledge.x0 - EDGE || this.x > ledge.x1 + EDGE) {
          // Walked off the edge.
          if (w.isRock(this.x, this.y + GRIP) && this.st > 0) this.mode = 'climb';
          else this.startFall(0);
        }
        break;
      }
      case 'climb': {
        if (!w.isRock(this.x, this.y + GRIP) && !w.ledgeAt(this.x, this.y, 2)) { this.startFall(0); break; }
        const moving = Math.hypot(input.x, input.y) > 0.15;
        let drain = (moving ? 11 : 4) * zone.drain * (this.linked ? 0.6 : 1);
        if (Math.abs(ctx.wind) > 0.3) drain += 7 * Math.abs(ctx.wind);
        this.st -= drain * dt;

        const vx = input.x * CLIMB_X;
        const vy = input.y > 0 ? input.y * CLIMB_UP : input.y * CLIMB_DOWN;
        let nx = clamp(this.x + vx * dt, 8, W - 8);
        if (!w.isRock(nx, this.y + GRIP)) nx = this.x;
        let ny = this.y + vy * dt;

        // Mantle onto a ledge from below, or step onto one from above.
        const ledge = this.crossLedge(nx, prevY, ny, vy > 0);
        if (ledge) {
          this.x = nx;
          this.y = ledge.y;
          this.mode = 'stand';
          this.vx = this.vy = 0;
          break;
        }
        if (!w.isRock(nx, ny + GRIP)) ny = this.y;
        this.x = nx;
        this.y = Math.max(0, ny);
        if (this.y <= 0) { this.y = 0; this.mode = 'stand'; break; }

        // Feet just above a ledge and not pushing up: stand on it instead of hanging on the wall.
        if (input.y <= 0.3 && !input.jump) {
          const under = w.ledges.find(
            (l) => this.y >= l.y && this.y - l.y < SETTLE && this.x >= l.x0 - EDGE && this.x <= l.x1 + EDGE,
          );
          if (under) {
            this.y = under.y;
            this.mode = 'stand';
            this.vx = this.vy = 0;
            break;
          }
        }

        if (input.jump) this.leap(input, events);
        else if (this.st <= 0) { this.st = 0; this.startFall(0); events.push({ type: 'slip' }); }
        break;
      }
      case 'fall': {
        this.vy -= GRAVITY * dt;
        this.vx += ctx.wind * 260 * dt;
        this.vx *= 1 - Math.min(1, 1.2 * dt);
        this.x += this.vx * dt;
        if (this.x < 8 || this.x > W - 8) { this.x = clamp(this.x, 8, W - 8); this.vx *= -0.3; }
        this.y += this.vy * dt;

        if (this.vy <= 0) {
          const ledge = w.ledges.find((l) => prevY >= l.y && this.y < l.y && this.x >= l.x0 - EDGE && this.x <= l.x1 + EDGE);
          if (ledge) { this.land(ledge, events); break; }
          if (this.y < 0) { this.land(w.ledges[0], events); break; }

          if (this.vy < -120) {
            const piton = ctx.pitons.find((p) => prevY >= p.y && this.y < p.y && Math.abs(p.x - this.x) < 56);
            if (piton) {
              this.snap(piton.x, piton.y);
              this.st = Math.max(this.st, 25);
              events.push({ type: 'rope' });
              break;
            }
          }
        }
        if (this.grabLock <= 0 && this.vy < -60) {
          const buddy = ctx.buddies.find(
            (b) => (b.m === 'c' || b.m === 's') && Math.hypot(b.x - this.x, b.y - this.y) < 32,
          );
          if (buddy) {
            this.snap(buddy.x, buddy.y);
            this.st = Math.max(this.st, 20);
            events.push({ type: 'caught', by: buddy.id });
            break;
          }
        }
        if (this.grabLock <= 0 && this.st > 0 && this.vy > -REGRAB_SPEED && w.isRock(this.x, this.y + GRIP)) {
          this.mode = 'climb';
          this.vx = this.vy = 0;
        }
        break;
      }
    }

    // The fog: stay in it and you are gone.
    if (this.alive && this.mode !== 'summit' && this.y + 10 < ctx.fogY) {
      this.st -= 24 * dt;
      this.max = Math.max(20, this.max - 2 * dt);
      if (this.st <= 0) {
        this.st = 0;
        this.mode = 'ghost';
        this.vx = this.vy = 0;
        events.push({ type: 'ghost' });
      }
    }
    this.st = clamp(this.st, 0, this.max);
  }

  crossLedge(x, prevY, ny, up) {
    const ls = this.world.ledges;
    if (up) {
      // Hands at or above the edge, feet below it: pull yourself up (also when you came from the side).
      return ls.find((l) => ny + GRIP >= l.y && ny < l.y && x >= l.x0 - EDGE && x <= l.x1 + EDGE);
    }
    return ls.find((l) => prevY >= l.y && ny < l.y && x >= l.x0 - EDGE && x <= l.x1 + EDGE);
  }

  leap(input, events) {
    const cost = 18;
    if (this.st < 4) return;
    const power = this.st >= cost ? 1 : 0.6;
    this.st = Math.max(0, this.st - cost);
    let dx = input.x, dy = input.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.3) { dx = 0; dy = 1; } else { dx /= len; dy /= len; }
    this.vx = dx * 240 * power;
    this.vy = (dy >= 0 ? 170 + dy * 200 : dy * 120) * power;
    this.mode = 'fall';
    this.grabLock = 0.26;
    events.push({ type: 'jump' });
  }

  land(ledge, events) {
    const impact = -this.vy;
    this.y = ledge.y;
    this.vx = this.vy = 0;
    this.mode = 'stand';
    if (impact > HARD_LANDING) {
      const hurt = Math.min(22, Math.round((impact - HARD_LANDING) * 0.06));
      this.max = Math.max(25, this.max - hurt);
      this.st = Math.min(this.st, this.max);
      events.push({ type: 'land', hurt });
    } else {
      events.push({ type: 'land', hurt: 0 });
    }
  }

  snap(x, y) {
    this.x = x;
    this.y = y;
    this.vx = this.vy = 0;
    this.mode = this.world.ledgeAt(x, y, 2) ? 'stand' : 'climb';
  }

  startFall(vy) {
    this.mode = 'fall';
    this.vy = vy;
  }

  knock(dir) {
    if (!this.alive || this.mode === 'summit') return;
    this.st = Math.max(0, this.st - 15);
    this.mode = 'fall';
    this.vy = -80;
    this.vx = dir * 140;
    this.grabLock = 0.35;
  }

  eat(events) {
    for (const it of this.world.items) {
      if (this.eaten.has(it.id) || Math.abs(it.y - this.y) > 2 || Math.abs(it.x - this.x) > 16) continue;
      this.eaten.add(it.id);
      this.max = Math.min(100, this.max + 10);
      this.st = Math.min(this.max, this.st + 45);
      events.push({ type: 'berry' });
    }
  }

  revive(y) {
    this.mode = 'stand';
    this.y = y;
    this.x = W / 2 + (Math.random() - 0.5) * 120;
    this.vx = this.vy = 0;
    this.max = 70;
    this.st = 70;
  }
}

/** One-letter mode codes sent over the network. */
export const CODE = { stand: 's', climb: 'c', fall: 'f', ghost: 'g', summit: 't' };

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
