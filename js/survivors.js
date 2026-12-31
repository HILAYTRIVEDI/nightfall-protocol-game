import { makePerson } from './camp/people.js';
import * as THREE from 'three';
import { POSTS } from './posts.js';
import { buildSurvivor } from './bodies.js';
import { PI, TAU, V3, _v1, _v4, angDiff, clamp, damp, lerp } from './core.js';
import { bodyMat, M } from './materials.js';
import { Physics } from './physics.js';
import { Rig, armIK } from './rig.js';
import { gunParts } from './weapons.js';

/* ============================================================================
   SURVIVORS — Kowalski, Dr. Reyes, and Tessa (safe-zone shelter NPCs)
   Positions come live from POSTS (js/posts.js). Zero extra real lights.
   Built through the exact same SDF + fNets + BodyMesh + bodyMat pipeline as
   the player and zombies: real sculpted garments with thickness, folds, hems,
   collars, lapels, seams, hair/beard volume, articulated 5-finger hands, and
   honest PBR lighting with no fake ambient lift or glowing rim.
   Lanterns are supplied by shelter.js — no duplicate lanterns here.
   ========================================================================== */

function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function toTex(c, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4; t.needsUpdate = true; return t;
}

/* ---- smudged triage ledger page texture ---- */
function makeLedgerTex() {
  const S = 256, [c, g] = makeCanvas(S, S);
  g.fillStyle = '#c4b89a'; g.fillRect(0, 0, S, S);
  const eg = g.createRadialGradient(128, 128, 60, 128, 128, 185);
  eg.addColorStop(0, 'rgba(0,0,0,0)'); eg.addColorStop(1, 'rgba(54,38,22,0.52)');
  g.fillStyle = eg; g.fillRect(0, 0, S, S);
  g.strokeStyle = 'rgba(65,78,86,0.36)'; g.lineWidth = 1;
  for (let y = 26; y < S - 10; y += 16) { g.beginPath(); g.moveTo(12, y); g.lineTo(S - 12, y); g.stroke(); }
  g.strokeStyle = 'rgba(130,48,44,0.45)'; g.beginPath(); g.moveTo(48, 10); g.lineTo(48, S - 10); g.stroke();
  g.fillStyle = '#262320'; g.font = 'bold 12px monospace'; g.fillText('TRIAGE INTAKE - D4', 56, 22);
  g.font = '10px monospace';
  ['14  D. Halvorsen   OUT', '15  R. Soto        WAIT', '16  M. M. (7)      [?]', '17  T. Alvarez     ->N', '18  J. Kowalski    GATE'].forEach((t, i) => g.fillText(t, 16, 42 + i * 34));
  const sm = g.createRadialGradient(124, 108, 4, 124, 108, 36);
  sm.addColorStop(0, 'rgba(72,22,16,0.72)'); sm.addColorStop(0.6, 'rgba(60,40,28,0.34)'); sm.addColorStop(1, 'rgba(60,40,28,0)');
  g.fillStyle = sm; g.beginPath(); g.ellipse(124, 108, 44, 16, -0.08, 0, TAU); g.fill();
  return toTex(c, true);
}

/* ---- character definitions (STORY_BIBLE.md) — linear-range sRGB hex colors fed directly into bodyMat('npc') ---- */
const DEFS = [
  {
    id: 'arms', name: 'Kowalski', role: 'Armorer', dlg: 'traderArms', speakerKey: 'KOWALSKI',
    seed: 1.7, scale: 1.03, baseSlouch: 0.035, hipShift: 0.022,
    pal: {
      skin: 0x8a6c58, t1: 0x454e38, t2: 0x2e322c, hair: 0x5c544a,
      inner: 0x34382c, boot: 0x2c2016, gear: 0x56503c, glove: 0x26211c,
      cap: 0x30362b, trim: 0x3b4232, lip: 0x6e433a, iris: 0x465a52,
      grey: 0.44, beard: 0.85, age: 0.82, dirt: 0.78, stain: 0.0, fem: 0.0, blood: 0.08,
    },
  },
  {
    id: 'med', name: 'Dr. Reyes', role: 'Medic', dlg: 'traderMed', speakerKey: 'DR. REYES',
    seed: 4.3, scale: 0.97, baseSlouch: 0.095, hipShift: -0.020,
    pal: {
      skin: 0x7d6350, t1: 0x958d7c, t2: 0x2b4a54, hair: 0x48423b,
      inner: 0x29525c, boot: 0x241f1a, gear: 0x564e3f, glove: 0x305d72,
      cap: 0x333432, trim: 0x827b6b, lip: 0x6a4138, iris: 0x3e2d1e,
      grey: 0.46, beard: 0.34, age: 0.84, dirt: 0.62, stain: 0.66, fem: 0.0, blood: 0.14,
    },
  },
  {
    id: 'gear', name: 'Tessa', role: 'Quartermaster', dlg: 'traderGear', speakerKey: 'TESSA',
    seed: 7.9, scale: 0.92, baseSlouch: 0.022, hipShift: 0.026,
    pal: {
      skin: 0x9a7b68, t1: 0x6a3e28, t2: 0x283240, hair: 0x43352a,
      inner: 0x27292d, boot: 0x362418, gear: 0x4a473d, glove: 0x8f674e,
      cap: 0x2c2b29, trim: 0x8c7058, lip: 0x8f5148, iris: 0x445e38,
      grey: 0.10, beard: 0.0, age: 0.20, dirt: 0.66, stain: 0.0, fem: 1.0, blood: 0.03,
    },
  },
];

function applyPalette(bm, def, geo) {
  const u = bm.userData.u, p = def.pal;
  u.uSeed.value = def.seed;
  u.uSkin.value.set(p.skin);
  u.uT1.value.set(p.t1);
  u.uT2.value.set(p.t2);
  u.uHair.value.set(p.hair);
  u.uInner.value.set(p.inner);
  u.uBoot.value.set(p.boot);
  u.uGear.value.set(p.gear);
  u.uGlove.value.set(p.glove);
  u.uCap.value.set(p.cap);
  u.uTrim.value.set(p.trim);
  u.uLip.value.set(p.lip);
  u.uIris.value.set(p.iris);
  u.uGrey.value = p.grey;
  u.uBeard.value = p.beard;
  u.uAge.value = p.age;
  u.uDirt.value = p.dirt;
  u.uStain.value = p.stain;
  u.uFem.value = p.fem;
  u.uBlood.value = p.blood;
  u.uTear.value = 0;
  if (geo.userData.eyeC) u.uEC.value.copy(geo.userData.eyeC);
  u.uHS.value = geo.userData.hs || 1.0;
}

function buildOneSurvivor(def, groundY, sharedParts) {
  const rig = new Rig('player');
  const geo = buildSurvivor(def.id, 0);
  const bm = bodyMat('npc');
  applyPalette(bm, def, geo);

  const sm = new THREE.SkinnedMesh(geo, bm);
  sm.bindMode = 'detached';
  sm.bind(rig.skeleton(), new THREE.Matrix4());
  sm.matrixAutoUpdate = false;
  sm.frustumCulled = false;
  sm.castShadow = sm.receiveShadow = true;

  // Grounding: measure exact lowest foot vertex in bind pose so soles sit flush on groundY
  const pos = geo.attributes.position;
  let minY = 99;
  for (let i = 0; i < pos.count; i++) if (pos.getY(i) < minY) minY = pos.getY(i);
  const footOffset = minY < 0.5 && minY > -0.2 ? -minY : 0;

  rig.root.position.set(def.x, groundY + footOffset * def.scale, def.z);
  rig.root.rotation.set(0, def.yaw, 0);
  rig.root.scale.setScalar(def.scale);
  rig.head.position.y -= def.id === 'arms' ? .012 : .020;      // shorter, more natural necks
  const hs = def.id === 'gear' ? [1.0, .93, .98] : [1, 1, 1];
  rig.rest(); rig.head.scale.set(...hs);
  rig.root.updateMatrixWorld(true);

  const darkMat = new THREE.MeshStandardMaterial({ color: 0x22201d, roughness: 0.78, metalness: 0.16 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x565450, roughness: 0.36, metalness: 0.80 });

  // Subtle transparent lenses for Dr. Reyes's thin wire glasses so sculpted eyes stay visible behind them
  if (def.id === 'med') {
    const lensM = new THREE.MeshBasicMaterial({ color: 0x1a262c, transparent: true, opacity: 0.14, depthWrite: false });
    for (const s of [-1, 1]) {
      const ln = new THREE.Mesh(new THREE.CircleGeometry(0.0185, 18), lensM);
      ln.scale.set(1.20, 0.82, 1);
      ln.position.set(s * 0.0335, 0.1185, -0.100);
      ln.rotation.y = PI + s * -0.08;
      rig.head.add(ln);
    }
  }

  // Subtle headlamp lens glow on Tessa (emissive chip only, no real light)
  let lampLens = null;
  if (def.id === 'gear') {
    lampLens = new THREE.Mesh(new THREE.CircleGeometry(0.0082, 12), new THREE.MeshBasicMaterial({ color: 0xc2ab82 }));
    lampLens.position.set(0, 0.202, -0.1055);
    lampLens.rotation.set(0.10, PI, 0);
    rig.head.add(lampLens);
  }

  /* ---- Held Role Props (reusing high-detail game weapon geometry for Kowalski!) ---- */
  let propObj = null;
  if (def.id === 'arms') {
    const sg = new THREE.Group();
    const parts = sharedParts.shotgun;
    for (const k in parts) {
      const mtName = parts[k].userData.mt;
      const m = new THREE.Mesh(parts[k], M[mtName] || metalMat);
      m.castShadow = m.receiveShadow = true;
      sg.add(m);
    }
    rig.torso.add(sg);
    propObj = sg;
  } else if (def.id === 'med') {
    const lg = new THREE.Group();
    const cover = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.012, 0.18), new THREE.MeshStandardMaterial({ color: 0x3b2a1d, roughness: 0.82 }));
    cover.castShadow = cover.receiveShadow = true;
    lg.add(cover);
    const clip = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.018, 0.022), metalMat);
    clip.position.set(0, 0.010, -0.074);
    lg.add(clip);
    const pages = new THREE.Mesh(new THREE.BoxGeometry(0.214, 0.010, 0.165), new THREE.MeshStandardMaterial({ map: makeLedgerTex(), roughness: 0.90 }));
    pages.position.y = 0.008;
    lg.add(pages);
    rig.torso.add(lg);
    const pen = new THREE.Mesh(new THREE.CylinderGeometry(0.0038, 0.0032, 0.125, 6).rotateX(PI / 2), darkMat);
    pen.position.set(0, -0.048, -0.036);
    rig.hdR.add(pen);
    propObj = lg;
  } else {
    const rd = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.140, 0.036), darkMat);
    body.castShadow = body.receiveShadow = true;
    rd.add(body);
    const grille = new THREE.Mesh(new THREE.BoxGeometry(0.050, 0.052, 0.004), new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.92 }));
    grille.position.set(0, 0.022, -0.018);
    rd.add(grille);
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.0048, 0.175, 6), darkMat);
    ant.position.set(0.020, 0.155, 0);
    rd.add(ant);
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.018, 8), metalMat);
    knob.position.set(-0.016, 0.078, 0);
    rd.add(knob);
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.008, 0.004), new THREE.MeshBasicMaterial({ color: 0xffaa38 }));
    led.position.set(-0.016, -0.006, -0.019);
    rd.add(led);
    rig.torso.add(rd);
    rd.userData.led = led;
    propObj = rd;
  }

  return {
    id: def.id, name: def.name, role: def.role, dlg: def.dlg, speakerKey: def.speakerKey,
    p: new V3(def.x, groundY + 1.25 * def.scale, def.z),
    baseYaw: def.yaw, curYaw: def.yaw, headYaw: 0, headPitch: 0,
    tier: 0, phase: (def.seed * 0.73) % TAU,
    slouch: def.baseSlouch, hipShift: def.hipShift, scale: def.scale, groundY, footOffset,
    rig, sm, torso: rig.torso, propObj, lampLens,
    hR: new V3(), hL: new V3(),
    col: Physics.add(def.x, def.z, 0.30, 0.30, def.yaw, groundY, groundY + 1.78 * def.scale, { mat: 'cloth', nonav: 1, see: 1 }),
  };
}

class Survivors {
  constructor(scene, G) {
    this.scene = scene; this.G = G; this.time = 0; this.list = [];
    this.group = new THREE.Group(); scene.add(this.group);
    this.build();
  }
  build() {
    const sharedParts = gunParts();
    for (const base of DEFS) {
      const post = POSTS[base.id];
      if (!post) continue;
      const groundY = Physics.support(post.x, post.z, 0.25, 1.0, 0.5);
      const s = buildOneSurvivor({ ...base, x: post.x, z: post.z, yaw: post.yaw }, groundY, sharedParts);
      this.group.add(s.sm); this.group.add(s.rig.root);
      s.person = makePerson(base.id);                       // the camp kit's realistic person, if there is one
      if (s.person) { s.person.group.position.set(post.x, groundY, post.z); this.group.add(s.person.group); s.sm.visible = s.rig.root.visible = false; }
      this.list.push(s);
    }
  }
  reset() {
    for (const s of this.list) { s.tier = 0; s.curYaw = s.baseYaw; s.headYaw = 0; s.headPitch = 0; }
  }
  update(dt) {
    if (!dt) return;
    const t = (this.time += dt), G = this.G, P = G.player;
    const night = G.phase === 'night' || G.phase === 'dusk';
    const powerLow = G.power < 22, powerOff = G.power <= 0;
    const alert = powerOff ? 1 : powerLow ? 0.72 : night ? 0.42 : 0;
    const dlg = G.dialogue && G.dialogue.cur;

    const cam = G.cam, fw = cam.getWorldDirection(this.fwd || (this.fwd = new V3()));
    for (const s of this.list) {
      // Not drawn or animated when far away, or well behind the camera and too far to throw a visible shadow.
      const cx = s.p.x - cam.position.x, cz = s.p.z - cam.position.z, cd = Math.hypot(cx, cz), seen = cd < 60 && (cd < 9 || (cx * fw.x + cz * fw.z) / cd > -.1);
      s.sm.visible = s.rig.root.visible = seen && !s.person; if (s.person) s.person.group.visible = seen; if (!seen) continue;
      const R = s.rig, D = R.D, ph = s.phase;
      const bRate = lerp(1.45, 2.30, alert);
      const breath = Math.sin(t * bRate + ph);
      const sway = Math.sin(t * 0.42 + ph * 1.7);
      const shift = Math.sin(t * 0.24 + ph * 2.3);

      const dx = P.pos.x - s.p.x, dz = P.pos.z - s.p.z, dist = Math.hypot(dx, dz);
      const toPlayerYaw = Math.atan2(-dx, -dz);
      const talking = !!(dlg && dlg.speaker && dlg.speaker.startsWith(s.speakerKey));

      const wantBodyYaw = (dist < 5.6 || talking) ? toPlayerYaw : s.baseYaw + Math.sin(t * 0.14 + ph) * 0.04;
      const bodyDiff = angDiff(s.curYaw, wantBodyYaw);
      s.curYaw += clamp(bodyDiff, -(talking ? 2.6 : 1.7) * dt, (talking ? 2.6 : 1.7) * dt);
      R.root.rotation.y = s.curYaw;

      let wantHY = 0, wantHP = -0.04;
      if (dist < 9.5 || talking) {
        wantHY = clamp(angDiff(s.curYaw, toPlayerYaw), -0.82, 0.82);
        wantHP = clamp(Math.atan2(P.eye.y - (s.groundY + 1.56 * s.scale), Math.max(dist, 0.6)), -0.34, 0.26);
      } else {
        wantHY = Math.sin(t * lerp(0.32, 0.72, alert) + ph * 2.1) * lerp(0.18, 0.42, alert);
        wantHP = lerp(-0.07, -0.02, alert) + breath * 0.012;
      }
      const talkNod = talking ? Math.sin(t * 4.4 + ph) * 0.045 + Math.sin(t * 8.1) * 0.018 : 0;
      const talkHand = talking ? (0.5 + 0.5 * Math.sin(t * 3.1 + ph)) : 0;

      s.headYaw = damp(s.headYaw, wantHY, 5.5, dt);
      s.headPitch = damp(s.headPitch, wantHP + talkNod, 6.0, dt);
      if (s.person) { s.person.update(dt, s.curYaw, s.headYaw, s.headPitch, talking); continue; }

      // Natural contrapposto standing pose: weight shifted onto one leg, relaxed opposite knee, slight counter-tilt!
      const wt = s.hipShift + shift * 0.009;
      const loadR = wt > 0;
      R.hips.position.set(wt, D.hip - 0.016 - alert * 0.026 - Math.abs(wt) * 0.24 + breath * 0.0025, 0);
      R.hips.rotation.set(-0.02, sway * 0.022 + (loadR ? -0.06 : 0.06), -wt * 1.65);

      const bend = alert * 0.10, step = Math.sin(t * 8.2 + ph) * clamp(Math.abs(bodyDiff) * 0.45, 0, 0.10);
      const lKnee = loadR ? 0.22 : 0.05, rKnee = loadR ? 0.05 : 0.22;
      R.thL.rotation.set(bend + lKnee * 0.6 + Math.max(0, step), 0.11, -0.03 + wt * 0.4);
      R.shL.rotation.set(-bend * 1.8 - lKnee - Math.max(0, step) * 0.5, 0, 0);
      R.ftL.rotation.set(bend * 0.8 + lKnee * 0.4, 0, 0);
      R.thR.rotation.set(bend + rKnee * 0.6 + Math.max(0, -step), -0.11, 0.03 + wt * 0.4);
      R.shR.rotation.set(-bend * 1.8 - rKnee - Math.max(0, -step) * 0.5, 0, 0);
      R.ftR.rotation.set(bend * 0.8 + rKnee * 0.4, 0, 0);

      // Counter-balance torso tilt + natural slouch (Dr. Reyes stoops slightly more)
      const hunch = s.slouch + alert * (s.id === 'arms' ? 0.05 : 0.11);
      R.torso.rotation.set(hunch + breath * 0.016, s.headYaw * 0.18 + sway * 0.016 + (loadR ? 0.05 : -0.05), wt * 1.15, 'YXZ');
      R.head.rotation.set(s.headPitch - hunch * 0.50, s.headYaw * 0.82, Math.sin(t * 0.56 + ph) * 0.018 - wt * 0.4);

      // Role poses with both hands physically gripping the held object
      const hR = s.hR, hL = s.hL;
      if (s.id === 'arms') {
        const ready = alert * 0.11, check = Math.max(0, Math.sin(t * 0.40 + ph)) * (1 - alert * 0.6) * 0.024;
        // Gun held across body low-ready: right hand on grip/wrist, left hand under ribbed wood forend
        hR.set(0.11, 0.19 + ready + talkHand * 0.025, -0.22 - ready * 0.35);
        hL.set(-0.12, 0.23 + ready * 1.05 + check, -0.34 - ready * 0.35);
        s.propObj.position.copy(hR);
        _v1.copy(hR).multiplyScalar(2).sub(hL);
        s.propObj.lookAt(s.propObj.parent.localToWorld(_v1));
        s.propObj.rotateZ(0.08);
        // Align right hand slightly behind trigger guard & left hand snugly beneath wooden pump
        _v1.set(0, -0.018, -0.33).applyQuaternion(s.propObj.quaternion).add(s.propObj.position);
        hL.copy(_v1);
        hR.add(_v1.set(0.012, -0.022, 0.028).applyQuaternion(s.propObj.quaternion));
      } else if (s.id === 'med') {
        const write = Math.sin(t * 2.4 + ph) * 0.022 * (1 - alert), hold = alert * 0.07;
        hL.set(-0.085, 0.23 + hold, -0.30 + hold * 0.35);
        hR.set(0.055 + write, 0.265 + hold + talkHand * 0.075, -0.305 + talkHand * 0.025);
        s.propObj.position.set(hL.x + 0.085, hL.y + 0.025, hL.z - 0.02);
        s.propObj.rotation.set(0.56 - hold * 0.38, -0.18, -0.09);
      } else {
        const listen = dist < 4.5 ? 0 : Math.pow(Math.max(0, Math.sin(t * 0.36 + ph)), 3) * (1 - alert * 0.3);
        const tune = Math.sin(t * 3.0 + ph) * 0.018;
        hL.set(-0.08, 0.26 + listen * 0.20 + alert * 0.06, -0.295 + listen * 0.07);
        hR.set(0.032 + talkHand * 0.08, 0.315 + tune + talkHand * 0.045, -0.305);
        s.propObj.position.set(hL.x + 0.028, hL.y + 0.022, hL.z - 0.018);
        s.propObj.rotation.set(0.24 + listen * 0.18, 0.20, 0.12);
        if (s.propObj.userData.led) {
          const on = powerOff ? Math.sin(t * 14) > 0.2 : Math.sin(t * 3.5 + ph) > -0.35;
          s.propObj.userData.led.material.color.setHex(on ? (powerOff ? 0xff4422 : 0xffaa38) : 0x221608);
        }
      }
      armIK(R.uaR, R.faR, D.ua, D.fa, hR, _v4.set(0.40, -0.86, 0.30));
      armIK(R.uaL, R.faL, D.ua, D.fa, hL, _v4.set(-0.40, -0.86, 0.30));
      R.hdL.rotation.set(0, 0, 0); R.hdR.rotation.set(0, 0, 0);
      R.fgL.rotation.z = s.id === 'med' ? 0.58 : 0.85;
      R.fgR.rotation.z = s.id === 'med' ? -0.82 : -0.78;
      R.root.updateMatrixWorld(true);

      if (s.lampLens) {
        const dim = powerOff ? 0.18 : night ? 1.0 : 0.35;
        s.lampLens.material.color.setRGB(0.78 * dim, 0.68 * dim, 0.50 * dim);
      }
    }
  }
}

export { Survivors };
