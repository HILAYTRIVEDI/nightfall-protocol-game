import { $, clamp } from './core.js';
import { ORDER } from './weapons.js';

/* ============================================================================
   16. INPUT — keyboard/mouse with pointer lock, and a graceful no-lock fallback
   ========================================================================== */
class Input {
  constructor(G, el) {
    this.G = G; this.el = el; this.k = new Set(); this.aim = false; this.jump = false; this.cTog = false; this.locked = false; this.free = false; const on = (t, e, f, o) => t.addEventListener(e, f, o);
    on(window, 'keydown', e => this.key(e)); on(window, 'keyup', e => this.k.delete(e.code)); on(window, 'blur', () => { this.clear(); if (G.state === 'PLAYING') G.pause(); }); on(document, 'visibilitychange', () => { if (document.hidden && G.state === 'PLAYING') G.pause(); });
    on(document, 'mousemove', e => { if (G.state === 'PLAYING' && (this.locked || this.free)) G.player.look(clamp(e.movementX || 0, -250, 250), clamp(e.movementY || 0, -250, 250)); });
    on(el, 'mousedown', e => { if (G.state !== 'PLAYING') return; if (!this.locked && !this.free) { this.request(); return; } if (!this.locked) this.request(); if (e.button === 0) { G.player.trigger = true; G.player.attack(true); } if (e.button === 2) this.aim = true; }); on(window, 'mouseup', e => { if (e.button === 0) G.player.trigger = false; if (e.button === 2) this.aim = false; }); on(window, 'contextmenu', e => e.preventDefault());
    on(window, 'wheel', e => { if (G.state !== 'PLAYING' || Math.abs(e.deltaY) < 4) return; const now = performance.now(); if (now - (this.wh || 0) < 140) return; this.wh = now; const i = ORDER.indexOf(G.player.weapon); G.player.switchTo(ORDER[(i + (e.deltaY > 0 ? 1 : 2)) % 3]); }, { passive: true });
    on(document, 'pointerlockchange', () => { this.locked = document.pointerLockElement === el; if (this.locked && G.state !== 'PLAYING') { this.release(); return; } if (this.locked) { this.free = false; this.lockT = performance.now(); } else { this.clear(); if (G.state === 'PLAYING' && !this.free) G.pause(); } }); on(document, 'pointerlockerror', () => this.fail());
    on(window, 'beforeunload', e => { if (G.state === 'PLAYING') { e.preventDefault(); e.returnValue = ''; } });      // Ctrl is crouch: stop Ctrl+W from silently killing a run
  }
  clear() { this.k.clear(); this.aim = false; this.jump = false; this.G.player && (this.G.player.trigger = false); }
  /** Browsers reject re-locking for ~1.25 s after Esc and in some embeds; both paths land in fail(). */
  request() { try { const p = this.el.requestPointerLock && this.el.requestPointerLock(); if (p && p.catch) p.catch(() => this.fail()); if (!this.el.requestPointerLock) this.fail(); } catch (e) { this.fail(); } }
  fail() { if (this.locked) return; if (!this.free) this.G.hud.say('Mouse capture refused. Click the game to retry.', 'w'); this.free = this.G.state === 'PLAYING'; this.retry = true; }
  release() { this.free = false; if (document.pointerLockElement) document.exitPointerLock(); }
  key(e) {
    const G = this.G, P = G.player, c = e.code; if (['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(c) || (e.ctrlKey && ['KeyS', 'KeyD', 'KeyR', 'KeyF', 'KeyG', 'KeyA', 'KeyE', 'KeyP', 'KeyH'].includes(c) && G.state === 'PLAYING')) e.preventDefault(); if (e.repeat) return; if (c === 'F8') { e.preventDefault(); G.debugNext(); return; } if (G.dbg) { if (c === 'Escape') G.debugExit(); return; } if (c === 'KeyM') { G.setMute(!G.audio.muted); return; }
    if (c === 'KeyJ' || c === 'Tab') { if (G.story.reading) G.story.closeJournal(); else G.story.openJournal(); return; } if (G.story.reading) { if (c === 'KeyP' || c === 'KeyE') G.story.closeJournal(); return; } if (c === 'KeyP' || c === 'Escape') { if (G.state === 'PLAYING') G.pause(); else if (G.state === 'PAUSED' && c === 'KeyP') G.resume(); return; } if (G.state !== 'PLAYING') return; this.k.add(c); if (!P.alive) return;
    switch (c) { case 'Space': this.jump = true; break; case 'KeyR': P.reload(); break; case 'Digit1': P.switchTo('pipe'); break; case 'Digit2': P.switchTo('pistol'); break; case 'Digit3': P.switchTo('shotgun'); break; case 'KeyF': if (P.battery <= 0) { G.hud.say('Battery is dead. Recharge at the shelter.', 'r'); G.audio.flashClick(); } else { P.lightOn = !P.lightOn; G.audio.flashClick(); } break; case 'KeyG': P.throwFlare(); break; case 'KeyH': P.useMed(); break; case 'KeyV': G.toggleCam(); break; case 'KeyQ': G.shoulder *= -1; break; }
  }
  get fwd() { return this.k.has('KeyW') || this.k.has('ArrowUp'); } get back() { return this.k.has('KeyS') || this.k.has('ArrowDown'); } get left() { return this.k.has('KeyA') || this.k.has('ArrowLeft'); } get right() { return this.k.has('KeyD') || this.k.has('ArrowRight'); } get sprint() { return this.k.has('ShiftLeft') || this.k.has('ShiftRight'); } get crouch() { return this.k.has('KeyC') || this.k.has('ControlLeft') || this.k.has('ControlRight'); } get hold() { return this.k.has('Space'); } get use() { return this.k.has('KeyE'); }
}


export { Input };
