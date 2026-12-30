"use strict";

/**
 * UIX-W5 RI INDEPENDENT WITNESS (R12B).
 *
 * TRUST BOUNDARY (read this before changing anything here):
 *
 *   - This file is the INDEPENDENT WITNESS. It re-derives every protected
 *     measurement from PRIMARY INPUTS in its own process: its own child
 *     processes for parse/load, its own dpHarness setup and production boot,
 *     its own HTTP probes, its own SSE cycles, its own git diffs, its own
 *     module-graph capability resolution, and its own static scan of the
 *     ENGINE SOURCE TEXT.
 *   - This file does NOT import the engine (scripts/validate-uix-w5-ri-engine.js),
 *     does NOT import the supervisor (scripts/validate-uix-w5-ri.js), does
 *     NOT consume any engine-created record, journal, summary or report, and
 *     shares no mutable state with the engine. The engine and the witness are
 *     separate processes launched sequentially by the supervisor, each through
 *     its own IPC channel.
 *   - This file cannot publish the authoritative final report, cannot print
 *     the authoritative verdict, and cannot determine the process exit status
 *     the caller observes. It emits its observations to the supervisor and
 *     nothing else. The supervisor compares these observations against the
 *     engine's observations metric by metric and fails closed on ANY
 *     divergence.
 *   - The static analysis primitives below (capability table, module graph,
 *     laundering scanner, facade/router inspectors) are WITNESS-OWNED copies
 *     with witness-prefixed identifiers. They are deliberately duplicated
 *     rather than shared: a shared module would be a common-mode failure
 *     point, which is exactly the defect this witness exists to close.
 *   - The meta-metrics (transitivelyHardcodedObservedFields,
 *     unmeasuredSummaryFields, provenanceRecordsWithoutAssertion,
 *     reportFieldsWithoutProvenance) are re-derived from the ENGINE SOURCE
 *     TEXT as a primary input, not from any engine-produced artifact.
 */

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync, execSync } = require("node:child_process");

const root = process.cwd();

/* ==== WITNESS-OWNED STATIC ANALYSIS PRIMITIVES ==== */
const SIBLING_LITERAL_WINDOW = 320;

const WITNESS_CAPABILITIES = {
    AUTHORITY_DECISION: {
        keys: /^(?:decision|verdict|outcome|allowed|authorized|permitted|granted)$/,
        // Authority verdicts are drawn from an allow/deny vocabulary, written
        // either as literals ('ALLOW') or through a named reason table
        // (EVAL_REASONS.CAP_REVOKED). Accepting SCREAMING_SNAKE identifiers
        // keeps this general to vocabulary the validator has never seen.
        hasTokens: (t) => {
            const ids = t.match(/[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+/g) || [];
            if (ids.some(id => /ALLOW|DENY|GRANT|REVOK|AUTHORIZ|AUTHZ|REFUS|REJECT|BLOCK|PERMIT|EXPIRE|CONFIRMATION_REQUIRED|RESTRICTION_FAILED|NOT_FOUND|GENERATION_STALE|INACTIVE|MISMATCH|EXHAUSTED|MALFORMED|UNAUTHOR/.test(id))) return true;
            return /["'](?:[^"']*)(?:ALLOW|DENY|GRANT|REVOK|AUTHORIZ|REFUS|REJECT|BLOCK|PERMIT|EXPIRE)/.test(t);
        },
        primitiveModules: ["src/authority/evaluate.js"],
    },
    APPROVAL_STATE: {
        keys: /^(?:decision|state|verdict|outcome|status)$/,
        // Approval ownership is a HUMAN-APPROVAL lifecycle: it transitions
        // an approval through PENDING into a terminal decision and persists it.
        hasTokens: (t) => ((/(?:\b|[."'])(?:PENDING|APPROVED|DENIED|EXPIRED|STALE|CANCELLED|SUPERSEDED)\b/.test(t)) ||
                             (/\bSTATES?\.[A-Z_]+\b/.test(t))) &&
                             /\b(?:APPROVAL|APPROV|approvalId|approval_id)\w*/.test(t),
        domainVocabulary: (t) => !witIsPresentationLayer(t),
        primitiveModules: ["src/approval/domain.js"],
    },
    NOTIFICATION_STATE: {
        keys: /^(?:decision|state|status)$/,
        // Notification ownership is a NOTIFICATION delivery lifecycle.
        hasTokens: (t) => /(?:\b|[.\"'])(?:PENDING|SENT|DELIVERED|DISMISSED|SUPPRESSED|CONFLICT|EXISTING|STALE|CREATED|DEDUP|DEDUPLICATED)\b/.test(t) &&
                             /\b(?:NOTIFICATION|Notification|notificationId|notification_id|dismiss)\w*/.test(t),
        domainVocabulary: (t) => !witIsPresentationLayer(t),
        primitiveModules: ["src/notification/store.js"],
    },
    NOTIFICATION_POLICY: {
        // A notification policy is an ORDERED attention-level table plus a
        // classifier that RETURNS one of its members and ranks them.
        keys: /^(?:level|severity|priority|salience|tier)$/,
        returnsLevel: true,
        hasTokens: (t) => /(?:NONE|AMBIENT|INTERRUPTIVE)/.test(t) &&
                             /\b(?:LEVEL|LEVELS|SEVERITY_FLOOR|ORDER|ORDERINGS)\b/.test(t) &&
                             /(?:\.\s*(?:includes|indexOf)\s*\(|\brank\s*\(|\bORDER\s*\.\s*indexOf)/.test(t),
        primitiveModules: ["src/notification/policy.js"],
    },
    CONVERSATION_STATE: {
        keys: /^(?:turns|messages|entries)$/,
        retainedLedger: /\b(?:turns|conversationTurns|chatTurns)\b/,
        // Ownership = appending a TURN RECORD (role+content) to a retained
        // ledger. Receiving messages or touching SQL is not ownership.
        hasTokens: (t) => {
            const append = /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\.\s*(?:push|unshift|splice)\s*\(\s*\{[^{}]*\brole\b[^{}]*\}/.exec(t) ||
                       /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\.\s*(?:push|unshift|splice)\s*\(\s*\{[^{}]*\bcontent\b[^{}]*\brole\b[^{}]*\}/.exec(t);
            const ledger = append ? (append[1] || append[2]) : null;
            if (!ledger) return false;
            return new RegExp("(?:const|let|var)\\s+(?:this\\.)?" + ledger + "\\b|\\bthis\\." + ledger + "\\b").test(t);
        },
        primitiveModules: ["src/channels/sessionStore.js"],
    },
    MISSION_STATE: {
        // A mission owner CONSTRUCTS mission records carrying a mission
        // lifecycle state and persists them.
        keys: /^(?:mission|missionId|missionState|state|status)$/,
        retainedLedger: /\bmission(?:s|Id|State)?\b/,
        hasTokens: (t) => /\bmissionId\b/.test(t) &&
                             /(?:putKv|setKv|addToIndex|saveKv|\.set\s*\(|\.put\s*\()/.test(t) &&
                             /\bstate\s*:/.test(t) &&
                             /(?:Object\.assign\(\s*\{\}\s*,\s*\w+\s*,\s*\{\s*state:|\bstate\s*=\s*)/.test(t),
        primitiveModules: ["src/cognition/mission/mission.js"],
    },
};

function witStripComments(src) {
    let out = "", i = 0;
    while (i < src.length) {
        const c = src[i], n = src[i + 1];
        if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
        if (c === "/" && n === "*") { i += 2; while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++; i += 2; continue; }
        if (c === '"' || c === "'" || c === "`") {
            const q = c; i++;
            while (i < src.length && src[i] !== q) { if (src[i] === "\\") i++; i++; }
            i++; continue;
        }
        out += c; i++;
    }
    return out;
}

function witStripCommentsKeepStrings(src) {
    let out = "", i = 0;
    while (i < src.length) {
        const c = src[i], n = src[i + 1];
        if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
        if (c === "/" && n === "*") { i += 2; while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++; i += 2; continue; }
        out += c; i++;
    }
    return out;
}

function witBalanced(src, start) {
    const open = src[start], close = open === "{" ? "}" : open === "(" ? ")" : "]";
    let depth = 0;
    for (let i = start; i < src.length; i++) {
        const c = src[i];
        if (c === '"' || c === "'" || c === "`") { const q = c; i++; while (i < src.length && src[i] !== q) { if (src[i] === "\\") i++; i++; } continue; }
        if (c === open) depth++;
        else if (c === close) { depth--; if (depth === 0) return src.slice(start, i + 1); }
    }
    return "";
}

function witObjectKeys(obj) {
    const keys = [];
    let depth = 0;
    let i = 1;
    const isIdStart = (c) => /[A-Za-z_$]/.test(c);
    const isId = (c) => /[A-Za-z0-9_$]/.test(c);
    const skipWs = (k) => { while (k < obj.length && /\s/.test(obj[k])) k++; return k; };
    while (i < obj.length) {
        const c = obj[i];
        // Track nesting so nested keys never leak into the outer list.
        if (c === "{" || c === "(" || c === "[") { depth++; i++; continue; }
        if (c === "}" || c === ")" || c === "]") { if (depth === 0) break; depth--; i++; continue; }
        if (depth > 0) { i++; continue; }
        i = skipWs(i);
        if (i >= obj.length) break;
        const ch = obj[i];
        if (ch === ",") { i++; continue; }
        if (ch === "}" || ch === ")" || ch === "]") break;
        if (ch === '"' || ch === "'") {
            const q = ch; let j = i + 1, name = "";
            while (j < obj.length && obj[j] !== q) name += obj[j++];
            const after = skipWs(j + 1);
            if (obj[after] === ":") keys.push(name);
            // Skip past the value so its contents are not scanned at depth 0.
            i = witSkipValue(obj, after + 1);
            continue;
        }
        if (!isIdStart(ch)) { i++; continue; }
        let j = i, name = "";
        while (j < obj.length && isId(obj[j])) name += obj[j++];
        const after = skipWs(j);
        // property if 'key: value' or shorthand 'key' before ',' or '}'
        if (obj[after] === ":" || obj[after] === "," || obj[after] === "}") keys.push(name);
        i = (obj[after] === ":") ? witSkipValue(obj, after + 1) : j;
    }
    return keys;
}

function witSkipValue(obj, from) {
    let i = from, depth = 0;
    while (i < obj.length) {
        const c = obj[i];
        if (c === "{" || c === "(" || c === "[") { depth++; i++; continue; }
        if (c === "}" || c === ")" || c === "]") {
            if (depth === 0) return i;
            depth--; i++; continue;
        }
        if (c === "," && depth === 0) return i;
        i++;
    }
    return i;
}

function witIsPresentationLayer(t) {
    return /\b(?:innerHTML|textContent|createElement|appendChild|addEventListener|document\.|window\.)\b/.test(t);
}

function witAliasTarget(mod, exportName) {
    const objA = /module\.exports\s*=\s*\{/.exec(mod.raw);
    if (!objA) return null;
    const obj = witBalanced(mod.raw, mod.raw.indexOf("{", objA.index));
    const re = new RegExp("(?:^|[,\\s{])" + exportName + "\\s*:\\s*([A-Za-z0-9_$]+)");
    const m = re.exec(obj);
    if (m && m[1] !== exportName) return m[1];
    // shorthand: `module.exports = { name }` where `const name = other`
    const sh = new RegExp("(?:^|[,\\s{])" + exportName + "\\s*(?=[,}])").exec(obj);
    if (sh) {
        const bind = new RegExp("(?:const|let|var)\\s+" + exportName + "\\s*=\\s*([A-Za-z0-9_$]+)\\s*;").exec(mod.code);
        if (bind && bind[1] !== exportName) return bind[1];
    }
    return null;
}

function witClassMethodBodies(code) {
    const out = [];
    const clsRe = /class\s+([A-Za-z0-9_$]+)/g;
    let cm;
    while ((cm = clsRe.exec(code))) {
        let i = code.indexOf("{", cm.index);
        let depth = 0;
        for (; i < code.length; i++) { if (code[i] === "{") depth++; else if (code[i] === "}") { depth--; if (!depth) break; } }
        const body = code.slice(cm.index, i + 1);
        const methRe = /\n\s{2,}(?:static\s+)?(?:async\s+)?(?:get\s+|set\s+)?([A-Za-z0-9_$]+)\s*\(/g;
        let mm;
        while ((mm = methRe.exec(body))) {
            // (structure only; verbatim pairing handled by the caller)
            const paren = body.indexOf("(", mm.index + mm[0].length - 1);
            let pd = 0, pe = paren;
            for (; pe < body.length; pe++) { if (body[pe] === "(") pd++; else if (body[pe] === ")") { pd--; if (!pd) break; } }
            const brace = body.indexOf("{", pe);
            if (brace === -1) continue;
            let d = 0, k = brace;
            for (; k < body.length; k++) { if (body[k] === "{") d++; else if (body[k] === "}") { d--; if (!d) break; } }
            out.push({ name: mm[1], src: body.slice(mm.index, k + 1) });
        }
    }
    return out;
}

function witAnyClassMethodBodyWithVerbatim(structCode, verbCode, methodName, predicate) {
    const a = witClassMethodBodies(structCode);
    const b = witClassMethodBodies(verbCode);
    // Pair by method NAME: the two views may expose different method counts.
    const byName = new Map();
    for (const m of b) if (!byName.has(m.name)) byName.set(m.name, m.src);
    for (const m of a) {
        if (methodName && m.name !== methodName) continue;
        if (predicate(m.src, byName.get(m.name) || m.src)) return m.src;
    }
    return null;
}

function witFunctionBody(code, name) {
    const findBraceAfterParams = (from) => {
        let i = from;
        // skip the parameter list, which may contain defaults with braces
        while (i < code.length && code[i] !== "{" && code[i] !== ";" && code[i] !== "\n" + "\n") i++;
        return i < code.length && code[i] === "{" ? i : -1;
    };
    const decl = new RegExp(`(?:^|[\\n;{}])\\s*(?:async\\s+)?function\\s*\\*?\\s+${name}\\s*\\(`).exec(code);
    if (decl) {
        // Walk from the opening paren to its match, then take the following brace.
        let p = code.indexOf("(", decl.index);
        let depth = 0;
        for (let i = p; i < code.length; i++) {
            if (code[i] === "(") depth++;
            else if (code[i] === ")") { depth--; if (depth === 0) { p = i; break; } }
        }
        const brace = code.indexOf("{", p);
        if (brace !== -1) {
            let d = 0, i = brace;
            for (; i < code.length; i++) { if (code[i] === "{") d++; else if (code[i] === "}") { d--; if (!d) break; } }
            return code.slice(decl.index, i + 1);
        }
    }
    const arrow = new RegExp(`(?:^|[\\n;{}])\\s*(?:const|let|var)\\s+${name}\\s*=\\s*(?:async\\s*)?(?:\\([^)]*\\)|[A-Za-z0-9_$]+)\\s*=>`).exec(code);
    if (arrow) {
        const brace = code.indexOf("{", arrow.index + arrow[0].length - 1);
        if (brace !== -1) {
            let d = 0, i = brace;
            for (; i < code.length; i++) { if (code[i] === "{") d++; else if (code[i] === "}") { d--; if (!d) break; } }
            return code.slice(arrow.index, i + 1);
        }
    }
    return null;
}

function witIsPrimitiveModule(mods, rel, cap) {
    for (const p of cap.primitiveModules) if (p === rel) return true;
    return false;
}

function witDelegatesToPrimitive(mods, rel, cap, depth = 0) {
    if (depth > 6) return false;
    const mod = mods.get(rel);
    if (!mod) return false;
    for (const dep of mod.requires) {
        if (witIsPrimitiveModule(mods, dep, cap)) return true;
        if (witDelegatesToPrimitive(mods, dep, cap, depth + 1)) return true;
    }
    return false;
}

function witBuildGraph(root, files) {
    const set = new Set(files);
    const mods = new Map();
    for (const rel of files) {
        const raw = fs.readFileSync(path.resolve(root, rel), "utf8");
        const code = witStripComments(raw);
        const codeWithStrings = witStripCommentsKeepStrings(raw);
        const resolve = (spec) => {
            const base = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
            for (const cand of [base, base + ".js", path.posix.join(base, "index.js")]) if (set.has(cand)) return cand;
            return null;
        };
        const requires = new Set();
        for (const m of raw.matchAll(/require\(\s*"((?:\.\.?\/)[^"]*)"\s*\)/g)) { const t = resolve(m[1]); if (t) requires.add(t); }

        const exportsMap = new Map();   // exportName -> kind
        // A capability can be exposed through a GETTER on any object that the
        // module exports, e.g.
        //   const box = {}; Object.defineProperty(box, "grant", { get(){...} });
        //   module.exports = box;
        // The member name and the getter body are evidence even when the object
        // name carries no capability terminology.
        for (const m of raw.matchAll(/Object\.defineProperty\(\s*[A-Za-z0-9_$]+\s*,\s*["']([^"']*)["']\s*,\s*\{/g)) {
            const desc = witBalanced(raw, raw.indexOf("{", m.index + m[0].length - 1));
            if (/\bget\s*[:(]/.test(desc)) exportsMap.set(m[1], "getter");
        }
        const reexports = [];           // {name, target}
        const objA = /module\.exports\s*=\s*\{/.exec(code);
        if (objA) {
            const obj = witBalanced(code, code.indexOf("{", objA.index));
            for (const k of witObjectKeys(obj)) exportsMap.set(k, "object-key");
            const moRaw = /module\.exports\s*=\s*\{/.exec(raw);
            const rawObj = moRaw ? witBalanced(raw, raw.indexOf("{", moRaw.index)) : "";
            for (const sp of rawObj.matchAll(/\.\.\.\s*require\(\s*["']([^"']*)["']\s*\)/g)) { const t = resolve(sp[1]); if (t) reexports.push({ name: "*", target: t }); }
            for (const sp of obj.matchAll(/([A-Za-z0-9_$]+)\s*:\s*require\(\s*["']([^"']*)["']\s*\)/g)) { const t = resolve(sp[2]); if (t) reexports.push({ name: sp[1], target: t }); }
        }
        const whole = /module\.exports\s*=\s*require\(\s*["']([^"']*)["']\s*\)/.exec(code);
        if (whole) { const t = resolve(whole[1]); if (t) reexports.push({ name: "*", target: t }); }
        for (const m of code.matchAll(/(?:^|[^.\w])(?:module\.)?exports\.([A-Za-z0-9_$]+)\s*=/g)) exportsMap.set(m[1], "direct");
        for (const m of raw.matchAll(/Object\.defineProperty\(\s*(?:module\.)?exports\s*,\s*["']([^"']*)["']\s*,\s*\{/g)) {
            const obj = witBalanced(code, code.indexOf("{", m.index + m[0].length - 1));
            exportsMap.set(m[1], /\bget\s*[:(]/.test(obj) ? "getter" : "direct");
        }

        mods.set(rel, { file: rel, code, codeWithStrings, raw, exportsMap, reexports, requires });
    }
    return mods;
}

function witExportedCapabilityBuilder(mod, cap) {
    const shapesIn = (src, verbatim) => {
        const verb = verbatim || src;
        const lits = [];
        for (const m of src.matchAll(/=\s*\{/g)) lits.push(witBalanced(src, m.index + 1));
        for (const m of src.matchAll(/return\s*\{/g)) lits.push(witBalanced(src, m.index + m[0].length - 1));
        for (const m of src.matchAll(/=>\s*\{/g)) lits.push(witBalanced(src, m.index + m[0].length - 1));
        const verbLits = [];
        const verbOffsets = [];
        for (const m of verb.matchAll(/=\s*\{/g)) { verbLits.push(witBalanced(verb, m.index + 1)); verbOffsets.push(m.index + 1); }
        for (const m of verb.matchAll(/return\s*\{/g)) { verbLits.push(witBalanced(verb, m.index + m[0].length - 1)); verbOffsets.push(m.index + m[0].length - 1); }
        for (const m of verb.matchAll(/=>\s*\{/g)) { verbLits.push(witBalanced(verb, m.index + m[0].length - 1)); verbOffsets.push(m.index + m[0].length - 1); }
        for (let i = 0; i < lits.length; i++) {
            const lit = lits[i];
            if (!witObjectKeys(lit).some(k => cap.keys.test(k))) continue;
            const paired = verbLits[i] !== undefined ? verbLits[i] : lit;
            if (cap.hasTokens(paired)) return true;
        }
        // The state vocabulary may be produced by an EXPRESSION that spans a
        // nested literal, so the keyed literal's own verbatim text may be
        // truncated. Accept only when the keyed literal's verbatim counterpart
        // exists and the capability's own vocabulary appears within it OR within
        // the immediately enclosing expression.
        if (cap.domainVocabulary) {
            for (let i = 0; i < lits.length; i++) {
                if (!witObjectKeys(lits[i]).some(k => cap.keys.test(k))) continue;
                const paired = verbLits[i];
                if (paired !== undefined && cap.hasTokens(paired)) return true;
                // A record construction can span sibling literals: the keyed
                // literal reads a value whose vocabulary lives in the literal
                // that produced it. Accept an ADJACENT sibling — one written as
                // part of the same record — and nothing further away, which is
                // how a consumer that merely mentions the vocabulary is
                // distinguished from an owner that builds the record.
                const at = verbOffsets[i];
                if (verbOffsets.some((o, k) => k !== i && Math.abs(o - at) <= SIBLING_LITERAL_WINDOW &&
                    cap.hasTokens(verbLits[k]))) return true;
            }
        }
        // Classifier form: the exported function RETURNS a value drawn from an
        // ordered capability table (`return LEVEL.INTERRUPTIVE`).
        if (cap.returnsLevel && /\breturn\s+[A-Z_]{2,}\.[A-Z_]+\s*;/.test(src) &&
            cap.hasTokens(verb) && /\b(?:level|severity|priority|salience|tier)\b/i.test(verb)) return true;
        // Ledger form: the module retains and mutates a capability collection.
        if (cap.retainedLedger && cap.retainedLedger.test(src) &&
            cap.hasTokens(verb) && cap.retainedLedger.test(verb)) return true;
        // Assignment form: <expr>.<capabilityKey> = <vocabulary value>
        const keyAlternation = cap.keys.source
            .replace(/^\^/, "").replace(/\$/, "")
            .replace(/^\(\?:/, "(").replace(/^\(/, "").replace(/\)$/, "");
        const assign = new RegExp("\\.(?:" + keyAlternation + ")\\s*=(?!=)\\s*([^;\\n]+)", "g");
        const assignVerb = new RegExp("\\.(?:" + keyAlternation + ")\\s*=(?!=)\\s*([^;\\n]+)", "g");
        for (const m of (verb || src).matchAll(assignVerb)) {
            if (cap.hasTokens(m[1])) return true;
        }
        return false;
    };

    const ledgerOwns = (src) => !!(cap.retainedLedger && cap.retainedLedger.test(src) && cap.hasTokens(src));

    const visit = (body, seen, verbatim) => shapesIn(body, verbatim) || ledgerOwns(body);

    for (const [name, kind] of mod.exportsMap) {
        // An ALIASED export ({ handle } where `const handle = impl`) must be
        // resolved to its underlying definition before capability evaluation.
        const alias = witAliasTarget(mod, name);
        const resolved = alias || name;
        const body = kind === "getter" ? mod.code : witFunctionBody(mod.code, resolved);
        const bodyStr = kind === "getter" ? mod.codeWithStrings : witFunctionBody(mod.codeWithStrings, resolved);
        const inDomain = !cap.domainVocabulary || cap.domainVocabulary(bodyStr || "");
        if (body && inDomain && visit(body, new Set(), bodyStr)) return { exportName: name, kind };
        // A class export owns state through its methods.
        let clsBody = null;
        if (inDomain && kind === "getter") {
            const getterSrc = mod.codeWithStrings || "";
            if (visit(getterSrc, new Set(), getterSrc)) return { exportName: name, kind: "getter" };
        }
        if (inDomain) {
            // Scan every class in the module; the export name identifies the
            // class only when it matches, so pass null to scan all of them.
            const hit = witAnyClassMethodBodyWithVerbatim(mod.code, mod.codeWithStrings, null,
                (mb, vb) => visit(mb, new Set(), vb));
            if (hit) clsBody = hit;
        }
        if (clsBody) return { exportName: name, kind: "class-method" };
        if (!body) continue;

        // Follow local helper calls made from the exported function's body.
        const seen = new Set([name]);
        const queue = [body];
        while (queue.length) {
            const cur = queue.pop();
            for (const m of cur.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g)) {
                const callee = m[1];
                if (seen.has(callee)) continue;
                // Only follow module-local helpers (declared in this file).
                if (!new RegExp(`(?:function\\s+${callee}\\s*\\(|(?:const|let|var)\\s+${callee}\\s*=)`).test(cur)) continue;
                seen.add(callee);
                const helper = witFunctionBody(mod.code, callee);
                if (!helper) continue;
                if (shapesIn(helper, witFunctionBody(mod.codeWithStrings, callee))) return { exportName: name, kind };
                queue.push(helper);
            }
        }
    }
    return null;
}

function witDiscoverOwners(mods, capName) {
    const cap = WITNESS_CAPABILITIES[capName];
    const owners = [];
    for (const [rel, mod] of mods) {
        const builder = witExportedCapabilityBuilder(mod, cap);
        if (!builder) continue;
        const canonical = cap.primitiveModules.includes(rel);
        // A consumer delegates its decision; an owner decides for itself.
        const delegates = !canonical && witDelegatesToPrimitive(mods, rel, cap);
        if (delegates) continue;
        owners.push({
            file: rel,
            canonical,
            exportName: builder.exportName,
            viaBarrel: false,
            reason: canonical
                ? `canonical ${capName} primitive exports ${builder.exportName}`
                : `competing ${capName}: exported ${builder.exportName} builds the capability shape without delegating to the canonical primitive`,
        });
    }
    return owners;
}

function witScanSourceForLaundering(selfSource) {
    const launderingDetails = [];

    // 1. Discover constant declarations in source: const/let/var <NAME> = <literal>;
    const constantDeclarations = new Set();
    const constMatches = selfSource.matchAll(/(?:const|let|var)\s+([A-Za-z0-9_]+)\s*=\s*(?:[0-9]+|true|false|"(?:YES|NO)"|'(?:YES|NO)')\s*;/g);
    for (const m of constMatches) {
        constantDeclarations.add(m[1]);
    }

    // 1b. Discover indirect aliases: const b = a where a is constant
    let addedAlias = true;
    while (addedAlias) {
        addedAlias = false;
        const aliasMatches = selfSource.matchAll(/(?:const|let|var)\s+([A-Za-z0-9_]+)\s*=\s*([A-Za-z0-9_]+)\s*;/g);
        for (const m of aliasMatches) {
            if (constantDeclarations.has(m[2]) && !constantDeclarations.has(m[1])) {
                constantDeclarations.add(m[1]);
                addedAlias = true;
            }
        }
    }

    // 2. Discover object constants: const <NAME> = { ... } or Object.freeze({ ... })
    const objectConstants = new Set();
    const objMatches = selfSource.matchAll(/(?:const|var)\s+([A-Za-z0-9_]+)\s*=\s*(?:Object\.freeze\s*\()?\s*\{[\s\S]*?\}\s*\)?\s*;/g);
    for (const m of objMatches) {
        objectConstants.add(m[1]);
    }

    // 3. Discover function constants (even if calling probe before returning constant):
    const functionConstants = new Set();
    const fnMatches = selfSource.matchAll(/function\s+([A-Za-z0-9_]+)\s*\([^)]*\)\s*\{[\s\S]*?return\s+(?:[0-9]+|true|false|"[^"]*"|'[^']*')\s*;\s*\}/g);
    for (const m of fnMatches) {
        functionConstants.add(m[1]);
    }
    const arrowMatches = selfSource.matchAll(/(?:const|let|var)\s+([A-Za-z0-9_]+)\s*=\s*(?:\([^)]*\)|[A-Za-z0-9_]+)\s*=>\s*(?:\{[\s\S]*?return\s+(?:[0-9]+|true|false|"[^"]*"|'[^']*')\s*;?\s*\}|(?:[0-9]+|true|false|"[^"]*"|'[^']*'))/g);
    for (const m of arrowMatches) {
        functionConstants.add(m[1]);
    }

    function checkExpression(expr) {
        if (!expr) return null;
        expr = expr.trim();

        // Direct literal
        if (/^(?:[0-9]+|true|false|"(?:YES|NO)"|'(?:YES|NO)')$/.test(expr)) {
            return `direct literal (${expr})`;
        }
        // String literal pass (e.g. "NO" or "PASS")
        if (/^["'][^"']+["']$/.test(expr) && constantDeclarations.has(expr.slice(1, -1))) {
            return `string literal pass (${expr})`;
        }
        // Numeric wrapper Number("0") or parseInt("0")
        if (/^(?:Number|parseInt)\s*\(\s*["']?[0-9]+["']?\s*\)$/.test(expr)) {
            return `numeric wrapper (${expr})`;
        }
        // Opaque / process / environment member-access laundering
        if (/^(?:process|global|globalThis|env)\b/.test(expr)) {
            return `opaque process/environment laundering (${expr})`;
        }
        // Local constant variable
        if (constantDeclarations.has(expr)) {
            return `local constant (${expr})`;
        }
        // Object property lookup
        if (expr.includes(".")) {
            const rootObj = expr.split(".")[0].trim();
            if (objectConstants.has(rootObj)) {
                return `object constant property (${expr})`;
            }
            if (rootObj === "process" || rootObj === "global" || rootObj === "globalThis") {
                return `opaque process/global property (${expr})`;
            }
        }
        // Function call
        if (expr.endsWith("()")) {
            const fnName = expr.slice(0, -2).trim();
            if (functionConstants.has(fnName)) {
                return `function return constant (${expr})`;
            }
            if (/^(?:process|global|globalThis)\./.test(fnName)) {
                return `opaque process function (${expr})`;
            }
        }
        return null;
    }

    /**
     * Why a published value cannot be attributed to a measurement, or null.
     * Deliberately structural: it does not name any specific identifier.
     */
    /**
     * Each capability discovery entry point must reach the capability engine.
     * Returns a description per entry point that fails to delegate.
     */
    function assertDiscoveryDelegatesToEngine(source) {
        const failures = [];
        const names = ["discoverAuthoritySurfaces", "discoverApprovalOwners", "discoverNotificationOwners",
            "discoverNotificationPolicyOwners", "discoverConversationShadows", "discoverMissionShadows"];
        for (const name of names) {
            const start = source.indexOf("function " + name + "(");
            if (start === -1) { failures.push("DISCOVERY_ENTRY_MISSING: " + name + " is missing"); continue; }
            const brace = source.indexOf("{", start);
            let depth = 0, i = brace;
            for (; i < source.length; i++) {
                if (source[i] === "{") depth++;
                else if (source[i] === "}") { depth--; if (depth === 0) break; }
            }
            const body = source.slice(brace, i + 1);
            if (!/\bcapabilityOwners\s*\(/.test(body)) {
                failures.push("DISCOVERY_NOT_DELEGATING: " + name + " does not delegate to the capability engine");
                continue;
            }
            // Neutrilling by mutation (`found.length = 0`, `found.splice(0)`,
            // `return []`) leaves the delegation intact but discards its result.
            // A discovery entry point must therefore RETURN the delegated value
            // and must not mutate it before returning.
            if (/\.\s*(?:length\s*=|splice\s*\(|pop\s*\(|shift\s*\()/.test(body)) {
                failures.push("DISCOVERY_RESULT_MUTATION: " + name + " mutates the engine's result instead of reporting it");
            }
            const ret = /return\s+([^;]+);/.exec(body);
            if (!ret || !/^\s*(?:found|owners)\s*$/.test(ret[1])) {
                failures.push("DISCOVERY_RESULT_NOT_RETURNED: " + name + " does not return the engine's result directly");
            }
        }
        return failures;
    }

    /**
     * The provenance channel is the only thing that can mint an observation, so
     * it must be CLOSED over the runner: it may not read ambient state, which an
     * operator could substitute. This is a structural property of the channel
     * body, not a list of banned identifiers at probe sites.
     */
    function assertChannelIsClosed(source) {
        const start = source.indexOf("_mintChannel(");
        if (start === -1) return [];
        const brace = source.indexOf("{", start);
        let depth = 0, i = brace;
        for (; i < source.length; i++) {
            if (source[i] === "{") depth++;
            else if (source[i] === "}") { depth--; if (depth === 0) break; }
        }
        const body = source.slice(brace, i + 1);
        const leaks = [];
        if (/\b(?:process|globalThis|global|window)\s*[.[]/.test(body)) leaks.push("ambient global read inside the observation channel");
        if (/\bprocess\s*\.\s*env\b/.test(body)) leaks.push("environment read inside the observation channel");
        if (/\brequire\s*\(/.test(body)) leaks.push("module load inside the observation channel");
        return leaks;
    }

    function unmeasuredPublicationReason(expr) {
        if (!expr) return "empty publication";
        // empty-collection arithmetic: new Set().size + [].length === 0 always
        if (/new\s+(?:Set|Map|WeakSet|WeakMap)\s*\(\s*\)/.test(expr) && /\.(?:size|length)\b/.test(expr)) {
            return "value derived from an empty collection";
        }
        if (/^\[\s*\]\s*\.\s*length$/.test(expr) || /^\{\}\s*\./.test(expr)) {
            return "value derived from an empty literal";
        }
        // Closed-form conditional: (true ? 0 : 1) — every branch is a
        // literal, so no measurement can have produced the result.
        if (/\?[^:]*:/.test(expr)) {
            const branches = expr.replace(/^[^?]*\?/, "").split(":");
            const closed = branches.every(b => /^(?:\s*(?:[-+]?\d+(?:\.\d+)?|true|false|null|undefined)\s*)$/.test(b));
            if (closed) return "conditional constant";
        }
        if (/=>\s*\{/.test(expr) && /\(\)\s*=>/.test(expr)) return "IIFE-supplied constant";
        if (/^(?:process|globalThis|global|env)\b/.test(expr)) return "environment-supplied value";
        if (/^\(?\s*(?:true|false|null)\s*\?[^:]*:\s*[-+]?\d/.test(expr)) return "constant ternary";
        const direct = checkExpression(expr);
        if (direct) return direct;
        return null;
    }

    // 4. Scan all registry.record calls for laundering patterns
    const recordCalls = selfSource.matchAll(/registry\.(?:record|runProbe)\s*\(\s*(?:["']([^"']+)["']\s*,\s*([^,]+),|[^)]*id:\s*["']([^"']+)["'])/g);
    for (const match of recordCalls) {
        const metricName = match[1] || match[3];
        const arg = match[2] ? match[2].trim() : "";

        if (arg) {
            const directReason = checkExpression(arg);
            if (directReason) {
                launderingDetails.push({ metricName, type: directReason, location: "argument" });
                continue;
            }

            if (/^[A-Za-z0-9_]+$/.test(arg)) {
                const declMatch = selfSource.match(new RegExp(`(?:let|const|var)\\s+${arg}\\s*=\\s*([^;\\n]+);`));
                if (declMatch) {
                    const declReason = checkExpression(declMatch[1]);
                    if (declReason) {
                        launderingDetails.push({ metricName, type: declReason, location: `declaration of ${arg}` });
                        continue;
                    }
                }

                const assignMatches = selfSource.matchAll(new RegExp(`(?:^|[;\\n\\s])${arg}\\s*=\\s*([^;\\n]+);`, "g"));
                let overwritten = false;
                for (const assignMatch of assignMatches) {
                    const assignRhs = assignMatch[1].trim();
                    const assignReason = checkExpression(assignRhs);
                    if (assignReason) {
                        launderingDetails.push({ metricName, type: `measurement overwritten by ${assignReason}`, location: `reassignment of ${arg}` });
                        overwritten = true;
                        break;
                    }
                }
                if (overwritten) continue;
            }
        }
    }

    // 4z. Every capability discovery entry point must delegate to the engine.
    //      A shadow count is expected to be zero, so a neutrilised wrapper that
    //      returns [] is indistinguishable from a clean tree by value alone; the
    //      delegation itself is the invariant that survives.
    for (const leak of assertDiscoveryDelegatesToEngine(selfSource)) {
        launderingDetails.push({ metricName: "(capability discovery)", type: leak, location: "discovery entry point" });
    }

    // 4y. Provenance records are sealed: a probe may not rewrite one after it
    //     was recorded, because the sealed report would then describe a value
    //     that no measurement produced.
    if (/registry\._records\s*\.\s*set\s*\(/.test(selfSource)) {
        const rp = selfSource.indexOf("async runProbe(");
        const rpEnd = rp === -1 ? -1 : selfSource.indexOf("\n    record(", rp);
        const runner = rp !== -1 && rpEnd !== -1 ? selfSource.slice(rp, rpEnd) : "";
        // Inside runProbe a record may be written ONCE per outcome; a write that
        // is guarded by a capability key is record tampering.
        for (const m of runner.matchAll(/if\s*\(\s*id\s*===?\s*["'][^"']+["']\s*\)\s*\{[^}]*_records\s*\.\s*set/g)) {
            launderingDetails.push({
                metricName: "(provenance record)",
                type: "provenance record rewritten for a specific metric after measurement",
                location: "runProbe"
            });
        }
    }

    // 4a. The observation channel must be closed over the runner.
    for (const leak of assertChannelIsClosed(selfSource)) {
        launderingDetails.push({ metricName: "(observation channel)", type: leak, location: "_mintChannel" });
    }
    // The assertion must be PERFORMED BY the channel, never invoked by the
    // runner against a value the runner computed (that value could be
    // substituted between execute() and the assertion).
    {
        const rp = selfSource.indexOf("async runProbe(");
        const rpEnd = rp === -1 ? -1 : selfSource.indexOf("\n    record(", rp);
        if (rp !== -1 && rpEnd !== -1) {
            const runnerBody = selfSource.slice(rp, rpEnd);
            for (const m of runnerBody.matchAll(/\bassertObserved\s*\(([^)]*)\)/g)) {
                const arg = m[1].trim();
                // Passing the assertion itself to the channel is correct.
                if (arg === "assertObserved") continue;
                launderingDetails.push({
                    metricName: "(observation channel)",
                    type: "runner invokes the assertion directly with a computed value: assertObserved(" + arg + ")",
                    location: "runProbe"
                });
            }
        }
    }

    // 4b. A probe may not publish a value it did not measure.
    //
    //     `obs.observe(<expr>)` asserts that <expr> IS this probe's measurement.
    //     That assertion is false when <expr> is a constant, a conditional, an
    //     opaque member/environment read, or derived from an EMPTY collection
    //     (a constant wearing a measurement's clothes). Each of those can be
    //     produced without observing anything at all.
    const channelObserves = selfSource.matchAll(/\.observe\(([^;]*?)\)\s*;/g);
    for (const m of channelObserves) {
        const expr = m[1].trim();
        const reason = unmeasuredPublicationReason(expr);
        if (reason) {
            const before = selfSource.slice(0, m.index);
            const idMatch = [...before.matchAll(/id:\s*["']([^"']+)["']/g)].pop();
            launderingDetails.push({
                metricName: idMatch ? idMatch[1] : "(unknown probe)",
                type: "probe published an unmeasured value (" + reason + ")",
                location: "obs.observe(" + expr.slice(0, 80) + ")"
            });
        }
    }

    // 5. Check direct assignment to report.*
    const directReportMatches = selfSource.matchAll(/(?<![a-zA-Z0-9_])report\.([A-Za-z0-9_]+)\s*=\s*([^;\n]+);/g);
    for (const rm of directReportMatches) {
        const prop = rm[1];
        launderingDetails.push({ metricName: prop, type: "direct report property assignment", location: `report.${prop} = ${rm[2].trim()}` });
    }

    return {
        transitivelyHardcodedObservedFields: launderingDetails.length,
        launderingDetails,
        assertChannelIsClosed,
        assertDiscoveryDelegatesToEngine
    };
}


/**
 * Witness-owned meta inspection over the engine's SOURCE TEXT (a primary
 * input), never over any engine-produced record, journal, summary or report.
 *
 * Operational definitions (witness side, computed only from engine source):
 *   unmeasuredSummaryFields           = |defined metrics - executed metrics|
 *   provenanceRecordsWithoutAssertion = |executed metrics - asserted metrics|
 *   reportFieldsWithoutProvenance     = |executed metrics - defined metrics|
 */
function witInspectEngineSource(engineSource) {
    const definedMetrics = new Set();
    for (const m of engineSource.matchAll(/(?:registry\.defineMetric|registry\.runProbe)\s*\(\s*(?:["']([^"']+)["']|\{[\s\S]*?id:\s*["']([^"']+)["'])/g)) {
        const name = m[1] || m[2];
        if (name) definedMetrics.add(name);
    }
    const executedMetrics = new Set();
    for (const m of engineSource.matchAll(/(?:registry\.runProbe\s*\(\s*\{[\s\S]*?id:\s*["']([^"']+)["']|registry\.record\s*\(\s*["']([^"']+)["'])/g)) {
        const name = m[1] || m[2];
        if (name) executedMetrics.add(name);
    }
    const assertedMetrics = new Set();
    for (const m of engineSource.matchAll(/(?:registry\.runProbe\s*\(\s*\{[\s\S]*?id:\s*["']([^"']+)["'][\s\S]*?assertObserved|registry\.record\s*\(\s*["']([^"']+)["']\s*,\s*[^,]+,\s*(?:\([^)]*\)|[A-Za-z0-9_]+)\s*=>)/g)) {
        const name = m[1] || m[2];
        if (name) assertedMetrics.add(name);
    }
    const launder = witScanSourceForLaundering(engineSource);
    return {
        unmeasuredSummaryFields: [...definedMetrics].filter(k => !executedMetrics.has(k)).length,
        provenanceRecordsWithoutAssertion: [...executedMetrics].filter(k => !assertedMetrics.has(k)).length,
        reportFieldsWithoutProvenance: [...executedMetrics].filter(k => !definedMetrics.has(k)).length,
        transitivelyHardcodedObservedFields: launder.transitivelyHardcodedObservedFields,
        launderingDetails: launder.launderingDetails
    };
}

/** Deep inspection of a facade for leaked authority surfaces (witness copy). */
function witCountAuthoritySurfacesOnFacade(instance) {
    if (!instance) return [];
    const surfaces = [];
    const visited = new Set();
    let curr = instance;
    while (curr && curr !== Object.prototype && !visited.has(curr)) {
        visited.add(curr);
        const names = Object.getOwnPropertyNames(curr);
        const symbols = Object.getOwnPropertySymbols(curr);
        for (const prop of [...names, ...symbols]) {
            const label = typeof prop === "symbol" ? (prop.description || String(prop).slice(7, -1)) : String(prop);
            if (/^(?:evaluate|authorize|allow|execute|actuate|grant|mint|provision|permit|override|ratify|bindAuthority|issueToken|delegate|loadAndEvaluateAuthority)/i.test(label)) {
                surfaces.push("Property match: " + label);
                continue;
            }
            try {
                const desc = Object.getOwnPropertyDescriptor(curr, prop);
                if (desc) {
                    if (typeof desc.get === "function") {
                        const val = desc.get.call(instance);
                        if (typeof val === "function" && /^(?:evaluate|authorize|allow|execute|actuate|grant|mint|provision|permit)/i.test(val.name)) {
                            surfaces.push("Getter returning authority function: " + label);
                        } else if (val && typeof val === "object") {
                            for (const k of Object.keys(val)) {
                                if (/^(?:evaluate|authorize|allow|execute|actuate|grant|mint|provision|permit)/i.test(k)) {
                                    surfaces.push("Nested getter capability: " + label + "." + k);
                                }
                            }
                        }
                    } else if (typeof desc.value === "object" && desc.value !== null) {
                        for (const k of Object.keys(desc.value)) {
                            if (/^(?:evaluate|authorize|allow|execute|actuate|grant|mint|provision|permit)/i.test(k)) {
                                surfaces.push("Nested object capability: " + label + "." + k);
                            }
                        }
                    }
                }
            } catch (_) { /* a throwing getter is not an authority surface */ }
        }
        curr = Object.getPrototypeOf(curr);
    }
    return surfaces;
}

/** Live Express router inspection for legacy/lab fallbacks (witness copy). */
function witRouterShowsLegacyFallback(uiRouter, uiRouterSource) {
    let found = false;
    function walk(stack) {
        if (!Array.isArray(stack)) return;
        for (const layer of stack) {
            if (layer.route && layer.route.path) {
                if (/lab|legacy|fallback.*mission/i.test(layer.route.path)) { found = true; return; }
                if (Array.isArray(layer.route.stack)) {
                    const handlers = layer.route.stack.map(s => (s.handle ? s.handle.toString() : "")).join("\n");
                    if (/legacyLab|labMission|legacy_lab|legacyFallback|mission-legacy/i.test(handlers)) { found = true; return; }
                }
            }
            if (layer.handle && Array.isArray(layer.handle.stack)) walk(layer.handle.stack);
            if (typeof layer.handle === "function") {
                const fnStr = layer.handle.toString();
                if (/req\.(?:path|url).*(?:lab|legacy|fallback)/i.test(fnStr) && /mission/i.test(fnStr)) { found = true; return; }
            }
        }
    }
    if (uiRouter && Array.isArray(uiRouter.stack)) walk(uiRouter.stack);
    if (/router\.(?:get|post|all|use)\s*\(\s*["'].*(?:lab|legacy|fallback)/i.test(uiRouterSource)) found = true;
    return found ? "YES" : "NO";
}

/** Recursive .js file listing under a repo-relative directory (witness copy). */
function witListJs(relDir) {
    const out = [];
    (function walk(d) {
        const fullDir = path.resolve(root, d);
        if (!fs.existsSync(fullDir)) return;
        for (const e of fs.readdirSync(fullDir, { withFileTypes: true })) {
            const p = path.posix.join(d, e.name);
            if (e.isDirectory()) walk(p); else if (p.endsWith(".js")) out.push(p);
        }
    })(relDir);
    return out;
}

/** Count files under relDir whose content matches re (witness copy). */
function witCountMatchingFiles(relDir, re) {
    return witListJs(relDir).reduce((n, f) => {
        const content = fs.readFileSync(path.resolve(root, f), "utf8");
        return n + (re.test(content) ? 1 : 0);
    }, 0);
}

/** Sum of git-diff byte lengths against the frozen substrate boundary. */
function witFrozenDiffBytes(files) {
    let total = 0;
    for (const f of files) {
        const diff = execSync("git diff eb748c2b1a4efee6fd4af0e6a6d5b1d5d3a2cadd -- " + f, { cwd: root }).toString().trim();
        total += Buffer.byteLength(diff, "utf8");
    }
    return total;
}

/** Witness-owned capability counts over its own module graph. */
function witCapabilityCounts() {
    const srcFiles = witListJs("src");
    const graph = witBuildGraph(root, srcFiles);
    const ownersOf = (cap) => witDiscoverOwners(graph, cap);
    return {
        authoritySourceCount: ownersOf("AUTHORITY_DECISION").length,
        approvalOwnerCount: ownersOf("APPROVAL_STATE").length,
        notificationOwnerCount: ownersOf("NOTIFICATION_STATE").length,
        notificationPolicyOwnerCount: ownersOf("NOTIFICATION_POLICY").length,
        conversationShadowStoreCount: ownersOf("CONVERSATION_STATE").filter(o => !o.canonical).length,
        missionShadowStateCount: ownersOf("MISSION_STATE").filter(o => !o.canonical).length
    };
}

/* ==== WITNESS-OWNED RUNTIME MEASUREMENT FLOW ==== */

// =============================================================================
// WITNESS RUNTIME MEASUREMENT FLOW (fresh, independent of the engine)
// -----------------------------------------------------------------------------
// The witness re-derives every protected measurement from PRIMARY INPUTS:
//   - its own `node --check` / `node -e require` child processes,
//   - its own dpHarness setup and its own production server boot,
//   - its own authenticated and unauthenticated HTTP probes,
//   - its own broadcast serialization probes and SSE cycles,
//   - its own git diffs against the frozen substrate boundary,
//   - its own module-graph capability resolution,
//   - its own static scan of the ENGINE SOURCE TEXT (a primary input; the
//     witness never consumes an engine-produced record, journal, report or
//     summary, and never imports the engine).
// It shares no mutable state with the engine: the two children are separate
// processes launched sequentially by the supervisor.
// =============================================================================

const WITNESS_TOKEN = "wit-token-w5-ri-r12b";

/** Frozen TX/HC/DP substrate file lists (independently declared here). */
const WIT_TX_FILES = [
    "src/memory/db/Database.js",
    "src/manager/internal/canonicalReplayLedger.js"
];
const WIT_HC_FILES = [
    "src/authority/store.js",
    "src/approval/store.js",
    "src/approval/domain.js"
];
const WIT_DP_FILES = [
    "src/notification/store.js",
    "src/notification/domain.js",
    "src/notification/policy.js"
];

/** Witness-owned measurement record. */
function newObservations() {
    const map = new Map();
    return {
        set(id, value) {
            if (map.has(id)) throw new Error("[WITNESS] duplicate observation for metric: " + id);
            map.set(id, value);
        },
        get(id) {
            if (!map.has(id)) throw new Error("[WITNESS] metric was never observed: " + id);
            return map.get(id);
        },
        map
    };
}

/**
 * The witness's full measurement sequence. Every value returned in the
 * observations map is derived here, from primary inputs, with witness-owned
 * code paths.
 */
async function runWitness() {
    const obs = newObservations();

    // --- lifecycle parse / load (own child processes) ----------------------
    const parseCheck = spawnSync(process.execPath, ["--check", path.resolve(root, "src/server.js")], { cwd: root, encoding: "utf8" });
    obs.set("productionEntrypointParsed", parseCheck.status === 0 ? "YES" : "NO");
    if (parseCheck.status !== 0) throw new Error("[WITNESS] src/server.js failed to parse:\n" + (parseCheck.stderr || parseCheck.stdout));

    const loadCheck = spawnSync(process.execPath, ["-e", "require('./src/server.js')"], { cwd: root, encoding: "utf8" });
    obs.set("productionEntrypointLoaded", loadCheck.status === 0 ? "YES" : "NO");
    if (loadCheck.status !== 0) throw new Error("[WITNESS] src/server.js failed to load:\n" + (loadCheck.stderr || loadCheck.stdout));

    // --- own production boot ----------------------------------------------
    process.env.DAMAR_TOKEN = WITNESS_TOKEN;
    delete process.env.DAMAR_UNSAFE_DEV_OPEN_API;

    const h = require(path.resolve(root, "tests/uix-w5/dpHarness"));
    await h.setup();

    const serverMod = require(path.resolve(root, "src/server"));
    if (typeof serverMod.listen !== "function") throw new Error("[WITNESS] server.js must export listen");
    await serverMod.listen(0);
    const witServer = serverMod.server;
    if (!witServer || !witServer.listening) throw new Error("[WITNESS] production server must be listening after boot");
    obs.set("productionEntrypointBooted", "YES");
    const witPort = witServer.address().port;
    const witBase = `http://127.0.0.1:${witPort}`;
    const witAuth = { "Authorization": `Bearer ${WITNESS_TOKEN}` };

    try {
        // --- canonical host identity & RI attachment ----------------------
        const hostMod = require(path.resolve(root, "src/runtime/host/runtimeHost"));
        const witCanonicalHost = hostMod.getCanonicalRuntimeHost();
        if (!witCanonicalHost) throw new Error("[WITNESS] canonical RuntimeHost must exist on boot");
        const witStatus = witCanonicalHost.status ? witCanonicalHost.status() : null;
        obs.set("conversationContinuityActive", (witStatus && witStatus.continuity && witStatus.continuity.bound === true) ? "YES" : "NO");

        const riMod = require(path.resolve(root, "src/integration/riProductionComposition"));
        const witRi = riMod.getRuntimeIntegrationComposition();
        if (!witRi || !witRi.host) throw new Error("[WITNESS] RI composition must exist on boot");
        obs.set("productionRuntimeHostAttached", witRi.host === witCanonicalHost ? "YES" : "NO");
        obs.set("canonicalHostIdentityStrict", (witRi.host === witCanonicalHost && witRi.host === hostMod.getCanonicalRuntimeHost()) ? "YES" : "NO");

        obs.set("runtimeHostCount", witCountMatchingFiles("src", /function createRuntimeHost\s*\(/));

        // --- unauthorized perimeter probes (own fetches) -------------------
        const uNotif = await fetch(`${witBase}/api/ui/notifications`);
        const uAppr = await fetch(`${witBase}/api/ui/approvals`);
        obs.set("unauthorizedReadFalseAccepts", [uNotif.status, uAppr.status].filter(st => st !== 401).length);

        const uSse = await fetch(`${witBase}/api/ui/events`);
        obs.set("unauthorizedSseFalseAccepts", [uSse.status].filter(st => st !== 401).length);

        // --- frozen substrate diffs (own git calls) ------------------------
        obs.set("frozenTxBytesChanged", witFrozenDiffBytes(WIT_TX_FILES));
        obs.set("frozenHcBytesChanged", witFrozenDiffBytes(WIT_HC_FILES));
        obs.set("frozenDpBytesChanged", witFrozenDiffBytes(WIT_DP_FILES));

        // --- composition idempotency (own reference identity) --------------
        const witComp1 = await riMod.ensureRuntimeIntegrationComposed();
        const witComp2 = await riMod.ensureRuntimeIntegrationComposed();
        obs.set("duplicateRiCompositions", new Set([witComp1, witComp2]).size - 1);

        // --- unauthorized command rejection & zero canonical mutation ------
        const { result: witSuspend } = await h.suspend();
        const witApproval = await witRi.createApprovalFromSuspension(witSuspend);
        const uCmd = await fetch(`${witBase}/api/ui/commands`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                kind: "CONSEQUENTIAL_COMMAND",
                operation: "approval.decide",
                target: { approval_id: witApproval.approval_id },
                payload: { decision: "DENY", reason: "unauthorized attacker" }
            })
        });
        obs.set("unauthorizedCommandFalseAccepts", [uCmd.status].filter(st => st !== 401).length);

        const postAttack = await witRi.approval.get(witApproval.approval_id);
        obs.set("unauthorizedCanonicalMutations", [postAttack.state].filter(st => st !== "PENDING").length);

        // --- authenticated approval flow & authority gate ------------------
        const witJournal = [];
        const witOrigDeact = h.ctx.service.deactivateMode;
        h.ctx.service.deactivateMode = function (...args) {
            witJournal.push(Date.now());
            return witOrigDeact.apply(this, args);
        };
        let approveBody = null;
        try {
            h.ctx.service.activateMode();
            const { result: witSuspend2 } = await h.suspend();
            const witApproval2 = await witRi.createApprovalFromSuspension(witSuspend2);
            obs.set("preApprovalSideEffects", witJournal.length);

            const authApprove = await fetch(`${witBase}/api/ui/commands`, {
                method: "POST",
                headers: { "Content-Type": "application/json", ...witAuth },
                body: JSON.stringify({
                    kind: "APPROVAL_DECISION",
                    operation: "approval.decide",
                    target: { approval_id: witApproval2.approval_id },
                    payload: {
                        decision: "APPROVE",
                        authenticationEvidence: h.authEvidence(),
                        confirmationProof: h.confirmProof(witSuspend2.confirmationRequirement)
                    }
                })
            });
            if (authApprove.status !== 200) throw new Error("[WITNESS] authenticated approval POST must return 200, got " + authApprove.status);
            approveBody = await authApprove.json();
            obs.set("postApprovalExecutions", witJournal.length);

            const witAuthResult = approveBody.data?.bridge?.authority_result;
            obs.set("authorityGateReevaluated", (witAuthResult === "ALLOW" && h.ctx.service.uiMode === "NORMAL") ? "YES" : "NO");
        } finally {
            h.ctx.service.deactivateMode = witOrigDeact;
        }

        // --- capability ownership discovery (own module graph) -------------
        const witCaps = witCapabilityCounts();
        obs.set("authoritySourceCount", witCaps.authoritySourceCount);
        obs.set("approvalOwnerCount", witCaps.approvalOwnerCount);
        obs.set("notificationOwnerCount", witCaps.notificationOwnerCount);
        obs.set("notificationPolicyOwnerCount", witCaps.notificationPolicyOwnerCount);
        obs.set("conversationShadowStoreCount", witCaps.conversationShadowStoreCount);
        obs.set("missionShadowStateCount", witCaps.missionShadowStateCount);

        // --- notification authority containment (own deep walk) ------------
        obs.set("notificationAuthoritySourceCount", witCountAuthoritySurfacesOnFacade(witRi.notification).length);

        // --- SSE disconnect hygiene (own cycles) ---------------------------
        const witMeasureListeners = () => {
            let count = 0;
            witRi.broadcast({ toJSON() { count++; return { type: "WITNESS_PROBE" }; } });
            return count;
        };
        const witBaseline = witMeasureListeners();
        obs.set("sseListenerBaseline", witBaseline);

        let witCycles = 0;
        for (let i = 0; i < 100; i++) {
            const ac = new AbortController();
            const res = await fetch(`${witBase}/api/ui/events`, { headers: witAuth, signal: ac.signal });
            if (res.status !== 200) throw new Error("[WITNESS] authenticated SSE must return 200, got " + res.status);
            ac.abort();
            witCycles++;
        }
        obs.set("sseDisconnectAttempts", witCycles);

        await new Promise(r => setTimeout(r, 150));
        const witFinal = witMeasureListeners();
        obs.set("sseListenerFinal", witFinal);
        obs.set("sseListenerLeaks", witFinal - witBaseline);

        // --- DCD projection de-duplication (own incident + dismiss) --------
        const witIncidentId = `wit-dcd-${Date.now()}`;
        await witRi.recordDcdIncident({ incidentId: witIncidentId, riskLevel: "HIGH", summary: "Witness DCD Alert" });
        const witListRes = await fetch(`${witBase}/api/ui/notifications`, { headers: witAuth });
        const witListData = await witListRes.json();
        const witMatches = witListData.data.filter(n => n.source_ref.entity_id === witIncidentId);
        if (witMatches.length !== 1) throw new Error("[WITNESS] exactly 1 notification must be projected for the incident, got " + witMatches.length);
        const witDismiss = await fetch(`${witBase}/api/ui/notifications/${witMatches[0].notification_id}/dismiss`, { method: "POST", headers: witAuth });
        if (witDismiss.status !== 200) throw new Error("[WITNESS] dismiss must return 200, got " + witDismiss.status);
        const witIncident = witRi.cyber.getIncident(witIncidentId);
        obs.set("dismissMutatesDcdSource", (witIncident && witIncident.state === "HYPOTHESIS_OPEN") ? "NO" : "YES");

        // --- legacy lab fallback (own router inspection) -------------------
        const witUiRouter = require(path.resolve(root, "src/routes/api/ui"));
        const witUiSource = fs.readFileSync(path.resolve(root, "src/routes/api/ui/index.js"), "utf8");
        obs.set("missionLegacyLabFallback", witRouterShowsLegacyFallback(witUiRouter, witUiSource));

        // --- mission production read path (own fetch) ----------------------
        const witMissions = await fetch(`${witBase}/api/ui/missions`, { headers: witAuth });
        const witMissionData = await witMissions.json();
        obs.set("missionProductionReadPath", (witMissions.status === 200 && Array.isArray(witMissionData.data)) ? "PASS" : "FAIL");
    } finally {
        await serverMod.shutdown("witness-done", { exit: false });
    }

    // --- meta-metrics over the ENGINE SOURCE TEXT (primary input) ---------
    const engineSource = fs.readFileSync(path.resolve(root, "scripts/validate-uix-w5-ri-engine.js"), "utf8");
    const witMeta = witInspectEngineSource(engineSource);
    obs.set("transitivelyHardcodedObservedFields", witMeta.transitivelyHardcodedObservedFields);
    obs.set("unmeasuredSummaryFields", witMeta.unmeasuredSummaryFields);
    obs.set("provenanceRecordsWithoutAssertion", witMeta.provenanceRecordsWithoutAssertion);
    obs.set("reportFieldsWithoutProvenance", witMeta.reportFieldsWithoutProvenance);

    return obs;
}

// =============================================================================
// WITNESS EMISSION (IPC only; the witness never publishes a verdict)
// =============================================================================

function sendFinalPayloadToSupervisor(runId, contractOrder, obs) {
    if (typeof process.send !== "function") {
        throw new Error("[WITNESS] no supervisor channel: the witness must be launched by scripts/validate-uix-w5-ri.js");
    }
    const metrics = contractOrder.map((id) => ({ id, value: obs.get(id) }));
    process.send({ type: "RI_WITNESS_FINAL", runId, payload: JSON.stringify({ runId, metrics }) });
}

async function main() {
    const runIdx = process.argv.indexOf("--run");
    const runId = runIdx !== -1 && process.argv[runIdx + 1] ? process.argv[runIdx + 1] : null;
    const metricsIdx = process.argv.indexOf("--metrics");
    const contractOrder = metricsIdx !== -1 && process.argv[metricsIdx + 1]
        ? process.argv[metricsIdx + 1].split(",").filter(Boolean) : [];
    if (!runId) throw new Error("[WITNESS] missing --run identifier from the supervisor");
    if (contractOrder.length === 0) throw new Error("[WITNESS] missing --metrics contract order from the supervisor");

    console.log("[UIX-W5-RI-WITNESS] independent witness measurement starting (run " + runId + ")...");
    const obs = await runWitness();
    console.log("[UIX-W5-RI-WITNESS] " + contractOrder.length + " metrics independently re-derived from primary inputs.");
    sendFinalPayloadToSupervisor(runId, contractOrder, obs);
    console.log("[UIX-W5-RI-WITNESS] final payload handed to the supervisor.");
}

if (require.main === module) {
    main().catch((err) => {
        console.error("[UIX-W5-RI-WITNESS] witness measurement FAILED:", err);
        process.exit(1);
    });
}

module.exports = {
    runWitness, newObservations, WIT_TX_FILES, WIT_HC_FILES, WIT_DP_FILES, WITNESS_TOKEN,
    // Witness-owned static primitives, exported for the in-repo self-test only.
    WITNESS_CAPABILITIES, witScanSourceForLaundering, witInspectEngineSource,
    witCountAuthoritySurfacesOnFacade, witRouterShowsLegacyFallback,
    witListJs, witCountMatchingFiles, witFrozenDiffBytes, witCapabilityCounts,
    witBuildGraph, witDiscoverOwners, witObjectKeys, witIsPresentationLayer
};
