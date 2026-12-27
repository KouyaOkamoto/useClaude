// 内部ブラウザーのページを、人の代わりに操作する。ラベルやボタンの文字など、画面に見えている名前で対象を選ぶ。
// 人にできないこと（隠れたボタンを押す、maxlength を超えて打つ）は、ここでもできないようにしておく。そうしないとテストにならない。
import { isSecret, plain as shown, secrets } from './mask.js';
import { web } from './web.js';

/** できない理由を、そのまま AI に返す */
export class Unable extends Error { constructor(message, code = 1, missing = false) { super(message); this.code = code; this.missing = missing; } }

const FIELDS = 'input:not([type=hidden],[type=submit],[type=button],[type=reset],[type=image]),textarea,select';
const BUTTONS = 'button,input[type=submit],input[type=button],input[type=reset],input[type=image],[role=button]';
const CLICKS = `${BUTTONS},a[href],area[href],input[type=checkbox],input[type=radio],summary,[onclick],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch]`;
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
export const squeeze = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
/** 「題名：」「題名 *」も「題名」で選べるように */
const plain = (s) => squeeze(s).replace(/[\s:：*＊]+$/, '');
const visible = (e) => e.checkVisibility({ visibilityProperty: true }) && e.getClientRects().length > 0;

// ------------------------------------------------------------------ 名前

/** 入力欄やスクリプトを除いた文字 */
function words(node) {
  if (node.nodeType === 3) return node.data;
  if (node.nodeType !== 1 || /^(select|textarea|script|style|button)$/.test(node.localName)) return '';
  return [...node.childNodes].map(words).join(node.localName === 'br' ? ' ' : '');
}

/** ラベルのない欄の、そばにある文字。「題名: <input>」や、表の見出しのセル。チェックとラジオは後ろの文字 */
function near(e) {
  const go = /^(checkbox|radio)$/.test(e.type) ? 'nextSibling' : 'previousSibling';
  for (let n = e[go]; n; n = n[go]) {
    if (n.nodeType === 1 && (n.matches(FIELDS) || n.matches(BUTTONS) || /^(br|label)$/.test(n.localName) || n.querySelector(FIELDS))) break;
    const s = plain(words(n));
    // チェックの後ろの文字は、チェックのもの
    if (s && go === 'previousSibling' && n.previousElementSibling?.matches('[type=checkbox],[type=radio]')) break;
    if (s) return s;
  }
  const cell = e.closest('td,dd');
  const s = plain(cell?.previousElementSibling ? words(cell.previousElementSibling) : '');
  return s;
}

/** 画面に見える名前。先頭がいちばんふさわしいもの */
function names(e) {
  const by = (e.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((id) => e.ownerDocument.getElementById(id)?.textContent ?? '').join(' ');
  const out = [e.getAttribute('aria-label'), by];
  if (e.matches(FIELDS)) out.push(...(e.labels?.length ? [...e.labels].map(words) : [near(e)]), e.placeholder, e.title);
  else out.push(e.localName === 'input' ? e.value || e.alt || { submit: '送信', reset: 'リセット' }[e.type] : e.innerText, ...[...e.querySelectorAll('img[alt]')].map((i) => i.alt), e.title);
  return [...new Set(out.map(plain).filter(Boolean))];
}

export function kind(e) {
  if (e.localName === 'select') return '選択';
  if (e.type === 'checkbox' && e.localName === 'input') return 'チェック';
  if (e.type === 'radio' && e.localName === 'input') return 'ラジオ';
  if (e.matches(FIELDS)) return '入力';
  if (e.matches('a[href],area[href],[role=link]')) return 'リンク';
  return e.matches(BUTTONS) ? 'ボタン' : '要素';
}
export const describe = (e) => `${kind(e)}「${(names(e)[0] ?? e.name ?? '') || e.id || e.localName}」`;

// ------------------------------------------------------------------ 選ぶ

/** text を含む、いちばん内側の要素。ちょうど同じものがあれば、それだけ */
function holders(doc, text) {
  const want = squeeze(text);
  const out = [];
  const visit = (e) => {
    if (/^(script|style|noscript|template|select)$/.test(e.localName) || !squeeze(e.textContent).includes(want)) return;
    const n = out.length;
    for (const c of e.children) visit(c);
    if (out.length === n && visible(e)) out.push(e);
  };
  if (doc.body) visit(doc.body);
  const same = out.filter((e) => squeeze(e.textContent) === want);
  return same.length ? same : out;
}

function css(doc, selector) {
  try { return [...doc.querySelectorAll(selector)]; } catch { throw new Unable(`CSS セレクターの書き方が違います: ${selector}`, 2); }
}

/** ファイルの欄は、見えないようにして、別のボタンから開く画面が多い */
const hiddenFile = (e) => e.type === 'file' && e.localName === 'input' && !visible(e);

/** 名前に合う要素をすべて。field: 入力欄だけ。隠れたファイルの欄は、名前がちょうど合うときだけ */
function matches(doc, name, { field = false, within = null } = {}) {
  let pool;
  let tiers;
  if (/^css=/.test(name)) {
    pool = css(doc, name.slice(4)).filter((e) => visible(e) || field && hiddenFile(e));
    tiers = [() => true];
  } else {
    pool = css(doc, field ? FIELDS : `${CLICKS},${FIELDS}`).filter((e) => visible(e) || field && hiddenFile(e));
    const want = plain(name);
    if (!want) throw new Unable('対象の名前が空です', 2);
    tiers = [(e) => names(e).includes(want), (e) => e.name === name || e.id === name, (e) => !hiddenFile(e) && names(e).some((n) => n.includes(want))];
  }
  if (within !== null) {
    // その文字のある行から外へたどって、最初に見つかる範囲で選ぶ。
    // 目印にした文字そのものは、名前の一部が合っていても選ばない（「編集確認用」という本の行で「編集」を押すとき）
    const close = new Set();
    for (const h of holders(doc, within)) {
      const others = pool.filter((e) => !e.contains(h) && !h.contains(e));
      for (let a = h.closest('tr,li,[role=row]') ?? h; a; a = a.parentElement) {
        const hit = tiers.map((t) => others.filter((e) => a.contains(e) && t(e))).find((x) => x.length);
        if (hit) { for (const e of hit) close.add(e); break; }
      }
      // <label> や、行全体がボタンのとき
      if (!close.size) for (const e of pool) if ((e.contains(h) || h.contains(e)) && tiers.some((t) => t(e))) close.add(e);
    }
    return [...close];
  }
  for (const t of tiers) { const hit = pool.filter(t); if (hit.length) return hit; }
  // addEventListener で押せるようにしただけの div などは、見分けられないので文字で選ぶ
  if (!field && within === null && !/^css=/.test(name)) return holders(doc, name).filter((e) => squeeze(e.textContent) === squeeze(name));
  return [];
}

function row(e) { const r = e.closest('tr,li,[role=row]'); return r ? `　…「${squeeze(r.innerText).slice(0, 50)}」の中` : ''; }

export function find(doc, name, { nth, ...o } = {}) {
  const list = matches(doc, name, o);
  if (!list.length) throw new Unable(`${o.field ? '入力欄' : '押せるもの'}が見つかりません: ${name}${o.within == null ? '' : `（「${o.within}」の近く）`}\n画面にあるものは look で確かめられます。`, 1, true);
  if (nth !== undefined) { if (!list[nth - 1]) throw new Unable(`${list.length} 個しかありません: ${name}`); return list[nth - 1]; }
  if (list.length > 1) throw new Unable(`「${name}」に合うものが ${list.length} 個あります。--in 同じ行の文字、または --nth 番号 で 1 つに決めてください:\n${list.slice(0, 20).map((e, i) => `  ${i + 1}. ${describe(e)}${row(e)}`).join('\n')}${list.length > 20 ? '\n  …' : ''}`, 2);
  return list[0];
}

/** 名前の一部だけで選んだときの注意。目当てのボタンが消えていて、似た名前の別のものを選んだのかもしれない */
export const loose = (e, name) => (/^css=/.test(name) || names(e).includes(plain(name)) || e.name === name || e.id === name || squeeze(e.textContent) === squeeze(name) ? [] : [`注意: 「${name}」にちょうど合うものがないので、名前の一部が合う${describe(e)}を選びました。`]);

/** 閉じた選択欄の選択肢は、欄が見えていれば数える */
const countable = (e) => visible(/^(option|optgroup)$/.test(e.localName) ? e.closest('select') ?? e : e);
export const count = (doc, name) => (/^css=/.test(name) ? css(doc, name.slice(4)).filter(countable).length : holders(doc, name).length);

/** --in の範囲の文字（省くとページ全体） */
export function textOf(doc, within = null) {
  if (within === null) return doc.body?.innerText ?? '';
  const areas = new Set(holders(doc, within).map((e) => e.closest('tr,li,[role=row],article,dl,fieldset,form,section,dialog') ?? e));
  if (areas.size !== 1) throw new Unable(areas.size ? `「${within}」のある場所が ${areas.size} か所あります。もっと詳しい文字にしてください` : `「${within}」が画面にありません`);
  return [...areas][0].innerText;
}

// ------------------------------------------------------------------ 操作

function ready(e) {
  if (e.matches(':disabled') || e.getAttribute('aria-disabled') === 'true') throw new Unable(`${describe(e)}は無効になっているので、操作できません`);
  e.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
}

/** ほかのものに覆われていないか */
function reachable(e) {
  const r = e.getClientRects()[0];
  const top = e.ownerDocument.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  if (!top || e.contains(top) || top.contains(e) || [...e.labels ?? []].some((l) => l.contains(top)) || e.localName === 'area') return;
  throw new Unable(`${describe(e)}は、ほかの要素（${top.localName}${top.id ? '#' + top.id : ''}「${squeeze(top.innerText).slice(0, 30)}」）に隠れていて押せません`);
}

export function click(e) {
  ready(e);
  reachable(e);
  const win = e.ownerDocument.defaultView;
  const r = e.getClientRects()[0];
  const o = { bubbles: true, cancelable: true, composed: true, view: win, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, detail: 1 };
  e.dispatchEvent(new win.PointerEvent('pointerdown', { ...o, buttons: 1, pointerType: 'mouse', isPrimary: true }));
  if (e.dispatchEvent(new win.MouseEvent('mousedown', { ...o, buttons: 1 }))) e.focus({ preventScroll: true });
  e.dispatchEvent(new win.PointerEvent('pointerup', { ...o, pointerType: 'mouse', isPrimary: true }));
  e.dispatchEvent(new win.MouseEvent('mouseup', o));
  // 新しいタブで開くものも、続けて操作できるように、このタブで開く
  const note = [];
  for (const t of [e.closest('a[target],area[target]'), e.type === 'submit' ? e.form : null]) {
    if (!t?.target || /^_(self|parent|top)$/i.test(t.target)) continue;
    const old = t.target;
    t.target = '_self';
    note.push('新しいタブで開く指定ですが、このタブで開きました。');
    setTimeout(() => { t.target = old; }, 0);
  }
  // SVG の中の要素には click() がない
  if (e.click) e.click(); else e.dispatchEvent(new win.MouseEvent('click', o));
  return note;
}

/** 欄に入れる。{ said: したこと, note } を返す。file(path) は、ファイルの欄に入れる File を返す */
export function fill(e, value, file) {
  ready(e);
  const win = e.ownerDocument.defaultView;
  const event = (type) => e.dispatchEvent(new win.Event(type, { bubbles: true }));
  const what = describe(e);
  const note = [];
  if (e.type === 'checkbox' || e.type === 'radio') {
    if (!/^(on|off)$/i.test(value) || (e.type === 'radio' && /^off$/i.test(value))) throw new Unable(`${what}の値は ${e.type === 'radio' ? 'on' : 'on か off'} にしてください`, 2);
    if (e.checked !== /^on$/i.test(value)) note.push(...click(e));
    return { said: `${what}を ${e.checked ? 'オン' : 'オフ'}`, note };
  }
  if (e.localName === 'select') {
    const options = [...e.options];
    const want = options.find((x) => squeeze(x.text) === squeeze(value)) ?? options.find((x) => x.value === value);
    if (!want) throw new Unable(`${what}に「${value}」はありません。選べるもの: ${options.map((x) => squeeze(x.text)).join(' / ')}`);
    if (want.disabled) throw new Unable(`${what}の「${value}」は選べないようになっています`);
    e.focus({ preventScroll: true });
    if (e.multiple ? !want.selected : e.selectedIndex !== want.index) { want.selected = true; event('input'); event('change'); }
    return { said: `${what}で「${squeeze(want.text)}」を選択`, note };
  }
  if (e.type === 'file') {
    const box = new win.DataTransfer();
    if (value) box.items.add(file(value));
    e.files = box.files;
    event('input');
    event('change');
    return { said: `${what}に ${value || '（なし）'}`, note };
  }
  if (e.readOnly) throw new Unable(`${what}は読み取り専用です`);
  let v = value;
  if (e.maxLength >= 0 && v.length > e.maxLength) {
    v = v.slice(0, e.maxLength);
    note.push(`${what}は maxlength=${e.maxLength} なので、${value.length} 文字のうち ${e.maxLength} 文字までしか入りません。`);
  }
  e.focus({ preventScroll: true });
  const proto = e.localName === 'textarea' ? win.HTMLTextAreaElement : win.HTMLInputElement;
  const key = (type) => e.dispatchEvent(new win.KeyboardEvent(type, { bubbles: true, cancelable: true, key: v.slice(-1) || 'Backspace' }));
  key('keydown');
  // フレームワークが value を差し替えていても、本来の値が変わるように
  Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(e, v);
  e.dispatchEvent(new win.InputEvent('input', { bubbles: true, data: v, inputType: 'insertText' }));
  key('keyup');
  event('change');
  if (v && !e.value) throw new Unable(`${what}（type=${e.type}）には「${value}」を入れられません${{ date: '。2026-12-31 の形で書いてください', time: '。13:45 の形で書いてください', 'datetime-local': '。2026-12-31T13:45 の形で書いてください', month: '。2026-12 の形で書いてください', number: '。数値だけの欄です' }[e.type] ?? ''}`);
  if (e.type === 'password') secrets.add(e.value); else if (!isSecret(e.name || e.id || '')) shown.add(e.value);
  return { said: `${what}に「${e.type === 'password' ? '＊'.repeat(e.value.length) : e.value}」`, note };
}

/**
 * draggable な要素をつかんで、別の場所に落とす（HTML のドラッグ＆ドロップ）。to は、落とす先に見える文字か css=
 */
export async function drag(doc, name, to, { nth, toNth } = {}) {
  const win = doc.defaultView;
  const choose = (list, what, n, option) => {
    if (n !== undefined) { if (!list[n - 1]) throw new Unable(`${list.length} 個しかありません: ${what}`); return list[n - 1]; }
    if (list.length > 1) throw new Unable(`「${what}」に合うものが ${list.length} 個あります。${option} 番号 で 1 つに決めてください:\n${list.slice(0, 20).map((e, i) => `  ${i + 1}. ${e.localName}「${squeeze(e.innerText).slice(0, 40)}」`).join('\n')}`, 2);
    return list[0];
  };
  const look = (text) => {
    if (/^css=/.test(text)) return css(doc, text.slice(4)).filter(visible);
    const named = css(doc, '[aria-label]').filter((e) => visible(e) && plain(e.getAttribute('aria-label')) === plain(text));
    return named.length ? named : holders(doc, text);
  };
  const found = look(name);
  if (!found.length) throw new Unable(`つかむものが見つかりません: ${name}\n画面にあるものは look で確かめられます。`, 1, true);
  const from = choose([...new Set(found.map((e) => e.closest('[draggable=true]')).filter(Boolean))], name, nth, '--nth');
  if (!from) throw new Unable(`「${name}」は、ドラッグできるもの（draggable）ではありません`);
  const places = look(to).filter((e) => !from.contains(e));
  if (!places.length) throw new Unable(`落とす先が見つかりません: ${to}`, 1, true);
  const target = choose(places, to, toNth, '--to-nth');
  ready(from);
  const data = new win.DataTransfer();
  const send = (e, type, cancelable) => {
    const r = e.getBoundingClientRect();
    return !e.dispatchEvent(new win.DragEvent(type, { bubbles: true, cancelable, composed: true, view: win, dataTransfer: data, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  };
  if (send(from, 'dragstart', true)) throw new Unable(`「${name}」のドラッグは、画面のほうで止められました`);
  await wait(50); // つかんだことを画面が覚えて、描き直すのを待つ
  let place = null;
  try {
    send(from, 'drag', true);
    // 列の全体を指したときは中の一覧に、列の見出しを指したときはすぐ下の一覧に落とす。見出しでなければ、隣は試さない（受け付けない列の代わりに、隣の列に落ちてしまう）
    const near = [target, ...target.querySelectorAll('*')];
    const title = target.closest('h1,h2,h3,h4,h5,h6,header,[role=heading]');
    if (title?.nextElementSibling) near.push(title.nextElementSibling, ...title.nextElementSibling.querySelectorAll('*'));
    for (const e of near.filter((x) => visible(x) && !from.contains(x)).slice(0, 100)) {
      send(e, 'dragenter', true);
      await wait(20);
      if (send(e, 'dragover', true)) { place = e; break; }
      send(e, 'dragleave', false);
    }
    if (!place) throw new Unable(`「${to}」には落とせません（dragover を受け付けませんでした）。落とす場所を css= で選ぶこともできます`);
    await wait(20);
    send(place, 'drop', true);
  } finally { send(from.isConnected ? from : doc.body, 'dragend', false); }
  return [`動かしました: 「${squeeze(from.innerText).slice(0, 40) || name}」を「${to}」へ`];
}

/** 出ていないものは、少し待って探し直す。自分では変わらないページなら待たない */
export async function appear(win, look, s = 5) {
  const end = performance.now() + s * 1000;
  for (;;) {
    try { return look(win.document); } catch (e) {
      if (!e.missing || performance.now() > end || !lively(win.document) && win.document.readyState === 'complete' && !web.active) throw e;
    }
    await wait(100);
  }
}

/** 欄で Enter を押す */
export function enter(e) {
  const win = e.ownerDocument.defaultView;
  const go = e.dispatchEvent(new win.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 13 }));
  if (go && e.form && e.localName === 'input') {
    const button = [...e.form.elements].find((x) => x.type === 'submit' || x.type === 'image');
    if (!button) e.form.requestSubmit(); else if (!button.disabled) button.click();
  }
  e.dispatchEvent(new win.KeyboardEvent('keyup', { bubbles: true, key: 'Enter', code: 'Enter', keyCode: 13 }));
}

// ------------------------------------------------------------------ 結果を待つ

/** 読み込みが終わったあとも、自分で変わることのあるページか（スクリプト、on… 属性、javascript:、自動の移動、中の別のページ） */
export function lively(doc) {
  return Boolean(doc.querySelector('script, iframe, frame, object, embed, meta[http-equiv="refresh" i], [href^="javascript:" i], [action^="javascript:" i], [formaction^="javascript:" i]'))
    || doc.evaluate('boolean(//@*[starts-with(translate(name(), "ON", "on"), "on")])', doc, null, XPathResult.BOOLEAN_TYPE, null).booleanValue;
}
/** 動いている途中の見た目（CSS の animation と transition） */
export const moving = (doc) => doc.getAnimations().some((a) => a.playState === 'running' || a.pending);
/** 自分では変わらないページで、押したあとに待つ時間 */
const CALM = 50;

/**
 * 操作して、画面が落ち着くまで待つ。通信・ダイアログ・入力チェックの記録を返す。
 * accept: confirm に OK と答える。answer: prompt に入れる文字
 */
export async function operate(win, action, { accept = false, answer = null, time = 30, quiet = 300 } = {}) {
  const said = [];
  const doc = win.document;
  const first = web.log.length;
  const start = performance.now();
  let leaving = false;
  web.asked = false;
  const leave = () => { leaving = true; };
  const invalid = (e) => said.push(`入力チェック: ${describe(e.target)}: ${e.target.validationMessage}`);
  // ページに差し込んである処理（web.js）が、alert などの代わりにこれを呼ぶ。本物のダイアログは、答えるまで IDE ごと止まる
  window.ideDialog = (type, message, initial) => {
    const reply = type === 'alert' ? undefined : type === 'confirm' ? accept || answer !== null : answer ?? (accept ? initial ?? '' : null);
    said.push(`${type} が出ました: 「${message}」${type === 'alert' ? '' : reply === false || reply === null ? ' → キャンセル（OK するなら --accept）' : type === 'confirm' ? ' → OK' : ` → 「${reply}」`}`);
    return reply;
  };
  win.addEventListener('beforeunload', leave);
  doc.addEventListener('invalid', invalid, true);
  // 移動したら、移動先のページで決める。読めないページは、長いほうで待つ
  const busyPage = () => { try { return lively(win.document); } catch { return true; } };
  let late = false;
  try {
    const value = await action();
    for (let last = performance.now(); ; await wait(40)) {
      const now = performance.now();
      const sent = web.log.length > first;
      let moved = true;
      let loading = false;
      try { moved = win.document !== doc; loading = win.document.readyState !== 'complete'; } catch { /* ほかのサイトに移った */ }
      if (web.active || loading) last = now;
      last = Math.max(last, web.last);
      // 移動が始まったのに画面が変わらないのは、ダウンロードや 204 のとき。要求が出るまでにも少しかかる
      const need = leaving && !moved ? (sent ? 1200 : 4000) : quiet > CALM && !busyPage() ? CALM : quiet;
      if (!web.active && !loading && now - last > need) break;
      if (now - start > time * 1000) { late = true; break; }
    }
    if (leaving && !late) { try { if (win.document === doc) said.push('画面は変わりませんでした（ダウンロードなど）。'); } catch { /* 同上 */ } }
    if (web.asked) said.push('「このサイトを離れますか」の確認が出るページでしたが、出さずに離れました。');
    return { value, said, late, requests: web.log.slice(first).filter((r) => !/^(style|script|image|font)$/.test(r.destination ?? '')) };
  } finally {
    delete window.ideDialog;
    try { win.removeEventListener('beforeunload', leave); } catch { /* 同上 */ }
    doc.removeEventListener('invalid', invalid, true);
  }
}

// ------------------------------------------------------------------ 画面にあるもの

export function outline(doc) {
  const lines = [];
  const same = new Map();
  for (const e of css(doc, `${FIELDS},${CLICKS}`)) {
    if (!visible(e) && !hiddenFile(e)) continue;
    const flags = [hiddenFile(e) && '隠れているファイルの欄', e.required && '必須', e.matches(':disabled') && '無効', e.readOnly && e.matches('input,textarea') && '読み取り専用', e.maxLength > 0 && `${e.maxLength} 文字まで`].filter(Boolean);
    const id = e.matches(FIELDS) && (e.name || e.id) ? ` (${e.name || e.id})` : '';
    let value = '';
    if (e.type === 'checkbox' || e.type === 'radio') value = e.checked ? ' = オン' : ' = オフ';
    else if (e.localName === 'select') value = ` = 「${[...e.selectedOptions].map((o) => squeeze(o.text)).join('、')}」（${[...e.options].slice(0, 15).map((o) => squeeze(o.text)).join(' / ')}${e.options.length > 15 ? ' / …' : ''}）`;
    else if (e.matches(FIELDS)) value = ` = 「${e.type === 'password' ? '＊'.repeat(e.value.length) : e.value}」`;
    const line = `[${kind(e)}] ${squeeze(names(e)[0] ?? '（名前なし）').slice(0, 60)}${id}${value}${flags.length ? `［${flags.join('・')}］` : ''}`;
    if (same.has(line)) same.get(line).n++; else { const x = { line, n: 1 }; same.set(line, x); lines.push(x); }
  }
  return lines.slice(0, 150).map(({ line, n }) => `  ${line}${n > 1 ? ` ×${n}（--in 同じ行の文字 で選ぶ）` : ''}`).join('\n') + (lines.length > 150 ? `\n  …ほか ${lines.length - 150} 個` : '');
}

export const fieldValue = (e) => (e.type === 'checkbox' || e.type === 'radio' ? (e.checked ? 'on' : 'off') : e.localName === 'select' ? [...e.selectedOptions].map((o) => squeeze(o.text)).join('、') : e.value);
export { wait };
