import * as THREE from 'three';
import { Atmosphere, CYCLE } from './atmosphere.js';
import { AudioSys } from './audio.js';
import { Dialogue } from './dialogue.js'; import { Voice } from './voice.js';
import { $, PI, TAU, UP, V3, _v1, _v2, _v3, clamp, damp, fmt, lerp, mulberry, pick, rand, sstep } from './core.js';
import { Fear } from './fear.js';
import { Casings, Decals, Mist, Particles, Puffs, Weather, fxRand, fxRng, showMuzzleFlashFX, updateTracerFX } from './fx.js';
import { BoxG, CylG } from './geometry.js';
import { Director, Horde, MAXZ, ZT, Zombie } from './horde.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { U, buildMaterials, shadowTarget } from './materials.js';
import { Physics } from './physics.js';
import { Player } from './player.js';
import { Post } from './post.js';
import { Scatter } from './scatter.js';
import { CALL_DAY, LAST_DAY, Story } from './story.js';
import { Survivors } from './survivors.js';
import { Tex } from './textures.js';
import { ViewModel, WPN } from './weapons.js';
import { World } from './world.js';

/* ============================================================================
   18. GAME — state machine, camera rig, interactions, main loop
   TITLE → PLAYING ⇄ PAUSED → (death) → OVER → PLAYING
   No setTimeout/setInterval anywhere: delays live in this.timers and advance with
   simulation time, so pausing freezes them and a restart simply drops the array.
   ========================================================================== */
class Game {
  constructor() {
    const cv = this.canvas = $('#view'), r = this.renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: false, powerPreference: 'high-performance', stencil: false }); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.NoToneMapping; r.info.autoReset = false;
    this.scene = new THREE.Scene(); this.fxScene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(74, 1, .045, 420); this.scene.add(this.cam); this.state = 'TITLE'; this.audio = new AudioSys(); buildMaterials(); this.atmo = new Atmosphere(this.scene, r); this.world = new World(this.scene, this.fxScene); this.scatter = new Scatter(this.scene, this.world); this.post = new Post(r);
    this.smoke = new Puffs(this.fxScene, 420); this.smoke.hard = new Particles(this.scene, 700, false); this.mist = new Mist(this.fxScene); this.mist.u.lp = this.smoke.u.lp; this.mist.u.lc = this.smoke.u.lc; this.sparks = new Particles(this.scene, 700, true); this.blood = new Decals(this.scene, 110, Tex.splat(), { color: 0x2a0504, roughness: .22, opacity: .93 }); this.holes = new Decals(this.scene, 90, Tex.hole(), { color: 0x050505, roughness: 1 }); this.casings = new Casings(this.scene, this.audio); this.weather = new Weather(this.scene, this.atmo, this.fxScene);
    this.hud = new Hud(this); this.dialogue = new Dialogue(); this.voice = new Voice(this.audio); this.dialogue.isReady = (l) => !this.voice.isPending(l); this.dialogue.onStart = (l) => { if (l.kind === 'radio') this.audio.cloth(); return this.voice.play(l); }; this.player = new Player(this.scene, this); this.survivors = new Survivors(this.scene, this); this.world.traders = this.survivors.list; this.story = new Story(this.scene, this); this.vm = new ViewModel(this.cam, this.player.gp); this.horde = new Horde(this.scene, this); { const sm = r.shadowMap, oSMR = sm.render; sm.render = (lights, s, c) => { this.horde.shadowGeo(true); try { oSMR.call(sm, lights, s, c); } finally { this.horde.shadowGeo(false); } }; } this.world.carrion = (this.world.dreadDead || []).map(d => new V3(d.x, d.y + .3, d.z)); this.world.dreadCorpses(this.horde.geo); this.director = new Director(this); this.fear = new Fear(this); this.input = new Input(this, cv);
    this.flareObjs = [0, 1].map(i => { const m = new THREE.Mesh(CylG(.018, .018, .2, 8), new THREE.MeshBasicMaterial({ color: 0xffffff })); m.material.color.setRGB(9, 1.6, .9); m.visible = false; this.scene.add(m); return { m, p: new V3(), v: new V3(), life: 0, li: this.atmo.flares[i], lit: 0 }; }); this.tr = Array.from({ length: 10 }, () => { const m = new THREE.Mesh(BoxG(.012, .012, 1), new THREE.MeshBasicMaterial({ color: 0xffd090, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); m.visible = false; this.scene.add(m); return { m, t: 0 }; }); this.trI = 0; this.flashQ = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this.flashTex(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })); this.flashQ.visible = false; this.scene.add(this.flashQ);
    this.q = 1; this.pr = Math.min(devicePixelRatio || 1, 1.5); this.ft = 16; this.qT = 0; this.gpu = new GpuClock(r.getContext()); this._nearL = []; this._fearVig = $('#fear-vig'); this._wasLit = false; this.wantTps = false; this.camT = 0; this.shoulder = 1; this.shX = 1; this.pivot = new V3(); this.pivV = new V3(); this.camD = 2.6; this.trauma = 0; this.timers = []; this.titleT = 0; this.lastNoise = { p: new V3(), t: -99 }; this.simTime = 0; this.best = 0; this.hordeDir = new V3(); try { this.best = +localStorage.getItem('nightfall.best') || 0; } catch (e) { /* storage blocked: best time lasts for this tab only */ }
    let gfx = {}; try { gfx = JSON.parse(localStorage.getItem('nightfall.gfx')) || {}; } catch (e) { /* defaults */ } this.blurOn = gfx.mb !== false; this.setQuality(QUALITY[gfx.q] ? gfx.q : 'medium'); for (const b of document.querySelectorAll('[data-q]')) b.onclick = () => this.setQuality(b.dataset.q); for (const b of document.querySelectorAll('[data-mb]')) b.onclick = () => this.setBlur(!this.blurOn); for (const b of document.querySelectorAll('[data-snd]')) b.onclick = () => this.setMute(!this.audio.muted); this.setMute(!!gfx.mute); this.swingV = new THREE.Vector2();
    window.addEventListener('resize', () => this.resize()); this.resize(); this.resetRun(); this.warmUp(); this.toTitle(); cv.addEventListener('webglcontextlost', e => { e.preventDefault(); if (this.state === 'PLAYING') this.pause(); });
    this.story.labels(); $('#resume').onclick = () => this.resume();
  }
  /** Build every zombie mesh, shader program and post pass behind the loading screen, so nothing compiles mid-fight. */
  warmUp() {
    const H = this.horde, was = [], zTypes = Object.keys(ZT);
    for (let i = 0; i < H.pool.length; i++) { const z = H.pool[i]; for (const t in ZT) { z.rig.setType(t); z.rig.skeleton(); } z.dirty = true; if (!z.look) { z.spawn(zTypes[i % zTypes.length], new V3(0, -40, 0)); z.active = false; } H.meshFor(z); z.dirty = true; }
    this.scene.traverse(o => { if (!o.visible) { was.push(o); o.visible = true; } }); const fc = []; this.scene.traverse(o => { if (o.frustumCulled) { fc.push(o); o.frustumCulled = false; } });
    this.cam.position.set(0, 2, 8); this.cam.updateMatrixWorld(true); this.atmo.setTime(200); this.atmo.update(1 / 60, this.cam.position, this.world, 100, 1); this.atmo.flash.intensity = 1; this.post.render(this.scene, this.cam, this.fxScene, { time: 0, dof: 1, ads: true, focus: 5, blur: 1, swing: new THREE.Vector2(.5, 0) }); for (const o of was) o.visible = false; for (const o of fc) o.frustumCulled = true; this.atmo.sun.shadow.needsUpdate = true; this.atmo.flash.shadow.needsUpdate = true;
  }
  flashTex() { return Tex.muzzleFlash(); }
  /** Canvas stays at display resolution; the 3D chain runs at `q` of it and is upscaled in the last pass. */
  resize() { const w = innerWidth, h = innerHeight; this.pr = Math.min(devicePixelRatio || 1, 1.5); this.renderer.setPixelRatio(this.pr); this.renderer.setSize(w, h, false); this.cam.aspect = w / Math.max(1, h); this.cam.updateProjectionMatrix(); this.scaleTo(this.q); }
  /** Change only the 3D chain's resolution; the canvas itself is left alone, so there is no flash. */
  scaleTo(q) { this.q = this.Q.now = q; const k = this.pr * q; this.post.size(Math.max(2, Math.floor(innerWidth * k)), Math.max(2, Math.floor(innerHeight * k))); this.post.screen.m.uniforms.sharp.value = lerp(.75, .28, clamp((q - .5) * 2)); }
  /* ---- state transitions ---- */
  show(id) { for (const s of ['title', 'pause', 'over', 'journal', 'won', 'purged']) $('#' + s).classList.toggle('hidden', s !== id); $('#hud').classList.toggle('on', this.state === 'PLAYING' || this.state === 'ENDING' || this.state === 'PURGE'); }
  resetRun() { this.timers.length = 0; this.runTime = 0; this.time = CYCLE.start; this.nightNo = 0; this.nights = 0; this.dayNo = 1; this.radioParts = new Set(); this.kills = 0; this.heads = 0; this.power = 72; this.powWarn = false; this.phase = 'day'; this.stop = 0; this.trauma = 0; this.holdT = 0; this.focus = null; this.lastNoise.t = -99; this.bolt = 14; this.rainWant = 0; this.hordeT = 0; this.aimHot = this.aimBlock = false; this.muzT = 0; this.flashQ.visible = false; this.atmo.bolt = 0; this.weather.level = 0; for (const f of this.flareObjs) { f.life = 0; f.m.visible = false; f.li.intensity = 0; } for (const t of this.tr) { t.t = 0; t.m.visible = false; } this.atmo.muzzle.intensity = 0; this.horde.clear(); this.director.reset(); this.fear.reset(); this.smoke.clear(); this.sparks.clear(); this.blood.clear(); this.holes.clear(); this.casings.clear(); this.world.reset(); this.survivors.reset(); this.story.reset(); this.player.reset(); this.hud.reset(); this.dialogue.reset(); this.voice.stop(); this.input.clear(); this.pivot.set(this.player.pos.x, 1.6, this.player.pos.z); this.pivV.set(0, 0, 0); }
  toTitle() { this.state = 'TITLE'; this.phase = 'night'; this.time = CYCLE.day + CYCLE.dusk + 30; this.player.rig.root.visible = false; this.vm.root.visible = false; this.cam.near = .045; this.weather.level = .5; for (let i = 0; i < 22; i++) { const a = rand(TAU), d = rand(11, 34); let x = Math.cos(a) * d, z = Math.sin(a) * d; if (i % 2) x = rand(-5, 5); else z = rand(-5, 5); if (Physics.free(x, z, .5, .3, 1.8)) this.horde.spawn(pick(['shambler', 'shambler', 'shambler', 'runner', 'brute']), new V3(x, .1, z), 'wander'); } this.show('title'); }
  /** A new run, or back to a checkpoint when one is given. */
  start(from) { this.audio.unlock(); this.voice.load(); this.resetRun(); if (from) this.story.load(from); this.state = 'PLAYING'; this.show(null); this.input.request(); this.canvas.focus(); for (let i = 0; i < 9; i++) { const p = this.director.spot(20, 60); if (p) this.horde.spawn(this.director.type(0), p, 'idle'); } if (from) this.hud.banner(from.kind === 'call' ? `NIGHT ${from.day}` : `DAY ${from.day} OF ${LAST_DAY}`, this.story.goal(), 5.5); else { this.hud.banner(`DAY ONE`, 'Read the notice board by the shelter door. Be back under the lights by dark.', 6.5); this.story.save(); this.dialogue.once('intro'); } }
  pause() { if (this.state !== 'PLAYING') return; this.state = 'PAUSED'; this.input.clear(); this.input.release(); this.story.labels(); this.show('pause'); }
  resume() { if (this.state !== 'PAUSED') return; this.audio.unlock(); this.state = 'PLAYING'; this.show(null); this.input.request(); this.canvas.focus(); }
  gameOver() { this.state = 'OVER'; this.story.final = null; $('#signal').classList.remove('on'); $('#note').classList.remove('on'); this.story.labels(); this.overT = 0; this.fear.reset(); this.audio.death(); const t = this.runTime, nb = t > this.best; if (nb) { this.best = t; try { localStorage.setItem('nightfall.best', String(t)); } catch (e) { /* ignore */ } } $('#s-nights').textContent = this.nights; $('#s-kills').textContent = this.kills; $('#s-heads').textContent = this.heads; $('#s-time').textContent = fmt(t); $('#s-best').textContent = fmt(this.best); $('#over').classList.toggle('new-best', !!(nb && this.runTime > 30)); $('#epitaph').textContent = nb && this.runTime > 30 ? 'The longest you have lasted out here. The dead do not care.' : this.phase === 'night' ? 'The dark found you before the sun did.' : 'Even in daylight, the streets belong to them.'; $('#hud').classList.remove('on'); }
  toggleCam() { this.wantTps = !this.wantTps; this.audio.cloth(); }
  /* ---- shared services ---- */
  later(t, f) { this.timers.push({ t, f }); }
  shake(a) { this.trauma = Math.min(1, this.trauma + a); }
  hitstop(t) { this.stop = Math.max(this.stop, t); }
  noise(p, r, kind) { if (this.state !== 'PLAYING') return; this.horde.noise(p, r, kind); if (r > 12) { this.lastNoise.p.copy(p); this.lastNoise.t = this.runTime; } }
  /** Ray origin for aiming: the camera, advanced past the player when over-the-shoulder. */
  rayOrigin(o) { this.cam.updateMatrixWorld(); const d = this.cam.getWorldDirection(_v2); o.copy(this.cam.position); const k = Math.max(0, (this.player.eye.x - o.x) * d.x + (this.player.eye.y - o.y) * d.y + (this.player.eye.z - o.z) * d.z); return o.addScaledVector(d, k * clamp(this.camT * 2)); }
  onKill(z, o) {
    if (this.state !== 'PLAYING' || o.burn) return;
    this.kills++; if (o.head) this.heads++; this.player.killT = 1;
    const gain = (z.type === 'brute' ? 3 : z.type === 'stalker' ? 2 : 1) + (o.head ? 1 : 0);
    // Drop a physical zombie part right beside the body for the player to grab with [E]
    this.world.dropZombiePart(z.pos, gain);
    this.hud.say('Zombie down — grab its parts [E]', 'w');
  }
  bashDoor(d, dmg, from) { if (d.broken || d.open) return; d.hp -= dmg; d.shake = 1; const br = d.hp <= 0; this.audio.bash(d.p, br); this.noise(d.p, br ? 22 : 13, 'door'); if (br) { const n = _v1.set(Math.sin(d.Y), 0, Math.cos(d.Y)), s = (d.p.x - from.x) * n.x + (d.p.z - from.z) * n.z > 0 ? 1 : -1; this.world.breakDoor(d, s); for (let i = 0; i < 16; i++) this.smoke.emit(d.p.x + rand(-.6, .6), rand(.3, 2.2), d.p.z + rand(-.6, .6), n.x * s * rand(3), rand(-1, 2), n.z * s * rand(3), .2, .14, .09, 1, rand(.5, 1.1), .06, .03, 9, 1, .1); } }
  bloodHit(p, d, n, k = 1) {
    const BS = this.smoke.hard.bloodStreaks, DB = this.smoke.hard.debris, fy = Physics.support(p.x, p.z, .05, p.y, 0);
    for (let i = 0; i < n; i++) {
      const s = rand(1, 5.5) * k, vx = d.x * s + rand(-1.3, 1.3), vy = rand(-.4, 2.4) + d.y * s, vz = d.z * s + rand(-1.3, 1.3), r = rand(.085, .15), lf = rand(.35, .8), sz = rand(.01, .03);
      this.smoke.emit(p.x, p.y, p.z, vx, vy, vz, r * .95, .005, .004, 1, lf, sz * .48, .004, 11, .8, fy, 1);
      // Tapered deep-crimson arterial droplet streak (never pink/coral under ACES Filmic)
      BS.emit(p.x, p.y, p.z, vx * 1.1, vy * .98 + .15, vz * 1.1, fxRand(.085, .155), .004, .003, fxRand(.88, .98), lf * fxRand(.75, 1.05), fxRand(.006, .013) * k, fxRand(.075, .165) * k, 12.5, .6, fy, 0);
    }
    // Rich dark arterial aerosol mist hanging behind the wound
    for (let i = 0; i < 4; i++) {
      const mvx = d.x * rand(2) + rand(-.4, .4), mvy = rand(-.2, .6), mvz = d.z * rand(2) + rand(-.4, .4), lf = rand(.2, .4);
      this.smoke.emit(p.x, p.y, p.z, mvx, mvy, mvz, fxRand(.105, .165), .006, .004, .48, lf + .28, .08, .38 * k, 0, 2.6);
    }
    const mistN = k > 1.1 ? 4 : 3;
    for (let i = 0; i < mistN; i++) this.smoke.emit(p.x + d.x * fxRand(.05, .28), p.y + fxRand(-.08, .08), p.z + d.z * fxRand(.05, .28), d.x * fxRand(.4, 1.8) + fxRand(-.5, .5), fxRand(-.1, .55), d.z * fxRand(.4, 1.8) + fxRand(-.5, .5), fxRand(.085, .145), .005, .004, fxRand(.36, .52), fxRand(.42, .85), .06, .44 * k, .15, 2.8);
    if (DB) for (let i = 0; i < Math.min(6, Math.max(2, Math.round(n * .35))); i++) {
      const sp = fxRand(1.6, 4.6) * k;
      DB.emit(p.x, p.y, p.z, d.x * sp + fxRand(-1.6, 1.6), fxRand(.2, 2.5) + d.y * sp * .4, d.z * sp + fxRand(-1.6, 1.6), fxRand(.007, .016), fxRand(.005, .012), fxRand(.008, .019), fxRng() < .25 ? 0x4d0706 : 0x2c0403, fxRand(.9, 1.8), 13.5, fy, .18);
    }
  }
  gore(p, d, n, k) {
    const q = d || UP, BS = this.smoke.hard.bloodStreaks, DB = this.smoke.hard.debris, fy = Physics.support(p.x, p.z, .08, p.y, 0);
    for (let i = 0; i < n; i++) {
      const vx = q.x * rand(4) + rand(-2.6, 2.6), vy = rand(.5, 5), vz = q.z * rand(4) + rand(-2.6, 2.6), lf = rand(.7, 1.6), sz = rand(.012, .045);
      const bone = !(i % 5);
      this.smoke.emit(p.x, p.y, p.z, vx, vy, vz, bone ? .38 : .13, bone ? .31 : .006, bone ? .23 : .004, 1, lf, sz * .50, .009, 12, .4, fy, 1);
      if (i % 2 === 0) BS.emit(p.x, p.y, p.z, vx * 1.05, vy, vz * 1.05, bone ? .34 : fxRand(.09, .17), bone ? .27 : .005, bone ? .20 : .004, .95, lf * .55, fxRand(.007, .016), fxRand(.08, .19), 13, .5, fy, 0);
      if (DB && i < 14) DB.emit(p.x, p.y, p.z, vx * .85, vy * .75, vz * .85, fxRand(.008, .022), fxRand(.006, .016), fxRand(.010, .026), bone ? 0x8f816c : (i % 3 ? 0x3b0605 : 0x220302), fxRand(1.4, 2.6), 14, fy, .22);
    }
    this.bloodHit(p, q, 14, k);
    for (let i = 0; i < 6; i++) this.smoke.emit(p.x + fxRand(-.15, .15), p.y + fxRand(-.1, .15), p.z + fxRand(-.15, .15), q.x * fxRand(.5, 2.2) + fxRand(-1, 1), fxRand(.05, .9), q.z * fxRand(.5, 2.2) + fxRand(-1, 1), fxRand(.095, .155), .006, .004, fxRand(.42, .62), fxRand(.55, 1.15), .12, .68, .1, 2.2);
    this.blood.add({ x: p.x + q.x * fxRand(.05, .35), y: fy, z: p.z + q.z * fxRand(.05, .35) }, 0, 1, 0, fxRand(1.15, 1.75), fxRand(TAU), .28, { variant: 2 });
  }
  /** Paint blood on whatever is behind the victim, else on the ground, plus a pooling puddle under heavy hits. */
  splatter(p, d) {
    const l = Math.hypot(d.x, d.z) || 1, w = Physics.ray(p.x, p.y, p.z, d.x / l, -.12, d.z / l, 2.8);
    if (w && w.c && Math.abs(w.ny) < .5 && !w.c.see) {
      this.blood.add({ x: p.x + d.x / l * w.t, y: p.y - .12 * w.t, z: p.z + d.z / l * w.t }, w.nx, 0, w.nz, rand(.4, 1.1), undefined, 0, { variant: fxRng() < .62 ? 1 : 0 });
      if (fxRng() < .65) { const px = p.x + d.x / l * fxRand(.1, .55), pz = p.z + d.z / l * fxRand(.1, .55); this.blood.add({ x: px, y: Physics.support(px, pz, .05, p.y, 0), z: pz }, 0, 1, 0, fxRand(.55, 1.05), fxRand(TAU), .30, { variant: 2 }); }
    } else {
      const x = p.x + d.x * rand(.3, 1.6), z = p.z + d.z * rand(.3, 1.6);
      this.blood.add({ x, y: Physics.support(x, z, .05, p.y, 0), z }, 0, 1, 0, rand(.3, .85), undefined, fxRng() < .4 ? .32 : 0, { variant: fxRng() < .42 ? 2 : 3 });
    }
  }
  impact(p, nx, ny, nz, c, fx, big) {
    const m = c ? c.mat : 'concrete';
    const isMetal = m === 'metal', isWood = m === 'wood', isDirt = m === 'dirt' || m === 'asphalt';
    if (fx) {
      this.audio.impact(p, m);
      const ST = this.sparks.streaks, DB = this.smoke.hard.debris, fy = Physics.support(p.x, p.z, .05, p.y, 0);
      for (let i = 0; i < (isMetal || big ? 11 : 3); i++) {
        const vx = nx * rand(3) + rand(-2.4, 2.4), vy = ny * 3 + rand(-.5, 3), vz = nz * rand(3) + rand(-2.4, 2.4), lf = rand(.12, .45);
        if (isMetal) {
          this.sparks.emit(p.x, p.y, p.z, vx, vy, vz, 6.0, 2.8, .9, .95, lf * .85, .011, .003, 10, .35, fy);
          ST.emit(p.x, p.y, p.z, vx * 1.25, vy * 1.05, vz * 1.25, 6.5, 3.0, .95, .95, lf * .9, .005, .10, 12, .45, fy, .42);
        } else if (big) {
          this.sparks.emit(p.x, p.y, p.z, vx * .7, vy * .7, vz * .7, 4.5, 2.2, .7, .7, lf * .7, .010, .003, 10, .5, fy);
          if (i < 4) ST.emit(p.x, p.y, p.z, vx * .9, vy * .9, vz * .9, 5.0, 2.3, .7, .75, lf * .65, .004, .07, 12, .6, fy, .3);
        } else if (!isWood) {
          this.sparks.emit(p.x, p.y, p.z, vx * .6, vy * .6, vz * .6, 4.0, 1.9, .6, .6, lf * .55, .008, .003, 11, .6, fy);
        }
      }
      const dustR = isMetal ? .38 : isWood ? .52 : isDirt ? .34 : .60;
      const dustG = isMetal ? .38 : isWood ? .39 : isDirt ? .30 : .57;
      const dustB = isMetal ? .40 : isWood ? .25 : isDirt ? .24 : .52;
      const dustA = isMetal ? .20 : isWood ? .44 : isDirt ? .48 : .56;
      for (let i = 0; i < 4; i++) {
        this.smoke.emit(p.x, p.y, p.z, nx * rand(.8) + rand(-.3, .3), rand(.1, .7), nz * rand(.8) + rand(-.3, .3), dustR, dustG, dustB, dustA, rand(.4, .9) * (isMetal ? .75 : 1.3), isMetal ? .04 : .07, isMetal ? .26 : (big ? .72 : .50), isMetal ? -.04 : .08, 2.1);
      }
      // Fine realistic material chips & splinters (flat flakes, not chunky cubes)
      if (DB) {
        const cn = isMetal ? 4 : big ? 12 : 8;
        for (let i = 0; i < cn; i++) {
          const sp = fxRand(1.2, big ? 4.8 : 3.4);
          const vx = nx * sp + fxRand(-1.6, 1.6), vy = ny * sp * .55 + fxRand(.5, 2.5), vz = nz * sp + fxRand(-1.6, 1.6);
          if (isWood) DB.emit(p.x, p.y, p.z, vx, vy, vz, fxRand(.003, .007), fxRand(.005, .011), fxRand(.028, .068), fxRng() < .5 ? 0x9c7246 : 0x6e4b2b, fxRand(1.2, 2.4), 13, fy, .28);
          else if (isMetal) DB.emit(p.x, p.y, p.z, vx * 1.15, vy, vz * 1.15, fxRand(.004, .009), fxRand(.002, .004), fxRand(.006, .012), fxRng() < .5 ? 0xbec6ce : 0x5c6066, fxRand(.7, 1.4), 15, fy, .42);
          else if (isDirt) DB.emit(p.x, p.y, p.z, vx, vy, vz, fxRand(.008, .018), fxRand(.004, .010), fxRand(.008, .018), fxRng() < .5 ? 0x453b31 : 0x2d2823, fxRand(1.2, 2.2), 14, fy, .24);
          else DB.emit(p.x, p.y, p.z, vx, vy, vz, fxRand(.007, .017), fxRand(.004, .009), fxRand(.008, .019), fxRng() < .55 ? 0xa39c92 : fxRng() < .6 ? 0x736e66 : 0x7c5548, fxRand(1.2, 2.5), 14, fy, .30);
        }
      }
      if (!isMetal && !isWood) {
        for (let i = 0; i < (big ? 4 : 2); i++) this.smoke.emit(p.x + nx * .06, p.y + fxRand(-.05, .05), p.z + nz * .06, nx * fxRand(.2, .9) + fxRand(-.35, .35), fxRand(.05, .45), nz * fxRand(.2, .9) + fxRand(-.35, .35), dustR * 1.05, dustG * 1.05, dustB * 1.05, .40, fxRand(.9, 1.6), .08, big ? .78 : .56, .04, 1.8);
      }
    }
    if (m !== 'cloth') {
      const hv = isMetal ? 1 : isWood ? 2 : big ? 3 : 0;
      const hs = isMetal ? (big ? .11 : .068) : isWood ? (big ? .15 : .088) : (big ? .19 : .098);
      this.holes.add(p, nx, ny, nz, hs, isMetal ? fxRand(TAU) : undefined, 0, { variant: hv });
    }
  }
  tracer(a, b) { updateTracerFX(this, this.tr[this.trI++ % 10], a, b); }
  flashMuzzle(p, d, big) {
    this.muzT = big ? .085 : .055; this.muzI = big ? 150 : 75; this.atmo.muzzle.position.copy(p).addScaledVector(d, .35);
    showMuzzleFlashFX(this, p, d, big);
    const ST = this.sparks.streaks;
    for (let i = 0; i < (big ? 9 : 3); i++) {
      const s = rand(4, 11), vx = d.x * s + rand(-1, 1), vy = d.y * s + rand(-1, 1), vz = d.z * s + rand(-1, 1), lf = rand(.06, .2);
      this.sparks.emit(p.x, p.y, p.z, vx, vy, vz, 7, 3.4, 1, 1, lf, .018, .005, 4, 2);
      if (ST) ST.emit(p.x, p.y, p.z, vx * 1.25, vy * 1.25, vz * 1.25, 8, 3.8, 1.2, 1, lf * .95, .009, .18, 4.5, 2.2, 0, .2);
    }
    // Original smoke calls preserved verbatim in rand() count, enriched with visible propellant puff
    for (let i = 0; i < (big ? 7 : 3); i++) {
      this.smoke.emit(p.x + d.x * .2, p.y + d.y * .2, p.z + d.z * .2, d.x * rand(1.6) + rand(-.3, .3), rand(.1, .6), d.z * rand(1.6) + rand(-.3, .3), .54, .52, .50, big ? .24 : .18, rand(.6, 1.4) + .9, .07, big ? .82 : .55, -.1, 1.8);
    }
    // Lingering curling cordite smoke plume rising softly from the muzzle after the shot
    const wn = big ? 7 : 4;
    for (let i = 0; i < wn; i++) {
      const sp = fxRand(.15, big ? 1.3 : .75);
      this.smoke.emit(p.x + d.x * fxRand(.08, .32), p.y + d.y * fxRand(.05, .2) + fxRand(-.02, .02), p.z + d.z * fxRand(.08, .32), d.x * sp + fxRand(-.22, .22), fxRand(.14, .48), d.z * sp + fxRand(-.22, .22), fxRand(.46, .58), fxRand(.46, .57), fxRand(.48, .60), fxRand(.16, big ? .28 : .21), fxRand(1.8, big ? 3.2 : 2.5), fxRand(.05, .10), fxRand(.48, big ? .95 : .62), -.08, 1.35);
    }
  }
  throwFlare() { const f = this.flareObjs.reduce((a, b) => b.life < a.life ? b : a), P = this.player, d = this.cam.getWorldDirection(_v2); f.p.copy(P.eye).addScaledVector(d, .45); f.p.y -= .1; if (!Physics.free(f.p.x, f.p.z, .05, f.p.y, f.p.y + .1)) f.p.copy(P.eye); f.v.copy(d).multiplyScalar(11).add(_v1.set(P.vel.x * .5, 2.6, P.vel.z * .5)); f.life = 13; f.lit = 0; f.pulsed = false; f.m.visible = true; this.audio.flare(f.p); this.audio.whoosh(0); return true; }
  updateFlares(dt) {
    for (const f of this.flareObjs) { if (f.life <= 0) { f.li.intensity = 0; continue; } f.life -= dt; if (f.life <= 0) { f.m.visible = false; f.li.intensity = 0; continue; } f.v.y -= 13 * dt; const l = f.v.length() * dt; if (l > 1e-4) { const u = _v1.copy(f.v).normalize(), h = Physics.ray(f.p.x, f.p.y, f.p.z, u.x, u.y, u.z, l + .04); if (h) { const n = _v2.set(h.nx, h.ny, h.nz), k = f.v.dot(n); f.v.addScaledVector(n, -1.38 * k).multiplyScalar(.6); f.p.addScaledVector(n, .015); if (f.v.length() < .7) f.v.set(0, 0, 0); if (!f.pulsed) { f.pulsed = true; this.noise(f.p, 12, 'flare'); for (const z of this.horde.pool) if (z.alive && z.pos.distanceTo(f.p) < 5.5) z.stun = z.type === 'stalker' ? 2.2 : 1.1; } } else f.p.addScaledVector(f.v, dt); }
      if (f.p.y < .02) f.p.y = .02; f.m.position.copy(f.p); f.m.rotation.x += f.v.length() * dt * 3; f.m.rotation.z = PI / 2; const fl = .8 + .2 * Math.sin(this.simTime * 41) * Math.sin(this.simTime * 17); f.li.position.set(f.p.x, f.p.y + .4, f.p.z); f.li.color.setRGB(1, .13, .07); f.li.distance = 24; f.li.intensity = 62 * fl * clamp(f.life / 1.5) * clamp((13 - f.life) * 5); const i = this.atmo.points.indexOf(f.li); U.uPLIn.value[i] = this.world.indoors(f.p) ? 1 : 0;
      if (rand() < dt * 55) this.sparks.emit(f.p.x, f.p.y + .03, f.p.z, rand(-1, 1), rand(.6, 2.6), rand(-1, 1), 7, 1.3, .5, 1, rand(.2, .7), .025, .005, 4, .5); if (rand() < dt * 14) this.smoke.emit(f.p.x, f.p.y + .1, f.p.z, rand(-.2, .2), rand(.6, 1.1), rand(-.2, .2), .6, .13, .1, .09, 2.4, .12, 1.1, 0, .4);
      for (const z of this.horde.pool) if (z.alive && z.type === 'stalker' && z.stun <= 0 && z.state !== 'flee' && z.pos.distanceTo(f.p) < 9.5) z.flee(this.horde, f.p.x, f.p.z, 2.6); }
  }
  /* ---- interaction ---- */
  trade(tr) {
    const P = this.player;
    this.dialogue.once(tr.dlg);
    if (tr.id === 'arms') {
      if (tr.tier === 0 && P.parts >= 5) { P.parts -= 5; P.dmgMul = 1.25; tr.tier = 1; this.hud.say('Upgraded: Heavy Barrel (+25% dmg)', 'w'); this.audio.pickup(); }
      else if (P.parts >= 3) { P.parts -= 3; P.res.shotgun += 6; this.hud.say('Traded 3 parts → 6 shells', 'w'); this.audio.pickup(); }
      else if (P.parts >= 2) { P.parts -= 2; P.res.pistol += 12; this.hud.say('Traded 2 parts → 12 × 9mm', 'w'); this.audio.pickup(); }
      else this.audio.dry();
    } else if (tr.id === 'med') {
      if (P.health < 65 && P.parts >= 3) { P.parts -= 3; P.health = 100; this.hud.say('Traded 3 parts → Full Heal', 'w'); this.audio.heal(); }
      else if (P.parts >= 2) { P.parts -= 2; P.med++; this.hud.say('Traded 2 parts → Medkit', 'w'); this.audio.pickup(); }
      else this.audio.dry();
    } else {
      if (P.battery < 50 && P.parts >= 2) { P.parts -= 2; P.battery = Math.min(100, P.battery + 50); this.hud.say('Traded 2 parts → Battery +50%', 'w'); this.audio.pickup(); }
      else if (this.radioParts && !this.radioParts.has('booster') && P.parts >= 3) { P.parts -= 3; this.audio.pickup(); this.story.piece('booster'); }
      else if (P.parts >= 2) { P.parts -= 2; P.flare += 2; this.hud.say('Traded 2 parts → 2 Flares', 'w'); this.audio.pickup(); }
      else if (P.parts >= 1) { P.parts -= 1; P.scrap += 2; this.hud.say('Traded 1 part → 2 Scrap', 'w'); this.audio.pickup(); }
      else this.audio.dry();
    }
  }
  traderPrompt(tr) {
    const P = this.player;
    if (tr.id === 'arms') {
      if (tr.tier === 0 && P.parts >= 5) return { o: tr, text: `${tr.name}: Upgrade barrel (5 parts)`, hold: 0, go: () => this.trade(tr) };
      if (P.parts >= 3) return { o: tr, text: `${tr.name}: 6 shells (3 parts)`, hold: 0, go: () => this.trade(tr) };
      if (P.parts >= 2) return { o: tr, text: `${tr.name}: 12 × 9mm (2 parts)`, hold: 0, go: () => this.trade(tr) };
      return { o: tr, text: `${tr.name} (${tr.role}): need 2+ zombie parts`, no: 1 };
    }
    if (tr.id === 'med') {
      if (P.health < 65 && P.parts >= 3) return { o: tr, text: `${tr.name}: Full heal (3 parts)`, hold: 0, go: () => this.trade(tr) };
      if (P.parts >= 2) return { o: tr, text: `${tr.name}: Medkit (2 parts)`, hold: 0, go: () => this.trade(tr) };
      return { o: tr, text: `${tr.name} (${tr.role}): need 2+ zombie parts`, no: 1 };
    }
    if (P.battery < 50 && P.parts >= 2) return { o: tr, text: `${tr.name}: Battery +50% (2 parts)`, hold: 0, go: () => this.trade(tr) };
    if (this.radioParts && !this.radioParts.has('booster') && P.parts >= 3) return { o: tr, text: `${tr.name}: Antenna Booster (3 parts)`, hold: 0, go: () => this.trade(tr) };
    if (P.parts >= 2) return { o: tr, text: `${tr.name}: 2 flares (2 parts)`, hold: 0, go: () => this.trade(tr) };
    if (P.parts >= 1) return { o: tr, text: `${tr.name}: 2 scrap (1 part)`, hold: 0, go: () => this.trade(tr) };
    return { o: tr, text: `${tr.name} (${tr.role}): need 1+ zombie part`, no: 1 };
  }
  canHelp(hs) { const P = this.player; return hs.need === 'battery' ? P.battery >= 25 : hs.need === 'med' ? P.med >= 1 : hs.need === 'scrap' ? P.scrap >= 2 : P.flare >= 1; }
  helpHouse(hs) {
    const P = this.player; if (!this.canHelp(hs)) { this.audio.dry(); return; }
    if (hs.need === 'battery') P.battery = Math.max(0, P.battery - 25); else if (hs.need === 'med') P.med--; else if (hs.need === 'scrap') P.scrap -= 2; else P.flare--;
    hs.done = true; this.dialogue.once(hs.dlg, true); this.audio.pickup();
    if (hs.reward in { fuse: 1, freq: 1, code: 1 }) this.story.piece(hs.reward); else this.hud.say('Mr. Halpern gave you his ID tag', 'w');
  }
  takePickup(pk) {
    const P = this.player; pk.taken = true; pk.mesh.visible = false;
    const label = {
      med: () => { P.med++; return 'medkit'; },
      pistol: () => { P.res.pistol += 8; return '8 × 9mm'; },
      shotgun: () => { P.res.shotgun += 3; return '3 shells'; },
      battery: () => { P.battery = Math.min(100, P.battery + 35); return 'battery'; },
      flare: () => { P.flare++; return 'flare'; },
      scrap: () => { P.scrap += 2; return '2 scrap'; },
    }[pk.kind]();
    this.hud.say('Picked up ' + label, 'w'); this.audio.pickup(); this.dialogue.once('firstPickup');
  }
  loot(c) { const P = this.player, got = [], N = (a, b) => a + Math.floor(Math.random() * (b - a + 1)), add = (k, n, t) => { if (!n) return; if (k === 'pistol' || k === 'shotgun') P.res[k] += n; else P[k] = k === 'battery' ? Math.min(100, P.battery + n) : P[k] + n; got.push(t); }; add('scrap', N(1, 3) + (c.kind === 'supply' ? 1 : 0), 'scrap'); if (c.kind === 'medical' || (P.med === 0 && P.health < 55 && rand() < .6) || rand() < .14) add('med', 1, 'medkit'); if (c.kind === 'ammo' || rand() < .5) { const n = c.kind === 'ammo' ? N(9, 15) : N(5, 9); add('pistol', n, `${n} × 9mm`); } if (c.kind === 'ammo' || rand() < .32) { const n = c.kind === 'ammo' ? N(3, 6) : N(2, 3); add('shotgun', n, `${n} shells`); } if (rand() < .42 || P.battery < 25) add('battery', 35, 'battery'); if (rand() < .34 || (P.flare === 0 && rand() < .5)) add('flare', 1, 'flare'); this.hud.say('Found ' + got.join(', '), 'w'); this.audio.pickup(); this.dialogue.once('firstCrate'); }
  interact(dt) {
    const P = this.player, W = this.world; let best = null, bs = 1e9; const d = this.cam.getWorldDirection(_v2), test = (p, r, f, near) => { const x = p.x - P.pos.x, y = p.y - P.eye.y, z = p.z - P.pos.z, h = Math.hypot(x, z); if (h > r || Math.abs(p.y - P.pos.y) > 1.9) return; const l = Math.hypot(x, y, z) || 1, dot = (x * d.x + y * d.y + z * d.z) / l; if (dot < .5 && h > .9) return; const s = h - dot * 1.8 - (near && dot > .9 ? 1.1 : 0); if (s < bs) { bs = s; best = f(); } };
    if (P.vaultT <= 0) { this.story.interact(test); for (const hs of W.houses || []) if (!hs.done) test(hs.p, 2.6, () => this.canHelp(hs) ? { o: hs, text: `Give ${hs.needTxt} to ${hs.who}`, hold: 0, go: () => this.helpHouse(hs) } : { o: hs, text: `${hs.who} needs ${hs.needTxt}`, no: 1 }); for (const cl of W.clues || []) if (!cl.seen) test(cl.p, 2.2, () => ({ o: cl, text: `Look at ${cl.title}`, hold: 0, go: () => { cl.seen = true; this.audio.cloth(); if (cl.dlg) this.dialogue.once(cl.dlg, true); this.story.learn(cl.id); } }), true); for (const pd of W.partDrops || []) if (!pd.taken) test(pd.p, 2.3, () => ({ o: pd, text: `Harvest zombie part${pd.count > 1 ? ` (×${pd.count})` : ''}`, hold: 0, go: () => { pd.taken = true; pd.mesh.visible = false; P.parts = (P.parts || 0) + pd.count; this.hud.say(`+${pd.count} zombie part${pd.count > 1 ? 's' : ''}`, 'w'); this.audio.pickup(); } })); for (const tr of W.traders || []) test(tr.p, 2.7, () => this.traderPrompt(tr)); for (const lg of W.logs || []) if (!lg.read) test(lg.p, 2.2, () => ({ o: lg, text: `Play ${lg.title}`, hold: 0, go: () => { lg.read = true; if (lg.led) lg.led.visible = false; this.audio.pickup(); this.dialogue.once(lg.id, true); } })); const pNames = { med: 'medkit', pistol: '9mm ammo', shotgun: 'shotgun shells', battery: 'battery', flare: 'flare', scrap: 'scrap' }; for (const pk of W.pickups || []) if (!pk.taken) test(pk.p, 2.2, () => ({ o: pk, text: `Take ${pNames[pk.kind] || 'item'}`, hold: 0, go: () => this.takePickup(pk) })); for (const c of W.crates) if (!c.opened) test(_v1.set(c.p.x, c.p.y + .3, c.p.z), 2.1, () => ({ o: c, text: 'Search crate', hold: .85, start: () => { this.audio.crate(); this.noise(P.pos, 11, 'crate'); }, go: () => { c.opened = true; c.led.visible = false; if (c.items) c.items.visible = false; this.loot(c); } })); for (const D of W.doors) if (!D.broken) test(_v1.set(D.p.x, D.p.y + 1.1, D.p.z), 2.0, () => ({ o: D, text: D.open ? 'Close door' : 'Open door', hold: 0, go: () => { if (D.open && Math.hypot(D.p.x - P.pos.x, D.p.z - P.pos.z) < .75) return;   // never close a door on yourself
      D.open = !D.open; D.c.off = D.open; this.audio.door(D.p); this.noise(D.p, 6, 'door'); } })); const pw = Math.ceil(this.power); test(W.gen.p, 2.7, () => pw >= 98 ? { o: W.gen, text: `Generator fuelled (${pw}%)`, no: 1 } : P.scrap >= 2 ? { o: W.gen, text: this.power > 0 ? `Repair generator, 2 scrap (${pw}%)` : 'Restart generator, 2 scrap', hold: 1.9, start: () => { this.audio.generator(); this.noise(P.pos, 9, 'gen'); }, go: () => { P.scrap -= 2; const off = this.power <= 0; this.power = Math.min(100, this.power + 34); this.powWarn = false; this.audio.generator(); this.hud.say(off ? 'UV perimeter back online' : 'Generator repaired', 'w'); } } : { o: W.gen, text: `Generator at ${pw}%. Repair needs 2 scrap`, no: 1 }); test(W.bench, 2.3, () => P.scrap >= 3 ? { o: W.bench, text: `Craft ${this.craftNext()[0]}, 3 scrap`, hold: 1.4, start: () => this.audio.crate(), go: () => { const [n, f] = this.craftNext(); P.scrap -= 3; f(); this.hud.say('Crafted ' + n, 'w'); this.audio.pickup(); } } : { o: W.bench, text: 'Workbench needs 3 scrap', no: 1 }); }
    const same = best && this.focus && best.o === this.focus.o; this.focus = best; if (!same) { this.holdT = 0; this.begun = false; } const use = this.input.use; if (!use) { this.holdT = 0; this.begun = false; this.latch = false; return; } if (!best || best.no || this.latch) { if (best && best.no && !this.latch) { this.latch = true; this.audio.dry(); } return; } if (!best.hold) { this.latch = true; best.go(); return; } if (!this.begun) { this.begun = true; best.start && best.start(); } this.holdT += dt / best.hold; if (this.holdT >= 1) { this.holdT = 0; this.latch = true; best.go(); }
  }
  craftNext() { const P = this.player; return P.med === 0 ? ['a medkit', () => P.med++] : P.flare === 0 ? ['2 flares', () => { P.flare += 2; }] : P.res.shotgun < 6 ? ['4 shells', () => { P.res.shotgun += 4; }] : ['12 × 9mm', () => { P.res.pistol += 12; }]; }
  /* ---- cycle ---- */
  advance(dt) {
    this.runTime += dt; this.time += dt; if (this.time >= CYCLE.total) { this.time -= CYCLE.total; } const ph = Atmosphere.phase(this.time), H = this.hud; if (ph !== this.phase) { this.phase = ph; if (ph === 'dusk') { this.audio.siren(new V3(22, 16, 21)); H.banner('DUSK SIREN', 'Thirty-five seconds of light left. Get to the shelter.', 6, 'r'); this.dialogue.once('dusk', true); } else if (ph === 'night') { this.nightNo++; this.rainWant = rand() < .75 ? rand(.45, 1) : 0; H.banner(`NIGHT ${this.nightNo}`, 'They can see in the dark. You cannot.', 5, 'r'); this.audio.sting(); this.bolt = 6; this.dialogue.once('night1', true); } else if (ph === 'dawn') { this.nights++; if (this.nightNo >= LAST_DAY) { this.story.purge(); return; } this.rainWant = 0; H.banner('SUNRISE', `You survived night ${this.nightNo}. The hunters are burning off.`, 5.5); this.audio.dawn(); this.world.restock(.7); this.dialogue.once('dawn', true); } else if (ph === 'day') { this.dayNo = this.nightNo + 1; const left = LAST_DAY - this.dayNo; H.banner(`DAY ${this.dayNo} OF ${LAST_DAY}`, left > 0 ? `${left + 1} dawns until the bombing. ${this.story.goal()}.` : 'The last day. The planes come at dawn. Make the call tonight.', 6, left > 0 ? '' : 'r'); this.story.save(); H.say('Checkpoint saved', 'w'); if (this.dayNo === 2) this.dialogue.once('day2', true); else if (this.dayNo === 4) this.dialogue.once('day4', true); else if (this.dayNo === 7) this.dialogue.once('act2', true); else if (this.dayNo === 10) this.dialogue.once('day10', true); else if (this.dayNo === 14) this.dialogue.once('act3', true); else if (this.dayNo === 18) this.dialogue.once('day18', true); } }
    const pw = this.power; if (!this.story.final) this.power = Math.max(0, pw - dt * (ph === 'night' ? .42 : .1)); this.story.update(dt); if (this.state !== 'PLAYING') return; if (this.power < 20 && !this.powWarn) { this.powWarn = true; H.say('Shelter UV is failing. Repair the generator.', 'r'); this.dialogue.once('genLow', true); } if (pw > 0 && this.power <= 0) { H.banner('UV OFFLINE', 'Nothing is keeping them out of the shelter.', 4.5, 'r'); this.audio.thunder(); this.dialogue.once('genOff', true); }
    const P = this.player; if (P.alive) { if (this.kills >= 1) this.dialogue.once('firstKill'); if (P.health < 35) this.dialogue.once('lowHealth'); if (Math.hypot(P.pos.x - 22, P.pos.z - 21.5) < 11) this.dialogue.once('nearShelter'); if (Math.hypot(P.pos.x - 1.6, P.pos.z + 21) < 9) this.dialogue.once('nearBus'); if (Math.hypot(P.pos.x + 26, P.pos.z - 17) < 9) this.dialogue.once('nearTriage'); if (Math.abs(P.pos.x) > 74 || Math.abs(P.pos.z) > 74) this.dialogue.once('nearWall'); }
    if (this.atmo.dark > .6 && (this.bolt -= dt) <= 0) { this.bolt = rand(48, 120); if (this.rainWant > 0) { this.atmo.strike(); this.audio.thunder(); } } this.hordeT = this.director.wave.length || (this.hordeT > 0 ? this.hordeT - dt : 0) ? Math.max(this.hordeT, this.director.wave.length ? 9 : 0) : 0;
    for (let i = this.timers.length - 1; i >= 0; i--) { const t = this.timers[i]; if ((t.t -= dt) <= 0) { this.timers.splice(i, 1); t.f(); } }
  }
  /* ---- camera ---- */
  updateCamera(dt) {
    const P = this.player, c = this.cam, tr = this.trauma = Math.max(0, this.trauma - dt * 1.5), sh = tr * tr, t = this.simTime * 31, n1 = Math.sin(t * 1.1) * Math.sin(t * .37 + 1), n2 = Math.sin(t * .93 + 2) * Math.sin(t * .41), n3 = Math.sin(t * 1.27 + 4) * Math.sin(t * .29); this.camT = clamp(this.camT + (this.wantTps ? 1 : -1) * dt / .42); const k = sstep(0, 1, this.camT); this.shX = damp(this.shX, this.shoulder, 9, dt);
    const bA = P.bobA * lerp(1, .22, k) * (1 - P.ads * .7), bx = -Math.sin(P.bobT - .2) * .022 * bA, by = -(.5 + .5 * Math.cos(P.bobT * 2 - .5)) * .034 * bA, lean = -(P.vel.x * Math.cos(P.yaw) - P.vel.z * Math.sin(P.yaw)) * .0042; const dead = P.alive ? 0 : sstep(0, .9, P.deadT); const vz = P.vaultT > 0 ? Math.sin(P.vaultT * PI) : 0;
    c.rotation.set(P.pitch + sh * n1 * .06 - P.landDip * .035 * (1 - k) - vz * .13 * (1 - k) + dead * .35, P.yaw + sh * n2 * .05, lean + sh * n3 * .06 + P.roll + bx * lerp(.16, .55, k) + vz * .07 * (1 - k) + dead * 1.15 * (1 - k), 'YXZ'); const f = c.getWorldDirection(_v3), rt = _v2.set(Math.cos(P.yaw), 0, -Math.sin(P.yaw)); const ey = lerp(P.eye.y, P.pos.y + .28, dead * (1 - k)), ex = P.eye.x + rt.x * bx, ez = P.eye.z + rt.z * bx;
    // critically damped follow of the shoulder pivot
    const w = 17, tgx = P.pos.x, tgy = P.pos.y + lerp(1.6, 1.12, P.crouchT) - P.landDip * .1, tgz = P.pos.z; for (const [a, g] of [['x', tgx], ['y', tgy], ['z', tgz]]) { const d = this.pivot[a] - g, tmp = (this.pivV[a] + w * d) * dt, e = Math.exp(-w * dt); this.pivV[a] = (this.pivV[a] - w * tmp) * e; this.pivot[a] = g + (d + tmp) * e; } if (this.pivot.distanceTo(P.pos) > 4) this.pivot.set(tgx, tgy, tgz);
    if (k > .001) {
      const cast = (ox, oy, oz, dx, dy, dz, L) => { let m = L; for (const [u, v] of [[0, 0], [.17, .1], [-.17, .1], [.17, -.1], [-.17, -.1]]) { const h = Physics.ray(ox + rt.x * u, oy + v, oz + rt.z * u, dx, dy, dz, L + .2, 'cam'); if (h) m = Math.min(m, Math.max(0, h.t - .2)); } return m; };
      const side = .52 * this.shX * lerp(1, .84, P.ads), sg = Math.sign(side) || 1, sm = cast(this.pivot.x, this.pivot.y, this.pivot.z, rt.x * sg, 0, rt.z * sg, Math.abs(side)); const sx = this.pivot.x + rt.x * sg * sm, sy = this.pivot.y + .1, sz = this.pivot.z + rt.z * sg * sm; let L = lerp(lerp(2.75, 3.1, clamp((P.speed - 4) / 2)), 1.6, P.ads) + dead * 1.5; if (f.y > .05) L = Math.min(L, Math.max(.95, (sy - P.pos.y - .95) / f.y));     // looking up: shorten the boom rather than sink to the ground
      const m = cast(sx, sy, sz, -f.x, -f.y, -f.z, L); this.camD = m < this.camD ? m : damp(this.camD, m, 6, dt); const cx = sx - f.x * this.camD, cy = sy - f.y * this.camD + by * .5, cz = sz - f.z * this.camD; c.position.set(lerp(ex, cx, k), lerp(ey + by, cy, k), lerp(ez, cz, k)); if (c.position.y < .2) c.position.y = .2; else c.position.addScaledVector(f, (Math.cos(P.bobT * 2) * .014 + Math.cos(P.bobT) * .007) * P.bobA * k * (1 - P.ads)); }
    else c.position.set(ex, ey + by, ez); const gun = !WPN[P.weapon].melee, fv = lerp(lerp(74, gun ? WPN[P.weapon].fov : 72, P.ads), lerp(66, gun ? 48 : 60, P.ads), k) + (P.sprinting ? 5 : 0); this.fov = damp(this.fov || 74, fv, 11, dt); if (Math.abs(this.fov - c.fov) > .02) { c.fov = this.fov; c.updateProjectionMatrix(); } c.updateMatrixWorld(true);
    const vis = k > .28 && this.camD > .72; P.rig.root.visible = vis; this.vm.root.visible = k < .22 && P.alive;
    // crosshair truth: what would a perfectly centred shot hit?
    const o = this.rayOrigin(_hA2), d = c.getWorldDirection(_hB2), W = Physics.ray(o.x, o.y, o.z, d.x, d.y, d.z, 60), wt = W ? W.t : 60, mel = !gun, z = this.horde.ray(o, d, mel ? Math.min(wt, 2.6) : wt), dist = z ? z.t : wt; P.aimP.copy(o).addScaledVector(d, dist); this.aimHot = !!z; this.aimBlock = false; if (k > .5 && gun) { const mz = _v1.set(P.eye.x, P.eye.y - .15, P.eye.z), q = _v2.subVectors(P.aimP, mz), l = q.length(); q.divideScalar(l); const b = l > 1 ? Physics.ray(mz.x, mz.y, mz.z, q.x, q.y, q.z, l - .5) : null; this.aimBlock = !!b; }
    // torch: chest-mounted in 3P, held beside the eye in 1P, always converging on the aim point
    const F = this.atmo.flash, lp = F.position; lp.set(lerp(P.eye.x + rt.x * .30 + d.x * .22, P.pos.x - rt.x * .15 - Math.sin(P.yaw) * .24, k), lerp(P.eye.y - .26 + d.y * .22, P.pos.y + lerp(1.44, 1.0, P.crouchT), k), lerp(P.eye.z + rt.z * .30 + d.z * .22, P.pos.z - rt.z * .15 - Math.cos(P.yaw) * .24, k)); if (!Physics.free(lp.x, lp.z, .02, lp.y - .02, lp.y + .02)) lp.set(P.eye.x, lp.y, P.eye.z); const far = Math.max(dist, 5); { const L = this.fdir || (this.fdir = d.clone()); L.lerp(d, this.dbg ? 1 : 1 - Math.exp(-13 * dt)).normalize(); F.target.position.copy(lp).addScaledVector(L, far).lerp(_v1.copy(o).addScaledVector(L, far), .85); }   /* the beam trails the view slightly */ F.target.updateMatrixWorld(); F.intensity = P.lightV * 100 * lerp(0.360, 1, clamp((dist - .8) / 6)) * (1 - .8 * this.fear.torchDip);   /* the eye stops down when the spot is close */ const litNow = F.intensity > .5; if (litNow && !this._wasLit) F.shadow.needsUpdate = true; this._wasLit = litNow; F.visible = true; { const b = this.atmo.bounce, q = Math.min(dist, 9); b.position.copy(o).addScaledVector(d, Math.max(.4, q - .7)); b.color.setRGB(1, .93, .8); b.intensity = P.lightV * 1.7 / (1 + q * .22); } F.castShadow = true;
  }
  titleCamera(dt) { this.titleT += dt; const a = this.titleT * .055 + .6, c = this.cam, r = 7.6 + Math.sin(this.titleT * .09) * .8; c.position.set(Math.cos(a) * r, 3.1 + Math.sin(this.titleT * .13) * 1.1, Math.sin(a) * r); c.up.set(0, 1, 0); c.lookAt(-Math.cos(a) * 9, 2.4, -Math.sin(a) * 9); if (Math.abs(c.fov - 58) > .1) { c.fov = this.fov = 58; c.updateProjectionMatrix(); } c.updateMatrixWorld(true); this.atmo.flash.intensity = 0; this.atmo.bounce.intensity = 0; }
  /* ---- F8: five frozen, seeded reference views for before/after comparison ---- */
  debugNext() { const i = this.dbg ? this.dbg.i + 1 : 0; if (i >= DEBUG_VIEWS.length) return this.debugExit(); if (!this.dbg) this.debugSave(); this.debugStage(i); }
  debugSave() {
    const P = this.player, s = { i: 0, g: {}, p: {}, v: {}, u: U.uTime.value, pool: this.horde.pool, rain: this.weather.level, power: this.power }; for (const k of ['state', 'time', 'phase', 'nightNo', 'camT', 'wantTps', 'trauma', 'simTime', 'shoulder', 'shX', 'rainWant', 'muzT']) s.g[k] = this[k]; for (const k in P) { const v = P[k]; if (v === null || typeof v !== 'object') s.p[k] = v; else if (v.isVector3) s.v[k] = v.clone(); } s.act = P.act; this.dbg = s; this.dbgPool = this.dbgPool || Array.from({ length: 8 }, (_, i) => new Zombie(MAXZ + i)); this.horde.pool = this.dbgPool; for (const c of ['title', 'pause', 'over']) $('#' + c).style.visibility = 'hidden'; $('#hud').style.visibility = 'hidden'; this.input.clear(); if (this.state === 'PLAYING') { this.state = 'PAUSED'; this.input.release(); }
  }
  debugExit() { const s = this.dbg, P = this.player; this.horde.pool = s.pool; Object.assign(this, s.g); Object.assign(P, s.p); P.act = s.act; for (const k in s.v) P[k].copy(s.v[k]); U.uTime.value = s.u; this.weather.level = s.rain; this.power = s.power; this.dbg = null; for (const c of ['title', 'pause', 'over']) $('#' + c).style.visibility = ''; $('#hud').style.visibility = ''; this.smoke.clear(); this.sparks.clear(); if (this.state === 'PLAYING') { this.state = 'PAUSED'; this.show('pause'); } this.atmo.setTime(this.time); this.horde.sync(this.atmo.dark); }
  debugStage(i) {
    const V = DEBUG_VIEWS[i], P = this.player, H = this.horde, rnd = Math.random; this.dbg.i = i; Math.random = mulberry(1337 + i);
    try {
      for (const z of H.pool) { z.active = false; z.dead = false; } this.smoke.clear(); this.sparks.clear(); this.time = V.t; this.phase = Atmosphere.phase(V.t); this.power = 90; this.trauma = 0; this.muzT = 0; this.wantTps = false; this.camT = 0; this.simTime = 40; U.uTime.value = 40; this.weather.level = this.rainWant = V.rain || 0; H.time = 40;
      let [x, z, yaw] = V.at || [0, 0, 0]; if (V.shop !== undefined) { const I = this.world.interiors[V.shop], c = Math.cos(I.yaw), s = Math.sin(I.yaw), [lx, lz, a] = V.local; x = I.x + c * lx + s * lz; z = I.z - s * lx + c * lz; yaw = I.yaw + a; }
      P.pos.set(x, Physics.support(x, z, .2, .5, .4), z); P.vel.set(0, 0, 0); P.yaw = yaw; P.pitch = V.pitch || 0; P.act = null; P.ads = 0; P.fireT = 9; P.equipT = 0; P.crouchT = 0; P.landDip = 0; P.vaultT = 0; P.bobT = 0; P.bobA = 0; P.roll = 0; P.recoilP = P.recoilY = 0; P.hurtT = 0; P.health = 100; P.alive = true; P.stamina = 100; P.sprinting = false; P.speed = 0; P.lookDX = P.lookDY = 0; P.time = 40; P.battery = 90; P.lightOn = !!V.light; P.lightV = V.light ? 1 : 0; P.weapon = V.weapon || 'pipe'; P.mag.pistol = 12; P.eyePos(); this.stop = 0; this.fov = 0;
      for (const [type, d, o, turn, ag] of V.z || []) { const q = H.pool.find(k => !k.active), f = P.fwd.clone(), px = x + f.x * d - f.z * o, pz = z + f.z * d + f.x * o; q.spawn(type, new V3(px, Physics.support(px, pz, .2, .5, .4), pz), 'wander'); q.yaw = P.yaw + PI + turn; q.gait = 1.1 + d; q.spd = 1; q.ag = ag; q.stagger = 0; q.wake = 0; for (let k = 0; k < 40; k++) { q.state = 'wander'; q.spd = .9; q.pose(1 / 60, H); } }
      for (let k = 0; k < 90; k++) { this.updateCamera(1 / 60); this.vm.update(1 / 60, P); } this.vm.root.visible = !!V.weapon; P.rig.root.visible = false; this.atmo.setTime(V.t); this.atmo.update(1 / 60, this.cam.position, this.world, 90, 40); H.sync(this.atmo.dark); for (let k = 0; k < 150; k++) { this.ambient(1 / 30); this.smoke.update(1 / 30); this.sparks.update(1 / 30); } for (let k = 0; k < 3; k++) this.present(1e-6, 0);
    } finally { Math.random = rnd; }
  }
  /* ---- loop ---- */
  tick(raw) {
    if (this.dbg) { this.present(0, 0); return; }
    const S = this.state; this.voice.sync(S === 'ENDING' ? 'PLAYING' : S); let dt = raw; U.uTime.value += S === 'PAUSED' ? 0 : dt; const P = this.player;
    if (S === 'PLAYING') { if (this.stop > 0) { this.stop -= raw; dt = raw * .06; } this.simTime += dt; this.advance(dt); P.update(dt, this.input); this.interact(dt); this.horde.update(dt); this.director.update(dt); this.fear.update(dt); this.simFx(dt); this.updateCamera(raw); this.vm.update(dt, P); if (this.camT > 0) P.animate(dt); this.dialogue.update(raw); this.hud.update(raw); const fv = this._fearVig; if (fv) { const lowH = clamp(1 - P.health / 42), dread = this.fear.level || 0, pulse = .55 + .45 * Math.sin(this.simTime * (4.5 + lowH * 4.5)); fv.style.opacity = clamp(Math.max(lowH * .85, dread * .5) * pulse, 0, .82).toFixed(3); } }
    else if (S === 'OVER') { this.overT += raw; dt = raw * .35; this.simTime += dt; this.horde.update(dt, false); this.simFx(dt); this.wantTps || (P.deadT += raw); P.vel.multiplyScalar(.9); this.updateCamera(raw); if (this.wantTps) P.animate(raw); if (this.overT > 1.7 && $('#over').classList.contains('hidden')) { this.input.release(); this.show('over'); $('#again').focus(); } }
    else if (S === 'ENDING') this.story.updateEnding(raw); else if (S === 'PURGE') this.story.updatePurge(raw);
    else if (S === 'TITLE') { this.simTime += dt; this.horde.update(dt, false); this.simFx(dt); this.titleCamera(dt); if (rand() < dt * .035) this.atmo.strike(); }
    this.present(S === 'PAUSED' || S === 'WON' || S === 'PURGED' ? 0 : dt, raw);
  }
  /** Continuous emitters: barrel smoke and embers, vent steam, breath in cold air. */
  ambient(dt) {
    const c = this.cam.position, S = this.smoke, W = this.world, cold = this.atmo.dark > .3, near = (p, r) => (p.x - c.x) ** 2 + (p.z - c.z) ** 2 < r * r; for (const p of W.flamePos) if (near(p, 34)) { if (rand() < dt * 4) S.emit(p.x + rand(-.08, .08), p.y + .55, p.z + rand(-.08, .08), rand(-.1, .1), rand(.7, 1.1), rand(-.1, .1), .16, .15, .145, .26, rand(2.6, 4), .22, 1.25, -.05, .35); if (rand() < dt * 7) this.sparks.emit(p.x + rand(-.15, .15), p.y + .3, p.z + rand(-.15, .15), rand(-.4, .5), rand(1, 2.6), rand(-.4, .4), 6, 1.9, .35, 1, rand(.6, 1.6), .02, .004, -.4, .6); }
    if (W.vents) for (const p of W.vents) if (near(p, 40) && rand() < dt * 7) S.emit(p.x + rand(-.25, .25), p.y, p.z + rand(-.25, .25), rand(-.12, .2), rand(.55, 1), rand(-.12, .12), .75, .77, .8, .2, rand(2.2, 3.6), .25, 1.35, -.02, .3);
    if (cold && this.state !== 'TITLE' && this.player.alive) { const P = this.player; if ((this.brT = (this.brT || 0) - dt * (P.speed > 4 ? 2.1 : 1)) <= 0) { this.brT = 3; const d = this.cam.getWorldDirection(_v1), k = this.camT > .5; for (let i = 0; i < 4; i++) S.emit(P.eye.x + d.x * (k ? .16 : .5), P.eye.y - (k ? .1 : .2), P.eye.z + d.z * (k ? .16 : .5), d.x * rand(.3, .6) + P.vel.x * .8, rand(.02, .12), d.z * rand(.3, .6) + P.vel.z * .8, .8, .82, .86, k ? .13 : .055, rand(.9, 1.5), .05, .34, -.05, 1.4); } }
    if (cold) for (const z of this.horde.pool) if (z.alive && near(z.pos, 15) && (z.brT = (z.brT ?? rand(3)) - dt) <= 0) { z.brT = rand(2.2, 3.6); const fx = -Math.sin(z.yaw), fz = -Math.cos(z.yaw); for (let i = 0; i < 4; i++) S.emit(z.headW.x + fx * .17, z.headW.y - .04, z.headW.z + fz * .17, fx * rand(.3, .7) + z.vel.x * .7, rand(0, .1), fz * rand(.3, .7) + z.vel.z * .7, .75, .77, .8, .14, rand(.8, 1.4), .06, .4, -.04, 1.5); }
  }
  simFx(dt) { this.ambient(dt); this.world.update(dt); this.survivors.update(dt); this.updateFlares(dt); this.smoke.update(dt); this.sparks.update(dt); this.blood.update(dt); this.casings.update(dt); for (const t of this.tr) if (t.t > 0 && (t.t -= dt) <= 0) t.m.visible = false; if (this.muzT > 0) { this.muzT -= dt; this.atmo.muzzle.intensity = this.muzT > 0 ? this.muzI : 0; if (this.muzT <= .02) this.flashQ.visible = false; } else { this.atmo.muzzle.intensity = 0; this.flashQ.visible = false; } }
  present(dt, raw) {
    const A = this.atmo, P = this.player, c = this.cam.position, play = this.state !== 'TITLE' || !!this.dbg; this.world.cull(c); this.scatter.update(c, this.cam.getWorldDirection(_v1)); if (dt) { A.setTime(this.time); if (this.state === 'TITLE' && !this.dbg) { this.scene.fog.color.setRGB(.011, .0145, .0165); this.scene.fog.density = .034; A.k.fog.copy(this.scene.fog.color); } A.lampI = this.fear.lampI; A.lampDip = this.fear.lampDip; A.update(dt, c, this.world, this.state === 'TITLE' ? 100 : this.power, this.simTime); } const lv = play ? P.lightV : 0; this.weather.update(dt, c, A, A.flash, lv, this.state === 'TITLE' ? .5 : this.rainWant, sstep(0, 1, this.camT), this.canvas.height * .9);
    U.uWet.value = damp(U.uWet.value, clamp(Math.max(this.weather.level * 1.25, 1.1 * A.dark)), dt ? .25 : 1e4, dt || 1); const mf = this.muzT > 0 ? .8 : 0, ind = this.world.indoors(c); U.uVM.value.setRGB(.045 + lv * .10 + mf, .046 + lv * .096 + mf * .75, .046 + lv * .088 + mf * .5).multiplyScalar(lerp(1, .62, this.camT) * lerp(1, mf ? 1 : .34, A.dark)); let anyFlare = false; for (let i = 0; i < this.flareObjs.length; i++) if (this.flareObjs[i].life > 0) { anyFlare = true; break; } const lit = clamp(this.hemi() * (ind ? .25 : 1) + lv * .4 + mf + (anyFlare ? .25 : 0), .025, 1.1); this.smoke.u.lit.value = lit; for (const p of [this.smoke, this.sparks]) { p.u.h.value = this.canvas.height * .9; p.u.fogC.value.copy(A.k.fog); p.u.den.value = this.scene.fog.density; }
    // four nearest real lights tint smoke and mist (allocation-free)
    { const S = this.smoke.u, hu = this.smoke.hard.u; hu.lit.value = lit; hu.h.value = this.canvas.height * .9; hu.fogC.value.copy(A.k.fog); hu.den.value = this.scene.fog.density; const L = this._nearL; L.length = 0; for (let i = 0; i < A.points.length; i++) { const q = A.points[i]; if (q.intensity > .5 && q !== A.bounce) L.push(q); } L.sort((a, b) => a.position.distanceToSquared(c) - b.position.distanceToSquared(c)); for (let i = 0; i < 4; i++) { const q = L[i]; if (q) { S.lp.value[i].copy(q.position); S.lc.value[i].copy(q.color).multiplyScalar(q.intensity * .1); } else S.lc.value[i].setRGB(0, 0, 0); } S.fp.value.copy(A.flash.position); S.fd.value.subVectors(A.flash.target.position, A.flash.position).normalize(); S.fi.value = lv; S.lit.value = this.hemi() * (ind ? .2 : 1) * .55 + (this.muzT > 0 ? .5 : 0) + .02; const mu = this.mist.u; mu.cam.value.copy(c); mu.amt.value = ind && play ? .12 : lerp(.55, .6, A.dark) * (1 + this.weather.level * .25); mu.col.value.copy(A.k.fog).multiplyScalar(1.25).addScalar(.004); this.weather.dust.material.uniforms.ind.value = ind && play ? .4 + A.dark * .2 : 0; }
    { const far = clamp(Math.ceil(2.8 / this.scene.fog.density / 5) * 5, 80, 420); if (far !== this.cam.far) { this.cam.far = far; this.cam.updateProjectionMatrix(); } }
    const u = this.post.fin.uniforms; u.exp.value = A.exposure * (this.state === 'TITLE' && !this.dbg ? 1.7 : 1); u.hurt.value = P.hurtT * (play ? 1 : 0); u.crit.value = play ? clamp(1 - P.health / 34) * (.75 + .25 * Math.sin(this.simTime * 6)) : 0; u.night.value = A.night; this.audio.update(raw, this.cam, { indoor: ind && play, night: A.dark, rain: this.weather.level, threat: clamp(this.horde.count(z => z.state === 'chase') / 9), power: this.state === 'TITLE' ? 0 : this.power, health: play ? P.health : 100, alive: P.alive, paused: this.state === 'PAUSED' || this.state === 'WON' || this.state === 'PURGED' }); this.renderer.info.reset(); const ttl = this.state === 'TITLE' && !this.dbg, act = P.act, sw = act && act.k === 'swing' ? Math.sin(clamp((act.t / act.slow - WPN.pipe.wind * .9) / (WPN.pipe.swing * 1.3)) * PI) : 0, bl = this.blurOn && this.allowBlur && this.state === 'PLAYING'; this.swingV.set(bl ? -sw * P.swingSide : 0, bl ? sw * .5 : 0); this.gpu.begin(); this.post.render(this.scene, this.cam, this.fxScene, { time: U.uTime.value % 100, dof: !this.allowDof ? 0 : ttl ? .5 : this.state === 'PLAYING' ? P.ads * (WPN[P.weapon].melee ? 0 : lerp(.34, .12, this.camT)) : 0, ads: !ttl, focus: ttl ? 9 : Math.max(2.5, P.aimP.distanceTo(c)), blur: bl && P.sprinting ? clamp((P.speed - 3.6) / 1.6) : 0, swing: this.swingV }); this.gpu.end();
  }
  hemi() { return this.atmo.hemi.intensity * .62; }
  /**
   * Keeps play smooth by trading internal resolution, inside the range the chosen setting allows.
   * Down: only when frames really arrive late and the GPU is the reason. Up: when measured GPU time shows room.
   * Effects are switched off only if the lowest resolution is still not enough, and come back first.
   */
  adapt(ms) {
    if (this.state !== this.lastState) { this.lastState = this.state; this.settle = 1500; } if ((this.settle -= ms) > 0) { this.ft = 16.7; return; }     // the first moments of a run say nothing about steady speed
    this.ft = lerp(this.ft, Math.min(ms, 60), .06); if (this.state === 'PAUSED') return;
    this.qT += ms; const Q = this.Q, gpu = this.gpu.ms, late = this.ft > 18.6 && (gpu === null || gpu > 11.5);
    if (late && this.qT > (this.ft > 24 ? 500 : 900)) {
      this.qT = 0; this.goodT = 0; if (this.probing) { this.probeWait = Math.min(60000, this.probeWait * 2); this.probing = false; }
      if (this.q > Q.min + .01) this.scaleTo(Math.max(Q.min, this.q * clamp(Math.sqrt(15.5 / this.ft), .8, .94))); else if (this.shed < 4) { this.shed++; this.applyShed(); }
      this.ft = 16.7; return;
    }
    this.goodT = this.ft < 17.6 ? this.goodT + ms : 0;
    const sure = gpu !== null && gpu < 11, room = this.goodT > (sure ? 2500 : this.probeWait);     // not sure (GPUs also slow their clock when idle): try a step now and then, less often each time it fails
    if (room && (this.shed || this.q < Q.scale - .01)) { this.goodT = 0; this.qT = 0; this.probing = !sure; if (this.shed) { this.shed--; this.applyShed(); } else this.scaleTo(Math.min(Q.scale, this.q + .05)); }
  }
  /** Last resort, in order: motion blur, depth of field, AO, particles. Zombies and materials are never touched. */
  applyShed() { const n = this.shed, Q = this.Q; this.allowBlur = n < 1; this.allowDof = n < 2 && Q.dof; this.post.world.aoOn = Q.ao && n < 3; this.partK = Q.part * (n < 4 ? 1 : .6); this.mist.g.instanceCount = Math.round(this.mist.n * this.partK); }
  setQuality(k) { const Q = this.Q = QUALITY[k] || QUALITY.medium; this.quality = k; this.shed = 0; this.world.lodK = Q.lod; this.scatter.k = Q.scatter; this.scatter.last.x = 1e9; this.horde.lodK = Q.lod; U.uSSR.value = Q.ssr; const s = this.atmo.sun.shadow; if (s.mapSize.x !== Q.shadow) shadowTarget(this.atmo.sun, Q.shadow, 'uSunSh'); this.applyShed(); this.goodT = 0; this.qT = 0; this.probeWait = 6000; this.probing = false; this.settle = 1500; this.scaleTo(Q.now || Q.start); this.saveOpts(); }
  setMute(v) { this.audio.muted = v; $('#muted').classList.toggle('hidden', !v); this.saveOpts(); }
  setBlur(v) { this.blurOn = v; this.saveOpts(); }
  saveOpts() { for (const b of document.querySelectorAll('[data-q]')) b.setAttribute('aria-pressed', b.dataset.q === this.quality); for (const b of document.querySelectorAll('[data-mb]')) { b.setAttribute('aria-pressed', !!this.blurOn); b.textContent = 'Motion blur ' + (this.blurOn ? 'on' : 'off'); } for (const b of document.querySelectorAll('[data-snd]')) { b.setAttribute('aria-pressed', !this.audio.muted); b.textContent = 'Sound ' + (this.audio.muted ? 'off' : 'on'); } try { localStorage.setItem('nightfall.gfx', JSON.stringify({ q: this.quality, mb: this.blurOn, mute: this.audio.muted })); } catch (e) { /* storage blocked: settings last for this tab */ } }
  run() { let last = performance.now(); const f = (t) => { requestAnimationFrame(f); const ms = Math.max(0, t - last); last = t; if (this.manual) return; if (ms < 250) this.adapt(ms); this.tick(Math.min(ms / 1000, .05)); }; requestAnimationFrame(f); }
}
/** Average GPU time per frame, from the browser's timer queries. `ms` stays null where they are not offered. */
class GpuClock {
  constructor(gl) { this.gl = gl; this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'); this.ms = null; this.free = []; this.wait = []; this.on = false; this.n = 0; }
  begin() { const { gl, ext } = this; if (!ext || this.wait.length > 5 || this.n++ % 3) return; const q = this.free.pop() || gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); this.wait.push(q); this.on = true; }
  end() {
    const { gl, ext } = this; if (this.on) { gl.endQuery(ext.TIME_ELAPSED_EXT); this.on = false; }
    while (this.wait.length && gl.getQueryParameter(this.wait[0], gl.QUERY_RESULT_AVAILABLE)) { const q = this.wait.shift(), t = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; this.free.push(q); if (!gl.getParameter(ext.GPU_DISJOINT_EXT) && t > .05 && t < 200) this.ms = this.ms === null ? t : lerp(this.ms, t, .12); }
  }
}
// scale = sharpest internal resolution, start = where it begins, min = the lowest it may drop to
const QUALITY = {
  low:    { scale: .66, start: .62, min: .48, ao: false, dof: false, ssr: 8,  shadow: 1024, scatter: .55, lod: .7, part: .5 },
  medium: { scale: .85, start: .73, min: .50, ao: true,  dof: true,  ssr: 14, shadow: 2048, scatter: .85, lod: .9, part: 1 },
  high:   { scale: 1, start: .85, min: .56,  ao: true,  dof: true,  ssr: 28, shadow: 2048, scatter: 1,   lod: 1.15, part: 1 },
};
const DEBUG_VIEWS = [   // at: [x, z, yaw] · z: [type, distance, offset, turn, aggression]
  { name: 'street-dusk', t: 153, at: [3.4, 11, .3], pitch: .07, z: [['shambler', 11, -1.6, .3, 0], ['runner', 17, 2.5, -.4, .4], ['shambler', 22, .5, .1, 0]] },
  { name: 'street-night', t: 228, at: [3.4, 11, .3], pitch: .05, rain: 1, z: [['shambler', 11, -1.6, .3, 0], ['brute', 15, 1.6, -.2, 0], ['stalker', 19, -3, .2, 1]] },
  { name: 'interior-flashlight', t: 228, shop: 7, local: [0, 3.1, .12], pitch: -.06, light: 1 },
  { name: 'zombie-3m', t: 146, at: [-1.6, 24, -.06], pitch: -.1, z: [['shambler', 3, .15, .28, .6], ['brute', 7, -2.6, .3, 0], ['runner', 6, 1.9, -.35, .5], ['stalker', 7.5, 3.8, -.4, .6]] },
  { name: 'weapon', t: 153, at: [3.4, 11, .3], pitch: -.03, weapon: 'shotgun', light: 1 },
];
const _hA2 = new V3(), _hB2 = new V3();


export { Game };
