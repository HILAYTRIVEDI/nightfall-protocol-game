import * as THREE from 'three';
import { PI, TAU, V3, clamp, lerp, mulberry } from './core.js';
import { BoxG, CylG, merge } from './geometry.js';
import { lump } from './rig.js';
import { M, U, mat } from './materials.js';
import { POSTS } from './posts.js';
import { campAdd, campHas } from './campkit.js';
import { Tex } from './textures.js';

/* ============================================================================
   SHELTER — Improvised Quarantine Camp inside SAFE (world center 22, 0.15, 21.5)
   All static geometry merges into world.B (Builder) to stay within the draw-call
   budget, adds ZERO real lights (reuses existing fire barrel, building lamp, and
   5 UV mast sources in atmosphere.js), and uses a single merged uvBars mesh plus
   a single painted-sign atlas mesh and a single wet-puddle sheen mesh.
   ========================================================================== */

const _rng = mulberry(40419);
const sr = (a = 1, b) => b === undefined ? _rng() * a : a + _rng() * (b - a);
const WARM_BULB = new THREE.Color(2.0, 1.22, 0.44);
const WARM_LANTERN = new THREE.Color(2.25, 1.32, 0.46);
const WARM_DIAL = new THREE.Color(1.75, 1.12, 0.36);
const WARM_RED = new THREE.Color(1.9, 0.28, 0.18);
const WARM_GREEN = new THREE.Color(0.35, 1.85, 0.65);

/** Build a single 1024x1024 weathered stencil sign atlas used by every shelter sign. */
function makeSignAtlas() {
  const [c, g] = Tex.canvas(1024, 1024);
  const r = mulberry(1904);
  const entries = [
    // [key, x, y, w, h, bg, border, fg, text, sub]
    ['gate',     0,   0,   1024, 160, '#1e221f', '#b59436', '#e6c55c', 'UV SHELTER  ·  DIST 4', 'AUTHORIZED SURVIVORS ONLY  —  NIGHTFALL PROTOCOL'],
    ['stay',     0,   176, 1024, 160, '#222624', '#6b685e', '#e5dec8', 'STAY IN THE LIGHT', ''],
    ['north',    0,   352, 512,  112, '#242522', '#8f7d3a', '#d7c268', 'NORTH EXIT', 'SERVICE LANE'],
    ['arms',     528, 352, 496,  112, '#2a2d24', '#9c8b42', '#dfd28e', 'ARMS · AMMO', 'KOWALSKI'],
    ['med',      0,   480, 496,  112, '#cbc4b4', '#8f2920', '#8f2018', 'TRIAGE · MED', 'DR. REYES'],
    ['gear',     512, 480, 512,  112, '#23323e', '#6f8ea6', '#d8e4ec', 'SUPPLY · CH 04', 'TESSA / COMMS'],
    ['gen',      0,   608, 496,  104, '#8a6b20', '#181816', '#181816', 'GEN-01 · 240V', 'FEED UV PERIMETER'],
    ['notice',   512, 608, 512,  256, '#463729', '#2b2118', '#ddd5c0', 'DAY 1 / 19', ''],
    ['dir_gate', 0,   728, 256,  64,  '#2f2a23', '#b69b60', '#fff0c4', '← GATE', ''],
    ['dir_arms', 256, 728, 256,  64,  '#2a2f24', '#a9ad70', '#f1f4cf', 'ARMS ↑', ''],
    ['dir_med',  0,   800, 256,  64,  '#c2bbb0', '#8c2b22', '#4b100b', 'MED →', ''],
    ['dir_gen',  256, 800, 256,  64,  '#5e4b22', '#201c16', '#fff0a0', 'GEN / CH 04 ↓', ''],
    ['dir_gate_b', 0,   880, 256, 64, '#2f2a23', '#b69b60', '#fff0c4', 'GATE →', ''],
    ['dir_arms_b', 256, 880, 256, 64, '#2a2f24', '#a9ad70', '#f1f4cf', 'ARMS ↓', ''],
    ['dir_med_b',  512, 880, 256, 64, '#c2bbb0', '#8c2b22', '#4b100b', '← MED', ''],
    ['dir_gen_b',  768, 880, 256, 64, '#5e4b22', '#201c16', '#fff0a0', 'GEN / CH 04 ↑', ''],
  ];

  const uv = {};
  for (const [k, x, y, w, h, bg, brd, fg, text, sub] of entries) {
    g.save();
    g.fillStyle = bg;
    g.fillRect(x, y, w, h);

    // Subtle painted board grain & grime streaks
    for (let i = 0; i < 36; i++) {
      const gx = x + r() * w, gy = y + r() * h;
      g.fillStyle = `rgba(14,12,10,${0.05 + r() * 0.14})`;
      g.fillRect(gx, gy, 2 + r() * 24, 1 + r() * 6);
    }
    for (let i = 0; i < 18; i++) {
      const dx = x + r() * w;
      g.fillStyle = `rgba(18,14,10,${0.06 + r() * 0.16})`;
      g.fillRect(dx, y, 2 + r() * 6, 12 + r() * (h * 0.75));
    }

    // Hazard stripe edge on gate/gen signs
    if (k === 'gate' || k === 'gen') {
      g.save();
      g.beginPath();
      g.rect(x, y, w, h);
      g.clip();
      g.fillStyle = k === 'gate' ? 'rgba(184,146,42,0.55)' : 'rgba(20,19,16,0.72)';
      for (const sx of [x - 24, x + w - 42]) {
        for (let j = -1; j < 10; j++) {
          g.beginPath();
          g.moveTo(sx + j * 14, y);
          g.lineTo(sx + j * 14 + 8, y);
          g.lineTo(sx + j * 14 - 16, y + h);
          g.lineTo(sx + j * 14 - 24, y + h);
          g.fill();
        }
      }
      g.restore();
    }

    // Inner painted border
    g.strokeStyle = brd;
    g.lineWidth = k === 'gate' || k === 'stay' ? 6 : 4;
    g.strokeRect(x + 8, y + 8, w - 16, h - 16);

    // Special bulletin board layout
    if (k === 'notice') {
      g.fillStyle = '#ddd6c2';
      g.font = '800 44px "Arial Narrow",Impact,sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'top';
      g.fillText('DAY 1  /  19', x + w / 2, y + 22);
      g.fillStyle = '#c4a852';
      g.font = '700 22px "Arial Narrow",Arial,sans-serif';
      g.fillText('WATCH SCHEDULE · CHECK GEN BEFORE DUSK', x + w / 2, y + 72);
      // Pinned paper notes & missing flyers
      const flyers = [
        [x + 28,  y + 112, 92, 118, '#cdc4ad', -.04, 'MISSING'],
        [x + 140, y + 116, 108, 108, '#d4c9a8', .05, 'EVAC 409'],
        [x + 272, y + 110, 96, 122, '#bfb9a8', -.03, 'CH 04'],
        [x + 388, y + 118, 92, 106, '#d6cfb9', .04, 'NO FUEL'],
      ];
      for (const [fx, fy, fw, fh, fc, rot, lbl] of flyers) {
        g.save();
        g.translate(fx + fw / 2, fy + fh / 2);
        g.rotate(rot);
        g.fillStyle = fc;
        g.fillRect(-fw / 2, -fh / 2, fw, fh);
        g.fillStyle = '#2b251e';
        g.font = '800 18px "Arial Narrow",Arial,sans-serif';
        g.textAlign = 'center';
        g.fillText(lbl, 0, -fh / 2 + 12);
        g.fillStyle = '#6c6558';
        g.fillRect(-fw * 0.32, -8, fw * 0.64, 34);
        for (let l = 0; l < 3; l++) g.fillRect(-fw * 0.36, 36 + l * 10, fw * 0.72, 4);
        // Pin
        g.fillStyle = '#9e2b22';
        g.beginPath();
        g.arc(0, -fh / 2 + 8, 5, 0, TAU);
        g.fill();
        g.restore();
      }
    } else if (k === 'med') {
      // Bold medical cross icon on left side
      g.fillStyle = '#96221a';
      g.fillRect(x + 34, y + 40, 56, 28);
      g.fillRect(x + 48, y + 26, 28, 56);
      g.fillStyle = fg;
      g.font = '800 54px "Arial Narrow",Impact,sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, x + w * 0.56, y + h * 0.43, w - 120);
      g.fillStyle = '#3f3830';
      g.font = '700 24px "Arial Narrow",Arial,sans-serif';
      g.fillText(sub, x + w * 0.56, y + h * 0.76, w - 120);
    } else {
      g.fillStyle = fg;
      const fs = k === 'gate' ? 76 : k === 'stay' ? 92 : k.startsWith('dir_') ? 34 : sub ? 48 : 54;
      g.font = `800 ${fs}px "Arial Narrow",Impact,sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, x + w / 2, y + h * (sub ? 0.42 : 0.52), w - (k === 'gate' ? 140 : 48));
      if (sub) {
        g.fillStyle = k === 'gen' ? '#242018' : 'rgba(218,210,188,0.82)';
        g.font = `700 ${k === 'gate' ? 25 : 22}px "Arial Narrow",Arial,sans-serif`;
        g.fillText(sub, x + w / 2, y + h * 0.77, w - 140);
      }
    }

    // Subtle paint chipping / rust flecks
    for (let i = 0; i < 40; i++) {
      const rx = x + r() * w, ry = y + r() * h;
      g.fillStyle = `rgba(38,24,14,${0.08 + r() * 0.22})`;
      g.fillRect(rx, ry, 2 + r() * 5, 2 + r() * 4);
    }
    // Corner rivets
    g.fillStyle = 'rgba(22,20,18,0.8)';
    for (const [cx, cy] of [[x + 16, y + 16], [x + w - 16, y + 16], [x + 16, y + h - 16], [x + w - 16, y + h - 16]]) {
      g.beginPath();
      g.arc(cx, cy, 4, 0, TAU);
      g.fill();
    }

    g.restore();
    uv[k] = [(x + 2) / 1024, 1 - (y + h - 2) / 1024, (x + w - 2) / 1024, 1 - (y + 2) / 1024];
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.74, metalness: 0.16 });
  return { mat, uv };
}

/** Add a flat textured sign quad to a geometry merge list, centered at (x,y,z), facing +Z in local space. */
function pushSign(list, uvMap, key, w, h, m4) {
  const [u0, v0, u1, v1] = uvMap[key];
  const g = new THREE.PlaneGeometry(w, h);
  const uv = g.attributes.uv;
  uv.setXY(0, u0, v1);
  uv.setXY(1, u1, v1);
  uv.setXY(2, u0, v0);
  uv.setXY(3, u1, v0);
  g.applyMatrix4(m4);
  list.push([g, 0, 0, 0, 0, 0, 0]);
}

function makeM4(x, y, z, yaw = 0, rx = 0, rz = 0) {
  return new THREE.Matrix4().compose(
    new V3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, yaw, rz, 'YXZ')),
    new V3(1, 1, 1)
  );
}

/** Build a non-repeating weathered canvas material (zero camo tiling!). */
function makeCanvasMat(top = '#c2b9a2', mid = '#b6ac94', low = '#9e947e', edge = '#807660', seed = 7741, stainAlpha = 0.09) {
  const [c, g] = Tex.canvas(512, 512);
  const r = mulberry(seed);
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, top);
  grad.addColorStop(0.55, mid);
  grad.addColorStop(0.84, low);
  grad.addColorStop(1, edge); // soft weathering / mud splash near bottom edge
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 512);

  // Subtle fine duck-cloth cross-weave (high freq, low contrast)
  g.fillStyle = 'rgba(42,38,30,0.05)';
  for (let i = 0; i < 512; i += 4) {
    g.fillRect(0, i, 512, 1);
    g.fillRect(i, 0, 1, 512);
  }
  // Soft vertical rainwater fold shadows
  for (let i = 0; i < 14; i++) {
    const x = r() * 512, w = 18 + r() * 44;
    const vg = g.createLinearGradient(x, 0, x + w, 0);
    vg.addColorStop(0, 'rgba(32,28,22,0)');
    vg.addColorStop(0.5, `rgba(32,28,22,${0.035 + r() * 0.045})`);
    vg.addColorStop(1, 'rgba(32,28,22,0)');
    g.fillStyle = vg;
    g.fillRect(x, 0, w, 512);
  }
  // Only a few irregular soft damp/tea stains (non-repeating per panel!)
  for (let i = 0; i < 5; i++) {
    const sx = 50 + r() * 412, sy = 80 + r() * 380, sr0 = 36 + r() * 42;
    const al = stainAlpha * (0.6 + r() * 0.6);
    const rg = g.createRadialGradient(sx, sy, 4, sx, sy, sr0);
    rg.addColorStop(0, `rgba(58,48,36,${al})`);
    rg.addColorStop(0.65, `rgba(68,56,42,${al * 0.45})`);
    rg.addColorStop(1, 'rgba(68,56,42,0)');
    g.fillStyle = rg;
    g.beginPath();
    g.ellipse(sx, sy, sr0 * 1.25, sr0 * 0.78, (r() - 0.5) * 0.7, 0, TAU);
    g.fill();
  }
  // Subtle stitched seam hems near edges
  g.strokeStyle = 'rgba(42,38,30,0.22)';
  g.lineWidth = 2;
  g.setLineDash([6, 5]);
  g.strokeRect(10, 10, 492, 492);
  g.setLineDash([]);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return mat({ map: tex, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
}

/** Build a double-sided grid BufferGeometry in world space via B.m with [0,1] panel UVs. */
function pushCanvasGrid(list, B, nu, nv, fn) {
  const pos = [], uvs = [], idx = [];
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const [x, y, z] = fn(i, j);
      pos.push(x, y, z);
      uvs.push(i / nu, 1 - j / nv);
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i, b = a + 1, c = a + (nu + 1), d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.applyMatrix4(B.m);
  list.push([g, 0, 0, 0, 0, 0, 0]);
}

/** Helper: draw a sagging catenary rope or cable between two local V3 points. */
function sagRope(B, mt, a, b, sag, r, col, seg = 8, cylSeg = 4) {
  let prev = a.clone();
  for (let i = 1; i <= seg; i++) {
    const t = i / seg;
    const q = a.clone().lerp(b, t);
    q.y -= Math.sin(t * PI) * sag;
    B.beam(mt, prev, q, r, r, col, cylSeg);
    prev = q;
  }
}

/** Helper: double-sided cloth panel with sag, edge ripples, and realistic folds. */
function sagTarp(B, mt, nu, nv, fn, col, flipBoth = true) {
  B.grid(mt, nu, nv, fn, { col, flip: false });
  if (flipBoth) B.grid(mt, nu, nv, fn, { col, flip: true });
}

/** Helper: warm caged storm lantern hanging from `hook` (merges into B — zero extra lights). */
function stormLantern(B, x, y, z, hangLen = 0.28) {
  if (hangLen > 0) B.beam('metal', new V3(x, y + hangLen, z), new V3(x, y + 0.14, z), 0.006, 0.006, 0x3a3834, 4);
  // Base & cap
  B.cyl('metal', x, y - 0.08, z, 0.075, 0.085, 0.07, 0x3f3c36, 8);
  B.cyl('metal', x, y + 0.10, z, 0.105, 0.045, 0.055, 0x454138, 8);
  // Warm glowing globe (HDR vertex color for gentle bloom, zero extra lights!)
  B.cyl('glow', x, y + 0.015, z, 0.060, 0.060, 0.13, WARM_LANTERN, 8);
  // Protective wire cage ribs
  for (let i = 0; i < 4; i++) {
    const a = i * PI / 2 + PI / 4;
    B.beam('metal', new V3(x + Math.cos(a) * 0.07, y - 0.05, z + Math.sin(a) * 0.07), new V3(x + Math.cos(a) * 0.07, y + 0.08, z + Math.sin(a) * 0.07), 0.005, 0.005, 0x2c2a26, 4);
  }
}

/** Helper: ground duckboard wooden pallet walkway between two points or aligned along X/Z. */
function duckboard(B, x, z, len, wid, yaw = 0) {
  B.at(x, 0, z, yaw, () => {
    const dk = 0x5c4f40;
    // Two lengthwise sleepers resting flush on y=0
    for (const s of [-wid * 0.34, wid * 0.34]) {
      B.box('wood', 0, 0, s, len, 0.032, 0.08, { col: 0x3d342a, flat: 1 });
    }
    // Cross slats with slight irregular tilt & wear
    const step = 0.21;
    const n = Math.max(2, Math.floor(len / step));
    for (let i = 0; i < n; i++) {
      if (sr() < 0.04) continue; // occasional missing board
      const px = -len / 2 + (i + 0.5) * (len / n);
      const tone = new THREE.Color(dk).multiplyScalar(sr(0.76, 1.16)).getHex();
      B.box('wood', px, 0.030, sr(-0.015, 0.015), step - 0.035, 0.024, wid + sr(-0.03, 0.03), {
        col: tone,
        tilt: [sr(-0.01, 0.01), sr(-0.025, 0.025), sr(-0.008, 0.008)],
        flat: 1,
      });
    }
  });
}

/** Helper: cracked concrete stepping slab. */
function slabPath(B, x, z, w, d, yaw = 0, col = 0x6c6a62) {
  B.box('sidewalk', x, 0.002, z, w, 0.026, d, {
    col,
    tilt: [sr(-0.006, 0.006), yaw + sr(-0.04, 0.04), sr(-0.006, 0.006)],
    bevel: 0.012,
  });
}

/** Helper: ground cable run with rubber protection ramp crossings. */
function cableRun(B, pts, r = 0.024, col = 0x1b1c1c) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = new V3(...pts[i]), b = new V3(...pts[i + 1]);
    B.beam('rubber', a, b, r, r, col, 5);
    if (i > 0) B.geo('rubber', new THREE.SphereGeometry(r * 1.2, 6, 5), a.x, a.y, a.z, 0, 0, 0, 1, 1, 1, col);
  }
}

/** Helper: industrial steel UV floodlight housing + wire guard; pushes glass tube box to uvGeos. */
function uvFixture(B, uvGeos, x, y, z, yaw, pitch = 0.22, width = 1.45) {
  B.at(x, y, z, yaw, () => {
    // Hood / reflector shroud (angled slightly down & inward)
    B.box('metal', 0, 0, 0, width, 0.09, 0.34, { col: 0x353836, tilt: [pitch, 0, 0], bottom: true, bevel: 0.008 });
    // Side reflector wings
    for (const s of [-1, 1]) {
      B.box('metal', 0, -0.055, s * 0.16, width + 0.02, 0.075, 0.022, { col: 0x2c2f2d, tilt: [pitch + s * 0.22, 0, 0], bottom: true, flat: 1 });
      B.box('metal', s * (width / 2), -0.035, 0, 0.028, 0.11, 0.35, { col: 0x2b2d2b, tilt: [pitch, 0, 0], bottom: true, flat: 1 });
    }
    // Protective steel wire cage ribs across the lens opening
    for (let i = -3; i <= 3; i++) {
      B.beam('metal', new V3(i * (width * 0.14), -0.085, -0.14), new V3(i * (width * 0.14), -0.085, 0.14), 0.005, 0.005, 0x4b4e4a, 4);
    }
    // Power gland & short jumper conduit into housing back
    B.cyl('metal', width * 0.38, 0.06, 0, 0.022, 0.022, 0.08, 0x4a4d48, 6);

    // Emit dual glass UV tubes into shared uvBars batch (world coords via B.m)
    const mLocal = new THREE.Matrix4().compose(
      new V3(0, -0.032, 0),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, 0, 0)),
      new V3(1, 1, 1)
    ).premultiply(B.m);
    for (const oz of [-0.068, 0.068]) {
      const tube = CylG(0.022, 0.022, width - 0.12, 6);
      tube.rotateZ(PI / 2);
      tube.translate(0, 0, oz);
      tube.applyMatrix4(mLocal);
      uvGeos.push([tube, 0, 0, 0, 0, 0, 0, 0xffffff]);
    }
  });
}

/** Main entry point called from World.prototype.b_safe(w, d). */
export function buildShelter(world, w, d) {
  const B = world.B;
  const hx = w / 2 - 2.4;  // 12.6 (world x: 9.4 .. 34.6)
  const hz = d / 2 - 2.5;  // 13.0 (world z: 8.5 .. 34.5)
  const signAtlas = makeSignAtlas();
  const signList = [];
  const uvGeos = [];
  const puddleList = [];
  const medCanvasList = [];
  const armsTarpList = [];
  const gearTarpList = [];
  // Camp kit: where a Blender piece replaces code-built visuals, run the old code with the drawing switched off,
  // so collisions and the random sequence stay exactly as before.
  const newStall = campHas('corner');
  const unseen = fn => {
    const real = B.bucket, lists = [signList, uvGeos, armsTarpList], n = lists.map(l => l.length);
    B.bucket = () => ({ p: [], n: [], u: [], c: [], i: [] });
    try { fn(); } finally { B.bucket = real; lists.forEach((l, k) => { l.length = n[k]; }); }
  };

  // Drawing off, everything else (collisions, signs, random sequence) as before
  // `shown` draws one thing normally from inside a hidden section (for parts a Blender piece does not replace)
  const drawBucket = B.bucket;
  const hidden = fn => { const real = B.bucket, lists = [uvGeos, medCanvasList, gearTarpList], n = lists.map(l => l.length); B.bucket = () => ({ p: [], n: [], u: [], c: [], i: [] }); try { fn(); } finally { B.bucket = real; lists.forEach((l, k) => { l.length = n[k]; }); } };
  const shown = fn => { const off = B.bucket; B.bucket = drawBucket; try { fn(); } finally { B.bucket = off; } };

  // Helper to record a sign inside current B local transform
  const addSign = (key, sw, sh, x, y, z, yaw = 0, rx = 0, rz = 0) => {
    const local = makeM4(x, y, z, yaw, rx, rz).premultiply(B.m);
    signList.push({ key, sw, sh, m4: local });
  };

  // ==========================================================================
  // 1. GROUND: dark worn damp asphalt, mud edges, desire paths & duckboards
  // ==========================================================================
  const oldGround = () => {
  // Base tarmac subdivided into varied dark charcoal/olive-grey patches (flip: true so normals face +Y!)
  const gx = 16, gz = 16, gw = w - 4.6, gd = d - 4.6;
  B.grid('asphalt', gx, gz, (i, j) => {
    const x = (i / gx - 0.5) * gw;
    const z = (j / gz - 0.5) * gd;
    return [x, 0.004 + (lump(x * 0.35 + 7, 1, z * 0.35 + 13) - 0.5) * 0.008, z];
  }, {
    flip: true,
    cell: (i, j) => {
      const x = (i / gx - 0.5) * gw, z = (j / gz - 0.5) * gd;
      const n = lump(x * 0.22 + 3, 2, z * 0.22 + 9);
      const nearWall = Math.max(Math.abs(x) / hx, Math.abs(z) / hz);
      const v = clamp(0.46 + (n - 0.5) * 0.18 - Math.max(0, nearWall - 0.72) * 0.34, 0.28, 0.62);
      return { col: new THREE.Color(v * 0.96, v * 0.95, v * 0.88).getHex() };
    },
  });

  // Compacted mud / gravel dirt apron hugging the perimeter walls and SW generator corner
  const dirtPatch = (cx, cz, pw, pd, col = 0x5d5242) => {
    const nx = Math.max(3, Math.round(pw * 1.4)), nz = Math.max(3, Math.round(pd * 1.4));
    B.grid('dirt', nx, nz, (i, j) => {
      const u = i / nx - 0.5, v = j / nz - 0.5;
      const x = cx + u * pw, z = cz + v * pd;
      const edge = clamp(1 - Math.max(Math.abs(u), Math.abs(v)) * 2, 0, 1);
      const h = 0.006 + edge * 0.020 * lump(x * 0.7, 3, z * 0.7);
      return [x, h, z];
    }, {
      col,
      flip: true,
      cell: (i, j) => {
        const u = i / nx - 0.5, v = j / nz - 0.5;
        return Math.hypot(u, v) > 0.54 ? null : {};
      },
    });
  };
  dirtPatch(-10.5, -8.5, 4.6, 7.6, 0x5a4f3f); // NW under abandoned van
  dirtPatch(-10.5, 8.2, 4.5, 7.8, 0x544a3c);  // SW behind generator
  dirtPatch(9.8, 8.6, 5.2, 7.6, 0x584e40);    // SE mourning corner
  dirtPatch(0.5, 10.6, 9.6, 3.6, 0x5c5243);   // South sleeping strip
  dirtPatch(-4.0, -9.8, 4.6, 4.6, 0x625645);  // North entrance track
  };
  if (campHas('yard')) hidden(oldGround); else oldGround();

  // Subtle dark standing rainwater puddles (1 merged draw call, wet reflection at night!)
  const addPuddle = (x, z, rx, rz, rot = 0) => {
    const seg = 14, pts = [];
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * TAU;
      const wobble = 0.78 + 0.34 * lump(Math.cos(a) * 1.4 + x, 5, Math.sin(a) * 1.4 + z);
      pts.push(new THREE.Vector2(Math.cos(a) * rx * wobble, Math.sin(a) * rz * wobble));
    }
    const shape = new THREE.Shape(pts);
    const g = new THREE.ShapeGeometry(shape);
    g.rotateX(-PI / 2);
    puddleList.push([g, x, 0.015, z, 0, rot, 0, 0x262a2c]);
  };
  addPuddle(-9.2, 1.2, 1.5, 1.0, 0.25);
  addPuddle(-3.8, -1.8, 1.25, 0.85, -0.4);
  addPuddle(2.2, 6.2, 1.7, 1.05, 0.15);
  addPuddle(1.8, -0.4, 1.35, 0.8, -0.2);
  addPuddle(-5.0, 7.2, 1.15, 0.75, 0.5);

  // Duckboard walkways & cracked concrete slab routes connecting every station!
  // Route A: West Main Gate -> Central Fire Barrel Hub
  duckboard(B, -10.0, 0.1, 3.0, 1.25, 0);
  duckboard(B, -6.9, 0.55, 2.8, 1.2, -0.22);
  duckboard(B, -3.9, 1.15, 2.4, 1.15, -0.18);
  // The poured slabs read as flat dark squares on the new ground, so it replaces them
  const slabs = fn => campHas('yard') ? hidden(fn) : fn();
  slabs(() => {
  // Route B: Hub -> Shelter Building Front Door (lx=3.0, lz=-2.1)
  slabPath(B, 0.7, 0.5, 1.5, 1.2, 0.35, 0x6f6c64);
  slabPath(B, 1.9, -0.4, 1.4, 1.15, 0.15, 0x66645d);
  slabPath(B, 2.9, -1.35, 2.1, 1.4, 0, 0x767369); // doormat landing at building door
  });
  // Route C: Hub -> Dr. Reyes Triage Tent (mouth at lx=5.0, lz=3.8)
  duckboard(B, 2.0, 2.4, 2.6, 1.15, -0.42);
  slabs(() => slabPath(B, 4.1, 3.6, 1.6, 1.5, 0.04, 0x8d897e)); // triage threshold slab
  // Route D: Hub -> Tessa Quartermaster & Radio Corner (mouth at lx=-5.4, lz=4.4)
  duckboard(B, -2.9, 2.9, 2.8, 1.1, 0.62);
  // Route E: North Service Gate -> Kowalski Armorer Stall -> Main Hub
  slabs(() => slabPath(B, -6.35, -10.8, 2.2, 1.8, 0.02, 0x66645c));
  slabs(() => slabPath(B, -6.2, -8.3, 1.9, 1.6, -0.04, 0x625f58));
  if (newStall) unseen(() => duckboard(B, -5.8, -5.5, 2.6, 1.15, PI / 2 + 0.08)); else duckboard(B, -5.8, -5.5, 2.6, 1.15, PI / 2 + 0.08);
  if (newStall) unseen(() => duckboard(B, -5.2, -2.7, 2.2, 1.1, PI / 2 - 0.18)); else duckboard(B, -5.2, -2.7, 2.2, 1.1, PI / 2 - 0.18);
  // Route F: Tessa -> Generator Bay
  duckboard(B, -6.3, 6.7, 1.8, 0.9, PI / 2 + 0.12);

  // Painted quarantine floor markings (faded yellow safety borders & safe-zone chevrons)
  for (let i = -2; i <= 2; i++) {
    B.box('paint', -11.4, 0.017, i * 0.9, 0.24, 0.004, 0.68, { col: 0xc29e38, tilt: [0, 0.1, 0] });
  }
  // Generator hazard perimeter stripes
  for (const s of [-1, 1]) {
    B.box('paint', -7.4, 0.017, 8.4 + s * 1.25, 3.4, 0.004, 0.16, { col: 0xc49f30 });
    B.box('paint', -7.4 + s * 1.72, 0.017, 8.4, 0.16, 0.004, 2.5, { col: 0xc49f30 });
  }
  // Subtle triage cross painted in front of Dr. Reyes' tent
  B.box('paint', 3.9, campHas('yard') ? 0.014 : 0.029, 3.6, 0.9, 0.004, 0.22, { col: 0x9b2e26 });
  B.box('paint', 3.9, campHas('yard') ? 0.014 : 0.029, 3.6, 0.22, 0.004, 0.9, { col: 0x9b2e26 });

  // ==========================================================================
  // 2. PERIMETER WALLS, WEST MAIN GATE GANTRY & NORTH SERVICE GATE
  // ==========================================================================
  const wallRun = (x, z, len, yaw) => B.at(x, 0, z, yaw, () => {
    const n = Math.max(1, Math.round(len / 1.5));
    for (let i = 0; i < n; i++) {
      const cx = -len / 2 + (i + 0.5) * len / n;
      const segW = len / n - 0.04;
      const tone = new THREE.Color(0x9a978c).multiplyScalar(sr(0.86, 1.08)).getHex();
      // Beveled base footing & T-wall rib pilasters
      B.box('concrete', cx, 0, 0, segW, 0.36, 0.88, { col: 0x76746c, bevel: 0.03 });
      B.box('concrete', cx, 0.36, 0, segW, 2.44, 0.30, { col: tone, bevel: 0.02 });
      B.box('concrete', cx, 2.74, 0, segW + 0.02, 0.10, 0.38, { col: 0x6b6a64, bottom: true });
      // Concrete vertical pilaster seam every other panel
      if (i % 2 === 0) B.box('concrete', cx - segW / 2, 0.36, 0, 0.18, 2.42, 0.44, { col: 0x7d7a70 });
    }
    B.solid(0, 0, 0, len, 2.8, 0.4, { mat: 'concrete', novault: 1 });
    world.wire(0, 2.84, 0, len);
  });

  const oldWalls = () => {
  wallRun(-hx, -hz / 2 - 1.35, hz - 2.7, PI / 2);
  wallRun(-hx, hz / 2 + 1.35, hz - 2.7, PI / 2);
  wallRun(hx, 0, hz * 2, PI / 2);
  wallRun(0, hz, hx * 2, 0);
  wallRun(-hx + 2.4, -hz, 4.8, 0);
  wallRun((hx - 4.9) / 2, -hz, hx + 4.9, 0);
  };
  if (campHas('yard')) { hidden(oldWalls); campAdd(world.scene, 'yard'); } else oldWalls();

  // --- WEST MAIN GATE (steel truss gantry + swung-open barred gate leaves + crisp signs) ---
  // Signs are not drawn into B, so they stay when the Blender gate replaces the drawing.
  const westGate = () => {
  B.at(-hx, 0, 0, 0, () => {
    for (const s of [-1, 1]) {
      // Concrete plinth boots
      B.box('concrete', 0, 0, s * 2.75, 0.9, 0.52, 0.9, { col: 0x78766c, bevel: 0.04 });
      // Main steel H-columns
      B.box('metal', 0, 0.52, s * 2.75, 0.38, 4.18, 0.38, { col: 0x4b4f48, solid: true, novault: 1, mat: 'metal', bevel: 0.015 });
      // Yellow/black safety stripes at driver eye height
      B.box('paint', -0.20, 0.85, s * 2.75, 0.012, 0.9, 0.34, { col: 0xd1a934 });
      B.box('paint', 0.20, 0.85, s * 2.75, 0.012, 0.9, 0.34, { col: 0xd1a934 });
      // Diagonal knee braces up to overhead lintel
      B.beam('metal', new V3(0, 3.25, s * 2.6), new V3(0, 4.15, s * 1.65), 0.055, 0.055, 0x3f433c, 6);
      // Amber beacon housings mounted atop piers (warm glow!)
      B.cyl('metal', 0, 4.78, s * 2.75, 0.09, 0.11, 0.12, 0x2c2e2c, 8);
      B.cyl('glow', 0, 4.92, s * 2.75, 0.08, 0.08, 0.17, WARM_LANTERN, 8);
    }
    // Overhead steel truss gantry beam + diagonal webbing + corrugated rain cap
    B.box('metal', 0, 4.15, 0, 0.42, 0.16, 6.2, { col: 0x474a44, bottom: true });
    B.box('metal', 0, 4.65, 0, 0.42, 0.16, 6.2, { col: 0x474a44, bottom: true });
    for (let z = -2.4; z <= 2.4; z += 0.8) {
      B.beam('metal', new V3(0, 4.22, z), new V3(0, 4.72, z), 0.032, 0.032, 0x3e413b, 4);
      if (z < 2.2) B.beam('metal', new V3(0, 4.24, z), new V3(0, 4.70, z + 0.8), 0.025, 0.025, 0x3c3f39, 4);
    }
    // Sloped corrugated rain hood over the signs (horizontal grid!)
    B.grid('corrugated', 6, 18, (i, j) => {
      const u = i / 6, v = j / 18;
      const rx = lerp(-0.46, 0.46, u), rz = lerp(-3.15, 3.15, v);
      return [rx, 4.84 - Math.abs(rx) * 0.14 + Math.sin(v * 38) * 0.018, rz];
    }, { col: 0x5c5e56, flip: false });
    B.grid('corrugated', 6, 18, (i, j) => {
      const u = i / 6, v = j / 18;
      const rx = lerp(-0.46, 0.46, u), rz = lerp(-3.15, 3.15, v);
      return [rx, 4.84 - Math.abs(rx) * 0.14 + Math.sin(v * 38) * 0.018, rz];
    }, { col: 0x5c5e56, flip: true });
    // Signboards facing OUT (west, -X) and IN (east, +X)
    B.box('metal', -0.24, 4.10, 0, 0.06, 0.82, 4.95, { col: 0x262825, bottom: true });
    B.box('metal', 0.24, 4.10, 0, 0.06, 0.82, 4.95, { col: 0x262825, bottom: true });
    addSign('gate', 4.82, 0.74, -0.275, 4.51, 0, -PI / 2);
    addSign('gate', 4.82, 0.74, 0.275, 4.51, 0, PI / 2);
    // Warm bulkhead gate lights underneath lintel (emissive glow)
    for (const s of [-1.2, 1.2]) {
      B.box('metal', 0, 4.12, s, 0.34, 0.05, 0.26, { col: 0x2b2d2a, bottom: true });
      B.box('glow', 0, 4.09, s, 0.26, 0.025, 0.18, { col: WARM_BULB, bottom: true, flat: 1 });
    }
    // Heavy swung-open steel barred security gate leaves pinned flat inside the walls
    for (const s of [-1, 1]) {
      B.at(0.32, 0, s * 2.7, s * 0.16, () => {
        const lw = 2.4;
        B.box('metal', lw / 2, 0.08, 0, lw, 0.10, 0.08, { col: 0x454942, flat: 1 });
        B.box('metal', lw / 2, 2.38, 0, lw, 0.10, 0.08, { col: 0x454942, bottom: true });
        B.box('metal', lw / 2, 1.24, 0, lw, 0.07, 0.06, { col: 0x454942, bottom: true });
        B.box('metal', lw - 0.04, 0.08, 0, 0.09, 2.4, 0.08, { col: 0x454942 });
        B.box('metal', 0.04, 0.08, 0, 0.09, 2.4, 0.08, { col: 0x454942 });
        for (let k = 1; k < 10; k++) {
          B.cyl('metal', (k / 10) * lw, 1.28, 0, 0.016, 0.016, 2.32, 0x3b3e38, 5);
        }
        B.beam('metal', new V3(0.08, 0.16, 0), new V3(lw - 0.08, 2.32, 0), 0.02, 0.02, 0x4a4d46, 4);
      });
    }
  });

  // Outer sandbag wings flanking West Main Gate + inner guard nook
  for (const s of [-1, 1]) world.sandbags(-hx - 1.35, s * 3.55, PI / 2, 2.4, 4);
  world.sandbags(-hx + 1.3, 3.6, -0.3, 2.2, 3);
  };
  if (campHas('gate')) { hidden(westGate); campAdd(world.scene, 'gate'); } else westGate();
  world.crateProp(-hx + 0.9, 4.9, 0.72);
  // Extra coil of spare razor wire on south wall corner
  if (campHas('yard')) hidden(() => world.wire(-hx + 0.85, 0.05, 6.4, 1.6, PI / 2)); else world.wire(-hx + 0.85, 0.05, 6.4, 1.6, PI / 2);

  // --- NORTH SERVICE GATE (x = -7.8..-4.9, z = -13.0) ---
  B.at(-6.35, 0, -hz, 0, () => {
    for (const s of [-1, 1]) {
      B.box('concrete', s * 1.48, 0, 0, 0.42, 0.4, 0.56, { col: 0x76746b });
      B.box('metal', s * 1.48, 0.4, 0, 0.16, 3.1, 0.16, { col: 0x4a4d46 });
      // Yellow/black bollard protecting frame inside
      B.cyl('metal', s * 1.38, 0.45, 0.55, 0.085, 0.085, 0.9, 0xb8962e, 8);
      B.cyl('rubber', s * 1.38, 0.65, 0.55, 0.088, 0.088, 0.12, 0x1a1a18, 8);
    }
    B.box('metal', 0, 3.2, 0, 3.2, 0.42, 0.22, { col: 0x41443e, bottom: true });
    B.beam('metal', new V3(-1.45, 2.55, 0), new V3(-0.75, 3.25, 0), 0.032, 0.032, 0x3b3e38, 4);
    B.beam('metal', new V3(1.45, 2.55, 0), new V3(0.75, 3.25, 0), 0.032, 0.032, 0x3b3e38, 4);
    addSign('north', 2.4, 0.46, 0, 3.41, 0.12, 0);
    addSign('north', 2.4, 0.46, 0, 3.41, -0.12, PI);
    B.box('glow', 0, 3.17, 0, 0.42, 0.03, 0.16, { col: WARM_BULB, bottom: true, flat: 1 });
  });
  world.sandbags(-4.3, -hz + 0.85, 0.22, 1.8, 3);

  // Small protective rain hood + narrow candle ledge for the existing Missing Poster Shrine (dread.js:180: x=-12.44, z=-6.4..-4.6)
  B.at(-hx + 0.14, 0, -5.5, PI / 2, () => {
    B.box('wood', 0, 0, 0.04, 2.7, 0.24, 0.22, { col: 0x5c4a38, bevel: 0.008 });
    B.box('cloth', 0, 2.08, 0.25, 2.8, 0.04, 0.72, { col: 0x4e4a40, tilt: [0.22, 0, 0], bottom: true, flat: 1 });
    for (const s of [-1.25, 1.25]) {
      B.beam('wood', new V3(s, 1.72, 0.02), new V3(s, 2.0, 0.56), 0.024, 0.024, 0x4a3b2e, 4);
    }
    stormLantern(B, 0.95, 0.34, 0.10, 0);
  });

  // Abandoned utility van tucked cleanly into NW corner (opens North Gate & Kowalski sightline!)
  world.car(-9.6, -8.6, 0.08, 'van');

  // ==========================================================================
  // 3. SHELTER BUILDING (restored!) + FRONT PORCH, SIGN & WARM BULKHEADS
  // ==========================================================================
  world.shop(5, -6.6, 0, 13, 9, {
    kind: 'shelter',
    sign: null,
    mat: 'concrete',
    col: 0xd0cbc0,
    backDoor: null,
    door: -2,
    inner: 0xbcb8aa,
    frontDoor: true,
    lamp: 0xffca88,
    lampF: 'steady',
    roofCrate: false,
  });

  // Front wall of shop is at local z = -2.1, x = -1.5..+11.5 (center x = +5.0), door at x = +3.0
  B.at(5.0, 0, -2.1, 0, () => {
    // Centered crisp signboard above the facade (replaces off-center dark gr(1)!)
    B.box('metal', 0, 2.86, 0.12, 6.2, 0.98, 0.10, { col: 0x262926, bottom: true });
    addSign('stay', 5.95, 0.88, 0, 3.35, 0.18, 0);
    // Overhead rain porch awning spanning the doorway (-2.0 local -> wx=25.0)
    B.at(-2.0, 0, 0, 0, () => {
      const porchRoof = (i, j) => {
        const u = i / 16, v = j / 6;
        const px = lerp(-1.55, 1.55, u), pz = lerp(0.02, 1.78, v);
        return [px, lerp(2.74, 2.38, v) + Math.sin(u * PI * 14) * 0.022, pz];
      };
      sagTarp(B, 'corrugated', 16, 6, porchRoof, 0x6b6f64, true);
      B.box('metal', 0, 2.34, 1.76, 3.12, 0.06, 0.06, { col: 0x3b3e38, bottom: true });
      for (const s of [-1.35, 1.35]) {
        B.cyl('metal', s, 1.19, 1.62, 0.045, 0.045, 2.38, 0x454842, 6);
        B.box('concrete', s, 0, 1.62, 0.22, 0.12, 0.22, { col: 0x76746b });
        B.beam('metal', new V3(s, 2.66, 0.04), new V3(s, 2.38, 1.62), 0.032, 0.032, 0x3b3e38, 5);
      }
      // Two warm bulkhead lights flanking the shelter door (zero extra lights — emissive!)
      for (const s of [-1.05, 1.05]) {
        B.box('metal', s, 2.15, 0.07, 0.18, 0.26, 0.10, { col: 0x353732, bottom: true });
        B.box('glow', s, 2.18, 0.125, 0.12, 0.18, 0.02, { col: WARM_BULB, bottom: true, flat: 1 });
      }
      // Concrete entry step
      B.box('concrete', 0, 0, 0.42, 1.9, 0.06, 0.72, { col: 0x8a877d, bevel: 0.015 });
    });

    // Low stacked sandbags protecting the lower front wall windows (keeps door wide open!)
    world.sandbags(-4.3, 0.46, 0, 3.0, 2);
    world.sandbags(3.2, 0.46, 0, 4.4, 2);

    // Warm backlit glow strip peeking over the interior door transom
    B.box('glow', -2.0, 2.54, 0.04, 1.28, 0.14, 0.02, { col: WARM_BULB, bottom: true, flat: 1 });

    // Camp Bulletin / Evacuation Noticeboard mounted beside the doorway
    B.at(0.55, 0, 0.18, 0, () => {
      B.box('wood', 0, 0.92, 0, 1.68, 0.92, 0.08, { col: 0x4f3e2f, bevel: 0.01 });
      B.box('wood', -0.78, 0, 0, 0.08, 1.88, 0.08, { col: 0x413226 });
      B.box('wood', 0.78, 0, 0, 0.08, 1.88, 0.08, { col: 0x413226 });
      addSign('notice', 1.54, 0.78, 0, 1.38, 0.048, 0);
    });
  });

  // Rainwater collection barrels on the building's west front corner downspout
  world.barrel(-1.9, -1.65, false, 0x35587a);
  world.barrel(-1.15, -1.65, false, 0x35587a);

  // ==========================================================================
  // 4. CENTRAL GATHERING HUB — Burning Barrel Hearth, Benches & Mercer Clues
  // ==========================================================================
  const hubX = -0.8, hubZ = 1.5; // world (21.2, 23.0)
  // Raised circular stone/concrete fire ring + ash bed
  B.lathe('concrete', hubX, 0, hubZ, [[0, 0], [1.45, 0], [1.45, 0.055], [1.22, 0.08], [0.42, 0.06], [0, 0.06]], 16, 0x5c5952);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    B.box('brick', hubX + Math.cos(a) * 1.12, 0.04, hubZ + Math.sin(a) * 1.12, 0.34, 0.12, 0.18, {
      col: new THREE.Color(0x7c5a4c).multiplyScalar(sr(0.75, 1.15)).getHex(),
      tilt: [sr(-0.03, 0.03), -a + PI / 2, sr(-0.03, 0.03)],
      bevel: 0.012,
    });
  }
  // Central burning barrel (reuses existing flamePos + 'fire' pooled point light!)
  world.barrel(hubX, hubZ, true, 0x5c3626);
  // Iron tripod & blackened camp kettle hanging over the flames
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.4;
    B.beam('metal', new V3(hubX + Math.cos(a) * 0.78, 0.06, hubZ + Math.sin(a) * 0.78), new V3(hubX, 1.72, hubZ), 0.018, 0.015, 0x2c2b28, 5);
  }
  B.beam('metal', new V3(hubX, 1.70, hubZ), new V3(hubX, 1.24, hubZ), 0.008, 0.008, 0x3b3832, 4);
  B.lathe('metal', hubX, 1.06, hubZ, [[0, 0], [0.13, 0.01], [0.15, 0.09], [0.135, 0.17], [0.10, 0.19], [0, 0.19]], 10, 0x2b2926);

  // Split firewood stack beside hearth
  B.at(hubX + 1.05, 0, hubZ - 1.22, -0.5, () => {
    B.box('wood', 0, 0, 0, 0.78, 0.06, 0.44, { col: 0x4b3b2d });
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < 4 - row * 0.5; i++) {
        B.cyl('wood', -0.26 + i * 0.165 + row * 0.06, 0.12 + row * 0.11, sr(-0.02, 0.02), 0.065, 0.06, 0.38, new THREE.Color(0x6e543c).multiplyScalar(sr(0.75, 1.15)).getHex(), 6, PI / 2, sr(-0.04, 0.04));
      }
    }
  });

  // Helper: weathered wooden camp bench with plank seat, backrest & bolted end legs
  const campBench = (x, z, yaw, len = 1.9, hasBack = true) => B.at(x, 0, z, yaw, () => {
    const wc = 0x765e46;
    for (const s of [-1, 1]) {
      B.box('wood', s * (len / 2 - 0.14), 0, 0, 0.08, 0.44, 0.44, { col: 0x4f4030, bevel: 0.008 });
      if (hasBack) B.box('wood', s * (len / 2 - 0.14), 0.44, -0.20, 0.08, 0.52, 0.06, { col: 0x4f4030, tilt: [-0.14, 0, 0], bevel: 0.006 });
    }
    B.box('wood', 0, 0.24, 0, len - 0.36, 0.06, 0.06, { col: 0x463829, bottom: true });
    for (const oz of [-0.12, 0.02, 0.16]) {
      B.box('wood', 0, 0.44, oz, len, 0.042, 0.12, { col: new THREE.Color(wc).multiplyScalar(sr(0.84, 1.12)).getHex(), bevel: 0.006 });
    }
    if (hasBack) {
      B.box('wood', 0, 0.68, -0.22, len, 0.14, 0.036, { col: 0x6b563f, tilt: [-0.14, 0, 0], bevel: 0.005 });
      B.box('wood', 0, 0.85, -0.25, len, 0.14, 0.036, { col: 0x63503b, tilt: [-0.14, 0, 0], bevel: 0.005 });
    }
    B.solid(0, 0, 0, len, hasBack ? 0.92 : 0.48, 0.46, { mat: 'wood' });
  });

  // Mercer's Bench (holds Log 01 near world 19.6, 22.8; Maya's star1 sits on the backrest at 18.95, 23.39!)
  campBench(-2.65, 1.55, 1.25, 1.85, true);
  // David Mercer's yellow lineman hard hat + coiled cable spool beside the west side of his bench (low, never blocks fire!)
  B.at(-3.12, 0, 1.15, 0.3, () => {
    B.geo('metal', new THREE.SphereGeometry(0.125, 10, 8, 0, TAU, 0, PI * 0.55), -0.18, 0.02, 0.32, 0.1, 0.4, 0, 1, 0.92, 1.15, 0xd4aa32);
    B.lathe('wood', -0.22, 0, -0.35, [[0.24, 0], [0.24, 0.04], [0.14, 0.04], [0.14, 0.24], [0.24, 0.24], [0.24, 0.28], [0, 0.28]], 12, 0x7a654b);
    B.cyl('rubber', -0.22, 0.14, -0.35, 0.185, 0.185, 0.18, 0x1d1e1e, 10);
  });
  // Second & third benches arcing around the fire barrel (leaving wide walking corridors!)
  campBench(0.35, 3.65, -0.35 + PI, 1.75, false);
  campBench(1.45, 0.85, -1.7, 1.6, false);

  // Small wooden camp crate with tin mug + brass lantern beside Mercer's bench
  world.slatCrate(-1.95, 0, 0.08, 0.52, 0.42, 0x8e795e, true);
  stormLantern(B, -1.95, 0.60, 0.08, 0);
  B.cyl('metal', -1.80, 0.56, 0.18, 0.04, 0.038, 0.085, 0xa8a69e, 8);

  // Waypoint Signpost at intersection edge near main path (with solid wooden backing boards!)
  B.at(-3.3, 0, -2.5, 0.25, () => {
    B.cyl('wood', 0, 1.12, 0, 0.06, 0.055, 2.24, 0x544434, 6);
    B.box('concrete', 0, 0, 0, 0.26, 0.10, 0.26, { col: 0x727068 });
    const dirPlank = (key, sw, sh, px, py, pz, ry) => B.at(px, py, pz, ry, () => {
      B.box('wood', 0, -sh / 2 - 0.015, -0.016, sw + 0.04, sh + 0.03, 0.028, { col: 0x3b3026, bottom: true });
      addSign(key, sw, sh, 0, 0, 0.002, 0);
      addSign(key + '_b', sw, sh, 0, 0, -0.033, PI);   // the back reads too, arrows turned round
    });
    dirPlank('dir_gate', 0.72, 0.18, -0.34, 1.98, 0.055, 0.05);
    dirPlank('dir_arms', 0.72, 0.18,  0.20, 1.76, 0.055, -0.18);
    dirPlank('dir_med',  0.72, 0.18,  0.34, 1.54, 0.055, -0.35);
    dirPlank('dir_gen',  0.76, 0.18, -0.22, 1.32, 0.055, 0.45);
    B.solid(0, 0, 0, 0.18, 2.2, 0.18, { mat: 'wood', see: 1, cam: 1, nonav: 1, novault: 1 });
  });

  // ==========================================================================
  // 5. STATION 1 — KOWALSKI (ARMORER'S LEAN-TO) bolted to building west wall
  // POSTS.arms = { x: 18.6, z: 16.1, yaw: 2.55 } -> local (-3.4, -5.4)
  // Open front faces West / South-West toward Spawn & Main Gate!
  // ==========================================================================
  const stall = () => B.at(-1.5, 0, -5.4, 0, () => {
    // Lean-to spans local x: -3.2 .. 0 (flush on building wall!), z: -2.1 .. +2.1
    const depth = 3.2, halfZ = 2.05, backH = 2.95, frontH = 2.38;
    // Slight wooden duckboard floor platform inside stall
    B.box('wood', -depth / 2 + 0.1, 0, 0, depth - 0.15, 0.036, halfZ * 2 - 0.1, { col: 0x766550, flat: 1 });
    // Front timber posts on concrete pier blocks + knee braces
    for (const sz of [-1, 1]) {
      B.box('concrete', -depth + 0.1, 0, sz * halfZ, 0.26, 0.12, 0.26, { col: 0x8a887e });
      B.box('wood', -depth + 0.1, 0.12, sz * halfZ, 0.12, frontH - 0.12, 0.12, { col: 0x6d5842, bevel: 0.008 });
      B.solid(-depth + 0.1, 0, sz * halfZ, 0.18, frontH, 0.18, { mat: 'wood', see: 1, cam: 1, nonav: 1, novault: 1 });
      // Diagonal braces
      B.beam('wood', new V3(-depth + 0.1, frontH - 0.55, sz * halfZ), new V3(-depth + 0.58, frontH + 0.06, sz * halfZ), 0.035, 0.035, 0x5c4a38, 4);
      B.beam('wood', new V3(-depth + 0.1, frontH - 0.55, sz * halfZ), new V3(-depth + 0.1, frontH - 0.04, sz * (halfZ - 0.52)), 0.035, 0.035, 0x5c4a38, 4);
    }
    // Front eaves girder & roof rafters
    B.box('wood', -depth + 0.1, frontH - 0.08, 0, 0.12, 0.12, halfZ * 2 + 0.36, { col: 0x62503e, bottom: true });
    B.box('wood', -0.06, backH - 0.08, 0, 0.10, 0.12, halfZ * 2 + 0.36, { col: 0x62503e, bottom: true });
    for (let i = 0; i < 5; i++) {
      const rz = lerp(-halfZ, halfZ, i / 4);
      B.beam('wood', new V3(-0.04, backH, rz), new V3(-depth - 0.22, frontH - 0.04, rz), 0.036, 0.036, 0x604f3d, 4);
    }
    // Layered pitched roof: lighter galvanized corrugated steel deck + sagging olive canvas tarp & valance!
    sagTarp(B, 'corrugated', 8, 18, (i, j) => {
      const u = i / 8, v = j / 18;
      const x = lerp(0.0, -depth - 0.26, u);
      const z = lerp(-halfZ - 0.22, halfZ + 0.22, v);
      return [x, lerp(backH + 0.02, frontH - 0.04, u) + Math.sin(v * PI * 18) * 0.022, z];
    }, 0x8e9285, true);
    pushCanvasGrid(armsTarpList, B, 10, 8, (i, j) => {
      const u = i / 10, v = j / 8; // u: wall(0)->front(1), v: north(0)->south(1)
      const x = lerp(0.0, -depth - 0.34, u);
      const z = lerp(-halfZ - 0.26, halfZ + 0.26, v);
      const base = lerp(backH + 0.08, frontH + 0.01, u);
      const droop = -0.055 * Math.sin(u * PI) * (0.4 + 0.6 * Math.abs(Math.sin(v * PI * 2)));
      const skirt = u > 0.94 ? -(u - 0.94) * 3.2 + 0.02 * Math.cos(v * 26) : 0;
      return [x, base + droop + skirt, z];
    });
    // Open north timber edge with low waist-high kickboard rail so daylight & sightline flow into stall!
    B.at(-depth / 2, 0, -halfZ, 0, () => {
      B.box('wood', 0, 0, 0, depth - 0.06, 0.92, 0.06, { col: 0x7c6850, bevel: 0.008 });
      B.box('wood', 0, 0.92, 0, depth - 0.06, 0.05, 0.12, { col: 0x62513e, bottom: true, bevel: 0.006 });
      B.solid(0, 0, 0, depth, 0.95, 0.12, { mat: 'wood', see: 1, cam: 1, novault: 0 });
    });
    // Armorer's signboard on front valance
    B.box('metal', -depth - 0.06, frontH + 0.08, 0, 0.05, 0.44, 1.85, { col: 0x2a2e24, bottom: true });
    addSign('arms', 1.76, 0.38, -depth - 0.095, frontH + 0.30, 0, -PI / 2);

    // Weapon pegboard & tool rack mounted on furring cleats over the building meter box (x = -0.24)
    for (const cy of [1.14, 2.16]) B.box('wood', -0.12, cy, -0.58, 0.24, 0.05, 2.68, { col: 0x4b3b2c, bottom: true });
    B.box('wood', -0.24, 1.04, -0.58, 0.06, 1.24, 2.75, { col: 0xa28864, bottom: true, bevel: 0.006 });
    for (const fy of [1.04, 2.24]) B.box('wood', -0.27, fy, -0.58, 0.04, 0.05, 2.82, { col: 0x4b3b2c, bottom: true });
    for (const fz of [-1.96, 0.80]) B.box('wood', -0.27, 1.04, fz, 0.04, 1.24, 0.05, { col: 0x4b3b2c, bottom: true });
    // 4 clearly silhouetted rifles/shotguns on warm pegboard backing
    for (let i = 0; i < 4; i++) {
      const rz = -1.52 + i * 0.56;
      const ry = 1.28 + (i % 2) * 0.38;
      // Walnut stock + receiver + mag + brushed steel barrel
      B.box('wood', -0.31, ry, rz - 0.12, 0.045, 0.09, 0.38, { col: 0x825632, bottom: true });
      B.box('metal', -0.31, ry + 0.03, rz + 0.10, 0.05, 0.085, 0.24, { col: 0x4a4f52, bottom: true });
      if (i % 2 === 0) B.box('metal', -0.31, ry - 0.08, rz + 0.12, 0.038, 0.12, 0.065, { col: 0x404548, bottom: true });
      B.cyl('metal', -0.31, ry + 0.075, rz + 0.42, 0.019, 0.015, 0.52, 0x767d82, 6, PI / 2);
      // Peg hooks
      for (const hz of [-0.14, 0.22]) B.box('metal', -0.28, ry - 0.015, rz + hz, 0.06, 0.02, 0.02, { col: 0x525658, bottom: true });
    }
    // Vertical crowbar & fire axe hanging on pegboard edges
    B.cyl('metal', -0.30, 1.72, -1.78, 0.018, 0.018, 0.72, 0xc24030, 6);
    B.box('wood', -0.30, 1.38, 0.46, 0.035, 0.68, 0.048, { col: 0x8e6b46, bottom: true });
    B.box('metal', -0.30, 1.94, 0.50, 0.028, 0.16, 0.20, { col: 0xa4acb2, bottom: true });
    // Heavy armorer's workbench tucked along north wall inside stall (clear of Kowalski!)
    B.box('wood', -1.5, 0.84, -1.55, 2.25, 0.07, 0.72, { col: 0x8e7458, bottom: true, bevel: 0.008 });
    for (const ax of [-2.45, -0.55]) for (const az of [-1.82, -1.28]) {
      B.box('wood', ax, 0, az, 0.08, 0.84, 0.08, { col: 0x624e3a });
    }
    B.solid(-1.5, 0, -1.55, 2.25, 0.92, 0.72, { mat: 'wood' });
    // Steel vise, olive ammo tins, red oil can & spare shell box on bench
    B.box('metal', -2.15, 0.91, -1.35, 0.16, 0.16, 0.22, { col: 0x747e84 });
    B.box('metal', -1.2, 0.91, -1.55, 0.34, 0.21, 0.19, { col: 0x6e7b50 });
    B.box('metal', -0.80, 0.91, -1.62, 0.34, 0.21, 0.19, { col: 0x7c885c, tilt: [0, 0.18, 0] });
    B.cyl('metal', -1.68, 0.975, -1.62, 0.06, 0.042, 0.14, 0xbc3e2e, 8);
    B.box('cloth', -1.52, 0.91, -1.38, 0.22, 0.09, 0.14, { col: 0xb04838 });
    // Warm hanging storm lantern + tucked UV tube fixture (cleanly inside roof deck, zero valance clip!)
    stormLantern(B, -depth + 0.42, frontH - 0.38, 1.25, 0.28);
    uvFixture(B, uvGeos, -depth + 0.46, frontH - 0.16, -0.55, -PI / 2, 0.20, 1.15);
    // Ammo crates neatly stacked along wall south edge
    world.slatCrate(-0.55, 0, 1.55, 0.68, 0.08, 0x9e8f76, true);
    world.slatCrate(-0.58, 0.68, 1.52, 0.52, -0.22, 0x8e8268, true);
    world.slatCrate(-1.35, 0, 1.72, 0.58, 0.3, 0x6e7654, true);
  });
  if (newStall) { unseen(stall); campAdd(world.scene, 'corner'); } else stall();

  // ==========================================================================
  // 6. STATION 2 — DR. REYES (MEDIC'S CANVAS TRIAGE TENT)
  // Tent center: local (+7.2, +3.8), open front faces West (-X) toward hub!
  // POSTS.med = { x: 27.6, z: 25.3, yaw: 1.23 } -> local (+5.6, +3.8)
  // ==========================================================================
  const medTent = () => {
  B.at(7.2, 0, 3.8, 0, () => {
    const hw = 2.25, hd = 2.05; // x: -2.25..+2.25 (mouth at -2.25), z: -2.05..+2.05
    const eaveH = 2.15, peakH = 3.08;
    const canvasCol = 0x9e998b; // weathered medical cream/khaki (blends cleanly with cloth texture)
    const trimCol = 0x827d70;

    // Raised wooden duckboard floor inside tent (dry, clean triage area)
    B.box('wood', 0, 0, 0, hw * 2 - 0.2, 0.045, hd * 2 - 0.2, { col: 0x7f6f5b, flat: 1 });

    // Steel ridge pole + 3 A-frame arches + corner posts (tucked 0.09m inside canvas so zero outer pole poke!)
    B.beam('metal', new V3(-hw + 0.04, peakH - 0.03, 0), new V3(hw - 0.04, peakH - 0.03, 0), 0.034, 0.034, 0x7c8078, 6);
    for (const px of [-hw + 0.06, 0, hw - 0.06]) {
      for (const sz of [-1, 1]) {
        B.cyl('metal', px, (eaveH - 0.03) / 2, sz * (hd - 0.09), 0.030, 0.030, eaveH - 0.03, 0x767a72, 6);
        B.beam('metal', new V3(px, eaveH - 0.03, sz * (hd - 0.09)), new V3(px, peakH - 0.03, 0), 0.024, 0.024, 0x747870, 5);
        if (px !== 0) {
          B.solid(px, 0, sz * hd, 0.14, eaveH, 0.14, { mat: 'metal', see: 1, cam: 1, nonav: 1, novault: 1 });
          // Guy rope + steel stake out from eaves
          B.beam('metal', new V3(px, 0, sz * (hd + 0.95)), new V3(px, 0.22, sz * (hd + 0.90)), 0.014, 0.014, 0x565852, 4);
          sagRope(B, 'cloth', new V3(px, eaveH - 0.02, sz * (hd + 0.08)), new V3(px, 0.18, sz * (hd + 0.90)), 0.04, 0.008, 0xb8af98, 6, 4);
        }
      }
      // Cross tie beam (high at eaveH so plenty of head clearance!)
      if (px < -hw + 0.1) B.beam('metal', new V3(px, eaveH - 0.03, -hd + 0.09), new V3(px, eaveH - 0.03, hd - 0.09), 0.024, 0.024, 0x6e726a, 5);
    }

    // Smooth sagging ridged cream canvas roof (non-repeating medical canvas!)
    for (const s of [-1, 1]) {
      pushCanvasGrid(medCanvasList, B, 12, 8, (i, j) => {
        const u = i / 12, v = j / 8; // u: along X, v: ridge(0)->eave(1)
        const x = lerp(-hw - 0.18, hw + 0.18, u);
        const z = s * lerp(0, hd + 0.16, v);
        const ribSag = -0.05 * Math.sin(u * PI * 2) ** 2 * Math.sin(v * PI);
        const eaveWave = v > 0.9 ? 0.02 * Math.cos(u * PI * 6) : 0;
        const skirtDrop = v > 0.92 ? -(v - 0.92) * 2.2 : 0;
        const y = lerp(peakH, eaveH, v) + ribSag + eaveWave + skirtDrop;
        return [x, y, z];
      });
    }

    // Full cream canvas side walls reaching FLUSH TO y = 0 with subtle wind-inward sag & sandbag skirts
    for (const s of [-1, 1]) {
      pushCanvasGrid(medCanvasList, B, 10, 6, (i, j) => {
        const u = i / 10, v = j / 6; // v: top(0) -> ground(1)
        const x = lerp(-hw, hw, u);
        const y = lerp(eaveH, 0.0, v);
        const sag = -s * 0.035 * Math.sin(u * PI) * Math.sin(v * PI);
        const flare = v > 0.85 ? s * (v - 0.85) * 0.65 : 0;
        return [x, y, s * hd + sag + flare];
      });
      B.solid(0, 0, s * hd, hw * 2, eaveH, 0.12, { mat: 'cloth', novault: 1 });
      // Weighted sandbag ballast along outside base
      shown(() => world.sandbags(0, s * (hd + 0.24), 0, hw * 1.7, 1));
    }
    // Full back cream canvas wall (east side, x = +hw) reaching flush to y = 0 with triangular gable!
    pushCanvasGrid(medCanvasList, B, 8, 8, (i, j) => {
      const u = i / 8, v = j / 8;
      const z = lerp(-hd, hd, u);
      const topY = lerp(peakH, eaveH, Math.abs(u - 0.5) * 2);
      const y = lerp(topY, 0.0, v);
      const sag = -0.025 * Math.sin(u * PI) * Math.sin(v * PI);
      return [hw + sag, y, z];
    });
    B.solid(hw, 0, 0, 0.12, eaveH, hd * 2, { mat: 'cloth', novault: 1 });

    // Front gable transom + tied-back rolled entrance door flaps
    pushCanvasGrid(medCanvasList, B, 8, 3, (i, j) => {
      const u = i / 8, v = j / 3;
      const z = lerp(-hd, hd, u);
      const topY = lerp(peakH, eaveH, Math.abs(u - 0.5) * 2);
      return [-hw - 0.02, lerp(topY, eaveH - 0.08, v), z];
    });
    for (const s of [-1, 1]) {
      // Gathered curtain flap tied cleanly to front corner post
      pushCanvasGrid(medCanvasList, B, 5, 7, (i, j) => {
        const u = i / 5, v = j / 7; // v: top -> ground
        const pinch = 1 - 0.56 * Math.sin(v * PI);
        const z = s * lerp(hd, hd - 0.48 * pinch - 0.10 * v, u);
        return [-hw - 0.04 + 0.04 * Math.sin(u * PI), lerp(eaveH, 0.02, v), z];
      });
      B.beam('cloth', new V3(-hw - 0.02, 1.05, s * hd), new V3(-hw - 0.02, 1.05, s * (hd - 0.28)), 0.016, 0.016, 0x6e5944, 4);
    }

    // Bold medical RED CROSS panels on OUTER roof slopes & south/north outer walls (raised clear of roof sag!)
    for (const s of [-1, 1]) {
      const rc = 0xa82820;
      B.box('cloth', 0, 1.25, s * (hd + 0.055), 0.72, 0.22, 0.016, { col: rc, flat: 1, bottom: true });
      B.box('cloth', 0, 1.00, s * (hd + 0.055), 0.22, 0.72, 0.016, { col: rc, flat: 1, bottom: true });
      // Roof slope cross sitting strictly on OUTER roof face (zero interior bleed!)
      const ang = Math.atan2(peakH - eaveH, hd + 0.16);
      B.box('cloth', 0, (peakH + eaveH) / 2 + 0.085, s * hd * 0.5, 0.90, 0.018, 0.26, { col: rc, tilt: [s * ang, 0, 0], flat: 1, bottom: true });
      B.box('cloth', 0, (peakH + eaveH) / 2 + 0.085, s * hd * 0.5, 0.26, 0.018, 0.90, { col: rc, tilt: [s * ang, 0, 0], flat: 1, bottom: true });
    }
    // Smaller, higher signboard centered inside the front gable so Dr. Reyes is the subject!
    B.box('metal', -hw - 0.05, 2.40, 0, 0.05, 0.30, 1.32, { col: 0x3b3832, bottom: true });
    addSign('med', 1.26, 0.26, -hw - 0.085, 2.55, 0, -PI / 2);

    // --- Triage Tent Interior (cot, IV drip stand, Dr. Vance's ledger desk, supplies!) ---
    // Folding steel medical cot along south wall (z = +1.35)
    B.at(0.45, 0.045, 1.32, 0, () => {
      for (const a of [-0.72, 0.72]) for (const b of [-0.3, 0.3]) {
        B.cyl('metal', a, 0.24, b, 0.018, 0.018, 0.48, 0x707470, 5);
      }
      B.box('metal', 0, 0.46, 0, 1.92, 0.05, 0.78, { col: 0x7a7e78, bottom: true });
      B.box('cloth', 0, 0.51, 0, 1.84, 0.10, 0.72, { col: 0xbcb6a6, bevel: 0.02 });
      B.box('cloth', 0.22, 0.59, 0, 1.24, 0.055, 0.74, { col: 0x5c685e, bevel: 0.015 }); // folded olive wool blanket
      B.box('cloth', -0.68, 0.60, 0, 0.34, 0.11, 0.52, { col: 0xcbc7ba, bevel: 0.025 }); // pillow
      B.solid(0, 0, 0, 1.95, 0.68, 0.80, { mat: 'cloth' });
    });
    // IV drip stand next to cot head
    B.at(-0.55, 0.045, 0.82, 0, () => {
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU;
        B.beam('metal', new V3(0, 0.06, 0), new V3(Math.cos(a) * 0.26, 0.02, Math.sin(a) * 0.26), 0.012, 0.012, 0x808480, 4);
      }
      B.cyl('metal', 0, 0.96, 0, 0.014, 0.012, 1.84, 0x8a8e8a, 6);
      B.beam('metal', new V3(-0.14, 1.86, 0), new V3(0.14, 1.86, 0), 0.008, 0.008, 0x8a8e8a, 4);
      B.box('glass', -0.10, 1.56, 0, 0.09, 0.22, 0.05, { col: 0xaad0d8, bottom: true, flat: 1 });
    });
    // Dr. Reyes' triage ledger desk along north wall (z = -1.38)
    B.at(0.55, 0.045, -1.38, 0, () => {
      B.box('wood', 0, 0.76, 0, 1.75, 0.05, 0.68, { col: 0xa49074, bottom: true, bevel: 0.008 });
      for (const a of [-0.76, 0.76]) for (const b of [-0.26, 0.26]) {
        B.box('metal', a, 0, b, 0.045, 0.76, 0.045, { col: 0x565a56 });
      }
      // Open smudged clinic ledger (STORY_BIBLE.md!)
      B.box('cloth', -0.25, 0.81, 0.04, 0.42, 0.032, 0.30, { col: 0xd0c9b6, tilt: [0, 0.14, 0], flat: 1 });
      B.box('wood', -0.25, 0.81, 0.04, 0.025, 0.038, 0.31, { col: 0x5a3e2e, tilt: [0, 0.14, 0], flat: 1 });
      // White bandage rolls, green medicine bottles, metal tray
      B.cyl('cloth', 0.22, 0.86, -0.10, 0.05, 0.05, 0.10, 0xd8d4c8, 8);
      B.cyl('cloth', 0.34, 0.85, -0.04, 0.045, 0.045, 0.08, 0xd4d0c2, 8);
      for (const [bx, bz, bc] of [[0.52, -0.12, 0x4c7e58], [0.62, -0.02, 0x7c522c], [0.58, 0.12, 0x9aaeb2]]) {
        B.cyl('glass', bx, 0.89, bz, 0.032, 0.026, 0.16, bc, 8);
      }
      B.box('metal', 0.15, 0.81, 0.16, 0.28, 0.024, 0.18, { col: 0x9ea2a0, flat: 1 });
      // Small desk storm lantern
      stormLantern(B, -0.62, 0.89, -0.10, 0);
      B.solid(0, 0, 0, 1.75, 0.86, 0.68, { mat: 'wood' });
    });
    // Hanging warm storm lantern centered under ridge pole (headroom 2.45m!)
    stormLantern(B, -0.85, 2.52, 0, 0.42);
    // Tripod-mounted caged UV decon bar just outside the south mouth corner (clear of doorway!)
    B.at(-hw - 0.55, 0, -1.65, 0, () => {
      B.cyl('metal', 0, 1.32, 0, 0.028, 0.032, 2.64, 0x404442, 6);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU + 0.5;
        B.beam('metal', new V3(0, 0.52, 0), new V3(Math.cos(a) * 0.48, 0.02, Math.sin(a) * 0.48), 0.018, 0.018, 0x3b3e3c, 5);
      }
      uvFixture(B, uvGeos, 0.04, 2.66, 0, -PI / 2, 0.3, 0.95);
    });
    // Stacked medical crates beside east rear corner
    shown(() => world.slatCrate(1.65, 0, -0.5, 0.62, 0.18, 0xbcb6a6, true));
  });
  };
  if (campHas('medtent')) { hidden(medTent); campAdd(world.scene, 'medtent'); } else medTent();

  // ==========================================================================
  // 7. STATION 3 — TESSA (QUARTERMASTER & CH 04 RADIO CORNER)
  // Canopy covers local x: -9.6..-5.4, z: +2.8..+6.4 (open East/NE toward hub!)
  // POSTS.gear = { x: 16.0, z: 25.9, yaw: -1.06 } -> local (-6.0, +4.4)
  // ==========================================================================
  const gearCorner = () => {
  B.at(-7.5, 0, 4.6, 0, () => {
    const hw = 2.1, hd = 1.8; // x: -2.1..+2.1, z: -1.8..+1.8
    const frontH = 2.86, backH = 2.28;
    const tarpCol = 0x6b869c; // distinct weathered pale steel-blue tarp!

    // Wooden platform floor
    B.box('wood', 0, 0, 0, hw * 2 - 0.15, 0.036, hd * 2 - 0.15, { col: 0x726454, flat: 1 });

    // Timber corner posts on concrete pads + knee braces
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const ph = sx > 0 ? frontH : backH;
      B.box('concrete', sx * hw, 0, sz * hd, 0.24, 0.10, 0.24, { col: 0x86847a });
      B.box('wood', sx * hw, 0.10, sz * hd, 0.11, ph - 0.10, 0.11, { col: 0x665542, bevel: 0.008 });
      B.solid(sx * hw, 0, sz * hd, 0.16, ph, 0.16, { mat: 'wood', see: 1, cam: 1, nonav: 1, novault: 1 });
      if (sx > 0) B.beam('wood', new V3(sx * hw, ph - 0.48, sz * hd), new V3(sx * hw - 0.42, ph - 0.02, sz * hd), 0.032, 0.032, 0x5c4c3c, 4);
    }
    // Roof purlins & eaves beams
    B.beam('wood', new V3(hw, frontH, -hd - 0.15), new V3(hw, frontH, hd + 0.15), 0.045, 0.045, 0x60503f, 4);
    B.beam('wood', new V3(-hw, backH, -hd - 0.15), new V3(-hw, backH, hd + 0.15), 0.045, 0.045, 0x60503f, 4);
    for (let i = 0; i < 4; i++) {
      const rz = lerp(-hd, hd, i / 3);
      B.beam('wood', new V3(-hw - 0.18, backH - 0.04, rz), new V3(hw + 0.24, frontH + 0.04, rz), 0.035, 0.035, 0x60503f, 4);
    }

    // Thickened sagging steel-blue tarp roof with grommet valance (no walkway-blocking guy ropes!)
    pushCanvasGrid(gearTarpList, B, 12, 8, (i, j) => {
      const u = i / 12, v = j / 8; // u: back(0) -> front(1), v: north(0) -> south(1)
      const x = lerp(-hw - 0.24, hw + 0.30, u);
      const z = lerp(-hd - 0.22, hd + 0.22, v);
      const base = lerp(backH + 0.05, frontH + 0.06, u);
      const sag = -0.095 * Math.sin(u * PI) * (0.45 + 0.55 * Math.sin(v * PI * 3) ** 2);
      const valance = (u > 0.94 ? -(u - 0.94) * 3.8 : 0) + (v < 0.05 || v > 0.95 ? -0.14 : 0);
      return [x, base + sag + valance + (u > 0.94 ? 0.02 * Math.sin(v * 28) : 0), z];
    });

    // Framed plywood/corrugated windbreak walls (West back & South side) reaching flush to y=0
    B.at(-hw, 0, 0, PI / 2, () => {
      B.sheet('corrugated', 0, 0, 0, hd * 2, backH - 0.04, { col: 0x8a887a, back: true, pitch: 0.22, amp: 0.024 });
      B.solid(0, 0, 0, hd * 2, backH, 0.14, { mat: 'metal', novault: 1 });
    });
    B.at(0, 0, hd, 0, () => {
      B.box('wood', 0, 0, 0, hw * 2 - 0.08, 2.24, 0.08, { col: 0x8a7a64, bevel: 0.008 });
      B.solid(0, 0, 0, hw * 2, 2.24, 0.14, { mat: 'wood', novault: 1 });
    });
    // Signboard on front eaves facing East/NE (positioned cleanly on valance so clearly readable!)
    B.box('metal', hw + 0.06, frontH - 0.18, 0, 0.05, 0.42, 1.96, { col: 0x222c34, bottom: true });
    addSign('gear', 1.88, 0.36, hw + 0.095, frontH + 0.03, 0, PI / 2);

    // Salvage shelving rack along West back wall (x = -1.65)
    B.at(-1.62, 0.036, -0.35, PI / 2, () => {
      const L = 2.4;
      for (const e of [-1, 0, 1]) B.box('metal', e * (L / 2 - 0.05), 0, 0, 0.05, 1.82, 0.48, { col: 0x5d615e });
      for (const sy of [0.18, 0.66, 1.14, 1.62]) {
        B.box('wood', 0, sy, 0, L, 0.036, 0.48, { col: 0x8e7c62, bottom: true });
        for (let k = -2; k <= 2; k++) {
          if (sr() < 0.22) continue;
          const bcol = [0xb89c58, 0x768064, 0xa85e48, 0x52748c, 0xc4bca6][Math.floor(sr(5))];
          B.box('cloth', k * 0.42 + sr(-0.04, 0.04), sy + 0.036, sr(-0.05, 0.05), sr(0.26, 0.36), sr(0.18, 0.32), sr(0.24, 0.34), { col: bcol, tilt: [0, sr(-0.18, 0.18), 0], bevel: 0.008 });
        }
      }
      B.solid(0, 0, 0, L, 1.82, 0.54, { mat: 'metal', novault: 1 });
    });

    // --- TESSA'S TWO-WAY RADIO DESK (STORY_BIBLE.md!) ---
    B.at(-0.35, 0.036, 1.15, 0, () => {
      B.box('wood', 0, 0.78, 0, 1.9, 0.05, 0.74, { col: 0x88745c, bottom: true, bevel: 0.008 });
      for (const a of [-0.84, 0.84]) for (const b of [-0.28, 0.28]) {
        B.box('wood', a, 0, b, 0.065, 0.78, 0.065, { col: 0x4b3f32 });
      }
      // Shortwave transceiver console + glowing amber tuning dial!
      B.box('metal', -0.25, 0.83, 0.08, 0.62, 0.32, 0.36, { col: 0x3a403e, bottom: true, bevel: 0.01 });
      B.box('glow', -0.34, 0.99, -0.105, 0.24, 0.075, 0.016, { col: WARM_DIAL, bottom: true, flat: 1 });
      B.box('glow', -0.10, 0.99, -0.105, 0.06, 0.05, 0.016, { col: WARM_GREEN, bottom: true, flat: 1 });
      for (let d = 0; d < 3; d++) B.cyl('metal', -0.44 + d * 0.14, 0.91, -0.11, 0.025, 0.025, 0.03, 0x7a7e7c, 8, PI / 2);
      // Coiled desk microphone & spare battery pack
      B.cyl('metal', 0.25, 0.85, -0.10, 0.055, 0.04, 0.04, 0x2a2d2c, 8);
      B.beam('metal', new V3(0.25, 0.87, -0.10), new V3(0.22, 1.07, -0.14), 0.012, 0.010, 0x2a2d2c, 5);
      B.geo('metal', new THREE.SphereGeometry(0.028, 7, 6), 0.22, 1.09, -0.14, 0, 0, 0, 1, 1, 1, 0x454946);
      // Spare car battery + orange jumper coil
      B.box('rubber', 0.62, 0.83, 0.12, 0.28, 0.20, 0.18, { col: 0x242628, bottom: true });
      B.box('metal', 0.56, 1.03, 0.12, 0.04, 0.035, 0.04, { col: 0xaa3328, bottom: true });
      B.box('metal', 0.68, 1.03, 0.12, 0.04, 0.035, 0.04, { col: 0x62666a, bottom: true });
      // Warm desk storm lantern
      stormLantern(B, 0.72, 0.91, -0.16, 0);
      B.solid(0, 0, 0, 1.9, 0.88, 0.74, { mat: 'wood' });
    });

    // Tall improvised District 4 Radio Antenna Mast (landmark silhouette!)
    shown(() => {
    B.at(-hw + 0.15, 0, hd + 0.25, 0, () => {
      B.cyl('metal', 0, 3.85, 0, 0.055, 0.028, 7.7, 0x5d6264, 8);
      for (const hy of [5.2, 6.2, 7.1]) {
        const half = lerp(0.95, 0.45, (hy - 5.2) / 1.9);
        B.beam('metal', new V3(-half, hy, 0), new V3(half, hy, 0), 0.014, 0.014, 0x6e7272, 4);
        B.beam('metal', new V3(0, hy, -half * 0.5), new V3(0, hy, half * 0.5), 0.012, 0.012, 0x6e7272, 4);
      }
      // Subtle red aircraft warning beacon at peak
      B.geo('glow', new THREE.SphereGeometry(0.075, 8, 6), 0, 7.75, 0, 0, 0, 0, 1, 1, 1, WARM_RED);
      // Guy wires anchoring mast down to roof & south wall
      sagRope(B, 'rubber', new V3(0, 6.4, 0), new V3(hw, frontH, -hd), 0.12, 0.008, 0x222222, 6, 3);
      sagRope(B, 'rubber', new V3(0, 6.4, 0), new V3(hw, frontH, hd), 0.12, 0.008, 0x222222, 6, 3);
    });
    });

    // Caged UV tube fixture bolted cleanly under front roof beam (no valance clip)
    uvFixture(B, uvGeos, hw - 0.38, frontH - 0.14, -0.35, PI / 2, 0.20, 1.15);
    // Warm hanging lantern at north front post
    stormLantern(B, hw - 0.25, frontH - 0.42, -hd + 0.35, 0.30);
    // Coiled orange extension cable crate just outside Tessa's north corner
    world.slatCrate(1.35, 0, -1.95, 0.62, -0.15, 0x6c6556, true);
    world.barrel(-0.1, -2.0, false, 0xb88f28);
  });
  };
  if (campHas('gear')) { hidden(gearCorner); campAdd(world.scene, 'gear'); } else gearCorner();

  // ==========================================================================
  // 8. GENERATOR BAY (EXACT world.gen position: local -7.4, +8.4)
  // ==========================================================================
  const Gpos = B.world(-7.4, 0, 8.4).clone();
  const genBay = () => {
  B.at(-7.4, 0, 8.4, 0, () => {
    // Raised beveled concrete plinth
    B.box('concrete', 0, 0, 0, 3.15, 0.12, 2.15, { col: 0x6c6a62, bevel: 0.025 });
    // Heavy industrial diesel generator body (brighter weathered yellow-ochre!)
    B.box('metal', 0, 0.12, 0, 2.25, 1.16, 1.12, { col: 0xb59842, solid: true, mat: 'metal', bevel: 0.025 });
    // Top fuel tank & bolted shroud
    B.box('metal', -0.45, 1.28, 0, 1.05, 0.24, 0.88, { col: 0x454640, bottom: true, bevel: 0.015 });
    // Muffler cylinder & bent exhaust stack
    B.cyl('metal', 0.62, 1.48, -0.12, 0.11, 0.11, 0.52, 0x3b3834, 8, 0, PI / 2);
    B.cyl('metal', 0.86, 1.88, -0.12, 0.055, 0.055, 0.84, 0x3b3834, 8);
    // Louvred radiator grille & side service doors
    for (let i = 0; i < 6; i++) B.box('rubber', -0.82 + i * 0.15, 0.42, 0.568, 0.06, 0.56, 0.022, { flat: 1 });
    for (let i = 0; i < 6; i++) B.box('rubber', -0.82 + i * 0.15, 0.42, -0.568, 0.06, 0.56, 0.022, { flat: 1 });
    // Control gauge panel with bright amber/green running LEDs & visible GEN-01 placard
    B.box('metal', 0.55, 0.48, 0.575, 0.56, 0.48, 0.07, { col: 0x2f3230, bevel: 0.008 });
    B.box('glow', 0.40, 0.80, 0.618, 0.08, 0.045, 0.014, { col: WARM_GREEN, bottom: true, flat: 1 });
    B.box('glow', 0.62, 0.80, 0.618, 0.16, 0.065, 0.014, { col: WARM_DIAL, bottom: true, flat: 1 });
    addSign('gen', 0.64, 0.15, 0.55, 0.62, 0.618, 0);
    // Side placard facing East (+X) too!
    addSign('gen', 0.78, 0.18, 1.135, 0.88, 0, PI / 2);
    // Corrugated rain canopy perched on steel angle legs (horizontal grid, keeps clear sightlines!)
    for (const sx of [-1.42, 1.42]) for (const sz of [-0.94, 0.94]) {
      B.cyl('metal', sx, 1.24, sz, 0.036, 0.036, 2.26, 0x454844, 6);
    }
    sagTarp(B, 'corrugated', 16, 6, (i, j) => {
      const u = i / 16, v = j / 6;
      return [lerp(-1.62, 1.62, u), lerp(2.44, 2.24, v) + Math.sin(u * PI * 14) * 0.022, lerp(-1.14, 1.14, v)];
    }, 0x5c605a, true);
    // Low sandbag acoustic shield along north-east corner
    world.sandbags(0.1, -1.4, 0, 2.1, 2);
  });
  world.gen = { p: Gpos.setY(1.1) };
  // Red diesel drums on wooden spill pallet
  B.box('wood', -10.1, 0, 8.8, 1.1, 0.10, 1.8, { col: 0x524232 });
  world.barrel(-10.0, 9.2, false, 0x9b3024);
  world.barrel(-10.1, 8.4, false, 0x9b3024);
  // Small red jerrycan tucked cleanly beside generator plinth (clear of Tessa's guy rope!)
  B.box('metal', -5.55, 0, 9.15, 0.18, 0.38, 0.34, { col: 0x9c2e22, bevel: 0.015 });
  B.box('metal', -5.55, 0.38, 9.15, 0.06, 0.05, 0.18, { col: 0x7c2218, bottom: true });
  };
  if (campHas('generator')) { hidden(genBay); campAdd(world.scene, 'generator'); } else genBay();

  // ==========================================================================
  // 9. INDUSTRIAL UV MASTS (5 perimeter lamps — 1 merged uvBars draw call!)
  // ==========================================================================
  const mastCoords = [
    [-10.6, -9.6, 0.72],   // NW corner (angled SE into yard)
    [-10.6, 5.0,  1.25],   // SW near gate & Tessa (angled ENE)
    [11.85, 12.25, -2.35], // SE corner (tucked flush into corner walls, clears walking view!)
    [10.9,  1.2,  -1.65],  // East flank (angled W)
    [1.0,   12.15, PI],    // South center (tucked back near wall, angled N)
  ];
  for (const [x, z, aimYaw] of mastCoords) {
    B.at(x, 0, z, aimYaw, () => {
      // Concrete bolted base footing
      B.box('concrete', 0, 0, 0, 0.56, 0.22, 0.56, { col: 0x76746c, bevel: 0.025 });
      for (const bx of [-0.18, 0.18]) for (const bz of [-0.18, 0.18]) {
        B.cyl('metal', bx, 0.24, bz, 0.02, 0.02, 0.06, 0x3b3d3a, 6);
      }
      // Tapered galvanized mast + junction box + climbing lugs
      B.cyl('metal', 0, 2.42, 0, 0.095, 0.065, 4.44, 0x565a54, 8);
      B.box('metal', 0, 1.05, 0.11, 0.22, 0.28, 0.12, { col: 0x454944, bevel: 0.008 });
      B.beam('rubber', new V3(0, 0.18, 0.12), new V3(0, 1.05, 0.12), 0.02, 0.02, 0x1b1c1c, 4);
      B.beam('rubber', new V3(0, 1.33, 0.11), new V3(0, 4.55, 0.09), 0.016, 0.016, 0x1b1c1c, 4);
      // Cantilevered steel mounting arm + diagonal gusset strut
      B.beam('metal', new V3(0, 4.56, -0.05), new V3(0, 4.56, 0.62), 0.04, 0.036, 0x4a4e48, 6);
      B.beam('metal', new V3(0, 4.02, 0.06), new V3(0, 4.52, 0.50), 0.022, 0.022, 0x434640, 4);
      // Dual-tube industrial UV fixture with protective wire cage
      uvFixture(B, uvGeos, 0, 4.46, 0.62, 0, 0.28, 1.48);
      B.solid(0, 0, 0, 0.30, 4.6, 0.30, { mat: 'metal', see: 1, cam: 1, nonav: 1, novault: 1 });
      const p = B.world(0, 4.40, 0.62).clone();
      world.sources.push({ p: p.clone().setY(3.85), c: new THREE.Color(0.36, 0.49, 0.94), i: 28, d: 8.5, f: 'uv', cone: world.cones.length });
      world.cones.push({ p, h: 4.35, r: 3.6, uv: 1 });
    });
  }

  // Merge ALL UV glass tubes into ONE single mesh -> 1 draw call (saves 4 draw calls over before!)
  const mergedUvGeo = merge(uvGeos);
  const uvMat = new THREE.MeshBasicMaterial({ color: 0x8866ff });
  const uvMesh = new THREE.Mesh(mergedUvGeo, uvMat);
  uvMesh.matrixAutoUpdate = false;
  world.root.add(uvMesh);
  world.uvBars = [uvMesh];

  // ==========================================================================
  // 10. POWER CABLES FROM GENERATOR -> UV MASTS, TESSA & BUILDING
  // ==========================================================================
  // Main trunk south & west to SW UV mast
  cableRun(B, [[-8.6, 0.16, 8.2], [-9.2, 0.03, 7.6], [-10.5, 0.03, 6.4], [-10.6, 0.03, 5.1], [-10.6, 0.18, 5.0]]);
  // SW UV mast -> north along west wall past gate (over lintel!) -> NW UV mast
  cableRun(B, [[-10.6, 0.22, 4.8], [-11.8, 0.03, 3.6], [-12.2, 0.03, 2.9], [-12.2, 4.18, 2.7], [-12.2, 4.18, -2.7], [-12.2, 0.03, -2.9], [-11.4, 0.03, -6.2], [-10.6, 0.03, -9.5], [-10.6, 0.18, -9.6]]);
  // Generator -> Tessa's radio rig
  cableRun(B, [[-7.4, 0.16, 7.35], [-7.4, 0.03, 6.8], [-7.8, 0.03, 6.2], [-7.8, 0.85, 5.8]]);
  // Generator -> South UV mast -> SE UV mast -> East UV mast
  cableRun(B, [[-6.1, 0.16, 8.8], [-4.8, 0.03, 9.8], [-1.8, 0.03, 11.5], [1.0, 0.03, 12.15], [1.0, 0.18, 12.15]]);
  cableRun(B, [[1.1, 0.03, 12.15], [6.0, 0.03, 12.25], [11.75, 0.03, 12.25], [11.85, 0.18, 12.25]]);
  cableRun(B, [[11.85, 0.03, 12.10], [11.75, 0.03, 6.5], [10.9, 0.03, 1.3], [10.9, 0.18, 1.2]]);
  // Overhead warm camp festoon string lights (catenary wire + emissive amber bulbs — ZERO extra lights!)
  const halos = [];
  const stringLine = (a, b, sag, nBulbs = 6) => {
    const A = new V3(...a), E = new V3(...b);
    sagRope(B, 'rubber', A, E, sag, 0.011, 0x1e1e1c, nBulbs * 2, 3);
    for (let i = 1; i < nBulbs; i++) {
      const t = i / nBulbs;
      const p = A.clone().lerp(E, t);
      p.y -= Math.sin(t * PI) * sag;
      B.cyl('metal', p.x, p.y - 0.02, p.z, 0.016, 0.02, 0.04, 0x2c2a26, 5);
      const w = B.world(p.x, p.y - 0.072, p.z); halos.push(w.x, w.y, w.z);
      B.geo('glow', new THREE.SphereGeometry(0.052, 10, 8), p.x, p.y - 0.072, p.z, 0, 0, 0, 0.76, 1.25, 0.76, WARM_BULB);
    }
  };
  stringLine([-12.3, 4.12, 0.0], [-4.6, 2.48, newStall ? -7.45 : -5.0], 0.45, 7);   // Main Gate -> Kowalski stall
  stringLine([-12.3, 4.12, 1.8], [-5.4, 2.86, 4.2], 0.48, 7);    // Main Gate -> Tessa canopy
  stringLine([-4.6, 2.48, -4.0], [3.0, 2.65, -2.0], 0.38, 7);    // Kowalski -> Shelter Door
  stringLine([3.0, 2.65, -0.4], [4.95, 2.22, 1.8], 0.30, 5);     // Shelter Porch -> Medic Tent north corner (keeps TRIAGE sign clear!)
  stringLine([-5.4, 2.86, 4.2], [4.95, 2.22, 5.8], 0.58, 9);     // Across central hub above fire to tent south corner!

  // A soft glow round each bulb: one draw call, no lights; follows the warm lamps' strength
  {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.2, 'rgba(255,255,255,0.35)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(halos, 3));
    const mat = new THREE.PointsMaterial({ map: new THREE.CanvasTexture(c), color: 0xffa548, size: 0.55, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const pts = new THREE.Points(geo, mat); pts.onBeforeRender = () => { mat.opacity = Math.max(0, U.uStn.value.y - 0.15) * 1.3 + 0.08; }; world.scene.add(pts);
  }

  // ==========================================================================
  // 11. LIVING & SLEEPING TRACES (South sleeping nook, washing line, SE shrine)
  // ==========================================================================
  // South wall sleeping lean-to shifted cleanly EAST of South UV mast (x=1.0) and WEST of SE mourning corner (x=7.75)!
  B.at(5.1, 0, 11.4, 0, () => {
    for (const sx of [-1.95, 1.95]) {
      B.box('wood', sx, 0, -0.95, 0.10, 2.08, 0.10, { col: 0x4f4030 });
      B.solid(sx, 0, -0.95, 0.14, 2.08, 0.14, { mat: 'wood', see: 1, cam: 1, nonav: 1, novault: 1 });
    }
    sagTarp(B, 'cloth', 10, 6, (i, j) => {
      const u = i / 10, v = j / 6;
      const x = lerp(-2.1, 2.1, u);
      const z = lerp(-1.1, 1.55, v);
      const y = lerp(2.08, 2.55, v) - 0.08 * Math.sin(u * PI) * Math.sin(v * PI);
      return [x, y, z];
    }, 0x5c5b48, true);
    // Two wooden shipping pallets + folded blankets + rolled sleeping bags
    for (const [px, col, bcol] of [[-0.95, 0x555c42, 0x6e3a30], [0.95, 0x3b4c58, 0x8a7e64]]) {
      B.box('wood', px, 0, 0.45, 1.25, 0.11, 1.95, { col: 0x63503b, bevel: 0.008 });
      B.box('cloth', px, 0.11, 0.45, 1.05, 0.10, 1.78, { col, bevel: 0.025 });
      B.box('cloth', px + sr(-0.08, 0.08), 0.21, 0.72, 0.96, 0.06, 0.85, { col: bcol, bevel: 0.015 });
      B.box('cloth', px, 0.21, 1.16, 0.56, 0.10, 0.34, { col: 0xaca494, bevel: 0.02 });
      B.cyl('cloth', px + 0.32, 0.21, -0.32, 0.11, 0.11, 0.58, 0x3f4338, 8, 0, PI / 2);
      B.solid(px, 0, 0.45, 1.25, 0.26, 1.95, { mat: 'cloth' });
    }
    stormLantern(B, 0, 0.16, 0.95, 0);
  });

  // Sagging washing line strung from SE corner of Medic Tent toward South Wall pole
  B.cyl('wood', 12.1, 1.22, 10.6, 0.05, 0.045, 2.44, 0x524234, 6);
  world.dreadLine([9.4, 2.05, 5.4], [12.1, 2.35, 10.6], [
    [0.22, 0.85, 0.92, 0x8a8474],
    [0.46, 0.68, 0.78, 0x5c686e],
    [0.72, 0.94, 0.88, 0x7a4c42],
  ]);

  // Quiet SE Mourning Corner framing existing dreadShroud bodies at world (31.4,31.9) & (31.3,30.7) -> local (+9.4, +10.4) & (+9.3, +9.2)
  B.at(9.35, 0, 9.8, 0, () => {
    // Low timber corner posts & sagging rope divider separating mourning area from yard
    const posts = [[-1.6, -2.0], [-1.6, 2.2], [2.2, -2.0]];
    for (const [px, pz] of posts) {
      B.cyl('wood', px, 0.45, pz, 0.055, 0.05, 0.9, 0x4f4030, 6);
    }
    sagRope(B, 'cloth', new V3(-1.6, 0.72, -2.0), new V3(-1.6, 0.72, 2.2), 0.16, 0.018, 0x8c816c, 8, 4);
    sagRope(B, 'cloth', new V3(-1.6, 0.72, -2.0), new V3(2.2, 0.72, -2.0), 0.15, 0.018, 0x8c816c, 8, 4);
    // Two simple wooden markers against the east perimeter wall
    for (const mz of [-0.6, 0.6]) {
      B.box('wood', 2.4, 0, mz, 0.05, 0.78, 0.09, { col: 0x5c4a38, bevel: 0.005 });
      B.box('wood', 2.4, 0.52, mz, 0.04, 0.08, 0.42, { col: 0x5c4a38, bottom: true, bevel: 0.005 });
    }
  });

  // Extra supply crate tucked cleanly beside Medic Tent south corner (existing ammo crate is at local 4.8, 7.2)
  world.crateProp(3.8, 7.4, 0.74);
  world.crateProp(2.9, 7.8, 0.58);
  world.crateProp(-1.1, 9.6, 0.68);
  world.crateProp(-0.3, 9.8, 0.56);

  // Subtle loose papers & ash scattered around central hub (on slab y=0.012)
  world.papers(-1.2, 2.6, 2.2, 6);
  world.papers(2.4, -0.8, 1.8, 5);

  // ==========================================================================
  // 12. EMIT CANVAS MESHES + SIGN ATLAS MESH + PUDDLE SHEEN MESH
  // ==========================================================================
  for (const [list, mt] of [
    [medCanvasList, makeCanvasMat('#c2b9a2', '#b6ac94', '#9e947e', '#807660', 7741, 0.09)],
    [armsTarpList, makeCanvasMat('#667056', '#5a634b', '#4e5641', '#424938', 9027, 0.07)],
    [gearTarpList, makeCanvasMat('#627b90', '#546b7f', '#485d6e', '#3c4e5c', 8113, 0.07)],
  ]) {
    if (list.length > 0) {
      const cm = new THREE.Mesh(merge(list), mt);
      cm.castShadow = true;
      cm.receiveShadow = true;
      cm.matrixAutoUpdate = false;
      world.root.add(cm);
    }
  }
  if (signList.length > 0) {
    const geos = [];
    for (const s of signList) pushSign(geos, signAtlas.uv, s.key, s.sw, s.sh, s.m4);
    const signMesh = new THREE.Mesh(merge(geos), signAtlas.mat);
    signMesh.receiveShadow = true;
    signMesh.matrixAutoUpdate = false;
    world.root.add(signMesh);
  }
  if (puddleList.length > 0) {
    const pGeo = merge(puddleList);
    const pMat = new THREE.MeshStandardMaterial({
      color: 0x161a1c,
      roughness: 0.09,
      metalness: 0.55,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const pMesh = new THREE.Mesh(pGeo, pMat);
    pMesh.position.set(22, 0.15, 21.5);
    pMesh.receiveShadow = true;
    pMesh.renderOrder = 2;
    pMesh.matrixAutoUpdate = false;
    pMesh.updateMatrix();
    world.root.add(pMesh);
  }
}
