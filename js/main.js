import './dread.js';
import * as THREE from 'three';
import { $ } from './core.js';
import { Game } from './game.js';
import { M } from './materials.js';
import { Nav } from './nav.js';
import { Physics } from './physics.js';
import { loadCampKit } from './campkit.js';

/* ============================================================================
   19. BOOT
   ========================================================================== */
requestAnimationFrame(() => requestAnimationFrame(async () => {     // let the loading label paint before the synchronous build
  try { await loadCampKit(); const G = new Game(); G.dev = { Physics, Nav, THREE, M }; window.NIGHTFALL = G;   // console handle for tuning and tests
    window.__npReady = true; const b = $('#play'); b.disabled = false; const saved = !!G.story.store().last; b.textContent = saved ? 'New game' : 'Enter the district'; b.classList.toggle('alt', saved); G.run(); if (new URLSearchParams(location.search).has('test')) import('./test.js').then(m => m.testMenu(G)); }
  catch (e) { const el = $('#err'); el.classList.remove('hidden'); el.textContent = 'The game could not start: ' + e.message + '. A browser with WebGL 2 is required.'; $('#play').textContent = 'Unavailable'; console.error(e); }
}));
