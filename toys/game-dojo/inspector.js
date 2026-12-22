// インスペクター: 選んでいるオブジェクト（またはプレハブ）の値を見る・変える。
// 値の書きかえは「パス」（project.js）で handlers.onEdit(path, 値の文字列, final) に渡す。
// final が false の間はドラッグ中や入力中（元に戻す の区切りは final で付ける）。
// 同じオブジェクトで形が変わらないあいだは、作り直さずに値だけ書きかえる（入力中の欄はさわらない）
import { COMPONENTS, fmt, getPath, pathFor, pathText, tilesetSize } from './project.js';
import { hex, WIDTH, HEIGHT } from './runtime.js';
import { ANCHOR_NAMES } from './tree.js';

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
const toColor = (n) => hex(Number(n) | 0);
const fromColor = (s) => String(Number.parseInt(s.slice(1), 16));

// メニューをボタンの下に出す（画面からはみ出すなら左や上にずらす）。開いたあとに画面がスクロールしたら閉じる
// anchor: ボタン（その下に出す）か、{ x, y }（その点に出す。右クリックのメニュー）
export function placeMenu(menu, anchor) {
  menu.hidden = false;
  const point = !anchor.getBoundingClientRect;
  const b = point ? { left: anchor.x, top: anchor.y + 4, bottom: anchor.y - 4 } : anchor.getBoundingClientRect();
  const m = menu.getBoundingClientRect();
  let left = b.left;
  let top = b.bottom + 4;
  if (left + m.width > innerWidth - 8) left = Math.max(8, innerWidth - 8 - m.width);
  if (top + m.height > innerHeight - 8) top = Math.max(8, b.top - 4 - m.height);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  const opened = performance.now();
  const close = (e) => {
    // メニューの中のスクロールと、開いた直後のスクロール（右クリックした所を見えるようにする動きなど）では閉じない
    if (e.type === 'scroll' && (menu.contains(e.target) || performance.now() - opened < 200)) return;
    menu.hidden = true;
    removeEventListener('scroll', close, true);
    removeEventListener('resize', close);
  };
  addEventListener('scroll', close, true);
  addEventListener('resize', close);
}

const ICON = { tf: '✥', shape: '■', spr: '▧', fb: '▶', tm: '▦', label: 'T', button: '▣', bar: '▬', col: '▢', rb: '⬇', mesh: '◆', light: '☀', cam: '🎥', au: '♪', ps: '⚑', script: '{}' };
// 3D のプロジェクトで、3D の Transform（x・y・z）を出すか。Shape・Label だけのもの（画面に重ねる 2D）はピクセルの Transform
const MIXED = '—'; // 複数選んで値がちがう所
const transform3d = ({ obj, dim }) => dim === 3 && !((obj.shape || obj.label || obj.spr || obj.bar) && !obj.mesh && !obj.light && !obj.cam);
const SCREEN_NOTE = '画面に固定: カメラが動いても画面の同じ所にかく（スコアなど）';

export class Inspector {
  constructor(root, handlers) {
    this.root = root;
    this.h = handlers;
    this.sig = '';
    this.inputs = []; // { input, get: () => 表示する値, kind, path }
    this.query = ''; // 検索欄の文字（作り直しても残す）
    // Ctrl + F（インスペクターの中で）: 項目の検索へ
    root.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && this.searchInput?.isConnected) { e.preventDefault(); e.stopPropagation(); this.focusSearch(); }
    });
  }

  // target: null | { mode: 'object' | 'prefab' | 'runtime', obj, meta, scriptNames, readOnlyNote }
  show(target, message) {
    const sig = target ? this.signature(target) : `none:${message ?? ''}`;
    if (sig === this.sig) { this.target = target; this.refresh(); return; }
    this.sig = sig;
    this.target = target;
    this.inputs = [];
    if (!target) {
      this.root.replaceChildren(el('p', { class: 'empty' }, message ?? 'ヒエラルキーかシーンでオブジェクトを選ぶと、ここに中身が出ます。'));
      return;
    }
    this.root.replaceChildren(this.searchBar(), ...this.build(target));
    this.refresh();
    this.applySearch();
  }

  // ---- 検索（項目の名前・コンポーネントの名前でしぼる）----
  searchBar() {
    const input = el('input', { type: 'search', class: 'insp-search', placeholder: '項目を検索（例: color, size, 当たり）', spellcheck: 'false', 'aria-label': 'インスペクターの項目を検索', value: this.query });
    input.addEventListener('input', () => { this.query = input.value; this.applySearch(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; this.query = ''; this.applySearch(); }
    });
    this.searchInput = input;
    this.noHit = el('p', { class: 'note insp-nohit', hidden: true });
    return el('div', { class: 'insp-search-box' }, input, this.noHit);
  }
  focusSearch() { this.searchInput?.focus(); this.searchInput?.select(); }
  applySearch() {
    const q = this.query.trim().toLowerCase();
    let hits = 0;
    for (const sec of this.root.querySelectorAll('section.comp')) {
      const title = sec.querySelector('.ctitle')?.textContent.toLowerCase() ?? '';
      const all = !q || title.includes(q);
      let any = all;
      const kids = [...sec.querySelector('.rows').children];
      let last = false; // 名前の空の行（Region の W・H など）は、上の行といっしょに出す
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i];
        if (k.classList.contains('field-label')) {
          const t = k.textContent.trim().toLowerCase();
          const on = all || (t ? t.includes(q) : last);
          last = on;
          k.hidden = !on;
          if (kids[i + 1] && !kids[i + 1].classList.contains('field-label')) { kids[i + 1].hidden = !on; i++; }
          if (on) any = true;
        } else k.hidden = !all;
      }
      sec.hidden = !any;
      if (any && q) hits++;
    }
    for (const x of this.root.querySelectorAll('.actions, .keep')) x.hidden = !!q;
    if (this.noHit) {
      this.noHit.hidden = !q || hits > 0;
      this.noHit.textContent = `「${this.query.trim()}」に合う項目はありません（Esc で消す）`;
    }
  }

  // ---- 複数選んでいるとき ----
  objs() { return [this.target.obj, ...(this.target.others ?? [])]; }
  multi() { return !!this.target?.others?.length; }
  // 全部が持っているコンポーネントか
  has(key) { return this.objs().every((o) => o[key]); }
  // そのパスの値が、選んだものでちがうか
  isMixed(path) {
    if (!this.multi() || !path) return false;
    const o0 = this.target.obj;
    const def = path.startsWith('B.') ? this.fieldDef(o0, path) : undefined;
    const first = pathText(o0, path, def);
    return this.target.others.some((o) => {
      const p = pathFor(o0, o, path.split('@')[0]);
      return p !== null && pathText(o, p + (path.includes('@') ? '@' + path.split('@')[1] : ''), def) !== first;
    });
  }
  fieldDef(o, path) {
    const [, i, ...rest] = path.split('@')[0].split('.');
    const s = o.scripts[+i];
    return (this.target.meta?.[s?.name] ?? []).find((f) => f.name === rest.join('.'))?.def;
  }

  signature(target) {
    const { mode, obj, meta } = target;
    const keep = target.keep ? `k:${!!target.keep.obj}:${target.keep.why ?? ''}:${!!target.keep.done}` : '';
    const parts = [mode, obj.id, keep, transform3d(target) ? '3d' : '2d', ...Object.keys(COMPONENTS).filter((k) => obj[k]), ...obj.scripts.map((s) => s.name), `p:${target.parentName ?? ''}:${target.kids ?? 0}`];
    for (const s of obj.scripts) parts.push(JSON.stringify(meta[s.name] ?? Object.keys(s.fields)));
    for (const o of target.others ?? []) parts.push(`o${o.id}`, ...Object.keys(COMPONENTS).filter((k) => o[k]), ...o.scripts.map((s) => s.name), o.au?.spatial ? 's' : '');
    // 選べるもの（レイヤー・追いかける相手の名前）が変わったら作り直す
    if (obj.ps) parts.push(obj.name);
    if (obj.col) parts.push(JSON.stringify(target.layers ?? []));
    if (obj.cam) parts.push(JSON.stringify(target.objectNames ?? []), obj.cam.ortho ? 'ortho' : '');
    if (obj.spr) parts.push(obj.spr.image, JSON.stringify((target.images ?? []).map((im) => [im.name, im.uid])), obj.fb ? 'fb' : '');
    if (obj.au) parts.push(obj.au.clip, obj.au.spatial ? 's' : '', JSON.stringify((target.sounds ?? []).map((a) => [a.name, a.dur])));
    if (obj.fb) parts.push(obj.fb.anim, JSON.stringify((target.anims ?? []).map((a) => [a.name, a.frames.length])));
    if (obj.tm) {
      const tp = this.h.getTilePaint?.() ?? {};
      parts.push(obj.tm.image, obj.tm.tw, obj.tm.th, JSON.stringify((target.images ?? []).map((im) => [im.name, im.uid])), JSON.stringify(target.layers ?? []), tp.tool, tp.tile);
    }
    return parts.join('|');
  }

  // 値だけ書きかえる
  refresh() {
    for (const it of this.inputs) {
      if (it.update) { it.update(); continue; }
      if (document.activeElement === it.input) continue;
      const mixed = this.isMixed(it.path);
      it.input.classList.toggle('mixed', mixed);
      if (it.input.tagName !== 'SELECT' && it.kind !== 'check' && it.input.type !== 'color') it.input.placeholder = mixed ? MIXED : '';
      it.input.title = mixed ? '選んだものの値がちがいます（変えると全部そろいます）' : it.input.dataset.title ?? '';
      const v = it.get();
      if (it.kind === 'check') {
        it.input.indeterminate = mixed;
        it.input.checked = !mixed && (v === true || v === '1' || v === 'true');
      } else if (mixed && it.input.tagName === 'SELECT') {
        let m = it.input.querySelector('option.mixed');
        if (!m) { m = el('option', { value: '\u0000', class: 'mixed', hidden: true }, MIXED); it.input.prepend(m); }
        it.input.value = '\u0000';
      } else if (mixed && it.input.type !== 'color') it.input.value = '';
      else if (it.input.value !== v) it.input.value = v;
    }
  }

  edit(path, value, final) { this.h.onEdit(path, value, final); }

  // ---- 欄 ----
  value(path) { return getPath(this.target.obj, path); }

  number(path, { step = 1, int = false, get } = {}) {
    const input = el('input', { type: 'number', step, inputmode: 'decimal' });
    const read = get ?? (() => fmt(this.value(path)));
    input.addEventListener('input', () => { if (input.value !== '' && !Number.isNaN(+input.value)) this.edit(path, int ? String(Math.trunc(+input.value)) : input.value, false); });
    input.addEventListener('change', () => { if (input.value === '' && this.isMixed(path)) return; this.edit(path, input.value === '' ? '0' : input.value, true); });
    this.inputs.push({ input, get: read, path });
    return input;
  }
  text(path, { multiline = false, get } = {}) {
    const input = multiline ? el('textarea', { rows: 2 }) : el('input', { type: 'text' });
    input.addEventListener('input', () => this.edit(path, input.value, false));
    input.addEventListener('change', () => this.edit(path, input.value, true));
    this.inputs.push({ input, get: get ?? (() => String(this.value(path) ?? '')), path });
    return input;
  }
  check(path, { get } = {}) {
    const input = el('input', { type: 'checkbox' });
    input.addEventListener('change', () => this.edit(path, input.checked ? '1' : '0', true));
    this.inputs.push({ input, kind: 'check', get: get ?? (() => this.value(path)), path });
    return input;
  }
  color(path, { get } = {}) {
    const input = el('input', { type: 'color' });
    input.addEventListener('input', () => this.edit(path, fromColor(input.value), false));
    input.addEventListener('change', () => this.edit(path, fromColor(input.value), true));
    this.inputs.push({ input, get: () => toColor(get ? get() : this.value(path)), path });
    return input;
  }
  select(path, options, { get } = {}) {
    const input = el('select', {}, options.map(([v, label]) => el('option', { value: v }, label)));
    input.addEventListener('change', () => { if (input.value !== '\u0000') this.edit(path, input.value, true); });
    this.inputs.push({ input, get: get ?? (() => String(this.value(path))), path });
    return input;
  }

  // ラベルを左右にドラッグすると数が変わる
  label(text, input, step = 1) {
    const l = el('span', { class: 'field-label', title: text }, text);
    if (input?.type === 'number') {
      l.classList.add('scrub');
      l.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try { l.setPointerCapture(e.pointerId); } catch { /* 無視 */ }
        const x0 = e.clientX, v0 = +input.value || 0;
        let moved = false;
        const mv = (ev) => {
          const dx = ev.clientX - x0;
          if (Math.abs(dx) > 1) moved = true;
          const v = v0 + Math.round(dx / 2) * step * (ev.shiftKey ? 10 : 1);
          input.value = fmt(v);
          input.dispatchEvent(new Event('input'));
        };
        const upf = () => {
          l.removeEventListener('pointermove', mv);
          l.removeEventListener('pointerup', upf);
          if (moved) input.dispatchEvent(new Event('change'));
          else input.focus();
        };
        l.addEventListener('pointermove', mv);
        l.addEventListener('pointerup', upf);
      });
    }
    return l;
  }
  row(text, input, step) { return [this.label(text, input, step), input]; }
  // アンカー（3 × 3 の点）と、画面に合わせて伸ばす（横・縦）
  anchor() {
    const get = () => ({ a: +(this.value('tf.anchor') ?? 0) || 0, s: +(this.value('tf.stretch') ?? 0) || 0 });
    const set = (a, s) => this.h.onAnchor?.(a, s);
    const cells = ANCHOR_NAMES.map((name, i) => el('button', { type: 'button', class: 'acell', title: `画面の${name}から測る`, 'aria-label': `アンカー: ${name}`,
      onclick: () => set(i, get().s) }, el('i')));
    const grid = el('div', { class: 'anchor-grid', role: 'group', 'aria-label': 'アンカー' }, cells);
    const sx = el('input', { type: 'checkbox', class: 'stretch-x' }), sy = el('input', { type: 'checkbox', class: 'stretch-y' });
    sx.addEventListener('change', () => { const v = get(); set(v.a, (v.s & ~1) | (sx.checked ? 1 : 0)); });
    sy.addEventListener('change', () => { const v = get(); set(v.a, (v.s & ~2) | (sy.checked ? 2 : 0)); });
    const note = el('p', { class: 'note anchor-note' });
    const update = () => {
      const { a, s } = get();
      cells.forEach((c, i) => {
        const col = i % 3, row = Math.floor(i / 3);
        // 伸ばす向きは真ん中で測るので、その列（行）は全部光らせる
        const on = (s & 1 ? col === 1 : col === a % 3) && (s & 2 ? row === 1 : row === Math.floor(a / 3));
        c.classList.toggle('on', on);
        c.setAttribute('aria-pressed', String(i === a));
      });
      grid.classList.toggle('sx', !!(s & 1)); grid.classList.toggle('sy', !!(s & 2));
      sx.checked = !!(s & 1); sy.checked = !!(s & 2);
      const where = s & 1 && s & 2 ? '真ん中' : s & 1 ? ['上', '真ん中', '下'][Math.floor(a / 3)] + 'の真ん中' : s & 2 ? ['左', '真ん中', '右'][a % 3] + 'の真ん中' : ANCHOR_NAMES[a];
      note.textContent = (a || s ? `Position は画面の${where}からの位置です。画面の大きさを変えてもついて動きます。` : 'Position は画面の左上からの位置です（今までどおり）。') +
        (s ? `伸ばす向きの Size（Shape・Sprite・Bar）は「画面の${s & 1 && s & 2 ? '幅・高さ' : s & 1 ? '幅' : '高さ'} + Size」（-20 なら左右・上下に 10 ずつあける）。` : '') +
        '切りかえても、いまの見た目の位置と大きさはそのまま';
    };
    this.inputs.push({ input: grid, update });
    return [this.label('Anchor', null), el('div', { class: 'anchor-box' }, grid,
      el('div', { class: 'stretch' }, el('label', {}, sx, ' 横に伸ばす'), el('label', {}, sy, ' 縦に伸ばす'))), note];
  }
  pair(text, a, b, la = 'X', lb = 'Y', step = 1) {
    return [this.label(text, a, step), el('div', { class: 'pair' }, this.label(la, a, step), a, this.label(lb, b, step), b)];
  }
  // x・y・z（色つきの名前）
  triple(text, inputs, step = 1) {
    const parts = inputs.flatMap((input, i) => {
      const l = this.label('XYZ'[i], input, step);
      l.classList.add('xyz'[i]);
      return [l, input];
    });
    return [this.label(text, inputs[0], step), el('div', { class: 'pair three' }, parts)];
  }

  comp(key, title, rows, { removable = true, extra, script = false, index } = {}) {
    const head = el('header', {},
      el('span', { class: 'cicon' }, ICON[script ? 'script' : key]),
      el('span', { class: 'ctitle' + (script ? ' script' : '') }, title),
      extra ?? null,
      removable ? el('button', { type: 'button', class: 'icon', title: 'このコンポーネントを外す', onclick: () => (script ? this.h.onRemoveScript(index) : this.h.onRemoveComponent(key)) }, '×') : null);
    return el('section', { class: 'comp' }, head, el('div', { class: 'rows' }, rows));
  }

  // ---- 組み立て ----
  build(target) {
    const { mode, obj, meta } = target;
    const out = [];
    // タグ（, でいくつも。. で階層）。プロジェクトで使っているタグを候補に出す
    const tagInput = Object.assign(this.text('tag'), { placeholder: 'なし（例: Player / Enemy,Boss）',
      title: 'タグ。いくつも付けるときは , でつなぐ（Enemy,Boss）。Enemy.Flying のように . で階層にすると、HasTag("Enemy") にも当たる' });
    tagInput.setAttribute('list', 'tag-suggest');
    const n = this.objs().length;
    const kindText = n > 1 ? `${n} 個のオブジェクト（全部にあるものだけ出します。値がちがう所は ${MIXED}。変えると全部そろいます）`
      : mode === 'prefab' ? 'プレハブ（Instantiate で作る元）' : mode === 'runtime' ? `再生中のオブジェクト（id ${obj.id}）` : 'シーンのオブジェクト';
    out.push(el('div', { class: 'top' },
      el('div', { class: 'kind' + (mode === 'runtime' ? ' runtime' : '') }, kindText),
      this.check('active'),
      this.text('name'),
      el('span', { class: 'field-label' }, 'Tag'),
      tagInput,
      el('datalist', { id: 'tag-suggest' }, (target.tags ?? []).map((t) => el('option', { value: t })))));
    if (mode === 'runtime' && target.keep) {
      const k = target.keep;
      out.push(el('div', { class: 'keep' },
        el('button', { type: 'button', class: 'mini keep-btn', disabled: !k.obj, onclick: () => this.h.onKeep?.(),
          title: 'いまの値（Transform・コンポーネント・スクリプトのフィールド）をシーンのオブジェクトに書き戻す。停止したあと Ctrl + Z で取り消せます' },
          k.done ? 'もう一度シーンに残す（K）' : '変更をシーンに残す（K）'),
        el('span', { class: 'note' }, k.obj ? (k.done ? '残しました。停止してもこの値はシーンに残ります' : '停止すると元に戻ります。残したい値はこのボタンで') : k.why)));
    }

    // 親がいるとき: Transform は親から見た値
    const parentNote = () => (target.parentName
      ? el('p', { class: 'note parent' }, `親「${target.parentName}」から見た値です（親といっしょに動く・回る・伸びる）。見た目の位置はスクリプトの WorldPosition（C++ は world_position()）`)
      : null);
    if (target.kids) out.push(el('p', { class: 'note' }, `子が ${target.kids} 個入っています。Instantiate すると子もいっしょに作られます（子を変えるときは、シーンに置いて直してからプレハブにし直す）`));
    const pair = (text, px, py, step = 1, la, lb) => this.pair(text, this.number(px, { step }), this.number(py, { step }), la, lb, step);
    if (transform3d(target)) {
      const three = (text, paths, step) => this.triple(text, paths.map((p) => this.number(p, { step })), step);
      out.push(this.comp('tf', 'Transform', [
        parentNote(),
        ...three('Position', ['tf.x', 'tf.y', 'tf.z'], 0.1),
        ...three('Rotation', ['tf.rx', 'tf.ry', 'tf.rot'], 1),
        ...three('Scale', ['tf.sx', 'tf.sy', 'tf.sz'], 0.1),
        el('p', { class: 'note' }, '3D: 右が +X、上が +Y、奥が +Z。回転は度（Z → X → Y の順にまわす）。形の大きさは 1 × Scale'),
      ], { removable: false }));
    } else {
      out.push(this.comp('tf', 'Transform', [
        parentNote(),
        ...pair('Position', 'tf.x', 'tf.y'),
        ...this.row('Rotation', this.number('tf.rot'), 1),
        ...pair('Scale', 'tf.sx', 'tf.sy', 0.1),
        ...(target.parentName || this.objs().some((o) => o.parent) ? [] : this.anchor()),
        el('p', { class: 'note' }, target.dim === 3
          ? `画面に重ねる 2D（ピクセル）。右が +X、下が +Y（Anchor が左上なら、画面の左上が (0, 0)）。画面は ${WIDTH} × ${HEIGHT}。「# 2D（画面）」タブで動かせます`
          : `右が +X、下が +Y（Anchor が左上なら、画面の左上が (0, 0)）。画面は ${WIDTH} × ${HEIGHT}`),
      ], { removable: false }));
    }

    if (this.has('shape')) {
      out.push(this.comp('shape', 'Shape（形）', [
        ...this.row('Kind', this.select('shape.kind', [['0', '四角'], ['1', '円']])),
        ...pair('Size', 'shape.w', 'shape.h', 1, 'W', 'H'),
        ...this.row('Color', this.color('shape.color')),
        ...this.row('Order', this.number('shape.order', { int: true })),
        ...(target.dim === 3 ? [] : this.row('画面に固定', this.check('shape.screen'))),
        el('p', { class: 'note' }, 'Order が大きいほど手前にかきます' + (target.dim === 3 ? '' : `。${SCREEN_NOTE}`) + (obj.button ? '。Button が付いているので、色は Button の色になります' : '')),
      ]));
    }
    if (this.has('spr')) out.push(this.spriteComp(target));
    if (this.has('fb')) out.push(this.flipbookComp(target));
    if (this.has('tm')) out.push(this.tilemapComp(target));
    if (this.has('label')) {
      out.push(this.comp('label', 'Label（文字）', [
        ...this.row('Text', this.text('label.text', { multiline: true })),
        ...this.row('Size', this.number('label.size')),
        ...this.row('Color', this.color('label.color')),
        ...this.row('Align', this.select('label.align', [['0', '左そろえ'], ['1', '中央']])),
        ...this.row('Order', this.number('label.order', { int: true })),
        ...(target.dim === 3 ? [] : [...this.row('画面に固定', this.check('label.screen')), el('p', { class: 'note' }, SCREEN_NOTE)]),
      ]));
    }
    if (this.has('button')) {
      const cs = target.lang !== 'cpp';
      out.push(this.comp('button', 'Button（押せるボタン）', [
        ...this.row('Interactable', this.check('button.interactable')),
        ...this.row('Normal', this.color('button.normal')),
        ...this.row('Hover', this.color('button.hover')),
        ...this.row('Pressed', this.color('button.pressed')),
        ...this.row('Disabled', this.color('button.disabled')),
        el('p', { class: 'note' }, (obj.shape || obj.spr ? '' : '⚠ Shape か Sprite がいります（その形のところを押せる）。')
          + `押して、ボタンの上で離すと、このオブジェクトのスクリプトの ${cs ? 'OnClick()' : 'on_click()'} が呼ばれます。色は Shape（Sprite）の色を、ふつう・マウスが乗った・押している・押せない（Interactable を外す）の色に変えて見せます。重なっていれば、いちばん手前のボタンだけが押されます`),
      ]));
    }
    if (this.has('bar')) {
      const cs = target.lang !== 'cpp';
      out.push(this.comp('bar', 'Bar（HP・ゲージ）', [
        ...this.row('Value', this.number('bar.value', { step: 0.05 }), 0.05),
        ...pair('Size', 'bar.w', 'bar.h', 1, 'W', 'H'),
        ...this.row('Fill', this.color('bar.fill')),
        ...this.row('Back', this.color('bar.back')),
        ...this.row('Direction', this.select('bar.dir', [['0', '左から'], ['1', '右から'], ['2', '下から'], ['3', '上から']])),
        ...this.row('Order', this.number('bar.order', { int: true })),
        ...(target.dim === 3 ? [] : this.row('画面に固定', this.check('bar.screen'))),
        el('p', { class: 'note' }, `Value は 0〜1。スクリプトで ${cs ? 'GetComponent<Bar>().Value = hp / maxHp' : 'get_component<Bar>()->value = hp / max_hp'} のように動かします`),
      ]));
    }
    if (this.has('au')) {
      const cs = target.lang !== 'cpp';
      const is3d = target.dim === 3;
      const list = target.sounds ?? [];
      const cur = obj.au.clip ?? '';
      const options = [['', '（なし）'], ...list.map((a) => [a.name, `${a.name}（${fmt(a.dur ?? 0)} 秒）`])];
      if (cur && !list.some((a) => a.name === cur)) options.push([cur, `${cur}（ない音）`]);
      const listen = el('button', { type: 'button', class: 'mini', title: 'この音を聞いてみる（もう一度押すと止まる）', onclick: () => { const c = this.value('au.clip'); if (c) this.h.onPreviewSound?.(c); } }, '▶ 聞く');
      out.push(this.comp('au', 'AudioSource（音を鳴らす）', [
        ...this.row('Clip', this.select('au.clip', options, { get: () => String(this.value('au.clip') ?? '') })),
        el('span'), listen,
        ...this.row('Volume', this.number('au.volume', { step: 0.05 }), 0.05),
        ...this.row('Pitch', this.number('au.pitch', { step: 0.05 }), 0.05),
        ...this.row('Loop', this.check('au.loop')),
        ...this.row('再生時に鳴らす', this.check('au.start')),
        ...this.row('Spatial', this.check('au.spatial')),
        ...(this.objs().every((o) => o.au.spatial) ? [
          ...this.row('Min Distance', this.number('au.min', { step: is3d ? 0.5 : 10 }), is3d ? 0.5 : 10),
          ...this.row('Max Distance', this.number('au.max', { step: is3d ? 0.5 : 10 }), is3d ? 0.5 : 10),
        ] : []),
        el('p', { class: 'note' }, (list.length ? '' : '⚠ 音のアセットがありません。アセットの「＋」→「音をインポート…」で WAV / MP3 / OGG を入れます。')
          + `「再生時に鳴らす」をつけると、オブジェクトが出てきたときに鳴ります。スクリプトからは ${cs ? 'GetComponent<AudioSource>().Play()' : 'get_component<AudioSource>()->play()'} で鳴らせます。`
          + `Spatial をつけると、カメラから遠いほど小さく（Min Distance まではそのまま、Max Distance で 0）、左右にも分かれて聞こえます`),
      ]));
    }
    if (this.has('ps')) {
      const cpp = target.lang === 'cpp';
      out.push(this.comp('ps', 'PlayerStart（プレイヤーの始まる所）', [
        el('p', { class: 'note' }, 'シーンの設定の Game Mode で選んだ「プレイヤー」のプレハブが、シーンが始まるときにここ（この位置と回転）に出ます。いくつもあるときは、ヒエラルキーでいちばん上の有効なものから。'
          + (cpp ? `SceneManager::load_scene("シーン", "${obj.name}") や GameMode::set_start_name("${obj.name}")` : `SceneManager.LoadScene("シーン", "${obj.name}") や GameMode.StartName = "${obj.name}"`) + ' で、ここを選べます'),
      ]));
    }
    if (this.has('col')) {
      const is3d = transform3d(target);
      const fitBtn = (is3d ? obj.mesh : obj.shape || obj.spr) && mode !== 'runtime'
        ? el('button', { type: 'button', class: 'mini', title: is3d ? 'Mesh の形に合わせる' : obj.shape ? 'Shape と同じ大きさ・形にする' : 'Sprite と同じ大きさにする', onclick: () => this.h.onFitCollider() },
          is3d ? 'Mesh に合わせる' : obj.shape ? 'Shape に合わせる' : 'Sprite に合わせる') : null;
      const layers = target.layers?.length ? target.layers : ['Default'];
      const friction = this.row('Friction', this.number('col.friction', { step: 0.1, get: () => fmt(this.value('col.friction') ?? 0) }), 0.1);
      const layerRow = this.row('Layer', this.select('col.layer', layers.map((n, i) => [String(i), n]), { get: () => String(this.value('col.layer') ?? 0) }));
      out.push(this.comp('col', 'Collider（当たり判定）', is3d ? [
        ...this.row('Kind', this.select('col.kind', [['0', '箱'], ['1', '球']])),
        ...this.triple('Size', ['col.w', 'col.h', 'col.d'].map((p) => this.number(p, { step: 0.1 })), 0.1),
        ...this.row('Is Trigger', this.check('col.trigger')),
        ...layerRow,
        ...friction,
        el('p', { class: 'note' }, '大きさは Size × Transform の Scale（1 なら形と同じ）。回転は効きません（いつも軸にそろった箱）。球の半径は X の半分。Trigger にすると、ぶつからずに通りぬけて OnTrigger だけ呼ばれます（離れたら OnTriggerExit）'),
      ] : [
        ...this.row('Kind', this.select('col.kind', [['0', '四角'], ['1', '円']])),
        ...pair('Size', 'col.w', 'col.h', 1, 'W', 'H'),
        ...this.row('Is Trigger', this.check('col.trigger')),
        ...layerRow,
        ...friction,
        el('p', { class: 'note' }, 'Trigger にすると、ぶつからずに通りぬけて OnTrigger だけ呼ばれます（離れたら OnTriggerExit）。Friction は 0 でつるつる（氷）、1 でよく止まる（ぶつかった 2 つの大きい方が効く）。円の半径は W の半分。レイヤーの組ごとの当たり方は、何も選ばないときのインスペクター（プロジェクトの設定）で決めます'),
      ], { extra: fitBtn }));
    }
    if (this.has('rb')) {
      const is3d = transform3d(target);
      const drag = this.row('Drag', this.number('rb.drag', { step: 0.1, get: () => fmt(this.value('rb.drag') ?? 0) }), 0.1);
      out.push(this.comp('rb', 'Rigidbody（動き）', is3d ? [
        ...this.triple('Velocity', ['rb.vx', 'rb.vy', 'rb.vz'].map((p) => this.number(p, { step: 0.1 })), 0.1),
        ...this.row('Gravity', this.number('rb.gravity', { step: 1 }), 0.5),
        ...this.row('Bounciness', this.number('rb.bounciness', { step: 0.1 }), 0.1),
        ...drag,
        el('p', { class: 'note' }, '3D: Gravity は下（-Y）向きの加速度（メートル/秒²。地球は 9.8、ゲームでは 20 くらいがきびきび）。速さはメートル/秒'),
      ] : [
        ...pair('Velocity', 'rb.vx', 'rb.vy'),
        ...this.row('Gravity', this.number('rb.gravity', { step: 10 }), 10),
        ...this.row('Bounciness', this.number('rb.bounciness', { step: 0.1 }), 0.1),
        ...drag,
        el('p', { class: 'note' }, 'Gravity は下向きの加速度（ピクセル/秒²。例: 900。シーンの「重力の倍率」がかかる）。Bounciness は 0 で止まり 1 でそのまま跳ね返る。Drag は空気の抵抗（0 で減らない。2 なら 1 秒でだいぶゆっくりに）'),
      ]));
    }
    if (this.has('mesh')) {
      out.push(this.comp('mesh', 'Mesh（3D の形）', [
        ...this.row('Kind', this.select('mesh.kind', [['0', '箱'], ['1', '球'], ['2', '板（床）'], ['3', '円柱']])),
        ...this.row('Color', this.color('mesh.color')),
        el('p', { class: 'note' }, target.dim === 3 ? '大きさ 1 の形を Transform の Scale で伸ばします。板は横 1 × 奥 1 の床' : '2D のプロジェクトではかかれません（プロジェクトの設定で 3D にします）'),
      ]));
    }
    if (this.has('light')) {
      out.push(this.comp('light', 'Light（光）', [
        ...this.row('Color', this.color('light.color')),
        ...this.row('Intensity', this.number('light.intensity', { step: 0.1 }), 0.05),
        el('p', { class: 'note' }, '太陽のように、どこでも同じ向き（この Transform の前 = 青い Z の向き）から当たります。4 つまで'),
      ]));
    }
    if (this.has('cam')) {
      const names = target.objectNames ?? [];
      const cur = String(this.value('cam.follow') ?? '');
      const follow = this.row('Follow', this.select('cam.follow', [['', '（なし）'], ...[...new Set(cur ? [...names, cur] : names)].map((n) => [n, n])], { get: () => String(this.value('cam.follow') ?? '') }));
      const num = (p, step) => this.number(p, { step });
      out.push(this.comp('cam', 'Camera（カメラ）', target.dim === 3 ? [
        ...this.row('正投影', this.check('cam.ortho')),
        ...(this.value('cam.ortho') ? this.row('幅', this.number('cam.owidth', { step: 1 }), 0.5) : this.row('Fov', this.number('cam.fov'), 1)),
        ...this.row('Near', this.number('cam.near', { step: 0.1 }), 0.05),
        ...this.row('Far', this.number('cam.far', { step: 10 }), 10),
        ...follow,
        ...this.triple('Offset', [num('cam.ox', 0.1), num('cam.oy', 0.1), num('cam.oz', 0.1)], 0.1),
        ...this.row('Lag', this.number('cam.lag', { step: 0.05 }), 0.05),
        ...this.row('相手を向く', this.check('cam.look')),
        el('p', { class: 'note' }, 'ヒエラルキーでいちばん上の（有効な）カメラから見た様子が、ゲーム画面になります（Camera.SwitchTo で切りかえ）。Fov は縦に見える角度（度）。「正投影」は遠近をつけず（遠くても同じ大きさ）、画面の横に「幅」の長さが入ります。Follow を選ぶと、その相手 + Offset の位置へ Lag 秒くらいかけて追いかけます（0 ならぴったり）'),
      ] : [
        ...follow,
        ...this.pair('Offset', num('cam.ox', 1), num('cam.oy', 1), 'X', 'Y', 1),
        ...this.row('Lag', this.number('cam.lag', { step: 0.05 }), 0.05),
        ...this.row('範囲を限る', this.check('cam.limit')),
        ...this.pair('Min', num('cam.minx', 8), num('cam.miny', 8), 'X', 'Y', 8),
        ...this.pair('Max', num('cam.maxx', 8), num('cam.maxy', 8), 'X', 'Y', 8),
        el('p', { class: 'note' }, `2D: このカメラの位置が画面の真ん中になります（${WIDTH} × ${HEIGHT} を映す。カメラがなければ (${WIDTH / 2}, ${HEIGHT / 2})）。Follow を選ぶと、その相手 + Offset へ Lag 秒くらいかけて追いかけます。「範囲を限る」と、映す範囲が Min〜Max の四角からはみ出しません（ステージの端）。動かしたくない文字や形は Shape・Label の「画面に固定」`),
      ]));
    }
    obj.scripts.forEach((s, i) => { if (this.objs().every((o) => o.scripts.some((b) => b.name === s.name))) out.push(this.scriptComp(s, i, meta, target)); });

    // 追加のボタン
    const actions = el('div', { class: 'actions' });
    if (mode !== 'runtime') {
      const menu = el('div', { class: 'menu', hidden: true });
      const add = el('button', { type: 'button', class: 'tb', onclick: (e) => { e.stopPropagation(); if (!menu.hidden) { menu.hidden = true; return; } this.fillAddMenu(menu, target); placeMenu(menu, add); } }, 'コンポーネントを追加 ▾');
      actions.append(el('div', { class: 'menu-wrap' }, add, menu));
      if (mode === 'object' && !this.multi()) actions.append(el('button', { type: 'button', class: 'tb', onclick: () => this.h.onMakePrefab() }, 'プレハブにする'));
      if (mode === 'prefab') actions.append(el('button', { type: 'button', class: 'tb', onclick: () => this.h.onPlacePrefab() }, 'シーンに置く'));
    } else {
      actions.append(el('p', { class: 'note', style: 'color: var(--muted)' }, '再生中の値は、停止すると元に戻ります（上の「変更をシーンに残す」か K で残せます）。'));
    }
    out.push(actions);
    return out;
  }

  // Sprite: 画像を選ぶ（小さな絵つき）・大きさ・かける色・反転・切り出す範囲
  spriteComp(target) {
    const { obj, mode } = target;
    const images = target.images ?? [];
    const cur = obj.spr.image ?? '';
    const im = images.find((x) => x.name === cur);
    const options = [['', '（なし）'], ...images.map((x) => [x.name, `${x.name}（${x.w} × ${x.h}）`])];
    if (cur && !im) options.push([cur, `${cur}（ない画像）`]);
    const pick = this.select('spr.image', options, { get: () => String(this.value('spr.image') ?? '') });
    const pair = (text, px, py, step = 1, la, lb) => this.pair(text, this.number(px, { step }), this.number(py, { step }), la, lb, step);
    const preview = el('div', { class: 'spr-preview' + (im ? '' : ' none') });
    if (im) {
      // 切り出す範囲があれば、その部分だけを見せる（大きいときは縮める）
      const c = el('canvas', { width: 64, height: 64 });
      const img = new Image();
      img.onload = () => {
        const s = obj.spr;
        let sx = s.rx || 0, sy = s.ry || 0, sw = s.rw || 0, sh = s.rh || 0;
        if (!(sw > 0 && sh > 0)) { sx = 0; sy = 0; sw = img.naturalWidth; sh = img.naturalHeight; }
        const k = Math.min(64 / sw, 64 / sh);
        const g = c.getContext('2d');
        g.imageSmoothingEnabled = im.filter === 'smooth';
        g.clearRect(0, 0, 64, 64);
        g.drawImage(img, sx, sy, sw, sh, (64 - sw * k) / 2, (64 - sh * k) / 2, sw * k, sh * k);
      };
      img.src = im.data;
      preview.append(c);
    } else preview.append(el('span', {}, cur ? 'ない画像' : '画像なし'));
    const fit = mode !== 'runtime' && im
      ? el('button', { type: 'button', class: 'mini', title: '大きさを画像（切り出す範囲があればその範囲）と同じにする', onclick: () => this.h.onFitSprite?.() }, '画像の大きさにする') : null;
    return this.comp('spr', 'Sprite（画像）', [
      ...this.row('Image', el('div', { class: 'spr-pick' }, preview, pick)),
      ...pair('Size', 'spr.w', 'spr.h', 1, 'W', 'H'),
      ...this.row('Color', this.color('spr.color')),
      ...this.row('Order', this.number('spr.order', { int: true })),
      ...this.row('Flip', el('div', { class: 'pair checks' }, el('label', {}, this.check('spr.flipx'), ' 左右'), el('label', {}, this.check('spr.flipy'), ' 上下'))),
      ...pair('Region', 'spr.rx', 'spr.ry', 1, 'X', 'Y'),
      ...pair('', 'spr.rw', 'spr.rh', 1, 'W', 'H'),
      ...(target.dim === 3 ? [] : this.row('画面に固定', this.check('spr.screen'))),
      cur && !im ? el('p', { class: 'warn' }, `画像「${cur}」がありません（消したか、名前が変わった？）。Image で選びなおします`) : null,
      obj.fb ? el('p', { class: 'note' }, 'Flipbook が付いているので、Image と Region はアニメのコマで決まります（ここで変えても、アニメが書きかえます）') : null,
      el('p', { class: 'note' }, `画像はコンテンツブラウザでインポートします（＋ 追加 か、ファイルをドロップ）。Color は画像にかける色（白ならそのまま）。Region は画像の中の使う範囲（ピクセル。W・H が 0 なら全部）で、絵を並べた 1 枚のシートから 1 つを切り出せます${target.dim === 3 ? '。3D では画面に重ねてかきます' : `。${SCREEN_NOTE}`}`),
    ], { extra: fit });
  }

  flipbookComp(target) {
    const { obj, mode } = target;
    const anims = target.anims ?? [];
    const cur = obj.fb.anim ?? '';
    const a = anims.find((x) => x.name === cur);
    const options = [['', '（なし）'], ...anims.map((x) => [x.name, `${x.name}（${x.frames.length} コマ）`])];
    if (cur && !a) options.push([cur, `${cur}（ないアニメ）`]);
    const state = mode === 'runtime' && a
      ? el('p', { class: 'fb-state' }, `コマ ${(obj.fb.frame ?? 0) + 1} / ${a.frames.length}・${obj.fb.playing ? '再生中' : '止まっている'}`) : null;
    const open = mode !== 'runtime' && a
      ? el('button', { type: 'button', class: 'mini', title: 'アニメをインスペクターで開いて、コマを編集する', onclick: () => this.h.onOpenAnim?.(cur) }, 'アニメを開く') : null;
    return this.comp('fb', 'Flipbook（アニメ）', [
      ...this.row('Anim', this.select('fb.anim', options, { get: () => String(this.value('fb.anim') ?? '') })),
      ...this.row('Speed', this.number('fb.speed', { step: 0.1 }), 0.1),
      ...this.row('Auto Play', this.check('fb.auto')),
      state,
      !obj.spr ? el('p', { class: 'warn' }, 'Sprite がないので何もかかれません（コンポーネントを追加 → Sprite）') : null,
      cur && !a ? el('p', { class: 'warn' }, `アニメ「${cur}」がありません（消したか、名前が変わった？）。Anim で選びなおします`) : null,
      el('p', { class: 'note' }, 'Sprite の画像と Region を、アニメのコマに合わせて書きかえます。アニメはコンテンツブラウザの ＋ 追加 で作ります。Speed は速さの倍率（2 で 2 倍、0 で止まる）。Auto Play を外すと、スクリプトで Play するまで最初のコマのまま'),
    ], { extra: open });
  }

  tilemapComp(target) {
    const { obj, mode } = target;
    const m = obj.tm;
    const images = target.images ?? [];
    const im = images.find((x) => x.name === m.image);
    const options = [['', '（なし）'], ...images.map((x) => [x.name, `${x.name}（${x.w} × ${x.h}）`])];
    if (m.image && !im) options.push([m.image, `${m.image}（ない画像）`]);
    const pair = (text, px, py, step = 1, la, lb) => this.pair(text, this.number(px, { step }), this.number(py, { step }), la, lb, step);
    const layers = target.layers?.length ? target.layers : ['Default'];
    // 列・行の数は、決めたとき（change）にまとめて変える（左上の中身はそのまま）
    const size = ['cols', 'rows'].map((k) => {
      const input = el('input', { type: 'number', step: 1, min: 1, inputmode: 'numeric', disabled: mode === 'runtime' });
      input.addEventListener('change', () => {
        const cols = Math.trunc(+sizeInputs[0].value) || m.cols, rows = Math.trunc(+sizeInputs[1].value) || m.rows;
        this.h.onResizeTilemap?.(cols, rows);
      });
      this.inputs.push({ input, get: () => String(this.target.obj.tm[k]) });
      return input;
    });
    const sizeInputs = size;
    const used = m.tiles.filter((v) => v >= 0).length;
    const { count } = tilesetSize(im, m.tw | 0, m.th | 0);
    const clear = mode !== 'runtime' && used && !this.multi()
      ? el('button', { type: 'button', class: 'mini', title: 'タイルを全部消す（Ctrl + Z で戻せる）', onclick: () => this.h.onClearTilemap?.() }, '全部消す') : null;
    return this.comp('tm', 'Tilemap（タイルマップ）', [
      ...this.row('Tileset', this.select('tm.image', options, { get: () => String(this.value('tm.image') ?? '') })),
      ...pair('Tile Size', 'tm.tw', 'tm.th', 1, 'W', 'H'),
      ...(this.multi() ? [] : [this.label('Map Size'), el('div', { class: 'pair' }, el('span', { class: 'field-label' }, '列'), size[0], el('span', { class: 'field-label' }, '行'), size[1])]),
      ...this.row('Order', this.number('tm.order', { int: true })),
      ...this.row('当たり判定', this.check('tm.solid')),
      ...this.row('Layer', this.select('tm.layer', layers.map((n, i) => [String(i), n]), { get: () => String(this.value('tm.layer') ?? 0) })),
      mode !== 'runtime' && im && count && !this.multi() ? this.palette(m, im, count) : null,
      m.image && !im ? el('p', { class: 'warn' }, `画像「${m.image}」がありません（消したか、名前が変わった？）。Tileset で選びなおします`) : null,
      !m.image ? el('p', { class: 'warn' }, 'Tileset（タイルの絵を並べた画像）を選ぶと、ここにパレットが出ます。画像はコンテンツブラウザでインポートします') : null,
      im && !count ? el('p', { class: 'warn' }, `画像が Tile Size（${m.tw} × ${m.th}）より小さいので、タイルを切り出せません`) : null,
      el('p', { class: 'note' }, `${m.cols} × ${m.rows} マスのうち ${used} マスにタイルがあります。Tileset を Tile Size のマスに切って、左上から 0, 1, 2… と番号を付けます（スクリプトの GetTile / SetTile の番号）。` +
        '位置はマップ全体の中心で、回転は効きません。当たり判定にチェックすると、タイルのあるマスに Rigidbody のあるものがぶつかります（当たるものと飾りは、タイルマップを分けます）'),
    ], { extra: clear });
  }

  // タイルを選ぶパレットと、塗る道具
  palette(m, im, count) {
    const paint = this.h.getTilePaint?.() ?? { tool: 'move', tile: 0 };
    const tools = [
      ['move', '↖', '選ぶ・動かす（Esc）'], ['pen', '✎', 'ペン: ドラッグで塗る（B）'], ['erase', '⌫', '消しゴム（E）'],
      ['fill', '▧', '塗りつぶし: つながった同じタイルを全部（G）'], ['pick', '◉', 'スポイト: クリックしたマスのタイルを選ぶ（I・Alt + クリック）'],
    ];
    const bar = el('div', { class: 'tm-tools' }, tools.map(([tool, icon, title]) =>
      el('button', { type: 'button', class: 'mini' + (paint.tool === tool ? ' on' : ''), title, 'aria-pressed': String(paint.tool === tool), onclick: () => this.h.onTilePaint?.({ tool }) },
        icon, ' ', title.split(/[:（]/)[0])));
    const tw = m.tw | 0, th = m.th | 0;
    const { per } = tilesetSize(im, tw, th);
    const k = im.w <= 232 ? Math.min(4, Math.floor(232 / im.w)) : 232 / im.w; // 幅 232 くらいに（小さい画像は整数倍で拡大）
    const cv = el('canvas', { class: 'tm-palette', width: Math.round(im.w * k), height: Math.round(im.h * k), title: 'クリックでタイルを選ぶ' });
    const img = new Image();
    img.onload = () => {
      const g = cv.getContext('2d');
      g.imageSmoothingEnabled = im.filter === 'smooth';
      g.drawImage(img, 0, 0, cv.width, cv.height);
      g.strokeStyle = '#ffffff30';
      g.lineWidth = 1;
      g.beginPath();
      for (let x = 0; x <= per; x++) { g.moveTo(Math.round(x * tw * k) + 0.5, 0); g.lineTo(Math.round(x * tw * k) + 0.5, cv.height); }
      for (let y = 0; y <= count / per; y++) { g.moveTo(0, Math.round(y * th * k) + 0.5); g.lineTo(cv.width, Math.round(y * th * k) + 0.5); }
      g.stroke();
      if (paint.tile >= 0 && paint.tile < count) {
        g.strokeStyle = '#fbbf24';
        g.lineWidth = 2;
        g.strokeRect((paint.tile % per) * tw * k + 1, Math.floor(paint.tile / per) * th * k + 1, tw * k - 2, th * k - 2);
      }
    };
    img.src = im.data;
    cv.addEventListener('click', (e) => {
      const r = cv.getBoundingClientRect();
      const x = Math.floor(((e.clientX - r.left) / r.width) * cv.width / (tw * k)), y = Math.floor(((e.clientY - r.top) / r.height) * cv.height / (th * k));
      const i = y * per + x;
      if (x < 0 || x >= per || i < 0 || i >= count) return;
      this.h.onTilePaint?.({ tile: i, tool: paint.tool === 'fill' ? 'fill' : 'pen' });
    });
    const tileText = paint.tile >= 0 && paint.tile < count ? `タイル ${paint.tile}` : 'タイルを選んでいない';
    return el('div', { class: 'tm-paint' },
      bar,
      el('div', { class: 'tm-pal-wrap' }, cv),
      el('p', { class: 'note' }, `${tileText}（${count} 種類）。道具を選んで、シーンビューでクリック・ドラッグして塗ります。右ドラッグで視点を動かせます`));
  }

  fillAddMenu(menu, { obj, scriptNames, dim }) {
    const items = [];
    items.push(el('div', { class: 'label' }, 'コンポーネント'));
    for (const [key, c] of Object.entries(COMPONENTS)) {
      if (this.has(key) || !c.dims.includes(dim ?? 2)) continue;
      items.push(el('button', { type: 'button', onclick: () => { menu.hidden = true; this.h.onAddComponent(key); } }, c.title));
    }
    items.push(el('div', { class: 'sep' }), el('div', { class: 'label' }, 'スクリプト'));
    const used = new Set(obj.scripts.map((s) => s.name).filter((n) => this.objs().every((o) => o.scripts.some((b) => b.name === n))));
    const names = scriptNames.filter((n) => !used.has(n));
    for (const n of names) items.push(el('button', { type: 'button', onclick: () => { menu.hidden = true; this.h.onAddScript(n); } }, n));
    if (!names.length) items.push(el('div', { class: 'label' }, '（付けられるスクリプトがありません）'));
    items.push(el('button', { type: 'button', onclick: () => { menu.hidden = true; this.h.onNewScript(); } }, '＋ 新しいスクリプト…'));
    menu.replaceChildren(...items);
    const close = (e) => { if (!menu.contains(e.target)) { menu.hidden = true; document.removeEventListener('pointerdown', close, true); } };
    document.addEventListener('pointerdown', close, true);
  }

  scriptComp(s, i, meta, target) {
    const fields = meta[s.name];
    const rows = [];
    const path = (f) => `B.${i}.${f}`;
    const open = el('button', { type: 'button', class: 'mini', title: 'スクリプトを開く', onclick: () => this.h.onOpenScript(s.name) }, '開く');
    if (!target.scriptNames.includes(s.name)) {
      rows.push(el('p', { class: 'warn' }, `スクリプト ${s.name} がコンテンツブラウザにありません（クラス名とファイル名をそろえます）`));
    }
    if (fields) {
      for (const f of fields) {
        const cur = () => (this.target.obj.scripts[i]?.fields[f.name] ?? f.def);
        switch (f.type) {
          case 'float': case 'int':
            rows.push(...this.row(f.name, this.number(path(f.name), { get: cur, int: f.type === 'int', step: f.type === 'int' ? 1 : 0.1 }), f.type === 'int' ? 1 : 0.5));
            break;
          case 'bool': rows.push(...this.row(f.name, this.check(path(f.name), { get: cur }))); break;
          case 'Color': rows.push(...this.row(f.name, this.color(path(f.name), { get: cur }))); break;
          case 'Vector2':
          case 'Vector3': {
            const n = f.type === 'Vector3' ? 3 : 2;
            const part = (k) => {
              const input = el('input', { type: 'number', step: n === 3 ? 0.1 : 1 });
              const read = () => fmt(+(String(cur()).split(',')[k] ?? 0) || 0);
              const send = (final) => {
                if (this.multi()) { this.edit(`${path(f.name)}@${k}`, input.value || '0', final); return; }
                const v = String(cur()).split(',');
                v[k] = input.value || '0';
                this.edit(path(f.name), Array.from({ length: n }, (_, i) => v[i] ?? 0).join(','), final);
              };
              input.addEventListener('input', () => send(false));
              input.addEventListener('change', () => send(true));
              this.inputs.push({ input, get: read, path: `${path(f.name)}@${k}` });
              return input;
            };
            rows.push(...(n === 3 ? this.triple(f.name, [part(0), part(1), part(2)], 0.1) : this.pair(f.name, part(0), part(1))));
            break;
          }
          default: rows.push(...this.row(f.name, this.text(path(f.name), { get: cur })));
        }
      }
      if (!fields.length) rows.push(el('p', { class: 'note' }, target.lang === 'cpp' ? 'インスペクターで変えるフィールドは REGISTER_SCRIPT(クラス名, フィールド…) に書きます' : 'public のフィールド（float・int・bool・string・Color・Vector2・Vector3）がここに出ます'));
    } else {
      for (const name of Object.keys(s.fields)) rows.push(...this.row(name, this.text(path(name))));
      rows.push(el('p', { class: 'note' }, '▶ 再生か Ctrl + S（コンパイル）のあとで、フィールドの一覧が出ます'));
    }
    return this.comp('script', `${s.name}（スクリプト）`, rows, { script: true, index: i, removable: target.mode !== 'runtime', extra: open });
  }
}
