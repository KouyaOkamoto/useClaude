// 画面の骨組み（ワークベンチ）。左・下・右のビューの置き場所と、真ん中のエディタ領域。
// ビューもエディタも、タブはドラッグで動かせる。エディタは端に落とすと、そこで分割される。閉じたビューは「ウィンドウ → ビューの表示」で開き直せる。
import { h, icon, splitter, showMenu } from './ui.js';
import { prefs } from './prefs.js';

const LAYOUTS = {
  java: { label: 'Java', icon: 'java', left: ['explorer'], right: ['outline'], bottom: ['problems', 'console', 'servers', 'terminal'], w: [260, 230], h: 220 },
  debug: { label: 'デバッグ', icon: 'debug', left: ['debug', 'explorer'], right: ['variables', 'breakpoints'], bottom: ['console', 'problems', 'servers'], w: [270, 330], h: 220 },
  web: { label: 'Java EE', icon: 'webproject', left: ['explorer'], right: ['outline'], bottom: ['servers', 'console', 'problems', 'terminal'], w: [260, 230], h: 220 },
  database: { label: 'データベース', icon: 'database', left: ['databases', 'explorer'], right: [], bottom: ['sqlresult', 'terminal', 'console'], w: [270, 230], h: 280 },
};
export const PERSPECTIVES = LAYOUTS;
/** どのパースペクティブにも最初は出ていないビューを、開くときの場所 */
const HOME = { junit: 'left' };
const ZONES = ['left', 'right', 'bottom'];
/** ドラッグ中のタブの目印。text/plain にすると、エディタに落としたときに文字として入ってしまう */
const TAB = 'application/x-java-ide-tab';
/** 分割する向き → [並べる向き, 前に置くか] */
const SIDES = { left: ['row', true], right: ['row', false], top: ['col', true], bottom: ['col', false] };
const MIN = 90;

class Workbench extends EventTarget {
  /** 番号 → { id, title, icon, element, tools(): [要素], shown() } */
  views = new Map();
  active = null;
  /**
   * エディタ領域の分け方。木になっていて、葉がグループ（タブの並び）。
   * 葉 { tabs: [editor], on: editor, grow, element, … }、枝 { dir: row | col, children, grow }
   */
  #split = null;
  /** いま操作しているグループ */
  #group = null;
  #tab = null;
  #history = [];
  #future = [];
  #drag = null;

  register(view) {
    view.element ??= h('div.view');
    view.element.classList.add('view');
    view.element.dataset.view = view.id;
    this.views.set(view.id, view);
  }

  mount(root) {
    this.root = root;
    const zone = (name) => {
      const tabs = h('div.tabs', { role: 'tablist' });
      const tools = h('div.tools');
      const body = h('div.body');
      const e = h('section.stack.' + name, { 'data-zone': name }, h('header', {}, tabs, tools), body);
      e.addEventListener('dragover', (ev) => { if (this.#drag) { ev.preventDefault(); this.#mark(e, tabs, ev); } });
      e.addEventListener('dragleave', (ev) => { if (!e.contains(ev.relatedTarget)) e.classList.remove('drop'); });
      e.addEventListener('drop', (ev) => {
        if (!this.#drag) return;
        ev.preventDefault();
        const before = [...tabs.children].find((t) => ev.clientX < t.getBoundingClientRect().left + t.offsetWidth / 2)?.dataset.id;
        this.#move(this.#drag, name, before);
      });
      return { element: e, tabs, tools, body };
    };
    this.zones = Object.fromEntries(ZONES.map((z) => [z, zone(z)]));
    this.editorTools = h('div.tools.own');
    // 中身は、どのグループのものもこの 1 枚に置き、位置だけを合わせる。iframe は DOM の中で動かすと読み込み直しになるため
    this.editorBody = h('div.editor-layer');
    this.dropHint = h('div.drop-hint', { hidden: true });
    this.splitRoot = h('div.split-root');
    this.editorArea = h('div.editor-area', {}, this.splitRoot, this.editorBody, this.dropHint);
    this.#observer = new ResizeObserver(() => this.#place());
    this.#observer.observe(this.editorArea);
    this.#split = this.#group = this.#leaf();
    this.#build();
    const enter = (target) => { const e = this.editors.find((x) => x.element.contains(target)); if (e && e !== this.active) this.activate(e, true, false); };
    this.editorBody.addEventListener('pointerdown', (e) => enter(e.target), true);
    this.editorBody.addEventListener('focusin', (e) => enter(e.target));
    // iframe の中を押したことは、フォーカスが移ったことでしか分からない
    window.addEventListener('blur', () => setTimeout(() => { if (document.activeElement?.tagName === 'IFRAME') enter(document.activeElement); }, 0));
    this.#acceptTabs();
    this.center = h('div.center', {}, this.editorArea, (this.splitBottom = splitter('row', (d) => this.#resize('h', -d), () => this.#save())), this.zones.bottom.element);
    root.append(this.zones.left.element, (this.splitLeft = splitter('col', (d) => this.#resize(0, d), () => this.#save())), this.center,
      (this.splitRight = splitter('col', (d) => this.#resize(1, -d), () => this.#save())), this.zones.right.element);
    this.setPerspective(prefs.get('perspective') in LAYOUTS ? prefs.get('perspective') : 'java');
    window.addEventListener('dragend', () => this.#endDrag());
  }

  #endDrag() {
    this.#endTab();
    if (!this.#drag) return;
    this.#drag = null;
    this.root.classList.remove('dragging');
    for (const z of ZONES) this.zones[z].element.classList.remove('drop');
    this.#render();
  }

  #mark(e) {
    for (const z of ZONES) this.zones[z].element.classList.toggle('drop', this.zones[z].element === e);
  }

  #resize(which, d) {
    const l = this.layout;
    if (which === 'h') l.h = Math.max(60, Math.min(this.center.offsetHeight - 80, l.h + d));
    else l.w[which] = Math.max(120, Math.min(this.root.offsetWidth - 300, l.w[which] + d));
    this.#sizes();
  }

  #sizes() {
    const l = this.layout;
    this.root.style.setProperty('--left', l.w[0] + 'px');
    this.root.style.setProperty('--right', l.w[1] + 'px');
    this.root.style.setProperty('--bottom', Math.min(l.h, Math.max(80, (this.root.offsetHeight || 700) - 140)) + 'px');
  }

  #save() { prefs.set('layouts', { ...prefs.get('layouts'), [this.perspective]: this.layout }); }

  setPerspective(name) {
    this.perspective = name;
    const d = LAYOUTS[name];
    const saved = prefs.get('layouts')[name];
    this.layout = structuredClone(saved ?? { left: d.left, right: d.right, bottom: d.bottom, w: d.w, h: d.h, on: {} });
    this.layout.on ??= {};
    prefs.set('perspective', name);
    this.maximized = null;
    this.#render();
    this.dispatchEvent(new Event('perspective'));
  }

  resetPerspective() {
    const all = { ...prefs.get('layouts') };
    delete all[this.perspective];
    prefs.set('layouts', all);
    this.setPerspective(this.perspective);
  }

  zoneOf(id) { return ZONES.find((z) => this.layout?.[z].includes(id)); }
  isVisible(id) { const z = this.zoneOf(id); return Boolean(z) && this.#current(z) === id; }
  #current(z) { return this.layout[z].includes(this.layout.on[z]) ? this.layout.on[z] : this.layout[z][0]; }

  /** ビューを前に出す。閉じていれば開く */
  show(id, focus = false) {
    let z = this.zoneOf(id);
    if (!z) {
      z = ZONES.find((n) => LAYOUTS[this.perspective][n].includes(id)) ?? ZONES.find((n) => Object.values(LAYOUTS).some((l) => l[n].includes(id))) ?? HOME[id] ?? 'bottom';
      this.layout[z].push(id);
    }
    if (this.maximized && this.maximized !== z) this.maximized = null;
    this.layout.on[z] = id;
    this.#save();
    this.#render();
    if (focus) this.views.get(id).element.querySelector('[tabindex],input,textarea')?.focus();
  }

  close(id) {
    const z = this.zoneOf(id);
    if (!z) return;
    this.layout[z] = this.layout[z].filter((x) => x !== id);
    if (!this.layout[z].length && this.maximized === z) this.maximized = null;
    this.#save();
    this.#render();
  }

  #move(id, zone, before) {
    const from = this.zoneOf(id);
    if (before === id) return;
    this.layout[from] = this.layout[from].filter((x) => x !== id);
    const at = before ? this.layout[zone].indexOf(before) : -1;
    this.layout[zone].splice(at < 0 ? this.layout[zone].length : at, 0, id);
    this.layout.on[zone] = id;
    this.#save();
  }

  toggleMaximize(zone) {
    this.maximized = this.maximized === zone ? null : zone;
    this.#render();
  }

  #render() {
    this.#sizes();
    for (const z of ZONES) {
      const { element, tabs, tools, body } = this.zones[z];
      const ids = this.layout[z].filter((id) => this.views.has(id));
      const on = this.#current(z);
      element.classList.toggle('empty', !ids.length);
      tabs.replaceChildren(...ids.map((id) => {
        const v = this.views.get(id);
        const t = h('div.tab', { 'data-id': id, role: 'tab', 'aria-selected': String(id === on), draggable: 'true', title: v.title }, icon(v.icon), h('span', {}, v.title), h('button.x', { 'aria-label': `${v.title}を閉じる`, onclick: (e) => { e.stopPropagation(); this.close(id); } }, icon('close')));
        t.addEventListener('click', () => this.show(id));
        t.addEventListener('dblclick', () => this.toggleMaximize(z));
        t.addEventListener('dragstart', (e) => {
          this.#drag = id;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData(TAB, id);
          setTimeout(() => this.root.classList.add('dragging'), 0);
        });
        t.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          showMenu([{ label: '閉じる(C)', run: () => this.close(id) }, { label: this.maximized === z ? '元に戻す' : '最大化', run: () => this.toggleMaximize(z) }, '-',
            ...ZONES.filter((n) => n !== z).map((n) => ({ label: { left: '左', right: '右', bottom: '下' }[n] + 'へ移動', run: () => { this.#move(id, n); this.#render(); } }))], e.clientX, e.clientY);
        });
        return t;
      }));
      const v = this.views.get(on);
      tools.replaceChildren(...(v?.tools?.() ?? []), ...(ids.length ? [h('button.tool', { title: '最大化 / 元に戻す', onclick: () => this.toggleMaximize(z) }, icon('max'))] : []));
      // 入りきらないタブは » から選ぶ
      if (tabs.scrollWidth > tabs.clientWidth + 1) {
        tools.prepend(h('button.tool', { title: 'ほかのビュー', onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); showMenu(ids.map((id) => ({ label: this.views.get(id).title, icon: this.views.get(id).icon, checked: id === on, run: () => this.show(id) })), r.left, r.bottom); } }, '»'));
        tabs.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'start' });
      }
      if (v && body.firstChild !== v.element) body.replaceChildren(v.element);
      else if (!v) body.replaceChildren();
      v?.shown?.();
    }
    const m = this.maximized;
    const has = (z) => this.layout[z].length > 0 && (!m || m === z);
    this.zones.left.element.hidden = this.splitLeft.hidden = !has('left') && !this.root.classList.contains('dragging');
    this.zones.right.element.hidden = this.splitRight.hidden = !has('right');
    this.zones.bottom.element.hidden = this.splitBottom.hidden = !has('bottom');
    this.center.hidden = m === 'left' || m === 'right';
    this.editorArea.hidden = m === 'bottom';
    this.root.dataset.max = m ?? '';
    this.dispatchEvent(new Event('layout'));
  }

  /** ビューのツールバーだけ描き直す */
  refresh(id) { if (this.isVisible(id)) this.#render(); }

  // ---------------------------------------------------------------- エディタ
  // editor: { id, title, icon, element, dirty, save(), focus(), tooltip, closed() }

  open(editor) {
    const now = this.editors.find((e) => e.id === editor.id);
    if (!now) this.#group.tabs.push(editor);
    this.activate(now ?? editor);
    return now ?? editor;
  }

  /** focus が false なら、フォーカスは動かさない（中を押して選ばれたとき） */
  activate(editor, record = true, focus = true) {
    if (this.active && this.active !== editor && record) { this.#history.push(this.active.id); this.#future = []; }
    this.active = editor;
    const g = this.#groupOf(editor);
    if (g) { this.#group = g; g.on = editor; }
    if (this.maximized && this.maximized !== 'editors') { this.maximized = null; this.#render(); }
    this.renderEditors();
    editor?.shown?.();
    if (focus) editor?.focus?.();
    this.#remember();
    this.dispatchEvent(new Event('editor'));
  }

  go(d) {
    const [from, to] = d < 0 ? [this.#history, this.#future] : [this.#future, this.#history];
    while (from.length) {
      const e = this.editors.find((x) => x.id === from[from.length - 1]);
      from.pop();
      if (e && e !== this.active) {
        if (this.active) to.push(this.active.id);
        this.activate(e, false);
        return;
      }
    }
  }

  #remember() {
    prefs.set('open', this.editors.filter((e) => e.path).map((e) => e.path));
    prefs.set('active', this.active?.path ?? null);
    prefs.set('editorSplit', this.#split.children ? this.arrangement() : null);
  }

  removeEditor(editor) {
    const g = this.#groupOf(editor);
    if (!g) return;
    this.#take(editor);
    editor.closed?.();
    if (this.active === editor) {
      // 同じグループの中で、最後に見ていたもの。グループが空になったら、ほかのグループから
      if (!g.tabs.length) g.on = null;
      const from = g.tabs.length ? g.tabs : this.editors;
      this.active = g.on ?? this.#latest(from);
      this.#group = this.#groupOf(this.active) ?? this.#group;
      if (this.active) this.#group.on = this.active;
    }
    this.renderEditors();
    this.active?.shown?.();
    this.active?.focus?.();
    this.#remember();
    this.dispatchEvent(new Event('editor'));
  }

  // ---------------------------------------------------------------- エディタのグループ

  #observer = null;

  /** 開いているエディタ。左上のグループから順に */
  get editors() { return this.#leaves().flatMap((g) => g.tabs); }

  #leaves(node = this.#split) { return !node ? [] : node.children ? node.children.flatMap((c) => this.#leaves(c)) : [node]; }
  #groupOf(editor) { return this.#leaves().find((g) => g.tabs.includes(editor)); }
  #parentOf(node, from = this.#split) {
    if (!from.children) return null;
    return from.children.includes(node) ? from : from.children.map((c) => this.#parentOf(node, c)).find(Boolean) ?? null;
  }

  #latest(list) { return [...this.#history].reverse().map((id) => list.find((e) => e.id === id)).find(Boolean) ?? list[list.length - 1] ?? null; }

  #leaf(grow = 1) {
    const g = { tabs: [], on: null, grow };
    g.strip = h('div.tabs', { role: 'tablist' });
    g.tools = h('div.tools');
    g.body = h('div.body');
    g.element = h('section.stack.editors', {}, h('header', {}, g.strip, g.tools), g.body);
    g.element.addEventListener('pointerdown', (e) => { if (g.on && g.on !== this.active && !e.target.closest('.tab, .tool')) this.activate(g.on); });
    // 縦のホイールで、入りきらないタブを横に送る
    g.strip.addEventListener('wheel', (e) => { if (!e.deltaX && g.strip.scrollWidth > g.strip.clientWidth) { e.preventDefault(); g.strip.scrollLeft += e.deltaY; } }, { passive: false });
    this.#observer?.observe(g.body);
    return g;
  }

  /** 木のとおりに枠を並べる */
  #build() {
    const make = (node) => {
      let e = node.element;
      if (node.children) {
        const parts = node.children.flatMap((c, i) => (i ? [splitter(node.dir === 'row' ? 'col' : 'row', (d) => this.#stretch(node, i, d), () => this.#remember()), make(c)] : [make(c)]));
        e = h('div.split', { 'data-dir': node.dir }, parts);
        node.element = e;
      }
      e.style.flex = `${node.grow} 1 0`;
      return e;
    };
    this.splitRoot.replaceChildren(make(this.#split));
    this.#place();
  }

  /** i 番目の仕切りを d px 動かす */
  #stretch(node, i, d) {
    const [a, b] = [node.children[i - 1], node.children[i]];
    const size = (n) => (node.dir === 'row' ? n.element.offsetWidth : n.element.offsetHeight);
    const [x, y] = [size(a), size(b)];
    const sum = a.grow + b.grow;
    if (x + y < MIN * 2) return;
    a.grow = sum * Math.max(MIN, Math.min(x + y - MIN, x + d)) / (x + y);
    b.grow = sum - a.grow;
    for (const n of [a, b]) n.element.style.flex = `${n.grow} 1 0`;
  }

  /** 見えているエディタを、グループの枠に重ねる */
  #place() {
    const area = this.editorArea.getBoundingClientRect();
    if (!area.width) return;
    for (const g of this.#leaves()) {
      if (!g.on) continue;
      const r = g.body.getBoundingClientRect();
      Object.assign(g.on.element.style, { left: `${r.left - area.left}px`, top: `${r.top - area.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    }
  }

  /** タブをグループから外す。空になったグループは片付ける */
  #take(editor) {
    const g = this.#groupOf(editor);
    const i = g.tabs.indexOf(editor);
    g.tabs.splice(i, 1);
    if (g.on === editor) g.on = g.tabs.length ? this.#latest(g.tabs) : null;
    if (!g.tabs.length && g !== this.#split) this.#drop(g);
  }

  #drop(g) {
    this.#observer.unobserve(g.body);
    const p = this.#parentOf(g);
    p.children.splice(p.children.indexOf(g), 1);
    if (p.children.length === 1) {
      // 1 つだけ残った枝は、その中身に置き換える。向きが同じ枝の中なら、まとめて平らにする
      const [only] = p.children;
      const up = this.#parentOf(p);
      only.grow = p.grow;
      if (!up) this.#split = only;
      else if (only.children && only.dir === up.dir) {
        const sum = only.children.reduce((n, c) => n + c.grow, 0);
        for (const c of only.children) c.grow *= only.grow / sum;
        up.children.splice(up.children.indexOf(p), 1, ...only.children);
      } else up.children.splice(up.children.indexOf(p), 1, only);
    }
    if (this.#group === g) this.#group = this.#leaves()[0];
    this.#build();
  }

  /** グループの横や下に、空のグループを作る */
  #divide(g, side) {
    const [dir, before] = SIDES[side];
    let p = this.#parentOf(g);
    if (p?.dir !== dir) {
      const branch = { dir, children: [g], grow: g.grow };
      if (p) p.children.splice(p.children.indexOf(g), 1, branch); else this.#split = branch;
      g.grow = 1;
      p = branch;
    }
    g.grow /= 2;
    const made = this.#leaf(g.grow);
    p.children.splice(p.children.indexOf(g) + (before ? 0 : 1), 0, made);
    return made;
  }

  /** タブを、グループ g の before の前（省くと最後）へ */
  #put(editor, g, before = null) {
    if (before === editor || this.#groupOf(editor) === g && g.tabs.length < 2) return;
    this.#take(editor);
    const i = before ? g.tabs.indexOf(before) : -1;
    g.tabs.splice(i < 0 ? g.tabs.length : i, 0, editor);
    this.activate(editor);
  }

  /** タブを、その横や下に新しく作るグループへ。グループにほかのタブがないと、分ける意味がないので false */
  splitEditor(side, editor = this.active, target = this.#groupOf(editor)) {
    if (!editor || target === this.#groupOf(editor) && target.tabs.length < 2) return false;
    const made = this.#divide(target, side);
    this.#build();
    this.#put(editor, made);
    return true;
  }

  get groupCount() { return this.#leaves().length; }

  /** タブを次のグループへ */
  moveToNextGroup(editor = this.active) {
    const all = this.#leaves();
    if (editor && all.length > 1) this.#put(editor, all[(all.indexOf(this.#groupOf(editor)) + 1) % all.length]);
  }

  /** 分割をやめて、1 つのグループにまとめる */
  joinEditors() {
    const list = this.editors;
    const all = this.#leaves();
    if (all.length < 2) return;
    const [first] = all;
    for (const g of all.slice(1)) this.#observer.unobserve(g.body);
    Object.assign(first, { tabs: list, on: this.active, grow: 1 });
    this.#split = this.#group = first;
    this.#build();
    this.activate(this.active);
  }

  /** 分け方とタブの並びを、保存できる形で */
  arrangement(node = this.#split) {
    if (node.children) return { dir: node.dir, grow: node.grow, children: node.children.map((c) => this.arrangement(c)) };
    return { grow: node.grow, tabs: node.tabs.map((e) => e.id), on: node.on?.id ?? null };
  }

  /** arrangement() の形に戻す。開いていないものしかないグループは作らない */
  arrange(saved) {
    if (!saved) return;
    const rest = new Set(this.editors);
    const old = this.#leaves();
    const make = (n) => {
      const grow = n.grow > 0 ? n.grow : 1;
      if (Array.isArray(n.children)) {
        const children = n.children.map(make).filter(Boolean);
        return children.length > 1 ? { dir: n.dir === 'col' ? 'col' : 'row', grow, children } : children[0] && Object.assign(children[0], { grow });
      }
      const g = this.#leaf(grow);
      g.tabs = (n.tabs ?? []).map((p) => [...rest].find((e) => e.id === p)).filter(Boolean);
      for (const e of g.tabs) rest.delete(e);
      g.on = g.tabs.find((e) => e.id === n.on) ?? g.tabs[0];
      return g.tabs.length ? g : null;
    };
    const tree = make(saved);
    if (!tree) return;
    for (const g of old) this.#observer.unobserve(g.body);
    this.#split = tree;
    this.#leaves()[0].tabs.push(...rest);
    this.#group = this.#groupOf(this.active) ?? this.#leaves()[0];
    this.#build();
    this.activate(this.active ?? this.#group.on);
  }

  // ---------------------------------------------------------------- エディタのタブのドラッグ

  #acceptTabs() {
    const area = this.editorArea;
    // 中のエディタ（CodeMirror）が文字のドロップとして受け取らないように、先に受ける
    area.addEventListener('dragover', (e) => {
      if (!this.#tab) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      this.#hint(this.#target(e.clientX, e.clientY));
    }, true);
    area.addEventListener('dragleave', (e) => { if (this.#tab && !area.contains(e.relatedTarget)) this.#hint(null); });
    area.addEventListener('drop', (e) => {
      if (!this.#tab) return;
      e.preventDefault();
      e.stopPropagation();
      const editor = this.#tab;
      const t = this.#target(e.clientX, e.clientY);
      this.#endTab();
      // ドラッグのあいだに閉じられていることがある
      if (!t || !this.#groupOf(editor)) return;
      if (t.side) this.splitEditor(t.side, editor, t.group); else this.#put(editor, t.group, t.before);
    }, true);
  }

  /** 落とす場所。{ group, before }（タブの並びの中）か { group, side }（分割）。rect は目印の位置 */
  #target(x, y) {
    const inside = (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    const group = this.#leaves().find((g) => inside(g.element.getBoundingClientRect()));
    if (!group) return null;
    const own = this.#groupOf(this.#tab) === group;
    const body = group.body.getBoundingClientRect();
    if (y < body.top) {
      const tabs = [...group.strip.children];
      const i = tabs.findIndex((t) => { const r = t.getBoundingClientRect(); return x < r.left + r.width / 2; });
      const strip = group.strip.getBoundingClientRect();
      const at = i >= 0 ? tabs[i].getBoundingClientRect().left : tabs.length ? tabs[tabs.length - 1].getBoundingClientRect().right : strip.left;
      const left = Math.max(strip.left, Math.min(strip.right - 2, at - 1));
      return { group, before: i < 0 ? null : group.tabs[i], rect: { left, top: strip.top, width: 2, height: strip.height } };
    }
    // 端から 4 分の 1 までに落とすと分割
    const near = [['left', (x - body.left) / body.width], ['right', (body.right - x) / body.width], ['top', (y - body.top) / body.height], ['bottom', (body.bottom - y) / body.height]].sort((a, b) => a[1] - b[1])[0];
    if (near[1] < 0.25 && !(own && group.tabs.length < 2)) {
      const [side] = near;
      const [w, t] = [body.width / 2, body.height / 2];
      const rect = { left: body.left + (side === 'right' ? w : 0), top: body.top + (side === 'bottom' ? t : 0), width: SIDES[side][0] === 'row' ? w : body.width, height: SIDES[side][0] === 'col' ? t : body.height };
      return { group, side, rect };
    }
    return own ? null : { group, before: null, rect: body };
  }

  #hint(target) {
    this.dropHint.hidden = !target;
    if (!target) return;
    const area = this.editorArea.getBoundingClientRect();
    const { left, top, width, height } = target.rect;
    Object.assign(this.dropHint.style, { left: `${left - area.left}px`, top: `${top - area.top}px`, width: `${width}px`, height: `${height}px` });
    this.dropHint.classList.toggle('line', width === 2);
  }

  #endTab() {
    if (!this.#tab) return;
    this.#tab = null;
    this.root.classList.remove('dragging-tab');
    this.#hint(null);
    this.renderEditors();
  }

  // ---------------------------------------------------------------- エディタのタブの表示

  renderEditors() {
    // タブを作り直すと、ドラッグが途切れる
    if (this.#tab) return;
    const leaves = this.#leaves();
    for (const g of leaves) this.#renderGroup(g, leaves.length > 1);
    const editors = this.editors;
    for (const ed of editors) {
      if (ed.element.parentNode !== this.editorBody) this.editorBody.append(ed.element);
      ed.element.hidden = !leaves.some((g) => g.on === ed);
    }
    for (const c of [...this.editorBody.children]) if (!editors.some((e) => e.element === c)) c.remove();
    this.#place();
  }

  #renderGroup(g, many) {
    g.strip.replaceChildren(...g.tabs.map((ed) => {
      const t = h('div.tab', { role: 'tab', 'aria-selected': String(ed === g.on), title: ed.tooltip ?? ed.path ?? ed.title, 'data-editor': ed.id, draggable: 'true' },
        icon(ed.icon, ed.marker ? 'mark-' + ed.marker : ''), h('span', {}, (ed.dirty ? '*' : '') + ed.title),
        h('button.x', { 'aria-label': `${ed.title}を閉じる`, onclick: (e) => { e.stopPropagation(); this.requestClose(ed); } }, icon('close')));
      t.addEventListener('click', () => this.activate(ed));
      t.addEventListener('dblclick', () => this.toggleMaximizeEditor());
      t.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); this.requestClose(ed); } });
      t.addEventListener('dragstart', (e) => {
        this.#tab = ed;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData(TAB, ed.id);
        setTimeout(() => { if (this.#tab) this.root.classList.add('dragging-tab'); }, 0);
      });
      t.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const i = g.tabs.indexOf(ed);
        const all = (list) => async () => { for (const x of list) if (await this.requestClose(x) === false) return; };
        showMenu([{ label: '閉じる(C)', key: 'Alt+W', run: all([ed]) }, { label: '他を閉じる(O)', run: all(g.tabs.filter((x) => x !== ed)) },
          { label: '左側のタブを閉じる', enabled: i > 0, run: all(g.tabs.slice(0, i)) }, { label: '右側のタブを閉じる', enabled: i < g.tabs.length - 1, run: all(g.tabs.slice(i + 1)) }, '-', { label: 'すべて閉じる(A)', run: all([...g.tabs]) }, '-',
          { label: '右に分割', icon: 'splitRight', enabled: g.tabs.length > 1, run: () => this.splitEditor('right', ed) }, { label: '下に分割', icon: 'splitDown', enabled: g.tabs.length > 1, run: () => this.splitEditor('bottom', ed) },
          { label: '次のグループへ移動', enabled: many, run: () => this.moveToNextGroup(ed) }, { label: '分割をやめる', enabled: many, run: () => this.joinEditors() }], e.clientX, e.clientY);
      });
      return t;
    }));
    g.strip.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    g.element.classList.toggle('empty', !g.tabs.length);
    g.element.classList.toggle('current', g === this.#group);
    g.tools.replaceChildren(...(g === this.#group ? [this.editorTools] : []),
      ...(g.tabs.length > 1 ? [h('button.tool', { title: '右に分割（Ctrl+\\）', onclick: () => this.splitEditor('right', g.on) }, icon('splitRight'))] : []));
  }

  toggleMaximizeEditor() {
    const on = this.maximized !== 'editors';
    this.maximized = on ? 'editors' : null;
    this.#render();
  }

  /** app.js が、保存の確認つきのものに差し替える */
  requestClose = async (ed) => { this.removeEditor(ed); return true; };
}

export const workbench = new Workbench();

// ------------------------------------------------------------------ 木（エクスプローラー・サーバー・変数などで共用）

/**
 * node: { id, label, icon, extra, marker, children: 配列 | () => 配列 | Promise, open, data }
 */
export class Tree {
  selected = null;
  constructor({ onopen, onmenu, onselect, expanded = new Set(), label }) {
    this.expanded = expanded;
    this.onopen = onopen;
    this.onmenu = onmenu;
    this.onselect = onselect;
    this.element = h('div.tree', { tabindex: '0', role: 'tree', 'aria-label': label });
    this.nodes = [];
    this.rows = [];
    this.element.addEventListener('keydown', (e) => this.#key(e));
    this.element.addEventListener('contextmenu', (e) => {
      if (e.target === this.element) { e.preventDefault(); this.select(null); this.onmenu?.(null, e.clientX, e.clientY); }
    });
  }

  set(nodes) { this.nodes = nodes; this.render(); }

  render() {
    this.rows = [];
    const out = [];
    const walk = (list, depth) => {
      for (const n of list) {
        const has = Boolean(n.children);
        const open = has && this.expanded.has(n.id);
        const row = h('div.row', { role: 'treeitem', 'aria-expanded': has ? String(open) : null, 'aria-selected': String(this.selected?.id === n.id), 'data-node': n.id, title: n.title, style: { paddingLeft: depth * 16 + 4 + 'px' } },
          h('span.twist', { class: has ? open ? 'open' : 'closed' : '' }), icon(n.icon, n.marker ? 'mark-' + n.marker : ''), h('span.name', { class: n.class ?? '' }, n.label), n.extra && h('span.extra', {}, n.extra));
        if (this.selected?.id === n.id) this.selected = n;
        row.firstChild.addEventListener('click', (e) => { e.stopPropagation(); if (has) this.toggle(n); });
        row.addEventListener('click', () => { this.select(n); if (n.single) this.onopen?.(n); });
        row.addEventListener('dblclick', () => (n.openable ? this.onopen?.(n) : has ? this.toggle(n) : this.onopen?.(n)));
        row.addEventListener('contextmenu', (e) => { e.preventDefault(); this.select(n); this.onmenu?.(n, e.clientX, e.clientY); });
        this.rows.push({ n, row, depth });
        out.push(row);
        if (open) {
          let c = typeof n.children === 'function' ? n.children() : n.children;
          if (c instanceof Promise) {
            const job = (n.pending = c);
            job.then((r) => { if (n.pending === job) { n.children = r; this.render(); } }, (e) => { n.children = [{ id: n.id + '/!', label: String(e.message ?? e), icon: 'error' }]; this.render(); });
            n.children = c = [{ id: n.id + '/…', label: '読み込み中…', icon: 'info' }];
          } else n.children = c;
          walk(c, depth + 1);
        }
      }
    };
    walk(this.nodes, 0);
    const top = this.element.scrollTop;
    this.element.replaceChildren(...out);
    this.element.scrollTop = top;
  }

  toggle(n, open = !this.expanded.has(n.id)) {
    if (open) this.expanded.add(n.id); else this.expanded.delete(n.id);
    this.render();
    this.ontoggle?.();
  }

  select(n) {
    this.selected = n;
    for (const r of this.rows) {
      r.row.setAttribute('aria-selected', String(r.n.id === n?.id));
      if (r.n.id === n?.id) r.row.scrollIntoView({ block: 'nearest' });
    }
    this.onselect?.(n);
  }

  #key(e) {
    const i = this.rows.findIndex((r) => r.n.id === this.selected?.id);
    const cur = this.rows[i];
    if (e.key === 'ArrowDown') this.select((this.rows[i + 1] ?? cur ?? this.rows[0])?.n);
    else if (e.key === 'ArrowUp') this.select((this.rows[i - 1] ?? cur)?.n);
    else if (!cur) return;
    else if (e.key === 'ArrowRight') { if (cur.n.children && !this.expanded.has(cur.n.id)) this.toggle(cur.n, true); else if (cur.n.children) this.select((this.rows[i + 1] ?? cur).n); }
    else if (e.key === 'ArrowLeft') {
      if (this.expanded.has(cur.n.id) && cur.n.children) this.toggle(cur.n, false);
      else { const p = this.rows.slice(0, i).reverse().find((r) => r.depth < cur.depth); if (p) this.select(p.n); }
    } else if (e.key === 'Enter') { if (e.altKey || e.ctrlKey) return; this.onopen?.(cur.n); }
    else return;
    e.preventDefault();
  }
}
