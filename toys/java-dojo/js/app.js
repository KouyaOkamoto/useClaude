// Java 道場: 画面（コース選択 → 単元と問題の一覧 → 問題）。URL のハッシュで切り替える。
//   #/                コース選択
//   #/normal          コース（単元と問題の一覧）
//   #/normal/n1-01    問題
import { java } from './java.js';
import { store } from './store.js';
import { createEditor } from './editor.js';
import { db } from './db.js';
import { TYPE_NAMES, errorInfo } from './pg.js';
import {
  TYPES, text, buildJob, bundle, checkRules, checkPrediction, verdict, forbidden, fileNameFor,
  mainClassOf, testIndexOfHarnessLine, HARNESS_CLASS, hintLabel, timeLimits, checkCompileAnswers,
  loadLib, attachLib, visibleLibFiles, buildPanelJob, sampleRequests, parseHeaderLines, checkHttpAnswers,
  requestLine, fixDiagnosticCol, prepareProblem, usesDb, judgeSql, checkSqlAnswers,
} from './judge-core.js';

const app = document.getElementById('app');
const dataUrl = (path) => new URL('../data/' + path, import.meta.url);

// ---------------------------------------------------------------- 小道具

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** 問題文用の小さい Markdown（段落・箇条書き・コードブロック・`code`・**強調**） */
function md(src) {
  const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  const lines = text(src).split('\n');
  let html = '';
  let para = [];
  let list = [];
  const flush = () => {
    if (para.length) html += `<p>${inline(para.join(' '))}</p>`;
    if (list.length) html += `<ul>${list.map((l) => `<li>${inline(l)}</li>`).join('')}</ul>`;
    para = [];
    list = [];
  };
  const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*\|/.test(l) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? '')) {
      // 表（| 見出し | … | の次の行が |---|---|）
      flush();
      const head = cells(l);
      const rows = [];
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
      i--;
      html += '<table class="md-table"><thead><tr>' + head.map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>'
        + rows.map((r) => '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
    } else if (l.startsWith('```')) {
      flush();
      const code = [];
      while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i]);
      html += `<pre class="block">${esc(code.join('\n'))}</pre>`;
    } else if (/^\s*-\s+/.test(l)) {
      if (para.length) { html += `<p>${inline(para.join(' '))}</p>`; para = []; }
      list.push(l.replace(/^\s*-\s+/, ''));
    } else if (!l.trim()) {
      flush();
    } else {
      if (list.length) flush();
      para.push(l);
    }
  }
  flush();
  return html;
}

function fmtTime(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

let toastTimer;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

const cache = new Map();
async function getJson(path) {
  if (!cache.has(path)) {
    cache.set(path, fetch(dataUrl(path)).then((r) => {
      if (!r.ok) throw new Error(`${path} を読み込めませんでした（${r.status}）`);
      return r.json();
    }).catch((e) => { cache.delete(path); throw e; }));
  }
  return cache.get(path);
}

const textCache = new Map();
async function getText(path) {
  if (!textCache.has(path)) {
    textCache.set(path, fetch(dataUrl(path)).then((r) => {
      if (!r.ok) throw new Error(`${path} を読み込めませんでした（${r.status}）`);
      return r.text();
    }).catch((e) => { textCache.delete(path); throw e; }));
  }
  return textCache.get(path);
}

async function loadCourse(id) {
  const { courses } = await getJson('courses.json');
  const course = courses.find((c) => c.id === id);
  if (!course || course.status !== 'open') return null;
  const index = await getJson(course.index);
  const dir = course.index.replace(/[^/]*$/, '');
  // Web コースなどは、学習用ライブラリ（ユーザーのコードと一緒にコンパイルするファイル）を問題に付ける
  const lib = index.lib ? await loadLib(getJson, getText, dir + index.lib) : null;
  const levels = await Promise.all(index.levels.map(async (lv) => ({
    ...lv,
    problems: lv.file ? (await getJson(dir + lv.file)).problems.map((p) => prepareProblem(p, index, lib)) : [],
  })));
  return { ...course, ...index, levels };
}

/** 単元の呼び名（ノーマルは Lv1、Web は W1） */
const levelLabel = (course, lv) => `${course.levelPrefix ?? 'Lv'}${lv.level}`;

function typeBadge(type) {
  return h('span', { class: `badge type-${type}`, title: TYPES[type]?.desc }, TYPES[type]?.label ?? type);
}

function statusMark(id) {
  const p = store.progress(id);
  if (p.clearedAiFree) return h('span', { class: 'mark ai', title: 'AI断ちでクリア' }, '⚡ ' + fmtTime(p.bestMs ?? 0));
  if (p.cleared) return h('span', { class: 'mark ok', title: 'クリア' }, '✓ クリア');
  if (store.draft(id) != null || p.attempts) return h('span', { class: 'mark wip' }, '挑戦中');
  return h('span', { class: 'mark' }, '未挑戦');
}

// ---------------------------------------------------------------- AI断ちモード（ヘッダーのスイッチ）

const aiToggle = document.getElementById('ai-free');
const aiListeners = new Set();
aiToggle.checked = store.aiFree;
document.body.classList.toggle('ai-free', store.aiFree);
aiToggle.addEventListener('change', () => {
  store.setAiFree(aiToggle.checked);
  document.body.classList.toggle('ai-free', aiToggle.checked);
  toast(aiToggle.checked ? 'AI断ち ON: 補完なし・貼り付け禁止・タイム計測' : 'AI断ち OFF');
  for (const fn of aiListeners) fn(aiToggle.checked);
});

// ---------------------------------------------------------------- 画面: コース選択

async function renderHome() {
  document.title = 'Java 道場';
  const { courses } = await getJson('courses.json');
  const loaded = await Promise.all(courses.map((c) => (c.status === 'open' ? loadCourse(c.id).catch(() => null) : null)));
  const stats = loaded.map((c) => {
    const all = c ? c.levels.flatMap((l) => l.problems) : [];
    return { total: all.length, cleared: all.filter((p) => store.progress(p.id).cleared).length };
  });

  app.replaceChildren(
    h('section', { class: 'intro' },
      h('h1', {}, 'Java 道場'),
      h('p', { class: 'lead' }, '補完も AI もない場所で、Java を手で書くリハビリ。ブラウザの中で本物の javac がコンパイルし、隠しテストで自動判定します。'),
      h('p', { class: 'lead small' }, '右上の「AI断ち」を ON にすると、補完が消え、貼り付けができなくなり、タイムを計ります。'),
    ),
    h('ul', { class: 'cards' }, courses.map((c, i) => {
      const open = c.status === 'open';
      const { total, cleared } = stats[i];
      const inner = [
        h('div', { class: 'card-head' }, h('span', { class: 'card-title' }, c.title), open ? null : h('span', { class: 'badge soon' }, '準備中')),
        h('div', { class: 'card-sub' }, c.subtitle),
        h('p', { class: 'card-desc' }, c.description),
        open && total ? h('div', { class: 'progress' },
          h('div', { class: 'bar' }, h('span', { style: `width:${(cleared / total) * 100}%` })),
          h('span', {}, `${cleared} / ${total} 問クリア`)) : null,
      ];
      return h('li', {}, open ? h('a', { class: 'card', href: `#/${c.id}` }, inner) : h('div', { class: 'card disabled', 'aria-disabled': 'true' }, inner));
    })),
  );
}

// ---------------------------------------------------------------- 画面: コース（単元と問題）

async function renderCourse(courseId) {
  const course = await loadCourse(courseId);
  if (!course) return renderNotFound();
  document.title = `${course.title} | Java 道場`;
  java.start().catch(() => {}); // 問題を選ぶ間に Java を読み込んでおく

  app.replaceChildren(
    h('nav', { class: 'crumbs' }, h('a', { href: '#/' }, 'コース選択'), ' / ', course.title),
    h('h1', {}, course.title),
    engineBanner(),
    ...course.levels.map((lv) => {
      const done = lv.problems.filter((p) => store.progress(p.id).cleared).length;
      const aiDone = lv.problems.filter((p) => store.progress(p.id).clearedAiFree).length;
      const planned = !lv.file;
      const total = lv.problems.length;
      return h('section', { class: 'level' + (planned ? ' planned' : '') + (total && done === total ? ' complete' : '') },
        h('div', { class: 'level-head' },
          h('h2', {}, `${levelLabel(course, lv)} ${lv.title}`),
          planned ? h('span', { class: 'badge soon' }, '準備中') : h('div', { class: 'level-progress', title: `クリア ${done} 問 / 全 ${total} 問（うち AI断ちでクリア ${aiDone} 問）` },
            h('div', { class: 'bar' }, h('span', { style: `width:${total ? (done / total) * 100 : 0}%` })),
            h('span', { class: 'level-count' }, `${done} / ${total}`, done === total && total ? ' ✓' : ''),
            aiDone ? h('span', { class: 'level-ai' }, `⚡${aiDone}`) : null)),
        h('p', { class: 'level-summary' }, lv.summary),
        planned ? null : h('ol', { class: 'problems' }, lv.problems.map((p) => h('li', {},
          h('a', { href: `#/${courseId}/${p.id}` },
            h('span', { class: 'pid' }, p.id),
            typeBadge(p.type),
            h('span', { class: 'ptitle' }, p.title),
            statusMark(p.id))))),
      );
    }),
  );
}

// Java の読み込み状況の表示（コース画面と問題画面）
function engineBanner() {
  const el = h('div', { class: 'engine', role: 'status', 'aria-live': 'polite' });
  let timer;
  const draw = () => {
    el.dataset.state = java.state;
    if (java.state === 'loading') {
      const sec = ((performance.now() - java.startedAt) / 1000).toFixed(0);
      el.replaceChildren(h('span', { class: 'spinner' }), `${java.message}（${sec} 秒）`);
    } else if (java.state === 'error') {
      el.replaceChildren('⚠ Java を読み込めませんでした: ' + java.message + ' ', h('button', { class: 'link', onclick: () => location.reload() }, '再読み込み'));
    } else if (java.state === 'ready') {
      el.replaceChildren('● Java 21 ' + java.message);
    } else {
      el.replaceChildren('Java はまだ読み込んでいません');
    }
  };
  const off = java.onChange(draw);
  timer = setInterval(() => { if (!el.isConnected) { clearInterval(timer); off(); } else if (java.state === 'loading') draw(); }, 1000);
  draw();
  return el;
}

function dbBanner() {
  const el = h('div', { class: 'engine db-engine', role: 'status', 'aria-live': 'polite' });
  const draw = () => {
    el.dataset.state = db.state;
    if (db.state === 'loading') el.replaceChildren(h('span', { class: 'spinner' }), db.message);
    else if (db.state === 'error') el.replaceChildren('⚠ ' + db.message + ' ', h('button', { class: 'link', onclick: () => location.reload() }, '再読み込み'));
    else if (db.state === 'ready') el.replaceChildren('● ' + db.message);
    else el.replaceChildren('PostgreSQL はまだ読み込んでいません');
  };
  const off = db.onChange(() => { if (!el.isConnected) off(); else draw(); });
  draw();
  return el;
}

// ---------------------------------------------------------------- 画面: 問題

let current = null; // 開いている問題画面の後片付け用

async function renderProblem(courseId, problemId) {
  const course = await loadCourse(courseId);
  const level = course?.levels.find((l) => l.problems.some((p) => p.id === problemId));
  const problem = level?.problems.find((p) => p.id === problemId);
  if (!problem) return renderNotFound();
  document.title = `${problem.title} | Java 道場`;
  const runnable = TYPES[problem.type]?.runnable;
  if (runnable) java.start().catch(() => {});
  // DB コース: 問題を開いたら DB を初期データにする（PGlite の読み込みも始まる）
  const isDb = usesDb(problem);
  const isSql = problem.type === 'sql';
  const isSqlPredict = problem.type === 'sqlPredict';
  const editable = runnable || isSql;
  const dbReady = isDb ? db.reset(text(problem.setup)).catch((e) => { console.error(e); }) : null;

  const list = level.problems;
  const idx = list.indexOf(problem);
  const nextProblem = list[idx + 1] ?? course.levels[course.levels.indexOf(level) + 1]?.problems[0];

  // --- 状態
  const state = {
    hintsShown: 0,
    cleared: !!store.progress(problem.id).cleared,
    timerStart: performance.now(),
    timerStopped: null,
    busy: false,
  };
  let sqlConsole = null; // DB コースの SQL コンソール（下で作る）

  // --- 左: 問題文
  const hintList = h('ol', { class: 'hints' });
  const hintBtn = h('button', { class: 'ghost', onclick: () => showHint() });
  const hints = problem.hints ?? [];
  const showHint = () => {
    if (state.hintsShown >= hints.length) return;
    const i = state.hintsShown;
    hintList.append(h('li', {}, h('span', { class: 'hint-step' }, `${i + 1}. ${hintLabel(i)}`), h('div', { class: 'md', html: md(hints[i]) })));
    state.hintsShown++;
    updateHintBtn();
  };
  const updateHintBtn = () => {
    const i = state.hintsShown;
    hintBtn.textContent = i >= hints.length ? 'ヒントはここまで' : `ヒント ${i + 1}（${hintLabel(i)}）を見る`;
    hintBtn.disabled = i >= hints.length;
  };
  updateHintBtn();

  const answerBox = h('div', { class: 'after-clear' });
  const drawAnswer = () => {
    answerBox.replaceChildren();
    if (!state.cleared && !state.revealed) {
      if (problem.explanation) answerBox.append(h('p', { class: 'muted small' }, '解説と模範解答は、クリアすると表示されます。'));
      return;
    }
    sqlConsole?.unlock(); // 予測の問題: 答え合わせのあとはコンソールで SQL を投げられる
    if (problem.explanation) answerBox.append(h('h3', {}, '解説（要点）'), h('div', { class: 'md explanation', html: md(problem.explanation) }));
    if (problem.solution) {
      answerBox.append(h('details', {}, h('summary', {}, '模範解答を見る'), h('pre', { class: 'block code' }, text(problem.solution))));
    }
  };

  const rulesBox = problem.rules?.length ? h('div', { class: 'rules' }, h('h3', {}, '書き方の決まり'),
    h('ul', {}, problem.rules.map((r) => h('li', {}, r.message)))) : null;

  const libFiles = visibleLibFiles(problem);
  const libBox = libFiles.length ? h('details', { class: 'lib-viewer' },
    h('summary', {}, `学習用ライブラリ（${libFiles.length} ファイル）`),
    h('p', { class: 'muted small' }, 'あなたのコードと一緒にコンパイルされます。クラス名をそのまま使えます（import は不要）。'),
    libFiles.map(([name, src]) => h('details', { class: 'lib-file' }, h('summary', {}, name), h('pre', { class: 'block code' }, src)))) : null;

  const left = h('section', { class: 'pane statement' },
    h('nav', { class: 'crumbs' }, h('a', { href: '#/' }, 'コース選択'), ' / ', h('a', { href: `#/${courseId}` }, course.title), ' / ', levelLabel(course, level)),
    h('div', { class: 'title-row' }, h('span', { class: 'pid' }, problem.id), typeBadge(problem.type)),
    h('h1', {}, problem.title),
    h('div', { class: 'md', html: md(problem.statement) }),
    rulesBox,
    libBox,
    hints.length ? h('div', { class: 'hint-box' }, h('h3', {}, 'ヒント'), hintList, hintBtn) : null,
    answerBox,
    h('div', { class: 'nav-row' },
      h('a', { class: 'ghost button', href: `#/${courseId}` }, '← 一覧へ'),
      nextProblem ? h('a', { class: 'ghost button', href: `#/${courseId}/${nextProblem.id}` }, `次の問題: ${nextProblem.title} →`) : null),
  );
  drawAnswer();

  // --- 右: エディタと結果
  const timerEl = h('span', { class: 'timer', title: 'AI断ちモードのタイム' });
  const bestEl = h('span', { class: 'best' });
  const drawBest = () => {
    const b = store.progress(problem.id).bestMs;
    bestEl.textContent = b != null ? `自己ベスト ${fmtTime(b)}` : '自己ベストなし';
  };
  drawBest();
  const timerBox = h('div', { class: 'timer-box' }, '⏱ ', timerEl, bestEl);

  const editorHost = h('div', { class: 'editor' });
  const hasPanel = runnable && problem.app != null;
  const resultTabs = makeTabs(hasPanel, isDb);
  const doJudge = () => (isSql ? judgeSqlProblem() : runnable ? judge() : checkAnswer());
  const judgeBtn = h('button', { class: 'primary', onclick: doJudge });
  const mainBtn = h('button', { class: 'ghost', onclick: () => (isSql ? runSqlInConsole() : runMain()), hidden: true }, isSql ? 'SQL を実行（コンソール）' : 'main を実行');
  const resetBtn = h('button', { class: 'ghost', onclick: () => resetCode() }, editable ? '初期コードに戻す' : '答えを消す');

  const isCompile = problem.type === 'compile';
  // エディタを出さない形式（コンパイル可否予測と、各問に SQL を書いた SQL結果予測）
  const noEditor = isCompile || (isSqlPredict && problem.starter == null);
  const starter = text(problem.starter);
  const draft = editable ? store.draft(problem.id) : null;
  let saveTimer;
  const editor = noEditor ? null : createEditor(editorHost, {
    doc: draft ?? starter,
    readOnly: !editable,
    language: isSql || isSqlPredict ? 'sql' : 'java',
    aiFree: store.aiFree,
    onBlocked: () => toast('AI断ちモード中は貼り付けできません。手で書きましょう'),
    onRun: doJudge,
    onChange: (code) => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => store.setDraft(problem.id, code), 400);
      if (!isSql) mainBtn.hidden = !mainClassOf(code);
    },
  });
  mainBtn.hidden = isSql ? false : !runnable || !mainClassOf(editor?.code ?? '');

  // コンパイル可否予測の設問
  const compile = isCompile ? makeCompileQuestions(problem) : null;
  // HTTP予測の設問
  const isHttpPredict = problem.type === 'httpPredict';
  const httpQ = isHttpPredict ? makeHttpQuestions(problem) : null;
  // SQL結果予測の設問
  const sqlQ = isSqlPredict ? makeSqlQuestions(problem) : null;

  // 出力予測の回答欄
  let answerInput = null;
  if (problem.type === 'predict') {
    answerInput = h('textarea', {
      class: 'answer', rows: Math.max(4, text(problem.answer).split('\n').length + 1),
      placeholder: '出力を1行ずつ入力（Ctrl+Enter で答え合わせ）', spellcheck: 'false', autocomplete: 'off',
      'aria-label': '出力の予想',
      onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); checkAnswer(); } },
      onpaste: (e) => { if (store.aiFree) { e.preventDefault(); toast('AI断ちモード中は貼り付けできません'); } },
      ondrop: (e) => { if (store.aiFree) { e.preventDefault(); toast('AI断ちモード中は貼り付けできません'); } },
    });
  }

  const right = h('section', { class: 'pane work' },
    runnable ? engineBanner() : null,
    isDb ? dbBanner() : null,
    h('div', { class: 'toolbar' }, judgeBtn, mainBtn, resetBtn, h('span', { class: 'spacer' }), timerBox),
    noEditor ? null : h('div', { class: 'file-name' }, isSql ? 'query.sql' : isSqlPredict ? 'SQL（読むだけ）'
      : runnable ? fileNameFor(editor.code) : fileNameFor(starter, 'Main') + '（読むだけ）'),
    isCompile ? compile.el : noEditor ? null : editorHost,
    httpQ ? httpQ.el : null,
    sqlQ ? sqlQ.el : null,
    answerInput ? h('label', { class: 'answer-label' }, '実行結果の予想', answerInput) : null,
    resultTabs.el,
  );

  app.replaceChildren(h('div', { class: 'problem' }, left, right));

  // --- ボタンの状態
  const drawJudgeBtn = () => {
    if (isSql) {
      judgeBtn.textContent = state.busy ? '判定中…' : db.state === 'loading' ? '準備中…' : '実行して判定';
      judgeBtn.disabled = state.busy || db.state === 'loading';
      mainBtn.disabled = judgeBtn.disabled;
      return;
    }
    if (!runnable) {
      judgeBtn.textContent = '答え合わせ';
      return;
    }
    if (state.busy) judgeBtn.textContent = '実行中…';
    else if (java.state === 'loading') judgeBtn.textContent = '準備中…';
    else judgeBtn.textContent = '実行して判定';
    judgeBtn.disabled = state.busy || java.state === 'loading';
    mainBtn.disabled = judgeBtn.disabled;
  };
  const offJava = java.onChange(drawJudgeBtn);
  const offDb = db.onChange(drawJudgeBtn);
  drawJudgeBtn();

  // --- タイマー（AI断ちのときだけ表示）
  const tick = setInterval(() => {
    const ms = (state.timerStopped ?? performance.now()) - state.timerStart;
    timerEl.textContent = fmtTime(ms);
  }, 250);
  timerEl.textContent = '00:00';
  const onAi = (on) => {
    editor?.setAiFree(on);
    // 途中で切り替えたら計り直す（AI断ちのタイムは最初から最後まで AI断ちのときだけ）
    state.timerStart = performance.now();
    state.timerStopped = null;
    timerEl.textContent = '00:00';
  };
  aiListeners.add(onAi);

  current = () => {
    clearInterval(tick);
    clearTimeout(saveTimer);
    if (editable) store.setDraft(problem.id, editor.code);
    aiListeners.delete(onAi);
    offJava();
    offDb();
    sqlConsole?.destroy();
    editor?.destroy();
    compile?.destroy();
  };

  // --- 判定
  async function judge() {
    if (state.busy) return;
    const code = editor.code;
    store.setDraft(problem.id, code);
    const bad = forbidden(code);
    if (bad) {
      resultTabs.show('result', h('div', { class: 'summary ng' }, bad));
      return;
    }
    state.busy = true;
    drawJudgeBtn();
    store.countAttempt(problem.id);
    const rules = checkRules(problem, code);
    const job = buildJob(problem, code, 'judge');
    try {
      if (isDb) await dbReady;
      const r = await java.run(bundle(job.files), job.mainClass, timeLimits(problem));
      // 判定ではテストごとに DB を初期化している。終わったら問題の初期データに戻す
      if (isDb) { await db.reset(text(problem.setup)); sqlConsole?.refresh('判定が終わったので、DB を初期データに戻しました'); }
      showResult(r, rules, code);
    } catch (e) {
      resultTabs.show('result', h('div', { class: 'summary ng' }, 'Java を動かせませんでした: ' + (e?.message ?? e)));
    } finally {
      state.busy = false;
      drawJudgeBtn();
    }
  }

  async function runMain() {
    if (state.busy) return;
    const code = editor.code;
    const bad = forbidden(code);
    if (bad) { resultTabs.show('result', h('div', { class: 'summary ng' }, bad)); return; }
    state.busy = true;
    drawJudgeBtn();
    const job = buildJob(problem, code, 'main');
    try {
      if (isDb) await dbReady;
      // main はいまの DB に対して動く（初期化しない）。結果は SQL コンソールで確かめられる
      const r = await java.run(bundle(job.files), job.mainClass, { ...timeLimits(problem), totalMs: Math.max(5000, timeLimits(problem).totalMs) });
      if (isDb) sqlConsole?.refresh('main を実行したあとの DB です');
      if (r.phase === 'compile' && !r.ok) showCompileErrors(r, code);
      else if (r.phase === 'internal') resultTabs.show('result', h('div', { class: 'summary ng' }, '内部エラー'), h('pre', { class: 'block' }, r.error));
      else {
        editor.markErrors([]);
        resultTabs.setCount('errors', 0);
        resultTabs.setContent('errors', h('p', { class: 'muted' }, 'コンパイルエラーはありません'));
        showStdout(r, true);
      }
    } catch (e) {
      resultTabs.show('result', h('div', { class: 'summary ng' }, 'Java を動かせませんでした: ' + (e?.message ?? e)));
    } finally {
      state.busy = false;
      drawJudgeBtn();
    }
  }

  function showCompileErrors(r, code) {
    const userFile = fileNameFor(code);
    const items = [];
    const marks = [];
    const shown = r.diagnostics.filter((x) => x.kind === 'ERROR' || x.kind === 'WARNING' || x.kind === 'MANDATORY_WARNING');
    const userHasErrors = shown.some((d) => d.kind === 'ERROR' && d.file !== HARNESS_CLASS + '.java');
    let hiddenHarness = 0;
    for (const d of shown) {
      if (d.file === HARNESS_CLASS + '.java') {
        // 自分のコードのエラーが先。テスト側のエラーはその巻き添えのことが多いので、直してから見せる
        if (userHasErrors) { hiddenHarness++; continue; }
        const t = problem.tests?.[testIndexOfHarnessLine(d.line)];
        items.push(h('li', { class: 'diag harness' },
          h('div', { class: 'diag-head' }, `テスト「${t?.name ?? '?'}」がコンパイルできません`),
          h('div', { class: 'diag-msg' }, 'テストが呼び出すメソッドの名前・引数・戻り値の型が、問題文のとおりになっているか確かめてください。'),
          h('pre', { class: 'diag-src' }, d.message),
          t ? h('div', { class: 'muted' }, 'テストの式: ', h('code', {}, t.request ? `${problem.app} に ${requestLine(t.request)}` : text(t.expr ?? t.body ?? t.run))) : null));
        continue;
      }
      if (d.kind === 'ERROR') marks.push(d.line);
      const col = fixDiagnosticCol(d, userFile, problem);
      const src = d.file === userFile ? editor.lineText(d.line) : '';
      const caret = src && col > 0 ? ' '.repeat(Math.max(0, col - 1)) + '^' : '';
      items.push(h('li', { class: 'diag ' + (d.kind === 'ERROR' ? 'error' : 'warning') },
        h('button', { class: 'diag-head link', onclick: () => editor.goto(d.line, col) },
          `${d.kind === 'ERROR' ? 'エラー' : '警告'}  ${d.file} の ${d.line} 行目 ${col} 文字目`),
        h('pre', { class: 'diag-msg' }, d.message),
        src ? h('pre', { class: 'diag-src' }, `${String(d.line).padStart(4)} | ${src}\n     | ${caret}`) : null));
    }
    if (hiddenHarness) items.push(h('li', { class: 'muted' }, `ほかに、隠しテスト側のエラーが ${hiddenHarness} 件あります。上のエラーを直してから、もう一度判定してください。`));
    editor.markErrors(marks);
    const errors = shown.filter((x) => x.kind === 'ERROR' && (!userHasErrors || x.file !== HARNESS_CLASS + '.java')).length;
    resultTabs.setCount('errors', errors);
    resultTabs.setContent('errors', h('ul', { class: 'diags' }, items));
    resultTabs.setContent('result', h('div', { class: 'summary ng' }, `コンパイルエラー ${errors} 件。「コンパイルエラー」タブを見てください。`));
    resultTabs.select('errors');
  }

  function showStdout(r, select) {
    const out = r.stdout ?? '';
    const body = [];
    if (r.status === 'exception' || r.status === 'error' || r.status === 'timeout') {
      body.push(h('pre', { class: 'block stderr' }, r.error));
    }
    body.push(out ? h('pre', { class: 'block stdout' }, out) : h('p', { class: 'muted' }, '（標準出力はありません）'));
    if (r.stdoutTruncated) body.push(h('p', { class: 'muted' }, '出力が多すぎるため、途中で切りました'));
    body.push(h('p', { class: 'muted small' }, `実行 ${r.runMs ?? '-'} ms / コンパイル ${r.compileMs ?? '-'} ms`));
    resultTabs.setCount('stdout', out ? out.split('\n').filter(Boolean).length : 0);
    resultTabs.setContent('stdout', body);
    if (select) resultTabs.select('stdout');
  }

  function showResult(r, rules, code) {
    if (r.phase === 'internal') {
      resultTabs.show('result', h('div', { class: 'summary ng' }, '判定ツールの内部エラーです'), h('pre', { class: 'block' }, r.error));
      return;
    }
    if (r.phase === 'compile') {
      showCompileErrors(r, code);
      return;
    }
    editor.markErrors([]);
    resultTabs.setCount('errors', 0);
    resultTabs.setContent('errors', h('p', { class: 'muted' }, 'コンパイルエラーはありません'));
    showStdout(r, false);

    const tests = r.tests ?? [];
    const passed = tests.filter((t) => t.pass).length;
    const total = problem.tests.length;
    const ok = verdict(problem, r, rules);
    const rows = tests.map((t) => h('tr', { class: t.pass ? 'pass' : 'fail' },
      h('td', { class: 'res' }, t.pass ? '✓ 合格' : '✗ 不合格'),
      h('td', {}, t.name),
      h('td', {}, h('pre', {}, t.expected)),
      h('td', {}, h('pre', {}, t.actual), t.detail ? h('div', { class: 'detail' }, t.detail) : null)));
    const notRun = total - tests.length;

    const parts = [];
    if (ok) {
      parts.push(onClear());
    } else {
      parts.push(h('div', { class: 'summary ng' },
        `テスト ${passed} / ${total} 合格` + (rules.length ? ` ・ 決まり ${rules.filter((x) => x.pass).length} / ${rules.length}` : '')));
    }
    if (r.warning) parts.push(h('p', { class: 'muted' }, r.warning));
    if (r.status === 'timeout') parts.push(h('div', { class: 'callout' }, '⏱ ' + r.error));
    else if (r.status !== 'ok') parts.push(h('pre', { class: 'block stderr' }, r.error));
    if (notRun > 0) parts.push(h('p', { class: 'callout' }, `残り ${notRun} 件のテストは実行されませんでした（時間切れか、途中で例外が起きました）`));
    if (rules.length) {
      parts.push(h('ul', { class: 'rule-results' }, rules.map((x) => h('li', { class: x.pass ? 'pass' : 'fail' },
        `${x.pass ? '✓' : '✗'} ${x.message}（いま ${x.count}）`))));
    }
    parts.push(h('table', { class: 'tests' },
      h('thead', {}, h('tr', {}, h('th', {}, '結果'), h('th', {}, 'テスト'), h('th', {}, '期待値'), h('th', {}, '実際の値'))),
      h('tbody', {}, rows)));
    if (r.stdout) parts.push(h('p', { class: 'muted small' }, 'System.out への出力は「標準出力」タブにあります'));
    parts.push(h('p', { class: 'muted small' }, `コンパイル ${r.compileMs} ms ・ 実行 ${r.runMs} ms`));
    resultTabs.show('result', ...parts);
  }

  function onClear() {
    const wasCleared = state.cleared;
    state.cleared = true;
    const ms = performance.now() - state.timerStart;
    state.timerStopped = performance.now();
    const timed = store.aiFree && !state.revealed;
    const rec = store.recordClear(problem.id, { aiFree: timed, ms });
    drawBest();
    drawAnswer();
    let note = '';
    if (timed) {
      note = rec.newBest
        ? (rec.prevBest == null ? `AI断ちタイム ${fmtTime(ms)}（初記録）` : `AI断ちタイム ${fmtTime(ms)}（自己ベスト更新！ 前回 ${fmtTime(rec.prevBest)}）`)
        : `AI断ちタイム ${fmtTime(ms)}（自己ベスト ${fmtTime(rec.prevBest)}）`;
    } else if (!wasCleared) {
      note = '次は「AI断ち」を ON にして、タイムに挑戦してみましょう';
    }
    return h('div', { class: 'summary ok' },
      h('div', { class: 'big' }, '🎉 クリア！'),
      note ? h('div', {}, note) : null,
      nextProblem ? h('a', { class: 'button primary', href: `#/${courseId}/${nextProblem.id}` }, '次の問題へ →') : h('a', { class: 'button primary', href: `#/${courseId}` }, '一覧へ戻る'));
  }

  // --- 出力予測の答え合わせ
  function checkAnswer() {
    if (isCompile) return checkCompile();
    if (isHttpPredict) return checkHttp();
    if (isSqlPredict) return checkSqlPredict();
    const input = answerInput.value;
    if (!input.trim()) { toast('予想した出力を入力してください'); answerInput.focus(); return; }
    store.countAttempt(problem.id);
    const res = checkPrediction(problem, input);
    const parts = [];
    if (res.pass) {
      parts.push(onClear());
    } else {
      const wrong = res.rows.filter((x) => !x.pass).length;
      parts.push(h('div', { class: 'summary ng' }, `${res.rows.length} 行中 ${wrong} 行がちがいます`));
      if (!state.revealed) {
        parts.push(h('button', { class: 'ghost', onclick: () => { state.revealed = true; drawAnswer(); checkAnswer(); } }, 'あきらめて答えと解説を見る'));
      }
    }
    parts.push(h('table', { class: 'tests' },
      h('thead', {}, h('tr', {}, h('th', {}, '結果'), h('th', {}, '行'), h('th', {}, 'あなたの答え'), state.revealed || res.pass ? h('th', {}, '正解') : null)),
      h('tbody', {}, res.rows.map((x) => h('tr', { class: x.pass ? 'pass' : 'fail' },
        h('td', { class: 'res' }, x.pass ? '✓' : '✗'),
        h('td', {}, String(x.line)),
        h('td', {}, h('pre', {}, x.actual || '（なし）')),
        state.revealed || res.pass ? h('td', {}, h('pre', {}, x.expected || '（なし）')) : null)))));
    resultTabs.show('result', ...parts);
  }

  function checkCompile() {
    const answers = compile.answers();
    if (answers.some((a) => a.compiles == null || (a.compiles === false && a.reason == null))) {
      toast('すべての問に答えてください（「通らない」なら理由も）');
      return;
    }
    store.countAttempt(problem.id);
    const res = checkCompileAnswers(problem, answers);
    compile.mark(res.rows, state.revealed || res.pass);
    const right = res.rows.filter((r) => r.pass).length;
    const parts = [];
    if (res.pass) parts.push(onClear());
    else {
      parts.push(h('div', { class: 'summary ng' }, `${res.rows.length} 問中 ${right} 問正解。✗ のついた問を見直してください。`));
      if (!state.revealed) {
        parts.push(h('button', { class: 'ghost', onclick: () => { state.revealed = true; drawAnswer(); compile.mark(res.rows, true); resultTabs.show('result', h('p', { class: 'muted' }, '各問に正解と解説を表示しました。')); } }, 'あきらめて答えと解説を見る'));
      }
    }
    resultTabs.show('result', ...parts);
  }

  function checkHttp() {
    const answers = httpQ.answers();
    if (answers.some((a) => !String(a.status).trim())) {
      toast('すべての問にステータスコードを入れてください');
      return;
    }
    store.countAttempt(problem.id);
    const res = checkHttpAnswers(problem, answers);
    httpQ.mark(res.rows, state.revealed || res.pass);
    const right = res.rows.filter((r) => r.pass).length;
    const parts = [];
    if (res.pass) parts.push(onClear());
    else {
      parts.push(h('div', { class: 'summary ng' }, `${res.rows.length} 問中 ${right} 問正解。✗ のついた欄を見直してください。`));
      if (!state.revealed) {
        parts.push(h('button', { class: 'ghost', onclick: () => { state.revealed = true; drawAnswer(); httpQ.mark(res.rows, true); resultTabs.show('result', h('p', { class: 'muted' }, '各問に正解と解説を表示しました。')); } }, 'あきらめて答えと解説を見る'));
      }
    }
    resultTabs.show('result', ...parts);
  }

  // --- HTTP クライアントパネル: 自分のコードにリクエストを送る（判定とは別）
  function makeHttpPanel() {
    const history = [];
    const noPaste = (e) => { if (store.aiFree) { e.preventDefault(); toast('AI断ちモード中は貼り付けできません'); } };
    const field = (tag, attrs) => h(tag, { spellcheck: 'false', autocomplete: 'off', onpaste: noPaste, ondrop: noPaste, ...attrs });
    const method = h('select', { class: 'http-method', 'aria-label': 'メソッド' },
      ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].map((m) => h('option', { value: m }, m)));
    const path = field('input', { class: 'http-path', 'aria-label': 'パス', placeholder: '/users/1?x=1' });
    const headers = field('textarea', { class: 'http-headers', rows: 2, 'aria-label': 'ヘッダー', placeholder: 'ヘッダー（1行に1つ。例: Content-Type: application/json）' });
    const body = field('textarea', { class: 'http-body', rows: 3, 'aria-label': '本文', placeholder: '本文（JSON など）' });
    const sendBtn = h('button', { class: 'primary', onclick: () => send() }, '送信');
    const historyEl = h('ol', { class: 'http-history' });
    const out = h('pre', { class: 'block http-response', 'aria-label': 'レスポンス' }, '（まだ送っていません）');
    const resetBtn = h('button', { class: 'ghost small', onclick: () => { history.length = 0; drawHistory(); toast('状態をリセットしました（次の送信は新しいアプリに送ります）'); } }, '状態をリセット');
    const fill = (r) => {
      method.value = r.method ?? 'GET';
      path.value = r.path ?? '/';
      headers.value = Object.entries(r.headers ?? {}).map(([k, v]) => `${k}: ${v}`).join('\n');
      body.value = r.body ?? '';
    };
    const drawHistory = () => {
      historyEl.replaceChildren(...history.map((r) => h('li', {}, h('code', {}, requestLine(r)))));
      resetBtn.disabled = !history.length;
    };
    fill(sampleRequests(problem)[0]);
    drawHistory();
    for (const el of [path, headers, body]) {
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || el === path)) { e.preventDefault(); send(); } });
    }

    async function send() {
      if (state.busy) return;
      const code = editor.code;
      const bad = forbidden(code);
      if (bad) { out.textContent = bad; return; }
      const req = { method: method.value, path: path.value.trim() || '/', headers: parseHeaderLines(headers.value), body: body.value };
      state.busy = true;
      sendBtn.disabled = true;
      drawJudgeBtn();
      out.textContent = '送信中…';
      try {
        const job = buildPanelJob(problem, code, [...history, req]);
        const r = await java.run(bundle(job.files), job.mainClass, timeLimits(problem));
        if (r.phase === 'compile' && !r.ok) {
          out.textContent = 'コンパイルエラーがあるので送れません。「コンパイルエラー」タブを見てください。';
          showCompileErrors(r, code);
        } else if (r.phase === 'internal') {
          out.textContent = '判定ツールの内部エラー: ' + r.error;
        } else if (r.status !== 'ok') {
          out.textContent = (r.status === 'timeout' ? '⏱ ' : '') + r.error;
        } else {
          const [first, ...rest] = r.stdout.split('\n');
          const status = Number(first.split(' ')[1]);
          out.replaceChildren(h('strong', { class: status >= 400 ? 'http-ng' : 'http-ok' }, first), '\n' + rest.join('\n'));
          history.push(req);
          drawHistory();
        }
      } catch (e) {
        out.textContent = 'Java を動かせませんでした: ' + (e?.message ?? e);
      } finally {
        state.busy = false;
        sendBtn.disabled = false;
        drawJudgeBtn();
      }
    }

    const el = h('div', { class: 'http-panel' },
      h('p', { class: 'muted small' }, `自分のコード（${problem.app}）に、自由にリクエストを送れます。判定には関係しません。`),
      h('div', { class: 'http-samples' }, '例: ', sampleRequests(problem).map((r) => h('button', { class: 'chip', onclick: () => fill(r) }, requestLine(r)))),
      h('div', { class: 'http-line' }, method, path, sendBtn),
      headers,
      body,
      h('div', { class: 'http-out-head' }, 'レスポンス'),
      out,
      h('div', { class: 'http-history-box' },
        h('div', { class: 'http-out-head' }, 'これまでに送ったリクエスト ', resetBtn),
        h('p', { class: 'muted small' }, '送るたびに、新しいアプリにこれまでのリクエストを順に流し直してから送ります（メモリ上のデータが積み重なります）。'),
        historyEl));
    return { el, send };
  }

  // --- SQL を書く問題: ブラウザの PostgreSQL で判定する（Java は使わない）
  async function judgeSqlProblem() {
    if (state.busy) return;
    const code = editor.code;
    store.setDraft(problem.id, code);
    if (!code.trim()) { toast('SQL を書いてください'); return; }
    state.busy = true;
    drawJudgeBtn();
    store.countAttempt(problem.id);
    const rules = checkRules(problem, code);
    try {
      await dbReady;
      const r = await judgeSql(problem, code, await db.bridge());
      sqlConsole?.refresh('判定が終わったので、DB を初期データに戻しました');
      showSqlResult(r, rules);
    } catch (e) {
      resultTabs.show('result', h('div', { class: 'summary ng' }, 'PostgreSQL を動かせませんでした: ' + (e?.message ?? e)));
    } finally {
      state.busy = false;
      drawJudgeBtn();
    }
  }

  function showSqlResult(r, rules) {
    const tests = r.tests;
    const ok = verdict(problem, r, rules);
    const parts = [];
    if (ok) parts.push(onClear());
    else {
      parts.push(h('div', { class: 'summary ng' },
        `テスト ${tests.filter((t) => t.pass).length} / ${tests.length} 合格` + (rules.length ? ` ・ 決まり ${rules.filter((x) => x.pass).length} / ${rules.length}` : '')));
    }
    if (rules.length) {
      parts.push(h('ul', { class: 'rule-results' }, rules.map((x) => h('li', { class: x.pass ? 'pass' : 'fail' },
        `${x.pass ? '✓' : '✗'} ${x.message}（いま ${x.count}）`))));
    }
    parts.push(h('p', { class: 'muted small' }, problem.ordered
      ? '行の順番も比べます（ORDER BY の指定がある問題です）。列名は大文字小文字を問いません。'
      : '行の順番は問いません（ORDER BY の指定がない問題です）。列名は大文字小文字を問いません。'));
    parts.push(h('table', { class: 'tests' },
      h('thead', {}, h('tr', {}, h('th', {}, '結果'), h('th', {}, 'データ'), h('th', {}, '期待する結果'), h('th', {}, 'あなたの SQL の結果'))),
      h('tbody', {}, tests.map((t) => h('tr', { class: t.pass ? 'pass' : 'fail' },
        h('td', { class: 'res' }, t.pass ? '✓ 合格' : '✗ 不合格'),
        h('td', {}, t.name),
        h('td', {}, canonTableEl(t.expected)),
        h('td', {}, canonTableEl(t.actual), t.detail ? h('div', { class: 'detail' }, t.detail) : null))))));
    parts.push(h('p', { class: 'muted small' }, `実行 ${r.runMs} ms`));
    resultTabs.show('result', ...parts);
  }

  async function runSqlInConsole() {
    resultTabs.select('sql');
    await sqlConsole?.run(editor.code);
  }

  function checkSqlPredict() {
    const answers = sqlQ.answers();
    if (answers.some((a) => !String(a).trim())) {
      toast('すべての問に答えてください（NULL なら NULL と書きます）');
      return;
    }
    store.countAttempt(problem.id);
    const res = checkSqlAnswers(problem, answers);
    sqlQ.mark(res.rows, state.revealed || res.pass);
    const right = res.rows.filter((r) => r.pass).length;
    const parts = [];
    if (res.pass) parts.push(onClear());
    else {
      parts.push(h('div', { class: 'summary ng' }, `${res.rows.length} 問中 ${right} 問正解。✗ のついた問を見直してください。`));
      if (!state.revealed) {
        parts.push(h('button', { class: 'ghost', onclick: () => { state.revealed = true; drawAnswer(); sqlQ.mark(res.rows, true); sqlConsole?.unlock(); resultTabs.show('result', h('p', { class: 'muted' }, '各問に正解と解説を表示しました。SQL コンソールも使えるようになりました。')); } }, 'あきらめて答えと解説を見る'));
      }
    }
    if (res.pass) sqlConsole?.unlock();
    resultTabs.show('result', ...parts);
  }

  function resetCode() {
    if (isCompile) {
      compile.reset();
      return;
    }
    if (isHttpPredict) {
      httpQ.reset();
      return;
    }
    if (isSqlPredict) {
      sqlQ.reset();
      return;
    }
    if (!editable) {
      answerInput.value = '';
      return;
    }
    if (editor.code !== starter && !confirm('書いたコードを消して、初期コードに戻しますか？')) return;
    editor.setCode(starter);
    store.clearDraft(problem.id);
    editor.markErrors([]);
  }

  if (!runnable) {
    resultTabs.hideTab('stdout');
    resultTabs.hideTab('errors');
  }
  const panel = hasPanel ? makeHttpPanel() : null;
  if (panel) resultTabs.setContent('http', panel.el);
  // 予測の問題では、答える前にコンソールで実行できると答えが分かってしまうので、テーブルの定義と中身だけ見せる
  const predictLike = isSqlPredict || problem.type === 'predict';
  sqlConsole = isDb ? makeSqlConsole(problem, { locked: predictLike && !state.cleared, dbReady, isBusy: () => state.busy, setBusy: (b) => { state.busy = b; drawJudgeBtn(); } }) : null;
  if (sqlConsole) resultTabs.setContent('sql', sqlConsole.el);
  const consoleNote = isDb ? '「SQL コンソール」タブで、テーブルの定義と中身を見たり、いまの DB に SQL を投げたりできます。' : '';
  resultTabs.setContent('result', h('p', { class: 'muted' },
    isSql ? '「実行して判定」（Ctrl+Enter）で、書いた SQL を問題のデータ（と隠しデータ）に流して結果を比べます。' + consoleNote
    : runnable ? '「実行して判定」（Ctrl+Enter）で、隠しテストを実行します。' + (hasPanel ? '「HTTP」タブから、自分のコードに自由にリクエストを送って試せます。' : '') + consoleNote
      : isCompile ? '各問について「コンパイルが通るか」を選び、通らないなら理由も選んで「答え合わせ」を押してください。'
        : isHttpPredict ? 'コードを読んで、各リクエストへのレスポンス（ステータス・ヘッダー・本文）を答え、「答え合わせ」を押してください。'
        : isSqlPredict ? 'SQL とテーブルの中身を読んで、各問の答えを入れ、「答え合わせ」を押してください。' + consoleNote
        : 'コードを読んで出力を予想し、「答え合わせ」を押してください。実行ボタンはありません。'));
}

// コンパイル可否予測の設問（コードごとに「通る / 通らない」と理由を選ぶ）
function makeCompileQuestions(problem) {
  const editors = [];
  const cards = problem.questions.map((q, i) => {
    const codeHost = h('div', { class: 'editor small' });
    editors.push(createEditor(codeHost, { doc: text(q.code), readOnly: true }));
    const name = `cq-${problem.id}-${i}`;
    const reasons = h('fieldset', { class: 'reasons', hidden: true },
      h('legend', {}, '通らない理由'),
      problem.reasons.map((r, k) => h('label', {}, h('input', { type: 'radio', name: name + '-r', value: String(k) }), ' ', r)));
    const yesNo = h('div', { class: 'yesno', role: 'radiogroup', 'aria-label': `問${i + 1} はコンパイルが通るか` },
      h('label', {}, h('input', { type: 'radio', name, value: 'yes', onchange: () => { reasons.hidden = true; } }), ' 通る'),
      h('label', {}, h('input', { type: 'radio', name, value: 'no', onchange: () => { reasons.hidden = false; } }), ' 通らない'));
    const mark = h('span', { class: 'cq-mark' });
    const reveal = h('div', { class: 'cq-reveal', hidden: true });
    const card = h('div', { class: 'cq' }, h('div', { class: 'cq-head' }, `問${i + 1}`, mark), codeHost, yesNo, reasons, reveal);
    return { card, name, reasons, mark, reveal, q };
  });
  const el = h('div', { class: 'compile-questions' }, cards.map((c) => c.card));
  return {
    el,
    answers: () => cards.map((c) => {
      const yn = el.querySelector(`input[name="${c.name}"]:checked`)?.value;
      const r = el.querySelector(`input[name="${c.name}-r"]:checked`)?.value;
      return { compiles: yn === 'yes' ? true : yn === 'no' ? false : null, reason: r == null ? null : Number(r) };
    }),
    mark(rows, showAnswer) {
      rows.forEach((row, i) => {
        const c = cards[i];
        c.card.classList.toggle('pass', row.pass);
        c.card.classList.toggle('fail', !row.pass);
        c.mark.textContent = row.pass ? '✓ 正解' : '✗ ちがう';
        if (showAnswer) {
          c.reveal.hidden = false;
          c.reveal.replaceChildren(
            h('div', { class: 'cq-answer' }, '正解: ', c.q.compiles ? 'コンパイルが通る' : `通らない（${problem.reasons[c.q.reason]}）`),
            c.q.note ? h('div', { class: 'md', html: md(c.q.note) }) : null);
        }
      });
    },
    reset() {
      for (const c of cards) {
        for (const input of c.card.querySelectorAll('input')) input.checked = false;
        c.reasons.hidden = true;
        c.card.classList.remove('pass', 'fail');
        c.mark.textContent = '';
        c.reveal.hidden = true;
      }
    },
    destroy() { for (const e of editors) e.destroy(); },
  };
}

// HTTP予測の設問（リクエストごとにステータス・ヘッダー・本文を答える）
function makeHttpQuestions(problem) {
  const noPaste = (e) => { if (store.aiFree) { e.preventDefault(); toast('AI断ちモード中は貼り付けできません'); } };
  const input = (tag, attrs) => h(tag, { spellcheck: 'false', autocomplete: 'off', onpaste: noPaste, ondrop: noPaste, ...attrs });
  const reqText = (r) => [requestLine(r), ...Object.entries(r.headers ?? {}).map(([k, v]) => `${k}: ${v}`), ...(r.body != null ? ['', text(r.body)] : [])].join('\n');
  const answerText = (a) => [`HTTP ${a.status}`, ...Object.entries(a.headers ?? {}).map(([k, v]) => `${k}: ${v ?? '（付かない）'}`),
    ...('json' in a ? ['', JSON.stringify(a.json, null, 2)] : 'body' in a ? ['', text(a.body) || '（本文なし）'] : [])].join('\n');
  const cards = problem.questions.map((q, i) => {
    const status = input('input', { class: 'hq-status', inputmode: 'numeric', placeholder: '200', 'aria-label': `問${i + 1} のステータスコード` });
    const headerInputs = Object.keys(q.answer.headers ?? {}).map((name) => [name, input('input', { class: 'hq-header', placeholder: '付かないなら空欄', 'aria-label': `問${i + 1} の ${name}` })]);
    const hasBody = 'json' in q.answer || 'body' in q.answer;
    const body = hasBody ? input('textarea', { class: 'hq-body', rows: 3, placeholder: 'json' in q.answer ? '本文（JSON。キーの順番と空白は問いません）' : '本文（空なら空欄）', 'aria-label': `問${i + 1} の本文` }) : null;
    const mark = h('span', { class: 'cq-mark' });
    const partMarks = h('div', { class: 'hq-parts' });
    const reveal = h('div', { class: 'cq-reveal', hidden: true });
    const card = h('div', { class: 'cq hq' },
      h('div', { class: 'cq-head' }, `問${i + 1}`, mark),
      q.before?.length ? h('div', { class: 'hq-before' }, h('span', { class: 'muted small' }, '先に送ったリクエスト（準備）'),
        h('ol', {}, q.before.map((r) => h('li', {}, h('pre', {}, reqText(r)))))) : null,
      h('div', { class: 'muted small' }, 'リクエスト'),
      h('pre', { class: 'block hq-request' }, reqText(q.request)),
      h('div', { class: 'hq-form' },
        h('label', {}, 'ステータス ', status),
        headerInputs.map(([name, el]) => h('label', {}, h('code', {}, name), ' ', el)),
        body ? h('label', { class: 'hq-body-label' }, '本文', body) : null),
      partMarks, reveal);
    return { card, status, headerInputs, body, mark, partMarks, reveal, q };
  });
  return {
    el: h('div', { class: 'compile-questions http-questions' }, cards.map((c) => c.card)),
    answers: () => cards.map((c) => ({
      status: c.status.value,
      headers: Object.fromEntries(c.headerInputs.map(([n, el]) => [n, el.value])),
      body: c.body?.value ?? '',
    })),
    mark(rows, showAnswer) {
      rows.forEach((row, i) => {
        const c = cards[i];
        c.card.classList.toggle('pass', row.pass);
        c.card.classList.toggle('fail', !row.pass);
        c.mark.textContent = row.pass ? '✓ 正解' : '✗ ちがう';
        c.partMarks.replaceChildren(...row.parts.map((x) => h('span', { class: 'hq-part ' + (x.pass ? 'pass' : 'fail') }, `${x.pass ? '✓' : '✗'} ${x.what}`)));
        if (showAnswer) {
          c.reveal.hidden = false;
          c.reveal.replaceChildren(h('div', { class: 'cq-answer' }, '正解'), h('pre', { class: 'block' }, answerText(c.q.answer)),
            c.q.note ? h('div', { class: 'md', html: md(c.q.note) }) : null);
        }
      });
    },
    reset() {
      for (const c of cards) {
        c.status.value = '';
        for (const [, el] of c.headerInputs) el.value = '';
        if (c.body) c.body.value = '';
        c.card.classList.remove('pass', 'fail');
        c.mark.textContent = '';
        c.partMarks.replaceChildren();
        c.reveal.hidden = true;
      }
    },
  };
}

// 正規形の表（js/pg.js の canonTable: 1行目が列名、" | " 区切り）を HTML の表で見せる
function canonTableEl(s) {
  const lines = String(s).split('\n');
  if (lines.length < 2 || s.startsWith('(')) return h('pre', {}, s);
  const [head, ...rows] = lines;
  const cell = (v) => (v === 'null' ? h('td', { class: 'null' }, 'NULL') : h('td', {}, v.startsWith('"') && v.endsWith('"') ? JSON.parse(v) : v));
  return h('table', { class: 'rs small' },
    h('thead', {}, h('tr', {}, head.split(' | ').map((c) => h('th', {}, c)))),
    h('tbody', {}, rows.map((r) => (r === '(0 行)' ? h('tr', {}, h('td', { class: 'muted', colspan: '99' }, '（0 行）')) : h('tr', {}, r.split(' | ').map(cell))))));
}

// 結果セット（PgBridge の結果）を表にする
function resultSetEl(r, limit = 500) {
  if (!r.hasRows) return h('div', { class: 'rs-command' }, `${r.command}${['INSERT', 'UPDATE', 'DELETE', 'MERGE', 'SELECT'].includes(r.command) ? ' ' + r.count : ''}`);
  const rows = r.rows.slice(0, limit);
  return h('div', { class: 'rs-wrap' },
    h('table', { class: 'rs' },
      h('thead', {}, h('tr', {}, r.columns.map((c) => h('th', {}, c.name, h('span', { class: 'rs-type' }, TYPE_NAMES[c.oid] ?? `oid ${c.oid}`))))),
      h('tbody', {}, rows.map((row) => h('tr', {}, row.map((v) => (v == null ? h('td', { class: 'null' }, 'NULL') : h('td', {}, v))))))),
    h('div', { class: 'muted small' }, `${r.rows.length} 行` + (r.rows.length > limit ? `（先頭 ${limit} 行を表示）` : '')));
}

/**
 * SQL コンソール: いまの DB に SQL を投げる（結果は表）。左にテーブルの一覧と列の定義。
 * locked のあいだ（予測の問題で答える前）は、SQL の入力欄を出さず、テーブルの定義と中身だけ見せる。
 */
function makeSqlConsole(problem, { locked, dbReady, isBusy, setBusy }) {
  let isLocked = locked;
  const tablesEl = h('div', { class: 'sql-tables' }, h('p', { class: 'muted small' }, '読み込み中…'));
  const out = h('div', { class: 'sql-out' }, h('p', { class: 'muted small' }, 'SQL を書いて「実行」（Ctrl+Enter）。複数の文は ; で区切ります。'));
  const note = h('div', { class: 'sql-note muted small' });
  const editorHost = h('div', { class: 'editor sql-editor' });
  let schema = {};
  const ed = createEditor(editorHost, {
    doc: 'SELECT * FROM ' + (problem.consoleTable ?? '') + '\n',
    language: 'sql',
    aiFree: store.aiFree,
    onBlocked: () => toast('AI断ちモード中は貼り付けできません'),
    onRun: () => run(ed.code),
  });
  const onAi = (on) => ed.setAiFree(on);
  aiListeners.add(onAi);
  const runBtn = h('button', { class: 'primary small', onclick: () => run(ed.code) }, '実行');
  const resetBtn = h('button', { class: 'ghost small', onclick: async () => {
    if (isBusy()) return;
    await db.reset(text(problem.setup));
    note.textContent = 'DB を初期データに戻しました';
    drawTables();
    out.replaceChildren(h('p', { class: 'muted small' }, 'DB を初期データに戻しました。'));
  } }, 'DB を初期化');
  const inputBox = h('div', { class: 'sql-input' }, editorHost, h('div', { class: 'sql-buttons' }, runBtn, resetBtn));
  const lockedMsg = h('p', { class: 'callout small' }, '予測の問題なので、答え合わせ（正解するか「あきらめて答えを見る」）のあとで SQL を投げられるようになります。いまはテーブルの定義と中身を見られます。');

  async function drawTables() {
    try {
      await dbReady;
      const b = await db.bridge();
      const tables = await b.tables();
      schema = Object.fromEntries(tables.map((t) => [t.name, t.columns.map((c) => c.name)]));
      tablesEl.replaceChildren(
        h('div', { class: 'sql-tables-head' }, `テーブル（${tables.length}）`),
        ...(tables.length ? [] : [h('p', { class: 'muted small' }, 'テーブルがありません')]),
        ...tables.map((t) => h('details', { class: 'sql-table' },
          h('summary', {}, h('code', {}, t.name), t.view ? ' (ビュー)' : h('span', { class: 'muted small' }, ` ${t.rows} 行`)),
          h('table', { class: 'cols' }, h('tbody', {}, t.columns.map((c) => h('tr', {},
            h('td', {}, h('code', {}, c.name)), h('td', { class: 'muted' }, c.type + (c.notNull ? ' NOT NULL' : '')),
            h('td', { class: 'muted small' }, c.default ?? ''))))),
          t.constraints.length ? h('ul', { class: 'small muted cons' }, t.constraints.map((x) => h('li', {}, x))) : null,
          t.indexes.length ? h('ul', { class: 'small muted cons' }, t.indexes.map((x) => h('li', {}, x.replace(/ USING btree/, '')))) : null,
          h('button', { class: 'link small', onclick: () => showRows(t.name) }, '中身を見る'))));
    } catch (e) {
      tablesEl.replaceChildren(h('p', { class: 'summary ng' }, String(e?.message ?? e)));
    }
  }

  async function showRows(table) {
    const sql = `SELECT * FROM "${table.replace(/"/g, '""')}" LIMIT 200`;
    if (!isLocked) ed.setCode(sql + '\n');
    await run(sql, true);
  }

  async function run(sql, internal = false) {
    if (isLocked && !internal) return;
    if (!sql.trim()) return;
    if (isBusy()) { toast('実行中です。終わってからもう一度どうぞ'); return; }
    setBusy(true);
    runBtn.disabled = true;
    out.replaceChildren(h('p', { class: 'muted small' }, '実行中…'));
    const t = performance.now();
    try {
      await dbReady;
      const b = await db.bridge();
      const rs = await b.exec(sql);
      const ms = (performance.now() - t).toFixed(0);
      out.replaceChildren(...(rs.length ? rs : [{ hasRows: false, command: '(文がありません)' }]).map((r) => resultSetEl(r)), h('p', { class: 'muted small' }, `${ms} ms`));
      if (!internal) await drawTables();
    } catch (e) {
      const info = errorInfo(e);
      out.replaceChildren(...[h('div', { class: 'summary ng' }, 'ERROR: ' + info.message),
        info.detail ? h('div', { class: 'muted small' }, 'Detail: ' + info.detail) : null,
        info.hint ? h('div', { class: 'muted small' }, 'Hint: ' + info.hint) : null,
        info.position ? h('div', { class: 'muted small' }, `${info.position} 文字目あたり`) : null,
        h('p', { class: 'muted small' }, 'エラーのあとも、トランザクションの途中でなければそのまま続けられます。BEGIN の途中なら ROLLBACK を実行してください。')].filter(Boolean));
    } finally {
      runBtn.disabled = false;
      setBusy(false);
    }
  }

  const el = h('div', { class: 'sql-console' },
    h('div', { class: 'sql-side' }, tablesEl),
    h('div', { class: 'sql-main' }, note, isLocked ? lockedMsg : inputBox, out));
  drawTables();
  return {
    el,
    run: (sql) => { if (isLocked) { toast('答え合わせのあとで使えます'); return; } return run(sql); },
    refresh(message) {
      note.textContent = message ?? '';
      drawTables();
    },
    unlock() {
      if (!isLocked) return;
      isLocked = false;
      lockedMsg.replaceWith(inputBox);
    },
    destroy() { aiListeners.delete(onAi); ed.destroy(); },
  };
}

// SQL結果予測の設問（件数や値を答える）
function makeSqlQuestions(problem) {
  const noPaste = (e) => { if (store.aiFree) { e.preventDefault(); toast('AI断ちモード中は貼り付けできません'); } };
  const show = (v) => (v === null ? 'NULL' : typeof v === 'string' ? v : String(v));
  const cards = problem.questions.map((q, i) => {
    const input = h('input', { class: 'sq-answer', spellcheck: 'false', autocomplete: 'off', onpaste: noPaste, ondrop: noPaste,
      placeholder: q.kind === 'rows' ? '行数' : '値（NULL なら NULL）', 'aria-label': `問${i + 1} の答え` });
    const mark = h('span', { class: 'cq-mark' });
    const reveal = h('div', { class: 'cq-reveal', hidden: true });
    const card = h('div', { class: 'cq sq' },
      h('div', { class: 'cq-head' }, `問${i + 1}`, mark),
      q.sql ? h('pre', { class: 'block code' }, text(q.sql)) : null,
      h('div', { class: 'md', html: md(q.ask) }),
      h('label', { class: 'sq-form' }, '答え ', input),
      reveal);
    return { card, input, mark, reveal, q };
  });
  return {
    el: h('div', { class: 'compile-questions sql-questions' }, cards.map((c) => c.card)),
    answers: () => cards.map((c) => c.input.value),
    mark(rows, showAnswer) {
      rows.forEach((row, i) => {
        const c = cards[i];
        c.card.classList.toggle('pass', row.pass);
        c.card.classList.toggle('fail', !row.pass);
        c.mark.textContent = row.pass ? '✓ 正解' : '✗ ちがう';
        if (showAnswer) {
          c.reveal.hidden = false;
          c.reveal.replaceChildren(h('div', { class: 'cq-answer' }, '正解: ', h('code', {}, show(c.q.answer))),
            c.q.note ? h('div', { class: 'md', html: md(c.q.note) }) : null);
        }
      });
    },
    reset() {
      for (const c of cards) {
        c.input.value = '';
        c.card.classList.remove('pass', 'fail');
        c.mark.textContent = '';
        c.reveal.hidden = true;
      }
    },
  };
}

// 結果欄のタブ（判定 / 標準出力 / コンパイルエラー / HTTP / SQL コンソール）
function makeTabs(withHttp = false, withSql = false) {
  const defs = [['result', '判定結果'], ['stdout', '標準出力'], ['errors', 'コンパイルエラー']];
  if (withHttp) defs.push(['http', 'HTTP']);
  if (withSql) defs.push(['sql', 'SQL コンソール']);
  const buttons = {};
  const panels = {};
  const counts = {};
  const bar = h('div', { class: 'tabs', role: 'tablist' });
  const body = h('div', { class: 'tab-body' });
  for (const [id, label] of defs) {
    counts[id] = h('span', { class: 'count', hidden: true });
    buttons[id] = h('button', { role: 'tab', class: 'tab', onclick: () => select(id) }, label, counts[id]);
    panels[id] = h('div', { class: 'panel', role: 'tabpanel', hidden: true });
    bar.append(buttons[id]);
    body.append(panels[id]);
  }
  const select = (id) => {
    for (const [k] of defs) {
      buttons[k].setAttribute('aria-selected', String(k === id));
      panels[k].hidden = k !== id;
    }
  };
  select('result');
  return {
    el: h('div', { class: 'results' }, bar, body),
    select,
    setContent(id, nodes) { panels[id].replaceChildren(...[nodes].flat()); },
    show(id, ...nodes) { panels[id].replaceChildren(...nodes); select(id); },
    setCount(id, n) { counts[id].hidden = !n; counts[id].textContent = n; },
    hideTab(id) { buttons[id].hidden = true; },
  };
}

function renderNotFound() {
  app.replaceChildren(h('p', {}, 'ページが見つかりません。'), h('a', { href: '#/' }, 'コース選択へ'));
}

// ---------------------------------------------------------------- ルーティング

async function route() {
  current?.();
  current = null;
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  try {
    if (parts.length === 0) await renderHome();
    else if (parts.length === 1) await renderCourse(parts[0]);
    else await renderProblem(parts[0], parts[1]);
    window.scrollTo(0, 0);
  } catch (e) {
    console.error(e);
    app.replaceChildren(h('div', { class: 'summary ng' }, '読み込みに失敗しました: ' + (e?.message ?? e)));
  }
}

window.addEventListener('hashchange', route);
window.addEventListener('beforeunload', () => current?.());
route();
