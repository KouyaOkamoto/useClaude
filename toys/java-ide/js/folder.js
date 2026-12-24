// PC のフォルダーとの連携（File System Access API）。コードは PC に、実行環境はこのタブに置く。Docker のバインドマウントにあたる。
// 前回そろえたときの状態（base）を覚えておき、フォルダーと IDE のどちらが変わったかを見て、変わったほうを写す。両方なら止めて選んでもらう。
import { track } from './log.js';
import { workspace, isTextPath, decodeText, toBytes, parentOf } from './workspace.js';

const LIMIT = 5000;
const DIR = 'dir';
export const STATUS_DIR = '.java-ide';

/** そろえないもの。ビルドの結果・ツールの設定・書きかけの一時ファイル。path はプロジェクト名から始まる */
export function ignored(path) {
  const [, ...rest] = path.split('/');
  const inside = rest.join('/');
  return /^(bin|target|build\/classes)\//.test(inside + '/') || rest.some((s) => /^(\.git|\.svn|\.claude|\.vscode|\.idea|\.metadata|node_modules|\.java-ide|\.DS_Store|Thumbs\.db|desktop\.ini)$/.test(s))
    || /(\.class|\.crswap|\.swp|~)$|\.tmp(\.|$)|(^|\/)~\$/.test(inside);
}

/** 53 ビットのハッシュ（cyrb53）。同じ内容かどうかを見るだけに使う */
function digest(data) {
  const text = typeof data === 'string';
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < data.length; i++) {
    const c = text ? data.charCodeAt(i) : data[i];
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${data.length}:${4294967296 * (2097151 & b) + (a >>> 0)}`;
}

const normalize = (path, v) => (typeof v === 'string' ? (isTextPath(path) ? v : toBytes(v)) : isTextPath(path) ? decodeText(v) : v);

/** フォルダーのハンドルと base を覚えておくところ */
const store = {
  async run(mode, f) {
    const open = indexedDB.open('java-ide-folder', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('link');
    const db = await new Promise((resolve, reject) => { open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
    try {
      const t = db.transaction('link', mode);
      const r = f(t.objectStore('link'));
      await new Promise((resolve, reject) => { t.oncomplete = resolve; t.onerror = t.onabort = () => reject(t.error); });
      return r.result;
    } finally { db.close(); }
  },
  load: (key = 'link') => store.run('readonly', (s) => s.get(key)),
  save: (v, key = 'link') => store.run('readwrite', (s) => s.put(v, key)),
  clear: () => store.run('readwrite', (s) => s.clear()),
};

class Folder extends EventTarget {
  /** none | locked（許可待ち） | linked | lost（フォルダーが見つからない） */
  state = 'none';
  supported = 'showDirectoryPicker' in window;
  name = '';
  /** フォルダーそのものが 1 つのプロジェクトのときは、その名前 */
  single = null;
  /** 連携しないプロジェクト */
  excluded = new Set();
  /** AI からの実行を許可しているか */
  agent = false;
  /** 両方で変わったファイル */
  conflicts = new Set();
  /** フォルダーから丸ごと消えたプロジェクト */
  missing = new Set();
  /** 書けなかったファイル → { value, message } */
  failed = new Map();
  /** フォルダー側から届いた変更。path → { before, after, time }。確認済みにするまで、最初の内容を覚えておく */
  changes = new Map();
  synced = null;
  problem = '';
  /** まだ保存していない編集があるか（editor.js を直接使わない） */
  dirty = () => false;

  #handle = null;
  #base = new Map();
  #hashes = new Map();
  #queue = Promise.resolve();
  #ticker = null;
  #soon = null;
  #busy = false;
  #written = new Map();

  constructor() {
    super();
    workspace.addEventListener('change', () => { if (this.state === 'linked') { clearTimeout(this.#soon); this.#soon = setTimeout(() => this.sync(), 80); } });
  }

  #changed() { this.dispatchEvent(new Event('change')); }
  #save() { return store.save({ handle: this.#handle, single: this.single, excluded: [...this.excluded], agent: this.agent, base: this.#base }); }

  /** 起動時。前に連携したフォルダーがあれば、続きから始める */
  async restore() {
    if (!this.supported || !workspace.persistent) return;
    const saved = await store.load();
    if (!saved) return;
    this.#handle = saved.handle;
    this.name = saved.handle.name;
    this.single = saved.single;
    this.excluded = new Set(saved.excluded);
    this.#base = saved.base;
    this.agent = saved.agent ?? false;
    this.changes = await store.load('changes') ?? new Map();
    if (await this.#handle.queryPermission({ mode: 'readwrite' }) === 'granted') this.#start();
    else { this.state = 'locked'; this.#changed(); }
  }

  /** 許可をもらい直す。ボタンを押したときに呼ぶ */
  async resume() {
    if (await this.#handle.requestPermission({ mode: 'readwrite' }) !== 'granted') return false;
    this.#start();
    await this.sync();
    return true;
  }

  #start() {
    this.state = 'linked';
    this.problem = '';
    if (!this.#ticker) {
      // 裏に回ったタブではタイマーが 1 分に 1 回まで遅らされるので、Worker に時を刻ませる
      const url = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 1000)'], { type: 'text/javascript' }));
      this.#ticker = new Worker(url);
      URL.revokeObjectURL(url);
      this.#ticker.onmessage = () => {
        if (this.state !== 'linked') return;
        if (!this.#busy) this.sync();
        // 同期が止まっていても、記録の書き出しと再起動の依頼は受け付ける
        this.dispatchEvent(new Event('tick'));
      };
    }
    this.#changed();
  }

  #stop(state) {
    this.state = state;
    this.#ticker?.terminate();
    this.#ticker = null;
    this.#changed();
  }

  // ---------------------------------------------------------------- 連携を始める・やめる

  /** フォルダーを選んでもらい、いまの IDE と比べる。やめたら null */
  async choose() {
    let handle;
    try { handle = await window.showDirectoryPicker({ id: 'java-ide', mode: 'readwrite' }); } catch (e) { if (e.name === 'AbortError') return null; throw e; }
    const top = await names(handle);
    let single = null;
    if (top.get('.project') === 'file' || top.get('src') === 'directory' || top.get('WebContent') === 'directory') {
      const xml = top.get('.project') === 'file' ? await (await (await handle.getFileHandle('.project')).getFile()).text() : '';
      single = /<name>\s*([^<]+?)\s*<\/name>/.exec(xml)?.[1] ?? handle.name;
    }
    const disk = await this.#scan(handle, single, new Set(), new Map());
    const onDisk = new Set([...disk.keys()].map((p) => p.split('/')[0]));
    const different = [];
    for (const [p, f] of disk) {
      if (f.dir || !workspace.isFile(p)) continue;
      const value = await this.#read(p, f);
      if (digest(value) !== this.#hash(p)) different.push(p);
    }
    const mine = single ? [single].filter((p) => workspace.exists(p)) : workspace.projects();
    return { handle, single, incoming: [...onDisk].filter((p) => !workspace.exists(p)), shared: [...onDisk].filter((p) => workspace.exists(p)), outgoing: mine.filter((p) => !onDisk.has(p)), different };
  }

  /** plan は choose() の結果。prefer は、内容が違うファイルでどちらを使うか（folder | ide） */
  async link(plan, { projects, prefer }) {
    await this.unlink();
    this.#handle = plan.handle;
    this.name = plan.handle.name;
    this.single = plan.single;
    this.excluded = new Set(plan.outgoing.filter((p) => !projects.includes(p)));
    this.#start();
    await this.sync({ quiet: true, prefer });
  }

  async unlink() {
    this.#stop('none');
    await this.#queue;
    this.#handle = null;
    this.#base = new Map();
    this.#written.clear();
    for (const x of [this.conflicts, this.missing, this.failed, this.changes, this.excluded]) x.clear();
    this.agent = false;
    this.problem = '';
    this.synced = null;
    await store.clear();
    this.#changed();
  }

  // ---------------------------------------------------------------- そろえる

  sync(options = {}) {
    const next = this.#queue.then(async () => {
      if (this.state !== 'linked') return;
      this.#busy = true;
      try {
        await track('フォルダーとの同期', this.#pass(options));
        this.synced = new Date();
        this.#problem('');
      } catch (e) {
        if (e.name === 'NotAllowedError') this.#stop('locked');
        else if (e.name === 'NotFoundError' && !await exists(this.#handle)) this.#stop('lost');
        else { console.warn(e); this.#problem(String(e.message ?? e)); }
      } finally { this.#busy = false; }
    });
    this.#queue = next;
    return next;
  }

  #problem(message) { if (message !== this.problem) { this.problem = message; this.#changed(); } }

  #hash(path) {
    if (!workspace.files.has(path)) return null;
    if (path.endsWith('/')) return DIR;
    const value = workspace.files.get(path);
    const now = this.#hashes.get(path);
    if (now && now.value === value) return now.hash;
    const hash = digest(normalize(path, value));
    this.#hashes.set(path, { value, hash });
    return hash;
  }

  includes(path) {
    const project = path.split('/')[0];
    return (this.single ? project === this.single : !this.excluded.has(project)) && !ignored(path);
  }

  /** フォルダーの中身。path → { handle, m, s } か { dir } か { unknown }（いま読めない） */
  async #scan(root = this.#handle, single = this.single, excluded = this.excluded, base = this.#base) {
    const out = new Map();
    const known = new Set([...base.keys()].map((p) => p.split('/')[0]));
    const walk = async (dir, prefix) => {
      const jobs = [];
      let count = 0;
      for await (const [name, handle] of dir.entries()) {
        const path = prefix + name;
        if (ignored(path)) continue;
        count++;
        if (handle.kind === 'directory') jobs.push(walk(handle, path + '/'));
        else jobs.push(handle.getFile().then((f) => out.set(path, { handle, m: f.lastModified, s: f.size }), () => out.set(path, { unknown: true })));
        if (out.size + jobs.length > LIMIT) throw new Error(`ファイルが多すぎます（${LIMIT} 個まで）。研修用のフォルダーを選んでください`);
      }
      await Promise.all(jobs);
      if (!count && prefix) out.set(prefix, { dir: true });
    };
    if (single) { await walk(root, single + '/'); return out; }
    for await (const [name, handle] of root.entries()) {
      if (handle.kind !== 'directory' || name.startsWith('.') || name === 'node_modules' || excluded.has(name)) continue;
      const inside = known.has(name) || workspace.exists(name) ? null : await names(handle);
      if (!inside || inside.has('.project') || inside.get('src') === 'directory' || inside.get('WebContent') === 'directory') await walk(handle, name + '/');
    }
    return out;
  }

  async #read(path, entry) {
    const f = await entry.handle.getFile();
    const bytes = new Uint8Array(await f.arrayBuffer());
    entry.m = f.lastModified;
    entry.s = f.size;
    if (!isTextPath(path)) return bytes;
    entry.crlf = bytes.includes(13);
    return decodeText(bytes);
  }

  async #pass({ quiet = false, prefer = null }) {
    for (const p of this.excluded) if (!workspace.exists(p)) this.excluded.delete(p);
    let disk = await this.#scan();
    const base = this.#base;
    // フォルダーを丸ごと消している途中だと、ファイルを 1 つずつ消したように見える。減らなくなるまで待ってから見る
    const living = () => new Set([...disk].filter(([, f]) => !f.dir).map(([p]) => p.split('/')[0]));
    const gone = () => { const alive = living(); return [...base.keys()].some((p) => !disk.has(p) && workspace.files.has(p) && alive.has(p.split('/')[0])); };
    const look = () => [...disk.keys()].sort().join('\n');
    for (let i = 0; i < 30 && gone(); i++) {
      const before = look();
      await new Promise((r) => { setTimeout(r, 300); });
      disk = await this.#scan();
      if (look() === before) break;
    }
    const mine = [...workspace.files.keys()].filter((p) => this.includes(p));
    // 空のフォルダーだけが残っているのは、なくなったのと同じ。IDE からは消さずに聞く
    const alive = living();
    const missing = new Set();
    const conflicts = new Set();
    const pull = new Map();
    const push = [];
    let touched = false;
    for (const p of new Set([...disk.keys(), ...base.keys(), ...mine])) {
      const f = disk.get(p);
      if (f?.unknown) continue;
      const b = base.get(p);
      const was = b?.h ?? null;
      const value = workspace.files.get(p);
      const ide = this.#hash(p);
      let folder = null;
      let content;
      if (f?.dir) folder = DIR;
      else if (f && b && b.m === f.m && b.s === f.s) folder = was;
      else if (f) {
        // 書いている途中のファイルは読めないことがある。次の回にまわす
        try { content = await this.#read(p, f); } catch { continue; }
        folder = digest(content);
      }
      if (folder === ide) {
        if (!f) { if (b) { base.delete(p); touched = true; } } else if (!b || b.h !== folder || b.m !== f.m || b.s !== f.s) { base.set(p, { h: folder, m: f.m, s: f.s, crlf: f.crlf ?? b?.crlf }); touched = true; }
        continue;
      }
      const project = p.split('/')[0];
      if (folder === was) { push.push({ p, f, value }); continue; }
      if (!f && !alive.has(project) && workspace.exists(project)) { missing.add(project); continue; }
      if (ide !== was || this.dirty(p)) {
        if (prefer === 'ide' && ide !== null) push.push({ p, f, value });
        else if (prefer === 'folder' && f) pull.set(p, { f, content, value });
        else conflicts.add(p);
        continue;
      }
      pull.set(p, { f, content, value });
    }

    // 調べているあいだに連携を解除されたら、どちらにも書かない
    if (this.state !== 'linked') return;

    // フォルダー → IDE
    const apply = new Map();
    for (const [p, { f, content, value }] of pull) {
      // 読んでいるあいだに IDE で変わったものは、次の回で見直す
      if (workspace.files.get(p) !== value || (this.dirty(p) && !prefer)) continue;
      apply.set(p, f ? (f.dir ? '' : content) : undefined);
      if (f) base.set(p, { h: f.dir ? DIR : digest(content), m: f.m, s: f.s, crlf: f.crlf }); else base.delete(p);
      if (quiet || p.endsWith('/')) continue;
      const first = this.changes.has(p) ? this.changes.get(p).before : value;
      if (first === apply.get(p)) this.changes.delete(p); else this.changes.set(p, { before: first, after: apply.get(p), time: new Date() });
    }
    if (apply.size) {
      const saved = workspace.apply(apply, { whole: true, external: true });
      this.dispatchEvent(Object.assign(new Event('pulled'), { paths: [...apply.keys()] }));
      await saved;
      if (!quiet) await store.save(this.changes, 'changes');
      touched = true;
    }

    // IDE → フォルダー。大文字と小文字だけの改名でも消えないよう、削除を先にする
    push.sort((a, b) => (a.value === undefined ? 0 : 1) - (b.value === undefined ? 0 : 1));
    const write = async ({ p, f, value }) => {
      if (this.failed.has(p) && this.failed.get(p).value === value) return;
      try {
        if (await this.#push(p, f, value)) touched = true;
        this.failed.delete(p);
      } catch (e) {
        if (e.name === 'NotAllowedError' && await this.#handle.queryPermission({ mode: 'readwrite' }) !== 'granted') throw e;
        this.failed.set(p, { value, message: String(e.message ?? e) });
      }
    };
    while (push.length && push[0].value === undefined) await write(push.shift());
    // 1 つずつ書くと、ブラウザーの検査を待つぶん遅い
    const tried = new Set(push.map((x) => x.p));
    await Promise.all(Array.from({ length: 8 }, async () => { while (push.length) await write(push.shift()); }));
    for (const p of this.failed.keys()) if (!tried.has(p)) this.failed.delete(p);
    if (touched) await this.#save();
    const news = [...conflicts].some((p) => !this.conflicts.has(p)) || [...missing].some((p) => !this.missing.has(p));
    const same = !news && conflicts.size === this.conflicts.size && missing.size === this.missing.size;
    this.conflicts = conflicts;
    this.missing = missing;
    if (touched || !same || !this.synced) this.#changed();
    if (news) this.dispatchEvent(new Event('attention'));
  }

  async #directory(path, create = false) {
    let dir = this.#handle;
    for (const s of path.split('/').slice(this.single ? 1 : 0).filter(Boolean)) dir = await dir.getDirectoryHandle(s, { create });
    return dir;
  }

  async #push(path, seen, value) {
    const name = path.replace(/\/$/, '').split('/').pop();
    if (value === undefined) {
      if (path.endsWith('/')) { if (!workspace.exists(path.slice(0, -1))) await this.#prune(path.slice(0, -1)); this.#base.delete(path); return true; }
      if (seen) {
        if (!await unchanged(seen)) return false;
        await (await this.#directory(parentOf(path))).removeEntry(name);
      }
      this.#base.delete(path);
      await this.#prune(parentOf(path));
      return true;
    }
    if (path.endsWith('/')) {
      await this.#directory(path, true);
      this.#base.set(path, { h: DIR });
      return true;
    }
    // 調べたあとに外で書き換えられていたら、上書きせず次の回で見直す
    if (seen && !await unchanged(seen)) return false;
    const crlf = this.#base.get(path)?.crlf ?? seen?.crlf ?? false;
    const data = normalize(path, value);
    const handle = await (await this.#directory(parentOf(path), true)).getFileHandle(name, { create: true });
    await put(handle, crlf && typeof data === 'string' ? data.replace(/\n/g, '\r\n') : data);
    const f = await handle.getFile();
    this.#base.set(path, { h: digest(data), m: f.lastModified, s: f.size, crlf });
    return true;
  }

  /** 空になったフォルダーを消す。ほかのものが残っていれば removeEntry が失敗するので、そこで止まる */
  async #prune(dir) {
    while (dir && !workspace.exists(dir) && dir !== this.single) {
      try { await (await this.#directory(parentOf(dir))).removeEntry(dir.split('/').pop()); } catch { return; }
      dir = parentOf(dir);
    }
  }

  // ---------------------------------------------------------------- 食い違いを解く

  /** side は folder | ide */
  async resolve(path, side) {
    await this.#exclusive(async () => {
      const b = this.#base.get(path);
      if (side === 'folder') {
        // IDE は変わっていないことにして、フォルダーの内容を受け取る
        const h = this.#hash(path);
        if (h === null) this.#base.delete(path); else this.#base.set(path, { ...b, h, m: -1 });
      } else {
        // フォルダーは変わっていないことにして、IDE の内容を書く
        const f = (await this.#scan()).get(path);
        if (f) { const h = digest(await this.#read(path, f)); this.#base.set(path, { h, m: f.m, s: f.s, crlf: f.crlf }); } else this.#base.delete(path);
      }
    });
    await this.sync();
  }

  /** sync と重ならないように動かす */
  #exclusive(f) {
    const next = this.#queue.then(f);
    this.#queue = next.catch(() => {});
    return next;
  }

  /** 届いた変更を、確認済みとして一覧から外す。path を省くとすべて */
  async confirm(path) {
    if (path === undefined) this.changes.clear(); else this.changes.delete(path);
    await store.save(this.changes, 'changes');
    this.#changed();
  }

  /** いまフォルダーにある内容。なければ undefined */
  async peek(path) {
    const f = (await this.#scan()).get(path);
    return f?.handle ? this.#read(path, f) : undefined;
  }

  /** フォルダーから消えたプロジェクトを、IDE からも消す（drop）か、書き戻すか */
  async resolveMissing(project, drop) {
    await this.#exclusive(async () => {
      for (const p of [...this.#base.keys()]) if (p.startsWith(project + '/')) this.#base.delete(p);
      if (drop) await workspace.remove(project);
    });
    await this.sync();
  }

  async include(project) {
    this.excluded.delete(project);
    await this.sync();
    await this.#save();
    this.#changed();
  }

  // ---------------------------------------------------------------- フォルダーだけに置くファイル（AI に読ませる結果など）

  /** 同じ内容なら書かない */
  async writeStatus(name, text) {
    if (this.state !== 'linked' || this.#written.get(name) === text) return;
    this.#written.set(name, text);
    try {
      const dir = await this.#handle.getDirectoryHandle(STATUS_DIR, { create: true });
      await put(await dir.getFileHandle(name, { create: true }), text);
    } catch (e) {
      this.#written.delete(name);
      console.warn(e);
    }
  }

  async allowAgent(on) {
    this.agent = on;
    await this.#save();
    this.#changed();
  }

  async #status(name) { return (await this.#handle.getDirectoryHandle(STATUS_DIR, { create: true })).getDirectoryHandle(name, { create: true }); }

  /** .java-ide/db に保存したもの。[{ name, time, size }] */
  async snapshots() {
    const dir = await this.#status('db');
    const out = [];
    for await (const [name, handle] of dir.entries()) if (handle.kind === 'file' && name.endsWith('.sql')) { const f = await handle.getFile(); out.push({ name: name.slice(0, -4), time: f.lastModified, size: f.size }); }
    return out.sort((a, b) => a.time - b.time);
  }

  async readSnapshot(name) {
    try { return await (await (await (await this.#status('db')).getFileHandle(name + '.sql')).getFile()).text(); } catch (e) { if (e.name === 'NotFoundError') return null; throw e; }
  }

  async writeSnapshot(name, text) { await put(await (await this.#status('db')).getFileHandle(name + '.sql', { create: true }), text); }

  /** 証跡の印に混ぜる鍵（js/stale.js）。なければ、make のときだけ作る */
  async evidenceKey(make) {
    const dir = await this.statusDirectory();
    try {
      const old = (await (await (await dir.getFileHandle('evidence.key')).getFile()).text()).trim();
      if (old) return old;
    } catch (e) { if (e.name !== 'NotFoundError') throw e; }
    if (!make) return null;
    const key = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
    await put(await dir.getFileHandle('evidence.key', { create: true }), key + '\n');
    return key;
  }

  /** .java-ide のハンドル */
  statusDirectory() { return this.#handle.getDirectoryHandle(STATUS_DIR, { create: true }); }

  /** 一番古い依頼を取り出す。{ id, args, old } か null。want があれば、その命令だけ */
  async takeRequest(want = null) {
    const dir = await this.#status('requests');
    const list = [];
    for await (const [name, handle] of dir.entries()) if (handle.kind === 'file' && name.endsWith('.req')) list.push([name, handle]);
    for (const [name, handle] of list.sort(([a], [b]) => (a < b ? -1 : 1))) {
      try {
        const f = await handle.getFile();
        const text = await f.text();
        if (!text) continue; // 書いている途中
        const json = text.replace(/^\ufeff/, '').trim().startsWith('{');
        let args = [];
        if (json) { try { args = JSON.parse(text.replace(/^\ufeff/, '')).args; } catch { if (Date.now() - f.lastModified < 2000) continue; } } else args = text.replace(/\0$/, '').split('\0');
        if (want && args[0] !== want) continue;
        await dir.removeEntry(name);
        return { id: name.slice(0, -4), args: Array.isArray(args) ? args.map(String) : [], old: Date.now() - f.lastModified > 60000 };
      } catch (e) { if (e.name === 'NotAllowedError') throw e; /* 取り消されたか、読めなかった */ }
    }
    return null;
  }

  /** 結果を置く。.done は最後に書くので、これがあれば出力もそろっている */
  async answerRequest(id, text, code) {
    const dir = await this.#status('results');
    for await (const [name, handle] of dir.entries()) {
      try { if (handle.kind === 'file' && Date.now() - (await handle.getFile()).lastModified > 600000) await dir.removeEntry(name); } catch { /* 読まれて消えた */ }
    }
    await put(await dir.getFileHandle(id + '.txt', { create: true }), text);
    await put(await dir.getFileHandle(id + '.done', { create: true }), String(code));
  }

  /** フォルダーの一番上に、なければ作る。あれば触らず false。中身が old と同じなら置き換える */
  async createTop(name, text, old = null) {
    if ((await names(this.#handle)).has(name)) {
      if (old === null || digest((await (await (await this.#handle.getFileHandle(name)).getFile()).text()).replace(/\r\n/g, '\n')) !== old) return false;
    } else if (old !== null) return false;
    await put(await this.#handle.getFileHandle(name, { create: true }), text);
    return true;
  }
}

async function names(dir) {
  const out = new Map();
  for await (const [name, handle] of dir.entries()) out.set(name, handle.kind);
  return out;
}
async function exists(dir) { try { await names(dir); return true; } catch { return false; } }
async function unchanged({ handle, m, s }) { const f = await handle.getFile(); return f.lastModified === m && f.size === s; }
async function put(handle, data) {
  const w = await handle.createWritable();
  try { await w.write(data); } catch (e) { await w.abort().catch(() => {}); throw e; }
  await w.close();
}

export const folder = new Folder();
