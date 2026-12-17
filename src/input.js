// Touch joystick + buttons, and the keyboard for desktop.
import { haptic } from './telegram.js';

export class Input {
  constructor({ stick, knob, jumpBtn, pitonBtn, zone }) {
    this.x = 0;
    this.y = 0;
    this.jump = false; // true for one frame
    this.piton = false;
    this.stickId = null;
    this.keys = new Set();
    this.stick = stick;
    this.knob = knob;
    this.enabled = false;
    const R = 52;

    zone.addEventListener('pointerdown', (e) => {
      if (!this.enabled || this.stickId !== null) return;
      if (e.clientX > innerWidth * 0.6) return;
      this.stickId = e.pointerId;
      this.ox = e.clientX;
      this.oy = e.clientY;
      try {
        zone.setPointerCapture(e.pointerId);
      } catch {}
      stick.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      knob.style.transform = 'translate(0px, 0px)';
      stick.classList.add('on');
      e.preventDefault();
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickId) return;
      let dx = e.clientX - this.ox, dy = e.clientY - this.oy;
      const len = Math.hypot(dx, dy);
      if (len > R) {
        // Drag the base along so direction changes stay quick.
        const k = (len - R) / len;
        this.ox += dx * k;
        this.oy += dy * k;
        dx -= dx * k;
        dy -= dy * k;
        stick.style.transform = `translate(${this.ox}px, ${this.oy}px)`;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      const dead = 0.12;
      const mx = dx / R, my = -dy / R;
      this.tx = Math.abs(mx) < dead ? 0 : mx;
      this.ty = Math.abs(my) < dead ? 0 : my;
    });
    const end = (e) => {
      if (e.pointerId !== this.stickId) return;
      this.stickId = null;
      this.tx = this.ty = 0;
      stick.classList.remove('on');
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);

    const press = (btn, key) =>
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!this.enabled) return;
        this[key] = true;
        btn.classList.add('hit');
        setTimeout(() => btn.classList.remove('hit'), 120);
        haptic('light');
      });
    press(jumpBtn, 'jump');
    press(pitonBtn, 'piton');

    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      this.keys.add(e.code);
      if (!this.enabled) return;
      if (e.code === 'Space' && !e.repeat) this.jump = true;
      if ((e.code === 'KeyE' || e.code === 'KeyQ') && !e.repeat) this.piton = true;
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    this.tx = this.ty = 0;
  }

  /** Call once per frame before reading x / y. */
  poll() {
    const k = this.keys;
    const kx = (k.has('ArrowRight') || k.has('KeyD')) - (k.has('ArrowLeft') || k.has('KeyA'));
    const ky = (k.has('ArrowUp') || k.has('KeyW')) - (k.has('ArrowDown') || k.has('KeyS'));
    if (kx || ky) {
      const len = Math.hypot(kx, ky);
      this.x = kx / len;
      this.y = ky / len;
    } else {
      this.x = Math.max(-1, Math.min(1, this.tx || 0));
      this.y = Math.max(-1, Math.min(1, this.ty || 0));
    }
    if (!this.enabled) this.x = this.y = 0;
  }

  /** Call at the end of each frame: buttons are one-shot. */
  consume() {
    this.jump = false;
    this.piton = false;
  }

  reset() {
    this.stickId = null;
    this.tx = this.ty = 0;
    this.jump = this.piton = false;
    this.stick.classList.remove('on');
  }
}
