'use strict';
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const ownership = require(path.join(root, 'data/uix-w4-ownership.json')); const routes = require(path.join(root, 'data/uix-w4-routes.json')); const components = require(path.join(root, 'data/uix-w4-components.json'));
const errors = [];
function unique(items, key, label) { const seen = new Set(); for (const item of items) { const value = item[key]; if (seen.has(value)) errors.push(`duplicate ${label}: ${value}`); seen.add(value); } }
unique(ownership.modules, 'module_id', 'module id'); unique(routes.routes, 'route_id', 'route id'); unique(components.components, 'component_id', 'component id');
for (const mod of ownership.modules) { if (!mod.canonical_owner || !mod.responsibility || !mod.current_future_classification) errors.push(`incomplete module manifest: ${mod.module_id}`); }
for (const route of routes.routes) { if (route.current_future_classification === 'DESIGNED_FOR_IMPLEMENTATION' && route.implementation_state === 'implemented') errors.push(`future route overclaim: ${route.route_id}`); if (route.route_id.includes('terminal') && route.implementation_state === 'implemented') errors.push(`terminal websocket overclaim: ${route.route_id}`); }
for (const component of components.components) { if (component.implementation_state === 'designed_for_implementation' && component.test_status !== 'future') errors.push(`future component test overclaim: ${component.component_id}`); if (!component.semantic_contract_ref) errors.push(`missing semantic contract ref: ${component.component_id}`); }
for (const mod of ownership.modules) if (mod.state_ownership === 'canonical backend state') errors.push(`state ownership violation: ${mod.module_id}`);
const tokenContract = require(path.join(root, 'docs/uix-w3/SEMANTIC_DESIGN_TOKENS.json')); const tokens = new Set(tokenContract.tokens.map((x) => x.token_id));
for (const name of ['surface.interaction', 'focus.visible', 'status.warning']) if (!tokens.has(name)) errors.push(`missing semantic token: ${name}`);
if (routes.routes.some((r) => r.entity_type === 'gateway' && r.route_id.includes('agent'))) errors.push('Model/Agent Gateway collapse');
for (const p of ['Legacy Console', 'OpenClaw', 'Hermes']) { if (fs.readFileSync(path.join(root, 'data/uix-w4-routes.json'), 'utf8').includes(p)) errors.push(`retired dependency reference: ${p}`); }
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; } else console.log(`W4 validation passed: ${ownership.modules.length} modules, ${routes.routes.length} routes, ${components.components.length} components`);
