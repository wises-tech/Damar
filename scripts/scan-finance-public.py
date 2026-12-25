#!/usr/bin/env python3
"""Pre-push guard: public Damar must ship with an empty Finance.

Fails when a publishable file carries owner finance data: a finance store
or backup file, a real Apps Script web app URL, a sync token or its hash,
an imported transaction id, or a finance tables JSON payload. Owner data
belongs only in the local data root and private backups, never in code,
seed, fixture, screenshot, or docs. Output lists paths and finding classes
only, never the matched values.

Usage:
  python scripts/scan-finance-public.py [root] [--tracked|--staged]
Default root is the repository root (parent of scripts/). With --tracked or
--staged only git-listed files are scanned, which is the exact push set.
Without git, runtime and dependency folders are skipped.
"""
import os
import re
import subprocess
import sys

SKIP_DIRS = {
    ".git", "node_modules", "target", "data", "logs", "dist", "downloads",
    "graphify-out", "private-data", ".mata-dewa-cache", ".mata-dewa-vault",
    "__pycache__", ".claude", ".opencode", ".serena", ".sw-factory",
}
DATA_FILENAMES = re.compile(
    r"^(finance|finance-sync|finance-ledger|financialflow.*)\.(json|csv|pdf|xlsx?)$"
    r"|^finance-\d+\.json$|^finance.*backup.*\.(json|zip)$",
    re.I,
)
CONTENT_PATTERNS = [
    ("apps-script-url", re.compile(r"script\.google\.com/macros/s/[A-Za-z0-9_-]{20,}/exec")),
    ("finance-token-value", re.compile(r"DAMAR_FINANCE_TOKEN\s*[:=]\s*['\"][^'\"]{8,}['\"]")),
    ("finance-token-hash", re.compile(r"\"tokenHash\"\s*:\s*\"[0-9a-f]{32,}\"")),
    ("script-url-value", re.compile(r"\"scriptUrl\"\s*:\s*\"https://script\.google\.com/[^\"]+\"")),
    ("imported-transaction-id", re.compile(r"\bTRX-[0-9A-F]{8}\b")),
]
TEXT_EXT = {
    ".rs", ".js", ".cjs", ".mjs", ".html", ".css", ".json", ".md", ".txt",
    ".toml", ".yml", ".yaml", ".gs", ".py", ".ps1", ".sh", ".csv", ".xml",
}
# The guard itself and its documentation describe the patterns; the Apps
# Script bridge legitimately names the token property without a value.
SELF_NAMES = {"scan-finance-public.py"}


def git_files(root, mode):
    cmd = ["git", "-C", root, "ls-files"]
    if mode == "staged":
        cmd = ["git", "-C", root, "diff", "--cached", "--name-only"]
    out = subprocess.run(cmd, capture_output=True, text=True)
    if out.returncode != 0:
        return None
    return [os.path.join(root, line.strip()) for line in out.stdout.splitlines() if line.strip()]


def walk_files(root):
    for dp, dn, fn in os.walk(root):
        dn[:] = [d for d in dn if d not in SKIP_DIRS]
        for name in fn:
            yield os.path.join(dp, name)


def scan_file(path):
    findings = []
    name = os.path.basename(path)
    if DATA_FILENAMES.search(name):
        findings.append("finance-data-file")
    if name in SELF_NAMES:
        return findings
    ext = os.path.splitext(name)[1].lower()
    try:
        size = os.path.getsize(path)
    except OSError:
        return findings
    if size > 8_000_000:
        return findings
    try:
        raw = open(path, "rb").read()
    except OSError:
        return findings
    if ext in TEXT_EXT or ext == "":
        text = raw.decode("utf-8", errors="ignore")
        for label, rx in CONTENT_PATTERNS:
            if rx.search(text):
                findings.append(label)
        # A JSON payload that is itself a finance store: tables plus rows.
        if ext == ".json" and '"transactions"' in text and '"accounts"' in text \
                and '"amount"' in text and '"category"' in text:
            findings.append("finance-store-json")
    else:
        # Binaries and images: only the unambiguous secret shapes.
        text = raw.decode("latin-1", errors="ignore")
        for label, rx in CONTENT_PATTERNS[:4]:
            if rx.search(text):
                findings.append(label)
    return findings


def main(argv):
    args = [a for a in argv[1:] if not a.startswith("--")]
    mode = "tracked" if "--tracked" in argv else "staged" if "--staged" in argv else "tree"
    root = os.path.abspath(args[0]) if args else os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))
    files = git_files(root, mode) if mode in ("tracked", "staged") else None
    if files is None:
        mode = "tree"
        files = list(walk_files(root))
    bad = []
    for path in files:
        if not os.path.isfile(path):
            continue
        found = scan_file(path)
        if found:
            bad.append((os.path.relpath(path, root), sorted(set(found))))
    print(f"scan-finance-public root={root} mode={mode} files={len(files)} findings={len(bad)}")
    for rel, labels in bad:
        print(f"  FINDING {rel} :: {','.join(labels)}")
    if bad:
        print("FAIL: owner finance data must stay in the local data root, not the public tree.")
        return 1
    print("OK: no owner finance data in the publishable set. Finance ships empty.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
