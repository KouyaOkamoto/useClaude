// zip の読み書き。Windows のエクスプローラーで作った zip（ファイル名が Shift_JIS）も読める。

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

function crc32(b) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const pump = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/** @returns {Promise<Map<string, Uint8Array>>} パス → 中身（フォルダーは末尾が /） */
export async function readZip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let e = bytes.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('zip ファイルではありません');
  const count = v.getUint16(e + 10, true);
  let at = v.getUint32(e + 16, true);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    if (v.getUint32(at, true) !== 0x02014b50) throw new Error('zip ファイルが壊れています');
    const flags = v.getUint16(at + 8, true);
    const method = v.getUint16(at + 10, true);
    const size = v.getUint32(at + 20, true);
    const n = v.getUint16(at + 28, true);
    const skip = v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    const local = v.getUint32(at + 42, true);
    const raw = bytes.subarray(at + 46, at + 46 + n);
    let name;
    try { name = new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch { name = new TextDecoder(flags & 0x800 ? 'utf-8' : 'shift_jis').decode(raw); }
    name = name.replace(/\\/g, '/').replace(/^\/+/, '');
    at += 46 + n + skip;
    if (flags & 1) throw new Error('パスワード付きの zip は読めません');
    if (name.split('/').includes('..') || name.startsWith('__MACOSX/')) continue;
    const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = bytes.subarray(from, from + size);
    if (name.endsWith('/')) files.set(name, new Uint8Array(0));
    else if (method === 0) files.set(name, data.slice());
    else if (method === 8) files.set(name, await pump(data, new DecompressionStream('deflate-raw')));
    else throw new Error(`対応していない圧縮方式です（${name}）`);
  }
  return files;
}

/** @param {Map<string, Uint8Array>} files */
export async function writeZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1;
  const date = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate();
  for (const [path, data] of files) {
    const name = new TextEncoder().encode(path);
    const packed = data.length ? await pump(data, new CompressionStream('deflate-raw')) : data;
    const small = packed.length < data.length;
    const body = small ? packed : data;
    const h = new DataView(new ArrayBuffer(26));
    h.setUint16(0, 20, true);
    h.setUint16(2, 0x800, true);
    h.setUint16(4, small ? 8 : 0, true);
    h.setUint16(6, time, true);
    h.setUint16(8, date, true);
    h.setUint32(10, crc32(data), true);
    h.setUint32(14, body.length, true);
    h.setUint32(18, data.length, true);
    h.setUint16(22, name.length, true);
    const common = new Uint8Array(h.buffer);
    parts.push(new Uint8Array([0x50, 0x4b, 3, 4]), common, name, body);
    const tail = new DataView(new ArrayBuffer(14));
    tail.setUint32(6, path.endsWith('/') ? 16 : 0, true);
    tail.setUint32(10, offset, true);
    central.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]), common, new Uint8Array(tail.buffer), name);
    offset += 30 + name.length + body.length;
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.size, true);
  end.setUint16(10, files.size, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}
