// MySQL の開始・初期設定、「データベース」ビュー、SQL ファイルの実行と「SQL 結果」ビュー
import { h, icon, showMenu, formDialog, alertBox, confirmBox, toast } from './ui.js';
import { MySQLServer } from './mysql.js';
import { MySQLClient, MySQLError, splitSql, NUMERIC } from './mysql-client.js';
import { java } from './java.js';
import { workbench, Tree } from './workbench.js';
import { prefs } from './prefs.js';
import { hooks } from './editor.js';

export const mysql = new MySQLServer();
java.mysql = mysql;
const id = (name) => '`' + name.replace(/`/g, '``') + '`';
const text = (v) => "'" + v.replace(/[\\']/g, '\\$&') + "'";

// ------------------------------------------------------------------ 開始と初期設定

/** MySQL を始める。まだ root のパスワードを決めていなければ、決めてもらう（インストーラーの設定画面にあたる） */
export function startMySQL() {
  if (starting) return starting;
  if (mysql.state === 'running') return Promise.resolve(true);
  return (starting = begin().finally(() => { starting = null; }));
}
/** 開始から root のパスワードが決まるまでの間。画面用の接続は、これが終わるのを待つ */
let starting = null;

async function begin() {
  try {
    await mysql.start();
  } catch (e) {
    toast('MySQL を起動できませんでした: ' + e.message, 'error');
    return false;
  }
  if (!mysql.persist) toast('MySQL は別のタブで使用中です。このタブのデータベースは、閉じると消えます', 'warning');
  await firstSetup();
  tree.expanded.add('server');
  refreshDatabases();
  return true;
}

let setup = null;
/** root のパスワードを決めてもらう。初めて開いたときは、サーバーの準備を待たずに先に尋ねる */
export function askSetup() {
  return (setup ??= formDialog({
    title: 'MySQL の初期設定', ok: '設定(E)', width: 540,
    header: { title: 'Accounts and Roles', message: 'root アカウントのパスワードを決めてください。JDBC や mysql コマンドで接続するときに使います' },
    fields: [{ name: 'password', label: 'MySQL Root Password:', type: 'password', autocomplete: 'new-password' }, { name: 'repeat', label: 'Repeat Password:', type: 'password', autocomplete: 'new-password' },
      { name: 'auto', label: 'ページを開いたときに MySQL を自動で始める', type: 'checkbox', value: prefs.get('autoStartMySQL') }],
    extra: h('p.note', {}, '研修の資料で決められたパスワードがあれば、それを使ってください。パスワードはこのブラウザーの中に、読める形で保存します。ほかのサービスで使っているものは入れないでください。「キャンセル」を押すと、パスワードなしのまま使えます。'),
    check: (x) => (!x.password ? 'パスワードを入力してください' : x.password !== x.repeat ? 'パスワードが一致しません' : null),
  }));
}

async function firstSetup() {
  let c;
  try { c = await MySQLClient.connect(mysql, { user: 'root', password: '' }); } catch { return; } // 設定ずみ
  if (prefs.get('dbPassword') === '' && !setup) { c.close(); return; } // パスワードなしを選んでいる
  if (!mysql.persist && prefs.get('dbPassword')) {
    // 2つ目のタブの、保存しない MySQL。1つ目のタブと同じパスワードにしておけば、JDBC のコードがそのまま動く
    await c.query(`ALTER USER 'root'@'localhost' IDENTIFIED BY ${text(prefs.get('dbPassword'))}`);
    c.close();
    return;
  }
  const v = await askSetup();
  setup = null;
  if (v) {
    prefs.set('autoStartMySQL', v.auto);
    await c.query(`ALTER USER 'root'@'localhost' IDENTIFIED BY ${text(v.password)}`);
  }
  prefs.set('dbPassword', v?.password ?? '');
  prefs.set('dbUser', 'root');
  c.close();
  await mysql.save();
}

let client = null;
/** 画面用の接続。パスワードが違えば尋ねる */
export async function connection() {
  if (client && !client.closed) return client;
  if ((starting || mysql.state !== 'running') && !await startMySQL()) throw new Error('MySQL が動いていません');
  let user = prefs.get('dbUser');
  let password = prefs.get('dbPassword') ?? '';
  for (;;) {
    try {
      client = await MySQLClient.connect(mysql, { user, password });
      prefs.set('dbUser', user);
      prefs.set('dbPassword', password);
      return client;
    } catch (e) {
      if (!(e instanceof MySQLError) || e.code !== 1045) throw e;
      const v = await formDialog({ title: 'データベースへの接続', header: { title: 'localhost:3306', message: e.message }, ok: '接続(C)', fields: [{ name: 'user', label: 'ユーザー名(U):', value: user }, { name: 'password', label: 'パスワード(P):', type: 'password', autofocus: true }] });
      if (!v) throw new Error('接続を取り消しました');
      ({ user, password } = v);
    }
  }
}

export async function resetMySQL() {
  if (!await confirmBox('MySQL の再インストール', 'MySQL をインストールし直した直後の状態に戻します。\n\nデータベース・テーブル・ユーザーはすべて消えます。Java のプロジェクトは消えません。', '再インストール', 'warning')) return;
  try {
    client = null;
    await mysql.reset();
    prefs.set('dbPassword', null);
    prefs.set('dbUser', 'root');
    await startMySQL();
    toast('MySQL を初期状態に戻しました');
  } catch (e) {
    alertBox('MySQL の再インストール', String(e.message), 'error');
  }
}

export async function stopMySQL() { client = null; await mysql.stop(); }

// ------------------------------------------------------------------ 「データベース」ビュー

const SYSTEM = new Set(['information_schema', 'mysql', 'performance_schema', 'sys']);
const tree = new Tree({
  label: 'データベース', expanded: new Set(['server']),
  onopen: (n) => { if (n.table) openTable(n); else if (n.id === 'server' && mysql.state !== 'running') startMySQL(); },
  onmenu: (n, x, y) => {
    const items = [];
    if (n?.table) items.push({ label: 'データを開く(D)', icon: 'result', run: () => openTable(n) }, { label: 'テーブルの定義を見る (DESC)', run: () => execute(`DESC ${id(n.schema)}.${id(n.table)}`) }, { label: 'CREATE 文を見る', run: () => execute(`SHOW CREATE TABLE ${id(n.schema)}.${id(n.table)}`) }, '-');
    if (n?.schema && !n.table) items.push({ label: 'このデータベースを使う (USE)', checked: n.schema === client?.database, run: async () => { await (await connection()).query(`USE ${id(n.schema)}`); refreshDatabases(); } }, '-');
    items.push({ label: '更新(F)', icon: 'refresh', run: refreshDatabases }, { label: 'mysql コマンドラインを開く', icon: 'terminal', run: () => hooks.commands.mysqlTerminal() }, '-',
      { label: 'MySQL の開始', icon: 'run', enabled: mysql.state !== 'running' && mysql.state !== 'starting', run: startMySQL }, { label: 'MySQL の停止', icon: 'stop', enabled: mysql.state === 'running', run: stopMySQL }, { label: 'MySQL の再インストール…', icon: 'delete', run: resetMySQL });
    showMenu(items, x, y);
  },
});
const rows = async (sql) => (await (await connection()).query(sql))[0].rows;

async function schemas() {
  const list = (await rows('SHOW DATABASES')).map((r) => r[0]).sort((a, b) => SYSTEM.has(a) - SYSTEM.has(b) || a.localeCompare(b));
  return list.map((s) => ({ id: 's:' + s, icon: 'schema', label: s, schema: s, class: SYSTEM.has(s) ? 'dim' : s === client?.database ? 'bold' : '', children: async () => {
    const t = await rows(`SHOW FULL TABLES FROM ${id(s)}`);
    if (!t.length) return [{ id: `s:${s}/-`, icon: 'info', label: 'テーブルはありません', class: 'dim' }];
    return t.map(([name, type]) => ({ id: `s:${s}/${name}`, icon: /VIEW/.test(type) ? 'view' : 'table', label: name, schema: s, table: name, openable: true, children: async () => (await rows(`SHOW COLUMNS FROM ${id(s)}.${id(name)}`)).map((c) => ({ id: `s:${s}/${name}/${c[0]}`, icon: c[3] === 'PRI' ? 'key' : 'column', label: c[0], extra: `${c[1]}${c[2] === 'NO' ? ' NOT NULL' : ''}${c[5] ? ' ' + c[5] : ''}` })) }));
  } }));
}

const LABEL = { stopped: '停止', starting: '起動中…', running: '実行中', stopping: '停止中…', error: 'エラー' };
export function refreshDatabases() {
  const on = mysql.state === 'running';
  tree.set([{ id: 'server', icon: on ? 'database' : 'databaseOff', label: `localhost:3306（${LABEL[mysql.state]}）`, extra: on ? prefs.get('dbUser') : mysql.message, title: mysql.message, children: on ? schemas : undefined }]);
}
mysql.addEventListener('change', () => { if (mysql.state !== 'running') { client = null; } refreshDatabases(); workbench.refresh('databases'); hooks.refresh?.(); });
mysql.addEventListener('save-error', (e) => toast('データベースをブラウザーに保存できませんでした: ' + e.message, 'error'));
refreshDatabases();

const tool = (name, title, run, enabled = true) => h('button.tool', { title, disabled: !enabled, onclick: run }, icon(name));
export const databasesView = { id: 'databases', title: 'データベース', icon: 'database', element: h('div.view', {}, tree.element), tools: () => [
  tool('run', 'MySQL の開始', startMySQL, mysql.state === 'stopped' || mysql.state === 'error'), tool('stop', 'MySQL の停止', stopMySQL, mysql.state === 'running'), tool('refresh', '更新', refreshDatabases, mysql.state === 'running'), tool('terminal', 'mysql コマンドライン', () => hooks.commands.mysqlTerminal())] };

const openTable = (n) => execute(`SELECT * FROM ${id(n.schema)}.${id(n.table)} LIMIT 1000`);

// ------------------------------------------------------------------ 「SQL 結果」ビュー

const list = h('div.sql-list', { role: 'listbox', 'aria-label': '実行した SQL' });
const detail = h('div.sql-detail');
const history = [];
let selected = null;
export const sqlResultView = { id: 'sqlresult', title: 'SQL 結果', icon: 'result', element: h('div.view.sql-view', {}, list, detail), tools: () => [tool('removeAll', 'すべて消去', () => { history.length = 0; selected = null; show(); }, history.length > 0)] };

function show() {
  list.replaceChildren(...history.map((r) => {
    const e = h('div.row', { role: 'option', 'aria-selected': String(r === selected) }, icon(r.error ? 'error' : r.pending ? 'info' : 'run'), h('span.name', {}, r.sql.replace(/\s+/g, ' ').slice(0, 120)), h('span.extra', {}, r.pending ? '実行中…' : `${r.seconds.toFixed(3)} 秒`));
    e.addEventListener('click', () => { selected = r; show(); });
    return e;
  }));
  if (!selected) { detail.replaceChildren(h('p.empty-note', {}, 'SQL ファイルを開いて「実行」すると、ここに結果が出ます。')); return; }
  const parts = [];
  if (selected.error) parts.push(h('pre.sql-error', {}, selected.error));
  for (const r of selected.results ?? []) {
    if (!r.columns) { parts.push(h('p.sql-ok', {}, `${r.affected} 行に影響しました${r.insertId ? `（最後の自動採番: ${r.insertId}）` : ''}${r.info ? '　' + r.info.replace(/^[^A-Za-z]+/, '') : ''}`)); continue; }
    const shown = r.rows.slice(0, 1000);
    parts.push(h('div.grid', {}, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}), r.columns.map((c) => h('th', {}, c.name)))),
      h('tbody', {}, shown.map((row, i) => h('tr', {}, h('th', {}, String(i + 1)), row.map((v, k) => h('td', { class: v === null ? 'null' : NUMERIC.has(r.columns[k].type) ? 'num' : '' }, v ?? 'NULL'))))))),
    h('p.sql-ok', {}, `${r.rows.length} 行${r.rows.length > shown.length ? `（先頭の ${shown.length} 行を表示）` : ''}`));
  }
  detail.replaceChildren(...parts);
}
show();

/** SQL（複数の文でもよい）を順に実行する。途中で失敗したら止める */
export async function execute(sql) {
  workbench.show('sqlresult');
  let c;
  try { c = await connection(); } catch (e) { toast(e.message, 'error'); return false; }
  const { list: statements, rest } = splitSql(sql);
  const all = [...statements.map((s) => s.sql), rest.trim()].filter((s) => s.replace(/--[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\//g, '').trim());
  let ok = true;
  for (const s of all) {
    const r = { sql: s, pending: true, seconds: 0 };
    history.unshift(r);
    if (history.length > 200) history.pop();
    selected = r;
    show();
    const t = performance.now();
    try { r.results = await c.query(s); } catch (e) { r.error = String(e); ok = false; }
    r.seconds = (performance.now() - t) / 1000;
    r.pending = false;
    // 1つの実行の中では、表のある結果を優先して見せる
    if (ok && !r.results.some((x) => x.columns) && all.length > 1) { const best = history.slice(0, all.length).find((x) => x.results?.some((y) => y.columns)); if (best && s === all[all.length - 1]) selected = best; }
    show();
    if (!ok) break;
  }
  if (/\b(create|drop|alter|use|rename|truncate)\b/i.test(sql)) refreshDatabases();
  workbench.refresh('sqlresult');
  return ok;
}
