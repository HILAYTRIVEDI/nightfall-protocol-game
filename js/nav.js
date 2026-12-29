import { V3, clamp } from './core.js';
import { HALF } from './materials.js';
import { Physics } from './physics.js';

/* ============================================================================
   5. NAVIGATION — Dijkstra flow fields on a 0.75 m grid
   One field per *target* serves any number of zombies, which is what makes a
   40-strong horde affordable: each zombie only reads its neighbouring cells.
   ========================================================================== */
const Nav = {
  S: .75, N: Math.ceil(HALF * 2 / .75), cost: null,
  idx(x, z) { return clamp(Math.floor((z + HALF) / this.S), 0, this.N - 1) * this.N + clamp(Math.floor((x + HALF) / this.S), 0, this.N - 1); },
  build() {
    const N = this.N; this.cost = new Uint8Array(N * N).fill(1);
    for (const c of Physics.all) {
      if (c.nonav) continue; const base = c.y0 < .2 ? 0 : .15; if (c.y1 - base < .55 || c.y0 > 1.4) continue;
      const v = c.door ? 3 : c.y1 <= 1.62 && !c.novault ? 7 : 0, r = Math.max(.27, .39 - Math.min(c.hx, c.hz));     // walls must stay wider than one cell or paths leak through
      const i0 = Math.floor((c.x - c.ex - r + HALF) / this.S), i1 = Math.floor((c.x + c.ex + r + HALF) / this.S), j0 = Math.floor((c.z - c.ez - r + HALF) / this.S), j1 = Math.floor((c.z + c.ez + r + HALF) / this.S);
      for (let j = Math.max(0, j0); j <= Math.min(N - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(N - 1, i1); i++) {
        if (Physics.dist2(c, (i + .5) * this.S - HALF, (j + .5) * this.S - HALF) > r * r) continue; const k = j * N + i; if (this.cost[k] !== 0) this.cost[k] = v === 0 ? 0 : Math.max(this.cost[k], v);
      }
    }
    for (let i = 0; i < N; i++) for (const k of [i, (N - 1) * N + i, i * N, i * N + N - 1]) this.cost[k] = 0;
  },
  open(x, z) { return this.cost[this.idx(x, z)] === 1; },
};
class FlowField {
  constructor() { this.d = new Uint16Array(Nav.N * Nav.N); this.target = new V3(); this.id = 0; this.age = 99; this.buckets = Array.from({ length: 128 }, () => []); }
  compute(x, z, maxD = 5200) {
    const N = Nav.N, d = this.d, cost = Nav.cost, B = this.buckets; d.fill(65535); this.target.set(x, 0, z); this.age = 0; for (const b of B) b.length = 0;
    let s = Nav.idx(x, z);
    if (!cost[s]) { let bd = 1e9, bi = s; const ci = s % N, cj = (s / N) | 0; for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) { const q = (cj + j) * N + ci + i; if (cost[q] && i * i + j * j < bd) { bd = i * i + j * j; bi = q; } } s = bi; }
    d[s] = 0; B[0].push(s); let left = 1;
    for (let cur = 0; left > 0 && cur < maxD; cur++) {                      // Dial's algorithm: circular integer buckets, no heap
      const b = B[cur & 127];
      for (let q = 0; q < b.length; q++) {
        const k = b[q]; left--; if (d[k] !== cur) continue;
        const e = cost[k + 1], w = cost[k - 1], n = cost[k - N], so = cost[k + N];
        const rel = (m, c) => { const v = cur + c; if (v < d[m]) { d[m] = v; B[v & 127].push(m); left++; } };
        if (e) rel(k + 1, 5 * e); if (w) rel(k - 1, 5 * w); if (n) rel(k - N, 5 * n); if (so) rel(k + N, 5 * so);
        if (e && so && cost[k + N + 1]) rel(k + N + 1, 7 * cost[k + N + 1]); if (w && so && cost[k + N - 1]) rel(k + N - 1, 7 * cost[k + N - 1]);
        if (e && n && cost[k - N + 1]) rel(k - N + 1, 7 * cost[k - N + 1]); if (w && n && cost[k - N - 1]) rel(k - N - 1, 7 * cost[k - N - 1]);
      }
      b.length = 0;
    }
  }
  /** Direction downhill from (x,z), looking a few cells ahead so paths are not staircase-shaped. */
  dir(x, z, out) {
    const N = Nav.N, d = this.d; let k = Nav.idx(x, z), any = false; const sk = k;
    if (d[k] === 65535) {   // pushed into a blocked cell: rejoin the field at the best cell we can actually see
      let bk = -1, bd = 65535; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const q = k + j * N + i; if (!(d[q] < bd)) continue; const cx = (q % N + .5) * Nav.S - HALF - x, cz = (((q / N) | 0) + .5) * Nav.S - HALF - z, l = Math.hypot(cx, cz) || 1, h = Physics.ray(x, .85, z, cx / l, 0, cz / l, l); if (h) continue; bd = d[q]; bk = q; }
      if (bk < 0) return false; out.set((bk % N + .5) * Nav.S - HALF - x, 0, (((bk / N) | 0) + .5) * Nav.S - HALF - z); return out.lengthSq() > 1e-6 ? (out.normalize(), true) : false;
    }
    for (let s = 0; s < 3; s++) {
      let bk = k, bd = d[k]; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const q = k + j * N + i; if (d[q] < bd && (!i || !j || (Nav.cost[k + i] && Nav.cost[k + j * N]))) { bd = d[q]; bk = q; } }
      if (bk === k) break; k = bk; any = true; if (Nav.cost[k] !== 1) break;
    }
    if (!any || k === sk) return false; out.set((k % N + .5) * Nav.S - HALF - x, 0, (((k / N) | 0) + .5) * Nav.S - HALF - z); return out.lengthSq() > 1e-6 ? (out.normalize(), true) : false;
  }
  at(x, z) { return this.d[Nav.idx(x, z)]; }
}


export { FlowField, Nav };
