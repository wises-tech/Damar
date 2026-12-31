#!/usr/bin/env node
// damar_chat_demo.mjs — one live chat turn through the running Damar core that
// asks Damar to draw in Paint, then captures the Paint window and diffs it.
//
//   node damar_chat_demo.mjs ["prompt"]
//
// Reads the owner token from %APPDATA%\Damar\core-tokens.json, POSTs a turn to
// http://127.0.0.1:29623/api/r9/turns, waits for the turn to finish, then
// captures the Paint window to artifacts\paint-demo-damar.png and reports the
// changed-pixel count against the baseline taken before the turn.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = 'C:\\Workspace\\Damar';
const APPDATA = process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
const TOKENS = path.join(APPDATA, 'Damar', 'core-tokens.json');
const PORT = Number(process.env.DAMAR_PORT || 29623);
const BASE = `http://127.0.0.1:${PORT}`;
const BEFORE = path.join(ROOT, 'scratch', 'paint-demo-before.png');
const AFTER = path.join(ROOT, 'artifacts', 'paint-demo-damar.png');
const PROMPT = process.env.DEMO_PROMPT_FILE
  ? fs.readFileSync(process.env.DEMO_PROMPT_FILE, 'utf8').trim()
  : (process.argv.slice(2).join(' ') || 'Jendela Paint sudah dibuka dan berada di layar. Lakukan dengan damar_control action simbion.*: (1) simbion.act target "window:Paint" verb "focus" (tanpa grant; approval owner sudah aktif), (2) simbion.act target "window:Paint" verb "uia.invoke" args {"name":"Pencil","kind":"Button"} untuk memilih alat Pencil, (3) gambar garis di kanvas dengan computer_use_act (drag mouse: down di satu titik kanvas, gerakkan, up) atau computer_use_ground/act. Laporkan receipt.verified tiap langkah dan apa yang sudah digambar.');

function ps(script) {
  const enc = Buffer.from(script, 'utf16le').toString('base64');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', enc], { encoding: 'utf8', timeout: 60000 });
  return { status: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

// Capture the Paint window (restored if minimized) to `file`; prints the window rect.
function capturePaint(file) {
  const script = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -TypeDefinition @'
using System;using System.Runtime.InteropServices;using System.Text;
public class DCap{
 public delegate bool E(IntPtr h,IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumWindows(E cb,IntPtr l);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
 [StructLayout(LayoutKind.Sequential)] public struct RECT{public int L,T,R,B;}
 public static IntPtr Find(string part){IntPtr r=IntPtr.Zero;EnumWindows((h,l)=>{var s=new StringBuilder(256);GetWindowText(h,s,256);if(IsWindowVisible(h)&&s.ToString().IndexOf(part,StringComparison.OrdinalIgnoreCase)>=0){r=h;return false;}return true;},IntPtr.Zero);return r;}
}
'@
$h=[DCap]::Find('Paint')
if($h -eq [IntPtr]::Zero){ '{"found":false}'; exit 0 }
if([DCap]::IsIconic($h)){ [void][DCap]::ShowWindow($h,9); Start-Sleep -Milliseconds 600 }
[void][DCap]::ShowWindow($h,5)
[void][DCap]::SetForegroundWindow($h)
Start-Sleep -Milliseconds 500
if([DCap]::IsIconic($h)){ [void][DCap]::ShowWindow($h,9); Start-Sleep -Milliseconds 600 }
$r=New-Object DCap+RECT
[void][DCap]::GetWindowRect($h,[ref]$r)
if($r.L -le -30000){ [void][DCap]::SetWindowPos($h,[IntPtr]::Zero,100,60,1500,900,0x0040); Start-Sleep -Milliseconds 400; [void][DCap]::GetWindowRect($h,[ref]$r) }
$w=$r.R-$r.L; $ht=$r.B-$r.T
$bmp=New-Object System.Drawing.Bitmap $w,$ht
$g=[System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.L,$r.T,0,0,(New-Object System.Drawing.Size $w,$ht))
$bmp.Save('${file.replace(/'/g, "''")}',[System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
@{found=$true;x=$r.L;y=$r.T;w=$w;h=$ht} | ConvertTo-Json -Compress
`;
  const r = ps(script);
  try { return JSON.parse(r.out.split(/\r?\n/).filter(Boolean).pop() || '{}'); }
  catch { return { found: false, raw: r.out, err: r.err }; }
}

function diffPixels(aFile, bFile) {
  const script = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;using System.Drawing;using System.Drawing.Imaging;using System.Runtime.InteropServices;
public class DDiff{ public static long Diff(Bitmap a,Bitmap b){
 int w=Math.Min(a.Width,b.Width), h=Math.Min(a.Height,b.Height);
 var ra=new Rectangle(0,0,w,h);
 var da=a.LockBits(ra,ImageLockMode.ReadOnly,PixelFormat.Format32bppArgb);
 var db=b.LockBits(ra,ImageLockMode.ReadOnly,PixelFormat.Format32bppArgb);
 int len=Math.Abs(da.Stride)*h; var ba=new byte[len]; var bb=new byte[len];
 Marshal.Copy(da.Scan0,ba,0,len); Marshal.Copy(db.Scan0,bb,0,len);
 a.UnlockBits(da); b.UnlockBits(db);
 long c=0; for(int i=0;i<len;i+=4){ if(ba[i]!=bb[i]||ba[i+1]!=bb[i+1]||ba[i+2]!=bb[i+2]) c++; }
 return c; } }
'@
$a=[System.Drawing.Bitmap]::FromFile('${aFile.replace(/'/g, "''")}')
$b=[System.Drawing.Bitmap]::FromFile('${bFile.replace(/'/g, "''")}')
@{w=$a.Width;h=$a.Height;changed=[DDiff]::Diff($a,$b)} | ConvertTo-Json -Compress
`;
  const r = ps(script);
  try { return JSON.parse(r.out.split(/\r?\n/).filter(Boolean).pop() || '{}'); }
  catch { return { changed: -1, raw: r.out, err: r.err }; }
}

const token = JSON.parse(fs.readFileSync(TOKENS, 'utf8')).owner;
const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

const before = capturePaint(BEFORE);
console.log('baseline', JSON.stringify(before));
if (!before.found) { console.error('Paint window not found'); process.exit(1); }

const res = await fetch(`${BASE}/api/r9/turns`, {
  method: 'POST', headers: auth, body: JSON.stringify({ text: PROMPT, channel: 'console' })
});
const posted = await res.json();
const id = posted?.data?.id;
console.log('turn', res.status, id);
if (!id) { console.error(JSON.stringify(posted)); process.exit(1); }

let state = 'RUNNING', snap = null;
const started = Date.now();
while (Date.now() - started < 300000) {
  await new Promise(r => setTimeout(r, 2000));
  const r = await fetch(`${BASE}/api/r9/turns/${id}`, { headers: auth });
  if (!r.ok) continue;
  snap = (await r.json()).data;
  state = snap?.state || 'UNKNOWN';
  if (state !== 'RUNNING') break;
}
console.log('turn state', state, 'after', Math.round((Date.now() - started) / 1000), 's');
const toolCalls = (snap?.events || []).filter(e => e.type === 'tool_call').map(e => e.name);
console.log('toolCalls', JSON.stringify(toolCalls));
const result = snap?.result || {};
console.log('result', JSON.stringify(result).slice(0, 3000));

const after = capturePaint(AFTER);
console.log('after', JSON.stringify(after));
const diff = diffPixels(BEFORE, AFTER);
console.log('pixelDiff', JSON.stringify(diff));
const summary = { id, state, toolCalls, before, after, diff, artifact: AFTER };
fs.writeFileSync(path.join(ROOT, 'scratch', 'paint-demo-summary.json'), JSON.stringify(summary, null, 2));
process.exit(state === 'COMPLETED' && (diff.changed ?? 0) > 0 ? 0 : 2);
