ls = open(r"C:\Workspace\Damar\rust\crates\damar-core\src\lib.rs", encoding="utf-8", errors="replace").read().splitlines()
for needle in ["fn logs_value", '"logs"']:
    print(needle, [(i + 1, l.strip()[:150]) for i, l in enumerate(ls) if needle in l][:8])
print("--- logs_value body ---")
for i, l in enumerate(ls):
    if l.startswith("fn logs_value"):
        for j in range(i, min(i + 22, len(ls))):
            print(f"{j+1}: {ls[j]}")
        break
