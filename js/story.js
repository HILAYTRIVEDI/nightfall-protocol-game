import * as THREE from 'three';
import { Atmosphere, CYCLE } from './atmosphere.js';
import { $, PI, V3, clamp, fmt, lerp, rand, sstep } from './core.js';
import { BoxG, CylG, merge } from './geometry.js';
import { HALF } from './materials.js';
import { Nav } from './nav.js';
import { Physics } from './physics.js';
import { SAFE, inSafe } from './world.js';

/* ============================================================================
   STORY — leads, clues, the journal, checkpoints and the two endings.
   19 days. Four radio pieces. One call, after dark, from day 14 on.
   ========================================================================== */
const LAST_DAY = 19, CALL_DAY = 14, SIGNAL_TIME = 100, SAVE = new URLSearchParams(location.search).has('test') ? 'nightfall.run.test' : 'nightfall.run';

/** Four families behind locked doors, on the walls of real buildings. yaw: the way the door faces. */
const HOUSES = [
  { id: 'halpern', who: 'Mr. Halpern', sign: ['HOUSE 12', 'HALPERN'], x: 12.5, z: 49.44, yaw: PI, need: 'battery', needTxt: 'a battery charge (25%)', reward: 'id_halpern', dlg: 'houseHalpern' },
  { id: 'nora', who: 'Nora & Tomas', sign: ['APT 2B', 'NORA + TOMAS'], x: -8.84, z: -27.6, yaw: PI / 2, need: 'med', needTxt: '1 medkit', reward: 'fuse', dlg: 'houseNora' },
  { id: 'alvarez', who: 'Mrs. Alvarez', sign: ['BAKERY', 'ALVAREZ'], x: 52.5, z: -8.64, yaw: 0, need: 'scrap', needTxt: '2 scrap', reward: 'freq', dlg: 'houseAlvarez' },
  { id: 'sato', who: 'Cpl. Sato', sign: ['GATEHOUSE', 'CPL. SATO'], x: -12, z: -49.54, yaw: 0, need: 'flare', needTxt: '1 flare', reward: 'code', dlg: 'houseSato' },
];
const PIECES = { fuse: ['Relay fuse', 'Nora & Tomas'], booster: ['Antenna booster', 'Tessa'], freq: ['Outside frequency', 'Mrs. Alvarez'], code: ['Clearance code', 'Cpl. Sato'] };

/** Everything that can go in the journal. `at`: small paper clues lying in the shelter. */
const CLUES = {
  photo: { t: 'Family photo', b: 'Elena and Maya, last summer. On the back, in Maya’s writing: “If we get lost I will draw you stars.”', at: [22.3, .488, 25.16, -.2] },
  gatelog: { t: 'Kowalski’s gate log', b: '04:00. Gate welded shut. Below it, crossed out: “Dr. Vance took a group north before the weld. I never reported it.”', at: [18.78, .918, 14.62, .25] },
  ledger: { t: 'Dr. Reyes’ ledger', b: '“M. M., age 7. Scraped knee. Left with her mother and Dr. Vance.” The ink is smudged. The last word is not: ALIVE.', at: [29.5, .892, 24.0, .14] },
  star1: { t: 'Maya’s star, by the fire', b: 'Yellow crayon, as high as her hand. She waited here. She always draws one where it’s safe.' },
  star2: { t: 'Maya’s star, by the bus', b: 'They got off the bus before it was overrun. She had time to draw this.' },
  star3: { t: 'Maya’s star, at the triage camp', b: 'She came through the camp. The star is steady. She wasn’t running.' },
  star4: { t: 'Maya’s star, at the north wall', b: 'The last one. It points at the drain tunnel, not at the gate. They got out.' },
  ribbon: { t: 'Yellow ribbon', b: 'Maya’s. Caught on the triage fence and pulled loose in a hurry. There’s no blood on it.' },
  log1: { t: 'Tape: Elena’s note', b: 'Elena took Maya north. She told her I was right behind them.' },
  log2: { t: 'Tape: Dr. Vance', b: 'They wait for the lights to fail. Vance led the children north that night.' },
  log3: { t: 'Bus 409 passenger list', b: 'Elena Mercer. Maya Mercer. Crossed out by hand. Somebody got them off this bus.' },
  log4: { t: 'Tape: the barricade', b: 'They held it with their hands so the mothers could get through.' },
  log5: { t: 'Tape: the gate', b: 'Welded at four in the morning, with people still knocking.' },
};
const STARS = [[4.9, -15.2, .5, 'star2'], [-13.2, 16.2, 1.2, 'star3'], [-2.6, -40.6, .2, 'star4']];
const RIBBON = [-9.93, .98, 13.6];

/** The trail. A lead opens when the one before it is finished, or on its day, whichever is first. */
const LEADS = [
  { id: 'board', day: 1, t: 'Read the notice board', h: 'It’s by the shelter door, across from the fire.', at: null, done: S => S.board },
  { id: 'halpern', day: 1, t: 'Mr. Halpern, House 12', h: 'The old mailman sees everything. South of the shelter, across the road. Look for the lantern by his door. He needs a battery charge.', house: 1 },
  { id: 'ribbon', day: 2, t: 'The triage fence', h: 'Halpern saw Elena and Maya run for the triage camp. That’s the park straight across the avenue from our gate. Search along the fence.', at: [RIBBON[0], RIBBON[2]], done: S => S.has('ribbon') },
  { id: 'bus', day: 3, t: 'Evac Bus 409', h: 'Their bus never got out. It’s stuck across the avenue, north of our gate. The passenger list is on the ground beside it.', at: [3.4, -18.5], done: S => S.has('log3') },
  { id: 'nora', day: 4, t: 'Nora & Tomas, Apt 2B', h: 'A brother and sister, on the avenue just past the bus, west side. Tomas has a fever. Bring a medkit. They have the relay fuse.', house: 1 },
  { id: 'booster', day: 6, t: 'Tessa’s antenna booster', h: 'Tessa has one put away, here in the shelter. She wants 3 zombie parts for it.', at: [16, 25.9], done: S => S.G.radioParts.has('booster') },
  { id: 'alvarez', day: 7, t: 'Mrs. Alvarez, the bakery', h: 'North-east of the shelter. Take the cross street east; her door faces the road. She wants 2 scrap to fix her shutter. She wrote down the real frequency.', house: 1 },
  { id: 'sato', day: 10, t: 'Cpl. Sato, the gatehouse', h: 'The far north end of the avenue, left of the welded barricade. He wants 1 flare. He has the clearance code.', house: 1 },
];

/* ---------------------------------------------------------------- props --- */
function canvasTex(w, h, f) { const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }
const glowTex = () => canvasTex(128, 128, g => { const d = g.createImageData(128, 128); for (let i = 0; i < 16384; i++) { const r = Math.hypot(i % 128 - 63.5, (i >> 7) - 63.5) / 63.5, k = r < 1 ? Math.pow(1 - r, 2.6) : 0; d.data.set([255 * k, 176 * k, 96 * k, 255], i * 4); } g.putImageData(d, 0, 0); });
const signTex = ([a, b]) => canvasTex(512, 192, (g, w, h) => { g.fillStyle = '#cbbf9f'; g.fillRect(0, 0, w, h); g.strokeStyle = '#4a3a28'; g.lineWidth = 10; g.strokeRect(9, 9, w - 18, h - 18); g.textAlign = 'center'; g.fillStyle = '#241c14'; g.font = '700 84px Oswald, "Arial Narrow", sans-serif'; g.fillText(a, w / 2, 98); g.font = '600 46px Oswald, "Arial Narrow", sans-serif'; g.fillText(b, w / 2, 156); g.globalCompositeOperation = 'multiply'; for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(92,66,40,${.05 + Math.random() * .12})`; g.beginPath(); g.ellipse(Math.random() * w, Math.random() * h, 4 + Math.random() * 42, 3 + Math.random() * 14, Math.random() * 3, 0, 7); g.fill(); } });
/** A child's five-pointed star, drawn in one line and scribbled in. */
const starTex = () => canvasTex(256, 256, g => {
  const P = i => { const a = -PI / 2 + i * PI * 4 / 5; return [128 + Math.cos(a) * 104, 134 + Math.sin(a) * 104]; }; g.lineCap = g.lineJoin = 'round';
  g.save(); g.beginPath(); for (let i = 0; i < 5; i++) g[i ? 'lineTo' : 'moveTo'](...P(i)); g.closePath(); g.clip(); g.strokeStyle = 'rgba(246,205,70,.72)'; g.lineWidth = 7; for (let i = -10; i < 34; i++) { g.beginPath(); g.moveTo(i * 11, 262); g.lineTo(i * 11 + 74 + (i % 3) * 5, -6); g.stroke(); } g.restore();
  g.strokeStyle = '#ffd84f'; for (const [w, o] of [[12, 0], [6, 4]]) { g.lineWidth = w; g.beginPath(); for (let i = 0; i <= 5; i++) { const [x, y] = P(i % 5); g[i ? 'lineTo' : 'moveTo'](x + o * (i % 2 ? 1 : -1), y + o); } g.stroke(); }
});

class Story {
  constructor(scene, G) {
    this.G = G; this.scene = scene; this.group = new THREE.Group(); scene.add(this.group); this.mem = null; this.known = new Set(); this.board = false; this.final = null; this.won = false; this.noteT = 0; this.glints = [];
    const W = G.world, wood = this.wood = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: .9 }), glowM = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.12, .48), fog: true });
    this.halo = new THREE.SpriteMaterial({ map: glowTex(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false, opacity: .62 });
    const put = (parent, geo, mat, x, y, z, ry = 0, shadow = false) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = shadow; m.receiveShadow = shadow; parent.add(m); return m; };
    const lantern = (g, x, y, z, k = 1) => { put(g, merge([[CylG(.075, .085, .03, 8), 0, 0, 0, 0, 0, 0, 0x2a2622], [CylG(.05, .08, .05, 8), 0, .21, 0, 0, 0, 0, 0x2a2622], [BoxG(.012, .18, .012), .062, .1, 0, 0, 0, 0, 0x2a2622], [BoxG(.012, .18, .012), -.062, .1, 0, 0, 0, 0, 0x2a2622]]), wood, x, y, z); put(g, CylG(.048, .052, .15, 8), glowM, x, y + .1, z); const s = new THREE.Sprite(this.halo); s.position.set(x, y + .1, z + .06); s.scale.setScalar(1.7 * k); g.add(s); };

    // ---- the four doors
    const F = 0x4d3a2a, D1 = 0x33443f, D2 = 0x2a3834, PL = 0x7d6549, IR = 0x3a3a38;
    W.houses = HOUSES.map(H => {
      const y = Physics.support(H.x + Math.sin(H.yaw) * .6, H.z + Math.cos(H.yaw) * .6, .2, 1, .5), g = new THREE.Group(); g.position.set(H.x, y, H.z); g.rotation.y = H.yaw;
      const p = [[BoxG(.16, 2.42, .2), -.64, 1.21, .04, 0, 0, 0, F], [BoxG(.16, 2.42, .2), .64, 1.21, .04, 0, 0, 0, F], [BoxG(1.62, .2, .26), 0, 2.46, .06, 0, 0, 0, F], [BoxG(1.5, .1, .5), 0, .05, .2, 0, 0, 0, 0x6d6a62], [BoxG(1.14, 2.3, .06), 0, 1.22, .0, 0, 0, 0, D1]];
      for (const px of [-.27, .27]) for (const [py, ph] of [[.5, .62], [1.95, .5]]) p.push([BoxG(.42, ph, .03), px, py, .04, 0, 0, 0, D2]);
      p.push([BoxG(1.52, .17, .05), .02, 1.08, .13, 0, 0, .09, PL], [BoxG(1.46, .16, .05), -.03, .74, .14, 0, 0, -.07, 0x6c563f], [CylG(.035, .035, .07, 8), .42, 1.3, .09, PI / 2, 0, 0, 0x9a8a5a]);
      for (let i = 0; i < 9; i++) p.push([BoxG(.055, .035, .02), -.44 + i * .11, 1.31 - Math.sin(i / 8 * PI) * .07, .11, i % 2 ? PI / 2 : 0, 0, 0, IR]);
      put(g, merge(p), wood, 0, 0, 0, 0, true);
      const slit = put(g, BoxG(.52, .075, .02), glowM, 0, 1.58, .045), sill = put(g, BoxG(1.0, .035, .03), glowM, 0, .115, .05);
      const sg = put(g, new THREE.PlaneGeometry(1.24, .465), new THREE.MeshStandardMaterial({ map: signTex(H.sign), roughness: .85, emissive: 0xffffff, emissiveMap: null, emissiveIntensity: 0 }), 0, 2.8, .12); sg.material.emissiveMap = sg.material.map; sg.material.emissiveIntensity = .34;
      put(g, BoxG(.3, .03, .03), wood, 1.0, 2.16, .12); lantern(g, 1.08, 1.86, .2, 1.25); this.group.add(g);
      return { ...H, title: H.who, p: new V3(H.x + Math.sin(H.yaw) * .1, y + 1.2, H.z + Math.cos(H.yaw) * .1), g, candle: slit, sill, done: false, knock: 3 };
    });

    // ---- Maya's stars, the ribbon, and three papers in the shelter
    const star = new THREE.MeshBasicMaterial({ map: starTex(), transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: true, polygonOffset: true, polygonOffsetFactor: -2 }); W.clues = [];
    const clue = (id, x, y, z, dlg, label) => { const c = { id, title: label, p: new V3(x, y, z), dlg, seen: false }; W.clues.push(c); this.glint(c, x, y, z); return c; };
    { const m = put(this.group, new THREE.PlaneGeometry(.31, .31), star, 18.94, .945, 23.235, 1.25 + PI); m.rotation.order = 'YXZ'; m.rotation.x = .14; clue('star1', 18.92, .95, 23.235, 'clueStar', 'the yellow crayon star'); }
    for (const [x, z, yaw, id] of STARS) {
      const y = Physics.support(x, z, .3, 1, .5), g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = yaw; const s = .62, c = [[BoxG(s, s, s), 0, s / 2, 0, 0, 0, 0, 0x5f4c38]]; for (const e of [-1, 1]) for (const f of [-1, 1]) c.push([BoxG(.07, s + .02, .07), e * .29, s / 2, f * .29, 0, 0, 0, 0x7c664b]); for (const h of [.05, .57]) for (const e of [-1, 1]) c.push([BoxG(s, .07, .03), 0, h, e * .315, 0, 0, 0, 0x7c664b], [BoxG(.03, .07, s), e * .315, h, 0, 0, 0, 0, 0x7c664b]);
      put(g, merge(c), wood, 0, 0, 0, 0, true); put(g, new THREE.PlaneGeometry(.44, .44), star, 0, .31, .318); put(g, new THREE.PlaneGeometry(.44, .44), star, 0, .31, -.318, PI); lantern(g, .14, s + .015, 0, .95); this.group.add(g);
      Physics.add(x, z, .32, .32, yaw, y, y + s, { mat: 'wood', nonav: 1 }); clue(id, x, y + .45, z, 'clueStar', 'the yellow crayon star');
    }
    { const y = Physics.support(-9.6, RIBBON[2], .15, .2, .3), m = new THREE.MeshStandardMaterial({ color: 0xf0c238, roughness: .7, side: THREE.DoubleSide, emissive: 0x5a4408 }), g = new THREE.Group(); g.position.set(RIBBON[0], y + RIBBON[1], RIBBON[2]); g.rotation.y = PI / 2; for (const s of [-1, 1]) { const l = new THREE.Mesh(new THREE.TorusGeometry(.062, .02, 5, 14).scale(1.25, .8, .5), m); l.position.set(s * .072, .01, .03); l.rotation.z = s * .35; g.add(l); const t = new THREE.Mesh(BoxG(.036, .26, .008), m); t.position.set(s * .045, -.15, .035); t.rotation.z = s * .22; g.add(t); } g.add(new THREE.Mesh(BoxG(.05, .05, .05), m)); this.group.add(g); clue('ribbon', RIBBON[0], y + RIBBON[1], RIBBON[2], 'clueRibbon', 'the yellow ribbon'); }
    const paper = canvasTex(128, 96, g => { g.fillStyle = '#d9cdae'; g.fillRect(0, 0, 128, 96); g.fillStyle = '#4b4236'; for (let i = 0; i < 7; i++) g.fillRect(12, 14 + i * 11, 60 + (i * 37) % 44, 3); }), photo = canvasTex(128, 96, g => { g.fillStyle = '#e6dcc4'; g.fillRect(0, 0, 128, 96); g.fillStyle = '#7f9a9c'; g.fillRect(9, 9, 110, 70); g.fillStyle = '#6f7f4e'; g.fillRect(9, 56, 110, 23); for (const [x, h, c, k] of [[50, 34, '#8a4a3c', '#4a3322'], [80, 24, '#d9b84a', '#5a3d26']]) { g.fillStyle = c; g.fillRect(x - 8, 79 - h, 16, h); g.fillStyle = '#d3a283'; g.beginPath(); g.arc(x, 74 - h, 7, 0, 7); g.fill(); g.fillStyle = k; g.beginPath(); g.arc(x, 71 - h, 7.5, PI, 0); g.fill(); } });
    for (const id of ['photo', 'gatelog', 'ledger']) { const [x, y, z, r] = CLUES[id].at, m = put(this.group, new THREE.PlaneGeometry(.26, .195).rotateX(-PI / 2), new THREE.MeshStandardMaterial({ map: id === 'photo' ? photo : paper, roughness: .8, side: THREE.DoubleSide }), x, y + .15, z, r); m.receiveShadow = true; clue(id, x, y + .18, z, null, { photo: 'the family photo', gatelog: 'Kowalski’s gate log', ledger: 'Dr. Reyes’ ledger' }[id]); }
    for (const l of W.logs) this.glint(l, l.p.x, l.p.y + .08, l.p.z);
    this.boardAt = new V3(27.5, 1.5, 19.75); this.relayAt = new V3(13.95, 1.15, 27.2);
    this.lamps = ['fuse', 'booster', 'freq', 'code'].map((k, i) => { const m = put(this.group, BoxG(.035, .035, .02), new THREE.MeshBasicMaterial({ color: 0x3a0d08, fog: true }), 13.72 + i * .075, 1.235, 27.19); return { k, m }; });
    { const c = document.createElement('canvas'); c.width = 512; c.height = 84; this.dayTex = new THREE.CanvasTexture(c); this.dayTex.colorSpace = THREE.SRGBColorSpace; const m = put(this.group, new THREE.PlaneGeometry(1.3, .213), new THREE.MeshStandardMaterial({ map: this.dayTex, roughness: .85, emissive: 0xffffff, emissiveMap: this.dayTex, emissiveIntensity: .25 }), 27.55, 1.815, 19.645); m.name = 'day'; }
    this.bindUi();
  }
  paintDay(d) { if (this.dayShown === d) return; this.dayShown = d; const c = this.dayTex.image, g = c.getContext('2d'); g.fillStyle = '#cdbf9b'; g.fillRect(0, 0, 512, 84); g.fillStyle = '#7d1f14'; g.font = '700 60px Oswald, "Arial Narrow", sans-serif'; g.textAlign = 'center'; g.fillText(`DAY ${d} OF ${LAST_DAY}`, 256, 64); this.dayTex.needsUpdate = true; }
  /** A small warm twinkle that only shows close by, and only until the clue is read. */
  glint(o, x, y, z) { const s = new THREE.Sprite(this.halo.clone()); s.material.opacity = 0; s.position.set(x, y + .1, z); s.scale.setScalar(.5); s.visible = false; this.group.add(s); this.glints.push({ o, s }); }

  /* ---------------------------------------------------------- the trail --- */
  has(id) { return this.known.has(id); }
  learn(id, quiet) { if (this.known.has(id) || !CLUES[id]) return; this.known.add(id); if (!quiet) { this.note(CLUES[id].t, CLUES[id].b); this.G.hud.say(`Clue ${this.known.size} of ${Object.keys(CLUES).length}. Journal: J`, 'w'); } }
  isDone(L) { return L.house ? !!this.G.world.houses.find(h => h.id === L.id).done : L.done(this); }
  leadAt(L) { if (L.house) { const h = HOUSES.find(q => q.id === L.id); return [h.x, h.z]; } return L.at; }
  open() { const d = this.G.dayNo, out = []; let chain = true; for (const L of LEADS) { const dn = this.isDone(L); if (chain || d >= L.day) out.push({ L, done: dn }); chain = chain && dn; } return out; }
  current() { return this.open().filter(o => !o.done).map(o => o.L); }
  goal() {
    const G = this.G, c = this.current()[0]; if (this.final) return ''; if (G.radioParts.size < 4) { if (c) return c.t; return 'Find the missing radio pieces'; } return G.dayNo < CALL_DAY ? `The radio is ready. Survive until day ${CALL_DAY}` : G.phase === 'day' ? 'Make the call after dark, from Tessa’s radio' : 'Make the call from Tessa’s radio';
  }
  piece(k) { const G = this.G; G.radioParts.add(k); G.hud.say(`Radio piece ${G.radioParts.size} of 4: ${PIECES[k][0]}`, 'w'); if (G.radioParts.size === 4) G.hud.banner('THE RADIO IS COMPLETE', G.dayNo < CALL_DAY ? `The army only opens the live channel in the last week. Survive until day ${CALL_DAY}.` : 'Call after dark, from Tessa’s radio in the shelter.', 7, 'u'); }
  /** Things in the shelter you can use. */
  interact(test) {
    const G = this.G, n = G.radioParts.size;
    test(this.boardAt, 2.4, () => ({ o: this.boardAt, text: 'Read the notice board', go: () => { this.board = true; this.openJournal(); } }), true);
    if (this.final) return; const left = CYCLE.day + CYCLE.dusk + CYCLE.night - G.time, dark = G.phase === 'dusk' || G.phase === 'night', no = text => ({ o: this.relayAt, text, no: 1 });
    test(this.relayAt, 2.2, () => n < 4 ? no(`Radio: ${n} of 4 pieces. The journal (J) says where to look`) : G.dayNo < CALL_DAY ? no(`Radio ready. The army listens from day ${CALL_DAY}`) : !dark ? no('Radio ready. The signal only carries after dark') : left < SIGNAL_TIME + 6 ? no('Too close to sunrise. Call tomorrow night') : { o: this.relayAt, text: 'Make the call. Every zombie will hear it', hold: 1.6, start: () => G.audio.generator(), go: () => this.startCall() }, true);
  }

  /* ------------------------------------------------- the last night ------ */
  startCall() {
    const G = this.G; this.save('call'); this.final = { sig: 0, wave: 5, n: 0, warn: 0 }; G.power = Math.max(G.power, 60); G.hud.banner('CHANNEL 04 IS OPEN', 'Keep the generator running until the signal locks.', 6, 'u'); G.audio.sting(); G.audio.siren(new V3(SAFE.x, 16, SAFE.z)); $('#signal').classList.add('on');
  }
  updateCall(dt) {
    const G = this.G, F = this.final, g = G.world.gen.p; let bite = 0;
    for (const z of G.horde.pool) if (z.alive && z.active && Math.hypot(z.pos.x - g.x, z.pos.z - g.z) < 3) bite++;
    G.power = Math.max(0, G.power - dt * (.82 + Math.min(4, bite) * .5)); if (bite && (F.warn -= dt) <= 0) { F.warn = 9; G.hud.say('They are tearing at the generator', 'r'); G.audio.clang(g); }
    if (G.power > 0) F.sig = Math.min(100, F.sig + dt * 100 / SIGNAL_TIME);
    if ((F.wave -= dt) <= 0 && F.sig < 92) { F.wave = 21; F.n++; G.lastNoise = { p: g.clone(), t: G.runTime }; G.director.horde(7 + F.n * 2); }
    const s = $('#signal'); s.classList.toggle('dead', G.power <= 0); s.querySelector('b').textContent = G.power > 0 ? `${Math.floor(F.sig)}%` : 'NO POWER'; s.querySelector('i').style.transform = `scaleX(${F.sig / 100})`;
    if (F.sig >= 100) this.win(); else if (G.phase === 'dawn') { this.final = null; s.classList.remove('on'); if (G.nightNo >= LAST_DAY) return; G.hud.banner('THE SIGNAL DIED', 'You can call again tonight.', 6, 'r'); }
  }

  /* ---------------------------------------------------------- endings ----- */
  cine(on) { $('#hud').classList.toggle('cine', on); $('#signal').classList.remove('on'); }
  win() {
    const G = this.G; this.won = true; this.final = null; G.state = 'ENDING'; this.t = 0; G.power = 100; this.cine(true); G.input.clear(); G.input.release(); this.view = G.wantTps; G.wantTps = true; G.camT = 1; G.dialogue.queue.length = 0; G.voice.stop(); G.dialogue.cur = null; G.dialogue.el.classList.remove('on'); G.dialogue.seen.delete('ending');
    G.director.wave.length = 0; G.fear.reset(); G.hud.banner('SOMEBODY ANSWERED', '', 5, 'u'); G.audio.dawn(); this.fromT = G.time; this.toT = CYCLE.day + CYCLE.dusk + CYCLE.night + 13; this.spoke = false; const P = G.player; P.health = 100; P.pos.set(16.6, P.pos.y, 28.0); P.pos.y = Physics.support(16.6, 28.0, .25, 1, .5); P.vel.set(0, 0, 0); P.yaw = PI * .75; P.pitch = .12; P.lightOn = false; this.jets = 0;
  }
  /** The camera leaves David by the radio mast and climbs while the sun comes up. */
  updateEnding(raw) {
    const G = this.G, H = G.horde, P = G.player; this.t += raw; const t = this.t; G.simTime += raw; G.time = lerp(this.fromT, this.toT, sstep(3, 30, t)); G.phase = Atmosphere.phase(G.time); G.rainWant = 0;
    if ((this.kill = (this.kill || 0) - raw) <= 0) { this.kill = .16; const z = H.pool.find(z => z.active && z.alive); if (z) z.hurt(H, 9999, { burn: 1 }); }
    if (t > 2.6 && !this.spoke) { this.spoke = true; G.dialogue.once('ending', true); } if (t > 19 && !this.jets) { this.jets = 1; G.audio.jet(1); }
    H.update(raw, false); G.simFx(raw); P.vel.set(0, 0, 0); P.animate(raw); G.dialogue.update(raw); G.hud.update(raw);
    const k = sstep(0, 34, t), a = lerp(.55, 1.22, k), r = lerp(4.2, 11.5, k), c = G.cam; c.position.set(16 + Math.sin(a) * r, lerp(1.75, 5.4, k * k), 27.5 + Math.cos(a) * r * .8 - k * 5); c.up.set(0, 1, 0); c.lookAt(lerp(16.6, 11.5, k), lerp(1.5, 3.3, k), lerp(28, 24.2, k)); $('#sun').style.opacity = (sstep(12, 30, t)).toFixed(3); if (Math.abs(c.fov - 52) > .1) { c.fov = G.fov = 52; c.updateProjectionMatrix(); } c.updateMatrixWorld(true); G.atmo.flash.intensity = 0; G.atmo.bounce.intensity = 0; G.vm.root.visible = false; P.rig.root.visible = true; P.body.visible = true;
    if ((this.spoke && t > 9 && !G.dialogue.cur && !G.dialogue.queue.length && t > 30) || t > 75) this.finish('won');
  }
  purge() {
    const G = this.G; G.state = 'PURGE'; this.t = 0; this.final = null; this.cine(true); G.input.clear(); G.input.release(); G.dialogue.queue.length = 0; G.voice.stop(); G.dialogue.cur = null; G.dialogue.el.classList.remove('on'); G.hud.banner('DAWN · DAY 20', 'Nobody answered. The planes are here.', 6, 'r'); G.audio.siren(new V3(SAFE.x, 16, SAFE.z)); G.audio.jet(-1); this.boom = 3.4;
  }
  updatePurge(raw) {
    const G = this.G, P = G.player; this.t += raw; const t = this.t, w = $('#white'); G.simTime += raw; G.horde.update(raw * .5, false); G.simFx(raw); P.vel.multiplyScalar(.9); P.pitch = lerp(P.pitch, .30, 1 - Math.exp(-raw * 1.1)); if ((this.boom -= raw) <= 0 && t < 9.2) { this.boom = Math.max(.35, 1.5 - t * .13); G.audio.blast(t < 7 ? .5 : 1); G.shake(.35 + t * .06); this.flash = 1; } this.flash = Math.max(0, (this.flash || 0) - raw * 2.2);
    G.updateCamera(raw); if (G.camT > 0) P.animate(raw); G.hud.update(raw); w.style.opacity = clamp(this.flash * .55 + sstep(2, 9, t) * .3 + sstep(8.4, 9.8, t)).toFixed(3); if (t > 11.2) this.finish('purged');
  }
  finish(id) {
    const G = this.G; G.state = id === 'won' ? 'WON' : 'PURGED'; G.input.release(); this.cine(false); G.dialogue.el.classList.remove('on'); G.voice.stop(); const F = Object.keys(PIECES).filter(k => !G.radioParts.has(k)), helped = G.world.houses.filter(h => h.done).length, n = this.known.size, T = Object.keys(CLUES).length;
    if (id === 'won') { this.wipe(); $('#w-day').textContent = G.dayNo; $('#w-help').textContent = `${helped} / 4`; $('#w-clues').textContent = `${n} / ${T}`; $('#w-kills').textContent = G.kills; $('#w-time').textContent = fmt(G.runTime); $('#w-line').textContent = n === T ? 'Elena and Maya are waiting on the other side of the wall. You found every star she left you.' : n >= 8 ? 'Elena and Maya are waiting on the other side of the wall. You followed the stars.' : 'Elena and Maya are waiting on the other side of the wall. Some of Maya’s stars are still out there.'; }
    else { $('#p-miss').textContent = F.length ? `Still missing: ${F.map(k => `${PIECES[k][0].toLowerCase()} (${PIECES[k][1]})`).join(', ')}.` : 'The radio was ready. The call never got through.'; this.labels(); }
    G.show(id); $('#white').style.opacity = 0; (id === 'won' ? $('#w-new') : $('#p-last')).focus();
  }

  /* ------------------------------------------------------- checkpoints --- */
  store() { if (this.mem) return this.mem; try { this.mem = JSON.parse(localStorage.getItem(SAVE)) || {}; } catch (e) { this.mem = {}; } if (this.mem.v !== 1) this.mem = { v: 1 }; return this.mem; }
  write() { try { localStorage.setItem(SAVE, JSON.stringify(this.mem)); } catch (e) { /* storage blocked: checkpoints last for this tab */ } }
  wipe() { this.mem = { v: 1 }; this.write(); }
  snap(kind) {
    const G = this.G, P = G.player, W = G.world, ids = (a, k) => a.map((o, i) => o[k] ? i : -1).filter(i => i >= 0);
    return { kind, day: G.dayNo, night: G.nightNo, nights: G.nights, time: G.time, power: G.power, kills: G.kills, heads: G.heads, run: G.runTime, radio: [...G.radioParts], P: { health: P.health, battery: P.battery, med: P.med, flare: P.flare, scrap: P.scrap, parts: P.parts, dmgMul: P.dmgMul, mag: { ...P.mag }, res: { ...P.res }, weapon: P.weapon }, tier: G.survivors.list.map(s => s.tier), houses: W.houses.filter(h => h.done).map(h => h.id), clues: [...this.known], logs: ids(W.logs, 'read'), crates: ids(W.crates, 'opened'), pickups: ids(W.pickups || [], 'taken'), said: [...G.dialogue.seen], board: this.board };
  }
  save(kind = 'morning') { const S = this.store(), s = this.snap(kind); S.last = s; if (kind === 'morning' && (s.day === CALL_DAY || (s.day < CALL_DAY))) S.week = s; this.write(); }
  load(s) {
    const G = this.G, P = G.player, W = G.world; G.dayNo = s.day; G.nightNo = s.night; G.nights = s.nights; G.time = s.time; G.phase = Atmosphere.phase(s.time); G.power = Math.max(45, s.power); G.kills = s.kills; G.heads = s.heads; G.runTime = s.run; G.radioParts = new Set(s.radio); Object.assign(P, s.P, { mag: { ...s.P.mag }, res: { ...s.P.res }, health: Math.max(70, s.P.health), battery: Math.max(40, s.P.battery) });
    G.survivors.list.forEach((q, i) => { q.tier = s.tier[i] || 0; }); for (const h of W.houses) h.done = s.houses.includes(h.id); this.known = new Set(s.clues); for (const c of W.clues) c.seen = this.known.has(c.id); for (const i of s.logs) if (W.logs[i]) { W.logs[i].read = true; if (W.logs[i].led) W.logs[i].led.visible = false; } for (const i of s.crates) if (W.crates[i]) { W.crates[i].opened = true; W.crates[i].led.visible = false; } for (const i of s.pickups) if (W.pickups[i]) { W.pickups[i].taken = true; W.pickups[i].mesh.visible = false; } G.dialogue.seen = new Set(s.said); this.board = s.board;
  }
  reset() { if (this.view !== undefined) { this.G.wantTps = this.view; this.G.camT = this.view ? 1 : 0; this.view = undefined; } this.known.clear(); this.board = false; this.final = null; this.won = false; this.noteT = 0; this.t = 0; $('#note').classList.remove('on'); $('#white').style.opacity = 0; $('#sun').style.opacity = 0; this.cine(false); for (const h of this.G.world.houses) h.knock = 3; }
  labels() { const S = this.store(), name = s => s ? s.kind === 'call' ? `Night ${s.day}, before the call` : `Day ${s.day}, morning` : ''; for (const e of document.querySelectorAll('[data-last]')) { e.hidden = !S.last; e.querySelector('em').textContent = name(S.last); } for (const e of document.querySelectorAll('[data-week]')) { e.hidden = !(S.week && S.last && S.week.day < S.last.day); e.querySelector('em').textContent = name(S.week); } }
  bindUi() {
    const G = this.G; for (const e of document.querySelectorAll('[data-last]')) e.onclick = () => G.start(this.store().last); for (const e of document.querySelectorAll('[data-week]')) e.onclick = () => G.start(this.store().week);
    // starting over wipes a long run, so it asks once more when there is something to lose
    for (const e of document.querySelectorAll('[data-fresh]')) { let label = '', armed = 0; e.onclick = () => { const L = this.store().last; if (L && L.day > 1 && performance.now() > armed) { armed = performance.now() + 4000; label = e.textContent; e.textContent = `Erase day ${L.day}? Press again`; setTimeout(() => { if (armed) { armed = 0; e.textContent = label; } }, 4000); return; } if (armed) { armed = 0; e.textContent = label; } this.wipe(); G.start(); }; }
    $('#j-close').onclick = () => this.closeJournal();
  }

  /* ------------------------------------------------- note and journal ---- */
  note(t, b) { const e = $('#note'); e.children[0].textContent = t; e.children[1].textContent = b; e.classList.add('on'); this.noteT = 5 + b.length * .055; }
  get reading() { return !$('#journal').classList.contains('hidden'); }
  openJournal() { const G = this.G; if (G.state !== 'PLAYING') return; this.board = true; G.state = 'PAUSED'; G.input.clear(); G.input.release(); this.fill(); G.show('journal'); }
  closeJournal() { if (this.reading) this.G.resume(); }
  fill() {
    const G = this.G, el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt) e.textContent = txt; return e; };
    $('#j-day').textContent = `Day ${G.dayNo} of ${LAST_DAY}`; const L = $('#j-leads'); L.replaceChildren(); const O = this.open(); if (G.radioParts.size === 4) { const li = el('li'); li.append(el('b', '', this.goal()), el('p', '', 'When you call, every zombie in the district will come. Bring scrap for the generator, and ammo.')); L.append(li); } for (const { L: q } of O.filter(o => !o.done)) { const li = el('li'); li.append(el('b', '', q.t), el('p', '', q.h)); L.append(li); } if (!L.children.length) { const li = el('li'); li.append(el('b', '', this.goal()), el('p', '', 'Help the people behind the doors.')); L.append(li); }
    const R = $('#j-radio'); R.replaceChildren(); for (const k in PIECES) { const got = G.radioParts.has(k); R.append(el('li', got ? 'got' : '', `${PIECES[k][0]} · ${got ? 'found' : PIECES[k][1]}`)); }
    const C = $('#j-clues'), ids = Object.keys(CLUES); C.replaceChildren(); $('#j-n').textContent = `${this.known.size} of ${ids.length}`; for (const id of ids) if (this.known.has(id)) { const li = el('li'); li.append(el('b', '', CLUES[id].t), el('p', '', CLUES[id].b)); C.append(li); } if (!this.known.size) C.append(el('li', 'none', 'Nothing yet. Start with the photo and papers in the shelter. Clues glow softly when you are close.'));
    this.map(O);
  }
  /** Hand-drawn street map, built from the real walls so it is always right. */
  map(O) {
    const c = $('#j-map'), g = c.getContext('2d'), W = c.width, R = 68, k = W / (2 * R), X = v => (v + R) * k, Z = v => (v + R + 6) * k; if (!this.base) { const b = this.base = document.createElement('canvas'); b.width = b.height = W; const q = b.getContext('2d'); q.fillStyle = '#c9bb97'; q.fillRect(0, 0, W, W); q.fillStyle = '#ddd2b4'; for (const v of [-42, 0, 42]) { const w = v ? 10 : 14; q.fillRect(X(v - w / 2), 0, w * k, W); q.fillRect(0, Z(v - w / 2), W, w * k); } const s = Nav.S; q.fillStyle = '#7b6a4d'; for (let j = 0; j < Nav.N; j++) for (let i = 0; i < Nav.N; i++) if (Nav.cost[j * Nav.N + i] === 0) q.fillRect(X(i * s - HALF), Z(j * s - HALF), s * k + .8, s * k + .8); for (let i = 0; i < 160; i++) { q.fillStyle = `rgba(90,66,38,${Math.random() * .07})`; q.beginPath(); q.ellipse(rand(W), rand(W), rand(50), rand(26), rand(3), 0, 7); q.fill(); } }
    g.drawImage(this.base, 0, 0); g.textAlign = 'center'; const label = (t, x, z, col = '#2b2116', s = 15) => { g.font = `700 ${s}px "Special Elite", monospace`; g.lineWidth = 4; g.strokeStyle = 'rgba(221,210,180,.85)'; g.strokeText(t, X(x), Z(z)); g.fillStyle = col; g.fillText(t, X(x), Z(z)); };
    g.strokeStyle = '#4b3aa0'; g.lineWidth = 3; g.strokeRect(X(SAFE.x - SAFE.hx), Z(SAFE.z - SAFE.hz), SAFE.hx * 2 * k, SAFE.hz * 2 * k); label('SHELTER', SAFE.x, SAFE.z + 13, '#3d2f8c', 25); label('TRIAGE CAMP', -22, 22, '#5a4a34', 20); label('N', -61, -67, '#2b2116', 32); label('NORTH WALL', 0, -44, '#5a4a34', 20);
    for (const { L, done } of O) { const p = this.leadAt(L); if (!p || inSafe({ x: p[0], z: p[1] })) continue; if (done) { label('✓', p[0], p[1] + 2, '#3c6b34', 40); continue; } const ox = Math.sin(p[0] * 7.1) * 4, oz = Math.cos(p[1] * 5.3) * 4; g.strokeStyle = '#a4271c'; g.lineWidth = 3.5; for (let i = 0; i < 2; i++) { g.beginPath(); g.ellipse(X(p[0] + ox) + i * 2, Z(p[1] + oz) - i, 10 * k, 9 * k, .3 + i * .1, 0, 6.5); g.stroke(); } label(L.t.split(',')[0], clamp(p[0] + ox, -50, 50), p[1] + oz - 11, '#a4271c', 23); }
    const P = this.G.player; g.save(); g.translate(X(clamp(P.pos.x, -R, R)), Z(clamp(P.pos.z, -R - 6, R - 6))); g.rotate(-P.yaw); g.fillStyle = '#111'; g.strokeStyle = '#f4ecd2'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, -11); g.lineTo(7, 8); g.lineTo(0, 4); g.lineTo(-7, 8); g.closePath(); g.fill(); g.stroke(); g.restore(); label('YOU', P.pos.x, P.pos.z - 4, '#111', 20);
  }

  /* -------------------------------------------------------- every frame --- */
  update(dt) {
    const G = this.G, P = G.player, t = G.simTime; this.paintDay(G.dayNo);
    for (const { o, s } of this.glints) { const seen = o.seen || o.read, d = Math.hypot(o.p.x - P.pos.x, o.p.z - P.pos.z), k = seen ? 0 : clamp((15 - d) / 6); s.visible = k > .01; if (s.visible) { s.material.opacity = k * (.34 + .3 * Math.sin(t * 2.6 + o.p.x)); s.scale.setScalar(.42 + .1 * Math.sin(t * 2.6 + o.p.x)); } }
    for (const h of G.world.houses) h.g.visible = P.pos.distanceToSquared(h.p) < 4900;
    for (const h of G.world.houses) if (!h.done && P.pos.distanceToSquared(h.p) < 400 && (h.knock -= dt) <= 0) { h.knock = rand(6, 10); G.audio.knock(h.p); }
    for (const l of G.world.logs) if (l.read && !this.known.has(l.id)) this.learn(l.id);
    for (const { k, m } of this.lamps) m.material.color.setHex(G.radioParts.has(k) ? 0x58ff7a : 0x4a120a);
    if (this.noteT > 0 && (this.noteT -= dt) <= 0) $('#note').classList.remove('on');
    if (this.final) this.updateCall(dt);
  }
  /** Compass hint: a question mark, only once you are in the right part of town. */
  hint() { const P = this.G.player; for (const L of this.current()) { const p = this.leadAt(L); if (p && !inSafe({ x: p[0], z: p[1] })) { const d = Math.hypot(p[0] - P.pos.x, p[1] - P.pos.z); if (d < 42 && d > 3) return { x: p[0], z: p[1] }; } } return null; }
}

export { CALL_DAY, CLUES, HOUSES, LAST_DAY, LEADS, Story };
