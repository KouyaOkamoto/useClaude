// 右上の Claude ボタンのタブ。PC のフォルダーと連携して、PC の Claude Code にコードを書いてもらい、ここで動かす。
// コンパイルエラーとコンソールは .java-ide/ に書き出すので、Claude Code は自分で結果を読める。
import * as log from './log.js';
import { h, icon, fileIcon, dialog, confirmBox, alertBox, toast } from './ui.js';
import { workspace, baseName, parentOf } from './workspace.js';
import { workbench } from './workbench.js';
import { openFile, textEditors, currentText, hooks } from './editor.js';
import { builder } from './problems.js';
import { consolePages } from './console.js';
import { java } from './java.js';
import { prefs } from './prefs.js';
import { SAMPLES } from './samples.js';
import { folder, STATUS_DIR } from './folder.js';
import * as agent from './agent.js';

const time = (d) => d.toLocaleTimeString('ja-JP');
const button = (label, run, props = {}) => h('button', { ...props, onclick: async (e) => {
  const b = e.currentTarget;
  b.disabled = true;
  try { await run(); } catch (x) { console.error(x); alertBox('Claude Code 連携', '処理中に問題が起きました。', 'error', String(x?.message ?? x)); } finally { b.disabled = false; }
} }, label);

// ------------------------------------------------------------------ 差分

/** 行ごとの差分 [種類（' ' | '+' | '-'）, 行] */
export function diffLines(before, after) {
  const a = before === '' ? [] : before.split('\n');
  const b = after === '' ? [] : after.split('\n');
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const x = a.slice(s, a.length - e);
  const y = b.slice(s, b.length - e);
  const out = a.slice(0, s).map((l) => [' ', l]);
  if (x.length * y.length > 4e6) out.push(...x.map((l) => ['-', l]), ...y.map((l) => ['+', l]));
  else {
    const w = y.length + 1;
    const n = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) n[i * w + j] = x[i] === y[j] ? n[(i + 1) * w + j + 1] + 1 : Math.max(n[(i + 1) * w + j], n[i * w + j + 1]);
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { out.push([' ', x[i]]); i++; j++; } else if (j >= y.length || (i < x.length && n[(i + 1) * w + j] >= n[i * w + j + 1])) out.push(['-', x[i++]]);
      else out.push(['+', y[j++]]);
    }
  }
  return out.concat(a.slice(a.length - e).map((l) => [' ', l]));
}

const isText = (v) => v === undefined || typeof v === 'string';

function diffTable(before, after) {
  if (!isText(before) || !isText(after)) return h('p.note', {}, 'テキストではないため、差分を表示できません。');
  const rows = diffLines(before ?? '', after ?? '');
  const near = rows.map(() => false);
  rows.forEach(([k], i) => { if (k !== ' ') for (let j = Math.max(0, i - 3); j <= Math.min(rows.length - 1, i + 3); j++) near[j] = true; });
  if (!near.includes(true)) return h('p.note', {}, '違いはありません。');
  let l = 0;
  let r = 0;
  let gap = false;
  const out = [];
  rows.forEach(([k, text], i) => {
    if (k !== '+') l++;
    if (k !== '-') r++;
    if (!near[i]) { if (!gap) out.push(h('tr.gap', {}, h('td', { colspan: '4' }, '⋯'))); gap = true; return; }
    gap = false;
    out.push(h('tr', { class: { '+': 'added', '-': 'removed' }[k] ?? '' }, h('th', {}, k === '+' ? '' : String(l)), h('th', {}, k === '-' ? '' : String(r)), h('td.sign', {}, k), h('td', {}, text || ' ')));
  });
  return h('table.diff', {}, h('tbody', {}, out));
}

function showDiff(path, before, after, left, right) {
  const id = 'diff:' + path;
  const old = workbench.editors.find((e) => e.id === id);
  if (old) workbench.removeEditor(old);
  workbench.open({ id, title: `${baseName(path)}（差分）`, icon: fileIcon(path), dirty: false, element: h('div.diff-page', { tabindex: '0' },
    h('div.diff-head', {}, h('b', {}, path), h('span.removed', {}, `− ${left}`), h('span.added', {}, `＋ ${right}`), h('span.spacer'), workspace.isFile(path) && h('button', { onclick: () => openFile(path) }, 'ファイルを開く')), diffTable(before, after)) });
}

const count = (c) => {
  if (!isText(c.before) || !isText(c.after)) return [0, 0];
  const d = diffLines(c.before ?? '', c.after ?? '');
  return [d.filter(([k]) => k === '+').length, d.filter(([k]) => k === '-').length];
};

// ------------------------------------------------------------------ AI に読ませるもの

const problemLines = (projects) => projects.flatMap((p) => builder.problems.get(p) ?? []).map((p) => `${p.error ? 'エラー' : '警告'}  ${p.file}:${p.line}  ${p.message.trim().replace(/\s*\n\s*/g, ' / ')}`);
const tail = (text, n) => { const l = text.trimEnd().split('\n'); return (l.length > n ? `…（前の ${l.length - n} 行は省略）\n` : '') + l.slice(-n).join('\n'); };
const linked = () => workspace.projects().filter((p) => folder.includes(p + '/x'));
const relative = (line) => (folder.single ? line.replaceAll(folder.single + '/', '') : line);

let checking = 0;
let checked = null;
function writeLog() {
  const t = log.text();
  if (t) folder.writeStatus('log.txt', t);
}

function writeProblems() {
  const list = problemLines(linked());
  const why = java.state !== 'ready' ? '確認中（Java を準備しています）' : checking ? '確認中（少し待って、もう一度読むこと）' : !prefs.get('autoBuild') ? '「自動的にビルド」がオフのため、古いことがあります' : '完了';
  folder.writeStatus('problems.txt', `状態: ${why}\n確認した時刻: ${checked ? checked.toLocaleString('ja-JP') : 'まだ'}\n問題: ${list.length} 件\n\n${list.map(relative).join('\n')}\n`);
}

let version = '';
function writeConsole() {
  const pages = consolePages().slice(-4);
  const now = pages.map((p) => `${p.head.textContent}:${p.version}`).join('|');
  if (now === version) return;
  version = now;
  folder.writeStatus('console.txt', pages.length ? pages.map((p) => `===== ${p.running ? '<実行中> ' : ''}${p.head.textContent} =====\n${tail(p.text, 300)}\n`).join('\n') : 'まだ何も実行していません。\n');
}

const GUIDE = `# このフォルダーについて（AI エージェント向け）

ここは「ブラウザー Java IDE」と連携しているフォルダーです。
コードはこの PC にありますが、**Java・Tomcat・MySQL はブラウザーのタブの中だけで動いています**。
この PC には入っていないので、\`java\`・\`javac\`・\`mvn\`・\`mysql\` などのコマンドは使わないでください。

## 進め方

1. このフォルダーのファイルを直接編集する。1〜2 秒でブラウザーの IDE に反映され、自動でコンパイルされる
2. 数秒待ってから \`${STATUS_DIR}/problems.txt\` を読み、コンパイルエラーを確かめる。「状態: 完了」で、「確認した時刻」が編集より後なら最新
3. 動かして確かめる。許可されていれば、下の「自分で実行する」の方法で行う。許可されていなければ、利用者にブラウザーの ▶ で実行してもらい、\`${STATUS_DIR}/console.txt\`（標準出力・例外・Tomcat のログ）を読む

反映されないときは、ブラウザーのタブが開いているか、連携が続いているかを利用者に確かめてください。

## 環境

- Java 21、Tomcat 11（Jakarta EE。\`javax.servlet\` ではなく \`jakarta.servlet\`）、MySQL 9.7
- JDBC は \`jdbc:mysql://localhost:3306/データベース名\`。Connector/J は IDE に入っている
- Web アプリの URL は \`http://localhost:8080/プロジェクト名/\`。ブラウザーの IDE の中からだけ開ける
- フォルダー 1 つが 1 つのプロジェクト。構成は \`.classpath\` と \`.settings/\` に従う。ライブラリは、プロジェクトの一番上の \`pom.xml\` に書けば IDE が Maven Central からそろえる（書いた部品の名前と版が、Google の写しに送られる）。\`WEB-INF/lib\` に jar を置いてもよい。\`mvn\` と Gradle は使えない
- 使えないもの: 外のネットワークへの接続、非同期サーブレット
- \`bin\`・\`build/classes\`・\`target\` と \`${STATUS_DIR}\` は、IDE に反映されない

${agent.AGENT_GUIDE}`;

/** 説明の本体は .java-ide/README.md に置き、いつも新しくする */
const POINTER = `# このフォルダーについて

Java・Tomcat・MySQL はこの PC にはなく、連携しているブラウザーの IDE の中だけで動いています。
\`java\`・\`javac\`・\`mvn\`・\`mysql\` は使わず、作業の前に次の説明を読んでください。

@${STATUS_DIR}/README.md
`;
/** 説明をすべて書いていた、最初の版の CLAUDE.md */
const OLD_GUIDE = '942:5272367695459548';

async function writeGuide() {
  await folder.writeStatus('README.md', GUIDE);
  await folder.writeStatus('.gitignore', '*\n');
  await folder.writeStatus('ide.sh', agent.SCRIPT);
  await folder.createTop('CLAUDE.md', POINTER, OLD_GUIDE);
  const dir = await folder.statusDirectory();
  log.watchIn(dir);
  try { log.restore(await (await (await dir.getFileHandle('log.txt')).getFile()).text()); } catch { /* まだない */ }
  version = '';
  writeConsole();
  writeProblems();
}

/** フォルダーを読めない AI（ブラウザーのチャットなど）に貼るための文章 */
async function copyForChat() {
  const file = lastFile && workspace.isFile(lastFile) ? lastFile : null;
  const problems = problemLines(workspace.projects());
  const page = consolePages().at(-1);
  const code = file ? currentText(file) : null;
  const parts = ['Java 21・Tomcat 11（jakarta.servlet）・MySQL 9.7 の環境です。次の内容を見て、原因と直し方を教えてください。'];
  if (typeof code === 'string') parts.push(`## ${file}\n\n\`\`\`${file.split('.').pop()}\n${code}\n\`\`\``);
  if (problems.length) parts.push(`## コンパイルの問題\n\n${problems.slice(0, 50).join('\n')}`);
  if (page?.text.trim()) parts.push(`## コンソール（${page.title}）\n\n\`\`\`\n${tail(page.text, 100)}\n\`\`\``);
  await navigator.clipboard.writeText(parts.join('\n\n') + '\n');
  toast(`コピーしました（${[file && baseName(file), problems.length && `問題 ${problems.length} 件`, page && 'コンソール'].filter(Boolean).join('・') || '環境の説明だけ'}）`);
}
let lastFile = null;
workbench.addEventListener('editor', () => { if (workbench.active?.path) lastFile = workbench.active.path; });

// ------------------------------------------------------------------ 連携を始める

async function connect() {
  await hooks.saveAll();
  const plan = await folder.choose();
  if (!plan) return;
  const { single, incoming, shared, outgoing, different } = plan;
  const samples = new Set(Object.keys(SAMPLES));
  const onlySamples = outgoing.every((p) => samples.has(p)) && !incoming.length && !shared.length;
  const boxes = outgoing.map((p) => h('input', { type: 'checkbox', value: p, checked: onlySamples || !samples.has(p) }));
  const guide = h('input', { type: 'checkbox', checked: true });
  const side = (value, label, on) => h('label.check', {}, h('input', { type: 'radio', name: 'prefer', value, checked: on }), ' ', label);
  const prefer = h('div', {}, side('folder', 'フォルダーの内容を使う', true), side('ide', 'この IDE の内容を使う', false));
  const content = h('div.link-plan', {},
    single && h('p', {}, `このフォルダーを、プロジェクト「${single}」そのものとして扱います。`),
    incoming.length > 0 && h('p', {}, h('b', {}, 'IDE に取り込む: '), incoming.join('、')),
    shared.length > 0 && h('p', {}, h('b', {}, '両方にある: '), shared.join('、')),
    different.length > 0 && h('fieldset', {}, h('legend', {}, `内容が違うファイルが ${different.length} 個あります`), h('ul', {}, different.slice(0, 6).map((p) => h('li', {}, p)), different.length > 6 && h('li', {}, `ほか ${different.length - 6} 個`)), prefer, h('p.note', {}, '選ばなかったほうの内容は、上書きされて失われます。')),
    outgoing.length > 0 && h('fieldset', {}, h('legend', {}, 'フォルダーに書き出すプロジェクト'), outgoing.map((p, i) => h('label.check', {}, boxes[i], ' ', p))),
    h('label.check', {}, guide, ' CLAUDE.md を置く（この環境の説明。すでにあれば変更しません）'),
    h('p.note', {}, `これ以降、片方での編集・追加・削除が、もう片方にも反映されます。`));
  const v = await dialog({ title: 'フォルダーと連携', width: 540, header: { title: plan.handle.name, message: 'このフォルダーと、IDE のファイルをそろえます' }, content,
    buttons: [{ label: '連携する', primary: true, value: () => ({ projects: boxes.filter((b) => b.checked).map((b) => b.value), prefer: prefer.querySelector(':checked').value, guide: guide.checked }) }, { label: 'キャンセル', value: null }] });
  if (!v) return;
  await folder.link(plan, v);
  await writeGuide();
  if (v.guide) await folder.createTop('CLAUDE.md', POINTER);
  await folder.sync({ quiet: true });
  toast(`「${folder.name}」と連携しました`);
}

/** フォルダーの内容で、エディタの保存していない編集を捨てる */
async function take(path, side) {
  const e = textEditors().find((x) => x.path === path);
  if (side === 'folder') { if (e?.dirty) e.replace(e.saved ?? '', true); } else if (e?.dirty) await hooks.save(e);
  await folder.resolve(path, side);
}

async function revert(path) {
  const c = folder.changes.get(path);
  if (!await confirmBox('変更を元に戻す', `'${path}' を、連携で変更が届く前の内容に戻しますか？\n\nそのあとに IDE で編集した分も戻り、PC のフォルダーにも反映されます。`, '元に戻す', 'warning')) return;
  const e = textEditors().find((x) => x.path === path);
  if (e?.dirty) e.replace(e.saved ?? '', true);
  await folder.confirm(path);
  await workspace.write(path, c.before);
}

// ------------------------------------------------------------------ タブ

const page = h('div.claude', { tabindex: '-1' });
const tab = { id: 'claude', title: 'Claude Code 連携', icon: 'claude', element: page, dirty: false };
export const openClaude = () => { workbench.open(tab); render(); };

const step = (n, title, body) => h('li', {}, h('b', {}, title), h('span', {}, body));
const card = (title, ...body) => h('section', {}, h('h2', {}, title), ...body);
const picture = () => h('div.bridge', { role: 'img', 'aria-label': 'PC の Claude Code がフォルダーのコードを編集し、ブラウザーの IDE が実行する' },
  h('div', {}, icon('claude', 'big'), h('b', {}, 'PC の Claude Code'), h('span', {}, 'コードを書く')), h('i', {}, '⇄'), h('div', {}, icon('import', 'big'), h('b', {}, 'PC のフォルダー'), h('span', {}, 'コードを置く')), h('i', {}, '⇄'),
  h('div', {}, icon('servers', 'big'), h('b', {}, 'この IDE'), h('span', {}, 'Java・Tomcat・MySQL')));

function intro() {
  const main = !folder.supported ? h('p.warn', {}, 'このブラウザーはフォルダーとの連携に対応していません。PC の Chrome か Edge で開いてください。')
    : !workspace.persistent ? h('p.warn', {}, 'このウィンドウではファイルを保存できないため、連携できません。シークレットではない、通常のウィンドウで開いてください。')
      : button('フォルダーを選んで連携…', connect, { class: 'main' });
  return [h('div.start', {}, main), picture(),
    card('はじめかた', h('ol.steps', {}, step(1, 'フォルダーを選んで連携する', '空のフォルダーを作って選ぶのがおすすめです。ブラウザーに「変更を保存しますか」と聞かれたら許可します。'),
      step(2, '同じフォルダーを Claude Code で開く', 'VS Code の拡張機能、デスクトップアプリ（ローカル）、ターミナルのどれでも使えます。ログインは、いつもの Claude Code のままです。'),
      step(3, 'Claude に頼み、ここで ▶ を押す', '変更は自動で届きます。エラーや実行結果は、Claude が自分で読みに行けます。'))),
    chat()];
}
const chat = () => card('ブラウザーのチャットに聞くとき', h('p', {}, 'claude.ai のチャットなど、フォルダーを読めない AI には、開いているファイル・エラー・コンソールをまとめて貼れます。'), button('まとめてコピー', copyForChat));

const CODES = { 0: '成功', 1: '失敗', 2: '使い方の間違い', 124: '時間切れ', 125: '古い依頼', 126: '許可なし' };
function permission() {
  const box = h('input', { type: 'checkbox', checked: folder.agent, onchange: async () => {
    if (box.checked && !await confirmBox('Claude からの実行', 'Claude Code が、この IDE の中でプログラム・SQL・Web アプリを実行できるようにしますか？\n\n「実行 → 結果を見る → 直す」を Claude が自分で繰り返せるようになります。動くのはこのタブの中だけですが、データベースと、連携しているフォルダーの中身は書き換えられます。\n\nこのフォルダーに書き込めるほかのプログラムも、同じことを頼めるようになります。', '許可する')) { box.checked = false; return; }
    await folder.allowAgent(box.checked);
  } });
  return card('Claude からの実行', h('label.check', {}, box, ' Claude からの実行を許可する'),
    h('p.dim', {}, folder.agent ? 'Claude Code は、プログラム・SQL・Web アプリを自分で動かして確かめられます。止めたいときは、チェックを外してください。' : 'オンにすると、Claude Code が自分で実行して、結果を見ながら直せるようになります。'),
    agent.history.map((r) => h('div.row', {}, icon(r.code === null ? 'info' : r.code || r.status >= 500 ? 'error' : r.status >= 400 ? 'warning' : 'run'), h('span.path.command', { title: r.args.join(' ') }, r.args.join(' ').replace(/\s+/g, ' ').slice(0, 160) || 'help'), h('span.dim', {}, r.code === null ? '実行中…' : r.status ? `HTTP ${r.status}` : CODES[r.code] ?? `終了コード ${r.code}`), h('span.dim', {}, time(r.time)))));
}

function live() {
  const list = [...folder.changes].sort((a, b) => b[1].time - a[1].time);
  const left = [...folder.excluded];
  return [
    folder.problem && h('p.warn', {}, `そろえられませんでした: ${folder.problem}`),
    [...folder.missing].map((p) => h('div.warn', {}, h('p', {}, `プロジェクト「${p}」が、フォルダーからなくなりました。`), button('フォルダーに書き戻す', () => folder.resolveMissing(p, false)), button('IDE からも削除', () => folder.resolveMissing(p, true)))),
    folder.conflicts.size > 0 && card('両方で変更されたファイル', h('p', {}, '上書きせずに止めています。どちらを残すか選んでください。'), [...folder.conflicts].map((p) => h('div.row', {}, icon(fileIcon(p)), h('span.path', {}, p),
      button('差分', async () => showDiff(p, currentText(p), await folder.peek(p), 'この IDE', 'フォルダー')), button('フォルダーを使う', () => take(p, 'folder')), button('IDE を使う', () => take(p, 'ide'))))),
    folder.failed.size > 0 && card('フォルダーに書けなかったファイル', [...folder.failed].map(([p, f]) => h('div.row', {}, icon('error'), h('span.path', {}, p), h('span.dim', {}, f.message)))),
    card('フォルダーから届いた変更', list.length ? [list.map(([p, c]) => {
      const [plus, minus] = count(c);
      return h('div.row', { 'data-path': p }, icon(fileIcon(p)), h('button.path', { title: '差分を表示', onclick: () => showDiff(p, c.before, c.after, '変更の前', '変更の後') }, p), h('span.kind', {}, c.before === undefined ? '追加' : c.after === undefined ? '削除' : '変更'),
        h('span.added', {}, `+${plus}`), h('span.removed', {}, `−${minus}`), h('span.dim', {}, time(c.time)), button('元に戻す', () => revert(p)));
    }), h('div.actions', {}, button('すべて確認済みにする', () => folder.confirm()))] : h('p.dim', {}, 'まだありません。Claude Code がファイルを変更すると、ここに並びます。')),
    permission(),
    card('Claude Code の使い方', h('p', {}, `「${folder.name}」を Claude Code で開いて頼んでください。頼み方の例:`),
      (folder.agent ? ['一覧画面に検索機能を付けて。動かして確認したら、できた画面を開いて見せて', '主なクラスに JUnit のテストを書いて。全部通るまで直して'] : ['一覧画面に検索機能を付けて。終わったらコンパイルエラーがないか確認して', '実行したら例外が出ました。console.txt を見て直して']).map((t) => h('div.row', {}, h('span.path', {}, t), button('コピー', async () => { await navigator.clipboard.writeText(t); toast('コピーしました'); }))),
      h('p.dim', {}, `環境の説明は ${STATUS_DIR}/README.md、エラーは ${STATUS_DIR}/problems.txt、コンソールは ${STATUS_DIR}/console.txt に書き出しています。自分の CLAUDE.md を使っているときは、「${STATUS_DIR}/README.md を読むこと」と書き足してください。`)),
    left.length > 0 && card('連携していないプロジェクト', left.map((p) => h('div.row', {}, icon('project'), h('span.path', {}, p), button('連携に加える', () => folder.include(p))))),
    chat(),
  ];
}

const clock = h('span.dim');
const tick = () => { clock.textContent = folder.synced ? `最後にそろえた時刻 ${time(folder.synced)}` : ''; };
function render() {
  if (!page.isConnected && !workbench.editors.includes(tab)) return;
  const at = page.scrollTop;
  const s = folder.state;
  const unlink = button('連携を解除', async () => { if (await confirmBox('連携を解除', 'フォルダーとの連携をやめますか？\n\nファイルは、フォルダーにも IDE にもそのまま残ります。', '解除')) await folder.unlink(); });
  tick();
  page.replaceChildren(h('div.claude-in', {}, h('header', {}, icon('claude', 'big'), h('div', {}, h('h1', {}, 'Claude Code 連携'), h('p.dim', {}, 'コードは PC に、Java・Tomcat・MySQL はこのタブに。'))),
    ...(s === 'none' ? intro() : [
      h('div.linked', { 'data-state': s }, h('span.lamp'), h('b', {}, folder.name), h('span', {}, { linked: '連携中', locked: '許可待ち', lost: 'フォルダーが見つかりません' }[s]), s === 'linked' && clock, h('span.spacer'), s === 'linked' && button('今すぐそろえる', () => folder.sync()), unlink),
      ...(s === 'linked' ? live() : [h('div.warn', {}, h('p', {}, s === 'locked' ? 'ブラウザーを開き直したので、フォルダーを使う許可がもう一度必要です。「アクセスするたびに許可」を選ぶと、次からは聞かれません。' : 'フォルダーが移動したか、削除されました。元の場所に戻して再開するか、解除して選び直してください。'), button('連携を再開', async () => { if (await folder.resume()) { await writeGuide(); agent.restarted(); } }, { class: 'main' }))]),
    ].flat(Infinity).filter(Boolean)),
    h('p.fine', {}, 'このページは、フォルダーの中身をどこにも送りません。Claude にログインせず、Claude Code の会話も扱いません。Anthropic とは関係のない、非公式のページです。')));
  page.scrollTop = at;
}

/** 右上のボタンに出す目印 */
export const claudeBadge = () => (folder.state === 'none' ? '' : folder.state !== 'linked' || folder.problem || folder.conflicts.size || folder.missing.size || folder.failed.size ? 'attention' : folder.changes.size ? 'changed' : 'linked');

export async function initClaude() {
  folder.dirty = (path) => Boolean(textEditors().find((e) => e.path === path)?.dirty);
  folder.addEventListener('change', () => { if (folder.state !== 'linked') log.watchIn(null); render(); hooks.refresh(); });
  folder.addEventListener('tick', () => { tick(); writeConsole(); writeLog(); agent.serve(); });
  agent.events.addEventListener('change', render);
  folder.addEventListener('attention', () => { openClaude(); toast('フォルダーと IDE の両方で変わったものがあります', 'warning'); });
  folder.addEventListener('pulled', async ({ paths }) => {
    // 消えたファイルのエディタを閉じる
    for (const e of [...workbench.editors]) if (e.path && paths.includes(e.path) && !workspace.isFile(e.path)) workbench.removeEditor(e);
    const projects = [...new Set(paths.filter((p) => /\.(java|jar)$|\.classpath$/.test(p)).map((p) => p.split('/')[0]))];
    if (!projects.length || java.state !== 'ready' || !prefs.get('autoBuild')) return;
    checking++;
    writeProblems();
    try { for (const p of projects) await builder.build(p); checked = new Date(); } catch (e) { console.warn(e); } finally { checking--; }
    writeProblems();
  });
  builder.addEventListener('change', () => { if (!checking) { checked = new Date(); writeProblems(); } });
  java.addEventListener('change', writeProblems);
  await folder.restore();
  if (folder.state === 'linked') { await writeGuide(); agent.restarted(); }
  if (folder.state === 'locked') openClaude();
}
