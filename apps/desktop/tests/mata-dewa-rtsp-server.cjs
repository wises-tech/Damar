'use strict';
// Test-only RTSP camera on loopback: OPTIONS/DESCRIBE/SETUP/PLAY/TEARDOWN, Digest auth (MD5), TCP-interleaved
// transport only (UDP SETUP gets 461), streaming one baseline 4:2:0 JPEG as RFC 2435 RTP/JPEG (payload type 26).
// Not part of the product. Records what clients sent so tests can assert credentials and transport.
const net = require('node:net'), crypto = require('node:crypto');

function jpegParts(jpeg) {
  let i = 2, q = [], w = 0, h = 0, scan = null;
  while (i < jpeg.length) {
    if (jpeg[i] !== 0xff) throw Error('JPEG_PARSE');
    const m = jpeg[i + 1], len = jpeg.readUInt16BE(i + 2), seg = jpeg.subarray(i + 4, i + 2 + len);
    if (m === 0xdb) { let k = 0; while (k < seg.length) { const id = seg[k] & 0x0f; q[id] = seg.subarray(k + 1, k + 65); k += 65; } }
    if (m === 0xc0) { h = seg.readUInt16BE(1); w = seg.readUInt16BE(3); }
    if (m === 0xda) { const end = jpeg.lastIndexOf(Buffer.from([0xff, 0xd9])); scan = jpeg.subarray(i + 2 + len, end); break; }
    i += 2 + len;
  }
  if (!scan || !q[0] || !q[1] || !w) throw Error('JPEG_UNSUPPORTED');
  return { w, h, q0: q[0], q1: q[1], scan };
}

function rtpJpegPackets(parts, seq, ts) {
  const out = [], MAX = 1300; let off = 0;
  while (off < parts.scan.length) {
    const first = off === 0, chunk = parts.scan.subarray(off, off + MAX), last = off + chunk.length >= parts.scan.length;
    const rtp = Buffer.alloc(12); rtp[0] = 0x80; rtp[1] = 26 | (last ? 0x80 : 0); rtp.writeUInt16BE(seq++ & 0xffff, 2); rtp.writeUInt32BE(ts >>> 0, 4); rtp.writeUInt32BE(0x1234abcd, 8);
    const jh = Buffer.alloc(8); jh[0] = 0; jh.writeUIntBE(off, 1, 3); jh[4] = 1; jh[5] = 255; jh[6] = parts.w / 8; jh[7] = parts.h / 8;
    const qh = first ? Buffer.concat([Buffer.from([0, 0, 0, 128]), parts.q0, parts.q1]) : Buffer.alloc(0);
    const pkt = Buffer.concat([rtp, jh, qh, chunk]);
    const frame = Buffer.alloc(4); frame[0] = 0x24; frame[1] = 0; frame.writeUInt16BE(pkt.length, 2);
    out.push(Buffer.concat([frame, pkt])); off += chunk.length;
  }
  return { packets: out, seq };
}

function startRtspServer({ jpeg, username = null, password = null, realm = 'cam' }) {
  const parts = jpegParts(jpeg), nonce = crypto.randomBytes(8).toString('hex'), log = { requests: [], authorized: false, transports: [] };
  const md5 = x => crypto.createHash('md5').update(x).digest('hex');
  const server = net.createServer(sock => {
    let buf = Buffer.alloc(0), timer = null, seq = 1, ts = 0;
    sock.on('error', () => {}); sock.on('close', () => clearInterval(timer));
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      while (true) {
        if (buf[0] === 0x24) { if (buf.length < 4) return; const n = buf.readUInt16BE(2); if (buf.length < 4 + n) return; buf = buf.subarray(4 + n); continue; } // RTCP from client
        const end = buf.indexOf('\r\n\r\n'); if (end < 0) return;
        const head = buf.subarray(0, end).toString('latin1'); buf = buf.subarray(end + 4);
        const [line, ...hs] = head.split('\r\n'), [method, uri] = line.split(' '), H = {};
        for (const h of hs) { const i = h.indexOf(':'); H[h.slice(0, i).trim().toLowerCase()] = h.slice(i + 1).trim(); }
        log.requests.push({ method, uri, authorization: H.authorization || null });
        const reply = (code, text, extra = {}, body = '') => sock.write(`RTSP/1.0 ${code} ${text}\r\nCSeq: ${H.cseq}\r\n` + Object.entries(extra).map(([k, v]) => `${k}: ${v}\r\n`).join('') + (body ? `Content-Length: ${Buffer.byteLength(body)}\r\n` : '') + '\r\n' + body);
        if (username && method !== 'OPTIONS') {
          const a = H.authorization || '', p = {}; for (const m of a.matchAll(/(\w+)="?([^",]*)"?/g)) p[m[1]] = m[2];
          const ok = a.startsWith('Digest ') && p.username === username && p.response === md5(`${md5(`${username}:${realm}:${password}`)}:${nonce}:${md5(`${method}:${p.uri}`)}`);
          if (!ok) { reply(401, 'Unauthorized', { 'WWW-Authenticate': `Digest realm="${realm}", nonce="${nonce}"` }); continue; }
          log.authorized = true;
        }
        if (method === 'OPTIONS') reply(200, 'OK', { Public: 'OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN' });
        else if (method === 'DESCRIBE') reply(200, 'OK', { 'Content-Type': 'application/sdp', 'Content-Base': uri.replace(/\/?$/, '/') }, 'v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=DAMAR test pattern\r\nc=IN IP4 0.0.0.0\r\nt=0 0\r\nm=video 0 RTP/AVP 26\r\na=control:track1\r\n');
        else if (method === 'SETUP') { log.transports.push(H.transport || '');
          if (!/RTP\/AVP\/TCP/.test(H.transport || '')) reply(461, 'Unsupported Transport');
          else reply(200, 'OK', { Transport: 'RTP/AVP/TCP;unicast;interleaved=0-1', Session: '12345678;timeout=60' }); }
        else if (method === 'PLAY') {
          reply(200, 'OK', { Session: '12345678', 'RTP-Info': `url=${uri.replace(/\/?$/, '/')}track1;seq=1;rtptime=0` });
          timer = setInterval(() => { const r = rtpJpegPackets(parts, seq, ts); seq = r.seq; ts += 9000; for (const pk of r.packets) sock.write(pk); }, 100);
        } else if (method === 'TEARDOWN') { reply(200, 'OK', { Session: '12345678' }); clearInterval(timer); }
        else reply(405, 'Method Not Allowed');
      }
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, log, close: () => new Promise(r => server.close(r)) })));
}

module.exports = { startRtspServer, jpegParts };
