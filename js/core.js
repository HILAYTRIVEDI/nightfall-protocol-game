import * as THREE from 'three';

/* ============================================================================
   1. CORE UTILITIES
   ========================================================================== */
const V3 = THREE.Vector3, PI = Math.PI, TAU = PI * 2;
const $ = (s) => document.querySelector(s);
const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));     // framerate-independent smoothing
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > PI) d -= TAU; if (d < -PI) d += TAU; return d; };
const fmt = (s) => { s = Math.max(0, Math.floor(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const rand = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
/** Deterministic RNG so the district layout is the same every load. */
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const _v1 = new V3(), _v2 = new V3(), _v3 = new V3(), _v4 = new V3(), _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m1 = new THREE.Matrix4(), _c1 = new THREE.Color();
const UP = new V3(0, 1, 0), DOWN = new V3(0, -1, 0);


export { $, DOWN, PI, TAU, UP, V3, _c1, _m1, _q1, _q2, _v1, _v2, _v3, _v4, angDiff, clamp, damp, fmt, lerp, mulberry, pick, rand, sstep };
