#!/usr/bin/env node
// Runtime-only public gate: the published tree ships no unit-test suites,
// prototypes, or owner data, so `npm test` runs exactly what a fresh clone
// can honestly verify:
//   1. syntax of every tracked JS/CJS/MJS and Python file,
//   2. Presence voice capture and dispatch checks (synthetic, no microphone),
//   3. Finance ships empty (no owner finance data in the tracked set),
//   4. Rust workspace tests (serial: several tests mutate process env).
// CI pins the MSVC toolchain through DAMAR_CARGO_TOOLCHAIN; locally the
// default host toolchain is used.
"use strict";
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
function run(label, exe, args) {
    console.log(`\n== ${label} ==`);
    const r = spawnSync(exe, args, { cwd: root, stdio: "inherit", shell: false });
    if (r.error) {
        console.error(`${label}: could not start ${exe}: ${r.error.message}`);
        process.exit(1);
    }
    if (r.status !== 0) {
        console.error(`${label}: failed with exit code ${r.status}`);
        process.exit(r.status || 1);
    }
}

run("check-syntax", process.execPath, [path.join(__dirname, "check-syntax.js")]);
run("check-presence-voice", process.execPath, ["--test", path.join(__dirname, "check-presence-voice.cjs")]);

const pyCandidates = process.platform === "win32"
    ? [["python", []], ["py", ["-3"]], ["python3", []]]
    : [["python3", []], ["python", []]];
let py = null;
for (const [exe, pre] of pyCandidates) {
    const probe = spawnSync(exe, [...pre, "--version"], { cwd: root, stdio: "ignore" });
    if (!probe.error && probe.status === 0) { py = [exe, pre]; break; }
}
if (!py) {
    console.error("scan-finance: Python 3 not found");
    process.exit(1);
}
run("scan-finance-public", py[0],
    [...py[1], path.join(__dirname, "scan-finance-public.py"), "--tracked"]);

const cargoArgs = [];
let toolchain = process.env.DAMAR_CARGO_TOOLCHAIN || "";
if (!toolchain && process.platform === "win32") {
    // The GNU host toolchain needs dlltool.exe, which a plain Windows
    // install does not have; CI and release builds use MSVC. Default
    // to it when installed so `npm test` is a real gate locally too.
    const probe = spawnSync("rustup", ["toolchain", "list"], { cwd: root, encoding: "utf8" });
    if (!probe.error && /stable-x86_64-pc-windows-msvc/.test(probe.stdout || "")) {
        toolchain = "stable-x86_64-pc-windows-msvc";
    }
}
if (toolchain) {
    cargoArgs.push(`+${toolchain}`);
}
cargoArgs.push("test", "--manifest-path", path.join("rust", "Cargo.toml"),
    "--workspace", "--", "--test-threads=1");
run("cargo test (Rust workspace)", "cargo", cargoArgs);

console.log("\nruntime tests OK: check-syntax, presence voice, finance scan, cargo test.");
