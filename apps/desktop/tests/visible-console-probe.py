"""Run inside an explicitly owned console. Synthetic console records, not HID."""
import argparse
import ctypes as c
from ctypes import wintypes as w
import json
import re
import subprocess
import threading
import time
from pathlib import Path


class Coord(c.Structure):
    _fields_ = [("X", c.c_short), ("Y", c.c_short)]


class Key(c.Structure):
    _fields_ = [("down", w.BOOL), ("repeat", w.WORD), ("vk", w.WORD),
                ("scan", w.WORD), ("char", c.c_wchar), ("control", w.DWORD)]


class Event(c.Union):
    _fields_ = [("key", Key), ("padding", c.c_byte * 16)]


class Record(c.Structure):
    _fields_ = [("kind", w.WORD), ("event", Event)]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directory")
    parser.add_argument("title")
    args = parser.parse_args()
    directory = Path(args.directory).resolve()
    directory.mkdir(exist_ok=False)
    root = Path(__file__).resolve().parents[1]
    kernel = c.WinDLL("kernel32", use_last_error=True)
    kernel.GetStdHandle.restype = w.HANDLE
    kernel.CloseHandle.argtypes = [w.HANDLE]
    kernel.SetConsoleTitleW(args.title)
    kernel.GetConsoleWindow.restype = w.HWND
    user = c.WinDLL("user32", use_last_error=True)
    user.GetAncestor.argtypes = [w.HWND, w.UINT]
    user.GetAncestor.restype = w.HWND
    user.IsWindowVisible.argtypes = [w.HWND]
    user.GetWindowRect.argtypes = [w.HWND, c.POINTER(w.RECT)]
    user.GetWindowThreadProcessId.argtypes = [w.HWND, c.POINTER(w.DWORD)]
    user.GetForegroundWindow.restype = w.HWND
    window = user.GetAncestor(kernel.GetConsoleWindow(), 2)
    if __import__("os").environ.get("WT_SESSION"):
        callback_type = c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
        user.GetWindowTextLengthW.argtypes = [w.HWND]
        user.GetWindowTextW.argtypes = [w.HWND, w.LPWSTR, c.c_int]
        matches = []
        def find_owned(hwnd, param):
            title = c.create_unicode_buffer(user.GetWindowTextLengthW(hwnd) + 1)
            user.GetWindowTextW(hwnd, title, len(title))
            if args.title in title.value and user.IsWindowVisible(hwnd):
                rect = w.RECT()
                if user.GetWindowRect(hwnd, c.byref(rect)) and rect.right > rect.left:
                    matches.append(hwnd)
            return True
        callback = callback_type(find_owned)
        user.EnumWindows(callback, 0)
        if len(matches) == 1:
            window = matches[0]
    host_pid = w.DWORD()
    user.GetWindowThreadProcessId(window, c.byref(host_pid))
    visible = bool(user.IsWindowVisible(window))
    class_buffer = c.create_unicode_buffer(256)
    user.GetClassNameW(window, class_buffer, 256)
    window_class = class_buffer.value
    # Host identity comes from the actual window class; WT_SESSION can be inherited from the launching shell.
    host_kind = {"CASCADIA_HOSTING_WINDOW_CLASS": "Windows Terminal", "ConsoleWindowClass": "legacy console"}.get(window_class, "unknown:" + window_class)
    def capture_window(name):
        rect = w.RECT()
        if visible and user.GetForegroundWindow() == window and user.GetWindowRect(window, c.byref(rect)) and rect.right > rect.left and rect.bottom > rect.top:
            from PIL import ImageGrab
            ImageGrab.grab(bbox=(rect.left, rect.top, rect.right, rect.bottom)).save(directory / name)
    kernel.CreateFileW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, c.c_void_p, w.DWORD, w.DWORD, w.HANDLE]
    kernel.CreateFileW.restype = w.HANDLE
    handle = kernel.CreateFileW("CONIN$", 0xC0000000, 3, None, 3, 0, None)
    kernel.ReadConsoleOutputCharacterW.argtypes = [w.HANDLE, w.LPWSTR, w.DWORD, Coord, c.POINTER(w.DWORD)]
    def capture_text(name):
        buffer = c.create_unicode_buffer(16000)
        count = w.DWORD()
        output = kernel.CreateFileW("CONOUT$", 0x80000000, 3, None, 3, 0, None)
        if kernel.ReadConsoleOutputCharacterW(output, buffer, 15999, Coord(0, 0), c.byref(count)):
            (directory / name).write_text(buffer[:count.value], encoding="utf-8")
        kernel.CloseHandle(output)
    kernel.WriteConsoleInputW.argtypes = [w.HANDLE, c.POINTER(Record), w.DWORD, c.POINTER(w.DWORD)]
    kernel.GetConsoleMode.argtypes = [w.HANDLE, c.POINTER(w.DWORD)]
    initial_mode = w.DWORD()
    kernel.GetConsoleMode(handle, c.byref(initial_mode))
    injected = []

    def send(text):
        records = []
        for char in text:
            for down in [True, False]:
                record = Record()
                record.kind = 1
                record.event.key = Key(down, 1, 13 if char == "\r" else 27 if char == "\x1b" else 0, 0, char, 0)
                records.append(record)
        array = (Record * len(records))(*records)
        count = w.DWORD()
        if not kernel.WriteConsoleInputW(handle, array, len(records), c.byref(count)):
            raise c.WinError(c.get_last_error())
        injected.append({"text": repr(text), "records": count.value, "at": time.monotonic()})

    def send_vk(vk, scan):
        records = []
        for down in [True, False]:
            record = Record()
            record.kind = 1
            record.event.key = Key(down, 1, vk, scan, "\0", 0)
            records.append(record)
        array = (Record * 2)(*records)
        count = w.DWORD()
        if not kernel.WriteConsoleInputW(handle, array, 2, c.byref(count)):
            raise c.WinError(c.get_last_error())
        injected.append({"vk": hex(vk), "records": count.value, "at": time.monotonic()})

    # Host control: the console buffer API returns one UTF-16 unit per cell, so a combining cluster (e + U+0301) can read
    # back as U+FFFD under ConPTY. Write the same draft with the host's own WriteConsoleW and record how THIS host reads it
    # back; the product check then requires that identical cell sequence (differential, never a looser match).
    kernel.WriteConsoleW.argtypes = [w.HANDLE, w.LPCWSTR, w.DWORD, c.POINTER(w.DWORD), c.c_void_p]
    control_out = kernel.CreateFileW("CONOUT$", 0xC0000000, 3, None, 3, 0, None)
    control_text = "\r\nDAMAR-HOST-CONTROL 日本 e\u0301 END\r\n"
    kernel.WriteConsoleW(control_out, control_text, len(control_text), c.byref(w.DWORD()), None)
    kernel.CloseHandle(control_out)
    capture_text("host-control-console.txt")
    control_read = (directory / "host-control-console.txt").read_text(encoding="utf-8") if (directory / "host-control-console.txt").exists() else ""
    found = re.search(r"DAMAR-HOST-CONTROL(.*?)END", control_read, re.S)
    host_segment = "".join(found.group(1).split()) if found else None

    errors = []

    def drive():
        try:
            time.sleep(2)
            capture_text("startup-console.txt")
            capture_window("startup-window.png")
            send("/themes\r")
            time.sleep(.5)
            capture_text("theme-picker-console.txt")
            capture_window("theme-picker-window.png")
            send("\x1b")
            time.sleep(.2)
            send("日本 e\u0301")
            time.sleep(.8)
            capture_text("unicode-console.txt")
            capture_window("unicode-window.png")
            send("\x1b")
            time.sleep(.3)
            send("help\r")
            time.sleep(2)
            capture_text("help-console.txt")
            # Help is long; its keymap scrolls above the viewport. Page up with real VK_PRIOR records and capture
            # each page; the help check requires the same labels across these help pages. Then page back down.
            for page in range(1, 4):
                send_vk(0x21, 0x49)
                time.sleep(.4)
                capture_text("help-console-up%d.txt" % page)
            for _ in range(3):
                send_vk(0x22, 0x51)
                time.sleep(.2)
            send("diagnostic\r")
            time.sleep(1)
            capture_text("running-console.txt")
            capture_window("running-window.png")
            send("\x1b")
            time.sleep(2)
            capture_text("cancel-console.txt")
            send("exit\r")
        except Exception as error:
            errors.append(type(error).__name__)

    driver = threading.Thread(target=drive, daemon=True)
    driver.start()
    error_file = (directory / "launcher-stderr.txt").open("w", encoding="utf-8")
    child = subprocess.Popen(["powershell.exe", "-NoLogo", "-NoProfile", "-File", str(root / "RUN_DAMAR_CLI.ps1")], cwd=root, stderr=error_file)
    try:
        code = child.wait(timeout=18)
    except subprocess.TimeoutExpired:
        code = None
        errors.append("OWNED_LAUNCHER_TIMEOUT")
    driver.join(timeout=1)
    error_file.close()
    capture_text("final-console.txt")
    final_mode = w.DWORD()
    final_input = kernel.CreateFileW("CONIN$", 0xC0000000, 3, None, 3, 0, None)
    final_open_error = c.get_last_error() if final_input == w.HANDLE(-1).value else 0
    mode_read = bool(kernel.GetConsoleMode(final_input, c.byref(final_mode)))
    final_mode_error = 0 if mode_read else c.get_last_error()
    retained_mode = w.DWORD()
    retained_mode_read = bool(kernel.GetConsoleMode(handle, c.byref(retained_mode)))
    retained_mode_error = 0 if retained_mode_read else c.get_last_error()
    kernel.CloseHandle(final_input)
    captures = {name: (directory / name).read_text(encoding="utf-8") if (directory / name).exists() else ""
                for name in ["startup-console.txt", "unicode-console.txt", "help-console.txt", "running-console.txt", "cancel-console.txt",
                             "help-console-up1.txt", "help-console-up2.txt", "help-console-up3.txt"]}
    help_pages = "\n".join(captures[n] for n in ["help-console.txt", "help-console-up1.txt", "help-console-up2.txt", "help-console-up3.txt"])
    checks = {"original_frame": "DAMAR" in captures["startup-console.txt"],
              # Differential: the draft must read back exactly as this host reads back its own WriteConsoleW of the same text.
              "unicode_draft": bool(host_segment) and "日本" in host_segment and host_segment in "".join(captures["unicode-console.txt"].split()),
              # help renders as labelled rows (W5 result box) instead of JSON; the same keys must be present as labels.
              "help": bool(re.search(r"\bCtrlC\b", help_pages)) and bool(re.search(r"\bmutations\b", help_pages)),
              "actual_worker_running": "owned diagnostic ready" in captures["running-console.txt"],
              "cancel_confirmed": "CANCELLED_CONFIRMED" in captures["cancel-console.txt"],
              "raw_mode_restored": mode_read and final_mode.value == initial_mode.value,
              "launcher_clean_exit": code == 0}
    report = {"classification": "ACTUAL_VISIBLE_HOST_SYNTHETIC_CONSOLE_RECORDS",
              "terminal": host_kind, "hostControlSegment": None if host_segment is None else [hex(ord(ch)) for ch in host_segment], "windowClass": window_class, "inheritedWtSession": bool(__import__("os").environ.get("WT_SESSION")),
              "windowVisible": visible, "windowHandle": int(window or 0), "windowHostPid": host_pid.value,
              "physicalHid": "NOT_USED", "humanTyping": "NOT_RUN", "title": args.title,
              "launcherExitCode": code, "injected": injected, "errors": errors,
              "checks": checks, "scopedFunctionalPass": all(checks.values()) and not errors,
              "initialInputMode": initial_mode.value, "finalInputMode": final_mode.value if mode_read else None,
              "finalInputModeReadSucceeded": mode_read,
              "finalInputOpenWin32Error": final_open_error,
              "finalInputModeWin32Error": final_mode_error,
              "retainedInputMode": retained_mode.value if retained_mode_read else None,
              "retainedInputModeReadSucceeded": retained_mode_read,
              "retainedInputModeWin32Error": retained_mode_error,
              "visualInspection": "NOT_RUN", "functionalAssertions": "NOT_RUN",
              "pass": False, "note": "Exit and injection alone do not prove command behavior or visual fidelity"}
    (directory / "result.json").write_text(json.dumps(report, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
