'use strict';
/* voice-fx-bridge-verify — verifikasi headless jembatan Dashboard -> voice runtime.
 *
 * Menghubungkan persis jalur produksi, dalam SATU proses Node (tanpa restart,
 * untuk membuktikan perubahan Dashboard berlaku live):
 *   createCoreSettings.update({ voice })  (jalur POST /api/r9/settings Dashboard)
 *     -> onVoiceSettings hook             (persis wiring core-host.cjs)
 *     -> writeVoiceRuntimeConfig          (voice-runtime-config.cjs)
 *     -> configs/voice.json bagian runtime (JsonStore src/voice/config.js)
 *     -> voiceConfig() / currentVoiceFx() (mtime refresh, tanpa restart)
 *     -> WarmSupertonicServer.synthesize  (engines.js, fx=undefined = dari config)
 *     -> supertonic_service.py            (header X-Damar-Fx-Ms/-Pitch/-Style)
 *
 * Kasus: base (default) -> pitch +6 -> jarvis -> kembali default. Tiap kasus
 * juga di-probe langsung ke service dengan payload yang persis dibangun
 * currentVoiceFx() agar header FX terbaca utuh (engines.js hanya meneruskan
 * X-Damar-Fx-Ms ke hasil sintesisnya).
 *
 * Env DAMAR_VOICE_* SENGAJA dibersihkan di proses ini: env memang berprioritas
 * di atas berkas config (desain voiceConfig), jadi tanpa itu berkas hasil
 * jembatan tidak akan terlihat. Itu perilaku desain, bukan bug.
 *
 * Pakai: node scripts/voice-fx-bridge-verify.cjs --root <data/voice> --out <dir> [--port 8141]
 * Keluar: WAV + results-bridge.json di --out (F0 ditambah voice-fx-bridge-f0.py).
 * Kode keluar != 0 bila ada assertion gagal. configs/voice.json worktree
 * dikembalikan ke keadaan semula (atau dihapus bila tadinya tidak ada).
 */
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

const SENTENCE = 'Halo, aku Damar. Semua sistem berjalan normal.';
const args = process.argv.slice(2);
const arg = (name, dflt) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : dflt; };
const ROOT = arg('root', process.env.DAMAR_VOICE_LOCAL_DIR);
const OUT = arg('out', null);
const PORT = Number(arg('port', '8141'));
if (!ROOT || !OUT) { console.error('wajib: --root <data/voice> --out <dir>'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });

const clearedEnv = [];
for (const k of Object.keys(process.env)) {
  if (k === 'DAMAR_VOICE_PITCH_SEMITONES' || k === 'DAMAR_VOICE_STYLE' || k.startsWith('DAMAR_VOICE_JARVIS_')) { clearedEnv.push(k); delete process.env[k]; }
}

const repoRoot = path.join(__dirname, '..');
const voiceJsonPath = path.join(repoRoot, 'configs', 'voice.json');
const priorVoiceJson = fs.existsSync(voiceJsonPath) ? fs.readFileSync(voiceJsonPath) : null;

const { createCoreSettings } = require(path.join(repoRoot, 'apps/desktop/src/core-host/core-settings.cjs'));
const { writeVoiceRuntimeConfig } = require(path.join(repoRoot, 'apps/desktop/src/core-host/voice-runtime-config.cjs'));
const { voiceConfig } = require(path.join(repoRoot, 'src/voice/config.js'));
const { WarmSupertonicServer, currentVoiceFx } = require(path.join(repoRoot, 'src/voice/local/engines.js'));

const results = { sentence: SENTENCE, root: ROOT, port: PORT, voiceJsonPath, clearedEnv, cases: {}, assertions: [] };
const check = (kase, name, pass, detail) => { results.assertions.push({ case: kase, name, pass: !!pass, detail: String(detail ?? '') }); console.log(`[${pass ? 'ok' : 'FAIL'}] ${kase}: ${name} — ${detail}`); };
const fxSubset = c => ({ pitchSemitones: c.pitchSemitones, style: c.style, jarvisPitchSemitones: c.jarvisPitchSemitones, jarvisRingModHz: c.jarvisRingModHz });
const readRuntimeFile = () => { try { return JSON.parse(fs.readFileSync(voiceJsonPath, 'utf8')).runtime || {}; } catch { return {}; } };

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-voice-bridge-'));
  const settingsFile = path.join(tmpDir, 'core-settings.json');
  // Wiring identik dengan core-host.cjs (target di sana: canonical/configs/voice.json;
  // di sini: configs/voice.json worktree — berkas yang dibaca voice runtime worktree).
  const settings = createCoreSettings({ file: settingsFile, isProtected: () => false, onVoiceSettings: v => writeVoiceRuntimeConfig(voiceJsonPath, v) });
  syncStartup();
  function syncStartup() { writeVoiceRuntimeConfig(voiceJsonPath, settings.voice().voice); }

  const server = new WarmSupertonicServer({ port: PORT, root: ROOT });
  try {
    await server.start();
    console.log(`[service] supertonic jalan di :${PORT}, loadMs=${server.loadMs}`);

    const render = async (kase, file) => {
      const r = await server.synthesize(SENTENCE, { voice: 'supertonic-M1', steps: 5, timeoutMs: 300000 });
      fs.writeFileSync(path.join(OUT, file), r.audio);
      return { file, bytes: r.audio.length, ms: r.ms, fxMs: r.fxMs ?? null };
    };
    const probe = async () => {
      const fx = currentVoiceFx();
      const res = await fetch(`http://127.0.0.1:${PORT}/synthesize`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: SENTENCE, voice: 'M1', steps: 5, lang: 'id', ...(fx || {}) }),
        signal: AbortSignal.timeout(300000),
      });
      await res.arrayBuffer();
      return { sentFx: fx, status: res.status, fxMs: res.headers.get('x-damar-fx-ms'), fxPitch: res.headers.get('x-damar-fx-pitch'), fxStyle: res.headers.get('x-damar-fx-style') };
    };
    // core-settings baru menulis berkas pada save pertama; sebelum itu keadaan
    // terbaca dari accessor in-memory (sama seperti yang dilayani Core).
    const readSettingsFile = () => { try { return JSON.parse(fs.readFileSync(settingsFile, 'utf8')).voice; } catch { return null; } };
    const snapshot = () => ({ voiceConfig: fxSubset(voiceConfig()), runtimeFile: readRuntimeFile(), coreSettingsFile: readSettingsFile(), coreSettingsLive: settings.voice().voice });

    // --- Kasus 0: base (default dari startup sync) -------------------------
    let s = snapshot(); results.cases.base = { ...s };
    check('base', 'Core settings default', s.coreSettingsLive.pitchSemitones === 0 && s.coreSettingsLive.style === 'normal', JSON.stringify(s.coreSettingsLive));
    check('base', 'voiceConfig default', s.voiceConfig.pitchSemitones === 0 && s.voiceConfig.style === 'normal', JSON.stringify(s.voiceConfig));
    check('base', 'currentVoiceFx null (tanpa FX)', currentVoiceFx() === null, 'null');
    results.cases.base.render = await render('base', 'damar-voice-bridge-base.wav');
    check('base', 'render tanpa fxMs', results.cases.base.render.fxMs === null, `fxMs=${results.cases.base.render.fxMs}`);
    results.cases.base.headers = await probe();
    check('base', 'header FX absen', results.cases.base.headers.fxMs === null && results.cases.base.headers.fxPitch === null, JSON.stringify(results.cases.base.headers));

    // --- Kasus A: pitch +6 lewat Core settings ----------------------------
    settings.update({ voice: { pitchSemitones: 6 } });
    s = snapshot(); results.cases.plus6 = { ...s };
    check('plus6', 'Core settings file pitch=6', s.coreSettingsFile.pitchSemitones === 6, `pitchSemitones=${s.coreSettingsFile.pitchSemitones}`);
    check('plus6', 'jembatan menulis configs/voice.json pitch=6', s.runtimeFile.pitchSemitones === 6, `runtime.pitchSemitones=${s.runtimeFile.pitchSemitones}`);
    check('plus6', 'voiceConfig live pitch=6 (tanpa restart)', s.voiceConfig.pitchSemitones === 6, `pitchSemitones=${s.voiceConfig.pitchSemitones}`);
    results.cases.plus6.render = await render('plus6', 'damar-voice-bridge-plus6.wav');
    check('plus6', 'render membawa fxMs>0', Number(results.cases.plus6.render.fxMs) > 0, `fxMs=${results.cases.plus6.render.fxMs}`);
    results.cases.plus6.headers = await probe();
    check('plus6', 'header X-Damar-Fx-Pitch = 6', Number(results.cases.plus6.headers.fxPitch) === 6, `fxPitch=${results.cases.plus6.headers.fxPitch}`);
    check('plus6', 'header X-Damar-Fx-Style = normal', results.cases.plus6.headers.fxStyle === 'normal', `fxStyle=${results.cases.plus6.headers.fxStyle}`);

    // --- Kasus B: style jarvis lewat Core settings ------------------------
    settings.update({ voice: { pitchSemitones: 0, style: 'jarvis' } });
    s = snapshot(); results.cases.jarvis = { ...s };
    check('jarvis', 'Core settings file style=jarvis', s.coreSettingsFile.style === 'jarvis', `style=${s.coreSettingsFile.style}`);
    check('jarvis', 'jembatan menulis style=jarvis', s.runtimeFile.style === 'jarvis' && s.runtimeFile.pitchSemitones === 0, JSON.stringify({ style: s.runtimeFile.style, pitchSemitones: s.runtimeFile.pitchSemitones }));
    check('jarvis', 'voiceConfig live style=jarvis', s.voiceConfig.style === 'jarvis', `style=${s.voiceConfig.style}`);
    results.cases.jarvis.render = await render('jarvis', 'damar-voice-bridge-jarvis.wav');
    check('jarvis', 'render membawa fxMs>0', Number(results.cases.jarvis.render.fxMs) > 0, `fxMs=${results.cases.jarvis.render.fxMs}`);
    results.cases.jarvis.headers = await probe();
    check('jarvis', 'header X-Damar-Fx-Style = jarvis', results.cases.jarvis.headers.fxStyle === 'jarvis', `fxStyle=${results.cases.jarvis.headers.fxStyle}`);
    check('jarvis', 'header X-Damar-Fx-Pitch = -2 (offset preset)', Number(results.cases.jarvis.headers.fxPitch) === -2, `fxPitch=${results.cases.jarvis.headers.fxPitch}`);

    // --- Kasus C: kembali ke default ---------------------------------------
    settings.update({ voice: { pitchSemitones: 0, style: 'normal' } });
    s = snapshot(); results.cases.defaults = { ...s };
    check('defaults', 'voiceConfig kembali default', s.voiceConfig.pitchSemitones === 0 && s.voiceConfig.style === 'normal', JSON.stringify(s.voiceConfig));
    check('defaults', 'currentVoiceFx null lagi', currentVoiceFx() === null, 'null');
    results.cases.defaults.render = await render('defaults', 'damar-voice-bridge-defaults.wav');
    check('defaults', 'render tanpa fxMs (perilaku base utuh)', results.cases.defaults.render.fxMs === null, `fxMs=${results.cases.defaults.render.fxMs}`);
    results.cases.defaults.headers = await probe();
    check('defaults', 'header FX absen lagi', results.cases.defaults.headers.fxMs === null, JSON.stringify(results.cases.defaults.headers));
  } finally {
    try { server.stop(); } catch {}
    // Kembalikan configs/voice.json worktree ke keadaan semula.
    try { if (priorVoiceJson) fs.writeFileSync(voiceJsonPath, priorVoiceJson); else fs.rmSync(voiceJsonPath, { force: true }); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
  await new Promise(r => setTimeout(r, 300)); // beri waktu socket fetch tutup sebelum exit
  results.failures = results.assertions.filter(a => !a.pass).length;
  fs.writeFileSync(path.join(OUT, 'results-bridge.json'), JSON.stringify(results, null, 2));
  console.log(`[done] ${results.assertions.length - results.failures}/${results.assertions.length} assertion lulus`);
  return results.failures ? 1 : 0;
}

main().then(code => process.exit(code)).catch(error => { console.error('FATAL', error); try { results.fatal = String(error && error.stack || error); fs.writeFileSync(path.join(OUT, 'results-bridge.json'), JSON.stringify(results, null, 2)); } catch {} process.exit(1); });
