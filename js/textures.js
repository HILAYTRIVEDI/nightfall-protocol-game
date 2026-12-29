import * as THREE from 'three';
import { TAU, clamp, lerp, mulberry, sstep } from './core.js';

/* ============================================================================
   2. PROCEDURAL PBR TEXTURES
   Each generator returns albedo + roughness + metalness + height per texel; the
   height field becomes a tangent-space normal map (a bump map resolved up front).
   ========================================================================== */
const Tex = (() => {
  const S = 512, rng = mulberry(77), perm = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) perm[i] = rng();
  // Tileable value noise: lattice wraps every `p` cells.
  const vn = (x, y, p, s) => {
    let xi = Math.floor(x), yi = Math.floor(y); const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    xi = ((xi % p) + p) % p; yi = ((yi % p) + p) % p; const x2 = (xi + 1) % p, y2 = (yi + 1) % p;
    const h = (a, b) => perm[(a * 157 + b * 7919 + s * 1013) & 65535];
    return lerp(lerp(h(xi, yi), h(x2, yi), u), lerp(h(xi, y2), h(x2, y2), u), v);
  };
  const fbm = (x, y, p, s, o = 4) => { let a = .5, r = 0, n = 0; for (let i = 0; i < o; i++) { r += a * vn(x * p, y * p, p, s + i); n += a; a *= .5; p *= 2; } return r / n; };
  function canvas(w = S, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', { willReadFrequently: true })]; }
  // Random-walk crack mask, drawn wrapped so it tiles.
  function cracks(n, len, width) {
    const [, g] = canvas(); g.fillStyle = '#000'; g.fillRect(0, 0, S, S); g.strokeStyle = '#fff'; g.lineCap = 'round';
    const walk = (x, y, a, l, w) => {
      for (let i = 0; i < l; i++) {
        const nx = x + Math.cos(a) * 7, ny = y + Math.sin(a) * 7; g.lineWidth = w * (1 - i / l * .7);
        for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(nx + ox, ny + oy); g.stroke(); }
        x = (nx + S) % S; y = (ny + S) % S; a += (rng() - .5) * 1.1;
        if (rng() < .05 && l > 12) walk(x, y, a + (rng() < .5 ? 1 : -1), l * .4 | 0, w * .7);
      }
    };
    for (let i = 0; i < n; i++) walk(rng() * S, rng() * S, rng() * TAU, len, width);
    const d = g.getImageData(0, 0, S, S).data, o = new Float32Array(S * S); for (let i = 0; i < o.length; i++) o[i] = d[i * 4] / 255; return o;
  }
  /** fn(u,v,i,o): fill o = [r,g,b (0..1 sRGB), rough, metal, height] */
  function make(fn, bump = 2) {
    const [c, g] = canvas(), [cr, gr] = canvas(), [cn, gn] = canvas();
    const D = g.createImageData(S, S), R = gr.createImageData(S, S), N = gn.createImageData(S, S), H = new Float32Array(S * S), o = [0, 0, 0, 1, 0, 0];
    for (let y = 0, i = 0; y < S; y++) for (let x = 0; x < S; x++, i++) {
      fn(x / S, y / S, i, o); const k = i * 4;
      D.data[k] = o[0] * 255; D.data[k + 1] = o[1] * 255; D.data[k + 2] = o[2] * 255; D.data[k + 3] = 255;
      R.data[k] = 255; R.data[k + 1] = o[3] * 255; R.data[k + 2] = o[4] * 255; R.data[k + 3] = 255; H[i] = o[5];
    }
    // cavity AO: how far each texel sits below its blurred surroundings
    const t1 = new Float32Array(S * S), t2 = new Float32Array(S * S), rad = 7, inv = 1 / (rad * 2 + 1); for (let y = 0; y < S; y++) { let a = 0; for (let k = -rad; k <= rad; k++) a += H[y * S + ((k + S) % S)]; for (let x = 0; x < S; x++) { t1[y * S + x] = a * inv; a += H[y * S + (x + rad + 1) % S] - H[y * S + (x - rad + S) % S]; } } for (let x = 0; x < S; x++) { let a = 0; for (let k = -rad; k <= rad; k++) a += t1[((k + S) % S) * S + x]; for (let y = 0; y < S; y++) { t2[y * S + x] = a * inv; a += t1[((y + rad + 1) % S) * S + x] - t1[((y - rad + S) % S) * S + x]; } }
    for (let i = 0; i < S * S; i++) R.data[i * 4] = clamp(1 - (t2[i] - H[i]) * 1.25, .36, 1) * 255;
    for (let y = 0, i = 0; y < S; y++) for (let x = 0; x < S; x++, i++) {
      const dx = (H[y * S + (x + 1) % S] - H[y * S + (x + S - 1) % S]) * bump * 4, dy = (H[((y + 1) % S) * S + x] - H[((y + S - 1) % S) * S + x]) * bump * 4;
      const l = 1 / Math.hypot(dx, dy, 1), k = i * 4;
      N.data[k] = (-dx * l * .5 + .5) * 255; N.data[k + 1] = (dy * l * .5 + .5) * 255; N.data[k + 2] = (l * .5 + .5) * 255; N.data[k + 3] = 255;
    }
    g.putImageData(D, 0, 0); gr.putImageData(R, 0, 0); gn.putImageData(N, 0, 0);
    return { map: wrap(c, true), rm: wrap(cr), nm: wrap(cn) };
  }
  function wrap(c, srgb) { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; }
  const set = (o, r, g, b, ro, me, h) => { o[0] = clamp(r); o[1] = clamp(g); o[2] = clamp(b); o[3] = clamp(ro, .04, 1); o[4] = me; o[5] = h; };

  // hue-shifted per-cell tint so no two bricks / tiles / planks match
  const cellId = (a, b, k) => perm[((a * 193 + b * 6151 + k * 877) & 65535)];
  const vn2 = (x, y, px, py, s) => {
    let xi = Math.floor(x), yi = Math.floor(y); const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    xi = ((xi % px) + px) % px; yi = ((yi % py) + py) % py; const x2 = (xi + 1) % px, y2 = (yi + 1) % py;
    const h = (a, b) => perm[(a * 157 + b * 7919 + s * 1013) & 65535];
    return lerp(lerp(h(xi, yi), h(x2, yi), u), lerp(h(xi, y2), h(x2, y2), u), v);
  };
  const fbm2 = (x, y, px, py, s, o = 4) => { let a = .5, r = 0, n = 0; for (let i = 0; i < o; i++) { r += a * vn2(x * px, y * py, px, py, s + i); n += a; a *= .5; px *= 2; py *= 2; } return r / n; };
  const defs = {
    asphalt() {   // fine mineral aggregate, faint meandering hairline cracks, subtle sealed joints; patches & pooling live in world-space shader
      const cr = cracks(8, 36, 1.3), fine = cracks(18, 16, .7), seam = cracks(2, 54, 2.2);
      return make((u, v, i, o) => {
        const g1 = vn(u * 384, v * 384, 384, 5), g2 = vn(u * 256, v * 256, 256, 6), grit = vn(u * 512, v * 512, 512, 13);
        const macro = fbm(u, v, 4, 1, 3), wear = fbm(u, v, 8, 29, 3);
        const spec = sstep(.72, .88, g1 * .5 + grit * .5), dark = sstep(.76, .92, g2 * .6 + grit * .4);
        const c = Math.max(cr[i] * .85, fine[i] * .45), ts = seam[i] * .9;
        // sRGB ~0.20-0.36 (linear ~0.033-0.105), fine flecks to ~0.41; desaturated cold charcoal-grey
        let L = .245 + (macro - .5) * .045 + (wear - .5) * .035 + (g1 - .5) * .06 + (grit - .5) * .055 + spec * .095 - dark * .035;
        L = lerp(L, .17 + (g2 - .5) * .02, ts * .78);
        L *= 1 - c * .48;
        const ro = clamp(lerp(.89 + (g2 - .5) * .09 - spec * .08 + (wear - .5) * .06, .66, ts * .8) + c * .07, .52, .98);
        // flat road micro-height: crisp fine aggregate without macro waves that warp normals into plastic
        const h = (g1 - .5) * .12 + (grit - .5) * .14 + spec * .08 + (macro - .5) * .015 - c * .26 + ts * .04;
        set(o, L * .99, L, L * 1.01, ro, 0, h);
      }, .76);
    },
    sidewalk() {   // staggered 4x4 concrete paving slabs (0.9 m) with gritty dirt joints, hairlines and damp grime
      const cr = cracks(6, 20, .7);
      return make((u, v, i, o) => {
        const ny = 4, nx = 4, ry = Math.floor(v * ny), ox = (ry % 2) * .5;
        const bx = u * nx + ox, by = v * ny, cx = ((Math.floor(bx) % nx) + nx) % nx, fx = ((bx % 1) + 1) % 1, fy = ((by % 1) + 1) % 1;
        const e = Math.min(fx, 1 - fx, fy, 1 - fy), joint = 1 - sstep(.005, .017, e);
        const chip = sstep(.70, .84, vn(u * 64, v * 64, 64, 8)) * (1 - sstep(.018, .048, e));
        const id = cellId(cx, ry, 9), id2 = cellId(cx, ry, 17);
        const n = fbm(u, v, 6, 2, 4), f = vn(u * 256, v * 256, 256, 3), g = vn(u * 480, v * 480, 480, 14);
        const stain = sstep(.56, .78, fbm(u, v, 5, 60, 4)), moss = joint * sstep(.48, .78, fbm(u, v, 9, 43, 3));
        const c = Math.max(cr[i] * .45, chip * .50);
        // cold desaturated grey-ochre paving sRGB ~0.31-0.46 (linear ~0.08-0.18)
        let L = .37 + (n - .5) * .08 + (f - .5) * .05 + (g - .5) * .035 + (id - .5) * .065 - stain * .065;
        L *= (1 - c * .34);
        let R = L * (1 + (id2 - .5) * .035), G = L * .995, B = L * .95;
        // dirt-filled recessed joints + damp olive moss
        const jl = .20 + (g - .5) * .04;
        R = lerp(R, lerp(jl * 1.04, .19, moss * .7), joint);
        G = lerp(G, lerp(jl * 1.0, .22, moss * .75), joint);
        B = lerp(B, lerp(jl * .9, .15, moss * .7), joint);
        const ro = clamp(lerp(.89 + (f - .5) * .08 - stain * .05 + (id - .5) * .04, .96, Math.max(joint, c * .55)), .74, .99);
        set(o, R, G, B, ro, 0, (n - .5) * .07 + (f - .5) * .045 + (g - .5) * .045 + (id - .5) * .06 - joint * .42 - c * .20);
      }, .8);
    },
    concrete() {   // board-formed structural concrete: subtle formwork grain, faint small tie plugs, efflorescence, rust/soot runs
      const cr = cracks(4, 18, .55);
      return make((u, v, i, o) => {
        const nb = 8, bd = (v * nb) % 1, bId = Math.floor(v * nb), seam = 1 - sstep(.004, .018, Math.min(bd, 1 - bd));
        const id = cellId(0, bId, 3), n = fbm(u, v, 6, 11, 4), f = vn(u * 256, v * 256, 256, 3), g = vn(u * 480, v * 480, 480, 21);
        const wood = (vn(u * 5, v * 160, 160, 31) - .5) * .04;
        const pit = sstep(.91, .96, vn(u * 128, v * 128, 128, 8)) * vn(u * 10, v * 10, 10, 4);
        // smaller, recessed tie-cone plugs offset slightly to break polka-dot symmetry
        const tx = Math.hypot(((u * 2 + .25) % 1) - .5, ((v * 2 + (Math.floor(u * 2 + .25) % 2) * .125) % 1) - .5);
        const hole = 1 - sstep(.005, .010, tx), hRim = (1 - sstep(.010, .020, tx)) * (1 - hole);
        const st = Math.pow(fbm2(u, v, 20, 4, 14, 3), 2.1), eff = sstep(.64, .84, fbm2(u, v, 9, 3, 53, 4)) * (1 - st * .6);
        const mold = sstep(.62, .85, fbm(u, v, 7, 73, 4)) * st;
        let L = .38 + (n - .5) * .09 + (f - .5) * .038 + (g - .5) * .03 + (id - .5) * .04 + wood * .5;
        L = L * (1 - st * .28) * (1 - Math.max(cr[i] * .24, seam * .20, pit * .28, hole * .48, hRim * .10)) + eff * .07;
        let R = L * .995, G = L * 1.0, B = L * .96;
        // faint olive-black damp mould inside wet streaks
        R = lerp(R, .16, mold * .4); G = lerp(G, .17, mold * .35); B = lerp(B, .13, mold * .42);
        const ro = clamp(.89 + (f - .5) * .08 - st * .09 + eff * .06 + (g - .5) * .04, .70, .99);
        set(o, R, G, B, ro, 0, (n - .5) * .07 + wood * .4 + (id - .5) * .035 - cr[i] * .12 - seam * .13 - pit * .22 - hole * .45);
      }, .8);
    },
    brick() {   // aged metric running bond (24x8 @ 1.8m => 7.5x22.5cm), crisp lime mortar, subtle per-brick shift, soot & salt
      return make((u, v, i, o) => {
        const rows = 24, cols = 8, r = Math.floor(v * rows), wob = (fbm(u, v, 24, 4, 3) - .5) * .06;
        const bx = u * cols + (r % 2) * .5 + wob * .12, by = v * rows + wob * .35;
        const fx = ((bx % 1) + 1) % 1, fy = ((by % 1) + 1) % 1;
        const c = ((Math.floor(bx) % cols) + cols) % cols;
        const id = cellId(c, r, 7), id2 = cellId(c, r, 19), id3 = cellId(c, r, 23);
        const ex = Math.min(fx, 1 - fx) * (rows / cols), ey = Math.min(fy, 1 - fy), d = Math.min(ex, ey);
        const m = 1 - sstep(.055, .105 + id2 * .02, d);
        const n = fbm(u, v, 14, 12, 4), g = vn(u * 256, v * 256, 256, 5), fg = vn(u * 512, v * 512, 512, 17);
        const spall = id3 > .93 ? sstep(.52, .68, n) : 0;
        const soot = Math.pow(fbm2(u, v, 6, 3, 44, 4), 1.6);
        const eff = sstep(.66, .84, fbm(u, v, 5, 91, 4)) * (1 - soot * .5);
        // keep brick variation restrained so no outlier brick creates a repeating grid at 20 m
        const shade = (.82 + id * .28 + (id2 - .5) * .12 + (n - .5) * .20 + (g - .5) * .10 + (fg - .5) * .06) * (1 - soot * .26);
        let R = lerp(.36, .43, id2 * .6) * shade, G = lerp(.22, .275, id2 * .6) * shade, B = lerp(.19, .225, id2 * .6) * shade;
        R = lerp(R, .34 * shade, spall * .65); G = lerp(G, .24 * shade, spall * .65); B = lerp(B, .20 * shade, spall * .65);
        // weathered lime mortar slightly recessed and darkened by grime
        const mo = (.39 + (n - .5) * .08 + (fg - .5) * .06) * (1 - soot * .22);
        R = lerp(R, mo * 1.0, m); G = lerp(G, mo * .98, m); B = lerp(B, mo * .91, m);
        // salt efflorescence dusty veil
        const ef = eff * .12 * (1 - m * .35);
        R += ef; G += ef * 1.02; B += ef * .98;
        const ro = clamp(lerp(.86 + (g - .5) * .08 + spall * .07, .96 + (fg - .5) * .03, m) + eff * .05, .74, .99);
        const h = (1 - m) * (.55 + (id - .5) * .08) + (n - .5) * .07 + (g - .5) * .05 + (fg - .5) * .04 - spall * .22;
        set(o, R, G, B, ro, 0, h);
      }, 1.0);
    },
    plaster() {   // desaturated render: sparse subtle peel chips (no cow-print tiling!), fine crazing, vertical damp/soot drips
      const cr = cracks(8, 24, .6);
      return make((u, v, i, o) => {
        const p = fbm(u, v, 13, 5, 5), zone = sstep(.56, .80, fbm(u, v, 4, 25, 3));
        const peel = sstep(.745 - zone * .09, .758 - zone * .09, p);
        const rim = sstep(.73 - zone * .09, .745 - zone * .09, p) * (1 - peel);
        const n = fbm(u, v, 18, 8, 4), f = vn(u * 256, v * 256, 256, 2), g = vn(u * 480, v * 480, 480, 12);
        // subtle vertical water/tea drip streaks; world-space npGrime supplies macro stains so shop walls never stamp
        const drip = Math.pow(fbm2(u, v, 16, 4, 70, 4), 2.1);
        const mold = sstep(.68, .88, fbm(u, v, 11, 93, 4)) * sstep(.30, .70, drip);
        const c = cr[i] * (1 - peel);
        // closer value between intact paint and raw render so flaking reads real instead of cow-print spots
        const top = .47 + (n - .5) * .045 + (g - .5) * .03 + rim * .045;
        const raw = .38 + (n - .5) * .07 + (f - .5) * .05;
        let R = lerp(top * .99, raw * 1.01, peel), G = lerp(top * .99, raw * .99, peel), B = lerp(top * .93, raw * .93, peel);
        const q = (1 - c * .26) * (1 - drip * .18);
        R *= q; G *= q; B *= q * (1 - drip * .04);
        R = lerp(R, .20, mold * .36); G = lerp(G, .22, mold * .32); B = lerp(B, .17, mold * .38);
        const ro = clamp(lerp(.84 + (n - .5) * .08 + (g - .5) * .04, .95, peel) + mold * .04, .70, .99);
        const h = (1 - peel) * .12 + rim * .045 + (n - .5) * .04 + (f - .5) * .035 + (g - .5) * .03 - c * .15;
        set(o, R, G, B, ro, 0, h);
      }, .8);
    },
    wood() {   // 6 weathered grey-brown continuous planks (22.5 cm @ 1.35m) — no short butt joints that chop up horizontal fence rails
      return make((u, v, i, o) => {
        const np = 6, pl = Math.floor(u * np), fx = (u * np) % 1, id = cellId(pl, 1, 31), id2 = cellId(pl, 3, 47);
        const gap = 1 - sstep(.014, .034, Math.min(fx, 1 - fx));
        const pId = cellId(pl, 0, 17);
        const warp = fbm2(u + pId, v, 6, 3, 77, 3);
        const grain = fbm2(u + warp * .045 + pId, v, 56, 3, 3, 4);
        const fine = vn2(u * 320 + warp * 9, v * 14, 320, 14, 6);
        // unique knot position per plank (only ~45% of planks show a knot)
        const hasK = id2 > .55 ? 1 : 0, kx = fx - (.24 + pId * .52), ky = ((v + id * 2.1) % 1) - .5;
        const kn = hasK * Math.exp(-(kx * kx * 85 + ky * ky * 950));
        const ring = hasK * Math.sin(Math.hypot(kx * 1.5, ky * 5.2) * 80) * Math.exp(-(kx * kx * 22 + ky * ky * 220)) * .45;
        const split = sstep(.85, .91, vn2(u * 72, v * 3, 72, 3, 40));
        const grey = sstep(.26, .78, fbm(u, v, 6, 6, 4));
        const L = (.58 + (pId - .5) * .20) * (.64 + grain * .44 + (fine - .5) * .16 + ring * .09) * (1 - gap * .76) * (1 - kn * .44) * (1 - split * .38);
        let R = lerp(L * .60, L * .50, grey), G = lerp(L * .49, L * .47, grey), B = lerp(L * .37, L * .43, grey);
        const ro = clamp(.82 + (grain - .5) * .10 + grey * .09 + gap * .12, .66, .99);
        set(o, R, G, B, ro, 0, grain * .18 + (fine - .5) * .09 + ring * .06 - gap * .64 - split * .28 - kn * .14);
      }, .85);
    },
    metal() {   // weathered industrial painted steel: fine scratches, oxide primer halos, pinholes with thin downward rust runs
      const sc = cracks(52, 9, .65);
      return make((u, v, i, o) => {
        const n = fbm(u, v, 32, 6, 4), fg = vn(u * 384, v * 384, 384, 11), r = fbm(u, v, 16, 15, 5);
        const zone = sstep(.54, .76, fbm(u, v, 3, 52, 3));
        const rust = sstep(.71 - zone * .13, .755 - zone * .11, r);
        const halo = sstep(.64 - zone * .13, .71 - zone * .13, r) * (1 - rust);
        const run = Math.pow(fbm2(u, v, 52, 4, 90, 3), 4.0) * zone * 1.4;
        const k = clamp(rust + run * .58 + sc[i] * .45 * zone);
        const paint = .50 + (n - .5) * .10 + (fg - .5) * .05 - halo * .10;
        const rr = .28 + (n - .5) * .20 + (fg - .5) * .06;
        // bare steel only inside sharp scratches outside heavy rust zones
        const bare = sc[i] * (1 - k * .85) * .85;
        let R = lerp(paint * .97, rr * 1.15, k), G = lerp(paint * (1 - halo * .12), rr * .60, k), B = lerp(paint * (1 - halo * .20), rr * .36, k);
        R = lerp(R, .56, bare * .65); G = lerp(G, .57, bare * .65); B = lerp(B, .58, bare * .65);
        const ro = clamp(lerp(.50 + (n - .5) * .14 + halo * .18, .92 + (fg - .5) * .05, k) - bare * .18, .28, .98);
        const me = clamp(lerp(lerp(.18, .02, halo), .0, k) + bare * .72, 0, .92);
        const h = rust * (.10 + n * .22) + (n - .5) * .05 + (fg - .5) * .03 - sc[i] * .16;
        set(o, R, G, B, ro, me, h);
      }, .85);
    },
    carpaint() {
      const sc = cracks(34, 7, .7);
      return make((u, v, i, o) => {
        const f = fbm(u, v, 3, 41, 4), n = fbm(u, v, 24, 6, 4), zone = sstep(.55, .75, fbm(u, v, 4, 15, 4)), rust = sstep(.68 - zone * .1, .73 - zone * .08, fbm(u, v, 16, 33, 5)) * zone, dust = sstep(.4, .8, f), spot = sstep(.8, .9, vn(u * 70, v * 70, 70, 12)), g = .74 + (n - .5) * .05 - dust * .07 - spot * .05, k = clamp(rust + sc[i] * .3 * zone), rr = .29 + (n - .5) * .3;
        set(o, lerp(g, rr * 1.1, k), lerp(g * .985, rr * .6, k), lerp(g * .955, rr * .37, k), lerp(lerp(.2, .58, dust) + (n - .5) * .1 + spot * .16, .92, k), lerp(.42, .08, k), n * .03 + rust * n * .35 - rust * .12 - sc[i] * .06);
      }, 1.2);
    },
    corrugated() {   // galvanised sheet: muted spangle, chalky zinc bloom, crisp vertical rust bleed. Ribs are real geometry.
      const sc = cracks(24, 9, .65);
      return make((u, v, i, o) => {
        const n = fbm(u, v, 28, 6, 4), fg = vn(u * 384, v * 384, 384, 21);
        const sp = cellId(((Math.floor(u * 48 + n * 2.5) % 48) + 48) % 48, ((Math.floor(v * 48 + n * 3) % 48) + 48) % 48, 2);
        const zone = sstep(.48, .72, fbm(u, v, 3, 25, 4));
        const rust = sstep(.70 - zone * .13, .755 - zone * .10, fbm(u, v, 14, 28, 5));
        const run = Math.pow(fbm2(u, v, 56, 4, 66, 3), 3.4) * zone * 1.4;
        const bloom = sstep(.56, .78, fbm(u, v, 6, 81, 4));
        const k = clamp(rust + run * .65);
        const g = .50 + (sp - .5) * .06 + (n - .5) * .08 + (fg - .5) * .04 + bloom * .08;
        const rr = .28 + (n - .5) * .20 + (fg - .5) * .05;
        const ro = clamp(lerp(.48 + sp * .10 + bloom * .30 + (fg - .5) * .06, .92, k), .36, .98);
        const me = clamp(lerp(.65 - bloom * .45, 0, k), 0, .82);
        set(o, lerp(g, rr * 1.12, k), lerp(g * 1.0, rr * .59, k), lerp(g * 1.01, rr * .35, k), ro, me, rust * n * .22 + (n - .5) * .04 - sc[i] * .10);
      }, .85);
    },
    tiles() {   // grimy abandoned shop floor: 30 cm worn vinyl/ceramic checker, dusty grout, scuffed matte finish
      const cr = cracks(14, 14, .9);
      return make((u, v, i, o) => {
        const a = Math.floor(u * 8), b = Math.floor(v * 8), fx = (u * 8) % 1, fy = (v * 8) % 1, e = Math.min(fx, 1 - fx, fy, 1 - fy);
        const m = 1 - sstep(.012, .032, e), id = cellId(a, b, 7), id2 = cellId(a, b, 13), gone = id2 > .95 ? 1 : 0, ck = (a + b) % 2;
        const n = fbm(u, v, 7, 9, 4), f = vn(u * 256, v * 256, 256, 4), dirt = clamp(sstep(.36, .72, n) + (1 - sstep(.0, .18, e)) * .4);
        const c = Math.max(m, cr[i] * (id > .55 ? 1 : 0));
        // muted sickly cream & slate-grey checker (less graphic contrast, more abandoned shop grime)
        let R = (ck ? .42 : .26) * (.87 + id * .20), G = (ck ? .415 : .265) * (.87 + id * .20), B = (ck ? .38 : .255) * (.87 + id2 * .20);
        const D = .20 + (f - .5) * .05;
        R = lerp(R, D * 1.03, dirt * .72); G = lerp(G, D, dirt * .72); B = lerp(B, D * .89, dirt * .72);
        if (gone) { R = .27 + (f - .5) * .06; G = .26 + (f - .5) * .06; B = .24 + (f - .5) * .05; }
        const q = 1 - c * .45;
        // real scuffed abandoned floor: ~0.52-0.68 cleanish, ~0.88-0.96 dusty/grout/missing
        set(o, R * q, G * q, B * q, gone ? .96 : clamp(lerp(.52 + id * .12, .92, dirt) + m * .06, .46, .98), 0, -c * .35 - gone * .48 + (id - .5) * .06 + (n - .5) * .04);
      }, .8);
    },
    dirt() {   // damp compacted soil, ash, fine gravel, sparse sickly olive scrub
      return make((u, v, i, o) => {
        const n = fbm(u, v, 7, 9, 4), g = vn(u * 256, v * 256, 256, 2), fg = vn(u * 480, v * 480, 480, 16);
        const peb = sstep(.78, .88, vn(u * 64, v * 64, 64, 12)), gr = sstep(.48, .68, fbm(u, v, 6, 55, 4));
        const bl = vn2(u * 256, v * 64, 256, 64, 19), L = .21 + (n - .5) * .10 + (g - .5) * .06 + (fg - .5) * .04 + peb * .09;
        set(o, L * lerp(1.06, .80, gr), L * lerp(.95, .89, gr), L * lerp(.79, .58, gr), clamp(.94 - peb * .16 + (fg - .5) * .04, .74, .99), 0, (n - .5) * .28 + (g - .5) * .16 + peb * .28 + gr * bl * .24);
      }, .9);
    },
    cloth() {
      return make((u, v, i, o) => {
        const wx = Math.sin(u * TAU * 128), wy = Math.sin(v * TAU * 128), wv = (Math.floor(u * 128) + Math.floor(v * 128)) % 2 ? wx * wx : wy * wy, n = fbm(u, v, 5, 13, 5), fold = fbm(u, v * .5, 8, 47, 3), st = sstep(.52, .74, fbm(u, v, 4, 66, 4)), edge = 1 - Math.abs(st - .5) * 2, L = (.74 + (n - .5) * .24 + (wv - .5) * .1) * (1 - st * .3 - edge * .08);
        set(o, L, L * (1 - st * .06), L * (1 - st * .14), .86 + (n - .5) * .16 - st * .16, 0, wv * .2 + fold * .9 + n * .25);
      }, 1.3);
    },
    skin() {
      return make((u, v, i, o) => {
        const n = fbm(u, v, 8, 13, 5), f = vn(u * 120, v * 120, 120, 3), wv = (Math.sin(u * TAU * 64) * Math.sin(v * TAU * 64)) * .5 + .5, stain = sstep(.5, .72, fbm(u, v, 4, 66, 4)), L = .62 + n * .42 + f * .08 - stain * .34;
        set(o, L, L * (1 - stain * .16), L * (1 - stain * .2), .68 + n * .3 - stain * .3, 0, n * .9 + f * .25 + wv * .1);
      }, 1.5);
    },
  };

  /** Building facade: windows drawn on canvas, with matching roughness + height. */
  function facade(base, seed) {
    const [c, g] = canvas(1024), r = mulberry(seed), K = 1024 / 4;
    const src = base.map.image; for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) g.drawImage(src, x * 256, y * 256, 256, 256);
    const [cr, gr] = canvas(1024); for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) gr.drawImage(base.rm.image, x * 256, y * 256, 256, 256);
    const [ch, gh] = canvas(1024); for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) gh.drawImage(base.nm.image, x * 256, y * 256, 256, 256);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const X = x * K + K * .24, Y = y * K + K * .2, W = K * .52, H = K * .6, t = r();
      g.fillStyle = '#0008'; g.fillRect(X - 9, Y - 9, W + 18, H + 26);
      g.fillStyle = seed % 2 ? '#6b665c' : '#4b4a48'; g.fillRect(X - 12, Y + H + 2, W + 24, 11);
      g.fillStyle = '#2b2a28'; g.fillRect(X - 5, Y - 5, W + 10, H + 10);
      const gd = g.createLinearGradient(X, Y, X + W, Y + H); gd.addColorStop(0, '#1c2226'); gd.addColorStop(.5, '#0b0e11'); gd.addColorStop(1, '#141a1e'); g.fillStyle = gd; g.fillRect(X, Y, W, H);
      gr.fillStyle = 'rgb(255,78,0)'; gr.fillRect(X, Y, W, H);
      gh.fillStyle = 'rgb(128,128,255)'; gh.fillRect(X - 5, Y - 5, W + 10, H + 10);
      gh.fillStyle = 'rgb(40,128,200)'; gh.fillRect(X + W, Y, 6, H); gh.fillStyle = 'rgb(215,128,200)'; gh.fillRect(X - 6, Y, 6, H); gh.fillStyle = 'rgb(128,40,200)'; gh.fillRect(X, Y - 6, W, 6);
      if (t < .3) { for (let k = 0; k < 4; k++) { g.save(); g.translate(X + W / 2, Y + H * (.14 + k * .24)); g.rotate((r() - .5) * .22); g.fillStyle = ['#4d3a27', '#3d2e20', '#594531'][k % 3]; g.fillRect(-W * .57, -13, W * 1.14, 25); g.restore(); } gr.fillStyle = 'rgb(255,215,0)'; gr.fillRect(X, Y, W, H); }
      else if (t < .55) { g.fillStyle = '#020303'; g.beginPath(); g.moveTo(X + W * .5, Y + H * .4); for (let k = 0; k < 11; k++) { const a = k / 11 * TAU, q = (k % 2 ? .17 : .5) * (.6 + r() * .5); g.lineTo(X + W * .5 + Math.cos(a) * W * q, Y + H * .45 + Math.sin(a) * H * q); } g.fill(); }
      else if (t < .72) { g.fillStyle = '#5d574a'; g.fillRect(X, Y, W * (.3 + r() * .7), H); }
      g.fillStyle = '#2b2a28'; g.fillRect(X + W / 2 - 3, Y, 6, H); g.fillRect(X, Y + H * .46, W, 6);
      const sg = g.createLinearGradient(0, Y + H, 0, Y + H + 86); sg.addColorStop(0, '#0a0b09aa'); sg.addColorStop(1, '#0a0b0900'); g.fillStyle = sg; g.fillRect(X - 10, Y + H + 10, W + 20, 76);
    }
    return { map: wrap(c, true), rm: wrap(cr), nm: wrap(ch) };
  }
  /** Window and windscreen glass: greasy film, dried drips, wiper arcs, chips and star cracks, with matching gloss, ripple and opacity. */
  function glass() {
    const cr = (() => { const [, g] = canvas(); g.fillStyle = '#000'; g.fillRect(0, 0, S, S); g.strokeStyle = '#fff'; const q = mulberry(61); for (const [cx, cy, R] of [[150, 170, 120], [390, 370, 80]]) { for (let i = 0; i < 17; i++) { let a = i / 17 * TAU + q() * .25, x = cx, y = cy; g.lineWidth = 1.3; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 7; k++) { a += (q() - .5) * .35; x += Math.cos(a) * R / 7; y += Math.sin(a) * R / 7; g.lineTo(x, y); } g.stroke(); } for (let k = 1; k < 4; k++) { g.lineWidth = .8; g.beginPath(); for (let i = 0; i <= 17; i++) { const a = i / 17 * TAU, d = R * k * .2 * (.8 + q() * .4); g.lineTo(cx + Math.cos(a) * d, cy + Math.sin(a) * d); } g.stroke(); } } const d = g.getImageData(0, 0, S, S).data, o = new Float32Array(S * S); for (let i = 0; i < o.length; i++) o[i] = d[i * 4] / 255; return o; })();
    const f = (u, v, i, o) => { const n = fbm(u, v, 5, 17, 5), drip = Math.pow(fbm(u, v * .12, 46, 23, 3), 3) * 1.7, spot = sstep(.83, .92, vn(u * 80, v * 80, 80, 9)), film = clamp(sstep(.4, .8, n) * .55 + drip * .6 + spot * .4), c = cr[i], L = lerp(.13, .43, film) + c * .4; set(o, L, L * 1.0, L * .94, .05 + film * .5 + c * .3, 0, n * .12 + spot * .05 - c * .35); return clamp(.30 + film * .5 + c * .55); };
    const t = make(f, .8), g = t.map.image.getContext('2d'), D = g.getImageData(0, 0, S, S), o = [0, 0, 0, 1, 0, 0]; for (let y = 0, i = 0; y < S; y++) for (let x = 0; x < S; x++, i++) D.data[i * 4 + 3] = f(x / S, y / S, i, o) * 255; g.putImageData(D, 0, 0); return t;
  }
  /** Thermoplastic road paint: chipped, tyre-polished, cracked along the aggregate. */
  function marking() { const [c, g] = canvas(), D = g.createImageData(S, S), cr = cracks(16, 30, 2); for (let y = 0, i = 0; y < S; y++) for (let x = 0; x < S; x++, i++) { const u = x / S, v = y / S, n = fbm(u, v, 9, 3, 5), f = vn(u * 170, v * 170, 170, 5), tr = sstep(.35, .7, fbm(u, v, 3, 9, 3)), L = 92 + n * 62 + f * 26 - tr * 26, k = i * 4; D.data[k] = L; D.data[k + 1] = L * .985; D.data[k + 2] = L * .92; D.data[k + 3] = 255 * clamp(sstep(.36 + tr * .13, .6 + tr * .12, n * .72 + f * .34) * (1 - cr[i])) * .8; } g.putImageData(D, 0, 0); return wrap(c, true); }
  /** Four decorrelated tiling fbm fields in one RGBA texture: the world-space variation source for every material. */
  function noise() { const N = 256, D = new Uint8Array(N * N * 4), mn = [1, 1, 1, 1], mx = [0, 0, 0, 0], F = new Float32Array(N * N * 4); for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++) for (let c = 0; c < 4; c++, i++) { const v = fbm(x / N, y / N, [4, 7, 5, 24][c], 101 + c * 17, 5); F[i] = v; mn[c] = Math.min(mn[c], v); mx[c] = Math.max(mx[c], v); } for (let i = 0; i < F.length; i++) D[i] = (F[i] - mn[i & 3]) / (mx[i & 3] - mn[i & 3]) * 255; const t = new THREE.DataTexture(D, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t; }
  /** 4×4 window panes: rows 0-1 dark rooms behind curtains and blinds, row 2 smashed, row 3 still lit. */
  function windows() {
    const N = 1024, C = 256, [c, g] = canvas(N), [ce, ge] = canvas(N), [cr, gr] = canvas(N), r = mulberry(31); ge.fillStyle = '#000'; ge.fillRect(0, 0, N, N); gr.fillStyle = 'rgb(255,26,20)'; gr.fillRect(0, 0, N, N);
    for (let k = 0; k < 16; k++) { const X = k % 4 * C, Y = Math.floor(k / 4) * C, row = Math.floor(k / 4), lit = row === 3; g.save(); g.beginPath(); g.rect(X, Y, C, C); g.clip(); g.translate(X, Y); const bg = g.createLinearGradient(0, 0, 0, C); bg.addColorStop(0, lit ? '#8a5a2a' : '#0c0f12'); bg.addColorStop(1, lit ? '#3a2412' : '#05070a'); g.fillStyle = bg; g.fillRect(0, 0, C, C);
      if (lit) { const q = g.createRadialGradient(128, 70, 5, 128, 90, 150); q.addColorStop(0, '#ffdc9a'); q.addColorStop(.4, '#d08a40'); q.addColorStop(1, '#3a200c'); g.fillStyle = q; g.fillRect(0, 0, C, C); g.fillStyle = '#2a180c'; if (k % 2) { g.fillRect(30, 150, 70, 106); g.fillRect(150, 185, 90, 71); } else { g.beginPath(); g.ellipse(150, 130, 20, 25, 0, 0, TAU); g.fill(); g.fillRect(118, 152, 64, 104); } }
      const cur = [0, 1, 2, 3, 0, 1, 2, 3, 0, 2, 3, 1, 1, 0, 1, 2][k], cc = lit ? ['#a8703a', '#c08a50'] : ['#34302a', '#2c3234', '#3a2c28', '#38362c']; if (cur === 1) for (const s of [0, 1]) for (let i = 0; i < 13; i++) { g.fillStyle = cc[k % cc.length]; g.globalAlpha = .62 + .38 * Math.sin(i * 1.7) ** 2; const w = 5 + r() * 4; g.fillRect(s ? C - i * 7 - w : i * 7, 0, w + 2, C * (.86 + r() * .14)); } else if (cur === 2) for (let i = 0; i < 15 + r() * 12; i++) { g.globalAlpha = 1; g.fillStyle = i % 2 ? cc[k % cc.length] : '#4a463c'; g.save(); g.translate(128, i * 9); g.rotate((r() - .5) * .03); g.fillRect(-124, 0, 248, 6); g.restore(); } else if (cur === 3) { g.globalAlpha = 1; g.fillStyle = cc[k % cc.length]; g.fillRect(0, 0, C, C * (.3 + r() * .4)); } g.globalAlpha = 1;
      if (!lit) { const sh = g.createLinearGradient(0, 0, C, C); sh.addColorStop(.2, '#ffffff00'); sh.addColorStop(.3, '#9ab0c014'); sh.addColorStop(.42, '#ffffff00'); sh.addColorStop(.5, '#9ab0c00e'); sh.addColorStop(.56, '#ffffff00'); g.fillStyle = sh; g.fillRect(0, 0, C, C); }
      for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(90,82,66,${r() * .16})`; g.fillRect(r() * C, r() * C * .3, 1 + r() * 4, r() * C * .7); } const gd = g.createLinearGradient(0, C - 60, 0, C); gd.addColorStop(0, '#5a524200'); gd.addColorStop(1, '#5a524299'); g.fillStyle = gd; g.fillRect(0, C - 60, C, 60);
      if (row === 2) { const hx = 90 + r() * 76, hy = 80 + r() * 90; g.fillStyle = '#010202'; g.beginPath(); for (let i = 0; i < 15; i++) { const a = i / 15 * TAU, R = (i % 2 ? 34 : 96) * (.7 + r() * .5); g.lineTo(hx + Math.cos(a) * R, hy + Math.sin(a) * R); } g.fill(); g.strokeStyle = '#a8b8b888'; g.lineWidth = 1.2; for (let i = 0; i < 16; i++) { const a = r() * TAU; g.beginPath(); g.moveTo(hx + Math.cos(a) * 34, hy + Math.sin(a) * 34); let x = hx + Math.cos(a) * 34, y = hy + Math.sin(a) * 34; for (let j = 0; j < 5; j++) { x += Math.cos(a) * 26 + (r() - .5) * 14; y += Math.sin(a) * 26 + (r() - .5) * 14; g.lineTo(x, y); } g.stroke(); } gr.fillStyle = 'rgb(255,240,0)'; gr.beginPath(); gr.arc(X + hx, Y + hy, 40, 0, TAU); gr.fill(); }
      g.restore(); for (let i = 0; i < 30; i++) { gr.fillStyle = `rgba(255,${60 + r() * 120},10,.35)`; gr.fillRect(X + r() * C, Y, 3 + r() * 14, C); } gr.fillStyle = 'rgba(255,200,0,.5)'; gr.fillRect(X, Y + C - 50, C, 50); if (lit) ge.drawImage(c, X, Y, C, C, X, Y, C, C);
    } return { map: wrap(c, true), em: wrap(ce, true), rm: wrap(cr) };
  }
  const SIGNS = ['PHARMACY', 'LIQUOR', 'PAWN & LOAN', 'DINER', 'HARDWARE', 'LAUNDRY', 'GROCERY', 'GAS'];
  function signs() {
    const [c, g] = canvas(1024), cols = ['#8fd0b0', '#e0574a', '#e2b04a', '#e88a4a', '#d8d2c0', '#7db4d8', '#9ccf6a', '#e2584a'];
    SIGNS.forEach((t, i) => {
      g.fillStyle = ['#13231d', '#260c0a', '#241b0a', '#28140a', '#1b1c1d', '#0d1a24', '#132010', '#200a0a'][i]; g.fillRect(0, i * 128, 1024, 128);
      g.fillStyle = cols[i]; g.font = '700 92px "Arial Narrow",Impact,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, 512, i * 128 + 68, 960);
      for (let k = 0; k < 46; k++) { g.fillStyle = `rgba(18,12,8,${rng() * .5})`; g.fillRect(rng() * 1024, i * 128 + rng() * 40, 2 + rng() * 7, 20 + rng() * 90); }
    });
    return wrap(c, true);
  }
  const GRAF = ['THEY HEAR YOU', 'STAY IN THE LIGHT', 'NO WAY OUT', 'EVAC 0600 →', 'QUARANTINE', 'GOD LEFT FIRST', '42 DEAD INSIDE', '←  UV SHELTER'];
  function graffiti() {
    const [c, g] = canvas(1024); g.clearRect(0, 0, 1024, 1024);
    GRAF.forEach((t, i) => {
      g.save(); g.translate(512, i * 128 + 64); g.rotate((rng() - .5) * .05); g.textAlign = 'center'; g.textBaseline = 'middle';
      const stencil = i === 4 || i === 3 || i === 7, col = stencil ? '#c9b25a' : ['#8e1d16', '#b9b4a6', '#7e1a14'][i % 3];
      g.font = stencil ? '800 84px "Arial Narrow",Impact,sans-serif' : 'italic 800 84px "Chalkduster","Marker Felt","Segoe Print",cursive'; g.fillStyle = col; g.globalAlpha = .88; g.fillText(t, 0, 0, 960);
      if (!stencil) for (let k = 0; k < 14; k++) { g.globalAlpha = .7; g.fillRect((rng() - .5) * 700, 10, 2 + rng() * 3, 14 + rng() * 40); }
      g.restore();
    });
    const im = g.getImageData(0, 0, 1024, 1024); for (let y = 0; y < 1024; y++) for (let x = 0; x < 1024; x++) im.data[(y * 1024 + x) * 4 + 3] *= sstep(.32, .5, fbm(x / 1024, y / 1024, 20, 3, 4)); g.putImageData(im, 0, 0);
    // four extra rows under the slogans: blood drags, hand smears, soot, pooled stains, a contact shadow, a dead destination blind.
    // Marks are stored pale and tinted per vertex, so one texture serves blood, grease and soot.
    const c2 = document.createElement('canvas'); c2.width = 1024; c2.height = 1536; const q = c2.getContext('2d'), R = mulberry(4417), rr = (a, b) => a + R() * (b - a); q.drawImage(c, 0, 0);
    const cell = (x, y, w, h, fn) => { q.save(); q.beginPath(); q.rect(x + 3, y + 3, w - 6, h - 6); q.clip(); q.translate(x, y); fn(w, h); q.restore(); q.globalAlpha = 1; }, tone = (v) => { const k = Math.round(v); return `rgb(${k},${k},${k})`; };
    cell(0, 1024, 1024, 128, (w, h) => {   // a body dragged left to right: two heel lines inside a broad dry smear that runs out
      for (let i = 0; i < 900; i++) { const y = h / 2 + (R() + R() + R() - 1.5) * h * .52, x = R() * R() * w * .9, l = rr(40, 300) * (1 - x / w), k = 1 - x / w; q.globalAlpha = rr(.05, .4) * k; q.strokeStyle = tone(rr(120, 245)); q.lineWidth = rr(.6, 4.5); q.beginPath(); q.moveTo(x, y); q.quadraticCurveTo(x + l * .5, y + rr(-4, 4), x + l, y + rr(-7, 7)); q.stroke(); }
      for (const o of [-.2, .17]) for (let i = 0; i < 60; i++) { const x = R() * w * .85; q.globalAlpha = .5 * (1 - x / w); q.strokeStyle = tone(rr(170, 240)); q.lineWidth = rr(2, 6); q.beginPath(); q.moveTo(x, h * (.5 + o) + Math.sin(x * .011 + o * 9) * 9); q.lineTo(x + 70, h * (.5 + o) + Math.sin((x + 70) * .011 + o * 9) * 9); q.stroke(); }
    });
    const hand = (x, y, s, a, side, drag, al) => { q.save(); q.translate(x, y); q.rotate(a); q.scale(s * side, s);
      const pad = (px, py, rx, ry, ra) => { for (let i = 0; i < 16; i++) { q.globalAlpha = al * rr(.12, .42); q.fillStyle = tone(rr(140, 250)); q.beginPath(); q.ellipse(px + rr(-1.6, 1.6), py + rr(-1.6, 1.6), rx * rr(.55, 1), ry * rr(.55, 1), ra, 0, TAU); q.fill(); } };
      pad(0, 6, 13, 14, .2); pad(-9, 15, 8, 9, .4); pad(8, 17, 7, 9, -.2); const F = [[-11, -12, -.22, 1], [-3.5, -15, -.06, 1.12], [4.5, -14, .08, 1.05], [12, -9, .24, .84], [-19, 6, -.85, .85]];
      for (const [fx, fy, fa, l] of F) for (let k = 0; k < 5; k++) { const d = k * 5.4 * l; pad(fx + Math.sin(fa) * d, fy - Math.cos(fa) * d, 3.7 - k * .2, 4.8, fa); }
      if (drag) for (const [fx, fy, fa, l] of [...F, [-6, 14, 0, 1], [4, 15, 0, 1]]) for (let i = 0; i < 7; i++) { const x0 = fx + Math.sin(fa) * 20 * l * (i < 5 ? 1 : 0) + rr(-3, 3), y0 = fy - (i < 5 ? 16 : 0); q.globalAlpha = al * rr(.08, .3); q.strokeStyle = tone(rr(150, 240)); q.lineWidth = rr(.8, 3.4); q.beginPath(); q.moveTo(x0, y0); q.quadraticCurveTo(x0 + rr(-4, 4), y0 + drag * .5, x0 + rr(-9, 5), y0 + drag * rr(.6, 1)); q.stroke(); }
      q.restore(); };
    cell(0, 1152, 256, 384, () => { hand(78, 96, 1.55, -.18, 1, 120, 1); hand(176, 74, 1.5, .2, -1, 150, .95); hand(120, 250, 1.35, .5, 1, 0, .55); });        // both palms, sliding down
    cell(256, 1152, 256, 384, () => { hand(120, 120, 1.7, .12, 1, 190, 1); hand(196, 270, 1.3, .7, -1, 40, .6); hand(54, 300, 1.2, -.5, 1, 0, .5); });
    { const im = q.getImageData(0, 1152, 512, 384), D = im.data; for (let y = 0; y < 384; y++) for (let x = 0; x < 512; x++) D[(y * 512 + x) * 4 + 3] *= sstep(.30, .56, fbm(x / 512, y / 512, 26, 91, 4)); q.putImageData(im, 0, 1152); }   // skin never leaves an even print
    cell(512, 1152, 256, 256, (w, h) => { for (let i = 0; i < 260; i++) { const t = R(), y = h - 6 - t * h * .86, x = w / 2 + (R() - .5) * w * (.66 - .28 * t), r = rr(14, 46) * (1 - t * .3), gd = q.createRadialGradient(x, y, 0, x, y, r); q.globalAlpha = .15 * Math.pow(1 - t, 1.3); gd.addColorStop(0, '#fff'); gd.addColorStop(1, '#fff0'); q.fillStyle = gd; q.fillRect(x - r, y - r, r * 2, r * 2); } });   // soot licking up from an opening
    cell(768, 1152, 256, 256, (w, h) => { for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const d = Math.hypot(x - w / 2, y - h / 2) / (w * .5), n = fbm(x / 256, y / 256, 6, 77, 4), a = 1 - sstep(.40, .47, d * .78 + (n - .5) * .75); if (a > 0) { q.globalAlpha = a * (.72 + n * .28); q.fillStyle = tone(120 + 130 * n); q.fillRect(x, y, 2, 2); } } for (let i = 0; i < 70; i++) { const a = R() * TAU, d = rr(.32, .47) * w; q.globalAlpha = rr(.4, .9); q.fillStyle = tone(200); q.beginPath(); q.ellipse(w / 2 + Math.cos(a) * d, h / 2 + Math.sin(a) * d, rr(1, 4), rr(.8, 2), a, 0, TAU); q.fill(); } });
    cell(512, 1408, 128, 128, (w, h) => { const im = q.createImageData(w, h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const e = Math.min(x, w - 1 - x, y, h - 1 - y) / (w * .5); im.data.set([255, 255, 255, 235 * sstep(.05, .62, e)], (y * w + x) * 4); } q.putImageData(im, 512, 1408); });
    cell(640, 1408, 384, 64, (w, h) => { q.fillStyle = '#c8b060'; q.font = '700 46px "Arial Narrow",Impact,sans-serif'; q.textAlign = 'center'; q.textBaseline = 'middle'; q.globalAlpha = .75; q.fillText('NOT IN SERVICE', w / 2, h / 2 + 2, 350); q.globalCompositeOperation = 'destination-out'; q.globalAlpha = .6; for (let x = 0; x < w; x += 4) q.fillRect(x, 0, 1.2, h); for (let y = 0; y < h; y += 4) q.fillRect(0, y, w, 1.2); });
    cell(640, 1472, 384, 64, (w, h) => { q.translate(w, 0); q.scale(-1, 1); q.strokeStyle = tone(225); q.lineCap = 'round'; const L = { H: [[0, 0, 0, 1], [.8, 0, .8, 1], [0, .5, .8, .48]], E: [[0, 0, 0, 1], [0, 0, .7, .03], [0, .5, .6, .5], [0, 1, .75, .97]], L: [[0, 0, .03, 1], [.03, 1, .7, .98]], P: [[0, 0, .02, 1.05], [0, 0, .7, .1], [.7, .1, .66, .45], [.66, .45, 0, .55]], U: [[0, 0, .05, .9], [.05, .9, .7, .95], [.7, .95, .75, 0]], S: [[.75, .05, .1, .1], [.1, .1, .1, .45], [.1, .45, .72, .55], [.72, .55, .65, .95], [.65, .95, 0, 1]] }; let x = 34; for (const ch of 'HELP US') { if (ch === ' ') { x += 26; continue; } const sy = rr(-3, 3); const sc = rr(.85, 1.15), an = rr(-.1, .1); for (const [a, b, d, e] of L[ch]) { const bx = rr(-4, 4), by = rr(-3, 3); for (let k = 0; k < 6; k++) { q.globalAlpha = rr(.12, .34); q.lineWidth = rr(1.5, 6); q.beginPath(); q.moveTo(x + (a + b * an) * 32 * sc + rr(-1, 1), 10 + sy + b * 36 * sc + rr(-1, 1)); q.quadraticCurveTo(x + ((a + d) / 2 + (b + e) / 2 * an) * 32 * sc + bx, 10 + sy + (b + e) * 18 * sc + by, x + (d + e * an) * 32 * sc + rr(-2, 2), 10 + sy + e * 36 * sc + rr(-2, 3)); q.stroke(); } if (e > .8 && R() < .5) { q.globalAlpha = .3; q.lineWidth = 1.4; q.beginPath(); q.moveTo(x + d * 32 * sc, 44); q.lineTo(x + d * 32 * sc + 1, 62); q.stroke(); } } x += 46; } });   // written from the inside, so it reads backwards
    return wrap(c2, true);
  }
  /** Radial/soft sprites for particles, decals, the flashlight cookie. */
  function splat() {
    const [c, g] = canvas(256); const blob = (x, y, r) => { const q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, '#fff'); q.addColorStop(.72, '#fffd'); q.addColorStop(1, '#fff0'); g.fillStyle = q; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };
    blob(128, 128, 50); for (let i = 0; i < 60; i++) { const a = rng() * TAU, d = 28 + rng() * rng() * 95; blob(128 + Math.cos(a) * d, 128 + Math.sin(a) * d, (3 + rng() * 17) * (1 - d / 155)); }
    return wrap(c, true);
  }
  function hole() { const [c, g] = canvas(64), q = g.createRadialGradient(32, 32, 2, 32, 32, 30); q.addColorStop(0, '#fff'); q.addColorStop(.3, '#fff'); q.addColorStop(.45, '#fff8'); q.addColorStop(1, '#fff0'); g.fillStyle = q; g.fillRect(0, 0, 64, 64); return wrap(c, true); }
  function cookie() {
    const [c, g] = canvas(256); g.fillStyle = '#000'; g.fillRect(0, 0, 256, 256); const q = g.createRadialGradient(128, 128, 0, 128, 128, 126);
    for (let i = 0; i <= 24; i++) { const t = i / 24, L = 1.36 * Math.exp(-t * t * 27) + 0.34 * Math.exp(-t * t * 6) + .03 * Math.exp(-((t - .58) ** 2) * 220), e = 1 - sstep(.72, 1, t), v = Math.round(255 * Math.pow(clamp(L / 1.5 * e), 1 / 2.2)); q.addColorStop(t, `rgb(${v},${Math.round(v * .985)},${Math.round(v * (.94 - t * .05))})`); } g.fillStyle = q; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(0,0,0,${rng() * .14})`; g.beginPath(); g.arc(128 + (rng() - .5) * 190, 128 + (rng() - .5) * 190, 4 + rng() * 18, 0, TAU); g.fill(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  return { defs, glass, facade, windows, marking, noise, signs, graffiti, splat, hole, cookie, canvas };
})();


export { Tex };
