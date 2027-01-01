// Multi-touch state machine on PointerEvents. DOM-free core: call down/move/up/update
// with times in milliseconds; actions come back through the handlers.
const HOLD_MS = 60, TAP_MS = 300, MOVE_PX = 20, SWIPE_PX = 35, SWIPE_MS = 250, TAP_GAP_PX = 40;
const PAIR_MS = 160;       // two fingers landing this close together make a two-finger gesture
const PUSH_WAIT_MS = 90;   // a one-finger swipe up waits this long for a second finger

export class Gestures {
  constructor({ isAir, jump, push, brake, trick, width }) {
    Object.assign(this, { isAir, jump, push, brake, trick, width });
    this.pointers = new Map();
    this.lastTap = null; this.lastTwoTap = null; this.suppressUntil = 0;
    this.braking = false; this.two = null; this.log = ''; this.pushAt = null;
  }
  reset() { this.pointers.clear(); this.pushAt = null; this.two = null; this.lastTap = this.lastTwoTap = null; this.endBrake(); }
  side(x) { return x < this.width() / 2 ? -1 : 1; }

  down(id, x, y, t) {
    const air = this.isAir();
    const p = { id, x, y, x0: x, y0: y, t0: t, hist: [[x, y, t]], state: 'pending', moved: 0, dir: null };
    this.pointers.set(id, p);
    if (this.pointers.size === 2) this.two = { t, x: [...this.pointers.values()].reduce((a, q) => a + q.x0, 0) / 2, ok: true };
    const last = this.lastTap;
    // Double-tap only does anything while already airborne (a second ollie pop).
    if (air && this.pointers.size === 1 && last && t - last.t < TAP_MS && Math.hypot(x - last.x, y - last.y) < TAP_GAP_PX) {
      this.lastTap = null; p.state = 'consumed'; this.log = 'double-tap';
      this.trick('pop', this.side(x));
    }
  }

  move(id, x, y, t) {
    const p = this.pointers.get(id);
    if (!p) return;
    p.x = x; p.y = y;
    p.moved = Math.max(p.moved, Math.hypot(x - p.x0, y - p.y0));
    p.hist.push([x, y, t]);
    while (p.hist.length > 2 && t - p.hist[0][2] > SWIPE_MS) p.hist.shift();
    if (p.moved > MOVE_PX && this.two) this.two.ok = false;
    const [ox, oy, ot] = p.hist[0];
    const dx = x - ox, dy = y - oy;
    if (p.state === 'swipe' || p.state === 'consumed' || Math.hypot(dx, dy) <= SWIPE_PX || t - ot > SWIPE_MS + 20) return;
    p.state = 'swipe';
    p.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
    this.swipe(p);
  }

  swipe(p) {
    this.log = 'swipe ' + p.dir;
    if (this.isAir()) {
      if (p.dir === 'up') this.trick('grab', this.side(p.x0));
      else if (p.dir === 'down') this.trick('flip', this.side(p.x0));
      else this.trick('spin', p.dir === 'left' ? -1 : 1);
      return;
    }
    const others = [...this.pointers.values()].filter((q) => q !== p);
    const pair = others.filter((q) => Math.abs(q.t0 - p.t0) < PAIR_MS);
    if (p.dir === 'down') {
      if (others.some((q) => q.dir === 'down')) { this.braking = true; this.log = 'brake'; this.brake(true); }
    } else if (p.dir === 'up') {
      if (pair.some((q) => q.dir === 'up')) {            // both fingers went up: ollie
        this.pushAt = null; this.suppressUntil = p.hist.at(-1)[2] + 250; this.log = '2-finger jump';
        for (const q of [p, ...pair]) q.state = 'consumed';
        this.jump();
      } else if (!others.some((q) => q.dir === 'up' && q.state === 'consumed')) this.pushAt = p.hist.at(-1)[2] + PUSH_WAIT_MS;
    }
  }

  up(id, x, y, t) {
    const p = this.pointers.get(id);
    if (!p) return;
    this.pointers.delete(id);
    const tap = p.state !== 'swipe' && p.state !== 'consumed' && t - p.t0 < TAP_MS && p.moved < MOVE_PX;
    if (this.two) {
      if (!tap && p.state !== 'consumed') this.two.ok = false;
      if (this.pointers.size === 0) {
        if (this.two.ok && t - this.two.t < TAP_MS) this.twoTap(this.two.x, t);
        this.two = null;
      }
    } else if (tap) this.lastTap = { x: p.x0, y: p.y0, t };
    if (this.braking && this.pointers.size === 0) this.endBrake();
  }

  cancel(id) { this.pointers.delete(id); if (!this.pointers.size) { this.two = null; this.endBrake(); } }
  endBrake() { if (this.braking) { this.braking = false; this.brake(false); } }

  twoTap(x, t) {
    const side = this.side(x);
    const last = this.lastTwoTap;
    if (this.isAir() && last && last.side === side && t - last.t < 450) {
      this.lastTwoTap = null; this.log = '2-finger double-tap'; this.trick('tweak', side);
    } else this.lastTwoTap = { side, t };
  }

  // Returns the steering direction (-1, 0, 1) for this frame.
  update(t) {
    if (this.pushAt !== null && t >= this.pushAt) { this.pushAt = null; this.log = 'push'; if (!this.isAir()) this.push(); }
    let steer = 0;
    const all = [...this.pointers.values()];
    const paired = all.length > 1 && Math.abs(all[0].t0 - all[1].t0) < PAIR_MS;
    for (const p of all) {
      if (p.state === 'pending' && t - p.t0 > HOLD_MS && p.moved < SWIPE_PX) p.state = 'hold';
      if (p.state === 'hold' && t >= this.suppressUntil && !this.isAir() && !this.braking && !paired) steer = this.side(p.x);
    }
    return steer;
  }
  describe() { return [...this.pointers.values()].map((p) => `#${p.id}:${p.state}${p.dir ? ':' + p.dir : ''}`).join(' ') || '-'; }
}
