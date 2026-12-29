import { clamp } from './core.js';
import { HALF } from './materials.js';

/* ============================================================================
   4. COLLISION — oriented boxes in a spatial hash
   Every solid is a yaw-rotated box. Characters are vertical cylinders resolved
   against them (which gives wall sliding for free); bullets, sight lines and the
   camera all use the same analytic raycast, so nothing disagrees about geometry.
   ========================================================================== */
const Physics = {
  CELL: 6, N: 34, OFF: 102, grid: [], all: [], stamp: 0, out: [],
  reset() { this.grid = Array.from({ length: this.N * this.N }, () => []); this.all = []; },
  ci(v) { return clamp(Math.floor((v + this.OFF) / this.CELL), 0, this.N - 1); },
  /** x,z centre · hx,hz half extents · yaw · y0..y1 vertical span */
  add(x, z, hx, hz, yaw, y0, y1, o = {}) {
    const c = { x, z, hx, hz, c: Math.cos(yaw), s: Math.sin(yaw), y0, y1, off: false, q: 0, ...o }; this.all.push(c);
    const ex = Math.abs(c.c) * hx + Math.abs(c.s) * hz, ez = Math.abs(c.s) * hx + Math.abs(c.c) * hz; c.ex = ex; c.ez = ez;
    for (let i = this.ci(x - ex); i <= this.ci(x + ex); i++) for (let j = this.ci(z - ez); j <= this.ci(z + ez); j++) this.grid[j * this.N + i].push(c);
    return c;
  },
  query(x, z, r) {
    const o = this.out; o.length = 0; const st = ++this.stamp, i1 = this.ci(x + r), j1 = this.ci(z + r);
    for (let i = this.ci(x - r); i <= i1; i++) for (let j = this.ci(z - r); j <= j1; j++) for (const c of this.grid[j * this.N + i])
      if (c.q !== st) { c.q = st; if (!c.off && Math.abs(c.x - x) < c.ex + r && Math.abs(c.z - z) < c.ez + r) o.push(c); }
    return o;
  },
  /** squared distance from point to box footprint; also leaves the local delta in _d */
  _d: { lx: 0, lz: 0, dx: 0, dz: 0 },
  dist2(c, x, z) {
    const rx = x - c.x, rz = z - c.z, lx = c.c * rx - c.s * rz, lz = c.s * rx + c.c * rz, D = this._d;
    D.lx = lx; D.lz = lz; D.dx = lx - clamp(lx, -c.hx, c.hx); D.dz = lz - clamp(lz, -c.hz, c.hz); return D.dx * D.dx + D.dz * D.dz;
  },
  free(x, z, r, y0, y1) { for (const c of this.query(x, z, r)) if (c.y1 > y0 && c.y0 < y1 && this.dist2(c, x, z) < r * r) return false; return true; },
  /** highest walkable top under a disc, no higher than feet + step */
  support(x, z, r, feet, step) { let h = 0; for (const c of this.query(x, z, r)) if (c.y1 > h && c.y1 <= feet + step && this.dist2(c, x, z) < r * r) h = c.y1; return h; },
  hit: null,
  resolve(p, r, y0, y1) {
    this.hit = null;
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (const c of this.query(p.x, p.z, r)) {
        if (c.y1 <= y0 || c.y0 >= y1) continue; const d2 = this.dist2(c, p.x, p.z); if (d2 >= r * r) continue;
        const D = this._d; let nx, nz, push;
        if (d2 > 1e-9) { const d = Math.sqrt(d2); nx = D.dx / d; nz = D.dz / d; push = r - d; }
        else { const px = c.hx - Math.abs(D.lx), pz = c.hz - Math.abs(D.lz); if (px < pz) { nx = Math.sign(D.lx) || 1; nz = 0; push = px + r; } else { nx = 0; nz = Math.sign(D.lz) || 1; push = pz + r; } }
        push += 1e-4; p.x += (c.c * nx + c.s * nz) * push; p.z += (-c.s * nx + c.c * nz) * push; moved = true; this.hit = c;
      }
      if (!moved) break;
    }
    return this.hit;
  },
  /** Shared character controller: substepped slide, step-up, gravity, ceiling. */
  move(b, dt, step = .42) {
    const dx = b.vel.x * dt, dz = b.vel.z * dt, n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (b.r * .7))); let hit = null;
    for (let i = 0; i < n; i++) { b.pos.x += dx / n; b.pos.z += dz / n; hit = this.resolve(b.pos, b.r, b.pos.y + (b.grounded ? step : .12), b.pos.y + b.h) || hit; }
    const L = HALF - 2.5; b.pos.x = clamp(b.pos.x, -L, L); b.pos.z = clamp(b.pos.z, -L, L);
    b.vel.y -= 17 * dt; let ny = b.pos.y + b.vel.y * dt;
    if (b.vel.y > 0) for (const c of this.query(b.pos.x, b.pos.z, b.r)) if (c.y0 >= b.pos.y + b.h - .05 && c.y0 < ny + b.h && this.dist2(c, b.pos.x, b.pos.z) < b.r * b.r) { ny = c.y0 - b.h - .01; b.vel.y = 0; }
    const g = this.support(b.pos.x, b.pos.z, b.r * .72, b.pos.y, b.grounded ? step : .2); b.landed = 0;
    if (b.vel.y <= 0 && ny <= g + (b.grounded ? .32 : 0)) { if (!b.grounded) b.landed = -b.vel.y; b.pos.y = b.grounded && g > b.pos.y ? Math.min(g, b.pos.y + 3.2 * dt + (g - b.pos.y) * .35) : g; b.vel.y = 0; b.grounded = true; }
    else { b.pos.y = ny; b.grounded = false; }
    return hit;
  },
  R: { t: 0, nx: 0, ny: 0, nz: 0, c: null },
  /** Nearest hit along a normalised ray, or null. DDA over the hash, slab test per box. */
  ray(ox, oy, oz, dx, dy, dz, max, skip) {
    let best = max, hc = null, nx = 0, ny = 0, nz = 0; const st = ++this.stamp, S = this.CELL;
    if (dy < -1e-6) { const t = -oy / dy; if (t < best) { best = t; ny = 1; } }
    let i = Math.floor((ox + this.OFF) / S), j = Math.floor((oz + this.OFF) / S); const si = dx > 0 ? 1 : -1, sj = dz > 0 ? 1 : -1;
    const tdx = Math.abs(dx) > 1e-9 ? S / Math.abs(dx) : Infinity, tdz = Math.abs(dz) > 1e-9 ? S / Math.abs(dz) : Infinity;
    let tx = Math.abs(dx) > 1e-9 ? ((i + (dx > 0 ? 1 : 0)) * S - this.OFF - ox) / dx : Infinity, tz = Math.abs(dz) > 1e-9 ? ((j + (dz > 0 ? 1 : 0)) * S - this.OFF - oz) / dz : Infinity, t = 0;
    while (t <= best && i >= 0 && j >= 0 && i < this.N && j < this.N) {
      for (const c of this.grid[j * this.N + i]) {
        if (c.q === st || c.off) continue; c.q = st; if (skip && c[skip]) continue;
        const rx = ox - c.x, rz = oz - c.z, lx = c.c * rx - c.s * rz, lz = c.s * rx + c.c * rz, ex = c.c * dx - c.s * dz, ez = c.s * dx + c.c * dz;
        let t0 = 0, t1 = best, ax = -1, sg = 0;
        const slab = (o, d, lo, hi, a) => { if (Math.abs(d) < 1e-9) return o >= lo && o <= hi; let a0 = (lo - o) / d, a1 = (hi - o) / d, s = -1; if (a0 > a1) { const q = a0; a0 = a1; a1 = q; s = 1; } if (a0 > t0) { t0 = a0; ax = a; sg = s; } if (a1 < t1) t1 = a1; return t0 <= t1; };
        if (slab(lx, ex, -c.hx, c.hx, 0) && slab(lz, ez, -c.hz, c.hz, 2) && slab(oy, dy, c.y0, c.y1, 1) && ax >= 0 && t0 < best) {
          best = t0; hc = c; if (ax === 1) { nx = nz = 0; ny = sg; } else { const a = ax === 0 ? sg : 0, b = ax === 2 ? sg : 0; nx = c.c * a + c.s * b; nz = -c.s * a + c.c * b; ny = 0; }
        }
      }
      if (tx < tz) { t = tx; tx += tdx; i += si; } else { t = tz; tz += tdz; j += sj; }
    }
    if (best >= max) return null; const R = this.R; R.t = best; R.nx = nx; R.ny = ny; R.nz = nz; R.c = hc; return R;
  },
  los(a, b) { const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, l = Math.hypot(dx, dy, dz); return l < .01 || !this.ray(a.x, a.y, a.z, dx / l, dy / l, dz / l, l - .05, 'see'); },
};


export { Physics };
