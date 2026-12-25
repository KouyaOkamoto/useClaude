// npm の部品。package.json の dependencies を npm の配布サイト（registry.npmjs.org）から取る。どの版をどこに置くかは js/npmtree.js。
// 送るのは部品の名前と版だけ。取ったものは .tgz のままブラウザーのキャッシュ（Cache Storage）に置き、使うときにメモリの上で開く。ワークスペースには書かない。
// react と react-dom は vendor/npm に入れてあるので、それだけなら、ネットにはつながない。
import { workspace, decodeText } from './workspace.js';
import { toast } from './ui.js';
import { track } from './log.js';
import { download, fetchAll, cached, each } from './download.js';
import { resolve, fromLock, lookup } from './npmtree.js';

const REGISTRY = 'https://registry.npmjs.org/';
const CACHE = 'java-ide-npm';
const LIMIT = 8;
/** IDE に入っているもの。package.json がなくても使える */
const BUNDLED = [
  { name: 'react', version: '19.3.1', deps: {}, peers: {} },
  { name: 'react-dom', version: '19.3.1', deps: { scheduler: '^0.28.0' }, peers: { react: '^19.3.1' } },
  { name: 'scheduler', version: '0.28.0', deps: {}, peers: {} },
];
const bundled = (m) => BUNDLED.some((b) => b.name === m.name && b.version === m.version);
const DEFAULT = { nodes: new Map(BUNDLED.map((m) => [`node_modules/${m.name}`, m])), problems: [], message: '' };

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

const urlOf = (m) => `${REGISTRY}${m.name}/-/${m.name.split('/').pop()}-${m.version}.tgz`;
/** 届いたものが、npm に登録されたものと同じか */
const check = (m) => async (data) => {
  const want = /sha512-([\w+/=]+)/.exec(m.integrity ?? '')?.[1];
  if (!want) return;
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-512', data));
  if (btoa(String.fromCharCode(...sum)) !== want) throw Object.assign(new Error('届いた内容が、npm に登録されたものと違います'), { again: true });
};
const get = (m) => download(CACHE, urlOf(m), 'npm に見つかりません', check(m));

const opened = new Map();
/** 部品のファイル。パス → Uint8Array */
function open(m) {
  const id = `${m.name}@${m.version}`;
  if (!opened.has(id)) {
    const job = (async () => {
      const r = bundled(m) ? await fetch(new URL(`../vendor/npm/${m.name}-${m.version}.tgz`, import.meta.url)) : await get(m);
      if (!r.ok) throw new Error(`${id} を読み込めません（HTTP ${r.status}）`);
      const files = readTar(new Uint8Array(await gunzip(r).arrayBuffer()));
      return { files, json: JSON.parse(decodeText(files.get('package.json'))) };
    })();
    job.catch(() => opened.delete(id));
    opened.set(id, job);
  }
  return opened.get(id);
}

const packuments = new Map();
const packument = async (name) => {
  if (!/^(@[\w.~-]+\/)?[\w.~-]+$/.test(name)) throw new Error('部品の名前が正しくありません');
  if (!packuments.has(name)) {
    const job = fetchAll(REGISTRY + name.replace('/', '%2f'), 'npm に見つかりません', { Accept: 'application/vnd.npm.install-v1+json' }).then((b) => JSON.parse(new TextDecoder().decode(b)));
    packuments.set(name, job);
    job.catch(() => packuments.delete(name));
  }
  return packuments.get(name);
};

/** devDependencies のうち、画面のソースが使っているもの（本物の npm でも import できる）。Vite などの道具は取らない */
function used(dir, dev) {
  const names = Object.keys(dev ?? {}).filter((n) => !n.startsWith('@types/'));
  if (!names.length) return {};
  const code = workspace.under(dir).filter((f) => /\.([cm]?[jt]sx?|css)$/.test(f) && !/\.config\.\w+$/.test(f)).map((f) => { const v = workspace.read(f); return typeof v === 'string' ? v : decodeText(v); }).join('\n');
  return Object.fromEntries(names.filter((n) => ['"', "'"].some((q) => code.includes(q + n + q) || code.includes(`${q}${n}/`))).map((n) => [n, dev[n]]));
}

class Npm extends EventTarget {
  /** 画面のフォルダー → { key, job, last, again } */
  #state = new Map();

  /** { nodes, problems }。problems の at は、package.json の中の位置 */
  of(project) {
    const { front: dir } = workspace.exists(project) ? workspace.project(project) : {};
    const raw = dir && workspace.read(`${dir}/package.json`);
    if (!raw) { this.#state.delete(project); return Promise.resolve(DEFAULT); }
    const text = typeof raw === 'string' ? raw : decodeText(raw);
    let json;
    try { json = JSON.parse(text); } catch { json = null; }
    let s = this.#state.get(project);
    // 書きかけのあいだは、前のものを使う
    if (!json || typeof json !== 'object') return s?.job ?? Promise.resolve(DEFAULT);
    const dev = used(dir, json.devDependencies);
    const lockText = workspace.read(`${dir}/package-lock.json`);
    const lock = lockText ? fromLock(typeof lockText === 'string' ? lockText : decodeText(lockText), json) : null;
    const deps = { ...dev, ...json.dependencies };
    const stale = Boolean(lockText && !lock);
    const key = JSON.stringify([deps, lock && [...lock.nodes].map(([p, m]) => `${p}@${m.version}`), stale]);
    // 取れなかったものがあるときは、しばらくしたら、もう一度試す
    if (s?.key !== key || s.again && performance.now() > s.again) {
      s = { key, last: s?.last, message: '' };
      this.#state.set(project, s);
      s.job = track(`${project} の package.json`, this.#collect(project, deps, dev, lock, stale, key, s)).then((r) => {
        s.message = '';
        s.last = r;
        if (r.again) s.again = performance.now() + 20000;
        this.dispatchEvent(new Event('change'));
        return r;
      });
    }
    return s.job;
  }

  /** いま分かっているもの（表示用） */
  now(project) {
    const s = this.#state.get(project);
    return s ? { names: [...s.last?.nodes ?? []].filter(([, m]) => !m.extra).map(([, m]) => `${m.name} ${m.version}`).sort(), message: s.message } : null;
  }

  async #collect(project, deps, dev, lock, stale, key, s) {
    const say = (message) => { s.message = message; this.dispatchEvent(new Event('change')); };
    const memo = `${REGISTRY}-/java-ide/${encodeURIComponent(project)}`;
    let tree = lock;
    if (!tree) {
      // 前に決めた版を、なるべく使う（package-lock.json の代わり）
      const old = await cached(CACHE, memo).then((r) => r?.json()).catch(() => null);
      if (old?.key === key) tree = { nodes: new Map(old.nodes), problems: [] };
      else {
        if (Object.keys(deps).some((n) => !BUNDLED.some((b) => b.name === n))) say('部品を調べています…');
        tree = await resolve(deps, packument, [...BUNDLED, ...(old?.nodes ?? []).map(([, m]) => m)]);
        packuments.clear(); // 1 つで何 MB もあるので、持ち続けない
        if (!tree.problems.length) await caches.open(CACHE).then((c) => c.put(memo, new Response(JSON.stringify({ key, nodes: [...tree.nodes] })))).catch(() => {});
      }
    }
    const { nodes } = tree;
    const problems = [...tree.problems];
    let again = problems.length > 0;
    const missing = new Map();
    for (const [path, m] of nodes) {
      const top = path.slice(13);
      if (!bundled(m) && (!m.extra || top in dev) && !await cached(CACHE, urlOf(m))) missing.set(urlOf(m), m);
    }
    if (missing.size) {
      toast(`package.json の部品を npm から取っています（${missing.size} 個）`);
      let done = 0;
      let failed = 0;
      await each(missing.values(), LIMIT, async (m) => {
        say(`部品を取っています ${done} / ${missing.size}`);
        try { await get(m); } catch (e) {
          again = true;
          failed++;
          problems.push({ name: m.name, message: `${m.name} ${m.version} を取れません: ${e.message}` });
        }
        done++;
      });
      toast(failed ? `package.json の部品のうち ${failed} 個を取れませんでした。「問題」ビューを見てください` : 'package.json の部品がそろいました', failed ? 'error' : 'info');
    }
    if (stale) problems.push({ name: '', message: 'package-lock.json が package.json と合っていないので、使いません（PC で npm install すると、そろいます）' });
    return { nodes, problems, again };
  }
}
export const npm = new Npm();

// ------------------------------------------------------------------ 部品の中のファイルを探す（Vite の開発サーバーと同じ選び方）

const BUILTIN = new Set('assert async_hooks buffer child_process cluster crypto dgram diagnostics_channel dns events fs http http2 https inspector module net os path perf_hooks process punycode querystring readline stream string_decoder timers tls tty url util v8 vm worker_threads zlib'.split(' '));
export const isBuiltin = (name) => name.startsWith('node:') || BUILTIN.has(name);
export const split = (spec) => { const m = /^((?:@[^/]+\/)?[^/]+)(\/.*)?$/.exec(spec); return m ? [m[1], m[2] ?? ''] : [spec, '']; };
const normalize = (path) => { const out = []; for (const x of path.split('/')) if (x === '..') out.pop(); else if (x && x !== '.') out.push(x); return out.join('/'); };
const conditions = (kind) => (kind === 'import-rule' ? ['style', 'browser', 'development', 'default'] : ['module', 'browser', 'development', kind === 'require-call' || kind === 'require-resolve' ? 'require' : 'import', 'default']);

/** exports の値から、条件に合うものを選ぶ */
function pick(v, on, star = '') {
  if (typeof v === 'string') return v.replaceAll('*', star);
  if (Array.isArray(v)) { for (const x of v) { const r = pick(x, on, star); if (r) return r; } return null; }
  for (const k of Object.keys(v ?? {})) if (on.includes(k)) { const r = pick(v[k], on, star); if (r) return r; }
  return null;
}
/** exports・imports の表から探す。いちばん長く合うものを使う */
function match(table, key, on) {
  if (Object.hasOwn(table, key)) return pick(table[key], on);
  const hit = Object.keys(table).filter((k) => { const [a, b] = k.split('*'); return b !== undefined && key.startsWith(a) && key.endsWith(b) && key.length >= a.length + b.length; })
    .sort((a, b) => b.indexOf('*') - a.indexOf('*'))[0];
  if (hit) { const [a, b] = hit.split('*'); return pick(table[hit], on, key.slice(a.length, key.length - b.length)); }
  return null;
}

const TRY = ['', '.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.cjs', '.json'];
function file({ files }, path) {
  const base = normalize(path);
  for (const x of TRY) if (files.has(base + x)) return base + x;
  const inner = files.get(`${base}/package.json`);
  if (inner) {
    const f = entry({ files, json: JSON.parse(decodeText(inner)) }, base);
    if (f) return f;
  }
  for (const x of TRY.slice(1)) if (files.has(`${base ? base + '/' : ''}index${x}`)) return `${base ? base + '/' : ''}index${x}`;
  return null;
}
/** exports のない部品の入口 */
function entry(p, dir, kind = '') {
  const { json: j, files } = p;
  const browser = typeof j.browser === 'string' ? j.browser : typeof j.browser?.['.'] === 'string' ? j.browser['.'] : null;
  const list = kind === 'import-rule' ? [j.style, j.main] : kind.startsWith('require') ? [browser, j.main, j.module] : [browser, j.module, j.main];
  // ブラウザー用が古い形（UMD など）で、新しい形が別にあれば、そちらを使う
  if (browser && j.module && browser !== j.module && !kind.startsWith('require')) {
    const f = files.get(normalize(`${dir}/${browser}`));
    if (f && !/^\s*(import|export)\b/m.test(decodeText(f))) list.shift();
  }
  for (const x of list) if (typeof x === 'string') { const f = file({ files }, `${dir}/${x}`); if (f) return f; }
  return null;
}

/** 部品の中のファイルの置き場所の書き方に、browser の表（別のファイルに替える・空にする）を当てる */
function swap(p, f) {
  const table = p.json.browser;
  if (!table || typeof table !== 'object') return f;
  const v = [`./${f}`, f, `./${f.replace(/\.\w+$/, '')}`].map((k) => table[k]).find((x) => x !== undefined);
  return v === undefined ? f : v === false ? false : typeof v === 'string' ? file(p, v) ?? f : f;
}

const quiet = (p, f) => {
  const s = p.json.sideEffects;
  if (s === false) return true;
  if (!Array.isArray(s)) return false;
  return !s.some((g) => { const x = g.replace(/^\.?\//, ''); return new RegExp(`${x.includes('/') ? '^' : '(^|/)'}${x.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\0').replace(/\*/g, '[^/]*').replace(/\0/g, '.*')}$`).test(f); });
};

/** 名前から、部品の中のファイルを決める。from は、使う側の部品の置き場所（画面のソースなら ''）。{ node, file, quiet }、空にするなら { empty }、なければ { why } */
export async function find(tree, from, spec, kind) {
  const [name, sub] = split(spec);
  if (from) {
    const p = await open(tree.nodes.get(from));
    const v = typeof p.json.browser === 'object' ? p.json.browser?.[spec] : undefined;
    if (v === false) return { empty: true };
    if (typeof v === 'string' && v !== spec) return v.startsWith('.') ? inside(tree, from, '', v) : find(tree, from, v, kind);
    if (name === p.json.name && p.json.exports) return whole(p, from, sub, kind);
  }
  let at = lookup(tree.nodes, from, name);
  let t = tree;
  if (!at && DEFAULT.nodes.has(`node_modules/${name}`)) { t = DEFAULT; at = `node_modules/${name}`; }
  if (!at) return { why: 'none', empty: isBuiltin(name) };
  return whole(await open(t.nodes.get(at)), at, sub, kind);
}

function whole(p, node, sub, kind) {
  const e = p.json.exports;
  let f;
  if (e) {
    const table = typeof e === 'string' || Array.isArray(e) || !Object.keys(e)[0]?.startsWith('.') ? { '.': e } : e;
    const to = match(table, '.' + sub, conditions(kind));
    f = to && (p.files.has(normalize(to)) ? normalize(to) : file(p, to));
  } else f = sub ? file(p, sub) : entry(p, '', kind) ?? file(p, '');
  if (f && !e) f = swap(p, f);
  if (f === false) return { empty: true };
  return f ? { node, file: f, quiet: quiet(p, f) } : { why: 'sub' };
}

/** 部品の中からの、相対パスと # で始まる名前 */
export async function inside(tree, node, from, spec, kind) {
  const p = await open(tree.nodes.get(node) ?? DEFAULT.nodes.get(node));
  if (spec.startsWith('#')) {
    const to = match(p.json.imports ?? {}, spec, conditions(kind));
    if (!to) return { why: 'sub' };
    if (!to.startsWith('.')) return find(tree, node, to, kind);
    spec = to;
    from = '';
  }
  const f0 = file(p, `${from.split('/').slice(0, -1).join('/')}/${spec}`);
  const f = f0 && swap(p, f0);
  return f === false ? { empty: true } : f ? { node, file: f, quiet: quiet(p, f) } : { why: 'sub' };
}

/** 部品のうち、入っていなくてもよいと書いてあるもの */
export const optional = async (tree, node, name) => { const { json } = await open(tree.nodes.get(node) ?? DEFAULT.nodes.get(node)); return Boolean(json.peerDependenciesMeta?.[name]?.optional || json.optionalDependencies?.[name]); };
export const read = async (tree, node, f) => (await open(tree.nodes.get(node) ?? DEFAULT.nodes.get(node))).files.get(f);
