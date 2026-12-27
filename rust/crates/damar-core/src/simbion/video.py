"""Trusted Blender VSE worker. No script or project from the incoming directory is run."""
import bpy
import json
from pathlib import Path
import sys

mode, root = sys.argv[sys.argv.index("--") + 1:]
root = Path(root)
scene = bpy.context.scene
if mode == "assemble":
    render = scene.render
    render.resolution_x, render.resolution_y = 320, 180
    render.resolution_percentage = 100
    render.fps, render.fps_base = 30, 1
    scene.frame_start, scene.frame_end = 1, 450
    scene.view_settings.view_transform = 'Standard'
    editor = scene.sequence_editor_create()
    tracks = getattr(editor, "strips", None) or editor.sequences
    for i in range(3):
        start = 1 + i * 150
        # Use seconds 0.5 through 5.5 of each incoming clip.
        clip = tracks.new_movie(f"clip-{i+1}", str(root / f"{i+1}.mp4"), 1, start - 15)
        if clip.frame_duration < 165 or abs(clip.fps - 30) > 0.001:
            raise ValueError("expected at least 165 frames at 30 fps")
        clip.frame_final_start, clip.frame_final_end = start, start + 150
        clip.color_multiply = 0.92
        clip.blend_type = 'ALPHA_OVER'
        for frame, opacity in [(start, 0), (start+7, 1), (start+142, 1), (start+149, 0)]:
            clip.blend_alpha = opacity
            clip.keyframe_insert("blend_alpha", frame=frame)
        title = tracks.new_effect(name=f"title-{i+1}", type='TEXT', channel=3,
                                  frame_start=start, frame_end=start+150)
        title.text = f"Damar   /   0{i+1}"
        title.font_size = 19
        title.location = (0.5, 0.14)
        title.use_shadow = True
    audio = tracks.new_sound("pulse", str(root / "pulse.wav"), 2, 1)
    if audio.frame_final_duration < 450:
        raise ValueError("short audio")
    audio.frame_final_end = 451
    render.image_settings.file_format = 'FFMPEG'
    render.ffmpeg.format = 'MPEG4'
    render.ffmpeg.codec = 'H264'
    render.ffmpeg.audio_codec = 'AAC'
    render.filepath = "//result.mp4"
    scene.frame_set(30)
    bpy.ops.wm.save_as_mainfile(filepath=str(root / "project.blend"), relative_remap=True)
else:
    filename = "revision.blend" if mode == "reopen" else "project.blend"
    bpy.ops.wm.open_mainfile(filepath=str(root / filename), load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    editor = scene.sequence_editor
    tracks = getattr(editor, "strips", None) or editor.sequences
    if mode == "render":
        bpy.ops.render.render(animation=True)
    elif mode == "revise":
        tracks["clip-2"].color_multiply = 1.05
        bpy.ops.wm.save_as_mainfile(filepath=str(root / "revision.blend"))
    elif mode in ("read", "reopen"):
        def inspect(item):
            row = dict(kind=item.type, channel=item.channel, start=item.frame_final_start,
                       end=item.frame_final_end, mute=item.mute)
            if item.type in ('MOVIE', 'SOUND'):
                p = item.sound.filepath if item.type == 'SOUND' else item.filepath
                p = Path(bpy.path.abspath(p)).resolve()
                if p.parent != root or not p.is_file():
                    raise ValueError("source escaped project")
                row["source"] = p.name
            if item.type == 'MOVIE':
                row.update(gain=round(item.color_multiply, 3), offset=item.frame_offset_start)
                fade = []
                for n in (item.frame_final_start, item.frame_final_start+15, item.frame_final_end-1):
                    scene.frame_set(n)
                    fade.append(round(item.blend_alpha, 3))
                row["fade"] = fade
            if item.type == 'TEXT':
                row["text"] = item.text
            return row
        report = dict(version=bpy.app.version_string, fps=scene.render.fps / scene.render.fps_base,
                      start=scene.frame_start, end=scene.frame_end,
                      objects={item.name: inspect(item) for item in tracks})
        (root / (mode + ".json")).write_text(json.dumps(report, indent=2))
    else:
        raise ValueError("unsupported operation")
