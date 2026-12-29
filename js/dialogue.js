import { $ } from './core.js';

/* ============================================================================
   DIALOGUE — Cinematic radio transcripts & story subtitles (all at once, 4.8s hold)
   Built from STORY_BIBLE.md: David, Elena & Maya Mercer · 19-Day Nightfall Purge
   ========================================================================== */
const STORY = {
  intro: [
    { speaker: 'DISPATCH · CH 04', kind: 'radio', text: 'To anyone alive in District Four. The gates are welded shut. At dawn on day twenty, they burn everything. I’m sorry.', hold: 13.6 },
    { speaker: 'DISPATCH · CH 04', kind: 'radio', text: 'If one living voice answers me, they have to stop. Just one. Please. Somebody answer.', hold: 10.6 },
    { speaker: 'DAVID MERCER', kind: 'self', text: 'Nineteen days. Elena. Maya. I’m coming. I don’t care what’s out there. I’m coming.', hold: 8.2 },
  ],
  firstPickup: [
    { speaker: 'DAVID MERCER', kind: 'self', text: 'Somebody died holding this. I’m sorry. I need it now.', hold: 4.7 },
  ],
  firstCrate: [
    { speaker: 'DAVID MERCER', kind: 'self', text: 'Somebody packed this for their family. They never made it back.', hold: 4.5 },
  ],
  firstKill: [
    { speaker: 'DAVID MERCER', kind: 'self', text: 'He had a wedding ring on. God. Kowalski needs the parts. Just don’t look at his face.', hold: 7.8 },
  ],
  dusk: [
    { speaker: 'DISPATCH · CH 04', kind: 'radio', text: 'The light’s going. Thirty-five seconds. Get inside. Please, don’t go back for anything. Just run.', hold: 8.7 },
  ],
  night1: [
    { speaker: 'DR. VANCE · TAPE', kind: 'radio', text: 'The lamps died, and they all stopped screaming. All at once. Oh God. They’re listening for the generators.', hold: 11.0 },
    { speaker: 'DAVID MERCER', kind: 'self', text: 'Keep the light moving. Don’t you let it die, David. Don’t you dare.', hold: 5.3 },
  ],
  dawn: [
    { speaker: 'DISPATCH · CH 04', kind: 'radio', text: 'It’s morning. If you can hear this, you lived. I didn’t think anyone would.', hold: 8.1 },
  ],
  day2: [
    { speaker: 'MARCUS · NORTH', kind: 'radio', text: 'Those crates aren’t rescue. They’re counting how many of us still crawl out to eat.', hold: 5.2 },
  ],
  day4: [
    { speaker: 'DAVID MERCER', kind: 'self', text: 'Elena, it’s me. I know you can’t hear this. I slept with the radio on, in case you said my name.', hold: 8.7 },
  ],
  act2: [
    { speaker: 'AUTOMATED LOOP', kind: 'radio', text: 'Zero live signals. District Four is declared dead. The purge will proceed.', hold: 7.3 },
    { speaker: 'DAVID MERCER', kind: 'self', text: 'Dead? There are children in here. Four parts. I’ll build that radio. They have to hear us.', hold: 8.5 },
  ],
  day10: [
    { speaker: 'DAVID MERCER', kind: 'self', text: 'Maya turns eight next week. I promised I’d fix her bike. I told her, soon.', hold: 8.0 },
  ],
  act3: [
    { speaker: 'AUTOMATED LOOP', kind: 'radio', text: 'Final warning. Strike aircraft ready. No living persons remain in District Four.', hold: 7.4 },
    { speaker: 'DAVID MERCER', kind: 'self', text: 'That’s not thunder. They’re practicing. They’re practicing how to kill us.', hold: 6.3 },
  ],
  day18: [
    { speaker: 'DAVID MERCER', kind: 'self', text: 'If this doesn’t work, Elena, I looked for you. Every single day. I never stopped.', hold: 9.4 },
  ],
  ending: [
    { speaker: 'OUTER SECTOR 7', kind: 'radio', text: 'Wait. Wait! There’s a man on Channel Four! Sir, say your name again!', hold: 5.4 },
    { speaker: 'ELENA MERCER', kind: 'radio', text: 'David? David! Oh my God, he’s alive! Maya, baby, it’s Daddy! Stop the planes!', hold: 8.3 },
    { speaker: 'HIGH COMMAND', kind: 'radio', text: 'All aircraft, abort! Abort! There are people alive down there!', hold: 6.4 },
    { speaker: 'DAVID MERCER', kind: 'self', text: 'Daddy’s here, baby. Daddy’s here. Somebody finally heard us.', hold: 5.8 },
  ],
  genLow: [
    { speaker: 'TESSA · SHELTER', kind: 'radio', text: 'The generator’s choking! If those lights go, everyone in here dies. Find me scrap. Go!', hold: 8.1 },
  ],
  genOff: [
    { speaker: 'DR. REYES · SHELTER', kind: 'radio', text: 'The lights are out! They’re coming over the wall! Get the wounded behind me!', hold: 5.6 },
  ],
  lowHealth: [
    { speaker: 'DAVID MERCER', kind: 'self', text: 'That’s a lot of blood. Not here. Not like this. Maya’s waiting.', hold: 6.1 },
  ],
  nearShelter: [
    { speaker: 'DAVID MERCER', kind: 'self', text: 'The lights are on. God, look at that. Somebody kept the lights on.', hold: 6.0 },
  ],
  nearTriage: [
    { speaker: 'DR. VANCE · TAPE', kind: 'radio', text: 'I took the children. I left the rest. They were calling my name.', hold: 6.5 },
  ],
  nearBus: [
    { speaker: 'DAVID MERCER', kind: 'self', text: 'That was their bus. Elena, please don’t be in there. Please.', hold: 5.0 },
  ],
  nearWall: [
    { speaker: 'MARCUS · NORTH', kind: 'radio', text: 'They welded it while we were still knocking. Try the drainage tunnel.', hold: 5.5 },
  ],
  traderArms: [
    { speaker: 'KOWALSKI · ARMORER', kind: 'self', text: 'I sealed that gate. Me. I still hear them begging. Bring me parts, I’ll arm you. It’s all I can do now.', hold: 12.9 },
  ],
  traderMed: [
    { speaker: 'DR. REYES · MEDIC', kind: 'self', text: 'There’s a little girl in this ledger. M. M., age seven. It’s smudged, but I can read one word. Alive.', hold: 9.6 },
  ],
  traderGear: [
    { speaker: 'TESSA · QUARTERMASTER', kind: 'self', text: 'They say the relay’s dead. It’s not. It’s only cut. Bring me the parts. Please. Before they find the light.', hold: 11.4 },
  ],
  houseHalpern: [
    { speaker: 'MR. HALPERN · HOUSE 12', kind: 'radio', text: 'Oh, thank God. A person. Take my tag. I’ve been talking to the walls.', hold: 8.2 },
    { speaker: 'MR. HALPERN · HOUSE 12', kind: 'radio', text: 'I saw your wife and the little one, running for the triage fence. I should have opened my door.', hold: 9.7 },
  ],
  houseNora: [
    { speaker: 'NORA & TOMAS · APT 2B', kind: 'radio', text: 'Please, he’s not bitten! It’s just a fever, he’s my little brother! Take the relay fuse. Take anything!', hold: 9.1 },
    { speaker: 'NORA & TOMAS · APT 2B', kind: 'radio', text: 'There’s a yellow ribbon on the clinic fence. A little girl’s. No blood. I checked. I had to check.', hold: 8.6 },
  ],
  houseAlvarez: [
    { speaker: 'MRS. ALVAREZ · BAKERY', kind: 'radio', text: 'Don’t open the door! Just let me hold your hand a second. Here. The real frequency. Take it.', hold: 7.7 },
    { speaker: 'MRS. ALVAREZ · BAKERY', kind: 'radio', text: 'When you reach them, tell them we were here. Tell them our names.', hold: 5.8 },
  ],
  houseSato: [
    { speaker: 'CPL. SATO · GATEHOUSE', kind: 'radio', text: 'I had a radio, and I said nothing. Take the clearance code. Let me do one thing right.', hold: 7.2 },
    { speaker: 'CPL. SATO · GATEHOUSE', kind: 'radio', text: 'Your girl got out, Mercer. The north tunnel. She drew a little yellow star. She got out.', hold: 7.1 },
  ],
  clueRibbon: [
    { speaker: 'DAVID MERCER', kind: 'self', text: 'That’s Maya’s. I tied this in her hair that morning. No blood. There’s no blood.', hold: 8.0 },
  ],
  clueStar: [
    { speaker: 'DAVID MERCER', kind: 'self', text: 'That’s her star. From our kitchen door. Oh God, she was standing right here.', hold: 7.6 },
  ],
  log1: [
    { speaker: 'LOG 01 · ELENA’S NOTE', kind: 'radio', text: 'David, we’re going north. Maya keeps asking for you. I told her you’re right behind us.', hold: 8.9 },
  ],
  log2: [
    { speaker: 'LOG 02 · DR. VANCE', kind: 'radio', text: 'They’re not mindless. They wait for the lights to fail. I’m taking the children north, tonight.', hold: 8.4 },
  ],
  log3: [
    { speaker: 'DAVID MERCER · BUS MANIFEST', kind: 'self', text: 'Elena Mercer. Maya Mercer. Crossed out. By hand. Somebody got them off this bus!', hold: 8.8 },
  ],
  log4: [
    { speaker: 'LOG 04 · BARRICADE', kind: 'radio', text: 'We’re out of bullets! Hold it with your hands! Just let the mothers through!', hold: 5.7 },
  ],
  log5: [
    { speaker: 'LOG 05 · PERIMETER GATE', kind: 'radio', text: 'Four a.m. Order says weld it. I can hear them on the other side. They keep saying please.', hold: 7.2 },
  ],
};

class Dialogue {
  constructor() {
    this.el = $('#dialogue');
    this.spkEl = this.el ? this.el.querySelector('.dlg-spk span') : null;
    this.txtEl = this.el ? this.el.querySelector('.dlg-txt') : null;
    this.queue = [];
    this.seen = new Set();
    this.cur = null;
    this.t = 0;
    this.waitT = 0;
    this.onStart = null;
    this.isReady = null;
  }

  reset() {
    this.queue.length = 0;
    this.seen.clear();
    this.cur = null;
    this.t = 0;
    this.waitT = 0;
    if (this.el) this.el.classList.remove('on', 'radio', 'self');
  }

  say(speaker, text, opts = {}) {
    if (!this.el) return;
    this.queue.push({
      speaker,
      text,
      kind: opts.kind || 'radio',
      hold: Math.max(4.5, opts.hold || 4.8),
    });
  }

  once(id, priority = false) {
    if (this.seen.has(id)) return false;
    if (!STORY[id]) return false;
    const lines = STORY[id].map((l, i) => ({ ...l, key: `${id}-${i}` }));   // key names the voice clip
    this.seen.add(id);
    if (priority) {
      this.queue.unshift(...lines);
    } else {
      this.queue.push(...lines);
    }
    return true;
  }

  update(dt) {
    if (!this.el) return;
    if (!this.cur) {
      if (!this.queue.length) return;
      if (this.isReady && !this.isReady(this.queue[0]) && this.waitT < 4) { this.waitT += dt; return; }
      this.waitT = 0;
      this.cur = this.queue.shift();
      this.t = 0;
      this.spkEl.textContent = this.cur.speaker;
      this.txtEl.textContent = this.cur.text;
      this.el.classList.remove('radio', 'self');
      this.el.classList.add(this.cur.kind === 'self' ? 'self' : 'radio', 'on');
      this.dur = Math.max(4.5, this.cur.hold || 4.8);
      if (this.onStart) this.dur = Math.max(this.dur, (this.onStart(this.cur) || 0) + .4);   // never cut a voice off
      return;
    }

    this.t += dt;
    if (this.t >= this.dur) {
      this.el.classList.remove('on');
      this.cur = null;
    }
  }
}

export { Dialogue };
