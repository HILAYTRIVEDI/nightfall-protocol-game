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
  /** Tyre with a bulged, dusty sidewall and notched shoulders over a sculpted rim. o.style: 0 pressed steel, 1 five-spoke alloy, 2 slotted plastic cover. */
  wheel(x, s, z, R, o = {}) {
    const B = this.B, fl = o.gone ? .66 : o.flat ? .85 : 1, q = R / .33, wd = q * (o.w || 1), V = (P) => P.map(([r, y]) => new THREE.Vector2(r * R, y * wd)), st = o.style ?? (o.cap ? 2 : 0), w0 = B.world(x, 0, z), ph = Math.abs(w0.x * 7.31 + w0.z * 3.17) % TAU;
    const tint = (g, fn) => { const p = g.attributes.position, c = new Float32Array(p.count * 3), C = new THREE.Color(); for (let i = 0; i < p.count; i++) { fn(i, C, p); c.set([C.r, C.g, C.b], i * 3); } g.setAttribute('color', new THREE.BufferAttribute(c, 3)); };
    B.at(x, R * fl, z, s > 0 ? 0 : PI, () => {
      if (!o.gone) { const T = [[.64, -.085], [.9, -.12], [.985, -.1], [1, -.06], [1, .06], [.985, .1], [.945, .12], [.85, .132], [.735, .124], [.655, .088]], n = T.length, g = new THREE.LatheGeometry(V(T), 26), p = g.attributes.position;
        tint(g, (i, C) => { const j = i % n, k = Math.floor(i / n), cut = (j === 2 || j === 5 || j === 6) && k % 2 && k < 26; if (cut) { p.setX(i, p.getX(i) * .972); p.setZ(i, p.getZ(i) * .972); } const v = j < 3 ? 1.4 : j < 5 ? 2.3 : cut ? .5 : [0, 0, 0, 0, 0, 3.2, 3.6, 5.2, 3.4, 1.2][j], m = .8 + .4 * lump(k * .5 + ph, j * .7, 3); C.setRGB(v * m * 1.08, v * m, v * m * .84); });
        if (o.flat) for (let i = 0; i < p.count; i++) { const zz = p.getZ(i); if (zz > R * .5) { const k = (zz - R * .5) / (R * .5); p.setZ(i, R * (.5 + .35 * k)); p.setY(i, p.getY(i) * (1 + .38 * k)); } }
        g.computeVertexNormals(); B.geo('rubber', g, 0, 0, 0, PI / 2); }
      // rim: ring 3 and 4 carry the openings, sunk and blacked out between the spokes
      const P = [[.66, -.09], [.66, .092], [.625, .106], [.59, .078], [.53, .058], [.40, .052], [.27, .05], [.17, .064], [.13, .074], [0, .077]], n = P.length, g = new THREE.LatheGeometry(V(P), 30), p = g.attributes.position, steel = st === 0;
      tint(g, (i, C) => { const j = i % n, k = Math.floor(i / n) % 30, open = st === 1 ? k % 6 > 1 && (j === 4 || j === 5 || (j === 6 && k % 6 > 2 && k % 6 < 5)) : st === 2 ? k % 3 === 0 && (j === 4 || j === 5) : k % 3 === 0 && j === 4, a = .72 + .5 * lump(k * .4 + ph, j, 5); if (open) p.setY(i, p.getY(i) - (st === 1 ? .085 : .05) * wd); else if (steel && j === 6) p.setY(i, p.getY(i) - .03 * wd); if (open) C.setRGB(.04, .036, .03); else { const d = j === 3 ? .45 : j === 8 && st ? .6 : 1; C.setRGB(a * d * 1.05, a * d * .97, a * d * .86); } });
      g.computeVertexNormals(); g.rotateY(ph); B.geo('metal', g, 0, 0, 0, PI / 2, 0, 0, 1, 1, 1, o.rim ?? 0x8a8984);
      if (st < 2) for (let k = 0; k < 5; k++) { const a = k / 5 * TAU + ph; B.geo('chrome', CylG(R * .026, R * .03, .022, 5), Math.cos(a) * R * .215, Math.sin(a) * R * .215, (steel ? .05 : .066) * wd, PI / 2, 0, 0, 1, 1, 1, o.gone ? 0x4a342a : 0x8c8880); }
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
    const INS = [.078, .034, .010, 0, .008, -.007, .012, .036, .068], rows = (q) => { if (q.Y) return q.Y; const y0 = q.y0 ?? arch(q.x), r3 = S.r3(q.x), r4 = S.r4(q.x), k = (y) => y0 > sill ? y0 + (r4 - y0) * (y - sill) / (r4 - sill) : y, y1 = H(q.x - q.nx * .068, q.z - q.nz * .068), r5 = r4 + .018; return q.Y = [y0, k(.31), k(.44), k(r3), r4, r5, lerp(r5, y1, .5), lerp(r5, y1, .82), y1]; };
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
      for (const w of wheels) { const ap = (i, r) => { const a = lerp(-.28, PI + .28, i / 12); return [w - Math.cos(a) * r, R + Math.sin(a) * r]; }; this.skin(K, 'carpaint', 12, 3, (i, j) => { const [x, y] = ap(i, Ra + [.058, .024, -.002, -.006][j]), p = pt(atX(x), Math.max(y, sill), [.001, .020, .016, -.06][j]); p[2] *= s; return p; }, { col: paint, ctr: new V3(w, R - .2, 0) }); this.skin(K, 'rubber', 10, 2, (i, j) => { const [x, y] = ap(i * 1.2, Ra + .012); return j < 2 ? [x, y, s * (b - .03 - j * .33)] : [lerp(x, w, .98), lerp(y, R, .98), s * (b - .36)]; }, { inv: 1, ctr: new V3(w, R, s * .3), col: BK }); }
      // inner door cards, so the far side is not see-through
      this.skin(K, 'cloth', 3, 2, (i, j) => [lerp(S.capR - .1, S.capF + .1, i / 3), lerp(.28, .9, j / 2), s * (b - .1)], { inv: 1, col: K.trim, cell: (i) => op && i > 0 ? null : 0 });
    }
    // strips and lamps that ride on the body surface
    const run = (mt, qs, rw, o = {}) => { for (const s of o.only ? [o.only] : [-1, 1]) this.skin(K, mt, qs.length - 1, rw.length - 1, (i, j) => { const q = qs[i], [y, f] = rw[j], k = o.taper && (i === 0 || (o.taper > 1 && i === qs.length - 1)) ? .15 : 1, p = pt(q, typeof y === 'function' ? y(q) : y, f * k); p[2] *= s; return p; }, { sym: 1, ...o, post: o.door && door && s > 0 ? swing : o.post || null }); };
    const line = (pts, s, w = .013) => this.skin(K, 'rubber', 1, pts.length - 1, (i, j) => { const a = pts[Math.max(0, j - 1)], c = pts[Math.min(pts.length - 1, j + 1)], l = Math.hypot(c[0] - a[0], c[1] - a[1]), k = (i - .5) * w / l, p = pt(atX(pts[j][0] + (c[1] - a[1]) * k), pts[j][1] - (c[0] - a[0]) * k, .006); p[2] *= s; return p; }, { col: BK }), q0 = (x) => rows(atX(x)), vert = (x) => q0(x).map((y, j) => [x, j ? y : y + .005]);
    const flat = (x0, x1, n) => Array.from({ length: n + 1 }, (_, i) => atX(lerp(x0, x1, i / n))), T0 = this.B.tag; this.B.tag = 'd';
    for (const s of [-1, 1]) { const op = door && s > 0; if (!op) line(vert(S.dr[0]), s); if (!op) line(vert(S.dr[1]), s); line(S.rear(q0), s); line([[S.dr[0], .262], [0, .262], [S.dr[2], .262]], s); }
    line([[-1.74, .79], [-1.6, .79], [-1.6, .89], [-1.74, .89], [-1.74, .79]], -1, .007);
    if (!burnt) { for (const [x0, x1, d] of S.mould) run('rubber', flat(x0, x1, d ? 5 : 3), [[.462, 0], [.468, .015], [.518, .015], [.524, 0]], { col: PL, taper: 2, door: d }); }
    for (const [x, d] of S.handles) { run('rubber', flat(x - .1, x + .1, 2), [[S.hy - .024, .003], [S.hy + .028, .003]], { col: BK, door: d }); run(burnt ? 'metal' : S.hc, flat(x - .085, x + .085, 4), [[S.hy, .004], [S.hy + .003, .024], [S.hy + .02, .027], [S.hy + .024, .004]], { col: burnt ? 0x5a4538 : S.hc === 'rubber' ? PL : 0xffffff, taper: 2, door: d }); }
    this.B.tag = T0;
    // bumpers: moulded plastic with a rub strip, wrapped back to the arches
    const drop = (p) => { const k = clamp((p.z * S.hangS / b + .75) / 1.75); p.y -= .19 * k * k; p.x += Math.sign(p.x) * .05 * k; };
    const wrap = (s) => { const e = ends[s], Z = e.zs, x0 = s > 0 ? wheels[1] + Ra + .03 : wheels[0] - Ra - .03, o = [atX(x0), atX(x0 + s * .06), atX(s * (e.x - e.a + e.a * .55))]; for (const z of Z.slice().reverse()) if (z < b * .985) o.push(atZ(z, s)); return o; };
    if (!burnt) for (const s of [-1, 1]) { const y = s > 0 ? 0 : .025, bk = { id: 'r', col: BK }; if (S.lost === s) { this.B.box('metal', s * (ends[s].x - .02), .34, 0, .06, .1, b * 1.5, { col: 0x6a5c50, bottom: true }); continue; } run('rubber', wrap(s), [[.235, .0], [.24 + y, .03], [.3 + y, .058], [.385 + y, .064], [.392 + y, .074], [.432 + y, .074], [.44 + y, .064], [.485 + y, .056], [.515 + y, .036], [.52 + y, -.01]], { col: K.bump, taper: 1, post: S.hang === s ? drop : null, cell: (i, j) => j > 2 && j < 6 ? bk : 0 }); }
    if (!burnt && S.lost !== 1 && S.hang !== 1) { run('rubber', [0, .22, .44].map(z => atZ(z, 1)), [[.262, .069], [.35, .070]], { col: BK }); for (const y of [.284, .306, .328]) run('rubber', [0, .43].map(z => atZ(z, 1)), [[y - .004, .073], [y + .004, .075]], { col: PL }); run('rubber', [.5, .68].map(z => atZ(z, 1)), [[.264, .069], [.348, .070]], { col: BK }); if (S.fog) run('chrome', [.53, .59, .65].map(z => atZ(z, 1)), [[.282, .072], [.306, .080], [.332, .072]], { col: 0xb8b8b0 }); }
    { const A = (k) => (q) => lerp(rows(q)[7], rows(q)[8], k), T1 = this.B.tag; this.B.tag = 'd'; if (!hood) run('rubber', flat(S.hoodX, 2.04, 5), [[A(.3), .004], [A(.72), .004]], { col: BK }); if (!S.gates) run('rubber', flat(-2.02, -1.72, 3), [[A(.3), .004], [A(.72), .004]], { col: BK }); if (S.belt && !door && !burnt) run('chrome', flat(S.capR + .12, S.capF - .02, 6), [[A(.12), .004], [A(.5), .012], [A(.9), .006]], { col: 0xa8a8a0, taper: 2 }); this.B.tag = T1; }
    // nose: grille, recessed lamps with reflectors behind a cover, corner indicators
    const F = S.F, L0 = S.r3(2.1), L1 = S.r4(2.1), box = (mt, z0, z1, y0, y1, d0, d1, nu, nv, o) => { const u = (i, n) => i === 0 ? 0 : i === n ? 1 : .03 + .94 * (i - 1) / (n - 2); for (const s of [-1, 1]) if (!o.only || o.only === s) this.skin(K, mt, nu, nv, (i, j) => { const a = u(i, nu), c = u(j, nv), rim = i === 0 || j === 0 || i === nu || j === nv, p = pt(atZ(lerp(z0, z1, a), 1), lerp(y0, y1, c), rim ? 0 : -d0 - d1 * (1 - (a * 2 - 1) ** 2) * (1 - (c * 2 - 1) ** 2)); p[2] *= s; return p; }, { ctr: new V3(0, .6, 0), ...o }); };
    box('rubber', 0, F.gr, L0, L1, .05, 0, 3, 3, { col: BK, sym: 1 }); this.B.tag = 'd'; for (let k = 0; k < F.bars; k++) { const y = lerp(L0, L1, (k + .5) / F.bars); if (!burnt || k % 2) run(burnt ? 'metal' : 'rubber', [.0, .18, F.gr].map(z => atZ(z, 1)), [[y - .008, -.045], [y - .007, -.006], [y + .007, -.012], [y + .009, -.045]], { col: burnt ? 0x3a2c24 : PL }); } if (!burnt) for (const [y0, y1] of [[L0 - .002, L0 + .008], [L1 - .008, L1 + .002]]) run('chrome', [.0, .18, F.gr].map(z => atZ(z, 1)), [[y0, .003], [y1, .003]]); this.B.tag = T0;
    box(burnt ? 'rubber' : 'chrome', F.l0, F.l1, L0, L1, .035, .05, 6, 5, { col: burnt ? BK : 0xd8d8d4 }); if (!burnt) for (const s of [-1, 1]) if (S.blind !== s) { const p = atZ((F.l0 + F.l1) / 2, 1); const c = new V3(p.x - .05, (L0 + L1) / 2, s * p.z); K.dent(c); this.B.geo('lens', SphG(.015, 8, 6), c.x, c.y, c.z); run('lens', [0, .2, .4, .6, .8, 1].map(t => atZ(lerp(F.l0, F.l1, t), 1)), [[L0 + .003, .002], [lerp(L0, L1, .5), .008], [L1 - .003, .002]], { only: s, col: 0x707878 }); }
    const corner = (s, z) => st.filter(q => q.x * s > 1.94 && q.z > z).sort((p, q) => s * (q.x - p.x)); if (!burnt) run('lensAmber', [atZ(F.l1 + .012, 1), ...corner(1, F.l1 + .02)], [[L0 + .008, .004], [lerp(L0, L1, .24), .010], [lerp(L0, L1, .42), .004]]); if (!burnt) run('lens', [atZ(F.l1 + .012, 1), ...corner(1, F.l1 + .02)], [[lerp(L0, L1, .47), .004], [lerp(L0, L1, .72), .012], [L1 - .008, .004]], { col: 0x8a8c88 }); if (!burnt) for (const e of [1, -1]) run('lens', [atZ(e > 0 ? F.l1 + .012 : S.T.l0 + .012, e), ...(e < 0 && !S.gates ? [atZ(.6, -1), atZ(.72, -1)] : []), ...corner(e, e > 0 ? F.l1 + .02 : S.gates ? .82 : .73)], [[(q) => rows(q)[3] + .008, .014], [(q) => (rows(q)[3] + rows(q)[4]) / 2, .018], [(q) => rows(q)[4] - .008, .014]], { col: 0x2c2a26 });
    // tail: ribbed clusters (reverse, amber, red wrapping the corner), garnish and boot shut line
    const Q = S.T, M0 = S.r3(-2.1), M1 = S.r4(-2.1), flute = (y0, y1) => { const a = []; for (let k = 0; k <= 8; k++) a.push([lerp(y0, y1, k / 8), k % 2 ? .012 : .006]); return a; }, zq = (a, c, n) => Array.from({ length: n + 1 }, (_, i) => atZ(lerp(a, c, i / n), -1)), zl = Q.zs[Q.zs.length - 1], mid = lerp(M0, M1, .42);
    if (!burnt) for (const s of [-1, 1]) if (S.tail !== s) { run('lensRed', [...zq(lerp(Q.l0, zl, .36), zl - .01, 3), ...corner(-1, zl - .005)], flute(mid + .004, M1 - .008), { only: s }); run('lensAmber', [...zq(lerp(Q.l0, zl, .36), zl - .01, 3), ...corner(-1, zl - .005)], flute(M0 + .008, mid - .004), { only: s }); run('lens', zq(Q.l0 + .012, lerp(Q.l0, zl, .33), 2), flute(M0 + .008, mid - .004), { only: s, col: 0xffffff }); run('lensRed', zq(Q.l0 + .012, lerp(Q.l0, zl, .33), 2), flute(mid + .004, M1 - .008), { only: s }); }
    this.B.tag = 'd'; if (!S.gates) run('rubber', [0, .22, Q.l0 - .012].map(z => atZ(z, -1)), [[M0 + .004, .003], [M1 - .004, .003]], { col: burnt ? BK : PL }); if (!S.gates) run('rubber', [atZ(Q.l0 - .016, -1), atZ(Q.l0 - .006, -1)], [[M0 - .02, .005], [M1, .005], [(q) => rows(q)[5], .005], [(q) => rows(q)[7], .005], [(q) => rows(q)[8], .006]], { col: BK });
    const plate = (s) => { const e = ends[s], c = new V3(s * (e.x + (s > 0 ? .078 : .012)), s > 0 ? .455 : lerp(M0, M1, .5), 0); K.dent(c); const x = c.x + s * .006, y = c.y - .055; this.B.box('metal', x, y, 0, .008, .11, .46, { col: K.plate, flat: 1, bottom: true }); for (let k = 0; k < 7; k++) if (k !== 3) this.B.box('rubber', x + s * .005, y + .026, (k - 3) * .058, .003, .06, .03 + .008 * (k % 3 - 1), { flat: 1 }); }; if (!burnt && S.lost !== 1 && S.hang !== 1 && S.plate) plate(1); if (!burnt && !S.gates) plate(-1); this.B.cyl('metal', -ends[-1].x + .06, .235, .45, .028, .028, .28, 0x55504a, 8, 0, PI / 2); this.B.tag = T0;
    // ---- glasshouse ----
    if (S.glazed) S.G.st.splice(12, 4, ...[[.08, 'k'], [.065, 'm'], [-.15, 'k'], [-.165, 'P'], [-.28, 'k'], [-.295, 'm'], [-.55, 'm'], [-.8, 'k'], [-.82, 'P'], [-.94, 'P']].map(([v, k]) => ['x', v, k]));
    const g = S.G, n = g.n, sup = (t) => Math.pow(1 - Math.pow(Math.min(1, Math.abs(t)), n), 1 / n), gs = []; for (const [k, v, kind] of g.st) gs.push(k === 'z' ? { X: sup(v), Z: v, kind } : k === 'x' ? { X: v, Z: sup(v), kind } : { X: -sup(v), Z: v, kind });
    const hs = [0, .06, .3, .6, .9, .945, 1], rho = [.982, .9, .72, .42, 0], gp = (q, h, off = 0) => { const bow = h * (1 - h) * 4, f = lerp(g.f[0], g.f[1], h) + bow * g.bow, r = lerp(g.r[0], g.r[1], h) - bow * g.bow * .7, w = lerp(g.w[0], g.w[1], h) + bow * .022, cx = (f + r) / 2, a = (f - r) / 2 + off; return [cx + a * q.X, lerp(g.y0, g.y1 - .016 * q.X * q.X, h), (w + off) * q.Z]; };
    const roofY = (r) => (burnt ? -.07 * (1 - r * r) : 0) + .013 + (g.crown) * (1 - Math.pow(r / .982, 2.3)), gfn = (s, off = 0) => (i, j) => { const q = gs[i]; if (j < 7) { const p = gp(q, hs[j], off); p[2] *= s; return p; } const e = gp(q, 1, off), c = (g.f[1] + g.r[1]) / 2, r = rho[j - 7]; return [c + (e[0] - c) * r, e[1] + roofY(r) + off, e[2] * r * s]; };
    const seal = { mt: 'rubber', col: BK, id: 's' }, glass = 'WGgRm', gc = (s, inn) => (i, j) => { const k = gs[i].kind, isG = glass.includes(k); if (inn) return isG && j < 6 ? null : 0; if (j === 7 && Math.abs(gs[i].Z) > .9 && Math.abs(gs[i + 1].Z) > .9) return seal; if (j > 4 || k === 'P') return 0; if (k === 'B') return { mt: 'rubber', col: PL, id: 'b' }; if (k === 'k' || j === 0 || j === 4) return seal; if (!isG) return 0; return null; };
    const iF = gs.findIndex(q => q.kind === 'G') - 1, iG = gs.findIndex(q => q.kind === 'B');
    const garc = [0]; for (let i = 1; i < gs.length; i++) { const p = gp(gs[i], .5), o = gp(gs[i - 1], .5); garc.push(garc[i - 1] + Math.hypot(p[0] - o[0], p[2] - o[2])); }
    for (const s of [-1, 1]) { const op = door && s > 0, tg = (i, j) => !!S.gates && gs[i].X < -.9 && gs[i].Z < .86 && j < 5, dr_ = (i, j) => (op && i >= iF && i < iG && j < 5) || tg(i, j), c = gc(s), o = { arc: garc, sym: 1, col: paint, top: (i, j) => j > 5, ctr: new V3(-.3, 1, 0) }; this.skin(K, 'carpaint', gs.length - 1, 11, gfn(s), { ...o, cell: (i, j) => dr_(i, j) ? null : c(i, j) }); if (op) this.skin(K, 'carpaint', gs.length - 1, 11, gfn(s), { ...o, post: swing, cell: (i, j) => dr_(i, j) && !tg(i, j) ? c(i, j) : null }); if (S.gates) { this.skin(K, 'carpaint', gs.length - 1, 11, gfn(s), { ...o, post: swg(s), cell: (i, j) => tg(i, j) ? c(i, j) : null }); this.gateInside(K, s, swg(s), burnt); } const ci = gc(s, 1); this.skin(K, 'cloth', gs.length - 1, 11, gfn(s, -.036), { ...o, inv: 1, col: K.lining, cell: (i, j) => tg(i, j) ? null : ci(i, j) }); this.glaze(S, K, s, gs, gfn, gp, hs, garc, (i, j) => tg(i, j) ? swg(s) : dr_(i, j) ? swing : null); }
    if (S.gates) this.vanTrim(K, g, sup, gp, run, flat, BK, S);
    // wipers, mirrors
    this.B.tag = 'd'; if (!burnt) { const w = (z0, z1, h) => { const p = gp({ X: sup(z0), Z: z0 }, .07, -.006), q = gp({ X: sup(Math.abs(z1)), Z: z1 }, h, -.006); this.B.beam('rubber', new V3(...p), new V3(...q), .008, .006, 0xffffff, 4); const m = gp({ X: sup(z1), Z: z1 }, h - .015, -.004), k = gp({ X: sup(z1 + .55), Z: z1 + .55 }, h - .06, -.004); this.B.beam('rubber', new V3(...m), new V3(...k), .007, .007, 0xffffff, 4); }; w(.02, -.45, .22); w(-.6, -.72 + .9, .2); }
    if (!burnt) for (const s of [-1, 1]) if (S.mir !== s) { const [mx, my] = S.mirror, mm = { ctr: new V3(mx, my, s * (b + .07)), sym: 0 }, sec = [[-.045, -.055], [-.045, .055], [.012, .06], [.058, .034], [.06, -.03], [.012, -.06], [-.045, -.055]]; if (door && s > 0) mm.post = swing; this.skin(K, 'rubber', 6, 5, (i, j) => { const k = [0, .9, 1, .96, .86, 0][j], z = [-.06, -.06, 0, .06, .1, .1][j]; return [mx + sec[i][0] * k + z * -.12, my + sec[i][1] * k, s * (b + .075 + z)]; }, { col: PL, ...mm }); this.skin(K, 'cloth', 1, 1, (i, j) => [mx - .02 + i * .07, my - .06 + j * .04, s * (b - .1 + j * .14)], { col: 0x1c1c1c, ...mm }); this.skin(K, 'chrome', 2, 1, (i, j) => [mx - .047 - i * .011, my - .042 + j * .084, s * (b + .02 + i * .072)], { ...mm, ctr: new V3(mx + 1, my, s * (b + .07)) }); }
    this.B.tag = T0; this.B.box('rubber', 0, sill - .02, 0, (ends[1].x - .25) * 2, .05, b * 1.55, { bottom: true, flat: 1 });
  }
  /** Car windows: glass set back from the skin, a dark reveal round every opening, and teeth of glass left where a pane is gone. */
  glaze(S, K, s, gs, gfn, gp, hs, arc, post) {
    const D = -.022, n = gs.length - 1, kind = (i) => gs[i].kind, isG = (i, j) => i >= 0 && i < n && j > 0 && j < 4 && 'WGgRm'.includes(kind(i)), gone = (i) => S.noGlass || S.miss.includes(kind(i) + (kind(i) === 'W' || kind(i) === 'R' ? '' : s)), f0 = gfn(s, .001), f1 = gfn(s, -.036), ctr = new V3(-.3, 1, 0), P = new Set(); let any = 0;
    for (let i = 0; i < n; i++) for (let j = 1; j < 4; j++) if (isG(i, j)) { any = 1; P.add(post(i, j)); } if (!any) return;
    for (const h of P) this.skin(K, 'carglass', n, 11, gfn(s, D), { arc, sym: 1, ctr, post: h, cell: (i, j) => isG(i, j) && post(i, j) === h && !gone(i) ? 0 : null });
    const mid = (a, b) => new V3(...a).add(new V3(...b)).multiplyScalar(.5), edge = (a, b, i, j) => { const m = mid(f0(...a), f0(...b)), c = mid(f0(i, j), f0(i + 1, j + 1)); this.skin(K, S.burnt ? 'metal' : 'rubber', 1, 1, (u, v) => (v ? f1 : f0)(...(u ? b : a)), { ctr: m.multiplyScalar(2).sub(c), post: post(i, j), col: S.burnt ? 0x241a15 : K.seal }); };
    for (let i = 0; i < n; i++) for (let j = 1; j < 4; j++) { if (!isG(i, j)) continue; if (i > 0 && !isG(i - 1, j)) edge([i, j], [i, j + 1], i, j); if (i < n - 1 && !isG(i + 1, j)) edge([i + 1, j], [i + 1, j + 1], i, j); if (j === 1) edge([i, 1], [i + 1, 1], i, j); if (j === 3) edge([i, 4], [i + 1, 4], i, j);
      if (S.noGlass || !gone(i) || j === 2) continue; const a = gs[i], b = gs[i + 1], N = 6, J = Array.from({ length: N + 1 }, (_, k) => k % 2 ? S.rv() * S.rv() * .42 + .03 : S.rv() * .04), y = j === 1 ? hs[1] : hs[4]; this.skin(K, 'carglass', N, 1, (u, v) => { const t = u / N, q = gp({ X: lerp(a.X, b.X, t), Z: lerp(a.Z, b.Z, t) }, y + (j === 1 ? 1 : -.6) * v * J[u], D); q[2] *= s; return q; }, { ctr, post: post(i, j) }); }
  }
  /** Dead leaves blown into the scuttle, over the bonnet and roof. */
  litter(rv, K, van, hood) {
    const B = this.B, T0 = B.tag, p = new V3(), q = (a, b) => a + rv() * (b - a); B.tag = 'd';
    for (let i = 0; i < 16; i++) { const roof = i > 10; if (!roof && hood) continue; const x = roof ? q(-1, .05) : van ? 1.82 + rv() * rv() * .3 : 1.08 + rv() * rv() * .75, z = q(-.52, .52), t = clamp((x - 1) / 1.17), y = roof ? van ? 1.945 : 1.425 : van ? .965 - (x - 1.75) * .24 : .925 - .13 * t * t - z * z * .05; p.set(x, y, z); K.dent(p); const a = q(0, TAU), w = q(.022, .045), l = w * q(1.3, 2.2), c = Math.cos(a), n = Math.sin(a), Y = p.y + .012; B.quad('cloth', [p.x - c * l, Y, p.z - n * l], [p.x - n * w, Y + q(0, .02), p.z + c * w], [p.x + c * l, Y + q(0, .015), p.z + n * l], [p.x + n * w, Y, p.z - c * w], [0x5a3d1e, 0x4a3620, 0x6b5228, 0x3a3222][i % 4]); }
    B.tag = T0;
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
      if (p.y > .8) { const f = sstep(.45, .8, a) * .35 * rust, l = (C.r + C.g + C.b) / 3 * 1.2 + .03; mix(C, [l, l, l * .97], f); } let q = 1; for (const w of wx) q = Math.min(q, Math.abs(Math.hypot(p.x - w, p.y - R) - R * 1.16) * 7); q = Math.min(q, Math.max(0, p.y - .21) * 6); mix(C, Rc, sstep(.42, .75, c + rust * .3 - q * .55) * .85); { const e = lump(p.x * 1.5 - sd, p.y * 2.2, p.z * 1.5 + 9) + rust * .22 + (c - .5) * .3; mix(C, [.2, .075, .03], sstep(.74, .9, e) * .8); mix(C, [.075, .034, .02], sstep(.9, 1.02, e) * .8); } mix(C, Dc, clamp((1 - sstep(.24, .74, p.y + (a - .5) * .22)) * (.3 + .7 * dirt) * (.55 + .6 * a)) * .85); if (n && n.y > .5) mix(C, [.15, .132, .102], sstep(.5, .95, n.y) * (.25 + .5 * dirt) * sstep(.2, .75, c * .6 + a * .4)); if (p.y < .3) mix(C, [.03, .028, .025], (1 - sstep(.2, .3, p.y)) * .7); };
    // the whole shell bows: nose and tail narrow in plan, wings swell over the wheels, roof arches (and a van's rolls over at the gutters)
    const shape = (p) => { const ax = Math.abs(p.x) / L; let k = 1 - (van ? .045 : .12) * Math.pow(ax, 2.6); if (van) k -= .055 * Math.pow(clamp((p.y - 1.35) / .52), 2); let sw = 0; for (const w of wx) sw = Math.max(sw, Math.exp(-(((Math.hypot(p.x - w, p.y - R) - R * 1.14) / .13) ** 2))); p.z = p.z * k + Math.sign(p.z) * .024 * sw * sstep(b * .8, b * .97, Math.abs(p.z)); if (Math.abs(p.z) > b * .7) p.z -= Math.sign(p.z) * (van ? .018 : .034) * Math.exp(-(((p.x - .02) / .8) ** 4)) * sstep(.16, .4, p.y) * (1 - sstep(.5, .72, p.y)); const nose = sstep(1.35, 2.2, p.x), tail = sstep(1.5, 2.2, -p.x); if (p.y < 1.05) { const y = p.y; p.y -= nose * (van ? .03 : .055) * sstep(.5, .75, y); p.x -= nose * Math.max(0, y - .46) * (van ? .28 : .42) - tail * Math.max(0, y - .5) * (van ? 0 : .2); } if (!van && p.y > 1.1) p.y += .03 * sstep(1.12, 1.35, p.y) * (1 - Math.min(1.4, ((p.x + .36) / .72) ** 2)); };
    const g = dr(5, 13), g2 = burnt ? 2 : g, K = { ctr: new V3(0, .55, 0), seal: new THREE.Color(1.5, 1.5, 1.5), dent: (p) => { shape(p); for (const d of dents) { const q = ((p.x - d[0]) ** 2 + (p.y - d[1]) ** 2 + (p.z - d[2]) ** 2) / (d[3] * d[3]); if (q < 6) { const e = Math.exp(-q); p.x += d[4] * e; p.y += d[5] * e; p.z += d[6] * e; } } }, paint: wear(base), patch: wear(new THREE.Color(dpick([0x6d7378, 0x8a8a86, 0x7c2f28, 0x23262b]))), uo: dr(), vo: dr(), ts: dr(.75, 1.25), rot: dr() < .5, plastic: new THREE.Color(5, 5, 5.2), trim: new THREE.Color(dpick([0x3a3632, 0x4a4238, 0x343a40])), lining: new THREE.Color(burnt ? 0x14110f : 0x55514a), plate: dpick([0xd8d4c4, 0xc9b46a, 0xcfd0cc]), bump: (p, C) => { const a = lump(p.x * 3 + sd, p.y * 5, p.z * 4), l = (g2 + 3 * a) * .0040; C.setRGB(l / .004, l / .004, l / .0039); mix(C, [15, 12, 9], clamp((1 - sstep(.24, .42, p.y)) * dirt * .55 + sstep(.6, .85, a) * .25)); } };
    const blank = dr() < .22 ? dpick([-1, 1]) : 0, spec = van ? {
      E: seg([[-2.42, .97], [1.2, .985], [1.7, .965], [2.1, .89], [2.42, .78]]), crown: (x) => x > 1.5 ? .03 : .01, r3: seg([[-2.1, .58], [-1.7, .55], [1.7, .55], [2.1, .56]]), r4: seg([[-2.1, .86], [-1.6, .745], [1.6, .735], [2.1, .72]]), xs: [-2.25, -2.0, -1.86, -.86, -.45, -.06, .45, .97, 1.82, 1.955, 2.1], F: { x: 2.38, a: .46, n: 3.5, zs: [0, .2, .4, .45, .62, .78, .87], gr: .4, l0: .45, l1: .78, bars: 4 }, T: { x: 2.39, a: .2, n: 4.5, zs: [0, .3, .55, .78, .9], l0: .8 }, tailgate: 1, capF: 1.0, capR: -2.0, spF: 1.6, spR: -2.1, hoodX: 1.755, dr: [.97, -.06, -.86], mould: [[-.08, .95, 1], [-.84, -.08, 0]], handles: [[.08, 1], [-.72, 0]], hy: .785, mirror: [1.12, 1.1], rear: (q) => q(-.86).map((y, j) => [-.86, j ? y : y + .005]),
      G: { n: 7, y0: .955, y1: 1.85, f: [1.79, 1.24], r: [-2.362, -2.315], w: [.914, .845], bow: .07, crown: .085, st: [['z', 0, 'W'], ['z', .35, 'W'], ['z', .65, 'W'], ['z', .84, 'k'], ['z', .86, 'P'], ['x', .91, 'P'], ['x', .84, 'k'], ['x', .825, 'G'], ['x', .55, 'G'], ['x', .3, 'k'], ['x', .285, 'B'], ['x', .24, 'P'], ['x', 0, 'P'], ['x', -.35, 'P'], ['x', -.7, 'P'], ['x', -.94, 'P'], ['r', .853, 'k'], ['r', .76, 'k'], ['r', .74, 'R'], ['r', .4, 'R'], ['r', .13, 'k'], ['r', .1, 'P'], ['r', 0, 'P']] }
    } : {
      E: seg([[-2.17, .905], [-1.9, .925], [-1.4, .93], [0, .905], [1, .885], [1.5, .866], [1.9, .806], [2.17, .725]]), crown: (x) => x > 1.4 ? lerp(.05, .03, clamp((x - 1.4) / .7)) : x < -1.6 ? .03 : lerp(.032, .05, clamp((x - .6) / .8)), r3: seg([[-2.0, .6], [-1.7, .55], [1.7, .54], [2.0, .545]]), r4: seg([[-2.0, .775], [-1.6, .74], [-1.35, .735], [1.38, .722], [1.75, .712], [2.0, .69]]), xs: [-2.05, -1.955, -1.84, -.86, -.57, -.28, .02, .32, .6, .86, 1.82, 1.955, 2.04], F: { x: 2.165, a: .46, n: 3.3, zs: [0, .18, .36, .405, .56, .715, .8], gr: .36, l0: .405, l1: .715, bars: 5 }, T: { x: 2.17, a: .4, n: 3.7, zs: [0, .22, .44, .6, .72, .8], l0: .44 }, capF: .62, capR: -1.3, spF: 1.3, spR: -1.5, hoodX: 1.005, dr: [.86, -.28, -.93], mould: [[.87, .985, 0], [-.265, .845, 1], [-.92, -.295, 0]], handles: [[-.13, 1], [-1.02, 0]], hy: .668, mirror: [.74, .955],
      rear: (q) => [[-1.19, .925], [-1.19, .86], [-1.185, .78], [-1.16, .72], [-1.1, .67], [-1.028, .6], [-.955, .474], [-.93, .33], [-.93, .215]],
      G: { n: 5, y0: .9, y1: 1.345, f: [1.05, .27], r: [-1.72, -.98], w: [.79, .6], bow: .045, crown: .062, st: [['z', 0, 'W'], ['z', .35, 'W'], ['z', .65, 'W'], ['z', .83, 'k'], ['z', .85, 'P'], ['x', .905, 'k'], ['x', .888, 'G'], ['x', .6, 'G'], ['x', .3, 'G'], ['x', .06, 'k'], ['x', .045, 'B'], ['x', -.03, 'k'], ['x', -.045, 'g'], ['x', -.35, 'g'], ['x', -.62, 'k'], ['x', -.64, 'P'], ['x', -.8, 'P'], ['x', -.9, 'P'], ['r', .82, 'k'], ['r', .8, 'R'], ['r', .5, 'R'], ['r', .25, 'R'], ['r', 0, 'R']] } };
    B.at(x, 0, z, yaw, () => {
      const drop = [], flat = wh.map(() => !burnt && dr() < .4), capd = dr() < .6, V = V3; wx.forEach((q, i) => [-1, 1].forEach((s, j) => { const k = j * 2 + i, on = wh[k], gy = this.under(q, s * (b - .118)); drop.push([q, s, (burnt ? R * .34 : on && flat[k] ? R * .15 : 0) - gy]); B.at(0, gy, 0, 0, () => { if (on || burnt) this.wheel(q, s, s * (b - .118), R, { flat: flat[k], gone: burnt, w: .84, style: burnt ? o0.x > 0 ? 0 : 1 : capd ? 2 : sd > 25 ? 1 : 0, cap: capd && !burnt && dr() < .8, rim: burnt ? 0x6a4a38 : capd ? 0xa8a8a2 : sd > 25 ? 0xa09e98 : 0x7a746a }); else { B.box('concrete', q, 0, s * (W / 2 - .2), .3, .2, .3); B.cyl('metal', q, R, s * (b - .2), .13, .13, .05, 0x6a4a38, 14, PI / 2); } }); })); this.stain('shade', 8, 3, (u, v) => [lerp(-L - .22, L + .22, u), lerp(b + .24, -b - .24, v)], 0x030303, .008);
      // sit the body on whatever its four corners are doing
      const m0 = B.m.clone(), av = drop.reduce((a, d) => a + d[2], 0) / 4, roll = drop.reduce((a, d) => a + d[1] * d[2], 0) / 4 / (b - .12), pitch = drop.reduce((a, d) => a + Math.sign(d[0]) * d[2], 0) / 4 / 1.36; B.m.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(roll, 0, -pitch)).setPosition(0, -av, 0));
      const RV = mulberry(Math.floor(Math.abs(o0.x * 57.3 + o0.z * 19.7) * 10) + 6), VR = mulberry(Math.floor(Math.abs(o0.x * 33.1 + o0.z * 71.9) * 10) + 2), vq = (a, c) => a + VR() * (c - a), room = van && Physics.free(B.world(-3.3, 0, 0).x, B.world(-3.3, 0, 0).z, .8, .2, 1.8), wide = VR() < .5 ? 1 : -1, VS = { burnt, what: Math.floor(VR() * 3), rack: !burnt && VR() < .45, gates: { [wide]: room ? vq(1.0, 1.75) : vq(.2, .4), [-wide]: room ? vq(.12, .7) : vq(.04, .15) } }; VS.blood = van && !burnt && VS.what < 2; if (VS.blood) K.bloody = 1;
      const hang = RV(), fast = !van && RV() < .36; if (fast) { spec.G.r = [-2.0, -.84]; spec.G.bow = .06; }
      this.carBody({ rv: RV, hang: hang < .16 ? 1 : hang < .27 ? -1 : 0, hangS: RV() < .5 ? 1 : -1, fog: RV() < .6, belt: !van && RV() < .5, glazed: van && RV() < .5, gates: van && VS.gates, b, R, wheels: wx, burnt, hood, hoodA: dr(.75, 1.05), door, noGlass: burnt, miss: [dr() < .2 ? 'W' : '', dr() < .2 ? 'R' : '', dr() < .25 ? 'G1' : '', dr() < .25 ? 'G-1' : '', dr() < .15 ? 'g1' : '', dr() < .15 ? 'g-1' : ''], blind: dr() < .3 ? dpick([-1, 1]) : 0, tail: dr() < .2 ? dpick([-1, 1]) : 0, mir: dr() < .35 ? dpick([-1, 1]) : 0, lost: dr() < .12 ? dpick([-1, 1]) : 0, plate: dr() < .6, patch: !burnt && dr() < .18, hc: dr() < .3 ? 'chrome' : 'rubber', ...spec, F: { ...spec.F, bars: 3 + Math.floor(RV() * 4) } }, K);
      if (!burnt) this.litter(RV, K, van, hood);
      if (van) this.cargo(VS, K, b, base.clone().multiplyScalar(.8), sd);
      B.tag = 'd';
      // cabin
      const sc = burnt ? 0x1a1614 : dpick([0x3a3836, 0x4b4339, 0x353a42]); B.box('rubber', van ? 1.35 : .74, .62, 0, .34, .26, W * .8, { bevel: .05, col: new THREE.Color(3, 3, 3) }); for (const s of [-1, 1]) this.seat(van ? .62 : .12, .34, s * .37, sc); if (!van) this.seat(-.78, .34, 0, sc, 1.2); B.geo('rubber', new THREE.TorusGeometry(.17, .014, 6, 18), van ? 1.1 : .5, .86, -.37, 0, PI / 2, .35); B.box('cloth', van ? 0 : -.2, .26, 0, L * 1.3, .02, W * .8, { col: 0x1c1a18, flat: 1 });
      if (hood) { B.box('rubber', 1.42, .3, 0, .82, .27, 1.16, { flat: 1 }); B.box('metal', 1.5, .5, 0, .5, .24, .5, { col: 0x5a5650 }); B.box('metal', 1.5, .74, 0, .34, .05, .3, { col: 0x8a857c }); B.box('rubber', 1.66, .54, .42, .2, .2, .28, { col: new THREE.Color(6, 6, 6) }); B.cyl('metal', 1.35, .78, -.3, .12, .12, .08, 0x3a3834, 12); B.box('metal', 1.86, .48, 0, .05, .2, .8, { col: 0x3a3834 }); }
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
  suitcase(x, y, z, ry, col, o = {}) {
    const B = this.B, h = o.h || .24, W = o.w || .62, D = o.d || .42;
    const R = this._bRng(x * 73.1 + y * 17.3 + z * 131.7 + ry * 31.9);
    const dk = 0x1e1c19, brass = 0xb89b5e, steel = 0x8d9296, leather = 0x3b2a1d;
    const open = o.open || (y < .45 && !o.closed && R() < .34);
    B.at(x, y, z, ry, () => {
      if (open) {
        // Open clamshell suitcase: hollow bottom tray, raised hinged lid, elastic straps & spilling clothes
        const bh = h * .52, t = .026, lin = 0x2f2a26;
        // Outer shell floor + 4 hollow walls
        B.box('cloth', 0, 0, 0, W, t, D, { col, bevel: .012, bottom: true });
        B.box('cloth', 0, t, 0, W - t * 2, .012, D - t * 2, { col: lin, flat: 1 });
        for (const s of [-1, 1]) {
          B.box('cloth', s * (W / 2 - t / 2), 0, 0, t, bh, D, { col, bevel: .006, bottom: true });
          B.box('cloth', 0, 0, s * (D / 2 - t / 2), W - t * 2, bh, t, { col, bevel: .006, bottom: true });
        }
        // Brass/dark rim lip & corner bumpers on tray
        B.box('metal', 0, bh - .008, D / 2 - .002, W, .014, .012, { col: brass, flat: 1, bottom: true });
        B.box('metal', 0, bh - .008, -D / 2 + .002, W, .014, .012, { col: brass, flat: 1, bottom: true });
        for (const sx of [-1, 1]) for (const sz of [-1, 1])
          B.box('rubber', sx * (W / 2 - .015), 0, sz * (D / 2 - .015), .055, .048, .055, { col: dk, bevel: .008, bottom: true });
        // Rear hinges & front popped-open draw latches + arched handle
        for (const s of [-.26, .26]) {
          B.box('metal', s * W, bh - .016, -D / 2 - .006, .042, .028, .014, { col: brass, flat: 1 });
          B.box('metal', s * W, bh - .036, D / 2 + .008, .044, .042, .016, { col: brass, flat: 1 });
          B.box('metal', s * W, bh + .004, D / 2 + .018, .028, .034, .010, { col: steel, flat: 1, tilt: [.55, 0, 0] });
        }
        for (const s of [-.08, .08]) B.box('metal', s, bh * .5, D / 2 + .012, .022, .022, .018, { col: brass, flat: 1 });
        B.tube('rubber', [new V3(-.08, bh * .55, D / 2 + .02), new V3(-.055, bh * .55 + .018, D / 2 + .055), new V3(0, bh * .55 + .022, D / 2 + .062), new V3(.055, bh * .55 + .018, D / 2 + .055), new V3(.08, bh * .55, D / 2 + .02)], [.010, .012, .014, .012, .010], 6);
        // Hinged open lid pivoted directly at rear hinge edge (z = -D/2, y = bh)
        const lidAng = 1.48 + R() * .34, lh = h - bh;
        B.stack.push([B.m.clone(), B.yaw]);
        B.m.multiply(new THREE.Matrix4().makeTranslation(0, bh, -D / 2)).multiply(new THREE.Matrix4().makeRotationX(-lidAng));
        try {
          // Lid lies in local +Z from 0..D, thickness lh upward from 0..lh
          B.box('cloth', 0, 0, D / 2, W, lh, D, { col, bevel: .028, bottom: true });
          B.box('cloth', 0, lh - .014, D / 2, W - t * 2, .016, D - t * 2, { col: lin, flat: 1, bottom: true });
          B.box('metal', 0, lh - .010, D - .006, W, .012, .012, { col: brass, flat: 1, bottom: true });
          // Elastic crisscross packing straps lying flat right against the inside lining
          for (const s of [-1, 1])
            B.beam('cloth', new V3(s * W * .36, lh + .004, t + .04), new V3(-s * W * .36, lh + .004, D - t - .04), .009, .009, 0x8a8272, 4);
        } finally {
          [B.m, B.yaw] = B.stack.pop();
        }
        // Rumpled folded clothes packed inside + one shirt draped cleanly over front lip beside the handle
        const clothes = [0x334252, 0x52563f, 0xbab19f, 0x61302e, 0x303134];
        for (let k = 0; k < 4; k++) {
          const cc = clothes[Math.floor(R() * clothes.length)];
          const cx = (R() - .5) * W * .42, cz = (R() - .5) * D * .34;
          B.box('cloth', cx, t + .008 + k * .020, cz, W * (.32 + R() * .18), .030 + R() * .018, D * (.34 + R() * .16), { col: cc, bevel: .012, tilt: [(R() - .5) * .20, (R() - .5) * .7, (R() - .5) * .16], bottom: true });
        }
        const spCol = clothes[Math.floor(R() * clothes.length)];
        B.grid('cloth', 6, 5, (i, j) => {
          const u = i / 6 - .5, v = j / 5;
          const x0 = -.14 + u * .20 + Math.sin(v * 5) * .012;
          const z0 = .02 + v * (D * .5 + .13);
          const lip = D * .49;
          const y0 = z0 <= lip ? bh + .008 + Math.sin(u * 10 + v * 6) * .008 : Math.max(.008, bh + .008 - (z0 - lip) * .88);
          return [x0, y0, z0];
        }, { col: spCol });
      } else {
        // Closed clamshell suitcase with parting seam, corner guards, buckled straps, latches & curved handle
        const bh = h * .52, th = h - bh;
        B.box('cloth', 0, 0, 0, W, bh, D, { col, bevel: .03, bottom: true });
        B.box('cloth', 0, bh, 0, W, th, D, { col, bevel: .03, bottom: true });
        // Recessed dark rubber parting seam / aluminum valance trim
        B.box('rubber', 0, bh - .010, 0, W + .009, .016, D + .009, { col: dk, flat: 1, bottom: true });
        B.box('metal', 0, bh - .004, 0, W + .011, .005, D + .011, { col: steel, flat: 1, bottom: true });
        // Leather/rubber reinforced corner bumpers on all 8 corners
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          B.box('rubber', sx * (W / 2 - .018), -.002, sz * (D / 2 - .018), .058, .052, .058, { col: leather, bevel: .01, bottom: true });
          B.box('rubber', sx * (W / 2 - .018), h - .050, sz * (D / 2 - .018), .058, .052, .058, { col: leather, bevel: .01, bottom: true });
        }
        // Two buckled leather straps with metal keeper buckles wrapping around top/front/back
        for (const s of [-.3, .3]) {
          const sx = s * W;
          B.box('rubber', sx, -.004, 0, .036, h + .012, D + .015, { col: leather, flat: 1, bottom: true });
          B.box('metal', sx, bh - .018, D / 2 + .012, .048, .034, .012, { col: brass, flat: 1 });
          B.box('metal', sx, bh - .008, D / 2 + .018, .010, .022, .008, { col: dk, flat: 1 });
          B.box('metal', sx, h + .004, D * .24, .046, .010, .036, { col: brass, flat: 1 });
        }
        // Twin front flip latches + rear hinge plates
        for (const s of [-.18, .18]) {
          B.box('metal', s * W, bh - .022, D / 2 + .009, .040, .044, .016, { col: brass, flat: 1 });
          B.box('metal', s * W, bh - .008, D / 2 + .016, .026, .016, .008, { col: steel, flat: 1 });
          B.box('metal', s * W, bh - .016, -D / 2 - .006, .042, .030, .012, { col: brass, flat: 1 });
        }
        // Arched contoured leather carry handle with D-ring brackets & dangling luggage tag
        for (const s of [-.085, .085]) {
          B.box('metal', s, bh - .012, D / 2 + .012, .026, .026, .020, { col: brass, flat: 1 });
          B.cyl('metal', s, bh + .004, D / 2 + .024, .009, .009, .016, steel, 6, 0, PI / 2);
        }
        B.tube('rubber', [new V3(-.085, bh + .004, D / 2 + .026), new V3(-.058, bh + .012, D / 2 + .064), new V3(0, bh + .015, D / 2 + .072), new V3(.058, bh + .012, D / 2 + .064), new V3(.085, bh + .004, D / 2 + .026)], [.010, .013, .015, .013, .010], 6);
        if (R() < .75) {
          B.beam('rubber', new V3(.085, bh + .002, D / 2 + .026), new V3(.115, bh - .038, D / 2 + .046), .002, .002, 0x3a3228, 3);
          B.box('cloth', .122, bh - .062, D / 2 + .050, .048, .032, .006, { col: R() < .5 ? 0xc2b28a : 0x9b4436, flat: 1, tilt: [.22, .12, -.35] });
        }
      }
    });
  }
  /** A zipped body bag. Lies along local x, head at +x. */
  bodyBag(x, y, z, ry, sd) { this.wrapBody(x, y, z, ry, sd, { bag: 1, col: 0x34383b }); }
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
      const f = burn(p.x, p.y), up = sstep(.5, 1.5, p.y); if (f > 0) { const k = clamp(f * 1.5) * (.35 + .65 * up); mix(C, [.021, .019, .018], k); mix(C, [.19, .078, .034], k * f * sstep(.42, .7, a) * .9); mix(C, [.23, .205, .18], k * f * sstep(.66, .86, c) * .6); } if (p.y > 2.6) mix(C, [.15, .132, .102], sstep(2.62, 2.9, p.y) * (1 - clamp(f)) * (.35 + .5 * c)); };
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
        if (f < .45) this.smear(K, 'soot', 3, 3, (u, v) => { const x = lerp(p - .06, q + .06, s > 0 ? u : 1 - u), e = pt(atX(x), lerp(1.33, .74 + .22 * lump(m * 3, s, sd), v), .006); e[2] *= s; return e; }, 0x1c160e);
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
  vanTrim(K, g, sup, gp, run, flat, BK, o = {}) {
    const T0 = this.B.tag; this.B.tag = 'd'; run('rubber', flat(-2.05, -.92, 5), [[.852, 0], [.855, .013], [.878, .013], [.88, 0]], { col: BK, taper: 2 });
    for (const s of [-1, 1]) for (const x of [-.86, -.02]) this.skin(K, 'rubber', 1, 6, (i, j) => { const h = lerp(.02, .93, j / 6), bow = h * (1 - h) * 4, f = lerp(g.f[0], g.f[1], h) + bow * g.bow, r = lerp(g.r[0], g.r[1], h) - bow * g.bow * .7, X = (x + (i - .5) * .01 - (f + r) / 2) / ((f - r) / 2), p = gp({ X, Z: sup(Math.abs(X)) }, h, .004); p[2] *= s; return p; }, { col: BK });
    // pressed swages on a panel van; a minibus has side windows there instead
    const at = (x, h, off, s) => { const bow = h * (1 - h) * 4, f = lerp(g.f[0], g.f[1], h) + bow * g.bow, r = lerp(g.r[0], g.r[1], h) - bow * g.bow * .7, X = (x - (f + r) / 2) / ((f - r) / 2), p = gp({ X, Z: sup(Math.abs(X)) }, h, off); p[2] *= s; return p; }; this.B.tag = '';
    if (!o.glazed) for (const s of [-1, 1]) for (const [a, c] of [[-.79, -.09], [-1.98, -.93]]) for (const h of [.26, .5, .74]) this.skin(K, 'carpaint', 3, 4, (i, j) => at(lerp(a + .05, c - .05, [0, .06, .94, 1][i]), h + [-.028, -.014, 0, .014, .028][j], i % 3 ? [0, .012, .015, .012, 0][j] : 0, s), { col: K.paint });
    this.B.tag = T0;
  }
  /** Van load space, seen through the rear doors. V: {burnt, what, blood}. */
  cargo(V, K, b, col, sd) {
    const B = this.B, T0 = B.tag, BK = new THREE.Color(1, 1, 1); B.tag = '';
    B.box('wood', -1.05, .555, 0, 2.56, .025, 1.66, { col: V.burnt ? 0x1c1613 : 0x54483a, flat: 1, bottom: true }); B.box('metal', -2.33, .5, 0, .07, .075, 1.56, { col: V.burnt ? 0x2e231d : 0x4c4a46, bottom: true });
    { const c = V.burnt ? 0x1c1613 : 0x3c3d3c, P = [[-.87, .56], [.87, .56], [.89, .97], [.83, 1.5], [.70, 1.86], [-.70, 1.86], [-.83, 1.5], [-.89, .97]].map(([z, y]) => [.13, y, z]); for (const [a, b, d, e] of [[0, 1, 2, 7], [7, 2, 3, 6], [6, 3, 4, 5]]) { B.quad('metal', P[a], P[b], P[d], P[e], c); B.quad('metal', P[b], P[a], P[e], P[d], c); } for (const s of [-1, 1]) B.box('metal', -1.1, .84, s * .85, 2.44, .17, .04, { col: c, flat: 1, bottom: true }); } for (const s of [-1, 1]) { B.box('metal', -1.35, .57, s * .72, .78, .26, .24, { col: V.burnt ? 0x1c1613 : 0x464641, bevel: .04 }); for (const x of [-1.9, -1.1, -.3]) B.box('metal', x, .95, s * .765, .06, .78, .03, { col: V.burnt ? 0x211914 : 0x4b4b47, flat: 1 }); }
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
      for (const s of [-1, 1]) B.at(0, 0, 0, s > 0 ? 0 : PI, () => { for (const e of [-1, 1]) for (let i = 0; i < 4; i++) B.box('metal', e * .9, .42 + i * .17, .56 + i * .022, .17, .085, .012, { col: i % 2 ? 0x23221f : 0xc7962a, flat: 1 }); B.grid('metal', 20, 1, (i, j) => { const X = (i / 20 - .5) * 1.98, t = j * (.1 + .4 * Math.max(0, lump(X * 3 + x, s * 5, z) - .3)); return [X, .17 + t, lerp(.46, .58, t) + .03]; }, { col: 0x5a3420 }); });
      // Rolled rim, fork pockets and battered hardware give the shell a fabricated profile.
      for (const s of [-1, 1]) { B.box('metal', 0, 1.18, s * .605, 2.08, .08, .08, { col: 0x59605a, bottom: true }); for (const q of [-.62, .62]) { B.box('metal', q, .31, s * .605, .46, .16, .035, { col: 0x242a27, bottom: true }); B.box('metal', q, .35, s * .625, .5, .035, .025, { col: 0x687067 }); } }
      for (let i = 0; i < 5; i++) B.box('rubber', -.66 + i * .31, 1.205, .02 + .01 * (i % 2), .08, .06, .08, { col: [0x494d46, 0x68685d, 0x3b403c][i % 3] });
    });
  }
  container(x, z, yaw, col = this.rp([0x7a3f2c, 0x35556a, 0x5e6a45, 0x8a7a50]), y = 0) {
    const B = this.B, frame = new THREE.Color(col).multiplyScalar(.5).getHex(); B.at(x, y, z, yaw, () => {
      for (const s of [-1, 1]) { B.at(0, 0, 0, s > 0 ? 0 : PI, () => B.sheet('metal', 0, .14, 1.12, 5.8, 2.24, { col, amp: .045, pitch: .28, rows: 4, bend: (u, v) => -.05 * Math.sin(u * PI) * lump(u * 5 + x, v * 3, z) })); for (const [h, yy] of [[.16, .0], [.12, 2.38]]) B.box('metal', 0, yy, s * 1.16, 6.05, h, .1, { col: frame }); for (const b of [-1, 1]) { B.box('metal', s * 2.98, 0, b * 1.14, .13, 2.5, .13, { col: frame }); for (const yy of [0, 2.36]) B.box('metal', s * 2.96, yy, b * 1.13, .2, .13, .17, { col: 0x5a5650, bottom: true }); } }
      B.at(0, 0, 0, -PI / 2, () => B.sheet('metal', 0, .14, 2.94, 2.2, 2.24, { col, amp: .045, pitch: .28 })); B.grid('metal', 14, 6, (i, j) => [(i / 14 - .5) * 5.9, 2.46 - .05 * Math.sin(i / 14 * PI) * Math.sin(j / 6 * PI) * lump(i * .4, j * .5, x), -(j / 6 - .5) * 2.26], { col });
      for (const s of [-1, 1]) { B.box('metal', 2.95, .16, s * .56, .06, 2.2, 1.08, { col }); for (const q of [.28, .8]) { B.cyl('metal', 3.02, 1.25, s * q, .022, .022, 2.25, 0x9a958a, 8); B.box('metal', 3.02, 1.05, s * q, .05, .05, .22, { col: 0x9a958a, bottom: true }); for (const yy of [.3, 2.1]) B.box('metal', 3.0, yy, s * q, .06, .09, .1, { col: 0x9a958a, bottom: true }); } for (const yy of [.4, 1.2, 2.0]) B.box('metal', 2.99, yy, s * 1.08, .05, .12, .08, { col, bottom: true }); }
      B.solid(0, 0, 0, 6.05, 2.5, 2.4, { mat: 'metal' });
      // Corner castings and continuous lower/upper rails.
      for (const a of [-1, 1]) for (const b of [-1, 1]) { B.box('metal', a * 3.0, .12, b * 1.14, .18, .24, .18, { col: 0x756f61, bevel: .025 }); B.box('metal', a * 3.0, 2.34, b * 1.14, .18, .22, .18, { col: 0x68675f, bevel: .02 }); B.box('metal', a * 3.0, .13, b * 1.145, .09, .06, .09, { col: 0x252b2b }); }
      for (const h of [.08, 2.42]) B.box('metal', 0, h, 1.18, 5.95, .09, .12, { col: h < 1 ? 0x44352c : 0x555951, bottom: true });
      // Freight lettering and a ragged rust skirt on both long sides.
      const F = { K: '101101110101101', O: '111101101101111', R: '110101110101101', D: '110101101101110', A: '010101111101101' };
      for (const s of [-1, 1]) B.at(0, 0, 0, s > 0 ? 0 : PI, () => {
        [...'KODA'].forEach((ch, k) => [...F[ch]].forEach((on, i) => { if (on === '1') B.box('metal', -2.2 + k * .5 + (i % 3) * .12, 1.82 - Math.floor(i / 3) * .13, 1.178, .12, .13, .006, { col: 0xc9c4b2, flat: 1 }); }));
        for (let i = 0; i < 4; i++) B.box('metal', 1.55 + i * .02, 1.95 - i * .14, 1.178, .75 - i * .08, .05, .006, { col: 0xb7b2a2, flat: 1 });
        B.grid('metal', 40, 1, (i, j) => { const X = (i / 40 - .5) * 5.86; return [X, .12 + j * (.1 + .5 * Math.max(0, lump(X * 2.3 + x, s * 3, z) - .3)), 1.172]; }, { col: 0x5a3420 });
      });
    });
  }
  jersey(x, z, yaw, solid = true) { const B = this.B; B.at(x, 0, z, yaw, () => { const P = [[.3, 0], [.3, .07], [.17, .26], [.14, .56], [.13, .74], [.12, .8], [.09, .85], [0, .86]], n = 24, sd = dr(90), striped = Math.floor(sd) % 3 !== 0; for (const s of [-1, 1]) B.grid('concrete', n, P.length - 1, (i, j) => { const X = (i / n - .5) * 2, c = j >= 5 ? .06 * Math.max(0, lump(X * 4 + sd, j, s) - .62) * 2.5 : 0; return [X, P[j][1] - c, s * Math.max(0, P[j][0] - c * .6)]; }, { flip: s < 0, cell: (i, j) => ({ col: j < 2 ? (lump(i * .7 + sd, j, s) > .5 ? 0x57544a : 0x6b675c) : striped && j === 3 ? (((i + j) >> 1) % 2 ? 0xc08a22 : 0x2c2b27) : 0xffffff }) }); for (const e of [-1, 1]) for (let j = 0; j < P.length - 1; j++) B.quad('concrete', [e, P[j][1], e * P[j][0]], [e, P[j][1], -e * P[j][0]], [e, P[j + 1][1], -e * P[j + 1][0]], [e, P[j + 1][1], e * P[j + 1][0]]); for (const s of [-1, 1]) for (const q of [-.6, .6]) B.box('rubber', q, .012, s * .298, .24, .055, .012, { col: 0x1c1d1a, flat: 1, bottom: true }); if (dr() < .5) for (const s of [-1, 1]) B.beam('metal', new V3(dr(-.7, .7), .8, s * .05), new V3(dr(-.7, .7), .98, s * .09), .008, .008, 0x7a4a2a, 4); if (solid) B.solid(0, 0, 0, 2.0, .86, .5, { mat: 'concrete' }); }); }
  sandbags(x, z, yaw, len = 3, h = 4) {
    const B = this.B, g = this._sb || (this._sb = loft([[-.24, .04, .06], [-.2, .11, .17], [0, .12, .2], [.2, .11, .17], [.24, .04, .06]], 7)); B.at(x, 0, z, yaw, () => { for (let r = 0; r < h; r++) for (let i = 0; i < len / .48; i++) B.geo('cloth', g, -len / 2 + .24 + i * .48 + (r % 2) * .2, .12 + r * .21, this.rr(-.03, .03), 0, this.rr(-.1, .1), PI / 2, 1, 1, 1, this.rp([0x8b7a5a, 0x7a6b50, 0x94835f])); B.solid(0, 0, 0, len, h * .21 + .06, .42, { mat: 'dirt' }); });
  }
  barrel(x, z, fire = false, col = this.rp([0x7a4a2a, 0x3b5563, 0x6b6a62])) {
    const B = this.B; B.lathe('metal', x, 0, z, [[.02, .012], [.27, .012], [.285, 0], [.3, .02], [.293, .05], [.293, .27], [.308, .295], [.293, .32], [.293, .57], [.308, .595], [.293, .62], [.293, .86], [.302, .885], [.29, .9], [.278, .885], ...(fire ? [[.27, .5], [0, .45]] : [[.27, .872], [0, .868]])], 20, col, x + z); if (fire) for (let i = 0; i < 9; i++) B.box('concrete', x + dr(-.18, .18), dr(.1, .42), z + dr(-.18, .18), .07, .07, .07, { col: 0x222222, flat: 1 }); else B.cyl('metal', x + .15, .885, z, .03, .03, .03, col, 8); B.solid(x, 0, z, .52, .9, .52, { mat: 'metal' });
    if (fire) { const p = B.world(x, 1.1, z); this.flamePos.push(p.clone()); this.sources.push({ p: p.clone().setY(p.y + .5), c: new THREE.Color(1, .42, .12), i: 13, d: 10, f: 'fire' }); }
  }
  crateProp(x, z, s = .8, y = 0) { this.slatCrate(x, y, z, s, this.rr(-.4, .4), this.rp([0xffffff, 0xcabba5]), true); }
  /** Boarded crate: corner posts, individually skewed planks, diagonal brace. */
  slatCrate(x, y, z, s, a, col, solid) { const B = this.B; B.at(x, y, z, a, () => { const n = Math.max(3, Math.round(s / .17)), t = .022, p = B.world(0, 0, 0), sd = Math.abs(p.x * 3.7 + p.z * 5.3 + y * 9 + s * 7), wear = (i, f) => { const q = lump(i * 1.7 + sd, f * 2.3, sd); return .62 + q * .75; }; for (let f = 0; f < 4; f++) B.at(0, 0, 0, f * PI / 2, () => { for (let i = 0; i < n; i++) { if (dr() < .05) continue; B.box('wood', 0, .012 + i * s / n, s / 2 - t - .010 * lump(i * 3.1 + sd, f, 2), s - .02, s / n - .016, t, { col: new THREE.Color(col).multiplyScalar(dr(.72, 1.1) * wear(i, f)).getHex(), tilt: [0, 0, dr(-.012, .012)], bevel: .004 }); } for (const e of [-1, 1]) B.box('wood', e * (s / 2 - .045), 0, s / 2, .085, s, .028, { col, bevel: .006 }); B.box('wood', 0, s * .5 - .035, s / 2 + .002, .08, .07, s * 0 + .024, { col, bevel: .005 }); B.beam('wood', new V3(-s / 2 + .08, .06, s / 2 + .006), new V3(s / 2 - .08, s - .06, s / 2 + .006), .03, .03, col, 4); }); for (let i = 0; i < n; i++) B.box('wood', 0, s - t, -s / 2 + (i + .5) * s / n, s - .01, t, s / n - .016, { col: new THREE.Color(col).multiplyScalar(dr(.75, 1.1) * wear(i, 7)).getHex(), bevel: .004 }); B.box('wood', 0, .03, 0, s - .1, s - .1, s - .1, { col: 0x2a231b, flat: 1 });     // dark packing behind the gaps
      for (let f = 0; f < 4; f++) B.at(0, 0, 0, f * PI / 2, () => { for (const e of [-1, 1]) for (const h of [0, s - .075]) { B.box('metal', e * (s / 2 - .05), h, s / 2 + .016, .1, .075, .004, { col: 0x8a7462, flat: 1, bottom: true }); } });
      if (sd % 1 < .6) B.box('cloth', (sd * 3 % 1 - .5) * s * .4, s * .56, s / 2 + .004, s * .26, s * .22, .003, { col: 0xd6ccb0, flat: 1, tilt: [0, 0, (sd * 7 % 1 - .5) * .2] });
      for (const e of [-1, 1]) B.box('wood', e * (s / 2 - .06), s, 0, .07, .018, s - .02, { col, bevel: .004 }); if (solid) B.solid(0, 0, 0, s, s, s, { mat: 'wood' }); }); }
  /** Build cached crinkled sagging garbage bag meshes with gathered necks & tied knots. */
  _getBagGeos() {
    if (this._bagGeos) return this._bagGeos;
    const make = (seed, slump, pinch) => {
      const R = mulberry(seed);
      const base = loft([[0, .20 * slump, .19 * slump], [.08, .28 * slump, .26 * slump], [.20, .26, .24], [.33, .19, .18], [.43, .085 * pinch, .08 * pinch], [.48, .045, .042], [.55, .105, .095]], 13, (col, ang, y) => {
        const cr = .72 + .28 * lump(Math.cos(ang) * 3.5 + seed, y * 9, Math.sin(ang) * 3.5);
        const rim = y > .46 ? 1.15 : 1.0;
        const dirt = y < .10 ? .78 : 1.0;
        col.multiplyScalar(cr * rim * dirt);
      }, (v, ang, y, i) => {
        const n1 = lump(v.x * 7 + seed, y * 6, v.z * 7) - .5;
        const n2 = Math.sin(ang * 5 + y * 14 + seed) * .018;
        const bulge = (y > .06 && y < .32) ? Math.max(0, Math.sin(ang * 3 + seed) * .055) : 0;
        const k = 1 + n1 * .28 + n2 + bulge;
        if (i === 5) { v.x *= .85; v.z *= .85; }
        else if (i === 6) {
          // Flared ruffled bunny-ear knot rim
          const ear = Math.abs(Math.sin(ang * 2 + seed)) * .05;
          v.x *= 1 + ear * 6; v.z *= 1 + ear * 4;
          v.y += Math.sin(ang * 4 + seed) * .028;
        } else { v.x *= k; v.z *= k; }
        if (i <= 1) v.y = Math.max(0, v.y * .65);
        if (i >= 3) { v.x += (R() - .5) * .006; v.z += (R() - .5) * .006; }
      });
      return base;
    };
    return (this._bagGeos = [make(101, 1.08, 1.0), make(207, 1.18, .92), make(319, .96, 1.1)]);
  }
  /** Build cached jagged flat-shaded fractured concrete & brick rubble chunks. */
  _getRubbleGeos() {
    if (this._rubGeos) return this._rubGeos;
    const make = (seed, sx, sy, sz, slab = false) => {
      const src = slab ? new THREE.BoxGeometry(1, .52, .78, 2, 1, 2) : new THREE.OctahedronGeometry(.58, 1);
      const p = src.attributes.position, v = new V3();
      const map = new Map(), h = mulberry(seed);
      const px = (h() - .5) * .6, py = (h() - .5) * .6, pz = (h() - .5) * .6;
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        const key = `${Math.round(v.x * 100)},${Math.round(v.y * 100)},${Math.round(v.z * 100)}`;
        let d = map.get(key);
        if (!d) {
          const n = lump(v.x * 3.1 + seed, v.y * 3.3 + seed * .3, v.z * 3.1) - .5;
          const n2 = lump(v.x * 6.5 - seed, v.y * 6.5, v.z * 6.5 + seed) - .5;
          const k = 1 + n * .48 + n2 * .18;
          let X = v.x * sx * k, Y = v.y * sy * k, Z = v.z * sz * k;
          // Angular fracture plane shear for realistic broken concrete cleavage
          if (X * px + Y * py + Z * pz > .14) { X *= .78; Y *= .72; }
          if (Y < -sy * .28) Y = -sy * .28 + n2 * .04;
          d = [X, Y, Z]; map.set(key, d);
        }
        p.setXYZ(i, d[0], d[1], d[2]);
      }
      const out = src.toNonIndexed();
      out.computeVertexNormals();
      src.dispose();
      return out;
    };
    return (this._rubGeos = [
      make(11, 1.28, .72, .88, true),
      make(23, 1.15, .78, .85, false),
      make(37, 1.36, .58, .78, true),
      make(53, .95, .72, .95, false),
      make(71, 1.18, .50, .64, true),
      make(89, .88, .62, .72, false),
    ]);
  }
  bags(x, z, n = 4, y0 = 0) {
    const B = this.B, gs = this._getBagGeos();
    const R = this._bRng(x * 61.3 + z * 43.7 + n * 13 + y0 * 7);
    const q = y0 ? dr : (a, b) => this.rr(a, b);
    for (let i = 0; i < n; i++) {
      const ox = q(-.7, .7) * (y0 ? .4 : 1), oz = q(-.5, .5) * (y0 ? .4 : 1);
      const rx = q(-.2, .2), ry = q(0, 6), rz = q(-.2, .2), sc = q(.8, 1.3);
      const col = y0 ? 0xffffff : this.rp([0xe0e0e0, 0xffffff, 0xc8d4e0]);
      // Map pale bag base tint to gritty realistic trash-liner tones
      const tint = col === 0xc8d4e0 ? 0x455668 : (R() < .5 ? 0x34383e : (R() < .6 ? 0x40444a : 0x46483e));
      const g = gs[Math.floor(R() * gs.length)];
      B.geo('rubber', g, x + ox, y0 - .015, z + oz, rx * 1.15, ry, rz * 1.15, sc * (1.02 + R() * .16), sc * (.82 + R() * .24), sc * (1.02 + R() * .16), tint);
    }
  }
  rubble(x, z, r = 2, n = 16) {
    const B = this.B, gs = this._getRubbleGeos();
    const R = this._bRng(x * 47.9 + z * 83.1 + r * 17 + n * 5);
    const concCols = [0x9f9a91, 0x858077, 0x706c65, 0xb0aaa0, 0x7a766e];
    const brkCols = [0xa85f4b, 0x8e4e3d, 0x774437, 0x9c624e];
    for (let i = 0; i < n; i++) {
      const a = this.rr(0, TAU), d = r * Math.sqrt(this.r()), s = this.rr(.12, .55) * (1 - d / r * .5);
      const mt = this.rp(['concrete', 'concrete', 'brick']);
      const tx = this.rr(-.6, .6), ty = this.rr(0, 3), tz = this.rr(-.6, .6);
      const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
      if (mt === 'brick') {
        // Broken brick & mortar clusters instead of giant brick-textured boulders
        const count = s > .28 ? 2 : 1;
        for (let k = 0; k < count; k++) {
          const bw = .14 + R() * .10, bh = .062 + R() * .014, bd = .095 + R() * .02;
          const ox = k ? (R() - .5) * .16 : 0, oz = k ? (R() - .5) * .14 : 0;
          B.box('brick', px + ox, bh * .15, pz + oz, bw, bh, bd, { col: brkCols[Math.floor(R() * brkCols.length)], tilt: [tx * .7 + (R() - .5) * .4, ty + k * 1.1, tz * .7 + (R() - .5) * .4], bevel: .006, bottom: true });
        }
        if (R() < .55) B.geo('concrete', gs[Math.floor(R() * gs.length)], px + (R() - .5) * .08, .01, pz + (R() - .5) * .08, tx * .3, ty, tz * .3, s * .42, s * .25, s * .4, 0x969087);
      } else {
        const g = gs[Math.floor(R() * gs.length)];
        const cy = s * .14;
        B.geo('concrete', g, px, cy, pz, tx * .55, ty, tz * .55, s * 1.15, s * .85, s * 1.05, concCols[Math.floor(R() * concCols.length)]);
        // Bent rusty rebar rods protruding from larger shattered concrete slabs
        if (s > .26 && R() < .38) {
          const nr = R() < .4 ? 2 : 1;
          for (let k = 0; k < nr; k++) {
            const ra = ty + (k * 1.1 + (R() - .5) * .7);
            const rLen = s * (.9 + R() * .6);
            const p0 = new V3(px, cy + s * .08, pz);
            const p1 = new V3(px + Math.cos(ra) * rLen * .65, cy + s * (.22 + R() * .25), pz + Math.sin(ra) * rLen * .65);
            const p2 = new V3(p1.x + Math.cos(ra + (R() - .5) * .8) * rLen * .45, p1.y + (R() - .4) * .16, p1.z + Math.sin(ra + (R() - .5) * .8) * rLen * .45);
            B.beam('metal', p0, p1, .012, .010, 0x734227, 4);
            B.beam('metal', p1, p2, .010, .008, 0x573320, 4);
          }
        }
      }
      // Small scattered gravel/concrete spall flakes grounding each chunk
      const nFl = 1 + Math.floor(R() * 2);
      for (let f = 0; f < nFl; f++) {
        const fa = R() * TAU, fd = s * (.55 + R() * .9), fs = .04 + R() * .07;
        B.geo('concrete', gs[(i + f) % gs.length], px + Math.cos(fa) * fd, fs * .15, pz + Math.sin(fa) * fd, R() * 1.2, R() * TAU, R() * 1.2, fs * 1.4, fs * .7, fs * 1.1, concCols[(i + f) % concCols.length]);
      }
    }
  }
  papers(x, z, r, n) {
    const B = this.B, R = this._bRng(x * 97.3 + z * 53.1 + r * 11.7 + n * 19.3);
    for (let i = 0; i < n; i++) {
      const px = x + this.rr(-r, r), pz = z + this.rr(-r, r);
      const w = this.rr(.15, .3), yaw = this.rr(0, 3), col = this.rp([0xb8b2a0, 0x8d8877, 0x9aa0a0]);
      const d = w * (1.22 + R() * .28), curlA = (R() < .5 ? 1 : -1) * (.018 + R() * .045), curlB = (.008 + R() * .028);
      const foldMode = R();
      const creasePos = (R() - .5) * .45, creaseDir = R() < .5 ? 1 : -1;
      const damp = R() < .42;
      const baseC = new THREE.Color(col);
      B.at(px, .003, pz, yaw, () => {
        if (foldMode < .24) {
          // Folded tented newspaper / leaflet creased sharply down the middle
          const ridge = .035 + R() * .045, ang = (R() - .5) * .8;
          B.clothGrid('cloth', 4, 3, (u, v) => {
            const X = (u - .5) * w * 1.35, Z = (v - .5) * d * 1.1;
            const f = Math.abs(u - .5) * 2;
            const Y = .003 + (1 - f) * ridge + Math.sin(v * PI) * .012 * f + (R() < .5 ? .004 : 0) * Math.sin(u * 9 + v * 7);
            return [X * Math.cos(ang) - Z * Math.sin(ang), Y, X * Math.sin(ang) + Z * Math.cos(ang)];
          }, {
            colFn: (u, v, _r, C) => {
              C.copy(baseC);
              const edge = Math.min(u, 1 - u, v, 1 - v);
              if (edge < .12) C.multiplyScalar(.82);
              if (v > .18 && v < .3 && u > .12 && u < .88) C.multiplyScalar(.62);
              else if (v > .38 && v < .82 && (u * 7 % 1) < .65 && (v * 14 % 1) < .5) C.multiplyScalar(.76);
            }
          });
        } else {
          // Curled, creased loose sheet with lifted corners & subtle weathered ink/damp shading
          const sheetFn = (u, v) => {
            const X = (u - .5) * w, Z = (v - .5) * d;
            const diag = (u - .5) + creaseDir * (v - .5) - creasePos;
            const crease = Math.max(0, .016 - Math.abs(diag) * .045) * (foldMode < .6 ? 1.8 : .8);
            const c1 = Math.pow(u * v, 1.8) * Math.abs(curlA);
            const c2 = Math.pow((1 - u) * (1 - v), 2.1) * curlB;
            const wave = Math.sin(u * 5.2 + v * 3.1 + i) * .007;
            const Y = .008 + Math.max(0, crease + c1 + c2 + wave);
            return [X, Y, Z];
          };
          const sheetCol = (u, v, _r, C) => {
            C.copy(baseC);
            if (damp) { const q = Math.hypot(u - .5, v - .5); C.multiplyScalar(.76 + .24 * Math.min(1, q * 2)); }
            if (v > .14 && v < .24 && u > .12 && u < .82) C.multiplyScalar(.66);
            else if (v > .32 && v < .86 && u > .12 && u < .88 && Math.sin(v * 34) > .35) C.multiplyScalar(.82);
          };
          B.clothGrid('cloth', 3, 3, sheetFn, { colFn: sheetCol });
          // Matching flipped underside following the exact same curl (no flat-quad clipping)
          if (Math.abs(curlA) > .034) {
            B.clothGrid('cloth', 3, 3, (u, v) => { const p = sheetFn(u, v); return [p[0], p[1] - .002, p[2]]; }, { flip: true, col: baseC.clone().multiplyScalar(.76) });
          }
        }
      });
    }
  }
  bodybag(x, z, yaw) { const col = this.rp([0x343733, 0x918779, 0x47463f]), p = this.B.world(x, 0, z), sd = Math.abs(p.x * 7.3 + p.z * 3.1) % 97, L = this._laid || (this._laid = []), up = L.filter(q => q.distanceTo(p) < .4).length * .165; L.push(p.clone());     // bodies put down on the same spot lie on top of each other
    this.wrapBody(x, up, z, yaw, sd, col === 0x918779 ? { col: 0xb3a990 } : { bag: 1, col: col === 0x343733 ? 0x34383a : 0x3f4038 }); }
  /** Run fn on its own random stream, so new dressing never shifts the shared one. */
  own(seed, fn) { const keep = DR; setDR(mulberry(Math.floor(Math.abs(seed) * 97) + 11)); fn(); setDR(keep); }
  /** Height of a body lying on its back under a local point: t along it (head +), v across. */
  bodyTop(t, v, o = {}) {
    const a = Math.abs(v), g = o.girth || 1, el = (u, w, ru, rw, h) => { const q = ((t - u) / ru) ** 2 + ((a - w) / rw) ** 2; return q < 1 ? h * Math.sqrt(1 - q) : 0; };
    const limb = (u0, w0, r0, h0, u1, w1, r1, h1) => { const k = clamp((t - u0) / (u1 - u0)), w = lerp(w0, w1, k), r = lerp(r0, r1, k), e = (t - lerp(u0, u1, k)) / r, q = ((a - w) / r) ** 2 + e * e; return q < 1 ? lerp(h0, h1, k) * Math.sqrt(1 - q) : 0; };
    return Math.max(el(.80, 0, .135, .098, .245), el(.80, 0, .035, .028, .268), limb(.70, 0, .07, .15, .58, 0, .09, .16), el(.36, 0, .27, .215, .235 * g), el(.53, .165, .10, .095, .185), el(.10, 0, .26, .175, .19 * g), el(-.08, 0, .17, .20, .195),
      limb(.50, .245, .062, .15, .12, .275, .055, .13), limb(.12, .275, .055, .13, -.13, .225, .055, .13), limb(-.08, .10, .10, .185, -.40, .105, .082, .18), el(-.42, .105, .075, .07, .20), limb(-.45, .10, .075, .15, -.82, .075, .055, .105), limb(-.86, .075, .055, .13, -.93, .085, .052, .255));
  }
  /** A body wrapped and tied in a stained sheet, or zipped into a black bag. Lies along local x on y, head at +x. */
  wrapBody(x, y, z, yaw, sd, o = {}) {
    const B = this.B, bag = o.bag, mt = o.mt || 'cloth', nu = 30, nv = 14, R = mulberry(Math.floor(sd * 911) + 5), girth = .9 + R() * .25, T0 = -1.0, T1 = .965, ties = bag ? [] : [-.76, -.27, .13, .665];
    const WK = [[-1, .13], [-.93, .15], [-.8, .135], [-.6, .16], [-.42, .19], [-.25, .20], [-.08, .275], [.1, .32], [.45, .315], [.56, .285], [.63, .17], [.68, .115], [.8, .125], [.9, .10], [.965, .045]], wid = (t) => { let i = 0; while (i < WK.length - 2 && t > WK[i + 1][0]) i++; const a = WK[i], b = WK[i + 1], k = clamp((t - a[0]) / (b[0] - a[0])), w = lerp(a[1], b[1], k * k * (3 - 2 * k)); return bag ? lerp(w, .29 * Math.pow(Math.max(.02, 1 - Math.pow(Math.abs(t + .015) / 1.03, 7)), .5), .42) : w; };
    const peak = new Map(), top = (t) => { const k = Math.round(t * 200); let h = peak.get(k); if (h === undefined) { h = 0; for (let i = 0; i <= 6; i++) h = Math.max(h, this.bodyTop(t, i * .045, { girth })); peak.set(k, h); } return h; };
    const pin = (t) => { let g = 0; for (const q of ties) g = Math.max(g, Math.exp(-(((t - q) / .045) ** 2))); return g; }, near = (t) => { let g = 0; for (const q of ties) g = Math.max(g, Math.exp(-Math.abs(t - q) / .10)); return g; };
    const at = (t, k, off = 0) => {        // k: -1..1 across, from ground to ground over the top
      const g = pin(t), W = wid(t) * (1 - g * .13), th = k * PI / 2, sv = Math.sin(th), v = W * sv, c = Math.pow(Math.max(0, Math.cos(th)), .62), H = Math.max(top(t), t < -.93 ? .16 * (t + 1.06) / .13 : t > .9 ? .13 : 0);
      const cover = H * c * (bag ? .70 : .56); let h = Math.max(this.bodyTop(t, v * .97, { girth }), cover); h = lerp(h, H * c, bag ? .16 : .05) * (1 - g * .13);
      const f = 1 - Math.abs(2 * lump(t * 5 + v * 9 + sd, v * 13, sd) - 1), f2 = 1 - Math.abs(2 * lump(t * 13 - v * 6 + sd, v * 9 + 3, sd) - 1), rad = Math.sin(k * 21 + sd) * near(t) * (1 - g) * .010, e = c; h += (f * f * f * (bag ? .020 : .017) + f2 * f2 * .010 + rad) * e; if (!bag && v > .05 + .09 * Math.sin(t * 2.2 + sd)) h += .012 * e;
      return [t, Math.max(.002, h + off * c + (Math.abs(k) > .999 ? 0 : .006)), v * (1 + off * 2) + (lump(t * 6 + sd, k * 3, 1) - .5) * .022];
    };
    const base = new THREE.Color(o.col ?? 0xc9bfa8).multiplyScalar(o.gain || 1), blood = new THREE.Color(0x35100a).multiplyScalar(Math.min(1.6, o.gain || 1)), old = new THREE.Color(0x6b4a2c).multiplyScalar(Math.min(1.8, o.gain || 1)), dirt = new THREE.Color(0x3b342a).multiplyScalar(o.gain || 1), spots = bag ? [] : [[.80, .05 + R() * .05, .07 + R() * .05], [.30 + R() * .2, R() * .2 - .1, .14 + R() * .12], [-.1 - R() * .5, R() * .2 - .1, .08 + R() * .1]].slice(0, 2 + (R() < .6));
    B.at(x, y, z, yaw, () => {
      B.clothGrid(mt, nu, nv, (u, v) => at(lerp(T0, T1, u), 1 - 2 * v), { uv: (u, v) => [u * 2.4 + sd, v * .95], colFn: (u, v, p, C) => {
        const n = lump(p.x * 7 + sd, p.y * 9, p.z * 7), low = 1 - sstep(.0, .11, p.y); C.copy(base).multiplyScalar(bag ? .7 + .5 * n + 1.5 * sstep(.13, .27, p.y) * n : .80 + .32 * n); if (bag) { C.lerp(dirt, low * .55 + sstep(.6, .8, n) * .3); return; }
        C.lerp(dirt, low * .55 + sstep(.55, .85, lump(p.x * 4 + sd, 3, p.z * 5)) * .25); for (const [a, b, r] of spots) { const d = Math.hypot(p.x - a, p.z - b) / r + (n - .5) * .9; C.lerp(old, (1 - sstep(.85, 1.35, d)) * .75); C.lerp(blood, 1 - sstep(.45, 1.0, d)); }
      } });
      if (bag) {                             // zip down the middle, piping round the seam, webbing handles, a tag
        const zl = (w, off, m, col, k0) => B.clothGrid(m, 18, 1, (u, v) => { const t = lerp(-.9, .9, u); return at(t, k0 + (.5 - v) * w / Math.max(.1, wid(t)), off); }, { col }); zl(.034, .006, mt, new THREE.Color(0x15171a).getHex(), .1); zl(.011, .009, 'metal', 0xa8a8a0, .1);
        for (const t of [-.5, .42]) for (const s of [-1, 1]) B.clothGrid(mt, 4, 1, (u, v) => { const a = u * PI, q = at(t + (u - .5) * .26, s * .8, .01); return [q[0], q[1] + Math.sin(a) * .02 - .01, q[2] + s * (Math.sin(a) * .045 + (v - .5) * .035)]; }, { col: 0x6b6a5e }); const q = at(.5, -.35, .02); B.box(mt, q[0], q[1], q[2], .11, .004, .07, { col: 0xd8ceb4, tilt: [-.35, .4, 0], flat: 1 });
      } else for (const t of ties) {         // cord pulled tight, with a knot and two loose ends
        B.clothGrid(mt, 1, 12, (u, v) => at(t + (u - .5) * .034 + (lump(v * 5, sd, t) - .5) * .03, .99 - 1.98 * v, .013), { col: 0x4b4030 }); const k = at(t, .12, .02), V = (dx, dy, dz) => new V3(k[0] + dx, k[1] + dy, k[2] + dz); B.geo(mt, this._kn || (this._kn = SphG(.02, 5, 3)), ...k, 0, 0, 0, 1.5, 1, 1, 0x4b4030); const e = at(t + .09, .45, .008), e2 = at(t - .06, .38, .008); B.beam(mt, V(0, 0, 0), new V3(...e), .006, .005, 0x5a4d3a, 3); B.beam(mt, V(0, 0, 0), new V3(...e2), .006, .005, 0x5a4d3a, 3);
      }
    });
  }
  lowFence(x, z, yaw, len) {
    const B = this.B, ti = [.25, .6, .92].map(() => this.rr(-.012, .012));
    B.at(x, 0, z, yaw, () => {
      const n = Math.floor(len / 1.6), sp = len / Math.max(1, n);
      const posts = []; for (let i = 0; i <= n; i++) posts.push([dr(-.05, .05), dr(-.05, .06), dr(-.1, .1), dr(-.03, .03)]);
      const rails = [[], [], []];
      [.25, .6, .92].forEach((y, k) => {
        for (let i = 0; i < n; i++) {
          if (dr() < .07) { rails[k].push(null); continue; }
          rails[k].push([dr() < .1, dr(-.008, .008), dr(-.02, .015), dr(-.02, .02), dr(.7, 1)]);
        }
      });
      const o0 = B.world(0, 0, 0), R = mulberry(Math.floor(Math.abs(o0.x * 137.3 + o0.z * 613.9) * 10) + 71), rr = (a, b) => a + R() * (b - a);
      // Horizontal-grain weathered board helper (2-segment gentle bow so boards look warped/aged, never ruler-straight)
      const board = (cx, cy, cz, bl, bh, bt, col, rz = 0, ry = 0, rx = 0, bow = 0, splL = 0, splR = 0) => {
        const hw = bl / 2, hh = bh / 2, ht = bt / 2, c0 = new THREE.Color(col), u0 = rr(0, .83), v0 = rr(0, 2);
        const du = bh / 1.35 * .9, dv = bl / 1.35;
        const rot = new THREE.Euler(rx, ry, rz), pt = (lx, ly, lz) => {
          const b = bow * (1 - (lx / Math.max(.05, hw)) ** 2);
          const v = new V3(lx, ly, lz + b).applyEuler(rot);
          return [cx + v.x, cy + v.y, cz + v.z];
        };
        const xs = [-hw, 0, hw], ys = [splL ? -hh * .6 : -hh, hh];
        for (let s = 0; s < 2; s++) {
          const x0 = xs[s], x1 = xs[s + 1], ua = v0 + (s * .5) * dv, ub = v0 + ((s + 1) * .5) * dv;
          const y0L = s === 0 && splL ? -hh * .25 : -hh, y1L = s === 0 && splL ? hh * .78 : hh;
          const y0R = s === 1 && splR ? -hh * .4 : -hh, y1R = s === 1 && splR ? hh * .55 : hh;
          const cF = c0.clone().multiplyScalar(s ? .94 : 1).getHex(), cB = c0.clone().multiplyScalar(.78).getHex();
          const cT = c0.clone().multiplyScalar(1.06).getHex(), cU = c0.clone().multiplyScalar(.64).getHex();
          // Front (+Z) & Back (-Z) with grain running horizontally along v
          B.quad('wood', pt(x0, y0L, ht), pt(x1, y0R, ht), pt(x1, y1R, ht), pt(x0, y1L, ht), cF, [[u0, ua], [u0, ub], [u0 + du, ub], [u0 + du, ua]]);
          B.quad('wood', pt(x1, y0R, -ht), pt(x0, y0L, -ht), pt(x0, y1L, -ht), pt(x1, y1R, -ht), cB, [[u0, ub], [u0, ua], [u0 + du, ua], [u0 + du, ub]]);
          // Top & Bottom
          B.quad('wood', pt(x0, y1L, ht), pt(x1, y1R, ht), pt(x1, y1R, -ht), pt(x0, y1L, -ht), cT, [[u0, ua], [u0, ub], [u0 + .06, ub], [u0 + .06, ua]]);
          B.quad('wood', pt(x1, y0R, ht), pt(x0, y0L, ht), pt(x0, y0L, -ht), pt(x1, y0R, -ht), cU, [[u0, ub], [u0, ua], [u0 + .06, ua], [u0 + .06, ub]]);
          if (s === 0) B.quad('wood', pt(x0, y0L, -ht), pt(x0, y0L, ht), pt(x0, y1L, ht), pt(x0, y1L, -ht), splL ? 0xa39580 : cU);
          if (s === 1) B.quad('wood', pt(x1, y0R, ht), pt(x1, y0R, -ht), pt(x1, y1R, -ht), pt(x1, y1R, ht), splR ? 0xa39580 : cU);
        }
      };
      // Posts: uneven heights, cracked/broken splintered tops, leaning angles, damp dark soil bases
      for (let i = 0; i <= n; i++) {
        const [ln, dh, ry, rz] = posts[i], px = -len / 2 + i * sp;
        const broken = R() < .16, pw = .10 + rr(-.008, .022), pd = .10 + rr(-.008, .022);
        const h = broken ? rr(.74, .98) : 1.18 + dh + rr(-.06, .14);
        const leanX = ln * 1.45 + (broken ? rr(-.08, .08) : rr(-.03, .03));
        const leanZ = rz * 1.65 + (broken ? rr(-.07, .07) : rr(-.025, .025));
        const pCol = new THREE.Color(0xb2a89a).multiplyScalar(rr(.78, 1.16)).getHex();
        B.box('wood', px, -.10, 0, pw, h + .1, pd, { tilt: [leanX, ry, leanZ], col: pCol, bevel: .012 });
        // Damp darkened rotting soil collar at ground contact
        B.box('wood', px, -.02, 0, pw + .012, .22 + rr(0, .08), pd + .012, { tilt: [leanX, ry, leanZ], col: 0x3f3830, bevel: .008 });
        // Weathering cap or jagged splintered stub at top
        if (broken) {
          for (let s = 0; s < 2; s++) B.box('wood', px + rr(-.025, .025), h - .02, rr(-.02, .02), pw * .42, rr(.09, .18), pd * .38, { tilt: [leanX + rr(-.18, .18), ry + rr(-.4, .4), leanZ + rr(-.22, .22)], col: 0xa19481, bevel: .003 });
        } else if (R() < .55) {
          B.box('wood', px + leanZ * -h * .4, h, leanX * h * .4, pw + .024, .036, pd + .024, { tilt: [leanX + rr(-.04, .04), ry, leanZ + rr(-.04, .04)], col: new THREE.Color(0x7c7468).multiplyScalar(rr(.85, 1.1)).getHex(), bevel: .008 });
        }
      }
      // Horizontal rails: uneven weathered planks, warped bows, broken dangling boards, rusty nails & fallen debris
      [.25, .6, .92].forEach((y, k) => {
        for (let i = 0; i < n; i++) {
          const rf = rails[k][i], cx = -len / 2 + (i + .5) * sp;
          if (!rf) {
            // Leftover bent rusty nails where a missing plank tore off
            if (R() < .65) for (const s of [-1, 1]) B.cyl('metal', -len / 2 + (i + (s < 0 ? 0 : 1)) * sp, y + rr(-.02, .02), .068, .007, .005, .045, 0x4b3324, 4, PI / 2 + rr(-.25, .25));
            continue;
          }
          const [br, dz, dh, drz, sc] = rf;
          const bh = .135 + dh + rr(-.015, .022), bt = rr(.024, .038), tiltZ = ti[k] + drz * 1.45 + rr(-.02, .02);
          const col = new THREE.Color(0xbeb4a5).multiplyScalar(sc * rr(.74, 1.18)).getHex();
          if (br) {
            // Snapped board: short stub on left post + dangling broken half tilted down toward ground
            const l1 = sp * rr(.28, .44), l2 = sp * rr(.42, .56);
            board(cx - sp * .5 + l1 * .5 - .02, y + rr(-.02, .02), .068 + dz, l1, bh, bt, col, tiltZ + rr(-.05, .04), rr(-.02, .02), 0, rr(-.012, .012), 0, 1);
            const drop = k === 0 ? -.12 : -.22, ang = (k === 0 ? -.22 : -.46) + rr(-.12, .08);
            board(cx + sp * .5 - l2 * .5 + .01, Math.max(.14, y + drop), .078 + dz, l2, bh * .94, bt, new THREE.Color(col).multiplyScalar(.88).getHex(), ang, rr(-.06, .06), rr(-.05, .05), rr(-.016, .016), 1, 0);
          } else {
            const ov = rr(.02, .11) * (R() < .5 ? 1 : .4);
            board(cx + rr(-.03, .03), y + rr(-.03, .03), .068 + dz, sp + ov, bh, bt, col, tiltZ, rr(-.025, .025), rr(-.02, .02), rr(-.024, .024), 0, 0);
            // Nail heads at both post contacts
            for (const s of [-1, 1]) for (const ny of [-.032, .032]) B.box('metal', -len / 2 + (i + (s < 0 ? 0 : 1)) * sp, y + ny, .088 + dz, .016, .016, .012, { col: 0x3b2c22, flat: 1 });
          }
          // Occasional fallen weathered plank fragment on the ground beneath a damaged rail
          if (br && R() < .6) board(cx + rr(-.25, .25), .022, .24 + rr(.04, .22), rr(.55, .95), rr(.11, .14), .028, new THREE.Color(0x7c7266).multiplyScalar(rr(.75, 1)).getHex(), rr(-.02, .02), rr(-.4, .4), PI / 2 + rr(-.06, .06), rr(-.01, .01), 1, 0);
        }
      });
      // Occasional scavenged diagonal brace plank across one bay
      for (let i = 0; i < n; i++) if (R() < .18) {
        const cx = -len / 2 + (i + .5) * sp, dir = R() < .5 ? 1 : -1;
        board(cx, .58, .095, Math.hypot(sp * .92, .68), .105, .026, new THREE.Color(0x8a8072).multiplyScalar(rr(.8, 1.05)).getHex(), dir * Math.atan2(.68, sp * .92), 0, 0, rr(-.01, .01), 0, 0);
      }
      B.solid(0, 0, 0, len, 1.05, .16, { mat: 'wood', see: 1, cam: 1 });
    });
  }
  sheetFence(x, z, yaw, len) { const B = this.B; B.at(x, 0, z, yaw, () => { const n = Math.max(1, Math.round(len / 2)); for (let i = 0; i < n; i++) { const h = 2.45 + this.rr(-.12, .12), c = this.rp([0x65695e, 0x62665e, 0x6b6b60]), t = this.rr(-.03, .03), sd = dr(60); B.sheet('corrugated', -len / 2 + (i + .5) * len / n, 0, 0, len / n + .04, h, { col: c, back: true, pitch: .15, amp: .028, rows: 5, bend: (u, v) => t * v * h + (lump(u * 3 + sd, v * 3, sd) - .5) * .09, jag: (u) => -Math.max(0, lump(u * 5 + sd, 1, 2) - .72) * .9 }); } for (let i = 0; i <= n; i++) B.box('metal', -len / 2 + i * len / n, 0, -.06, .07, 2.6, .07, { col: 0x5a5650 }); for (const y of [.5, 1.9]) B.box('metal', 0, y, -.06, len, .06, .04, { col: 0x5a5650, bottom: true }); B.solid(0, 0, 0, len, 2.5, .16, { mat: 'metal', novault: 1 }); }); }
  wire(x, y, z, len, yaw = 0) { const g = new THREE.TorusGeometry(.24, .012, 3, 10); this.B.at(x, y, z, yaw, () => { for (let i = 0; i < len / .3; i++) this.B.geo('metal', g, -len / 2 + i * .3, .2, 0, this.rr(-.3, .3), PI / 2 + this.rr(-.35, .35), 0, 1, 1, 1, 0x8f8b82); }); }
  tree(x, z, s = 1) {
    const B = this.B, r0x = this.rr(-.1, .1), r0z = this.rr(-.1, .1);
    for (let i = 0; i < 264; i++) this.r(); // preserve exact RNG stream of the original recursive grow(n=4)
    const o0 = B.world(x, 0, z), R = mulberry(Math.floor(Math.abs(o0.x * 193.7 + o0.z * 709.3) * 10) + 17), rr = (a, b) => a + R() * (b - a);
    const sd = rr(0, 50), barkDark = new THREE.Color(0x3e372f), barkMid = new THREE.Color(0x6b5f54), barkPale = new THREE.Color(0x9a8e7f), moss = new THREE.Color(0x3b422d);
    const barkCol = (t0, t1) => (t, a, p, C) => {
      const tt = lerp(t0, t1, t), n = lump(p.x * 3.1 + sd, p.y * 2.2, p.z * 3.1);
      C.copy(barkDark).lerp(barkMid, sstep(.05, .48, tt) * (.65 + .35 * n)).lerp(barkPale, sstep(.45, 1, tt) * (.55 + .45 * n));
      if (p.y < .75 * s) { const m = (1 - sstep(.0, .75 * s, p.y)) * sstep(.42, .8, n); C.lerp(moss, m * .45); C.multiplyScalar(lerp(.62, 1, sstep(-.02, .45 * s, p.y))); }
      C.multiplyScalar(.82 + .34 * n);
    };
    const barkDisp = (amp, freq) => (a, t, p) => 1 + (Math.sin(a * freq + p.y * 1.4 + sd) * .5 + (lump(p.x * 4.5 + sd, p.y * 3.2, p.z * 4.5) - .5)) * amp * (1 - t * .35);
    // Low soil/root-heave collar grounding the trunk into pavement or dirt
    const mr = .72 * s;
    B.clothGrid('dirt', 10, 2, (u, v) => {
      const a = u * TAU, rad = lerp(.19 * s, mr * (.84 + .28 * lump(Math.cos(a) * 1.8 + sd, 1, Math.sin(a) * 1.8)), v);
      const h = (1 - v * v) * .11 * s - v * .025;
      return [x + Math.cos(a) * rad, h, z + Math.sin(a) * rad];
    }, { flip: true, colFn: (u, v, p, C) => { C.set(0x4b4238).multiplyScalar(lerp(.62, .95, v) * (.85 + .25 * lump(p.x * 5, 2, p.z * 5))); } });
    // Curved, gnarled, fluted trunk tapering smoothly from flared root base to crown fork
    const trunkH = rr(2.25, 2.85) * s, bendX = r0x * 2.2 + rr(-.28, .28), bendZ = r0z * 2.2 + rr(-.28, .28), twist = rr(-.4, .4);
    const tPts = [], tRads = [], tn = 8;
    for (let i = 0; i <= tn; i++) {
      const t = i / tn, y = lerp(-.06, trunkH, t);
      const cx = bendX * Math.pow(t, 1.35) + Math.sin(t * PI * 1.1 + sd) * .12 * s * t;
      const cz = bendZ * Math.pow(t, 1.35) + Math.cos(t * PI * .9 + sd) * .10 * s * t;
      tPts.push(new V3(x + cx, y, z + cz));
      const flare = Math.pow(Math.max(0, 1 - t * 3.4), 2.1) * .13 * s;
      tRads.push(lerp(.235 * s, .13 * s, Math.pow(t, .85)) + flare);
    }
    const trunkAt = (t) => {
      const ft = clamp(t) * tn, i = Math.min(tn - 1, Math.floor(ft)), f = ft - i;
      return [tPts[i].clone().lerp(tPts[i + 1], f), lerp(tRads[i], tRads[i + 1], f)];
    };
    B.tube('wood', tPts, tRads, 9, barkCol(0, .42), { uScale: 2, vScale: .75, uOff: rr(0, 1), disp: (a, t, p) => {
      const fl = Math.pow(Math.max(0, 1 - t * 3.2), 1.6) * .22 * Math.sin(a * 5 + sd);
      return 1 + fl + (Math.sin(a * 6 + t * twist * 6 + sd) * .055 + (lump(p.x * 3.6 + sd, p.y * 2.4, p.z * 3.6) - .5) * .12);
    }, capEnd: false });
    // Exposed buttress roots arching smoothly out of the lower trunk into the ground
    const nRoots = 5 + Math.floor(R() * 2);
    for (let i = 0; i < nRoots; i++) {
      const a = i / nRoots * TAU + rr(-.32, .32), rlen = rr(.62, 1.18) * s, rh = rr(.36, .66) * s;
      const [base, br] = trunkAt(rh / trunkH), pts = [], rads = [];
      for (let j = 0; j <= 4; j++) {
        const t = j / 4, d = lerp(br * .45, rlen, t), curve = Math.sin(t * PI) * rr(-.10, .10) * s;
        const dx = Math.cos(a) * d - Math.sin(a) * curve, dz = Math.sin(a) * d + Math.cos(a) * curve;
        const ry = t < .65 ? rh * Math.pow(1 - t / .65, 1.45) + Math.sin(t * PI) * .06 * s : lerp(.025, -.07, (t - .65) / .35);
        pts.push(new V3(base.x + dx, ry, base.z + dz));
        rads.push(lerp(rr(.075, .105) * s, .022 * s, Math.pow(t, .8)));
      }
      B.tube('wood', pts, rads, 5, barkCol(0, .16), { uScale: .7, vScale: .9, disp: barkDisp(.14, 4) });
    }
    // Lower dead broken stubs jutting off the trunk
    for (let i = 0, ns = 2 + Math.floor(R() * 2); i < ns; i++) {
      const t = rr(.32, .62), [sp0, sr] = trunkAt(t), a = rr(0, TAU), slen = rr(.22, .52) * s;
      const dir = new V3(Math.cos(a) * .9, rr(.12, .48), Math.sin(a) * .9).normalize();
      const sPts = [sp0.clone().addScaledVector(dir, sr * .4), sp0.clone().addScaledVector(dir, slen * .55).add(new V3(0, rr(-.03, .05), 0)), sp0.clone().addScaledVector(dir, slen)];
      B.tube('wood', sPts, [sr * .42, sr * .28, sr * .19], 5, barkCol(.2, .55), { uScale: .7, vScale: 1, disp: barkDisp(.12, 3), capEnd: true, capCol: 0xb0a088, capLen: .55 });
    }
    // Recursive curved deadwood limb builder (wide gnarled oak/elm sweep, staggered sub-branches, jagged broken stubs)
    const limb = (start, dir, len, r0, depth, tBase) => {
      const segs = depth >= 3 ? 5 : depth === 2 ? 4 : depth === 1 ? 3 : 2;
      const radSeg = depth >= 3 ? 6 : depth === 2 ? 5 : depth === 1 ? 4 : 3;
      const broken = (depth === 3 && R() < .20) || (depth === 2 && R() < .26) || (depth === 1 && R() < .24);
      const actualLen = broken ? len * rr(.32, .58) : len;
      const pts = [start.clone()], rads = [r0], d = dir.clone().normalize();
      // Bend outward horizontally first, then gently elbow upward at tips (never straight broomstick fans!)
      const curl = new V3(rr(-.42, .42), depth >= 2 ? rr(-.14, .16) : rr(-.04, .28), rr(-.42, .42));
      for (let i = 1; i <= segs; i++) {
        const t = i / segs;
        const elbow = (depth >= 2 && i === 2) ? new V3(rr(-.35, .35), rr(-.18, .22), rr(-.35, .35)) : new V3(0, 0, 0);
        d.addScaledVector(curl, .32).add(elbow).add(new V3(rr(-.18, .18), t > .6 ? rr(.02, .22) : rr(-.10, .12), rr(-.18, .18))).normalize();
        pts.push(pts[i - 1].clone().addScaledVector(d, actualLen / segs));
        rads.push(r0 * lerp(1, broken ? .62 : .38, Math.pow(t, .82)));
      }
      const tEnd = Math.min(1, tBase + .22);
      B.tube('wood', pts, rads, radSeg, barkCol(tBase, tEnd), { uScale: depth >= 2 ? 1.1 : .6, vScale: .9, disp: barkDisp(depth >= 2 ? .14 : .08, 4), capEnd: broken, capCol: 0xb0a088, capLen: .5 });
      if (broken || depth <= 0) return;
      // Staggered side sub-branches along the parent curve with wide asymmetric fork angles
      const nSub = depth === 3 ? 2 + (R() < .65 ? 1 : 0) : depth === 2 ? 2 + (R() < .45 ? 1 : 0) : 2;
      for (let i = 0; i < nSub; i++) {
        const pIdx = i === nSub - 1 ? segs : Math.max(1, Math.min(segs - 1, Math.floor(lerp(1, segs, (i + .4) / nSub))));
        const pBase = pts[pIdx], pRad = rads[pIdx] * rr(.60, .78);
        const side = new V3().subVectors(pts[Math.min(segs, pIdx + 1)], pts[Math.max(0, pIdx - 1)]).normalize();
        const yawOff = (i % 2 ? 1 : -1) * rr(.58, 1.28) + rr(-.28, .28);
        const nd = side.clone().applyAxisAngle(new V3(0, 1, 0), yawOff);
        nd.y = clamp(nd.y + rr(-.12, .38), -.26, .84); nd.normalize();
        limb(pBase, nd, len * rr(.58, .78), pRad, depth - 1, lerp(tBase, tEnd, pIdx / segs));
      }
    };
    // 4–5 wide asymmetric primary boughs emerging at staggered heights on the upper half of the trunk
    const nMain = 4 + (R() < .65 ? 1 : 0), aOff = rr(0, TAU);
    for (let i = 0; i < nMain; i++) {
      const isLeader = i === nMain - 1;
      const th = isLeader ? .98 : lerp(.56, .92, i / (nMain - 1)) + rr(-.05, .05);
      const [bp, br] = trunkAt(th), a = aOff + i / nMain * TAU + rr(-.45, .45);
      const spread = isLeader ? rr(.24, .52) : rr(.72, 1.12);
      const bd = new V3(Math.cos(a) * spread, isLeader ? rr(.74, .96) : rr(.28, .62), Math.sin(a) * spread).normalize();
      limb(bp, bd, (isLeader ? rr(2.1, 2.7) : rr(2.2, 3.15)) * s, br * (isLeader ? rr(.78, .92) : rr(.62, .80)), 3, .36);
    }
    // 2–3 fallen dead twigs resting near the roots
    for (let i = 0, nf = 2 + Math.floor(R() * 2); i < nf; i++) {
      const a = rr(0, TAU), dist = rr(.52, 1.25) * s, fx = x + Math.cos(a) * dist, fz = z + Math.sin(a) * dist, fa = rr(0, TAU), fl = rr(.35, .78) * s;
      const fPts = [new V3(fx, .022, fz), new V3(fx + Math.cos(fa) * fl * .5, .028 + rr(0, .02), fz + Math.sin(fa) * fl * .5), new V3(fx + Math.cos(fa + .28) * fl, .016, fz + Math.sin(fa + .28) * fl)];
      B.tube('wood', fPts, [.026 * s, .019 * s, .010 * s], 4, barkCol(.1, .35), { uScale: .5, vScale: 1 });
    }
    B.solid(x, 0, z, .34, 3, .34, { mat: 'wood', see: 1, cam: 1, nonav: 1, novault: 1 });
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
  pole(x, z) {
    const B = this.B, R = this._bRng(x * 41.7 + z * 83.3);
    const t0 = dr(-.03, .03), t1 = dr(-.03, .03), hasTx = dr() < .6;
    const lxTilt = (R() - .5) * .065, lzTilt = (R() - .5) * .075;
    const wood = 0x766b5f, darkWood = 0x62584d, iron = 0x45423d, rust = 0x5c3e2b, porcel = 0x7f9c98;
    const eul = new THREE.Euler(lxTilt, 0, lzTilt);
    B.stack.push([B.m.clone(), B.yaw]);
    B.m.multiply(new THREE.Matrix4().makeTranslation(x, 0, z)).multiply(new THREE.Matrix4().makeRotationFromEuler(eul));
    try {
      // Tapered creosote timber pole with darker damp-rot base sleeve & metal cap
      B.lathe('wood', 0, 0, 0, [[.175, -.12], [.165, .65], [.148, 3.0], [.128, 6.4], [.110, 8.72], [.082, 8.82], [0, 8.88]], 12, wood, x + z);
      B.cyl('wood', 0, .38, 0, .178, .168, .85, 0x3b352f, 10);
      B.cyl('metal', 0, 8.82, 0, .105, .075, .08, iron, 8);
      // Weatherhead conduit pipe & metal strap bands running down one side
      B.beam('metal', new V3(-.165, .0, .02), new V3(-.125, 7.65, .02), .024, .024, 0x575955, 6);
      for (const hy of [1.2, 3.2, 5.2, 6.8]) B.cyl('metal', 0, hy, 0, .155 - hy * .005, .155 - hy * .005, .035, iron, 10);
      // Dual crossarms with steel mounting plates, bolt heads, V-braces & ribbed porcelain bell insulators
      const arms = [[8.0, 2.32, t0, [-.44, -.20, .20, .44]], [7.35, 1.68, t1, [-.42, -.18, .18, .42]]];
      for (const [h, l, tilt, insOff] of arms) {
        B.box('wood', .135, h, 0, .115, .145, l, { col: darkWood, bottom: true, tilt: [tilt, 0, 0], bevel: .012 });
        // Steel saddle collar & through-bolt washers
        B.box('metal', .065, h - .015, 0, .032, .175, .24, { col: iron, flat: 1, bottom: true });
        B.box('metal', .20, h + .035, 0, .016, .08, .08, { col: rust, flat: 1 });
        // Double flat-iron V-braces anchoring crossarm down to pole
        for (const o of [-1, 1]) {
          B.beam('metal', new V3(.13, h - .52, 0), new V3(.135, h + .04, o * (l * .32)), .015, .015, iron, 4);
        }
        // Ribbed porcelain bell insulators on raised steel pins
        for (const o of insOff) {
          const iz = o * l, iy = h + .14 + iz * tilt;
          B.cyl('metal', .135, iy + .045, iz, .014, .012, .10, rust, 6);
          B.lathe('glass', .135, iy + .07, iz, [[.020, 0], [.056, .018], [.032, .042], [.058, .064], [.034, .090], [.048, .115], [.018, .142]], 9, porcel);
        }
      }
      // Detailed pole-mounted distribution transformer with cooling fins, hanger brackets & HV bushings
      if (hasTx) {
        B.lathe('metal', -.34, 6.08, 0, [[0, 0], [.22, .02], [.25, .10], [.25, .76], [.265, .79], [.23, .83], [.08, .86]], 14, 0x5c6260);
        // Cooling fins around drum perimeter
        for (let k = 0; k < 6; k++) {
          const fa = k * TAU / 6 + .3;
          B.box('metal', -.34 + Math.cos(fa) * .255, 6.22, Math.sin(fa) * .255, .045, .52, .022, { col: 0x4b504e, flat: 1, tilt: [0, -fa, 0], bottom: true });
        }
        // Steel mounting hanger brackets tying drum to pole
        for (const hy of [6.22, 6.72]) B.box('metal', -.16, hy, 0, .24, .055, .12, { col: iron, flat: 1, bottom: true });
        // Twin angled porcelain high-voltage bushings + lead wires arcing up to lower crossarm
        for (const o of [-.10, .10]) {
          B.lathe('glass', -.34 + o * .6, 6.90, o, [[.032, 0], [.048, .035], [.026, .07], [.046, .105], [.022, .145], [.012, .19]], 8, porcel);
          B.tube('rubber', [new V3(-.34 + o * .6, 7.09, o), new V3(-.14, 7.26, o * 2.2), new V3(.135, 7.42, o * 3.1)], [.010, .010, .010], 4);
        }
        // Small weathered yellow hazard placard
        B.box('metal', -.34, 6.40, .255, .13, .13, .012, { col: 0xbfa03c, flat: 1 });
      }
      // Staggered iron climbing foot pegs with turned-up stop tips
      for (let i = 0; i < 8; i++) {
        const s = i % 2 ? 1 : -1, py = 2.0 + i * .56;
        B.beam('metal', new V3(0, py, s * .10), new V3(0, py, s * .31), .012, .010, iron, 5);
        B.beam('metal', new V3(0, py, s * .31), new V3(0, py + .04, s * .32), .010, .009, iron, 4);
      }
      // Tattered weathered flyers stapled around eye level
      B.box('cloth', 0, 1.42, .165, .26, .36, .008, { col: 0xb0a486, flat: 1, tilt: [.02, 0, (R() - .5) * .08] });
      B.box('cloth', .145, 1.62, .02, .008, .22, .18, { col: 0x8f8a7a, flat: 1, tilt: [(R() - .5) * .1, 0, -.03] });
    } finally {
      [B.m, B.yaw] = B.stack.pop();
    }
    B.solid(x, 0, z, .28, 8, .28, { mat: 'wood', see: 1, cam: 1, nonav: 1, novault: 1 });
    return new V3(.135, 8.15, 0).applyEuler(eul).add(new V3(x, 0, z));
  }
  cable(a, b, sag) {
    const segs = 12, pts = [], rads = [];
    const span = a.distanceTo(b), sway = ((Math.sin(a.x * .3 + a.z * .7) * .5) * Math.min(.22, span * .012));
    for (let i = 0; i <= segs; i++) {
      const t = i / segs, s = Math.sin(t * PI);
      const q = a.clone().lerp(b, t);
      q.y -= s * sag;
      q.x += s * sway;
      pts.push(q);
      rads.push(.022);
    }
    this.B.tube('rubber', pts, rads, 4, (_t, _a, _p, C) => C.setHex(0x1f2022));
    // Occasional frayed dangling drop wire for eerie storm-damaged utility line silhouette
    if (span > 10 && Math.sin(a.z * 1.9 + b.x * .7) > .55) {
      const k = 3 + Math.floor(Math.abs(Math.sin(a.z * 3.1)) * 5);
      const p0 = pts[k], dropLen = .9 + Math.abs(Math.sin(a.z)) * .9;
      this.B.tube('rubber', [p0.clone(), p0.clone().add(new V3(.08, -dropLen * .45, .06)), p0.clone().add(new V3(-.06, -dropLen, .14))], [.014, .012, .009], 3, (_t, _a, _p, C) => C.setHex(0x262626));
    }
  }
  tent(x, z, yaw, w = 4, d = 5) {
    const B = this.B; B.at(x, 0, z, yaw, () => {
      const o0 = B.world(0, 0, 0), R = mulberry(Math.floor(Math.abs(o0.x * 89.3 + o0.z * 431.7) * 10) + 23), rr = (a, b) => a + R() * (b - a);
      const sd = rr(0, 50), hw = w / 2, hd = d / 2, eaveY = 2.04, peakY = 2.74, ovX = .16, ovZ = .18;
      const baseC = new THREE.Color([0x7c806c, 0x737360, 0x837c69, 0x676d5f][Math.floor(R() * 4)]), mudC = new THREE.Color(0x3a3228), dampC = new THREE.Color(0x3d3c32), paleC = new THREE.Color(0xa6a492), rustC = new THREE.Color(0x5d4430);
      const steel = 0x666860, steelDark = 0x4b4840, ropeCol = 0x9c8e70;
      const tornSide = R() < .5 ? -1 : 1, tornZ = rr(.15, .75);
      // 1. Steel marquee frame: corner poles w/ footplates & knuckles, eave rails, ridge pole, A-frame rafters & wind braces
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const px = sx * hw, pz = sz * hd;
        B.cyl('metal', px, 1.03, pz, .032, .030, 2.06, steel, 7);
        B.cyl('metal', px, .016, pz, .09, .095, .032, steelDark, 8);
        B.cyl('metal', px, 1.06, pz, .038, .038, .12, steelDark, 6);
        B.cyl('metal', px, eaveY, pz, .042, .042, .11, steelDark, 6);
        B.solid(px, 0, pz, .12, 2.1, .12, { cam: 1, see: 1, nonav: 1, novault: 1 });
      }
      // Eave rails, back tie bar, full ridge pole & 3 A-frame rafters
      for (const sx of [-1, 1]) B.beam('metal', new V3(sx * hw, eaveY, -hd - .12), new V3(sx * hw, eaveY, hd + .12), .024, .024, steel, 6);
      B.beam('metal', new V3(-hw, eaveY, -hd), new V3(hw, eaveY, -hd), .022, .022, steel, 6);
      B.beam('metal', new V3(0, peakY, -hd - ovZ), new V3(0, peakY, hd + ovZ), .028, .028, steel, 6);
      for (const rz of [-hd, 0, hd]) {
        for (const sx of [-1, 1]) B.beam('metal', new V3(sx * hw, eaveY, rz), new V3(0, peakY, rz), .024, .022, steel, 6);
        if (rz < hd) B.beam('metal', new V3(-hw * .62, eaveY + (peakY - eaveY) * .38, rz), new V3(hw * .62, eaveY + (peakY - eaveY) * .38, rz), .016, .016, steelDark, 5);
      }
      // Back corner diagonal braces
      B.beam('metal', new V3(-hw, 1.45, -hd), new V3(-hw + .55, eaveY, -hd), .014, .014, steelDark, 5);
      B.beam('metal', new V3(hw, 1.45, -hd), new V3(hw - .55, eaveY, -hd), .014, .014, steelDark, 5);
      // 2. Sagging, creased, weathered, torn canvas roof (high-res smooth clothGrid)
      const roofY = (u, v) => {
        const ax = Math.abs(u * 2 - 1), bay = Math.sin(v * PI * 2);
        const sagSlope = Math.sin(ax * PI) * (.13 + .05 * Math.sin(v * PI * 2) ** 2);
        const sagRidge = Math.abs(bay) * .055 * (1 - ax * .4);
        const wrinkle = (lump(u * 9 + sd, v * 11, sd) - .5) * .065 + Math.sin(u * 24 + v * 14 + sd) * .014 * Math.sin(ax * PI);
        const cornerSag = Math.pow(ax, 3) * (1 - Math.abs(bay)) * .03;
        return lerp(peakY + .025, eaveY + .01, ax) - sagSlope - sagRidge + wrinkle - cornerSag;
      };
      B.clothGrid('cloth', 18, 18, (u, v) => {
        const xx = lerp(-hw - ovX, hw + ovX, u), zz = lerp(-hd - ovZ, hd + ovZ, v);
        let yy = roofY(u, v);
        // Subtle torn flap droop near tear edge
        const s = u * 2 - 1;
        if (Math.sign(s) === tornSide && Math.abs(s) > .76 && Math.abs(v - tornZ) < .16) yy -= (Math.abs(s) - .76) * .45;
        return [xx, yy, zz];
      }, {
        uv: (u, v) => [u * w / .8, v * d / .8],
        skip: (i, j, u, v) => {
          const s = u * 2 - 1, distT = Math.hypot((Math.abs(s) - .94) * 1.4, (v - tornZ) * 2.1);
          return Math.sign(s) === tornSide && Math.abs(s) > .78 && distT < .24 + lump(u * 14 + sd, 3, v * 14) * .09;
        },
        colFn: (u, v, p, C) => {
          const ax = Math.abs(u * 2 - 1), bay = Math.abs(Math.sin(v * PI * 2));
          const n = lump(p.x * 1.7 + sd, p.z * 1.7, 4), n2 = lump(p.x * 4.5, p.z * 4.5 + sd, 9);
          C.copy(baseC).lerp(paleC, (1 - sstep(.0, .28, ax)) * .28 * (.6 + .4 * n));
          C.lerp(dampC, sstep(.32, .85, Math.sin(ax * PI) * bay * .9 + n * .45) * .48);
          C.lerp(mudC, sstep(.84, 1, ax) * (.35 + .45 * n2));
          // Faint rust streak along center/end rafters
          const nearR = Math.min(Math.abs(p.z), Math.abs(Math.abs(p.z) - hd));
          if (nearR < .12) C.lerp(rustC, (1 - nearR / .12) * .28 * n2);
          C.multiplyScalar(.82 + .32 * n);
        }
      });
      // Hanging scalloped side eave valances (fluttering torn drip flaps along both eaves)
      for (const sx of [-1, 1]) {
        B.clothGrid('cloth', 14, 3, (u, v) => {
          const zz = lerp(-hd - ovZ, hd + ovZ, u);
          const edgeY = roofY(sx < 0 ? 0 : 1, u);
          const drop = (.22 + .06 * Math.sin(u * PI * 6 + sd) + (lump(u * 9 + sd, sx, 5) - .5) * .07) * v;
          const curl = Math.sin(u * 13 + v * 3 + sd) * .035 * v + sx * .02 * v;
          return [sx * (hw + ovX) + curl, edgeY - drop, zz];
        }, {
          uv: (u, v) => [u * d / .8, v * .35],
          skip: (i, j, u, v) => sx === tornSide && Math.abs(u - tornZ) < .09 && v > .35,
          colFn: (u, v, p, C) => {
            const n = lump(p.z * 3 + sd, p.y * 4, sx);
            C.copy(baseC).lerp(mudC, v * (.45 + .35 * n));
            // Muted faded triage stripe along valance center
            if (v > .28 && v < .68 && u > .32 && u < .68) C.lerp(new THREE.Color(0x5b342c), .32 * (1 - n * .4));
            C.multiplyScalar(.76 + .28 * n);
          }
        });
      }
      // Front rolled-up gable valance bundle tied beneath the front ridge (keeps doorway clear & readable!)
      B.tube('cloth', [new V3(-hw * .88, eaveY - .02, hd + .09), new V3(0, eaveY + .03, hd + .12), new V3(hw * .88, eaveY - .02, hd + .09)], [.085, .105, .085], 7, (t, a, p, C) => {
        C.copy(baseC).multiplyScalar(.68 + .25 * Math.sin(a * 2 + p.x * 5));
      }, { uScale: 2, vScale: 1.5 });
      for (const tx of [-hw * .55, 0, hw * .55]) B.cyl('rubber', tx, eaveY + .01, hd + .10, .098, .098, .03, 0x3b342a, 8, 0, PI / 2);
      // 3. Back gable triangle + draped back & left canvas walls (aligned with colliders, overlapped to seal eave gaps!)
      B.clothGrid('cloth', 12, 4, (u, v) => {
        const s = u * 2 - 1, topY = roofY(u, 0) + .02;
        const yy = lerp(eaveY - .14, topY, v), fold = Math.sin(u * 19 + sd) * .025 * (1 - v);
        return [s * (hw + .04), yy, -hd - .015 + fold];
      }, {
        uv: (u, v) => [u * w / .8, v * .9],
        colFn: (u, v, p, C) => { const n = lump(p.x * 2.5 + sd, p.y * 2.5, 2); C.copy(baseC).lerp(dampC, (1 - v) * .35).multiplyScalar(.76 + .28 * n); }
      });
      // Left wall (-hw) & Back wall (-hd): rippling canvas with muddy pooling skirt & tie straps
      B.clothGrid('cloth', 14, 10, (u, v) => {
        const zz = lerp(-hd - .03, hd + .03, u), yy = lerp(.0, eaveY + .11, v);
        const billow = Math.sin(u * PI) * Math.sin(v * PI) * .06 + Math.sin(u * 15 + v * 3 + sd) * .028;
        const skirt = Math.pow(Math.max(0, 1 - v * 5), 2) * .08;
        return [-hw - .02 - billow - skirt, yy, zz];
      }, {
        uv: (u, v) => [u * d / .8, v * eaveY / .8],
        colFn: (u, v, p, C) => {
          const n = lump(p.z * 2.1 + sd, p.y * 2.3, 6), mud = Math.pow(1 - clamp(v / .38), 1.6) * (.55 + .45 * n);
          C.copy(baseC).lerp(mudC, mud * .85).lerp(dampC, sstep(.55, .95, n) * .32).multiplyScalar(lerp(.68, .96, v) * (.86 + .22 * n));
        }
      });
      B.clothGrid('cloth', 14, 10, (u, v) => {
        const xx = lerp(-hw - .03, hw + .03, u), yy = lerp(.0, eaveY + .11, v);
        const billow = Math.sin(u * PI) * Math.sin(v * PI) * .055 + Math.sin(u * 14 + v * 3 + sd + 2) * .026;
        const skirt = Math.pow(Math.max(0, 1 - v * 5), 2) * .07;
        return [xx, yy, -hd - .02 - billow - skirt];
      }, {
        uv: (u, v) => [u * w / .8, v * eaveY / .8],
        colFn: (u, v, p, C) => {
          const n = lump(p.x * 2.1 + sd, p.y * 2.3, 8), mud = Math.pow(1 - clamp(v / .38), 1.6) * (.55 + .45 * n);
          C.copy(baseC).lerp(mudC, mud * .85).lerp(dampC, sstep(.55, .95, n) * .32).multiplyScalar(lerp(.68, .96, v) * (.86 + .22 * n));
        }
      });
      // Tie straps around left/back corner poles
      for (const ty of [.45, 1.05, 1.65]) for (const [px, pz] of [[-hw, -hd], [-hw, hd], [hw, -hd]]) B.cyl('rubber', px, ty, pz, .042, .042, .025, 0x2f2a22, 6);
      // Partially torn hanging curtain strip at front-left entrance corner
      B.clothGrid('cloth', 5, 8, (u, v) => {
        const w0 = .68 * (1 - v * .32), xx = -hw + u * w0 + Math.sin(v * 5 + sd) * .045 * (1 - v);
        const yy = lerp(.10, eaveY + .02, v), zz = hd + .035 + Math.sin(u * 6 + v * 4 + sd) * .048 * (1 - v);
        return [xx, yy, zz];
      }, {
        uv: (u, v) => [u * .75, v * 2.2],
        skip: (i, j, u, v) => u > .62 && v < .28 && lump(u * 12 + sd, 2, v * 12) > .48,
        colFn: (u, v, p, C) => { C.copy(baseC).lerp(mudC, (1 - v) * .55).multiplyScalar(.88); }
      });
      // 4. Guy ropes & angled ground pegs (one randomly snapped/curled loose!)
      const snappedIdx = Math.floor(R() * 6); let gi = 0;
      for (const sx of [-1, 1]) for (const gz of [-hd + .18, 0, hd - .18]) {
        const a = new V3(sx * (hw + ovX - .02), eaveY - .08, gz), pegX = sx * (hw + rr(.78, 1.05)), pegZ = gz + rr(-.12, .12);
        const b = new V3(pegX, .10, pegZ);
        B.cyl('wood', pegX, .06, pegZ, .016, .022, .26, 0x6b5d4b, 5, rr(-.08, .08), sx * .35);
        if (gi === snappedIdx) {
          const limp = [a, new V3(a.x + sx * .08, a.y - .48, a.z + .04), new V3(a.x + sx * .18, a.y - .96, a.z - .05)];
          B.tube('cloth', limp, [.009, .009, .009], 4, (t, an, p, C) => C.set(ropeCol).multiplyScalar(.85));
        } else {
          const rPts = [0, .25, .5, .75, 1].map(t => { const q = a.clone().lerp(b, t); q.y -= Math.sin(t * PI) * .045; return q; });
          B.tube('cloth', rPts, [.009, .009, .009, .009, .009], 4, (t, an, p, C) => C.set(ropeCol).multiplyScalar(.88));
        }
        gi++;
      }
      B.solid(-hw, 0, 0, .1, 2.1, d, { novault: 1, mat: 'cloth' }); B.solid(0, 0, -hd, w, 2.1, .1, { novault: 1, mat: 'cloth' });
      // 5. Detailed folding military triage cot inside at (.6, 0, -.6)
      const cx = .6, cz = -.6, cw = .72, cd = 1.88, cy = .48;
      for (const s of [-1, 1]) B.beam('metal', new V3(cx + s * cw / 2, cy, cz - cd / 2), new V3(cx + s * cw / 2, cy, cz + cd / 2), .018, .018, 0x8a8e88, 6);
      for (const s of [-1, 1]) B.beam('metal', new V3(cx - cw / 2, cy, cz + s * cd / 2), new V3(cx + cw / 2, cy, cz + s * cd / 2), .016, .016, 0x777973, 6);
      for (const lz of [-cd * .4, 0, cd * .4]) {
        B.beam('metal', new V3(cx - cw * .46, cy, cz + lz), new V3(cx + cw * .46, .02, cz + lz), .013, .013, 0x6f716c, 5);
        B.beam('metal', new V3(cx + cw * .46, cy, cz + lz), new V3(cx - cw * .46, .02, cz + lz), .013, .013, 0x6f716c, 5);
        for (const s of [-1, 1]) B.cyl('rubber', cx + s * cw * .46, .015, cz + lz, .02, .02, .03, 0x1e1e1c, 5);
      }
      // Sagging olive canvas cot sling with stain
      B.clothGrid('cloth', 8, 10, (u, v) => {
        const xx = cx + (u - .5) * cw, zz = cz + (v - .5) * cd;
        const sag = Math.sin(u * PI) * Math.sin(v * PI) * .055 + Math.sin(u * PI) * .02;
        return [xx, cy + .01 - sag, zz];
      }, { uv: (u, v) => [u * .9, v * 2.2], colFn: (u, v, p, C) => { const stain = Math.exp(-(((u - .5) * 2.5) ** 2 + ((v - .45) * 2.2) ** 2)); C.set(0x8a8775).lerp(new THREE.Color(0x4a3d31), stain * .48).multiplyScalar(.88 + .15 * lump(p.x * 6, 1, p.z * 6)); } });
      // Crumpled folded wool blanket draped near the foot & flat dirty pillow at head
      B.clothGrid('cloth', 8, 7, (u, v) => {
        const xx = cx + (u - .5) * (cw + .14) + Math.sin(v * 5) * .03, zz = cz + lerp(.05, cd * .5 + .04, v);
        const edgeDrop = Math.pow(Math.max(0, Math.abs(u - .5) - .34) / .16, 1.5) * .16;
        const fold = Math.sin(u * 14 + v * 6 + sd) * .018 + (lump(u * 6 + sd, 2, v * 6) - .5) * .025;
        return [xx, cy + .045 - edgeDrop + fold, zz];
      }, { uv: (u, v) => [u * 1.1, v * 1.1], colFn: (u, v, p, C) => C.set(0x4c5240).multiplyScalar(.8 + .3 * lump(p.x * 5, 3, p.z * 5)) });
      B.box('cloth', cx + rr(-.06, .06), cy + .02, cz - cd * .34, .44, .11, .30, { col: 0x9b9684, bevel: .042, tilt: [0, rr(-.18, .18), 0] });
      B.solid(.6, 0, -.6, .75, .68, 1.9, { mat: 'cloth' });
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
    const B = this.B, p = B.world(x, y, z), g = new THREE.Group(); g.position.copy(p); g.rotation.y = B.yaw + yaw; const col = { supply: 0x5a6344, medical: 0xc9c4b4, ammo: 0x4a4e3a }[kind], dk = 0x2a2b26, K = this._cg || (this._cg = {}), key = kind + (this._room ? '-in' : '');
    const s = K[key] || (K[key] = {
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
    }); if (this._room && !s.lit) { s.lit = 1; for (const g of [s.b, s.l]) { const c = g.attributes.color; for (let i = 0; i < c.count * 3; i++) c.array[i] *= 1.6; } }
    const cm = M[this._room ? this.roomMat('metal') : 'metal'], b = new THREE.Mesh(s.b, cm), lid = new THREE.Mesh(s.l, cm); lid.position.set(0, .42, -.29); b.castShadow = lid.castShadow = b.receiveShadow = true;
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
      mat: new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: .42, metalness: .28 }),
      pipG: new THREE.OctahedronGeometry(.016, 0),
      pipM: {},
      geo: {},
    });
    if (!cache.geo[kind]) {
      const parts = [];
      const add = (geo, _m, col, px, py, pz, rx = 0, ry = 0, rz = 0) => parts.push([geo, px, py, pz, rx, ry, rz, col]);
      if (kind === 'med') {
        // Moulded off-white hard first-aid kit with lid seam, red latches, top handle & crisp raised cross
        add(BoxG(.32, .072, .22), null, 0xe2dcd0, 0, .036, 0);
        add(BoxG(.326, .014, .226), null, 0x2f3134, 0, .075, 0);
        add(BoxG(.312, .054, .212), null, 0xf0eadc, 0, .106, 0);
        // Corner bumpers & side hinge blocks
        for (const sx of [-1, 1]) for (const sz of [-1, 1])
          add(BoxG(.038, .128, .038), null, 0xd4cec0, sx * .145, .064, sz * .095);
        // Recessed badge + bold red medical cross
        add(BoxG(.165, .012, .165), null, 0xf8f4ec, 0, .136, 0);
        add(BoxG(.125, .018, .042), null, 0xd42218, 0, .142, 0);
        add(BoxG(.042, .018, .125), null, 0xd42218, 0, .142, 0);
        // Front red snap latches & carry handle bar
        for (const sx of [-.095, .095]) add(BoxG(.036, .048, .024), null, 0xc82418, sx, .072, .112);
        add(BoxG(.095, .018, .022), null, 0x3a3b3e, 0, .062, .128);
        for (const sx of [-.042, .042]) add(BoxG(.016, .016, .022), null, 0x3a3b3e, sx, .062, .114);
      } else if (kind === 'pistol') {
        // Olive-drab steel ammo can with overhanging lid, yellow top/side stripe, latch, wire handle & exposed brass cartridges
        add(BoxG(.24, .11, .14), null, 0x62724b, 0, .055, 0);
        add(BoxG(.246, .022, .146), null, 0x455134, 0, .112, 0);
        add(BoxG(.248, .028, .016), null, 0xf2cb52, 0, .072, .072);
        add(BoxG(.248, .028, .016), null, 0xf2cb52, 0, .072, -.072);
        add(BoxG(.18, .008, .042), null, 0xf2cb52, 0, .125, -.032);
        // Front toggle latch + top hinged carry handle
        add(BoxG(.042, .068, .022), null, 0x2f3526, 0, .078, .076);
        add(BoxG(.032, .016, .028), null, 0xd4ae44, 0, .098, .082);
        add(BoxG(.11, .016, .018), null, 0x2c3024, 0, .142, .015);
        for (const sx of [-.048, .048]) add(BoxG(.016, .026, .018), null, 0x2c3024, sx, .130, .015);
        // Neat loose group of gleaming brass/copper 9mm cartridges visible beside the box from above
        for (let k = 0; k < 5; k++) {
          const cx = .155 + (k % 2) * .030, cz = -.052 + Math.floor(k / 2) * .036;
          add(CylG(.011, .011, .036, 8), null, 0xe8be54, cx, .018, cz);
          add(CylG(.005, .010, .018, 8), null, 0xc87440, cx, .043, cz);
        }
      } else if (kind === 'shotgun') {
        // Open crimson & cream 12-gauge shell box showing red-hull brass shells + loose shell beside it
        add(BoxG(.24, .082, .14), null, 0xa8261c, 0, .041, 0);
        add(BoxG(.244, .014, .144), null, 0xe6d8bc, 0, .082, 0);
        add(BoxG(.21, .012, .112), null, 0x3b221e, 0, .085, 0);
        // Hinged open cream lid flap tilted back
        add(BoxG(.242, .012, .132), null, 0xe8dcc2, 0, .145, -.088, -1.18, 0, 0);
        // 4 chunky visible upright shotgun shells poking out of open box
        for (let k = 0; k < 4; k++) {
          const cx = -.072 + k * .048;
          add(CylG(.017, .017, .048, 9), null, 0xcc281e, cx, .098, .015);
          add(CylG(.0175, .0175, .018, 9), null, 0xe0b84f, cx, .082, .015);
        }
        // Loose 12ga shell lying rolled diagonally beside box
        add(CylG(.018, .018, .062, 10), null, 0xd42c20, .04, .018, .125, 0, .42, PI / 2);
        add(CylG(.0185, .0185, .022, 10), null, 0xe4bc52, -.002, .018, .107, 0, .42, PI / 2);
      } else if (kind === 'battery') {
        // Heavy 6V lantern/power battery with hazard-yellow collar, ribbed case, carry handle & terminals
        add(BoxG(.19, .128, .135), null, 0x262a2f, 0, .064, 0);
        add(BoxG(.196, .036, .141), null, 0xf2b82e, 0, .106, 0);
        // Front voltage decal strip
        add(BoxG(.128, .046, .008), null, 0xf0ead6, 0, .056, .070);
        add(BoxG(.095, .012, .010), null, 0xd42a1e, 0, .062, .071);
        // Arched black carry handle
        add(BoxG(.115, .016, .024), null, 0x1c1e20, 0, .162, -.018);
        for (const sx of [-.052, .052]) add(BoxG(.018, .038, .020), null, 0x1c1e20, sx, .142, -.018);
        // Raised negative (silver) & positive (red) brass terminal posts
        add(CylG(.016, .019, .036, 8), null, 0xc2cad2, -.056, .142, .032);
        add(CylG(.016, .019, .036, 8), null, 0xe03224, .056, .142, .032);
      } else if (kind === 'flare') {
        // Classic bright crimson emergency road flare resting on wire stand with striker cap & cream band
        add(CylG(.028, .028, .31, 12), null, 0xd4241a, 0, .032, 0, 0, 0, PI / 2);
        add(CylG(.0295, .0295, .088, 12), null, 0xf0e4c8, .01, .032, 0, 0, 0, PI / 2);
        add(CylG(.0305, .0305, .018, 12), null, 0x1f2123, -.042, .032, 0, 0, 0, PI / 2);
        add(CylG(.032, .032, .058, 12), null, 0x202224, -.126, .032, 0, 0, 0, PI / 2);
        add(CylG(.029, .027, .032, 12), null, 0xf47a28, .148, .032, 0, 0, 0, PI / 2);
        // Folded metal stand collar cradling the flare slightly off the ground
        add(BoxG(.022, .008, .088), null, 0x3b3e40, .04, .004, 0);
        add(BoxG(.018, .032, .008), null, 0x3b3e40, .04, .02, .038, -.28, 0, 0);
        add(BoxG(.018, .032, .008), null, 0x3b3e40, .04, .02, -.038, .28, 0, 0);
      } else { // scrap
        // Recognizable salvage bundle: steel plate, rusty bracket, machined gear ring, copper wire coil & pipe
        add(BoxG(.26, .022, .18), null, 0x6c747a, 0, .011, 0, 0, .08, 0);
        add(BoxG(.19, .022, .055), null, 0x945836, .03, .032, -.03, 0, .46, 0);
        add(BoxG(.055, .058, .022), null, 0x945836, .09, .048, .01, 0, .46, 0);
        add(new THREE.TorusGeometry(.052, .015, 7, 12), null, 0xa8b0b8, -.055, .036, .025, PI / 2, 0, .18);
        add(new THREE.TorusGeometry(.034, .009, 6, 12), null, 0xc87e42, .055, .032, .062, PI / 2, .22, 0);
        add(CylG(.018, .018, .21, 8), null, 0x5c646a, -.02, .056, -.02, 0, -.52, PI / 2);
      }
      cache.geo[kind] = merge(parts);
    }
    if (!cache.pipM[kind]) {
      const tint = { med: 0xff6258, pistol: 0xf4cf72, shotgun: 0xff8462, battery: 0xffd252, flare: 0xff7044, scrap: 0xc2d0d8 }[kind] || 0xe8e3d5;
      cache.pipM[kind] = new THREE.MeshBasicMaterial({ color: tint, fog: true });
    }
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = yaw;
    const body = new THREE.Mesh(cache.geo[kind], cache.mat);
    body.castShadow = false; body.receiveShadow = true; g.add(body);
    const pip = new THREE.Mesh(cache.pipG, cache.pipM[kind]);
    pip.scale.setScalar(.72);
    pip.position.set(0, kind === 'flare' ? .105 : kind === 'battery' ? .215 : .205, 0);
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
  /** Visual-only detail on flat walkable roofs: tar membrane seams, flashing, drain, perimeter vents/pipes & debris. */
  _roofDetail(w, d, y, seed = 0) {
    const B = this.B, R = this._bRng(seed), hw = w / 2, hd = d / 2, rw = w - .5, rd = d - .5;
    // Rolled bitumen membrane bands & narrow tar-sealed lap seams (flush visual layers, walkable height unchanged)
    const stripW = 2.05, nStrips = Math.max(2, Math.floor(rd / stripW));
    for (let i = 0; i <= nStrips; i++) {
      const sz = -rd / 2 + (i / nStrips) * rd;
      if (i < nStrips) {
        const shade = i % 2 ? 0x6a6760 : 0x7a766e;
        B.box('asphalt', 0, y + .002, sz + rd / nStrips * .5, rw, .004, rd / nStrips - .025, { col: shade, flat: 1 });
      }
      if (i > 0 && i < nStrips) {
        B.box('rubber', 0, y + .004, sz, rw, .004, .048 + (R() * .018), { col: 0x2c2b28, flat: 1 });
      }
    }
    // Cross tar repair patches & damp dark puddle stains
    const nPatch = 2 + Math.floor(R() * 3);
    for (let i = 0; i < nPatch; i++) {
      const px = (R() - .5) * (rw - 1.8), pz = (R() - .5) * (rd - 1.8);
      B.box('asphalt', px, y + .007, pz, .75 + R() * 1.1, .005, .45 + R() * .75, { col: i % 2 ? 0x545048 : 0x625d54, flat: 1 });
    }
    // Perimeter zinc/tarred base flashing lip hugging all 4 parapet walls
    for (const s of [-1, 1]) {
      B.box('metal', s * (hw - .28), y + .004, 0, .14, .09, rd, { col: 0x4b4a45, flat: 1 });
      B.box('metal', 0, y + .004, s * (hd - .28), rw, .09, .14, { col: 0x4b4a45, flat: 1 });
    }
    // Roof drain sump grate near a back corner
    const dx = -hw + 1.15, dz = hd - 1.15;
    B.box('asphalt', dx, y + .006, dz, 1.35, .004, 1.25, { col: 0x4c4a44, flat: 1 });
    B.box('metal', dx, y + .008, dz, .34, .016, .34, { col: 0x3a3c3a, flat: 1 });
    for (let k = -2; k <= 2; k++) B.box('metal', dx + k * .055, y + .022, dz, .016, .012, .26, { col: 0x626562, flat: 1 });
    // Low-profile cast-iron plumbing soil/vent pipes tucked safely near the parapet margins
    const pipeSpots = [[hw - .85, hd - 1.1], [hw - 1.35, hd - 2.3], [-hw + .9, hd - 1.65]];
    for (let i = 0; i < pipeSpots.length; i++) {
      const [px, pz] = pipeSpots[i], ph = .38 + R() * .42;
      B.cyl('rubber', px, y + .03, pz, .18, .09, .06, 0x222324, 9);
      B.cyl('metal', px, y + ph / 2, pz, .065, .065, ph, i % 2 ? 0x5c5b55 : 0x6d5040, 8);
      if (i === 0) B.lathe('metal', px, y + ph - .02, pz, [[.065, 0], [.065, .05], [.145, .08], [.145, .14], [.03, .22]], 8, 0x686964);
      else B.cyl('metal', px, y + ph + .01, pz, .08, .08, .04, 0x4b4a45, 8);
    }
    // Galvanized low sheet-metal duct / conduit pipe run hugging the rear parapet on wood sleepers
    const runZ = hd - .72, x0 = -hw + 2.2, x1 = hw - 2.0;
    if (x1 - x0 > 2.2) {
      B.beam('metal', new V3(x0, y + .11, runZ), new V3(x1, y + .11, runZ), .048, .048, 0x7c807c, 7);
      for (let rx = x0 + .4; rx < x1 - .2; rx += 1.8)
        B.box('wood', rx, y + .005, runZ, .14, .065, .26, { col: 0x6b5c49, flat: 1 });
    }
    // Scattered windblown roof ballast gravel, broken mortar flakes & loose roofing scrap near edges
    const gs = this._getRubbleGeos();
    const nDeb = Math.min(28, Math.floor((w + d) * 1.1));
    for (let i = 0; i < nDeb; i++) {
      const edge = Math.floor(R() * 4), m = .35 + R() * 1.6;
      const sx = edge === 0 ? -hw + m : edge === 1 ? hw - m : (R() - .5) * (rw - .8);
      const sz = edge === 2 ? -hd + m : edge === 3 ? hd - m : (R() - .5) * (rd - .8);
      const fs = .035 + R() * .075;
      B.geo(R() < .3 ? 'brick' : 'concrete', gs[i % gs.length], sx, y + fs * .14, sz, R(), R() * TAU, R(), fs * 1.5, fs * .45, fs * 1.1, R() < .5 ? 0x6e6a62 : 0x52504b);
    }
    // A couple of flattened damp papers tucked against parapet
    for (let i = 0; i < 4; i++) {
      const px = (R() - .5) * (rw - 1.2), pz = (R() < .5 ? -1 : 1) * (hd - .75 - R() * 1.1);
      B.box('cloth', px, y + .012, pz, .18 + R() * .1, .005, .24 + R() * .06, { col: i % 2 ? 0x9b9586 : 0x7e7a6d, flat: 1, tilt: [0, R() * TAU, 0] });
    }
  }
  /** Deterministic PRNG for purely visual building detail (never touches this.r / DR / XR). */
  _bRng(seed) { return mulberry((Math.abs(Math.floor(seed * 131.7 + 17.3)) ^ 0x5bd1e995) >>> 0); }
  /** Soft feathered rising damp / grime band along a wall base facing +Z. */
  _grimeBand(x0, x1, y0, h, z, col = 0x18150f, seed = 0, passes = 2) {
    const B = this.B, [u0, v0, u1, v1] = this.mark('soot'), R = this._bRng(seed + x0 * 3 + z * 7), dt = B.tag;
    B.tag = dt === 'd' ? '' : dt;
    const span = Math.max(.4, x1 - x0);
    // Low continuous ground-contact strip using soft shade UV
    const [su0, sv0, su1, sv1] = this.mark('shade');
    B.quad('graf', [x0, y0, z], [x1, y0, z], [x1, y0 + h * .58, z], [x0, y0 + h * .58, z], col, [[su0, sv0], [su1, sv0], [su1, sv1], [su0, sv1]]);
    // Irregular blotchy damp plumes rising higher in places
    const n = Math.max(1, Math.min(passes, Math.ceil(span / 2.8)));
    for (let i = 0; i < n; i++) {
      const w = span / n * (1.05 + R() * .4), cx = x0 + (i + .5) * span / n + (R() - .5) * .35;
      const a = Math.max(x0 - .1, cx - w / 2), b = Math.min(x1 + .1, cx + w / 2), hh = h * (.62 + R() * .68);
      B.quad('graf', [a, y0, z + .003], [b, y0, z + .003], [b, y0 + hh, z + .003], [a, y0 + hh, z + .003], col, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
    }
    B.tag = dt;
  }
  /** Vertical water / rust drip streaks hanging down from a sill, cornice, sign or pipe bracket. */
  _stainDrips(cx, yTop, w, len, z, seed = 0, col = 0x1c1710, count = 2) {
    const B = this.B, [u0, v0, u1, v1] = this.mark('soot'), R = this._bRng(seed + cx * 19.3 + yTop * 7.1 + z * 3.7), dt = B.tag;
    B.tag = dt === 'd' ? '' : dt;
    for (let i = 0; i < count; i++) {
      const sx = cx + (count === 1 ? 0 : (i / (count - 1) - .5) * w * .72) + (R() - .5) * Math.min(.25, w * .18);
      const sw = Math.max(.18, w * (.18 + R() * .26)), l = len * (.62 + R() * .65);
      B.quad('graf', [sx - sw, yTop - l, z], [sx + sw, yTop - l, z], [sx + sw, yTop, z], [sx - sw, yTop, z], col, [[u0, v1], [u1, v1], [u1, v0], [u0, v0]]);
    }
    B.tag = dt;
  }
  /** Jagged triangular glass shards seated around a window opening perimeter (instead of floating cones). */
  _glassShards(cx, y0, w, h, z, seed, count = 8) {
    const B = this.B, R = this._bRng(seed), x0 = cx - w / 2 + .04, x1 = cx + w / 2 - .04, y1 = y0 + h - .04;
    for (let i = 0; i < count; i++) {
      const side = i % 4, t = .08 + R() * .84, len = Math.min(w, h) * (.1 + R() * .22), bw = len * (.32 + R() * .28);
      const ax = side === 0 ? lerp(x0, x1, t) : side === 2 ? lerp(x0, x1, t) : side === 1 ? x0 : x1;
      const ay = side === 0 ? y0 : side === 2 ? y1 : lerp(y0, y1, t);
      const nx = side === 1 ? 1 : side === 3 ? -1 : (R() - .5) * .35;
      const ny = side === 0 ? 1 : side === 2 ? -1 : (R() - .5) * .35;
      const l = Math.hypot(nx, ny), px = -ny / l, py = nx / l, dz = (R() - .5) * .018;
      const g = new THREE.BufferGeometry();
      const v = new Float32Array([
        ax - px * bw, ay - py * bw, z + dz,
        ax + px * bw, ay + py * bw, z + dz,
        ax + nx / l * len, ay + ny / l * len, z + dz + (R() - .5) * .02,
        ax - px * bw, ay - py * bw, z + dz - .01,
        ax + nx / l * len, ay + ny / l * len, z + dz - .01 + (R() - .5) * .02,
        ax + px * bw, ay + py * bw, z + dz - .01,
      ]);
      g.setAttribute('position', new THREE.BufferAttribute(v, 3));
      g.computeVertexNormals();
      B.geo('glass', g, 0, 0, 0, 0, 0, 0, 1, 1, 1, R() < .5 ? 0xd2e0dc : 0x9ab0aa);
    }
  }
  /** Salvaged timber barricade: vertical backing cleats, irregular weathered planks with gaps, diagonal brace & nail heads. */
  _boardPanel(cx, y0, w, h, z, seed, opts = {}) {
    const B = this.B, R = this._bRng(seed), hues = [0xc2b29a, 0x9b8e7b, 0x766756, 0x625a50, 0x8e7258, 0xb0a695];
    if (opts.back) B.box('rubber', cx, y0 + .02, z - .06, w - .08, h - .04, .02, { col: 0x0b0b0c, flat: 1 });
    // Two outer vertical cleats + optional centre stud on wide storefront spans
    const studs = w > 2.8 ? [-w * .42, 0, w * .42] : [-w * .39, w * .39];
    for (const sx of studs) B.box('wood', cx + sx, y0 + .02, z - .018, .068, h - .04, .036, { col: hues[Math.floor(R() * hues.length)], flat: 1 });
    // Irregular staggered rough-sawn planks with visible dark gaps and varied lengths/tilts
    const n = opts.rows || Math.max(4, Math.min(5, Math.round(h / .34)));
    let py = y0 + .04;
    for (let i = 0; i < n && py < y0 + h - .10; i++) {
      const slot = (h - .08) / n;
      const ph = Math.min(.22, Math.max(.13, slot * (.56 + R() * .26)));
      const skip = opts.allowGap && i > 0 && i < n - 1 && R() < .20;
      if (!skip) {
        const short = R() < .28, pw = w * (short ? .62 + R() * .30 : .92 + R() * .22);
        const px = cx + (short ? (R() < .5 ? -1 : 1) * (w - pw) * .42 : (R() - .5) * .14);
        const dz = (i % 2 ? .012 : 0) + R() * .022, tilt = (R() - .5) * .11;
        const col = hues[Math.floor(R() * hues.length)];
        B.box('wood', px, py, z + .016 + dz, pw, ph, .028, { col, tilt: [0, 0, tilt], flat: 1, bottom: true });
        for (const sx of studs) {
          const nx = cx + sx;
          if (Math.abs(nx - px) < pw * .47) B.box('metal', nx + (R() - .5) * .02, py + ph * .5 - .008, z + .034 + dz, .016, .016, .008, { col: 0x201e1b, flat: 1 });
        }
      }
      py += slot * (.88 + R() * .22);
    }
    // Diagonal brace(s) spanning cleanly between frame height (never oversized past corners)
    const diagCount = opts.xBrace || (w > 2.4 && R() < .55) ? 2 : 1;
    const bx = Math.min(w * .78, h * 2.1), by = h * .76, len = Math.hypot(bx, by), ang = Math.atan2(by, bx);
    for (let k = 0; k < diagCount; k++) {
      const s = k === 0 ? (R() < .5 ? 1 : -1) : -1;
      const dCol = hues[Math.floor(R() * hues.length)];
      B.box('wood', cx, y0 + h * .5 - .065, z + .056 + k * .028, len, .12 + R() * .035, .026, { col: dCol, tilt: [0, 0, s * ang + (R() - .5) * .035], flat: 1, bottom: true });
    }
  }
  /** Small chipped/spalled edge damage along a corner pilaster or wall arris. */
  _edgeSpall(x, y0, h, z, side, seed, col = 0x766e64) {
    const B = this.B, R = this._bRng(seed), n = 1 + Math.floor(R() * 2);
    for (let i = 0; i < n; i++) {
      const yy = y0 + R() * h * .75, hh = .18 + R() * .34;
      B.box('brick', x - side * .02, yy, z - .01, .14 + R() * .08, hh, .06, { col, flat: 1, bottom: true });
    }
  }
  /** Sash window set into an existing opening: deep reveal casing, double-hung sash, stepped sill, lintel, shards/boards & drips. */
  sash(cx, y, w, h, z, st) { const _t = this.B.tag;
    const B = this.B, t = .06, fc = st.frame, q = dr(), zf = z - .155, R = this._bRng(cx * 29.1 + y * 17.3 + z * 5.7 + q * 419);
    const darkTrim = new THREE.Color(st.trim).multiplyScalar(.82).getHex(), darkFrame = new THREE.Color(fc).multiplyScalar(.76).getHex();
    // Keep major architectural frame/sill/lintel visible from down the street (no 'd' culling on structural window parts)
    B.tag = _t === 'd' ? '' : _t;
    // Outer stone/brick recessed reveal lining
    for (const s of [-1, 1]) B.box('wood', cx + s * (w / 2 - t / 2), y, zf, t, h, .09, { col: fc, flat: 1 });
    B.box('wood', cx, y, zf, w, t, .09, { col: fc, flat: 1 });
    B.box('wood', cx, y + h - t, zf, w, t, .09, { col: fc, flat: 1, bottom: true });
    // Deep recessed outer casing trim at the reveal mouth
    for (const s of [-1, 1]) B.box('concrete', cx + s * (w / 2 + .025), y, z + .005, .055, h, .06, { col: darkTrim, flat: 1 });
    // Upper sash recessed slightly behind lower sash + chunky meeting rail
    B.box('wood', cx, y + h * .5 - .025, zf + .028, w - .04, .058, .068, { col: fc, flat: 1, bottom: true });
    B.box('wood', cx, y + h * .5 + .03, zf - .012, w - .04, .035, .045, { col: darkFrame, flat: 1, bottom: true });
    // Glazing bars / muntins
    if (st.mull) { B.box('wood', cx, y, zf + .012, .034, h, .04, { col: fc, flat: 1 }); B.box('wood', cx, y + h * .25, zf + .015, w - .08, .024, .028, { col: darkFrame, flat: 1, bottom: true }); B.box('wood', cx, y + h * .75, zf - .01, w - .08, .024, .028, { col: darkFrame, flat: 1, bottom: true }); }
    else if (R() < .5) B.box('wood', cx, y + h * .75, zf - .01, w - .08, .024, .028, { col: darkFrame, flat: 1, bottom: true });
    // Stepped projecting concrete sill with drip sub-sill lip + water stain streaks below
    B.box('concrete', cx, y - .10, z + .06, w + .28, .10, .30, { col: st.trim, bottom: true, flat: 1 });
    B.box('concrete', cx, y - .15, z + .09, w + .34, .055, .36, { col: darkTrim, bottom: true, flat: 1 });
    if (R() < .78) this._stainDrips(cx, y - .14, w + .18, .48 + R() * .72, z + .012, R() * 999, 0x19150f, R() < .45 ? 2 : 1);
    // Enhanced lintels (keeps exact st.lintel branches)
    if (st.lintel === 1) {
      B.box('concrete', cx, y + h, z + .04, w + .34, .22, .14, { col: st.trim, bottom: true, flat: 1 });
      B.box('concrete', cx, y + h + .22, z + .075, w + .42, .075, .20, { col: darkTrim, bottom: true, flat: 1 });
      B.box('concrete', cx, y + h - .02, z + .07, .22, .32, .17, { col: st.trim, bottom: true, flat: 1 });
    } else if (st.lintel === 2) {
      B.box('concrete', cx, y + h, z - .02, w + .08, .055, .12, { col: 0x3b3630, bottom: true, flat: 1 });
      for (let i = 0; i < 9; i++) { const a = (i / 8 - .5) * .92; B.box('brick', cx + Math.sin(a) * w * .76, y + h - .15 + Math.cos(a) * .21, z + .03, w * .108, .26, .11, { tilt: [0, 0, -a], col: i === 4 ? 0xd2c4b4 : (i % 2 ? 0xc0aa9a : 0xa89284), bottom: true, flat: 1 }); }
      B.box('concrete', cx, y + h + .04, z + .055, .18, .3, .13, { col: st.trim, bottom: true, flat: 1 });
    } else {
      // Soldier-course flat header lintel with subtle drip flashing
      B.box('brick', cx, y + h, z + .02, w + .18, .20, .09, { col: 0xb69c8c, bottom: true, flat: 1 });
      B.box('metal', cx, y + h + .20, z + .045, w + .24, .035, .12, { col: 0x4b4942, bottom: true, flat: 1 });
    }
    const pane = (c) => { const dt = B.tag; B.tag = dt === 'd' ? '' : dt; const x0 = cx - w / 2, x1 = cx + w / 2, u = (c % 4) / 4, v = 1 - (Math.floor(c / 4) + 1) / 4, e = .004; B.quad('window', [x0, y, z - .195], [x1, y, z - .195], [x1, y + h, z - .195], [x0, y + h, z - .195], 0xffffff, [[u + e, v + e], [u + .25 - e, v + e], [u + .25 - e, v + .25 - e], [u + e, v + .25 - e]]); B.tag = dt; };
    if (q < .055 && !st.noLit) { pane(12 + Math.floor(dr(4))); this.litWin = this.litWin || []; this.litWin.push(B.world(cx, y + h / 2, z + .8).clone()); }
    else if (q < .33) { pane(8 + Math.floor(dr(4))); for (let i = 0; i < 5; i++) { dr(.1, .32); dr(); dr(-w / 2 + .1, w / 2 - .1); } this._glassShards(cx, y + t, w - t * 2, h - t * 2, zf + .01, R() * 999, 7); }
    else pane(Math.floor(dr(8)));
    if (q > .33 && q < .52) {
      for (let k = 0; k < 4; k++) { if (dr() < .12) continue; dr(-.05, .05); dr(.03); dr(-.13, .13); dpick([0xffffff, 0xcab49a, 0x9a8a78]); }
      this._boardPanel(cx, y + .02, w + .18, h - .02, z + .005, R() * 999, { rows: 5, allowGap: true, back: false });
    } else if (q > .9) {
      // Detailed window AC unit: outer gasket sleeve, grille louvers, fan recess, knob plate, drip tray & rusty diagonal brackets
      B.box('rubber', cx, y + .01, z + .02, .80, .52, .06, { col: 0x1e1e1c, flat: 1, bottom: true });
      B.box('metal', cx, y + .03, z + .20, .74, .46, .52, { col: 0x9f9d94, bottom: true, flat: 1 });
      B.box('metal', cx, y + .49, z + .21, .76, .035, .56, { col: 0x76746c, bottom: true, flat: 1 });
      B.box('rubber', cx - .1, y + .09, z + .465, .44, .34, .016, { col: 0x141514, flat: 1, bottom: true });
      B.box('metal', cx + .24, y + .09, z + .465, .18, .34, .022, { col: 0x6f6e66, flat: 1, bottom: true });
      B.tag = _t || 'd';
      for (let i = 0; i < 6; i++) B.box('metal', cx - .1, y + .11 + i * .05, z + .476, .42, .018, .014, { col: 0x77756b, flat: 1, tilt: [.45, 0, 0], bottom: true });
      for (const s of [-1, 1]) B.beam('metal', new V3(cx + s * .3, y - .32, z + .01), new V3(cx + s * .3, y + .03, z + .42), .015, .015, 0x4f463c, 4);
      this._stainDrips(cx, y - .02, .72, .55, z + .014, R() * 999, 0x2b1b10, 2);
      B.tag = _t === 'd' ? '' : _t;
    } else if (q > .84) {
      const clothCol = dpick([0x8a8272, 0x6a4a42, 0x55606a]);
      B.grid('cloth', 5, 7, (i, j) => [cx - w * .34 + i / 5 * w * .68, y + .08 - j / 7 * 1.05, z + .19 + Math.sin(i * 1.5 + j * .55) * .05 + .03 + (j / 7) * .05], { col: clothCol, flip: true });
    }
    this.B.tag = _t;
  }
  style() { return { mt: dpick(['brick', 'brick', 'brick', 'plaster', 'concrete']), col: dpick([0xffffff, 0xd8c4b4, 0xb8a89c, 0xc8c8c0]), trim: dpick([0xc4bdae, 0xa8a398, 0xb8ac98]), frame: dpick([0x8a8478, 0x5a6458, 0x6a5a4c, 0x9a968a]), lintel: Math.floor(dr(3)), mull: dr() < .5, quoin: dr() < .5, course: dr() < .7 }; }
  /** Shell hole: ragged brick courses round a real recess with a gutted room behind it, soot plume and fallen masonry. */
  breach(cx, y0, y1, hw, Z, plastered, drop) {
    const B = this.B, r = XR, R = (a, b) => a + r() * (b - a), D = 1.5, zb = Z - D, x0 = cx - hw, x1 = cx + hw, dk = 0x544d45;
    B.quad('plaster', [x0, y0, zb], [x1, y0, zb], [x1, y1, zb], [x0, y1, zb], 0x2e2a25);
    B.quad('brick', [x0, y0, zb], [x0, y1, zb], [x0, y1, Z], [x0, y0, Z], dk);
    B.quad('brick', [x1, y1, zb], [x1, y0, zb], [x1, y0, Z], [x1, y1, Z], dk);
    B.quad('concrete', [x0, y0 + .02, Z], [x1, y0 + .02, Z], [x1, y0 + .02, zb], [x0, y0 + .02, zb], dk);
    B.quad('concrete', [x0, y1, zb], [x1, y1, zb], [x1, y1, Z], [x0, y1, Z], 0x3b3630);
    // Scorch / soot licking up above the shell breach and dripping down below
    const [su0, sv0, su1, sv1] = this.mark('soot');
    B.quad('graf', [x0 - .55, y1 - .15, Z + .018], [x1 + .55, y1 - .15, Z + .018], [x1 + .75, y1 + 1.9, Z + .018], [x0 - .75, y1 + 1.9, Z + .018], 0x0f0d0b, [[su0, sv0], [su1, sv0], [su1, sv1], [su0, sv1]]);
    this._stainDrips(cx, y0 + .05, hw * 1.9, 1.35, Z + .016, cx * 7 + y0 * 11, 0x16120e, 2);
    const ry = (y1 - y0) / 2, my = (y0 + y1) / 2, n = Math.floor((y1 - y0) / .078); for (let i = 0; i < n; i++) { const y = y0 + i * .078, t = (y + .04 - my) / ry, half = hw * Math.sqrt(Math.max(0, 1 - t * t * .82)) * R(.62, .97); for (const s of [-1, 1]) { const len = Math.max(.05, hw - half + R(-.05, .09) + (i % 2 ? .1 : 0)); B.box('brick', cx + s * (hw - len / 2), y, Z - .125, len, .07, .25 + R(-.02, .015), { col: new THREE.Color(0xffffff).multiplyScalar(R(.62, 1.05)).getHex(), flat: 1, bottom: true }); } }
    for (let i = 0; i < 5; i++) { const x = cx + R(-hw, hw) * .8, up = r() < .6; B.beam('metal', new V3(x, up ? y1 : y0, Z - .1), new V3(x + R(-.25, .25), up ? y1 - R(.25, .8) : y0 + R(.2, .5), Z + R(.0, .3)), .011, .009, 0x8a4a2a, 4); }
    B.box('wood', cx + R(-.3, .3), y0 + .1, Z - .7, .12, (y1 - y0) * 1.1, .1, { tilt: [R(-.2, .3), 0, R(.4, .9)], col: 0x7a6a58, bottom: true, flat: 1 });
    for (let i = 0; i < 9; i++) B.box('brick', cx + R(-hw, hw) * .85, y0 + .02, Z - R(.1, 1.1), .21, .07, .1, { tilt: [R(-.5, .5), R(0, 3), R(-.5, .5)], flat: 1 });
    if (plastered) { const m = 54, e = (i, k) => { const a = i / m * TAU, q = k ? 1.04 + .62 * lump(Math.cos(a) * 1.6 + cx, Math.sin(a) * 1.6 + y0, 3) + .3 * (lump(Math.cos(a) * 6 + cx, Math.sin(a) * 6, 8) - .5) + .1 * (hash3(i % m, 3, 1) - .5) : 1; return [cx + Math.cos(a) * hw * q * (k ? 1.1 : .96), my + Math.sin(a) * ry * q * (k ? 1.06 : .96), Z + .008]; }; for (let i = 0; i < m; i++) B.quad('brick', e(i, 0), e(i, 1), e(i + 1, 1), e(i + 1, 0), 0xa89284); }
    for (let i = 0; i < 46; i++) { const d = R(0, 1) ** 1.5, s = R(.08, .34) * (1 - d * .5), x = cx + R(-1.4, 1.4), z = Z + .2 + d * 1.9; B.box(r() < .7 ? 'brick' : 'concrete', x, drop - .03 + (1 - d) * R(0, .3), z, s * 1.5, s * .7, s, { tilt: [R(-.6, .6), R(0, 3), R(-.6, .6)], flat: i > 14 }); }
  }
  /** Storeys above street level: four modelled walls with real openings, pilasters, string courses, quoins, pipes, dentils & staining. */
  storeys(w, d, y0, floors, S = this.style()) {
    const B = this.B, F = 3.25, H = floors * F, ww = 1.22, wh = 1.72, wp = B.world(0, 0, 0), hero = Math.hypot(wp.x + 14, wp.z + 14) < 9, bf = hero ? 0 : XR() < .5 ? [0, 2][Math.floor(XR() * 2)] : -1, bi = XR();
    const darkTrim = new THREE.Color(S.trim).multiplyScalar(.78).getHex();
    for (let f = 0; f < 4; f++) {
      const side = f % 2, W = side ? d : w, Z = (side ? w : d) / 2, n = Math.max(1, Math.floor((W - 1) / (side ? 4.2 : 2.7))), holes = [], at = []; let br = null; const bn = f === bf ? Math.floor(bi * n) : -1;
      for (let j = 0; j < floors; j++) for (let i = 0; i < n; i++) { if (side && dr() < .3) continue; const cx = (i - (n - 1) / 2) * (W - 1.2) / n, y = y0 + j * F + .85; if (j === 0 && i === bn) { const hw = Math.min(1.25, (W - 1.2) / n * .46); br = [cx, y - .5, y + wh + .22, hw]; holes.push([cx - hw, cx + hw, y - .5, y + wh + .22]); continue; } holes.push([cx - ww / 2, cx + ww / 2, y, y + wh]); at.push([cx, y]); }
      B.at(0, 0, 0, f * PI / 2, () => {
        B.wall(S.mt, -W / 2, W / 2, y0, y0 + H, Z, holes, .24, S.col);
        for (const [cx, y] of at) this.sash(cx, y, ww, wh, Z, S);
        if (br) this.breach(br[0], br[1], br[2], br[3], Z, S.mt !== 'brick', -y0 + y0 - 0);
        const R = this._bRng(wp.x * 13 + wp.z * 29 + f * 7);
        // Grime / rain streaks cascading beneath the roofline cornice
        this._stainDrips(0, y0 + H - .04, W * .92, 1.3 + R() * 1.1, Z + .012, wp.x + f * 17, 0x16120c, Math.max(2, Math.round(W / 3.8)));
        // Corner pilasters when no rusticated quoins, giving crisp wall corners & shadows
        if (!S.quoin) for (const e of [-1, 1]) {
          B.box('concrete', e * (W / 2 - .19), y0, Z + .04, .38, H, .09, { col: S.trim, flat: 1 });
          B.box('concrete', e * (W / 2 - .22), y0 + H - .42, Z + .08, .48, .22, .16, { col: darkTrim, flat: 1, bottom: true });
        }
        // Subtle recessed blind brick/concrete framing on wide side walls so they never look blank
        if (side && W >= 7 && at.length < floors) {
          for (const e of [-1, 1]) B.box('concrete', e * (W / 2 - .22), y0, Z + .035, .36, H, .08, { col: S.trim, flat: 1 });
          const mid = 0; B.box('concrete', mid, y0, Z + .03, .28, H, .06, { col: darkTrim, flat: 1 });
        }
        // Dentils & corner corbels along the top frieze
        if (!side) for (let i = 0; i < W / .5; i++) B.box('concrete', -W / 2 + .25 + i * .5, y0 + H - .26, Z + .1, .16, .22, .2, { col: S.trim, flat: 1, bottom: true });
        if (S.quoin) for (let i = 0; i < H / .44; i++) for (const e of [-1, 1]) B.box('concrete', e * (W / 2 - (i % 2 ? .2 : .13)), y0 + i * .44 + .02, Z + .012, i % 2 ? .42 : .28, .40, .07, { col: new THREE.Color(S.trim).multiplyScalar(.88 + (i % 3) * .06).getHex(), flat: 1, bottom: true });
        // Occasional corner edge spalling
        if (R() < .45) this._edgeSpall((R() < .5 ? -1 : 1) * (W / 2 - .14), y0 + .4, H * .7, Z + .02, R() < .5 ? -1 : 1, R() * 999);
        // Rainwater downspout with flared hopper head, clamps, shoe & vertical damp stain behind it
        const px = (W / 2 - .35) * (dr() < .5 ? -1 : 1);
        B.pipe('metal', [[px, y0 + H - .3, Z + .11], [px, y0 - 3.2, Z + .11], [px + .02, y0 - 3.45, Z + .32]], .058, 0x5d5e57);
        this._stainDrips(px, y0 + H - .2, .38, H + 1.4, Z + .011, wp.x + f * 31 + px, 0x161410, 1);
        const tg = B.tag; B.tag = tg || 'd';
        for (let i = 0; i < floors * 2; i++) B.box('metal', px, y0 + .5 + i * 1.6, Z + .065, .19, .055, .14, { col: 0x45453e, flat: 1, bottom: true });
        B.lathe('metal', px, y0 + H - .34, Z + .13, [[.055, 0], [.14, .16], [.15, .26], [.12, .26]], 8, 0x5c5c54);
        if (side) {
          const sx = dr(-W / 4, W / 4);
          B.pipe('rubber', [[sx, y0 - 2.4, Z + .035], [sx, y0 + H * .6, Z + .035], [sx + 1.4, y0 + H * .6 + .1, Z + .035]], .02, 0x484848, 5);
          B.box('metal', sx, y0 - 2.7, Z + .09, .46, .64, .2, { col: 0x7a7a72, flat: 1 });
          B.box('metal', sx + .52, y0 - 2.5, Z + .08, .26, .36, .16, { col: 0x6a6a62, flat: 1 });
          B.box('rubber', sx, y0 - 2.45, Z + .195, .24, .14, .01, { col: 0x1a1d1c, flat: 1 });
        }
        B.tag = tg;
      });
    }
    // Projecting multi-stepped floor belt courses with dark drip shadow lines
    if (S.course) for (let j = 0; j <= floors - 1; j++) {
      const cy = y0 + j * F;
      B.box('concrete', 0, cy - .03, 0, w + .18, .15, d + .18, { col: S.trim, bottom: true, flat: 1 });
      B.box('concrete', 0, cy + .11, 0, w + .26, .065, d + .26, { col: darkTrim, bottom: true, flat: 1 });
    }
  }
  /** Steel fire escape with slatted landings, wall knee-braces, railings, raked ladders & top roof gooseneck. */
  escape(fx, y0, floors, z) { const _t = this.B.tag;
    const B = this.B, c = 0x423830, rust = 0x5c3e2c;
    // Keep structural landings, braces, and side stringers untagged so silhouette holds down the avenue
    B.tag = _t === 'd' ? '' : _t;
    for (let f = 0; f < floors; f++) {
      const y = y0 + f * 3.25;
      for (let i = 0; i < 9; i++) B.box('metal', fx, y, z + .14 + i * .125, 3.1, .025, .055, { col: c, flat: 1, bottom: true });
      for (const e of [-1.55, 1.55]) {
        B.box('metal', fx + e, y - .04, z + .6, .055, .075, 1.18, { col: c, flat: 1, bottom: true });
        B.beam('metal', new V3(fx + e, y - .92, z), new V3(fx + e, y - .02, z + 1.08), .026, .026, c, 5);
        // Wall anchor plate at knee-brace base
        B.box('metal', fx + e, y - 1.02, z + .02, .16, .2, .03, { col: rust, flat: 1, bottom: true });
        for (const h of [.5, .98]) B.beam('metal', new V3(fx + e, y + h, z), new V3(fx + e, y + h, z + 1.18), .017, .017, c, 5);
      }
      // Centre support bracket on longer landings
      B.beam('metal', new V3(fx, y - .72, z), new V3(fx, y - .02, z + .92), .02, .02, rust, 4);
      for (const h of [.5, .98]) B.beam('metal', new V3(fx - 1.55, y + h, z + 1.18), new V3(fx + 1.55, y + h, z + 1.18), h > .9 ? .024 : .015, .018, c, 5);
      B.tag = _t || 'd';
      for (let i = 0; i <= 14; i++) B.beam('metal', new V3(fx - 1.55 + i * 3.1 / 14, y, z + 1.18), new V3(fx - 1.55 + i * 3.1 / 14, y + .98, z + 1.18), .009, .009, i % 5 === 0 ? rust : c, 4);
      B.tag = _t === 'd' ? '' : _t;
      if (f) {
        const a = f % 2 ? 1 : -1, p0 = new V3(fx - a * 1.2, y - 3.22, z + .75), p1 = new V3(fx + a * .75, y, z + .75);
        for (const o of [-.24, .24]) B.beam('metal', p0.clone().add(new V3(0, 0, o)), p1.clone().add(new V3(0, 0, o)), .028, .028, c, 5);
        for (let i = 1; i < 12; i++) { const p = p0.clone().lerp(p1, i / 12); B.box('metal', p.x, p.y, p.z, .16, .02, .46, { col: i % 4 === 0 ? rust : c, flat: 1, bottom: true }); }
      }
      this._stainDrips(fx - 1.55, y - .85, .28, .85, z + .014, y * 13 + f, 0x26170d, 1);
      this._stainDrips(fx + 1.55, y - .85, .28, .85, z + .014, y * 17 + f + 3, 0x26170d, 1);
    }
    // Top-floor gooseneck roof ladder silhouette rising above last landing
    const topY = y0 + (floors - 1) * 3.25, lx = fx - 1.1;
    for (const o of [-.2, .2]) {
      B.beam('metal', new V3(lx + o, topY, z + .75), new V3(lx + o, topY + 2.95, z + .75), .018, .018, c, 4);
      B.beam('metal', new V3(lx + o, topY + 2.95, z + .75), new V3(lx + o, topY + 3.15, z + .08), .018, .018, rust, 4);
    }
    for (let i = 0; i < 9; i++) B.beam('metal', new V3(lx - .2, topY + .3 + i * .3, z + .75), new V3(lx + .2, topY + .3 + i * .3, z + .75), .011, .011, c, 4);
    // Drop-down street ladder
    for (const o of [-.2, .2]) B.beam('metal', new V3(fx + 1.1 + o, y0 - 1.5, z + .95), new V3(fx + 1.1 + o, y0 + .1, z + .95), .018, .018, c, 5);
    for (let i = 0; i < 6; i++) B.beam('metal', new V3(fx + .9, y0 - 1.4 + i * .28, z + .95), new V3(fx + 1.3, y0 - 1.4 + i * .28, z + .95), .012, .012, c, 4);
    this.B.tag = _t;
  }
  /** Ground-storey shopfront bays for the solid tenements: piers, stall risers, shutters, panelled doors, detailed side walls & base grime. */
  plinth(w, d) {
    const B = this.B, H = 3.6, wp = B.world(0, 0, 0);
    for (const f of [0, 2]) B.at(0, 0, 0, f * PI / 2, () => {
      const n = Math.floor(w / 3.4), Z = d / 2 + .06, holes = [], bays = [];
      for (let i = 0; i < n; i++) { const cx = (i - (n - 1) / 2) * 3.4, dor = this.r() < .25, col = dor ? 0 : this.rp([0x9a958a, 0x7d8a86, 0x9a7a60]), gr = this.r() < .16 ? Math.floor(this.r() * 8) : -1; bays.push([cx, dor, col, gr]); holes.push(dor ? [cx - .62, cx + .62, .16, 2.65] : [cx - 1.28, cx + 1.28, .34, 2.85]); }
      B.wall('concrete', -w / 2 - .06, w / 2 + .06, 0, H, Z, holes, .32, 0xa8a298);
      this._grimeBand(-w / 2, w / 2, 0, 1.05, Z + .012, 0x161410, wp.x * 7 + f * 31, Math.max(2, Math.round(w / 3.2)));
      for (let i = 0; i <= n; i++) {
        const px = (i - n / 2) * 3.4; if (Math.abs(px) > w / 2 - .1) continue;
        B.box('concrete', px, 0, Z + .08, .54, .36, .24, { col: 0x908a80, flat: 1 });
        B.box('concrete', px, .36, Z + .055, .42, 2.68, .17, { col: 0xb0aa9e, flat: 1 });
        B.box('concrete', px, .52, Z + .125, .24, 2.34, .05, { col: 0x9a948a, flat: 1, bottom: true });
        B.box('concrete', px, 3.04, Z + .08, .54, .18, .24, { col: 0x9a9488, bottom: true, flat: 1 });
      }
      for (const [cx, dor, col, gr] of bays) {
        B.quad('rubber', [cx - 1.4, 0, Z - .325], [cx + 1.4, 0, Z - .325], [cx + 1.4, 3, Z - .325], [cx - 1.4, 3, Z - .325]);
        if (dor) {
          B.box('concrete', cx, 0, Z + .25, 1.88, .15, .74, { col: 0x908a80, flat: 1 });
          B.box('concrete', cx, 0, Z + .48, 1.72, .08, .26, { col: 0x7a756c, flat: 1 });
          B.box('wood', cx, .16, Z - .24, 1.24, 2.5, .07, { col: 0x7a6a58, flat: 1 });
          for (const [yy, hh] of [[.32, .7], [1.2, 1.1]]) for (const s of [-1, 1]) B.box('wood', cx + s * .26, yy, Z - .195, .4, hh, .024, { col: 0x56483c, flat: 1, bottom: true });
          // Kickplate & brass handle
          B.box('metal', cx, .17, Z - .195, 1.12, .2, .015, { col: 0x4b463d, flat: 1, bottom: true });
          B.geo('chrome', new THREE.SphereGeometry(.035, 8, 6), cx + .46, 1.15, Z - .165);
          // Stepped hood lintel + small transom grille
          B.box('concrete', cx, 2.66, Z + .12, 1.68, .16, .42, { col: 0xb0aa9e, bottom: true, flat: 1 });
          B.box('concrete', cx, 2.82, Z + .16, 1.82, .09, .5, { col: 0x928d84, bottom: true, flat: 1 });
          this._stainDrips(cx, 2.66, 1.4, .75, Z + .014, wp.x + cx * 13 + f, 0x1a150f, 2);
        } else {
          const lift = dr() < .22 ? dr(.35, .9) : 0, bent = dr() < .4 ? dr(.06, .16) : 0;
          B.sheet('corrugated', cx, .36 + lift, Z - .2, 2.56, 2.44 - lift, { dir: 'h', col, pitch: .13, amp: .018, bend: (u, v) => -bent * Math.exp(-((u - .45) ** 2 * 14 + (v - .3) ** 2 * 10)) });
          if (lift) { B.box('rubber', cx, .36, Z - .3, 2.5, lift, .02, { flat: 1 }); B.box('metal', cx, .33 + lift, Z - .18, 2.5, .07, .07, { col, tilt: [0, 0, dr(-.03, .03)], bottom: true, flat: 1 }); }
          // Deeper riveted shutter housing box + side guide rails + sill
          B.box('metal', cx, 2.60, Z - .08, 2.62, .28, .26, { col: 0x52524c, bottom: true, flat: 1 });
          B.box('metal', cx, 2.86, Z - .04, 2.70, .05, .32, { col: 0x3e3e39, bottom: true, flat: 1 });
          for (const s of [-1, 1]) B.box('metal', cx + s * 1.26, .34, Z - .14, .085, 2.42, .12, { col: 0x4e4e48, flat: 1 });
          B.box('concrete', cx, .25, Z + .04, 2.78, .11, .26, { col: 0xa49e92, flat: 1 });
          this._stainDrips(cx, 2.6, 2.2, 1.1, Z + .013, wp.x + cx * 7 + f, 0x241910, 2);
        }
        if (gr >= 0) B.box('graf', cx, .7, Z + (dor ? .005 : -.165), dor ? 1.1 : 2.4, .8, .004, { uv: this.gr(gr) });
      }
      B.box('concrete', 0, 3.20, Z + .09, w + .32, .12, .28, { col: 0xb8b2a4, bottom: true, flat: 1 });
      B.box('concrete', 0, 3.32, Z + .15, w + .44, .18, .42, { col: 0xa6a094, bottom: true, flat: 1 });
      B.box('concrete', 0, 3.50, Z + .19, w + .52, .10, .48, { col: 0x8d887e, bottom: true, flat: 1 });
      this._stainDrips(0, 3.20, w * .9, .95, Z + .014, wp.x + f * 53, 0x17130e, Math.max(2, Math.round(w / 3.6)));
    });
    // Detailed side walls (previously bare flat slabs)
    for (const s of [-1, 1]) B.at(0, 0, 0, s * PI / 2, () => {
      const Z = w / 2 + .06, R = this._bRng(wp.x * 11 + wp.z * 19 + s * 7);
      B.wall('concrete', -d / 2 - .06, d / 2 + .06, 0, H, Z, [], 0, 0x969088);
      // Wrap base plinth & upper cornice moulding around both sides
      B.box('concrete', 0, 0, Z + .055, d + .22, .44, .14, { col: 0x8e8880, flat: 1 });
      B.box('concrete', 0, .44, Z + .075, d + .26, .08, .18, { col: 0x7a756c, flat: 1, bottom: true });
      B.box('concrete', 0, 3.20, Z + .08, d + .30, .12, .24, { col: 0xb0aa9e, bottom: true, flat: 1 });
      B.box('concrete', 0, 3.32, Z + .13, d + .40, .18, .36, { col: 0x9d978c, bottom: true, flat: 1 });
      B.box('concrete', 0, 3.50, Z + .16, d + .46, .10, .42, { col: 0x868077, bottom: true, flat: 1 });
      // Corner & mid pilasters + recessed blind bays / louver vents
      const nb = Math.max(2, Math.round(d / 3.8));
      for (let i = 0; i <= nb; i++) {
        const px = -d / 2 + i * d / nb;
        B.box('concrete', px, .44, Z + .045, i === 0 || i === nb ? .46 : .34, 2.76, .11, { col: 0xa29c92, flat: 1 });
        B.box('concrete', px, 3.04, Z + .065, i === 0 || i === nb ? .54 : .42, .16, .16, { col: 0x8f8a80, flat: 1, bottom: true });
      }
      for (let i = 0; i < nb; i++) {
        const cx = -d / 2 + (i + .5) * d / nb, bw = d / nb - .72;
        if (bw > .9) {
          B.box('concrete', cx, .82, Z + .02, bw, 2.02, .05, { col: 0x7d776f, flat: 1, bottom: true });
          B.box('concrete', cx, .74, Z + .06, bw + .14, .09, .14, { col: 0x9e988d, flat: 1, bottom: true });
          if (i % 2 === 1 && R() < .8) {
            // High steel foundation louver vent
            B.box('rubber', cx, 2.15, Z + .048, Math.min(1.1, bw * .62), .52, .03, { col: 0x161614, flat: 1, bottom: true });
            for (let k = 0; k < 5; k++) B.box('metal', cx, 2.19 + k * .095, Z + .07, Math.min(1.06, bw * .6), .024, .04, { col: 0x5c5b55, tilt: [.45, 0, 0], flat: 1, bottom: true });
          }
        }
      }
      // Vertical standpipe + utility conduit box + edge wear + rising damp grime
      const px = (R() - .5) * d * .45;
      B.pipe('metal', [[px, 3.25, Z + .12], [px, .1, Z + .12]], .05, 0x585852, 6);
      B.box('metal', px + .55, 1.35, Z + .08, .36, .52, .14, { col: 0x6f7068, flat: 1, bottom: true });
      this._grimeBand(-d / 2, d / 2, 0, 1.25, Z + .012, 0x15130e, wp.x + s * 41, Math.max(2, Math.round(d / 3.2)));
      this._stainDrips(0, 3.20, d * .88, 1.25, Z + .014, wp.x + s * 23, 0x18140f, Math.max(2, Math.round(d / 3.6)));
      if (R() < .65) this._edgeSpall((R() < .5 ? -1 : 1) * (d / 2 - .14), .5, 2.4, Z + .03, R() < .5 ? -1 : 1, R() * 999);
    });
  }
  /** Parapet that has lost pieces: courses drop away at random, leave exposed brick stubs, rebar & coping caps. */
  parapet(len, h, t, mt, col, sag = 0) {
    const B = this.B, dip = (x) => -sag * Math.cos(PI * clamp(x / len, -.5, .5)), n = Math.max(2, Math.round(len / .62));
    const R = this._bRng(len * 37.3 + h * 11.7 + sag * 101);
    let gone = 0;
    for (let i = 0; i < n; i++) {
      if (gone <= 0 && dr() < .07) gone = 1 + Math.floor(dr(3));
      const cut = gone-- > 0 ? dr(.1, .55) : 1, x = -len / 2 + (i + .5) * len / n;
      const shade = cut < 1 ? 0xffffff : new THREE.Color(col).multiplyScalar(.88 + R() * .2).getHex();
      B.box(cut < 1 ? 'brick' : mt, x, dip(x) - (sag ? .12 : 0), 0, len / n + .002, h * cut, t, { col: shade, flat: cut === 1, bevel: cut < 1 ? .025 : .001 });
      if (cut === 1) {
        const tilt = dr(-.012, .012);
        B.lod('d', () => B.box('concrete', x, h + dip(x), 0, len / n - .012, .085, t + .14, { col: 0xa6a094, tilt: [0, 0, tilt], bottom: true, flat: 1 }));
      } else {
        for (let k = 0; k < 3; k++) B.box('brick', x + dr(-.3, .3), 0, dr(-.35, .35), .21, .065, .1, { tilt: [dr(-.3, .3), dr(3), dr(-.2, .2)], flat: 1 });
        if (R() < .5) B.beam('metal', new V3(x + (R() - .5) * .2, h * cut + dip(x), 0), new V3(x + (R() - .5) * .3, h * cut + dip(x) + .22 + R() * .22, (R() - .5) * .08), .009, .007, 0x6f3e26, 4);
      }
    }
    // Corner piers framing parapet ends for stronger skyline silhouette
    for (const s of [-1, 1]) {
      const px = s * (len / 2 - .16), py = dip(px);
      B.box(mt, px, py - (sag ? .12 : 0), 0, .34, h + .14, t + .08, { col, flat: 1, bottom: true });
      B.box('concrete', px, py + h + .14 - (sag ? .12 : 0), 0, .44, .09, t + .16, { col: 0x9c968a, flat: 1, bottom: true });
    }
  }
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
      // front: door + broken/boarded recessed display windows
      const dx = o.door ?? this.rp([-hw * .45, 0, hw * .45]), z0 = hd - T / 2, spans = [[-hw + T, dx - .75], [dx + .75, hw - T]];
      const Rw = this._bRng(x * 13.7 + z * 29.1 + yaw * 11);
      wall(0, 2.7, z0, w - T * 2, H - 2.7, T); wall(dx, 2.5, z0, 1.5, .2, T);
      // Projecting storefront hood/transom ledge above the windows and doorway to break the flat facade band
      B.box('concrete', 0, 2.68, hd + .09, w + .18, .12, .22, { col: 0x9b958b, flat: 1, bottom: true });
      B.box('concrete', 0, 2.80, hd + .12, w + .24, .055, .28, { col: 0x827d74, flat: 1, bottom: true });
      // Rising damp grime along front, back & side bases
      this._grimeBand(-hw, hw, 0, .92, hd + .012, 0x16130e, x * 11 + z * 5, Math.max(2, Math.round(w / 3.2)));
      this._grimeBand(-hw, hw, 0, 1.05, -hd - .012, 0x16130e, x * 17 + z * 9, Math.max(2, Math.round(w / 3.2)));
      for (const [a, b] of spans) {
        const L = b - a; if (L < 2.2) { if (L > .05) wall((a + b) / 2, 0, z0, L, 2.7, T); continue; }
        wall(a + .2, 0, z0, .4, 2.7, T); wall(b - .2, 0, z0, .4, 2.7, T); const cx = (a + b) / 2, ww = L - .8; wall(cx, 0, z0, ww, .8, T);
        // Projecting stepped stone sill + under-sill drip lip + stall riser framing
        B.box('concrete', cx, .79, z0 + .06, ww + .16, .085, T + .22, { col: 0xa8a296, flat: 1, bottom: true });
        B.box('concrete', cx, .74, z0 + .09, ww + .22, .055, T + .28, { col: 0x868077, flat: 1, bottom: true });
        B.box('concrete', cx, 0, hd + .045, ww + .06, .14, .10, { col: 0x767068, flat: 1 });
        B.box('brick', cx, .14, hd + .035, ww - .06, .58, .065, { col: 0xbfa999, bottom: true, flat: 1 });
        // Stall riser divider stiles
        const ns = Math.max(2, Math.round(ww / 1.4));
        for (let k = 0; k <= ns; k++) B.box('concrete', cx - ww / 2 + k * ww / ns, .12, hd + .055, .09, .62, .09, { col: 0x8e887e, flat: 1, bottom: true });
        this._stainDrips(cx, .74, ww * .88, .55, hd + .018, x + cx * 13 + z, 0x1a150f, 2);
        // Deeper anodized metal storefront mullion framing
        { const fr = 0x52504a, dk = 0x3b3a36, zf = z0 - .02, m = Math.max(2, Math.round(ww / 1.1));
          for (let k = 0; k <= m; k++) B.box('metal', cx - ww / 2 + .03 + k * (ww - .06) / m, .86, zf, .068, 1.84, .10, { col: k === 0 || k === m ? dk : fr, flat: 1 });
          for (const yy of [.86, 2.12, 2.65]) B.box('metal', cx, yy, zf, ww, .062, .11, { col: dk, bottom: true, flat: 1 });
          for (let k = 0; k < m; k++) if (dr() < .62) { const xx = cx - ww / 2 + .03 + (k + .5) * (ww - .06) / m; B.box('carglass', xx, 2.16, zf, (ww - .06) / m - .05, .49, .012, { flat: 1 }); }
        }
        const st = this.r();
        if (st < .35) {
          for (let k = 0; k < 4; k++) { this.rr(-.1, .1); this.rr(-.07, .07); }
          this._boardPanel(cx, .86, ww + .18, 1.82, hd + .01, x * 19 + cx * 7 + z, { rows: 5, allowGap: true, xBrace: Rw() < .65, back: false });
          B.solid(cx, .8, z0, ww, 1.9, .1, { mat: 'wood', novault: 1 });
        } else {
          for (let k = 0; k < 9; k++) { this.rr(.12, .5); this.rr(-ww / 2 + .1, ww / 2 - .1); }
          this._glassShards(cx, .88, ww - .1, 1.74, z0 - .02, x * 23 + cx * 11 + z, 11);
        }
      }
      if (this.r() < .55 || o.frontDoor) this.addDoor(dx, z0, 0); else this.doorFrame(dx, z0, 0, new THREE.Color(0xa08a70));
      // roof + parapet (reachable from stacked containers)
      B.box('concrete', 0, H, 0, w + .1, .3, d + .1, { solid: true, mat: 'concrete', novault: 0, bottom: true, col: 0x9d9a94 }); this.trimShop(w, d, H, wc); const wx = B.world(0, 0, 0);
      this.interiors.push({ x: wx.x, z: wx.z, w: w - T * 1.4, d: d - T * 1.4, yaw: B.yaw, kind: o.kind, lamp: !!o.lamp, h: wx.y + H + .25 });
      if (!o.floors) { this._roofDetail(w, d, H + .3, wx.x * 13 + wx.z * 29 + w); for (const s of [-1, 1]) { B.solid(s * (hw - .1), H + .3, 0, .25, .5, d, { mat: 'concrete' }); B.at(s * (hw - .1), H + .3, 0, PI / 2, () => this.parapet(d, .43, .25, wm, wc)); B.solid(0, H + .3, s * (hd - .1), w, .5, .25, { mat: 'concrete' }); B.at(0, H + .3, s * (hd - .1), 0, () => this.parapet(w, .43, .25, wm, wc)); } this.hvac(this.rr(-hw + 2, hw - 2), H + .3, this.rr(-hd + 2, hd - 2)); if (o.roofCrate) this.addCrate(-hw + 1.4, -hd + 1.5, .5, 'ammo', H + .3); this.addLadder(hw + .14, -hd + 1.5, H + .35, PI / 2); const rp = B.world(hw * .35, H + .3, -hd * .2), rk = this.rp(['med', 'pistol', 'shotgun', 'battery', 'scrap']), rm = this._makePickupMesh(rk, rp.x, rp.y, rp.z, this.rr(0, TAU)); this.root.add(rm); this.pickups = this.pickups || []; this.pickups.push({ p: new V3(rp.x, rp.y + .08, rp.z), mesh: rm, kind: rk, taken: false }); }
      else { const fh = o.floors * 3.25; B.solid(0, H + .3, 0, w, fh, d, { mat: 'concrete', novault: 1 }); this.storeys(w, d, H + .3, o.floors); this.crown(w, d, H + .3 + fh); }
      // signage, blade sign, gooseneck lamps & awning
      if (o.sign === null) { if (o.kind !== 'shelter') B.box('graf', 1.5, 2.75, hd + .012, 6, 1, .004, { uv: this.gr(1) }); B.lod('i', () => this.furnish(o.kind, w - T * 2, d - T * 2, dx, bx)); const p = B.world(0, 3.1, -.5); B.geo('glow', SphG(.07), 0, 3.24, -.5, 0, 0, 0, 1, 1, 1, o.lamp); this.sources.push({ p, c: new THREE.Color(o.lamp), i: o.kind === 'shelter' ? 12 : 7, d: o.kind === 'shelter' ? 13 : 9, f: o.lampF || 'sick', up: .6, in: 1 }); return; }
      const si = o.sign ?? 0, sv = 1 - (si + 1) / 8, lit = o.lit, sw = Math.min(w * .62, 7.2);
      // Framed sign cabinet with protruding bezel lips, corner brackets & rust drip streaks
      B.box('metal', 0, 2.94, hd + .12, sw + .22, 1.04, .22, { col: 0x2f2f2d, bottom: true, flat: 1 });
      B.box(lit ? 'signLit' : 'sign', 0, 3.03, hd + .236, sw, .86, .02, { uv: [[0, sv], [1, sv], [1, sv + 1 / 8], [0, sv + 1 / 8]] });
      for (const s of [-1, 1]) B.box('metal', s * (sw / 2 + .07), 2.94, hd + .23, .09, 1.04, .06, { col: 0x45433d, flat: 1, bottom: true });
      B.box('metal', 0, 3.92, hd + .24, sw + .24, .07, .12, { col: 0x3b3934, flat: 1, bottom: true });
      B.box('metal', 0, 2.92, hd + .24, sw + .24, .07, .10, { col: 0x3b3934, flat: 1, bottom: true });
      this._stainDrips(0, 2.92, sw * .92, .65, hd + .018, x * 5 + si * 19, 0x21180f, 3);
      // Gooseneck sign lamps protruding clear of cornice overhang (decorative metal shades, no extra real lights)
      const nLamp = sw > 4.2 ? 3 : 2;
      for (let i = 0; i < nLamp; i++) {
        const lx = (i - (nLamp - 1) / 2) * (sw * .68 / Math.max(1, nLamp - 1));
        B.beam('metal', new V3(lx, 3.80, hd + .08), new V3(lx, 3.92, hd + .52), .018, .016, 0x35332f, 5);
        B.beam('metal', new V3(lx, 3.92, hd + .52), new V3(lx, 3.74, hd + .62), .016, .014, 0x35332f, 5);
        B.geo('metal', new THREE.ConeGeometry(.16, .13, 9, 1, true), lx, 3.68, hd + .63, .18, 0, 0, 1, 1, 1, 0x45433c);
      }
      // Projecting vertical blade sign on one corner pilaster for rich street-level silhouette
      if (Rw() < .58) {
        const bs = Rw() < .5 ? -1 : 1, bx0 = bs * (hw - .18);
        B.beam('metal', new V3(bx0, 3.68, hd + .08), new V3(bx0, 3.68, hd + .96), .018, .018, 0x3a3732, 5);
        B.beam('metal', new V3(bx0, 2.84, hd + .08), new V3(bx0, 2.84, hd + .96), .018, .018, 0x3a3732, 5);
        B.box('metal', bx0, 2.78, hd + .68, .08, .96, .58, { col: 0x2c2a27, flat: 1, bottom: true });
        for (const fs of [-1, 1]) B.box(lit ? 'signLit' : 'sign', bx0 + fs * .044, 2.86, hd + .68, .012, .8, .48, { uv: [[0, sv], [1, sv], [1, sv + 1 / 8], [0, sv + 1 / 8]] });
      }
      if (lit) this.sources.push({ p: B.world(0, 3.1, hd + 1.1), c: new THREE.Color([0x6fe0b0, 0xff5040, 0xffb040, 0xff8040, 0xffe8c0, 0x70b8ff, 0xa0e060, 0xff5040][si]), i: 4, d: 8, f: 'neon', night: 1 });
      if (!lit && this.r() < .6) {
        const ac = this.rp([0x9d4a40, 0x5c7a6c, 0x7d7a6a]), at = this.rr(-.03, .03), aw = w * .8, sd = dr(50), n = 18;
        const f = (i, j) => { const u = i / n - .5, v = j / 5; return [u * aw, 2.9 - v * .52 + u * aw * at - .12 * Math.sin(v * PI) * (.6 + .4 * Math.cos(u * 22)) - (j === 5 ? Math.max(0, lump(u * 9 + sd, 1, 1) - .55) * .45 : 0), hd + .08 + v * 1.62]; };
        const cell = (i, j) => lump(i * .42 + sd, j * .5, 2) > .82 ? null : { col: Math.floor(i / 2) % 2 ? 0x9e9788 : ac };
        B.grid('cloth', n, 5, f, { cell, flip: true });
        B.grid('cloth', n, 1, (i, j) => { const p = f(i, 5); return [p[0], p[1] - j * (.22 + .05 * Math.cos(i * PI)), p[2]]; }, { cell: (i) => cell(i, 4), flip: true });
        // Non-degenerate triangular side cheek flaps closing the awning ends
        for (const e of [0, n]) {
          const p0 = f(e, 0), p1 = f(e, 5), p2 = [p0[0], p1[1], p0[2]], cCol = e === 0 ? ac : 0x8d8578;
          const tg = new THREE.BufferGeometry();
          tg.setAttribute('position', new THREE.Float32BufferAttribute(e === n ? [...p0, ...p2, ...p1] : [...p0, ...p1, ...p2], 3));
          tg.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0], 2));
          tg.computeVertexNormals();
          B.geo('cloth', tg, 0, 0, 0, 0, 0, 0, 1, 1, 1, cCol);
        }
        // Wall ledger rail, front roller bar & proper wall-anchored folding arms
        B.box('metal', 0, 2.86, hd + .08, aw + .16, .09, .09, { col: 0x3b3934, flat: 1, bottom: true });
        B.beam('metal', new V3(-aw / 2, 2.36 - aw / 2 * at, hd + 1.70), new V3(aw / 2, 2.36 + aw / 2 * at, hd + 1.70), .022, .022, 0x4b4842, 6);
        for (const e of [-1, 0, 1]) {
          const ex = e * aw / 2 * .96, ey = 2.35 + ex * at;
          B.beam('metal', new V3(ex, ey, hd + 1.68), new V3(ex, 2.86, hd + .08), .02, .02, 0x4b4842, 6);
          B.beam('metal', new V3(ex, ey - .04, hd + .86), new V3(ex, 2.28, hd + .06), .016, .016, 0x423f39, 5);
        }
        this._stainDrips(0, 2.84, aw * .9, .52, hd + .016, sd * 13, 0x18130e, 3);
      }
      B.lod('i', () => this.furnish(o.kind || 'store', w - T * 2, d - T * 2, dx, bx)); if (this.r() < .75) B.box('graf', -hw + 2.4, .5, -hd - .012, 4, .9, .004, { uv: this.gr(Math.floor(this.r() * 8)) });
      if (o.lamp) { const p = B.world(0, 3.1, -.5); B.beam('rubber', new V3(0, 4, -.5), new V3(0, 3.35, -.5), .012, .012, 0x222222, 4); B.geo('metal', new THREE.ConeGeometry(.22, .16, 12, 1, true), 0, 3.32, -.5, 0, 0, 0, 1, 1, 1, 0x555550); B.geo('glow', SphG(.07), 0, 3.24, -.5, 0, 0, 0, 1, 1, 1, o.lamp); this.sources.push({ p, c: new THREE.Color(o.lamp), i: o.lampF ? 7 : 5, d: 9, f: o.lampF || 'sick', up: .38, in: 1 }); }
    });
  }
  /** Shelf stock: tins in stacks, bottles, dented cartons. */
  goods(k, x, y, z, s, h, col, a, fallen) { const _t = this.B.tag; this.B.tag = this.B.tag || 'i';
    const B = this.B; if (k === 0) { const r = s * .32, n = 1 + Math.floor(dr(3)); for (let i = 0; i < n; i++) for (let q = 0; q < 1 + Math.floor(dr(2.4)); q++) { const f = fallen && q === 0; B.lathe('metal', x + (i - n / 2) * r * 2.1, y + (f ? r : q * r * 2.4), z + dr(-.02, .02), [[r * .97, 0], [r * .97, r * 2.35], [r * .86, r * 2.28], [0, r * 2.28]], 9, col); } }
    else if (k === 1) { for (let i = 0; i < 2 + Math.floor(dr(3)); i++) { const r = .035, H = .2 + dr(.08); B.lathe('glass', x + (i - 1) * .085, y, z + dr(-.05, .05), [[r, 0], [r, H * .6], [r * .4, H * .78], [r * .38, H], [0, H]], 7, dpick([0x6a8a5a, 0x9a6a3a, 0xc0c8c0])); } }
    else { B.box('cloth', x, y, z, s, h, .16, { col, tilt: [0, a, fallen ? 1.4 : dr(-.04, .04)], flat: 1 }); B.box('cloth', x, y + h * .3, z + (z > 0 ? .0805 : -.0805), s * .8, h * .35, .003, { col: 0xc8c0a8, tilt: [0, 0, 0], flat: 1, bottom: true }); }
    this.B.tag = _t;
  }
  /** Suspended ceiling with missing tiles, joists and wiring above, skirting, pipe runs, plaster scars. */
  dressRoom(hw, hd) { const _t = this.B.tag; this.B.tag = this.B.tag || 'i';
    const B = this.B, g = 1.2, nx = Math.floor(hw * 2 / g), nz = Math.floor(hd * 2 / g), H = 3.62; for (let i = 0; i < Math.floor(hw * 2 / .9); i++) B.box('wood', -hw + .45 + i * .9, 3.78, 0, .09, .22, hd * 2, { col: 0x8a7a68, bottom: true, flat: 1 });
    for (let i = 0; i <= nx; i++) B.box('metal', -hw + i * hw * 2 / nx, H, 0, .035, .035, hd * 2, { col: 0xa8a69a, flat: 1, bottom: true }); for (let j = 0; j <= nz; j++) B.box('metal', 0, H, -hd + j * hd * 2 / nz, hw * 2, .035, .035, { col: 0xa8a69a, flat: 1, bottom: true });
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const q = lump(i * .55 + hw * 3, j * .55 + hd, 1), x = -hw + (i + .5) * hw * 2 / nx, z = -hd + (j + .5) * hd * 2 / nz; if (q > .58) { if (dr() < .3) B.box('plaster', x + dr(-.2, .2), H - .42, z, g * .92, .02, g * .9, { col: 0xb8b4a4, tilt: [0, dr(-.2, .2), dr(.6, 1.0)], bottom: true }); else if (dr() < .4) B.beam('rubber', new V3(x, 3.8, z), new V3(x + dr(-.3, .3), dr(2.5, 3.2), z + dr(-.3, .3)), .008, .008, 0x333333, 4); if (dr() < .35) for (let k = 0; k < 4; k++) B.box('plaster', x + dr(-.6, .6), .03, z + dr(-.6, .6), dr(.12, .5), .02, dr(.1, .4), { col: 0xb8b4a4, tilt: [dr(-.1, .1), dr(3), dr(-.1, .1)] }); continue; } { const c = new THREE.Color(0xc0bcac).multiplyScalar(dr(.7, 1)).getHex(), a = dr(-.012, .012), b = dr(-.012, .012), X = hw / nx - .015, Z = hd / nz - .015, y = (u, v) => H + .02 - a * v + b * u; B.quad('plaster', [x - X, y(-X, -Z), z - Z], [x + X, y(X, -Z), z - Z], [x + X, y(X, Z), z + Z], [x - X, y(-X, Z), z + Z], c); } }
    for (const s of [-1, 1]) { B.box('wood', s * (hw - .035), 0, 0, .025, .13, hd * 2, { col: 0x9a8a74, bevel: .005 }); B.box('wood', s * (hw - .035), .95, 0, .03, .07, hd * 2, { col: 0x9a8a74, bevel: .006, bottom: true }); } B.pipe('metal', [[-hw + .1, .02, -hd + .12], [-hw + .1, 3.5, -hd + .12], [hw - .1, 3.5, -hd + .12]], .035, 0x8a7a6a); for (const x of [-hw * .4, hw * .5]) { B.box('metal', x, H - .06, hd * .2, 1.2, .07, .3, { col: 0xb8b6aa, bottom: true, tilt: [0, 0, dr() < .4 ? .16 : 0] }); for (const s of [-.07, .07]) B.cyl('plaster', x, H - .08, hd * .2 + s, .018, .018, 1.12, 0xd8d8d0, 8, 0, PI / 2); }
    this.B.tag = _t;
  }
  furnish(kind, w, d, dx, bx) {
    const B = this.B, hw = w / 2, hd = d / 2, solid = (e = {}) => ({ solid: true, mat: 'wood', ...e }), wp = B.world(0, 0, 0), sd = Math.abs(wp.x * 1.31 + wp.z * 2.17), own = (k, fn) => this.own(sd + k * 13.7, fn); this._room = 1;
    const shelf = (x, z, yaw, L) => B.at(x, 0, z, yaw, () => {
      B.box('metal', 0, .06, 0, L, 1.69, .012, { col: 0xa9a79a, flat: 1 }); for (const e of [-1, 0, 1]) B.box('metal', e * (L / 2 - .03), 0, 0, .05, 1.8, .06, { col: 0x85847a, flat: 1 });
      for (const yy of [.12, .55, .98, 1.4]) for (const s of [-1, 1]) B.box('sign', 0, yy - .012, s * .315, L - .06, .055, .008, { uv: [[.2, .01], [.6, .01], [.6, .02], [.2, .02]] });
      for (const y of [.12, .55, .98, 1.4]) { B.box('metal', 0, y, 0, L, .035, .62, { col: 0xb2b0a4, bottom: true, flat: 1 }); for (let i = 0; i < L * 2.4; i++) if (this.r() < .42) { const s = this.rr(.1, .24); this.goods(this.rp([0, 1, 2]), this.rr(-L / 2 + .15, L / 2 - .15), y + .035, this.rp([-1, 1]) * .17, s, this.rr(.1, .27), this.rp([0xa8463a, 0x5a7a8a, 0xb5a15a, 0xb0aa9a, 0x4a6048]), this.rr(-.5, .5), this.r() < .2); } }
      for (const s of [-1, 1]) { B.box('metal', s * L / 2, 0, 0, .03, 1.78, .56, { col: 0x8a887c, flat: 1 }); B.box('metal', s * (L / 2 + .02), .1, 0, .015, 1.5, .4, { col: 0xa8a290, flat: 1 }); }
      own(x + 3, () => {                      // kick plates, slotted uprights, price tickets, what the looters left, and end-of-aisle posters
        for (const s of [-1, 1]) { B.box('metal', 0, .005, s * .27, L - .04, .11, .012, { col: 0x5c5a52, flat: 1 }); for (const e of [-1, 0, 1]) B.box('rubber', e * (L / 2 - .03), .2, s * .032, .008, 1.5, .002, { flat: 1 }); for (const y of [.12, .55, .98, 1.4]) for (let q = 0; q < L * 1.5; q++) if (dr() < .6) B.box('cloth', dr(-L / 2 + .1, L / 2 - .1), y - .008, s * .322, .07, .042, .002, { col: dpick([0xe8e0c4, 0xd8c040, 0xe0d8d0]), flat: 1, tilt: [0, 0, dr(-.12, .12)] }); }
        for (const y of [.155, .585, 1.015, 1.435]) for (const s of [-1, 1]) for (let q = 0; q < L * 1.2; q++) { const X = dr(-L / 2 + .2, L / 2 - .2), k = dr(); if (k < .5) B.box('cloth', X, y, s * dr(.12, .2), dr(.14, .26), dr(.09, .24), dr(.12, .2), { col: dpick([0xa88a5e, 0x96774c, 0xb49a6c]), tilt: [0, dr(-.4, .4), 0], flat: 1 }); else if (k < .72) for (let i = 0; i < 2; i++) B.cyl('metal', X + i * .085, y + .055, s * .2 + dr(-.03, .03), .038, .038, .11, dpick([0xb04a38, 0xc8b468, 0x7890a0, 0xb8b4a8]), 5); }
        for (const s of [-1, 1]) { const c = dpick([0xb8452f, 0x3f6f78, 0xc8a83c]); B.box('cloth', s * (L / 2 + .0295), .78, .02, .003, .62, .36, { col: 0xd8d0b8, flat: 1, tilt: [dr(-.05, .05), 0, 0] }); B.box('cloth', s * (L / 2 + .0318), 1.18, .02, .003, .15, .31, { col: c, flat: 1 }); for (const q of [0, 1, 2]) B.box('cloth', s * (L / 2 + .0318), .86 + q * .09, .02, .003, .03, .3 - q * .05, { col: 0x5a5448, flat: 1 }); }
        for (let q = 0; q < 7; q++) { const X = dr(-L / 2, L / 2), Z = dpick([-1, 1]) * dr(.4, .72); q % 2 ? B.cyl('metal', X, .042, Z, .038, .038, .11, dpick([0xb04a38, 0xc8b468, 0x9aa8a8]), 7, PI / 2, dr(-1, 1)) : B.box('cloth', X, 0, Z, dr(.12, .22), dr(.06, .12), dr(.1, .18), { col: dpick([0xa8463a, 0xa88a5e, 0xc0b48a]), tilt: [0, dr(3), dr(-.1, .1)], flat: 1 }); }
      });
      B.solid(0, 0, 0, L + .05, 1.78, .62, { mat: 'metal', novault: 1 }); });
    const spots = [[-hw + .75, -hd + .7], [hw - .75, -hd + .7], [-hw + .75, .3], [hw - .75, .3]].filter(([a, b]) => bx === null || Math.abs(a - bx) > 1.35 || b > -hd + 1.5);
    const cr = (i, k) => { const s = spots[i % spots.length]; if (s) this.addCrate(s[0], s[1], s[0] < 0 ? PI / 2 : -PI / 2, k); };
    if (kind === 'store') { const n = Math.max(1, Math.floor((w - 3.4) / 2.6)); for (let i = 0; i < n; i++) { const x = (i - (n - 1) / 2) * 2.6; if (Math.abs(x - dx) < .4 && n < 3) continue; shelf(x, -.6, PI / 2 + (this.r() < .2 ? .25 : 0), Math.min(3.6, d - 5)); } const cx = dx > 0 ? -hw + 1.9 : hw - 1.9; B.solid(cx, 0, hd - 2, 2.2, 1.0, .65, { mat: 'wood' }); own(1, () => B.at(cx, 0, hd - 2, 0, () => { this.counter(2.2, 1.0, .65, 0x9c8a72, 0x7a6a56, 1); this.till(.3, 1.0, 0); for (let i = 0; i < 6; i++) B.box('cloth', -.75 + dr(-.2, .3), 1.0 + i * .006, dr(-.1, .1), .2, .004, .27, { col: 0xd8d0bc, tilt: [0, dr(3), 0], flat: 1 }); })); cr(0, 'supply'); if (this.r() < .6) cr(1, this.rp(['medical', 'ammo'])); }
    else if (kind === 'diner') {
      B.solid(0, 0, -hd + 2.1, w - 4, 1.05, .6, { mat: 'wood' }); own(1, () => B.at(0, 0, -hd + 2.1, 0, () => { const L = w - 4; this.counter(L, 1.05, .6, 0xb8a88c, 0x8e2c22, 0); this.till(L * .32, 1.05, -.05); for (let i = 0; i < 4; i++) { const X = -L / 2 + .5 + i * (L - 1) / 3.6; B.box('metal', X, 1.05, .08, .12, .13, .09, { col: 0xb8b8b0, bevel: .01 }); B.box('cloth', X, 1.06, .08, .09, .13, .095, { col: 0xe0dccc, flat: 1 }); for (const q of [0, 1]) B.lathe('glass', X + .13 + q * .06, 1.05, .1, [[0, 0], [.024, 0], [.024, .11], [.012, .14], [0, .15]], 7, q ? 0xc03a28 : 0xc8a030); if (dr() < .7) B.lathe('plaster', X + .4, 1.05, dr(-.1, .1), [[0, 0], [.05, .004], [.11, .02], [.10, .02], [.05, .012], [0, .012]], 12, 0xd8d4c4); B.lathe('plaster', X + .62, 1.05, dr(-.1, .14), [[0, 0], [.03, 0], [.04, .085], [.034, .085], [.028, .01], [0, .01]], 9, 0xd0ccbc); } }));
      for (let i = 0; i < 5; i++) { const x = (i - 2) * 1.2, z = -hd + 2.9; own(20 + i, () => { const c = dr() < .8 ? 0xa02c22 : 0x7c2a22, ch = 0xc4c4bc; B.lathe('metal', x, 0, z, [[.2, 0], [.19, .025], [.05, .06], [.035, .10], [.035, .56], [.16, .64]], 10, ch); B.geo('metal', this._sr || (this._sr = new THREE.TorusGeometry(.14, .011, 4, 10)), x, .22, z, PI / 2, 0, 0, 1, 1, 1, ch); for (let q = 0; q < 3; q++) B.beam('metal', new V3(x, .22, z), new V3(x + Math.cos(q * 2.1) * .14, .22, z + Math.sin(q * 2.1) * .14), .007, .007, ch, 4); B.lathe('metal', x, .635, z, [[.185, 0], [.195, .02], [.185, .05]], 12, 0xd4d4cc); B.lathe('cloth', x, .675, z, [[.19, 0], [.2, .022], [.185, .05], [.12, .068], [0, .06]], 12, c, i + 1); if (dr() < .6) B.box('cloth', x + dr(-.06, .06), .734, z + dr(-.05, .05), .15, .004, .02, { col: 0xc8bea4, tilt: [0, dr(3), 0], flat: 1 }); }); }
      for (const s of [-1, 1]) for (const zz of [hd - 2.4]) { const x = s * (hw - 1.3); own(30 + s, () => { B.box('wood', x, .7, zz, 1.1, .045, .75, { col: 0xc8bca0, bevel: .012, bottom: true }); B.box('metal', x, .705, zz, 1.115, .03, .765, { col: 0xc0c0b8, bottom: true, flat: 1 }); B.lathe('metal', x, 0, zz, [[.24, 0], [.24, .015], [.06, .05], [.04, .1], [.04, .62], [.14, .69]], 12, 0xa8a8a0); B.box('metal', x - s * -.42, .745, zz, .1, .12, .08, { col: 0xb8b8b0 }); B.lathe('plaster', x, .745, zz + .2, [[0, 0], [.05, .004], [.12, .022], [.11, .022], [.05, .012], [0, .012]], 12, 0xd8d4c4);
        for (const q of [-1, 1]) { const c = 0x9a3026, z1 = zz + q * .85; B.box('wood', x, 0, z1, 1.18, .3, .46, { col: 0x5a4636 }); B.box('metal', x, .28, z1, 1.2, .03, .48, { col: 0xb0b0a8, flat: 1 }); for (const e of [-1, 1]) B.clothGrid('cloth', 5, 4, (u, v) => { const a = Math.min(u, 1 - u) * 5, b = Math.min(v, 1 - v) * 4, k = Math.min(1, a, b); return [x + e * .3 + (u - .5) * .59, .30 + .17 * Math.pow(k, .4) - .03 * Math.sin(u * PI) * Math.sin(v * PI) * dr(.4, 1), z1 + (.5 - v) * .5]; }, { col: c, colFn: (u, v, p, C) => C.multiplyScalar(.7 + .6 * lump(p.x * 9, 1, p.z * 9)) }); for (let k = 0; k < 5; k++) B.box('cloth', x - .48 + k * .24, .46, zz + q * 1.06, .235, .62, .13, { col: new THREE.Color(c).multiplyScalar(dr(.75, 1.1)).getHex(), flat: 1 }); B.box('metal', x, 1.075, zz + q * 1.06, 1.22, .025, .14, { col: 0xb8b8b0, flat: 1, bottom: true }); } }); B.solid(x, 0, zz, 1.2, .85, 2.2, { mat: 'wood' }); } cr(0, 'supply'); }
    else if (kind === 'ward') { for (let i = 0; i < Math.floor((d - 3) / 1.9); i++) for (const s of [-1, 1]) { const zz = -hd + 2.3 + i * 1.9, x = s * (hw - 1.25); if (s * dx > 0 && zz > hd - 2.4) continue; const col = this.rp([0xb5b0a0, 0x8a3a30, 0xa09a88]); B.solid(x, 0, zz, 1.9, .64, .8, { mat: 'cloth' }); const occ = this.r() < .4; own(40 + i * 2 + s, () => B.at(x, 0, zz, s > 0 ? 0 : PI, () => this.cot(col, occ))); if (occ) B.at(x, .55, zz, PI / 2, () => this.bodybag(0, 0, PI / 2)); } const s = [bx !== null && bx > 0 ? -1.2 : 1.2, -hd + .7]; this.addCrate(s[0], s[1], 0, 'medical'); }
    else if (kind === 'stock') { for (let i = 0; i < 9; i++) { const x = this.rr(-hw + 1, hw - 1), z = this.rr(-hd + 1.6, hd - 2); if (Math.abs(x - dx) > 1.4 && (bx === null || Math.abs(x - bx) > 1.4)) { const s = this.rr(.7, 1.1); this.crateProp(x, z, s); if (this.r() < .4) { const a = this.rr(0, 1); own(60 + i, () => this.slatCrate(x, s + .018, z, s * .7, a, dpick([0xcabba5, 0xa89a80, 0x8f9a78]), false)); } else own(80 + i, () => { if (dr() < .6) for (let q = 0; q < 2; q++) B.box('cloth', x + (q - .5) * s * .4, s + .018, z + dr(-.1, .1), s * .34, dr(.16, .3), s * .4, { col: dpick([0xa88a5e, 0x96774c]), tilt: [0, dr(-.3, .3), 0] }); }); } } cr(0, 'ammo'); cr(1, 'supply'); }
    else if (kind === 'shelter') {
      this._room = 0; B.box('wood', hw - .6, .82, -1, .8, .08, 2.6, {}); for (const q of [-1, 1]) B.box('wood', hw - .6, 0, -1 + q * 1.15, .7, .82, .1); B.box('metal', hw - .5, .9, -1.6, .4, .3, .5, { col: 0x5a5f58 }); B.box('metal', hw - .75, .9, -.5, .2, .06, .5, { col: 0xa04030 }); B.solid(hw - .6, 0, -1, .8, .92, 2.6, { mat: 'wood' }); this.bench = B.world(hw - .8, .9, -1).clone();
      for (const s of [0, 1]) { B.box('metal', -hw + 1, .35, -hd + 1.2 + s * 2, 1.9, .06, .8, { col: 0x6a6f68 }); B.box('cloth', -hw + 1, .41, -hd + 1.2 + s * 2, 1.85, .13, .76, { col: 0x5e6650 }); B.box('cloth', -hw + .3, .54, -hd + 1.2 + s * 2, .4, .1, .6, { col: 0xa8a493 }); B.solid(-hw + 1, 0, -hd + 1.2 + s * 2, 1.9, .55, .8, { mat: 'cloth' }); }
      B.box('wood', -.5, 0, hd - 2.2, 1.6, .78, .9, solid()); B.box('cloth', -.5, .785, hd - 2.2, 1.2, .006, .75, { col: 0x9aa58e, tilt: [0, .12, 0] }); this.crateProp(-hw + .7, hd - .8, .8); this.crateProp(-hw + 1.6, hd - .7, .7); this.addCrate(1.6, -hd + .6, 0, 'medical'); return;
    }
    this.dressRoom(hw, hd); own(2, () => this.setDress(kind, hw, hd, dx, bx));
    this.papers(0, 0, Math.min(hw, hd) - .5, 14); if (this.r() < .5) this.bodybag(this.rr(-1.5, 1.5), this.rr(-1, 2), this.rr(0, 3)); this.rubble(this.rr(-hw + 1, hw - 1), this.rr(0, hd - 1), .9, 7);
    this._room = 0; this.roomLight(hw, hd); this.dayGlow(hw, hd, dx);
  }
  /** Shop counter standing at the origin, customers on +z: framed panels, kick board, worn top with a metal edge. */
  counter(L, H, D, col, top, plain) {
    const B = this.B, n = Math.max(2, Math.round(L / .8)), K = (c, k) => new THREE.Color(c).multiplyScalar(k).getHex(); B.box('wood', 0, .1, 0, L - .04, H - .15, D - .05, { col: K(col, .62), flat: 1 }); B.box('metal', 0, 0, -.02, L - .1, .11, D - .1, { col: 0x4c4a44, flat: 1 });
    for (const f of [-1, 1]) { for (let i = 0; i <= n; i++) B.box('wood', -L / 2 + .045 + i * (L - .09) / n, .1, f * (D / 2 - .02), .09, H - .15, .036, { col: K(col, dr(.85, 1.1)), bevel: .006 }); for (const y of [.1, H - .15]) B.box('wood', 0, y, f * (D / 2 - .018), L - .02, .1, .032, { col: K(col, dr(.85, 1.05)), bevel: .006 }); for (let i = 0; i < n; i++) if (dr() < .88) B.box('wood', -L / 2 + .045 + (i + .5) * (L - .09) / n, .24, f * (D / 2 - .027), (L - .09) / n - .2, H - .44, .014, { col: plain ? K(col, dr(.75, 1)) : K(0x9a3a2c, dr(.75, 1.1)), bevel: .004 }); }
    for (const s of [-1, 1]) B.box('wood', s * (L / 2 - .012), .02, 0, .03, H - .07, D - .02, { col: K(col, .9), bevel: .005 });
    B.box('wood', 0, H - .045, 0, L + .05, .045, D + .05, { col: K(top, 1.5), bevel: .012, bottom: true }); B.box('metal', 0, H - .036, 0, L + .062, .026, D + .062, { col: 0xb0aea4, flat: 1, bottom: true }); if (!plain) { B.pipe('metal', [[-L / 2 + .1, .17, D / 2 + .09], [L / 2 - .1, .17, D / 2 + .09]], .018, 0xb8a878); for (let i = 0; i < 5; i++) B.box('metal', -L / 2 + .3 + i * (L - .6) / 4, .155, D / 2 + .04, .02, .03, .12, { col: 0x9a8c64, flat: 1, bottom: true }); }
  }
  /** Old cash register with its drawer pulled out. */
  till(x, y, z) { const B = this.B; B.at(x, y, z, dr(-.25, .25), () => { B.box('metal', 0, 0, 0, .42, .12, .36, { col: 0x8a8c84 }); B.box('metal', 0, .02, .16, .36, .07, .22, { col: 0x5a5a54 }); B.box('metal', 0, .12, -.06, .38, .12, .22, { col: 0x9a9c92, tilt: [.35, 0, 0] }); B.box('metal', 0, .2, -.13, .3, .11, .08, { col: 0x74766e }); B.box('rubber', 0, .23, -.088, .24, .05, .004, { flat: 1 }); for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) B.box('plaster', -.12 + i * .055, .205 + j * .018, .045 - j * .05, .036, .014, .032, { col: j ? 0xd8d4c4 : 0xa84030, tilt: [.35, 0, 0], flat: 1 }); }); }
  /** Hospital cot, head at +x: tube frame, sagging mattress, thrown-back blanket, pillow, drip stand. */
  cot(col, occ) {
    const B = this.B, m = 0xb8bcb4, T = (a, b, r = .016) => B.beam('metal', new V3(...a), new V3(...b), r, r, m, r > .012 ? 5 : 3), sd = dr(50), st = new THREE.Color(0x5a2a1c), SH = new THREE.Color(0xcfc8b4), BL = new THREE.Color(col);
    for (const q of [-1, 1]) { T([-.93, .42, q * .37], [.93, .42, q * .37], .02); for (const e of [-1, 1]) { T([e * .9, .03, q * .36], [e * .9, e > 0 ? 1.0 : .78, q * .36], .018); B.cyl('rubber', e * .9, .03, q * .36, .03, .03, .025, 0xffffff, 6, PI / 2); } } for (const e of [-1, 1]) { const h = e > 0 ? 1.0 : .78; T([e * .9, h, -.36], [e * .9, h, .36], .018); T([e * .9, .5, -.36], [e * .9, .5, .36], .012); for (let i = 1; i < 6; i++) T([e * .9, .5, -.36 + i * .12], [e * .9, h, -.36 + i * .12], .007); } for (let i = 0; i < 7; i++) B.box('metal', -.75 + i * .25, .415, 0, .05, .008, .72, { col: 0x8c9088, flat: 1, bottom: true });
    B.clothGrid('cloth', 12, 7, (u, v) => { const k = Math.min(1, Math.min(u, 1 - u) * 12, Math.min(v, 1 - v) * 7), X = (u - .5) * 1.78, Z = (.5 - v) * .76; return [X, .43 + .115 * Math.pow(k, .45) - .018 * Math.exp(-X * X * 3 - Z * Z * 9) + (lump(u * 7 + sd, 1, v * 5) - .5) * .012 * k, Z]; }, { colFn: (u, v, p, C) => { const q = Math.hypot(p.x - .15, p.z - .05) + (lump(p.x * 8 + sd, 2, p.z * 8) - .5) * .35; C.copy(SH).multiplyScalar(.75 + .35 * lump(p.x * 5, 3, p.z * 5 + sd)).lerp(st, .8 * (1 - sstep(.1, .34, q))); if (p.y < .5) C.multiplyScalar(.8); } });
    B.clothGrid('cloth', 5, 6, (u, v) => { const k = Math.min(1, Math.min(u, 1 - u) * 5, Math.min(v, 1 - v) * 6); return [.66 + (u - .5) * .3 + (lump(v * 3, sd, 1) - .5) * .06, .535 + .085 * Math.pow(k, .5) - .02 * Math.sin(u * PI) * Math.sin(v * PI), (.5 - v) * .54]; }, { colFn: (u, v, p, C) => C.copy(SH).multiplyScalar(.85 + .35 * lump(p.x * 9, 3, p.z * 9 + sd)) });
    if (!occ) { const x0 = -.86, x1 = dr(-.15, .3); B.clothGrid('cloth', 9, 12, (u, v) => { const Z = (.5 - v) * 1.12, over = Math.max(0, Math.abs(Z) - .385), f = 1 - Math.abs(2 * lump(u * 4 + sd, v * 6, 2) - 1), roll = Math.max(0, u - .82) * .5; return [lerp(x0, x1, u) + (lump(v * 4 + sd, 5, 1) - .5) * .18 * u, .565 + f * f * .035 + roll - over * (1.0 + .7 * lump(u * 3 + sd, 8, 1)), clamp(Z, -.4 - over * .12, .4 + over * .12)]; }, { colFn: (u, v, p, C) => C.copy(BL).multiplyScalar(.62 + .7 * lump(p.x * 6, p.y * 6, p.z * 6 + sd)) }); }
    if (dr() < .6) { const z = -.42; T([.95, .02, z], [.95, 1.75, z], .011); for (const a of [0, 2.1, 4.2]) T([.95, .06, z], [.95 + Math.cos(a) * .16, .015, z + Math.sin(a) * .16], .009); T([.84, 1.75, z], [1.06, 1.75, z], .008); B.box('plaster', .85, 1.5, z, .1, .2, .025, { col: 0xc8c4a0, bevel: .01, bottom: true }); const C = [[.85, 1.5, z], [.8, 1.15, z + .05], [.72, .8, z + .12], [.6, .58, z + .2]]; for (let i = 0; i < 3; i++) B.beam('plaster', new V3(...C[i]), new V3(...C[i + 1]), .004, .004, 0xc8c8b8, 3); }
  }
  /** What the room was used for, kept flat to the walls or ankle-high so nothing new can block the way. */
  setDress(kind, hw, hd, dx, bx) {
    const B = this.B, K = (c, k) => new THREE.Color(c).multiplyScalar(k).getHex(), dado = { store: 0x7d8a78, diner: 0x8c4a3c, ward: 0x6f938a, stock: 0x77756a }[kind] || 0x7d8a78, Z = -hd, door = bx === null ? 99 : bx, clear = (x, r) => Math.abs(x - door) > r + .85;
    if (kind === 'ward' || kind === 'diner') B.wall('plaster', -hw + .05, hw - .05, 0, 3.6, Z + .018, bx === null ? [] : [[bx - .78, bx + .78, 0, 2.52]], .018, 0xc9c5b0);
    // two-colour paint: the lower band has flaked off in patches
    for (const s of [-1, 1]) B.at(0, 0, 0, s * PI / 2, () => { const n = Math.round(hd * 2 / .5); B.grid('plaster', n, 3, (i, j) => [-hd + .02 + i * (hd * 2 - .04) / n, .13 + j * .38, -hw + .056], { cell: (i, j) => lump(i * .8 + s * 9 + hw, j * .9 + hd, 4) > .74 ? null : { col: K(dado, .85 + .3 * lump(i * 1.7, j * 2, s + 3)) } }); });
    { const n = Math.round(hw * 2 / .5); B.grid('plaster', n, 3, (i, j) => [-hw + .06 + i * (hw * 2 - .12) / n, .02 + j * .42, Z + .024], { cell: (i, j) => { const X = -hw + .06 + (i + .5) * (hw * 2 - .12) / n; return Math.abs(X - door) < 1.04 || lump(i * .8 + 2 + hw, j * .9 + hd, 7) > .74 ? null : { col: K(dado, .85 + .3 * lump(i * 1.7, j * 2, 9)) }; } }); }
    const sheet = (x, y, w, h, col, z = Z + .03) => B.clothGrid('cloth', 2, 2, (u, v) => [x + (u - .5) * w, y + (v - .5) * h, z + (v < .2 && u > .6 ? .035 : .004)], { col }), poster = (x, y, w, h, bg, ink) => { sheet(x, y, w, h, bg); B.box('cloth', x, y + h * .22, Z + .037, w * .8, h * .16, .002, { col: ink, flat: 1 }); for (let q = 0; q < 4; q++) B.box('cloth', x - w * .05, y + h * .1 - q * h * .11, Z + .037, w * dr(.5, .75), h * .035, .002, { col: 0x55504a, flat: 1 }); };
    // a wall shelf with things on it, a notice board, a stopped clock
    const rack = (x, y, L) => { if (!clear(x, L / 2)) return; for (const k of [0, .42]) { B.box('wood', x, y + k, Z + .15, L, .03, .24, { col: 0xb09674, bottom: true, flat: 1 }); for (const s of [-1, 1]) { B.box('metal', x + s * (L / 2 - .12), y + k - .16, Z + .04, .025, .17, .015, { col: 0x77756c, flat: 1, bottom: true }); B.beam('metal', new V3(x + s * (L / 2 - .12), y + k - .15, Z + .04), new V3(x + s * (L / 2 - .12), y + k - .01, Z + .24), .008, .008, 0x77756c, 4); } for (let X = -L / 2 + .12; X < L / 2 - .1;) { const q = dr(), c = dpick([0xa8463a, 0x5a7a8a, 0xb5a15a, 0xb8b2a0, 0x5a7058]); if (q < .3) { B.lathe('glass', x + X, y + k + .03, Z + .15, [[.04, 0], [.04, .15], [.016, .2], [.016, .25], [0, .25]], 7, dpick([0x7a9a6a, 0xa87a40, 0xc0c8c0])); X += .11; } else if (q < .6) { B.cyl('metal', x + X, y + k + .09, Z + .15, .045, .045, .12, c, 7); X += .12; } else if (q < .85) { const w = dr(.12, .24); B.box('cloth', x + X + w / 2 - .05, y + k + .03, Z + .15, w, dr(.12, .27), .17, { col: dr() < .5 ? 0xa88a5e : c, tilt: [0, dr(-.15, .15), 0], flat: 1 }); X += w + .04; } else X += .22; } } };
    const clock = (x, y) => { B.geo('plaster', CylG(.16, .16, .04, 12), x, y, Z + .05, PI / 2, 0, 0, 1, 1, 1, 0xe0dcc8); B.geo('metal', new THREE.TorusGeometry(.165, .014, 4, 12), x, y, Z + .07, 0, 0, 0, 1, 1, 1, 0x4c4a44); B.box('rubber', x, y, Z + .072, .012, .1, .003, { flat: 1, bottom: true, tilt: [0, 0, -.6] }); B.box('rubber', x + .03, y - .01, Z + .072, .09, .012, .003, { flat: 1, bottom: true }); };
    const board = (x, y, w, h) => { if (!clear(x, w / 2)) return; B.box('wood', x, y - h / 2, Z + .035, w, h, .03, { col: 0xa8865a, bottom: true, flat: 1 }); for (const s of [-1, 1]) { B.box('wood', x + s * w / 2, y - h / 2 - .02, Z + .045, .04, h + .04, .04, { col: 0x8a6c4a, bottom: true, flat: 1 }); B.box('wood', x, y + s * h / 2 - .02, Z + .045, w, .04, .04, { col: 0x8a6c4a, bottom: true, flat: 1 }); } for (let i = 0; i < 9; i++) B.box('cloth', x + dr(-.42, .42) * w, y + dr(-.42, .2) * h, Z + .053 + i * .0012, dr(.12, .22), dr(.14, .24), .001, { col: dpick([0xe4dec8, 0xd8c878, 0xc8d0d0, 0xd8b0a0]), tilt: [0, 0, dr(-.2, .2)], flat: 1 }); };
    // a side wall is dressed by turning the same helpers a quarter turn
    const box = (x, z, s) => { const h = s * dr(.6, .85); B.at(x, 0, z, dr(TAU), () => { B.box('cloth', 0, 0, 0, s, h, s * .8, { col: dpick([0xb08e60, 0x9c7c50]), flat: 1 }); B.box('cloth', 0, h - .001, 0, s * .14, .003, s * .8, { col: 0xc8b488, flat: 1 }); for (const e of [-1, 1]) B.box('cloth', e * s * .6, h - .02, 0, s * .34, .006, s * .78, { col: 0xa88858, tilt: [0, 0, -e * .7], flat: 1, bottom: true }); }); }, bucket = (x, z) => { B.lathe('metal', x, 0, z, [[0, .01], [.1, .01], [.14, .27], [.15, .275], [.135, .26], [.095, .03], [0, .03]], 9, 0x9aa09a, 3); };
    const L0 = -hw * .52, R0 = hw * .55;
    if (kind === 'store') { rack(L0, 1.5, 2.2); rack(R0, 1.5, 2.2); board(0, 1.7, 1.1, .8); clock(clear(0, .3) ? .0 : 1.6, 2.75); }
    else if (kind === 'diner') { rack(L0, 1.45, 2.4); rack(R0, 1.45, 2.4); clock(clear(0, .3) ? 0 : 1.7, 2.95); for (const [x, w] of [[-1.3, 1.1], [1.3, 1.1]]) if (clear(x, w / 2)) { B.box('rubber', x, 2.2, Z + .035, w, .62, .03, { bottom: true, flat: 1 }); for (let i = 0; i < 5; i++) B.box('plaster', x - .1, 2.28 + i * .1, Z + .052, w * dr(.45, .7), .022, .002, { col: 0xd8d4c4, flat: 1 }); } }
    else if (kind === 'ward') { for (const x of [L0, R0]) { if (!clear(x, .5)) continue; B.box('metal', x, 1.35, Z + .11, .8, .62, .17, { col: 0xc4c8be, bottom: true, bevel: .012 }); for (const e of [-1, 1]) B.box('metal', x + e * .2, 1.38, Z + .2, .37, .56, .012, { col: 0xd4d6cc, bottom: true, flat: 1, tilt: [0, e > 0 ? -.12 : 0, 0] }); B.box('cloth', x - .2, 1.6, Z + .209, .16, .045, .003, { col: 0xb02c20, flat: 1 }); B.box('cloth', x - .2, 1.542, Z + .209, .045, .16, .003, { col: 0xb02c20, flat: 1 }); } board(0, 1.7, 1.3, .8); clock(clear(0, .3) ? 0 : 1.7, 2.8); }
    else { board(L0, 1.6, 1.4, .9); rack(R0, 1.4, 2.6); clock(clear(0, .3) ? 0 : 1.8, 2.85); for (let i = 0; i < 4; i++) if (clear(R0 - 2 - i * .3, .1)) B.beam('wood', new V3(R0 - 2 - i * .3, .02, Z + .22), new V3(R0 - 2 - i * .3 + dr(-.1, .1), 1.6, Z + .05), .014, .014, 0xb09674, 6); }
    for (const [x, y] of [[hw * .84, 1.7], [-hw * .86, 1.75], [hw * .25, 1.65]]) if (clear(x, .3)) poster(x, y, .46, .64, dpick([0xd8cfb4, 0xc8b890, 0xc8d0c8]), dpick([0xa83426, 0x2f5a66, 0x8a6a20]));
    for (const s of [-1, 1]) B.at(0, 0, 0, s * PI / 2, () => { const Q = -hw + .05; for (let i = 0; i < 3; i++) { const x = dr(-hd + .8, hd - 1.4), y = dr(1.55, 1.9), w = dr(.36, .55); B.clothGrid('cloth', 2, 2, (u, v) => [x + (u - .5) * w, y + (v - .5) * w * 1.35, Q + (v < .2 && u > .6 ? .045 : .008)], { col: dpick([0xd8cfb4, 0xc4b48c, 0xbcc8c4]) }); B.box('cloth', x, y + w * .3, Q + .013, w * .78, w * .22, .002, { col: dpick([0xa83426, 0x2f5a66, 0x8a6a20]), flat: 1 }); } if (kind === 'ward') B.pipe('metal', [[-hd + .3, 1.12, Q + .07], [hd - .6, 1.12, Q + .07]], .02, 0xc0c0b4); B.box('metal', dr(-.5, .5), 1.35, Q + .04, .3, .42, .09, { col: 0x9a9c92, bottom: true, flat: 1 }); });
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) box(s * (hw - dr(.3, .42)), dr(-hd + 1.3, hd - 1), dr(.26, .4)); bucket(clear(hw - .5, .3) ? hw - .45 : -hw + .45, Z + .35);
    for (let i = 0; i < 22; i++) { const x = dr(-hw + .3, hw - .3), z = dr(-hd + .3, hd - .3), q = dr(); if (q < .4) B.box('cloth', x, .022 + i * .0004, z, dr(.15, .24), .003, .29, { col: dpick([0xd8d0bc, 0xb8b09c, 0xc8b890]), tilt: [0, dr(3), 0], flat: 1 }); else if (q < .7) B.box('plaster', x, .015, z, dr(.05, .16), dr(.015, .05), dr(.04, .12), { col: 0xc0bcac, tilt: [dr(-.3, .3), dr(3), 0], flat: 1 }); else B.cyl('metal', x, .055, z, .033, .033, .11, dpick([0xb04a38, 0xa8a89c, 0x6a8a6a]), 6, PI / 2, dr(-1.5, 1.5)); }
  }
  /**
   * Overcast daylight falling in through the shop front: soft patches on the floor under each window and a wash on the
   * walls. No light source: one additive mesh for the whole map, tinted by the current fog colour, so it fades out at night.
   */
  dayGlow(hw, hd, dx) {
    const B = this.B; let D = this._day; if (!D) { D = this._day = { p: [], a: [], i: [] }; const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, uniforms: { uC: { value: new THREE.Color(0) }, uNoise: U.uNoise },
      vertexShader: 'attribute float aI; varying float vI; varying vec3 vW; void main(){ vI=aI; vW=position; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }',
      fragmentShader: 'uniform vec3 uC; uniform sampler2D uNoise; varying float vI; varying vec3 vW; void main(){ float n=texture2D(uNoise,vec2(vW.x+vW.y*.7,vW.z-vW.y*.4)*.21).r*.7+texture2D(uNoise,vec2(vW.x-vW.y,vW.z+vW.y)*.9).b*.3; gl_FragColor=vec4(uC*vI*(.45+1.1*n),0.); }' });
      D.m = new THREE.Mesh(new THREE.BufferGeometry(), m); D.m.frustumCulled = false; D.m.matrixAutoUpdate = false; D.m.renderOrder = 2; D.m.onBeforeRender = (r, sc) => { m.uniforms.uC.value.copy(sc.fog.color); this._dayC?.value.copy(sc.fog.color).multiplyScalar(.75); }; this.root.add(D.m); }
    const quad = (pts, a) => { const s = D.a.length; for (const q of pts) { const w = B.world(...q); D.p.push(w.x, w.y, w.z); } D.a.push(...a); D.i.push(s, s + 1, s + 2, s, s + 2, s + 3); }, F = .11;
    quad([[-hw, .024, hd], [hw, .024, hd], [hw, .024, -hd], [-hw, .024, -hd]], [F, F, F * .35, F * .35]); quad([[-hw, 0, -hd + .03], [hw, 0, -hd + .03], [hw, 3.6, -hd + .03], [-hw, 3.6, -hd + .03]], [F * .55, F * .55, F * .25, F * .25]);
    for (const s of [-1, 1]) quad([[s * (hw - .06), 0, hd], [s * (hw - .06), 0, -hd], [s * (hw - .06), 3.6, -hd], [s * (hw - .06), 3.6, hd]], [F, F * .5, F * .22, F * .5]);
    for (const [a, b] of [[-hw, dx - .75], [dx + .75, hw]]) { if (b - a < 2.2) continue; const x0 = a + .45, x1 = b - .45, c = B.world((a + b) / 2, 0, hd + .15), shut = Physics.all.some(k => !k.door && k.mat === 'wood' && Math.min(k.hx, k.hz) < .06 && Math.hypot(k.x - c.x, k.z - c.z) < .3), n = Math.max(2, Math.round((x1 - x0) / 1.1)), w = (x1 - x0) / n, I = shut ? .3 : 1;
      for (let i = 0; i < n; i++) { const l = x0 + i * w, X = [0, .28, w - .28, w], Q = [[hd - .35, 0], [hd - 1.1, .3 * I], [hd - 3.9, 0]]; for (let q = 0; q < 2; q++) for (let k = 0; k < 3; k++) { const at = (a, b) => [l + X[a] + (hd - Q[b][0]) * .16, .026, Q[b][0]], v = (a, b) => a === 0 || a === 3 ? 0 : Q[b][1]; quad([at(k, q), at(k + 1, q), at(k + 1, q + 1), at(k, q + 1)], [v(k, q), v(k + 1, q), v(k + 1, q + 1), v(k, q + 1)]); } } }
    const g = D.m.geometry; g.setAttribute('position', new THREE.Float32BufferAttribute(D.p, 3)); g.setAttribute('aI', new THREE.Float32BufferAttribute(D.a, 1)); g.setIndex(D.i);
  }
  /** The same material with a daylight term: texture x paint x a share of the fog colour. Room contents already had their own batches, so this adds no draw calls. */
  roomMat(mt) {
    const k = 'room_' + mt; if (M[k]) return k; const o = M[mt], m = M[k] = o.clone(); this._dayC = this._dayC || { value: new THREE.Color(0) }; TILE[k] = TILE[mt];
    m.onBeforeCompile = (s, r) => { o.onBeforeCompile.call(m, s, r); s.uniforms.uDayC = this._dayC; s.fragmentShader = s.fragmentShader.replace('void main() {', 'uniform vec3 uDayC;\nvoid main() {').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n { vec3 q = normalize(cross(dFdx(vNPW), dFdy(vNPW))); totalEmissiveRadiance += diffuseColor.rgb * uDayC * (.62 + .38 * q.y + .16 * q.x); }'); }; const key = o.customProgramCacheKey.call(o); m.customProgramCacheKey = () => key + '|room'; return k;
  }
  /**
   * Rooms get 7 % of the sky light, and the baked contact map then darkens everything that stands inside its own collision box
   * to a third of that, so furniture came out black. No lamp is added: the paint is lifted to cancel the contact map near the
   * floor, and more toward the shop front, which reads as daylight falling in and still goes dark at night.
   */
  roomLight(hw, hd) {
    const B = this.B, inv = B.m.clone().invert(), c = B.world(0, 0, 0), p = new V3(), n = new V3();
    for (const [key, b] of B.b) { const [mt, tg, i, j] = key.split('|'), q = tg ? 21.5 : 43; if (['graf', 'glow', 'sign', 'signLit', 'asphalt', 'dirt', 'sidewalk', 'window'].includes(mt) || Math.abs((+i + .5) * q - 129 - c.x) > q * .5 + 26 || Math.abs((+j + .5) * q - 129 - c.z) > q * .5 + 26) continue;
      let hit = 0; for (let k = 0; k < b.p.length; k += 3) { p.set(b.p[k], b.p[k + 1], b.p[k + 2]).applyMatrix4(inv); if (Math.abs(p.x) > hw + .006 || Math.abs(p.z) > hd + .006 || p.y < -.05 || p.y > 4.01) continue; n.set(b.n[k], b.n[k + 1], b.n[k + 2]).transformDirection(inv); if (!tg && ((p.x > hw - .01 && n.x > .5) || (p.x < -hw + .01 && n.x < -.5))) continue;
        const day = .85 + .55 * sstep(-hd, hd, p.z) + .18 * Math.max(0, n.z), g = (tg === 'i' ? lerp(3.4, 2.4, sstep(0, 2, p.y)) : 2.6) * day, m = Math.max(b.c[k], b.c[k + 1], b.c[k + 2]), f = g / (1 + m * g / 1.1); hit = 1; b.c[k] *= f; b.c[k + 1] *= f; b.c[k + 2] *= f; }
      if (hit && tg === 'i' && M[mt] && !['glass', 'carglass', 'lens'].includes(mt)) b.mt = this.roomMat(mt); }
  }
  trimShop(w, d, H, wc) { const _t = this.B.tag;
    const B = this.B, hw = w / 2, hd = d / 2, t = 0xa8a296, td = 0x868077, wp = B.world(0, 0, 0);
    B.tag = _t === 'd' ? '' : _t;
    for (const s of [-1, 1]) {
      // Multi-tier front corner pilasters with plinth base, recessed shaft strip, necking & capital
      B.box('concrete', s * (hw - .18), 0, hd + .065, .48, .54, .18, { col: td, flat: 1 });
      B.box('concrete', s * (hw - .18), .54, hd + .045, .38, 2.98, .13, { col: t, flat: 1 });
      B.box('concrete', s * (hw - .18), .70, hd + .11, .20, 2.66, .04, { col: td, flat: 1, bottom: true });
      B.box('concrete', s * (hw - .18), 3.52, hd + .065, .46, .08, .18, { col: td, flat: 1, bottom: true });
      B.box('concrete', s * (hw - .18), 3.60, hd + .08, .52, .20, .24, { col: t, bottom: true, flat: 1 });
      // Side walls: wrapped base plinth, rising damp grime, pilasters, blind relief panels, downspouts & utility gear
      B.at(0, 0, 0, s * PI / 2, () => {
        const px = dr(-hd + 1, hd - 1), R = this._bRng(wp.x * 11 + wp.z * 23 + s * 13);
        B.box('concrete', 0, 0, hw + .05, d + .14, .42, .12, { col: 0x8d877e, flat: 1 });
        B.box('concrete', 0, .42, hw + .065, d + .18, .07, .15, { col: 0x777269, flat: 1, bottom: true });
        B.box('concrete', 0, 3.82, hw + .08, d + .22, .14, .22, { col: t, flat: 1, bottom: true });
        B.box('concrete', 0, 3.96, hw + .12, d + .30, .14, .32, { col: td, flat: 1, bottom: true });
        this._grimeBand(-hd, hd, 0, 1.05, hw + .012, 0x16130e, wp.x + s * 31, Math.max(2, Math.round(d / 3.2)));
        this._stainDrips(0, 3.82, d * .88, 1.1, hw + .014, wp.x + s * 19, 0x17130e, 2);
        // Side wall mid pilaster & subtle blind recess louver
        B.box('concrete', 0, .48, hw + .035, .32, 3.34, .08, { col: t, flat: 1, bottom: true });
        if (R() < .72) this._edgeSpall((R() < .5 ? -1 : 1) * (hd - .12), .55, 2.8, hw + .02, R() < .5 ? -1 : 1, R() * 999);
        B.pipe('metal', [[px, H + .1, hw + .11], [px, .45, hw + .11], [px, .22, hw + .30]], .058, 0x5d5e57);
        this._stainDrips(px, H, .36, H - .2, hw + .013, px * 17 + s, 0x171410, 1);
        B.tag = _t || 'd';
        for (let i = 0; i < 3; i++) B.box('metal', px, .7 + i * 1.3, hw + .065, .19, .055, .14, { col: 0x45453e, flat: 1, bottom: true });
        const mx = clamp(px + 1.4, -hd + .5, hd - .5);
        B.box('metal', mx, 1.1, hw + .1, .52, .72, .22, { col: 0x76766e, flat: 1, bottom: true });
        B.pipe('rubber', [[mx, 1.82, hw + .06], [mx, 3.4, hw + .06], [mx - 1.1, 3.5, hw + .06]], .022, 0x3b3b3b, 5);
        B.sheet('metal', -px * .6, 2.9, hw + .02, .72, .46, { dir: 'h', pitch: .07, amp: .025, col: 0x6f6d64 });
        B.tag = _t === 'd' ? '' : _t;
      });
    }
    // 3-stepped front entablature cornice with tight dentil brackets & overhang rain staining
    B.box('concrete', 0, 3.82, hd + .11, w + .24, .16, .32, { col: t, bottom: true, flat: 1 });
    B.box('concrete', 0, 3.98, hd + .19, w + .38, .15, .48, { col: td, bottom: true, flat: 1 });
    B.box('metal', 0, 4.12, hd + .22, w + .42, .035, .52, { col: 0x4a4842, bottom: true, flat: 1 });
    for (let i = 0; i < w / .48; i++) B.box('concrete', -hw + .24 + i * .48, 3.68, hd + .09, .14, .15, .18, { col: td, flat: 1, bottom: true });
    this._stainDrips(0, 3.82, w * .92, .75, hd + .016, wp.x * 5 + w, 0x16120c, Math.max(2, Math.round(w / 3.4)));
    this.B.tag = _t;
  }
  hvac(x, y, z) { const _t = this.B.tag; this.B.tag = this.B.tag || 'd';
    const B = this.B;
    // Concrete curb skids & anti-vibration rails
    for (const s of [-.42, .42]) B.box('concrete', x, y, z + s, 1.56, .12, .18, { col: 0x706c64, flat: 1 });
    B.box('metal', x, y + .12, z, 1.5, .06, 1.1, { col: 0x4d4b44, flat: 1, bottom: true });
    // Main sheet-metal cabinet (preserves exact solid footprint)
    B.box('metal', x, y + .12, z, 1.42, .78, 1.02, { solid: true, mat: 'metal', col: 0x9b998e, bevel: .03 });
    // Corner sheet-metal flange ribs + service panel door with latch
    for (const sx of [-.70, .70]) for (const sz of [-.50, .50]) B.box('metal', x + sx, y + .13, z + sz, .05, .76, .05, { col: 0x626058, flat: 1, bottom: true });
    B.box('metal', x - .715, y + .22, z, .025, .56, .62, { col: 0x78766c, flat: 1, bottom: true });
    B.box('rubber', x - .73, y + .48, z + .24, .018, .08, .04, { col: 0x20201d, flat: 1, bottom: true });
    // Angled louver grilles on front & back
    for (let i = 0; i < 8; i++) for (const s of [-1, 1]) B.box('metal', x + .1, y + .21 + i * .075, z + s * .516, 1.05, .035, .018, { col: 0x5c5a52, flat: 1, tilt: [s * .5, 0, 0], bottom: true });
    // Shrouded condenser fan ring, hub dome, blades & crossed wire guard
    B.lathe('metal', x + .15, y + .9, z, [[.42, 0], [.42, .08], [.37, .08], [.37, .01], [0, .01]], 18, 0x7e7c72);
    for (let i = 0; i < 4; i++) B.box('rubber', x + .15 + Math.cos(i * PI / 2) * .17, y + .93, z + Math.sin(i * PI / 2) * .17, .3, .012, .1, { tilt: [.25, -i * PI / 2, 0], flat: 1 });
    B.cyl('metal', x + .15, y + .95, z, .08, .08, .05, 0x45433d, 8);
    for (const a of [0, PI / 2]) B.beam('metal', new V3(x + .15 - Math.cos(a) * .4, y + .98, z - Math.sin(a) * .4), new V3(x + .15 + Math.cos(a) * .4, y + .98, z + Math.sin(a) * .4), .008, .008, 0x3b3934, 4);
    // Insulated supply duct elbow + electrical disconnect box
    B.box('metal', x + .86, y + .42, z, .34, .34, .38, { col: 0x7a786e, flat: 1, bottom: true });
    B.box('metal', x + 1.08, y, z, .30, .74, .34, { col: 0x716f66, flat: 1 });
    B.pipe('metal', [[x + .72, y + .28, z - .32], [x + 1.24, y + .28, z - .32], [x + 1.24, y - .04, z - .32]], .045, 0x6f6e64, 6);
    B.box('metal', x - .45, y + .28, z + .55, .18, .24, .1, { col: 0x68675f, flat: 1, bottom: true });
    this.B.tag = _t;
  }
  crown(w, d, y) {    // stepped cornice + bracket corbels + rich rooftop silhouettes
    const B = this.B, sag = XR() < .42 ? .22 + XR() * .3 : 0, wp = B.world(0, y, 0), R = this._bRng(wp.x * 17 + wp.z * 31 + y * 5);
    if (!sag) {
      B.box('concrete', 0, y, 0, w + .36, .14, d + .36, { bottom: true, col: 0x908b80, flat: 1 });
      B.box('concrete', 0, y + .14, 0, w + .70, .16, d + .70, { bottom: true, col: 0xa6a094, flat: 1 });
      B.box('metal', 0, y + .30, 0, w + .74, .04, d + .74, { bottom: true, col: 0x4b4943, flat: 1 });
      // Projecting corbel brackets around cornice perimeter (strong fog silhouette)
      for (let f = 0; f < 4; f++) {
        const L = f % 2 ? d : w, Q = (f % 2 ? w : d) / 2, nb = Math.max(3, Math.round(L / 1.4));
        B.at(0, 0, 0, f * PI / 2, () => {
          for (let i = 0; i <= nb; i++) B.box('concrete', (i / nb - .5) * (L - .2), y - .16, Q + .18, .18, .22, .26, { col: 0x8a847a, bottom: true, flat: 1 });
        });
      }
    } else for (let f = 0; f < 4; f++) {
      const L = f % 2 ? d : w, Q = (f % 2 ? w : d) / 2;
      B.at(0, 0, 0, f * PI / 2, () => {
        const m = Math.round(L / 1.1);
        for (let i = 0; i < m; i++) {
          const x = (i + .5) / m * (L + .5) - (L + .5) / 2, dy = -sag * Math.cos(PI * x / (L + .5)), sl = sag * PI / L * Math.sin(PI * x / (L + .5));
          B.box('concrete', x, y + dy, Q + .1, (L + .5) / m - .015, .15, .34, { bottom: true, col: 0x969186, tilt: [0, 0, sl], flat: 1 });
          B.box('concrete', x, y + .15 + dy, Q + .17, (L + .5) / m - .015, .16, .52, { bottom: true, col: 0xa6a094, tilt: [0, 0, sl], flat: 1 });
          B.box('brick', x, y - .5, Q - .06, (L + .5) / m, .5 + dy + .03, .1, { flat: 1 });
        }
      });
    }
    B.grid('concrete', 6, 6, (i, k) => [(i / 6 - .5) * w, y + .3 - (sag ? sag * .4 + sag * 1.9 * Math.sin(i / 6 * PI) * Math.sin(k / 6 * PI) : 0), -(k / 6 - .5) * d], { col: 0x7a766d });
    for (const s of [-1, 1]) { B.at(s * (w / 2 + .05), y + .3, 0, PI / 2, () => this.parapet(d + .3, .55, .24, 'brick', 0xffffff, sag)); B.at(0, y + .3, s * (d / 2 + .05), 0, () => this.parapet(w + .3, .55, .24, 'brick', 0xffffff, sag)); }
    this.hvac(-w / 4, y + .3, d / 5);
    for (let i = 0; i < 3; i++) B.lathe('metal', dr(-w / 3, w / 3), y + .3, dr(-d / 3, d / 3), [[.09, 0], [.07, .7], [.18, .73], [.18, .86], [.02, .96]], 8, 0x6f6b62);
    // Brick chimney stack with clay flue pots for unmistakable skyline silhouette
    const chx = (R() < .5 ? -1 : 1) * w * .34, chz = -d * .32;
    B.box('brick', chx, y + .28, chz, .95, 1.85 + R() * 1.1, .75, { col: 0xa89284, flat: 1 });
    B.box('concrete', chx, y + 2.13, chz, 1.12, .12, .92, { col: 0x8e887e, flat: 1, bottom: true });
    for (const po of [-.22, .22]) B.cyl('brick', chx + po, y + 2.42, chz, .11, .09, .36, 0x8f5b44, 7);
    const k = this.r();
    if (k < .4) {
      // Water tower with steel X-braced legs, concrete piers, hoops, catwalk, central riser, conical roof & finial
      const x = this.rr(-w / 5, w / 5);
      for (const a of [-1, 1]) for (const b of [-1, 1]) {
        B.box('concrete', x + a * 1.1, y + .28, b * 1.1, .34, .32, .34, { col: 0x8a857b, flat: 1 });
        B.beam('metal', new V3(x + a * 1.1, y + .5, b * 1.1), new V3(x + a * .82, y + 3.05, b * .82), .075, .075, 0x45403a, 5);
      }
      // Cross X-bracing on all 4 sides
      for (let f = 0; f < 4; f++) {
        const a0 = f === 0 || f === 3 ? -1 : 1, b0 = f < 2 ? -1 : 1, a1 = f === 1 || f === 2 ? 1 : -1, b1 = f === 0 || f === 3 ? 1 : -1;
        B.beam('metal', new V3(x + a0 * 1.04, y + .8, b0 * 1.04), new V3(x + a1 * .84, y + 2.85, b1 * .84), .024, .024, 0x4f4942, 4);
        B.beam('metal', new V3(x + a1 * 1.04, y + .8, b1 * 1.04), new V3(x + a0 * .84, y + 2.85, b0 * .84), .024, .024, 0x4f4942, 4);
      }
      // Platform deck, central riser pipe, stave tank & rusted iron hoops
      B.box('metal', x, y + 2.98, 0, 2.95, .14, 2.95, { col: 0x4a453e, flat: 1, bottom: true });
      B.cyl('metal', x, y + 1.65, 0, .20, .20, 2.7, 0x5c574f, 8);
      B.cyl('wood', x, y + 4.35, 0, 1.38, 1.34, 2.55, 0x8f7e6c, 14);
      for (let i = 0; i < 4; i++) B.cyl('metal', x, y + 3.45 + i * .6, 0, 1.40, 1.40, .055, 0x3b352e, 14);
      B.geo('metal', new THREE.ConeGeometry(1.56, 1.0, 14), x, y + 6.08, 0, 0, 0, 0, 1, 1, 1, 0x4d4841);
      B.cyl('metal', x, y + 6.85, 0, .035, .018, .65, 0x3c3833, 6);
      // Side ladder silhouette
      for (const lo of [-.16, .16]) B.beam('metal', new V3(x + 1.54, y + 3.0, lo), new V3(x + 1.54, y + 5.7, lo), .016, .016, 0x3e3933, 4);
    } else if (k < .75) {
      // Guyed lattice antenna mast + detailed corrugated stair bulkhead
      B.beam('metal', new V3(w / 4, y, 0), new V3(w / 4, y + 5.6, 0), .055, .026, 0x48433e, 5);
      for (const h of [2.6, 3.35, 4.1, 4.85]) B.box('metal', w / 4, y + h, 0, 1.9 - h * .24, .045, .045, { col: 0x4d4842, flat: 1 });
      for (const s of [-1, 1]) B.beam('metal', new V3(w / 4 + s * 1.15, y + .3, s * .9), new V3(w / 4, y + 4.3, 0), .012, .012, 0x393632, 4);
      B.box('corrugated', -w / 5, y + .3, 0, 2.7, 2.3, 2.7, { col: 0x8a867b, flat: 1 });
      B.box('metal', -w / 5, y + 2.58, 0, 2.95, .14, 2.95, { col: 0x4d4a44, flat: 1, bottom: true });
      B.box('metal', -w / 5, y + .32, 1.37, .96, 1.92, .08, { col: 0x504e48, flat: 1 });
    } else {
      // Stepped concrete elevator penthouse with coping cap, steel door, louver vent & vent stack
      B.box('concrete', w / 6, y + .3, -d / 8, 3.1, 2.75, 3.1, { col: 0x8e8980, flat: 1 });
      B.box('concrete', w / 6, y + 3.05, -d / 8, 3.4, .22, 3.4, { col: 0x777269, flat: 1, bottom: true });
      B.box('metal', w / 6, y + .32, -d / 8 + 1.56, 1.0, 2.0, .09, { col: 0x4d4b44, flat: 1 });
      B.box('rubber', w / 6 + 1.57, y + 1.9, -d / 8, .05, .62, .95, { col: 0x1a1a18, flat: 1 });
      B.cyl('metal', w / 6 - .9, y + 3.6, -d / 8 - .8, .09, .09, .85, 0x4d4a44, 7);
    }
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
  /** Distant tower: setbacks, grouped corner pilasters, frieze crowns, comms masts & war-damaged tops. */
  skyscraper(i, w, h) {
    const B = this.B, mt = i % 2 ? 'facadeA' : 'facadeB', r = XR, R = (a, b) => a + r() * (b - a);
    const tiers = h > 24 ? [[1, .5], [.8, .34], [.55, .16]] : h > 17 ? [[1, .68], [.76, .32]] : [[1, 1]];
    let y = 0;
    tiers.forEach(([k, f], q) => {
      const W = w * k, H = h * f, n = Math.max(3, Math.round(W / 3.0));
      B.box(mt, 0, y, 0, W, H, W, { col: 0x9c9c9a, flat: 1 });
      // Stepped base podium skirt on lowest tier
      if (q === 0) B.box('concrete', 0, y, 0, W + .55, Math.min(3.8, H * .25), W + .55, { col: 0x76726a, flat: 1 });
      for (let a = 0; a < 4; a++) B.at(0, 0, 0, a * PI / 2, () => {
        // Grouped heavier corner pilasters + slim vertical mullions ending under the crown frieze
        for (const s of [-1, 1]) {
          B.box('concrete', s * (W / 2 - .12), y, W / 2 + .16, .82, H + .55, .42, { col: 0x868178, flat: 1 });
          B.box('concrete', s * (W / 2 - .72), y, W / 2 + .09, .34, H, .22, { col: 0x949087, flat: 1 });
        }
        for (let c = 1; c < n; c++) B.box('concrete', (c / n - .5) * (W - 1.6), y, W / 2 + .08, .22, H - .4, .18, { col: 0x949087, flat: 1 });
        // Floor spandrel ledges + dark under-crown frieze
        for (let c = 1; c * 6.5 < H - 1.2; c++) B.box('concrete', 0, y + c * 6.5 - .2, W / 2 + .07, W + .1, .28, .20, { col: 0x7f7a71, flat: 1, bottom: true });
      });
      y += H;
      // Stepped setback crown cornice + dark recessed neck band
      B.box('concrete', 0, y - .55, 0, W + .38, .35, W + .38, { col: 0x726e66, flat: 1, bottom: true });
      B.box('concrete', 0, y - .20, 0, W + .82, .42, W + .82, { col: 0x989388, flat: 1, bottom: true });
      // Corner turret piers rising slightly above the ledge for crisp Art-Deco silhouette
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.box('concrete', sx * (W / 2 - .1), y + .18, sz * (W / 2 - .1), .92, .95, .92, { col: 0x88837a, flat: 1, bottom: true });
    });
    const W = w * tiers[tiers.length - 1][0];
    if (i % 5 === 2) {
      // War-damaged jagged parapet crown & bent rebar silhouette
      B.box('rubber', 0, y + .18, 0, W * .82, .12, W * .82, { col: 0x1e1c1a, flat: 1 });
      for (let c = 0; c < 16; c++) {
        const a = c / 16 * TAU, q = Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
        B.box('concrete', Math.cos(a) / q * W * .46, y, Math.sin(a) / q * W * .46, .62, R(.6, 4.6), .62, { col: 0x7f7a70, flat: 1, tilt: [R(-.06, .06), 0, R(-.06, .06)] });
      }
    } else {
      // Stepped mechanical penthouse + twin aerials / cross-braced mast
      B.box('concrete', W * .10, y + .22, -W * .08, W * .42, 2.5, W * .36, { col: 0x88837a, flat: 1 });
      B.box('concrete', W * .10, y + 2.72, -W * .08, W * .48, .22, W * .42, { col: 0x706c64, flat: 1, bottom: true });
      for (let c = 0; c < 2; c++) {
        const x = R(-.3, .3) * W, z = R(-.3, .3) * W, l = R(3, 8);
        B.beam('metal', new V3(x, y, z), new V3(x, y + l, z), .095, .028, 0x4b4640, 4);
        if (c === 0 && l > 4.2) {
          B.box('metal', x, y + l * .62, z, 1.8, .08, .08, { col: 0x4b4640, flat: 1 });
          B.box('metal', x, y + l * .82, z, .08, .08, 1.1, { col: 0x4b4640, flat: 1 });
        }
      }
    }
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
      const tarpHex = this.rp([0x3b5368, 0x5b6144, 0x6e5e44]);
      const R = mulberry(Math.floor(Math.abs(x * 149.1 + z * 521.3) * 10) + 41), rr = (a, b) => a + R() * (b - a), sd = rr(0, 50);
      const tarpC = new THREE.Color(tarpHex), patchC = new THREE.Color([0x5a5f48, 0x3f4e5c, 0x6e604a][Math.floor(R() * 3)]), grimeC = new THREE.Color(0x2c2822), ropeC = 0x9b8e72;
      const barkCol = (t, a, p, C) => C.set(0x635547).multiplyScalar(lerp(.65, 1.08, t) * (.85 + .25 * lump(p.x * 4 + sd, p.y * 3, p.z * 4)));
      // Uneven crooked salvaged timber lean-to posts with base stones & lashed rope wraps
      const post = (px, pz, h, leanX, leanZ) => {
        const pts = [new V3(px, -.05, pz), new V3(px + leanX * .5 + rr(-.02, .02), h * .5, pz + leanZ * .5 + rr(-.02, .02)), new V3(px + leanX, h, pz + leanZ)];
        B.tube('wood', pts, [.058, .048, .042], 6, barkCol, { uScale: 1, vScale: .9, capEnd: true, capCol: 0x998b74 });
        // Base sandbag/concrete weight anchoring the post
        B.box('concrete', px + rr(-.05, .05), -.01, pz + rr(-.05, .05), .28, .13, .22, { col: 0x76726a, tilt: [0, rr(-.4, .4), 0], bevel: .02 });
        return pts[2];
      };
      const fl = post(-1.35, .85, 2.12, rr(-.05, .04), rr(-.04, .04)), fr = post(1.35, .85, 2.08, rr(-.04, .05), rr(-.04, .04));
      const bl = post(-1.35, -.85, 1.48, rr(-.05, .03), rr(-.03, .04)), br = post(1.35, -.85, 1.46, rr(-.03, .05), rr(-.03, .04));
      // Front & back cross-beams, sloping side rafters & lashed joints
      B.tube('wood', [fl.clone().add(new V3(-.18, -.06, 0)), new V3(0, (fl.y + fr.y) * .5 - .06, .85), fr.clone().add(new V3(.18, -.06, 0))], [.038, .034, .038], 5, barkCol);
      B.tube('wood', [bl.clone().add(new V3(-.18, -.06, 0)), new V3(0, (bl.y + br.y) * .5 - .06, -.85), br.clone().add(new V3(.18, -.06, 0))], [.036, .032, .036], 5, barkCol);
      B.tube('wood', [fl.clone().add(new V3(0, -.04, .12)), bl.clone().add(new V3(0, -.04, -.12))], [.034, .032], 5, barkCol);
      B.tube('wood', [fr.clone().add(new V3(0, -.04, .12)), br.clone().add(new V3(0, -.04, -.12))], [.034, .032], 5, barkCol);
      B.beam('wood', new V3(1.35, 1.05, .85), new V3(1.35, 1.42, -.25), .024, .022, 0x5c4f41, 5); // side wind brace
      for (const p of [fl, fr, bl, br]) for (let k = 0; k < 2; k++) B.cyl('cloth', p.x, p.y - .07 - k * .03, p.z, .062, .062, .018, ropeC, 7, k ? .35 : -.35);
      // Sagging, wrinkled, weathered tarp roof with curled overhanging flaps & repair patch
      B.clothGrid('cloth', 16, 14, (u, v) => {
        const xx = lerp(-1.58, 1.58, u), zz = lerp(-1.12, 1.08, v);
        const topY = lerp(bl.y - .02, fl.y - .02, clamp((zz + .85) / 1.7));
        const inX = clamp(1 - Math.abs(xx) / 1.35), inZ = Math.sin(clamp((zz + .85) / 1.7) * PI);
        const sag = Math.sin(clamp((u - .07) / .86) * PI) * inZ * .22;
        const droopX = Math.pow(Math.max(0, Math.abs(xx) - 1.35) / .23, 1.3) * (.18 + .09 * Math.sin(v * 9 + sd));
        const frontWave = zz > .85 ? (.09 + .10 * Math.sin(u * PI * 3 + sd) + (u > .72 ? -.08 * (u - .72) / .28 : 0)) : .14;
        const droopZ = Math.pow(Math.max(0, Math.abs(zz) - .85) / .27, 1.3) * (frontWave + .04 * Math.sin(u * 10 + sd));
        const fold = (lump(u * 8 + sd, v * 7, 3) - .5) * .075 + Math.sin(u * 18 + v * 12 + sd) * .018 * (1 - inX * .3);
        return [xx, topY - sag - droopX - droopZ + fold, zz];
      }, {
        uv: (u, v) => [u * 3.8, v * 2.8],
        skip: (i, j, u, v) => u > .88 && v < .14 && lump(u * 16 + sd, 1, v * 16) > .56,
        colFn: (u, v, p, C) => {
          const n = lump(p.x * 2.2 + sd, p.z * 2.2, 5), wet = Math.sin(u * PI) * Math.sin(v * PI);
          const isPatch = u > .16 && u < .40 && v > .54 && v < .80;
          C.copy(isPatch ? patchC : tarpC).lerp(grimeC, wet * .38 + sstep(.60, .95, n) * .26);
          C.multiplyScalar(lerp(.86, 1.30, 1 - wet * .5) * (.86 + .28 * n));
        }
      });
      // Corner guy ropes tied down to ground stakes
      for (const [gx, gz, gy, ox, oz] of [[-1.52, 1.02, fl.y - .18, -1.95, 1.55], [1.52, 1.02, fr.y - .18, 1.98, 1.52], [1.52, -1.04, br.y - .14, 2.02, -1.55]]) {
        B.cyl('wood', ox, .05, oz, .016, .022, .24, 0x6b5d4b, 5, .25, Math.sign(ox) * .25);
        const rPts = [0, .33, .66, 1].map(t => { const q = new V3(gx, gy, gz).lerp(new V3(ox, .09, oz), t); q.y -= Math.sin(t * PI) * .04; return q; });
        B.tube('cloth', rPts, [.009, .009, .009, .009], 4, (t, a, p, C) => C.set(ropeC).multiplyScalar(.85));
      }
      // Battered rusty corrugated windbreak sheet propped against the lower back
      B.sheet('corrugated', .28, -.02, -.92, 2.15, 1.18, { col: 0x8f8274, back: true, pitch: .16, amp: .026, rows: 4, bend: (u, v) => (lump(u * 4 + sd, v * 3, 7) - .5) * .08 - v * .12, jag: (u) => -Math.max(0, lump(u * 6 + sd, 2, 1) - .68) * .35 });
      // Scavenged wooden pallet barricade leaning against the left front post (real stringers + cracked slats + nail heads)
      B.at(-1.82, 0, .58, .12, () => {
        const tilt = [.24, 0, -.04];
        for (const s of [-.44, 0, .44]) B.box('wood', s, .0, .0, .085, 1.14, .085, { col: 0x5c4c3b, tilt, bevel: .006 });
        for (let i = 0; i < 7; i++) {
          if (i === 4 && R() < .65) continue;
          const slY = .07 + i * .165, broken = i === 2;
          const c = new THREE.Color(0x9b8e7b).multiplyScalar(rr(.72, 1.08)).getHex();
          B.box('wood', broken ? -.14 : rr(-.02, .02), slY, .055 + slY * .24, broken ? .84 : 1.16, .125 + rr(-.015, .012), .024, { col: c, tilt: [tilt[0], 0, tilt[2] + rr(-.025, .025) + (broken ? -.06 : 0)], bevel: .004 });
        }
      });
      // Grounded abandoned holdout clutter under the tarp: crumpled mat/blanket, crate seat, jerrycan & tin cans
      B.clothGrid('cloth', 8, 6, (u, v) => [lerp(-.55, .95, u), .025 + Math.sin(u * 11 + v * 7 + sd) * .018 + (lump(u * 5 + sd, 1, v * 5) - .5) * .025, lerp(-.55, .28, v)], { uv: (u, v) => [u * 1.8, v * 1.1], colFn: (u, v, p, C) => C.set(0x4b4e3c).lerp(grimeC, .4 * lump(p.x * 4, 2, p.z * 4)).multiplyScalar(.82 + .24 * lump(p.x * 6, 3, p.z * 6)) });
      B.box('wood', -.82, 0, -.18, .44, .34, .36, { col: 0x7b6a56, tilt: [0, .28, 0], bevel: .008 });
      B.box('metal', .92, 0, -.42, .32, .44, .18, { col: 0x5c3228, tilt: [0, -.45, 0], bevel: .02 });
      B.cyl('metal', .52, .06, .34, .042, .042, .11, 0x8f8c84, 8);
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
