import sys
path = sys.argv[1]
a = int(sys.argv[2]); b = int(sys.argv[3])
with open(path, 'r', encoding='utf-8', errors='replace') as f:
    lines = f.read().splitlines()
for i in range(a, min(b, len(lines)) + 1):
    sys.stdout.buffer.write((f"{i}: {lines[i-1]}\n").encode('utf-8', 'replace'))
