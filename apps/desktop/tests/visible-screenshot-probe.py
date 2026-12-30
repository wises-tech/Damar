"""Full-window visual capture of the REAL packaged launcher in an owned, maximized console window.
python -B tests/visible-screenshot-probe.py <new dir> <title> [package root]
Captures PNG screenshots of the whole window plus the console buffer text and geometry at each state.
Input is synthetic console records (WriteConsoleInputW), not HID."""
import ctypes as c
from ctypes import wintypes as w
import json
import re
import os
import subprocess
import sys
import threading
import time
from pathlib import Path


class Coord(c.Structure):
    _fields_ = [("X", c.c_short), ("Y", c.c_short)]


class Key(c.Structure):
    _fields_ = [("down", w.BOOL), ("repeat", w.WORD), ("vk", w.WORD), ("scan", w.WORD), ("char", c.c_wchar), ("control", w.DWORD)]


class Event(c.Union):
    _fields_ = [("key", Key), ("padding", c.c_byte * 16)]


class Record(c.Structure):
    _fields_ = [("kind", w.WORD), ("event", Event)]


class SmallRect(c.Structure):
    _fields_ = [("Left", c.c_short), ("Top", c.c_short), ("Right", c.c_short), ("Bottom", c.c_short)]


class Info(c.Structure):
    _fields_ = [("size", Coord), ("cursor", Coord), ("attr", w.WORD), ("window", SmallRect), ("max", Coord)]


def main():
    directory = Path(sys.argv[1]).resolve(); directory.mkdir(exist_ok=False)
    title = sys.argv[2]
    package = Path(sys.argv[3]).resolve() if len(sys.argv) > 3 else Path(__file__).resolve().parents[1]
    try:
        c.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        pass
    kernel = c.WinDLL("kernel32", use_last_error=True); user = c.WinDLL("user32", use_last_error=True)
    kernel.GetConsoleWindow.restype = w.HWND
    kernel.GetStdHandle.restype = w.HANDLE
    kernel.CreateFileW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, c.c_void_p, w.DWORD, w.DWORD, w.HANDLE]
    kernel.CreateFileW.restype = w.HANDLE
    kernel.ReadConsoleOutputCharacterW.argtypes = [w.HANDLE, w.LPWSTR, w.DWORD, Coord, c.POINTER(w.DWORD)]
    kernel.GetConsoleScreenBufferInfo.argtypes = [w.HANDLE, c.POINTER(Info)]
    user.GetAncestor.restype = w.HWND
    kernel.SetConsoleTitleW(title)
    console_window = kernel.GetConsoleWindow()
    cls = c.create_unicode_buffer(256); user.GetClassNameW(user.GetAncestor(console_window, 2), cls, 256)
    if cls.value == "ConsoleWindowClass":
        user.ShowWindow(console_window, 3)  # SW_MAXIMIZE (own window only)
    time.sleep(1.0)

    def top_window():
        if cls.value == "ConsoleWindowClass":
            return user.GetAncestor(console_window, 2)
        found = []
        cb_type = c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
        def cb(hwnd, _):
            n = user.GetWindowTextLengthW(hwnd); b = c.create_unicode_buffer(n + 1); user.GetWindowTextW(hwnd, b, n + 1)
            if title in b.value and user.IsWindowVisible(hwnd):
                found.append(hwnd)
            return True
        user.EnumWindows(cb_type(cb), 0)
        return found[0] if found else None

    handle = kernel.GetStdHandle(-10)

    def keys(text):
        recs = []
        for ch in text:
            for down in (True, False):
                r = Record(); r.kind = 1; r.event.key = Key(down, 1, 13 if ch == "\r" else 27 if ch == "\x1b" else 0, 0, ch, 0); recs.append(r)
        arr = (Record * len(recs))(*recs); n = w.DWORD(); kernel.WriteConsoleInputW(handle, arr, len(recs), c.byref(n))

    states = []

    def capture(name):
        out = kernel.CreateFileW("CONOUT$", 0xC0000000, 3, None, 3, 0, None)
        info = Info(); kernel.GetConsoleScreenBufferInfo(out, c.byref(info))
        wcols, wrows = info.window.Right - info.window.Left + 1, info.window.Bottom - info.window.Top + 1
        count = info.size.X * wrows; buf = c.create_unicode_buffer(count + 1); got = w.DWORD()
        kernel.ReadConsoleOutputCharacterW(out, buf, count, Coord(0, info.window.Top), c.byref(got)); kernel.CloseHandle(out)
        text = buf[:got.value]; lines = [text[i:i + info.size.X].rstrip() for i in range(0, len(text), info.size.X)]
        (directory / (name + ".txt")).write_text("\n".join(lines), encoding="utf-8")
        used_rows = max([i for i, l in enumerate(lines) if l.strip()] or [0]) + 1
        used_cols = max([len(l) for l in lines] or [0])
        win = top_window(); shot = None
        if win:
            rect = w.RECT(); user.GetWindowRect(win, c.byref(rect))
            try:
                from PIL import ImageGrab
                ImageGrab.grab(bbox=(rect.left, rect.top, rect.right, rect.bottom), all_screens=True).save(directory / (name + ".png")); shot = name + ".png"
            except Exception as error:
                shot = "CAPTURE_FAILED:" + type(error).__name__
        states.append({"state": name, "windowCols": wcols, "windowRows": wrows, "bufferCols": info.size.X, "usedCols": used_cols, "usedRows": used_rows, "screenshot": shot})

    session = sys.argv[4] if len(sys.argv) > 4 else None

    def drive():
        try:
            time.sleep(4); capture("01-intro")
            keys("settings\r"); time.sleep(1.5); capture("02-settings")
            keys("\x1b"); time.sleep(0.5)
            keys("diagnostic\r"); time.sleep(1.2); capture("03-working")
            keys("\x1b"); time.sleep(1.5); capture("04-interrupt")
            if session:
                keys("plan synthetic visual acceptance\r"); time.sleep(2); capture("05-completed")
                keys("subagent run janaka [fixture:slow:6000] synthetic visual check\r"); time.sleep(1.5); capture("06-permission")
                up = Record(); up.kind = 1; up.event.key = Key(True, 1, 0x26, 0x48, "\0", 0); upr = Record(); upr.kind = 1; upr.event.key = Key(False, 1, 0x26, 0x48, "\0", 0)
                arr = (Record * 2)(up, upr); kernel.WriteConsoleInputW(handle, arr, 2, c.byref(w.DWORD())); time.sleep(0.3); keys("\r"); time.sleep(1.2)
                keys("subagent list\r"); time.sleep(1.5); capture("07-subagent-running")
                time.sleep(5); keys("subagent list\r"); time.sleep(1.5); capture("08-subagent-done")
            if cls.value == "ConsoleWindowClass":
                user.ShowWindow(console_window, 9); time.sleep(1.5); capture("09-restored-size")
                user.ShowWindow(console_window, 3); time.sleep(1.5); capture("10-maximized-again")
            keys("exit\r")
        except Exception as error:
            states.append({"error": repr(error)[:200]})

    def launch(argv, driver, timeout=150):
        threading.Thread(target=driver, daemon=True).start()
        child = subprocess.Popen(argv, cwd=package)
        try:
            return child.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            child.kill(); return None

    profile = directory / "profile"
    code = launch(["powershell.exe", "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(package / "RUN_DAMAR_CLI.ps1"), "-UiProfile", str(profile)] + (["-Session", session] if session else []), drive)
    launches, first_id = {}, None
    if session:
        # Session flow through the packaged `damar.cmd` entrypoint: receipt (Indonesian default), a new session,
        # the /sessions picker with search, switching into the first session, English receipt, `damar resume <id>`.
        time.sleep(1.5); capture("11-exit-receipt-id")
        found = re.search(r"resume ([a-f0-9]{64})", (directory / "11-exit-receipt-id.txt").read_text(encoding="utf-8"))
        first_id = found.group(1) if found else None
        damar, tail = ["cmd.exe", "/c", str(package / "damar.cmd")], ["-Session", session, "-UiProfile", str(profile)]

        def drive_switch():
            try:
                time.sleep(4); keys("/sessions\r"); time.sleep(1.5); capture("12-session-picker")
                keys("settings"); time.sleep(0.8); capture("13-picker-search")
                keys("\r"); time.sleep(2.5); capture("14-switched-resumed")
                keys("bahasa en\r"); time.sleep(1); keys("exit\r")
            except Exception as error:
                states.append({"error": repr(error)[:200]})
        launches["new-session-then-switch"] = launch(damar + tail, drive_switch)
        time.sleep(1.5); capture("15-exit-receipt-en")
        if first_id:
            def drive_resume():
                try:
                    time.sleep(4); capture("16-resume-by-id"); keys("exit\r")
                except Exception as error:
                    states.append({"error": repr(error)[:200]})
            launches["resume-by-id"] = launch(damar + ["resume", first_id] + tail, drive_resume)
            time.sleep(1.5); capture("17-exit-receipt-resume")
    (directory / "result.json").write_text(json.dumps({"package": str(package), "windowClass": cls.value, "launcherExitCode": code, "launches": launches,
                                                      "firstSessionId": first_id, "states": states}, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
