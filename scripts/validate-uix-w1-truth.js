"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..", "docs", "uix-w1", "data");
const read = name => JSON.parse(fs.readFileSync(path.join(root, name), "utf8"));
const errors = [];
const canonical = read("l11_canonical_capability_inventory.json");
const reachability = read("l11_reachability_matrix.json");
const fingerprints = read("l11_capability_fingerprints.json");
const synthesis = read("l11_synthesis_catalog.json");
const surfaces = read("l11_user_surface_disposition.json");
const summary = read("product_truth_summary.json");
const features = read("product_feature_map.json");
const ownership = read("cross_domain_ownership_matrix.json");
const effects = read("cross_domain_effect_verifier_matrix.json");
const services = read("background_service_catalog.json");
const unresolved = read("unresolved_items.json");

const ids = canonical.records.map(r => r.id);
if (ids.length !== 42) errors.push(`canonical count ${ids.length} != 42`);
if (new Set(ids).size !== ids.length) errors.push("duplicate canonical capability IDs");
if (reachability.recordCount !== 42 || reachability.records.length !== 42) errors.push("reachability count mismatch");
if (fingerprints.records.length !== 42 || fingerprints.missingFingerprintRecords.length !== 0) errors.push("fingerprint coverage mismatch");
if (synthesis.candidates.length !== 12 || synthesis.finalDistinctSynthesisDesigns !== 8) errors.push("synthesis frozen count mismatch");
const expectedSurface = { USER_VISIBLE_FEATURE: 10, ADVANCED_OR_FORENSIC: 11, BACKGROUND_ONLY: 3, INTERNAL_ONLY: 18 };
for (const [key, value] of Object.entries(expectedSurface)) {
  if (summary.frozenTruth.surfaceDispositionCounts[key] !== value) errors.push(`surface ${key} mismatch`);
}
if (Object.values(summary.frozenTruth.surfaceDispositionCounts).reduce((a, b) => a + b, 0) !== 42) errors.push("surface sum mismatch");
const canonicalSet = new Set(ids);
for (const feature of features.records) for (const id of feature.canonicalCapabilities) if (!canonicalSet.has(id)) errors.push(`unknown feature capability ${id}`);
if (new Set(ownership.records.map(r => r.domain)).size !== ownership.records.length) errors.push("duplicate ownership domains");
if (!effects.unknownEffectOperations.length && !effects.conflictingEffectClassifications.length && !effects.consequentialWithoutAuthorityPath.length && !effects.requiredVerificationWithoutVerifierPath.length) {
  // Explicit empty arrays are required: absence would make a fail-closed result ambiguous.
} else errors.push("effect/verifier unresolved records");
if (services.records.some(r => !r.owner || !r.startOwner || !r.stopOwner)) errors.push("incomplete service owner record");
if (unresolved.items.length !== 3 || unresolved.items.some(r => r.blocksW1Freeze !== false)) errors.push("unresolved item policy mismatch");
if (summary.validation.brokenArtifactReferences !== 0 || summary.validation.sourceArtifactMismatches !== 0) errors.push("summary validation is not clean");

if (errors.length) {
  console.error(JSON.stringify({ ok: false, errors }, null, 2));
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({ ok: true, canonicalCount: ids.length, surfaceSum: 42, featureCount: features.records.length, ownershipCount: ownership.records.length, serviceCount: services.records.length }, null, 2));
}
