// Import this specific Meshy export. The face coordinates depend on its bind pose.
'use strict';
const fs = require('node:fs');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const output = join(__dirname, '../apps/desktop/src/presence/renderer/assets/damar-iron-call.glb');
const data = fs.readFileSync(process.argv[2] || output);
const hash = createHash('sha256').update(data).digest('hex');
const rebuild = hash === 'be3f5bab4c6f530a04da5e6f2db4e2763d664106e3af0ad8747d096e6664167a';
if (!rebuild && hash !== 'e4357b4111c75460296ab6f7b0309e5c6b100bf98bd6aa5f1d692540c9bfbe80')
  throw Error('Expected the original Meshy export or the bundled Damar call rig');
// Add relative position targets before skinning, retaining all Meshy weights,
// textures, joint bind matrices and the original neutral pose.
const end = 20 + data.readUInt32LE(12);
const doc = JSON.parse(data.subarray(20, end));
// The bundled rig retains the full original binary prefix. Remove only
// the previously appended morph accessors before regenerating them.
if (rebuild) {
  const count = doc.meshes[0].primitives[0].targets.length;
  doc.buffers[0].byteLength = doc.bufferViews.at(-count).byteOffset;
  doc.bufferViews.splice(-count);
  doc.accessors.splice(-count);
}
const bin = data.subarray(end + 8, end + 8 + doc.buffers[0].byteLength);
const mesh = doc.meshes[0],
  prim = mesh.primitives[0];
const positions = doc.accessors[prim.attributes.POSITION];
const view = doc.bufferViews[positions.bufferView];
const chunks = [bin];
const names = [
  'jawOpen',
  'mouthPucker',
  'mouthSmileLeft',
  'mouthSmileRight',
  'eyeBlinkLeft',
  'eyeBlinkRight',
  'browInnerUp',
  'mouthStretch',
];
mesh.extras = { ...mesh.extras, targetNames: names };
mesh.weights = names.map(() => 0);
prim.targets = [];
const bell = (d, w) => Math.exp(-((d / w) ** 2));
const clamp = (x) => Math.max(0, Math.min(1, x));
for (const name of names) {
  const buf = Buffer.alloc(12 * positions.count);
  const min = [0, 0, 0],
    max = [0, 0, 0];
  for (let i = 0; i < positions.count; i++) {
    const offset = (view.byteOffset || 0) + (positions.byteOffset || 0) + i * (view.byteStride || 12);
    const x = bin.readFloatLE(offset),
      y = bin.readFloatLE(offset + 4),
      z = bin.readFloatLE(offset + 8);
    if (y < 0.855 || y > 1.245 || z < 0.22 || Math.abs(x) > 0.275) continue;
    const side = x > 0 ? 'Left' : 'Right';
    const mouth = bell(x, 0.064) * bell(y - 0.929, 0.038) * clamp((z - 0.3) / 0.04);
    const eye = bell(Math.abs(x) - 0.157, 0.089) * bell(y - 1.088, 0.082);
    const corner = bell(Math.abs(x) - 0.042, 0.032) * bell(y - 0.935, 0.041);
    let dx = 0,
      dy = 0,
      dz = 0;
    if (name === 'jawOpen') {
      dy = -0.015 * mouth * clamp((0.949 - y) / 0.034);
      dz = -0.004 * mouth;
    }
    if (name === 'mouthPucker') {
      dx = -0.23 * x * mouth;
      dz = 0.009 * mouth;
    }
    if (name === 'mouthStretch') dx = 0.19 * x * mouth;
    if (name === 'mouthSmile' + side) {
      dx = Math.sign(x) * 0.006 * corner;
      dy = 0.009 * corner + 0.002 * eye;
    }
    if (name === 'eyeBlink' + side) dy = -0.46 * (y - 1.087) * eye;
    if (name === 'browInnerUp') dy = 0.009 * bell(Math.abs(x) - 0.113, 0.078) * bell(y - 1.163, 0.044);
    [dx, dy, dz].forEach((v, k) => {
      buf.writeFloatLE(v, i * 12 + 4 * k);
      const f = Math.fround(v);
      min[k] = Math.min(min[k], f);
      max[k] = Math.max(max[k], f);
    });
  }
  const bufferView =
    doc.bufferViews.push({
      buffer: 0,
      byteOffset: doc.buffers[0].byteLength,
      byteLength: buf.length,
      target: 34962,
    }) - 1;
  doc.buffers[0].byteLength += buf.length;
  chunks.push(buf);
  prim.targets.push({
    POSITION:
      doc.accessors.push({
        bufferView,
        componentType: 5126,
        count: positions.count,
        type: 'VEC3',
        min,
        max,
      }) - 1,
  });
}
const json = Buffer.from(JSON.stringify(doc));
const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 32);
json.copy(padded);
const header = Buffer.from(data.subarray(0, 20));
header.writeUInt32LE(28 + padded.length + doc.buffers[0].byteLength, 8);
header.writeUInt32LE(padded.length, 12);
const binaryHeader = Buffer.from(data.subarray(end, end + 8));
binaryHeader.writeUInt32LE(doc.buffers[0].byteLength);
fs.writeFileSync(output, Buffer.concat([header, padded, binaryHeader, ...chunks]));
