// エディタ全体の組み立て: プロジェクトの状態・ヒエラルキー・プロジェクト・コンソール・タブ（シーン/ゲーム/コード/API）・再生
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection,
  EditorState, defaultKeymap, history, historyKeymap, indentWithTab,
  indentOnInput, bracketMatching, syntaxHighlighting, defaultHighlightStyle, indentUnit, StreamLanguage,
  autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, completeAnyWord,
  searchKeymap, highlightSelectionMatches, cpp, csharp, oneDark,
} from './vendor/codemirror.js';
import { runtimes, GameSession, Input, Sounds, render, KEY_NAMES, WIDTH, HEIGHT } from './runtime.js';
import * as P from './project.js';
import { SceneView } from './sceneview.js';
import { Inspector, placeMenu } from './inspector.js';
import { SAMPLES } from './samples/index.js';
import { renderApi } from './api.js';

const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...children) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) e.append(c);
  return e;
};

const LANGS = {
  cpp: { ext: 'cpp', name: 'C++', mode: () => cpp(), indent: '  ' },
  csharp: { ext: 'cs', name: 'C#', mode: () => StreamLanguage.define(csharp), indent: '    ' },
};
const STORE = 'game-dojo:v2:';

// ================= 状態 =================
let lang = localStorage.getItem(STORE + 'lang') === 'csharp' ? 'csharp' : 'cpp';
let project = null;
let sel = null; // { kind: 'object' | 'prefab', id }
let play = null; // { session, list, selected, selId, frame, paused }
let busy = false; // コンパイル中
let undoStack = [];
let redoStack = [];
let pendingUndo = null; // ドラッグや入力のあいだ、始まる前の状態をとっておく
const compiledCode = new Map(); // スクリプト名 → 最後にコンパイルできたときのコード（タブの ● 用）

const input = new Input($('gameCanvas'));
const sounds = new Sounds();

function loadStored(l) {
  try {
    const p = JSON.parse(localStorage.getItem(STORE + l) || 'null');
    return p?.version === 2 ? p : null;
  } catch {
    return null;
  }
}
let saveTimer = 0;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}
function saveNow() {
  clearTimeout(saveTimer);
  if (!project) return;
  try {
    localStorage.setItem(STORE + lang, JSON.stringify(project));
    localStorage.setItem(STORE + 'lang', lang);
  } catch (e) {
    log('warn', `このブラウザに保存できませんでした: ${e.message}`);
  }
}
addEventListener('beforeunload', saveNow);

// 元に戻す（シーンとプレハブだけ。コードはエディタ自身の「元に戻す」を使う）
const sceneState = () => JSON.stringify({ objects: project.objects, prefabs: project.prefabs, background: project.background, nextId: project.nextId });
function record() {
  undoStack.push(sceneState());
  if (undoStack.length > 200) undoStack.shift();
  redoStack = [];
}
function restore(state) {
  Object.assign(project, JSON.parse(state));
  if (sel && !findSelected()) sel = null;
  changed();
}
function undo() {
  if (play || !undoStack.length) return;
  redoStack.push(sceneState());
  restore(undoStack.pop());
}
function redo() {
  if (play || !redoStack.length) return;
  undoStack.push(sceneState());
  restore(redoStack.pop());
}

const findObject = (id) => project.objects.find((o) => o.id === id);
const findPrefab = (id) => project.prefabs.find((o) => o.id === id);
const findSelected = () => (!sel ? null : sel.kind === 'prefab' ? findPrefab(sel.id) : findObject(sel.id));
// 付けられるスクリプト: ファイル名のクラスと、最後のコンパイルで見つかったクラス
const scriptNames = () => [...new Set([...project.scripts.map((s) => P.className(s.name)), ...Object.keys(project.meta ?? {})])];

function uniqueName(base, list) {
  const names = new Set(list.map((o) => o.name));
  if (!names.has(base)) return base;
  for (let i = 1; ; i++) if (!names.has(`${base} (${i})`)) return `${base} (${i})`;
}

// 何かが変わったら呼ぶ（保存して、全部かきなおす）
function changed() {
  saveSoon();
  renderHierarchy();
  renderProject();
  renderInspector();
  scene.invalidate();
  renderTabs();
}

// ================= 値の書きかえ（インスペクター・シーンビューから） =================
function editPaths(changes, final) {
  if (play) {
    if (!play.selId) return;
    for (const [path, value] of Object.entries(changes)) {
      play.session.set(play.selId, path, value);
      if (play.selected) P.setPath(play.selected, path, String(value));
    }
    scene.invalidate();
    if (final) play.session.requestSnapshot();
    return;
  }
  const obj = findSelected();
  if (!obj) return;
  if (Object.keys(changes).length) {
    if (!pendingUndo) pendingUndo = sceneState();
    for (const [path, value] of Object.entries(changes)) P.setPath(obj, path, String(value));
  }
  if (final && pendingUndo) {
    undoStack.push(pendingUndo);
    redoStack = [];
    pendingUndo = null;
  }
  saveSoon();
  scene.invalidate();
  inspector.refresh();
  if (final || 'name' in changes || 'active' in changes) {
    renderHierarchy();
    renderProject();
  }
}

// ================= 選ぶ =================
function select(next) {
  if (play) {
    play.selId = next?.kind === 'object' ? next.id : 0;
    play.selected = null;
    play.session.requestSnapshot();
  } else {
    sel = next;
  }
  renderHierarchy();
  renderProject();
  renderInspector();
  scene.invalidate();
}

// ================= ヒエラルキー =================
let dragIndex = -1;
function renderHierarchy() {
  const ul = $('hierarchy');
  const items = [];
  if (play) {
    for (const o of play.list) {
      items.push(el('li', { class: [o.id === play.selId ? 'sel' : '', o.active ? '' : 'off'].join(' '), role: 'option', onclick: () => select({ kind: 'object', id: o.id }) },
        o.name || '（名前なし）', o.fromPrefab ? el('span', { class: 'clone' }, '(Clone)') : null));
    }
    if (!play.list.length) items.push(el('li', { class: 'empty' }, '読み込み中…'));
  } else {
    project.objects.forEach((o, i) => {
      const li = el('li', {
        class: [sel?.kind === 'object' && sel.id === o.id ? 'sel' : '', o.active ? '' : 'off'].join(' '),
        role: 'option', draggable: 'true', title: 'ドラッグで並べかえ。ダブルクリックでシーンビューの中央へ',
        onclick: () => select({ kind: 'object', id: o.id }),
        ondblclick: () => { showTab('scene'); scene.focusSelected(); },
        ondragstart: (e) => { dragIndex = i; e.dataTransfer.setData('text/x-object', String(o.id)); e.dataTransfer.effectAllowed = 'move'; },
        ondragover: (e) => {
          if (dragIndex < 0) return;
          e.preventDefault();
          const r = li.getBoundingClientRect();
          const after = e.clientY > r.top + r.height / 2;
          li.classList.toggle('drop-before', !after);
          li.classList.toggle('drop-after', after);
        },
        ondragleave: () => li.classList.remove('drop-before', 'drop-after'),
        ondrop: (e) => {
          e.preventDefault();
          const after = li.classList.contains('drop-after');
          li.classList.remove('drop-before', 'drop-after');
          if (dragIndex < 0) return;
          let to = i + (after ? 1 : 0);
          if (dragIndex < to) to--;
          if (to !== dragIndex) {
            record();
            const [m] = project.objects.splice(dragIndex, 1);
            project.objects.splice(to, 0, m);
            changed();
          }
          dragIndex = -1;
        },
        ondragend: () => { dragIndex = -1; },
      }, o.name || '（名前なし）');
      items.push(li);
    });
    if (!project.objects.length) items.push(el('li', { class: 'empty' }, '＋ でオブジェクトを追加します'));
  }
  ul.replaceChildren(...items);
  const editing = !play && sel?.kind === 'object';
  for (const id of ['upBtn', 'downBtn', 'dupBtn', 'delBtn']) $(id).disabled = !editing;
  $('addObjBtn').disabled = !!play;
}

function moveSelected(d) {
  if (play || sel?.kind !== 'object') return;
  const i = project.objects.findIndex((o) => o.id === sel.id);
  const j = i + d;
  if (i < 0 || j < 0 || j >= project.objects.length) return;
  record();
  [project.objects[i], project.objects[j]] = [project.objects[j], project.objects[i]];
  changed();
}

function duplicateSelected() {
  if (play) return;
  const o = findSelected();
  if (!o) return;
  record();
  const c = P.clone(o);
  c.id = project.nextId++;
  const list = sel.kind === 'prefab' ? project.prefabs : project.objects;
  c.name = uniqueName(o.name, list);
  if (sel.kind === 'object') { c.tf.x += 16; c.tf.y += 16; }
  list.splice(list.indexOf(o) + 1, 0, c);
  sel = { kind: sel.kind, id: c.id };
  changed();
}

function deleteSelected() {
  if (play) return;
  const o = findSelected();
  if (!o) return;
  record();
  if (sel.kind === 'prefab') project.prefabs = project.prefabs.filter((x) => x !== o);
  else project.objects = project.objects.filter((x) => x !== o);
  sel = null;
  changed();
}

function addObject(kind) {
  if (play) return;
  record();
  const c = scene.cam;
  const names = { empty: 'GameObject', rect: 'Square', circle: 'Circle', text: 'Text' };
  const o = P.newObject(project.nextId++, uniqueName(names[kind], project.objects), Math.round(c.x / 8) * 8, Math.round(c.y / 8) * 8);
  if (kind === 'rect' || kind === 'circle') {
    o.shape = P.COMPONENTS.shape.make();
    o.shape.kind = kind === 'circle' ? 1 : 0;
    o.shape.color = kind === 'circle' ? 0xfbbf24 : 0x60a5fa;
  }
  if (kind === 'text') o.label = P.COMPONENTS.label.make();
  project.objects.push(o);
  sel = { kind: 'object', id: o.id };
  changed();
}

// ================= インスペクター =================
const inspector = new Inspector($('inspector'), {
  onEdit: (path, value, final) => editPaths({ [path]: value }, final),
  onAddComponent: (key) => {
    const o = findSelected();
    if (!o || o[key]) return;
    record();
    o[key] = P.COMPONENTS[key].make(o);
    changed();
  },
  onRemoveComponent: (key) => {
    const o = findSelected();
    if (!o) return;
    record();
    delete o[key];
    changed();
  },
  onAddScript: (name) => {
    const o = findSelected();
    if (!o) return;
    record();
    o.scripts.push({ name, fields: {} });
    changed();
  },
  onRemoveScript: (i) => {
    const o = findSelected();
    if (!o) return;
    record();
    o.scripts.splice(i, 1);
    changed();
  },
  onFitCollider: () => {
    const o = findSelected();
    if (!o?.shape || !o.col) return;
    record();
    Object.assign(o.col, { kind: o.shape.kind, w: o.shape.w, h: o.shape.h });
    changed();
  },
  onMakePrefab: () => {
    const o = findSelected();
    if (!o) return;
    record();
    const p = P.clone(o);
    p.id = project.nextId++;
    p.name = uniqueName(o.name, project.prefabs);
    project.prefabs.push(p);
    changed();
    log('info', `プレハブ「${p.name}」を作りました。スクリプトから Instantiate("${p.name}", 位置) で作れます`);
  },
  onPlacePrefab: () => {
    const p = findSelected();
    if (p && sel.kind === 'prefab') placePrefab(p.name, Math.round(scene.cam.x / 8) * 8, Math.round(scene.cam.y / 8) * 8);
  },
  onOpenScript: (name) => {
    const s = project.scripts.find((x) => P.className(x.name) === name);
    if (s) openScript(s.name);
    else log('warn', `スクリプト ${name} が Project にありません`);
  },
  onNewScript: () => newScript(true),
});

function renderInspector() {
  if (play) {
    if (!play.selId) inspector.show(null, '再生中です。ヒエラルキーでオブジェクトを選ぶと、いまの値を見たり変えたりできます。');
    else if (!play.selected) inspector.show(null, play.list.some((o) => o.id === play.selId) || !play.list.length ? '読み込み中…' : 'このオブジェクトはもうありません（Destroy された？）');
    else inspector.show({ mode: 'runtime', obj: play.selected, meta: project.meta, scriptNames: scriptNames(), lang });
    return;
  }
  const o = findSelected();
  if (!o) {
    inspector.show(null, 'scene-settings');
    sceneSettings();
    return;
  }
  inspector.show({ mode: sel.kind, obj: o, meta: project.meta, scriptNames: scriptNames(), lang });
}

// 何も選んでいないとき: シーンの設定
function sceneSettings() {
  const root = $('inspector');
  let box = root.querySelector('.scene-settings');
  if (!box) {
    const color = el('input', { type: 'color' });
    color.addEventListener('input', () => {
      if (!pendingUndo) pendingUndo = sceneState();
      project.background = Number.parseInt(color.value.slice(1), 16);
      scene.invalidate();
      saveSoon();
    });
    color.addEventListener('change', () => { if (pendingUndo) { undoStack.push(pendingUndo); redoStack = []; pendingUndo = null; } });
    box = el('section', { class: 'comp scene-settings' },
      el('header', {}, el('span', { class: 'cicon' }, '◎'), el('span', { class: 'ctitle' }, 'シーン')),
      el('div', { class: 'rows' },
        el('span', { class: 'field-label' }, '背景色'), color,
        el('p', { class: 'note' }, 'ゲーム画面は 480 × 360。オブジェクトを選ぶと、ここにその中身が出ます。')));
    root.replaceChildren(box);
  }
  box.querySelector('input[type=color]').value = '#' + (project.background >>> 0).toString(16).padStart(6, '0').slice(-6);
}

// ================= プロジェクト（スクリプトとプレハブ） =================
function renderProject() {
  const ext = LANGS[lang].ext;
  const scripts = project.scripts.map((s, i) => el('li', { class: activeTab === `code:${s.name}` ? 'sel' : '' },
    el('span', { class: `ico ${ext}` }, ext === 'cs' ? 'C#' : '++'),
    el('span', { class: 'name', title: 'クリックで開く', onclick: () => openScript(s.name) }, s.name),
    el('span', { class: 'ops' },
      lang === 'cpp' ? el('button', { type: 'button', title: '上へ', onclick: () => moveScript(i, -1) }, '↑') : null,
      lang === 'cpp' ? el('button', { type: 'button', title: '下へ', onclick: () => moveScript(i, 1) }, '↓') : null,
      el('button', { type: 'button', title: '名前を変える', onclick: () => renameScript(s.name) }, '✎'),
      el('button', { type: 'button', title: '削除', onclick: () => deleteScript(s.name) }, '🗑'))));
  if (!scripts.length) scripts.push(el('li', { class: 'empty' }, '＋ でスクリプトを作ります'));
  $('scriptList').replaceChildren(...scripts);

  const prefabs = project.prefabs.map((p) => el('li', {
    class: sel?.kind === 'prefab' && sel.id === p.id && !play ? 'sel' : '', draggable: 'true',
    ondragstart: (e) => { e.dataTransfer.setData('text/x-prefab', p.name); e.dataTransfer.effectAllowed = 'copy'; },
  },
  el('span', { class: 'ico pf' }, '◆'),
  el('span', { class: 'name', title: 'クリックでインスペクターに出す。シーンへドラッグで置く', onclick: () => !play && select({ kind: 'prefab', id: p.id }) }, p.name),
  el('span', { class: 'ops' },
    el('button', { type: 'button', title: 'シーンに置く', onclick: () => placePrefab(p.name, Math.round(scene.cam.x / 8) * 8, Math.round(scene.cam.y / 8) * 8) }, '＋'),
    el('button', { type: 'button', title: '削除', onclick: () => { if (play) return; record(); project.prefabs = project.prefabs.filter((x) => x !== p); if (sel?.id === p.id) sel = null; changed(); } }, '🗑'))));
  if (!prefabs.length) prefabs.push(el('li', { class: 'empty' }, 'オブジェクトを選んで「プレハブにする」'));
  $('prefabList').replaceChildren(...prefabs);
  $('newPrefabBtn').disabled = !!play;
}

function placePrefab(name, x, y) {
  if (play) return;
  const p = project.prefabs.find((q) => q.name === name);
  if (!p) return;
  record();
  const o = P.clone(p);
  o.id = project.nextId++;
  o.name = uniqueName(p.name, project.objects);
  o.tf.x = x;
  o.tf.y = y;
  delete o.prefab;
  project.objects.push(o);
  sel = { kind: 'object', id: o.id };
  changed();
}

function askScriptName(message, initial = '') {
  for (;;) {
    const v = prompt(message, initial);
    if (v === null) return null;
    const name = v.trim().replace(/\.(cs|cpp)$/, '');
    if (!P.validName(name)) { alert('英字で始まる、英数字と _ だけの名前にします（例: Player, EnemySpawner）'); initial = name; continue; }
    if (scriptNames().includes(name)) { alert(`${name} はもうあります`); initial = name; continue; }
    return name;
  }
}

function newScript(attach = false) {
  const name = askScriptName('スクリプトの名前（クラス名になります）', 'NewScript');
  if (!name) return;
  const file = `${name}.${LANGS[lang].ext}`;
  project.scripts.push({ name: file, code: P.scriptTemplate(lang, name) });
  if (attach && !play) {
    const o = findSelected();
    if (o) { record(); o.scripts.push({ name, fields: {} }); }
  }
  changed();
  openScript(file);
}

function renameScript(file) {
  const old = P.className(file);
  const name = askScriptName(`${file} の新しい名前`, old);
  if (!name || name === old) return;
  const s = project.scripts.find((x) => x.name === file);
  if (codeFile === file) { states.delete(file); codeFile = null; }
  s.code = s.code.replace(new RegExp(`\\b${old}\\b`, 'g'), name);
  s.name = `${name}.${LANGS[lang].ext}`;
  for (const o of [...project.objects, ...project.prefabs]) for (const b of o.scripts) if (b.name === old) b.name = name;
  if (project.meta[old]) { project.meta[name] = project.meta[old]; delete project.meta[old]; }
  states.delete(file);
  openTabs = openTabs.map((t) => (t === file ? s.name : t));
  if (activeTab === `code:${file}`) activeTab = `code:${s.name}`;
  changed();
  if (activeTab === `code:${s.name}`) showTab(activeTab);
  log('info', `${file} を ${s.name} にしました（クラス名と、付いているオブジェクトも変えました）`);
}

function deleteScript(file) {
  if (!confirm(`${file} を削除しますか？（元に戻せません）`)) return;
  project.scripts = project.scripts.filter((s) => s.name !== file);
  states.delete(file);
  closeTab(file);
  changed();
}

function moveScript(i, d) {
  const j = i + d;
  if (j < 0 || j >= project.scripts.length) return;
  [project.scripts[i], project.scripts[j]] = [project.scripts[j], project.scripts[i]];
  changed();
}

// ================= タブ（シーン・ゲーム・コード・API） =================
let activeTab = 'scene';
let openTabs = []; // 開いているスクリプトのファイル名
const states = new Map(); // ファイル名 → EditorState（元に戻すの履歴をタブごとに持つ）
let codeFile = null;

function renderTabs() {
  openTabs = openTabs.filter((f) => project.scripts.some((s) => s.name === f));
  const fixed = [['scene', '# シーン'], ['game', '▶ ゲーム']];
  const btns = fixed.map(([id, label]) => el('button', { type: 'button', role: 'tab', class: activeTab === id ? 'on' : '', onclick: () => showTab(id) }, label));
  for (const f of openTabs) {
    const s = project.scripts.find((x) => x.name === f);
    const dirty = compiledCode.has(f) ? compiledCode.get(f) !== s.code : false;
    btns.push(el('button', { type: 'button', role: 'tab', class: activeTab === `code:${f}` ? 'on' : '', onclick: () => showTab(`code:${f}`), title: dirty ? 'コンパイルしてから変わっています（Ctrl + S）' : f },
      el('span', { class: dirty ? 'dirty' : '' }, f),
      el('span', { class: 'x', title: '閉じる', onclick: (e) => { e.stopPropagation(); closeTab(f); } }, '×')));
  }
  btns.push(el('button', { type: 'button', role: 'tab', class: activeTab === 'api' ? 'on' : '', onclick: () => showTab('api') }, '? API'));
  $('centerTabs').replaceChildren(...btns);
}

function showTab(id) {
  if (id.startsWith('code:') && !project.scripts.some((s) => `code:${s.name}` === id)) id = 'scene';
  if (codeFile && activeTab.startsWith('code:')) states.set(codeFile, view.state);
  activeTab = id;
  const kind = id.startsWith('code:') ? 'code' : id;
  for (const v of document.querySelectorAll('.center .view')) v.hidden = v.dataset.view !== kind;
  if (kind === 'code') {
    const file = id.slice(5);
    if (codeFile !== file) {
      codeFile = file;
      const s = project.scripts.find((x) => x.name === file);
      if (!states.has(file)) states.set(file, makeState(s.code));
      view.setState(states.get(file));
    }
    requestAnimationFrame(() => view.focus());
  }
  if (kind === 'game') fitGame();
  if (kind === 'scene') scene.invalidate();
  if (kind === 'api') renderApi($('apiView'), lang);
  renderTabs();
  renderProject();
}

function openScript(file, line, col) {
  if (!openTabs.includes(file)) openTabs.push(file);
  showTab(`code:${file}`);
  if (line) jumpTo(line, col);
}

function closeTab(file) {
  openTabs = openTabs.filter((f) => f !== file);
  if (codeFile === file) { states.set(file, view.state); codeFile = null; }
  if (activeTab === `code:${file}`) showTab(openTabs.length ? `code:${openTabs.at(-1)}` : 'scene');
  else renderTabs();
}

// ================= コードエディタ =================
function makeState(doc) {
  return EditorState.create({
    doc,
    extensions: [
      lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), drawSelection(), history(),
      indentOnInput(), bracketMatching(), closeBrackets(), highlightSelectionMatches(),
      autocompletion({ override: [completeAnyWord] }),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }), oneDark,
      LANGS[lang].mode(), indentUnit.of(LANGS[lang].indent),
      keymap.of([
        { key: 'Mod-s', run: () => { compileOnly(); return true; } },
        { key: 'Mod-p', run: () => { togglePlay(); return true; } },
        ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...completionKeymap, indentWithTab,
      ]),
      EditorView.updateListener.of((u) => {
        if (!u.docChanged || !codeFile) return;
        const s = project.scripts.find((x) => x.name === codeFile);
        if (!s) return;
        const wasDirty = compiledCode.has(s.name) && compiledCode.get(s.name) !== s.code;
        s.code = u.state.doc.toString();
        saveSoon();
        const dirty = compiledCode.has(s.name) && compiledCode.get(s.name) !== s.code;
        if (dirty !== wasDirty) renderTabs();
      }),
    ],
  });
}
const view = new EditorView({ parent: $('editor'), state: makeState('') });

function jumpTo(line, col = 1) {
  const doc = view.state.doc;
  if (line < 1 || line > doc.lines) return;
  const l = doc.line(line);
  const pos = Math.min(l.from + Math.max(col - 1, 0), l.to);
  view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
  view.focus();
}

// ================= コンソール =================
let consoleCount = { log: 0, warn: 0, error: 0 };
function log(kind, text, loc) {
  const ol = $('console');
  const last = ol.lastElementChild;
  if (last && last.dataset.kind === kind && last.dataset.text === text) {
    const n = +(last.dataset.n || 1) + 1;
    last.dataset.n = n;
    let badge = last.querySelector('.n');
    if (!badge) { badge = el('span', { class: 'n' }); last.prepend(badge); }
    badge.textContent = n;
  } else {
    const li = el('li', { class: kind });
    li.dataset.kind = kind;
    li.dataset.text = text;
    if (loc && project?.scripts.some((s) => s.name === loc.file)) {
      li.append(el('a', { title: 'クリックでその行へ', onclick: () => openScript(loc.file, loc.line, loc.col) }, text));
    } else li.textContent = text;
    ol.append(li);
    while (ol.children.length > 500) ol.firstElementChild.remove();
  }
  const k = kind === 'error' ? 'error' : kind === 'warn' ? 'warn' : 'log';
  consoleCount[k]++;
  $('consoleCounts').textContent = `ログ ${consoleCount.log} ・ 警告 ${consoleCount.warn} ・ エラー ${consoleCount.error}`;
  ol.scrollTop = ol.scrollHeight;
}
function clearConsole() {
  $('console').replaceChildren();
  consoleCount = { log: 0, warn: 0, error: 0 };
  $('consoleCounts').textContent = '';
}

// 再生中の出力（Debug.Log など）。途中で切れた行は次の分とつなぐ
let partial = '';
function output(text) {
  const lines = (partial + text).split('\n');
  partial = lines.pop();
  for (const l of lines) log('log', l);
}
function flushOutput() {
  if (partial) log('log', partial);
  partial = '';
}

// コンパイラのメッセージ → コンソール（C#: File.cs(12,5): error ..., C++: File.cpp:12:5: error: ...）
function logCompile(text) {
  let cur = null;
  const flush = () => { if (cur) log(cur.kind, cur.lines.join('\n'), cur.loc); cur = null; };
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    if (/^In file included from/.test(line)) continue;
    const cs = line.match(/^([\w.]+\.cs)\((\d+),(\d+)\): (error|warning) (.*)$/);
    const cc = line.match(/^(?:\.\/)?([\w.]+\.(?:cpp|h)):(\d+):(\d+): (error|warning|fatal error|note): (.*)$/);
    const m = cs || cc;
    if (m) {
      if (cc && m[4] === 'note' && cur) { cur.lines.push(line); continue; }
      flush();
      const kind = m[4].includes('error') ? 'error' : m[4] === 'warning' ? 'warn' : 'info';
      cur = { kind, lines: [line], loc: { file: m[1], line: +m[2], col: +m[3] } };
    } else if (cur && /^\s|^\d+ (error|warning)s? generated/.test(line)) {
      if (!/generated\.$/.test(line)) cur.lines.push(line); // C++ のエラーの下のコードと ^ の行
    } else {
      flush();
      if (/^\d+ (errors?|warnings?)( and \d+ \w+)? generated\.$/.test(line)) continue;
      log(/error/i.test(line) ? 'error' : /warning/i.test(line) ? 'warn' : 'log', line);
    }
  }
  flush();
}

// ================= コンパイルと再生 =================
function status(text, kind = '') {
  const s = $('status');
  s.textContent = text;
  s.title = text;
  s.className = 'status ' + kind;
}

// 結果: true ならコンパイルできた（project.meta も新しくなる）
async function compile() {
  const rt = runtimes[lang];
  const scripts = project.scripts.map((s) => ({ name: s.name, code: s.code }));
  status(`${rt.label} でコンパイルしています…`);
  const r = await rt.compile(scripts, (note) => status(note));
  if (r.log) logCompile(r.log);
  if (!r.ok) {
    status('コンパイルエラー', 'err');
    if (!r.log) log('error', 'コンパイルに失敗しました');
    return false;
  }
  project.meta = P.parseScripts(r.scripts ?? '');
  for (const s of scripts) compiledCode.set(s.name, s.code);
  if (!r.cached) {
    log('ok', `コンパイルしました（${Math.round(r.ms)} ms）`);
    // ファイル名とクラス名がそろっているか（そろっていないと、インスペクターで付けられない）
    for (const s of scripts) {
      const name = P.className(s.name);
      if (!project.meta[name]) log('warn', `${s.name} の中にスクリプトのクラス ${name} が見つかりません（ファイル名とクラス名をそろえます。${lang === 'cpp' ? 'REGISTER_SCRIPT も書きます' : 'Behaviour を継承します'}）`, { file: s.name, line: 1, col: 1 });
    }
  }
  // 付いているのに見つからないスクリプト
  for (const o of [...project.objects, ...project.prefabs]) {
    for (const b of o.scripts) if (!project.meta[b.name]) log('warn', `「${o.name}」に付いているスクリプト ${b.name} がありません`);
  }
  saveSoon();
  renderTabs();
  renderInspector();
  return true;
}

async function compileOnly() {
  if (busy) return;
  busy = true;
  updatePlayButtons();
  try {
    if (await compile()) status('コンパイルしました', 'run');
  } finally {
    busy = false;
    updatePlayButtons();
  }
}

async function startPlay() {
  if (play || busy) return;
  busy = true;
  updatePlayButtons();
  try { sounds.ensure(); } catch { /* 音が使えない環境 */ }
  if ($('clearOnPlay').checked) clearConsole();
  saveNow();
  try {
    if (!(await compile())) return;
    let handle;
    try {
      handle = await runtimes[lang].session();
    } catch (e) {
      log('error', e.timeout ? 'スクリプトの準備が終わりません（無限ループ？）' : String(e.message || e));
      status('起動できませんでした', 'err');
      return;
    }
    play = { session: null, list: [], selected: null, selId: sel?.kind === 'object' ? sel.id : 0, frame: null, paused: false, listKey: '' };
    play.session = new GameSession(handle, {
      onFrame: (cmds, strings) => {
        play.frame = { cmds, strings };
        drawGame(cmds, strings);
        scene.invalidate();
      },
      onOutput: output,
      onSnapshot: onSnapshot,
      onFps: (fps) => { if (!play?.paused) status(`再生中（${fps} fps）`, 'run'); },
      onStop: ({ error }) => {
        flushOutput();
        endPlay(false);
        if (error) {
          log('error', error);
          status('エラーで止まりました', 'err');
        }
      },
    }, () => input.take(), () => play?.selId ?? 0);
    document.body.classList.add('playing');
    $('playBanner').hidden = false;
    status('再生中', 'run');
    showTab('game');
    $('gameCanvas').focus();
    play.session.load(P.toSceneText(project), (Math.random() * 2 ** 31) | 0);
    renderHierarchy();
    renderProject();
    renderInspector();
  } finally {
    busy = false;
    updatePlayButtons();
  }
}

function onSnapshot(text) {
  if (!play) return;
  const snap = P.parseSnapshot(text);
  const key = JSON.stringify(snap.list);
  if (key !== play.listKey) {
    play.listKey = key;
    play.list = snap.list;
    renderHierarchy();
  }
  play.selected = snap.selected && snap.selected.id === play.selId ? snap.selected : null;
  renderInspector();
  scene.invalidate();
}

function endPlay(stopSession = true) {
  if (!play) return;
  if (stopSession) play.session.stop();
  flushOutput();
  play = null;
  document.body.classList.remove('playing');
  $('playBanner').hidden = true;
  input.down = 0;
  renderHierarchy();
  renderProject();
  renderInspector();
  scene.invalidate();
  updatePlayButtons();
}

function stopPlay() {
  if (!play) return;
  endPlay(true);
  status('停止しました（再生中の変更は元に戻りました）');
  showTab('scene');
}

function togglePlay() {
  if (play) stopPlay();
  else startPlay();
}

function togglePause() {
  if (!play) return;
  play.paused = !play.paused;
  play.session.setPaused(play.paused);
  status(play.paused ? '一時停止中（⏭ で 1 フレームずつ進めます）' : '再生中', play.paused ? '' : 'run');
  if (play.paused) play.session.requestSnapshot();
  updatePlayButtons();
}

function updatePlayButtons() {
  const pb = $('playBtn');
  pb.textContent = play ? '■' : '▶';
  pb.title = play ? '停止（Ctrl + P）' : '再生（Ctrl + P）';
  pb.classList.toggle('on', !!play);
  pb.classList.toggle('busy', busy);
  pb.disabled = busy;
  $('pauseBtn').disabled = !play;
  $('pauseBtn').classList.toggle('on', !!play?.paused);
  $('stepBtn').disabled = !play?.paused;
}

// ================= ゲーム画面 =================
const gameCanvas = $('gameCanvas');
const gctx = gameCanvas.getContext('2d');
let lastFrame = null;

function fitGame() {
  const wrap = $('screenWrap');
  const r = wrap.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const k = Math.min(r.width / WIDTH, r.height / HEIGHT);
  const w = Math.floor(WIDTH * k), h = Math.floor(HEIGHT * k);
  gameCanvas.style.width = `${w}px`;
  gameCanvas.style.height = `${h}px`;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  gameCanvas.width = Math.round(w * dpr);
  gameCanvas.height = Math.round(h * dpr);
  redrawGame();
}
new ResizeObserver(fitGame).observe($('screenWrap'));

function drawGame(cmds, strings) {
  lastFrame = { cmds, strings };
  const k = gameCanvas.width / WIDTH;
  gctx.setTransform(k, 0, 0, k, 0, 0);
  render(gctx, cmds, strings, sounds);
}
function redrawGame() {
  const k = gameCanvas.width / WIDTH;
  gctx.setTransform(k, 0, 0, k, 0, 0);
  if (lastFrame) { render(gctx, lastFrame.cmds, lastFrame.strings, null); return; }
  gctx.fillStyle = '#111827';
  gctx.fillRect(0, 0, WIDTH, HEIGHT);
  gctx.fillStyle = '#9ca3af';
  gctx.font = '16px system-ui, sans-serif';
  gctx.textAlign = 'center';
  gctx.textBaseline = 'middle';
  gctx.fillText('上の ▶ を押すと、ここでゲームが動きます', WIDTH / 2, HEIGHT / 2);
  gctx.textAlign = 'left';
}

// タッチ用ボタン
for (const b of $('touchpad').querySelectorAll('button[data-key]')) {
  const bit = KEY_NAMES.indexOf(b.dataset.key);
  const up = () => { b.classList.remove('held'); input.release(bit); };
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { b.setPointerCapture(e.pointerId); } catch { /* 指が離れたあとなど */ }
    b.classList.add('held');
    try { sounds.ensure(); } catch { /* 無視 */ }
    input.press(bit);
  });
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
}

// ================= シーンビュー =================
const scene = new SceneView($('sceneCanvas'), {
  getObjects: () => (play || !project ? [] : project.objects),
  getBackground: () => project?.background ?? 0,
  getSelected: () => (play ? play.selId : sel?.kind === 'object' ? sel.id : 0),
  getRuntimeSelected: () => play?.selected ?? null,
  onSelect: (id) => select(id ? { kind: 'object', id } : null),
  onEdit: (id, changes, final) => editPaths(changes, final),
  onDropPrefab: (name, x, y) => placePrefab(name, x, y),
  isPlaying: () => !!play,
  getFrame: () => play?.frame ?? null,
  snap: () => $('snapChk').checked,
  gizmos: () => $('gizmoChk').checked,
});
$('zoomIn').addEventListener('click', () => scene.zoomBy(1.25));
$('zoomOut').addEventListener('click', () => scene.zoomBy(0.8));
$('zoomFit').addEventListener('click', () => scene.fit());
$('gizmoChk').addEventListener('change', () => scene.invalidate());

// ================= メニュー =================
function menu(button, box, items) {
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!box.hidden) { box.hidden = true; return; }
    box.replaceChildren(...items().map((it) => {
      if (it === '-') return el('div', { class: 'sep' });
      if (typeof it === 'string') return el('div', { class: 'label' }, it);
      return el('button', { type: 'button', onclick: () => { box.hidden = true; it.run(); } }, it.label, it.note ? el('small', {}, it.note) : null);
    }));
    placeMenu(box, button);
    const close = (ev) => {
      if (box.contains(ev.target) || ev.target === button) return;
      box.hidden = true;
      document.removeEventListener('pointerdown', close, true);
    };
    document.addEventListener('pointerdown', close, true);
  });
}

menu($('addObjBtn'), $('addObjMenu'), () => [
  { label: '空のオブジェクト', note: '位置だけ。スクリプトを付けて使う', run: () => addObject('empty') },
  { label: '四角', run: () => addObject('rect') },
  { label: '円', run: () => addObject('circle') },
  { label: 'テキスト', run: () => addObject('text') },
]);

menu($('fileBtn'), $('fileMenu'), () => [
  'サンプルを開く（今のプロジェクトは置きかわります）',
  ...SAMPLES.map((s) => ({ label: s.title, note: s.note, run: () => openSample(s.id) })),
  '-',
  { label: '新しい空のプロジェクト', run: () => { if (confirmReplace()) setProject(P.emptyProject(lang)); } },
  '-',
  { label: 'ファイルに書き出す（.json）', run: exportProject },
  { label: 'ファイルから読み込む…', run: () => $('importFile').click() },
]);

function confirmReplace() {
  return confirm(`今の ${LANGS[lang].name} のプロジェクトは置きかわります（元に戻せません）。よろしいですか？\n残したいときは先に「ファイルに書き出す」を使ってください。`);
}

async function openSample(id, ask = true) {
  const entry = SAMPLES.find((s) => s.id === id);
  if (!entry || (ask && !confirmReplace())) return;
  try {
    setProject(await P.loadSample(entry, lang));
    log('info', `サンプル「${entry.title}」を開きました。▶ で再生できます。${entry.note}`);
  } catch (e) {
    log('error', String(e.message || e));
  }
}

function exportProject() {
  const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `game-${project.sample || 'project'}-${lang}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

$('importFile').addEventListener('change', async () => {
  const f = $('importFile').files[0];
  $('importFile').value = '';
  if (!f) return;
  try {
    const p = JSON.parse(await f.text());
    if (p?.version !== 2 || !Array.isArray(p.objects) || !Array.isArray(p.scripts)) throw new Error('ゲーム開発道場のプロジェクトではないようです');
    if (p.lang && p.lang !== lang) await switchLang(p.lang);
    if (!confirmReplace()) return;
    setProject({ ...p, lang });
    log('info', `${f.name} を読み込みました`);
  } catch (e) {
    log('error', `読み込めませんでした: ${e.message}`);
  }
});

// ================= 言語とプロジェクトの切りかえ =================
function setProject(p) {
  if (play) endPlay(true);
  project = p;
  project.meta ??= {};
  sel = null;
  undoStack = [];
  redoStack = [];
  pendingUndo = null;
  states.clear();
  compiledCode.clear();
  codeFile = null;
  openTabs = project.scripts.length ? [project.scripts[0].name] : [];
  activeTab = 'scene';
  lastFrame = null;
  redrawGame();
  saveNow();
  changed();
  showTab('scene');
  scene.fit();
}

async function switchLang(l) {
  if (play) endPlay(true);
  saveNow();
  lang = l;
  localStorage.setItem(STORE + 'lang', l);
  document.body.classList.toggle('lang-cpp', l === 'cpp');
  for (const b of $('langTabs').querySelectorAll('button')) b.classList.toggle('on', b.dataset.lang === l);
  const stored = loadStored(l);
  if (stored) setProject(stored);
  else await openSample(SAMPLES[0].id, false);
  status(`${LANGS[l].name} のプロジェクト。▶ で再生します`);
}

for (const b of $('langTabs').querySelectorAll('button')) b.addEventListener('click', () => b.dataset.lang !== lang && switchLang(b.dataset.lang));

// ================= ボタンとキー =================
$('playBtn').addEventListener('click', togglePlay);
$('pauseBtn').addEventListener('click', togglePause);
$('stepBtn').addEventListener('click', () => play?.session.step());
$('mute').addEventListener('change', () => { sounds.muted = $('mute').checked; });
$('upBtn').addEventListener('click', () => moveSelected(-1));
$('downBtn').addEventListener('click', () => moveSelected(1));
$('dupBtn').addEventListener('click', duplicateSelected);
$('delBtn').addEventListener('click', deleteSelected);
$('newScriptBtn').addEventListener('click', () => newScript(false));
$('newPrefabBtn').addEventListener('click', () => {
  if (play) return;
  record();
  const p = P.newObject(project.nextId++, uniqueName('Prefab', project.prefabs), 0, 0);
  p.shape = P.COMPONENTS.shape.make();
  project.prefabs.push(p);
  sel = { kind: 'prefab', id: p.id };
  changed();
});
$('clearConsole').addEventListener('click', clearConsole);

const typing = (t) => t.closest?.('input, textarea, select, .cm-editor');
addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'p') { e.preventDefault(); if (e.shiftKey) togglePause(); else togglePlay(); return; }
  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); compileOnly(); return; }
  if (typing(e.target) || e.target === gameCanvas) return;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelected(); return; }
  if (e.key === 'Delete' || (e.key === 'Backspace' && e.target === $('sceneCanvas'))) { e.preventDefault(); deleteSelected(); return; }
  if (e.key.toLowerCase() === 'f' && !mod && activeTab === 'scene') scene.focusSelected();
});

// スマホ: パネルのタブ
function showMobilePanel(name) {
  for (const p of document.querySelectorAll('.panel:not(.center)')) p.classList.toggle('m-hidden', p.dataset.panel !== name);
  for (const b of $('mobileTabs').querySelectorAll('button')) b.classList.toggle('on', b.dataset.panel === name);
}
for (const b of $('mobileTabs').querySelectorAll('button')) b.addEventListener('click', () => showMobilePanel(b.dataset.panel));
showMobilePanel('hierarchy');

// ================= はじめ =================
updatePlayButtons();
switchLang(lang);
