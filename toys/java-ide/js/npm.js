// npm の部品。配布されている .tgz のまま vendor/npm に置き、使うときにメモリの上で開く。
const PACKAGES = { react: '19.3.1', 'react-dom': '19.3.1', scheduler: '0.28.0' };
/** 利用者が import できるもの（scheduler は react-dom の中で使う） */
export const BUNDLED = ['react', 'react-dom'];
export const versionOf = (name) => PACKAGES[name];

export const gunzip = (response) => new Response(response.body.pipeThrough(new DecompressionStream('gzip')));

/** tar の中身。パス → Uint8Array。npm の tgz は、全部が package/ の下に入っている */
export function readTar(bytes) {
  const out = new Map();
  const text = (from, n) => { const b = bytes.subarray(from, from + n); const end = b.indexOf(0); return new TextDecoder().decode(end < 0 ? b : b.subarray(0, end)); };
  let long = null;
  for (let at = 0; at + 512 <= bytes.length && bytes[at];) {
    const size = parseInt(text(at + 124, 12), 8) || 0;
    const type = String.fromCharCode(bytes[at + 156] || 48);
    const body = bytes.subarray(at + 512, at + 512 + size);
    const prefix = text(at + 345, 155);
    const name = long ?? (prefix ? prefix + '/' : '') + text(at, 100);
    long = null;
    if (type === 'x') long = /(?:^|\n)\d+ path=([^\n]+)/.exec(new TextDecoder().decode(body))?.[1] ?? null;
    else if (type === 'L') long = new TextDecoder().decode(body).replace(/\0.*$/s, '');
    else if (type === '0') out.set(name.replace(/^[^/]+\//, ''), body);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

const opened = new Map();
/** 部品のファイル。パス → Uint8Array */
export function open(name) {
  if (!opened.has(name)) {
    const job = (async () => {
      const r = await fetch(new URL(`../vendor/npm/${name}-${PACKAGES[name]}.tgz`, import.meta.url));
      if (!r.ok) throw new Error(`${name} を読み込めません（HTTP ${r.status}）`);
      return readTar(new Uint8Array(await gunzip(r).arrayBuffer()));
    })();
    job.catch(() => opened.delete(name));
    opened.set(name, job);
  }
  return opened.get(name);
}

const CONDITIONS = ['browser', 'development', 'import', 'module', 'require', 'default'];
const pick = (v) => {
  if (typeof v === 'string' || !v) return v ?? null;
  if (Array.isArray(v)) return v.map(pick).find(Boolean) ?? null;
  for (const k of Object.keys(v)) if (CONDITIONS.includes(k)) { const r = pick(v[k]); if (r) return r; }
  return null;
};

export const split = (spec) => { const m = /^((?:@[^/]+\/)?[^/]+)(\/.*)?$/.exec(spec); return m ? [m[1], m[2] ?? ''] : [spec, '']; };

/** 部品の中のファイルを決める。from は、部品の中からの相対パスのとき。なければ null */
export async function find(name, sub, from = null) {
  if (!Object.hasOwn(PACKAGES, name)) return null;
  const files = await open(name);
  let path;
  if (from === null) {
    const json = JSON.parse(new TextDecoder().decode(files.get('package.json')));
    if (json.exports) {
      const e = json.exports;
      const whole = typeof e === 'string' || !Object.keys(e)[0]?.startsWith('.');
      path = whole ? (sub ? null : pick(e)) : pick(e['.' + sub]);
      if (!path) return null;
    } else path = sub || json.module || json.main || 'index.js';
  } else path = from.split('/').slice(0, -1).join('/') + '/' + sub;
  const parts = [];
  for (const x of path.split('/')) if (x === '..') parts.pop(); else if (x && x !== '.') parts.push(x);
  const base = parts.join('/');
  return [base, `${base}.js`, `${base}.json`, `${base}/index.js`].find((f) => files.has(f)) ?? null;
}
