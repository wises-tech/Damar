"""Native visual-authority probe: intro flame vs sidebar flame, response-box glow, command palette selection.
python -B tests/visible-flame-compare.py <new dir> <title> [package root]
Runs inside the window under test (Windows Terminal or conhost). Starts an isolated Core host (offline fixture only) and a
synthetic workspace, launches the packaged launcher from that workspace, captures with PrintWindow (the window's own
pixels only) and drives it with synthetic console records (WriteConsoleInputW, not HID).
Checks: (1) the intro flame's glyph grid equals the full-size idle sidebar flame (silhouette, proportions, block
centring) and their pixel glyph masks match (COMPARE-intro-vs-sidebar.png); (2) the border of the running "Damar" box
changes colour over time (glow pulse); (3) palette: Down/Down/Enter runs the 3rd match; a mouse click runs a row."""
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

FLAME = re.compile(r"^[ .*·]+$")


def main():
    import cv2, numpy as np
    directory = Path(sys.argv[1]).resolve(); directory.mkdir(exist_ok=False)
    title = sys.argv[2]
    package = Path(sys.argv[3]).resolve() if len(sys.argv) > 3 else Path(__file__).resolve().parents[1]
    core_dir = Path(f"D:/Damar/R9_WORK/r7r3-scratch/claude-flame-{time.strftime('%Y%m%d%H%M%S')}-{os.getpid()}")
    workspace = Path(str(core_dir) + "-ws"); workspace.mkdir(parents=True)
    (workspace / "README.md").write_text("# Flame comparison workspace\n", encoding="utf-8")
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
    user.GetWindowRect.argtypes = [w.HWND, c.POINTER(w.RECT)]; user.GetClientRect.argtypes = [w.HWND, c.POINTER(w.RECT)]
    user.ClientToScreen.argtypes = [w.HWND, c.POINTER(w.POINT)]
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
    errors, checks, shots, notes = [], {}, {}, {}

    def write(records):
        arr = (Record * len(records))(*records); kernel.WriteConsoleInputW(handle, arr, len(records), c.byref(w.DWORD()))
    def key(vk, ch="\0"):
        out = []
        for down in (True, False):
            r = Record(); r.kind = 1; r.event.key = Key(down, 1, vk, 0, ch, 0); out.append(r)
        write(out)
    def typed(text):
        for ch in text:
            key({"\r": 13}.get(ch, 0), ch); time.sleep(0.035)
    def click(x, y):
        for buttons in (1, 0):
            r = Record(); r.kind = 2; r.event.mouse = Mouse(Coord(x, y), buttons, 0, 0); write([r]); time.sleep(0.06)

    def buffer_rows():
        out = kernel.CreateFileW("CONOUT$", 0xC0000000, 3, None, 3, 0, None)
        info = Info(); kernel.GetConsoleScreenBufferInfo(out, c.byref(info))
        rows = info.window.Bottom - info.window.Top + 1; cols = info.window.Right - info.window.Left + 1
        count = info.size.X * rows; buf = c.create_unicode_buffer(count + 1); got = w.DWORD()
        kernel.ReadConsoleOutputCharacterW(out, buf, count, Coord(0, info.window.Top), c.byref(got)); kernel.CloseHandle(out)
        text = buf[:got.value]
        return [text[i:i + info.size.X] for i in range(0, len(text), info.size.X)], cols, rows

    def grab():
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

    def geometry(cols, nrows):
        """Pixel box of the text grid inside the PrintWindow image: (left, top, cell_w, cell_h)."""
        wr = w.RECT(); user.GetWindowRect(hwnd, c.byref(wr)); cr = w.RECT(); user.GetClientRect(hwnd, c.byref(cr))
        pt = w.POINT(0, 0); user.ClientToScreen(hwnd, c.byref(pt))
        cw, ch = cr.right - cr.left, cr.bottom - cr.top
        return pt.x - wr.left, pt.y - wr.top, cw / cols, ch / nrows

    def grid_geometry(frame, cols, nrows):
        """Text grid inside the PrintWindow image, calibrated on the frame's own gold outer border (╭ at cell (0,0),
        ╮/╯ at column cols-2, ╰ at the last row; box lines run through cell centres). Works in WT (tab bar, padding)
        and conhost alike. Falls back to the client-rect estimate when no border is found."""
        if frame is None:
            return geometry(cols, nrows)
        b, g, r = frame[:, :, 0].astype(int), frame[:, :, 1].astype(int), frame[:, :, 2].astype(int)
        gold = (r > 170) & (g > 120) & (b < 160) & (r - b > 60)
        ys, xs = np.nonzero(gold)
        if len(xs) < 50:
            return geometry(cols, nrows)
        xmin, xmax, ymin, ymax = xs.min(), xs.max(), ys.min(), ys.max()
        cw = (xmax - xmin) / max(1, cols - 2); ch = (ymax - ymin) / max(1, nrows - 1)
        return xmin - cw / 2, ymin - ch / 2, cw, ch

    def terminal_like(frame):
        return frame is not None and frame.mean() <= 60 and (frame.max(axis=2) < 40).mean() >= 0.5

    def capture(name):
        rows, cols, nrows = buffer_rows(); frame = grab()
        (directory / (name + ".txt")).write_text("\n".join(r.rstrip() for r in rows), encoding="utf-8")
        ok = terminal_like(frame)
        if ok:
            cv2.imwrite(str(directory / (name + ".png")), frame)
        shots[name] = {"rows": rows, "cols": cols, "nrows": nrows, "frame": frame if ok else None, "geo": grid_geometry(frame if ok else None, cols, nrows)}
        return rows

    def wait_for(name, pattern, timeout=60):
        until = time.monotonic() + timeout
        while time.monotonic() < until:
            rows = buffer_rows()[0]
            if re.search(pattern, "\n".join(rows), re.S):
                checks[name] = True; return rows
            time.sleep(0.2)
        checks[name] = False; errors.append("TIMEOUT " + name); return buffer_rows()[0]

    def rail_of(rows):
        line = rows[3] if len(rows) > 3 else ""
        return max((i for i, ch in enumerate(line) if ch == "│"), default=len(line))

    def flame_cells(rows, region):
        rail = rail_of(rows); out = []
        for y, line in enumerate(rows):
            seg = line[rail - 35:rail] if region == "sidebar" else line[2:rail - 37]
            body = seg.strip(" │")
            if body and FLAME.match(body) and re.search(r"[.*·]", body):
                start = (rail - 35 if region == "sidebar" else 2) + len(seg) - len(seg.lstrip(" │"))
                out.append((y, start, body))
        return out

    def glyph_colour(frame, geo, x, y):
        left, top, cw, ch = geo
        x0, y0 = int(left + x * cw), int(top + y * ch)
        cell = frame[y0:int(y0 + ch), x0:int(x0 + cw)].reshape(-1, 3)
        bright = cell[cell.max(axis=1) > 70]
        return [int(v) for v in (bright.mean(axis=0) if len(bright) else cell.mean(axis=0))]

    def drive():
        try:
            # Static silhouettes are compared: the profile starts with the flame animation off (a typed command would
            # leave the intro), so the intro and the idle full-size sidebar both show the static flame.
            wait_for("intro shown", r"D A M A R", 90); time.sleep(2.0); capture("02-intro-static")
            typed("Explain this project\r")
            wait_for("explained", r"This project has 1 files.*Enter (?:send|kirim)", 60); time.sleep(2.0); capture("03-sidebar-static")
            # Glow: a slow turn keeps the "Damar · working" box on screen; sample its border over time.
            typed("Explain this project [fixture:slow:3000]\r")
            rows = wait_for("working box shown", r"│ .{0,8}Damar · (?:bekerja|working)", 30)
            samples = []
            for i in range(8):
                rows, cols, nrows = buffer_rows(); frame = grab()
                y = next((j for j, r in enumerate(rows) if re.search(r"│ .{0,8}Damar · (?:bekerja|working)", r)), None)
                if y is not None and terminal_like(frame):
                    x = re.search(r"│ .{0,8}Damar · (?:bekerja|working)", rows[y]).start()
                    # Sample the box's top border, not the header glyph cell. The border is one row above the
                    # "Damar · working" header; sampling the header cell misses the border colour pulse.
                    samples.append(glyph_colour(frame, grid_geometry(frame, cols, nrows), x + 4, max(0, y - 1)))
                    if i in (0, 4):
                        cv2.imwrite(str(directory / f"04-glow-{i}.png"), frame)
                time.sleep(0.18)
            notes["glowBorderColours"] = samples
            # Flash scan (Owner: random glitches): consecutive window frames while the flame animates and the response
            # box glows. A "flash" is a text row whose ink drops below 40 % in one frame and comes back to the same
            # level in the next.
            rows_now, cols_now, nrows_now = buffer_rows()
            frames, t0 = [], time.monotonic()
            while len(frames) < 150 and time.monotonic() - t0 < 12:
                f = grab()
                if terminal_like(f):
                    frames.append(f)
            flashes = []
            if len(frames) >= 3:
                left, top, cw, ch = grid_geometry(frames[0], cols_now, nrows_now)
                def ink(frame):
                    out = []
                    for row in range(nrows_now):
                        band = frame[int(top + row * ch):int(top + (row + 1) * ch), max(0, int(left)):int(left + cols_now * cw)]
                        out.append(int((band.max(axis=2) > 70).sum()) if band.size else 0)
                    return out
                inks = [ink(f) for f in frames]
                for k in range(1, len(inks) - 1):
                    for row in range(nrows_now):
                        around = min(inks[k - 1][row], inks[k + 1][row])
                        if not (around >= 40 and inks[k][row] < 0.4 * around):
                            continue
                        # A flash returns to the SAME pixels (mean abs difference < 4 per channel); text streaming in or
                        # a growing box changes the row's content instead.
                        y0, y1 = int(top + row * ch), int(top + (row + 1) * ch); x0, x1 = max(0, int(left)), int(left + cols_now * cw)
                        before, after = frames[k - 1][y0:y1, x0:x1].astype(int), frames[k + 1][y0:y1, x0:x1].astype(int)
                        if before.size and float(np.abs(before - after).mean()) < 4:
                            flashes.append({"frame": k, "row": row, "ink": inks[k][row], "around": around})
                for n, fl in enumerate(flashes[:3]):   # evidence: the three consecutive frames around each flash
                    k = fl["frame"]
                    cv2.imwrite(str(directory / f"FLASH-{n}-frames.png"), np.vstack([frames[k - 1], frames[k], frames[k + 1]]))
                notes["flashRowsText"] = {str(fl["row"]): rows_now[fl["row"]].rstrip()[:200] for fl in flashes[:5] if fl["row"] < len(rows_now)}
            notes["flashScan"] = {"frames": len(frames), "seconds": round(time.monotonic() - t0, 2), "flashes": flashes[:20], "flashCount": len(flashes)}
            checks["no row flashes while animating (>= 60 frames scanned)"] = len(frames) >= 60 and not flashes
            spread = max((max(abs(a[k] - b[k]) for k in range(3)) for a in samples for b in samples), default=0)
            notes["glowMaxChannelSpread"] = spread
            checks["glow border colour pulses (>= 25 per channel)"] = len(samples) >= 6 and spread >= 25
            wait_for("slow turn done", r"This project has 1 files.*This project has 1 files.*Enter (?:send|kirim)", 60)
            # Palette with the keyboard: /d -> Down, Down -> Enter runs the 3rd match (/doctor).
            typed("/d"); wait_for("palette open", r"COMMAND PALETTE")
            key(0x28); time.sleep(0.3); key(0x28); time.sleep(0.5)
            rows = capture("05-palette-arrow-selection")
            checks["Down/Down moves the selection to /doctor"] = any("▸ /doctor" in r for r in rows)
            key(13, "\r")
            wait_for("Enter ran the selected command (/doctor)", r"pythonBridge|nodeVersion|node +v\d", 20)
            time.sleep(1.0)
            # Palette with the mouse: /d, then click the /diff row.
            typed("/d"); rows = wait_for("palette open again", r"COMMAND PALETTE")
            time.sleep(0.4); rows = buffer_rows()[0]
            target = next(((r.index("/diff"), j) for j, r in enumerate(rows) if re.search(r"(?:▸ |  )/diff ", r)), None)
            checks["palette row /diff visible"] = target is not None
            if target:
                capture("06-palette-before-click")
                click(target[0] + 1, target[1])
                wait_for("mouse click ran /diff", r"(Perubahan oleh Damar|Changes by Damar|Belum ada file yang diubah Damar|has not changed any file)", 20)
                time.sleep(0.8); capture("07-after-click")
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
    (directory / "profile").mkdir()
    (directory / "profile" / "cli-ui-settings.json").write_text(json.dumps({"schema": 1, "theme": "damar-ember", "animate_banner": False, "language": "id", "hud_position": "right"}), encoding="utf-8")
    launcher = subprocess.Popen(["powershell.exe", "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(package / "RUN_DAMAR_CLI.ps1"),
                                 "-Session", str(core_dir), "-UiProfile", str(directory / "profile")], cwd=str(workspace), env=env)
    try:
        code = launcher.wait(timeout=300)
    except subprocess.TimeoutExpired:
        launcher.kill(); code = None; errors.append("LAUNCHER_TIMEOUT")
    host.terminate()
    try:
        host.wait(timeout=20)
    except subprocess.TimeoutExpired:
        host.kill()

    result = {"windowClass": cls.value, "launcherExitCode": code, "errors": errors, "checks": checks, "notes": notes, "liveInference": False}
    intro = flame_cells(shots.get("02-intro-static", {}).get("rows", []), "intro")
    side = flame_cells(shots.get("03-sidebar-static", {}).get("rows", []), "sidebar")
    rel = lambda cells: [(s - min(x for _, x, _ in cells), t) for _, s, t in cells] if cells else []
    checks["intro flame has 18 rows"] = len(intro) == 18
    checks["sidebar flame has 18 rows"] = len(side) == 18
    checks["glyph grid identical (silhouette, proportion, block centring)"] = bool(intro) and rel(intro) == rel(side)
    result["introGrid"] = [t for _, _, t in intro]; result["sidebarGrid"] = [t for _, _, t in side]

    def flame_mask(name, cells):
        shot = shots.get(name, {}); frame = shot.get("frame")
        if frame is None or not cells:
            return None, None
        left, top, cw, ch = shot["geo"]
        y0 = min(y for y, _, _ in cells); y1 = max(y for y, _, _ in cells) + 1
        x0 = min(x for _, x, _ in cells); x1 = max(x + len(t) for _, x, t in cells)
        crop = frame[int(top + y0 * ch):int(top + y1 * ch), int(left + x0 * cw):int(left + x1 * cw)]
        bright = (crop.max(axis=2) > 90).astype(np.uint8)
        ys, xs = np.nonzero(bright)
        if not len(ys):
            return None, None
        return bright[ys.min():ys.max() + 1, xs.min():xs.max() + 1], crop[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    m_intro, c_intro = flame_mask("02-intro-static", intro)
    m_side, c_side = flame_mask("03-sidebar-static", side)
    if m_intro is not None and m_side is not None:
        hh, ww = max(m_intro.shape[0], m_side.shape[0]), max(m_intro.shape[1], m_side.shape[1])
        pad = lambda m: np.pad(m, ((0, hh - m.shape[0]), (0, ww - m.shape[1])))
        a, b = pad(m_intro), pad(m_side)
        union = int((a | b).sum()); iou = (int((a & b).sum()) / union) if union else 0.0
        result["pixelMask"] = {"introSize": list(m_intro.shape), "sidebarSize": list(m_side.shape), "iou": round(iou, 4)}
        checks["pixel mask size within 2 px"] = abs(m_intro.shape[0] - m_side.shape[0]) <= 2 and abs(m_intro.shape[1] - m_side.shape[1]) <= 2
        checks["pixel mask IoU >= 0.90"] = iou >= 0.90
        pad3 = lambda img: np.pad(img, ((0, hh - img.shape[0]), (0, ww - img.shape[1]), (0, 0)))
        diff = np.zeros((hh, ww, 3), np.uint8); diff[(a == 1) & (b == 1)] = (200, 200, 200)
        diff[(a == 1) & (b == 0)] = (60, 60, 255); diff[(a == 0) & (b == 1)] = (60, 255, 60)
        gap = np.zeros((hh, 24, 3), np.uint8)
        strip = np.hstack([pad3(c_intro), gap, pad3(c_side), gap, diff])
        big = cv2.resize(strip, (strip.shape[1] * 3, strip.shape[0] * 3), interpolation=cv2.INTER_NEAREST)
        canvas = np.zeros((big.shape[0] + 60, big.shape[1], 3), np.uint8); canvas[60:] = big
        for x, label in [(0, "INTRO"), ((ww + 24) * 3, "SIDEBAR (authority)"), ((2 * ww + 48) * 3, f"DIFF IoU={iou:.3f}")]:
            cv2.putText(canvas, label, (x + 4, 40), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (113, 192, 234), 2)
        cv2.imwrite(str(directory / "COMPARE-intro-vs-sidebar.png"), canvas)
    else:
        checks["pixel masks captured"] = False
    result["scopedFunctionalPass"] = code == 0 and not errors and bool(checks) and all(checks.values())
    result["pass"] = False
    result["note"] = "Visual judgement stays with the Owner; scopedFunctionalPass covers the grid, mask, glow and palette checks."
    (directory / "result.json").write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
