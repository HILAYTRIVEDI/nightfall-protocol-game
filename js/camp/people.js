/*! The people are from Microsoft Rocketbox. This notice must stay in the game.
MIT License

Copyright (c) 2020 Microsoft

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { patch } from '../materials.js';
import kowalski from './people-kowalski.js';
import reyes from './people-reyes.js';
import tessa from './people-tessa.js';

/* Realistic survivors. The game's own survivor code still decides where each one stands, turns and looks;
   this only draws the person. The key is the survivor's id in js/posts.js. */
const WHO = { arms: kowalski, med: reyes, gear: tessa };
const GRIME = { med: 0xbeb4a0 };   // dulls clothes that are too clean for the camp (Reyes's white coat)
const files = new Map();

export async function loadPeople(loader) {
  await Promise.all(Object.entries(WHO).map(async ([id, p]) => {
    files.set(id, await loader.parseAsync(Uint8Array.from(atob(p.glb), c => c.charCodeAt(0)).buffer, ''));
  }));
}

const UP = new THREE.Vector3(0, 1, 0), right = new THREE.Vector3(), q = new THREE.Quaternion(), tilt = new THREE.Quaternion(), qp = new THREE.Quaternion();

// Blinks have their own random numbers, so the people never change what happens in the game
let seed = 7;
const own = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// Dirt and sweat painted over a copy of a skin or clothes picture (own random numbers)
const dirtied = new Map();
function grimy(map, strength) {
  if (dirtied.has(map)) return dirtied.get(map);
  const img = map.image, c = document.createElement('canvas'), w = c.width = img.width, h = c.height = img.height, g = c.getContext('2d');
  let s = 11; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  g.drawImage(img, 0, 0);
  g.globalCompositeOperation = 'multiply';
  for (let i = 0; i < 260; i++) {
    const x = r() * w, y = r() * h, rad = (.008 + r() * r() * .07) * w, a = (.15 + r() * .4) * strength, v = g.createRadialGradient(x, y, 0, x, y, rad);
    v.addColorStop(0, `rgba(82,62,40,${a})`); v.addColorStop(1, 'rgba(82,62,40,0)'); g.fillStyle = v; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  const t = map.clone(); t.source = new THREE.Source(c); t.needsUpdate = true; dirtied.set(map, t); return t;
}

// A radio operator's headset: band, two ear cups and a boom microphone
function headset() {
  const set = new THREE.Group(), dark = new THREE.MeshStandardMaterial({ color: 0x17191a, roughness: .55, metalness: .3 }), pad = new THREE.MeshStandardMaterial({ color: 0x2b2c28, roughness: .9 });
  const add = (geo, m, x, y, z, rx = 0, ry = 0, rz = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.castShadow = true; patch(m, {}); set.add(o); };
  add(new THREE.TorusGeometry(.096, .008, 6, 24, Math.PI).scale(1, 1.55, 1), dark, 0, 0, -.008);
  for (const s of [-1, 1]) { add(new THREE.CylinderGeometry(.034, .034, .026, 16), dark, s * .096, -.008, 0, 0, 0, Math.PI / 2); add(new THREE.TorusGeometry(.028, .009, 6, 16), pad, s * .082, -.008, 0, 0, Math.PI / 2, 0); }
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(.104, -.012, .008), new THREE.Vector3(.12, -.085, .09), new THREE.Vector3(.035, -.092, .112));
  add(new THREE.TubeGeometry(curve, 16, .0042, 6), dark, 0, 0, 0);
  add(new THREE.SphereGeometry(.012, 10, 8), pad, .035, -.092, .112);
  return set;
}

export function makePerson(id) {
  const file = files.get(id); if (!file) return null;
  const group = new THREE.Group(), body = clone(file.scene), mix = new THREE.AnimationMixer(body), faces = [];
  group.add(body);
  let head = null, neck = null;
  body.traverse(o => {
    if (/Head$/.test(o.name)) head = o; if (/Neck$/.test(o.name)) neck = o;
    if (!o.isMesh) return;
    o.frustumCulled = false; o.castShadow = o.receiveShadow = true;
    const m = o.material; if (m.transparent) { m.transparent = false; m.alphaTest = .4; m.side = THREE.DoubleSide; }   // hair, lashes
    for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) t.anisotropy = 4;
    if (GRIME[id] && /_body$/.test(m.name)) m.color.set(GRIME[id]);
    patch(m, {});
    if (o.morphTargetDictionary) faces.push(o);
  });
  if (id === 'gear') {
    body.traverse(o => { if (o.isMesh && /_(body|head)$/.test(o.material.name) && o.material.map) o.material.map = grimy(o.material.map, /_head$/.test(o.material.name) ? .5 : 1); });
  }
  const act = Object.fromEntries(file.animations.map(a => [a.name, mix.clipAction(a)]));
  let now = 'idle', blink = 2, mouth = 0, time = 0;
  act.idle.play(); mix.update(0);
  if (id === 'gear' && head) { group.updateMatrixWorld(true); const set = headset(), at = head.getWorldPosition(new THREE.Vector3()); set.position.set(at.x, at.y + .075, at.z + .012); group.add(set); set.updateMatrixWorld(true); head.attach(set); }
  const face = (word, v) => { for (const o of faces) for (const k in o.morphTargetDictionary) if (k.includes(word)) o.morphTargetInfluences[o.morphTargetDictionary[k]] = v; };
  const bend = (bone, yaw, pitch) => {      // turn a bone about the world's up axis and the person's own sideways axis
    bone.parent.getWorldQuaternion(qp); q.setFromAxisAngle(UP, yaw); tilt.setFromAxisAngle(right, pitch).multiply(q);
    bone.quaternion.premultiply(q.copy(qp).invert().multiply(tilt).multiply(qp)); bone.updateMatrixWorld(true);
  };
  return {
    group,
    /** yaw: the game's facing (it looks along -z at 0, the model along +z). headYaw / headPitch: the game's head turn. */
    update(dt, yaw, headYaw, headPitch, talking) {
      group.rotation.y = yaw + Math.PI; time += dt;
      const next = talking && act.talk ? 'talk' : 'idle';
      if (next !== now) { act[next].reset().fadeIn(.35).play(); act[now].fadeOut(.35); now = next; }
      mix.update(dt); group.updateMatrixWorld(true);
      if (head && neck) { right.set(Math.cos(group.rotation.y + headYaw), 0, -Math.sin(group.rotation.y + headYaw)); bend(neck, headYaw * .45, -headPitch * .4); bend(head, headYaw * .45, -headPitch * .5); }
      blink -= dt; if (blink < -.16) blink = 1.5 + own() * 4;
      face('EyeBlink', blink < 0 ? Math.sin(-blink / .16 * Math.PI) : 0);
      mouth += ((talking ? .1 + .32 * Math.abs(Math.sin(time * 9.7) * Math.sin(time * 3.3 + 1)) : 0) - mouth) * (1 - Math.exp(-dt * 22));
      face('JawOpen', mouth);
    },
  };
}
