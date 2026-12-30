'use strict';
// The sidebar flame is the single visual authority: the intro flame must equal the full-size sidebar flame cell for
// cell (silhouette, proportions, uniform centring) and row for row in colour (inner gradient), for every animation
// frame, and the static flame must match the idle sidebar. Parsed from the renderer's real ANSI output.
const { test } = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const base = { cols: 132, rows: 50, cwd: 'D:/demo', draft: '', cursor: 0, scroll: 0, theme: 'damar-ember', language: 'en', sidebarEnabled: true, hudPosition: 'right' };
const full = [{ label: 'a', state: 'done' }, { label: 'b', state: 'done' }];   // 100 %: full-size sidebar flame

function render(states) {
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONPATH: path.join(root, 'python-vendor') }; delete env.NO_COLOR;
  const r = spawnSync('python', ['-u', path.join(root, 'src/cli/w5-renderer.py'), '--prototype', path.join(root, 'prototype-w5-cli/20261114-000108')], { input: states.map(s => JSON.stringify(s)).join('\n') + '\n', encoding: 'utf8', env });
  return r.stdout.trim().split('\n').map(l => JSON.parse(l).frame);
}
// Flame rows of one region: [{ text (dedented as a block), colours of the glyph cells }]
function flame(frame, region) {
  const rows = frame.split('\n').map(line => {
    const cells = []; let colour = null;
    for (const m of line.matchAll(/\x1b\[([0-9;]*)m|([^\x1b])/g)) {
      if (m[1] !== undefined) { const c = /38;2;(\d+;\d+;\d+)/.exec(m[1]); if (c) colour = c[1]; else if (m[1] === '0' || m[1] === '') colour = null; }
      else cells.push({ ch: m[2], colour });
    }
    return region === 'sidebar' ? cells.slice(-36, -1) : cells.slice(1, 94);
  });
  const lines = rows.filter(cells => cells.some(c => /[.*·]/.test(c.ch)) && !/[A-Za-z]/.test(cells.map(c => c.ch).join('')));
  const indent = Math.min(...lines.map(cells => cells.findIndex(c => c.ch !== ' ')));
  return lines.slice(0, 18).map(cells => ({ text: cells.slice(indent).map(c => c.ch).join('').trimEnd(), colours: [...new Set(cells.filter(c => /[.*·]/.test(c.ch)).map(c => c.colour))] }));
}

test('intro flame == full-size sidebar flame for every animation frame (silhouette, centring, gradient)', { timeout: 60000 }, () => {
  for (let frame = 0; frame < 4; frame++) {
    const [intro, side] = render([{ ...base, bannerMode: 'flame', animationFrame: frame, messages: [], busy: false },
                                  { ...base, bannerMode: 'flame', animationFrame: frame, messages: [{ role: 'user', text: 'x' }], busy: true, plan: full }]);
    const a = flame(intro, 'intro'), b = flame(side, 'sidebar');
    assert.equal(a.length, 18, 'intro flame rows'); assert.equal(b.length, 18, 'sidebar flame rows');
    assert.deepEqual(a.map(r => r.text), b.map(r => r.text), 'same silhouette, frame ' + frame);
    assert.deepEqual(a.map(r => r.colours), b.map(r => r.colours), 'same per-row gradient, frame ' + frame);
    assert.ok(a.every(r => r.colours.length === 1), 'one colour per row');
  }
});

test('static intro flame == idle sidebar flame', { timeout: 30000 }, () => {
  const [intro, side] = render([{ ...base, bannerMode: 'static', animationFrame: 2, messages: [], busy: false },
                                { ...base, bannerMode: 'static', animationFrame: 2, messages: [{ role: 'user', text: 'x' }], busy: false }]);
  const a = flame(intro, 'intro'), b = flame(side, 'sidebar');
  assert.deepEqual(a.map(r => r.text), b.map(r => r.text));
  assert.deepEqual(a.map(r => r.colours), b.map(r => r.colours));
});

test('running agent turn shows a "Damar · working" box whose border glows (colour changes across frames)', { timeout: 30000 }, () => {
  const state = f => ({ ...base, bannerMode: 'flame', animationFrame: f, messages: [{ role: 'user', text: 'x' }], busy: true, agentBusy: true });
  const frames = render([0, 3, 6].map(state));
  const borderColour = frame => {
    const line = frame.split('\n').find(l => l.replace(/\x1b\[[0-9;]*m/g, '').includes('│ Damar · working [-]1'));
    assert.ok(line, 'working box shown while the agent turn runs');
    assert.ok(!line.includes('◆'), 'head is plain "Damar"');
    return [...line.matchAll(/38;2;(\d+;\d+;\d+)/g)].map(m=>m[1]).join('|');
  };
  const colours = frames.map(borderColour);
  assert.ok(colours.every(Boolean), 'border colour parsed');
  assert.ok(new Set(colours).size >= 2, 'border colour pulses: ' + colours.join(' / '));
  const idle = render([{ ...state(0), busy: false, agentBusy: false }])[0];
  assert.ok(!idle.replace(/\x1b\[[0-9;]*m/g, '').includes('Damar · working'), 'no working box when idle');
});

test('shrunk sidebar flame keeps burning inside (shape + gradient change every tick) with a steady outline: same size, edges fixed, no detached spark', { timeout: 60000 }, () => {
  for (const done of [0, 1, 2, 3]) {
    const plan = [0, 1, 2, 3].map(i => ({ label: 's' + i, state: i < done ? 'done' : 'pending' }));
    // A fresh renderer per frame so the eased size equals the target size.
    const shapes = [0, 1, 2, 3].map(f => flame(render([{ ...base, bannerMode: 'flame', animationFrame: f, messages: [{ role: 'user', text: 'x' }], busy: true, plan }])[0], 'sidebar'));
    const texts = shapes.map(s => s.map(r => r.text));
    assert.ok(texts[0].length >= 3, 'flame shown at ' + done + '/4');
    const edges = rows => rows.map(t => [t.search(/[^ ]/), t.trimEnd().length]);
    for (const s of texts) {
      assert.equal(s.length, texts[0].length, 'same height every frame at ' + done + '/4');
      edges(s).forEach(([l, r], i) => { const [l0, r0] = edges(texts[0])[i]; assert.ok(l === l0 && r === r0, `outline steady (row ${i}) at ${done}/4`); });
    }
    assert.ok(texts.flat().every(t => !/[*·]/.test(t)), 'no detached spark glyph in the shrunk flame');
    assert.ok(new Set(texts.map(s => s.join('|'))).size >= 2, 'the shrunk flame burns (shape changes) at ' + done + '/4');
    assert.equal(new Set(shapes.map(s => s.map(r => r.colours.join()).join('|'))).size, 4, 'gradient advances every tick at ' + done + '/4');
  }
});

test('intro logo animates at rest in flame mode (glyph frames and gradient advance); static mode stays still', { timeout: 60000 }, () => {
  const intro = (mode, f) => ({ ...base, bannerMode: mode, animationFrame: f, messages: [], busy: false });
  const flameFrames = render([0, 1, 2, 3].map(f => intro('flame', f))).map(fr => flame(fr, 'intro'));
  assert.ok(new Set(flameFrames.map(a => a.map(r => r.text).join('\n'))).size >= 3, 'silhouette frames advance');
  assert.ok(new Set(flameFrames.map(a => a.map(r => r.colours.join()).join('|'))).size === 4, 'gradient advances every tick');
  const still = render([0, 1, 2, 3].map(f => intro('static', f))).map(fr => JSON.stringify(flame(fr, 'intro')));
  assert.equal(new Set(still).size, 1, 'static banner does not move');
  // The input layer advances animationFrame while the intro is shown in flame mode (even when idle).
  const src = require('node:fs').readFileSync(path.join(root, 'src/cli/w5-input.cjs'), 'utf8');
  assert.match(src, /this\.introActive&&this\.bannerMode!=='static'/);
});

test('intro flame on a non-maximized window is shrunk whole, never cropped (tip and base kept, title visible)', { timeout: 60000 }, () => {
  const states = [24, 28, 32, 40, 50].map(rows => ({ ...base, cols: 120, rows, bannerMode: 'flame', animationFrame: 1, messages: [], busy: false,
    notice: 'Baru di sini? Ketik help, tekan Tab untuk melihat perintah, atau klik Setting (kanan atas) / ketik settings.' }));
  const frames = render(states);
  frames.forEach((frame, i) => {
    const text = frame.replace(/\x1b\[[0-9;]*m/g, '').split('\n').map(l => l.slice(1, 82));
    assert.ok(text.some(l => l.includes('D A M A R')), 'title visible at ' + states[i].rows + ' rows');
    const title = text.findIndex(l => l.includes('D A M A R'));
    const art = text.slice(4, title).map(l => l.replace(/│/g, ' ').trim()).filter(l => /^[.*·]/.test(l) && /^[ .*·]+$/.test(l));
    if (!art.length) return;                                   // too short: left out rather than cut
    assert.ok(art.length >= 6, 'a shown flame has at least 6 rows');
    assert.ok(art[0].replace(/ /g, '').length <= 4, 'starts at the tip (not cropped from the top): ' + art[0]);
    assert.ok(art.at(-1).replace(/ /g, '').length >= 5, 'ends at the base: ' + art.at(-1));
  });
  // A shrunk intro flame keeps burning (shape and colour).
  const small = render([0, 1, 2, 3].map(f => ({ ...base, cols: 120, rows: 34, bannerMode: 'flame', animationFrame: f, messages: [], busy: false })))
    .map(fr => fr.split(String.fromCharCode(10)).slice(4, 30).join('|'));
  assert.ok(new Set(small).size === 4, 'shrunk intro flame colours move every tick');
});
