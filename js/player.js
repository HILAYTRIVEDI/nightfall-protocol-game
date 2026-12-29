import * as THREE from 'three';
import { buildBody } from './bodies.js';
import { PI, TAU, V3, _v1, _v4, angDiff, clamp, damp, lerp, rand, sstep } from './core.js';
import { kin, playerGait, playerStride, spr, walkLegs } from './horde.js';
import { M, bodyMat } from './materials.js';
import { Physics } from './physics.js';
import { Rig, armIK } from './rig.js';
import { ORDER, WPN, gunParts } from './weapons.js';
import { inSafe } from './world.js';

/* ============================================================================
   15. PLAYER — movement, vaulting, weapon handling, third-person animation
   ========================================================================== */
class Player {
  constructor(scene, G) {
    this.G = G; this.pos = new V3(); this.vel = new V3(); this.r = .34; this.h = 1.75; this.rig = new Rig('player'); const mk = (o, g, t, m = M.pBody) => { let G2 = g; if (t !== undefined) { G2 = g.clone(); const c = G2.attributes.color, k = new THREE.Color(t); for (let i = 0; i < c.count; i++) c.setXYZ(i, c.getX(i) * k.r, c.getY(i) * k.g, c.getZ(i) * k.b); } const x = new THREE.Mesh(G2, m); x.castShadow = x.receiveShadow = true; x.renderOrder = 6.5; o.add(x); return x; }, R = this.rig;
    const bm = bodyMat(true), bu = bm.userData.u; bu.uSkin.value.set(0xa07c62); bu.uT1.value.set(0x3f4a38); bu.uT2.value.set(0x33363a); bu.uTear.value = .05; bu.uBlood.value = .1; const sm = this.body = new THREE.SkinnedMesh(buildBody('player', 0, 0), bm); sm.bindMode = 'detached'; sm.bind(R.skeleton(), new THREE.Matrix4()); sm.matrixAutoUpdate = false; sm.frustumCulled = false; sm.castShadow = sm.receiveShadow = true; sm.renderOrder = 6.5; scene.add(sm); Object.defineProperty(R.root, 'visible', { get: () => sm.visible, set: (v) => { sm.visible = v; R.torso.visible = v; } });
    this.lens = new THREE.Mesh(new THREE.CircleGeometry(.022, 14), new THREE.MeshBasicMaterial({ color: 0xffffff })); this.lens.position.set(-.152, .5, -.187); this.lens.rotation.y = PI; R.torso.add(this.lens);
    this.gp = gunParts(); this.tw = {}; for (const k of ORDER) { const g = this.tw[k] = new THREE.Group(); for (const q in this.gp[k]) mk(g, this.gp[k][q], undefined, M['p_' + this.gp[k][q].userData.mt]); g.rotation.order = 'YXZ'; R.torso.add(g); } scene.add(R.root);
    this.eye = new V3(); this.aimP = new V3(); this.muz = new V3(); this.hR = new V3(); this.hL = new V3(); this.vf = new V3(); this.vt = new V3(); this.hands = new V3(); this.feet = [0, 1].map(() => ({ p: new V3(), a: new V3(), on: false, u: 1, yaw: 0 })); this.sp = {}; this.pk = { on: false, c: [[0, 0], [0, 0], [0, 0], [0, 0]] }; this.reset();
  }
  reset() {
    this.pos.set(16, .2, 20); this.vel.set(0, 0, 0); this.grounded = true; this.landed = 0; this.yaw = PI / 2; this.pitch = -.02; this.alive = true; this.health = 100; this.stamina = 100; this.stamCd = 0; this.winded = false; this.battery = 85; this.lightOn = false; this.lightV = 0; this.med = 1; this.flare = 2; this.scrap = 1; this.parts = 0; this.dmgMul = 1; this.ladder = null; this.ladCd = 0; this.mag = { pistol: 12, shotgun: 5 }; this.res = { pistol: 18, shotgun: 4 }; this.weapon = 'pipe'; this.next = null; this.equipT = .35; this.act = null; this.fireT = 9; this.fireCd = 0; this.ads = 0; this.adsHeld = false; this.crouch = false; this.crouchT = 0; this.speed = 0; this.sprinting = false; this.bobT = 0; this.bobA = 0; this.stepD = 0; this.landDip = 0; this.vaultT = 0; this.vaultD = 0; this.swingSide = 1; this.trigger = false; this.lookDX = this.lookDY = 0; this.time = 0; this.recoilP = 0; this.recoilY = 0; this.bloom = 0; this.hurtT = 0; this.reloadOpen = 0; this.wasEmpty = false; this.deadT = 0; this.aimT = 0; this.legYaw = 0; this.gait = 0; this.hitSet = new Set(); this.jumpBuf = 0; this.coyote = 0; this.queued = false; this.reviving = 0; this.roll = 0; for (const f of this.feet) f.on = false; this.sp = {}; this.K = null; this.legQ = null; this.pk.on = false; this.dp = this.dv = this.drop = this.mk = this.hy = 0; this.dFs = 1; this.strS = 0; this.still = true; this.visY = 99;
  }
  get fwd() { return _v4.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }
  look(dx, dy) { if (!this.alive) return; const s = .00215 * lerp(1, .55, this.ads); this.yaw -= dx * s; this.pitch = clamp(this.pitch - dy * s, -1.42, 1.38); this.lookDX += dx; this.lookDY += dy; }
  damage(d, from, knock) { const G = this.G; if (!this.alive || G.state !== 'PLAYING') return; this.health -= d; this.hurtT = 1; G.shake(.25 + d * .014); const a = Math.atan2(from.x - this.pos.x, -(from.z - this.pos.z)); G.hud.arc(a, d); const x = this.pos.x - from.x, z = this.pos.z - from.z, l = Math.hypot(x, z) || 1; this.vel.x += x / l * knock; this.vel.z += z / l * knock; this.roll += rand(-.09, .09); G.audio.grunt(.6); if (this.act && this.act.k === 'use') this.act = null; if (this.health <= 0) { this.health = 0; this.alive = false; this.act = null; G.gameOver(); } }
  spend(s) { this.stamina = Math.max(0, this.stamina - s); this.stamCd = .75; if (this.stamina < 2) this.winded = true; }
  switchTo(w) { if (w === this.weapon || !this.alive || (this.act && (this.act.k === 'swing' && this.act.t < .55))) return; this.next = w; this.weapon = w; this.equipT = .32; this.act = null; this.fireT = 9; this.reloadOpen = 0; this.G.audio.cloth(); this.G.audio.click(null, .12, 1200, .25); }
  /* ---- actions ---- */
  attack(pressed) {
    const G = this.G, W = WPN[this.weapon]; if (this.vaultT > 0 || this.equipT > .06) return;
    if (W.melee) { if (this.act) { if (pressed && this.act.k === 'swing' && this.act.t > .35) this.queued = true; return; } if (this.stamina < 6) { if (pressed) G.hud.pulse('s'); return; } const slow = this.stamina < 25 ? 1.35 : 1; this.act = { k: 'swing', t: 0, d: (W.wind + W.swing + W.rec) * slow, slow, hit: false, wh: false }; this.swingSide = this.time - (this.lastSwing || -9) < 1.3 ? -this.swingSide : 1; this.lastSwing = this.time; this.spend(W.stam); return; }
    if (this.fireCd > 0) return; if (this.act && this.act.k === 'reload') { if (this.weapon === 'shotgun' && this.mag.shotgun > 0) { this.act = null; } else return; } if (this.act) return;
    if (this.mag[this.weapon] <= 0) { if (pressed) { G.audio.dry(); if (this.res[this.weapon] > 0) this.reload(); else G.hud.say('No rounds left', 'r'); } return; } if (!pressed && this.weapon !== 'shotgun') return;
    this.mag[this.weapon]--; this.fireCd = W.rate; this.fireT = 0; this.shoot(W);
  }
  shoot(W) {
    const G = this.G, sg = this.weapon === 'shotgun', o = G.rayOrigin(new V3()), d = G.cam.getWorldDirection(new V3()), rt = _v1.set(1, 0, 0).applyQuaternion(G.cam.quaternion).clone(), up = _v1.set(0, 1, 0).applyQuaternion(G.cam.quaternion).clone(), sp = lerp(W.spread, W.ads, this.ads) * (1 + this.bloom * 1.6 + (this.speed > 3.4 ? 1 : 0)) + (this.grounded ? 0 : .03), M1 = this.muzzle(new V3()); const kills = new Map(); let any = 0, head = false;
    for (let i = 0; i < W.pellets; i++) {
      const a = rand(TAU), q = (sg && i === 0 ? 0 : Math.sqrt(rand())) * sp, dir = d.clone().addScaledVector(rt, Math.cos(a) * q).addScaledVector(up, Math.sin(a) * q).normalize(); const w = Physics.ray(o.x, o.y, o.z, dir.x, dir.y, dir.z, 90), wt = w ? w.t : 90, wi = w ? { nx: w.nx, ny: w.ny, nz: w.nz, c: w.c } : null, h = G.horde.ray(o, dir, wt); const end = o.clone().addScaledVector(dir, h ? h.t : wt);
      // muzzle obstruction: something solid between the gun and the aim point takes the round instead
      const md = end.clone().sub(M1), ml = md.length(); md.normalize(); const ob = ml > .6 ? Physics.ray(M1.x, M1.y, M1.z, md.x, md.y, md.z, ml - .35) : null; if (ob) { const e = M1.clone().addScaledVector(md, ob.t); G.impact(e, ob.nx, ob.ny, ob.nz, ob.c, i < 4); continue; }
      if (h) { const fall = sg ? clamp(1.35 - h.t / 17, .15, 1.15) : clamp(1.2 - h.t / 70, .5, 1), dm = W.dmg * (this.dmgMul || 1) * fall * (h.part === 'head' ? (sg ? 2.2 : 3.1) : h.part === 'torso' ? 1 : .62); const k = kills.get(h.z) || { d: 0, head: 0, n: 0, dir, t: h.t, p: end }; k.d += dm; k.n++; if (h.part === 'head') { k.head++; } kills.set(h.z, k); any++; G.bloodHit(end, dir, sg ? 4 : 10, h.part === 'head' ? 1.3 : 1); if (i < 3) G.splatter(end, dir); }
      else if (wi) G.impact(end, wi.nx, wi.ny, wi.nz, wi.c, i < 4); if (i < 3 || !sg) G.tracer(M1, end);
    }
    for (const [z, k] of kills) { const hd = k.head > (sg ? 1 : 0); head = head || hd; const cl = sg ? clamp(1.4 - k.t / 9, 0, 1) : 1; const dead = z.hurt(G.horde, k.d, { dir: k.dir, knock: sg ? k.n * W.knock * cl : W.knock, head: hd, pop: hd && (sg && k.t < 9), gun: 1 }); if (!dead && sg && k.t < 7 && z.type !== 'brute') z.stagger = .9; G.hud.hit(dead ? 2 : hd ? 1 : 0); } if (any) G.audio.flesh(o.clone().addScaledVector(d, 3));
    sg ? G.audio.shotgun(M1) : G.audio.pistol(M1); if (sg) G.later(.26, () => { if (this.weapon === 'shotgun') { G.audio.pump(); this.eject(1); } }); else this.eject(0);
    this.recoilP += W.kick * (this.ads > .5 ? .75 : 1); this.recoilY += rand(-.4, .4) * W.kick; this.bloom = Math.min(1.5, this.bloom + (sg ? .9 : .42)); G.vm.kick = sg ? .15 : .055; G.vm.kickR = sg ? .24 : .13; G.shake(sg ? .46 : .15); for (let i = 0; i < (sg ? 5 : 3); i++) G.later(.05 + i * .09, () => { const q = this.muzzle(new V3()); G.smoke.emit(q.x, q.y, q.z, rand(-.08, .08), rand(.25, .45), rand(-.08, .08), .5, .49, .47, .1, rand(.7, 1.2), .03, .26, -.05, .8); }); G.flashMuzzle(M1, d, sg); G.noise(this.pos, W.noise, 'gun'); this.aimT = 1.8;
  }
  eject(sh) { const G = this.G, r = _v1.set(1, 0, 0).applyQuaternion(G.cam.quaternion).clone(), m = this.muzzle(new V3()), f = this.fwd; m.x -= f.x * (sh ? .45 : .12); m.z -= f.z * (sh ? .45 : .12); G.casings.eject(m, new V3(r.x * rand(1.3, 2.2) + this.vel.x, rand(1.4, 2.4), r.z * rand(1.3, 2.2) + this.vel.z), sh); }
  /** World-space muzzle for whichever representation is on screen. */
  muzzle(o) { const G = this.G; if (G.camT > .5) { const t = this.tw[this.weapon]; t.updateWorldMatrix(true, false); return o.set(0, .055, this.weapon === 'shotgun' ? -.66 : -.16).applyMatrix4(t.matrixWorld); } const a = this.ads, s = this.weapon === 'shotgun'; return o.set(lerp(.15, 0, a), lerp(-.13, -.03, a), s ? -.85 : -.55).multiplyScalar(s ? .75 : .8).applyMatrix4(G.cam.matrixWorld); }
  reload() { const w = this.weapon, W = WPN[w]; if (W.melee || this.act || this.vaultT > 0 || this.mag[w] >= W.mag) return; if (this.res[w] <= 0) { this.G.hud.say('No spare ammunition', 'r'); return; } this.wasEmpty = this.mag[w] === 0; this.act = { k: 'reload', t: 0, d: W.reload, s: 0 }; if (w === 'pistol') this.G.audio.mag(0); this.G.audio.cloth(); }
  useMed() { if (this.act || !this.alive) return; if (this.med <= 0) return this.G.hud.say('No medkits', 'r'); if (this.health > 96) return this.G.hud.say('Health is full'); this.act = { k: 'use', t: 0, d: 1.35 }; this.G.audio.heal(); }
  throwFlare() { const G = this.G; if (!this.alive || this.vaultT > 0) return; if (this.flare <= 0) return G.hud.say('No flares left', 'r'); if (G.throwFlare()) { this.flare--; G.hud.say(`Flare thrown, ${this.flare} left`); } }
  meleeHit() {
    const G = this.G, W = WPN.pipe, o = this.eye, d = G.cam.getWorldDirection(new V3()), RNG = 2.25, dir = new V3(); const from = G.rayOrigin(new V3()), ext = from.distanceTo(o), direct = G.horde.ray(from, d, RNG + ext + .3), L = [];
    for (const z of G.horde.pool) { if (!z.alive) continue; dir.set(z.pos.x - this.pos.x, 0, z.pos.z - this.pos.z); const l = dir.length(); if (l > RNG + z.r || Math.abs(z.pos.y - this.pos.y) > 1.9) continue; dir.normalize(); const f = this.fwd, dot = dir.x * f.x + dir.z * f.z; if (dot < .55 && !(l < .9 && dot > .1)) continue; if (!Physics.los(o, _v1.set(z.pos.x, z.pos.y + z.h * .7, z.pos.z))) continue; L.push({ z, s: (direct && direct.z === z ? -10 : 0) + l - dot * 2 }); }
    L.sort((a, b) => a.s - b.s); let n = 0; for (const { z } of L.slice(0, 3)) { const aimed = direct && direct.z === z, hd = aimed && direct.part === 'head', side = this.swingSide, f = this.fwd.clone(), kd = new V3(f.x + -f.z * -side * .55, 0, f.z + f.x * -side * .55).normalize(); const p = aimed ? from.clone().addScaledVector(d, direct.t) : _v1.copy(z.chestW).clone(); const dm = W.dmg * (this.dmgMul || 1) * (n ? .6 : 1) * (hd ? 1.9 : 1) * (this.stamina < 12 ? .7 : 1) * rand(.9, 1.12), dead = z.hurt(G.horde, dm, { dir: kd, knock: 4.2, head: hd, pop: hd && rand() < .45, melee: 1 }); G.bloodHit(p, kd, 16, 1.2); G.splatter(p, kd); G.audio.thud(p, true, hd); G.hud.hit(dead ? 2 : hd ? 1 : 0); n++; }
    if (n) { G.hitstop(.075 + n * .012); G.shake(.3); G.noise(this.pos, W.noise, 'melee'); return; }
    const w = Physics.ray(o.x, o.y, o.z, d.x, d.y, d.z, 1.75); if (w) { const p = o.clone().addScaledVector(d, w.t); if (w.c && w.c.door && !w.c.door.broken) G.bashDoor(w.c.door, 34, this.pos); G.impact(p, w.nx, w.ny, w.nz, w.c, true, true); G.audio.clang(p); G.hitstop(.05); G.shake(.22); G.noise(this.pos, 16, 'melee'); }
  }
  /** Keyframed pipe pose: [x,y,z,rx,ry,rz] in view space. */
  swingPose() {
    const I = [.20, -.265, -.52, -.50, -.15, -.40], A = this.act; if (!A || A.k !== 'swing') return I; const W = WPN.pipe, t = A.t / A.slow, wd = [.33, -.1, -.4, .42, -.35, -.95], hit = [.0, -.17, -.6, -1.05, .3, .55], end = [-.24, -.33, -.48, -1.35, .7, 1.25], mix = (a, b, k) => a.map((v, i) => lerp(v, b[i], k)); if (t < W.wind) return mix(I, wd, 1 - Math.pow(1 - t / W.wind, 2.4)); const s = (t - W.wind) / W.swing; if (s < .45) return mix(wd, hit, Math.pow(s / .45, 1.6)); if (s < 1) return mix(hit, end, (s - .45) / .55); return mix(end, I, sstep(0, 1, (t - W.wind - W.swing) / W.rec));
  }
  /** Look for a climbable edge ahead; begins a vault (thin) or mantle (deep). */
  tryVault(dx, dz, maxH) {
    const p = this.pos, feet = p.y; for (const d of [.42, .62, .85, 1.05]) {
      const x = p.x + dx * d, z = p.z + dz * d; let top = -1, bad = false; for (const c of Physics.query(x, z, .1)) { if (Physics.dist2(c, x, z) > .01) continue; if (c.y1 > feet + .42 && c.y1 <= feet + maxH && !c.novault) top = Math.max(top, c.y1); else if (c.y1 > feet + maxH && c.y0 < feet + maxH) bad = c; } if (top < 0) { if (bad && bad.y0 < feet + 1) return false; continue; } if (bad && bad.y0 < top + .95) return false; if (!Physics.free(p.x, p.z, .2, feet + 1.2, top + 1.1)) return false;
      const rise = top - feet; if (rise < 1.5) for (let e = d + .4; e < d + 2.3; e += .2) { const qx = p.x + dx * e, qz = p.z + dz * e, s = Physics.support(qx, qz, .22, top + .05, 0); if (s > top - .35) continue; if (Physics.free(qx, qz, this.r * .92, s + .3, s + 1.65)) { let clear = true; for (let k = d; k < e; k += .25) if (!Physics.free(p.x + dx * k, p.z + dz * k, .12, top + .06, top + .95)) clear = false; if (!clear) break; return this.vault(qx, s, qz, top, .42 + rise * .16 + (e - d) * .06, true); } }
      const mx = p.x + dx * (d + .36), mz = p.z + dz * (d + .36); if (Physics.free(mx, mz, .24, top + .06, top + 1.6)) return this.vault(mx, top, mz, top, .34 + rise * .26, false); return false;
    } return false;
  }
  vault(x, y, z, top, d, over) { if (this.stamina < 4) return false; this.vf.copy(this.pos); this.vt.set(x, y, z); this.vTop = top; this.vaultT = 1e-4; this.vaultD = d; this.vOver = over; this.spend(7); this.act = this.act && this.act.k === 'reload' ? null : this.act; this.G.audio.cloth(); this.G.audio.grunt(.22); this.G.noise(this.pos, 7, 'step'); return true; }
  /* ---- per-frame ---- */
  update(dt, I) {
    const G = this.G; this.time += dt; this.fireT += dt; this.fireCd -= dt; this.equipT = Math.max(0, this.equipT - dt); this.hurtT = Math.max(0, this.hurtT - dt * 1.8); this.bloom = damp(this.bloom, 0, 4.5, dt); this.roll = damp(this.roll, 0, 5, dt); this.landDip = damp(this.landDip, 0, 9, dt); this.aimT = Math.max(0, this.aimT - dt); this.jumpBuf -= dt; this.coyote = this.grounded ? .1 : this.coyote - dt;
    const rp = this.recoilP * Math.min(1, dt * 16); this.pitch = clamp(this.pitch + rp, -1.42, 1.38); this.recoilP -= rp; this.yaw += this.recoilY * Math.min(1, dt * 16); this.recoilY *= Math.max(0, 1 - dt * 16);
    const gun = !WPN[this.weapon].melee; this.ads = damp(this.ads, I.aim && gun && !this.vaultT && !(this.act && this.act.k === 'reload') && this.alive ? 1 : I.aim && !gun ? .35 : 0, 13, dt); if (I.aim) this.aimT = Math.max(this.aimT, .3);
    // stance
    const wantC = I.crouch; if (this.crouch && !wantC) { if (Physics.free(this.pos.x, this.pos.z, this.r * .9, this.pos.y + .5, this.pos.y + 1.75)) this.crouch = false; } else this.crouch = wantC; this.crouchT = damp(this.crouchT, this.crouch ? 1 : 0, 10, dt); this.h = this.crouch ? 1.12 : 1.75;
    if (this.vaultT > 0) { this.vaultT = Math.min(1, this.vaultT + dt / this.vaultD); const k = this.vaultT, a = sstep(0, .55, k), b = sstep(.22, 1, k), py = this.vOver ? (k < .55 ? lerp(this.vf.y, this.vTop + .06, a) : lerp(this.vTop + .06, this.vt.y, sstep(.62, 1, k))) : lerp(this.vf.y, this.vt.y, a); this.pos.set(lerp(this.vf.x, this.vt.x, b), py, lerp(this.vf.z, this.vt.z, b)); if (k >= 1) { this.vaultT = 0; this.vel.multiplyScalar(0).addScaledVector(this.fwd, this.sprinting ? 3.8 : 1.4); this.grounded = true; this.landDip = .5; G.audio.step(this.pos, 1, '', true); } this.speed = 2; this.stamina = Math.max(0, this.stamina); this.updAct(dt, I); this.eyePos(); return; }
    // Parkour ladder climbing: walk into or jump onto any ladder, W/S to climb, Space to leap off
    this.ladCd = Math.max(0, (this.ladCd || 0) - dt);
    if (this.ladder) {
      const L = this.ladder, climbDir = (I.fwd ? 1 : 0) - (I.back ? 1 : 0);
      this.vel.set(0, 0, 0); this.grounded = false;
      this.pos.x = damp(this.pos.x, L.x + L.nx * .30, 14, dt);
      this.pos.z = damp(this.pos.z, L.z + L.nz * .30, 14, dt);
      this.pos.y += climbDir * (I.sprint ? 3.4 : 2.55) * dt;
      if (Math.abs(climbDir) > 0 && ((this.ladStep = (this.ladStep || 0) + dt) > .34)) { this.ladStep = 0; G.audio.step(this.pos, 1, 'metal', true); }
      if (I.jump) {
        I.jump = false; this.ladder = null; this.ladCd = .38;
        this.vel.set(this.fwd.x * 3.8 + L.nx * 2.2, 5.2, this.fwd.z * 3.8 + L.nz * 2.2);
        G.audio.cloth(); G.audio.grunt(.18);
      } else if (this.pos.y >= L.y1 - .15) {
        // Auto-mantle cleanly over the parapet onto the rooftop
        this.ladder = null; this.ladCd = .45;
        this.vault(L.x - L.nx * .75, L.y1 + .05, L.z - L.nz * .75, L.y1 + .45, .42, false);
      } else if (this.pos.y <= L.y0 + .05 && climbDir < 0) {
        this.pos.y = L.y0; this.ladder = null; this.grounded = true; this.ladCd = .25;
      }
      this.speed = Math.abs(climbDir) * 2.2; this.updAct(dt, I); this.eyePos(); return;
    }
    if (this.ladCd <= 0 && (I.fwd || !this.grounded)) {
      for (const L of G.world.ladders || []) {
        if (Math.hypot(this.pos.x - L.x, this.pos.z - L.z) < .82 && this.pos.y >= L.y0 - .4 && this.pos.y <= L.y1 + .2) {
          this.ladder = L; this.vel.set(0, 0, 0); G.audio.cloth(); break;
        }
      }
      if (this.ladder) { this.updAct(dt, I); this.eyePos(); return; }
    }
    let mx = (I.right ? 1 : 0) - (I.left ? 1 : 0), mz = (I.back ? 1 : 0) - (I.fwd ? 1 : 0); const ml = Math.hypot(mx, mz); if (ml) { mx /= ml; mz /= ml; } const c = Math.cos(this.yaw), s = Math.sin(this.yaw), wx = c * mx + s * mz, wz = -s * mx + c * mz;
    if (this.winded && this.stamina > 28) this.winded = false; const busy = this.act && (this.act.k === 'use' || this.act.k === 'reload'); this.sprinting = !!(I.sprint && ml && mz < -.3 && !this.crouch && !this.winded && this.ads < .3 && !busy && this.grounded); let sp = this.crouch ? 1.55 : this.sprinting ? 5.7 : 3.15; if (mz > .3) sp *= .78; if (this.ads > .5 && gun) sp *= .6; if (busy) sp *= .8; if (this.act && this.act.k === 'swing') sp *= .72; if (this.health < 25) sp *= .9;
    const acc = this.grounded ? (ml ? 8.5 : 10) : 1.6; this.vel.x = damp(this.vel.x, wx * sp, acc, dt); this.vel.z = damp(this.vel.z, wz * sp, acc, dt);
    if (this.sprinting) { this.spend(11.5 * dt); } else if ((this.stamCd -= dt) <= 0) this.stamina = Math.min(100, this.stamina + dt * (this.crouch || this.speed < .5 ? 27 : 18));
    if (I.jump) { I.jump = false; this.jumpBuf = .14; } if (this.jumpBuf > 0 || (!this.grounded && I.hold && this.vel.y < 2.5)) { const f = this.fwd, vx = ml ? wx : f.x, vz = ml ? wz : f.z; if ((this.grounded || this.vel.y > -4) && this.tryVault(vx, vz, this.grounded ? 2.15 : 3.1)) { this.jumpBuf = 0; this.eyePos(); return; } if (this.jumpBuf > 0 && this.coyote > 0 && !this.crouch && this.stamina > 5) { this.vel.y = 5.6; if (this.sprinting) { this.vel.x *= 1.12; this.vel.z *= 1.12; } this.grounded = false; this.coyote = 0; this.jumpBuf = 0; this.spend(7); G.audio.cloth(); G.noise(this.pos, 5, 'step'); } }
    const ox = this.pos.x, oz = this.pos.z, hit = Physics.move(this, dt); if (this.landed > 3) { this.landDip = Math.min(1.6, this.landed / 7); G.audio.land(this.landed); G.noise(this.pos, 4 + this.landed, 'step'); if (this.landed > 11) this.damage((this.landed - 11) * 9, this.pos, 0); }
    if (hit && this.sprinting && this.grounded && hit.y1 - this.pos.y < 1.2 && hit.y1 - this.pos.y > .42) this.tryVault(wx, wz, 1.2);      // sprinting into low cover vaults without a key press
    const v = Math.hypot(this.pos.x - ox, this.pos.z - oz) / Math.max(dt, 1e-4); this.speed = damp(this.speed, Math.min(v, 8), 14, dt); const lv = this.crouch ? 0 : this.sprinting ? 2 : 1, str = [.95, 1.35, 1.95][lv]; this.bobA = damp(this.bobA, this.grounded ? clamp(this.speed / 3) * [.6, .8, 1.6][lv] : 0, 8, dt);
    if (this.grounded && this.speed > .3) { this.stepD += v * dt; if (this.stepD > str) { this.stepD = 0; G.noise(this.pos, [1.4, 5.5, 14][lv], 'step'); } } this.walkClock(dt, v, lv, mz); this.moveLX = mx; this.moveLZ = mz; this.legYaw = damp(this.legYaw, ml ? (mz > .1 ? Math.atan2(mx, -mz) - Math.sign(mx || 1) * PI * (Math.abs(mx) > .01 || mz > .1 ? 1 : 0) : Math.atan2(mx, -mz)) * -1 : 0, 9, dt);
    // torch battery
    if (this.lightOn) { this.battery = Math.max(0, this.battery - dt * .46); if (this.battery <= 0) { this.lightOn = false; G.audio.flashClick(); G.hud.say('Flashlight battery is dead', 'r'); } } let lv2 = this.lightOn ? 1 : 0; if (this.lightOn && this.battery < 22) { const t = this.time, q = Math.sin(t * 23) * Math.sin(t * 7.7) + Math.sin(t * 3.1) * .6; lv2 = q > lerp(.35, 1.1, this.battery / 22) ? rand(.05, .4) : lerp(.55, 1, this.battery / 22); } this.lightV = lv2;
    if (G.power > 0 && inSafe(this.pos)) { this.battery = Math.min(100, this.battery + dt * 6); if (this.health < 60) this.health = Math.min(60, this.health + dt * 1.6); }
    if (this.trigger) this.attack(false); this.updAct(dt, I); this.eyePos(); this.lookDX *= Math.exp(-14 * dt); this.lookDY *= Math.exp(-14 * dt);
  }
  /** Advances the gait phase, sounds each footfall as it lands and, from a standstill, starts with one foot already leaving the ground. */
  walkClock(dt, v, lv, mz) {
    const G = this.G; if (!this.grounded) return; if (this.speed < .25) { this.still = true; return; }
    if (this.still) { this.still = false; if (this.bobA < .15) { const F = this.feet, d = (f) => f.on ? (f.p.x - this.pos.x) * this.vel.x + (f.p.z - this.pos.z) * this.vel.z : 0; this.gait = (Math.floor(this.gait / TAU) + (d(F[0]) <= d(F[1]) ? 1.72 : 1.22)) * TAU; } }
    this.strS = damp(this.strS || 1.6, playerStride(this.speed, this.crouchT, mz > .3 ? 1 : 0), 12, dt); const n = Math.floor(this.gait / PI); this.gait += v * dt / this.strS * TAU; this.bobT = this.gait;
    if (Math.floor(this.gait / PI) > n) G.audio.step(this.pos, lv, this.pos.y > .5 ? 'metal' : G.world.inside(this.pos.x, this.pos.z) ? 'tiles' : '', true);
  }
  updAct(dt, I) {
    const A = this.act, G = this.G; this.reloadOpen = damp(this.reloadOpen, A && A.k === 'reload' ? 1 : 0, 11, dt); if (!A) return; A.t += dt;
    if (A.k === 'swing') { const W = WPN.pipe, t = A.t / A.slow; if (!A.wh && t > W.wind * .85) { A.wh = true; G.audio.whoosh(1); } if (!A.hit && t > W.wind + W.swing * .4) { A.hit = true; this.meleeHit(); this.recoilY += .022 * this.swingSide; } if (A.t >= A.d) { this.act = null; if (this.queued) { this.queued = false; this.attack(true); } } }
    else if (A.k === 'reload') { const w = this.weapon, W = WPN[w]; if (w === 'pistol') { if (A.s === 0 && A.t > A.d * .52) { A.s = 1; G.audio.mag(1); } if (A.s === 1 && A.t > A.d * .76) { A.s = 2; G.audio.mag(2); } if (A.t >= A.d) { const n = Math.min(W.mag - this.mag[w], this.res[w]); this.mag[w] += n; this.res[w] -= n; this.act = null; } } else { if (A.s === 0 && A.t > A.d * .62) { A.s = 1; G.audio.shell(); this.mag[w]++; this.res[w]--; } if (A.t >= A.d) { if (this.mag[w] < W.mag && this.res[w] > 0) this.act = { k: 'reload', t: 0, d: W.reload, s: 0 }; else { this.act = null; if (this.wasEmpty) { G.audio.pump(); this.fireT = .24; this.fireCd = .45; } } } } }
    else if (A.k === 'use' && A.t >= A.d) { this.act = null; this.med--; this.health = Math.min(100, this.health + 55); G.hud.say('Wounds dressed'); }
  }
  eyePos() { this.eye.set(this.pos.x, this.pos.y + lerp(1.62, 1.0, this.crouchT) - this.landDip * .16, this.pos.z); }
  /* ---- third-person body ---- */
  animate(dt) {
    const R = this.rig, D = R.D, A = this.act, w = this.weapon, gun = !WPN[w].melee; R.root.position.copy(this.pos); if (this.grounded && !this.vaultT && this.alive && Math.abs((this.visY ?? 99) - this.pos.y) < .5) R.root.position.y = this.visY = damp(this.visY, this.pos.y, this.pos.y < this.visY ? 18 : 13, dt); else this.visY = this.pos.y; R.root.rotation.set(0, this.yaw, 0); const sp = this.speed, run = clamp((sp - 3.3) / 2), cr = this.crouchT, g = this.gait, ly = clamp(this.legYaw, -1.1, 1.1);
    const aim = gun ? clamp(Math.max(this.ads, this.aimT > 0 ? 1 : 0)) : 0; this.aimS = damp(this.aimS || 0, A && A.k === 'reload' ? .45 : aim * (1 - run * .3), 10, dt); const as = this.aimS;
    const K = kin(this, dt), S1 = (k, to, f, z) => spr(this, k, to, f, z, dt), air = !this.grounded || this.vaultT > 0, move = !air && sp > .28 && K.v > .2, hyA = this.yaw + (this.hy || 0), dFs = this.dFs = damp(this.dFs ?? 1, K.v > .3 ? clamp((-Math.sin(hyA) * K.vx - Math.cos(hyA) * K.vz) / K.v, -1, 1) : 1, 14, dt), G = playerGait(this.GP || (this.GP = {}), Math.max(sp, .3), cr, dFs, D.th + D.shin); G.stride = this.strS || G.stride;
    // same convention as the zombies: st +1 over the left foot, fw +1 left leg forward
    const q = (g / TAU - G.duty / 2) * TAU, mk = damp(this.mk || 0, move ? clamp(sp / 1.2) : 0, 9, dt), hyT = move ? ly : clamp((angDiff(this.yaw, this.feet[0].yaw) + angDiff(this.yaw, this.feet[1].yaw)) * .3, -.4, .4) * (this.feet[0].on ? 1 : 0), hy = this.hy = damp(this.hy || 0, hyT, 10, dt), a = this.yaw + hy, dF = K.v > .3 ? clamp((-Math.sin(a) * K.vx - Math.cos(a) * K.vz) / K.v, -1, 1) : 1; this.mk = mk; const st = Math.cos(q) * mk, fw = -Math.sin(q) * mk * dF, up = Math.cos(q * 2) * mk;
    this.dv = ((this.dv || 0) - dt * 240 * (this.dp || 0)) / (1 + 19 * dt + 240 * dt * dt); this.dp = clamp((this.dp || 0) + this.dv * dt, -.05, .02); this.feet[0].hit = this.feet[1].hit = 0;
    const lean = S1('lean', clamp(K.af * .011, -.1, .12), 1.9, .6), bank = S1('bank', clamp(K.w * Math.min(K.v, 5) * .008 - K.as * .006, -.09, .09), 1.8, .65), calm = 1 - as * .75, brisk = G.fast * (1 - run) * (1 - cr) * mk, hz = -st * lerp(.05, .03, run) * calm, breathe = Math.sin(this.time * 1.6);
    { const idle = D.hip - .018, walk = G.hc + G.rise * (.5 + .5 * Math.cos(q * 2)), y = lerp(lerp(idle, walk, mk), D.hip - .07 - up * .016, G.run * mk); R.hips.position.set(-st * lerp(.021, .012, run), Math.min(y, lerp(y, D.hip - .3 + up * .008, cr)) - this.landDip * .12 + this.dp, 0); } const hyw = hy - fw * lerp(lerp(.09, .15, G.fast), .15, run) * calm; R.hips.rotation.set(-run * .06 - brisk * .03, hyw, hz);
    for (const [t, h, b] of [[R.thL, R.shL, .12], [R.thR, R.shR, .06]]) { t.rotation.set(b + cr * 1.12, 0, 0); h.rotation.set(-b * 1.9 - cr * 1.75, 0, 0); }
    if (!this.grounded && !this.vaultT) { const u = clamp(this.vel.y * .1, -.4, .5); R.thL.rotation.x = .75 + u * .5; R.shL.rotation.x = -1.05 - u; R.thR.rotation.x = .15 - u * .4; R.shR.rotation.x = -.6 - u * .3; }
    const tw0 = S1('cy', fw * lerp(.12, .3, run) * (1 - as * .8) * (w === 'shotgun' ? .75 : 1), 3.4, .6), cz = S1('cz', st * .03 * calm, 2.8, .6);
    let tx = -.05 - brisk * lerp(.11, .04, as) * Math.max(-.2, dFs) - run * .24 - cr * .56 + breathe * .012 + this.pitch * .35 * Math.max(as, .25) - lean * calm - run * .02 * up, ty = -hyw + tw0, hR = this.hR, hL = this.hL, gr = 0, gy = 0, gz = 0; const T = R.torso, tw = this.tw; for (const k in tw) tw[k].visible = k === w; const Wp = tw[w];
    if (gun) { const sg = w === 'shotgun', p = this.pitch - tx, k = clamp((this.fireT < .3 ? 1 - this.fireT / .3 : 0)), rl = A && A.k === 'reload' ? Math.sin(clamp(A.t / A.d) * PI) : 0; ty -= sg ? .38 * as : .14 * as; const lo = new V3(sg ? .21 : .21, .21 + this.dp * .35 + breathe * .004, (sg ? -.24 : -.29) + S1('gz', -Math.abs(fw) * .012 * run, 3, .4)), hi = new V3(sg ? .21 : .19, .43, sg ? -.22 : -.38); hR.lerpVectors(lo, hi, as); hR.y += Math.sin(p) * .28 * as; hR.z += (1 - Math.cos(p)) * .14 * as + k * .055; gr = lerp(sg ? -.24 : -.36, p + k * (sg ? .20 : .16), as) + rl * .36; gy = lerp(sg ? .08 : .18, -ty, as); gz = -rl * .42; Wp.position.copy(hR); Wp.rotation.set(gr, gy, gz); const pump = sg && this.fireT > .24 && this.fireT < .7 ? Math.sin((this.fireT - .24) / .46 * PI) * .09 : 0; hL.set(sg ? -.012 : -.025, sg ? -.015 : -.02, sg ? -.28 + pump : .01); if (rl) hL.lerp(_v1.set(-.025, sg ? -.14 : -.18, sg ? -.05 : .06), rl); hL.y -= (sg ? .030 : .046) * as; hL.applyEuler(Wp.rotation).add(Wp.position); hR.add(_v1.set(.008, -.024 - (sg ? .040 : .046) * as, .028).applyEuler(Wp.rotation)); Wp.position.y += .018 * as; }
    else { let q = this.swingPhase(); const f = this.act && this.act.k === 'swing' ? this.swingSide : 1; const K = q; hR.set(K[0] * f + (f < 0 ? .06 : 0), K[1], K[2]); Wp.position.copy(hR); Wp.rotation.set(K[3], 0, K[4] * f, 'YXZ'); ty += K[5] * f; tx += K[6]; const two = A && A.k === 'swing' ? 1 : 0; if (two) hL.set(0, -.08, 0).applyEuler(Wp.rotation).add(Wp.position); else { const w = S1('hl', fw, 2.4, .42); hL.set(-.255 + Math.max(0, -w) * .07, lerp(-.045 + cr * .05, .02, run) + Math.abs(w) * .05 + Math.max(0, -w) * .1 * run + this.dp * .4, -.08 + w * lerp(.2, .3, run)); } if (!two) { hR.z -= S1('hr', fw, 2.2, .42) * lerp(.05, .13, run); hR.y += this.dp * .5; Wp.position.copy(hR); } }
    if (A && A.k === 'use') { hL.set(.02, .22, -.24 + Math.sin(this.time * 14) * .02); }
    if (this.vaultT > 0) { const k = Math.sin(this.vaultT * PI); tx -= .55 * k; hL.set(-.18, .05 + .1 * k, -.42); R.thL.rotation.x = 1.5 * k; R.shL.rotation.x = -1.8 * k; R.thR.rotation.x = .3 + .9 * k; R.shR.rotation.x = -1.5 * k; R.hips.position.y += .05 * k; }
    T.rotation.set(tx, ty, -hz + (cz + bank) * calm, 'YXZ'); R.head.rotation.set(clamp(this.pitch - tx * .9, -.9, .9), clamp(-(ty + hyw) * .9 + clamp(K.w * .03, -.12, .12), -.8, .8), -(cz + bank) * calm * .75); armIK(R.uaR, R.faR, D.ua, D.fa, hR, _v4.set(gun ? .58 : .35, gun ? -.72 : -.9, .26).clone()); { const f = this.freeA = damp(this.freeA ?? 0, !gun && !A && !this.vaultT ? 1 : 0, 12, dt); armIK(R.uaL, R.faL, D.ua, D.fa, hL, _v4.set(lerp(-.45, -.22, f), lerp(-.85, -.35, f), lerp(.25, .95, f)).clone()); }
    if (!this.alive) { this.deadT += dt; const k = sstep(0, .8, this.deadT); R.hips.rotation.set(-1.45 * k, .3 * k, .1 * k); R.hips.position.set(0, lerp(D.hip, .16, k), 0); R.thL.rotation.set(.35 * k, 0, 0); R.shL.rotation.set(-.8 * k, 0, 0); R.uaL.rotation.set(2.2 * k, 0, -.5); R.uaR.rotation.set(1.6 * k, 0, .6); Wp.visible = false; } R.hdL.rotation.set(0, 0, 0); R.hdR.rotation.set(0, 0, 0); { const grip = A && A.k === 'use' ? .3 : 1; R.fgL.rotation.z = (gun ? .75 : .95) * grip; R.fgR.rotation.z = -.95; } { const P = this.LP || (this.LP = {}); P.live = !air && this.alive; P.move = move; P.S = 1; P.hy = hy; P.wide = 1; P.g = G; P.imp = lerp(lerp(.11, .22, run), .05, cr); P.toe = -.4; R.root.updateMatrixWorld(true); walkLegs(this, dt, P); this.packSway(dt, up); R.root.updateMatrixWorld(true); } this.lens.material.color.setScalar(this.lightV > .05 ? this.lightV * 9 : .06);
  }
  /** Backpack: hangs from the top of the straps and lags the chest. Its front face may only swing away from the back. */
  packSway(dt, up) {
    const B = this.rig.pack, k = this.pk, m = this.rig.chest.matrixWorld.elements, t = Math.max(dt, 1e-3), x = m[12] + m[4] * .4, y = m[13] + m[5] * .4, z = m[14] + m[6] * .4; if (!k.on || Math.hypot(x - k.x, y - k.y, z - k.z) > .8) { k.on = true; k.x = x; k.y = y; k.z = z; k.vx = k.vy = k.vz = 0; for (const c of k.c) c[0] = c[1] = 0; }
    const e = 1 - Math.exp(-22 * dt), vx = lerp(k.vx, (x - k.x) / t, e), vy = lerp(k.vy, (y - k.y) / t, e), vz = lerp(k.vz, (z - k.z) / t, e), q = (v) => clamp(v / t, -26, 26), ax = q(vx - k.vx), ay = q(vy - k.vy), az = q(vz - k.vz); k.x = x; k.y = y; k.z = z; k.vx = vx; k.vy = vy; k.vz = vz;
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), ar = c * ax - s * az, ab = s * ax + c * az, C = k.c, go = (i, f, w, d, lo, hi) => { const o = C[i]; o[1] = (o[1] + dt * (f - w * w * o[0])) / (1 + 2 * d * w * dt + w * w * dt * dt); o[0] += o[1] * dt; if (o[0] < lo) { o[0] = lo; o[1] *= -.25; } else if (o[0] > hi) { o[0] = hi; o[1] *= -.25; } return o[0]; };
    const px = go(0, ab * 1.5, 11, .26, -.17, .006), pz = go(1, ar * 1.5, 10, .24, -.09, .09), py = go(2, -ay * .55, 17, .25, -.022, .016), yw = go(3, -this.K.w * 5.5, 10, .3, -.06, .06); B.rotation.set(px, yw, pz); B.position.set(0, .47 + py, .115 + Math.abs(yw) * .16 + Math.abs(pz) * .03);
  }
  /** Third-person pipe keys: [hx,hy,hz, pitch, roll, torsoYaw, torsoLean] */
  swingPhase() { const I = [.25, .06, -.2, -.75, -.1, 0, 0], A = this.act; if (!A || A.k !== 'swing') return I; const W = WPN.pipe, t = A.t / A.slow, wd = [.3, .66, .02, .75, -.35, -.75, .1], hit = [.02, .34, -.46, -1.5, .4, .15, -.22], end = [-.24, .08, -.3, -2.0, 1.0, .65, -.28], mix = (a, b, k) => a.map((v, i) => lerp(v, b[i], k)); if (t < W.wind) return mix(I, wd, 1 - Math.pow(1 - t / W.wind, 2.2)); const s = (t - W.wind) / W.swing; if (s < .45) return mix(wd, hit, Math.pow(s / .45, 1.5)); if (s < 1) return mix(hit, end, (s - .45) / .55); return mix(end, I, sstep(0, 1, (t - W.wind - W.swing) / W.rec)); }
}


export { Player };
