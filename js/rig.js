import * as THREE from 'three';
import { BONES, BRUTE_HAND } from './bodies.js';
import { DOWN, _q1, _q2, _v1, _v2, _v3, _v4, clamp, lerp } from './core.js';

/* ============================================================================
   12. CHARACTER RIG — bone hierarchy and analytic two-bone IK
   Convention: characters face local −Z; positive X rotation swings a limb forward.
   ========================================================================== */
const hash3 = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
const lump = (x, y, z) => { const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), f = (t) => t * t * (3 - 2 * t), a = f(x - i), b = f(y - j), c = f(z - k); return lerp(lerp(lerp(hash3(i, j, k), hash3(i + 1, j, k), a), lerp(hash3(i, j + 1, k), hash3(i + 1, j + 1, k), a), b), lerp(lerp(hash3(i, j, k + 1), hash3(i + 1, j, k + 1), a), lerp(hash3(i, j + 1, k + 1), hash3(i + 1, j + 1, k + 1), a), b), c); };
/** Body proportions per archetype (metres). */
const DIMS = {
  player:   { hip: .955, torso: .52, sh: .19, ua: .30, fa: .27, th: .41, shin: .42, g: 1.02, head: 1.0, neck: .07 },
  shambler: { hip: .925, torso: .50, sh: .182, ua: .30, fa: .28, th: .42, shin: .435, g: 1, head: 1.0, neck: .055 },
  runner:   { hip: .925, torso: .49, sh: .17, ua: .31, fa: .30, th: .425, shin: .43, g: .82, head: .98, neck: .07 },
  brute:    { hip: 1.02, torso: .63, sh: .272, ua: .355, fa: .325, th: .455, shin: .465, g: 1.35, head: 1.2, neck: .06 },
  stalker:  { hip: 1.12, torso: .60, sh: .205, ua: .42, fa: .43, th: .54, shin: .54, g: .66, head: 1.0, neck: .115 },
};
class Rig {
  constructor(type) { this.bones = BONES.map(k => { const b = this[k] = new THREE.Bone(); b.name = k; return b; }); this.root = new THREE.Object3D(); this.root.add(this.hips); this.hips.add(this.torso, this.thL, this.thR); this.torso.add(this.chest); this.chest.add(this.head, this.uaL, this.uaR, this.pack); this.head.add(this.jaw); for (const s of ['L', 'R']) { this['ua' + s].add(this['fa' + s]); this['fa' + s].add(this['hd' + s]); this['hd' + s].add(this['fg' + s]); this['th' + s].add(this['sh' + s]); this['sh' + s].add(this['ft' + s]); } this.skel = {}; this.setType(type); }
  setType(t) { const D = this.D = DIMS[t], g = D.g, w = t === 'brute', cy = this.cy = t === 'player' ? 0 : D.torso * .42; this.type = t; this.hips.position.set(0, D.hip, 0); this.torso.position.set(0, .08, 0); this.chest.position.set(0, cy, 0); this.head.position.set(0, D.torso + D.neck - cy, w ? -.05 : 0); this.jaw.position.set(0, .018, 0); this.pack.position.set(0, .47, .115); const hs = w ? BRUTE_HAND : t === 'stalker' ? 1.18 : 1; for (const [q, s] of [['L', -1], ['R', 1]]) { this['ua' + q].position.set(s * (D.sh + .012), D.torso - (w ? .07 : .055) - cy, .012); if (t === 'shambler' || t === 'runner') this['ua' + q].position.y += s < 0 ? -.020 : .002; this['fa' + q].position.set(0, -D.ua, 0); this['hd' + q].position.set(0, -D.fa, 0); this['fg' + q].position.set(0, -.086 * hs, 0); this['th' + q].position.set(s * .088 * (w ? 1.6 : Math.max(.85, g)), -.05, 0); this['sh' + q].position.set(0, -D.th, 0); this['ft' + q].position.set(0, -D.shin, 0); } }
  rest() { for (const b of this.bones) { b.rotation.set(0, 0, 0); b.scale.set(1, 1, 1); } }
  /** Arms out, legs slightly apart: the pose bodies are sculpted and bound in. */
  bindPose() { this.rest(); this.root.position.set(0, 0, 0); this.root.rotation.set(0, 0, 0); this.root.scale.set(1, 1, 1); this.hips.position.set(0, this.D.hip, 0); this.uaL.rotation.z = -.5; this.uaR.rotation.z = .5; this.thL.rotation.z = -.2; this.thR.rotation.z = .2; this.root.updateMatrixWorld(true); }
  /** Skeleton for the current archetype; inverse bind matrices are computed once per type. */
  skeleton() { if (!this.skel[this.type]) { if (!Rig.inv[this.type]) { const r = new Rig(this.type); r.bindPose(); Rig.inv[this.type] = r.bones.map(b => b.matrixWorld.clone().invert()); } this.skel[this.type] = new THREE.Skeleton(this.bones, Rig.inv[this.type].map(m => m.clone())); } return this.skel[this.type]; }
  /** Spread the authored trunk rotation over two vertebral joints so the spine curves instead of hinging. */
  curve() { if (!this.cy) return; const t = this.torso.rotation, c = this.chest.rotation; c.set(t.x * .5, t.y * .5, t.z * .5); t.set(t.x * .5, t.y * .5, t.z * .5); }
}
Rig.inv = {};
/** Two-bone IK: reach `t` (torso space) with upper arm `u` + forearm `f`, elbow biased toward `pole`. */
function armIK(u, f, L1, L2, t, pole) {
  const v = _v1.subVectors(t, u.position), d = clamp(v.length(), .06, (L1 + L2) * .995); v.normalize(); const a = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1)), ax = _v2.crossVectors(v, pole).normalize(), ud = _v3.copy(v).applyAxisAngle(ax, a); u.quaternion.setFromUnitVectors(DOWN, ud); const fd = _v4.copy(v).multiplyScalar(d).addScaledVector(ud, -L1).normalize(); _q1.copy(u.quaternion).invert(); f.quaternion.copy(_q1).multiply(_q2.setFromUnitVectors(DOWN, fd));
}


export { DIMS, Rig, armIK, hash3, lump };
