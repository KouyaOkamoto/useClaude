// PC の AI からの実行の依頼に答える。docker exec にあたるもの。
// .java-ide/ide.sh が requests/ に依頼を置く → ここで実行する → results/ に出力（.txt）と終了コード（.done）を置く。
// 許可されるまでは断る。画面の確認ダイアログは出さず、できないときは理由を返す。
import { workspace, baseName, toBytes } from './workspace.js';
import { builder } from './problems.js';
import { textEditors } from './editor.js';
import { begin, mainFiles, stop } from './launch.js';
import { describe, prepareTests, runTests, selectTests, testFiles } from './junit.js';
import { prepare, serverConsole, serverStatus, show, openBrowser, projectOf, saveShot } from './servers.js';
import { mysql, startMySQL, refreshDatabases } from './database.js';
import { MySQLClient, splitSql, formatResult } from './mysql-client.js';
import { databaseOf, dump, load } from './snapshot.js';
import { java } from './java.js';
import { web, toOuter } from './web.js';
import * as ui from './page.js';
import { prefs } from './prefs.js';
import { folder } from './folder.js';
import { note, running, track } from './log.js';

const LIMIT = 100000;
const ROWS = 200;

/** タブに出す履歴。新しい順 { time, args, code, status（HTTP の番号） } */
export const history = [];
export const events = new EventTarget();

/** 終了コードを付けて断る */
class Refused extends Error { constructor(message, code = 2) { super(message); this.code = code; } }

const cut = (s) => (s.length > LIMIT ? `…（長いので、最後の ${LIMIT} 文字だけ）\n${s.slice(-LIMIT)}` : s);
const projects = () => workspace.projects().filter((p) => folder.includes(p + '/x'));
const short = (path) => (folder.single && path.startsWith(folder.single + '/') ? path.slice(folder.single.length + 1) : path);

/** フォルダーから見たパス → ワークスペースのパス */
function resolve(path) {
  let p = path.replace(/\\/g, '/').replace(/^(\.?\/)+/, '').replace(/\/$/, '');
  if (folder.single && p.split('/')[0] !== folder.single) p = p ? `${folder.single}/${p}` : folder.single;
  if (!workspace.exists(p)) throw new Refused(`見つかりません: ${path}（フォルダーの一番上からのパスで書いてください）`);
  if (!folder.includes(p)) throw new Refused(`連携していないプロジェクトです: ${path}`);
  return p;
}

/** これから作る PNG のパス */
function target(path, force) {
  let p = path.replace(/\\/g, '/').replace(/^(\.?\/)+/, '');
  if (folder.single && p.split('/')[0] !== folder.single) p = `${folder.single}/${p}`;
  if (!/\.png$/i.test(p) || p.split('/').some((s) => !s || s === '..' || s === '.')) throw new Refused(`保存先は .png で終わるパスにしてください: ${path}`);
  if (!p.includes('/') || !workspace.exists(p.split('/')[0]) || !folder.includes(p)) throw new Refused(`保存先は、連携しているプロジェクトの中にしてください（例: ${projects()[0] ?? 'プロジェクト名'}/evidence/01.png）: ${path}`);
  if (workspace.exists(p) && !force) throw new Refused(`もうあります: ${path}（撮り直して上書きするなら --force）`);
  return p;
}

/** 先頭のオプションを読む。names は { '--db': 'db' } の形 */
function options(args, names, anywhere = false) {
  const out = {};
  const rest = [];
  while (args.length) {
    const a = args.shift();
    if (names[a]) {
      if (!args.length) throw new Refused(`${a} に値がありません`);
      const v = args.shift();
      if (names[a] === 'headers') (out.headers ??= []).push(v); else out[names[a]] = v;
    } else {
      rest.push(a);
      if (!anywhere) { rest.push(...args.splice(0)); }
    }
  }
  return [out, rest];
}

const seconds = (v, normal) => { const n = v === undefined ? normal : Number(v); if (!(n > 0)) throw new Refused(`--timeout は秒数で書いてください: ${v}`); return Math.min(n, 600); };

async function limit(job, s, onstop, message = `${s} 秒で終わらなかったので止めました（--timeout 秒数 で延ばせます）`) {
  let timer;
  const over = Symbol('over');
  const r = await Promise.race([job, new Promise((done) => { timer = setTimeout(() => done(over), s * 1000); })]);
  clearTimeout(timer);
  if (r !== over) return r;
  await onstop?.();
  throw new Refused(message, 124);
}

/** 準備の処理を待つ。待つのをやめるだけで、処理は裏で続く */
const step = (label, job, s = 60) => limit(job, s, null, `${label}が ${s} 秒たっても終わりません。\n裏では続いているので、少し待ってからもう一度試してください。それでも同じなら、sh .java-ide/ide.sh restart で IDE を再起動できます。`);
const startJava = () => step('Java の準備', java.start(), 100);
const build = (project) => step(`${project} のビルド`, builder.build(project));

function report(names) {
  const list = names.flatMap((p) => builder.problems.get(p) ?? []);
  return { errors: list.filter((p) => p.error).length, text: list.map((p) => `${p.error ? 'エラー' : '警告'}  ${short(p.file)}:${p.line}  ${p.message.trim().replace(/\s*\n\s*/g, ' / ')}`).join('\n') };
}

/** 画面の状態のせいで、フォルダーの内容と実行した内容が違うときの注意 */
function notes(project) {
  const out = [];
  if ([...folder.conflicts].some((p) => p.startsWith(project + '/'))) out.push('注意: フォルダーと IDE の両方で変わったファイルがあり、IDE 側の内容で動かしました。IDE の「Claude」タブで、どちらを残すか選んでもらってください。');
  const dirty = textEditors().filter((e) => e.dirty && e.path.startsWith(project + '/'));
  if (dirty.length) out.push(`注意: IDE で保存していない編集は、実行には含まれていません（${dirty.map((e) => baseName(e.path)).join('、')}）。`);
  return out.map((s) => s + '\n').join('');
}

function address(path) {
  const url = new URL(/^https?:/.test(path) ? path : path.replace(/^\/?/, '/'), 'http://localhost:8080');
  if (url.origin !== 'http://localhost:8080') throw new Refused(`開けるのは http://localhost:8080/ の下だけです: ${path}`);
  return url;
}

/** URL の Web アプリを配備して、要求を送れるようにする。log() は、この依頼のあとに出た Tomcat のログ */
async function deploy(url) {
  const apps = projects().filter((p) => workspace.project(p).web);
  const project = projectOf(url, apps);
  if (!project) throw new Refused(`このパスの Web アプリがありません。使えるもの: ${apps.map((p) => `/${workspace.project(p).context}/`).join(' ') || 'なし'}`);
  await startJava();
  const page = serverConsole();
  const before = page?.text.length ?? 0;
  const log = () => { const now = serverConsole(); return now ? now.text.slice(now === page ? before : 0).trim() : ''; };
  const ok = await step(`Tomcat への ${project} の配備`, prepare(project), 100);
  return { project, log, failed: ok ? '' : `配備できませんでした。\n${report([project]).text}\n${log()}\n` };
}

/** いま開いているページの window */
function current() {
  try { return openBrowser().page(); } catch (e) { throw new Refused(`${e.message}（open /プロジェクト名/パス）`); }
}

/** 印だけのオプション（値のないもの）を抜き出す */
function flagsOf(args, names) {
  const on = new Set(args.filter((a) => names.includes(a)));
  return [on, args.filter((a) => !on.has(a))];
}

const nth = (v) => { if (v !== undefined && !(Number.isInteger(Number(v)) && v > 0)) throw new Refused(`--nth は 1 からの番号です: ${v}`); return v === undefined ? undefined : Number(v); };

/** 画面を操作し、起きたことと、そのあとの画面を返す */
async function act(o, accept, action, quiet) {
  const win = current();
  const here = new URL(toOuter(win.location.href));
  const time = seconds(o.timeout, 30);
  // 直前の編集を配備してから
  const { project, log, failed } = await deploy(here);
  if (failed) return [failed, 1];
  const r = await ui.operate(win, () => action(win), { accept, answer: o.answer ?? null, time, quiet });
  let now;
  try {
    now = { url: toOuter(win.location.href), title: win.document.title, text: win.document.body?.innerText ?? '' };
  } catch { return [`${r.value.join('\n')}\n${r.said.join('\n')}\nlocalhost の外のページに移りました。ここから先は操作できません。\n`, 1]; }
  // 画面の移動の結果。移動していなければ、裏の通信（fetch）の番号は画面の番号ではない
  const page = r.requests.findLast((x) => x.destination === undefined || x.destination === 'iframe' || x.destination === 'document');
  const status = page?.status || undefined;
  const bad = r.requests.some((x) => x.status >= 500);
  return [`${notes(project)}${[...r.value, ...r.said, ...r.requests.map((x) => `${x.method} ${x.path} → ${x.status || '応答なし'}`)].join('\n')}\n${r.late ? `注意: ${time} 秒たっても読み込みが終わりません（--timeout 秒数 で延ばせます）\n` : ''}URL: ${now.url}\n題名: ${now.title}\n\n${now.text.trim().slice(0, 4000)}\n${bad && log() ? `\n===== Tomcat のログ =====\n${log()}\n` : ''}`,
    r.late ? 124 : status >= 400 || r.said.some((x) => x.startsWith('入力チェック')) ? 1 : 0, status];
}

// ------------------------------------------------------------------ 依頼ごとの処理。[出力, 終了コード, HTTP の番号] を返す

async function connect(db = '') {
  if (prefs.get('dbPassword') === null) throw new Refused('MySQL の初期設定（root のパスワード）が済んでいません。IDE の画面で決めてもらってください。');
  if (mysql.state !== 'running' && !await step('MySQL の準備', startMySQL(), 100)) throw new Refused('MySQL を始められませんでした。');
  return step('MySQL への接続', MySQLClient.connect(mysql, { user: prefs.get('dbUser'), password: prefs.get('dbPassword'), database: db }), 30);
}

/** 復元する前の状態を、自動で残しておく名前 */
const BEFORE = 'before-restore';
const rowsText = (summary) => summary.map(([t, n, next]) => `  ${t}: ${n} 行${next ? `（次の番号 ${next}）` : ''}\n`).join('') || '  （表はありません）\n';
/** 接続を開いて job(query) を行う。1 つの文が終わらなければ、接続を切って止める */
async function withDatabase(label, s, job) {
  const c = await connect();
  const query = async (sql) => (await limit(c.query(sql), s, () => c.close())).at(-1);
  try { return await track(label, job(query)); } finally { if (!c.closed) c.close(); }
}

const COMMANDS = {
  async run(args) {
    const [o, [path, ...rest]] = options(args, { '--stdin': 'stdin', '--timeout': 'timeout' });
    if (!path) throw new Refused('使い方: run [--stdin 文字列] [--timeout 秒数] ファイル.java [引数…]');
    const time = seconds(o.timeout, 60);
    const p = resolve(path);
    const project = p.split('/')[0];
    const files = mainFiles(project).filter((f) => f === p || f.startsWith(p + '/'));
    if (!files.length) throw new Refused(`main メソッドがありません: ${path}`);
    if (files.length > 1) throw new Refused(`main メソッドのあるクラスが複数あります。1 つ選んでください:\n${files.map(short).join('\n')}`);
    await startJava();
    await build(project);
    const r = report([project]);
    if (r.errors) return [`コンパイルエラーがあるので、実行していません。\n${r.text}\n`, 1];
    const { page, done } = await step('プログラムの開始', begin(files[0], false, rest));
    page.feed((o.stdin ?? '').replace(/\\n/g, '\n'));
    let status;
    try { status = await limit(done, time, () => stop(page)); } catch (e) { e.output = page.text; throw e; }
    return [notes(project) + page.text, status ?? 1];
  },

  async build(args) {
    const names = args.length ? [resolve(args[0]).split('/')[0]] : projects();
    await startJava();
    for (const p of names) await build(p);
    const r = report(names);
    return [r.text ? `${r.text}\n` : 'エラーはありません。\n', r.errors ? 1 : 0];
  },

  async test(args) {
    const [o, [target]] = options(args, { '--timeout': 'timeout' }, true);
    const time = seconds(o.timeout, 120);
    const [path, method] = (target ?? '').split('#');
    const p = path ? resolve(path) : null;
    let out = '';
    for (const n of p ? [p.split('/')[0]] : projects()) {
      const added = await prepareTests(n);
      if (added.length) out += `${n} のビルド・パス（.classpath）に追加しました: ${added.join('、')}\n`;
    }
    const names = p ? [p.split('/')[0]] : projects().filter((n) => testFiles(n).length);
    if (method && !p?.endsWith('.java')) throw new Refused('メソッドは、ファイル.java#メソッド名 と書いてください');
    let code = 0;
    for (const project of names) {
      const selection = selectTests(p ?? project).map((c) => (method ? `${c}#${method}` : c));
      if (!selection.length) throw new Refused(`JUnit 5 のテストがありません: ${path}`);
      await startJava();
      await build(project);
      const r = report([project]);
      if (r.errors) { out += `${project}: コンパイルエラーがあるので、テストしていません。\n${r.text}\n`; code = 1; continue; }
      const { session, page, done } = await step('テストの開始', runTests(project, p ? baseName(p).replace(/\.java$/, '') + (method ? `#${method}` : '') : project, selection));
      const text = () => `${notes(project)}${describe(session)}${page.text.trim() ? `\n===== 出力 =====\n${page.text.trimEnd()}\n` : ''}`;
      let status;
      try { status = await limit(done, time, () => stop(page)); } catch (e) { e.output = out + text(); throw e; }
      if (!session.nodes.size || !session.tests.length && !session.bad.length) { out += `動かせるテストがありません: ${target ?? project}\n${page.text}`; code = 1; continue; }
      out += names.length > 1 ? `■ ${project}\n${text()}\n` : text();
      if (status) code = 1;
    }
    if (!names.length) throw new Refused('JUnit 5 のテストがありません。test フォルダー（Maven の形なら src/test/java）に、@Test の付いたメソッドのあるクラスを作ってください。');
    return [out, code];
  },

  async sql(args) {
    const [o, rest] = options(args, { '--db': 'db', '-f': 'file', '--file': 'file', '--timeout': 'timeout' }, true);
    const text = o.file ? workspace.read(resolve(o.file)) : rest.join(' ');
    if (typeof text !== 'string' || !text.trim()) throw new Refused('使い方: sql [--db データベース名] "SQL"　または　sql -f ファイル.sql');
    const c = await connect(o.db);
    let out = '';
    try {
      const { list, rest: last } = splitSql(text);
      for (const { sql, end } of [...list, { sql: last }]) {
        if (!sql.replace(/--[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\//g, '').trim()) continue;
        const t = performance.now();
        const results = await limit(track('SQL', c.query(sql)), seconds(o.timeout, 60), () => c.close());
        for (const r of results) {
          const shown = r.rows?.length > ROWS ? { ...r, rows: r.rows.slice(0, ROWS) } : r;
          out += formatResult(shown, (performance.now() - t) / 1000, end === 'G').trimEnd() + '\n';
          if (shown !== r) out += `（全部で ${r.rows.length} 行。先頭の ${ROWS} 行だけ）\n`;
        }
      }
      return [out, 0];
    } catch (e) { e.output = out; throw e; } finally {
      if (!c.closed) c.close();
      refreshDatabases();
    }
  },

  async db(args) {
    const [flags, left] = flagsOf(args, ['--force']);
    const [o, [action, name, ...more]] = options(left, { '--db': 'db', '--timeout': 'timeout' }, true);
    const usage = '使い方: db save 名前 [--db データベース名] [--force]　|　db restore 名前　|　db list';
    const s = seconds(o.timeout, 60);
    if (action === 'list' && !name) {
      const list = await folder.snapshots();
      return [list.map((x) => `${x.name}  ${new Date(x.time).toLocaleString('ja-JP')}  ${Math.ceil(x.size / 1024)} KB\n`).join('') || '保存したものはありません。db save 名前 で保存できます。\n', 0];
    }
    if (!['save', 'restore'].includes(action) || !name || more.length) throw new Refused(usage);
    if (/[\\/:*?"<>|\x00-\x1f]|^[.\s-]|[.\s]$/.test(name) || name.length > 80) throw new Refused(`名前に使えない文字があります: ${name}`);
    const saved = await folder.readSnapshot(name);

    if (action === 'save') {
      if (name === BEFORE) throw new Refused(`${BEFORE} は、復元する前の状態を自動で残すための名前です。別の名前にしてください。`);
      if (saved !== null && !flags.has('--force')) throw new Refused(`${name} は、もう保存してあります。上書きするなら --force を付けてください。`);
      return withDatabase('DB の保存', s, async (query) => {
        const all = (await query("SELECT schema_name FROM information_schema.schemata WHERE schema_name NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys') ORDER BY schema_name")).rows.map((r) => r[0]);
        const db = o.db ?? (all.length === 1 ? all[0] : null);
        if (!db || !all.includes(db)) throw new Refused(`${db ? `データベース ${db} はありません` : '--db でデータベースを選んでください'}: ${all.join('、') || '（データベースがありません）'}`);
        const { text, summary, notes: missing } = await dump(query, db);
        await folder.writeSnapshot(name, text);
        return [`${db} を ${name} に保存しました（.java-ide/db/${name}.sql）\n${rowsText(summary)}${missing.map((x) => `注意: ${x}\n`).join('')}`, 0];
      });
    }

    if (o.db || flags.size) throw new Refused(`${usage}\n復元する先は、保存したときのデータベースです。`);
    if (saved === null) throw new Refused(`${name} は保存されていません。あるもの: ${(await folder.snapshots()).map((x) => x.name).join('、') || 'なし'}`);
    const db = databaseOf(saved);
    if (!db) throw new Refused(`.java-ide/db/${name}.sql は、db save で作ったファイルではありません。`);
    let before = null;
    let missing = [];
    await withDatabase('DB の復元の前の保存', s, async (query) => {
      if (!(await query('SELECT schema_name FROM information_schema.schemata')).rows.some((r) => r[0] === db)) return;
      ({ text: before, notes: missing } = await dump(query, db));
      await folder.writeSnapshot(BEFORE, before);
    });
    try {
      const summary = await withDatabase('DB の復元', s, async (query) => { await load(query, db, saved); return (await dump(query, db)).summary; });
      return [`${db} を ${name} の状態に戻しました\n${rowsText(summary)}${before === null ? '' : `戻す前の状態は ${BEFORE} に残しました（取り消すなら db restore ${BEFORE}）\n`}${missing.map((x) => `注意: 戻す前の状態のうち、${x}\n`).join('')}`, 0];
    } catch (e) {
      const why = e.code === 1205 ? 'ほかの接続が表を使っています。確定していないトランザクション（mysql コマンドラインや実行中のプログラム）を終わらせてください。' : e.message;
      let after = '';
      if (before !== null) after = await withDatabase('DB の復元の取り消し', s, (query) => load(query, db, before)).then(() => 'データは、復元する前の状態のままです。', (x) => `復元する前の状態にも戻せませんでした（${x.message}）。${BEFORE} に残してあります。`);
      throw new Refused(`復元できませんでした: ${why}\n${after}`, 1);
    } finally { refreshDatabases(); }
  },

  async http(args) {
    const [o, rest] = options(args, { '-d': 'data', '--data': 'data', '-H': 'headers', '-X': 'method', '--timeout': 'timeout' }, true);
    const method = (o.method ?? (/^[A-Za-z]+$/.test(rest[0] ?? '') ? rest.shift() : o.data === undefined ? 'GET' : 'POST')).toUpperCase();
    if (!rest[0]) throw new Refused('使い方: http [GET|POST|PUT|DELETE] /プロジェクト名/パス [-d 本文] [-H "名前: 値"]');
    const time = seconds(o.timeout, 60);
    const url = address(rest[0]);
    const { project, log, failed } = await deploy(url);
    if (failed) return [failed, 1];
    const r = report([project]);
    const headers = (o.headers ?? []).map((x) => { const i = x.indexOf(':'); return [x.slice(0, i).trim().toLowerCase(), x.slice(i + 1).trim()]; });
    if (o.data !== undefined && !headers.some(([k]) => k === 'content-type')) headers.push(['content-type', /^\s*[[{]/.test(o.data) ? 'application/json; charset=utf-8' : 'application/x-www-form-urlencoded']);
    const x = await limit(web.ask({ method, path: url.pathname, query: url.search.slice(1), headers, body: o.data === undefined ? null : new TextEncoder().encode(o.data) }), time);
    const type = x.headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';
    const body = !x.body.length ? '' : /text|json|xml|javascript|urlencoded/i.test(type) || !type ? new TextDecoder(/charset=["']?([\w-]+)/i.exec(type)?.[1] ?? 'utf-8').decode(x.body) : `（${type}、${x.body.length} バイト）`;
    return [`${notes(project)}${r.errors ? `注意: コンパイルエラーのあるクラスは配備されていません。\n${r.text}\n` : ''}HTTP ${x.status}\n${x.headers.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${body}\n${x.status >= 500 && log() ? `\n===== Tomcat のログ =====\n${log()}\n` : ''}`, 0, x.status];
  },

  /** 利用者に見せるため、IDE の中のブラウザーでページを開く */
  async open(args) {
    const [o, [path]] = options(args, { '--timeout': 'timeout' }, true);
    if (!path) throw new Refused('使い方: open /プロジェクト名/パス');
    const url = address(path);
    const { project, log, failed } = await deploy(url);
    if (failed) return [failed, 1];
    const { value: r, said } = await ui.operate(openBrowser().frame.contentWindow, () => limit(show(url.href), seconds(o.timeout, 60)), { quiet: 0 });
    return [`${notes(project)}IDE のブラウザーに表示しました。\nHTTP ${r.status}\n${said.map((x) => x + '\n').join('')}URL: ${r.url}\n題名: ${r.title}\n\n${r.text.trim().slice(0, 4000)}\n${r.status >= 500 && log() ? `\n===== Tomcat のログ =====\n${log()}\n` : ''}`, r.status >= 400 ? 1 : 0, r.status];
  },

  /** いま開いているページにあるもの */
  async look() {
    const win = current();
    const d = win.document;
    const list = ui.outline(d);
    return [`URL: ${toOuter(win.location.href)}\n題名: ${d.title}\n\n操作できるもの:\n${list || '  なし'}\n\n文字:\n${ui.textOf(d).trim().slice(0, 8000)}\n`, 0];
  },

  /** 欄に入れる。対象と値の組は、いくつでも */
  async fill(args) {
    const [on, left] = flagsOf(args, ['--enter', '--accept']);
    const [o, pairs] = options(left, { '--in': 'within', '--nth': 'nth', '--answer': 'answer', '--timeout': 'timeout' }, true);
    if (!pairs.length || pairs.length % 2) throw new Refused('使い方: fill 欄の名前 値 [欄の名前 値 …] [--in 同じ行の文字] [--nth 番号] [--enter]');
    return act(o, on.has('--accept'), async (win) => {
      const out = [];
      let e;
      for (let i = 0; i < pairs.length; i += 2) {
        try {
          e = ui.find(win.document, pairs[i], { field: true, within: o.within ?? null, nth: nth(o.nth) });
          const part = ui.loose(e, pairs[i]);
          const r = ui.fill(e, pairs[i + 1], (path) => { const p = resolve(path); return new File([toBytes(workspace.read(p))], baseName(p)); });
          out.push(`入力しました: ${r.said}`, ...part, ...r.note);
        } catch (x) { if (out.length) x.message = `${out.join('\n')}\n${x.message}`; throw x; }
        // 値を変えただけで送信や書き換えが起きる画面もある
        if (i + 2 < pairs.length) await ui.wait(60);
      }
      if (on.has('--enter')) { ui.enter(e); out.push('Enter を押しました'); }
      return out;
    });
  },

  async click(args) {
    const [on, left] = flagsOf(args, ['--accept']);
    const [o, [name, ...more]] = options(left, { '--in': 'within', '--nth': 'nth', '--answer': 'answer', '--timeout': 'timeout' }, true);
    if (!name || more.length) throw new Refused('使い方: click ボタンやリンクの文字 [--in 同じ行の文字] [--nth 番号] [--accept] [--answer 文字]');
    return act(o, on.has('--accept'), (win) => {
      const e = ui.find(win.document, name, { within: o.within ?? null, nth: nth(o.nth) });
      const what = ui.describe(e);
      return [`押しました: ${what}`, ...ui.loose(e, name), ...ui.click(e)];
    });
  },

  /** 画面を確かめる。すべて合えば 0、1 つでも違えば 1 */
  async expect(args) {
    const usage = '使い方: expect 文字 … [--not 文字] [--in 同じ行の文字] [--url 文字] [--title 文字] [--value 欄の名前 値] [--count 文字かcss=セレクター 数] [--timeout 秒数]';
    const checks = [];
    let within = null;
    let time = 5;
    const next = (a) => { if (!args.length) throw new Refused(`${a} に値がありません\n${usage}`); return args.shift(); };
    const has = (s, x) => ui.squeeze(s).includes(ui.squeeze(x));
    const win = current();
    const doc = () => win.document;
    while (args.length) {
      const a = args.shift();
      if (a === '--in') within = next(a);
      else if (a === '--timeout') time = seconds(next(a), 5);
      else if (a === '--not') { const x = next(a); checks.push([`「${x}」がない`, () => !has(ui.textOf(doc(), within), x)]); }
      else if (a === '--url') { const x = next(a); checks.push([`URL に「${x}」を含む`, () => toOuter(win.location.href).includes(x), () => toOuter(win.location.href)]); }
      else if (a === '--title') { const x = next(a); checks.push([`題名に「${x}」を含む`, () => has(doc().title, x), () => doc().title]); }
      else if (a === '--value') { const [n, x] = [next(a), next(a)]; const v = () => ui.fieldValue(ui.find(doc(), n, { field: true, within })); checks.push([`${n} の値が「${x}」`, () => v() === x, v]); }
      else if (a === '--count') { const [n, x] = [next(a), Number(next(a))]; if (!Number.isInteger(x) || x < 0) throw new Refused(usage); checks.push([`${n} が ${x} 個`, () => ui.count(doc(), n) === x, () => `${ui.count(doc(), n)} 個`]); }
      else if (a.startsWith('--')) throw new Refused(`知らないオプションです: ${a}\n${usage}`);
      else { if (!ui.squeeze(a)) throw new Refused('空の文字は確かめられません'); checks.push([`「${a}」がある`, () => has(ui.textOf(doc(), within), a)]); }
    }
    if (!checks.length) throw new Refused(usage);
    // 表示が遅れてくる画面のために、すべて合うまで少し待つ
    const end = performance.now() + time * 1000;
    let results;
    for (;;) {
      results = checks.map(([label, test, now]) => {
        try { return test() ? [true, label] : [false, `${label}${now ? `　→ 実際は「${now()}」` : ''}`]; } catch (e) { if (e.code === 2) throw e; return [false, `${label}　→ ${e.message}`]; }
      });
      if (results.every(([ok]) => ok) || performance.now() > end) break;
      await ui.wait(100);
    }
    const ng = results.filter(([ok]) => !ok).length;
    return [`${within === null ? '' : `「${within}」のある行（まとまり）の中:\n`}${results.map(([ok, s]) => `${ok ? '○' : '×'} ${s}`).join('\n')}\n${ng ? `${results.length} 件のうち ${ng} 件が違います` : `${results.length} 件すべて合っています`}\nURL: ${toOuter(win.location.href)}\n${ng ? `\n画面の文字:\n${ui.textOf(doc()).trim().slice(0, 4000)}\n` : ''}`, ng ? 1 : 0];
  },

  /** 内部ブラウザーのページを PNG にして、フォルダーに置く。パスを省くと、いま開いているページ */
  async screenshot(args) {
    const flags = new Set(args.filter((a) => /^--(visible|no-bar|force)$/.test(a)));
    const [o, [path, ...more]] = options(args.filter((a) => !flags.has(a)), { '-o': 'out', '--out': 'out', '--width': 'width', '--wait': 'wait', '--timeout': 'timeout' }, true);
    const usage = '使い方: screenshot [/プロジェクト名/パス] [-o プロジェクト名/evidence/名前.png] [--visible] [--width 1280] [--wait 秒数] [--no-bar] [--force]';
    const width = Number(o.width ?? 1280);
    const pause = Number(o.wait ?? 0.3);
    if (more.length || path?.startsWith('-') || !(width >= 200 && width <= 3000) || !(pause >= 0 && pause <= 60)) throw new Refused(usage);
    const time = seconds(o.timeout, 60);
    const out = o.out && target(o.out, flags.has('--force'));
    let page = null;
    let project = null;
    let log = () => '';
    if (path) {
      const url = address(path);
      const d = await deploy(url);
      if (d.failed) return [d.failed, 1];
      ({ project, log } = d);
      ({ value: page } = await ui.operate(openBrowser().frame.contentWindow, () => limit(show(url.href), time), { quiet: 0 }));
    }
    const browser = openBrowser();
    try { browser.page(); } catch (e) { throw new Refused(e.message); }
    if (pause) await new Promise((r) => { setTimeout(r, pause * 1000); });
    const shot = await limit(browser.shootAt({ width, height: 800, full: !flags.has('--visible'), bar: !flags.has('--no-bar') }), time);
    project ??= projectOf(shot.url, projects());
    if (!project) throw new Refused(`連携していないプロジェクトのページです: ${shot.url}`);
    const saved = await saveShot(shot, out);
    await step('フォルダーとの同期', folder.sync(), 40);
    const status = page?.status;
    return [`${notes(project)}保存しました: ${short(saved)}（${shot.width}×${shot.height}）\n${status ? `HTTP ${status}\n` : ''}URL: ${shot.url}\n${shot.missing.length ? `注意: 画像に入れられなかったもの:\n${shot.missing.map((m) => `  ${m}`).join('\n')}\n` : ''}${status >= 500 && log() ? `\n===== Tomcat のログ =====\n${log()}\n` : ''}`, status >= 400 ? 1 : 0, status];
  },

  /** IDE のページを読み込み直す。返事は、立ち上がったあとの restarted() が書く */
  async restart(args, id) {
    const dirty = textEditors().filter((e) => e.dirty);
    if (dirty.length) throw new Refused(`IDE に保存していない編集があるので、再起動しません（${dirty.map((e) => short(e.path)).join('、')}）。利用者に、保存するか元に戻してもらってください。`, 1);
    note(`再起動します。動いていた処理: ${running().join('、') || 'なし'}`);
    // 途中だった依頼にも返事をする
    const old = working;
    if (old && old !== id) await folder.answerRequest(old, 'IDE を再起動したので、中断しました。もう一度依頼してください。\n', 125);
    // データベースの書き込みを待つ。MySQL が止まっていたら、あきらめる
    await Promise.race([mysql.save().catch(() => {}), new Promise((r) => { setTimeout(r, 8000); })]);
    sessionStorage.setItem(RESTART, JSON.stringify({ id, time: Date.now(), was: running(5) }));
    location.reload();
    return new Promise(() => {});
  },

  async status() {
    const list = projects();
    return [`Java: ${java.state === 'ready' ? '準備完了' : '準備中'}\nMySQL: ${mysql.state === 'running' ? '実行中' : '停止'}\nTomcat: ${serverStatus()}\n${running(5).length ? `動いている処理: ${running(5).join('、')}\n` : ''}\n${list.map((p) => {
      const i = workspace.project(p);
      return `${p}${i.web ? `　Web アプリ: /${i.context}/` : ''}\n${mainFiles(p).map((f) => `  main: ${short(f)}\n`).join('')}${testFiles(p).map((f) => `  test: ${short(f)}\n`).join('')}`;
    }).join('')}`, 0];
  },
};

const RESTART = 'java-ide-restart';
/** 読み込み直したあとに、再起動の依頼に返事をする */
export async function restarted() {
  const saved = JSON.parse(sessionStorage.getItem(RESTART) ?? 'null');
  sessionStorage.removeItem(RESTART);
  if (!saved) return;
  let text;
  let code = 0;
  try {
    await startJava();
    if (prefs.get('autoStartMySQL') && prefs.get('dbPassword') !== null) await step('MySQL の準備', startMySQL(), 60);
    text = `IDE を再起動しました（${Math.round((Date.now() - saved.time) / 1000)} 秒）。Tomcat は、次に http や open を使うときに始まります。\n`;
  } catch (e) { text = `IDE を再起動しましたが、準備が終わりません: ${e.message}\n`; code = 1; }
  if (saved.was.length) text += `再起動の前に続いていた処理: ${saved.was.join('、')}\n`;
  await folder.answerRequest(saved.id, text, code);
}

const HELP = `使い方: sh .java-ide/ide.sh コマンド …
  status                                         状態と、実行できるもの
  build [プロジェクト]                           コンパイルして問題を出す
  run [--stdin '1行目\\n2行目\\n'] ファイル.java [引数…]   main を実行する
  test [フォルダー | ファイル.java | ファイル.java#メソッド]   JUnit 5 のテストを実行する（省略するとすべて）
  sql [--db 名前] "SELECT …"   |   sql -f ファイル.sql    SQL を実行する
  db save 名前 [--db データベース名]   |   db restore 名前   |   db list   データベースの状態を保存する・戻す（次に振られる番号も）
  http [メソッド] /プロジェクト名/パス [-d 本文] [-H "名前: 値"]   Tomcat に配備して要求を送る
  open /プロジェクト名/パス                      IDE のブラウザーに表示して、利用者に見せる
  screenshot [/プロジェクト名/パス] [-o プロジェクト名/evidence/名前.png]   ブラウザーのページを PNG で保存する
    パスを省くと、いま開いているページ。ふつうはページ全体。--visible: 最初の画面だけ、--width 1280: 幅、--wait 秒数: 撮る前に待つ、--no-bar: 上の URL と日時を入れない、--force: 上書き
  restart                                        固まったときに、IDE のページを読み込み直す（保存していない編集があれば断る）。直前までの動きは .java-ide/log.txt
  look                                           いま開いているページの、入力欄・ボタン・リンクと文字
  fill 欄の名前 値 [欄の名前 値 …] [--enter]     入力する。選択は選択肢の文字、チェックとラジオは on / off、ファイルはパス
  click ボタンやリンクの文字 [--accept] [--answer 文字]   押す。confirm は --accept がなければキャンセル。--answer は prompt に入れる文字
  expect 文字 … [--not 文字] [--url 文字] [--title 文字] [--value 欄の名前 値] [--count 文字 数]   画面を確かめる。違えば終了コード 1
    対象は画面に見える名前か css=セレクター。いくつもあるときは --in 同じ行の文字、または --nth 番号
`;

const known = (e) => e instanceof Refused || e instanceof ui.Unable;

async function answer({ id, args, old }) {
  if (old) return ['依頼が古いので実行していません（IDE のタブが閉じていたようです）。もう一度依頼してください。\n', 125];
  if (!folder.agent) return ['Claude からの実行が許可されていません。IDE の右上の「Claude」のタブで、「Claude からの実行を許可する」をオンにしてもらってください。\n', 126];
  const [name, ...rest] = args;
  if (!Object.hasOwn(COMMANDS, name ?? '')) return [HELP, name && name !== 'help' ? 2 : 0];
  try {
    // 直前の編集まで取り込んでから動かす
    if (name !== 'status') await step('フォルダーとの同期', folder.sync(), 40);
    if (folder.problem) return [`フォルダーと IDE をそろえられませんでした: ${folder.problem}\n`, 1];
    return await COMMANDS[name](rest, id);
  } catch (e) {
    const slow = known(e) && e.code === 124 ? running(5) : [];
    if (slow.length) e.message += `\n続いている処理: ${slow.join('、')}`;
    return [`${e.output ? e.output.trimEnd() + '\n' : ''}${known(e) || e.code === undefined ? e.message ?? e : e}\n`, known(e) ? e.code : 1];
  }
}

let busy = false;
/** 依頼を受け持っているのがこのタブか・いまの依頼の番号 */
let holding = false;
let working = null;
let interrupting = false;
/** 届いている依頼を、古い順に 1 つずつ片付ける */
export async function serve() {
  if (folder.state !== 'linked') return;
  if (busy) { await interrupt(); return; }
  busy = true;
  try {
    // 2 つのタブで開いていても、1 回だけ動かす
    await navigator.locks.request('java-ide-agent', { ifAvailable: true }, async (lock) => {
      if (!lock) return;
      holding = true;
      for (let r; (r = await folder.takeRequest());) {
        const record = { time: new Date(), args: r.args, code: null };
        history.unshift(record);
        history.length = Math.min(history.length, 30);
        events.dispatchEvent(new Event('change'));
        working = r.id;
        const start = performance.now();
        const [text, code, status] = await answer(r);
        working = null;
        note(`依頼 ${r.args[0] ?? 'help'}: 終了コード ${code}${status ? `、HTTP ${status}` : ''}（${((performance.now() - start) / 1000).toFixed(1)} 秒）`);
        record.code = code;
        record.status = status;
        await folder.answerRequest(r.id, cut(text), code);
        // 実行で作られたファイルも、すぐフォルダーに出す
        events.dispatchEvent(new Event('change'));
        folder.sync();
      }
    });
  } catch (e) { console.warn(e); } finally { busy = false; holding = false; working = null; }
}

/** 依頼を片付けている途中でも、再起動だけは受け付ける。固まった依頼を待っていては、再起動できない */
async function interrupt() {
  if (!holding || interrupting) return;
  interrupting = true;
  try {
    const r = await folder.takeRequest('restart');
    if (!r) return;
    const [text, code] = r.old || !folder.agent ? await answer(r) : await COMMANDS.restart([], r.id).catch((e) => [`${e.message}\n`, e.code ?? 1]);
    await folder.answerRequest(r.id, text, code);
  } catch (e) { console.warn(e); } finally { interrupting = false; }
}

/** フォルダーに置くスクリプト。引数を NUL で区切って渡すので、改行や引用符を含んでいてもよい */
export const SCRIPT = `#!/bin/sh
# ブラウザー Java IDE に実行を頼む。使い方は sh .java-ide/ide.sh help
d=$(cd "$(dirname "$0")" && pwd) || exit 125
id=$(date +%Y%m%d%H%M%S)-$$
mkdir -p "$d/requests" "$d/results"
if [ $# -eq 0 ]; then set -- help; fi
printf '%s\\0' "$@" > "$d/requests/$id.tmp" && mv "$d/requests/$id.tmp" "$d/requests/$id.req" || exit 125
start=$(date +%s)
while [ ! -s "$d/results/$id.done" ]; do
  sleep 0.2 2>/dev/null || sleep 1
  if [ -f "$d/requests/$id.req" ] && [ $(($(date +%s) - start)) -ge 20 ]; then
    if rm "$d/requests/$id.req" 2>/dev/null; then
      echo "IDE から返事がありません。ブラウザーのタブが開いていて、フォルダーと連携中か、または別の依頼を実行中でないかを確かめてください。" >&2
      exit 125
    fi
  fi
  if [ -f "$d/frozen.txt" ] && [ $(($(date +%s) - start)) -ge 5 ]; then
    rm -f "$d/requests/$id.req"
    cat "$d/frozen.txt" >&2
    echo "restart の命令も届かないので、利用者にブラウザーのタブを読み込み直してもらってください。直前までの動きは .java-ide/log.txt にあります。" >&2
    exit 125
  fi
  if [ "$1" = restart ] && [ $(($(date +%s) - start)) -ge 110 ]; then
    echo "再起動のあと、IDE から返事がありません。フォルダーの許可を求めて止まっていることがあります。利用者に、ブラウザーのタブを見てもらってください。" >&2
    exit 125
  fi
  if [ $(($(date +%s) - start)) -ge 900 ]; then echo "時間切れです。" >&2; exit 124; fi
done
code=$(cat "$d/results/$id.done")
cat "$d/results/$id.txt"
rm -f "$d/results/$id.txt" "$d/results/$id.done"
exit "$code"
`;

export const AGENT_GUIDE = `## 自分で実行する

利用者が許可していれば、\`sh .java-ide/ide.sh\` で IDE に実行を頼めます。直前の編集を取り込んでから動き、出力と終了コードが返ります。このフォルダーの一番上で実行してください。

\`\`\`sh
sh .java-ide/ide.sh status                                # 状態と、main のあるファイル・Web アプリの一覧
sh .java-ide/ide.sh build                                 # コンパイルして、問題を出す
sh .java-ide/ide.sh run HelloJava/src/intro/Hello.java 引数1    # main を実行する
sh .java-ide/ide.sh run --stdin '山田\\n2\\n' HelloJava/src/intro/Greeting.java   # 標準入力を渡す
sh .java-ide/ide.sh test                                  # JUnit 5 のテストをすべて。test ファイル.java#メソッド なら 1 つだけ
sh .java-ide/ide.sh sql --db shop "SELECT * FROM items"   # SQL。ファイルなら sql -f パス.sql
sh .java-ide/ide.sh db save start --db shop               # データベースの状態を保存する（.java-ide/db/start.sql）。db list で一覧
sh .java-ide/ide.sh db restore start                      # 保存した状態に戻す。次に振られる番号（AUTO_INCREMENT）も戻る
sh .java-ide/ide.sh http GET /WebSample/hello             # Tomcat に配備して要求を送る（Cookie は続きの要求に引き継ぐ）
sh .java-ide/ide.sh http POST /WebSample/api/items -d '{"name":"本"}'
sh .java-ide/ide.sh open /WebSample/hello                 # IDE のブラウザーに表示して、利用者に見せる
sh .java-ide/ide.sh screenshot /WebSample/hello           # ページを PNG に。WebSample/evidence/ に入る（-o で名前を決められる）
sh .java-ide/ide.sh screenshot --width 375                # スマートフォンの幅で。--visible なら最初の画面だけ、--no-bar なら URL と日時なし
sh .java-ide/ide.sh restart                               # 固まったときに、IDE を読み込み直す
sh .java-ide/ide.sh look                                  # 開いているページの入力欄・ボタン・リンクと文字
sh .java-ide/ide.sh fill 題名 "こころ" 値段 480            # 欄に入れる（--enter で最後に Enter）
sh .java-ide/ide.sh click 登録                             # 押す。表の中なら click 編集 --in こころ、番号で選ぶなら click 編集 --nth 2
sh .java-ide/ide.sh expect 登録しました --not エラー --count "css=tbody tr" 31   # 確かめる
\`\`\`

- 変更したら、ここまでの方法で実際に動かして確かめること
- JUnit 5 は IDE に入っている。jar を置く必要はなく、テストを \`test\`（Maven の形なら \`src/test/java\`）フォルダーに書けば \`test\` で動く（\`.classpath\` には自動で足される）。Mockito・AssertJ などは入っていない
- \`http\` は画面に出ない。画面のある変更は、確かめたあと、最後に \`open\` でできあがったページを見せること
- 見た目（崩れ・文字・配置）は、\`screenshot\` で撮った PNG を読んで確かめる。テストの証跡を頼まれたら \`-o プロジェクト名/evidence/IT-01.png\` のように名前を付けて残す。パスを省くと、いま開いている画面をそのまま撮る
- 画面のテストは、\`open\` → \`look\` で欄やボタンの名前を知る → \`fill\` \`click\` → \`expect\` → \`screenshot\`（パスなし）の順に進める。\`expect\` が失敗しても、期待する値のほうを結果に合わせて書き換えないこと。失敗した画面も撮り、結果をそのまま報告する
- 対象の名前は、ちょうど合うものが優先。なければ名前の一部が合うものを選び、出力に「注意: …名前の一部が合う…」と出る。目当てのボタンが画面から消えていて別のものを押した可能性があるので、出たら必ず確かめること
- 合うものがいくつもあるときは、何も押さずに候補を出して終了コード 2。\`--in 同じ行の文字\` か \`--nth 番号\`（1 から。\`--in\` と一緒なら、その中での番号）で 1 つに決める
- \`confirm\` は、\`click\` に \`--accept\` を付けたときだけ OK になる。\`alert\` などの文字は出力に出るが、スクリーンショットには写らない
- 画面からの登録・削除も DB を変える。テストの前に \`db save\` し、ケースごとや最後に \`db restore\` すれば、データも番号も毎回同じになる。テストで足したデータを残すときは、利用者に伝えること
- \`db restore\` は、そのデータベースの今の中身をすべて置き換える。戻す前の状態は \`before-restore\` に 1 つだけ残る（\`db restore before-restore\` で取り消せる）。自分で保存していない変更があるかもしれないときは、利用者に確かめること
- 終了コード: 1 は失敗、2 は使い方の間違い、124 は時間切れ（\`--timeout 秒数\` で延ばせる。最大 600）、125 は IDE から返事がない、126 は許可されていない。125 と 126 は利用者に伝えること
- 124 の「…が終わりません」が続くときは、\`.java-ide/log.txt\`（IDE の動きの記録。止まっている処理と、そこまでに起きたこと）を読んでから \`restart\` する。終わったら、固まったことと記録の要点を利用者に伝えること。\`restart\` すると、開いていたページとログインの状態は消える（ファイルとデータベースは残る）
- DB は利用者の研修データ。\`DROP\` や、広い範囲の \`DELETE\`・\`UPDATE\` は、頼まれたとき以外は利用者に確かめてから行うこと
- \`sh\` がないときは、\`.java-ide/requests/好きな名前.req\` に \`{"args":["run","HelloJava/src/intro/Hello.java"]}\` と書く（UTF-8）。\`.java-ide/results/同じ名前.done\`（終了コード）ができたら、\`.txt\` が出力
`;
