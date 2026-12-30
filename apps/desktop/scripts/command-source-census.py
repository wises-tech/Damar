"""Extract command declarations without constructing the legacy engine."""
import ast
import hashlib
import json
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
source = Path(__file__).resolve().parents[3] / "ui-prototypes" / "uix-w5-visual-prototype" / "cli_damar" / "damar.py"
tree = ast.parse(source.read_text(encoding="utf-8-sig"))
rows = []
for node in ast.walk(tree):
    if isinstance(node, ast.FunctionDef) and node.name == "_install_commands":
        for assignment in node.body:
            if isinstance(assignment, ast.Assign) and isinstance(assignment.value, ast.Dict):
                for key, value in zip(assignment.value.keys, assignment.value.values):
                    if not isinstance(key, ast.Constant) or not isinstance(key.value, str):
                        continue
                    fields = dict(zip([k.value for k in value.keys], value.values))
                    rows.append({"name": key.value, "line": key.lineno,
                                 "description": ast.literal_eval(fields["description"]),
                                 "handlerExpression": ast.unparse(fields["run"]),
                                 "status": "PROTOTYPE_ONLY_UNTIL_CONTRACT_MAPPED"})
destination = Path(sys.argv[1])
report = {"source": str(source), "sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
          "commands": rows, "count": len(rows),
          "scope": "Static registry declarations only. Dynamic plugin/tool namespaces and hidden commands need separate mapping.",
          "centralAuthority": "No original provider, plugin, MCP, skill manager instantiated"}
with (destination / "ORIGINAL_COMMAND_DECLARATIONS.json").open("x", encoding="utf-8") as output:
    json.dump(report, output, indent=2, ensure_ascii=False)
print(json.dumps({"commands": len(rows), "destination": str(destination)}))
