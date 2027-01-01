// Small geometry toolkit: merge with per-part vertex colour, and lofted shapes.
import * as THREE from 'three';

// parts: [{ g, c: hex, m: Matrix4 }] -> one indexed BufferGeometry with position/normal/uv/color
export function merge(parts) {
  const pos = [], nor = [], uv = [], col = [], idx = [];
  const color = new THREE.Color(), v = new THREE.Vector3(), nm = new THREE.Matrix4();
  for (const { g, c = 0xffffff, m } of parts) {
    const src = m ? g.clone().applyMatrix4(m) : g;
    if (!src.attributes.normal) src.computeVertexNormals();
    const base = pos.length / 3, P = src.attributes.position, N = src.attributes.normal, U = src.attributes.uv;
    color.set(c);
    for (let i = 0; i < P.count; i++) {
      pos.push(P.getX(i), P.getY(i), P.getZ(i));
      nor.push(N.getX(i), N.getY(i), N.getZ(i));
      uv.push(U ? U.getX(i) : 0, U ? U.getY(i) : 0);
      col.push(color.r, color.g, color.b);
    }
    if (src.index) for (let i = 0; i < src.index.count; i++) idx.push(base + src.index.getX(i));
    else for (let i = 0; i < P.count; i++) idx.push(base + i);
  }
  return make(pos, idx, uv, nor, col);
}

export function make(pos, idx, uv, nor, col) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (col) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  if (nor) g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  else g.computeVertexNormals();
  return g;
}

// Loft closed rings (arrays of [x,y,z], equal length) into a tube with end caps.
export function loft(rings) {
  const pos = [], uv = [], idx = [], n = rings[0].length;
  rings.forEach((ring, i) => ring.concat([ring[0]]).forEach((p, j) => { pos.push(...p); uv.push(j / n, i / (rings.length - 1)); }));
  const row = n + 1;
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < n; j++) {
    const a = i * row + j, b = a + 1, c = a + row, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  for (const [i, flip] of [[0, true], [rings.length - 1, false]]) {
    const centre = [0, 1, 2].map((k) => rings[i].reduce((s, p) => s + p[k], 0) / n);
    const ci = pos.length / 3; pos.push(...centre); uv.push(0.5, 0.5);
    for (let j = 0; j < n; j++) {
      const a = i * row + j, b = a + 1;
      idx.push(...(flip ? [ci, b, a] : [ci, a, b]));
    }
  }
  return make(pos, idx, uv);
}

export function compose(x, y, z, ry = 0, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
    new THREE.Vector3(sx, sy, sz));
}
