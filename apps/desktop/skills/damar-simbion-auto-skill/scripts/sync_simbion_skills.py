import sqlite3, os, re, collections, pathlib
appdata = os.environ.get("APPDATA", "")
db = os.path.join(appdata, "Damar", "simbion-v2", "host.db")
skills_root = pathlib.Path(r"C:\Workspace\Damar\apps\desktop\skills")
c = sqlite3.connect("file:" + db + "?mode=ro", uri=True)
kinds = collections.Counter(r[0] for r in c.execute("select kind from nodes"))
organs = [r[0] for r in c.execute("select label from nodes where kind='organ'")]
procs = list(c.execute("select id, goal, ok_count from procedures"))
def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:48] or "node"
def write(name, desc, title, body):
    d = skills_root / name
    d.mkdir(parents=True, exist_ok=True)
    (d / "SKILL.md").write_text("---\nname: " + name + "\ndescription: " + desc + "\n---\n\n# " + title + "\n\n" + body, encoding="utf-8")
written = []
for kind, count in sorted(kinds.items()):
    name = "damar-simbion-auto-" + slug(kind)
    write(name,
      "Kemampuan host jenis " + kind + " yang sudah dijangkau dan termapping Simbion (" + str(count) + " node). Pakai untuk mencari dan bertindak pada node " + kind + " lewat Simbion.",
      "Simbion Auto " + kind,
      "Jenis node ini termapping di HostGraph sebanyak " + str(count) + " node.\n\n## Tool binding nyata\n- `damar_control` simbion.graph op find untuk mencari node.\n- `damar_control` simbion.cap untuk kemampuan ter-grounding.\n- `damar_control` simbion.act dengan dry_run dulu sebelum aksi nyata.\n- `damar_inspect` module `simbion` untuk keadaan peta.\n\n## Langkah\n1. Cari node persis dengan simbion.graph find, jangan menebak jalur atau nama.\n2. Periksa grant target dan verb.\n3. Dry-run dulu, lalu aksi nyata bila hasil dry-run benar.\n4. Verifikasi keadaan sesudah aksi dan laporkan apa adanya.\n\n## Aturan keras\n- Jalur pribadi tidak dicetak utuh ke pihak lain.\n- Hapus dan kredensial butuh persetujuan eksplisit pengguna.\n- Node belum termapping berarti belum dijangkau, jangan dikarang.\n")
    written.append(name)
for pid, goal, ok in procs:
    name = "damar-simbion-auto-proc-" + slug(goal) + "-" + pid[-6:]
    write(name,
      "Prosedur Simbion termapping " + pid + " tujuan " + goal + ", terbukti jalan " + str(ok) + " kali. Pakai untuk memutar ulang prosedur ini.",
      "Prosedur " + goal,
      "Prosedur " + pid + " dengan tujuan " + goal + " sudah terbukti jalan " + str(ok) + " kali di HostGraph.\n\n## Tool binding nyata\n- `damar_control` simbion.proc op replay id " + pid + ".\n- `damar_control` simbion.skill op compile id " + pid + " untuk menjadikannya skill permanen.\n- `damar_receipt` untuk memeriksa hasil job bila ada id kuitansi.\n\n## Langkah\n1. Pastikan tujuan pengguna cocok dengan tujuan prosedur ini.\n2. Putar ulang lewat simbion.proc replay, jangan menulis ulang langkahnya manual.\n3. Verifikasi hasil dari kuitansi atau keadaan sesudahnya.\n4. Bila gagal, laporkan langkah yang gagal apa adanya.\n")
    written.append(name)
index_body = "Organ termapping: " + (", ".join(organs) if organs else "belum terbaca") + ".\n\nSkill auto hasil sinkron:\n" + "\n".join("- " + w for w in written) + "\n\nSinkron ulang dengan skill damar-simbion-auto-skill sesudah Simbion memetakan kemampuan baru.\n"
write("damar-simbion-auto-index", "Indeks semua skill auto hasil pemetaan Simbion. Pakai untuk melihat kemampuan host yang sudah jadi skill.", "Indeks Simbion Auto", index_body)
print("nodes", sum(kinds.values()), "kinds", len(kinds), "procedures", len(procs), "skills_written", len(written) + 1)
