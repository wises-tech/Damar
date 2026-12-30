# Wave 9 - External Provider Abstraction

Status: **PREP - design DRAFT, not implemented**
Base SHA: `f397ce45480cb0fdd972e41914edcb132995a25e`
Lane: W9-L6 (brief Phase 8)

---

## 1. Purpose

Every lane that reaches outside this process goes through one provider-neutral
boundary. Today the repository has two unrelated, partial notions of
"provider":

| Existing | Scope | Gap for open-world work |
|---|---|---|
| `src/integrations/BaseConnector.js` + `IntegrationManager.js` | AI runtimes and a few HTTP/agent services | Constructor takes `apiKey` as a plain option; scope is chat/models/tools; no financial, device or cloud contract. |
| `src/providers/{aiProvider,ollamaProvider,openRouterProvider}.js` | AI model providers only | `aiProvider.js` is a one-line re-export of the OpenRouter path. |

Wave 9 defines **one contract** covering web services, APIs, external
applications, financial providers, communication platforms, devices and cloud
services.

Two laws from the brief are absolute:

```
PROVIDER AVAILABILITY IS NEVER ASSUMED.
PROVIDER FAILURE MUST PRODUCE EXPLICIT STATE.
```

---

## 2. What is genuinely reusable (and therefore must not be reinvented)

`src/integrations/BaseConnector.js` already encodes two of the properties
Wave 9 needs, and they should be promoted rather than re-created:

1. **Failure is a result, not an exception.** Its header: *"mengembalikan
   `{ online, latency, version?, detail? }` dan TIDAK boleh melempar - status
   'mati' adalah hasil yang sah, bukan kegagalan"* ("must return
   `{online, latency, version?, detail?}` and must NOT throw - a 'dead' status
   is a valid result, not a failure").
2. **Capability by structure, not by claim.** `capabilities()` derives
   `{chat, stream, models, tools}` from whether the corresponding method
   exists. A provider cannot *declare* a capability it does not implement.

That second pattern is the existing, working form of
`CAPABILITY != AUTHORITY` at the provider layer. Wave 9 adopts it.

What must change: `BaseConnector` accepts `apiKey` directly. Under the
brief's credential rule that is not acceptable for any provider whose
credential is consequential. Wave 9 providers take a `SecretRef`.

---

## 3. The provider contract

```
ExternalProviderContract {
  schemaVersion: 1
  providerId:    string          # stable identifier. Not a secret, not a URL credential.
  kind:          "web-service" | "api" | "external-application" | "financial"
               | "communication" | "device" | "cloud"
  label:         string          # display only
  credentialRef: SecretRef | null   # src/runtime/vault/ref.js. NEVER a value.
                                    # Nullability is PER KIND - see §3.2.
                                    # REQUIRED (non-null) for kind "financial".
  constraints:   [ ProviderConstraint ]   # from wave9-open-world-contract.md §6
  bounds:        { requestTimeoutMs, maxResponseBytes, maxConcurrency }
}
```

Required methods (structural, mirroring `BaseConnector.capabilities()`):

| Method | Returns | Rule |
|---|---|---|
| `probe()` | `{ state, latencyMs, detail?, at }` | Must not throw. |
| `capabilities()` | structural derivation, as in `BaseConnector` | Derived, never declared. |
| `explainFailure()` | bounded human-readable string | Required whenever state is not `AVAILABLE`. |

### 3.1 Provider state machine

```
UNKNOWN  --probe--> AVAILABLE
UNKNOWN  --probe--> UNAVAILABLE
UNKNOWN  --probe--> DEGRADED
UNKNOWN  --probe--> UNAUTHORIZED
UNKNOWN  --probe--> POLICY_BLOCKED       # e.g. jurisdiction restriction
UNKNOWN  --probe--> GONE                 # endpoint absent, not merely down
UNKNOWN  --probe--> MISCONFIGURED        # missing/invalid credentialRef resolution

AVAILABLE --freshness-expiry--> UNKNOWN     # a stale observation is not knowledge
DEGRADED  --freshness-expiry--> UNKNOWN
UNAVAILABLE --re-probe--> UNKNOWN
UNAUTHORIZED --re-probe--> UNKNOWN          # re-probe is allowed; retrying the
POLICY_BLOCKED --re-probe--> UNKNOWN        #   *operation* is not (rules 2 and 3)
GONE --re-probe--> UNKNOWN                  # only if the endpoint is expected back
MISCONFIGURED --config-change--> UNKNOWN    # after the credentialRef resolves;
                                            # NOT terminal - but it does not
                                            # self-heal without a change
```

Two notes on the second block. A **freshness expiry** returns a provider to
`UNKNOWN`, and `UNKNOWN` is not usable (rule 1), so an expired availability is
never availability - a state machine that probes once and treats the answer as
permanent would be the "provider availability is never assumed" failure in a
different shape. And `MISCONFIGURED` is the one state with **no** `--re-probe-->`
edge, deliberately: re-probing a provider whose credential does not resolve
cannot change the answer. It leaves only when the configuration *changes*
(`--config-change-->`), which is why the edge is named for the change rather
than the retry. It is not terminal for the process lifetime, but it does not
self-heal.

| State | Meaning | Consequence for a plan |
|---|---|---|
| `UNKNOWN` | never probed, or probe result expired | **Not usable.** Treated as unavailable. |
| `AVAILABLE` | probed within freshness window | Usable, subject to normal authority. |
| `DEGRADED` | reachable, but slow/partial/rate-limited | **Not usable by default.** Usable only when the *node* carries an explicit `toleratesDegraded` acknowledgement (see rule 5); recorded either way. |
| `UNAVAILABLE` | probed and not reachable | `PROVIDER_FAILED` termination condition. |
| `UNAUTHORIZED` | reachable, credential rejected | Not retryable without a credential change. **Never** auto-retried. |
| `POLICY_BLOCKED` | reachable, refused by policy/jurisdiction | `PROVIDER_FAILED`; no fallback to a different provider without a new objective. |
| `GONE` | endpoint no longer exists | Distinct from transient failure; do not retry. |
| `MISCONFIGURED` | `credentialRef` does not resolve | Configuration error; surfaced to the principal, never silently degrading. |

Five rules that matter:

1. **`UNKNOWN` is not `AVAILABLE`.** A provider never probed is not usable.
2. **`UNAUTHORIZED` is not retryable.** Retrying an auth failure is how
   accounts get locked.
3. **No silent provider substitution.** If a plan names provider A and A is
   `POLICY_BLOCKED`, the plan does not quietly use B - even if B is
   equivalent. Substitution is a plan change, requiring a replan.
4. **Every non-`AVAILABLE` state must be explainable.** `explainFailure()` is
   required, bounded, and must not leak credential material.
5. **`DEGRADED` fails closed unless the node declares tolerance.** Every other
   state has a determinate disposition; `DEGRADED` is the only conditional one,
   and leaving the condition to the node's discretion would make usability a
   judgement call rather than a contract. So the node must carry an explicit,
   bounded `toleratesDegraded: true` acknowledgement in its `PlanNode`, and the
   absence of that field means **not usable**. The acknowledgement is a
   declaration about the node's requirements, not a permission, and it cannot
   upgrade any other state.

### 3.2 When `credentialRef` is required, and when `null` is legal

The contract type is `SecretRef | null` because not every provider
authenticates: a public-data host legitimately carries no credential. Requiredness
is therefore a **per-kind rule**, not a property of the field:

| `kind` | `credentialRef` | Rationale |
|---|---|---|
| `financial` | **REQUIRED (non-null)** | Every financial provider authenticates. A financial provider declaring `null` is a contract violation and fails closed; this is the L4 gap §4.1 names. |
| `cloud` | **REQUIRED (non-null)** | Cloud APIs authenticate. |
| `api`, `web-service` | optional | May be public/keyless (e.g. public price feeds). |
| `communication`, `device`, `external-application` | optional | Depends on the provider; declared by its own constraint. |

A provider that needs a credential but declares `null`, or whose declared
credential fails to resolve, is `MISCONFIGURED` (§3.1) - never silently usable.
So the honest statement is: the **field** is nullable, the **capability** is
not optional for the kinds that authenticate, and the rule is enforced per kind
rather than by the type. §4.1's "required rather than optional" refers to this
per-kind rule and to `financial` in particular.


### 3.3 Concrete evidence this matters here

`src/services/binanceService.js` already documents, in comments, a real
provider-behaviour class that this contract must formalize:

- `api.binance.com` returns **HTTP 403 from some jurisdictions, including
  Indonesia**; account and order calls require a configured proxy.
- Public price data is reachable via `data-api.binance.vision` and is *not*
  geo-blocked, so price monitoring keeps working when account/order calls
  fail.
That is precisely `POLICY_BLOCKED` for the account path and `AVAILABLE` for
the data path - and it is modelled as **two `ExternalProviderContract` entries**,
not one provider with two surfaces. **The shape above has no surface member, and
an earlier revision of this paragraph plus test row `L6-11` asserted per-surface
state that nothing in this contract defines** - a `probe()` returns one state per
provider (§3.1). Two entries is the expressible model today: `binance-data`
(`AVAILABLE`) and `binance-account` (`POLICY_BLOCKED`), each probed and reasoned
about independently, which is what a plan actually needs. Adding a per-surface
shape is a design change for the implementation phase, not a PREP claim.

## 4. Credential handling

```
Credentials must be opaque references. Never place secrets in model-visible context.
```

| Rule | Statement |
|---|---|
| Reference only | Providers receive a `SecretRef` (`src/runtime/vault/ref.js`), never a value. |
| No value in contract | The contract has no field capable of holding a secret value. |
| No value in plan | A plan graph, objective or affordance view carries `credentialRef`, never a value. |
| No value in logs | `SecretRef` is explicitly designed to be safe to log; values are not. `src/runtime/vault/redact.js` and `src/runtime/auditLedger/redact.js` already exist for the redaction path. |
| Resolution is a runtime act | Resolving a `SecretRef` to a value happens at the moment of use, inside the driver, not in the planner and not in model context. |
| Not model-visible | A resolved credential never enters prompt context, tool arguments, or model-visible telemetry. |

### 4.1 The concrete gap at the base SHA

`src/services/binanceService.js` reads credentials directly:

```
configs/binance.json  (plaintext, gitignored)  -> JsonStore
process.env.DAMAR_BINANCE_KEY / _SECRET        (fallback)
```

and `mask()` masks only the *display* view (`configView()`), while the raw
value flows into the HMAC signing path. `BaseConnector` also takes `apiKey` as
a plain constructor option. Neither uses `src/runtime/vault`.

This is the single largest credential-hygiene gap Wave 9 must close in L4,
and it is the reason `credentialRef` is a **required** contract field for
financial providers rather than an optional one (§3.2).

---

## 5. Provider kind coverage

| Brief's kind | Contract `kind` | Existing partial | PREP note |
|---|---|---|---|
| web services | `web-service` | `BaseConnector` (`kind: "service"`) | Extend; do not fork. |
| APIs | `api` | `BaseConnector.probeHttp`, `plugins/http/services/HttpClient` | Reuse the HTTP client; do not add another. |
| external applications | `external-application` | `IntegrationManager` connectors (`AgentConnector`, `HermesConnector`, `OpenClawConnector`) | Reuse `IntegrationManager` as the registry of providers. |
| financial providers | `financial` | `src/services/binanceService.js` (ungoverned) | Highest risk. See `wave9-financial-execution-prep.md`. |
| communication platforms | `communication` | Telegram/WhatsApp paths (`src/channels/**`, `docs/telegram.md`) | Must route through canonical ingress, not a direct send. |
| devices | `device` | `src/integrations/**`, device identity W8_PENDING | Device identity is `W8_PENDING`; `DEVICE PRESENCE != ROOT IDENTITY`. |
| cloud services | `cloud` | none | New; availability never assumed. |

---

## 6. Non-goals

`ExternalProviderContract` does NOT:

- grant authority
- carry a credential value
- define provider-specific authority semantics
- permit silent substitution between providers
- permit a provider to declare its own capabilities
- turn a provider response into verified state (that is L7's job)

### 6.1 Provider response is not verified state

```
PROVIDER RESPONSE != VERIFIED STATE
```

A provider returning `{"status":"ok"}` is a **claim**. L7 verifies the
effect against an independent observation. A provider that is the only
observer of its own effect cannot satisfy an independent verification
requirement - see `wave9-architecture.md` §3 and the L7 contract in
`wave9-test-plan.md`.

---

## 7. PREP self-check

| Invariant | Status |
|---|---|
| Provider availability never assumed | Enforced: `UNKNOWN` is not usable (§3.1 rule 1). |
| Provider failure produces explicit state | Enforced: eight-state machine; `explainFailure()` required. |
| No provider-specific authority semantics | Enforced: §6 non-goals; the provider has no authority vocabulary. |
| Credentials opaque | Enforced: `credentialRef: SecretRef` only; §4. |
| `credentialRef` required for authenticating kinds | Enforced: §3.2 - non-null required for `financial` and `cloud`; `null` legal only for kinds that do not authenticate. A `financial` provider declaring `null` is a contract violation and fails closed. |
| No secrets in model-visible context | Enforced: §4 "not model-visible"; resolution is a runtime act inside the driver. |
| Reuse over reinvention | Enforced: `BaseConnector`'s failure-as-result + capability-by-structure patterns promoted; `SecretRef`, `redact.js`, `HttpClient` reused. |
| No silent provider substitution | Enforced: §3.1 rule 3. |
| `DEGRADED` is not usable by default | Enforced: §3.1 rule 5 - requires an explicit per-node `toleratesDegraded` acknowledgement; absence means not usable. |
| Consequential credential providers use the vault | Enforced: §4.1 names the concrete gap. |

`PROVIDER_ABSTRACTION_COMPLETE = YES` (draft complete; not implemented).
