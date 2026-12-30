"""Static source/contract evidence only; imports no canonical runtime modules."""
import hashlib
import json
import re
import sys
from pathlib import Path


root = Path(__file__).resolve().parents[1]
canonical = Path('C:/Workspace/Damar')
destination = Path(sys.argv[1])
files = ['src/app.js', 'src/routes/index.js', 'src/routes/api/v1/index.js', 'src/routes/api/v1/console.js',
         'src/controllers/mcpController.js', 'src/controllers/pluginController.js', 'src/mcp/configStore.js',
         'src/mcp/mcpClientManager.js', 'src/plugins/pluginRegistry.js', 'src/plugins/pluginManager.js',
         'src/manager/legacyBoundary.js', 'src/skillEngine/skillRegistry.js', 'src/skillEngine/skillLoader.js',
         'src/skillEngine/skillExecutor.js']
sources = []
for relative in files:
    file = canonical / relative
    data = file.read_bytes()
    sources.append({'path': str(file), 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()})
routes = []
for file in sorted((canonical / 'src/routes').rglob('*.js')):
    for line_number, line in enumerate(file.read_text(encoding='utf-8').splitlines(), 1):
        if re.search(r'router\.(get|post|delete|put|patch)\(', line) and re.search(r'/(mcp|plugins|skills)(?:[\W]|$)', line):
            routes.append({'path': str(file), 'line': line_number, 'declaration': line.strip()})
active = root / 'inherited-v53/src'
active_registry_refs = []
for directory in ['r6', 'r7', 'r7r3']:
    for file in sorted((active / directory).glob('*')):
        if file.suffix in ('.js', '.cjs') and re.search(r'require\([^\n]*(mcp|pluginRegistry|skillEngine)', file.read_text(encoding='utf-8')):
            active_registry_refs.append(str(file.relative_to(root)))
report = {'classification': 'STATIC_CANONICAL_CORE_ROUTE_AND_ACTIVE_COMPOSITION_CENSUS',
          'sources': sources, 'canonicalRouteDeclarations': routes,
          'activeCompositionRegistryRequires': active_registry_refs,
          'canonicalModulesImported': False, 'runtimeManagersStarted': False,
          'integrationPass': False,
          'reason': 'Canonical MCP/plugin read routes belong to a different composition; Skills contract not established. Static source is not a running registry.'}
(destination / 'CORE_ROUTE_SOURCE_CENSUS.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
print(json.dumps({'sourceFiles': len(sources), 'routeDeclarations': len(routes), 'activeRegistryRequires': len(active_registry_refs), 'integrationPass': False}))
