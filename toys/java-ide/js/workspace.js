// ワークスペース（C:\workspace_java にあたるもの）。ファイルは IndexedDB に置き、メモリにも同じものを持つ。
// パスは "プロジェクト名/src/…"。テキストは文字列、それ以外は Uint8Array。空のフォルダーは末尾が / の項目で表す。

const TEXT = /\.(java|jsp|jspf|tag|tld|html?|css|js|mjs|cjs|jsx|tsx?|mts|cts|json|xml|xsd|dtd|sql|scenario|properties|txt|md|csv|tsv|log|yml|yaml|ini|conf|gradle|classpath|project|prefs|component|container|name|gitignore|MF)$/i;

/** 画面を esbuild でまとめる入り口（Vite の index.html）。相対か / で始まる src だけ */
export const ENTRY = /<script\b(?=[^>]*\btype\s*=\s*["']?module\b)[^>]*\bsrc\s*=\s*["']([^"':]+)["'][^>]*>\s*<\/script>/i;

export const isTextPath = (path) => TEXT.test(path) || /(^|\/)\.[^/.]+$/.test(path);
export const baseName = (path) => path.replace(/\/$/, '').split('/').pop();
export const parentOf = (path) => path.replace(/\/$/, '').split('/').slice(0, -1).join('/');

/** バイト列 → 文字列（UTF-8 でなければ Shift_JIS）。改行は \n にそろえる */
export function decodeText(bytes) {
  let s;
  try { s = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { s = new TextDecoder('shift_jis').decode(bytes); }
  return s.replace(/\r\n?/g, '\n');
}

export const toBytes = (data) => (typeof data === 'string' ? new TextEncoder().encode(data) : data);

const request = (r) => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

class Workspace extends EventTarget {
  files = new Map();
  #db = null;
  #cache = new Map();
  /** 次に開いたときにも残るか */
  get persistent() { return Boolean(this.#db); }

  async open() {
    try {
      const r = indexedDB.open('java-ide-workspace', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('files');
      this.#db = await request(r);
      const store = this.#db.transaction('files').objectStore('files');
      const [keys, values] = await Promise.all([request(store.getAllKeys()), request(store.getAll())]);
      keys.forEach((k, i) => this.files.set(k, values[i]));
    } catch (e) {
      console.warn('IndexedDB が使えないため、ファイルはこのページの間だけ残ります', e);
    }
  }

  #store(changes) {
    if (!this.#db) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const t = this.#db.transaction('files', 'readwrite');
      const s = t.objectStore('files');
      for (const [k, v] of changes) v === undefined ? s.delete(k) : s.put(v, k);
      t.oncomplete = resolve;
      t.onerror = t.onabort = () => reject(t.error);
    });
  }

  /** まとめて変更する。値が undefined なら削除 */
  async apply(changes, detail = {}) {
    const all = new Map(changes);
    for (const [k, v] of changes) {
      if (v === undefined) {
        this.files.delete(k);
        // 最後のファイルを消してもフォルダーは残す
        const dir = parentOf(k);
        if (dir && !detail.whole && !this.exists(dir)) { this.files.set(dir + '/', ''); all.set(dir + '/', ''); }
      } else {
        this.files.set(k, v);
        for (let d = parentOf(k); d; d = parentOf(d)) if (this.files.delete(d + '/')) all.set(d + '/', undefined);
      }
    }
    this.#cache.clear();
    this.dispatchEvent(Object.assign(new Event('change'), { paths: [...changes.keys()], ...detail }));
    await this.#store(all);
  }

  write(path, data, detail) { return this.apply(new Map([[path, data]]), detail); }
  read(path) { return this.files.get(path); }
  isFile(path) { return this.files.has(path) && !path.endsWith('/'); }
  exists(path) { return this.isFile(path) || this.files.has(path + '/') || this.under(path).length > 0; }

  /** フォルダーの下のすべて（ファイルと空のフォルダー） */
  under(dir) {
    const p = dir.replace(/\/$/, '') + '/';
    return [...this.files.keys()].filter((k) => k.startsWith(p));
  }

  /** 直下の項目 [{ name, path, folder }]。フォルダーが先 */
  list(dir) {
    const p = dir ? dir + '/' : '';
    const out = new Map();
    for (const k of this.files.keys()) {
      if (!k.startsWith(p) || k === p) continue;
      const rest = k.slice(p.length);
      const i = rest.indexOf('/');
      const name = i < 0 ? rest : rest.slice(0, i);
      if (!out.has(name)) out.set(name, { name, path: p + name, folder: i >= 0 });
    }
    return [...out.values()].sort((a, b) => b.folder - a.folder || a.name.localeCompare(b.name, 'ja'));
  }

  remove(path) {
    const all = this.isFile(path) ? [path] : [...this.under(path)];
    return this.apply(new Map(all.map((k) => [k, undefined])), { whole: !path.includes('/') });
  }

  rename(from, to) {
    const all = this.isFile(from) ? [from] : this.under(from);
    const changes = new Map();
    for (const k of all) { changes.set(k, undefined); changes.set(to + k.slice(from.length), this.files.get(k)); }
    return this.apply(changes, { renamed: [from, to], whole: true });
  }

  projects() { return this.list('').filter((x) => x.folder).map((x) => x.name); }

  /**
   * プロジェクトの構成。Eclipse の設定ファイル（.classpath など）があればそれに従い、なければフォルダーの形から決める。
   * { name, web, front: React などの画面のフォルダー（js/front.js）, sources: [ソースフォルダー], tests: [そのうちテスト用], junit: JUnit 5 を使うか, webapp, context, libs: [jar のパス] }
   */
  project(name) {
    const hit = this.#cache.get(name);
    if (hit) return hit;
    const p = name + '/';
    const xml = (path) => {
      const s = this.files.get(p + path);
      return typeof s === 'string' ? new DOMParser().parseFromString(s, 'text/xml') : null;
    };
    const files = this.under(name).map((k) => k.slice(p.length));
    const classpath = xml('.classpath');
    const component = xml('.settings/org.eclipse.wst.common.component');
    const entries = [...(classpath?.querySelectorAll('classpathentry[kind="src"]') ?? [])];
    const marked = entries.filter((x) => x.querySelector('attribute[name="test"][value="true"]')).map((x) => x.getAttribute('path'));
    let sources = entries
      .map((x) => x.getAttribute('path')).filter((x) => x && !x.startsWith('/') && files.some((f) => f.startsWith(x + '/')));
    if (!sources.length) sources = ['src/main/java', 'src'].filter((d) => files.some((f) => f.startsWith(d + '/'))).slice(0, 1);
    if (!classpath && files.some((f) => f.startsWith('src/test/java/')) && !sources.includes('src')) sources.push('src/test/java');
    // Maven の形。設定ファイル（application.properties など）も、クラスと同じ所に置かれる
    if (files.includes('pom.xml')) for (const d of ['src/main/resources', 'src/test/resources']) if (files.some((f) => f.startsWith(d + '/')) && !sources.some((s) => `${d}/`.startsWith(s + '/'))) sources.push(d);
    let webapp = [...(component?.querySelectorAll('wb-resource[deploy-path="/"]') ?? [])]
      .map((x) => x.getAttribute('source-path').replace(/^\//, '')).find((d) => files.some((f) => f.startsWith(d + '/')));
    webapp ??= ['src/main/webapp', 'WebContent', 'webapp'].find((d) => files.some((f) => f.startsWith(d + '/')));
    const context = component?.querySelector('property[name="context-root"]')?.getAttribute('value') ?? name;
    const libs = files.filter((f) => f.endsWith('.jar') && (webapp ? f.startsWith(webapp + '/WEB-INF/lib/') : true))
      .concat([...(classpath?.querySelectorAll('classpathentry[kind="lib"]') ?? [])].map((x) => x.getAttribute('path')).filter((f) => files.includes(f)));
    // Vite と同じ形の画面。プロジェクトの一番上ではなく、フォルダー（frontend など）に入れる
    const front = webapp && files.filter((f) => /^(?!\.).+\/index\.html$/.test(f) && !f.startsWith(webapp + '/') && !sources.some((s) => f.startsWith(s + '/')) && ENTRY.test(String(this.files.get(p + f))))
      .map((f) => f.slice(0, -'/index.html'.length)).filter((d) => !d.endsWith('/dist') && !d.endsWith('/build')).sort((a, b) => a.length - b.length)[0];
    // 設定ファイルのないプロジェクトでは、使っているかどうかをソースから決める
    const junit = classpath ? Boolean(classpath.querySelector('classpathentry[kind="con"][path^="org.eclipse.jdt.junit.JUNIT_CONTAINER"]:not([path$="/3"], [path$="/4"])'))
      : files.some((f) => f.endsWith('.java') && /^\s*import\s+(static\s+)?org\.junit\.jupiter\./m.test(this.files.get(p + f)));
    const info = {
      name, web: Boolean(webapp), front: front ? p + front : null, sources: sources.map((d) => p + d), tests: sources.filter((d) => marked.includes(d) || /^(src\/)?test(\/(java|resources))?$/.test(d)).map((d) => p + d), junit, webapp: webapp && p + webapp, context: context.replace(/^\//, ''),
      // Connector/J は、認証に手を入れたものを常に使う（java/patched）
      libs: [...new Set(libs)].filter((f) => !/mysql-connector/i.test(f)).map((f) => p + f),
    };
    this.#cache.set(name, info);
    return info;
  }

  /** ファイルが入っているソースフォルダー */
  sourceOf(path) {
    const i = path.indexOf('/');
    if (i < 0) return null;
    return this.project(path.slice(0, i)).sources.filter((s) => path === s || path.startsWith(s + '/')).sort((a, b) => b.length - a.length)[0] ?? null;
  }

  javaFiles(name) {
    const { sources } = this.project(name);
    return this.under(name).filter((k) => k.endsWith('.java') && sources.some((s) => k.startsWith(s + '/')));
  }
}

export const workspace = new Workspace();

/** zip などから取り込む。中の .project を見て、プロジェクトの名前と一番上のフォルダーを決める */
export function filesToProjects(files, fallback) {
  const names = [...files.keys()];
  const roots = names.filter((n) => /(^|\/)\.project$/.test(n)).map((n) => n.slice(0, -'.project'.length)).sort((a, b) => a.length - b.length)
    .filter((r, i, all) => !all.slice(0, i).some((x) => r.startsWith(x)));
  if (!roots.length) {
    const top = new Set(names.map((n) => n.split('/')[0]));
    const single = top.size === 1 && names.some((n) => n.includes('/')) && !['src', 'WebContent'].includes([...top][0]);
    roots.push(single ? [...top][0] + '/' : '');
  }
  return roots.map((root) => {
    const project = files.get(root + '.project');
    const name = (project && /<name>\s*([^<]+?)\s*<\/name>/.exec(decodeText(project))?.[1]) || baseName(root) || fallback;
    const out = new Map();
    for (const [k, v] of files) {
      if (!k.startsWith(root) || k === root) continue;
      const path = name + '/' + k.slice(root.length);
      if (/^[^/]+\/(bin|build\/classes)\//.test(path) || path.endsWith('.class')) continue;
      out.set(path, k.endsWith('/') ? '' : isTextPath(k) ? decodeText(v) : v);
    }
    return { name, files: out };
  });
}
