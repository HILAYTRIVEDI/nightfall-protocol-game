import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import * as THREE from 'three';
import { U } from './materials.js';

/* ============================================================================
   9. POST — EffectComposer chain
   World (HDR scene → half-res colour+distance copy → AO → effects layer) → depth
   of field → motion blur → bloom + ACES + grade → FXAA + sharpen to the screen.
   Tone mapping and the sRGB transfer happen once, in GradePass.
   ========================================================================== */
const _vs = 'varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }';
const fsm = (u, f) => new THREE.ShaderMaterial({ uniforms: u, vertexShader: _vs, fragmentShader: f, depthTest: false, depthWrite: false, toneMapped: false });
const HDR = (w = 4, h = 4) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
class QuadPass extends Pass {
  constructor() { super(); this.fsq = new FullScreenQuad(null); }
  draw(r, m, t) { this.fsq.material = m; r.setRenderTarget(t); this.fsq.render(r); }
}
class WorldPass extends QuadPass {
  constructor() {
    super(); this.main = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType }); this.main.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType); this.prev = HDR(); this.fx = HDR(); this.ao = HDR(); this.ab = HDR(); U.uPrev.value = this.prev.texture; this.aoOn = true; this.last = new THREE.Matrix4(); this.cur = new THREE.Matrix4();
    this.copy = fsm({ t: { value: this.main.texture }, z: { value: this.main.depthTexture }, pi: { value: new THREE.Matrix4() } }, `uniform sampler2D t,z; uniform mat4 pi; varying vec2 v; void main(){ vec4 q=pi*vec4(v*2.-1., texture2D(z,v).r*2.-1., 1.); vec3 c=texture2D(t,v).rgb; if(!(c.r+c.g+c.b>=0.)) c=vec3(0.); gl_FragColor=vec4(min(c,vec3(20.)), length(q.xyz/q.w)); }`);
    // scalable ambient obscurance: 9-tap spiral over reconstructed view positions, 0.6 m reach
    this.aoM = fsm({ d: { value: this.main.depthTexture }, pi: { value: new THREE.Matrix4() }, px: { value: new THREE.Vector2() }, fs: { value: new THREE.Vector2(1, 1) }, k: { value: 1 } }, `uniform sampler2D d; uniform mat4 pi; uniform vec2 px,fs; uniform float k; varying vec2 v; vec3 P(vec2 u){ u=(floor(u*fs)+.5)/fs; vec4 q=pi*vec4(u*2.-1.,texture2D(d,u).r*2.-1.,1.); return q.xyz/q.w; }     // full-precision depth: half-float distance banded on flat walls
      void main(){ vec3 p=P(v); float D=length(p); if(D>70.||D<.42){ gl_FragColor=vec4(1.,D,0.,1.); return; } vec3 r=P(v+vec2(px.x,0.))-p,l=p-P(v-vec2(px.x,0.)),t=P(v+vec2(0.,px.y))-p,b=p-P(v-vec2(0.,px.y)); vec3 n=normalize(cross(abs(r.z)<abs(l.z)?r:l, abs(t.z)<abs(b.z)?t:b)); float R=.6, S=k*R/max(-p.z,.3); vec2 g=gl_FragCoord.xy; float a0=6.2831*fract(52.9829*fract(dot(floor(mod(g,4.)),vec2(.0671,.00584))*17.)), o=0.;
        for(int i=0;i<9;i++){ float a=a0+float(i)*2.399,rr=(float(i)+.6)/9.; vec2 u=v+vec2(cos(a),sin(a))*rr*S*vec2(px.x/px.y,1.); vec3 q=P(u)-p; float qq=dot(q,q); float ql=sqrt(qq)+1e-4; o+=max(0.,dot(q,n)/ql-.16-.006*D/ql)*1.25*max(0.,1.-qq/(R*R))*smoothstep(.01,.05,ql); }
        float ao=pow(clamp(1.-o*.40,0.,1.),1.6); gl_FragColor=vec4(mix(ao,1.,smoothstep(45.,70.,D)),D,0.,1.); }`);
    this.aoB = fsm({ t: { value: this.ao.texture }, px: { value: new THREE.Vector2() } }, `uniform sampler2D t; uniform vec2 px; varying vec2 v; void main(){ vec2 c=texture2D(t,v).rg; float s=0.,w=0.; for(int y=-1;y<=2;y++) for(int x=-1;x<=2;x++){ vec2 q=texture2D(t,v+(vec2(x,y)-.5)*px).rg; float k=max(0.,1.-abs(q.g-c.g)/(.04*c.g+.06))+1e-3; s+=q.r*k; w+=k; } gl_FragColor=vec4(s/w,c.g,0.,1.); }`);
    this.mix = fsm({ t: { value: this.main.texture }, f: { value: this.fx.texture }, a: { value: this.ab.texture }, on: { value: 1 } }, `uniform sampler2D t,f,a; uniform float on; varying vec2 v; void main(){ vec4 e=texture2D(f,v); vec3 c=texture2D(t,v).rgb; if(!(c.r+c.g+c.b>=0.)) c=vec3(0.); float o=mix(1.,texture2D(a,v).r,on); float l=dot(c,vec3(.3,.59,.11)); c*=mix(o,1.,smoothstep(.7,2.2,l)); gl_FragColor=vec4(c*(1.-clamp(e.a,0.,1.))+max(e.rgb,0.),1.); }`);
  }
  setSize(w, h) { const a = Math.max(2, w >> 1), b = Math.max(2, h >> 1); this.main.setSize(w, h); for (const t of [this.prev, this.fx, this.ao, this.ab]) t.setSize(a, b); U.uFx.value.set(a, b); this.aoM.uniforms.px.value.set(1 / a, 1 / b); this.aoM.uniforms.fs.value.set(w, h); this.aoB.uniforms.px.value.set(1 / a, 1 / b); }
  render(r, out) {
    const { scene, fxScene, cam } = this; r.setRenderTarget(this.main); r.clear(); r.render(scene, cam); this.last.copy(this.cur); this.cur.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); this.copy.uniforms.pi.value.copy(cam.projectionMatrixInverse); this.draw(r, this.copy, this.prev); U.uPVP.value.copy(this.cur); U.uPCam.value.copy(cam.position);
    if (this.aoOn) { const u = this.aoM.uniforms; u.pi.value.copy(cam.projectionMatrixInverse); u.k.value = .5 * cam.projectionMatrix.elements[5]; this.draw(r, this.aoM, this.ao); this.draw(r, this.aoB, this.ab); } r.setRenderTarget(this.fx); r.setClearColor(0, 0); r.clear(); r.render(fxScene, cam); r.setClearColor(0, 1); this.mix.uniforms.on.value = this.aoOn ? 1 : 0; this.draw(r, this.mix, out);
  }
}
/** Golden-angle bokeh. `amt` is zero during normal play, so the pass is skipped entirely. */
class DofPass extends QuadPass {
  constructor() { super(); this.enabled = false; this.m = fsm({ t: { value: null }, d: U.uPrev, foc: { value: 5 }, amt: { value: 0 }, asp: { value: 1 }, mode: { value: 0 } }, `uniform sampler2D t,d; uniform float foc,amt,asp,mode; varying vec2 v; float coc(float D){ float f=clamp(abs(D-foc)/max(foc,.1)-.25,0.,1.)*step(foc,D)+clamp((foc*.55-D)/max(foc*.55,.1),0.,1.)*step(D,foc); if(mode>.5&&D<.5) f=smoothstep(.30,.10,D); return f*amt; } void main(){ float D=texture2D(d,v).a, c=coc(D); vec3 s=texture2D(t,v).rgb; float w=1.; float a0=fract(sin(dot(gl_FragCoord.xy,vec2(12.9,78.2)))*43758.5)*6.28; for(int i=1;i<22;i++){ float a=a0+float(i)*2.399, r=sqrt(float(i)/22.); vec2 o=vec2(cos(a)/asp,sin(a))*r*.013*amt; float q=coc(texture2D(d,v+o).a), k=smoothstep(r*.8,r,max(q,c)/max(amt,.01))*step(.02,max(c,q)); s+=min(texture2D(t,v+o).rgb,vec3(6.))*k; w+=k; } gl_FragColor=vec4(s/w,1.); }`); }
  render(r, out, inp) { this.m.uniforms.t.value = inp.texture; this.draw(r, this.m, out); }
}
/** Camera-velocity blur from depth reprojection, plus a directional smear for heavy swings. Hands and weapon stay sharp. */
class MotionPass extends QuadPass {
  constructor(w) { super(); this.w = w; this.enabled = false; this.m = fsm({ t: { value: null }, d: U.uPrev, pi: { value: new THREE.Matrix4() }, cw: { value: new THREE.Matrix4() }, lp: { value: w.last }, amt: { value: 0 }, sw: { value: new THREE.Vector2() } }, `uniform sampler2D t,d; uniform mat4 pi,cw,lp; uniform float amt; uniform vec2 sw; varying vec2 v; void main(){ float D=texture2D(d,v).a; vec4 q=pi*vec4(v*2.-1.,1.,1.); vec3 W=(cw*vec4(normalize(q.xyz/q.w)*min(D,120.),1.)).xyz; vec4 p=lp*vec4(W,1.); vec2 e=(v-(p.xy/p.w*.5+.5))*amt*.7+sw*.018*smoothstep(.1,.5,length(v-.5)); float l=length(e); e*=min(1.,.022/max(l,1e-5)); if(D<.55) e*=.0; vec3 s=vec3(0.); float n=fract(sin(dot(gl_FragCoord.xy,vec2(12.9,78.2)))*43758.5)-.5; for(int i=0;i<7;i++){ vec2 u=v+e*((float(i)+n)/6.-.5); s+=texture2D(t,texture2D(d,u).a<.55?v:u).rgb; } gl_FragColor=vec4(s/7.,1.); }`); }
  render(r, out, inp) { const u = this.m.uniforms, c = this.w.cam; u.t.value = inp.texture; u.pi.value.copy(c.projectionMatrixInverse); u.cw.value.copy(c.matrixWorld); this.draw(r, this.m, out); }
}
class GradePass extends QuadPass {
  constructor() {
    super(); this.a = HDR(); this.b = HDR(); this.c = HDR(); this.e = HDR();
    this.bright = fsm({ t: { value: null }, px: { value: new THREE.Vector2() } }, `uniform sampler2D t; uniform vec2 px; varying vec2 v; vec3 g(vec2 o){ vec3 c=clamp(texture2D(t,v+o*px).rgb,0.,24.); if(!(c.r+c.g+c.b>=0.)) c=vec3(0.); float l=max(c.r,max(c.g,c.b)); return c*smoothstep(1.,2.8,l)/(1.+l*.25); } void main(){ gl_FragColor=vec4((g(vec2(-1,-1))+g(vec2(1,-1))+g(vec2(-1,1))+g(vec2(1,1)))*.25,1.); }`);
    this.blur = fsm({ t: { value: null }, d: { value: new THREE.Vector2() } }, `uniform sampler2D t; uniform vec2 d; varying vec2 v; void main(){ vec3 c=texture2D(t,v).rgb*.227; c+=(texture2D(t,v+d*1.385).rgb+texture2D(t,v-d*1.385).rgb)*.316; c+=(texture2D(t,v+d*3.231).rgb+texture2D(t,v-d*3.231).rgb)*.0703; gl_FragColor=vec4(c,1.); }`);
    this.fin = fsm({ t: { value: null }, b1: { value: this.a.texture }, b2: { value: this.e.texture }, exp: { value: 1 }, hurt: { value: 0 }, crit: { value: 0 }, night: { value: 0 }, asp: { value: 1 } }, `uniform sampler2D t,b1,b2; uniform float exp,hurt,crit,night,asp; varying vec2 v;
      vec3 aces(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
      void main(){ vec2 c=v-.5; float r2=dot(c*vec2(mix(1.,asp,.35),1.),c*vec2(mix(1.,asp,.35),1.)); vec2 o=c*(hurt*.0025+crit*.002)*r2*16.; vec3 k=vec3(texture2D(t,v+o).r,texture2D(t,v).g,texture2D(t,v-o).b); k+=texture2D(b1,v).rgb*.22+texture2D(b2,v).rgb*.36;
        float vg=smoothstep(.66,.08,r2*(1.+crit*.5)); k*=mix(mix(.52,.34,night),1.,vg); k=aces(k*exp*1.42); float l=dot(k,vec3(.3,.59,.11));
        k=mix(vec3(l),k,mix(.66,.80,night)-crit*.5); k*=mix(mix(vec3(.95,1.0,.93),vec3(.90,.99,1.08),night),mix(vec3(1.03,1.0,.88),vec3(1.03,1.0,.94),night),smoothstep(.04,.62,l)); k+=vec3(.0006,.0009,.0010)*(1.-l);
        k=mix(k,vec3(.32,.01,.005)*(l+.25),clamp((1.-vg)*(hurt*1.3+crit*.75),0.,.85)); gl_FragColor=vec4(pow(clamp(k,0.,1.),vec3(1./2.2)),1.); }`);
  }
  setSize(w, h) { const a = Math.max(2, w >> 2), b = Math.max(2, h >> 2); this.a.setSize(a, b); this.b.setSize(a, b); this.c.setSize(Math.max(2, a >> 2), Math.max(2, b >> 2)); this.e.setSize(Math.max(2, a >> 2), Math.max(2, b >> 2)); this.fin.uniforms.asp.value = w / h; this.bright.uniforms.px.value.set(1 / w, 1 / h); }
  render(r, out, inp) { this.bright.uniforms.t.value = inp.texture; this.draw(r, this.bright, this.a); const bl = (s, x, y, d) => { this.blur.uniforms.t.value = s.texture; this.blur.uniforms.d.value.set(x, y); this.draw(r, this.blur, d); }, aw = 1 / this.a.width, ah = 1 / this.a.height, cw = 1 / this.c.width, ch = 1 / this.c.height; bl(this.a, aw, 0, this.b); bl(this.b, 0, ah, this.a); bl(this.a, cw * .5, 0, this.c); bl(this.c, 0, ch, this.e); bl(this.e, cw, 0, this.c); bl(this.c, 0, ch * 1.6, this.e); this.fin.uniforms.t.value = inp.texture; this.draw(r, this.fin, out); }
}
/** FXAA on display-referred colour, adaptive sharpening (recovers detail when upscaling), then film grain. */
class ScreenPass extends QuadPass {
  constructor() { super(); this.m = fsm({ t: { value: null }, px: { value: new THREE.Vector2() }, time: { value: 0 }, sharp: { value: .3 }, aa: { value: 1 } }, `uniform sampler2D t; uniform vec2 px; uniform float time,sharp,aa; varying vec2 v; float L(vec3 c){ return dot(c,vec3(.299,.587,.114)); } float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
    void main(){ vec3 m=texture2D(t,v).rgb, n=texture2D(t,v+vec2(0.,px.y)).rgb, s=texture2D(t,v-vec2(0.,px.y)).rgb, e=texture2D(t,v+vec2(px.x,0.)).rgb, w=texture2D(t,v-vec2(px.x,0.)).rgb; float lm=L(m),ln=L(n),ls=L(s),le=L(e),lw=L(w), mn=min(lm,min(min(ln,ls),min(le,lw))), mx=max(lm,max(max(ln,ls),max(le,lw))), rg=mx-mn; vec3 c=m;
      if(aa>.5 && rg>max(.035,mx*.11)){ float nw=L(texture2D(t,v+vec2(-px.x,px.y)).rgb),ne=L(texture2D(t,v+px).rgb),sw=L(texture2D(t,v-px).rgb),se=L(texture2D(t,v+vec2(px.x,-px.y)).rgb); vec2 d=vec2(-((nw+ne)-(sw+se)),((nw+sw)-(ne+se))); d=vec2((nw+ne+2.*ln)-(sw+se+2.*ls),(ne+se+2.*le)-(nw+sw+2.*lw)); vec2 dir=normalize(vec2(-d.x,d.y)+1e-5); dir=vec2(dir.x,dir.y); float q=min(abs(dir.x),abs(dir.y))*4.; vec2 d1=dir*px*.55, d2=clamp(dir/max(q,.12),-3.,3.)*px; vec3 A=.5*(texture2D(t,v+d1).rgb+texture2D(t,v-d1).rgb), B=A*.5+.25*(texture2D(t,v+d2).rgb+texture2D(t,v-d2).rgb); float lb=L(B); c=(lb<mn||lb>mx)?A:B; }
      else { float amp=sqrt(clamp(min(mn,1.-mx)/max(mx,1e-3),0.,1.)); float k=-amp*sharp*.19; c=clamp((m+(n+s+e+w)*k)/(1.+4.*k),0.,1.); }
      float l=L(c); c+=(h(gl_FragCoord.xy+fract(time*7.13)*vec2(937.,613.))-.5)*mix(.030,.022,l); gl_FragColor=vec4(c,1.); }`); }
  setSize(w, h) { this.m.uniforms.px.value.set(1 / w, 1 / h); }
  render(r, out, inp) { this.m.uniforms.t.value = inp.texture; this.draw(r, this.m, this.renderToScreen ? null : out); }
}
class Post {
  constructor(r) { this.r = r; this.comp = new EffectComposer(r, HDR()); this.comp.setPixelRatio(1); this.world = new WorldPass(); this.dof = new DofPass(); this.motion = new MotionPass(this.world); this.grade = new GradePass(); this.screen = new ScreenPass(); for (const p of [this.world, this.dof, this.motion, this.grade, this.screen]) this.comp.addPass(p); this.fin = this.grade.fin; this.main = this.world.main; this.prev = this.world.prev; }
  size(w, h) { this.comp.setSize(w, h); }
  render(scene, cam, fxScene, o) { const W = this.world, D = this.dof.m.uniforms, M_ = this.motion.m.uniforms; W.scene = scene; W.cam = cam; W.fxScene = fxScene; this.dof.enabled = o.dof > .02; D.amt.value = o.dof; D.foc.value = o.focus; D.mode.value = o.ads ? 1 : 0; D.asp.value = cam.aspect; this.motion.enabled = o.blur > .02 || o.swing.lengthSq() > .001; M_.amt.value = o.blur; M_.sw.value.copy(o.swing); this.screen.m.uniforms.time.value = o.time; this.comp.render(0); }
}


export { Post };
