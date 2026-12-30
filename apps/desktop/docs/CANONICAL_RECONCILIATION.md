# Canonical source reconciliation

Compared `git show HEAD:src/<path>` at 657293dc with manifest original hashes. Matching snapshot files were copied into repository `src/`.

The manifest `candidateOverlay` field contains metadata, but no file list or original hashes. No overlay entries could be reconciled from that field.

| Path | Manifest original SHA-256 | HEAD SHA-256 | Snapshot SHA-256 | Result |
|---|---|---|---|---|
| `ai/executors/RuntimeExecutor.js` | `f418fb17e6c20d8e4f13a9664c454646e44762f7397a9febb14382c41c5a213c` | `9fb3567746b8d35d6a18337085a5e36b2ac1d57d9ef3ad16573eea776bb6adb0` | `c49ec25c4f6b58ce20dc3cc163889d38fe8805a5485af5cd0bdea870bfd9cd01` | held |
| `cognition/attention/index.js` | `115c7c3f0eddc82c2a8a4924d1bde668a25ed2fdd3d1d25d803966717d27e497` | `115c7c3f0eddc82c2a8a4924d1bde668a25ed2fdd3d1d25d803966717d27e497` | `8906b90e073b66955d1bffc70e4ed4f6aa396a2a5a4e304d16dfcbf97304c240` | applied |
| `cognition/config/ACCConfig.js` | `48aa22a881fca677382654ae8c997a5a76826a91935f824516c471fa6be9bbc5` | `48aa22a881fca677382654ae8c997a5a76826a91935f824516c471fa6be9bbc5` | `457ad21bdfb960f1cbe341688b359e47160fdb2cece63d95daf13fbf6e776bbc` | applied |
| `cognition/core/envelope.js` | `2276b292ace7125e36608cf0aeecc4370c8e460a9c94d9e526cd4c7d540bdbf8` | `2276b292ace7125e36608cf0aeecc4370c8e460a9c94d9e526cd4c7d540bdbf8` | `4ff0fe4a5a55c041c11ed6cd3428c703a88a2479b66c3fa4b12a95681adfa3ca` | applied |
| `cognition/goals/records.js` | `a30d58ff56c69be3a7509a8ee25e382d1ff2013858510a447bf25bf7bb382493` | `a30d58ff56c69be3a7509a8ee25e382d1ff2013858510a447bf25bf7bb382493` | `aff5859bf339dd9e60058f9d04f5484dbc1ba9fe2f9e97dcc1e7b540c0f82e62` | applied |
| `cognition/prospective/records.js` | `382c8ff4e765fc7a148653dbfbf08d090e5a4807e1023f055a70c8f79fcbdc89` | `382c8ff4e765fc7a148653dbfbf08d090e5a4807e1023f055a70c8f79fcbdc89` | `1d57123f322a054f2d93040fc69cce7653b857a5cb2e05f7b6ae02f9a5c3c5bf` | applied |
| `cognition/simulation/index.js` | `fb3b36e82ed362c6311c45ee11c2139cbe121653390a7929f66e78614d749f4d` | `fb3b36e82ed362c6311c45ee11c2139cbe121653390a7929f66e78614d749f4d` | `b3dcb4d1c61e672713c2da86f9cc9198f95328c464139fb841af58c7f955e2db` | applied |
| `cognition/spatial/index.js` | `9aabf22ab63920a9a4c7059a47e3abf45175100ac0a7bcfeb2977b37d0a96262` | `9aabf22ab63920a9a4c7059a47e3abf45175100ac0a7bcfeb2977b37d0a96262` | `b63a1a63e043645770f0dcc26981bdae0e8cf3d90d7b5f6f598ee7c05c590067` | applied |
| `cognition/worldmodel/beliefAlgebra.js` | `c91158fd3691c6931bbc23348f49e3df1c9fde8da27b9de14af0f8489112ed50` | `c91158fd3691c6931bbc23348f49e3df1c9fde8da27b9de14af0f8489112ed50` | `04e03b37cb8556f308bfb77601878f7465d9374db9d2356273774b1e16786af6` | applied |
| `integration/canonicalRuntimeComposition.js` | `6c3ec3d1243e34a58a255c158f6aa980cc3e5b2a894d7db0a960f83928aa9742` | `6c3ec3d1243e34a58a255c158f6aa980cc3e5b2a894d7db0a960f83928aa9742` | `beacd644059eb396fe80659ccb822e43d3a5b4254919a3f483d31b3dda2ba070` | applied |
| `mataDewa/providers/http.js` | `68a9b0e8fb9568bbd891d5e5fbd1a40989051b9eed6b50f4e440a248a9a49838` | `68a9b0e8fb9568bbd891d5e5fbd1a40989051b9eed6b50f4e440a248a9a49838` | `85bb70b9bbdc9243a67d1893b2f66f7135392652cada88ae0a8f49d5abcfc03f` | applied |
| `services/opencodeTools.js` | `2c0f2ef1db4d1a931a338dd4a00cafcaa407c0a729c4003bc59f523a1c9e1f80` | `2c0f2ef1db4d1a931a338dd4a00cafcaa407c0a729c4003bc59f523a1c9e1f80` | `9b6dc07646c3fc9299f135b9b64b0efce4e48be2c57a7923716e020f883bc0df` | applied |

## ai/executors/RuntimeExecutor.js

```diff
--- HEAD/src/ai/executors/RuntimeExecutor.js
+++ snapshot/src/ai/executors/RuntimeExecutor.js
@@ -9,6 +9,7 @@
 const executorGrantDomains = new WeakMap();
 const executorRegistries = new WeakMap();
 const executorToolExecutors = new WeakMap();
+const executorShadowGuards = new WeakMap();
 
 /**
  * Menjalankan satu request AI sampai selesai, termasuk
@@ -39,6 +40,13 @@
         this.events = options.events ?? null;
 
         this.logger = options.logger ?? null;
+
+        const shadowToolGuard = options.shadowToolGuard ?? null;
+        const { isR8ShadowToolGuard } = require("../../core/safety/r8ShadowToolGuard");
+        if (shadowToolGuard !== null && !isR8ShadowToolGuard(shadowToolGuard)) {
+            throw new TypeError("invalid branded shadow ToolGuard");
+        }
+        executorShadowGuards.set(this, shadowToolGuard);
 
         const grantDomain = options.grantDomain ?? createInternalGrantDomain();
         if (!grantDomain || typeof grantDomain.isCanonicalInternalGrant !== "function" ||
@@ -105,6 +113,9 @@
      */
     startPlan(request) {
 
+        // Shadow runs must never create a production execution plan.
+        if (executorShadowGuards.get(this)) return null;
+
         try {
 
             const ExecutionPlan = require("../../agent/models/executionPlan");
@@ -126,6 +137,9 @@
     }
 
     checkpoint(plan) {
+
+        // Also suppress direct checkpoint(plan) calls from a shadow context.

```

## Resolution - RuntimeExecutor.js held item (2026-11-23)

Status: RESOLVED. The develop line is canonical for src/ai/executors/RuntimeExecutor.js. Verification on 2026-11-23 (develop df7e4683 after integration ratification): the raw SHA-256 of the file on develop equals the snapshot hash recorded above (c49ec25c...), i.e. the snapshot content - including the R8 shadow ToolGuard additions - was absorbed into develop through owner commits a0d8af51 and a279b615, plus develop's own evolution. The apps/desktop/core-snapshot copy is byte-identical and is a derived copy regenerated from src/, not a second source of truth. The table above is kept as the historical record of the comparison at 657293dc.
