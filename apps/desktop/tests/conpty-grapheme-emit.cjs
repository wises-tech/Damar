'use strict';
// Distinguishes product output from console-buffer readback: types CJK + combining sequence into the real W5 CLI under
// ConPTY and checks the exact code points the CLI emits (VT stream). Usage: node tests/conpty-grapheme-emit.cjs <report.json>
const fs = require('node:fs'), path = require('node:path');
const pty = require('C:/Workspace/Damar/node_modules/node-pty');
const root = path.resolve(__dirname, '..'), out = process.argv[2];
const env = { ...process.env, PYTHONIOENCODING: 'utf-8' }; delete env.DAMAR_TOKEN; delete env.NODE_OPTIONS;
const scratch = fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/claude-grapheme-'), receipt = path.join(scratch, 'exit.json');
const term = pty.spawn(path.join(root, 'inherited-v53/node.exe'), [path.join(root, 'tests/native-cli-supervisor.cjs'), 'w5-main.cjs', '-', receipt], { cols: 120, rows: 40, cwd: root, env, useConpty: true });
let all = '', typed = false, after = '';
const draft = '\u65e5\u672c e\u0301 \ud83d\udc68\u200d\ud83d\udcbb';
term.onData(d => { all += d; if (typed) after += d; if (!typed && /Enter (?:send|kirim)/.test(all)) { typed = true; setTimeout(() => term.write(draft), 200); setTimeout(() => { term.write('\x1b'); setTimeout(() => term.write('exit\r'), 300); }, 1500); } });
term.onExit(({ exitCode }) => {
  let child = null; try { child = JSON.parse(fs.readFileSync(receipt, 'utf8')); } catch {}
  const plain = after.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
  const report = { classification: 'CONPTY_SYNTHETIC VT-stream grapheme emission', draftCodePoints: [...draft].map(c => c.codePointAt(0).toString(16)),
    emitsCjk: plain.includes('\u65e5\u672c'), emitsCombiningSequence: plain.includes('e\u0301'), emitsZwjEmoji: plain.includes('\ud83d\udc68\u200d\ud83d\udcbb'),
    replacementCharEmitted: plain.includes('\ufffd'), childExit: child, outerExitCode: exitCode };
  { const i = plain.lastIndexOf('\u65e5\u672c'); report.afterCjk = i < 0 ? null : [...plain.slice(i, i + 14)].map(c => c.codePointAt(0).toString(16)); }
  report.pass = report.emitsCjk && report.emitsCombiningSequence && !report.replacementCharEmitted && child?.code === 0;
  fs.writeFileSync(out, JSON.stringify(report, null, 2)); console.log(JSON.stringify(report)); process.exit(report.pass ? 0 : 1);
});
