import * as THREE from 'three';
import { U, patch } from '../materials.js';
import clerk from './zombie-clerk.js';
import teacher from './zombie-teacher.js';
import mother from './zombie-mother.js';
import office from './zombie-office.js';
import jogger from './zombie-jogger.js';
import student from './zombie-student.js';
import butcher from './zombie-butcher.js';
import hollow from './zombie-hollow.js';

/* Realistic rotting people for the horde (Microsoft Rocketbox, MIT licence: the notice is in people.js). Made by tools/zombie.mjs.
   The bodies already sit on the game's own rig, so horde.js moves, shoots and drops them exactly as before; this file only gives it
   the shapes and the material. Shapes and pictures are shared by every zombie; each zombie has its own colours, stains and stump. */
const KINDS = { shambler: [clerk, teacher, mother, office], runner: [jogger, student], brute: [butcher], stalker: [hollow] };
const ready = {}, skins = [];
const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

async function picture(b64, colour) {
  const t = new THREE.Texture(await createImageBitmap(new Blob([bytes(b64)], { type: 'image/webp' }), { colorSpaceConversion: 'none' }));
  t.flipY = false; t.anisotropy = 4; t.needsUpdate = true; if (colour) t.colorSpace = THREE.SRGBColorSpace; return t;
}
/** One vertex: 3 x int16 place (1/16000 m, or 1/scale), int8 normal and an eye mark, 2 x uint16 picture place, 4 bones, 4 weights. */
function shapes({ levels, body, scale = 16000 }) {
  const buf = bytes(body).buffer; let at = 0;
  return levels.map(([n, ni]) => {
    const I = new Int16Array(buf, at, n * 12), B = new Int8Array(buf, at, n * 24), T = new Uint16Array(buf, at, n * 12), S = new Uint8Array(buf, at, n * 24);
    const p = new Float32Array(n * 3), nr = new Int8Array(n * 4), uv = new Uint16Array(n * 2), si = new Uint8Array(n * 4), sw = new Uint8Array(n * 4), eye = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) { p[i * 3 + k] = I[i * 12 + k] / scale; nr[i * 4 + k] = B[i * 24 + 8 + k]; }
      eye[i * 4] = B[i * 24 + 11] > 0 ? 255 : 0; uv[i * 2] = T[i * 12 + 6]; uv[i * 2 + 1] = T[i * 12 + 7];
      for (let k = 0; k < 4; k++) { si[i * 4 + k] = S[i * 24 + 16 + k]; sw[i * 4 + k] = S[i * 24 + 20 + k]; }
    }
    const g = new THREE.BufferGeometry(), put = (name, a, size, norm) => g.setAttribute(name, new THREE.BufferAttribute(a, size, norm));
    put('position', p, 3); put('normal', nr, 4, true); put('uv', uv, 2, true); put('skinIndex', si, 4); put('skinWeight', sw, 4, true); put('aEye', eye, 4, true);
    at += n * 24; g.setIndex(new THREE.BufferAttribute(new Uint16Array(buf.slice(at, at + ni * 2)), 1)); at = at + ni * 2 + 3 & ~3; return g;
  });
}
export async function loadZombies() {
  for (const kind in KINDS) ready[kind] = await Promise.all(KINDS[kind].map(async f => ({ geo: shapes(f), map: await picture(f.map, true), nrm: await picture(f.nrm) })));
  while (skins.length < 44) skins.push(material());   // one per zombie slot, made now: three.js takes a random number for each new material, and in play those belong to the simulation
}
/** Detail levels per look for horde.js, or null when this kind keeps its code-built body. */
export const zombieGeo = kind => ready[kind]?.map(b => b.geo) ?? null;

const SHIRT = [0xffffff, 0xc4ccd2, 0xd6c9a8, 0xa9b39a, 0xb89c8e, 0x8d99a8, 0xb5a7a0], PANTS = [0xffffff, 0xb0b4c0, 0xc8b48e, 0x8c8a80, 0xa08c78];
function material() {
  const m = patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, normalScale: new THREE.Vector2(1, -1), side: THREE.DoubleSide }), {}), base = m.onBeforeCompile;
  const u = m.userData.u = { uStump: { value: 0 }, uShirt: { value: new THREE.Color() }, uPants: { value: new THREE.Color() }, uSkinT: { value: new THREE.Color() }, uSeed: { value: 0 }, uBlood: { value: .3 }, uNeck: { value: new THREE.Vector2() }, uLift: { value: 1 }, uGlow: { value: 0 }, uFar: { value: 0 } };
  m.onBeforeCompile = (s, r) => {
    base(s, r); s.uniforms.uRimC = U.uRimC; Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aEye; varying vec4 vZ;\n#ifdef CORPSE\nattribute vec3 aB;\n#endif').replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef CORPSE\n vZ = vec4(aB, aEye.x);\n#else\n vZ = vec4(position, aEye.x);\n#endif');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vZ; uniform sampler2D uNoise; uniform vec3 uShirt, uPants, uSkinT, uRimC; uniform vec2 uNeck; uniform float uStump, uSeed, uBlood, uWet, uLift, uGlow, uFar; float zWet = 0.;')
      .replace('#include <map_fragment>', `{
        vec3 c = texture2D(map, vMapUv).rgb; float what = texture2D(normalMap, vMapUv).b, sh = smoothstep(.25,.45,what)*(1.-smoothstep(.6,.8,what)), pa = smoothstep(.75,.95,what);
        float red = smoothstep(.62,.86, 1.-max(c.g,c.b)/max(c.r,.004)); c *= mix(mix(mix(uSkinT, uShirt, sh), uPants, pa), vec3(1.), max(red, vZ.w));
        // this one's own stains, on top of the painted ones
        vec3 q = vZ.xyz+uSeed*vec3(.37,.71,.53); vec4 a = texture2D(uNoise, vec2(q.x+q.z*.7,q.y*.6)*1.1), b = texture2D(uNoise, vec2(q.x*1.2-q.z,q.y*.45)*4.3);
        float f = (a.a*.6+b.r*.4)*(1.-vZ.w); c *= mix(.62,1.12,smoothstep(.25,.62,a.g*.6+b.b*.4)); float st = smoothstep(.80-uBlood*.18, .90-uBlood*.18, f); c = mix(c, vec3(.030,.0055,.0040)*(.6+b.g), st*.85);
        zWet = max(red*.9, st*.6);
        if (uStump > .5) { float t = smoothstep(.13,.06,length(vZ.xyz-vec3(0.,1.55+uNeck.x,uNeck.y)))+smoothstep(1.50,1.53,vZ.y-uNeck.x); t = clamp(t*(.7+b.r*.6),0.,1.); c = mix(c, vec3(.050,.0045,.0035)*(.45+1.1*b.g), t); zWet = max(zWet,t); }
        c *= 1.-uWet*.22; diffuseColor.rgb = c; }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(.86, .70, zWet); roughnessFactor = mix(roughnessFactor, .09, vZ.w); roughnessFactor *= 1.-.45*uWet;')
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;', 'vec3 mapN = vec3( texture2D( normalMap, vNormalMapUv ).xy * 2.0 - 1.0, 0. ); mapN.z = sqrt( max( .06, 1. - dot( mapN.xy, mapN.xy ) ) );'))
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        { float nv = 1.-abs(dot(normal, geometryViewDir));
          reflectedLight.indirectDiffuse *= 4.0; reflectedLight.indirectDiffuse += uRimC*2.0*pow(nv,2.8)*uLift*npAmbient()*smoothstep(-.3,.6,normal.y+.3)*(1.-vZ.w);
          // never a black cut-out at arm's length: the little light there is, gathered from the viewer's side
          reflectedLight.indirectDiffuse += material.diffuseColor*(uRimC*1.6+.012)*(1.-.6*nv)*(uLift+uFar*smoothstep(3.,9.,length(vViewPosition)))*smoothstep(8.*uLift+uFar*6.,1.5,length(vViewPosition));
          // the eye adapts to a torch at arm's length: strong light rolls off, so skin keeps its colour
          float dl = dot(reflectedLight.directDiffuse, vec3(.4,.5,.1))/max(dot(material.diffuseColor, vec3(.4,.5,.1)), .004); reflectedLight.directDiffuse /= 1.+dl*.62; float ds = max(reflectedLight.directSpecular.r, reflectedLight.directSpecular.g); reflectedLight.directSpecular *= mix(mix(.20,.15,zWet),.7,vZ.w)/(1.+ds*9.);   // cloth soaked in old blood, not lacquer

          if (uStump < .5) reflectedLight.directSpecular += vZ.w*uGlow*(1.+smoothstep(3.,12.,length(vViewPosition))*4.)*vec3(.62,.80,.66);   // the stalker's eyes, faint even in the dark
          #if NUM_SPOT_LIGHTS > 0
          if (vZ.w > .5 && uStump < .5) { // dead eyes give a little of the torch back, only toward the torch
            IncidentLight tl; getSpotLightInfo(spotLights[0], geometryPosition, tl); float co = max(dot(tl.direction, geometryViewDir), 0.), fc = smoothstep(.35,.9,dot(normal, geometryViewDir)); vec3 E = tl.color*pow(co,70.)*fc*(.012+.045*min(length(vViewPosition),14.)); reflectedLight.directSpecular += E/(1.+max(E.r,E.g)*.75)*vec3(.95,.92,.70); }
          #endif
        }`);
  };
  m.customProgramCacheKey = () => 'zombie'; return m;
}
const LIFT = { shambler: 1, runner: 1.35, brute: 1.15, stalker: 1.9 };
function wear(m, b, L, type, D) {
  const u = m.userData.u, n = Math.floor(L.seed * 97); m.map = b.map; m.normalMap = b.nrm; u.uShirt.value.set(SHIRT[n % SHIRT.length]); u.uPants.value.set(PANTS[(n >> 3) % PANTS.length]); u.uSkinT.value.setRGB(.80 + L.k * .2, .80 + L.k * .2, .78 + (n % 11) * .02); u.uSeed.value = L.seed; u.uBlood.value = L.blood;
  u.uNeck.value.set(D.hip + .08 + D.torso + D.neck - 1.56, type === 'brute' ? -.05 : 0); u.uLift.value = LIFT[type]; u.uGlow.value = type === 'stalker' ? .05 : 0; u.uFar.value = type === 'stalker' ? 11 : 0;   // outside the torch he must still read as a body, not a hole
}
/** Dresses a zombie slot in its realistic body. False: this kind keeps the code-built one. */
export function dressZombie(mesh, z) {
  const set = ready[z.type]; if (!set) { if (z.oldSkin) mesh.material = z.oldSkin; return false; }
  z.oldSkin ??= mesh.material; const m = mesh.material = z.newSkin ??= skins.pop() ?? material(), L = z.look;
  L.pick ??= Math.floor(L.seed * 613); L.v = L.pick % set.length;   // which person: from its own seed, so the simulation's random numbers stay as they were
  wear(m, set[L.v], L, z.type, z.rig.D); return true;
}
/** The same people lying dead in the street: baked shapes (dread.js) that keep their standing places in aB for the stains. */
export function corpseMaterial(d, D) {
  const m = material(); m.defines = { ...m.defines, CORPSE: '' }; m.customProgramCacheKey = () => 'zombie-corpse';
  wear(m, ready.shambler[d.v || 0], { seed: d.seed, k: .7, blood: (d.blood ?? .5) * .6 }, 'shambler', D); m.userData.u.uLift.value = .5; return m;
}
