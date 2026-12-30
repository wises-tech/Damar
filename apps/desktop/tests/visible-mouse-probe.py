"""Native mouse acceptance probe. Run inside an explicitly owned console window (conhost):
python -B tests/visible-mouse-probe.py <new dir>
Injects synthetic console MOUSE/KEY records (WriteConsoleInputW, not HID) into the real launcher and reads the actual
screen buffer. Covers Settings wheel/click, theme picker click, transcript wheel, drag-select -> clipboard, and input
responsiveness while work is running. The previous clipboard is held in memory only and restored."""
import ctypes as c
from ctypes import wintypes as w
import importlib.util
import json
import os
import re
import subprocess
import sys
import threading
import time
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


def main():
    directory = Path(sys.argv[1]).resolve()
    directory.mkdir(exist_ok=False)
    root = Path(__file__).resolve().parents[1]
    diag_path = directory / "input-diag.jsonl"
    diag_path.write_text("", encoding="utf-8")
    os.environ["DAMAR_INPUT_DIAG"] = str(diag_path)
    spec = importlib.util.spec_from_file_location('clip', root / 'prototype-w5-cli/20261114-000108/console_input.py')
    clip = importlib.util.module_from_spec(spec); sys.modules[spec.name] = clip; spec.loader.exec_module(clip)
    original_clipboard = clip.get_clipboard_text()
    clipboard_sentinel = "DAMAR-CLIPBOARD-PROBE"
    clip.set_clipboard_text(clipboard_sentinel)
    kernel = c.WinDLL("kernel32", use_last_error=True)
    kernel.GetStdHandle.restype = w.HANDLE
    kernel.CreateFileW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, c.c_void_p, w.DWORD, w.DWORD, w.HANDLE]
    kernel.CreateFileW.restype = w.HANDLE
    kernel.ReadConsoleOutputCharacterW.argtypes = [w.HANDLE, w.LPWSTR, w.DWORD, Coord, c.POINTER(w.DWORD)]
    kernel.GetConsoleScreenBufferInfo.argtypes = [w.HANDLE, c.POINTER(Info)]
    kernel.GetConsoleWindow.restype = w.HWND
    user = c.WinDLL("user32", use_last_error=True)
    user.GetAncestor.restype = w.HWND
    cls = c.create_unicode_buffer(256); user.GetClassNameW(user.GetAncestor(kernel.GetConsoleWindow(), 2), cls, 256)
    handle = kernel.GetStdHandle(-10)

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

    def ctrl_c():
        recs = []
        for down in (True, False):
            r = Record(); r.kind = 1; r.event.key = Key(down, 1, ord('C'), 0x0008, '\x03', 0); recs.append(r)
        write(recs)

    def mouse(x, y, buttons=0, flags=0):
        r = Record(); r.kind = 2; r.event.mouse = Mouse(Coord(x, y), buttons, 0, flags); write([r])

    def wheel(x, y, up, times=1):
        for _ in range(times):
            mouse(x, y, ((120 if up else -120) & 0xFFFF) << 16, 4); time.sleep(0.12)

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

    def wait_any(needles, timeout=6):
        end = time.time() + timeout
        while time.time() < end:
            if any(find(n) for n in needles):
                return True
            time.sleep(0.05)
        return False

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

    checks, notes, errors = {}, {}, []

    def drive():
        try:
            checks["cli_started"] = wait_for("Enter kirim", 10)  # fresh profile -> Indonesian default UI
            # Owner: in a non-maximized window the intro logo must not be cropped (shrunk whole, tip first) and moves.
            shapes = []
            for _ in range(14):
                _, lines = rows()
                title = next((i for i, l in enumerate(lines) if "D A M A R" in l), None)
                art = []
                if title:
                    center = lines[title].index("D A M A R") + len("D A M A R") // 2
                    for line in lines[4:title]:
                        glyph = line[max(0, center - 10):center + 11].strip()
                        if glyph and set(glyph) <= set(" .*·"):
                            art.append(glyph)
                shapes.append(tuple(art)); time.sleep(0.17)
            first = shapes[0]
            notes["introFlameRows"] = len(first); notes["introDistinctFrames"] = len(set(shapes))
            _, intro_lines = rows()
            (directory / "intro-sample.txt").write_text("\n".join(intro_lines), encoding="utf-8")
            checks["intro_flame_not_cropped"] = len(first) == 0 or (len(first) >= 6 and len(first[0].replace(" ", "")) <= 4 and len(first[-1].replace(" ", "")) >= 5)
            # A shrunk intro flame keeps one steady silhouette (its colours animate); glyph motion is checked at full size
            # in the maximized Settings probe.
            if len(first) == 18:
                checks["intro_flame_animates"] = len(set(shapes)) >= 2
            # 1. Settings form (no Core session): the header "Setting" label opens it; a click toggles a control in the
            #    draft, the Apply button applies it, the wheel moves the focus marker, Esc closes.
            def find_where(pred):
                top, lines = rows()
                for i, line in enumerate(lines):
                    if pred(line):
                        return top + i, line
                return None
            def click_at(x, y):
                mouse(x, y, 1, 0); time.sleep(0.15); mouse(x, y, 0, 0); time.sleep(0.2)
            pos = find("│  Setting")
            checks["header_setting_label_visible"] = pos is not None
            if pos:
                click_at(pos[0] + 4, pos[1])
            checks["settings_open_by_header_click"] = wait_for("Pusat Kontrol Pengaturan")
            pos = find("Animasi Api Damar")
            if pos:
                click_at(pos[0] + 2, pos[1])
            checks["settings_click_toggles_draft"] = wait_for("perubahan belum diterapkan")
            hit = find_where(lambda line: "Simpan & Terapkan" in line)
            if hit:
                label = "Simpan & Terapkan"
                click_at(hit[1].index(label) + len(label) // 2, hit[0])
            apply_screen = "\n".join(rows()[1])
            notes["applyStatusVisible"] = "Diterapkan (sesi ini)" in apply_screen or ("Disimpan ke DAMAR Core dan diterapkan." in apply_screen or "Saved to DAMAR Core and applied." in apply_screen)
            notes["draftMarkerAfterApply"] = "perubahan belum diterapkan" in apply_screen
            notes["applyLines"] = [line.strip()[:180] for line in apply_screen.splitlines() if any(term in line.lower() for term in ("terapkan", "diterapkan", "belum diterapkan"))][:8]
            checks["settings_apply_button_applies"] = notes["applyStatusVisible"] and not notes["draftMarkerAfterApply"]
            # "Simpan & Terapkan" persists and CLOSES the panel, so the wheel-focus check must reopen it first.
            keys("settings\r"); wait_for("Pusat Kontrol Pengaturan", 8); time.sleep(0.8)
            marker = lambda: find_where(lambda line: "│ › " in line)
            before = marker(); wheel(10, 10, up=False, times=2); time.sleep(0.5); after = marker()
            checks["settings_wheel_moves_focus"] = before is not None and after is not None and before != after
            if not checks["settings_wheel_moves_focus"]:
                (directory / "screen-wheel.txt").write_text("\n".join(l.rstrip() for l in rows()[1]), encoding="utf-8")
            keys("\x1b"); time.sleep(0.6)
            checks["settings_esc_closes"] = find("Pusat Kontrol Pengaturan") is None
            # 2. A Settings button runs its canonical command (no session -> authorization unavailable).
            keys("settings\r"); wait_for("Pusat Kontrol Pengaturan"); time.sleep(0.8)   # let the Core-status render settle
            pos = find("Katalog Plugins (plugins list)")
            if pos:
                click_at(pos[0] + 2, pos[1])
            checks["settings_click_runs_command"] = wait_for("CORE_AUTHORIZATION_REQUIRED", 8)
            if not checks["settings_click_runs_command"]:   # diagnostic: what the window showed
                notes["plugins_click_target"] = pos
                (directory / "screen-2.txt").write_text("\n".join(l.rstrip() for l in rows()[1]), encoding="utf-8")
            # 2b. The wheel scrolls the focus through the form until a lower control is visible, then click it.
            keys("settings\r"); wait_for("Pusat Kontrol Pengaturan")
            pos = find("Pemakaian Token (usage)")
            notes["usageVisibleBeforeWheel"] = pos is not None
            wheels = 0
            for _ in range(30):   # the form scrolls with the focus; wheel until the lower control is on screen
                if pos:
                    break
                wheel(10, 10, up=False, times=1); wheels += 1; time.sleep(0.25); pos = find("Pemakaian Token (usage)")
            notes["wheelStepsToReveal"] = wheels
            checks["settings_wheel_reveals_lower_control"] = pos is not None
            if pos is None:   # diagnostic: what the window showed instead
                (directory / "screen-2b.txt").write_text("\n".join(l.rstrip() for l in rows()[1]), encoding="utf-8")
            if pos:
                click_at(pos[0] + 2, pos[1])
            checks["settings_click_after_scroll_runs_usage"] = wait_for("no-inference-dispatched", 8)
            # 3. Theme picker: click a theme; the Settings theme dropdown then shows it.
            keys("/themes\r"); checks["theme_picker_open"] = wait_for("cyberpunk")
            pos = find("cyberpunk")
            if pos:
                click_at(pos[0] + 1, pos[1])
            time.sleep(0.6); keys("settings\r")
            checks["theme_click_applied"] = wait_for("[ cyberpunk")
            keys("\x1b"); time.sleep(0.4)
            # 4. Transcript wheel scroll changes the view and scrolling back restores it.
            keys("help\r"); time.sleep(2)
            _, before = rows(); wheel(10, 10, up=True, times=4); time.sleep(0.6); _, scrolled = rows()
            wheel(10, 10, up=False, times=4); time.sleep(0.6); _, restored = rows()
            checks["transcript_wheel_scrolls"] = scrolled != before
            checks["transcript_wheel_restores"] = restored == before
            # 5. Drag-select a visible transcript phrase -> clipboard gets exactly that text.
            keys("/zzmarker\r"); time.sleep(0.8)
            target = "guided overview"
            pos = find(target)
            checks["drag_target_visible"] = pos is not None
            if pos:
                x, y = pos
                # A drag selects the cells from the first char to the cell released ON
                # (inclusive), so the release must land on the phrase's last character.
                mouse(x, y, 1, 0); time.sleep(0.05); mouse(x + len(target) - 1, y, 1, 1); time.sleep(0.05); mouse(x + len(target) - 1, y, 0, 0)
                time.sleep(0.3); ctrl_c(); time.sleep(0.8)
                copied = clip.get_clipboard_text()
                # Compare in memory only: the report records exactness, never the clipboard payload.
                checks["drag_select_copies"] = isinstance(copied, str) and copied == target
                notes["copiedLength"] = len(copied) if isinstance(copied, str) else None
                notes["clipboardExactlyMatchesSelection"] = checks["drag_select_copies"]
                notes["clipboardChangedFromSentinel"] = copied != clipboard_sentinel
                notes["clipboardIsTargetPrefix"] = isinstance(copied, str) and target.startswith(copied)
                notes["clipboardIsTargetSuffix"] = isinstance(copied, str) and target.endswith(copied)
            keys("\x1b"); time.sleep(0.3)
            # 6. Responsiveness while work is running: mouse traffic does not block Esc cancellation.
            keys("diagnostic\r"); checks["worker_running"] = wait_for("owned diagnostic ready", 8)
            for i in range(20):
                mouse(5 + i, 5, 0, 1)
            wheel(10, 10, up=True, times=3)
            t0 = time.time(); keys("\x1b")
            # The transcript was scrolled up; an interrupt must jump to the newest lines so the acknowledgement is visible.
            checks["esc_acknowledged_visible_while_scrolled"] = wait_any(["Interrupt requested", "INTERRUPT"], 3)
            notes["ackObservedSeconds"] = round(time.time() - t0, 3)
            checks["esc_cancels_under_mouse_traffic"] = wait_for("CANCELLED_CONFIRMED", 4)
            notes["cancelObservedSeconds"] = round(time.time() - t0, 3)
            keys("exit\r")
        except Exception as error:
            errors.append(repr(error)[:200])

    driver = threading.Thread(target=drive, daemon=True); driver.start()
    child = subprocess.Popen(["powershell.exe", "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(root / "RUN_DAMAR_CLI.ps1"), "-UiProfile", str(directory / "profile")], cwd=root)
    try:
        code = child.wait(timeout=90)
    except subprocess.TimeoutExpired:
        child.kill(); code = None; errors.append("LAUNCHER_TIMEOUT")
    driver.join(timeout=2)
    current = clip.get_clipboard_text()
    restored = clip.set_clipboard_text(original_clipboard) if current != original_clipboard else True
    # Input-layer diagnostics: coordinates, hitboxes and selection cell geometry (never clipboard/selection text).
    try:
        records = [json.loads(line) for line in diag_path.read_text(encoding="utf-8").splitlines() if line.strip()]
        notes["diagChromeClicks"] = [r for r in records if r.get("ev") == "chromeClick"][-12:]
        notes["diagDrag"] = [r for r in records if r.get("ev") in ("mouse_down", "mouse_up")
                             and (r.get("selection") is not None or r.get("selectionActive"))][-12:]
    except Exception as error:
        notes["diagReadError"] = repr(error)[:120]
    report = {"classification": "NATIVE_CONSOLE_INJECTED_INPUT (mouse + key records, not HID)", "windowClass": cls.value, "checks": checks, "notes": notes, "errors": errors,
              "launcherExitCode": code, "priorClipboardRestored": bool(restored), "privateClipboardLogged": False, "humanInput": "NOT_RUN"}
    report["pass"] = bool(checks) and all(checks.values()) and not errors and code == 0 and bool(restored)
    (directory / "result.json").write_text(json.dumps(report, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
