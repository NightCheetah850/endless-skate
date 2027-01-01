// Rider simulation: speed, lateral motion, jumps, tricks, collisions, scoring.
// Pure JS (no three.js / DOM) so the rules can be unit-tested.
import { DEG } from './track.js';

export const JUMP_T = 1.2;           // game-seconds for u = 0..1 (u<0.18 is the crouch)
export const TAKEOFF = 0.18;
export const PUSH_T = 0.45;
const VMAX = 21, VMIN = 3, RIDER_HALF = 0.2;
const TRICK_TIME = { flip: 0.42, spin: 0.5, grab: 0.4, tweak: 0.25, pop: 0.32 };
const POINTS = { flip: 300, spin: 350, grab: 200, tweak: 150, pop: 150 };

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export class Sim {
  constructor(track, emit = () => {}, opts = {}) {
    this.track = track; this.emit = emit; this.opts = { slowmo: true, ...opts };
    this.reset();
  }
  reset() {
    Object.assign(this, {
      s: 2, x: 0, vx: 0, speed: 6, dist: 0, time: 0, timeScale: 1,
      state: 'ride', u: 0, height: 0, apex: 0.85, tricks: {}, grabCount: 0,
      push: -1, pushQueued: false, braking: false, slideDir: 1, cooldown: 0, shake: 0,
      combo: 0, bestCombo: 0, score: 0, bailT: 0, message: null, kickerDone: -1,
    });
  }
  get air() { return this.state === 'air'; }
  get airborne() { return this.air && this.u >= TAKEOFF; }
  get limit() { return this.track.sample(this.s).half - RIDER_HALF; }

  jump(fromKicker = false) {
    if (this.state !== 'ride') return false;
    this.state = 'air';
    this.u = fromKicker ? TAKEOFF : 0;
    this.apex = fromKicker ? 0.6 : 0.85;
    this.tricks = {}; this.push = -1; this.pushQueued = false; this.braking = false;
    this.emit('jump', { kicker: fromKicker });
    return true;
  }
  startPush() {
    if (this.state !== 'ride' || this.braking) return;
    if (this.push >= 0) { this.pushQueued = true; return; }
    this.push = 0; this.emit('push');
  }
  setBrake(on) {
    on = on && this.state === 'ride';
    if (on && !this.braking) { this.push = -1; this.pushQueued = false; this.slideDir = this.vx < -0.2 ? -1 : 1; this.emit('brake'); }
    this.braking = on;
  }
  // kind: 'flip' | 'spin' | 'grab' | 'tweak'; dir: -1 | 1
  trick(kind, dir = 1) {
    if (!this.air || this.u > 0.97 || this.tricks[kind]) return false;
    const names = {
      flip: dir < 0 ? 'Kickflip' : 'Heelflip',
      spin: dir < 0 ? '360 Shove-it' : 'Body Varial 360',
      grab: this.grabCount++ % 2 ? 'Melon' : 'Indy',
      tweak: dir < 0 ? 'Late Tweak L' : 'Late Tweak R',
      pop: 'Ollie',
    };
    this.tricks[kind] = { t: 0, p: 0, dir, name: names[kind] };
    this.emit('trickStart', { name: names[kind] });
    return true;
  }

  bail(reason) {
    if (this.state === 'bail') return;
    this.state = 'bail'; this.bailT = 0; this.combo = 0; this.braking = false;
    this.push = -1; this.shake = 1; this.message = reason;
    this.emit('bail', { reason, dist: this.dist });
  }

  land() {
    const list = Object.entries(this.tricks);
    // A rotation that is less than 92% done at touchdown is a misaligned landing.
    if (list.some(([k, t]) => k !== 'pop' && t.p < 0.92)) { this.bail('Landed mid-trick'); return; }
    this.state = 'ride'; this.u = 0; this.height = 0;
    this.emit('land');
    if (list.length) {
      this.combo += 1; this.bestCombo = Math.max(this.bestCombo, this.combo);
      const pts = list.reduce((a, [k]) => a + POINTS[k], 0) * this.combo;
      this.score += pts;
      this.speed = Math.min(VMAX, this.speed + clamp(1 + list.length * 0.5 + this.combo * 0.25, 1.5, 3));
      this.message = `${list.map(([, t]) => t.name).join(' + ')}  +${pts}`;
      this.emit('trickLand', { tricks: list.map(([, t]) => t.name), combo: this.combo, points: pts });
    } else this.combo = 0;
    this.tricks = {};
  }

  // dtReal: wall-clock seconds. steer: -1 | 0 | 1.
  step(dtReal, steer = 0) {
    const slow = this.opts.slowmo && this.air && this.u >= 0.35 && this.u < 0.8;
    const target = slow ? 0.68 : 1;
    const ramp = (0.32 / 0.05) * dtReal;
    this.timeScale += clamp(target - this.timeScale, -ramp, ramp);
    const dt = dtReal * this.timeScale;
    this.time += dt;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.shake = Math.max(0, this.shake - dt * 2.5);

    if (this.state === 'bail') {
      this.bailT += dtReal;
      this.speed *= Math.exp(-3.5 * dt);
      this.s += this.speed * dt * 0.5;
      return;
    }

    const p = this.track.sample(this.s);
    // speed: gravity along slope minus rolling + air drag
    let a = 9.81 * Math.sin(p.slope) * 0.55 - 0.12 - 0.0042 * this.speed * this.speed;
    if (this.braking) a -= 8;
    if (this.push >= 0) {
      const prev = this.push / PUSH_T;
      this.push += dt;
      const now = this.push / PUSH_T;
      const part = smooth(0.35, 0.8, now) - smooth(0.35, 0.8, prev);
      this.speed += 2.5 * part * (1 - 0.28 * this.speed / VMAX);
      if (this.push >= PUSH_T) {
        this.push = -1;
        if (this.pushQueued) { this.pushQueued = false; this.startPush(); }
      }
    }
    this.speed = clamp(this.speed + a * dt, this.braking ? 1.5 : VMIN, VMAX);
    const prevS = this.s;
    this.s += this.speed * dt;
    this.dist = this.s - 2;

    // lateral: ground steering only; a mild outward drift in bends
    if (this.state === 'ride') {
      if (steer && this.cooldown === 0) this.vx += (steer * 2.3 - this.vx) * Math.min(1, dt * 7);
      else this.vx *= Math.exp(-(this.cooldown > 0 ? 1 : 4.5) * dt);
      this.vx -= p.k * this.speed * this.speed * 0.025 * dt;
    }
    this.x += this.vx * dt;

    const lim = this.limit;
    if (Math.abs(this.x) > lim) {
      const side = Math.sign(this.x);
      this.x = side * lim;
      if (this.cooldown === 0 && Math.abs(this.vx) > 0.15) {
        this.vx = -side * Math.max(1.1, Math.abs(this.vx) * 0.7);
        this.speed = Math.max(VMIN, this.speed * 0.4);
        this.cooldown = 0.3; this.shake = 1; this.combo = 0;
        this.emit('scrape', { side });
      } else this.vx = -side * 0.4;
    }

    if (this.air) {
      for (const [, t] of Object.entries(this.tricks)) t.t += dt;
      for (const [kind, t] of Object.entries(this.tricks)) t.p = Math.min(1, t.t / TRICK_TIME[kind]);
      this.u += dt / JUMP_T;
      const w = clamp((this.u - TAKEOFF) / (1 - TAKEOFF), 0, 1);
      this.height = 4 * this.apex * w * (1 - w);
      // the mid-air ollie adds a short hop that has faded out by touchdown
      if (this.tricks.pop) this.height += 0.26 * Math.sin(Math.PI * this.tricks.pop.p) * (1 - smooth(0.85, 1, this.u));
      if (this.u >= 1) this.land();
    }

    // kicker slabs and obstacles crossed during this step
    for (const q of this.track.kickers) {
      if (q.s > prevS && q.s <= this.s && this.state === 'ride' && this.speed > 5 &&
          Math.abs(this.x - q.off * (this.limit / 1.3)) < q.w / 2 + 0.1) this.jump(true);
    }
    for (const o of this.track.obstacles) {
      if (o.s > prevS - 0.25 && o.s <= this.s + 0.25 && this.height < o.height &&
          Math.abs(this.x - o.off) < o.rad + 0.13) this.bail('Hit an obstacle');
    }
  }

  // Camera additions (degrees / metres) driven only by game-time u and push phase.
  cameraCurve() {
    let pitch = 0, dip = 0, roll = 0, back = 0, fov = 0;
    if (this.air) {
      const u = this.u;
      pitch = -8 * smooth(0, 0.18, u) - 32 * smooth(0.18, 0.35, u) + 40 * smooth(0.8, 1, u);
      dip = -0.12 * smooth(0, 0.18, u) * (1 - smooth(0.18, 0.3, u));
      if (this.opts.slowmo) fov = 4 * smooth(0.32, 0.4, u) * (1 - smooth(0.76, 0.86, u));
    }
    if (this.push >= 0) {
      const t = this.push / PUSH_T;
      const load = Math.sin(Math.PI * clamp(t / 0.55, 0, 1));
      const lunge = Math.sin(Math.PI * clamp((t - 0.55) / 0.45, 0, 1));
      dip += -0.07 * load; roll += 4 * load; back += 0.05 * load - 0.08 * lunge;
    }
    return { pitch, dip, roll, back, fov };
  }
}
