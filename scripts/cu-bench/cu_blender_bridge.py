# Damar CU bench bridge: fixed-vocabulary command socket inside Blender.
# Loaded at launch (blender --python cu_blender_bridge.py). Listens on
# 127.0.0.1:9334; line-delimited JSON in, JSON out. Commands are a FIXED
# vocabulary (no arbitrary code execution): ping, get_objects, add_cube,
# add_uv_sphere, set_location, set_base_color, save, render.
import bpy, socket, threading, json, queue

_cmds = queue.Queue()
_results = {}

def _hex_rgba(h):
    h = h.lstrip('#')
    r, g, b = (int(h[i:i+2], 16) / 255.0 for i in (0, 2, 4))
    # sRGB -> linear approx
    def lin(c): return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (lin(r), lin(g), lin(b), 1.0)

def _objects():
    out = []
    for o in bpy.context.scene.objects:
        col = None
        if o.data and hasattr(o.data, 'materials') and o.data.materials:
            m = o.data.materials[0]
            if m and m.use_nodes:
                bsdf = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
                if bsdf: col = list(bsdf.inputs['Base Color'].default_value)
        out.append({'name': o.name, 'type': o.type, 'location': [round(v, 4) for v in o.location], 'baseColor': col})
    return out

def _exec(cmd):
    op = cmd.get('cmd')
    if op == 'ping': return {'ok': True, 'pong': True}
    if op == 'get_objects': return {'ok': True, 'objects': _objects()}
    if op == 'add_cube':
        bpy.ops.mesh.primitive_cube_add(location=cmd['location']); return {'ok': True, 'objects': _objects()}
    if op == 'add_uv_sphere':
        bpy.ops.mesh.primitive_uv_sphere_add(location=cmd['location']); return {'ok': True, 'objects': _objects()}
    if op == 'set_location':
        o = bpy.context.scene.objects[cmd['object']]; o.location = cmd['location']; return {'ok': True, 'objects': _objects()}
    if op == 'set_base_color':
        o = bpy.context.scene.objects[cmd['object']]
        mat = o.data.materials[0] if o.data.materials else None
        if mat is None:
            mat = bpy.data.materials.new(name='CU-Mat'); o.data.materials.append(mat)
        mat.use_nodes = True
        bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        bsdf.inputs['Base Color'].default_value = _hex_rgba(cmd['hex'])
        return {'ok': True, 'objects': _objects()}
    if op == 'save':
        bpy.ops.wm.save_as_mainfile(filepath=cmd['filepath']); return {'ok': True}
    if op == 'render':
        bpy.context.scene.render.filepath = cmd['filepath']
        bpy.context.scene.render.image_settings.file_format = 'PNG'
        bpy.ops.render.render(write_still=True); return {'ok': True}
    return {'ok': False, 'error': 'UNKNOWN_CMD'}

def _pump():
    while not _cmds.empty():
        cid, cmd = _cmds.get()
        try: _results[cid] = _exec(cmd)
        except Exception as e: _results[cid] = {'ok': False, 'error': str(e)[:200]}
    return 0.1

def _serve():
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(('127.0.0.1', 9334)); srv.listen(4)
    cid = 0
    while True:
        conn, _ = srv.accept()
        buf = b''
        while b'\n' not in buf:
            chunk = conn.recv(65536)
            if not chunk: break
            buf += chunk
        try:
            cmd = json.loads(buf.decode('utf-8').strip())
            cid += 1; _cmds.put((cid, cmd))
            while cid not in _results: threading.Event().wait(0.05)
            conn.sendall((json.dumps(_results.pop(cid)) + '\n').encode('utf-8'))
        except Exception as e:
            try: conn.sendall((json.dumps({'ok': False, 'error': str(e)[:200]}) + '\n').encode('utf-8'))
            except Exception: pass
        conn.close()

threading.Thread(target=_serve, daemon=True).start()
bpy.app.timers.register(_pump, persistent=True)
print('CU_BRIDGE_READY on 127.0.0.1:9334')
