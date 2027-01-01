// Sky, sun halo, dust motes, distant hills and rooftops, sparks/dust and skid marks.
import * as THREE from 'three';
import { glowTexture, roofTexture } from './textures.js';
import { compose, make } from './geo.js';
import { rng } from './track.js';

export const SUN = new THREE.Vector3(0.06, 0.1, -1).normalize();

export function buildScenery(scene) {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(380, 24, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { sun: { value: SUN } },
    vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `uniform vec3 sun; varying vec3 d;
      float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      void main(){
        float y = max(d.y, 0.0), s = max(dot(d, sun), 0.0);
        vec3 c = mix(vec3(0.72,0.46,0.27), vec3(0.17,0.27,0.40), smoothstep(0.0,0.55,y));
        vec2 p = d.xz / (d.y + 0.18);
        float cl = smoothstep(0.52,0.82, n(p*2.2)*0.6 + n(p*6.0)*0.4) * smoothstep(0.03,0.2,y);
        c = mix(c, vec3(0.95,0.55,0.32) + s*0.4, cl*0.7);
        c += vec3(1.0,0.55,0.2)*pow(s,8.0)*0.7 + vec3(1.0,0.85,0.55)*pow(s,80.0)*1.5;
        c += vec3(12.0,9.0,5.0)*smoothstep(0.9994,0.9997,s);
        gl_FragColor = vec4(c, 1.0);
      }`,
  }));
  sky.renderOrder = -2; sky.frustumCulled = false; scene.add(sky);

  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0.55 }));
  halo.scale.setScalar(110); scene.add(halo);

  // layered hills (one mesh, two rings)
  const r = rng(77), pos = [], col = [], idx = [];
  const color = new THREE.Color();
  for (const [radius, base, amp, hex] of [[330, 4, 26, 0x9c7a55], [270, -8, 20, 0x566044]]) {
    const start = pos.length / 3, N = 72;
    color.set(hex);
    for (let i = 0; i <= N; i++) {
      const a = i / N * Math.PI * 2, top = base + Math.abs(Math.sin(a * 3.7 + radius) + Math.sin(a * 9.1)) * amp * 0.5 + r() * 4;
      for (const y of [-130, top]) { pos.push(Math.sin(a) * radius, y, -Math.cos(a) * radius); col.push(color.r, color.g, color.b); }
      if (i < N) { const k = start + i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
    }
  }
  const hills = new THREE.Mesh(make(pos, idx, null, null, col), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }));
  hills.frustumCulled = false; scene.add(hills);

  // Distant village. Houses sit on a world-fixed grid (they never move or follow you),
  // and any cell close to the road is rejected, so nothing can appear on the track.
  const N = 320, CELL = 13;
  const roofs = new THREE.InstancedMesh(new THREE.ConeGeometry(0.75, 0.45, 4), new THREE.MeshStandardMaterial({ map: roofTexture(), roughness: 0.8 }), N);
  const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.9 }), N);
  for (const m of [roofs, walls]) { m.frustumCulled = false; m.setColorAt(0, color.set(0xffffff)); m.count = 0; scene.add(m); }
  const hash = (i, j, k) => { const v = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return v - Math.floor(v); };
  let lastStep = null;
  function village(track, s) {
    const step = Math.floor(s / 12);
    if (step === lastStep) return;
    lastStep = step;
    track.extend(s + 260);
    const road = [];
    for (let q = Math.max(0, s - 60); q <= s + 250; q += 4) road.push(track.sample(q));
    const here = track.sample(s);
    let n = 0;
    const ci = Math.round(here.x / CELL), cj = Math.round(here.z / CELL);
    for (let j = cj + 3; j >= cj - 17; j--) for (let i = ci - 8; i <= ci + 8 && n < N; i++) {
      if (hash(i, j, 1) < 0.25) continue;
      const x = (i + hash(i, j, 2) * 0.6) * CELL, z = (j + hash(i, j, 3) * 0.6) * CELL;
      let best = Infinity, roadY = 0;
      for (const p of road) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < best) { best = d; roadY = p.y; } }
      const dist = Math.sqrt(best);
      if (dist < 24) continue;                                  // keep clear of the alley and its houses
      const w = 4 + hash(i, j, 4) * 4, h = 3 + hash(i, j, 5) * 4;
      const y = roadY - 8 - hash(i, j, 6) * 5 - Math.min(14, (dist - 24) * 0.3);
      const turn = hash(i, j, 7) * 3;
      walls.setMatrixAt(n, compose(x, y, z, turn, 0, 0, w, h, w * 0.8));
      walls.setColorAt(n, color.set([0x6fae9c, 0xd9caa2, 0xbfae94, 0x5c8f84][(hash(i, j, 8) * 4) | 0]));
      roofs.setMatrixAt(n, compose(x, y + h / 2 + w * 0.2, z, turn + Math.PI / 4, 0, 0, w, w * 0.9, w * 0.85));
      roofs.setColorAt(n, color.set([0xb5593a, 0xc9c9c4, 0x9a5a40, 0x8a4a38][(hash(i, j, 9) * 4) | 0]));
      n++;
    }
    for (const m of [walls, roofs]) { m.count = n; m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
  }

  const points = (n, size, material) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size, vertexColors: true, map: glowTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0.6)'), transparent: true, depthWrite: false, ...material }));
    pts.frustumCulled = false; scene.add(pts);
    return pts;
  };

  // sunlit dust motes drifting in a box around the camera
  const motes = points(110, 0.035, { blending: THREE.AdditiveBlending, opacity: 0.6 });
  const moteHome = Array.from({ length: 110 }, () => [r() * 6, r() * 3.5, r() * 12, r() * 6]);
  for (let i = 0; i < 110; i++) motes.geometry.attributes.color.setXYZ(i, 1, 0.78, 0.45);
  const wrap = (v, n) => ((v % n) + n) % n;
  function dust(cam, time) {
    const a = motes.geometry.attributes.position;
    moteHome.forEach(([x, y, z, ph], i) => a.setXYZ(i,
      cam.x - 3 + wrap(x - cam.x + Math.sin(time * 0.3 + ph) * 0.4, 6),
      cam.y - 2 + wrap(y - cam.y + Math.sin(time * 0.5 + ph) * 0.2, 3.5),
      cam.z - 11 + wrap(z - cam.z, 12)));
    a.needsUpdate = true;
  }

  // sparks and brake dust share one ring buffer
  const MAX = 220, fx = points(MAX, 0.06, { opacity: 0.85 });
  const parts = Array.from({ length: MAX }, () => ({ life: 0, v: [0, 0, 0], p: [0, -999, 0], g: 0 }));
  let head = 0;
  function emit(p, v, hex, life, gravity) {
    const q = parts[head];
    q.p = [...p]; q.v = [...v]; q.life = life; q.g = gravity;
    color.set(hex); fx.geometry.attributes.color.setXYZ(head, color.r, color.g, color.b);
    fx.geometry.attributes.color.needsUpdate = true;
    head = (head + 1) % MAX;
  }
  function burst(p, n, spark) {
    for (let i = 0; i < n; i++) {
      const v = [(r() - 0.5) * (spark ? 4 : 1), r() * (spark ? 2.5 : 0.8), (r() - 0.5) * (spark ? 4 : 1)];
      emit(p, v, spark ? (r() < 0.5 ? 0xffd070 : 0xff8a30) : 0xb79b7c, spark ? 0.2 + r() * 0.3 : 0.4 + r() * 0.5, spark ? 9 : -0.4);
    }
  }
  function particles(dt) {
    const a = fx.geometry.attributes.position;
    parts.forEach((q, i) => {
      if (q.life > 0) {
        q.life -= dt; q.v[1] -= q.g * dt;
        for (let k = 0; k < 3; k++) q.p[k] += q.v[k] * dt;
      }
      if (q.life > 0) a.setXYZ(i, ...q.p); else a.setXYZ(i, 0, -9999, 0);
    });
    a.needsUpdate = true;
  }

  // soft tyre smoke for the powerslide
  const PUFF = 90, smoke = points(PUFF, 0.26, { opacity: 0.22 });
  const puffs = Array.from({ length: PUFF }, () => ({ life: 0, p: [0, -999, 0], v: [0, 0, 0] }));
  let puffHead = 0;
  function puff(p) {
    const q = puffs[puffHead];
    q.p = [...p]; q.v = [(r() - 0.5) * 0.9, 0.25 + r() * 0.5, (r() - 0.5) * 0.9]; q.life = 0.35 + r() * 0.35;
    smoke.geometry.attributes.color.setXYZ(puffHead, 0.86, 0.74, 0.6);
    smoke.geometry.attributes.color.needsUpdate = true;
    puffHead = (puffHead + 1) % PUFF;
  }
  function smokeUpdate(dt) {
    const a = smoke.geometry.attributes.position;
    puffs.forEach((q, i) => {
      if (q.life > 0) { q.life -= dt; for (let k = 0; k < 3; k++) q.p[k] += q.v[k] * dt; }
      if (q.life > 0) a.setXYZ(i, ...q.p); else a.setXYZ(i, 0, -9999, 0);
    });
    a.needsUpdate = true;
  }

  const skids = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.06, 0.5),
    new THREE.MeshBasicMaterial({ color: 0x120d09, transparent: true, opacity: 0.4, depthWrite: false }), 320);
  skids.frustumCulled = false; skids.count = 0; scene.add(skids);
  let skidHead = 0;
  function skid(x, y, z, yaw, slope) {
    skids.setMatrixAt(skidHead, compose(x, y + 0.012, z, yaw, -slope - Math.PI / 2, 0));
    skidHead = (skidHead + 1) % 320;
    skids.count = Math.max(skids.count, skidHead || 320);
    skids.instanceMatrix.needsUpdate = true;
  }

  function update(camPos, track, s, time, dt) {
    sky.position.copy(camPos);
    hills.position.set(camPos.x, camPos.y - 34, camPos.z);
    halo.position.copy(SUN).multiplyScalar(300).add(camPos);
    village(track, s); dust(camPos, time); particles(dt); smokeUpdate(dt);
  }
  function reset() { lastStep = null; skids.count = 0; skidHead = 0; parts.forEach((q) => (q.life = 0)); puffs.forEach((q) => (q.life = 0)); }
  return { update, burst, puff, skid, reset, sky };
}
