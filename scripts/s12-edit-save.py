"""S12 real-app edit/save acceptance for Notepad, Paint, File Explorer and Edge.

Drives the real Windows desktop through the same `desktop-broker.py`
(keyboard/mouse/UIA) that Damar's computer-use tools use. Each fixture lives in
a fresh temporary directory with a unique `DAMAR-S12-EDIT-<tag>` name; no live
Damar Core, no provider and no network (Edge talks to a local 127.0.0.1 server)
are involved. Results and evidence files are written to `--out`.

Usage:
    python -X utf8 scripts/s12-edit-save.py
    python -X utf8 scripts/s12-edit-save.py --apps notepad,paint,explorer,edge --out artifacts/s12-edit-save
"""
import argparse
import ctypes
import ctypes.wintypes as wt
import hashlib
import http.server
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BROKER = os.path.join(REPO, "apps", "desktop", "src", "core-host", "desktop-broker.py")
UIA_SRC = os.path.join(REPO, "apps", "desktop", "src", "core-host", "uia-helper", "UiaHelper.cs")

user32 = ctypes.windll.user32 if os.name == "nt" else None
EnumWindowsProc = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM) if user32 else None


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def sha256_file(path):
    with open(path, "rb") as f:
        return sha256_bytes(f.read())


def windows():
    out = []

    def cb(hwnd, lparam):
        if user32.IsWindowVisible(hwnd):
            n = user32.GetWindowTextLengthW(hwnd)
            buf = ctypes.create_unicode_buffer(n + 2)
            user32.GetWindowTextW(hwnd, buf, n + 2)
            title = buf.value
            if title:
                pid = wt.DWORD()
                user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
                out.append((int(hwnd), int(pid.value), title))
        return True

    user32.EnumWindows(EnumWindowsProc(cb), 0)
    return out


def proc_name(pid):
    r = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                        capture_output=True, text=True, timeout=30)
    line = r.stdout.strip()
    return line.split(",")[0].strip('"') if line else ""


def find_window(title_part, proc):
    for hwnd, pid, title in windows():
        if title_part.lower() in title.lower() and proc.lower() in proc_name(pid).lower():
            return hwnd, pid, title
    return None


def wait_window(title_part, proc, timeout=25):
    end = time.time() + timeout
    while time.time() < end:
        hit = find_window(title_part, proc)
        if hit:
            return hit
        time.sleep(0.3)
    return None


def compile_uia_helper(dest_dir):
    exe = os.path.join(dest_dir, "UiaHelper.exe")
    if os.path.isfile(exe):
        return exe, "cached"
    csc = os.path.join(os.environ.get("WINDIR", r"C:\Windows"),
                       r"Microsoft.NET\Framework64\v4.0.30319\csc.exe")
    if not os.path.isfile(csc):
        return None, "CSC_NOT_FOUND"
    lib = os.path.join(os.environ.get("WINDIR", r"C:\Windows"),
                        r"Microsoft.NET\Framework64\v4.0.30319\WPF")
    proc = subprocess.run([
        csc, "/nologo", f"/out:{exe}", f"/lib:{lib}",
        "/r:UIAutomationClient.dll", "/r:UIAutomationTypes.dll",
        "/r:WindowsBase.dll", "/r:System.Web.Extensions.dll", UIA_SRC,
    ], capture_output=True, text=True, timeout=120)
    if proc.returncode != 0 or not os.path.isfile(exe):
        return None, (proc.stdout + proc.stderr).strip()[:2000]
    return exe, "compiled"


class Session:
    def __init__(self, uia_helper):
        self.uia_helper = uia_helper
        self.log = []

    def broker(self, cmd, timeout=60):
        env = dict(os.environ)
        if self.uia_helper:
            env["CU_UIA_HELPER"] = self.uia_helper
        proc = subprocess.run(
            [sys.executable, "-I", BROKER],
            input=json.dumps(cmd).encode("utf-8"),
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            timeout=timeout, env=env,
        )
        lines = [l for l in proc.stdout.decode("utf-8", "replace").splitlines()
                 if l.strip().startswith("{")]
        if not lines:
            result = {"ok": False, "error": "BROKER_NO_OUTPUT",
                      "stderr": proc.stderr.decode("utf-8", "replace")[:1000]}
        else:
            result = json.loads(lines[-1])
        self.log.append({"command": cmd, "result": result})
        return result


def poll_until(fn, timeout=8.0, interval=0.15):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        last = fn()
        if last:
            return last
        time.sleep(interval)
    return last


def close_window(session, hwnd, title, proc):
    session.broker({"op": "focus", "hwnd": hwnd})
    time.sleep(0.2)
    current = find_window(title, proc)
    if current:
        session.broker({"op": "hotkey", "vk": 0x73, "modifiers": {"alt": True},
                         "expect_hwnd": current[0], "expect_title": current[2]})
    time.sleep(0.5)


def fixture_notepad(out_dir, session, tag):
    app_dir = os.path.join(out_dir, "notepad")
    os.makedirs(app_dir, exist_ok=True)
    work = tempfile.mkdtemp(prefix="damar-s12-edit-notepad-")
    fname = f"DAMAR-S12-EDIT-{tag}.txt"
    path = os.path.join(work, fname)
    original = "DAMAR-S12-FIXTURE original\n"
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(original)
    marker = f"DAMAR-S12-NOTEPAD-SAVED-{tag}"
    result = {"app": "notepad", "process": "notepad", "ok": False,
              "edit": None, "save": None, "evidence": []}
    child = subprocess.Popen(["notepad.exe", path])
    try:
        hit = wait_window(f"DAMAR-S12-EDIT-{tag}", "notepad")
        if not hit:
            result["error"] = "WINDOW_NOT_FOUND"
            return result
        hwnd, pid, title = hit
        result["window"] = {"hwnd": hwnd, "pid": pid, "title": title}
        result["focus"] = session.broker({"op": "focus", "hwnd": hwnd})
        time.sleep(0.5)
        hit = find_window(f"DAMAR-S12-EDIT-{tag}", "notepad")
        result["edit"] = session.broker({
            "op": "hotkey", "vk": 0x41, "modifiers": {"ctrl": True},
            "expect_hwnd": hit[0], "expect_title": hit[2]})
        time.sleep(0.2)
        hit = find_window(f"DAMAR-S12-EDIT-{tag}", "notepad")
        result["type"] = session.broker({
            "op": "type", "text": marker,
            "expect_hwnd": hit[0], "expect_title": hit[2]})
        time.sleep(0.5)
        hit = find_window(f"DAMAR-S12-EDIT-{tag}", "notepad")
        result["title_after_edit"] = hit[2]
        result["save"] = session.broker({
            "op": "hotkey", "vk": 0x53, "modifiers": {"ctrl": True},
            "expect_hwnd": hit[0], "expect_title": hit[2]})
        saved = poll_until(lambda: (open(path, encoding="utf-8").read()
                                     if os.path.isfile(path) and
                                     marker in open(path, encoding="utf-8").read() else None))
        final = open(path, encoding="utf-8").read()
        evidence = os.path.join(app_dir, fname)
        shutil.copyfile(path, evidence)
        result["evidence"].append(os.path.relpath(evidence, out_dir).replace("\\", "/"))
        result["original"] = original
        result["final"] = final
        result["saved_content_marker"] = bool(saved and saved.strip() == marker)
        result["before_sha256"] = sha256_bytes(original.encode("utf-8"))
        result["after_sha256"] = sha256_file(path)
        result["ok"] = bool(result["focus"].get("ok") and result["edit"].get("ok")
                            and result["save"].get("ok") and result["saved_content_marker"]
                            and final.strip() == marker and final != original)
    finally:
        try:
            child.terminate()
        except Exception:
            pass
        hit = find_window(f"DAMAR-S12-EDIT-{tag}", "notepad")
        if hit:
            close_window(session, hit[0], f"DAMAR-S12-EDIT-{tag}", "notepad")
        time.sleep(0.3)
        shutil.rmtree(work, ignore_errors=True)
    return result


def make_bmp(path, w=64, h=64):
    row = ((w * 3 + 3) // 4) * 4
    pix = bytearray()
    for y in range(h):
        rowdata = bytearray()
        for x in range(w):
            rowdata += bytes(((x * 4) % 256, (y * 4) % 256, 128))
        rowdata += b"\x00" * (row - len(rowdata))
        pix += rowdata
    with open(path, "wb") as f:
        f.write(b"BM" + (54 + len(pix)).to_bytes(4, "little")
                + (0).to_bytes(4, "little") + (54).to_bytes(4, "little"))
        f.write((40).to_bytes(4, "little") + w.to_bytes(4, "little")
                + h.to_bytes(4, "little") + (1).to_bytes(2, "little")
                + (24).to_bytes(2, "little") + (0).to_bytes(4, "little")
                + len(pix).to_bytes(4, "little") + (2835).to_bytes(4, "little")
                + (2835).to_bytes(4, "little") + (0).to_bytes(4, "little")
                + (0).to_bytes(4, "little"))
        f.write(pix)


def fixture_paint(out_dir, session, tag):
    app_dir = os.path.join(out_dir, "paint")
    os.makedirs(app_dir, exist_ok=True)
    work = tempfile.mkdtemp(prefix="damar-s12-edit-paint-")
    fname = f"DAMAR-S12-EDIT-{tag}.bmp"
    path = os.path.join(work, fname)
    make_bmp(path)
    before = open(path, "rb").read()
    result = {"app": "mspaint", "process": "mspaint", "ok": False,
              "edit": None, "save": None, "evidence": []}
    child = subprocess.Popen(["mspaint.exe", path])
    try:
        hit = wait_window(f"DAMAR-S12-EDIT-{tag}", "mspaint")
        if not hit:
            result["error"] = "WINDOW_NOT_FOUND"
            return result
        hwnd, pid, title = hit
        result["window"] = {"hwnd": hwnd, "pid": pid, "title": title}
        focus = session.broker({"op": "focus", "hwnd": hwnd})
        result["focus"] = focus
        rect = focus.get("foreground", {}).get("rect") or [0, 0, 800, 600]
        time.sleep(0.8)
        hit = find_window(f"DAMAR-S12-EDIT-{tag}", "mspaint")
        tree = session.broker({
            "op": "uia_tree", "expect_hwnd": hit[0], "expect_title": hit[2],
            "max_depth": 10, "max_nodes": 1500})
        canvas = None
        if tree.get("ok"):
            stack = [tree.get("tree") or {}]
            while stack and canvas is None:
                node = stack.pop()
                r = node.get("rect") or [0, 0, 0, 0]
                if (node.get("automationId") == "image"
                        or "on canvas" in str(node.get("name", "")).lower()) \
                        and r[2] >= 8 and r[3] >= 8:
                    canvas = r
                stack.extend(node.get("children", []) or [])
        result["canvas_rect"] = canvas
        if not canvas:
            result["error"] = "CANVAS_NOT_FOUND"
            return result
        x1, y1 = canvas[0] + 6, canvas[1] + 6
        x2, y2 = canvas[0] + canvas[2] - 6, canvas[1] + canvas[3] - 6
        result["edit"] = session.broker({
            "op": "mouse", "action": "drag",
            "x": x1, "y": y1, "end_x": x2, "end_y": y2,
            "expect_hwnd": hit[0], "expect_title": hit[2]})
        time.sleep(0.8)
        hit = find_window(f"DAMAR-S12-EDIT-{tag}", "mspaint")
        result["save"] = session.broker({
            "op": "hotkey", "vk": 0x53, "modifiers": {"ctrl": True},
            "expect_hwnd": hit[0], "expect_title": hit[2]})
        after = poll_until(lambda: (lambda b: b if b != before else None)(open(path, "rb").read()))
        after = open(path, "rb").read()
        changed_pixel_bytes = sum(1 for a, b in zip(before[54:], after[54:]) if a != b)
        ev_before = os.path.join(app_dir, "before-" + fname)
        ev_after = os.path.join(app_dir, "after-" + fname)
        with open(ev_before, "wb") as f:
            f.write(before)
        with open(ev_after, "wb") as f:
            f.write(after)
        result["evidence"] += [os.path.relpath(ev_before, out_dir).replace("\\", "/"),
                                os.path.relpath(ev_after, out_dir).replace("\\", "/")]
        result["before_sha256"] = sha256_bytes(before)
        result["after_sha256"] = sha256_bytes(after)
        result["before_bytes"] = len(before)
        result["after_bytes"] = len(after)
        result["changed_pixel_bytes"] = changed_pixel_bytes
        result["ok"] = bool(result["focus"].get("ok") and result["edit"].get("ok")
                            and result["save"].get("ok") and after != before
                            and changed_pixel_bytes > 0)
    finally:
        try:
            child.terminate()
        except Exception:
            pass
        hit = find_window(f"DAMAR-S12-EDIT-{tag}", "mspaint")
        if hit:
            close_window(session, hit[0], f"DAMAR-S12-EDIT-{tag}", "mspaint")
        time.sleep(0.3)
        shutil.rmtree(work, ignore_errors=True)
    return result


def fixture_explorer(out_dir, session, tag):
    app_dir = os.path.join(out_dir, "explorer")
    os.makedirs(app_dir, exist_ok=True)
    work = tempfile.mkdtemp(prefix="damar-s12-edit-explorer-")
    folder = os.path.join(work, f"DAMAR-S12-EDIT-{tag}")
    os.makedirs(folder)
    old = os.path.join(folder, "rename-me.txt")
    new_base = f"saved-{tag}"
    new = os.path.join(folder, new_base + ".txt")
    original = "DAMAR-S12-FIXTURE original\n"
    with open(old, "w", encoding="utf-8", newline="\n") as f:
        f.write(original)
    result = {"app": "explorer", "process": "explorer", "ok": False,
              "edit": None, "save": None, "evidence": []}
    child = subprocess.Popen(["explorer.exe", "/select,", old])
    try:
        hit = wait_window(f"DAMAR-S12-EDIT-{tag}", "explorer")
        if not hit:
            result["error"] = "WINDOW_NOT_FOUND"
            return result
        hwnd, pid, title = hit
        result["window"] = {"hwnd": hwnd, "pid": pid, "title": title}
        result["focus"] = session.broker({"op": "focus", "hwnd": hwnd})
        time.sleep(1.0)
        hit = find_window(f"DAMAR-S12-EDIT-{tag}", "explorer")
        result["edit"] = session.broker({
            "op": "uia_invoke", "name": "Rename", "type": "Button",
            "expect_hwnd": hit[0], "expect_title": hit[2]})
        time.sleep(0.8)
        hit = find_window(f"DAMAR-S12-EDIT-{tag}", "explorer")
        focus_after = session.broker({
            "op": "uia_focus", "expect_hwnd": hit[0], "expect_title": hit[2]})
        result["rename_focus"] = focus_after
        result["select_all"] = session.broker({
            "op": "hotkey", "vk": 0x41, "modifiers": {"ctrl": True},
            "expect_hwnd": hit[0], "expect_title": hit[2]})
        time.sleep(0.2)
        hit = find_window(f"DAMAR-S12-EDIT-{tag}", "explorer")
        result["type"] = session.broker({
            "op": "type", "text": new_base + "\n",
            "expect_hwnd": hit[0], "expect_title": hit[2]})
        # Enter commits the rename edit box; this is Explorer's save action.
        result["save"] = result["type"]
        poll_until(lambda: os.path.isfile(new) and not os.path.exists(old))
        files = sorted(os.listdir(folder))
        result["files_after"] = files
        result["old_exists"] = os.path.exists(old)
        result["new_exists"] = os.path.isfile(new)
        if os.path.isfile(new):
            final = open(new, encoding="utf-8").read()
            ev = os.path.join(app_dir, os.path.basename(new))
            shutil.copyfile(new, ev)
            result["evidence"].append(os.path.relpath(ev, out_dir).replace("\\", "/"))
            result["final"] = final
            result["after_sha256"] = sha256_file(new)
            result["ok"] = bool(result["focus"].get("ok") and result["edit"].get("ok")
                                and result["select_all"].get("ok") and result["save"].get("ok")
                                and result["new_exists"] and not result["old_exists"]
                                and final == original
                                and isinstance(result.get("rename_focus", {}).get("element"), dict)
                                and result["rename_focus"]["element"].get("type") == "Edit")
        result["before_sha256"] = sha256_bytes(original.encode("utf-8"))
        result["original"] = original
    finally:
        hit = find_window(f"DAMAR-S12-EDIT-{tag}", "explorer")
        if hit:
            close_window(session, hit[0], f"DAMAR-S12-EDIT-{tag}", "explorer")
        try:
            child.terminate()
        except Exception:
            pass
        time.sleep(0.5)
        shutil.rmtree(work, ignore_errors=True)
    return result


def first_existing(paths):
    for p in paths:
        if p and os.path.isfile(p):
            return p
    return None


def fixture_edge(out_dir, session, tag):
    app_dir = os.path.join(out_dir, "edge")
    os.makedirs(app_dir, exist_ok=True)
    work = tempfile.mkdtemp(prefix="damar-s12-edit-edge-")
    profile = os.path.join(work, "profile")
    os.makedirs(profile)
    saved_path = os.path.join(work, "saved.txt")
    received = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            html = f"""<!doctype html><html><head><meta charset=utf-8>
<title>DAMAR-S12-EDIT-{tag}</title>
<style>html,body,textarea{{margin:0;width:100%;height:100%;box-sizing:border-box;font-size:20px}}</style>
</head><body><textarea id=t autofocus placeholder="DAMAR-S12-EDIT"></textarea>
<script>
t.focus();
t.addEventListener('keydown', e => {{
  if (e.ctrlKey && e.key === 'Enter') {{
    e.preventDefault();
    fetch('/save', {{method: 'POST', body: t.value}}).then(r => r.text()).then(() => {{
      document.title = 'DAMAR-S12-EDIT-{tag} SAVED';
    }});
  }}
}});
</script></body></html>"""
            body = html.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            n = int(self.headers.get("Content-Length", "0"))
            data = self.rfile.read(n).decode("utf-8", "replace")
            received.append(data)
            with open(saved_path, "w", encoding="utf-8", newline="\n") as f:
                f.write(data)
            self.send_response(200)
            self.send_header("Content-Length", "2")
            self.end_headers()
            self.wfile.write(b"ok")

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{port}/"
    edge = first_existing([
        os.path.join(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"),
                     r"Microsoft\Edge\Application\msedge.exe"),
        os.path.join(os.environ.get("PROGRAMFILES", r"C:\Program Files"),
                     r"Microsoft\Edge\Application\msedge.exe"),
    ])
    result = {"app": "edge", "process": "msedge", "ok": False,
              "edit": None, "save": None, "evidence": [],
              "edge_exe": edge, "server_url": url}
    if not edge:
        result["error"] = "EDGE_NOT_FOUND"
        server.shutdown()
        shutil.rmtree(work, ignore_errors=True)
        return result
    marker = f"DAMAR-S12-EDGE-SAVED-{tag}"
    child = subprocess.Popen([
        edge, f"--user-data-dir={profile}", "--no-first-run",
        "--no-default-browser-check", "--disable-sync",
        "--window-size=1100,800", "--new-window", url,
    ])
    try:
        hit = wait_window(f"DAMAR-S12-EDIT-{tag}", "msedge")
        if not hit:
            result["error"] = "WINDOW_NOT_FOUND"
            return result
        hwnd, pid, title = hit
        result["window"] = {"hwnd": hwnd, "pid": pid, "title": title}
        focus = session.broker({"op": "focus", "hwnd": hwnd})
        result["focus"] = focus
        rect = focus.get("foreground", {}).get("rect") or [0, 0, 1100, 800]
        time.sleep(1.5)
        hit = find_window(f"DAMAR-S12-EDIT-{tag}", "msedge")
        cx, cy = (rect[0] + rect[2]) // 2, (rect[1] + rect[3]) // 2
        result["edit"] = session.broker({
            "op": "mouse", "action": "click", "x": cx, "y": cy,
            "expect_hwnd": hit[0], "expect_title": hit[2]})
        time.sleep(0.5)
        hit = find_window(f"DAMAR-S12-EDIT-{tag}", "msedge")
        result["type"] = session.broker({
            "op": "type", "text": marker,
            "expect_hwnd": hit[0], "expect_title": hit[2]})
        time.sleep(0.5)
        hit = find_window(f"DAMAR-S12-EDIT-{tag}", "msedge")
        result["save"] = session.broker({
            "op": "hotkey", "vk": 0x0D, "modifiers": {"ctrl": True},
            "expect_hwnd": hit[0], "expect_title": hit[2]})
        poll_until(lambda: os.path.isfile(saved_path)
                   and open(saved_path, encoding="utf-8").read() == marker)
        result["received"] = received
        result["new_exists"] = os.path.isfile(saved_path)
        if result["new_exists"]:
            final = open(saved_path, encoding="utf-8").read()
            ev = os.path.join(app_dir, "saved.txt")
            shutil.copyfile(saved_path, ev)
            result["evidence"].append(os.path.relpath(ev, out_dir).replace("\\", "/"))
            result["final"] = final
            result["after_sha256"] = sha256_file(saved_path)
            result["ok"] = bool(result["focus"].get("ok") and result["edit"].get("ok")
                                and result["save"].get("ok")
                                and final == marker and received == [marker])
    finally:
        try:
            child.terminate()
        except Exception:
            pass
        time.sleep(0.5)
        hit = find_window(f"DAMAR-S12-EDIT-{tag}", "msedge")
        if hit:
            close_window(session, hit[0], f"DAMAR-S12-EDIT-{tag}", "msedge")
        ps = ("Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | "
              "Where-Object { $_.CommandLine -and $_.CommandLine.Contains('"
              + profile.replace("'", "''") + "') } | ForEach-Object { "
              "Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }")
        subprocess.run(["powershell", "-NoProfile", "-Command", ps],
                       capture_output=True, timeout=30)
        server.shutdown()
        time.sleep(0.5)
        shutil.rmtree(work, ignore_errors=True)
    return result


FIXTURES = {
    "notepad": fixture_notepad,
    "paint": fixture_paint,
    "mspaint": fixture_paint,
    "explorer": fixture_explorer,
    "edge": fixture_edge,
}


def main():
    ap = argparse.ArgumentParser(description="S12 real edit/save acceptance for Windows apps")
    ap.add_argument("--out", default=os.path.join(REPO, "artifacts", "s12-edit-save"))
    ap.add_argument("--apps", default="notepad,paint,explorer,edge")
    args = ap.parse_args()

    out_dir = os.path.abspath(args.out)
    os.makedirs(out_dir, exist_ok=True)
    tag = uuid.uuid4().hex[:8]
    tmp = tempfile.mkdtemp(prefix="damar-s12-edit-")
    uia_helper, uia_status = compile_uia_helper(tmp)
    session = Session(uia_helper)

    desktop = {}
    hello = session.broker({"op": "hello"})
    if hello.get("ok"):
        desktop = {"session": hello.get("session"), "station": hello.get("station"),
                   "inputDesktop": hello.get("inputDesktop"),
                   "desktop": hello.get("desktop"), "screen": hello.get("screen")}
    requested = [a.strip().lower() for a in args.apps.split(",") if a.strip()]
    apps = []
    for name in requested:
        fn = FIXTURES.get(name)
        if not fn:
            apps.append({"app": name, "ok": False, "error": "UNKNOWN_APP"})
            continue
        try:
            apps.append(fn(out_dir, session, tag))
        except Exception as e:
            apps.append({"app": name, "ok": False,
                          "error": f"{type(e).__name__}: {e}"})
    report = {
        "schema": 1,
        "kind": "s12-edit-save",
        "os": "windows",
        "platform": platform.platform(),
        "python": sys.version.split()[0],
        "started_tag": tag,
        "desktop": desktop,
        "broker": os.path.relpath(BROKER, REPO).replace("\\", "/"),
        "uia_helper": {"status": uia_status,
                        "sha256": sha256_file(uia_helper) if uia_helper else None},
        "requested": requested,
        "results": apps,
        "ok": bool(apps) and all(a.get("ok") is True for a in apps),
    }
    with open(os.path.join(out_dir, "report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)
        f.write("\n")
    with open(os.path.join(out_dir, "broker-log.jsonl"), "w", encoding="utf-8") as f:
        for entry in session.log:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    print(json.dumps({"ok": report["ok"],
                       "apps": [{k: a.get(k) for k in ("app", "ok", "error")}
                                for a in apps]}, ensure_ascii=False))
    shutil.rmtree(tmp, ignore_errors=True)
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
