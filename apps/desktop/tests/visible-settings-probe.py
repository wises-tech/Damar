# Provider-agnostic build: no built-in live provider exists. The live row is an Owner connection named
# "local-lab", added before the Settings steps (e.g. `connect local-lab http://127.0.0.1:<stub-port>/v1`).
"""Native Settings Control Center probe (S7) against the real isolated Core, in the window under test.
python -B tests/visible-settings-probe.py <new dir> <title> [package root]
Runs inside Windows Terminal or conhost. Starts an isolated Core host (offline fixtures only, no live inference) and a
synthetic workspace, launches the packaged launcher with a fresh private profile, drives it with synthetic console
records (WriteConsoleInputW keys + mouse, not HID) and captures the window's own pixels with PrintWindow.
Journey: header "Setting" click opens the six-card form with Core values -> keyboard: provider dropdown -> fixture B,
model dropdown -> 2nd model -> mouse: theme dropdown -> tokyonight -> Save -> Owner confirmation -> approve -> verify
Core (provider status) and the private profile file -> reopen shows the saved values -> Cancel discards a drafted toggle
-> validation: local-lab with a non-loopback URL and a malformed key is refused before anything is sent, the key
is masked on screen -> exit. Writes PNG keyframes, buffer texts and result.json (scopedFunctionalPass; pass:false
because the visual verdict belongs to the Owner)."""
import ctypes as c
from ctypes import wintypes as w
import json, os, re, subprocess, sys, threading, time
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
class BitmapInfoHeader(c.Structure):
    _fields_ = [("biSize", w.DWORD), ("biWidth", w.LONG), ("biHeight", w.LONG), ("biPlanes", w.WORD), ("biBitCount", w.WORD),
                ("biCompression", w.DWORD), ("biSizeImage", w.DWORD), ("biXPelsPerMeter", w.LONG), ("biYPelsPerMeter", w.LONG),
                ("biClrUsed", w.DWORD), ("biClrImportant", w.DWORD)]

VK = {"\r": 13, "\x1b": 27, "\t": 9, "\b": 8}
TYPED_KEY = "probe key"   # contains a space: refused as INVALID_API_KEY_FORMAT; must never appear on screen


def main():
    import cv2, numpy as np
    directory = Path(sys.argv[1]).resolve(); directory.mkdir(exist_ok=False)
    title = sys.argv[2]
    package = Path(sys.argv[3]).resolve() if len(sys.argv) > 3 else Path(__file__).resolve().parents[1]
    core_dir = Path(f"D:/Damar/R9_WORK/r7r3-scratch/claude-settings-{time.strftime('%Y%m%d%H%M%S')}-{os.getpid()}")
    workspace = Path(str(core_dir) + "-ws"); workspace.mkdir(parents=True)
    (workspace / "README.md").write_text("# Settings probe workspace\n", encoding="utf-8")
    profile = directory / "profile"
    try:
        c.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        pass
    kernel = c.WinDLL("kernel32", use_last_error=True); user = c.WinDLL("user32", use_last_error=True); gdi = c.WinDLL("gdi32", use_last_error=True)
    kernel.GetConsoleWindow.restype = w.HWND; kernel.GetStdHandle.restype = w.HANDLE
    kernel.CreateFileW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, c.c_void_p, w.DWORD, w.DWORD, w.HANDLE]; kernel.CreateFileW.restype = w.HANDLE
    kernel.ReadConsoleOutputCharacterW.argtypes = [w.HANDLE, w.LPWSTR, w.DWORD, Coord, c.POINTER(w.DWORD)]
    kernel.GetConsoleScreenBufferInfo.argtypes = [w.HANDLE, c.POINTER(Info)]
    user.GetAncestor.restype = w.HWND; user.GetWindowDC.restype = w.HDC; user.GetWindowDC.argtypes = [w.HWND]
    user.ReleaseDC.argtypes = [w.HWND, w.HDC]; user.PrintWindow.argtypes = [w.HWND, w.HDC, w.UINT]
    user.GetWindowRect.argtypes = [w.HWND, c.POINTER(w.RECT)]
    gdi.CreateCompatibleDC.restype = w.HDC; gdi.CreateCompatibleDC.argtypes = [w.HDC]
    gdi.CreateCompatibleBitmap.restype = w.HBITMAP; gdi.CreateCompatibleBitmap.argtypes = [w.HDC, c.c_int, c.c_int]
    gdi.SelectObject.restype = w.HGDIOBJ; gdi.SelectObject.argtypes = [w.HDC, w.HGDIOBJ]; gdi.DeleteObject.argtypes = [w.HGDIOBJ]; gdi.DeleteDC.argtypes = [w.HDC]
    gdi.GetDIBits.argtypes = [w.HDC, w.HBITMAP, w.UINT, w.UINT, c.c_void_p, c.c_void_p, w.UINT]
    kernel.SetConsoleTitleW(title)
    console_window = kernel.GetConsoleWindow()
    cls = c.create_unicode_buffer(256); user.GetClassNameW(user.GetAncestor(console_window, 2), cls, 256)
    if cls.value == "ConsoleWindowClass":
        user.ShowWindow(console_window, 3)
    time.sleep(1.5)
    hwnd = user.GetAncestor(console_window, 2) if cls.value == "ConsoleWindowClass" else None
    if hwnd is None:
        found = []
        cb_type = c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
        def cb(h, _):
            n = user.GetWindowTextLengthW(h); b = c.create_unicode_buffer(n + 1); user.GetWindowTextW(h, b, n + 1)
            if title in b.value and user.IsWindowVisible(h):
                found.append(h)
            return True
        user.EnumWindows(cb_type(cb), 0)
        hwnd = found[0] if found else None
        if hwnd:
            user.ShowWindow(hwnd, 3); time.sleep(1.0)
    handle = kernel.GetStdHandle(-10)
    errors, checks, notes = [], {}, {}

    def write(records):
        arr = (Record * len(records))(*records); kernel.WriteConsoleInputW(handle, arr, len(records), c.byref(w.DWORD()))
    def key(vk, ch="\0", control=0):
        out = []
        for down in (True, False):
            r = Record(); r.kind = 1; r.event.key = Key(down, 1, vk, 0, ch, control); out.append(r)
        write(out); time.sleep(0.12)
    def typed(text):
        for ch in text:
            key(VK.get(ch, 0), ch); time.sleep(0.03)
    DOWN, TAB = 0x28, 0x09
    def click(x, y):
        for buttons in (1, 0):
            r = Record(); r.kind = 2; r.event.mouse = Mouse(Coord(x, y), buttons, 0, 0); write([r]); time.sleep(0.06)
        time.sleep(0.3)

    def buffer_rows():
        out = kernel.CreateFileW("CONOUT$", 0xC0000000, 3, None, 3, 0, None)
        info = Info(); kernel.GetConsoleScreenBufferInfo(out, c.byref(info))
        top, rows = info.window.Top, info.window.Bottom - info.window.Top + 1
        count = info.size.X * rows; buf = c.create_unicode_buffer(count + 1); got = w.DWORD()
        kernel.ReadConsoleOutputCharacterW(out, buf, count, Coord(0, top), c.byref(got)); kernel.CloseHandle(out)
        text = buf[:got.value]
        return top, [text[i:i + info.size.X] for i in range(0, len(text), info.size.X)]
    def screen():
        return "\n".join(buffer_rows()[1])
    def find(needle, pred=None):
        top, lines = buffer_rows()
        for i, line in enumerate(lines):
            x = line.find(needle)
            if x >= 0 and (pred is None or pred(line)):
                return x, top + i
        return None
    def find_button(label):
        """Card 6 buttons sit under "✓ Simpan & Terapkan": search only the rows below it, in its column."""
        top, lines = buffer_rows()
        anchor = next(((i, line.find("Simpan & Terapkan")) for i, line in enumerate(lines) if "Simpan & Terapkan" in line), None)
        if anchor is None:
            return None
        for i in range(anchor[0] + 1, min(len(lines), anchor[0] + 4)):
            x = lines[i].find(label, max(0, anchor[1] - 20))
            if x >= 0:
                return x, top + i
        return None
    def wait_for(name, pattern, timeout=20):
        until = time.monotonic() + timeout
        while time.monotonic() < until:
            if re.search(pattern, screen(), re.S):
                checks[name] = True; return True
            time.sleep(0.15)
        checks[name] = False; errors.append("TIMEOUT " + name); return False

    def grab():
        if not hwnd:
            return None
        rect = w.RECT(); user.GetWindowRect(hwnd, c.byref(rect))
        width, height = rect.right - rect.left, rect.bottom - rect.top
        window_dc = user.GetWindowDC(hwnd); mem_dc = gdi.CreateCompatibleDC(window_dc)
        bitmap = gdi.CreateCompatibleBitmap(window_dc, width, height); old = gdi.SelectObject(mem_dc, bitmap)
        try:
            if not user.PrintWindow(hwnd, mem_dc, 2):
                return None
            header = BitmapInfoHeader(c.sizeof(BitmapInfoHeader), width, -height, 1, 32, 0, 0, 0, 0, 0, 0)
            buffer = (c.c_ubyte * (width * height * 4))()
            gdi.GetDIBits(mem_dc, bitmap, 0, height, buffer, c.byref(header), 0)
            return np.frombuffer(buffer, dtype=np.uint8).reshape(height, width, 4)[:, :, :3].copy()
        finally:
            gdi.SelectObject(mem_dc, old); gdi.DeleteObject(bitmap); gdi.DeleteDC(mem_dc); user.ReleaseDC(hwnd, window_dc)
    def keyframe(name):
        text = screen()
        (directory / (name + ".txt")).write_text("\n".join(l.rstrip() for l in text.split("\n")), encoding="utf-8")
        frame = grab()
        # Privacy: only frames that look like the dark DAMAR terminal are kept (never another window's pixels).
        if frame is not None and frame.mean() <= 60 and (frame.max(axis=2) < 40).mean() >= 0.5:
            cv2.imwrite(str(directory / (name + ".png")), frame)
        else:
            notes.setdefault("skippedFrames", []).append(name)
        if TYPED_KEY in text:
            checks["typed key never on screen"] = False

    def drive():
        try:
            wait_for("cli started", r"Enter kirim", 90); time.sleep(1.5)
            # Owner: the intro logo must animate. Sample the intro flame rows (between the header and "D A M A R")
            # several times; with the default flame mode the glyph frames must change between samples.
            shapes = []
            for _ in range(14):   # 0.17 s apart: not a multiple of the 0.14 s tick, so all 4 frames show up
                lines = buffer_rows()[1]
                end = next((i for i, l in enumerate(lines) if "D A M A R" in l), None)
                if end is not None:
                    flame = []
                    center = lines[end].index("D A M A R") + len("D A M A R") // 2
                    for line in lines[4:end]:
                        glyph = line[max(0, center - 10):center + 11].strip()
                        if glyph and set(glyph) <= set(" .*·"):
                            flame.append(glyph)
                    shapes.append("\n".join(flame))
                time.sleep(0.17)
            notes["introDistinctFlameFrames"] = len(set(shapes))
            checks["intro flame animates at rest (>= 3 distinct frames in 2.4 s)"] = len(shapes) >= 10 and len(set(shapes)) >= 3
            keyframe("00-intro")
            pos = find("│  Setting")
            checks["header Setting label"] = pos is not None
            if pos:
                click(pos[0] + 4, pos[1])
            wait_for("settings opened by header click", r"Pusat Kontrol Pengaturan DAMAR CLI")
            wait_for("Core values loaded (provider, sandbox)", r"\[ offline-fixture-a.*Sandbox +tulis:", 20)
            time.sleep(0.8); keyframe("01-settings-open")
            # Keyboard: the provider dropdown is focused first; Enter opens, Down + Enter chooses fixture B.
            key(13, "\r"); wait_for("provider dropdown open", r"▸ offline-fixture-a"); keyframe("02-provider-dropdown")
            key(DOWN); key(13, "\r")
            wait_for("provider drafted to fixture B with its models", r"\[ offline-fixture-b.*\[ damar-offline-fixture-b ", 20)
            key(TAB, "\t"); key(13, "\r"); wait_for("model dropdown open", r"▸ damar-offline-fixture-b ")
            key(DOWN); key(13, "\r"); wait_for("model drafted (2nd option)", r"\[ damar-offline-fixture-b-mini")
            # Mouse: theme dropdown -> tokyonight.
            pos = find("[ damar-ember")
            if pos:
                click(pos[0] + 3, pos[1])
            wait_for("theme dropdown open by click", r"▸ damar-ember")
            pos = find("tokyonight")
            if pos:
                click(pos[0] + 1, pos[1])
            wait_for("theme drafted by click", r"\[ tokyonight")
            wait_for("unapplied-changes marker", r"perubahan belum diterapkan")
            keyframe("03-drafted")
            # Save -> Owner confirmation (Core change) -> approve.
            pos = find("Simpan & Terapkan")
            if pos:
                click(pos[0] + 2, pos[1])
            wait_for("Owner confirmation shown for the provider change", r"Approval required.*settings +offline-fixture-b/damar-offline-fixture-b-mini", 15); keyframe("04-owner-confirmation")
            typed("1")
            wait_for("saved and applied", r"Disimpan ke DAMAR Core dan diterapkan|Saved to DAMAR Core and applied", 20); time.sleep(0.8); keyframe("05-saved")
            typed("provider status\r")
            wait_for("Core reports the saved provider/model", r"offline-fixture-b.*damar-offline-fixture-b-mini|damar-offline-fixture-b-mini.*offline-fixture-b", 20)
            try:
                saved = json.loads((profile / "cli-ui-settings.json").read_text(encoding="utf-8"))
                notes["profile"] = {k: saved.get(k) for k in ("theme", "provider", "model", "language", "animate_banner")}
                checks["profile persisted theme + provider + model"] = saved.get("theme") == "tokyonight" and saved.get("provider") == "offline-fixture-b" and saved.get("model") == "damar-offline-fixture-b-mini"
            except Exception as error:
                checks["profile persisted theme + provider + model"] = False; errors.append("PROFILE " + repr(error)[:120])
            # Reopen: saved values shown; Cancel discards a drafted toggle.
            typed("settings\r"); wait_for("reopened with saved values", r"\[ offline-fixture-b.*\[ tokyonight", 20)
            pos = find("Animasi Api Damar")
            if pos:
                click(pos[0] + 2, pos[1])
            wait_for("toggle drafted", r"perubahan belum diterapkan")
            pos = find_button("Batal")
            if pos:
                click(pos[0] + 1, pos[1])
            wait_for("Cancel discards (nothing sent)", r"Perubahan dibatalkan; tidak ada yang dikirim")
            typed("settings\r"); wait_for("flame still ON after Cancel", r"Animasi Api Damar +ON", 15)
            # Validation: local-lab with a non-loopback URL and a malformed key is refused before sending.
            wait_for("Core values loaded again", r"\[ offline-fixture-b", 20); time.sleep(0.5)
            key(13, "\r"); wait_for("provider dropdown open again", r"▸ offline-fixture-b")
            pos = find("local-lab  (")   # the dropdown option label, not provider-status text in the transcript
            if pos:
                click(pos[0] + 1, pos[1])
            wait_for("local-lab drafted", r"\[ local-lab", 15)
            pos = find("[ https://<host>/v1")
            if pos:
                click(pos[0] + 3, pos[1])
            typed("http://example.com/v1")
            key(TAB, "\t"); typed(TYPED_KEY)
            wait_for("key field masked", r"\[ •{9}", 10)
            pos = find_button("Terapkan")
            if pos:
                click(pos[0] + 2, pos[1])
            wait_for("validation errors shown, nothing sent", r"harus http://127\.0\.0\.1:<port>/v1.*INVALID_API_KEY_FORMAT", 10)
            checks["no Owner confirmation for invalid input"] = "Approval required" not in screen()
            keyframe("06-validation")
            key(27, "\x1b"); wait_for("Esc closes Settings", r"Perubahan dibatalkan")
            checks.setdefault("typed key never on screen", True)
            typed("exit\r")
        except Exception as error:
            errors.append("DRIVER " + repr(error)[:200])

    env = dict(os.environ); env.pop("DAMAR_TOKEN", None); env.pop("NODE_OPTIONS", None); env.pop("NO_COLOR", None)
    host = subprocess.Popen([str(package / "inherited-v53" / "node.exe"), str(package / "src" / "core-host" / "core-host.cjs"), str(core_dir)],
                            cwd=str(package), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    until = time.monotonic() + 120
    while time.monotonic() < until:
        line = host.stdout.readline()
        if not line or b'"status":"READY"' in line:
            break
    threading.Thread(target=lambda: [None for _ in iter(host.stdout.readline, b"")], daemon=True).start()
    threading.Thread(target=drive, daemon=True).start()
    launcher = subprocess.Popen(["powershell.exe", "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(package / "RUN_DAMAR_CLI.ps1"),
                                 "-Session", str(core_dir), "-UiProfile", str(profile)], cwd=str(workspace), env=env)
    try:
        code = launcher.wait(timeout=300)
    except subprocess.TimeoutExpired:
        launcher.kill(); code = None; errors.append("LAUNCHER_TIMEOUT")
    host.terminate()
    try:
        host.wait(timeout=20)
    except subprocess.TimeoutExpired:
        host.kill()
    result = {"classification": "NATIVE_CONSOLE_INJECTED_INPUT (key + mouse records, not HID); offline fixtures only", "windowClass": cls.value,
              "launcherExitCode": code, "errors": errors, "checks": checks, "notes": notes, "liveInference": False, "humanInput": "NOT_RUN"}
    result["scopedFunctionalPass"] = code == 0 and not errors and bool(checks) and all(checks.values())
    result["pass"] = False
    result["note"] = "Visual judgement stays with the Owner; scopedFunctionalPass covers the Settings journey checks."
    (directory / "result.json").write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
