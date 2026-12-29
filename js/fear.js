import { PI, TAU, V3, clamp, damp, lerp, mulberry, sstep } from './core.js';
import { Physics } from './physics.js';
import { inSafe } from './world.js';

/* ============================================================================
   13b. FEAR — how much dread the moment deserves, and the rare things that use it
   Reads the horde; never spawns, damages or changes numbers. Public, for lights:
     tension 0..1 · lampDip 0..1 with lampI (index into world.sources) and lampAt · torchDip 0..1 · hush 0..1 · relief 0..1
   All of them are 0 whenever nothing is happening, on death, and after reset().
   ========================================================================== */
const _f1 = new V3(), _f2 = new V3();
class Fear {
  constructor(G) { this.G = G; this.rn = mulberry((Date.now() ^ 0x5bd1e995) | 0); this.lampAt = new V3(); G.audio.fear = this; this.reset(); }
  reset() {
    this.tension = this.want = 0; this.hush = this.relief = 0; this.lampDip = this.torchDip = 0; this.lampI = -1; this.flyAt = null; this.rainy = 0;
    this.scan = 0; this.fight = 0; this.quiet = 0; this.since = 0; this.reliefT = 0; this.hushT = 0; this.lampT = this.torchT = -1; this.next = 24 + this.rn() * 22; this.amb = 7 + this.rn() * 9; this.last = ''; this.near = null; this.heat = 0; this.flyT = 0; this.count = {};
    if (this.w) this.w.still = 0; this.w = null; this.wT = this.wSeen = this.wAway = this.wStage = 0; this.G.audio.hushAll();
  }
  r(a, b) { return a + this.rn() * (b - a); }
  /** Inside the frame (a little generous) and not behind anything. */
  sees(p, h, dotMin = .6) { const C = this.G.cam; _f1.set(p.x, p.y + h, p.z); _f2.subVectors(_f1, C.position); const l = _f2.length() || 1; return _f2.dot(this.fwd) / l > dotMin && Physics.los(C.position, _f1); }
  update(dt) {
    const G = this.G, P = G.player; if (!P.alive) { this.quell(dt); return; } this.fwd = G.cam.getWorldDirection(this.fwd || new V3()); this.since += dt;
    this.steps(dt); if ((this.scan -= dt) <= 0) { this.scan = .15; this.survey(.15); }
    // a fight that has gone quiet earns real silence; otherwise dread climbs in seconds and leaks away slowly
    if (this.heat > 0) { this.fight = Math.min(12, this.fight + dt); this.quiet = 0; this.reliefT = 0; } else { this.quiet += dt; if (this.fight > 3 && this.quiet > 1.6) { this.reliefT = 9 + this.fight; this.fight = 0; this.next = Math.max(this.next, 22); } else if (this.quiet > 6) this.fight = 0; }
    this.reliefT = Math.max(0, this.reliefT - dt); this.relief = damp(this.relief, this.reliefT > 0 ? 1 : 0, this.reliefT > 0 ? 1.1 : .3, dt); const to = this.reliefT > 0 ? .03 : this.want; this.tension = damp(this.tension, to, to > this.tension ? .55 : this.reliefT > 0 ? .8 : .16, dt);
    this.hushT = Math.max(0, this.hushT - dt); this.hush = damp(this.hush, this.hushT > 0 ? 1 : 0, this.hushT > 0 ? 1.8 : .7, dt); this.dips(dt); this.watcher(dt); this.far(dt);
    if (this.heat === 0 && this.reliefT <= 0 && !this.w && (this.next -= dt) <= 0) { this.next = this.scare() ? lerp(this.r(58, 125), this.r(38, 90), G.atmo.night) : 5; }
  }
  quell(dt) { this.tension = damp(this.tension, 0, 1, dt); this.hush = this.relief = this.lampDip = this.torchDip = 0; this.lampI = -1; }
  /** Six times a second: who is close, who is close and unseen, how many are hunting. */
  survey(dt) {
    const G = this.G, P = G.player, E = G.cam.position, n = G.atmo.dark; let best = 0, heat = 0, crowd = 0; this.near = null;
    for (const z of G.horde.pool) {
      if (!z.alive) continue; const dx = z.pos.x - E.x, dz = z.pos.z - E.z, d = Math.hypot(dx, dz); if (!Number.isFinite(d) || d > 32) continue; const hunt = z.state === 'chase' || z.state === 'attack' || z.state === 'charge'; if (hunt && d < 24) heat++;
      const seen = (dx * this.fwd.x + dz * this.fwd.z) / (d || 1) > .62 && (d < 9 || n < .5 || P.lightV > .5), w = Math.pow(1 - d / 32, 1.5) * (hunt ? 1 : .62) * (seen ? .45 : 1); if (w > best) { best = w; if (!seen) this.near = z; }
      // anything unseen and within arm's length of trouble must give itself away: a breath, a gurgle, or the sound before the blow
      z.quietT = (z.quietT ?? this.r(0, 2)) - dt; if (d < 9 && ++crowd && z.stagger <= 0) { const lunge = z.state === 'attack' && z.fSt !== 'attack' && !z.hitDone; if (lunge && !seen && !G.audio.speaking(z.pos)) { G.audio.zombie(z.type, 'attack', z.pos, 1.2); z.quietT = 1.5; } else if (z.quietT <= 0 && z.state !== 'attack') { const rear = !seen && d < 7; G.audio.zombie(z.type, 'breath', z.pos, rear ? 1.5 : 1); z.quietT = this.r(1.9, 3.4) * (rear ? .65 : hunt ? 1 : 1.5) * (1 + Math.max(0, (this.crowd | 0) - 2) * .45); } } z.fSt = z.state;
    }
    this.crowd = crowd; this.heat = heat; this.rainy = clamp(G.weather.level * 1.5); this.want = clamp(.15 + .12 * n + best * .6 + .2 * clamp(1 - P.health / 70) + .14 * clamp(this.since / 110) + Math.min(.32, heat * .08) - (G.power > 0 && inSafe(P.pos) && !heat ? .15 : 0));
    if ((this.flyT -= dt) <= 0) { this.flyT = 1.2; this.flies(E); }
  }
  /** Flies: on dressed carcasses if the world lists any (world.carrion), on fresh kills, or on seven fixed corners of the district. */
  flies(E) {
    const G = this.G; this.flyAt = null; if (G.atmo.dark > .5) return; if (!this.rot) { const r = mulberry(4021), O = G.world.open; this.rot = []; for (let i = 0; i < 900 && this.rot.length < 7 && O.length; i++) { const p = O[Math.floor(r() * O.length)]; if (!Physics.free(p.x, p.z, 1.5, .3, 1.5) && this.rot.every(q => q.distanceTo(p) > 22)) this.rot.push(p); } }
    let b = 15; for (const p of G.world.carrion && G.world.carrion.length ? G.world.carrion : this.rot) { const d = Math.hypot(p.x - E.x, p.z - E.z); if (d < b) { b = d; this.flyAt = p; } } for (const z of G.horde.pool) if (z.active && z.dead && z.t > 4) { const d = Math.hypot(z.pos.x - E.x, z.pos.z - E.z); if (d < b) { b = d; this.flyAt = z.pos; } }
  }
  /** Footfalls from the same landing flags the leg solver raises, plus the scrape of a dragged foot. */
  steps(dt) { const G = this.G, E = G.cam.position; for (const z of G.horde.pool) { if (!z.alive) continue; const a = z.feet[0], b = z.feet[1], far = (z.pos.x - E.x) ** 2 + (z.pos.z - E.z) ** 2 > 400; if (!far && z.spd > .3) { if (a.hit) G.audio.foot(z.type, a.p, 'step'); if (b.hit) G.audio.foot(z.type, b.p, 'step'); else if (z.limp > .45 && z.type === 'shambler' && b.u < 1 && z.fU >= 1) G.audio.foot(z.type, b.p, 'drag'); } z.fU = b.u; } }
  /** Sparse life of the district, tens of metres away. */
  far(dt) {
    if ((this.amb -= dt) > 0) return; const n = this.G.atmo.dark > .5, A = this.G.audio, a = this.r(0, TAU), q = this.rn(); this.amb = n ? this.r(16, 48) : this.r(12, 36); if (this.reliefT > 0 || this.heat > 2) return;
    if (n) q < .38 ? A.distant('creak', a, this.r(30, 55), 9, 900) : q < .7 ? A.distant('far.moan', a, this.r(45, 70), 10, 800) : A.distant('shutter', a, this.r(45, 75), 11, 600); else q < .36 ? A.distant('creak', a, this.r(28, 50), 9, 1300) : q < .66 ? A.distant('far.moan', a, this.r(45, 70), 10, 900) : q < .86 ? A.distant('shutter', a, this.r(45, 70), 10, 700) : A.distant('car', a, this.r(35, 55), 10, 900);
  }
  /* ---- scares: each checks that it can work here and now, and none repeats back to back ---- */
  scare() {
    const G = this.G, n = G.atmo.night, L = [['watch', 3], ['hit', 2], ['scream', 1.4]]; if (n > .5) L.push(['lull', 1.6], ['lamp', 1.8], ['torch', G.player.lightOn ? 1.6 : 0]);
    for (let k = 0; k < 4; k++) { let s = 0; for (const e of L) if (e[0] !== this.last) s += e[1]; if (s <= 0) return false; let q = this.rn() * s, p = null; for (const e of L) if (e[0] !== this.last && e[1] > 0) { p = e; if ((q -= e[1]) <= 0) break; } if (this[p[0]]()) { this.last = p[0]; this.count[p[0]] = (this.count[p[0]] || 0) + 1; if (p[0] !== 'watch') this.since = 0; return true; } p[1] = 0; } return false;
  }
  scream() { this.hushT = 1.2; const a = this.r(0, TAU); this.G.later(.9, () => this.G.audio.distant('far.scream', a, this.r(48, 72), 13, 1500)); return true; }
  lull() { if (this.tension < .2) return false; this.hushT = this.r(5, 8); return true; }
  /** A blow on whatever stands 8 to 24 m away, somewhere behind or beside the player. Sound only: it does not draw the horde. */
  hit() { const G = this.G, E = G.cam.position, f = Math.atan2(this.fwd.z, this.fwd.x); for (let i = 0; i < 8; i++) { const a = f + (this.rn() < .5 ? 1 : -1) * this.r(1.4, PI), h = Physics.ray(E.x, 1.1, E.z, Math.cos(a), 0, Math.sin(a), 24); if (!h || !h.c || h.t < 8) continue; const m = h.c.mat, k = m === 'metal' ? (h.c.y1 > 2.2 ? 'shutter' : 'car') : h.c.y1 > 2.2 ? 'shutter' : 'wood'; G.audio.at(k, _f1.set(E.x + Math.cos(a) * h.t, 1.1, E.z + Math.sin(a) * h.t), 3, .5); return true; } return false; }
  /** The nearest live street source struggles, then goes out for a moment. The atmosphere decides what that looks like. */
  lamp() { const G = this.G, E = G.cam.position, S = G.world.sources; let b = 20, k = -1; for (let i = 0; i < S.length; i++) { const q = S[i]; if (q.f === 'fire' || q.f === 'uv' || q.f === 'hazard' || !(q.v > .3)) continue; const d = Math.hypot(q.p.x - E.x, q.p.z - E.z); if (d > 3 && d < b) { b = d; k = i; } } if (k < 0) return false; this.lampI = k; this.lampAt.copy(S[k].p); this.lampT = 0; G.audio.at('lamp', this.lampAt, 1.6, .15); return true; }
  /** Only when something unseen really is close: the torch sags twice. */
  torch() { const G = this.G, z = this.near; if (!G.player.lightOn || !z || z.pos.distanceTo(G.cam.position) > 18) return false; this.torchT = 0; return true; }
  dips(dt) {   // at most two dips inside a second, far below 3 Hz
    if (this.lampT >= 0) { const t = this.lampT += dt; this.lampDip = t < .7 ? .25 * sstep(0, .7, t) : t < 1.7 ? .55 - .3 * Math.cos((t - .7) * TAU * 1.5) : t < 4.6 ? 1 : 1 - sstep(4.6, 5.4, t); if (t > 5.4) { this.lampT = -1; this.lampDip = 0; this.lampI = -1; } }
    if (this.torchT >= 0) { const t = this.torchT += dt; this.torchDip = .6 * Math.sin(PI * clamp(t / .5)) + .8 * Math.sin(PI * clamp((t - .75) / .7)); if (t > 1.5) { this.torchT = -1; this.torchDip = 0; } }
  }
  /* ---- the watcher: one of the idle dead is moved, unseen, to the edge of what you can make out, and stands. Look away and it has turned to you, or is not there ---- */
  watch() {
    const G = this.G, E = G.cam.position, W = G.world.open, n = G.atmo.dark, hi = Math.max(19, clamp(.45 / G.scene.fog.density, 20, 28) * lerp(1, .74, n)), lo = Math.max(13.5, hi * .62);   // never inside the range at which a standing one would notice you
    let z = null, zd = 0;
    for (const q of G.horde.pool) if (q.alive && (q.state === 'idle' || q.state === 'wander') && !q.sees && (q.type === 'shambler' || q.type === 'runner') && q.stagger <= 0 && q.stun <= 0) { const d = Math.hypot(q.pos.x - E.x, q.pos.z - E.z); if (d > 16 && d > zd && !this.sees(q.pos, 1.2, .4)) { z = q; zd = d; } } if (!z) return false;
    for (let i = 0; i < 200; i++) { const p = W[Math.floor(this.rn() * W.length)], d = Math.hypot(p.x - E.x, p.z - E.z); if (d < lo || d > hi || inSafe(p, 5)) continue; _f1.set(p.x - E.x, 0, p.z - E.z).divideScalar(d); if (_f1.dot(this.fwd) > .42) continue; _f2.set(p.x, 1.5, p.z); if (!Physics.los(E, _f2) || !Physics.los(E, _f2.setY(.7)) || G.horde.pool.some(q => q.active && q !== z && q.pos.distanceToSquared(p) < 9)) continue; this.move(z, p); z.yaw = this.toMe(z) + (this.rn() < .6 ? PI + this.r(-.5, .5) : 0); this.w = z; this.wStage = 0; this.wT = 45; this.wSeen = this.wAway = 0; z.still = 1; return true; } return false;
  }
  toMe(z) { const E = this.G.cam.position; return Math.atan2(z.pos.x - E.x, z.pos.z - E.z); }
  move(z, p) { z.pos.set(p.x, Physics.support(p.x, p.z, .2, .6, .3), p.z); z.vel.set(0, 0, 0); z.last.copy(z.pos); z.state = 'idle'; z.t = 60; z.wake = 1; z.jam = z.stuck = 0; }
  letGo() { const z = this.w; this.w = null; if (!z) return; z.still = 0; if (z.alive && z.state === 'idle') z.t = this.r(1, 4); }
  watcher(dt) {
    const z = this.w; if (!z) return; const d = z.pos.distanceTo(this.G.cam.position); this.wT -= dt; if (!z.alive || z.state !== 'idle' || this.wT <= 0 || d < 9 || d > 60) return this.letGo(); z.t = 60; const v = this.sees(z.pos, 1.5, .72);
    if (v) { this.wSeen += dt; this.wAway = 0; } else this.wAway += dt;
    if (this.wStage === 0 && this.wSeen > .55) { this.wStage = 1; this.since = 0; this.hushT = 2.5; this.wT = 30; }
    else if (this.wStage === 1 && this.wAway > .7) { const p = this.rn() < .5 ? this.hide(z) : null; if (p) { this.move(z, p); this.letGo(); } else { z.yaw = this.toMe(z); z.still = 2; this.wStage = 2; this.wSeen = 0; this.wT = 25; } }
    else if (this.wStage === 2 && this.wSeen > 3.5) this.letGo();
  }
  /** A spot at least as far away that cannot be seen from here. */
  hide(z) { const E = this.G.cam.position, W = this.G.world.open; for (let i = 0; i < 60; i++) { const p = W[Math.floor(this.rn() * W.length)], d = Math.hypot(p.x - E.x, p.z - E.z); if (d < 26 || d > 62 || inSafe(p, 5)) continue; _f2.set(p.x, 1.5, p.z); if (!Physics.los(E, _f2) && !this.G.horde.pool.some(q => q.active && q !== z && q.pos.distanceToSquared(p) < 4)) return p; } return null; }
}


export { Fear };
