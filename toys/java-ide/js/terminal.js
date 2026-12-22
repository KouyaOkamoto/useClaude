// 「ターミナル」ビュー。Windows のコマンドプロンプト風で、mysql コマンドが使える。
import { h, icon } from './ui.js';
import { mysql, startMySQL, stopMySQL, refreshDatabases } from './database.js';
import { MySQLClient, MySQLError, splitSql, formatResult } from './mysql-client.js';
import { workspace } from './workspace.js';
import { workbench } from './workbench.js';
import { splitArgs } from './launch.js';

const out = h('div.term-log');
const prompt = h('span.term-prompt');
const field = h('input.term-input', { 'aria-label': 'コマンド', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' });
const line = h('div.term-line', {}, prompt, field);
const root = h('div.view.terminal', {}, out, line);
export const terminalView = { id: 'terminal', title: 'ターミナル', icon: 'terminal', element: root, tools: () => [h('button.tool', { title: 'クリア', onclick: () => out.replaceChildren() }, icon('clear'))], shown: () => { root.scrollTop = root.scrollHeight; } };
root.addEventListener('mouseup', (e) => { if (e.button === 0 && getSelection().isCollapsed) field.focus({ preventScroll: true }); });

const ROOT = 'C:\\workspace';
let cwd = '';
let client = null; // mysql> のとき
let buffer = '';
let delimiter = ';';
let asking = null; // パスワードの入力待ち
let busy = false;
const queue = [];
const histories = { cmd: [], mysql: [] };
let at = -1;

const where = () => ROOT + (cwd ? '\\' + cwd.replace(/\//g, '\\') : '');
const ps = () => (asking ? asking.prompt : client ? (buffer.trim() ? openQuote(buffer) + '> ' : 'mysql> ') : where() + '>');
function openQuote(s) {
  let q = '';
  for (let i = 0; i < s.length; i++) {
    if (q === '/*') { if (s.startsWith('*/', i)) { q = ''; i++; } } else if (q) { if (s[i] === '\\' && q !== '`') i++; else if (s[i] === q) q = ''; } else if ("'\"`".includes(s[i])) q = s[i];
    else if (s.startsWith('/*', i)) q = '/*';
    else if (s[i] === '#' || /^--\s/.test(s.slice(i, i + 3))) { const e = s.indexOf('\n', i); if (e < 0) break; i = e; }
  }
  return ({ "'": "    '", '"': '    "', '`': '    `', '/*': '   /*' })[q] ?? '    -';
}

function print(text, kind) {
  if (!text) return;
  out.append(h('span', { class: kind }, text));
  while (out.childNodes.length > 3000) out.firstChild.remove();
  root.scrollTop = root.scrollHeight;
}
function ready() {
  prompt.textContent = busy && !asking ? '' : ps();
  field.type = asking?.secret ? 'password' : 'text';
  root.scrollTop = root.scrollHeight;
}
print('java-ide ターミナル。help でコマンドの一覧が出ます。\n\n');
ready();

field.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  const list = histories[client ? 'mysql' : 'cmd'];
  if (e.key === 'Enter') {
    e.preventDefault();
    queue.push(field.value);
    field.value = '';
    pump();
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    if (asking) return;
    at = Math.max(-1, Math.min(list.length - 1, at + (e.key === 'ArrowUp' ? 1 : -1)));
    field.value = at < 0 ? '' : list[at];
  } else if (e.key === 'c' && e.ctrlKey && field.selectionStart === field.selectionEnd && getSelection().isCollapsed) {
    e.preventDefault();
    if (busy) { cancel(); return; }
    print(ps() + (asking?.secret ? '' : field.value) + '^C\n');
    field.value = '';
    buffer = '';
    if (asking) { const a = asking; asking = null; a.resolve(null); }
    ready();
  } else if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); out.replaceChildren(); } else if (e.key === 'Tab' && !client && !asking) {
    e.preventDefault();
    const m = /(?:^|\s)([^\s]*)$/.exec(field.value);
    const hit = workspace.list(cwd).find((x) => x.name.toLowerCase().startsWith(m[1].toLowerCase()));
    if (hit && m[1]) field.value = field.value.slice(0, field.value.length - m[1].length) + hit.name;
  }
});
field.addEventListener('paste', (e) => {
  const text = e.clipboardData.getData('text').replace(/\r\n?/g, '\n');
  if (!text.includes('\n')) return;
  e.preventDefault();
  const lines = (field.value + text).split('\n');
  field.value = lines.pop();
  queue.push(...lines);
  pump();
});

async function pump() {
  if (busy && !asking) return;
  while (queue.length) {
    const text = queue.shift();
    print(ps() + (asking?.secret ? '' : text) + '\n');
    if (asking) { const a = asking; asking = null; prompt.textContent = ''; field.type = 'text'; a.resolve(text); return; }
    if (text.trim()) { const l = histories[client ? 'mysql' : 'cmd']; if (l[0] !== text) l.unshift(text); }
    at = -1;
    busy = true;
    ready();
    try { await (client ? sqlLine(text) : command(text)); } catch (e) { print(String(e instanceof MySQLError ? e : e.message ?? e) + '\n', 'err'); }
    busy = false;
    if (client?.closed) client = null;
    ready();
  }
}

const ask = (text, secret) => new Promise((resolve) => { asking = { prompt: text, secret, resolve }; ready(); if (queue.length) pump(); });

async function cancel() {
  if (!client) return;
  print('^C');
  // 本物の mysql と同じく、別の接続から KILL QUERY を送る
  try {
    const c = await MySQLClient.connect(mysql, client.login);
    await c.query(`KILL QUERY ${client.connectionId}`);
    c.close();
    print(' -- query aborted\n');
  } catch { /* もう終わっていた */ }
}

const resolvePath = (p) => {
  p = p.replace(/\\/g, '/').replace(/^C:\/workspace\/?/i, '/');
  const parts = p.startsWith('/') ? [] : cwd.split('/').filter(Boolean);
  for (const x of p.split('/')) { if (x === '..') parts.pop(); else if (x && x !== '.') parts.push(x); }
  return parts.join('/');
};

const HELP = `使えるコマンド:
  mysql -u ユーザー名 -p [データベース名]    MySQL に接続する
  mysql -u root -p [データベース名] < ファイル.sql   SQL ファイルを流し込む
  net start mysql / net stop mysql     MySQL の開始・停止
  dir (ls), cd, type (cat), cls, echo, help
Java のコンパイルと実行は、エディタの ▶（実行）から行ってください。
`;

async function command(text) {
  const [head, file] = splitRedirect(text.trim());
  const [name = '', ...args] = splitArgs(head);
  switch (name.toLowerCase().replace(/\.exe$/, '')) {
    case '': case 'rem': break;
    case 'help': case '?': print(HELP); break;
    case 'cls': case 'clear': out.replaceChildren(); break;
    case 'echo': print(head.replace(/^echo\s?/i, '') + '\n'); break;
    case 'cd': case 'chdir': {
      const a = args.filter((x) => !/^\/d$/i.test(x));
      if (!a.length) { print(where() + '\n'); break; }
      const p = resolvePath(a.join(' '));
      if (p && (!workspace.exists(p) || workspace.isFile(p))) print('指定されたパスが見つかりません。\n'); else cwd = p;
      break;
    }
    case 'dir': case 'ls': {
      const p = args[0] ? resolvePath(args[0]) : cwd;
      if (p && !workspace.exists(p)) { print('ファイルが見つかりません\n'); break; }
      print(` ${ROOT}${p ? '\\' + p.replace(/\//g, '\\') : ''} のディレクトリ\n\n`);
      const list = workspace.isFile(p) ? [{ name: p.split('/').pop(), path: p }] : workspace.list(p);
      for (const x of list) print((x.folder ? '    <DIR>          ' : new Blob([workspace.read(x.path)]).size.toLocaleString().padStart(18) + ' ') + x.name + '\n');
      print(`${String(list.filter((x) => !x.folder).length).padStart(16)} 個のファイル\n${String(list.filter((x) => x.folder).length).padStart(16)} 個のディレクトリ\n`);
      break;
    }
    case 'type': case 'cat': {
      const d = args[0] && workspace.read(resolvePath(args[0]));
      print(d === undefined || d === '' ? '指定されたファイルが見つかりません。\n' : typeof d === 'string' ? d.replace(/\n?$/, '\n') : '（テキストではないファイルです）\n');
      break;
    }
    case 'net': case 'sc':
      if (/^start$/i.test(args[0]) && /^mysql/i.test(args[1] ?? '')) {
        if (mysql.state === 'running') print('要求したサービスは既に開始されています。\n');
        else { print('MySQL サービスを開始します.\n'); print(await startMySQL() ? 'MySQL サービスは正常に開始されました。\n' : 'MySQL サービスを開始できませんでした。\n'); }
      } else if (/^stop$/i.test(args[0]) && /^mysql/i.test(args[1] ?? '')) {
        if (mysql.state !== 'running') print('MySQL サービスは開始されていません。\n');
        else { print('MySQL サービスを停止中です.\n'); await stopMySQL(); print('MySQL サービスは正常に停止されました。\n'); }
      } else print('使い方: net start mysql / net stop mysql\n');
      break;
    case 'mysql': await login(args, file); break;
    case 'mysqladmin': await admin(args); break;
    case 'java': case 'javac':
      if (/^-?-version$/.test(args[0] ?? '')) print(name === 'java' ? 'openjdk version "21" (CheerpJ)\n' : 'javac 21\n');
      else print('このターミナルからは実行できません。エディタの ▶（実行）を使ってください。\n');
      break;
    case 'exit': workbench.close('terminal'); break;
    default: print(`'${name}' は、内部コマンドまたは外部コマンド、\n操作可能なプログラムまたはバッチ ファイルとして認識されていません。\n`);
  }
}

function splitRedirect(s) {
  const m = /^(.*?)\s*<\s*("?)([^"]+)\2\s*$/.exec(s);
  return m ? [m[1], m[3]] : [s, null];
}

async function options(args) {
  const o = { user: 'root', password: '', database: '', given: false, host: 'localhost', port: '3306' };
  let need = false;
  const plain = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const value = (short) => (a.length > 2 && a.startsWith(short) ? a.slice(2) : args[++i] ?? '');
    let m;
    if (/^-u/.test(a)) o.user = value('-u');
    else if ((m = /^--user=(.*)/.exec(a))) o.user = m[1];
    else if (a === '-p' || a === '--password') need = true;
    else if ((m = /^(?:-p|--password=)(.*)/.exec(a))) { o.password = m[1]; o.given = true; } else if (/^-h/.test(a)) o.host = value('-h');
    else if ((m = /^--host=(.*)/.exec(a))) o.host = m[1];
    else if (/^-P/.test(a)) o.port = value('-P');
    else if ((m = /^--port=(.*)/.exec(a))) o.port = m[1];
    else if (/^-D/.test(a)) o.database = value('-D');
    else if (/^-e/.test(a)) o.execute = value('-e');
    else if ((m = /^--execute=(.*)/.exec(a))) o.execute = m[1];
    else if (/^(-V|--version)$/.test(a)) o.version = true;
    else if (!a.startsWith('-')) plain.push(a);
  }
  o.plain = plain;
  if (o.given) print('mysql: [Warning] Using a password on the command line interface can be insecure.\n');
  if (need) {
    const p = await ask('Enter password: ', true);
    if (p === null) return null;
    o.password = p;
  }
  return o;
}

async function open(o) {
  if (!/^(localhost|127\.0\.0\.1|::1|\.)$/i.test(o.host)) throw new MySQLError(2005, 'HY000', `Unknown MySQL server host '${o.host}' (11001)`);
  if (o.port !== '3306') throw new MySQLError(2003, 'HY000', `Can't connect to MySQL server on 'localhost:${o.port}' (10061)`);
  const loginAs = { user: o.user, password: o.password, database: o.database };
  const c = await MySQLClient.connect(mysql, loginAs);
  c.login = loginAs;
  return c;
}

async function login(args, file) {
  const o = await options(args);
  if (!o) return;
  if (o.version) { print('mysql  Ver 9.7.4 for WebAssembly on wasm32 (MySQL Community Server - GPL)\n'); return; }
  o.database ||= o.plain[0] ?? '';
  const c = await open(o);
  if (file !== null || o.execute) {
    const sql = file === null ? o.execute : workspace.read(resolvePath(file));
    try {
      if (typeof sql !== 'string') { print('指定されたファイルが見つかりません。\n'); return; }
      await script(c, sql, true);
    } finally { c.close(); refreshDatabases(); }
    return;
  }
  client = c;
  buffer = '';
  delimiter = ';';
  print(`Welcome to the MySQL monitor.  Commands end with ; or \\g.
Your MySQL connection id is ${c.connectionId}
Server version: ${c.serverVersion} MySQL Community Server - GPL

Copyright (c) 2000, 2026, Oracle and/or its affiliates.

Oracle is a registered trademark of Oracle Corporation and/or its
affiliates. Other names may be trademarks of their respective
owners.

Type 'help;' or '\\h' for help. Type '\\c' to clear the current input statement.

`);
}

async function admin(args) {
  const o = await options(args);
  if (!o) return;
  const c = await open(o);
  try {
    if (o.plain[0] === 'ping') print('mysqld is alive\n');
    else if (o.plain[0] === 'password') { await c.query(`ALTER USER USER() IDENTIFIED BY '${(o.plain[1] ?? '').replace(/[\\']/g, '\\$&')}'`); } else print('使えるのは ping と password だけです\n');
  } finally { c.close(); }
}

async function run(c, sql, end, batch = false) {
  const t = performance.now();
  try {
    const list = await c.query(sql);
    const s = (performance.now() - t) / 1000;
    for (const r of list) {
      if (batch) { if (r.columns) print([r.columns.map((x) => x.name), ...r.rows.map((row) => row.map((v) => v ?? 'NULL'))].map((x) => x.join('\t')).join('\n') + '\n'); continue; }
      if (/^\s*use\s/i.test(sql) && !r.columns) print('Database changed\n');
      else print(formatResult(r, s, end === 'G') + '\n');
    }
    if (/^\s*(create|drop|alter|rename|use)\b/i.test(sql)) refreshDatabases();
    return true;
  } catch (e) {
    print(String(e) + '\n', 'err');
    return false;
  }
}

async function script(c, text, batch) {
  const { list, rest } = splitSql(text.replace(/^\uFEFF/, ''));
  if (rest.trim()) list.push({ sql: rest.trim(), end: ';' });
  for (const s of list) if (!await run(c, s.sql, s.end, batch) && batch) return;
}

const SQL_HELP = `
List of all MySQL commands:
Note that all text commands must be first on line and end with ';'
?         (\\?) Synonym for \`help'.
clear     (\\c) Clear the current input statement.
delimiter (\\d) Set statement delimiter.
ego       (\\G) Send command to MySQL server, display result vertically.
exit      (\\q) Exit mysql. Same as quit.
go        (\\g) Send command to MySQL server.
help      (\\h) Display this help.
quit      (\\q) Quit mysql.
source    (\\.) Execute an SQL script file. Takes a file name as an argument.
status    (\\s) Get status information from the server.
system    (\\!) Execute a system shell command.
use       (\\u) Use another database. Takes database name as argument.

`;

async function sqlLine(text) {
  const t = text.trim();
  if (!buffer.trim() || /^\\[cqhs?]\s*;?$/.test(t)) {
    const m = /^(?:(quit|exit|help|\?|clear|status|system|source|delimiter|use)(?=[\s;]|$)|\\([qhcsu.d!?]))\s*(.*?)\s*;?$/i.exec(t);
    const name = m && (m[1]?.toLowerCase() ?? { q: 'quit', h: 'help', '?': 'help', c: 'clear', s: 'status', u: 'use', '.': 'source', d: 'delimiter', '!': 'system' }[m[2]]);
    switch (name) {
      case 'quit': case 'exit': client.close(); client = null; buffer = ''; print('Bye\n'); return;
      case 'help': case '?': print(SQL_HELP); return;
      case 'clear': buffer = ''; return;
      case 'delimiter': delimiter = /^(?:delimiter|\\d)\s+(\S+)/i.exec(t)?.[1] ?? ';'; return;
      case 'system': await command(m[3]); return;
      case 'use': if (!m[3]) { print('ERROR: \nUSE must be followed by a database name\n', 'err'); return; } await run(client, `USE ${m[3].startsWith('`') ? m[3] : '`' + m[3] + '`'}`); return;
      case 'source': {
        const sql = workspace.read(resolvePath(m[3].replace(/^["']|["']$/g, '')));
        if (typeof sql !== 'string') { print(`ERROR: \nFailed to open file '${m[3]}', error: 2\n`, 'err'); return; }
        await script(client, sql, false);
        return;
      }
      case 'status': {
        const [[u, v, id]] = (await client.query('SELECT CURRENT_USER(), VERSION(), CONNECTION_ID()'))[0].rows;
        print(`--------------\nmysql  Ver ${v} for WebAssembly on wasm32 (MySQL Community Server - GPL)\n\nConnection id:\t\t${id}\nCurrent database:\t${client.database}\nCurrent user:\t\t${u}\nServer version:\t\t${v} MySQL Community Server - GPL\nTCP port:\t\t3306\n--------------\n\n`);
        return;
      }
      default:
    }
  }
  buffer += (buffer ? '\n' : '') + text;
  const head = delimiter === ';' ? '' : `DELIMITER ${delimiter}\n`;
  const { list, rest } = splitSql(head + buffer);
  buffer = rest.trim() ? rest : '';
  for (const s of list) await run(client, s.sql, s.end);
}

/** 「mysql コマンドライン」: ターミナルを開いて、パスワードを尋ねるところまで進める */
export function openMySQLTerminal() {
  workbench.show('terminal');
  if (!client && !busy) { queue.push('mysql -u root -p'); pump(); }
  field.focus();
}
