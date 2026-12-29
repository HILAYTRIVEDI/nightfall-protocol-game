/* ============================================================================
   VOICE — recorded dialogue. Clips live in audio/voice/<story id>-<line>.mp3 and
   are listed in audio/voice/manifest.json. A line with no clip stays text only.
   Clips are recorded dry; the radio, tape, door and room sound is added here.
   ========================================================================== */
const DIR = './audio/voice/';
/** The packaged game carries its clips inside the page (id → base64); the source build reads them from the folder. */
const packed = () => globalThis.NIGHTFALL_VOICES;
const listing = async () => { if (packed()) return Object.keys(packed()); const r = await fetch(DIR + 'manifest.json'); return r.ok ? r.json() : []; };
const clip = async id => { if (packed()) return Uint8Array.from(atob(packed()[id]), c => c.charCodeAt(0)).buffer; const r = await fetch(DIR + id + '.mp3'); if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); };

/** How a line should sound, from its speaker label. */
function voiceFx(speaker, kind) {
  if (/TAPE|^LOG /.test(speaker)) return 'tape';
  if (/HOUSE 12|APT 2B|BAKERY|GATEHOUSE/.test(speaker)) return 'door';
  return kind === 'radio' ? 'radio' : 'self';
}

class Voice {
  constructor(audio) { this.audio = audio; this.clips = new Map(); this.manifest = null; this.failed = new Set(); this.cur = null; this.loading = null; this.state = 'PLAYING'; if (audio) audio.onRecover = () => this.recover(); }

  /** Fetch and decode every listed clip once the audio context exists. */
  load() {
    if (this.loading || !this.audio.ctx) return this.loading;
    const c = this.audio.ctx;
    this.loading = listing().then(async ids => {
      this.manifest = new Set(ids);
      // Opening lines first, then the rest a few at a time, so decoding never competes with the first seconds of play.
      const queue = [...ids].sort((a, b) => (a.startsWith('intro-') ? 0 : 1) - (b.startsWith('intro-') ? 0 : 1));
      const worker = async () => { for (let id; (id = queue.shift());) await clip(id).then(b => c.decodeAudioData(b)).then(b => { this.clips.set(id, b); }).catch(e => { this.failed.add(id); console.warn('Voice clip unavailable:', id, e.message); }); };
      await Promise.all([worker(), worker(), worker()]);
    }).catch(e => { this.manifest = new Set(); console.warn('Voices unavailable:', e.message); });
    return this.loading;
  }

  /** True while a known voice clip is still being fetched/decoded so dialogue can wait briefly for it. */
  isPending(line) {
    if (!this.audio.ctx || !line || !line.key || this.clips.has(line.key) || this.failed.has(line.key) || !this.loading) return false;
    return !this.manifest || this.manifest.has(line.key);
  }

  /** Start a line. Returns its length in seconds, or 0 when there is no clip. */
  play(line) {
    this.stop();
    const b = line.key && this.clips.get(line.key), c = this.audio.ctx;
    if (!b || !c) return 0;
    this.cur = { b, fx: voiceFx(line.speaker, line.kind), at: 0, t0: 0, nodes: null };
    this.begin();
    return b.duration;
  }

  begin() {
    const q = this.cur, A = this.audio, c = A && A.ctx; if (!q || !q.b || !c || !A.out) return;
    const dur = q.b.duration; q.at = Math.max(0, Number.isFinite(q.at) ? q.at : 0);
    if (q.at >= dur - .02) { this.cur = null; return; }
    const t = c.currentTime, nodes = [];
    const add = n => { nodes.push(n); return n; };
    const filt = (type, f, Q = .7) => { const n = add(c.createBiquadFilter()); n.type = type; n.frequency.value = f; n.Q.value = Q; return n; };
    const gain = v => { const n = add(c.createGain()); n.gain.value = v; return n; };
    const src = add(c.createBufferSource()); src.buffer = q.b;
    // Straight to the output: speech must not be muffled by the low-health filter or pumped by gunfire.
    const out = gain(0); out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(1, t + .015); out.connect(A.out);
    const chain = (...n) => { n.reduce((a, b) => (a.connect(b), b)); };
    const hiss = (f, Q, v) => { const s = add(c.createBufferSource()); s.buffer = A.white; s.loop = true; chain(s, filt('bandpass', f, Q), gain(v), out); s.start(t); };
    const wet = (from, v) => { if (!A.rev) return; const w = gain(v); from.connect(w); w.connect(A.rev); };
    if (q.fx === 'radio') {
      const sh = add(c.createWaveShaper()), k = new Float32Array(257); for (let i = 0; i < 257; i++) k[i] = Math.tanh((i / 128 - 1) * 2.2) / Math.tanh(2.2); sh.curve = k;
      chain(src, filt('highpass', 380), filt('lowpass', 3000), sh, gain(.62), out); hiss(1900, .6, .022);
    } else if (q.fx === 'tape') {
      const lfo = add(c.createOscillator()), dep = gain(7); lfo.frequency.value = .9; lfo.connect(dep); dep.connect(src.detune); lfo.start(t);
      chain(src, filt('highpass', 230), filt('lowpass', 3600), gain(.95), out); hiss(4200, .4, .016);
    } else if (q.fx === 'door') { const l = filt('lowpass', 1700); chain(src, filt('highpass', 120), l, gain(1.15), out); wet(l, .16); }
    else { chain(src, gain(.9), out); wet(src, .05); }
    try { src.start(t, q.at); } catch { for (const x of nodes) { try { x.disconnect(); } catch {} } return; }
    q.t0 = t; q.nodes = nodes; q.out = out;
    src.onended = () => { if (this.cur === q && q.nodes === nodes) { this.end(q); this.cur = null; } };
  }

  end(q) { if (!q || !q.nodes) return; const n = q.nodes, c = this.audio.ctx, t = c ? c.currentTime : 0; q.nodes = null; try { q.out.gain.cancelScheduledValues(t); q.out.gain.setTargetAtTime(0, t, .012); } catch {} for (const x of n) if (x.stop) try { x.stop(t + .08); } catch {} setTimeout(() => { for (const x of n) try { x.disconnect(); } catch {} }, 200); }
  stop() { if (this.cur) { this.end(this.cur); this.cur = null; } }

  /** Reconnect the active line after an audio graph recovery or context resume. */
  recover() {
    const q = this.cur, c = this.audio && this.audio.ctx; if (!q || !c) return;
    if (q.nodes) { q.at = Math.min(q.b.duration, Math.max(0, q.at + Math.max(0, c.currentTime - q.t0))); this.end(q); }
    if (this.state === 'PLAYING' && q.at < q.b.duration - .05) this.begin();
  }

  /** Follow the game state: hold a line while paused, drop it when the run ends. */
  sync(state) {
    this.state = state;
    const q = this.cur; if (!q) return;
    if (state === 'PLAYING') { if (!q.nodes) this.begin(); }
    else if (state === 'PAUSED') { if (q.nodes) { q.at = Math.min(q.b.duration, Math.max(0, q.at + Math.max(0, this.audio.ctx.currentTime - q.t0))); this.end(q); } }
    else this.stop();
  }
}

export { Voice, voiceFx };
