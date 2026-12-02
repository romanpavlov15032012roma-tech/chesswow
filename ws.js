'use strict';
// Минимальный WebSocket-сервер (RFC 6455) без зависимостей.
const crypto = require('crypto');
const EventEmitter = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

class Socket extends EventEmitter {
  constructor(socket, maxPayload) {
    super();
    this.socket = socket;
    this.maxPayload = maxPayload;
    this.buf = Buffer.alloc(0);
    this.frag = [];
    this.fragLen = 0;
    this.open = true;
    this.alive = true;
    socket.setNoDelay(true);
    socket.on('data', (d) => this._data(d));
    socket.on('close', () => this._closed());
    socket.on('error', () => this._closed());
    this.pinger = setInterval(() => {
      if (!this.alive) return this.terminate();
      this.alive = false;
      this._frame(0x9, Buffer.alloc(0));
    }, 20000);
  }

  _closed() {
    if (!this.open) return;
    this.open = false;
    clearInterval(this.pinger);
    this.emit('close');
  }

  terminate() {
    try { this.socket.destroy(); } catch (e) { /* ignore */ }
    this._closed();
  }

  close(code = 1000) {
    if (!this.open) return;
    const b = Buffer.alloc(2);
    b.writeUInt16BE(code);
    this._frame(0x8, b);
    setTimeout(() => this.terminate(), 300);
  }

  send(str) {
    if (!this.open) return;
    this._frame(0x1, Buffer.from(str, 'utf8'));
  }

  _frame(opcode, payload) {
    if (!this.open || this.socket.destroyed) return;
    const len = payload.length;
    let head;
    if (len < 126) head = Buffer.from([0x80 | opcode, len]);
    else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
    try { this.socket.write(Buffer.concat([head, payload])); } catch (e) { this.terminate(); }
  }

  _data(d) {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.open) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0;
      const opcode = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) {
        if (b.length < 10) return;
        const big = b.readBigUInt64BE(2);
        if (big > BigInt(this.maxPayload)) return this.close(1009);
        len = Number(big); off = 10;
      }
      if (len > this.maxPayload) return this.close(1009);
      if (!masked) return this.close(1002);          // клиент обязан маскировать
      if (b.length < off + 4 + len) return;
      const mask = b.subarray(off, off + 4);
      const payload = Buffer.from(b.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      this.buf = b.subarray(off + 4 + len);
      this._message(fin, opcode, payload);
    }
  }

  _message(fin, opcode, payload) {
    if (opcode === 0x8) { this.close(1000); return; }
    if (opcode === 0x9) { this._frame(0xA, payload); return; }
    if (opcode === 0xA) { this.alive = true; return; }
    if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
      this.alive = true;
      this.frag.push(payload);
      this.fragLen += payload.length;
      if (this.fragLen > this.maxPayload) return this.close(1009);
      if (fin) {
        const full = Buffer.concat(this.frag).toString('utf8');
        this.frag = []; this.fragLen = 0;
        this.emit('message', full);
      }
    }
  }
}

// вызывается из http-server.on('upgrade')
function accept(req, socket, maxPayload = 8192) {
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers.upgrade || '').toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    return null;
  }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  return new Socket(socket, maxPayload);
}

module.exports = { accept };
