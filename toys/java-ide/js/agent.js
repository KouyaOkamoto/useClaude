// PC の AI からの実行の依頼に答える。docker exec にあたるもの。
// .java-ide/ide.sh が requests/ に依頼を置く → ここで実行する → results/ に出力（.txt）と終了コード（.done）を置く。
// 許可されるまでは断る。画面の確認ダイアログは出さず、できないときは理由を返す。
import { workspace, baseName, decodeText, toBytes } from './workspace.js';
import { builder } from './problems.js';
import { front } from './front.js';
import { npm } from './npm.js';
import { maven } from './maven.js';
import { textEditors } from './editor.js';
import { begin, mainFiles, stop } from './launch.js';
import { describe, prepareTests, runTests, selectTests, testFiles } from './junit.js';
import { prepare, serverConsole, serverStatus, show, openBrowser, projectOf, cover, recordable, saveShot, setToday, uncover } from './servers.js';
import { mysql, startMySQL, refreshDatabases } from './database.js';
import { MySQLClient, splitSql, formatResult } from './mysql-client.js';
import { databaseOf, dump, load, reset } from './snapshot.js';
import * as script from './scenario.js';
import { candidates, place, recorder } from './trace.js';
import { clean, cleanReason, isSecret, learn, maskCommand, maskDiff, maskTables, secrets, setRules } from './mask.js';
import * as stale from './stale.js';
import * as coverage from './coverage.js';
import { evidenceBook, specBook } from './excel.js';
import { readSpec } from './testspec.js';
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
/** pom.xml の jar と package.json の部品がそろうのを待つ。はじめは何十 MB も取るので、ビルドや配備とは別に数える */
const libraries = (project) => step(`${project} の pom.xml の jar と package.json の部品の用意`, Promise.all([maven.of(project), npm.of(project)]), 300);
const build = async (project) => { await libraries(project); return step(`${project} のビルド`, builder.build(project)); };

function report(names, want = () => true) {
  const list = names.flatMap((p) => builder.problems.get(p) ?? []).filter(want);
  return { errors: list.filter((p) => p.error).length, text: list.map((p) => `${p.error ? 'エラー' : '警告'}  ${short(p.file)}:${p.line}  ${p.message.trim().replace(/\s*\n\s*/g, ' / ')}`).join('\n') };
}

/** 画面の状態のせいで、フォルダーの内容と実行した内容が違うときの注意 */
function notes(project) {
  const out = [];
  if ([...folder.conflicts].some((p) => p.startsWith(project + '/'))) out.push('注意: フォルダーと IDE の両方で変わったファイルがあり、IDE 側の内容で動かしました。IDE の「Claude」タブで、どちらを残すか選んでもらってください。');
  const dirty = textEditors().filter((e) => e.dirty && e.path.startsWith(project + '/'));
  if (dirty.length) out.push(`注意: IDE で保存していない編集は、実行には含まれていません（${dirty.map((e) => baseName(e.path)).join('、')}）。`);
  const screen = report([project], (p) => p.error && front.owns(p.file));
  if (screen.errors) out.push(`注意: 画面をビルドできなかったので、エラーを書いたページが出ます。\n${screen.text}`);
  return out.map((s) => s + '\n').join('');
}

/** React などの画面で起きたエラー（js/front.js が集めたもの）。since より後の分だけ */
const pageErrors = (win, since = 0) => (win.ideErrors ?? []).slice(since).map((e) => `画面のエラー（${e.kind === 'error' ? 'JavaScript' : 'console.error'}）: ${e.text}\n`).join('');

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
  await libraries(project);
  const ok = await step(`Tomcat への ${project} の配備`, prepare(project), 100);
  return { project, log, failed: ok ? '' : `配備できませんでした。\n${report([project]).text}\n${log()}\n\n同じコードで前は配備できていたなら、IDE の中の Java が壊れているかもしれません。sh .java-ide/ide.sh restart を試してください。\n` };
}

/** http の準備（配備まで）をして、送る関数を返す。parallel は、全部の準備が済んでから同時に送る */
async function request(args) {
  if (args.includes('--save')) throw new Refused('--save を使えるのは、scenario の中だけです');
  const [o, rest] = options(args, { '-d': 'data', '--data': 'data', '-H': 'headers', '-X': 'method', '--timeout': 'timeout', '--session': 'session' }, true);
  const method = (o.method ?? (/^[A-Za-z]+$/.test(rest[0] ?? '') ? rest.shift() : o.data === undefined ? 'GET' : 'POST')).toUpperCase();
  if (!rest[0]) throw new Refused('使い方: http [GET|POST|PUT|DELETE] /プロジェクト名/パス [-d 本文] [-H "名前: 値"] [--session browser|名前]');
  if (o.session !== undefined && !/^[\w\u0080-\uffff-]{1,40}$/.test(o.session)) throw new Refused(`--session は、browser か、空白や記号のない名前です: ${o.session}`);
  const time = seconds(o.timeout, 60);
  const url = address(rest[0]);
  const { project, log, failed } = await deploy(url);
  if (failed) return () => [failed, 1];
  if (o.session === 'browser' && !web.cookies.length) throw new Refused('画面でログインしていません（画面のブラウザーに Cookie が 1 つもありません）。先に open などでログインしてください。');
  const r = report([project], (p) => !front.owns(p.file));
  const headers = (o.headers ?? []).map((x) => { const i = x.indexOf(':'); return [x.slice(0, i).trim().toLowerCase(), x.slice(i + 1).trim()]; });
  if (o.data !== undefined && !headers.some(([k]) => k === 'content-type')) headers.push(['content-type', /^\s*[[{]/.test(o.data) ? 'application/json; charset=utf-8' : 'application/x-www-form-urlencoded']);
  return async () => {
    const x = await limit(web.ask({ method, path: url.pathname, query: url.search.slice(1), headers, body: o.data === undefined ? null : new TextEncoder().encode(o.data) }, o.session), time);
    const type = x.headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';
    const body = !x.body.length ? '' : /text|json|xml|javascript|urlencoded/i.test(type) || !type ? new TextDecoder(/charset=["']?([\w-]+)/i.exec(type)?.[1] ?? 'utf-8').decode(x.body) : `（${type}、${x.body.length} バイト）`;
    const out = [`${notes(project)}${r.errors ? `注意: コンパイルエラーのあるクラスは配備されていません。\n${r.text}\n` : ''}HTTP ${x.status}\n${x.headers.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${body}\n${x.status >= 500 && log() ? `\n===== Tomcat のログ =====\n${log()}\n` : ''}`, 0, x.status];
    // scenario の --empty や --json のために、本文だけも渡す
    out.body = body;
    return out;
  };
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
  const known = win.ideErrors;
  const count = known?.length ?? 0;
  const r = await ui.operate(win, () => action(win), { accept, answer: o.answer ?? null, time, quiet });
  let now;
  try {
    now = { url: toOuter(win.location.href), title: win.document.title, text: win.document.body?.innerText ?? '', wrong: pageErrors(win, win.ideErrors === known ? count : 0) };
  } catch { return [`${r.value.join('\n')}\n${r.said.join('\n')}\nlocalhost の外のページに移りました。ここから先は操作できません。\n`, 1]; }
  // 画面の移動の結果。移動していなければ、裏の通信（fetch）の番号は画面の番号ではない
  const page = r.requests.findLast((x) => x.destination === undefined || x.destination === 'iframe' || x.destination === 'document');
  const status = page?.status || undefined;
  const bad = r.requests.some((x) => x.status >= 500);
  return [`${notes(project)}${[...r.value, ...r.said, ...r.requests.map((x) => `${x.method} ${x.path} → ${x.status || '応答なし'}`)].join('\n')}\n${r.late ? `注意: ${time} 秒たっても読み込みが終わりません（--timeout 秒数 で延ばせます）\n` : ''}URL: ${now.url}\n題名: ${now.title}\n${now.wrong}\n${now.text.trim().slice(0, 4000)}\n${bad && log() ? `\n===== Tomcat のログ =====\n${log()}\n` : ''}`,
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

/** saved（保存した SQL）の状態にする。keep なら、戻す前の状態を残す。
 * memo は saved → 復元した直後の状態。同じものに何度も戻すとき（scenario）に渡すと、2 回目からは変わった表だけを戻す */
async function restoreDatabase(name, saved, s, keep = true, memo = null) {
  const db = databaseOf(saved);
  if (!db) throw new Refused(`.java-ide/db/${name}.sql は、db save で作ったファイルではありません。`);
  let before = null;
  let missing = [];
  let quick = null;
  await withDatabase('DB の復元の前の保存', s, async (query) => {
    if (!(await query('SELECT schema_name FROM information_schema.schemata')).rows.some((r) => r[0] === db)) return;
    const now = await dump(query, db);
    ({ text: before, notes: missing } = now);
    if (keep) await folder.writeSnapshot(BEFORE, before);
    if (memo?.has(saved)) quick = await reset(query, db, memo.get(saved), now);
  });
  if (quick) return { db, summary: quick.summary, before, missing };
  try {
    const { summary } = await withDatabase('DB の復元', s, async (query) => { await load(query, db, saved); const made = await dump(query, db); memo?.set(saved, made); return made; });
    return { db, summary, before, missing };
  } catch (e) {
    const why = e.code === 1205 ? 'ほかの接続が表を使っています。確定していないトランザクション（mysql コマンドラインや実行中のプログラム）を終わらせてください。' : e.message;
    let after = '';
    const spare = keep ? BEFORE : 'restore-failed';
    if (before !== null) after = await withDatabase('DB の復元の取り消し', s, (query) => load(query, db, before)).then(() => 'データは、復元する前の状態のままです。', async (x) => { if (!keep) await folder.writeSnapshot(spare, before); return `復元する前の状態にも戻せませんでした（${x.message}）。${spare} に残してあります。`; });
    throw new Refused(`復元できませんでした: ${why}\n${after}`, 1);
  } finally { refreshDatabases(); }
}

/** debug の途中なら { places, projects, limit }。places は java.record に渡す形 */
let tracing = null;
const beginTrace = async () => { recorder.start(); await java.record(tracing?.places ?? '', tracing?.limit ?? 200); };
const endTrace = async () => {
  const n = await java.record('', 0);
  recorder.stop();
  recorder.skipped += n;
  return recorder.text(short);
};

/** カバレッジを記録しているプロジェクト。ふだんは null */
let covering = null;
/** begin と runTests に渡す、コンパイルのしかた */
const recording = (project) => (covering?.includes(project) ? 'cover' : tracing?.projects.has(project));
/** job を動かし、通った文を付ける。add なら、前の記録に足す。save は、結果を残すファイル */
async function withCoverage(add, names, title, job, save = null) {
  if (add && !coverage.last) throw new Refused('足す元の記録がありません。先に --coverage を付けて動かしてください（IDE を読み込み直すと、記録は消えます）。');
  if (tracing) throw new Refused('--coverage は、debug と一緒には使えません');
  await startJava();
  try { cover(names); } catch (e) { throw new Refused(e.message, 1); }
  covering = names;
  let out;
  let result = null;
  try {
    await coverage.start();
    out = await attempt(job);
    // 使い方の間違いで何も動かなかったときは、前の記録を残す
    if (out[1] !== 2) result = await coverage.finish(names, title, add);
  } finally {
    covering = null;
    uncover();
  }
  if (!result) return out;
  const text = coverage.describe(result, { short });
  const [said, ...rest] = out;
  let kept = '';
  if (save) {
    await workspace.write(save, `${result.titles.join(' ＋ ')}\n実行日時: ${new Date().toLocaleString('ja-JP')}\n\n${clean(coverage.describe(result, { short, room: Infinity }))}`);
    await step('フォルダーとの同期', folder.sync(), 60);
    kept = `全部の行: ${short(save)}\n`;
  }
  return [`${said.trimEnd()}\n\n${coverage.heading(result)}${text}${kept}`, ...rest];
}

const COMMANDS = {
  /** 最後のカバレッジを、ファイルを選んで見る。clear でエディターの色を消す */
  async coverage(args) {
    if (args[0] === 'clear' && args.length === 1) { coverage.clear(); return ['カバレッジの色を消しました。\n', 0]; }
    if (!coverage.last) throw new Refused('カバレッジの記録がありません。run・test・scenario に --coverage を付けて動かしてください。');
    if (args.length > 1) throw new Refused('使い方: coverage [ファイル.java | clear]');
    if (!args.length) return [coverage.heading(coverage.last) + coverage.describe(coverage.last, { short }), 0];
    const found = candidates(args[0].replace(/\\/g, '/').replace(/^(\.?\/)+/, ''), coverage.last.files.map((f) => f.path));
    if (found.length !== 1) throw new Refused(found.length ? `${args[0]} がいくつもあります。パスで選んでください:\n${found.map(short).join('\n')}` : `最後の記録にありません: ${args[0]}`);
    return [`${workspace.read(found[0]) === coverage.last.files.find((f) => f.path === found[0]).code ? '' : '注意: 記録したあとに、このファイルは変わっています。行は、記録したときのものです。\n'}${coverage.describe(coverage.last, { short, only: found[0] })}`, 0];
  },

  /** 命令を動かし、通った行と変数・例外・SQL を付ける。コードは書き換えず、止めもしない */
  async debug(args) {
    const usage = '使い方: debug [場所 …] [--limit 回数] run・test・http・open・fill・click・drag・scenario の命令\n場所: BookDao.java（全部）、BookDao.java:42、BookDao.java:40-60、BookDao.java#insert。省くと、SQL と例外だけ';
    const files = projects().flatMap((p) => workspace.javaFiles(p));
    const places = [];
    let limit = 200;
    while (args.length && !Object.hasOwn(COMMANDS, args[0])) {
      const a = args.shift();
      if (a === '--limit') { limit = Number(args.shift()); if (!(Number.isInteger(limit) && limit > 0 && limit <= 1000)) throw new Refused('--limit は 1〜1000 です'); continue; }
      const p = place(a);
      if (!p) throw new Refused(`場所の書き方が違います: ${a}\n${usage}`);
      if (!p.path.endsWith('.java')) throw new Refused(`行と変数を記録できるのは .java だけです: ${a}`);
      const found = candidates(p.path, files);
      if (found.length !== 1) throw new Refused(found.length ? `${p.path} がいくつもあります。パスで選んでください:\n${found.map(short).join('\n')}` : `見つかりません: ${p.path}`);
      const lines = workspace.read(found[0]).split('\n').length;
      if (p.from < 1 || p.from > lines || p.to < p.from) throw new Refused(`行の番号が違います: ${a}（${lines} 行のファイルです）`);
      places.push({ ...p, text: a, file: found[0] });
    }
    const [name, ...rest] = args;
    if (!['run', 'test', 'http', 'open', 'fill', 'click', 'drag', 'scenario'].includes(name)) throw new Refused(usage);
    if (tracing) throw new Refused(usage);
    await startJava();
    tracing = { places: places.map((p) => `${p.file}\t${p.from}\t${p.to}\t${p.method}`).join('\n'), projects: new Set(places.map((p) => p.file.split('/')[0])), limit };
    const web = [...tracing.projects].filter((p) => workspace.project(p).web);
    const again = !['run', 'test'].includes(name) && web.map(recordable).some(Boolean);
    let out;
    let trace;
    let missed = [];
    try {
      await beginTrace();
      // scenario は、ケースごとに記録を分けて、自分で出す
      out = await attempt(() => COMMANDS[name](rest));
      trace = await endTrace();
      missed = places.filter((p) => !recorder.list.some((e) => e.file === p.file && (p.method ? e.method === p.method || e.method?.startsWith(`lambda$${p.method}$`) : e.line >= p.from && e.line <= p.to)));
    } finally {
      tracing = null;
      if (recorder.on) { recorder.stop(); await java.record('', 0).catch(() => {}); }
    }
    const [text, code, status] = out;
    if (name === 'scenario') return [text, code, status];
    const hint = missed.length ? `通らなかった場所: ${missed.map((p) => p.text).join('、')}${missed.some((p) => p.single) ? '\n（文の途中の行や、宣言だけの行は記録できません。範囲（:40-45）やメソッド（#名前）でも選べます）' : ''}\n` : '';
    if (again) trace = `（変数を記録できるように、最初の 1 回だけ配備し直しました。セッションは引き継ぎましたが、Serializable でない値は消えています。ログインが切れていたら、やり直してください）\n${trace}`;
    return [`${text.trimEnd()}\n\n===== 動きの記録 =====\n${trace || '記録するものはありませんでした（SQL も例外もなし）'}\n${hint}`, code, status];
  },

  async run(args) {
    if (args[0] === '--coverage' || args[0] === '--coverage-add') {
      const [, [path]] = options(args.slice(1), { '--stdin': 'stdin', '--timeout': 'timeout' });
      if (!path) throw new Refused('使い方: run --coverage [--stdin 文字列] ファイル.java [引数…]');
      return withCoverage(args[0] === '--coverage-add', [resolve(path).split('/')[0]], `run ${path}`, () => COMMANDS.run(args.slice(1)));
    }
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
    const { page, done } = await step('プログラムの開始', begin(files[0], false, rest, null, recording(project)));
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
    const [on, plain] = flagsOf(args, ['--coverage', '--coverage-add']);
    const [o, targets] = options([...plain], { '--timeout': 'timeout' }, true);
    // どれかが違っていれば、1 つも動かさずに断る
    const picked = targets.map((t) => {
      const [path, method, ...more] = t.split('#');
      const p = resolve(path);
      if (more.length || method !== undefined && !(method && p.endsWith('.java'))) throw new Refused(`メソッドは、ファイル.java#メソッド名 と書いてください: ${t}`);
      return { t, p, method, project: p.split('/')[0] };
    });
    if (on.size) return withCoverage(on.has('--coverage-add'), picked.length ? [...new Set(picked.map((x) => x.project))] : projects().filter((n) => testFiles(n).length), `test ${plain.join(' ')}`.trim(), () => COMMANDS.test(plain));
    const time = seconds(o.timeout, 120);
    let out = '';
    for (const n of picked.length ? new Set(picked.map((x) => x.project)) : projects()) {
      const added = await prepareTests(n);
      if (added.length) out += `${n} のビルド・パス（.classpath）に追加しました: ${added.join('、')}\n`;
    }
    const names = picked.length ? [...new Set(picked.map((x) => x.project))] : projects().filter((n) => testFiles(n).length);
    const plan = names.map((project) => {
      const mine = picked.length ? picked.filter((x) => x.project === project) : [{ t: project, p: project }];
      const selection = mine.flatMap(({ t, p, method }) => {
        const list = selectTests(p).map((c) => (method ? `${c}#${method}` : c));
        if (!list.length) throw new Refused(`JUnit 5 のテストがありません: ${t}`);
        return list;
      });
      // クラスを丸ごと選んでいれば、その中のメソッドは重ねて選ばない
      const all = [...new Set(selection)];
      return { project, title: picked.length ? mine.map(({ p, method }) => baseName(p).replace(/\.java$/, '') + (method ? `#${method}` : '')).join('、') : project, target: mine.map((x) => x.t).join(' '), selection: all.filter((c) => !c.includes('#') || !all.includes(c.split('#')[0])) };
    });
    let code = 0;
    for (const { project, title, target, selection } of plan) {
      await startJava();
      await build(project);
      const r = report([project]);
      if (r.errors) { out += `${project}: コンパイルエラーがあるので、テストしていません。\n${r.text}\n`; code = 1; continue; }
      const { session, page, done } = await step('テストの開始', runTests(project, title, selection, false, recording(project)));
      const text = () => `${notes(project)}${describe(session)}${page.text.trim() ? `\n===== 出力 =====\n${page.text.trimEnd()}\n` : ''}`;
      let status;
      try { status = await limit(done, time, () => stop(page)); } catch (e) { e.output = out + text(); throw e; }
      if (!session.nodes.size || !session.tests.length && !session.bad.length) { out += `動かせるテストがありません: ${target}\n${page.text}`; code = 1; continue; }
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
    const { db, summary, before, missing } = await restoreDatabase(name, saved, s);
    return [`${db} を ${name} の状態に戻しました\n${rowsText(summary)}${before === null ? '' : `戻す前の状態は ${BEFORE} に残しました（取り消すなら db restore ${BEFORE}）\n`}${missing.map((x) => `注意: 戻す前の状態のうち、${x}\n`).join('')}`, 0];
  },

  async http(args) { return (await request(args))(); },

  /** 利用者に見せるため、IDE の中のブラウザーでページを開く */
  async open(args) {
    const [on, left] = flagsOf(args, ['--reload']);
    const [o, [path]] = options(left, { '--timeout': 'timeout' }, true);
    if (!path) throw new Refused('使い方: open /プロジェクト名/パス [--reload]');
    const url = address(path);
    const { project, log, failed } = await deploy(url);
    if (failed) return [failed, 1];
    const screen = Boolean(workspace.project(project).front);
    // React などの画面は、読み込みのあとに API を呼んで描くので、落ち着くまで待つ
    const { value: r, said } = await ui.operate(openBrowser().frame.contentWindow, () => limit(show(url.href, on.has('--reload')), seconds(o.timeout, 60)), screen ? {} : { quiet: 0 });
    const win = openBrowser().frame.contentWindow;
    if (screen) r.text = win.document.body?.innerText ?? '';
    const wrong = pageErrors(win);
    return [`${notes(project)}IDE のブラウザーに表示しました。\nHTTP ${r.status}\n${said.map((x) => x + '\n').join('')}URL: ${r.url}\n題名: ${r.title}\n${wrong}\n${r.text.trim().slice(0, 4000)}\n${r.status >= 500 && log() ? `\n===== Tomcat のログ =====\n${log()}\n` : ''}`, r.status >= 400 || win.ideErrors?.some((e) => e.kind === 'error') ? 1 : 0, r.status];
  },

  /** いま開いているページにあるもの */
  async look() {
    const win = current();
    const d = win.document;
    const list = ui.outline(d);
    return [`URL: ${toOuter(win.location.href)}\n題名: ${d.title}\n${pageErrors(win)}\n操作できるもの:\n${list || '  なし'}\n\n文字:\n${ui.textOf(d).trim().slice(0, 8000)}\n`, 0];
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
          e = await ui.appear(win, (doc) => ui.find(doc, pairs[i], { field: true, within: o.within ?? null, nth: nth(o.nth) }));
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
    return act(o, on.has('--accept'), async (win) => {
      const e = await ui.appear(win, (doc) => ui.find(doc, name, { within: o.within ?? null, nth: nth(o.nth) }));
      const what = ui.describe(e);
      return [`押しました: ${what}`, ...ui.loose(e, name), ...ui.click(e)];
    });
  },

  /** つかんで落とす */
  async drag(args) {
    const [on, left] = flagsOf(args, ['--accept']);
    const [o, [name, ...more]] = options(left, { '--to': 'to', '--nth': 'nth', '--to-nth': 'toNth', '--answer': 'answer', '--timeout': 'timeout' }, true);
    if (!name || !o.to || more.length) throw new Refused('使い方: drag つかむものの文字 --to 落とす先の文字 [--nth 番号] [--to-nth 番号] [--accept]');
    return act(o, on.has('--accept'), (win) => ui.appear(win, (doc) => doc).then(async () => {
      const how = { nth: nth(o.nth), toNth: nth(o.toNth) };
      for (const end = performance.now() + 5000; ;) {
        try { return await ui.drag(win.document, name, o.to, how); } catch (e) { if (!e.missing || performance.now() > end) throw e; }
        await ui.wait(100);
      }
    }));
  },

  /** 画面を確かめる。すべて合えば 0、1 つでも違えば 1 */
  async expect(args) {
    const usage = '使い方: expect 文字 … [--exact 文字] [--not 文字] [--in 同じ行の文字] [--url 文字] [--title 文字] [--value 欄の名前 値] [--count 文字かcss=セレクター 数] [--timeout 秒数]';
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
      else if (a === '--exact') { const x = next(a); checks.push([`${JSON.stringify(x)} が、改行と空白も含めてある`, () => !script.exactly(ui.textOf(doc(), within), x), () => script.exactly(ui.textOf(doc(), within), x)]); }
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

  /** 手順をまとめて実行し、証跡を残す。書き方は scenario.js */
  async scenario(args) {
    const [on, left] = flagsOf(args, ['--force', '--no-evidence', '--coverage', '--coverage-add', '--stale']);
    const [path, ...only] = left;
    if (!path || left.some((a) => a.startsWith('--'))) throw new Refused('使い方: scenario ファイル.scenario [ケースの番号 …] [--force] [--no-evidence] [--coverage] [--stale]');
    if (on.has('--stale') && (on.has('--no-evidence') || !on.has('--force') && on.size > 1)) throw new Refused('--stale に付けられるのは --force だけです（--stale --force で、古いケースを撮り直します）。--coverage は、--force と一緒のときだけ使えます。');
    const file = resolve(path);
    if (on.has('--coverage') || on.has('--coverage-add')) {
      return withCoverage(on.has('--coverage-add'), [file.split('/')[0]], `scenario ${short(file)}${only.length ? ` ${only.join(' ')}` : ''}`, () => COMMANDS.scenario(args.filter((a) => !a.startsWith('--coverage'))),
        on.has('--no-evidence') ? null : `${file.split('/')[0]}/evidence/${baseName(file).replace(/\.[^.]+$/, '')}/coverage.txt`);
    }
    const source = workspace.read(file);
    if (source === undefined) throw new Refused(`ファイルではありません: ${path}`);
    let plan;
    try { plan = script.parse(typeof source === 'string' ? source : decodeText(source)); } catch (e) { throw new Refused(`${short(file)} に間違いがあるので、実行していません。\n${e.message}`); }
    const match = (id) => only.some((x) => new RegExp(`^${x.split('*').map((t) => t.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i').test(id));
    let staleText = '';
    let cases = only.length ? plan.cases.filter((c) => match(c.id)) : plan.cases;
    if (!cases.length) throw new Refused(`そのケースはありません: ${only.join(' ')}`);

    const project = file.split('/')[0];
    const dir = `${project}/evidence/${baseName(file).replace(/\.[^.]+$/, '')}`;
    const keep = !on.has('--no-evidence');
    let past = [];
    let pastStates = {};
    /** 証跡を撮ったときのコード。{ 番号: { パス: 印 } } */
    let sources = {};
    const old = workspace.read(`${dir}/results.json`);
    if (keep && old) { try { ({ cases: past, states: pastStates = {}, sources = {} } = JSON.parse(typeof old === 'string' ? old : decodeText(old))); } catch { throw new Refused(`${short(dir)}/results.json を読めません。フォルダーを別の名前にしてから、やり直してください。`); } }
    const involved = stale.projectsOf(plan, project, projects());
    /** 手順の中で読むファイル（sql -f など） */
    const find = (word) => { if (!/\.\w+$/.test(word) || word.startsWith('/')) return null; try { const p = resolve(word); return workspace.isFile(p) ? p : null; } catch { return null; } };
    const saves = new Map();
    const snapshot = async (name) => { if (!saves.has(name)) saves.set(name, await folder.readSnapshot(name).catch(() => null)); return saves.get(name); };
    if (on.has('--stale')) {
      const marker = await stale.marker(false);
      const code = await marker?.code(involved);
      const list = [];
      for (const c of cases) {
        const why = stale.reason(past.find((p) => p.id === c.id), sources, { id: marker?.id, code, recipe: marker && await marker.recipe(plan, c, snapshot, find) }, dir);
        if (why) list.push([c, why]);
      }
      const gone = past.filter((p) => !plan.cases.some((c) => c.id === p.id)).map((p) => p.id);
      const other = marker?.ide ? cases.filter((c) => { const v = past.find((p) => p.id === c.id)?.made?.ide; return v && v !== marker.ide; }).length : 0;
      const said = `撮り直しが必要: ${list.length} 件（${cases.length} 件中）\n${list.map(([c, why]) => `  ${c.id}  ${why}\n`).join('')}${gone.length ? `シナリオにないケース: ${gone.join('、')}（results.json の件数には入っています）\n` : ''}${other ? `IDE の版が違います: ${other} 件（古いとは数えていません）\n` : ''}`;
      if (!on.has('--force') || !list.length) return [said, list.length ? 1 : 0];
      cases = list.map(([c]) => c);
      staleText = said + '\n';
    }

    // 途中で気づくと時間が無駄になるので、先に確かめる
    const restores = new Map();
    const memo = new Map();
    for (const { set, id } of cases) {
      if (set.table && !set.db) throw new Refused(`${id}: --table には --db が必要です`);
      // state は、もとになる状態までさかのぼる
      let name = set.restore;
      while (name && plan.states.has(name)) name = plan.states.get(name).set.restore;
      if (!name || restores.has(name)) continue;
      const saved = await snapshot(name);
      if (saved === null) throw new Refused(`${name} は保存されていません。先に db save ${name} で保存するか、ファイルに state ${name} を書いてください。`);
      if (!databaseOf(saved)) throw new Refused(`.java-ide/db/${name}.sql は、db save で作ったファイルではありません。`);
      restores.set(name, saved);
    }
    if (keep && !on.has('--force')) {
      const taken = cases.filter((c) => past.some((p) => p.id === c.id) || workspace.under(dir).some((p) => baseName(p).startsWith(c.id + '_')));
      if (taken.length) throw new Refused(`${short(dir)} に、前の証跡があります（${taken.slice(0, 5).map((c) => c.id).join('、')}${taken.length > 5 ? ` など ${taken.length} 件` : ''}）。撮り直すなら --force、確かめるだけなら --no-evidence を付けてください。`);
    }

    const clock = (d) => d.toLocaleString('ja-JP');
    const started = new Date();
    const results = [];
    const lines = [];
    setRules(cases[0].set);
    let late = 0;
    let stopped = '';
    await startJava();
    const exists = (db) => withDatabase('データベースの確認', 60, async (query) => (await query('SELECT schema_name FROM information_schema.schemata')).rows.some((r) => r[0] === db));
    /** 始める前の状態。{ データベース: { name, text } }。text が null なら、なかった */
    const origin = new Map();
    const protect = async (db) => {
      if (origin.has(db)) return;
      const name = origin.size ? `${BEFORE}-${db.replace(/[^\w-]/g, '_')}` : BEFORE;
      const text = await exists(db) ? (await withDatabase('始める前の状態の保存', 60, (query) => dump(query, db))).text : null;
      if (text !== null) await folder.writeSnapshot(name, text);
      origin.set(db, { name, text });
    };
    /** 前のケースのログインや画面を引き継がない */
    const fresh = async () => {
      web.forget();
      const { frame } = openBrowser();
      if (frame.src) { frame.src = 'about:blank'; for (let i = 0; i < 40 && frame.contentWindow.location.href !== 'about:blank'; i++) await ui.wait(50); }
    };
    /** ケースか state の日付にする。指定がなければ、本当の日付 */
    const dateOf = async (c) => {
      const ms = c.set.today ? script.shiftOf(c.set.today) : 0;
      await setToday(c.set.today ?? '', ms);
      await mysql.setClock(ms);
    };
    /** state の結果。{ 名前: { result, restore, seconds, steps, failure } } */
    const states = {};
    /** 名前の状態にする。state なら、最初の 1 回だけ手順で作って覚えておく */
    const restore = async (name) => {
      if (restores.has(name)) {
        const text = restores.get(name);
        await protect(databaseOf(text));
        await restoreDatabase(name, text, 60, false, memo);
        return;
      }
      const state = plan.states.get(name);
      const { db, restore: base } = state.set;
      if (states[name]) throw new Refused(`前提の状態 ${name} を作れていません（上の ${name} を見てください）`);
      if (base) await restore(base);
      const start = performance.now();
      const x = stage(state);
      const [trouble] = await attempt(async () => {
        await dateOf(state);
        await protect(db);
        await fresh();
        for (const s of state.steps) if (!await x.play(s)) return [''];
        await x.dated();
        if (x.failure) return [''];
        restores.set(name, (await withDatabase('状態の保存', 60, (query) => dump(query, db))).text);
        return [''];
      });
      x.tidy();
      const failure = x.failure ?? (trouble ? { line: state.line, command: `state ${name}`, reason: '状態を保存できませんでした', output: trouble.trim() } : null);
      const time = Math.round((performance.now() - start) / 100) / 10;
      states[name] = { result: failure ? 'ERROR' : 'OK', restore: base ?? null, seconds: time, steps: x.steps, ...(failure ? { failure: { line: failure.line, command: failure.command, reason: failure.reason, output: failure.output.slice(0, 4000) } } : {}) };
      lines.push(`${failure ? 'ERROR' : '準備 '} ${name}（${time} 秒）${failure ? explain(failure) : ''}`);
      if (failure) throw new Refused(`前提の状態 ${name} を作れていません（上の ${name} を見てください）`);
    };
    const explain = (f) => `\n      ${f.line} 行目: ${f.command}\n      ${f.reason}\n${f.output.split('\n').slice(0, 12).map((t) => `      | ${t}`).join('\n')}`;
    /** ケースか state の 1 つ分の、手順の動かし方と記録 */
    const stage = (c) => {
      const { db, table, width } = c.set;
      const files = new Map();
      const steps = [];
      const shots = [];
      const replies = [];
      const x = { files, steps, shots, replies, vars: new Map(), failure: null, first: null, dbRead: 0 }; // failure は { kind: 'NG' か 'ERROR', line, command, reason, output }
      const read = async (tables) => {
        const start = performance.now();
        const now = await withDatabase('表の読み取り', 60, async (query) => { await query('USE `' + db.replace(/`/g, '``') + '`'); return script.snapshot(query, db, tables); });
        x.dbRead += performance.now() - start;
        try { learn(now); } catch (e) { throw new Refused(e.message); }
        return now;
      };
      const shoot = async (name, o = {}) => {
        const browser = openBrowser();
        try { browser.page(); } catch (e) { throw new Refused(e.message); }
        // click と fill は、画面が落ち着くまで待っている。CSS の動きが残っているときだけ、もう少し待つ
        if (!['click', 'fill'].includes(x.last) || ui.moving(browser.page().document)) await ui.wait(300);
        const shot = await limit(browser.shootAt({ width: Number(o.width ?? width ?? 1280), height: 800, full: !o.visible, bar: !o.bare }), 60);
        const file = `${c.id}_${name}.png`;
        files.set(file, new Uint8Array(await shot.blob.arrayBuffer()));
        shots.push(file);
        return [`撮りました: ${file}（${shot.width}×${shot.height}）\nURL: ${shot.url}\n${shot.missing.map((m) => `注意: 画像に入れられなかったもの: ${m}\n`).join('')}`, 0];
      };
      const special = {
        async shot(a) {
          const [flags, rest] = flagsOf(a, ['--visible', '--no-bar']);
          const [o, [name = String(shots.length + 1), ...more]] = options(rest, { '--width': 'width' }, true);
          if (more.length || /[\\/:*?"<>|\s]/.test(name) || name.startsWith('-') || (o.width !== undefined && !(o.width >= 200 && o.width <= 3000))) throw new Refused('使い方: shot [名前] [--width 幅] [--visible] [--no-bar]');
          if (files.has(`${c.id}_${name}.png`)) throw new Refused(`同じ名前で、もう撮っています: ${name}`);
          return shoot(name, { width: o.width, visible: flags.has('--visible'), bare: flags.has('--no-bar') });
        },
        async wait([s, ...more]) {
          if (!(s > 0 && s <= 60) || more.length) throw new Refused('使い方: wait 秒数（60 まで）');
          await ui.wait(s * 1000);
          return ['', 0];
        },
        async 'expect-db'(a) {
          if (!x.first) throw new Refused('expect-db を使うには、set か case に --db と --table が必要です');
          try { const d = script.compare(x.first, await read(table)); return script.expectChanges(a, d, maskDiff(d)); } catch (e) { throw e.code === undefined ? new Refused(e.message) : e; }
        },
        async 'expect-sql'([sql, ...want]) {
          if (!sql || !want.length || !db) throw new Refused('使い方: expect-sql "SELECT …" 値 …（set か case に --db も必要です）');
          const r = await withDatabase('SQL', 60, async (query) => { await query('USE `' + db.replace(/`/g, '``') + '`'); return query(sql); });
          const now = (r.rows ?? []).flat().map((v) => v ?? 'NULL');
          const ok = now.length === want.length && now.every((v, i) => v === want[i]);
          return [`${ok ? '○' : '×'} ${want.map((v) => `「${v}」`).join(' ')}${ok ? '' : `　→ 実際は ${now.slice(0, 50).map((v) => `「${v}」`).join(' ') || '0 行'}`}\n`, ok ? 0 : 1];
        },
        async sql(a) {
          // データベースを作る SQL のときは、まだない
          return COMMANDS.sql(db && !a.includes('--db') && await exists(db) ? ['--db', db, ...a] : a);
        },
      };
      /** http の応答を、証跡のファイルにする */
      const reply = (command, when, text) => {
        const name = `${c.id}_http_${replies.length + 1}.txt`;
        files.set(name, `${c.id}　${command}\n${when}\n${c.set.today ? `テスト用の日付: ${c.set.today}\n` : ''}\n${text}`);
        replies.push(name);
      };
      /** 同時に送る。どれかが失敗しても、すべての応答を待って記録する */
      const together = async (g) => {
        const start = performance.now();
        const sends = [];
        const group = g.group.map((s) => script.bind(s, x.vars));
        const [trouble, code] = await attempt(async () => { for (const s of group) sends.push(await request([...s.args])); return ['', 0]; });
        const time = (d) => `${clock(d)}.${String(d.getMilliseconds()).padStart(3, '0')}`;
        const done = trouble ? [] : await Promise.all(group.map(async (s, i) => {
          const from = new Date();
          const out = await attempt(sends[i]);
          return { s, out, from, to: new Date() };
        }));
        let bad = trouble ? { kind: 'ERROR', step: g, reason: '手順を実行できませんでした', output: trouble } : null;
        done.forEach(({ s, out, from, to }, i) => {
          const [text, code, status, thrown] = out;
          const broken = thrown || code > 0;
          const reason = broken ? '手順を実行できませんでした' : script.judge(s, out);
          const command = maskCommand(s);
          steps.push({ line: s.line, command, parallel: g.line, ok: !reason, ...(status ? { status } : {}), seconds: Math.round((to - from) / 100) / 10, output: text.trim() });
          reply(command, `実行日時: ${time(from)}（応答: ${time(to)}）\n同時の操作: ${g.group.length} つのうち ${i + 1} つ目`, text);
          if (reason && !(bad?.kind === 'ERROR')) bad = broken || !bad ? { kind: broken ? 'ERROR' : 'NG', step: s, reason, output: text } : bad;
        });
        const said = done.map(({ s, out }) => `${s.line} 行目: ${out[2] ? `HTTP ${out[2]}` : '応答なし'}`).join('\n');
        if (!bad && g.statuses) { const reason = script.judgeStatuses(g.statuses, done.map((x) => x.out[2])); if (reason) bad = { kind: 'NG', step: g, reason, output: '' }; }
        steps.push({ line: g.line, command: g.text, ok: !bad, seconds: Math.round((performance.now() - start) / 100) / 10, output: said || trouble.trim() });
        x.last = 'http';
        if (code === 124 || done.some((d) => d.out[1] === 124)) late++;
        if (bad) x.failure = { kind: bad.kind, name: 'http', line: bad.step.line, command: bad.step === g ? g.text : maskCommand(bad.step), reason: bad.reason, output: `${said}\n${bad.output.trim()}`.trim() };
        return !bad;
      };
      const play = async (raw) => {
        if (raw.name === 'parallel') return together(raw);
        const s = script.bind(raw, x.vars);
        const start = performance.now();
        const run = special[s.name] ?? COMMANDS[s.name];
        const out = await attempt(() => run([...s.args]));
        const [text, code, status, thrown] = out;
        const broken = thrown || code === 2 || code > 100;
        let reason = broken ? '手順を実行できませんでした' : script.judge(s, out);
        if (!reason && s.want?.save) {
          const got = script.pick(s.want.save, out.body);
          if (typeof got === 'string') reason = got;
          else for (const [k, v] of got) { x.vars.set(k, v); if (v.length >= 4 && s.want.save.some((w) => w.name === k && [k, ...w.path].some(isSecret))) secrets.add(v); }
        }
        // パスワードの欄に入れた値は、証跡に残さない
        const secret = s.name === 'fill' && /「＊+」/.test(text);
        steps.push({ line: s.line, command: secret ? 'fill（パスワードを含むので省略。入れた欄は output）' : maskCommand(s), ok: !reason, ...(status ? { status } : {}), seconds: Math.round((performance.now() - start) / 100) / 10, output: text.trim() });
        if (s.name === 'http') reply(steps.at(-1).command, `実行日時: ${clock(new Date())}`, text);
        x.last = s.name;
        if (code === 124) late++;
        if (reason) x.failure = { kind: broken ? 'ERROR' : 'NG', name: s.name, line: s.line, command: steps.at(-1).command, reason, output: text.trim() };
        return !reason;
      };
      /** 日付を使っているのに、ずらせなかったファイルがあれば、結果を信じない */
      const dated = async () => {
        if (!c.set.today) return;
        const others = projects().filter((p) => !involved.includes(p));
        const bad = (await java.today()).filter((f) => !others.includes(f.split('/')[0]));
        if (bad.length) x.failure = { kind: 'ERROR', name: 'http', line: c.line, command: `${c.state ? 'state' : 'case'} ${c.id}`, reason: '--today の日付にできないファイルがあります。本当の日付で動いたところがあるので、結果は使えません', output: bad.map(short).join('\n') };
      };
      /** 伏せる値を、記録から消す。合否を決めたあとに、まとめて行う（先に伏せると --has などの結果が変わる） */
      const tidy = () => {
        // 応答で分かる値を先に覚えてから、命令も伏せる
        for (const s of steps) s.output = clean(s.output);
        for (const s of steps) { s.command = clean(s.command); s.output = clean(s.output).slice(0, 4000); }
        for (const f of replies) files.set(f, clean(files.get(f)));
        if (x.failure) Object.assign(x.failure, { command: clean(x.failure.command), reason: cleanReason(x.failure.reason), output: clean(x.failure.output) });
      };
      return Object.assign(x, { read, shoot, play, tidy, dated });
    };
    const marker = keep ? await stale.marker(true) : null;
    for (const c of cases) {
      const { table } = c.set;
      const code = await marker?.code(involved);
      const recipe = await marker?.recipe(plan, c, snapshot, find);
      const begun = new Date();
      const x = stage(c);
      const { files, steps, shots, replies } = x;
      let last = null;
      const sec = (ms) => Math.round(ms / 10) / 100;
      const times = { restore: 0, fresh: 0, dbRead: 0 };
      let trace = '';
      const [trouble] = await attempt(async () => {
        const t0 = performance.now();
        if (c.set.restore) await restore(c.set.restore);
        const t1 = performance.now();
        await dateOf(c);
        await fresh();
        Object.assign(times, { restore: sec(t1 - t0), fresh: sec(performance.now() - t1) });
        for (const s of plan.before) if (!await x.play(s)) { x.failure.kind = 'ERROR'; return ['']; }
        if (table) x.first = await x.read(table);
        const from = clock(new Date());
        await beginTrace();
        try { for (const s of c.steps) if (!await x.play(s)) break; } finally { trace = await endTrace(); }
        await x.dated();
        if (x.first) {
          last = await x.read(table);
          files.set(`${c.id}_db_before.txt`, script.tableText(`${c.id}　操作の前`, from, maskTables(x.first)));
          files.set(`${c.id}_db_after.txt`, script.tableText(`${c.id}　操作のあと`, clock(new Date()), maskTables(last)));
        }
        return [''];
      });
      // state の失敗は、それを使わないケースには関係がない
      if (trouble && !Object.values(states).some((s) => s.failure)) late++;
      if (trouble) x.failure ??= { kind: 'ERROR', line: c.line, command: `case ${c.id}`, reason: 'ケースの準備か後始末ができませんでした', output: trouble.trim() };
      x.tidy();
      trace = clean(trace);
      const { failure } = x;
      if (failure && !['http', 'sql', 'expect-sql'].includes(failure.name)) await x.shoot(failure.kind === 'NG' ? 'ng' : 'error').catch(() => {});
      const changes = last ? maskDiff(script.compare(x.first, last)) : null;
      if (changes) files.set(`${c.id}_db_diff.txt`, `${c.id}　操作の前とあとの違い\n\n${script.diffText(changes)}`);
      const traced = trace && (x.failure || tracing) ? `${c.id}_trace.txt` : null;
      if (traced) files.set(traced, `${c.id}　通った行と変数・例外・SQL（起きた順）\n\n${trace}\n`);
      times.dbRead = sec(x.dbRead);
      const time = (Date.now() - begun) / 1000;
      const result = { id: c.id, title: c.title, ...(c.set.restore ? { restore: c.set.restore } : {}), ...(c.set.today ? { today: c.set.today } : {}), result: failure?.kind ?? 'OK', ...(failure ? { failure: { line: failure.line, command: failure.command, reason: failure.reason, output: failure.output.slice(0, 4000) } } : {}), started: begun.toISOString(), seconds: Math.round(time * 10) / 10, times, shots, http: replies, ...(traced ? { trace: traced } : {}), db: changes ? { before: `${c.id}_db_before.txt`, after: `${c.id}_db_after.txt`, diff: `${c.id}_db_diff.txt`, changes } : null, steps };
      if (marker) {
        // 撮っている間に変わったら、どのコードの証跡とも言えない
        const same = (await marker.code(involved)).id === code.id;
        if (same) sources[code.id] = code.files;
        result.made = { source: same ? code.id : null, ...recipe, key: marker.id, ...(marker.ide ? { ide: marker.ide } : {}) };
      }
      results.push(result);
      lines.push(`${result.result.padEnd(5)} ${c.id}${c.title ? ` ${c.title}` : ''}（${time.toFixed(1)} 秒${shots.length ? `、画像 ${shots.length}` : ''}${changes ? `、${script.summary(changes)}` : ''}）${failure ? explain(failure) : ''}${traced ? `\n      動きの記録${tracing ? '' : '（最後の 15 行）'}:\n${trace.split('\n').slice(tracing ? 0 : -15).map((t) => `      | ${t}`).join('\n')}` : ''}`);
      // 途中で止まっても残るように、ケースごとに書き出す
      if (keep) {
        const before = past.find((p) => p.id === c.id);
        const change = new Map();
        for (const f of [...(before?.shots ?? []), ...(before?.http ?? []), ...(before?.trace ? [before.trace] : []), ...(before?.db ? [before.db.before, before.db.after, before.db.diff] : [])]) if (workspace.isFile(`${dir}/${f}`)) change.set(`${dir}/${f}`, undefined);
        for (const [f, v] of files) change.set(`${dir}/${f}`, v);
        past = [...past.filter((p) => p.id !== c.id), result];
        // シナリオから消したケースは、最後に並べる
        const order = (id) => { const i = plan.cases.findIndex((x) => x.id === id); return i < 0 ? Infinity : i; };
        past.sort((a, b) => (order(a.id) === order(b.id) ? 0 : order(a.id) - order(b.id)));
        const used = new Set(past.map((p) => p.made?.source));
        sources = Object.fromEntries(Object.entries(sources).filter(([k]) => used.has(k)));
        const n = (k) => past.filter((p) => p.result === k).length;
        change.set(`${dir}/results.json`, JSON.stringify({ scenario: short(file), updated: new Date().toISOString(), total: past.length, ok: n('OK'), ng: n('NG'), error: n('ERROR'), states: { ...pastStates, ...states }, cases: past, sources }, null, 2) + '\n');
        // フォルダーへは、変更を見て裏で写される（js/folder.js）。待つのは最後に 1 回だけ
        await workspace.apply(change);
      }
      note(`scenario ${c.id}: ${result.result}（${sec(time * 1000)} 秒。復元 ${times.restore}、画面の初期化 ${times.fresh}、表の読み取り ${times.dbRead}）`);
      if (late >= 2) { stopped = '時間切れや準備の失敗が続いたので、残りを中止しました。.java-ide/log.txt を確かめてください。'; break; }
    }
    let end = '';
    for (const [db, { name, text }] of origin) {
      if (text === null) { end += `データベース ${db} は、始める前はなかったので、最後の状態のまま残しています。\n`; continue; }
      const [t, code] = await attempt(async () => { await restoreDatabase(name, text, 60, false); return ['', 0]; });
      end += code ? `注意: データベース ${db} を、始める前の状態に戻せませんでした。${t}始める前の状態は ${name} にあります（db restore ${name}）。\n` : `データベース ${db} は、始める前の状態に戻しました。\n`;
    }
    if (keep) {
      const [trouble] = await attempt(async () => { await step('フォルダーとの同期', folder.sync(), 60); return ['']; });
      if (trouble) end += `注意: 証跡を PC のフォルダーに写しきれていません。${trouble}`;
    }
    const n = (k) => results.filter((x) => x.result === k).length;
    const bad = n('NG') + n('ERROR') + (cases.length - results.length);
    return [`${staleText}${notes(project)}${lines.join('\n')}\n\n${results.length} 件: OK ${n('OK')}、NG ${n('NG')}、実行できなかったもの ${n('ERROR')}${cases.length > results.length ? `、未実施 ${cases.length - results.length}` : ''}（${Math.round((Date.now() - started) / 1000)} 秒）\n${stopped ? stopped + '\n' : ''}${end}${keep ? `証跡: ${short(dir)}/（結果は results.json）\n` : ''}`, bad ? 1 : 0];
  },

  /** シナリオの証跡を Excel にまとめる。--spec で仕様書（Markdown）を渡すと、テスト仕様書も作る */
  async excel(args) {
    const usage = '使い方: excel ファイル.scenario [--spec 仕様書のフォルダーか .md] [--by 実施者] [--force]';
    const [on, left] = flagsOf(args, ['--force']);
    const [o, [path, ...more]] = options(left, { '--spec': 'spec', '--by': 'by' }, true);
    if (!path || more.length || path.startsWith('-')) throw new Refused(usage);
    const file = resolve(path);
    const [project] = file.split('/');
    const base = baseName(file).replace(/\.[^.]+$/, '');
    const dir = `${project}/evidence/${base}`;
    const out = o.spec === undefined ? `${dir}.xlsx` : `${project}/evidence/${base}エビデンス_${project}.xlsx`;
    const second = o.spec === undefined ? null : `${project}/evidence/${base}仕様書_${project}.xlsx`;
    const there = [out, second].filter((f) => f && workspace.exists(f));
    if (there.length && !on.has('--force')) throw new Refused(`もうあります: ${there.map(short).join('、')}（作り直して上書きするなら --force。Excel に書き足したものは消えます）`);
    const text = (v) => (typeof v === 'string' ? v : decodeText(v));
    const plan = script.parse(text(workspace.read(file)));
    let spec = null;
    if (second) {
      const from = resolve(o.spec);
      const docs = workspace.isFile(from) ? [from] : workspace.under(from).filter((f) => /\.(md|markdown)$/i.test(f)).sort();
      spec = readSpec(docs.map((f) => ({ name: baseName(f), text: text(workspace.read(f)) })), plan.cases.map((c) => c.id));
      if (!plan.cases.some((c) => spec.cases.some((x) => x.id === c.id))) throw new Refused(`仕様書に、このシナリオのケースがありません: ${short(from)}（「No」と「期待結果」の列がある表に、${plan.cases[0].id} のような番号で書いてください）`);
    }
    // いまのコードと合わない証跡は、渡すものに入れない
    const [said, code] = await COMMANDS.scenario([path, '--stale']);
    if (code) return [`いまのコードと合わない証跡があるので、作っていません。scenario ${short(file)} --stale --force で撮り直してください。\n\n${said}`, 1];
    const { cases: saved, states } = JSON.parse(text(workspace.read(`${dir}/results.json`)));
    const cases = plan.cases.map((c) => saved.find((x) => x.id === c.id));
    const read = (f) => { const v = workspace.read(`${dir}/${f}`); return typeof v === 'string' ? new TextEncoder().encode(v) : toBytes(v); };
    const called = spec?.title.replace(`（${project}）`, '').trim();
    const common = { title: base, project: called && called !== project ? `${project}（${called}）` : project, cases, states, read, spec, by: o.by ?? '' };
    const made = new Map();
    const { bytes, images } = await step('Excel の作成', evidenceBook({ ...common, specFile: second ? baseName(second) : '' }), 100);
    made.set(out, bytes);
    if (second) made.set(second, (await step('テスト仕様書の作成', specBook({ ...common, scenario: short(file), dir: short(dir), evidenceFile: baseName(out) }), 100)).bytes);
    await workspace.apply(made);
    const [trouble] = await attempt(async () => { await step('フォルダーとの同期', folder.sync(), 60); return ['']; });
    const n = (k) => cases.filter((c) => c.result === k).length;
    const ids = (list) => list.map((x) => x.id).join('、');
    const gone = saved.filter((x) => !plan.cases.some((c) => c.id === x.id));
    const undone = spec?.cases.filter((x) => !cases.some((c) => c.id === x.id)) ?? [];
    const unwritten = spec ? cases.filter((c) => !spec.cases.some((x) => x.id === c.id)) : [];
    return [`${[...made].map(([f, b]) => `作りました: ${short(f)}（${(b.length / 1048576).toFixed(1)} MB）\n`).join('')}${cases.length} 件: OK ${n('OK')}、NG ${n('NG')}、実行できなかったもの ${n('ERROR')}。画像 ${images}\n`
      + (gone.length ? `シナリオにないので、入れていないケース: ${ids(gone)}\n` : '')
      + (undone.length ? `注意: 仕様書にあって、シナリオにないケース（未実施として入れました）: ${ids(undone)}\n` : '')
      + (unwritten.length ? `注意: シナリオにあって、仕様書にないケース（期待結果が空です）: ${ids(unwritten)}\n` : '')
      + (spec?.again.length ? `注意: 仕様書で番号が重なっているので、最初のものだけを使いました: ${spec.again.join('、')}\n` : '')
      + (n('OK') < cases.length ? '注意: 合格していないケースも、そのまま入っています。\n' : '')
      + `画像に写っている文字は伏せられないので、渡す前に目で確かめてください。${second ? '仕様書に書いたパスワードも、そのまま入ります。黄色の空欄は、手で書くところです。' : ''}\n`
      + (trouble ? `注意: PC のフォルダーに写しきれていません。Excel で開いたままなら、閉じてください。${trouble}` : ''), trouble ? 1 : 0];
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
    web.quiet++; // 開いているページの「このサイトを離れますか」で止まらないように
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

// どう終わっても、テスト用の日付を残さない
const scenario = COMMANDS.scenario;
COMMANDS.scenario = async (args) => { try { return await scenario(args); } finally { for (const back of [() => mysql.setClock(0), () => setToday('', 0)]) await back().catch((e) => note(`日付を戻せませんでした: ${e.message}`)); } };

const HELP = `使い方: sh .java-ide/ide.sh コマンド …
  status                                         状態と、実行できるもの
  build [プロジェクト]                           コンパイルして問題を出す
  run [--stdin '1行目\\n2行目\\n'] ファイル.java [引数…]   main を実行する
  test [フォルダー | ファイル.java | ファイル.java#メソッド …]   JUnit 5 のテストを実行する（いくつでも。省略するとすべて）
  sql [--db 名前] "SELECT …"   |   sql -f ファイル.sql    SQL を実行する
  db save 名前 [--db データベース名]   |   db restore 名前   |   db list   データベースの状態を保存する・戻す（次に振られる番号も）
  http [メソッド] /プロジェクト名/パス [-d 本文] [-H "名前: 値"]   Tomcat に配備して要求を送る
    --session browser: 画面のブラウザーのログインで送る。--session 名前: 名前ごとに別のログインを使う。付けなければ、画面とは別の 1 組
  open /プロジェクト名/パス [--reload]           IDE のブラウザーに表示して、利用者に見せる。# の後ろだけが違うときは、読み込み直さずに画面を移る（--reload で読み込み直す）
  screenshot [/プロジェクト名/パス] [-o プロジェクト名/evidence/名前.png]   ブラウザーのページを PNG で保存する
    パスを省くと、いま開いているページ。ふつうはページ全体。--visible: 最初の画面だけ、--width 1280: 幅、--wait 秒数: 撮る前に待つ、--no-bar: 上の URL と日時を入れない、--force: 上書き
  scenario ファイル.scenario [ケースの番号 …] [--force] [--no-evidence] [--coverage]   手順をまとめて実行し、画像・表の前後・合否を プロジェクト/evidence/ファイル名/ に残す。番号は IT1-ADD-* でもよい
  excel ファイル.scenario [--force]                証跡を 1 冊の Excel（プロジェクト/evidence/ファイル名.xlsx）にまとめる。古い証跡があれば作らない
      [--spec 仕様書のフォルダーか .md] [--by 実施者]  仕様書の表と合わせて、エビデンスとテスト仕様書の 2 冊にする
    --stale: 何も動かさず、いまのコード・手順・データと合わない証跡を出す（あれば終了コード 1）。--stale --force で、それだけを撮り直す
    書き方は .java-ide/README.md の「手順をまとめて実行する」
  debug [場所 …] 命令 …                          run・test・http・open・fill・click・drag・scenario を動かし、通った行と変数・例外・SQL を起きた順に出す
    場所: BookDao.java:42、BookDao.java:40-60、BookDao.java#insert、BookDao.java。省くと SQL と例外だけ
  run・test・scenario に --coverage を付けると        通った文の割合と、一度も通っていない行も出す（.jsp は対象外）
    2 回目からは、前回との差（新しく通った行・通らなくなった行）も出る
    --coverage の代わりに --coverage-add で、前の記録に足す（test --coverage のあとに scenario … --coverage-add で、合わせた結果になる）
  coverage [ファイル.java | clear]               最後のカバレッジを、ファイルごとに全部見る。clear はエディターの色を消す
  restart                                        固まったときに、IDE のページを読み込み直す（保存していない編集があれば断る）。直前までの動きは .java-ide/log.txt
  look                                           いま開いているページの、入力欄・ボタン・リンクと文字
  fill 欄の名前 値 [欄の名前 値 …] [--enter]     入力する。選択は選択肢の文字、チェックとラジオは on / off、ファイルはパス
  click ボタンやリンクの文字 [--accept] [--answer 文字]   押す。confirm は --accept がなければキャンセル。--answer は prompt に入れる文字
  drag つかむものの文字 --to 落とす先の文字      ドラッグ＆ドロップ（draggable なもの）。いくつもあるときは --nth 番号、--to-nth 番号
  expect 文字 … [--exact 文字] [--not 文字] [--url 文字] [--title 文字] [--value 欄の名前 値] [--count 文字 数]   画面を確かめる。違えば終了コード 1
    対象は画面に見える名前か css=セレクター。いくつもあるときは --in 同じ行の文字、または --nth 番号
`;

const known = (e) => e instanceof Refused || e instanceof ui.Unable;

async function answer({ id, args, old }) {
  if (old) return ['依頼が古いので実行していません（IDE のタブが閉じていたようです）。もう一度依頼してください。\n', 125];
  if (!folder.agent) return ['Claude からの実行が許可されていません。IDE の右上の「Claude」のタブで、「Claude からの実行を許可する」をオンにしてもらってください。\n', 126];
  const [name, ...rest] = args;
  if (!Object.hasOwn(COMMANDS, name ?? '')) return [HELP, name && name !== 'help' ? 2 : 0];
  return attempt(async () => {
    // 直前の編集まで取り込んでから動かす
    if (name !== 'status') await step('フォルダーとの同期', folder.sync(), 40);
    if (folder.problem) return [`フォルダーと IDE をそろえられませんでした: ${folder.problem}\n`, 1];
    return COMMANDS[name](rest, id);
  });
}

/** 投げられた失敗も [出力, 終了コード, なし, true] にする */
async function attempt(job) {
  try { return await job(); } catch (e) {
    const slow = known(e) && e.code === 124 ? running(5) : [];
    if (slow.length) e.message += `\n続いている処理: ${slow.join('、')}`;
    return [`${e.output ? e.output.trimEnd() + '\n' : ''}${known(e) || e.code === undefined ? e.message ?? e : e}\n`, known(e) ? e.code : 1, undefined, true];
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
        web.quiet++;
        const [text, code, status] = await answer(r).finally(() => { web.quiet--; });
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
max=900
if [ "$1" = scenario ]; then max=7200; fi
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
  if [ $(($(date +%s) - start)) -ge $max ]; then echo "時間切れです。" >&2; exit 124; fi
done
code=$(cat "$d/results/$id.done")
cat "$d/results/$id.txt"
rm -f "$d/results/$id.txt" "$d/results/$id.done"
exit "$code"
`;

const SCENARIO_GUIDE = `
## 手順をまとめて実行する

画面のテストがいくつもあるときは、手順をファイル（\`BookShelf/test/IT1.scenario\` など）に書き、\`sh .java-ide/ide.sh scenario BookShelf/test/IT1.scenario\` で一度に実行する。1 つずつ命令するより速く、証跡も自動で残り、直したあとに同じ確認を繰り返せる。

\`\`\`
# 全ケースに共通の設定。--restore は、ケースの前ごとに戻す状態（先に db save start --db bookshelf）
set --db bookshelf --table book --restore start

# ログインなど、どのケースの前にも行う手順（なければ書かない）
before
  open /BookShelf/login
  fill ユーザー yamada パスワード "pass word"
  click ログイン

# データベースの状態を作る手順。--restore で選ばれたときに、最初の 1 回だけ動かして覚えておく（なければ書かない）
state 百冊
  sql -f BookShelf/test/hundred.sql
state 編集後 --restore start
  open /BookShelf/books
  click 編集 --in こころ
  fill 値段 999
  click 保存 --has 更新しました

case IT1-ADD-02 未読の本を追加できる
  open /BookShelf/books
  click 追加
  fill 題名 "IT1 追加" 値段 1200 あらすじ "1 行目\\n2 行目"
  shot
  click 保存
  expect 追加しました
  shot
  expect-db +1
  expect-sql "SELECT title, price FROM book ORDER BY id DESC LIMIT 1" "IT1 追加" 1200

case IT1-ADD-05 題名が空なら追加されない
  open /BookShelf/books/new
  click 保存 --blocked
  shot
  expect-db 0

case IT1-API-03 ない番号は 404 --width 375
  http GET /BookShelf/api/books/999 --status 404 --json '{"error": "見つかりません"}'

case IT1-EDT-03 編集した本が一覧に出る --restore 編集後
  open /BookShelf/books
  expect 999円 --in こころ
\`\`\`

- 使える手順: \`open\` \`fill\` \`click\` \`drag\` \`expect\` \`look\` \`http\` \`sql\`（書き方は ide.sh と同じ）と、次のもの
  - \`shot [名前] [--width 幅] [--visible] [--no-bar]\`: 撮る。\`番号_1.png\` のように保存される
  - \`expect-db [表] +1 ~1 -1\`: ケースの始めからの、追加・変更・削除の行数。書かなかった種類は 0。変わらないなら \`expect-db 0\`
  - \`expect-sql "SELECT …" 値 …\`: 結果の値を、左上から順に比べる。NULL は \`NULL\`
  - \`wait 秒数\`: \`click\` と \`expect\` は自分で待つので、ふつうは要らない
- \`open\`・\`click\`・\`fill\`・\`http\`・\`sql\` には、\`--status 番号\`（400 以上が正しいとき）、\`--has 文字\`（出力にあること。confirm の文章など）、\`--exact "1 行目\\n2 行目"\`（改行と空白も区別する）、\`--blocked\`（ブラウザーの入力チェックで止まること）を付けられる
- \`http\` には、\`--json '…'\`（本文の JSON の中身が同じこと。項目の順番と空白は問わない。余分な項目があれば違いになる）と \`--empty\`（本文が空であること）も付けられる
- 画面を通さずに直接送る確認は、\`http … --session browser\` で、画面のログインのまま送れる（\`http\` でログアウトすると、画面もログアウトになる）。何人かの利用者を使い分けるなら \`--session sato\` のように名前を付ける。どれも、次のケースには残らない
- \`http … --save 名前=/場所\` で、応答の JSON の値に名前を付け、同じケースのあとの手順で \`\${名前}\` と書いて使える（\`before\` で付けた名前は、どのケースでも使える）。場所は \`/token\` や \`/items/0/id\` のように、項目の名前と番号を \`/\` でつなぐ。CSRF のトークンが要るアプリに、直接送るときに使う

  \`\`\`
  http GET /BookShelf/api/csrf --session a --save token=/token
  http POST /BookShelf/api/books --session a -H "X-CSRF-TOKEN: \${token}" -d '{"title": "こころ"}' --status 201
  \`\`\`
- 「2 人が同時に予約したら 1 人だけ成功する」のような確認は、\`parallel\` と \`end\` の間に \`http\` を 2〜5 個書く。先に \`http … --session a\`・\`--session b\` でそれぞれログインしておく

  \`\`\`
  parallel --statuses 200,302
    http POST /BookShelf/reserve -d "id=1" --session a
    http POST /BookShelf/reserve -d "id=1" --session b
  end
  expect-db +1
  \`\`\`
  - \`--statuses\` は、応答の番号の組み合わせを、順番を問わずに比べる（どちらが先に成功するかは決まらない）。成功も失敗も同じ番号のアプリでは、\`expect-db\` や \`expect-sql\` で確かめる
  - 処理が入れ替わるのは、データベースの待ちや \`sleep\` のところだけ。**合格しても、同時の問題がないことの証明にはならない**。ロックを外すと \`NG\` になることも、アプリの写しで一度確かめておく
- \`expect\` と \`--has\` は、改行と空白の違いを無視する。改行が正しく表示されることは \`expect --exact "1 行目\\n2 行目"\` で確かめる
- 「○○を行ったあと」のような前提は \`state\` で作る。途中で失敗したら、それを使うケースだけが \`ERROR\` になる。\`state\` の前には \`before\` の手順は動かない。\`--restore\` を付けない \`state\` は今のデータベースから始まるので、\`DROP\` から始まる SQL などで、いつも同じ状態になるようにする
- \`set\` の設定（\`--db\` \`--table 表,表\` \`--restore\` \`--width\` \`--today\`）は、\`case\` の行でも変えられる。空白を含む値は \`"…"\` で囲む。行の頭の \`#\` は注釈
- 期限や延滞など、日付で変わるものは \`--today 2027-01-12\`（時刻も決めるなら \`--today "2027-01-12 23:59:58"\`）で確かめる。アプリにテスト用の日付の仕組みを入れなくてよい。\`set\`・\`state\`・\`case\` の行に書ける。日付だけなら時刻は今のままで、どちらも時計は進む
  - MySQL の \`NOW()\`・\`CURDATE()\`・\`SYSDATE()\`・\`DEFAULT CURRENT_TIMESTAMP\` もそろって変わる。使えるのは 1971 年から 2037 年まで。シナリオの間は、mysql コマンドラインなどほかの接続からも、その日付に見える
  - Java で変わるのは、サーバーの中の Java と JSP の \`LocalDate.now()\`・\`new Date()\`・\`System.currentTimeMillis()\`・\`Calendar.getInstance()\`・\`Clock.system…()\` など。始めるときに日付を覚えるアプリのために、前のケースと日付が違えば読み込み直す
  - 変わらないもの: \`--restore\` で戻したデータの日時（保存したときのまま）、jar の中のコード、画面の JavaScript、セッションの期限と \`session.getLastAccessedTime()\`、証跡の「実行日時」（本当の時刻。指定した日付は \`results.json\` の \`today\` に残る）
- ケースごとに、Cookie と画面は最初からになる。失敗したケースは、その画面を撮って次に進む
- 結果は \`evidence/ファイル名/\` に入る: 画像、\`番号_db_before.txt\`・\`_db_after.txt\`・\`_db_diff.txt\`、\`番号_http_1.txt\`、失敗したケースの \`番号_trace.txt\`（SQL・例外）、\`results.json\`（全ケースの合否・手順ごとの出力・データの違い。ほかの形にまとめるときはこれを使う）
- \`OK\` は合格、\`NG\` は期待と違う、\`ERROR\` は手順を実行できなかった（ボタンが見つからないなど。手順の書き間違いかもしれない）
- \`scenario ファイル IT1-ADD-02 IT1-EDT-*\` で一部だけ。前の証跡があると断るので、撮り直すなら \`--force\`（実行するケースの分だけ置き換える）、直したあとの確認だけなら \`--no-evidence\`
- コードや手順を直したあとは、\`scenario ファイル --stale\` で、いまと合わない証跡を調べる（何も動かさない。あれば終了コード 1）。\`--stale --force\` で、それだけを撮り直す。コードは、配備するファイルが 1 つでも変われば全ケースが古くなる。**証跡を渡す前には、必ず 0 件にする**
- 証跡は \`excel ファイル\` で 1 冊の Excel（\`evidence/ファイル名.xlsx\`）にまとめられる。1 枚目がケース一覧、あとはケースごとに 1 枚で、手順・画像・要求と応答・DB の変更前と変更後（追加は緑、書き換えは黄、削除は赤）が入る。古い証跡が 1 件でもあれば作らない。上書き（\`--force\`）すると、Excel に書き足したものは消える
- \`excel ファイル --spec プロジェクト/docs --by 実施者\` にすると、仕様書の Markdown の表と番号でつないで、\`evidence/ファイル名エビデンス_プロジェクト.xlsx\` と \`evidence/ファイル名仕様書_プロジェクト.xlsx\` の 2 冊を作る。書き足す代わりに、次の表を Markdown に書いておけば、何度作り直しても残る
  - テストケース: \`No\` と \`期待結果\` の列がある表。ほかに \`観点\` \`テスト項目\` \`前提\` \`操作\` \`根拠\`。すぐ上の見出し（\`### 登録（ADD）\`）が機能の名前になる。番号の最初の \`-\` の前（\`IT1\`）がシナリオと同じものだけを使う
  - メッセージ: \`| 番号 | 文 |\` の表があれば、期待結果の \`E-01\` を画面に出る文に置き換える。表の日本語の名前は、\`## book（本）\` のような見出しから
  - \`## 表紙\` の \`| 項目 | 内容 |\`（版・作成日、承認、目的、対象外、環境、終了の条件など。改行は \`<br>\`）、\`## 対象機能\` の \`| 機能 | URL | 部品 |\`、\`## 確認事項\` の表、\`## テストデータ\` の下の表。なければ黄色の空欄になる
- 上の判定に使う \`results.json\` の \`made\` と \`sources\` は、\`.java-ide/evidence.key\` の鍵で作った印。値は読み取れない。鍵を消すと比べられなくなり、全ケースが古いものになる
- パスワードは証跡に残らない。名前（\`password\` \`token\` \`csrf\` \`secret\` など）で見つけた \`http\` の値と応答、\`Cookie\` と \`Authorization\`、パスワード欄に入れた値は \`＊＊＊\` になる。ほかの名前は \`set --secret pin,memberNo\`、DB の列は \`set --hide-column employee.password_hash\`（変わったかどうかは数える）で足す。画像に写った文字と、\`sql\` に書いた \`列 = '値'\` 以外の値は伏せられない
- \`.scenario\` ファイルと \`.java-ide/\`（\`db/*.sql\` など）には元の値が残るので、**納品物に入れない**
- \`--coverage\` を付けると、このファイルのケースで一度も通っていない Java の行が分かる（\`coverage.txt\` にも残る）。テストの抜けを探すときに使う。割合を上げるのが目的ではない。通っていない行を見て、仕様から必要なケースだけを足す。起こせない例外の \`catch\` などは、無理に通さなくてよい。ケースを足したら、もう一度同じ命令を動かすと、新しく通った行が出る。先に \`test --coverage\` を動かして、こちらを \`--coverage-add\` にすると、単体テストと合わせた結果になる
- 失敗したケースの原因は、\`debug BookDao.java#insert scenario ファイル IT1-ADD-02 --no-evidence\` のように、場所を付けて動かし直して調べる
- 1 ケースに数秒かかる。ケースが多いときは、裏で実行するか、命令の時間切れを長くする。待つのをやめても IDE は続けていて、\`results.json\` はケースごとに更新される
- 期待する値は、仕様から書くこと。動かした結果に合わせて書き換えない
- \`--restore\` を使ったときは、最後に、始める前のデータベースに戻る（\`before-restore\` にも残る）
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
sh .java-ide/ide.sh http GET /WebSample/hello             # Tomcat に配備して要求を送る（Cookie は続きの要求に引き継ぐ。画面のログインとは別。画面のログインで送るなら --session browser）
sh .java-ide/ide.sh http POST /WebSample/api/items -d '{"name":"本"}'
sh .java-ide/ide.sh open /WebSample/hello                 # IDE のブラウザーに表示して、利用者に見せる
sh .java-ide/ide.sh screenshot /WebSample/hello           # ページを PNG に。WebSample/evidence/ に入る（-o で名前を決められる）
sh .java-ide/ide.sh screenshot --width 375                # スマートフォンの幅で。--visible なら最初の画面だけ、--no-bar なら URL と日時なし
sh .java-ide/ide.sh restart                               # 固まったときに、IDE を読み込み直す
sh .java-ide/ide.sh look                                  # 開いているページの入力欄・ボタン・リンクと文字
sh .java-ide/ide.sh fill 題名 "こころ" 値段 480            # 欄に入れる（--enter で最後に Enter）
sh .java-ide/ide.sh click 登録                             # 押す。表の中なら click 編集 --in こころ、番号で選ぶなら click 編集 --nth 2
sh .java-ide/ide.sh drag TASK-10 --to レビュー中           # つかんで落とす（draggable なもの）
sh .java-ide/ide.sh expect 登録しました --not エラー --count "css=tbody tr" 31   # 確かめる
sh .java-ide/ide.sh debug click 登録                       # 流れた SQL（値・件数・時間）と、途中で起きた例外を見る
sh .java-ide/ide.sh debug BookDao.java#insert click 登録    # メソッドの、通った行と変数の値も見る。:42 や :40-60 でもよい
sh .java-ide/ide.sh scenario WebSample/test/IT1.scenario  # 手順をまとめて実行し、証跡を残す（下の「手順をまとめて実行する」）
sh .java-ide/ide.sh excel WebSample/test/IT1.scenario     # 証跡を 1 冊の Excel にまとめる
sh .java-ide/ide.sh excel WebSample/test/IT1.scenario --spec WebSample/docs   # 仕様書の表と合わせて、エビデンスとテスト仕様書の 2 冊にする
\`\`\`

- 変更したら、ここまでの方法で実際に動かして確かめること
- JUnit 5 は IDE に入っている。jar を置く必要はなく、テストを \`test\`（Maven の形なら \`src/test/java\`）フォルダーに書けば \`test\` で動く（\`.classpath\` には自動で足される）。Mockito・AssertJ などは \`pom.xml\` に書けば使える（final なクラスと static メソッドはモックにできない）
- \`pom.xml\` を書き換えると、次の \`build\` や \`http\` で jar がそろう（はじめは時間がかかる）。取れなかったものは \`build\` の「警告」に出る。jar は PC のフォルダーには書かれない。プラグイン・プロファイル・複数モジュール・Lombok には対応していない
- React + Spring Boot で新しく作るときは、利用者に IDE の「新規 → React + Spring Boot プロジェクト」で作ってもらうと、\`pom.xml\`・画面・API・テーブル・テストがそろった動く形から始められる
- Spring Boot は \`main\` からは起動できない。\`SpringBootServletInitializer\` を継承したクラスと \`src/main/webapp\` フォルダーのある Web プロジェクトにして、\`http\` や \`open\` で Tomcat に配備する。\`@WebMvcTest\` などのテストは \`test\` で動く
- React の画面も作れる。Web プロジェクトの中のフォルダーに、Vite と同じ形（\`frontend/index.html\` に \`<script type="module" src="/src/main.jsx">\`、部品は \`frontend/src/\`、そのまま置くものは \`frontend/public/\`）で書くと、IDE がまとめて \`/プロジェクト名/\` で表示する。npm install も npm run build も要らない（\`node_modules\` は使われない）
  - npm の部品（React Router・axios・MUI など）は、\`frontend/package.json\` の \`dependencies\` に書けば、次の \`build\` や \`open\` で IDE が取る。取れなかったものは \`build\` の「警告」に出る。\`package-lock.json\` があれば、その版になる。Tailwind CSS・Sass と、Vite のプラグインは働かない
  - React Router の \`BrowserRouter\` には \`basename={import.meta.env.BASE_URL}\` を付ける（\`/プロジェクト名\` と直接書くと、IDE の中では何も出ない）。画面の URL を直接開いたり読み込み直したりすると、Tomcat に届いて 404 になるので、Java 側で \`/index.html\` に転送する。Spring なら \`@Controller\` に \`@GetMapping("/items/{id}") String screen() { return "forward:/index.html"; }\`、サーブレットなら \`getRequestDispatcher("/index.html").forward(...)\`。\`HashRouter\` なら、どちらも要らない
  - TypeScript（\`.tsx\`）・CSS・CSS Modules・画像・JSON の import と、\`@/\`（\`src/\` のこと）も使える。型の検査はしないので、型の間違いは出ない
  - API は \`fetch(import.meta.env.BASE_URL + 'api/items')\` のように呼ぶ。\`/api/items\` と書くと、プロジェクト名が付かないので 404 になる
  - 書き方の間違いは \`build\` に、動かしてから起きたエラーは \`open\`・\`look\`・\`click\` の「画面のエラー」に出る
- \`http\` は画面に出ない。画面のある変更は、確かめたあと、最後に \`open\` でできあがったページを見せること
- 見た目（崩れ・文字・配置）は、\`screenshot\` で撮った PNG を読んで確かめる。テストの証跡を頼まれたら \`-o プロジェクト名/evidence/IT-01.png\` のように名前を付けて残す。パスを省くと、いま開いている画面をそのまま撮る
- 画面のテストは、\`open\` → \`look\` で欄やボタンの名前を知る → \`fill\` \`click\` → \`expect\` → \`screenshot\`（パスなし）の順に進める。\`expect\` が失敗しても、期待する値のほうを結果に合わせて書き換えないこと。失敗した画面も撮り、結果をそのまま報告する
- 対象の名前は、ちょうど合うものが優先。なければ名前の一部が合うものを選び、出力に「注意: …名前の一部が合う…」と出る。目当てのボタンが画面から消えていて別のものを押した可能性があるので、出たら必ず確かめること
- 合うものがいくつもあるときは、何も押さずに候補を出して終了コード 2。\`--in 同じ行の文字\` か \`--nth 番号\`（1 から。\`--in\` と一緒なら、その中での番号）で 1 つに決める
- \`fill\`・\`click\`・\`drag\` は、対象がまだ出ていなければ 5 秒まで待つ。API の返事を待つ画面でも、前に \`expect\` を書かなくてよい
- ファイルの欄は \`fill 添付 WebSample/test/a.png\` のように、このフォルダーの中のパスを入れる。隠れた欄（ボタンから開くもの）も、名前がちょうど合うか、\`css=input[type=file]\` なら選べる
- 入力の途中のページから移るときの「このサイトを離れますか」は、出さずに移る。出るはずのページだったことは、出力に書かれる
- \`confirm\` は、\`click\` に \`--accept\` を付けたときだけ OK になる。\`alert\` などの文字は出力に出るが、スクリーンショットには写らない
- 画面からの登録・削除も DB を変える。テストの前に \`db save\` し、ケースごとや最後に \`db restore\` すれば、データも番号も毎回同じになる。テストで足したデータを残すときは、利用者に伝えること
- \`db restore\` は、そのデータベースの今の中身をすべて置き換える。戻す前の状態は \`before-restore\` に 1 つだけ残る（\`db restore before-restore\` で取り消せる）。自分で保存していない変更があるかもしれないときは、利用者に確かめること
- 終了コード: 1 は失敗、2 は使い方の間違い、124 は時間切れ（\`--timeout 秒数\` で延ばせる。最大 600）、125 は IDE から返事がない、126 は許可されていない。125 と 126 は利用者に伝えること
- 124 の「…が終わりません」が続くときは、\`.java-ide/log.txt\`（IDE の動きの記録。止まっている処理と、そこまでに起きたこと）を読んでから \`restart\` する。終わったら、固まったことと記録の要点を利用者に伝えること。\`restart\` すると、開いていたページとログインの状態は消える（ファイルとデータベースは残る）
- 思ったとおりに動かないときは、\`System.out.println\` を足さずに \`debug\` を使う。まず場所なしで SQL と例外を見て、次に怪しいメソッドを指定する。止めずに記録するだけで、コードは変わらない。\`catch\` で握りつぶされた例外も出る
- テストの抜けは \`test --coverage\` か \`scenario ファイル --coverage\` で調べる。通っていない行と、「いつも成り立っていた \`if\`」が出る。IDE のエディターにも色が付くので、利用者にも見える。2 回目を \`--coverage-add\` にすると、前の記録に足せる（間で変えたファイルの、前の記録は外れる）
- \`debug\` の変数は、その行を**動かす前**の値で、2 回目からは変わったものだけ。値は長いと省略され、\`password\` などの名前の変数は隠れる。\`.jsp\` の中の行は記録できない（SQL は出る）
- DB は利用者の研修データ。\`DROP\` や、広い範囲の \`DELETE\`・\`UPDATE\` は、頼まれたとき以外は利用者に確かめてから行うこと
- \`sh\` がないときは、\`.java-ide/requests/好きな名前.req\` に \`{"args":["run","HelloJava/src/intro/Hello.java"]}\` と書く（UTF-8）。\`.java-ide/results/同じ名前.done\`（終了コード）ができたら、\`.txt\` が出力
${SCENARIO_GUIDE}`;
