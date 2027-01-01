// The board (your GLB, re-textured) plus procedural shoes and cargo-pant legs.
// Rig space: +y up, -z forward, y = 0 is the ground.
import * as THREE from 'three';
import GLB from '../assets/board-glb.js';
import { merge, make, loft, compose } from './geo.js';
import { gripTextures, grunge, glowTexture } from './textures.js';
import { clamp, smooth, PUSH_T, TAKEOFF } from './sim.js';

const LIFT = 0.092;                       // GLB wheel bottom -> ground
const DECK_TOP = 0.118;
export const SCALE = 1.15;
const STANCE = 1.16;                        // wider trucks, so the wheels show past the deck

// Minimal GLB reader: positions + indices per named node. Converts Z-up/X-long to rig space.
export function readGlb(b64) {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const dv = new DataView(bin.buffer);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bin.subarray(20, 20 + jsonLen)));
  const start = 20 + jsonLen + 8;
  const read = (i) => {
    const a = json.accessors[i], view = json.bufferViews[a.bufferView];
    const offset = start + (view.byteOffset || 0) + (a.byteOffset || 0);
    const n = a.count * (a.type === 'VEC3' ? 3 : 1);
    const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[a.componentType];
    return new T(bin.buffer.slice(offset, offset + n * T.BYTES_PER_ELEMENT));
  };
  return json.nodes.filter((n) => n.mesh !== undefined).map((node) => {
    const prim = json.meshes[node.mesh].primitives[0];
    const p = read(prim.attributes.POSITION), out = [];
    for (let i = 0; i < p.length; i += 3) out.push(-p[i + 1], p[i + 2] + LIFT, -p[i]);
    const idx = prim.indices !== undefined ? Array.from(read(prim.indices)) : out.map((_, i) => i).slice(0, out.length / 3);
    return { name: node.name, pos: out, idx };
  });
}

// flat-shaded copy with top-down UVs, so the truck/deck edges stay crisp
function flat(part, uvScale = [4, 4]) {
  const pos = [], uv = [], idx = [];
  for (const i of part.idx) {
    const x = part.pos[i * 3], y = part.pos[i * 3 + 1], z = part.pos[i * 3 + 2];
    pos.push(x, y, z); uv.push(x * uvScale[0] + 0.5, z * uvScale[1] + 0.5); idx.push(idx.length);
  }
  return make(pos, idx, uv);
}

function buildBoard() {
  const parts = readGlb(GLB);
  const board = new THREE.Group();
  const grip = gripTextures();
  const dirt = grunge({ base: [255, 255, 255], vary: 0.45, seed: 9 });
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const add = (filter, material, uv) => {
    const list = parts.filter((p) => filter(p.name));
    if (!list.length) return;
    board.add(new THREE.Mesh(merge(list.map((p) => ({ g: flat(p, uv) }))), material));
  };
  add((n) => n.startsWith('Grip'), std({ map: grip.map, normalMap: grip.normalMap, roughness: 0.9, color: 0xdddddd }), [4, 1.1]);
  add((n) => n.startsWith('Deck'), std({ map: dirt, color: 0x3a3431, roughness: 0.7 }), [4, 2]);
  add((n) => /truck|axle|kingpin/i.test(n), std({ color: 0x17181b, metalness: 0.9, roughness: 0.45 }));
  board.children[board.children.length - 1].scale.x = STANCE;
  add((n) => n.includes('bushing'), std({ color: 0xb01c22, roughness: 0.55 }));

  // maple ply edge, traced just under the grip outline, and the eight bolts
  const ply = [], bolts = [];
  const gripPart = parts.find((p) => p.name.startsWith('Grip'));
  if (gripPart) {
    const slices = new Map();
    for (let i = 0; i < gripPart.pos.length; i += 3) {
      const key = Math.round(gripPart.pos[i + 2] * 100);
      const e = slices.get(key) || { z: gripPart.pos[i + 2], min: [9, 0], max: [-9, 0] };
      const x = gripPart.pos[i], y = gripPart.pos[i + 1];
      if (x < e.min[0]) e.min = [x, y];
      if (x > e.max[0]) e.max = [x, y];
      slices.set(key, e);
    }
    const order = [...slices.values()].sort((a, b) => a.z - b.z);
    const loop = order.map((e) => [e.max[0], e.max[1], e.z]).concat(order.reverse().map((e) => [e.min[0], e.min[1], e.z]));
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length];
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], len = Math.hypot(...d);
      if (len < 1e-4) continue;
      ply.push({ g: new THREE.BoxGeometry(0.005, 0.008, len + 0.002), c: 0xc4995f,
        m: compose((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 0.0035, (a[2] + b[2]) / 2, Math.atan2(d[0], d[2]), -Math.asin(d[1] / len)) });
    }
    for (const z of [-0.33, -0.28, 0.28, 0.33]) for (const x of [-0.03, 0.03])
      bolts.push({ g: new THREE.CylinderGeometry(0.006, 0.006, 0.003, 8), c: 0xb9a079, m: compose(x, DECK_TOP + 0.001, z) });
  }
  if (ply.length) board.add(new THREE.Mesh(merge(ply.concat(bolts)), std({ vertexColors: true, roughness: 0.6 })));

  // wheels: re-centred so they can spin; urethane + bearings merged into one mesh each
  const wheels = [];
  const wheelMat = std({ vertexColors: true, map: dirt, roughness: 0.42 });
  for (const tag of ['Front Left', 'Front Right', 'Rear Left', 'Rear Right']) {
    const mine = parts.filter((p) => p.name.startsWith(tag));
    const hub = mine.find((p) => p.name.includes('wheel'));
    if (!hub) continue;
    const c = [0, 1, 2].map((k) => { const v = hub.pos.filter((_, i) => i % 3 === k); return (Math.min(...v) + Math.max(...v)) / 2; });
    const geo = merge(mine.map((p) => ({
      g: flat(p, [9, 9]), m: compose(-c[0], -c[1], -c[2]),
      c: p.name.includes('wheel') ? 0xee6a1c : p.name.includes('bore') ? 0x222222 : 0x9aa0a8,
    })));
    const w = new THREE.Mesh(geo, wheelMat);
    w.position.set(c[0] * STANCE, c[1] + 0.003, c[2]); w.scale.setScalar(1.08);
    board.add(w); wheels.push(w);
  }
  return { board, wheels };
}

// ---------- shoes ----------
// Cross-sections from heel (+z) to toe (-z): [z, half width, upper height]
const LAST = [[0.138, 0.02, 0.05], [0.128, 0.037, 0.078], [0.1, 0.047, 0.09], [0.06, 0.048, 0.092], [0.02, 0.046, 0.086],
  [-0.02, 0.049, 0.068], [-0.06, 0.054, 0.052], [-0.095, 0.054, 0.044], [-0.125, 0.047, 0.038], [-0.144, 0.032, 0.03], [-0.152, 0.012, 0.018]];

function ring(z, hw, y0, y1, n = 20, dome = false) {
  return Array.from({ length: n }, (_, i) => {
    const a = i / n * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    const x = Math.sign(c) * Math.abs(c) ** 0.72 * hw;
    const y = dome ? (s > 0 ? y0 + (y1 - y0) * s ** 0.8 : y0) : (y0 + y1) / 2 + Math.sign(s) * Math.abs(s) ** 0.45 * (y1 - y0) / 2;
    return [x, y, z];
  });
}

function shoeGeometry() {
  const parts = [];
  const band = (y0, y1, grow, c) => parts.push({ g: loft(LAST.map(([z, w]) => ring(z * (1 + grow), w + grow * 0.13, y0, y1))), c });
  band(0.000, 0.009, 0.02, 0x2b2825);                                    // gum-dark outsole
  band(0.008, 0.032, 0.065, 0xe4dac3);                                   // off-white midsole
  band(0.019, 0.022, 0.08, 0x3a342e);                                    // foxing line
  parts.push({ g: loft(LAST.map(([z, w, h]) => ring(z, w * 0.98, 0.029, 0.029 + h, 20, true))), c: 0x2b2a30 });
  const topAt = (z) => {
    for (let i = 1; i < LAST.length; i++) if (z >= LAST[i][0]) {
      const a = LAST[i - 1], b = LAST[i], t = (z - b[0]) / (a[0] - b[0]);
      return 0.029 + b[2] + (a[2] - b[2]) * t;
    }
    return 0.06;
  };
  // toe cap and heel counter: slightly proud suede panels
  parts.push({ g: loft(LAST.slice(7).map(([z, w, h]) => ring(z * 1.006, w * 1.005, 0.03, 0.03 + h * 1.03, 20, true))), c: 0x37353a });
  parts.push({ g: loft(LAST.slice(0, 3).map(([z, w, h]) => ring(z * 1.01, w * 1.02, 0.03, 0.03 + h * 0.72, 20, true))), c: 0x1f1e23 });
  // tongue
  parts.push({ g: new THREE.BoxGeometry(0.044, 0.012, 0.085), c: 0x232228, m: compose(0, topAt(0.02) + 0.001, 0.02, 0, 0.22) });
  for (let i = 0; i < 6; i++) {                                          // crossed laces and eyelets
    const z = 0.045 - i * 0.019, y = topAt(z) + 0.007;
    for (const s of [-1, 1]) {
      parts.push({ g: new THREE.BoxGeometry(0.05, 0.005, 0.007), c: 0xbdb5a4, m: compose(0, y + (s > 0 ? 0.0015 : 0), z, s * 0.42) });
      parts.push({ g: new THREE.CylinderGeometry(0.0045, 0.0045, 0.004, 8), c: 0x8d8678, m: compose(s * 0.026, y - 0.002, z) });
    }
  }
  for (const s of [-1, 1]) {                                             // bow and stitching
    parts.push({ g: new THREE.BoxGeometry(0.036, 0.005, 0.008), c: 0xbdb5a4, m: compose(s * 0.02, topAt(0.058) + 0.009, 0.058, s * 0.5, 0, s * 0.18) });
    parts.push({ g: new THREE.BoxGeometry(0.003, 0.004, 0.15), c: 0x8d877c, m: compose(s * 0.0485, 0.056, -0.005, 0, 0.08) });
  }
  parts.push({ g: new THREE.CylinderGeometry(0.04, 0.046, 0.028, 18, 1, true), c: 0x1a191d, m: compose(0, 0.108, 0.078) });   // padded collar
  parts.push({ g: new THREE.CylinderGeometry(0.033, 0.035, 0.045, 14, 1, true), c: 0xcfc8ba, m: compose(0, 0.122, 0.08) });  // sock
  return merge(parts);
}

// ---------- legs: a tube rebuilt every frame through hip -> knee -> ankle ----------
const RINGS = 26, SEG = 16;
// radius along the leg: thigh, knee, calf, loose cuff bunched over the shoe
const PROFILE = [[0, 0.07], [0.2, 0.062], [0.46, 0.051], [0.56, 0.055], [0.72, 0.05], [0.86, 0.042], [0.93, 0.05], [1, 0.043]];
const radiusAt = (t) => {
  for (let i = 1; i < PROFILE.length; i++) if (t <= PROFILE[i][0]) {
    const [t0, r0] = PROFILE[i - 1], [t1, r1] = PROFILE[i];
    return r0 + (r1 - r0) * (t - t0) / (t1 - t0);
  }
  return PROFILE.at(-1)[1];
};

function makeLeg(material, side) {
  const pos = new Array(RINGS * (SEG + 1) * 3).fill(0), uv = [], idx = [];
  for (let i = 0; i < RINGS; i++) for (let j = 0; j <= SEG; j++) uv.push(j / SEG, i / (RINGS - 1) * 3);
  for (let i = 0; i < RINGS - 1; i++) for (let j = 0; j < SEG; j++) {
    const a = i * (SEG + 1) + j, b = a + 1, c = a + SEG + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const geo = make(pos, idx, uv, pos.slice(), null);
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  const H = new THREE.Vector3(), K = new THREE.Vector3(), A = new THREE.Vector3();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), tan = new THREE.Vector3();
  const u = new THREE.Vector3(), v = new THREE.Vector3(), axis = new THREE.Vector3(), pole = new THREE.Vector3();
  const path = Array.from({ length: RINGS }, () => new THREE.Vector3());
  const lerp = (out, p, q, t) => out.set(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t, p.z + (q.z - p.z) * t);

  function solve(hip, ankle, crouch) {
    H.copy(hip); A.copy(ankle);
    // two-bone IK: the knee bends outward and a little forward
    axis.subVectors(A, H);
    const d = axis.length(), seg = Math.max(0.47, d * (0.525 + crouch * 0.03));
    axis.normalize();
    pole.set(side, 0.25 + crouch * 0.2, -0.15).normalize();
    const along = pole.x * axis.x + pole.y * axis.y + pole.z * axis.z;
    pole.addScaledVector(axis, -along).normalize();
    K.copy(H).addScaledVector(axis, d / 2).addScaledVector(pole, Math.sqrt(Math.max(0, seg * seg - d * d / 4)));
    // sample thigh and shin with a rounded knee
    lerp(a, H, K, 0.68); lerp(c, K, A, 0.32);
    for (let i = 0; i < RINGS; i++) {
      const t = i / (RINGS - 1);
      if (t < 0.34) lerp(path[i], H, a, t / 0.34);
      else if (t > 0.66) lerp(path[i], c, A, (t - 0.66) / 0.34);
      else { const k = (t - 0.34) / 0.32; lerp(u, a, K, k); lerp(v, K, c, k); lerp(path[i], u, v, k); }
    }
    const P = geo.attributes.position, N = geo.attributes.normal;
    for (let i = 0; i < RINGS; i++) {
      const t = i / (RINGS - 1);
      tan.subVectors(path[Math.min(RINGS - 1, i + 1)], path[Math.max(0, i - 1)]).normalize();
      u.set(tan.z, 0, -tan.x);
      if (u.length() < 1e-4) u.set(1, 0, 0);
      u.normalize();
      v.set(tan.y * u.z - tan.z * u.y, tan.z * u.x - tan.x * u.z, tan.x * u.y - tan.y * u.x);
      for (let j = 0; j <= SEG; j++) {
        const ang = (j % SEG) / SEG * Math.PI * 2, cs = Math.cos(ang), sn = Math.sin(ang);
        const folds = Math.sin(t * 52 + ang * 2) * (t > 0.78 ? 0.09 : Math.abs(t - 0.5) < 0.1 ? 0.07 : 0.025);
        const pocket = t > 0.22 && t < 0.4 && cs * side > 0.5 ? 0.12 : 0;
        const r = radiusAt(t) * 1.25 * (1 + folds + pocket + 0.05 * Math.sin(ang * 3 + t * 9));
        const nx = u.x * cs + v.x * sn, ny = u.y * cs + v.y * sn, nz = u.z * cs + v.z * sn;
        const k = i * (SEG + 1) + j;
        P.setXYZ(k, path[i].x + nx * r, path[i].y + ny * r, path[i].z + nz * r);
        N.setXYZ(k, nx, ny, nz);
      }
    }
    P.needsUpdate = true; N.needsUpdate = true;
  }
  return { mesh, solve };
}

// damped spring, sub-stepped so it stays stable at low frame rates
export class Spring {
  constructor(k = 120, d = 18) { this.k = k; this.d = d; this.x = 0; this.v = 0; }
  to(target, dt) {
    for (let left = dt; left > 1e-6; left -= 1 / 120) {
      const h = Math.min(left, 1 / 120);
      this.v += ((target - this.x) * this.k - this.v * this.d) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

export function buildRider() {
  const rig = new THREE.Group();                             // BoardAndFeetRig
  const boardPivot = new THREE.Group();                      // flips, shove-its and powerslides rotate this
  const { board, wheels } = buildBoard();
  boardPivot.position.y = LIFT; board.position.y = -LIFT;
  boardPivot.add(board); rig.add(boardPivot);

  const feet = new THREE.Group(); rig.add(feet);
  const fabric = grunge({ base: [255, 255, 255], vary: 0.5, seed: 31 });
  const shoeMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: fabric, bumpMap: fabric, bumpScale: 0.6, roughness: 0.86 });
  const pantMat = new THREE.MeshStandardMaterial({ map: fabric, bumpMap: fabric, bumpScale: 2, roughness: 0.93, color: 0x3a3833, side: THREE.DoubleSide });
  const shoeGeo = shoeGeometry();
  const foot = (side) => {
    const shoe = new THREE.Mesh(shoeGeo, shoeMat), leg = makeLeg(pantMat, side);
    shoe.scale.setScalar(1.06);
    feet.add(shoe, leg.mesh);
    // stance: front (left) foot ahead and angled, rear foot turned further out
    return { side, shoe, leg, x: side * 0.08, z: side < 0 ? 0.03 : 0.22, yaw: side < 0 ? 0.24 : -0.4 };
  };
  const left = foot(-1), right = foot(1);
  rig.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });

  const shadowMat = new THREE.MeshBasicMaterial({ map: glowTexture('rgba(0,0,0,0.7)', 'rgba(0,0,0,0.38)'), transparent: true, depthWrite: false });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 1.55), shadowMat);
  rig.scale.setScalar(SCALE);               // slightly oversized so it reads well on a phone
  shadow.rotation.x = -Math.PI / 2;

  const hip = new THREE.Vector3(), ankle = new THREE.Vector3();
  const slide = new Spring(150, 19), crouch = new Spring(170, 15), lean = new Spring(90, 14), nose = new Spring(220, 20);
  let spin = 0, time = 0, wasAir = false;

  function pose(f, x, y, z, yaw, pitch, bend, sway) {
    f.shoe.position.set(x, y, z);
    f.shoe.rotation.set(pitch, yaw, 0, 'YXZ');
    ankle.set(x + Math.sin(yaw) * 0.08, y + 0.125, z + Math.cos(yaw) * 0.08);
    hip.set(f.side * 0.17 + sway, 0.3 - bend * 0.07 + y * 0.35, 1.22);   // behind and below the eye
    f.leg.solve(hip, ankle, bend);
  }

  function update(sim, dt, steer) {
    time += dt;
    const sliding = sim.braking;
    const yawNow = slide.to(sliding ? sim.slideDir * 1.48 : 0, dt);
    const k = clamp(Math.abs(yawNow) / 1.48, 0, 1);            // 0 = rolling, 1 = fully sideways
    spin -= sim.speed * dt / 0.036 * (1 - k * 0.9);
    for (const w of wheels) w.rotation.x = spin % (Math.PI * 2);

    const t = sim.tricks, u = sim.u;
    const ease = (n) => smooth(0, 1, t[n]?.p ?? 0);
    const hump = (n) => (t[n] ? Math.sin(Math.PI * t[n].p) : 0);
    // landing impulse makes the knees absorb the hit and rebound
    if (wasAir && !sim.air && sim.state === 'ride') crouch.v += 7;
    wasAir = sim.air;
    const coil = sim.air ? smooth(0, TAKEOFF, u) * (1 - smooth(TAKEOFF, 0.34, u)) : 0;
    const tucked = sim.air ? smooth(0.26, 0.45, u) * (1 - smooth(0.72, 0.98, u)) : 0;
    const bend = crouch.to(Math.max(coil, tucked * 0.7, sliding ? 0.85 : 0, sim.push >= 0 ? 0.45 : 0), dt);
    const carve = lean.to(clamp(sim.vx / 2.3, -1, 1), dt) + Math.sin(time * 1.7) * 0.05;
    // ollie: tail snaps down, nose rises, then the front foot levels it
    const snap = sim.air ? smooth(TAKEOFF - 0.04, 0.27, u) * (1 - smooth(0.3, 0.55, u)) : 0;
    const tip = nose.to(snap * 0.42 + hump('pop') * 0.35, dt);
    const buzz = sliding ? Math.sin(time * 63) * 0.012 : Math.sin(time * 37) * 0.0012 * (sim.speed / 10) * (sim.air ? 0 : 1);

    const grab = hump('grab'), tweak = hump('tweak');
    boardPivot.rotation.set(
      tip,
      yawNow - carve * 0.09 + (t.spin ? -ease('spin') * Math.PI * 2 * t.spin.dir : 0),
      (t.flip ? -ease('flip') * Math.PI * 2 * t.flip.dir : -carve * 0.13)
        + grab * 0.38 * (t.grab?.name === 'Melon' ? 1 : -1) + tweak * 0.42 * (t.tweak?.dir ?? 0) + buzz, 'YXZ');
    boardPivot.position.y = LIFT + grab * 0.14 - hump('flip') * 0.07 + tip * 0.07;
    feet.rotation.y = t.spin && t.spin.dir > 0 ? -ease('spin') * Math.PI * 2 : 0;   // body varial

    // feet clear the rotating deck
    const clear = Math.max(Math.sqrt(hump('flip')) * 0.21, Math.sqrt(hump('spin')) * (t.spin?.dir < 0 ? 0.17 : 0.05));
    const tuck = grab * 0.12 + tucked * 0.03;
    const drift = Math.sin(time * 2.3) * 0.004;

    // blend the riding stance with the powerslide stance (feet wide, across the board)
    const at = (f) => {
      const across = f.side * 0.25;
      return {
        x: f.x + (across - f.x) * k, z: f.z + (0.03 - f.z) * k,
        yaw: f.yaw + (f.side * -0.16 - f.yaw) * k,
        y: DECK_TOP + clear + tuck + buzz * 0.2,
      };
    };
    const L = at(left), R = at(right);
    L.y += tip * 0.12; R.y += -tip * 0.05;
    L.z -= tip * 0.12;
    let pitchR = tip * 0.6, pitchL = tip * 0.85;

    if (sim.push >= 0) {                                     // rear foot steps down, sweeps back, returns
      const p = sim.push / PUSH_T;
      const out = smooth(0, 0.26, p) * (1 - smooth(0.74, 1, p)), sweep = smooth(0.22, 0.74, p);
      R.x += 0.2 * out;
      R.z += out * (-0.24 + sweep * 0.5);
      R.y = DECK_TOP + (0.004 - DECK_TOP) * out + Math.sin(Math.PI * clamp(p / 0.26, 0, 1)) * 0.06
        + Math.sin(Math.PI * clamp((p - 0.72) / 0.28, 0, 1)) * 0.13;
      R.yaw *= 1 - out * 0.8;
      pitchR = -smooth(0.5, 0.74, p) * out * 0.65;           // heel lifts at the end of the kick
      L.z -= 0.04 * out; L.yaw += 0.15 * out;
    }
    const sway = carve * 0.05;
    pose(left, L.x - carve * 0.008, L.y, L.z + drift, L.yaw - steer * 0.06, pitchL, bend, sway);
    pose(right, R.x - carve * 0.008, R.y, R.z - drift, R.yaw - steer * 0.06, pitchR, bend, sway);
    return { yaw: yawNow, slide: k, crouch: bend };
  }
  return { rig, shadow, update };
}
