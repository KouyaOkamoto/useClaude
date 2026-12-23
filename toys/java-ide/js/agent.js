// PC の AI からの実行の依頼に答える。docker exec にあたるもの。
// .java-ide/ide.sh が requests/ に依頼を置く → ここで実行する → results/ に出力（.txt）と終了コード（.done）を置く。
// 許可されるまでは断る。画面の確認ダイアログは出さず、できないときは理由を返す。
import { workspace, baseName } from './workspace.js';
import { builder } from './problems.js';
import { textEditors } from './editor.js';
import { begin, mainFiles, stop } from './launch.js';
import { describe, prepareTests, runTests, selectTests, testFiles } from './junit.js';
import { prepare, serverConsole, serverStatus, show, openBrowser, projectOf, saveShot } from './servers.js';
import { mysql, startMySQL, refreshDatabases } from './database.js';
import { MySQLClient, splitSql, formatResult } from './mysql-client.js';
import { java } from './java.js';
import { web } from './web.js';
import { prefs } from './prefs.js';
import { folder } from './folder.js';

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

async function limit(job, s, onstop) {
  let timer;
  const over = Symbol('over');
  const r = await Promise.race([job, new Promise((done) => { timer = setTimeout(() => done(over), s * 1000); })]);
  clearTimeout(timer);
  if (r !== over) return r;
  await onstop?.();
  throw new Refused(`${s} 秒で終わらなかったので止めました（--timeout 秒数 で延ばせます）`, 124);
}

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
  await java.start();
  const page = serverConsole();
  const before = page?.text.length ?? 0;
  const log = () => { const now = serverConsole(); return now ? now.text.slice(now === page ? before : 0).trim() : ''; };
  const ok = await limit(prepare(project), 120);
  return { project, log, failed: ok ? '' : `配備できませんでした。\n${report([project]).text}\n${log()}\n` };
}

// ------------------------------------------------------------------ 依頼ごとの処理。[出力, 終了コード, HTTP の番号] を返す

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
    await java.start();
    await builder.build(project);
    const r = report([project]);
    if (r.errors) return [`コンパイルエラーがあるので、実行していません。\n${r.text}\n`, 1];
    const { page, done } = await begin(files[0], false, rest);
    page.feed((o.stdin ?? '').replace(/\\n/g, '\n'));
    let status;
    try { status = await limit(done, time, () => stop(page)); } catch (e) { e.output = page.text; throw e; }
    return [notes(project) + page.text, status ?? 1];
  },

  async build(args) {
    const names = args.length ? [resolve(args[0]).split('/')[0]] : projects();
    await java.start();
    for (const p of names) await builder.build(p);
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
      await java.start();
      await builder.build(project);
      const r = report([project]);
      if (r.errors) { out += `${project}: コンパイルエラーがあるので、テストしていません。\n${r.text}\n`; code = 1; continue; }
      const { session, page, done } = await runTests(project, p ? baseName(p).replace(/\.java$/, '') + (method ? `#${method}` : '') : project, selection);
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
    if (prefs.get('dbPassword') === null) throw new Refused('MySQL の初期設定（root のパスワード）が済んでいません。IDE の画面で決めてもらってください。');
    if (mysql.state !== 'running' && !await startMySQL()) throw new Refused('MySQL を始められませんでした。');
    const c = await MySQLClient.connect(mysql, { user: prefs.get('dbUser'), password: prefs.get('dbPassword'), database: o.db ?? '' });
    let out = '';
    try {
      const { list, rest: last } = splitSql(text);
      for (const { sql, end } of [...list, { sql: last }]) {
        if (!sql.replace(/--[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\//g, '').trim()) continue;
        const t = performance.now();
        const results = await limit(c.query(sql), seconds(o.timeout, 60), () => c.close());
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
    const r = await limit(show(url.href), seconds(o.timeout, 60));
    return [`${notes(project)}IDE のブラウザーに表示しました。\nHTTP ${r.status}\nURL: ${r.url}\n題名: ${r.title}\n\n${r.text.trim().slice(0, 4000)}\n${r.status >= 500 && log() ? `\n===== Tomcat のログ =====\n${log()}\n` : ''}`, r.status >= 400 ? 1 : 0, r.status];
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
      page = await limit(show(url.href), time);
    }
    const browser = openBrowser();
    try { browser.page(); } catch (e) { throw new Refused(e.message); }
    if (pause) await new Promise((r) => { setTimeout(r, pause * 1000); });
    const shot = await limit(browser.shootAt({ width, height: 800, full: !flags.has('--visible'), bar: !flags.has('--no-bar') }), time);
    project ??= projectOf(shot.url, projects());
    if (!project) throw new Refused(`連携していないプロジェクトのページです: ${shot.url}`);
    const saved = await saveShot(shot, out);
    await folder.sync();
    const status = page?.status;
    return [`${notes(project)}保存しました: ${short(saved)}（${shot.width}×${shot.height}）\n${status ? `HTTP ${status}\n` : ''}URL: ${shot.url}\n${shot.missing.length ? `注意: 画像に入れられなかったもの:\n${shot.missing.map((m) => `  ${m}`).join('\n')}\n` : ''}${status >= 500 && log() ? `\n===== Tomcat のログ =====\n${log()}\n` : ''}`, status >= 400 ? 1 : 0, status];
  },

  async status() {
    const list = projects();
    return [`Java: ${java.state === 'ready' ? '準備完了' : '準備中'}\nMySQL: ${mysql.state === 'running' ? '実行中' : '停止'}\nTomcat: ${serverStatus()}\n\n${list.map((p) => {
      const i = workspace.project(p);
      return `${p}${i.web ? `　Web アプリ: /${i.context}/` : ''}\n${mainFiles(p).map((f) => `  main: ${short(f)}\n`).join('')}${testFiles(p).map((f) => `  test: ${short(f)}\n`).join('')}`;
    }).join('')}`, 0];
  },
};

const HELP = `使い方: sh .java-ide/ide.sh コマンド …
  status                                         状態と、実行できるもの
  build [プロジェクト]                           コンパイルして問題を出す
  run [--stdin '1行目\\n2行目\\n'] ファイル.java [引数…]   main を実行する
  test [フォルダー | ファイル.java | ファイル.java#メソッド]   JUnit 5 のテストを実行する（省略するとすべて）
  sql [--db 名前] "SELECT …"   |   sql -f ファイル.sql    SQL を実行する
  http [メソッド] /プロジェクト名/パス [-d 本文] [-H "名前: 値"]   Tomcat に配備して要求を送る
  open /プロジェクト名/パス                      IDE のブラウザーに表示して、利用者に見せる
  screenshot [/プロジェクト名/パス] [-o プロジェクト名/evidence/名前.png]   ブラウザーのページを PNG で保存する
    パスを省くと、いま開いているページ。ふつうはページ全体。--visible: 最初の画面だけ、--width 1280: 幅、--wait 秒数: 撮る前に待つ、--no-bar: 上の URL と日時を入れない、--force: 上書き
`;

async function answer({ args, old }) {
  if (old) return ['依頼が古いので実行していません（IDE のタブが閉じていたようです）。もう一度依頼してください。\n', 125];
  if (!folder.agent) return ['Claude からの実行が許可されていません。IDE の右上の「Claude」のタブで、「Claude からの実行を許可する」をオンにしてもらってください。\n', 126];
  const [name, ...rest] = args;
  if (!Object.hasOwn(COMMANDS, name ?? '')) return [HELP, name && name !== 'help' ? 2 : 0];
  try {
    // 直前の編集まで取り込んでから動かす
    await folder.sync();
    if (folder.problem) return [`フォルダーと IDE をそろえられませんでした: ${folder.problem}\n`, 1];
    return await COMMANDS[name](rest);
  } catch (e) {
    return [`${e.output ? e.output.trimEnd() + '\n' : ''}${e instanceof Refused || e.code === undefined ? e.message ?? e : e}\n`, e instanceof Refused ? e.code : 1];
  }
}

let busy = false;
/** 届いている依頼を、古い順に 1 つずつ片付ける */
export async function serve() {
  if (busy || folder.state !== 'linked') return;
  busy = true;
  try {
    // 2 つのタブで開いていても、1 回だけ動かす
    await navigator.locks.request('java-ide-agent', { ifAvailable: true }, async (lock) => {
      if (!lock) return;
      for (let r; (r = await folder.takeRequest());) {
        const record = { time: new Date(), args: r.args, code: null };
        history.unshift(record);
        history.length = Math.min(history.length, 30);
        events.dispatchEvent(new Event('change'));
        const [text, code, status] = await answer(r);
        record.code = code;
        record.status = status;
        await folder.answerRequest(r.id, cut(text), code);
        // 実行で作られたファイルも、すぐフォルダーに出す
        events.dispatchEvent(new Event('change'));
        folder.sync();
      }
    });
  } catch (e) { console.warn(e); } finally { busy = false; }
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
sh .java-ide/ide.sh http GET /WebSample/hello             # Tomcat に配備して要求を送る（Cookie は続きの要求に引き継ぐ）
sh .java-ide/ide.sh http POST /WebSample/api/items -d '{"name":"本"}'
sh .java-ide/ide.sh open /WebSample/hello                 # IDE のブラウザーに表示して、利用者に見せる
sh .java-ide/ide.sh screenshot /WebSample/hello           # ページを PNG に。WebSample/evidence/ に入る（-o で名前を決められる）
\`\`\`

- 変更したら、ここまでの方法で実際に動かして確かめること
- JUnit 5 は IDE に入っている。jar を置く必要はなく、テストを \`test\`（Maven の形なら \`src/test/java\`）フォルダーに書けば \`test\` で動く（\`.classpath\` には自動で足される）。Mockito・AssertJ などは入っていない
- \`http\` は画面に出ない。画面のある変更は、確かめたあと、最後に \`open\` でできあがったページを見せること
- 見た目（崩れ・文字・配置）は、\`screenshot\` で撮った PNG を読んで確かめる。テストの証跡を頼まれたら \`-o プロジェクト名/evidence/IT-01.png\` のように名前を付けて残す。撮れるのは開いただけの画面と、利用者がいま開いている画面（パスを省く）。ボタンを押したり入力したりはできないので、必要なら利用者に操作してもらってから撮ること
- 終了コード: 1 は失敗、2 は使い方の間違い、124 は時間切れ（\`--timeout 秒数\` で延ばせる。最大 600）、125 は IDE から返事がない、126 は許可されていない。125 と 126 は利用者に伝えること
- DB は利用者の研修データ。\`DROP\` や、広い範囲の \`DELETE\`・\`UPDATE\` は、頼まれたとき以外は利用者に確かめてから行うこと
- \`sh\` がないときは、\`.java-ide/requests/好きな名前.req\` に \`{"args":["run","HelloJava/src/intro/Hello.java"]}\` と書く（UTF-8）。\`.java-ide/results/同じ名前.done\`（終了コード）ができたら、\`.txt\` が出力
`;
