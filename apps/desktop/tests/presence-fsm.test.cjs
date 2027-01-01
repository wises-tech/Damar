'use strict';
// DAMAR Presence island FSM (Owner lifecycle) with fake timers. Ports C/ui-prototypes/w5/test/damar-island-fsm.test.cjs.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const FSM_FILE = path.join(__dirname, '../src/presence/renderer/damar-island-fsm.js');
const { DamarIslandFSM } = require(FSM_FILE);

// Owner lifecycle evolved after the port (120 s orb, 1800 s notch hide,
// 3 s orb intro expand, Owner 2026-11-27 and 2026-12-08); pin the current
// file so silent drift is caught, with Coucou MIT attribution kept.
test('FSM is the pinned Owner-lifecycle file, with Coucou MIT attribution kept', () => {
  const bytes = fs.readFileSync(FSM_FILE);
  // Pin is over LF-normalized content: a Windows checkout with autocrlf
  // must not fail the pin when only line endings changed (CI fresh clone).
  const lf = Buffer.from(bytes.toString().replace(/\r\n/g, '\n'));
  assert.equal(crypto.createHash('sha256').update(lf).digest('hex'), '5421088408e9eb411eb15ac6ce8580301c706c2574fb418439a66cb243b49e0f');
  assert.match(bytes.toString(), /Copyright \(c\) 2026 Louis Raillé\. Licensed under the MIT License/);
});

test('defaults: Owner 120 s orb window, 620 ms morph, 1800 s notch hide', () => {
  const fsm = new DamarIslandFSM();
  assert.equal(fsm.orbMorphAfterMs, 120000); assert.equal(fsm.morphMs, 620);
  assert.equal(fsm.notchHideAfterMs, 1800000); assert.equal(fsm.orbIntroMs, 3000);
});

test('orb -> exactly 120 s -> intro expand 3 s -> compact; notch hides after 1800 s, never returns to orb', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fsm = new DamarIslandFSM(), seen = [];
  fsm.onTransition = (a, b) => seen.push(`${a}->${b}`);
  fsm.enterOrb();
  t.mock.timers.tick(119999); assert.equal(fsm.state, 'orb');
  t.mock.timers.tick(1); assert.equal(fsm.state, 'expanded', 'orb intro expand');
  t.mock.timers.tick(2999); assert.equal(fsm.state, 'expanded');
  t.mock.timers.tick(1); assert.equal(fsm.state, 'compact');
  t.mock.timers.tick(1799999); assert.equal(fsm.state, 'compact');
  t.mock.timers.tick(1); assert.equal(fsm.state, 'hidden', 'notch auto-hide after 1800 s');
  assert.deepEqual(seen, ['hidden->orb', 'orb->expanded', 'expanded->compact', 'compact->hidden']);
});

test('conversation activity in orb restarts the 120 s window', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fsm = new DamarIslandFSM();
  fsm.enterOrb();
  t.mock.timers.tick(110000); fsm.orbActivity();
  t.mock.timers.tick(110000); assert.equal(fsm.state, 'orb');
  t.mock.timers.tick(10000); assert.equal(fsm.state, 'expanded');
  fsm.hide();
});

test('pointer-only notch: enter expands, leave compacts then hides, hover reveals compact (not orb), click-outside hides', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fsm = new DamarIslandFSM();
  fsm.enterOrb(); t.mock.timers.tick(120000); t.mock.timers.tick(3000); assert.equal(fsm.state, 'compact');
  fsm.notchActivity(); t.mock.timers.tick(600000); assert.equal(fsm.state, 'compact');
  fsm.pointerEntered(); assert.equal(fsm.state, 'expanded');
  fsm.pointerLeft(); assert.equal(fsm.state, 'compact');
  fsm.pointerLeft(); assert.equal(fsm.state, 'compact', 'pointer leave alone never hides compact; the 1800 s timer does');
  fsm.dismiss(); assert.equal(fsm.state, 'hidden');
  fsm.pointerEntered(); assert.equal(fsm.state, 'compact', 'hover reveal');
  fsm.toggle(); assert.equal(fsm.state, 'expanded');
  fsm.dismiss(); assert.equal(fsm.state, 'hidden', 'click outside');
  assert.equal(fsm.timers.size, 0);
});

test('reveal from orb intro-expands (3 s) instead of jumping; setIntervals reschedules the live orb window', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fsm = new DamarIslandFSM();
  fsm.enterOrb(); fsm.reveal(); assert.equal(fsm.state, 'expanded');
  t.mock.timers.tick(3000); assert.equal(fsm.state, 'compact');
  fsm.hide(); fsm.enterOrb(); fsm.setIntervals({ orbMorphAfterMs: 2000 });
  t.mock.timers.tick(2000); assert.equal(fsm.state, 'expanded');
  fsm.hide();
});

// The product adapter (renderer/damar-island.js) wraps the FSM: voice yields to the orb, Core config applies live,
// identical config pushes do not reset the orb window. Verified in a real renderer in presence-core.test.cjs; here the
// static contract of the port is checked.
test('no third-party character name anywhere in the presence product (code, assets, notes, file names)', () => {
  const root = path.join(__dirname, '../src/presence');
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.name === 'node_modules' ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  for (const f of walk(root)) {
    assert.doesNotMatch(path.relative(root, f), /\bmochi\b/i, f);
    if (/\.(js|cjs|md|html|json|txt)$/.test(f)) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /\bmochi\b/i, f);
  }
});

test('no retired legacy surface or demo path anywhere in the presence product (Core answers 404 LEGACY_SURFACE_RETIRED)', () => {
  const root = path.join(__dirname, '../src/presence');
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.name === 'node_modules' ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const legacy = /["'`](\/(cc2|uix|mobile|presence|s\/idle_presence))(?:[/?"'`])|r9r2-demo|__r9r2|\/__offline-cli|CC2 Dashboard/;
  for (const f of walk(root).filter(f => /\.(js|cjs|html|json)$/.test(f))) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), legacy, f);
  const main = fs.readFileSync(path.join(root, 'main.cjs'), 'utf8');
  assert.match(main, /require\('\.\.\/control\/launch\.cjs'\)\.controlUrl\(sessionDirectory\)/, 'Control opens through the Owner launcher URL');
});

test('island port: demo routes removed, voice/config hooks present, Coucou geometry pinned, character slot empty (NOCHAR + EMPTY-SLOT passes)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/presence/renderer/damar-island.js'), 'utf8');
  assert.doesNotMatch(src, /r9r2-demo|\/cc2\?|\/s\/idle_presence/);
  for (const k of ['voiceStart', 'voiceEnd', 'configure', 'damar-presence-attention']) assert.ok(src.includes(k), k);
  // SIZE pass (Owner 2026-11-25 13:49 WIB): the island box carries Coucou's
  // exact layout numbers - hidden/morph 184 core, compact 288x32 r14,
  // expanded 640 r22 with per-view heights 150/160, wake strip 240x6.
  // NOCHAR pass (Owner 2026-11-25 14:49 WIB): the character is removed from
  // the island - nothing renders for it and no factory is auto-attached.
  // CLONE pass (Owner 2026-11-25 14:57 WIB): the surface is named Damar
  // Notch and the expanded layout adopts Coucou's card anatomy (8 px top
  // inset + 34 px header row, the 84 px card) plus the QUESTION_PICKER
  // height 200 for the permission/options view.
  // EMPTY-SLOT pass (Owner 2026-11-25 17:13/17:14 WIB): Coucou's character
  // zones stay in the geometry as a BLANK drop-in slot, and the head
  // carries the mini slot; registration through DamarNotchSlot is the
  // only way a character gets in.
  // CSS-FIDELITY pass (Owner 2026-11-25 18:52 WIB): the expanded layout
  // now pins Coucou's actual CSS system instead of the clone-era grid -
  // shell padding 8px 10px 10px, the card filling the content area
  // (#141518, radius 20) with content padded 108 px past the character
  // zone, the stage as an overlay zone ON the card, and the pill button
  // system (radius 999). The superseded pins (132 px grid column, the
  // "stage body" grid areas, padding-top only, the 84 px min-height
  // card) were replaced by the strings below; island outer geometry
  // (288x32 / 640 / 150 / 160 / 200 / wake strip) is unchanged.
  for (const g of ['width:288px; height:32px', 'border-radius:0 0 14px 14px', 'width:184px; height:32px', 'height:160px', 'height:150px', 'width:min(640px,calc(100vw - 88px))', 'grid-template-columns:1fr', 'grid-template-areas:"head" "body"', 'width:240px; height:6px', 'background:#08080c', 'padding:8px 10px 10px', 'grid-template-rows:34px 1fr', 'background:#141518', 'border-radius:20px', 'padding:6px 16px 6px 108px', 'border-radius:999px', 'height:200px', 'Damar Notch']) assert.ok(src.includes(g), g);
  assert.ok(!src.includes('di-perch'), 'the PERCH apron stays gone');
  assert.ok(!src.includes('DAMAR Companion Island'), 'the island is named Damar Notch now');
  for (const gone of ['di-char-stage', 'data-dnc', 'DamarNotch3D', 'DamarNotchCharacter']) assert.ok(!src.includes(gone), gone + ' stays out of the island (no auto-attach, no legacy factory wiring)');
  for (const slotPin of ['data-slot="mini"', 'data-slot="stage"', 'window.DamarNotchSlot', 'slot.invoke', 'slot.register', 'slot.unregister']) assert.ok(src.includes(slotPin), slotPin);
  assert.ok(src.includes('decideBehavior'), 'the behavior engine still drives a mounted character through the slot');
  for (const k of ['decidePermission', 'damar-presence-activity', 'allow-once', 'allow-session', 'data-mic']) assert.ok(src.includes(k), k);
  assert.doesNotMatch(src, /setTimeout\([^)]*fsm\.(hide|enterOrb)/, 'no timed auto-hide or return to orb');
});

test('island slot: a dummy character module drops in, shows in the slot, and unmounts back to empty (EMPTY-SLOT proof)', () => {
  // Minimal DOM-free harness: the island source is scanned for the slot
  // contract instead of executed (the renderer suite covers live DOM);
  // the LIVE drop-in (dummy box visible in the slot, then gone) is proven
  // by the notch-clone scenario harness - here we pin the contract shape:
  // register validates the factory, attach runs per container, unregister
  // empties both containers, and the registry is frozen for consumers.
  const src = fs.readFileSync(path.join(__dirname, '../src/presence/renderer/damar-island.js'), 'utf8');
  assert.match(src, /register\(factory\) \{[\s\S]*?typeof factory\.create !== 'function'[\s\S]*?return false;/, 'register rejects non-factories');
  assert.match(src, /inst\.attach\(slotContainers\.mini\); inst\.attach\(slotContainers\.stage\);/, 'attach runs once per slot container');
  assert.match(src, /unregister\(\) \{[\s\S]*?slotContainers\.mini\.innerHTML = '';[\s\S]*?slotContainers\.stage\.innerHTML = '';/, 'unregister empties both slot containers');
  assert.match(src, /window\.DamarNotchSlot = Object\.freeze\(/, 'the slot registry is frozen');
  assert.match(src, /isMounted: \(\) => slot\.isMounted\(\)/, 'consumers can ask whether a character is mounted');
});
