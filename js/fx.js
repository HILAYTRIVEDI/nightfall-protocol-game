import * as THREE from 'three';
import { PI, TAU, UP, V3, _m1, _q1, _q2, _v1, _v2, _v3, _v4, damp, lerp, mulberry, rand } from './core.js';
import { BX, BZ, CylG, merge } from './geometry.js';
import { HALF, SOFT, U, mat } from './materials.js';
import { Physics } from './physics.js';
import { Tex } from './textures.js';

/** Dedicated visual-only RNG so FX variety never disturbs shared Math.random() gameplay rolls. */
const fxRng = mulberry(0x5f3759df);
const fxRand = (a = 1, b) => b === undefined ? fxRng() * a : a + fxRng() * (b - a);
const ATLAS2 = [[0, .5, .5, .5], [.5, .5, .5, .5], [0, 0, .5, .5], [.5, 0, .5, .5]];
const _fxM = new THREE.Matrix4(), _fxQ = new THREE.Quaternion(), _fxV = new THREE.Vector3(), _fxV2 = new THREE.Vector3(), _fxC = new THREE.Color(), _fxE = new THREE.Euler();

/* ============================================================================
   10. PARTICLES, DECALS, CASINGS, RAIN — fixed-size ring-buffer pools
   ========================================================================== */
/** Velocity-stretched instanced ribbon streaks for bright sparks (additive) or arterial blood drops. */
class Streaks {
  constructor(scene, n, additive) {
    this.n = n; this.i = 0; this.active = 0;
    this.p = new Float32Array(n * 3); this.v = new Float32Array(n * 3);
    this.d = Array.from({ length: n }, () => ({ life: 0, max: 1, g: 10, drag: 1, w: .01, len: .15, floor: 0, a: 1, r: 1, gr: 1, b: 1, bounce: .3 }));
    const g = new THREE.InstancedBufferGeometry();
    const q = new THREE.PlaneGeometry(1, 1); g.index = q.index; g.setAttribute('position', q.attributes.position); g.setAttribute('uv', q.attributes.uv);
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aVel = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aDim = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aPos', this.aPos); g.setAttribute('aVel', this.aVel); g.setAttribute('aCol', this.aCol); g.setAttribute('aDim', this.aDim);
    g.instanceCount = 0; this.g = g;
    this.u = { lit: { value: 1 }, fogC: { value: new THREE.Color() }, den: { value: .02 } };
    const vs = `attribute vec3 aPos,aVel; attribute vec4 aCol; attribute vec2 aDim; varying vec2 vUv; varying vec4 vC; varying float vF; uniform float den;
      void main(){
        vUv = uv; vC = aCol;
        vec3 toCam = normalize(cameraPosition - aPos);
        float sp = length(aVel);
        vec3 dir = sp > 0.001 ? aVel / sp : vec3(0.,1.,0.);
        vec3 side = cross(dir, toCam);
        float sl = length(side);
        side = sl > 0.001 ? side / sl : vec3(1.,0.,0.);
        float L = max(aDim.x, aDim.y * (0.45 + sp * 0.042));
        float taper = mix(0.18, 1.0, smoothstep(0., 0.85, uv.y));
        vec3 wp = aPos + side * (position.x * aDim.x * taper) + dir * (position.y * L);
        vec4 mv = viewMatrix * vec4(wp, 1.);
        vF = exp(-pow(-mv.z * den, 2.));
        gl_Position = aCol.a > 0.002 ? projectionMatrix * mv : vec4(2.,2.,2.,1.);
      }`;
    const fs = additive
      ? `varying vec2 vUv; varying vec4 vC; varying float vF;
         void main(){
           float ax = abs(vUv.x - .5) * 2.;
           float core = exp(-ax * ax * 16.);
           float tail = pow(clamp(vUv.y, 0., 1.), 1.6) * smoothstep(1., .82, vUv.y);
           float a = core * tail * vC.a * vF;
           if (a < .01) discard;
           vec3 col = mix(vC.rgb, vC.rgb * 1.45 + vec3(.3,.18,.05), core * vUv.y);
           gl_FragColor = vec4(col * a, 1.);
         }`
      : `uniform float lit; uniform vec3 fogC; varying vec2 vUv; varying vec4 vC; varying float vF;
         void main(){
           float ax = abs(vUv.x - .5) * 2.;
           float body = 1. - smoothstep(.18, 1., ax);
           float tip = pow(clamp(vUv.y, 0., 1.), 1.25) * smoothstep(1., .76, vUv.y);
           float a = body * tip * vC.a;
           if (a < .02) discard;
           float sheen = .78 + .42 * pow(max(0., 1. - ax), 4.) * vUv.y;
           gl_FragColor = vec4(mix(fogC, vC.rgb * lit * sheen, vF), a);
         }`;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, uniforms: this.u, vertexShader: vs, fragmentShader: fs }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = additive ? 8 : 6.8; scene.add(this.mesh);
  }
  emit(x, y, z, vx, vy, vz, r, gr, b, a, life, w, len, grav = 10, drag = .6, floor = 0, bounce = .28) {
    const i = this.i; this.i = (i + 1) % this.n;
    const k = i * 3, d = this.d[i];
    this.p[k] = x; this.p[k + 1] = y; this.p[k + 2] = z;
    this.v[k] = vx; this.v[k + 1] = vy; this.v[k + 2] = vz;
    d.life = d.max = life; d.g = grav; d.drag = drag; d.w = w; d.len = len; d.floor = floor; d.a = a; d.r = r; d.gr = gr; d.b = b; d.bounce = bounce;
    this.aCol.setXYZW(i, r, gr, b, a); this.aDim.setXY(i, w, len);
  }
  update(dt) {
    let hi = 0;
    for (let i = 0; i < this.n; i++) {
      const d = this.d[i]; if (d.life <= 0) { if (i < this.active) this.aCol.setW(i, 0); continue; }
      d.life -= dt; if (d.life <= 0) { this.aCol.setW(i, 0); continue; }
      hi = i + 1;
      const k = i * 3, t = 1 - d.life / d.max, q = Math.max(0, 1 - d.drag * dt);
      this.v[k] *= q; this.v[k + 2] *= q; this.v[k + 1] = this.v[k + 1] * q - d.g * dt;
      this.p[k] += this.v[k] * dt; this.p[k + 1] += this.v[k + 1] * dt; this.p[k + 2] += this.v[k + 2] * dt;
      if (this.p[k + 1] < d.floor + .015 && d.g > 0) {
        this.p[k + 1] = d.floor + .015;
        if (d.bounce <= 0) { d.life = 0; this.aCol.setW(i, 0); continue; }
        this.v[k + 1] *= -d.bounce; this.v[k] *= .52; this.v[k + 2] *= .52;
      }
      this.aPos.setXYZ(i, this.p[k], this.p[k + 1], this.p[k + 2]);
      this.aVel.setXYZ(i, this.v[k], this.v[k + 1], this.v[k + 2]);
      this.aCol.setXYZW(i, d.r, d.gr, d.b, d.a * (1 - t * t));
      this.aDim.setXY(i, d.w * (1 - t * .35), d.len * (1 - t * .3));
    }
    this.active = hi; this.g.instanceCount = hi;
    if (hi) { this.aPos.needsUpdate = this.aVel.needsUpdate = this.aCol.needsUpdate = this.aDim.needsUpdate = true; }
  }
  clear() { for (const d of this.d) d.life = 0; this.aCol.array.fill(0); this.aCol.needsUpdate = true; this.g.instanceCount = this.active = 0; }
}
/** Lit 3D tumbling debris chips (concrete chunks, brick bits, wood splinters, gore clumps). */
class Debris {
  constructor(scene, n) {
    this.n = n; this.i = 0; this.was = false;
    this.a = Array.from({ length: n }, () => ({ p: new V3(0, -99, 0), v: new V3(), r: new THREE.Euler(), w: new V3(), sx: .02, sy: .02, sz: .02, life: 0, max: 1, g: 13, floor: 0, b: 0, bounce: .35 }));
    const g = new THREE.BoxGeometry(1, 1, 1);
    this.m = new THREE.InstancedMesh(g, mat({ roughness: .78, metalness: .04 }), n);
    this.m.frustumCulled = false; this.m.castShadow = false; this.m.receiveShadow = true;
    this.m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < n; i++) { this.m.setColorAt(i, _fxC.setRGB(1, 1, 1)); this.m.setMatrixAt(i, _fxM.compose(_fxV.set(0, -99, 0), _fxQ.identity(), _fxV2.set(0, 0, 0))); }
    if (this.m.instanceColor) this.m.instanceColor.needsUpdate = true;
    this.m.instanceMatrix.needsUpdate = true; this.m.count = 0; scene.add(this.m);
  }
  emit(x, y, z, vx, vy, vz, sx, sy, sz, colHex, life = 1.6, grav = 13, floor = 0, bounce = .32) {
    const i = this.i; this.i = (i + 1) % this.n; const d = this.a[i];
    d.p.set(x, y, z); d.v.set(vx, vy, vz); d.r.set(fxRand(TAU), fxRand(TAU), fxRand(TAU));
    d.w.set(fxRand(-24, 24), fxRand(-24, 24), fxRand(-24, 24));
    d.sx = sx; d.sy = sy; d.sz = sz; d.life = d.max = life; d.g = grav; d.floor = floor; d.b = 0; d.bounce = bounce;
    this.m.setColorAt(i, _fxC.setHex(colHex)); if (this.m.instanceColor) this.m.instanceColor.needsUpdate = true;
  }
  update(dt) {
    let hi = 0, any = false;
    for (let i = 0; i < this.n; i++) {
      const d = this.a[i]; if (d.life <= 0) continue;
      any = true; d.life -= dt;
      if (d.life <= 0) { this.m.setMatrixAt(i, _fxM.compose(_fxV.set(0, -99, 0), _fxQ.identity(), _fxV2.set(0, 0, 0))); continue; }
      hi = i + 1;
      if (d.b < 3) {
        d.v.y -= d.g * dt; d.p.addScaledVector(d.v, dt);
        d.r.x += d.w.x * dt; d.r.y += d.w.y * dt; d.r.z += d.w.z * dt;
        const fy = d.floor + d.sy * .5;
        if (d.p.y < fy) {
          d.p.y = fy;
          if (d.bounce <= 0) { d.v.set(0, 0, 0); d.w.set(0, 0, 0); d.b = 4; }
          else { d.v.y *= -d.bounce; d.v.x *= .55; d.v.z *= .55; d.w.multiplyScalar(.45); if (++d.b >= 3) { d.r.x = 0; d.r.z = 0; } }
        }
      }
      const fade = d.life < .35 ? d.life / .35 : 1;
      _fxQ.setFromEuler(d.r);
      this.m.setMatrixAt(i, _fxM.compose(d.p, _fxQ, _fxV2.set(d.sx * fade, d.sy * fade, d.sz * fade)));
    }
    this.m.count = hi;
    if (any || this.was) this.m.instanceMatrix.needsUpdate = true;
    this.was = any;
  }
  clear() {
    for (let i = 0; i < this.n; i++) { this.a[i].life = 0; this.m.setMatrixAt(i, _fxM.compose(_fxV.set(0, -99, 0), _fxQ.identity(), _fxV2.set(0, 0, 0))); }
    this.m.count = 0; this.m.instanceMatrix.needsUpdate = true; this.was = false;
  }
}

class Particles {
  constructor(scene, n, additive) {
    this.scene = scene; this.n = n; this.i = 0; this.p = new Float32Array(n * 3).fill(-999); this.c = new Float32Array(n * 4); this.s = new Float32Array(n); this.v = new Float32Array(n * 3); this.d = Array.from({ length: n }, () => ({ life: 0, max: 1, g: 0, drag: 0, s0: 1, s1: 1, a: 1, floor: 0, stick: 0 })); this.live = 0;
    this.tickHooks = []; this.clearHooks = [];
    const g = this.g = new THREE.BufferGeometry(); for (const [k, a, z] of [['position', this.p, 3], ['aC', this.c, 4], ['aS', this.s, 1]]) { const b = new THREE.BufferAttribute(a, z); b.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, b); }
    this.u = { h: { value: 800 }, lit: { value: 1 }, fogC: { value: new THREE.Color() }, den: { value: .03 } };
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, uniforms: this.u, vertexShader: `attribute vec4 aC; attribute float aS; uniform float h,den; varying vec4 vC; varying float vF; void main(){ vC=aC; vec4 m=modelViewMatrix*vec4(position,1.); vF=exp(-pow(-m.z*den,2.)); gl_PointSize=clamp(aS*h/max(-m.z,.1),0.,96.); gl_Position=aS>0.?projectionMatrix*m:vec4(2.,2.,2.,1.); }`,
      fragmentShader: additive ? `varying vec4 vC; varying float vF; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=pow(max(0.,1.-d),1.8); gl_FragColor=vec4(vC.rgb*a*vC.a*vF,1.); }` : `uniform float lit; uniform vec3 fogC; varying vec4 vC; varying float vF; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=smoothstep(1.,.22,d)*vC.a; if(a<.01) discard; gl_FragColor=vec4(mix(fogC,vC.rgb*lit,vF),a); }` });
    this.mesh = new THREE.Points(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 7; scene.add(this.mesh);
    if (additive) { this.streaks = new Streaks(scene, 160, true); }
    else { this.bloodStreaks = new Streaks(scene, 200, false); this.debris = new Debris(scene, 160); }
  }
  emit(x, y, z, vx, vy, vz, r, g, b, a, life, s0, s1, grav = 0, drag = 0, floor = 0, stick = 0) { const i = this.i; this.i = (i + 1) % this.n; const k = i * 3, q = i * 4, d = this.d[i]; this.p[k] = x; this.p[k + 1] = y; this.p[k + 2] = z; this.v[k] = vx; this.v[k + 1] = vy; this.v[k + 2] = vz; this.c[q] = r; this.c[q + 1] = g; this.c[q + 2] = b; this.c[q + 3] = a; d.life = d.max = life; d.g = grav; d.drag = drag; d.s0 = s0; d.s1 = s1; d.a = a; d.floor = floor; d.stick = stick; this.s[i] = s0; }
  update(dt) {
    let any = false; for (let i = 0; i < this.n; i++) { const d = this.d[i]; if (d.life <= 0) continue; any = true; d.life -= dt; const k = i * 3; if (d.life <= 0) { this.s[i] = 0; continue; } const t = 1 - d.life / d.max, q = Math.max(0, 1 - d.drag * dt); this.v[k] *= q; this.v[k + 2] *= q; this.v[k + 1] = this.v[k + 1] * q - d.g * dt; this.p[k] += this.v[k] * dt; this.p[k + 1] += this.v[k + 1] * dt; this.p[k + 2] += this.v[k + 2] * dt; if (this.p[k + 1] < d.floor + .02 && d.g > 0) { this.p[k + 1] = d.floor + .02; if (d.stick) { this.v[k] = this.v[k + 2] = 0; this.v[k + 1] = 0; } else { this.v[k + 1] *= -.35; this.v[k] *= .6; this.v[k + 2] *= .6; } } this.s[i] = lerp(d.s0, d.s1, t); this.c[i * 4 + 3] = d.a * (1 - t * t); }
    if (any || this.was) for (const k of ['position', 'aC', 'aS']) this.g.attributes[k].needsUpdate = true; this.was = any;
    if (this.streaks) { this.streaks.u.den.value = this.u.den.value; this.streaks.update(dt); }
    if (this.bloodStreaks) { this.bloodStreaks.u.lit.value = this.u.lit.value; this.bloodStreaks.u.fogC.value.copy(this.u.fogC.value); this.bloodStreaks.u.den.value = this.u.den.value; this.bloodStreaks.update(dt); }
    if (this.debris) this.debris.update(dt);
    for (let i = 0; i < this.tickHooks.length; i++) this.tickHooks[i](dt);
  }
  clear() {
    for (const d of this.d) d.life = 0; this.s.fill(0); this.was = true;
    this.streaks?.clear(); this.bloodStreaks?.clear(); this.debris?.clear();
    for (let i = 0; i < this.clearHooks.length; i++) this.clearHooks[i]();
  }
}
/** Lit, billowing, depth-faded sprites for smoke, steam, dust and breath. Drawn at half resolution, premultiplied. */
class Puffs {
  constructor(scene, n) {
    this.n = n; this.i = 0; const g = this.g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1); g.index = q.index; g.setAttribute('position', q.attributes.position); g.setAttribute('uv', q.attributes.uv); this.p = new Float32Array(n * 4); this.c = new Float32Array(n * 4); this.v = new Float32Array(n * 3); this.d = Array.from({ length: n }, () => ({ life: 0, max: 1, s0: 1, s1: 1, a: 1, g: 0, drag: 0, r: 0 })); this.s = new Float32Array(n);
    this.ap = new THREE.InstancedBufferAttribute(this.p, 4).setUsage(THREE.DynamicDrawUsage); this.ac = new THREE.InstancedBufferAttribute(this.c, 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute('aP', this.ap); g.setAttribute('aC', this.ac); g.setAttribute('aR', new THREE.InstancedBufferAttribute(this.s.map(() => rand(TAU)), 1)); g.instanceCount = 0;
    this.u = { lit: { value: 1 }, fogC: { value: new THREE.Color() }, den: { value: .02 }, h: { value: 1 }, uPrev: U.uPrev, uFx: U.uFx, uNoise: U.uNoise, uTime: U.uTime, lp: { value: Array.from({ length: 4 }, () => new V3(0, -99, 0)) }, lc: { value: Array.from({ length: 4 }, () => new THREE.Color(0, 0, 0)) }, fp: { value: new V3() }, fd: { value: new V3(0, 0, 1) }, fi: { value: 0 } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms: this.u, vertexShader: `attribute vec4 aP,aC; attribute float aR; uniform float lit,den,fi; uniform vec3 lp[4],lc[4],fp,fd; varying vec2 vU; varying vec4 vC; varying vec3 vL; varying float vD,vF,vS; void main(){ vC=aC; vS=aR; float cs=cos(aR+vC.a*1.4),sn=sin(aR+vC.a*1.4); vec2 q=mat2(cs,-sn,sn,cs)*position.xy; vU=uv; vec4 m=viewMatrix*vec4(aP.xyz,1.); m.xy+=q*aP.w; vD=length(m.xyz); vF=exp(-pow(vD*den,2.)); vec3 L=vec3(lit); for(int i=0;i<4;i++){ vec3 d=lp[i]-aP.xyz; L+=min(lc[i]/(1.6+dot(d,d)),vec3(1.4)); } vec3 d=aP.xyz-fp; float l=length(d)+.01; L+=vec3(1.,.93,.8)*fi*.12*smoothstep(.90,.99,dot(d/l,fd))/(1.+l*l*.05); vL=L; gl_Position=aP.w>0.?projectionMatrix*m:vec4(2.,2.,2.,1.); }`,
      fragmentShader: `${SOFT} uniform sampler2D uNoise; uniform float uTime; uniform vec3 fogC; varying vec2 vU; varying vec4 vC; varying vec3 vL; varying float vD,vF,vS; void main(){ vec2 p=vU*2.-1.; float r=length(p); if(r>1.) discard; vec2 o=vec2(vS*.37,vS*.71); float n=texture2D(uNoise,vU*.42+o+uTime*.014).r*.58+texture2D(uNoise,vU*1.22-o-uTime*.024).b*.42; float a=smoothstep(1.,.10,r+(.5-n)*1.10)*vC.a*npSoft(vD,.50)*smoothstep(.10,.55,vD); if(a<.003) discard; float sh=.60+.58*n+.24*p.y; vec3 c=mix(fogC,vC.rgb*vL*sh,vF); gl_FragColor=vec4(c*a,a); }` })); this.mesh.frustumCulled = false; scene.add(this.mesh);
  }
  emit(x, y, z, vx, vy, vz, r, g, b, a, life, s0, s1, grav = 0, drag = 0, floor = 0, stick = 0) { if (grav > 2) return this.hard.emit(x, y, z, vx, vy, vz, r, g, b, a, life, s0, s1, grav, drag, floor, stick); const i = this.i; this.i = (i + 1) % this.n; const k = i * 4, q = i * 3, d = this.d[i]; this.p[k] = x; this.p[k + 1] = y; this.p[k + 2] = z; this.p[k + 3] = s0; this.v[q] = vx; this.v[q + 1] = vy; this.v[q + 2] = vz; this.c[k] = r; this.c[k + 1] = g; this.c[k + 2] = b; this.c[k + 3] = 0; d.life = d.max = life; d.s0 = s0 * 1.5; d.s1 = s1 * 1.7; d.a = a; d.g = grav; d.drag = drag; }
  update(dt) { let hi = 0; for (let i = 0; i < this.n; i++) { const d = this.d[i], k = i * 4, q = i * 3; if (d.life <= 0) { this.p[k + 3] = 0; continue; } d.life -= dt; hi = i + 1; const t = 1 - Math.max(0, d.life) / d.max, m = Math.max(0, 1 - d.drag * dt); this.v[q] *= m; this.v[q + 1] = this.v[q + 1] * m - d.g * dt; this.v[q + 2] *= m; this.p[k] += (this.v[q] + .12 * t) * dt; this.p[k + 1] += this.v[q + 1] * dt; this.p[k + 2] += this.v[q + 2] * dt; this.p[k + 3] = lerp(d.s0, d.s1, 1 - (1 - t) * (1 - t)); this.c[k + 3] = d.a * Math.min(1, t * 11) * (1 - t) * (1 - t * .25); } this.g.instanceCount = hi; if (hi) { this.ap.needsUpdate = this.ac.needsUpdate = true; } this.hard.update(dt); }
  clear() { for (const d of this.d) d.life = 0; this.p.fill(0); this.g.instanceCount = 0; this.hard.clear(); }
}
/** Drifting street mist: camera-wrapped sheets that hug the ground and dissolve against walls. */
class Mist {
  constructor(scene) {
    const n = 64, g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1); g.index = q.index; g.setAttribute('position', q.attributes.position); g.setAttribute('uv', q.attributes.uv); g.setAttribute('aO', new THREE.InstancedBufferAttribute(new Float32Array(n * 4).map(() => Math.random()), 4)); g.instanceCount = n; this.g = g; this.n = n;
    this.u = { uTime: U.uTime, uPrev: U.uPrev, uFx: U.uFx, uNoise: U.uNoise, uAO: U.uAO, cam: { value: new V3() }, col: { value: new THREE.Color() }, amt: { value: 0 }, lp: { value: null }, lc: { value: null } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms: this.u, vertexShader: `attribute vec4 aO; uniform float uTime; uniform vec3 cam,lp[4],lc[4]; uniform sampler2D uAO; varying vec2 vU; varying float vD,vS,vA; varying vec3 vL; void main(){ vU=uv; vS=aO.w*9.; vec3 s=vec3(56.,1.,56.); vec3 w=vec3(aO.x*56.+uTime*(.18+aO.w*.22),0.,aO.y*56.+uTime*.09); w=mod(w-cam+s*.5,s)+cam-s*.5; float W=6.+aO.z*7.; w.y=.42+aO.w*.35; vec4 mk=texture2D(uAO,(w.xz+${HALF}.)/${HALF * 2}.); vA=1.-step(.5,mk.b); vec2 e=vec2(w.x-cam.x,w.z-cam.z); vA*=smoothstep(28.,17.,length(e))*smoothstep(1.5,6.,length(e)); vec3 rt=normalize(vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0])); vec3 L=vec3(0.); for(int i=0;i<4;i++){ vec3 d=lp[i]-w; L+=lc[i]*.4/(6.+dot(d,d)); } vL=L; w+=rt*position.x*W; w.y+=position.y*(1.5+aO.z*.9); vec4 v=viewMatrix*vec4(w,1.); vD=length(v.xyz); gl_Position=projectionMatrix*v; }`,
      fragmentShader: `${SOFT} uniform sampler2D uNoise; uniform float uTime,amt; uniform vec3 col; varying vec2 vU; varying float vD,vS,vA; varying vec3 vL; void main(){ if(vA<.01) discard; vec2 p=vU*2.-1.; float e=smoothstep(1.,.25,abs(p.x))*smoothstep(1.,.0,abs(p.y)); float n=texture2D(uNoise,vec2(vU.x*.55+vS+uTime*.006,vU.y*.22+vS*.3)).r*.6+texture2D(uNoise,vec2(vU.x*1.4-uTime*.011,vU.y*.5+vS)).b*.4; float a=e*smoothstep(.3,.85,n)*amt*vA*npSoft(vD,1.4); if(a<.003) discard; gl_FragColor=vec4((col+vL)*a,a); }` })); this.mesh.frustumCulled = false; this.mesh.renderOrder = -1; scene.add(this.mesh);
  }
}
/** Instanced decals supporting 2x2 texture atlases, roughness/metalness maps, per-instance tint and upright wall drips. */
class Decals {
  constructor(scene, n, tex, opts) {
    this.n = n; this.i = 0; this.used = 0;
    const ud = tex && tex.userData ? tex.userData : {};
    this.kind = ud.kind || ''; this.atlas = ud.atlas === 2;
    const g = new THREE.PlaneGeometry(1, 1); g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(12).fill(1), 3));
    if (this.atlas) {
      this.uvData = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) this.uvData.set(ATLAS2[0], i * 4);
      this.aUv = new THREE.InstancedBufferAttribute(this.uvData, 4).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('aUvRect', this.aUv);
    }
    const mOpts = { map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, vertexColors: true, ...opts };
    if (ud.baseColor !== undefined) mOpts.color = ud.baseColor;
    if (ud.roughness !== undefined) mOpts.roughness = ud.roughness;
    if (ud.metalness !== undefined) mOpts.metalness = ud.metalness;
    if (ud.opacity !== undefined) mOpts.opacity = ud.opacity;
    if (ud.rm) { mOpts.roughnessMap = ud.rm; if (this.kind === 'hole') mOpts.metalnessMap = ud.rm; }
    const m = mat(mOpts);
    if (this.atlas) {
      const prev = m.onBeforeCompile;
      m.customProgramCacheKey = () => 'np-decal-atlas-v1';
      m.onBeforeCompile = (s, r) => {
        if (prev) prev(s, r);
        s.vertexShader = s.vertexShader
          .replace('#include <common>', '#include <common>\nattribute vec4 aUvRect;')
          .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\n vMapUv = vMapUv * aUvRect.zw + aUvRect.xy;\n#endif\n#ifdef USE_ROUGHNESSMAP\n vRoughnessMapUv = vRoughnessMapUv * aUvRect.zw + aUvRect.xy;\n#endif\n#ifdef USE_METALNESSMAP\n vMetalnessMapUv = vMetalnessMapUv * aUvRect.zw + aUvRect.xy;\n#endif');
      };
    }
    this.m = new THREE.InstancedMesh(g, m, n);
    for (let i = 0; i < n; i++) this.m.setColorAt(i, _fxC.setRGB(1, 1, 1));
    if (this.m.instanceColor) this.m.instanceColor.needsUpdate = true;
    this.m.count = 0; this.m.frustumCulled = false; this.m.receiveShadow = true; this.m.renderOrder = this.kind === 'blood' ? 2.1 : 2; this.m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.grow = []; scene.add(this.m);
  }
  add(p, nx, ny, nz, size, rot = rand(TAU), grow = 0, opt = null) {
    const i = this.i; this.i = (i + 1) % this.n; this.used = Math.min(this.n, this.used + 1); this.m.count = this.used;
    const wall = Math.abs(ny) < .5;
    let variant = opt && opt.variant !== undefined ? opt.variant : 0;
    let sx = size, sy = size, tint = opt && opt.tint !== undefined ? opt.tint : 0xffffff;
    if (this.kind === 'blood') {
      if (!opt || opt.variant === undefined) {
        if (!wall && grow > 0) variant = 2;             // corpse pooling under bodies -> glossy blood pool
        else if (wall) variant = fxRng() < .52 ? 1 : 0; // wall hits -> drips or burst
        else variant = fxRng() < .45 ? 3 : 0;           // ground splatter -> spray or burst
      }
      if (variant === 1 && wall) { rot = fxRand(-.14, .14); sy = size * fxRand(1.12, 1.48); sx = size * fxRand(.72, .94); }
      else if (variant === 2) { sx = size * fxRand(.92, 1.18); sy = size * fxRand(.88, 1.14); }
      if (!opt || opt.tint === undefined) {
        const k = variant === 2 ? fxRand(.72, .94) : fxRand(.78, 1.12);
        _fxC.setRGB(k, k * fxRand(.82, .98), k * fxRand(.78, .96));
      } else _fxC.setHex(tint);
    } else if (this.kind === 'hole') {
      if (variant === 2) { sx = size * fxRand(.88, 1.12); sy = size * fxRand(1.05, 1.32); }
      _fxC.setHex(tint);
    } else _fxC.setHex(tint);
    if (this.atlas) { this.uvData.set(ATLAS2[variant & 3], i * 4); this.aUv.needsUpdate = true; }
    this.m.setColorAt(i, _fxC); if (this.m.instanceColor) this.m.instanceColor.needsUpdate = true;
    let q;
    if (wall) {
      // Explicit upright wall basis so blood drips always flow straight down (-Y) on every facing wall.
      _v2.set(nx, ny, nz).normalize();
      _v1.crossVectors(UP, _v2).normalize();
      _v3.crossVectors(_v2, _v1).normalize();
      q = new THREE.Quaternion().setFromRotationMatrix(_fxM.makeBasis(_v1, _v3, _v2));
      if (rot) q.multiply(_q2.setFromAxisAngle(_v1.set(0, 0, 1), rot));
    } else {
      q = new THREE.Quaternion().setFromUnitVectors(_v1.set(0, 0, 1), _v2.set(nx, ny, nz)).multiply(_q2.setFromAxisAngle(_v1.set(0, 0, 1), rot));
    }
    const off = this.kind === 'blood' && !wall && grow > 0 ? .009 : .013;
    const e = { i, q, p: new V3(p.x + nx * off, p.y + ny * off, p.z + nz * off), sx, sy, t: grow ? .16 : 1, raw: grow ? 0 : 1, g: grow };
    for (let k = this.grow.length - 1; k >= 0; k--) if (this.grow[k].i === i) this.grow.splice(k, 1);
    this.put(e); if (grow) this.grow.push(e);
  }
  put(e) { this.m.setMatrixAt(e.i, _m1.compose(e.p, e.q, _v3.set(e.sx * e.t, e.sy * e.t, 1))); this.m.instanceMatrix.needsUpdate = true; }
  update(dt) { for (let k = this.grow.length - 1; k >= 0; k--) { const e = this.grow[k]; e.raw = Math.min(1, e.raw + dt * e.g); e.t = lerp(.16, 1, 1 - (1 - e.raw) * (1 - e.raw)); this.put(e); if (e.raw >= 1) this.grow.splice(k, 1); } }
  clear() { this.i = this.used = this.m.count = 0; this.grow.length = 0; }
}
/** Two-tone realistic spent casings: 9mm hollow brass cartridges & 12ga high-brass red shotgun shells. */
class Casings {
  constructor(scene, audio) {
    this.audio = audio; this.n = 56; this.i = 0;
    this.a = Array.from({ length: this.n }, () => ({ p: new V3(0, -99, 0), v: new V3(), r: new THREE.Euler(), w: new V3(), life: 0, s: 0, b: 0, floor: 0, yaw: 0 }));
    const makeRM = (brassCut) => {
      const [c, g] = Tex.canvas(8, 64);
      for (let y = 0; y < 64; y++) {
        // v=0 bottom (brass head), v=1 top (mouth) -> canvas y=63 is v=0, y=0 is v=1
        const v = 1 - y / 63;
        let ro, me;
        if (v > .90) { ro = .94; me = .0; }             // dark hollow interior mouth
        else if (v <= brassCut) { ro = .27; me = .88; } // gleaming warm brass base/head
        else { ro = .36; me = .06; }                    // semi-gloss red plastic hull
        g.fillStyle = `rgb(255,${Math.round(ro * 255)},${Math.round(me * 255)})`;
        g.fillRect(0, y, 8, 1);
      }
      const t = new THREE.CanvasTexture(c); t.needsUpdate = true; return t;
    };
    const remapV = (geo, yOff, totalL) => {
      const pos = geo.attributes.position, uv = geo.attributes.uv;
      for (let k = 0; k < pos.count; k++) uv.setY(k, Math.max(0, Math.min(1, (pos.getY(k) + yOff + totalL * .5) / totalL)));
      return geo;
    };
    // 9mm hollow brass cartridge (headstamp, recessed primer, extractor groove, tapered brass case, dark mouth)
    const pL = .024, pR = .0066;
    const pGeo = merge([
      [remapV(CylG(pR, pR, pL * .72, 10), pL * .14, pL), 0, pL * .14, 0, 0, 0, 0, 0xf2cc6a],            // main brass wall
      [remapV(CylG(pR * 1.05, pR * 1.05, pL * .11, 10), -pL * .44, pL), 0, -pL * .44, 0, 0, 0, 0, 0xdfb44e], // base rim
      [remapV(CylG(pR * .84, pR * .84, pL * .10, 10), -pL * .33, pL), 0, -pL * .33, 0, 0, 0, 0, 0x99742a],   // extractor groove
      [remapV(CylG(pR * .38, pR * .38, pL * .02, 8), -pL * .495, pL), 0, -pL * .495, 0, 0, 0, 0, 0xb2b8be],  // primer cap
      [remapV(CylG(pR * .74, pR * .74, pL * .04, 10), pL * .49, pL), 0, pL * .49, 0, 0, 0, 0, 0x100b08],     // dark hollow mouth
    ]);
    // 12ga high-brass red shotgun shell (gleaming rim + brass cup, ribbed crimson hull, dark open crimp mouth)
    const sL = .068, sR = .0116;
    const sGeo = merge([
      [remapV(CylG(sR * 1.08, sR * 1.08, sL * .06, 12), -sL * .47, sL), 0, -sL * .47, 0, 0, 0, 0, 0xe8bc52], // brass flange rim
      [remapV(CylG(sR * 1.02, sR * 1.03, sL * .24, 12), -sL * .32, sL), 0, -sL * .32, 0, 0, 0, 0, 0xf4ce6e], // high-brass head cup
      [remapV(CylG(sR * .28, sR * .28, sL * .02, 8), -sL * .502, sL), 0, -sL * .502, 0, 0, 0, 0, 0xc2c8ce],  // silver primer
      [remapV(CylG(sR * .97, sR * .97, sL * .64, 12), sL * .11, sL), 0, sL * .11, 0, 0, 0, 0, 0xc21c14],     // crimson hull
      [remapV(CylG(sR * 1.01, sR * .96, sL * .09, 12), sL * .45, sL), 0, sL * .45, 0, 0, 0, 0, 0xa81610],    // flared open crimp lip
      [remapV(CylG(sR * .78, sR * .78, sL * .04, 10), sL * .485, sL), 0, sL * .485, 0, 0, 0, 0, 0x0d0605],   // dark hollow interior
    ]);
    const mk = (geo, rm) => {
      const m = new THREE.InstancedMesh(geo, mat({ vertexColors: true, roughness: 1, metalness: 1, roughnessMap: rm, metalnessMap: rm }), this.n);
      m.frustumCulled = false; m.castShadow = false; m.receiveShadow = true; scene.add(m); return m;
    };
    this.m = [mk(pGeo, makeRM(.90)), mk(sGeo, makeRM(.31))];
    this.sync();
  }
  eject(p, v, shell) { const c = this.a[this.i]; this.i = (this.i + 1) % this.n; c.p.copy(p); c.v.copy(v); c.w.set(rand(-22, 22), rand(-22, 22), rand(-22, 22)); c.life = 15; c.s = shell ? 1 : 0; c.b = 0; c.floor = Physics.support(p.x, p.z, .05, p.y, 0); c.yaw = fxRand(TAU); }
  update(dt) { let any = false; for (const c of this.a) { if (c.life <= 0) continue; any = true; c.life -= dt; if (c.life <= 0) { c.p.y = -99; continue; } if (c.b > 3) continue; c.v.y -= 12 * dt; c.p.addScaledVector(c.v, dt); c.r.x += c.w.x * dt; c.r.y += c.w.y * dt; c.r.z += c.w.z * dt; const rad = c.s ? .0115 : .0068, f = c.floor + rad; if (c.p.y < f) { c.p.y = f; c.v.y *= -.38; c.v.x *= .55; c.v.z *= .55; c.w.multiplyScalar(.5); if (c.b < 2) this.audio.clink(c.p, c.s, c.b); if (++c.b > 3) { c.r.set(PI / 2, c.yaw, 0, 'YXZ'); } } } if (any || this.was) this.sync(); this.was = any; }
  sync() { this.a.forEach((c, i) => { _q1.setFromEuler(c.r); for (let k = 0; k < 2; k++) this.m[k].setMatrixAt(i, _m1.compose(k === c.s && c.life > 0 ? c.p : _v1.set(0, -99, 0), _q1, _v2.set(1, 1, 1))); }); for (const m of this.m) m.instanceMatrix.needsUpdate = true; }
  clear() { for (const c of this.a) { c.life = 0; c.p.y = -99; } this.sync(); }
}
/* ---- Tracer & Muzzle Flash visual upgrades (lazy-initialized, zero Game.constructor edits) ---- */
let _tracerGeo = null, _tracerSet = null, _flashTex = null, _coneTex = null, _flashLast = -1;
const _tUp = new V3();
function upgradeTracer(t, G) {
  if (t._up) return; t._up = true;
  if (!_tracerGeo) {
    // Two crossed tapered ribbons along +Z (0 = trailing rear, 1 = leading hot tip)
    const p1 = new THREE.PlaneGeometry(.024, 1, 1, 1); p1.rotateX(PI / 2); p1.rotateZ(PI / 4);
    const p2 = new THREE.PlaneGeometry(.024, 1, 1, 1); p2.rotateX(PI / 2); p2.rotateZ(-PI / 4);
    _tracerGeo = merge([[p1, 0, 0, 0, 0, 0, 0], [p2, 0, 0, 0, 0, 0, 0]]);
  }
  const u = { uFade: { value: 1 }, uCol: { value: new THREE.Color(1, .82, .48) } };
  t.m.geometry = _tracerGeo;
  t.m.material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false, uniforms: u,
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `uniform float uFade; uniform vec3 uCol; varying vec2 vUv;
      void main(){
        float ax = abs(vUv.x - .5) * 2.;
        float core = exp(-ax * ax * 14.);
        float halo = exp(-ax * ax * 3.2) * .42;
        float tail = pow(clamp(vUv.y, 0., 1.), 1.35) * (1. - smoothstep(.90, 1., vUv.y));
        float a = (core * 1.1 + halo) * tail * uFade;
        if (a < .01) discard;
        vec3 col = mix(uCol * vec3(1.15, .62, .22), vec3(1.8, 1.55, 1.15), core * smoothstep(.3, .95, vUv.y));
        gl_FragColor = vec4(col * a, 1.);
      }`
  });
  t.u = u; t.max = .045;
  if (!_tracerSet) {
    _tracerSet = new Set();
    G.sparks.tickHooks.push(() => {
      for (const tr of _tracerSet) {
        if (tr.t <= 0 || !tr.m.visible) { _tracerSet.delete(tr); continue; }
        tr.u.uFade.value = Math.min(1, tr.t / tr.max * 1.25);
      }
    });
    G.sparks.clearHooks.push(() => { _tracerSet.clear(); });
  }
}
function updateTracerFX(G, t, a, b) {
  upgradeTracer(t, G);
  const l = a.distanceTo(b); if (l < 1.5) return;
  const k = Math.min(l * .55, 5.2), s = rand(.1, .4) * (l - k);
  t.m.position.copy(a).lerp(b, (s + k / 2) / l);
  t.m.lookAt(b); t.m.scale.set(1, 1, k); t.m.visible = true;
  t.t = t.max = .048; t.u.uFade.value = 1;
  t.u.uCol.value.setRGB(fxRand(1.0, 1.15), fxRand(.74, .88), fxRand(.38, .54));
  _tracerSet.add(t);
}
function ensureFlashFX(G) {
  const q = G.flashQ; if (q._fxInit) return q; q._fxInit = true;
  _flashTex = _flashTex || Tex.muzzleFlash();
  _coneTex = _coneTex || Tex.flashCone();
  q.material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
    uniforms: { map: { value: _flashTex }, uUv: { value: new THREE.Vector4(0, .5, .5, .5) }, uCol: { value: new THREE.Color(2.8, 2.0, 1.15) }, uS: { value: new THREE.Vector2(.4, .4) } },
    vertexShader: `uniform vec2 uS; varying vec2 vUv; void main(){ vUv = uv; vec3 p = position; p.xy *= uS; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.); }`,
    fragmentShader: `uniform sampler2D map; uniform vec4 uUv; uniform vec3 uCol; varying vec2 vUv;
      void main(){ vec4 t = texture2D(map, vUv * uUv.zw + uUv.xy); if (t.a < .01) discard; gl_FragColor = vec4(t.rgb * uCol, 1.); }`
  });
  // Forward 3D crossed-planes flame cone anchored at barrel tip (u=0 -> tip, u=1 -> forward)
  const cg = new THREE.Group();
  const c1 = new THREE.PlaneGeometry(1, 1); c1.translate(.5, 0, 0);
  const c2 = c1.clone(); c2.rotateX(PI / 2);
  const cm = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
    uniforms: { map: { value: _coneTex }, uCol: { value: new THREE.Color(2.5, 1.75, .95) } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 uCol; varying vec2 vUv;
      void main(){ vec4 t = texture2D(map, vUv); if (t.a < .01) discard; gl_FragColor = vec4(t.rgb * uCol, 1.); }`
  });
  const m1 = new THREE.Mesh(c1, cm), m2 = new THREE.Mesh(c2, cm);
  cg.add(m1, m2); cg.renderOrder = 8.2; q.add(cg); q._cone = cg; q._coneMat = cm; q._maxT = .06; q._baseI = 2.8;
  G.sparks.tickHooks.push(() => {
    if (!q.visible || G.muzT <= 0) return;
    const f = Math.min(1, Math.max(0, (G.muzT - .016) / Math.max(.02, q._maxT - .016)));
    const k = .45 + .55 * Math.sqrt(f);
    q.material.uniforms.uCol.value.setRGB(q._baseI * k, q._baseI * .76 * k, q._baseI * .44 * k);
    q._coneMat.uniforms.uCol.value.setRGB(q._baseI * .92 * k, q._baseI * .68 * k, q._baseI * .38 * k);
  });
  G.sparks.clearHooks.push(() => { q.visible = false; });
  return q;
}
function showMuzzleFlashFX(G, p, d, big) {
  const q = ensureFlashFX(G);
  let v = Math.floor(fxRng() * 4); if (v === _flashLast) v = (v + 1 + Math.floor(fxRng() * 3)) % 4; _flashLast = v;
  const tps = G.camT > .5;
  q.position.copy(p).addScaledVector(d, tps ? (big ? .12 : .07) : (big ? .20 : .09));
  q.quaternion.copy(G.cam.quaternion); q.rotateZ(rand(TAU)); // preserve exact existing rand() order
  const rScale = rand(.8, 1.2); // preserve exact existing rand() order
  q.scale.set(1, 1, 1);
  const sz = (big ? .32 : .20) * (tps ? 1.15 : .92) * rScale;
  const ax = fxRand(.82, 1.18), ay = fxRand(.82, 1.18);
  q.material.uniforms.uS.value.set(sz * ax, sz * ay);
  q.material.uniforms.uUv.value.set(...ATLAS2[v]);
  q._maxT = big ? .085 : .055;
  q._baseI = big ? 3.1 : 2.65;
  q.material.uniforms.uCol.value.setRGB(q._baseI, q._baseI * .78, q._baseI * .48);
  // Orient child forward flame cone along barrel direction `d` (+X of cone mesh -> world `d`).
  _fxQ.setFromUnitVectors(_tUp.set(1, 0, 0), _fxV.copy(d).normalize());
  q._cone.quaternion.copy(q.quaternion).invert().multiply(_fxQ);
  const cLen = (big ? .46 : .24) * fxRand(.85, 1.22);
  const cWid = (big ? .24 : .12) * fxRand(.85, 1.18);
  q._cone.scale.set(cLen, cWid, cWid);
  q._coneMat.uniforms.uCol.value.setRGB(q._baseI * .95, q._baseI * .72, q._baseI * .40);
  q.renderOrder = 8.2; q.visible = true;
}

/** Rain streaks + flashlight dust, positioned entirely in the vertex shader. */
/** Shelter stalls and the triage tent keep the rain off: centre x, z, half size x, half size z. */
const DRY = [[18.9, 16.1, 1.7, 2.15], [29.2, 25.3, 2.35, 2.1], [14.5, 26.1, 2.2, 1.9]], DRYG = 'float npDry(vec3 w){ return min(1.,' + DRY.map(([x, z, a, b]) => `step(abs(w.x-${x.toFixed(2)}),${a.toFixed(2)})*step(abs(w.z-${z.toFixed(2)}),${b.toFixed(2)})`).join('+') + ')*step(w.y,2.7); }';
class Weather {
  constructor(scene, atmo, fx) {
    const n = 1300, p = new Float32Array(n * 6), e = new Float32Array(n * 2); for (let i = 0; i < n; i++) { const x = rand(28), y = rand(16), z = rand(28); p.set([x, y, z, x, y, z], i * 6); e[i * 2 + 1] = 1; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('e', new THREE.BufferAttribute(e, 1)); this.u = { uTime: U.uTime, cam: { value: new V3() }, amt: { value: 0 }, amb: { value: new THREE.Color() }, uAO: U.uAO, fp: { value: new V3() }, fd: { value: new V3() }, fi: { value: 0 } };
    const beam = `uniform vec3 fp,fd; uniform float fi; float beam(vec3 w){ vec3 d=w-fp; float l=length(d); return fi*smoothstep(.88,.97,dot(d/l,fd))/(1.+l*l*.06)*smoothstep(.3,1.6,l); }`;
    this.rain = new THREE.LineSegments(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: this.u, vertexShader: `attribute float e; uniform float uTime,amt; uniform vec3 cam,amb; uniform sampler2D uAO; varying vec3 vC; ${DRYG} ${beam} void main(){ vec3 s=vec3(28.,16.,28.),q=position; q.y-=uTime*(13.+fract(position.x*7.3)*4.); q.x+=uTime*1.4; vec3 w=mod(q-cam+s*.5,s)+cam-s*.5; w.y+=e*.42; w.x-=e*.04; vec4 m=texture2D(uAO,(w.xz+${HALF}.)/${HALF * 2}.); float in_=step(.5,m.b)*step(w.y,m.g*16.); in_=max(in_,npDry(w)); float a=step(fract(position.z*91.7),amt)*(1.-in_)*step(0.,w.y); vC=(amb*1.5+vec3(1.,.95,.85)*beam(w)*.55)*a*(1.-e*.7); gl_Position=projectionMatrix*viewMatrix*vec4(w,1.); }`, fragmentShader: `varying vec3 vC; void main(){ gl_FragColor=vec4(vC,1.); }` }));
    // impact crowns: each point hops to a new random spot every cycle; height follows street / pavement, never indoors
    const sn = 900, sp = new Float32Array(sn * 3).map(() => Math.random()), sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3)); const iv = (B, a) => B.map(([p, q]) => `step(${p.toFixed(1)},${a})*step(${a},${q.toFixed(1)})`).join('+');
    this.splash = new THREE.Points(sg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { ...this.u, h: { value: 800 } }, vertexShader: `uniform float uTime,amt,h; uniform vec3 cam,amb; uniform sampler2D uAO; varying float vT; varying vec3 vC; ${DRYG} ${beam} void main(){ float t=uTime*(1.7+position.y)+position.x*9.; vT=fract(t); float c=floor(t); vec2 r=fract(sin(vec2(dot(vec2(position.x,c),vec2(12.9,78.2)),dot(vec2(position.z,c),vec2(39.3,11.1))))*43758.5); vec2 q=(r-.5)*22.; vec3 w=vec3(cam.x+q.x,0.,cam.z+q.y); float blk=(${iv(BX, 'w.x')})*(${iv(BZ, 'w.z')}); w.y=.02+blk*.15; vec4 m=texture2D(uAO,(w.xz+${HALF}.)/${HALF * 2}.); float in_=max(step(.5,m.b),npDry(w)); w.y+=.03; vC=(amb*.55+vec3(1.,.95,.85)*beam(w)*.8)*(1.-in_)*step(fract(position.z*91.7),amt)*(.6+m.a); vec4 v=viewMatrix*vec4(w,1.); gl_PointSize=clamp((.05+.09*vT)*h/-v.z,0.,46.); gl_Position=projectionMatrix*v; }`,
      fragmentShader: `varying float vT; varying vec3 vC; void main(){ vec2 p=(gl_PointCoord-.5)*2.; p.y=p.y*2.6+.4; float r=length(p); float ring=smoothstep(.16,.0,abs(r-(.25+vT*.65)))*(1.-vT); vec2 q=(gl_PointCoord-.5)*2.; float jet=smoothstep(.16,.0,abs(q.x+sin(q.y*9.)*.05))*step(q.y,.1)*smoothstep(-.9*(1.-vT),.1,q.y)*(1.-vT)*step(vT,.55); gl_FragColor=vec4(vC*(ring*1.1+jet*.8),1.); }` }));
    const dn = 700, dp = new Float32Array(dn * 3).map(() => rand(14)), dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(dp, 3)); this.dust = new THREE.Points(dg, new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, uniforms: { ...this.u, h: { value: 800 }, ind: { value: 0 }, uPrev: U.uPrev, uFx: U.uFx }, vertexShader: `uniform float uTime,h,ind; uniform vec3 cam,amb; varying float vA,vD; ${beam} void main(){ vec3 q=position+vec3(sin(uTime*.31+position.y*3.)*.5,-uTime*.07,cos(uTime*.23+position.x*3.)*.5); vec3 w=mod(q-cam+7.,14.)+cam-7.; vec4 v=viewMatrix*vec4(w,1.); vA=(beam(w)*.4+ind*.03)*(.4+fract(position.z*17.)); gl_PointSize=clamp(.007*h/-v.z,1.,3.5); vD=length(v.xyz); gl_Position=projectionMatrix*v; }`, fragmentShader: `${SOFT} varying float vA,vD; void main(){ float d=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(vec3(1.,.93,.8)*vA*max(0.,1.-d)*npSoft(vD,.3),0.); }` }));
    for (const m of [this.rain, this.splash]) { m.frustumCulled = false; m.renderOrder = 8; scene.add(m); } this.dust.frustumCulled = false;
    // volumetric beam: 12-step in-scattering march through the light cone, clipped at the aimed surface.
    const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); this.beam = new THREE.Mesh(bg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, uniforms: { fi: this.u.fi, fp: this.u.fp, fd: this.u.fd, uTime: U.uTime, uPrev: U.uPrev, uFx: U.uFx, uNoise: U.uNoise, k: { value: 1 }, far: { value: 14 } }, vertexShader: `varying vec3 vR; void main(){ vec4 r=inverse(projectionMatrix)*vec4(position.xy,1.,1.); vR=(inverse(viewMatrix)*vec4(r.xyz/r.w,0.)).xyz; gl_Position=vec4(position.xy,0.,1.); }`,
      fragmentShader: `uniform sampler2D uPrev,uNoise; uniform vec2 uFx; uniform vec3 fp,fd; uniform float fi,uTime,k,far; varying vec3 vR; float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
        void main(){ vec3 r=normalize(vR); float s=(h(gl_FragCoord.xy)+.2)*.5,a=0.,zz=min(far,texture2D(uPrev,gl_FragCoord.xy/uFx).a); for(int i=0;i<12;i++){ if(s>zz) break; vec3 w=cameraPosition+r*s,d=w-fp; float l=length(d)+.001,c=dot(d/l,fd); float n=texture2D(uNoise,w.xz*.23+vec2(uTime*.02,w.y*.31-uTime*.015)).r; n=.15+2.1*n*n; a+=smoothstep(.90,.995,c)*(1.+3.*smoothstep(.985,1.,c))*n*step(.25,dot(d,fd))/(1.+l*l*.22)*(.5+s*.12); s*=1.27; s+=.12; } gl_FragColor=vec4(vec3(1.,.93,.8)*a*fi*k,0.); }` })); this.beam.frustumCulled = false; this.beam.renderOrder = 6; fx.add(this.beam, this.dust); this.level = 0;
  }
  update(dt, cam, atmo, flash, on, want, tps, h) { this.level = damp(this.level, want, .25, dt); this.u.cam.value.copy(cam); this.u.amt.value = this.level; this.rain.visible = this.splash.visible = this.level > .01; this.splash.material.uniforms.h.value = h; U.uRain.value = this.level; this.u.amb.value.copy(atmo.k.fog).multiplyScalar(.5).addScalar(.012 + atmo.bolt * .2); this.u.fp.value.copy(flash.position); this.u.fd.value.subVectors(flash.target.position, flash.position).normalize(); this.u.fi.value = on; this.beam.visible = on > .02; this.dust.visible = on > .02 || this.dust.material.uniforms.ind.value > 0; this.dust.material.uniforms.h.value = h; const bu = this.beam.material.uniforms; bu.k.value = lerp(0.0035, .013, tps); bu.far.value = 14; }
}

export { Casings, Decals, Mist, Particles, Puffs, Weather, fxRand, fxRng, showMuzzleFlashFX, updateTracerFX };
