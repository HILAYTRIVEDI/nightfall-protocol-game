import * as THREE from 'three';
import { POSTS } from './posts.js';
import { buildShelter } from './shelter.js';
import { PI, TAU, V3, _c1, _m1, clamp, damp, lerp, mulberry, sstep } from './core.js';
import { BoxG, Builder, CylG, DR, SphG, XR, dpick, dr, groundH, kerbDist, loft, merge, setDR } from './geometry.js';
import { buildBody } from './bodies.js';
import { HALF, M, SOFT, TILE, U, bodyMat, mat } from './materials.js';
import { FlowField, Nav } from './nav.js';
import { Physics } from './physics.js';
import { Rig, hash3, lump } from './rig.js';
import { Tex } from './textures.js';

/* ============================================================================
   7. WORLD — the quarantine district
   4 × 4 city blocks between three avenues and three cross streets, inside a
   perimeter wall. Everything static is merged; doors, crates and the generator
   stay as individual objects because they move.
   ========================================================================== */
const SAFE = { x: 22, z: 21.5, hx: 15, hz: 15.5 };              // shelter block footprint
const inSafe = (p, pad = 0) => Math.abs(p.x - SAFE.x) < SAFE.hx + pad && Math.abs(p.z - SAFE.z) < SAFE.hz + pad;
class World {
  constructor(scene, fx) {
    this.fx = fx; this.scene = scene; this.root = new THREE.Group(); scene.add(this.root);
    this.lodK = 1; this.sources = []; this.cones = []; this.interiors = []; this.crates = []; this.doors = []; this.yards = []; this.flamePos = [];
    this.r = mulberry(2019); this.B = new Builder(); Physics.reset(); this.build();
  }
  rr(a, b) { return a + this.r() * (b - a); }
  rp(a) { return a[Math.floor(this.r() * a.length)]; }

  /* ---- props (local space, y = 0 is the surface they stand on) ---- */
  /**
   * Lofted vehicle shell: side panels with real wheel-arch cut-outs, crowned bonnet and roof, tumblehome
   * glasshouse with pillars, fascias, wheels, lamps and an interior you can see through the glass.
   */
  shell(S) {
    const B = this.B, { L, W, sill, wheels, R, deck, top, col, dent, sag = 0, gl } = S, Ra = R * 1.2, nu = S.nu || 46, half = (x) => { const t = Math.abs(x) / L; return W / 2 * (1 - .05 * t * t - .10 * Math.pow(t, 14)); }, seams = S.seams || [], xs = []; for (let i = 0; i <= nu; i++) xs.push(-L + 2 * L * i / nu); for (const q of seams) for (const e of [-.011, .011]) xs.push(q + e); xs.sort((a, b) => a - b); const n = xs.length - 1, isSeam = (i) => { const m = (xs[i] + xs[i + 1]) / 2; return seams.some(q => Math.abs(m - q) < .01); }, dn = (x, y, s) => dent * ((lump(x * 1.7 + s * 5 + S.sd, y * 2.3, S.sd) - .5) * .09 - .13 * Math.exp(-((x - S.hit) ** 2 * 5 + (y - .62) ** 2 * 9)) * (s === S.hs ? 1 : 0)); const arch = (x) => { let y = sill; for (const w of wheels) { const d = Math.abs(x - w); if (d < Ra) y = Math.max(y, R + Math.sqrt(Ra * Ra - d * d) * .98); } return y; }, sideZ = (x, y) => half(x) * (1 - .045 * Math.pow(Math.max(0, (.55 - y) / .35), 2) - .05 * Math.pow(clamp((y - .62) / .4), 2)), near = (x) => { let k = 0; for (const w of wheels) k = Math.max(k, 1 - sstep(Ra * .9, Ra * 1.25, Math.abs(x - w))); return k; }, drk = 0x0b0b0b, Y = (y) => y + sag;
    const zt = (x) => { const h = clamp((top(x) - deck(x)) / S.gh); return sideZ(x, deck(x)) - h * S.tuck; };
    for (const s of [-1, 1]) {
      const nv = 8; B.grid('carpaint', n, nv, (i, j) => { const x = xs[i], y0 = arch(x), y1 = deck(x), y = lerp(y0, y1, j / nv), b = sideZ(x, y) + near(x) * .025 * (1 - sstep(R + Ra - .1, R + Ra + .12, y)) + (Math.abs(y - deck(x) + .14) < .05 && L - Math.abs(x) > .2 ? .01 : 0); return [x, Y(y), s * (b + dn(x, y, s) * Math.sin(clamp(j / nv) * PI) * Math.min(1, (L - Math.abs(x)) * 4))]; }, { flip: s < 0, col, uv: (a, b, r) => [(r.x * s + r.z) / 2.3 + S.uo, r.y / 2.3 + S.uo * 3.7], cell: (i, j) => ({ col: isSeam(i) ? drk : col }) });
      // inner arch lip + well
      for (const w of wheels) B.grid('rubber', 12, 2, (i, j) => { const a = PI * i / 12, q = half(w) - j * .16 + .012; return [w - Math.cos(a) * Ra, Y(Math.max(sill, R + Math.sin(a) * Ra * .98)), s * q]; }, { flip: s > 0 });
      const zr = zt, nw = 5; B.grid('carpaint', n, nw, (i, j) => { const x = xs[i], a = deck(x), b = top(x), t = j / nw; return [x, Y(lerp(a, b, t)), s * (lerp(sideZ(x, a) - (j ? .03 : 0), zr(x), t) + Math.sin(t * PI) * .012)]; }, { flip: s < 0, cell: (i, j) => { const x = (xs[i] + xs[i + 1]) / 2, h = top(x) - deck(x); if (h < .03) return null; const pil = S.pillars.some(p => Math.abs(x - p) < S.pw), gx = x > S.g0 && x < S.g1, y = (j + .5) / nw * h; if (gx && !pil && j > 0 && j < nw - 1 + (h < S.gh * .7 ? 1 : 0) && y > .02) return gl ? { mt: 'carglass' } : null; return { col: j === 0 && gx ? 0x111111 : col }; } });
      B.box('rubber', 0, Y(sill - .02), s * (half(0) - .03), (wheels[wheels.length - 1] - wheels[0]) - Ra * 2.1, .07, .07);
    }
    B.grid('carpaint', n, 10, (i, j) => { const x = xs[i], v = j / 5 - 1, w = zt(x), h = top(x) - deck(x); return [x, Y(top(x) + .045 * (1 - v * v) * (1 + (h > S.gh * .8 ? .2 : 0)) + (S.burnt && h > S.gh * .8 ? -.07 * (1 - v * v) : 0) + (lump(x * 2 + S.sd, v * 2, 4) - .5) * .05 * dent), -v * w]; }, { cell: (i, j) => { const x = (xs[i] + xs[i + 1]) / 2, sl = Math.abs(top(x + .03) - top(x - .03)) / .06, h = top(x) - deck(x), v = Math.abs((j + .5) / 5 - 1); if (sl > .32 && h > .02 && v < .86 && x > S.g0 - .3 && x < S.g1 + .3 && (S.L < 4)) return gl && !(S.noWind && x > 0) ? { mt: 'carglass' } : null; return { col: isSeam(i) && h < .05 ? drk : v > .78 && v < .9 && h < .02 && Math.abs(x) < L - .15 ? new THREE.Color(col).multiplyScalar(.8).getHex() : col }; } });
    for (const e of [-1, 1]) { const x = e * L, yt = top(x), nv = 9; B.grid('carpaint', 10, nv, (i, j) => { const v = i / 5 - 1, y = lerp(sill, yt, j / nv), w = y > deck(x) ? lerp(sideZ(x, deck(x)), zt(x), clamp((y - deck(x)) / Math.max(.01, yt - deck(x)))) : sideZ(x, y); return [x + e * (.075 * (1 - v * v) * (1 - Math.pow(j / nv, 5)) + .03 * Math.sin(clamp((y - sill) / (yt - sill)) * PI)) + dent * (lump(v * 2 + S.sd, y * 3, e) - .5) * .08, Y(y), -e * v * w]; }, { cell: (i, j) => { const y = lerp(sill, yt, (j + .5) / nv), v = Math.abs((i + .5) / 5 - 1); return yt - deck(x) > .4 && y > deck(x) + .06 && y < yt - .2 && v < .9 && v > (e < 0 ? .08 : 0) ? (gl ? { mt: 'carglass' } : null) : { col }; } }); }
    // underbody and floor
    B.box('rubber', 0, Y(sill - .03), 0, L * 1.9, .05, W * .8, { bottom: true, flat: 1 });
  }
  wheel(x, s, z, R, o = {}) {
    const B = this.B, fl = o.gone ? .66 : o.flat ? .85 : 1, q = R / .33, wd = q * (o.w || 1), V = (P) => P.map(([r, y]) => new THREE.Vector2(r * R, y * wd)); B.at(x, R * fl, z, s > 0 ? 0 : PI, () => {
      if (!o.gone) { const g = new THREE.LatheGeometry(V([[.64, -.09], [.86, -.12], [.96, -.104], [1, -.07], [1, .07], [.965, .104], [.87, .122], [.72, .116], [.64, .085]]), 22); if (o.flat) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const zz = p.getZ(i); if (zz > R * .5) { const k = (zz - R * .5) / (R * .5); p.setZ(i, R * (.5 + .35 * k)); p.setY(i, p.getY(i) * (1 + .32 * k)); } } g.computeVertexNormals(); } B.geo('rubber', g, 0, 0, 0, PI / 2, 0, 0, 1, 1, 1, new THREE.Color(3.2, 3, 2.7)); }
      const cap = o.cap, g = new THREE.LatheGeometry(V(cap ? [[0, .088], [.13, .086], [.16, .074], [.36, .082], [.5, .07], [.565, .076], [.61, .1], [.65, .098], [.65, .06]] : [[0, .05], [.15, .05], [.17, .022], [.34, .018], [.44, .046], [.53, .03], [.6, .088], [.65, .094], [.65, -.09]]).reverse(), 20); B.geo('metal', g, 0, 0, 0, PI / 2, 0, 0, 1, 1, 1, o.rim ?? 0x8a8984);
      const n = cap ? 9 : 8, pg = cap ? new THREE.PlaneGeometry(R * .13, R * .17) : new THREE.CircleGeometry(R * .055, 6); for (let k = 0; k < n; k++) { const a = k / n * TAU; B.geo('rubber', pg, Math.cos(a) * R * .44, Math.sin(a) * R * .44, (cap ? .082 : .049) * wd, 0, 0, a + PI / 2, 1, 1, 1, 0xffffff); } if (!cap) for (let k = 0; k < 4; k++) { const a = k / 4 * TAU + .4; B.geo('chrome', CylG(R * .032, R * .032, .02, 6), Math.cos(a) * R * .25, Math.sin(a) * R * .25, .022 * wd, PI / 2); }
    });
  }
  seat(x, y, z, col, w = .5) { const _t = this.B.tag; this.B.tag = this.B.tag || 'd'; const B = this.B; B.box('cloth', x, y, z, .5, .16, w, { col, bevel: .04 }); B.box('cloth', x - .27, y + .1, z, .14, .58, w * .96, { col, bevel: .04, tilt: [0, 0, .2] }); B.box('cloth', x - .36, y + .66, z, .09, .16, w * .5, { col, bevel: .03 });  this.B.tag = _t; }
  /** Smooth patch over fn(i,j) with per-vertex colour. K carries this vehicle's dents and texture offset, so no two share a rust map. */
  skin(K, mt, nu, nv, fn, o = {}) {
    const B = this.B, W = nu + 1, P = [], N = [], F = [], w0 = B.world(0, 0, 0), maps = new Map(), D = new V3(), E = new V3(), C = new THREE.Color(); let sg = 0;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const p = new V3(...fn(i, j)); F.push(Math.abs(p.z) < 1e-4); K.dent(p); P.push(p); }
    const at = (i, j) => P[clamp(j, 0, nv) * W + clamp(i, 0, nu)];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { D.subVectors(at(i + 1, j), at(i - 1, j)); E.subVectors(at(i, j + 1), at(i, j - 1)); const n = new V3().crossVectors(D, E), p = at(i, j); if (F[j * W + i] && o.sym) n.z = 0; sg += n.dot(D.subVectors(p, o.ctr || K.ctr)); N.push(n); }
    sg = (sg < 0 ? -1 : 1) * (o.inv ? -1 : 1); for (const n of N) { const l = n.length(); l < 1e-9 ? n.set(0, o.inv ? -1 : 1, 0) : n.multiplyScalar(sg / l); }
    const post = o.post, L = P.map(p => p.clone()); if (post) for (let i = 0; i < P.length; i++) { D.copy(P[i]).add(N[i]); post(P[i]); post(D); N[i].subVectors(D, P[i]).normalize(); }
    for (let i = 0; i < P.length; i++) { P[i].applyMatrix4(B.m); N[i].transformDirection(B.m); }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const e = o.cell ? o.cell(i, j) : 0; if (e === null) continue; const m = (e && e.mt) || mt, k = B.bucket(m, w0.x, w0.z), T = 1 / (TILE[m] || 1), top = o.top && o.top(i, j) ? 1 : 0, key = m + (e && e.id || '') + top; let mp = maps.get(key); if (!mp) maps.set(key, mp = new Map());
      const ids = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => { const q = b * W + a; let id = mp.get(q); if (id === undefined) { id = k.p.length / 3; mp.set(q, id); const p = P[q], n = N[q], l = L[q], c = (e && e.col) || o.col; typeof c === 'function' ? c(l, C, n) : C.set(c ?? 0xffffff); k.p.push(p.x, p.y, p.z); k.n.push(n.x, n.y, n.z); k.c.push(C.r, C.g, C.b); const u = top ? l.x : o.arc ? o.arc[a] : l.x + l.z, v = top ? l.z : l.y; K.rot ? k.u.push(v * T * K.ts + K.uo, u * T * K.ts + K.vo) : k.u.push(u * T * K.ts + K.uo, v * T * K.ts + K.vo); } return id; });
      sg > 0 ? k.i.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]) : k.i.push(ids[0], ids[2], ids[1], ids[0], ids[3], ids[2]);
    }
  }
  /**
   * Car body as two stacked rings: a lower one (sill → shoulder crease → bonnet, cabin sill, boot) whose stations run from the
   * tail centre round the corner, along the side with its wheel arches, round the nose; and a glasshouse ring that closes over
   * the roof. Lamps, bumpers, mouldings and shut lines are all sampled off the same surface, so they follow it and its dents.
   */
  carBody(S, K) {
    const { b, R, wheels, E, burnt, hood, door } = S, ends = { 1: S.F, [-1]: S.T }, Ra = R * 1.14, sill = .21, PL = K.plastic, BK = new THREE.Color(1, 1, 1), black = { mt: 'rubber', col: BK };
    // plan outline: superellipse corners on straight flanks
    const atX = (x) => { const e = x > 0 ? ends[1] : ends[-1], X = Math.abs(x) - (e.x - e.a); if (X <= 0) return { x, z: b, nx: 0, nz: 1 }; const t = Math.min(.9999, X / e.a), z = b * Math.pow(1 - Math.pow(t, e.n), 1 / e.n), nx = Math.pow(t, e.n - 1) / e.a, nz = Math.pow(z / b, e.n - 1) / b, l = Math.hypot(nx, nz); return { x, z, nx: Math.sign(x) * nx / l, nz: nz / l }; };
    const atZ = (z, s) => { const e = ends[s], t = Math.pow(1 - Math.pow(z / b, e.n), 1 / e.n), nx = Math.pow(t, e.n - 1) / e.a, nz = Math.pow(z / b, e.n - 1) / b, l = Math.hypot(nx, nz); return { x: s * (e.x - e.a + e.a * t), z, nx: s * nx / l, nz: nz / l, end: s }; };
    const arch = (x) => { for (const w of wheels) { const d = Math.abs(x - w); if (d < Ra) return Math.max(sill, R + Math.sqrt(Ra * Ra - d * d)); } return sill; };
    const H = (x, z) => E(x) + S.crown(x) * (1 - (z / b) ** 2) + (x > .9 && x < 2.05 ? .011 * (1 - sstep(.34, .45, Math.abs(z))) : 0);
    // section: heights and insets of the nine rows at one station
    const INS = [.05, .016, 0, 0, .005, -.007, .008, .028, .062], rows = (q) => { if (q.Y) return q.Y; const y0 = q.y0 ?? arch(q.x), r3 = S.r3(q.x), r4 = S.r4(q.x), k = (y) => y0 > sill ? y0 + (r4 - y0) * (y - sill) / (r4 - sill) : y, y1 = H(q.x - q.nx * .062, q.z - q.nz * .062), r5 = r4 + .018; return q.Y = [y0, k(.31), k(.44), k(r3), r4, r5, lerp(r5, y1, .5), lerp(r5, y1, .82), y1]; };
    const pt = (q, y, off = 0) => { const Y = rows(q); let j = 0; while (j < 7 && y > Y[j + 1]) j++; const i = lerp(INS[j], INS[j + 1], clamp((y - Y[j]) / Math.max(1e-4, Y[j + 1] - Y[j]))) - off; return [q.x - q.nx * i, y, q.z - q.nz * i]; };
    // stations, tail centre → nose centre
    const st = S.T.zs.map(z => atZ(z, -1)), xs = S.xs.slice(); for (const w of wheels) { for (const c of [.95, .82, .6, .32]) xs.push(w - c * Ra, w + c * Ra); xs.push(w); } xs.sort((p, q) => p - q);
    for (const x of xs) { for (const w of wheels) if (Math.abs(x - (w - Ra * .95)) < 1e-6) { const x0 = w - Ra; st.push({ ...atX(x0 - .001), y0: sill }, { ...atX(x0 + .001), y0: R }); } st.push(atX(x)); for (const w of wheels) if (Math.abs(x - (w + Ra * .95)) < 1e-6) { const x0 = w + Ra; st.push({ ...atX(x0 - .001), y0: R }, { ...atX(x0 + .001), y0: sill }); } }
    for (const z of S.F.zs.slice().reverse()) st.push(atZ(z, 1));
    const nu = st.length - 1, arc = [0]; for (let i = 1; i <= nu; i++) arc.push(arc[i - 1] + Math.hypot(st[i].x - st[i - 1].x, st[i].z - st[i - 1].z)); const iA = st.findIndex(q => q.x > S.capF), iB = st.findIndex(q => q.x > S.capR);
    st.forEach((q, i) => { const Y = rows(q), e = pt(q, Y[8]), sx = q.x > S.spF ? S.spF + .5 * (arc[i] - arc[st.findIndex(k => k.x > S.spF)]) / arc[nu] * 2.6 : q.x < S.spR ? S.spR - .4 * (1 - arc[i] / arc[st.findIndex(k => k.x > S.spR)]) : q.x, l = Math.hypot(e[0] - sx, e[2]), cab = i >= iB && i < iA, d = cab ? .07 : lerp(.13, .03, q.nx * q.nx); q.e = e; q.sx = sx; q.f = [d / l, (d + .012) / l, .45, .58, .8, 1]; });
    const nv = 14, body = (s) => (i, j) => { const q = st[i], Y = rows(q); if (j < 9) { const p = pt(q, Y[j]); p[2] *= s; return p; } const f = q.f[j - 9], x = lerp(q.e[0], q.sx, f), z = q.e[2] * (1 - f); return [x, H(x, z), z * s]; };
    const paint = (p, C, n) => K.paint(p, C, n), inDoor = (i) => st[i].x > S.dr[1] - .001 && st[i + 1].x < S.dr[0] + .001, isHood = (i, j) => st[i].x > S.hoodX - .002, col = (i, j) => {
      const q = st[i], r = st[i + 1], mx = (q.x + r.x) / 2, mz = (q.z + r.z) / 2, front = mx > 1.9, back = mx < -1.9; const cab = i >= iB && i < iA - 1; if ((cab || (S.gates && mx < -1.8)) && j > 8) return null; if (j === 8) return cab ? { mt: 'rubber', col: BK } : 0;
      if (j === 9 && (i < iB || mx > S.hoodX)) return { mt: 'rubber', col: BK, id: 'g' }; if (j > 9 && mx > .5 && mx < S.hoodX) return { mt: 'rubber', col: PL };
      if (front && j === 3) { if (mz < S.F.gr || (mz > S.F.l0 && mz < S.F.l1)) return null; if (mz > S.F.l1 && r.x > 1.94) return black; } if (back && j === 3 && mz > S.T.l0 && q.x < -1.94) return black; if (S.patch && mx < S.dr[1] && mx > -.93 && j < 9) return { id: 'p', col: K.patch }; return 0; };
    const arcT = (i, j) => j > 8, swing = door ? (p) => { const c = Math.cos(door), n = Math.sin(door), hx = S.dr[0], hz = b - .02, dx = p.x - hx, dz = p.z - hz; p.x = hx + dx * c + dz * n; p.z = hz - dx * n + dz * c; } : null;
    const iG0 = st.findIndex(q => Math.abs(q.z - .78) < 1e-6), gate = (i, j) => !!S.gates && i < iG0 && j > 2 && j < 9, swg = (s) => (p) => { const c = Math.cos(S.gates[s]), n = Math.sin(S.gates[s]), hz = s * .785, dx = p.x + 2.345, dz = p.z - hz; p.x = -2.345 + dx * c + s * dz * n; p.z = hz + dz * c - s * dx * n; };
    const lift = (p) => { const c = Math.cos(-S.hoodA), n = Math.sin(-S.hoodA), hx = S.hoodX, hy = H(S.hoodX, 0), dx = p.x - hx, dy = p.y - hy; p.x = hx + dx * c + dy * n; p.y = hy - dx * n + dy * c; };
    for (const s of [-1, 1]) {
      const op = door && s > 0, fn = body(s), base = { arc, sym: 1, col: paint, top: arcT };
      this.skin(K, 'carpaint', nu, nv, fn, { ...base, cell: (i, j) => (op && inDoor(i) && j > 0) || (hood && isHood(i, j) && j > 8) || gate(i, j) ? null : col(i, j) }); if (S.gates) this.skin(K, 'carpaint', nu, 9, fn, { ...base, post: swg(s), cell: (i, j) => gate(i, j) ? 0 : null });
      if (op) { this.skin(K, 'carpaint', nu, 9, fn, { ...base, post: swing, cell: (i, j) => inDoor(i) && j > 0 ? 0 : null }); this.skin(K, 'cloth', 4, 3, (i, j) => { const q = atX(lerp(S.dr[1] + .01, S.dr[0] - .01, i / 4)); return pt(q, [.32, .5, .72, .88][j], -.06); }, { inv: 1, post: swing, col: K.trim }); }
      if (hood) { this.skin(K, 'carpaint', nu, nv, fn, { ...base, post: lift, cell: (i, j) => isHood(i, j) && j > 9 ? 0 : null }); this.skin(K, 'rubber', nu, nv, (i, j) => { const p = fn(i, j); p[1] -= .02; return p; }, { inv: 1, post: lift, col: new THREE.Color(5, 5, 5), cell: (i, j) => isHood(i, j) && j > 9 ? 0 : null }); }
      // rolled arch lips, wells and hubs
      for (const w of wheels) { const ap = (i, r) => { const a = lerp(-.28, PI + .28, i / 12); return [w - Math.cos(a) * r, R + Math.sin(a) * r]; }; this.skin(K, 'carpaint', 12, 3, (i, j) => { const [x, y] = ap(i, Ra + [.034, .012, -.004, -.004][j]), p = pt(atX(x), Math.max(y, sill), [.001, .012, .008, -.05][j]); p[2] *= s; return p; }, { col: paint, ctr: new V3(w, R - .2, 0) }); this.skin(K, 'rubber', 10, 2, (i, j) => { const [x, y] = ap(i * 1.2, Ra + .012); return j < 2 ? [x, y, s * (b - .03 - j * .33)] : [lerp(x, w, .98), lerp(y, R, .98), s * (b - .36)]; }, { inv: 1, ctr: new V3(w, R, s * .3), col: BK }); }
      // inner door cards, so the far side is not see-through
      this.skin(K, 'cloth', 3, 2, (i, j) => [lerp(S.capR - .1, S.capF + .1, i / 3), lerp(.28, .9, j / 2), s * (b - .1)], { inv: 1, col: K.trim, cell: (i) => op && i > 0 ? null : 0 });
    }
    // strips and lamps that ride on the body surface
    const run = (mt, qs, rw, o = {}) => { for (const s of o.only ? [o.only] : [-1, 1]) this.skin(K, mt, qs.length - 1, rw.length - 1, (i, j) => { const q = qs[i], [y, f] = rw[j], k = o.taper && (i === 0 || (o.taper > 1 && i === qs.length - 1)) ? .15 : 1, p = pt(q, typeof y === 'function' ? y(q) : y, f * k); p[2] *= s; return p; }, { sym: 1, ...o, post: o.door && door && s > 0 ? swing : null }); };
    const line = (pts, s, w = .009) => this.skin(K, 'rubber', 1, pts.length - 1, (i, j) => { const a = pts[Math.max(0, j - 1)], c = pts[Math.min(pts.length - 1, j + 1)], l = Math.hypot(c[0] - a[0], c[1] - a[1]), k = (i - .5) * w / l, p = pt(atX(pts[j][0] + (c[1] - a[1]) * k), pts[j][1] - (c[0] - a[0]) * k, .006); p[2] *= s; return p; }, { col: BK }), q0 = (x) => rows(atX(x)), vert = (x) => q0(x).map((y, j) => [x, j ? y : y + .005]);
    const flat = (x0, x1, n) => Array.from({ length: n + 1 }, (_, i) => atX(lerp(x0, x1, i / n))), T0 = this.B.tag; this.B.tag = 'd';
    for (const s of [-1, 1]) { const op = door && s > 0; if (!op) line(vert(S.dr[0]), s); if (!op) line(vert(S.dr[1]), s); line(S.rear(q0), s); line([[S.dr[0], .262], [0, .262], [S.dr[2], .262]], s); }
    line([[-1.74, .79], [-1.6, .79], [-1.6, .89], [-1.74, .89], [-1.74, .79]], -1, .007);
    if (!burnt) { for (const [x0, x1, d] of S.mould) run('rubber', flat(x0, x1, d ? 5 : 3), [[.462, 0], [.468, .015], [.518, .015], [.524, 0]], { col: PL, taper: 2, door: d }); }
    for (const [x, d] of S.handles) { run('rubber', flat(x - .1, x + .1, 2), [[S.hy - .024, .003], [S.hy + .028, .003]], { col: BK, door: d }); run(burnt ? 'metal' : S.hc, flat(x - .085, x + .085, 4), [[S.hy, .004], [S.hy + .003, .024], [S.hy + .02, .027], [S.hy + .024, .004]], { col: burnt ? 0x5a4538 : S.hc === 'rubber' ? PL : 0xffffff, taper: 2, door: d }); }
    this.B.tag = T0;
    // bumpers: moulded plastic with a rub strip, wrapped back to the arches
    const wrap = (s) => { const e = ends[s], Z = e.zs, x0 = s > 0 ? wheels[1] + Ra + .03 : wheels[0] - Ra - .03, o = [atX(x0), atX(x0 + s * .06), atX(s * (e.x - e.a + e.a * .55))]; for (const z of Z.slice().reverse()) if (z < b * .985) o.push(atZ(z, s)); return o; };
    if (!burnt) for (const s of [-1, 1]) { const y = s > 0 ? 0 : .025, bk = { id: 'r', col: BK }; if (S.lost === s) { this.B.box('metal', s * (ends[s].x - .02), .34, 0, .06, .1, b * 1.5, { col: 0x6a5c50, bottom: true }); continue; } run('rubber', wrap(s), [[.235, -.02], [.24 + y, .03], [.3 + y, .058], [.385 + y, .064], [.392 + y, .074], [.432 + y, .074], [.44 + y, .064], [.485 + y, .056], [.515 + y, .036], [.52 + y, -.01]], { col: K.bump, taper: 1, cell: (i, j) => j > 2 && j < 6 ? bk : 0 }); }
    // nose: grille, recessed lamps with reflectors behind a cover, corner indicators
    const F = S.F, L0 = S.r3(2.1), L1 = S.r4(2.1), box = (mt, z0, z1, y0, y1, d0, d1, nu, nv, o) => { const u = (i, n) => i === 0 ? 0 : i === n ? 1 : .03 + .94 * (i - 1) / (n - 2); for (const s of [-1, 1]) if (!o.only || o.only === s) this.skin(K, mt, nu, nv, (i, j) => { const a = u(i, nu), c = u(j, nv), rim = i === 0 || j === 0 || i === nu || j === nv, p = pt(atZ(lerp(z0, z1, a), 1), lerp(y0, y1, c), rim ? 0 : -d0 - d1 * (1 - (a * 2 - 1) ** 2) * (1 - (c * 2 - 1) ** 2)); p[2] *= s; return p; }, { ctr: new V3(0, .6, 0), ...o }); };
    box('rubber', 0, F.gr, L0, L1, .05, 0, 3, 3, { col: BK, sym: 1 }); this.B.tag = 'd'; for (let k = 0; k < F.bars; k++) { const y = lerp(L0, L1, (k + .5) / F.bars); if (!burnt || k % 2) run(burnt ? 'metal' : 'rubber', [.0, .18, F.gr].map(z => atZ(z, 1)), [[y - .008, -.045], [y - .007, -.006], [y + .007, -.012], [y + .009, -.045]], { col: burnt ? 0x3a2c24 : PL }); } if (!burnt) for (const [y0, y1] of [[L0 - .002, L0 + .008], [L1 - .008, L1 + .002]]) run('chrome', [.0, .18, F.gr].map(z => atZ(z, 1)), [[y0, .003], [y1, .003]]); this.B.tag = T0;
    box(burnt ? 'rubber' : 'chrome', F.l0, F.l1, L0, L1, .035, .05, 6, 5, { col: burnt ? BK : 0xd8d8d4 }); if (!burnt) for (const s of [-1, 1]) if (S.blind !== s) { const p = atZ((F.l0 + F.l1) / 2, 1); this.B.geo('lens', SphG(.015, 8, 6), p.x - .05, (L0 + L1) / 2, s * p.z); run('lens', [0, .2, .4, .6, .8, 1].map(t => atZ(lerp(F.l0, F.l1, t), 1)), [[L0 + .003, .002], [lerp(L0, L1, .5), .008], [L1 - .003, .002]], { only: s, col: 0x707878 }); }
    const corner = (s, z) => st.filter(q => q.x * s > 1.94 && q.z > z).sort((p, q) => s * (q.x - p.x)); if (!burnt) run('lensAmber', [atZ(F.l1 + .012, 1), ...corner(1, F.l1 + .02)], [[L0 + .008, .004], [lerp(L0, L1, .24), .010], [lerp(L0, L1, .42), .004]]); if (!burnt) run('lens', [atZ(F.l1 + .012, 1), ...corner(1, F.l1 + .02)], [[lerp(L0, L1, .47), .004], [lerp(L0, L1, .72), .012], [L1 - .008, .004]], { col: 0x8a8c88 }); if (!burnt) for (const e of [1, -1]) run('lens', [atZ(e > 0 ? F.l1 + .012 : S.T.l0 + .012, e), ...(e < 0 && !S.gates ? [atZ(.6, -1), atZ(.72, -1)] : []), ...corner(e, e > 0 ? F.l1 + .02 : S.gates ? .82 : .73)], [[(q) => rows(q)[3] + .008, .014], [(q) => (rows(q)[3] + rows(q)[4]) / 2, .018], [(q) => rows(q)[4] - .008, .014]], { col: 0x2c2a26 });
    // tail: ribbed clusters (reverse, amber, red wrapping the corner), garnish and boot shut line
    const Q = S.T, M0 = S.r3(-2.1), M1 = S.r4(-2.1), flute = (y0, y1) => { const a = []; for (let k = 0; k <= 8; k++) a.push([lerp(y0, y1, k / 8), k % 2 ? .012 : .006]); return a; }, zq = (a, c, n) => Array.from({ length: n + 1 }, (_, i) => atZ(lerp(a, c, i / n), -1)), zl = Q.zs[Q.zs.length - 1], mid = lerp(M0, M1, .42);
    if (!burnt) for (const s of [-1, 1]) if (S.tail !== s) { run('lensRed', [...zq(lerp(Q.l0, zl, .36), zl - .01, 3), ...corner(-1, zl - .005)], flute(mid + .004, M1 - .008), { only: s }); run('lensAmber', [...zq(lerp(Q.l0, zl, .36), zl - .01, 3), ...corner(-1, zl - .005)], flute(M0 + .008, mid - .004), { only: s }); run('lens', zq(Q.l0 + .012, lerp(Q.l0, zl, .33), 2), flute(M0 + .008, mid - .004), { only: s, col: 0xffffff }); run('lensRed', zq(Q.l0 + .012, lerp(Q.l0, zl, .33), 2), flute(mid + .004, M1 - .008), { only: s }); }
    this.B.tag = 'd'; if (!S.gates) run('rubber', [0, .22, Q.l0 - .012].map(z => atZ(z, -1)), [[M0 + .004, .003], [M1 - .004, .003]], { col: burnt ? BK : PL }); if (!S.gates) run('rubber', [atZ(Q.l0 - .016, -1), atZ(Q.l0 - .006, -1)], [[M0 - .02, .005], [M1, .005], [(q) => rows(q)[5], .005], [(q) => rows(q)[7], .005], [(q) => rows(q)[8], .006]], { col: BK });
    const plate = (s) => { const e = ends[s], x = s * (e.x + (s > 0 ? .078 : .012)), y = s > 0 ? .4 : lerp(M0, M1, .5) - .055; this.B.box('metal', x, y, 0, .008, .11, .46, { col: K.plate, flat: 1, bottom: true }); for (let k = 0; k < 7; k++) if (k !== 3) this.B.box('rubber', x + s * .005, y + .026, (k - 3) * .058, .003, .06, .03 + .008 * (k % 3 - 1), { flat: 1 }); }; if (!burnt && S.lost !== 1 && S.plate) plate(1); if (!burnt && !S.gates) plate(-1); this.B.cyl('metal', -ends[-1].x + .06, .235, .45, .028, .028, .28, 0x55504a, 8, 0, PI / 2); this.B.tag = T0;
    // ---- glasshouse ----
    const g = S.G, n = g.n, sup = (t) => Math.pow(1 - Math.pow(Math.min(1, Math.abs(t)), n), 1 / n), gs = []; for (const [k, v, kind] of g.st) gs.push(k === 'z' ? { X: sup(v), Z: v, kind } : k === 'x' ? { X: v, Z: sup(v), kind } : { X: -sup(v), Z: v, kind });
    const hs = [0, .06, .3, .6, .9, .945, 1], rho = [.982, .9, .72, .42, 0], gp = (q, h, off = 0) => { const bow = h * (1 - h) * 4, f = lerp(g.f[0], g.f[1], h) + bow * g.bow, r = lerp(g.r[0], g.r[1], h) - bow * g.bow * .7, w = lerp(g.w[0], g.w[1], h) + bow * .022, cx = (f + r) / 2, a = (f - r) / 2 + off; return [cx + a * q.X, lerp(g.y0, g.y1 - .016 * q.X * q.X, h), (w + off) * q.Z]; };
    const roofY = (r) => (burnt ? -.07 * (1 - r * r) : 0) + .013 + (g.crown) * (1 - Math.pow(r / .982, 2.3)), gfn = (s, off = 0) => (i, j) => { const q = gs[i]; if (j < 7) { const p = gp(q, hs[j], off); p[2] *= s; return p; } const e = gp(q, 1, off), c = (g.f[1] + g.r[1]) / 2, r = rho[j - 7]; return [c + (e[0] - c) * r, e[1] + roofY(r) + off, e[2] * r * s]; };
    const seal = { mt: 'rubber', col: BK, id: 's' }, glass = 'WGgR', gc = (s, inn) => (i, j) => { const k = gs[i].kind, isG = glass.includes(k); if (inn) return isG && j < 6 ? null : 0; if (j === 7 && Math.abs(gs[i].Z) > .9 && Math.abs(gs[i + 1].Z) > .9) return seal; if (j > 4 || k === 'P') return 0; if (k === 'B') return { mt: 'rubber', col: PL, id: 'b' }; if (k === 'k' || j === 0 || j === 4) return seal; if (!isG) return 0; return S.noGlass || S.miss.includes(k + (k === 'W' || k === 'R' ? '' : s)) ? null : { mt: 'carglass', col: 0xffffff }; };
    const iF = gs.findIndex(q => q.kind === 'G') - 1, iG = gs.findIndex(q => q.kind === 'B');
    const garc = [0]; for (let i = 1; i < gs.length; i++) { const p = gp(gs[i], .5), o = gp(gs[i - 1], .5); garc.push(garc[i - 1] + Math.hypot(p[0] - o[0], p[2] - o[2])); }
    for (const s of [-1, 1]) { const op = door && s > 0, tg = (i, j) => !!S.gates && gs[i].X < -.9 && gs[i].Z < .86 && j < 5, dr_ = (i, j) => (op && i >= iF && i < iG && j < 5) || tg(i, j), c = gc(s), o = { arc: garc, sym: 1, col: paint, top: (i, j) => j > 5, ctr: new V3(-.3, 1, 0) }; this.skin(K, 'carpaint', gs.length - 1, 11, gfn(s), { ...o, cell: (i, j) => dr_(i, j) ? null : c(i, j) }); if (op) this.skin(K, 'carpaint', gs.length - 1, 11, gfn(s), { ...o, post: swing, cell: (i, j) => dr_(i, j) && !tg(i, j) ? c(i, j) : null }); if (S.gates) { this.skin(K, 'carpaint', gs.length - 1, 11, gfn(s), { ...o, post: swg(s), cell: (i, j) => tg(i, j) ? c(i, j) : null }); this.gateInside(K, s, swg(s), burnt); } const ci = gc(s, 1); this.skin(K, 'cloth', gs.length - 1, 11, gfn(s, -.018), { ...o, inv: 1, col: K.lining, cell: (i, j) => tg(i, j) ? null : ci(i, j) }); }
    if (S.gates) this.vanTrim(K, g, sup, gp, run, flat, BK);
    // wipers, mirrors
    this.B.tag = 'd'; if (!burnt) { const w = (z0, z1, h) => { const p = gp({ X: sup(z0), Z: z0 }, .07, .014), q = gp({ X: sup(Math.abs(z1)), Z: z1 }, h, .014); this.B.beam('rubber', new V3(...p), new V3(...q), .008, .006, 0xffffff, 4); const m = gp({ X: sup(z1), Z: z1 }, h - .015, .018), k = gp({ X: sup(z1 + .55), Z: z1 + .55 }, h - .06, .018); this.B.beam('rubber', new V3(...m), new V3(...k), .007, .007, 0xffffff, 4); }; w(.02, -.45, .22); w(-.6, -.72 + .9, .2); }
    if (!burnt) for (const s of [-1, 1]) if (S.mir !== s) { const [mx, my] = S.mirror, mm = { ctr: new V3(mx, my, s * (b + .07)), sym: 0 }, sec = [[-.045, -.055], [-.045, .055], [.012, .06], [.058, .034], [.06, -.03], [.012, -.06], [-.045, -.055]]; if (door && s > 0) mm.post = swing; this.skin(K, 'rubber', 6, 5, (i, j) => { const k = [0, .9, 1, .96, .86, 0][j], z = [-.06, -.06, 0, .06, .1, .1][j]; return [mx + sec[i][0] * k + z * -.12, my + sec[i][1] * k, s * (b + .075 + z)]; }, { col: PL, ...mm }); this.skin(K, 'cloth', 1, 1, (i, j) => [mx - .02 + i * .07, my - .06 + j * .04, s * (b - .1 + j * .14)], { col: 0x1c1c1c, ...mm }); this.skin(K, 'chrome', 2, 1, (i, j) => [mx - .047 - i * .011, my - .042 + j * .084, s * (b + .02 + i * .072)], { ...mm, ctr: new V3(mx + 1, my, s * (b + .07)) }); }
    this.B.tag = T0; this.B.box('rubber', 0, sill - .02, 0, (ends[1].x - .25) * 2, .05, b * 1.55, { bottom: true, flat: 1 });
  }
  car(x, z, yaw, kind = 'sedan') {
    const B = this.B, burnt = this.r() < .3, col0 = burnt ? 0x6a5648 : this.rp([0x6d7378, 0x7c2f28, 0x2f4a5c, 0xa39d8c, 0x3d4a3a, 0x8a8a86, 0x23262b]), van = kind === 'van', tilt = this.rr(-.02, .02); let door = 0, hood = false; if (!van) { if (this.r() < .4) door = this.rr(.7, 1.2); hood = this.r() < .3; } const wh = [0, 1, 2, 3].map(() => this.r() < .92), W = van ? 1.9 : 1.76, L = van ? 2.42 : 2.2;
    for (let i = 7 + (burnt ? 0 : 2) + wh.filter(q => q || burnt).length; i > 0; i--) dr();   // hold the shared decoration stream in step, so nothing else in town changes
    const o0 = B.world(x, 0, z), keep = DR; setDR(mulberry(Math.floor(Math.abs(o0.x * 131.7 + o0.z * 977.3) * 10) + 11));   // each wreck draws its wear from its own position
    const base = new THREE.Color(col0).multiplyScalar(burnt ? 1 : 1.2), b = van ? .945 : .872, R = .33, wx = [-1.35, 1.38], lit = !burnt && dr() < .15, sd = dr(50), rust = burnt ? 1 : dr(.15, 1), dirt = dr(.35, 1), seg = (P) => (q) => { for (let i = 0; i < P.length - 1; i++) if (q <= P[i + 1][0]) { const t = clamp((q - P[i][0]) / (P[i + 1][0] - P[i][0])); return lerp(P[i][1], P[i + 1][1], lerp(t, t * t * (3 - 2 * t), .35)); } return P[P.length - 1][1]; };
    // wear: knocks as soft directional pushes, so panels, trim and lamps all move together
    const dents = [], top = van ? 1.6 : 1.2; for (let i = 0, n = 2 + Math.floor(dr(4)); i < n; i++) { const s = dpick([-1, 1]); dents.push([dr(-2, 2), dr(.4, .82), s * b, dr(.16, .34), 0, 0, -s * dr(.018, .05)]); } if (dr() < (burnt ? .7 : .4)) { const e = dr() < .65 ? 1 : -1; dents.push([e * L, dr(.45, .7), dr(-.75, .75), dr(.3, .5), -e * dr(.06, .15), dr(-.02, .02), 0]); } if (dr() < .45 || burnt) dents.push([dr(-1, .2), van ? 1.95 : 1.42, dr(-.4, .4), dr(.25, .45), 0, -dr(.03, .08), 0]); if (dr() < .4) dents.push([dr(1.2, 1.8), .9, dr(-.4, .4), dr(.2, .35), 0, -dr(.02, .05), 0]);
    const Rc = [.16, .052, .02], Dc = [.12, .092, .062], mix = (C, c, k) => { C.r = lerp(C.r, c[0], k); C.g = lerp(C.g, c[1], k); C.b = lerp(C.b, c[2], k); }, wear = (base) => (p, C, n) => {
      C.copy(base); const a = lump(p.x * 2.1 + sd, p.y * 2.7, p.z * 2.1 + 3), c = lump(p.x * 6.5 + sd, p.y * 6.5, p.z * 6.5); if (burnt) { mix(C, [.2, .085, .035], sstep(.35, .7, a)); mix(C, [.035, .032, .03], sstep(.5, .8, c)); mix(C, [.3, .27, .24], sstep(.62, .9, 1 - a) * .7); return; }
      if (p.y > .8) { const f = sstep(.45, .8, a) * .35 * rust, l = (C.r + C.g + C.b) / 3 * 1.2 + .03; mix(C, [l, l, l * .97], f); } let q = 1; for (const w of wx) q = Math.min(q, Math.abs(Math.hypot(p.x - w, p.y - R) - R * 1.16) * 7); q = Math.min(q, Math.max(0, p.y - .21) * 6); mix(C, Rc, sstep(.42, .75, c + rust * .3 - q * .55) * .85); mix(C, Dc, clamp((1 - sstep(.22, .62, p.y)) * dirt * (.35 + .6 * a)) * .8); };
    const g = dr(5, 13), g2 = burnt ? 2 : g, K = { ctr: new V3(0, .55, 0), dent: (p) => { for (const d of dents) { const q = ((p.x - d[0]) ** 2 + (p.y - d[1]) ** 2 + (p.z - d[2]) ** 2) / (d[3] * d[3]); if (q < 6) { const e = Math.exp(-q); p.x += d[4] * e; p.y += d[5] * e; p.z += d[6] * e; } } }, paint: wear(base), patch: wear(new THREE.Color(dpick([0x6d7378, 0x8a8a86, 0x7c2f28, 0x23262b]))), uo: dr(), vo: dr(), ts: dr(.75, 1.25), rot: dr() < .5, plastic: new THREE.Color(5, 5, 5.2), trim: new THREE.Color(dpick([0x3a3632, 0x4a4238, 0x343a40])), lining: new THREE.Color(burnt ? 0x14110f : 0x55514a), plate: dpick([0xd8d4c4, 0xc9b46a, 0xcfd0cc]), bump: (p, C) => { const a = lump(p.x * 3 + sd, p.y * 5, p.z * 4), l = (g2 + 3 * a) * .0040; C.setRGB(l / .004, l / .004, l / .0039); mix(C, [15, 12, 9], clamp((1 - sstep(.24, .42, p.y)) * dirt * .55 + sstep(.6, .85, a) * .25)); } };
    const blank = dr() < .22 ? dpick([-1, 1]) : 0, spec = van ? {
      E: seg([[-2.42, .97], [1.2, .985], [1.7, .965], [2.1, .89], [2.42, .78]]), crown: (x) => x > 1.5 ? .03 : .01, r3: seg([[-2.1, .58], [-1.7, .55], [1.7, .55], [2.1, .56]]), r4: seg([[-2.1, .86], [-1.6, .745], [1.6, .735], [2.1, .72]]), xs: [-2.25, -2.0, -1.86, -.86, -.45, -.06, .45, .97, 1.82, 1.955, 2.1], F: { x: 2.38, a: .4, n: 4.2, zs: [0, .2, .4, .45, .62, .78, .87], gr: .4, l0: .45, l1: .78, bars: 4 }, T: { x: 2.39, a: .2, n: 4.5, zs: [0, .3, .55, .78, .9], l0: .8 }, tailgate: 1, capF: 1.0, capR: -2.0, spF: 1.6, spR: -2.1, hoodX: 1.755, dr: [.97, -.06, -.86], mould: [[-.08, .95, 1], [-.84, -.08, 0]], handles: [[.08, 1], [-.72, 0]], hy: .785, mirror: [1.12, 1.1], rear: (q) => q(-.86).map((y, j) => [-.86, j ? y : y + .005]),
      G: { n: 10, y0: .955, y1: 1.87, f: [1.8, 1.0], r: [-2.362, -2.315], w: [.914, .825], bow: .04, crown: .08, st: [['z', 0, 'W'], ['z', .35, 'W'], ['z', .65, 'W'], ['z', .84, 'k'], ['z', .86, 'P'], ['x', .91, 'P'], ['x', .84, 'k'], ['x', .825, 'G'], ['x', .55, 'G'], ['x', .3, 'k'], ['x', .285, 'B'], ['x', .24, 'P'], ['x', 0, 'P'], ['x', -.35, 'P'], ['x', -.7, 'P'], ['x', -.94, 'P'], ['r', .853, 'k'], ['r', .76, 'k'], ['r', .74, 'R'], ['r', .4, 'R'], ['r', .13, 'k'], ['r', .1, 'P'], ['r', 0, 'P']] }
    } : {
      E: seg([[-2.17, .905], [-1.9, .925], [-1.4, .93], [0, .905], [1, .885], [1.5, .866], [1.9, .815], [2.17, .745]]), crown: (x) => x > 1.6 ? lerp(.032, .014, clamp((x - 1.6) / .5)) : x < -1.6 ? .018 : .032, r3: seg([[-2.0, .6], [-1.7, .55], [1.7, .54], [2.0, .545]]), r4: seg([[-2.0, .775], [-1.6, .74], [-1.35, .735], [1.38, .722], [1.75, .705], [2.0, .678]]), xs: [-2.05, -1.955, -1.84, -.86, -.57, -.28, .02, .32, .6, .86, 1.82, 1.955, 2.04], F: { x: 2.165, a: .4, n: 4.2, zs: [0, .18, .36, .405, .56, .715, .8], gr: .36, l0: .405, l1: .715, bars: 5 }, T: { x: 2.17, a: .36, n: 4.4, zs: [0, .22, .44, .6, .72, .8], l0: .44 }, capF: .62, capR: -1.3, spF: 1.3, spR: -1.5, hoodX: 1.005, dr: [.86, -.28, -.93], mould: [[.87, .985, 0], [-.265, .845, 1], [-.92, -.295, 0]], handles: [[-.13, 1], [-1.02, 0]], hy: .668, mirror: [.74, .955],
      rear: (q) => [[-1.19, .925], [-1.19, .86], [-1.185, .78], [-1.16, .72], [-1.1, .67], [-1.028, .6], [-.955, .474], [-.93, .33], [-.93, .215]],
      G: { n: 6, y0: .9, y1: 1.352, f: [1.03, .3], r: [-1.68, -1.0], w: [.798, .605], bow: .03, crown: .062, st: [['z', 0, 'W'], ['z', .35, 'W'], ['z', .65, 'W'], ['z', .83, 'k'], ['z', .85, 'P'], ['x', .905, 'k'], ['x', .888, 'G'], ['x', .6, 'G'], ['x', .3, 'G'], ['x', .06, 'k'], ['x', .045, 'B'], ['x', -.03, 'k'], ['x', -.045, 'g'], ['x', -.35, 'g'], ['x', -.62, 'k'], ['x', -.64, 'P'], ['x', -.8, 'P'], ['x', -.9, 'P'], ['r', .82, 'k'], ['r', .8, 'R'], ['r', .5, 'R'], ['r', .25, 'R'], ['r', 0, 'R']] } };
    B.at(x, 0, z, yaw, () => {
      const drop = [], flat = wh.map(() => !burnt && dr() < .4), capd = dr() < .6, V = V3; wx.forEach((q, i) => [-1, 1].forEach((s, j) => { const k = j * 2 + i, on = wh[k], gy = this.under(q, s * (b - .118)); drop.push([q, s, (burnt ? R * .34 : on && flat[k] ? R * .15 : 0) - gy]); B.at(0, gy, 0, 0, () => { if (on || burnt) this.wheel(q, s, s * (b - .118), R, { flat: flat[k], gone: burnt, w: .84, cap: capd && !burnt && dr() < .8, rim: burnt ? 0x5a4538 : capd ? 0x9a9a96 : 0x6a6660 }); else { B.box('concrete', q, 0, s * (W / 2 - .2), .3, .2, .3); B.cyl('metal', q, R, s * (b - .2), .13, .13, .05, 0x6a4a38, 14, PI / 2); } }); })); this.stain('shade', 8, 3, (u, v) => [lerp(-L - .22, L + .22, u), lerp(b + .24, -b - .24, v)], 0x030303, .008);
      // sit the body on whatever its four corners are doing
      const m0 = B.m.clone(), av = drop.reduce((a, d) => a + d[2], 0) / 4, roll = drop.reduce((a, d) => a + d[1] * d[2], 0) / 4 / (b - .12), pitch = drop.reduce((a, d) => a + Math.sign(d[0]) * d[2], 0) / 4 / 1.36; B.m.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(roll, 0, -pitch)).setPosition(0, -av, 0));
      const VR = mulberry(Math.floor(Math.abs(o0.x * 33.1 + o0.z * 71.9) * 10) + 2), vq = (a, c) => a + VR() * (c - a), room = van && Physics.free(B.world(-3.3, 0, 0).x, B.world(-3.3, 0, 0).z, .8, .2, 1.8), wide = VR() < .5 ? 1 : -1, VS = { burnt, what: Math.floor(VR() * 3), rack: !burnt && VR() < .45, gates: { [wide]: room ? vq(1.0, 1.75) : vq(.2, .4), [-wide]: room ? vq(.12, .7) : vq(.04, .15) } }; VS.blood = van && !burnt && VS.what < 2; if (VS.blood) K.bloody = 1;
      this.carBody({ gates: van && VS.gates, b, R, wheels: wx, burnt, hood, hoodA: dr(.75, 1.05), door, noGlass: burnt, miss: [dr() < .2 ? 'W' : '', dr() < .2 ? 'R' : '', dr() < .25 ? 'G1' : '', dr() < .25 ? 'G-1' : '', dr() < .15 ? 'g1' : '', dr() < .15 ? 'g-1' : ''], blind: dr() < .3 ? dpick([-1, 1]) : 0, tail: dr() < .2 ? dpick([-1, 1]) : 0, mir: dr() < .35 ? dpick([-1, 1]) : 0, lost: dr() < .12 ? dpick([-1, 1]) : 0, plate: dr() < .6, patch: !burnt && dr() < .18, hc: dr() < .3 ? 'chrome' : 'rubber', ...spec }, K);
      if (van) this.cargo(VS, K, b, base.clone().multiplyScalar(.8), sd);
      B.tag = 'd';
      // cabin
      const sc = burnt ? 0x1a1614 : dpick([0x3a3836, 0x4b4339, 0x353a42]); B.box('rubber', van ? 1.35 : .74, .62, 0, .34, .26, W * .8, { bevel: .05, col: new THREE.Color(3, 3, 3) }); for (const s of [-1, 1]) this.seat(van ? .62 : .12, .34, s * .37, sc); if (!van) this.seat(-.78, .34, 0, sc, 1.2); B.geo('rubber', new THREE.TorusGeometry(.17, .014, 6, 18), van ? 1.1 : .5, .86, -.37, 0, PI / 2, .35); B.box('cloth', van ? 0 : -.2, .26, 0, L * 1.3, .02, W * .8, { col: 0x1c1a18, flat: 1 });
      if (hood) { B.box('rubber', 1.5, .3, 0, .95, .3, 1.2, { flat: 1 }); B.box('metal', 1.5, .5, 0, .5, .24, .5, { col: 0x5a5650 }); B.box('metal', 1.5, .74, 0, .34, .05, .3, { col: 0x8a857c }); B.box('rubber', 1.78, .56, .42, .2, .2, .28, { col: new THREE.Color(6, 6, 6) }); B.cyl('metal', 1.35, .78, -.3, .12, .12, .08, 0x3a3834, 12); B.box('metal', 1.98, .5, 0, .05, .2, .9, { col: 0x3a3834 }); }
      B.tag = ''; B.m.copy(m0);
      if (VS.blood) { const l = room ? vq(2.6, 3.8) : 1.2, bend = vq(-1.1, 1.1); this.stain('drag', 16, 3, (u, v) => [-2.42 - l * u, bend * u * u - (v - .5) * lerp(.72, .5, u)], 0x40100a); this.stain('pool', 4, 4, (u, v) => [-2.72 + (u - .5) * .95, -(v - .5) * .9 + .05], 0x310c08, .015); }
      if (van && !burnt && VS.what === 2 && room) this.suitcase(-3.2, this.under(-3.2, .7), .7, .8, 0x4a3022);
      if (lit) { const p = B.world(-(van ? 2.36 : 2.1), .62, W / 2 - .2); this.hazards = this.hazards || []; this.hazards.push(p.clone()); }
      B.solid(0, 0, 0, L * 2 + (van ? .16 : .1), .93, W, { mat: 'metal' }); van ? B.solid(-.4, .9, 0, 3.9, 1.05, W - .1, { mat: 'metal', novault: 1 }) : B.solid(-.45, .9, 0, 2.0, .56, W - .3, { mat: 'metal' });
    });
    setDR(keep);
  }
  /* ---- buses and vans ---- */
  /** Cells of the extra rows in the graffiti atlas, as [u0, v0, u1, v1]. */
  mark(n) { const [x, y, w, h] = { drag: [0, 1024, 1024, 128], hands: [0, 1152, 256, 384], hand: [256, 1152, 256, 384], soot: [512, 1152, 256, 256], pool: [768, 1152, 256, 256], shade: [512, 1408, 128, 128], blind: [640, 1408, 384, 64], help: [640, 1472, 384, 64] }[n]; return [(x + 2) / 1024, 1 - (y + h - 2) / 1536, (x + w - 2) / 1024, 1 - (y + 2) / 1536]; }
  /** Height of the drawn surface under a local point: the road mesh is a 0.5 m grid, so interpolate that grid, not the function. */
  under(x, z) { const o = this.B.world(0, 0, 0).y, p = this.B.world(x, 0, z), kd = kerbDist(p.x, p.z); if (kd <= 0) return o > .05 ? 0 : .152 - o; const a = (p.x + 86) * 2, b = (p.z + 86) * 2, i = Math.floor(a), j = Math.floor(b), h = (i, j) => groundH(i / 2 - 86, j / 2 - 86); return lerp(lerp(h(i, j), h(i + 1, j), a - i), lerp(h(i, j + 1), h(i + 1, j + 1), a - i), b - j) - o; }
  /** Stain on the ground, draped over camber and potholes. fn(u,v) → [x,z]. */
  stain(n, nu, nv, fn, col, lift = .012) { const [a, b, c, d] = this.mark(n); this.B.grid('graf', nu, nv, (i, j) => { const [x, z] = fn(i / nu, j / nv); return [x, this.under(x, z) + lift, z]; }, { col, uv: (i, j) => [lerp(a, c, i / nu), lerp(b, d, j / nv)] }); }
  /** Stain on a vehicle surface, carried along by its dents. fn(u,v) → [x,y,z]. */
  smear(K, n, nu, nv, fn, col, o = {}) { const [a, b, c, d] = this.mark(n); this.B.grid('graf', nu, nv, (i, j) => { const p = new V3(...fn(i / nu, j / nv)); K.dent(p); o.post && o.post(p); return [p.x, p.y, p.z]; }, { col, flip: o.flip, uv: (i, j) => [lerp(a, c, i / nu), lerp(b, d, j / nv)] }); }
  suitcase(x, y, z, ry, col, o = {}) { const B = this.B, h = o.h || .24, W = o.w || .62, D = o.d || .42; B.at(x, y, z, ry, () => { B.box('cloth', 0, 0, 0, W, h, D, { col, bevel: .035 }); B.box('rubber', 0, h * .5 - .006, 0, W + .008, .012, D + .008, { flat: 1, bottom: true }); for (const s of [-.3, .3]) B.box('rubber', s * W, -.004, 0, .035, h + .012, D + .012, { flat: 1 }); B.beam('rubber', new V3(-.07, h * .5, D / 2 + .03), new V3(.07, h * .5, D / 2 + .03), .01, .01, 0xffffff, 5); }); }
  /** A zipped body bag: one closed loft with the weight settled low, a zip line and two straps. Lies along local x, head at +x. */
  bodyBag(x, y, z, ry, sd) {
    const B = this.B, R = [[-.93, .05, .05], [-.88, .15, .15], [-.78, .20, .15], [-.55, .19, .11], [-.3, .22, .13], [0, .27, .16], [.28, .30, .18], [.48, .29, .165], [.62, .20, .11], [.76, .19, .15], [.88, .15, .12], [.95, .05, .04]];
    const at = (t, a, off = 0) => { let i = 0; while (i < R.length - 2 && t > R[i + 1][0]) i++; const f = clamp((t - R[i][0]) / (R[i + 1][0] - R[i][0])), w = lerp(R[i][1], R[i + 1][1], f), h = lerp(R[i][2], R[i + 1][2], f), n = (lump(t * 7 + sd, a * 2.2, sd) - .5) * .06 + (lump(t * 19 + sd, a * 5, sd) - .5) * .025, c = Math.cos(a), s = Math.sin(a), k = 1 + n + off; return [t, Math.max(0, h * .8 + (s < 0 ? s * h * .8 : s * h * 1.25) * k), c * w * (1 + n * 1.6 + off) * (s < 0 ? 1.12 : 1)]; };
    B.at(x, y, z, ry, () => { const K = { ctr: new V3(0, .12, 0), dent: () => {}, uo: sd, vo: 0, ts: 1.6 }, n = 26, b = new THREE.Color(0x0e1113), w = new THREE.Color(0x1f2427); this.skin(K, 'cloth', 16, n, (i, j) => at(lerp(-.93, .95, j / n), i / 16 * TAU), { col: (p, C) => C.copy(b).lerp(w, clamp((p.y - .1) * 3 + lump(p.x * 9, p.y * 9, p.z * 9) * .5 - .2)) }); this.skin(K, 'metal', 1, 18, (i, j) => { const t = lerp(-.86, .88, j / 18), a = PI / 2 + (i - .5) * .07 + .16; return at(t, a, .025); }, { col: 0x55585a }); for (const t of [-.42, .34]) this.skin(K, 'rubber', 10, 1, (i, j) => at(t + j * .05, lerp(-.25, PI + .25, i / 10), .03), { col: new THREE.Color(9, 8, 6) }); });
  }
  /** Rolled opening with rounded corners, a rubber gasket and glass set back in it. P(x, y, off) → surface point, x in 0..w. */
  pane(K, P, w, y0, y1, o = {}) {
    const loop = (d, sq, r = .055) => { const a = []; for (const [cx, cy, a0] of [[1, 0, -PI / 2], [1, 1, 0], [0, 1, PI / 2], [0, 0, PI]]) for (let k = 0; k < 3; k++) { const X = cx ? w - d - r : d + r, Y = cy ? y1 - d - r : y0 + d + r, t = a0 + k * PI / 4, ux = Math.cos(t), uy = Math.sin(t), m = sq ? 1 / Math.max(Math.abs(ux), Math.abs(uy)) : 1; a.push([X + ux * r * m, Y + uy * r * m]); } a.push(a[0]); return a; };
    const g = [loop(-.014, 1), loop(.016), loop(.026)], off = [.003, .010, -.045], BK = new THREE.Color(1.6, 1.6, 1.6), D = -.032, st = o.state || 'ok';
    this.skin(K, o.burnt ? 'metal' : 'rubber', 12, 2, (i, j) => P(g[j][i][0], g[j][i][1], off[j]), { col: o.burnt ? 0x2a211c : BK, sym: 0 });
    const G = { ...K, rot: false }, tex = (cr) => { const a = P(w / 2, 1, D), ts = cr ? .55 : .42; G.ts = ts; G.uo = (cr ? .29 : .75) - (a[0] + a[2]) * ts + (cr ? dr(-.06, .06) : 0); G.vo = (cr ? .67 : .74) - (y0 + y1) / 2 * ts + (cr ? dr(-.08, .08) : 0); }, yb = o.bar || y1, n = o.nu || 2;
    if (o.bar) this.skin(K, 'metal', n, 2, (i, j) => P(lerp(.02, w - .02, i / n), yb + (j - 1) * .016, [-.03, -.008, -.03][j]), { col: o.burnt ? 0x2e241e : 0x6c6a64 });
    if (st === 'out') return;
    if (st === 'broken') { tex(1); const e = loop(.02), c = [w * dr(.35, .65), lerp(y0, y1, dr(.45, .7))], L = []; for (let i = 0; i < 12; i++) { L.push(e[i]); L.push([(e[i][0] + e[i + 1][0]) / 2, (e[i][1] + e[i + 1][1]) / 2]); } L.push(L[0]); const k = L.map((q, i) => i % 2 ? dr(.12, .62) : dr(0, .12)); k[24] = k[0]; this.skin(G, 'carglass', 24, 1, (i, j) => { const q = L[i], f = j * k[i]; return P(lerp(q[0], c[0], f), lerp(q[1], c[1], f), D); }); return; }
    for (const [a, b, up] of o.bar ? [[y0, yb], [yb, y1, 1]] : [[y0, y1]]) { if (up && dr() < .28) continue; tex(st === 'crack' && !up); this.skin(G, 'carglass', n, 1, (i, j) => P(lerp(.018, w - .018, i / n), lerp(a + .012, b - .012, j), up ? D + .012 : D)); }
    if (o.mark) { const [m, c, u0, u1, v0, v1] = o.mark; this.smear(K, m, n, 3, (u, v) => P(lerp(u0, u1, u) * w, lerp(y0, y1, lerp(v0, v1, v)), D - .012), c, { flip: o.flip }); }
  }
  /** Rest a body on its four contact patches. D = [x, side, drop]; returns the pose for B.m. */
  settle(D, hw, hx) { const av = D.reduce((a, d) => a + d[2], 0) / 4, roll = D.reduce((a, d) => a + d[1] * d[2], 0) / 4 / hw, pitch = D.reduce((a, d) => a + Math.sign(d[0]) * d[2], 0) / 4 / hx; return new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(roll, 0, -pitch)).setPosition(0, -av, 0); }
  bus(x, z, yaw, col = 0x8a7a3a) {
    const B = this.B, gx = this.rr(-2, 2), g1 = this.rp([0, 2, 5]), gx2 = this.rr(-2, 2), g2 = this.rp([0, 2, 5]);
    for (let i = 0; i < 20; i++) dr();   // hold the shared decoration stream in step
    const o0 = B.world(x, 0, z), keep = DR; setDR(mulberry(Math.floor(Math.abs(o0.x * 91.7 + o0.z * 613.3) * 10) + 5));
    B.at(x, 0, z, yaw, () => { this.coach(col, [g1, gx, g2, gx2], x > 30 ? 2 : x < -10 ? 1 : 0); B.solid(0, 0, 0, 10.7, 2.9, 2.5, { mat: 'metal' }); });
    // Add a rear/side climbing ladder so the player can climb up onto every bus roof and parkour across
    B.at(x, 0, z, yaw, () => { this.addLadder(5.48, 0, 2.95, PI / 2); });
    setDR(keep);
  }
  /** City bus, nose at +x, kerb side at +z. kind 0: engine fire at the back; 1: abandoned whole; 2: fire at the front. */
  coach(col, tags, kind) {
    const B = this.B, b = 1.25, X = 5.28, R = .47, Ra = .545, sill = .34, TOP = 2.56, wx = [-2.55, 3.0], sd = dr(50), T0 = B.tag, fc = kind === 0 ? -4.1 : kind === 2 ? 3.7 : 99, fw = kind === 0 ? 1.75 : 1.5;
    const burn = (x, y = 1.5) => 1 - sstep(fw - .45, fw + .55, Math.abs(x - fc) + (lump(x * 1.7 + sd, y * 1.6, 7) - .5) * 1.1), F = { x: X, a: .42, n: 3.0 }, T = { x: X, a: .24, n: 3.6 }, BK = new THREE.Color(1, 1, 1), PL = new THREE.Color(4.6, 4.6, 4.7);
    // wear: base coat in two tones, chalking, scrapes, rust at seams and arches, road dirt, and whatever the fire did
    const base = new THREE.Color(col).multiplyScalar(.92), cream = new THREE.Color(0x9b9684).lerp(base, .16), mix = (C, c, k) => { C.r = lerp(C.r, c[0], k); C.g = lerp(C.g, c[1], k); C.b = lerp(C.b, c[2], k); };
    const wear = (bc) => (p, C) => { C.copy(bc); const a = lump(p.x * 1.4 + sd, p.y * 2.1, p.z * 1.4 + 3), c = lump(p.x * 5.3 + sd, p.y * 5.3, p.z * 5.3), l = (C.r + C.g + C.b) / 3; mix(C, [l * 1.1 + .02, l * 1.08 + .02, l + .015], sstep(.4, .85, a) * .45);
      let q = 1; for (const w of wx) q = Math.min(q, Math.abs(Math.hypot(p.x - w, p.y - R) - Ra) * 5); q = Math.min(q, Math.max(0, p.y - sill) * 5, Math.abs(p.y - 1.27) * 7 + .25, Math.max(0, Math.abs(p.y - 2.5) * 5 + .2)); mix(C, [.155, .052, .02], sstep(.5, .85, c + .32 - q * .55) * .85); mix(C, [.105, .083, .058], clamp((1 - sstep(.4, 1.15, p.y)) * (.35 + .75 * a)) * .85); mix(C, [.05, .046, .04], sstep(2.5, 2.7, p.y) * (.35 + .4 * c));
      const f = burn(p.x, p.y), up = sstep(.5, 1.5, p.y); if (f > 0) { const k = clamp(f * 1.5) * (.35 + .65 * up); mix(C, [.021, .019, .018], k); mix(C, [.19, .078, .034], k * f * sstep(.42, .7, a) * .9); mix(C, [.23, .205, .18], k * f * sstep(.66, .86, c) * .6); } };
    const dents = [[dr(-3, 3), .75, b, .5, 0, 0, -.07], [dr(-4, 3), .8, -b, .55, 0, 0, .08], [X, .7, dr(-.8, .8), .5, -.09, 0, 0], [dr(-2, 2), 2.93, .3, .8, 0, -.05, 0], [dr(1, 2.4), 1.1, -b, .3, 0, 0, .05]]; if (kind === 2) dents.push([X, .8, -.7, .7, -.16, .02, 0]);
    const K = { ctr: new V3(0, 1.45, 0), paint: wear(base), uo: dr(), vo: dr(), ts: .9, rot: false, dent: (p) => { for (const d of dents) { const q = ((p.x - d[0]) ** 2 + (p.y - d[1]) ** 2 + (p.z - d[2]) ** 2) / (d[3] * d[3]); if (q < 6) { const e = Math.exp(-q); p.x += d[4] * e; p.y += d[5] * e; p.z += d[6] * e; } } if (p.y > 2.3 && fc < 90) p.y -= .13 * sstep(2.3, 2.9, p.y) * Math.pow(burn(p.x), 2) * (.6 + .5 * lump(p.x * 2, 1, p.z * 2)); } }, top2 = wear(cream);
    // ---- running gear: wheels on the real road, body resting on them ----
    const drop = []; this.stain('shade', 14, 4, (u, v) => [lerp(-5.75, 5.75, u), lerp(1.68, -1.68, v)], 0x030303, .008);
    for (const w of wx) for (const s of [-1, 1]) { const gone = burn(w) > .6, flat = !gone && (kind === 0 ? s > 0 : dr() < .5), g = this.under(w, s * 1.05); drop.push([w, s, R * (gone ? .34 : flat ? .15 : 0) - g]); B.at(0, g, 0, 0, () => { this.wheel(w, s, s * (w < 0 ? .98 : 1.06), R, { flat, gone, w: w < 0 ? 1.25 : .82, rim: gone ? 0x4a3a30 : 0x6e6a62 }); B.cyl('metal', w, R * (gone ? .66 : flat ? .85 : 1), s * 1.14, .085, .075, .12, gone ? 0x3a2c24 : 0x55514a, 10, PI / 2); }); }
    const m0 = B.m.clone(); B.m.multiply(this.settle(drop, 1.0, 2.78));
    // ---- the surface every part is sampled from ----
    const atX = (x) => { const e = x > 0 ? F : T, q = Math.abs(x) - (X - e.a); if (q <= 0) return { x, z: b, nx: 0, nz: 1 }; const t = Math.min(.9999, q / e.a), z = b * Math.pow(1 - Math.pow(t, e.n), 1 / e.n), nx = Math.pow(t, e.n - 1) / e.a, nz = Math.pow(z / b, e.n - 1) / b, l = Math.hypot(nx, nz); return { x, z, nx: Math.sign(x) * nx / l, nz: nz / l }; };
    const atZ = (z, e) => { const E = e > 0 ? F : T, t = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(z) / b, E.n)), 1 / E.n), nx = Math.pow(t, E.n - 1) / E.a, nz = Math.sign(z) * Math.pow(Math.abs(z) / b, E.n - 1) / b, l = Math.hypot(nx, nz); return { x: e * (X - E.a + E.a * t), z, nx: e * nx / l, nz: nz / l }; };
    const ins = (q, y) => .045 * Math.pow(clamp((.8 - y) / .46), 2) + .075 * Math.pow(clamp((y - 1.25) / 1.31), 1.6) + (q.nx > 0 ? .15 * q.nx * q.nx * Math.pow(clamp((y - 1.05) / 1.5), 1.5) : q.nx < 0 ? .06 * q.nx * q.nx * clamp((y - 1.3) / 1.2) : 0), pt = (q, y, off = 0) => { const i = ins(q, y) - off; return [q.x - q.nx * i, y, q.z - q.nz * i]; };
    const arch = (x) => { for (const w of wx) { const d = Math.abs(x - w); if (d < Ra) return Math.max(sill, R + Math.sqrt(Ra * Ra - d * d)); } return sill; }, ROW = [.42, .66, .88, 1.08, 1.2, 1.34, 1.65, 1.95, 2.24, 2.4, TOP], rows = (q) => { const y0 = q.y0 ?? arch(q.x); return q.Y || (q.Y = [y0, ...ROW.map(y => y0 > sill && y < 1.08 ? y0 + (1.08 - y0) * (y - sill) / (1.08 - sill) : y)]); };
    const D1 = [3.84, 4.82], D2 = [-.55, .6], WIN = { 1: [[-4.78, -3.7], [-3.6, -2.52], [-2.42, -1.55], [-1.45, -.66], [.71, 1.72], [1.82, 2.74], [2.84, 3.73]], [-1]: [[-4.78, -3.7], [-3.6, -2.52], [-2.42, -1.34], [-1.24, -.16], [-.06, 1.02], [1.12, 2.2], [2.3, 3.38], [3.48, 4.12], [4.22, 4.8]] };
    const FZ = [0, .035, .4, .75, 1.08, 1.17], RZ = [0, .45, .88, 1.05, 1.17], rf = [.018, .07, .2, .45, .75, 1];
    for (const s of [-1, 1]) {
      const W = WIN[s], xs = [...new Set([...W.flatMap(([p, q]) => [p, lerp(p, q, .33), lerp(p, q, .67), q]), -4.98, 4.86, ...(s > 0 ? [...D1, ...D2, (D1[0] + D1[1]) / 2, .02] : [])].map(v => +v.toFixed(3)))], st = RZ.map(q => atZ(q, -1)); for (const w of wx) for (const c of [-.95, -.8, -.55, -.27, 0, .27, .55, .8, .95]) xs.push(w + c * Ra); xs.sort((p, q) => p - q);
      for (const x of xs) { for (const w of wx) if (Math.abs(x - (w - Ra * .95)) < 1e-6) st.push({ ...atX(w - Ra - .001), y0: sill }, { ...atX(w - Ra + .001), y0: R }); st.push(atX(x)); for (const w of wx) if (Math.abs(x - (w + Ra * .95)) < 1e-6) st.push({ ...atX(w + Ra - .001), y0: R }, { ...atX(w + Ra + .001), y0: sill }); }
      for (const q of FZ.slice().reverse()) st.push(atZ(q, 1)); const nu = st.length - 1, arc = [0]; for (let i = 1; i <= nu; i++) arc.push(arc[i - 1] + Math.hypot(st[i].x - st[i - 1].x, st[i].z - st[i - 1].z));
      const fn = (off) => (i, j) => { const q = st[i], Y = rows(q); if (j < 12) { const p = pt(q, Y[j], off); p[2] *= s; return p; } const e = pt(q, TOP, off), f = rf[j - 12]; return [lerp(e[0], clamp(e[0], -4.5, 4.35), f), TOP + off + .365 * Math.pow(1 - Math.pow(1 - f, 2.3), 1 / 2.3), e[2] * (1 - f) * s]; };
      const hole = (i, j) => { const p = st[i], r = st[i + 1], m = (p.x + r.x) / 2, mz = (p.z + r.z) / 2; if (m > 4.87) return j >= 4 && j < 9 && mz > .035 && mz < 1.08; if (m < -5.06) return j >= 7 && j < 9 && mz < .88; if (s > 0 && j >= 1 && j < 9 && ((m > D1[0] && m < D1[1]) || (m > D2[0] && m < D2[1]))) return true; return j >= 6 && j < 9 && W.some(([p, q]) => m > p && m < q); };
      this.skin(K, 'carpaint', nu, 17, fn(0), { arc, sym: 1, col: K.paint, top: (i, j) => j > 12, cell: (i, j) => hole(i, j) ? null : j > 4 ? { id: 'u', col: top2 } : 0 });
      const lin = new THREE.Color(0x4a4a44); /* single-sided, so the near wall's lining costs nothing from outside */ this.skin(K, 'metal', nu, 17, fn(-.07), { arc, inv: 1, sym: 1, col: (p, C) => { C.copy(lin).multiplyScalar(.75 + .4 * lump(p.x * 2, p.y * 3, sd)); const f = burn(p.x, p.y); mix(C, [.012, .011, .01], clamp(f * 1.4)); }, top: (i, j) => j > 12, cell: (i, j) => j < 2 || hole(i, j) ? null : 0 });
      // arch lips and dark wells
      for (const w of wx) { const ap = (i, r) => { const a = lerp(-.2, PI + .2, i / 14); return [w - Math.cos(a) * r, R + Math.sin(a) * r]; }; this.skin(K, 'rubber', 14, 3, (i, j) => { const [x, y] = ap(i, Ra + [.045, .03, -.004, -.004][j]), p = pt(atX(x), Math.max(y, sill), [.002, .024, .02, -.05][j]); p[2] *= s; return p; }, { col: PL, ctr: new V3(w, R - .2, 0) }); this.skin(K, 'rubber', 12, 2, (i, j) => { const [x, y] = ap(i * 14 / 12, Ra + .02); return j < 2 ? [x, y, s * (b - .04 - j * .42)] : [lerp(x, w, .98), lerp(y, R, .98), s * (b - .46)]; }, { inv: 1, ctr: new V3(w, R, s * .5), col: BK }); }
      // side glass
      W.forEach(([p, q], i) => { const m = (p + q) / 2, f = burn(m), P = (u, y, off) => { const r = pt(atX(s > 0 ? p + u : q - u), y, off); r[2] *= s; return r; }, r = dr(), cab = s < 0 && i === W.length - 1; let mark = null; const M = dr(); if (kind === 0 && s > 0 && i === 4) mark = ['help', 0xa8a08c, .06, .96, .06, .36]; else if (kind === 0 && s > 0 && i === 3) mark = ['hand', 0x6e170d, 0, .95, -.1, .95]; else if (M < .42) mark = [M < .2 ? 'hands' : 'hand', M < .3 ? 0x64150c : 0x948d7c, .1, .85, .02, .95];
        this.pane(K, P, q - p, 1.34, 2.24, { state: f > .55 ? (r < .75 ? 'out' : 'broken') : mark ? 'ok' : r < .17 ? 'broken' : r < .45 ? 'crack' : 'ok', bar: cab ? 0 : 1.95, burnt: f > .5, mark, flip: false }); if (f > .45) this.smear(K, 'soot', 3, 3, (u, v) => { const y = lerp(2.2, 2.75, v), x = lerp(p - .12, q + .12, s > 0 ? u : 1 - u), e = y < TOP ? pt(atX(x), y, .008) : fnTop(x, (y - TOP) * .9, .012); e[2] *= s; return e; }, 0x060505); });
      function fnTop(x, d, off) { const e = pt(atX(x), TOP), f = d / e[2]; return [x, TOP + off + .365 * Math.pow(1 - Math.pow(1 - f, 2.3), 1 / 2.3), e[2] - d + off]; }
      // windscreen half and rear light
      { const wP = (u, y, off) => { const zz = s > 0 ? lerp(1.08, .035, u / 1.045) : lerp(.035, 1.08, u / 1.045), r = pt(atZ(zz, 1), y, off); r[2] *= s; return r; }; const f = burn(5.1); this.pane(K, wP, 1.045, 1.08, 2.24, { nu: 5, state: f > .5 ? 'out' : s < 0 && kind !== 1 ? 'crack' : kind === 1 && s > 0 ? 'broken' : 'ok', burnt: f > .5, mark: kind === 0 && s < 0 ? ['pool', 0x54120a, .1, .75, -.05, .62] : null }); }
      if (s > 0) { const f = burn(-5.1), rP = (u, y, off) => pt(atZ(u - .88, -1), y, off); this.pane(K, rP, 1.76, 1.65, 2.24, { nu: 4, state: f > .5 ? 'out' : 'crack', burnt: f > .5, mark: f > .5 ? null : ['hands', 0x64150c, .3, .62, -.3, .95] }); }
      // slogans, cut round the arches and doors
      { const [g, c] = s > 0 ? tags.slice(0, 2) : tags.slice(2), uv = this.gr(g), h = (x) => pt(atX(x), .55), n = 40, X0 = s > 0 ? c - 2.5 : c + 2.5, bad = (x) => wx.some(w => Math.abs(x - w) < Ra + .12) || burn(x) > .55 || (s > 0 && ((x > D1[0] - .1) || (x > D2[0] - .12 && x < D2[1] + .12))); if (s) B.grid('graf', n, 3, (i, j) => { const x = X0 + s * 5 * i / n, p = new V3(...pt(atX(clamp(x, -4.9, 4.7)), .5 + j * .25, .006)); K.dent(p); return [p.x, p.y, p.z * s]; }, { uv: (i, j) => [uv[0][0] + i / n, lerp(uv[0][1], uv[2][1], j / 3)], cell: (i) => bad(X0 + s * 5 * (i + .5) / n) ? null : {} }); }
    }
    // ---- trim that rides on the skin ----
    const run = (mt, qs, rw, o = {}) => { for (const s of o.only ? [o.only] : [-1, 1]) this.skin(K, mt, qs.length - 1, rw.length - 1, (i, j) => { const p = pt(qs[i], rw[j][0], rw[j][1] * (o.taper && i === 0 ? .15 : 1)); p[2] *= s; return p; }, { sym: 1, ...o }); }, flat = (a, c, n) => Array.from({ length: n + 1 }, (_, i) => atX(lerp(a, c, i / n))), BC = (p, C) => { const a = lump(p.x * 3 + sd, p.y * 5, p.z * 4), f = burn(p.x); C.setRGB(7 + a * 5, 7 + a * 5, 7 + a * 5); mix(C, [15, 12, 9], a * a * .5); if (f > .3) mix(C, [1.2, 1.1, 1], f); };
    const skirt = [[-5.02, wx[0] - Ra - .05], [wx[0] + Ra + .05, wx[1] - Ra - .05], [wx[1] + Ra + .05, 4.84]]; B.tag = 'd';
    for (const s of [-1, 1]) for (const [p, q] of s > 0 ? [skirt[0], [skirt[1][0], D2[0] - .03], [D2[1] + .03, skirt[1][1]]] : skirt) { run('rubber', flat(p, q, 6), [[1.225, 0], [1.232, .022], [1.285, .022], [1.292, 0]], { col: BC, only: s }); run('rubber', flat(p, q, 5), [[.70, 0], [.705, .016], [.745, .016], [.75, 0]], { col: BC, only: s }); for (let x = p + .1; x < q - .2; x += dr(.75, 1.25)) run('rubber', [atX(x), atX(x + .012)], [[sill, .003], [.6, .004], [.9, .004], [1.21, .004]], { col: BK, only: s }); }
    for (const s of [-1, 1]) for (const x of s > 0 ? [-4.3, -1.4, 1.3] : [-4.3, -1, 1.2, 4.3]) run('lensAmber', flat(x - .035, x + .035, 1), [[.795, .004], [.805, .016], [.83, .016], [.84, .004]], { only: s });
    { const h = -1.75; for (const [a, c, y0, y1] of [[h, h + .5, .8, 1.14], [1.1, 1.9, .8, 1.14]]) { for (const y of [y0, y1]) run('rubber', flat(a, c, 1), [[y - .005, .004], [y + .005, .004]], { only: -1, col: BK }); for (const e of [a, c]) run('rubber', [atX(e - .005), atX(e + .005)], [[y0, .004], [y1, .004]], { only: -1, col: BK }); } }
    B.tag = T0;
    // bumpers wrap to the arches; the rear one hangs if the back burnt
    const wrap = (e) => { const L = [atX(e * 4.86), atX(e * 5.02), atX(e * 5.16)]; for (const z of [1.12, 1.0, .7, .35, 0]) L.push(atZ(z, e)); return L; }; for (const e of [1, -1]) run('rubber', wrap(e), [[.33, -.02], [.335, .04], [.37, .065], [.45, .07], [.455, .058], [.475, .058], [.48, .07], [.57, .066], [.59, .05], [.60, -.01]], { col: BC, ctr: new V3(0, .5, 0), taper: 1 });
    const burntF = burn(5.1) > .5, burntR = burn(-5.1) > .5, face = (e, z, y, off = 0) => pt(atZ(z, e), y, off);
    // nose: blind box, grille, twin lamps in a dark panel, wipers
    run('rubber', [0, .3, .6, .86].map(z => atZ(z, 1)), [[2.27, .004], [2.28, .018], [2.51, .018], [2.52, .004]], { col: BK }); if (!burntF) this.smear(K, 'blind', 4, 1, (u, v) => face(1, lerp(.78, -.78, u), lerp(2.29, 2.50, v), .022), 0x8a7a4a);
    run('rubber', [0, .2, .4, .56].map(z => atZ(z, 1)), [[.67, .003], [.68, .012], [.95, .012], [.96, .003]], { col: BK }); for (let k = 0; k < 6; k++) run('metal', [0, .28, .54].map(z => atZ(z, 1)), [[.69 + k * .044, .014], [.70 + k * .044, .032], [.712 + k * .044, .014]], { col: burntF ? 0x2c221c : 0x4a4844 });
    run('rubber', [.62, .8, .98, 1.08].map(z => atZ(z, 1)), [[.67, .003], [.68, .014], [.95, .014], [.96, .003]], { col: burntF ? BK : PL }); for (const s of [-1, 1]) for (const z of [.73, .93]) { const p = new V3(...face(1, z, .815, .014)); K.dent(p); const ry = s * Math.atan2(atZ(z, 1).nz, atZ(z, 1).nx), dead = burntF || (s < 0 && z > .8); B.at(p.x, p.y, p.z * s, -ry, () => { B.geo('metal', new THREE.TorusGeometry(.088, .012, 6, 18), .004, 0, 0, 0, PI / 2, 0, 1, 1, 1, burntF ? 0x33261f : 0x85837c); B.geo(dead ? 'rubber' : 'chrome', new THREE.SphereGeometry(.084, 14, 5, 0, TAU, 0, 1.15), -.066, 0, 0, 0, 0, -PI / 2, 1, 1, 1, dead ? 0xffffff : 0xb8b8b4); if (!dead) B.geo('lens', new THREE.SphereGeometry(.2, 14, 4, 0, TAU, 0, .44), -.165, 0, 0, 0, 0, -PI / 2, 1, 1, 1, 0x707878); }); } if (!burntF) run('lensAmber', [1.1, 1.17].map(z => atZ(z, 1)).concat([atX(5.1)]), [[.76, .004], [.78, .02], [.87, .02], [.89, .004]]);
    if (!burntF) for (const s of [-1, 1]) { const a = new V3(...face(1, s * .16, 1.11, .03)), c = new V3(...face(1, s * (s > 0 ? .78 : .5), s > 0 ? 1.2 : 1.62, .05)), d = new V3(...face(1, s * .5, s > 0 ? 1.16 : 1.36, .045)), e = new V3(...face(1, s * (s > 0 ? 1.0 : .52), s > 0 ? 1.28 : 1.95, .045)); B.beam('rubber', a, c, .011, .008, 0xffffff, 4); B.beam('rubber', d, e, .008, .008, 0xffffff, 4); }
    // mirrors on tube arms, the off side one snapped down
    for (const s of [-1, 1]) { const f = s < 0 && kind !== 1, a = new V3(5.0, 2.3, s * 1.2), c = new V3(5.36, f ? 2.02 : 2.28, s * 1.42), t = f ? .5 : .06; B.beam('metal', a, c, .014, .014, 0x2c2a28, 6); B.beam('metal', c, new V3(5.36, c.y - .1, s * 1.43), .012, .012, 0x2c2a28, 5); B.box('rubber', 5.36, c.y - .52, s * 1.43, .085, .42, .2, { col: PL, bevel: .03, tilt: [t * s, s * .2, t * .4], bottom: true }); if (!f) B.box('chrome', 5.312, c.y - .49, s * 1.43 - .0, .006, .34, .15, { tilt: [t * s, s * .2, t * .4], flat: 1, bottom: true }); }
    // tail: engine lid with louvres, stacked lamps, plate
    { const L = [0, .3, .6, .84]; for (const y of [.68, 1.5]) run('rubber', L.map(z => atZ(z, -1)), [[y - .006, .004], [y + .006, .004]], { col: BK }); run('rubber', [atZ(.84, -1), atZ(.853, -1)], [[.68, .004], [1.1, .005], [1.5, .004]], { col: BK }); for (let k = 0; k < 9; k++) run(burntR ? 'metal' : 'rubber', [0, .36, .7].map(z => atZ(z, -1)), [[.8 + k * .048, .003], [.81 + k * .048, .024], [.822 + k * .048, .003]], { col: burntR ? 0x3a2a22 : PL }); for (const [mt, y0, y1] of [['lensRed', 1.18, 1.36], ['lensAmber', 1.0, 1.16], ['lensRed', .82, .98]]) if (!burntR) { run('rubber', [.93, 1.0, 1.07].map(z => atZ(z, -1)), [[y0 - .012, .003], [y0 - .01, .016], [y1 + .01, .016], [y1 + .012, .003]], { col: BK }); run(mt, [.945, 1.0, 1.055].map(z => atZ(z, -1)), [[y0, .012], [lerp(y0, y1, .3), .03], [lerp(y0, y1, .7), .03], [y1, .012]]); } B.box('metal', -5.31, 1.53, .0, .008, .1, .4, { col: burntR ? 0x2c221c : 0xa8a494, flat: 1, bottom: true }); }
    // roof: air-con pod, one shut hatch, one thrown open, gutter
    { const f = burn(-2.4) > .5 ? 0x2a221d : 0x6d695d; B.box('metal', -1.55, 2.88, 0, 1.9, .2, 1.35, { col: f, bevel: .07 }); for (let k = 0; k < 7; k++) B.box('rubber', -2.2 + k * .2, 3.078, 0, .05, .012, .9, { flat: 1 }); B.box('metal', 2.2, 2.905, 0, .72, .07, .72, { col: 0x6d695d, bevel: .025 }); B.box('rubber', .7, 2.915, 0, .66, .025, .66, { flat: 1 }); B.box('metal', .42, 3.05, 0, .72, .05, .72, { col: 0x5d594e, bevel: .02, tilt: [0, 0, 1.05], bottom: true }); for (const s of [-1, 1]) run('rubber', flat(-4.95, 4.7, 12), [[2.49, 0], [2.50, .022], [2.52, .022], [2.525, 0]], { col: BK, only: s }); }
    // ---- doors ----
    const leaf = (x0, y0, zz, ang, w, d, o = {}) => B.at(x0, y0, zz, ang, () => { const c = o.col || cream.clone().multiplyScalar(.62), h = 1.8, bx = (x, y, ww, hh) => B.box('metal', d * x, y, 0, ww, hh, .04, { col: c, bottom: true, bevel: .008, tilt: o.skew ? [0, 0, o.skew] : undefined }); bx(.028, 0, .056, h); bx(w - .028, 0, .056, h); bx(w / 2, 0, w, .3); bx(w / 2, .82, w, .05); bx(w / 2, h - .07, w, .07); B.box('rubber', d * (w + .008), .01, 0, .018, h - .02, .05, { flat: 1, bottom: true }); if (!o.bare) B.box('carglass', d * w / 2, .88, 0, w - .1, h - .95, .008, { flat: 1, bottom: true }); if (!o.bare && !o.low) B.box('carglass', d * w / 2, .31, 0, w - .1, .5, .008, { flat: 1, bottom: true }); for (const [n, cc, u0, u1, v0, v1] of o.marks || []) { const a = this.mark(n), q = (u) => lerp(u0, u1, u) * w * (d > 0 ? 1 : -1); const xa = d > 0 ? q(0) : q(1), xb = d > 0 ? q(1) : q(0); B.quad('graf', [xa, v0, -.007], [xb, v0, -.007], [xb, v1, -.007], [xa, v1, -.007], cc, [[a[0], a[1]], [a[2], a[1]], [a[2], a[3]], [a[0], a[3]]]); } });
    const zd = pt(atX(0), 1.3)[2] - .035, fD = burn(4.3) > .5; { const th = kind === 1 ? 1.22 : 1.0, w = .485, x0 = D1[1] - .01; leaf(x0, .43, zd, -th, w, -1, { bare: fD }); leaf(x0 - Math.cos(th) * (w + .01), .415, zd - Math.sin(th) * (w + .01), th - .12, w, -1, { bare: fD, low: 1, skew: .035, marks: fD ? [] : [['hand', 0x6e170d, .05, 1, .75, 1.75]] }); }
    leaf(D2[0] + .012, .43, zd, .02, .545, 1, { marks: [['hands', 0x6c170d, .05, 1.0, .72, 1.66], ['hand', 0x5a130b, .0, .8, .2, .85]] }); leaf(D2[1] - .012, .43, zd - .01, .075, .545, -1, { marks: [['hand', 0x66160c, .02, .95, .8, 1.72], ['hands', 0x948d7c, .1, 1, .22, .8]] });
    for (const [a, c] of [D1, D2]) { for (const e of [a, c]) B.box('rubber', e, .42, b - .07, .035, 1.82, .1, { flat: 1, col: PL, bottom: true }); B.box('rubber', (a + c) / 2, .40, b - .3, c - a, .035, .56, { flat: 1, bottom: true, col: PL }); B.box('metal', (a + c) / 2, .62, .82, c - a, .03, .34, { flat: 1, col: 0x3b3833, bottom: true }); B.box('rubber', (a + c) / 2, .43, .98, c - a, .19, .012, { flat: 1 }); B.box('rubber', (a + c) / 2, .64, .655, c - a, .2, .012, { flat: 1 }); for (const e of [a - .01, c + .01]) B.box('rubber', e, .42, .93, .012, .42, .56, { flat: 1 }); }
    // ---- interior ----
    B.box('rubber', -.75, .8, -.0, 9.0, .04, 1.3, { flat: 1, col: PL }); for (const [a, c] of [[-5.1, D2[0]], [D2[1], D1[0]]]) B.box('rubber', (a + c) / 2, .8, .9, c - a, .04, .56, { flat: 1, col: PL }); B.box('rubber', -.2, .8, -.9, 9.7, .04, .56, { flat: 1, col: PL }); B.box('rubber', 0, .3, 0, 9.6, .06, 2.0, { flat: 1, bottom: true });
    for (const w of wx) for (const s of [-1, 1]) B.box('rubber', w, .8, s * .92, 1.16, .27, .52, { col: PL, bevel: .05 });
    const sc = [0x2f3a4c, 0x43302c, 0x2f4038][kind], bench = (x, z, f) => { if (f > .5) { for (const e of [-.38, .38]) { B.beam('metal', new V3(x + .2, .84, z + e), new V3(x + .2, 1.22, z + e), .014, .014, 0x33261f, 4); B.beam('metal', new V3(x - .2, 1.2, z + e), new V3(x - .3 + dr(-.05, .05), 1.86, z + e), .014, .014, 0x33261f, 4); B.beam('metal', new V3(x - .22, 1.2, z + e), new V3(x + .22, 1.22, z + e), .014, .014, 0x33261f, 4); } B.beam('metal', new V3(x - .3, 1.85, z - .38), new V3(x - .3, 1.85, z + .38), .014, .014, 0x33261f, 4); return; }
      const torn = dr() < .4, stained = dr() < .3, c = stained ? 0x1c0c0a : sc, lean = dr() < .12 ? .5 : .13; B.box('metal', x, .84, z, .06, .3, .5, { col: 0x2e2c29, flat: 1 }); if (dr() > .1) B.box('cloth', x, 1.13, z, .44, .12, .86, { col: c, bevel: .035, tilt: [0, 0, torn ? dr(-.12, .12) : 0] }); B.box('cloth', x - .25, 1.2, z, .1, .72, .86, { col: sc, bevel: .04, tilt: [0, 0, lean] }); B.beam('metal', new V3(x - .32, 1.95, z - .36), new V3(x - .32, 1.95, z + .36), .013, .013, 0x7a6d34, 5); if (torn) for (let k = 0; k < 2; k++) { const yy = dr(1.45, 1.75), zz = z + dr(-.25, .25), w = dr(.06, .16), h = dr(.08, .16); B.quad('cloth', [x - .188 - (yy - 1.2) * .13 - .0, yy - h, zz + w], [x - .188 - (yy - 1.2) * .13, yy - h * .7, zz - w], [x - .2 - (yy - 1.2) * .13, yy + h, zz - w * .5], [x - .2 - (yy - 1.2) * .13, yy + h * .8, zz + w * .8], 0x8d7d58); } };
    for (let i = 0; i < 9; i++) { const x = -4.45 + i * .86; for (const s of [-1, 1]) { if (s > 0 && x > -1.0 && x < 1.05) continue; if (x > 3.3 - (s > 0 ? .1 : 0)) continue; bench(x + dr(-.02, .02), s * .74, burn(x)); } if (i % 2 === 0 && x < 3.4) for (const s of [-1, 1]) { const f = burn(x) > .5; B.beam('metal', new V3(x - .3, .84, s * .3), new V3(x - .3 + (f ? dr(-.12, .12) : 0), 2.8, s * .3), .016, .016, f ? 0x33261f : 0x8a7a30, 6); } }
    for (const s of [-1, 1]) { B.beam('metal', new V3(-4.8, 2.36, s * .42), new V3(3.6, 2.36, s * .42), .015, .015, 0x74682e, 6); for (let i = 0; i < 9; i++) { const x = -1.9 + i * .52 + dr(-.1, .1); if (burn(x) > .4) continue; const a = dr(-.12, .12); B.beam('rubber', new V3(x, 2.35, s * .42), new V3(x + a * .2, 2.17, s * .42), .008, .008, new THREE.Color(5, 5, 5), 3); B.geo('rubber', new THREE.TorusGeometry(.045, .008, 4, 8), x + a * .25, 2.12, s * .42, 0, PI / 2, 0, 1, 1, 1, new THREE.Color(12, 11, 9)); } }
    for (const p of [D2[0] - .06, D2[1] + .06]) B.beam('metal', new V3(p, .84, .62), new V3(p, 2.78, .62), .017, .017, 0x8a7a30, 6);
    // driver's end: dash, wheel on its column, seat, half partition
    { const f = burntF ? 0x1a1613 : 0x33322f; B.box('rubber', 4.86, .84, 0, .34, .34, 2.1, { col: PL, bevel: .06 }); B.box('rubber', 4.68, .9, -.72, .3, .34, .8, { col: PL, bevel: .06 }); B.beam('metal', new V3(4.62, 1.1, -.72), new V3(4.44, 1.33, -.72), .025, .022, 0x24221f, 6); B.geo('rubber', new THREE.TorusGeometry(.215, .014, 6, 20), 4.43, 1.345, -.72, 0, PI / 2, .9, 1, 1, 1, PL); for (const a of [0, 2.1, 4.2]) B.beam('rubber', new V3(4.44, 1.335, -.72), new V3(4.43 + Math.cos(a) * .13, 1.345 + Math.cos(a) * .165, -.72 + Math.sin(a) * .21), .01, .01, PL, 4); B.box('cloth', 3.95, 1.05, -.74, .46, .13, .5, { col: f, bevel: .04 }); B.box('cloth', 3.7, 1.12, -.74, .12, .74, .5, { col: f, bevel: .04, tilt: [0, 0, .12] }); B.box('rubber', 3.5, .84, -.72, .03, .95, .95, { col: PL, flat: 1 }); }
    // one passenger never got up: slumped against the kerb-side glass
    if (kind < 2) this.slump(kind ? 2.0 : 2.28, 1.13, .82, sd);
    B.m.copy(m0);
    // what came out of the front door
    if (kind < 2) { const z0 = 1.18; this.stain('drag', 14, 3, (u, v) => { const x = 4.05 - .9 * Math.pow(u, 1.6) * 3.2 + (kind ? .2 : 0), w = .72 - .18 * u; return [x + (v - .5) * w, z0 + 2.0 * Math.pow(u, .75) + (v - .5) * w * .8 * u]; }, 0x40100a); this.stain('pool', 4, 4, (u, v) => [4.05 + (u - .5) * 1.05, 1.62 - (v - .5) * .8], 0x310c08, .015); this.suitcase(4.75, this.under(4.75, 2.15) + .0, 2.15, .7, 0x4a3524); } if (kind === 1) this.suitcase(3.3, this.under(3.3, 1.9), 1.95, -.5, 0x2c3a40, { w: .5, d: .36 });
  }
  /** A clothed, hooded shape folded against the window at local z, facing +x. */
  slump(x, seat, z, sd) {
    const K = { ctr: new V3(x, seat + .35, z), dent: () => {}, uo: sd, vo: .3, ts: 1.4 }, c = new THREE.Color(0x2b2c28), n = 12, R = [[0, .19, .24, 0, 0], [.14, .17, .23, -.02, .01], [.3, .145, .235, -.02, .04], [.42, .14, .245, .0, .065], [.5, .11, .2, .03, .09], [.545, .075, .10, .065, .12], [.58, .098, .098, .10, .145], [.66, .118, .108, .125, .165], [.74, .1, .092, .13, .18], [.79, .03, .03, .125, .185]];
    this.skin(K, 'cloth', n, R.length - 1, (i, j) => { const r = R[j], a = i / n * TAU, k = 1 + (lump(Math.cos(a) * 2 + sd, r[0] * 9, Math.sin(a) * 2) - .5) * .22; return [x - .06 + r[3] + Math.cos(a) * r[1] * k, seat + .1 + r[0], z + r[4] + Math.sin(a) * r[2] * k]; }, { col: (p, C) => C.copy(c).multiplyScalar(.6 + .7 * lump(p.x * 12, p.y * 12, p.z * 12)) });
    this.B.geo('cloth', SphG(.078, 10, 8), x + .115, seat + .755, z + .172, 0, 0, .4, 1, 1.18, .92, 0x4e4a40); this.B.beam('cloth', new V3(x - .02, seat + .5, z - .2), new V3(x + .2, seat + .2, z - .24), .062, .05, 0x24251f, 7); this.B.beam('cloth', new V3(x + .2, seat + .2, z - .24), new V3(x + .38, seat + .16, z - .1), .05, .035, 0x24251f, 7); for (const s of [-.12, .08]) this.B.beam('cloth', new V3(x, seat + .13, z + s), new V3(x + .4, seat + .16, z + s), .08, .066, 0x1d1f22, 7);
  }
  /** Inner face, rim, handle and stains of one rear door, on the same hinge as its outer skin. */
  gateInside(K, s, post, burnt) {
    const c = burnt ? 0x2a1f1a : 0x5c5b55, Y = [.585, .94, 1.1, 1.72, 1.785], Z = [.012, .11, .67, .775], ctr = new V3(-1, 1.1, 0), rim = [[.012, .585], [.775, .585], [.775, 1.785], [.012, 1.785], [.012, .585]];
    this.skin(K, 'metal', 3, 4, (i, j) => [-2.30, Y[j], s * Z[i]], { inv: 0, ctr: new V3(-3.5, 1.1, 0), col: c, post, cell: (i, j) => i === 1 && j === 2 ? null : 0 }); for (let k = 0; k < 4; k++) this.skin(K, 'rubber', 1, 1, (i, j) => { const q = rim[k + i]; return [-2.30 - j * .068, q[1], s * q[0]]; }, { ctr: new V3(-2.33, 1.18, s * .39), col: new THREE.Color(2, 2, 2), post });
    if (K.bloody) { const f = s > 0; this.smear(K, 'hand', 2, 4, (u, v) => [-2.291, lerp(.6, 1.14, v), s * lerp(.12, .56, f ? 1 - u : u)].map((q, i) => q), 0x44100a, { post }); this.smear(K, 'hands', 2, 3, (u, v) => [-2.382, lerp(.6, .93, v), s * lerp(.05, .42, f ? u : 1 - u)], 0x44100a, { post }); }
    this.skin(K, 'rubber', 2, 1, (i, j) => [-2.402, .9 + j * .03, s * (.05 + i * .07)], { post, col: new THREE.Color(4, 4, 4) });
  }
  /** Sliding-door rail and shut lines up the van's flanks. */
  vanTrim(K, g, sup, gp, run, flat, BK) {
    const T0 = this.B.tag; this.B.tag = 'd'; run('rubber', flat(-2.05, -.92, 5), [[.852, 0], [.855, .013], [.878, .013], [.88, 0]], { col: BK, taper: 2 });
    for (const s of [-1, 1]) for (const x of [-.86, -.02]) this.skin(K, 'rubber', 1, 6, (i, j) => { const h = lerp(.02, .93, j / 6), bow = h * (1 - h) * 4, f = lerp(g.f[0], g.f[1], h) + bow * g.bow, r = lerp(g.r[0], g.r[1], h) - bow * g.bow * .7, X = (x + (i - .5) * .01 - (f + r) / 2) / ((f - r) / 2), p = gp({ X, Z: sup(Math.abs(X)) }, h, .004); p[2] *= s; return p; }, { col: BK }); this.B.tag = T0;
  }
  /** Van load space, seen through the rear doors. V: {burnt, what, blood}. */
  cargo(V, K, b, col, sd) {
    const B = this.B, T0 = B.tag, BK = new THREE.Color(1, 1, 1); B.tag = '';
    B.box('wood', -1.05, .555, 0, 2.56, .025, 1.66, { col: V.burnt ? 0x1c1613 : 0x54483a, flat: 1, bottom: true }); B.box('metal', -2.33, .5, 0, .07, .075, 1.56, { col: V.burnt ? 0x2e231d : 0x4c4a46, bottom: true });
    { const c = V.burnt ? 0x1c1613 : 0x3c3d3c, P = [[-.87, .56], [.87, .56], [.89, .97], [.85, 1.55], [.80, 1.87], [-.80, 1.87], [-.85, 1.55], [-.89, .97]].map(([z, y]) => [.13, y, z]); for (const [a, b, d, e] of [[0, 1, 2, 7], [7, 2, 3, 6], [6, 3, 4, 5]]) { B.quad('metal', P[a], P[b], P[d], P[e], c); B.quad('metal', P[b], P[a], P[e], P[d], c); } for (const s of [-1, 1]) B.box('metal', -1.1, .84, s * .85, 2.44, .17, .04, { col: c, flat: 1, bottom: true }); } for (const s of [-1, 1]) { B.box('metal', -1.35, .57, s * .72, .78, .26, .24, { col: V.burnt ? 0x1c1613 : 0x464641, bevel: .04 }); for (const x of [-1.9, -1.1, -.3]) B.box('metal', x, .95, s * .8, .06, .84, .03, { col: V.burnt ? 0x211914 : 0x4b4b47, flat: 1 }); }
    if (V.what === 0) { this.bodyBag(-1.32, .58, -.18, PI + .06, sd); if (!V.burnt) this.bodyBag(-1.05, .58, .36, .05, sd + 9); }
    else if (V.what === 1) { this.bodyBag(-1.25, .58, .12, PI - .16, sd); if (!V.burnt) { this.suitcase(-.35, .58, -.5, .3, 0x4a3022); this.suitcase(-.32, .83, -.46, .55, 0x2a363c, { w: .54, h: .2 }); } }
    else { for (const [x, y, z, r, c, w] of [[-.4, .58, -.45, .1, 0x4a3022, .66], [-.42, .83, -.42, .35, 0x2a363c, .56], [-.45, .58, .45, -.1, 0x5a5040, .6], [-1.15, .58, .1, 1.1, 0x3b2430, .58], [-1.9, .58, -.42, .5, 0x34382a, .5]]) this.suitcase(x, y, z, r, V.burnt ? 0x14100e : c, { w }); }
    if (V.blood) { const D = { dent: () => {} }; this.smear(D, 'drag', 8, 2, (u, v) => [lerp(-1.0, -2.3, u * .98 + .0), .588 + (v - .5) * 0, lerp(-.4, .36, v)].map((q, i) => i === 2 ? -q : q), 0x380c07, { flip: true }); this.smear(D, 'drag', 5, 3, (u, v) => { const y = lerp(.60, .19, u); return [y > .545 ? -2.39 : y > .5 ? -2.445 : -2.462, y, lerp(-.42, .3, v)]; }, 0x3a0d07); }
    for (const x of [-1.95, -1.3, -.65, -.05]) B.box('metal', x, 1.925, 0, .05, .03, 1.22, { col, bevel: .008 }); if (V.rack) { B.tag = 'd'; for (const x of [-1.75, -.25]) { for (const s of [-1, 1]) B.box('metal', x, 1.9, s * .68, .05, .15, .04, { col: 0x3a3834, bottom: true }); B.beam('metal', new V3(x, 2.05, -.74), new V3(x, 2.05, .74), .016, .016, 0x4a4844, 6); } for (const z of [-.42, -.08]) B.beam('metal', new V3(-2.25, 2.085, z), new V3(.45, 2.085, z), .02, .02, 0x77756c, 6); for (let i = 0; i < 9; i++) B.beam('metal', new V3(-2.1 + i * .3, 2.085, -.42), new V3(-2.1 + i * .3, 2.085, -.08), .013, .013, 0x77756c, 5); }
    B.tag = T0;
  }
  gr(i) { const v = 1 - (i + 1) / 12; return [[0, v], [1, v], [1, v + 1 / 12], [0, v + 1 / 12]]; }
  dumpster(x, z, yaw) {
    const B = this.B, col = this.rp([0x3f5a48, 0x3e4d5e, 0x5b3a30]); B.at(x, 0, z, yaw, () => {
      const lo = .85, prof = (s) => s; for (const s of [-1, 1]) { B.grid('metal', 10, 5, (i, j) => { const X = (i / 10 - .5) * 2.02, t = j / 5; return [X, .16 + t * 1.0, s * lerp(.46, .58, t) + s * (lump(X * 2, t * 2, s * 4 + x) - .5) * .05]; }, { col, flip: s < 0 }); B.grid('metal', 5, 5, (i, j) => { const Z = (i / 5 - .5) * 2, t = j / 5; return [s * (1.0 + (lump(Z * 2, t * 2, s + z) - .5) * .04), .16 + t * 1.0, -s * Z * lerp(.46, .58, t)]; }, { col }); if (s < 0) 0; }
      for (const s of [-1, 1]) { B.box('metal', s * 1.03, .72, 0, .06, .1, .9, { col, bottom: true }); for (const q of [-.7, 0, .7]) B.box('metal', q, .2, s * .56, .07, .94, .05, { col, tilt: [s * -.11, 0, 0] }); for (const q of [-.8, .8]) B.geo('rubber', CylG(.085, .085, .06, 12), q, .085, s * .38, PI / 2); } B.box('metal', 0, 1.1, .6, 2.1, .06, .05, { col, bottom: true }); B.box('metal', 0, 1.1, -.6, 2.1, .06, .05, { col, bottom: true });
      B.box('rubber', 0, 1.0, 0, 1.9, .03, 1.05, { flat: 1 }); const open = dr() < .5; for (const s of [-1, 1]) { const up = open && s > 0; B.at(s * .52, 1.17, -.6, 0, () => B.grid('rubber', 5, 5, (i, j) => { const v = j / 5 * 1.2, a = up ? 1.75 : .03; return [(i / 5 - .5) * 1.0, Math.sin(a) * v + .03 * Math.sin(i / 5 * PI) - (up ? 0 : .02 * Math.sin(j / 5 * PI)), Math.cos(a) * v]; }, { col: 0xd0d4cc, flip: true })); if (up) B.at(s * .52, 1.17, -.6, 0, () => B.grid('rubber', 5, 5, (i, j) => { const v = j / 5 * 1.2; return [(i / 5 - .5) * 1.0, Math.sin(1.75) * v, Math.cos(1.75) * v + .01]; }, { col: 0xd0d4cc })); } if (open) this.bags(.45, 0, 2, 1.0);
      B.solid(0, 0, 0, 2.1, 1.26, 1.25, { mat: 'metal' });
    });
  }
  container(x, z, yaw, col = this.rp([0x7a3f2c, 0x35556a, 0x5e6a45, 0x8a7a50]), y = 0) {
    const B = this.B; B.at(x, y, z, yaw, () => {
      for (const s of [-1, 1]) { B.at(0, 0, 0, s > 0 ? 0 : PI, () => B.sheet('metal', 0, .14, 1.12, 5.8, 2.24, { col, amp: .045, pitch: .28, rows: 4, bend: (u, v) => -.05 * Math.sin(u * PI) * lump(u * 5 + x, v * 3, z) })); for (const [h, yy] of [[.16, .0], [.12, 2.38]]) B.box('metal', 0, yy, s * 1.16, 6.05, h, .1, { col }); for (const b of [-1, 1]) { B.box('metal', s * 2.98, 0, b * 1.14, .13, 2.5, .13, { col }); for (const yy of [0, 2.36]) B.box('metal', s * 2.96, yy, b * 1.13, .2, .13, .17, { col: 0x5a5650, bottom: true }); } }
      B.at(0, 0, 0, -PI / 2, () => B.sheet('metal', 0, .14, 2.94, 2.2, 2.24, { col, amp: .045, pitch: .28 })); B.grid('metal', 14, 6, (i, j) => [(i / 14 - .5) * 5.9, 2.46 - .05 * Math.sin(i / 14 * PI) * Math.sin(j / 6 * PI) * lump(i * .4, j * .5, x), -(j / 6 - .5) * 2.26], { col });
      for (const s of [-1, 1]) { B.box('metal', 2.95, .16, s * .56, .06, 2.2, 1.08, { col }); for (const q of [.28, .8]) { B.cyl('metal', 3.02, 1.25, s * q, .022, .022, 2.25, 0x9a958a, 8); B.box('metal', 3.02, 1.05, s * q, .05, .05, .22, { col: 0x9a958a, bottom: true }); for (const yy of [.3, 2.1]) B.box('metal', 3.0, yy, s * q, .06, .09, .1, { col: 0x9a958a, bottom: true }); } for (const yy of [.4, 1.2, 2.0]) B.box('metal', 2.99, yy, s * 1.08, .05, .12, .08, { col, bottom: true }); }
      B.solid(0, 0, 0, 6.05, 2.5, 2.4, { mat: 'metal' });
    });
  }
  jersey(x, z, yaw, solid = true) { const B = this.B; B.at(x, 0, z, yaw, () => { const P = [[.3, 0], [.3, .07], [.17, .26], [.12, .8], [.09, .85], [0, .86]], n = 10, sd = dr(90); for (const s of [-1, 1]) B.grid('concrete', n, P.length - 1, (i, j) => { const X = (i / n - .5) * 2, c = j >= 3 ? .06 * Math.max(0, lump(X * 4 + sd, j, s) - .62) * 2.5 : 0; return [X, P[j][1] - c, s * Math.max(0, P[j][0] - c * .6)]; }, { flip: s < 0 }); for (const e of [-1, 1]) for (let j = 0; j < P.length - 1; j++) B.quad('concrete', [e, P[j][1], e * P[j][0]], [e, P[j][1], -e * P[j][0]], [e, P[j + 1][1], -e * P[j + 1][0]], [e, P[j + 1][1], e * P[j + 1][0]]); if (dr() < .5) for (const s of [-1, 1]) B.beam('metal', new V3(dr(-.7, .7), .8, s * .05), new V3(dr(-.7, .7), .98, s * .09), .008, .008, 0x7a4a2a, 4); if (solid) B.solid(0, 0, 0, 2.0, .86, .5, { mat: 'concrete' }); }); }
  sandbags(x, z, yaw, len = 3, h = 4) {
    const B = this.B, g = this._sb || (this._sb = loft([[-.24, .04, .06], [-.2, .11, .17], [0, .12, .2], [.2, .11, .17], [.24, .04, .06]], 7)); B.at(x, 0, z, yaw, () => { for (let r = 0; r < h; r++) for (let i = 0; i < len / .48; i++) B.geo('cloth', g, -len / 2 + .24 + i * .48 + (r % 2) * .2, .12 + r * .21, this.rr(-.03, .03), 0, this.rr(-.1, .1), PI / 2, 1, 1, 1, this.rp([0x8b7a5a, 0x7a6b50, 0x94835f])); B.solid(0, 0, 0, len, h * .21 + .06, .42, { mat: 'dirt' }); });
  }
  barrel(x, z, fire = false, col = this.rp([0x7a4a2a, 0x3b5563, 0x6b6a62])) {
    const B = this.B; B.lathe('metal', x, 0, z, [[.02, .012], [.27, .012], [.285, 0], [.3, .02], [.293, .05], [.293, .27], [.308, .295], [.293, .32], [.293, .57], [.308, .595], [.293, .62], [.293, .86], [.302, .885], [.29, .9], [.278, .885], ...(fire ? [[.27, .5], [0, .45]] : [[.27, .872], [0, .868]])], 20, col, x + z); if (fire) for (let i = 0; i < 9; i++) B.box('concrete', x + dr(-.18, .18), dr(.1, .42), z + dr(-.18, .18), .07, .07, .07, { col: 0x222222, flat: 1 }); else B.cyl('metal', x + .15, .885, z, .03, .03, .03, col, 8); B.solid(x, 0, z, .52, .9, .52, { mat: 'metal' });
    if (fire) { const p = B.world(x, 1.1, z); this.flamePos.push(p.clone()); this.sources.push({ p: p.clone().setY(p.y + .5), c: new THREE.Color(1, .42, .12), i: 13, d: 10, f: 'fire' }); }
  }
  crateProp(x, z, s = .8, y = 0) { this.slatCrate(x, y, z, s, this.rr(-.4, .4), this.rp([0xffffff, 0xcabba5]), true); }
  /** Boarded crate: corner posts, individually skewed planks, diagonal brace. */
  slatCrate(x, y, z, s, a, col, solid) { const B = this.B; B.at(x, y, z, a, () => { const n = Math.max(3, Math.round(s / .17)), t = .022; for (let f = 0; f < 4; f++) B.at(0, 0, 0, f * PI / 2, () => { for (let i = 0; i < n; i++) { if (dr() < .05) continue; B.box('wood', 0, .012 + i * s / n, s / 2 - t, s - .02, s / n - .012, t, { col: new THREE.Color(col).multiplyScalar(dr(.72, 1.1)).getHex(), tilt: [0, 0, dr(-.012, .012)], bevel: .004 }); } for (const e of [-1, 1]) B.box('wood', e * (s / 2 - .045), 0, s / 2, .085, s, .028, { col, bevel: .006 }); B.box('wood', 0, s * .5 - .035, s / 2 + .002, .08, .07, s * 0 + .024, { col, bevel: .005 }); B.beam('wood', new V3(-s / 2 + .08, .06, s / 2 + .006), new V3(s / 2 - .08, s - .06, s / 2 + .006), .03, .03, col, 4); }); for (let i = 0; i < n; i++) B.box('wood', 0, s - t, -s / 2 + (i + .5) * s / n, s - .01, t, s / n - .012, { col: new THREE.Color(col).multiplyScalar(dr(.75, 1.1)).getHex(), bevel: .004 }); if (solid) B.solid(0, 0, 0, s, s, s, { mat: 'wood' }); }); }
  bags(x, z, n = 4, y0 = 0) { const B = this.B, g = this._bag || (this._bag = loft([[0, .16, .15], [.12, .27, .25], [.3, .24, .23], [.44, .1, .1], [.52, .06, .05]], 9)); const q = y0 ? dr : (a, b) => this.rr(a, b); for (let i = 0; i < n; i++) B.geo('rubber', g, x + q(-.7, .7) * (y0 ? .4 : 1), y0, z + q(-.5, .5) * (y0 ? .4 : 1), q(-.2, .2), q(0, 6), q(-.2, .2), q(.8, 1.3), undefined, undefined, y0 ? 0xffffff : this.rp([0xe0e0e0, 0xffffff, 0xc8d4e0])); }
  rubble(x, z, r = 2, n = 16) { const B = this.B; for (let i = 0; i < n; i++) { const a = this.rr(0, TAU), d = r * Math.sqrt(this.r()), s = this.rr(.12, .55) * (1 - d / r * .5); B.box(this.rp(['concrete', 'concrete', 'brick']), x + Math.cos(a) * d, -s * .2, z + Math.sin(a) * d, s * 1.4, s * .7, s, { tilt: [this.rr(-.6, .6), this.rr(0, 3), this.rr(-.6, .6)] }); } }
  papers(x, z, r, n) { for (let i = 0; i < n; i++) this.B.box('cloth', x + this.rr(-r, r), .012, z + this.rr(-r, r), this.rr(.15, .3), .004, .3, { tilt: [0, this.rr(0, 3), 0], col: this.rp([0xb8b2a0, 0x8d8877, 0x9aa0a0]) }); }
  bodybag(x, z, yaw) { const g = this._bb || (this._bb = loft([[-.95, .1, .08], [-.85, .2, .13], [-.3, .27, .17], [.3, .29, .18], [.7, .2, .14], [.92, .14, .12]], 10)); this.B.geo('cloth', g, x, .14, z, 0, yaw, PI / 2, 1, 1, 1, this.rp([0x2f3331, 0xb0aa98, 0x3d3a33])); }
  lowFence(x, z, yaw, len) { const B = this.B, ti = [.25, .6, .92].map(() => this.rr(-.012, .012)); B.at(x, 0, z, yaw, () => { const n = Math.floor(len / 1.6), sp = len / Math.max(1, n); for (let i = 0; i <= n; i++) { const lean = dr(-.05, .05); B.box('wood', -len / 2 + i * sp, -.1, 0, .11, 1.22 + dr(-.05, .06), .11, { tilt: [lean, dr(-.1, .1), dr(-.03, .03)], bevel: .012 }); } [.25, .6, .92].forEach((y, k) => { for (let i = 0; i < n; i++) { if (dr() < .07) continue; const cx = -len / 2 + (i + .5) * sp, br = dr() < .1; B.box('wood', cx + (br ? -sp * .2 : 0), y, .07 + dr(-.008, .008), br ? sp * .55 : sp + .04, .14 + dr(-.02, .015), .03, { tilt: [0, 0, ti[k] + dr(-.02, .02) + (br ? -.12 : 0)], col: new THREE.Color(0xffffff).multiplyScalar(dr(.7, 1)).getHex(), bevel: .005 }); } }); B.solid(0, 0, 0, len, 1.05, .16, { mat: 'wood', see: 1, cam: 1 }); }); }
  sheetFence(x, z, yaw, len) { const B = this.B; B.at(x, 0, z, yaw, () => { const n = Math.max(1, Math.round(len / 2)); for (let i = 0; i < n; i++) { const h = 2.45 + this.rr(-.12, .12), c = this.rp([0xffffff, 0xb5b0a5, 0x9aa58a]), t = this.rr(-.03, .03), sd = dr(60); B.sheet('corrugated', -len / 2 + (i + .5) * len / n, 0, 0, len / n + .04, h, { col: c, back: true, pitch: .15, amp: .028, rows: 5, bend: (u, v) => t * v * h + (lump(u * 3 + sd, v * 3, sd) - .5) * .09, jag: (u) => -Math.max(0, lump(u * 5 + sd, 1, 2) - .72) * .9 }); } for (let i = 0; i <= n; i++) B.box('metal', -len / 2 + i * len / n, 0, -.06, .07, 2.6, .07, { col: 0x5a5650 }); for (const y of [.5, 1.9]) B.box('metal', 0, y, -.06, len, .06, .04, { col: 0x5a5650, bottom: true }); B.solid(0, 0, 0, len, 2.5, .16, { mat: 'metal', novault: 1 }); }); }
  wire(x, y, z, len, yaw = 0) { const g = new THREE.TorusGeometry(.24, .012, 3, 10); this.B.at(x, y, z, yaw, () => { for (let i = 0; i < len / .3; i++) this.B.geo('metal', g, -len / 2 + i * .3, .2, 0, this.rr(-.3, .3), PI / 2 + this.rr(-.35, .35), 0, 1, 1, 1, 0x8f8b82); }); }
  tree(x, z, s = 1) {
    const B = this.B, grow = (a, d, l, r, n) => { const e = a.clone().addScaledVector(d, l); B.beam('wood', a, e, r, r * .62, 0x6a6058, n > 2 ? 6 : 4); if (!n) return; const k = n > 2 ? 3 : 2; for (let i = 0; i < k; i++) grow(e, d.clone().add(new V3(this.rr(-.75, .75), this.rr(-.1, .5), this.rr(-.75, .75))).normalize(), l * this.rr(.62, .82), r * .6, n - 1); };
    grow(new V3(x, 0, z), new V3(this.rr(-.1, .1), 1, this.rr(-.1, .1)).normalize(), 1.9 * s, .17 * s, 4); B.solid(x, 0, z, .34, 3, .34, { mat: 'wood', see: 1, cam: 1, nonav: 1, novault: 1 });
  }
  /** Most of the grid is down: a lamp survives only when no other survivor stands within 34 m. */
  lampAlive(p) { return !this.cones.some(c => !c.uv && Math.hypot(c.p.x - p.x, c.p.z - p.z) < 34) && Math.max(Math.abs(p.x), Math.abs(p.z)) < 68; }
  streetlight(x, z, yaw, mode, y = 0) {
    const B = this.B; B.at(x, y, z, yaw, () => {
      B.lathe('metal', 0, 0, 0, [[.2, 0], [.2, .04], [.15, .07], [.135, .5], [.115, .56], [.09, .62], [.08, 3.4], [.06, 6.2], [.055, 6.3]], 12, 0x6b6d6b); B.box('metal', 0, .2, .13, .14, .26, .02, { col: 0x55585a }); for (const a of [0, 1, 2, 3]) B.cyl('metal', Math.cos(a * PI / 2 + .78) * .165, .05, Math.sin(a * PI / 2 + .78) * .165, .016, .016, .05, 0x55504a, 6);
      let pv = new V3(0, 6.25, 0); for (let i = 1; i <= 7; i++) { const t = i / 7, q = new V3(0, 6.25 + Math.sin(t * PI * .5) * .5, t * 1.85); B.beam('metal', pv, q, .042, .04, 0x6b6d6b, 8); pv = q; } B.grid('metal', 10, 8, (i, j) => { const a = i / 10 * TAU, t = j / 8, r = Math.sin(Math.min(1, t * 1.25 + .12) * PI * .55) * (t > .9 ? .8 : 1); return [Math.cos(a) * .15 * r, 6.72 + Math.max(-.055, Math.sin(a) * .09 * r), 1.72 + t * .74]; }, { col: 0x5a5c5b, wrap: true, flip: true }); B.beam('metal', new V3(0, 5.6, 0), new V3(0, 6.6, .9), .014, .014, 0x55504a, 5);
      B.solid(0, 0, 0, .26, 6.4, .26, { mat: 'metal', see: 1, cam: 1, nonav: 1, novault: 1 });
      const p = B.world(0, 6.62, 2.1); if (mode !== 'dead' && this.lampAlive(p)) { this.sources.push({ p: p.clone().setY(p.y - .25), c: new THREE.Color(.86, .80, .44), i: 26, d: 13, f: 'sick', up: mode === 'steady' ? .72 : .5, night: 1, cone: this.cones.length }); this.cones.push({ p: p.clone(), h: 6.4, r: 3.3 }); }
    });
  }
  pole(x, z) { const B = this.B; B.lathe('wood', x, 0, z, [[.165, -.1], [.155, .6], [.14, 3], [.12, 6.5], [.105, 8.7], [.02, 8.85]], 10, 0x8d8276, x + z); for (const [h, l] of [[8.0, 2.2], [7.35, 1.5]]) { B.box('wood', x + .13, h, z, .1, .13, l, { col: 0x7d7266, bottom: true, tilt: [dr(-.03, .03), 0, 0] }); for (const o of [-.44, -.2, .2, .44]) B.lathe('glass', x + .13, h + .13, z + o * l, [[.02, 0], [.045, .02], [.03, .05], [.045, .07], [.02, .11]], 8, 0x9aa8a0); } for (const o of [-1, 1]) B.beam('metal', new V3(x + .13, 7.5, z), new V3(x + .13, 8.02, z + o * .7), .012, .012, 0x55504a, 4); if (dr() < .6) { B.lathe('metal', x - .3, 6.2, z, [[0, 0], [.2, .02], [.22, .1], [.22, .7], [.2, .76], [.05, .8]], 14, 0x7a7d7a); for (const o of [-.1, .1]) B.lathe('glass', x - .3 + o, 6.98, z, [[.03, 0], [.04, .04], [.02, .08], [.03, .12], [.01, .16]], 7, 0x9aa8a0); } for (let i = 0; i < 7; i++) B.beam('metal', new V3(x, 2.2 + i * .5, z), new V3(x, 2.2 + i * .5, z + (i % 2 ? .3 : -.3)), .01, .01, 0x55504a, 4); B.box('metal', x, 1.4, z + .16, .28, .4, .015, { col: 0xb0a070, flat: 1 }); B.solid(x, 0, z, .28, 8, .28, { mat: 'wood', see: 1, cam: 1, nonav: 1, novault: 1 }); return new V3(x, 8.15, z); }
  cable(a, b, sag) { let p = a.clone(); for (let i = 1; i <= 7; i++) { const t = i / 7, q = a.clone().lerp(b, t); q.y -= Math.sin(t * PI) * sag; this.B.beam('rubber', p, q, .018, .018, 0x222222, 3); p = q; } }
  tent(x, z, yaw, w = 4, d = 5) {
    const B = this.B; B.at(x, 0, z, yaw, () => {
      const c = 0x77796a; for (const sx of [-1, 1]) for (const sz of [-1, 1]) { B.cyl('metal', sx * w / 2, 1.05, sz * d / 2, .035, .035, 2.1, 0x888880, 6); B.solid(sx * w / 2, 0, sz * d / 2, .12, 2.1, .12, { cam: 1, see: 1, nonav: 1, novault: 1 }); }
      for (const s of [-1, 1]) B.box('cloth', s * w / 4, 2.35, 0, Math.hypot(w / 2, .62) + .05, .03, d + .3, { col: c, tilt: [0, 0, -s * Math.atan2(.62, w / 2)], bottom: true });
      B.box('cloth', -w / 2, .1, 0, .03, 2, d, { col: c }); B.box('cloth', 0, .1, -d / 2, w, 2, .03, { col: c }); B.solid(-w / 2, 0, 0, .1, 2.1, d, { novault: 1, mat: 'cloth' }); B.solid(0, 0, -d / 2, w, 2.1, .1, { novault: 1, mat: 'cloth' });
      B.box('metal', .6, .5, -.6, .75, .08, 1.9, { col: 0x9aa09a }); B.box('cloth', .6, .58, -.6, .7, .1, 1.8, { col: 0xa8a493 }); for (const a of [-1, 1]) for (const b of [-1, 1]) B.cyl('metal', .6 + a * .3, .25, -.6 + b * .8, .02, .02, .5, 0x777777, 5); B.solid(.6, 0, -.6, .75, .68, 1.9, { mat: 'cloth' });
    });
  }
  /** Static surround for a 1.5 × 2.5 m opening: jambs, a head at 2.1 m and a wired-glass transom above it. */
  doorFrame(x, z, yaw, col) {
    const B = this.B; B.at(x, 0, z, yaw, () => { const c = { col, bottom: true, bevel: .006 }; for (const s of [-1, 1]) { B.box('wood', s * .728, 0, 0, .044, 2.5, .17, c); B.box('wood', s * .357, 2.17, 0, .67, .29, .02, { ...c, flat: 1, col: col.clone().multiplyScalar(.4) }); for (const f of [-1, 1]) { B.box('wood', s * .357, 2.2, f * .014, .58, .22, .016, { ...c, flat: 1 }); } } B.box('wood', 0, 2.1, 0, 1.42, .075, .15, c); B.box('wood', 0, 2.455, 0, 1.42, .045, .15, c); B.box('wood', 0, 2.17, 0, .05, .29, .09, c); });
  }
  addDoor(x, z, yaw, w = 1.5) {   // two leaves, hinged at ∓w/2 of the opening; d.pivot carries the left one, d.leaf2 mirrors it
    const B = this.B, p = B.world(x, 0, z), Y = B.yaw + yaw, V = this._dv || (this._dv = [0x8fa08c, 0xa88460, 0x8398ac].map((hex) => new THREE.Color(hex).multiplyScalar(2.8)).map((col) => [1, -1].map((m) => {
      const bx = (T, w, h, d, x, y, z, c) => { const g = BoxG(w, h, d), P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv; for (let i = 0; i < P.count; i++) U.setXY(i, (Math.abs(N.getX(i)) > .5 ? P.getZ(i) : P.getX(i) + x) / T + .37, (Math.abs(N.getY(i)) > .5 ? P.getZ(i) : P.getY(i) + y) / T); return [g, x * m, y, z, 0, 0, 0, c]; }, A = [], Q = [], S = [], t = TILE.wood, dk = col.clone().multiplyScalar(.7);
      for (const x of [.1, .69]) A.push(bx(t, .115, 2.06, .048, x, 1.06, 0, col)); for (const [y, h] of [[2.03, .12], [1.0, .2], [.15, .24]]) A.push(bx(t, .475, h, .046, .395, y, 0, col)); A.push(bx(t, .475, .63, .018, .395, .585, 0, dk), bx(t, .36, .5, .034, .395, .585, 0, col), bx(t, .03, 2.06, .062, .738, 1.06, .008 * m, dk)); for (const [x, y, w, h] of [[.166, 1.535, .018, .87], [.624, 1.535, .018, .87], [.395, 1.109, .475, .018], [.395, 1.961, .475, .018]]) A.push(bx(t, w, h, .06, x, y, 0, dk));
      for (const f of [-1, 1]) { Q.push(bx(1.9, .64, .2, .004, .39, .135, f * .026, 0xa8a69e), bx(1.9, .085, .3, .004, .685, 1.03, f * .026, 0xa8a69e), [CylG(.011, .011, .24, 8), .685 * m, 1.03, f * .07, 0, 0, 0, 0xd0cec8]); for (const y of [.925, 1.135]) Q.push([CylG(.009, .009, .046, 6), .685 * m, y, f * .048, PI / 2, 0, 0, 0xd0cec8]); } for (const y of [.3, 1.06, 1.85]) Q.push([CylG(.012, .012, .1, 6), .04 * m, y, -.028, 0, 0, 0, 0x807a70]);
      for (let k = 1; k < 9; k++) Q.push([BoxG(.0035, .85, .0035), (.17 + k * .05) * m, 1.535, 0, 0, 0, 0, 0x6a6860]); for (let k = 1; k < 17; k++) Q.push([BoxG(.45, .0035, .0035), .395 * m, 1.11 + k * .05, 0, 0, 0, 0, 0x6a6860]);
      S.push(bx(1, .45, .85, .008, .395, 1.535, 0, 0xffffff)); return [[merge(A), M.wood], [merge(Q), M.metal], [merge(S), M.carglass]]; }))), keep = DR; setDR(mulberry(Math.floor(Math.abs(p.x * 57.3 + p.z * 311.1) * 10) + 3)); const vi = Math.floor(dr(3)); setDR(keep);
    const leaf = (k) => { const g = new THREE.Group(), s = k ? 1 : -1; g.position.set(p.x + s * Math.cos(Y) * w / 2, p.y, p.z - s * Math.sin(Y) * w / 2); g.rotation.y = Y; V[vi][k].forEach(([q, mt], i) => { const m = new THREE.Mesh(q, mt); m.receiveShadow = true; m.castShadow = i === 0; if (i === 2) m.renderOrder = 3; g.add(m); }); this.root.add(g); return g; }, pivot = leaf(0), leaf2 = leaf(1); this.doorFrame(x, z, yaw, new THREE.Color([0x8a9886, 0x957a5c, 0x8090a0][vi]).multiplyScalar(2.1));
    const c = Physics.add(p.x, p.z, w / 2, .07, Y, p.y, p.y + 2.5, { door: 1, mat: 'wood', novault: 1 }); const d = { p: p.clone(), Y, pivot, leaf2, c, open: false, hp: 100, a: 0, broken: false, home: this.r() < .4 }; c.door = d; this.doors.push(d); return d;
  }
  addLadder(lx, lz, topY, localYaw = 0) {
    const B = this.B, p = B.world(lx, 0, lz), yaw = B.yaw + localYaw, nx = Math.sin(yaw), nz = Math.cos(yaw);
    this.ladders = this.ladders || [];
    B.at(lx, 0, lz, localYaw, () => {
      const h = topY + .9; // grab rails rise 0.9m above parapet for clean entry/exit
      for (const s of [-.24, .24]) {
        B.cyl('metal', s, h * .5, .08, .022, .022, h, 0x625e54, 6);
        // Wall stand-off brackets
        for (let y = .6; y < topY; y += 1.4) B.box('metal', s, y, -.02, .035, .035, .2, { col: 0x45433e, flat: 1 });
      }
      for (let y = .32; y < topY + .3; y += .34) B.cyl('metal', 0, y, .08, .014, .014, .48, 0x7c7462, 6, 0, 0, PI / 2);
      // Small safety yellow top marker so ladders read clearly in torchlight & dusk
      B.box('metal', 0, topY + .68, .10, .52, .06, .03, { col: 0xd9a132, flat: 1 });
    });
    this.ladders.push({ x: p.x + nx * .14, z: p.z + nz * .14, y0: p.y, y1: p.y + topY, nx, nz });
  }
  addCrate(x, z, yaw, kind = 'supply', y = 0) {
    const B = this.B, p = B.world(x, y, z), g = new THREE.Group(); g.position.copy(p); g.rotation.y = B.yaw + yaw; const col = { supply: 0x5a6344, medical: 0xc9c4b4, ammo: 0x4a4e3a }[kind], dk = 0x2a2b26, K = this._cg || (this._cg = {});
    const s = K[kind] || (K[kind] = {
      b: merge([
        // Recessed interior floor (hollow cavity visible when lid swings open)
        [BoxG(.86, .04, .48), 0, .06, 0, 0, 0, 0, 0x1e1f1b],
        // 4 outer walls creating a real hollow interior
        [BoxG(.92, .38, .05), 0, .23, .245, 0, 0, 0, col],
        [BoxG(.92, .38, .05), 0, .23, -.245, 0, 0, 0, col],
        [BoxG(.05, .38, .44), -.435, .23, 0, 0, 0, 0, col],
        [BoxG(.05, .38, .44), .435, .23, 0, 0, 0, 0, col],
        // Bottom skid rim & reinforcing straps
        [BoxG(.96, .05, .58), 0, .025, 0, 0, 0, 0, 0x4a4b42],
        [BoxG(.06, .40, .56), -.32, .22, 0, 0, 0, 0, 0x4f5046],
        [BoxG(.06, .40, .56), .32, .22, 0, 0, 0, 0, 0x4f5046],
        // Front toggle latches & rear hinges
        [BoxG(.05, .10, .03), -.22, .37, .275, 0, 0, 0, 0x6e6a5c],
        [BoxG(.05, .10, .03), .22, .37, .275, 0, 0, 0, 0x6e6a5c],
        [BoxG(.09, .04, .04), -.24, .42, -.275, 0, 0, 0, 0x3b3c36],
        [BoxG(.09, .04, .04), .24, .42, -.275, 0, 0, 0, 0x3b3c36],
        // Side carry handles
        [BoxG(.03, .04, .18), -.475, .28, 0, 0, 0, 0, 0x55564c],
        [BoxG(.03, .04, .18), .475, .28, 0, 0, 0, 0, 0x55564c],
        // Medical cross on front/back faces
        ...(kind === 'medical' ? [
          [BoxG(.20, .06, .016), 0, .23, .272, 0, 0, 0, 0x9c1c14],
          [BoxG(.06, .20, .016), 0, .23, .272, 0, 0, 0, 0x9c1c14],
          [BoxG(.20, .06, .016), 0, .23, -.272, 0, 0, 0, 0x9c1c14],
          [BoxG(.06, .20, .016), 0, .23, -.272, 0, 0, 0, 0x9c1c14],
        ] : [])
      ]),
      l: merge([
        [BoxG(.96, .09, .58), 0, .045, .29, 0, 0, 0, col],
        [BoxG(.90, .03, .52), 0, .095, .29, 0, 0, 0, dk],
        [BoxG(.30, .035, .045), 0, .055, .595, 0, 0, 0, 0x55564c],
        [BoxG(.06, .095, .59), -.32, .045, .29, 0, 0, 0, 0x4f5046],
        [BoxG(.06, .095, .59), .32, .045, .29, 0, 0, 0, 0x4f5046],
      ]),
    });
    const b = new THREE.Mesh(s.b, M.metal), lid = new THREE.Mesh(s.l, M.metal); lid.position.set(0, .42, -.29); b.castShadow = lid.castShadow = b.receiveShadow = true;
    const led = new THREE.Mesh(this._lg || (this._lg = BoxG(.12, .025, .02)), new THREE.MeshBasicMaterial({ color: 0x66ff88, fog: true })); led.position.set(.2, .33, .275);
    // Visible 3D loot items resting inside the hollow crate cavity
    const items = new THREE.Group();
    if (kind === 'medical') {
      items.add(this._makePickupMesh('med', -.12, .09, 0, .18));
      items.add(this._makePickupMesh('battery', .2, .09, -.03, -.2));
    } else if (kind === 'ammo') {
      items.add(this._makePickupMesh('pistol', -.14, .09, .02, .12));
      items.add(this._makePickupMesh('shotgun', .14, .09, -.02, -.22));
    } else {
      items.add(this._makePickupMesh('scrap', -.2, .09, .03, .25));
      items.add(this._makePickupMesh('flare', .04, .09, -.04, .4));
      items.add(this._makePickupMesh('battery', .22, .09, .02, -.15));
    }
    items.visible = false;
    g.add(b, lid, led, items); this.root.add(g);
    Physics.add(p.x, p.z, .47, .28, B.yaw + yaw, p.y, p.y + .55, { mat: 'metal', nonav: 1, see: 1 }); this.crates.push({ p: p.clone(), g, lid, led, items, kind, opened: false, a: 0 });
  }
  _makePickupMesh(kind, x = 0, y = 0, z = 0, yaw = 0) {
    const cache = this._pkAssets || (this._pkAssets = {
      mat: new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: .52, metalness: .18 }),
      pipG: BoxG(.045, .009, .014),
      pipM: {},
      geo: {},
    });
    if (!cache.geo[kind]) {
      const parts = [];
      const add = (geo, _m, col, px, py, pz, rx = 0, ry = 0, rz = 0) => parts.push([geo, px, py, pz, rx, ry, rz, col]);
      if (kind === 'med') {
        add(BoxG(.26, .11, .18), null, 0xd8d2c2, 0, .055, 0);
        add(BoxG(.11, .02, .036), null, 0xb82218, 0, .112, 0);
        add(BoxG(.036, .02, .11), null, 0xb82218, 0, .112, 0);
        add(BoxG(.09, .02, .02), null, 0x3b3a36, 0, .06, .095);
      } else if (kind === 'pistol') {
        add(BoxG(.19, .08, .12), null, 0x555d40, 0, .04, 0);
        add(BoxG(.19, .016, .124), null, 0x363b2a, 0, .078, 0);
        add(BoxG(.08, .018, .02), null, 0xd4ad52, 0, .084, 0);
      } else if (kind === 'shotgun') {
        add(BoxG(.21, .09, .12), null, 0x8d261e, 0, .045, 0);
        add(BoxG(.21, .022, .124), null, 0xcab998, 0, .085, 0);
        add(CylG(.014, .014, .075, 8), null, 0xd8b154, .06, .096, .01, 0, 0, PI / 2);
      } else if (kind === 'battery') {
        add(BoxG(.14, .10, .10), null, 0x26282a, 0, .05, 0);
        add(BoxG(.144, .028, .104), null, 0xdca030, 0, .078, 0);
        add(BoxG(.025, .022, .025), null, 0x9aa0a8, -.038, .11, 0);
        add(BoxG(.025, .022, .025), null, 0xb83024, .038, .11, 0);
      } else if (kind === 'flare') {
        add(CylG(.022, .022, .24, 10), null, 0xb8241c, 0, .024, 0, 0, 0, PI / 2);
        add(CylG(.025, .025, .045, 10), null, 0x222220, -.095, .024, 0, 0, 0, PI / 2);
        add(CylG(.024, .024, .022, 10), null, 0xe8d8b0, .11, .024, 0, 0, 0, PI / 2);
      } else { // scrap
        add(BoxG(.20, .022, .13), null, 0x626668, 0, .012, 0);
        add(BoxG(.14, .02, .10), null, 0x7c5a3e, .03, .032, -.02, 0, .32, 0);
        add(CylG(.014, .014, .16, 6), null, 0x4c4e50, -.03, .048, .02, 0, .4, PI / 2);
      }
      cache.geo[kind] = merge(parts);
    }
    if (!cache.pipM[kind]) {
      const tint = { med: 0xff5a50, pistol: 0xf0c96e, shotgun: 0xff8060, battery: 0xffcf54, flare: 0xff6b40, scrap: 0xb8c4cc }[kind] || 0xe8e3d5;
      cache.pipM[kind] = new THREE.MeshBasicMaterial({ color: tint, fog: true });
    }
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = yaw;
    const body = new THREE.Mesh(cache.geo[kind], cache.mat);
    body.castShadow = false; body.receiveShadow = true; g.add(body);
    const pip = new THREE.Mesh(cache.pipG, cache.pipM[kind]);
    pip.position.set(0, kind === 'flare' ? .05 : .105, 0);
    g.add(pip);
    return g;
  }
  addPickup(x, z, kind, y = null) {
    const yy = y !== null ? y : groundH(x, z);
    const mesh = this._makePickupMesh(kind, x, yy, z, this.rr(0, TAU));
    this.root.add(mesh);
    this.pickups.push({ p: new V3(x, yy + .08, z), mesh, kind, taken: false });
  }
  spawnPickups() {
    this.pickups = this.pickups || [];
    const spots = [
      // Near starting street & shelter perimeter (immediately visible early on)
      [1.8, 12.2, 'med'], [-2.1, 14.5, 'pistol'], [4.2, 16.0, 'battery'],
      [14.5, 19.8, 'scrap', 0.15], [18.6, 22.4, 'shotgun', 0.15], [20.0, 18.8, 'flare', 0.15],
      // Along main avenue & near burnt bus / triage
      [-3.4, -1.8, 'pistol'], [3.8, -14.5, 'scrap'], [-1.8, -22.5, 'med'],
      [5.2, -32.0, 'shotgun'], [-4.8, 32.5, 'battery'], [2.4, 38.0, 'flare'],
      // Side avenues
      [-22.0, 2.2, 'scrap'], [24.0, -2.6, 'med'], [40.5, 16.0, 'pistol'], [-40.0, -16.0, 'battery'],
    ];
    for (const [x, z, k, y] of spots) this.addPickup(x, z, k, y ?? null);
  }

  /* ---- architectural detail (decorative only: never touches colliders or the layout RNG) ---- */
  /** Sash window set into an existing opening: frame, mullions, sill, lintel, pane, and whatever happened to it. */
  sash(cx, y, w, h, z, st) { const _t = this.B.tag; this.B.tag = this.B.tag || 'd';
    const B = this.B, t = .055, fc = st.frame, q = dr(), zf = z - .15; for (const s of [-1, 1]) B.box('wood', cx + s * (w / 2 - t / 2), y, zf, t, h, .07, { col: fc, flat: 1 }); B.box('wood', cx, y, zf, w, t, .07, { col: fc, flat: 1 }); B.box('wood', cx, y + h - t, zf, w, t, .07, { col: fc, flat: 1, bottom: true }); B.box('wood', cx, y + h * .5, zf + .02, w, .05, .06, { col: fc, flat: 1, bottom: true }); if (st.mull) B.box('wood', cx, y, zf + .01, .035, h, .045, { col: fc, flat: 1 });
    B.box('concrete', cx, y - .11, z + .05, w + .26, .11, .26, { col: st.trim, bottom: true }); if (st.lintel === 1) { B.box('concrete', cx, y + h, z + .03, w + .34, .24, .12, { col: st.trim, bottom: true }); B.box('concrete', cx, y + h - .01, z + .06, .2, .3, .14, { col: st.trim, bottom: true }); } else if (st.lintel === 2) for (let i = 0; i < 9; i++) { const a = (i / 8 - .5) * .9; B.box('brick', cx + Math.sin(a) * w * .78, y + h - .16 + Math.cos(a) * .2, z + .02, w * .105, .26, .09, { tilt: [0, 0, -a], col: 0xc8b8a8, bottom: true }); }
    const pane = (c) => { const dt = B.tag; B.tag = dt === 'd' ? '' : dt; const x0 = cx - w / 2, x1 = cx + w / 2, u = (c % 4) / 4, v = 1 - (Math.floor(c / 4) + 1) / 4, e = .004; B.quad('window', [x0, y, z - .19], [x1, y, z - .19], [x1, y + h, z - .19], [x0, y + h, z - .19], 0xffffff, [[u + e, v + e], [u + .25 - e, v + e], [u + .25 - e, v + .25 - e], [u + e, v + .25 - e]]); B.tag = dt; };
    if (q < .055 && !st.noLit) { pane(12 + Math.floor(dr(4))); this.litWin = this.litWin || []; this.litWin.push(B.world(cx, y + h / 2, z + .8).clone()); } else if (q < .33) { pane(8 + Math.floor(dr(4))); for (let i = 0; i < 5; i++) { const g = dr(.1, .32), up = dr() < .5; B.geo('glass', new THREE.ConeGeometry(g * .4, g, 3), cx + dr(-w / 2 + .1, w / 2 - .1), up ? y + h - t - g / 2 : y + t + g / 2, zf, up ? PI : 0, 0, 0, 1, 1, .05); } } else pane(Math.floor(dr(8)));
    if (q > .33 && q < .52) for (let k = 0; k < 4; k++) { if (dr() < .12) continue; B.box('wood', cx + dr(-.05, .05), y + .12 + k * h * .235, z - .02 + dr(.03), w + .2, .19, .032, { tilt: [0, 0, dr(-.13, .13)], col: dpick([0xffffff, 0xcab49a, 0x9a8a78]), bottom: true, bevel: .005 }); }
    else if (q > .9) { B.box('metal', cx, y + .02, z + .16, .72, .46, .56, { col: 0xb0aea4, bottom: true }); for (let i = 0; i < 6; i++) B.box('rubber', cx, y + .08 + i * .06, z + .445, .6, .022, .012, { bottom: true }); for (const s of [-1, 1]) B.beam('metal', new V3(cx + s * .3, y - .3, z), new V3(cx + s * .3, y, z + .4), .014, .014, 0x5a5650, 4); }
    else if (q > .84) B.grid('cloth', 5, 7, (i, j) => [cx - w * .32 + i / 5 * w * .64, y + .1 - j / 7 * 1.0, z + .2 + Math.sin(i * 1.4 + j * .5) * .045 + .03], { col: dpick([0x8a8272, 0x6a4a42, 0x55606a]), flip: true });
    this.B.tag = _t;
  }
  style() { return { mt: dpick(['brick', 'brick', 'brick', 'plaster', 'concrete']), col: dpick([0xffffff, 0xd8c4b4, 0xb8a89c, 0xc8c8c0]), trim: dpick([0xc4bdae, 0xa8a398, 0xb8ac98]), frame: dpick([0x8a8478, 0x5a6458, 0x6a5a4c, 0x9a968a]), lintel: Math.floor(dr(3)), mull: dr() < .5, quoin: dr() < .5, course: dr() < .7 }; }
  /** Shell hole: ragged brick courses round a real recess with a gutted room behind it, and the fallen masonry below. */
  breach(cx, y0, y1, hw, Z, plastered, drop) {
    const B = this.B, r = XR, R = (a, b) => a + r() * (b - a), D = 1.5, zb = Z - D, x0 = cx - hw, x1 = cx + hw, dk = 0x6a6258; B.quad('plaster', [x0, y0, zb], [x1, y0, zb], [x1, y1, zb], [x0, y1, zb], dk); B.quad('brick', [x0, y0, zb], [x0, y1, zb], [x0, y1, Z], [x0, y0, Z], dk); B.quad('brick', [x1, y1, zb], [x1, y0, zb], [x1, y0, Z], [x1, y1, Z], dk); B.quad('concrete', [x0, y0 + .02, Z], [x1, y0 + .02, Z], [x1, y0 + .02, zb], [x0, y0 + .02, zb], dk); B.quad('concrete', [x0, y1, zb], [x1, y1, zb], [x1, y1, Z], [x0, y1, Z], dk);
    const ry = (y1 - y0) / 2, my = (y0 + y1) / 2, n = Math.floor((y1 - y0) / .078); for (let i = 0; i < n; i++) { const y = y0 + i * .078, t = (y + .04 - my) / ry, half = hw * Math.sqrt(Math.max(0, 1 - t * t * .82)) * R(.62, .97); for (const s of [-1, 1]) { const len = Math.max(.05, hw - half + R(-.05, .09) + (i % 2 ? .1 : 0)); B.box('brick', cx + s * (hw - len / 2), y, Z - .125, len, .07, .25 + R(-.02, .015), { col: new THREE.Color(0xffffff).multiplyScalar(R(.7, 1.1)).getHex(), flat: 1, bottom: true }); } }
    for (let i = 0; i < 5; i++) { const x = cx + R(-hw, hw) * .8, up = r() < .6; B.beam('metal', new V3(x, up ? y1 : y0, Z - .1), new V3(x + R(-.25, .25), up ? y1 - R(.25, .8) : y0 + R(.2, .5), Z + R(.0, .3)), .011, .009, 0x8a4a2a, 4); } B.box('wood', cx + R(-.3, .3), y0 + .1, Z - .7, .12, (y1 - y0) * 1.1, .1, { tilt: [R(-.2, .3), 0, R(.4, .9)], col: 0x8a7a68, bottom: true }); for (let i = 0; i < 9; i++) B.box('brick', cx + R(-hw, hw) * .85, y0 + .02, Z - R(.1, 1.1), .21, .07, .1, { tilt: [R(-.5, .5), R(0, 3), R(-.5, .5)], bevel: .006 });
    if (plastered) { const m = 54, e = (i, k) => { const a = i / m * TAU, q = k ? 1.04 + .62 * lump(Math.cos(a) * 1.6 + cx, Math.sin(a) * 1.6 + y0, 3) + .3 * (lump(Math.cos(a) * 6 + cx, Math.sin(a) * 6, 8) - .5) + .1 * (hash3(i % m, 3, 1) - .5) : 1; return [cx + Math.cos(a) * hw * q * (k ? 1.1 : .96), my + Math.sin(a) * ry * q * (k ? 1.06 : .96), Z + .008]; }; for (let i = 0; i < m; i++) B.quad('brick', e(i, 0), e(i, 1), e(i + 1, 1), e(i + 1, 0)); }
    for (let i = 0; i < 46; i++) { const d = R(0, 1) ** 1.5, s = R(.08, .34) * (1 - d * .5), x = cx + R(-1.4, 1.4), z = Z + .2 + d * 1.9; B.box(r() < .7 ? 'brick' : 'concrete', x, drop - .03 + (1 - d) * R(0, .3), z, s * 1.5, s * .7, s, { tilt: [R(-.6, .6), R(0, 3), R(-.6, .6)], bevel: Math.min(.02, s * .12) }); }
  }
  /** Storeys above street level: four modelled walls with real openings, string courses, quoins, pipes, dentils. */
  storeys(w, d, y0, floors, S = this.style()) {
    const B = this.B, F = 3.25, H = floors * F, ww = 1.22, wh = 1.72, wp = B.world(0, 0, 0), hero = Math.hypot(wp.x + 14, wp.z + 14) < 9, bf = hero ? 0 : XR() < .5 ? [0, 2][Math.floor(XR() * 2)] : -1, bi = XR(); for (let f = 0; f < 4; f++) {
      const side = f % 2, W = side ? d : w, Z = (side ? w : d) / 2, n = Math.max(1, Math.floor((W - 1) / (side ? 4.2 : 2.7))), holes = [], at = []; let br = null; const bn = f === bf ? Math.floor(bi * n) : -1; for (let j = 0; j < floors; j++) for (let i = 0; i < n; i++) { if (side && dr() < .3) continue; const cx = (i - (n - 1) / 2) * (W - 1.2) / n, y = y0 + j * F + .85; if (j === 0 && i === bn) { const hw = Math.min(1.25, (W - 1.2) / n * .46); br = [cx, y - .5, y + wh + .22, hw]; holes.push([cx - hw, cx + hw, y - .5, y + wh + .22]); continue; } holes.push([cx - ww / 2, cx + ww / 2, y, y + wh]); at.push([cx, y]); }
      B.at(0, 0, 0, f * PI / 2, () => {
        B.wall(S.mt, -W / 2, W / 2, y0, y0 + H, Z, holes, .2, S.col); for (const [cx, y] of at) this.sash(cx, y, ww, wh, Z, S); if (br) this.breach(br[0], br[1], br[2], br[3], Z, S.mt !== 'brick', -y0 + y0 - 0);
        const tg = B.tag; B.tag = tg || 'd'; if (!side) for (let i = 0; i < W / .5; i++) B.box('concrete', -W / 2 + .25 + i * .5, y0 + H - .26, Z + .1, .16, .22, .2, { col: S.trim, flat: 1, bottom: true });
        if (S.quoin) for (let i = 0; i < H / .42; i++) for (const e of [-1, 1]) B.box('concrete', e * (W / 2 - (i % 2 ? .2 : .13)), y0 + i * .42 + .02, Z + .005, i % 2 ? .4 : .26, .38, .05, { col: S.trim, bevel: .012, bottom: true });
        const px = (W / 2 - .35) * (dr() < .5 ? -1 : 1); B.pipe('metal', [[px, y0 + H - .3, Z + .1], [px, y0 - 3.2, Z + .1], [px + .02, y0 - 3.45, Z + .3]], .055, 0x6a6a62); for (let i = 0; i < floors * 2; i++) B.box('metal', px, y0 + .5 + i * 1.6, Z + .06, .17, .05, .13, { col: 0x55554e, flat: 1, bottom: true }); B.lathe('metal', px, y0 + H - .32, Z + .12, [[.05, 0], [.13, .16], [.13, .24], [.11, .24]], 8, 0x6a6a62);
        if (side) { const sx = dr(-W / 4, W / 4); B.pipe('rubber', [[sx, y0 - 2.4, Z + .03], [sx, y0 + H * .6, Z + .03], [sx + 1.4, y0 + H * .6 + .1, Z + .03]], .018, 0x555555, 5); B.box('metal', sx, y0 - 2.7, Z + .08, .42, .6, .18, { col: 0x8a8a80 }); B.box('metal', sx + .5, y0 - 2.5, Z + .07, .24, .34, .14, { col: 0x77776e }); } B.tag = tg;
      });
    }
    if (S.course) for (let j = 0; j <= floors - 1; j++) B.box('concrete', 0, y0 + j * F - .02, 0, w + .14, .16, d + .14, { col: S.trim, bottom: true });
  }
  /** Steel fire escape with slatted landings, railings and raked ladders. */
  escape(fx, y0, floors, z) { const _t = this.B.tag; this.B.tag = this.B.tag || 'd';
    const B = this.B, c = 0x4a4038; for (let f = 0; f < floors; f++) { const y = y0 + f * 3.25; for (let i = 0; i < 9; i++) B.box('metal', fx, y, z + .14 + i * .125, 3.1, .025, .055, { col: c, flat: 1, bottom: true }); for (const e of [-1.55, 1.55]) { B.box('metal', fx + e, y - .04, z + .6, .05, .07, 1.16, { col: c, flat: 1, bottom: true }); B.beam('metal', new V3(fx + e, y - .85, z), new V3(fx + e, y - .02, z + 1.05), .022, .022, c, 5); for (const h of [.5, .98]) B.beam('metal', new V3(fx + e, y + h, z), new V3(fx + e, y + h, z + 1.18), .016, .016, c, 5); } for (const h of [.5, .98]) B.beam('metal', new V3(fx - 1.55, y + h, z + 1.18), new V3(fx + 1.55, y + h, z + 1.18), h > .9 ? .022 : .014, .016, c, 5); for (let i = 0; i <= 14; i++) B.beam('metal', new V3(fx - 1.55 + i * 3.1 / 14, y, z + 1.18), new V3(fx - 1.55 + i * 3.1 / 14, y + .98, z + 1.18), .009, .009, c, 4);
      if (f) { const a = f % 2 ? 1 : -1, p0 = new V3(fx - a * 1.2, y - 3.22, z + .75), p1 = new V3(fx + a * .75, y, z + .75); for (const o of [-.24, .24]) B.beam('metal', p0.clone().add(new V3(0, 0, o)), p1.clone().add(new V3(0, 0, o)), .025, .025, c, 5); for (let i = 1; i < 12; i++) { const p = p0.clone().lerp(p1, i / 12); B.box('metal', p.x, p.y, p.z, .16, .02, .46, { col: c, flat: 1, bottom: true }); } } }
    for (const o of [-.2, .2]) B.beam('metal', new V3(fx + 1.1 + o, y0 - 1.5, z + .95), new V3(fx + 1.1 + o, y0 + .1, z + .95), .016, .016, c, 5); for (let i = 0; i < 6; i++) B.beam('metal', new V3(fx + .9, y0 - 1.4 + i * .28, z + .95), new V3(fx + 1.3, y0 - 1.4 + i * .28, z + .95), .011, .011, c, 4);
    this.B.tag = _t;
  }
  /** Ground-storey shopfront bays for the solid tenements: piers, stall risers, shutters, panelled doors. */
  plinth(w, d) {
    const B = this.B, H = 3.6; for (const f of [0, 2]) B.at(0, 0, 0, f * PI / 2, () => {
      const n = Math.floor(w / 3.4), Z = d / 2 + .06, holes = [], bays = []; for (let i = 0; i < n; i++) { const cx = (i - (n - 1) / 2) * 3.4, dor = this.r() < .25, col = dor ? 0 : this.rp([0x9a958a, 0x7d8a86, 0x9a7a60]), gr = this.r() < .16 ? Math.floor(this.r() * 8) : -1; bays.push([cx, dor, col, gr]); holes.push(dor ? [cx - .62, cx + .62, .16, 2.65] : [cx - 1.28, cx + 1.28, .34, 2.85]); }
      B.wall('concrete', -w / 2 - .06, w / 2 + .06, 0, H, Z, holes, .32, 0xa8a298); for (let i = 0; i <= n; i++) { const px = (i - n / 2) * 3.4; if (Math.abs(px) > w / 2 - .1) continue; B.box('concrete', px, 0, Z + .06, .5, .34, .2, { col: 0xb0aa9e }); B.box('concrete', px, .34, Z + .04, .4, 2.75, .14, { col: 0xb0aa9e }); B.box('concrete', px, 3.05, Z + .07, .52, .2, .22, { col: 0xb0aa9e, bottom: true }); }
      for (const [cx, dor, col, gr] of bays) {
        B.quad('rubber', [cx - 1.4, 0, Z - .325], [cx + 1.4, 0, Z - .325], [cx + 1.4, 3, Z - .325], [cx - 1.4, 3, Z - .325]);
        if (dor) { B.box('concrete', cx, 0, Z + .24, 1.8, .15, .7); B.box('wood', cx, .16, Z - .24, 1.24, 2.5, .07, { col: 0x7a6a58 }); for (const [yy, hh] of [[.32, .7], [1.2, 1.1]]) for (const s of [-1, 1]) { B.box('wood', cx + s * .26, yy, Z - .2, .4, hh, .02, { col: 0x5a4c40, bevel: .008, bottom: true }); } B.geo('chrome', new THREE.SphereGeometry(.035, 8, 6), cx + .46, 1.15, Z - .17); B.box('concrete', cx, 2.66, Z + .1, 1.6, .16, .4, { col: 0xb0aa9e, bottom: true }); }
        else { const lift = dr() < .22 ? dr(.35, .9) : 0, bent = dr() < .4 ? dr(.06, .16) : 0; B.sheet('corrugated', cx, .36 + lift, Z - .2, 2.56, 2.44 - lift, { dir: 'h', col, pitch: .13, amp: .018, bend: (u, v) => -bent * Math.exp(-((u - .45) ** 2 * 14 + (v - .3) ** 2 * 10)) }); if (lift) { B.box('rubber', cx, .36, Z - .3, 2.5, lift, .02, { flat: 1 }); B.box('metal', cx, .33 + lift, Z - .18, 2.5, .06, .06, { col, tilt: [0, 0, dr(-.03, .03)], bottom: true }); } B.box('metal', cx, 2.62, Z - .1, 2.56, .26, .22, { col: 0x5a5a54, bottom: true }); for (const s of [-1, 1]) B.box('metal', cx + s * 1.25, .34, Z - .15, .07, 2.4, .1, { col: 0x5a5a54 }); B.box('concrete', cx, .26, Z + .02, 2.75, .1, .22, { col: 0xb0aa9e }); }
        if (gr >= 0) B.box('graf', cx, .7, Z + (dor ? .005 : -.165), dor ? 1.1 : 2.4, .8, .004, { uv: this.gr(gr) });
      }
      B.box('concrete', 0, 3.2, Z + .08, w + .3, .12, .26, { col: 0xb8b2a4, bottom: true }); B.box('concrete', 0, 3.32, Z + .14, w + .42, .2, .4, { col: 0xb8b2a4, bottom: true });
    }); for (const s of [-1, 1]) B.at(0, 0, 0, s * PI / 2, () => { B.wall('concrete', -d / 2 - .06, d / 2 + .06, 0, H, w / 2 + .06, [], 0, 0x98928a); B.box('concrete', 0, 0, w / 2 + .1, d + .2, .4, .12, { col: 0xa8a298 }); });
  }
  /** Parapet that has lost pieces: courses drop away at random and leave exposed brick stubs. */
  parapet(len, h, t, mt, col, sag = 0) { const B = this.B, dip = (x) => -sag * Math.cos(PI * clamp(x / len, -.5, .5)), n = Math.max(2, Math.round(len / .62)); let gone = 0; for (let i = 0; i < n; i++) { if (gone <= 0 && dr() < .07) gone = 1 + Math.floor(dr(3)); const cut = gone-- > 0 ? dr(.1, .55) : 1, x = -len / 2 + (i + .5) * len / n; B.box(cut < 1 ? 'brick' : mt, x, dip(x) - (sag ? .12 : 0), 0, len / n + .002, h * cut, t, { col: cut < 1 ? 0xffffff : col, bevel: cut < 1 ? .03 : .001 }); if (cut === 1) B.lod('d', () => B.box('concrete', x, h + dip(x), 0, len / n - .012, .07, t + .1, { col: 0xb0aa9e, tilt: [0, 0, dr(-.012, .012)], bottom: true, bevel: .014 })); else for (let k = 0; k < 3; k++) B.box('brick', x + dr(-.3, .3), 0, dr(-.35, .35), .21, .065, .1, { tilt: [dr(-.3, .3), dr(3), dr(-.2, .2)], bevel: .006 }); } }
  /* ---- buildings ---- */
  /** Enterable storefront. Local origin = centre, front faces +Z. */
  shop(x, z, yaw, w, d, o = {}) {
    const B = this.B, T = .3, H = 4, wm = o.mat || 'brick', wc = o.col || 0xffffff; B.at(x, 0, z, yaw, () => {
      const hw = w / 2, hd = d / 2, wall = (cx, y, cz, ww, h, dd, m = wm, e = {}) => B.box(m, cx, y, cz, ww, h, dd, { solid: true, mat: m === 'wood' ? 'wood' : 'concrete', novault: h > 1.5 ? 1 : 0, col: wc, bottom: y > 0, flat: 1, ...e });
      B.box('tiles', 0, 0, 0, w, .02, d, { col: o.floor || 0xffffff }); wall(-hw + T / 2, 0, 0, T, H, d); wall(hw - T / 2, 0, 0, T, H, d);
      B.box('plaster', -hw + T + .02, 0, 0, .04, H, d - T * 2, { col: o.inner || 0xb9b7a4 }); B.box('plaster', hw - T - .02, 0, 0, .04, H, d - T * 2, { col: o.inner || 0xb9b7a4 });
      // back wall with service door
      const bx = o.backDoor === undefined ? this.rr(-hw + 1.8, hw - 1.8) : o.backDoor;
      if (bx === null) wall(0, 0, -hd + T / 2, w - T * 2, H, T); else { const a = -hw + T, b = bx - .75, c = bx + .75, e = hw - T; if (b - a > .05) wall((a + b) / 2, 0, -hd + T / 2, b - a, H, T); if (e - c > .05) wall((c + e) / 2, 0, -hd + T / 2, e - c, H, T); wall(bx, 2.5, -hd + T / 2, 1.5, H - 2.5, T); this.addDoor(bx, -hd + T / 2, 0); }
      // front: door + broken display windows
      const dx = o.door ?? this.rp([-hw * .45, 0, hw * .45]), z0 = hd - T / 2, spans = [[-hw + T, dx - .75], [dx + .75, hw - T]];
      wall(0, 2.7, z0, w - T * 2, H - 2.7, T); wall(dx, 2.5, z0, 1.5, .2, T);
      for (const [a, b] of spans) {
        const L = b - a; if (L < 2.2) { if (L > .05) wall((a + b) / 2, 0, z0, L, 2.7, T); continue; }
        wall(a + .2, 0, z0, .4, 2.7, T); wall(b - .2, 0, z0, .4, 2.7, T); const cx = (a + b) / 2, ww = L - .8; wall(cx, 0, z0, ww, .8, T);
        B.box('concrete', cx, .8, z0, ww + .1, .07, T + .16, { col: 0xb0aa9e }); { const fr = 0x6a675e, zf = z0 + .02, m = Math.max(2, Math.round(ww / 1.1)); for (let k = 0; k <= m; k++) B.box('metal', cx - ww / 2 + .03 + k * (ww - .06) / m, .86, zf, .055, 1.84, .07, { col: fr, bevel: .008 }); for (const yy of [.86, 2.12, 2.65]) B.box('metal', cx, yy, zf, ww, .05, .07, { col: fr, bottom: true, bevel: .008 }); for (let k = 0; k < m; k++) if (dr() < .62) { const xx = cx - ww / 2 + .03 + (k + .5) * (ww - .06) / m; B.box('carglass', xx, 2.16, zf, (ww - .06) / m - .05, .49, .012, { flat: 1 }); } B.box('brick', cx, .02, hd + .03, ww - .1, .7, .05, { col: 0xd0c0b0, bottom: true }); } const st = this.r();
        if (st < .35) { for (let k = 0; k < 4; k++) B.box('wood', cx + this.rr(-.1, .1), .95 + k * .43, z0 + .19, ww + .3, .24, .04, { tilt: [0, 0, this.rr(-.07, .07)] }); B.solid(cx, .8, z0, ww, 1.9, .1, { mat: 'wood', novault: 1 }); }
        else { for (let k = 0; k < 9; k++) { const s = this.rr(.12, .5), sx = cx + this.rr(-ww / 2 + .1, ww / 2 - .1), top = k % 3 === 0; B.geo('glass', new THREE.ConeGeometry(s * .45, s, 3), sx, top ? 2.7 - s / 2 : .86 + s / 2, z0, top ? PI : 0, 0, 0, 1, 1, .06); } }
      }
      if (this.r() < .55 || o.frontDoor) this.addDoor(dx, z0, 0); else this.doorFrame(dx, z0, 0, new THREE.Color(0xa08a70));
      // roof + parapet (reachable from stacked containers)
      B.box('concrete', 0, H, 0, w + .1, .3, d + .1, { solid: true, mat: 'concrete', novault: 0, bottom: true, col: 0x9d9a94 }); this.trimShop(w, d, H, wc); const wx = B.world(0, 0, 0);
      this.interiors.push({ x: wx.x, z: wx.z, w: w - T * 1.4, d: d - T * 1.4, yaw: B.yaw, kind: o.kind, lamp: !!o.lamp, h: wx.y + H + .25 });
      if (!o.floors) { for (const s of [-1, 1]) { B.solid(s * (hw - .1), H + .3, 0, .25, .5, d, { mat: 'concrete' }); B.at(s * (hw - .1), H + .3, 0, PI / 2, () => this.parapet(d, .43, .25, wm, wc)); B.solid(0, H + .3, s * (hd - .1), w, .5, .25, { mat: 'concrete' }); B.at(0, H + .3, s * (hd - .1), 0, () => this.parapet(w, .43, .25, wm, wc)); } this.hvac(this.rr(-hw + 2, hw - 2), H + .3, this.rr(-hd + 2, hd - 2)); if (o.roofCrate) this.addCrate(-hw + 1.4, -hd + 1.5, .5, 'ammo', H + .3); this.addLadder(hw + .14, -hd + 1.5, H + .35, PI / 2); const rp = B.world(hw * .35, H + .3, -hd * .2), rk = this.rp(['med', 'pistol', 'shotgun', 'battery', 'scrap']), rm = this._makePickupMesh(rk, rp.x, rp.y, rp.z, this.rr(0, TAU)); this.root.add(rm); this.pickups = this.pickups || []; this.pickups.push({ p: new V3(rp.x, rp.y + .08, rp.z), mesh: rm, kind: rk, taken: false }); }
      else { const fh = o.floors * 3.25; B.solid(0, H + .3, 0, w, fh, d, { mat: 'concrete', novault: 1 }); this.storeys(w, d, H + .3, o.floors); this.crown(w, d, H + .3 + fh); }
      // signage, awning
      if (o.sign === null) { if (o.kind !== 'shelter') B.box('graf', 1.5, 2.75, hd + .012, 6, 1, .004, { uv: this.gr(1) }); B.lod('i', () => this.furnish(o.kind, w - T * 2, d - T * 2, dx, bx)); const p = B.world(0, 3.1, -.5); B.geo('glow', SphG(.07), 0, 3.24, -.5, 0, 0, 0, 1, 1, 1, o.lamp); this.sources.push({ p, c: new THREE.Color(o.lamp), i: o.kind === 'shelter' ? 12 : 7, d: o.kind === 'shelter' ? 13 : 9, f: o.lampF || 'sick', up: .6, in: 1 }); return; }
      const si = o.sign ?? 0, sv = 1 - (si + 1) / 8, lit = o.lit, sw = Math.min(w * .62, 7.2); B.box('metal', 0, 2.95, hd + .12, sw + .2, 1.02, .22, { col: 0x3a3a3a, bottom: true }); B.box(lit ? 'signLit' : 'sign', 0, 3.03, hd + .235, sw, .86, .02, { uv: [[0, sv], [1, sv], [1, sv + 1 / 8], [0, sv + 1 / 8]] });
      if (lit) this.sources.push({ p: B.world(0, 3.1, hd + 1.1), c: new THREE.Color([0x6fe0b0, 0xff5040, 0xffb040, 0xff8040, 0xffe8c0, 0x70b8ff, 0xa0e060, 0xff5040][si]), i: 4, d: 8, f: 'neon', night: 1 });
      if (!lit && this.r() < .6) { const ac = this.rp([0x9d4a40, 0x5c7a6c, 0x7d7a6a]), at = this.rr(-.03, .03), aw = w * .8, sd = dr(50), n = 26, f = (i, j) => { const u = i / n - .5, v = j / 6; return [u * aw, 2.9 - v * .52 + u * aw * at - .11 * Math.sin(v * PI) * (.6 + .4 * Math.cos(u * 26)) - (j === 6 ? Math.max(0, lump(u * 9 + sd, 1, 1) - .55) * .5 : 0), hd + .08 + v * 1.6]; }, cell = (i, j) => lump(i * .31 + sd, j * .5, 2) > .8 ? null : { col: Math.floor(i / 2) % 2 ? 0xb8b0a0 : ac }; B.grid('cloth', n, 6, f, { cell, flip: true }); B.grid('cloth', n, 1, (i, j) => { const p = f(i, 6); return [p[0], p[1] - j * (.2 + .05 * Math.cos(i * PI)), p[2]]; }, { cell: (i) => cell(i, 5), flip: true }); for (const e of [-1, 0, 1]) { B.beam('metal', new V3(e * aw / 2 * .98, 2.32, hd + 1.66), new V3(e * aw / 2 * .98, 2.86, hd + .05), .018, .018, 0x5a5650, 6); } B.beam('metal', new V3(-aw / 2, 2.36 - aw / 2 * at, hd + 1.68), new V3(aw / 2, 2.36 + aw / 2 * at, hd + 1.68), .018, .018, 0x5a5650, 6); }
      B.lod('i', () => this.furnish(o.kind || 'store', w - T * 2, d - T * 2, dx, bx)); if (this.r() < .75) B.box('graf', -hw + 2.4, .5, -hd - .012, 4, .9, .004, { uv: this.gr(Math.floor(this.r() * 8)) });
      if (o.lamp) { const p = B.world(0, 3.1, -.5); B.beam('rubber', new V3(0, 4, -.5), new V3(0, 3.35, -.5), .012, .012, 0x222222, 4); B.geo('metal', new THREE.ConeGeometry(.22, .16, 12, 1, true), 0, 3.32, -.5, 0, 0, 0, 1, 1, 1, 0x555550); B.geo('glow', SphG(.07), 0, 3.24, -.5, 0, 0, 0, 1, 1, 1, o.lamp); this.sources.push({ p, c: new THREE.Color(o.lamp), i: o.lampF ? 7 : 5, d: 9, f: o.lampF || 'sick', up: .38, in: 1 }); }
    });
  }
  /** Shelf stock: tins in stacks, bottles, dented cartons. */
  goods(k, x, y, z, s, h, col, a, fallen) { const _t = this.B.tag; this.B.tag = this.B.tag || 'i';
    const B = this.B; if (k === 0) { const r = s * .32, n = 1 + Math.floor(dr(3)); for (let i = 0; i < n; i++) for (let q = 0; q < 1 + Math.floor(dr(2.4)); q++) { const f = fallen && q === 0; B.lathe('metal', x + (i - n / 2) * r * 2.1, y + (f ? r : q * r * 2.4), z + dr(-.02, .02), [[0, 0], [r, 0], [r, .012], [r * .95, .02], [r * .95, r * 2.2], [r, r * 2.25], [r, r * 2.35], [r * .9, r * 2.3], [0, r * 2.3]], 12, col); } }
    else if (k === 1) { for (let i = 0; i < 2 + Math.floor(dr(3)); i++) { const r = .035, H = .2 + dr(.08); B.lathe('glass', x + (i - 1) * .085, y, z + dr(-.05, .05), [[0, 0], [r, 0], [r, H * .6], [r * .4, H * .78], [r * .38, H], [0, H]], 10, dpick([0x6a8a5a, 0x9a6a3a, 0xc0c8c0])); } }
    else { B.box('cloth', x, y, z, s, h, .16, { col, tilt: [0, a, fallen ? 1.4 : dr(-.04, .04)], bevel: .008 }); B.box('cloth', x, y + h * .3, z + (z > 0 ? .0805 : -.0805), s * .8, h * .35, .003, { col: 0xc8c0a8, tilt: [0, 0, 0], flat: 1, bottom: true }); }
    this.B.tag = _t;
  }
  /** Suspended ceiling with missing tiles, joists and wiring above, skirting, pipe runs, plaster scars. */
  dressRoom(hw, hd) { const _t = this.B.tag; this.B.tag = this.B.tag || 'i';
    const B = this.B, g = 1.2, nx = Math.floor(hw * 2 / g), nz = Math.floor(hd * 2 / g), H = 3.62; for (let i = 0; i < Math.floor(hw * 2 / .9); i++) B.box('wood', -hw + .45 + i * .9, 3.78, 0, .09, .22, hd * 2, { col: 0x8a7a68, bottom: true, flat: 1 });
    for (let i = 0; i <= nx; i++) B.box('metal', -hw + i * hw * 2 / nx, H, 0, .035, .035, hd * 2, { col: 0xa8a69a, flat: 1, bottom: true }); for (let j = 0; j <= nz; j++) B.box('metal', 0, H, -hd + j * hd * 2 / nz, hw * 2, .035, .035, { col: 0xa8a69a, flat: 1, bottom: true });
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const q = lump(i * .55 + hw * 3, j * .55 + hd, 1), x = -hw + (i + .5) * hw * 2 / nx, z = -hd + (j + .5) * hd * 2 / nz; if (q > .58) { if (dr() < .3) B.box('plaster', x + dr(-.2, .2), H - .42, z, g * .92, .02, g * .9, { col: 0xb8b4a4, tilt: [0, dr(-.2, .2), dr(.6, 1.0)], bottom: true }); else if (dr() < .4) B.beam('rubber', new V3(x, 3.8, z), new V3(x + dr(-.3, .3), dr(2.5, 3.2), z + dr(-.3, .3)), .008, .008, 0x333333, 4); if (dr() < .35) for (let k = 0; k < 4; k++) B.box('plaster', x + dr(-.6, .6), .03, z + dr(-.6, .6), dr(.12, .5), .02, dr(.1, .4), { col: 0xb8b4a4, tilt: [dr(-.1, .1), dr(3), dr(-.1, .1)] }); continue; } B.box('plaster', x, H + .02, z, hw * 2 / nx - .03, .02, hd * 2 / nz - .03, { col: new THREE.Color(0xc0bcac).multiplyScalar(dr(.7, 1)).getHex(), flat: 1, bottom: true, tilt: [dr(-.012, .012), 0, dr(-.012, .012)] }); }
    for (const s of [-1, 1]) { B.box('wood', s * (hw - .035), 0, 0, .025, .13, hd * 2, { col: 0x9a8a74, bevel: .005 }); B.box('wood', s * (hw - .035), .95, 0, .03, .07, hd * 2, { col: 0x9a8a74, bevel: .006, bottom: true }); } B.pipe('metal', [[-hw + .1, .02, -hd + .12], [-hw + .1, 3.5, -hd + .12], [hw - .1, 3.5, -hd + .12]], .035, 0x8a7a6a); for (const x of [-hw * .4, hw * .5]) { B.box('metal', x, H - .06, hd * .2, 1.2, .07, .3, { col: 0xb8b6aa, bottom: true, tilt: [0, 0, dr() < .4 ? .16 : 0] }); for (const s of [-.07, .07]) B.cyl('plaster', x, H - .08, hd * .2 + s, .018, .018, 1.12, 0xd8d8d0, 8, 0, PI / 2); }
    this.B.tag = _t;
  }
  furnish(kind, w, d, dx, bx) {
    const B = this.B, hw = w / 2, hd = d / 2, solid = (e = {}) => ({ solid: true, mat: 'wood', ...e });
    const shelf = (x, z, yaw, L) => B.at(x, 0, z, yaw, () => { B.box('metal', 0, .06, 0, L, 1.69, .012, { col: 0x8a8a82, flat: 1 }); for (const e of [-1, 0, 1]) B.box('metal', e * (L / 2 - .03), 0, 0, .05, 1.8, .06, { col: 0x6a6a62 }); for (const yy of [.12, .55, .98, 1.4]) for (const s of [-1, 1]) B.box('sign', 0, yy - .012, s * .315, L - .06, .055, .008, { uv: [[.2, .01], [.6, .01], [.6, .02], [.2, .02]] }); for (const y of [.12, .55, .98, 1.4]) { B.box('metal', 0, y, 0, L, .035, .62, { col: 0x9a9a90, bottom: true }); for (let i = 0; i < L * 2.4; i++) if (this.r() < .42) { const s = this.rr(.1, .24); this.goods(this.rp([0, 1, 2]), this.rr(-L / 2 + .15, L / 2 - .15), y + .035, this.rp([-1, 1]) * .17, s, this.rr(.1, .27), this.rp([0xa8463a, 0x5a7a8a, 0xb5a15a, 0xb0aa9a, 0x4a6048]), this.rr(-.5, .5), this.r() < .2); } } for (const s of [-1, 1]) { B.box('metal', s * L / 2, 0, 0, .03, 1.78, .56, { col: 0x8a887c, bevel: .006 }); B.box('metal', s * (L / 2 + .02), .1, 0, .015, 1.5, .4, { col: 0xa8a290, bevel: .004 }); } B.solid(0, 0, 0, L + .05, 1.78, .62, { mat: 'metal', novault: 1 }); });
    const spots = [[-hw + .75, -hd + .7], [hw - .75, -hd + .7], [-hw + .75, .3], [hw - .75, .3]].filter(([a, b]) => bx === null || Math.abs(a - bx) > 1.35 || b > -hd + 1.5);
    const cr = (i, k) => { const s = spots[i % spots.length]; if (s) this.addCrate(s[0], s[1], s[0] < 0 ? PI / 2 : -PI / 2, k); };
    if (kind === 'store') { const n = Math.max(1, Math.floor((w - 3.4) / 2.6)); for (let i = 0; i < n; i++) { const x = (i - (n - 1) / 2) * 2.6; if (Math.abs(x - dx) < .4 && n < 3) continue; shelf(x, -.6, PI / 2 + (this.r() < .2 ? .25 : 0), Math.min(3.6, d - 5)); } const cx = dx > 0 ? -hw + 1.9 : hw - 1.9; B.box('wood', cx, 0, hd - 2, 2.2, 1.0, .65, solid()); B.box('metal', cx + .3, 1.0, hd - 2, .42, .28, .36, { col: 0x55554f }); cr(0, 'supply'); if (this.r() < .6) cr(1, this.rp(['medical', 'ammo'])); }
    else if (kind === 'diner') { B.box('wood', 0, 0, -hd + 2.1, w - 4, 1.05, .6, solid()); for (let i = 0; i < 5; i++) { const x = (i - 2) * 1.2; B.cyl('metal', x, .33, -hd + 2.9, .05, .05, .66, 0x999990, 8); B.cyl('cloth', x, .7, -hd + 2.9, .19, .19, .1, 0x7a221c, 12); } for (const s of [-1, 1]) for (const zz of [hd - 2.4]) { const x = s * (hw - 1.3); B.box('wood', x, .7, zz, 1.1, .06, .75, {}); B.cyl('metal', x, .35, zz, .05, .05, .7, 0x888880); for (const q of [-1, 1]) { B.box('cloth', x, 0, zz + q * .85, 1.2, .48, .5, { col: 0x6a201a }); B.box('cloth', x, .48, zz + q * 1.06, 1.2, .6, .12, { col: 0x6a201a }); } B.solid(x, 0, zz, 1.2, .85, 2.2, { mat: 'wood' }); } cr(0, 'supply'); }
    else if (kind === 'ward') { for (let i = 0; i < Math.floor((d - 3) / 1.9); i++) for (const s of [-1, 1]) { const zz = -hd + 2.3 + i * 1.9, x = s * (hw - 1.25); if (s * dx > 0 && zz > hd - 2.4) continue; B.box('metal', x, .42, zz, 1.9, .08, .8, { col: 0xa8aca6 }); B.box('cloth', x, .5, zz, 1.8, .12, .74, { col: this.rp([0xb5b0a0, 0x8a3a30, 0xa09a88]) }); for (const q of [-1, 1]) B.cyl('metal', x + q * .85, .3, zz, .025, .025, .8, 0x888880, 5); B.solid(x, 0, zz, 1.9, .64, .8, { mat: 'cloth' }); if (this.r() < .4) B.at(x, .55, zz, PI / 2, () => this.bodybag(0, 0, PI / 2)); } const s = [bx !== null && bx > 0 ? -1.2 : 1.2, -hd + .7]; this.addCrate(s[0], s[1], 0, 'medical'); }
    else if (kind === 'stock') { for (let i = 0; i < 9; i++) { const x = this.rr(-hw + 1, hw - 1), z = this.rr(-hd + 1.6, hd - 2); if (Math.abs(x - dx) > 1.4 && (bx === null || Math.abs(x - bx) > 1.4)) { const s = this.rr(.7, 1.1); this.crateProp(x, z, s); if (this.r() < .4) this.B.box('wood', x, s, z, s * .7, s * .7, s * .7, { tilt: [0, this.rr(0, 1), 0] }); } } cr(0, 'ammo'); cr(1, 'supply'); }
    else if (kind === 'shelter') {
      B.box('wood', hw - .6, .82, -1, .8, .08, 2.6, {}); for (const q of [-1, 1]) B.box('wood', hw - .6, 0, -1 + q * 1.15, .7, .82, .1); B.box('metal', hw - .5, .9, -1.6, .4, .3, .5, { col: 0x5a5f58 }); B.box('metal', hw - .75, .9, -.5, .2, .06, .5, { col: 0xa04030 }); B.solid(hw - .6, 0, -1, .8, .92, 2.6, { mat: 'wood' }); this.bench = B.world(hw - .8, .9, -1).clone();
      for (const s of [0, 1]) { B.box('metal', -hw + 1, .35, -hd + 1.2 + s * 2, 1.9, .06, .8, { col: 0x6a6f68 }); B.box('cloth', -hw + 1, .41, -hd + 1.2 + s * 2, 1.85, .13, .76, { col: 0x5e6650 }); B.box('cloth', -hw + .3, .54, -hd + 1.2 + s * 2, .4, .1, .6, { col: 0xa8a493 }); B.solid(-hw + 1, 0, -hd + 1.2 + s * 2, 1.9, .55, .8, { mat: 'cloth' }); }
      B.box('wood', -.5, 0, hd - 2.2, 1.6, .78, .9, solid()); B.box('cloth', -.5, .785, hd - 2.2, 1.2, .006, .75, { col: 0x9aa58e, tilt: [0, .12, 0] }); this.crateProp(-hw + .7, hd - .8, .8); this.crateProp(-hw + 1.6, hd - .7, .7); this.addCrate(1.6, -hd + .6, 0, 'medical'); return;
    }
    this.dressRoom(hw, hd);
    this.papers(0, 0, Math.min(hw, hd) - .5, 14); if (this.r() < .5) this.bodybag(this.rr(-1.5, 1.5), this.rr(-1, 2), this.rr(0, 3)); this.rubble(this.rr(-hw + 1, hw - 1), this.rr(0, hd - 1), .9, 7);
  }
  trimShop(w, d, H, wc) { const _t = this.B.tag; this.B.tag = this.B.tag || 'd';
    const B = this.B, hw = w / 2, hd = d / 2, t = 0xb0aa9e; for (const s of [-1, 1]) { B.box('concrete', s * (hw - .17), 0, hd + .05, .42, .5, .14, { col: t }); B.box('concrete', s * (hw - .17), .5, hd + .035, .34, 3.1, .1, { col: t }); B.box('concrete', s * (hw - .17), 3.6, hd + .06, .46, .18, .18, { col: t, bottom: true }); B.at(0, 0, 0, s * PI / 2, () => { B.box('concrete', 0, 0, hw + .04, d + .1, .36, .1, { col: 0x9a948a }); const px = dr(-hd + 1, hd - 1); B.pipe('metal', [[px, H + .1, hw + .1], [px, .5, hw + .1], [px, .25, hw + .28]], .055, 0x6a6a62); for (let i = 0; i < 3; i++) B.box('metal', px, .7 + i * 1.3, hw + .06, .17, .05, .13, { col: 0x55554e, flat: 1, bottom: true }); const mx = clamp(px + 1.4, -hd + .5, hd - .5); B.box('metal', mx, 1.1, hw + .1, .5, .7, .2, { col: 0x8a8a80 }); B.pipe('rubber', [[mx, 1.8, hw + .06], [mx, 3.4, hw + .06], [mx - 1.1, 3.5, hw + .06]], .02, 0x444444, 5); B.sheet('metal', -px * .6, 2.9, hw + .02, .7, .45, { dir: 'h', pitch: .07, amp: .025, col: 0x77756c }); }); }
    B.box('concrete', 0, 3.84, hd + .1, w + .2, .16, .3, { col: t, bottom: true }); B.box('concrete', 0, 3.98, hd + .17, w + .34, .14, .44, { col: t, bottom: true }); for (let i = 0; i < w / .55; i++) B.box('concrete', -hw + .28 + i * .55, 3.7, hd + .08, .15, .15, .16, { col: t, flat: 1, bottom: true });
    this.B.tag = _t;
  }
  hvac(x, y, z) { const _t = this.B.tag; this.B.tag = this.B.tag || 'd'; const B = this.B; B.box('metal', x, y, z, 1.5, .12, 1.1, { col: 0x5a5850 }); B.box('metal', x, y + .12, z, 1.42, .78, 1.02, { solid: true, mat: 'metal', col: 0xa8a69a, bevel: .03 }); for (let i = 0; i < 9; i++) for (const s of [-1, 1]) B.box('metal', x, y + .2 + i * .07, z + s * .515, 1.2, .035, .015, { col: 0x6a685e, flat: 1, tilt: [s * .5, 0, 0], bottom: true }); B.lathe('metal', x, y + .9, z, [[.42, 0], [.42, .07], [.38, .07], [.38, .01], [0, .01]], 20, 0x8a887e); for (let i = 0; i < 4; i++) B.box('rubber', x + Math.cos(i * PI / 2) * .17, y + .93, z + Math.sin(i * PI / 2) * .17, .3, .012, .1, { tilt: [.25, -i * PI / 2, 0], flat: 1 }); B.pipe('metal', [[x + .72, y + .5, z], [x + 1.3, y + .5, z], [x + 1.3, y - .05, z]], .05, 0x8a887e);  this.B.tag = _t; }
  crown(w, d, y) {    // cornice + rooftop silhouettes
    const B = this.B; const sag = XR() < .42 ? .22 + XR() * .3 : 0;
    if (!sag) { B.box('concrete', 0, y, 0, w + .34, .14, d + .34, { bottom: true, col: 0x9a968a }); B.box('concrete', 0, y + .14, 0, w + .62, .16, d + .62, { bottom: true, col: 0xa8a298 }); }
    else for (let f = 0; f < 4; f++) { const L = f % 2 ? d : w, Q = (f % 2 ? w : d) / 2; B.at(0, 0, 0, f * PI / 2, () => { const m = Math.round(L / 1.1); for (let i = 0; i < m; i++) { const x = (i + .5) / m * (L + .5) - (L + .5) / 2, dy = -sag * Math.cos(PI * x / (L + .5)), sl = sag * PI / L * Math.sin(PI * x / (L + .5)); B.box('concrete', x, y + dy, Q + .1, (L + .5) / m - .015, .15, .34, { bottom: true, col: 0x9a968a, tilt: [0, 0, sl] }); B.box('concrete', x, y + .15 + dy, Q + .17, (L + .5) / m - .015, .16, .5, { bottom: true, col: 0xa8a298, tilt: [0, 0, sl] }); B.box('brick', x, y - .5, Q - .06, (L + .5) / m, .5 + dy + .03, .1, { flat: 1 }); } }); }
    B.grid('concrete', 8, 8, (i, k) => [(i / 8 - .5) * w, y + .3 - (sag ? sag * .4 + sag * 1.9 * Math.sin(i / 8 * PI) * Math.sin(k / 8 * PI) : 0), -(k / 8 - .5) * d], { col: 0x8a867d });
    for (const s of [-1, 1]) { B.at(s * (w / 2 + .05), y + .3, 0, PI / 2, () => this.parapet(d + .3, .55, .24, 'brick', 0xffffff, sag)); B.at(0, y + .3, s * (d / 2 + .05), 0, () => this.parapet(w + .3, .55, .24, 'brick', 0xffffff, sag)); } this.hvac(-w / 4, y + .3, d / 5); for (let i = 0; i < 3; i++) B.lathe('metal', dr(-w / 3, w / 3), y + .3, dr(-d / 3, d / 3), [[.09, 0], [.07, .7], [.16, .72], [.16, .84], [.02, .92]], 8, 0x7a766c); const k = this.r();
    if (k < .4) { const x = this.rr(-w / 5, w / 5); for (const a of [-1, 1]) for (const b of [-1, 1]) B.beam('metal', new V3(x + a * 1.1, y + .4, b * 1.1), new V3(x + a * .8, y + 3, b * .8), .07, .07, 0x55504a); B.cyl('wood', x, y + 4.2, 0, 1.35, 1.35, 2.5, 0xa09080, 14); B.geo('metal', new THREE.ConeGeometry(1.5, .9, 14), x, y + 5.9, 0, 0, 0, 0, 1, 1, 1, 0x55504a); }
    else if (k < .75) { B.beam('metal', new V3(w / 4, y, 0), new V3(w / 4, y + 5, 0), .05, .03, 0x55504a); for (const h of [3, 3.7, 4.4]) B.box('metal', w / 4, y + h, 0, 1.6 - h * .2, .04, .04, { col: 0x55504a }); B.box('corrugated', -w / 5, y + .4, 0, 2.6, 2.2, 2.6, { col: 0x99958a }); }
    else B.box('concrete', w / 6, y + .4, -d / 8, 3, 2.6, 3);
  }
  /** Solid tenement. Front faces +Z. */
  tower(x, z, yaw, w, d, floors, facade) {
    const B = this.B; B.at(x, 0, z, yaw, () => {
      const h = 3.6 + floors * 3.25; B.solid(0, 0, 0, w + .12, 3.6, d + .12, { novault: 1, mat: 'concrete' }); B.solid(0, 3.6, 0, w, h - 3.6, d, { novault: 1, mat: 'concrete' }); this.plinth(w, d); this.storeys(w, d, 3.6, floors);
      if (floors > 1) this.escape(this.rr(-w / 4, w / 4), 3.9, Math.min(4, floors), d / 2);
      if (this.r() < .5) { this.r(); this.r(); this.r(); }
      this.crown(w, d, h);
    });
  }

  /* ---- layout ---- */
  build() {
    const B = this.B, X = [[-84, -47], [-37, -7], [7, 37], [47, 84]], Z = [[-84, -47], [-37, -6], [6, 37], [47, 84]];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const x0 = -86 + i * 43, z0 = -86 + j * 43, n = 86, st = 43 / n; B.at(x0 + 21.5, 0, z0 + 21.5, 0, () => B.grid('asphalt', n, n, (a, b) => { const x = a * st - 21.5, z = 21.5 - b * st; return [x, groundH(x + x0 + 21.5, z + z0 + 21.5), z]; }, { cell: (a, b) => kerbDist(x0 + (a + .5) * st, z0 + 43 - (b + .5) * st) > -.6 ? {} : null })); }
    const plan = [['yard', 'shops', 'shops', 'flats'], ['shops', 'shops', 'lot', 'shops'], ['flats', 'park', 'safe', 'shops'], ['flats', 'gas', 'shops', 'yard']]; let sign = 0; this.sign = () => (sign++) % 7;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
      const [x0, x1] = X[i], [z0, z1] = Z[j], w = x1 - x0, d = z1 - z0; B.at((x0 + x1) / 2, .15, (z0 + z1) / 2, 0, () => {
        B.solid(0, -.15, 0, w, .15, d, { mat: 'concrete' }); this.kerbs(w, d); if (plan[j][i] !== 'safe') B.grid('dirt', Math.round(w - 7), Math.round(d - 7), (i, j) => { const x = (i / Math.round(w - 7) - .5) * (w - 7), z = -(j / Math.round(d - 7) - .5) * (d - 7); return [x, .012 + (lump(x * .5 + w, 1, z * .5) - .5) * .02, z]; }, { col: 0xc8c4bc }); this['b_' + plan[j][i]](w, d, i, j);
      });
    }
    this.streets(X, Z); this.perimeter(); this.dread(); B.flush(this.root); this.wireLights(); this.bakeOcclusion(); this.buildCones(); this.buildFlames(); Nav.build();
    // open ground points usable for spawning / wandering
    this.open = []; for (let i = 0; i < 2600 && this.open.length < 420; i++) { const x = this.rr(-81, 81), z = this.rr(-81, 81); if (Nav.open(x, z) && Physics.free(x, z, .6, .3, 1.8) && !this.inside(x, z) && !inSafe({ x, z }, 2)) this.open.push(new V3(x, .1, z)); }
    const reach = new FlowField(); reach.compute(0, 10, 9000); this.open = this.open.filter(p => reach.at(p.x, p.z) < 65535);
  }
  /** Paved block edge: individually laid slabs that have heaved, and kerbstones that have cracked or gone. */
  kerbs(w, d) {
    const B = this.B; for (let f = 0; f < 4; f++) { const W = f % 2 ? d : w, Z = (f % 2 ? w : d) / 2, inn = 3.7; B.at(0, 0, 0, f * PI / 2, () => {
      const n = Math.round(W / 1.25); for (let i = 0; i < n; i++) { const x = -W / 2 + (i + .5) * W / n, q = dr(); if (q < .035) { for (let k = 0; k < 4; k++) B.box('concrete', x + dr(-.5, .5), -.16, Z - .1 + dr(-.06, .16), dr(.12, .34), dr(.08, .15), dr(.1, .2), { tilt: [dr(-.4, .4), dr(3), dr(-.4, .4)], col: 0xb8b4aa, bevel: .02 }); continue; } B.box('concrete', x, -.25, Z - .11, W / n - .014, .256 + (q < .16 ? dr(-.045, -.01) : 0), .24, { tilt: [q < .2 ? dr(-.07, .07) : 0, q < .2 ? dr(-.03, .03) : 0, q < .3 ? dr(-.02, .02) : 0], col: new THREE.Color(0xb8b4aa).multiplyScalar(dr(.8, 1.08)).getHex(), bevel: .028 }); }
      B.grid('sidewalk', Math.round(W / .8), 6, (i, j) => { const x = (i / Math.round(W / .8) - .5) * W, z = Z - .23 - (1 - j / 6) * 0 - (j / 6) * inn, X = f % 2 ? z : x; return [x * (1 - (j / 6) * inn * 2 / W * 0), Math.min(.004, (lump(x * .45 + f * 9, 2, z * .5 + Z) - .62) * .05), z]; }, { flip: false });
    }); }
  }
  b_shops(w, d) {
    const row = (dep, z, yaw) => { const bw = (w - 6.4 - 3.4) / 2 + 1.2; for (const s of [-1, 1]) { const x = s * (bw / 2 + 1.7), kind = this.rp(['store', 'store', 'diner', 'ward', 'stock']); let si = this.sign(); if (kind === 'diner') si = 3; if (kind === 'ward') si = 0; if (kind === 'stock') si = 4;
      if (this.r() < .68) this.shop(x, z, yaw, bw, dep, { kind, sign: si, lit: this.r() < .4, floors: this.r() < .5 ? 1 + Math.floor(this.r() * 3) : 0, facade: this.rp(['facadeA', 'facadeB']), mat: this.rp(['brick', 'brick', 'concrete', 'plaster']), col: this.rp([0xffffff, 0xd8cfc0, 0xb8b4ac]), roofCrate: this.r() < .7, lamp: this.r() < .3 ? 0xffc27a : 0 }); else this.tower(x, z, yaw, bw, dep, 2 + Math.floor(this.r() * 3), this.rp(['facadeA', 'facadeB'])); } };
    const dep = 10; row(dep, d / 2 - 2.6 - dep / 2, 0); row(dep, -d / 2 + 2.6 + dep / 2, PI);
    const gap = d - 5.2 - dep * 2; if (gap > 8) { this.car(-w / 4, 0, this.rr(-.2, .2), 'van'); this.addCrate(w / 5, .5, this.rr(0, 3), 'supply'); }
    // climbing route to the roofs: dumpster → container → parapet
    this.dumpster(-4.4, gap / 2 - .9, 0); this.container(-9.2, gap / 2 - 1.35, 0); this.dumpster(5, -gap / 2 + .8, PI); this.bags(2.6, gap / 2 - .7, 6); this.bags(-1, -gap / 2 + .6, 4); this.crateProp(8, gap / 2 - .7, .9); this.barrel(w / 2 - 4.2, 0); this.papers(0, 0, 5, 14); this.rubble(w / 2 - 6, .4, 1.4, 12);
    if (this.r() < .6) this.lowFence(0, d / 2 - 4, 0, 3.2); if (this.r() < .4) this.barrel(.6, -d / 2 + 5, true);
  }
  b_flats(w, d) {
    const dep = 12, f = () => 3 + Math.floor(this.r() * 4); for (const [z, y] of [[d / 2 - 2.8 - dep / 2, 0], [-d / 2 + 2.8 + dep / 2, PI]]) { this.tower(-w / 4 - 1, z, y, w / 2 - 4.6, dep, f(), this.rp(['facadeA', 'facadeB'])); if (z > 0) this.tower(w / 4 + 1, z, y, w / 2 - 4.6, dep, f(), 'facadeB'); else this.shop(w / 4 + 1, z, y, w / 2 - 4.6, 10, { kind: 'ward', sign: 0, lit: true, floors: 3, facade: 'facadeB', mat: 'plaster', lamp: 0x9fd8c0 }); }
    this.tree(-6, 0, .9); this.car(6, 1.5, 1.2); this.addCrate(-10, .6, 1, 'supply'); this.dumpster(11, -.5, 0); this.bags(12.8, 0, 5); this.lowFence(0, 3.2, 0, 3.2); this.papers(0, 0, 6, 12);
  }
  b_yard(w, d) {
    const B = this.B; this.shop(0, -d / 2 + 9.5, 0, w - 10, 12, { kind: 'stock', sign: 4, mat: 'corrugated', inner: 0x8d8a80, floors: 0, roofCrate: true, lamp: 0xffb060 }); for (const [x, z, a] of [[-10, 4, 0], [-10, 7.6, .1], [8, 5, PI / 2], [11.6, 5.4, PI / 2], [-2, 10.5, .4]]) this.container(x, z, a); this.container(-10, 4, .06, undefined, 2.5);
    this.dumpster(-5.4, 4.2, PI / 2); this.car(2.5, 1.4, .3, 'van'); this.barrel(3.4, 12, true); this.barrel(4.8, 12.6); this.barrel(4.2, 13.4); for (let i = 0; i < 5; i++) this.crateProp(this.rr(1, 7), this.rr(10, 14), this.rr(.7, 1)); this.addCrate(-13.5, 10.5, .4, 'ammo'); this.addCrate(13.4, 9.8, -.6, 'supply');
    for (const s of [-1, 1]) this.sheetFence(s * (w / 2 - 2.8), 5, PI / 2, 16); this.sheetFence(-10, d / 2 - 3, 0, 10); this.lowFence(9, d / 2 - 3, 0, 8);
  }
  b_lot(w, d) {   // car park + diner
    const B = this.B; this.shop(2, -d / 2 + 8, 0, 17, 10, { kind: 'diner', sign: 3, lit: true, mat: 'plaster', col: 0xc8b8a0, roofCrate: true, lamp: 0xffb878, door: 0 }); B.box('asphalt', 0, .005, 6.5, w - 6, .015, 13); for (let i = 0; i < 7; i++) B.box('paint', -10.5 + i * 3.5, .02, 9.5, .1, .004, 4.6);
    for (let i = 0; i < 6; i++) if (this.r() < .72) this.car(-8.75 + i * 3.5, 9.4 + this.rr(-.4, .4), PI / 2 + this.rr(-.12, .12), this.r() < .2 ? 'van' : 'sedan'); this.container(-12, -7, PI / 2); this.dumpster(-9.6, -5.6, PI / 2); this.addCrate(-11.6, -11.6, .2, 'supply'); this.barrel(11, 3.2, true); this.bodybag(9, 2.4, .5); this.bodybag(9.6, 1.4, .7);
    this.lowFence(-9, d / 2 - 2.8, 0, 9); this.lowFence(8.5, d / 2 - 2.8, 0, 9); this.bags(12.4, -4, 5);
  }
  b_park(w, d) {   // collapsed triage camp
    for (let i = 0; i < 9; i++) this.tree(this.rr(-11, 11), this.rr(-11.5, 11.5), this.rr(.8, 1.25)); this.tent(-6.5, -6, .1); this.tent(1.5, -7, -.15); this.tent(-5, 6.5, PI - .1, 5, 6); this.tent(8, 4.5, PI / 2); for (let i = 0; i < 9; i++) this.bodybag(4.4 + (i % 3) * 1.0, 9.2 + Math.floor(i / 3) * .1 + (i % 2) * .15, PI / 2 + this.rr(-.1, .1));
    this.addCrate(-7.2, -7.2, 0, 'medical'); this.addCrate(1, -8.2, .2, 'medical'); this.addCrate(-4, 7.8, PI, 'supply'); this.barrel(0, 0, true); this.sandbags(-1.2, 2.4, .3, 3); this.sandbags(3.2, -1.6, 1.4, 3);
    for (const [x, z, y, l] of [[-8, d / 2 - 3, 0, 9], [8, d / 2 - 3, 0, 9], [-8, -d / 2 + 3, 0, 9], [8, -d / 2 + 3, 0, 9], [-w / 2 + 3, -7, PI / 2, 9], [-w / 2 + 3, 7, PI / 2, 9], [w / 2 - 3, -7, PI / 2, 9], [w / 2 - 3, 7, PI / 2, 9]]) this.lowFence(x, z, y, l); this.papers(0, 0, 11, 34); this.bags(9.6, -8, 6);
  }
  b_gas(w, d) {
    const B = this.B; this.shop(0, d / 2 - 9, PI, 14, 9, { kind: 'store', sign: 7, lit: true, mat: 'plaster', col: 0xb8b8b0, roofCrate: true, lamp: 0xc8e0ff, door: 0 }); B.box('asphalt', 0, .005, -7, w - 5, .015, 18);
    for (const x of [-5, 5]) { B.cyl('metal', x, 2.2, -7, .16, .16, 4.4, 0x9a9a92, 10); B.solid(x, 0, -7, .32, 4.4, .32, { mat: 'metal', novault: 1, cam: 1 }); for (const s of [-1.7, 1.7]) { B.box('metal', x, .1, -7 + s, .55, 1.55, .85, { col: 0x9a3328 }); B.box('glass', x + .285, 1.1, -7 + s, .01, .35, .6); B.solid(x, 0, -7 + s, .6, 1.65, .9, { mat: 'metal', novault: 1 }); } B.box('concrete', x, 0, -7, 1.2, .1, 5); }
    B.box('metal', 0, 4.4, -7, 14, .6, 7, { col: 0xb0a898, bottom: true }); B.solid(0, 4.4, -7, 14, .6, 7, { mat: 'metal' }); for (const x of [-3.5, 3.5]) { B.box('glow', x, 4.37, -7, 1.3, .03, .4, { col: x < 0 ? 0xd8f0ff : 0x1a1e20, bottom: true }); } this.sources.push({ p: B.world(-3.5, 4.1, -7), c: new THREE.Color(.72, .88, 1), i: 10, d: 10, f: 'sick', up: .5, night: 1 });
    this.car(0, -9.6, .1); this.car(9.8, -5.4, 1.9); this.addCrate(-9.8, 4.5, .4, 'supply'); this.dumpster(9.4, 5.2, PI / 2); this.container(11.4, 9.6, PI / 2); for (let i = 0; i < 4; i++) this.barrel(-9 + i * .75, 7 + (i % 2) * .6); this.bags(9.4, 1.6, 4); this.rubble(-10, -12, 1.4, 12); this.jersey(-8, -d / 2 + 3, .1); this.jersey(-5.6, -d / 2 + 3, 0);
  }
  b_safe(w, d) {
    buildShelter(this, w, d);
  }
  manholes() { const _t = this.B.tag; this.B.tag = this.B.tag || 'd'; const B = this.B; this.vents = []; for (const [x, z] of [[2.2, 11.5], [-3, -10], [2, -30], [-2, 40], [42, 12], [40, -20], [-42, 14], [-40, -24], [18, 1.5], [-18, -1], [60, 2], [-62, -2], [20, 42], [-20, -42]]) { const y = groundH(x, z); B.lathe('metal', x, y, z, [[0, .012], [.05, .02], [.1, .012], [.2, .02], [.24, .012], [.3, .02], [.33, .02], [.34, 0], [.36, 0], [.37, .018], [.42, .014], [.44, -.01]], 24, 0x77726a); for (let i = 0; i < 6; i++) B.box('rubber', x + Math.cos(i * PI / 3) * .15, y + .017, z + Math.sin(i * PI / 3) * .15, .07, .004, .018, { tilt: [0, -i * PI / 3, 0], flat: 1 }); this.vents.push(new V3(x, y + .05, z));  this.B.tag = _t; }
    for (const [cx, w] of [[-42, 5], [0, 7], [42, 5]]) for (let z = -70; z <= 70; z += 14) if (kerbDist(cx + w - .4, z) < .6) for (const s of [-1, 1]) {
      const x = cx + s * (w - .35), y0 = groundH(x, z);
      // Stepped concrete catch-basin surround frame
      B.box('concrete', x, y0 - .09, z - .49, .62, .11, .10, { col: 0x6f6c66, flat: 1 });
      B.box('concrete', x, y0 - .09, z + .49, .62, .11, .10, { col: 0x6f6c66, flat: 1 });
      B.box('concrete', x - .285, y0 - .09, z, .07, .11, .88, { col: 0x6f6c66, flat: 1 });
      B.box('concrete', x + .285, y0 - .09, z, .07, .11, .88, { col: 0x6f6c66, flat: 1 });
      // Deep dark shaft well underneath the grate bars (replaces flat rubber slab)
      B.box('rubber', x, y0 - .22, z, .50, .02, .88, { col: 0x050506, flat: 1 });
      B.box('concrete', x, y0 - .20, z - .43, .50, .14, .03, { col: 0x20201e, flat: 1 });
      B.box('concrete', x, y0 - .20, z + .43, .50, .14, .03, { col: 0x20201e, flat: 1 });
      B.box('concrete', x - .24, y0 - .20, z, .03, .14, .86, { col: 0x20201e, flat: 1 });
      B.box('concrete', x + .24, y0 - .20, z, .03, .14, .86, { col: 0x20201e, flat: 1 });
      // Cast-iron outer flange rim, cross-rib, and beveled grate bars
      for (const e of [-1, 1]) B.box('metal', x + e * .235, y0 - .05, z, .048, .042, .90, { col: 0x4b4844, bevel: .006 });
      for (const e of [-1, 1]) B.box('metal', x, y0 - .05, z + e * .43, .50, .042, .048, { col: 0x4b4844, bevel: .006 });
      B.box('metal', x, y0 - .054, z, .036, .036, .86, { col: 0x43403c, bevel: .005 });
      for (let i = 0; i < 8; i++) B.box('metal', x, y0 - .05, z - .35 + i * .10, .44, .034, .036, { col: 0x5c5750, bevel: .007 });
    } }
  streets(X, Z) {
    const B = this.B, r = this.r, clear = (x, z, R) => Physics.free(x, z, R, .3, 2) && !(x > -3 && x < 6.8 && Math.abs(z - 21.5) < 5);
    for (const [cx, w] of [[-42, 10], [0, 14], [42, 10]]) for (let z = -82; z < 82; z += 5) if (![-42, 0, 42].some(q => Math.abs(z - q) < 9)) { B.box('paint', cx, .001, z, .14, .003, 2.4, { col: 0xb0a878 }); B.box('paint', z, .001, cx, 2.4, .003, .14, { col: 0xb0a878 }); }
    for (const cx of [-42, 0, 42]) for (const cz of [-42, 0, 42]) for (const s of [-1, 1]) { const wx = cx ? 5 : 7, wz = cz ? 5 : 6; for (let i = 0; i < wx * 2 / 1.15 - 1; i++) B.box('paint', cx - wx + 1.1 + i * 1.15, .001, cz + s * (wz + 1.6), .55, .003, 2.2); for (let i = 0; i < wz * 2 / 1.15 - 1; i++) B.box('paint', cx + s * (wx + 1.6), .001, cz - wz + 1.1 + i * 1.15, 2.2, .003, .55); }
    this.manholes();
    this.spawnPickups();
    this.spawnTraders();
    this.spawnLogs();
    this.spawnStoryProps();
    this.postApoc();
    // hand-placed set pieces
    this.bus(1.6, -21, 1.15); this.bus(-24, 1.4, .22, 0x5f6b70); this.bus(43, 30, 1.72, 0x7a3b30); for (const [x, z, y] of [[-5, -44, 0], [-2.7, -44.2, .06], [-.3, -43.9, -.05], [5, -44, .1], [-44.5, 2, PI / 2], [-44.4, 4.6, PI / 2 + .1], [41, -4, 1.4], [41.2, -1.6, 1.6], [3, 45, 0], [5.4, 45, 0], [-5, 45.2, .1]]) this.jersey(x, z, y);
    this.sandbags(-4.6, 30, .1, 4); this.sandbags(3.8, 12, -.2, 3); this.sandbags(-20, -3.6, .3, 4); this.barrel(-5.5, 28.4, true); this.barrel(5.6, -4.7, true); this.barrel(-5.9, 4.9, true); this.barrel(-39, -5, true); this.barrel(44, 5.4, true); this.barrel(4.6, -40, true); this.barrel(-4.5, 58, true); this.barrel(20, -45, true); this.barrel(-60, 3, true);
    // procedural wrecks
    for (let i = 0; i < 150 && i < 150; i++) { const v = r() < .5, c = this.rp([-42, 0, 42]), off = this.rr(1.4, c ? 3.4 : 5) * this.rp([-1, 1]), t = this.rr(-79, 79), x = v ? c + off : t, z = v ? t : c + off; if (this.nCars > 40 || !clear(x, z, 3.1)) continue; this.nCars = (this.nCars || 0) + 1; this.car(x, z, (v ? PI / 2 : 0) + this.rp([0, PI]) + (r() < .3 ? this.rr(-.9, .9) : this.rr(-.12, .12)), r() < .22 ? 'van' : 'sedan'); }
    // streetlights, alternating sides; a third are dead, a quarter are failing
    let k = 0; const modes = ['steady', 'flicker', 'dead', 'steady', 'flicker', 'steady', 'dead', 'buzz']; for (const [c, w] of [[-42, 5], [0, 7], [42, 5]]) for (let t = -73; t <= 73; t += 18.2) { if ([-42, 0, 42].some(q => Math.abs(t - q) < 6.5)) continue; const s = k % 2 ? 1 : -1; this.streetlight(c + s * (w + .55), t, -s * PI / 2, modes[k % 8], .15); k++; if (c === 0 || k % 3) this.streetlight(t, c + s * ((c ? 5 : 6) + .55), s > 0 ? PI : 0, modes[(k * 3 + 1) % 8], .15); }
    // utility lines along the west side of the main avenue
    let prev = null; for (let z = -78; z <= 78; z += 26) { const p = this.pole(-8.1, z); if (prev) for (const o of [-.9, 0, .9]) { const a = prev.clone(), b = p.clone(); a.x += o * .25; b.x += o * .25; a.z += o; b.z += o; this.cable(a, b, 1.2 + r() * .5); } prev = p; }
    for (let i = 0; i < 26; i++) { const x = this.rp([-42, 0, 42]) + this.rr(-4, 4), z = this.rr(-78, 78); if (r() < .5) this.papers(x, z, 3, 7); else this.papers(z, x, 3, 7); if (r() < .35) this.rubble(x, z, 1.1, 7); }
  }
  /** Distant tower: setbacks, piers, floor bands and a war-damaged top, cheap enough to draw forty-six of them. */
  skyscraper(i, w, h) {
    const B = this.B, mt = i % 2 ? 'facadeA' : 'facadeB', r = XR, R = (a, b) => a + r() * (b - a), tiers = h > 24 ? [[1, .5], [.8, .34], [.55, .16]] : h > 17 ? [[1, .68], [.76, .32]] : [[1, 1]]; let y = 0; tiers.forEach(([k, f], q) => { const W = w * k, H = h * f, n = Math.max(3, Math.round(W / 2.6)); B.box(mt, 0, y, 0, W, H, W, { col: 0xa0a0a0, flat: 1 }); for (let a = 0; a < 4; a++) B.at(0, 0, 0, a * PI / 2, () => { for (let c = 0; c <= n; c++) B.box('concrete', (c / n - .5) * W, y, W / 2 + .12, c % n ? .32 : .6, H + (c % n ? .3 : .8), .3, { col: 0x9a958a, flat: 1 }); for (let c = 1; c * 6.5 < H; c++) B.box('concrete', 0, y + c * 6.5 - .2, W / 2 + .06, W, .34, .2, { col: 0x8d887e, flat: 1, bottom: true }); }); y += H; B.box('concrete', 0, y, 0, W + .7, .45, W + .7, { col: 0x9a958a, flat: 1, bottom: true }); });
    const W = w * tiers[tiers.length - 1][0]; if (i % 5 === 2) for (let c = 0; c < 16; c++) { const a = c / 16 * TAU, q = Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))); B.box('concrete', Math.cos(a) / q * W * .46, y, Math.sin(a) / q * W * .46, .55, R(.6, 4.6), .55, { col: 0x8a857b, flat: 1, tilt: [R(-.06, .06), 0, R(-.06, .06)] }); } else { B.box('concrete', W * .12, y + .4, -W * .1, W * .4, 2.2, W * .34, { flat: 1 }); for (let c = 0; c < 2; c++) { const x = R(-.3, .3) * W, z = R(-.3, .3) * W, l = R(3, 8); B.beam('metal', new V3(x, y, z), new V3(x, y + l, z), .09, .03, 0x55504a, 4); } }
    return W;
  }
  perimeter() {
    const B = this.B; for (const [x, z, y] of [[0, -85, 0], [0, 85, PI], [-85, 0, PI / 2], [85, 0, -PI / 2]]) B.at(x, 0, z, y, () => { for (let i = -8; i < 8; i++) B.box('concrete', i * 10.75 + 5.4, 0, 0, 10.6, 7.4, 1.1, { col: 0xa8a59c }); B.solid(0, 0, 0, 172, 7.6, 1.8, { mat: 'concrete', novault: 1 }); for (let i = -8; i <= 8; i++) B.box('concrete', i * 10.75, 0, .5, .7, 7.8, .9); this.wire(0, 7.4, 0, 172); for (let i = -2; i <= 2; i++) B.box('graf', i * 34 + 6, 1.5, .565, 9, 1.9, .004, { uv: this.gr([4, 0, 2, 4, 1][i + 2]) }); });
    for (let i = 0; i < 46; i++) { const a = i / 46 * TAU, R = 104 + (i % 3) * 13, m = Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))), x = Math.cos(a) * R / m * .97, z = Math.sin(a) * R / m * .97; B.at(x, 0, z, 0, () => { const h = this.rr(13, 40), w = this.rr(10, 17); const tw = this.skyscraper(i, w, h); if (i % 4 === 0) this.crown(tw, tw, h); }); }
  }
  /** Turn lit windows and hazard lamps into real light sources. */
  wireLights() { (this.litWin || []).forEach((p, i) => { if (i % 5 === 2) this.sources.push({ p, c: new THREE.Color(.9, .62, .30), i: 2.2, d: 6, f: 'steady', night: 1 }); }); this.hazLens = []; this.hazSrc = []; for (const p of this.hazards || []) { const q = { p: p.clone(), c: new THREE.Color(1, .34, .04), i: 5, d: 8, f: 'hazard' }; this.sources.push(q); this.hazSrc.push(q); const m = new THREE.Mesh(BoxG(.12, .08, .12), new THREE.MeshBasicMaterial({ color: 0xffffff })); m.position.copy(p); this.root.add(m); this.hazLens.push(m); } }
  /** Bake contact occlusion (R), roof height (G) and interior mask (B) into one map. */
  bakeOcclusion() {
    const S = 1024, k = S / (HALF * 2), mk = (f) => { const [c, g] = Tex.canvas(S); g.fillStyle = f; g.fillRect(0, 0, S, S); return [c, g]; }, [, a] = mk('#fff'), [, b] = mk('#000'), [, h] = mk('#000');
    const rect = (g, c, grow) => { g.save(); g.translate((c.x + HALF) * k, (c.z + HALF) * k); g.rotate(-Math.atan2(c.s, c.c)); g.fillRect(-(c.hx + grow) * k, -(c.hz + grow) * k, (c.hx + grow) * 2 * k, (c.hz + grow) * 2 * k); g.restore(); };
    for (const c of Physics.all) if (c.y0 < .4 && c.y1 > .5 && !c.door) for (const [gr, al] of [[1.5, .07], [1.1, .09], [.75, .12], [.45, .16], [.2, .22], [0, .3]]) { a.fillStyle = `rgba(0,0,0,${al * Math.min(1, c.y1 / 2 + .25)})`; rect(a, c, gr); }
    for (const I of this.interiors) { const c = { x: I.x, z: I.z, hx: I.w / 2, hz: I.d / 2, c: Math.cos(I.yaw), s: Math.sin(I.yaw) }, v = Math.round(I.h / 16 * 255); h.fillStyle = `rgb(${v},${v},${v})`; rect(h, c, 1.2); b.fillStyle = '#fff'; rect(b, c, 0); Object.assign(I, c); }
    const A = a.getImageData(0, 0, S, S).data, Bb = b.getImageData(0, 0, S, S).data, Hh = h.getImageData(0, 0, S, S).data, D = new Uint8Array(S * S * 4); for (let i = 0; i < S * S * 4; i += 4) { D[i] = 50 + A[i] * .8; D[i + 1] = Hh[i]; D[i + 2] = Bb[i]; D[i + 3] = 255; }
    // A: signed water depth, 0.5 = shoreline, ±10 cm. Streets fill from the real pothole / gutter heights; pavements get shallow pools.
    for (let j = 0, i = 3; j < S; j++) for (let q = 0; q < S; q++, i += 4) { const x = (q + .5) / k - HALF, z = (j + .5) / k - HALF, kd = kerbDist(x, z), h = kd > 0 ? groundH(x, z) : 0; const dep = kd > 0 ? -.036 - h : (lump(x * .42, 7, z * .42) - .70) * .07; D[i] = clamp(.5 + dep * 5, 0, 1) * 255; }
    const t = new THREE.DataTexture(D, S, S); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; U.uAO.value = t; this.mask = D;
  }
  inside(x, z) { const S = 1024, i = clamp(Math.floor((z + HALF) / (HALF * 2) * S), 0, S - 1) * S + clamp(Math.floor((x + HALF) / (HALF * 2) * S), 0, S - 1); return this.mask[i * 4 + 2] > 128; }
  /** Show fine trim and room contents only where the camera can resolve them. */
  cull(c) { for (const d of this.doors) { const q = Math.hypot(d.p.x - c.x, d.p.z - c.z), n = q < 13 * this.lodK, h = q < 18; if (d.near !== n || d.shad !== h) { d.near = n; d.shad = h; for (const g of [d.pivot, d.leaf2]) { g.children[1].visible = g.children[2].visible = n; g.children[0].castShadow = h; } } } for (const t of this.B.tiers) { const d = Math.hypot(t.c.x - c.x, t.c.z - c.z) - t.r; t.m.visible = d < (t.tg === 'i' ? 5 : 20) * this.lodK; } }
  indoors(p) { if (!this.inside(p.x, p.z)) return false; const S = 1024, i = Math.floor((p.z + HALF) / (HALF * 2) * S) * S + Math.floor((p.x + HALF) / (HALF * 2) * S); return p.y < this.mask[i * 4 + 1] / 255 * 16 - .2; }
  buildCones() {
    const g = new THREE.CylinderGeometry(.06, 1, 1, 24, 1, true).translate(0, -.5, 0), n = this.cones.length; this.coneI = new THREE.InstancedBufferAttribute(new Float32Array(n), 1); g.setAttribute('aI', this.coneI);
    const c = new Float32Array(n * 3); this.cones.forEach((k, i) => c.set(k.uv ? [.20, .30, .62] : [.62, .60, .36], i * 3)); g.setAttribute('aC', new THREE.InstancedBufferAttribute(c, 3));
    this.coneMat = new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, uniforms: { uTime: U.uTime, uFog: { value: .03 }, uPrev: U.uPrev, uFx: U.uFx, uNoise: U.uNoise },
      vertexShader: `attribute float aI; attribute vec3 aC; varying float vI,vH,vF,vD; varying vec3 vC,vW; void main(){ vI=aI; vC=aC; vH=-position.y; vec4 w=modelMatrix*instanceMatrix*vec4(position,1.); vW=w.xyz; vec3 n=normalize(mat3(instanceMatrix)*vec3(position.x,0.,position.z)); vec3 e=normalize(cameraPosition-w.xyz); vF=abs(dot(n,normalize(vec3(e.x,0.,e.z)))); vec4 mv=viewMatrix*w; vD=-mv.z; gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `${SOFT} uniform sampler2D uNoise; uniform float uTime,uFog; varying float vI,vH,vF,vD; varying vec3 vC,vW; void main(){ float h=clamp(vH,0.,1.); float n=texture2D(uNoise,vec2(vW.x+vW.z,vW.y*.6)*.13+vec2(uTime*.012,-uTime*.008)).r*.65+texture2D(uNoise,vec2(vW.x-vW.z,vW.y)*.37-uTime*.02).b*.35; float a=pow(clamp(vF,0.,1.),3.)*(pow(1.-h,2.4)+.10*(1.-h))*(.25+1.3*n)*smoothstep(3.,13.,vD)*exp(-vD*uFog*.6)*npSoft(vD,1.6); gl_FragColor=vec4(vC*a*vI*.4,0.); }` });
    const m = this.coneMesh = new THREE.InstancedMesh(g, this.coneMat, n); m.frustumCulled = false; m.renderOrder = 5; this.cones.forEach((k, i) => m.setMatrixAt(i, _m1.makeScale(k.r * 1.25, k.h, k.r * 1.25).setPosition(k.p))); this.fx.add(m);
    // lamp lenses
    const l = this.lensMesh = new THREE.InstancedMesh(BoxG(.2, .03, .5), new THREE.MeshBasicMaterial({ color: 0xffffff }), n); l.frustumCulled = false; this.cones.forEach((k, i) => { l.setMatrixAt(i, _m1.makeScale(k.uv ? .001 : 1, 1, 1).setPosition(k.p)); l.setColorAt(i, _c1.setRGB(1, .7, .35)); }); this.scene.add(l);
  }
  buildFlames() {   // per barrel: an ember bed, punched vent holes and five yaw-billboarded flame cards, all one draw call
    const F = this.flamePos, V = [[0, 0, .60, 1.18, 0], [-.085, .05, .42, .80, 1], [.09, -.03, .40, .92, 2], [.02, .09, .36, .62, 3], [-.03, -.08, .46, 1.42, 4]], K = 14, n = F.length * K, g = new THREE.PlaneGeometry(1, 1), kd = new Float32Array(n * 4);
    const im = new THREE.InstancedMesh(g, null, n), hs = (k) => { const q = Math.sin(k * 127.1 + 3.7) * 43758.5453; return q - Math.floor(q); }, _e = new THREE.Euler(0, 0, 0, 'YXZ'), _q = new THREE.Quaternion(), _p = new V3(), _s = new V3();
    F.forEach((p, i) => {
      const y0 = p.y - 1.1, sd = hs(i + p.x) * 37; let j = i * K; const put = (kind, x, y, z, w, h, rx, ry, seed) => { kd.set([kind, seed, w, h], j * 4); im.setMatrixAt(j++, _m1.compose(_p.set(p.x + x, y0 + y, p.z + z), _q.setFromEuler(_e.set(rx, ry, 0)), _s.set(w, h, 1))); };
      put(1, 0, .765, 0, .56, .56, -PI / 2, 0, sd);
      for (let k = 0; k < 8; k++) { const a = sd + k * PI / 4 + (hs(k + sd) - .5) * .3, r = .304; put(2, Math.sin(a) * r, k % 2 ? .40 : .19 + hs(k * 3 + sd) * .03, Math.cos(a) * r, .085, .085, 0, a, sd + k); }
      for (const [x, z, w, h, k] of V) put(0, x, .74, z, w * (.92 + hs(k + sd) * .18), h * (.86 + hs(k * 5 + sd) * .26), 0, 0, sd + k * 5.3);
    });
    g.setAttribute('aK', new THREE.InstancedBufferAttribute(kd, 4));
    im.material = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, fog: true, uniforms: { uTime: U.uTime, uNoise: U.uNoise, fogColor: { value: new THREE.Color() }, fogDensity: { value: .02 } },
      vertexShader: `attribute vec4 aK; varying vec2 vU; varying vec4 vK; varying float vD; void main(){ vK=aK; vU=uv; vec4 w; if(aK.x<.5){ vec3 c=instanceMatrix[3].xyz; vec2 d=normalize(cameraPosition.xz-c.xz+1e-4); w=vec4(c+vec3(d.y,0.,-d.x)*position.x*aK.z*1.7+vec3(0.,uv.y*aK.w,0.),1.); } else w=instanceMatrix*vec4(position,1.); vec4 mv=viewMatrix*w; vD=length(mv.xyz); gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `uniform sampler2D uNoise; uniform float uTime,fogDensity; varying vec2 vU; varying vec4 vK; varying float vD;
      vec3 heat(float t){ return mix(mix(vec3(.30,.018,.002),vec3(1.15,.20,.018),smoothstep(.0,.42,t)),mix(vec3(1.40,.50,.065),vec3(1.50,.92,.27),smoothstep(.7,1.,t)),smoothstep(.36,.78,t)); }
      void main(){ float s=vK.y, fogK=exp(-pow(vD*fogDensity,2.)-vD*fogDensity*.35); vec2 c=vU*2.-1.; vec4 o;
        if(vK.x>1.5){   // punched hole: ragged disc, light from inside pulsing slowly
          float r=length(c)+(texture2D(uNoise,c*.05+s).a-.5)*.35, m=1.-smoothstep(.52,.66,r), rim=(1.-smoothstep(.66,.98,r))*(1.-m), e=.45+.9*texture2D(uNoise,vec2(s*.31+c.x*.03,uTime*.11+c.y*.03)).r;
          o=vec4(heat(.25+.45*e*(1.-r*.6))*e*m*1.1+vec3(.16,.025,.004)*rim*e,m+rim*.45);
        } else if(vK.x>.5){   // ember bed: dark coals split by glowing seams
          float r=length(c), a=texture2D(uNoise,c*.13+s).a, b=texture2D(uNoise,c*.31-s).b, q=texture2D(uNoise,c*.09+vec2(s,uTime*.05)).g; float seam=1.-smoothstep(.0,.20,abs(a-.5)), h=clamp(seam*.75+b*.45-.15,0.,1.)*(.45+.9*q)*(1.-r*.45);
          o=vec4(heat(h)*h*h*1.5+vec3(.02,.007,.004),1.)*(1.-smoothstep(.93,1.,r));
        } else {   // flame: noise climbs the card, a slower field bends it sideways, height eats it away into tongues and loose wisps
          float y=vU.y, t=uTime*(1.+.13*sin(s*3.1)); vec2 m=vec2(c.x*.85*vK.z, y*vK.w);
          vec4 w1=texture2D(uNoise,vec2(m.x*.32+s*.37, m.y*.24-t*.36)); vec2 wp=(w1.gb-.5)*vec2(.34,.20)*smoothstep(.02,.75,y);
          vec2 q=m+wp; float n1=texture2D(uNoise,vec2(q.x*.92+s*.71, q.y*.38-t*.70)).g, n2=texture2D(uNoise,vec2(q.x*.80-s*.53, q.y*.36-t*.86)).a;
          float lick=texture2D(uNoise,vec2(s*.19+t*.17,s*.43)).g, yy=y/(.72+.44*lick);                                   // the whole tongue leaps and drops
          float hw=vK.z*(.20+.25*smoothstep(0.,.22,yy)-.30*smoothstep(.25,1.05,yy)), e=1.-abs(q.x)/max(hw,.02);
          e=min(e,e*mix(6.,1.9,smoothstep(.12,.5,y))); float d=min(e,1.)*.62+(n1-.5)*1.15+(n2-.5)*.62-yy*yy*.55+.14*(1.-yy);
          float a=smoothstep(.02,.30,d)*smoothstep(0.,.05,y)*(1.-smoothstep(.72,1.,y))*(1.-smoothstep(.55,.95,abs(c.x)));
          float gap=smoothstep(.24,.60,n1*.6+n2*.45+.16*(1.-yy)), T=clamp(d*.80+.20+(n2-.5)*.75+(n1-.5)*.35-yy*.50,0.,1.)*(.42+.58*gap);
          o=vec4(heat(T)*a*(.24+.76*gap)*mix(.72,1.,smoothstep(.05,.4,y)), a*(.42+.40*T));
        }
        gl_FragColor=vec4(o.rgb*.62,o.a)*fogK; }` });
    im.frustumCulled = false; im.renderOrder = 6; this.scene.add(im);
  }
  /** Fire brightness: three octaves of value noise, so it never settles into a rhythm, with the odd sharp dip. */
  static fireLight(t) { const h = (k) => { const q = Math.sin(k * 127.1) * 43758.5453; return q - Math.floor(q); }, n = (x) => { const i = Math.floor(x), f = x - i, a = h(i); return a + (h(i + 1) - a) * f * f * (3 - 2 * f); }; return .50 + .26 * n(t * 2.3) + .24 * n(t * 6.1 + 40) + .16 * n(t * 13.7 + 90) - .22 * sstep(.80, .97, n(t * 3.7 + 17)); }
  dropZombiePart(pos, count = 1) {
    this.partDrops = this.partDrops || [];
    for (let i = this.partDrops.length - 1; i >= 0; i--) { if (this.partDrops[i].taken) { this.root.remove(this.partDrops[i].mesh); this.partDrops.splice(i, 1); } }
    while (this.partDrops.length >= 48) { const old = this.partDrops.shift(); this.root.remove(old.mesh); }
    const A = this._pdAssets || (this._pdAssets = {
      bg: BoxG(.20, .09, .15), bm: new THREE.MeshStandardMaterial({ color: 0x5c1814, roughness: .42, metalness: .1 }),
      cg: BoxG(.14, .03, .12), cm: new THREE.MeshStandardMaterial({ color: 0xb8aa98, roughness: .6 }),
      pg: BoxG(.06, .016, .02), pm: new THREE.MeshBasicMaterial({ color: 0xff5544, fog: true }),
    });
    const y = groundH(pos.x, pos.z);
    const g = new THREE.Group(); g.position.set(pos.x, y, pos.z); g.rotation.y = Math.random() * TAU;
    // Physical infected tissue / sample pouch lying beside the corpse (shared geometry/materials: zero leak)
    const bag = new THREE.Mesh(A.bg, A.bm);
    bag.position.y = .045; bag.receiveShadow = true; g.add(bag);
    const cap = new THREE.Mesh(A.cg, A.cm);
    cap.position.set(0, .095, 0); g.add(cap);
    const pip = new THREE.Mesh(A.pg, A.pm);
    pip.position.set(0, .118, 0); g.add(pip);
    this.root.add(g);
    this.partDrops.push({ p: new V3(pos.x, y + .1, pos.z), mesh: g, count, taken: false });
  }
  reset() {
    for (const c of this.crates) { c.opened = false; c.a = 0; c.lid.rotation.x = 0; c.led.visible = true; if (c.items) c.items.visible = false; }
    for (const pk of this.pickups || []) { pk.taken = false; pk.mesh.visible = true; }
    for (const pd of this.partDrops || []) this.root.remove(pd.mesh);
    this.partDrops = [];
    for (const lg of this.logs || []) { lg.read = false; if (lg.led) lg.led.visible = true; }
    for (const hs of this.houses || []) { hs.done = false; if (hs.candle) hs.candle.visible = true; }
    for (const cl of this.clues || []) { cl.seen = false; }
    for (const tr of this.traders || []) { tr.tier = 0; }
    for (const d of this.doors) { d.open = d.home; d.broken = false; d.hp = 100; d.a = d.open ? 1 : 0; d.pivot.visible = true; d.pivot.rotation.set(0, d.Y + d.a * 1.75, 0); d.c.off = d.open; }
  }
  restock(f) {
    for (const c of this.crates) if (c.opened && Math.random() < f) { c.opened = false; c.led.visible = true; if (c.items) c.items.visible = false; }
    for (const pk of this.pickups || []) if (pk.taken && Math.random() < f * .65) { pk.taken = false; pk.mesh.visible = true; }
  }
  spawnTraders() { this.traders = []; }
  spawnLogs() {
    this.logs = [];
    const defs = [
      { id: 'log1', title: 'Log 01: Shelter Bench', x: 19.6, z: 22.8, yaw: .4, y: 0.635 },
      { id: 'log2', title: 'Log 02: Triage Tent', x: -12.0, z: 12.2, yaw: 1.1 },
      { id: 'log3', title: 'Log 03: Evac Bus', x: 3.4, z: -18.5, yaw: -.6 },
      { id: 'log4', title: 'Log 04: Avenue Barricade', x: -3.2, z: 29.0, yaw: .8 },
      { id: 'log5', title: 'Log 05: Perimeter Gate', x: .5, z: -42.5, yaw: 0 },
    ];
    for (const D of defs) {
      const y = D.y ?? groundH(D.x, D.z), g = new THREE.Group(); g.position.set(D.x, y, D.z); g.rotation.y = D.yaw;
      const body = new THREE.Mesh(BoxG(.24, .05, .18), new THREE.MeshStandardMaterial({ color: 0x3b3d3a, roughness: .55, metalness: .35 }));
      body.position.y = .025; body.castShadow = true; body.receiveShadow = true; g.add(body);
      const reel = new THREE.Mesh(CylG(.045, .045, .016, 10), new THREE.MeshStandardMaterial({ color: 0x181818, roughness: .5 }));
      reel.position.set(-.05, .054, 0); g.add(reel);
      const reel2 = reel.clone(); reel2.position.set(.05, .054, 0); g.add(reel2);
      const led = new THREE.Mesh(BoxG(.035, .012, .018), new THREE.MeshBasicMaterial({ color: 0xffaa33, fog: true }));
      led.position.set(.07, .055, .06); g.add(led);
      this.root.add(g);
      this.logs.push({ id: D.id, title: D.title, p: new V3(D.x, y + .12, D.z), g, led, read: false });
    }
  }
  /** Doors, stars and clues are built by js/story.js. */
  spawnStoryProps() { this.houses = []; this.clues = []; }
  postApoc() {
    const B = this.B, r = this.r;
    // 1. Grounded weeds & overgrown clumps strictly ON groundH (no floating sky slabs!)
    const weedSpots = [[-7.5, 15.0], [7.5, 14.0], [-7.5, -14.0], [7.5, -18.0], [-6.8, 30.0], [6.8, 31.0], [-39.0, 12.0], [39.0, -14.0]];
    for (const [x, z] of weedSpots) {
      const y = groundH(x, z);
      for (let i = 0; i < 6; i++) B.box('cloth', x + (r() - .5) * 2.4, y + .16, z + (r() - .5) * 1.8, .12, .32 + r() * .38, .12, { col: this.rp([0x3c4727, 0x4b5330, 0x333c22]), tilt: [this.rr(-.22, .22), r() * PI, this.rr(-.22, .22)], flat: 1 });
    }
    // 2. Failed survivor holdouts outside the shelter (js/shelter.js owns the entire SAFE courtyard)
    const camps = [[4.2, 11.2, -.2], [-18.5, -2.5, .4]];
    for (const [x, z, yaw] of camps) B.at(x, groundH(x, z), z, yaw, () => {
      for (const s of [-1, 1]) B.cyl('wood', s * 1.35, 1.05, .85, .045, .05, 2.1, 0x5c4a38, 6);
      for (const s of [-1, 1]) B.cyl('wood', s * 1.35, .75, -.85, .045, .05, 1.5, 0x5c4a38, 6);
      B.box('cloth', 0, 1.72, 0, 2.9, .05, 2.0, { col: this.rp([0x3b5368, 0x5b6144, 0x6e5e44]), tilt: [-.32, 0, 0], flat: 1 });
      for (let i = 0; i < 4; i++) B.box('wood', -1.8, .18 + i * .26, .6, 1.15, .18, .05, { col: 0x6b563f, tilt: [.22, 0, 0], flat: 1 });
      for (const s of [-1, 1]) B.box('wood', -1.8 + s * .42, .56, .66, .08, 1.1, .06, { col: 0x534231, tilt: [.22, 0, 0], flat: 1 });
    });
    // Broken concrete rubble, crates, jerrycans, & papers along main avenue (SAFE is dressed in js/shelter.js)
    for (const [rx, rz, rad, n] of [
      [-3.8, 15.5, 1.4, 10], [3.6, 22.0, 1.6, 12], [-2.5, 3.8, 1.7, 12], [4.2, -9.5, 1.6, 11],
      [-3.5, -24.0, 1.8, 14], [2.8, 34.0, 1.5, 10],
    ]) this.rubble(rx, rz, rad, n);
    for (const [px, pz] of [[0.5, 13.0], [-1.5, -8.0], [2.2, 26.5]]) this.papers(px, pz, 2.6, 9);
    // Shrouded bodies & fallen victims along damaged streets
    for (const [bx, bz, yaw] of [
      [-4.2, 18.4, .5], [3.8, 7.2, -.9], [-1.2, -16.8, 1.4], [5.1, -24.5, -.2],
    ]) this.bodybag(bx, bz, yaw);
    // 3. Quarantine evacuation chaos: biohazard barrels, tilted road signs, amber roadblock beacons
    const haz = [[5.2, 18.2], [-3.8, -19.5], [1.2, -41.5], [-43.2, 5.2], [39.5, -2.5], [4.6, 44.2]];
    for (const [x, z] of haz) {
      const y = groundH(x, z);
      B.cyl('metal', x, y + .44, z, .29, .29, .88, 0xc29824, 12);
      B.cyl('metal', x, y + .44, z, .298, .298, .10, 0x1d1d1b, 12);
      B.cyl('metal', x, y + .16, z, .298, .298, .05, 0x1d1d1b, 12);
      B.cyl('metal', x, y + .72, z, .298, .298, .05, 0x1d1d1b, 12);
    }
    const signs = [[-5.6, 12.4, .2, .12], [5.8, -6.2, -.4, -.16], [-5.2, -38.5, .1, .22], [41.5, 7.2, 1.4, -.18], [-41.8, -7.8, -1.2, .14]];
    for (const [x, z, yaw, tilt] of signs) B.at(x, groundH(x, z), z, yaw, () => {
      B.cyl('metal', 0, 1.35, 0, .035, .04, 2.7, 0x5c5b55, 6);
      B.box('metal', 0, 2.45, .04, .68, .68, .03, { col: 0xa68928, tilt: [0, 0, tilt + .78], flat: 1 });
      B.box('rubber', 0, 2.45, .06, .46, .10, .02, { col: 0x1c1c1a, tilt: [0, 0, tilt], flat: 1 });
    });
    // Flickering amber roadblock beacons on jersey barriers
    this.beacons = [];
    for (const [x, z] of [[-2.7, -44.2], [5.0, -44.0], [-44.4, 4.6], [3.0, 45.0], [-5.0, 45.2]]) {
      const y = groundH(x, z) + .92;
      const bm = new THREE.Mesh(CylG(.055, .06, .12, 8), new THREE.MeshBasicMaterial({ color: 0xff8c1a, fog: true }));
      bm.position.set(x, y, z); this.root.add(bm);
      this.beacons.push({ m: bm, p: this.rr(0, TAU) });
    }
  }
  update(dt) {
    const now = (this._ut = (this._ut || 0) + dt);
    for (const b of this.beacons || []) b.m.visible = Math.sin(now * 3.6 + b.p) > -.15;
    for (const c of this.crates) if (c.opened ? c.a < 1 : c.a > 0) { c.a = clamp(c.a + (c.opened ? dt * 2.4 : -dt * 2)); c.lid.rotation.x = -1.9 * sstep(0, 1, c.a); }
    for (const d of this.doors) { if (d.broken) { if (d.a < 1) { d.a = Math.min(1, d.a + dt * 2.6); d.pivot.rotation.x = d.dir * 1.52 * d.a * d.a; const k = clamp(d.a * 1.25 - .25); d.leaf2.rotation.set(d.dir * 1.5 * k * k, d.Y - d.dir * .16 * k, 0, 'YXZ'); } continue; } const t = d.open ? 1 : 0; if (Math.abs(d.a - t) > .001) { d.a = damp(d.a, t, 7, dt); d.pivot.rotation.y = d.Y + d.a * 1.75; } if (d.shake > 0) { d.shake -= dt * 4; d.pivot.rotation.y = d.Y + d.a * 1.75 + Math.sin(d.shake * 40) * .03 * Math.max(0, d.shake); } d.leaf2.rotation.set(0, 2 * d.Y - d.pivot.rotation.y, 0); }
  }
  breakDoor(d, dir) { d.broken = true; d.a = 0; d.dir = dir; d.c.off = true; d.pivot.rotation.set(0, d.Y, 0, 'YXZ'); d.leaf2.rotation.set(0, d.Y, 0, 'YXZ'); }
}


export { SAFE, World, inSafe };
