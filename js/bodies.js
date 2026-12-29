import * as THREE from 'three';
import { PI, TAU, V3, clamp, lerp, mulberry, sstep } from './core.js';
import { legs } from './horde.js';
import { Rig, hash3, lump } from './rig.js';

/* ============================================================================
   12b. ORGANIC BODIES
   Anatomy is authored as bone-local primitives (muscles, bones, sockets, wounds)
   that melt together through a smooth-minimum distance field. Naive surface nets
   turn the field into one continuous mesh; skin weights fall out of the distance
   to each bone's primitives. Clothing is a second, looser field over the first.
   ========================================================================== */
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * .25; };
const BONES = ['hips', 'torso', 'chest', 'head', 'jaw', 'uaL', 'faL', 'hdL', 'fgL', 'uaR', 'faR', 'hdR', 'fgR', 'thL', 'shL', 'ftL', 'thR', 'shR', 'ftR', 'pack'];
class Sculpt {
  constructor(rig) { this.rig = rig; this.p = []; this.cuts = []; this.disp = null; }
  w(b, v) { return new V3(...v).applyMatrix4(this.rig[b].matrixWorld); }
  /** Tapered capsule. */
  cap(b, a, c, ra, rb, k = .035, o = {}) { const A = this.w(b, a), B = this.w(o.b2 || b, c), dx = B.x - A.x, dy = B.y - A.y, dz = B.z - A.z, dd = dx * dx + dy * dy + dz * dz || 1e-9, R = Math.max(ra, rb); (o.cut ? this.cuts : this.p).push({ b, k, cx: (A.x + B.x) / 2, cy: (A.y + B.y) / 2, cz: (A.z + B.z) / 2, R: R + Math.sqrt(dd) / 2, f: (x, y, z) => { const px = x - A.x, py = y - A.y, pz = z - A.z; let t = (px * dx + py * dy + pz * dz) / dd; t = t < 0 ? 0 : t > 1 ? 1 : t; const qx = px - dx * t, qy = py - dy * t, qz = pz - dz * t; return Math.sqrt(qx * qx + qy * qy + qz * qz) - (ra + (rb - ra) * t); }, ...o }); return this; }
  /** Oriented ellipsoid. */
  ell(b, c, r, k = .035, o = {}) { const C = this.w(b, c), q = this.rig[b].getWorldQuaternion(new THREE.Quaternion()); if (o.rot) q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...o.rot))); q.invert(); const e = new THREE.Matrix4().makeRotationFromQuaternion(q).elements, e0 = e[0] / r[0], e4 = e[4] / r[0], e8 = e[8] / r[0], e1 = e[1] / r[1], e5 = e[5] / r[1], e9 = e[9] / r[1], e2 = e[2] / r[2], e6 = e[6] / r[2], e10 = e[10] / r[2], r0 = r[0], r1 = r[1], r2 = r[2], CX = C.x, CY = C.y, CZ = C.z, m = Math.min(...r); (o.cut ? this.cuts : this.p).push({ b, k, cx: C.x, cy: C.y, cz: C.z, R: Math.max(...r), f: (x, y, z) => { const X = x - CX, Y = y - CY, Z = z - CZ, ax = e0 * X + e4 * Y + e8 * Z, ay = e1 * X + e5 * Y + e9 * Z, az = e2 * X + e6 * Y + e10 * Z, l = Math.sqrt(ax * ax + ay * ay + az * az), gx = ax / r0, gy = ay / r1, gz = az / r2, g = Math.sqrt(gx * gx + gy * gy + gz * gz); return g < 1e-6 ? -m : l * (l - 1) / g; }, ...o }); return this; }
  near(L, x, y, z, r) { return L.filter(p => (p.cx - x) ** 2 + (p.cy - y) ** 2 + (p.cz - z) ** 2 < (p.R + r + p.k + (p.off || 0)) ** 2); }
  eval(P, C, x, y, z, grow, kk) { let d = 1e3; let late = 0; for (let i = 0; i < P.length; i++) { if (P[i].late) { late = 1; continue; } d = smin(d, P[i].f(x, y, z), P[i].k * kk); } d -= grow; for (let i = 0; i < C.length; i++) d = -smin(-d, C[i].f(x, y, z), C[i].k); if (late && !grow) for (let i = 0; i < P.length; i++) { const p = P[i]; if (p.late === 1) d = smin(d, p.f(x, y, z), p.k); else if (p.late === 2) d = -smin(-d, p.f(x, y, z), p.k); } return d; }
}
/** Naive surface nets over box [x0,y0,z0,x1,y1,z1] at cell h, projected back onto the field with gradient normals. */
function surfaceNets(S, box, h, o = {}) {
  const P0 = o.prims || S.p, C0 = o.cuts || S.cuts, grow = o.grow || 0, kk = o.kk || 1, dp = o.disp, n = [0, 1, 2].map(i => Math.ceil((box[i + 3] - box[i]) / h) + 1), [nx, ny, nz] = n, V = new Float32Array(nx * ny * nz).fill(1), B = 6, id = (i, j, k) => (k * ny + j) * nx + i, lists = new Map(), bk = (i, j, k) => ((k / B | 0) * 4096 + (j / B | 0)) * 4096 + (i / B | 0);
  for (let K = 0; K < nz; K += B) for (let J = 0; J < ny; J += B) for (let I = 0; I < nx; I += B) { const cx = box[0] + (I + B / 2) * h, cy = box[1] + (J + B / 2) * h, cz = box[2] + (K + B / 2) * h, r = B * h * .95 + grow + .02, P = S.near(P0, cx, cy, cz, r), C = S.near(C0, cx, cy, cz, r); lists.set(bk(I, J, K), [P, C]); if (!P.length) continue; for (let k = K; k < Math.min(nz, K + B); k++) for (let j = J; j < Math.min(ny, J + B); j++) for (let i = I; i < Math.min(nx, I + B); i++) { const x = box[0] + i * h, y = box[1] + j * h, z = box[2] + k * h; let d = S.eval(P, C, x, y, z, grow, kk); if (dp && d < .05) d += dp(x, y, z); V[id(i, j, k)] = d; } }
  const vi = new Int32Array(nx * ny * nz).fill(-1), pos = [], own = []; const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]], c = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) { let m = 0; for (let q = 0; q < 8; q++) { c[q] = V[id(i + (q & 1), j + (q >> 1 & 1), k + (q >> 2))]; if (c[q] < 0) m++; } if (m === 0 || m === 8) continue; let x = 0, y = 0, z = 0, t = 0; for (const [a, b] of E) if ((c[a] < 0) !== (c[b] < 0)) { const u = c[a] / (c[a] - c[b]); x += (a & 1) + ((b & 1) - (a & 1)) * u; y += (a >> 1 & 1) + ((b >> 1 & 1) - (a >> 1 & 1)) * u; z += (a >> 2) + ((b >> 2) - (a >> 2)) * u; t++; } vi[id(i, j, k)] = pos.length / 3; pos.push(box[0] + (i + x / t) * h, box[1] + (j + y / t) * h, box[2] + (k + z / t) * h); own.push(bk(i, j, k)); }
  const F = (l, x, y, z) => S.eval(l[0], l[1], x, y, z, grow, kk) + (dp ? dp(x, y, z) : 0), N = new Float32Array(pos.length), e = Math.max(.0025, h * .3); for (let q = 0; q < own.length; q++) { let x = pos[q * 3], y = pos[q * 3 + 1], z = pos[q * 3 + 2]; const l = lists.get(own[q]); let gx, gy, gz; for (let it = 0; it < 2; it++) { const d = F(l, x, y, z); gx = F(l, x + e, y, z) - F(l, x - e, y, z); gy = F(l, x, y + e, z) - F(l, x, y - e, z); gz = F(l, x, y, z + e) - F(l, x, y, z - e); const g = Math.hypot(gx, gy, gz) || 1; gx /= g; gy /= g; gz /= g; if (it === 0) { const s = clamp(d, -h * .6, h * .6); x -= gx * s; y -= gy * s; z -= gz * s; } } pos[q * 3] = x; pos[q * 3 + 1] = y; pos[q * 3 + 2] = z; N[q * 3] = gx; N[q * 3 + 1] = gy; N[q * 3 + 2] = gz; }
  const ix = [], quad = (a, b, d, e2, fl) => { if (a < 0 || b < 0 || d < 0 || e2 < 0) return; fl ? ix.push(a, b, d, a, d, e2) : ix.push(a, d, b, a, e2, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { const a = V[id(i, j, k)] < 0; if (a !== V[id(i + 1, j, k)] < 0) quad(vi[id(i, j - 1, k - 1)], vi[id(i, j, k - 1)], vi[id(i, j, k)], vi[id(i, j - 1, k)], a); if (a !== V[id(i, j + 1, k)] < 0) quad(vi[id(i - 1, j, k - 1)], vi[id(i - 1, j, k)], vi[id(i, j, k)], vi[id(i, j, k - 1)], a); if (a !== V[id(i, j, k + 1)] < 0) quad(vi[id(i - 1, j - 1, k)], vi[id(i, j - 1, k)], vi[id(i, j, k)], vi[id(i - 1, j, k)], a); }
  return { pos, N, ix, field: (x, y, z) => S.eval(S.near(P0, x, y, z, .12), S.near(C0, x, y, z, .1), x, y, z, grow, kk) };
}
/** Accumulates surfaces into one skinned geometry. aR = (region, hem distance, cavity AO, wound mask). */
class BodyMesh {
  constructor(S) { this.S = S; this.p = []; this.n = []; this.r = []; this.si = []; this.sw = []; this.ix = []; this.by = {}; for (const q of S.p) (this.by[q.b] = this.by[q.b] || []).push(q); }
  weights(x, y, z, only) { const L = []; for (const b in this.by) { if (only && !only.includes(b)) continue; let d = 1e3; for (const q of this.by[b]) if (!q.now && q.late !== 2) d = Math.min(d, q.f(x, y, z)); L.push([d, b]); } L.sort((a, b) => a[0] - b[0]); const m = L[0][0], W = L.slice(0, 4).map(([d, b]) => [Math.exp(-(d - m) * 62), BONES.indexOf(b)]), t = W.reduce((a, w) => a + w[0], 0); for (let i = 0; i < 4; i++) { this.si.push(W[i] ? W[i][1] : 0); this.sw.push(W[i] ? W[i][0] / t : 0); } }
  /** region(x,y,z,nx,ny,nz) → [id, hem, wound] or null to drop the vertex. */
  add(m, region, only) { const map = new Int32Array(m.pos.length / 3).fill(-1); for (let q = 0; q < map.length; q++) { const x = m.pos[q * 3], y = m.pos[q * 3 + 1], z = m.pos[q * 3 + 2], nx = m.N[q * 3], ny = m.N[q * 3 + 1], nz = m.N[q * 3 + 2], g = region(x, y, z, nx, ny, nz); if (!g) continue; if (g[0] < .5 && this.S.bones) rotMask(this.S, x, y, z, g); map[q] = this.p.length / 3; this.p.push(x, y, z); this.n.push(nx, ny, nz); let ao = 1; for (const s of [.02, .05]) ao *= clamp(.35 + .65 * m.field(x + nx * s, y + ny * s, z + nz * s) / s); if (this.eyes && g[0] < .5) for (const e of this.eyes) ao *= 1 - .72 * Math.exp(-((x - e.x) ** 2 + ((y - e.y) * 1.15) ** 2 + ((z - e.z) * .7) ** 2) / this.er); this.r.push(g[0], g[1] ?? 1, ao, g[2] || 0); this.weights(x, y, z, only); } for (let i = 0; i < m.ix.length; i += 3) { const a = map[m.ix[i]], b = map[m.ix[i + 1]], c = map[m.ix[i + 2]]; if (a >= 0 && b >= 0 && c >= 0) this.ix.push(a, b, c); } }
  /** Rigid extra (teeth, nails, eyes, gear) attached to one bone; geometry in bone space. */
  rigid(g, bone, reg, M4) { const s = this.p.length / 3, A = g.attributes, m = this.S.rig[bone].matrixWorld.clone(); if (M4) m.multiply(M4); const N3 = new THREE.Matrix3().getNormalMatrix(m), v = new V3(), b = BONES.indexOf(bone); for (let i = 0; i < A.position.count; i++) { v.fromBufferAttribute(A.position, i).applyMatrix4(m); this.p.push(v.x, v.y, v.z); v.fromBufferAttribute(A.normal, i).applyMatrix3(N3).normalize(); this.n.push(v.x, v.y, v.z); this.r.push(reg, 1, 1, 0); this.si.push(b, 0, 0, 0); this.sw.push(1, 0, 0, 0); } if (g.index) for (let i = 0; i < g.index.count; i++) this.ix.push(s + g.index.getX(i)); else for (let i = 0; i < A.position.count; i++) this.ix.push(s + i); }
  done() { const g = new THREE.BufferGeometry(), F = (a, n) => new THREE.Float32BufferAttribute(a, n); g.setAttribute('position', F(this.p, 3)); g.setAttribute('normal', F(this.n, 3)); g.setAttribute('aR', F(this.r, 4)); g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4)); g.setAttribute('skinWeight', F(this.sw, 4)); g.setIndex(this.ix); g.boundingSphere = new THREE.Sphere(new V3(0, 1, 0), 2); return g; }
}
/* ---- decay: shared by every zombie body. S.bones = primitives that show as bare bone where they reach the surface,
   S.raw = primitives that show as wet flesh ---- */
const rotTag = (S, k, f) => { const n = S.p.length; f(); for (let i = n; i < S.p.length; i++) S[k].push(S.p[i]); };
function rotMask(S, x, y, z, g) {
  let b = 1; for (const q of S.bones) { const dx = q.cx - x, dy = q.cy - y, dz = q.cz - z, R = q.R + .004; if (dx * dx + dy * dy + dz * dz < R * R) b = Math.min(b, sstep(.0006, .0034, q.f(x, y, z))); } g[1] = b;
  for (const q of S.raw) { const dx = q.cx - x, dy = q.cy - y, dz = q.cz - z, R = q.R + .012; if (dx * dx + dy * dy + dz * dz < R * R) g[2] = Math.max(g[2] || 0, .62 * (1 - sstep(.001, .010, q.f(x, y, z)))); }
}
/** Hanging strips (torn cloth, sloughed skin): L rows are [bone, world point, world direction, length, half width, seed]. aR.y falls to 0 at the edges so the shader frays them. */
function rotStrips(M_, L, reg, hem, w = 0, n = 4) {
  for (const [bone, p0, d, len, hw, sd] of L) {
    const p = p0.clone(), v = d.clone().normalize(), side = new V3(-Math.sin(sd * 2.4), 0, Math.cos(sd * 2.4)), s0 = M_.p.length / 3, b = BONES.indexOf(bone); side.addScaledVector(v, -side.dot(v)).normalize(); const nn = new V3().crossVectors(side, v);
    for (let k = 0; k <= n; k++) { const u = k / n, hwk = hw * (1 - .62 * u) * (.8 + .4 * hash3(sd * 7 | 0, k, 3)), tw = Math.sin(sd + u * 2.6) * .55; for (const o of [-1, 1]) { const q = p.clone().addScaledVector(side, o * hwk * Math.cos(tw)).addScaledVector(nn, o * hwk * Math.sin(tw)); M_.p.push(q.x, q.y, q.z); const m = nn.clone().addScaledVector(side, -Math.sin(tw)).normalize(); M_.n.push(m.x, m.y, m.z); M_.r.push(reg, k === n ? .05 : hem, .8, w); M_.si.push(b, 0, 0, 0); M_.sw.push(1, 0, 0, 0); } if (k) { const a = s0 + (k - 1) * 2; M_.ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } p.addScaledVector(v, len / n).addScaledVector(nn, Math.sin(sd * 3 + u * 5) * len * .05); }
  }
}
/** Jaws are set wrong before anything is sculpted on them, so flesh, gums and teeth all follow. */
function rotJaw(rig, type, sd) { type === 'runner' ? rig.jaw.rotation.set(-.40, .10, .15) : sd % 2 ? rig.jaw.rotation.set(-.16, -.07, -.10) : rig.jaw.rotation.set(-.06, 0, 0); rig.root.updateMatrixWorld(true); }
/** Shambler and runner: lips shrunk back over long teeth and dark gums, one cheek gone, bone in the wounds, torn-out nose. */
function rotDead(S, D, ru, sd, C) {
  const H = D.head, h = (v) => v.map(q => q * H), E = (b, c, q, k, o) => S.ell(b, h(c), h(q), k * H, o), K = (b, a, c, r0, r1, k, o) => S.cap(b, h(a), h(c), r0 * H, r1 * H, k * H, o), v1 = !ru && sd % 2, L1 = { late: 1 }, L2 = { late: 2 };
  S.bones = S.p.filter(q => q.nail); S.raw = [];
  const m = S.w('head', h([0, .040, -.088])); S.p = S.p.filter(q => !(q.late === 1 && (q.b === 'jaw' || Math.hypot(q.cx - m.x, q.cy - m.y, q.cz - m.z) < .030 * H)));
  // skull shows: orbits, temples and cheeks fall in
  for (const s of [-1, 1]) { E('head', [s * .0315, .1175, -.099], [.0225, .0165, .024], .012, { cut: 1 }); E('head', [s * .082, .150, -.044], [.017, .034, .036], .028, { cut: 1 }); E('head', [s * .064, .064, -.054], [.019, .026, .032], .026, { cut: 1 }); }
  E('head', [0, ru ? .031 : .0385, -.089], [.0345, ru ? .0245 : .0170, .040], .006, { cut: 1 });
  rotTag(S, 'raw', () => { for (let i = -4; i < 4; i++) { const a = i * .25, b = a + .25, p = (t, y, o) => [Math.sin(t) * .0300, y, -.0525 - Math.cos(t) * .0345 + o]; K('head', p(a, .0560, 0), p(b, .0560, 0), .0058, .0058, .004, L1); K('jaw', p(a, .0165, .003), p(b, .0165, .003), .0062, .0062, .004, L1); } });
  const cheek = (s) => { E('head', [s * .046, .046, -.056], [.024, .015, .030], .004, L2); E('jaw', [s * .048, .020, -.040], [.020, .017, .034], .004, L2); rotTag(S, 'bones', () => { K('jaw', [s * .0470, .034, -.008], [s * .0330, .0130, -.050], .0078, .0074, .003, L1); K('head', [s * .034, .0555, -.074], [s * .0415, .0585, -.040], .0056, .0056, .003, L1); K('head', [s * .046, .090, -.052], [s * .060, .097, -.030], .0052, .0050, .003, L1); }); rotTag(S, 'raw', () => { K('head', [s * .046, .080, -.022], [s * .047, .028, -.014], .0085, .0065, .004, L1); K('head', [s * .044, .070, -.050], [s * .036, .052, -.052], .0030, .0022, .003, L1); }); S.wounds.push([S.w('head', h([s * .047, .044, -.050])), .032 * H]); };
  if (!v1) cheek(ru ? -1 : 1); if (ru) cheek(1);
  if (ru || v1) { for (const s of [-1, 1]) E('head', [s * .0062, .083, -.108], [.0055, .0140, .0170], .002, L2); E('head', [0, .078, -.121], [.014, .014, .014], .003, L2); S.wounds.push([S.w('head', h([0, .083, -.103])), .013 * H]); }
  // scalp torn to the bone on one side
  { const s = v1 ? -1 : 1, c = [s * .040, .222, -.040]; if (!ru) { S.wounds.push([S.w('head', h(c)), .022 * H]); } }
  // hands: extensor cords and knuckles; wrists show both bones
  for (const [q, s] of [['L', -1], ['R', 1]]) { for (let i = 0; i < 4; i++) { const z = (i - 1.5) * .0185; S.cap('hd' + q, [s * .0135, -.012, z * .45], [s * .0120, -.080, z], .0030, .0032, .005); S.ell('fg' + q, [s * .003, .002, z], [.0098, .0100, .0092], .005); } S.cap('fa' + q, [-s * .013, -D.fa * .55, -.008], [-s * .010, -D.fa + .01, -.006], .0034, .0036, .006); }
  // ribs across the chest wound
  const rib = (x, y, z, w, n, sl) => rotTag(S, 'bones', () => { for (let i = 0; i < n; i++) { const Y = y + (i - (n - 1) / 2) * .027; S.cap('chest', [x - w, C(Y) - sl, z + .012], [x, C(Y), z], .0066, .0072, .003, L1); S.cap('chest', [x, C(Y), z], [x + w, C(Y) + sl, z + .010], .0072, .0066, .003, L1); } });
  if (ru) { rib(-.066, .285, -.070, .052, 3, -.012); rotTag(S, 'bones', () => S.cap('shL', [-.006, -D.shin * .42, -.026], [-.006, -D.shin * .80, -.018], .0085, .0080, .003, L1)); S.ell('shL', [-.012, -D.shin * .60, -.034], [.022, .062, .016], .006, { cut: 1 }); S.wounds.push([S.w('shL', [-.012, -D.shin * .60, -.024]), .060]); }
  else if (v1) { rib(.080, .33, -.066, .046, 3, .012); }
  else { // the left forearm is stripped to radius and ulna
    const f = -D.fa; S.ell('faL', [-.012, f * .50, 0], [.034, .072, .040], .008, { cut: 1 }); S.ell('faL', [.022, f * .52, 0], [.018, .058, .034], .008, { cut: 1 }); rotTag(S, 'bones', () => { S.cap('faL', [.002, f * .10, -.012], [0, f * .92, -.013], .0082, .0088, .004, L1); S.cap('faL', [.002, f * .10, .013], [0, f * .92, .013], .0086, .0070, .004, L1); }); rotTag(S, 'raw', () => S.cap('faL', [.010, f * .16, -.004], [.006, f * .88, .004], .0052, .0040, .004, L1)); S.wounds.push([S.w('faL', [0, f * .5, 0]), .088]); }
  return S;
}
/** Torn cloth and hair that change the outline. */
function rotDress(M_, S, rig, ru, bs, id, sl, hemV, y0, lod, arm) {
  const r = mulberry(ru ? 311 : bs ? 173 : 57), ra = (a, b) => a + r() * (b - a), D = rig.D, L = [], dn = new V3(0, -1, 0), g = ru ? .80 : 1;
  const nh = ru ? 11 : bs ? 7 : 9; for (let i = 0; i < nh; i++) { const a = i / nh * TAU + ra(-.2, .2); L.push([Math.abs(Math.sin(a)) > .5 ? 'hips' : 'torso', new V3(Math.sin(a) * .150 * g, y0 + hemV + ra(.01, .05), .012 - Math.cos(a) * .122 * g), dn, ra(.09, ru ? .24 : .20), ra(.011, .024), ra(0, 9)]); }
  [['L', -1], ['R', 1]].forEach(([q, s], k) => { const t = sl[k] * D.ua, fa = t > D.ua, bn = (fa ? 'fa' : 'ua') + q, l = arm[k]; for (let i = 0; i < 4; i++) { const a = ra(0, TAU), w = .046 * g, p = l.a.clone().addScaledVector(l.d, t - .015); p.x += Math.cos(a) * w * .8; p.z += Math.sin(a) * w; p.y -= .008; L.push([bn, p, l.d.clone().multiplyScalar(.8).add(new V3(0, -.35, 0)), ra(.06, .15), ra(.009, .018), ra(0, 9)]); } });
  rotStrips(M_, L, REG.shirt + id, .5, 0, lod ? 2 : 4);
  if (bs) { // long matted hair: hangs over one side of the face and down the back
    const hd = rig.head.matrixWorld, H = D.head, c = new V3(0, .150 * H, .012 * H).applyMatrix4(hd), hp = S.p.filter(q => q.b === 'head' && !q.late), sf = (x, y, z) => S.eval(hp, [], x, y, z, 0, 1), n = [150, 70, 40][lod], seg = [6, 4, 3][lod], hb = BONES.indexOf('head');
    for (let i = 0; i < n; i++) { const a = ra(-PI, PI), up = ra(.12, 1.25), fr = Math.cos(a) < -.35; if (fr && a > .0 && r() < .45) continue; const d = new V3(Math.sin(a) * Math.cos(up), Math.sin(up), Math.cos(a) * Math.cos(up)); let t = .15; while (t > .05 && sf(c.x + d.x * t, c.y + d.y * t, c.z + d.z * t) > .002) t -= .003; const p = c.clone().addScaledVector(d, t), v = new V3(d.x * .7, -.55, d.z * .8).normalize(), len = fr ? ra(.12, .24) : ra(.20, .36), w0 = ra(.0040, .0085) * [1, 1.6, 2.6][lod], s0 = M_.p.length / 3, sh = ra(.55, 1);
      for (let j = 0; j <= seg; j++) { const u = j / seg, o = new V3(p.x - c.x, 0, p.z - c.z).normalize(), b = new V3().crossVectors(v, o).normalize(), w = w0 * (1 - u * .8); for (const e of [-1, 1]) { M_.p.push(p.x + b.x * w * e, p.y + b.y * w * e, p.z + b.z * w * e); const m = o.clone().addScaledVector(b, e * .7).normalize(); M_.n.push(m.x, m.y, m.z); M_.r.push(REG.hair + id, 2 + u * .8, sh, 0); M_.si.push(hb, 0, 0, 0); M_.sw.push(1, 0, 0, 0); } if (j) { const q = s0 + (j - 1) * 2; M_.ix.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); } v.y -= .5; v.normalize(); p.addScaledVector(v, len / seg); const dd = sf(p.x, p.y, p.z); if (dd < .004) p.addScaledVector(o, .004 - dd); } }
  }
  if (lod) rotEyes(M_, D.head, lod === 2 ? .0185 : .0150, lod === 2 ? -.1000 : -.0870);
}
/** Far eyes: the head is a dozen polygons there, so slightly larger discs sit just proud of the sockets for the torch to find. */
function rotEyes(M_, H, R, z) { for (const s of [-1, 1]) M_.rigid(new THREE.SphereGeometry(R * H, 6, 4), 'head', REG.eye, new THREE.Matrix4().makeTranslation(s * .0315 * H, .1175 * H, z * H)); }
/** Stalker: not a stick. Cords of dry muscle over big joints, a mouth split to the ears, skin coming off the arms in sheets. */
function rotStalker(S, D, V) {
  S.bones = []; S.raw = []; const fat = { uaL: .0048, uaR: .0048, faL: .0042, faR: .0042, thL: .0060, thR: .0060, shL: .0062, shR: .0062, ftL: .0048, ftR: .0048, hdL: .0016, hdR: .0016, fgL: .0011, fgR: .0011 };
  for (const q of S.p) if (fat[q.b] && !q.late) { const f = q.f, g = fat[q.b]; q.f = (x, y, z) => f(x, y, z) - g; q.R += g; }
  const L1 = { late: 1 }, L2 = { late: 2 }, E = (b, c, q, k, o) => S.ell(b, c, q, k, o), K = (b, a, c, r0, r1, k, o) => S.cap(b, a, c, r0, r1, k, o);
  for (const s of [-1, 1]) { E('head', [s * .045, .044, -.048], [.020, .0105, .030], .003, L2); rotTag(S, 'raw', () => { K('head', [s * .043, .066, -.030], [s * .041, .028, -.022], .0070, .0056, .003, L1); K('head', [s * .039, .054, -.050], [s * .036, .036, -.046], .0022, .0018, .002, L1); }); S.wounds.push([S.w('head', [s * .045, .044, -.044]), .024]); }
  // flank opened over the ribs; shin and upper arm down to the bone
  S.wounds.push([S.w('chest', V(-.112, .345, -.050)), .070], [S.w('chest', V(.05, .44, .10)), .060]);
  rotTag(S, 'bones', () => { K('shR', [0, -D.shin * .22, -.0270], [-.004, -D.shin * .66, -.0205], .0085, .0080, .003, L1); K('uaL', [0, -D.ua * .42, 0], [0, -D.ua * .84, 0], .0105, .0100, .003, L1); });
  E('uaL', [-.022, -D.ua * .62, -.008], [.024, .056, .034], .006, { cut: 1 }); S.wounds.push([S.w('uaL', [-.012, -D.ua * .62, -.006]), .056], [S.w('shR', [0, -D.shin * .44, -.024]), .070]);
  return S;
}
function rotStalkerDress(M_, S, rig, lod, P) {
  const r = mulberry(823), ra = (a, b) => a + r() * (b - a), D = rig.D, L = [], C = [];
  for (const [q, s] of [['L', -1], ['R', 1]]) { const d = P('fa' + q, [0, -1, 0]).sub(P('fa' + q, [0, 0, 0])); for (let i = 0; i < 5; i++) L.push([(i < 2 ? 'ua' : 'fa') + q, P((i < 2 ? 'ua' : 'fa') + q, [ra(-.006, .006), -(i < 2 ? D.ua : D.fa) * ra(.25, .8), .022]), d.clone().multiplyScalar(.45).add(new V3(0, -.55, .55)), ra(.08, .20), ra(.008, .017), ra(0, 9)]); const e = q === 'L' ? .66 : 1.22; for (let i = 0; i < 5; i++) { const a = ra(0, TAU), bn = e > 1 ? 'sh' + q : 'th' + q; C.push([bn, P(bn, [Math.cos(a) * .056, -(e > 1 ? D.th * (e - 1) : D.th * e) + .02, Math.sin(a) * .056]), new V3(0, -1, 0), ra(.08, .19), ra(.010, .020), ra(0, 9)]); } }
  for (let i = 0; i < 4; i++) L.push(['chest', P('chest', [ra(-.10, .10), ra(.02, .16), .108]), new V3(0, -1, .25), ra(.09, .18), ra(.010, .018), ra(0, 9)]);
  rotStrips(M_, L, REG.skin, 1, .22, lod ? 2 : 4); rotStrips(M_, C, REG.pants, 1, 0, lod ? 2 : 4); if (lod) rotEyes(M_, 1, lod === 2 ? .0175 : .0150, lod === 2 ? -.0890 : -.0850);
}
/** Brute: gas-bloated and burst. Swollen right arm and hump, gut hanging out through the shirt, ribs through the left flank. */
function rotBrute(S, D, A, h) {
  S.bones = []; S.raw = []; const L1 = { late: 1 }, L2 = { late: 2 }, fat = { uaR: .020, faR: .017, hdR: .005, fgR: .0035 };
  for (const q of S.p) if (fat[q.b]) { const f = q.f, g = fat[q.b]; q.f = (x, y, z) => f(x, y, z) - g; q.R += g; }
  // hump and boils on the right shoulder
  S.ell('chest', A('chest', .165, 1.700, .110), [.120, .085, .090], .06); for (const [x, y, z, r] of [[.235, 1.755, .060, .034], [.110, 1.785, .125, .030], [.275, 1.650, .135, .038], [.190, 1.560, .190, .036]]) S.ell('chest', A('chest', x, y, z), [r, r, r], .016);
  // belly burst: a long split with loops of gut slid out over the belt
  const T = (x, y, z) => A('torso', x, y, z), sp = [.045, 1.135, -.345]; S.ell('torso', T(...sp), [.050, .125, .060], .016, { cut: 1 }); S.ell('torso', T(.085, 1.075, -.34), [.052, .050, .060], .014, { cut: 1 }); S.wounds.push([S.w('torso', T(...sp)), .095], [S.w('torso', T(.02, 1.215, -.345)), .070], [S.w('torso', T(.085, 1.07, -.345)), .075]); S.tears.push([S.w('torso', T(sp[0], sp[1] - .01, sp[2])), .115], [S.w('torso', T(.02, 1.225, -.345)), .070]);
  const n0 = S.p.length; sChain(S, 'torso', [T(.052, 1.220, -.322), T(.018, 1.196, -.345), T(.030, 1.160, -.362), T(.082, 1.148, -.360), T(.088, 1.108, -.372), T(.044, 1.082, -.380), T(.012, 1.040, -.372), T(.030, .985, -.356), T(.068, .930, -.326), T(.074, .868, -.300), T(.040, .846, -.296), T(.022, .890, -.306), T(-.004, .960, -.340), T(-.012, 1.030, -.358)], [.018, .022, .024, .021, .024, .025, .021, .018, .021, .022, .019, .017, .020, .018], .004); sChain(S, 'torso', [T(.095, 1.195, -.315), T(.030, 1.150, -.318), T(.095, 1.105, -.325), T(.050, 1.060, -.335), T(.105, 1.020, -.345)], [.020, .022, .022, .021, .018], .004); S.gut = S.p.splice(n0);
  // ribs through the left flank
  rotTag(S, 'bones', () => { for (let i = 0; i < 3; i++) { const y = 1.285 - i * .046; S.cap('torso', T(-.265, y - .012, -.075), T(-.250, y, -.150), .0125, .0125, .005, L1); S.cap('torso', T(-.250, y, -.150), T(-.190, y + .014, -.222), .0125, .0110, .005, L1); } });
  // lips gone on the left, long teeth behind
  S.ell('head', h([0, .0385, -.090]), h([.0330, .0165, .038]), .006, { cut: 1 }); const m = S.w('head', h([0, .040, -.088])); S.p = S.p.filter(q => !(q.late === 1 && q.f && Math.hypot(q.cx - m.x, q.cy - m.y, q.cz - m.z) < .036 && q.R < .03)); S.ell('head', h([-.044, .044, -.058]), h([.022, .015, .028]), .004, L2); S.wounds.push([S.w('head', h([-.044, .044, -.056])), .030 * D.head]);
}
const REG = { skin: 0, shirt: 1, pants: 2, shoe: 3, bone: 4, hair: 5, eye: 6, gear: 7, glove: 8, metal: 9 };
/* ---- stalker and survivor: each has its own sculpt and build, sharing the engine above ---- */
/** Rounded box primitive; `tp` tapers the half-width toward the top. */
function sBox(S, b, c, q, rd, k, o = {}) { const C = S.w(b, c), Q = S.rig[b].getWorldQuaternion(new THREE.Quaternion()); if (o.rot) Q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...o.rot))); Q.invert(); const v = new V3(), tp = o.tp || 0; S.p.push({ b, k, cx: C.x, cy: C.y, cz: C.z, R: Math.hypot(...q), f: (x, y, z) => { v.set(x - C.x, y - C.y, z - C.z).applyQuaternion(Q); const w = 1 - tp * v.y / q[1], ax = Math.abs(v.x) - q[0] * w + rd, ay = Math.abs(v.y) - q[1] + rd, az = Math.abs(v.z) - q[2] + rd; return Math.hypot(Math.max(ax, 0), Math.max(ay, 0), Math.max(az, 0)) + Math.min(Math.max(ax, ay, az), 0) - rd; }, ...o }); }
/** Chain of capsules through points, radius per point. */
const sChain = (S, b, P, R, k, o) => { for (let i = 0; i < P.length - 1; i++) S.cap(b, P[i], P[i + 1], R[Math.min(i, R.length - 1)], R[Math.min(i + 1, R.length - 1)], k, o); };
/** Sharp crease lines from ridged noise, 0..1. */
const ridge = (x, y, z, p = 3) => Math.pow(1 - Math.abs(2 * lump(x, y, z) - 1), p);
/** Same surface nets, but with primitives culled by true distance instead of bounding sphere, and field look-ups cached on a 4 cm grid. */
function fNets(S, box, h, o = {}) {
  const Q = Object.create(S), cull = (L, x, y, z, r) => { const m = []; for (const p of L) { const e = r + p.k + (p.off || 0), dx = p.cx - x, dy = p.cy - y, dz = p.cz - z, R = p.R + e; if (dx * dx + dy * dy + dz * dz < R * R && p.f(x, y, z) < e * 1.35 + .004) m.push(p); } return m; }; Q.near = cull;
  const m = surfaceNets(Q, box, h, o), P0 = o.prims || S.p, C0 = o.cuts || S.cuts, G = new Map(), g = .04, kk = o.kk || 1, gr = o.grow || 0, dp = o.disp;
  m.field = (x, y, z) => { const i = Math.round(x / g), j = Math.round(y / g), k = Math.round(z / g), id = (i + 200) * 1e6 + (j + 200) * 1e3 + k + 200; let l = G.get(id); if (!l) G.set(id, l = [cull(P0, i * g, j * g, k * g, .10), cull(C0, i * g, j * g, k * g, .09)]); return S.eval(l[0], l[1], x, y, z, gr, kk) + (dp ? dp(x, y, z) : 0); }; return m;
}
/** Skin weights as in BodyMesh, skipping primitives whose bounds cannot win. */
function fWeights(M_) {
  M_.weights = function (x, y, z, only) { const L = []; for (const b in this.by) { if (only && !only.includes(b)) continue; let d = 1e3; for (const q of this.by[b]) { if (q.late === 2) continue; if (d < 1e3) { const e = d + q.R, dx = q.cx - x, dy = q.cy - y, dz = q.cz - z; if (e < 0 || dx * dx + dy * dy + dz * dz > e * e) continue; } d = Math.min(d, q.f(x, y, z)); } L.push([d, b]); } L.sort((a, b) => a[0] - b[0]); const m = L[0][0], W = L.slice(0, 4).map(([d, b]) => [Math.exp(-(d - m) * 62), BONES.indexOf(b)]), t = W.reduce((a, w) => a + w[0], 0); for (let i = 0; i < 4; i++) { this.si.push(W[i] ? W[i][1] : 0); this.sw.push(W[i] ? W[i][0] / t : 0); } }; return M_;
}
/** Half-space cut: keeps the side where f > 0, so a hem or cuff ends on a flat edge instead of torn triangles. */
const sTrim = (f, k = .006) => ({ k, cx: 0, cy: 1, cz: 0, R: 9, f });
/** Starved night hunter: bone landmarks first, thin muscle bellies over them, tendons last. */
function sculptStalker(rig, sd) {
  const D = rig.D, T = D.torso, S = new Sculpt(rig), r = mulberry(sd * 977 + 13), cy = rig.cy, V = (x, y, z) => [x, y - cy, z], ch = (a, b, r0, r1, k, o) => S.cap('chest', V(...a), V(...b), r0, r1, k, o), ce = (c, q, k, o) => S.ell('chest', V(...c), q, k, o), SD = [['L', -1], ['R', 1]];
  // pelvis: iliac crests, sacrum, wasted glutes
  S.ell('hips', [0, -.03, .012], [.092, .085, .066], .05); S.ell('hips', [0, .03, .045], [.075, .06, .032], .03);
  for (const [q, s] of SD) { sChain(S, 'hips', [[s * .092, .012, -.062], [s * .122, .052, -.046], [s * .138, .074, -.004], [s * .108, .078, .044], [s * .05, .05, .074]], [.014, .015, .016, .015, .012], .026); S.ell('hips', [s * .062, -.06, .046], [.052, .075, .046], .035); S.cap('hips', [s * .085, .02, -.04], [s * .035, -.06, -.045], .018, .02, .03); }
  // sunken belly hung between ribcage and pelvis
  S.ell('torso', [0, .05, .022], [.086, .20, .054], .06); S.ell('torso', [0, .20, .016], [.102, .10, .066], .05); S.ell('torso', [0, .062, -.044], [.0062, .0080, .0100], .008, { cut: 1 }); for (const s of [-1, 1]) { S.ell('torso', [s * .024, .07, -.026], [.020, .15, .014], .030); S.ell('torso', [s * .068, .09, .010], [.032, .17, .042], .05); S.cap('torso', [s * .088, -.005, -.040], [s * .040, -.075, -.044], .010, .009, .018); }
  // ribcage: barrel, sternum, costal arch, then every rib as a slanted hoop
  ce([0, .385, .004], [.134, .205, .094], .035); ce([0, .49, .012], [.105, .085, .072], .05); ch([0, .515, -.074], [0, .315, -.094], .011, .010, .016);
  const rw = (y) => Math.sqrt(Math.max(.05, 1 - ((y - .385) / .215) ** 2));
  for (let i = 0; i < 8; i++) { const y = .515 - i * .0365; for (const s of [-1, 1]) { const P = [], n = 9, end = i < 6 ? 1 : i === 6 ? .90 : .66; for (let j = 0; j <= n; j++) { const a = (.10 + .87 * end * j / n) * PI, drop = .062 * Math.sin(Math.min(a, 2.05) / 2.05 * PI * .5) - (a > 2.05 ? (a - 2.05) * (.012 + i * .012) : 0), yy = y - drop + .022, w = rw(y - drop * .55) * (i > 5 ? 1 - (i > 6 ? .20 : .07) * (j / n) ** 2 : 1); P.push(V(s * .1375 * w * Math.sin(a), yy, .004 + .0985 * w * Math.cos(a))); } sChain(S, 'chest', P, [.0066, .0076, .0078, .0078, .0076, .0072, .0068, .0066, .0062, .0058].map((q, j) => i > 6 ? q * (1 - .55 * j / 9) : q), .0095); } }
  for (const s of [-1, 1]) sChain(S, 'chest', [V(0, .305, -.090), V(s * .040, .262, -.088), V(s * .076, .222, -.062), V(s * .092, .206, -.030)], [.0085, .0085, .006, .003], .020);
  S.ell('torso', [0, .205, -.105], [.062, .085, .050], .045, { cut: 1 });
  // shoulder girdle
  for (const [q, s] of SD) {
    const U = 'ua' + q; sChain(S, 'chest', [V(s * .016, .543, -.070), V(s * .075, .560, -.071), V(s * .135, .568, -.046), V(s * .205, .560, -.006)], [.0125, .0092, .0092, .0125], .013); ce([s * .222, .553, .008], [.021, .016, .026], .022);
    ch([s * .05, .530, .012], [s * .195, .522, .012], .040, .036, .04); ce([s * .125, .470, .004], [.062, .075, .056], .04); ch([s * .165, .565, .034], [s * .030, .665, .026], .019, .028, .050); ch([s * .03, .60, .045], [s * .05, .50, .085], .018, .02, .04);
    S.ell('chest', V(s * .090, .598, -.034), [.050, .024, .026], .022, { cut: 1 });
    sChain(S, 'chest', [V(s * .062, .52, .088), V(s * .070, .44, .104), V(s * .084, .352, .104)], [.010, .011, .012], .015); ch([s * .064, .497, .096], [s * .205, .548, .040], .0085, .012, .016); ch([s * .084, .352, .104], [s * .178, .492, .048], .011, .012, .020); ce([s * .11, .455, .082], [.050, .075, .017], .025);                    // scapula
    ce([s * .072, .455, -.070], [.056, .040, .017], .030); S.cap('chest', V(s * .070, .448, -.084), [0, -.070, -.012], .020, .016, .035, { b2: U }); S.cap('chest', V(s * .128, .345, .055), [0, -.080, .016], .024, .018, .040, { b2: U });                                                  // withered pec, armpit cords
  }
  // neck: thin column, strap muscles, larynx
  ch([0, .535, .026], [0, .705, .010], .043, .039, .04); S.cap('head', [0, -.045, .010], [0, .045, .008], .039, .043, .03, { nk: 1 }); for (const s of [-1, 1]) { ch([s * .013, .550, -.064], [s * .049, .742, .004], .0082, .0115, .012); ch([s * .050, .552, -.030], [s * .040, .720, .010], .013, .012, .018); ch([s * .010, .555, -.046], [s * .011, .690, -.030], .009, .010, .014); } ce([0, .648, -.037], [.011, .016, .013], .010);
  // spine: a knuckle for every vertebra
  for (let i = 0; i < 16; i++) { const y = -.03 + i * .0415, z = y < .2 ? lerp(.079, .087, clamp(y / .2)) : y < .42 ? lerp(.087, .103, (y - .2) / .22) : lerp(.103, .052, clamp((y - .42) / .2)); i < 6 ? S.ell('torso', [0, y, z], [.0088, .0125, .0125], .011) : ce([0, y, z], [.0085, .0125, .0125], .011); } for (const s of [-1, 1]) { S.cap('torso', [s * .030, -.03, .058], [s * .031, .24, .068], .019, .017, .022); ch([s * .031, .24, .072], [s * .028, .50, .080], .016, .013, .022); }
  // ---- head: tight skin on a narrow skull
  const E = (c, q, k, o) => S.ell('head', c, q, k, o), K = (a, b, r0, r1, k, o) => S.cap('head', a, b, r0, r1, k, o), J = (a, b, r0, r1, k, o) => S.cap('jaw', a, b, r0, r1, k, o);
  E([0, .168, .020], [.0690, .0760, .0920], .03); E([0, .160, -.036], [.0530, .0440, .0460], .035); E([0, .100, -.022], [.0450, .0640, .0540], .04); E([0, .066, -.054], [.0320, .0280, .0380], .025);
  for (const s of [-1, 1]) {
    K([s * .009, .1370, -.0850], [s * .033, .1425, -.0835], .0080, .0092, .013); K([s * .033, .1425, -.0835], [s * .0550, .1330, -.0600], .0092, .0076, .013); K([s * .0545, .134, -.060], [s * .0600, .112, -.050], .0062, .0066, .012);
    K([s * .0270, .0945, -.0800], [s * .0520, .0985, -.0630], .0088, .0112, .015); K([s * .0520, .0985, -.0630], [s * .0665, .1090, -.0100], .0092, .0058, .013);
    K([s * .054, .185, -.045], [s * .062, .150, -.030], .004, .003, .02);
    E([s * .0315, .1180, -.0960], [.0205, .0165, .0250], .011, { cut: 1 }); E([s * .0790, .1500, -.0350], [.0170, .0340, .0340], .026, { cut: 1 }); E([s * .0600, .0660, -.0520], [.0190, .0270, .0320], .024, { cut: 1 });
    // ears: worn down to cartilage; the left one is half gone
    E([s * .0690, .107, .018], [.0050, s > 0 ? .0260 : .0165, .0145], .006, { rot: [.18, s * .30, s * .06] }); E([s * .0690, .084, .010], [.0048, .008, .006], .006); E([s * .0738, .109, .013], [.0040, .0165, .0085], .003, { late: 2, rot: [.18, s * .30, s * .06] });
    if (s > 0) { E([.082, .131, .026], [.011, .006, .005], .003, { late: 2 }); E([.081, .116, .037], [.012, .0045, .006], .003, { late: 2 }); } else { E([-.080, .127, .020], [.014, .009, .016], .004, { late: 2 }); E([-.080, .098, .035], [.012, .005, .007], .003, { late: 2 }); }
  }
  // nose: bridge intact, tip shrunken and eaten back on one side
  K([0, .130, -.0855], [.0008, .099, -.0985], .0056, .0064, .012); K([.0008, .099, -.0985], [.0012, .0850, -.1045], .0062, .0078, .009); E([.0012, .0805, -.1020], [.0085, .0066, .0080], .007); for (const s of [-1, 1]) { E([s * .0105, .0775, -.0940], [.0056, .0060, .0090], .006); E([s * .0062, .0735, -.0985], [.0036, .0058, .0070], .0025, { late: 2 }); K([s * .0155, .076, -.0935], [s * .036, .046, -.0780], .0013, .0018, .009, { late: 2 }); } E([.0135, .0790, -.1010], [.0052, .0062, .0075], .003, { late: 2 });
  for (const s of [-1, 1]) { J([s * .0500, .070, .004], [s * .0455, .028, -.008], .0088, .0105, .016); J([s * .0455, .028, -.008], [s * .0190, .002, -.0690], .0098, .0105, .016); K([s * .052, .094, -.030], [s * .0475, .040, -.016], .0070, .0060, .014); }
  J([-.011, .001, -.0740], [.011, .001, -.0740], .0125, .0125, .014); S.ell('jaw', [0, .008, -.034], [.034, .012, .040], .026);
  // wide mouth: cut back past the canines, gums, thin retracted lips, split corners
  E([0, .0385, -.0860], [.0390, .0150, .0400], .006, { cut: 1 }); S.mouth = [S.w('head', [0, .0385, -.0830]), .0385, .0170, .0400];
  const arc = (a, R, z0, k) => [Math.sin(a) * R, 0, z0 - Math.cos(a) * k]; for (let i = -4; i < 4; i++) { const a = i * .29, b = (i + 1) * .29, A = arc(a, .0325, -.050, .0365), B = arc(b, .0325, -.050, .0365); K([A[0], .0560, A[2]], [B[0], .0560, B[2]], .0062, .0062, .005, { late: 1 }); J([A[0], .0170, A[2] + .003], [B[0], .0170, B[2] + .003], .0062, .0062, .005, { late: 1 }); }
  for (const s of [-1, 1]) { K([0, .0600, -.0935], [s * .018, .0600, -.0875], .0032, .0030, .005, { late: 1 }); K([s * .018, .0600, -.0875], [s * .0370, .0490, -.0655], .0030, .0022, .005, { late: 1 }); J([0, .0130, -.0890], [s * .018, .0140, -.0830], .0036, .0034, .005, { late: 1 }); J([s * .018, .0140, -.0830], [s * .0365, .0270, -.0630], .0032, .0020, .005, { late: 1 }); K([s * .0350, .0390, -.0660], [s * .0520, .0470, -.0430], .0026, .0008, .004, { late: 2 }); }
  for (const s of [-1, 1]) { const ex = s * .0315; E([ex, .1190, -.0765], [.0156, .0148, .0142], .009, { late: 1 }); E([ex + s * .0004, .1166, -.0930], [.0124, .0043, .0130], .0020, { late: 2, rot: [0, 0, s * .20] }); K([s * .018, .1245, -.0885], [s * .046, .1240, -.0775], .0012, .0012, .004, { late: 2 }); K([s * .019, .1050, -.0880], [s * .044, .1040, -.0770], .0016, .0014, .005, { late: 2 }); }
  // ---- limbs
  S.nails = []; const nail = (b, a, c, r0, r1) => { S.cap(b, a, c, r0, r1, .003); S.nails.push(S.p.pop()); };
  for (const [q, s] of SD) {
    const U = 'ua' + q, F = 'fa' + q, W = 'hd' + q, G = 'fg' + q, A = D.ua, B = D.fa, X = -s;
    S.ell(U, [s * .006, -.046, .002], [.0330, .080, .0390], .026); S.cap(U, [0, 0, 0], [0, -A, 0], .0235, .0180, .025); S.ell(U, [-s * .002, -A * .50, -.0150], [.0225, A * .27, .0235], .012); S.ell(U, [s * .004, -A * .46, .0165], [.0225, A * .31, .0225], .012); S.cap(U, [0, -A * .70, -.016], [0, -A - .01, -.014], .0060, .0055, .010); S.cap(U, [0, -A * .72, .020], [0, -A, .020], .0085, .0090, .010);
    for (const e of [-1, 1]) S.ell(U, [e * .0215, -A + .002, .001], [.0115, .0165, .0135], .010); S.ell(F, [0, .003, .0190], [.0120, .0170, .0110], .008);
    S.cap(F, [X * .004, -.01, -.007], [0, -B, -.0150], .0135, .0098, .014); S.cap(F, [0, 0, .011], [0, -B, .0155], .0125, .0088, .012); S.ell(F, [X * .012, -B * .27, -.004], [.0200, B * .25, .0240], .013); S.ell(F, [s * .012, -B * .25, -.002], [.0185, B * .25, .0245], .013); S.cap(F, [0, -.05, 0], [0, -B, 0], .0155, .0112, .012); S.ell(F, [s * .004, -B + .016, .0195], [.0095, .0125, .0095], .006); S.ell(F, [0, -B + .012, -.0175], [.0098, .0150, .0088], .006);
    for (const z of [-.0065, .0055]) S.cap(F, [X * .017, -B * .48, z], [X * .0100, -B + .004, z * .9], .0038, .0034, .005); S.cap(F, [s * .014, -B * .5, .002], [s * .009, -B, .003], .0040, .0036, .006);
    // hand: carpal block, metacarpals and extensor cords, knobbed fingers, thick split claws
    const hs = 1.18, my = -.086 * hs; S.ell(W, [0, -.022, 0], [.0140, .0290, .0270], .012); S.ell(W, [X * .004, -.062, .002], [.0100, .0420, .0350], .014); S.ell(W, [X * .012, -.040, -.022], [.0110, .0290, .0130], .012);
    const LN = [.047, .054, .051, .041], cl = .30; for (let i = 0; i < 4; i++) {
      const z = (i - 1.5) * .0205, rr = [.0080, .0084, .0081, .0073][i]; S.cap(W, [s * .003, -.018, z * .52], [s * .003, my + .002, z], .0068, .0076, .007); S.cap(W, [s * .0095, -.024, z * .42], [s * .0098, my + .008, z], .0026, .0024, .004);
      let p = [0, .001, z], an = cl * (.45 + i * .06), sp = (i - 1.5) * .10; S.ell(G, [s * .002, 0, z], [rr * 1.22, rr * 1.25, rr * 1.12], .004); for (let j = 0; j < 3; j++) { const l = LN[i] * [1, .74, .50][j], n = [p[0] + X * Math.sin(an) * l, p[1] - Math.cos(an) * l, p[2] + Math.sin(sp) * l]; S.cap(G, p, n, rr * [.86, .76, .68][j], rr * [.74, .68, .60][j], .004); if (j < 2) S.ell(G, n, [rr * [1.02, .90][j], rr * [1.15, 1][j], rr * [1.02, .9][j]], .004); p = n; an += cl * (.95 + ((i * 7 + j * 3) % 5) * .10) + (j ? .10 : 0); }
      const bk = [p[0] + s * rr * .30, p[1] + .010, p[2]], m1 = [p[0] + s * rr * .22 + X * Math.sin(an) * .013, p[1] - Math.cos(an) * .013, p[2]], ln = [.020, .025, .017, .022][i], m2 = [m1[0] + X * Math.sin(an + .55) * ln, m1[1] - Math.cos(an + .55) * ln, m1[2]]; nail(G, bk, m1, .0046, .0046); nail(G, m1, m2, .0046, .0011); }
    { const p0 = [X * .008, -.020, -.026], p1 = [X * .018, -.052, -.053], p2 = [X * .026, -.092, -.064], p3 = [X * .034, -.120, -.060]; S.cap(W, p0, p1, .0110, .0092, .012); S.cap(W, p1, p2, .0080, .0068, .005); S.ell(W, p1, [.0098, .0098, .0098], .004); S.cap(W, p2, p3, .0072, .0052, .004); nail(W, [p3[0] + s * .002, p3[1] + .008, p3[2] - .002], [p3[0] + X * .003, p3[1] - .012, p3[2]], .0046, .0044); nail(W, [p3[0] + X * .003, p3[1] - .012, p3[2]], [p3[0] + X * .014, p3[1] - .030, p3[2] + .003], .0044, .0011); }
    // leg
    const Q = 'th' + q, N = 'sh' + q, O = 'ft' + q, H = D.th, L = D.shin; S.ell(Q, [s * .044, .006, .004], [.0190, .0300, .0230], .020); S.cap(Q, [s * .010, .01, 0], [0, -H, 0], .0400, .0240, .035); S.ell(Q, [s * .010, -H * .42, -.0170], [.0320, H * .36, .0290], .018); S.ell(Q, [-s * .014, -H * .74, -.0140], [.0170, H * .16, .0180], .012); S.ell(Q, [s * .020, -H * .66, -.0110], [.0160, H * .20, .0180], .014); S.ell(Q, [-s * .008, -H * .40, .0200], [.0300, H * .36, .0260], .018); S.cap(Q, [-s * .022, .0, .0], [-s * .016, -H * .55, .004], .030, .016, .03);
    for (const e of [-1, 1]) { S.cap(Q, [e * .017, -H * .74, .022], [e * .021, -H - .02, .018], .0060, .0056, .009); S.ell(Q, [e * .0190, -H + .008, -.004], [.0150, .0240, .0230], .010); S.ell(N, [e * .0170, -.026, -.006], [.0140, .0170, .0190], .010); }
    S.ell(Q, [0, -H - .001, -.0300], [.0175, .0215, .0120], .007); S.cap(N, [0, -.018, -.0290], [0, -.062, -.0260], .0068, .0070, .009);
    S.cap(N, [0, -.03, -.0130], [-s * .003, -L + .01, -.0060], .0190, .0140, .018); S.cap(N, [-s * .002, -.060, -.0225], [-s * .005, -L * .88, -.0135], .0074, .0062, .010); S.ell(N, [-s * .010, -L * .27, .0200], [.0225, L * .20, .0260], .014); S.ell(N, [s * .012, -L * .25, .0175], [.0215, L * .18, .0245], .014); S.ell(N, [s * .016, -L * .34, -.0030], [.0130, L * .26, .0150], .014); S.cap(N, [0, -L * .30, .007], [0, -L, .010], .0190, .0150, .014); S.cap(N, [0, -L * .46, .0235], [0, -L - .02, .0280], .0085, .0072, .014); S.ell(N, [s * .0215, -L + .006, .006], [.0098, .0150, .0115], .008); S.ell(N, [-s * .0205, -L + .016, -.002], [.0098, .0150, .0120], .008);
    S.ell(O, [0, -.038, .034], [.0210, .0250, .0270], .018); S.cap(O, [0, -.016, -.002], [0, -.044, -.092], .0220, .0150, .025); S.ell(O, [s * .002, -.0520, -.096], [.0370, .0125, .0280], .016); S.cap(O, [s * .012, -.054, .02], [s * .020, -.055, -.08], .011, .011, .014);
    for (let i = 0; i < 5; i++) { const big = i === (s > 0 ? 0 : 4), x = (i - 2) * .0160, z0 = -.108 + Math.abs(i - (s > 0 ? 1 : 3)) * .006, tl = big ? .030 : .025, tr = big ? .0098 : .0068; S.cap(O, [x * .45, -.022, -.030], [x * .95, -.043, z0 + .006], .0042, .0038, .007); S.cap(O, [x, -.052, z0], [x * 1.12, -.050, z0 - tl], tr, tr * .95, .006); S.cap(O, [x * 1.12, -.050, z0 - tl], [x * 1.16, -.0565, z0 - tl * 1.7], tr * .95, tr * .85, .004); nail(O, [x * 1.16, -.0515, z0 - tl * 1.55], [x * 1.18, -.0585, z0 - tl * 2.25], tr * .62, tr * .25); }
  }
  // wounds stay shallow so no limb is severed
  S.wounds = []; for (const [b, c, q] of [['torso', [.098, .055, -.012], [.020, .034, .020]], ['faR', [.036, -D.fa * .30, -.004], [.012, .030, .014]], ['thL', [-.050, -D.th * .70, -.006], [.014, .046, .018]], ['chest', V(.112, .335, -.066), [.014, .044, .022]]]) { S.ell(b, c, q, .008, { cut: 1 }); S.wounds.push([S.w(b, c), Math.max(...q) * 1.35]); }
  return rotStalker(S, D, V);
}
function buildStalker(variant, lod) {
  const rig = new Rig('stalker'); rig.bindPose(); const D = rig.D, S = sculptStalker(rig, variant * 7 + 7), M_ = fWeights(new BodyMesh(S)), P = (b, v) => S.w(b, v), hd = P('head', [0, .1, 0]), nk = P('head', [0, -.095, 0]).y, top = P('head', [0, .27, 0]).y, W = P('hdR', [0, 0, 0]).x + .22, fine = lod < 2, N3 = (x, y, z, f, a) => lump(x * f + a, y * f, z * f) - .5, no = new Sculpt(rig);
  const mouth = (x, y, z) => { const [c, a, b, e] = S.mouth; return clamp((.96 - Math.hypot((x - c.x) / a, (y - c.y) / b, (z - c.z) / e)) * 6) * .95; }, wound = (x, y, z) => { let m = 0; for (const [c, R] of S.wounds) m = Math.max(m, 1 - sstep(R * .55, R * 1.2, Math.hypot(x - c.x, y - c.y, z - c.z))); return m; };
  M_.eyes = [-1, 1].map(s => P('head', [s * .0315, .1185, -.094])); M_.er = .0200 ** 2;
  const hb = [-.105, nk - .045, hd.z - .145, .105, top + .02, hd.z + .15], inH = (x, y, z, w = .1) => y > nk && Math.abs(x) < w && z > hb[2] && z < hb[5], inHb = (x, y, z) => inH(x, y, z, y > hd.y - .07 ? .1 : .070), hc = ['L', 'R'].map(q => { const a = P('hd' + q, [0, .006, 0]), b = P('hd' + q, [0, -.12, 0]); return { a, d: b.clone().sub(a).normalize(), q, m: P('fg' + q, [0, -.035, 0]) }; }), al = (c, x, y, z) => (x - c.a.x) * c.d.x + (y - c.a.y) * c.d.y + (z - c.a.z) * c.d.z, inHd = (x, y, z, o = 0) => hc.some(c => al(c, x, y, z) > o && Math.abs(x - c.a.x) < .2);
  const ty0 = P('hips', [0, .02, 0]).y, ty1 = P('chest', [0, D.torso - .02 - rig.cy, 0]).y, inT = (x, y, o = 0) => !lod && Math.abs(x) < .16 + o && y > ty0 - o && y < ty1 + o;   // ribs need a finer net than limbs
  M_.add(fNets(S, [-W, -.03, -.26, W, top + .03, .2], [.0144, .0300, .0360][lod], { grow: lod === 2 ? .007 : 0 }), (x, y, z) => fine && (inHb(x, y, z) || inHd(x, y, z)) || inT(x, y) ? null : [REG.skin, 1, wound(x, y, z)]);
  if (!lod) M_.add(fNets(S, [-.20, ty0 - .04, -.17, .20, ty1 + .04, .17], .0098), (x, y, z) => inT(x, y, .018) && !inH(x, y - .02, z) ? [REG.skin, 1, wound(x, y, z)] : null);
  if (fine) {
    M_.add(fNets(S, hb, [.0051, .0130][lod]), (x, y, z) => inH(x, Math.max(y, y > nk - .034 ? nk + 1e-4 : y), z) ? [REG.skin, 1, Math.max(wound(x, y, z), mouth(x, y, z))] : null);
    for (const c of hc) M_.add(fNets(S, [c.m.x - .15, c.m.y - .15, c.m.z - .115, c.m.x + .15, c.m.y + .17, c.m.z + .09], [.0064, .0150][lod]), (x, y, z) => inHd(x, y, z, -.016) ? [REG.skin, 1, 0] : null, ['fa' + c.q, 'hd' + c.q, 'fg' + c.q]);
    if (!lod) { for (const c of hc) M_.add(fNets(S, [c.m.x - .15, c.m.y - .16, c.m.z - .115, c.m.x + .15, c.m.y + .08, c.m.z + .09], .0050, { prims: S.nails, cuts: [] }), () => [REG.bone, 1, 0], ['hd' + c.q, 'fg' + c.q]); for (const q of ['L', 'R']) { const c = P('ft' + q, [0, -.055, -.14]); M_.add(fNets(S, [c.x - .08, c.y - .04, c.z - .06, c.x + .08, c.y + .04, c.z + .05], .0056, { prims: S.nails, cuts: [] }), () => [REG.bone, 1, 0], ['ft' + q]); } }
  }
  rotStalkerDress(M_, S, rig, lod, P);
  // trousers: held on the hip bones, one leg torn off above the knee, the other below it
  const C = new Sculpt(rig); C.ell('hips', [0, -.045, .006], [.134, .115, .094], .05); C.cap('hips', [-.075, .03, .006], [.075, .03, .006], .075, .075, .04); for (const [q, s] of [['L', -1], ['R', 1]]) { C.cap('th' + q, [s * .004, .0, 0], [0, -D.th, 0], .070, .054, .045); C.ell('hips', [s * .062, -.065, .044], [.058, .075, .052], .04); C.cap('sh' + q, [0, 0, 0], [0, -D.shin * .5, 0], .054, .060, .03); }
  const wy = P('hips', [0, .052, 0]).y, hipY = P('hips', [0, -.05, 0]).y, legs = [['L', -1, .70], ['R', 1, 1.30]].map(([q, s, e]) => ({ s, e: e * D.th, a: P('th' + q, [0, 0, 0]), d: P('th' + q, [0, -1, 0]).sub(P('th' + q, [0, 0, 0])) })), lt = (x, y, z) => { const l = legs[x > 0 ? 1 : 0]; return [(x - l.a.x) * l.d.x + (y - l.a.y) * l.d.y, l]; };
  M_.add(fNets(C, [-.42, P('shR', [0, -.3, 0]).y, -.2, .42, wy + .03, .2], [.0135, .031, .050][lod], { disp: (x, y, z) => { if (!fine) return 0; const [t, l] = lt(x, y, z), a = Math.atan2(z, x - l.a.x - l.d.x * t), kn = Math.exp(-(((t - D.th) / .07) ** 2)), gr = Math.exp(-((t / .10) ** 2)); return -(ridge(x * 9 + y * 5, y * 9 - Math.abs(x) * 14, z * 9, 3) * .010 * (1 - gr * .3) + Math.sin(t * 120 + a * 1.6 + N3(x, y, z, 12, 3) * 6) * .0028 * (kn + gr * .7) + N3(x, y, z, 7, 5) * .016) - (y > wy - .032 ? .003 : 0); } }), (x, y, z) => { const [t, l] = lt(x, y, z), jag = .035 * Math.sin(x * 47 + z * 31) + .05 * N3(x, y, z, 22, 9) + .05 * N3(x, y, z, 60, 2); if (y > wy) return null; const e = (l.e + jag - t) / .07; return e < 0 && y < hipY - .12 ? null : [REG.pants, y > hipY - .12 ? 1 : clamp(e), 0]; }, ['hips', 'thL', 'thR', 'shL', 'shR']);
  if (fine) {
    // human teeth gone bad: crowded, chipped, a few missing, roots showing
    for (let i = -5; i <= 5; i++) for (const u of [0, 1]) { const n = (i + 5) * 2 + u; if ([3, 8, 13, 18].includes(n)) continue; const a = i * .215, can = Math.abs(i) === 2 || Math.abs(i) === 3 && !u, l = [.0135, .0165, .0120, .0155, .0100][(n * 7) % 5] * (can ? 1.18 : 1), w = (Math.abs(i) < 2 ? .0040 : .0036) * (u ? 1.08 : .86), g = new THREE.CylinderGeometry(w * 1.05, w * (can ? .32 : .80), l, lod ? 5 : 8, lod ? 1 : 3).scale(1, 1, .72), x = Math.sin(a) * .0325, z = -.052 - Math.cos(a) * .0372; if (!lod) { const p = g.attributes.position; for (let k = 0; k < p.count; k++) if (p.getY(k) < -l * .4) p.setY(k, p.getY(k) + (hash3(i, u, Math.round(p.getX(k) * 900)) * .0030)); g.computeVertexNormals(); }
      M_.rigid(g, u ? 'head' : 'jaw', REG.bone, new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(u ? .06 : PI - .10, -a, ((n * 7) % 5 - 2) * .07)).setPosition(x, u ? .0555 - l * .5 : .0170 + l * .5, z + (u ? 0 : .003))); }
    for (const s of [-1, 1]) M_.rigid(new THREE.SphereGeometry(.0128, lod ? 10 : 22, lod ? 7 : 15), 'head', REG.eye, new THREE.Matrix4().makeTranslation(s * .0315, .1190, -.0770));
    // last wisps of hair: lank strands that follow the scalp, then hang
    if (!lod) { const rr = mulberry(91), sf = (x, y, z) => S.eval(hairP, [], x, y, z, 0, 1), hairP = S.p.filter(q => q.b === 'head' && !q.late), bi = BONES.indexOf('head'), hc0 = P('head', [0, .15, .015]); for (let i = 0; i < 105; i++) { const a = (rr() * 2 - 1) * 2.35, up = .10 + rr() * .95, d = new V3(Math.sin(a) * Math.cos(up), Math.sin(up), Math.cos(a) * Math.cos(up)), p = hc0.clone(), L = .07 + rr() * .10, n = 5; let r = .14; while (r > .04 && sf(hc0.x + d.x * r, hc0.y + d.y * r, hc0.z + d.z * r) > -.001) r -= .002; p.addScaledVector(d, r); const v = new V3(d.x * .5 + (rr() - .5) * .3, -.75, d.z * .5 + (rr() - .5) * .3).normalize(), st = M_.p.length / 3, w0 = .0020 + rr() * .0024;
      for (let j = 0; j <= n; j++) { const g = new V3(sf(p.x + .004, p.y, p.z) - sf(p.x - .004, p.y, p.z), sf(p.x, p.y + .004, p.z) - sf(p.x, p.y - .004, p.z), sf(p.x, p.y, p.z + .004) - sf(p.x, p.y, p.z - .004)).normalize(), b = new V3().crossVectors(v, g).normalize(), w = w0 * (1 - j / n * .5); for (const [u, o] of [[-1, 0], [0, .7], [1, 0]]) { const q = p.clone().addScaledVector(b, u * w).addScaledVector(g, o * w + .0013); M_.p.push(q.x, q.y, q.z); const m = g.clone().addScaledVector(b, u * .7).normalize(); M_.n.push(m.x, m.y, m.z); M_.r.push(REG.hair, 1, .9, 0); M_.si.push(bi, 0, 0, 0); M_.sw.push(1, 0, 0, 0); } if (j) for (let k = 0; k < 2; k++) { const e = st + (j - 1) * 3 + k, f = e + 3; M_.ix.push(e, f, e + 1, e + 1, f, f + 1); }
        v.y -= .28; v.normalize(); p.addScaledVector(v, L / n); const dd = sf(p.x, p.y, p.z); if (dd < .0015) p.addScaledVector(g, .0015 - dd); } } }
  }
  return M_.done();
}
/** Region ids used only by the survivor's shader block (NP_PL): 1 jacket, 2 trousers, 3 leather, 4 sole, 5 hair, 6 eye, 7 canvas, 8 glove, 9 metal, 10 webbing, 11 knit, 12 blanket, 13 hood, 14 lace. */
function sculptPlayer(rig) {
  const D = rig.D, T = D.torso, S = new Sculpt(rig), SD = [['L', -1], ['R', 1]];
  // body under the clothes: gives cloth its skin weights
  S.ell('hips', [0, .0, 0], [.150, .110, .100], .06); S.ell('torso', [0, .09, 0], [.138, .14, .098], .06); S.ell('chest', [0, .34, .004], [.160, .19, .115], .05); S.cap('chest', [-.13, .455, .01], [.13, .455, .01], .06, .06, .05);
  S.cap('chest', [0, .47, .022], [0, .59, .010], .060, .055, .05); S.cap('head', [0, -.05, .012], [0, .045, .010], .053, .056, .04, { nk: 1 }); for (const s of [-1, 1]) S.cap('chest', [s * .012, .50, -.050], [s * .054, .635, .006], .011, .014, .02);
  // ---- face: tired, weathered, healthy proportions
  const E = (c, q, k, o) => S.ell('head', c, q, k, o), K = (a, b, r0, r1, k, o) => S.cap('head', a, b, r0, r1, k, o), J = (a, b, r0, r1, k, o) => S.cap('jaw', a, b, r0, r1, k, o);
  E([0, .164, .016], [.0745, .0790, .0950], .03); E([0, .158, -.036], [.0580, .0460, .0460], .04); E([0, .098, -.026], [.0560, .0700, .0600], .04); E([0, .066, -.056], [.0390, .0310, .0400], .03);
  for (const s of [-1, 1]) {
    K([s * .010, .1385, -.0860], [s * .034, .1415, -.0845], .0085, .0086, .016); K([s * .034, .1415, -.0845], [s * .057, .133, -.061], .0086, .0075, .016); E([s * .048, .095, -.062], [.0200, .0170, .0190], .022); E([s * .047, .063, -.050], [.0165, .0240, .0230], .03); K([s * .052, .099, -.055], [s * .071, .107, -.010], .010, .007, .02);
    E([s * .0755, .106, .018], [.0070, .0300, .0175], .006, { rot: [.18, s * .42, s * .12] }); E([s * .073, .082, .008], [.0055, .010, .007], .006); E([s * .0810, .109, .012], [.0042, .0180, .0092], .004, { late: 2, rot: [.18, s * .42, s * .12] });
    E([s * .0315, .1185, -.097], [.0185, .0115, .0220], .012, { cut: 1 });
  }
  K([0, .130, -.0870], [0, .098, -.1020], .0066, .0076, .014); K([0, .098, -.1020], [0, .0825, -.1120], .0078, .0102, .010); E([0, .0785, -.1105], [.0104, .0090, .0098], .008); for (const s of [-1, 1]) { E([s * .0125, .0765, -.0995], [.0072, .0072, .0098], .006); E([s * .0064, .0700, -.1045], [.0034, .0038, .0052], .003, { late: 2 }); K([s * .0175, .073, -.0985], [s * .031, .047, -.0865], .0010, .0012, .010, { late: 2 }); }
  for (const s of [-1, 1]) { J([s * .057, .070, .004], [s * .053, .030, -.004], .0120, .0145, .02); J([s * .053, .030, -.004], [s * .022, .002, -.071], .0145, .0140, .02); } J([-.013, .001, -.0775], [.013, .001, -.0775], .0145, .0145, .016); S.ell('jaw', [0, .012, -.036], [.040, .020, .044], .03);
  for (const s of [-1, 1]) { const ex = s * .0315; E([ex, .1195, -.0770], [.0160, .0148, .0148], .006, { late: 1 }); E([ex, .1175, -.0935], [.0122, .0036, .0125], .0022, { late: 2, rot: [0, 0, s * .04] }); K([s * .019, .1245, -.0890], [s * .045, .1245, -.0790], .0010, .0010, .004, { late: 2 }); }
  for (const s of [-1, 1]) { K([0, .0480, -.0975], [s * .012, .0487, -.0945], .0038, .0036, .006, { late: 1 }); K([s * .012, .0487, -.0945], [s * .0245, .0430, -.0830], .0036, .0016, .006, { late: 1 }); J([0, .0365, -.0955], [s * .012, .0370, -.0925], .0046, .0042, .006, { late: 1 }); J([s * .012, .0370, -.0925], [s * .0235, .0415, -.0830], .0040, .0016, .006, { late: 1 }); K([0, .0428, -.1040], [s * .0255, .0425, -.0855], .0011, .0010, .003, { late: 2 }); }
  // ---- limbs and gloved hands
  for (const [q, s] of SD) {
    const U = 'ua' + q, F = 'fa' + q, W = 'hd' + q, G = 'fg' + q, X = -s, Q = 'th' + q, N = 'sh' + q, O = 'ft' + q; S.ell(U, [0, -.03, 0], [.05, .075, .055], .05); S.cap(U, [0, 0, 0], [0, -D.ua, 0], .046, .038, .035); S.cap(F, [0, 0, 0], [0, -D.fa, 0], .038, .027, .03);
    S.cap(W, [0, .035, 0], [0, -.015, 0], .0280, .0270, .02); S.ell(W, [X * .002, -.050, .001], [.0175, .047, .041], .018); S.ell(W, [X * .013, -.036, -.025], [.0155, .028, .018], .016);
    const cl = .48; for (let i = 0; i < 4; i++) { const z = (i - 1.5) * .0194, L = [.031, .036, .034, .027][i], rr = [.0096, .0100, .0097, .0088][i]; S.cap(W, [s * .006, -.03, z * .8], [s * .005, -.084, z], .0085, .0090, .007); let p = [0, 0, z], an = cl * .5; S.ell(G, [s * .003, 0, z], [rr * 1.12, rr * 1.15, rr * 1.03], .004); for (let j = 0; j < 3; j++) { const l = L * [1.05, .8, .62][j], n = [p[0] + X * Math.sin(an) * l, p[1] - Math.cos(an) * l, p[2] + (i - 1.5) * .0018]; S.cap(G, p, n, rr * (1 - j * .06), rr * (.95 - j * .06), .004); if (j < 2) S.ell(G, n, [rr * .98, rr * 1.02, rr * .98], .003); p = n; an += cl * (1 + ((i * 7 + j * 3) % 5) * .08); } }
    S.cap(W, [X * .012, -.022, -.034], [X * .024, -.050, -.056], .0145, .0115, .014); S.cap(W, [X * .024, -.050, -.056], [X * .031, -.079, -.057], .0112, .0088, .006);
    S.cap(Q, [0, .01, 0], [0, -D.th, 0], .082, .052, .05); S.cap(N, [0, 0, 0], [0, -D.shin, 0], .048, .034, .035); S.cap(O, [0, -.02, .02], [0, -.045, -.10], .036, .03, .03);
  }
  S.wounds = []; return S;
}
function buildPlayer(variant, lod) {
  const rig = new Rig('player'); rig.bindPose(); const D = rig.D, T = D.torso, S = sculptPlayer(rig), M_ = fWeights(new BodyMesh(S)), P = (b, v) => S.w(b, v), N3 = (x, y, z, f, a) => lump(x * f + a, y * f, z * f) - .5, fine = lod < 2, SD = [['L', -1], ['R', 1]], Z = (a, b, c) => [a, b, c][lod], y0 = P('torso', [0, 0, 0]).y, hd = P('head', [0, 0, 0]), W = P('hdR', [0, 0, 0]).x + .12, tris = [];
  const arm = SD.map(([q, s]) => ({ s, a: P('ua' + q, [0, 0, 0]), d: P('ua' + q, [0, -1, 0]).sub(P('ua' + q, [0, 0, 0])) })), leg = SD.map(([q, s]) => ({ s, a: P('th' + q, [0, 0, 0]), d: P('th' + q, [0, -1, 0]).sub(P('th' + q, [0, 0, 0])) })), along = (l, x, y) => (x - l.a.x) * l.d.x + (y - l.a.y) * l.d.y, axX = (l, x, y, t) => (x - l.a.x - l.d.x * t) * l.d.y * -1 + (y - l.a.y - l.d.y * t) * l.d.x;
  /** Lay a strap on a surface: each sample marches from outside along d until it meets the field, so nothing floats or sinks. */
  const ribbon = (field, L, w, h, reg, only, off = 0) => {
    const pts = L.map(({ p, d }) => { let r = .30, v = 1; for (; r > 0; r -= .006) { v = field(p.x + d.x * r, p.y + d.y * r, p.z + d.z * r); if (v < off) break; } const f = (r) => field(p.x + d.x * r, p.y + d.y * r, p.z + d.z * r); let a = r, b = r + .006; for (let i = 0; i < 6; i++) { const m = (a + b) / 2; f(m) < off ? a = m : b = m; } return p.clone().addScaledVector(d, a); });
    for (let k = 0; k < 2; k++) for (let i = 1; i < pts.length - 1; i++) pts[i].lerp(pts[i - 1].clone().add(pts[i + 1]).multiplyScalar(.5), .35);
    const e = .006, st = M_.p.length / 3, prof = [[-1, -.5], [-.94, .75], [-.5, 1], [.5, 1], [.94, .75], [1, -.5]], pn = [[-1, 0], [-.6, .8], [0, 1], [0, 1], [.6, .8], [1, 0]]; pts.forEach((c, i) => { const n = new V3(field(c.x + e, c.y, c.z) - field(c.x - e, c.y, c.z), field(c.x, c.y + e, c.z) - field(c.x, c.y - e, c.z), field(c.x, c.y, c.z + e) - field(c.x, c.y, c.z - e)).normalize(), t = pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize(), b = t.clone().cross(n).normalize(); n.crossVectors(b, t).normalize(); const ww = typeof w === 'function' ? w(i / (pts.length - 1)) : w; prof.forEach(([u, v], j) => { const x = c.clone().addScaledVector(b, u * ww).addScaledVector(n, v * h + .001), nn = b.clone().multiplyScalar(pn[j][0]).addScaledVector(n, pn[j][1]).normalize(); M_.p.push(x.x, x.y, x.z); M_.n.push(nn.x, nn.y, nn.z); M_.r.push(reg, Math.abs(u), 1, 0); M_.weights(x.x, x.y, x.z, only); }); if (i) for (let j = 0; j < 5; j++) { const a = st + (i - 1) * 6 + j, d2 = st + i * 6 + j; M_.ix.push(a, a + 1, d2, a + 1, d2 + 1, d2); } }); return pts; };
  const gear = (g, b, reg, m) => M_.rigid(g, b, reg, m), T4 = (x, y, z, a = 0, b = 0, c = 0) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(a, b, c)).setPosition(x, y, z);
  // ---- head, under the beanie line only
  const line = (z) => { const f = z - hd.z; return hd.y + (f < 0 ? .119 - .32 * f : .119 - .36 * f); }, hb = [-.105, hd.y - .115, hd.z - .145, .105, hd.y + .285, hd.z + .15], hx = Z(.0062, .0160, .036);
  M_.add(fNets(S, hb, hx), (x, y, z) => y > line(z) + .022 || y < hb[1] + .02 ? null : [REG.skin, 1, 0], ['head', 'jaw', 'chest']);
  if (fine) { for (const s of [-1, 1]) M_.rigid(new THREE.SphereGeometry(.0128, lod ? 10 : 24, lod ? 7 : 16), 'head', REG.eye, new THREE.Matrix4().makeTranslation(s * .0315, .1190, -.0770));
    M_.add(fNets(S, hb, Z(.0085, .019), { prims: S.p.filter(q => q.b === 'head' && !q.late), cuts: [], grow: .0036 }), (x, y, z) => { const f = z - hd.z, l = y - hd.y, e = Math.min((line(z) + .02 - y) / .02 + 1, (l - (f > .03 ? .030 + .012 * Math.cos(x * 40) : .078)) / .03, (f + .034) / .02, Math.abs(x) > .062 && f < .045 && f > .0 ? (l - .128) / .01 : 9); return e < 0 ? null : [REG.hair, clamp(e), 0]; }, ['head']); }
  { const K = new Sculpt(rig); K.ell('head', [0, .166, .013], [.0800, .0830, .1000], .03); K.ell('head', [0, .222, .040], [.052, .036, .062], .05); K.ell('head', [0, .130, .008], [.0800, .05, .0980], .03); // beanie with a turned-up cuff
    M_.add(fNets(K, [-.115, hd.y + .04, hd.z - .14, .115, hd.y + .30, hd.z + .15], Z(.0098, .021, .036), { grow: .0035, cuts: [sTrim((x, y, z) => y - line(z))], disp: (x, y, z) => { const e = y - line(z); return (e < .046 ? -.0055 * sstep(-.004, .003, e) * sstep(.047, .040, e) : 0) - (e > .05 ? ridge(x * 13, y * 20, z * 13, 2) * .0045 : 0); } }), (x, y, z) => { const e = y - line(z); return e < -.03 ? null : [11, e < .044 ? 1 : 0, 0]; }, ['head']); }
  // ---- jacket: its own cloth volume, creased where a body bends it
  const C = new Sculpt(rig); C.ell('chest', [0, .335, .006], [.176, .205, .134], .05); C.ell('chest', [0, .40, .045], [.150, .10, .095], .05); C.ell('torso', [0, .12, .002], [.156, .17, .122], .06); C.ell('hips', [0, -.045, .004], [.172, .150, .137], .06); for (const s of [-1, 1]) C.ell('hips', [s * .070, -.092, .048], [.098, .100, .090], .05); C.cap('hips', [-.064, -.13, .004], [.064, -.13, .004], .118, .118, .05);
  for (const [q, s] of SD) { C.cap('chest', [s * .06, .462, .012], [s * .180, .446, .012], .064, .062, .05); C.cap('chest', [s * .158, .482, .016], [s * .038, .560, .020], .030, .050, .05); C.ell('ua' + q, [-s * .006, -.045, .002], [.0600, .090, .0640], .05); C.cap('ua' + q, [0, -.02, 0], [0, -D.ua, 0], .0560, .0500, .04); C.cap('fa' + q, [0, 0, 0], [0, -D.fa + .02, 0], .0500, .0390, .03); C.ell('ua' + q, [0, -D.ua, .012], [.0480, .055, .0480], .03); C.ell('fa' + q, [0, -D.fa + .032, 0], [.0425, .026, .0425], .015); }
  const hem = P('hips', [0, -.118, 0]).y, col = P('chest', [0, .585, 0]).y, cuff = D.ua + D.fa + .004, crease = (x, y, z) => {
    let d = 0; const l = arm[x > 0 ? 1 : 0], t = along(l, x, y), sl = sstep(.0, .09, t) * sstep(.17, .24, Math.abs(x));
    if (sl > 0) { const r = axX(l, x, y, t), a = Math.atan2(z, r), el = Math.exp(-(((t - D.ua) / .062) ** 2)), wr = Math.exp(-(((t - cuff + .055) / .045) ** 2)), up = Math.exp(-(((t - .10) / .06) ** 2)), tw = t * 1 + a * .012; d += sl * (Math.pow(.5 + .5 * Math.sin(tw * 175 + N3(x, y, z, 11, 3) * 9), 2) * (.0088 * el * (z < .02 ? 1 : .5) + .0085 * wr + .0045 * up) + ridge(t * 13 + a * .8, a * .9 + 4, z * 6, 3) * .0065); }
    const bd = 1 - sl; if (bd > 0) { const v = y - y0, wst = Math.exp(-(((v - .115) / .070) ** 2)), a = Math.atan2(x, -z), pit = Math.exp(-(((v - .36) / .10) ** 2)) * sstep(.09, .16, Math.abs(x)); d += bd * (Math.pow(.5 + .5 * Math.sin(v * 118 + Math.abs(x) * 34 + N3(x, y, z, 7, 9) * 11), 2) * .0110 * wst + Math.pow(.5 + .5 * Math.sin((v - Math.abs(x) * 1.2) * 95 + N3(x, y, z, 8, 1) * 7), 2) * .0075 * pit + ridge(x * 8 + v * 3, v * 6 - Math.abs(x) * 5, z * 8, 3) * .0085 + Math.sin(a * 9 + N3(x, y, z, 5, 2) * 5) * .0045 * sstep(.05, -.12, v)); d -= .016 * Math.exp(-(((v - .085) / .024) ** 2)); }
    return d; }, pock = (x, y, z) => { if (z > -.03) return 0; const v = y - y0, u = Math.abs(x), b = (cx, cy, hx, hy) => sstep(.004, -.004, Math.max(Math.abs(u - cx) - hx, Math.abs(v - cy) - hy)); return .0060 * b(.082, .345, .046, .056) + .0035 * b(.082, .386, .049, .018) + .0080 * b(.098, .010, .055, .062) + .0035 * b(.098, .056, .058, .018) + .0045 * b(0, .2, .017, .40); };
  const jm = fNets(C, [-W, hem - .03, -.23, W, col + .06, .23], Z(.0147, .0330, .056), { grow: .004, cuts: [sTrim((x, y) => y - hem), sTrim((x, y) => Math.abs(x) > .25 ? cuff - along(arm[x > 0 ? 1 : 0], x, y) : 1), sTrim((x, y, z) => Math.abs(x) < .11 ? col - .03 + z * .25 - y : 1)], disp: (x, y, z) => fine ? -crease(x, y, z) * (lod ? .7 : 1) - pock(x, y, z) + .004 : 0 }); const trunk = C.p.filter(q => ['chest', 'torso', 'hips'].includes(q.b)), jf = (x, y, z) => S.eval(trunk, [], x, y, z, .004, 1) + (Math.abs(x) < .17 ? -crease(x, y, z) - pock(x, y, z) + .004 : 0);   // straps follow the trunk only, never a sleeve
  M_.add(jm, (x, y, z) => { if (y < hem - .028) return null; return [REG.shirt, 1, 0]; }, ['hips', 'torso', 'chest', 'uaL', 'uaR', 'faL', 'faR', 'thL', 'thR']);
  // collar and the hood lying in folds behind the neck
  { const H = new Sculpt(rig); sChain(H, 'chest', [[-.030, .478, -.096], [-.066, .520, -.062], [-.084, .556, -.005], [-.074, .566, .052], [-.040, .560, .088], [0, .556, .098], [.040, .560, .088], [.074, .566, .052], [.084, .556, -.005], [.066, .520, -.062], [.030, .478, -.096]], [.016, .019, .022, .025, .028, .030, .028, .025, .022, .019, .016], .012); H.ell('chest', [0, .505, .118], [.094, .062, .036], .035); H.ell('chest', [0, .452, .134], [.060, .050, .024], .035); H.cap('chest', [-.060, .535, .105], [.060, .535, .105], .024, .024, .03);
    M_.add(fNets(H, [-.16, y0 + .37, -.15, .16, y0 + .63, .20], Z(.0108, .026, .042), { disp: (x, y, z) => fine ? -(Math.pow(.5 + .5 * Math.sin((y - y0) * 150 - Math.abs(x) * 60 + N3(x, y, z, 12, 4) * 8), 2) * .0060 * sstep(.02, .09, z) + ridge(x * 16, y * 16, z * 16, 3) * .0055) + .002 : 0 }), () => [13, 1, 0], ['chest']); }
  // ---- cargo trousers, bloused into the boots
  const L = new Sculpt(rig); L.ell('hips', [0, -.035, .004], [.152, .125, .114], .05); for (const [q, s] of SD) { L.ell('hips', [s * .066, -.075, .050], [.078, .088, .070], .04); L.cap('th' + q, [0, -.01, 0], [0, -D.th, 0], .0900, .0680, .045); L.ell('th' + q, [0, -D.th, -.012], [.0640, .070, .0620], .03); L.cap('sh' + q, [0, 0, 0], [0, -.150, .006], .0660, .0640, .03); L.ell('sh' + q, [0, -.168, .004], [.0680, .044, .0700], .02); sBox(L, 'th' + q, [s * .080, -.235, .008], [.0190, .0780, .0610], .012, .010, { rot: [0, 0, s * .03] }); sBox(L, 'th' + q, [s * .084, -.172, .008], [.0200, .0190, .0650], .008, .003, { rot: [0, 0, s * .03] }); }
  const bt = .232; M_.add(fNets(L, [-.34, P('shL', [0, -bt - .03, 0]).y, -.2, .34, y0 + .02, .22], Z(.0142, .035, .056), { cuts: [sTrim((x, y) => D.th + bt - along(leg[x > 0 ? 1 : 0], x, y))], disp: (x, y, z) => { if (!fine) return 0; const l = leg[x > 0 ? 1 : 0], t = along(l, x, y), a = Math.atan2(z, axX(l, x, y, t)), kn = Math.exp(-(((t - D.th) / .068) ** 2)), bl = Math.exp(-(((t - D.th - .165) / .052) ** 2)), gr = Math.exp(-(((t - .02) / .07) ** 2)), pk = Math.abs(x) - Math.abs(l.a.x) - Math.abs(l.d.x) * t > .055 && t > .14 && t < .32 ? .25 : 1; return -(Math.pow(.5 + .5 * Math.sin(t * 135 + Math.cos(a) * 1.4 + N3(x, y, z, 9, 3) * 9), 2) * (.0125 * kn * (z > -.01 ? 1 : .6) + .0120 * bl + .0060 * gr) + ridge(t * 9 + a * .6, a * 1.1 + (x > 0 ? 9 : 3), y * 4, 3) * .0095) * pk + .004 + .014 * sstep(D.th + bt - .035, D.th + bt - .002, t); } }), (x, y, z) => { const l = leg[x > 0 ? 1 : 0]; return y > hem + .045 || along(l, x, y) > D.th + bt + .03 ? null : [REG.pants, 1, 0]; }, ['hips', 'thL', 'thR', 'shL', 'shR']);
  // ---- boots: shaft, creased vamp, toe cap, welted sole, laces that sit on the leather
  for (const [q, s] of SD) {
    const B = new Sculpt(rig), O = 'ft' + q, N = 'sh' + q, sh = D.shin; B.cap(N, [0, -sh + .200, .004], [0, -sh + .05, .006], .0530, .0450, .02); B.ell(N, [0, -sh + .198, .004], [.0560, .012, .0560], .008); B.ell(O, [0, -.026, .032], [.0370, .0480, .0420], .02); B.cap(O, [0, -.008, -.012], [s * .002, -.032, -.090], .0400, .0320, .03); B.ell(O, [s * .004, -.036, -.122], [.0440, .0290, .0440], .015); B.cap(N, [0, -sh + .175, -.044], [0, -sh + .04, -.036], .016, .016, .012); B.cap(O, [0, .022, -.040], [0, .002, -.086], .015, .014, .012);
    const inv = rig[O].matrixWorld.clone().invert(), v = new V3(), loc = (x, y, z) => v.set(x, y, z).applyMatrix4(inv), c = P(O, [0, .06, -.04]), f = Z(.0106, .027, .042); const so = [[s * .002, .040, .036], [s * .006, -.092, .044], [s * .002, -.138, .036]], slab = (X, Zz) => { let d = 9; for (let i = 0; i < 2; i++) { const [ax, az, ar] = so[i], [bx, bz, br] = so[i + 1], dx = bx - ax, dz = bz - az, t = clamp(((X - ax) * dx + (Zz - az) * dz) / (dx * dx + dz * dz)); d = Math.min(d, Math.hypot(X - ax - dx * t, Zz - az - dz * t) - lerp(ar, br, t)); } return d; };
    B.p.push({ b: O, k: .004, cx: c.x, cy: c.y - .12, cz: c.z, R: .16, f: (x, y, z) => { const p = loc(x, y, z), d = slab(p.x, p.z) - .004, h = Math.abs(p.y + .0655) - .0095 + (p.z > -.055 && p.z < -.005 ? .004 * sstep(-.066, -.075, p.y) : 0); return Math.min(Math.max(d, h), 0) + Math.hypot(Math.max(d, 0), Math.max(h, 0)) - .001; } });
    const bm = fNets(B, [c.x - .10, c.y - .15, c.z - .165, c.x + .10, c.y + .20, c.z + .15], f, { disp: (x, y, z) => { const p = loc(x, y, z); return fine && p.y > -.04 ? -(Math.pow(.5 + .5 * Math.sin((p.y - p.z * .9) * 190 + N3(x, y, z, 20, 2) * 5), 2) * .0035 * Math.exp(-(((p.y + p.z * .3 - .015) / .035) ** 2)) + (p.z < -.112 ? .0022 : 0)) + .0008 : 0; } });
    M_.add(bm, (x, y, z) => { const p = loc(x, y, z); return p.y > .206 ? null : [p.y < -.0545 ? 4 : 3, p.z < -.112 ? .4 : 1, 0]; }, [O, N]);
    if (fine) { const bf = bm.field, dir = (b, d) => P(b, d).sub(P(b, [0, 0, 0])).normalize(); for (let i = 0; i < 9; i++) for (const e of [-1, 1]) { if (lod) continue; const Ls = []; for (let j = 0; j <= 4; j++) { const u = j / 4 * 2 - 1; if (i < 3) { const z = -.092 + i * .021 + e * u * .008; Ls.push({ p: P(O, [0, -.045, z]), d: dir(O, [u * .42, .9, -.25 - i * .12]) }); } else { const y = -sh + .052 + (i - 3) * .0245 + e * u * .010; Ls.push({ p: P(N, [0, y, .0]), d: dir(N, [u * .46, 0, -1]) }); } } ribbon(bf, Ls, .0024, .0026, 14, [O, N]); }
      if (!lod) for (const e of [-1, 1]) { const Ls = []; for (let j = 0; j <= 8; j++) { const a = j / 8 * PI * 1.0; Ls.push({ p: P(N, [e * .012, -sh + .188 - Math.sin(a) * .030 - j * .0012, 0]), d: dir(N, [e * (.05 + j * .055), 0, -1]) }); } ribbon(bf, Ls, .0022, .0030, 14, [O, N], .002); } }
  }
  // ---- gloves
  for (const [q] of SD) { const a = P('hd' + q, [0, .03, 0]), d = P('hd' + q, [0, -1, 0]).sub(P('hd' + q, [0, 0, 0])), m = P('fg' + q, [0, -.01, 0]); M_.add(fNets(S, [m.x - .13, m.y - .12, m.z - .085, m.x + .13, m.y + .14, m.z + .075], Z(.0076, .0200, .030), { grow: .0008, disp: (x, y, z) => fine ? -ridge(x * 42, y * 42, z * 42, 2) * .0016 : 0 }), (x, y, z) => { const t = (x - a.x) * d.x + (y - a.y) * d.y; return t < 0 ? null : [REG.glove, t < .028 ? .3 : 1, 0]; }, ['fa' + q, 'hd' + q, 'fg' + q]); }
  // ---- straps lie on the jacket: padded over the shoulder, webbing back under the arm, belt across the waist
  if (fine) { const n = Z(30, 12), at = (v) => new V3(v[0], v[1] + y0, v[2]), only = ['chest', 'torso', 'hips'];
    for (const s of [-1, 1]) { const A = [], B = []; for (let i = 0; i <= n; i++) { const u = i / n, a = lerp(.30, 1.06, u) * PI, py = lerp(.40, .43, u) - .20 * sstep(.62, 1, u); A.push({ p: at([s * (lerp(.082, .108, sstep(0, .45, u)) + .022 * sstep(.5, 1, u)), py, .008]), d: new V3(0, Math.sin(a) * (u > .62 ? 1 - sstep(.62, .8, u) : 1), Math.cos(a)).normalize() }); } const pa = ribbon(jf, A, (u) => .026 * (1 - .45 * sstep(.86, 1, u)), .0085, 10, only), end = pa[pa.length - 1]; const a0 = Math.atan2(Math.abs(end.x), -end.z); for (let i = 0; i <= n * .7; i++) { const u = i / (n * .7), a = lerp(a0, 2.62, u); B.push({ p: new V3(0, lerp(end.y + .012, y0 + .09, u), 0), d: new V3(s * Math.sin(a), 0, -Math.cos(a)) }); } ribbon(jf, B, .0125, .0028, 10, only); if (!lod) { const e = pa[Math.floor(pa.length * .88)]; gear(new THREE.BoxGeometry(.036, .020, .008), 'chest', REG.metal, T4(e.x, e.y - y0, e.z - .012, .1, 0, 0)); } }
    const H = []; for (let i = 0; i <= n * 1.5; i++) { const a = lerp(-2.55, 2.55, i / (n * 1.5)); H.push({ p: at([0, .083 - .012 * Math.cos(a), 0]), d: new V3(Math.sin(a), 0, -Math.cos(a)) }); } const hp = ribbon(jf, H, .0165, .0036, 10, ['torso', 'hips']), mid = hp[Math.floor(hp.length / 2)]; gear(new THREE.BoxGeometry(.056, .040, .013, 2, 2, 1), 'torso', REG.metal, T4(0, mid.y - y0, mid.z - .008));
    const Sx = []; for (let i = 0; i <= 10; i++) { const x = lerp(-.108, .108, i / 10); Sx.push({ p: at([x, .385, 0]), d: new V3(0, 0, -1) }); } ribbon(jf, Sx, .0085, .0026, 10, only, .004); if (!lod) gear(new THREE.BoxGeometry(.026, .022, .010), 'chest', REG.metal, T4(0, .385, -.146)); }
  gear(new THREE.CylinderGeometry(.020, .017, .1, lod ? 8 : 18, 1).rotateX(PI / 2), 'chest', REG.metal, T4(-.152, .5, -.115)); gear(new THREE.CylinderGeometry(.026, .024, .032, lod ? 8 : 18).rotateX(PI / 2), 'chest', REG.metal, T4(-.152, .5, -.168)); if (fine) gear(new THREE.TorusGeometry(.0205, .004, 5, 14), 'chest', REG.metal, T4(-.152, .5, -.100)); gear(new THREE.BoxGeometry(.040, .022, .030), 'chest', 10, T4(-.134, .482, -.102));
  // ---- BACKPACK: everything from here to pack[1] is the pack and nothing else, so its weights can be moved to a spring bone
  const from = M_.p.length / 3, pk = new Sculpt(rig); sBox(pk, 'chest', [0, .245, .216], [.136, .195, .076], .050, .02, { tp: .10 }); pk.ell('chest', [0, .17, .245], [.142, .13, .080], .04); sBox(pk, 'chest', [0, .155, .318], [.098, .088, .036], .026, .008); sBox(pk, 'chest', [0, .232, .322], [.103, .020, .038], .012, .003); for (const s of [-1, 1]) { sBox(pk, 'chest', [s * .154, .145, .212], [.034, .078, .052], .024, .008); sBox(pk, 'chest', [s * .157, .214, .212], [.036, .016, .055], .010, .003); }
  const fl = new Sculpt(rig); sBox(fl, 'chest', [0, .432, .214], [.142, .030, .098], .028, .02, { rot: [.10, 0, 0] }); sBox(fl, 'chest', [0, .372, .300], [.136, .062, .017], .012, .03, { rot: [-.10, 0, 0] });
  const only = ['chest', 'torso'], cr = (x, y, z) => fine ? -(ridge(x * 11, (y - y0) * 11, z * 11, 3) * .0110 + N3(x, y, z, 24, 1) * .0060) + .004 : 0, pm = fNets(pk, [-.22, y0 + .015, .10, .22, y0 + .48, .38], Z(.0134, .031, .046), { disp: cr });
  M_.add(pm, (x, y, z) => fine && z < .150 && Math.abs(x) < .10 && y > y0 + .10 && y < y0 + .38 ? null : [REG.gear, 1, 0], only); const fm = fNets(fl, [-.18, y0 + .28, .09, .18, y0 + .49, .35], Z(.0134, .031, .046), { grow: .003, disp: cr }); M_.add(fm, () => [REG.gear, .5, 0], only);
  { const R = new Sculpt(rig); R.cap('chest', [-.165, .012, .215], [.165, .012, .215], .066, .066, .02); M_.add(fNets(R, [-.26, y0 - .08, .12, .26, y0 + .10, .31], Z(.0140, .032, .046), { disp: (x, y, z) => (Math.abs(x) > .188 ? (Math.abs(x) - .188) * 1.3 : 0) + (fine ? .009 * Math.exp(-(((Math.abs(x) - .085) / .013) ** 2)) - ridge(x * 9, y * 16, z * 16, 3) * .005 : 0) }), () => [12, 1, 0], only);
    if (fine) { const uf = (x, y, z) => Math.min(pm.field(x, y, z), fm.field(x, y, z)), rf = (x, y, z) => Math.hypot(y - y0 - .012, z - .215) - .0615, n = Z(16, 8); for (const s of [-1, 1]) { const A = [], B = []; for (let i = 0; i <= n; i++) { const u = i / n; A.push({ p: new V3(s * .070, y0 + lerp(.445, .200, u), .20), d: new V3(0, u < .22 ? 1 - u * 4 : 0, .4 + u * 3).normalize() }); const a = u * TAU; B.push({ p: new V3(s * .085, y0 + .012, .215), d: new V3(0, Math.sin(a), Math.cos(a)) }); } ribbon(uf, A, .0115, .0030, 3, only); ribbon(rf, B, .0110, .0030, 3, only); if (!lod) { let z = .40; while (z > .2 && uf(s * .070, y0 + .245, z) > 0) z -= .003; gear(new THREE.TorusGeometry(.0150, .0026, 5, 4).rotateZ(PI / 4), 'chest', REG.metal, T4(s * .070, .245, z + .006)); } }
      if (!lod) { gear(new THREE.TorusGeometry(.030, .0055, 6, 14, PI).scale(1, .8, 1), 'chest', 10, T4(0, .455, .165)); } } }
  { const cz = P('chest', [0, 0, 0]).z, bc = BONES.indexOf('chest'), bp = BONES.indexOf('pack'); for (let i = from; i < M_.p.length / 3; i++) { const w = sstep(.11, .17, M_.p[i * 3 + 2] - cz); M_.si[i * 4] = bc; M_.si[i * 4 + 1] = bp; M_.si[i * 4 + 2] = M_.si[i * 4 + 3] = 0; M_.sw[i * 4] = 1 - w; M_.sw[i * 4 + 1] = w; M_.sw[i * 4 + 2] = M_.sw[i * 4 + 3] = 0; } } const g = M_.done(); g.userData.pack = [from, M_.p.length / 3]; return g;
}
/** Anatomy for one archetype, in the rig's bind pose. */
function sculptBody(rig, type, sd) {
  const D = rig.D, g = D.g, T = D.torso, cy = rig.cy, S = new Sculpt(rig), st = type === 'stalker', br = type === 'brute', ru = type === 'runner', pl = type === 'player', r = mulberry(sd * 977 + 13), ra = (a, b) => a + r() * (b - a), H = D.head, C = (y) => y - cy;
  // pelvis, belly, ribcage
  S.ell('hips', [0, .01, .004], [.152 * g, .105, .104 * g], .06); for (const s of [-1, 1]) { S.ell('hips', [s * .072 * g, -.055, .045 * g], [.078 * g, .088, .075 * g], .05); if (!br) S.ell('hips', [s * .12 * g, .045, -.03], [.035 * g, .05, .04 * g], .045); }
  if (st) { S.ell('torso', [0, .06, .012], [.078, .12, .058], .06); S.ell('chest', [0, C(T * .66), .012], [.128, T * .33, .108], .05); }
  else if (br) { S.ell('torso', [0, .16, -.07], [.36, .28, .33], .12); S.ell('torso', [.05, .02, -.12], [.3, .2, .25], .12); S.ell('chest', [0, C(T * .74), .0], [.42, .3, .29], .12); S.ell('chest', [.14, C(T * .98), .13], [.24, .19, .2], .1); S.ell('chest', [-.2, C(T * .9), .1], [.18, .14, .17], .08); }
  else { const hollow = ru ? .82 : pl ? 1 : ra(.92, 1.12); S.ell('torso', [0, .07, -.004], [.142 * g, .15, .1 * g * hollow], .06); S.ell('chest', [0, C(T * .60), .008], [.163 * g, T * .36, .116 * g], .05); S.ell('chest', [0, C(T * .8), .03], [.15 * g, .1, .085 * g], .06); if (!ru && !pl && r() < .5) S.ell('torso', [0, .05, -.05], [.115, .1, .075], .07); }
  // pectorals, shoulder girdle, clavicles, scapulae, traps
  const sw = D.sh, ty = T - (br ? .1 : .055); if (!br) { for (const s of [-1, 1]) { S.ell('chest', [s * .068 * g, C(T * .74), -.078 * g], [.07 * g, .052, st || ru ? .02 : pl ? .032 : .022], .06, { rot: [0, 0, s * .25] }); S.cap('chest', [s * .02, C(T - .03), -.06 * g], [s * sw * .93, C(ty + .02), -.012], .013, .016, .03); S.ell('chest', [s * .085 * g, C(T * .72), .088 * g], [.052 * g, .075, .022], .035, { rot: [0, s * .3, s * .2] }); S.cap('chest', [s * sw * .92, C(ty + .006), .014], [s * .03, C(T + .062), .018], .03 * g, .03, .05); } S.cap('chest', [-sw * .7, C(ty - .02), .008], [sw * .7, C(ty - .02), .008], .058 * g, .058 * g, .05); }
  else for (const s of [-1, 1]) { S.cap('chest', [s * .12, C(T * .92), .05], [s * sw, C(ty), .05], .2, .17, .1); S.ell('chest', [s * .17, C(T * .74), -.2], [.17, .12, .1], .08); }
  // neck
  S.cap('chest', [0, C(T - .04), .012], [0, C(T + D.neck * .6), .004], br ? .15 : .056 * (st ? .86 : 1), br ? .12 : .05 * (st ? .86 : 1), .05); S.cap('head', [0, -.03, .006], [0, .04, .006], br ? .1 : .047 * (st ? .86 : 1), .05 * H, .04, { nk: 1 }); if (!pl) for (const s of [-1, 1]) S.cap('chest', [s * .012, C(T - .02), -.05], [s * .045, C(T + D.neck + .02), -.005], .011, .012, .022);
  if (st) for (let i = 0; i < 9; i++) S.ell(i < 4 ? 'torso' : 'chest', [0, i < 4 ? .02 + i * .07 : C(.02 + i * .07), .07 + Math.sin(i / 8 * PI) * .055], [.011, .02, .026], .018);
  // skull, face and features. Order: masses, sockets cut in, then lids / lips / nostrils laid over the cuts ('late')
  const h = (v) => v.map(q => q * H), hn = st ? [0, 0] : [r() * .004 - .002, r() * .004 - .002]; const E = (c, q, k, o) => S.ell('head', h(c), h(q), k * H, o), K = (a, b, r0, r1, k, o) => S.cap('head', h(a), h(b), r0 * H, r1 * H, k * H, o);
  E([0, .164, .016], [.0735, .078, st ? .108 : .094], .03); E([0, .158, -.036], [.058, .046, .046], .04); E([0, .098, -.026], [.052, .07, .058], .04); E([0, .066, -.058], [.036, .03, .04], .03);
  for (const s of [-1, 1]) {
    K([s * .010, .1395, -.0855], [s * .034, .1425, -.083], .0085, .0085, .016); K([s * .034, .1425, -.083], [s * .057, .134, -.060], .0085, .0075, .016);                // brow ridge
    K([s * .030, .0935, -.0785], [s * .052, .099, -.062], .0105, .0115, .02); K([s * .052, .099, -.062], [s * .069, .109, -.012], .0095, .006, .018);                   // cheekbone and arch
    if (st) K([s * .07, .11, .01], [s * .115, .2, .045], .017, .003, .018); else { E([s * .0755, .108, .018], [.0065, .031, .018], .006, { rot: [.18, s * .42, s * .10] }); E([s * .073, .083, .008], [.005, .010, .007], .006); E([s * .0805, .111, .012], [.0042, .0185, .0095], .004, { late: 2, rot: [.18, s * .42, s * .10] }); }
    E([s * .0315, .1185, -.096], [.0195, .0135, .024], .012, { cut: 1 }); E([s * .080, .146, -.040], [.012, .030, .030], .034, { cut: 1 });                                   // orbit, temple
    if (!pl) E([s * .060, .064, -.060], [.0125, .024, .026], .032, { cut: 1 });
  }
  if (st) E([0, .082, -.095], [.011, .014, .01], .02); else {
    K([0, .130, -.0865], [hn[0], .098, -.1025], .0062, .0072, .014); K([hn[0], .098, -.1025], [hn[0] * 2, .0815, -.1125], .0074, .0098, .010); E([hn[0] * 2, .0775, -.1115], [.0098, .0088, .0095], .008);
    for (const s of [-1, 1]) { E([s * .0118 + hn[0], .0755, -.1005], [.0068, .0070, .0095], .006); E([s * .0062 + hn[0], .0690, -.1050], [.0032, .0042, .0052], .003, { late: 2 }); K([s * .0165, .073, -.0985], [s * .031, .045, -.0845], .0012, .0016, .009, { late: 2 }); }
  }
  // mandible: ramus, body, chin, slightly parted
  for (const s of [-1, 1]) { S.cap('jaw', h([s * .054, .070, .004]), h([s * .049, .030, -.006]), .010 * H, .0115 * H, .02 * H); S.cap('jaw', h([s * .049, .030, -.006]), h([s * .021, .004, -.068]), .0118 * H, .0118 * H, .02 * H); }
  S.cap('jaw', h([-.012, .003, -.0745]), h([.012, .003, -.0745]), .0135 * H, .0135 * H, .016 * H); S.ell('jaw', h([0, .010, -.036]), h([.036, .015, .042]), .03 * H);
  if (!pl) E([0, .0385, -.088], [st ? .040 : .0265, .0135, .036], .007, { cut: 1 });
  for (const s of [-1, 1]) {                                                                                                    // eyelids: a skin cap over the eyeball, opened by an almond slit
    const ex = s * .0315, op = st ? .0072 : pl ? .0044 : .0050; E([ex, .1195, -.0770], [.0158, .0148, .0148], .006, { late: 1 }); E([ex, .1172, -.0935], [.0122, op, .0125], .0022, { late: 2, rot: [0, 0, s * .10] });
    K([s * .019, .1235, -.0885], [s * .045, .1240, -.0790], .0009, .0009, .004, { late: 2 }); K([s * .021, .1050, -.0880], [s * .043, .1065, -.0800], .0010, .0010, .005, { late: 2 });     // lid crease, bag
  }
  if (!st) for (const s of [-1, 1]) { K([0, .0535, -.0960], [s * .012, .0540, -.0925], .0032, .0030, .006, { late: 1 }); K([s * .012, .0540, -.0925], [s * .0255, .0440, -.0790], .0030, .0018, .006, { late: 1 }); S.cap('jaw', h([0, .0215, -.0895]), h([s * .012, .0230, -.0865]), .0040 * H, .0036 * H, .006 * H, { late: 1 }); S.cap('jaw', h([s * .012, .0230, -.0865]), h([s * .0250, .0335, -.0760]), .0034 * H, .0018 * H, .006 * H, { late: 1 }); }
  // limbs
  for (const [q, s] of [['L', -1], ['R', 1]]) {
    const ab = br && s > 0 ? 1.28 : 1, a = g * ab, U = 'ua' + q, F = 'fa' + q, W = 'hd' + q, G = 'fg' + q, thin = st ? .8 : ru ? .9 : 1; S.ell(U, [-s * .002, -.04, 0], [.046 * a, .078 * a, .05 * a], .05); S.cap(U, [0, 0, 0], [0, -D.ua, 0], .041 * a * thin, .034 * a * thin, .035); S.ell(U, [0, -D.ua * .48, -.012 * a], [.034 * a * thin, D.ua * .26, .036 * a * thin], .03); S.ell(U, [0, -D.ua * .4, .015 * a], [.034 * a * thin, D.ua * .28, .034 * a * thin], .03); S.ell(U, [0, -D.ua, .014 * a], [.026 * a * thin, .03 * a, .024 * a], .022);
    S.cap(F, [0, 0, 0], [0, -D.fa, 0], .034 * a * thin, .0225 * a * thin, .03); S.ell(F, [s * .006, -D.fa * .25, -.004], [.038 * a * thin, D.fa * .25, .038 * a * thin], .03); S.ell(F, [0, -D.fa + .005, 0], [.02 * a, .02, .028 * a], .018);
    const hs = (br ? 1.6 * ab : st ? 1.18 : 1), X = -s; S.ell(W, [X * .002, -.048 * hs, 0], [.0155 * hs, .046 * hs, .039 * hs], .02); S.ell(W, [X * .012 * hs, -.035 * hs, -.024 * hs], [.014 * hs, .026 * hs, .017 * hs], .016);
    const cl = br ? .6 : st ? .34 : ra(.25, .7), fl = st ? 1.75 : 1; for (let i = 0; i < 4; i++) { const z = (i - 1.5) * .0185 * hs, L = [.031, .036, .034, .027][i] * hs * fl, rr = .0082 * hs * (st ? .86 : 1); let p = [0, 0, z], an = cl * .5; for (let j = 0; j < 3; j++) { const l = L * [1.05, .8, .62][j], n = [p[0] + X * Math.sin(an) * l, p[1] - Math.cos(an) * l, p[2] + (i - 1.5) * .0022 * hs]; S.cap(G, p, n, rr * (1 - j * .12), rr * (.9 - j * .13), .006); p = n; an += cl * (1 + ((i * 7 + j * 3) % 5) * .08); } S.cap(G, p, [p[0] + X * Math.sin(an) * .017 * hs * (st ? 2.6 : 1), p[1] - Math.cos(an) * .017 * hs * (st ? 2.6 : 1), p[2]], rr * .62, st ? .0012 : .003, .003, { nail: 1 }); }
    { const p0 = [X * .012 * hs, -.022 * hs, -.034 * hs], p1 = [X * .024 * hs, -.05 * hs, -.056 * hs], p2 = [X * .031 * hs, -.079 * hs, -.057 * hs]; S.cap(W, p0, p1, .0125 * hs, .0095 * hs, .014); S.cap(W, p1, p2, .0095 * hs, .0065 * hs, .006); }
    const Q = 'th' + q, N = 'sh' + q, O = 'ft' + q; S.cap(Q, [0, .02, 0], [0, -D.th, 0], .078 * g, .047 * g, .05); S.ell(Q, [s * .008, -D.th * .42, -.022 * g], [.05 * g * thin, D.th * .4, .042 * g * thin], .06); S.ell(Q, [0, -D.th * .45, .026 * g], [.044 * g * thin, D.th * .38, .037 * g * thin], .06); S.ell(Q, [0, -D.th, -.026 * g], [.03 * g, .036, .02 * g], .022);
    S.cap(N, [0, 0, 0], [0, -D.shin, 0], .043 * g, .0265 * g, .035); S.ell(N, [0, -D.shin * .27, .026 * g], [.04 * g * thin, D.shin * .24, .035 * g * thin], .035); S.cap(N, [0, -.05, -.03 * g], [0, -D.shin * .85, -.014 * g], .013 * g, .01 * g, .025); for (const e of [-1, 1]) S.ell(N, [e * .027 * g, -D.shin, .004], [.0125 * g, .017, .015], .014);
    const f = Math.max(1, g * .84); S.ell(O, [0, -.038, .032 * f], [.03 * f, .034, .036 * f], .025); S.cap(O, [0, -.028, 0], [0, -.053, -.095 * f], .032 * f, .022 * f, .03); S.ell(O, [s * .004, -.057, -.088 * f], [.04 * f, .017, .038 * f], .022); for (let i = 0; i < 5; i++) S.ell(O, [(i - 2) * .0148 * f, -.061, (-.132 - (i === (s > 0 ? 0 : 4) ? .008 : 0) + Math.abs(i - 2) * .005) * f], [.0078 * f, .009, .017 * f], .006);
  }
  // rib relief, emaciated belly, spine furrow
  const ribs = st ? .0075 : ru ? .0058 : br ? 0 : pl ? 0 : .0036, ch = rig.chest.getWorldPosition(new V3()), y0 = ch.y + C(T * .32), y1 = ch.y + C(T * .84); S.dispBody = ribs ? (x, y, z) => { if (y < y0 - .05 || y > y1 + .03 || Math.abs(x) > .17 * Math.max(g, 1)) return 0; const m = sstep(y0 - .03, y0 + .04, y) * (1 - sstep(y1 - .05, y1 + .02, y)), side = .35 + .65 * sstep(.015, .07, Math.abs(x)); return (Math.sin((y - y0 + Math.abs(x) * (z < ch.z ? .42 : -.22)) * 128) * .5 + .15) * ribs * m * side + (z > ch.z ? .009 * Math.exp(-((x / .014) ** 2)) * m : 0); } : null;
  // wounds: bites and missing flesh, authored per seed
  S.wounds = []; if (!pl) { const spots = [['uaL', [-.03, -D.ua * .5, 0]], ['faR', [.02, -D.fa * .4, -.02]], ['torso', [.09 * g, .08, -.08 * g]], ['chest', [-.1 * g, C(T * .6), -.1 * g]], ['thL', [-.05 * g, -D.th * .5, -.04 * g]], ['chest', [.085, C(T * .78), -.095]], ['shR', [.03, -D.shin * .35, -.02]]], n = br ? 5 : 3 + Math.floor(r() * 2); for (let i = 0; i < n; i++) { const [b, c] = spots.splice(Math.floor(r() * spots.length), 1)[0], R = ra(.024, .045) * (br ? 2 : 1); S.ell(b, c, [R, R * ra(1, 1.6), R], .012, { cut: 1 }); S.wounds.push([S.w(b, c), R * 1.75]); } } S.wounds.push([S.w('jaw', h([.004, .030, -.070])), pl ? 0 : .019 * H]);
  return S;
}
/** The brute: a very large, heavy man (about 2.1 m). Trunk masses are authored in bind-pose world heights. */
function sculptBrute(rig, sd) {
  const D = rig.D, cy = rig.cy, H = D.head, S = new Sculpt(rig), by = { hips: D.hip, torso: D.hip + .08, chest: D.hip + .08 + cy }, r = mulberry(sd * 977 + 13);
  const A = (b, x, y, z) => [x, y - by[b], z], L = (b, x, y, z, rx, ry, rz, k, o) => S.ell(b, A(b, x, y, z), [rx, ry, rz], k, o), Q = (b, a, c, ra, rb, k, o) => S.cap(b, A(b, ...a), A(b, ...c), ra, rb, k, o);
  // pelvis, seat, and the gut: one deep mass whose lowest part hangs in front of the belt
  L('hips', 0, 1.02, .012, .222, .13, .158, .07); for (const s of [-1, 1]) L('hips', s * .1, .955, .082, .118, .115, .105, .07);
  L('torso', 0, 1.19, -.095, .292, .2, .25, .1); L('torso', .012, 1.09, -.178, .24, .132, .2, .08); for (const s of [-1, 1]) L('torso', s * .205, 1.13, .02, .09, .09, .135, .09);
  // barrel ribcage, broad back, heavy pectorals that melt into the chest instead of standing off it
  L('chest', 0, 1.4, .0, .276, .24, .204, .1); L('chest', 0, 1.56, .025, .26, .135, .16, .09);
  for (const s of [-1, 1]) {
    L('chest', s * .115, 1.465, -.105, .135, .085, .07, .1, { rot: [.1, 0, s * .18] }); L('chest', s * .185, 1.42, .08, .105, .185, .1, .09); L('chest', s * .12, 1.56, .115, .1, .1, .055, .07, { rot: [0, s * .3, s * .2] });
    Q('chest', [s * .215, 1.665, .02], [s * .062, 1.80, .03], .076, .07, .08); Q('chest', [s * .025, 1.69, -.085], [s * .23, 1.688, -.02], .018, .024, .05);     // trapezius, clavicle
    Q('chest', [s * .018, 1.69, -.075], [s * .072, 1.83, -.01], .02, .018, .04);
  }
  Q('chest', [-.22, 1.635, .012], [.22, 1.635, .012], .088, .088, .08); Q('chest', [0, 1.68, .018], [0, 1.815, -.018], .114, .102, .06); S.cap('head', [0, -.045, .025], [0, .05, .03], .1, .083, .05, { nk: 1 }); L('chest', 0, 1.8, .055, .07, .026, .032, .035);
  // head: small cranium over a wide jaw, padded cheeks, a fat roll under the chin, a nose broken more than once
  const h = (v) => v.map(q => q * H), nb = .0045, E = (c, q, k, o) => S.ell('head', h(c), h(q), k * H, o), K = (a, b, r0, r1, k, o) => S.cap('head', h(a), h(b), r0 * H, r1 * H, k * H, o), J = (a, b, r0, r1, k, o) => S.cap('jaw', h(a), h(b), r0 * H, r1 * H, k * H, o);
  E([0, .162, .016], [.074, .075, .094], .03); E([0, .156, -.034], [.06, .045, .046], .04); E([0, .098, -.022], [.06, .07, .06], .04); E([0, .066, -.056], [.042, .032, .042], .03);
  for (const s of [-1, 1]) {
    K([s * .007, .1340, -.0885], [s * .033, .1395, -.0885], .0118, .0125, .014); K([s * .033, .1395, -.0885], [s * .060, .130, -.062], .0125, .0095, .016);
    K([s * .030, .0920, -.0785], [s * .054, .096, -.060], .0125, .0135, .024); K([s * .054, .096, -.060], [s * .073, .105, -.012], .0105, .007, .02);
    E([s * .046, .068, -.058], [.022, .024, .024], .03); E([s * .0795, .104, .018], [.0085, .029, .017], .006, { rot: [.18, s * .42, s * .10] }); E([s * .076, .080, .008], [.0065, .010, .008], .006); E([s * .0855, .108, .011], [.0038, .0145, .0075], .004, { late: 2, rot: [.18, s * .42, s * .10] });
    E([s * .0315, .1165, -.098], [.0210, .0140, .0265], .010, { cut: 1 }); E([s * .084, .150, -.042], [.010, .026, .028], .034, { cut: 1 });
  }
  K([0, .128, -.0865], [nb, .101, -.1015], .0078, .0092, .014); K([nb, .101, -.1015], [nb * .2, .0805, -.1115], .0092, .0112, .012); E([nb * .2, .0775, -.1100], [.0122, .0098, .0100], .008);
  for (const s of [-1, 1]) { E([s * .0148, .0755, -.0985], [.0085, .0080, .0105], .006); E([s * .0076, .0688, -.1045], [.0038, .0040, .0056], .003, { late: 2 }); K([s * .0195, .074, -.0975], [s * .035, .045, -.0840], .0014, .0020, .010, { late: 2 }); }
  for (const s of [-1, 1]) { J([s * .059, .070, .004], [s * .058, .026, -.006], .012, .015, .022); J([s * .058, .026, -.006], [s * .028, .004, -.066], .0155, .0145, .022); S.ell('jaw', h([s * .046, .016, -.036]), h([.022, .022, .034]), .03 * H); }
  J([-.018, .003, -.0750], [.018, .003, -.0750], .0150, .0150, .018); S.ell('jaw', h([0, .008, -.036]), h([.042, .018, .044]), .03 * H); S.ell('jaw', h([0, -.020, -.030]), h([.050, .022, .044]), .022 * H); E([0, .0385, -.088], [.0275, .0125, .036], .007, { cut: 1 });
  for (const s of [-1, 1]) {
    const ex = s * .0315; E([ex, .1195, -.0770], [.0162, .0150, .0148], .006, { late: 1 }); E([ex, .1155, -.0935], [.0116, s > 0 ? .0030 : .0042, .0125], .0022, { late: 2, rot: [0, 0, s * .24] }); K([s * .019, .1240, -.0885], [s * .046, .1230, -.0785], .0011, .0011, .004, { late: 2 }); K([s * .020, .1040, -.0890], [s * .044, .1050, -.0800], .0014, .0014, .005, { late: 2 });
    K([0, .0535, -.0965], [s * .013, .0540, -.0930], .0036, .0034, .006, { late: 1 }); K([s * .013, .0540, -.0930], [s * .0270, .0430, -.0790], .0034, .0020, .006, { late: 1 }); J([0, .0215, -.0905], [s * .013, .0230, -.0875], .0050, .0046, .006, { late: 1 }); J([s * .013, .0230, -.0875], [s * .0265, .0325, -.0760], .0042, .0020, .006, { late: 1 });
  }
  // limbs: slabs of muscle under fat; the right arm is a little heavier
  for (const [q, s] of [['L', -1], ['R', 1]]) {
    const m = s > 0 ? 1.07 : 1, U = 'ua' + q, F = 'fa' + q, W = 'hd' + q, G = 'fg' + q, hs = BRUTE_HAND, X = -s, u = D.ua, f = D.fa;
    S.ell(U, [s * .002, -.055, .002], [.088 * m, .128, .094 * m], .06); S.cap(U, [0, -.01, 0], [0, -u, 0], .076 * m, .059 * m, .05); S.ell(U, [0, -u * .5, -.026], [.064 * m, u * .27, .061 * m], .05); S.ell(U, [s * .004, -u * .46, .03], [.067 * m, u * .32, .059 * m], .05); S.ell(U, [0, -u, .022], [.036, .036, .032], .03);
    S.cap(F, [0, 0, 0], [0, -f, 0], .059 * m, .040 * m, .04); S.ell(F, [s * .010, -f * .27, -.006], [.069 * m, f * .31, .067 * m], .04); S.ell(F, [-s * .012, -f * .3, .012], [.052 * m, f * .32, .056 * m], .04); S.ell(F, [0, -f + .005, 0], [.029, .028, .038], .024);
    S.ell(W, [X * .002, -.050 * hs, 0], [.0185 * hs, .047 * hs, .042 * hs], .02); S.ell(W, [X * .013 * hs, -.036 * hs, -.026 * hs], [.017 * hs, .028 * hs, .020 * hs], .016); S.ell(W, [X * .010 * hs, -.050 * hs, .026 * hs], [.014 * hs, .032 * hs, .014 * hs], .014);
    const cl = s > 0 ? .5 : .38; for (let i = 0; i < 4; i++) { const z = (i - 1.5) * .0205 * hs, l0 = [.029, .034, .032, .026][i] * hs, rr = .0104 * hs; let p = [0, 0, z], an = cl * .5; for (let j = 0; j < 3; j++) { const l = l0 * [1.05, .8, .62][j], n = [p[0] + X * Math.sin(an) * l, p[1] - Math.cos(an) * l, p[2] + (i - 1.5) * .0020 * hs]; S.cap(G, p, n, rr * (1 - j * .08), rr * (.93 - j * .09), .007); p = n; an += cl * (1 + ((i * 7 + j * 3) % 5) * .08); } S.ell(G, [p[0] + X * Math.sin(an) * .004, p[1] - Math.cos(an) * .004, p[2]], [rr * .74, rr * .9, rr * .8], .005); }
    { const p0 = [X * .012 * hs, -.022 * hs, -.036 * hs], p1 = [X * .024 * hs, -.05 * hs, -.060 * hs], p2 = [X * .031 * hs, -.079 * hs, -.062 * hs]; S.cap(W, p0, p1, .0155 * hs, .0118 * hs, .014); S.cap(W, p1, p2, .0118 * hs, .0088 * hs, .006); }
    const T = 'th' + q, N = 'sh' + q, O = 'ft' + q, t = D.th, n = D.shin; S.cap(T, [0, .02, 0], [0, -t, 0], .122, .078, .07); S.ell(T, [s * .014, -t * .4, -.026], [.1, t * .44, .088], .07); S.ell(T, [0, -t * .4, .036], [.086, t * .42, .078], .07); S.ell(T, [-s * .034, -t * .22, .004], [.078, t * .3, .09], .06); S.ell(T, [0, -t, -.03], [.052, .056, .036], .035);
    S.cap(N, [0, 0, 0], [0, -n, 0], .068, .045, .05); S.ell(N, [s * .004, -n * .3, .034], [.07, n * .28, .058], .05); for (const e of [-1, 1]) S.ell(N, [e * .036, -n, .004], [.018, .024, .021], .018);
    S.ell(O, [0, -.03, .03], [.04, .036, .045], .03); S.cap(O, [0, -.02, 0], [s * .004, -.046, -.16], .046, .034, .04);
  }
  // wounds, each big enough to read across a street; torn cloth follows the ones marked 1
  S.wounds = []; S.tears = []; for (const [b, c, q, tear] of [['uaR', [.072, -D.ua * .36, -.03], [.045, .068, .05], 1], ['torso', A('torso', -.225, 1.235, -.135), [.05, .062, .05], 1], ['faL', [-.052, -D.fa * .42, -.022], [.03, .062, .036], 0], ['chest', A('chest', .13, 1.5, .205), [.06, .038, .035], 1], ['thL', [-.07, -D.th * .55, -.07], [.04, .05, .04], 0]]) { S.ell(b, c, q.map(v => v * .72), .012, { cut: 1 }); for (let i = 0; i < 5; i++) { const a = i * 1.257 + r(), g = .45 + r() * .5, z = .26 + r() * .3; S.ell(b, c.map((v, j) => v + q[j] * g * [Math.cos(a) * .8, Math.sin(a), Math.cos(a) * -.6][j]), q.map(v => v * z), .008, { cut: 1 }); } const w = S.w(b, c), R = Math.max(...q); S.wounds.push([w, R * 1.55]); if (tear) S.tears.push([w, R]); }
  S.wounds.push([S.w('jaw', h([.004, .030, -.070])), .019 * H]); S.wounds.push([S.w('head', h([-.050, .205, -.045])), .030 * H]);
  rotBrute(S, D, A, h);
  return S;
}
const BRUTE_HAND = 1.38, BRUTE_BELT = (z) => 1.032 + z * .25;
function buildBrute(variant, lod) {
  const rig = new Rig('brute'); rig.bindPose(); const D = rig.D, H = D.head, S = sculptBrute(rig, variant * 7 + 5), M_ = fWeights(new BodyMesh(S)), P = (b, v) => S.w(b, v), fine = lod < 2, h = [.0213, .044, .069][lod], hd = P('head', [0, .1, 0]), nk = P('head', [0, -.02, 0]).y, top = P('head', [0, .27 * H, 0]).y, W = P('hdR', [0, 0, 0]).x + .24, bz = .45;
  const wound = (x, y, z) => { let m = 0; for (const [c, R] of S.wounds) m = Math.max(m, 1 - sstep(R * .55, R * 1.25, Math.sqrt((x - c.x) ** 2 + (y - c.y) ** 2 + (z - c.z) ** 2))); return m; }, N3 = (x, y, z, f, a) => lump(x * f + a, y * f, z * f) - .5;
  M_.eyes = [-1, 1].map(s => P('head', [s * .0315 * H, .1185 * H, -.094 * H])); M_.er = (.0190 * H) ** 2;
  // skin: coarse over the body, dense for head and hands
  const headBox = [-.165 * H, nk - .045, hd.z - .2 * H, .165 * H, top + .02, hd.z + .17 * H], inHead = (x, y, z, o = 0) => y > nk && Math.abs(x) < .158 * H - o && z > headBox[2] && z < headBox[5] - .01 - o, hc = ['L', 'R'].map(q => { const a = P('hd' + q, [0, .012, 0]), b = P('hd' + q, [0, -.1 * BRUTE_HAND, 0]); return { a, b, d: b.clone().sub(a).normalize(), q }; }), inHand = (x, y, z, ov = 0) => hc.some(c => (x - c.a.x) * c.d.x + (y - c.a.y) * c.d.y + (z - c.a.z) * c.d.z > ov && Math.abs(z - c.a.z) < .2 && Math.hypot(x - c.b.x, y - c.b.y) < .21);
  const ank = P('ftL', [0, 0, 0]).y; M_.add(surfaceNets(S, [-W, ank, -bz, W, top + .03, bz], h, {}), (x, y, z) => y < ank + .03 || lod === 1 && y > ank + .1 && y < .9 && wound(x, y, z) < .01 || inHead(x, y, z, .036) || fine && inHand(x, y, z) ? null : [REG.skin, 1, wound(x, y, z)]);
  M_.add(surfaceNets(S, headBox, [.0058, .0155, .026][lod], lod === 2 ? { prims: S.p.filter(q => !q.late), cuts: [] } : {}), (x, y, z) => inHead(x, Math.max(y, y > nk - .034 ? nk + 1e-4 : y), z) ? [REG.skin, 1, wound(x, y, z)] : null, ['head', 'jaw', 'chest']); if (fine) { for (const c of hc) { const m = c.a.clone().lerp(c.b, .8), R = .18; M_.add(surfaceNets(S, [m.x - R, m.y - R, m.z - .13, m.x + R, m.y + R, m.z + .13], [.0096, .021][lod], {}), (x, y, z) => inHand(x, y, z, -.024) ? [REG.skin, 1, .3 * sstep(-.02, .1, (x - c.a.x) * c.d.x + (y - c.a.y) * c.d.y)] : null, ['fa' + c.q, 'hd' + c.q, 'fg' + c.q]); } }
  if (lod) rotEyes(M_, H, lod === 2 ? .0190 : .0150, lod === 2 ? -.1060 : -.0880);
  M_.add(surfaceNets(S, [-.13, .80, -.42, .19, 1.27, -.24], [.0098, .019, .034][lod], { prims: S.gut, cuts: [] }), (x, y, z) => [REG.skin, 1, .74 + .2 * sstep(1.10, 1.22, y) + .22 * (lump(x * 40, y * 40, z * 40) - .5)], ['torso', 'hips']);
  // work shirt: hangs off chest and gut, rides up in front, open at the throat, right sleeve torn short
  const add = (T, f) => { f(); T.push(S.p.pop()); }, pr = S.p.filter(q => ['hips', 'torso', 'chest', 'uaL', 'uaR'].includes(q.b) || q.nk); add(pr, () => S.ell('torso', [0, .19, -.06], [.268, .27, .21], .08, { now: 1 })); add(pr, () => S.ell('torso', [0, .03, .03], [.246, .16, .18], .08, { now: 1 }));
  const ny = 1.752, nr = (x, z) => Math.hypot(x, z - .01), sh = ['L', 'R'].map((q, i) => ({ a: P('ua' + q, [0, 0, 0]), d: P('ua' + q, [0, -1, 0]).sub(P('ua' + q, [0, 0, 0])), sl: [.80, .56][i] }));
  const hemY = (x, z) => 1.035 + .035 * sstep(-.05, -.26, z) - .03 * sstep(.0, .18, z) + .05 * sstep(.14, .25, -x) * sstep(.1, -.05, z), rid = (v) => Math.pow(.5 + .5 * Math.sin(v), 2);
  const fold = lod === 2 ? null : (x, y, z) => { const ax = Math.abs(x), n = N3(x, y, z, 4, 11), a = Math.atan2(x, -z), flank = sstep(.1, .22, ax), low = sstep(1.3, 1.06, y); return -((1 - .85 * sstep(.17, .12, nr(x, z)) * sstep(1.64, 1.71, y)) * (N3(x, y, z, 13, 5) * .008 + n * .014 + rid(y * 44 + ax * 26 + n * 8) * .0095 * flank * sstep(1.12, 1.22, y) * sstep(1.52, 1.36, y) + rid(a * 9 + n * 7 + y * 7) * .010 * low + rid((y - 1.5) * 38 - ax * 44 + n * 6) * .008 * sstep(1.4, 1.5, y) * sstep(1.66, 1.58, y) * sstep(.07, .17, ax))) + .013 * sstep(1.66, 1.73, y) * sstep(.25, .19, nr(x, z)); };
  M_.add(surfaceNets(S, [-W, .96, -bz, W, 1.86, bz], h * [.95, 1.05, 1.05][lod], { prims: pr, cuts: [], grow: .0115, kk: 1.25, disp: fold }), (x, y, z) => {
    let e = Math.min((y - hemY(x, z)) / .11, 9); const vee = z < 0 ? .075 * Math.max(0, 1 - Math.abs(x - .006) / .052) : 0; e = Math.min(e, (ny + (z < 0 ? z * .40 : z * .10) - vee - y) / .035 ); { const c = (Math.hypot(x, z * (z < 0 ? .8 : 1.15) - .01) - .172) / .035; if (y > 1.6) e = Math.max(e, Math.min(c, (y - hemY(x, z)) / .11)); }
    for (const q of sh) { const s = (x - q.a.x) * q.d.x + (y - q.a.y) * q.d.y + (z - q.a.z) * q.d.z; if (s > .03 && Math.abs(x) > Math.abs(q.a.x)) e = Math.min(e, (q.sl * D.ua - s) / .08); }
    for (const [c, R] of S.tears) e = Math.min(e, (Math.hypot(x - c.x, (y - c.y) * .85, z - c.z) - R * (1 + N3(x, y, z, 22, 9) * .9)) / .045); return e < -1.2 ? null : [REG.shirt, clamp(e, -1.2, 1), wound(x, y, z) * .7]; });
  // trousers: belted under the gut, loose to the boot
  const pp = S.p.filter(q => ['hips', 'thL', 'thR', 'shL', 'shR'].includes(q.b)), cuff = ank + .045; for (const q of ['L', 'R']) add(pp, () => S.cap('sh' + q, [0, -D.shin * .3, .008], [0, -D.shin + .02, .004], .068, .073, .05, { now: 1 }));
  const fold2 = fine ? (x, y, z) => { const n = N3(x, y, z, 7, 3), kn = Math.exp(-(((y - .52) / .07) ** 2)), an = sstep(cuff + .2, cuff + .03, y); return -(N3(x, y, z, 15, 3) * .009 + n * .012 + rid(y * 52 + z * 20 + n * 7) * (.0025 + .007 * kn + .011 * an) + (Math.abs(y - BRUTE_BELT(z)) < .021 ? .007 : 0) + rid(Math.abs(x) * 40 - y * 60 + n * 5) * .007 * sstep(.8, .88, y) * sstep(.98, .92, y) * sstep(.02, -.06, z)); } : null;
  M_.add(surfaceNets(S, [-.46, cuff - .06, -bz, .46, 1.14, bz], h * [.95, 1.05, 1.05][lod], { prims: pp, cuts: [], grow: .013, kk: 1.2, disp: fold2 }), (x, y, z) => { const t = (BRUTE_BELT(z) + .027 - y) / .03, e = Math.min(t * 12, (y - cuff) / .05); return e < -1.2 ? null : [REG.pants, clamp(e, -1.2, 1), wound(x, y, z) * .9]; }, ['hips', 'thL', 'thR', 'shL', 'shR', 'torso']);
  // work boots: upper, toe cap and a flat lugged sole, square to the foot bone
  for (const [q, s] of [['L', -1], ['R', 1]]) {
    const B = new Sculpt(rig), O = 'ft' + q, inv = rig[O].matrixWorld.clone().invert(), v = new V3(), C = P(O, [0, -.035, -.08]);
    B.cap(O, [0, .1, .010], [0, 0, .012], .064, .058, .03); B.ell(O, [0, -.026, .026], [.048, .046, .055], .03); B.cap(O, [0, .0, -.02], [s * .004, -.030, -.145], .052, .040, .04); B.ell(O, [s * .006, -.034, -.172], [.057, .036, .060], .03);
    if (lod < 1) for (let i = 0; i < 5; i++) { const t = i / 4, y = .062 - .078 * t, z = -.057 - .062 * t; B.cap(O, [-.026, y - .010, z + .006], [.026, y - .006 + (i & 1) * .004, z + .004], .0055, .0055, .006); }
    B.p.push({ b: O, k: .006, cx: C.x, cy: C.y, cz: C.z, R: .19, f: (x, y, z) => { v.set(x, y, z).applyMatrix4(inv); const ax = s * .008, dz = -.212, t = clamp(((v.x) * ax + (v.z - .034) * dz) / (ax * ax + dz * dz)), d = Math.hypot(v.x - ax * t, v.z - .034 - dz * t) - lerp(.051, .066, t), lo = -.071 + .010 * sstep(.02, .0, v.z) * sstep(-.055, -.035, v.z); return Math.max(d, v.y + .047, lo - v.y); } });
    M_.add(surfaceNets(B, [C.x - .125, -.05, C.z - .2, C.x + .125, ank + .15, C.z + .2], [.0098, .022, .04][lod], { cuts: [] }), (x, y, z) => { v.set(x, y, z).applyMatrix4(inv); return v.y > .115 ? null : [REG.shoe, clamp((v.y + .058) / .012 * .5), 0]; }, [O, 'sh' + q]);
  }
  // teeth and eyes
  if (fine) { for (let i = -4; i <= 4; i++) for (const u of [0, 1]) { if ([-2, 3].includes(i) && u || i === 1 && !u) continue; const a = i * .165, l = .0115 + ((i * 3 + u) & 3) * .0014, m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(u ? 0 : PI, -a, ((i * 7 + u) % 3 - 1) * .1)).setPosition(Math.sin(a) * .031 * H, (u ? .0470 : .0290) * H, (-.055 - Math.cos(a) * .034 + (u ? 0 : .003)) * H); M_.rigid(new THREE.CylinderGeometry(.0044 * H, .0034 * H, l * H, 5, 1).scale(1, 1, .7), u ? 'head' : 'jaw', REG.bone, m); }
    for (const s of [-1, 1]) M_.rigid(new THREE.SphereGeometry(.0128 * H, 28, 20), 'head', REG.eye, new THREE.Matrix4().makeTranslation(s * .0315 * H, .1190 * H, -.0770 * H)); }
  return M_.done();
}
/* ---- shambler and runner: starved bodies under cloth that hangs. Same field engine as above; every garment is its own volume ---- */
/** Lofted section along a bone: rows of [y, cx, cz, rx, front, back], superellipse power n. Flat planes, not tubes. */
function dLoft(S, b, R, n = 2.5, k = .03, o = {}) {
  const m = S.rig[b].matrixWorld.clone().invert().elements, y0 = R[0][0], y1 = R[R.length - 1][0], C = S.w(b, [0, (y0 + y1) / 2, 0]), q = 1 / n, rm = Math.max(...R.map(r => Math.max(r[3], r[4], r[5]) + Math.hypot(r[1], r[2])));
  S.p.push({ b, k, cx: C.x, cy: C.y, cz: C.z, R: Math.hypot((y1 - y0) / 2, rm), f: (x, y, z) => {
    const X = m[0] * x + m[4] * y + m[8] * z + m[12], Y = m[1] * x + m[5] * y + m[9] * z + m[13], Z = m[2] * x + m[6] * y + m[10] * z + m[14], v = Y < y0 ? y0 : Y > y1 ? y1 : Y; let i = 0; while (i < R.length - 2 && v > R[i + 1][0]) i++;
    const a = R[i], c = R[i + 1], t0 = (v - a[0]) / (c[0] - a[0]), t = t0 * .45 + t0 * t0 * (3 - 2 * t0) * .55, L = (j) => a[j] + (c[j] - a[j]) * t, rx = L(3), dz = Z - L(2), rz = dz < 0 ? L(4) : L(5), ax = Math.abs(X - L(1)) / rx + 1e-5, az = Math.abs(dz) / rz + 1e-5, u = Math.pow(ax, n), w = Math.pow(az, n), h = Math.pow(u + w, q), g = h / (u + w), gx = g * u / ax / rx, gz = g * w / az / rz, d = (h - 1) / Math.sqrt(gx * gx + gz * gz), dy = Y < y0 ? y0 - Y : Y > y1 ? Y - y1 : -1;
    return dy < 0 ? d : d > 0 ? Math.hypot(d, dy) : dy; }, ...o });
}
/** Surface nets with primitives culled by true distance, and an occlusion field that includes the folds so creases darken. */
function dNets(S, box, h, o = {}) {
  const Q = Object.create(S), cull = (L, x, y, z, r) => { const m = []; for (const p of L) { const e = r + p.k, dx = p.cx - x, dy = p.cy - y, dz = p.cz - z, R = p.R + e; if (dx * dx + dy * dy + dz * dz < R * R && p.f(x, y, z) < e * 1.35 + .004) m.push(p); } return m; }; Q.near = cull;
  const m = surfaceNets(Q, box, h, o), P0 = o.prims || S.p, C0 = o.cuts || S.cuts, G = new Map(), g = .04, kk = o.kk || 1, gr = o.grow || 0, dp = o.disp;
  m.field = (x, y, z) => { const i = Math.round(x / g), j = Math.round(y / g), k = Math.round(z / g), id = (i + 200) * 1e6 + (j + 200) * 1e3 + k + 200; let l = G.get(id); if (!l) G.set(id, l = [cull(P0, i * g, j * g, k * g, .10), cull(C0, i * g, j * g, k * g, .09)]); return S.eval(l[0], l[1], x, y, z, gr, kk) + (dp ? dp(x, y, z) : 0); }; return m;
}
/** Cut a surface along e(x,y,z) = 0 so an opening is a clean cloth edge; `rim` turns that edge inward to give the cloth thickness. */
function dCut(m, e, rim) {
  const n = m.pos.length / 3, V = new Float32Array(n), pos = [], N = [], ix = [], map = new Int32Array(n).fill(-1), cut = new Map(), ed = []; for (let i = 0; i < n; i++) V[i] = e(m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]);
  const keep = (i) => { if (map[i] < 0) { map[i] = pos.length / 3; for (let j = 0; j < 3; j++) { pos.push(m.pos[i * 3 + j]); N.push(m.N[i * 3 + j]); } } return map[i]; }, mid = (a, b) => { const k = a < b ? a * n + b : b * n + a; let r = cut.get(k); if (r === undefined) { const t = V[a] / (V[a] - V[b]); r = pos.length / 3; for (let j = 0; j < 3; j++) { pos.push(lerp(m.pos[a * 3 + j], m.pos[b * 3 + j], t)); N.push(lerp(m.N[a * 3 + j], m.N[b * 3 + j], t)); } cut.set(k, r); } return r; };
  for (let i = 0; i < m.ix.length; i += 3) { const T = [m.ix[i], m.ix[i + 1], m.ix[i + 2]], c = (V[T[0]] >= 0) + (V[T[1]] >= 0) + (V[T[2]] >= 0); if (!c) continue; if (c === 3) { ix.push(keep(T[0]), keep(T[1]), keep(T[2])); continue; } const s = T.findIndex(v => (V[v] >= 0) === (c === 1)), a = T[s], b = T[(s + 1) % 3], d = T[(s + 2) % 3], p = mid(a, b), q = mid(a, d); if (c === 1) { ix.push(keep(a), p, q); ed.push(p, q); } else { const B = keep(b), D = keep(d); ix.push(p, B, D, p, D, q); ed.push(q, p); } }
  const c0 = pos.length / 3; if (rim) { const lip = new Map(), at = (i) => { let r = lip.get(i); if (r === undefined) { r = pos.length / 3; const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], s = .004, g = [e(x - s, y, z) - e(x + s, y, z), e(x, y - s, z) - e(x, y + s, z), e(x, y, z - s) - e(x, y, z + s)], l = Math.hypot(...g) || 1; for (let v = 0; v < 2; v++) for (let j = 0; j < 3; j++) { pos.push(pos[i * 3 + j] - N[i * 3 + j] * rim * v); N.push(g[j] / l * .8 + N[i * 3 + j] * (v ? -.6 : .6)); } lip.set(i, r); } return r; }; for (let i = 0; i < ed.length; i += 2) { const a = at(ed[i]), b = at(ed[i + 1]); ix.push(a, a + 1, b, b, a + 1, b + 1); } }
  return { pos, N, ix, field: m.field };
}
/** Fold strokes laid on a developed surface (u around, v along), each a sharp crest with one steep and one long side. Rows: [u0, v0, u1, v1, bow, width, height, taper0, taper1]. */
function dFolds(L, per) {
  const F = L.map(([u0, v0, u1, v1, bow, w, h, a = .25, b = .25]) => { const du = u1 - u0, dv = v1 - v0, l2 = du * du + dv * dv, l = Math.sqrt(l2), m = Math.abs(bow) + w * 2.1; return { u0, v0, du, dv, l2, l, bow, w, h, a, b, lo: Math.min(v0, v1) - m, hi: Math.max(v0, v1) + m }; });
  return (u, v) => { let d = 0, s2 = 0, g = 0; for (const f of F) { if (v < f.lo || v > f.hi) continue; let U = u - f.u0; if (per) U -= per * Math.round((U - f.du / 2) / per); const V = v - f.v0, s = (U * f.du + V * f.dv) / f.l2; if (s <= 0 || s >= 1) continue; const c = (U * f.dv - V * f.du) / f.l - f.bow * 4 * s * (1 - s), W = f.w * (.75 + .5 * s), x = c < 0 ? -c / (W * .85) : c / (W * 1.75); if (x > 1.9) continue; const T = Math.min(1, s / f.a, (1 - s) / f.b), t = T * T * (3 - 2 * T) * f.h; if (x < 1) { const e = Math.sqrt(x * x + .035) - .187, q = Math.max(0, 1 - e / .83), r = t * q * Math.sqrt(q); if (r > d) { s2 = d; d = r; } else if (r > s2) s2 = r; } if (c < 0) { const y = (x - 1.15) / .75; if (y > -1 && y < 1) g = Math.max(g, t * .26 * (1 - y * y) * (1 - y * y)); } } return d + s2 * .3 - g * (1 - clamp(d / .006)); };
}
/** Starved anatomy under the shared head: keeps the skull, face, hands and feet from sculptBody and replaces everything between. */
function sculptDead(rig, type, sd) {
  rotJaw(rig, type, sd); const S = sculptBody(rig, type, sd), D = rig.D, T = D.torso, cy = rig.cy, H = D.head, ru = type === 'runner', m = ru ? .88 : 1, r = mulberry(sd * 131 + 7), hw = S.wounds[S.wounds.length - 1];
  S.p = S.p.filter(q => ['head', 'jaw', 'hdL', 'hdR', 'fgL', 'fgR', 'ftL', 'ftR'].includes(q.b)); S.cuts = S.cuts.filter(q => q.b === 'head'); const C = (v) => v - cy, c = 'chest', sc = (R, w = 1) => R.map(q => [q[0], q[1], q[2], q[3] * m * w, q[4] * m, q[5] * m]);
  // pelvis with hip bones standing proud, hollow belly, narrow flat-fronted ribcage, stooped upper back
  dLoft(S, 'hips', sc([[-.115, 0, .012, .108, .058, .082], [-.03, 0, .010, .146, .074, .094], [.05, 0, .008, .136, .074, .078], [.115, 0, .008, .112, .064, .066]]), 2.5, .035);
  dLoft(S, 'torso', sc([[-.03, 0, .008, .118, .066, .068], [.07, 0, .014, .104, .054, .064], [.17, 0, .012, .122, .070, .074]]), 2.4, .045);
  dLoft(S, c, sc([[C(.13), 0, .012, .122, .072, .076], [C(.24), 0, .012, .146, .094, .094], [C(.34), 0, .016, .150, .092, .102], [C(.42), 0, .022, .134, .074, .092], [C(.475), 0, .022, .080, .046, .062]]), 2.5, .035);
  for (const s of [-1, 1]) {
    S.cap('hips', [s * .088 * m, .062, -.066 * m], [s * .138 * m, .072, .012], .011, .015, .022); S.ell('hips', [s * .060 * m, -.075, .066 * m], [.060 * m, .062, .052 * m], .04);
    const sx = D.sh, ty = T - .055 + (s < 0 ? -.020 : .002); S.cap(c, [s * .016, C(T - .050), -.058 * m], [s * sx * .55, C(T - .034), -.052 * m], .0095, .0085, .014); S.cap(c, [s * sx * .55, C(T - .034), -.052 * m], [s * sx * .98, C(ty + .030), -.004], .0085, .0115, .014);   // clavicle, S-curved
    S.ell(c, [s * sx * 1.0, C(ty + .022), .010], [.020, .013, .021], .016); S.ell(c, [s * .084 * m, C(T * .72), .098 * m], [.044 * m, .072, .015], .022, { rot: [.10, s * .32, s * .22] }); S.cap(c, [s * .040, C(T * .83), .108 * m], [s * sx * .86, C(ty + .018), .046], .008, .010, .018);   // acromion, scapula and its spine
    S.cap(c, [s * sx * .80, C(ty + .008), .020], [s * .030, C(T + .052), .020], .026 * m, .032, .05); S.cap(c, [s * sx * .35, C(ty - .03), .012], [s * sx * .98, C(ty - .012), .012], .046 * m, .034 * m, .035);
    S.cap(c, [s * .011, C(T - .045), -.050], [s * .046, C(T + D.neck + .02), -.003], .0095, .0110, .014);
  }
  S.cap(c, [0, C(T - .05), .020], [0, C(T + D.neck * .6), .006], .050, .045, .045); S.cap('head', [0, -.03, .006], [0, .04, .006], .044, .048 * H, .04, { nk: 1 }); S.cap(c, [0, C(T - .02), -.046], [0, C(T + D.neck), -.040], .010, .012, .014);
  // limbs: long flat planes, joints wider than the shafts
  for (const [q, s] of [['L', -1], ['R', 1]]) {
    const U = 'ua' + q, F = 'fa' + q, u = -D.ua, f = -D.fa, Q = 'th' + q, N = 'sh' + q, h = -D.th, n = -D.shin, a = m, l = ru ? .92 : 1; const Z = (R, w) => R.map(p => [p[0], p[1], p[2], p[3] * w, p[4] * w, p[5] * w]).reverse();
    dLoft(S, U, Z([[.008, 0, .002, .030, .030, .030], [-.055, s * .003, 0, .035, .039, .038], [u * .5, 0, -.002, .0265, .033, .031], [u * .82, 0, 0, .0235, .025, .026], [u, 0, .002, .0320, .024, .024]], a), 2.4, .022); S.ell(U, [0, u + .004, .025 * a], [.0125, .020, .0125], .008);
    dLoft(S, F, Z([[.004, 0, 0, .031, .024, .022], [f * .20, s * .003, -.001, .0330, .030, .029], [f * .58, 0, 0, .0215, .0235, .0235], [f * .88, 0, 0, .0150, .0205, .0215], [f, 0, 0, .0148, .0225, .0225]], a), 2.6, .020); S.ell(F, [s * .008, f + .012, .019], [.0085, .011, .0085], .007); S.cap(F, [s * .004, -.03, .022 * a], [s * .004, f * .8, .017 * a], .0075, .006, .010);
    dLoft(S, Q, Z([[.02, 0, .006, .064, .064, .070], [h * .35, 0, .002, .053, .056, .056], [h * .8, 0, 0, .0370, .039, .041], [h, 0, 0, .0420, .034, .038]], l), 2.5, .03); S.ell(Q, [0, h - .002, -.034 * l], [.021, .026, .012], .010); for (const e of [-1, 1]) S.ell(Q, [e * .030 * l, h + .006, .004], [.014, .024, .024], .014);
    dLoft(S, N, Z([[.004, 0, 0, .0390, .033, .035], [n * .28, 0, .006, .0330, .028, .044], [n * .62, 0, .003, .0235, .024, .029], [n * .9, 0, .003, .0185, .0215, .0245], [n, 0, .002, .0235, .025, .027]], l), 2.4, .022); S.cap(N, [0, -.055, -.029 * l], [0, n * .86, -.019], .0085, .0075, .010); for (const e of [-1, 1]) S.ell(N, [e * .024, n + (e * s > 0 ? -.004 : .006), .004], [.0105, .014, .013], .009);
    S.cap(N, [0, n * .74, .027], [0, n + .01, .032], .0075, .0085, .010);
  }
  { const E = (p, q, k, o) => S.ell('head', p.map(v => v * H), q.map(v => v * H), k * H, o), K = (a, b, r0, r1, k, o) => S.cap('head', a.map(v => v * H), b.map(v => v * H), r0 * H, r1 * H, k * H, o);   // ear: rolled helix, tragus, lobe
    for (const s of [-1, 1]) { const P = [[.0735, .106, .001], [.0775, .122, .004], [.0810, .136, .016], [.0835, .133, .030], [.0830, .116, .037], [.0800, .098, .029], [.0770, .086, .016]]; for (let i = 0; i < 6; i++) K([s * P[i][0], P[i][1], P[i][2]], [s * P[i + 1][0], P[i + 1][1], P[i + 1][2]], .0030, .0030, .003, { late: 1 }); K([s * .0815, .124, .022], [s * .0800, .103, .022], .0024, .0026, .003, { late: 1 }); E([s * .0765, .106, .004], [.0034, .0060, .0040], .003, { late: 1 }); E([s * .0775, .110, .011], [.0050, .0075, .0050], .003, { late: 2 }); } }
  // wounds: cut deep enough to read; clothes open over the ones that carry a tear radius
  S.wounds = []; S.tears = []; const W = (b, p, R, tear) => { S.ell(b, p, [R * .8, R * 1.05, R * .8], .010, { cut: 1 }); for (let i = 0; i < 4; i++) { const a = i * 1.6 + r(), g = R * (.6 + r() * .4); S.ell(b, [p[0] + Math.cos(a) * g * .6, p[1] + Math.sin(a) * g, p[2] + Math.cos(a) * g * .5], [R * .42, R * .5, R * .42], .007, { cut: 1 }); } const w = S.w(b, p); S.wounds.push([w, R * (tear && b !== 'faR' ? 2.5 : 1.7)]); if (tear) S.tears.push([w, tear]); };
  if (ru) { W(c, [-.066, C(.285), -.092], .040, .082); W('uaR', [.028, -D.ua * .52, -.012], .024, 0); W('shL', [-.024, -D.shin * .60, -.012], .020, 0); }
  else if (sd % 2) { W('faR', [.020, -D.fa * .42, -.014], .023, .05); W(c, [.080, C(.33), -.084], .036, .074); } else { W('faL', [-.020, -D.fa * .36, -.014], .024, 0); W('torso', [.094, .14, -.044], .042, .098); }
  S.wounds.push(hw); return rotDead(S, D, ru, sd, C);
}
/** Garments and mesh. Region ids carry a fraction (.20 T-shirt, .30 button shirt) that switches the material to its cloth branch; aR.y is then distance to the nearest cloth edge / 5 cm. */
function buildDead(type, variant, lod) {
  const rig = new Rig(type); rig.bindPose(); const D = rig.D, T = D.torso, H = D.head, ru = type === 'runner', bs = !ru && variant === 1, bare = bs, sd = variant * 7 + type.length, S = sculptDead(rig, type, sd), M_ = fWeights(new BodyMesh(S)), P = (b, v) => S.w(b, v), fine = lod < 2, Z = (a, b, c) => [a, b, c][lod], r = mulberry(sd * 53 + 5), ra = (a, b) => a + r() * (b - a), N3 = (x, y, z, f, a) => lump(x * f + a, y * f, z * f) - .5, y0 = D.hip + .08, id = bs ? .3 : .2, SD = [['L', -1], ['R', 1]];
  const limb = (b, q, s) => ({ s, a: P(b + q, [0, 0, 0]), d: P(b + q, [0, -1, 0]).sub(P(b + q, [0, 0, 0])) }), arm = SD.map(([q, s]) => limb('ua', q, s)), leg = SD.map(([q, s]) => limb('th', q, s)), al = (l, x, y) => (x - l.a.x) * l.d.x + (y - l.a.y) * l.d.y, ax = (l, x, y) => (y - l.a.y) * l.d.x - (x - l.a.x) * l.d.y;   // along the limb, and outward across it
  const wound = (x, y, z) => { let m = 0; for (const [c, R] of S.wounds) m = Math.max(m, 1 - sstep(R * .55, R * 1.25, Math.hypot(x - c.x, y - c.y, z - c.z))); return m; }, tear = (x, y, z, e) => { for (const [c, R] of S.tears) { const d = Math.hypot(x - c.x, (y - c.y) * .8, z - c.z); if (d < R * 2.2) e = Math.min(e, d - R * (.85 + N3(x, y, z, 34, 9) * 1.1)); } return e; };
  M_.eyes = [-1, 1].map(s => P('head', [s * .0315 * H, .1185 * H, -.094 * H])); M_.er = (.0190 * H) ** 2;
  // ---- openings
  const sl = ru ? [.34, .16] : bs ? [1.42, 1.28] : [.74, .70], cutT = ru ? [D.th + D.shin * .30, D.th + D.shin * .52] : bs ? [D.th + D.shin * .84, D.th + D.shin * .92] : [D.th + D.shin + .004, D.th + D.shin - .004], hemV = ru ? -.105 : bs ? -.150 : -.170;
  const slits = ru ? [[.6, .10], [2.6, .08], [-1.7, .12], [-.5, .05]] : bs ? [[-1.45, .06], [1.5, .06]] : [[-1.1, .075], [2.3, .05]], hemE = (x, y, z) => { const a = Math.atan2(x, -z), v = y - y0; let h = hemV + .014 * Math.sin(a * 2 + 1.1) + .012 * Math.sin(a * 3 + sd) + N3(x, 0, z, ru ? 26 : 13, 3) * (ru ? .060 : .018) + (bs ? .035 * Math.exp(-(((Math.abs(a) - 1.5) / .5) ** 2)) - .012 : 0); let e = v - h; for (const [q, l] of slits) { const w = Math.abs(a - q) * .17; e = Math.min(e, Math.hypot(Math.max(0, v - h - l), w) - .020 * clamp(1 - (v - h) / l) + (v - h > l ? .0 : 0)); } return e; };
  const neckE = (x, y, z) => y < y0 + .30 ? 9 : bs ? Math.max((Math.hypot(x / .070, (z - .006) / (z < .006 ? .072 : .060)) - 1) * .064, -9) - (z < 0 ? .0 : 0) : Math.max((Math.hypot((x - (ru ? .010 : .004)) / (ru ? .092 : .080), (z - .010) / (z < .010 ? .125 : .058)) - 1) * .080, y0 + (ru ? .424 : .452) + (z - .01) * .52 + x * x * (z < .02 ? 11 : 4) - y);
  const armI = (x) => x > 0 ? 1 : 0, sleeveE = (x, y, z) => { const i = armI(x), l = arm[i], t = al(l, x, y); if (t < .03 || Math.abs(x) < Math.abs(l.a.x)) return 9; const a = Math.atan2(z, ax(l, x, y)); return sl[i] * D.ua - t + (ru || bs ? N3(x, y, z, 30, 6) * .045 + .012 * Math.sin(a * 2 + i) : .008 * Math.sin(a + i) + N3(x, y, z, 14, 6) * .010); };
  const shirtE = (x, y, z) => tear(x, y, z, Math.min(hemE(x, y, z), neckE(x, y, z), sleeveE(x, y, z)));
  const knees = ru ? [[1, D.th * .72, .030, .6], [0, D.th * .98, .036, -.3]] : bs ? [[0, D.th + .01, .042, -.35]] : [[1, D.th + .005, .036, -.35]], legE = (x, y, z) => { const i = armI(x), l = leg[i], t = al(l, x, y), a = Math.atan2(ax(l, x, y), -z); let e = cutT[i] - t + (ru || bs ? N3(x, y, z, 28, 2) * .060 + .016 * Math.sin(a * 2 + i * 2) : .010 * Math.cos(a) + N3(x, y, z, 16, 2) * .010); for (const [j, k, w, b] of knees) if (i === j && z < .02) e = Math.min(e, Math.hypot((t - k) * 1.7, (a - b) * .07) - w * (.8 + N3(x, y, z, 45, 4) * .9)); return Math.min(e, y0 + .015 - (z < 0 ? .012 : 0) - y); };
  const hd = P('head', [0, .1, 0]), hy = P('head', [0, .11 * H, 0]).y, line = (x, y, z) => { const f = z - hd.z; if (Math.abs(x) > .058 * H && y < hy + .034 * H && f < .040 * H) return -1; return (y - hy - .024 - .014 * N3(x, 0, z, 40, 2) - (f < -.02 ? .032 + .010 * Math.cos(x * 60) + .012 * sstep(.02, .055, Math.abs(x)) : -.056 * sstep(-.02, .05, f))) / .035; };
  // ---- skin. Only what an opening, a hole or a wound can show is kept
  const nk = P('head', [0, -.02, 0]).y, top = P('head', [0, .27 * H, 0]).y, W = P('hdR', [0, 0, 0]).x + .10, headBox = [-.14 * H, nk - .045, hd.z - .2 * H, .14 * H, top + .02, hd.z + .16 * H], inHead = (x, y, z, o = 0) => y > nk && Math.abs(x) < .135 * H - o && z > headBox[2] && z < headBox[5], hc = SD.map(([q]) => { const a = P('hd' + q, [0, .012, 0]), b = P('hd' + q, [0, -.1, 0]); return { a, b, d: b.clone().sub(a).normalize(), q }; }), inHand = (x, y, z, ov = 0) => hc.some(c => (x - c.a.x) * c.d.x + (y - c.a.y) * c.d.y + (z - c.a.z) * c.d.z > ov && Math.abs(z - c.a.z) < .17 && Math.hypot(x - c.b.x, y - c.b.y) < .165), ank = P('ftL', [0, -.03, 0]).y;
  const hid = (x, y, z) => { if (lod) { const i = armI(x); if (al(leg[i], x, y) > D.th * .55 && Math.abs(x) < .40 && y < y0 - .1 || Math.abs(x) > Math.abs(arm[i].a.x) && al(arm[i], x, y) > .03) return true; } if (y < y0 - .02) return Math.abs(x) < .36 && legE(x, y, z) > .05; const i = armI(x), l = arm[i]; if (Math.abs(x) > Math.abs(l.a.x) && al(l, x, y) > .02) return sleeveE(x, y, z) > .07 && tear(x, y, z, 9) > .04; return lod ? shirtE(x, y, z) > .09 : neckE(x, y, z) > .10 && hemE(x, y, z) > .0 && z > .05; };
  M_.add(dNets(S, [-W, lod ? P('shL', [0, 0, 0]).y : bare ? -.07 : ank, -.2, W, top + .03, .2], Z(.0145, .032, .058), { disp: fine ? S.dispBody : null }), (x, y, z) => !bare && y < ank || hid(x, y, z) || fine && (inHead(x, y, z) || inHand(x, y, z)) ? null : [.2, 1, wound(x, y, z)]);
  if (fine) { M_.add(dNets(S, headBox, Z(.0046, .0125), {}), (x, y, z) => inHead(x, Math.max(y, y > nk - .034 ? nk + 1e-4 : y), z) && (lod || line(x, y, z) < .75) ? [.2, 1, wound(x, y, z)] : null, ['head', 'jaw', 'chest']); if (!lod) M_.add(dNets(S, headBox, .0130, { prims: S.p.filter(q => q.b === 'head' && !q.late) }), (x, y, z) => line(x, y, z) > .25 ? [.2, 1, 0] : null, ['head']); for (const c of hc) { const m = c.a.clone().lerp(c.b, .75), R = .14; M_.add(dNets(S, [m.x - R, m.y - R, m.z - .11, m.x + R, m.y + R, m.z + .11], Z(.0074, .0155), {}), (x, y, z) => inHand(x, y, z, -.022) ? [.2, 1, .35 * sstep(-.02, .1, (x - c.a.x) * c.d.x + (y - c.a.y) * c.d.y)] : null, ['fa' + c.q, 'hd' + c.q, 'fg' + c.q]); } }
  // farther away the arms and shins are thinner than a grid cell, so they become closed tubes: rings marched out to the same field
  if (lod) { const fd = (x, y, z) => S.eval(S.near(S.p, x, y, z, .02), S.near(S.cuts, x, y, z, .02), x, y, z, 0, 1), n = lod === 1 ? 8 : 6, tube = (L, only) => { const s0 = M_.p.length / 3; L.forEach(([b, x, y, z, rx, rz], i) => { const c = P(b, [x, y, z]); for (let j = 0; j < n; j++) { const a = j / n * TAU, d = P(b, [x + Math.cos(a), y, z + Math.sin(a)]).sub(c); let r; if (rx) r = 1 / Math.hypot(Math.cos(a) / rx, Math.sin(a) / rz); else { r = .009; while (r < .075 && fd(c.x + d.x * r, c.y + d.y * r, c.z + d.z * r) < 0) r += .002; } const p = c.clone().addScaledVector(d, r); M_.p.push(p.x, p.y, p.z); M_.n.push(d.x, d.y, d.z); M_.r.push(.2, 1, 1, wound(p.x, p.y, p.z)); M_.weights(p.x, p.y, p.z, only); if (i) { const a0 = s0 + (i - 1) * n + j, a1 = s0 + (i - 1) * n + (j + 1) % n; M_.ix.push(a0, a1, a0 + n, a1, a1 + n, a0 + n); } } }); };
    for (const [q, s] of SD) { const u = -D.ua, f = -D.fa, X = -s, U = Z(0, [.02, .3, .6, .85], [.06, .6]), F = Z(0, [0, .12, .26, .42, .58, .74, .88, 1], [0, .28, .65, .95]); tube([...U.map(t => ['ua' + q, 0, u * t, 0]), ...F.map(t => ['fa' + q, 0, f * t, 0]), ...(lod === 2 ? [['hd' + q, 0, -.022, 0, .015, .033], ['hd' + q, X * .003, -.062, 0, .017, .041], ['hd' + q, X * .012, -.100, 0, .012, .036], ['hd' + q, X * .030, -.132, 0, .010, .029], ['hd' + q, X * .046, -.150, 0, .004, .014]] : [])], ['uaL', 'uaR', 'faL', 'faR', 'hdL', 'hdR', ...(lod === 2 ? ['fgL', 'fgR'] : [])]);
      tube([['th' + q, 0, -D.th * .8, 0], ...Z(0, [0, .12, .28, .45, .62, .78, .9, 1], [0, .3, .7, 1]).map(t => ['sh' + q, 0, -D.shin * t, .002])], ['thL', 'thR', 'shL', 'shR', 'ftL', 'ftR']);
      if (bare) { const k = P('ft' + q, [0, -.03, -.05]), t = P('ft' + q, [0, .022, 0]).y; M_.add(dNets(S, [k.x - .085, -.07, k.z - .13, k.x + .085, t + .04, k.z + .13], Z(0, .021, .030), { prims: S.p.filter(p => p.b === 'ft' + q || p.b === 'sh' + q) }), (x, y, z) => y < t ? [.2, 1, 0] : null, ['ft' + q, 'sh' + q]); } } }
  // ---- shirt: rests on the shoulder girdle and falls straight from it
  const C = new Sculpt(rig), g = ru ? .90 : 1, G = ([v, cz, x, f, b]) => { const k = g * (ru && v < .1 ? .94 : 1); return [v, 0, cz, x * k, f * k, b * k]; };
  dLoft(C, 'torso', [[-.24, .008, .200, .136, .146], [-.10, .008, .192, .130, .138], [.05, .008, .172, .115, .116], [.20, .010, .166, .115, .112], [.33, .014, .166, .108, .116], [.42, .020, .154, .084, .104], [.475, .020, .104, .056, .074], [.51, .018, .070, .044, .056]].map(G), 2.5, .03);
  SD.forEach(([q, s], i) => { const ty = T - .055 + (s < 0 ? -.020 : .002) - rig.cy, u = -D.ua, k = ru ? .84 : 1; C.cap('chest', [s * .045, T + .014 - rig.cy, .020], [s * D.sh * .82, ty + .016, .020], .044, .044, .03); C.cap('chest', [s * .05, T - .034 - rig.cy, -.034], [s * D.sh, ty + .014, .004], .038, .042, .03); C.cap('chest', [s * .10 * g, .405 - rig.cy, -.040], [s * .172 * g, .400 - rig.cy, -.020], .048, .046, .035); C.ell('chest', [s * .088 * g, T * .74 - rig.cy, .092 * g], [.060, .090, .036], .04, { rot: [.10, s * .32, 0] }); const R = bs ? [[.02, 0, .004, .044, .046, .048], [-.06, 0, .002, .056, .060, .060], [u * .55, 0, .002, .055, .060, .060], [u, 0, .002, .053, .055, .060], [u - D.fa * .22, 0, 0, .053, .056, .056], [u - D.fa * .62, 0, 0, .054, .060, .060]] : [[.02, 0, .004, .044, .046, .048], [-.06, s * .002, .002, .058, .062, .062], [-.15, s * .004, .002, .062, .070, .068], [-.27, s * .006, .002, .064, .076, .074]]; dLoft(C, 'ua' + q, R.map(p => [p[0], p[1], p[2], p[3] * k, p[4] * k, p[5] * k]).reverse(), 2.3, .026); });
  const tp = TAU * .165, U = (a) => a * .165, st = []; // strokes: u = azimuth from the front x 16.5 cm (right side positive), v = height above the waist joint
  for (const s of [-1, 1]) { const o = s > 0 ? 0 : .022; st.push([U(s * 1.18), .335 - o, U(s * (s > 0 ? .30 : .05)), .372 - o * 2, -s * .006, .027, .0150, .32, .5], [U(s * 1.20), .315 - o, U(s * (s > 0 ? .28 : .50)), .150 + o * 2, -s * .008, .030, .0185, .32, .5], [U(s * 1.30), .270 + o, U(s * (s > 0 ? .80 : .62)), .030, -s * .008, .028, .0165, .12, .5], [U(s * 1.02), .425 - o, U(s * .36), .428 - o, s * .006, .024, .0120, .2, .5],
    [U(s * 1.95), .325 - o, U(s * 2.85), .270 + o, s * .018, .028, .0160, .32, .5], [U(s * 1.90), .290, U(s * 2.60), .160 - o, s * .020, .030, .0175, .32, .5], [U(s * 2.25), .432 - o, U(s * 2.98), .330 - o, -s * .010, .024, .0120, .2, .5],
    [U(s * 1.75), .085 + o, U(s * .45), .035 - o, -s * .024, .024, .0165, .2, .4], [U(s * 1.55), .035 + o, U(s * .70), -.010, -s * .018, .021, .0130, .2, .4], [U(s * 1.45), .130 - o, U(s * 2.55), .095, s * .022, .022, .0140, .2, .4], [U(s * 1.7), .060, U(s * 3.0), .025 + o, s * .022, .024, .0160, .2, .45]); }
  for (let i = 0, a = -PI + .2; a < PI - .1; i++, a += ra(.52, .82)) st.push([U(a + ra(-.10, .10)), ra(.02, .20), U(a + ra(-.20, .20)), hemV - .10, ra(-.016, .016), ra(.028, .042), ra(.014, .026), .8, .02]); st.push([U(.25), .36, U(-.55), .02, .020, .026, .0110, .35, .4], [U(-.20), .30, U(.35), -.06, -.018, .026, .0115, .35, .4], [U(2.75), .38, U(3.3), .05, .016, .028, .0125, .35, .4], [U(3.6), .34, U(3.05), .02, -.014, .026, .0110, .35, .4]);
  if (ru) for (const q of st) { q[6] *= .85; q[5] *= .92; } const FS = dFolds(st, tp), sa = SD.map(([, s], i) => { const L = [], k = bs ? 1 : .8; L.push([-.10, .02, .02, .13, .008, .023, .0125 * k], [.09, .01, -.02, .11, -.008, .023, .0130 * k], [-.13, .10, -.03, .20, .010, .024, .0110], [.02, .10, .11, .21, -.008, .024, .0115]); if (bs) for (let j = 0; j < 7; j++) { const t = .205 + j * .037 + ra(-.006, .006), a = ra(-.16, .16); L.push([a - ra(.05, .09), t + ra(-.018, .018), a + ra(.05, .09), t + ra(-.018, .018), ra(-.012, .012), .0185, ra(.009, .0145) * (j > 1 && j < 6 ? 1.15 : .8), .35, .35]); } return dFolds(L, TAU * .06); });
  const trunkE = (x, y, z) => { const i = armI(x), l = arm[i], t = al(l, x, y), w = sstep(.0, .075, t) * sstep(-.02, .035, Math.abs(x) - Math.abs(l.a.x) + .035); return [w, i, l, t]; };
  const foldS = (x, y, z) => { const v = y - y0, [w, i, l, t] = trunkE(x, y, z), n = N3(x, y, z, 9, 4); let d = 0; if (w < 1) d += (1 - w) * FS(Math.atan2(x, -(z - .008)) * .165 + n * .014, v + N3(x, y, z, 8, 17) * .016); if (w > 0) d += w * sa[i](Math.atan2(z, ax(l, x, y)) * .06 + n * .008, t + n * .010); const ne = neckE(x, y, z), k = sstep(.012, .07, ne); { const a = Math.atan2(x, -z), b = x * (z < 0 ? 1 : -1), f1 = 1 - Math.abs(2 * lump(a * 2.1 + v * 7 * Math.sign(b) + 7, v * 3.2 - Math.abs(a) * .9, 3.3) - 1); d += f1 * f1 * .0095 * (1 - w * .5) * sstep(3.12, 2.5, Math.abs(a)) + N3(x, y, z, 5, 31) * .016 * (1 - w); } d *= k; d += N3(x, y, z, 24, 5) * .0024; if (!bs && ne < .024) d += .0030 * sstep(.024, .019, ne); if (!ru && !bs) { const e = Math.min(hemE(x, y, z), sleeveE(x, y, z)); if (e < .03) d += .0022 * sstep(.022, .018, e); } return -d * 1.12; };
  const mw = P(bs ? 'faR' : 'uaR', [0, bs ? -D.fa * .7 : -D.ua * .95, 0]).x + .09, foldS2 = (x, y, z) => foldS(x, y, z) * Z(1, .85, 0), sm = dCut(dNets(C, [-mw, y0 - .26, -.18, mw, y0 + .56, .19], Z(.0123, .0300, .054), { disp: fine ? foldS2 : null }), shirtE, Z(.0055, 0, 0));
  M_.add(sm, (x, y, z) => { const e = shirtE(x, y, z); let w = wound(x, y, z) * .8; for (const [c, R] of S.tears) w = Math.max(w, .42 * sstep(R * 2.3, R * 1.2, Math.hypot(x - c.x, (y - c.y) * .8, z - c.z))); return [REG.shirt + id, clamp(e / .05), w]; }, ['hips', 'torso', 'chest', 'uaL', 'uaR', 'thL', 'thR', ...(bs ? ['faL', 'faR'] : [])]);
  if (bs) { // stand-and-fall collar, one point turned up, and the front edge
    const L = [[.004, .436, -.084, .036], [.030, .460, -.076, .044], [.056, .492, -.050, .040], [.071, .516, -.014, .034], [.068, .532, .028, .032], [.044, .540, .060, .032], [0, .543, .072, .032]], cv = new THREE.CatmullRomCurve3(L.map(p => new V3(p[0], p[1] + y0, p[2]))), n = Z(18, 8, 4), ci = BONES.indexOf('chest'); for (const s of [-1, 1]) { const s0 = M_.p.length / 3, G = []; for (let i = 0; i <= n; i++) { const u = i / n, p = cv.getPoint(u), f = u * 6, k = Math.min(5, Math.floor(f)), w = lerp(L[k][3], L[k + 1][3], f - k), l = Math.hypot(p.x, p.z), ox = p.x / l, oz = p.z / l, up = s > 0 && u < .3 ? .55 * (1 - u / .3) : 0, wb = Math.sin(u * 21 + s) * .0022; for (const [o, d] of [[-.002, -.024], [.000, -.008], [.004, 0], [.011, -.003], [.018 + wb, -w * .5 * (1 - up)], [.025 + up * .012 + wb, -w * (1 - up)]]) G.push(new V3((p.x + ox * o) * s, p.y + d, p.z + oz * o + (u < .14 && d < -.02 ? (.14 - u) * .05 : 0))); }
      const N = G.map(() => new V3()), q = 6, tri = (a, b, c) => { const t = G[b].clone().sub(G[a]).cross(G[c].clone().sub(G[a])); N[a].add(t); N[b].add(t); N[c].add(t); M_.ix.push(s0 + a, s0 + b, s0 + c); }; for (let i = 0; i < n; i++) for (let j = 0; j < q - 1; j++) { const a = i * q + j, b = a + q; s > 0 ? (tri(a, b, a + 1), tri(a + 1, b, b + 1)) : (tri(a, a + 1, b), tri(a + 1, b + 1, b)); } G.forEach((p, i) => { const v = N[i].normalize(), j = i % q; M_.p.push(p.x, p.y, p.z); M_.n.push(v.x, v.y, v.z); M_.r.push(REG.shirt + id, j === 5 ? 0 : j === 4 ? .35 : 1, j < 2 ? .45 : j === 2 ? .8 : 1, 0); M_.si.push(ci, 0, 0, 0); M_.sw.push(1, 0, 0, 0); }); } }
  // ---- trousers: hang from the hip bones, break at the knee, stack on the shoe
  const L = new Sculpt(rig), j = ru ? .90 : 1, J = (R) => R.map(p => [p[0], p[1], p[2], p[3] * j, p[4] * j, p[5] * j]).reverse(); dLoft(L, 'hips', J([[.11, 0, .008, .139, .080, .084], [.05, 0, .010, .150, .086, .094], [-.03, 0, .012, .160, .090, .108], [-.105, 0, .012, .150, .080, .100]]), 2.5, .03); for (const s of [-1, 1]) L.ell('hips', [s * .068 * j, -.075, .060 * j], [.070 * j, .074, .062 * j], .035);
  const E1 = D.shin; SD.forEach(([q, s]) => { dLoft(L, 'th' + q, J([[-.02, 0, .006, .080, .080, .092], [-D.th * .4, 0, .002, .069, .074, .079], [-D.th * .85, 0, 0, .060, .066, .068], [-D.th, 0, -.002, .060, .066, .064]]), 2.7, .018); dLoft(L, 'sh' + q, J([[.0, 0, -.002, .060, .066, .064], [-E1 * .35, 0, .004, .058, .058, .069], [-E1 * .75, 0, .004, .063, .064, .072], [-E1 - .03, 0, .002, .066, .074, .074]]), 2.7, .02); });
  const pl = SD.map(([, s], i) => { const K = D.th, A = [], w = .075, at = (a) => a * w, f = (a0, t0, a1, t1, b, wd, h, x = .3, y = .3) => A.push([at(a0), t0, at(a1), t1, b, wd, h, x, y]); // a: 0 front, + outer side, +-PI back
    f(-1.5, .035, .55, -.015, .010, .025, .0160, .12, .5); f(-1.55, .055, .45, .085, -.012, .026, .0160, .12, .5); f(-1.6, .075, -.1, .185, -.014, .028, .0150, .12, .5); f(-1.65, .05, -2.9, .015, .010, .026, .0150, .12, .5); f(-1.7, .08, -2.75, .14, .012, .028, .0145, .12, .5); f(1.5, -.01, .7, .13, .008, .026, .0120); f(1.0, .10, .35, .31, .012, .034, .0140, .4, .4); f(-.6, .16, -.2, .36, -.010, .032, .0120, .4, .4); f(2.4, .10, 2.9, .30, -.010, .034, .0135, .4, .4);
    for (let n = 0; n < 4; n++) { const t = K - .066 + n * .043 + ra(-.006, .006), c = PI + ra(-.35, .35); f(c - ra(1.1, 1.6), t - .018 * (n - 2) * .6, c + ra(1.1, 1.6), t + ra(-.012, .012), ra(-.012, .012), .0200, ra(.013, .0185)); } f(-1.2, K - .055, .5, K - .035, .012, .022, .0140); f(1.3, K + .035, -.4, K + .060, .012, .024, .0125); f(-1.3, K + .070, .6, K + .095, -.010, .023, .0130);
    f(1.2, K + .10, .6, K + E1 * .66, .010, .034, .0130, .4, .4); f(-2.0, K + .11, -1.5, K + E1 * .62, .010, .034, .0130, .4, .4); if (!ru) for (let n = 0; n < 5; n++) { const t = K + E1 * .66 + n * .035, c = (n * 2.4 + i) % TAU - PI; f(c - ra(1.0, 1.7), t + ra(-.012, .012), c + ra(1.0, 1.7), t + ra(-.012, .012), ra(-.012, .012), .0200, .0115 + .0016 * n + ra(0, .004)); } return dFolds(A, TAU * w); });
  const foldP = (x, y, z) => { const i = armI(x), l = leg[i], t = al(l, x, y), a = Math.atan2(ax(l, x, y), -(z - .004)), n = N3(x, y, z, 9, 8), hip = sstep(y0 - .10, y0 - .03, y); let d = pl[i](a * .075 + n * .012, t + N3(x, y, z, 8, 21) * .014) * (1 - hip) * sstep(.0, .035, Math.abs(x) + (y < y0 - .16 ? .05 : 0)) + N3(x, y, z, 24, 3) * .0024; { const f1 = 1 - Math.abs(2 * lump(a * 1.5 + t * 5 + i * 9, t * 4.2 - a * .5, 1.7) - 1); d += f1 * f1 * .0085 * (1 - hip) * sstep(3.12, 2.5, Math.abs(a)) + N3(x, y, z, 6, 13) * .012 * (1 - hip); } if (y > y0 - .028) d += .0040 * sstep(y0 - .028, y0 - .023, y); if (z > .03 && !ru) { const u = Math.abs(Math.abs(x) - .078) - .050, v = Math.abs(y - y0 + .125) - .058; d += .0035 * sstep(.003, -.003, Math.max(u, v)); } if (cutT[i] - t < .03 && !ru && !bs) d += .0025 * sstep(.024, .019, cutT[i] - t); return -d; };
  const lx = P('shR', [0, -D.shin, 0]).x + .10, pm = dCut(dNets(L, [-lx, (ru ? .12 : -.01), -.17, lx, y0 + .05, .20], Z(.0128, .0310, .056), { disp: fine ? (x, y, z) => foldP(x, y, z) * Z(1, .85) : null }), legE, Z(.0055, 0, 0));
  M_.add(pm, (x, y, z) => { const e = Math.min(legE(x, y, z), 9); return [REG.pants + id, clamp(e / .05), 0]; }, ['hips', 'thL', 'thR', 'shL', 'shR', 'torso']);
  // ---- shoes: creased upper, toe cap, collar and a flat welted sole
  if (!bare) for (const [q, s] of SD) { const B = new Sculpt(rig), O = 'ft' + q, inv = rig[O].matrixWorld.clone().invert(), v = new V3(), k = P(O, [0, -.03, -.05]); dLoft(B, O, [[-.052, 0, .024, .036, .040, .042], [-.01, 0, .022, .034, .042, .042], [.034, 0, .014, .036, .038, .040]], 2.3, .02); B.cap(O, [0, -.012, -.010], [s * .003, -.036, -.092], .033, .025, .03); B.ell(O, [s * .004, -.043, -.112], [.040, .024, .042], .018); if (!lod) for (let i = 0; i < 4; i++) B.cap(O, [-.018, .004 - i * .0085, -.040 - i * .014], [.018, .006 - i * .0085, -.041 - i * .014], .0032, .0032, .003);
    B.p.push({ b: O, k: .003, cx: k.x, cy: k.y - .03, cz: k.z, R: .16, f: (x, y, z) => { v.set(x, y, z).applyMatrix4(inv); const t = clamp((.024 - v.z) / .136), dx = v.x - s * .005 * t, d = Math.hypot(dx, v.z - .024 + .136 * t) - lerp(.0385, .0445, t), h = Math.abs(v.y + .0645) - .0095; return Math.min(Math.max(d, h), 0) + Math.hypot(Math.max(d, 0), Math.max(h, 0)) - .001; } });
    M_.add(dNets(B, [k.x - .085 - lod * .02, -.07 - lod * .04, k.z - .15 - lod * .02, k.x + .085 + lod * .02, k.y + .085, k.z + .14 + lod * .02], Z(.0116, .024, .042), { disp: lod ? null : (x, y, z) => { v.set(x, y, z).applyMatrix4(inv); return v.y > -.05 ? -.0035 * Math.pow(.5 + .5 * Math.sin((v.z + v.y * .5) * 260 + N3(x, y, z, 18, 1) * 5), 2) * Math.exp(-(((v.z + .070) / .024) ** 2)) - .003 * sstep(.018, .022, v.y) : 0; } }), (x, y, z) => { v.set(x, y, z).applyMatrix4(inv); return [REG.shoe + id, v.y < -.054 ? 0 : 1, 0]; }, [O, 'sh' + q]); }
  // ---- teeth and eyes as on the other bodies; hair is a thin matted cap with loose locks over it
  if (fine) { for (let i = -4; i <= 4; i++) for (const u of [0, 1]) { if (((i + 9) * 5 + u * 3 + variant) % 7 === 0) continue; const a = i * .165, l = .0155 + ((i * 3 + u) & 3) * .0020, m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(u ? 0 : PI, -a, ((i * 7 + u) % 3 - 1) * .1)).setPosition(Math.sin(a) * .030 * H, (u ? .0470 : .0290) * H, (-.055 - Math.cos(a) * .034 + (u ? 0 : .003)) * H); M_.rigid(new THREE.CylinderGeometry(.0042 * H, .0042 * H * (Math.abs(i) === 2 ? .12 : .72), l * H, 5, 1).scale(1, 1, .7), u ? 'head' : 'jaw', REG.bone, m); }
    for (const s of [-1, 1]) M_.rigid(new THREE.SphereGeometry(.0128 * H, Z(24, 12), Z(16, 8)), 'head', REG.eye, new THREE.Matrix4().makeTranslation(s * .0315 * H, .1190 * H, -.0770 * H)); }
  rotDress(M_, S, rig, ru, bs, id, sl, hemV, y0, lod, arm);
  { const hp = S.p.filter(q => q.b === 'head' && !q.late);
    const hm = dNets(S, headBox, Z(.0105, .019, .034), { prims: hp, cuts: S.cuts.filter(q => q.b === 'head'), grow: .0042, disp: fine ? (x, y, z) => -Math.abs(N3(x * 3, y * .7, z * 3, 34, 4)) * .010 : null }); M_.add(dCut(hm, line, 0), (x, y, z) => [REG.hair + id, clamp(line(x, y, z)), 0], ['head']);
    if (fine) { const c = new V3(0, hy + .055, hd.z + .022), n = Z(330, 90), seg = Z(3, 2), hf = hm.field, bald = (d) => lump(d.x * 2.2 + sd, d.y * 2.2, d.z * 2.2) < (ru ? .40 : .30); let made = 0; for (let i = 0; i < n * 2 && made < n; i++) { const y = ra(-.35, 1), a = ra(0, TAU), q = Math.sqrt(1 - y * y), d = new V3(Math.cos(a) * q, y, Math.sin(a) * q); if (bald(d)) continue; let t = .06; while (t < .15 && hf(c.x + d.x * t, c.y + d.y * t, c.z + d.z * t) < 0) t += .002; const p = c.clone().addScaledVector(d, t); if (line(p.x, p.y, p.z) < .12) continue; made++;
        const e = .003, nn = new V3(hf(p.x + e, p.y, p.z) - hf(p.x - e, p.y, p.z), hf(p.x, p.y + e, p.z) - hf(p.x, p.y - e, p.z), hf(p.x, p.y, p.z + e) - hf(p.x, p.y, p.z - e)).normalize(), fl = new V3(d.x * .9 + (lump(d.x * 3, d.y * 3, d.z * 3 + 9) - .5) * 1.6, -.75, d.z < -.1 ? -.55 : .5).addScaledVector(nn, -new V3(d.x * .9, -.75, d.z < -.1 ? -.55 : .5).dot(nn)).normalize(), sd2 = new V3().crossVectors(fl, nn).normalize(), len = ra(.022, .048), wd = ra(.0028, .0062), lift = ra(.05, .30), s0 = M_.p.length / 3; for (let k = 0; k <= seg; k++) { const u = k / seg, b = p.clone().addScaledVector(fl, len * u).addScaledVector(nn, .0005 + lift * len * u * (1 - u * .9)), f0 = hf(b.x, b.y, b.z); if (f0 < .001) b.addScaledVector(nn, .001 - f0); else if (f0 > .006) b.addScaledVector(nn, .006 - f0); for (const o of k < seg ? [-1, 1] : [0]) { const v = b.clone().addScaledVector(sd2, o * wd * (1 - u * .55)); M_.p.push(v.x, v.y, v.z); const w = nn.clone().addScaledVector(sd2, o * .55).normalize(); M_.n.push(w.x, w.y, w.z); M_.r.push(REG.hair + id, 2 + u, .55 + .45 * u, 0); M_.si.push(BONES.indexOf('head'), 0, 0, 0); M_.sw.push(1, 0, 0, 0); } if (k) { const o = s0 + (k - 1) * 2; k < seg ? M_.ix.push(o, o + 2, o + 1, o + 1, o + 2, o + 3) : M_.ix.push(o, o + 2, o + 1); } } } } }
  return M_.done();
}
function buildBody(type, variant, lod) {
  if (type === 'shambler' || type === 'runner') return buildDead(type, variant, lod);
  if (type === 'stalker') return buildStalker(variant, lod); if (type === 'player') return buildPlayer(variant, lod);
  if (type === 'brute') return buildBrute(variant, lod);
  const rig = new Rig(type); rig.bindPose(); const D = rig.D, S = sculptBody(rig, type, variant * 7 + type.length), M_ = new BodyMesh(S), pl = type === 'player', st = type === 'stalker', br = type === 'brute', ru = type === 'runner', gg = Math.max(1, D.g * .8), h = [.0165, .034, .06][lod] * (br ? 1.35 : 1), P = (b, v) => S.w(b, v), hd = P('head', [0, .1, 0]), nk = P('head', [0, -.02, 0]).y, W = P('hdR', [0, 0, 0]).x + .32, top = P('head', [0, .27 * D.head, 0]).y;
  const wound = (x, y, z) => { let m = 0; for (const [c, R] of S.wounds) { const d = Math.sqrt((x - c.x) ** 2 + (y - c.y) ** 2 + (z - c.z) ** 2); m = Math.max(m, 1 - sstep(R * .55, R * 1.25, d)); } return m; }, bz = br ? .62 : .3;
  const headBox = [-.14 * D.head, nk - .045, hd.z - .2 * D.head, .14 * D.head, top + .02, hd.z + .16 * D.head], inHead = (x, y, z) => y > nk && Math.abs(x) < .135 * D.head && z > headBox[2] && z < headBox[5], hc = ['L', 'R'].map(q => { const a = P('hd' + q, [0, .012, 0]), b = P('hd' + q, [0, -.1, 0]); return { a, b, d: b.clone().sub(a).normalize(), q }; }), inHand = (x, y, z, ov = 0) => hc.some(c => (x - c.a.x) * c.d.x + (y - c.a.y) * c.d.y + (z - c.a.z) * c.d.z > ov && Math.abs(z - c.a.z) < .17 * gg && Math.hypot(x - c.b.x, y - c.b.y) < (st ? .26 : .165) * gg);
  const cloth = !st, shoe = !st && !(type === 'shambler' && variant === 1), gl = pl; const dispB = S.dispBody && lod < 2 ? S.dispBody : null, fine = lod < 2;
  if (!pl) { M_.eyes = [-1, 1].map(s => P('head', [s * .0315 * D.head, .1185 * D.head, -.094 * D.head])); M_.er = (.0190 * D.head) ** 2; }
  // main skin
  const reg = (x, y, z) => { if (fine && (inHead(x, y, z) || inHand(x, y, z))) return null; return [REG.skin, 1, wound(x, y, z)]; }; const L = surfaceNets(S, [-W, -.03, -bz, W, top + .03, bz], h, { disp: dispB }); M_.add(L, shoe ? (x, y, z) => y < P('ftL', [0, -.03, 0]).y ? null : reg(x, y, z) : reg);
  if (fine) { M_.add(surfaceNets(S, headBox, [.0046, .0125][lod] * (br ? 1.15 : 1), {}), (x, y, z) => inHead(x, Math.max(y, y > nk - .034 ? nk + 1e-4 : y), z) ? [REG.skin, 1, wound(x, y, z)] : null, ['head', 'jaw', 'chest']); for (const c of hc) { const m = c.a.clone().lerp(c.b, .75), R = (st ? .19 : .14) * gg; M_.add(surfaceNets(S, [m.x - R, m.y - R, m.z - .11 * gg, m.x + R, m.y + R, m.z + .11 * gg], [.0074, .0155][lod] * gg, {}), (x, y, z) => inHand(x, y, z, -.022 * gg) ? [gl ? REG.glove : REG.skin, 1, gl ? 0 : .35 * sstep(-.02, .1, (x - c.a.x) * c.d.x + (y - c.a.y) * c.d.y)] : null, ['fa' + c.q, 'hd' + c.q, 'fg' + c.q]); } }
  const N3 = (x, y, z, f, a) => (lump(x * f + a, y * f, z * f) - .5);
  if (cloth) { // shirt / jacket: looser field over trunk and upper arms, folds pulled between shoulder, belly and hem
    const sl = pl ? 1.62 : ru ? .28 : br ? .3 : [.72, 1.35][variant] || .8, hem = P('hips', [0, br ? .1 : pl ? -.1 : ru ? .0 : -.085, 0]).y, col = P('chest', [0, D.torso + (pl ? .055 : .0) - rig.cy, 0]).y, bones = ['hips', 'torso', 'chest', 'uaL', 'uaR', ...(sl > 1 ? ['faL', 'faR'] : [])], pr = S.p.filter(q => bones.includes(q.b) || q.nk), sh = ['L', 'R'].map(q => ({ a: P('ua' + q, [0, 0, 0]), d: P('ua' + q, [0, -1, 0]).sub(P('ua' + q, [0, 0, 0])) })), fold = (x, y, z) => -(Math.sin(y * 46 + x * 17 + N3(x, y, z, 9, 2) * 9) * .0035 + N3(x, y, z, br ? 8 : 17, 5) * .011 + N3(x, y, z, br ? 4 : 6, 7) * .016 * sstep(col - .1, hem, y) + (br || pl ? 0 : Math.pow(.5 + .5 * Math.sin(Math.atan2(x, -z) * 7 + N3(x, y, z, 4, 11) * 7 + y * 9), 2) * .010 * sstep(col - .12, hem + .05, y))) * [1, br ? .35 : .7, 0][lod]; if (!br) { S.ell('hips', [0, -.01, 0], [.162 * D.g, .17, .118 * D.g], .06, { now: 1 }); pr.push(S.p.pop()); S.ell('torso', [0, .10, .002], [.158 * D.g, .24, .112 * D.g], .06, { now: 1 }); pr.push(S.p.pop()); } const ny = P('chest', [0, D.torso + .012 - rig.cy, 0]).y, nr = (x, z) => Math.hypot(x, z - .006);
    M_.add(surfaceNets(S, [-W, hem - .04, -bz, W, col + .1, bz], h * 1.05, { prims: pr, cuts: [], grow: br ? .012 : pl ? .018 : .0095, kk: 1.12, disp: (x, y, z) => fold(x, y, z) * (br ? 1 : 1 - .85 * sstep(.13, .085, nr(x, z)) * sstep(col - .1, col - .04, y)) }), (x, y, z) => { let e = Math.min((y - hem) / .13, 9); if (br || pl) { const c0 = Math.hypot(x, z); if (y > col - .05 && c0 < .125) e = Math.min(e, (col + .012 - y) / .05); } else e = Math.min(e, (ny + z * .42 - y) / .035 + 9 * sstep(.105, .15, nr(x, z))); for (const q of sh) { const s = (x - q.a.x) * q.d.x + (y - q.a.y) * q.d.y + (z - q.a.z) * q.d.z; if (s > .03 && Math.abs(x) > Math.abs(q.a.x)) e = Math.min(e, (sl * D.ua - s) / .1); } if (br) e = Math.min(e, 1.1 - 9 * Math.max(0, .1 - Math.abs(x + .05)) * (z < 0 ? 1 : 0)); return e < -1.2 ? null : [REG.shirt, clamp(e, -1.2, 1), wound(x, y, z) * .8]; });
    // trousers
    const wy = P('hips', [0, .085, 0]).y, cut = D.shin * (ru ? .45 : .86), pp = S.p.filter(q => ['hips', 'thL', 'thR', 'shL', 'shR'].includes(q.b)), an = P('ftL', [0, 0, 0]).y, fold2 = (x, y, z) => -(N3(x, y, z, 15, 3) * .012 + Math.sin(y * 60 + z * 22) * .0022 + .012 * Math.exp(-(((y - an - .05) / .05) ** 2))) * (fine ? 1 : 0); M_.add(surfaceNets(S, [-.46 * gg, an - .02, -bz, .46 * gg, wy + .03, bz], h * 1.05, { prims: pp, cuts: [], grow: .0125, kk: 1.25, disp: fold2 }), (x, y, z) => { const e = Math.min((wy - y) / .05, (y - an - (D.shin - cut)) / .12); return e < 0 ? null : [REG.pants, y > wy - .06 ? 1 : clamp(e), 0]; }, ['hips', 'thL', 'thR', 'shL', 'shR', 'torso']);
    if (shoe) { const ps = S.p.filter(q => q.b[0] === 'f' && q.b[1] === 't' || q.b.startsWith('sh')); for (const q of ['L', 'R']) { const c = P('ft' + q, [0, -.03, -.05]), R = .2 * gg; M_.add(surfaceNets(S, [c.x - .1 * gg, -.03, c.z - R, c.x + .1 * gg, c.y + .2, c.z + R], h * .75, { prims: ps, cuts: [], grow: .013, kk: 1.8, disp: (x, y, z) => y < .022 ? -.004 : 0 }), (x, y, z) => y < c.y + (pl ? .17 : .1) ? [REG.shoe, 1, 0] : null, ['ft' + q, 'sh' + q]); } }
  } else { const wy = P('hips', [0, .05, 0]).y; M_.add(surfaceNets(S, [-.26, wy - .36, -.24, .26, wy + .02, .24], h, { prims: S.p.filter(q => ['hips', 'thL', 'thR'].includes(q.b)), cuts: [], grow: .012, kk: 1.7 }), (x, y, z) => { const e = (y - wy + .34) / .26 * (.55 + .45 * Math.abs(Math.sin(x * 30 + z * 22))); return e < 0 ? null : [REG.pants, clamp(e * .8), .4]; }, ['hips', 'thL', 'thR']); }
  // teeth, eyes, hair, nails
  const H = D.head; if (lod < 2) { const tooth = (w, l, sh) => { const q = new THREE.CylinderGeometry(w, w * (sh ? .12 : .72), l, 5, 1).scale(1, 1, .7); return q; }; if (!pl) for (let i = -4; i <= 4; i++) for (const u of [0, 1]) { if (((i + 9) * 5 + u * 3 + variant) % 7 === 0) continue; const a = i * .165, long = st ? 1.9 : 1, l = (.0115 + ((i * 3 + u) & 3) * .0016) * long, x = Math.sin(a) * .030, z = -.055 - Math.cos(a) * .034, m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(u ? 0 : PI, -a, ((i * 7 + u) % 3 - 1) * .1)).setPosition(x * H, (u ? .0470 : .0290) * H, (z + (u ? 0 : .003)) * H); M_.rigid(tooth(.0042 * H, l * H, st || Math.abs(i) === 2), u ? 'head' : 'jaw', REG.bone, m); }
    for (const s of [-1, 1]) M_.rigid(new THREE.SphereGeometry(.0128 * H, 28, 20), 'head', REG.eye, new THREE.Matrix4().makeTranslation(s * .0315 * H, .1190 * H, -.0770 * H)); }
  if (!st && !br || pl) { const hp = S.p.filter(q => q.b === 'head'), hy = P('head', [0, .11 * H, 0]).y; M_.add(surfaceNets(S, headBox, [.0115, .02, .035][lod], { prims: hp, cuts: S.cuts.filter(q => q.b === 'head'), grow: pl ? .013 : .0065, disp: pl ? (x, y, z) => (y > hy + .035 && y < hy + .055 ? -.004 : 0) - N3(x, y, z, 60, 1) * .003 : (x, y, z) => -Math.abs(N3(x * 3, y * .7, z * 3, 34, 4)) * .02 }), (x, y, z) => { const f = z - hd.z, e = (y - hy - (pl ? .012 : .024) - (f < -.02 ? (pl ? .012 : .03 + .012 * Math.cos(x * 60)) : -.050 * sstep(-.02, .05, f))) / .035; if (!pl && Math.abs(x) > .058 * H && y < hy + .034 * H && f < .036 * H) return null; return e < 0 ? null : [pl ? REG.gear : REG.hair, clamp(e), 0]; }, ['head']); }
  if (pl) { // hood, straps, pack, belt, pouches: rigid gear on the torso
    const gear = (g2, b, m, rg = REG.gear) => M_.rigid(g2, b, rg, m), T4 = (x, y, z, a = 0, b = 0, c = 0) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(a, b, c)).setPosition(x, y, z), pk = new Sculpt(rig), T = D.torso; pk.ell('chest', [0, .27, .2], [.15, .2, .085], .03); pk.ell('chest', [0, .16, .24], [.135, .12, .09], .04); pk.ell('chest', [0, .13, .315], [.1, .07, .04], .02); pk.cap('chest', [-.15, .5, .19], [.15, .5, .19], .055, .055, .02); for (const s of [-1, 1]) { pk.ell('chest', [s * .15, .15, .2], [.035, .07, .055], .015); for (let i = 0; i < 7; i++) { const a = (i / 7) * PI * .92, b = ((i + 1) / 7) * PI * .92, q = (t) => [s * (.098 + .012 * Math.sin(t)), .52 - .06 - .0 - (1 - Math.sin(t)) * .0 + (Math.sin(t) * .115 - .06), .12 - .0 - (1 - Math.cos(t)) * .125]; pk.cap('chest', q(a), q(b), .013, .013, .008); } pk.cap('chest', [s * .1, .43, -.132], [s * .125, .2, -.115], .013, .013, .008); pk.cap('chest', [s * .125, .2, -.115], [s * .16, .14, .1], .011, .011, .008); } const pm = new BodyMesh(S); const m = surfaceNets(pk, [-.24, P('chest', [0, .02, 0]).y, -.2, .24, P('chest', [0, .66, 0]).y, .42], [.011, .02, .035][lod], { cuts: [], disp: (x, y, z) => -(N3(x, y, z, 26, 1) * .006 + Math.max(0, .5 - Math.abs(((y * 9) % 1) - .5) * 14) * .003 + Math.max(0, .5 - Math.abs(Math.abs(x) - .07) * 90) * .004) }); const n0 = M_.p.length / 3, cz = P('chest', [0, 0, 0]).z; M_.add(m, () => [REG.gear, 1, 0], ['chest', 'torso']); for (let i = n0; i < M_.p.length / 3; i++) { const w = sstep(.1, .14, M_.p[i * 3 + 2] - cz); M_.si.splice(i * 4, 4, BONES.indexOf('chest'), BONES.indexOf('pack'), 0, 0); M_.sw.splice(i * 4, 4, 1 - w, w, 0, 0); }
    const bl = new THREE.TorusGeometry(.148, .02, 6, 26).scale(1, .78, 1).rotateX(PI / 2).scale(1, 1.4, 1); gear(bl, 'hips', T4(0, .075, .004)); for (const [x, z, a] of [[-.13, -.05, .7], [.13, -.05, -.7], [.09, .1, 2.7]]) gear(new THREE.BoxGeometry(.075, .09, .045, 2, 2, 2), 'hips', T4(x, .055, z, 0, a, 0)); gear(new THREE.CylinderGeometry(.02, .017, .1, 14).rotateX(PI / 2), 'chest', T4(-.152, .5, -.115), REG.metal); gear(new THREE.CylinderGeometry(.026, .024, .032, 14).rotateX(PI / 2), 'chest', T4(-.152, .5, -.168), REG.metal); }
  return M_.done();
}


/* ---- shelter survivors: Kowalski, Dr. Reyes, Tessa — built through the same SDF + fNets + BodyMesh pipeline as the player ---- */
const SURV_CFG = {
  arms: { sh: 1.06, ch: 1.12, ws: 1.10, hp: 1.02, ar: 1.06, lg: 1.06, nk: 1.16, gut: .026, jaw: 1.12, brow: 1.28, noseW: 1.16, noseL: 1.05, cheek: 1.02, chin: 1.10, lip: .92, fem: 0, sl: 1.0, handS: 1.04 },
  med:  { sh: 0.91, ch: 0.92, ws: 0.90, hp: 0.92, ar: 0.90, lg: 0.92, nk: 1.04, gut: .006, jaw: 0.95, brow: 1.04, noseW: 0.92, noseL: 1.12, cheek: 0.92, chin: 0.95, lip: .88, fem: 0, sl: 1.0, handS: 0.96 },
  gear: { sh: 0.74, ch: 0.82, ws: 0.74, hp: 1.00, ar: 0.74, lg: 0.88, nk: 0.86, gut: -.010, jaw: 0.86, brow: 0.40, noseW: 0.74, noseL: 0.66, cheek: 1.16, chin: 0.72, lip: 1.45, fem: 1, sl: .58, handS: 0.84 },
};
function sculptSurvivor(rig, cfg) {
  const D = rig.D, S = new Sculpt(rig), SD = [['L', -1], ['R', 1]], fem = cfg.fem;
  // body under the clothes: provides realistic anatomy & skin weights
  S.ell('hips', [0, .0, 0], [.150 * cfg.hp, .112, .102 * cfg.hp], .06);
  S.ell('torso', [0, .09, -cfg.gut * .4], [.136 * cfg.ws, .145, .096 * cfg.ws + Math.max(0, cfg.gut) * .7], .06);
  S.ell('chest', [0, .34, .004], [.158 * cfg.ch, .19, .112 * cfg.ch], .05);
  if (fem) for (const s of [-1, 1]) S.ell('chest', [s * .058, .325, -.072], [.058, .052, .048], .040);
  S.cap('chest', [-.132 * cfg.sh, .455, .01], [.132 * cfg.sh, .455, .01], .058 * cfg.ar, .058 * cfg.ar, .05);
  S.cap('chest', [0, .47, .022], [0, .59, .010], .058 * cfg.nk, .053 * cfg.nk, .05);
  S.cap('head', [0, -.05, .012], [0, .045, .010], .051 * cfg.nk, .054 * cfg.nk, .04, { nk: 1 });
  for (const s of [-1, 1]) S.cap('chest', [s * .012 * cfg.nk, .50, -.048], [s * .052 * cfg.nk, .635, .006], .010 * cfg.nk, .013 * cfg.nk, .02);
  // ---- sculpted living face (exact head-local eye anchor at ±.0315, .119, -.077)
  const E = (c, q, k, o) => S.ell('head', c, q, k, o), K = (a, b, r0, r1, k, o) => S.cap('head', a, b, r0, r1, k, o), J = (a, b, r0, r1, k, o) => S.cap('jaw', a, b, r0, r1, k, o);
  const hw = lerp(1, .94, fem), jw = cfg.jaw, br = cfg.brow, nw = cfg.noseW, nl = cfg.noseL, ck = cfg.cheek, ch = cfg.chin, lp = cfg.lip;
  E([0, .164, .016], [.0745 * hw, .0790, .0950 * hw], .03);
  E([0, .158, -.036], [.0580 * hw, .0460, .0460], .04);
  E([0, .098, -.026], [.0550 * hw, .0690, .0590], .04);
  E([0, .066, -.056], [.0380 * hw, .0310, .0390], .03);
  for (const s of [-1, 1]) {
    // brow ridge & zygomatic cheekbones
    K([s * .010, .1385, -.0860], [s * .034, .1415 + fem * .003, -.0845], .0080 * br, .0082 * br, .016);
    K([s * .034, .1415 + fem * .003, -.0845], [s * .056 * hw, .133, -.061], .0082 * br, .0072 * br, .016);
    E([s * .048 * hw, .095, -.062], [.0205 * ck, .0175 * ck, .0195 * ck], .022);
    E([s * .047 * jw, .063, -.050], [.0165 * (fem ? .95 : 1.05), .0240, .0225], .03);
    K([s * .052 * hw, .099, -.055], [s * .070 * hw, .107, -.010], .010 * ck, .007, .02);
    // ears: outer helix, lobe, inner concha cut
    E([s * .0750 * hw, .106, .018], [.0068, .0290 * (fem ? .92 : 1), .0172], .006, { rot: [.18, s * .42, s * .12] });
    E([s * .0725 * hw, .082, .008], [.0054, .0095, .007], .006);
    E([s * .0805 * hw, .109, .012], [.0042, .0175, .0090], .004, { late: 2, rot: [.18, s * .42, s * .12] });
    // carved eye sockets
    E([s * .0315, .1185, -.097], [.0186, .0118, .0222], .012, { cut: 1 });
  }
  // nose: bridge, tip, alar wings, carved nostrils, nasolabial folds
  K([0, .130, -.0870], [0, .098, -.1010 - (nl - 1) * .018], .0062 * nw, .0072 * nw, .014);
  K([0, .098, -.1010 - (nl - 1) * .018], [0, .0825, -.1105 - (nl - 1) * .028], .0074 * nw, .0094 * nw, .010);
  E([0, .0788, -.1090 - (nl - 1) * .026], [.0098 * nw, .0086, .0094 * nl], .008);
  for (const s of [-1, 1]) {
    E([s * .0120 * nw, .0765, -.0990], [.0068 * nw, .0068, .0094], .006);
    E([s * .0062 * nw, .0702, -.1038 - (nl - 1) * .018], [.0033 * nw, .0038, .0052], .003, { late: 2 });
    K([s * .0170 * nw, .073, -.0980], [s * .031, .047, -.0860], .0013 * (1.2 - fem * .4), .0014 * (1.2 - fem * .4), .010, { late: 2 });
  }
  // jawline & chin
  for (const s of [-1, 1]) {
    J([s * .056 * jw, .070, .004], [s * .052 * jw, .030, -.004], .0118 * jw, .0140 * jw, .02);
    J([s * .052 * jw, .030, -.004], [s * .021 * ch, .002, -.071], .0140 * jw, .0134 * ch, .02);
  }
  J([-.012 * ch, .001, -.0770], [.012 * ch, .001, -.0770], .0140 * ch, .0140 * ch, .016);
  S.ell('jaw', [0, .012, -.036], [.039 * jw, .020, .043], .03);
  // sculpted upper & lower eyelids wrapping the eyeballs (relaxed tired half-lid)
  for (const s of [-1, 1]) {
    const ex = s * .0315;
    E([ex, .1200, -.0770], [.0162, .0148, .0150], .006, { late: 1 });
    E([ex, .1182, -.0935], [.0125, .0034, .0126], .0020, { late: 2, rot: [0, 0, s * (fem ? .05 : .02)] });
    K([s * .019, .1252, -.0890], [s * .045, .1252, -.0790], .0011, .0011, .004, { late: 2 });
    if (!fem) K([s * .020, .1060, -.0885], [s * .043, .1062, -.0790], .0012, .0012, .005, { late: 2 });
  }
  // sculpted lips & parting line
  for (const s of [-1, 1]) {
    K([0, .0482, -.0975], [s * .012, .0489, -.0945], .0037 * lp, .0035 * lp, .006, { late: 1 });
    K([s * .012, .0489, -.0945], [s * .0240, .0430, -.0830], .0035 * lp, .0016, .006, { late: 1 });
    J([0, .0365, -.0955], [s * .012, .0370, -.0925], .0045 * lp, .0041 * lp, .006, { late: 1 });
    J([s * .012, .0370, -.0925], [s * .0232, .0415, -.0830], .0039 * lp, .0016, .006, { late: 1 });
    K([0, .0428, -.1038], [s * .0252, .0425, -.0855], .0011, .0010, .003, { late: 2 });
  }
  // ---- limbs & articulated 5-finger hands (same finger sculpt as player!)
  for (const [q, s] of SD) {
    const U = 'ua' + q, F = 'fa' + q, W = 'hd' + q, G = 'fg' + q, X = -s, Q = 'th' + q, N = 'sh' + q, O = 'ft' + q, ar = cfg.ar, lg = cfg.lg, hs = cfg.handS;
    S.ell(U, [0, -.03, 0], [.048 * ar, .074, .053 * ar], .05);
    S.cap(U, [0, 0, 0], [0, -D.ua, 0], .044 * ar, .037 * ar, .035);
    S.cap(F, [0, 0, 0], [0, -D.fa, 0], .037 * ar, .026 * ar, .03);
    S.cap(W, [0, .035, 0], [0, -.015, 0], .0265 * hs, .0255 * hs, .02);
    S.ell(W, [X * .002, -.050, .001], [.0168 * hs, .046 * hs, .040 * hs], .018);
    S.ell(W, [X * .013, -.036, -.025], [.0150 * hs, .027 * hs, .017 * hs], .016);
    const cl = .44;
    for (let i = 0; i < 4; i++) {
      const z = (i - 1.5) * .0190 * hs, L = [.031, .036, .034, .027][i] * hs, rr = [.0092, .0096, .0093, .0084][i] * hs;
      S.cap(W, [s * .006, -.03, z * .8], [s * .005, -.084 * hs, z], .0082 * hs, .0086 * hs, .007);
      let p = [0, 0, z], an = cl * .5;
      S.ell(G, [s * .003, 0, z], [rr * 1.12, rr * 1.15, rr * 1.03], .004);
      for (let j = 0; j < 3; j++) {
        const l = L * [1.05, .8, .62][j], n = [p[0] + X * Math.sin(an) * l, p[1] - Math.cos(an) * l, p[2] + (i - 1.5) * .0018];
        S.cap(G, p, n, rr * (1 - j * .06), rr * (.95 - j * .06), .004);
        if (j < 2) S.ell(G, n, [rr * .98, rr * 1.02, rr * .98], .003);
        p = n; an += cl * (1 + ((i * 7 + j * 3) % 5) * .08);
      }
    }
    S.cap(W, [X * .012, -.022, -.034 * hs], [X * .024, -.050 * hs, -.055 * hs], .0140 * hs, .0110 * hs, .014);
    S.cap(W, [X * .024, -.050 * hs, -.055 * hs], [X * .031, -.079 * hs, -.056 * hs], .0108 * hs, .0084 * hs, .006);
    S.cap(Q, [0, .01, 0], [0, -D.th, 0], .080 * lg, .051 * lg, .05);
    S.cap(N, [0, 0, 0], [0, -D.shin, 0], .047 * lg, .033 * lg, .035);
    S.cap(O, [0, -.02, .02], [0, -.045, -.10], .035 * lg, .029 * lg, .03);
  }
  S.wounds = []; return S;
}
function buildSurvivor(id, lod = 0) {
  const cfg = SURV_CFG[id], rig = new Rig('player'); rig.bindPose();
  const D = rig.D, S = sculptSurvivor(rig, cfg), M_ = fWeights(new BodyMesh(S)), P = (b, v) => S.w(b, v), N3 = (x, y, z, f, a) => lump(x * f + a, y * f, z * f) - .5, fine = lod < 2, SD = [['L', -1], ['R', 1]], Z = (a, b, c) => [a, b, c][lod];
  const y0 = P('torso', [0, 0, 0]).y, hd = P('head', [0, 0, 0]), W = P('hdR', [0, 0, 0]).x + .12, seed = id === 'arms' ? 11 : id === 'med' ? 23 : 37;
  const arm = SD.map(([q, s]) => ({ s, a: P('ua' + q, [0, 0, 0]), d: P('ua' + q, [0, -1, 0]).sub(P('ua' + q, [0, 0, 0])) }));
  const leg = SD.map(([q, s]) => ({ s, a: P('th' + q, [0, 0, 0]), d: P('th' + q, [0, -1, 0]).sub(P('th' + q, [0, 0, 0])) }));
  const along = (l, x, y) => (x - l.a.x) * l.d.x + (y - l.a.y) * l.d.y, axX = (l, x, y, t) => (x - l.a.x - l.d.x * t) * -l.d.y + (y - l.a.y - l.d.y * t) * l.d.x;
  const ribbon = (field, L, w, h, reg, only, off = 0) => {
    const pts = L.map(({ p, d }) => { let r = .32, v = 1; for (; r > 0; r -= .006) { v = field(p.x + d.x * r, p.y + d.y * r, p.z + d.z * r); if (v < off) break; } const f = (r) => field(p.x + d.x * r, p.y + d.y * r, p.z + d.z * r); let a = r, b = r + .006; for (let i = 0; i < 6; i++) { const m = (a + b) / 2; f(m) < off ? a = m : b = m; } return p.clone().addScaledVector(d, a); });
    for (let k = 0; k < 2; k++) for (let i = 1; i < pts.length - 1; i++) pts[i].lerp(pts[i - 1].clone().add(pts[i + 1]).multiplyScalar(.5), .35);
    const e = .006, st = M_.p.length / 3, prof = [[-1, -.5], [-.94, .75], [-.5, 1], [.5, 1], [.94, .75], [1, -.5]], pn = [[-1, 0], [-.6, .8], [0, 1], [0, 1], [.6, .8], [1, 0]];
    pts.forEach((c, i) => { const n = new V3(field(c.x + e, c.y, c.z) - field(c.x - e, c.y, c.z), field(c.x, c.y + e, c.z) - field(c.x, c.y - e, c.z), field(c.x, c.y, c.z + e) - field(c.x, c.y, c.z - e)).normalize(), t = pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize(), b = t.clone().cross(n).normalize(); n.crossVectors(b, t).normalize(); const ww = typeof w === 'function' ? w(i / (pts.length - 1)) : w; prof.forEach(([u, v], j) => { const x = c.clone().addScaledVector(b, u * ww).addScaledVector(n, v * h + .001), nn = b.clone().multiplyScalar(pn[j][0]).addScaledVector(n, pn[j][1]).normalize(); M_.p.push(x.x, x.y, x.z); M_.n.push(nn.x, nn.y, nn.z); M_.r.push(reg, Math.abs(u), 1, 0); M_.weights(x.x, x.y, x.z, only); }); if (i) for (let j = 0; j < 5; j++) { const a = st + (i - 1) * 6 + j, d2 = st + i * 6 + j; M_.ix.push(a, a + 1, d2, a + 1, d2 + 1, d2); } }); return pts;
  };
  const gear = (g, b, reg, m, hem = 1) => { const st = M_.p.length / 3; M_.rigid(g, b, reg, m); for (let i = st; i < M_.p.length / 3; i++) M_.r[i * 4 + 1] = hem; };
  const T4 = (x, y, z, a = 0, b = 0, c = 0) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(a, b, c)).setPosition(x, y, z);

  // ---- 1. HEAD, NECK, EYES, VOLUMETRIC EYEBROWS
  const neckColY = P('chest', [0, .485, 0]).y;
  M_.add(fNets(S, [-.105, neckColY - .02, hd.z - .145, .105, hd.y + .275, hd.z + .145], Z(.0066, .016, .034)), (x, y, z) => {
    if (y > hd.y + .25) return null;
    if (id === 'arms' && y > hd.y + .146 - (z - hd.z) * .26) return null; // hidden under cap
    return [REG.skin, 1, 0];
  }, ['head', 'jaw', 'chest']);
  if (fine) {
    for (const s of [-1, 1]) M_.rigid(new THREE.SphereGeometry(.0126, lod ? 10 : 18, lod ? 7 : 12), 'head', REG.eye, new THREE.Matrix4().makeTranslation(s * .0315, .1190, -.0770));
    // subtle sculpted volumetric eyebrows sitting cleanly on the brow ridge
    const bw = new Sculpt(rig), bt = cfg.fem ? .0028 : .0046;
    for (const s of [-1, 1]) sChain(bw, 'head', [[s * .012, .137 + cfg.fem * .002, -.092], [s * .032, .142 + cfg.fem * .004, -.089], [s * .051, .136 + cfg.fem * .001, -.072]], [bt, bt * .95, bt * .65], .004);
    M_.add(fNets(bw, [-.075, hd.y + .12, hd.z - .115, .075, hd.y + .164, hd.z - .05], Z(.0052, .010)), () => [REG.hair, .8, 0], ['head']);
  }

  // ---- 2. UNIQUE HAIR, BEARD & HEADGEAR
  // Hair follows the skull sculpt, a few millimetres outside it, and is trimmed along a real hairline: up over the forehead, round the ears, down to the nape.
  const hairCap = (front, temple, nape, th, comb) => {
    const HC = new Sculpt(rig), w = lerp(1, .94, cfg.fem), line = (x, z) => { const f = z - hd.z, a = Math.abs(x), k1 = sstep(-.062, -.030, f), k2 = sstep(.020, .052, f); return lerp(lerp(front - temple * sstep(.012, .055, a), .128, k1), nape, k2) + N3(x, 0, z, 60, 3) * .006; };
    HC.ell('head', [0, .164, .016], [.0745 * w + th, .0790 + th, .0950 * w + th], .03); HC.ell('head', [0, .158, -.036], [.0580 * w + th, .0460 + th, .0460 + th], .04); HC.ell('head', [0, .100, .040], [.058 * w + th, .062, .052 + th], .04);
    M_.add(fNets(HC, [-.115, hd.y + nape - .02, hd.z - .115, .115, hd.y + .275, hd.z + .135], Z(.0066, .016, .034), { cuts: [sTrim((x, y, z) => y - hd.y - line(x, z), .004)], disp: (x, y, z) => { const q = comb(x, y - hd.y, z - hd.z); return -(Math.abs(Math.sin(q + N3(x, y, z, 26, 5) * 2.4)) * .0019 + N3(x, y, z, 30, 9) * .0016); } }), (x, y, z) => y < hd.y + line(x, z) - .004 ? null : [REG.hair, .85, 0], ['head']);
  };
  if (id === 'arms') {
    // Kowalski: fuller short grey-brown beard hugging jaw, cheeks & chin + natural moustache
    const BD = new Sculpt(rig), jw = cfg.jaw, cn = cfg.chin;
    for (const s of [-1, 1]) {
      BD.cap('jaw', [s * .060 * jw, .092, .004], [s * .053 * jw, .030, -.006], .0135, .0195, .020);
      BD.cap('jaw', [s * .053 * jw, .030, -.006], [s * .021 * cn, -.002, -.072], .0195, .0195, .022);
      BD.ell('jaw', [s * .037, .030, -.060], [.020, .022, .020], .018);
      BD.cap('head', [s * .003, .058, -.1015], [s * .029, .046, -.088], .0085, .0070, .008);
    }
    BD.ell('jaw', [0, -.012, -.074], [.030, .024, .024], .020);
    BD.ell('jaw', [0, .018, -.082], [.014, .012, .013], .012);
    M_.add(fNets(BD, [-.105, hd.y - .055, hd.z - .14, .105, hd.y + .115, hd.z + .035], Z(.0078, .015), { disp: (x, y, z) => -(Math.abs(Math.sin((x * 190 + z * 120) + N3(x, y, z, 38, 3) * 4)) * .0011 + N3(x, y, z, 32, 7) * .0011) }), (x, y, z) => (y > hd.y + .038 && y < hd.y + .051 && Math.abs(x) < .024 && z < hd.z - .078) ? null : [REG.hair, .75, 0], ['jaw', 'head']);
    // Tight close-cropped greying hair hugging sides & nape under the cap
    const HR = new Sculpt(rig);
    for (const s of [-1, 1]) HR.ell('head', [s * .068, .128, .022], [.012, .030, .034], .02);
    HR.ell('head', [0, .112, .068], [.062, .034, .026], .022);
    M_.add(fNets(HR, [-.10, hd.y + .06, hd.z - .04, .10, hd.y + .18, hd.z + .115], Z(.0095, .019), { disp: (x, y, z) => -(Math.abs(Math.sin(Math.atan2(x, z) * 32)) * .0010 + N3(x, y, z, 28, 2) * .0014) }), () => [REG.hair, .85, 0], ['head']);
    // Snug low-profile peaked patrol cap with naturally downward-curved visor bill
    const capLine = (z) => hd.y + .142 - (z - hd.z) * .26;
    const CP = new Sculpt(rig);
    CP.ell('head', [0, .174, .014], [.080, .060, .099], .032);
    CP.ell('head', [0, .198, .018], [.074, .036, .089], .038);
    CP.ell('head', [0, .150, .008], [.081, .018, .099], .014);
    M_.add(fNets(CP, [-.112, hd.y + .09, hd.z - .13, .112, hd.y + .265, hd.z + .14], Z(.0098, .020, .034), { cuts: [sTrim((x, y, z) => y - capLine(z))], disp: (x, y, z) => { const e = y - capLine(z); return -(e < .022 ? .0024 * sstep(.016, .022, e) : 0) - ridge(x * 16, y * 16, z * 16, 2) * .0020; } }), (x, y, z) => y < capLine(z) - .01 ? null : [11, y - capLine(z) < .022 ? .3 : 1, 0], ['head']);
    // Curved peaked visor bill angled gently downward to shade his brows
    const bill = new THREE.BoxGeometry(.140, .009, .084, 12, 1, 6);
    { const p = bill.attributes.position; for (let i = 0; i < p.count; i++) { const bx = p.getX(i), bz = p.getZ(i), f = clamp((.042 - bz) / .084, 0, 1); p.setY(i, p.getY(i) - bx * bx * 3.0 - f * .022); p.setZ(i, bz - (1 - Math.abs(bx) / .078) * .018 * f); } bill.computeVertexNormals(); }
    gear(bill, 'head', 11, T4(0, .154, -.100, -.12, 0, 0), .5);
    gear(new THREE.BoxGeometry(.036, .020, .005), 'head', 16, T4(0, .184, -.088, -.26, 0, 0), .5);
  } else if (id === 'med') {
    // Dr. Reyes: neat short greying hair hugging the skull naturally (no protruding wig!)
    hairCap(.212, -.010, .030, .0070, (x, y, z) => x * 210 + z * 40);
    // Neat trimmed greying moustache (subtle real volume, no deep grooves!)
    const MS = new Sculpt(rig);
    for (const s of [-1, 1]) MS.cap('head', [s * .003, .0585, -.0995], [s * .0225, .0525, -.0895], .0050, .0036, .006);
    M_.add(fNets(MS, [-.04, hd.y + .035, hd.z - .118, .04, hd.y + .075, hd.z - .065], Z(.0046, .010), { disp: (x, y, z) => -(Math.abs(Math.sin(x * 360)) * .0006) }), () => [REG.hair, .85, 0], ['head']);
    // Thin dark wire-frame reading glasses (rims, nose bridge, temple arms over ears)
    for (const s of [-1, 1]) {
      const rim = new THREE.TorusGeometry(.0195, .0018, 6, 20); rim.scale(1.22, .84, 1);
      gear(rim, 'head', REG.metal, T4(s * .0335, .1185, -.099, 0, s * -.08, 0), .8);
      gear(new THREE.BoxGeometry(.0022, .0024, .118), 'head', REG.metal, T4(s * .0565, .123, -.042, -.03, -s * .14, 0), .8);
    }
    gear(new THREE.BoxGeometry(.020, .0024, .0024), 'head', REG.metal, T4(0, .122, -.101), .8);
  } else {
    // Tessa: tied-back hair hugging occiput & nape cleanly, snug low bun + natural ponytail + headlamp
    const HR = new Sculpt(rig);
    hairCap(.192, .004, .018, .0095, (x, y, z) => Math.atan2(x, .20 - y) * 40);
    HR.ell('head', [0, .106, .098], [.040, .038, .042], .022); // snug low bun
    sChain(HR, 'head', [[0, .100, .110], [.003, .042, .122], [.006, -.018, .118]], [.024, .021, .013], .014);
    for (const s of [-1, 1]) {
      // loose locks that fall from a centre parting and frame the face
      sChain(HR, 'head', [[s * .006, .215, -.076], [s * .034, .200, -.086], [s * .058, .168, -.074], [s * .070, .128, -.058], [s * .071, .088, -.050], [s * .064, .046, -.052]], [.0075, .0105, .0105, .0092, .0072, .0024], .008);
      sChain(HR, 'head', [[s * .066, .180, -.040], [s * .077, .130, -.026], [s * .074, .080, -.022], [s * .068, .036, -.030]], [.0090, .0085, .0062, .0020], .007);
    }
    M_.add(fNets(HR, [-.105, hd.y - .04, hd.z - .115, .105, hd.y + .265, hd.z + .165], Z(.0092, .018, .034), { disp: (x, y, z) => -(Math.abs(Math.sin(Math.atan2(x, z) * 32 + y * 16 + N3(x, y, z, 24, 4) * 2.5)) * .0013 + N3(x, y, z, 28, 8) * .0011) }), () => { return [REG.hair, .9, 0]; }, ['head']);
    gear(new THREE.TorusGeometry(.029, .006, 6, 14).rotateX(PI / 2), 'head', 12, T4(0, .106, .086, .55, 0, 0), .8);
    gear(new THREE.TorusGeometry(.080, .0065, 6, 26).rotateX(PI / 2).scale(.96, 1, 1.15), 'head', 10, T4(0, .186, .010, .16, 0, 0), .8);
    gear(new THREE.BoxGeometry(.042, .022, .020), 'head', 9, T4(0, .202, -.088, .10, 0, 0), .8);
    gear(new THREE.CylinderGeometry(.0085, .0085, .006, 12).rotateX(PI / 2), 'head', 16, T4(0, .202, -.099, .10, 0, 0), .85);
  }

  // ---- 3. INNER SHIRT / SCRUBS / TEE (for open garments on Reyes & Tessa)
  if (id === 'med' || id === 'gear') {
    const IN = new Sculpt(rig);
    IN.ell('chest', [0, .335, .006], [.158 * cfg.ch, .195, .116 * cfg.ch], .05);
    IN.ell('torso', [0, .10, .002], [.140 * cfg.ws, .16, .102 * cfg.ws], .06);
    IN.ell('hips', [0, -.02, .004], [.150 * cfg.hp, .10, .106 * cfg.hp], .05);
    if (cfg.fem) for (const s of [-1, 1]) IN.ell('chest', [s * .060, .325, -.074], [.060, .054, .050], .040);
    const inBot = P('hips', [0, -.08, 0]).y, inTop = P('chest', [0, .505, 0]).y;
    M_.add(fNets(IN, [-.22, inBot - .02, -.18, .22, inTop + .04, .16], Z(.0165, .034, .056), {
      cuts: [sTrim((x, y, z) => inTop - .02 + (z < -.02 ? -Math.max(0, .065 - Math.abs(x)) * 1.1 : .02) - y)],
      disp: (x, y, z) => fine ? -(Math.sin((y - y0) * 95 + N3(x, y, z, 9, seed) * 6) * .0030 + ridge(x * 10, (y - y0) * 9, z * 10, 2) * .0035) : 0,
    }), (x, y) => y < inBot - .015 ? null : [13, 1, 0], ['hips', 'torso', 'chest']);
  }

  // ---- 4. OUTER JACKET / LAB COAT / OPEN WORK JACKET (real cloth folds, thickness & hems!)
  const C = new Sculpt(rig), slLen = cfg.sl, cuff = slLen < .9 ? D.ua + D.fa * .36 : D.ua + D.fa + .004;
  const hemOff = id === 'med' ? -.40 : id === 'gear' ? -.115 : -.125;
  const col = P('chest', [0, .565, 0]).y, hem = P('hips', [0, hemOff, 0]).y;
  C.ell('chest', [0, .335, .006], [.176 * cfg.ch, .205, .132 * cfg.ch], .05);
  C.ell('chest', [0, .40, .042], [.148 * cfg.ch, .10, .094 * cfg.ch], .05);
  C.ell('torso', [0, .115, .002], [.158 * cfg.ws, .17, .122 * cfg.ws + Math.max(0, cfg.gut) * .65], .06);
  C.ell('hips', [0, -.045, -.004], [.166 * cfg.hp, .148, .118 * cfg.hp], .06);
  if (id === 'med') {
    // Knee-length flaring lab coat skirt (separate lower cloth draping smoothly past thighs)
    C.cap('hips', [0, -.05, .004], [0, -.40, .010], .170 * cfg.hp, .202 * cfg.hp, .055);
    for (const s of [-1, 1]) C.cap('hips', [s * .09, -.08, -.035], [s * .112, -.39, -.042], .084 * cfg.hp, .098 * cfg.hp, .04);
  } else {
    for (const s of [-1, 1]) C.ell('hips', [s * .068 * cfg.hp, -.090, .028], [.092 * cfg.hp, .096, .076 * cfg.hp], .05);
    C.cap('hips', [-.062 * cfg.hp, -.12, -.002], [.062 * cfg.hp, -.12, -.002], .108 * cfg.hp, .108 * cfg.hp, .05);
  }
  if (cfg.fem) for (const s of [-1, 1]) C.ell('chest', [s * .062, .325, -.074], [.064, .058, .056], .042);
  for (const [q, s] of SD) {
    const ar = cfg.ar;
    C.cap('chest', [s * .06 * cfg.sh, .456, .012], [s * .172 * cfg.sh, .432, .012], .058 * ar, .054 * ar, .055);
    C.cap('chest', [s * .150 * cfg.sh, .468, .016], [s * .040 * cfg.nk, .556, .020], .030 * ar, .048, .055);
    C.ell('ua' + q, [-s * .006, -.052, .002], [.054 * ar, .084, .058 * ar], .052);
    C.cap('ua' + q, [0, -.02, 0], [0, -D.ua, 0], .054 * ar, .048 * ar, .04);
    C.ell('ua' + q, [0, -D.ua, .012], [.046 * ar, .053, .046 * ar], .03);
    if (slLen > .9) {
      C.cap('fa' + q, [0, 0, 0], [0, -D.fa + .02, 0], .048 * ar, .038 * ar, .03);
      C.ell('fa' + q, [0, -D.fa + .030, 0], [.041 * ar, .024, .041 * ar], .015);
    } else {
      // Rolled-up work sleeve cuff for Tessa
      C.cap('fa' + q, [0, 0, 0], [0, -D.fa * .36, 0], .047 * ar, .042 * ar, .03);
      C.ell('fa' + q, [0, -D.fa * .35, 0], [.048 * ar, .026, .048 * ar], .014);
    }
  }
  // Open front cuts (creates REAL thick rounded cloth front edges — never painted color patches!)
  const cuts = [sTrim((x, y) => y - hem), sTrim((x, y) => Math.abs(x) > .24 ? cuff - along(arm[x > 0 ? 1 : 0], x, y) : 1), sTrim((x, y, z) => Math.abs(x) < .11 ? col - .03 + z * .25 - y : 1)];
  if (id === 'med' || id === 'gear') {
    const gapW = id === 'med' ? .068 : .062;
    C.cuts.push({ b: 'chest', k: .006, cx: 0, cy: (hem + col) * .5, cz: -.12, R: 1.5, f: (x, y, z) => {
      const openW = gapW + sstep(y0 + .16, y0 + .46, y) * .022 + (id === 'med' ? sstep(y0, y0 - .42, y) * .028 : .004);
      const ax = Math.abs(x) - openW, az = z + .025;
      return Math.max(ax, az);
    } });
  }
  const crease = (x, y, z) => {
    let d = 0; const l = arm[x > 0 ? 1 : 0], t = along(l, x, y), sl = sstep(.0, .09, t) * sstep(.17, .24, Math.abs(x));
    if (sl > 0) { const r = axX(l, x, y, t), a = Math.atan2(z, r), el = Math.exp(-(((t - D.ua) / .062) ** 2)), wr = Math.exp(-(((t - cuff + .055) / .045) ** 2)), up = Math.exp(-(((t - .10) / .06) ** 2)), tw = t + a * .012; d += sl * (Math.pow(.5 + .5 * Math.sin(tw * 165 + N3(x, y, z, 11, seed) * 9), 2) * (.0088 * el * (z < .02 ? 1 : .5) + .0075 * wr + .0042 * up) + ridge(t * 13 + a * .8, a * .9 + seed, z * 6, 3) * .0062); }
    const bd = 1 - sl; if (bd > 0) { const v = y - y0, wst = Math.exp(-(((v - .115) / .075) ** 2)), a = Math.atan2(x, -z), pit = Math.exp(-(((v - .36) / .10) ** 2)) * sstep(.09, .16, Math.abs(x)); d += bd * (Math.pow(.5 + .5 * Math.sin(v * 112 + Math.abs(x) * 30 + N3(x, y, z, 7, seed + 3) * 10), 2) * .0105 * wst + Math.pow(.5 + .5 * Math.sin((v - Math.abs(x) * 1.15) * 92 + N3(x, y, z, 8, seed) * 7), 2) * .0072 * pit + ridge(x * 8 + v * 3, v * 6 - Math.abs(x) * 5, z * 8, 3) * .0085 + Math.sin(a * (id === 'med' ? 11 : 8) + N3(x, y, z, 5, seed) * 5) * (id === 'med' ? .0085 : .0045) * sstep(.05, hem - y0, v)); if (id === 'arms') d -= .014 * Math.exp(-(((v - .085) / .024) ** 2)); }
    return d;
  };
  const pock = (x, y, z) => {
    if (z > -.03 || id === 'med') return 0;
    const v = y - y0, u = Math.abs(x), b = (cx, cy, hx, hy) => sstep(.004, -.004, Math.max(Math.abs(u - cx) - hx, Math.abs(v - cy) - hy));
    if (id === 'arms') return .006 * b(.086, .345, .048, .056) + .0035 * b(.086, .386, .050, .018) + .008 * b(.102, .005, .056, .062) + .0045 * b(0, .20, .017, .40);
    return .006 * b(.105, .012, .048, .056) + .003 * b(.105, .050, .050, .016);
  };
  const jm = fNets(C, [-W, hem - .03, -.24, W, col + .06, .24], Z(.0176, .034, .056), { grow: .004, cuts: [...cuts, ...C.cuts], disp: (x, y, z) => fine ? -crease(x, y, z) * (lod ? .7 : 1) - pock(x, y, z) + .004 : 0 });
  const trunk = C.p.filter(q => ['chest', 'torso', 'hips'].includes(q.b));
  const jf = (x, y, z) => S.eval(trunk, [], x, y, z, .004, 1) + (Math.abs(x) < .19 ? -crease(x, y, z) - pock(x, y, z) + .004 : 0);
  M_.add(jm, (x, y, z) => {
    if (y < hem - .025) return null;
    if (id === 'gear') { const l = arm[x > 0 ? 1 : 0], t = along(l, x, y); if (Math.abs(x) > .24 && t > cuff - .044) return [12, .4, 0]; } // rolled cuff lining
    const nearHem = clamp((y - hem) / .07, 0, 1);
    return [REG.shirt, nearHem < .95 ? nearHem * .95 : 1, 0];
  }, ['hips', 'torso', 'chest', 'uaL', 'uaR', 'faL', 'faR', 'thL', 'thR']);

  // Real sculpted folded collar & lapels standing off the chest
  {
    const CL = new Sculpt(rig);
    if (id === 'arms') {
      sChain(CL, 'chest', [[-.052, .475, -.092], [-.082, .512, -.056], [-.090, .534, .002], [-.068, .544, .062], [0, .542, .088], [.068, .544, .062], [.090, .534, .002], [.082, .512, -.056], [.052, .475, -.092]], [.016, .018, .022, .024, .026, .024, .022, .018, .016], .010);
    } else if (id === 'med') {
      // Crisp notched lab coat collar & long folded open lapels framing the teal scrubs!
      sChain(CL, 'chest', [[-.074, .210, -.120], [-.082, .355, -.118], [-.086, .462, -.084], [-.078, .524, -.016], [-.050, .536, .060], [0, .534, .078], [.050, .536, .060], [.078, .524, -.016], [.086, .462, -.084], [.082, .355, -.118], [.074, .210, -.120]], [.009, .014, .018, .018, .018, .020, .018, .018, .018, .014, .009], .008);
      for (const s of [-1, 1]) sBox(CL, 'chest', [s * .092, .400, -.114], [.024, .064, .010], .006, .008, { rot: [.06, s * .34, -s * .26] });
    } else {
      // Open folded work jacket collar
      sChain(CL, 'chest', [[-.068, .395, -.100], [-.078, .472, -.068], [-.074, .512, -.004], [-.052, .524, .050], [0, .522, .068], [.052, .524, .050], [.074, .512, -.004], [.078, .472, -.068], [.068, .395, -.100]], [.010, .014, .016, .017, .018, .017, .016, .014, .010], .009);
    }
    M_.add(fNets(CL, [-.16, y0 + .16, -.16, .16, y0 + .59, .15], Z(.0135, .026, .042)), () => [id === 'arms' ? 12 : REG.shirt, .55, 0], ['chest']);
  }

  // ---- 5. TROUSERS (bloused into boots)
  const L = new Sculpt(rig); L.ell('hips', [0, -.035, .004], [.152 * cfg.hp, .125, .114 * cfg.hp], .05);
  for (const [q, s] of SD) {
    const lg = cfg.lg;
    L.ell('hips', [s * .066 * cfg.hp, -.075, .050], [.078 * cfg.hp, .088, .070 * cfg.hp], .04);
    L.cap('th' + q, [0, -.01, 0], [0, -D.th, 0], .088 * lg, .066 * lg, .045);
    L.ell('th' + q, [0, -D.th, -.012], [.062 * lg, .068, .060 * lg], .03);
    L.cap('sh' + q, [0, 0, 0], [0, -.150, .006], .064 * lg, .062 * lg, .03);
    L.ell('sh' + q, [0, -.168, .004], [.066 * lg, .044, .068 * lg], .02);
    if (id === 'arms') {
      sBox(L, 'th' + q, [s * .082 * lg, -.235, .008], [.019, .078, .060], .012, .010, { rot: [0, 0, s * .03] });
      sBox(L, 'th' + q, [s * .086 * lg, -.172, .008], [.020, .019, .064], .008, .003, { rot: [0, 0, s * .03] });
    }
  }
  const bt = .230;
  M_.add(fNets(L, [-.36, P('shL', [0, -bt - .03, 0]).y, -.22, .36, y0 + .02, .22], Z(.0178, .035, .056), {
    cuts: [sTrim((x, y) => D.th + bt - along(leg[x > 0 ? 1 : 0], x, y))],
    disp: (x, y, z) => { if (!fine) return 0; const l = leg[x > 0 ? 1 : 0], t = along(l, x, y), a = Math.atan2(z, axX(l, x, y, t)), kn = Math.exp(-(((t - D.th) / .068) ** 2)), bl = Math.exp(-(((t - D.th - .165) / .052) ** 2)), gr = Math.exp(-(((t - .02) / .07) ** 2)); return -(Math.pow(.5 + .5 * Math.sin(t * 130 + Math.cos(a) * 1.4 + N3(x, y, z, 9, seed) * 9), 2) * (.012 * kn * (z > -.01 ? 1 : .6) + .0115 * bl + .0058 * gr) + ridge(t * 9 + a * .6, a * 1.1 + (x > 0 ? 9 : 3), y * 4, 3) * .0090) + .004 + .013 * sstep(D.th + bt - .035, D.th + bt - .002, t); },
  }), (x, y, z) => { const l = leg[x > 0 ? 1 : 0]; return y > (id === 'med' ? P('hips', [0, .02, 0]).y : hem + .06) || along(l, x, y) > D.th + bt + .03 ? null : [REG.pants, 1, 0]; }, ['hips', 'thL', 'thR', 'shL', 'shR']);

  // ---- 6. BOOTS & LACES (same sculpted boots & ribbons as player!)
  for (const [q, s] of SD) {
    const B = new Sculpt(rig), O = 'ft' + q, N = 'sh' + q, sh = D.shin, lg = cfg.lg;
    B.cap(N, [0, -sh + .200, .004], [0, -sh + .05, .006], .051 * lg, .044 * lg, .02);
    B.ell(N, [0, -sh + .198, .004], [.054 * lg, .012, .054 * lg], .008);
    B.ell(O, [0, -.026, .032], [.036 * lg, .048, .041 * lg], .02);
    B.cap(O, [0, -.008, -.012], [s * .002, -.032, -.090], .039 * lg, .031 * lg, .03);
    B.ell(O, [s * .004, -.036, -.122], [.043 * lg, .029, .043 * lg], .015);
    const inv = rig[O].matrixWorld.clone().invert(), v = new V3(), loc = (x, y, z) => v.set(x, y, z).applyMatrix4(inv), c = P(O, [0, .06, -.04]);
    const so = [[s * .002, .040, .035 * lg], [s * .006, -.092, .043 * lg], [s * .002, -.136, .035 * lg]];
    const slab = (X, Zz) => { let d = 9; for (let i = 0; i < 2; i++) { const [ax, az, ar] = so[i], [bx, bz, br] = so[i + 1], dx = bx - ax, dz = bz - az, t = clamp(((X - ax) * dx + (Zz - az) * dz) / (dx * dx + dz * dz)); d = Math.min(d, Math.hypot(X - ax - dx * t, Zz - az - dz * t) - lerp(ar, br, t)); } return d; };
    B.p.push({ b: O, k: .004, cx: c.x, cy: c.y - .12, cz: c.z, R: .16, f: (x, y, z) => { const p = loc(x, y, z), d = slab(p.x, p.z) - .004, h = Math.abs(p.y + .0655) - .0095; return Math.min(Math.max(d, h), 0) + Math.hypot(Math.max(d, 0), Math.max(h, 0)) - .001; } });
    const bm = fNets(B, [c.x - .10, c.y - .15, c.z - .165, c.x + .10, c.y + .20, c.z + .15], Z(.0145, .028, .042), { disp: (x, y, z) => { const p = loc(x, y, z); return fine && p.y > -.04 ? -(Math.pow(.5 + .5 * Math.sin((p.y - p.z * .9) * 185), 2) * .0032 * Math.exp(-(((p.y + p.z * .3 - .015) / .035) ** 2))) + .0008 : 0; } });
    M_.add(bm, (x, y, z) => { const p = loc(x, y, z); return p.y > .206 ? null : [p.y < -.0545 ? 4 : 3, p.z < -.112 ? .4 : 1, 0]; }, [O, N]);
    if (fine && !lod) {
      const bf = bm.field, dir = (b, d) => P(b, d).sub(P(b, [0, 0, 0])).normalize();
      for (let i = 0; i < 6; i++) for (const e of [-1, 1]) {
        const Ls = []; for (let j = 0; j <= 4; j++) { const u = j / 4 * 2 - 1; const y = -sh + .055 + i * .026 + e * u * .009; Ls.push({ p: P(N, [0, y, 0]), d: dir(N, [u * .44, 0, -1]) }); }
        ribbon(bf, Ls, .0024, .0024, 14, [O, N]);
      }
    }
  }

  // ---- 7. HANDS (gloves for Kowalski & Reyes, bare weathered skin for Tessa!)
  for (const [q] of SD) {
    const a = P('hd' + q, [0, .03, 0]), d = P('hd' + q, [0, -1, 0]).sub(P('hd' + q, [0, 0, 0])), m = P('fg' + q, [0, -.01, 0]);
    const faA = P('fa' + q, [0, -D.fa * .36, 0]);
    if (id === 'gear') {
      // Bare weathered forearms below rolled cuffs + slender bare hands!
      M_.add(fNets(S, [m.x - .16, m.y - .14, m.z - .14, m.x + .16, faA.y + .06, m.z + .14], Z(.0084, .019, .030)), (x, y, z) => {
        const t = (x - faA.x) * d.x + (y - faA.y) * d.y; return t < -.01 ? null : [REG.skin, 1, 0];
      }, ['fa' + q, 'hd' + q, 'fg' + q]);
    } else {
      M_.add(fNets(S, [m.x - .13, m.y - .12, m.z - .085, m.x + .13, m.y + .14, m.z + .075], Z(.0082, .020, .030), { grow: .0006 }), (x, y, z) => {
        const t = (x - a.x) * d.x + (y - a.y) * d.y; return t < 0 ? null : [REG.glove, id === 'med' ? .3 : .9, 0];
      }, ['fa' + q, 'hd' + q, 'fg' + q]);
    }
  }

  // ---- 8. CHARACTER-SPECIFIC SCULPTED GEAR, CARRIER, POUCHES, BELTS, STETHOSCOPE, HEADSET
  if (id === 'arms') {
    // Kowalski: sculpted ballistic plate carrier hugging the olive field jacket + 3 real front pouches with flaps + straps + belt + holster
    const PC = new Sculpt(rig);
    sBox(PC, 'chest', [0, .295, -.145], [.142, .148, .028], .018, .008, { tp: .10 });
    sBox(PC, 'chest', [0, .305, .148], [.140, .145, .026], .018, .008, { tp: .08 });
    for (let i = -1; i <= 1; i++) {
      sBox(PC, 'chest', [i * .088, .218, -.186], [.038, .054, .022], .010, .006); // ammo/shell pouch
      sBox(PC, 'chest', [i * .088, .258, -.189], [.040, .017, .025], .006, .004); // overlapping flap
    }
    const pm = fNets(PC, [-.22, y0 + .12, -.24, .22, y0 + .49, .22], Z(.0128, .024, .040), { disp: (x, y, z) => fine ? -ridge(x * 22, y * 22, z * 22, 2) * .0022 : 0 });
    M_.add(pm, (x, y, z) => {
      if (z < -.165 && y < y0 + .28) return [REG.gear, y > y0 + .24 ? .5 : 1, 0];
      return [10, .85, 0];
    }, ['chest', 'torso']);
    if (fine) {
      const only = ['chest', 'torso', 'hips'], n = Z(22, 10), at = (v) => new V3(v[0], v[1] + y0, v[2]);
      for (const s of [-1, 1]) {
        const A = []; for (let i = 0; i <= n; i++) { const u = i / n, a = lerp(.18, .92, u) * PI; A.push({ p: at([s * .108, lerp(.39, .43, u), .01]), d: new V3(0, Math.sin(a), Math.cos(a)).normalize() }); }
        ribbon(jf, A, .026, .007, 10, only, .001);
        const B = []; for (let i = 0; i <= 10; i++) { const a = lerp(1.0, 2.2, i / 10); B.push({ p: at([0, .24, 0]), d: new V3(s * Math.sin(a), 0, -Math.cos(a)) }); }
        ribbon(jf, B, .034, .006, 10, only, .002);
      }
      const H = []; for (let i = 0; i <= 26; i++) { const a = lerp(-PI, PI, i / 26); H.push({ p: at([0, .065 - .008 * Math.cos(a), 0]), d: new V3(Math.sin(a), 0, -Math.cos(a)) }); }
      const hp = ribbon(jf, H, .020, .004, 3, ['torso', 'hips'], .003);
      gear(new THREE.BoxGeometry(.054, .038, .012), 'torso', REG.metal, T4(0, hp[13].y - y0, hp[13].z - .008), .3); // brass belt buckle
      for (let i = -1; i <= 1; i++) gear(new THREE.BoxGeometry(.016, .012, .008), 'chest', REG.metal, T4(i * .088, .248, -.216), .3); // pouch snaps
      gear(new THREE.BoxGeometry(.032, .058, .022), 'chest', 10, T4(-.118, .405, -.166), .8); // radio mic
      gear(new THREE.BoxGeometry(.052, .16, .080), 'hips', 3, T4(.205, -.07, -.01), .9); // molded hip holster
    }
  } else if (id === 'med') {
    // Dr. Reyes: chest pocket with faded red cross + pens, lower pockets, draped stethoscope, medical satchel
    gear(new THREE.BoxGeometry(.068, .078, .012), 'chest', REG.shirt, T4(-.115, .365, -.130, 0, -.25, 0), .4);
    gear(new THREE.BoxGeometry(.040, .040, .006), 'chest', 12, T4(-.115, .365, -.138, 0, -.25, 0), .9);
    gear(new THREE.BoxGeometry(.024, .007, .008), 'chest', 16, T4(-.115, .365, -.140, 0, -.25, 0), .2); // red cross
    gear(new THREE.BoxGeometry(.007, .024, .008), 'chest', 16, T4(-.115, .365, -.140, 0, -.25, 0), .2);
    for (const dx of [-.014, .006]) gear(new THREE.CylinderGeometry(.0035, .0035, .052, 6), 'chest', REG.metal, T4(-.115 + dx, .416, -.136, .08, 0, .06), .8); // clipped pens
    for (const s of [-1, 1]) gear(new THREE.BoxGeometry(.088, .105, .018), 'hips', REG.shirt, T4(s * .145, -.10, -.092, 0, s * -.35, 0), .3); // lower lab coat pockets
    // Stethoscope draped smoothly around the collar and lapels
    const stCurve = new THREE.CatmullRomCurve3([new V3(-.062, .355, -.138), new V3(-.078, .445, -.112), new V3(-.084, .515, -.020), new V3(-.052, .538, .072), new V3(.052, .538, .072), new V3(.084, .515, -.020), new V3(.078, .445, -.112), new V3(.062, .338, -.138)]);
    gear(new THREE.TubeGeometry(stCurve, 26, .0065, 8, false), 'chest', 14, new THREE.Matrix4(), .8);
    gear(new THREE.CylinderGeometry(.018, .018, .010, 14).rotateX(PI / 2), 'chest', REG.metal, T4(.062, .338, -.142), .85);
    gear(new THREE.CylinderGeometry(.009, .011, .022, 10), 'chest', REG.metal, T4(-.062, .348, -.140), .85);
    gear(new THREE.BoxGeometry(.092, .195, .205), 'hips', REG.gear, T4(-.205, -.06, .02), .8); // medical satchel
  } else {
    // Tessa: heavy leather tool belt hugging waist, tool pouches, yellow tape loop, comms pouch + antenna, headset around neck
    if (fine) {
      const at = (v) => new V3(v[0], v[1] + y0, v[2]), H = [];
      for (let i = 0; i <= 26; i++) { const a = lerp(-PI, PI, i / 26); H.push({ p: at([0, .062 - .008 * Math.cos(a), 0]), d: new V3(Math.sin(a), 0, -Math.cos(a)) }); }
      const hp = ribbon(jf, H, .021, .0045, 3, ['torso', 'hips'], .003);
      gear(new THREE.BoxGeometry(.048, .034, .011), 'torso', REG.metal, T4(0, hp[13].y - y0, hp[13].z - .008), .3); // brass buckle
    }
    gear(new THREE.BoxGeometry(.078, .155, .155), 'hips', REG.gear, T4(.192, -.04, .025), .8); // comms hip pouch
    gear(new THREE.CylinderGeometry(.0035, .005, .26, 6), 'hips', 14, T4(.206, .14, .075, 0, 0, -.14), .8); // whip antenna
    gear(new THREE.BoxGeometry(.056, .125, .085), 'hips', 3, T4(-.185, -.04, -.02), .8); // leather tool holster
    gear(new THREE.CylinderGeometry(.007, .008, .095, 8), 'hips', REG.metal, T4(-.190, .048, -.035, .12, 0, .08), .8); // wrench handle
    gear(new THREE.TorusGeometry(.024, .008, 6, 14).rotateY(PI / 2), 'hips', 16, T4(-.172, .022, -.088), .85); // yellow tape roll
    // Comms headset resting around her neck
    const hsC = new THREE.CatmullRomCurve3([new V3(-.066, .488, -.055), new V3(-.084, .512, .015), new V3(0, .514, .076), new V3(.084, .512, .015), new V3(.066, .488, -.055)]);
    gear(new THREE.TubeGeometry(hsC, 18, .0065, 6, false), 'chest', 10, new THREE.Matrix4(), .8);
    for (const s of [-1, 1]) gear(new THREE.CylinderGeometry(.028, .028, .020, 12).rotateZ(PI / 2), 'chest', 10, T4(s * .066, .480, -.055, 0, -s * .45, 0), .8);
  }

  const g = M_.done();
  g.userData.eyeC = P('head', [.0315, .1190, -.0770]);
  g.userData.hs = 1.0;
  return g;
}

export { BONES, BRUTE_HAND, Sculpt, buildBody, buildSurvivor, surfaceNets };
