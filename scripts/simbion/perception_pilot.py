"""E7-12 exploratory human pilot. No network, no Damar measurements."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import random
import re
import statistics
import time

VERSION = "E7-12-pilot-1"
CHOICES = ("kiri", "kanan", "kosong")
SIDE = 120


def trials(code, session):
    # Matched counts. Each session has different noise and different locations.
    rng = random.Random(f"{VERSION}/{code}/{session}")
    deck = [(target, level) for target in CHOICES for level in (18, 40, 72)
            for _ in range(6)]
    rng.shuffle(deck)
    for target, level in deck:
        dx, dy = rng.randint(-18, 18), rng.randint(-12, 12)
        direction = -1 if target == "kiri" else 1
        pixels = bytearray()
        for y in range(SIDE):
            height = y - SIDE // 2 - dy
            center = SIDE // 2 + dx - direction * height * 0.42
            for x in range(SIDE):
                noise = rng.randrange(34, 183)
                signal = target != "kosong" and abs(height) <= 24 and abs(x - center) < 1.6
                pixels.append(noise + level * signal)
        yield target, level, bytes(pixels)


def scores(rows):
    if len(rows) != 54:
        raise ValueError("Sesi belum lengkap")
    for row in rows:
        if (row["target"] not in CHOICES or row["choice"] not in CHOICES
                or row["clarity"] not in range(1, 5)
                or row["confidence"] not in (25, 50, 75, 100)):
            raise ValueError("Respons tidak valid")
    hit = lambda r: int(r["target"] == r["choice"])
    mean = statistics.mean
    return dict(
        accuracy=mean(map(hit, rows)),
        false_positive=mean(1-hit(r) for r in rows if r["target"] == "kosong"),
        brier=mean((r["confidence"]/100-hit(r))**2 for r in rows),
        by_clarity=[dict(clarity=i, n=len(group),
                         accuracy=mean(map(hit, group)) if group else None,
                         confidence=mean(r["confidence"] for r in group) if group else None)
                    for i in range(1, 5)
                    for group in [[r for r in rows if r["clarity"] == i]]],
    )


def load_session(path):
    data = json.loads(path.read_text(encoding="utf8"))
    if data["version"] != VERSION or data["session"] not in (1, 2):
        raise ValueError("Versi atau sesi tidak cocok")
    for row, (target, level, pixels) in zip(data["rows"], trials(data["code"], data["session"]), strict=True):
        if (row["target"], row["level"], row["image"]) != (target, level, hashlib.sha256(pixels).hexdigest()):
            raise ValueError("Stimulus tidak cocok")
    return data, scores(data["rows"])


def run(code, session, path):
    import tkinter as tk
    from tkinter import ttk
    root = tk.Tk()
    root.title("Damar   /   Pilot persepsi visual")
    root.geometry("720x680")
    root.configure(background="#142435")
    rows = []
    deck = iter(trials(code, session))
    def label(text, size, color):
        item = tk.Label(root, text=text, fg=color, bg="#142435",
                        font=("Segoe UI", size), wraplength=620)
        item.pack(pady=10)
        return item
    progress = label("SESI  " + str(session), 12, "#75dfce")
    picture = tk.Canvas(root, width=360, height=360, bg="#142435", highlightthickness=0)
    picture.pack()
    title = label("Ke arah mana ujung atas garis miring?", 16, "white")
    desc = label("Pilih kosong jika tidak terlihat garis. Setelah memilih, nilai kejernihan visual dan keyakinan secara terpisah. Jawaban disimpan lokal setelah 54 soal. Tutup kapan saja untuk berhenti.", 11, "#c2cfdf")
    controls = ttk.Frame(root)
    controls.pack(pady=10)
    def buttons(options, callback):
        for child in controls.winfo_children():
            child.destroy()
        for option in options:
            ttk.Button(controls, text=str(option), command=lambda x=option: callback(x)).pack(side="left", padx=4)
    def show(_):
        if len(rows) == 54:
            result = dict(version=VERSION, code=code, session=session, rows=rows,
                          utc=datetime.now(timezone.utc).isoformat(),
                          script=hashlib.sha256(Path(__file__).read_bytes()).hexdigest())
            scores(rows)
            with path.open("x", encoding="utf8") as out:
                json.dump(result, out)
            root.destroy()
            return
        target, level, pixels = next(deck)
        row = dict(target=target, level=level, image=hashlib.sha256(pixels).hexdigest())
        image = tk.PhotoImage(width=SIDE, height=SIDE)
        colors = ["#%02x%02x%02x" % (p, p, p) for p in pixels]
        image.put(" ".join("{"+" ".join(colors[i:i+SIDE])+"}" for i in range(0, len(colors), SIDE)))
        picture.ref = image.zoom(3, 3)
        picture.create_image(180, 180, image=picture.ref)
        progress.configure(text=f"SESI  {session}     /     {len(rows)+1} dari 54")
        title.configure(text="Ke arah mana ujung atas garis miring?")
        desc.configure(text="Pilih kosong jika tidak terlihat garis.")
        start = time.monotonic()
        def confidence(x):
            row["confidence"] = x
            rows.append(row)
            show(None)
        def clarity(x):
            row["clarity"] = x
            title.configure(text="Seberapa yakin pilihan arah atau kosong tadi benar?")
            desc.configure(text="Dalam persen")
            buttons((25, 50, 75, 100), confidence)
        def choice(x):
            picture.delete("all")
            row.update(choice=x, latency_ms=round(1000*(time.monotonic()-start)))
            title.configure(text="Seberapa jelas garis terlihat?")
            desc.configure(text="1 tidak terlihat     2 samar     3 cukup jelas     4 sangat jelas")
            buttons(range(1, 5), clarity)
        buttons(CHOICES, choice)
    buttons(["Mulai"], show)
    root.mainloop()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("code", help="Kode acak 6–12 karakter tanpa identitas pribadi")
    parser.add_argument("action", choices=("1", "2", "report"))
    parser.add_argument("--dir", type=Path, required=True)
    args = parser.parse_args()
    if not re.fullmatch("[A-Za-z0-9]{6,12}", args.code):
        parser.error("Kode tidak valid")
    args.dir.mkdir(exist_ok=True, parents=True)
    paths = [args.dir / f"{args.code}-{i}.json" for i in (1, 2)]
    if args.action == "report":
        pair = [load_session(p) for p in paths]
        for i, (data, _) in enumerate(pair, 1):
            if data["code"] != args.code or data["session"] != i or data["script"] != pair[0][0]["script"]:
                parser.error("Pasangan sesi tidak cocok")
        first, second = (p[1] for p in pair)
        print(json.dumps(dict(session1=first, session2=second,
                              accuracy_change=second["accuracy"]-first["accuracy"],
                              scope="descriptive_human_pilot_only"), indent=2))
        return
    path = paths[int(args.action)-1]
    if path.exists():
        parser.error("Sesi sudah tersimpan")
    if args.action == "2":
        old, _ = load_session(paths[0])
        if old["session"] != 1 or old["code"] != args.code or old["script"] != hashlib.sha256(Path(__file__).read_bytes()).hexdigest():
            parser.error("Sesi pertama tidak cocok")
    run(args.code, int(args.action), path)


if __name__ == "__main__":
    main()
