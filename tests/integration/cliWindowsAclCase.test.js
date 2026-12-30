"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { hardenSecretPath, verifySecretPath } = require("../../src/cli/localIpc");

test("Windows secret ACL accepts case variants of the same account but rejects a foreign ACE", { skip: process.platform !== "win32" }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-cli-acl-case-"));
    const target = path.join(dir, "probe.token");
    const originalDomain = process.env.USERDOMAIN;
    const originalName = process.env.USERNAME;
    try {
        fs.writeFileSync(target, "synthetic-acl-test");
        hardenSecretPath(target);
        for (const transform of [(s) => s.toLowerCase(), (s) => s.toUpperCase()]) {
            if (originalDomain) process.env.USERDOMAIN = transform(originalDomain);
            if (originalName) process.env.USERNAME = transform(originalName);
            assert.equal(verifySecretPath(target).platform, "win32");
        }
        execFileSync("icacls", [target, "/grant", "*S-1-1-0:(R)"], { windowsHide: true });
        assert.throws(() => verifySecretPath(target), { code: "TRANSPORT_ACL_UNSAFE" });
    } finally {
        if (originalDomain === undefined) delete process.env.USERDOMAIN;
        else process.env.USERDOMAIN = originalDomain;
        if (originalName === undefined) delete process.env.USERNAME;
        else process.env.USERNAME = originalName;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
