// アニメ（パラパラアニメ）の編集。コンテンツブラウザでアニメを開くと、インスペクターの場所に出る。
// 画像を選んで、マス目で切ってコマを作る（シートの絵をクリックしてもコマを足せる）。上のプレビューは fps どおりに動く
// h = { project(), el, record, changed, placeAnim(name), log }
import * as P from './project.js';
import { drawImageCmd } from './runtime.js';

const PREVIEW = 128;
const THUMB = 44;

export class AnimEditor {
  constructor(h) {
    this.h = h;
    this.box = null;
    this.name = null;
    this.cell = null;   // マス目の大きさなど（アニメには入れない。編集のための値）
    this.pick = -1;     // コマの列で選んでいるコマ（プレビューはそこで止まる）
    this.playing = true;
    this.t0 = performance.now();
  }

  // root（インスペクター）にアニメ a の編集をかく。同じアニメなら値だけ書きかえる
  show(root, a) {
    if (this.box && this.box.isConnected && root.contains(this.box) && this.name === a.name) { this.refresh(a); return; }
    this.name = a.name;
    this.pick = -1;
    this.playing = true;
    this.t0 = performance.now();
    const f = a.frames[0];
    const im = this.image(a);
    const side = f ? null : im ? Math.min(im.w, im.h) : 16;
    this.cell = { w: f?.w ?? side, h: f?.h ?? side, start: 0, count: 0 };
    this.build(root, a);
    this.refresh(a);
    const loop = () => {
      if (!this.box?.isConnected) return;
      this.drawPreview();
      if (this.sheetDirty) this.drawSheet();
      if (this.thumbsDirty) this.drawThumbs();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  anim() { return this.h.project().anims.find((x) => x.name === this.name); }
  image(a = this.anim()) { return this.h.project().images.find((x) => x.name === a?.image); }
  imageIndex(a = this.anim()) { return this.h.project().images.findIndex((x) => x.name === a?.image); }

  // アニメを書きかえる（元に戻せるように記録してから）
  edit(fn) {
    const a = this.anim();
    if (!a) return;
    this.h.record();
    fn(a);
    this.h.changed();
  }

  build(root, a) {
    const { el } = this.h;
    const num = (key, min, title) => {
      const input = el('input', { type: 'number', min: String(min), step: '1', title });
      input.addEventListener('change', () => { this.cell[key] = Math.max(min, Math.floor(+input.value || 0)); input.value = this.cell[key]; this.sheetDirty = true; });
      return input;
    };
    this.preview = el('canvas', { width: PREVIEW, height: PREVIEW, class: 'anim-preview-canvas' });
    this.playBtn = el('button', { type: 'button', class: 'mini', onclick: () => this.togglePlay() });
    this.counter = el('span', { class: 'anim-counter' });
    this.imageSel = el('select', { 'aria-label': '画像' });
    this.imageSel.addEventListener('change', () => {
      const v = this.imageSel.value;
      this.edit((x) => {
        x.image = v;
        const im = this.h.project().images.find((q) => q.name === v);
        if (im && !x.frames.length) {
          const side = Math.min(im.w, im.h);
          Object.assign(this.cell, { w: side, h: side });
          x.frames = P.gridFrames(im.w, im.h, side, side);
        }
      });
    });
    this.fps = el('input', { type: 'number', min: '1', max: '60', step: '1', 'aria-label': 'fps' });
    this.fps.addEventListener('change', () => {
      const v = Math.min(60, Math.max(1, Math.round(+this.fps.value || 8)));
      this.edit((x) => { x.fps = v; });
    });
    this.loop = el('input', { type: 'checkbox', 'aria-label': 'くり返す' });
    this.loop.addEventListener('change', () => { const v = this.loop.checked; this.edit((x) => { x.loop = v; }); });
    this.cw = num('w', 1, 'マスの幅（ピクセル）');
    this.ch = num('h', 1, 'マスの高さ（ピクセル）');
    this.cs = num('start', 0, '何マス目から（左上が 0。右へ数えて、行が終われば下の行へ）');
    this.cc = num('count', 0, 'いくつ（0 なら最後まで）');
    this.sheet = el('canvas', { class: 'anim-sheet', width: 260, height: 80, title: 'マスをクリックすると、そのマスをコマの最後に足す' });
    this.sheet.addEventListener('click', (e) => this.clickSheet(e));
    this.strip = el('div', { class: 'anim-strip' });
    this.framesTitle = el('h4', {});
    this.warn = el('p', { class: 'warn', hidden: true });
    this.title = el('span', { class: 'ctitle' });
    const grid = (all) => {
      const a2 = this.anim(), im = this.image(a2);
      if (!im) { this.h.log('warn', '先に画像を選びます'); return; }
      const made = P.gridFrames(im.w, im.h, this.cell.w, this.cell.h, this.cell.start, this.cell.count);
      this.edit((x) => { x.frames = all ? made : [...x.frames, ...made]; });
      this.pick = -1;
    };
    this.box = el('section', { class: 'comp anim-edit' },
      el('header', {}, el('span', { class: 'cicon' }, '▶'), this.title,
        el('button', { type: 'button', class: 'mini', title: 'このアニメの Sprite + Flipbook をシーンに置く', onclick: () => this.h.placeAnim(this.name) }, 'シーンに置く')),
      el('div', { class: 'anim-preview' }, this.preview, el('div', { class: 'anim-play' }, this.playBtn, this.counter)),
      el('div', { class: 'rows' },
        el('span', { class: 'field-label' }, '画像'), this.imageSel,
        el('span', { class: 'field-label' }, 'fps'), el('div', { class: 'pair unit' }, this.fps, el('span', {}, 'コマ / 秒')),
        el('span', { class: 'field-label' }, 'くり返す'), el('label', { class: 'pair checks' }, this.loop, ' 最後まで行ったら最初から'),
      ),
      el('h4', {}, 'マス目で切る'),
      el('div', { class: 'rows' },
        el('span', { class: 'field-label' }, 'マス'), el('div', { class: 'pair' }, el('span', { class: 'axis' }, 'W'), this.cw, el('span', { class: 'axis' }, 'H'), this.ch),
        el('span', { class: 'field-label' }, '範囲'), el('div', { class: 'pair' }, el('span', { class: 'axis', title: '何マス目から（0 から）' }, '先'), this.cs, el('span', { class: 'axis', title: 'いくつ（0 なら最後まで）' }, '数'), this.cc),
      ),
      el('div', { class: 'anim-actions' },
        el('button', { type: 'button', class: 'mini', title: 'いまのコマを全部消して、マス目で切ったコマにする', onclick: () => grid(true) }, 'コマを作り直す'),
        el('button', { type: 'button', class: 'mini', title: 'マス目で切ったコマを、いまのコマの後ろに足す', onclick: () => grid(false) }, '後ろに足す')),
      this.sheet,
      this.framesTitle,
      this.strip,
      this.warn,
      el('p', { class: 'note' }, 'シートのマスをクリックしてもコマを足せます。コマの絵をクリックすると、プレビューがそのコマで止まります（もう一度で再生）。オブジェクトに付けるときは、コンポーネントの Flipbook の Anim で選ぶか、スクリプトで Play("名前") します。くり返さないアニメは、最後のコマで止まって IsPlaying が false になります'),
    );
    root.replaceChildren(this.box);
  }

  refresh(a) {
    const imgs = this.h.project().images;
    this.title.textContent = `アニメ「${a.name}」`;
    const opts = [['', '（なし）'], ...imgs.map((x) => [x.name, `${x.name}（${x.w} × ${x.h}）`])];
    if (a.image && !imgs.some((x) => x.name === a.image)) opts.push([a.image, `${a.image}（ない画像）`]);
    const sig = JSON.stringify(opts);
    if (this.imageSel.dataset.sig !== sig) {
      this.imageSel.replaceChildren(...opts.map(([v, t]) => this.h.el('option', { value: v }, t)));
      this.imageSel.dataset.sig = sig;
    }
    this.imageSel.value = a.image;
    if (document.activeElement !== this.fps) this.fps.value = a.fps;
    this.loop.checked = a.loop;
    for (const [input, key] of [[this.cw, 'w'], [this.ch, 'h'], [this.cs, 'start'], [this.cc, 'count']]) if (document.activeElement !== input) input.value = this.cell[key];
    this.framesTitle.textContent = `コマ（${a.frames.length}）`;
    const im = this.image(a);
    this.warn.hidden = !!im && a.frames.length > 0;
    this.warn.textContent = !im ? (a.image ? `画像「${a.image}」がありません。画像を選びなおします` : '画像を選びます（コンテンツブラウザでインポートした画像）')
      : 'コマがありません。マス目で切るか、シートのマスをクリックします';
    if (this.pick >= a.frames.length) this.pick = -1;
    this.buildStrip(a);
    this.playBtn.textContent = this.playing && this.pick < 0 ? '⏸' : '▶';
    this.playBtn.title = this.playing && this.pick < 0 ? '止める' : '再生';
    this.sheetDirty = true;
  }

  buildStrip(a) {
    const { el } = this.h;
    this.thumbs = a.frames.map((f, i) => {
      const c = el('canvas', { width: THUMB, height: THUMB });
      const move = (d) => this.edit((x) => {
        const j = i + d;
        if (j < 0 || j >= x.frames.length) return;
        [x.frames[i], x.frames[j]] = [x.frames[j], x.frames[i]];
        if (this.pick === i) this.pick = j;
      });
      const item = el('div', { class: 'anim-frame' + (this.pick === i ? ' sel' : ''), title: `コマ ${i + 1}（x ${f.x}, y ${f.y}, ${f.w} × ${f.h}）` },
        c,
        el('span', { class: 'n' }, String(i + 1)),
        el('div', { class: 'btns' },
          el('button', { type: 'button', title: '前へ', disabled: i === 0, onclick: () => move(-1) }, '◀'),
          el('button', { type: 'button', title: '後ろへ', disabled: i === a.frames.length - 1, onclick: () => move(1) }, '▶'),
          el('button', { type: 'button', title: 'このコマを消す', onclick: () => this.edit((x) => { x.frames.splice(i, 1); if (this.pick >= x.frames.length) this.pick = -1; }) }, '×')));
      c.addEventListener('click', () => {
        this.pick = this.pick === i ? -1 : i;
        if (this.pick < 0) { this.playing = true; this.t0 = performance.now(); }
        this.refresh(this.anim());
      });
      return c;
    });
    this.strip.replaceChildren(...this.thumbs.map((c) => c.parentElement));
    this.thumbsDirty = true;
  }

  togglePlay() {
    const a = this.anim();
    if (this.pick >= 0) { this.stopped = this.pick; this.pick = -1; this.playing = true; } else this.playing = !this.playing;
    // 止めたコマから続ける
    if (this.playing) this.t0 = performance.now() - ((this.stopped ?? 0) / (a?.fps || 8)) * 1000;
    this.refresh(a);
  }

  // いま見せるコマの番号
  currentFrame(a) {
    const n = a.frames.length;
    if (!n) return -1;
    if (this.pick >= 0) return Math.min(this.pick, n - 1);
    if (!this.playing) return this.stopped ?? 0;
    const t = (performance.now() - this.t0) / 1000;
    const i = Math.floor(t * a.fps);
    // くり返さないアニメは、最後のコマで少し止まってから最初にもどす（プレビューだけ）
    const f = a.loop ? i % n : i % (n + Math.ceil(a.fps * 0.6));
    this.stopped = Math.min(f, n - 1);
    return this.stopped;
  }

  drawPreview() {
    const a = this.anim();
    if (!a) return;
    const g = this.preview.getContext('2d');
    checker(g, PREVIEW, PREVIEW, 8);
    const i = this.currentFrame(a), idx = this.imageIndex(a);
    this.counter.textContent = a.frames.length ? `コマ ${i + 1} / ${a.frames.length}` : 'コマなし';
    if (i < 0 || idx < 0) return;
    const f = a.frames[i];
    const k = Math.min((PREVIEW - 16) / f.w, (PREVIEW - 16) / f.h);
    drawImageCmd(g, idx, PREVIEW / 2, PREVIEW / 2, f.w * k, f.h * k, 0, 0xffffff, 0, f.x, f.y, f.w, f.h);
  }

  // シート（画像全体）に、マス目と、コマになっている所の番号をかく
  drawSheet() {
    const a = this.anim(), im = this.image(a), idx = this.imageIndex(a);
    const c = this.sheet;
    const W = c.clientWidth || 260;
    if (!im) { c.width = W; c.height = 40; checker(c.getContext('2d'), W, 40, 8); this.sheetDirty = false; return; }
    const k = Math.min(W / im.w, 160 / im.h, 8);
    const w = Math.max(1, Math.round(im.w * k)), h = Math.max(1, Math.round(im.h * k));
    c.width = w; c.height = h;
    this.sheetK = k;
    const g = c.getContext('2d');
    checker(g, w, h, 8);
    if (!drawImageCmd(g, idx, w / 2, h / 2, w, h, 0, 0xffffff, 0, 0, 0, 0, 0)) return; // まだ読み込み中（次のフレームでもう一度）
    g.strokeStyle = '#ffffff40';
    g.lineWidth = 1;
    const cw = this.cell.w * k, ch = this.cell.h * k;
    g.beginPath();
    for (let x = cw; x < w - 0.5; x += cw) { g.moveTo(Math.round(x) + 0.5, 0); g.lineTo(Math.round(x) + 0.5, h); }
    for (let y = ch; y < h - 0.5; y += ch) { g.moveTo(0, Math.round(y) + 0.5); g.lineTo(w, Math.round(y) + 0.5); }
    g.stroke();
    g.font = '10px sans-serif';
    g.textBaseline = 'top';
    a.frames.forEach((f, i) => {
      g.strokeStyle = i === this.pick ? '#facc15' : '#38bdf8';
      g.strokeRect(f.x * k + 0.5, f.y * k + 0.5, f.w * k - 1, f.h * k - 1);
      g.fillStyle = '#0f172acc';
      const label = String(i + 1);
      g.fillRect(f.x * k + 1, f.y * k + 1, g.measureText(label).width + 4, 12);
      g.fillStyle = '#e2e8f0';
      g.fillText(label, f.x * k + 3, f.y * k + 2);
    });
    this.sheetDirty = false;
  }

  drawThumbs() {
    const a = this.anim(), idx = this.imageIndex(a);
    let ok = true;
    (this.thumbs ?? []).forEach((c, i) => {
      const g = c.getContext('2d');
      checker(g, THUMB, THUMB, 6);
      const f = a?.frames[i];
      if (!f || idx < 0) return;
      const k = Math.min((THUMB - 6) / f.w, (THUMB - 6) / f.h);
      if (!drawImageCmd(g, idx, THUMB / 2, THUMB / 2, f.w * k, f.h * k, 0, 0xffffff, 0, f.x, f.y, f.w, f.h)) ok = false;
    });
    this.thumbsDirty = !ok;
  }

  clickSheet(e) {
    const a = this.anim(), im = this.image(a);
    if (!im || !this.sheetK) return;
    const r = this.sheet.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * this.sheet.width / this.sheetK;
    const y = ((e.clientY - r.top) / r.height) * this.sheet.height / this.sheetK;
    const cw = this.cell.w, ch = this.cell.h;
    const fx = Math.floor(x / cw) * cw, fy = Math.floor(y / ch) * ch;
    if (fx + cw > im.w + 0.5 || fy + ch > im.h + 0.5) return;
    this.edit((q) => { q.frames.push({ x: fx, y: fy, w: cw, h: ch }); });
  }
}

function checker(g, w, h, s) {
  g.fillStyle = '#2a2f37';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#353b45';
  for (let y = 0; y < h; y += s) for (let x = (y / s) % 2 ? s : 0; x < w; x += s * 2) g.fillRect(x, y, s, s);
}
