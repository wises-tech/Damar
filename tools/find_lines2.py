ls = open(r"C:\Workspace\Damar\rust\crates\damar-core\src\lib.rs", encoding="utf-8", errors="replace").read().splitlines()
needles = [
    '"approvals": []',
    'turn_event(turn, "permission"',
    'emit_turn_event(sink',
    'fn logs_value',
    '"activity"=>logs_value',
    'item["id"]=="logs"',
]
for needle in needles:
    print(needle, [(i + 1, l.strip()[:180]) for i, l in enumerate(ls) if needle in l][:5])
