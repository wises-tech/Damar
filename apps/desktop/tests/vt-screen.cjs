'use strict';
// Minimal terminal screen model for ConPTY output (test helper). ConPTY re-encodes the console buffer as VT and sends
// only changed cells, so raw-stream regexes can see fragmented rows; tests that need "what is on screen" feed the
// stream here and read rows back. Handles printable text, CR/LF/BS/TAB, CSI cursor moves (H f A B C D E F G d),
// erase (J K X), insert/delete chars and lines (@ P L M), scroll (S T), save/restore cursor, and ignores SGR, modes and
// OSC strings. One cell per code point (the DAMAR UI uses single-width glyphs).
class Screen {
  constructor(cols, rows) { this.cols = cols; this.rows = rows; this.grid = Array.from({ length: rows }, () => Array(cols).fill(' ')); this.x = 0; this.y = 0; this.state = 'text'; this.seq = ''; this.saved = [0, 0]; this.pendingWrap = false; }
  blankRow() { return Array(this.cols).fill(' '); }
  scrollUp(n = 1) { for (let i = 0; i < n; i++) { this.grid.shift(); this.grid.push(this.blankRow()); } }
  scrollDown(n = 1) { for (let i = 0; i < n; i++) { this.grid.pop(); this.grid.unshift(this.blankRow()); } }
  clampY() { this.y = Math.max(0, Math.min(this.rows - 1, this.y)); }
  clampX() { this.x = Math.max(0, Math.min(this.cols - 1, this.x)); }
  put(ch) {
    if (this.pendingWrap) { this.pendingWrap = false; this.x = 0; this.y++; if (this.y >= this.rows) { this.y = this.rows - 1; this.scrollUp(); } }
    this.grid[this.y][this.x] = ch;
    if (this.x === this.cols - 1) this.pendingWrap = true; else this.x++;
  }
  csi(body) {
    const final = body.slice(-1), raw = body.slice(0, -1);
    if (raw.startsWith('?') || raw.startsWith('>') || raw.startsWith('=')) return;   // private modes / queries
    const p = raw.split(';').map(v => (v === '' ? NaN : Number(v)));
    const n = (i, d = 1) => (Number.isFinite(p[i]) && p[i] > 0 ? p[i] : d);
    this.pendingWrap = false;
    switch (final) {
      case 'H': case 'f': this.y = n(0) - 1; this.x = n(1) - 1; this.clampY(); this.clampX(); break;
      case 'A': this.y -= n(0); this.clampY(); break;
      case 'B': this.y += n(0); this.clampY(); break;
      case 'C': this.x += n(0); this.clampX(); break;
      case 'D': this.x -= n(0); this.clampX(); break;
      case 'E': this.y += n(0); this.x = 0; this.clampY(); break;
      case 'F': this.y -= n(0); this.x = 0; this.clampY(); break;
      case 'G': this.x = n(0) - 1; this.clampX(); break;
      case 'd': this.y = n(0) - 1; this.clampY(); break;
      case 'K': { const m = Number.isFinite(p[0]) ? p[0] : 0, row = this.grid[this.y];
        const [a, b] = m === 0 ? [this.x, this.cols] : m === 1 ? [0, this.x + 1] : [0, this.cols]; for (let i = a; i < b; i++) row[i] = ' '; break; }
      case 'J': { const m = Number.isFinite(p[0]) ? p[0] : 0;
        if (m === 0) { this.csi('K'); for (let r = this.y + 1; r < this.rows; r++) this.grid[r] = this.blankRow(); }
        else if (m === 1) { for (let r = 0; r < this.y; r++) this.grid[r] = this.blankRow(); for (let i = 0; i <= this.x; i++) this.grid[this.y][i] = ' '; }
        else this.grid = Array.from({ length: this.rows }, () => this.blankRow()); break; }
      case 'X': for (let i = 0; i < n(0) && this.x + i < this.cols; i++) this.grid[this.y][this.x + i] = ' '; break;
      case '@': { const row = this.grid[this.y]; row.splice(this.x, 0, ...Array(n(0)).fill(' ')); row.length = this.cols; break; }
      case 'P': { const row = this.grid[this.y]; row.splice(this.x, n(0)); while (row.length < this.cols) row.push(' '); break; }
      case 'L': for (let i = 0; i < n(0); i++) { this.grid.splice(this.y, 0, this.blankRow()); this.grid.length = this.rows; } break;
      case 'M': for (let i = 0; i < n(0); i++) { this.grid.splice(this.y, 1); this.grid.push(this.blankRow()); } break;
      case 'S': this.scrollUp(n(0)); break;
      case 'T': this.scrollDown(n(0)); break;
      case 's': this.saved = [this.x, this.y]; break;
      case 'u': [this.x, this.y] = this.saved; break;
      default: break;   // m (SGR), r, t, n, c, ... do not change cells
    }
  }
  feed(data) {
    for (const ch of String(data)) {
      if (this.state === 'text') {
        if (ch === '\x1b') { this.state = 'esc'; this.seq = ''; }
        else if (ch === '\r') { this.x = 0; this.pendingWrap = false; }
        else if (ch === '\n') { this.pendingWrap = false; this.y++; if (this.y >= this.rows) { this.y = this.rows - 1; this.scrollUp(); } }
        else if (ch === '\b') { this.x = Math.max(0, this.x - 1); this.pendingWrap = false; }
        else if (ch === '\t') { this.x = Math.min(this.cols - 1, (Math.floor(this.x / 8) + 1) * 8); }
        else if (ch < ' ') { /* other controls (BEL, ...) do not print */ }
        else this.put(ch);
      } else if (this.state === 'esc') {
        if (ch === '[') { this.state = 'csi'; this.seq = ''; }
        else if (ch === ']') { this.state = 'osc'; }
        else if (ch === '(' || ch === ')' || ch === '#') { this.state = 'skip1'; }
        else {
          if (ch === '7') this.saved = [this.x, this.y];
          else if (ch === '8') [this.x, this.y] = this.saved;
          else if (ch === 'M') { this.y--; if (this.y < 0) { this.y = 0; this.scrollDown(); } }
          else if (ch === 'c') { this.grid = Array.from({ length: this.rows }, () => this.blankRow()); this.x = this.y = 0; }
          this.state = 'text';
        }
      } else if (this.state === 'csi') {
        this.seq += ch; if (ch >= '@' && ch <= '~') { this.csi(this.seq); this.state = 'text'; }
      } else if (this.state === 'osc') {
        if (ch === '\x07') this.state = 'text'; else if (ch === '\x1b') this.state = 'oscEsc';
      } else if (this.state === 'oscEsc') { this.state = ch === '\\' ? 'text' : 'osc'; }
      else if (this.state === 'skip1') this.state = 'text';
    }
  }
  text() { return this.grid.map(r => r.join('').trimEnd()).join('\n'); }
}
module.exports = { Screen };

if (require.main === module) {   // self-check
  const assert = require('node:assert/strict'), s = new Screen(20, 4);
  s.feed('\x1b[?1049h\x1b[Hhello world\x1b[K\r\nsecond\x1b[2;3Hc\x1b[1;7HWORLD\x1b[3;1Hthird\x1b[3;3H\x1b[2X\x1b[4;1Hfour\x1b[4;2H\x1b[1P');
  assert.equal(s.text(), 'hello WORLD\nsecond\nth  d\nfur');
  s.feed('\x1b]0;title\x07\x1b[38;2;1;2;3mX\x1b[0m'); assert.equal(s.text().split('\n')[3], 'fXr');
  console.log('vt-screen self-check ok');
}
