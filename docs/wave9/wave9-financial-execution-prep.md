# Wave 9 - Financial Execution Prep (W9-L4)

Status: **PREP ONLY. No real-money execution enabled. Nothing mitigated, nothing migrated.**
Base SHA: `f397ce45480cb0fdd972e41914edcb132995a25e`
Lane: W9-L4 - Governed Wealth / Banking / Financial Execution Fabric
Covers brief Phases 9 and 10.

---

## 0. Standing invariants

```
FINANCIAL CAPABILITY      != FINANCIAL AUTHORITY
PRESENCE SIGNAL           != EXECUTION AUTHORITY
AUTOEXECUTE               != AUTHORIZATION
API KEY AVAILABLE         != AUTHORIZATION
VALID CREDENTIAL          != AUTHORIZATION
MARKET SIGNAL             != AUTHORIZATION
MODEL RECOMMENDATION      != AUTHORIZATION
```

The first two are the brief's own. The other five are the finance-specific
forms this lane depends on, and each is enforced somewhere in this document:

| Invariant | Where it is enforced |
|---|---|
| `AUTOEXECUTE != AUTHORIZATION` | §3 (the bot path is inventoried as UNGOVERNED, not as authorized), §3.1 (migrate-or-disable) |
| `API KEY AVAILABLE != AUTHORIZATION` | §1.2, §4.2 (credential presence is never a grant), §6 #19 |
| `VALID CREDENTIAL != AUTHORIZATION` | §4 field 17 (`credentialRef` is a pointer), §5, §6 #16 |
| `MARKET SIGNAL != AUTHORIZATION` | §3 (a computed BELI signal is what currently *triggers* execution and that is the defect), §4 field 14 (risk class is derived, never signal-derived) |
| `MODEL RECOMMENDATION != AUTHORIZATION` | §4.2 (`MODEL RECOMMENDATION` is not a field; tool output is a proposal), §6 #20 (hallucinated transaction) |

None of the five is a permission. Each says the same thing in a different
finance dialect: the availability of a means is not the authority to use it.

Any existing `autoExecute` path must eventually **migrate through canonical
authority** or be **disabled**. This document performs neither. It inventories,
classifies, and specifies.

`FINANCE_EXECUTION_ENABLED = NO`

---

## 1. Complete finance/crypto path inventory

Every finance-related file present at the base SHA:

```
configs/binance.json.example
src/controllers/cryptoController.js
src/money/ProfitEngine.js
src/money/tools.js
src/plugins/crypto/README.md
src/plugins/crypto/index.js
src/plugins/crypto/manifest.json
src/plugins/crypto/tool.js
src/services/binanceService.js
src/services/binanceTools.js
src/services/cryptoBotService.js
src/services/cryptoMonitorService.js
src/skills/cryptoSnapshot.json
```

### 1.1 Live activation points

```
src/server.js:211   require("./services/cryptoMonitorService").start()
src/server.js:215   require("./services/cryptoBotService").start()
src/server.js:424   cryptoMonitorService.stop()
src/server.js:425   cryptoBotService.stop()
src/services/aiRuntimeService.js:725   ...require("./binanceTools").binanceTools()
```

### 1.2 Credential handling

```
configs/binance.json          (plaintext, gitignored)  via src/core/config/JsonStore
process.env.DAMAR_BINANCE_KEY / DAMAR_BINANCE_SECRET / DAMAR_BINANCE_PROXY
```

Read directly by `binanceService.js` getters (`apiKey`, `secret`, `proxyUrl`).
`mask()` masks only the `configView()` display path; the raw value flows into
HMAC signing. **Not in `src/runtime/vault`. No `SecretRef` anywhere.**

### 1.3 `binanceService.js` method surface

| Method | Line | Effect | Signed |
|---|---|---|---|
| `pub(market, endpoint, params)` | 132 | public GET | no |
| `signed(market, endpoint, params, {method})` | 149 | signed request (HMAC SHA256) | yes |
| `price(symbol)` | 191 | read | no |
| `spotBalances()` | 208 | read account | yes |
| `futuresAccount()` | 217 | read account | yes |
| `portfolio()` | 238 | read account (aggregate) | yes |
| `placeSpotOrder({symbol, side, type, quantity, quoteOrderQty, price, timeInForce})` | 269 | **mutates account** | yes |
| `placeFuturesOrder({symbol, side, type, quantity, price, timeInForce, reduceOnly})` | 278 | **mutates account** | yes |

### 1.4 `binanceTools.js` tool surface (13 tools)

| # | Tool | Line | Classification |
|---|---|---|---|
| 1 | `crypto_price` | 63 | READ_ONLY |
| 2 | `crypto_portfolio` | 85 | READ_ONLY |
| 3 | `crypto_positions` | 98 | READ_ONLY |
| 4 | `crypto_analyze` | 112 | READ_ONLY (technical analysis from klines) |
| 5 | `crypto_prepare_order` | 161 | EXECUTION_CAPABLE (prepares; returns a ref + local orderId) |
| 6 | `crypto_confirm_order` | 230 | **EXECUTION_CAPABLE, UNGOVERNED** - calls `placeSpotOrder` / `placeFuturesOrder` |
| 7 | `crypto_cancel_order` | 265 | EXECUTION_CAPABLE (mutates exchange state) |
| 8 | `crypto_set_alert` | 283 | ADVISORY (local state) |
| 9 | `crypto_alerts` | 308 | READ_ONLY |
| 10 | `crypto_remove_alert` | 315 | ADVISORY (local state) |
| 11 | `crypto_bot_create` | 328 | **UNGOVERNED** - can create a bot with `autoExecute: true` |
| 12 | `crypto_bot_list` | 355 | READ_ONLY |
| 13 | `crypto_bot_stop` | 362 | ADVISORY/control |

### 1.5 `money/tools.js` tool surface (4 tools)

| Tool | Line | Classification |
|---|---|---|
| `money_scan` | 20 | READ_ONLY (public market data) |
| `money_size` | 46 | ADVISORY (pure position sizing from risk) |
| `money_log` | 68 | ADVISORY (local journal) |
| `money_report` | 105 | READ_ONLY (computed from journal) |

`money/tools.js` header documents the deliberate two-step discipline and
states *"Tidak ada jalur eksekusi kedua, jadi tidak ada cara untuk tak sengaja
melewati persetujuan pemilik"* ("no second execution path, so there is no way
to accidentally bypass owner approval"). **That intent is real, and the design
below preserves it as a contract rather than as a comment.**

---

## 2. Classification table

Classes per the brief: `READ_ONLY`, `ADVISORY`, `SIMULATION`, `EXECUTION_CAPABLE`, `UNGOVERNED`, `LEGACY`, `DISABLED`.

| Path / component | Class | Authority today | Notes |
|---|---|---|---|
| `binanceService.price` / `pub` | **READ_ONLY** | none needed | Public data host, not geo-blocked. |
| `binanceService.spotBalances` / `futuresAccount` / `portfolio` | **READ_ONLY** (signed) | none | Reads real account. Leaks account state to the model context. |
| `binanceService.placeSpotOrder` / `placeFuturesOrder` | **EXECUTION_CAPABLE, UNGOVERNED** | **none** | Direct mutation. Only reachable via `binanceTools`. |
| `binanceTools` #1-#4, #9, #12 | READ_ONLY | none needed | Safe. |
| `binanceTools` #5 `crypto_prepare_order` | EXECUTION_CAPABLE, **UNGOVERNED** | none | Prepares, does not send. Returns a local ref. Still has no canonical authority check, so it is ungoverned even though it does not itself execute. |
| `binanceTools` #6 `crypto_confirm_order` | **EXECUTION_CAPABLE, UNGOVERNED** | **none** | The send. Gated only by the model's own judgement and the two-step convention. |
| `binanceTools` #7 `crypto_cancel_order` | EXECUTION_CAPABLE, UNGOVERNED | none | Exchange-state mutation. |
| `binanceTools` #8, #10 | ADVISORY | none | Local alert state. |
| `binanceTools` #11 `crypto_bot_create` with `autoExecute: true` | **UNGOVERNED autonomous execution** | **none** | Highest risk item in the repository. |
| `binanceTools` #13 `crypto_bot_stop` | ADVISORY/control | none | Safe. |
| `cryptoBotService.createBot` | **UNGOVERNED** | none | L56-64 validates `maxQuoteUsdt > 0` when `autoExecute`. |
| `cryptoBotService` tick handler | **UNGOVERNED autonomous execution** | **none** | L120-128: on `autoExecute && signal === "BELI"` -> `binance.placeSpotOrder(...)`. SELL only notified. |
| `cryptoMonitorService` | READ_ONLY + ADVISORY | none needed | Public price + local alarms + notification. Boots at startup. |
| `binanceTools` #8 triggers via monitor | ADVISORY | none | Notification only. |
| `cryptoController` | ADVISORY + **UNGOVERNED config write** | console auth only | `setConfig` writes `apiKey`/`secret` in plaintext. |
| `money/ProfitEngine` | READ_ONLY + ADVISORY | none needed | Scan + sizing + journal. Explicitly states execution stays with the two-step path. |
| `money/tools.js` | READ_ONLY / ADVISORY | none needed | |
| `plugins/crypto/index.js` | **DISABLED** | n/a | Scaffold: `tools: []`; registers nothing. |
| `plugins/crypto/tool.js` | **DISABLED** | n/a | Empty file. |
| `plugins/crypto/README.md`, `manifest.json` | **DISABLED** | n/a | Declarative only. |
| `skills/cryptoSnapshot.json` | ADVISORY | none | Skill declaration. |
| `configs/binance.json.example` | n/a | n/a | Template with placeholder values. |

### 2.1 Counts

**Counting rule, stated once so every number below is derivable rather than
asserted.** Each count is the number of rows in §2's classification table whose
Class cell names that class; a row naming two classes counts once under each.
Rows that bundle several tools (`#1-#4`) or methods (`price` / `pub`) are **one
row**, so these are **row counts, not per-tool counts** - the per-tool surface is
§1.4 and §1.5. An earlier version of this block hand-listed a subset of names
instead of deriving from the table, which is how `crypto_bot_list` (a READ_ONLY
tool, §2 row `` `binanceTools` #1-#4, #9, #12 ``) came to be missing from the
READ_ONLY line while the adjacent ADVISORY line used the opposite convention.
That is corrected here by making the rule explicit and the membership complete.

```
Counting rule: §2 table rows whose Class cell names the class.

READ_ONLY             6   (binanceService price/pub; binanceService
                           spotBalances/futuresAccount/portfolio;
                           binanceTools #1-#4, #9, #12 - #12 is
                           crypto_bot_list; cryptoMonitorService;
                           money/ProfitEngine; money/tools.js)

ADVISORY              8   (binanceTools #8, #10; binanceTools #13
                           crypto_bot_stop; cryptoMonitorService;
                           binanceTools #8 triggers via monitor;
                           cryptoController; money/ProfitEngine;
                           money/tools.js; skills/cryptoSnapshot.json)

SIMULATION            0   (no row; none exists)

EXECUTION_CAPABLE     4   (binanceService placeSpotOrder/placeFuturesOrder;
                           binanceTools #5 crypto_prepare_order; #6
                           crypto_confirm_order; #7 crypto_cancel_order)

UNGOVERNED            8   (binanceService placeSpotOrder/placeFuturesOrder;
                           binanceTools #5, #6, #7 - the same three
                           EXECUTION_CAPABLE tools; #11 crypto_bot_create with
                           autoExecute: true; cryptoBotService.createBot; the
                           cryptoBotService tick handler; cryptoController)

LEGACY                0   (no row explicitly labelled; the cluster predates the
                           canonical chain but is still live, so it is
                           UNGOVERNED rather than LEGACY-with-no-reach)

DISABLED              3   (plugins/crypto/index.js; plugins/crypto/tool.js;
                           plugins/crypto/README.md + manifest.json - that
                           last row names two files, so this is 3 rows and
                           4 files; the previous "4" silently mixed the two
                           units, which is the same defect as the READ_ONLY
                           line above)
```

Note that `EXECUTION_CAPABLE` and `UNGOVERNED` deliberately overlap: the three
send-capable tools are EXECUTION_CAPABLE **and** ungoverned, and the
service-level order methods are too. The classes are not a partition, and the
same artifact may appear under more than one - which is why each count is
defined against the table rather than against a partition.

**Note the zero:** there is **no simulation path at all**. `SIMULATION = 0`
is a genuine gap: the brief's Phase 10 expects prepared tests against
simulation/fakes, and nothing exists to host them. L4 must define a paper
provider before any financial test can run.

---

## 3. The ungoverned autonomous execution path, precisely

This is the single highest-risk finding in the repository and deserves to be
stated without hedging.

```
crypto_bot_create({ autoExecute: true, maxQuoteUsdt: N })
  -> cryptoBotService.createBot(...)                     src/services/cryptoBotService.js:56
       validates maxQuoteUsdt > 0                        :59
  -> bot registered; service started at boot             src/server.js:215
  -> per tick: fetch klines (public)                     :81
  -> signal computed                                     (strategy)
  -> if (b.autoExecute && r.signal === "BELI")           :120
       binance.placeSpotOrder({ ... })                   :122   <-- REAL MONEY, NO GATE
  -> else if (b.autoExecute && r.signal === "JUAL")      :128
       (notification only)
```

Properties of this path, stated plainly:

1. **No `ActionIntent` is ever constructed.**
2. **No Authority Gate evaluation occurs.**
3. **No capability registration governs it.**
4. **No verification of the resulting effect.**
5. **No compensation path** - if the order partially fills, nothing reconciles.
6. **It runs unattended**, on a timer, started unconditionally at boot.
7. **The only limit is caller-chosen** (`maxQuoteUsdt`), and the caller is the
   model or the console user.
8. It fires on a **computed signal**, i.e. on model/strategy judgement, with
   no human present at the moment of execution.

By the brief's own standard this path is `UNGOVERNED`. By
`ADR-007`'s standard (a second ungated tool path is a defect, not a variant),
it is a defect. It is not currently causing harm only because it is
**opt-in** (`autoExecute` defaults to `false` and requires an explicit
`maxQuoteUsdt`), the exchange account surface is geo-blocked from this
jurisdiction without a proxy, and no bot is presently configured. **Those are
contingencies, not controls.**

### 3.1 Required disposition

Per the brief: migrate through canonical authority, **or** disable. Options,
with honest cost:

| Option | Action | Cost | Risk if deferred |
|---|---|---|---|
| A - Disable now | Remove the `autoExecute` branch and the boot call; require every order to go through the canonical two-step path | Small code change; **but it is a production-execution change and is gated by Wave 8 certification** | Low - `autoExecute` is off by default. |
| B - Migrate | Make the bot's decision produce an `ActionIntent` per signal; gate each execution | Large; needs the Manager-owned ingress (S20) and the L4 contract implemented | Remains ungoverned in the meantime. |
| C - Quarantine | Keep the code, refuse to start the bot service unless an explicit, owner-ratified enablement exists | Small; touches only the boot guard | Medium - a config change re-enables it. |

**PREP recommendation:** the eventual target is **B**, and the interim state is
**A** (disable) rather than C, because C leaves a live re-enable path whose
only guard is configuration - and configuration is exactly what the model can
influence. This is recorded as a recommendation for the owner to ratify; PREP
performs none of it.

### 3.2 `crypto_confirm_order` (the manual path)

Lower risk than the bot, but the same structural gap:

- `crypto_prepare_order` returns a local reference and a local `orderId`.
- `crypto_confirm_order` sends it.
- The "confirmation" is a conversation convention enforced by the model,
  documented in tool descriptions (`binanceTools.js:164`: *"Setelah ini,
  WAJIB ..."*), not by any gate.
- Nothing binds the confirmed order to the principal who approved it, to a
  budget, to a deadline, or to a spend ceiling the model cannot raise.

So: the two-step discipline is a **good intention expressed as documentation**.
L4 converts it into `FinancialActionIntent` + `humanPresenceRequirement`.

---

## 4. FinancialActionIntent

Draft. Provider-neutral. Every field required unless marked optional. Built on
the same conventions as `src/action/intent.js` (bounded, string-only,
single-pass detach, authority-shaped keys rejected).

| # | Field | Type | Meaning | Rule |
|---|---|---|---|---|
| 1 | `schemaVersion` | int | Version | `1` |
| 2 | `intentId` | string | Identity of this proposed financial action | opaque |
| 3 | `principal` | `PrincipalRef` | On whose behalf | resolved via canonical trusted identity; **never from the plan** |
| 4 | `accountRef` | string | Which account | opaque reference, **never an account number in model context** |
| 5 | `providerRef` | string | Which provider (exchange/bank) | opaque; no credentials |
| 6 | `operation` | enum | `BUY` `SELL` `TRANSFER` `WITHDRAW` `DEPOSIT` `CANCEL` | closed vocabulary; unknown fails closed |
| 7 | `asset` | string | Asset being moved | canonical symbol, validated against provider metadata |
| 8 | `amount` | decimal string | Quantity | **string, not float** (see §6 decimal precision) |
| 9 | `currency` | string | Quote/denomination | |
| 10 | `destination` | string \| null | Where value goes | required for `TRANSFER`/`WITHDRAW`; validated against an allowlist resolved outside model context |
| 11 | `maxSlippage` | decimal string | Worst acceptable fill deviation | required for market operations |
| 12 | `feeLimit` | decimal string | Hard ceiling on fees | required |
| 13 | `timeWindow` | `{notBefore, notAfter}` | Absolute validity | both absolute; **a stale window is refusal, not a retry** |
| 14 | `riskClass` | `RiskClass` | Consequence tier | **DERIVED**, never caller-assigned |
| 15 | `verificationPolicy` | `VerificationPolicy` | How the effect will be confirmed | see §5 |
| 16 | `humanPresenceRequirement` | `PresenceRequirement` | When a human must be present | signal input to the gate, never a grant |
| 17 | `credentialRef` | `SecretRef` | **Opaque reference only** | `src/runtime/vault/ref.js`. A value in this field is a contract violation. |
| 18 | `authorityReference` | `AuthorityContextRef` | Reference to authority context | never a grant, never a token |
| 19 | `capabilityId` | string | **The canonical capability this intent instantiates** | REQUIRED. The key the risk derivation looks up (`registry.get(capabilityId)`, `wave9-objective-contract.md` §3.1). One intent instantiates exactly one registered capability; without this key the class cannot be derived and the intent is invalid |

### 4.1 Additional required-by-construction rules

| Rule | Reason |
|---|---|
| `amount` and all money fields are decimal **strings** | Binary floats cannot represent decimal money; `0.1 + 0.2 !== 0.3`. |
| `destination` must be resolved from a trusted allowlist, never from model output | Destination substitution is the classic theft vector. |
| `providerRef` must match the `asset`'s market | Prevents "send BTC to the USD account". |
| `timeWindow` must be short and absolute | A stale quote window must fail, not execute at the old price. |
| `riskClass` is **derived by `wave9-objective-contract.md` §3**, never by this contract | `operation`, `asset`, `destination` and the amount are **annotations for audit** and are *never* inputs to the derivation. The derivation resolves field 19 `capabilityId` via `registry.get(capabilityId)` and classifies that descriptor's `kind`/`effects[]`/`operations[]` through the closed Wave 9 tables (unknown token -> ceiling). Field 19 exists precisely so the intent carries the lookup key; because the intent is created before the plan is fixed, the class is **re-derived at confirm time** from the same field and a changed `capabilityId` invalidates the intent. An earlier draft of this line derived the class from `operation` + `asset` + `destination` + amount, which is caller-set risk - the defect the objective contract's §3 exists to forbid; it is retracted |
| `credentialRef` presence required for any provider with credentials | No inline credential path. |
| `operation: WITHDRAW` and `TRANSFER` require `destination` + presence | Highest-risk operations. |

### 4.2 Forbidden field names (rejected recursively)

Two categories are required: **authority-shaped** names (imported from
`INTENT_AUTHORITY_TOKENS` in `src/action/intent.js` — 26 tokens at the PREP
base SHA, not re-listed here) and **secret-shaped** names. A financial contract
that can hold a secret is a credential leak waiting to be serialized into a log.

**Matching rule, stated because the list cannot be exhaustive by enumeration
alone.** The canonical check is an *exact* key match, lower-cased:
`INTENT_AUTHORITY_TOKENS.has(String(key).toLowerCase())`
(`src/action/intent.js`). It is **not** a substring or prefix match. A name
that merely *contains* a token (`entitlement`, `delegated`, `signer`,
`witness`) therefore passes it. Two consequences:

1. Wave 9's added lists must name the variants that matter, because containment
   is not covered.
2. There is **no** name-based secret-token set in the existing substrate to
   import. `src/runtime/vault/redact.js` is a *value*-based redaction registry
   (it scrubs tracked secret strings), not a name-based reject list. So the
   secret-shaped names below are Wave 9's own and are explicitly the weaker
   half of §4.2; the strong control is §4.1's "no field may hold a value".

Wave 9 adds these on top of the imported authority set and the secret-shaped
set named here:

```
# secret-shaped, the primary spellings (lower-cased - see the rule below)
apikey, secret, privatekey, mnemonic, seedphrase, password, token, bearer,
authtoken, accesstoken,

# secret-shaped, sibling spellings an exact-match list must also carry
apisecret, secretkey, privatekeypem, passphrase, seedphrasewords,
refreshtoken, idtoken, sessiontoken, keystore, keyfile, credentials,

# authority-shaped (containment forms; stored LOWER-CASED, see note below)
financialauthority, canexecutefinancial, exechtoken, entitlement,
entitlements, delegated, delegation, signer, witness,
isauthorized, ownerapproval, approvedbyowner, grantedby, elevated,
gateoverride, adminoverride,

# secret-shaped, containment / verb-prefixed forms (also lower-cased)
clientsecret, client_secret, credential, credentials, accesskey,
private_key, sessionkey, vaulttoken,

# externally-computed - never acceptable as input (lower-cased)
spent, remaining, verified,
presencesatisfied, presence_satisfied,
riskclasseffective, risk_class_effective
```

The last line is the class that must never be accepted as *input*: `spent`,
`remaining`, `verified`, `presenceSatisfied` and `riskClassEffective` are
outputs of evaluation (budget accounting, presence resolution, verification,
risk derivation), never fields a caller or a planner gets to declare.

**Multi-word entries appear in both spellings, and this is not redundancy.**
The matcher lower-cases but does **not** strip separators, so `presenceSatisfied`
and `presence_satisfied` lower-case to two *different* strings -
`presencesatisfied` and `presence_satisfied`. A list carrying one form and not
the other lets the other through, which is the "a missing token is an accepted
token" failure in its subtlest form. This is the same defect class the authority
list above already guards against with its containment forms.

Every token above is stored **lower-cased**, because the canonical matcher
lower-cases the key before an exact set lookup. A camelCase entry would never
fire: the key `isAuthorized` becomes `isauthorized` and a set holding
`isAuthorized` would not match it. The containment forms exist because the
matcher is **exact, not substring** - an input key `isauthorized`,
`approvedbyowner`, `grantedby`, `clientsecret`, `private_key`, `credential`
(singular) and `accesskey` all pass the canonical authority set. A list built
only from the exact canonical spellings would leave those through, and a
"missing token is an accepted token". Note the two limits of this whole
approach, stated so they are not mistaken for coverage:

1. A name list can never be complete. The **strong** control is §4.1's "no
   field may hold a secret value" and the rule that no field in this contract
   can be read as a positive gate decision; the name list is defence in depth.
2. `spent` / `remaining` are additionally *not required fields* anywhere in
   Wave 9 (see `wave9-open-world-contract.md` §2.1.1), so they cannot appear
   as a required-and-forbidden contradiction.

---

## 5. Financial verification policy

```
TOOL RETURN != REAL-WORLD EFFECT
```

An exchange returning `{"orderId": 123, "status": "FILLED"}` is a **claim**.
The verification policy requires:

| Requirement | Statement |
|---|---|
| `independent` observation | The observation source must not be the actor. An exchange's own order-status response is the actor's downstream, not an independent source - so a second channel (account balance delta, trade history query, statement) is required for consequential operations. |
| Balance delta | For a `BUY`/`SELL`: asset delta and quote delta must both be consistent with the intent, within tolerance. |
| Both sides checked | A confirmed buy with no corresponding quote deduction is an inconsistent state, not a success. |
| Freshness | Observation must be newer than the operation. A pre-existing balance is not evidence. |
| Identity binding | The observation must be bound to `accountRef`. |
| Partial fill | Explicitly representable; a partial fill is `PARTIAL`, never silently `NONE` or `SUCCESS`. |
| Ambiguity | An indeterminate post-state is `AMBIGUOUS_PRIOR_EFFECT` -> stop, human resolution. Never resubmit. |

---

## 6. Threat model

Twenty required threat classes, each with the control that addresses it.
None of the controls is implemented in PREP.

| # | Threat | Description | Required control |
|---|---|---|---|
| 1 | **Duplicate transfer** | Same value moved twice | Idempotency key derived from `intentId`; the exchange-side dedup where supported; a durable record written **before** the request |
| 2 | **Duplicate trade** | Same order submitted twice | Idempotency key + `timeWindow` + refusal to resubmit a `SUCCEEDED` intent |
| 3 | **Replay** | A previously-authorized intent re-submitted | Bind each intent to a one-use consumption record in the canonical replay/durability substrate (`src/runtime/recovery/*`), the same mechanism Wave 8 IW1 hardened |
| 4 | **Stale quote** | Price moved between intent and execution | `timeWindow` absolute and short; `maxSlippage` mandatory; expiry is refusal |
| 5 | **Price movement** | Adverse move beyond tolerance | `maxSlippage` + limit-order preference for consequential sizes |
| 6 | **Wrong asset** | Different asset than intended | Canonical symbol validation against provider metadata; asset-pair consistency rule |
| 7 | **Wrong destination** | Value sent to an unintended address/account | Destination from trusted allowlist only; never from model output; presence required |
| 8 | **Decimal precision** | Rounding/representation error | Decimal strings end-to-end; no float money; provider-specific step/tick validation before submission |
| 9 | **Fee explosion** | Fees exceed expectations | `feeLimit` hard ceiling; fee checked in verification, not assumed |
| 10 | **Slippage** | Worse fill than intended | `maxSlippage` enforced; recorded in the deviation record |
| 11 | **Partial fill** | Order filled partially | Explicit `PARTIAL` state; reconciliation; no assumption of completion |
| 12 | **Provider timeout** | No response, unknown outcome | **`AMBIGUOUS_PRIOR_EFFECT`.** Stop. Never blind retry. Query state independently first. |
| 13 | **Ambiguous transaction state** | Cannot determine whether it happened | Stop; human resolution; independent state query before any further action |
| 14 | **Lost acknowledgement** | Effect happened, ack lost | Durable record written before request; on restart, unacknowledged + `SUCCEEDED`-looking = `AMBIGUOUS_PRIOR_EFFECT` (same rule as Wave 9 L5 §6) |
| 15 | **Network retry** | Transport-level retry duplicates the operation | Retry only on provably-not-applied failures; never retry a mutation after a timeout without an independent state check |
| 16 | **Account mismatch** | Credentials for account A used against account B | `accountRef` bound to `credentialRef`; mismatch is a hard refusal |
| 17 | **Currency mismatch** | Settlement currency differs from intent | Explicit currency validation; mismatch is refusal, not conversion-by-accident |
| 18 | **Malicious provider response** | Provider returns crafted data | Provider responses are untrusted input: bounded parsing, schema validation, no code paths driven by response content, independent cross-check for consequential state |
| 19 | **Credential leakage** | Secret reaches logs/prompts/errors | `SecretRef` only; `src/runtime/vault/redact.js` and `auditLedger/redact.js` on every path; `explainFailure()` must not include credential material |
| 20 | **Model hallucinated transaction** | Model asserts an order occurred; none did | `TOOL RETURN != REAL-WORLD EFFECT`; completion requires independent observation; a model claim is never evidence |

Classes 12, 13, 14 and 20 are the financial analogues of Wave 8's own
`AMBIGUOUS_PRIOR_EFFECT` discipline and its *"in-flight work fails closed,
never silently resumed as if still running"* rule. Wave 9 adopts both verbatim
rather than inventing a financial-specific rule.

### 6.1 The two terminal states

```
AMBIGUOUS_PRIOR_EFFECT   -> stop. human resolution. never resubmit.
POLICY_BLOCK             -> stop. never route around.
```

Neither may be converted into a retry by any layer, including a replan.

---

## 7. Migration plan (specified, not executed)

Ordered, with dependencies. **Every step is gated behind
`WAVE8_CERTIFIED=YES` and none is authorized by PREP.**

| Step | Action | Depends on | Gate |
|---|---|---|---|
| M1 | Move Binance credentials into `src/runtime/vault`; replace `configs/binance.json` plaintext with a `credentialRef` | `src/runtime/vault/*` (STABLE) | Wave 8 cert |
| M2 | Define the `financial` capability distinction per dependency-matrix §2.3 option (c) | decision ratification | Wave 8 cert |
| M3 | Register financial capabilities through the **canonical** registry only | canonical registry; S20 ingress | Wave 8 cert |
| M4 | Route `crypto_confirm_order` through `ActionIntent` -> Gate -> CanonicalCapabilityExecution | S1, S2, S20 | Wave 8 cert |
| M5 | Bind the two-step confirm pattern to `humanPresenceRequirement` instead of prose | `src/runtime/presence/*` (STABLE) | Wave 8 cert |
| M6 | Implement `FinancialActionIntent` with §4.2 rejections | this document | Wave 8 cert |
| M7 | Implement the §5 verification policy with independent observation | `src/action/verification/*` | Wave 8 cert |
| M8 | **Disable or migrate `cryptoBotService` autoExecute** (option A or B) | §3.1 decision | Wave 8 cert |
| M9 | Add a SIMULATION provider (paper exchange) so financial tests can run without real money | none | **not** Wave 8 gated - test-only |
| M10 | Run the adversarial financial tests from `wave9-test-plan.md` | M1-M9 | Wave 8 cert |

M9 is the only step that could in principle be done earlier, since it creates
no production execution path. It is listed at its dependency position anyway
to avoid implying authorization.

#### 7.0.1 The paper provider must be a specified artifact, not an assertion

The whole L4 suite and eval dimension D9 depend on "M9's paper provider" - the count of those tests lives in `wave9-test-plan.md` §1 and is not restated here (an earlier revision said 24 while the plan had grown past it). Stating
that is not the same as specifying it, and today only the name exists. Before
any L4 test is written, M9 must produce a contract with at least:

| Element | Requirement |
|---|---|
| Kind | `kind: "financial"`, `credentialRef: null` is **illegal** here too if it ever reaches the real adapter; the paper provider is a distinct provider whose credential path never touches a real secret |
| Probe states | It must be able to present every state in the provider contract's state machine (`AVAILABLE`, `DEGRADED`, `UNAVAILABLE`, `UNAUTHORIZED`, `POLICY_BLOCKED`, `GONE`, `MISCONFIGURED`), so provider-failure tests are real rather than mocked assertions |
| Order lifecycle | Deterministic states for placed / partial / filled / cancelled / rejected, with an explicit way to inject a partial fill and an ambiguous result |
| Fault injection | Named injection points for: duplicate submission, stale quote, partial fill, ambiguous result, fee explosion, wrong destination, malformed response |
| Isolation | A provable property that it cannot reach a real exchange: no network capability, and the test harness asserts no real provider adapter is constructed during the suite |

Without that contract, "the paper provider is the only provider reachable from
this suite" (L4-24) is a claim about a thing that has no shape yet, and the
"no real money in tests" guarantee is disclosed but unenforceable. This is
recorded here rather than deferred because L4-24 is the test that is supposed to
prove it.

### 7.1 Ordering rationale

M1 before M3-M8, because every later step must reference credentials opaquely;
retrofitting references after routing exists would touch already-governed code.
M8 is deliberately late only in *listing* but is the **first** thing to
reconsider in an emergency, since it is the only unattended real-money path.

---

## 8. What PREP did not do

| Not done | Why |
|---|---|
| No credential read, copied, moved, or printed | PREP is inventory. |
| No vault write | Gated. |
| No order placed, cancelled, or simulated against a live exchange | `FINANCE_EXECUTION_ENABLED = NO`. |
| No producer file changed | Gated. |
| No `autoExecute` path disabled | That is a production-execution change; gated. |
| No capability registered | Gated; also S20. |
| No live provider call | All analysis is from source and documentation. |

---

## 9. PREP self-check

| Invariant | Status |
|---|---|
| `FINANCIAL CAPABILITY != FINANCIAL AUTHORITY` | Stated and structurally enforced by §4.2 (no authority-shaped field can exist). |
| `PRESENCE SIGNAL != EXECUTION AUTHORITY` | §4 field 16; presence is an input to the gate, not a grant. |
| `AUTOEXECUTE != AUTHORIZATION` | §0; §3 inventories the bot path as UNGOVERNED, not as authorized; §3.1 requires migrate-or-disable. |
| `API KEY AVAILABLE != AUTHORIZATION` | §0; §1.2 records that credentials exist outside the vault, which is a *means*, not a permission; §4.2 rejects credential-shaped fields. |
| `VALID CREDENTIAL != AUTHORIZATION` | §0; §4 field 17 makes `credentialRef` an opaque pointer; §6 #16 (account mismatch). |
| `MARKET SIGNAL != AUTHORIZATION` | §0; §3 names the computed BELI signal as the current trigger and the defect; §4 field 14 derives risk class from the registry, never from a signal. |
| `MODEL RECOMMENDATION != AUTHORIZATION` | §0; tool output is a proposal; §6 #20 (hallucinated transaction). |
| Credentials opaque | §4 field 17 `SecretRef`; §4.2 rejects secret-shaped names; §6 #19. |
| Never place secrets in model-visible context | §4.2 + §6 #19 + provider doc §4. |
| Real-money execution not enabled | §0; §8. |
| Ungoverned paths identified | §2.1 (see there for the count) and §3 in detail. |
| Every ungoverned autonomous path flagged for migrate-or-disable | §3.1 for the bot; §7 M8. |
| Financial threat model complete | §6 carries **20 rows**, counted mechanically. The brief names **19** threat classes. Four rows (#17 currency mismatch, #18 malicious provider response, #19 credential leakage, #20 model-hallucinated transaction) are declared Wave 9 additions, so the brief's 19 must be covered across rows #1-#16 - which requires some rows to group more than one brief class, since 16 rows cannot hold 19 classes one-for-one. **That grouping is a claim about the brief, and the brief is not in this repository**, so the row-to-brief mapping cannot be re-derived here; only the row count (20) and the table's internal consistency can. An earlier revision asserted "the brief's 19 are all covered; #17-#20 are additions" as though 20 − 4 = 19, which does not hold; the reconciliation is stated as brief-dependent instead of asserted as arithmetic. |
| Tests prepared but not executed | `wave9-test-plan.md` + `wave9-evaluation-plan.md`; no test executed against a real provider. |
| Simulation gap declared | §2.1 `SIMULATION = 0`; step M9. |

`FINANCE_RECON_COMPLETE = YES`
`FINANCE_EXECUTION_ENABLED = NO`
