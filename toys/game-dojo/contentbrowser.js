// コンテンツブラウザ: シーン・スクリプト・プレハブを、フォルダで整理して見る所（ヒエラルキーとは別。ヒエラルキーは開いているシーンの中身）
//
// フォルダは整理のためだけのもの。名前はフォルダをまたいでも同じにできないので、LoadScene("Stage1")・Instantiate("Coin")・
// クラス名は、フォルダを動かしても変わらない。
// アセットの種類を足すとき（画像・音など）は、KINDS に足して、items() で集め、tile() で絵をかく。
//
// host（main.js）が持っているもの:
//   project() / playing() / lang() / openFile()（いま開いているコードのファイル名）/ editingPrefab()（インスペクターに出ているプレハブの id）
//   el / contextMenu(e, items) / popup(button, items) / record() / changed() / log(kind, text)
//   openScene(i) / playScene(i) / openScript(file) / editPrefab(p) / placePrefab(name)
//   newScene(folder) / newScript(folder) / newPrefab(folder) / prefabFromSelection(folder) / canMakePrefab()
//   renameItem(kind, item, name) → 直せなかったときはその理由（文字）/ duplicate(assets) / remove({ folders, scenes, scripts, prefabs })
//   setFirstScene(i) / attachTarget()（スクリプトを付ける先）/ attach(obj, クラス名)
//   importImages(files, folder)（画像と音） / placeImage(name) / setImageFilter(image, 'pixel' | 'smooth')
//   placeSound(name) / previewSound(name)
//   newAnim(folder, image) / editAnim(anim) / placeAnim(name) / editingAnim()（インスペクターに出ているアニメの名前）
import * as P from './project.js';
import { EXAMPLES, makeMatcher } from './search.js';
import { drawImageCmd, WIDTH } from './runtime.js';

export const KINDS = {
  scene: { label: 'シーン', color: '#f59e0b' },
  script: { label: 'スクリプト', color: '#a78bfa' },
  prefab: { label: 'プレハブ', color: '#2dd4bf' },
  image: { label: '画像', color: '#f472b6' },
  sound: { label: '音', color: '#38bdf8' },
  anim: { label: 'アニメ', color: '#fb923c' },
};
const ORDER = ['folder', 'scene', 'script', 'prefab', 'image', 'sound', 'anim'];
const css = (c) => '#' + ((c >>> 0) & 0xffffff).toString(16).padStart(6, '0');
const byName = (a, b) => a.localeCompare(b, 'ja', { numeric: true, sensitivity: 'base' });

export class ContentBrowser {
  constructor(root, host) {
    this.root = root;
    this.h = host;
    this.cur = '';
    this.back = [];
    this.fwd = [];
    this.sel = new Set();
    this.anchor = null;
    this.open = new Set(['']);
    this.search = '';
    this.filter = new Set();
    this.renaming = null;
    this.dragKeys = null;
    this.build();
  }

  // ---------- データ ----------
  get p() { return this.h.project(); }
  key(a) { return a.kind === 'folder' ? `folder:${a.path}` : a.kind === 'prefab' ? `prefab:${a.item.id}` : `${a.kind}:${a.item.name}`; }
  name(a) { return a.kind === 'folder' ? P.folderName(a.path) : a.kind === 'script' ? P.className(a.item.name) : a.item.name; }
  where(a) { return a.kind === 'folder' ? P.parentFolder(a.path) : a.item.folder || ''; }
  // 全部のアセット（フォルダも）
  all() {
    const p = this.p;
    return [
      ...p.folders.map((path) => ({ kind: 'folder', path })),
      ...p.scenes.map((item) => ({ kind: 'scene', item })),
      ...p.scripts.map((item) => ({ kind: 'script', item })),
      ...p.prefabs.map((item) => ({ kind: 'prefab', item })),
      ...(p.images ?? []).map((item) => ({ kind: 'image', item })),
      ...(p.sounds ?? []).map((item) => ({ kind: 'sound', item })),
      ...(p.anims ?? []).map((item) => ({ kind: 'anim', item })),
    ];
  }
  find(key) { return this.all().find((a) => this.key(a) === key); }
  children(path) { return this.p.folders.filter((f) => P.parentFolder(f) === path).sort(byName); }
  hasContent(path) { return this.all().some((a) => a.kind === 'folder' ? P.parentFolder(a.path) === path : this.where(a) === path); }
  // いま並べるもの
  items() {
    const q = this.search.trim();
    let list = this.all();
    if (q) {
      const match = makeMatcher(this.p, q); // 「tag:」だけのような書きかけなら null（下のフォルダも全部出す）
      list = list.filter((a) => P.inFolder(this.where(a), this.cur) && !(a.kind === 'folder' && a.path === this.cur) && (!match || match(a, this.name(a), this.where(a))));
    } else list = list.filter((a) => this.where(a) === this.cur);
    if (this.filter.size) list = list.filter((a) => this.filter.has(a.kind));
    return list.sort((a, b) => (b.kind === 'folder') - (a.kind === 'folder') || byName(this.name(a), this.name(b)) || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  }
  selected() { return [...this.sel].map((k) => this.find(k)).filter(Boolean); }

  // ---------- 組み立て ----------
  build() {
    const el = this.h.el;
    this.tree = el('div', { class: 'cb-tree', role: 'tree', 'aria-label': 'フォルダ' });
    this.addBtn = el('button', { type: 'button', class: 'add', title: 'いまのフォルダに作る' }, '＋ 追加');
    this.backBtn = el('button', { type: 'button', class: 'nav', title: '戻る（Alt + ←）' }, '◀');
    this.fwdBtn = el('button', { type: 'button', class: 'nav', title: '進む（Alt + →）' }, '▶');
    this.crumbs = el('div', { class: 'crumbs', 'aria-label': 'いまのフォルダ' });
    this.searchBox = el('input', { class: 'cb-search', type: 'search', placeholder: '検索（下のフォルダも）', title: '例: type:prefab tag:Enemy ／ 空白はどちらも、OR か | はどちらか、頭の - は「でない」', spellcheck: 'false', 'aria-label': 'アセットを検索' });
    this.helpBtn = el('button', { type: 'button', class: 'cb-help', title: '検索の書き方', 'aria-label': '検索の書き方' }, '?');
    this.filterBtn = el('button', { type: 'button', class: 'cb-filter', title: '種類でしぼる' }, '種類 ▾');
    this.grid = el('div', { class: 'cb-grid', role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': 'アセット' });
    this.foot = el('div', { class: 'cb-foot' });
    this.root.replaceChildren(this.tree, el('div', { class: 'cb-main' },
      el('div', { class: 'cb-bar' }, this.addBtn, this.backBtn, this.fwdBtn, this.crumbs, this.searchBox, this.helpBtn, this.filterBtn), this.grid, this.foot));

    this.addBtn.addEventListener('click', (e) => { e.stopPropagation(); this.h.popup(this.addBtn, this.addItems()); });
    this.filterBtn.addEventListener('click', (e) => { e.stopPropagation(); this.h.popup(this.filterBtn, this.filterItems()); });
    this.helpBtn.addEventListener('click', (e) => { e.stopPropagation(); this.h.popup(this.helpBtn, this.searchHelp()); });
    this.backBtn.addEventListener('click', () => this.goBack());
    this.fwdBtn.addEventListener('click', () => this.goFwd());
    this.searchBox.addEventListener('input', () => { this.search = this.searchBox.value; this.render(); });
    this.searchBox.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { this.searchBox.value = ''; this.search = ''; this.render(); this.root.focus(); }
      if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); this.root.focus(); }
    });
    this.root.addEventListener('keydown', (e) => this.onKey(e));
    this.root.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('input, button, select')) this.root.focus({ preventScroll: true });
    });
    this.grid.addEventListener('pointerdown', (e) => this.boxSelect(e));
    this.grid.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.tile, input')) return;
      this.setSel([]);
      this.h.contextMenu(e, this.addItems(true));
    });
    this.dropTarget(this.grid, () => (this.search ? null : this.cur), true);
  }

  // ---------- かく ----------
  render() {
    const p = this.p;
    if (!p) return;
    if (this.cur && !p.folders.includes(this.cur)) this.cur = '';
    this.back = this.back.filter((f) => !f || p.folders.includes(f));
    this.fwd = this.fwd.filter((f) => !f || p.folders.includes(f));
    const keys = new Set(this.all().map((a) => this.key(a)));
    for (const k of [...this.sel]) if (!keys.has(k)) this.sel.delete(k);
    for (let f = this.cur; f; f = P.parentFolder(f)) this.open.add(f);
    // 名前を書いている途中なら、こわさない
    if (this.renaming && this.root.querySelector('input.rename') === document.activeElement) return;
    this.renderTree();
    this.renderBar();
    this.renderGrid();
  }

  renderTree() {
    const el = this.h.el;
    const rows = [];
    const node = (path, depth) => {
      const kids = this.children(path);
      const isOpen = this.open.has(path);
      const editing = this.renaming === `folder:${path}` && path && this.renamingIn === 'tree';
      const row = el('div', {
        class: 'node' + (path === this.cur ? ' cur' : ''), role: 'treeitem', 'aria-expanded': kids.length ? String(isOpen) : null,
        'data-path': path, style: `padding-left:${6 + depth * 12}px`, title: path ? `${path}（右クリックでメニュー）` : 'いちばん上のフォルダ',
        onclick: () => this.go(path),
        oncontextmenu: (e) => this.folderMenu(e, path),
      },
      el('span', { class: 'tw', onclick: (e) => { e.stopPropagation(); if (isOpen) this.open.delete(path); else this.open.add(path); this.renderTree(); } }, kids.length ? (isOpen ? '▾' : '▸') : ''),
      el('span', { class: 'fi' }, path ? '▰' : '▣'),
      editing ? this.renameInput({ kind: 'folder', path }) : el('span', { class: 'nm' }, path ? P.folderName(path) : 'コンテンツ'));
      if (path) {
        row.draggable = !editing;
        row.addEventListener('dragstart', (e) => this.dragStart(e, { kind: 'folder', path }));
        row.addEventListener('dragend', () => { this.dragKeys = null; });
      }
      this.dropTarget(row, () => path);
      rows.push(row);
      if (isOpen) for (const k of kids) node(k, depth + 1);
    };
    node('', 0);
    this.tree.replaceChildren(...rows);
  }

  renderBar() {
    const el = this.h.el;
    const playing = this.h.playing();
    this.addBtn.disabled = playing;
    this.backBtn.disabled = !this.back.length;
    this.fwdBtn.disabled = !this.fwd.length;
    const parts = [''];
    if (this.cur) this.cur.split('/').forEach((_, i, a) => parts.push(a.slice(0, i + 1).join('/')));
    const crumbs = [];
    parts.forEach((path, i) => {
      if (i) crumbs.push(el('span', { class: 'sep' }, '›'));
      const b = el('button', { type: 'button', title: path ? `${path} へ` : 'いちばん上へ', onclick: () => this.go(path) }, path ? P.folderName(path) : 'コンテンツ');
      this.dropTarget(b, () => path);
      crumbs.push(b);
    });
    this.crumbs.replaceChildren(...crumbs);
    if (this.searchBox.value !== this.search) this.searchBox.value = this.search;
    this.filterBtn.classList.toggle('on', this.filter.size > 0);
    this.filterBtn.textContent = this.filter.size ? `${[...this.filter].map((k) => KINDS[k].label).join('・')} ▾` : '種類 ▾';
  }

  renderGrid() {
    const el = this.h.el;
    const list = this.items();
    this.shown = list;
    const tiles = list.map((a) => this.tile(a));
    if (!tiles.length) {
      tiles.push(el('p', { class: 'empty' }, this.search ? `「${this.search}」に合うものはありません` : this.filter.size ? 'この種類のものはありません' : 'からっぽです。＋ 追加 か右クリックで作ります。ほかのフォルダからドラッグして入れることもできます'));
    }
    this.grid.replaceChildren(...tiles);
    const n = list.length;
    const s = this.sel.size;
    this.foot.replaceChildren(
      el('span', {}, `${n} 個のアイテム${s ? `（${s} 個を選んでいます）` : ''}`),
      el('span', { class: 'path' }, this.search ? `「${this.cur || 'コンテンツ'}」とその下を検索しています` : 'フォルダは整理のためだけ。動かしても LoadScene・Instantiate・クラス名はそのまま使えます'));
  }

  tile(a) {
    const el = this.h.el;
    const p = this.p;
    const key = this.key(a);
    const editing = this.renaming === key && this.renamingIn !== 'tree';
    const marks = [];
    let thumb;
    let type = a.kind === 'folder' ? 'フォルダ' : KINDS[a.kind].label;
    if (a.kind === 'folder') {
      thumb = el('div', { class: 'thumb' }, el('div', { class: 'folder-ico' + (this.hasContent(a.path) ? ' full' : '') }));
    } else if (a.kind === 'script') {
      const ext = /\.cs$/.test(a.item.name) ? 'cs' : 'cpp';
      const code = a.item.code.split('\n').filter((l) => l.trim()).slice(0, 9).join('\n');
      thumb = el('div', { class: 'thumb' }, el('div', { class: 'script-thumb' }, code, el('span', { class: `lang ${ext}` }, ext === 'cs' ? 'C#' : 'C++')));
      type = `${ext === 'cs' ? 'C#' : 'C++'} スクリプト`;
      if (this.h.openFile() === a.item.name) marks.push(el('span', { class: 'mark' }, '編集中'));
    } else {
      const c = el('canvas', { width: 176, height: 132 });
      if (a.kind === 'scene') {
        drawScene(c, a.item, P.dimOf(p), p.images);
        const i = p.scenes.indexOf(a.item);
        if (i === 0) marks.push(el('span', { class: 'mark', title: '「最初のシーンから再生」とゲームはここから始まります' }, '最初'));
        if (i === p.scene) marks.push(el('span', { class: 'mark r', title: 'いまヒエラルキー・シーンビューに出ているシーン' }, '開いている'));
      } else if (a.kind === 'image') {
        drawImageThumb(c, a.item);
        type = `画像 ${a.item.w} × ${a.item.h}`;
      } else if (a.kind === 'sound') {
        drawSoundThumb(c, a.item);
        type = `音 ${a.item.dur.toFixed(1)} 秒`;
      } else if (a.kind === 'anim') {
        drawAnimThumb(c, a.item, p.images);
        type = `アニメ ${a.item.frames.length} コマ`;
        if (this.h.editingAnim?.() === a.item.name) marks.push(el('span', { class: 'mark' }, '編集中'));
      } else {
        drawPrefab(c, a.item, p.images);
        if (this.h.editingPrefab() === a.item.id) marks.push(el('span', { class: 'mark' }, '編集中'));
      }
      thumb = el('div', { class: 'thumb' }, c);
    }
    if (this.search && a.kind !== 'folder') type = `${this.where(a) || 'コンテンツ'}`;
    const t = el('div', {
      class: `tile ${a.kind}` + (this.sel.has(key) ? ' sel' : ''), role: 'option', 'aria-selected': String(this.sel.has(key)),
      'data-key': key, draggable: editing ? 'false' : 'true', title: this.tip(a),
    },
    thumb, ...marks,
    a.kind === 'folder' ? null : el('div', { class: 'bar', style: `background:${KINDS[a.kind].color}` }),
    el('div', { class: 'label' }, editing ? this.renameInput(a) : el('div', { class: 'nm' }, this.name(a)), el('div', { class: 'ty' }, type)));
    t.addEventListener('click', (e) => this.click(e, key));
    t.addEventListener('dblclick', () => this.activate(a));
    t.addEventListener('contextmenu', (e) => {
      if (e.target.closest('input')) return;
      if (!this.sel.has(key)) this.setSel([key]);
      this.assetMenu(e);
    });
    t.addEventListener('dragstart', (e) => this.dragStart(e, a));
    t.addEventListener('dragend', () => { this.dragKeys = null; });
    if (a.kind === 'folder') this.dropTarget(t, () => a.path);
    return t;
  }

  tip(a) {
    switch (a.kind) {
      case 'folder': return 'ダブルクリックで入る。ここへドラッグで動かす';
      case 'scene': return `ダブルクリックで開く。スクリプトからは SceneManager.LoadScene("${a.item.name}")`;
      case 'script': return 'ダブルクリックでコードを開く。ヒエラルキーのオブジェクトへドラッグで付ける';
      case 'prefab': return `ダブルクリックでインスペクターに出す。シーンビューへドラッグで置く。スクリプトからは Instantiate("${a.item.name}", 位置)`;
      case 'image': return `シーンビューへドラッグ（ダブルクリック）で Sprite を置く。スクリプトからは Sprite.Image = "${a.item.name}"`;
      case 'sound': return `ダブルクリックで聞いてみる（もう一度で止める）。シーンビューへドラッグで AudioSource を置く。スクリプトからは Audio.Play("${a.item.name}")`;
      case 'anim': return `ダブルクリックでインスペクターに出して、コマを編集する。シーンビューへドラッグで Sprite + Flipbook を置く。スクリプトからは Flipbook.Play("${a.item.name}")`;
    }
    return '';
  }

  // ---------- 選ぶ ----------
  setSel(keys, anchor = keys[keys.length - 1] ?? null) {
    this.sel = new Set(keys);
    this.anchor = anchor;
    this.paintSel();
  }
  // 選んでいる印だけ直す（タイルを作りなおすと、ダブルクリックやドラッグが切れる）
  paintSel() {
    for (const t of this.grid.querySelectorAll('.tile')) {
      const on = this.sel.has(t.dataset.key);
      t.classList.toggle('sel', on);
      t.setAttribute('aria-selected', String(on));
    }
    const n = this.shown?.length ?? 0;
    const s = this.sel.size;
    const count = this.foot.firstChild;
    if (count) count.textContent = `${n} 個のアイテム${s ? `（${s} 個を選んでいます）` : ''}`;
  }
  click(e, key) {
    if (e.target.closest('input')) return;
    if (e.shiftKey && this.anchor) {
      const ks = this.shown.map((a) => this.key(a));
      const i = ks.indexOf(this.anchor), j = ks.indexOf(key);
      if (i >= 0 && j >= 0) {
        const range = ks.slice(Math.min(i, j), Math.max(i, j) + 1);
        this.sel = new Set(e.ctrlKey || e.metaKey ? [...this.sel, ...range] : range);
        this.paintSel();
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      if (this.sel.has(key)) this.sel.delete(key); else this.sel.add(key);
      this.anchor = key;
      this.paintSel();
      return;
    }
    this.setSel([key]);
  }
  // 何もない所からドラッグで四角く選ぶ
  boxSelect(e) {
    if (e.button !== 0 || e.target !== this.grid) return;
    const add = e.ctrlKey || e.metaKey || e.shiftKey;
    const start = new Set(add ? this.sel : []);
    const g = this.grid.getBoundingClientRect();
    const x0 = e.clientX - g.left + this.grid.scrollLeft, y0 = e.clientY - g.top + this.grid.scrollTop;
    let box = null;
    const move = (ev) => {
      const x1 = ev.clientX - g.left + this.grid.scrollLeft, y1 = ev.clientY - g.top + this.grid.scrollTop;
      if (!box && Math.hypot(x1 - x0, y1 - y0) < 4) return;
      if (!box) { box = this.h.el('div', { class: 'cb-box' }); this.grid.append(box); }
      const l = Math.min(x0, x1), t = Math.min(y0, y1), w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
      Object.assign(box.style, { left: `${l}px`, top: `${t}px`, width: `${w}px`, height: `${h}px` });
      const next = new Set(start);
      for (const tile of this.grid.querySelectorAll('.tile')) {
        const r = tile.getBoundingClientRect();
        const tl = r.left - g.left + this.grid.scrollLeft, tt = r.top - g.top + this.grid.scrollTop;
        if (tl < l + w && tl + r.width > l && tt < t + h && tt + r.height > t) next.add(tile.dataset.key);
      }
      this.sel = next;
      for (const tile of this.grid.querySelectorAll('.tile')) tile.classList.toggle('sel', next.has(tile.dataset.key));
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      if (!box) this.sel = start; // ただのクリック: 選ぶのをやめる（Ctrl などのときはそのまま）
      box?.remove();
      this.paintSel();
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  }

  // ---------- 移動（フォルダの行き来） ----------
  go(path, push = true) {
    if (path === this.cur && !this.search) return;
    if (push) { this.back.push(this.cur); this.fwd = []; }
    this.cur = path;
    this.search = '';
    this.sel.clear();
    this.render();
  }
  goBack() { if (this.back.length) { this.fwd.push(this.cur); this.go(this.back.pop(), false); } }
  goFwd() { if (this.fwd.length) { this.back.push(this.cur); this.go(this.fwd.pop(), false); } }
  // フォルダを開いて、そのアセットを選ぶ（ほかの所から「コンテンツブラウザで見る」）
  reveal(kind, item) {
    const a = { kind, item };
    this.search = '';
    if (this.where(a) !== this.cur) { this.back.push(this.cur); this.fwd = []; this.cur = this.where(a); }
    this.sel = new Set([this.key(a)]);
    this.anchor = this.key(a);
    this.render();
    this.grid.querySelector('.tile.sel')?.scrollIntoView({ block: 'nearest' });
  }

  // ダブルクリック・Enter
  activate(a) {
    const p = this.p;
    switch (a.kind) {
      case 'folder': this.go(a.path); break;
      case 'scene': this.h.openScene(p.scenes.indexOf(a.item)); break;
      case 'script': this.h.openScript(a.item.name); break;
      case 'prefab': this.h.editPrefab(a.item); break;
      case 'image': if (!this.h.playing()) this.h.placeImage(a.item.name); break;
      case 'sound': this.h.previewSound(a.item.name); break;
      case 'anim': this.h.editAnim(a.item); break;
    }
  }

  // ---------- ドラッグ ----------
  dragStart(e, a) {
    const key = this.key(a);
    if (!this.sel.has(key)) { this.sel = new Set([key]); this.anchor = key; this.paintSel(); }
    const keys = [...this.sel];
    this.dragKeys = keys;
    e.dataTransfer.setData('text/x-assets', JSON.stringify(keys));
    // 1 つだけなら、ほかの所へも落とせる（プレハブ → シーンビュー、スクリプト → ヒエラルキー）
    if (keys.length === 1 && a.kind === 'prefab') e.dataTransfer.setData('text/x-prefab', a.item.name);
    if (keys.length === 1 && a.kind === 'script') e.dataTransfer.setData('text/x-script', P.className(a.item.name));
    if (keys.length === 1 && a.kind === 'image') e.dataTransfer.setData('text/x-image', a.item.name);
    if (keys.length === 1 && a.kind === 'anim') e.dataTransfer.setData('text/x-anim', a.item.name);
    if (keys.length === 1 && a.kind === 'sound') e.dataTransfer.setData('text/x-sound', a.item.name);
    e.dataTransfer.effectAllowed = 'copyMove';
  }
  // ここへ落とすと、そのフォルダへ動かす
  dropTarget(node, pathOf, quiet = false) {
    // パソコンの画像・音のファイルを落とすと、そのフォルダにインポートする
    const files = (e) => pathOf() !== null && !this.h.playing() && e.dataTransfer.types.includes('Files');
    node.addEventListener('dragover', (e) => {
      if (!files(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      node.classList.add('drop');
    });
    node.addEventListener('drop', (e) => {
      if (!files(e)) return;
      node.classList.remove('drop');
      e.preventDefault();
      e.stopPropagation();
      this.h.importImages(e.dataTransfer.files, pathOf());
    });
    const ok = (e) => {
      const path = pathOf();
      if (path === null || this.h.playing() || !e.dataTransfer.types.includes('text/x-assets') || !this.dragKeys) return false;
      return this.dragKeys.every((k) => !k.startsWith('folder:') || !P.inFolder(path, k.slice(7))) && this.dragKeys.some((k) => this.where(this.find(k) ?? {}) !== path);
    };
    node.addEventListener('dragover', (e) => {
      if (!ok(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      if (!quiet) node.classList.add('drop');
    });
    node.addEventListener('dragleave', () => node.classList.remove('drop'));
    node.addEventListener('drop', (e) => {
      node.classList.remove('drop');
      if (!ok(e)) return;
      e.preventDefault();
      e.stopPropagation();
      this.move(this.dragKeys, pathOf());
      this.dragKeys = null;
    });
  }

  // ---------- 変える ----------
  move(keys, dest) {
    const list = keys.map((k) => this.find(k)).filter(Boolean);
    const folders = list.filter((a) => a.kind === 'folder' && !list.some((b) => b !== a && b.kind === 'folder' && P.inFolder(a.path, b.path)));
    const items = list.filter((a) => a.kind !== 'folder' && !folders.some((f) => P.inFolder(this.where(a), f.path)));
    for (const f of folders) {
      if (P.inFolder(dest, f.path)) { this.h.log('warn', `フォルダ「${P.folderName(f.path)}」を自分の中には動かせません`); return; }
      const to = dest ? `${dest}/${P.folderName(f.path)}` : P.folderName(f.path);
      if (to !== f.path && this.p.folders.includes(to)) { this.h.log('warn', `「${dest || 'コンテンツ'}」にはもう「${P.folderName(f.path)}」があります`); return; }
    }
    const moving = [...folders.filter((f) => P.parentFolder(f.path) !== dest), ...items.filter((a) => this.where(a) !== dest)];
    if (!moving.length) return;
    this.h.record();
    const renames = [];
    for (const f of folders) {
      const to = dest ? `${dest}/${P.folderName(f.path)}` : P.folderName(f.path);
      if (to !== f.path) renames.push([f.path, to]);
    }
    for (const [from, to] of renames) this.renameFolderPath(from, to);
    for (const a of items) a.item.folder = dest;
    const moved = new Set(renames.map(([, to]) => `folder:${to}`));
    for (const a of items) moved.add(this.key(a));
    this.sel = moved;
    this.h.changed();
    this.h.log('info', `${moving.length} 個を「${dest || 'コンテンツ'}」へ動かしました`);
  }
  renameFolderPath(from, to) {
    const p = this.p;
    const swap = (path) => (P.inFolder(path, from) && path ? to + path.slice(from.length) : path);
    p.folders = [...new Set(p.folders.map(swap))].sort();
    for (const it of [...p.scenes, ...p.scripts, ...p.prefabs, ...(p.images ?? []), ...(p.sounds ?? []), ...(p.anims ?? [])]) it.folder = swap(it.folder || '');
    if (P.inFolder(this.cur, from) && this.cur) this.cur = swap(this.cur);
    this.back = this.back.map(swap);
    this.fwd = this.fwd.map(swap);
    this.open = new Set([...this.open].map(swap));
  }

  newFolder(parent = this.cur) {
    if (this.h.playing()) return;
    const p = this.p;
    const base = '新しいフォルダ';
    let name = base;
    for (let i = 1; p.folders.includes(parent ? `${parent}/${name}` : name); i++) name = `${base} (${i})`;
    const path = parent ? `${parent}/${name}` : name;
    this.h.record();
    p.folders = [...p.folders, path].sort();
    if (parent !== this.cur) { this.back.push(this.cur); this.fwd = []; this.cur = parent; }
    this.search = '';
    this.sel = new Set([`folder:${path}`]);
    this.startRename(`folder:${path}`);
    this.h.changed();
  }

  startRename(key, where = 'grid') {
    if (this.h.playing()) return;
    this.renaming = key;
    this.renamingIn = where;
    this.render();
  }
  renameInput(a) {
    const input = this.h.el('input', { class: 'rename', value: this.name(a), spellcheck: 'false', 'aria-label': '新しい名前' });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      this.renaming = null;
      const name = input.value.trim();
      if (ok && name && name !== this.name(a)) {
        const why = a.kind === 'folder' ? this.renameFolder(a.path, name) : this.h.renameItem(a.kind, a.item, name);
        if (why) this.h.log('warn', why);
        else { this.root.focus({ preventScroll: true }); return; }
      }
      this.render();
      this.root.focus({ preventScroll: true });
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    for (const ev of ['pointerdown', 'click', 'dblclick']) input.addEventListener(ev, (e) => e.stopPropagation());
    input.draggable = false;
    requestAnimationFrame(() => { input.focus(); input.select(); });
    return input;
  }
  renameFolder(path, name) {
    if (!P.validFolderName(name)) return 'フォルダの名前に使えない文字があります（/ \\ タブ・改行）';
    const to = P.parentFolder(path) ? `${P.parentFolder(path)}/${name}` : name;
    if (this.p.folders.includes(to)) return `「${P.parentFolder(path) || 'コンテンツ'}」にはもう「${name}」があります`;
    this.h.record();
    this.renameFolderPath(path, to);
    this.sel = new Set([`folder:${to}`]);
    this.h.changed();
    return null;
  }

  // 選んでいるもの（フォルダなら中身ごと）を消す
  removeSelected() {
    if (this.h.playing()) return;
    const list = this.selected();
    if (!list.length) return;
    const p = this.p;
    const folders = new Set();
    for (const a of list) if (a.kind === 'folder') for (const f of p.folders) if (P.inFolder(f, a.path)) folders.add(f);
    const inside = (it) => folders.has(it.folder || '');
    const pick = (kind, arr) => arr.filter((it) => inside(it) || list.some((a) => a.kind === kind && a.item === it));
    this.h.remove({ folders: [...folders], scenes: pick('scene', p.scenes), scripts: pick('script', p.scripts), prefabs: pick('prefab', p.prefabs), images: pick('image', p.images ?? []), sounds: pick('sound', p.sounds ?? []), anims: pick('anim', p.anims ?? []) });
  }

  // ---------- メニュー ----------
  addItems(withNav = false) {
    const playing = this.h.playing();
    const can = this.h.canMakePrefab();
    const folder = this.cur;
    const at = folder || 'コンテンツ';
    return [
      `「${at}」に作る`,
      { label: '新しいフォルダ', key: '', disabled: playing, run: () => this.newFolder(folder) },
      '-',
      { label: '新しいシーン', key: '', disabled: playing, run: () => this.h.newScene(folder) },
      { label: '新しいスクリプト', key: '', run: () => this.h.newScript(folder) },
      { label: '新しいプレハブ（空）', key: '', disabled: playing, run: () => this.h.newPrefab(folder) },
      { label: '画像をインポート…', key: '', disabled: playing, note: 'PNG・JPG など。パソコンのファイルをここへドロップしてもよい', run: () => this.pickImages(folder) },
      { label: '音をインポート…', key: '', disabled: playing, note: 'WAV・OGG・MP3（2 MB まで）。ドロップしてもよい', run: () => this.pickImages(folder, 'audio/*,.wav,.ogg,.mp3') },
      { label: '新しいアニメ', key: '', disabled: playing, note: 'パラパラアニメ。画像をマス目で切ってコマを作る', run: () => this.h.newAnim(folder, '') },
      { label: '選んでいるオブジェクトからプレハブ', key: '', disabled: playing || !can, note: can ? null : 'ヒエラルキーで 1 つ選ぶと使えます', run: () => this.h.prefabFromSelection(folder) },
      withNav && this.cur ? '-' : null,
      withNav && this.cur ? { label: '上のフォルダへ', key: 'Backspace', run: () => this.go(P.parentFolder(this.cur)) } : null,
    ];
  }
  pickImages(folder, accept = 'image/png,image/jpeg,image/gif,image/webp') {
    const input = this.h.el('input', { type: 'file', accept, multiple: 'multiple', hidden: 'hidden' });
    input.addEventListener('change', () => { if (input.files.length) this.h.importImages(input.files, folder); input.remove(); });
    document.body.append(input);
    input.click();
  }
  filterItems() {
    const row = (k) => ({ label: `${this.filter.has(k) ? '☑' : '☐'} ${KINDS[k].label}`, key: '', run: () => { if (this.filter.has(k)) this.filter.delete(k); else this.filter.add(k); this.render(); } });
    return ['見せる種類（選ばないと全部）', ...Object.keys(KINDS).map(row), '-', { label: 'しぼるのをやめる', key: '', disabled: !this.filter.size, run: () => { this.filter.clear(); this.render(); } }];
  }
  // 検索の書き方。押すと検索欄に足して、値の所を選ぶ（すぐ書きかえられる）
  searchHelp() {
    const add = (ex) => {
      const box = this.searchBox, head = box.value.trim();
      box.value = (head ? `${head} ` : '') + ex;
      this.search = box.value;
      this.render();
      box.focus();
      box.setSelectionRange(box.value.length - ex.length + ex.indexOf(':') + 1, box.value.length);
    };
    return ['検索の書き方（押すと検索欄に足します）',
      ...EXAMPLES.map(([ex, note]) => ({ label: ex, note, run: () => add(ex) })), '-',
      '空白: 両方に合う ／ OR か |: どちらか ／ 頭に -: それ以外', '例: type:prefab,scene -tag:Enemy'];
  }
  folderMenu(e, path) {
    const playing = this.h.playing();
    const items = [
      { label: '開く', key: '', run: () => this.go(path) },
      { label: '新しいフォルダ', key: '', disabled: playing, run: () => { this.open.add(path); this.newFolder(path); } },
    ];
    if (path) {
      items.push('-',
        { label: '名前を変える', key: 'F2', disabled: playing, run: () => { this.sel = new Set([`folder:${path}`]); this.startRename(`folder:${path}`, 'tree'); } },
        { label: '削除', key: 'Delete', disabled: playing, note: this.hasContent(path) ? '中身もいっしょに消えます' : null, run: () => { this.sel = new Set([`folder:${path}`]); this.removeSelected(); } });
    }
    this.h.contextMenu(e, items);
  }
  assetMenu(e) {
    const list = this.selected();
    if (!list.length) return;
    const playing = this.h.playing();
    const one = list.length === 1 ? list[0] : null;
    const p = this.p;
    const items = [];
    if (one) items.push({ label: one.kind === 'prefab' || one.kind === 'anim' ? 'インスペクターで開く' : '開く', key: 'Enter', disabled: playing && one.kind !== 'script' && one.kind !== 'folder', run: () => this.activate(one) });
    if (one?.kind === 'scene') {
      const i = p.scenes.indexOf(one.item);
      items.push(
        { label: 'このシーンから再生', key: '', disabled: playing, run: () => this.h.playScene(i) },
        { label: '最初のシーンにする', key: '', disabled: playing || i === 0, note: i === 0 ? 'もう最初のシーンです' : 'ゲームはこのシーンから始まります', run: () => this.h.setFirstScene(i) });
    }
    if (one?.kind === 'prefab') items.push({ label: 'シーンに置く', key: '', disabled: playing, run: () => this.h.placePrefab(one.item.name) });
    if (one?.kind === 'image') {
      const px = one.item.filter !== 'smooth';
      items.push({ label: 'シーンに置く（Sprite）', key: '', disabled: playing, run: () => this.h.placeImage(one.item.name) },
        { label: `${px ? '☑' : '☐'} ドット絵（ぼかさない）`, key: '', disabled: playing, note: px ? '拡大しても点がくっきり' : '拡大するとなめらかにぼかす（写真など）',
          run: () => this.h.setImageFilter(one.item, px ? 'smooth' : 'pixel') },
        { label: 'この画像でアニメを作る', key: '', disabled: playing, note: '絵を並べたシートから、パラパラアニメを作る', run: () => this.h.newAnim(one.item.folder || '', one.item.name) });
    }
    if (one?.kind === 'sound') {
      items.push({ label: '聞いてみる', key: '', note: 'もう一度で止める', run: () => this.h.previewSound(one.item.name) },
        { label: 'シーンに置く（AudioSource）', key: '', disabled: playing, run: () => this.h.placeSound(one.item.name) });
    }
    if (one?.kind === 'anim') items.push({ label: 'シーンに置く（Sprite + Flipbook）', key: '', disabled: playing, run: () => this.h.placeAnim(one.item.name) });
    if (one?.kind === 'script') {
      const target = this.h.attachTarget();
      const cls = P.className(one.item.name);
      const has = target?.scripts.some((b) => b.name === cls);
      items.push({ label: target ? `「${target.name}」に付ける` : 'オブジェクトに付ける', key: '', disabled: !target || has,
        note: !target ? 'ヒエラルキーで 1 つ選ぶか、オブジェクトへドラッグ' : has ? 'もう付いています' : null, run: () => this.h.attach(target, cls) });
    }
    if (one && one.kind !== 'folder') items.push({ label: 'どこで使っているか', key: '', note: 'シーン・プレハブ・アニメ・スクリプトの "名前" を探してコンソールに出す', run: () => this.h.showReferences(one.kind, one.item) });
    items.push('-',
      { label: '名前を変える', key: 'F2', disabled: !one || (playing && one.kind !== 'script'), run: () => this.startRename(this.key(one)) },
      { label: '複製', key: 'Ctrl+D', disabled: playing || list.some((a) => a.kind === 'folder'), note: list.some((a) => a.kind === 'folder') ? 'フォルダは複製できません' : null, run: () => this.h.duplicate(list) },
      { label: list.length > 1 ? `削除（${list.length} 個）` : '削除', key: 'Delete', disabled: playing, run: () => this.removeSelected() },
      '-',
      { label: '新しいフォルダ', key: '', disabled: playing || !!this.search, run: () => this.newFolder() });
    this.h.contextMenu(e, items);
  }

  // ---------- キー ----------
  onKey(e) {
    if (e.target.closest('input')) return;
    const mod = e.ctrlKey || e.metaKey;
    const list = this.selected();
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === 'Delete' || (e.key === 'Backspace' && mod)) { stop(); this.removeSelected(); return; }
    if (e.key === 'F2') { stop(); if (list.length === 1) this.startRename(this.key(list[0])); return; }
    if (e.key === 'Enter') { stop(); if (list.length === 1) this.activate(list[0]); return; }
    if (mod && e.key.toLowerCase() === 'a') { stop(); this.setSel(this.shown.map((a) => this.key(a))); return; }
    if (mod && e.key.toLowerCase() === 'd') { stop(); if (list.length && !list.some((a) => a.kind === 'folder') && !this.h.playing()) this.h.duplicate(list); return; }
    if ((e.altKey && e.key === 'ArrowLeft') || (e.key === 'Backspace' && !mod)) {
      stop();
      if (e.altKey) this.goBack(); else if (this.cur) this.go(P.parentFolder(this.cur));
      return;
    }
    if (e.altKey && e.key === 'ArrowRight') { stop(); this.goFwd(); return; }
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) && this.shown.length) {
      stop();
      const ks = this.shown.map((a) => this.key(a));
      const tiles = [...this.grid.querySelectorAll('.tile')];
      const per = Math.max(1, tiles.filter((t) => t.offsetTop === tiles[0].offsetTop).length);
      const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -per, ArrowDown: per }[e.key];
      const i = ks.indexOf(this.anchor);
      const j = i < 0 ? 0 : Math.min(ks.length - 1, Math.max(0, i + d));
      this.setSel([ks[j]]);
      this.grid.querySelector('.tile.sel')?.scrollIntoView({ block: 'nearest' });
    }
  }
  focusSearch() { this.searchBox.focus(); this.searchBox.select(); }
}

// ---------- サムネイル ----------
function prep(canvas, bg) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  return [ctx, w, h];
}

// シーン: 背景の色と、2D なら Shape・Label をそのまま小さくかく（3D は空と床）
// 画像: 市松もようの上に、はみ出さない大きさで
export function drawImageThumb(canvas, im) {
  const [ctx, w, h] = prep(canvas, '#2a2f37');
  ctx.fillStyle = '#353b45';
  for (let y = 0; y < h; y += 11) for (let x = (y / 11) % 2 ? 11 : 0; x < w; x += 22) ctx.fillRect(x, y, 11, 11);
  const img = new Image();
  img.onload = () => {
    const k = Math.min((w - 16) / img.naturalWidth, (h - 16) / img.naturalHeight, im.filter === 'smooth' ? 1 : 8);
    const dw = img.naturalWidth * k, dh = img.naturalHeight * k;
    ctx.imageSmoothingEnabled = im.filter === 'smooth' || k < 1;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  };
  img.src = im.data;
}
// アニメの最初のコマをかく。コマ数の分だけ、うしろに少しずつずらした枠を重ねる（パラパラ漫画のように）
// 音の波の形（data URL の WAV を読めるときだけ。読めなければ音符）
const waveCache = new Map();
function drawSoundThumb(canvas, a) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.fillStyle = '#0c1a26';
  ctx.fillRect(0, 0, w, h);
  let peaks = waveCache.get(a.data);
  if (peaks === undefined) { peaks = wavePeaks(a.data, 64); waveCache.set(a.data, peaks); }
  ctx.fillStyle = '#38bdf8';
  if (peaks) {
    const bw = (w - 16) / peaks.length;
    peaks.forEach((p, i) => { const bh = Math.max(2, p * (h - 30)); ctx.fillRect(8 + i * bw, (h - bh) / 2, Math.max(1, bw - 1), bh); });
  } else {
    ctx.font = '48px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('♪', w / 2, h / 2);
  }
}
// 16 ビットか 8 ビットの PCM の WAV から、n 本の山の高さ（0〜1）
function wavePeaks(data, n) {
  try {
    const k = data.indexOf(';base64,');
    if (k < 0 || !/^data:audio\/(wav|x-wav|wave)/.test(data)) return null;
    const bin = atob(data.slice(k + 8, k + 8 + 4 * Math.ceil(Math.min(data.length - k - 8, 4e6) / 4)));
    const b = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const v = new DataView(b.buffer);
    let bits = 16, ch = 1, i = 12;
    while (i + 8 <= b.length) {
      const id = v.getUint32(i), size = v.getUint32(i + 4, true);
      if (id === 0x666d7420) { ch = v.getUint16(i + 10, true); bits = v.getUint16(i + 22, true); }
      if (id === 0x64617461) break;
      i += 8 + size + (size & 1);
    }
    const start = i + 8, step = (bits / 8) * ch, count = Math.floor((b.length - start) / step);
    if (count <= 0 || (bits !== 8 && bits !== 16)) return null;
    const out = new Array(n).fill(0);
    for (let j = 0; j < count; j++) {
      const off = start + j * step;
      const s = bits === 8 ? (b[off] - 128) / 128 : v.getInt16(off, true) / 32768;
      const q = Math.floor((j / count) * n);
      if (Math.abs(s) > out[q]) out[q] = Math.abs(s);
    }
    return out;
  } catch { return null; }
}
function drawAnimThumb(canvas, a, images = []) {
  const [ctx, w, h] = prep(canvas, '#2a2f37');
  ctx.fillStyle = '#353b45';
  for (let y = 0; y < h; y += 11) for (let x = (y / 11) % 2 ? 11 : 0; x < w; x += 22) ctx.fillRect(x, y, 11, 11);
  const f = a.frames[0];
  const i = images.findIndex((im) => im.name === a.image);
  if (!f || i < 0) {
    ctx.fillStyle = '#9ca3af';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(i < 0 ? '画像なし' : 'コマなし', w / 2, h / 2 + 4);
    return;
  }
  const k = Math.min((w - 40) / f.w, (h - 30) / f.h, 8);
  const n = Math.min(3, a.frames.length - 1);
  ctx.strokeStyle = '#fb923c80';
  for (let j = n; j >= 1; j--) ctx.strokeRect(w / 2 - (f.w * k) / 2 + j * 5 + 0.5, h / 2 - (f.h * k) / 2 - j * 4 + 0.5, f.w * k, f.h * k);
  drawImageCmd(ctx, i, w / 2, h / 2, f.w * k, f.h * k, 0, 0xffffff, 0, f.x, f.y, f.w, f.h);
}
// Sprite を小さくかく（画像の一覧の番号は runtime.js の setImages と同じ並び）
function drawSprite(ctx, o, images, x, y, k) {
  const s = o.spr;
  const i = (images ?? []).findIndex((im) => im.name === s.image);
  if (i < 0) return;
  drawImageCmd(ctx, i, x, y, s.w * o.tf.sx * k, s.h * o.tf.sy * k, o.tf.rot, s.color, (s.flipx ? 1 : 0) | (s.flipy ? 2 : 0), s.rx, s.ry, s.rw, s.rh);
}
export function drawScene(canvas, sc, dim, images = []) {
  const [ctx, w, h] = prep(canvas, css(sc.background ?? 0));
  if (dim === 3) {
    ctx.fillStyle = '#0003';
    ctx.beginPath();
    ctx.moveTo(w * 0.1, h * 0.92); ctx.lineTo(w * 0.9, h * 0.92); ctx.lineTo(w * 0.72, h * 0.6); ctx.lineTo(w * 0.28, h * 0.6);
    ctx.fill();
    for (const o of sc.objects) if (o.mesh && o.active) {
      // 上から見た位置を、床の台形の中にざっくり置く
      const z = Math.max(-10, Math.min(10, o.tf.z)), x = Math.max(-10, Math.min(10, o.tf.x));
      const t = (z + 10) / 20, sx = w / 2 + x * (0.04 - t * 0.018) * w, sy = h * (0.9 - t * 0.28) - Math.min(4, o.tf.y) * 4;
      const r = Math.max(2, 5 - t * 2) * Math.min(2, Math.max(0.6, o.tf.sx));
      ctx.fillStyle = css(o.mesh.color);
      if (o.mesh.kind === 2) continue;
      if (o.mesh.kind === 1) { ctx.beginPath(); ctx.arc(sx, sy - r, r, 0, Math.PI * 2); ctx.fill(); } else ctx.fillRect(sx - r, sy - r * 2, r * 2, r * 2);
    }
    ctx.fillStyle = '#fff9';
    ctx.font = '700 18px system-ui, sans-serif';
    ctx.fillText('3D', 8, 22);
    return;
  }
  const k = w / WIDTH; // ゲーム画面の幅を、サムネイルの幅にする
  const items = sc.objects.filter((o) => o.active && (o.shape || o.label || o.spr))
    .sort((a, b) => (a.shape?.order ?? a.spr?.order ?? a.label?.order ?? 0) - (b.shape?.order ?? b.spr?.order ?? b.label?.order ?? 0));
  for (const o of items) {
    const x = o.tf.x * k, y = o.tf.y * k;
    if (o.spr && !o.shape) drawSprite(ctx, o, images, x, y, k);
    else if (o.shape) {
      const sw = Math.abs(o.shape.w * o.tf.sx) * k, sh = Math.abs(o.shape.h * o.tf.sy) * k;
      ctx.save();
      ctx.translate(x, y);
      if (o.tf.rot) ctx.rotate((o.tf.rot * Math.PI) / 180);
      ctx.fillStyle = css(o.shape.color);
      if (o.shape.kind === 1) { ctx.beginPath(); ctx.ellipse(0, 0, Math.max(sw / 2, 0.5), Math.max(sh / 2, 0.5), 0, 0, Math.PI * 2); ctx.fill(); } else ctx.fillRect(-sw / 2, -sh / 2, Math.max(sw, 1), Math.max(sh, 1));
      ctx.restore();
    } else if (o.label?.text) {
      ctx.fillStyle = css(o.label.color);
      ctx.font = `${Math.max(5, o.label.size * k)}px system-ui, sans-serif`;
      ctx.textAlign = o.label.align === 1 ? 'center' : 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(o.label.text.split('\n')[0], x, y);
    }
  }
}

function shade(c, f) {
  const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
  const m = (v) => Math.max(0, Math.min(255, Math.round(f >= 1 ? v + (255 - v) * (f - 1) : v * f)));
  return `rgb(${m(r)},${m(g)},${m(b)})`;
}

// プレハブ: 見た目（Mesh・Shape・Label）をかく。何もなければ、中身の部品の印
export function drawPrefab(canvas, o, images = []) {
  const [ctx, w, h] = prep(canvas, '#1b1e24');
  ctx.strokeStyle = '#ffffff10';
  for (let i = 12; i < w; i += 22) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, h); ctx.stroke(); }
  for (let i = 12; i < h; i += 22) { ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(w, i); ctx.stroke(); }
  const cx = w / 2, cy = h / 2;
  if (o.mesh) {
    const c = o.mesh.color;
    const s = 34;
    switch (o.mesh.kind) {
      case 1: { // 球
        const g = ctx.createRadialGradient(cx - s * 0.35, cy - s * 0.4, s * 0.1, cx, cy, s * 1.05);
        g.addColorStop(0, shade(c, 1.45)); g.addColorStop(0.6, shade(c, 1)); g.addColorStop(1, shade(c, 0.45));
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(cx, cy, s, 0, Math.PI * 2); ctx.fill();
        break;
      }
      case 2: { // 板
        ctx.fillStyle = shade(c, 1);
        ctx.beginPath(); ctx.moveTo(cx - s * 1.5, cy + s * 0.45); ctx.lineTo(cx + s * 0.7, cy + s * 0.45); ctx.lineTo(cx + s * 1.5, cy - s * 0.35); ctx.lineTo(cx - s * 0.7, cy - s * 0.35); ctx.fill();
        ctx.fillStyle = shade(c, 0.6);
        ctx.fillRect(cx - s * 1.5, cy + s * 0.45, s * 2.2, 4);
        break;
      }
      case 3: { // 円柱
        const rx = s * 0.7, ry = s * 0.25, top = cy - s * 0.75, bot = cy + s * 0.75;
        const g = ctx.createLinearGradient(cx - rx, 0, cx + rx, 0);
        g.addColorStop(0, shade(c, 0.55)); g.addColorStop(0.4, shade(c, 1.15)); g.addColorStop(1, shade(c, 0.5));
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.ellipse(cx, bot, rx, ry, 0, 0, Math.PI); ctx.lineTo(cx - rx, top); ctx.lineTo(cx + rx, top); ctx.fill();
        ctx.fillRect(cx - rx, top, rx * 2, bot - top);
        ctx.fillStyle = shade(c, 1.3);
        ctx.beginPath(); ctx.ellipse(cx, top, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
        break;
      }
      default: { // 箱
        const a = s * 0.85, d = s * 0.45;
        ctx.fillStyle = shade(c, 1);
        ctx.fillRect(cx - a, cy - a + d * 0.5, a * 1.6, a * 1.6);
        ctx.fillStyle = shade(c, 1.35);
        ctx.beginPath(); ctx.moveTo(cx - a, cy - a + d * 0.5); ctx.lineTo(cx - a + d, cy - a - d * 0.3); ctx.lineTo(cx + a * 0.6 + d, cy - a - d * 0.3); ctx.lineTo(cx + a * 0.6, cy - a + d * 0.5); ctx.fill();
        ctx.fillStyle = shade(c, 0.65);
        ctx.beginPath(); ctx.moveTo(cx + a * 0.6, cy - a + d * 0.5); ctx.lineTo(cx + a * 0.6 + d, cy - a - d * 0.3); ctx.lineTo(cx + a * 0.6 + d, cy + a * 0.6 - d * 0.3 + d * 0.5); ctx.lineTo(cx + a * 0.6, cy + a * 0.6 + d * 0.5); ctx.fill();
      }
    }
    return;
  }
  if (o.shape) {
    const sw = Math.abs(o.shape.w * o.tf.sx), sh = Math.abs(o.shape.h * o.tf.sy);
    const k = Math.min((w * 0.7) / Math.max(sw, 1), (h * 0.7) / Math.max(sh, 1));
    const dw = Math.max(sw * k, 3), dh = Math.max(sh * k, 3);
    ctx.save();
    ctx.translate(cx, cy);
    if (o.tf.rot) ctx.rotate((o.tf.rot * Math.PI) / 180);
    ctx.fillStyle = css(o.shape.color);
    if (o.shape.kind === 1) { ctx.beginPath(); ctx.ellipse(0, 0, dw / 2, dh / 2, 0, 0, Math.PI * 2); ctx.fill(); } else ctx.fillRect(-dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  }
  if (o.label) {
    ctx.fillStyle = css(o.label.color);
    ctx.font = `700 ${o.shape ? 16 : 22}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const t = (o.label.text || 'Aa').split('\n')[0];
    ctx.fillText(t.length > 8 ? t.slice(0, 7) + '…' : t, cx, cy, w - 10);
  }
  if (o.spr && !o.shape) {
    const sw = Math.abs(o.spr.w * o.tf.sx), sh = Math.abs(o.spr.h * o.tf.sy);
    drawSprite(ctx, { ...o, tf: { ...o.tf, rot: 0 } }, images, cx, cy, Math.min((w * 0.7) / Math.max(sw, 1), (h * 0.7) / Math.max(sh, 1)));
  }
  if (o.shape || o.label || o.spr) return;
  // 見た目のないもの: カメラ・光・空のオブジェクト
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '34px system-ui, sans-serif';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText(o.cam ? '🎥' : o.light ? '💡' : '◇', cx, cy);
}
