"use strict";

/**
 * W5-CLI REAL CONNECTED CLI — RAW ADVERSARIAL PEER.
 *
 * Speaks the local IPC protocol BY HAND so the adversarial controls can do
 * what the shipping CLI never does: present a wrong secret, claim a foreign
 * identity, use another client's handle, send malformed or oversized frames,
 * or hammer the minting path.  It is a test instrument only; it holds no
 * Damar authority and every request it completes still faces the canonical
 * bridge, Manager and Authority Gate.
 */

const fs = require("node:fs");
const net = require("node:net");

const { discoveryPath, encodeFrame, newNonce } = require("../../src/cli/localIpc");

function openRawPeer(stateDir, { token = undefined, clientId = null, clientNonce = null } = {}) {
    const record = JSON.parse(fs.readFileSync(discoveryPath(stateDir), "utf8"));
    const channelSecret = token === undefined ? fs.readFileSync(record.tokenFile, "utf8").trim() : token;
    const socket = net.connect(record.endpoint);
    const frames = [];
    const waiters = [];
    let buffer = Buffer.alloc(0);
    let closed = false;

    socket.on("data", (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        let index;
        while ((index = buffer.indexOf(0x0a)) !== -1) {
            const line = buffer.subarray(0, index);
            buffer = buffer.subarray(index + 1);
            if (line.length === 0) continue;
            let frame;
            try { frame = JSON.parse(line.toString("utf8")); } catch { frame = { __unparsed: line.toString("utf8").slice(0, 200) }; }
            // Deliver to a waiting reader, or queue for the next read — never both.
            if (waiters.length > 0) waiters.shift().resolve(frame);
            else frames.push(frame);
        }
    });
    socket.on("close", () => {
        closed = true;
        while (waiters.length > 0) waiters.shift().reject(new Error("peer closed"));
    });
    socket.on("error", () => { /* observed through close */ });

    function next(timeoutMs = 5_000) {
        if (frames.length > 0) return Promise.resolve(frames.shift());
        if (closed) return Promise.reject(new Error("peer closed"));
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("raw peer timed out")), timeoutMs);
            waiters.push({ resolve: (f) => { clearTimeout(timer); resolve(f); }, reject: (e) => { clearTimeout(timer); reject(e); } });
        });
    }

    async function ready() {
        if (socket.readyState === "open") return;
        await new Promise((resolve, reject) => {
            socket.once("connect", resolve);
            socket.once("error", reject);
        });
    }

    function send(frame) {
        socket.write(encodeFrame(frame));
    }

    function sendRaw(data) {
        socket.write(data);
    }

    /** Complete (or fail) the handshake. Resolves to the welcome frame or null. */
    async function handshake({ secret = channelSecret, identity = clientId ?? newNonce(), nonce = clientNonce ?? newNonce() } = {}) {
        await ready();
        send({ v: 1, t: "hello", token: secret, cnonce: nonce, clientId: identity });
        const frame = await next();
        return frame.t === "welcome" ? frame : null;
    }

    return Object.freeze({
        endpoint: record.endpoint,
        socket,
        frames,
        ready,
        send,
        sendRaw,
        next,
        handshake,
        close: () => { try { socket.destroy(); } catch { /* best effort */ } }
    });
}

module.exports = Object.freeze({ openRawPeer });
