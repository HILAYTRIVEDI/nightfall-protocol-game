import * as THREE from 'three';
import { CYCLE } from './atmosphere.js';
import { buildBody } from './bodies.js';
import { DOWN, PI, TAU, UP, V3, _c1, _q1, _v1, _v2, _v3, _v4, angDiff, clamp, damp, lerp, pick, rand, sstep } from './core.js';
import { SphG, dr, groundH, kerbDist } from './geometry.js';
import { HALF, bodyMat } from './materials.js';
import { FlowField } from './nav.js';
import { Physics } from './physics.js';
import { Rig, armIK } from './rig.js';
import { SAFE, inSafe } from './world.js';
import { dressZombie, zombieGeo } from './camp/zombie-body.js';

/* ============================================================================
   13. HORDE — archetypes, perception, steering, procedural animation, director
   Rendering: each zombie is one SkinnedMesh over a sculpted body with three LODs;
   colour, clothing damage and gore are per-zombie uniforms on a shared program.
   ========================================================================== */
const ZT = {
  shambler: { hp: 70,  r: .34, h: 1.75, walk: .75, run: 1.75, night: 1.45, dmg: 11, wind: .55, cool: 1.0, reach: 1.25, see: 17, hear: 1.0, poise: 20,  mass: 1,   turn: 3.2, eye: [1, .5, .12],  climb: 1.4 },
  runner:   { hp: 52,  r: .30, h: 1.65, walk: 1.3, run: 5.0,  night: 1.18, dmg: 9,  wind: .3,  cool: .65, reach: 1.25, see: 24, hear: 1.5, poise: 14,  mass: .8,  turn: 7,   eye: [1, .2, .05],  climb: .5 },
  brute:    { hp: 460, r: .46, h: 2.1, walk: .9,  run: 2.5,  night: 1.2,  dmg: 30, wind: .75, cool: 1.5, reach: 1.9,  see: 20, hear: 1.1, poise: 150, mass: 5,   turn: 2.4, eye: [1, .1, .03],  climb: .9 },
  stalker:  { hp: 185, r: .32, h: 1.9,  walk: 1.9, run: 6.3,  night: 1,    dmg: 20, wind: .32, cool: .8,  reach: 1.55, see: 40, hear: 1.7, poise: 60,  mass: 1.1, turn: 8,   eye: [.7, 1, .85],  climb: .4 },
};
const MAXZ = 44, VARIANTS = { shambler: 2, runner: 1, brute: 1, stalker: 1 };
const SKINS = { shambler: [0x6f6852, 0x5c624e, 0x71604f, 0x5a5654, 0x54483a], runner: [0x6e5f54, 0x625c4a, 0x544640, 0x5f5f56], brute: [0x5d5a42, 0x535a44, 0x5a4f46], stalker: [0x4a4038, 0x40403a, 0x4a3c36] };
const RAGS = [0x5b6470, 0x6a5a48, 0x4d5a4a, 0x8a7e70, 0x6a3f3a, 0x958d78, 0x3f4f63, 0x7b5046, 0x6b6f45, 0xa39a8a], PANTS = [0x39465c, 0x51473a, 0x35382f, 0x5a4e44, 0x2f3238, 0x4a5058];
/* ---- locomotion shared by zombies and the player ----
   One clock: gait / TAU is the phase in cycles, and the left foot lands on every whole number. GAIT holds the only stride
   and duty numbers, so the trunk (pose) and the feet (legs) cannot drift apart. s = [base, per m/s, max] stride in metres,
   v = walk→run speeds, d = duty, fr = share of the stance ahead of the hip, heel / lift / land = push-off, clearance, strike. */
const GAIT = {
  shambler: { s: [TAU / 4.2, 0, 2], v: [.8, 2.6], d: [.6, .52], fr: .47, heel: [.45, .7], lift: [.045, .075], land: [.08, .14], w: [.115, .115], kick: 0 },   // 4.2 also drives the limp speed pulse in finish()
  runner:   { s: [.72, .43, 3], v: [1.2, 4.4], d: [.6, .26], fr: .4, heel: [.62, 1.0], lift: [.085, .31], land: [.12, .02], w: [.105, .07], kick: .65 },
  brute:    { s: [.84, .5, 4], v: [1.4, 7], d: [.61, .32], fr: .46, heel: [.4, .78], lift: [.085, .18], land: [.2, .06], w: [.21, .18], kick: .18 },
  stalker:  { s: [.95, .4, 3.5], v: [1.8, 5.5], d: [.58, .27], fr: .4, heel: [.6, .95], lift: [.11, .34], land: [-.14, -.12], w: [.12, .08], kick: .5 },
  player:   { s: [2.7, 0, 4], v: [1.4, 5.6], d: [.45, .28], fr: .42, heel: [.6, 1], lift: [.09, .29], land: [.2, .04], w: [.095, .06], kick: .55 },
};
const frac = (x) => x - Math.floor(x);
function gaitAt(t, v, S, o) { const q = GAIT[t], r = o.run = sstep(q.v[0], q.v[1], v), m = (a) => lerp(a[0], a[1], r); o.stride = Math.min(q.s[2], q.s[0] + q.s[1] * v / S) * S; o.duty = m(q.d); o.fr = q.fr; o.heel = m(q.heel); o.lift = m(q.lift); o.land = m(q.land); o.w = m(q.w); o.kick = q.kick * r; o.off = .5; o.d2 = o.duty; return o; }
/** Damped spring channel k on o (implicit, so it is stable at any dt). f in Hz, z = damping ratio. */
function spr(o, k, to, f, z, dt) { const q = o.sp[k] || (o.sp[k] = { x: to, v: 0 }), w = f * TAU; q.v = (q.v + dt * w * w * (to - q.x)) / (1 + 2 * z * w * dt + w * w * dt * dt); return q.x += q.v * dt; }
/** Real motion of the root, measured from its displacement: velocity, local acceleration (f forward, s right) and yaw rate. */
function kin(o, dt) {
  const p = o.pos, t = Math.max(dt, 1e-4); let K = o.K; if (!K) K = o.K = { x: p.x, z: p.z, yaw: o.yaw, vx: 0, vz: 0, v: 0, af: 0, as: 0, w: 0 };
  let dx = (p.x - K.x) / t, dz = (p.z - K.z) / t; if (Math.hypot(p.x - K.x, p.z - K.z) > .9) { dx = dz = 0; K.vx = K.vz = K.v = K.af = K.as = K.w = 0; K.yaw = o.yaw; for (const f of o.feet) f.on = false; } K.x = p.x; K.z = p.z;
  const a = 1 - Math.exp(-14 * dt), nx = lerp(K.vx, dx, a), nz = lerp(K.vz, dz, a), ax = (nx - K.vx) / t, az = (nz - K.vz) / t, c = Math.cos(o.yaw), s = Math.sin(o.yaw), l = Math.hypot(ax, az), m = l > 16 ? 16 / l : 1; K.vx = nx; K.vz = nz; K.v = Math.hypot(nx, nz);
  K.af = damp(K.af, (-s * ax - c * az) * m, 9, dt); K.as = damp(K.as, (c * ax - s * az) * m, 9, dt); K.w = damp(K.w, clamp(angDiff(K.yaw, o.yaw) / t, -9, 9), 10, dt); K.yaw = o.yaw; return K;
}
const _lj = new V3(), _lp = new V3(), _lq = [0, 1, 2, 3, 4, 5].map(() => new THREE.Quaternion());
/** Ankle position for a foot that touches the ground at its ball (toe down) or heel (toe up). */
function ankle(F, h, b, k, out) { const fx = -Math.sin(F.yaw), fz = -Math.cos(F.yaw), c = Math.cos(F.pitch), s = Math.sin(F.pitch), up = F.pitch <= 0 ? h * c - b * s : h * c + k * s, fw = F.pitch <= 0 ? -b * c - h * s : k * c - h * s - b - k; return out.set(F.p.x + fx * fw, F.g + F.lift + up, F.p.z + fz * fw); }
/** Foot planting. A stance foot is pinned to the world: it lands on the heel, rolls flat, then peels off over the ball, which is
    where the late-stance reach comes from. The pelvis sinks as far as the planted legs need. A foot that still cannot reach takes
    an early step; it is never dragged. o needs pos, yaw, rig, feet, gait, K; P: { live, move, S, hy hip yaw offset, wide, g gait numbers }. */
function legs(o, dt, P) {
  const R = o.rig, D = R.D, S = P.S, G = P.g, K = o.K, fs = Math.max(1, D.g * .84) * S, h = .066 * fs, b = .095 * fs, hk = .042 * fs, len = (D.th + D.shin) * S, Q = _lq, B = [R.thL, R.shL, R.ftL, R.thR, R.shR, R.ftR];
  if (P.live !== o.legLive) { o.legLive = P.live; o.legK = o.legQ ? 0 : 1; } o.legK = Math.min(1, o.legK + dt * 7);
  if (!P.live) { o.drop = damp(o.drop || 0, 0, 12, dt); for (const f of o.feet) f.on = false; }
  else {
    const v = K.v, hy = o.yaw + P.hy, c = Math.cos(hy), s = Math.sin(hy), slow = v < .12, ux = slow ? -s : K.vx / v, uz = slow ? -c : K.vz / v, dF = slow ? 1 : -s * ux - c * uz, side = Math.sqrt(Math.max(0, 1 - dF * dF)), wd = (G.w + side * .05) * S * P.wide, T = G.duty * G.stride, low = o.pos.y < .06;
    const ground = (x, z) => { const y = Physics.support(x, z, .05, o.pos.y, .3); return y < .06 ? (low || y > o.pos.y - .3 ? groundH(x, z) * .7 : o.pos.y) : o.pos.y - y > .3 ? o.pos.y : y; };
    for (let i = 0; i < 2; i++) {
      const F = o.feet[i], E = o.feet[1 - i], sd = i ? 1 : -1, toe = hy - sd * (.13 + (i && G.drag ? G.drag * .24 : 0)), fx = -Math.sin(toe), fz = -Math.cos(toe), ph = frac(o.gait / TAU + (i ? G.off : 0)), dy = i ? G.d2 : G.duty, st = sd * -.045 * S * (P.move ? 0 : 1), hx = o.pos.x + c * sd * wd + fx * (b + st), hz = o.pos.z - s * sd * wd + fz * (b + st);
      if (!F.on) { F.on = true; F.p.set(hx, 0, hz); const w = o.fw && o.fw[i]; if (w && Math.hypot(w.x - hx, w.z - hz) < .55 * S) F.p.set(w.x + fx * b, 0, w.z + fz * b); F.a.copy(F.p); F.u = 1; F.yaw = toe; F.pitch = F.lift = F.lp = 0; F.g = ground(hx, hz); F.q = ph; F.over = false; }
      let dq = frac(ph - F.q); if (dq > .5) dq = 0; const wrap = dq > 0 && ph < F.q, q0 = F.q; F.q = ph; const off = dF > 0 ? -G.heel * dF : -.3 * dF;
      if (F.u >= 1) {
        const far = Math.hypot(F.p.x - hx, F.p.z - hz), tw = Math.abs(angDiff(F.yaw, toe)), go = P.move ? (ph >= dy && ph < .9) || (F.over && ph > .08) : E.u >= 1 && (far > .13 * S || tw > .4 || F.over) && far + tw * .3 >= Math.hypot(E.p.x - hx + 2 * c * sd * wd, E.p.z - hz - 2 * s * sd * wd) * .6;
        if (go) { F.u = 0; F.a.copy(F.p); F.ay = F.yaw; F.ap = F.pitch; F.ag = F.g; F.over = false; }
        else { const k = clamp(ph / dy), t = clamp((k - .5) / .5); F.lift = 0; F.pitch = damp(F.pitch, P.move ? F.lp * (1 - sstep(0, .22, k)) + off * t * t * (1.6 - .6 * t) : 0, 30, dt); }
      }
      if (F.u < 1) {
        if (P.move) F.u = wrap ? 1 : Math.min(.999, F.u + (1 - F.u) * dq / Math.max(.02, 1 - q0)); else F.u = Math.min(1, F.u + dt * 3.1);
        let tx = hx, tz = hz, ty = toe; if (P.move) { const rem = Math.min(.9, (wrap ? 0 : 1 - ph) * G.stride / Math.max(v, .35)), fr = G.fr * T; tx += K.vx * rem + ux * fr; tz += K.vz * rem + uz * fr; } ty += clamp(K.w * .12, -.3, .3);
        const u = F.u, r = Math.pow(u, P.move ? 1 - .24 * G.run : 1), e = r * r * (3 - 2 * r), w = Math.sin(PI * Math.pow(u, P.move ? .82 : 1)), gy = ground(tx, tz);
        const drag = i ? G.drag || 0 : 0, lat = P.move && drag > 0 ? sd * drag * .095 * S * w : 0; F.p.set(lerp(F.a.x, tx, e) + c * lat, 0, lerp(F.a.z, tz, e) - s * lat); F.yaw = F.ay + angDiff(F.ay, ty) * e - (P.move && drag > 0 ? sd * drag * .26 * w : 0); F.g = lerp(F.ag, gy, sstep(0, .7, u)); F.lp = P.move ? (dF > 0 ? G.land * dF : .3 * dF) : 0;
        F.lift = w * (P.move ? lerp(G.lift, .005, drag) : .055) * S; F.pitch = lerp(F.ap, F.lp, sstep(.2, .95, u)) - (P.move ? (G.kick * Math.max(0, dF) + drag * .62) * Math.sin(PI * clamp(u / .7)) : .22 * w);
        if (u >= 1) { F.lift = 0; F.g = gy; F.hit = 1; F.pitch = F.lp; o.dv = (o.dv || 0) - P.imp * (P.move ? Math.min(1.6, .35 + v * .3) : .35); }
      }
    }
    // pelvis: low enough for every loaded leg, taken up before a landing foot arrives
    let need = 0; for (let i = 0; i < 2; i++) { const F = o.feet[i], e = B[i * 3].matrixWorld.elements, A = ankle(F, h, b, hk, _lp), m = len * .982, dh = Math.min(m * .72, Math.hypot(A.x - e[12], A.z - e[14])), w = F.u >= 1 ? 1 : sstep(.45, .95, F.u); need = Math.max(need, (e[13] - A.y - Math.sqrt(m * m - dh * dh)) * w); }
    need = Math.min(need, .2 * S); o.drop = damp(o.drop || 0, need, need > (o.drop || 0) ? 26 : 9, dt);
  }
  if (o.drop > 1e-4) { R.hips.position.y -= o.drop / S; R.root.updateMatrixWorld(true); }
  if (P.live) for (let i = 0; i < 2; i++) {
    const F = o.feet[i], sd = i ? 1 : -1, th = B[i * 3], sh = B[i * 3 + 1], ft = B[i * 3 + 2], J = _lj.setFromMatrixPosition(th.matrixWorld), fx = -Math.sin(F.yaw), fz = -Math.cos(F.yaw), A = ankle(F, h, b, hk, _pt);
    if (F.u >= 1) { const sg = (J.x - A.x) * fx + (J.z - A.z) * fz > 0 ? -1 : 1; for (let n = 0; n < 16 && A.distanceTo(J) > len * .992 && F.pitch * sg < (sg < 0 ? 1.15 : .45); n++) { F.pitch += sg * .05; ankle(F, h, b, hk, A); } F.over = A.distanceTo(J) > len * 1.015; }
    else { const d = A.distanceTo(J), a = len * .955, m = len * .028; if (d > a) A.sub(J).multiplyScalar(lerp((a + m * (1 - Math.exp((a - d) / m))) / d, 1, sstep(.82, 1, F.u))).add(J); }   // a reaching leg eases into full stretch
    const ky = o.yaw + P.hy + angDiff(o.yaw + P.hy, F.yaw) * .6 - sd * .06; _pp.set(-Math.sin(ky), .1, -Math.cos(ky)).applyQuaternion(_q1.setFromRotationMatrix(R.hips.matrixWorld).invert());
    armIK(th, sh, D.th, D.shin, A.applyMatrix4(_pm.copy(R.hips.matrixWorld).invert()), _pp); th.updateMatrixWorld(true); _q1.setFromRotationMatrix(sh.matrixWorld); ft.quaternion.copy(_q1.invert()).multiply(_pq.setFromEuler(_pe.set(F.pitch, F.yaw, 0, 'YXZ')));
  } else for (const q of [R.ftL, R.ftR]) q.rotation.set(P.toe, 0, 0);
  if (!o.legQ) o.legQ = B.map(x => x.quaternion.clone()); else if (o.legK < 1) { const k = sstep(0, 1, o.legK); for (let i = 0; i < 6; i++) B[i].quaternion.copy(Q[i].copy(o.legQ[i]).slerp(B[i].quaternion, k)); } for (let i = 0; i < 6; i++) o.legQ[i].copy(B[i].quaternion); R.thL.updateMatrixWorld(true); R.thR.updateMatrixWorld(true); const W = o.fw || (o.fw = [new V3(), new V3()]); W[0].setFromMatrixPosition(R.ftL.matrixWorld); W[1].setFromMatrixPosition(R.ftR.matrixWorld);
}
/* ---- player gait ----
   Same clock as the zombies: phase = gait / TAU, the left foot lands on whole numbers, the right on halves. The stride grows
   with v^.43 as it does in people, the duty falls from .62 (stroll) to .51 (fastest walk) and only a real run leaves the ground.
   hc is the pelvis height at which a leg reaches both its contact and its toe-off, and rise is how far the pelvis then vaults over
   the planted leg. dF = +1 walking forward, -1 backward, 0 sideways. */
const PFOOT = { h: .0673, b: .0969, k: .0428 };
function footArm(p) { const { h, b, k } = PFOOT, c = Math.cos(p), s = Math.sin(p); return p <= 0 ? [-b * c - h * s, h * c - b * s] : [k * c - h * s - b - k, h * c + k * s]; }
function playerStride(v, cr, back) { const w = 1.28 * Math.pow(Math.max(v, .25), .43) * lerp(1, .95, cr) * lerp(1, .92, back), r = sstep(3.4, 5, v) * (1 - cr); return lerp(w, 1.05 + .465 * v, r); }
function playerGait(o, v, cr, dF, len) {
  const r = o.run = sstep(3.4, 5, v) * (1 - cr), f = clamp((v - 1.2) / 1.95), fwd = Math.max(0, dF), back = Math.max(0, -dF), m = (walk, sneak, run) => lerp(lerp(walk, sneak, cr), run, r);
  o.fast = f; o.stride = playerStride(v, cr, back); o.duty = o.d2 = m(lerp(.63, .512, f) + back * .02, .6, .26); o.off = .5; o.fr = m(lerp(.46, .455, f) + back * .06, .52, .4);
  o.heel = m(lerp(.95, 1.16, f), .5, 1.1); o.land = m(lerp(.3, .36, f), .1, .05); o.lift = m(lerp(.035, .05, f), .075, .2); o.kick = .5 * r; o.w = m(lerp(.085, .07, f), .12, .06); o.p0 = m(.04, .1, .2); o.p1 = m(.8, .85, .95);
  o.on = dF > 0 ? o.land * dF : .3 * dF; o.pe = dF > 0 ? -o.heel * dF : -.3 * dF;
  const T = o.duty * o.stride, A = footArm(o.on), B = footArm(o.pe), L = len * .985, x0 = o.fr * T + dF * (PFOOT.b + A[0]) - .012, x1 = (1 - o.fr) * T - dF * (PFOOT.b + B[0]) - .012, y = (x, u) => Math.sqrt(Math.max(.2, L * L - x * x)) + u;
  o.hc = Math.min(y(x0, A[1]), y(x1, B[1])) + .05; o.rise = Math.min(lerp(.06, .088, f), len * .985 + PFOOT.h + .05 - o.hc); return o;
}
/** Player foot planting: legs() with a heel-to-toe roll, swing targets that glide when the player changes direction, and a pelvis
    that is already where the legs need it, so the reach correction is only a safety net for kerbs, stairs and sudden stops. */
function walkLegs(o, dt, P) {
  const R = o.rig, D = R.D, G = P.g, K = o.K, { h, b, k: hk } = PFOOT, len = D.th + D.shin, Q = _lq, B = [R.thL, R.shL, R.ftL, R.thR, R.shR, R.ftR];
  if (P.live !== o.legLive) { o.legLive = P.live; o.legK = o.legQ ? 0 : 1; } o.legK = Math.min(1, o.legK + dt * 7);
  if (!P.live) { o.drop = damp(o.drop || 0, 0, 12, dt); for (const f of o.feet) f.on = false; }
  else {
    const v = K.v, hy = o.yaw + P.hy, c = Math.cos(hy), s = Math.sin(hy), slow = v < .12, ux = slow ? -s : K.vx / v, uz = slow ? -c : K.vz / v, dF = slow ? 1 : -s * ux - c * uz, side = Math.sqrt(Math.max(0, 1 - dF * dF)), wd = (P.move ? G.w : .1) + side * .05, T = G.duty * G.stride, low = o.pos.y < .06;
    const ground = (x, z) => { const y = Physics.support(x, z, .05, o.pos.y, .3); return y < .06 ? (low || y > o.pos.y - .3 ? groundH(x, z) * .7 : o.pos.y) : o.pos.y - y > .3 ? o.pos.y : y; };
    for (let i = 0; i < 2; i++) {
      const F = o.feet[i], E = o.feet[1 - i], sd = i ? 1 : -1, toe = hy - sd * (P.move ? .1 : .16), fx = -Math.sin(toe), fz = -Math.cos(toe), ph = frac(o.gait / TAU + (i ? .5 : 0)), st = P.move ? 0 : sd * -.06, hx = o.pos.x + c * sd * wd + fx * (b + st), hz = o.pos.z - s * sd * wd + fz * (b + st);
      if (!F.on) { F.on = true; F.p.set(hx, 0, hz); const w = o.fw && o.fw[i]; if (w && Math.hypot(w.x - hx, w.z - hz) < .55) F.p.set(w.x + fx * b, 0, w.z + fz * b); F.a.copy(F.p); F.u = 1; F.yaw = toe; F.pitch = F.b = F.pl = F.lift = F.lp = 0; F.g = F.gt = ground(hx, hz); F.q = ph; F.over = false; }
      let dq = frac(ph - F.q); if (dq > .2) dq = 0; const wrap = dq > 0 && ph < F.q, q0 = F.q; F.q = ph;
      if (F.u >= 1) {
        const far = Math.hypot(F.p.x - hx, F.p.z - hz), tw = Math.abs(angDiff(F.yaw, toe)), go = P.move ? (ph >= G.duty && ph < .9) || (F.over && ph > .08 && E.u >= 1) : E.u >= 1 && (far > .12 || tw > .4 || F.over) && far + tw * .3 >= Math.hypot(E.p.x - hx + 2 * c * sd * wd, E.p.z - hz - 2 * s * sd * wd) * .6;
        if (go) { F.u = 0; F.a.copy(F.p); F.ay = F.yaw; F.ap = F.pitch; F.ag = F.g; F.over = false; F.tx = F.gy = null; }
        else { const k = clamp(ph / G.duty), t = clamp((k - .46) / .54); F.lift = 0; F.g = damp(F.g, F.gt, 18, dt); F.b = damp(F.b, P.move ? F.lp * (1 - sstep(0, .2, k)) + G.pe * t * t * (1.5 - .5 * t) : 0, P.move ? 60 + 60 * G.run : 14, dt); F.pl = damp(F.pl, 0, 9, dt); F.pitch = F.b + F.pl; }
      }
      if (F.u < 1) {
        if (P.move) F.u = wrap ? 1 : Math.min(.999, F.u + (1 - F.u) * dq / Math.max(.02, 1 - q0)); else F.u = Math.min(1, F.u + dt * 2.9);
        let tx = hx, tz = hz, ty = toe; if (P.move) { const rem = Math.min(.9, (wrap ? 0 : 1 - ph) * G.stride / Math.max(v, .35)), fr = G.fr * T; tx += K.vx * rem + ux * fr; tz += K.vz * rem + uz * fr; } ty += clamp(K.w * .12, -.3, .3);
        if (F.tx === null) { F.tx = tx; F.tz = tz; F.ty = ty; F.lp = P.move ? G.on : 0; F.mv = P.move ? 1 : 0; } else { const e = 1 - Math.exp(-13 * dt); F.tx += (tx - F.tx) * e; F.tz += (tz - F.tz) * e; F.ty += angDiff(F.ty, ty) * e; F.lp += ((P.move ? G.on : 0) - F.lp) * e; F.mv += ((P.move ? 1 : 0) - F.mv) * e; }
        const u = F.u, r = Math.pow(u, 1 - .12 * G.run * F.mv), e = r * r * (3 - 2 * r) + F.mv * (.2 * r * (1 - r) * (1 - r) - lerp(.28, .4, G.run) * r * r * (1 - r)), w = Math.sin(PI * Math.pow(u, 1 - .2 * F.mv)), gt = ground(F.tx, F.tz), gy = F.gy = F.gy === null ? gt : damp(F.gy, gt, 24, dt), rise = Math.max(0, gy - F.ag); F.p.set(lerp(F.a.x, F.tx, e), 0, lerp(F.a.z, F.tz, e)); F.yaw = F.ay + angDiff(F.ay, F.ty) * e; F.g = lerp(F.ag, gy, sstep(0, rise > .05 ? .5 : .8, u));
        F.lift = w * (lerp(.045, G.lift, F.mv) + rise * .35); F.pitch = lerp(F.ap, F.lp, sstep(G.p0, G.p1, u)) - G.kick * Math.max(0, dF) * F.mv * Math.sin(PI * clamp(u / .7)) - .16 * (1 - F.mv) * w;
        if (u >= 1) { F.lift = 0; F.g = gy; F.gt = gt; F.hit = 1; F.pitch = F.b = F.lp; F.pl = 0; o.dv = (o.dv || 0) - P.imp * (P.move ? Math.min(1.6, .35 + v * .3) : .3); }
      }
    }
    let need = 0; for (let i = 0; i < 2; i++) { const F = o.feet[i], e = B[i * 3].matrixWorld.elements, A = ankle(F, h, b, hk, _lp), m = len * .986, dh = Math.min(m * .74, Math.hypot(A.x - e[12], A.z - e[14])), w = F.u >= 1 ? 1 : sstep(F.g < o.feet[1 - i].g - .06 ? .3 : .7, F.g < o.feet[1 - i].g - .06 ? .85 : 1, F.u); need = Math.max(need, (e[13] - A.y - Math.sqrt(m * m - dh * dh)) * w); }
    need = Math.min(need, .32); o.drop = damp(o.drop || 0, need, need > (o.drop || 0) ? 26 : 9, dt);
  }
  if (o.drop > 1e-4) { R.hips.position.y -= o.drop; R.root.updateMatrixWorld(true); }
  if (P.live) for (let i = 0; i < 2; i++) {
    const F = o.feet[i], sd = i ? 1 : -1, th = B[i * 3], sh = B[i * 3 + 1], ft = B[i * 3 + 2], J = _lj.setFromMatrixPosition(th.matrixWorld), fx = -Math.sin(F.yaw), fz = -Math.cos(F.yaw), A = ankle(F, h, b, hk, _pt);
    if (F.u >= 1) { const sg = (J.x - A.x) * fx + (J.z - A.z) * fz > -.2 ? -1 : 1; for (let n = 0; n < dt * 480 && A.distanceTo(J) > len * .993 && F.pitch * sg < (sg < 0 ? 1.25 : .45); n++) { F.pl += sg * .02; F.pitch += sg * .02; ankle(F, h, b, hk, A); } F.over = A.distanceTo(J) > len * 1.015; }
    else { const d = A.distanceTo(J), a = len * .965, m = len * .026; if (d < .36) { A.sub(J); A.y -= .36 - d; A.setLength(.36).add(J); } else if (d > a) A.sub(J).multiplyScalar(lerp((a + m * (1 - Math.exp((a - d) / m))) / d, Math.min(1, len * .988 / d), sstep(.8, 1, F.u))).add(J); }
    const ky = o.yaw + P.hy + angDiff(o.yaw + P.hy, F.yaw) * .6 - sd * .06; _pp.set(-Math.sin(ky), .4, -Math.cos(ky)).applyQuaternion(_q1.setFromRotationMatrix(R.hips.matrixWorld).invert());
    armIK(th, sh, D.th, D.shin, A.applyMatrix4(_pm.copy(R.hips.matrixWorld).invert()), _pp); th.updateMatrixWorld(true); _q1.setFromRotationMatrix(sh.matrixWorld); ft.quaternion.copy(_q1.invert()).multiply(_pq.setFromEuler(_pe.set(F.pitch, F.yaw, 0, 'YXZ')));
  } else for (const q of [R.ftL, R.ftR]) q.rotation.set(P.toe, 0, 0);
  if (!o.legQ) o.legQ = B.map(x => x.quaternion.clone()); else if (o.legK < 1) { const k = sstep(0, 1, o.legK); for (let i = 0; i < 6; i++) B[i].quaternion.copy(Q[i].copy(o.legQ[i]).slerp(B[i].quaternion, k)); } for (let i = 0; i < 6; i++) o.legQ[i].copy(B[i].quaternion); R.thL.updateMatrixWorld(true); R.thR.updateMatrixWorld(true); const W = o.fw || (o.fw = [new V3(), new V3()]); W[0].setFromMatrixPosition(R.ftL.matrixWorld); W[1].setFromMatrixPosition(R.ftR.matrixWorld);
}
class Zombie {
  constructor(i) { this.i = i; this.rig = new Rig('shambler'); this.pos = new V3(0, -50, 0); this.vel = new V3(); this.goal = new V3(); this.dir = new V3(); this.active = false; this.headW = new V3(); this.hipW = new V3(); this.chestW = new V3(); this.feet = [{ p: new V3(), a: new V3(), on: false, u: 0 }, { p: new V3(), a: new V3(), on: false, u: 0 }]; this.hitR = new V3(); this.hitV = new V3(); this.push = new V3(); this.from = new V3(); this.to = new V3(); this.last = new V3(); this.rg = null; }
  spawn(type, p, state = 'idle') {
    const T = this.T = ZT[type]; this.type = type; this.rig.setType(type); this.rig.rest(); this.active = true; this.dead = false; this.pos.copy(p); this.vel.set(0, 0, 0); this.push.set(0, 0, 0); this.yaw = rand(TAU); this.hp = T.hp; this.r = T.r; this.h = T.h; this.grounded = true; this.state = state; this.t = rand(3); this.think = rand(.2); this.cool = 0; this.stagger = 0; this.poise = 0; this.mem = 0; this.sees = false; this.gait = rand(TAU); this.spd = 0; this.scale = { shambler: rand(.9, 1.08), runner: rand(.9, 1.04), brute: rand(.96, 1.1), stalker: rand(.96, 1.08) }[type]; this.field = null; this.fid = 0; this.voiceT = rand(1, 8); this.headless = false; this.stuck = 0; this.last.copy(p); this.side = rand() < .5 ? 1 : -1; this.limp = rand(.3, 1); this.lean = rand(-.15, .15); this.wob = rand(TAU); this.chargeT = rand(3, 6); this.stalk = type === 'stalker' ? rand(2, 5) : 0; this.stun = 0; this.sink = 0; this.arm = rand(.2, 1.1); this.arm2 = rand(.2, 1.1); this.flinch = 0; this.burn = 0; this.climbT = 0; this.jawA = 0; this.nofield = 0; this.wake = state === 'idle' ? 1 : 0;
    this.look = { skin: pick(SKINS[type]), t1: pick(RAGS), t2: pick(PANTS), k: rand(.75, 1.15), seed: rand(40), blood: type === 'stalker' ? rand(.12, .3) : rand(.16, .5), tear: { shambler: rand(.12, .3), runner: rand(.2, .36), brute: rand(.18, .3), stalker: .3 }[type], hair: pick([0x0c0a08, 0x1c130c, 0x2c2a28, 0x4a4640]), v: Math.floor(rand(VARIANTS[type])) }; this.dirty = true; this.hitR.set(0, 0, 0); this.hitV.set(0, 0, 0); for (const f of this.feet) f.on = false; this.fallMode = 0; this.hunch = rand(-.12, .16); this.neck = rand(-.22, .22); this.wide = rand(.9, 1.14); if (this.rg) { this.rg.on = false; this.rg.frozen = false; } this.legLive = false; this.legQ = null; this.drop = 0; this.dp = 0; this.dv = 0; this.hx0 = 0; this.pooled = false; this._pdt = 0; this._posed = false;
  }
  get alive() { return this.active && !this.dead; }
  /** Hear a noise at p; strength 0..1. */
  hear(p, H, strong) { if (this.dead || this.stun > 0 || !(this.state === 'idle' || this.state === 'wander' || this.state === 'seek')) return; const f = H.fieldFor(p); if (!f) return; this.field = f; this.fid = f.id; this.goal.copy(p); this.state = 'seek'; this.t = rand(10, 16); this.wake = 0; if (strong && rand() < .35) H.G.audio.zombie(this.type, 'alert', this.pos); }
  alert(H) { if (this.state === 'idle' || this.state === 'wander' || this.state === 'seek') { this.state = 'chase'; this.wake = 0; if (H.alertCd <= 0) { H.G.audio.zombie(this.type, 'alert', this.pos); H.alertCd = .5; } if (this.type === 'runner') H.G.noise(this.pos, 14, 'scream'); } this.mem = H.G.atmo.night > .5 ? 11 : 6.5; }
  perceive(H) {
    const G = H.G, P = G.player; this.sees = false; if (!P.alive || G.state !== 'PLAYING') return; const dx = P.pos.x - this.pos.x, dz = P.pos.z - this.pos.z, d = Math.hypot(dx, dz), dark = G.atmo.dark; let R = this.T.see * (this.type === 'stalker' ? 1 : lerp(1, .72, dark)) * (P.crouch ? .5 : 1) * (P.speed > 4 ? 1.2 : 1); if (P.lightOn && dark > .4) R *= 1.35; if (this.state === 'chase') R *= 1.5; if (this.wake) R *= .55;
    if (d > R) return; const face = Math.cos(angDiff(this.yaw, Math.atan2(-dx, -dz))); if (this.state !== 'chase' && d > 3 && face < (this.wake ? .5 : -.05)) return;
    _v1.set(this.pos.x, this.pos.y + this.h * .88, this.pos.z); _v2.set(P.pos.x, P.pos.y + P.h * .85, P.pos.z); if (!Physics.los(_v1, _v2)) return; this.sees = true; H.lastKnown.copy(P.pos);
  }
  update(dt, H) {
    const G = H.G, P = G.player, T = this.T; if (this.dead) { ragUpdate(this, dt, H); return; }
    this.cool -= dt; this.flinch = Math.max(0, this.flinch - dt * 4); this.poise = Math.max(0, this.poise - dt * 12); this.nofield -= dt;
    if ((this.think -= dt) <= 0) { this.think = .16 + rand(.1); this.perceive(H); if (this.sees) this.alert(H); }
    if (this.state === 'climb') { this.climbT += dt / this.climbD; const k = clamp(this.climbT), a = sstep(0, .65, k), b = sstep(.35, 1, k); this.pos.set(lerp(this.from.x, this.to.x, b), lerp(this.from.y, this.to.y, a) + (this.arc || 0) * Math.sin(k * PI), lerp(this.from.z, this.to.z, b)); if (k >= 1) { this.state = this.after; this.vel.set(0, 0, 0); this.grounded = false; this.arc = 0; } this.pose(dt, H); return; }
    const dx = P.pos.x - this.pos.x, dz = P.pos.z - this.pos.z, dist = Math.hypot(dx, dz) || .001, dy = P.pos.y - this.pos.y, night = G.atmo.night, uvOn = G.power > 0 && G.state === 'PLAYING', inUV = uvOn && inSafe(this.pos, 1.5); let want = 0, wx = 0, wz = 0, face = null;
    // ultraviolet: agony for stalkers, a slow burn for everything else
    if (inUV) { if (this.type === 'stalker') { if (this.state !== 'flee') { this.flee(H, SAFE.x, SAFE.z, 3); this.hurt(H, 12, { burn: 1 }); } } else { this.burn += dt; if (this.burn > .5) { this.burn = 0; this.hurt(H, (5 + night * 2) * (G.story.final ? .5 : 1), { burn: 1 }); if (this.dead) return; } } }
    if (this.stun > 0) { this.stun -= dt; this.vel.x = damp(this.vel.x, 0, 5, dt); this.vel.z = damp(this.vel.z, 0, 5, dt); this.finish(dt, H, 0, 0, 0, null); return; }
    if (this.stagger > 0) { this.stagger -= dt; this.vel.x = damp(this.vel.x, 0, 4, dt); this.vel.z = damp(this.vel.z, 0, 4, dt); this.finish(dt, H, 0, 0, 0, null); return; }
    const sp = T.run * lerp(1, T.night, night) * this.scale * (inUV ? .55 : 1);
    switch (this.state) {
      case 'idle': this.t -= dt; if (this.t <= 0) { this.state = 'wander'; this.t = rand(3, 8); this.goalYaw = rand(TAU); this.wake = 0; } break;
      case 'wander': { this.t -= dt; if (this.t <= 0) { this.t = rand(3, 9); if (rand() < .35) { this.state = 'idle'; this.wake = 0; } this.goalYaw = this.yaw + rand(-1.6, 1.6); } wx = -Math.sin(this.goalYaw ?? this.yaw); wz = -Math.cos(this.goalYaw ?? this.yaw); want = T.walk * (this.type === 'runner' ? .7 : 1); break; }
      case 'seek': { this.t -= dt; const gd = Math.hypot(this.goal.x - this.pos.x, this.goal.z - this.pos.z); if (this.t <= 0 || gd < 2.2 || !this.field || this.field.id !== this.fid) { this.state = 'wander'; this.t = rand(2, 5); this.field = null; break; } if (this.field.dir(this.pos.x, this.pos.z, this.dir)) { wx = this.dir.x; wz = this.dir.z; } else { wx = (this.goal.x - this.pos.x) / gd; wz = (this.goal.z - this.pos.z) / gd; } want = this.type === 'runner' ? sp * .85 : sp * .8; break; }
      case 'flee': { this.t -= dt; const ax = this.pos.x - this.goal.x, az = this.pos.z - this.goal.z, l = Math.hypot(ax, az) || 1; wx = ax / l; wz = az / l; want = T.run; if (this.t <= 0 && !inUV) { this.state = 'wander'; this.stalk = rand(2, 4); this.t = .5; } break; }
      case 'attack': { this.t += dt; face = Math.atan2(-dx, -dz); if (!this.hitDone && this.t >= T.wind) { this.hitDone = true; if (dist < T.reach + P.r + .35 && Math.abs(dy) < 1.9 && Math.cos(angDiff(this.yaw, face)) > .35 && G.state === 'PLAYING') { P.damage(T.dmg * rand(.85, 1.15) * (1 + night * .15), this.pos, this.type === 'brute' ? 9 : this.type === 'stalker' ? 4 : 1.5); G.audio.flesh(P.pos); } } if (this.t < T.wind) { want = sp * .35; wx = dx / dist; wz = dz / dist; } if (this.t >= T.wind + .4) { this.state = 'chase'; this.cool = T.cool * rand(.8, 1.3); if (this.type === 'stalker' && rand() < .5) this.stalk = rand(1, 2.4); } break; }
      case 'charge': {  // brute lunge: committed, straight line, smashes doors, slams on contact
        this.t += dt; if (this.t < .7) { face = Math.atan2(-dx, -dz); this.dir.set(dx / dist, 0, dz / dist); } else { wx = this.dir.x; wz = this.dir.z; want = 8.4; face = Math.atan2(-wx, -wz); if (!this.hitDone && dist < this.r + P.r + .75 && Math.abs(dy) < 1.9) { this.hitDone = true; P.damage(36, this.pos, 12); G.shake(.8); G.audio.thud(P.pos); } } if (this.t > 1.75 || (this.t > .8 && this.blocked)) { if (this.blocked) { G.shake(.35 * clamp(1 - dist / 14)); G.audio.brute(this.pos); this.stagger = 1; } this.state = 'chase'; this.cool = .8; this.chargeT = rand(5, 9); } break; }
      case 'chase': {
        if (!P.alive || G.state !== 'PLAYING') { this.state = 'wander'; this.t = 2; break; } this.mem -= this.sees ? 0 : dt; if (this.mem <= 0) { const f = H.fieldFor(H.lastKnown); this.state = 'seek'; this.field = f; this.fid = f ? f.id : 0; this.goal.copy(H.lastKnown); this.t = 9; break; }
        if (dist < T.reach + P.r && Math.abs(dy) < 1.75) { face = Math.atan2(-dx, -dz); if (this.cool <= 0) { this.state = 'attack'; this.t = 0; this.hitDone = false; if (rand() < .6) G.audio.zombie(this.type, 'attack', this.pos); } break; }
        if (this.type === 'brute' && this.sees && dist > 3.5 && dist < 10 && Math.abs(dy) < .8) { this.chargeT -= dt; if (this.chargeT <= 0) { this.state = 'charge'; this.t = 0; this.hitDone = false; this.blocked = false; G.audio.zombie('brute', 'attack', this.pos); break; } }
        // roof campers: stalkers & runners climb walls up to rooftops and leap across gaps
        if (dy > 1.0 && dist < 11.5 && (this.type === 'runner' || this.type === 'stalker') && this.cool <= 0) { const tx = P.pos.x - dx / dist * .95, tz = P.pos.z - dz / dist * .95, ty = Physics.support(tx, tz, .2, P.pos.y, .5); if (ty > P.pos.y - .8 && H.climbN < 4) { const dur = clamp((dy + dist * .35) * (this.type === 'stalker' ? .14 : .20), .45, 1.35); this.jump(tx, ty, tz, this.type === 'stalker' ? .8 : 1.15, dur, 'chase'); H.climbN++; this.cool = 1.1; G.audio.zombie(this.type, 'attack', this.pos); break; } }
        if (this.pos.y > 2.2 && dist > 3 && dist < 9.5 && dy > -2.5 && (this.type === 'runner' || this.type === 'stalker') && this.cool <= 0) { const tx = P.pos.x - dx / dist * 1.1, tz = P.pos.z - dz / dist * 1.1, ty = Physics.support(tx, tz, .2, P.pos.y, .5); if (ty > 1.8 && H.climbN < 4) { this.jump(tx, ty, tz, 1.45, .68, 'chase'); H.climbN++; this.cool = 1.4; G.audio.zombie(this.type, 'attack', this.pos); break; } }
        if (this.type === 'stalker') { // circles outside the beam, then commits and pounces
          if (this.stalk > 0 && dist < 17) { this.stalk -= dt * (this.sees ? 1 : .4); const tx = -dz / dist * this.side, tz = dx / dist * this.side, out = dist < 11 ? -.7 : .35; wx = tx + dx / dist * out; wz = tz + dz / dist * out; const l = Math.hypot(wx, wz); wx /= l; wz /= l; want = 3.4; face = Math.atan2(-dx, -dz); if (this.blocked) this.side *= -1; break; }
          if (this.sees && dist > 3 && dist < 6.5 && this.cool <= 0 && Math.abs(dy) < 1) { const q = clamp((dist - 1.1) / dist); if (Physics.free(this.pos.x + dx * q, this.pos.z + dz * q, .3, P.pos.y + .3, P.pos.y + 1.7)) { this.jump(this.pos.x + dx * q, P.pos.y, this.pos.z + dz * q, .42, .85, 'chase'); this.cool = .05; G.audio.zombie('stalker', 'attack', this.pos); break; } } }
        want = sp; const direct = this.sees && dist < 16 && Math.abs(dy) < 1.2 && this.nofield <= 0;
        if (direct) { let tx = dx, tz = dz; if (dist > 2.6 && dist < 11) { const a = this.i * 2.399, s = Math.min(1.9, dist * .3); tx += Math.cos(a) * s; tz += Math.sin(a) * s; } const l = Math.hypot(tx, tz) || 1; wx = tx / l; wz = tz / l; }  // golden-angle offsets make packs fan out and surround
        else if (H.pf.dir(this.pos.x, this.pos.z, this.dir)) { wx = this.dir.x; wz = this.dir.z; } else { wx = dx / dist; wz = dz / dist; if (dist < 2.5) want *= .4; } break; }
    }
    // stalkers will not step into the UV perimeter
    if (this.type === 'stalker' && uvOn && want > 0 && this.state !== 'flee') { _v1.set(this.pos.x + wx * 1.6, 0, this.pos.z + wz * 1.6); if (inSafe(_v1, 1.8)) { want = 0; face = Math.atan2(-dx, -dz); if (rand() < dt * .4) G.audio.zombie('stalker', 'hurt', this.pos); } }
    this.finish(dt, H, wx, wz, want, face);
  }
  jump(x, y, z, d, arc, after) { this.from.copy(this.pos); this.to.set(x, y, z); this.state = 'climb'; this.climbT = 0; this.climbD = d; this.arc = arc; this.after = after; this.yaw = Math.atan2(this.from.x - x, this.from.z - z); }
  /** Thin obstacle (fence, sandbags): hop to the far side. Deep one (car, crate): climb on top. */
  climbOver(wx, wz, up, T) {
    const P = this.pos, L = Math.hypot(wx, wz) || 1; wx /= L; wz /= L; this.stuck = 0;
    for (let k = this.r + .55; k < this.r + 1.6; k += .25) { const x = P.x + wx * k, z = P.z + wz * k, y = Physics.support(x, z, .2, P.y + up - .3, 0); if (Physics.free(x, z, this.r * .8, y + .45, y + 1.5)) { this.jump(x, y, z, T.climb, up + .15, this.state); return; } }
    for (let k = this.r + .2; k < this.r + .9; k += .2) { const x = P.x + wx * k, z = P.z + wz * k, y = Physics.support(x, z, .12, P.y + 1.66, 0); if (y > P.y + .3 && Physics.free(x, z, .12, y + .05, y + 1.2)) { this.jump(x, y, z, T.climb, .08, this.state); return; } }
  }
  /** Last resort for a sealed pocket: scramble over whatever encloses it to the nearest cell the field reaches. */
  escape(H) {
    let b = null, bd = 1e9; for (let j = -5; j <= 5; j++) for (let i = -5; i <= 5; i++) { const x = this.pos.x + i * .75, z = this.pos.z + j * .75, d = i * i + j * j; if (d < bd && H.pf.at(x, z) < 65535 && Physics.free(x, z, .3, this.pos.y + .5, this.pos.y + 1.6)) { bd = d; b = [x, z]; } }
    if (b) { this.jump(b[0], Physics.support(b[0], b[1], .2, this.pos.y, .3), b[1], Math.max(.8, this.T.climb), 1.5, 'chase'); this.jam = 0; }
  }
  flee(H, x, z, t) { this.state = 'flee'; this.goal.set(x, 0, z); this.t = t; H.G.audio.zombie(this.type, 'hurt', this.pos); }
  /** Obstacle avoidance + separation + integration, shared by every state. */
  finish(dt, H, wx, wz, want, face) {
    const T = this.T;
    if (want > 0 && (this.state === 'wander' || this.state === 'flee' || this.state === 'chase')) {   // whisker ray, deflect along the surface
      const h = Physics.ray(this.pos.x, this.pos.y + .65, this.pos.z, wx, 0, wz, this.r + 1.1); if (h && h.c && !(h.c.y1 - this.pos.y < 1.65 && !h.c.novault && this.state === 'chase')) { const s = (wx * -h.nz + wz * h.nx) >= 0 ? 1 : -1, k = 1 - h.t / (this.r + 1.1), tx = -h.nz * s, tz = h.nx * s; wx = lerp(wx, tx, k * .9) + h.nx * k * .25; wz = lerp(wz, tz, k * .9) + h.nz * k * .25; const l = Math.hypot(wx, wz) || 1; wx /= l; wz /= l; if (this.state === 'wander') this.goalYaw = Math.atan2(-wx, -wz); }
    }
    const limp = this.type === 'shambler' && want > 0 ? .55 + .6 * Math.max(0, Math.sin(this.gait)) * this.limp + .2 : 1; const acc = this.state === 'charge' ? 14 : this.type === 'runner' || this.type === 'stalker' ? 8 : 5;
    this.vel.x = damp(this.vel.x, wx * want * limp, acc, dt); this.vel.z = damp(this.vel.z, wz * want * limp, acc, dt);
    // soft separation (velocity) and hard de-overlap (position), weighted by mass
    for (const o of H.pool) { if (o === this || !o.alive || Math.abs(o.pos.y - this.pos.y) > 1.6) continue; const ox = this.pos.x - o.pos.x, oz = this.pos.z - o.pos.z, R = (this.r + o.r) * 1.6, d2 = ox * ox + oz * oz; if (d2 > R * R) continue; const d = Math.sqrt(d2) || .01, m = o.T.mass / (o.T.mass + T.mass), f = (1 - d / R) * 5.5 * m; this.vel.x += (d2 < 1e-4 ? this.side : ox / d) * f * dt * 6; this.vel.z += (oz / d) * f * dt * 6; const ov = this.r + o.r - d; if (ov > 0) { this.pos.x += ox / d * ov * m * .5; this.pos.z += oz / d * ov * m * .5; } }
    const P = H.G.player; if (P.alive && Math.abs(P.pos.y - this.pos.y) < 1.5) { const ox = this.pos.x - P.pos.x, oz = this.pos.z - P.pos.z, d = Math.hypot(ox, oz) || .01, ov = this.r + P.r - d; if (ov > 0) { this.pos.x += ox / d * ov * .7; this.pos.z += oz / d * ov * .7; } }
    this.vel.x += this.push.x; this.vel.z += this.push.z; this.push.set(0, 0, 0);
    const px = this.pos.x, pz = this.pos.z, hit = Physics.move(this, dt); this.blocked = !!hit && hit.y1 - this.pos.y > .5;
    if (hit && want > 0 && this.stagger <= 0) {
      let dr = hit.door; if (!dr && this.jam > 0) for (const c of Physics.query(this.pos.x, this.pos.z, this.r + .45)) if (c.door && !c.door.broken) { dr = c.door; const ex = c.x - this.pos.x, ez = c.z - this.pos.z, el = Math.hypot(ex, ez) || 1; this.push.x += ex / el * dt * 9; this.push.z += ez / el * dt * 9; break; }   // caught on the frame: slide onto the door and bash that
      if (dr && !dr.broken && !dr.open) { this.doorT = (this.doorT || 0) + dt; if (this.type === 'brute' && this.state === 'charge') H.G.bashDoor(dr, 999, this.pos); else if (this.doorT > .9) { this.doorT = 0; if (this.state === 'chase' || this.state === 'seek') { H.G.bashDoor(dr, this.type === 'brute' ? 60 : 14, this.pos); this.flinch = .7; } } }
      else { const up = hit.y1 - this.pos.y; if (up > .42 && up < 1.65 && !hit.novault && (this.state === 'chase' || this.state === 'seek' || this.state === 'flee')) { this.stuck += dt; if (this.stuck > .22) { this.climbOver(wx, wz, up, T) } } }
    }
    // watchdog: barely moving while trying to → trust the flow field / pick a new heading
    this.wd = (this.wd || 0) + dt; if (this.wd > .8) { const m = Math.hypot(this.pos.x - this.last.x, this.pos.z - this.last.z); if (m > .4) { this.jam = 0; this.r = T.r; } if (want > .5 && m < .18) { this.jam = (this.jam || 0) + 1; if (this.jam > 2) this.r = Math.min(T.r, .3); /* wedged in a gap the nav grid thought passable: squeeze */ if (this.jam > 4 && this.state === 'chase' && H.pf.at(this.pos.x, this.pos.z) === 65535) this.escape(H); this.nofield = 1.5; if (this.state === 'wander') this.goalYaw = this.yaw + PI * rand(.6, 1.4); this.push.set(-wz * this.side * 1.6, 0, wx * this.side * 1.6); this.side *= -1; } this.wd = 0; this.last.copy(this.pos); this.stuck = 0; }
    const v = Math.hypot(this.pos.x - px, this.pos.z - pz) / Math.max(dt, 1e-4); this.spd = damp(this.spd, Math.min(v, 9), 10, dt); if (face === null && want > .1) face = Math.atan2(-this.vel.x, -this.vel.z); if (face !== null) { const d = angDiff(this.yaw, face); this.yaw += clamp(d, -T.turn * dt, T.turn * dt); }
    if ((this.voiceT -= dt) <= 0) { const c = this.state === 'chase'; this.voiceT = c ? rand(2, 5) : rand(5, 14); if (Math.hypot(this.pos.x - P.pos.x, this.pos.z - P.pos.z) < 45) H.G.audio.zombie(this.type, c && rand() < .5 ? 'alert' : 'idle', this.pos); this.jawA = 1; }
    this.pose(dt, H);
  }
  hurt(H, dmg, o = {}) {
    if (this.dead) return false; const G = H.G; this.hp -= dmg; this.flinch = 1; if (o.dir) { const k = (o.knock || 0) / Math.max(1, this.T.mass * .7); this.push.x += o.dir.x * k; this.push.z += o.dir.z * k; const c = Math.cos(this.yaw), sn = Math.sin(this.yaw), lx = c * o.dir.x - sn * o.dir.z, lz = sn * o.dir.x + c * o.dir.z, f = clamp(dmg / 40, .25, 1.4) * (o.knock > 3 ? 1.5 : 1) / Math.sqrt(this.T.mass); this.hitV.x += lz * 9 * f; this.hitV.z -= lx * 9 * f; this.hitV.y += (o.head ? rand(-6, 6) : lx * 5) * f; }
    if (o.burn) { for (let i = 0; i < 3; i++) G.smoke.emit(this.pos.x + rand(-.2, .2), this.pos.y + rand(.8, 1.6), this.pos.z + rand(-.2, .2), rand(-.2, .2), rand(.5, 1), rand(-.2, .2), .5, .5, .55, .3, rand(.7, 1.2), .15, .7); } else { this.poise += dmg; if (this.poise > this.T.poise && this.state !== 'climb') { this.stagger = this.type === 'brute' ? .7 : .5; this.poise = 0; if (this.state === 'attack' || this.state === 'charge') this.state = 'chase'; } this.alert(H); }
    if (this.hp <= 0) { this.die(H, o); return true; } if (!o.burn && rand() < .5) G.audio.zombie(this.type, 'hurt', this.pos); return false;
  }
  die(H, o) {
    const G = H.G; this.dead = true; this.state = 'dead'; this.t = 0; this.stun = this.stagger = 0;
    if (o.head && (o.pop || rand() < .4)) { this.headless = true; G.audio.gore(this.headW); G.gore(this.headW, o.dir, 34, 1.4); } else if (!o.burn) G.audio.zombie(this.type, 'die', this.pos);
    ragStart(this, H, o); G.onKill(this, o);
  }
  pose(dt, H) {
    if (this.dead) { ragPose(this, dt, H); return; }
    const C = H.G.cam.position, _dx = this.pos.x - C.x, _dz = this.pos.z - C.z, _d2 = _dx * _dx + _dz * _dz;
    const hot = this.state === 'attack' || this.state === 'charge' || this.state === 'climb' || this.flinch > 0 || this.stagger > 0;
    if (this._posed && !hot && _d2 > 484) {
      this._pdt = (this._pdt || 0) + dt;
      if (((this.i + (H.fr | 0)) % 3) !== 0) { this.rig.root.position.set(this.pos.x, this.pos.y - this.sink, this.pos.z); this.rig.root.rotation.y = this.yaw; this.rig.root.updateMatrixWorld(); return; }
      dt = this._pdt; this._pdt = 0;
    } else { this._pdt = 0; }
    this._posed = true; this._skipIK = !hot && _d2 > 100;
    const R = this.rig, T = this.T, D = R.D, tm = this.clock(dt, H), ty = this.type, S = this.scale; R.root.position.set(this.pos.x, this.pos.y - this.sink, this.pos.z); R.root.scale.setScalar(S); R.root.rotation.set(0, this.yaw, 0); R.hips.position.y = D.hip; this.jawA = Math.max(0, this.jawA - dt * .8);
    const chase = this.state === 'chase' || this.state === 'attack' || this.state === 'charge', K = kin(this, dt); if (this.spId !== this.wob) { this.spId = this.wob; this.sp = {}; this.dv = this.dp = this.drop = 0; this.legQ = null; }
    const G = gaitAt(ty, this.spd, S, this.G || (this.G = {})), bad = ty === 'shambler' ? this.limp : 0; if (bad) { G.off = .5 - .07 * bad; G.d2 = lerp(G.duty, .47, bad * .7); G.drag = bad; } else G.drag = 0;
    const mv = clamp(this.spd / .5); this.gait += dt * this.spd * TAU / G.stride; const run = G.run, q = (this.gait / TAU - G.duty / 2) * TAU, st = Math.cos(q) * mv, fw = -Math.sin(q) * mv, up = Math.cos(q * 2) * mv, sr = (k, to, f, z) => spr(this, k, to, f, z, dt); this.ag = damp(this.ag || 0, chase ? 1 : 0, 5, dt); const ag = this.ag; let jaw = .12 + this.jawA * .5 + ag * .22 + Math.sin(tm * 5) * .05 * ag;
    // st: +1 over the left foot, -1 over the right; fw: +1 left leg forward. dp is the sprung sink after each footfall
    this.dv = ((this.dv || 0) - dt * 210 * (this.dp || 0)) / (1 + 17 * dt + 210 * dt * dt); this.dp = clamp((this.dp || 0) + this.dv * dt, -.1, .04); const hp = R.hips.position, leg = () => { for (const [t, h, a] of [[R.thL, R.shL, .12], [R.thR, R.shR, .3]]) { t.rotation.set(a, 0, 0); h.rotation.set(-a * 1.8, 0, 0); } }; leg();
    const lean = this.dead ? 0 : sr('lean', clamp(K.af * .022, -.14, .16), 1.6, .55), bank = sr('bank', clamp(K.w * Math.min(K.v, 5) * .022 - K.as * .01, -.16, .16), 1.5, .6);
    let cuL = .35 + .22 * Math.sin(tm * 1.9), cuR = .35 + .22 * Math.sin(tm * 1.9 + 1.1), hxL = .12 + ag * .35, hzL = .12, hxR = .12 + ag * .35, hzR = -.12;
    if (ty === 'shambler') {
      // broken gait: drags right leg with heavy hitch onto left, lurching hip/shoulder sway, lolling head, uneven dead/reaching arms
      const L = this.limp, hitch = Math.max(0, -st) * L, sgn = this.side >= 0 ? 1 : -1;
      hp.set(-st * (.062 + .030 * L), D.hip - .015 + up * .014 + this.dp * 1.2 - hitch * .036, 0);
      R.hips.rotation.set(-hitch * .05, -fw * .18 - hitch * .1, -st * .07 - hitch * .095);
      const cy = sr('cy', fw * .3 + hitch * .14, 1.25, .4), cz = sr('cz', st * (.14 + .065 * L) + hitch * .14, 1.12, .42), cx = sr('cx', -hitch * .12, 1.35, .36);
      R.torso.rotation.set(-.22 - ag * .12 + Math.sin(tm * 1.05) * .04 - lean + cx, cy, this.lean * 1.25 + Math.sin(tm * .75) * .065 + cz + bank);
      // heavy lolling head lagging behind the lurching shoulders
      const hY = sr('hly', -cy * .85 + Math.sin(tm * .55) * .32 + clamp(K.w * .07, -.28, .28), .95, .26);
      const hZ = sr('hlz', -cz * 1.12 + Math.sin(tm * 1.1) * .16, .9, .24);
      const hX = sr('hlx', .14 + ag * .08 + hitch * .12 + Math.sin(tm * 1.55) * .09 + lean * .65, 1.05, .3);
      R.head.rotation.set(hX, hY, this.lean * 2.1 + hZ);
      const r = ag * 1.22, reachL = sgn > 0 ? 1 : .42, reachR = sgn > 0 ? .38 : 1;
      const swayL = sr('aL', -fw * .28 - this.dp * 2.1 - hitch * .18, .92, .24), swayR = sr('aR', fw * .22 - this.dp * 1.9 + hitch * .14, 1.08, .22);
      R.uaL.rotation.set(.18 + r * this.arm * reachL + (sgn < 0 ? .02 : .26) + swayL + Math.sin(tm * 2.1) * .07, 0, -.12 - r * (sgn > 0 ? .12 : .03) + sr('zL', -Math.max(0, -cz) * .95, 1.05, .26));
      R.faL.rotation.set(clamp((sgn > 0 ? .48 : .32) + r * (sgn > 0 ? .42 : .28) + sr('fL', Math.max(0, -fw) * .32 + hitch * .2, .9, .26), .16, 1.7), 0, 0);
      R.uaR.rotation.set(.14 + r * this.arm2 * reachR + (sgn > 0 ? .02 : .28) + swayR + Math.sin(tm * 1.8 + 2.2) * .07, 0, .12 + r * (sgn < 0 ? .12 : .03) + sr('zR', Math.max(0, cz) * .95, .98, .24));
      R.faR.rotation.set(clamp((sgn < 0 ? .46 : .3) + r * (sgn < 0 ? .42 : .26) + sr('fR', Math.max(0, fw) * .3 + hitch * .18, .95, .25), .16, 1.7), 0, 0);
      hxL = sgn > 0 ? .38 : -.3; hzL = sgn > 0 ? .14 : .26; hxR = sgn < 0 ? .38 : -.32; hzR = sgn < 0 ? -.14 : -.26;
      cuL = sgn > 0 ? .24 : .52; cuR = sgn < 0 ? .24 : .52;
    } else if (ty === 'runner') {
      // hunched feral sprinter: head thrust forward, aggressive torso drive, wide pumping/flailing arms
      const flail = Math.sin(tm * 9.5) * .12 * run + Math.sin(tm * 13.7 + 1.3) * .07 * ag;
      hp.set(-st * lerp(.034, .022, run), D.hip - .042 + run * .028 + up * lerp(.014, -.042, run) + this.dp * 1.25, 0);
      R.hips.rotation.set(-.15 * run, -fw * lerp(.12, .26, run), -st * .065);
      const cy = sr('cy', fw * lerp(.24, .54, run), 3.8, .44), cz = sr('cz', st * .085, 3.2, .46), tw = Math.sin(tm * 14) * Math.max(0, Math.sin(tm * 1.9)) * .08, sw = lerp(.36, 1.38, run);
      R.torso.rotation.set(-.48 - run * .42 - Math.abs(fw) * .06 * run - lean, cy + tw, Math.sin(tm * 2.4) * .075 + tw + cz + bank);
      R.head.rotation.set(.5 + run * .36 + tw * 1.2 + lean * .7, Math.sin(tm * 3.8) * .2 + tw * 3.2 - cy * .58 + clamp(K.w * .06, -.32, .32), Math.sin(tm * 2.7) * .18 + tw * 2.2 - cz * .55 - bank * .5);
      const a = sr('aL', -fw * sw + flail, 3.5, .36), b = sr('aR', fw * sw * .94 - flail * 1.2, 3.2, .34);
      R.uaL.rotation.set(a + .42 + ag * .38, 0, -.24 - run * .18 - Math.abs(a) * .08);
      R.faL.rotation.set(clamp(1.22 + sr('fL', -a * .48 + Math.max(0, a) * .2, 2.9, .34), .35, 2.0), 0, 0);
      R.uaR.rotation.set(b + .42 + ag * .38, 0, .24 + run * .18 + Math.abs(b) * .08);
      R.faR.rotation.set(clamp(1.2 + sr('fR', -b * .46 + Math.max(0, b) * .2, 2.7, .33), .35, 2.0), 0, 0);
      hxL = .22; hxR = .22; hzL = .22; hzR = -.22; cuL = .12; cuR = .14;
    } else if (ty === 'brute') {
      // massive hulking juggernaut: deep weight shift, heavy impact sink, broad rolling shoulders, wide swinging fists
      hp.set(-st * lerp(.115, .055, run), D.hip - .058 + up * lerp(.018, -.036, run) + this.dp * 1.75, 0);
      R.hips.rotation.set(-.03, -fw * .18, -st * .1);
      const cy = sr('cy', fw * .34, 1.05, .42), cz = sr('cz', st * .18, 1.0, .44);
      R.torso.rotation.set(-.27 + Math.sin(tm * 1.35) * .03 - lean + sr('cx', this.dp * 1.5 + Math.abs(st) * .035, 1.3, .3), cy, cz + bank);
      R.head.rotation.set(.34 + lean * .65, Math.sin(tm * .65) * .16 - cy * .68 + clamp(K.w * .08, -.22, .22), -cz * .74);
      const a = sr('aL', -fw * .54 - this.dp * 1.15, .98, .28), b = sr('aR', fw * .54 - this.dp * 1.15, .92, .26);
      R.uaL.rotation.set(.2 + a + ag * .18, 0, -.38 - Math.max(0, -st) * .1 + sr('zL', -Math.max(0, st) * .12, 1.0, .28));
      R.faL.rotation.set(clamp(.62 + sr('fL', a * .38 + Math.abs(this.dp) * 2.2, .9, .28), .2, 1.6), 0, .14);
      R.uaR.rotation.set(.2 + b + ag * .18, 0, .38 + Math.max(0, st) * .1 + sr('zR', Math.max(0, -st) * .12, .95, .26));
      R.faR.rotation.set(clamp(.62 + sr('fR', b * .38 + Math.abs(this.dp) * 2.2, .85, .28), .2, 1.6), 0, -.14);
      hxL = .08; hxR = .08; hzL = -.16; hzR = .16; cuL = .74; cuR = .74;
      if ((this.feet[0].hit || this.feet[1].hit) && this.spd > .4) { const d = this.pos.distanceTo(H.G.cam.position); if (d < 34) { H.G.audio.brute(this.pos); H.G.shake(.13 * clamp(1 - d / 13)); } }
    } else {
      // low crouched mantis predator: sinuous low prowl, cocked claws, crisp micro-twitch bursts
      const twGate = Math.sin(tm * 1.35 + this.wob * 3) > .78 ? 1 : 0, tw = Math.sin(tm * 29) * twGate * .24, twA = Math.sin(tm * 37 + 1.2) * twGate * .16;
      hp.set(-st * lerp(.052, .022, run), D.hip - lerp(.252, .248, run) + up * lerp(.012, -.032, run) + this.dp, 0);
      R.hips.rotation.set(-.15, -fw * lerp(.12, .22, run), -st * .07);
      const cy = sr('cy', fw * lerp(.22, .34, run), 2.5, .48), cz = sr('cz', st * .085, 2.3, .48);
      R.torso.rotation.set(-.6 - run * .32 - lean, cy + tw * .25, Math.sin(tm * 1.05) * .055 + cz + bank);
      R.head.rotation.set(.58 + run * .28 + lean * .7, Math.sin(tm * .8) * .12 + tw - cy * .72 + clamp(K.w * .05, -.3, .3), tw * 1.8 + Math.sin(tm * .65) * .12 - cz * .65 - bank * .5);
      const a = sr('aL', -fw * .76, 2.1, .34), b = sr('aR', fw * .76, 1.95, .32);
      R.uaL.rotation.set(.68 + a + twA * .4, 0, -.46 - Math.abs(twA) * .3);
      R.faL.rotation.set(clamp(1.18 + Math.sin(tm * 2.4) * .12 + twA + sr('fL', -a * .34, 1.8, .32), .3, 2.1), 0, .24);
      R.uaR.rotation.set(.68 + b - twA * .4, 0, .46 + Math.abs(twA) * .3);
      R.faR.rotation.set(clamp(1.18 + Math.sin(tm * 2.1) * .12 - twA + sr('fR', -b * .34, 1.7, .32), .3, 2.1), 0, -.24);
      hxL = .4; hxR = .4; hzL = .18; hzR = -.18; cuL = .55 + twGate * .22; cuR = .55 - twGate * .18; jaw += .14 + twGate * .16;
    }
    this.feet[0].hit = this.feet[1].hit = 0; if (this.dead) hp.x = this.hx0 = damp(this.hx0 || 0, 0, 8, dt); else this.hx0 = hp.x;
    if (this.wake && this.state === 'idle') { R.head.rotation.x = -.5; R.torso.rotation.x -= .12; R.uaL.rotation.x *= .3; R.uaR.rotation.x *= .3; }
    if (this.state === 'attack') {
      // 3-phase attack: clear coiled anticipation -> violent lunge/swipe -> eased recovery
      const w = T.wind, uW = clamp(this.t / w), a = this.t < w ? sstep(0, w * .92, this.t) : 1 - sstep(w, w + .12, this.t);
      const sw = this.t < w ? 0 : sstep(0, 1, clamp((this.t - w) / .11));
      const rec = this.t < w ? 0 : 1 - sstep(w + .11, w + .4, this.t), z = sw * rec, lunge = this.t < w ? 0 : Math.sin(clamp((this.t - w) / .38) * PI);
      const sd = this.i % 2 ? -1 : 1; // -1 strikes with left arm, +1 with right arm
      if (ty === 'brute') {
        const hold = uW < 1 ? sstep(0, .82, uW) : a;
        R.uaL.rotation.set(lerp(R.uaL.rotation.x, 2.92, hold) * (1 - z) + z * .65, 0, lerp(R.uaL.rotation.z, -.45, hold) * (1 - z) - z * .08);
        R.uaR.rotation.set(lerp(R.uaR.rotation.x, 2.92, hold) * (1 - z) + z * .65, 0, lerp(R.uaR.rotation.z, .45, hold) * (1 - z) + z * .08);
        R.faL.rotation.x = lerp(R.faL.rotation.x, .55, hold) * (1 - z) + z * .3;
        R.faR.rotation.x = lerp(R.faR.rotation.x, .55, hold) * (1 - z) + z * .3;
        R.torso.rotation.x += hold * .42 - z * .62;
        hp.y -= lunge * .018;
      } else if (ty === 'stalker') {
        R.uaL.rotation.set(lerp(R.uaL.rotation.x, 1.95, a) * (1 - z) + z * 1.25, 0, lerp(R.uaL.rotation.z, -.85, a) * (1 - z) + z * .32);
        R.uaR.rotation.set(lerp(R.uaR.rotation.x, 1.95, a) * (1 - z) + z * 1.25, 0, lerp(R.uaR.rotation.z, .85, a) * (1 - z) - z * .32);
        R.faL.rotation.x = lerp(R.faL.rotation.x, 1.45, a) * (1 - z) + z * .32;
        R.faR.rotation.x = lerp(R.faR.rotation.x, 1.45, a) * (1 - z) + z * .32;
        R.torso.rotation.x += -a * .16 - z * .34;
        hp.y -= a * .035 + lunge * .02;
      } else {
        const q = sd < 0 ? R.uaL : R.uaR, o = sd < 0 ? R.uaR : R.uaL, qf = sd < 0 ? R.faL : R.faR, of = sd < 0 ? R.faR : R.faL;
        const wX = ty === 'runner' ? 2.15 : 2.38, sX = ty === 'runner' ? 1.2 : 1.05;
        q.rotation.set(lerp(q.rotation.x, wX, a) * (1 - z) + z * sX, 0, lerp(q.rotation.z, sd * .55, a) * (1 - z) - z * sd * .45);
        qf.rotation.x = lerp(qf.rotation.x, 1.15, a) * (1 - z) + z * .28;
        o.rotation.x = lerp(o.rotation.x, ty === 'runner' ? .8 : 1.35, Math.max(a * .7, z));
        o.rotation.z += -sd * (a * .28 + z * .2);
        of.rotation.x = lerp(of.rotation.x, .85, a);
        R.torso.rotation.x += (ty === 'runner' ? -a * .08 : a * .22) - z * .38;
        R.torso.rotation.y += -sd * (a * .58 - z * .95);
        R.head.rotation.x += (ty === 'runner' ? .12 : -.08) * a + z * .16;
        hp.y -= (ty === 'runner' ? .03 : .016) * a + lunge * .02;
      }
      cuL = cuR = .14; jaw = .82 + z * .18;
    }
    if (this.state === 'charge') { const q = clamp(this.t / .5), roar = this.t < .7; if (roar) { R.uaL.rotation.set(.35, 0, lerp(-.35, -1.4, q)); R.uaR.rotation.set(.35, 0, lerp(.35, 1.4, q)); R.torso.rotation.x = lerp(-.26, .34, q); R.head.rotation.x = .56; } else { const pump = Math.sin(this.gait * 2) * .25; R.uaL.rotation.x = 1.48 + pump; R.uaR.rotation.x = 1.48 - pump; R.torso.rotation.x = -.78; } jaw = 1; }
    if (this.state === 'climb') { const k = Math.sin(this.climbT * PI); R.uaL.rotation.x = R.uaR.rotation.x = lerp(1.2, 2.7, 1 - this.climbT); R.thL.rotation.x = 1.3 * k; R.shL.rotation.x = -1.7 * k; R.thR.rotation.x = -.3 * k; R.torso.rotation.x -= .3 * k; }
    if (this.stun > 0) { R.torso.rotation.x -= .5; R.uaL.rotation.set(2.2, .3, .5); R.uaR.rotation.set(2.2, -.3, -.5); R.faL.rotation.x = R.faR.rotation.x = 1.5; R.head.rotation.x = -.5; }
    if (this.stagger > 0 || this.flinch > 0) {
      // directional flinch whip + two-beat heavy stagger stumble (knockback -> forward catch)
      const fl = clamp(this.flinch), dirS = Math.sign(this.hitR.z || this.side) || 1, brK = ty === 'brute' ? .75 : 1;
      const sg = clamp(this.stagger / (ty === 'brute' ? .7 : .5)), beat = sg > 0 ? Math.sin(sg * PI) : 0, rec = sg > 0 ? Math.sin(sg * PI * 2) : 0;
      const f = Math.max(clamp(this.stagger * 2), fl * .5);
      R.torso.rotation.x += (.5 * f - Math.max(0, -rec) * .12 * sg * brK);
      R.torso.rotation.y += dirS * (.46 * f + .18 * fl * brK);
      R.torso.rotation.z += dirS * (.14 * f * brK);
      R.head.rotation.x += .4 * f;
      R.head.rotation.y += -dirS * .26 * fl * brK;
      R.head.rotation.z += dirS * .22 * f * brK;
      R.uaL.rotation.x += (.32 * beat + .22 * fl) * brK;
      R.uaR.rotation.x += (.2 * beat + .14 * fl) * brK;
      R.uaL.rotation.z -= (.68 * beat + .5 * fl) * brK;
      R.uaR.rotation.z += (.54 * beat + .38 * fl) * brK;
      R.faL.rotation.x = clamp(R.faL.rotation.x + .45 * f, .15, 1.9);
      R.faR.rotation.x = clamp(R.faR.rotation.x + .35 * f, .15, 1.9);
      hp.y -= (beat * .02 + fl * .01) * brK;
      hp.x += dirS * beat * .022 * brK;
      jaw = Math.max(jaw, .45 + .4 * f);
    }
    // sprung reaction: the trunk whips away from the blow, the head lags behind it
    { const Q = this.hitR, V = this.hitV; for (const k of ['x', 'y', 'z']) { V[k] += (-Q[k] * 105 - V[k] * 11) * dt; Q[k] = clamp(Q[k] + V[k] * dt, -.9, .9); } if (!this.dead) { R.torso.rotation.x += Q.x; R.torso.rotation.z += Q.z; R.torso.rotation.y += Q.y; R.head.rotation.x -= V.x * .05; R.head.rotation.z -= V.z * .05; R.head.rotation.y -= V.y * .035; R.uaL.rotation.x -= V.x * .06; R.uaR.rotation.x -= V.x * .06; R.uaL.rotation.z -= Math.abs(Q.z) * .52; R.uaR.rotation.z += Math.abs(Q.z) * .52; } }
    if (!this.dead) { R.torso.rotation.x -= ty === 'shambler' ? this.hunch : this.hunch * .5; R.head.rotation.z += this.neck; R.head.rotation.x += this.hunch * .5; if (Math.sin(tm * 2.3 + this.wob * 9) > .93) { const q = Math.sin(tm * 38) * .16; R.head.rotation.y += q; R.head.rotation.z += q * .7; } }
    if (this.dead) { const k = clamp(this.t / .62), e = k * k * (2.2 - 1.2 * k), F = this.fl, l = clamp(this.t * 5); const buckle = Math.sin(clamp(this.t / .45) * PI * .5); R.hips.rotation.set(this.fall * e * 1.5, this.twist * e, F[0] * .16 * e); R.hips.position.y = lerp(D.hip, .15 * D.g + .02, clamp(e * 1.02)) + Math.max(0, Math.sin(clamp((this.t - .6) / .24) * PI)) * .035; R.torso.rotation.set(F[1] * .22 * l, F[2] * .3 * l, F[3] * .2 * l); R.head.rotation.set(F[4] * .5 * l, F[5] * .8 * l, 0); R.uaL.rotation.set(this.fall > 0 ? .4 + F[6] * .7 : 1.8 + F[6] * .7, 0, -.5 - Math.abs(F[1]) * .8 * l); R.uaR.rotation.set(this.fall > 0 ? .3 + F[7] * .7 : 2 + F[7] * .6, 0, .5 + Math.abs(F[2]) * .8 * l); R.faL.rotation.set(.5, 0, 0); R.faR.rotation.set(.7, 0, 0); const kn = lerp(buckle * 1.1, .35, e); R.thL.rotation.set(kn * .8 + F[3] * .12, 0, -.12); R.shL.rotation.set(-kn * 1.4 - Math.abs(F[5]) * .3, 0, 0); R.thR.rotation.set(kn * .5, 0, .14); R.shR.rotation.set(-kn - Math.abs(F[6]) * .4, 0, 0); if (this.fallMode === 1) { const a = sstep(0, .38, this.t), b = sstep(.46, .98, this.t); R.hips.position.y = lerp(lerp(D.hip, D.shin + .07, a), .15 * D.g + .02, b); R.hips.rotation.set(-1.5 * b, 0, F[0] * .2 * b); R.thL.rotation.set(lerp(.12 * a, -.05, b), 0, -.1); R.thR.rotation.set(lerp(.05 * a, .1, b), 0, .12); R.shL.rotation.set(-lerp(1.62 * a, .25, b), 0, 0); R.shR.rotation.set(-lerp(1.55 * a, .5, b), 0, 0); R.torso.rotation.set(-.35 * a * (1 - b) + F[1] * .2 * b, F[2] * .3 * b, F[3] * .2); R.uaL.rotation.set(1.9 * b + .1, 0, -.35 - .5 * b); R.uaR.rotation.set(.5 * b, 0, .3 + .3 * b); }
      else if (this.fallMode === 2) { const s2 = this.fallS; R.hips.rotation.set(this.fall * .25 * e, s2 * 1.1 * e, s2 * 1.46 * e); R.hips.position.y = lerp(D.hip, .19 * D.g + .02, clamp(e * 1.02)); R.torso.rotation.set(-.3 * e, F[2] * .3, -s2 * .22 * e); R.thL.rotation.set(.7 * e, 0, -.1); R.thR.rotation.set(.25 * e, 0, .1); R.shL.rotation.set(-1.0 * e, 0, 0); R.shR.rotation.set(-.7 * e, 0, 0); R.uaL.rotation.set(1.1 * e, 0, -.3); R.uaR.rotation.set(.8 * e, 0, .4); }
      else if (this.fallMode === 3) { R.hips.rotation.y += this.fallS * 1.5 * e; R.torso.rotation.y += this.fallS * .5 * l; R.thL.rotation.x += .5 * Math.sin(k * PI); R.uaR.rotation.x += 1.2 * Math.sin(k * PI); }
      jaw = .6; if (!this.pooled && this.t > .75) { this.pooled = true; H.G.blood.add({ x: this.pos.x, y: Physics.support(this.pos.x, this.pos.z, .1, this.pos.y + .1, .2), z: this.pos.z }, 0, 1, 0, rand(1.3, 2.0) * D.g ** .5, undefined, .35); } } else this.pooled = false;
    if (!this.dead) jaw = this.creep(dt, H, ty, jaw);
    R.jaw.rotation.x = -jaw * .5; R.fgL.rotation.z = cuL * (1 - ag * .35); R.fgR.rotation.z = -cuR * (1 - ag * .35); R.hdL.rotation.set(hxL, 0, hzL); R.hdR.rotation.set(hxR, 0, hzR); R.head.scale.setScalar(this.headless ? .001 : 1); R.curve(); R.root.updateMatrixWorld(true); if (!this._skipIK) this.plant(dt); else { this.drop = 0; R.thL.rotation.set(fw * .55, 0, 0); R.shL.rotation.set(-Math.max(0, -fw) * .7 - .1, 0, 0); R.thR.rotation.set(-fw * .55, 0, 0); R.shR.rotation.set(-Math.max(0, fw) * .7 - .1, 0, 0); R.root.updateMatrixWorld(true); }
    this.headW.set(0, .115 * D.head, -.01).applyMatrix4(R.head.matrixWorld); this.hipW.setFromMatrixPosition(R.hips.matrixWorld); this.chestW.set(0, D.torso * .72 - R.cy, 0).applyMatrix4(R.chest.matrixWorld);
  }
  /** Own random stream: posing must not disturb the simulation's. */
  hr() { this.hs = (Math.imul(this.hs, 1103515245) + 12345) & 0x7fffffff; return this.hs / 0x7fffffff; }
  /** Personal pose clock. It nearly stops while the body stands, so idling corpses do not sway like people. */
  clock(dt, H) { if (this.ckId !== this.wob) { this.ckId = this.wob; this.ck = H.time + this.wob; this.hs = (this.wob * 1e6 | 0) + this.i * 7 + 1; this.snT = 1 + this.hr() * 5; this.snH = this.sny = this.snz = this.shr = this.gz = this.gx = this.jk = 0; this.frz = 0; this.still = 0; this.quietT = this.hr() * 2; } this.ck += dt * (this.dead ? 1 : lerp(1, .035, this.frz)); return this.ck; }
  /** Additive accents over the finished pose: stillness, a gaze that stays on you, neck snaps, shoulder jerks, the jaw before a lunge. Upper body only. Returns the jaw opening. */
  creep(dt, H, ty, jaw) {
    const R = this.rig, G = H.G, P = G.player, tr = R.torso.rotation, hr = R.head.rotation, hunt = this.state === 'chase' || this.state === 'attack' || this.state === 'charge', calm = this.stagger <= 0 && this.flinch <= .05 && this.stun <= 0 && this.state !== 'climb', dx = P.pos.x - this.pos.x, dz = P.pos.z - this.pos.z, d = Math.hypot(dx, dz), a = angDiff(this.yaw, Math.atan2(-dx, -dz)), live = P.alive && G.state === 'PLAYING';
    // a stalker you are looking at (or prowling between twitchy bursts) stops moving altogether
    let look = 0; if (ty === 'stalker' && live && this.spd < .5 && d < 20 && d > 2.5) { const c = G.cam, e = c.matrixWorld.elements, ex = this.pos.x - c.position.x, ez = this.pos.z - c.position.z; look = this.sees && -(ex * e[8] + ez * e[10]) / (Math.hypot(ex, ez) || 1) > .94 ? 1 : 0; }
    if (ty === 'stalker' && calm && !look && this.state !== 'attack') {
      if (this._stkQT === undefined) this._stkQT = this.hr() * 1.4;
      if ((this._stkQT -= dt) <= 0) {
        if (this._stkStill) { this._stkStill = 0; this._stkQT = .85 + this.hr() * 1.8; this.snH = .18; this.sny = (this.hr() - .5) * .9; this.snz = (this.hr() - .5) * .65; this.shr = this.hr() < .5 ? -1 : 1; this.jk = .75; }
        else { this._stkStill = this.sees && d < 24 ? 2 : 1; this._stkQT = .45 + this.hr() * 1.15; }
      }
    } else this._stkStill = 0;
    const isStill = this.still || this._stkStill || 0;
    this.frz = damp(this.frz, look || (isStill && this.spd < 1.2) || (this.state === 'idle' && this.spd < .15) ? 1 : 0, look || isStill ? 16 : 3, dt); const fz = this.frz;
    if (d > 34 && !isStill) return jaw;
    // head-first notice reflex: when spotting/alerting, the head snaps toward you before the shoulders turn
    const wasSee = this._wasSee || false, wasHunt = this._wasHunt || false; this._wasSee = !!this.sees; this._wasHunt = hunt || this.state === 'seek';
    if (calm && live && d < 28 && ((this.sees && !wasSee) || ((hunt || this.state === 'seek') && !wasHunt))) {
      this.noticeT = 1; this.noticeA = clamp(a, -1.25, 1.25); this.noticeS = a >= 0 ? 1 : -1; this.jawA = Math.max(this.jawA, .55);
    }
    this.noticeT = Math.max(0, (this.noticeT || 0) - dt * (ty === 'runner' || ty === 'stalker' ? 1.55 : .95));
    const nK = this.noticeT > 0 ? sstep(0, 1, this.noticeT) : 0, nLag = this.noticeT > .55 ? sstep(.55, 1, this.noticeT) : 0;
    // neck and shoulder spasms: long rests while idle, crowded together when hunting
    if ((this.snT -= dt) <= 0) { const big = this.hr(); this.snT = (hunt ? .65 + this.hr() * 2.1 : 2.2 + this.hr() * 7) * (ty === 'brute' ? 1.7 : ty === 'runner' ? .65 : ty === 'stalker' ? .55 : 1); if (calm && !look && !isStill) { this.snH = hunt ? .1 + this.hr() * .2 : .25 + this.hr() * 1.4; this.sny = (this.hr() - .5) * (hunt ? .55 : .95); this.snz = (this.hr() - .5) * (.48 + big * .48); if (big > .42) { this.shr = this.hr() < .5 ? -1 : 1; this.jk = .55 + this.hr() * .45; } } }
    if ((this.snH -= dt) <= 0) this.sny = this.snz = 0; this.jk = Math.max(0, this.jk - dt * 3.8); const k = ty === 'brute' ? .55 : 1, sy = spr(this, 'cr1', this.sny * k, this.snH > 0 ? 7.5 : 1.1, .52, dt), sz = spr(this, 'cr2', this.snz * k, this.snH > 0 ? 8 : .9, .48, dt), j = Math.sin(this.jk * PI) * this.jk * k * this.shr;
    // the head stays on you while the body beneath it moves (snapping fast on notice)
    const near = live && d < 24 && Math.abs(a) < 2.2 && calm ? 1 - sstep(15, 24, d) * (isStill ? 0 : 1) : 0, wk = hunt || nK > 0 ? .95 : isStill ? (isStill > 1 ? 1 : .0) : this.wake ? .3 : .6;
    this.gx = damp(this.gx, near * wk, nK > 0 ? 20 : hunt ? 6.5 : 1.1, dt); this.gz = damp(this.gz, near && !hunt ? (this.side || 1) * .46 * wk : isStill > 1 ? .34 * this.side : 0, .65, dt);
    if (isStill) hr.x = lerp(hr.x, -.06, fz); const by = hr.y, bz = hr.z, bx = hr.x;
    // shoulders trail behind the snapping head when first noticing the player
    tr.y += j * .22 - clamp(a, -.6, .6) * nLag * (ty === 'brute' ? .55 : .42); tr.z += j * .12; tr.x -= Math.abs(j) * .06; R[this.shr > 0 ? 'uaR' : 'uaL'].rotation.z += j * .34; R[this.shr > 0 ? 'faR' : 'faL'].rotation.x += Math.abs(j) * .4;
    if (!hunt && ty !== 'stalker') { const s = this.side || 1, q = fz * k; tr.z += s * .09 * q; tr.x -= .05 * q; R[s > 0 ? 'uaL' : 'uaR'].rotation.x -= .1 * q; }     // standing, but hung crooked off its own spine
    if (look) { tr.x -= .14 * fz; R.uaL.rotation.x += .1 * fz; R.uaR.rotation.x += .1 * fz; }
    const limY = nK > 0 ? 1.18 : .95, ty2 = lerp(by, clamp(a, -1.15, 1.15) - tr.y, this.gx) + sy + j * -.1, tz = bz * (1 - this.gx * .45) + sz + this.gz + (this.noticeS || 0) * .22 * nLag;
    hr.y = clamp(ty2, Math.min(by, -limY), Math.max(by, limY)); hr.z = clamp(tz, Math.min(bz, -.62), Math.max(bz, .62)); hr.x = clamp(bx + (look ? .14 * fz : 0) + Math.abs(sz) * .12 + nK * .06, Math.min(bx, -.62), Math.max(bx, .88));
    // slack at rest, working while it hunts, wide before the bite
    const bite = hunt && live ? 1 - sstep(this.T.reach + .5, this.T.reach + 2.1, d) : 0; this.jw = damp(this.jw || 0, bite, bite ? 7 : 3, dt); return Math.max(jaw, (calm ? .26 : .1) + Math.abs(sy) * .35, this.jw * (1.12 + .1 * Math.sin(H.time * 17 + this.i)));
  }
  /** Foot planting through the shared solver, on the same clock as pose(). */
  plant(dt) {
    this.air = this.grounded ? 0 : (this.air || 0) + dt; const P = this.LP || (this.LP = {}); P.live = !this.dead && this.state !== 'climb' && this.air < .1; P.move = this.spd > .22; P.S = this.scale; P.hy = 0; P.wide = this.wide; P.g = this.G; P.imp = { shambler: .16, runner: .3, brute: .4, stalker: .2 }[this.type]; P.toe = this.dead ? -.7 : -.35; legs(this, dt, P);
  }
  /** Analytic hit test against posed head sphere, torso capsule and leg capsules. */
  ray(o, d, max) {
    const D = this.rig.D, g = Math.max(.8, D.g); let best = max, part = null; const cap = (a, b, r, n) => { const t = rayCapsule(o, d, a, b, r); if (t >= 0 && t < best) { best = t; part = n; } };
    if (!this.headless) cap(this.headW, this.headW, .135 * D.head * this.scale, 'head'); cap(this.hipW, this.type === 'brute' ? _hA.lerpVectors(this.hipW, this.chestW, .8) : this.chestW, .2 * g * (this.type === 'brute' ? 1.06 : 1), 'torso'); const m = this.rig;
    for (const [t, s] of [[m.thL, m.shL], [m.thR, m.shR]]) { _hA.setFromMatrixPosition(t.matrixWorld); _hB.setFromMatrixPosition(s.matrixWorld); cap(_hA, _hB, .095 * g, 'leg'); _hA.set(0, -D.shin, 0).applyMatrix4(s.matrixWorld); cap(_hB, _hA, .075 * g, 'leg'); }
    for (const [t, s] of [[m.uaL, m.faL], [m.uaR, m.faR]]) { _hA.setFromMatrixPosition(t.matrixWorld); _hB.setFromMatrixPosition(s.matrixWorld); cap(_hA, _hB, .07 * g, 'arm'); _hA.set(0, -D.fa, 0).applyMatrix4(s.matrixWorld); cap(_hB, _hA, .06 * g, 'arm'); } return part ? { t: best, part } : null;
  }
}
const _hA = new V3(), _hB = new V3(), _pt = new V3(), _pp = new V3(), _pm = new THREE.Matrix4(), _pq = new THREE.Quaternion(), _pe = new THREE.Euler();
/* ---- articulated verlet corpse collapse (allocation-free after first death per slot) ---- */
// 16 particles: 0 pelvis, 1 torso(chest origin), 2 chest(shoulder mid), 3 head,
// 4 shL, 5 shR, 6 elL, 7 elR, 8 hnL, 9 hnR, 10 hpL, 11 hpR, 12 knL, 13 knR, 14 ftL, 15 ftR
const _RG_N = 16;
const _RG_STEP = 1 / 60;
const _RG_GRAV = 11.2;
const _rA = new V3(), _rB = new V3(), _rC = new V3(), _rD = new V3(), _rE = new V3();
const _rU = new V3(), _rR = new V3(), _rF = new V3(), _rH = new V3();
const _rq0 = new THREE.Quaternion(), _rq1 = new THREE.Quaternion(), _rq2 = new THREE.Quaternion();
const _rqH = new THREE.Quaternion(), _rqC = new THREE.Quaternion(), _rqI = new THREE.Quaternion();
const _rm0 = new THREE.Matrix4();
const _rP = new THREE.Quaternion();
const _rBx = new Float64Array(_RG_N * 3), _rVx = new Float64Array(_RG_N), _rVy = new Float64Array(_RG_N), _rVz = new Float64Array(_RG_N);
const _RG_RAD = {
  shambler: [.105, .118, .125, .098, .062, .062, .042, .042, .030, .030, .072, .072, .048, .048, .066, .066],
  runner:   [.092, .102, .108, .094, .054, .054, .038, .038, .028, .028, .062, .062, .042, .042, .066, .066],
  stalker:  [.080, .094, .096, .095, .050, .050, .034, .034, .028, .028, .054, .054, .038, .038, .066, .066],
  brute:    [.150, .205, .210, .125, .125, .125, .076, .076, .056, .056, .115, .115, .082, .082, .076, .076],
};
const _RG_EDGES = [
  [0, 1], [1, 2], [2, 3],                 // spine + neck
  [10, 11], [0, 10], [0, 11], [1, 10], [1, 11], // pelvis rigid quad
  [4, 5], [2, 4], [2, 5], [1, 4], [1, 5], // chest rigid quad
  [4, 6], [6, 8], [5, 7], [7, 9],         // arms
  [10, 12], [12, 14], [11, 13], [13, 15], // legs
];
// Inverse masses (1/m): pelvis/torso/chest HEAVY (small invM), hands/feet LIGHT (large invM)!
const _RG_INV = new Float32Array([0.45, 0.48, 0.52, 1.05, 0.85, 0.85, 1.35, 1.35, 2.0, 2.0, 0.72, 0.72, 1.35, 1.35, 1.85, 1.85]);
const _RG_SELF = [
  [12, 13, .16], [14, 15, .11], [8, 9, .09],
  [6, 1, .16], [7, 1, .16], [8, 1, .14], [9, 1, .14],
  [8, 0, .13], [9, 0, .13], [6, 2, .16], [7, 2, .16],
];

function ragAlloc() {
  return {
    on: false, frozen: false, acc: 0, calm: 0, t0: 0, thud: false,
    p: new Float64Array(_RG_N * 3),
    q: new Float64Array(_RG_N * 3),
    w: new Float32Array(_RG_N),
    r: new Float32Array(_RG_N),
    len: new Float32Array(_RG_EDGES.length),
    hit: new Uint8Array(_RG_N),
    gY: new Float32Array(_RG_N),
    baseY: 0, resist: 0, resistT: 0, drag: 0.992, fric: 0.55, bounce: 0.04,
    hdRoll: 0, hdYaw: 0, jaw: 0.55, curlL: 0.4, curlR: 0.4,
    ftL: 0.5, ftR: 0.5, ftRL: 0, ftRR: 0, maxT: 3.4, brute: 0, head: 0,
    hpW: 0.2, shW: 0.36, g: 1, S: 1, sinkY: 0,
  };
}

function ragRng(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function ragSet(arr, i, x, y, z) { const k = i * 3; arr[k] = x; arr[k + 1] = y; arr[k + 2] = z; }
function ragAddV(arr, i, dx, dy, dz) { const k = i * 3; arr[k] += dx; arr[k + 1] += dy; arr[k + 2] += dz; }

function ragFrame(out, rx, ry, rz, ux, uy, uz, bx, by, bz) {
  const e = _rm0.elements;
  e[0] = rx; e[1] = ry; e[2] = rz; e[3] = 0;
  e[4] = ux; e[5] = uy; e[6] = uz; e[7] = 0;
  e[8] = bx; e[9] = by; e[10] = bz; e[11] = 0;
  e[12] = 0; e[13] = 0; e[14] = 0; e[15] = 1;
  return out.setFromRotationMatrix(_rm0);
}

function ragBaseBasis(p, a, b, c, d, rOut, uOut, fOut) {
  const i = a * 3, j = b * 3, k = c * 3, l = d * 3;
  let rx = p[j] - p[i], ry = p[j + 1] - p[i + 1], rz = p[j + 2] - p[i + 2];
  let rl = Math.hypot(rx, ry, rz); if (rl < 1e-5) { rx = 1; ry = 0; rz = 0; rl = 1; } rx /= rl; ry /= rl; rz /= rl;
  let ux = p[l] - p[k], uy = p[l + 1] - p[k + 1], uz = p[l + 2] - p[k + 2];
  const du = ux * rx + uy * ry + uz * rz; ux -= rx * du; uy -= ry * du; uz -= rz * du;
  let ul = Math.hypot(ux, uy, uz);
  if (ul < 1e-5) { ux = -rz; uy = 0; uz = rx; ul = Math.hypot(ux, uy, uz) || 1; }
  ux /= ul; uy /= ul; uz /= ul;
  // local +Z = back = right x up ; forward = -Z = up x right
  const bx = ry * uz - rz * uy, by = rz * ux - rx * uz, bz = rx * uy - ry * ux;
  rOut.set(rx, ry, rz); uOut.set(ux, uy, uz); fOut.set(-bx, -by, -bz);
}

function ragGroundY(x, z, py, r) {
  let g = kerbDist(x, z) > -.2 ? groundH(x, z) : -.03;
  const qs = Physics.query(x, z, r);
  for (let i = 0; i < qs.length; i++) {
    const c = qs[i];
    if (c.y1 <= g || c.y1 > py + .045) continue;
    if (Physics.dist2(c, x, z) < r * r * .36) g = c.y1;
  }
  return g;
}

function ragStart(z, H, o) {
  const R = z.rig, D = R.D, S = z.scale, ty = z.type, br = ty === 'brute';
  if (!z.rg) z.rg = ragAlloc();
  const rg = z.rg;
  rg.on = true; rg.frozen = false; rg.acc = 0; rg.calm = 0; rg.t0 = 0; rg.thud = false;
  rg.S = S; rg.g = D.g; rg.brute = br ? 1 : 0; rg.head = o.head ? 1 : 0;
  rg.maxT = br ? 4.2 : 3.4; rg.hit.fill(0);
  const seed = (((z.i + 1) * 73856093) ^ (Math.floor(z.pos.x * 97) * 19349663) ^ (Math.floor(z.pos.z * 97) * 83492791) ^ Math.floor((z.wob || 0) * 10000) ^ (o.dir ? Math.floor((o.dir.x * 31 + o.dir.z * 17) * 1000) : 0)) >>> 0;
  const rr = ragRng(seed), rn = (a, b) => a + rr() * (b - a);

  R.root.updateMatrixWorld(true);
  const p = rg.p, q = rg.q;
  const grab = (idx, bone) => { _rA.setFromMatrixPosition(bone.matrixWorld); ragSet(p, idx, _rA.x, _rA.y, _rA.z); };
  grab(0, R.hips); grab(1, R.chest); grab(4, R.uaL); grab(5, R.uaR);
  grab(6, R.faL); grab(7, R.faR); grab(8, R.hdL); grab(9, R.hdR);
  grab(10, R.thL); grab(11, R.thR); grab(12, R.shL); grab(13, R.shR);
  grab(14, R.ftL); grab(15, R.ftR);
  ragSet(p, 2, (p[12] + p[15]) * .5, (p[13] + p[16]) * .5, (p[14] + p[17]) * .5);
  _rA.set(0, .115 * D.head, -.01).applyMatrix4(R.head.matrixWorld);
  ragSet(p, 3, _rA.x, _rA.y, _rA.z);

  // Exact rest edge lengths from Rig's authored local offsets (never distorted by current pose)
  const cy = R.cy, uaLY = R.uaL.position.y, uaRY = R.uaR.position.y, chMidY = (uaLY + uaRY) * .5;
  const bx = _rBx;
  const setB = (idx, x, y, z0) => ragSet(bx, idx, x * S, y * S, z0 * S);
  const hpY = D.hip, torY = hpY + .08, chY = torY + cy;
  setB(0, 0, hpY, 0);
  setB(1, 0, chY, 0);
  setB(4, R.uaL.position.x, chY + uaLY, R.uaL.position.z);
  setB(5, R.uaR.position.x, chY + uaRY, R.uaR.position.z);
  setB(2, 0, chY + chMidY, R.uaL.position.z);
  setB(3, R.head.position.x, chY + R.head.position.y + .115 * D.head, R.head.position.z - .01);
  setB(6, R.uaL.position.x, chY + uaLY - D.ua, R.uaL.position.z);
  setB(7, R.uaR.position.x, chY + uaRY - D.ua, R.uaR.position.z);
  setB(8, R.uaL.position.x, chY + uaLY - D.ua - D.fa, R.uaL.position.z);
  setB(9, R.uaR.position.x, chY + uaRY - D.ua - D.fa, R.uaR.position.z);
  setB(10, R.thL.position.x, hpY + R.thL.position.y, R.thL.position.z);
  setB(11, R.thR.position.x, hpY + R.thR.position.y, R.thR.position.z);
  setB(12, R.thL.position.x, hpY + R.thL.position.y - D.th, R.thL.position.z);
  setB(13, R.thR.position.x, hpY + R.thR.position.y - D.th, R.thR.position.z);
  setB(14, R.thL.position.x, hpY + R.thL.position.y - D.th - D.shin, R.thL.position.z);
  setB(15, R.thR.position.x, hpY + R.thR.position.y - D.th - D.shin, R.thR.position.z);
  for (let i = 0; i < _RG_EDGES.length; i++) {
    const a = _RG_EDGES[i][0] * 3, b = _RG_EDGES[i][1] * 3;
    rg.len[i] = Math.hypot(bx[b] - bx[a], bx[b + 1] - bx[a + 1], bx[b + 2] - bx[a + 2]);
  }
  rg.hpW = Math.abs(bx[33] - bx[30]);
  rg.shW = Math.abs(bx[15] - bx[12]);

  // Particle radii & inverse masses (brute heavier, headless tiny skull stub)
  const rads = _RG_RAD[ty] || _RG_RAD.shambler;
  for (let i = 0; i < _RG_N; i++) {
    rg.r[i] = (i === 3 && z.headless ? .045 : rads[i]) * S;
    rg.w[i] = _RG_INV[i] / Math.sqrt(z.T.mass);
  }
  // Slightly keep brute's shoulders/torso wide enough that arms rest cleanly outside his belly
  if (br) { rg.r[1] = .215 * S; rg.r[2] = .22 * S; }

  // Clamp starting particles above real ground so no instant floor clipping
  for (let i = 0; i < _RG_N; i++) {
    const k = i * 3, g = ragGroundY(p[k], p[k + 2], p[k + 1], rg.r[i]);
    if (p[k + 1] < g + rg.r[i]) p[k + 1] = g + rg.r[i];
  }

  // Hit & motion classification
  let dx = o.dir ? o.dir.x : Math.cos(rr() * TAU), dz = o.dir ? o.dir.z : Math.sin(rr() * TAU);
  const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
  const rx = -dz, rz = dx; // perpendicular to shot dir
  const knock = o.knock || (o.burn ? .2 : 1.5);
  const sgBlast = !!(o.gun && knock > 4.2);
  const pipe = !!o.melee;
  const burn = !!o.burn;
  const hd = !!o.head;
  const side = rr() < .5 ? -1 : 1;
  const massK = br ? .34 : 1 / Math.sqrt(z.T.mass);
  const bodyKeep = br ? .42 : .72;
  const bvx = z.vel.x * bodyKeep, bvz = z.vel.z * bodyKeep;

  // Initial velocity per particle (stored implicitly via q = p - v * STEP)
  const vx = _rVx, vy = _rVy, vz = _rVz;
  for (let i = 0; i < _RG_N; i++) { vx[i] = bvx; vy[i] = 0; vz[i] = bvz; }
  const kick = (i, ix, iy, iz) => { vx[i] += ix * massK; vy[i] += iy * massK; vz[i] += iz * massK; };

  rg.resist = br ? .92 : hd ? 0 : burn ? .55 : sgBlast ? .05 : .28;
  rg.resistT = br ? .52 : hd ? 0 : burn ? .35 : sgBlast ? .1 : .18;
  rg.fric = br ? .72 : sgBlast ? .48 : .58;
  rg.bounce = br ? 0 : .03;
  rg.drag = br ? .985 : .991;

  if (hd) {
    // Headshot: strings cut instantaneously — knees buckle & fold down limp, torso slumps, head whips back
    const wh = clamp(knock * 1.15, 1.3, 4.2);
    kick(3, dx * wh * 1.45 + rx * rn(-.8, .8), (o.pop ? 1.1 : .25) + rn(-.3, .35), dz * wh * 1.45 + rz * rn(-.8, .8));
    kick(2, dx * wh * .5 + rx * side * rn(.35, .85), -.75, dz * wh * .5 + rz * side * rn(.35, .85));
    kick(1, dx * wh * .32 + rx * side * .25, -.85, dz * wh * .32 + rz * side * .25);
    kick(0, dx * wh * .12, -1.45 - rn(0, .45), dz * wh * .12);
    const fx = -Math.sin(z.yaw), fz = -Math.cos(z.yaw), lx = Math.cos(z.yaw), lz = -Math.sin(z.yaw);
    const kn = rn(.85, 1.55), kn2 = rn(.4, 1.2);
    kick(12, fx * kn - lx * .3 * side, -.55, fz * kn - lz * .3 * side);
    kick(13, fx * kn2 + lx * .3 * side, -.55, fz * kn2 + lz * .3 * side);
    kick(10, -fx * .18, -1.2, -fz * .18); kick(11, -fx * .18, -1.2, -fz * .18);
    kick(4, rx * side * .45, -.95, rz * side * .45); kick(5, -rx * side * .35, -.85, -rz * side * .35);
    kick(6, rx * rn(-.9, .9), -.9, rz * rn(-.9, .9)); kick(7, rx * rn(-.9, .9), -.9, rz * rn(-.9, .9));
    kick(8, rx * rn(-1.0, 1.0), -.75, rz * rn(-1.0, 1.0)); kick(9, rx * rn(-1.0, 1.0), -.75, rz * rn(-1.0, 1.0));
    if (sgBlast) {
      const bk = clamp(knock * .36, 1.6, 3.2);
      for (const i of [1, 2, 3, 4, 5]) kick(i, dx * bk, .12, dz * bk);
      kick(0, dx * bk * .35, -.25, dz * bk * .35);
    }
  } else if (sgBlast) {
    // Shotgun blast: heavy whiplash throw of upper body (grounded, never floating/planking mid-air)
    const bk = clamp(knock * .52, 2.2, 4.4), lat = rn(-.95, .95);
    kick(3, dx * bk * 1.1 + rx * lat, .32 + rn(0, .25), dz * bk * 1.1 + rz * lat);
    kick(2, dx * bk * 1.02 + rx * lat * .7, .24 + rn(0, .2), dz * bk * 1.02 + rz * lat * .7);
    kick(1, dx * bk * .72, -.05, dz * bk * .72);
    kick(0, dx * bk * .38, -.42, dz * bk * .38);
    kick(4, dx * bk * 1.08 + rx * -.7, .38, dz * bk * 1.08 + rz * -.7);
    kick(5, dx * bk * 1.08 + rx * .7, .38, dz * bk * 1.08 + rz * .7);
    kick(8, dx * bk * 1.2 + rx * -1.0, .48, dz * bk * 1.2 + rz * -1.0);
    kick(9, dx * bk * 1.2 + rx * 1.0, .48, dz * bk * 1.2 + rz * 1.0);
    // Slight knee buckle & heavy feet drag so body slams back instead of flying horizontally
    const fx = -Math.sin(z.yaw), fz = -Math.cos(z.yaw);
    kick(12, fx * .45 + rx * side * .2, -.35, fz * .45 + rz * side * .2);
    kick(13, fx * .35 - rx * side * .2, -.35, fz * .35 - rz * side * .2);
    kick(14, dx * bk * .08, 0, dz * bk * .08);
    kick(15, dx * bk * .08, 0, dz * bk * .08);
  } else if (pipe) {
    // Pipe melee: sharp upper-body whip along swing arc, corkscrew twist around pelvis
    const pw = clamp(knock * .85, 2.5, 4.4);
    const sh = side < 0 ? 4 : 5;
    kick(3, dx * pw * 1.25 + rx * side * .9, .55 + rn(0, .35), dz * pw * 1.25 + rz * side * .9);
    kick(2, dx * pw * .95 + rx * side * .55, .3, dz * pw * .95 + rz * side * .55);
    kick(sh, dx * pw * 1.35, .45, dz * pw * 1.35);
    kick(1, dx * pw * .6, -.15, dz * pw * .6);
    kick(0, dx * pw * .22, -.55, dz * pw * .22);
    kick(6, dx * pw * .9 + rx * -.5, .2, dz * pw * .9 + rz * -.5);
    kick(7, dx * pw * .9 + rx * .5, .2, dz * pw * .9 + rz * .5);
    kick(12, rx * side * .5, -.4, rz * side * .5);
    kick(13, rx * -side * .3, -.4, rz * -side * .3);
  } else if (burn) {
    // Burn / UV: slow exhausted slump downward
    const fx = -Math.sin(z.yaw), fz = -Math.cos(z.yaw);
    kick(3, fx * .55 + rn(-.25, .25), -.4, fz * .55 + rn(-.25, .25));
    kick(2, fx * .45 + rx * rn(-.3, .3), -.4, fz * .45 + rz * rn(-.3, .3));
    kick(0, 0, -.65, 0);
    kick(12, fx * .7, -.3, fz * .7); kick(13, fx * .4, -.3, fz * .4);
  } else {
    // Body shot: buckle at abdomen and twist around spine toward struck side
    const bk = clamp(knock * 1.35, 1.3, 3.8);
    const sh = side < 0 ? 4 : 5, opp = side < 0 ? 5 : 4;
    kick(sh, dx * bk * 1.35 + rx * side * .55, .15, dz * bk * 1.35 + rz * side * .55);
    kick(opp, dx * bk * .35 - rx * side * .35, -.1, dz * bk * .35 - rz * side * .35);
    kick(2, dx * bk * .85 + rx * side * .45, -.15, dz * bk * .85 + rz * side * .45);
    kick(3, dx * bk * .55 + rx * rn(-.5, .5), -.35, dz * bk * .55 + rz * rn(-.5, .5));
    kick(1, dx * bk * .7, -.4, dz * bk * .7);
    kick(0, dx * bk * .28, -.75 - rn(0, .35), dz * bk * .28);
    const fx = -Math.sin(z.yaw), fz = -Math.cos(z.yaw);
    kick(12, fx * rn(.4, 1.1) * (side < 0 ? 1 : .5), -.35, fz * rn(.4, 1.1) * (side < 0 ? 1 : .5));
    kick(13, fx * rn(.4, 1.1) * (side > 0 ? 1 : .5), -.35, fz * rn(.4, 1.1) * (side > 0 ? 1 : .5));
    kick(8, rx * side * rn(.3, .9), -.3, rz * side * rn(.3, .9));
    kick(9, -rx * side * rn(.3, .9), -.3, -rz * side * rn(.3, .9));
  }

  // Brute extra heavy tip-over bias so it always feels massive & falls over slowly instead of freezing upright
  if (br) {
    const bxDir = hd ? -dx : dx, bzDir = hd ? -dz : dz;
    const tip = .7 + rn(0, .45);
    kick(2, bxDir * tip, -.2, bzDir * tip);
    kick(3, bxDir * tip * 1.1, -.25, bzDir * tip * 1.1);
    kick(12, -bxDir * .25 + rx * side * .3, -.2, -bzDir * .25 + rz * side * .3);
    kick(13, -bxDir * .25 + rx * side * .3, -.2, -bzDir * .25 + rz * side * .3);
  }

  // Cap any extreme velocity to keep simulation rock solid
  for (let i = 0; i < _RG_N; i++) {
    const k = i * 3, sp = Math.hypot(vx[i], vy[i], vz[i]);
    if (sp > 9) { const c = 9 / sp; vx[i] *= c; vy[i] *= c; vz[i] *= c; }
    q[k] = p[k] - vx[i] * _RG_STEP;
    q[k + 1] = p[k + 1] - vy[i] * _RG_STEP;
    q[k + 2] = p[k + 2] - vz[i] * _RG_STEP;
  }

  // Distinct relaxed resting offsets per corpse
  rg.hdRoll = rn(-.58, .58); rg.hdYaw = rn(-.52, .52); rg.jaw = rn(.35, .85);
  rg.curlL = rn(.12, .72); rg.curlR = rn(.12, .72);
  rg.ftL = rn(-.78, -.28); rg.ftR = rn(-.78, -.28);
  rg.ftRL = rn(-.32, .32); rg.ftRR = rn(-.32, .32);

  // Clean living animation leftovers
  z.vel.set(0, 0, 0); z.push.set(0, 0, 0);
  z.legLive = false; z.legQ = null; z.drop = 0; z.dp = 0; z.dv = 0; z.hx0 = 0;
}

function ragDist(p, w, a, b, L) {
  const i = a * 3, j = b * 3;
  const dx = p[j] - p[i], dy = p[j + 1] - p[i + 1], dz = p[j + 2] - p[i + 2];
  const d = Math.hypot(dx, dy, dz);
  if (d < 1e-6) return;
  const diff = (d - L) / d, wa = w[a], wb = w[b], ws = wa + wb;
  if (ws < 1e-6) return;
  const ka = wa / ws * diff, kb = wb / ws * diff;
  p[i] += dx * ka; p[i + 1] += dy * ka; p[i + 2] += dz * ka;
  p[j] -= dx * kb; p[j + 1] -= dy * kb; p[j + 2] -= dz * kb;
}

// Keep child bone direction within max cos angle of ref direction (cone constraint)
function ragCone(p, w, a, b, rx, ry, rz, minDot, L) {
  const i = a * 3, j = b * 3;
  let dx = p[j] - p[i], dy = p[j + 1] - p[i + 1], dz = p[j + 2] - p[i + 2];
  const d = Math.hypot(dx, dy, dz); if (d < 1e-5) return;
  dx /= d; dy /= d; dz /= d;
  const dt = dx * rx + dy * ry + dz * rz;
  if (dt >= minDot) return;
  // Project onto cone edge
  let px = dx - rx * dt, py = dy - ry * dt, pz = dz - rz * dt;
  const pl = Math.hypot(px, py, pz);
  if (pl < 1e-5) { px = 1; py = 0; pz = 0; } else { px /= pl; py /= pl; pz /= pl; }
  const s = Math.sqrt(Math.max(0, 1 - minDot * minDot));
  const nx = rx * minDot + px * s, ny = ry * minDot + py * s, nz = rz * minDot + pz * s;
  const tx = p[i] + nx * L, ty = p[i + 1] + ny * L, tz = p[i + 2] + nz * L;
  const wa = w[a], wb = w[b], ws = wa + wb || 1;
  const ex = tx - p[j], ey = ty - p[j + 1], ez = tz - p[j + 2];
  p[i] -= ex * (wa / ws) * .5; p[i + 1] -= ey * (wa / ws) * .5; p[i + 2] -= ez * (wa / ws) * .5;
  p[j] += ex * (wb / ws) * .5; p[j + 1] += ey * (wb / ws) * .5; p[j + 2] += ez * (wb / ws) * .5;
}

// Keep point b on the negative side of plane normal (nx,ny,nz) passing through a (prevents hyperextension)
// Equal-and-opposite mass-weighted impulse (Newton's 3rd law: zero net center-of-mass force)
function ragHingeBack(p, w, kn, ft, nx, ny, nz, maxFwd, Lsh) {
  const k = kn * 3, f = ft * 3;
  let sx = p[f] - p[k], sy = p[f + 1] - p[k + 1], sz = p[f + 2] - p[k + 2];
  const sl = Math.hypot(sx, sy, sz); if (sl < 1e-5) return;
  sx /= sl; sy /= sl; sz /= sl;
  const pr = sx * nx + sy * ny + sz * nz;
  if (pr <= maxFwd) return;
  sx -= nx * (pr - maxFwd); sy -= ny * (pr - maxFwd); sz -= nz * (pr - maxFwd);
  const nl = Math.hypot(sx, sy, sz) || 1;
  const tx = p[k] + sx / nl * Lsh, ty = p[k + 1] + sy / nl * Lsh, tz = p[k + 2] + sz / nl * Lsh;
  const wk = w[kn], wf = w[ft], ws = wk + wf || 1;
  const ex = tx - p[f], ey = ty - p[f + 1], ez = tz - p[f + 2];
  p[f] += ex * (wf / ws) * .55; p[f + 1] += ey * (wf / ws) * .55; p[f + 2] += ez * (wf / ws) * .55;
  p[k] -= ex * (wk / ws) * .55; p[k + 1] -= ey * (wk / ws) * .55; p[k + 2] -= ez * (wk / ws) * .55;
}

// Equal-and-opposite mass-weighted push between two particles (zero net momentum)
function ragPushPair(p, w, a, b, dx, dy, dz) {
  const wa = w[a], wb = w[b], ws = wa + wb || 1;
  const ka = wa / ws, kb = wb / ws;
  ragAddV(p, a, -dx * ka, -dy * ka, -dz * ka);
  ragAddV(p, b, dx * kb, dy * kb, dz * kb);
}

function ragLimits(rg) {
  const p = rg.p, w = rg.w, L = rg.len;
  // Pelvis and chest local orthonormal bases
  ragBaseBasis(p, 10, 11, 0, 1, _rR, _rU, _rF);
  const prx = _rR.x, pry = _rR.y, prz = _rR.z;
  const pux = _rU.x, puy = _rU.y, puz = _rU.z;
  const pfx = _rF.x, pfy = _rF.y, pfz = _rF.z;

  // Spine twist & bend: clamp chest right & up inside pelvis frame
  ragBaseBasis(p, 4, 5, 1, 2, _rR, _rU, _rF);
  // Limit forward/back/side bend of chest up relative to pelvis up (max ~52 deg -> cos 0.62)
  ragCone(p, w, 1, 2, pux, puy, puz, .62, L[1]);
  // Limit axial twist: keep chestRight reasonably aligned with pelvRight (cos 0.68 -> ~47 deg)
  const tw = _rR.x * prx + _rR.y * pry + _rR.z * prz;
  if (tw < .68) {
    const k = (.68 - tw) * .28;
    const dx = prx - _rR.x, dy = pry - _rR.y, dz = prz - _rR.z;
    const s = rg.shW * .5 * k;
    ragAddV(p, 4, -dx * s, -dy * s, -dz * s);
    ragAddV(p, 5, dx * s, dy * s, dz * s);
  }

  // Re-read chest frame for neck & arms
  ragBaseBasis(p, 4, 5, 1, 2, _rR, _rU, _rF);
  const crx = _rR.x, cry = _rR.y, crz = _rR.z;
  const cux = _rU.x, cuy = _rU.y, cuz = _rU.z;
  const cfx = _rF.x, cfy = _rF.y, cfz = _rF.z;

  // Neck cone limit (~55 deg -> cos 0.57)
  ragCone(p, w, 2, 3, cux, cuy, cuz, .57, L[2]);

  // Arms: keep upper arms from swinging deep behind back, elbows bending forward only, max flex ~138 deg
  for (let s = 0; s < 2; s++) {
    const sh = s ? 5 : 4, el = s ? 7 : 6, hn = s ? 9 : 8, sd = s ? 1 : -1;
    const eU = s ? 15 : 13, eF = s ? 16 : 14;
    const si = sh * 3, ei = el * 3;
    let ux = p[ei] - p[si], uy = p[ei + 1] - p[si + 1], uz = p[ei + 2] - p[si + 2];
    const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    const back = -(ux * cfx + uy * cfy + uz * cfz);
    if (back > .68) {
      const k = (back - .68) * L[eU] * .45;
      ragPushPair(p, w, sh, el, cfx * k, cfy * k, cfz * k);
    }
    const inw = -sd * (ux * crx + uy * cry + uz * crz);
    if (inw > .52) {
      const k = (inw - .52) * L[eU] * .4;
      ragPushPair(p, w, sh, el, crx * sd * k, cry * sd * k, crz * sd * k);
    }
    ux = p[ei] - p[si]; uy = p[ei + 1] - p[si + 1]; uz = p[ei + 2] - p[si + 2];
    const ul2 = Math.hypot(ux, uy, uz) || 1; ux /= ul2; uy /= ul2; uz /= ul2;
    ragCone(p, w, el, hn, ux, uy, uz, -.74, L[eF]);
    let ex = cry * uz - crz * uy, ey = crz * ux - crx * uz, ez = crx * uy - cry * ux;
    const elL = Math.hypot(ex, ey, ez);
    if (elL > .22) {
      ex /= elL; ey /= elL; ez /= elL;
      ragHingeBack(p, w, el, hn, -ex, -ey, -ez, .05, L[eF]);
    }
  }

  // Legs: hip socket cone & adduction/abduction limits, strict knee hinge (posterior bend only!)
  for (let s = 0; s < 2; s++) {
    const hp = s ? 11 : 10, kn = s ? 13 : 12, ft = s ? 15 : 14, sd = s ? 1 : -1;
    const eT = s ? 19 : 17, eS = s ? 20 : 18;
    const hi = hp * 3, ki = kn * 3;
    let tx = p[ki] - p[hi], ty = p[ki + 1] - p[hi + 1], tz = p[ki + 2] - p[hi + 2];
    const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
    const ab = sd * (tx * prx + ty * pry + tz * prz);
    if (ab > .77) { const k = (ab - .77) * L[eT] * .5; ragPushPair(p, w, hp, kn, -prx * sd * k, -pry * sd * k, -prz * sd * k); }
    else if (ab < -.34) { const k = (-.34 - ab) * L[eT] * .5; ragPushPair(p, w, hp, kn, prx * sd * k, pry * sd * k, prz * sd * k); }
    const fw = tx * pfx + ty * pfy + tz * pfz;
    if (fw < -.58) { const k = (-.58 - fw) * L[eT] * .5; ragPushPair(p, w, hp, kn, pfx * k, pfy * k, pfz * k); }
    const upD = tx * pux + ty * puy + tz * puz;
    if (upD > .5) { const k = (upD - .5) * L[eT] * .5; ragPushPair(p, w, hp, kn, -pux * k, -puy * k, -puz * k); }
    tx = p[ki] - p[hi]; ty = p[ki + 1] - p[hi + 1]; tz = p[ki + 2] - p[hi + 2];
    const tl2 = Math.hypot(tx, ty, tz) || 1; tx /= tl2; ty /= tl2; tz /= tl2;
    ragCone(p, w, kn, ft, tx, ty, tz, -.76, L[eS]);
    let nx = pry * tz - prz * ty, ny = prz * tx - prx * tz, nz = prx * ty - pry * tx;
    const nl = Math.hypot(nx, ny, nz);
    if (nl > .18) {
      nx /= nl; ny /= nl; nz /= nl;
      ragHingeBack(p, w, kn, ft, nx, ny, nz, .04, L[eS]);
    }
  }

  // Self-collision separation (cheap sphere pairs)
  const sc = rg.S * Math.max(.75, rg.g);
  for (let i = 0; i < _RG_SELF.length; i++) {
    const a = _RG_SELF[i][0], b = _RG_SELF[i][1], md = _RG_SELF[i][2] * sc;
    const ia = a * 3, ib = b * 3;
    const dx = p[ib] - p[ia], dy = p[ib + 1] - p[ia + 1], dz = p[ib + 2] - p[ia + 2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= md * md || d2 < 1e-9) continue;
    const d = Math.sqrt(d2), ov = (md - d) / d, wa = w[a], wb = w[b], ws = wa + wb || 1;
    p[ia] -= dx * ov * (wa / ws); p[ia + 1] -= dy * ov * (wa / ws); p[ia + 2] -= dz * ov * (wa / ws);
    p[ib] += dx * ov * (wb / ws); p[ib + 1] += dy * ov * (wb / ws); p[ib + 2] += dz * ov * (wb / ws);
  }
}

function ragCollide(rg, applyFric, H, z) {
  const p = rg.p, q = rg.q, rArr = rg.r, hit = rg.hit, lim = HALF - 2.5;
  let maxImpact = 0, bellyAdd = 0, chestAdd = 0;
  if (rg.brute) {
    ragBaseBasis(p, 4, 5, 1, 2, _rR, _rU, _rF);
    const fd = clamp(-_rF.y, 0, 1);
    bellyAdd = fd * .18 * rg.S; chestAdd = fd * .11 * rg.S;
  }
  for (let i = 0; i < _RG_N; i++) {
    const k = i * 3, r = rArr[i] + (i === 1 ? bellyAdd : i === 2 ? chestAdd : 0);
    let x = clamp(p[k], -lim, lim), y = p[k + 1], zc = clamp(p[k + 2], -lim, lim);
    let g = kerbDist(x, zc) > -.2 ? groundH(x, zc) : -.03;
    let pushed = false;
    const qs = Physics.query(x, zc, r);
    for (let j = 0; j < qs.length; j++) {
      const c = qs[j];
      if (c.y0 >= y + r + .05 || c.y1 <= -0.5) continue;
      const d2 = Physics.dist2(c, x, zc);
      if (d2 >= r * r) continue;
      if (c.y1 <= y + .045 || (q[k + 1] >= c.y1 - .02 && c.y1 <= y + r + .09)) {
        if (c.y1 > g && d2 < r * r * .36) g = c.y1;
      } else if (c.y0 < y + r) {
        const D = Physics._d; let nx, nz, push;
        if (d2 > 1e-9) { const d = Math.sqrt(d2); nx = D.dx / d; nz = D.dz / d; push = r - d; }
        else {
          const px = c.hx - Math.abs(D.lx), pz = c.hz - Math.abs(D.lz);
          if (px < pz) { nx = Math.sign(D.lx) || 1; nz = 0; push = px + r; }
          else { nx = 0; nz = Math.sign(D.lz) || 1; push = pz + r; }
        }
        push += 1e-4;
        const wx = c.c * nx + c.s * nz, wz = -c.s * nx + c.c * nz;
        x += wx * push; zc += wz * push;
        // Damp wall velocity so bodies slump along walls instead of rebounding wildly
        if (applyFric) {
          const vx = x - q[k], vz = zc - q[k + 2], vn = vx * wx + vz * wz;
          if (vn < 0) { q[k] += wx * vn * .85; q[k + 2] += wz * vn * .85; }
          const tvx = (x - q[k]) * .28, tvz = (zc - q[k + 2]) * .28;
          q[k] += tvx; q[k + 2] += tvz;
        }
        pushed = true;
      }
    }
    const gy = g + r;
    hit[i] = 0;
    if (y <= gy) {
      const vy = (y - q[k + 1]) / _RG_STEP;
      if (applyFric && -vy > maxImpact && (i <= 2 || i === 3)) maxImpact = -vy;
      y = gy;
      hit[i] = 1;
      if (applyFric) {
        const dampV = rg.t0 > .55 ? Math.max(.18, 1 - rg.fric * 1.15) : 1 - rg.fric;
        const vx = x - q[k], vz = zc - q[k + 2];
        q[k] = x - vx * dampV;
        q[k + 2] = zc - vz * dampV;
        if (vy < -1.1 && rg.bounce > 0) q[k + 1] = y + vy * _RG_STEP * rg.bounce;
        else q[k + 1] = y;
      } else if (q[k + 1] < y) {
        q[k + 1] = y;
      }
    }
    if (pushed) { x = clamp(x, -lim, lim); zc = clamp(zc, -lim, lim); }
    p[k] = x; p[k + 1] = y; p[k + 2] = zc; rg.gY[i] = g;
  }
  if (rg.brute && !rg.thud && maxImpact > 1.75 && rg.t0 > .25) {
    rg.thud = true;
    const d = z.pos.distanceTo(H.G.cam.position);
    if (d < 34) { H.G.audio.brute(z.pos); H.G.shake(.14 * clamp(1 - d / 16)); }
  }
}

function ragStep(z, H) {
  const rg = z.rg, p = rg.p, q = rg.q, w = rg.w, L = rg.len;
  rg.t0 += _RG_STEP;
  const drag = rg.t0 > .8 ? (rg.t0 > 1.8 ? .90 : .955) : rg.drag;
  const gStep = _RG_GRAV * _RG_STEP * _RG_STEP;
  // Brief dying muscle tension (heavier/longer for brute, 0 for headshots)
  const res = rg.t0 < rg.resistT ? rg.resist * (1 - rg.t0 / rg.resistT) : 0;
  for (let i = 0; i < _RG_N; i++) {
    const k = i * 3;
    let vx = (p[k] - q[k]) * drag, vy = (p[k + 1] - q[k + 1]) * drag, vz = (p[k + 2] - q[k + 2]) * drag;
    // Settle micro-jitter suppression
    if (rg.t0 > .65) {
      const sp = Math.hypot(vx, vy, vz);
      if (sp < .0022) { vx *= .35; vy *= .35; vz *= .35; }
    }
    // heavy legs trail and drop, they never windmill over the body
    if (i >= 12 && vy > 0 && p[k + 1] > p[1] - (rg.brute ? .3 : .05)) vy *= rg.brute ? .25 : .6;
    q[k] = p[k]; q[k + 1] = p[k + 1]; q[k + 2] = p[k + 2];
    p[k] += vx; p[k + 1] += vy - gStep * (res > 0 && i <= 3 ? 1 - res * .55 : 1); p[k + 2] += vz;
  }
  // Dying brute/body-shot slight knee resistance during the first fraction of a second
  if (res > 0 && p[1] > .28 * rg.S) {
    const lift = res * gStep * .42;
    p[1] += lift; p[4] += lift * .65; p[7] += lift * .35;
  }
  // Limp knees perched high in a V-tent gradually flop outward under gravity instead of balancing stiffly
  if (rg.t0 > .38 && rg.t0 < 1.9) {
    ragBaseBasis(p, 10, 11, 0, 1, _rR, _rU, _rF);
    for (let s = 0; s < 2; s++) {
      const hp = (s ? 11 : 10) * 3, kn = (s ? 13 : 12) * 3, ft = (s ? 15 : 14) * 3, sd = s ? 1 : -1;
      if (p[kn + 1] > p[hp + 1] + .13 && p[kn + 1] > p[ft + 1] + .13) {
        const f = .0014 * sd;
        p[kn] += _rR.x * f; p[kn + 2] += _rR.z * f;
      }
    }
  }
  // Iterative PBD constraints + limits + ground/wall contact
  const iters = rg.t0 > 1.4 ? 3 : 5;
  for (let it = 0; it < iters; it++) {
    ragLimits(rg);
    for (let e = 0; e < _RG_EDGES.length; e++) {
      ragDist(p, w, _RG_EDGES[e][0], _RG_EDGES[e][1], L[e]);
    }
    if (it === 0 || it === iters - 1) ragCollide(rg, it === iters - 1, H, z);
  }
  // Final distance polish + floor clamp + velocity cap to stop constraint energy gain
  let bellyAdd = 0, chestAdd = 0;
  if (rg.brute) {
    ragBaseBasis(p, 4, 5, 1, 2, _rR, _rU, _rF);
    const fd = clamp(-_rF.y, 0, 1);
    bellyAdd = fd * .18 * rg.S; chestAdd = fd * .11 * rg.S;
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let e = 0; e < _RG_EDGES.length; e++) ragDist(p, w, _RG_EDGES[e][0], _RG_EDGES[e][1], L[e]);
    for (let i = 0; i < _RG_N; i++) {
      const k = i * 3, minY = rg.gY[i] + rg.r[i] + (i === 1 ? bellyAdd : i === 2 ? chestAdd : 0);
      if (p[k + 1] < minY) p[k + 1] = minY;
    }
  }
  ragCollide(rg, false, H, z);     // the polish above can nudge a limb back into a wall: walls have the last word
  const maxStep = 9.5 * _RG_STEP;
  for (let i = 0; i < _RG_N; i++) {
    const k = i * 3, dx = p[k] - q[k], dy = p[k + 1] - q[k + 1], dz = p[k + 2] - q[k + 2];
    const sp = Math.hypot(dx, dy, dz);
    if (sp > maxStep) { const c = maxStep / sp; q[k] = p[k] - dx * c; q[k + 1] = p[k + 1] - dy * c; q[k + 2] = p[k + 2] - dz * c; }
  }
  // Track max & avg velocity for settle freeze
  let maxS = 0, sumS = 0;
  for (let i = 0; i < _RG_N; i++) {
    const k = i * 3, s = Math.hypot(p[k] - q[k], p[k + 1] - q[k + 1], p[k + 2] - q[k + 2]) / _RG_STEP;
    if (s > maxS) maxS = s; sumS += s;
  }
  const avgS = sumS / _RG_N;
  if ((rg.t0 > .55 && maxS < .065 && avgS < .026) || rg.t0 > rg.maxT) {
    rg.calm += _RG_STEP;
    if (rg.calm > .28 || rg.t0 > rg.maxT) {
      rg.frozen = true;
      for (let i = 0; i < _RG_N * 3; i++) q[i] = p[i];
    }
  } else {
    rg.calm = 0;
  }
  // Sync z.pos to pelvis ground so bounding sphere, shadows, culling & audio track the real corpse
  const px = p[0], pz = p[2], gp = ragGroundY(px, pz, p[1], rg.r[0]);
  z.pos.set(px, gp, pz);
}

function ragAlignLimb(bone, qParentW, a, b, p, sideR, upH) {
  const ia = a * 3, ib = b * 3;
  let dx = p[ib] - p[ia], dy = p[ib + 1] - p[ia + 1], dz = p[ib + 2] - p[ia + 2];
  const dl = Math.hypot(dx, dy, dz);
  if (dl < 1e-5) return;
  dx /= dl; dy /= dl; dz /= dl;
  _rA.set(dx, dy, dz);
  if (sideR) {
    // Frame with bone -Y = dir, bone +X ≈ sideR (keeps knee/elbow bend plane clean, zero twist flips)
    const ux = -dx, uy = -dy, uz = -dz;
    let rx = sideR.x, ry = sideR.y, rz = sideR.z;
    const dr = rx * ux + ry * uy + rz * uz;
    rx -= ux * dr; ry -= uy * dr; rz -= uz * dr;
    let rl = Math.hypot(rx, ry, rz);
    if (rl < 1e-4 && upH) {
      rx = upH.x; ry = upH.y; rz = upH.z;
      const d2 = rx * ux + ry * uy + rz * uz;
      rx -= ux * d2; ry -= uy * d2; rz -= uz * d2;
      rl = Math.hypot(rx, ry, rz);
    }
    if (rl > 1e-4) {
      rx /= rl; ry /= rl; rz /= rl;
      const bx = ry * uz - rz * uy, by = rz * ux - rx * uz, bz = rx * uy - ry * ux;
      ragFrame(_rq0, rx, ry, rz, ux, uy, uz, bx, by, bz);
      _rq1.copy(qParentW).invert();
      bone.quaternion.copy(_rq1).multiply(_rq0);
      return;
    }
  }
  _rq1.copy(qParentW).invert();
  _rA.applyQuaternion(_rq1).normalize();
  bone.quaternion.setFromUnitVectors(DOWN, _rA);
}

function ragPose(z, dt, H) {
  const rg = z.rg, R = z.rig, D = R.D, S = z.scale;
  if (!rg || !rg.on) return;
  if (rg.frozen) {
    if (z.sink > 0) {
      R.root.position.set(z.pos.x, z.pos.y - z.sink, z.pos.z);
      R.root.updateMatrixWorld(true);
    }
    return;
  }
  const p = rg.p;
  R.root.position.set(z.pos.x, z.pos.y - z.sink, z.pos.z);
  R.root.rotation.set(0, 0, 0);
  R.root.scale.setScalar(S);
  R.hips.position.set(0, (p[1] - z.pos.y) / S, 0);

  // Pelvis world quaternion from (10,11,0,1)
  ragBaseBasis(p, 10, 11, 0, 1, _rR, _rU, _rF);
  const prx = _rR.x, pry = _rR.y, prz = _rR.z;
  const pfx = _rF.x, pfy = _rF.y, pfz = _rF.z;
  ragFrame(_rqH, prx, pry, prz, _rU.x, _rU.y, _rU.z, -pfx, -pfy, -pfz);
  R.hips.quaternion.copy(_rqH);

  // Chest world quaternion from (4,5,1,2) split smoothly over torso + chest
  ragBaseBasis(p, 4, 5, 1, 2, _rR, _rU, _rF);
  const crx = _rR.x, cry = _rR.y, crz = _rR.z;
  const cfx = _rF.x, cfy = _rF.y, cfz = _rF.z;
  ragFrame(_rqC, crx, cry, crz, _rU.x, _rU.y, _rU.z, -cfx, -cfy, -cfz);
  _rq0.copy(_rqH).invert().multiply(_rqC);
  _rqI.identity().slerp(_rq0, .5);
  R.torso.quaternion.copy(_rqI);
  R.chest.quaternion.copy(_rqI);

  // Head: align +Y to neck->head with gentle limp roll/yaw
  let hx = p[9] - p[6], hy = p[10] - p[7], hz = p[11] - p[8];
  const hl = Math.hypot(hx, hy, hz) || 1;
  _rA.set(hx / hl, hy / hl, hz / hl).applyQuaternion(_rq0.copy(_rqC).invert()).normalize();
  R.head.quaternion.setFromUnitVectors(UP, _rA);
  _rq1.setFromAxisAngle(_rB.set(0, 1, 0), rg.hdYaw);
  _rq2.setFromAxisAngle(_rC.set(0, 0, 1), rg.hdRoll * clamp(rg.t0 * 2.5));
  R.head.quaternion.multiply(_rq1).multiply(_rq2);
  R.head.scale.setScalar(z.headless ? .001 : 1);
  R.jaw.rotation.x = -rg.jaw * .5;

  // Limbs: upper limbs align twist to pelvis/chest right axis blended with hinge plane when bent
  _rD.set(prx, pry, prz); _rE.set(pfx, pfy, pfz);
  ragAlignLimb(R.thL, _rqH, 10, 12, p, _rD, _rE);
  _rq0.copy(_rqH).multiply(R.thL.quaternion);
  ragAlignLimb(R.shL, _rq0, 12, 14, p, null, null);
  R.ftL.rotation.set(rg.ftL, 0, rg.ftRL);

  ragAlignLimb(R.thR, _rqH, 11, 13, p, _rD, _rE);
  _rq0.copy(_rqH).multiply(R.thR.quaternion);
  ragAlignLimb(R.shR, _rq0, 13, 15, p, null, null);
  R.ftR.rotation.set(rg.ftR, 0, rg.ftRR);

  _rD.set(crx, cry, crz); _rE.set(cfx, cfy, cfz);
  ragAlignLimb(R.uaL, _rqC, 4, 6, p, _rD, _rE);
  _rq0.copy(_rqC).multiply(R.uaL.quaternion);
  ragAlignLimb(R.faL, _rq0, 6, 8, p, null, null);
  R.hdL.rotation.set(.18, 0, .14); R.fgL.rotation.z = rg.curlL;

  ragAlignLimb(R.uaR, _rqC, 5, 7, p, _rD, _rE);
  _rq0.copy(_rqC).multiply(R.uaR.quaternion);
  ragAlignLimb(R.faR, _rq0, 7, 9, p, null, null);
  R.hdR.rotation.set(.18, 0, -.14); R.fgR.rotation.z = -rg.curlR;

  R.root.updateMatrixWorld(true);
  z.headW.set(0, .115 * D.head, -.01).applyMatrix4(R.head.matrixWorld);
  z.hipW.setFromMatrixPosition(R.hips.matrixWorld);
  z.chestW.set(0, D.torso * .72 - R.cy, 0).applyMatrix4(R.chest.matrixWorld);
}

function ragUpdate(z, dt, H) {
  z.t += dt;
  if (z.t > 13) z.sink += dt * .25;
  if (z.sink > .8) { z.active = false; return; }
  const rg = z.rg;
  if (rg && rg.on && !rg.frozen) {
    rg.acc = Math.min(rg.acc + Math.min(dt, .05), _RG_STEP * 3);
    while (rg.acc >= _RG_STEP && !rg.frozen) {
      rg.acc -= _RG_STEP;
      ragStep(z, H);
    }
    ragPose(z, dt, H);
    if (!z.pooled && (z.t > .75 || rg.frozen)) {
      z.pooled = true;
      const px = rg.p[3], pz = rg.p[5], py = rg.p[4];
      H.G.blood.add({ x: px, y: ragGroundY(px, pz, py, .12), z: pz }, 0, 1, 0, (1.3 + ((z.i * 37) % 10) * .07) * z.rig.D.g ** .5, undefined, .35);
    }
  } else if (rg && rg.frozen) {
    if (!z.pooled) {
      z.pooled = true;
      const px = rg.p[3], pz = rg.p[5], py = rg.p[4];
      H.G.blood.add({ x: px, y: ragGroundY(px, pz, py, .12), z: pz }, 0, 1, 0, (1.3 + ((z.i * 37) % 10) * .07) * z.rig.D.g ** .5, undefined, .35);
    }
    if (z.sink > 0) ragPose(z, dt, H);
  }
}

function rayCapsule(o, d, a, b, r) {   // closest approach between ray and segment, then back off to the surface
  const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, wx = o.x - a.x, wy = o.y - a.y, wz = o.z - a.z, uu = ux * ux + uy * uy + uz * uz, ud = ux * d.x + uy * d.y + uz * d.z, uw = ux * wx + uy * wy + uz * wz, dw = d.x * wx + d.y * wy + d.z * wz, den = uu - ud * ud; let s = uu < 1e-8 ? 0 : den > 1e-8 ? clamp((uw - ud * dw) / den) : 0; const t = s * ud - dw; if (t < 0) return -1; if (uu > 1e-8) s = clamp((ud * t + uw) / uu); const px = wx + d.x * t - ux * s, py = wy + d.y * t - uy * s, pz = wz + d.z * t - uz * s, d2 = px * px + py * py + pz * pz; return d2 > r * r ? -1 : Math.max(0, t - Math.sqrt(r * r - d2));
}
class Horde {
  constructor(scene, G) {
    this.G = G; this.pool = Array.from({ length: MAXZ }, (_, i) => new Zombie(i)); this.time = 0; this.lastKnown = new V3(); this.alertCd = 0; this.mesh = {};
    this.geo = {}; for (const t in ZT) this.geo[t] = Array.from({ length: VARIANTS[t] }, (_, v) => [0, 1, 2].map(l => buildBody(t, v, l))); this.shape = {}; for (const t in ZT) this.shape[t] = zombieGeo(t) ?? this.geo[t]; this.scene = scene; this.skins = []; this.lodK = 1; this.fr = new THREE.Frustum();
    this.eyes = new THREE.InstancedMesh(SphG(.0125, 6, 5), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), MAXZ * 2); this.eyes.count = 0; this.eyes.setColorAt(0, _c1.set(0xffffff));
    this.pf = new FlowField(); this.nf = [new FlowField(), new FlowField(), new FlowField()]; this.nfN = 0; this.fieldCd = 0; this.pfT = 0; this.fr = 0; this.climbN = 0; this._swM = []; this._swG = [];
  }
  count(f) { let n = 0; for (const z of this.pool) if (z.alive && (!f || f(z))) n++; return n; }
  /** Share or recycle a noise-target flow field; rate-limited so spam cannot stall a frame. */
  fieldFor(p) { let best = null, bd = 49; for (const f of this.nf) { const d = (f.target.x - p.x) ** 2 + (f.target.z - p.z) ** 2; if (f.id && d < bd) { bd = d; best = f; } } if (best) return best; if (this.fieldCd > 0) return null; const f = this.nf.reduce((a, b) => b.age > a.age ? b : a); f.compute(p.x, p.z); f.id = ++this.nfN; this.fieldCd = .22; return f; }
  noise(p, R, kind) { for (const z of this.pool) { if (!z.alive) continue; const d = z.pos.distanceTo(p); if (d < .5) continue; let r = R * z.T.hear * (this.G.atmo.night > .5 ? 1.2 : 1); if (this.G.world.indoors(p) !== this.G.world.indoors(z.pos)) r *= .7; if (d < r) z.hear(p, this, d < r * .6); } }
  spawn(type, p, state) { let z = this.pool.find(q => !q.active); if (!z) { z = this.pool.filter(q => q.dead).sort((a, b) => b.t - a.t)[0]; if (!z) return null; } z.pooled = false; z.spawn(type, p, state); return z; }
  clear() { for (const z of this.pool) { z.active = false; z.dead = false; } for (const f of this.nf) f.id = 0; this.sync(0); }
  update(dt, full = true) {
    this.time += dt; this.fr = (this.fr + 1) | 0; this.alertCd -= dt; this.fieldCd -= dt; for (const f of this.nf) f.age += dt; const P = this.G.player.pos;
    let ch = 0, cl = 0; for (const z of this.pool) if (z.alive) { if (z.state === 'chase') ch++; else if (z.state === 'climb') cl++; } this.climbN = cl;
    if (full && (this.pfT -= dt) <= 0) { this.pfT = .33; if (ch && (Math.abs(this.pf.target.x - P.x) + Math.abs(this.pf.target.z - P.z) > .6 || this.pf.age > 90)) this.pf.compute(P.x, P.z); }
    for (const z of this.pool) if (z.active) z.update(dt, this); this.sync(this.G.atmo.dark);
  }
  /** One SkinnedMesh per zombie slot; geometry (archetype, variant, LOD) and skeleton are swapped in place. */
  meshFor(z) {
    if (!z.mesh) { const m = z.mesh = new THREE.SkinnedMesh(this.shape[z.type][0][2], bodyMat(false)); m.bindMode = 'detached'; m.bind(new THREE.Skeleton(z.rig.bones, z.rig.skeleton().boneInverses.map(x => x.clone())), new THREE.Matrix4()); m.matrixAutoUpdate = false; m.castShadow = m.receiveShadow = true; m.boundingSphere = new THREE.Sphere(new V3(), 1.7); this.scene.add(m); this.skins.push(m); }
    const m = z.mesh; if (z.dirty) { z.dirty = false; const real = dressZombie(m, z), L = z.look, u = m.material.userData.u; const inv = Rig.inv[z.type] || (z.rig.skeleton(), Rig.inv[z.type]); if (inv && m.skeleton) for (let i = 0; i < m.skeleton.boneInverses.length; i++) m.skeleton.boneInverses[i].copy(inv[i]); if (real) return m; u.uSkin.value.set(L.skin).multiplyScalar(L.k); u.uT1.value.set(L.t1).multiplyScalar(L.k * .58); u.uT2.value.set(z.type === 'stalker' ? 0x463c32 : L.t2).multiplyScalar(L.k * .7); u.uHair.value.set(L.hair); u.uStk.value = z.type === 'stalker' ? 1 : 0; { const D = z.rig.D, H = D.head; u.uHS.value = H; u.uEC.value.set(.0315 * H, D.hip + .08 + D.torso + D.neck + .119 * H, (z.type === 'brute' ? -.05 : 0) - .077 * H); u.uBr.value = z.type === 'brute' ? 1 : 0; } u.uSeed.value = L.seed; u.uBlood.value = L.blood; u.uTear.value = L.tear; } return m;
  }
  shadowGeo(on) {
    if (on) {
      this._swM.length = 0; this._swG.length = 0; const C = this.G.cam.position, nearD2 = (4.2 * this.lodK) ** 2;
      for (const z of this.pool) {
        if (!z.active || !z.mesh || !z.mesh.castShadow || !z.mesh.visible) continue;
        const dx = z.pos.x - C.x, dz = z.pos.z - C.z, l = dx * dx + dz * dz < nearD2 ? 1 : 2;
        const g2 = this.shape[z.type][Math.min(z.look.v, this.shape[z.type].length - 1)][l];
        if (z.mesh.geometry !== g2) { this._swM.push(z.mesh); this._swG.push(z.mesh.geometry); z.mesh.geometry = g2; }
      }
    } else {
      for (let i = 0; i < this._swM.length; i++) this._swM[i].geometry = this._swG[i];
      this._swM.length = 0; this._swG.length = 0;
    }
  }
  sync(dark) {
    const C = this.G.cam.position, fwd = this.G.cam.getWorldDirection(_v4); for (const m of this.skins) m.visible = false;
    const nearD = 4.2 * this.lodK, midD = 11.5 * this.lodK; let lod0N = 0;
    for (const z of this.pool) {
      if (!z.active) continue; const m = this.meshFor(z), dx = z.pos.x - C.x, dy = z.pos.y + 1 - C.y, dz = z.pos.z - C.z, d2 = dx * dx + dy * dy + dz * dz, d = Math.sqrt(d2);
      const inF = d < 3 || (dx * fwd.x + dy * fwd.y + dz * fwd.z) / (d || 1) > .25;
      let lod = 2;
      if (inF && d < nearD && lod0N < 6) { lod = 0; lod0N++; }
      else if (inF && d < midD) lod = 1;
      m.visible = true; m.geometry = this.shape[z.type][Math.min(z.look.v, this.shape[z.type].length - 1)][lod];
      m.boundingSphere.center.set(z.pos.x, z.pos.y + 1, z.pos.z); m.boundingSphere.radius = 1.7 * Math.max(1, z.h / 1.75);
      m.castShadow = d < 15; const u = m.material.userData.u; u.uStump.value = z.headless ? 1 : 0;
    }
  }
  /** Nearest zombie along a ray. */
  ray(o, d, max, not) { let b = null; for (const z of this.pool) { if (!z.alive || (not && not.has(z))) continue; const cx = z.pos.x - o.x, cy = z.pos.y + z.h / 2 - o.y, cz = z.pos.z - o.z, t = cx * d.x + cy * d.y + cz * d.z; if (t < -2 || t > max + 2 || cx * cx + cy * cy + cz * cz - t * t > 3.2) continue; const h = z.ray(o, d, b ? b.t : max); if (h) b = { t: h.t, part: h.part, z }; } return b; }
}
/** Population control + the nightly horde event. All timers are simulation time. */
class Director {
  constructor(G) { this.G = G; this.reset(); }
  reset() { this.cd = 0; this.wave = []; this.events = {}; this.howl = 34; this.waveCd = 0; }
  spot(min, max) { const G = this.G, P = G.player.pos, O = G.world.open; for (let i = 0; i < 24; i++) { const p = pick(O), d = Math.hypot(p.x - P.x, p.z - P.z); if (d < min || d > max || inSafe(p, 6)) continue; _v3.set(p.x, 1.5, p.z); if (d < 52 && Physics.los(G.cam.position, _v3)) { _v4.subVectors(_v3, G.cam.position).normalize(); if (G.cam.getWorldDirection(_v2).dot(_v4) > .35 || d < 30) continue; } if (G.horde.count(z => z.pos.distanceToSquared(p) < 1.4)) continue; return p; } return null; }
  type(n) { const H = this.G.horde, N = this.G.nightNo, r = rand(), st = H.count(z => z.type === 'stalker'), br = H.count(z => z.type === 'brute'); if (n > .5) { if (r < .14 + N * .015 && st < Math.min(5, 1 + N)) return 'stalker'; if (r < .23 + N * .02 && br < Math.min(4, 1 + (N >> 1))) return 'brute'; return r < .58 ? 'runner' : 'shambler'; } if (N > 0 && r < .02 + N * .015 && br < 1) return 'brute'; return r < (this.G.phase === 'dusk' ? .34 : .16) ? 'runner' : 'shambler'; }
  update(dt) {
    const G = this.G, H = G.horde, n = G.atmo.night, N = G.nightNo, cap = G.story.final ? 10 : Math.min(33, Math.round(lerp(G.phase === 'dusk' ? 18 : 12, 22 + N * 2, n))); this.cd -= dt;
    if (this.cd <= 0) { this.cd = n > .5 ? .8 : 1.5; const alive = H.count(); if (alive < cap) { const p = this.spot(26, 64); if (p) H.spawn(this.type(n), p, rand() < .5 ? 'idle' : 'wander'); } for (const z of H.pool) if (z.alive && z.state !== 'chase' && z.state !== 'seek' && z.pos.distanceTo(G.player.pos) > 78) { z.active = false; break; } }
    if (n < .4 && G.phase !== 'dusk') for (const z of H.pool) if (z.alive && z.type === 'stalker') { z.burn += dt; if (z.burn > .4) { z.burn = 0; z.hurt(H, 24, { burn: 1 }); } }     // dawn burns the night hunters
    // the horde: assembled out of sight, then loosed at the last place anything saw or heard you
    if (G.phase === 'night' && !G.story.final) { const f = (G.time - CYCLE.day - CYCLE.dusk) / CYCLE.night; for (const [k, at] of [['a', .24], ['b', .68]]) if (!this.events[k + N] && f > at && (k === 'a' || N > 1)) { this.events[k + N] = true; this.horde(16 + Math.min(12, N * 3)); } }
    if (this.wave.length && (this.waveCd -= dt) <= 0) { this.waveCd = .09; const w = this.wave.shift(); if (H.count() < 40) { const z = H.spawn(w.type, w.p, 'wander'); if (z) { const f = H.fieldFor(w.goal); if (f) { z.field = f; z.fid = f.id; z.goal.copy(f.target); z.state = 'seek'; z.t = 45; } else if (!w.re) { w.re = 1; z.active = false; this.wave.push(w); } } } }
    if ((this.howl -= dt) <= 0) { this.howl = rand(48, 110); if (G.atmo.dark > .4 && !(G.fear.reliefT > 0)) { const a = rand(TAU), P = G.player.pos; G.audio.howl(_v1.set(P.x + Math.cos(a) * 60, 6, P.z + Math.sin(a) * 60).clone()); } }
  }
  horde(n) { const G = this.G, P = G.player.pos; const goal = (G.lastNoise.t > G.runTime - 25 ? G.lastNoise.p : P).clone(); let c = null; for (let i = 0; i < 40 && !c; i++) { const p = pick(G.world.open), d = Math.hypot(p.x - P.x, p.z - P.z); if (d > 42 && d < 80) c = p; } if (!c) return; const near = G.world.open.slice().sort((a, b) => a.distanceToSquared(c) - b.distanceToSquared(c)).filter(p => p.distanceTo(P) > 30).slice(0, Math.max(8, n >> 1)); for (let i = 0; i < n; i++) { const p = near[i % near.length].clone(); p.x += rand(-.4, .4); p.z += rand(-.4, .4); this.wave.push({ type: rand() < .45 ? 'runner' : i === 3 && G.nightNo > 1 ? 'brute' : 'shambler', p, goal }); } G.audio.sting(); G.audio.howl(c.clone().setY(3)); const b = Math.atan2(c.x - P.x, -(c.z - P.z)), dir = ['NORTH', 'NORTH-EAST', 'EAST', 'SOUTH-EAST', 'SOUTH', 'SOUTH-WEST', 'WEST', 'NORTH-WEST'][(Math.round(b / (PI / 4)) + 8) % 8]; G.hud.banner('HORDE', `They are coming from the ${dir.toLowerCase()}`, 4, 'r'); G.hordeDir = c.clone(); }
}


export { Director, Horde, MAXZ, ZT, Zombie, kin, legs, playerGait, playerStride, spr, walkLegs };
