# Provider-agnostic build: no built-in live provider exists. The live row is an Owner connection named
# "local-lab", added before the Settings steps (e.g. `connect local-lab http://127.0.0.1:<stub-port>/v1`).
"""Base URL field acceptance probe in a real console window (conhost):
python -B tests/visible-baseurl-probe.py <new dir under D:/Damar/R9_WORK/r7r3-scratch>

Spawns an isolated scratch Core host (runtime-chosen loopback port, fixtures enabled, scratch-only
key store / settings / sandbox registry), launches RUN_DAMAR_CLI.ps1 in THIS console, injects
synthetic console MOUSE/KEY records (WriteConsoleInputW, not HID) and reads the actual screen buffer.
Covers exactly the user flow that was failing: open Settings -> click the live provider option ->
click the Base URL field -> type a replacement URL -> click API Key -> type -> observe the mask ->
Esc discards. No real credential is used, nothing is Applied, and no inference is attempted.
DAMAR_INPUT_DIAG records every click's hit result for the report."""
import ctypes as c
from ctypes import wintypes as w
import json
import os
import re
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path


class Coord(c.Structure):
    _fields_ = [("X", c.c_short), ("Y", c.c_short)]


class Key(c.Structure):
    _fields_ = [("down", w.BOOL), ("repeat", w.WORD), ("vk", w.WORD), ("scan", w.WORD), ("char", c.c_wchar), ("control", w.DWORD)]


class Mouse(c.Structure):
    _fields_ = [("pos", Coord), ("buttons", w.DWORD), ("control", w.DWORD), ("flags", w.DWORD)]


class Event(c.Union):
    _fields_ = [("key", Key), ("mouse", Mouse), ("padding", c.c_byte * 16)]


class Record(c.Structure):
    _fields_ = [("kind", w.WORD), ("event", Event)]


class SmallRect(c.Structure):
    _fields_ = [("Left", c.c_short), ("Top", c.c_short), ("Right", c.c_short), ("Bottom", c.c_short)]


class Info(c.Structure):
    _fields_ = [("size", Coord), ("cursor", Coord), ("attr", w.WORD), ("window", SmallRect), ("max", Coord)]


SCRATCH = "D:/Damar/R9_WORK/r7r3-scratch"
NEW_URL = "http://localhost:20128/v1"
TYPED_KEY = "synthetic-probe-key"   # synthetic draft input only; Esc discards it, it is never sent


def main():
    directory = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else None
    if directory is None or not directory.is_relative_to(Path(SCRATCH).resolve()) or directory == Path(SCRATCH).resolve():
        print(json.dumps({"pass": False, "error": "INVALID_PROBE_DIR", "need": SCRATCH}))
        return
    directory.mkdir(exist_ok=False)
    root = Path(__file__).resolve().parents[1]
    diag_path = directory / "input-diag.jsonl"
    diag_path.write_text("", encoding="utf-8")
    os.environ["DAMAR_INPUT_DIAG"] = str(diag_path)
    kernel = c.WinDLL("kernel32", use_last_error=True)
    kernel.GetStdHandle.restype = w.HANDLE
    kernel.CloseHandle.argtypes = [w.HANDLE]
    kernel.WriteConsoleInputW.argtypes = [w.HANDLE, c.POINTER(Record), w.DWORD, c.POINTER(w.DWORD)]
    kernel.CreateFileW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, c.c_void_p, w.DWORD, w.DWORD, w.HANDLE]
    kernel.CreateFileW.restype = w.HANDLE
    kernel.ReadConsoleOutputCharacterW.argtypes = [w.HANDLE, w.LPWSTR, w.DWORD, Coord, c.POINTER(w.DWORD)]
    kernel.GetConsoleScreenBufferInfo.argtypes = [w.HANDLE, c.POINTER(Info)]
    kernel.GetConsoleWindow.restype = w.HANDLE
    user = c.WinDLL("user32", use_last_error=True)
    user.GetAncestor.restype = w.HANDLE
    cls = c.create_unicode_buffer(256); user.GetClassNameW(user.GetAncestor(kernel.GetConsoleWindow(), 2), cls, 256)
    handle = kernel.GetStdHandle(-10)
    if os.environ.get('DAMAR_PROBE_COLS'):
        width = int(os.environ['DAMAR_PROBE_COLS'])
        out = kernel.CreateFileW('CONOUT$', 0xC0000000, 3, None, 3, 0, None)
        kernel.SetConsoleWindowInfo.argtypes = [w.HANDLE, w.BOOL, c.POINTER(SmallRect)]
        kernel.SetConsoleScreenBufferSize.argtypes = [w.HANDLE, Coord]
        rect = SmallRect(0, 0, width - 1, 29)
        kernel.SetConsoleWindowInfo(out, True, c.byref(rect))
        kernel.SetConsoleScreenBufferSize(out, Coord(width, 30))
        kernel.CloseHandle(out)

    def write(records):
        array = (Record * len(records))(*records); n = w.DWORD()
        if not kernel.WriteConsoleInputW(handle, array, len(records), c.byref(n)):
            raise c.WinError(c.get_last_error())

    def keys(text):
        recs = []
        for ch in text:
            for down in (True, False):
                r = Record(); r.kind = 1; r.event.key = Key(down, 1, 13 if ch == "\r" else 27 if ch == "\x1b" else 0, 0, ch, 0); recs.append(r)
        write(recs)

    def mouse(x, y, buttons=0, flags=0):
        r = Record(); r.kind = 2; r.event.mouse = Mouse(Coord(x, y), buttons, 0, flags); write([r])

    def rows():
        out = kernel.CreateFileW("CONOUT$", 0xC0000000, 3, None, 3, 0, None)
        info = Info(); kernel.GetConsoleScreenBufferInfo(out, c.byref(info))
        width, top, bottom = info.size.X, info.window.Top, info.window.Bottom
        count = width * (bottom - top + 1); buf = c.create_unicode_buffer(count + 1); got = w.DWORD()
        kernel.ReadConsoleOutputCharacterW(out, buf, count, Coord(0, top), c.byref(got)); kernel.CloseHandle(out)
        text = buf[:got.value]
        return top, [text[i:i + width] for i in range(0, len(text), width)]

    def find(needle):
        top, lines = rows()
        for i, line in enumerate(lines):
            x = line.find(needle)
            if x >= 0:
                return x, top + i
        return None

    def wait_for(needle, timeout=6):
        end = time.time() + timeout
        while time.time() < end:
            if find(needle):
                return True
            time.sleep(0.15)
        return False

    def wait_absent(needle, timeout=6):
        end = time.time() + timeout
        while time.time() < end:
            if not find(needle):
                return True
            time.sleep(0.15)
        return False

    def dump(name):
        (directory / name).write_text("\n".join(l.rstrip() for l in rows()[1]), encoding="utf-8")
        if os.environ.get('DAMAR_PROBE_SCREENSHOTS') == '1':
            shot = directory / (Path(name).stem + '.png')
            script = '''Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; $r=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object System.Drawing.Bitmap($r.Width,$r.Height); $g=[System.Drawing.Graphics]::FromImage($b); $g.CopyFromScreen($r.Location,[System.Drawing.Point]::Empty,$r.Size); $b.Save($args[0]); $g.Dispose(); $b.Dispose()'''
            script = script.replace('$args[0]', "'" + str(shot).replace("'", "''") + "'")
            result = subprocess.run(['powershell.exe', '-NoProfile', '-Command', script], capture_output=True, timeout=15)
            if result.returncode or not shot.exists():
                raise RuntimeError('SCREENSHOT_CAPTURE_FAILED')

    def click_at(x, y):
        clicks.append((x, y))
        mouse(x, y, 1, 0); time.sleep(0.15); mouse(x, y, 0, 0); time.sleep(0.35)

    def click_center(needle):
        pos = find(needle)
        if pos:
            click_at(pos[0] + max(2, len(needle) // 2), pos[1])
        return pos

    # ---- scratch Core on a runtime-chosen loopback port ----
    probe = socket.socket(); probe.bind(("127.0.0.1", 0)); port = probe.getsockname()[1]; probe.close()
    core_dir = directory / "session"
    core_env = {**os.environ,
                "DAMAR_CORE_PORT": str(port),
                "DAMAR_KEY_STORE": str(directory / "keys"),
                "DAMAR_CORE_SETTINGS_FILE": str(directory / "core-settings.json"),
                "DAMAR_SANDBOX_REGISTRY": str(directory / "sandbox-ledger.jsonl"),
                "DAMAR_CORE_TEST_FIXTURES": "1"}
    for k in ("DAMAR_TOKEN", "DAMAR_CORE_URL", "NODE_OPTIONS", "NO_COLOR"):
        core_env.pop(k, None)
    core_out = open(directory / "core-out.log", "wb")
    core_err = open(directory / "core-err.log", "wb")
    bridge = "const {spawn}=require('node:child_process');const h=spawn(process.execPath,process.argv.slice(1),{stdio:['ignore','inherit','inherit','ipc']});process.stdin.once('data',()=>{if(h.connected)h.send({type:'R7R3_STOP'});});h.on('exit',c=>process.exit(c??1));"
    core = subprocess.Popen([str(root / "inherited-v53/node.exe"), '-e', bridge, str(root / "src/core-host/core-host.cjs"), str(core_dir)],
                            cwd=root, env=core_env, stdin=subprocess.PIPE, stdout=core_out, stderr=core_err)
    ready = False
    end = time.time() + 90
    while time.time() < end and not ready:
        time.sleep(0.3)
        try:
            ready = '{"status":"READY"' in (directory / "core-out.log").read_text(encoding="utf-8", errors="replace")
        except OSError:
            ready = False
    checks, notes, errors, clicks = {}, {}, [], []

    def lifecycle():
        """Readback only: the requester token is read from the scratch credentials file, never printed."""
        try:
            creds = json.loads((core_dir / "credentials.json").read_text(encoding="utf-8"))
            req = urllib.request.Request(f"http://127.0.0.1:{port}/api/r9/lifecycle",
                                         headers={"authorization": "Bearer " + creds["requester"]})
            with urllib.request.urlopen(req, timeout=5) as r:
                data = json.loads(r.read().decode("utf-8")).get("data", {})
            return {"ok": True, "state": (data.get("state") or {}).get("state"), "outstanding": data.get("outstanding")}
        except Exception as error:
            return {"ok": False, "error": repr(error)[:120]}

    def stop_core():
        """Stop only after lifecycle reports zero outstanding work (scratch core, no turns were run)."""
        info = lifecycle()
        for _ in range(10):
            outstanding = info.get("outstanding") or {}
            if info.get("ok") and outstanding.get("jobStateAvailable") is True and all(
                    outstanding.get(name) == 0 for name in ("activeTurns", "pendingPermissions", "activePandawaRuns", "queuedPandawaRuns", "activeJobs")):
                break
            time.sleep(0.5); info = lifecycle()
        else:
            return {"lifecycle": info, "stopped": False, "reason": "IDLE_NOT_CONFIRMED"}
        core.stdin.write(b'stop\n'); core.stdin.flush()
        core.wait(timeout=20)
        return {"lifecycle": info, "gracefulExitCode": core.returncode}

    def drive():
        try:
            checks["cli_started"] = wait_for("Enter kirim", 15)   # fresh profile -> Indonesian default UI
            keys("settings\r")
            checks["settings_opens"] = wait_for("Pusat Kontrol Pengaturan", 10)
            time.sleep(1.0); dump("screen-1-settings.txt")
            # 1. The provider value box: clicking it must open the dropdown option rows.
            pos = click_center("offline-fixture-a")
            notes["providerBoxClick"] = pos
            checks["provider_options_listed"] = wait_for("local-lab", 6)
            dump("screen-2-dropdown.txt")
            # 2. Click the live provider option; the Base URL / API Key controls become editable.
            option = click_center("local-lab")
            notes["providerOptionClick"] = option
            time.sleep(1.0)
            checks["provider_switched_to_live"] = find("local-lab") is not None
            dump("screen-3-live-provider.txt")
            # 3. THE failing flow: click the Base URL field, then type; typing must replace the URL.
            url_pos = click_center("http://")
            notes["baseUrlClick"] = url_pos
            keys(NEW_URL); time.sleep(0.6); dump("screen-4-url-typed.txt")
            checks["base_url_click_focus_and_type"] = wait_for("localhost:20128", 8)
            # 4. API Key behaves the same and stays masked.
            key_pos = click_center("API Key")
            notes["apiKeyClick"] = key_pos
            keys(TYPED_KEY); time.sleep(0.6); dump("screen-5-key-typed.txt")
            checks["api_key_masked_on_screen"] = wait_for("•" * len(TYPED_KEY), 8)
            # 5. Esc discards the draft: nothing was applied, no request was sent.
            keys("\x1b")
            checks["esc_discards"] = wait_absent("Pusat Kontrol Pengaturan", 8)
            keys('settings\r'); wait_for('Pusat Kontrol Pengaturan', 8); time.sleep(0.5)
            click_center('6 Diagnostik'); time.sleep(0.4)
            checks['card6_visible'] = wait_for('6. Diagnostik', 6)
            dump('screen-6-actions.txt')
            checks['card6_cancel_click'] = click_center('Batal') is not None
            checks['card6_cancel_closes'] = wait_absent('Pusat Kontrol Pengaturan', 8)
            keys("exit\r")
        except Exception as error:
            errors.append(repr(error)[:200])
            try:
                keys("exit\r")
            except Exception:
                pass

    driver = threading.Thread(target=drive, daemon=True); driver.start()
    launcher = subprocess.Popen(["powershell.exe", "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                                 str(root / "RUN_DAMAR_CLI.ps1"), "-Session", str(core_dir),
                                 "-CoreUrl", f"http://127.0.0.1:{port}", "-UiProfile", str(directory / "profile")],
                                cwd=root)
    try:
        code = launcher.wait(timeout=150)
    except subprocess.TimeoutExpired:
        launcher.kill(); code = None; errors.append("LAUNCHER_TIMEOUT")
    driver.join(timeout=3)
    out = kernel.CreateFileW("CONOUT$", 0xC0000000, 3, None, 3, 0, None)
    win = Info(); kernel.GetConsoleScreenBufferInfo(out, c.byref(win)); kernel.CloseHandle(out)
    info = {"port": port, "coreHostPid": core.pid, "windowClass": cls.value,
            "window": {"cols": win.size.X, "rows": win.window.Bottom - win.window.Top + 1}}
    # Input-layer diagnostics: every click's received coordinates and Settings hit result (never typed text).
    try:
        records = [json.loads(line) for line in diag_path.read_text(encoding="utf-8").splitlines() if line.strip()]
        notes["diagChromeClicks"] = [r for r in records if r.get("ev") == "chromeClick"][-12:]
        downs = [(r.get("x"), r.get("y")) for r in records if r.get("ev") == "chromeClick" and r.get("hit")]
        notes["diagHitCoordinates"] = downs[-16:]
        notes["injectedClicks"] = clicks
        notes["mouseRoundTripExact"] = bool(clicks) and all(pos in downs for pos in clicks)
        checks["mouse_coordinates_roundtrip"] = notes["mouseRoundTripExact"]
    except Exception as error:
        notes["diagReadError"] = repr(error)[:120]
    notes["coreStop"] = stop_core() if core.pid else None
    report = {"classification": "NATIVE_CONSOLE_INJECTED_INPUT (mouse + key records, not HID)", **info,
              "checks": checks, "notes": notes, "errors": errors, "launcherExitCode": code,
              "coreStillRunning": core.poll() is None, "humanInput": "NOT_RUN", "typedSecretLogged": False}
    report["pass"] = bool(checks) and all(checks.values()) and not errors and code == 0 and core.poll() is not None
    (directory / "result.json").write_text(json.dumps(report, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
