import { PI, TAU, V3, _v1, clamp, damp, lerp, mulberry, rand, sstep } from './core.js';
import { dr } from './geometry.js';
import { M } from './materials.js';
import { Physics } from './physics.js';

/* ============================================================================
   11. AUDIO — everything synthesised; positional sounds go through PannerNodes
   Graph: voices → (panner) → bus ─┬→ muffle low-pass → compressor → out
                                   └→ generated-impulse reverb ─┘
   ========================================================================== */
/* ---- offline foley: every clip is computed sample by sample into a small mono buffer while the title screen is up ---- */
const FSR = 24000;                                               // throats and scraping metal carry nothing useful above 12 kHz
const curveAt = (c, t) => { let i = 1; while (i < c.length - 1 && c[i][0] < t) i++; const a = c[i - 1], b = c[i]; return lerp(a[1], b[1], clamp((t - a[0]) / (b[0] - a[0] || 1))); };
/** Two-pole band-pass (constant peak gain), retuned in place. */
class Reso {
  constructor() { this.x1 = this.x2 = this.y1 = this.y2 = 0; }
  tune(f, bw) { const w = TAU * Math.min(f, FSR * .46) / FSR, al = Math.sin(w) * Math.sinh(Math.min(3, Math.log(2) / 2 * (bw / f * 1.44) * w / Math.sin(w))), a0 = 1 + al; this.b = al / a0; this.a1 = -2 * Math.cos(w) / a0; this.a2 = (1 - al) / a0; return this; }
  run(x) { const y = this.b * (x - this.x2) - this.a1 * this.y1 - this.a2 * this.y2; this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y; return y; }
}
/** Remove DC, bring the loudest 120 ms to `lv` RMS, soft-limit, fade both ends. */
function finishClip(d, lv = .2, fade = .012) {
  let x = 0, y = 0; for (let i = 0; i < d.length; i++) { const v = d[i]; y = v - x + .995 * y; x = v; d[i] = y; }
  const w = FSR * .12 | 0; let e = 0, m = 1e-9; for (let i = 0; i < d.length; i++) { e += d[i] * d[i]; if (i >= w) e -= d[i - w] * d[i - w]; if (e > m) m = e; }
  const k = lv / Math.sqrt(m / Math.min(w, d.length)), n = Math.min(d.length >> 1, fade * FSR | 0); for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] * k * 1.05) * Math.min(1, i / n, (d.length - 1 - i) / n); return d;
}
/** Mouth shapes: formants of a loose, unarticulated adult jaw. */
const MOUTH = { uh: [560, 1080, 2350, 3400], ah: [760, 1240, 2500, 3500], oh: [440, 820, 2300, 3300], mm: [270, 900, 2150, 3200], eh: [620, 1650, 2550, 3600], hh: [900, 1500, 2900, 4100] };
/**
 * A damaged throat. Glottal pulses with cycle-by-cycle jitter, period doubling and false-fold rattle, breath that leaks
 * through while the folds are open, fluid bubbling behind the tongue, then a vocal tract that drifts between mouth shapes.
 * o: dur, f [[t, Hz]...], amp [[t, 0..1]...], air [[t, 0..1]...], m [mouth...], tract (length), jit, sub, oq, rattle, wet (bubbles/s), drive, crack (voice breaks/s)
 */
function throat(seed, o) {
  const r = mulberry(seed * 7919 + 13), n = o.dur * FSR | 0, d = new Float32Array(n), F = [0, 1, 2, 3].map(() => new Reso()), chest = new Reso().tune(125 / (o.tract || 1) * 1.05, 90), G = [1, .62, .34, .2], K = 1 / (o.tract || 1), oq = o.oq || .5, M = o.m.map(k => MOUTH[k]);
  let ph = 0, per = 1, amp = 1, cyc = 0, ck = 1, cu = 0, dr = 0, ra = 0, rb = 0, f0 = 80, A = 0, B = 0, hp = 0, bl = 0; const bub = []; let nextB = o.wet ? -Math.log(r() + 1e-6) / o.wet : 9;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    if (i % 24 === 0) {
      dr += (r() - .5) * .02 - dr * .012; if (o.crack) { if (cu > 0) { if ((cu -= .001) <= 0) ck = 1; } else if (r() < o.crack * .001) { cu = .03 + r() * .11; ck = r() < .6 ? .5 + r() * .2 : 1.2 + r() * .35; } } f0 = curveAt(o.f, t) * (1 + dr) * ck; A = curveAt(o.amp, t); B = curveAt(o.air, t);
      const q = t * (M.length - 1), a = M[Math.min(M.length - 1, q | 0)], b = M[Math.min(M.length - 1, (q | 0) + 1)], u = sstep(0, 1, q - (q | 0)), wob = 1 + dr * .9; for (let k = 0; k < 4; k++) F[k].tune(lerp(a[k], b[k], u) * K * wob, 90 + k * 65 + B * 90);
    }
    ph += f0 * per / FSR; if (ph >= 1) { ph -= 1; cyc++; per = 1 + (r() - .5) * 2 * (o.jit || .04); amp = (1 - (o.jit || .04) * 2.2 * r()) * (cyc & 1 ? 1 - (o.sub || 0) : 1); }
    const u = ph / oq, open = u < 1, puls = open ? (2 * u - 3 * u * u) : 0, w = r() * 2 - 1; hp = w - bl; bl += (w - bl) * .35;
    ra += (r() * 2 - 1 - ra) * .008; rb += (ra - rb) * .008; const gate = 1 - (o.rattle || 0) * clamp(.5 + rb * 55);   // phlegm: slow random valve at roughly 10 to 30 Hz
    let x = (puls * amp * A * 1.5 + hp * B * (open ? .5 : .22)) * gate;
    if (i / FSR > nextB) { nextB += -Math.log(r() + 1e-6) / o.wet; if (bub.length < 5) bub.push({ p: 0, f: 190 + r() * 420, g: (.3 + r() * .7) * Math.max(A, B), k: 1 / (FSR * (.007 + r() * .02)), up: 1 + r() * .0007 }); }
    let wt = 0; for (let k = bub.length - 1; k >= 0; k--) { const b = bub[k]; b.p += b.f / FSR; b.f *= b.up; wt += Math.sin(TAU * b.p) * b.g; b.g *= 1 - b.k; if (b.g < .01) bub.splice(k, 1); }
    x += wt * .5; let y = chest.run(x) * .5; for (let k = 0; k < 4; k++) y += F[k].run(x) * G[k] * (k & 1 ? -1 : 1); d[i] = Math.tanh(y * (o.drive || 3)) + wt * .06;
  }
  return finishClip(d, o.lv || .2);
}
/** Two throats at once: a second, lower one lags behind the first. */
function layered(seed, o, p, g = .6) { const a = throat(seed, o), b = throat(seed + 500, { ...o, ...p }), n = Math.min(a.length, b.length), s = FSR * .035 | 0; for (let i = s; i < n; i++) a[i] += b[i - s] * g; return finishClip(a, o.lv || .2); }
/** Struck or scraped object: excitation fed through a bank of decaying modes [Hz, seconds, gain]. */
function modal(d, modes, lv, dry = 0) { const S = modes.map(([f, T, g]) => ({ a: 2 * Math.exp(-6.9 / (T * FSR)) * Math.cos(TAU * f / FSR), b: -Math.exp(-13.8 / (T * FSR)), g: g * Math.sin(TAU * f / FSR), y1: 0, y2: 0 })); for (let i = 0; i < d.length; i++) { const x = d[i]; let o = x * dry; for (const s of S) { const y = x * s.g + s.a * s.y1 + s.b * s.y2; s.y2 = s.y1; s.y1 = y; o += y; } d[i] = o; } return finishClip(d, lv, .004); }
const FOLEY = {
  creak(seed) {   // stick-slip: a loaded sheet or gantry grinding, slowing, letting go
    const r = mulberry(seed), n = FSR * (1.6 + r() * 1.6) | 0, d = new Float32Array(n); let ph = 0, f = 30 + r() * 30, k = 0; for (let i = 0; i < n; i++) { const t = i / n; if (i % 240 === 0) { f = clamp(f + (r() - .5) * 9, 9, 95); k = Math.sin(PI * t) * (.35 + .65 * clamp(Math.sin(t * 9 + seed) + .5)); } ph += f / FSR; if (ph > 1) { ph -= 1 + r() * .25; d[i] = k * (.5 + r()); } d[i] += (r() - .5) * .012 * k; }
    const b = 170 + r() * 160; return modal(d, [[b, .35, 1], [b * 2.13, .3, .9], [b * 3.71, .22, .8], [b * 5.47, .16, .5], [b * 8.3, .1, .35], [b * 11.9, .07, .2]], .16);
  },
  shutter(seed) {   // something heavy meets a roller shutter; the slats chatter afterwards
    const r = mulberry(seed), n = FSR * 1.7 | 0, d = new Float32Array(n); let t = .01, g = 1, q = .16; while (t < 1.2 && g > .03) { const s = t * FSR | 0; for (let i = 0; i < 90 && s + i < n; i++) d[s + i] += (r() * 2 - 1) * g * Math.exp(-i / 22); t += q * (.6 + r() * .6); q *= .74; g *= .62; } return modal(d, [[71, .3, 2.2], [118, .4, 1.8], [203, .5, 1.2], [317, .45, 1], [498, .36, .8], [742, .3, .6], [1130, .22, .45], [1720, .16, .35], [2630, .1, .2]], .22, .15);
  },
  car(seed) {   // body panel oil-canning, loose glass
    const r = mulberry(seed), n = FSR * .9 | 0, d = new Float32Array(n); for (let i = 0; i < 260; i++) d[i + 120] += (r() * 2 - 1) * Math.exp(-i / 60); for (let k = 0; k < 7; k++) { const s = FSR * (.05 + r() * .4) | 0; for (let i = 0; i < 30; i++) d[s + i] += (r() * 2 - 1) * .09; } return modal(d, [[58, .22, 3], [94, .26, 2.4], [163, .2, 1.3], [287, .15, .8], [610, .09, .4], [3400, .06, .08], [5200, .05, .05]], .22, .1);
  },
  wood(seed) { const r = mulberry(seed), n = FSR * .7 | 0, d = new Float32Array(n); for (const [t, g] of [[.005, 1], [.14 + r() * .1, .45]]) for (let i = 0; i < 200; i++) d[(t * FSR | 0) + i] += (r() * 2 - 1) * g * Math.exp(-i / 40); return modal(d, [[84, .16, 2.4], [171, .12, 1.6], [334, .08, 1], [705, .05, .5]], .2, .2); },
  step(seed, soft) {   // bare or split-shoed foot on grit
    const r = mulberry(seed), n = FSR * .22 | 0, d = new Float32Array(n); let l = 0, p = 0; for (let i = 0; i < n; i++) { const t = i / FSR, w = r() * 2 - 1; l += (w - l) * (soft ? .12 : .2); p += (62 - t * 90) / FSR; d[i] = Math.sin(TAU * p) * Math.exp(-t * 34) * (soft ? .35 : .7) + l * Math.exp(-t * 42) * 1.5 + (r() < .02 ? w * Math.exp(-t * 16) * .55 : 0) + (t > .03 ? w * .07 * Math.exp(-(t - .03) * 30) : 0); } return finishClip(d, .16, .002);
  },
  drag(seed) {   // the side of a shoe pulled over wet grit
    const r = mulberry(seed), n = FSR * (.42 + r() * .25) | 0, d = new Float32Array(n); let l = 0, q = 0, g = 0; for (let i = 0; i < n; i++) { const t = i / n, w = r() * 2 - 1; l += (w - l) * .32; q += (l - q) * .06; if (i % 200 === 0) g = .45 + r() * .55; d[i] = (l - q) * Math.sin(PI * Math.pow(t, .7)) * g + (r() < .012 ? w * .8 * Math.sin(PI * t) : 0); } return finishClip(d, .12, .02);
  },
  click(seed) {   // stalker: glottis snapping shut on an empty throat, uneven bursts
    const r = mulberry(seed), n = FSR * (.8 + r() * .5) | 0, d = new Float32Array(n), F = [new Reso().tune(820, 130), new Reso().tune(1580, 190), new Reso().tune(3100, 350)]; let t = .02, gap = .085; while (t < n / FSR - .08) { const s = t * FSR | 0, g = .5 + r() * .5; for (let i = 0; i < 40; i++) d[s + i] += (r() * 2 - 1) * g * Math.exp(-i / 7); gap = clamp(gap * (.7 + r() * .55), .022, .13); t += gap; if (r() < .1) t += .16; } for (let i = 0; i < n; i++) { const x = d[i] + (r() - .5) * .012; d[i] = F[0].run(x) + F[1].run(x) * .8 + F[2].run(x) * .45; } return finishClip(d, .13);
  },
  flies(seed) {   // three insects, each wandering in pitch and distance; 7 s, closed into a loop by a cross-fade
    const r = mulberry(seed), L = FSR * 7, X = FSR | 0, a = new Float32Array(L + X), B = [0, 1, 2].map(k => ({ p: r(), f: 165 + k * 27, v: 0, g: 0, t: 0 })); for (let i = 0; i < a.length; i++) { let x = 0; for (const b of B) { if (i % 480 === 0) { b.f = clamp(b.f + (r() - .5) * 14, 140, 260); b.t = clamp(b.t + (r() - .5) * .5, 0, 1); } b.g += (b.t - b.g) * .0006; b.p += b.f / FSR; if (b.p > 1) b.p -= 1; x += (b.p < .22 ? 1 - b.p * 4.5 : (b.p - .22) * .4 - .15) * b.g; } a[i] = x; } const d = a.slice(0, L); for (let i = 0; i < X; i++) { const k = i / X; d[i] = a[i] * Math.sqrt(k) + a[L + i] * Math.sqrt(1 - k); } let h = 0; for (let i = 0; i < L; i++) { h += (d[i] - h) * .08; d[i] -= h; } const k = .12 / Math.sqrt(d.reduce((s, v) => s + v * v, 0) / L); for (let i = 0; i < L; i++) d[i] = Math.tanh(d[i] * k); return d;
  },
  lamp(seed) {   // ballast losing its arc: buzz, two stutters, a tick of cooling metal
    const r = mulberry(seed), n = FSR * 2.4 | 0, d = new Float32Array(n); let on = 1, l = 0; for (let i = 0; i < n; i++) { const t = i / FSR; if (i % 480 === 0) on = t < .7 ? 1 : t < 1.7 ? (r() < .55 ? 1 : .08) : 0; l += (on - l) * .01; const b = Math.sin(TAU * 100 * t); d[i] = (Math.sign(b) * Math.pow(Math.abs(b), .3) * .3 + (r() - .5) * .5 * Math.abs(b)) * l; } for (const s of [1.95, 2.13]) for (let i = 0; i < 700; i++) d[(s * FSR | 0) + i] += Math.sin(TAU * 4300 * i / FSR) * Math.exp(-i / 90) * .4; return finishClip(d, .1);
  },
};
/** [bank name, takes, maker]. Every archetype has its own anatomy, not just its own pitch. */
const VOICE_BANK = (() => {
  // every take bends the authored contour its own way: pitch points, timing, the order of mouth shapes
  const vary = (o, r) => { const w = .75 + r() * .6, j = (c, k) => c.map(([t, v], i) => [i && i < c.length - 1 ? Math.pow(t, w) : t, v * (1 + (r() - .5) * k)]); return { ...o, f: j(o.f, .3), amp: j(o.amp, .3), m: r() < .4 ? o.m.slice().reverse() : o.m, tract: (o.tract || 1) * (.95 + r() * .1) }; };
  const T = (o, two) => (s) => { const r = mulberry(s * 104729), q = vary(o(r), r); return two ? layered(s, q, two) : throat(s, q); }, env = (a, h, r) => [[0, 0], [a, 1], [h, r], [1, 0]], br = (a, b) => [[0, 0], [.16, a], [.4, a * .5], [.5, .03], [.66, b], [.86, b * .6], [1, 0]];
  const S = { tract: 1.04, m: ['uh', 'oh', 'mm'], jit: .13, sub: .4, oq: .4, rattle: .55, wet: 14 }, R = { tract: .97, m: ['hh', 'eh', 'ah'], jit: .16, sub: .25, crack: 3, oq: .62, rattle: .4, wet: 7 }, B = { tract: 1.36, m: ['oh', 'ah', 'oh'], jit: .12, sub: .5, oq: .45, rattle: .6, wet: 18 }, K = { tract: 1.1, m: ['hh', 'eh', 'hh'], jit: .2, sub: .3, crack: 4, oq: .7, rattle: .35, wet: 5 };
  return [
    ['shambler.idle', 5, T(r => ({ ...S, dur: 1.5 + r() * 1.3, f: [[0, 44], [.25, 58 + r() * 24], [.7, 52 + r() * 14], [1, 32]], amp: [[0, 0], [.2, .5], [.5, 1], [.8, .55], [1, 0]], air: [[0, 0], [.1, .22], [.75, .3], [1, 0]], lv: .15 }))],
    ['shambler.alert', 3, T(r => ({ ...S, dur: 1.25 + r() * .5, f: [[0, 62], [.22, 118 + r() * 30], [.6, 104 + r() * 20], [1, 48]], amp: env(.12, .7, .8), air: env(.05, .8, .45), m: ['oh', 'ah', 'uh'], rattle: .42, drive: 5, lv: .22 }), { f: [[0, 40], [.4, 62], [1, 34]], m: ['mm', 'oh'] })],
    ['shambler.attack', 3, T(r => ({ ...S, dur: .75 + r() * .25, f: [[0, 80], [.3, 150 + r() * 35], [1, 60]], amp: env(.1, .6, .9), air: env(.05, .7, .7), m: ['mm', 'ah', 'eh'], drive: 6, lv: .25 }))],
    ['shambler.hurt', 2, T(r => ({ ...S, dur: .42 + r() * .15, f: [[0, 128], [.3, 96], [1, 50]], amp: env(.06, .5, .6), air: env(.04, .6, .6), m: ['ah', 'uh'], lv: .2 }))],
    ['shambler.die', 3, T(r => ({ ...S, dur: 1.7 + r() * .5, f: [[0, 92], [.3, 60], [.7, 36], [1, 22]], amp: [[0, 0], [.06, 1], [.35, .6], [.8, .3], [1, 0]], air: [[0, .1], [.2, .3], [.6, .5], [1, 0]], m: ['ah', 'uh', 'mm'], wet: 26, lv: .19 }))],
    ['shambler.breath', 4, T(r => ({ ...S, dur: 1.9 + r() * .5, f: [[0, 38], [1, 30]], amp: [[0, 0], [.48, 0], [.6, .55], [.85, .35], [1, 0]], air: br(.55, .8), m: ['hh', 'uh', 'oh'], rattle: .5, wet: 11, lv: .13 }))],
    ['runner.idle', 4, T(r => ({ ...R, dur: .8 + r() * .7, f: [[0, 90], [.3, 150 + r() * 50], [1, 80]], amp: [[0, 0], [.3, .6], [.7, .45], [1, 0]], air: br(.9, .8), lv: .13 }))],
    ['runner.alert', 3, T(r => ({ ...R, dur: 1 + r() * .4, f: [[0, 150], [.18, 330 + r() * 70], [.6, 390 + r() * 80], [1, 170]], amp: env(.08, .75, .9), air: env(.04, .8, .85), m: ['eh', 'ah', 'hh'], drive: 7, lv: .24 }), { f: [[0, 80], [.4, 128], [1, 70]], m: ['oh', 'ah'] })],
    ['runner.attack', 3, T(r => ({ ...R, dur: .5 + r() * .25, f: [[0, 180], [.3, 360 + r() * 90], [1, 200]], amp: env(.08, .65, .9), air: env(.05, .7, .95), drive: 7, lv: .25 }))],
    ['runner.hurt', 2, T(r => ({ ...R, dur: .3 + r() * .1, f: [[0, 340], [.4, 260], [1, 130]], amp: env(.08, .5, .6), air: env(.05, .6, .8), lv: .19 }))],
    ['runner.die', 2, T(r => ({ ...R, dur: 1.1 + r() * .4, f: [[0, 300], [.3, 170], [1, 52]], amp: env(.05, .4, .5), air: env(.05, .7, .7), wet: 20, lv: .19 }))],
    ['runner.breath', 4, T(r => ({ ...R, dur: .75 + r() * .2, f: [[0, 110], [1, 84]], amp: [[0, 0], [.55, .02], [.7, .32], [1, 0]], air: br(.95, 1), lv: .14 }))],
    ['brute.idle', 4, T(r => ({ ...B, dur: 2 + r() * .9, f: [[0, 26], [.4, 41 + r() * 8], [1, 24]], amp: [[0, 0], [.25, .8], [.7, .8], [1, 0]], air: [[0, 0], [.2, .3], [.8, .4], [1, 0]], lv: .18 }))],
    ['brute.alert', 2, T(r => ({ ...B, dur: 1.9 + r() * .4, f: [[0, 40], [.25, 88 + r() * 16], [.65, 78], [1, 34]], amp: env(.12, .75, .9), air: env(.08, .8, .6), drive: 7, lv: .27 }), { f: [[0, 24], [.4, 42], [1, 22]] })],
    ['brute.attack', 2, T(r => ({ ...B, dur: 1.2 + r() * .3, f: [[0, 60], [.3, 108], [1, 42]], amp: env(.08, .7, .9), air: env(.05, .7, .8), drive: 7, lv: .27 }))],
    ['brute.hurt', 2, T(r => ({ ...B, dur: .55, f: [[0, 84], [1, 40]], amp: env(.08, .5, .6), air: env(.05, .5, .5), lv: .2 }))],
    ['brute.die', 2, T(r => ({ ...B, dur: 2.5, f: [[0, 82], [.3, 52], [1, 18]], amp: env(.05, .5, .6), air: env(.05, .7, .7), wet: 28, lv: .22 }))],
    ['brute.breath', 3, T(r => ({ ...B, dur: 2.5 + r() * .5, f: [[0, 30], [1, 24]], amp: [[0, 0], [.5, .04], [.65, .7], [.85, .5], [1, 0]], air: br(.7, .9), lv: .16 }))],
    ['stalker.idle', 4, FOLEY.click],
    ['stalker.alert', 3, T(r => ({ ...K, dur: 1.4 + r() * .3, f: [[0, 120], [.5, 230 + r() * 60], [.8, 520 + r() * 120], [1, 260]], amp: [[0, 0], [.45, .18], [.62, 1], [.88, .8], [1, 0]], air: [[0, 0], [.2, .7], [.5, 1], [.9, .8], [1, 0]], drive: 6, lv: .23 }))],
    ['stalker.attack', 3, T(r => ({ ...K, dur: .7 + r() * .2, f: [[0, 300], [.25, 640 + r() * 140], [1, 240]], amp: env(.07, .7, .8), air: env(.04, .8, 1), drive: 7, lv: .25 }))],
    ['stalker.hurt', 2, T(r => ({ ...K, dur: .5, f: [[0, 560], [1, 210]], amp: env(.06, .5, .6), air: env(.04, .6, .9), lv: .2 }))],
    ['stalker.die', 2, T(r => ({ ...K, dur: 1.9, f: [[0, 520], [.3, 260], [1, 60]], amp: env(.05, .4, .45), air: env(.05, .8, .7), wet: 14, lv: .2 }))],
    ['stalker.breath', 4, T(r => ({ ...K, dur: 1.5 + r() * .5, f: [[0, 90], [1, 60]], amp: [[0, 0], [.6, 0], [.75, .22], [1, 0]], air: br(1, .7), lv: .12 }))],
    ['man.grunt', 3, T(r => ({ dur: .24 + r() * .08, tract: 1, m: ['uh', 'oh'], f: [[0, 138], [.3, 124], [1, 88]], amp: env(.12, .5, .7), air: env(.06, .7, .4), jit: .03, oq: .55, lv: .2 }))],
    ['far.moan', 4, T(r => ({ dur: 2.6 + r() * 1.4, tract: 1, m: ['mm', 'oh', 'uh', 'mm'], f: [[0, 120], [.3, 172 + r() * 50], [.55, 150 + r() * 40], [1, 92]], amp: [[0, 0], [.3, .8], [.7, .6], [1, 0]], air: [[0, 0], [.3, .25], [1, 0]], jit: .05, sub: .15, crack: 1.2, rattle: .25, oq: .6, lv: .18 }))],
    ['far.scream', 3, T(r => ({ dur: 1.5 + r() * .9, tract: .88, m: ['ah', 'eh', 'ah', 'uh'], f: [[0, 420], [.12, 830 + r() * 190], [.55, 760 + r() * 240], [.8, 520], [1, 230]], amp: env(.06, .7, .8), air: env(.05, .8, .5), jit: .1, sub: .3, crack: 5, oq: .62, drive: 5, lv: .22 }))],
    ['far.howl', 3, T(r => ({ dur: 3 + r() * .9, tract: 1.12, m: ['oh', 'ah', 'oh', 'mm'], f: [[0, 96], [.3, 290 + r() * 90], [.65, 250 + r() * 60], [1, 74]], amp: [[0, 0], [.25, .8], [.7, .8], [1, 0]], air: env(.2, .8, .5), jit: .11, sub: .45, crack: 2.5, rattle: .35, lv: .2 }))],
    ['step', 4, (s) => FOLEY.step(s)], ['pad', 3, (s) => FOLEY.step(s, 1)], ['drag', 4, FOLEY.drag], ['creak', 4, FOLEY.creak], ['shutter', 2, FOLEY.shutter], ['car', 2, FOLEY.car], ['wood', 2, FOLEY.wood], ['lamp', 2, FOLEY.lamp], ['flies', 1, FOLEY.flies],
  ];
})();
const fin = (v, fb = 0) => Number.isFinite(v) ? v : fb;
const pos = (v, fb = 1) => Number.isFinite(v) && v > 0 ? v : fb;
const safeDisc = (n) => { if (n) try { n.disconnect(); } catch {} };
const safeStop = (n, t) => { if (n && n.stop) try { t === undefined ? n.stop() : n.stop(t); } catch {} };
const setParam = (p, v, t, tc) => { if (!p || !Number.isFinite(v) || !Number.isFinite(t)) return; try { tc === undefined ? p.setValueAtTime(v, t) : p.setTargetAtTime(v, t, Number.isFinite(tc) && tc > 0 ? tc : .02); } catch {} };
const setVal = (p, v, fb) => { if (!p) return; const x = Number.isFinite(v) ? v : fb; if (!Number.isFinite(x)) return; try { p.value = x; } catch {} };
class AudioSys {
  constructor() { this.ctx = null; this.muted = false; this.voices = 0; this.hb = 0; this.fear = null; this.gen = 0; this.recoveries = 0; this.recoverAt = 0; this.watchT = 0; this.silentT = 0; this.lastCtxT = -1; this.stallT = 0; this.onRecover = null; this._bedNodes = []; this._bedSrcs = []; this._poolNodes = []; this._wakeBound = false; this._wBuf = new Float32Array(512); this.rn = mulberry(Date.now() | 0); this.bankInit(); }
  bindWake() {
    if (this._wakeBound) return; this._wakeBound = true;
    const wake = () => { const c = this.ctx; if (c && (c.state === 'suspended' || c.state === 'interrupted')) this.unlock(); };
    for (const ev of ['keydown', 'pointerdown', 'touchstart']) window.addEventListener(ev, wake, { passive: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
  }
  unlock() {
    this.bindWake();
    if (this.ctx) { if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); } return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = this.ctx = new AC(), sr = c.sampleRate;
    const nb = (s, f) => { const b = c.createBuffer(1, sr * s | 0, sr), d = b.getChannelData(0); f(d); return b; };
    this.white = nb(2, d => { for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }); this.brown = nb(6, d => { let l = 0; for (let i = 0; i < d.length; i++) { l = (l + (Math.random() * 2 - 1) * .02) / 1.02; d[i] = l * 3.5; } const n = sr * .5 | 0; for (let i = 0; i < n; i++) { const t = i / n; d[i] = d[i] * t + d[d.length - n + i] * (1 - t); } });
    const ir = c.createBuffer(2, sr * 2.6 | 0, sr); for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); let l = 0; for (let i = 0; i < d.length; i++) { const t = i / d.length; l = lerp(l, Math.random() * 2 - 1, .5 * (1 - t) + .06); d[i] = l * Math.pow(1 - t, 2.6) * (i < 700 ? i / 700 : 1); } for (const e of [.043, .071, .113, .19]) d[(e + ch * .006) * sr | 0] += .7; } this.ir = ir;
    const sc = new Float32Array(2049); for (let i = 0; i < 2049; i++) { const v = (i / 1024 - 1) * 4, a = Math.abs(v); sc[i] = a < .6 ? v : Math.sign(v) * (.6 + .38 * Math.tanh((a - .6) / .38)); } this.scCurve = sc;
    const k = new Float32Array(512); for (let i = 0; i < 512; i++) k[i] = Math.tanh((i / 256 - 1) * 5); this.curve = k;
    c.addEventListener('statechange', () => { if ((c.state === 'suspended' || c.state === 'interrupted') && !this.muted) { const p = c.resume(); if (p && p.catch) p.catch(() => {}); } else if (c.state === 'running') { this.lastCtxT = c.currentTime; this.stallT = 0; if (this.onRecover) this.onRecover('resume'); } });
    this.buildMaster(); this.ambience();
  }
  buildMaster() {
    const c = this.ctx; if (!c) return;
    if (this._master) for (const n of this._master) safeDisc(n);
    this.gen++;
    this.out = c.createGain(); this.out.gain.value = this.muted ? 0 : .85;
    this.comp = c.createDynamicsCompressor(); this.comp.threshold.value = -16; this.comp.ratio.value = 5; this.comp.attack.value = .003; this.comp.release.value = .22;
    this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 20000; this.lp.Q.value = .4;
    this.bus = c.createGain(); this.bus.connect(this.lp); this.lp.connect(this.comp); this.comp.connect(this.out);
    const pre = c.createGain(), sc = c.createWaveShaper(); pre.gain.value = .25; sc.curve = this.scCurve; this.out.connect(pre); pre.connect(sc); sc.connect(c.destination);
    const rv = c.createConvolver(); rv.buffer = this.ir; this.rev = c.createGain(); this.rev.gain.value = .5; this.rev.connect(rv); rv.connect(this.lp);
    this.an = c.createAnalyser(); this.an.fftSize = 512; this.out.connect(this.an);
    this._master = [this.bus, this.lp, this.comp, this.out, pre, sc, this.rev, rv, this.an];
    this.silentT = 0;
  }
  /** Rebuild the master chain and persistent beds after NaN poisoning or prolonged unexplained silence. */
  recover(reason) {
    const c = this.ctx; if (!c) return;
    const now = performance.now(); if (now - this.recoverAt < 2000) return;
    this.recoverAt = now; this.recoveries++; console.warn('Audio watchdog recovery:', reason);
    this.hushAll();
    for (const s of this._bedSrcs) { safeStop(s); safeDisc(s); }
    for (const n of this._bedNodes) safeDisc(n);
    for (const n of this._poolNodes) safeDisc(n);
    this._bedSrcs.length = 0; this._bedNodes.length = 0; this._poolNodes.length = 0;
    this.voices = 0; this.duckT = 0;
    this.buildMaster(); this.ambience();
    if (c.state === 'suspended' || c.state === 'interrupted') { const p = c.resume(); if (p && p.catch) p.catch(() => {}); }
    if (this.onRecover) this.onRecover(reason);
  }
  watch(dt, s) {
    const c = this.ctx; if (!c) return;
    if (c.state === 'suspended' || c.state === 'interrupted') { this.silentT = 0; this.stallT = 0; return; }
    if (c.state !== 'running') return;
    if (c.currentTime === this.lastCtxT) { this.stallT += dt; if (this.stallT > 2.5 && !s.paused) { this.stallT = 0; this.hushAll(); this.recover('stalled'); } return; }
    this.lastCtxT = c.currentTime; this.stallT = 0;
    if ((this.watchT += dt) < .25) return; this.watchT = 0;
    if (!Number.isFinite(this.lp.frequency.value)) { this.recover('bad-lp-param'); return; }
    if (!this.muted && (!Number.isFinite(this.out.gain.value) || this.out.gain.value < .01)) setParam(this.out.gain, .85, c.currentTime, .03);
    if (!this.an || this.muted || s.paused) { this.silentT = 0; return; }
    this.an.getFloatTimeDomainData(this._wBuf);
    let sum = 0;
    for (let i = 0; i < this._wBuf.length; i++) { const v = this._wBuf[i]; if (!Number.isFinite(v)) { this.recover('nan-output'); return; } sum += v * v; }
    if (sum < 1e-12 && this.out.gain.value > .2) { this.silentT += .25; if (this.silentT > 3) { this.silentT = 0; this.recover('silent-output'); } } else this.silentT = 0;
  }
  ambience() {   // three persistent beds: wind, low city drone, rain. Never recreated, only re-gained.
    const c = this.ctx, bSrc = this._bedSrcs, bNod = this._bedNodes, loop = (b, ty, f, q) => { const s = c.createBufferSource(); s.buffer = b; s.loop = true; const fl = c.createBiquadFilter(); fl.type = ty; fl.frequency.value = f; fl.Q.value = q; const g = c.createGain(); g.gain.value = 0; s.connect(fl); fl.connect(g); g.connect(this.bus); s.start(); bSrc.push(s); bNod.push(fl, g); return { fl, g }; };
    this.wind = loop(this.brown, 'bandpass', 320, .8); this.wind2 = loop(this.brown, 'bandpass', 900, 5); this.rainBed = loop(this.white, 'highpass', 2400, .3); this.rainLow = loop(this.brown, 'lowpass', 700, .3);
    this.poolInit(); this.bedInit();
    this.genG = c.createGain(); this.genG.gain.value = 0; this.genP = this.pan(new V3(14.6, 1, 29.9), 3, 1.5); const go = c.createOscillator(); go.type = 'square'; go.frequency.value = 37; const gl = c.createBiquadFilter(); gl.type = 'lowpass'; gl.frequency.value = 190; const gt = c.createGain(); gt.gain.value = .5; const lf = c.createOscillator(); lf.frequency.value = 12.3; const lg = c.createGain(); lg.gain.value = .4; lf.connect(lg); lg.connect(gt.gain); go.connect(gl); gl.connect(gt); gt.connect(this.genG); this.genG.connect(this.genP); this.genP.connect(this.bus); go.start(); lf.start(); bSrc.push(go, lf); bNod.push(this.genG, this.genP, gl, gt, lg);
  }
  pan(p, ref = 3, roll = 1.3) { const n = this.ctx.createPanner(); n.panningModel = 'HRTF'; n.distanceModel = 'inverse'; n.refDistance = pos(ref, 3); n.rolloffFactor = fin(roll, 1.3); n.maxDistance = 400; const x = fin(p && p.x), y = fin(p && p.y), z = fin(p && p.z); if (n.positionX) { n.positionX.value = x; n.positionY.value = y; n.positionZ.value = z; } else n.setPosition(x, y, z); return n; }
  own(g, nodes) { g._np = { ref: 0, nodes, gen: this.gen }; return g; }
  retire(d) { const o = d && d._np; if (!o) return; if (--o.ref <= 0) { for (const n of o.nodes) safeDisc(n); o.nodes.length = 0; } }
  /** Output node for a one-shot at world position p (or centred when p is null). */
  dest(p, wet = .15, ref, roll) { const c = this.ctx, g = c.createGain(), owned = [g], wv = fin(wet, 0); if (p) { const n = this.pan(p, ref, roll); owned.push(n); g.connect(n); n.connect(this.bus); if (wv) { const w = c.createGain(); w.gain.value = wv; owned.push(w); n.connect(w); w.connect(this.rev); } } else { g.connect(this.bus); if (wv) { const w = c.createGain(); w.gain.value = wv; owned.push(w); g.connect(w); w.connect(this.rev); } } return this.own(g, owned); }
  ok(pri = 0) { return this.ctx && this.ctx.state === 'running' && !this.muted && (pri ? this.voices < 80 : this.voices < 44); }
  track(s, owned, d) { const g0 = this.gen; this.voices++; if (d && d._np) d._np.ref++; let done = false; const fin1 = () => { if (done) return; done = true; if (this.gen === g0) this.voices = Math.max(0, this.voices - 1); if (owned) for (const x of owned) safeDisc(x); if (d) this.retire(d); }; s.onended = fin1; return fin1; }
  noise(d, t, o) { const c = this.ctx, t0 = Math.max(c.currentTime, fin(t, c.currentTime)), dur = Math.max(.005, fin(o.dur, .05)), a = Math.min(Math.max(.001, fin(o.a, .002)), dur * .95), s = c.createBufferSource(); s.buffer = o.brown ? this.brown : this.white; s.playbackRate.value = pos(o.rate, 1); const f = c.createBiquadFilter(); f.type = o.type || 'bandpass'; const f0 = Math.max(10, pos(o.f, 1000)); setParam(f.frequency, f0, t0); if (o.f2) { try { f.frequency.exponentialRampToValueAtTime(Math.max(10, pos(o.f2, f0)), t0 + dur); } catch {} } f.Q.value = Math.max(.01, pos(o.q, .7)); const g = c.createGain(); setParam(g.gain, 0, t0); try { g.gain.linearRampToValueAtTime(fin(o.g, 0), t0 + a); g.gain.exponentialRampToValueAtTime(.0001, t0 + dur); } catch {} s.connect(f); f.connect(g); g.connect(d); const done = this.track(s, [s, f, g], d); try { s.start(t0, Math.random() * 1.2); s.stop(t0 + dur + .02); } catch { done(); } }
  tone(d, t, o) { const c = this.ctx, t0 = Math.max(c.currentTime, fin(t, c.currentTime)), dur = Math.max(.005, fin(o.dur, .05)), a = Math.min(Math.max(.001, fin(o.a, .002)), dur * .95), s = c.createOscillator(); s.type = o.type || 'sine'; const f0 = Math.max(1, pos(o.f, 220)); setParam(s.frequency, f0, t0); if (o.f2) { try { s.frequency.exponentialRampToValueAtTime(Math.max(1, pos(o.f2, f0)), t0 + dur); } catch {} } const g = c.createGain(); setParam(g.gain, 0, t0); try { g.gain.linearRampToValueAtTime(fin(o.g, 0), t0 + a); g.gain.exponentialRampToValueAtTime(.0001, t0 + dur); } catch {} s.connect(g); g.connect(d); const done = this.track(s, [s, g], d); try { s.start(t0); s.stop(t0 + dur + .02); } catch { done(); } }
  /* weapons */
  pistol(p) { if (!this.ok(1)) return; this.duckT = 0.16; const t = this.ctx.currentTime, d = this.dest(p, .5, 6); this.noise(d, t, { f: 2600, f2: 500, dur: .16, g: 1.5, q: .5 }); this.noise(d, t, { type: 'highpass', f: 4200, dur: .035, g: 1.1 }); this.tone(d, t, { f: 190, f2: 48, dur: .13, g: 1.3 }); this.noise(d, t + .02, { type: 'lowpass', f: 900, f2: 160, dur: .5, g: .35 }); this.click(p, .05, 2600, .1); }
  shotgun(p) { if (!this.ok(1)) return; this.duckT = 0.3; const t = this.ctx.currentTime, d = this.dest(p, .75, 9); this.noise(d, t, { type: 'lowpass', f: 5200, f2: 240, dur: .42, g: 2.3 }); this.noise(d, t, { type: 'highpass', f: 3000, dur: .05, g: 1.3 }); this.tone(d, t, { f: 120, f2: 30, dur: .34, g: 2.2 }); this.noise(d, t + .04, { type: 'lowpass', f: 600, f2: 90, dur: 1.1, g: .6, brown: 1 }); }
  click(p, w = 0, f = 2200, g = .3) { if (!this.ok()) return; const t = this.ctx.currentTime + w, d = this.dest(p, .05); this.noise(d, t, { f, dur: .03, g: g * 1.6, q: 3 }); this.tone(d, t, { type: 'square', f: f * .4, f2: f * .2, dur: .02, g: g * .3 }); }
  dry() { this.click(null, 0, 3100, .3); }
  pump() { this.click(null, 0, 900, .6); this.click(null, .05, 1600, .35); this.click(null, .19, 1100, .6); this.click(null, .22, 2100, .4); }
  mag(k) { k === 0 ? (this.click(null, 0, 1300, .4), this.click(null, .04, 2400, .2)) : k === 1 ? (this.click(null, 0, 700, .6), this.click(null, .02, 1700, .5)) : (this.click(null, 0, 1900, .4), this.click(null, .09, 2500, .55)); }
  shell() { this.click(null, 0, 1000, .4); this.click(null, .06, 1800, .3); }
  clink(p, big, n) { if (!this.ok()) return; const t = this.ctx.currentTime, d = this.dest(p, .1, 1.5); if (big) this.noise(d, t, { f: 1300, dur: .05, g: .3, q: 4 }); else for (const f of [4100, 6300, 8900]) this.tone(d, t, { f: f * rand(.94, 1.06), dur: .12 - n * .03, g: .07 / (n + 1) }); }
  whoosh(h) { if (!this.ok()) return; const t = this.ctx.currentTime; this.noise(this.dest(null, .03), t, { f: 260, f2: h ? 1100 : 800, dur: .26, g: .7, a: .09, q: 1.2 }); }
  thud(p, metal, head) { if (!this.ok(1)) return; const t = this.ctx.currentTime, d = this.dest(p, .15, 3.5); this.tone(d, t, { f: 130, f2: 38, dur: .16, g: 1.4 }); this.noise(d, t, { type: 'lowpass', f: 1500, f2: 200, dur: .14, g: 1.1 }); if (head) for (let i = 0; i < 5; i++) this.noise(d, t + i * .013 * rand(.6, 1.4), { f: rand(1400, 3600), dur: .03, g: .8, q: 3 }); else this.noise(d, t + .02, { f: 480, f2: 200, dur: .16, g: .7, q: 2 }); if (metal) for (const f of [523, 1187, 1894, 3110]) this.tone(d, t, { f: f * rand(.98, 1.02), dur: .3, g: .06 }); }
  clang(p) { if (!this.ok(1)) return; const t = this.ctx.currentTime, d = this.dest(p, .35, 4); for (const [f, g] of [[412, .3], [977, .25], [1630, .2], [2741, .14], [4120, .08]]) this.tone(d, t, { f: f * rand(.97, 1.03), dur: .55, g }); this.noise(d, t, { f: 3000, dur: .05, g: .9 }); }
  impact(p, m) { if (!this.ok()) return; if (m === 'metal') { const t = this.ctx.currentTime, d = this.dest(p, .15, 3); for (const f of [1700, 3300]) this.tone(d, t, { f: f * rand(.8, 1.2), f2: f * .7, dur: .2, g: .12 }); this.noise(d, t, { f: 4000, dur: .04, g: .5 }); } else this.noise(this.dest(p, .1, 3), this.ctx.currentTime, { f: 1400, f2: 300, dur: .09, g: .6 }); }
  flesh(p) { if (!this.ok()) return; const t = this.ctx.currentTime, d = this.dest(p, .05, 3); this.noise(d, t, { type: 'lowpass', f: 1100, f2: 180, dur: .11, g: 1 }); this.noise(d, t + .03, { f: 2200, f2: 700, dur: .09, g: .25, q: 2 }); }
  gore(p) { if (!this.ok(1)) return; const t = this.ctx.currentTime, d = this.dest(p, .1, 4); this.noise(d, t, { type: 'lowpass', f: 2600, f2: 140, dur: .3, g: 1.6 }); for (let i = 0; i < 6; i++) this.noise(d, t + rand(.25), { f: rand(500, 1800), f2: 240, dur: .07, g: .45, q: 4 }); }
  /* movement: level 0 crouch · 1 walk · 2 sprint */
  step(p, lv, surf, own) { if (!this.ok()) return; const t = this.ctx.currentTime, d = this.dest(own ? null : p, own ? .03 : .06, 2), g = [.07, .22, .46][lv]; this.noise(d, t, { type: 'lowpass', f: [420, 700, 1050][lv] * (surf === 'metal' ? 2 : 1), f2: 120, dur: [.07, .1, .12][lv], g: g * 1.5 }); this.noise(d, t + .015, { f: surf === 'tiles' ? 2600 : 3800, dur: .05, g: g * .35, q: .6 }); if (lv) this.tone(d, t, { f: 88, f2: 42, dur: .08, g: g * .8 }); if (surf === 'metal') this.tone(d, t, { f: 310, f2: 260, dur: .16, g: g * .3 }); }
  brute(p) { if (!this.ok()) return; const t = this.ctx.currentTime, d = this.dest(p, .25, 6); this.tone(d, t, { f: 72, f2: 26, dur: .26, g: 1 }); this.noise(d, t, { type: 'lowpass', f: 300, f2: 70, dur: .2, g: .9 }); }
  land(h) { if (!this.ok()) return; const t = this.ctx.currentTime, d = this.dest(null, .04); this.tone(d, t, { f: 100, f2: 38, dur: .14, g: .5 + h * .06 }); this.noise(d, t, { type: 'lowpass', f: 800, f2: 120, dur: .13, g: .5 }); }
  cloth() { if (this.ok()) this.noise(this.dest(null, .02), this.ctx.currentTime, { f: 900, f2: 1800, dur: .22, g: .22, a: .06 }); }
  grunt(g = .4) { if (this.ok(1)) { const d = this.dest(null, .1), s = this.ctx.createBufferSource(); setVal(d.gain, fin(g, .4) * 1.6, .64); s.buffer = this.clip('man.grunt'); s.playbackRate.value = .95 + this.rn() * .1; s.connect(d); const done = this.track(s, [s], d); try { s.start(); } catch { done(); } } }
  /* ---- clip bank: one take per idle slice, so the title screen never stalls; anything asked for early is made on the spot ---- */
  bankInit() { this.bank = {}; this.todo = []; let s = 11; for (const [k, n, f] of VOICE_BANK) { this.bank[k] = { f, s, a: new Array(n).fill(null), last: -1 }; for (let i = 0; i < n; i++) this.todo.push([k, i]); s += 17; } const go = () => { const q = this.todo.shift(); if (!q) return; this.take(q[0], q[1]); setTimeout(go, 12); }; setTimeout(go, 400); }
  take(k, i) { const B = this.bank[k]; if (B.a[i]) return B.a[i]; const d = B.f(B.s + i), b = new AudioBuffer({ length: d.length, numberOfChannels: 1, sampleRate: FSR }); b.copyToChannel(d, 0); return B.a[i] = b; }
  /** A take that was not the last one played. */
  clip(k) { const B = this.bank[k], n = B.a.length; let i = Math.floor(this.rn() * n); if (i === B.last) i = (i + 1) % n; B.last = i; return this.take(k, i); }
  /* ---- fixed pools of positioned mouths and feet. A channel follows a live position, darkens with distance and behind walls; nothing is allocated per sound but its buffer source ---- */
  poolInit() {
    this.vox = this.ctx.createGain(); this.vox.connect(this.bus); this.duckT = 0; this._poolNodes.push(this.vox);
    const c = this.ctx, mk = (ref, roll) => { const g = c.createGain(), lp = c.createBiquadFilter(), n = this.pan(new V3(0, -90, 0), ref, roll), w = c.createGain(); lp.type = 'lowpass'; lp.Q.value = .3; g.connect(lp); lp.connect(n); n.connect(this.vox); n.connect(w); w.connect(this.rev); this._poolNodes.push(g, lp, n, w); return { g, lp, n, w, src: null, p: null, hy: 0, pri: 0, lv: 0, occ: 1, ct: 0, x: 0, y: 0, z: 0, far: 0 }; };
    this.mouths = Array.from({ length: 10 }, () => mk(3.2, 1.35)); this.soles = Array.from({ length: 6 }, () => mk(1.8, 1.4)); this.ears = new V3(); this.ear2 = new V3();
  }
  /** Play buffer b from channel pool L at p. o: g gain, hy height above p, pri 0..3, rate, wet, far (bypass occlusion: already distant), hold (do not follow). */
  emit(L, b, p, o) {
    if (!L || !b || !p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) return null;
    const c = this.ctx, t = c.currentTime; let q = null; for (const k of L) if (!k.src) { q = k; break; } if (!q) { for (const k of L) if (k.pri < o.pri && (!q || k.pri < q.pri)) q = k; if (!q) return null; q.src.onended = null; safeStop(q.src); safeDisc(q.src); q.src = null; }
    q.p = o.hold ? null : p; q.hy = fin(o.hy, 0); q.x = p.x; q.y = p.y + q.hy; q.z = p.z; q.pri = o.pri || 0; q.lv = fin(o.g, 0); q.far = fin(o.far, 0); q.ct = 0; this.place(q, true); setParam(q.w.gain, fin(o.wet ?? .16, .16), t);
    const s = c.createBufferSource(); s.buffer = b; s.playbackRate.value = pos(o.rate, 1); s.connect(q.g); q.src = s; s.onended = () => { safeDisc(s); if (q.src === s) { q.src = null; q.p = null; } }; try { s.start(t); } catch { safeDisc(s); q.src = null; q.p = null; return null; } return q;
  }
  /** Position every frame; muffling (distance and one line-of-sight ray) a few times a second. */
  place(q, now) {
    const n = q.n, t = this.ctx.currentTime, set = (a, v, k) => { if (!Number.isFinite(v)) return; if (now) { try { a.cancelScheduledValues(t); a.setValueAtTime(v, t); } catch {} } else setParam(a, v, t, k); }; if (q.p && Number.isFinite(q.p.x) && Number.isFinite(q.p.y) && Number.isFinite(q.p.z)) { q.x = q.p.x; q.y = q.p.y + q.hy; q.z = q.p.z; }
    if (n.positionX) { set(n.positionX, q.x, .02); set(n.positionY, q.y, .02); set(n.positionZ, q.z, .02); } else if (Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z)) n.setPosition(q.x, q.y, q.z);
    if ((q.ct -= .0166) > 0) return; q.ct = .16; const E = this.ears, d = Math.hypot(q.x - E.x, q.y - E.y, q.z - E.z); if (!Number.isFinite(d)) return; const blocked = !q.far && d > 1.2 && !Physics.los(E, this.ear2.set(q.x, q.y, q.z)); q.occ = blocked ? .5 : 1;
    set(q.lp.frequency, q.far ? pos(q.far, 1500) : Math.max(260, 11000 * Math.exp(-d / 17) * (blocked ? .16 : 1)), .08); set(q.g.gain, fin(q.lv * q.occ, 0), .08);
  }
  speaking(p) { if (!this.mouths) return null; for (const q of this.mouths) if (q.src && q.p === p) return q; return null; }
  hushAll() { if (this.ctx && this.mouths && this.soles) for (const L of [this.mouths, this.soles]) for (const q of L) if (q.src) { q.src.onended = null; safeStop(q.src); safeDisc(q.src); q.src = null; q.p = null; } }
  /** p is the zombie's own live position, so the voice travels with it. */
  zombie(type, kind, p, g = 1) {
    const hot = kind === 'attack' || kind === 'alert' || kind === 'die'; if (!this.ok(hot) || !p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) return; const E = this.ears, d = Math.hypot(p.x - E.x, p.z - E.z), t = this.ctx.currentTime;
    if (kind === 'idle') { if (d > 11) { if (t < this.idleAt) return; this.idleAt = t + 2.5 + this.rn() * (6 + 9 * (1 - (this.fear ? fin(this.fear.tension) : 0))); } if (this.speaking(p)) return; }      // distant chatter is rationed: silence is what makes one voice matter
    else { const q = this.speaking(p); if (q) { if (q.pri >= 2 && !hot) return; const old = q.src; q.src = null; q.p = null; old.onended = () => safeDisc(old); safeStop(old, t + .02); } }
    const big = type === 'brute', near = clamp(1 - d / 9); this.emit(this.mouths, this.clip(type + '.' + kind), p, { g: g * (big ? .82 : .62) * (kind === 'breath' ? 1.3 : hot ? 1.1 : 1), hy: { shambler: 1.55, runner: 1.4, brute: 1.8, stalker: 1.35 }[type], pri: hot ? 3 : kind === 'breath' ? 1 + (near > .5) : kind === 'hurt' ? 2 : near > .3 ? 2 : 0, rate: .93 + this.rn() * .14, wet: kind === 'breath' ? .04 : hot ? .3 : .18 });
  }
  foot(type, p, k) { if (!this.ok()) return; const drag = k === 'drag'; this.emit(this.soles, this.clip(drag ? 'drag' : type === 'stalker' || type === 'runner' ? 'pad' : 'step'), p, { g: drag ? .85 : { shambler: 1.3, runner: 2.4, brute: 2, stalker: 1.1 }[type], hy: .05, pri: 0, rate: (type === 'brute' ? .72 : type === 'runner' ? 1.08 : .95) + this.rn() * .12, wet: .05, hold: 1 }); }
  /** Something far off: k names the clip, d metres away at bearing a. Air and rubble have already taken the top end. */
  distant(k, a, d, g, f = 1500) { if (!this.ok()) return; const E = this.ears; this.emit(this.mouths, this.clip(k), _v1.set(E.x + Math.cos(a) * d, 5, E.z + Math.sin(a) * d), { g: g * .6, pri: 1, rate: .9 + this.rn() * .18, wet: .9, far: f, hold: 1 }); }
  at(k, p, g, wet = .4) { if (!this.ok()) return; this.emit(this.mouths, this.clip(k), p, { g, pri: 1, rate: .92 + this.rn() * .16, wet, hold: 1 }); }
  /* ---- the bed: noise pressed through narrow resonances (wire, girder, bowed sheet) over a sub. All levels are random walks; nothing loops at an audible length ---- */
  bedInit() {
    const c = this.ctx, bSrc = this._bedSrcs, bNod = this._bedNodes, src = (b, r) => { const s = c.createBufferSource(); s.buffer = b; s.loop = true; s.playbackRate.value = r; s.start(0, this.rn() * 1.5); bSrc.push(s); return s; }, res = (s, f, q, ty = 'bandpass') => { const b = c.createBiquadFilter(), g = c.createGain(); b.type = ty; b.frequency.value = f; b.Q.value = q; g.gain.value = 0; for (const x of s) x.connect(b); b.connect(g); bNod.push(b, g); return { b, g, f, v: 0, to: 0, t: 0 }; };
    const N = [src(this.white, .83), src(this.white, .617)], W = [src(this.brown, .91), src(this.brown, .673)]; this.bedG = c.createGain(); this.bedG.connect(this.bus); const wet = c.createGain(); wet.gain.value = .5; this.bedG.connect(wet); wet.connect(this.rev); bNod.push(this.bedG, wet);
    this.wires = [412, 634, 987].map((f, i) => res(N, f, 34 + i * 10)); this.bowed = [103.8, 110.6, 155.4, 164.9, 233.1, 311.7].map(f => res(N, f, 55)); this.air = res(W, 95, .5, 'lowpass'); for (const q of [...this.wires, ...this.bowed, this.air]) q.g.connect(this.bedG);
    this.subs = [31.2, 33.1, 46.6].map(f => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = f; g.gain.value = 0; o.connect(g); g.connect(this.bedG); o.start(); bSrc.push(o); bNod.push(g); return { o, g, f, v: 0, to: 0, t: 0 }; });
    this.flyP = this.pan(new V3(0, -90, 0), 1.1, 1.9); this.flyG = c.createGain(); this.flyG.gain.value = 0; const fl = src(this.take('flies', 0), 1); this.flyS = fl; fl.connect(this.flyG); this.flyG.connect(this.flyP); this.flyP.connect(this.bus); bNod.push(this.flyG, this.flyP); this.gu = { v: .6, to: .6, t: 0 }; this.idleAt = 0;
  }
  /** One step of a slow random walk: new target every lo..hi seconds, approached at rate k. */
  walk(q, dt, lo, hi, k) { if ((q.t -= dt) <= 0) { q.t = lo + this.rn() * (hi - lo); q.to = this.rn(); } q.v = damp(q.v, q.to, k, dt); return q.v; }
  bed(dt, s, sg, ind, on) {
    const F = this.fear, T = F && s.alive ? clamp(fin(F.tension)) : 0, h = 1 - (F ? clamp(fin(F.hush)) : 0) * .93, rel = F ? clamp(fin(F.relief)) : 0, nt = clamp(fin(s.night)), day = 1 - nt, k = .5, G = this.walk(this.gu, dt, 2.5, 9, .45), gu = .25 + G * .95, o = ind * on * h;
    sg(this.wind.g.gain, (.13 * day + .1 * nt * (.35 + rel * .5)) * gu * o, k); sg(this.wind.fl.frequency, 200 + G * 290, 1); sg(this.wind2.g.gain, .05 * nt * G * G * o, k); sg(this.wind2.fl.frequency, 520 + G * 560, 1);
    for (const q of this.wires) { sg(q.g.gain, (day * .75 + .16) * G * G * this.walk(q, dt, 2, 8, .6) * 1.2 * o, k); sg(q.b.frequency, q.f * (.9 + G * .2 + q.v * .05), 1.2); }
    for (let i = 0; i < this.bowed.length; i++) { const q = this.bowed[i], v = this.walk(q, dt, 4, 15, .3), open = clamp(T * 1.75 - i * .13); sg(q.g.gain, v * v * open * (.55 + .6 * nt) * (1 - i * .06) * 1.7 * on * h * (1 - rel), .9); sg(q.b.frequency, q.f * (1 + (v - .5) * .035), 2); }
    sg(this.air.g.gain, (.045 * day + .012) * (.6 + this.walk(this.air, dt, 5, 14, .2) * .5) * on * h, 1);
    for (const q of this.subs) { const v = this.walk(q, dt, 5, 16, .25); sg(q.g.gain, (.005 + T * T * (.02 + .024 * nt)) * (.35 + v * .65) * on * h * (1 - rel * .8), .8); sg(q.o.frequency, q.f * (.97 + v * .06), 2); }
    const P = F && F.flyAt && Number.isFinite(F.flyAt.x) && Number.isFinite(F.flyAt.y) && Number.isFinite(F.flyAt.z) ? F.flyAt : null; sg(this.flyG.gain, P ? .6 * day * on * (1 - clamp(fin(F.rainy))) : 0, .5); if (P) { const q = this.flyP, w = this.wires[0].v; if (q.positionX) { sg(q.positionX, P.x + (w - .5) * .8, .4); sg(q.positionY, P.y + .5, .4); sg(q.positionZ, P.z + (G - .5) * .8, .4); } else q.setPosition(P.x, P.y + .5, P.z); sg(this.flyS.playbackRate, .94 + w * .12, .6); }
  }
  /** Per frame: channels follow their owners; a crowd shares one loudness budget, and a gunshot briefly deafens you to all of it. */
  follow(dt) { let n = 0; this.duckT = Math.max(0, (this.duckT || 0) - fin(dt)); for (const q of this.mouths) if (q.src) { n++; this.place(q); } const t = this.ctx.currentTime; setParam(this.vox.gain, (this.duckT > 0 ? .22 : 1) / (1 + Math.max(0, n - 2) * .16), t, this.duckT > 0 ? .008 : .16); for (const q of this.soles) if (q.src) this.place(q); }
  /* world */
  crate() { if (!this.ok()) return; const t = this.ctx.currentTime, d = this.dest(null, .1); this.noise(d, t, { f: 700, f2: 1500, dur: .35, g: .35, a: .1, q: 6 }); this.click(null, .02, 900, .5); this.click(null, .38, 600, .6); }
  door(p) { if (!this.ok()) return; const t = this.ctx.currentTime, d = this.dest(p, .3, 3); this.tone(d, t, { type: 'sawtooth', f: 330, f2: 210, dur: .5, g: .035, a: .1 }); this.noise(d, t, { f: 760, f2: 420, dur: .5, g: .25, a: .1, q: 9 }); this.noise(d, t + .45, { type: 'lowpass', f: 420, dur: .1, g: .7 }); }
  bash(p, br) { if (!this.ok(1)) return; const t = this.ctx.currentTime, d = this.dest(p, .4, 5); this.tone(d, t, { f: 105, f2: 45, dur: .2, g: 1.4 }); this.noise(d, t, { type: 'lowpass', f: 1200, f2: 180, dur: .22, g: 1.2 }); if (br) for (let i = 0; i < 9; i++) this.noise(d, t + rand(.3), { f: rand(700, 2600), dur: .05, g: .8, q: 3 }); }
  pickup() { if (!this.ok()) return; this.click(null, 0, 1500, .3); this.click(null, .08, 2100, .3); this.cloth(); }
  heal() { if (!this.ok()) return; this.noise(this.dest(null, .05), this.ctx.currentTime, { type: 'highpass', f: 2600, dur: .5, g: .25, a: .15 }); this.click(null, .5, 900, .3); }
  flashClick() { this.click(null, 0, 2700, .35); }
  flare(p) { if (!this.ok(1)) return; const t = this.ctx.currentTime, d = this.dest(p, .3, 5); this.noise(d, t, { type: 'highpass', f: 1500, dur: .7, g: .9 }); this.noise(d, t, { f: 3200, f2: 1800, dur: 4.5, g: .22, a: .3 }); }
  /** Knuckles on the inside of a wooden door. */
  knock(p) { if (!this.ok()) return; const t = this.ctx.currentTime, d = this.dest(p, .25, 4.5); [0, .19, .36].forEach((o, i) => { this.tone(d, t + o, { f: 172 - i * 6, f2: 92, dur: .11, g: .85, a: .002 }); this.noise(d, t + o, { type: 'lowpass', f: 900, f2: 260, dur: .06, g: .5 }); }); }
  /** Low jets: k -1 coming in, 1 turning away. */
  jet(k) { if (!this.ok(1)) return; const t = this.ctx.currentTime, d = this.dest(null, .5), up = k < 0; for (const [f, g] of [[170, 1.5], [420, .7]]) this.noise(d, t, { brown: 1, type: 'lowpass', f: up ? f : f * 3.4, f2: up ? f * 3.6 : f * .5, dur: 9, g, a: up ? 5.5 : 2.2, q: .8 }); }
  blast(k) { if (!this.ok(1)) return; const t = this.ctx.currentTime, d = this.dest(null, .7); this.tone(d, t, { f: 74, f2: 21, dur: 2.2, g: 1.3 * k, a: .004 }); this.noise(d, t, { brown: 1, type: 'lowpass', f: 1500, f2: 70, dur: 2.8, g: 2 * k, a: .006 }); }
  generator() { if (!this.ok(1)) return; const t = this.ctx.currentTime, d = this.dest(null, .2); for (let i = 0; i < 7; i++) this.tone(d, t + i * (.16 - i * .012), { type: 'square', f: 46 + i * 3, dur: .09, g: .22 }); }
  thunder() { if (!this.ok(1)) return; const t = this.ctx.currentTime + rand(.7, 1.8), d = this.dest(null, .5); this.noise(d, t, { brown: 1, type: 'lowpass', f: 420, f2: 60, dur: 4.5, g: 2.1, a: .12 }); for (let i = 0; i < 4; i++) this.noise(d, t + rand(1.8), { brown: 1, type: 'lowpass', f: 220, f2: 50, dur: 1.6, g: 1.4, a: .1 }); }
  siren(p) {   // two detuned rotor sirens, three wails, bouncing off the whole district
    if (!this.ok(1)) return; const c = this.ctx, t = c.currentTime, d = this.dest(p, .85, 26, .9); for (const [m, dl] of [[1, 0], [1.19, .02], [.994, .35]]) { const o = c.createOscillator(); o.type = 'sawtooth'; const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 760; f.Q.value = .9; const g = c.createGain(); setParam(g.gain, 0, t); let q = t + dl; setParam(o.frequency, 110 * m, q); for (let i = 0; i < 3; i++) { o.frequency.exponentialRampToValueAtTime(455 * m, q + 2.3); setParam(o.frequency, 455 * m, q + 3.2); o.frequency.exponentialRampToValueAtTime(190 * m, q + 5.2); q += 5.2; } o.frequency.exponentialRampToValueAtTime(55 * m, q + 3); g.gain.linearRampToValueAtTime(.42, t + 1.4); setParam(g.gain, .42, q - .3); g.gain.linearRampToValueAtTime(0.0001, q + 2.8); o.connect(f); f.connect(g); g.connect(d); const done = this.track(o, [o, f, g], d); try { o.start(t); o.stop(q + 3); } catch { done(); } }
  }
  howl(p) { if (this.ok(1)) this.emit(this.mouths, this.clip('far.howl'), p, { g: 15, pri: 2, rate: .88 + this.rn() * .2, wet: .9, far: 1300, hold: 1 }); }
  /** Nightfall and hordes: air drawn in through steel, then the floor drops. */
  sting() { if (!this.ok(1)) return; const t = this.ctx.currentTime, d = this.dest(null, .7); for (const f of [103.8, 110.6, 155.4, 233.1, 329.6]) this.noise(d, t + this.rn() * .3, { f, f2: f * .93, dur: 3.6, g: 1.5, a: 1.5, q: 38 }); this.noise(d, t, { f: 240, f2: 1500, dur: 1.7, g: .22, a: 1.45, q: 2 }); this.tone(d, t + 1.55, { f: 52, f2: 24, dur: 2.4, g: .7, a: .02 }); this.noise(d, t + 1.55, { type: 'lowpass', f: 260, f2: 50, dur: 1.8, g: .5, brown: 1 }); }
  dawn() { if (!this.ok(1)) return; const t = this.ctx.currentTime, d = this.dest(null, .7); [146.8, 220, 293.7, 370].forEach((f, i) => this.tone(d, t + i * .3, { type: 'triangle', f, dur: 5, g: .09, a: 1.4 })); }
  death() { if (!this.ok(1)) return; const t = this.ctx.currentTime, d = this.dest(null, .6); this.tone(d, t, { f: 90, f2: 24, dur: 3, g: 1.4, a: .02 }); this.noise(d, t, { type: 'lowpass', f: 700, f2: 60, dur: 2.6, g: .7 }); }
  update(dt, cam, s) {
    if (!this.ctx) return; dt = clamp(fin(dt, 0), 0, .25); const c = this.ctx, L = c.listener, t = c.currentTime, f = cam.getWorldDirection(_v1), k = .2, sg = (p, v, z = k) => setParam(p, v, t, z); const m = cam.matrixWorld.elements, ux = fin(m[4], 0), uy = fin(m[5], 1), uz = fin(m[6], 0), px = fin(cam.position.x), py = fin(cam.position.y), pz = fin(cam.position.z), fx = fin(f.x), fy = fin(f.y), fz = fin(f.z, -1);
    if (L.positionX) { const q = .02; sg(L.positionX, px, q); sg(L.positionY, py, q); sg(L.positionZ, pz, q); sg(L.forwardX, fx, q); sg(L.forwardY, fy, q); sg(L.forwardZ, fz, q); sg(L.upX, ux, q); sg(L.upY, uy, q); sg(L.upZ, uz, q); } else { try { L.setPosition(px, py, pz); L.setOrientation(fx, fy, fz, ux, uy, uz); } catch {} }
    this.ears.set(px, py, pz); const ind = s.indoor ? .4 : 1, on = s.paused ? .15 : 1, rain = clamp(fin(s.rain)); this.follow(dt); if ((this.bedT = (this.bedT || 0) + dt) > .06) { this.bed(this.bedT, s, sg, ind, on); this.bedT = 0; } sg(this.rainBed.g.gain, rain * .05 * ind * on); sg(this.rainLow.g.gain, rain * .25 * on); sg(this.genG.gain, fin(s.power) > 0 && !s.paused ? .55 : 0);
    const crit = clamp(1 - fin(s.health, 100) / 34); sg(this.lp.frequency, s.paused ? 700 : lerp(20000, 620, Math.pow(crit, .45)), .15); sg(this.out.gain, this.muted ? 0 : .85, .03);
    if (crit > 0 && s.alive && !s.paused) { this.hb -= dt; if (this.hb <= 0) { this.hb = lerp(1.05, .55, crit); if (!this.muted) { const g = this.own(c.createGain(), []); g._np.nodes.push(g); g.gain.value = 1; g.connect(this.out); this.tone(g, t, { f: 62, f2: 34, dur: .14, g: .95 }); this.tone(g, t + .17, { f: 54, f2: 30, dur: .16, g: .7 }); } } }
    this.watch(dt, s);
  }
}


export { AudioSys };
