#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
function walk(dir, out = []) {
  let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name === "node_modules" || e.name === ".git" || e.name === "target") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.isFile()) out.push(p);
  }
  return out;
}
function rel(p) { return path.relative(root, p).split(path.sep).join("/"); }
function git(args) { try { return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 }).split("\0").filter(Boolean); } catch { return []; } }
const srcJs = walk(path.join(root, "src")).filter((p) => p.endsWith(".js"));
const snapJs = walk(path.join(root, "apps/desktop/core-snapshot/src")).filter((p) => p.endsWith(".js"));
const srcSet = new Set(srcJs.map((p) => path.relative(path.join(root, "src"), p)));
const snapSet = new Set(snapJs.map((p) => path.relative(path.join(root, "apps/desktop/core-snapshot/src"), p)));
const report = {
  sourceOfTruth: "root src/ (apps/desktop/core-snapshot is a stale ignored artifact, not source)",
  branch: (() => { try { return execFileSync("git", ["branch", "--show-current"], { cwd: root, encoding: "utf8" }).trim(); } catch { return null; } })(),
  trackedFiles: git(["ls-files", "-z"]).length,
  untrackedFiles: git(["ls-files", "--others", "--exclude-standard", "-z"]).length,
  srcJs: srcJs.length,
  snapshotSrcJs: snapJs.length,
  rootOnlyJs: [...srcSet].filter((x) => !snapSet.has(x)).length,
  snapshotOnlyJs: [...snapSet].filter((x) => !srcSet.has(x)).length,
  testFiles: walk(path.join(root, "tests")).filter((p) => /\.test\.(js|cjs)$/.test(p)).length,
  safetyTestFiles: walk(path.join(root, "tests/safety")).filter((p) => p.endsWith(".test.js")).length,
  nodeModulesPresent: fs.existsSync(path.join(root, "node_modules")),
  envPresentNotTracked: fs.existsSync(path.join(root, ".env")) && !git(["ls-files", "-z", "--", ".env"]).length,
  largestSrcJs: srcJs.map((p) => ({ file: rel(p), bytes: fs.statSync(p).size })).sort((a, b) => b.bytes - a.bytes).slice(0, 10),
};
console.log(JSON.stringify(report, null, 2));
