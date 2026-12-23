// 「コンソール」ビュー。実行ごとに1枚ずつあり、標準入力はその場で打つ。
import { h, icon, showMenu } from './ui.js';
import { java } from './java.js';
import { workspace } from './workspace.js';
import { workbench } from './workbench.js';
import { openFile } from './editor.js';

const LIMIT = 400_000;
const root = h('div.view.console-view');
const pages = [];
let current = null;
let locked = false;

export class ConsolePage {
  running = true;
  /** 何か書かれるたびに増える */
  version = 0;
  id = 0;
  #decoders = [new TextDecoder(), new TextDecoder()];
  #pending = [];
  #size = 0;
  #lines = [];
  #ended = false;
  #waiting = false;

  constructor(title, { stop, input = true } = {}) {
    this.title = title;
    this.onstop = stop;
    this.head = h('div.console-title');
    this.body = h('div.console-text', { tabindex: '0' });
    this.field = input ? h('input.console-input', { 'aria-label': '標準入力', spellcheck: 'false', autocomplete: 'off' }) : null;
    this.log = h('span');
    this.body.append(this.log);
    if (this.field) {
      this.body.append(this.field);
      this.field.addEventListener('keydown', (e) => {
        if (e.isComposing) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          const line = this.field.value + '\n';
          this.field.value = '';
          this.#append(line, 'in');
          this.#lines.push(line);
          this.#feed();
        } else if ((e.key === 'z' || e.key === 'd') && e.ctrlKey) {
          e.preventDefault();
          this.#lines.push('');
          this.#feed();
        }
      });
      this.field.addEventListener('paste', (e) => {
        const text = e.clipboardData.getData('text').replace(/\r\n?/g, '\n');
        if (!text.includes('\n')) return;
        e.preventDefault();
        const list = (this.field.value + text).split('\n');
        this.field.value = list.pop();
        for (const l of list) { this.#append(l + '\n', 'in'); this.#lines.push(l + '\n'); }
        this.#feed();
      });
      this.body.addEventListener('mouseup', (e) => { if (e.button === 0 && getSelection().isCollapsed && e.target !== this.field) this.field.focus({ preventScroll: true }); });
    }
    this.element = h('div.console-page', {}, this.head, this.body);
    this.#setTitle();
    pages.push(this);
    // 終わったものは 8 枚まで残す
    while (pages.length > 8) { const i = pages.findIndex((p) => !p.running); if (i < 0) break; pages.splice(i, 1); }
    if (!locked) this.show();
  }

  show() {
    current = this;
    root.replaceChildren(this.element);
    this.body.scrollTop = this.body.scrollHeight;
    workbench.show('console');
  }

  #setTitle() { this.version++; this.head.textContent = (this.running ? '' : '<終了> ') + this.title; }
  rename(title) { this.title = title; this.#setTitle(); }

  /** java.js から */
  out(err, bytes) { this.write(this.#decoders[err ? 1 : 0].decode(bytes, { stream: true }), err ? 'err' : ''); }

  write(text, kind = '') {
    if (!text) return;
    this.version++;
    if (!this.#pending.length) requestAnimationFrame(() => this.#flush());
    this.#pending.push([text, kind]);
  }

  #flush() {
    const list = this.#pending;
    this.#pending = [];
    let text = '';
    let kind = list[0]?.[1];
    for (const [t, k] of list) {
      if (k !== kind) { this.#append(text, kind); text = ''; kind = k; }
      text += t;
    }
    if (text) this.#append(text, kind);
  }

  #append(text, kind) {
    this.version++;
    const bottom = this.body.scrollHeight - this.body.scrollTop - this.body.clientHeight < 40;
    if (text.length > LIMIT) text = text.slice(-LIMIT);
    const span = h('span', { class: kind || null });
    let at = 0;
    // スタックトレースの (Main.java:12) は、クリックでその行へ
    if (kind === 'err') {
      for (const m of text.matchAll(/at (?:[\w.]+\/)?([\w.$]+)\.[\w<>$]+\((\w+\.java):(\d+)\)/g)) {
        const file = sourceFile(m[1], m[2]);
        if (!file) continue;
        const from = m.index + m[0].lastIndexOf('(') + 1;
        span.append(text.slice(at, from), h('a', { onclick: () => openFile(file)?.reveal(Number(m[3])) }, `${m[2]}:${m[3]}`));
        at = m.index + m[0].length - 1;
      }
    }
    span.append(text.slice(at));
    this.log.append(span);
    this.#size += text.length;
    while (this.#size > LIMIT && this.log.firstChild !== span) { this.#size -= this.log.firstChild.textContent.length; this.log.firstChild.remove(); }
    if (bottom && !this.scrollLock) this.body.scrollTop = this.body.scrollHeight;
  }

  /** プログラムが入力を待ち始めた・待ち終えた */
  wait(on) {
    this.#waiting = on;
    this.body.classList.toggle('waiting', on);
    if (on) {
      this.#feed();
      if (this.#waiting && current === this && !document.querySelector('dialog[open]')) requestAnimationFrame(() => { this.field?.focus({ preventScroll: true }); this.body.scrollTop = this.body.scrollHeight; });
    }
  }

  /** 標準入力をまとめて渡し、そこで終わりにする */
  feed(text) {
    this.#lines.push(...(text.match(/[^\n]*\n|[^\n]+$/g) ?? []));
    this.#ended = true;
    this.#feed();
  }

  #feed() {
    if (!this.#waiting || (!this.#lines.length && !this.#ended)) return;
    this.#waiting = false;
    java.input(this.id, this.#lines.shift() ?? '');
  }

  finish() {
    this.#flush();
    this.running = false;
    this.wait(false);
    this.field?.remove();
    this.#setTitle();
    workbench.refresh('console');
  }

  clear() { this.version++; this.log.replaceChildren(); this.#size = 0; }
  get text() { this.#flush(); return this.log.textContent; }
}

export function sourceFile(cls, file) {
  const pkg = cls.split('.').slice(0, -1).join('/');
  const tail = '/' + (pkg ? pkg + '/' : '') + file;
  return [...workspace.files.keys()].find((k) => k.endsWith(tail) && k.slice(0, -tail.length) === workspace.sourceOf(k));
}

const tool = (name, title, run, enabled = true, on = false) => h('button.tool', { title, disabled: !enabled, 'aria-pressed': String(on), onclick: run }, icon(name));
export const consoleView = {
  id: 'console', title: 'コンソール', icon: 'console', element: root,
  tools: () => [
    tool('stop', '終了', () => current?.onstop?.(), Boolean(current?.running && current.onstop)),
    tool('remove', '終了した起動を除去', () => { const i = pages.indexOf(current); pages.splice(i, 1); switchTo(pages[Math.min(i, pages.length - 1)]); }, Boolean(current && !current.running)),
    tool('removeAll', '終了したすべての起動を除去', () => { for (const p of pages.filter((x) => !x.running)) pages.splice(pages.indexOf(p), 1); switchTo(pages.includes(current) ? current : pages[pages.length - 1]); }, pages.some((p) => !p.running)),
    tool('clear', 'コンソールのクリア', () => current?.clear(), Boolean(current)),
    tool('lock', 'スクロール・ロック', () => { current.scrollLock = !current.scrollLock; workbench.refresh('console'); }, Boolean(current), current?.scrollLock),
    h('button.tool', { title: '選択されたコンソールの表示', disabled: !pages.length, onclick: (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      showMenu([...pages.map((p, i) => ({ label: `${i + 1} ${p.head.textContent}`, checked: p === current, run: () => p.show() })), '-', { label: 'コンソールを固定する', checked: locked, run: () => { locked = !locked; } }], r.left, r.bottom);
    } }, icon('console'), icon('menu', 'small')),
  ],
  shown: () => { if (current && !current.scrollLock) current.body.scrollTop = current.body.scrollHeight; },
};

function switchTo(p) {
  current = p ?? null;
  root.replaceChildren(p ? p.element : h('p.empty-note', {}, '現在表示するコンソールはありません。'));
  workbench.refresh('console');
}
root.replaceChildren(h('p.empty-note', {}, '現在表示するコンソールはありません。'));
root.addEventListener('contextmenu', (e) => {
  if (!current) return;
  e.preventDefault();
  const s = getSelection().toString();
  showMenu([{ label: 'コピー(C)', key: 'Ctrl+C', enabled: Boolean(s), run: () => navigator.clipboard?.writeText(s) }, { label: 'すべてコピー', run: () => navigator.clipboard?.writeText(current.text) }, '-', { label: 'クリア(E)', run: () => current.clear() }], e.clientX, e.clientY);
});
export const currentConsole = () => current;
export const consolePages = () => pages;
