// The endless kampung: a smooth textured road ribbon per 30 m chunk, and every prop,
// wall, house and interior drawn from shared InstancedMesh pools (one draw call each).
import * as THREE from 'three';
import { CHUNK, DS, rng } from './track.js';
import { make, merge, loft, compose } from './geo.js';
import { roadTextures, grunge, roofTexture, leafTexture, chevronTexture } from './textures.js';

const AHEAD = 7, BEHIND = 1;

// instanced stucco keeps texel size constant however the unit box is scaled
function scaledUv(material, metres) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
      #if defined(USE_MAP) && defined(USE_INSTANCING)
        vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        vec3 an = abs(normal);
        vMapUv *= (an.x > 0.5 ? sc.zy : an.y > 0.5 ? sc.xz : sc.xy) / ${metres.toFixed(2)};
      #endif`);
  };
  material.customProgramCacheKey = () => `scaled-uv-${metres}`;
  return material;
}

function gable() {                  // unit roof prism: width x, height y 0..1, depth z
  const q = [[-0.5, 0, 0.5], [0.5, 0, 0.5], [0, 1, 0.5], [-0.5, 0, -0.5], [0.5, 0, -0.5], [0, 1, -0.5]];
  const faces = [[0, 1, 2], [4, 3, 5], [1, 4, 5], [1, 5, 2], [3, 0, 2], [3, 2, 5], [0, 3, 4], [0, 4, 1]];
  const pos = [], uv = [], idx = [];
  for (const f of faces) for (const i of f) { pos.push(...q[i]); uv.push((q[i][2] + 0.5) * 2, q[i][1]); idx.push(idx.length); }
  return make(pos, idx, uv);
}

function leaf(len, wid, droop, yaw, lift, y) {      // arched alpha-cut leaf card
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6, r = t * len, h = y + Math.sin(lift) * r - droop * t * t * len;
    for (const s of [-1, 1]) {
      const w = s * wid / 2;
      pos.push(Math.cos(yaw) * r * Math.cos(lift) - Math.sin(yaw) * w, h - Math.abs(s) * t * 0.08, Math.sin(yaw) * r * Math.cos(lift) + Math.cos(yaw) * w);
      uv.push(t, s < 0 ? 0 : 1);
    }
    if (i < 6) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  return make(pos, idx, uv);
}

function foliage(kind) {
  const parts = [], r = rng(kind === 'palm' ? 4 : 8);
  if (kind === 'palm') for (let i = 0; i < 11; i++) parts.push({ g: leaf(2.6, 1.0, 0.5, i / 11 * 6.283, 0.5 + r() * 0.5, 0) });
  else if (kind === 'banana') for (let i = 0; i < 8; i++) parts.push({ g: leaf(1.8, 0.85, 0.35, i / 8 * 6.283 + r(), 0.8 + r() * 0.5, r() * 0.5) });
  else for (let i = 0; i < 9; i++) parts.push({ g: leaf(0.42, 0.2, 0.5, i / 9 * 6.283, 0.4 + r() * 0.9, r() * 0.12) });
  return merge(parts);
}

export class World {
  constructor(scene, track, { lowLod = false, roadSize = 512 } = {}) {
    this.dropped = 0;
    this.scene = scene; this.track = track; this.low = lowLod;
    this.chunks = new Map(); this.group = new THREE.Group(); scene.add(this.group);

    const road = roadTextures(roadSize);
    this.roadMat = new THREE.MeshStandardMaterial({ ...road, normalScale: new THREE.Vector2(1.3, 1.3), vertexColors: true, roughness: 1 });
    this.skirtMat = new THREE.MeshStandardMaterial({ map: grunge({ base: [105, 88, 64], vary: 0.6, seed: 12 }), roughness: 1, side: THREE.DoubleSide });

    const std = (o) => new THREE.MeshStandardMaterial(o);
    const stucco = grunge({ base: [228, 228, 228], vary: 0.28, peel: 0.3, streak: 0.8, seed: 2 });
    const roof = roofTexture(); const leafMap = leafTexture();
    const box = new THREE.BoxGeometry(1, 1, 1), cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
    const leafMat = std({ map: leafMap, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.75, emissive: 0x1d2a08 });
    this.pools = {};
    const pool = (name, geo, mat, cap) => {
      const m = new THREE.InstancedMesh(geo, mat, cap);
      m.frustumCulled = false; m.setColorAt(0, new THREE.Color(1, 1, 1)); m.count = 0;
      m.castShadow = name !== 'glow'; m.receiveShadow = name !== 'glow';
      this.pools[name] = m; scene.add(m);
    };
    pool('stucco', box, scaledUv(std({ map: stucco, bumpMap: stucco, bumpScale: 1.2, roughness: 0.92 }), 2.6), 2600);
    pool('plain', box, std({ roughness: 0.75 }), 9000);          // wood, frames, furniture, laundry, cables
    pool('cyl', cyl, std({ roughness: 0.6 }), 3200);              // poles, rails, pots, pans, table legs
    pool('metal', cyl, std({ roughness: 0.42, metalness: 0.55, map: grunge({ base: [220, 220, 220], vary: 0.6, seed: 44 }) }), 1400);
    pool('roof', gable(), std({ map: roof, roughness: 0.6, metalness: 0.25 }), 400);
    pool('awning', box, scaledUv(std({ map: roof, roughness: 0.55, metalness: 0.3 }), 1.4), 500);
    pool('glow', box, new THREE.MeshBasicMaterial({}), 400);     // bulbs, TV screen, lit windows
    pool('palm', foliage('palm'), leafMat, 130);
    pool('banana', foliage('banana'), leafMat, 150);
    pool('pot', foliage('pot'), leafMat, 420);
    const sign = new THREE.PlaneGeometry(0.72, 0.54);
    pool('signL', sign, std({ map: chevronTexture(-1), roughness: 0.5, emissive: 0x2a1c00 }), 24);
    pool('signR', sign, std({ map: chevronTexture(1), roughness: 0.5, emissive: 0x2a1c00 }), 24);
  }

  setLow(low) { if (low !== this.low) { this.low = low; this.refill(); } }

  reset(track) {
    this.track = track;
    for (const c of this.chunks.values()) this.drop(c);
    this.chunks.clear();
  }
  drop(c) { for (const m of c.meshes) { this.group.remove(m); m.geometry.dispose(); } }

  update(s) {
    const now = Math.floor(s / CHUNK);
    let changed = false;
    for (const [i, c] of this.chunks) if (i < now - BEHIND) { this.drop(c); this.chunks.delete(i); changed = true; }
    for (let i = Math.max(0, now - BEHIND); i <= now + AHEAD; i++) {
      if (this.chunks.has(i)) continue;
      this.chunks.set(i, this.build(i)); changed = true;
      if (i > now + 1) break;                                    // spread the work over frames
    }
    if (changed) { this.track.prune((now - BEHIND - 1) * CHUNK); this.refill(); }
  }

  refill() {
    const count = {};
    const color = new THREE.Color();
    for (const name in this.pools) count[name] = 0;
    for (const c of [...this.chunks.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1])) {
      for (const it of c.items) {
        if (this.low && it.detail) continue;
        const pool = this.pools[it.pool], n = count[it.pool];
        if (n >= pool.instanceMatrix.count) { this.dropped++; continue; }
        pool.setMatrixAt(n, it.m); pool.setColorAt(n, color.set(it.c)); count[it.pool] = n + 1;
      }
    }
    for (const name in this.pools) {
      const p = this.pools[name];
      p.count = count[name]; p.instanceMatrix.needsUpdate = true; p.instanceColor.needsUpdate = true;
    }
  }

  ribbon(s0, s1, off0, off1, dy0, dy1, material, origin, { vScale = 4, shade } = {}) {
    const pos = [], uv = [], col = [], idx = [];
    const steps = Math.round((s1 - s0) / 1);
    const across = 6;
    for (let i = 0; i <= steps; i++) {
      const s = s0 + (s1 - s0) * i / steps;
      const p = this.track.sample(s);
      for (let j = 0; j <= across; j++) {
        const t = j / across, off = off0(p) + (off1(p) - off0(p)) * t;
        pos.push(p.x + Math.cos(p.h) * off - origin.x, p.y + dy0 + (dy1 - dy0) * t - origin.y, p.z + Math.sin(p.h) * off - origin.z);
        uv.push(t, s / vScale);
        const k = shade ? shade(s, t) : 1; col.push(k, k, k);
      }
      if (i < steps) for (let j = 0; j < across; j++) {
        const a = i * (across + 1) + j, b = a + 1, c = a + across + 1, d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
    }
    const mesh = new THREE.Mesh(make(pos, idx, uv, null, col), material);
    mesh.receiveShadow = true;
    mesh.position.set(origin.x, origin.y, origin.z);
    this.group.add(mesh);
    return mesh;
  }

  build(index) {
    const t = this.track, s0 = index * CHUNK, s1 = s0 + CHUNK;
    t.extend(s1 + 40);
    const r = rng(t.seed * 1009 + index * 7919);
    const items = [], meshes = [];
    const origin = t.sample(s0);
    const pick = (a) => a[(r() * a.length) | 0];

    // baked long shadows: soft diagonal bands across the road
    const shade = (s, u) => {
      const band = Math.sin(s * 0.53 + u * 3.1) + Math.sin(s * 0.17 + 2 + u * 1.3);
      // ambient occlusion where the road meets the walls, plus faint dapples
      const ao = 1 - 0.3 * Math.pow(Math.abs(u * 2 - 1), 4);
      return ao * (t.roomAt(s) ? 0.92 : 1.06 - 0.1 * Math.max(0, Math.min(1, (band - 0.35) * 2.2)));
    };
    meshes.push(this.ribbon(s0, s1, (p) => -p.half - 0.06, (p) => p.half + 0.06, 0, 0, this.roadMat, origin, { shade }));
    meshes.push(this.ribbon(s0, s1, (p) => -p.half - 2.2, (p) => -p.half - 0.05, -1.6, -0.02, this.skirtMat, origin, { vScale: 2 }));
    meshes.push(this.ribbon(s0, s1, (p) => p.half + 0.05, (p) => p.half + 2.2, -0.02, -1.6, this.skirtMat, origin, { vScale: 2 }));

    for (const side of [-1, 1])
      meshes.push(this.ribbon(s0, s1, (p) => side < 0 ? -p.half - 8 : p.half + 2.15, (p) => side < 0 ? -p.half - 2.15 : p.half + 8,
        side < 0 ? -5 : -1.58, side < 0 ? -1.58 : -5, this.skirtMat, origin, { vScale: 3 }));

    // item helper: positioned in road space (s, offset right, height above road)
    const put = (pool, s, off, up, sx, sy, sz, c, o = {}) => {
      const [x, y, z, p] = t.point(s, off, up);
      items.push({ pool, c, detail: o.detail, solid: o.solid, m: compose(x, y, z, -p.h + (o.yaw || 0), o.pitch ?? (o.level ? 0 : -p.slope), o.roll || 0, sx, sy, sz) });
    };
    // thin bar between two world points
    const bar = (pool, a, b, thick, c) => {
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], len = Math.hypot(...d);
      const ry = Math.atan2(d[0], d[2]), rx = -Math.asin(d[1] / len);
      const m = pool === 'plain'
        ? compose((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, ry, rx, 0, thick, thick, len)
        : compose((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, ry, rx + Math.PI / 2, 0, thick, len, thick);
      items.push({ pool, c, m });
    };
    const nearRoom = (s, pad = 0) => t.rooms.find((m) => s > m.s0 - pad && s < m.s1 + pad);

    // ---- edge: green pipe railing or low teal concrete wall ----
    for (const side of [-1, 1]) {
      let rail = r() < (side < 0 ? 0.65 : 0.3), left = 4 + r() * 8;
      for (let s = s0; s < s1; s += 1.5) {
        if ((left -= 1.5) < 0) { rail = !rail; left = 4.5 + r() * 9; }
        if (nearRoom(s + 0.75, 0.8)) continue;
        const a = t.sample(s).half + 0.1, b = t.sample(s + 1.5).half + 0.1;
        if (rail) {
          put('metal', s, side * a, 0.43, 0.07, 0.86, 0.07, 0x3f8f62, { level: true });
          for (const h of [0.84, 0.48]) bar('metal', t.point(s, side * a, h), t.point(s + 1.5, side * b, h), 0.06, 0x4a9a6a);
          put('stucco', s + 0.75, side * (a + 0.08), -0.28, 0.22, 0.6, 1.56, 0x8d8578);
        } else {
          const h = 0.6 + ((index + (side > 0)) % 3) * 0.12;
          put('stucco', s + 0.75, side * (a + 0.09), h / 2 - 0.2, 0.18, h + 0.4, 1.58, pick([0x7fb4a4, 0x86b9a8, 0xb9b4a0]));
          put('plain', s + 0.75, side * (a + 0.09), h + 0.03, 0.24, 0.07, 1.58, 0x9a968a);
        }
        if (r() < 0.14) {                                   // potted plant behind the edge
          put('cyl', s + 0.4, side * (a + 0.34), 0.14, 0.28, 0.3, 0.28, 0xa4522f);
          put('pot', s + 0.4, side * (a + 0.34), 0.3, 1, 1, 1, 0xffffff);
        }
        if (r() < 0.12) for (let n = 0; n < 5; n++)          // leaf litter
          put('plain', s + r(), side * (a - 0.14 - r() * 0.18), 0.012, 0.08, 0.006, 0.05, pick([0x8a6a2c, 0x6f4a22, 0x9b8440]), { yaw: r() * 6 });
      }
    }

    // ---- houses ----
    for (const side of [-1, 1]) {
      let s = s0 + r() * 1.5;
      while (s < s1) {
        const w = 3.4 + r() * 2.6, mid = s + w / 2;
        if (!nearRoom(mid, w / 2 + 0.5)) this.house(put, r, pick, mid, side, w, items);
        s += w + 0.15 + (r() < 0.15 ? 1.6 : 0);
      }
    }

    // ---- poles, sagging cables, chevron signs ----
    const POLE = 22;
    for (let n = Math.ceil(s0 / POLE); n * POLE < s1; n++) {
      const s = n * POLE + 7, side = n % 3 ? -1 : 1;
      const off = (q) => side * (t.sample(q).half + 0.27);
      if (nearRoom(s, 2)) continue;
      put('cyl', s, off(s), 3.4, 0.24, 7.4, 0.24, 0xa8a49a, { level: true });
      for (const h of [6.9, 6.4]) put('plain', s, off(s), h, 1.0, 0.08, 0.08, 0x5a564e, { level: true });
      if (n % 2 === 0) {
        put('cyl', s, off(s) - side * 0.28, 5.6, 0.46, 0.75, 0.46, 0xb6b8b2, { level: true });
        put('cyl', s, off(s) - side * 0.28, 6.05, 0.1, 0.18, 0.1, 0x4a4c4a, { level: true });
      }
      const s2 = s + POLE, side2 = (n + 1) % 3 ? -1 : 1;
      if (!nearRoom(s2, 2)) {
        t.extend(s2 + 1);
        for (const [h, dx, sag] of [[6.95, -0.4, 0.5], [6.95, 0.4, 0.65], [6.45, -0.3, 0.8], [6.45, 0.3, 0.55], [5.2, 0, 0.9]]) {
          const a = t.point(s, off(s) + dx, h), b = t.point(s2, side2 * (t.sample(s2).half + 0.27) + dx, h);
          let prev = a;
          for (let i = 1; i <= 8; i++) {
            const k = i / 8, next = [0, 1, 2].map((j) => a[j] + (b[j] - a[j]) * k);
            next[1] -= sag * 4 * k * (1 - k);
            bar('plain', prev, next, 0.018, 0x14110e); prev = next;
          }
        }
      }
      const bend = t.sample(s + 10).k;
      if (Math.abs(bend) > 0.03 || n % 5 === 1)
        put(bend > 0.03 ? 'signR' : 'signL', s - 0.16, side * (t.sample(s).half + 0.12), 2.3, 1, 1, 1, 0xffffff, { level: true });
    }

    // ---- greenery ----
    for (let i = 0; i < 7; i++) {
      const s = s0 + r() * CHUNK, side = r() < 0.5 ? -1 : 1;
      if (nearRoom(s, 5)) continue;
      const off = side * (t.sample(s).half + 1.5 + r() * 0.5);
      if (r() < 0.55) {
        put('cyl', s, off, 0.9, 0.14, 2.0, 0.14, 0x5f7a32, { level: true });
        put('banana', s, off, 2.1, 1, 1, 1, 0xffffff, { level: true, yaw: r() * 6 });
      } else {
        const far = side * (t.sample(s).half + 6 + r() * 5), h = 7 + r() * 4;
        put('cyl', s, far, h / 2 - 2, 0.32, h + 4, 0.32, 0x6d5a40, { level: true });
        put('palm', s, far, h, 1.2, 1.2, 1.2, 0xffffff, { level: true, yaw: r() * 6 });
      }
    }

    // ---- kicker slabs and obstacles ----
    for (const q of t.kickers) if (q.s >= s0 && q.s < s1) {
      const off = q.off * ((t.sample(q.s).half - 0.2) / 1.3);
      put('stucco', q.s - 0.25, off, 0.035, q.w, 0.05, 0.66, 0xc2b29a, { solid: true, pitch: -t.sample(q.s).slope + 0.13 });
      for (const e of [-1, 1]) put('plain', q.s - 0.25, off + e * q.w / 2, 0.045, 0.03, 0.06, 0.66, 0xd8a020, { solid: true, pitch: -t.sample(q.s).slope + 0.13 });
    }
    for (const o of t.obstacles) if (o.s >= s0 && o.s < s1) {
      if (o.type === 'bin') {
        put('cyl', o.s, o.off, 0.25, 0.4, 0.5, 0.4, 0x2d6d8c, { solid: true });
        put('cyl', o.s, o.off, 0.52, 0.44, 0.05, 0.44, 0x1d4457, { solid: true });
      } else {
        put('plain', o.s, o.off, 0.22, 0.4, 0.42, 0.4, 0xb07c3e, { yaw: 0.4, solid: true });
        for (const h of [0.05, 0.4]) put('plain', o.s, o.off, h, 0.43, 0.06, 0.43, 0x6e4a22, { yaw: 0.4, solid: true });
      }
    }

    // ---- ride-through rooms that start in this chunk ----
    for (const m of t.rooms) if (m.s0 >= s0 && m.s0 < s1) this.room(m, put, meshes, origin);

    // safety net: nothing decorative may ever sit in the riding corridor
    return { items: items.filter((it) => it.solid || !this.onRoad(it, s0 + CHUNK / 2)), meshes };
  }

  house(put, r, pick, s, side, w, items) {
    const first = items.length;
    const half = this.track.sample(s).half;
    const depth = 3 + r() * 1.6, floors = 2 + (r() < 0.4) + (r() < 0.12), H = floors * 2.55;
    const front = half + 0.75 + r() * 0.5, off = side * (front + depth / 2);
    const wall = pick([0x5fae9c, 0x74bda8, 0x4f9a8e, 0xe6d9b4, 0xd8cba4, 0x8fc4b0, 0xcfa98a]);
    const face = (o) => side * (front - o);                 // just in front of the facade
    const L = { level: true };
    put('stucco', s, off, H / 2 - 1.5, depth, H + 3, w, wall, L);
    put('stucco', s, face(0.04), 0.05, 0.14, 1.1, w + 0.02, 0x8f8a7c, L);
    // roof: ridge along the alley for a pitched eave toward the street
    const roofC = pick([0xb5593a, 0xa84c32, 0xc4c6c2, 0x9c7a62]);
    put('roof', s, off, H, depth + 0.8, 0.9 + r() * 0.5, w + 0.3, roofC, L);
    for (let f = 0; f < floors; f++) {
      const y = f * 2.55;
      const slots = w > 4.4 ? [-0.28, 0.24] : [0];
      slots.forEach((k, i) => {
        const z = s + k * w;
        if (f === 0 && i === 0) {                           // door
          put('plain', z, face(0.02), 1.02, 0.08, 2.04, 1.0, 0x4a2f1c, L);
          put('plain', z, face(0.07), 1.02, 0.04, 1.9, 0.06, 0x2c1b10, L);
        } else {
          const lit = r() < 0.18;
          put(lit ? 'glow' : 'plain', z, face(0.0), y + 1.45, 0.06, 1.0, 0.86, lit ? 0xffc36b : 0x241a14, L);
          for (const e of [-0.62, 0.62]) put('plain', z + e * 0.9, face(0.05), y + 1.45, 0.07, 1.06, 0.34, 0x6a4326, L);
          for (const dy of [-0.54, 0.54]) put('plain', z, face(0.06), y + 1.45 + dy, 0.12, 0.08, 1.0, 0x5a3a22, L);
          put('plain', z, face(0.04), y + 1.45, 0.05, 1.0, 0.05, 0x5a3a22, L);
        }
      });
    }
    if (r() < 0.75)                                          // zinc awning, above jump height
      put('awning', s, face(0.4), 2.45, 0.95, 0.05, w * 0.92, pick([0xd8d6d0, 0xb98a70, 0xa9aeac]), { level: true, roll: -side * 0.28 });
    if (floors > 1 && r() < 0.55) {                          // balcony
      put('stucco', s, face(0.3), 2.62, 0.6, 0.12, w * 0.8, 0xa7a294, L);
      put('plain', s, face(0.58), 3.5, 0.06, 0.07, w * 0.8, 0x4d6b55, L);
      for (let k = -0.38; k <= 0.39; k += 0.095) put('cyl', s + k * w, face(0.58), 3.08, 0.035, 0.85, 0.035, 0x4d6b55, L);
    }
    if (r() < 0.5) {                                         // AC unit
      put('plain', s + w * 0.36, face(0.18), 3.1, 0.3, 0.42, 0.7, 0xd5d2c8, L);
      put('plain', s + w * 0.36, face(0.35), 3.1, 0.02, 0.28, 0.42, 0x55585a, L);
    }
    if (r() < 0.45) {                                        // laundry line
      put('plain', s, face(0.62), 2.1, 0.015, 0.015, w * 0.85, 0x22201c, L);
      for (let k = -0.34; k < 0.36; k += 0.17) {
        const h = 0.4 + r() * 0.35;
        put('plain', s + k * w, face(0.62), 2.08 - h / 2, 0.025, h, 0.34 + r() * 0.16, pick([0xe8e2d6, 0x8e2a2a, 0x2c2c34, 0x3d6a8a, 0xb9b0a0]), L);
      }
    }
    for (let i = 0; i < 2; i++) if (r() < 0.5) {             // doorstep pots
      const z = s + (r() - 0.5) * w * 0.9;
      put('cyl', z, face(0.25), 0.72, 0.26, 0.26, 0.26, 0x9c4a2c, L);
      put('plain', z, face(0.16), 0.56, 0.34, 0.06, 0.34, 0x8f8a7c, L);
      put('pot', z, face(0.25), 0.86, 1, 1, 1, 0xffffff, L);
    }
    // --- finer detail ---
    put('plain', s, face(0.06), 2.55, 0.14, 0.09, w + 0.04, 0xd9d2bd, L);              // floor band
    put('plain', s, face(0.1), H - 0.06, 0.24, 0.12, w + 0.1, 0x5a4636, L);            // fascia board
    put('cyl', s - w * 0.46, face(0.08), H / 2, 0.09, H, 0.09, 0x6d6f6a, L);           // downpipe
    put('stucco', s, face(0.02), 0.3, 0.07, 0.6, w, 0x7d776a, L);                      // stained plinth
    for (let f = 0; f < floors; f++) for (const k of (w > 4.4 ? [-0.28, 0.24] : [0])) {
      if (f === 0 && k === (w > 4.4 ? -0.28 : 0)) continue;
      const z = s + k * w, y = f * 2.55 + 1.45;
      put('plain', z, face(0.1), y - 0.62, 0.2, 0.07, 1.16, 0xbfb6a2, { level: true, detail: true });
      for (const e of [-0.22, 0, 0.22]) put('cyl', z + e, face(0.07), y, 0.022, 1.0, 0.022, 0x2a2622, { level: true, detail: true });
    }
    if (r() < 0.3) {                                          // rooftop water tank
      put('cyl', s + w * 0.2, off, H + 1.35, 1.0, 1.0, 1.0, r() < 0.5 ? 0xe07b28 : 0x2d6d8c, L);
      for (const e of [-0.3, 0.3]) put('plain', s + w * 0.2 + e, off, H + 0.55, 0.7, 0.7, 0.08, 0x55504a, L);
    }
    if (r() < 0.4) {                                          // TV antenna
      put('cyl', s - w * 0.25, off, H + 1.5, 0.04, 1.6, 0.04, 0x8a8d8f, L);
      for (const y of [1.95, 2.15]) put('plain', s - w * 0.25, off, H + y, 0.6, 0.025, 0.025, 0x8a8d8f, L);
    }
    // Never let a house stand on another bend of the road: drop the whole building.
    if (items.slice(first).some((it) => this.onRoad(it, s))) items.length = first;
  }

  // Does this box (unit cube transformed by it.m) intrude into the riding corridor?
  onRoad(it, s) {
    const e = it.m.elements, t = this.track;
    const hy = (Math.abs(e[1]) + Math.abs(e[5]) + Math.abs(e[9])) / 2;
    t.extend(s + 46);
    const from = Math.max(0, Math.floor((s - 45) / DS) - t.base), to = Math.min(t.nodes.length, Math.ceil((s + 45) / DS) - t.base);
    const lx = Math.hypot(e[0], e[2]) || 1e-6, lz = Math.hypot(e[8], e[10]) || 1e-6;
    for (let i = from; i < to; i += 2) {
      const n = t.nodes[i];
      if (e[13] - hy > n.y + 2.45 || e[13] + hy < n.y + 0.14) continue;
      // closest point of the footprint rectangle to this road node
      const dx = n.x - e[12], dz = n.z - e[14];
      const u = Math.max(-lx / 2, Math.min(lx / 2, (dx * e[0] + dz * e[2]) / lx));
      const v = Math.max(-lz / 2, Math.min(lz / 2, (dx * e[8] + dz * e[10]) / lz));
      if (Math.hypot(dx - u * e[0] / lx - v * e[8] / lz, dz - u * e[2] / lx - v * e[10] / lz) < n.half - 0.04) return true;
    }
    return false;
  }

  // A house you ride through: door 2.4 m+, ceiling 3.3 m, furniture outside the riding line.
  room(m, put, meshes, origin) {
    const t = this.track, len = m.s1 - m.s0;
    let road = 0;
    for (let s = m.s0; s <= m.s1; s += 1) road = Math.max(road, t.sample(s).half);
    const W = road + 1.6, CEIL = 3.3;
    this.floorMat ||= new THREE.MeshStandardMaterial({ map: grunge({ base: [176, 140, 108], vary: 0.25, seed: 51 }), roughness: 0.55, vertexColors: true });
    for (const side of [-1, 1])
      meshes.push(this.ribbon(m.s0, m.s0 + Math.round(len), (p) => side < 0 ? -W : p.half + 0.05, (p) => side < 0 ? -p.half - 0.05 : W, 0.004, 0.004, this.floorMat, origin, { vScale: 2 }));
    for (let s = m.s0; s < m.s1 - 0.01; s += 1) {
      for (const side of [-1, 1]) {
        put('stucco', s + 0.5, side * (W + 0.1), CEIL / 2, 0.2, CEIL + 0.3, 1.06, 0xe9d3a6);
        put('plain', s + 0.5, side * (W - 0.01), 0.1, 0.03, 0.2, 1.06, 0x6a4a2e);
      }
      put('stucco', s + 0.5, 0, CEIL + 0.08, W * 2 + 0.4, 0.14, 1.06, 0xcdb58c);
      if (Math.round(s - m.s0) % 3 === 1) put('plain', s, 0, CEIL - 0.03, W * 2, 0.08, 0.14, 0x5d4027);
    }
    for (const s of [m.s0, m.s1]) {                           // doorway walls, header above 2.5 m
      const door = road + 0.12, cheek = W - door;
      for (const side of [-1, 1]) {
        put('stucco', s, side * (door + cheek / 2), CEIL / 2, cheek + 0.2, CEIL, 0.24, 0x67b3a0);
        put('plain', s, side * door, 1.28, 0.12, 2.56, 0.32, 0x5a3a22);
      }
      put('stucco', s, 0, (2.56 + CEIL) / 2 + 0.02, door * 2, CEIL - 2.56, 0.24, 0x67b3a0);
      put('plain', s, 0, 2.6, door * 2 + 0.12, 0.12, 0.32, 0x5a3a22);
      put('stucco', s, 0, CEIL + 1.4, W * 2 + 0.5, 2.6, 0.3, 0x5fae9c);
      put('roof', s, 0, CEIL + 2.7, W * 2 + 1, 1.1, 1.2, 0xb5593a);
    }
    const s = m.s0, a = m.side, b = -m.side;
    const wallA = (inset) => a * (W - inset), wallB = (inset) => b * (W - inset);
    const box = (z, off, y, sx, sy, sz, c, o = {}) => put('plain', z, off, y, sx, sy, sz, c, o);
    const cyl = (z, off, y, d, h, c, o = {}) => put('cyl', z, off, y, d, h, d, c, o);
    const D = {};

    // lounge on side a: sofa, coffee table; TV on side b (kept in low LOD)
    box(s + 3, wallA(0.5), 0.3, 0.78, 0.3, 1.9, 0x8d3f35);
    box(s + 3, wallA(0.16), 0.66, 0.22, 0.62, 1.9, 0x7d362e);
    for (const e of [-0.98, 0.98]) box(s + 3 + e, wallA(0.5), 0.5, 0.78, 0.3, 0.18, 0x732f28);
    for (const e of [-0.6, 0, 0.6]) {
      box(s + 3 + e, wallA(0.52), 0.5, 0.64, 0.13, 0.56, 0xa14b3e, D);
      box(s + 3 + e, wallA(0.28), 0.76, 0.14, 0.4, 0.52, 0xa9564a, D);
    }
    box(s + 3, wallA(1.2), 0.38, 0.5, 0.05, 0.95, 0x6b4426);
    for (const e of [-0.4, 0.4]) for (const f of [-0.18, 0.18]) cyl(s + 3 + e, wallA(1.2 + f), 0.18, 0.05, 0.36, 0x4a2f1a, D);
    box(s + 2.8, wallA(1.2), 0.415, 0.24, 0.012, 0.32, 0xd9e0e6, { ...D, yaw: 0.3 });
    box(s + 2.9, wallA(1.17), 0.43, 0.22, 0.012, 0.3, 0xc94f45, { ...D, yaw: -0.2 });
    cyl(s + 3.3, wallA(1.2), 0.46, 0.09, 0.11, 0xf2efe6, D);
    box(s + 3, wallB(0.28), 0.25, 0.45, 0.5, 1.4, 0x533622);
    box(s + 3, wallB(0.2), 0.92, 0.09, 0.68, 1.15, 0x101012);
    put('glow', s + 3, wallB(0.255), 0.92, 0.012, 0.58, 1.04, 0x5f8fb0);
    box(s + 3, wallB(0.16), 1.9, 0.26, 0.05, 1.5, 0x6b4426, D);                 // shelf
    for (let i = 0; i < 7; i++) box(s + 2.45 + i * 0.17, wallB(0.16), 2.06, 0.16, 0.26, 0.08, [0x8e3b2e, 0x2f5d73, 0xc59a3d, 0x47663a][i % 4], D);
    for (let i = 0; i < 3; i++) {                                                 // framed photos
      const z = s + 2.3 + i * 0.7, y = 1.75 + (i % 2) * 0.22;
      box(z, wallA(0.03), y, 0.04, 0.42, 0.34, 0x3a2616, D);
      box(z, wallA(0.055), y, 0.01, 0.32, 0.25, [0xd9c7a3, 0x9fb9c4, 0xc9a58c][i], D);
    }
    cyl(s + 4.6, wallB(0.4), 0.03, 0.4, 0.06, 0x33363a, D);                       // standing fan
    cyl(s + 4.6, wallB(0.4), 0.6, 0.05, 1.15, 0xbfc3c6, D);
    put('metal', s + 4.6, wallB(0.46), 1.22, 0.46, 0.08, 0.46, 0xcfd6da, { ...D, roll: Math.PI / 2 });
    cyl(s + 4.6, wallB(0.52), 1.22, 0.12, 0.08, 0x2d6d8c, { ...D, roll: Math.PI / 2 });
    box(s + 3, wallA(1.15), 0.012, 1.3, 0.012, 2.5, 0x2f5a6b, D);                 // rug
    box(s + 3, wallA(1.15), 0.02, 1.0, 0.008, 2.2, 0xc7a15a, D);

    // kitchen on side b
    box(s + 8, wallB(0.32), 0.42, 0.62, 0.84, 2.4, 0x4f7f72, D);
    box(s + 8, wallB(0.33), 0.87, 0.68, 0.06, 2.45, 0xd8d2c4, D);
    box(s + 7.6, wallB(0.34), 0.91, 0.42, 0.03, 0.55, 0x8a9094, D);
    cyl(s + 7.6, wallB(0.1), 1.03, 0.04, 0.26, 0xc4cacd, D);
    box(s + 7.6, wallB(0.2), 1.16, 0.22, 0.035, 0.035, 0xc4cacd, D);
    box(s + 8, wallB(0.19), 2.25, 0.36, 0.62, 2.4, 0x6f9a8a, D);
    for (let i = 0; i < 4; i++) box(s + 7.1 + i * 0.6, wallB(0.38), 2.25, 0.02, 0.5, 0.52, 0x85b0a0, D);
    box(s + 8.4, wallB(0.25), 1.82, 0.03, 0.03, 1.2, 0x33302c, D);                // pan rail
    for (let i = 0; i < 4; i++) {
      const z = s + 7.95 + i * 0.3;
      box(z, wallB(0.25), 1.7, 0.015, 0.22, 0.025, 0x222222, D);
      put('metal', z, wallB(0.25), 1.48, 0.24 - i * 0.02, 0.06, 0.24 - i * 0.02, 0x70757a, { ...D, roll: Math.PI / 2 });
    }
    box(s + 9.8, wallB(0.38), 0.85, 0.72, 1.7, 0.72, 0xdfe3e2, D);                // fridge
    box(s + 9.8, wallB(0.75), 1.22, 0.02, 0.012, 0.72, 0x8a9094, D);
    box(s + 9.5, wallB(0.77), 1.45, 0.03, 0.3, 0.04, 0x8a9094, D);
    // dining set on side a
    cyl(s + 8, wallA(0.75), 0.74, 0.95, 0.05, 0xb98a52, D);
    cyl(s + 8, wallA(0.75), 0.37, 0.09, 0.72, 0x6b4426, D);
    for (const [e, c] of [[-0.75, 0x2f6fb0], [0.75, 0xc0392b]]) {
      box(s + 8 + e, wallA(0.75), 0.45, 0.4, 0.05, 0.4, c, D);
      box(s + 8 + e * 1.25, wallA(0.75), 0.72, 0.4, 0.46, 0.05, c, D);
      for (const x of [-0.16, 0.16]) for (const z of [-0.16, 0.16]) box(s + 8 + e + z, wallA(0.75 + x), 0.22, 0.04, 0.44, 0.04, c, D);
    }
    box(s + 9.4, wallA(0.02), 1.7, 0.02, 0.56, 0.4, 0xf1ede2, D);                 // calendar
    box(s + 9.4, wallA(0.035), 1.93, 0.012, 0.1, 0.4, 0xc0392b, D);
    for (let i = 0; i < 4; i++) box(s + 9.4, wallA(0.035), 1.78 - i * 0.08, 0.008, 0.012, 0.34, 0x555555, D);
    for (const z of [s + 3, s + 8]) {                          // warm hanging bulbs, above jump height
      cyl(z, 0, CEIL - 0.2, 0.015, 0.4, 0x222222);
      put('glow', z, 0, CEIL - 0.45, 0.11, 0.13, 0.11, 0xffdc95);
    }
  }
}
