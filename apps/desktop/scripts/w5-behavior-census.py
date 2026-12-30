"""Static branch census. References are not proof of activated interactions."""
import ast
import hashlib
import json
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
source = Path(__file__).resolve().parents[3] / "ui-prototypes" / "uix-w5-visual-prototype" / "cli_damar" / "damar.py"
destination = Path(sys.argv[1])
text = source.read_text(encoding="utf-8-sig")
tree = ast.parse(text)
adapters = list((root / "src/cli").glob("w5-*"))
adapter_text = {str(p.relative_to(root)): p.read_text(encoding="utf-8") for p in adapters if p.is_file()}
rows = []
for cls in tree.body:
    if not isinstance(cls, ast.ClassDef) or cls.name != "Tui":
        continue
    for method in cls.body:
        if not isinstance(method, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        branches = []
        for node in ast.walk(method):
            if isinstance(node, (ast.If, ast.While, ast.IfExp, ast.Assert)):
                branches.append({"line": node.lineno, "kind": type(node).__name__,
                                 "condition": ast.unparse(node.test), "verification": "NOT_RUN_BRANCH"})
            elif isinstance(node, ast.ExceptHandler):
                branches.append({"line": node.lineno, "kind": "ExceptHandler",
                                 "condition": ast.unparse(node.type) if node.type else "all",
                                 "verification": "NOT_RUN_BRANCH"})
        rows.append({"component": method.name, "sourceLine": method.lineno,
                     "sourceEndLine": method.end_lineno,
                     "sourceSegmentSha256": hashlib.sha256(ast.get_source_segment(text, method).encode()).hexdigest(),
                     "adapterTextReferences": [name for name, body in adapter_text.items() if method.name in body],
                     "branches": sorted(branches, key=lambda b: b["line"]),
                     "interactionVerification": "NOT_VERIFIED",
                     "note": "Static references and function entry do not establish branch or interaction fidelity"})
report = {"source": str(source), "sourceSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
          "components": rows, "componentCount": len(rows),
          "branchCount": sum(len(row["branches"]) for row in rows), "fullFidelity": "NOT_VERIFIED"}
target = destination / "W5_BEHAVIOR_BRANCH_CENSUS.json"
with target.open("x", encoding="utf-8") as output:
    json.dump(report, output, indent=2, ensure_ascii=False)
print(json.dumps({"evidence": str(target), "components": report["componentCount"],
                  "branches": report["branchCount"], "fullFidelity": report["fullFidelity"]}))
