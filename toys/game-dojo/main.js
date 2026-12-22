// エディタ全体の組み立て: プロジェクトの状態・ヒエラルキー・プロジェクト・コンソール・タブ（シーン/ゲーム/コード/API）・再生
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection,
  EditorState, defaultKeymap, history, historyKeymap, indentWithTab,
  indentOnInput, bracketMatching, syntaxHighlighting, defaultHighlightStyle, indentUnit, StreamLanguage,
  autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, completeAnyWord,
  searchKeymap, highlightSelectionMatches, cpp, csharp, oneDark,
} from './vendor/codemirror.js';
import { AnimEditor } from './animeditor.js';
import { runtimes, GameSession, Input, Sounds, dataToBytes, render, KEY_NAMES, WIDTH, HEIGHT, setScreen, readStats, drawStats, setImages, onImagesLoaded, readPad, keyIndexOf } from './runtime.js';
import * as P from './project.js';
import * as T from './tree.js';
import { SceneView } from './sceneview.js';
import { SceneView3D, VIEW_MODES } from './sceneview3d.js';
import { Renderer3D } from './render3d.js';
import { Inspector, placeMenu } from './inspector.js';
import { SAMPLES } from './samples/index.js';
import { renderApi } from './api.js';
import { ContentBrowser } from './contentbrowser.js';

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
let sel = null; // { kind: 'object' | 'prefab', id }（主に選んでいるもの。インスペクターに出る）
let multi = []; // 選んでいるオブジェクトの id（ヒエラルキー・シーンで複数選べる。sel が object なら sel.id も入る）
let bottomTab = 'content'; // 下のパネルで見ているタブ
let mobilePanel = 'hierarchy'; // スマホで見ているパネル
let renaming = null; // { kind: 'object', id } ヒエラルキーで名前を書きかえ中（シーン・スクリプト・プレハブはコンテンツブラウザが持つ）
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
    return P.migrate(JSON.parse(localStorage.getItem(STORE + l) || 'null'));
  } catch {
    return null;
  }
}

// ================= セーブ（スクリプトの Save.SetInt など。再生を止めても残す） =================
// 言語ごとに 1 つ。プロジェクトのファイルには入れない（本物のエディタでも、セーブはプロジェクトの外に置かれる）
let saveData = {};
const saveKey = (l) => `${STORE}save:${l}`;
function loadSaveData(l) {
  try {
    const v = JSON.parse(localStorage.getItem(saveKey(l)) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}
function storeSave() {
  try {
    localStorage.setItem(saveKey(lang), JSON.stringify(saveData));
  } catch (e) {
    log('warn', `セーブをこのブラウザに保存できませんでした: ${e.message}`);
  }
  renderSave();
}
function setSaveValue(key, value) {
  saveData[key] = String(value);
  storeSave();
  play?.session.setSave('s', key, value);
}
function deleteSaveValue(key) {
  delete saveData[key];
  storeSave();
  play?.session.setSave('d', key);
}
function clearSave(quiet = false) {
  if (!Object.keys(saveData).length) return;
  saveData = {};
  storeSave();
  play?.session.setSave('c');
  if (quiet) log('info', '前のゲームのセーブを消しました');
}
// スロットの番号、スロットの中のキーの順
const saveOrder = (a, b) => { const x = P.saveSlotOf(a), y = P.saveSlotOf(b); return x.slot - y.slot || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0); };
function deleteSaveSlot(slot) {
  const keys = Object.keys(saveData).filter((k) => P.saveSlotOf(k).slot === slot);
  if (!keys.length) return;
  for (const k of keys) { delete saveData[k]; play?.session.setSave('d', k); }
  storeSave();
}
function renderSaveSlots() {
  const sel = $('saveSlotSel');
  const used = new Set(Object.keys(saveData).map((k) => P.saveSlotOf(k).slot));
  const list = [...new Set([...Array(10).keys(), ...used])].sort((a, b) => a - b);
  const cur = sel.value === '' ? '0' : sel.value;
  if (sel.dataset.list !== list.join(',')) {
    sel.dataset.list = list.join(',');
    sel.replaceChildren(...list.map((n) => el('option', { value: String(n) }, `スロット ${n}${used.has(n) ? '' : '（空）'}`)));
  } else for (const o of sel.options) o.textContent = `スロット ${o.value}${used.has(+o.value) ? '' : '（空）'}`;
  sel.value = list.includes(+cur) ? cur : '0';
}
function renderSave() {
  renderSaveSlots();
  const ul = $('saveList');
  const keys = Object.keys(saveData).sort(saveOrder);
  // 書いている途中の欄は、こわさない
  if (ul.contains(document.activeElement) && ul.dataset.keys === keys.join('\n')) {
    for (const input of ul.querySelectorAll('input[data-key]')) if (input !== document.activeElement) input.value = saveData[input.dataset.key];
    return;
  }
  ul.dataset.keys = keys.join('\n');
  const items = [];
  const slots = [...new Set(keys.map((k) => P.saveSlotOf(k).slot))];
  const many = slots.length > 1 || slots[0] > 0; // スロット 0 だけなら見出しは出さない（今までと同じ見た目）
  let lastSlot = -1;
  for (const k of keys) {
    const { slot, key } = P.saveSlotOf(k);
    if (many && slot !== lastSlot) {
      lastSlot = slot;
      const n = keys.filter((x) => P.saveSlotOf(x).slot === slot).length;
      items.push(el('li', { class: 'slot', 'data-slot': slot }, el('span', { class: 'key' }, `スロット ${slot}（${n} 個）`),
        el('button', { type: 'button', title: `スロット ${slot} の値を全部消す`, onclick: () => { if (confirm(`スロット ${slot} の値を全部消しますか？（元に戻せません）`)) deleteSaveSlot(slot); } }, 'スロットを消す')));
    }
    const input = el('input', { value: saveData[k], 'data-key': k, spellcheck: 'false', 'aria-label': `${key} の値（スロット ${slot}）` });
    input.addEventListener('change', () => setSaveValue(k, input.value));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    items.push(el('li', { title: many ? `スロット ${slot}: ${key}` : key }, el('span', { class: 'key' }, key), input,
      el('button', { type: 'button', title: `${key} を消す`, onclick: () => deleteSaveValue(k) }, '×')));
  }
  if (!items.length) items.push(el('li', { class: 'empty' }, 'まだありません（Save.SetInt などで書くとここに出ます）'));
  ul.replaceChildren(...items);
  $('clearSaveBtn').disabled = !keys.length;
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
    log('warn', `このブラウザに保存できませんでした: ${e.message}${project.images?.length || project.sounds?.length ? '（画像や音が大きすぎるかもしれません。小さいものにするか、JSON に書き出しておきます）' : ''}`);
  }
}
addEventListener('beforeunload', saveNow);

// 元に戻す（シーンとプレハブと、コンテンツブラウザのフォルダ。コードはエディタ自身の「元に戻す」を使う）
const sceneState = () => JSON.stringify({ scenes: project.scenes, scene: project.scene, screen: project.screen ?? null, gameMode: project.gameMode ?? null, prefabs: project.prefabs, nextId: project.nextId, inputs: project.inputs,
  folders: project.folders, layers: project.layers, collision: project.collision, scriptFolders: project.scripts.map((x) => [x.name, x.folder || '']),
  anims: project.anims, images: project.images.map(({ data, ...m }) => m), sounds: (project.sounds ?? []).map(({ data, ...m }) => m) });
// 画像と音の中身（data）は imageData に取っておく（記録が大きくならないように。uid でさす）
function record() {
  undoStack.push(sceneState());
  if (undoStack.length > 200) undoStack.shift();
  redoStack = [];
}
function restore(state) {
  const { scriptFolders, images, sounds: soundList, ...rest } = JSON.parse(state);
  Object.assign(project, rest);
  if (!project.screen) delete project.screen; // 480 × 360 にもどしたとき
  if (!project.gameMode) delete project.gameMode;
  if (images) project.images = images.filter((m) => imageData.has(m.uid)).map((m) => ({ ...m, data: imageData.get(m.uid) }));
  if (soundList) project.sounds = soundList.filter((m) => imageData.has(m.uid)).map((m) => ({ ...m, data: imageData.get(m.uid) }));
  for (const [name, folder] of scriptFolders ?? []) { const x = project.scripts.find((q) => q.name === name); if (x) x.folder = folder; }
  if (sel && (sel.kind === 'anim' ? !findAnim(sel.name) : !findSelected())) sel = null;
  multi = multi.filter((id) => findObject(id));
  if (sel?.kind === 'object' && !multi.includes(sel.id)) multi = [sel.id];
  if (sel?.kind !== 'object') multi = [];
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
const findSelected = () => (!sel ? null : sel.kind === 'prefab' ? findPrefab(sel.id) : sel.kind === 'anim' ? null : findObject(sel.id));
const findAnim = (name) => project.anims.find((a) => a.name === name);
// 選んでいるオブジェクトの id（再生中は 1 つまで）
const selectedIds = () => (play ? (play.selId ? [play.selId] : []) : sel?.kind === 'object' ? multi : []);
// 選んでいるオブジェクト（ヒエラルキーの順）
const selectedObjects = () => { const ids = selectedIds(); return play ? [] : project.objects.filter((o) => ids.includes(o.id)); };
// インスペクターで変えるもの: 選んでいるもの全部（primary が先頭）。1 つならそれだけ
const editTargets = () => {
  const o = findSelected();
  if (!o) return [];
  if (play || sel?.kind !== 'object' || multi.length < 2) return [o];
  return [o, ...selectedObjects().filter((x) => x !== o)];
};
// 付けられるスクリプト: ファイル名のクラスと、最後のコンパイルで見つかったクラス
const scriptNames = () => [...new Set([...project.scripts.map((s) => P.className(s.name)), ...Object.keys(project.meta ?? {})])];

// 3D のプロジェクトで、2D の画面に重ねるもの（Shape・Label だけで、3D の部品がないもの）
const isHud = (o) => !!(o.shape || o.label || o.spr || o.bar) && !o.mesh && !o.light && !o.cam;
const is3dProject = () => P.dimOf(project) === 3;
// シーンビューに出すもの: 2D のプロジェクトは全部。3D は、「# シーン」タブに 3D のもの、「# 2D（画面）」タブに重ねるもの
const objects2d = () => (is3dProject() ? project.objects.filter(isHud) : project.objects);
const objects3d = () => project.objects.filter((o) => !isHud(o));
// 複製したものを少しずらす
function nudge(o) {
  if (is3dProject() && !isHud(o)) o.tf.x += 1;
  else { o.tf.x += 16; o.tf.y += 16; }
}

function uniqueName(base, list) {
  const names = new Set(list.map((o) => o.name));
  if (!names.has(base)) return base;
  for (let i = 1; ; i++) if (!names.has(`${base} (${i})`)) return `${base} (${i})`;
}

// ================= 親子 =================
const byIdOf = (list = project.objects) => new Map(list.map((o) => [o.id, o]));
const collapsed = new Set(); // ヒエラルキーで畳んでいるオブジェクトの id
const round4 = (v) => Math.round(v * 10000) / 10000 || 0;
const TF_KEYS = ['x', 'y', 'z', 'rot', 'rx', 'ry', 'sx', 'sy', 'sz'];
const activeIn = (byId, o) => { for (let x = o; x; x = x.parent ? byId.get(x.parent) : null) if (!x.active) return false; return true; };
// 見た目（ワールドの位置・回転・大きさ）を保ったまま、親を parentId（0 で親なし）にする
function setParentKeep(o, parentId, byId) {
  const w = T.worldTf(byId, o);
  if (parentId) o.parent = parentId; else delete o.parent;
  const l = T.localTf(byId, parentId, w, parentId ? null : o);
  for (const k of TF_KEYS) o.tf[k] = round4(l[k]);
}
// 複製したオブジェクト（親のあとに子孫が並ぶ）に新しい id を付けて、その中の親の id もつけかえる
function reid(list) {
  const map = new Map();
  for (const o of list) { map.set(o.id, project.nextId); o.id = project.nextId++; }
  for (const o of list) if (o.parent && map.has(o.parent)) o.parent = map.get(o.parent);
  return list;
}
// o と子孫の複製（新しい id）
const cloneSubtree = (o) => reid(T.subtree(project.objects, o).map((x) => P.clone(x)));
// プレハブ（kids も）の複製（新しい id）。いちばん上を返す
function clonePrefab(p) {
  const c = P.clone(p);
  reid([c, ...(c.kids ?? [])]);
  return c;
}
// シーンビュー用: 子とアンカーのあるものは tf をワールドの値にした写し（active も親を見る。伸ばすものは幅・高さも画面に合わせる）
function worldView(list) {
  const byId = byIdOf();
  return list.map((o) => {
    if (o.parent) return { ...o, tf: T.worldTf(byId, o), active: activeIn(byId, o) };
    if (!T.anchorPoint(o)) return o;
    const v = { ...o, tf: T.worldTf(byId, o) };
    for (const k of ['shape', 'spr', 'bar']) if (o[k]) v[k] = { ...o[k], w: T.stretchW(o, o[k].w), h: T.stretchH(o, o[k].h) };
    return v;
  });
}
// シーンビューからのワールドの値の変更を、親から見た値にする（親がなければそのまま）
function toLocal(o, changes, byId = byIdOf()) {
  if (!o.parent) {
    // アンカーがあれば、アンカーの点からの位置にする
    const a = T.anchorPoint(o);
    if (!a) return changes;
    const out = { ...changes };
    if (out['tf.x'] !== undefined) out['tf.x'] = round4(+out['tf.x'] - a.x);
    if (out['tf.y'] !== undefined) out['tf.y'] = round4(+out['tf.y'] - a.y);
    return out;
  }
  const w = T.worldTf(byId, o);
  const out = {};
  let pos = false, rot = false, scl = false;
  for (const [path, v] of Object.entries(changes)) {
    const k = path.startsWith('tf.') ? path.slice(3) : null;
    if (!k || !TF_KEYS.includes(k)) { out[path] = v; continue; }
    w[k] = +v;
    if ('xyz'.includes(k)) pos = true; else if (k[0] === 's') scl = true; else rot = true;
  }
  const l = T.localTf(byId, o.parent, w);
  const put = (keys) => { for (const k of keys) out[`tf.${k}`] = round4(l[k]); };
  if (pos) put(['x', 'y', 'z']);
  if (rot) put(['rot', 'rx', 'ry']);
  if (scl) put(['sx', 'sy', 'sz']);
  return out;
}
// アンカー・伸ばすを変える。見た目の位置と大きさはそのまま（Position と、伸ばす向きの Size をつけかえる）
function setAnchor(anchor, stretch) {
  if (!play && multi.length > 1) {
    // 複数: それぞれの見た目を保って切りかえる（親のあるものは変えない）
    const objs = editTargets().filter((o) => !o.parent);
    if (!objs.length) return;
    record();
    for (const o of objs) for (const [p, v] of Object.entries(anchorChanges(o, anchor, stretch))) P.setPath(o, p, String(v));
    changed();
    return;
  }
  const o = play ? play.selected : findSelected();
  if (!o || o.parent) return;
  editPaths(anchorChanges(o, anchor, stretch), true);
}
function anchorChanges(o, anchor, stretch) {
  const { w: W, h: H } = P.screenOf(project);
  const before = T.anchorPoint(o) ?? { x: 0, y: 0 };
  const after = T.anchorPoint({ tf: { anchor, stretch } }) ?? { x: 0, y: 0 };
  const old = +o.tf.stretch || 0;
  const ch = { 'tf.anchor': anchor, 'tf.stretch': stretch,
    'tf.x': round4(o.tf.x + before.x - after.x), 'tf.y': round4(o.tf.y + before.y - after.y) };
  for (const k of ['shape', 'spr', 'bar']) {
    if (!o[k]) continue;
    if ((old ^ stretch) & 1) ch[`${k}.w`] = round4(o[k].w + (stretch & 1 ? -W : W));
    if ((old ^ stretch) & 2) ch[`${k}.h`] = round4(o[k].h + (stretch & 2 ? -H : H));
  }
  return ch;
}
// ヒエラルキーで兄弟（同じ親の子）の中の位置
function siblings(o) { return project.objects.filter((x) => (x.parent || 0) === (o.parent || 0)); }
// ドラッグしたものを、target の前（before）・後ろ（after）・子（inside）・いちばん外（root）へ。見た目の位置は保つ
function dropObjects(ids, target, where) {
  const byId = byIdOf();
  let objs = T.topmost(byId, ids.map((id) => byId.get(id)).filter(Boolean));
  const parentId = where === 'inside' ? target.id : where === 'root' ? 0 : (target.parent || 0);
  const parent = parentId ? byId.get(parentId) : null;
  if (parent) objs = objs.filter((o) => !T.isInside(byId, parent, o)); // 自分の子孫の中には入れられない
  if (where === 'before' || where === 'after') objs = objs.filter((o) => o !== target);
  if (!objs.length) return;
  const before = sceneState();
  for (const o of objs) if ((o.parent || 0) !== parentId) setParentKeep(o, parentId, byId);
  const list = project.objects.filter((o) => !objs.includes(o));
  const at = where === 'before' ? list.indexOf(target) : where === 'after' ? list.indexOf(target) + 1 : list.length;
  list.splice(at, 0, ...objs);
  project.objects = T.normalizeTree(list);
  if (sceneState() === before) return;
  undoStack.push(before);
  if (undoStack.length > 200) undoStack.shift();
  redoStack = [];
  if (parent) collapsed.delete(parent.id);
  changed();
}
// 選んでいるものを親から外す（いちばん外の、親のすぐ後ろへ）
function unparentSelected() {
  if (play) return;
  const byId = byIdOf();
  const objs = T.topmost(byId, selectedObjects()).filter((o) => o.parent);
  if (!objs.length) return;
  record();
  for (const o of objs) {
    let root = o;
    while (root.parent) root = byId.get(root.parent);
    setParentKeep(o, 0, byId);
    const list = project.objects.filter((x) => x !== o);
    const tree = T.subtree(list, root);
    list.splice(list.indexOf(tree[tree.length - 1]) + 1, 0, o);
    project.objects = T.normalizeTree(list);
  }
  changed();
}

// 何かが変わったら呼ぶ（保存して、全部かきなおす）
function changed() {
  P.syncFlipbooks(project);
  setImages(project.images);
  sounds.setClips(project.sounds);
  applyScreen();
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
      if (!play.touched.has(play.selId)) play.touched.set(play.selId, new Set());
      play.touched.get(play.selId).add(path);
      if (play.selected) P.setPath(play.selected, path, String(value));
    }
    scene.invalidate();
    if (final) play.session.requestSnapshot();
    return;
  }
  const objs = editTargets();
  if (!objs.length) return;
  if (Object.keys(changes).length) {
    if (!pendingUndo) pendingUndo = sceneState();
    for (const [path, value] of Object.entries(changes)) {
      for (const o of objs) {
        const p = P.pathFor(objs[0], o, path.split('@')[0]);
        if (p === null) continue;
        if (path.includes('@')) {
          // Vector の 1 成分だけ: まだ値がなければ、スクリプトの初めの値から
          const [, i, ...rest] = p.split('.');
          const b = o.scripts[+i], name = rest.join('.');
          if (b && b.fields[name] === undefined) {
            const d = (project.meta[b.name] ?? []).find((x) => x.name === name)?.def;
            if (d !== undefined) b.fields[name] = String(d);
          }
          P.setPath(o, `${p}@${path.split('@')[1]}`, String(value));
        } else P.setPath(o, p, String(value));
      }
    }
  }
  if (final && pendingUndo) {
    undoStack.push(pendingUndo);
    redoStack = [];
    pendingUndo = null;
  }
  saveSoon();
  scene.invalidate();
  // 決まったときは作り直しが要るか見る（Spatial を付けたら Min / Max の欄を出すなど。形が同じなら値を書きかえるだけ）
  if (final) renderInspector();
  else inspector.refresh();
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
    multi = next?.kind === 'object' ? [next.id] : [];
  }
  renderHierarchy();
  renderProject();
  renderInspector();
  scene.invalidate();
}

// 複数のオブジェクトを選ぶ。primary がインスペクターなどで「主に選んでいるもの」
function selectObjects(ids, primary) {
  if (play) return select(ids.length ? { kind: 'object', id: primary ?? ids[ids.length - 1] } : null);
  multi = [...new Set(ids)].filter((id) => findObject(id));
  sel = multi.length ? { kind: 'object', id: multi.includes(primary) ? primary : multi.includes(sel?.id) ? sel.id : multi[multi.length - 1] } : null;
  renderHierarchy();
  renderProject();
  renderInspector();
  scene.invalidate();
}

// ヒエラルキーでのクリック: そのまま / Ctrl で足す・外す / Shift で範囲
function clickObject(e, id) {
  if (play || !(e.ctrlKey || e.metaKey || e.shiftKey)) return select({ kind: 'object', id });
  const ids = selectedIds();
  if (e.shiftKey && sel?.kind === 'object') {
    const a = project.objects.findIndex((o) => o.id === sel.id), b = project.objects.findIndex((o) => o.id === id);
    const range = project.objects.slice(Math.min(a, b), Math.max(a, b) + 1).map((o) => o.id);
    return selectObjects((e.ctrlKey || e.metaKey) ? [...ids, ...range] : range, sel.id);
  }
  if (ids.includes(id)) selectObjects(ids.filter((x) => x !== id));
  else selectObjects([...ids, id], id);
}

function selectAll() {
  if (play || !project.objects.length) return;
  selectObjects(project.objects.map((o) => o.id), sel?.kind === 'object' ? sel.id : undefined);
}

// ================= 名前の書きかえ（ヒエラルキー・プロジェクトのその場で） =================
function startRename(kind, id) {
  if (play) return;
  if (kind === 'prefab') { const p = findPrefab(id); if (p) { browser.reveal('prefab', p); browser.startRename(`prefab:${id}`); } return; }
  if (kind === 'scene') { const sc = project.scenes[id]; if (sc) { browser.reveal('scene', sc); browser.startRename(`scene:${sc.name}`); } return; }
  renaming = { kind, id };
  renderHierarchy();
}

// ================= 参照（どこで使っているか） =================
const KIND_NAMES = { scene: 'シーン', script: 'スクリプト', prefab: 'プレハブ', image: '画像', sound: '音', anim: 'アニメ' };
// 参照 1 つへ飛ぶ（シーンのオブジェクトを選ぶ・プレハブやアニメをインスペクターで開く・スクリプトのその行を開く）
function gotoReference(r) {
  if (r.at === 'script') return openScript(r.file, r.line, r.col);
  if (play) { status('再生中は飛べません（■ で止めてから）'); return; }
  if (r.at === 'object') {
    if (!project.scenes[r.scene]) return;
    if (r.scene !== project.scene) openScene(r.scene);
    showTab('scene');
    if (findObject(r.id)) selectObjects([r.id], r.id);
  } else if (r.at === 'prefab' && findPrefab(r.id)) select({ kind: 'prefab', id: r.id });
  else if (r.at === 'settings') {
    if (r.scene !== undefined && r.scene !== project.scene && project.scenes[r.scene]) openScene(r.scene);
    select(null); // 何も選ばないと、インスペクターにシーンとプロジェクトの設定が出る
  } else if (r.at === 'anim' && findAnim(r.name)) select({ kind: 'anim', name: r.name });
}
// コンソールに「どこで使っているか」を出す（1 行ずつクリックでそこへ）
function showReferences(kind, item) {
  const refs = P.findReferences(project, kind, item.name);
  showBottom('console');
  if (!refs.length) { log('info', `${KIND_NAMES[kind]}「${item.name}」はどこからも使われていません${kind === 'script' ? '' : '（スクリプトの中の "名前" も探しました）'}`); return refs; }
  log('info', `${KIND_NAMES[kind]}「${item.name}」を使っている所: ${refs.length} 個`);
  for (const r of refs) log('info', `  ${r.text}`, r.at === 'start' ? null : { run: () => gotoReference(r) });
  return refs;
}
// 名前を変える・消すときの「スクリプトの中は自動では直りません」の知らせ（使っている行をクリックで開ける）
function warnCodeUses(kind, name, doing) {
  const code = P.findReferences(project, kind, name).filter((r) => r.at === 'script');
  if (!code.length) return;
  log('warn', `${KIND_NAMES[kind]}「${name}」${doing}が、スクリプトの ${code.length} か所で使っています（自動では直りません。クリックで開きます）`);
  for (const r of code) log('warn', `  ${r.text}`, { run: () => gotoReference(r) });
}

// コンテンツブラウザでの名前の書きかえ。直せないときは理由を返す
function renameItem(kind, o, name) {
  if (kind === 'script') return renameScript(o.name, name);
  if (kind === 'image') {
    if (play) return '再生中は画像の名前を変えられません';
    if (!P.validImageName(name)) return '画像の名前に使えない文字があります（タブ・改行・\\）';
    if (project.images.some((x) => x !== o && x.name === name)) return `画像「${name}」はもうあります（Sprite は名前で画像をさすので、フォルダがちがっても同じ名前にはできません）`;
    const old = o.name;
    const uses = P.imageUses(project, old);
    record();
    P.renameImage(project, old, name);
    changed();
    log('info', `画像「${old}」を「${name}」にしました${uses ? `（Sprite ${uses} 個も書きかえました）` : ''}`);
    warnCodeUses('image', old, 'の名前を変えました');
    return null;
  }
  if (kind === 'sound') {
    if (play) return '再生中は音の名前を変えられません';
    if (!P.validImageName(name)) return '音の名前に使えない文字があります（タブ・改行・\\）';
    if (project.sounds.some((x) => x !== o && x.name === name)) return `音「${name}」はもうあります（Audio.Play は名前で音をさすので、フォルダがちがっても同じ名前にはできません）`;
    const old = o.name;
    const uses = P.soundUses(project, old);
    record();
    P.renameSound(project, old, name);
    changed();
    log('info', `音「${old}」を「${name}」にしました${uses ? `（AudioSource ${uses} 個も書きかえました）` : ''}`);
    warnCodeUses('sound', old, 'の名前を変えました');
    return null;
  }
  if (kind === 'anim') {
    if (play) return '再生中はアニメの名前を変えられません';
    if (!P.validAnimName(name)) return 'アニメの名前に使えない文字があります（タブ・改行・\\）';
    if (project.anims.some((x) => x !== o && x.name === name)) return `アニメ「${name}」はもうあります（Flipbook は名前でアニメをさすので、フォルダがちがっても同じ名前にはできません）`;
    const old = o.name;
    const uses = P.animUses(project, old);
    record();
    P.renameAnim(project, old, name);
    if (sel?.kind === 'anim' && sel.name === old) sel = { kind: 'anim', name };
    changed();
    log('info', `アニメ「${old}」を「${name}」にしました${uses ? `（Flipbook ${uses} 個も書きかえました）` : ''}`);
    warnCodeUses('anim', old, 'の名前を変えました');
    return null;
  }
  if (kind === 'prefab' && project.prefabs.some((p) => p !== o && p.name === name)) return `プレハブ「${name}」はもうあります（Instantiate は名前で探すので、フォルダがちがっても同じ名前にはできません）`;
  if (kind === 'scene' && project.scenes.some((x) => x !== o && x.name === name)) return `シーン「${name}」はもうあります（LoadScene は名前で探すので、フォルダがちがっても同じ名前にはできません）`;
  if (kind === 'scene' && !P.validSceneName(name)) return 'シーンの名前に使えない文字があります（タブ・改行・\\）';
  const old = o.name;
  record();
  const modes = kind === 'prefab' ? P.gameModeUses(project, old) : [];
  for (const u of modes) u.gm[u.key] = name;
  o.name = name;
  changed();
  log('info', `${KIND_NAMES[kind]}「${old}」を「${name}」にしました${modes.length ? `（Game Mode の設定 ${modes.length} か所も書きかえました）` : ''}`);
  warnCodeUses(kind, old, 'の名前を変えました');
  return null;
}
function renameInput(kind, o) {
  const input = el('input', { class: 'rename', value: o.name, spellcheck: 'false', 'aria-label': '新しい名前' });
  let done = false;
  const finish = (ok) => {
    if (done) return;
    done = true;
    renaming = null;
    const name = input.value.trim();
    if (ok && name && name !== o.name) {
      record();
      o.name = name;
      changed();
      return;
    }
    renderHierarchy();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('pointerdown', (e) => e.stopPropagation());
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('dblclick', (e) => e.stopPropagation());
  requestAnimationFrame(() => { input.focus(); input.select(); });
  return input;
}

// ================= シーン（コンテンツブラウザのシーン） =================
function openScene(i) {
  if (play) { status('再生中はシーンを開けません（■ で止めてから）'); return; }
  if (i === project.scene || !project.scenes[i]) return;
  project.scene = i;
  sel = sel?.kind === 'prefab' ? sel : null;
  multi = [];
  renaming = null;
  pendingUndo = null;
  saveSoon();
  changed();
  showTab('scene');
}

function addScene(folder = browser.cur) {
  if (play) return;
  record();
  project.scenes.push({ name: uniqueName('Scene', project.scenes), background: project.background, objects: [], folder });
  project.scene = project.scenes.length - 1;
  sel = null;
  multi = [];
  changed();
  showTab('scene');
  showBottom('content');
  startRename('scene', project.scene);
}

// 一番上（最初のシーン）にする
function setFirstScene(i) {
  if (play || i <= 0 || !project.scenes[i]) return;
  record();
  const cur = project.scenes[project.scene];
  const [m] = project.scenes.splice(i, 1);
  project.scenes.unshift(m);
  project.scene = project.scenes.indexOf(cur);
  changed();
  log('info', `「${m.name}」を最初のシーンにしました（ゲームはここから始まります）`);
}

function duplicateScene(i) {
  if (play) return;
  const src = project.scenes[i];
  record();
  const copy = P.clone(src);
  copy.name = uniqueName(src.name, project.scenes);
  for (const o of copy.objects) o.id = project.nextId++;
  project.scenes.splice(i + 1, 0, copy);
  project.scene = i + 1;
  sel = null;
  multi = [];
  changed();
}

function deleteScene(i) {
  if (play || project.scenes.length <= 1) return;
  const name = project.scenes[i].name;
  record();
  project.scenes.splice(i, 1);
  if (project.scene >= i && project.scene > 0) project.scene--;
  sel = sel?.kind === 'prefab' ? sel : null;
  multi = [];
  changed();
  log('info', `シーン「${name}」を削除しました（Ctrl + Z で元に戻せます）`);
}

function moveScene(i, d) {
  const j = i + d;
  if (play || j < 0 || j >= project.scenes.length) return;
  record();
  const cur = project.scenes[project.scene];
  [project.scenes[i], project.scenes[j]] = [project.scenes[j], project.scenes[i]];
  project.scene = project.scenes.indexOf(cur);
  changed();
}

// ================= ヒエラルキー =================
let dragIds = null; // ヒエラルキーでドラッグしているオブジェクトの id
// 行の ▸ / ▾（子がなければ空き）と、深さの分の字下げ
function treeToggle(o, hasKids) {
  if (!hasKids) return el('span', { class: 'tw' });
  const open = !collapsed.has(o.id);
  return el('span', { class: 'tw tog', title: open ? '子を畳む' : '子を開く',
    onclick: (e) => { e.stopPropagation(); if (open) collapsed.add(o.id); else collapsed.delete(o.id); renderHierarchy(); },
    ondblclick: (e) => e.stopPropagation() }, open ? '▾' : '▸');
}
// 畳んだ親の中にあって、いま見えない
const hiddenIn = (byId, o) => { for (let p = o.parent; p && byId.has(p); p = byId.get(p).parent) if (collapsed.has(p)) return true; return false; };

// ================= 隠す・ロック（エディタだけ。ゲームには関係しない） =================
// o.hide: シーンビューに出さない ／ o.lock: シーンビューでクリック・範囲選択で選べない。親がそうなら子も
const flagIn = (byId, o, key) => { for (let x = o; x; x = x.parent ? byId.get(x.parent) : null) if (x[key]) return true; return false; };
const ED_FLAGS = {
  hide: { on: '隠す（シーンビューに出さない。ゲームはそのまま）', off: '表示する', icon: (on) => on
    ? '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4z"/><path d="M3 13L13 3"/></svg>'
    : '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4z"/><circle cx="8" cy="8" r="1.8"/></svg>' },
  lock: { on: 'ロック（シーンビューで選べなくする）', off: 'ロックを外す', icon: (on) => on
    ? '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>'
    : '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7"/></svg>' },
};
// 目と鍵のボタン（ヒエラルキーの行の右）
function edButtons(o, byId) {
  const btn = (key) => {
    const own = !!o[key], inherited = !own && flagIn(byId, o, key);
    const b = el('button', { type: 'button', class: [own ? 'on' : '', inherited ? 'inherit' : ''].join(' '), 'aria-pressed': String(own), 'data-ed': key,
      title: own ? ED_FLAGS[key].off : inherited ? `親が${key === 'hide' ? '隠れて' : 'ロックされて'}います` : ED_FLAGS[key].on,
      onclick: (e) => { e.stopPropagation(); toggleFlag(key, o.id); }, ondblclick: (e) => e.stopPropagation(), onpointerdown: (e) => e.stopPropagation() });
    b.innerHTML = ED_FLAGS[key].icon(own || inherited);
    return b;
  };
  return el('span', { class: 'ed' }, btn('hide'), btn('lock'));
}
// 目・鍵を切りかえる。押した行を選んでいれば、選んでいるもの全部
function toggleFlag(key, id) {
  if (play) return;
  const o = findObject(id);
  if (!o) return;
  const objs = selectedIds().includes(id) ? selectedObjects() : [o];
  const next = !o[key];
  record();
  for (const x of objs) if (next) x[key] = true; else delete x[key];
  changed();
}
// 選んでいるものを隠す・表示する（H キー）
function toggleFlagSelected(key) {
  const objs = selectedObjects();
  if (!objs.length) return;
  const next = !objs.every((o) => o[key]);
  record();
  for (const x of objs) if (next) x[key] = true; else delete x[key];
  changed();
  log('info', `${objs.length === 1 ? `「${objs[0].name}」` : `${objs.length} 個`}を${key === 'hide' ? (next ? '隠しました（シーンビューだけ。H でもどす）' : '表示しました') : next ? 'ロックしました（シーンビューで選べない）' : 'ロックを外しました'}`);
}
// シーンのものを全部表示して、ロックも外す
function clearFlags() {
  if (play || !project.objects.some((o) => o.hide || o.lock)) return;
  record();
  for (const o of project.objects) { delete o.hide; delete o.lock; }
  changed();
}
// 行の上・真ん中・下のどこに落とすか
function dropZone(li, e) {
  const r = li.getBoundingClientRect();
  const f = (e.clientY - r.top) / r.height;
  return f < 0.25 ? 'before' : f > 0.75 ? 'after' : 'inside';
}
function renderHierarchy() {
  const ul = $('hierarchy');
  const items = [];
  $('sceneName').textContent = play ? `▶ ${play.scene || '…'}` : `— ${project.scenes[project.scene].name}`;
  if (play) {
    // スナップショットの親の id で木にする（DontDestroyOnLoad したものは下にまとめる）
    const list = T.normalizeTree(play.list.map((o) => ({ ...o })));
    const byId = byIdOf(list), kids = T.childMap(list);
    const row = (o) => el('li', { class: [o.id === play.selId ? 'sel' : '', activeIn(byId, o) ? '' : 'off', o.persistent ? 'kept' : ''].join(' '), role: 'option', 'data-id': o.id,
      style: `padding-left: ${6 + T.depthOf(byId, o) * 14}px`, onclick: () => select({ kind: 'object', id: o.id }) },
      treeToggle(o, kids.has(o.id)), o.name || '（名前なし）', o.fromPrefab ? el('span', { class: 'clone' }, '(Clone)') : null);
    for (const o of list) if (!o.persistent && !hiddenIn(byId, o)) items.push(row(o));
    const kept = list.filter((o) => o.persistent);
    if (kept.length) {
      items.push(el('li', { class: 'group', title: 'DontDestroyOnLoad したもの。シーンを切りかえても残る' }, 'DontDestroyOnLoad'));
      for (const o of kept) if (!hiddenIn(byId, o)) items.push(row(o));
    }
    if (!play.list.length) items.push(el('li', { class: 'empty' }, '読み込み中…'));
  } else {
    const ids = selectedIds();
    const byId = byIdOf(), kids = T.childMap(project.objects);
    // 選んでいるものが畳んだ親の中にあれば開く
    for (const id of ids) for (let p = byId.get(id)?.parent; p && byId.has(p); p = byId.get(p).parent) collapsed.delete(p);
    for (const o of project.objects) {
      if (hiddenIn(byId, o)) continue;
      const editingName = renaming?.kind === 'object' && renaming.id === o.id;
      const li = el('li', {
        class: [ids.includes(o.id) ? 'sel' : '', ids.length > 1 && sel?.id === o.id ? 'primary' : '', activeIn(byId, o) ? '' : 'off', flagIn(byId, o, 'hide') ? 'hid' : ''].join(' '),
        role: 'option', 'aria-selected': ids.includes(o.id) ? 'true' : 'false', 'aria-level': String(T.depthOf(byId, o) + 1), 'data-id': o.id, draggable: editingName ? 'false' : 'true',
        style: `padding-left: ${6 + T.depthOf(byId, o) * 14}px`,
        title: 'ドラッグ: 行の真ん中に落とすとその子に、行の上下のふちに落とすと並べかえ、何もない所に落とすと親から外す。Ctrl / Shift + クリックで複数選ぶ。ダブルクリックでシーンビューの中央へ。右クリックでメニュー',
        onclick: (e) => clickObject(e, o.id),
        ondblclick: () => { showTab('scene'); scene.focusSelected(); },
        ondragstart: (e) => {
          dragIds = ids.includes(o.id) ? [...ids] : [o.id];
          e.dataTransfer.setData('text/x-object', String(o.id));
          e.dataTransfer.effectAllowed = 'move';
        },
        ondragover: (e) => {
          if (!dragIds && e.dataTransfer.types.includes('text/x-script')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; li.classList.add('drop-script'); return; }
          if (!dragIds) return;
          e.preventDefault();
          e.stopPropagation();
          ul.classList.remove('drop-root');
          const z = dropZone(li, e);
          li.classList.toggle('drop-before', z === 'before');
          li.classList.toggle('drop-after', z === 'after');
          li.classList.toggle('drop-inside', z === 'inside');
        },
        ondragleave: () => li.classList.remove('drop-before', 'drop-after', 'drop-inside', 'drop-script'),
        ondrop: (e) => {
          e.preventDefault();
          e.stopPropagation();
          li.classList.remove('drop-script', 'drop-before', 'drop-after', 'drop-inside');
          ul.classList.remove('drop-root');
          const cls = e.dataTransfer.getData('text/x-script');
          if (cls && !dragIds) { attachScript(o, cls); return; }
          if (!dragIds) return;
          const moving = dragIds;
          dragIds = null;
          dropObjects(moving, o, dropZone(li, e));
        },
        ondragend: () => { dragIds = null; ul.classList.remove('drop-root'); },
      }, treeToggle(o, kids.has(o.id)), editingName ? renameInput('object', o) : el('span', { class: 'nm' }, o.name || '（名前なし）'), edButtons(o, byId));
      items.push(li);
    }
    if (!project.objects.length) items.push(el('li', { class: 'empty' }, '＋ でオブジェクトを追加します'));
    else items.push(el('li', { class: 'tail', 'aria-hidden': 'true' })); // 何もない所（ここに落とすと親から外す）
  }
  ul.replaceChildren(...items);
  const editing = !play && sel?.kind === 'object';
  for (const id of ['dupBtn', 'delBtn']) $(id).disabled = !editing;
  for (const id of ['upBtn', 'downBtn']) $(id).disabled = !editing || multi.length > 1;
  $('addObjBtn').disabled = !!play;
}

// スクリプトを付ける（コンテンツブラウザからヒエラルキーへドラッグ）
function attachScript(o, cls) {
  if (play) return;
  if (o.scripts.some((b) => b.name === cls)) { log('warn', `「${o.name}」にはもう ${cls} が付いています`); return; }
  record();
  o.scripts.push({ name: cls, fields: {} });
  sel = { kind: 'object', id: o.id };
  multi = [o.id];
  changed();
  log('info', `「${o.name}」に ${cls} を付けました`);
}

function moveSelected(d) {
  if (play || sel?.kind !== 'object' || multi.length > 1) return;
  const o = findObject(sel.id);
  if (!o) return;
  // 同じ親の子（兄弟）の中で入れかえる（子孫もいっしょに動く）
  const sib = siblings(o);
  const other = sib[sib.indexOf(o) + d];
  if (!other) return;
  record();
  const i = project.objects.indexOf(o), j = project.objects.indexOf(other);
  [project.objects[i], project.objects[j]] = [project.objects[j], project.objects[i]];
  T.normalizeTree(project.objects);
  changed();
}

function duplicateSelected() {
  if (play) return;
  if (sel?.kind === 'object') {
    // 子孫ごと複製して、元の子孫のすぐ後ろ（同じ親の中）に置く
    const roots = T.topmost(byIdOf(), selectedObjects());
    if (!roots.length) return;
    record();
    const copies = [];
    for (const o of roots) {
      const tree = T.subtree(project.objects, o);
      const c = cloneSubtree(o);
      c[0].name = uniqueName(o.name, project.objects);
      nudge(c[0]);
      project.objects.splice(project.objects.indexOf(tree[tree.length - 1]) + 1, 0, ...c);
      copies.push(c[0].id);
    }
    multi = copies;
    sel = { kind: 'object', id: copies[copies.length - 1] };
    changed();
    return;
  }
  const o = findSelected();
  if (!o || sel.kind !== 'prefab') return;
  record();
  const c = clonePrefab(o);
  c.name = uniqueName(o.name, project.prefabs);
  project.prefabs.splice(project.prefabs.indexOf(o) + 1, 0, c);
  sel = { kind: 'prefab', id: c.id };
  multi = [];
  changed();
}

function deleteSelected() {
  if (play) return;
  const o = findSelected();
  if (!o) return;
  record();
  if (sel.kind === 'prefab') project.prefabs = project.prefabs.filter((x) => x !== o);
  else {
    // 子孫もいっしょに消す
    const gone = new Set(selectedObjects().concat(o).flatMap((x) => T.subtree(project.objects, x)));
    project.objects = project.objects.filter((x) => !gone.has(x));
  }
  sel = null;
  multi = [];
  changed();
}

const KINDS_3D = { empty3: 'GameObject', cube: 'Cube', sphere: 'Sphere', plane: 'Plane', cylinder: 'Cylinder', camera: 'Camera', light: 'Light', audio3: 'Audio Source', start3: 'Player Start' };
// parent を渡すと、その子にする（親と同じ所に置く）
function addObject(kind, parent = 0) {
  if (play) return;
  record();
  const three = kind in KINDS_3D;
  // 3D のプロジェクトでは、3D のものは「シーン」タブ、2D の画面に重ねるものは「2D（画面）」タブで編集する
  if (is3dProject() && view2d() === three && isSceneTab()) showTab(three ? 'scene' : 'scene2d');
  const names = { empty: 'GameObject', rect: 'Square', circle: 'Circle', text: 'Text', sprite: 'Sprite', flipbook: 'Flipbook', tilemap: 'Tilemap', camera2d: 'Main Camera',
    button: 'Button', bar: 'Bar', panel: 'Panel', uiimage: 'Image', audio: 'Audio Source', start: 'Player Start', ...KINDS_3D };
  const c = scene.spawn();
  const o = P.newObject(project.nextId++, uniqueName(names[kind], project.objects), c.x, c.y, c.z);
  if (three) {
    const meshKind = { cube: 0, sphere: 1, plane: 2, cylinder: 3 }[kind];
    if (meshKind !== undefined) {
      o.mesh = P.COMPONENTS.mesh.make();
      o.mesh.kind = meshKind;
      o.mesh.color = [0x60a5fa, 0xfbbf24, 0x94a3b8, 0x34d399][meshKind];
      if (meshKind === 2) Object.assign(o.tf, { sx: 10, sz: 10 });
      else o.tf.y = 0.5;
      o.col = P.meshCollider(o.mesh); // 3D の形には当たり判定も付ける（Rigidbody は自分で足す）
    }
    if (kind === 'camera') { o.cam = P.COMPONENTS.cam.make(o, 3); Object.assign(o.tf, { y: 2, z: o.tf.z - 8, rx: 10 }); }
    if (kind === 'light') { o.light = P.COMPONENTS.light.make(); Object.assign(o.tf, { y: 4, rx: 50, ry: -30 }); }
  }
  if (kind === 'rect' || kind === 'circle') {
    o.shape = P.COMPONENTS.shape.make();
    o.shape.kind = kind === 'circle' ? 1 : 0;
    o.shape.color = kind === 'circle' ? 0xfbbf24 : 0x60a5fa;
  }
  if (kind === 'text') o.label = P.COMPONENTS.label.make();
  if (kind === 'start' || kind === 'start3') { o.ps = P.COMPONENTS.ps.make(); if (three) o.tf.y = 1; }
  if (kind === 'audio' || kind === 'audio3') {
    // コンテンツブラウザで音を 1 つ選んでいれば、それを鳴らす
    const picked = browser.selected().filter((a) => a.kind === 'sound');
    const a = picked.length === 1 ? picked[0].item : null;
    o.au = P.audioDefaults(P.dimOf(project), a?.name ?? '');
    if (a) o.name = uniqueName(a.name, project.objects);
  }
  // UI: 画面に固定して、ゲームのものより手前（Order 200〜）にかく
  let kid = null;
  if (kind === 'button') {
    o.shape = { ...P.COMPONENTS.shape.make(), w: 140, h: 40, color: 0x3b82f6, order: 200, screen: true };
    o.button = P.buttonDefaults(0x3b82f6);
    // 文字は子のテキスト（ボタンといっしょに動く）
    kid = P.newObject(project.nextId++, 'Text', 0, 0, 0);
    kid.label = { ...P.COMPONENTS.label.make(), text: 'ボタン', size: 18, align: 1, order: 201, screen: true };
    kid.tf.y = -11;
  }
  if (kind === 'bar') o.bar = P.barDefaults();
  if (kind === 'panel') o.shape = { ...P.COMPONENTS.shape.make(), w: 260, h: 180, color: 0x1f2937, order: 150, screen: true };
  if (kind === 'uiimage') {
    const picked = browser.selected().filter((a) => a.kind === 'image');
    const im = picked.length === 1 ? picked[0].item : null;
    o.spr = { ...(im ? { ...P.spriteDefaults(null, im.name), w: im.w, h: im.h } : P.spriteDefaults(null)), order: 200, screen: true };
    if (im) o.name = uniqueName(im.name, project.objects);
  }
  if (kind === 'sprite') {
    // コンテンツブラウザで画像を 1 つ選んでいれば、それを使う
    const picked = browser.selected().filter((a) => a.kind === 'image');
    const im = picked.length === 1 ? picked[0].item : null;
    o.spr = im ? { ...P.spriteDefaults(null, im.name), w: im.w, h: im.h } : P.spriteDefaults(null);
    if (im) o.name = uniqueName(im.name, project.objects);
  }
  if (kind === 'flipbook') {
    // コンテンツブラウザでアニメを 1 つ選んでいれば、それを使う
    const picked = browser.selected().filter((a) => a.kind === 'anim');
    const a = picked.length === 1 ? picked[0].item : null;
    const f = a?.frames[0];
    o.spr = { ...P.spriteDefaults(null, a?.image ?? ''), w: f?.w ?? 32, h: f?.h ?? 32 };
    o.fb = { ...P.COMPONENTS.fb.make(), anim: a?.name ?? '' };
    if (a) o.name = uniqueName(a.name, project.objects);
  }
  if (kind === 'camera2d') { o.cam = P.COMPONENTS.cam.make(o, 2); Object.assign(o.tf, { x: 240, y: 180 }); }
  if (kind === 'tilemap') {
    // コンテンツブラウザで画像を 1 つ選んでいれば、それをタイルセットにする。マップは画面と同じ所（左上が (0, 0)）に置いて、すぐ塗れるようにする
    const picked = browser.selected().filter((a) => a.kind === 'image');
    const im = picked.length === 1 ? picked[0].item : null;
    o.tm = P.tilemapDefaults(im?.name ?? '');
    Object.assign(o.tf, { x: (o.tm.cols * o.tm.tw) / 2, y: (o.tm.rows * o.tm.th) / 2 });
    if (im) Object.assign(tilePaint, { tool: 'pen', tile: 0 });
  }
  if (parent && findObject(parent)) {
    o.parent = parent;
    Object.assign(o.tf, { x: 0, y: 0, z: 0 });
    collapsed.delete(parent);
  }
  project.objects.push(o);
  if (kid) {
    kid.parent = o.id;
    project.objects.push(kid);
  }
  T.normalizeTree(project.objects);
  sel = { kind: 'object', id: o.id };
  multi = [o.id];
  changed();
}

// ================= インスペクター =================
const inspector = new Inspector($('inspector'), {
  onEdit: (path, value, final) => editPaths({ [path]: value }, final),
  onAnchor: (anchor, stretch) => setAnchor(anchor, stretch),
  onKeep: () => keepChanges(),
  // 追加・外すは、選んでいるもの全部に（持っていないものにだけ足す）
  onAddComponent: (key) => {
    const objs = editTargets().filter((o) => !o[key]);
    if (!objs.length) return;
    record();
    for (const o of objs) {
      o[key] = P.COMPONENTS[key].make(o, P.dimOf(project));
      if (key === 'fb' && !o.spr) o.spr = P.COMPONENTS.spr.make(o, P.dimOf(project)); // Flipbook は Sprite の絵を書きかえるので、なければいっしょに付ける
    }
    changed();
  },
  onRemoveComponent: (key) => {
    const objs = editTargets();
    if (!objs.length) return;
    record();
    for (const o of objs) delete o[key];
    changed();
  },
  onAddScript: (name) => {
    const objs = editTargets().filter((o) => !o.scripts.some((b) => b.name === name));
    if (!objs.length) return;
    record();
    for (const o of objs) o.scripts.push({ name, fields: {} });
    changed();
  },
  onRemoveScript: (i) => {
    const objs = editTargets();
    const name = objs[0]?.scripts[i]?.name;
    if (!name) return;
    record();
    for (const o of objs) { const j = o.scripts.findIndex((b) => b.name === name); if (j >= 0) o.scripts.splice(j, 1); }
    changed();
  },
  onPreviewSound: (name) => previewSound(name),
  onFitCollider: () => {
    const objs = editTargets().filter((o) => o.col && (o.shape || o.mesh || o.spr));
    if (!objs.length) return;
    record();
    for (const o of objs) {
      if (o.mesh && P.dimOf(project) === 3) Object.assign(o.col, P.meshCollider(o.mesh), { trigger: o.col.trigger });
      else if (o.shape) Object.assign(o.col, { kind: o.shape.kind, w: o.shape.w, h: o.shape.h });
      else if (o.spr) Object.assign(o.col, { kind: 0, w: o.spr.w, h: o.spr.h });
    }
    changed();
  },
  // Sprite の大きさを画像（切り出す範囲があればその範囲）にそろえる
  onFitSprite: () => {
    if (!play && multi.length > 1) {
      const objs = editTargets().filter((o) => o.spr && project.images.some((x) => x.name === o.spr.image));
      if (!objs.length) return;
      record();
      for (const o of objs) {
        const im = project.images.find((x) => x.name === o.spr.image), s = o.spr;
        Object.assign(s, s.rw > 0 && s.rh > 0 ? { w: s.rw, h: s.rh } : { w: im.w, h: im.h });
      }
      changed();
      return;
    }
    const o = play ? play.selected : findSelected();
    const im = o?.spr && project.images.find((x) => x.name === o.spr.image);
    if (!im) return;
    const s = o.spr;
    const w = s.rw > 0 && s.rh > 0 ? s.rw : im.w, h = s.rw > 0 && s.rh > 0 ? s.rh : im.h;
    editPaths({ 'spr.w': w, 'spr.h': h }, true);
  },
  onOpenAnim: (name) => {
    const a = findAnim(name);
    if (!a || play) return;
    select({ kind: 'anim', name });
    browser.reveal('anim', a);
  },
  // タイルマップ: 塗る道具・パレットで選んだタイル・大きさ・全部消す
  getTilePaint: () => tilePaint,
  onTilePaint: (patch) => setTilePaint(patch),
  onResizeTilemap: (cols, rows) => {
    const o = findSelected();
    if (!o?.tm || play || (cols === o.tm.cols && rows === o.tm.rows)) return;
    record();
    P.resizeTilemap(o, cols, rows);
    changed();
  },
  onClearTilemap: () => {
    const o = findSelected();
    if (!o?.tm || play || o.tm.tiles.every((v) => v < 0)) return;
    record();
    o.tm.tiles.fill(-1);
    changed();
  },
  onMakePrefab: () => makePrefab(),
  onPlacePrefab: () => {
    const p = findSelected();
    if (p && sel.kind === 'prefab') placePrefab(p.name);
  },
  onOpenScript: (name) => {
    const s = project.scripts.find((x) => P.className(x.name) === name);
    if (s) openScript(s.name);
    else log('warn', `スクリプト ${name} がコンテンツブラウザにありません`);
  },
  onNewScript: () => newScript(true),
});

const animEditor = new AnimEditor({ project: () => project, el, record, changed, placeAnim: (name) => placeAnim(name), log });

function makePrefab(folder = browser.cur) {
  const o = findSelected();
  if (!o || sel.kind !== 'object') return;
  record();
  // 子孫もプレハブに入れる（kids）。いちばん上は、いまの見た目（ワールド）の値にして親を外す
  const w = T.localTf(byIdOf(), 0, T.worldTf(byIdOf(), o), { tf: o.tf }); // アンカーがあれば、その点からの位置
  const [p, ...kids] = cloneSubtree(o);
  delete p.parent;
  for (const x of [p, ...kids]) { delete x.hide; delete x.lock; } // 隠す・ロックはシーンの中だけ
  for (const k of TF_KEYS) p.tf[k] = round4(w[k]);
  if (kids.length) p.kids = kids;
  p.name = uniqueName(o.name, project.prefabs);
  p.folder = folder;
  project.prefabs.push(p);
  changed();
  browser.reveal('prefab', p);
  showBottom('content');
  log('info', `プレハブ「${p.name}」を作りました（${folder || 'コンテンツ'}）。スクリプトから Instantiate("${p.name}", 位置) で作れます`);
}

function newPrefab(folder = browser.cur) {
  if (play) return;
  record();
  const p = P.newObject(project.nextId++, uniqueName('Prefab', project.prefabs), 0, 0);
  if (is3dProject()) { p.mesh = P.COMPONENTS.mesh.make(); p.col = P.meshCollider(p.mesh); } else p.shape = P.COMPONENTS.shape.make();
  p.folder = folder;
  project.prefabs.push(p);
  sel = { kind: 'prefab', id: p.id };
  multi = [];
  changed();
  browser.reveal('prefab', p);
  browser.startRename(`prefab:${p.id}`);
}

function renderInspector() {
  if (play) {
    if (!play.selId) inspector.show(null, `${playWord()}です。ヒエラルキーでオブジェクトを選ぶと、いまの値を見たり変えたりできます。気に入った値は「変更をシーンに残す」（K）で残せます。`);
    else if (!play.selected) inspector.show(null, play.list.some((o) => o.id === play.selId) || !play.list.length ? '読み込み中…' : 'このオブジェクトはもうありません（Destroy された？）');
    else inspector.show({ mode: 'runtime', obj: play.selected, meta: project.meta, scriptNames: scriptNames(), lang, dim: P.dimOf(project),
      layers: project.layers, images: project.images, anims: project.anims, sounds: project.sounds, objectNames: [...new Set(play.list.filter((x) => x.id !== play.selId).map((x) => x.name))],
      parentName: play.list.find((x) => x.id === play.list.find((y) => y.id === play.selId)?.parent)?.name,
      keep: { ...keepTarget(), done: play.kept.has(play.selId) } });
    return;
  }
  if (sel?.kind === 'anim') {
    const a = findAnim(sel.name);
    if (a) {
      inspector.show(null, `anim:${a.name}`);
      animEditor.show($('inspector'), a);
      return;
    }
  }
  const o = findSelected();
  if (!o) {
    inspector.show(null, 'scene-settings');
    sceneSettings();
    return;
  }
  // カメラの Follow に出す名前: シーンのオブジェクト（プレハブなら全部のシーンのもの）
  const names = (sel.kind === 'prefab' ? project.scenes.flatMap((sc) => sc.objects) : project.objects).filter((x) => x !== o).map((x) => x.name);
  for (const sc of sel.kind === 'prefab' ? project.scenes : [project.scenes[project.scene]]) { const n = P.gameModeFor(project, sc).player; if (n) names.unshift(n); } // PlayerStart に出るプレイヤー
  const others = editTargets().slice(1);
  inspector.show({ mode: sel.kind, obj: o, others: others.length ? others : undefined, meta: project.meta, scriptNames: scriptNames(), lang, dim: P.dimOf(project),
    layers: project.layers, images: project.images, anims: project.anims, sounds: project.sounds, objectNames: [...new Set(names)], tags: P.allTags(project),
    parentName: sel.kind === 'object' && o.parent && !others.length ? findObject(o.parent)?.name : undefined, kids: sel.kind === 'prefab' ? o.kids?.length : undefined });
}

// 画面の大きさの候補
const SCREEN_PRESETS = [[480, 360, '4:3'], [640, 480, '4:3'], [640, 360, '16:9'], [960, 540, '16:9'], [360, 640, '縦長'], [400, 400, '正方形']];
// Game Mode の設定の行（where: 'project' | 'scene'）
function gameModeRows(where) {
  const head = el('p', { class: 'gm-head' }, where === 'scene' ? 'Game Mode（このシーン。「同じ」はプロジェクトの設定のまま）' : 'Game Mode（どのシーンでも）');
  return [head, ...Object.entries(P.GAME_MODE_NAMES).flatMap(([key, title]) => {
    const s = el('select', { class: `gm-select gm-${where}-${key}`, title: key === 'player' ? 'シーンが始まるとき、PlayerStart に出すプレハブ' : 'シーンが始まるときに 1 つ作るプレハブ（スコアや勝ち負けを受け持つスクリプトなど）' });
    s.addEventListener('change', () => {
      record();
      const v = s.value === '=' ? undefined : s.value.slice(1);
      P.setGameMode(where === 'scene' ? project.scenes[project.scene] : project, key, where === 'project' && !v ? undefined : v);
      changed();
    });
    return [el('span', { class: 'field-label' }, title), s];
  })];
}
function renderGameMode(root) {
  const sc = project.scenes[project.scene];
  for (const where of ['project', 'scene']) for (const key of Object.keys(P.GAME_MODE_NAMES)) {
    const s = root.querySelector(`.gm-${where}-${key}`);
    const base = project.gameMode?.[key] ?? '';
    const cur = where === 'scene' ? sc.gameMode?.[key] : base;
    const names = project.prefabs.map((p) => p.name);
    // 値: "=" はプロジェクトと同じ、":" はなし、":名前" はそのプレハブ
    const opts = [...(where === 'scene' ? [['=', `同じ（${base || 'なし'}）`]] : []), [':', '（なし）'], ...names.map((n) => [`:${n}`, n])];
    if (cur && !names.includes(cur)) opts.push([`:${cur}`, `${cur}（ないプレハブ）`]);
    const sig = JSON.stringify(opts);
    if (s.dataset.sig !== sig) { s.dataset.sig = sig; s.replaceChildren(...opts.map(([v, t]) => el('option', { value: v }, t))); }
    s.value = cur === undefined ? '=' : `:${cur}`;
    s.disabled = !!play;
  }
  const gm = P.gameModeFor(project, sc);
  const byId = byIdOf();
  const starts = project.objects.filter((o) => o.ps && activeIn(byId, o));
  const note = root.querySelector('.gm-note');
  const text = gm.player && !starts.length ? `⚠ このシーンには PlayerStart がないので、プレイヤー「${gm.player}」は出ません（ヒエラルキーの ＋ →「プレイヤースタート」で置きます）`
    : !gm.player && starts.length ? '⚠ PlayerStart がありますが、プレイヤーのプレハブが選ばれていません'
    : gm.player ? `プレイヤー「${gm.player}」は「${starts[0].name}」から始まります${starts.length > 1 ? `（PlayerStart は ${starts.length} 個。LoadScene("${sc.name}", "名前") で選べます）`.replace('LoadScene', lang === 'cpp' ? 'load_scene' : 'LoadScene') : ''}` : '';
  note.textContent = text;
  note.hidden = !text;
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
    // 重力の倍率と Kill Z（シーンごと）
    const cur = () => project.scenes[project.scene];
    const grav = el('input', { type: 'number', step: 0.1, class: 'scene-gravity', title: '全部の Rigidbody の Gravity にかける倍率（1 がそのまま。0.3 なら月のように軽く、0 なら重力なし）' });
    grav.addEventListener('change', () => {
      const v = Number.parseFloat(grav.value);
      record();
      cur().gravity = Number.isFinite(v) ? v : 1;
      if (cur().gravity === 1) delete cur().gravity;
      changed();
    });
    const killOn = el('input', { type: 'checkbox', class: 'scene-killz-on', title: 'Rigidbody のあるものが、この高さより下に落ちたら Destroy する' });
    const killZ = el('input', { type: 'number', step: 10, class: 'scene-killz' });
    const setKill = () => {
      record();
      if (!killOn.checked) delete cur().killZ;
      else {
        const v = Number.parseFloat(killZ.value);
        cur().killZ = Number.isFinite(v) ? v : is3dProject() ? -20 : 600;
      }
      changed();
    };
    killOn.addEventListener('change', setKill);
    killZ.addEventListener('change', () => { if (killOn.checked) setKill(); });
    box = el('section', { class: 'comp scene-settings' },
      el('header', {}, el('span', { class: 'cicon' }, '◎'), el('span', { class: 'ctitle' }, 'シーン')),
      el('div', { class: 'rows' },
        el('span', { class: 'field-label' }, '背景色'), color,
        el('span', { class: 'field-label' }, '重力の倍率'), grav,
        el('span', { class: 'field-label' }, 'Kill Z'), el('span', { class: 'killz' }, killOn, killZ),
        el('p', { class: 'note killz-note' }),
        ...gameModeRows('scene'),
        el('p', { class: 'note gm-note' }),
        el('p', { class: 'note' }, 'オブジェクトを選ぶと、ここにその中身が出ます。')));
    root.replaceChildren(box);
    const dim = el('select', { class: 'dim-select', title: '2D か 3D か（プロジェクト全体）' }, el('option', { value: '2' }, '2D'), el('option', { value: '3' }, '3D'));
    dim.addEventListener('change', () => setDim(+dim.value));
    // 画面の大きさ（よく使う大きさか、数を書く）
    const preset = el('select', { class: 'screen-preset', title: 'ゲーム画面の大きさ（ピクセル）' },
      SCREEN_PRESETS.map(([w, h, note]) => el('option', { value: `${w}x${h}` }, `${w} × ${h}${note ? `（${note}）` : ''}`)), el('option', { value: '' }, '数を書く'));
    const sw = el('input', { type: 'number', min: 64, max: 1920, step: 1, class: 'screen-w', 'aria-label': '画面の幅' });
    const sh = el('input', { type: 'number', min: 64, max: 1920, step: 1, class: 'screen-h', 'aria-label': '画面の高さ' });
    const setScreenSize = (w, h) => {
      const cur = P.screenOf(project);
      const next = { w: P.screenOf({ screen: { w, h: cur.h } }).w, h: P.screenOf({ screen: { w: cur.w, h } }).h };
      if (next.w === cur.w && next.h === cur.h) { changed(); return; }
      record();
      if (next.w === 480 && next.h === 360) delete project.screen; else project.screen = next;
      changed();
    };
    preset.addEventListener('change', () => { if (preset.value) { const [w, h] = preset.value.split('x').map(Number); setScreenSize(w, h); } else sw.focus(); });
    sw.addEventListener('change', () => setScreenSize(+sw.value, +sh.value));
    sh.addEventListener('change', () => setScreenSize(+sw.value, +sh.value));
    const first = el('select', { class: 'first-scene', title: 'ゲームを始めるシーン（コンテンツブラウザでシーンを右クリック →「最初のシーンにする」と同じ）' });
    first.addEventListener('change', () => setFirstScene(+first.value));
    box.after(el('section', { class: 'comp project-settings' },
      el('header', {}, el('span', { class: 'cicon' }, '⚙'), el('span', { class: 'ctitle' }, 'プロジェクト')),
      el('div', { class: 'rows' },
        el('span', { class: 'field-label' }, '種類'), dim,
        el('p', { class: 'note dim-note' }),
        el('span', { class: 'field-label' }, '画面の大きさ'), el('span', { class: 'screen-size' }, preset, sw, '×', sh),
        el('p', { class: 'note screen-note' }),
        el('span', { class: 'field-label' }, '最初のシーン'), first,
        ...gameModeRows('project'),
        el('p', { class: 'note' }, 'シーンが始まるとき、プレイヤーのプレハブを PlayerStart（プレイヤースタート）に、ルールのプレハブを 1 つ、自動で出します。どのシーンにも置かなくてよくなります。シーンの方で選ぶと、そのシーンだけ変えられます'),
        el('span', { class: 'field-label cpp-order' }, 'スクリプトの順番'),
        el('ol', { class: 'order-list cpp-order' }),
        el('p', { class: 'note cpp-order' }, 'C++ はこの順に #include します。ほかのスクリプトのクラスを使うときは、使われる方を上にします（コンテンツブラウザのフォルダとは関係ありません）'))));
    root.append(el('section', { class: 'comp layer-settings' },
      el('header', {}, el('span', { class: 'cicon' }, '▢'), el('span', { class: 'ctitle' }, 'コリジョンのレイヤー')),
      el('div', { class: 'rows layer-rows' })));
    root.append(el('section', { class: 'comp input-settings' },
      el('header', {}, el('span', { class: 'cicon' }, '⌨'), el('span', { class: 'ctitle' }, '入力（アクション）')),
      el('div', { class: 'rows input-rows' })));
  }
  renderGameMode(root);
  renderLayerSettings(root.querySelector('.layer-rows'));
  renderInputSettings(root.querySelector('.input-rows'));
  const cpp = lang === 'cpp';
  for (const n of root.querySelectorAll('.cpp-order')) n.hidden = !cpp;
  if (cpp) {
    const n = project.scripts.length;
    root.querySelector('.order-list').replaceChildren(...project.scripts.map((x, i) => el('li', { title: x.folder ? `${x.folder}/${x.name}` : x.name },
      el('span', { class: 'n' }, String(i + 1)), el('span', { class: 'f' }, x.name),
      el('button', { type: 'button', title: '上へ（先に #include）', disabled: i === 0, onclick: () => moveScript(i, -1) }, '↑'),
      el('button', { type: 'button', title: '下へ', disabled: i === n - 1, onclick: () => moveScript(i, 1) }, '↓'))));
    if (!n) root.querySelector('.order-list').replaceChildren(el('li', {}, el('span', { class: 'f' }, '（スクリプトはまだありません）')));
  }
  const d3 = is3dProject();
  root.querySelector('.dim-select').value = String(P.dimOf(project));
  const scr = P.screenOf(project);
  const pre = root.querySelector('.screen-preset');
  pre.value = SCREEN_PRESETS.some(([w, h]) => w === scr.w && h === scr.h) ? `${scr.w}x${scr.h}` : '';
  for (const [cls, v] of [['.screen-w', scr.w], ['.screen-h', scr.h]]) { const i = root.querySelector(cls); if (document.activeElement !== i) i.value = String(v); }
  root.querySelector('.screen-note').textContent = `ゲーム画面の大きさ（ピクセル）。スクリプトでは ${lang === 'cpp' ? 'Screen::WIDTH・Screen::HEIGHT' : 'Screen.Width・Screen.Height'}。` +
    (d3 ? '3D は横と縦の比で見える範囲が変わります。' : '2D は左上が (0, 0)。カメラがあれば、その位置が画面の真ん中になります。') + '「画面に固定」した文字や UI の置き場所は、大きさを変えたら見直してください';
  const fs = root.querySelector('.first-scene');
  const names = project.scenes.map((x) => x.name).join('\n');
  if (fs.dataset.names !== names) { fs.dataset.names = names; fs.replaceChildren(...project.scenes.map((x, i) => el('option', { value: String(i) }, x.name))); }
  fs.value = '0';
  fs.disabled = !!play;
  root.querySelector('.dim-note').textContent = d3
    ? '3D: シーンビューで箱・球・板・円柱・カメラ・光を置きます。Shape・Label は画面に重ねてかきます（「# 2D（画面）」タブで編集）。Collider・Rigidbody は 3D でも使えます（箱と球。回転は効きません）'
    : '2D: 座標は画面のピクセル。Collider・Rigidbody で当たり判定と重力が使えます';
  box.querySelector('.ctitle').textContent = `シーン「${project.scenes[project.scene].name}」`;
  box.querySelector('input[type=color]').value = '#' + (project.background >>> 0).toString(16).padStart(6, '0').slice(-6);
  const sc = project.scenes[project.scene];
  const kz = typeof sc.killZ === 'number';
  box.querySelector('.scene-gravity').value = String(sc.gravity ?? 1);
  box.querySelector('.scene-killz-on').checked = kz;
  const kzInput = box.querySelector('.scene-killz');
  kzInput.disabled = !kz;
  // 切っているあいだも、前に書いた高さは残しておく（また入れたときにその値にもどる）
  if (kz) kzInput.value = String(sc.killZ);
  else if (kzInput.value === '' || kzInput.dataset.scene !== sc.name) kzInput.value = String(d3 ? -20 : 600);
  kzInput.dataset.scene = sc.name;
  box.querySelector('.killz-note').textContent = (d3
    ? 'Kill Z: Rigidbody のあるものの Y がこれより小さくなったら（下に落ちたら）Destroy します。'
    : 'Kill Z: Rigidbody のあるものの Y がこれより大きくなったら（画面の下へ落ちたら）Destroy します。')
    + ' 重力の倍率は全部の Rigidbody の Gravity にかかります。スクリプトからは Physics.GravityScale・Physics.KillZ' + (lang === 'cpp' ? '（C++ は Physics::set_gravity_scale など）' : '');
}

// プロジェクトの設定の「コリジョンのレイヤー」: レイヤーの一覧（名前・消す・足す）と、組ごとの応答の表
const RESP_MARK = ['■', '◩', '·'];
function renderLayerSettings(box) {
  if (box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return; // 名前を書いている途中は作り直さない
  const L = project.layers;
  const list = el('ol', { class: 'layer-list' }, L.map((name, i) => {
    const input = el('input', { type: 'text', value: name, disabled: i === 0, title: i === 0 ? 'Default は名前を変えられません' : 'レイヤーの名前（スクリプトでは Collider.Layer にこの名前を書く）' });
    input.addEventListener('change', () => {
      const v = input.value.trim();
      if (!P.validLayerName(v) || L.some((n, k) => n === v && k !== i)) { log('warn', `レイヤーの名前「${v}」は使えません（空・同じ名前・タブや \\ は不可）`); input.value = name; return; }
      record();
      L[i] = v;
      changed();
      log('info', `レイヤー「${name}」を「${v}」にしました。スクリプトで "${name}" と書いている所は自分で書きかえます`);
    });
    const used = P.allObjects(project).filter((o) => o.col && (o.col.layer ?? 0) === i).length;
    return el('li', {},
      el('span', { class: 'n' }, String(i)), input,
      el('span', { class: 'used', title: 'このレイヤーの Collider の数（全部のシーンとプレハブ）' }, String(used)),
      i === 0 ? el('span', { class: 'sp' }) : el('button', { type: 'button', class: 'icon', title: 'このレイヤーを消す（その Collider は Default に戻る）', onclick: () => { record(); P.removeLayer(project, i); changed(); } }, '×'));
  }));
  const add = el('button', { type: 'button', class: 'mini', disabled: L.length >= P.MAX_LAYERS, onclick: () => {
    let n = L.length, name;
    do name = `Layer${n++}`; while (L.includes(name));
    record();
    L.push(name);
    changed();
    box.querySelector('.layer-list li:last-child input')?.select();
  } }, '＋ レイヤー');
  // 表（下三角）: 行 i・列 j（j ≦ i）。押すたびに ぶつかる → 重なるだけ → 無視
  const table = el('table', { class: 'layer-matrix' },
    el('tr', {}, el('th', {}), L.map((_, j) => el('th', { title: L[j] }, String(j)))),
    L.map((name, i) => el('tr', {}, el('th', { class: 'rn', title: name }, `${i} ${name}`), L.map((_, j) => {
      if (j > i) return el('td', {});
      const r = P.getResponse(project, i, j);
      return el('td', {}, el('button', { type: 'button', class: `r${r}`, title: `${L[i]} と ${L[j]}: ${P.RESPONSES[r][1]}（押すと変わる）`,
        onclick: () => { record(); P.setResponse(project, i, j, (r + 1) % 3); changed(); } }, RESP_MARK[r]));
    }))));
  box.replaceChildren(list, add,
    el('span', { class: 'field-label' }, 'レイヤーの組'), table,
    el('p', { class: 'note' }, `${RESP_MARK[0]} ぶつかる（押し返して OnCollision）　${RESP_MARK[1]} 重なるだけ（通りぬけて OnTrigger）　${RESP_MARK[2]} 無視（何も起きない。Raycast は layers で選ぶ）。Collider のインスペクターでレイヤーを選びます`));
}

// プロジェクトの設定の「入力」: アクションの名前と、割り当てたキー・ゲームパッドのボタン・スティック
let capture = null; // { stop } キーを押して登録しているとき
function stopCapture() { capture?.stop(); capture = null; }
// キーかゲームパッドのボタンを 1 つ押してもらって、done(キーの名前) を呼ぶ。もう一度呼ぶとやめる
function captureKey(button, done) {
  const again = capture?.button === button;
  stopCapture();
  if (again) return;
  const old = button.textContent;
  button.textContent = 'キーかパッドのボタンを押す…';
  button.classList.add('capturing');
  let raf = 0, prev = readPad()?.bits ?? 0;
  const finish = (name) => { stopCapture(); if (name) done(name); };
  const onKey = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const i = keyIndexOf(e.code);
    if (i === undefined) { log('warn', `「${e.key}」は使えません。使えるキー: ${P.KEY_LIST.filter((k) => !k.startsWith('Pad')).map(P.keyLabel).join(' ')}`); return; }
    finish(KEY_NAMES[i]);
  };
  const poll = () => {
    const bits = readPad()?.bits ?? 0;
    const now = bits & ~prev;
    prev = bits;
    if (now) { finish(KEY_NAMES[31 - Math.clz32(now & -now)]); return; }
    raf = requestAnimationFrame(poll);
  };
  addEventListener('keydown', onKey, true);
  raf = requestAnimationFrame(poll);
  capture = { button, stop: () => { removeEventListener('keydown', onKey, true); cancelAnimationFrame(raf); button.textContent = old; button.classList.remove('capturing'); } };
}
function renderInputSettings(box) {
  const typing = box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT';
  if (typing && document.activeElement.value !== document.activeElement.dataset.name) return; // 名前を書いている途中は作り直さない
  stopCapture();
  const A = project.inputs;
  const edit = (fn) => { record(); fn(); changed(); };
  // キーの並び（× で外す・＋ で足す）
  const keyChips = (a, side) => {
    const list = a[side];
    const add = el('button', { type: 'button', class: 'chip add', title: '押して登録（キーボードのキーかゲームパッドのボタン）。右クリックで一覧から選ぶ' }, '＋');
    const put = (k) => { if (!list.includes(k)) edit(() => list.push(k)); };
    add.addEventListener('click', () => captureKey(add, put));
    add.addEventListener('contextmenu', (e) => contextMenu(e, P.KEY_LIST.map((k) => ({ label: P.keyLabel(k), disabled: list.includes(k), run: () => put(k) }))));
    return el('div', { class: 'chips' }, list.map((k) => el('span', { class: 'chip' + (k.startsWith('Pad') ? ' pad' : '') }, P.keyLabel(k),
      el('button', { type: 'button', title: '外す', onclick: () => edit(() => list.splice(list.indexOf(k), 1)) }, '×'))), add);
  };
  const items = A.map((a, i) => {
    const name = el('input', { type: 'text', value: a.name, 'data-name': a.name, spellcheck: 'false', title: 'アクションの名前（英字・数字・_）。スクリプトでこの名前を書く' });
    name.addEventListener('change', () => {
      const v = name.value.trim();
      if (!P.validActionName(v) || A.some((b, k) => b.name === v && k !== i)) { log('warn', `アクションの名前「${v}」は使えません（英字で始まる英字・数字・_ で、ほかと同じでないもの）`); name.value = a.name; return; }
      const was = a.name;
      edit(() => { a.name = v; });
      log('info', `入力アクション「${was}」を「${v}」にしました。スクリプトで "${was}" と書いている所は自分で書きかえます`);
    });
    const kind = el('select', { title: 'ボタン: 押しているか（GetAction）。軸: -1〜1 の値（GetAxis）' }, el('option', { value: '0' }, 'ボタン'), el('option', { value: '1' }, '軸'));
    kind.value = a.axis ? '1' : '0';
    kind.addEventListener('change', () => edit(() => { a.axis = kind.value === '1'; if (!a.axis) { a.neg = []; a.stick = 0; } }));
    const rows = [el('div', { class: 'act-head' }, name, kind,
      el('button', { type: 'button', class: 'icon', title: 'このアクションを消す', onclick: () => edit(() => A.splice(i, 1)) }, '×'))];
    if (a.axis) {
      const stick = el('select', { title: 'キーを押していないときは、このスティックの値（少しだけ倒したときは 0）' },
        el('option', { value: '0' }, 'なし'), el('option', { value: '1' }, '左スティックの左右'), el('option', { value: '2' }, '左スティックの上下'));
      stick.value = String(a.stick);
      stick.addEventListener('change', () => edit(() => { a.stick = +stick.value; }));
      rows.push(el('div', { class: 'act-row' }, el('span', { class: 'lbl' }, '＋1'), keyChips(a, 'keys')),
        el('div', { class: 'act-row' }, el('span', { class: 'lbl' }, '－1'), keyChips(a, 'neg')),
        el('div', { class: 'act-row' }, el('span', { class: 'lbl' }, 'スティック'), stick));
    } else rows.push(el('div', { class: 'act-row' }, el('span', { class: 'lbl' }, 'キー'), keyChips(a, 'keys')));
    return el('li', {}, rows);
  });
  const add = el('button', { type: 'button', class: 'mini', onclick: () => {
    let n = 1, nm;
    do nm = `Action${n++}`; while (A.some((a) => a.name === nm));
    edit(() => A.push({ name: nm, axis: false, keys: [], neg: [], stick: 0 }));
    box.querySelector('.input-list li:last-child input')?.select();
  } }, '＋ アクション');
  const reset = el('button', { type: 'button', class: 'mini', title: 'Horizontal・Vertical・Jump・Fire のいつもの割り当てに戻す（Ctrl + Z で戻せる）',
    onclick: () => edit(() => { project.inputs = P.defaultInputs(); }) }, 'いつものに戻す');
  const cs = lang !== 'cpp';
  box.replaceChildren(el('ol', { class: 'input-list' }, items), el('div', { class: 'input-btns' }, add, reset),
    el('p', { class: 'note' }, cs
      ? 'スクリプトでは Input.GetAction("Jump")（押している間）・GetActionDown（押した瞬間）・GetActionUp（離した瞬間）・GetAxis("Horizontal")（-1〜1）。＋ を押してからキーかゲームパッドのボタンを押すと登録（右クリックで一覧から）。ゲームパッドは再生中にボタンを押すとつながります'
      : 'スクリプトでは Input::get_action("Jump")（押している間）・get_action_down（押した瞬間）・get_action_up（離した瞬間）・get_axis("Horizontal")（-1〜1）。＋ を押してからキーかゲームパッドのボタンを押すと登録（右クリックで一覧から）。ゲームパッドは再生中にボタンを押すとつながります'));
}

// ================= コンテンツブラウザ（シーン・スクリプト・プレハブをフォルダで整理する） =================
function renderProject() {
  browser.render();
  renderSave();
}

// 画像が読みこめたら、シーンビュー・サムネイルをかきなおす
let imagesRedraw = 0;
onImagesLoaded(() => {
  scene?.invalidate();
  cancelAnimationFrame(imagesRedraw);
  imagesRedraw = requestAnimationFrame(() => { if (project && !play) { browser.render(); inspector.refresh?.(); } redrawGame(); });
});
const browser = new ContentBrowser($('contentBrowser'), {
  project: () => project,
  playing: () => !!play,
  lang: () => lang,
  openFile: () => (activeTab.startsWith('code:') ? activeTab.slice(5) : null),
  editingPrefab: () => (!play && sel?.kind === 'prefab' ? sel.id : null),
  el,
  contextMenu,
  popup: (button, items) => { fillMenu(cbMenu, items); openMenu(cbMenu, button, button); },
  record,
  changed,
  log,
  openScene: (i) => openScene(i),
  playScene: (i) => startPlay(i),
  openScript: (file) => openScript(file),
  editPrefab: (p) => { if (!play) select({ kind: 'prefab', id: p.id }); },
  placePrefab: (name) => placePrefab(name),
  newScene: (folder) => addScene(folder),
  newScript: (folder) => newScript(false, folder),
  newPrefab: (folder) => newPrefab(folder),
  prefabFromSelection: (folder) => makePrefab(folder),
  canMakePrefab: () => !play && sel?.kind === 'object' && multi.length === 1,
  attachTarget: () => (!play && sel?.kind === 'object' && multi.length === 1 ? findSelected() : null),
  attach: (o, cls) => attachScript(o, cls),
  renameItem,
  duplicate: duplicateAssets,
  remove: removeAssets,
  importImages: (files, folder) => importImages(files, folder),
  placeImage: (name) => placeImage(name),
  placeSound: (name) => placeSound(name),
  previewSound,
  newAnim: (folder, image) => newAnim(folder, image),
  editAnim: (a) => { if (!play) select({ kind: 'anim', name: a.name }); },
  placeAnim: (name) => placeAnim(name),
  editingAnim: () => (!play && sel?.kind === 'anim' ? sel.name : null),
  setImageFilter: (im, filter) => { if (play || im.filter === filter) return; record(); im.filter = filter; changed(); },
  setFirstScene,
  showReferences,
});
const cbMenu = el('div', { class: 'menu', role: 'menu', hidden: true });
document.body.append(cbMenu);

// コンテンツブラウザの「複製」
function duplicateAssets(list) {
  if (play || !list.length) return;
  const scripts = list.filter((a) => a.kind === 'script');
  const rest = list.filter((a) => a.kind === 'scene' || a.kind === 'prefab' || a.kind === 'image' || a.kind === 'sound' || a.kind === 'anim');
  const keys = [];
  if (rest.length) {
    record();
    for (const a of rest) {
      const c = P.clone(a.item);
      if (a.kind === 'scene') {
        c.name = uniqueName(a.item.name, project.scenes);
        reid(c.objects);
        project.scenes.splice(project.scenes.indexOf(a.item) + 1, 0, c);
        if (project.scenes.indexOf(a.item) < project.scene) project.scene++;
        keys.push(`scene:${c.name}`);
      } else if (a.kind === 'image') {
        c.uid = P.newImageUid();
        c.name = uniqueName(a.item.name, project.images);
        imageData.set(c.uid, c.data);
        project.images.splice(project.images.indexOf(a.item) + 1, 0, c);
        keys.push(`image:${c.name}`);
      } else if (a.kind === 'sound') {
        c.uid = P.newImageUid();
        c.name = uniqueName(a.item.name, project.sounds);
        imageData.set(c.uid, c.data);
        project.sounds.splice(project.sounds.indexOf(a.item) + 1, 0, c);
        keys.push(`sound:${c.name}`);
      } else if (a.kind === 'anim') {
        c.name = uniqueName(a.item.name, project.anims);
        project.anims.splice(project.anims.indexOf(a.item) + 1, 0, c);
        keys.push(`anim:${c.name}`);
      } else {
        reid([c, ...(c.kids ?? [])]);
        c.name = uniqueName(a.item.name, project.prefabs);
        project.prefabs.splice(project.prefabs.indexOf(a.item) + 1, 0, c);
        keys.push(`prefab:${c.id}`);
      }
    }
  }
  for (const a of scripts) {
    const old = P.className(a.item.name);
    let name = `${old}2`;
    for (let i = 3; scriptNames().includes(name); i++) name = `${old}${i}`;
    const file = `${name}.${LANGS[lang].ext}`;
    project.scripts.splice(project.scripts.indexOf(a.item) + 1, 0, { name: file, code: a.item.code.replace(new RegExp(`\\b${old}\\b`, 'g'), name), folder: a.item.folder || '' });
    keys.push(`script:${file}`);
  }
  browser.sel = new Set(keys);
  changed();
}

// コンテンツブラウザの「削除」（フォルダは中身ごと）
function removeAssets({ folders, scenes, scripts, prefabs, images = [], sounds: soundList = [], anims = [] }) {
  if (play) return;
  if (scenes.length && scenes.length >= project.scenes.length) { alert('シーンは 1 つは要ります。全部のシーンは消せません'); return; }
  const n = folders.length + scenes.length + scripts.length + prefabs.length + images.length + soundList.length + anims.length;
  if (!n) return;
  // スクリプト（コード）は元に戻せないので、たずねる。フォルダの中身もたずねる
  const parts = [folders.length && `フォルダ ${folders.length}`, scenes.length && `シーン ${scenes.length}`, scripts.length && `スクリプト ${scripts.length}`, prefabs.length && `プレハブ ${prefabs.length}`, images.length && `画像 ${images.length}`, soundList.length && `音 ${soundList.length}`, anims.length && `アニメ ${anims.length}`].filter(Boolean).join('・');
  const inside = scenes.length + scripts.length + prefabs.length + images.length + soundList.length + anims.length;
  if (scripts.length && !confirm(`${parts} 個を削除しますか？\nスクリプト（${scripts.map((x) => x.name).join(', ')}）は元に戻せません`)) return;
  if (!scripts.length && folders.length && inside && !confirm(`${parts} 個を削除しますか？（フォルダの中身もいっしょに消えます。Ctrl + Z で元に戻せます）`)) return;
  record();
  const cur = project.scenes[project.scene];
  project.scenes = project.scenes.filter((x) => !scenes.includes(x));
  project.scene = Math.max(0, project.scenes.indexOf(cur));
  project.prefabs = project.prefabs.filter((x) => !prefabs.includes(x));
  // 消す前に、スクリプトの中で名前を使っている所を調べておく（消したあとに知らせる）
  const codeWarn = [...scenes.map((x) => ['scene', x.name]), ...prefabs.map((x) => ['prefab', x.name]), ...scripts.map((x) => ['script', x.name]),
    ...images.map((x) => ['image', x.name]), ...soundList.map((x) => ['sound', x.name]), ...anims.map((x) => ['anim', x.name])];
  const uses = images.reduce((s, im) => s + P.imageUses(project, im.name), 0);
  project.images = project.images.filter((x) => !images.includes(x));
  const soundUses = soundList.reduce((s, a) => s + P.soundUses(project, a.name), 0);
  project.sounds = project.sounds.filter((x) => !soundList.includes(x));
  const animUses = anims.reduce((s, a) => s + P.animUses(project, a.name), 0);
  project.anims = project.anims.filter((x) => !anims.includes(x));
  if (sel?.kind === 'anim' && !findAnim(sel.name)) sel = null;
  project.folders = project.folders.filter((f) => !folders.includes(f));
  for (const x of scripts) { states.delete(x.name); closeTab(x.name); }
  project.scripts = project.scripts.filter((x) => !scripts.includes(x));
  if (sel?.kind === 'prefab' && !findPrefab(sel.id)) sel = null;
  if (scenes.includes(cur)) { sel = sel?.kind === 'prefab' ? sel : null; multi = []; showTab('scene'); }
  changed();
  log('info', `${parts} 個を削除しました${scripts.length ? '' : '（Ctrl + Z で元に戻せます）'}`);
  if (uses) log('warn', `消した画像を使っている Sprite が ${uses} 個あります（何もかかれなくなります。インスペクターで画像を選びなおします）`);
  if (soundUses) log('warn', `消した音を使っている AudioSource が ${soundUses} 個あります（鳴らなくなります。インスペクターで音を選びなおします）`);
  if (animUses) log('warn', `消したアニメを使っている Flipbook が ${animUses} 個あります（動かなくなります。インスペクターでアニメを選びなおします）`);
  for (const x of prefabs) warnGameMode(x.name);
  const scriptUses = scripts.reduce((s, x) => s + P.allObjects(project).filter((o) => o.scripts?.some((b) => b.name === P.className(x.name))).length, 0);
  if (scriptUses) log('warn', `消したスクリプトが付いているオブジェクトが ${scriptUses} 個あります（「クラスが見つかりません」になります。インスペクターで外します）`);
  for (const [kind, name] of codeWarn) warnCodeUses(kind, name, 'を消しました');
}

// ================= 画像（コンテンツブラウザでインポートする。UE の Paper2D のスプライトにあたる） =================
const imageData = new Map(); // uid → data URL。元に戻す記録には入れないので、消した画像も Ctrl + Z で戻せるようにここに取っておく
const rememberImages = () => { for (const im of [...project.images, ...(project.sounds ?? [])]) imageData.set(im.uid, im.data); };
const readAsDataURL = (file) => new Promise((ok, ng) => {
  const r = new FileReader();
  r.onload = () => ok(r.result);
  r.onerror = () => ng(r.error ?? new Error('読めませんでした'));
  r.readAsDataURL(file);
});
// 画像のファイル → { w, h, data }。大きすぎれば縮める（PNG で縮めないときはそのまま）
async function decodeImageFile(file) {
  const bmp = await createImageBitmap(file);
  const ow = bmp.width, oh = bmp.height; // close() のあとは 0 になるので先に取っておく
  const k = Math.min(1, P.MAX_IMAGE_SIDE / Math.max(ow, oh));
  const w = Math.max(1, Math.round(ow * k)), h = Math.max(1, Math.round(oh * k));
  let data;
  if (k === 1 && file.type === 'image/png') data = await readAsDataURL(file);
  else {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, w, h);
    data = file.type === 'image/jpeg' ? c.toDataURL('image/jpeg', 0.9) : c.toDataURL('image/png');
  }
  bmp.close?.();
  return { w, h, data, shrunk: k < 1, ow, oh };
}
// 画像と音のファイルを読みこむ（コンテンツブラウザへのドロップ・＋ 追加）
async function importImages(files, folder = '') {
  if (play) { status('再生中はインポートできません（■ で止めてから）'); return; }
  const audio = [...files].filter(isAudioFile);
  const list = [...files].filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type));
  const skipped = [...files].length - list.length - audio.length;
  if (skipped) log('warn', `画像・音でないファイル ${skipped} 個は読みませんでした（画像は PNG・JPG・GIF・WebP、音は WAV・OGG・MP3 が使えます）`);
  if (audio.length) await importSounds(audio, folder);
  if (!list.length) return;
  const made = [];
  for (const f of list) {
    try {
      const d = await decodeImageFile(f);
      const base = f.name.replace(/\.[^.]*$/, '').replace(/[\t\n\\]/g, '_').trim() || 'Image';
      made.push({ uid: P.newImageUid(), name: uniqueName(base, [...project.images, ...made]), folder, w: d.w, h: d.h,
        filter: d.w <= 256 && d.h <= 256 ? 'pixel' : 'smooth', data: d.data });
      if (d.shrunk) log('info', `${f.name} は ${d.ow} × ${d.oh} と大きいので、${d.w} × ${d.h} に縮めました`);
    } catch (e) {
      log('error', `${f.name} を読み込めませんでした: ${e.message}`);
    }
  }
  if (!made.length) return;
  record();
  for (const im of made) { imageData.set(im.uid, im.data); project.images.push(im); }
  browser.sel = new Set(made.map((im) => `image:${im.name}`));
  changed();
  log('info', `画像 ${made.map((im) => `「${im.name}」(${im.w} × ${im.h})`).join('・')} をインポートしました。シーンビューへドラッグすると Sprite を置けます`);
  const size = P.imagesSize(project);
  if (size > 3e6) log('warn', `画像が合わせて約 ${(size / 1e6).toFixed(1)} MB あります。ブラウザに保存できるのは 5 MB くらいまでなので、小さい画像にするか、JSON に書き出しておきます`);
}

// ================= 音（コンテンツブラウザでインポートする。Audio.Play("名前") と AudioSource で鳴らす） =================
const isAudioFile = (f) => /^audio\//.test(f.type) || /\.(wav|ogg|mp3|m4a)$/i.test(f.name);
const MAX_SOUND_BYTES = 2e6;
async function importSounds(files, folder = '') {
  if (play) { status('再生中はインポートできません（■ で止めてから）'); return; }
  const made = [];
  for (const f of files) {
    if (f.size > MAX_SOUND_BYTES) {
      log('error', `${f.name} は ${(f.size / 1e6).toFixed(1)} MB と大きすぎます（${MAX_SOUND_BYTES / 1e6} MB まで。ブラウザに保存できるのは 5 MB くらいなので、短くするか OGG・MP3 にします）`);
      continue;
    }
    try {
      const data = await readAsDataURL(f);
      const bytes = dataToBytes(data);
      let buffer;
      try { buffer = await sounds.context().decodeAudioData(bytes.buffer.slice(0)); } catch { throw new Error('音のファイルとして読めません（WAV・OGG・MP3 が使えます）'); }
      const base = f.name.replace(/\.[^.]*$/, '').replace(/[\t\n\\]/g, '_').trim() || 'Sound';
      const type = /^data:audio\//.test(data) ? data : data.replace(/^data:[^;]*;/, `data:audio/${/\.ogg$/i.test(f.name) ? 'ogg' : /\.mp3$/i.test(f.name) ? 'mpeg' : 'wav'};`);
      made.push({ uid: P.newImageUid(), name: uniqueName(base, [...project.sounds, ...made]), folder, dur: Math.round(buffer.duration * 1000) / 1000, data: type });
    } catch (e) {
      log('error', `${f.name} を読み込めませんでした: ${e.message}`);
    }
  }
  if (!made.length) return;
  record();
  for (const a of made) { imageData.set(a.uid, a.data); project.sounds.push(a); }
  browser.sel = new Set(made.map((a) => `sound:${a.name}`));
  changed();
  log('info', `音 ${made.map((a) => `「${a.name}」(${a.dur.toFixed(1)} 秒)`).join('・')} をインポートしました。スクリプトから ${lang === 'cpp' ? 'Audio::play' : 'Audio.Play'}("${made[0].name}") で鳴らせます（シーンビューへドラッグすると AudioSource を置けます）`);
  const size = P.soundsSize(project) + P.imagesSize(project);
  if (size > 3e6) log('warn', `画像と音が合わせて約 ${(size / 1e6).toFixed(1)} MB あります。ブラウザに保存できるのは 5 MB くらいまでなので、小さいものにするか、JSON に書き出しておきます`);
}
// 音から AudioSource 付きのオブジェクトを作る（x, y を省くと、いま見ている所の真ん中）
function placeSound(name, x, y, z) {
  if (play) return;
  const a = project.sounds.find((q) => q.name === name);
  if (!a) return;
  record();
  const at = x === undefined ? scene.spawn() : { x, y, z: z ?? 0 };
  const o = P.newObject(project.nextId++, uniqueName(a.name, project.objects), at.x, at.y, at.z);
  o.au = P.audioDefaults(P.dimOf(project), a.name);
  project.objects.push(o);
  sel = { kind: 'object', id: o.id };
  multi = [o.id];
  changed();
}
function previewSound(name) { const a = project.sounds.find((q) => q.name === name); if (a) sounds.preview(a.data); }

// 画像から Sprite 付きのオブジェクトを作る（x, y を省くと、いま見ている所の真ん中）
function placeImage(name, x, y) {
  if (play) return;
  const im = project.images.find((q) => q.name === name);
  if (!im) return;
  if (is3dProject() && !view2d()) showTab('scene2d'); // 3D のプロジェクトでは、画像は画面に重ねるもの
  record();
  const at = x === undefined ? scene.spawn2d() : { x, y };
  const o = P.newObject(project.nextId++, uniqueName(im.name, project.objects), at.x, at.y);
  o.spr = { ...P.spriteDefaults(null, im.name), w: im.w, h: im.h };
  project.objects.push(o);
  sel = { kind: 'object', id: o.id };
  multi = [o.id];
  changed();
}

// ================= アニメ（Flipbook。UE の Paper2D のフリップブックにあたる） =================
// 新しいアニメ（image を渡すと、その画像を使うアニメ）。作ったらインスペクターで開く
function newAnim(folder = browser.cur, image = '') {
  if (play) return;
  record();
  const a = P.newAnim(uniqueName(image || 'Anim', project.anims), folder, image);
  const im = project.images.find((x) => x.name === image);
  if (im) {
    // 横に並んだシートなら高さの正方形、縦なら幅の正方形のマスで切っておく（あとでインスペクターで変えられる）
    const cell = Math.min(im.w, im.h);
    a.frames = P.gridFrames(im.w, im.h, cell, cell);
  }
  project.anims.push(a);
  sel = { kind: 'anim', name: a.name };
  multi = [];
  changed();
  browser.reveal('anim', a);
  log('info', `アニメ「${a.name}」を作りました。インスペクターで画像とコマを決めます`);
}
// アニメから Sprite + Flipbook のオブジェクトを作る
function placeAnim(name, x, y) {
  if (play) return;
  const a = findAnim(name);
  if (!a) return;
  if (is3dProject() && !view2d()) showTab('scene2d');
  record();
  const at = x === undefined ? scene.spawn2d() : { x, y };
  const o = P.newObject(project.nextId++, uniqueName(a.name, project.objects), at.x, at.y);
  const f = a.frames[0];
  o.spr = { ...P.spriteDefaults(null, a.image), w: f?.w ?? 32, h: f?.h ?? 32 };
  o.fb = { ...P.COMPONENTS.fb.make(), anim: a.name };
  project.objects.push(o);
  sel = { kind: 'object', id: o.id };
  multi = [o.id];
  changed();
}

function deletePrefab(p) {
  if (play) return;
  record();
  project.prefabs = project.prefabs.filter((x) => x !== p);
  if (sel?.kind === 'prefab' && sel.id === p.id) sel = null;
  changed();
  warnGameMode(p.name);
}
// 消したプレハブを Game Mode で選んでいたら知らせる
function warnGameMode(name) {
  const uses = P.gameModeUses(project, name);
  if (uses.length) log('warn', `消したプレハブ「${name}」を Game Mode で選んでいます（${uses.map((u) => `${u.scene ? `シーン「${u.scene.name}」` : 'プロジェクト'}の${P.GAME_MODE_NAMES[u.key]}`).join('・')}）。出てこなくなるので、何も選んでいないときのインスペクターで選びなおします`);
}

// x, y, z を省くと、いま見ている所に置く（3D のものは 3D のビューの中心の床、2D のものは 2D のビューの中心）
function placePrefab(name, x, y, z) {
  if (play) return;
  const p = project.prefabs.find((q) => q.name === name);
  if (!p) return;
  record();
  const o = clonePrefab(p);
  const kids = o.kids ?? [];
  delete o.kids;
  o.name = uniqueName(p.name, project.objects);
  delete o.folder;
  const at = x === undefined ? (is3dProject() && !isHud(p) ? scene3d.spawnPoint() : scene.spawn2d()) : { x, y, z };
  o.tf.x = at.x;
  o.tf.y = at.y;
  if (at.z !== undefined && is3dProject() && !isHud(p)) o.tf.z = at.z;
  const ap = T.anchorPoint(o); // アンカーのあるプレハブは、置いた所がアンカーの点からの位置になるように
  if (ap) { o.tf.x = round4(at.x - ap.x); o.tf.y = round4(at.y - ap.y); }
  delete o.prefab;
  project.objects.push(o, ...kids);
  sel = { kind: 'object', id: o.id };
  multi = [o.id];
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

function newScript(attach = false, folder = browser.cur) {
  const name = askScriptName('スクリプトの名前（クラス名になります）', 'NewScript');
  if (!name) return;
  const file = `${name}.${LANGS[lang].ext}`;
  project.scripts.push({ name: file, code: P.scriptTemplate(lang, name, P.dimOf(project)), folder });
  if (attach && !play) {
    const o = findSelected();
    if (o) { record(); o.scripts.push({ name, fields: {} }); }
  }
  changed();
  openScript(file);
  browser.reveal('script', project.scripts.at(-1));
}

// newName を渡すと、たずねずにその名前にする（コンテンツブラウザ）。直せないときは理由を返す
function renameScript(file, newName) {
  const old = P.className(file);
  let name = newName;
  if (name !== undefined) {
    name = name.replace(/\.(cs|cpp)$/, '');
    if (!P.validName(name)) return '英字で始まる、英数字と _ だけの名前にします（例: Player, EnemySpawner）';
    if (name !== old && scriptNames().includes(name)) return `${name} はもうあります（クラス名は名前で探すので、フォルダがちがっても同じ名前にはできません）`;
  } else name = askScriptName(`${file} の新しい名前`, old);
  if (!name || name === old) return null;
  const s = project.scripts.find((x) => x.name === file);
  if (codeFile === file) { states.delete(file); codeFile = null; }
  s.code = s.code.replace(new RegExp(`\\b${old}\\b`, 'g'), name);
  s.name = `${name}.${LANGS[lang].ext}`;
  for (const o of P.allObjects(project)) for (const b of o.scripts ?? []) if (b.name === old) b.name = name;
  if (project.meta[old]) { project.meta[name] = project.meta[old]; delete project.meta[old]; }
  states.delete(file);
  openTabs = openTabs.map((t) => (t === file ? s.name : t));
  if (activeTab === `code:${file}`) activeTab = `code:${s.name}`;
  changed();
  if (activeTab === `code:${s.name}`) showTab(activeTab);
  log('info', `${file} を ${s.name} にしました（クラス名と、付いているオブジェクトも変えました）`);
  warnCodeUses('script', file, 'の名前を変えました');
  return null;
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
  // 3D のプロジェクトは、3D のシーンと、画面に重ねる 2D（スコアなど）を別のタブで編集する
  const fixed = is3dProject()
    ? [['scene', '# シーン', '3D のシーン（箱・球・カメラ・光など）'], ['scene2d', '# 2D（画面）', '画面に重ねる 2D（Shape・Label。スコアなどの表示）'], ['game', '▶ ゲーム']]
    : [['scene', '# シーン'], ['game', '▶ ゲーム']];
  const btns = fixed.map(([id, label, title]) => el('button', { type: 'button', role: 'tab', class: activeTab === id ? 'on' : '', title: title ?? null, onclick: () => showTab(id) }, label));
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
  if (id === 'scene2d' && !is3dProject()) id = 'scene';
  if (codeFile && activeTab.startsWith('code:')) states.set(codeFile, view.state);
  const wasFlat = view2d();
  activeTab = id;
  // 「シーン」と「2D（画面）」は同じ場所（シーンビュー）を、3D と 2D で切りかえて使う
  const kind = id.startsWith('code:') ? 'code' : id === 'scene2d' ? 'scene' : id;
  if (kind === 'scene') {
    applyDim();
    // はじめて見るビューだけ全体に合わせる（タブを行き来しても視点は残す）
    if (wasFlat !== view2d() && !fitted.has(scene.active)) scene.fit();
  }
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
    if (loc?.run) li.append(el('a', { title: loc.title ?? 'クリックでそこへ', onclick: loc.run }, text));
    else if (loc && project?.scripts.some((s) => s.name === loc.file)) {
      li.append(el('a', { title: 'クリックでその行へ', onclick: () => openScript(loc.file, loc.line, loc.col) }, text));
    } else li.textContent = text;
    ol.append(li);
    while (ol.children.length > 500) ol.firstElementChild.remove();
  }
  const k = kind === 'error' ? 'error' : kind === 'warn' ? 'warn' : 'log';
  consoleCount[k]++;
  $('consoleCounts').textContent = `ログ ${consoleCount.log} ・ 警告 ${consoleCount.warn} ・ エラー ${consoleCount.error}`;
  ol.scrollTop = ol.scrollHeight;
  if (kind === 'error' && bottomTab !== 'console' && !document.body.classList.contains('drawer')) showBottom('console'); // エラーは見のがさないように
  updateConsoleBadge();
}
// 「コンソール」タブの数（見ていないときの警告・エラー）
function updateConsoleBadge() {
  const b = $('consoleBadge');
  if (!b) return;
  const n = consoleCount.error || consoleCount.warn;
  b.textContent = n ? String(n) : '';
  b.className = 'tab-count ' + (consoleCount.error ? 'error' : consoleCount.warn ? 'warn' : '');
}
function clearConsole() {
  $('console').replaceChildren();
  consoleCount = { log: 0, warn: 0, error: 0 };
  $('consoleCounts').textContent = '';
  updateConsoleBadge();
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
    // ファイル名とクラス名がそろっているか（そろっていないと、インスペクターで付けられない）。
    // Behaviour を継承したクラスがないファイル（インターフェースや道具だけのファイル）は調べない
    for (const s of scripts) {
      const name = P.className(s.name);
      if (!project.meta[name] && /:\s*(public\s+)?Behaviour\b/.test(s.code)) log('warn', `${s.name} の中にスクリプトのクラス ${name} が見つかりません（ファイル名とクラス名をそろえます。${lang === 'cpp' ? 'REGISTER_SCRIPT も書きます' : 'Behaviour を継承します'}）`, { file: s.name, line: 1, col: 1 });
    }
  }
  // 付いているのに見つからないスクリプト
  for (const sc of project.scenes) {
    for (const o of sc.objects) for (const b of o.scripts) if (!project.meta[b.name]) log('warn', `シーン「${sc.name}」の「${o.name}」に付いているスクリプト ${b.name} がありません`);
  }
  for (const o of project.prefabs) {
    for (const b of o.scripts) if (!project.meta[b.name]) log('warn', `プレハブ「${o.name}」に付いているスクリプト ${b.name} がありません`);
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

// start: 再生を始めるシーンの番号（ふだんは開いているシーン）
// simulate: シミュレート（シーンビューのまま動かす。キー・マウス・ゲームパッドはゲームに届かない）
async function startPlay(start = project.scene, simulate = false) {
  if (play || busy) return;
  busy = true;
  updatePlayButtons();
  try { sounds.stopAll(); sounds.setPaused(false); sounds.ensure(); } catch { /* 音が使えない環境 */ }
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
    play = { session: null, list: [], scene: '', selected: null, selId: sel?.kind === 'object' ? sel.id : 0, frame: null, paused: false, listKey: '',
      simulate, kept: new Set(), touched: new Map(), noteUntil: 0 };
    play.session = new GameSession(handle, {
      onFrame: (cmds, strings) => {
        play.frame = { cmds, strings };
        drawGame(cmds, strings);
        scene.invalidate();
      },
      onOutput: output,
      onSnapshot: onSnapshot,
      onSave: (text) => { saveData = P.parseSave(text); storeSave(); },
      onFps: (fps) => { fpsNow = fps; if (!play?.paused && performance.now() > play.noteUntil) status(`${playWord()}（${fps} fps）`, 'run'); },
      onStop: ({ error }) => {
        flushOutput();
        endPlay(false);
        if (error) {
          log('error', error);
          status('エラーで止まりました', 'err');
        }
      },
    }, () => {
      const f = input.take(); // シミュレートでも読んで捨てる（押した記録をためないように）
      return play?.simulate ? NO_INPUT : f;
    }, () => play?.selId ?? 0);
    document.body.classList.add('playing');
    document.body.classList.toggle('simulating', simulate);
    $('playBanner').hidden = false;
    $('playBanner').textContent = simulate
      ? 'シミュレート中です（キー・マウスはゲームに届きません）。ヒエラルキーで選んだ物は、シーンビューのドラッグやインスペクターで動かせます。K で「変更をシーンに残す」、ほかは停止すると元に戻ります'
      : '再生中です。ここで変えた値は、停止すると元に戻ります（オブジェクトを選んで K を押すと、その値をシーンに残せます）';
    status(playWord(), 'run');
    if (simulate) showTab('scene');
    else {
      showTab('game');
      $('gameCanvas').focus();
    }
    play.session.load(P.toSceneText(project, start, saveData), (Math.random() * 2 ** 31) | 0);
    if (project.scenes.length > 1) log('info', `シーン「${project.scenes[start].name}」から再生します`);
    renderHierarchy();
    renderProject();
    renderInspector();
  } finally {
    busy = false;
    updatePlayButtons();
  }
}

const NO_INPUT = { down: 0, pressed: 0, mx: 0, my: 0, mflags: 0, lx: 0, ly: 0 };
const playWord = () => (play?.simulate ? 'シミュレート中' : '再生中');

function onSnapshot(text) {
  if (!play) return;
  const snap = P.parseSnapshot(text);
  const key = snap.scene + JSON.stringify(snap.list);
  if (key !== play.listKey) {
    play.listKey = key;
    play.list = snap.list;
    play.scene = snap.scene;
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
  try { sounds.stopAll(); sounds.setPaused(false); } catch { /* 音が使えない環境 */ }
  document.body.classList.remove('playing', 'simulating');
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
  const kept = play.kept.size;
  endPlay(true);
  status(kept ? `停止しました（${kept} 個のオブジェクトの変更を残しました。Ctrl + Z で取り消せます。ほかは元に戻りました）` : '停止しました（再生中の変更は元に戻りました）');
  showTab('scene');
}

function togglePlay() {
  if (play) stopPlay();
  else startPlay(project.scene);
}

function toggleSimulate() {
  if (play) stopPlay();
  else startPlay(project.scene, true);
}

// ---- 再生中の変更をシーンに残す ----
// 選んでいる再生中のオブジェクトを、シーンのどのオブジェクトに書き戻せるか（だめなときは why）
function keepTarget() {
  if (!play?.selected) return { why: '' };
  const h = play.list.find((x) => x.id === play.selId);
  if (h?.fromPrefab) return { why: '再生中に Instantiate で作ったオブジェクトなので、シーンには残せません' };
  const si = project.scenes.findIndex((sc) => sc.objects.some((o) => o.id === play.selId));
  if (si < 0) return { why: '再生中に作られたオブジェクトなので、シーンには残せません' };
  const obj = project.scenes[si].objects.find((o) => o.id === play.selId);
  if ((play.selected.parent || 0) !== (obj.parent || 0)) return { why: '再生中に親が変わったので残せません（親子はシーンビューかヒエラルキーで直します）' };
  return { si, obj };
}

function keepChanges() {
  const t = keepTarget();
  if (!t.obj) { if (t.why) { status(t.why, 'err'); play.noteUntil = performance.now() + 4000; } return; }
  record();
  P.keepRuntime(t.obj, play.selected, play.touched.get(play.selId));
  play.kept.add(play.selId);
  const where = t.si === project.scene ? '' : `（シーン「${project.scenes[t.si].name}」）`;
  saveSoon();
  renderProject();
  renderInspector();
  status(`「${t.obj.name}」のいまの値をシーンに残しました${where}。停止したあと Ctrl + Z で取り消せます`, 'run');
  play.noteUntil = performance.now() + 4000;
}

function togglePause() {
  if (!play) return;
  play.paused = !play.paused;
  play.session.setPaused(play.paused);
  try { sounds.setPaused(play.paused); } catch { /* 音が使えない環境 */ }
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
  const sb = $('simBtn');
  sb.classList.toggle('on', !!play?.simulate);
  sb.disabled = busy || (!!play && !play.simulate);
  sb.title = play?.simulate ? 'シミュレートをやめる（Alt + S）' : 'シミュレート（Alt + S）: シーンビューのまま動かす。キー・マウスはゲームに届かない';
  $('pauseBtn').disabled = !play;
  $('pauseBtn').classList.toggle('on', !!play?.paused);
  $('stepBtn').disabled = !play?.paused;
}

// ================= ゲーム画面 =================
const gameCanvas = $('gameCanvas');
const gctx = gameCanvas.getContext('2d');
const gameGL = new Renderer3D($('gameGL')); // 3D のプロジェクトの形をかく（2D の命令は gameCanvas に重ねる）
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
  gameGL.size(gameCanvas.width, gameCanvas.height);
  redrawGame();
}
new ResizeObserver(fitGame).observe($('screenWrap'));
// プロジェクトの画面の大きさをゲーム画面・シーンビュー・エンジンにそろえる
function applyScreen() {
  const { w, h } = P.screenOf(project);
  T.setAnchorSpace(w, h, project.dim); // アンカーの点は画面の大きさで決まる
  $('screenSizeText').textContent = `${w} × ${h}`;
  if (!setScreen(w, h)) return;
  lastFrame = null; // 前の大きさでかいた画面は捨てる
  fitGame();
  scene.invalidate();
}

// Stat 表示（ゲームタブの「Stat」。エディタの設定なので、このブラウザに覚える）
let statsOn = localStorage.getItem(STORE + 'stats') === '1';
let fpsNow = 0, drawMs = null;
function overlayStats(cmds) {
  const st = readStats(cmds);
  if (st && (statsOn || st.show)) drawStats(gctx, st, { fps: fpsNow, draw: drawMs });
}
function renderStatsBtn() {
  $('statsBtn').classList.toggle('on', statsOn);
  $('statsBtn').setAttribute('aria-pressed', String(statsOn));
}
$('statsBtn').addEventListener('click', () => {
  statsOn = !statsOn;
  try { localStorage.setItem(STORE + 'stats', statsOn ? '1' : '0'); } catch { /* 覚えられなくても使える */ }
  renderStatsBtn();
  redrawGame();
});
renderStatsBtn();

function drawGame(cmds, strings) {
  lastFrame = { cmds, strings };
  const k = gameCanvas.width / WIDTH;
  gctx.setTransform(k, 0, 0, k, 0, 0);
  const t0 = performance.now();
  render(gctx, cmds, strings, sounds, gameGL);
  drawMs = performance.now() - t0;
  overlayStats(cmds);
}
function redrawGame() {
  const k = gameCanvas.width / WIDTH;
  gctx.setTransform(k, 0, 0, k, 0, 0);
  if (lastFrame) { render(gctx, lastFrame.cmds, lastFrame.strings, null, gameGL); overlayStats(lastFrame.cmds); return; }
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
// 2D のビュー（sceneview.js）と 3D のビュー（sceneview3d.js）。3D のプロジェクトでは、「# 2D（画面）」タブで 2D のビューにする
// 3D のプロジェクトで「2D（画面）」タブを開いているか
const view2d = () => activeTab === 'scene2d';
const fitted = new Set(); // このプロジェクトで一度全体に合わせたビュー
const isSceneTab = () => activeTab === 'scene' || activeTab === 'scene2d';
const use3d = () => !!project && is3dProject() && !view2d();
// タイルマップを塗る道具（move なら塗らずに、いつもどおり選ぶ・動かす）と、パレットで選んだタイルの番号
const tilePaint = { tool: 'move', tile: 0 };
function setTilePaint(patch) {
  Object.assign(tilePaint, patch);
  renderInspector();
  scene.invalidate();
}
let paintUndo = null, paintDirty = false;
// シーンビューで塗る。phase: start（押した）/ move（ドラッグ）/ end（離した）/ once（塗りつぶし・スポイト）
function paintTiles(id, tool, cells, phase) {
  const o = findObject(id);
  if (!o?.tm || play) return;
  const m = o.tm;
  if (tool === 'pick') {
    const v = m.tiles[cells[0].y * m.cols + cells[0].x];
    setTilePaint(v >= 0 ? { tool: 'pen', tile: v } : { tool: 'erase' });
    return;
  }
  if (phase === 'start' || phase === 'once') { paintUndo = sceneState(); paintDirty = false; }
  if (tool === 'fill') paintDirty = P.floodTiles(m, cells[0].x, cells[0].y, tilePaint.tile) > 0 || paintDirty;
  else {
    const v = tool === 'erase' ? -1 : tilePaint.tile;
    for (const c of cells) {
      const i = c.y * m.cols + c.x;
      if (m.tiles[i] !== v) { m.tiles[i] = v; paintDirty = true; }
    }
  }
  scene.invalidate();
  if (phase === 'end' || phase === 'once') {
    if (paintDirty && paintUndo) {
      undoStack.push(paintUndo);
      if (undoStack.length > 200) undoStack.shift();
      redoStack = [];
      changed();
    }
    paintUndo = null;
    paintDirty = false;
  }
}

const viewOpts = {
  getBackground: () => project?.background ?? 0,
  getSelected: () => (play ? play.selId : sel?.kind === 'object' ? sel.id : 0),
  getSelectedIds: () => (project ? selectedIds() : []),
  // 再生中の子は、親から見た値しか届かないので、シーンビューでは枠を出さない（インスペクターで変える）
  getRuntimeSelected: () => (play?.selected && !play.selected.parent ? play.selected : null),
  onSelectMany: (ids, primary) => selectObjects(ids, primary),
  onMoveMany: (moves, final) => {
    if (play) return;
    if (moves.length) {
      if (!pendingUndo) pendingUndo = sceneState();
      // ビューの値はワールドの値。子は親から見た値にする（親を先に動かすので、親子をまとめて動かしても子は 2 回動かない）
      const byId = byIdOf();
      const list = moves.map((m) => ({ m, o: findObject(m.id) })).filter((q) => q.o).sort((a, b) => T.depthOf(byId, a.o) - T.depthOf(byId, b.o));
      for (const { m, o } of list) {
        const ch = {};
        // 位置（2D・3D）と、3D のビューでは回転・大きさも
        for (const k of TF_KEYS) if (m[k] !== undefined) ch[`tf.${k}`] = m[k];
        for (const [path, v] of Object.entries(toLocal(o, ch, byId))) o.tf[path.slice(3)] = +v;
      }
    }
    if (final && pendingUndo) {
      undoStack.push(pendingUndo);
      redoStack = [];
      pendingUndo = null;
    }
    saveSoon();
    scene.invalidate();
    inspector.refresh();
  },
  onEdit: (id, changes, final) => {
    const o = play ? null : findObject(id);
    editPaths(o ? toLocal(o, changes) : changes, final);
  },
  onDropPrefab: (name, x, y) => placePrefab(name, x, y),
  onDropImage: (name, x, y) => placeImage(name, x, y),
  onDropSound: (name, x, y, z) => placeSound(name, x, y, z),
  onDropAnim: (name, x, y) => placeAnim(name, x, y),
  paintTool: () => (tilePaint.tool === 'move' ? null : tilePaint),
  onPaint: (id, tool, cells, phase) => paintTiles(id, tool, cells, phase),
  getImages: () => project?.images ?? [],
  isPlaying: () => !!play,
  getFrame: () => play?.frame ?? null,
  gizmos: () => $('gizmoChk').checked,
  isLocked: (id) => {
    if (play || !project) return false;
    const byId = byIdOf(), o = byId.get(id);
    return !!o && flagIn(byId, o, 'lock');
  },
  local: () => snapCfg.local,
  shading: () => viewCfg.shading,
  flags: () => viewCfg,
  aspect: () => WIDTH / HEIGHT,
  flySpeed: () => viewCfg.fly,
  onFlySpeed: (dir) => setFlySpeed(FLY_SPEEDS[Math.min(FLY_SPEEDS.length - 1, Math.max(0, FLY_SPEEDS.indexOf(viewCfg.fly) + dir))]),
  onViewMode: () => renderViewBar(),
};
// シーンビューに出すもの（隠したものと、その子は出さない）
const shown = (list) => { const byId = byIdOf(); return worldView(list.filter((o) => !flagIn(byId, o, 'hide'))); };
const scene2d = new SceneView($('sceneCanvas'), { ...viewOpts, snap: () => snapFor(false), getObjects: () => (play || !project ? [] : shown(objects2d())) });
const scene3d = new SceneView3D($('scene3d'), { ...viewOpts, snap: () => snapFor(true), getObjects: () => (play || !project ? [] : shown(objects3d())) });
// いま見えている方のビューにまとめて伝える
const scene = {
  get active() { return use3d() ? scene3d : scene2d; },
  invalidate() { scene2d.invalidate(); scene3d.invalidate(); },
  fit() { this.active.fit(); fitted.add(this.active); },
  zoomBy(f) { this.active.zoomBy(f); },
  // 選んでいるものに合わせる（3D のプロジェクトでは、そのものを編集する方のビューにする）
  focusSelected() {
    const o = play ? play.selected : sel?.kind === 'object' ? findSelected() : null;
    if (o && is3dProject() && view2d() !== isHud(o)) showTab(isHud(o) ? 'scene2d' : 'scene');
    this.active.focusSelected();
  },
  spawn2d() { return { x: Math.round(scene2d.cam.x / 8) * 8, y: Math.round(scene2d.cam.y / 8) * 8 }; },
  // 新しいオブジェクトを置く所
  spawn() { return use3d() ? scene3d.spawnPoint() : { ...this.spawn2d(), z: 0 }; },
};

// 2D / 3D に合わせて、シーンビューとツールバーを切りかえる
function applyDim() {
  const d3 = !!project && is3dProject();
  const three = use3d();
  document.body.classList.toggle('dim3', d3);
  $('sceneCanvas').hidden = three;
  $('scene3d').hidden = !three;
  renderSnapBar();
  $('gizmoLabel').hidden = d3; // 画面に重ねる 2D には当たり判定を付けない。3D のビューでは「表示」メニューに入れる
  renderViewBar();
  $('sceneHint').textContent = three
    ? 'クリック: 選ぶ ／ 矢印: 移動 ／ アーチ: 回す ／ Shift + 矢印: その向きに大きさ ／ Shift + 中心: 全体の大きさ ／ 本体: 床と平行に移動 ／ 右ドラッグ: 視点を回す ／ 右ボタン + W A S D・Q E: 飛ぶ ／ 中ドラッグ（Shift + 右）: 平行移動 ／ ホイール: 近づく ／ X: 矢印をワールド・ローカルの向きに ／ End: 真下の面まで落とす ／ H: 隠す ／ 右上の X・Y・Z: 横・上・前から見る'
    : d3 ? `画面に重ねる 2D の Shape・Label（スコアなど）。左上が (0, 0)、画面は ${WIDTH} × ${HEIGHT}。3D のものは「# シーン」タブで編集します`
      : 'クリック: 選ぶ（Shift / Ctrl で足す） ／ ドラッグ: 移動 ／ 何もない所をドラッグ: 範囲選択 ／ 角: 大きさ ／ ○: 回転 ／ 右ドラッグ: 視点移動 ／ ホイール: ズーム ／ H: 隠す';
  scene.invalidate();
}

// プロジェクトを 2D / 3D にする（シーンのオブジェクトはそのまま）
function setDim(d) {
  if (play || P.dimOf(project) === d) return;
  record();
  project.dim = d;
  if (activeTab === 'scene2d') activeTab = 'scene';
  applyDim();
  renderTabs();
  changed();
  scene.fit();
  log('info', d === 3
    ? '3D のプロジェクトにしました。＋ で箱・球・カメラ・光などを置けます。Shape・Label は画面に重ねてかきます（「# 2D（画面）」タブで編集）'
    : '2D のプロジェクトにしました。Mesh・Light・Camera はかかれません');
}

// ---- スナップの刻みと、矢印の向き（ワールド / ローカル）。エディタの設定なので、プロジェクトではなくこのブラウザに覚える ----
const SNAP_CHOICES = {
  move2: [1, 2, 4, 8, 16, 32], // 2D（ピクセル）
  move3: [0.05, 0.1, 0.25, 0.5, 1, 2], // 3D
  rot: [1, 5, 10, 15, 30, 45, 90],
  scale: [0.01, 0.05, 0.1, 0.25, 0.5, 1],
};
const SNAP_DEFAULT = { on: true, move2: 8, move3: 0.5, rot: 15, scale: 0.1, local: false };
const snapCfg = (() => {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STORE + 'snap') || 'null'); } catch { /* こわれていれば最初の値 */ }
  const c = { ...SNAP_DEFAULT };
  if (saved && typeof saved === 'object') {
    if (typeof saved.on === 'boolean') c.on = saved.on;
    if (typeof saved.local === 'boolean') c.local = saved.local;
    for (const k of Object.keys(SNAP_CHOICES)) if (SNAP_CHOICES[k].includes(saved[k])) c[k] = saved[k];
  }
  return c;
})();
const saveSnap = () => { try { localStorage.setItem(STORE + 'snap', JSON.stringify(snapCfg)); } catch { /* 保存できなくても使える */ } };
// シーンビューに渡す刻み（そろえないときは null）
const snapFor = (three) => (snapCfg.on ? { move: three ? snapCfg.move3 : snapCfg.move2, rot: snapCfg.rot, scale: snapCfg.scale } : null);
function renderSnapBar() {
  const three = use3d();
  const moveKey = three ? 'move3' : 'move2';
  const fill = (id, key, fmt) => {
    const s = $(id);
    s.dataset.key = key;
    s.replaceChildren(...SNAP_CHOICES[key].map((v) => el('option', { value: String(v) }, fmt(v))));
    s.value = String(snapCfg[key]);
  };
  fill('snapMove', moveKey, (v) => (three ? `移動 ${v}` : `移動 ${v}px`));
  fill('snapRot', 'rot', (v) => `回転 ${v}°`);
  fill('snapScale', 'scale', (v) => `大きさ ${v}`);
  $('snapScale').hidden = !three; // 2D の大きさは、見た目の大きさを移動の刻みにそろえる
  $('snapChk').checked = snapCfg.on;
  $('snapBar').classList.toggle('off', !snapCfg.on);
  $('spaceBtn').hidden = !three;
  $('spaceBtn').textContent = snapCfg.local ? 'ローカル' : 'ワールド';
  $('spaceBtn').classList.toggle('on', snapCfg.local);
  $('spaceBtn').setAttribute('aria-pressed', String(snapCfg.local));
}
for (const id of ['snapMove', 'snapRot', 'snapScale']) {
  $(id).addEventListener('change', (e) => {
    const s = e.target, v = Number(s.value);
    if (SNAP_CHOICES[s.dataset.key].includes(v)) snapCfg[s.dataset.key] = v;
    if (!snapCfg.on) snapCfg.on = true; // 刻みを選んだら、そろえるのもオンにする
    saveSnap();
    renderSnapBar();
  });
}
$('snapChk').addEventListener('change', () => { snapCfg.on = $('snapChk').checked; saveSnap(); renderSnapBar(); });
function toggleSpace() {
  snapCfg.local = !snapCfg.local;
  saveSnap();
  renderSnapBar();
  scene.invalidate();
}
$('spaceBtn').addEventListener('click', toggleSpace);

// ---- 3D のシーンビューの見る向き・見え方・表示するもの（見え方と表示はこのブラウザに覚える。見る向きは開くたびに透視） ----
const SHADINGS = { lit: '光あり', unlit: '光なし', wire: 'ワイヤーフレーム' };
const FLY_SPEEDS = [0.5, 1, 2, 5, 10, 20, 50]; // 右ボタン + WASD で飛ぶ速さ（1 秒に動く長さ）
const VIEW_DEFAULT = { fly: 5, shading: 'lit', grid: true, icons: true, axes: true };
const viewCfg = (() => {
  const c = { ...VIEW_DEFAULT };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE + 'view3d') || 'null');
    if (saved && SHADINGS[saved.shading]) c.shading = saved.shading;
    if (FLY_SPEEDS.includes(saved?.fly)) c.fly = saved.fly;
    for (const k of ['grid', 'icons', 'axes']) if (typeof saved?.[k] === 'boolean') c[k] = saved[k];
  } catch { /* こわれていれば最初の値 */ }
  return c;
})();
const saveView = () => { try { localStorage.setItem(STORE + 'view3d', JSON.stringify(viewCfg)); } catch { /* 保存できなくても使える */ } };
function renderViewBar() {
  const three = use3d();
  $('viewBar').hidden = !three;
  if (!three) return;
  const vm = $('viewMode'), sm = $('shadeMode');
  if (vm.options.length !== Object.keys(VIEW_MODES).length) vm.replaceChildren(...Object.entries(VIEW_MODES).map(([k, m]) => el('option', { value: k }, k === 'persp' ? '透視' : `${m.name}（正投影）`)));
  if (!sm.options.length) sm.replaceChildren(...Object.entries(SHADINGS).map(([k, name]) => el('option', { value: k }, name)));
  vm.value = scene3d.view.mode;
  sm.value = viewCfg.shading;
  const fs = $('flySpeed');
  if (!fs.options.length) fs.replaceChildren(...FLY_SPEEDS.map((v) => el('option', { value: v }, `速さ ${v}`)));
  fs.value = viewCfg.fly;
}
function setFlySpeed(v) {
  if (!FLY_SPEEDS.includes(v)) return;
  viewCfg.fly = v;
  saveView();
  renderViewBar();
}
function setViewMode(mode) {
  scene3d.setViewMode(mode, false);
  renderViewBar();
}
function setShading(v) {
  if (!SHADINGS[v]) return;
  viewCfg.shading = v;
  saveView();
  renderViewBar();
  scene.invalidate();
}
function toggleShowFlag(k) {
  if (k === 'col') $('gizmoChk').checked = !$('gizmoChk').checked;
  else { viewCfg[k] = !viewCfg[k]; saveView(); }
  scene.invalidate();
}
$('viewMode').addEventListener('change', (e) => setViewMode(e.target.value));
$('shadeMode').addEventListener('change', (e) => setShading(e.target.value));
$('flySpeed').addEventListener('change', (e) => setFlySpeed(Number(e.target.value)));
menu($('showBtn'), $('showMenu'), () => {
  const item = (k, label, on) => ({ label: `${on ? '✓' : '\u2003'} ${label}`, run: () => toggleShowFlag(k) });
  return [
    'シーンビューに出すもの',
    item('grid', 'グリッド（方眼）', viewCfg.grid),
    item('col', '当たり判定', $('gizmoChk').checked),
    item('icons', 'カメラ・光などの印', viewCfg.icons),
    item('axes', '右上の軸の印', viewCfg.axes),
  ];
});

$('zoomIn').addEventListener('click', () => scene.zoomBy(1.25));
$('zoomOut').addEventListener('click', () => scene.zoomBy(0.8));
$('zoomFit').addEventListener('click', () => scene.fit());
$('gizmoChk').addEventListener('change', () => scene.invalidate());

// ================= メニュー =================
// 項目: '-'（区切り） / '文字'（見出し） / { label, note, key（ショートカットの表示）, disabled, run }
function fillMenu(box, items) {
  box.replaceChildren(...items.filter(Boolean).map((it) => {
    if (it === '-') return el('div', { class: 'sep' });
    if (typeof it === 'string') return el('div', { class: 'label' }, it);
    return el('button', { type: 'button', class: it.key !== undefined ? 'row' : '', disabled: !!it.disabled, role: 'menuitem', onclick: () => { closeMenu(); it.run(); } },
      it.key !== undefined ? el('span', {}, it.label) : it.label,
      it.key ? el('kbd', {}, it.key) : null,
      it.note ? el('small', {}, it.note) : null);
  }));
}

let closeMenu = () => {};
// anchor: ボタン（その下に出す）か、{ x, y }（右クリックした所に出す）
function openMenu(box, anchor, owner) {
  closeMenu();
  placeMenu(box, anchor);
  const close = (ev) => {
    if (ev?.type === 'keydown' && ev.key !== 'Escape') return;
    if (ev?.type === 'pointerdown' && (box.contains(ev.target) || (owner && owner.contains(ev.target)))) return;
    if (ev?.type === 'keydown') { ev.preventDefault(); ev.stopPropagation(); }
    box.hidden = true;
    document.removeEventListener('pointerdown', close, true);
    removeEventListener('keydown', close, true);
    removeEventListener('blur', close);
    closeMenu = () => {};
  };
  document.addEventListener('pointerdown', close, true);
  addEventListener('keydown', close, true);
  addEventListener('blur', close);
  closeMenu = close;
}

function menu(button, box, items) {
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!box.hidden) { closeMenu(); return; }
    fillMenu(box, items());
    openMenu(box, button, button);
  });
}

// 右クリックのメニュー（ひとつを使い回す）
const ctxBox = el('div', { class: 'menu ctx', role: 'menu', hidden: true });
document.body.append(ctxBox);
function contextMenu(e, items) {
  e.preventDefault();
  e.stopPropagation();
  const list = items.filter(Boolean);
  if (!list.length) return;
  fillMenu(ctxBox, list);
  openMenu(ctxBox, { x: e.clientX, y: e.clientY });
  ctxBox.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
}

// 作れるオブジェクト（3D のプロジェクトでは、3D のものと、画面に重ねる 2D のもの）
const ADD_ITEMS = (parent = 0) => (is3dProject() ? [
  { label: '空のオブジェクト', note: '位置だけ。スクリプトを付けて使う', run: () => addObject('empty3', parent) },
  { label: '箱', run: () => addObject('cube', parent) },
  { label: '球', run: () => addObject('sphere', parent) },
  { label: '板（床）', run: () => addObject('plane', parent) },
  { label: '円柱', run: () => addObject('cylinder', parent) },
  { label: 'カメラ', note: 'いちばん上のカメラから見た様子がゲーム画面になる', run: () => addObject('camera', parent) },
  { label: '光', run: () => addObject('light', parent) },
  { label: '音（AudioSource）', note: '音を鳴らす。Spatial ならカメラから遠いほど小さく聞こえる', run: () => addObject('audio3', parent) },
  { label: 'プレイヤースタート', note: 'プレイヤーの始まる所の印。シーンの設定の Game Mode で選んだプレハブがここに出る', run: () => addObject('start3', parent) },
  '画面に重ねる 2D（スコアなど）',
  { label: '四角', run: () => addObject('rect', parent) },
  { label: '円', run: () => addObject('circle', parent) },
  { label: 'テキスト', run: () => addObject('text', parent) },
  { label: 'スプライト（画像）', note: '画像はコンテンツブラウザでインポートして、インスペクターで選ぶ', run: () => addObject('sprite', parent) },
  { label: 'フリップブック（アニメ）', note: 'Sprite と Flipbook。アニメはコンテンツブラウザの ＋ 追加 で作る', run: () => addObject('flipbook', parent) },
  'UI（画面に固定。ボタンは OnClick）',
  { label: 'ボタン', note: '四角 + Button + 子のテキスト。押すとスクリプトの OnClick', run: () => addObject('button', parent) },
  { label: 'バー（HP・ゲージ）', note: 'Bar。Value（0〜1）の分だけ色をぬる', run: () => addObject('bar', parent) },
  { label: 'パネル', note: 'ボタンやテキストを乗せる板（画面に固定した四角）', run: () => addObject('panel', parent) },
  { label: '画像', note: '画面に固定した Sprite', run: () => addObject('uiimage', parent) },
] : [
  { label: '空のオブジェクト', note: '位置だけ。スクリプトを付けて使う', run: () => addObject('empty', parent) },
  { label: '四角', run: () => addObject('rect', parent) },
  { label: '円', run: () => addObject('circle', parent) },
  { label: 'テキスト', run: () => addObject('text', parent) },
  { label: 'スプライト（画像）', note: '画像はコンテンツブラウザでインポートして、インスペクターで選ぶ', run: () => addObject('sprite', parent) },
  { label: 'フリップブック（アニメ）', note: 'Sprite と Flipbook。アニメはコンテンツブラウザの ＋ 追加 で作る', run: () => addObject('flipbook', parent) },
  { label: 'タイルマップ', note: 'タイルセットの画像をマス目に並べる。インスペクターでタイルを選んで、シーンビューで塗る', run: () => addObject('tilemap', parent) },
  { label: 'カメラ', note: '位置が画面の真ん中になる。Follow で追いかける（横スクロールなど）', run: () => addObject('camera2d', parent) },
  { label: '音（AudioSource）', note: '音を鳴らす。Spatial ならカメラから遠いほど小さく聞こえる', run: () => addObject('audio', parent) },
  { label: 'プレイヤースタート', note: 'プレイヤーの始まる所の印。シーンの設定の Game Mode で選んだプレハブがここに出る', run: () => addObject('start', parent) },
  'UI（画面に固定。ボタンは OnClick）',
  { label: 'ボタン', note: '四角 + Button + 子のテキスト。押すとスクリプトの OnClick', run: () => addObject('button', parent) },
  { label: 'バー（HP・ゲージ）', note: 'Bar。Value（0〜1）の分だけ色をぬる', run: () => addObject('bar', parent) },
  { label: 'パネル', note: 'ボタンやテキストを乗せる板（画面に固定した四角）', run: () => addObject('panel', parent) },
  { label: '画像', note: '画面に固定した Sprite', run: () => addObject('uiimage', parent) },
]);

// ヒエラルキーの何もない所に落とす: 親から外す（いちばん下へ）
$('hierarchy').addEventListener('dragover', (e) => {
  if (!dragIds || e.target.closest('li[data-id]')) return;
  e.preventDefault();
  $('hierarchy').classList.add('drop-root');
});
$('hierarchy').addEventListener('dragleave', (e) => { if (e.target === $('hierarchy')) $('hierarchy').classList.remove('drop-root'); });
$('hierarchy').addEventListener('drop', (e) => {
  $('hierarchy').classList.remove('drop-root');
  if (!dragIds || e.target.closest('li[data-id]')) return;
  e.preventDefault();
  const moving = dragIds;
  dragIds = null;
  dropObjects(moving, null, 'root');
});

// ヒエラルキーの右クリック
$('hierarchy').addEventListener('contextmenu', (e) => {
  if (e.target.closest('input')) return;
  const li = e.target.closest('li[data-id]');
  const id = li ? Number(li.dataset.id) : 0;
  if (play) {
    e.preventDefault();
    if (id) select({ kind: 'object', id });
    return;
  }
  if (!id) {
    contextMenu(e, ['オブジェクトを作る', ...ADD_ITEMS(), '-', { label: 'すべて選ぶ', key: 'Ctrl+A', disabled: !project.objects.length, run: selectAll },
      { label: 'すべて表示してロックを外す', key: '', disabled: !project.objects.some((o) => o.hide || o.lock), run: clearFlags }]);
    return;
  }
  if (!selectedIds().includes(id)) select({ kind: 'object', id });
  const objs = selectedObjects();
  const one = objs.length === 1 ? objs[0] : null;
  const sib = one ? siblings(one) : [];
  const i = one ? sib.indexOf(one) : -1;
  const hasParent = objs.some((o) => o.parent);
  const allOn = objs.every((o) => o.active);
  const allHidden = objs.every((o) => o.hide), allLocked = objs.every((o) => o.lock);
  contextMenu(e, [
    objs.length > 1 ? `${objs.length} 個を選んでいます` : null,
    { label: '名前を変える', key: 'F2', disabled: !one, run: () => startRename('object', one.id) },
    { label: '複製', key: 'Ctrl+D', run: duplicateSelected },
    { label: '削除', key: 'Delete', run: deleteSelected },
    '-',
    { label: allOn ? '無効にする' : '有効にする', key: '', run: () => { record(); for (const o of objs) o.active = !allOn; changed(); } },
    { label: allHidden ? 'シーンビューに表示する' : 'シーンビューで隠す', key: 'H', note: 'エディタだけ。ゲームでは見える', run: () => toggleFlagSelected('hide') },
    { label: allLocked ? 'ロックを外す' : 'ロック（シーンビューで選べなくする）', key: '', note: 'ヒエラルキーからは選べる', run: () => toggleFlagSelected('lock') },
    { label: '上へ', key: '', disabled: !one || i <= 0, run: () => moveSelected(-1) },
    { label: '下へ', key: '', disabled: !one || i >= sib.length - 1, run: () => moveSelected(1) },
    { label: '親から外す', key: '', disabled: !hasParent, run: unparentSelected },
    '-',
    { label: 'プレハブにする', key: '', disabled: !one, run: makePrefab },
    { label: 'シーンビューで見る', key: 'F', disabled: !one, run: () => { showTab('scene'); scene.focusSelected(); } },
    '-',
    ...(one ? [`子オブジェクトを作る（「${one.name}」の子）`, ...ADD_ITEMS(one.id)] : ['オブジェクトを作る', ...ADD_ITEMS()]),
  ]);
});

// ほかの所では、ブラウザのメニューを出さない（文字を書く所・コード・コンソール・API の説明はそのまま）
addEventListener('contextmenu', (e) => {
  if (e.defaultPrevented) return;
  if (e.target.closest?.('input, textarea, select, .cm-editor, #console, .doc, a')) return;
  if (e.target.closest?.('#editorRoot, .topbar, header')) e.preventDefault();
});

menu($('playMenuBtn'), $('playMenu'), () => [
  '再生のしかた',
  { label: '開いているシーンから再生', key: 'Ctrl+P', note: `「${project.scenes[project.scene].name}」`, disabled: !!play || busy, run: () => startPlay(project.scene) },
  { label: '最初のシーンから再生', key: '', note: `「${project.scenes[0].name}」（最初のシーン。コンテンツブラウザの右クリックで変えられる）`, disabled: !!play || busy, run: () => startPlay(0) },
  { label: 'シミュレート', key: 'Alt+S', note: 'シーンビューのまま動かす（キー・マウスはゲームに届かない。物理とスクリプトだけ動く）', disabled: !!play || busy, run: () => startPlay(project.scene, true) },
]);

menu($('addObjBtn'), $('addObjMenu'), ADD_ITEMS);

menu($('fileBtn'), $('fileMenu'), () => [
  'サンプルを開く（今のプロジェクトは置きかわります）',
  ...SAMPLES.map((s) => ({ label: s.title, note: s.note, run: () => openSample(s.id) })),
  '-',
  { label: '新しいプロジェクト…', note: '2D か 3D を選んで、空のプロジェクトから始める', run: newProjectDialog },
  '-',
  { label: 'ファイルに書き出す（.json）', run: exportProject },
  { label: 'ファイルから読み込む…', run: () => $('importFile').click() },
]);

// 新しいプロジェクト: テンプレート（2D / 3D）を選ぶ
function newProjectDialog() {
  const dlg = $('newProjectDlg');
  $('newProjectLang').textContent = LANGS[lang].name;
  dlg.returnValue = '';
  dlg.showModal();
  dlg.querySelector('.card')?.focus();
}
$('newProjectDlg').addEventListener('close', () => {
  const d = Number($('newProjectDlg').returnValue);
  if (d !== 2 && d !== 3) return;
  setProject(P.emptyProject(lang, d));
  clearSave(true);
  log('info', d === 3
    ? '3D のプロジェクトを作りました。右ドラッグで視点を回し、ヒエラルキーの ＋ で箱・球などを置けます。▶ でカメラから見た様子が動きます'
    : '2D のプロジェクトを作りました。ヒエラルキーの ＋ で四角・円・文字を置けます');
});

function confirmReplace() {
  return confirm(`今の ${LANGS[lang].name} のプロジェクトは置きかわります（元に戻せません）。よろしいですか？\n残したいときは先に「ファイルに書き出す」を使ってください。`);
}

async function openSample(id, ask = true) {
  const entry = SAMPLES.find((s) => s.id === id);
  if (!entry || (ask && !confirmReplace())) return;
  try {
    setProject(await P.loadSample(entry, lang));
    clearSave(true);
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
    const p = P.migrate(JSON.parse(await f.text()));
    if (!p || !Array.isArray(p.scripts)) throw new Error('ゲーム開発道場のプロジェクトではないようです');
    if (p.lang && p.lang !== lang) await switchLang(p.lang);
    if (!confirmReplace()) return;
    p.lang = lang;
    setProject(p);
    clearSave(true);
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
  project.images ??= [];
  project.sounds ??= [];
  project.anims ??= [];
  rememberImages();
  setImages(project.images);
  sounds.setClips(project.sounds);
  sel = null;
  multi = [];
  renaming = null;
  undoStack = [];
  redoStack = [];
  pendingUndo = null;
  states.clear();
  compiledCode.clear();
  codeFile = null;
  openTabs = project.scripts.length ? [project.scripts[0].name] : [];
  activeTab = 'scene';
  lastFrame = null;
  fitted.clear();
  applyDim();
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
  saveData = loadSaveData(l);
  const stored = loadStored(l);
  if (stored) setProject(stored);
  else await openSample(SAMPLES[0].id, false);
  status(`${LANGS[l].name} のプロジェクト。▶ で再生します`);
}

for (const b of $('langTabs').querySelectorAll('button')) b.addEventListener('click', () => b.dataset.lang !== lang && switchLang(b.dataset.lang));

// ================= ボタンとキー =================
$('playBtn').addEventListener('click', togglePlay);
$('simBtn').addEventListener('click', toggleSimulate);
$('pauseBtn').addEventListener('click', togglePause);
$('stepBtn').addEventListener('click', () => play?.session.step());
$('mute').addEventListener('change', () => { sounds.muted = $('mute').checked; });
$('upBtn').addEventListener('click', () => moveSelected(-1));
$('downBtn').addEventListener('click', () => moveSelected(1));
$('dupBtn').addEventListener('click', duplicateSelected);
$('delBtn').addEventListener('click', deleteSelected);
$('clearConsole').addEventListener('click', clearConsole);
$('newSaveBtn').addEventListener('click', () => {
  const slot = Number($('saveSlotSel').value) || 0;
  const key = prompt(`スロット ${slot} に足すキー（スクリプトの Save.GetInt("キー") などで読む名前）`, '');
  if (!key?.trim()) return;
  const full = P.saveFullKey(slot, key.trim());
  setSaveValue(full, saveData[full] ?? '0');
  $('saveList').querySelector(`input[data-key="${CSS.escape(full)}"]`)?.focus();
});
$('clearSaveBtn').addEventListener('click', () => { if (confirm('セーブを全部消しますか？（元に戻せません）')) clearSave(); });

const typing = (t) => t.closest?.('input, textarea, select, .cm-editor');
addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'p') { e.preventDefault(); if (e.shiftKey) togglePause(); else togglePlay(); return; }
  if (e.altKey && !mod && e.code === 'KeyS') { e.preventDefault(); if (!play || play.simulate) toggleSimulate(); return; }
  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); compileOnly(); return; }
  // コードの中の Ctrl + Space は補完なので、ドロワーは開かない
  if (mod && e.code === 'Space' && !e.target.closest?.('.cm-editor')) { e.preventDefault(); toggleDrawer(); return; }
  if (e.key === 'Escape' && document.body.classList.contains('drawer') && !e.target.closest?.('input')) { toggleDrawer(false); return; }
  if (typing(e.target) || e.target === gameCanvas) return;
  if (e.target.closest?.('#contentBrowser') && ['Delete', 'F2', 'Enter'].includes(e.key)) return; // コンテンツブラウザが自分で受ける
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelected(); return; }
  if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAll(); return; }
  if (e.key === 'F2' && sel && !play && (sel.kind === 'prefab' || multi.length === 1)) { e.preventDefault(); startRename(sel.kind, sel.id); return; }
  if (e.key === 'Delete' || (e.key === 'Backspace' && (e.target === $('sceneCanvas') || e.target === scene3d.canvas))) { e.preventDefault(); deleteSelected(); return; }
  if (e.key.toLowerCase() === 'f' && !mod && isSceneTab()) scene.focusSelected();
  // H: 選んでいるものをシーンビューで隠す・表示する ／ X: 矢印の向き（ワールド / ローカル） ／ End: 真下の面まで落とす（3D）
  if (!mod && !e.altKey && !play && e.key.toLowerCase() === 'h' && sel?.kind === 'object') { e.preventDefault(); toggleFlagSelected('hide'); return; }
  if (!mod && !e.altKey && e.key.toLowerCase() === 'x' && isSceneTab() && use3d()) { e.preventDefault(); toggleSpace(); return; }
  if (e.key === 'End' && !mod && !play && isSceneTab() && use3d() && sel?.kind === 'object') { e.preventDefault(); if (!scene3d.dropToFloor()) log('info', '下に落とせる面がありません（床 y = 0 より下にあるか、もう面の上にあります）'); return; }
  if (play && !mod && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); keepChanges(); return; }
  // タイルマップを選んでいるとき: B ペン / E 消しゴム / G 塗りつぶし / I スポイト / Esc 塗るのをやめる
  if (!mod && !play && sel?.kind === 'object' && multi.length === 1 && findSelected()?.tm) {
    const tool = { b: 'pen', e: 'erase', g: 'fill', i: 'pick', escape: 'move' }[e.key.toLowerCase()];
    if (tool && (tool !== 'move' || tilePaint.tool !== 'move')) { e.preventDefault(); setTilePaint({ tool }); }
  }
});

// 下のパネルのタブ（コンテンツブラウザ・コンソール・セーブ）
function showBottom(name) {
  bottomTab = name;
  for (const b of document.querySelectorAll('.btabs > button[role=tab]')) {
    b.classList.toggle('on', b.dataset.btab === name);
    b.setAttribute('aria-selected', String(b.dataset.btab === name));
  }
  for (const v of document.querySelectorAll('.bottom .bview')) v.hidden = v.dataset.bview !== name;
  for (const t of document.querySelectorAll('.btools')) t.classList.toggle('on', t.dataset.for === name);
  if (name === 'console') { const ol = $('console'); ol.scrollTop = ol.scrollHeight; }
  updateConsoleBadge();
  syncMobileTabs();
}
for (const b of document.querySelectorAll('.btabs > button[role=tab]')) b.addEventListener('click', () => showBottom(b.dataset.btab));

// コンテンツドロワー（Ctrl + Space）: 下のパネルを大きくせり上げて、コンテンツブラウザを出す
let drawerReturn = null;
function toggleDrawer(open = !document.body.classList.contains('drawer')) {
  document.body.classList.toggle('drawer', open);
  if (open) {
    drawerReturn = { tab: bottomTab, focus: document.activeElement };
    showBottom('content');
    if (mobilePanel !== 'bottom') document.querySelector('.bottom').classList.remove('m-hidden');
    browser.focusSearch();
  } else if (drawerReturn) {
    showBottom(drawerReturn.tab);
    showMobilePanel(mobilePanel);
    drawerReturn.focus?.focus?.({ preventScroll: true });
    drawerReturn = null;
  }
}
$('drawerClose').addEventListener('click', () => toggleDrawer(false));
document.addEventListener('pointerdown', (e) => {
  if (document.body.classList.contains('drawer') && !e.target.closest('.bottom, .menu')) toggleDrawer(false);
});

// スマホ: パネルのタブ（「コンテンツ」「コンソール」は下のパネルのタブも切りかえる）
function showMobilePanel(name, btab) {
  mobilePanel = name;
  for (const p of document.querySelectorAll('.panel:not(.center)')) p.classList.toggle('m-hidden', p.dataset.panel !== name);
  if (btab) showBottom(btab);
  syncMobileTabs();
}
function syncMobileTabs() {
  for (const b of $('mobileTabs').querySelectorAll('button')) b.classList.toggle('on', b.dataset.panel === mobilePanel && (!b.dataset.btab || b.dataset.btab === bottomTab || (bottomTab === 'save' && b.dataset.btab === 'console')));
}
for (const b of $('mobileTabs').querySelectorAll('button')) b.addEventListener('click', () => showMobilePanel(b.dataset.panel, b.dataset.btab));
showMobilePanel('hierarchy');
showBottom('content');

// ================= はじめ =================
updatePlayButtons();
switchLang(lang);
