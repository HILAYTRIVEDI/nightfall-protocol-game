import * as THREE from 'three';
import { PI, TAU, UP, V3, _c1, _m1, _q1, _v1, _v2, _v3, clamp, mulberry, sstep } from './core.js';
import { M, TILE } from './materials.js';
import { Physics } from './physics.js';
import { lump } from './rig.js';

/* ============================================================================
   6. GEOMETRY TOOLS — merged static batches, lofted organic shapes
   ========================================================================== */
/** Accumulates geometry per (material, 43 m chunk), then emits one mesh each. */
class Builder {
  constructor() { this.b = new Map(); this.m = new THREE.Matrix4(); this.yaw = 0; this.stack = []; }
  at(x, y, z, yaw, fn) { this.stack.push([this.m.clone(), this.yaw]); this.m.multiply(_m1.makeRotationY(yaw).setPosition(x, y, z)); this.yaw += yaw; fn(); [this.m, this.yaw] = this.stack.pop(); }
  world(x, y, z, o = new V3()) { return o.set(x, y, z).applyMatrix4(this.m); }
  bucket(mt, x, z) { const tg = this.tag || '', q = tg ? 21.5 : 43, k = `${mt}|${tg}|${Math.floor((x + 129) / q)}|${Math.floor((z + 129) / q)}`; let b = this.b.get(k); if (!b) this.b.set(k, b = { mt, tg, p: [], n: [], u: [], c: [], i: [] }); return b; }
  /** Box standing on y. o: {col, solid, tilt:[rx,ry,rz], uv, bottom, ...collider flags} */
  box(mt, x, y, z, w, h, d, o = {}) {
    const wc = this.world(x, y + h / 2, z), b = this.bucket(mt, wc.x, wc.z), T = 1 / (TILE[mt] || 1), c = _c1.set(o.col ?? 0xffffff), M4 = new THREE.Matrix4().compose(new V3(x, y + h / 2, z), o.tilt ? new THREE.Quaternion().setFromEuler(new THREE.Euler(...o.tilt)) : new THREE.Quaternion(), new V3(1, 1, 1)).premultiply(this.m);
    const X = w / 2, Y = h / 2, Z = d / 2, ox = wc.x * T, oz = wc.z * T;
    const face = (nx, ny, nz, pts, us) => { const s = b.p.length / 3; pts.forEach((p, k) => { _v1.set(...p).applyMatrix4(M4); b.p.push(_v1.x, _v1.y, _v1.z); _v2.set(nx, ny, nz).transformDirection(M4); b.n.push(_v2.x, _v2.y, _v2.z); b.u.push(us[k][0], us[k][1]); b.c.push(c.r, c.g, c.b); }); b.i.push(s, s + 1, s + 2, s, s + 2, s + 3); };
    const vy = (y) * T, q = (a, bb, o1, o2) => o.uv ? o.uv : [[o1, o2], [o1 + a * T, o2], [o1 + a * T, o2 + bb * T], [o1, o2 + bb * T]];
    face(0, 0, 1, [[-X, -Y, Z], [X, -Y, Z], [X, Y, Z], [-X, Y, Z]], q(w, h, ox, vy)); face(0, 0, -1, [[X, -Y, -Z], [-X, -Y, -Z], [-X, Y, -Z], [X, Y, -Z]], q(w, h, ox, vy));
    face(1, 0, 0, [[X, -Y, Z], [X, -Y, -Z], [X, Y, -Z], [X, Y, Z]], q(d, h, oz, vy)); face(-1, 0, 0, [[-X, -Y, -Z], [-X, -Y, Z], [-X, Y, Z], [-X, Y, -Z]], q(d, h, oz, vy));
    face(0, 1, 0, [[-X, Y, Z], [X, Y, Z], [X, Y, -Z], [-X, Y, -Z]], q(w, d, ox, -oz)); if (wc.y - Y > .3 || o.bottom) face(0, -1, 0, [[-X, -Y, -Z], [X, -Y, -Z], [X, -Y, Z], [-X, -Y, Z]], q(w, d, ox, oz));
    if (o.solid) return this.solid(x, y, z, w, h, d, o);
  }
  solid(x, y, z, w, h, d, o = {}) { const wc = this.world(x, y, z), r = o.tilt ? o.tilt[1] : 0, { col, tilt, uv, solid, ...f } = o; return Physics.add(wc.x, wc.z, w / 2, d / 2, this.yaw + r, wc.y, wc.y + h, f); }
  /** Merge any BufferGeometry in, placed by local matrix. */
  geo(mt, g, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx, col = 0xffffff) {
    const M4 = new THREE.Matrix4().compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new V3(sx, sy, sz)).premultiply(this.m), wc = _v1.setFromMatrixPosition(M4), b = this.bucket(mt, wc.x, wc.z), N3 = new THREE.Matrix3().getNormalMatrix(M4), c = _c1.set(col), s = b.p.length / 3, P = g.attributes.position, N = g.attributes.normal, Q = g.attributes.uv, C = g.attributes.color;
    for (let i = 0; i < P.count; i++) { _v1.fromBufferAttribute(P, i).applyMatrix4(M4); _v2.fromBufferAttribute(N, i).applyMatrix3(N3).normalize(); b.p.push(_v1.x, _v1.y, _v1.z); b.n.push(_v2.x, _v2.y, _v2.z); b.u.push(Q ? Q.getX(i) : 0, Q ? Q.getY(i) : 0); b.c.push(c.r * (C ? C.getX(i) : 1), c.g * (C ? C.getY(i) : 1), c.b * (C ? C.getZ(i) : 1)); }
    if (g.index) for (let i = 0; i < g.index.count; i++) b.i.push(s + g.index.getX(i)); else for (let i = 0; i < P.count; i++) b.i.push(s + i);
  }
  cyl(mt, x, y, z, r0, r1, h, col, seg = 8, rx = 0, rz = 0) { this.geo(mt, new THREE.CylinderGeometry(r1, r0, h, seg), x, y, z, rx, 0, rz, 1, 1, 1, col); }
  /** Thin beam between two points (cables, branches, braces). */
  beam(mt, a, b, r0, r1, col, seg = 5) { const d = _v3.subVectors(b, a), l = d.length(); const e = new THREE.Euler().setFromQuaternion(_q1.setFromUnitVectors(UP, d.normalize())); this.geo(mt, new THREE.CylinderGeometry(r1, r0, l, seg, 1, true), (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, e.x, e.y, e.z, 1, 1, 1, col); }
  /** Run fn with a level-of-detail tag: 'd' = fine trim (no sun shadow, near only), 'i' = room contents (nearer still). */
  lod(tag, fn) { const o = this.tag; this.tag = this.tag || tag; fn(); this.tag = o; }
  flush(parent) {
    this.tiers = this.tiers || [];
    for (const b of this.b.values()) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(b.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(b.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(b.c, 3)); g.setIndex(b.i); g.computeBoundingSphere();
      const m = new THREE.Mesh(g, M[b.mt]); m.matrixAutoUpdate = false; m.receiveShadow = true; m.castShadow = !['graf', 'paint', 'glow', 'asphalt', 'carglass', 'lens', 'window', 'sidewalk'].includes(b.mt); if (b.mt === 'graf' || b.mt === 'paint') m.renderOrder = 1; else if (b.mt === 'carglass' || b.mt === 'lens') m.renderOrder = 3; if (b.tg) { this.tiers.push({ m, tg: b.tg, c: g.boundingSphere.center, r: g.boundingSphere.radius }); if (b.tg === 'd') m.castShadow = false; } parent.add(m);
    }
    this.b.clear();
  }
}

/** Skin a closed tube over elliptical rings [y, rx, rz, cx, cz]. angle 0 faces −Z. */
function loft(rings, seg, color, shape) {
  const p = [], c = [], u = [], ix = [], n = rings.length, W = seg + 1, col = new THREE.Color(), v = new V3();
  rings.forEach((r, i) => { for (let j = 0; j <= seg; j++) {
    const a = PI + j / seg * TAU, y = r[0]; v.set((r[3] || 0) + r[1] * Math.sin(a), y, (r[4] || 0) - r[2] * Math.cos(a)); let ang = a % TAU; if (ang > PI) ang -= TAU; if (shape) shape(v, ang, y, i);
    p.push(v.x, v.y, v.z); u.push(j / seg * TAU * (r[1] + r[2]), y * 2); col.set(0xffffff); color && color(col, ang, y, v, i); c.push(col.r, col.g, col.b);
  } });
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) { const a = i * W + j, b = a + 1, d = a + W, e = b + W; ix.push(a, d, b, b, d, e); }
  for (const [i, f] of [[0, 1], [n - 1, 0]]) { const r = rings[i], k = p.length / 3; p.push(r[3] || 0, r[0] + (f ? -.3 : .3) * Math.min(r[1], r[2]), r[4] || 0); u.push(.5, r[0]); const q = i * W * 3; c.push(c[q], c[q + 1], c[q + 2]); for (let j = 0; j < seg; j++) { const a = i * W + j, b = a + 1; f ? ix.push(k, a, b) : ix.push(k, b, a); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.setIndex(ix); g.computeVertexNormals(); const N = g.attributes.normal;     // weld normals across the UV seam
  for (let i = 0; i < n; i++) { const a = i * W, b = a + seg; v.set(N.getX(a) + N.getX(b), N.getY(a) + N.getY(b), N.getZ(a) + N.getZ(b)).normalize(); N.setXYZ(a, v.x, v.y, v.z); N.setXYZ(b, v.x, v.y, v.z); } return g;
}
/** Merge [geometry, x,y,z, rx,ry,rz, colour?, scale?] into a single geometry. */
function merge(list) {
  const p = [], n = [], u = [], c = [], ix = [];
  for (const [g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, col, sc = 1] of list) {
    const m = new THREE.Matrix4().compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), Array.isArray(sc) ? new V3(...sc) : new V3(sc, sc, sc)), N3 = new THREE.Matrix3().getNormalMatrix(m), s = p.length / 3, A = g.attributes, k = new THREE.Color(col ?? 0xffffff), a = new V3();
    for (let i = 0; i < A.position.count; i++) { a.fromBufferAttribute(A.position, i).applyMatrix4(m); p.push(a.x, a.y, a.z); a.fromBufferAttribute(A.normal, i).applyMatrix3(N3).normalize(); n.push(a.x, a.y, a.z); u.push(A.uv ? A.uv.getX(i) : 0, A.uv ? A.uv.getY(i) : 0); if (A.color && col === undefined) c.push(A.color.getX(i), A.color.getY(i), A.color.getZ(i)); else c.push(k.r, k.g, k.b); }
    if (g.index) for (let i = 0; i < g.index.count; i++) ix.push(s + g.index.getX(i)); else for (let i = 0; i < A.position.count; i++) ix.push(s + i);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.setIndex(ix); return g;
}
const BoxG = (w, h, d) => new THREE.BoxGeometry(w, h, d), CylG = (a, b, h, s = 10) => new THREE.CylinderGeometry(a, b, h, s), SphG = (r, a = 10, b = 8) => new THREE.SphereGeometry(r, a, b);

/* ============================================================================
   6b. MODELLING KIT — bevels, openings, lofted grids, corrugation
   Extends Builder. Decorative randomness comes from `DR`, never from the layout
   RNG, so adding detail cannot move a wall, a crate or a spawn point.
   ========================================================================== */
let DR = mulberry(9001); const XR = mulberry(777);
const dr = (a = 1, b) => b === undefined ? DR() * a : a + DR() * (b - a), dpick = (a) => a[Math.floor(DR() * a.length)];
const NO_BEVEL = new Set(['glass', 'sign', 'signLit', 'graf', 'paint', 'glow', 'window', 'asphalt', 'carglass']);
const _ba = new V3(), _bb2 = new V3(), _bc = new V3(), _bd = new V3(), _bn = new V3();
Object.assign(Builder.prototype, {
  /** Six faces, twelve bevels, eight corner triangles from 24 vertices with face normals: edges shade round. */
  bevelBox(mt, x, y, z, w, h, d, o, b) {
    const wc = this.world(x, y + h / 2, z), k = this.bucket(mt, wc.x, wc.z), T = 1 / (TILE[mt] || 1), c = _c1.set(o.col ?? 0xffffff), M4 = new THREE.Matrix4().compose(new V3(x, y + h / 2, z), o.tilt ? new THREE.Quaternion().setFromEuler(new THREE.Euler(...o.tilt)) : new THREE.Quaternion(), new V3(1, 1, 1)).premultiply(this.m);
    const H = [w / 2, h / 2, d / 2], s0 = k.p.length / 3, off = [wc.x * T, y * T, wc.z * T], id = (a, sx, sy, sz) => s0 + a * 8 + (sx > 0 ? 1 : 0) + (sy > 0 ? 2 : 0) + (sz > 0 ? 4 : 0);
    for (let a = 0; a < 3; a++) for (const sz of [-1, 1]) for (const sy of [-1, 1]) for (const sx of [-1, 1]) { const S = [sx, sy, sz], q = [0, 1, 2].map(i => S[i] * (H[i] - (i === a ? 0 : b))); _v1.set(...q).applyMatrix4(M4); k.p.push(_v1.x, _v1.y, _v1.z); _v2.set(a === 0 ? sx : 0, a === 1 ? sy : 0, a === 2 ? sz : 0).transformDirection(M4); k.n.push(_v2.x, _v2.y, _v2.z); k.u.push(a === 0 ? off[2] - q[2] * T : off[0] + q[0] * T, a === 1 ? -off[2] - q[2] * T : off[1] + (q[1] + H[1]) * T); k.c.push(c.r, c.g, c.b); }
    const tri = (i, j, l) => { _ba.fromArray(k.p, i * 3); _bb2.fromArray(k.p, j * 3).sub(_ba); _bc.fromArray(k.p, l * 3).sub(_ba); _bn.crossVectors(_bb2, _bc); _bd.set(k.n[i * 3] + k.n[j * 3] + k.n[l * 3], k.n[i * 3 + 1] + k.n[j * 3 + 1] + k.n[l * 3 + 1], k.n[i * 3 + 2] + k.n[j * 3 + 2] + k.n[l * 3 + 2]); _bn.dot(_bd) >= 0 ? k.i.push(i, j, l) : k.i.push(i, l, j); }, quad = (p, q, r, s) => { tri(p, q, r); tri(p, r, s); }, P = [-1, 1];
    for (const s of P) { quad(id(0, s, -1, -1), id(0, s, 1, -1), id(0, s, 1, 1), id(0, s, -1, 1)); if (s > 0 || wc.y - H[1] > .3 || o.bottom || o.tilt) quad(id(1, -1, s, -1), id(1, 1, s, -1), id(1, 1, s, 1), id(1, -1, s, 1)); quad(id(2, -1, -1, s), id(2, 1, -1, s), id(2, 1, 1, s), id(2, -1, 1, s)); }
    for (const s of P) for (const t of P) { quad(id(0, s, t, -1), id(0, s, t, 1), id(1, s, t, 1), id(1, s, t, -1)); quad(id(0, s, -1, t), id(0, s, 1, t), id(2, s, 1, t), id(2, s, -1, t)); quad(id(1, -1, s, t), id(1, 1, s, t), id(2, 1, s, t), id(2, -1, s, t)); for (const r of P) tri(id(0, s, t, r), id(1, s, t, r), id(2, s, t, r)); }
    if (o.solid) return this.solid(x, y, z, w, h, d, o);
  },
  /** Planar quad with world-projected UVs, so neighbouring pieces share one continuous texture. */
  quad(mt, a, b, c, d, col = 0xffffff, uv) {
    const V = [a, b, c, d].map(p => new V3(...p).applyMatrix4(this.m)), n = _bn.subVectors(V[1], V[0]).cross(_ba.subVectors(V[3], V[0])).normalize(), k = this.bucket(mt, V[0].x, V[0].z), s = k.p.length / 3, T = 1 / (TILE[mt] || 1), C = _c1.set(col), ay = Math.abs(n.y) > .7, az = Math.abs(n.z) > Math.abs(n.x);
    V.forEach((p, i) => { k.p.push(p.x, p.y, p.z); k.n.push(n.x, n.y, n.z); uv ? k.u.push(uv[i][0], uv[i][1]) : ay ? k.u.push(p.x * T, -p.z * T) : k.u.push((az ? p.x : p.z) * T, p.y * T); k.c.push(C.r, C.g, C.b); }); k.i.push(s, s + 1, s + 2, s, s + 2, s + 3);
  },
  /** Wall facing +Z at `z`, with rectangular holes [x0,x1,y0,y1] given modelled reveals `dep` deep. */
  wall(mt, x0, x1, y0, y1, z, holes, dep, col = 0xffffff, rev = col) {
    const uq = (a) => [...new Set(a.map(v => +v.toFixed(3)))].sort((p, q) => p - q), X = uq([x0, x1, ...holes.flatMap(h => [h[0], h[1]])]), Y = uq([y0, y1, ...holes.flatMap(h => [h[2], h[3]])]);
    for (let j = 0; j < Y.length - 1; j++) { let run = null; for (let i = 0; i < X.length; i++) { const mx = (X[i] + X[i + 1]) / 2, my = (Y[j] + Y[j + 1]) / 2, solid = i < X.length - 1 && !holes.some(h => mx > h[0] && mx < h[1] && my > h[2] && my < h[3]); if (solid && run === null) run = X[i]; if (!solid && run !== null) { this.quad(mt, [run, Y[j], z], [X[i], Y[j], z], [X[i], Y[j + 1], z], [run, Y[j + 1], z], col); run = null; } } }
    for (const [a, b, c, d] of holes) { const q = z - dep; this.quad(mt, [a, c, q], [a, d, q], [a, d, z], [a, c, z], rev); this.quad(mt, [b, d, q], [b, c, q], [b, c, z], [b, d, z], rev); this.quad(mt, [a, d, q], [b, d, q], [b, d, z], [a, d, z], rev); this.quad(mt, [b, c, q], [a, c, q], [a, c, z], [b, c, z], rev); }
  },
  /** Smooth parametric surface. fn(i,j) → [x,y,z]; opt.cell(i,j) → {mt,col}|null to skip a cell. */
  grid(mt, nu, nv, fn, opt = {}) {
    const P = [], N = []; for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) P.push(new V3(...fn(i, j))); const at = (i, j) => P[clamp(j, 0, nv) * (nu + 1) + clamp(i, 0, nu)], fl = opt.flip ? -1 : 1;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const wrap = opt.wrap, a = wrap ? at(i === nu ? 1 : i + 1, j) : at(i + 1, j), b = wrap ? at(i === 0 ? nu - 1 : i - 1, j) : at(i - 1, j); N.push(new V3().subVectors(a, b).cross(_ba.subVectors(at(i, j + 1), at(i, j - 1))).normalize().multiplyScalar(fl).transformDirection(this.m)); if (N[N.length - 1].lengthSq() < .5) N[N.length - 1].set(0, 1, 0); }
    const raw = P.map(p => p.clone()); for (const p of P) p.applyMatrix4(this.m); const maps = new Map(), wx = P[0].x, wz = P[0].z, C = new THREE.Color();
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const e = opt.cell ? opt.cell(i, j) : {}; if (!e) continue; const m = e.mt || mt, k = this.bucket(m, wx, wz), T = 1 / (TILE[m] || 1); let mp = maps.get(m); if (!mp) maps.set(m, mp = new Map()); C.set(e.col ?? opt.col ?? 0xffffff); const ids = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => { const q = b * (nu + 1) + a, key = q + '|' + C.getHex(); let id = mp.get(key); if (id === undefined) { id = k.p.length / 3; mp.set(key, id); const p = P[q], n = N[q], r = raw[q]; k.p.push(p.x, p.y, p.z); k.n.push(n.x, n.y, n.z); k.c.push(C.r, C.g, C.b); if (opt.uv) k.u.push(...opt.uv(a, b, r)); else if (Math.abs(n.y) > .7) k.u.push(p.x * T, -p.z * T); else k.u.push((r.x + r.z) * T, r.y * T); } return id; }); fl > 0 ? k.i.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]) : k.i.push(ids[0], ids[2], ids[1], ids[0], ids[3], ids[2]); }
  },
  /** Trapezoidal corrugated sheet facing +Z. dir 'v' = vertical ribs, 'h' = horizontal (roller shutter). */
  sheet(mt, x, y, z, w, h, o = {}) {
    const p = o.pitch || .22, a = o.amp || .025, n = Math.max(2, Math.round((o.dir === 'h' ? h : w) / p)), prof = []; for (let i = 0; i < n; i++) prof.push([i / n, 0], [(i + .3) / n, 0], [(i + .5) / n, a], [(i + .8) / n, a]); prof.push([1, 0]); const bend = o.bend || (() => 0);
    if (o.dir === 'h') this.grid(mt, 2, prof.length - 1, (i, j) => [x + (i / 2 - .5) * w, y + prof[j][0] * h, z + prof[j][1] + bend(i / 2, prof[j][0])], { col: o.col }); else { const R = o.rows || 3; this.grid(mt, prof.length - 1, R, (i, j) => [x + (prof[i][0] - .5) * w, y + j / R * h + (j === R && o.jag ? o.jag(prof[i][0]) : 0), z + prof[i][1] + bend(prof[i][0], j / R)], { col: o.col }); if (o.back) this.grid(mt, prof.length - 1, R, (i, j) => [x + (prof[i][0] - .5) * w, y + j / R * h + (j === R && o.jag ? o.jag(prof[i][0]) : 0), z + prof[i][1] + bend(prof[i][0], j / R)], { col: o.col, flip: true }); }
  },
  /** Revolve a [radius, y] profile. */
  lathe(mt, x, y, z, prof, seg, col, dent) { const g = new THREE.LatheGeometry(prof.map(([r, h]) => new THREE.Vector2(r, h)), seg); if (dent) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const n = lump(p.getX(i) * 4 + dent, p.getY(i) * 4, p.getZ(i) * 4) - .5, k = 1 + n * .13; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); } g.computeVertexNormals(); } this.geo(mt, g, x, y, z, 0, 0, 0, 1, 1, 1, col); },
  /** Pipe run through local points with elbows, plus wall brackets. */
  pipe(mt, pts, r, col, seg = 7) { for (let i = 0; i < pts.length - 1; i++) { this.beam(mt, new V3(...pts[i]), new V3(...pts[i + 1]), r, r, col, seg); if (i) this.geo(mt, new THREE.SphereGeometry(r * 1.25, 8, 6), ...pts[i], 0, 0, 0, 1, 1, 1, col); } },
  /** Smooth tapered tube swept along 3D polyline `pts` with parallel-transport frames, seam-welded normals and per-vertex colour. */
  tube(mt, pts, rads, seg = 8, colFn, o = {}) {
    const n = pts.length; if (n < 2) return;
    const wc = this.world(pts[0].x, pts[0].y, pts[0].z), k = this.bucket(mt, wc.x, wc.z), W = seg + 1, s0 = k.p.length / 3;
    const uScale = o.uScale ?? 1, vScale = o.vScale ?? 1, uOff = o.uOff ?? 0, vOff = o.vOff ?? 0;
    const tang = [], lens = [0], N = new V3(), B = new V3(), T0 = new V3(), T1 = new V3(), tmp = new V3(), p = new V3(), C = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      tang.push(new V3().subVectors(b, a).normalize());
      if (i) lens.push(lens[i - 1] + pts[i].distanceTo(pts[i - 1]));
    }
    T0.copy(tang[0]);
    if (Math.abs(T0.y) < .9) N.set(0, 1, 0); else N.set(1, 0, 0);
    B.crossVectors(T0, N).normalize(); N.crossVectors(B, T0).normalize();
    const pos = [], nrm = [], q = new THREE.Quaternion();
    for (let i = 0; i < n; i++) {
      if (i) {
        T1.copy(tang[i]);
        const dot = clamp(T0.dot(T1), -1, 1);
        if (dot < .99999) {
          tmp.crossVectors(T0, T1);
          if (tmp.lengthSq() > 1e-8) { q.setFromAxisAngle(tmp.normalize(), Math.acos(dot)); N.applyQuaternion(q).normalize(); B.crossVectors(T1, N).normalize(); }
        }
        T0.copy(T1);
      }
      const t = i / (n - 1), r0 = rads[i], c0 = pts[i];
      for (let j = 0; j <= seg; j++) {
        const jj = j === seg ? 0 : j, a = jj / seg * TAU, ca = Math.cos(a), sa = Math.sin(a);
        const rr = r0 * (o.disp ? o.disp(a, t, c0) : 1);
        p.copy(c0).addScaledVector(N, ca * rr).addScaledVector(B, sa * rr);
        pos.push(p.clone()); nrm.push(new V3());
        const wp = p.clone().applyMatrix4(this.m);
        k.p.push(wp.x, wp.y, wp.z);
        k.u.push(j / seg * uScale + uOff, lens[i] * vScale + vOff);
        C.set(0xffffff); if (colFn) colFn(t, a, p, C);
        k.c.push(C.r, C.g, C.b);
      }
    }
    const e1 = new V3(), e2 = new V3(), fn = new V3();
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) {
      const a = i * W + j, b = a + 1, d = a + W, e = b + W;
      k.i.push(s0 + a, s0 + b, s0 + d, s0 + b, s0 + e, s0 + d);
      e1.subVectors(pos[b], pos[a]); e2.subVectors(pos[d], pos[a]); fn.crossVectors(e1, e2);
      nrm[a].add(fn); nrm[b].add(fn); nrm[d].add(fn);
      e1.subVectors(pos[e], pos[b]); e2.subVectors(pos[d], pos[b]); fn.crossVectors(e1, e2);
      nrm[b].add(fn); nrm[e].add(fn); nrm[d].add(fn);
    }
    for (let i = 0; i < n; i++) {
      const a = i * W, b = a + seg;
      tmp.copy(nrm[a]).add(nrm[b]); nrm[a].copy(tmp); nrm[b].copy(tmp);
    }
    for (let i = 0; i < nrm.length; i++) {
      const wn = nrm[i].lengthSq() > 1e-10 ? nrm[i].normalize().transformDirection(this.m) : tang[Math.floor(i / W)].clone().transformDirection(this.m);
      k.n.push(wn.x, wn.y, wn.z);
    }
    if (o.capEnd) {
      const last = n - 1, base = last * W, kc = k.p.length / 3;
      const tip = pts[last].clone().addScaledVector(tang[last], rads[last] * (o.capLen ?? .45));
      const wtip = tip.applyMatrix4(this.m), wn = tang[last].clone().transformDirection(this.m);
      C.set(o.capCol ?? 0x9c8e7a);
      k.p.push(wtip.x, wtip.y, wtip.z); k.n.push(wn.x, wn.y, wn.z); k.u.push(.5 + uOff, .5 + vOff); k.c.push(C.r, C.g, C.b);
      for (let j = 0; j < seg; j++) {
        const a = s0 + base + j, b = s0 + base + j + 1;
        k.i.push(kc, a, b);
      }
    }
  },
  /** Smooth parametric cloth/surface with per-vertex colour, optional hole skipping, and custom UVs. */
  clothGrid(mt, nu, nv, fn, opt = {}) {
    const W = nu + 1, P = [], raw = [], N = [], C = new THREE.Color(), colArr = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const u = i / nu, v = j / nv, r = new V3(...fn(u, v, i, j));
      raw.push(r); P.push(r.clone().applyMatrix4(this.m));
      C.set(opt.col ?? 0xffffff); if (opt.colFn) opt.colFn(u, v, r, C, i, j);
      colArr.push(C.r, C.g, C.b);
    }
    const at = (i, j) => raw[clamp(j, 0, nv) * W + clamp(i, 0, nu)], fl = opt.flip ? -1 : 1, e1 = new V3(), e2 = new V3();
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      e1.subVectors(at(i + 1, j), at(i - 1, j)); e2.subVectors(at(i, j + 1), at(i, j - 1));
      const nn = new V3().crossVectors(e1, e2).multiplyScalar(fl);
      if (nn.lengthSq() < 1e-10) nn.set(0, 1, 0); else nn.normalize();
      N.push(nn.transformDirection(this.m));
    }
    const mid = P[Math.floor(P.length / 2)], k = this.bucket(mt, mid.x, mid.z), T = 1 / (TILE[mt] || 1), s0 = k.p.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const q = j * W + i, p = P[q], nn = N[q], r = raw[q], u = i / nu, v = j / nv;
      k.p.push(p.x, p.y, p.z); k.n.push(nn.x, nn.y, nn.z);
      if (opt.uv) { const uv = opt.uv(u, v, r); k.u.push(uv[0], uv[1]); }
      else if (Math.abs(nn.y) > .7) k.u.push(p.x * T, -p.z * T);
      else k.u.push((r.x + r.z) * T, r.y * T);
      k.c.push(colArr[q * 3], colArr[q * 3 + 1], colArr[q * 3 + 2]);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      if (opt.skip && opt.skip(i, j, (i + .5) / nu, (j + .5) / nv)) continue;
      const a = s0 + j * W + i, b = a + 1, d = a + W, e = b + W;
      fl > 0 ? k.i.push(a, b, e, a, e, d) : k.i.push(a, e, b, a, d, e);
    }
  },
});
{ const old = Builder.prototype.box; Builder.prototype.box = function (mt, x, y, z, w, h, d, o = {}) { const m = Math.min(w, h, d); if (o.uv || o.flat || m < .035 || NO_BEVEL.has(mt)) return old.call(this, mt, x, y, z, w, h, d, o); return this.bevelBox(mt, x, y, z, w, h, d, o, o.bevel ?? Math.min(mt === 'concrete' || mt === 'brick' ? .03 : .018, m * .2)); }; }

/* ---- visual street surface: camber, gutters, potholes. Colliders stay flat at y = 0 ---- */
const HOLES = (() => { const r = mulberry(404), a = []; for (let i = 0; i < 95; i++) { const c = [-42, 0, 42][Math.floor(r() * 3)], o = (r() - .5) * (c ? 8 : 11), t = (r() - .5) * 160, v = r() < .5; a.push({ x: v ? c + o : t, z: v ? t : c + o, r: .35 + r() * r() * 1.5, d: .035 + r() * .075, s: r() * 9 }); } a.push({ x: 1.0, z: 7.6, r: .8, d: .08, s: 2 }, { x: -.3, z: 5.9, r: .95, d: .09, s: 3.3 }, { x: 2.6, z: 5.6, r: .55, d: .07, s: 6 }, { x: -3.2, z: 4.4, r: .9, d: .09, s: 5 }, { x: -4.4, z: 2.6, r: 1.1, d: .08, s: 8 }, { x: .4, z: 19.5, r: 1.25, d: .1, s: 7 }, { x: 4.4, z: 5.6, r: .8, d: .08, s: 1 }); return a; })();
const HG = new Map(); for (const h of HOLES) for (let i = Math.floor((h.x - h.r * 1.5) / 4); i <= Math.floor((h.x + h.r * 1.5) / 4); i++) for (let j = Math.floor((h.z - h.r * 1.5) / 4); j <= Math.floor((h.z + h.r * 1.5) / 4); j++) { const k = i * 1000 + j; HG.has(k) ? HG.get(k).push(h) : HG.set(k, [h]); }
const BX = [[-84, -47], [-37, -7], [7, 37], [47, 84]], BZ = [[-84, -47], [-37, -6], [6, 37], [47, 84]];
/** Distance outside the nearest block kerb (0 at the kerb). Negative inside a block. */
function kerbDist(x, z) { let dx = 99, dz = 99; for (const [a, b] of BX) dx = Math.min(dx, Math.max(a - x, x - b)); for (const [a, b] of BZ) dz = Math.min(dz, Math.max(a - z, z - b)); return Math.max(dx, dz); }
function groundH(x0, z0) {
  const k = kerbDist(x0, z0); if (k < -.2) return -.03; const x = x0 + (lump(x0 * .8, 1, z0 * .8) - .5) * 1.5 + (lump(x0 * 2.6, 5, z0 * 2.6) - .5) * .5, z = z0 + (lump(x0 * .8, 11, z0 * .8) - .5) * 1.5 + (lump(x0 * 2.6, 15, z0 * 2.6) - .5) * .5; let h = -.055 * Math.exp(-Math.max(0, k) * 2.4) + (lump(x * .16, 3, z * .16) - .5) * .085 + (lump(x * .7, 9, z * .7) - .5) * .02;
  for (const p of HG.get(Math.floor(x / 4) * 1000 + Math.floor(z / 4)) || []) { const dx = x - p.x, dz = z - p.z, R = p.r * (.72 + .55 * lump(Math.atan2(dz, dx) * 1.3 + p.s, p.s, 0) + .2 * lump(x * 3, p.s, z * 3)), d = Math.hypot(dx, dz) / R; if (d < 1.25) h -= p.d * (1 - sstep(.62, 1.05, d)) - .012 * Math.exp(-((d - 1.1) ** 2) * 60); } return Math.min(h, .012);
}


function setDR(fn) { DR = fn; }

export { BX, BZ, BoxG, Builder, CylG, DR, HOLES, SphG, XR, dpick, dr, groundH, kerbDist, loft, merge, setDR };
