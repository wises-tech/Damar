"""Read-only W5 source inventory. Excludes dependencies, QA captures and private state."""
import ast
import hashlib
import json
import re
import sys
from pathlib import Path

SOURCE = Path(__file__).resolve().parents[3] / "ui-prototypes" / "uix-w5-visual-prototype"
PRODUCT = Path(__file__).resolve().parents[1]
COPY = PRODUCT / "prototype-w5-cli" / "20261114-000108"
EXCLUDED = {"node_modules", "__pycache__", ".git", ".polish-baseline", ".polish-qa", ".taste-skill"}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    destination = Path(sys.argv[1])
    destination.mkdir(parents=True, exist_ok=False)
    rows = []
    for file in sorted(SOURCE.rglob("*")):
        relative = file.relative_to(SOURCE)
        if not file.is_file() or any(part in EXCLUDED for part in relative.parts) or file.name == "nul":
            continue
        name = relative.as_posix()
        row = {"source": str(file), "relative": name, "sha256": sha(file),
               "nativeVerification": "NOT_RUN_FULL_FIDELITY", "productDestination": None,
               "actualRuntimePath": None}
        if relative.parts[0] == "cli_damar" and file.suffix == ".py":
            target = COPY / file.name
            row.update(category="NATIVE_CLI_SOURCE", productDestination=str(target),
                       productSha256=sha(target) if target.exists() else None,
                       actualRuntimePath="RUN_DAMAR_CLI.ps1 -> w5-main.cjs -> main.cjs -> W5Input -> Python w5-renderer.py -> importlib damar.py",
                       implemented="Tui rendering directly loaded; legacy engine NOT instantiated",
                       deviations="Native input/selection/modals/configuration parity incomplete; source identity alone is not fidelity")
            if file.name != "damar.py":
                row["actualRuntimePath"] = "damar.py top-level import dependency: " + file.stem
                row["implemented"] = "Imported dependency only; original input/MCP/checkpoint/secret execution is not integrated"
        elif name == "cli/launch-cli.cjs":
            row.update(category="CLI_LAUNCH_CONTRACT", productDestination=str(PRODUCT / "RUN_DAMAR_CLI.ps1"),
                       actualRuntimePath="PowerShell -> bundled Node -> W5Input",
                       implemented="In-place PowerShell launch; original Windows Terminal/dedicated console allocation not yet integrated",
                       deviations="Original launcher references missing root damar_cli.py; product uses real w5-main.cjs. Host selection and Control entry NOT_RUN")
        elif name == "damaricon-clean.png":
            row.update(category="SHARED_BRAND_NATIVE_HOST_ASSET", implemented="Original icon referenced by Electron and documented Windows Terminal profile",
                       deviations="Native CLI cannot draw host tab bitmap; candidate host profile asset integration pending")
        elif file.suffix.lower() == ".html":
            text = file.read_text(encoding="utf-8-sig")
            row.update(category="WEB_OR_ELECTRON_NOT_NATIVE_CSS", embeddedStyleBlocks=len(re.findall(r"<style\b", text, re.I)),
                       stylesheets=re.findall(r'<link[^>]+href=["\']([^"\']+)', text, re.I),
                       cssTokens=dict(re.findall(r"(--[\w-]+)\s*:\s*([^;\n]+)", text)),
                       actualRuntimePath="Electron main.js loadFile or Mobile HTML webview; no import from Python Tui",
                       implemented="Not loaded into native CLI; separate product unchanged",
                       deviations="No CSS engine exists in terminal. Native palette comes from damar.py, not web CSS substitution")
        elif file.suffix.lower() == ".css":
            row.update(category="CSS_REQUIRES_IMPORT_TRACE", implemented="Not used by native Python renderer", deviations="Must trace web HTML/JS references before exclusion")
        else:
            row.update(category="SOURCE_DOCUMENTATION_OR_ELECTRON_CONFIGURATION", implemented="Not automatically imported into native CLI",
                       deviations="See source loading/defaults report; no private profile/config copied")
        rows.append(row)
    source = (SOURCE / "cli_damar/damar.py").read_text(encoding="utf-8-sig")
    tree = ast.parse(source)
    functions = []
    constants = []
    for node in tree.body:
        if isinstance(node, (ast.Assign, ast.AnnAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            names = [ast.unparse(target) for target in targets]
            if any(re.search(r"THEME|^T_|GOLD|FLAME|SIDEBAR|PAD|SPINNER|DEFAULT_|PROFILE|HEIGHT", name) for name in names):
                constants.append({"names": names, "line": node.lineno, "expression": ast.unparse(node.value)})
        if isinstance(node, ast.ClassDef) and node.name == "Tui":
            for method in node.body:
                if isinstance(method, ast.FunctionDef):
                    functions.append({"name": method.name, "line": method.lineno, "end": method.end_lineno,
                                      "runtimeStatus": "NEEDS_EXECUTED_COVERAGE_NOT_ASSUMED_FROM_IMPORT"})
    report = {"sourceRoot": str(SOURCE), "scope": "all non-QA non-dependency source files; no user home/session content",
              "excluded": sorted(EXCLUDED), "files": rows, "nativeTokenExpressions": constants,
              "allTuiComponents": functions, "standaloneCssCount": sum(file["relative"].endswith(".css") for file in rows),
              "fullFidelityVerdict": "NOT_VERIFIED"}
    (destination / "SOURCE_TO_PRODUCT_CENSUS.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"evidence": str(destination), "files": len(rows), "tuiComponents": len(functions),
                      "standaloneCssCount": report["standaloneCssCount"], "verdict": report["fullFidelityVerdict"]}))


if __name__ == "__main__":
    main()
