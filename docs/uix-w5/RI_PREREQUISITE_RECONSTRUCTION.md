# UIX-W5-RI prerequisite reconstruction — incomplete

Date: 2026-10-04. Start SHA: `8e711f7031346e61dfa8c45de95462977f4489e1`.

## Decision

`UIX_W5_RUNTIME_INTEGRATION_PREREQUISITE_CANDIDATE=NO`.
No RI product implementation was made. The required four blockers reproduce, but B2 and the notification half of B4 are not merely missing production composition: their required canonical domain owners/consumers were not found in the starting source. Building them would require new domain state/semantics rather than adapters over existing truth. This conflicts with this phase's composition-only mandate. This report follows the material-gap rule (§68); it does not certify RI or resume W5.

The next continuation needs a resolved canonical-domain prerequisite for arbitrary action approval and notification policy/results. Existing evolution ratification must not be relabelled as arbitrary action approval; cognitive attention priority must not be relabelled as notification delivery policy. A route with an empty fabricated inbox would not satisfy the requested production proofs.

## Checkpoint gate and isolation

`git merge-base --is-ancestor 053880e0c7a4043af086b9f610f316e05e6b6d7c 8e711f7031346e61dfa8c45de95462977f4489e1` returned 0. Exact diff: one added file, `docs/uix-w5/W5_CONTINUATION_INTEGRATION_BLOCKERS.md`, 35 inserted lines. Its contents are investigation/evidence only. Product, tests, config, dependency declarations, lockfile and frozen artifacts did not change in that checkpoint.

Created branch `uix-w5-runtime-integration` and worktree `C:/Workspace/Damar-uix-w5-ri` at the required SHA. Initial porcelain status was empty. Unrelated dirty changes in the primary worktree were observed and left untouched. Graphify query ran as required by AGENTS.md; its generated query stamp was restored before commit. No source was modified, so graph rebuild was unnecessary.

## Source-backed blocker reconstruction

| Blocker | Root cause | Implementation/status |
|---|---|---|
| B1 | `src/manager/internal/managerBootstrap.js:1101-1104` explicitly leaves advisory cognition unintegrated (`planner: null`). Non-action handling at 709-723 returns a generic completion, discarding any response content. `src/runtime/sessionContinuity/transportPeer.js:105-110` fails console continuity closed because production does not bind its runtime-owned peer. | Confirmed; no planner or browser binding mounted. |
| B2 | W4 CommandClient sends `/api/ui/commands`, but its only source occurrence is the client. Production Manager ingress registers MESSAGE and ACTION_REQUEST only. The bus models APPROVAL_RESPONSE as inert transport data, not a pending approval owner or decision consumer. | Confirmed; domain prerequisite missing as well as ingress. |
| B3 | `makeMissionIntelligence` and `makeOpenWorldOps` source references are confined to their factory declarations/internal composition. No production factory caller/read mount exists. | Confirmed; no mission composition mounted. |
| B4 | Notification identity references in production source occur only in W4 projection helpers. DCD factory references occur only in their defining modules. No production policy/result owner or DCD composition/read mount exists. | Confirmed; notification domain prerequisite missing and DCD unmounted. |

### B1 conversation architecture

Existing route foundation: RuntimeHost/RuntimeCore lexical composition → InteractionBus → managerIngressInternal MESSAGE handler → canonical Manager → action-runtime authentication → advisory cognition branch or ActionIntent/authority/actuation/verification. MESSAGE starts a canonical stream and emits FINAL/COMPLETE. It is not a mounted browser conversation route producing assistant text or token deltas.

Canonical continuity exists in `src/runtime/sessionContinuity`; the ingress captures the admission incarnation and commits terminal outcomes against it. The existing ChannelManager/history seam records turns under canonical dsc identity. Transport ses identity and dsc continuity identity are distinct. Voice's runtime-owner binding is private; console is explicitly unsupported. No new conversation IDs, history owner, stream implementation or peer trust mint was created.

The null planner is an explicit Lane-5-V1 omission, not a missing import or accidental constructor value. Simply assigning a planner cannot close B1: response projection, authenticated continuity admission and streaming still need implementation and proof. Planner resolution remains UNRESOLVED. Conversation identity/continuity domains exist, but browser continuity, reconnect deduplication and a working conversational answer have not been established.

### B2 material prerequisite RI-G1

Finding began PENDING_REPRODUCTION; final classification CONFIRMED_MISSING_GENERIC_ACTION_APPROVAL_DOMAIN_PREREQUISITE.

`src/runtime/interactionBus/payloads.js:356-361` validates approvalRequestId as an interaction ID and carries approve/reject/note. `docs/architecture/INTERACTION-BUS-V0.md:289-293` explicitly states approval data is carried verbatim and a future authority subsystem independently validates. Neither supplies approval creation, canonical pending state, expiry, terminal decision immutability, consumption or durable decision audit.

`src/action/gate.js:23-27` includes OWNER_CONFIRMATION_REQUIRED. `src/action/bootstrap.js:512-515` can return it; `src/manager/internal/managerBootstrap.js:814-833` treats every non-ALLOW decision as terminal AUTHORITY_DENIED. It does not create an approval request, suspend pending work or consume an approval response.

Existing `src/authority/registry.js:672-750` ratify binds an evolution proposal revision/digest and requestedAuthority to owner ratification; `src/authority/model.js:227-244` uses ratificationId/proposalId and APPROVED/REJECTED. Those are real governed semantics, but not the requested arbitrary action approval identity/lifecycle. Goal grantApproval records an opaque approval reference and standing-approval checks; mission activate/resume accept ownerApproval flags. Neither is a generic approval inbox with command replay/expiry/conflict handling. Adapting a UI click to these flags would invent authority semantics.

Executable diagnostic: constructed the real Manager ingress registration over the real InteractionBus, with a sentinel Manager that must never run. Two handlers register. A schema-valid APPROVAL_RESPONSE is accepted as transport input then ends FAILED, with zero Manager calls. This isolates the missing consumer; it is deliberately not production acceptance or an injected planner success. Source-wide searches independently confirm the missing endpoint and owner. Reproducer and machine output are archived externally.

### B3 mission architecture

Canonical owner is `src/cognition/mission`, not Lab. makeMissionStore prefixes the existing ACC getKv/putKv substrate and maintains mission indexes. Mission create persists the supplied stable missionId, label, source, scope, budget and lifecycle timestamps. Active/paused/blocked/completed transitions are domain-owned. Completion requires t1Ref. The domain does not provide percentage, ETA, fake steps or a canonical waiting approval ID suitable for R6. A projection must preserve those absences. No source domain or mission state was changed.

`src/lab/MissionEngine.js:6-10` explicitly declares ISOLATED_LEGACY and identifies cognition mission as canonical. Its legacy HTTP execution routes were not used or revived.

### B4 material prerequisite RI-G2 and DCD

Finding began PENDING_REPRODUCTION; final classification CONFIRMED_MISSING_NOTIFICATION_POLICY_RESULT_DOMAIN_PREREQUISITE.

`src/ui-platform/projections.js:4` consumes notification ID, delivery/acknowledgement state, urgency, sensitivity, source event and target surfaces. It does not produce canonical notification records. Full source search for notification_id/notificationId finds this helper only. Its defaults do not establish backend policy or current truth.

`src/cognition/attention/policy.js` assigns cognitive work priority P0_SAFETY through P4_BACKGROUND; scheduling maps those classes to Resource Governor priority. This is work scheduling, not notification identity/delivery/interruption/sensitivity policy. `src/services/embodimentDrivers.js:111` notificationDriver performs governed WhatsApp broadcast; its execution observations and transport message IDs are not canonical surface notification policy records. Neither can be substituted without new policy/state ownership.

DCD canonical detection engine exists in `src/cyber/intelligence/index.js`. It owns incidentId, initial HYPOTHESIS_OPEN, riskLevel, sourceKind, summary, evidence and history; authorizedAction stays null, and transition closure is enforced. `src/cyber/state/index.js` is a disposable knowledge-graph projection, explicitly not canonical history. Both factories have no production source callers. No DCD execution endpoint was added. Incident and notification IDs were not merged.

## Canonical ownership and production route matrix

| Domain | Existing canonical seam | Production surface route at stop | Owner/authority boundary |
|---|---|---|---|
| Conversation | Manager/InteractionBus, continuity domain, ChannelManager history | Required browser route absent | Surface cannot mint continuity or authority |
| Arbitrary action approval | Bus payload/route vocabulary; gate confirmation verdict | `/api/ui/commands` absent; generic domain consumer absent | Decision cannot be treated as grant or execute directly |
| Mission | cognition mission over ACC KV | Production mission read absent | Read model must not own lifecycle |
| Notification | W4 projection contract; attention and broadcast are different domains | Policy-result projection/owner absent | Surface cannot decide policy |
| DCD | Detection engine, cyber state projection | Production DCD read absent | Detection/confirmation never authorize action |

No mounted route can be declared runtime-reachable/tested/authenticated from this work. Existing console tokenGuard remains unchanged; W4 AUTH_SESSION_IMPLEMENTATION_CLASS remains CLIENT_BOUNDARY_ONLY. No server binding changed, and no second server/router/ApiClient/cache/subscription/command architecture was introduced.

## Awareness

Existing `/api/v1/console/matadewa/surface`, `/status`, `/health`, `/near` routes are in `src/routes/api/v1/console.js:402-408`, backed by mataDewaController/service and the existing console tokenGuard. This is source discovery for W5 continuation, not a new lane or a live browser proof. No fifth awareness defect was inferred or implemented.

## Verification and limits

Existing `tests/interactionBus/routing.test.js` and `payloads.test.js` ran twice: each 20 total, 20 pass, 0 fail, 0 skip, 0 cancelled. They verify inert approval payload/routing contracts; they do not close RI. No tests were added/removed and no test-universe total was inferred from this subgroup.

Production-composition targeted runs, R1-R10 scenarios, deterministic smoke, native Edge smoke, build repetitions, validator repetitions and complete whole-suite runs were NOT_RUN. They cannot establish acceptance while the necessary canonical paths do not exist. Dependencies were not normalized and sqlite3 availability was not measured for this documentary stop. The historical 4661/4626/26/9/0 baseline is retained as historical only; exact final totals/failure signatures are NOT_REMEASURED. No candidate-caused failure count is claimed as zero without measurement.

Conversation continuity, approval authority round trip/audit, mission read, notification read, DCD read and cross-domain identity proofs remain NOT_ESTABLISHED. Resource cleanup and native fetch regression are NOT_REVERIFIED; no new runtime resources were created by the diagnostic. Frozen W4 closure tests were not rerun. Source/artifact preservation is independently verified by the final diff; it is not fresh runtime certification.

## Preservation, findings and next phase

Only this new RI evidence document is committed. Product source, tests, config and W5 Presence are unchanged. Frozen W1-W4 artifacts are unchanged. Retired systems and unrelated Pandawa/Developer Workspace/Damar Browser/terminal UI were not implemented. No new canonical store or authority path exists.

Four original blockers remain open. Two additional root-cause prerequisite findings (RI-G1, RI-G2) are confirmed within B2/B4; they do not establish a fifth composition lane. P0/P1/P2 full candidate assessment is NOT_ASSESSED. No audit-ready candidate exists.

NEXT_REQUIRED_PHASE=UIX_W5_RUNTIME_INTEGRATION_PREREQUISITE_CONTINUATION

Resolve the canonical approval and notification prerequisites within explicit scope before claiming adapter-only closure. Continue B1/B3/DCD composition and the full requested verification matrix in that continuation. Do not resume W5 UI or W6 from this checkpoint.

UIX_W5_RUNTIME_INTEGRATION_PREREQUISITE_CERTIFIED=NOT_DECLARED
