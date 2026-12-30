"""Native terminal RECORDING of complete natural-language agent workflows on the real DAMAR CLI.
python -B tests/visible-agent-recording.py <new dir> <title> [package root]
Runs inside the window under test (Windows Terminal or conhost, started by the caller). It starts its own isolated Core
host (offline fixture provider only, no live inference) and a synthetic demo workspace, launches the packaged launcher
RUN_DAMAR_CLI.ps1 FROM that workspace (the launch directory is the agent's workspace) and drives it with synthetic
console input records (WriteConsoleInputW, not HID). The window is recorded to MP4 with PrintWindow (PW_RENDERFULLCONTENT:
only the target window's own pixels, never whatever covers it) + OpenCV, with PNG keyframes and the console buffer text at
each state. Fail-closed privacy check: every frame must look like the dark DAMAR terminal, otherwise the video is deleted. Workflows: explain, command palette, fix failing tests (permission
cards, diff, verification), Pandawa delegation, create a file, /diff, exit receipt."""
import ctypes as c
from ctypes import wintypes as w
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


class Event(c.Union):
    _fields_ = [("key", Key), ("padding", c.c_byte * 16)]


class Record(c.Structure):
    _fields_ = [("kind", w.WORD), ("event", Event)]


class SmallRect(c.Structure):
    _fields_ = [("Left", c.c_short), ("Top", c.c_short), ("Right", c.c_short), ("Bottom", c.c_short)]


class Info(c.Structure):
    _fields_ = [("size", Coord), ("cursor", Coord), ("attr", w.WORD), ("window", SmallRect), ("max", Coord)]


CALC = 'def add(a, b):\n    return a - b\n\n\ndef average(values):\n    total = sum(values)\n    return total / len(values)\n'
TEST = ('import unittest\nfrom calc import add, average\n\n\nclass CalcTest(unittest.TestCase):\n    def test_add(self):\n'
        '        self.assertEqual(add(2, 3), 5)\n\n    def test_average(self):\n        self.assertEqual(average([2, 4]), 3)\n\n\n'
        'if __name__ == "__main__":\n    unittest.main()\n')


def main():
    directory = Path(sys.argv[1]).resolve(); directory.mkdir(exist_ok=False)
    title = sys.argv[2]
    package = Path(sys.argv[3]).resolve() if len(sys.argv) > 3 else Path(__file__).resolve().parents[1]
    stamp = time.strftime("%Y%m%d%H%M%S")
    core_dir = Path(f"D:/Damar/R9_WORK/r7r3-scratch/claude-rec-{stamp}-{os.getpid()}")
    workspace = Path(str(core_dir) + "-ws"); workspace.mkdir(parents=True)
    (workspace / "calc.py").write_text(CALC, encoding="utf-8"); (workspace / "test_calc.py").write_text(TEST, encoding="utf-8")
    (workspace / "README.md").write_text("# Calc demo\n\nSmall calculator module with unit tests.\n", encoding="utf-8")
    try:
        c.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        pass
    kernel = c.WinDLL("kernel32", use_last_error=True); user = c.WinDLL("user32", use_last_error=True)
    kernel.GetConsoleWindow.restype = w.HWND; kernel.GetStdHandle.restype = w.HANDLE
    kernel.CreateFileW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, c.c_void_p, w.DWORD, w.DWORD, w.HANDLE]; kernel.CreateFileW.restype = w.HANDLE
    kernel.ReadConsoleOutputCharacterW.argtypes = [w.HANDLE, w.LPWSTR, w.DWORD, Coord, c.POINTER(w.DWORD)]
    kernel.GetConsoleScreenBufferInfo.argtypes = [w.HANDLE, c.POINTER(Info)]
    user.GetAncestor.restype = w.HWND
    kernel.SetConsoleTitleW(title)
    console_window = kernel.GetConsoleWindow()
    cls = c.create_unicode_buffer(256); user.GetClassNameW(user.GetAncestor(console_window, 2), cls, 256)
    if cls.value == "ConsoleWindowClass":
        user.ShowWindow(console_window, 3)
    time.sleep(1.5)
    # Resolve the window once, before the CLI starts setting its own title (spinner / ✓ DAMAR).
    hwnd = None
    if cls.value == "ConsoleWindowClass":
        hwnd = user.GetAncestor(console_window, 2)
    else:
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
    errors, states, checks = [], [], {}
    started = time.monotonic()

    def send(records):
        arr = (Record * len(records))(*records); kernel.WriteConsoleInputW(handle, arr, len(records), c.byref(w.DWORD()))

    def key(vk, char, control=0):
        out = []
        for down in (True, False):
            r = Record(); r.kind = 1; r.event.key = Key(down, 1, vk, 0, char, control); out.append(r)
        return out

    def typed(text, delay=0.035):
        for ch in text:
            vk = {"\r": 13, "\x1b": 27, "\b": 8}.get(ch, 0)
            send(key(vk, ch)); time.sleep(delay)

    def buffer_text():
        out = kernel.CreateFileW("CONOUT$", 0xC0000000, 3, None, 3, 0, None)
        info = Info(); kernel.GetConsoleScreenBufferInfo(out, c.byref(info))
        rows = info.window.Bottom - info.window.Top + 1
        count = info.size.X * rows; buf = c.create_unicode_buffer(count + 1); got = w.DWORD()
        kernel.ReadConsoleOutputCharacterW(out, buf, count, Coord(0, info.window.Top), c.byref(got)); kernel.CloseHandle(out)
        text = buf[:got.value]
        return "\n".join(text[i:i + info.size.X].rstrip() for i in range(0, len(text), info.size.X))

    rect = w.RECT()
    def window_box():
        if not hwnd or not user.GetWindowRect(hwnd, c.byref(rect)):
            return None
        return {"left": rect.left, "top": rect.top, "width": max(2, rect.right - rect.left) // 2 * 2, "height": max(2, rect.bottom - rect.top) // 2 * 2}

    # ---- capture: PrintWindow renders only this window (no other window's pixels can be recorded) ----
    gdi = c.WinDLL("gdi32", use_last_error=True)
    user.GetWindowDC.restype = w.HDC; gdi.CreateCompatibleDC.restype = w.HDC; gdi.CreateCompatibleBitmap.restype = w.HBITMAP
    gdi.SelectObject.restype = w.HGDIOBJ
    user.GetWindowDC.argtypes = [w.HWND]; user.ReleaseDC.argtypes = [w.HWND, w.HDC]; user.PrintWindow.argtypes = [w.HWND, w.HDC, w.UINT]
    gdi.CreateCompatibleDC.argtypes = [w.HDC]; gdi.CreateCompatibleBitmap.argtypes = [w.HDC, c.c_int, c.c_int]
    gdi.SelectObject.argtypes = [w.HDC, w.HGDIOBJ]; gdi.DeleteObject.argtypes = [w.HGDIOBJ]; gdi.DeleteDC.argtypes = [w.HDC]
    gdi.GetDIBits.argtypes = [w.HDC, w.HBITMAP, w.UINT, w.UINT, c.c_void_p, c.c_void_p, w.UINT]
    user.GetWindowRect.argtypes = [w.HWND, c.POINTER(w.RECT)]
    class BitmapInfoHeader(c.Structure):
        _fields_ = [("biSize", w.DWORD), ("biWidth", w.LONG), ("biHeight", w.LONG), ("biPlanes", w.WORD), ("biBitCount", w.WORD),
                    ("biCompression", w.DWORD), ("biSizeImage", w.DWORD), ("biXPelsPerMeter", w.LONG), ("biYPelsPerMeter", w.LONG),
                    ("biClrUsed", w.DWORD), ("biClrImportant", w.DWORD)]
    def grab():
        import numpy
        box = window_box()
        if not box:
            return None
        width, height = box["width"], box["height"]
        window_dc = user.GetWindowDC(hwnd); mem_dc = gdi.CreateCompatibleDC(window_dc)
        bitmap = gdi.CreateCompatibleBitmap(window_dc, width, height); old = gdi.SelectObject(mem_dc, bitmap)
        try:
            if not user.PrintWindow(hwnd, mem_dc, 2):   # PW_RENDERFULLCONTENT
                return None
            header = BitmapInfoHeader(c.sizeof(BitmapInfoHeader), width, -height, 1, 32, 0, 0, 0, 0, 0, 0)
            buffer = (c.c_ubyte * (width * height * 4))()
            if not gdi.GetDIBits(mem_dc, bitmap, 0, height, buffer, c.byref(header), 0):
                return None
            return numpy.frombuffer(buffer, dtype=numpy.uint8).reshape(height, width, 4)[:, :, :3].copy()
        finally:
            gdi.SelectObject(mem_dc, old); gdi.DeleteObject(bitmap); gdi.DeleteDC(mem_dc); user.ReleaseDC(hwnd, window_dc)
    def terminal_like(frame):
        return frame is not None and frame.mean() <= 60 and (frame.max(axis=2) < 40).mean() >= 0.5

    # ---- recorder: the window at 8 fps to MP4 ----
    recording = {"frames": 0, "stop": False, "error": None, "size": None, "nonTerminalFrames": 0, "captureFailures": 0}
    def record():
        try:
            import cv2
            box = window_box()
            if not box:
                recording["error"] = "WINDOW_NOT_FOUND"; return
            scale = min(1.0, 1600 / box["width"])
            size = (int(box["width"] * scale) // 2 * 2, int(box["height"] * scale) // 2 * 2); recording["size"] = size
            writer = cv2.VideoWriter(str(directory / "recording.mp4"), cv2.VideoWriter_fourcc(*"mp4v"), 8, size)
            next_at = time.monotonic()
            while not recording["stop"]:
                frame = grab()
                if frame is None:
                    recording["captureFailures"] += 1
                else:
                    if not terminal_like(frame):
                        recording["nonTerminalFrames"] += 1
                        if recording["nonTerminalFrames"] in (1, 40, 120):   # diagnostics only: numbers + console text, never pixels
                            recording.setdefault("nonTerminalSamples", []).append({"t": round(time.monotonic() - started, 1), "mean": round(float(frame.mean()), 1),
                                "darkFraction": round(float((frame.max(axis=2) < 40).mean()), 3), "consoleText": buffer_text()[:600]})
                    if frame.shape[1] != size[0] or frame.shape[0] != size[1]:
                        frame = cv2.resize(frame, size, interpolation=cv2.INTER_AREA)
                    writer.write(frame); recording["frames"] += 1
                next_at += 0.125; time.sleep(max(0.0, next_at - time.monotonic()))
            writer.release()
        except Exception as error:
            recording["error"] = type(error).__name__ + ": " + str(error)[:160]

    def keyframe(name):
        text = buffer_text(); (directory / (name + ".txt")).write_text(text, encoding="utf-8")
        shot = None
        try:
            import cv2
            frame = grab()
            if frame is not None and terminal_like(frame):
                cv2.imwrite(str(directory / (name + ".png")), frame); shot = name + ".png"
            else:
                shot = "NOT_SAVED_NOT_TERMINAL_LIKE" if frame is not None else "CAPTURE_FAILED"
        except Exception as error:
            shot = "CAPTURE_FAILED:" + type(error).__name__
        states.append({"state": name, "screenshot": shot, "t": round(time.monotonic() - started, 1)})
        return text

    def wait_for(name, pattern, timeout=40):
        until = time.monotonic() + timeout
        while time.monotonic() < until:
            text = buffer_text()
            if re.search(pattern, text, re.S):
                checks[name] = True; return text
            time.sleep(0.25)
        checks[name] = False; errors.append("TIMEOUT " + name); return buffer_text()

    def idle_with(name, pattern, timeout=40):
        return wait_for(name, r"(?=.*" + pattern + r")(?=.*Enter (?:send|kirim))(?!.*Working)", timeout)

    def drive():
        try:
            wait_for("intro shown", r"D A M A R", 60); time.sleep(2.5); keyframe("01-intro-flame")
            typed("Explain this project\r"); time.sleep(0.3); keyframe("02-particle-transition")
            idle_with("explained", r"This project has 3 files"); time.sleep(1.5); keyframe("03-explained")
            typed("/s", 0.15); wait_for("palette", r"COMMAND PALETTE"); time.sleep(1.5); keyframe("04-command-palette")
            typed("\b\b", 0.15); time.sleep(0.5)
            typed("Run the tests and fix the bug\r")
            wait_for("run permission card", r"Approval required.*workspace_run"); time.sleep(2.0); keyframe("05-permission-card")
            typed("2"); wait_for("edit permission card", r"Approval required.*workspace_edit"); time.sleep(1.5)
            send(key(0x54, "\x14", 0x8)); time.sleep(1.2); keyframe("06-edit-card-details")
            send(key(0x54, "\x14", 0x8)); time.sleep(0.4); typed("1")
            idle_with("fixed and verified", r"Tests re-run and pass"); time.sleep(2.0); keyframe("07-fixed-diff-plan")
            # Undo / redo of the agent's change (whole turn, verified, with approval)
            typed("/undo\r"); wait_for("undo card", r"Approval required.*Tool +undo"); time.sleep(1.2); keyframe("08-undo-card"); typed("1")
            idle_with("undone", r"(Di-undo|Undone): calc\.py"); time.sleep(1.5); keyframe("09-undone")
            typed("/redo\r"); wait_for("redo card", r"Approval required.*Tool +redo"); time.sleep(0.8); typed("1")
            idle_with("redone", r"(Di-redo|Redone): calc\.py"); time.sleep(1.2)
            # Persistent project memory
            typed("/memory add Always run the tests with python -m unittest\r"); wait_for("memory card", r"Approval required.*project memory"); time.sleep(0.8); typed("1")
            idle_with("memory saved", r"(Disimpan ke memori proyek|Saved to project memory)"); typed("/memory\r")
            idle_with("memory listed", r"1\. Always run the tests"); time.sleep(1.5); keyframe("10-project-memory")
            # Parallel Pandawa sub-agents
            typed("Delegate in parallel a review of calc.py to Pandawa sub-agents [fixture:slow:2500]\r")
            wait_for("delegate card", r"Approval required.*pandawa_delegate"); time.sleep(1.0); typed("1")
            wait_for("both sub-agents running", r"SUB-AGENT\] Janaka.*running.*SUB-AGENT\] Sadewa.*running"); time.sleep(0.5); keyframe("11-parallel-running")
            idle_with("parallel finished", r"Sub-agents ran in parallel"); time.sleep(2.0); keyframe("12-parallel-finished")
            # Interrupted work: the CLI is closed while a permission card waits
            typed("Create a python script hello.py\r")
            wait_for("write card", r"Approval required.*workspace_write"); time.sleep(1.5); keyframe("13-card-before-close")
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(launchers[0].pid)], capture_output=True)   # this run's own launcher tree
        except Exception as error:
            errors.append("DRIVER " + repr(error)[:200])

    def drive_resume():
        try:
            idle_with("resume notice", r"(Pekerjaan sebelumnya terputus|Earlier work was interrupted)", 60); time.sleep(2.0); keyframe("14-resume-notice")
            typed("/continue\r")
            wait_for("continue write card", r"Approval required.*workspace_write"); time.sleep(1.0); typed("1")
            wait_for("continue run card", r"Approval required.*python hello\.py"); time.sleep(1.0); typed("1")
            idle_with("continued and ran", r"Halo dari DAMAR"); time.sleep(2.0); keyframe("15-continued")
            typed("/diff\r"); idle_with("diff summary", r"calc\.py +\+1 -1"); time.sleep(2.0); keyframe("16-diff-summary")
            typed("exit\r")
        except Exception as error:
            errors.append("DRIVER " + repr(error)[:200])

    env = dict(os.environ); env.pop("DAMAR_TOKEN", None); env.pop("NODE_OPTIONS", None); env.pop("NO_COLOR", None)
    host = subprocess.Popen([str(package / "inherited-v53" / "node.exe"), str(package / "src" / "core-host" / "core-host.cjs"), str(core_dir)],
                            cwd=str(package), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    ready_until = time.monotonic() + 120
    while time.monotonic() < ready_until:
        line = host.stdout.readline()
        if not line or b'"status":"READY"' in line:
            break
    threading.Thread(target=lambda: [None for _ in iter(host.stdout.readline, b"")], daemon=True).start()   # keep the pipe drained
    recorder = threading.Thread(target=record, daemon=True); recorder.start()
    profile = directory / "profile"
    launchers = []
    def launch(extra, driver):
        launchers.append(subprocess.Popen(["powershell.exe", "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(package / "RUN_DAMAR_CLI.ps1"),
                                           "-Session", str(core_dir), "-UiProfile", str(profile)] + extra, cwd=str(workspace), env=env))
        threading.Thread(target=driver, daemon=True).start()
        try:
            return launchers[-1].wait(timeout=300)
        except subprocess.TimeoutExpired:
            launchers[-1].kill(); errors.append("LAUNCHER_TIMEOUT"); return None
    first = launch([], drive)
    checks["first window closed during the card"] = first not in (0, None)
    # The orphaned turn is interrupted by Core after its disconnect grace; the dead window's session lease (45 s) expires.
    import urllib.request
    creds = json.loads((core_dir / "credentials.json").read_text(encoding="utf-8"))
    req = urllib.request.Request("http://127.0.0.1:29623/api/r9/sessions", headers={"authorization": "Bearer " + creds["requester"]})
    session_id = json.loads(urllib.request.urlopen(req, timeout=10).read())["data"]["sessions"][0]["sessionId"]
    time.sleep(47)
    code = launch(["resume", session_id], drive_resume)
    time.sleep(1.5); receipt = keyframe("17-exit-receipt")
    checks["exit receipt"] = bool(re.search(r"resume [a-f0-9]{64}", receipt))
    recording["stop"] = True; recorder.join(timeout=20)
    host.terminate()
    try:
        host.wait(timeout=20)
    except subprocess.TimeoutExpired:
        host.kill()
    calc = (workspace / "calc.py").read_text(encoding="utf-8")
    checks["calc.py fixed on disk"] = "return a + b" in calc
    checks["hello.py created on disk by /continue"] = (workspace / "hello.py").exists()
    checks["recording has frames"] = recording["frames"] >= 400 and recording["error"] is None
    checks["every frame shows the DAMAR terminal (privacy)"] = recording["nonTerminalFrames"] == 0 and recording["frames"] > 0
    if not checks["every frame shows the DAMAR terminal (privacy)"] and (directory / "recording.mp4").exists():
        (directory / "recording.mp4").unlink()   # fail closed: never keep a video that may show anything but DAMAR
    result = {"package": str(package), "windowClass": cls.value, "launcherExitCode": code, "workspace": str(workspace), "coreDir": str(core_dir),
              "recording": {"file": "recording.mp4", "fps": 8, "capture": "PrintWindow PW_RENDERFULLCONTENT", "nonTerminalFrames": recording["nonTerminalFrames"], "nonTerminalSamples": recording.get("nonTerminalSamples", []), "captureFailures": recording["captureFailures"], "frames": recording["frames"], "seconds": round(recording["frames"] / 8, 1), "size": recording["size"], "error": recording["error"]},
              "checks": checks, "errors": errors, "states": states, "liveInference": False,
              "scopedFunctionalPass": code == 0 and not errors and bool(checks) and all(checks.values()),
              "pass": False, "note": "Visual quality is a human gate; pass stays false. scopedFunctionalPass covers the driven workflow."}
    (directory / "result.json").write_text(json.dumps(result, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
