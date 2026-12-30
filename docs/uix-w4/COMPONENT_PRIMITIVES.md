# Component primitives

`components.js` provides descriptors plus a real DOM renderer and cleanup handle for controls, surfaces, status/health indicators, overlays, progress, skeleton, empty/error/degraded states, code text, and hidden content. Higher-level W5/W6 contracts remain explicitly `DESIGNED_FOR_IMPLEMENTATION` in the component manifest. Components consume projections and emit intents; they do not store canonical backend state.
