import * as THREE from 'three';
import { PI, TAU, V3, _c1, clamp, damp, lerp, mulberry, sstep } from './core.js';
import { BoxG, SphG } from './geometry.js';
import { M, N_POINT, N_POOL, U, shadowTarget } from './materials.js';
import { Tex } from './textures.js';
import { World } from './world.js';

/* ============================================================================
   8. SKY, LIGHTING RIG AND DAY / DUSK / NIGHT CYCLE
   Light count is constant (1 hemi, 1 sun/moon, 1 flashlight, 8 points) so
   materials never recompile mid-game. Up to ~60 world light *sources* share five
   pooled point lights, faded by distance rank so hand-offs are not visible.
   ========================================================================== */
const CYCLE = { day: 140, dusk: 35, night: 150, dawn: 15 }; CYCLE.total = 340; CYCLE.start = 62;
const PAL = {   // keyframes, colours as sRGB hex. Fog is the horror: by day ash closes the street at 35-60 m, by night it is simply the dark
  day:   { fog: 0x7b7c70, den: .0300, top: 0x5f625b, hor: 0x85867a, hs: 0x9a9f94, hg: 0x2c2a24, hi: .80, sun: 0xd9d2b8, si: 1.15, env: .50, cloud: .56, exp: .77 },
  dusk:  { fog: 0x33261f, den: .0290, top: 0x15161a, hor: 0x5e3423, hs: 0x545a60, hg: 0x1c1613, hi: .50, sun: 0xc8653a, si: 1.50, env: .42, cloud: .40, exp: 1.0 },
  night: { fog: 0x0d1316, den: .0270, top: 0x030507, hor: 0x11191d, hs: 0x4c5c68, hg: 0x0a0c0d, hi: .24, sun: 0xa4b8c4, si: .50, env: .34, cloud: .16, exp: 1.0 },
  dawn:  { fog: 0x4a4f4c, den: .0330, top: 0x2b3130, hor: 0x666760, hs: 0x747d7c, hg: 0x201f1c, hi: .60, sun: 0xc9b598, si: .70, env: .45, cloud: .45, exp: .96 },
};
for (const k in PAL) for (const c of ['fog', 'top', 'hor', 'hs', 'hg', 'sun']) PAL[k][c] = new THREE.Color(PAL[k][c]);
class Atmosphere {
  constructor(scene, renderer) {
    this.scene = scene; scene.fog = new THREE.FogExp2(0x000000, .03);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1); scene.add(this.hemi);
    const s = this.sun = new THREE.DirectionalLight(0xffffff, 1); s.castShadow = true; s.shadow.mapSize.set(2048, 2048); Object.assign(s.shadow.camera, { left: -42, right: 42, top: 42, bottom: -42, near: 1, far: 170 }); s.shadow.autoUpdate = false; s.shadow.needsUpdate = true; s.shadow.bias = -.0006; s.shadow.normalBias = .06; shadowTarget(s, 2048, 'uSunSh'); scene.add(s, s.target);
    const f = this.flash = new THREE.SpotLight(0xfff1dc, 0, 38, .60, 1, .3); f.castShadow = true; f.map = Tex.cookie(); f.shadow.mapSize.set(1024, 1024); f.shadow.autoUpdate = false; f.shadow.needsUpdate = true; f.shadow.camera.near = .35; f.shadow.camera.far = 27; f.shadow.bias = -.0012; f.shadow.normalBias = .02; f.shadow.radius = 4; shadowTarget(f, 1024, 'uTorSh'); scene.add(f, f.target);
    this.points = []; for (let i = 0; i < N_POINT; i++) { const p = new THREE.PointLight(0xffffff, 0, 20, 2); p.position.set(0, -50, 0); scene.add(p); this.points.push(p); }
    this.muzzle = this.points[N_POOL]; this.flares = [this.points[N_POOL + 1], this.points[N_POOL + 2]]; this.bounce = this.points[N_POOL + 3]; this.bounce.distance = 11; this.bounce.decay = 1.5; this.muzzle.distance = 26; this.muzzle.color.set(0xffc070);
    this.k = { fog: new THREE.Color(), top: new THREE.Color(), hor: new THREE.Color(), hs: new THREE.Color(), hg: new THREE.Color(), sun: new THREE.Color() };
    this.skyU = { top: { value: this.k.top }, hor: { value: this.k.hor }, fog: { value: this.k.fog }, sd: { value: new V3(0, 1, 0) }, sc: { value: this.k.sun }, cl: { value: .5 }, uTime: U.uTime, night: { value: 0 }, bolt: { value: 0 }, rain: U.uRain };
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(320, 32, 20), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: this.skyU, vertexShader: `varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); gl_Position=p.xyww; }`,
      fragmentShader: `uniform vec3 top,hor,fog,sd,sc; uniform float cl,uTime,night,bolt,rain; varying vec3 vD; float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5);} float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);} float fb(vec2 p){float a=.5,r=0.;for(int i=0;i<5;i++){r+=a*n(p);p=p*2.03+7.1;a*=.5;}return r;}
      void main(){ vec3 d=normalize(vD); float y=max(d.y,0.); vec3 c=mix(hor,top,pow(y,.5)); vec2 p=d.xz/(y+.14); float q=fb(p*.9+uTime*.012)+.35*fb(p*2.6-uTime*.02); q=smoothstep(.45,1.05,q); float s=max(dot(d,sd),0.);
        c=mix(c,mix(hor,vec3(dot(hor,vec3(.33))),.4)*cl*1.7,q*.75); float cover=1.-q*.85; c+=sc*pow(s,24.)*.25*(1.-night*.6); float moon=smoothstep(.99935,.99955,s); float cr=.72+.28*fb(d.xy*60.); c+=night*cover*(moon*vec3(.95,1.,1.02)*.5*cr+pow(s,400.)*.05+pow(s,30.)*.006); float st=step(.9975,h(floor(d.xz/(y+.4)*160.)))*night*cover*step(.15,y); c+=st*.025*(1.-rain)*h(floor(d.xz*400.));
        c+=bolt*vec3(.5,.6,.9)*(.25+q)*exp(-3.*y); c=mix(fog,c,smoothstep(.04,.62,d.y)); gl_FragColor=vec4(c,1.); }` })); this.sky.frustumCulled = false; this.sky.renderOrder = 10;     // after everything solid, so hidden sky is never shaded
    scene.add(this.sky);
    this.dir = new V3(); this.bolt = 0; this.exposure = 1; this.order = []; this.buildEnvironments(renderer);
    this.t = 0; this.night = 0; this.bolt = 0; this.exposure = 1; this.order = [];
  }
  /** One PMREM probe per phase, rendered from the real sky shader plus a street-level ring of silhouettes, wet ground and lamps. */
  buildEnvironments(renderer) {
    const pm = new THREE.PMREMGenerator(renderer), sc = new THREE.Scene(), sk = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 20), this.sky.material); sc.add(sk); const add = (g, c, x, y, z) => { const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide, fog: false })); m.position.set(x, y, z); sc.add(m); return m; }, gnd = add(new THREE.CircleGeometry(290, 32), 0x000000, 0, -1.6, 0); gnd.rotation.x = -PI / 2; const r = mulberry(5), bl = []; for (let i = 0; i < 26; i++) { const a = i / 26 * TAU, h = 9 + r() * 15; const b = add(BoxG(13, h, 13), 0x000000, Math.cos(a) * 34, h / 2 - 1.6, Math.sin(a) * 34); b.rotation.y = -a; bl.push(b); } const lamps = []; for (let i = 0; i < 9; i++) { const a = i / 9 * TAU + .3; lamps.push(add(SphG(i % 3 ? 1.1 : 1.9, 10, 8), 0xffffff, Math.cos(a) * 19, i % 3 ? 4.2 : 0, Math.sin(a) * 19)); }
    this.envs = {}; for (const [k, t, L] of [['day', 60, 0], ['dusk', 158, 0], ['night', 240, 0], ['dawn', 336, 0]]) { this.setTime(t); const f = this.k.fog; gnd.material.color.copy(f).multiplyScalar(.45); for (const b of bl) b.material.color.copy(f).multiplyScalar(k === 'day' ? .5 : .55); lamps.forEach((m, i) => { m.visible = L > 0; m.material.color.setRGB(L, L * .56, L * (i % 4 === 3 ? 1.3 : .22)); }); this.envs[k] = pm.fromScene(sc, .008, .5, 400).texture; } pm.dispose();
  }
  /** t = seconds into the cycle. Returns the phase name. */
  static phase(t) { return t < CYCLE.day ? 'day' : t < CYCLE.day + CYCLE.dusk ? 'dusk' : t < CYCLE.day + CYCLE.dusk + CYCLE.night ? 'night' : 'dawn'; }
  setTime(t) {
    this.t = t; const D = CYCLE.day, K = D + CYCLE.dusk, N = K + CYCLE.night, T = CYCLE.total; let a, b, m;
    if (t < D - 30) { a = 'day'; b = 'day'; m = 0; } else if (t < D + 8) { a = 'day'; b = 'dusk'; m = sstep(D - 30, D + 8, t); } else if (t < K + 4) { a = 'dusk'; b = 'night'; m = sstep(D + 8, K + 4, t); } else if (t < N - 4) { a = b = 'night'; m = 0; } else if (t < N + 9) { a = 'night'; b = 'dawn'; m = sstep(N - 4, N + 9, t); } else { a = 'dawn'; b = 'day'; m = sstep(N + 9, T + 0.01, t); }
    const A = PAL[a], B = PAL[b], k = this.k; for (const c in k) k[c].copy(A[c]).lerp(B[c], m); const L = (q) => lerp(A[q], B[q], m);
    this.scene.fog.color.copy(k.fog); this.scene.fog.density = L('den'); this.hemi.color.copy(k.hs); this.hemi.groundColor.copy(k.hg); this.hemiI = L('hi'); this.sun.color.copy(k.sun); this.sun.intensity = L('si'); this.scene.environmentIntensity = L('env'); if (this.envs) this.scene.environment = this.envs[m > .5 ? b : a]; this.exposure = L('exp'); this.skyU.cl.value = L('cloud');
    this.night = clamp((a === 'night' ? 1 - m : 0) + (b === 'night' && a !== 'night' ? m : 0)); this.dark = clamp(this.night + (a === 'dusk' ? 1 - m : 0) * .55 + (b === 'dusk' ? m * .55 : 0) + (b === 'dawn' ? m * .5 : 0) + (a === 'dawn' ? (1 - m) * .5 : 0)); this.skyU.night.value = this.night; U.uRimC.value.copy(this.night > .5 ? k.sun : k.hor).multiplyScalar(this.night > .5 ? .055 : .10); U.uSkyH.value.copy(k.hor); U.uSkyT.value.copy(k.top);
    // sun sinks toward the west avenue; the moon takes over behind the player's usual heading
    if (this.night > .5) this.dir.set(.52, .66, -.54); else { const e = t < K ? lerp(1.05, .2, sstep(0, D + 14, t)) : .3; this.dir.set(-Math.cos(e) * .62, Math.sin(e), -Math.cos(e) * .78); }
    this.dir.normalize(); this.sun.intensity *= Math.abs(this.night - .5) * 2 * .9 + .1; this.skyU.sd.value.copy(this.dir);
  }
  static sick(t, up = .5) {   // up = share of the time the lamp manages to stay alight
    const h = (k) => { const q = Math.sin(k * 91.7 + 4.1) * 43758.5453; return q - Math.floor(q); }, n = (x) => { const i = Math.floor(x), f = x - i, a = h(i); return a + (h(i + 1) - a) * f * f * (3 - 2 * f); };
    const slot = Math.floor(t / .4), alive = sstep(.47 - .04, .47 + .04, n(t * .19) + (up - .5) * .6), stutter = h(slot) < .16 ? .25 : 1, gasp = h(slot + 900) > .965 ? .3 : 0;
    return Math.max(alive * stutter * (.62 + .38 * n(t * 1.3 + 50)), gasp);
  }
  strike() { this.bolt = 1; }
  update(dt, cam, world, power, time) {
    this.bolt = Math.max(0, this.bolt - dt * .85); const bq = this.bolt, bl = bq <= 0 ? 0 : bq > .86 ? 1 : bq > .62 ? sstep(.62, .86, bq) : bq > .56 ? .75 * sstep(.62, .56, bq) : .75 * (bq / .56) ** 2.2; this.skyU.bolt.value = bl * .55; this.hemi.intensity = this.hemiI + bl * .35; this.sun.intensity += bl * 3.8; this.k.fog.lerp(_c1.setRGB(.075, .09, .102), bl); this.scene.fog.color.copy(this.k.fog); this.sky.position.copy(cam); this.eyes = damp(this.eyes || 0, this.flash.intensity > 1 ? 0 : 1, .8, dt); this.exposure *= 1 + .4 * this.night * this.eyes;
    // texel-snapped shadow frustum centred on the camera; tighten at night (fog hides >24 m) and stagger sun & flashlight updates
    const ext = this.night > .85 ? 24 : 42;
    if (this._sunExt !== ext) { this._sunExt = ext; const sc = this.sun.shadow.camera; sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.updateProjectionMatrix(); this.sun.shadow.needsUpdate = true; }
    const fr = this.fr = (this.fr | 0) + 1, sunStep = this.night > .9 && this.bolt <= 0 ? 6 : 3, sunNow = fr % sunStep === 0;
    if (sunNow) this.sun.shadow.needsUpdate = true;     // sun/moon shadows refresh every third (day) or sixth (night) frame
    if (this.flash.intensity > .5 && !sunNow && (fr % 2 === 1)) this.flash.shadow.needsUpdate = true;
    const s = ext * 2 / 2048 * 8, cx = Math.round(cam.x / s) * s, cz = Math.round(cam.z / s) * s; this.sun.target.position.set(cx, 0, cz); this.sun.position.set(cx, 0, cz).addScaledVector(this.dir, 90); this.sun.target.updateMatrixWorld();
    // evaluate every source's flicker, then hand the five strongest to real lights
    const S = world.sources, on = sstep(.25, .6, this.dark), neon = Atmosphere.sick(time + 31, .62); M.signLit.emissiveIntensity = .5 * neon * on; M.window.emissiveIntensity = .16 * on; for (let i = 0; i < S.length; i++) {
      const q = S[i]; let v = 1; const t = time + i * 7.31;
      if (q.f === 'fire') { v = World.fireLight(t); q.c.setRGB(1, .25 + .12 * v, .04 + .05 * v); } else if (q.f === 'sick') v = Atmosphere.sick(t, q.up); else if (q.f === 'neon') v = neon; else if (q.f === 'hazard') v = (time * 1.35 + i * .37) % 1 < .5 ? 1 : 0; else if (q.f === 'uv') v = power <= 0 ? 0 : power < 20 ? .15 + .85 * Atmosphere.sick(t, .7) : 1;
      if (q.night) v *= on; else if (q.f === 'uv') v *= lerp(.12, 1, on); if (i === this.lampI) v *= 1 - this.lampDip; q.v = v; if (q.cone !== undefined) world.coneI.array[q.cone] = v * (q.f === 'uv' ? .8 : 1) * sstep(.25, .8, this.dark);
      q.d2 = Math.hypot(q.p.x - cam.x, q.p.z - cam.z);
    }
    if (world.hazLens) { world.hazLens.forEach((m, i) => m.material.color.setRGB(1, .42, .04).multiplyScalar(world.hazSrc[i].v > .5 ? 3 * lerp(.35, 1, this.dark) : .03)); }
    const conesOn = this.dark > .2;
    if (conesOn || this._conesWereOn) {
      this._conesWereOn = conesOn;
      world.coneI.needsUpdate = true; world.coneMat.uniforms.uFog.value = this.scene.fog.density;
      for (let i = 0; i < world.cones.length; i++) world.lensMesh.setColorAt(i, _c1.setRGB(.9, .86, .52).multiplyScalar(world.coneI.array[i] * 2.4 + .008));
      world.lensMesh.instanceColor.needsUpdate = true;
    }
    const uv = power <= 0 ? .04 : power < 20 ? .3 + 1.3 * Atmosphere.sick(time, .7) : 1.6; for (const b of world.uvBars) b.material.color.setRGB(.42 * uv, .56 * uv, uv);
    const stnP = power <= 0 ? 0 : power < 20 ? .25 + .75 * Atmosphere.sick(time, .7) : 1; U.uStn.value.set(lerp(.56, .36, this.dark) * stnP, power <= 0 ? lerp(.30, .28, this.dark) : lerp(.24, .68, this.dark));
    this.order.length = 0; for (const q of S) if (q.v > .01 && q.d2 < 40) this.order.push(q); this.order.sort((a, b) => a.d2 - b.d2); const edge = this.order.length > N_POOL ? this.order[N_POOL].d2 : 40;
    for (let i = 0; i < N_POOL; i++) { const q = this.order[i], p = this.points[i]; if (!q) { p.intensity = 0; continue; } p.position.copy(q.p); p.color.copy(q.c); p.distance = q.d * 1.35; p.intensity = q.i * q.v * clamp((edge - q.d2) / 7); U.uPLIn.value[i] = q.in ? 1 : 0; }
  }
}


export { Atmosphere, CYCLE };
