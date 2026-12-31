import * as THREE from 'three';
import { V3 } from './core.js';
import { DIMS } from './rig.js';
import { Tex } from './textures.js';

/* ============================================================================
   3. MATERIALS + GLOBAL SHADER PATCHES
   Three things are injected into every lit material:
     - height-weighted fog that pools at street level
     - a baked world occlusion map (contact AO + "inside a building" mask), so
       interiors are genuinely dark for every object, static or animated
     - an indoor/outdoor test per point light, which stops unshadowed streetlights
       leaking through walls
   ========================================================================== */
/** GLSL: fade out where a particle meets solid geometry, using the scene distance stored in the half-res copy. */
const SOFT = `uniform sampler2D uPrev; uniform vec2 uFx; float npSoft(float d, float k){ float z=texture2D(uPrev, gl_FragCoord.xy/uFx).a; return smoothstep(0.,k,z-d); }`;
const HALF = 86;                                            // half-extent of the baked world map, metres
const N_POOL = 5, N_POINT = N_POOL + 4;                                          // fixed point-light count: 5 pooled + muzzle + 2 flares + torch bounce
const U = {                                                 // uniforms shared by every patched material
  uAO: { value: null }, uPLIn: { value: new Array(N_POINT).fill(.5) }, uVM: { value: new THREE.Color(0, 0, 0) }, uNoise: { value: null }, uWet: { value: 0 }, uPrev: { value: null }, uPVP: { value: new THREE.Matrix4() }, uPCam: { value: new V3() }, uRain: { value: 0 }, uFx: { value: new THREE.Vector2(1, 1) }, uSSR: { value: 24 }, uRimC: { value: new THREE.Color() }, uSkyH: { value: new THREE.Color() }, uSkyT: { value: new THREE.Color() }, uTime: { value: 0 }, uStn: { value: new THREE.Vector2(0, 0) }, uSunSh: { value: null }, uTorSh: { value: null },
};
{
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = `#ifdef USE_FOG\n varying float vFogDepth; varying vec3 vNPW;\n#endif\n#ifdef NP_EDGE\n varying vec2 vNpUv;\n#endif`;
  C.fog_vertex = `#ifdef NP_EDGE\n vNpUv = vec2(position.x*1.7+position.z, position.y+position.x*.6);\n#endif\n#ifdef USE_FOG\n vFogDepth = length(mvPosition.xyz); vNPW = mvPosition.xyz * mat3(viewMatrix) + cameraPosition;\n#endif`;
  C.fog_pars_fragment = `#ifdef NP_EDGE
 varying vec2 vNpUv; uniform sampler2D uNoise;
#endif
#ifdef USE_FOG
    uniform vec3 fogColor; varying float vFogDepth; varying vec3 vNPW; uniform float fogDensity;
    #ifdef USE_WAO
      uniform sampler2D uAO; uniform float uPLIn[ NUM_POINT_LIGHTS ]; uniform vec3 uVM; uniform vec2 uStn; float npIn = 0.0;
      vec4 npM; bool npMOk = false; vec4 npMap(){ if(!npMOk){ npM = texture2D(uAO, (vNPW.xz + ${HALF}.0) / ${HALF * 2}.0); npMOk = true; } return npM; }     // the world map is read once per pixel and shared
      float npWetIn(){ vec4 m = npMap(); return smoothstep(.35,.65,m.b) * (1.0 - smoothstep(m.g*16.0-.2, m.g*16.0-.04, vNPW.y)); }
      float npAmbient(){
        vec4 m = npMap();
        npIn = smoothstep(.35,.65,m.b) * (1.0 - smoothstep(m.g*16.0-.2, m.g*16.0-.04, vNPW.y));
        return mix(m.r, 1.0, smoothstep(0.0, 2.4, vNPW.y - .1)) * mix(1.0, .07, npIn);
      }
      #ifdef NP_W
      uniform sampler2D uNoise, uPrev; uniform float uWet, uTime, uRain, uSSR; uniform mat4 uPVP; uniform vec3 uPCam, uSkyH, uSkyT; vec3 npN; float npEdge = 0.0, npPud = 0.0, npDep = 0.0, npOil = 0.0, npOph = 0.0;
      // World-space weathering. Everything is keyed to position, orientation and curvature, so texture repeats never line up.
      float npGrime(inout vec3 c, inout float metal, inout float rough, vec3 vn){
        vec3 p = vNPW; npN = normalize(cross(dFdx(p), dFdy(p))); float up = npN.y, side = 1.0 - smoothstep(.35,.75,abs(up)); vec2 h = abs(npN.x) > abs(npN.z) ? p.zy : p.xy; vec2 q = abs(up) > .6 ? p.xz : h;
        vec4 a = texture2D(uNoise, q*.043 + .13), b = texture2D(uNoise, q.yx*.19 + .57); float lum = dot(c, vec3(.33));
        c *= mix(.84, 1.11, a.r); c = mix(c, vec3(lum)*vec3(1.0,.99,.93), (a.g-.45)*.22); rough = clamp(rough + (a.b-.5)*.14 + (b.r-.5)*.10, .06, .99);
        // rain runoff & soot: sharper vertical drips heaviest below window sills and roof ledges
        vec2 sq = vec2(h.x*1.15, h.y*.032); float st = texture2D(uNoise, sq).a * texture2D(uNoise, sq*vec2(.37,1.9)+.4).b;
        float sy = fract((p.y-.35)/3.25), led = .38 + .62*pow(sy, 1.8) + .45*smoothstep(.0,.12,sy)*(1.-smoothstep(.12,.30,sy));
        float streak = smoothstep(.22,.48,st)*clamp(led,0.,1.2)*side; c *= 1.0 - streak*.42; rough = clamp(rough + streak*.04 - streak*uWet*.18, .06, .99);
        // splash-back, rising damp & mould near ground; faint pale salt efflorescence band just above it
        float ao = npMap().r; float low = exp(-max(p.y-.1,0.0)*1.35)*side*(.40+.85*b.g); float cor = (1.0-ao)*(1.0-smoothstep(.0,1.4,p.y))*(.55+.75*a.b); float g = clamp(low*.72 + cor*.90, 0.0, .82);
        float effBand = smoothstep(.35,.75,p.y)*(1.-smoothstep(.95,1.8,p.y))*side*smoothstep(.45,.78,b.r*.6+a.b*.4);
        c = mix(c, c*vec3(.38,.40,.31) + vec3(.009,.010,.007), g); c = mix(c, vec3(.22,.22,.20), effBand*.18); rough = mix(rough, .95, max(g*.75, effBand*.5)); metal *= 1.0-g*.82;
        // dust and lichen settle on ledges, not on the road itself
        float ledge = smoothstep(.8,.97,up)*smoothstep(.35,1.1,p.y); c = mix(c, vec3(.105,.1,.08), ledge*smoothstep(.35,.7,a.g)*.55); rough = mix(rough,.95,ledge*.4);
        // bevels and creases: normals turn quickly there, so paint and arrises wear through
        float dist = length(cameraPosition-p), k = length(fwidth(normalize(vn)))/max(length(fwidth(p)),1e-4); npEdge = smoothstep(14.0,46.0,k)*smoothstep(.34,.62,b.a*.55+a.a*.5)*(1.0-smoothstep(9.0,24.0,dist));
        #ifdef NP_METAL
          c = mix(c, vec3(.25,.235,.22), npEdge*.85); metal = mix(metal, .85, npEdge); rough = mix(rough, .34, npEdge*.8);
        #else
          c = mix(c, c*1.7+.035, npEdge*.7);
        #endif
        #ifndef NP_GROUND
          float wet = uWet*(1.0-npWetIn())*smoothstep(-.2,.7,up+ .25*streak+.12); c *= 1.0 - wet*.28*(1.0-metal*.7); rough = mix(rough, mix(max(.44, rough*.62), max(.18, rough*.45), metal), wet*.78);
        #endif
        #ifdef NP_GROUND
        { float in0 = npWetIn(), dry = 1.0-in0, road = dry*(1.0-smoothstep(.03,.09,p.y)); vec4 det = texture2D(uNoise, p.xz*.31), fin = texture2D(uNoise, p.xz*1.7);
          // paired wheel tracks: distance to the nearest avenue centre line (-42, 0, 42) on each axis, then to its lane, then to a wheel
          vec4 o1 = texture2D(uNoise, p.xz*.083+.31), o2 = texture2D(uNoise, p.zx*.47+.19);
          vec2 av = min(abs(p.xz), abs(abs(p.xz)-42.0)), ln = abs(av - mix(vec2(2.4), vec2(3.4,3.0), step(abs(p.xz), vec2(21.0)))) + (a.g-.5)*.5, wh = abs(ln-.76);
          vec2 tk = (1.0-smoothstep(vec2(.07),vec2(.27),wh+(o2.g-.5)*.16))*smoothstep(.12,.48,vec2(b.r,b.b)*.6+vec2(o1.b,o1.r)*.4); float trk = max(tk.x,tk.y)*road;
          // world-space asphalt repair patches & sealed tar seams break up tiling at 20 m (reusing existing noise fetches)
          float patchW = smoothstep(.62,.66,o1.r*.62+a.b*.38)*road;
          float seamW = (1.0-smoothstep(.0,.032,abs(o1.b-.5)))*smoothstep(.30,.65,a.g)*road;
          float mud = smoothstep(.56,.76,o1.g*.72+o2.r*.2+fin.a*.14)*road, drip = max(1.0-smoothstep(.1,.75,ln.x), 1.0-smoothstep(.1,.75,ln.y));
          float oil = smoothstep(.62,.74,o1.a*.42+o2.b*.4+drip*.16+(fin.a-.5)*.07)*road*(1.0-mud);
          c = mix(c, c*vec3(.78,.80,.82), patchW*.55); rough = mix(rough, .74, patchW*.5);
          c *= 1.0 - seamW*.38; rough = mix(rough, .64, seamW*.65);
          c = mix(c, vec3(.058,.046,.032)*(.60+.75*o2.a), mud*.85*(1.0-trk*.4)); rough = mix(rough, .90, mud*.75);
          c *= 1.0-trk*.30; rough = mix(rough, max(.58, rough*.80), trk); c = mix(c, c*vec3(.34,.33,.36), oil*.72); rough = mix(rough, .34, oil*.62); metal *= 1.0-max(mud,oil);
          npOil = smoothstep(.0,.5,oil)*(1.0-.6*smoothstep(.6,1.0,oil)); npOph = oil*1.5+o2.g*1.6+o1.b;
          // signed metres of standing water: dry keeps pools in potholes/gutters only; rain fills low spots, ruts & seams while leaving crowns matte
          float wd = (npMap().a - .5)*.2 + (det.b-.5)*.024 + (det.a-.5)*.012 + (fin.a-.5)*.010 - .020 + uWet*(.026+.010*trk+.008*seamW);
          float damp_ = smoothstep(-.055,-.006,wd)*dry, film = smoothstep(-.012,.016,wd)*dry; npPud = film*mix(.22, 1.0, smoothstep(.0,.032,wd)); npDep = max(wd,0.0);
          c *= 1.0-.38*damp_; c *= 1.0 - uWet*.16*dry; rough = mix(rough, max(.48, rough*.64), max(damp_*damp_, uWet*.65*dry)); c = mix(c, c*exp(-npDep*vec3(11.,9.5,8.5)) + vec3(.004,.0044,.0038)*min(npDep*28.,1.), film); rough = mix(rough, mix(.26,.045,npPud), film); metal *= 1.0-film; }
        #endif
        return rough;
      }
      float npH(vec2 q){ return fract(sin(dot(q,vec2(127.1,311.7)))*43758.5453); }
      /** Expanding drop rings: gradient of a decaying ring in each cell, two scales. */
      vec2 npRipple(vec2 q){ vec2 g = vec2(0.); for(int L=0;L<2;L++){ float s = L==0?3.2:5.7; vec2 u=q*s+float(L)*17.3, id=floor(u), f=fract(u)-.5; float r=npH(id), t=fract(uTime*(.75+r*.5)+r*7.); vec2 o=(vec2(npH(id+3.1),npH(id+7.7))-.5)*.5; vec2 d=f-o; float l=length(d), R=t*.46; float w=sin((l-R)*46.)*exp(-abs(l-R)*22.)*(1.-t)*step(npH(id+1.7+floor(uTime*(.75+r*.5)+r*7.)), .15+uRain*.85); g+=d/max(l,.001)*w; } return g; }
      /** Reflection for standing water: march the previous frame's depth, fall back to the sky probe. */
      vec4 npSSR(vec3 p, vec3 r){ float s=.25; vec3 q; for(int i=0;i<30;i++){ if(float(i)>=uSSR) break; q=p+r*s; vec4 c=uPVP*vec4(q,1.); if(c.w<=0.) break; vec2 uv=c.xy/c.w*.5+.5; if(uv.x<.0||uv.x>1.||uv.y>1.||uv.y<0.) break; vec4 t=texture2D(uPrev,uv); float d=length(q-uPCam), th=.25+s*.24; if(t.a<d && t.a>d-th){ vec2 e=smoothstep(vec2(0.),vec2(.1),uv)*smoothstep(vec2(0.),vec2(.1),1.-uv); return vec4(min(t.rgb,vec3(14.)), e.x*e.y); } s=s*1.24+.12; } return vec4(0.); }
      #endif
    #endif
  #endif`;
  // Same 3x3 filter as PCFSoftShadowMap, folded into four hardware-compared bilinear reads instead of sixteen packed ones. Results match to rounding.
  C.shadowmap_pars_fragment = C.shadowmap_pars_fragment.replace('float texture2DCompare(', `#ifdef USE_WAO
    uniform highp sampler2DShadow uSunSh, uTorSh;
    float npShadow( highp sampler2DShadow sm, vec2 size, float k, float bias, float radius, vec4 co ) {
      co.xyz /= co.w; co.z += bias; if ( co.x < 0. || co.x > 1. || co.y < 0. || co.y > 1. || co.z > 1. ) return 1.;
      vec2 t = 1. / size, f = fract( co.xy * size + .5 ), b = co.xy - f * t, w0 = 2. - f, w1 = 1. + f, o0 = b + ( 1. / w0 - 1. ) * t, o1 = b + ( f / w1 + 1. ) * t;
      float s = w0.x * w0.y * texture( sm, vec3( o0, co.z ) ) + w1.x * w0.y * texture( sm, vec3( o1.x, o0.y, co.z ) ) + w0.x * w1.y * texture( sm, vec3( o0.x, o1.y, co.z ) ) + w1.x * w1.y * texture( sm, vec3( o1, co.z ) );
      return mix( 1., s / 9., k );
    }
  #endif
  float texture2DCompare(`);
  // metalness shares the packed AO/roughness/metalness texel instead of a second fetch
  C.metalnessmap_fragment = C.metalnessmap_fragment.replace('float metalnessFactor = metalness;', 'float metalnessFactor = metalness;\n#ifdef NP_ORM\n metalnessFactor *= texelRoughness.b;\n#endif') + `
  #ifdef NP_EDGE
    { metalnessFactor = min(metalnessFactor, 1.0); float k = length(fwidth(normalize(vNormal)))/max(length(fwidth(vViewPosition)),1e-5); float sc = length(vViewPosition) < .42 ? .33 : 1.0; vec4 e1 = texture2D(uNoise, vNpUv*2.3), e2 = texture2D(uNoise, vNpUv*7.0); float w = smoothstep(70.0,260.0,k*sc)*smoothstep(.3,.65,e2.a*.6+e1.g*.5)*NP_EDGE; vec2 sA = vec2(dot(vNpUv,vec2(.93,.36))*1.1, dot(vNpUv,vec2(-.36,.93))*11.), sB = vec2(dot(vNpUv,vec2(.55,-.83))*1.4+.3, dot(vNpUv,vec2(.83,.55))*9.); float scr = (smoothstep(.66,.80,texture2D(uNoise,sA).a)+.7*smoothstep(.68,.82,texture2D(uNoise,sB).g))*smoothstep(.42,.66,e1.a)*.55*NP_EDGE*NP_EDGE; float rst = smoothstep(.60,.76,e1.b*.6+e2.g*.4)*NP_EDGE; diffuseColor.rgb = mix(diffuseColor.rgb*(.75+.5*e1.r), vec3(.42,.40,.37), clamp(w+scr*.4,0.,1.)); roughnessFactor = clamp(mix(roughnessFactor+(e1.b-.5)*.25, .28, w),.08,1.); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.070,.040,.024)*(.6+.8*e2.r), rst*.42*(1.-w)); roughnessFactor = mix(roughnessFactor, .92, rst*.7); metalnessFactor *= 1.-.6*rst; }
  #endif
  #ifdef NP_W
    npGrime(diffuseColor.rgb, metalnessFactor, roughnessFactor, vNormal);
  #endif`;
  C.normal_fragment_maps += `
  #ifdef NP_GROUND
    { vec2 rp = (uRain > .01 && npPud > .1 ? npRipple(vNPW.xz)*uRain*.5 : vec2(0.)) + (texture2D(uNoise, vNPW.xz*.55+uTime*.012).rg-.5)*.03; rp += (texture2D(uNoise, vNPW.xz*2.1-uTime*.02).rg-.5)*.016; vec3 wn = normalize((viewMatrix*vec4(rp.x,1.,rp.y,0.)).xyz); normal = normalize(mix(mix(normal, normalize(vNormal), uWet*.24), wn, smoothstep(.15,.95,npPud))); }
  #endif`;
  C.fog_fragment = `#ifdef USE_FOG
    float fogFactor = 1.0 - exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);
    float npLow = (1.0 - exp(-vFogDepth*fogDensity*.6)) * exp(-max(vNPW.y,0.0)*.55);
    fogFactor = 1.0 - (1.0-fogFactor)*(1.0-npLow*.36);
    #ifdef USE_WAO
     fogFactor *= 1.0 - npIn*.85*exp(-vFogDepth*.05);
    #endif
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
  #endif`;
  C.lights_fragment_begin = C.lights_fragment_begin
    .replace('IncidentLight directLight;', 'IncidentLight directLight;\n#ifdef USE_WAO\n float npA = npAmbient();\n#endif')
    .replace('getPointLightInfo( pointLight, geometryPosition, directLight );', 'getPointLightInfo( pointLight, geometryPosition, directLight );\n#ifdef USE_WAO\n directLight.color *= 1.0 - .92*abs(uPLIn[ i ]-npIn)*step(.1,abs(uPLIn[ i ]-.5));\n#endif');
  C.lights_fragment_begin = C.lights_fragment_begin.replace(/RE_Direct\( directLight, geometryPosition/g, 'if ( directLight.visible ) RE_Direct( directLight, geometryPosition');   // skip BRDF work for lights out of range
  // lamps out of reach (or switched off) leave before any falloff maths
  C.lights_pars_begin = C.lights_pars_begin.replace(/(void getPointLightInfo\([^{]*\{)([\s\S]*?vec3 lVector = [^;]*;)/, '$1$2\n if ( ( pointLight.distance > 0. && dot( lVector, lVector ) > pointLight.distance * pointLight.distance ) || pointLight.color == vec3( 0. ) ) { light.color = vec3( 0. ); light.direction = vec3( 0., 1., 0. ); light.visible = false; return; }');
  for (const [map, tex, facing] of [['spotShadowMap[ i ]', 'uTorSh', 'geometryNormal'], ['directionalShadowMap[ i ]', 'uSunSh', 'geometryNormal']]) {
    const line = C.lights_fragment_begin.split('\n').find(l => l.includes('getShadow( ' + map)); // faces turned away from a light receive nothing from it, so they skip the lookup
    C.lights_fragment_begin = C.lights_fragment_begin.replace(line, `#ifdef USE_WAO\n${line.replace('getShadow( ' + map, 'npShadow( ' + tex).replace('directLight.visible &&', `directLight.visible && dot( ${facing}, directLight.direction ) > 0. &&`)}\n#else\n${line}\n#endif`);
  }
  C.aomap_fragment += `\n#ifdef USE_WAO
    #ifdef NP_ORM
      float cav = texelRoughness.r; reflectedLight.indirectDiffuse *= cav; reflectedLight.indirectSpecular *= cav*cav; reflectedLight.directDiffuse *= mix(1.0, cav, .45); reflectedLight.directSpecular *= cav;
    #endif
    reflectedLight.indirectDiffuse *= npA; reflectedLight.indirectSpecular *= npA;
    #ifdef NP_PAINT
      diffuseColor.a *= 1.0 - npPud*.85;
    #endif
    #ifdef NP_GROUND
      if (npPud > .01) { vec3 wv = normalize(vNPW-cameraPosition), wn = normalize((vec4(normal,0.)*viewMatrix).xyz), wr = reflect(wv, wn); wr.y = abs(wr.y); float fr = .06+.94*pow(1.-clamp(dot(-wv,wn),0.,1.),3.2); vec4 sr = npPud > .30 ? npSSR(vNPW+vec3(0.,.02,0.), wr) : vec4(0.); sr.a *= smoothstep(.30,.46,npPud);
        // what the march misses: follow the ray to the building line of this avenue and read a skyline height there
        vec2 rd = wr.xz/max(length(wr.xz),1e-3), cl = floor(vNPW.xz/42.0+.5)*42.0, hw = mix(vec2(8.5), vec2(11.0), step(abs(cl), vec2(1.0))), q = vNPW.xz-cl, tt = (hw*sign(rd)-q)/(sign(rd)*max(abs(rd), vec2(.03)));
        vec2 inA = step(abs(q), hw); float t0 = clamp(max(tt.x*inA.x, tt.y*inA.y), 7.0, 75.0); vec2 hit = vNPW.xz+rd*t0; vec4 sk = texture2D(uNoise, hit*.0115+.37), cd = texture2D(uNoise, vNPW.xz*.012+wr.xz*.22);
        float el = wr.y/max(length(wr.xz),1e-3)*t0, top = 3.0+15.0*smoothstep(.25,.8,sk.a)+5.0*(sk.g-.5), bl = 1.6+t0*.07, bd = 1.0-smoothstep(top-bl, top+bl, el), hz = 1.0-exp(-t0*fogDensity*.75);
        vec3 sky = mix(mix(fogColor, uSkyH, smoothstep(.0,.2,wr.y)), uSkyT, pow(wr.y,.6))*(.8+.6*cd.g); vec3 wall = mix(uSkyT*.16+fogColor*.20, fogColor*.85, hz)*(.65+.7*sk.r);
        vec3 rf = mix(mix(sky, wall, bd)*npA, sr.rgb, sr.a); reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, rf*fr, npPud); reflectedLight.directSpecular *= mix(1., .7, npPud); }
      if (npOil > .01) { float g0 = 1.-abs(dot(normal, normalize(vViewPosition))); vec3 ir = .5+.5*cos(6.2832*(npOph+g0*1.3+vec3(0.,.33,.67))); reflectedLight.indirectSpecular *= mix(vec3(1.), .7+ir*.9, npOil*.4); reflectedLight.directSpecular *= mix(vec3(1.), .6+ir*.9, npOil*.4); }
    #endif
    #ifdef NP_VM
      reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(1.3)); reflectedLight.indirectDiffuse += diffuseColor.rgb * uVM * (.25 + .75*clamp(normal.y*.55+normal.z*.5+.1,0.0,1.0));
    #endif
    #ifndef NP_BAKE
    if (abs(vNPW.x-22.)<13. && abs(vNPW.z-21.5)<13. && (uStn.x+uStn.y)>0.) {
      vec3 wn_ = normalize((vec4(normal,0.)*viewMatrix).xyz); float stnA = 0.;
      vec3 sd0 = vec3(18.3,2.08,16.5)-vNPW; float sq0 = dot(sd0,sd0); if (sq0<33.64) { float f0 = 1.-sq0/33.64; stnA += f0*f0*clamp(dot(wn_, sd0*inversesqrt(max(sq0,1e-4)))*.48+.52, 0., 1.); }
      vec3 sd1 = vec3(27.0,2.15,25.2)-vNPW; float sq1 = dot(sd1,sd1); if (sq1<33.64) { float f1 = 1.-sq1/33.64; stnA += f1*f1*clamp(dot(wn_, sd1*inversesqrt(max(sq1,1e-4)))*.48+.52, 0., 1.); }
      vec3 sd2 = vec3(16.1,2.25,25.6)-vNPW; float sq2 = dot(sd2,sd2); if (sq2<33.64) { float f2 = 1.-sq2/33.64; stnA += f2*f2*clamp(dot(wn_, sd2*inversesqrt(max(sq2,1e-4)))*.48+.52, 0., 1.); }
      reflectedLight.directDiffuse += max(material.diffuseColor, diffuseColor.rgb*.18) * (stnA * (1.-npIn) * (uStn.x*vec3(.80,.84,.92) + uStn.y*vec3(1.0,.62,.28)));
    }
    #endif
  #endif`;
}
/** Give a light a shadow map whose depth can be compared by the GPU's own filter. */
function shadowTarget(light, size, slot) {
  const s = light.shadow; if (s.map) { s.map.dispose(); s.map.depthTexture.dispose(); } s.mapSize.set(size, size);
  const d = new THREE.DepthTexture(size, size, THREE.UnsignedIntType); d.compareFunction = THREE.LessEqualCompare; d.minFilter = d.magFilter = THREE.LinearFilter;
  s.map = new THREE.WebGLRenderTarget(size, size, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: d }); U[slot].value = d; s.camera.updateProjectionMatrix(); s.needsUpdate = true;
}
/** Every lit material goes through here so it receives the world-occlusion patch. */
function mat(opts, defines) {
  return patch(new THREE.MeshStandardMaterial(opts), defines);
}
/** The same patch for a material made elsewhere (camp kit, loaded from glTF). */
function patch(m, defines) {
  Object.assign(m.defines ??= {}, { STANDARD: '', USE_WAO: '' }, defines);
  m.onBeforeCompile = (s) => { s.uniforms.uAO = U.uAO; s.uniforms.uPLIn = U.uPLIn; s.uniforms.uVM = U.uVM; s.uniforms.uNoise = U.uNoise; s.uniforms.uWet = U.uWet; s.uniforms.uTime = U.uTime; s.uniforms.uStn = U.uStn; s.uniforms.uSunSh = U.uSunSh; s.uniforms.uTorSh = U.uTorSh; for (const k of ['uPrev', 'uPVP', 'uPCam', 'uRain', 'uSSR', 'uSkyH', 'uSkyT']) s.uniforms[k] = U[k]; };
  return m;
}
/** Flesh, cloth, hair, bone and leather in one material, chosen by a per-vertex region id. Each body gets its own uniforms, all share a program. Pass `true` for player, `'npc'` for shelter survivors, falsy for zombies. */
function bodyMat(player) {
  const npc = player === 'npc', pl = !!player && !npc;
  const m = new THREE.MeshStandardMaterial({ roughness: .7, metalness: 0, side: THREE.DoubleSide, transparent: pl, depthWrite: true }); Object.assign(m.defines, { USE_WAO: '', NP_BODY: '' }, npc ? { NP_NPC: '' } : pl ? { NP_VM: '', NP_PL: '' } : {}); const u = m.userData.u = { uStk: { value: 0 }, uSkin: { value: new THREE.Color(.5, .45, .36) }, uT1: { value: new THREE.Color(.2, .2, .2) }, uT2: { value: new THREE.Color(.1, .1, .12) }, uHair: { value: new THREE.Color(.03, .025, .02) }, uSeed: { value: 0 }, uBlood: { value: .3 }, uTear: { value: .2 }, uEye: { value: new THREE.Color(0, 0, 0) }, uEC: { value: new V3(.0315, 1.68, -.077) }, uHS: { value: 1 }, uStump: { value: 0 }, uBr: { value: 0 } };
  if (pl) u.uEC.value.set(.0315, DIMS.player.hip + .08 + DIMS.player.torso + DIMS.player.neck + .119, -.077);
  if (npc) Object.assign(u, { uInner: { value: new THREE.Color(.08, .09, .10) }, uBoot: { value: new THREE.Color(.055, .034, .020) }, uGear: { value: new THREE.Color(.11, .095, .068) }, uGlove: { value: new THREE.Color(.042, .036, .030) }, uCap: { value: new THREE.Color(.052, .056, .046) }, uTrim: { value: new THREE.Color(.14, .13, .11) }, uLip: { value: new THREE.Color(.18, .075, .065) }, uIris: { value: new THREE.Color(.06, .07, .055) }, uGrey: { value: 0 }, uBeard: { value: 0 }, uAge: { value: .5 }, uDirt: { value: .5 }, uStain: { value: 0 }, uFem: { value: 0 } });
  m.onBeforeCompile = (s) => {
    s.uniforms.uAO = U.uAO; s.uniforms.uPLIn = U.uPLIn; s.uniforms.uVM = U.uVM; s.uniforms.uNoise = U.uNoise; s.uniforms.uWet = U.uWet; s.uniforms.uRimC = U.uRimC; s.uniforms.uStn = U.uStn; s.uniforms.uSunSh = U.uSunSh; s.uniforms.uTorSh = U.uTorSh; Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aR; varying vec4 vR; varying vec3 vB, vBN;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vR = aR; vB = position; vBN = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec4 vR; varying vec3 vB, vBN; uniform sampler2D uNoise; uniform float uStk; uniform vec3 uSkin,uT1,uT2,uHair,uEye,uEC; uniform float uHS; uniform float uSeed,uBlood,uTear,uWet,uStump; uniform float uBr; uniform vec3 uRimC; float bRough = .7, bH = 0., bMetal = 0., bSk = 0.; vec3 bGlow = vec3(0.);
#ifdef NP_NPC
      uniform vec3 uInner,uBoot,uGear,uGlove,uCap,uTrim,uLip,uIris; uniform float uGrey,uBeard,uAge,uDirt,uStain,uFem;
#endif
      vec4 tri(vec3 p, vec3 w){ return texture2D(uNoise,p.zy)*w.x+texture2D(uNoise,p.xz)*w.y+texture2D(uNoise,p.xy)*w.z; }
      vec3 bBump(vec3 pos, vec3 n, float h, float fd){ vec3 sx=dFdx(pos), sy=dFdy(pos), r1=cross(sy,n), r2=cross(n,sx); float det=dot(sx,r1)*fd; vec3 g=sign(det)*(dFdx(h)*r1+dFdy(h)*r2); return normalize(abs(det)*n-g); }`)
    .replace('#include <map_fragment>', `{
      vec3 w = pow(abs(normalize(vBN)), vec3(4.)); w /= w.x+w.y+w.z; vec3 q = vB + uSeed*vec3(.37,.71,.53); vec4 n1 = tri(q*.9,w), n2 = tri(q*3.7+.3,w), n3 = tri(q*14.,w); float reg = floor(vR.x+.5), hem = vR.y, dbf = fract(vR.x+.02); bool db = dbf > .15 && dbf < .40, dbs = dbf > .27; vec3 c; float dist = length(vViewPosition), fin = 1.-smoothstep(5.,14.,dist);
      vec3 gore = mix(vec3(.026,.0025,.002), vec3(.115,.0095,.007), n3.g*n2.a*1.5); float fore = smoothstep(.40,.72,abs(vB.x))*.16 + smoothstep(.16,.02,abs(vB.x))*smoothstep(1.05,1.4,vB.y)*step(vBN.z,.2)*.12; float bl = n1.a*.55+n2.r*.36+(n3.b-.5)*.12+fore;
      
#ifdef NP_PL
      { float nr = 1.-smoothstep(1.5,5.,dist), sx = sign(vB.x), ax = abs(vB.x), ty = vB.y-1.035; vec4 n4 = tri(q*40.,w); vec2 weave = vec2(sin((vB.x+vB.z)*2100.), sin(vB.y*2100.)); float wv = weave.x*weave.y*(1.-smoothstep(.8,2.2,dist));
        vec4 f1 = tri(vec3(vB.x+vB.y*.35,vB.y*.55,vB.z)*1.3,w), f2 = tri(vec3(vB.x-vB.y*.5,vB.y*.8,vB.z)*2.9+.4,w); float fr = smoothstep(.45,1.,1.-abs(f1.g*2.-1.)), fq = smoothstep(.5,1.,1.-abs(f2.r*2.-1.)); float wear = smoothstep(.50,.80,n1.g*.5+n2.a*.5), dirt = smoothstep(.45,.80,n1.r*.6+n3.g*.4);
        #define SEAM(d,wd) (1.-smoothstep(wd*.4,wd,abs(d)))
        if (reg < .5) {
          c = vec3(.300,.170,.112)*(.80+.30*n2.g); vec3 f = vB-uEC; float hd = smoothstep(-.14,-.12,f.y)*step(vB.z,.05);
          c = mix(c, c*vec3(1.16,.76,.68), .55*(exp(-dot(vec2(ax-.046,f.y+.032),vec2(ax-.046,f.y+.032))/.0006)+exp(-dot(vec2(ax,f.y+.040),vec2(ax,f.y+.040))/.0003))*hd); c *= .90+.20*n3.a;
          float jaw = smoothstep(-.050,-.072,f.y)*smoothstep(-.135,-.115,f.y); float lp = exp(-pow(ax/.024,4.))*exp(-pow((f.y+.0765)/.0088,4.))*step(f.z,.0); float bd = max(jaw, smoothstep(.058,.068,ax)*smoothstep(-.02,-.05,f.y))*hd*(1.-lp); c = mix(c, vec3(.060,.045,.036), bd*(.38+.42*n4.g)*step(.0,1.));
          c = mix(c, vec3(.190,.070,.058), lp*.65); vec2 b2 = vec2(ax-.034, f.y-.0205+(.034-ax)*.08); float br_ = smoothstep(.0055,.0015,abs(b2.y))*smoothstep(.024,.016,abs(b2.x))*step(f.z,.02); c = mix(c, vec3(.030,.020,.014), br_*(.6+.4*n4.g)); vec2 e2 = vec2(ax-.0315,f.y); c = mix(c, c*vec3(.66,.52,.52), exp(-dot(e2,e2)/.00028)*step(f.z,.02)*.7); c = mix(c, vec3(.05,.022,.018), exp(-dot(e2*vec2(.75,1.7),e2*vec2(.75,1.7))/.00009)*step(f.z,.02)*.5);
          c = mix(c, c*vec3(.50,.44,.40), dirt*.45); bRough = .66-.12*n2.r+.12*n4.g-.16*lp; bH = nr*((n4.g-.5)*.00028+(n3.g-.5)*.0004)+bd*nr*n4.a*.0003;
        } else if (reg < 1.5 || reg > 12.5 && reg < 13.5) {
          bool hood = reg > 2.; c = vec3(.058,.056,.040)*(.72+.45*n2.b); vec2 aS = vec2(ax-.202, vB.y-1.5); float t = aS.x*.479-aS.y*.878, slv = step(.215,ax)*step(.02,t); float st_ = 0., sd = 0.;
          if (!hood) { float bk = step(0.,vB.z);
            if (slv > .5) { st_ = max(SEAM(t-.045,.0035), SEAM(t-.500,.0035)); sd = SEAM(t-.052,.0016); vec2 pe = vec2((t-.305)/.075, (vB.z-.05)/.055); float pd = dot(pe,pe); if (vB.z > .0) { float pa = 1.-smoothstep(.92,1.,pd); c = mix(c, vec3(.040,.034,.026)*(.8+.4*n3.g), pa*.9); st_ = max(st_, SEAM(pd-.98,.06)); sd = max(sd, SEAM(pd-.84,.05)); } if (t > .502) c *= .72; }
            else { st_ = max(SEAM(ty-.415-.02*cos(vB.x*9.),.0035)*bk, SEAM(vB.z-.004,.0035)*step(.10,ax)); sd = SEAM(ty-.405-.02*cos(vB.x*9.),.0016)*bk; st_ = max(st_, SEAM(vB.x,.003)*bk*step(ty,.41)); sd = max(sd, SEAM(ty+.190,.0016)); if (ty < -.196) c *= .85;
              if (bk < .5) { float zip = 1.-smoothstep(.0050,.0065,ax); sd = max(sd, max(SEAM(ax-.0135,.0014), SEAM(ax-.0195,.0014))); vec2 pc = vec2(ax,ty); float d1 = max(abs(pc.x-.082)-.046,abs(pc.y-.345)-.056), d2 = max(abs(pc.x-.082)-.049,abs(pc.y-.386)-.018), d3 = max(abs(pc.x-.098)-.055,abs(pc.y-.010)-.062), d4 = max(abs(pc.x-.098)-.058,abs(pc.y-.056)-.018); float o1 = min(d1,d2), o2 = min(d3,d4); st_ = max(st_, max(max(SEAM(o1,.0035),SEAM(o2,.0035)),max(SEAM(pc.y-.368,.0030)*step(d2,.002),SEAM(pc.y-.038,.0030)*step(d4,.002)))); sd = max(sd, max(SEAM(o1+.006,.0014),SEAM(o2+.006,.0014))); float btn = max(1.-smoothstep(.0055,.0070,length(pc-vec2(.082,.378))), 1.-smoothstep(.0055,.0070,length(pc-vec2(.098,.047)))); c = mix(c, vec3(.075,.06,.04), btn); if (zip > 0.) { c = mix(c, vec3(.14,.13,.11)*(.6+.5*step(0.,sin(vB.y*1300.)*sx)), zip); bMetal = zip*.6; } } } }
          else { sd = SEAM(fract(ty*9.+ax*3.)-.5,.03)*.4; c *= .92; }
          c = mix(c, c*1.65, wear*.35+.25*sd); c = mix(c, vec3(.050,.038,.026), dirt*.45); c *= .84+.10*fr+.06*fq+.05*wv; c *= 1.-.50*st_; float dash = step(.35,fract((vB.x+vB.y+vB.z)*210.)); bRough = .80-.14*n2.r; bH = (fr*.0050+fq*.0022)*.8+wv*.00005+n3.a*.0005-st_*.0016+sd*dash*.0005*nr;
        } else if (reg < 2.5) {
          c = vec3(.040,.042,.046)*(.70+.46*n2.b); vec2 aL = vec2(ax-.0898, vB.y-.905); float t = aL.x*.1987-aL.y*.980, off = ax-.0898-.1987*t, st_ = SEAM(vB.z-.002,.0035)*step(.03,off), sd = SEAM(vB.z-.010,.0015)*step(.03,off); st_ = max(st_, SEAM(vB.x,.003)*step(.80,vB.y));
          if (off > .055 && t > .13 && t < .33) { float pz = abs(vB.z-.008); st_ = max(st_*0., max(SEAM(t-.192,.0032), SEAM(pz-.061,.003))); sd = max(SEAM(t-.200,.0014), max(SEAM(pz-.054,.0014), SEAM(vB.z-.008,.0025)*step(.2,t)*.6)); c = mix(c, vec3(.05,.042,.03), 1.-smoothstep(.0055,.007,length(vec2(vB.z-.008,t-.178)))); }
          float knee = exp(-pow((t-.40)/.07,2.))*step(vB.z,0.), low = smoothstep(.42,.70,t); c = mix(c, c*1.45, wear*.30+knee*.22); c = mix(c, vec3(.050,.037,.025), clamp(dirt*.45+low*.55*n2.a+knee*n3.g*.35,0.,.85)); c *= .84+.10*fr+.06*fq+.05*wv; c *= 1.-.48*st_; float dash = step(.35,fract((vB.x+vB.y+vB.z)*210.)); bRough = .86-.10*n2.r; bH = (fr*.0050+fq*.0024)*.8+wv*.00006+n3.a*.0006-st_*.0016+sd*dash*.0005*nr;
        } else if (reg < 3.5) { c = vec3(.058,.034,.019)*(.65+.6*n2.g); c = mix(c, vec3(.120,.080,.048), smoothstep(.55,.85,n3.g*.6+n2.a*.4)*.55); c = mix(c, vec3(.070,.056,.040), dirt*.5*smoothstep(.16,.04,vB.y)); bRough = .46+.25*n3.a; bH = (n4.g-.5)*.0004*nr+n3.g*.0007; if (hem < .7) { c *= .82; bRough -= .08; } }
        else if (reg < 4.5) { c = mix(vec3(.018,.017,.016), vec3(.060,.048,.034), smoothstep(.45,.75,n3.g)*.7); bRough = .85; bH = n3.a*.0008+step(.5,fract((vB.x*.4+vB.z)*62.))*.0012*fin; }
        else if (reg < 5.5) { float sv = texture2D(uNoise, vec2(atan(vB.z,vB.x)*7.,vB.y*3.)).g; if (hem < .95 && hem < n4.g*.8+sv*.3) discard; c = vec3(.034,.022,.014)*(.5+.9*sv+.3*n4.g); bRough = .62; bH = sv*.0012+n4.g*.0004*nr; }
        else if (reg < 6.5) { vec3 ec = vec3(sx*uEC.x, uEC.yz), ed = normalize(vB-ec); float an = acos(clamp(dot(ed,normalize(vec3(0.,-.03,-1.))),-1.,1.)); vec3 ir = mix(vec3(.030,.022,.012), vec3(.090,.060,.028), n4.g); ir = mix(vec3(.004), ir, smoothstep(.17,.22,an)); ir *= 1.-.6*smoothstep(.42,.52,an); c = mix(ir, mix(vec3(.42,.39,.35),vec3(.34,.20,.17),smoothstep(.6,1.2,an)), smoothstep(.51,.56,an))*.8; bRough = .08; }
        else if (reg < 7.5) { bool flap = hem < .75; c = (flap ? vec3(.118,.092,.056) : vec3(.128,.100,.062))*(.62+.60*n2.b); float edge = smoothstep(.55,.9,1.-vR.z); float st_ = 0., sd = 0.; vec2 b = vec2(ax,ty); if (!flap) { float bz = step(.30,vB.z); st_ = max(SEAM(max(b.x-.098,abs(b.y-.155)-.088),.004)*bz, SEAM(ty-.212,.003)*max(bz,step(.125,ax))); sd = max(SEAM(max(b.x-.098,abs(b.y-.155)-.088)+.009,.0016)*bz, SEAM(ax-.118,.0016)*step(.27,vB.z)); st_ = max(st_, SEAM(ax-.124,.003)*step(.26,vB.z)); } else { sd = max(SEAM(ax-.124,.0016), SEAM(ty-.322,.0016)*step(.27,vB.z)); }
          c = mix(c, c*1.45, wear*.45); c = mix(c, vec3(.062,.045,.028), clamp(dirt*.5+smoothstep(.16,.03,ty)*.6*n2.a,0.,.8)); float stain = smoothstep(.62,.70,n1.b)*smoothstep(.84,.72,n1.b); c *= 1.-.30*stain; c *= .84+.10*fr+.06*fq+.08*wv; c *= 1.-.50*st_; float dash = step(.35,fract((vB.x+vB.y+vB.z)*190.)); c = mix(c, c*1.7, sd*dash*.5*nr); bRough = .88; bH = (fr*.0042+fq*.0022)+wv*.00010+n3.a*.0006-st_*.0018-sd*.0004; }
        else if (reg < 8.5) { c = vec3(.040,.031,.023)*(.65+.7*n3.r); c = mix(c, vec3(.085,.062,.040), wear*.4); bRough = .52+.25*n3.a; bH = (n4.g-.5)*.0005*nr+n3.a*.0007; if (hem < .6) { c *= .7; } }
        else if (reg < 9.5) { c = vec3(.095,.093,.088)*(.6+n3.a*.6); c = mix(c, vec3(.10,.045,.02), smoothstep(.6,.8,n3.g)*.5); bRough = .40+.2*n3.g; bMetal = .75; }
        else if (reg < 10.5) { c = vec3(.052,.046,.034)*(.75+.5*n2.b); float rb = sin((vB.y+vB.z*.8)*1500.)*(1.-smoothstep(1.,3.,dist)); c *= .92+.12*rb; c = mix(c, c*1.7, smoothstep(.70,.80,hem)*smoothstep(.97,.90,hem)*.5); c = mix(c, vec3(.05,.038,.026), dirt*.4); bRough = .82; bH = rb*.00012+n3.a*.0005; }
        else if (reg < 11.5) { float a = atan(vB.x,vB.z-.012), rb = abs(sin(a*46.)), cu = step(.5,hem); float pu = sin(vB.y*(cu > .5 ? 900. : 760.)+floor(a*46./3.14159)*1.7); c = vec3(.092,.040,.027)*(.55+.55*n2.g); c *= .55+.50*pow(rb,.6)*mix(1.,.9+.1*pu,nr); c = mix(c, c*vec3(1.5,1.35,1.2), wear*.35); c = mix(c, vec3(.05,.04,.03), dirt*.3); bRough = .94; bH = rb*.0022*fin+pu*.00025*nr+n4.g*.0004*nr; }
        else if (reg < 12.5) { vec2 rl = vec2(vB.z-.215, ty-.012); float rr = length(rl), sp = fract(rr*62.+atan(rl.y,rl.x)*.159); c = vec3(.066,.074,.080)*(.65+.5*n2.b); float bn = smoothstep(.013,.010,abs(ax-.130)); c = mix(c, vec3(.150,.120,.085), bn*.7); if (abs(vBN.x) > .6) { c *= .35+.75*smoothstep(.0,.35,sp)*smoothstep(1.,.75,sp); bH += smoothstep(.0,.3,sp)*.002; } c = mix(c, vec3(.05,.038,.026), dirt*.45); c *= .88+.2*n4.g; bRough = .95; bH += n4.g*.0006*nr+fr*.003; }
        else { c = vec3(.120,.095,.060)*(.6+.6*n4.g); bRough = .85; }
      }
#elif defined(NP_NPC)
      { float nr = 1.-smoothstep(1.5,5.5,dist), ax = abs(vB.x); vec4 n4 = tri(q*42.,w), n5 = tri(vec3(q.x*16.,q.y*4.,q.z*16.),w);
        vec2 weave = vec2(sin((vB.x+vB.z)*1950.), sin(vB.y*1950.)); float wv = weave.x*weave.y*(1.-smoothstep(.9,2.4,dist));
        vec4 f1 = tri(vec3(vB.x+vB.y*.32,vB.y*.58,vB.z)*1.45,w), f2 = tri(vec3(vB.x-vB.y*.48,vB.y*.82,vB.z)*3.1+.4,w);
        float fr = smoothstep(.45,1.,1.-abs(f1.g*2.-1.)), fq = smoothstep(.50,1.,1.-abs(f2.r*2.-1.));
        float wear = smoothstep(.48,.80,n1.g*.5+n2.a*.5), dirt = smoothstep(.46,.82,n1.r*.58+n3.g*.42)*uDirt;
        float stitch = 1.-smoothstep(.02,.10,abs(hem-.20)); float dash = step(.35,fract((vB.x+vB.y+vB.z)*215.));
        if (reg < .5) {
          vec3 f = (vB - vec3(0., uEC.yz)) / uHS;
          float hd = smoothstep(-.16,-.11,f.y)*step(f.z,.055);
          c = uSkin*(.76+.28*n2.g+.14*(n3.a-.5));
          // subtle blood warmth in cheeks, nose tip, ears, knuckles
          float chk = exp(-dot(vec2((ax-.044*uHS)/uHS, f.y+.032), vec2((ax-.044*uHS)/uHS, f.y+.032))/.00075);
          float nos = exp(-dot(vec2(ax/uHS, f.y+.040), vec2(ax/uHS, f.y+.040))/.00032);
          c = mix(c, c*vec3(1.16,.74,.66), mix(.44,.56,uFem)*(chk+nos*.95)*hd);
          // tired dark eye sockets & under-eye bags
          vec2 e2 = vec2((ax-uEC.x)/uHS, f.y);
          float sock = exp(-dot(e2,e2)/.00036)*step(f.z,.025)*hd;
          float bag = exp(-dot(vec2(e2.x, e2.y+.019), vec2(e2.x*.82, (e2.y+.019)*2.2))/.00028)*step(f.z,.015)*hd;
          c = mix(c, c*vec3(.50,.40,.42), sock*(.62+.26*uAge));
          c = mix(c, c*vec3(.62,.48,.48), bag*(.38+.36*uAge));
          // natural brow hair tone on sculpted brow ridge
          vec2 b2 = vec2((ax-uEC.x*1.04)/uHS, f.y-.0195+(uEC.x-ax)*.08/uHS);
          float br_ = smoothstep(.0058,.0016,abs(b2.y))*smoothstep(.024,.014,abs(b2.x))*step(f.z,.015)*hd;
          vec3 brCol = mix(uHair, vec3(.14,.13,.12), uGrey*.35);
          c = mix(c, brCol, br_*(mix(.60,.82,1.-uFem)*(.65+.35*n4.g)));
          // dry parted lips & subtle nasolabial shadow
          float lp = exp(-pow(ax/(.022*uHS),4.))*exp(-pow((f.y+.0765)/.0086,4.))*step(f.z,.0)*hd;
          c = mix(c, uLip*(.80+.28*n4.g), lp*mix(.68,.84,uFem));
          float nlf = smoothstep(.006,.001,abs(abs(f.x)-(.018+(f.y+.042)*-.38)))*smoothstep(-.086,-.062,f.y)*smoothstep(-.030,-.048,f.y)*step(f.z,-.02)*hd;
          c = mix(c, c*vec3(.60,.50,.48), nlf*(.38+.42*uAge));
          // subtle forehead worry lines & age weathering
          float fline = smoothstep(.55,.95,sin(f.y*340.+(n2.g-.5)*2.))*smoothstep(.032,.050,f.y)*smoothstep(.095,.070,f.y)*smoothstep(.045,.020,abs(f.x))*step(f.z,-.02)*hd;
          c = mix(c, c*vec3(.68,.58,.55), fline*uAge*.36);
          // underlying stubble shadow (for bearded/stubbled men ONLY)
          if (uBeard > .05) {
            float jaw = smoothstep(-.046,-.068,f.y)*smoothstep(-.135,-.108,f.y);
            float sb = max(jaw, smoothstep(.054,.066,abs(f.x))*smoothstep(-.018,-.046,f.y))*hd*(1.-lp);
            vec3 stCol = mix(uHair, vec3(.14,.13,.12), uGrey*.55);
            c = mix(c, stCol, sb*uBeard*(.36+.46*n4.g));
            bH += sb*uBeard*nr*n4.a*.00038;
          }
          // weathered soot/grime on face, hands & forearms
          float ext = smoothstep(.50,.72,abs(vB.x))*.35 + smoothstep(1.15,.85,vB.y)*.25;
          c = mix(c, c*vec3(.46,.40,.34), clamp(dirt*.55+ext*uDirt*.42,0.,.70));
          // subtle grease smudge on Tessa's cheek
          float smd = exp(-dot(vec2(f.x-.036,f.y+.032),vec2(f.x-.036,f.y+.032))/.00055)*step(f.z,-.01)*hd*uFem;
          c = mix(c, vec3(.048,.038,.030), smd*.50*n3.g);
          bRough = .64 - .10*n2.r + .12*n4.g - .16*lp + dirt*.12;
          bH += nr*((n4.g-.5)*.00030 + (n3.g-.5)*.00044 - fline*uAge*.00035 - nlf*uAge*.0004);
          bSk = .72;
        } else if (reg < 1.5) {
          // outer jacket / lab coat / canvas work jacket
          c = uT1*(.76+.38*n2.b);
          float low = smoothstep(.98,.48,vB.y+(n2.a-.5)*.18);
          float edge = 1.-smoothstep(.0,.35,hem);
          c = mix(c, c*1.48, wear*.34+edge*.18);
          c = mix(c, vec3(.052,.042,.030), clamp(dirt*.48+low*uDirt*.42*n2.a,0.,.78));
          float hemDark = 1.-smoothstep(.0,.12,hem);
          bRough = .84 - .12*n2.r + dirt*.08;
          if (uStain > .01) {
            float stn = smoothstep(.52,.78,n1.a*.48+n2.r*.34+n3.g*.18+low*.28);
            vec3 dryB = mix(vec3(.068,.020,.014), vec3(.038,.010,.008), n3.g);
            c = mix(c, dryB, stn*uStain*.72);
            bRough = mix(bRough, .46+.2*n3.a, stn*uStain*.45);
          }
          c *= .84 + .11*fr + .07*fq + .05*wv;
          c *= 1. - .38*hemDark - .28*stitch;
          c = mix(c, c*1.45, stitch*dash*.42*nr);
          bH = (fr*.0048+fq*.0024)*.85 + wv*.00007 + n3.a*.00055 - hemDark*.0012 - stitch*.0012 + stitch*dash*.0004*nr;
        } else if (reg < 2.5) {
          // trousers / cargo pants / scrubs
          c = uT2*(.74+.42*n2.b);
          float low = smoothstep(.56,.06,vB.y+(n2.a-.5)*.22);
          float knee = exp(-pow((vB.y-.48)/.10,2.))*step(vB.z,.02);
          c = mix(c, c*1.42, wear*.28+knee*.24);
          c = mix(c, vec3(.048,.036,.024), clamp(dirt*.45+low*.58*n2.a+knee*n3.g*.30,0.,.82));
          c *= .84 + .10*fr + .06*fq + .05*wv;
          c *= 1. - .35*stitch;
          bRough = .86 - .10*n2.r;
          bH = (fr*.0046+fq*.0022)*.82 + wv*.00007 + n3.a*.00055 - stitch*.0012;
        } else if (reg < 3.5) {
          // leather: boots, belts, holster, cap brim edge
          c = uBoot*(.68+.58*n2.g);
          c = mix(c, uBoot*1.65, smoothstep(.54,.84,n3.g*.6+n2.a*.4)*.45);
          c = mix(c, vec3(.062,.048,.034), dirt*.55*smoothstep(.22,.03,vB.y));
          bRough = .44 + .26*n3.a;
          bH = (n4.g-.5)*.00042*nr + n3.g*.0007;
          if (hem < .7) { c *= .82; bRough -= .08; }
        } else if (reg < 4.5) {
          // boot sole / dark rubber
          c = mix(vec3(.018,.017,.016), vec3(.058,.046,.032), smoothstep(.42,.76,n3.g)*.75);
          bRough = .86; bH = n3.a*.0008 + step(.5,fract((vB.x*.4+vB.z)*64.))*.0014*fin;
        } else if (reg < 5.5) {
          // sculpted hair & beard with fine directional strands + realistic muted salt-and-pepper greying
          vec3 hd_ = vB - vec3(0., uEC.y+.02, uEC.z+.09);
          float a = atan(hd_.x, hd_.z), angV = vB.y > uEC.y-.04 ? a*24. : a*34.;
          float sv = texture2D(uNoise, vec2(angV*.42 + uSeed, vB.y*6.2)).g;
          float s2 = tri(vec3(q.x*64., q.y*16., q.z*64.), w).r;
          float grM = smoothstep(.66 - uGrey*.45, .90 - uGrey*.35, sv*.55 + s2*.45 + n2.r*.22);
          vec3 baseH = uHair*(.36 + .72*sv + .26*s2);
          vec3 greyH = vec3(.135,.130,.122)*(.58 + .62*sv);
          c = mix(baseH, greyH, clamp(grM * uGrey * 1.15, 0., .82));
          c = mix(c, c*.42, (1.-smoothstep(.0,.3,hem))*.42);
          bRough = .68 + .14*uGrey; bH = sv*.0012 + s2*.0007*nr;
        } else if (reg < 6.5) {
          // realistic tired eyes (warmer muted sclera so they never glow neon white under torchlight)
          vec3 ec = vec3(sign(vB.x)*uEC.x, uEC.yz), ed = normalize(vB-ec);
          float an = acos(clamp(dot(ed, normalize(vec3(0.,-.02,-1.))), -1., 1.));
          vec3 tg = ed - vec3(0.,-.02,-1.)*dot(ed, vec3(0.,-.02,-1.)); float th = atan(tg.y, tg.x);
          float ib = texture2D(uNoise, vec2(th*2.5, .3+an*.25)).r;
          float vn = 1.-abs(texture2D(uNoise, vec2(th*.6+uSeed, an*.25)).b*2.-1.);
          vec3 ir = mix(uIris*.48, uIris*1.25, ib);
          ir = mix(vec3(.004), ir, smoothstep(.17,.22,an));
          ir *= 1. - .64*smoothstep(.41,.50,an);
          vec3 scl = mix(vec3(.30,.27,.23), vec3(.26,.14,.12), smoothstep(.56,1.15,an));
          scl = mix(scl, vec3(.28,.06,.05), smoothstep(.82,.97,vn)*.35*smoothstep(.46,.95,an));
          c = mix(ir, scl, smoothstep(.49,.54,an)) * .78;
          bRough = .07;
        } else if (reg < 7.5) {
          // canvas pouches, medical satchel, comms bag
          c = uGear*(.68+.54*n2.b);
          c = mix(c, c*1.42, wear*.42);
          c = mix(c, vec3(.058,.044,.028), dirt*.52);
          c *= .84 + .10*fr + .06*fq + .08*wv;
          c *= 1. - .35*(1.-smoothstep(.0,.25,hem));
          bRough = .88; bH = (fr*.0038+fq*.0020) + wv*.00010 + n3.a*.0006;
        } else if (reg < 8.5) {
          // gloves (leather or nitrile)
          c = uGlove*(.72+.50*n3.r);
          bool nit = (uGlove.b > uGlove.r * 1.15);
          if (nit) { c = mix(c, c*.68, smoothstep(.48,.82,n2.g)*.4); bRough = .36+.14*n3.a; bH = (n4.g-.5)*.00025*nr; }
          else { c = mix(c, c*1.55, wear*.35); bRough = .52+.24*n3.a; bH = (n4.g-.5)*.00045*nr+n3.a*.0006; }
        } else if (reg < 9.5) {
          // worn metal: steel, buckles, wire glasses, gun, stethoscope bell
          bool brass = hem < .45;
          c = (brass ? vec3(.22,.16,.07) : vec3(.14,.14,.135))*(.62+n3.a*.62);
          c = mix(c, vec3(.10,.045,.02), smoothstep(.62,.84,n3.g)*.45);
          bRough = .34 + .22*n3.g; bMetal = .82;
        } else if (reg < 10.5) {
          // ballistic nylon / plate carrier / webbing straps
          c = uCap*(.76+.44*n2.b);
          float rb = sin((vB.y+vB.z*.8)*1550.)*(1.-smoothstep(1.,3.,dist));
          c *= .90 + .14*rb;
          c = mix(c, c*1.55, smoothstep(.65,.78,hem)*smoothstep(.96,.88,hem)*.45);
          c = mix(c, vec3(.048,.038,.026), dirt*.38);
          bRough = .80; bH = rb*.00018 + n3.a*.0005;
        } else if (reg < 11.5) {
          // knit / peaked cap wool twill
          float tw = sin((vB.x*1.2+vB.y)*1400.+vB.z*900.)*nr;
          c = uCap*(.72+.48*n2.g)*(.90+.10*tw);
          c = mix(c, c*1.45, wear*.35);
          c = mix(c, vec3(.05,.04,.03), dirt*.38);
          bRough = .90; bH = tw*.00045 + n4.g*.00045*nr;
        } else if (reg < 12.5) {
          // collar / rolled cuff lining / trim / hair tie
          c = uTrim*(.76+.42*n2.b);
          c *= .88 + .10*fr + .06*wv;
          c = mix(c, vec3(.05,.04,.03), dirt*.35);
          bRough = .86; bH = fr*.0028 + wv*.00006 + n3.a*.0004;
        } else if (reg < 13.5) {
          // inner shirt / medical scrubs / dark tank tee
          c = uInner*(.78+.38*n2.b);
          c *= .88 + .09*fr + .06*wv;
          c = mix(c, vec3(.045,.036,.028), dirt*.30);
          bRough = .84; bH = fr*.0026 + wv*.00006 + n4.g*.0003*nr;
        } else if (reg < 14.5) {
          // laces / cords / tubing
          c = vec3(.042,.038,.032)*(.7+.5*n4.g); bRough = .72;
        } else if (reg < 15.5) {
          // wood: shotgun stock / clipboard
          float gr = sin((vB.x*120.+vB.y*40.+n2.g*5.))*0.5+0.5;
          c = mix(vec3(.078,.040,.020), vec3(.145,.082,.042), gr)*(.75+.4*n3.a);
          bRough = .62 + .18*n3.g; bH = gr*.0005*nr;
        } else {
          // accents: <0.35 faded red cross, 0.35..0.65 stencil olive patch, >=0.65 yellow tool tape
          if (hem < .35) { c = vec3(.34,.065,.048)*(.8+.3*n3.g); bRough = .82; }
          else if (hem < .65) { c = vec3(.32,.27,.14)*(.8+.35*n3.g); bRough = .86; }
          else { c = vec3(.42,.32,.08)*(.8+.3*n3.g); bRough = .56; }
        }
      }
#else
      gore = mix(vec3(.012,.0016,.0012), vec3(.040,.0052,.0036), n3.g*n2.a*1.5);
      if (reg < .5 || reg > 7.5 && reg < 8.5) {
        // decaying skin. aR.y: 1 = skin, 0 = bare bone; aR.w = open flesh
        float nr = 1.-smoothstep(1.6,5.,dist), ax_ = abs(vB.x), big = max(uStk,uBr), wv_ = vR.w;
        vec3 f = (vB-vec3(0.,uEC.yz))/uHS; float hd = smoothstep(-.135,-.10,f.y), front = step(f.z,.02);
        vec4 n4 = tri(q*46.,w), n5 = tri(vec3(q.x*15.,q.y*2.2,q.z*15.),w);
        c = uSkin*(.55+.75*n2.a)*mix(.55,1.12,smoothstep(.35,1.,vR.z));
        // livor and bruising, putrefaction green, marbled vessels
        float liv = smoothstep(.42,.60,n1.r*.6+n2.g*.4), grn = smoothstep(.45,.64,n1.g*.55+n2.r*.45);
        c = mix(c, vec3(.046,.022,.036)*(.6+.8*n3.a), liv*.74); c = mix(c, vec3(.036,.043,.019)*(.6+.8*n3.r), grn*.66);
        float ves = smoothstep(.90,.985,1.-abs(n2.b*2.-1.))*smoothstep(.35,.60,n1.b); c = mix(c, vec3(.014,.010,.019), ves*.62); bH = ves*.0006;
        // blood settles in the hands, feet and lower legs
        float ext = max(smoothstep(.62,.08,vB.y), smoothstep(mix(.28,.40,big),mix(.50,.66,big),ax_)); c = mix(c, vec3(.024,.013,.018)*(.6+.9*n3.a), ext*(.66+.32*n2.r));
        // skin slip: the outer layer has come away in sheets, leaving a wet dark bed and a curled dry edge
        float s0 = n2.a*.42+n2.b*.20+n3.r*.16+n1.b*.22+ext*.05+uStk*.075-hd*.035-.600, sl = smoothstep(.0,.050,s0), crl = smoothstep(-.040,-.004,s0)*(1.-sl);
        c = mix(c, uSkin*.95+vec3(.030,.022,.012), crl*.55); c = mix(c, mix(vec3(.040,.0135,.0100),vec3(.017,.0090,.0090),liv)*(.45+1.1*n5.g), sl*.82); bH += crl*.0016-sl*.0014+sl*n5.g*.0008;
        bRough = .56-.22*n2.r+.18*n3.a; bRough = mix(bRough, .27+.15*n4.g, sl); bRough = mix(bRough, .78, crl*.7);
        bH += n3.a*.0006+n2.b*.0008+nr*((n4.g-.5)*.00032+(n4.a-.5)*.00016); c *= 1.+nr*(n4.g-.5)*.40; bRough += nr*(n4.b-.5)*.22;
        // ground-in filth
        float dirt = smoothstep(.48,.76,n1.b*.4+n3.g*.35+n2.r*.25); c = mix(c, vec3(.022,.017,.011), dirt*.55); bRough += dirt*.16;
        // face: black sockets, raw lids, tarry mouth with old run-off down the chin and throat
        vec2 e2 = vec2(abs(f.x)-uEC.x/uHS, f.y); c = mix(c, vec3(.012,.006,.008), exp(-dot(e2,e2)/.00058)*step(f.z,.03)*hd*.86); float lid = exp(-dot(e2*vec2(.8,1.5),e2*vec2(.8,1.5))/.00010)*hd*front; c = mix(c, vec3(.070,.014,.011), lid*.7); bRough = mix(bRough,.24,lid*.8);
        float mo = exp(-dot(vec2(f.x/.040,(f.y+.080)/.028),vec2(f.x/.040,(f.y+.080)/.028)))*step(f.z,.0)*hd; c = mix(c, vec3(.018,.004,.004)*(.5+n3.g), clamp(mo*1.25,0.,.92)); bRough = mix(bRough,.30,mo*.7);
        float run_ = step(f.z,.02)*smoothstep(-.075,-.10,f.y)*smoothstep(-.42,-.12,f.y)*smoothstep(.052,.014,abs(f.x+(n2.b-.5)*.03))*smoothstep(.34,.58,n5.a); c = mix(c, vec3(.017,.0055,.0038), run_*.88); bRough = mix(bRough,.36,run_*.8);
        if (uBr > .5 || db) { float hl = uBr > .5 ? .048-.075*smoothstep(-.01,.055,f.z)+.012*n2.g : mix(.056,-.030,smoothstep(.055,.125,f.z)); float sc = hd*smoothstep(hl,hl+.022,f.y); c = mix(c, uHair*1.2+vec3(.006,.005,.004), sc*.66*smoothstep(.28,.52,n3.r+.15*n2.g)); }
        if (uBr > .5) { // gas-tight belly: stretched, striped and green
          float tr = (1.-hd)*step(uEC.y-1.0,vB.y)*step(ax_,.34)*smoothstep(uEC.y-.42,uEC.y-.66,vB.y); float str = smoothstep(.62,.86,1.-abs(n5.r*2.-1.)); c = mix(c, vec3(.050,.056,.026)*(.6+.8*n2.g), tr*.45); c = mix(c, vec3(.040,.012,.022), tr*str*.55); bRough = mix(bRough,.34,tr*.6); }
        // open flesh: bruise, dried brown crust, then wet black-red muscle
        float wm = wv_+(n3.r-.5)*.42*step(.02,wv_), wd = smoothstep(.30,.50,wm), cr = smoothstep(.10,.30,wm)*(1.-wd); c = mix(c, vec3(.024,.010,.016), smoothstep(.0,.16,wv_)*.6); c = mix(c, vec3(.030,.0125,.0070)*(.5+n3.a), cr*.92); bRough = mix(bRough,.90,cr); bH += cr*n3.g*.0022;
        vec3 mus = mix(vec3(.064,.0068,.0050), vec3(.0085,.0014,.0012), smoothstep(.45,1.,wm))*(.35+1.35*n5.g); c = mix(c, mus, wd); bRough = mix(bRough,.13+.16*n3.b,wd); bH += wd*(n5.g*.0030+n3.g*.0024);
        float bn = 1.-smoothstep(.25,.65,hem); c = mix(c, mix(vec3(.205,.158,.095), vec3(.050,.016,.010), smoothstep(.34,.68,n3.g*.6+n2.a*.4))*(.55+.7*n3.a)*(1.-.55*ext), bn*.95); bRough = mix(bRough,.42,bn); bSk = (1.-bn)*(1.-.6*wd);
        if (reg > 1.) { c = vec3(.028,.027,.025)*(.7+n3.r*.7); bRough = .62+n3.a*.25; bSk = 0.; }
      } else if (db && reg > .5 && reg < 2.5) {
        // hanging cloth. hem = distance to the nearest edge / 5 cm; body coordinates are heights above the waist joint
        float sh_ = step(reg,1.5), ty = vB.y-1.005, ax_ = abs(vB.x), ed = hem*.05, nr = 1.-smoothstep(1.4,3.5,dist), pa = 1.; vec4 n6 = tri(q*vec3(31.,31.,31.),w); if (ed < .006*n6.g*n3.a*2. ) discard; if (n1.b*.55+n2.g*.35+n3.r*.1 < uTear-.06) discard;
        c = reg < 1.5 ? uT1 : uT2; float lum = dot(c,vec3(.3,.55,.15)); c = mix(c, vec3(lum)*vec3(1.05,.99,.93), .60); c *= .58+.26*n2.b; c = mix(c, vec3(lum)*vec3(1.35,1.30,1.18), smoothstep(.50,.80,n1.r*.6+n2.g*.4)*.30);
        float wv = sin(vB.y*2300.)*sin((vB.x+vB.z)*2300.)*(1.-smoothstep(.7,2.,dist)), tw = sin((vB.x+vB.z+vB.y*1.2)*1500.)*(1.-smoothstep(.8,2.4,dist)); c *= 1.+(sh_ > .5 ? wv*.10 : tw*.13)+(n6.g-.5)*.16*nr;
        // grime climbs from the hems, settles in creases; sweat-dark collar and pits
        float low = sh_ > .5 ? smoothstep(.10,-.20,ty+(n2.a-.5)*.22) : smoothstep(.62,.02,vB.y+(n2.a-.5)*.30), gr = clamp(low*.75+smoothstep(.42,.72,n1.g*.6+n2.r*.4)*.55,0.,1.); c = mix(c, vec3(.036,.028,.019), gr*.78); c = mix(c, vec3(.075,.062,.044), smoothstep(.60,.78,n3.g*.5+n2.r*.5)*low*.55); c *= mix(.36,1.08,smoothstep(.30,1.,vR.z)); if (sh_ > .5) c *= 1.-.34*smoothstep(.30,.42,ty)*smoothstep(.34,.66,n1.a*.6+n2.g*.4);
        float st_ = 0., sd_ = 0.;
        #define DSEAM(d,wd) (1.-smoothstep((wd)*.35,(wd),abs(d)))
        if (sh_ > .5) { vec2 aS = vec2(ax_-.194, vB.y-1.450); float t = aS.x*.479-aS.y*.878; st_ = DSEAM(ax_-.182-.10*max(0.,.40-ty),.0040)*step(.285,ty); sd_ = DSEAM(ax_-.174-.10*max(0.,.40-ty),.0016)*step(.285,ty); st_ = max(st_, DSEAM(vB.z-.010,.0030)*step(.13,ax_)*step(ty,.30));
          if (!dbs) { float nt = 1.-smoothstep(.02,.14,vR.w); st_ = max(st_, DSEAM(ed-.020,.0022)*nt*.45); sd_ = max(sd_, DSEAM(ed-.016,.0014)*step(ty,.3)*nt); if (ed < .020 && ty > .38 && ax_ < .13) { float rb = sin(atan(vB.x,vB.z)*170.); c *= .84+.14*rb*fin; bH += rb*.00035*nr; } }
          else if (vBN.z < .1 && ax_ < .13) { float px = vB.x-.004; st_ = max(st_, DSEAM(px-.0185,.0026)); sd_ = max(sd_, max(DSEAM(px-.0125,.0014),DSEAM(px+.0135,.0014))); float by = (fract(ty/.082)-.5)*.082, bd = length(vec2(px,by)), bt = smoothstep(.0070,.0060,bd)*step(ty,.36)*step(.25,fract(floor(ty/.082)*.37+.2)); c = mix(c, vec3(.17,.155,.125)*(.55+.45*smoothstep(.0015,.004,bd)), bt); vec2 pk = abs(vec2(vB.x-.083, ty-.275))-vec2(.048,.054); float pd = max(pk.x,pk.y); st_ = max(st_, DSEAM(pd,.0030)); sd_ = max(sd_, DSEAM(pd+.005,.0013)); bH += smoothstep(.002,-.002,pd)*.0010; }
          if (dbs) { float ck = max(smoothstep(.80,.92,abs(sin(vB.y*52.))), smoothstep(.80,.92,abs(sin(atan(vB.x,-vB.z)*9.)))); c *= 1.-.20*ck; }
        } else { vec2 aL = vec2(ax_-.088, vB.y-.875); float t = aL.x*.1987-aL.y*.980, off = aL.x*.980+aL.y*.1987; st_ = DSEAM(vB.z-.006,.0036)*step(.02,abs(off)); sd_ = max(DSEAM(vB.z-.014,.0015),DSEAM(vB.z-.018,.0015))*step(.02,off); if (ty > -.17) { st_ = max(st_, DSEAM(vB.x,.0034)); st_ = max(st_, DSEAM(ty+.030,.0030)); sd_ = max(sd_, DSEAM(ty+.036,.0014)); if (vB.z < 0.) { float pk = ax_-.142+(-.035-ty)*-.55; st_ = max(st_, DSEAM(ax_-.085-(-.035-ty)*.55,.0032)*step(-.125,ty)); sd_ = max(sd_, DSEAM(ax_-.078-(-.035-ty)*.55,.0015)*step(-.125,ty)); sd_ = max(sd_, DSEAM(vB.x-.028,.0015)*step(-.125,ty)); } }
          if (vB.z > .03 && dbf > .15) { vec2 pk = abs(vec2(ax_-.078, ty+.125))-vec2(.050,.058); float pd = max(pk.x,pk.y); st_ = max(st_, DSEAM(pd,.0030)); sd_ = max(sd_, DSEAM(pd+.006,.0014)); }
          st_ = max(st_, DSEAM(ed-.020,.0020)*step(vB.y,.3)); float kn = exp(-pow((t-.42)/.09,2.))*step(vB.z,.01)+exp(-pow((t-.18)/.13,2.))*smoothstep(-.02,-.07,vB.z)*.7; c = mix(c, vec3(dot(c,vec3(.33)))*vec3(1.75,1.72,1.62), clamp(kn,0.,1.)*.42*(1.-gr*.6)*(.4+.8*n3.g)); }
        c *= 1.-.34*st_; c = mix(c, c*1.55, sd_*step(.35,fract((vB.x+vB.y+vB.z)*190.))*nr*.8); float fray = 1.-smoothstep(.0,.007+.006*n3.g,ed); c = mix(c, vec3(lum)*1.15+.012, fray*.45*(1.-gr));
        { vec4 f1 = tri(vec3(vB.x+vB.y*.45,vB.y*.6-vB.x*.3,vB.z)*2.1+uSeed,w); float fr = 1.-abs(f1.g*2.-1.); fr = smoothstep(.62,1.,fr); bH += fr*.0016+(n6.g-.5)*.0005*nr+(sh_ > .5 ? wv : tw)*.00007-st_*.0018+sd_*.0004*nr; c *= .95+.09*fr; }
        // old blood: brown and stiff where it dried, a little darker red at the centre
        float dr_ = tri(vec3(q.x*7.,q.y*1.1,q.z*7.),w).a, bib = sh_*step(vB.z,.02)*exp(-pow(vB.x/.075+.2*(n2.r-.5),2.))*smoothstep(.02,.40,ty+(dr_-.5)*.30); float bs = smoothstep(.62,1.05, bib*.62+dr_*.42+n3.b*.16+n2.r*.10+uBlood*.30-.10+smoothstep(.62,.74,n1.a)*.18+smoothstep(.02,.4,vR.w)*.4); float br_ = smoothstep(.0,.55,bs)*(1.-smoothstep(.55,1.,bs)); vec3 old = mix(vec3(.050,.017,.010), vec3(.030,.0055,.004), n3.g); c = mix(c, old, bs*.80); c *= 1.-.25*br_;
        float wd = smoothstep(.25,.75,vR.w+(n3.r-.5)*.6); c = mix(c, mix(old, gore, .45), wd*.88); float soak = smoothstep(.40,.62,n1.a*.55+n2.b*.45+low*.12); c *= mix(.84,.44,soak); bRough = mix(1.25,.46+.25*n3.a,soak); bRough = mix(bRough,.30,wd); c = mix(c, vec3(.021,.010,.006), smoothstep(.02,.20,vR.w)*(1.-wd)*.7); bl = -9.;
      } else if (reg < 1.5 || (reg > 1.5 && reg < 2.5)) {
        float crew = smoothstep(uEC.y-.36, uEC.y-.33, vB.y)*step(abs(vB.x), uBr > .5 ? .30 : .20)*step(.5,uHS); if (hem < 0.) discard; if (crew < .5 && hem < .985 && hem < n2.r*.75+n3.g*.25) discard; float hole = n1.b*.55+n2.g*.35+n3.r*.1+crew*.5+uStk; if (hole < uTear) discard; float fray = 1.-smoothstep(uTear, uTear+.045, hole); fray = max(fray, (1.-smoothstep(.0,.35,hem))*(1.-crew));
        c = (reg < 1.5 ? uT1 : uT2); float wv = sin(vB.y*1500.)*sin((vB.x+vB.z)*1500.)*fin*(1.-smoothstep(1.5,4.,dist)); c *= .66+.5*n2.b+.06*wv; c = mix(c, c*vec3(.62,.54,.42), smoothstep(.4,.75,n1.g)*.8); c = mix(c, vec3(.05,.042,.03), smoothstep(.55,.0,vB.y)*.55*n2.a*(reg > 1.5 ? 1. : 0.)); c = mix(c, c*.45, fray*.7); bRough = .88-.12*n2.r; bH = wv*.00008+n3.a*.0009+n2.r*.0025; { vec4 f1 = tri(vec3(vB.x+vB.y*.35,vB.y*.55,vB.z)*.85+uSeed,w), f2 = tri(vec3(vB.x-vB.y*.5,vB.y*.8,vB.z)*1.7+uSeed*1.7,w); float fr = 1.-abs(f1.g*2.-1.), fq = 1.-abs(f2.r*2.-1.); fr = smoothstep(.35,1.,fr); fq = smoothstep(.45,1.,fq); bH += (fr*.0075+fq*.0030)*(1.-crew*(uBr > .5 ? 1.-smoothstep(.5,1.,hem) : step(hem,.9))); c *= .86+.12*fr+.06*fq;
          float sw_ = smoothstep(.45,.75,n1.a)*smoothstep(1.02,1.35,vB.y)*step(reg,1.5); c *= 1.-.42*sw_; bRough -= .10*sw_; if (crew > .5 && hem < .62) { float rb = uBr > .5 ? 0. : sin(atan(vB.x,vB.z)*150.); c *= .80+.10*rb*fin; bH += (uBr > .5 ? 0. : .0012)+rb*.0003; } if (crew > .5) c *= mix(.55,1.,smoothstep(.62,.74,hem)*.5+.5); } if (uBr > .5 && reg < 1.5) { { float bib = step(vBN.z,.1)*smoothstep(.17,.03,abs(vB.x+.03+(n2.g-.5)*.12))*smoothstep(uEC.y-.62,uEC.y-.26,vB.y); float dg = smoothstep(.40,.62,n2.a*.55+n3.r*.15+n1.g*.3); c *= mix(1.,.50,dg*.8); c = mix(c, vec3(dot(c,vec3(.33))), .22)*.86; float bs = smoothstep(.40,.66,bib*.62+n2.r*.35); c = mix(c, gore*.75+vec3(.012,.004,.002), bs*.85); bRough = mix(bRough,.5,bs*.6); } float px = vB.x-.006, fr_ = step(vBN.z,-.05), pl_ = fr_*(1.-smoothstep(.0195,.0215,abs(px))), ed_ = fr_*smoothstep(.0050,.0012,abs(abs(px)-.0175)); bH += pl_*.0010-ed_*.0006; c *= 1.-ed_*.38*fin;
            float by_ = (fract((vB.y-uEC.y+.27)/.088)-.5)*.088, bd = length(vec2(px,by_)); float bt = fr_*smoothstep(.0072,.0062,bd)*step(.12,fract(floor((vB.y-uEC.y+.27)/.088)*.37+uSeed)); c = mix(c, vec3(.16,.14,.11)*(.7+.5*smoothstep(.002,.005,bd)), bt); bH += bt*.0022; bRough = mix(bRough,.4,bt);
            vec2 pk = abs(vec2(vB.x+.125, vB.y-uEC.y+.47))-vec2(.058,.062); float pd = max(pk.x,pk.y); float ps_ = fr_*smoothstep(.0035,.001,abs(pd)); bH += fr_*smoothstep(.002,-.002,pd)*.0012-ps_*.0014; c *= 1.-ps_*.35*fin;
            float yk = smoothstep(.0035,.001,abs(vB.y-uEC.y+.315+vB.z*.12))*step(.05,vBN.z); bH -= yk*.0014; c *= 1.-yk*.35*fin; float sm_ = smoothstep(.0035,.001,abs(abs(vB.x)-.268))*step(uEC.y-.40,vB.y); bH -= sm_*.0012; c *= 1.-sm_*.3*fin;
            float sweat = smoothstep(.35,.75,n1.a*.6+n2.g*.5)*max(smoothstep(.12,.03,abs(vB.x))*smoothstep(uEC.y-.62,uEC.y-.3,vB.y), smoothstep(.16,.02,length(vec2(abs(vB.x)-.27,vB.y-uEC.y+.42)))); c *= 1.-.45*sweat; bRough -= .15*sweat; }
          if (uBr > .5 && reg > 1.5) { float bb = vB.y-(uEC.y-.9008+vB.z*.25), lt = smoothstep(.0215,.0200,abs(bb)); c = mix(c, vec3(.040,.024,.015)*(.6+n2.g*.9), lt); bRough = mix(bRough,.42+.2*n3.a,lt); c *= 1.-lt*.5*smoothstep(.0025,.0008,abs(abs(bb)-.0165)); float an_ = atan(vB.x,vB.z), lp_ = smoothstep(.10,.085,abs(fract(an_*1.1141+.5)-.5)*1.8)*smoothstep(.030,.028,abs(bb)); c = mix(c, uT2*.55, lp_*.9); bH += lt*.001+lp_*.0015; if (bb < -.024) { float sd_ = smoothstep(.0035,.001,abs(vB.z-.012))*step(.12,abs(vB.x)); c *= 1.-sd_*.4*fin; bH -= sd_*.0014; } c = mix(c, c*vec3(.42,.38,.33), .55*smoothstep(.35,.7,n2.a)*smoothstep(.62,.1,vB.y)); }
        { float soak = smoothstep(.42,.64,n1.a*.5+n2.b*.4+.10*smoothstep(.7,.1,vB.y)); c *= mix(.80,.42,soak); bRough = mix(bRough,.45+.2*n3.a,soak); }
        float wd = smoothstep(.3,.7,vR.w+(n3.r-.5)*.5); c = mix(c, gore, wd*.85); bRough = mix(bRough,.24,wd); c = mix(c, vec3(.021,.010,.006), smoothstep(.02,.22,vR.w)*(1.-wd)*.75);
      } else if (db && reg > 2.5 && reg < 3.5) { c = mix(vec3(.040,.031,.024), vec3(.062,.055,.046), smoothstep(.4,.7,n2.g))*(.7+.6*n3.a); c = mix(c, vec3(.085,.070,.050), smoothstep(.45,.75,n2.a*.5+n3.g*.5)*(.35+.5*smoothstep(.09,.01,vB.y))); if (hem < .5) c = mix(vec3(.070,.064,.054), vec3(.030,.026,.021), smoothstep(.3,.6,n3.g)); else c *= .55+.45*smoothstep(.5,.75,hem); bRough = 1.05+n3.a*.3; bH = n3.a*.0012; bl = -9.; }      else if (reg < 3.5) { c = vec3(.045,.034,.026)*(.6+n2.g*.9); c = mix(c, vec3(.13,.11,.08), smoothstep(.45,.75,n2.a)*.6); bRough = .55+n3.a*.35; bH = n3.a*.001; if (uBr > .5 ? hem < .5 : vB.y < .022) c = vec3(.018); }
      else if (reg < 4.5) { c = mix(vec3(.245,.180,.085), vec3(.040,.020,.011), smoothstep(.30,.72,n3.g*.7+n2.r*.3)); bRough = .26; }
      else if (db && reg > 4.5 && reg < 5.5) { bool lk = hem > 1.5; vec3 hd_ = vB-vec3(0.,uEC.y+.02,uEC.z+.09); float sg = texture2D(uNoise, vec2(atan(hd_.z,hd_.x)*5.,length(hd_.xz)*2.2)+uSeed).g, s2 = tri(q*vec3(60.,14.,60.),w).r; if (!lk && (hem < n3.g*.9 || n2.r < .10+.12*fract(uSeed*3.7))) discard; c = uHair*(lk ? .50+.75*s2+.35*(hem-2.) : .38+.5*sg); c = mix(c, vec3(.040,.034,.026), smoothstep(.45,.75,n2.a)*.45); bRough = 1.15; bH = lk ? 0. : sg*.0012+s2*.0008; bl *= .8; }      else if (reg < 5.5) { float st = texture2D(uNoise, vec2(atan(vB.z,vB.x)*3.,vB.y*1.4)+uSeed).a; if (hem < .97 && hem < n3.g*.8+st*.35 || hem < .99 && n2.r < .13+.12*fract(uSeed*3.7)) discard; float s2 = texture2D(uNoise, vec2(atan(vB.z,vB.x)*9.,vB.y*2.6)+uSeed).g; c = uHair*(.30+st*.7+s2*.7); bRough = .66; bH = st*.0016+s2*.0010; }
      else if (reg < 6.5) { c = mix(vec3(.30,.28,.22), vec3(.20,.03,.02), smoothstep(.5,.8,n3.g)*.6); vec3 ec = vec3(sign(vB.x)*uEC.x, uEC.yz), ed = normalize(vB-ec), gz = normalize(vec3(sin(uSeed*7.3)*.10-sign(vB.x)*.05, sin(uSeed*3.1)*.05-.13, -1.)); float an = acos(clamp(dot(ed,gz),-1.,1.)); vec3 tg = ed-gz*dot(ed,gz); float th = atan(tg.y,tg.x);
        float vn = 1.-abs(texture2D(uNoise, vec2(th*.55+uSeed, an*.22)).b*2.-1.), vn2 = 1.-abs(texture2D(uNoise, vec2(th*1.6+uSeed*2., an*.5)).g*2.-1.); vec3 scl = mix(vec3(.27,.24,.185), vec3(.22,.115,.085), smoothstep(.55,1.25,an)); scl = mix(scl, vec3(.30,.035,.022), clamp(smoothstep(.80,.97,vn)*.8+smoothstep(.86,.98,vn2)*.45,0.,1.)*smoothstep(.42,.85,an));
        float ib = texture2D(uNoise, vec2(th*2.4, .3+an*.25)).r; vec3 ir = mix(vec3(.050,.056,.052), vec3(.16,.17,.15), ib); ir = mix(ir, vec3(.022,.024,.024), smoothstep(.33,.45,an)); ir = mix(vec3(.010,.011,.012), ir, smoothstep(.15,.21,an));
        c = mix(ir, scl, smoothstep(.44,.50,an)); c = mix(c, vec3(.36,.37,.34), .13*smoothstep(.62,.0,an)); bRough = .07; if (uBr > .5) c = mix(c, vec3(.21,.20,.165)*(.75+.5*n3.g), smoothstep(.62,.30,an)*.62)*.8; bGlow = uEye;
        if (uStk > .5) { vec3 cl = vec3(.105,.108,.094)*(.7+.6*ib); vec3 cd = mix(cl*.60, cl, smoothstep(.05,.40,an)); cd = mix(cd, vec3(.120,.088,.068), smoothstep(.30,.66,an)*.9); cd = mix(cd, vec3(.150,.022,.016), clamp(smoothstep(.78,.96,vn)*.8+smoothstep(.84,.98,vn2)*.5,0.,1.)*smoothstep(.40,.75,an)); c = cd; bRough = .05; } c = mix(c, vec3(.105,.108,.092), .45*smoothstep(1.1,.2,an))*.8; }
      else if (reg < 7.5) { c = mix(vec3(.085,.078,.058), vec3(.05,.052,.04), n2.g)*(.6+n2.b*.8); float wv = sin(vB.y*700.)*sin((vB.x+vB.z)*700.); c *= 1.+wv*.12*fin; bRough = .84; bH = wv*.0002*fin+n2.r*.0022+n3.a*.0007; }
      else { c = vec3(.10,.10,.105)*(.7+n3.a*.5); bRough = .38; bMetal = .8; }
      if (uStk > .5 && reg > 1.5 && reg < 2.5) { float g2 = smoothstep(.40,.75,n1.r*.5+n2.a*.5); c *= mix(vec3(.62,.58,.54), vec3(.24,.19,.15), g2*.8); c = mix(c, vec3(.05,.012,.009), smoothstep(.62,.74,n1.g*.6+n2.b*.4)*.8); float sm = 1.-smoothstep(.0012,.0032,abs(vB.z-.004)); c *= 1.-.45*sm; bH -= sm*.0012; bRough = .93; }
#endif
      if (reg < 3.5 || (reg > 4.5 && reg < 5.5)) { float t = smoothstep(1.-uBlood, 1.10-uBlood, bl); 
#if defined(NP_PL) || defined(NP_NPC)
        c = mix(c, gore*.8, t*.9); bRough = mix(bRough, .22+.35*n3.a, t); }
#else
        float ed_ = smoothstep(.0,.35,t)*(1.-smoothstep(.55,1.,t)); c = mix(c, gore*.8, t*.9); c = mix(c, vec3(.022,.0095,.0055), ed_*.85); bRough = mix(bRough, .20+.30*n3.a, t); bRough = mix(bRough, .85, ed_); }
#endif
      if (uStump > .5) { float t = smoothstep(.20,.02, length(vB-vec3(0.,uBr > .5 ? uEC.y-.20 : 1.46,0.))-.02); c = mix(c, gore*1.3, t); bRough = mix(bRough,.18,t); }
      
#if defined(NP_VM) && defined(OPAQUE)
 bH *= .3;
#endif
 c *= mix(.42,1.,vR.z); bRough = mix(bRough, bRough*.45, uWet*.7); c *= 1.-uWet*.22; diffuseColor.rgb = c; }`)
    .replace('#include <lights_physical_pars_fragment>', pl ? '#include <lights_physical_pars_fragment>' : THREE.ShaderChunk.lights_physical_pars_fragment.replace('reflectedLight.directDiffuse += irradiance * BRDF_Lambert', 'vec3 bWr = bSk*vec3(.34,.10,.06); irradiance = clamp((dot(geometryNormal, directLight.direction)+bWr)/(1.+bWr), 0., 1.)*directLight.color; reflectedLight.directDiffuse += irradiance * BRDF_Lambert'))
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = bRough;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = bMetal;')
    .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = bBump(-vViewPosition, normal, bH*(1.-smoothstep(7.,16.,length(vViewPosition))), faceDirection);')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += bGlow;')
    .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n { float ca = mix(.3,1.,vR.z); ' + (npc ? `reflectedLight.indirectDiffuse *= ca; reflectedLight.indirectSpecular *= ca*ca;
      { float dl = dot(reflectedLight.directDiffuse, vec3(.4,.5,.1))/max(dot(material.diffuseColor, vec3(.4,.5,.1)), .004); reflectedLight.directDiffuse /= 1.+dl*.82; float ds = max(reflectedLight.directSpecular.r, reflectedLight.directSpecular.g); reflectedLight.directSpecular *= mix(.48,1.,smoothstep(.45,.2,bRough))/(1.+ds*4.5); } }` : `reflectedLight.indirectDiffuse *= ca*` + (pl ? '1.45' : '3.4') + `; reflectedLight.indirectSpecular *= ca*ca; float nv = 1.-abs(dot(normal, geometryViewDir)); reflectedLight.indirectDiffuse += uRimC*` + (pl ? '.5' : '2.4') + `*pow(nv,2.8)*npAmbient()*smoothstep(-.3,.6,normal.y+.3)*(vR.x>5.5&&vR.x<6.5?0.:1.); ` + (pl ? 'if (vR.x < .5) reflectedLight.directDiffuse += reflectedLight.directDiffuse*vec3(.55,.10,.06)*nv; }' : `
      // the eye adapts to a torch at arm's length: roll strong direct light off so flesh keeps its colour instead of burning to white
      { float dl = dot(reflectedLight.directDiffuse, vec3(.4,.5,.1))/max(dot(material.diffuseColor, vec3(.4,.5,.1)), .004); reflectedLight.directDiffuse /= 1.+dl*.62; float ds = max(reflectedLight.directSpecular.r, reflectedLight.directSpecular.g); reflectedLight.directSpecular *= mix(.45,1.,smoothstep(.45,.2,bRough))/(1.+ds*5.); }
      #if NUM_SPOT_LIGHTS > 0
      if (vR.x > 5.5 && vR.x < 6.5) { // retroreflection: only what the torch sends in comes back, and only toward the torch
        IncidentLight tl; getSpotLightInfo(spotLights[0], geometryPosition, tl); float co = max(dot(tl.direction, geometryViewDir), 0.), fc = smoothstep(.15,.75,dot(normal, geometryViewDir)); vec3 E = tl.color*pow(co,70.)*fc*(.30+.13*min(length(vViewPosition),16.)); reflectedLight.directSpecular += E/(1.+max(E.r,E.g)*.55)*vec3(1.,.86,.60);
        reflectedLight.indirectSpecular += uRimC*1.1*fc*npAmbient(); }
      #endif
      }`)));
  }; m.customProgramCacheKey = () => npc ? 'npbodynpc' : 'npbody' + pl; return m;
}
const M = {}, TILE = {};                                     // materials + metres per texture repeat
function buildMaterials() {
  const T = {}; for (const k in Tex.defs) T[k] = Tex.defs[k]();
  T.facadeA = Tex.facade(T.brick, 5); T.facadeB = Tex.facade(T.concrete, 8);
  U.uNoise.value = Tex.noise(); const std = (n, t, tile, o = {}, df = {}) => { M[n] = mat({ map: t.map, roughnessMap: t.rm, normalMap: t.nm, roughness: 1, metalness: 1, vertexColors: true, ...o }, { NP_ORM: '', NP_W: '', ...df }); TILE[n] = tile; };
  std('asphalt', T.asphalt, 4.5, { normalScale: new THREE.Vector2(.33, .33) }, { NP_GROUND: '' }); std('sidewalk', T.sidewalk, 3.6, { normalScale: new THREE.Vector2(.52, .52) }, { NP_GROUND: '' }); std('concrete', T.concrete, 3.2, { normalScale: new THREE.Vector2(.50, .50) }); std('brick', T.brick, 1.8, { normalScale: new THREE.Vector2(.65, .65) }); std('plaster', T.plaster, 3.2, { normalScale: new THREE.Vector2(.46, .46) }); std('wood', T.wood, 1.35, { normalScale: new THREE.Vector2(.55, .55) });
  std('metal', T.metal, 2.0, { normalScale: new THREE.Vector2(.5, .5) }, { NP_METAL: '' }); std('corrugated', T.corrugated, 2.1, { normalScale: new THREE.Vector2(.5, .5) }, { NP_METAL: '' }); std('tiles', T.tiles, 2.4, { normalScale: new THREE.Vector2(.45, .45) }); std('dirt', T.dirt, 4.2, { normalScale: new THREE.Vector2(.55, .55) }, { NP_GROUND: '' });
  std('carpaint', T.carpaint, 2.3, {}, { NP_METAL: '' });
  std('facadeA', T.facadeA, 13); std('facadeB', T.facadeB, 13);
  std('cloth', T.cloth, .8, { side: THREE.DoubleSide });
  M.char = mat({ map: T.skin.map, roughnessMap: T.skin.rm, normalMap: T.skin.nm, normalScale: new THREE.Vector2(.8, .8), roughness: 1, metalness: 0, vertexColors: true });
  // the third-person body draws in the transparent pass (still depth-written) so beam haze composites behind it
  M.pBody = mat({ map: T.skin.map, roughnessMap: T.skin.rm, normalMap: T.skin.nm, normalScale: new THREE.Vector2(.8, .8), roughness: 1, metalness: 0, vertexColors: true, transparent: true, depthWrite: true }, { NP_VM: '' });
  M.pMetal = mat({ map: T.metal.map, roughnessMap: T.metal.rm, normalMap: T.metal.nm, roughness: 1, metalness: 1, vertexColors: true, transparent: true, depthWrite: true }, { NP_VM: '', NP_ORM: '' });
  M.vm = mat({ map: T.skin.map, roughnessMap: T.skin.rm, normalMap: T.skin.nm, roughness: 1, vertexColors: true }, { NP_VM: '' });
  M.vmMetal = mat({ map: T.metal.map, roughnessMap: T.metal.rm, normalMap: T.metal.nm, normalScale: new THREE.Vector2(.4, .4), roughness: .85, metalness: 1, vertexColors: true }, { NP_VM: '', NP_ORM: '' });
  // weapons: bare-steel edges are found from surface curvature, in both the view-model and third-person versions
  const steel = (c, o) => { const f = (tp) => mat({ ...(o.map ? { map: o.map } : {}), color: c, roughnessMap: o.rm, normalMap: o.nm, normalScale: new THREE.Vector2(o.ns, o.ns), roughness: o.r, metalness: o.m, vertexColors: true, ...(tp ? { transparent: true, depthWrite: true } : {}) }, { NP_VM: '', NP_ORM: '', ...(o.edge ? { NP_EDGE: o.edge } : {}) }); return [f(0), f(1)]; };
  [M.gun, M.p_gun] = steel(0xffffff, { rm: T.carpaint.rm, nm: T.metal.nm, ns: .12, r: 1.35, m: 2.0, edge: '1.0' }); [M.poly, M.p_poly] = steel(0x1b1b1c, { rm: T.concrete.rm, nm: T.concrete.nm, ns: .12, r: .78, m: 0, edge: '0.25' }); [M.furn, M.p_furn] = steel(0xb8805a, { map: T.wood.map, rm: T.wood.rm, nm: T.wood.nm, ns: .3, r: .95, m: 0, edge: '0.45' }); [M.rustgun, M.p_rustgun] = steel(0xffffff, { map: T.metal.map, rm: T.metal.rm, nm: T.metal.nm, ns: .5, r: .95, m: 2.2, edge: '0.8' }); [M.tapew, M.p_tapew] = steel(0xffffff, { rm: T.cloth.rm, nm: T.cloth.nm, ns: .5, r: 1, m: 0 });
  const GT = Tex.glass(); M.glass = mat({ color: 0x2c3a3e, map: GT.map, roughnessMap: GT.rm, normalMap: GT.nm, normalScale: new THREE.Vector2(.35, .35), roughness: 1, metalness: .15, vertexColors: true }, { NP_ORM: '' }); TILE.glass = 1;
  { const w = Tex.windows(); M.window = mat({ map: w.map, roughnessMap: w.rm, metalnessMap: w.rm, emissiveMap: w.em, emissive: 0xffffff, emissiveIntensity: .1, roughness: 1, metalness: 1, vertexColors: true }); TILE.window = 1; }
  M.carglass = mat({ color: 0xa8b4b0, map: GT.map, roughnessMap: GT.rm, normalMap: GT.nm, normalScale: new THREE.Vector2(.35, .35), roughness: 1, metalness: .1, transparent: true, opacity: 1, side: THREE.DoubleSide, depthWrite: false }); TILE.carglass = 1;
  M.chrome = mat({ color: 0xb8bab8, roughnessMap: T.metal.rm, roughness: .5, metalness: .95, vertexColors: true }); TILE.chrome = 1; M.lens = mat({ color: 0xd8dcd8, roughness: .06, metalness: .1, transparent: true, opacity: .55, vertexColors: true }); TILE.lens = 1;
  M.lensRed = mat({ color: 0x6a0c08, roughness: .12, emissive: 0x200200 }); TILE.lensRed = 1; M.lensAmber = mat({ color: 0xa04808, roughness: .12, emissive: 0x180600 }); TILE.lensAmber = 1; M.bumper = mat({ color: 0x35373a, map: T.carpaint.map, roughnessMap: T.carpaint.rm, roughness: 1.5, metalness: .1, vertexColors: true }); TILE.bumper = 1.5;
  M.scatter = mat({ color: 0x9c968c, vertexColors: true, roughness: .92, side: THREE.DoubleSide }, {}); M.brickbit = mat({ color: 0x5e3a30, roughness: .9, vertexColors: true }); M.glassbit = mat({ color: 0x9ab0a8, roughness: .06, metalness: .35, side: THREE.DoubleSide, vertexColors: true }); M.canbit = mat({ color: 0xc0c4c4, roughness: .32, metalness: .75, vertexColors: true });
  M.weed = mat({ vertexColors: true, roughness: .78, side: THREE.DoubleSide }); { const o = M.weed.onBeforeCompile; M.weed.onBeforeCompile = (s) => { o(s); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <begin_vertex>', 'vec3 transformed = position; { vec4 ip = instanceMatrix[3]; float sw = sin(uTime*1.7+ip.x*.9+ip.z*.7)*.5+sin(uTime*3.9+ip.z*2.1)*.2; transformed.x += sw*position.y*position.y*.9; }'); }; M.weed.customProgramCacheKey = () => 'weed'; }
  M.rubber = mat({ color: 0x0d0d0d, roughness: .92, vertexColors: true }); TILE.rubber = 1;
  const sg = Tex.signs(); M.sign = mat({ map: sg, roughness: .5, vertexColors: true }); M.signLit = mat({ map: sg, emissiveMap: sg, emissive: 0xffffff, emissiveIntensity: 1.5, roughness: .5, vertexColors: true }); TILE.sign = TILE.signLit = 1;
  M.graf = mat({ map: Tex.graffiti(), transparent: true, roughness: .8, vertexColors: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }); TILE.graf = 1;
  M.paint = mat({ color: 0xffffff, map: Tex.marking(), roughness: .62, transparent: true, vertexColors: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }, { NP_W: '', NP_GROUND: '', NP_PAINT: '' }); TILE.paint = 2;
  M.glow = new THREE.MeshBasicMaterial({ color: 0x8a8a8a, vertexColors: true, fog: true }); TILE.glow = 1;          // always-on emitters
  return T;
}


export { HALF, M, N_POINT, N_POOL, SOFT, TILE, U, bodyMat, buildMaterials, mat, patch, shadowTarget };
