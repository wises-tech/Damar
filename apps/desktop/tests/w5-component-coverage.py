"""Executed renderer coverage, not native visual acceptance."""
import json
import os
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
destination = Path(sys.argv[1])
states = []
for width, height in [(80, 24), (100, 30), (140, 40)]:
    for theme in ["damar-ember", "codex-dark", "tokyonight", "cyberpunk", "emerald"]:
        for scenario in ["idle", "busy", "long-transcript", "multiline", "details"]:
            states.append({"cols": width, "rows": height, "theme": theme,
                           "busy": scenario == "busy", "details": scenario == "details",
                           "draft": "Halo Indonesia\n日本 e\u0301" if scenario == "multiline" else "",
                           "messages": [{"role": "assistant", "text": "\n".join("Baris " + str(i) for i in range(80))}] if scenario in ["long-transcript", "details"] else [],
                           "scroll": 10 if scenario == "long-transcript" else 0,
                           "scenario": scenario})
process = subprocess.run(["python", "-B", str(root / "src/cli/w5-renderer.py"), "--profile", "--prototype",
                          str(root / "prototype-w5-cli/20261114-000108")],
                         input="".join(json.dumps(state) + "\n" for state in states),
                         capture_output=True, text=True, encoding="utf-8", timeout=60,
                         env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONDONTWRITEBYTECODE": "1"})
results = [json.loads(line) for line in process.stdout.splitlines()]
executed = sorted({name for result in results for name in result.get("executedOriginalFunctions", [])})
report = {"classification": "PYTHON_ORIGINAL_RENDERER_EXECUTED_COVERAGE_NOT_NATIVE_VISUAL",
          "cases": len(states), "responses": len(results), "failures": [result for result in results if not result.get("ok")],
          "executedOriginalFunctions": executed, "personalHistoryImported": any(result.get("personalHistoryImported") for result in results),
          "nativeVisualAcceptance": "NOT_RUN", "fullInteractionCoverage": "INCOMPLETE",
          "pass": process.returncode == 0 and len(results) == len(states) and all(result.get("ok") for result in results)}
(destination / "COMPONENT_EXECUTION_COVERAGE.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
print(json.dumps(report))
raise SystemExit(0 if report["pass"] else 1)
