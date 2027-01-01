// All surfaces are painted on 2D canvases at load time: albedo, normal (from a height
// field) and roughness. The road's bumps live only here; its geometry stays smooth.
import * as THREE from 'three';
import { rng } from './track.js';

const canvas = (w, h = w) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

function toTexture(c, srgb = false, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// tileable value noise, 0..1
function noise(w, h, cells, r) {
  const cx = cells, cy = Math.max(1, Math.round(cells * h / w));
  const g = Float32Array.from({ length: cx * cy }, () => r());
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = y / h * cy, iy = fy | 0, ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < w; x++) {
      const fx = x / w * cx, ix = fx | 0, tx = fx - ix, sx = tx * tx * (3 - 2 * tx);
      const a = g[(iy % cy) * cx + ix % cx], b = g[(iy % cy) * cx + (ix + 1) % cx];
      const c = g[((iy + 1) % cy) * cx + ix % cx], d = g[((iy + 1) % cy) * cx + (ix + 1) % cx];
      out[y * w + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
    }
  }
  return out;
}

function fill(w, h, fn) {
  const c = canvas(w, h), ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, px = fn(i, x, y);
    img.data[i * 4] = px[0]; img.data[i * 4 + 1] = px[1]; img.data[i * 4 + 2] = px[2]; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function normalFrom(height, w, h, strength) {
  return fill(w, h, (i, x, y) => {
    const dx = (height[y * w + (x + 1) % w] - height[y * w + (x + w - 1) % w]) * strength;
    const dy = (height[((y + 1) % h) * w + x] - height[((y + h - 1) % h) * w + x]) * strength;
    const l = Math.hypot(dx, dy, 1);
    return [127.5 - 127.5 * dx / l, 127.5 + 127.5 * dy / l, 127.5 + 127.5 / l];
  });
}

// u = across the alley (edges get moss and dirt), v = along it.
export function roadTextures(size = 512) {
  const w = size, h = size * 2, r = rng(7);
  const macro = noise(w, h, 3, r), mid = noise(w, h, 14, r), fine = noise(w, h, 90, r), moss = noise(w, h, 22, r);
  const height = new Float32Array(w * h), rough = new Float32Array(w * h);
  const color = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const x = i % w, edge = Math.min(x, w - 1 - x) / w;
    const m = macro[i], d = mid[i], f = fine[i];
    const v = 0.72 + m * 0.35 + (d - 0.5) * 0.22 + (f - 0.5) * 0.2;
    let cr = 138 * v, cg = 127 * v, cb = 112 * v;
    const dirt = Math.max(0, 1 - edge / 0.13) * (0.5 + d);
    cr += (78 - cr) * Math.min(1, dirt * 0.8); cg += (62 - cg) * Math.min(1, dirt * 0.8); cb += (44 - cb) * Math.min(1, dirt * 0.8);
    const green = Math.max(0, Math.min(1, (moss[i] - 0.52) * 4 * Math.max(0, 1 - edge / 0.17)));
    cr += (58 - cr) * green; cg += (74 - cg) * green; cb += (32 - cb) * green;
    const ao = 1 - 0.45 * Math.max(0, 1 - edge / 0.045);
    color.set([cr * ao, cg * ao, cb * ao], i * 3);
    height[i] = m * 2.6 + d * 0.7 + f * 0.45 + green * 0.4;   // m = slow undulation, normal map only
    rough[i] = 0.72 + (d - 0.5) * 0.5 + green * 0.2;
  }
  const put = (x, y, fn) => { const i = ((y % h + h) % h) * w + ((x % w + w) % w); fn(i); };
  const shade = (i, k) => { color[i * 3] *= k; color[i * 3 + 1] *= k; color[i * 3 + 2] *= k; };
  // kerikil: sharp angular pebbles, denser toward the edges
  const count = Math.round(size * size / 120);
  for (let n = 0; n < count; n++) {
    let x = (r() * w) | 0; const y = (r() * h) | 0;
    if (r() < 0.35) x = (r() < 0.5 ? r() * w * 0.14 : w - r() * w * 0.14) | 0;
    const rad = (0.7 + r() * r() * 3.6) * size / 512, tone = 0.6 + r() * 0.9, ang = r() * 3;
    const R = Math.ceil(rad) + 1;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const a = Math.atan2(dy, dx), dist = Math.hypot(dx, dy) / (rad * (1 + 0.25 * Math.sin(a * 3 + ang)));
      if (dist < 1) put(x + dx, y + dy, (i) => { shade(i, tone * (dy < 0 ? 1.12 : 0.9)); height[i] += (1 - dist * dist) * 1.3; rough[i] = 0.5 + r() * 0.3; });
      else if (dist < 1.5 && dy > 0) put(x + dx, y + dy, (i) => shade(i, 0.78));
    }
  }
  // cracks
  const crack = (x, y, ang, len, wide) => {
    for (let n = 0; n < len; n++) {
      ang += (r() - 0.5) * 0.7; x += Math.cos(ang); y += Math.sin(ang);
      for (let k = 0; k < wide; k++) put((x | 0) + k, y | 0, (i) => { shade(i, 0.5); height[i] -= 1.1; rough[i] = 0.95; });
      if (r() < 0.012) crack(x, y, ang + (r() - 0.5) * 2.4, len * 0.3, 1);
    }
  };
  for (let n = 0; n < 11; n++) crack(r() * w, r() * h, r() * 6.3, size * (0.2 + r() * 0.5), r() < 0.3 ? 2 : 1);
  // slab seams (periods divide h so the tile wraps) and a few patched rectangles
  for (const sy of [0, h * 0.27, h * 0.52, h * 0.79]) for (let x = 0; x < w; x++) {
    const wob = Math.round(Math.sin(x / w * 12.57 + sy) * size / 170);
    for (let k = -2; k <= 2; k++) put(x, (sy | 0) + wob + k, (i) => { shade(i, 0.55 + Math.abs(k) * 0.15); height[i] -= 1.6 - Math.abs(k) * 0.6; });
  }
  for (let n = 0; n < 4; n++) {
    const px = r() * w * 0.7, py = r() * h, pw = w * (0.15 + r() * 0.3), ph = w * (0.15 + r() * 0.35), tone = r() < 0.5 ? 0.8 : 1.18;
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
      const e = Math.min(x, y, pw - x, ph - y);
      put((px + x) | 0, (py + y) | 0, (i) => { shade(i, e < 2 ? 0.7 : tone); height[i] = height[i] * 0.6 + (e < 2 ? 0 : 1.4); });
    }
  }
  const map = fill(w, h, (i) => [color[i * 3], color[i * 3 + 1], color[i * 3 + 2]]);
  const rm = fill(w, h, (i) => { const v = Math.max(0.45, Math.min(0.95, rough[i])) * 255; return [v, v, v]; });
  return {
    map: toTexture(map, true), normalMap: toTexture(normalFrom(height, w, h, 1.25 * size / 512)),
    roughnessMap: toTexture(rm),
  };
}

export function gripTextures() {
  const s = 512, r = rng(11), blotch = noise(s, s, 6, r), speck = noise(s, s, 256, r);
  const map = fill(s, s, (i) => {
    const dust = Math.max(0, blotch[i] - 0.5) * 2, g = r();
    const v = 24 + speck[i] * 22 + (g > 0.985 ? 90 : 0);
    return [v + dust * 70, v + dust * 55, v + dust * 38];
  });
  const height = Float32Array.from({ length: s * s }, () => r());
  return { map: toTexture(map, true), normalMap: toTexture(normalFrom(height, s, s, 0.9)) };
}

// generic mottled surface; `base` rgb, `vary` contrast, `peel` exposes plaster beneath
export function grunge({ base = [200, 200, 200], vary = 0.25, peel = 0, streak = 0, seed = 3, size = 256 } = {}) {
  const r = rng(seed), a = noise(size, size, 5, r), b = noise(size, size, 24, r), c = noise(size, size, 96, r);
  const str = noise(size, 1, 40, r);
  return toTexture(fill(size, size, (i, x, y) => {
    let v = 1 + (a[i] - 0.5) * vary * 1.6 + (b[i] - 0.5) * vary + (c[i] - 0.5) * vary;
    v *= 1 - streak * Math.max(0, str[x] - 0.5) * (1 - y / size);
    if (peel && a[i] * 0.6 + b[i] * 0.4 > 1 - peel) return [205 * v, 188 * v, 158 * v];
    return [base[0] * v, base[1] * v, base[2] * v];
  }), true);
}

export function roofTexture() {
  const s = 256, r = rng(21), rust = noise(s, s, 7, r), g = noise(s, s, 60, r);
  return toTexture(fill(s, s, (i, x) => {
    const rib = 0.75 + 0.35 * Math.sin(x / s * Math.PI * 2 * 14);
    const k = Math.max(0, Math.min(1, (rust[i] - 0.45) * 3));
    const v = rib * (0.85 + g[i] * 0.3);
    return [(215 - k * 40) * v, (205 - k * 100) * v, (195 - k * 130) * v];
  }), true);
}

export function leafTexture() {
  const c = canvas(256, 128), x = c.getContext('2d'), r = rng(5);
  x.translate(0, 64);
  for (let i = 0; i < 90; i++) {                    // ragged leaflets along a midrib
    const px = 6 + i / 90 * 244, len = 62 * Math.sin(Math.PI * (0.08 + 0.9 * i / 90));
    const g = 90 + r() * 70;
    for (const side of [-1, 1]) {
      x.strokeStyle = `rgb(${g * 0.55 | 0},${g | 0},${g * 0.25 | 0})`; x.lineWidth = 4.5;
      x.beginPath(); x.moveTo(px, 0); x.lineTo(px + 14, side * len * (0.85 + r() * 0.15)); x.stroke();
    }
  }
  x.strokeStyle = '#b7b04a'; x.lineWidth = 4; x.beginPath(); x.moveTo(0, 0); x.lineTo(252, 0); x.stroke();
  return toTexture(c, true, false);
}

export function chevronTexture(dir = -1) {
  const c = canvas(256, 192), x = c.getContext('2d');
  x.fillStyle = '#f0b418'; x.fillRect(0, 0, 256, 192);
  x.strokeStyle = '#17140f'; x.lineWidth = 8; x.strokeRect(8, 8, 240, 176);
  x.lineWidth = 24; x.lineJoin = 'miter';
  for (let i = 0; i < 3; i++) {
    const cx = 62 + i * 66;
    x.beginPath(); x.moveTo(cx - 20 * dir, 44); x.lineTo(cx + 20 * dir, 96); x.lineTo(cx - 20 * dir, 148); x.stroke();
  }
  return toTexture(c, true, false);
}

export function glowTexture(inner = 'rgba(255,244,214,1)', mid = 'rgba(255,176,90,0.35)') {
  const c = canvas(128), x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 2, 64, 64, 64);
  g.addColorStop(0, inner); g.addColorStop(0.25, mid); g.addColorStop(1, 'rgba(255,150,60,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return toTexture(c, true, false);
}
