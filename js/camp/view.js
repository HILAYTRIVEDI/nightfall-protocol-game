import * as THREE from 'three';
import { U, patch } from '../materials.js';
import data from './view-data.js';

/* Realistic first-person hands, jacket sleeves and weapons (made by tools/viewmodel.mjs), used by js/weapons.js.
   Only the look: holds, sway, recoil, reload and swing stay in ViewModel. `?camp=old` keeps the code-built ones.
   Everything is ready before the game starts, so nothing pops in. */
const old = typeof location !== 'undefined' && new URLSearchParams(location.search).get('camp') === 'old';
const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
const pictures = {}, body = old ? null : bytes(data.body).buffer;

async function picture(b64, colour) {
  const t = new THREE.Texture(await createImageBitmap(new Blob([bytes(b64)], { type: 'image/webp' }), { colorSpaceConversion: 'none' }));
  t.flipY = false; t.anisotropy = 8; t.needsUpdate = true; if (colour) t.colorSpace = THREE.SRGBColorSpace; return t;
}
if (!old) await Promise.all(Object.entries(data.maps).map(async ([k, m]) => { const [map, nrm, orm] = await Promise.all([picture(m.col, true), picture(m.nrm), picture(m.orm)]); pictures[k] = { map, nrm, orm }; }));

/** One vertex: 3 x int16 place (1/32000 m), spare, int8 normal and contact shade, 2 x uint16 picture place. */
function shape(name) {
  const [at, n, ni] = data.index.parts[name], I = new Int16Array(body, at, n * 8), B = new Int8Array(body, at, n * 16), T = new Uint16Array(body, at, n * 8);
  const p = new Float32Array(n * 3), nr = new Float32Array(n * 3), uv = new Float32Array(n * 2), c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) { p[i * 3 + k] = I[i * 8 + k] / 32000; nr[i * 3 + k] = B[i * 16 + 8 + k] / 127; c[i * 3 + k] = B[i * 16 + 11] / 127; } uv[i * 2] = T[i * 8 + 6] / 65535; uv[i * 2 + 1] = T[i * 8 + 7] / 65535; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nr, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(body.slice(at + n * 16, at + n * 16 + ni * 2)), 1)); return g;
}
/** kind: 'arms' | 'gun'. The vertex colour is contact shade between hand and weapon, not paint. third: the same gun in the third-person body's hands. */
function material(set, kind, third) {
  const t = pictures[set], m = patch(new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.nrm, roughnessMap: t.orm, roughness: 1, metalness: kind === 'gun' ? 1 : 0, vertexColors: true, side: THREE.DoubleSide, ...(third ? { transparent: true, depthWrite: true } : {}) }), { NP_VM: '', NP_ORM: '' }), base = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    base(s, r); s.uniforms.uRimC = U.uRimC;
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uRimC; uniform float uWet; float vmShade = 1.;')
      .replace('#include <color_fragment>', `vmShade = vColor.r; diffuseColor.rgb *= mix(.45, 1., vmShade)*(1.-.18*uWet);`)
      .replace('#include <lights_physical_fragment>', `${kind === 'gun' ? 'vec3 vmBase = diffuseColor.rgb; metalnessFactor *= .82;' : 'if (vMapUv.x < .5) diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(.35,.5,.15))), diffuseColor.rgb, .68)*.95; vec3 vmBase = diffuseColor.rgb;'} roughnessFactor = max(roughnessFactor*(1.-.25*uWet), .16);\n#include <lights_physical_fragment>`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        { float nv = 1.-abs(dot(normal, geometryViewDir)), up = .35+.65*clamp(normal.y*.55+normal.z*.5+.1, 0., 1.);
          // the eye adapts to what is held right in front of it: a floor of light by night, and torch glare that rolls off
          reflectedLight.indirectDiffuse += vmBase*(uVM*${kind === 'gun' ? '1.5' : '1.1'}+uRimC*1.1+.010)*up*vmShade;
          reflectedLight.indirectDiffuse += uRimC*${kind === 'gun' ? '.10' : '.06'}*pow(nv, 3.)*vmShade;
          float dl = dot(reflectedLight.directDiffuse, vec3(.4,.5,.1))/max(dot(vmBase, vec3(.4,.5,.1)), .004); reflectedLight.directDiffuse /= 1.+dl*.45;
          float ds = max(reflectedLight.directSpecular.r, reflectedLight.directSpecular.g); reflectedLight.directSpecular *= ${kind === 'gun' ? '1./(1.+ds*1.1)' : '.55/(1.+ds*5.)'}*mix(.3, 1., vmShade); reflectedLight.indirectSpecular *= vmShade;${kind === 'gun' ? ' reflectedLight.directSpecular *= mix(.35, 1., metalnessFactor); reflectedLight.indirectSpecular *= mix(.5, 1., metalnessFactor);' : ''} }`);
  };
  m.customProgramCacheKey = () => 'view' + kind + (third ? '3' : ''); return m;
}
const mats = {}, matOf = (set, kind, third) => mats[set + (third ? 3 : '')] ??= material(set, kind, third);
/** Weapon shapes for js/weapons.js: the same names as the code-built parts. Registers their materials in M under userData.mt (and 'p_' + mt for third person). */
export function realGuns(M) {
  if (old) return null; const out = {};
  for (const g of ['pistol', 'shotgun', 'pipe']) { out[g] = {}; M['real_' + g] ??= matOf(g, 'gun'); M['p_real_' + g] ??= matOf(g, 'gun', true); }
  for (const k in data.index.parts) { const [g, part] = k.split('/'); if (!out[g] || part === 'shell') continue; const s = shape(k); s.userData.mt = 'real_' + g; out[g][part] = s; }
  return out;
}
/** First-person arms: { mat, geo(name), wrist(name) }, and the shell that goes into the magazine. */
export const realArms = () => old ? null : { mat: matOf('arms', 'arms'), geo: shape, wrist: k => new THREE.Vector3(...data.index.wrists[k]) };
