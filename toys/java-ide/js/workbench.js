// 画面の骨組み（ワークベンチ）。左・下・右のビューの置き場所と、真ん中のエディタ領域。
// ビューのタブはドラッグで別の場所へ動かせる。閉じたビューは「ウィンドウ → ビューの表示」で開き直せる。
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

class Workbench extends EventTarget {
  /** 番号 → { id, title, icon, element, tools(): [要素], shown() } */
  views = new Map();
  editors = [];
  active = null;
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
    this.editorTabs = h('div.tabs', { role: 'tablist' });
    this.editorTools = h('div.tools');
    this.editorBody = h('div.body');
    this.editorArea = h('section.stack.editors', {}, h('header', {}, this.editorTabs, this.editorTools), this.editorBody);
    this.center = h('div.center', {}, this.editorArea, (this.splitBottom = splitter('row', (d) => this.#resize('h', -d), () => this.#save())), this.zones.bottom.element);
    root.append(this.zones.left.element, (this.splitLeft = splitter('col', (d) => this.#resize(0, d), () => this.#save())), this.center,
      (this.splitRight = splitter('col', (d) => this.#resize(1, -d), () => this.#save())), this.zones.right.element);
    this.setPerspective(prefs.get('perspective') in LAYOUTS ? prefs.get('perspective') : 'java');
    window.addEventListener('dragend', () => this.#endDrag());
  }

  #endDrag() {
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
          e.dataTransfer.setData('text/plain', v.title);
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
    if (!now) this.editors.push(editor);
    this.activate(now ?? editor);
    return now ?? editor;
  }

  activate(editor, record = true) {
    if (this.active && this.active !== editor && record) { this.#history.push(this.active.id); this.#future = []; }
    this.active = editor;
    if (this.maximized && this.maximized !== 'editors') { this.maximized = null; this.#render(); }
    this.renderEditors();
    editor?.shown?.();
    editor?.focus?.();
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
  }

  removeEditor(editor) {
    const i = this.editors.indexOf(editor);
    if (i < 0) return;
    this.editors.splice(i, 1);
    editor.closed?.();
    if (this.active === editor) {
      const last = [...this.#history].reverse().map((id) => this.editors.find((e) => e.id === id)).find(Boolean);
      this.active = last ?? this.editors[Math.min(i, this.editors.length - 1)] ?? null;
    }
    this.renderEditors();
    this.active?.shown?.();
    this.active?.focus?.();
    this.#remember();
    this.dispatchEvent(new Event('editor'));
  }

  renderEditors() {
    this.editorTabs.replaceChildren(...this.editors.map((ed) => {
      const t = h('div.tab', { role: 'tab', 'aria-selected': String(ed === this.active), title: ed.tooltip ?? ed.path ?? ed.title, 'data-editor': ed.id },
        icon(ed.icon, ed.marker ? 'mark-' + ed.marker : ''), h('span', {}, (ed.dirty ? '*' : '') + ed.title),
        h('button.x', { 'aria-label': `${ed.title}を閉じる`, onclick: (e) => { e.stopPropagation(); this.requestClose(ed); } }, icon('close')));
      t.addEventListener('click', () => this.activate(ed));
      t.addEventListener('dblclick', () => this.toggleMaximizeEditor());
      t.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); this.requestClose(ed); } });
      t.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const i = this.editors.indexOf(ed);
        const all = (list) => async () => { for (const x of list) if (await this.requestClose(x) === false) return; };
        showMenu([{ label: '閉じる(C)', key: 'Alt+W', run: all([ed]) }, { label: '他を閉じる(O)', run: all(this.editors.filter((x) => x !== ed)) },
          { label: '左側のタブを閉じる', enabled: i > 0, run: all(this.editors.slice(0, i)) }, { label: '右側のタブを閉じる', enabled: i < this.editors.length - 1, run: all(this.editors.slice(i + 1)) }, '-', { label: 'すべて閉じる(A)', run: all([...this.editors]) }], e.clientX, e.clientY);
      });
      return t;
    }));
    this.editorTabs.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const el = this.active?.element;
    // iframe は DOM から外すと読み込み直しになるので、隠すだけにする
    for (const ed of this.editors) {
      if (ed.element.parentNode !== this.editorBody) this.editorBody.append(ed.element);
      ed.element.hidden = ed.element !== el;
    }
    for (const c of [...this.editorBody.children]) if (!this.editors.some((e) => e.element === c)) c.remove();
    this.editorArea.classList.toggle('empty', !this.active);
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
