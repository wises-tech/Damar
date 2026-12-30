#!/usr/bin/env bash
set -eu
# Run from the root, pass a NEW output directory. The reviewer starts
# exports in a different workspace, never through this signal channel.
base=$1
mkdir "$base"
base=$(realpath "$base")
rustc --edition=2021 -O scripts/simbion/play.rs -o "$base/play"
timeout 1860 "$base/play" "$base/soak" 3600 stable 949 >"$base/arena.log" 2>&1 &
pid=$!
while kill -0 "$pid" 2>/dev/null; do
  date +%s
  ps -p "$pid" --ppid "$pid" -o comm,etime,pcpu,rss || true
  ps -C godot,blender,ffmpeg -o comm,etime,pcpu,rss || true
  sleep 5
done >"$base/resources.log"
wait "$pid"
python3 scripts/simbion/score.py "$base" > "$base/summary.json"
