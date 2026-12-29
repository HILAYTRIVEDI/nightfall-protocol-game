import { CYCLE } from './atmosphere.js';
import { $, PI, TAU, angDiff, clamp, fmt, lerp } from './core.js';
import { WPN } from './weapons.js';
import { SAFE, inSafe } from './world.js';

/* ============================================================================
   17. HUD — DOM writes only happen when a displayed value changes
   ========================================================================== */
class Hud {
  constructor(G) {
    this.G = G; this.root = $('#hud'); this.c = {}; this.ret = $('#reticle');
    this.bars = [...document.querySelectorAll('.bar')];
    this.arcs = [...document.querySelectorAll('#arcs i')].map(e => ({ e, t: 0, a: 0, k: 1 }));
    this.msgs = []; this.bt = 0; this.bT = 1; this.hm = 0; this.hk = 0; this.hs = 1;
    this.g = $('#compass').getContext('2d');
    this.pl = { s: 0 };
    this.vt = [0, 0, 0];
    this.prevV = [100, 100, 100];
  }
  set(k, v, f) { if (this.c[k] !== v) { this.c[k] = v; f(v); } }
  reset() {
    for (const m of this.msgs) m.e.remove();
    this.msgs = []; this.bt = 0; this.hm = 0; this.hk = 0; this.c = {};
    this.vt = [0, 0, 0]; this.prevV = [100, 100, 100];
    $('#banner').style.opacity = 0;
    $('#hitmark').style.opacity = 0;
    $('#hitmark').className = '';
    for (const a of this.arcs) { a.t = 0; a.e.style.opacity = 0; }
    this.update(0);
  }
  say(t, k = '') {
    const l = this.msgs[this.msgs.length - 1];
    if (l && l.x === t) { l.t = 3.4; return; }
    const e = document.createElement('p');
    e.textContent = t; e.className = k;
    $('#feed').append(e);
    this.msgs.push({ e, t: 3.8, x: t });
    if (this.msgs.length > 5) this.msgs.shift().e.remove();
  }
  banner(h, p, t = 4, k = '') {
    const b = $('#banner');
    b.dataset.kind = k || 'n';
    b.children[0].textContent = h;
    b.children[1].textContent = p;
    this.bt = this.bT = t;
  }
  arc(a, d) {
    const q = this.arcs.reduce((x, y) => y.t < x.t ? y : x);
    q.t = 1; q.a = a; q.k = clamp(.55 + d / 36);
  }
  hit(k) {
    this.hm = 1; this.hk = k;
    const e = $('#hitmark');
    e.style.setProperty('--c', k === 2 ? '#f26b61' : k === 1 ? '#f4b35c' : '#e8e3d5');
    e.className = k === 2 ? 'kill' : k === 1 ? 'head' : '';
    this.hs = k === 2 ? 1.25 : 1;
  }
  pulse(k) { this.pl[k] = 1; }
  update(dt) {
    const G = this.G, P = G.player, W = WPN[P.weapon], S = this.set.bind(this);
    const vals = [P.health, P.stamina, P.battery];
    const lows = [P.health < 34, P.winded || this.pl.s > 0, P.battery < 22];
    let allFull = true;
    for (let i = 0; i < 3; i++) {
      const v = clamp(vals[i], 0, 100), low = lows[i], full = v >= 99 && !low;
      if (Math.abs(v - this.prevV[i]) > 0.35) { this.prevV[i] = v; this.vt[i] = 2.4; }
      else this.vt[i] = Math.max(0, this.vt[i] - dt);
      const act = this.vt[i] > 0;
      if (!full || act || low) allFull = false;
      const bar = this.bars[i];
      S('b' + i, Math.round(v * 2), () => {
        bar.querySelector('b').style.transform = `scaleX(${v / 100})`;
      });
      S('bv' + i, low ? 'LOW' : String(Math.round(v)), txt => {
        bar.querySelector('.val').textContent = txt;
      });
      S('l' + i, low, x => bar.classList.toggle('low', x));
      S('fl' + i, full && !act, x => bar.classList.toggle('full', x));
      S('ac' + i, act, x => bar.classList.toggle('active', x));
    }
    S('af', allFull, x => $('#vitals').classList.toggle('all-full', x));
    this.pl.s = Math.max(0, this.pl.s - dt * 2);

    S('med', P.med, v => { $('#k-med').textContent = v; $('#kit [data-kit="med"]').classList.toggle('empty', v <= 0); });
    S('fl', P.flare, v => { $('#k-flare').textContent = v; $('#kit [data-kit="flare"]').classList.toggle('empty', v <= 0); });
    S('sc', P.scrap, v => { $('#k-scrap').textContent = v; $('#kit [data-kit="scrap"]').classList.toggle('empty', v <= 0); });
    S('pt', P.parts || 0, v => { const el = $('#k-parts'); if (el) { el.textContent = v; $('#kit [data-kit="parts"]').classList.toggle('empty', v <= 0); } });

    S('wpn', P.weapon, w => { $('#arms').dataset.wpn = w; });
    S('wn', W.name, v => { $('#arms .n').textContent = v; });
    const mag = P.mag[P.weapon], res = P.res[P.weapon];
    const am = W.melee ? 'MELEE' : `${mag}<small>${res}</small>`;
    S('am', am, v => {
      const el = $('#arms .a');
      el.innerHTML = v;
      el.classList.toggle('melee', !!W.melee);
    });
    const dry = !W.melee && mag === 0;
    const lowAmmo = !W.melee && mag > 0 && mag <= (P.weapon === 'shotgun' ? 2 : 3);
    S('ammoState', dry ? (res > 0 ? 'dry-r' : 'dry-0') : lowAmmo ? 'low' : 'ok', st => {
      const arms = $('#arms'), flag = arms.querySelector('.ammo-flag');
      arms.classList.toggle('dry-ammo', st.startsWith('dry'));
      arms.classList.toggle('low-ammo', st === 'low');
      flag.textContent = st === 'dry-r' ? 'RELOAD [R]' : st === 'dry-0' ? 'NO AMMO' : 'LOW';
    });
    S('cam', G.wantTps ? '3P' : '1P', v => { $('#cam').textContent = v; });

    const ph = G.phase, nite = ph === 'night', left = nite ? CYCLE.day + CYCLE.dusk + CYCLE.night - G.time : ph === 'dawn' ? CYCLE.total - G.time : CYCLE.day + CYCLE.dusk - G.time;
    S('ph', ph + G.nightNo, () => {
      $('#clock .t').textContent = nite ? `NIGHT ${G.nightNo} · SUNRISE IN` : ph === 'dawn' ? 'DAWN · CLEAR SKIES IN' : ph === 'dusk' ? 'DUSK · NIGHTFALL IN' : `DAY ${G.nightNo + 1} OF 19 · NIGHTFALL IN`;
      $('#clock').classList.toggle('night', nite || ph === 'dusk');
    });
    S('ld', G.story.goal(), v => { const e = $('#lead'); e.lastElementChild.textContent = v; e.classList.toggle('on', !!v); });
    S('cl', fmt(left), v => { $('#clock .v').textContent = v; });
    S('pw', Math.ceil(G.power), v => {
      $('#gen b').textContent = v > 0 ? v + '%' : 'OFFLINE';
      $('#gen .gen-bar span').style.transform = `scaleX(${clamp(v / 100)})`;
      $('#gen .gen-tag').textContent = v > 0 ? 'LOW' : 'OFF';
      $('#gen').classList.toggle('off', v < 20);
    });

    // reticle
    const mode = W.melee ? 'melee' : P.weapon;
    const sp = W.melee ? 15 : (lerp(W.spread, W.ads, P.ads) * (1 + P.bloom * 1.6 + (P.speed > 3.4 ? 1 : 0)) + (P.grounded ? 0 : .03)) * (innerHeight / 2) / Math.tan(G.cam.fov * PI / 360);
    S('rs', Math.round(Math.max(3, sp)), v => this.ret.style.setProperty('--s', v + 'px'));
    S('rm', `${mode}${G.aimHot ? ' hot' : ''}${G.aimBlock ? ' blocked' : ''}`, v => { this.ret.className = v; });
    S('ro', (P.act && P.act.k !== 'swing') || !P.alive ? .18 : W.name === '9MM PISTOL' && P.ads > .8 && G.camT < .3 ? 0 : .88, v => { this.ret.style.opacity = v; });

    this.hm = Math.max(0, this.hm - dt * 5.2);
    S('hm', Math.round(this.hm * 20), v => {
      const e = $('#hitmark');
      e.style.opacity = v / 20;
      e.style.transform = `scale(${this.hs * (1.28 - v / 70)})`;
    });
    for (const a of this.arcs) if (a.t > 0) {
      a.t = Math.max(0, a.t - dt * .95);
      a.e.style.opacity = a.t * a.k;
      a.e.style.transform = `rotate(${a.a + P.yaw}rad)`;
    }
    for (let i = this.msgs.length - 1; i >= 0; i--) {
      const m = this.msgs[i]; m.t -= dt;
      if (m.t < .6) m.e.style.opacity = 0;
      if (m.t <= 0) { m.e.remove(); this.msgs.splice(i, 1); }
    }
    if (this.bt > 0) {
      this.bt -= dt;
      const t = this.bT - this.bt;
      S('bo', Math.round(clamp(Math.min(t * 2.5, this.bt * 1.2)) * 30), v => { $('#banner').style.opacity = v / 30; });
    }

    const I = G.focus;
    S('pr', I ? I.text : '', v => {
      const e = $('#prompt');
      e.classList.toggle('on', !!v);
      if (v) e.querySelector('.pr-txt').textContent = v;
    });
    S('prn', !!(I && I.no), f => { $('#prompt').classList.toggle('blocked', f); });
    S('prh', !!(I && I.hold), f => { $('#prompt').classList.toggle('holdable', f); });
    S('ph2', Math.round(G.holdT * 100), v => {
      $('#prompt .pr-fill').style.strokeDashoffset = (103.67 * (1 - clamp(v / 100))).toFixed(2);
    });
    if ((this.ct = (this.ct || 0) - dt) <= 0) { this.ct = .05; this.compass(); }
  }
  compass() {
    const g = this.g, P = this.G.player, W = 680, H = 64, h = -P.yaw;
    g.clearRect(0, 0, W, H);
    g.textAlign = 'center';
    const X = (a) => W / 2 + angDiff(h, a) / 1.25 * W / 2;
    const al = (x) => clamp(1 - Math.abs(x - W / 2) / (W / 2)) * 1.35;
    const dirs = { 0: 'N', 3: 'NE', 6: 'E', 9: 'SE', 12: 'S', 15: 'SW', 18: 'W', 21: 'NW' };
    for (let i = 0; i < 24; i++) {
      const a = i / 24 * TAU, x = X(a);
      if (x < 8 || x > W - 8) continue;
      g.globalAlpha = Math.min(1, al(x));
      if (i % 6 === 0) {
        g.fillStyle = '#e8e3d5';
        g.font = '700 24px "Avenir Next Condensed","Arial Narrow",sans-serif';
        g.fillText(dirs[i], x, 24);
      } else if (i % 3 === 0) {
        g.fillStyle = '#b5afa0';
        g.font = '600 18px "Avenir Next Condensed","Arial Narrow",sans-serif';
        g.fillText(dirs[i], x, 22);
      } else {
        g.fillStyle = '#b5afa0';
        g.fillRect(x - 1, 9, 2, 10);
      }
    }
    const mark = (p, c, t, diamond) => {
      const a = Math.atan2(p.x - P.pos.x, -(p.z - P.pos.z)), rawX = X(a), x = clamp(rawX, 38, W - 38);
      g.globalAlpha = 1; g.fillStyle = c;
      if (diamond) {
        g.beginPath(); g.moveTo(x, 29); g.lineTo(x + 7, 36); g.lineTo(x, 43); g.lineTo(x - 7, 36); g.closePath(); g.fill();
      } else {
        g.beginPath(); g.moveTo(x, 30); g.lineTo(x + 7, 40); g.lineTo(x - 7, 40); g.closePath(); g.fill();
      }
      if (t) {
        const edge = rawX < 38 ? '◄ ' : rawX > W - 38 ? ' ►' : '';
        const lbl = rawX < 38 ? edge + t : t + edge;
        g.font = '700 17px ui-monospace,Menlo,monospace';
        g.fillText(lbl, x, 59);
      }
    };
    const q = this.G.story.hint(); if (q) mark(q, '#f4c65c', '?', true);
    const d = Math.hypot(SAFE.x - P.pos.x, SAFE.z - P.pos.z);
    if (!inSafe(P.pos)) mark(SAFE, '#a79bff', `UV ${Math.round(d)}m`, true);
    if (this.G.hordeT > 0) mark(this.G.hordeDir, '#f26b61', '', false);
  }
}


export { Hud };
