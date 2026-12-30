# Design token runtime

`tokens.js` translates every W3 semantic token record into `--damar-*` CSS variables. Values are centralized in the dark primary theme; roles remain semantic. Status/security/authority/provider/device meaning is not recreated in component-local raw colors. A future high-contrast theme can replace values without changing token IDs.
