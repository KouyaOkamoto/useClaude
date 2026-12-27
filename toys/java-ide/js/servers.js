// 「サーバー」ビューと、内部 Web ブラウザー。動いているのは本物の Tomcat 11（java/src/ide/Web.java）。
import { h, icon, showMenu, dialog, alertBox, toast } from './ui.js';
import { java } from './java.js';
import { web, toInner, toOuter } from './web.js';
import { lively, moving, wait } from './page.js';
import { capture, fileName } from './screenshot.js';
import { workspace, baseName } from './workspace.js';
import { workbench, Tree } from './workbench.js';
import { hooks } from './editor.js';
import { builder } from './problems.js';
import { front } from './front.js';
import { ConsolePage } from './console.js';
import { breakpointText, refreshDebug } from './launch.js';
import { blank } from './assist.js';
import { prefs } from './prefs.js';

/** スクリーンショットを入れるフォルダー */
const EVIDENCE = 'evidence';
export const SERVER = 'ローカル・ホスト の Tomcat v11.0 サーバー';
const state = { status: 'stopped', debug: false, id: 0, page: null };
/** 配備してあるもの: プロジェクト → 'ok'（同期済み）| 'dirty'（再公開が必要）| 'static'（置き直すだけでよい）| 'busy'（反映している途中）| 'error' */
const published = new Map();
/** 行と変数を記録できるようにコンパイルするプロジェクト（js/trace.js）。配備してあれば、配備し直しになる（true） */
const recorded = new Set();
/** いま配備してあるものの、コンパイルのしかた（java.deploy に渡したもの） */
const built = new Map();
export function recordable(project) {
  if (state.debug && state.status === 'started') return false;
  recorded.add(project);
  // カバレッジのあとは、そのためのコンパイルになっている
  if (!published.has(project) || built.get(project) === '-') return false;
  published.set(project, 'dirty');
  return true;
}
/** カバレッジを記録するプロジェクト（js/coverage.js）。始めるたびに配備し直して、初期化の処理から記録する */
const covered = new Set();
export function cover(projects) {
  if (state.debug && state.status === 'started') throw new Error('Tomcat がデバッグで動いているので、カバレッジを記録できません。サーバーを止めるか、ふつうに始動し直してください。');
  for (const p of projects) { covered.add(p); if (published.has(p)) published.set(p, 'dirty'); }
}
/** 次に配備するときは、ふつうのコンパイルに戻る */
export const uncover = () => covered.clear();
/** いまのテスト用の日付（scenario の --today。なければ ''）と、それぞれのアプリを始めたときの日付 */
let day = '';
const born = new Map();
/** 始めるときに日付を覚えるアプリがあるので、始めたときと日付が違えば、次に使うときに読み込み直す */
const outdated = (p) => published.get(p) === 'ok' && (born.get(p) ?? '') !== day;
/** サーバーの中の日付を、ms だけずらす。name が '' なら本当の日付 */
export async function setToday(name, ms) {
  if (!name && !day) return;
  day = name;
  await java.today(ms);
}
/** 画面のブラウザーからの要求の前に呼ばれる。日付が変わっていれば、読み込み直してから渡す */
web.before = async (path) => {
  const list = modules().filter(outdated);
  if (!list.length) return;
  const inside = (p) => { const c = workspace.project(p).context; return !c || path === `/${c}` || path.startsWith(`/${c}/`); };
  const p = list.sort((x, y) => workspace.project(y).context.length - workspace.project(x).context.length).find(inside);
  if (p) await publish(p);
};
const LABEL = { stopped: '停止', starting: '始動中…', started: '始動済み', stopping: '停止中…' };

const modules = () => prefs.get('deployed').filter((p) => workspace.exists(p) && workspace.project(p).web);
const tree = new Tree({ label: 'サーバー', expanded: new Set(['tomcat']), onopen: (n) => { if (n.id === 'tomcat') menu(n); else if (n.module) openBrowser(`http://localhost:8080/${workspace.project(n.module).context}/`); }, onmenu: menu });
const tool = (name, title, run, enabled = true) => h('button.tool', { title, disabled: !enabled, onclick: () => run().catch(report) }, icon(name));
export const serversView = { id: 'servers', title: 'サーバー', icon: 'servers', element: h('div.view', {}, tree.element), tools: () => [
  tool('debug', state.status === 'started' ? 'デバッグで再始動' : 'デバッグで始動', () => startServer(true), !busy()), tool('run', state.status === 'started' ? '再始動' : '始動', () => startServer(false), !busy()),
  tool('stop', '停止', stopServer, state.status === 'started'), tool('publish', 'サーバーに公開', publish, state.status === 'started'),
] };
const busy = () => state.status === 'starting' || state.status === 'stopping';
const report = (e) => { console.error(e); alertBox('サーバーのエラー', String(e.message ?? e).split('\n')[0], 'error', String(e.message ?? e)); };

function menu(n, x = innerWidth / 2, y = innerHeight / 2) {
  if (!n) return;
  if (n.module) { showMenu([{ label: 'Web ブラウザーで開く', icon: 'web', run: () => tree.onopen(n) }, { label: '除去(R)', icon: 'delete', run: () => remove(n.module).catch(report) }], x, y); return; }
  showMenu([{ label: 'デバッグ(D)', icon: 'debug', enabled: !busy(), run: () => startServer(true).catch(report) }, { label: '始動(S)', icon: 'run', enabled: !busy(), run: () => startServer(false).catch(report) }, { label: '停止(T)', icon: 'stop', enabled: state.status === 'started', run: () => stopServer().catch(report) }, { label: '公開(P)', icon: 'publish', enabled: state.status === 'started', run: () => publish().catch(report) },
    '-', { label: '追加および除去(A)…', run: chooseModules }], x, y);
}

function render() {
  const list = modules();
  const label = { ok: '同期済み', dirty: '再公開', static: '再公開', busy: '公開中…', error: 'エラー' };
  const all = list.every((p) => published.get(p) === 'ok') ? '同期済み' : '再公開';
  tree.set([{ id: 'tomcat', icon: 'server', label: SERVER, openable: true, extra: `[${LABEL[state.status]}${state.status === 'started' ? (state.debug ? '（デバッグ）' : '') + '、' + all : ''}]`,
    children: list.map((p) => ({ id: 'm:' + p, icon: 'webproject', label: p, module: p, openable: true, extra: `[${label[state.status === 'started' ? published.get(p) ?? 'dirty' : 'ok']}]` })) }]);
  workbench.refresh('servers');
  hooks.refresh?.();
}

hooks.debugServer = () => (state.debug && state.id ? { p: { debug: true }, id: state.id, label: SERVER + ' [Apache Tomcat]' } : null);
hooks.debugProject = () => (state.debug && state.status === 'started' ? modules()[0] : null);

export async function startServer(debug = false) {
  if (busy()) return;
  if (state.status === 'started') await stopServer();
  state.status = 'starting';
  state.debug = debug;
  render();
  const page = new ConsolePage(`${SERVER} [Apache Tomcat] ${debug ? 'デバッグ' : ''}`, { stop: () => stopServer().catch(report), input: false });
  state.page = page;
  const t = performance.now();
  try {
    if (java.state !== 'ready') page.write('Java を準備しています…\n');
    const { id } = await java.serverStart({ out: (err, b) => page.out(err, b), exit: () => {} });
    state.id = page.id = id;
    published.clear();
    for (const p of modules()) await deploy(p);
    state.status = 'started';
    web.server = id;
    page.write(`情報: サーバーの起動 [${Math.round(performance.now() - t)}] ミリ秒\n`, 'err');
  } catch (e) {
    state.status = 'stopped';
    state.id = 0;
    page.write(String(e.message ?? e) + '\n', 'err');
    page.finish();
    throw e;
  } finally {
    render();
    refreshDebug();
  }
}

export async function stopServer() {
  if (state.status !== 'started') return;
  state.status = 'stopping';
  web.server = 0;
  render();
  try { await java.serverStop(state.id); } finally {
    state.status = 'stopped';
    state.id = 0;
    state.debug = false;
    web.forget();
    state.page?.finish();
    render();
    refreshDebug();
  }
}

/** React などの画面をまとめる。画面がなければ null。まとめられないときは、エラーを書いたページが入る */
async function screen(project) {
  const r = await front.build(project);
  const errors = r?.problems.filter((p) => p.error) ?? [];
  if (errors.length) state.page?.write(`エラー: ${project} の画面をビルドできませんでした（${errors.length} 個）\n${errors.map((p) => `  ${p.file.slice(project.length + 1)}:${p.line}  ${p.message}\n`).join('')}`, 'err');
  return r?.files ?? null;
}

async function deploy(project) {
  // 途中で変更が届くと 'dirty' か 'static' に変わる。そのときは、終わっても「同期済み」にしない
  published.set(project, 'busy');
  const done = (v) => { if (published.get(project) === 'busy') published.set(project, v); };
  const errors = (await builder.build(project)).filter((p) => p.error && !front.owns(p.file));
  if (errors.length) state.page?.write(`警告: プロジェクト ${project} にはコンパイル・エラーがあります。エラーのあるクラスは配備されません（${errors.length} 個）\n`, 'err');
  try {
    const files = await screen(project);
    // デバッガが覚えるファイルの表は1つなので、ブレークポイントは最後に配備したプロジェクトで効く
    const points = covered.has(project) ? '+' : state.debug ? breakpointText(project) : recorded.has(project) ? '-' : null;
    built.set(project, points);
    born.set(project, day);
    const job = java.deploy(state.id, project, points, files);
    web.deploying = job.catch(() => {});
    await job;
    done('ok');
  } catch (e) {
    done('error');
    state.page?.write(String(e.message ?? e) + '\n', 'err');
    toast(`${project} を配備できませんでした。コンソールを見てください`, 'error');
  }
}

let publishing = Promise.resolve();
/** 変更のあったものを配備し直す。JSP などだけなら置き直すだけで済ませる。used は、これから使うアプリ（日付が違えば、変更がなくても読み込み直す） */
export function publish(used = null) {
  publishing = publishing.catch(() => {}).then(async () => {
    if (state.status !== 'started') return;
    for (const p of modules()) {
      const why = published.get(p);
      const old = p === used && (born.get(p) ?? '') !== day;
      if (why === 'ok' && !old) continue;
      if (why !== 'static' || old) { await deploy(p); continue; }
      published.set(p, 'busy');
      try { await java.publish(p, await screen(p)); } catch (e) { published.set(p, 'dirty'); throw e; }
      if (published.get(p) === 'busy') published.set(p, 'ok');
    }
    render();
  });
  return publishing;
}

let timer = 0;
/** 画面（React など）を直したプロジェクト。配備したら、開いているページを読み込み直して、終わるまで待つ */
const redraw = new Set();
async function refresh() {
  const list = [...redraw].filter((p) => published.get(p) === 'ok');
  for (const p of list) redraw.delete(p);
  const e = workbench.editors.find((x) => x.id === 'browser');
  let url = null;
  try { url = e && toOuter(e.frame.contentWindow.location.href); } catch { /* 外のサイト */ }
  if (!url?.startsWith('http://localhost:8080/') || !list.includes(projectOf(url))) return;
  const loaded = new Promise((done) => { e.frame.addEventListener('load', done, { once: true }); setTimeout(done, 10000); });
  web.quiet++;
  try { e.reload(); await loaded; } finally { web.quiet--; }
  // 描くのも、API を呼ぶのも、読み込みのあと
  const start = performance.now();
  for (let last = start; performance.now() - last < 200 && performance.now() - start < 5000;) {
    if (web.active) last = performance.now();
    await new Promise((r) => { setTimeout(r, 40); });
  }
}
workspace.addEventListener('change', ({ paths }) => {
  let touched = false;
  for (const x of paths) if (front.owns(x)) redraw.add(x.split('/')[0]);
  for (const p of modules()) {
    // スクリーンショットを撮るたびに配備し直すと、ログイン中のセッションなどに影響する
    const hit = paths.filter((x) => x.startsWith(p + '/') && !x.startsWith(`${p}/${EVIDENCE}/`));
    if (!hit.length || !published.has(p)) continue;
    const { webapp } = workspace.project(p);
    const onlyStatic = hit.every((x) => front.owns(x) || x.startsWith(webapp + '/') && !x.startsWith(webapp + '/WEB-INF/lib/') && !x.endsWith('/WEB-INF/web.xml'));
    if (published.get(p) !== 'dirty') published.set(p, onlyStatic ? 'static' : 'dirty');
    touched = true;
  }
  if (!touched) { if (paths.some((x) => prefs.get('deployed').includes(x.split('/')[0]))) render(); return; }
  render();
  clearTimeout(timer);
  timer = setTimeout(() => publish().then(refresh).catch(report), 700);
});

export async function remove(project) {
  prefs.set('deployed', prefs.get('deployed').filter((p) => p !== project));
  published.delete(project);
  render();
  if (state.status === 'started') await startServer(state.debug);
}

export async function chooseModules() {
  const all = workspace.projects().filter((p) => workspace.project(p).web);
  if (!all.length) { await alertBox('追加および除去', 'サーバーに追加できる動的 Web プロジェクトがありません。', 'info'); return; }
  const boxes = all.map((p) => h('label.check', {}, h('input', { type: 'checkbox', value: p, checked: modules().includes(p) }), ' ', p));
  const v = await dialog({ title: '追加および除去', header: { title: '追加および除去', message: 'サーバー上で構成されるリソースを変更します' }, content: h('div.fields.one', {}, boxes), buttons: [{ label: '完了(F)', primary: true, value: () => boxes.map((b) => b.querySelector('input')).filter((i) => i.checked).map((i) => i.value) }, { label: 'キャンセル', value: null }] });
  if (!v) return;
  const removed = modules().some((p) => !v.includes(p));
  prefs.set('deployed', v);
  render();
  if (state.status === 'started') { if (removed) await startServer(state.debug); else await publish(); }
}

export const serverConsole = () => state.page;
export const serverStatus = () => LABEL[state.status];

/** 追加・始動・配備をして、要求を送れるようにする。配備できなければ false。debug を省くと、動いているサーバーをそのまま使う */
export async function prepare(project, debug = state.debug) {
  if (!modules().includes(project)) prefs.set('deployed', [...prefs.get('deployed'), project]);
  while (busy()) await new Promise((r) => { setTimeout(r, 200); });
  if (state.status !== 'started' || state.debug !== debug) await startServer(debug);
  else {
    if (!published.has(project)) published.set(project, 'dirty');
    clearTimeout(timer);
    await publish(project);
  }
  // 配備している間に保存されたものも、反映してから使う
  for (let i = 0; i < 5 && ['dirty', 'static'].includes(published.get(project)); i++) { clearTimeout(timer); await publish(project); }
  await refresh();
  return published.get(project) !== 'error';
}

/** 「サーバーで実行」: 追加・始動・配備をして、そのページを開く */
export async function runOnServer(path, debug = false) {
  await hooks.saveAll();
  const project = path.split('/')[0];
  const p = workspace.project(project);
  if (!p.web) { await alertBox('サーバーで実行', '選択したものは、サーバー上では実行できません（動的 Web プロジェクトではありません）。', 'error'); return; }
  prefs.set('lastLaunch', { type: 'server', file: path, debug });
  if (busy()) { toast('サーバーの準備中です。少し待ってからもう一度実行してください'); return; }
  try {
    if (!await prepare(project, debug)) return;
    openBrowser(`http://localhost:8080/${p.context ? p.context + '/' : ''}${urlOf(path, p)}`);
  } catch (e) {
    report(e);
  }
}

/** ファイルに対応する URL（コンテキストの下） */
function urlOf(path, p) {
  if (front.owns(path)) return '';
  if (p.webapp && path.startsWith(p.webapp + '/') && workspace.isFile(path)) {
    const rest = path.slice(p.webapp.length + 1);
    if (!rest.startsWith('WEB-INF/')) return rest.split('/').map(encodeURIComponent).join('/');
    toast('WEB-INF の中のファイルは、ブラウザーから直接は開けません。サーブレットから転送してください', 'warning');
    return '';
  }
  if (path.endsWith('.java')) {
    const code = workspace.read(path);
    const at = blank(code).search(/@WebServlet\b/);
    const url = at < 0 ? null : /^@WebServlet\s*\((?:[^)]*?(?:urlPatterns|value)\s*=\s*)?\s*\{?\s*"([^"]+)"/.exec(code.slice(at));
    if (url) return url[1].replace(/^\//, '').replace(/\*.*$/, '');
    const xml = workspace.read(p.webapp + '/WEB-INF/web.xml');
    if (xml) {
      const d = new DOMParser().parseFromString(xml, 'text/xml');
      const s = [...d.getElementsByTagName('servlet')].find((x) => x.getElementsByTagName('servlet-class')[0]?.textContent.trim().endsWith(baseName(path).slice(0, -5)));
      const name = s?.getElementsByTagName('servlet-name')[0]?.textContent.trim();
      const m = [...d.getElementsByTagName('servlet-mapping')].find((x) => x.getElementsByTagName('servlet-name')[0]?.textContent.trim() === name);
      if (m) return m.getElementsByTagName('url-pattern')[0].textContent.trim().replace(/^\//, '').replace(/\*.*$/, '');
    }
  }
  return '';
}

// ------------------------------------------------------------------ 内部 Web ブラウザー

export class Browser {
  id = 'browser';
  icon = 'web';
  title = 'ブラウザー';
  constructor() {
    this.address = h('input', { 'aria-label': 'アドレス', spellcheck: 'false', onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) this.go(this.address.value.trim()); } });
    this.frame = h('iframe', { title: '内部 Web ブラウザー' });
    this.frame.addEventListener('load', () => {
      try {
        const { location: l, document: d } = this.frame.contentWindow;
        if (l.href === 'about:blank') return;
        this.address.value = toOuter(l.href);
        this.title = d.title || 'ブラウザー';
        workbench.renderEditors();
        this.#follow(this.frame.contentWindow);
      } catch { /* 外のサイト */ }
    });
    const b = (name, title, run) => h('button.tool', { title, onclick: run }, icon(name));
    this.element = h('div.browser', {}, h('div.address', {}, b('back', '戻る', () => this.frame.contentWindow.history.back()), b('forward', '進む', () => this.frame.contentWindow.history.forward()), b('refresh', '更新', () => this.reload()), this.address, b('run', '指定 URL に移動', () => this.go(this.address.value.trim())),
      b('camera', 'スクリーンショット', (e) => this.menu(e.currentTarget)),
      b('web', '新しいタブで開く', () => window.open(toInner(this.address.value), '_blank'))), this.frame);
  }

  /** React Router などは、読み込まずに URL だけを変える */
  #follow(win) {
    const show = () => { if (document.activeElement !== this.address) this.address.value = toOuter(win.location.href); };
    const { history } = win;
    for (const k of ['pushState', 'replaceState']) { const old = history[k]; history[k] = function (...a) { old.apply(this, a); show(); }; }
    win.addEventListener('popstate', show);
    win.addEventListener('hashchange', show);
  }

  go(url) {
    if (!/^https?:/.test(url)) url = 'http://' + url;
    this.address.value = url;
    const inner = toInner(url);
    if (!inner.startsWith('/')) { toast('内部ブラウザーで開けるのは http://localhost:8080/ の下だけです', 'warning'); return; }
    // 同じ URL でも読み込み直す
    if (this.frame.contentWindow && this.frame.src && new URL(inner, location.href).href === this.frame.contentWindow.location.href) this.reload();
    else this.frame.src = inner;
  }

  reload() { this.frame.contentWindow.location.reload(); }

  menu(button) {
    const r = button.getBoundingClientRect();
    const bar = prefs.get('shotBar');
    const shoot = (full, copy) => () => this.shoot(full, copy).catch((e) => { console.error(e); alertBox('スクリーンショット', String(e.message ?? e), 'error'); });
    showMenu([{ label: '見えている範囲を保存', icon: 'camera', run: shoot(false) }, { label: 'ページ全体を保存', icon: 'camera', run: shoot(true) }, '-',
      { label: '見えている範囲をコピー', run: shoot(false, true) }, { label: 'ページ全体をコピー', run: shoot(true, true) }, '-',
      { label: 'URL と日時を入れる', checked: bar, run: () => prefs.set('shotBar', !bar) }], r.left, r.bottom);
  }

  async shoot(full, copy) {
    const win = this.page();
    const shot = capture(win, { full, bar: prefs.get('shotBar') });
    if (copy) {
      // クリップボードには、押した直後に頼まないと書けない
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': shot.then((s) => s.blob) })]);
      toast('スクリーンショットをコピーしました');
      return;
    }
    const path = await saveShot(await shot);
    hooks.reveal?.(path);
    toast(`${path} に保存しました`);
  }

  /** 開いているページの window */
  page() {
    const win = this.frame.contentWindow;
    let href = 'about:blank';
    try { href = win.location.href; } catch { /* ほかのサイトに移っている */ }
    if (!toOuter(href).startsWith('http://localhost:8080/')) throw new Error('撮れるのは http://localhost:8080/ の下のページだけです。先にページを開いてください');
    return win;
  }

  /** AI から撮る。画面の広さによらず同じ大きさになるように、そのあいだだけ枠の大きさをそろえる */
  async shootAt({ width, height, full, bar }) {
    const win = this.page();
    const old = this.frame.style.cssText;
    this.frame.style.cssText = `position:absolute;left:0;top:32px;flex:none;width:${width}px;height:${height}px`;
    try {
      // 幅が変わったあとの、並べ直しを待つ。動きのあるページは、スクリプトや CSS の動きが終わるまで
      await wait(lively(win.document) ? 200 : 20);
      if (moving(win.document)) await wait(180);
      return await capture(win, { full, bar });
    } finally { this.frame.style.cssText = old; }
  }
}

/** URL の Web アプリのプロジェクト。コンテキストがいちばん長く合うもの */
export function projectOf(url, projects = workspace.projects()) {
  const context = (p) => workspace.project(p).context;
  return projects.filter((p) => workspace.project(p).web && (!context(p) || `${new URL(url).pathname}/`.startsWith(`/${context(p)}/`))).sort((a, b) => context(b).length - context(a).length)[0];
}

/** プロジェクトの evidence フォルダーに保存する。path を省くと、日時とページの名前から決める */
export async function saveShot(shot, path = null) {
  if (!path) {
    const project = projectOf(shot.url);
    if (!project) throw new Error('このページのプロジェクトが見つからないので、保存先を決められません');
    const base = `${project}/${EVIDENCE}/${fileName(shot.url, shot.time)}`;
    path = base;
    for (let i = 2; workspace.exists(path); i++) path = base.replace(/\.png$/, `-${i}.png`);
  }
  await workspace.write(path, new Uint8Array(await shot.blob.arrayBuffer()));
  // 撮り直したときに、開いている画像が前のままにならないように
  const old = workbench.editors.find((e) => e.path === path);
  if (old) workbench.removeEditor(old);
  return path;
}

export function openBrowser(url) {
  const e = workbench.open(workbench.editors.find((x) => x.id === 'browser') ?? new Browser());
  if (url) e.go(url);
  return e;
}
/** 内部ブラウザーに表示し、読み込みが終わるのを待つ。{ status, url, title, text } を返す。# の後ろだけが違うときは読み込みが起きないので、reload を付けなければ、画面が変わるのを待つだけ */
export async function show(url, reload = false) {
  const { frame } = openBrowser();
  const next = new URL(toInner(url), location.href).href;
  let now = '';
  try { now = frame.contentWindow.location.href; } catch { /* 外のサイト */ }
  if (next.includes('#') && next !== now && next.split('#')[0] === now.split('#')[0]) {
    const win = frame.contentWindow;
    const changed = new Promise((done) => { win.addEventListener('hashchange', done, { once: true }); setTimeout(done, 2000); });
    win.location.href = next;
    await changed;
    if (!reload) {
      openBrowser().address.value = url;
      return { status: win.performance.getEntriesByType('navigation')[0]?.responseStatus || 0, url: toOuter(win.location.href), title: win.document.title, text: win.document.body?.innerText ?? '' };
    }
  }
  const loaded = new Promise((resolve) => {
    const done = () => { if (frame.contentWindow.location.href === 'about:blank') return; frame.removeEventListener('load', done); resolve(); };
    frame.addEventListener('load', done);
  });
  openBrowser(url);
  await loaded;
  const { document: d, location: l, performance: p } = frame.contentWindow;
  return { status: p.getEntriesByType('navigation')[0]?.responseStatus || 0, url: toOuter(l.href), title: d.title, text: d.body?.innerText ?? '' };
}
export const initServers = render;
