import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import PIECES from './camp/index.js';
import { loadPeople } from './camp/people.js';
import { loadZombies } from './camp/zombie-body.js';
import { U, patch } from './materials.js';

/* Loads the camp pieces (docs/CAMPKIT.md). Only the look: collisions and positions stay in shelter.js.
   Sun, moon, torch, fog and rain stay live. From Blender come soft shadow (red) and two lamp layers, warm (green)
   and UV (blue), whose strength follows the game's own lamp values (U.uStn: x = UV, 0 without power; y = warm). */
const loaded = new Map();
const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
export const campHas = name => loaded.has(name);

export async function loadCampKit() {
  if (new URLSearchParams(location.search).get('camp') === 'old') return;   // the code-built camp, to compare
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  await loadPeople(loader); await loadZombies();
  await Promise.all(PIECES.map(async p => {
    const file = await loader.parseAsync(bytes(p.glb).buffer, '');
    const image = await createImageBitmap(new Blob([bytes(p.light)]), { colorSpaceConversion: 'none' });
    const light = new THREE.Texture(image); light.flipY = false; light.channel = 1; light.needsUpdate = true;
    const k = { value: new THREE.Vector2(p.warm ?? 1, p.uv ?? 1) }, done = new Set();
    file.scene.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = true; o.matrixAutoUpdate = false; o.updateMatrix();
      const m = o.material;
      if (m.name.endsWith('glass')) { o.visible = false; return; }
      if (m.transmission > 0) m.transmission = 0;                              // would draw the whole street a second time
      if (m.name.startsWith('lamp_')) {                                       // glowing glass and tubes
        const uv = m.name.startsWith('lamp_uv'); m.userData.glow ??= m.emissiveIntensity;
        o.castShadow = false; o.onBeforeRender = () => { m.emissiveIntensity = m.userData.glow * (uv ? U.uStn.value.x * 1.4 : .6 + U.uStn.value.y); };
      }
      if (done.has(m)) return; done.add(m);
      if (/^(ground|dirt)/.test(m.name)) m.color.multiplyScalar(m.name === 'ground_patch' ? .65 : .5);   // keeps the yard as dark as the night needs; the repair patches stay faint
      for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) t.anisotropy = 8;
      m.aoMap = light;
      patch(m, { NP_BAKE: '', NP_W: '', ...(m.name.startsWith('ground') ? { NP_GROUND: '' } : {}) });
      const base = m.onBeforeCompile;
      m.onBeforeCompile = (s, r) => {
        base(s, r); s.uniforms.uStn = U.uStn; s.uniforms.uBakeK = k;
        s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec2 uBakeK;').replace('#include <aomap_fragment>', `#include <aomap_fragment>
          { vec3 bk = texture2D(aoMap, vAoMapUv).rgb; bk.gb *= bk.gb; reflectedLight.indirectDiffuse += material.diffuseColor * (bk.g * uStn.y * uBakeK.x * vec3(1.0,.62,.28) + bk.b * uStn.x * uBakeK.y * vec3(.62,.55,1.0)); }`);
      };
      m.customProgramCacheKey = () => 'camp' + (m.name.startsWith('ground') ? 'g' : '');
    });
    loaded.set(p.name, file.scene);
  }));
}
/** Puts a piece into the world. Its vertices are already in world metres. */
export function campAdd(scene, name) { const g = loaded.get(name); if (g) { g.updateMatrixWorld(true); scene.add(g); } return !!g; }
