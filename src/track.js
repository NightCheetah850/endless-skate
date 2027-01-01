// Deterministic endless downhill spline. No three.js here so it can be unit-tested.
export const DS = 0.5;               // sample spacing, metres
export const CHUNK = 30;             // chunk length, metres
export const DEG = Math.PI / 180;

export function rng(seed) {          // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Track {
  constructor(seed = 1) {
    this.seed = seed;
    this.r = rng(seed);
    this.base = 0;                   // index of nodes[0]
    this.nodes = [{ x: 0, y: 0, z: 0, h: 0, k: 0, slope: 12 * DEG, half: 1.5 }];
    this.segLeft = 30; this.tk = 0; this.ts = 12 * DEG; this.tw = 1.5;
    this.rooms = []; this.kickers = []; this.obstacles = [];
    this.nextRoom = 110; this.nextKicker = 55; this.nextObstacle = 70;
  }
  get end() { return (this.base + this.nodes.length - 1) * DS; }

  extend(toS) {
    const r = this.r;
    while (this.end < toS) {
      const p = this.nodes[this.nodes.length - 1];
      const s = this.end + DS;
      if ((this.segLeft -= DS) <= 0) {
        this.segLeft = 10 + r() * 22;
        const roll = r();
        let k = 0;
        if (roll > 0.3) k = (r() < 0.5 ? -1 : 1) / (10 + r() * 22);   // radius 10..32 m
        if (roll > 0.88) k = Math.sign(k || 1) / 9.5;                  // hairpin-ish
        if (Math.abs(p.h) > 1.0) k = -Math.sign(p.h) * Math.abs(k || 1 / 14); // keep heading downhill
        this.tk = k;
        this.ts = (8 + r() * 12) * DEG;
        this.tw = 1.1 + r() * 0.65;
      }
      let k = p.k + (this.tk - p.k) * 0.09;
      let h = p.h + k * DS;
      if (Math.abs(h) > 1.6) { h = Math.sign(h) * 1.6; k = 0; this.tk = 0; }
      const slope = p.slope + (this.ts - p.slope) * 0.04;
      const half = p.half + (this.tw - p.half) * 0.04;
      const flat = Math.cos(slope) * DS;
      this.nodes.push({
        x: p.x + Math.sin(h) * flat, y: p.y - Math.sin(slope) * DS,
        z: p.z - Math.cos(h) * flat, h, k, slope, half,
      });
      this.features(s);
    }
  }

  features(s) {                      // rooms, kicker slabs and obstacles never overlap
    const r = this.r;
    const clear = (a) => !this.rooms.some((m) => a > m.s0 - 10 && a < m.s1 + 10);
    if (s >= this.nextRoom) {
      this.rooms.push({ s0: s + 12, s1: s + 12 + 11, side: r() < 0.5 ? -1 : 1 });
      this.nextRoom = s + 140 + r() * 140;
    }
    if (s >= this.nextKicker) {
      if (clear(s)) this.kickers.push({ s, off: (r() - 0.5) * 1.2, w: 0.9 });
      this.nextKicker = s + 60 + r() * 90;
    }
    if (s >= this.nextObstacle) {
      const side = r() < 0.5 ? -1 : 1;
      if (clear(s) && !this.kickers.some((q) => Math.abs(q.s - s) < 8))
        this.obstacles.push({ s, off: side * (0.45 + r() * 0.3), type: r() < 0.5 ? 'crate' : 'bin', rad: 0.2, height: 0.5 });
      this.nextObstacle = s + 30 + r() * 45;
    }
  }

  prune(beforeS) {
    const n = Math.floor(beforeS / DS) - this.base;
    if (n > 200) { this.nodes.splice(0, n); this.base += n; }
    this.rooms = this.rooms.filter((m) => m.s1 > beforeS);
    this.kickers = this.kickers.filter((q) => q.s > beforeS);
    this.obstacles = this.obstacles.filter((q) => q.s > beforeS);
  }

  sample(s, out = {}) {
    this.extend(s + 1);
    const f = Math.max(0, s / DS - this.base);
    const i = Math.min(Math.floor(f), this.nodes.length - 2), t = f - i;
    const a = this.nodes[i], b = this.nodes[i + 1];
    for (const key in a) out[key] = a[key] + (b[key] - a[key]) * t;
    return out;
  }

  // Centre point shifted `off` metres to the right of travel and `up` metres up.
  point(s, off = 0, up = 0) {
    const p = this.sample(s);
    return [p.x + Math.cos(p.h) * off, p.y + up, p.z + Math.sin(p.h) * off, p];
  }

  roomAt(s) { return this.rooms.find((m) => s >= m.s0 && s <= m.s1); }
}
