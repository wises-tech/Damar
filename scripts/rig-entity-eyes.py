"""Rebuild Damar's eyelid topology from the original Entity V3 GLB (numpy)."""
import hashlib
import json
import struct
import sys
from pathlib import Path

import numpy as np

data = Path(sys.argv[1]).read_bytes()
if hashlib.sha256(data).hexdigest() != 'ad6850f7f9559d778b5a379da3b65e2a875e7d78a61eee3d5f0d42c9c1385537':
    raise ValueError('Expected the original Entity V3 GLB')
n = int.from_bytes(data[12:16], 'little')
doc = json.loads(data[20:20+n])
body = data[28+n:]
primitive = doc['meshes'][0]['primitives'][0]
attrs = primitive['attributes']


def read(k):
    ac = doc['accessors'][k]
    v = doc['bufferViews'][ac['bufferView']]
    dims = 1 if ac['type'] == 'SCALAR' else int(ac['type'][-1])
    dtype = {5126:'<f4',5121:'B',5125:'<u4'}[ac['componentType']]
    return np.frombuffer(body, dtype=dtype, count=ac["count"]*dims, offset=v['byteOffset']).reshape(ac['count'], dims)


# Bisect shared edges around each socket. Split neighbouring faces too,
# keeping winding, texture seams and all four bone influences.
arrays = {k: read(k) for k in range(7,18) if k != 13}
faces = read(13).reshape(-1,3)
for _ in range(6):
    p = arrays[7]
    x,y,z = p.T
    nearby = (abs(abs(x)-.17)<.109)&(abs(y-1.09)<.135)&(z>.175)
    edges = np.concatenate([faces[:,[i,(i+1)%3]] for i in range(3)])
    edges = np.unique(np.sort(edges[nearby[edges].any(axis=1)],axis=1),axis=0)
    edges = edges[np.linalg.norm(p[edges[:,0]]-p[edges[:,1]],axis=1)>.005]
    if not len(edges):
        break
    mids = {tuple(pair):len(p)+i for i,pair in enumerate(edges.tolist())}
    joints = arrays[11][edges].reshape(-1,8)
    weights = arrays[12][edges].reshape(-1,8)
    # Combine duplicate indices before retaining the four strongest.
    totals = np.zeros((len(edges),33))
    np.add.at(totals,(np.arange(len(edges))[:,None],joints),weights)
    ids = np.argsort(-totals,kind='stable')[:,:4]
    w = np.take_along_axis(totals,ids,axis=1)
    for k,arr in arrays.items():
        if k == 11:
            new = ids
        elif k == 12:
            new = w/w.sum(axis=1,keepdims=True)
        else:
            new = arr[edges].mean(axis=1)
            if k == 8:
                new /= np.linalg.norm(new,axis=1,keepdims=True)
        arrays[k] = np.vstack([arr,new.astype(arr.dtype)])
    refined = []
    for a,b,c in faces.tolist():
        ab,bc,ca = [mids.get(tuple(sorted(pair))) for pair in ((a,b),(b,c),(c,a))]
        if ab and bc and ca:
            refined.extend([(a,ab,ca),(b,bc,ab),(c,ca,bc),(ab,bc,ca)])
        elif ab or bc or ca:
            while not ab or (ca and not bc):
                a,b,c,ab,bc,ca = b,c,a,bc,ca,ab
            refined.append((a,ab,c))
            refined.extend([(ab,b,bc),(ab,bc,c)] if bc else [(ab,b,c)])
        else:
            refined.append((a,b,c))
    faces = np.asarray(refined,dtype='<u4')

# The eye is painted into the face UVs. Fold that portion inward and
# bring the skin above and below together at a curved lash line.
x,y,z = arrays[7].T
u = abs(x)
xs = [.079,.086,.095,.105,.12,.14,.16,.18,.20,.22,.24,.252,.26,.269,.275]
top = np.interp(u,xs,[1.11,1.12,1.131,1.143,1.16,1.175,1.183,1.185,1.182,1.175,1.165,1.151,1.14,1.125,1.11])
bottom = np.interp(u,xs,[1.065,1.048,1.032,1.014,1.003,.997,.996,.999,1.008,1.018,1.038,1.049,1.058,1.069,1.08])
def smooth(t):
    t = np.clip(t,0,1)
    return t*t*(3-2*t)
fade = smooth((u-.075)/.017)*smooth((.278-u)/.014)
fade *= smooth((y-bottom+.019)/.019)*smooth((top+.022-y)/.022)
fade *= smooth((.394-.52*u-z)/.012)*smooth((z-.185)/.012)
v = np.clip((y-bottom)/(top-bottom),0,1)
seam = 1.062+.024*((u-.166)/.095)**2
for k,sign in [(14,1),(15,-1)]:
    factor = fade*(sign*x>0)
    delta = np.zeros_like(arrays[k])
    delta[:,1] = factor*(seam+(v-.5)*.010-y)
    delta[:,2] = factor*(.296-.54*(u-.16)-z+.008-.014*np.sin(v*np.pi))
    arrays[k] = delta

arrays[13] = faces.reshape(-1,1)
out = bytearray(body[:doc['bufferViews'][10]['byteOffset']])
for k in range(7,18):
    ac = doc['accessors'][k]
    view = doc['bufferViews'][ac['bufferView']]
    arr = arrays[k]
    view.update(byteOffset=len(out),byteLength=arr.nbytes)
    ac['count'] = len(arr)
    if 'min' in ac:
        ac.update(min=arr.min(axis=0).tolist(),max=arr.max(axis=0).tolist())
    out.extend(arr.tobytes())
doc['buffers'][0]['byteLength'] = len(out)
header = json.dumps(doc,separators=(',',':')).encode()
header += b' '*(-len(header)%4)
glb = struct.pack('<4sIII4s',b'glTF',2,28+len(header)+len(out),len(header),b'JSON')
glb += header+struct.pack('<I4s',len(out),b'BIN\0')+out
Path(sys.argv[2]).write_bytes(glb)
print(len(x),len(faces),hashlib.sha256(glb).hexdigest())

