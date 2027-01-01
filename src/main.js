// Boot, render loop, camera rig (PlayerRoot -> CameraHeadRig, BoardAndFeetRig), UI and hooks.
import * as THREE from 'three';
import { Track, DEG } from './track.js';
import { Sim, clamp, smooth } from './sim.js';
import { Gestures } from './input.js';
import { World } from './world.js';
import { buildRider, SCALE } from './rider.js';
import { buildScenery, SUN } from './scenery.js';
import { createPost } from './post.js';
import { load, save, record } from './storage.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const settings = {
  debug: params.has('debug'),
  slowmo: params.get('slowmo') !== '0' && load('slowmo', true),
  lod: params.get('lod') || load('lod', 'auto'),
};
let seed = Number(params.get('seed')) || (Math.random() * 1e9) | 0;

// ---------- event hooks (audio can subscribe later) ----------
function hook(type, data) {
  window.onEvent?.(type, data);
  window.dispatchEvent(new CustomEvent('skate', { detail: { type, ...data } }));
}

// ---------- renderer and scene ----------
const renderer = new THREE.WebGLRenderer({ canvas: $('game'), antialias: false, powerPreference: 'high-performance' });
renderer.info.autoReset = false;
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xd9b38c, 0.0095);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const camera = new THREE.PerspectiveCamera(78, 1, 0.05, 600);
// light rig: warm key with soft shadows, sky/ground bounce, flat ambient and a rim from the sun
scene.add(new THREE.HemisphereLight(0xbcd4ee, 0x8a5c38, 1.15));
scene.add(new THREE.AmbientLight(0xffe2c4, 0.38));
const sun = new THREE.DirectionalLight(0xffd19a, 3.0);
const fill = new THREE.DirectionalLight(0xffa860, 1.1);
const KEY = new THREE.Vector3(0.38, 0.78, -0.5).normalize();     // high enough to reach into the alley
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 22, bottom: -22, near: 1, far: 90 });
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.035; sun.shadow.radius = 3;
const lamp = new THREE.PointLight(0xffc27a, 0, 12, 1.5);
scene.add(sun, sun.target, fill, fill.target, lamp);

let track = new Track(seed);
const sim = new Sim(track, onSim, { slowmo: settings.slowmo });
const world = new World(scene, track, { lowLod: settings.lod === 'low', roadSize: (window.devicePixelRatio > 2 && navigator.hardwareConcurrency >= 8) ? 768 : 512 });
const scenery = buildScenery(scene);
const rider = buildRider();

// image-based ambient light: a small warm sky captured once, for soft reflections
{
  const env = new THREE.Scene();
  env.add(new THREE.Mesh(new THREE.SphereGeometry(40, 24, 12), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `varying vec3 d;
      void main(){
        float y = d.y;
        vec3 c = y > 0.0 ? mix(vec3(0.75,0.5,0.3), vec3(0.2,0.3,0.46), smoothstep(0.0,0.6,y)) : mix(vec3(0.3,0.2,0.13), vec3(0.14,0.1,0.07), -y);
        c += vec3(1.6,1.0,0.5) * pow(max(dot(d, normalize(vec3(0.06,0.18,-1.0))), 0.0), 12.0);
        gl_FragColor = vec4(c * 0.62, 1.0);
      }`,
  })));
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(env, 0.03).texture;
  pmrem.dispose();
}

const playerRoot = new THREE.Group();   // follows the spline
const headRig = new THREE.Group();      // camera
headRig.add(camera);
const boardRoot = new THREE.Group();    // road-aligned parent of BoardAndFeetRig
boardRoot.add(rider.shadow, rider.rig);
playerRoot.add(headRig, boardRoot);
scene.add(playerRoot);
const post = createPost(renderer);

// ---------- size and adaptive resolution ----------
let tier = 0;                           // 0 full, 1 lower resolution, 2 no shadows
const TIERS = [1, 0.84, 0.72];
let quality = 1;
function setTier(next) {
  tier = next; quality = TIERS[tier];
  sun.castShadow = tier < 2;
  resize();
}
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5) * quality);
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  post.resize();
}
window.addEventListener('resize', resize);
resize();

// ---------- input ----------
const gestures = new Gestures({
  isAir: () => sim.air,
  jump: () => sim.jump(),
  push: () => sim.startPush(),
  brake: (on) => sim.setBrake(on),
  trick: (kind, dir) => sim.trick(kind, dir),
  width: () => window.innerWidth,
});
const canvas = $('game');
canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  try { canvas.setPointerCapture(e.pointerId); } catch { /* fine */ }
  if (mode === 'play') gestures.down(e.pointerId, e.clientX, e.clientY, performance.now());
});
canvas.addEventListener('pointermove', (e) => gestures.move(e.pointerId, e.clientX, e.clientY, performance.now()));
canvas.addEventListener('pointerup', (e) => gestures.up(e.pointerId, e.clientX, e.clientY, performance.now()));
canvas.addEventListener('pointercancel', (e) => gestures.cancel(e.pointerId));
for (const type of ['touchmove', 'gesturestart', 'dblclick', 'contextmenu'])
  document.addEventListener(type, (e) => { if (!e.target.closest?.('.scroll')) e.preventDefault(); }, { passive: false });

// keyboard, for testing on desktop
const keys = {};
window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.repeat || mode !== 'play') return;
  if (e.code === 'Space') sim.jump();
  const map = { ArrowUp: ['grab', 1], ArrowDown: ['flip', -1], KeyA: ['spin', -1], KeyD: ['spin', 1], KeyE: ['tweak', 1] };
  if (sim.air && map[e.code]) sim.trick(...map[e.code]);
  else if (e.code === 'ArrowUp') sim.startPush();
  else if (e.code === 'ArrowDown') sim.setBrake(true);
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; if (e.code === 'ArrowDown') sim.setBrake(false); });

// ---------- UI ----------
let mode = 'intro';                     // intro | play | pause | over
function show(next) {
  mode = next;
  $('intro').hidden = next !== 'intro';
  $('pause').hidden = next !== 'pause';
  $('over').hidden = next !== 'over';
  $('pauseBtn').hidden = next !== 'play';
  gestures.reset();
}
$('start').onclick = () => show('play');
$('pauseBtn').onclick = () => show('pause');
$('resume').onclick = () => show('play');
$('help').onclick = () => show('intro');
$('restart').onclick = $('again').onclick = () => restart();
const label = () => {
  $('optSlow').textContent = `Slow motion: ${settings.slowmo ? 'on' : 'off'}`;
  $('optLod').textContent = `Detail: ${settings.lod}`;
  $('optDebug').textContent = `Debug overlay: ${settings.debug ? 'on' : 'off'}`;
  $('debug').hidden = !settings.debug;
};
$('optSlow').onclick = () => { settings.slowmo = !settings.slowmo; sim.opts.slowmo = settings.slowmo; save('slowmo', settings.slowmo); label(); };
$('optLod').onclick = () => {
  settings.lod = { auto: 'high', high: 'low', low: 'auto' }[settings.lod] || 'auto';
  save('lod', settings.lod); world.setLow(settings.lod === 'low'); label();
};
$('optDebug').onclick = () => { settings.debug = !settings.debug; label(); };
label();
document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'play') show('pause'); });

let toastT = 0;
function toast(text) { $('toast').textContent = text; toastT = 1.6; }

function onSim(type, data) {
  hook(type, data);
  if (type === 'trickStart') toast(data.name);
  if (type === 'trickLand') toast(sim.message);
  if (type === 'land') headDip = -0.11;
  if (type === 'bail') toast(data.reason);
  if (type === 'scrape') scenery.burst(track.point(sim.s + 0.9, data.side * (sim.limit + 0.2), 0.25), 26, true);
}

function gameOver() {
  const { list, entry } = record(sim.dist, sim.bestCombo);
  $('final').textContent = `${Math.floor(sim.dist)} m`;
  $('reason').textContent = `${sim.message} · score ${sim.score} · best combo ×${sim.bestCombo}`;
  $('board').replaceChildren(...list.map((e) => {
    const li = document.createElement('li');
    if (e.at === entry.at) li.className = 'me';
    li.innerHTML = `<b>${Number(e.d) || 0} m</b><span>×${Number(e.combo) || 0}</span><span>${new Date(e.at).toLocaleDateString()}</span>`;
    return li;
  }));
  show('over');
}

function restart() {
  seed = Number(params.get('seed')) || (Math.random() * 1e9) | 0;
  track = new Track(seed);
  sim.track = track; sim.reset(); world.reset(track); scenery.reset();
  headDip = 0; smoothYaw = track.sample(sim.s).h; roll = 0; toastT = 0;
  for (let i = 0; i < 10; i++) world.update(sim.s);
  show('play');
}

// ---------- camera ----------
let headDip = 0, dipVel = 0, roll = 0, smoothYaw = 0, clock = 0, brakeMix = 0, bob = 0;
const sunScreen = new THREE.Vector3();
const EYE = 1.08, DECK = 0.12;

function frame(dt, steer) {
  const p = track.sample(sim.s);
  const ahead = track.sample(sim.s + 2.5);
  const curve = sim.cameraCurve();
  const [x, y, z] = track.point(sim.s, sim.x);
  playerRoot.position.set(x, y, z);

  const yawTarget = p.h + clamp(ahead.h - p.h, -0.35, 0.35);
  smoothYaw += (yawTarget - smoothYaw) * Math.min(1, dt * 7);
  const slope = p.slope / DEG;
  brakeMix += ((sim.braking ? 1 : 0) - brakeMix) * Math.min(1, dt * 9);

  // spring for roll (6-10 deg into turns) and the landing dip
  const lean = clamp(sim.vx / 2.3, -1, 1) * 7 + clamp(p.k * sim.speed * 5, -3, 3);
  bob += dt * (5 + sim.speed * 0.35);
  const pose = rider.update(sim, dt * sim.timeScale, steer);
  const sway = sim.air ? 0 : Math.sin(bob * 0.5) * 0.008;
  roll += (lean - roll) * Math.min(1, dt * 6);
  dipVel += (-headDip * 120 - dipVel * 14) * dt; headDip += dipVel * dt;

  const chatter = brakeMix * 0.006 + sim.speed * 0.00012 * (sim.airborne ? 0 : 1) + sim.shake * 0.04;
  const jitter = () => (Math.random() - 0.5) * chatter;
  const bail = sim.state === 'bail' ? smooth(0, 0.8, sim.bailT) : 0;

  headRig.position.set(jitter() + sway, EYE + sim.height + curve.dip + headDip - 0.08 * brakeMix - 0.05 * pose.crouch
      + (sim.air ? 0 : Math.sin(bob) * 0.006) - 0.75 * bail + jitter(),
    curve.back + 0.06 * brakeMix);
  headRig.rotation.set(0, -smoothYaw, 0, 'YXZ');
  const pitch = -20 - slope * 0.5 + curve.pitch + 4 * brakeMix - 12 * bail;
  // during a powerslide the head counters the board and keeps looking down the alley
  camera.rotation.set(pitch * DEG, sim.slideDir * pose.slide * 0.06, -(roll * (1 - bail) + curve.roll - 6 * brakeMix + 38 * bail) * DEG, 'YXZ');
  const fov = 78 + curve.fov + smooth(9, 21, sim.speed) * 4;
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = fov; camera.updateProjectionMatrix(); }

  // Board distance keeps the front truck about 72% down the screen on any slope;
  // it slides closer while the camera looks down during a jump.
  const below = (20 + 20 - slope * 0.5) * DEG;
  const look = clamp(-curve.pitch / 40, 0, 1);
  const forward = (EYE - DECK) / Math.tan(below) - 0.305 * SCALE - 0.28 * look;
  boardRoot.rotation.set(-p.slope, -smoothYaw, 0, 'YXZ');
  boardRoot.position.set(Math.sin(smoothYaw) * forward * Math.cos(p.slope), -Math.sin(p.slope) * forward, -Math.cos(smoothYaw) * forward * Math.cos(p.slope));
  rider.rig.position.set(bail * 0.5, sim.height + (sim.airborne ? 0 : Math.random() * chatter * 0.15), 0);
  rider.rig.rotation.set(bail * 1.4, -sim.vx * 0.06, bail * 2.2);
  rider.shadow.position.y = 0.006;
  rider.shadow.material.opacity = 1 / (1 + sim.height * 2.5);

  // powerslide: smoke and two skid tracks from the wheels at both ends of the sideways board
  if (sim.braking && sim.speed > 2 && pose.slide > 0.5) {
    for (const end of [-1, 1]) {
      const along = forward + Math.cos(pose.yaw) * 0.35 * end;
      const across = sim.x - Math.sin(pose.yaw) * 0.38 * end;
      const at = track.point(sim.s + along, across, 0.04);
      scenery.puff(at);
      if (Math.random() < 0.18) scenery.burst(at, 1, Math.random() < 0.35);
      scenery.skid(at[0], at[1] - 0.04, at[2], -p.h, p.slope);
    }
  }

  // lights follow the player; warm lamp and exposure ease in inside rooms
  // shadow box centred ahead of the rider, snapped to a grid so shadow edges do not shimmer
  const snap = (v) => Math.round(v * 4) / 4;
  const mid = track.point(sim.s + 12);
  sun.target.position.set(snap(mid[0]), snap(mid[1]), snap(mid[2]));
  sun.position.copy(sun.target.position).addScaledVector(KEY, 45);
  fill.position.copy(playerRoot.position).addScaledVector(SUN, 30); fill.position.y += 6;
  fill.target.position.copy(playerRoot.position);
  const here = sim.s + 1;
  const room = track.rooms.find((m) => here > m.s0 - 8 && here < m.s1 + 4);
  const inside = room ? smooth(room.s0 - 1.5, room.s0 + 1.5, here) * (1 - smooth(room.s1 - 1.5, room.s1 + 1.5, here)) : 0;
  if (room) {
    const at = clamp(here + 1.5, room.s0 + 3, room.s1 - 3);
    lamp.position.fromArray(track.point(at, 0, 2.6));
  }
  lamp.intensity = room ? 11 * smooth(room.s0 - 8, room.s0, here) : 0;
  sun.intensity = 3 - 2.2 * inside;
  post.uniforms.exposure.value += (1.05 + 0.08 * inside - post.uniforms.exposure.value) * Math.min(1, dt * 4);
  post.uniforms.flash.value = sim.state === 'bail' ? 0.35 * (1 - smooth(0, 0.5, sim.bailT)) : 0;

  camera.updateWorldMatrix(true, false);
  const camPos = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  scenery.update(camPos, track, sim.s, clock, dt * sim.timeScale);
  camera.updateMatrixWorld();
  sunScreen.copy(SUN).multiplyScalar(200).add(camPos).project(camera);
  post.uniforms.sunPos.value.set(clamp(sunScreen.x * 0.5 + 0.5, -0.2, 1.2), clamp(sunScreen.y * 0.5 + 0.5, -0.2, 1.3));
  post.uniforms.rays.value = 1 - inside * 0.8;
}

// ---------- loop ----------
let last = performance.now(), fps = 60, slowFor = 0, fastFor = 0, warm = 0;
function adapt(dt) {
  if (dt > 0.25 || mode !== 'play') return;               // tab switches and load hitches do not count
  fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
  if ((warm += dt) < 5) return;
  slowFor = fps < 45 ? slowFor + dt : 0;
  fastFor = fps > 57 ? fastFor + dt : 0;
  if (slowFor > 3 && (tier < 2 || (settings.lod === 'auto' && !world.low))) {
    slowFor = 0;
    if (tier < 2) setTier(tier + 1); else world.setLow(true);
  } else if (fastFor > 12 && tier > 0) { fastFor = 0; setTier(tier - 1); }
}

function loop(now) {
  const raw = (now - last) / 1000;
  last = now;
  const dt = Math.min(raw, 0.05);
  let steer = 0;
  if (mode === 'play') {
    steer = gestures.update(performance.now()) || (keys.ArrowRight ? 1 : 0) - (keys.ArrowLeft ? 1 : 0);
    sim.step(dt, steer);
    clock += dt * sim.timeScale;
    if (sim.state === 'bail' && sim.bailT > 1.2) gameOver();
  }
  const moving = mode === 'play' || mode === 'intro';
  world.update(sim.s);
  frame(moving ? dt : 0, steer);
  post.uniforms.time.value = clock;
  post.render(scene, camera);
  adapt(raw);

  $('dist').textContent = Math.floor(sim.dist);
  $('speed').textContent = Math.round(sim.speed * 3.6);
  $('combo').textContent = sim.combo > 1 ? `COMBO ×${sim.combo}` : '';
  if (mode === 'play') toastT -= dt;
  $('toast').style.opacity = clamp(toastT * 2, 0, 1);
  if (settings.debug) $('debug').textContent =
    `fps ${fps.toFixed(0)}  calls ${renderer.info.render.calls}  tris ${(renderer.info.render.triangles / 1000).toFixed(0)}k\n` +
    `dist ${sim.dist.toFixed(1)}  seed ${seed}\nstate ${sim.state} u ${sim.u.toFixed(2)}  timeScale ${sim.timeScale.toFixed(2)}\n` +
    `lat ${(sim.x / sim.limit).toFixed(2)}  steer ${steer}  res ${quality.toFixed(2)}  shadows ${sun.castShadow ? 'on' : 'off'}  lod ${world.low ? 'low' : 'high'}  dropped ${world.dropped}\n` +
    `pointers ${gestures.describe()}  last ${gestures.log || '-'}`;
  requestAnimationFrame(loop);
}

for (let i = 0; i < 10; i++) world.update(sim.s);
smoothYaw = track.sample(sim.s).h;
show('intro');
$('loading').remove();
window.__skate = { sim, get track() { return track; }, world };
requestAnimationFrame(loop);
