import re
targets = {
    r"C:\Workspace\Damar\rust\crates\damar-core\src\lib.rs": [
        "const AUTHORITY_CREDENTIAL_PATTERNS",
        "const AUTHORITY_DELETION_PATTERNS",
        "fn authority_gate_decision",
        "fn authority_risk(",
        "fn authority_action_text",
        "fn authority_is_consequential",
        "fn authority_name_is_high_consequence",
        "fn shell_refused",
        "fn request_permission",
        "fn decide_permission_inner",
        "fn approval_history(",
        "fn execute_tool_approved",
        "fn execute_with_snapshot",
        "let gate_decision =",
        "fn mcp_call_tool",
        "fn automation_run",
        "fn mcp_body",
        "fn logs_value",
        "fn session_approvals",
    ],
    r"C:\Workspace\Damar\rust\crates\damar-core\src\self_model.rs": [
        "pub(super) fn control",
    ],
    r"C:\Workspace\Damar\rust\crates\damar-core\src\simbion.rs": [
        "pub(crate) fn action_observational",
    ],
    r"C:\Workspace\Damar\rust\crates\damar-core\src\cu_fast.rs": [
        "pub fn dry",
    ],
}
for path, needles in targets.items():
    print("==", path)
    lines = open(path, encoding="utf-8", errors="replace").read().splitlines()
    for needle in needles:
        hits = [f"{i+1}: {l.strip()}" for i, l in enumerate(lines) if needle in l]
        print(needle, "->", hits[:6])
