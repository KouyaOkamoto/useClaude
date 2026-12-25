// React などの画面（Vite と同じ形: index.html と src/main.jsx）を、esbuild で 1 つにまとめて Web アプリに入れる。
// まとめたものはワークスペースには書かず、配備するとき（js/servers.js）に Tomcat のフォルダーに置く。
import { workspace, baseName, parentOf, toBytes, isTextPath, decodeText, ENTRY } from './workspace.js';
import { npm, gunzip, find, inside, read as readPart, optional, isBuiltin, split } from './npm.js';
import { PREFIX } from './web.js';

let tool = null;
/** esbuild は大きい（約 4 MB）ので、使うときに初めて読む */
const esbuild = () => (tool ??= (async () => {
  const [m, wasmModule] = await Promise.all([
    import('../vendor/esbuild/browser.min.js'),
    fetch(new URL('../vendor/esbuild/esbuild.wasm.gz', import.meta.url)).then(async (r) => {
      if (!r.ok) throw new Error(`esbuild を読み込めません（HTTP ${r.status}）`);
      return WebAssembly.compile(await gunzip(r).arrayBuffer());
    }),
  ]);
  await m.initialize({ wasmModule, worker: true });
  return m;
})().catch((e) => { tool = null; throw e; }));

const LOADERS = { js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx', ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx', css: 'css', json: 'json', txt: 'text' };
const TRY = ['', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.json', '/index.tsx', '/index.ts', '/index.jsx', '/index.js'];

/** esbuild のメッセージのうち、よく出るもの */
const JA = [
  [/^Expected (.+) but found (.+)$/, (a, b) => `${a} が必要なところに ${b} があります`],
  [/^Unexpected closing (.+) tag does not match opening (.+) tag$/, (a, b) => `閉じタグ ${a} が、開始タグ ${b} と合いません`],
  [/^Unexpected closing "([^"]+)" tag does not match opening "([^"]+)" (?:tag|fragment)$/, (a, b) => `閉じタグ </${a}> が、開始タグ <${b}> と合いません`],
  [/^Unexpected end of file before a closing "([^"]*)" tag$/, (a) => `<${a}> が閉じられていません`],
  [/^Unexpected end of file$/, () => '途中で終わっています（かっこやタグの閉じ忘れなど）'],
  [/^Unexpected (.+)$/, (a) => `ここに ${a} は書けません`],
  [/^Unterminated string literal$/, () => '文字列が閉じられていません'],
  [/^Unterminated template literal$/, () => 'テンプレート文字列（`）が閉じられていません'],
  [/^The character "(.+)" is not valid inside a JSX element$/, (a) => `JSX の中に "${a}" はそのまま書けません（{"${a}"} と書きます）`],
  [/^No matching export in "(.+)" for import "(.+)"$/, (a, b) => `${a.replace(/^\w+:/, '')} に "${b}" という export がありません`],
  [/^The symbol "(.+)" has already been declared$/, (a) => `"${a}" は、もう宣言されています`],
  [/^Cannot assign to "(.+)" because it is a constant$/, (a) => `const の "${a}" には代入できません`],
  [/^"await" can only be used inside an "async" function$/, () => 'await は、async を付けた関数の中でだけ使えます'],
];
const japanese = (text) => { for (const [r, f] of JA) { const m = r.exec(text); if (m) return f(...m.slice(1)); } return text; };

/** 画面で起きたエラーを、下に出し、AI（js/agent.js）からも読めるようにする */
const WATCH = `<script>(()=>{const l=window.ideErrors=[];const add=(k,t)=>{t=String(t).split("\\n")[0].slice(0,400);if(l.length<20&&!l.some((x)=>x.text===t))l.push({kind:k,text:t});if(k!=="error")return;
const show=()=>{let d=document.getElementById("ide-error");if(!d){d=document.createElement("div");d.id="ide-error";d.style.cssText="position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:#b3261e;color:#fff;font:13px/1.6 monospace;padding:8px 14px;white-space:pre-wrap";document.body.append(d)}d.textContent="画面のエラー: "+t};document.body?show():addEventListener("DOMContentLoaded",show)};
addEventListener("error",(e)=>{if(e.message)add("error",e.message)});addEventListener("unhandledrejection",(e)=>add("error",e.reason&&e.reason.message||e.reason));
const o=console.error;console.error=(...a)=>{let f=a[0];if(typeof f==="string"){let i=1;f=f.replace(/%[sdoOc]/g,()=>String(a[i++]))}else f=f&&f.message||f;add("console.error",f);o.apply(console,a)}})()</script>`;

const normalize = (path) => { const out = []; for (const x of path.split('/')) if (x === '..') out.pop(); else if (x && x !== '.') out.push(x); return out.join('/'); };
const escape = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

class Front {
  #contexts = new Map();
  #queue = Promise.resolve();

  /** 画面のフォルダーの下のファイル */
  files(project) { const { front } = workspace.project(project); return front ? workspace.under(front).filter((f) => !f.endsWith('/')) : []; }

  /** ファイルが画面のものか */
  owns(path) { const p = path.split('/')[0]; return workspace.exists(p) && Boolean(workspace.project(p).front) && path.startsWith(workspace.project(p).front + '/'); }

  /** まとめる。{ problems, files: Map(Web アプリの中のパス → 中身) }。画面がなければ null。edited は、保存していない内容 */
  build(project, edited = null) {
    if (!workspace.exists(project) || !workspace.project(project).front) return null;
    const job = this.#queue.then(() => this.#build(project, edited));
    this.#queue = job.catch(() => {});
    return job;
  }

  async #build(project, edited) {
    const { front: dir, context, webapp } = workspace.project(project);
    const tree = await npm.of(project);
    const key = `${project}\n${edited ? 'edit' : 'saved'}`;
    let c = this.#contexts.get(key);
    // .jsx を画像などと同じバイト列で持っているワークスペースもある（文字として扱う前に取り込んだもの）
    const read = (f) => { const v = edited?.get(f) ?? workspace.read(f); return typeof v !== 'string' && isTextPath(f) ? decodeText(v) : v; };
    const inputs = new Map(this.files(project).map((f) => [f, read(f)]));
    if (c && c.tree === tree && c.dir === dir && c.context === context && c.last && c.inputs.size === inputs.size && [...inputs].every(([f, v]) => c.inputs.get(f) === v)) return c.last;
    const html = dir + '/index.html';
    const page = String(inputs.get(html) ?? '');
    const at = ENTRY.exec(page);
    if (!at) return { problems: [], files: new Map() };
    const base = context ? `/${context}/` : '/';
    const entry = normalize(at[1].startsWith('/') ? dir + at[1] : `${dir}/${at[1]}`);
    const env = this.#env(String(inputs.get(dir + '/.env') ?? ''), base);
    if (!c || c.dir !== dir || c.context !== context || c.entry !== entry || c.env !== env) {
      c?.esbuild?.dispose();
      c = { dir, context, entry, inputs, env, esbuild: null, last: null };
      this.#contexts.set(key, c);
    }
    c.inputs = inputs;
    c.tree = tree;
    c.last = null;
    let r;
    if (!inputs.has(entry)) r = { errors: [{ text: `${at[1]} がありません`, location: null, at: page.indexOf(at[1], at.index) }], warnings: [], outputFiles: [] };
    else {
      const m = await esbuild();
      c.esbuild ??= await m.context(this.#options(c, base));
      r = await c.esbuild.rebuild().catch((e) => { if (!e.errors) throw e; return e; });
    }
    const problems = [...(r.errors ?? []).map((x) => this.#problem(x, true, c, html)), ...(r.warnings ?? []).filter((x) => !x.location?.file.startsWith('npm:')).map((x) => this.#problem(x, false, c, html))];
    problems.push(...this.#packages(c));
    const files = new Map();
    const failed = problems.filter((x) => x.error);
    if (failed.length) files.set('index.html', `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>ビルドのエラー</title></head><body style="font:14px/1.8 sans-serif;margin:2em"><h1 style="font-size:1.3em;color:#b3261e">画面をビルドできませんでした</h1>${failed.map((x) => `<p style="font-family:monospace;white-space:pre-wrap">${escape(`${x.file.slice(project.length + 1)}:${x.line}  ${x.message}`)}</p>`).join('')}</body></html>`);
    else {
      for (const [f, v] of inputs) if (f.startsWith(dir + '/public/')) files.set(f.slice(dir.length + 8), v);
      let style = '';
      for (const o of r.outputFiles) {
        const name = o.path.replace(/^\/+/, '');
        files.set(name, /\.(js|css|map)$/.test(name) ? o.text : o.contents);
        if (name === 'assets/index.css') style = `<link rel="stylesheet" href="${base}${name}">`;
      }
      let out = page.replace(ENTRY, () => `<script type="module" src="${base}assets/index.js"></script>`);
      // public の中のファイルへの /… は、アプリの場所に直す
      out = out.replace(/(\s(?:href|src)\s*=\s*["'])\/([^"'/][^"']*)/gi, (all, a, u) => (files.has(u.replace(/[?#].*$/, '')) ? a + base + u : all));
      const head = WATCH + style;
      files.set('index.html', /<head[^>]*>/i.test(out) ? out.replace(/<head[^>]*>/i, (x) => x + head) : head + out);
    }
    if (webapp && workspace.isFile(`${webapp}/index.html`)) problems.push({ file: `${webapp}/index.html`, error: false, line: 1, start: 0, end: 0, code: 'ide.front', message: `${html.slice(project.length + 1)} から作った画面が使われるので、この index.html は表示されません` });
    c.last = { problems, files };
    return c.last;
  }

  /** import.meta.env。.env の VITE_ で始まるものも入る。BASE_URL は、React Router などが location と比べるので、この IDE の中での本当の場所にする */
  #env(text, base) {
    const out = { MODE: 'development', DEV: true, PROD: false, SSR: false, BASE_URL: PREFIX + base };
    for (const line of text.split('\n')) { const m = /^\s*(VITE_\w+)\s*=\s*(.*?)\s*$/.exec(line); if (m) out[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2'); }
    return JSON.stringify(out);
  }

  #options(c, base) {
    return {
      entryPoints: { index: 'front:' + c.entry }, bundle: true, write: false, format: 'esm', target: 'es2022', jsx: 'automatic', charset: 'utf8', logLevel: 'silent',
      outdir: '/assets', assetNames: '[name]-[hash]', publicPath: `${base}assets`, sourcemap: 'linked', legalComments: 'none',
      define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env': c.env },
      plugins: [{
        name: 'ide',
        setup: (b) => {
          b.onResolve({ filter: /.*/ }, async (a) => {
            if (a.kind === 'entry-point') return { path: a.path.slice(6), namespace: 'front' };
            if (/^(https?:|data:)/.test(a.path) || a.kind === 'url-token' && a.path.startsWith('#')) return { path: a.path, external: true };
            if (a.namespace === 'npm') return this.#part(c.tree, a);
            const clean = a.path.replace(/\?(url|raw)$/, '');
            const how = a.path.slice(clean.length + 1);
            const local = clean.startsWith('.') || a.kind === 'url-token' || a.kind === 'import-rule' ? `${parentOf(a.importer)}/${clean}` : clean.startsWith('@/') ? `${c.dir}/src/${clean.slice(2)}` : clean.startsWith('/') ? c.dir + clean : null;
            const css = a.kind === 'import-rule' && !/^[./]/.test(clean); // @import "部品/…"
            if (local !== null) {
              // CSS の url(/x.png) は public の中を指す
              if (clean.startsWith('/') && c.inputs.has(`${c.dir}/public${clean}`)) return a.kind === 'url-token' ? { path: base + clean.slice(1), external: true } : { path: `${c.dir}/public${clean}`, namespace: 'front', pluginData: how };
              const f = TRY.map((x) => normalize(clean.startsWith('/') ? c.dir + clean : local) + x).find((x) => c.inputs.has(x));
              if (f) return { path: f, namespace: 'front', pluginData: how };
              const part = css ? await find(c.tree, '', clean, a.kind) : null;
              if (part?.file) return this.#found(part, how);
              const wrong = [...c.inputs.keys()].find((x) => TRY.some((t) => x.toLowerCase() === (normalize(local) + t).toLowerCase()));
              return { errors: [{ text: `"${a.path}" が見つかりません${wrong ? `（大文字と小文字が違います: ${baseName(wrong)}）` : ''}` }] };
            }
            const part = await find(c.tree, '', clean, a.kind);
            return part.file || part.empty && part.why !== 'none' ? this.#found(part, how) : { errors: [{ text: this.#missing(c, a.path, part.why) }] };
          });
          b.onLoad({ filter: /.*/, namespace: 'npm' }, async ({ pluginData: d }) => ({ contents: await readPart(c.tree, d.node, d.file), loader: d.how === 'raw' ? 'text' : d.how === 'url' ? 'file' : /\.module\.css$/i.test(d.file) ? 'local-css' : LOADERS[d.file.split('.').pop().toLowerCase()] ?? 'file', pluginData: d }));
          b.onLoad({ filter: /.*/, namespace: 'none' }, (a) => ({ contents: a.path ? `throw new Error(${JSON.stringify(`Cannot find module '${a.path}'`)});` : '' }));
          b.onLoad({ filter: /.*/, namespace: 'front' }, (a) => {
            const data = c.inputs.get(a.path);
            const ext = a.path.split('.').pop().toLowerCase();
            return { contents: toBytes(data), loader: a.pluginData === 'raw' ? 'text' : a.pluginData === 'url' ? 'file' : /\.module\.css$/i.test(a.path) ? 'local-css' : LOADERS[ext] ?? 'file' };
          });
        },
      }],
    };
  }

  #found(p, how = '') {
    if (p.empty) return { path: '', namespace: 'none' };
    return { path: `${p.node}/${p.file}`, namespace: 'npm', sideEffects: !p.quiet, pluginData: { node: p.node, file: p.file, how } };
  }

  /** npm の部品の中からの import */
  async #part(tree, a) {
    const { node, file } = a.pluginData;
    const path = a.kind === 'url-token' ? a.path.replace(/[?#].*$/, '') : a.path;
    const near = /^(\.|#)/.test(path);
    // CSS の url(x.png) と @import "x.css" は、./ がなくても、まず同じフォルダーを見る
    const loose = !near && (a.kind === 'url-token' || a.kind === 'import-rule');
    let p = near || loose ? await inside(tree, node, file, path, a.kind) : null;
    if (!p || loose && !p.file) p = await find(tree, node, path, a.kind);
    if (p.file || p.empty) return this.#found(p);
    // なくてもよい部品は、本当に使ったときにだけエラーにする
    if (a.kind.startsWith('require') || await optional(tree, node, split(path)[0])) return { path, namespace: 'none' };
    return { errors: [{ text: `${node.replace(/^.*node_modules\//, '')} の中の "${a.path}" が見つかりません` }] };
  }

  /** 画面のソースからの import が見つからないとき */
  #missing(c, path, why) {
    const [name] = split(path);
    if (why === 'sub') return `${name} に "${path}" はありません`;
    if (isBuiltin(name)) return `"${path}" は Node.js の機能なので、ブラウザーで動く画面では使えません`;
    let json = {};
    try { json = JSON.parse(c.inputs.get(`${c.dir}/package.json`)); } catch { /* ない、または書きかけ */ }
    const file = `${c.dir.slice(c.dir.indexOf('/') + 1)}/package.json`;
    if (json.dependencies?.[name] ?? json.devDependencies?.[name]) return `"${name}" は ${file} にありますが、まだ用意できていません（取れなかったときは、${file} に警告が出ます）`;
    return `"${name}" は ${file} の dependencies にありません。書き足すと、IDE が npm から取ります`;
  }

  /** 「問題」ビューの形にする */
  #problem(x, error, c, html) {
    const l = x.location;
    const file = l?.file.replace(/^front:/, '') ?? html;
    const code = String(c.inputs.get(file) ?? '');
    if (!l || !c.inputs.has(file)) {
      const start = x.at ?? 0;
      return { file: html, error, line: String(c.inputs.get(html)).slice(0, start).split('\n').length, start, end: start, code: 'esbuild', message: (l ? `${file}:${l.line} ` : '') + japanese(x.text) };
    }
    // 桁は UTF-8 のバイト数で届く
    const chars = (n) => new TextDecoder().decode(toBytes(l.lineText).subarray(0, n)).length;
    const start = code.split('\n').slice(0, l.line - 1).reduce((n, s) => n + s.length + 1, 0) + chars(l.column);
    return { file, error, line: l.line, start, end: start + Math.max(1, chars(l.column + l.length) - chars(l.column)), code: 'esbuild', message: japanese(x.text) };
  }

  /** package.json についての知らせ */
  #packages(c) {
    const file = c.dir + '/package.json';
    const text = c.inputs.get(file);
    if (typeof text !== 'string') return [];
    let json;
    try { json = JSON.parse(text); } catch (e) { return [{ file, error: false, line: 1, start: 0, end: 1, code: 'ide.front', message: `package.json が JSON として読めません: ${e.message}` }]; }
    const list = [...c.tree.problems];
    for (const name of ['tailwindcss', 'sass', 'less']) if (json.dependencies?.[name] ?? json.devDependencies?.[name]) list.push({ name, message: `${name} は、CSS を作る道具が別に要るので、この IDE では働きません。ふつうの CSS か CSS Modules を使ってください` });
    return list.map(({ name, message }) => {
      const at = text.indexOf(`"${name}"`);
      const start = Math.max(0, at);
      return { file, error: false, line: text.slice(0, start).split('\n').length, start, end: start + (at < 0 ? 1 : name.length + 2), code: 'ide.front', message };
    });
  }
}

export const front = new Front();
