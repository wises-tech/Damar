'use strict';
// Damar Notch interim character (Owner-supplied "Moci" 2D, delivered
// 2026-11-25 17:23 WIB) - extraction integrity + slot wiring pins.
// The live mount (canvas in the slot, states firing from Core events) is
// proven by the notch-clone scenario harness; here we pin the module's
// data and contract shape in Node.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, '../src/presence/renderer/damar-notch-moci.js'), 'utf8');
const Moci = require(path.join(__dirname, '../src/presence/renderer/damar-notch-moci.js'));

test('moci extraction: all 17 Owner sprites and the full 29-state catalog survived', () => {
  assert.equal(Moci.SPRITE_KEYS.length, 17);
  for (const k of ['happy', 'love', 'smug', 'wink', 'puppy', 'amazed', 'thinking', 'grumpy', 'calm', 'cry', 'dizzy', 'error', 'sleep', 'focus', 'shock', 'idea', 'shy']) assert.ok(Moci.SPRITE_KEYS.includes(k), k);
  assert.equal(Object.keys(Moci.CATALOG).length, 29);
  // Every catalog sprite reference resolves to a real sprite.
  for (const [key, cfg] of Object.entries(Moci.CATALOG)) assert.ok(Moci.SPRITE_KEYS.includes(cfg.sprite), `${key} -> ${cfg.sprite}`);
  // The seal states the approval flow depends on.
  assert.equal(Moci.CATALOG.approve.fx, 'stamp');
  assert.equal(Moci.CATALOG.approve.sound, 'stamp');
  assert.equal(Moci.CATALOG.reject.fx, 'reject');
  assert.equal(Moci.CATALOG.reject.sound, 'reject');
  assert.equal(Moci.CATALOG.dansa.sound, 'dance');
  assert.equal(Moci.CATALOG.error.sound, 'glitch');
});

test('moci wiring: island emotes map to catalog states; slot API surface is complete', () => {
  for (const [emote, activity] of Object.entries(Moci.EMOTE_TO_ACTIVITY)) assert.ok(Moci.CATALOG[activity], `${emote} -> ${activity}`);
  for (const emote of ['senang', 'berpikir', 'siaga', 'pulih']) assert.ok(Moci.EMOTE_TO_ACTIVITY[emote], emote + ' mapped');
  assert.equal(typeof Moci.create, 'function');
  for (const pin of ['attach(el)', 'reactDecision(kind)', 'reactQuestion()', 'reactError()', 'setMediaPlaying(playing)', 'playIntro()', 'setSfxEnabled(b)', 'getState()']) assert.ok(SRC.includes(pin), pin);
  // Self-registration through the slot is the mount path (interim character).
  assert.match(SRC, /window\.DamarNotchSlot\.register\(DamarNotchMoci\)/);
});

test('moci ships offline: no CDN or network references anywhere in the module', () => {
  assert.doesNotMatch(SRC, /https?:\/\//, 'no remote URLs (the Owner demo loaded Tailwind/Google Fonts from CDN; the notch module must not)');
  assert.doesNotMatch(SRC, /cdn\.|tailwind|googleapis/, 'no CDN leftovers');
  for (const furniture of ['barEnergy', 'barMood', 'barBond', 'actionStrip', 'speechBubble', 'stateBadge', 'waveCanvas']) assert.ok(!SRC.includes(furniture), 'demo furniture left behind: ' + furniture);
});
