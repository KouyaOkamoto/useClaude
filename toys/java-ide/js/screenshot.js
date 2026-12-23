// 内部ブラウザーのスクリーンショット。
// 画面共有の許可を毎回求めないように、画素を写すのではなく、いまの DOM と CSS を SVG（foreignObject）に入れて、同じブラウザーに描き直させる。
// iframe は同じオリジンなので中を読める。SVG の中からは何も読み込めないので、画像・CSS・フォントはすべて中に埋め込む。
import { toOuter } from './web.js';

const XHTML = 'http://www.w3.org/1999/xhtml';
/** 描ける大きさの限り（Chrome の canvas） */
const SIDE = 16000;
const AREA = 120_000_000;
const ROOT = 'ide-shot-root';
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** @param win 撮るページの window。options: { full: ページ全体, bar: 上にアドレスと日時, scale } → { blob, width, height, missing: 埋め込めなかったもの } */
export async function capture(win, { full = false, bar = true, scale = Math.max(1, devicePixelRatio) } = {}) {
  const time = new Date();
  const url = toOuter(win.location.href);
  const page = await draw(win, full, new Set());
  const top = bar ? 36 : 0;
  scale = Math.min(scale, SIDE / page.width, SIDE / (page.height + top), Math.sqrt(AREA / (page.width * (page.height + top))));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(page.width * scale);
  canvas.height = Math.round((page.height + top) * scale);
  const c = canvas.getContext('2d');
  c.scale(scale, scale);
  c.fillStyle = '#fff';
  c.fillRect(0, 0, page.width, page.height + top);
  c.drawImage(page.image, 0, top, page.width, page.height);
  if (bar) header(c, page.width, top, url, time);
  const blob = await new Promise((r) => { canvas.toBlob(r, 'image/png'); });
  if (!blob) throw new Error('画像を作れませんでした（ページが大きすぎるようです）');
  return { blob, width: canvas.width, height: canvas.height, url, time, missing: [...page.missing] };
}

function header(c, width, height, url, time) {
  c.fillStyle = '#f0f2f4';
  c.fillRect(0, 0, width, height);
  c.fillStyle = '#c9ccd1';
  c.fillRect(0, height - 1, width, 1);
  c.font = '12px "Yu Gothic UI", "Meiryo", "Hiragino Sans", "Noto Sans CJK JP", sans-serif';
  c.textBaseline = 'middle';
  const date = stamp(time);
  const w = c.measureText(date).width;
  c.fillStyle = '#444';
  c.fillText(date, width - w - 10, height / 2);
  const field = width - w - 30;
  c.beginPath();
  c.roundRect(8, 6, Math.max(20, field), height - 13, 4);
  c.fillStyle = '#fff';
  c.fill();
  c.strokeStyle = '#c9ccd1';
  c.stroke();
  c.save();
  c.clip();
  c.fillStyle = '#1f2328';
  c.fillText(url, 16, height / 2);
  c.restore();
}

const two = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}/${two(d.getMonth() + 1)}/${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
/** 20261223-153000_books-detail.png */
export function fileName(url, d) {
  const u = new URL(url);
  const page = decodeURIComponent(u.pathname).split('/').filter(Boolean).slice(1).join('-').replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 60) || 'index';
  return `${stamp(d).replace(/[/:]/g, '').replace(' ', '-')}_${page}.png`;
}

// ------------------------------------------------------------------ ページ → 画像

async function draw(win, full, missing) {
  const { document: doc } = win;
  const root = doc.documentElement;
  if (root.namespaceURI !== XHTML) throw new Error('HTML のページだけ撮れます');
  const width = root.clientWidth || win.innerWidth;
  const view = win.innerHeight;
  if (!width || !view) throw new Error('ブラウザーのタブが画面に出ていないので、撮れません');
  // 後方互換モードでは、html の高さが中身の高さにならない
  const height = full ? Math.max(root.scrollHeight, doc.body?.scrollHeight ?? 0, view) : view;
  const [x, y] = full ? [0, 0] : [win.scrollX, win.scrollY];
  const embed = embedder(win, missing, view);
  const copy = await clone(win, embed, { y: win.scrollY, full, missing });

  // body の背景は、ふつうは画面全体に広がる。ここでは html が一番外側ではないので、自分で広げる
  const paint = (e) => { const s = win.getComputedStyle(e); return s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.backgroundImage !== 'none' ? s : null; };
  const own = paint(root);
  const back = own ?? (doc.body && paint(doc.body));
  let background = '';
  if (back) {
    background = `background:${await embed.css(back.background, doc.baseURI)};`;
    (own ? copy : copy.querySelector('body')).style.setProperty('background', 'none', 'important');
  }
  copy.classList.add(ROOT);
  // リンクの、もともとの見た目。ページの CSS にはどれにも負ける
  const links = copy.ownerDocument.createElement('style');
  links.textContent = ':where(a[href]){color:#0000ee;text-decoration:underline}';
  copy.prepend(links);
  const outer = doc.implementation.createHTMLDocument('').createElement('div');
  outer.setAttribute('style', `position:absolute;left:0;top:0;width:${width}px;height:${height}px;overflow:hidden;`);
  // 背景はページと一緒に動く。background-attachment: fixed なら動かない
  const fixed = back?.backgroundAttachment === 'fixed';
  const tall = Math.max(height, root.scrollHeight);
  outer.appendChild(outer.ownerDocument.createElement('div')).setAttribute('style', `position:absolute;left:${fixed ? 0 : -x}px;top:${fixed ? 0 : -y}px;width:${fixed ? width : Math.max(width, root.scrollWidth)}px;height:${fixed ? height : tall}px;${background}`);
  const inner = outer.appendChild(outer.ownerDocument.createElement('div'));
  // height:100% や、はみ出した中身が、もとの画面と同じになるように
  inner.setAttribute('style', `position:absolute;left:${-x}px;top:${-y}px;width:${width}px;height:${view}px;`);
  const base = win.getComputedStyle(root);
  copy.style.setProperty('display', base.display === 'block' ? 'flow-root' : base.display);
  inner.append(copy);

  const xml = new XMLSerializer().serializeToString(outer).replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject x="0" y="0" width="${width}" height="${height}">${xml}</foreignObject></svg>`;
  const image = new Image();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('ページを画像にできませんでした'));
    // blob: の URL にすると canvas から取り出せなくなる
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
  // 埋め込んだ画像とフォントは、onload のあとに出そろうことがある
  const scratch = document.createElement('canvas').getContext('2d');
  scratch.drawImage(image, 0, 0);
  await wait(60);
  return { image, width, height, missing };
}

const URLS = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')]*?))\s*\)/gi;

/** 読み込むものを data: に変える。同じものは 1 回だけ読む */
function embedder(win, missing, view) {
  // vh は、画像の高さではなく、もとの画面の高さで計算する。:root は、ここでは svg を指してしまう
  const adapt = (code) => code.replace(/(-?\d*\.?\d+)[sdl]?vh\b/gi, (m, n) => `${Number(n) * view / 100}px`).replace(/:root\b/g, `.${ROOT}`)
    // 画像の中のリンクは、リンクとして扱われない
    .replace(/:(?:-webkit-any-|any-)?link\b/g, '[href]');
  const cache = new Map();
  const data = (href) => {
    if (/^(data:|#)/.test(href)) return Promise.resolve(href);
    if (!cache.has(href)) {
      cache.set(href, (async () => {
        try {
          const r = await win.fetch(href);
          if (!r.ok) throw new Error(String(r.status));
          const blob = await r.blob();
          return await new Promise((resolve, reject) => { const f = new FileReader(); f.onload = () => resolve(f.result); f.onerror = reject; f.readAsDataURL(blob); });
        } catch {
          missing.add(toOuter(href));
          return null;
        }
      })());
    }
    return cache.get(href);
  };
  const text = async (href) => {
    try {
      const r = await win.fetch(href);
      if (r.ok) return await r.text();
    } catch { /* 下で数える */ }
    missing.add(toOuter(href));
    return '';
  };
  /** CSS の中の @import と url(…) を埋め込む */
  const css = async (code, base, depth = 0) => {
    // 画像を埋め込む前に。あとだと、画像のデータまで書き換えてしまう
    code = adapt(code.replace(/\/\*[\s\S]*?\*\//g, ''));
    const imports = [...code.matchAll(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?\s*([^;]*);/gi)];
    for (const m of imports) {
      const href = new URL(m[2], base).href;
      const inner = depth < 5 ? await css(await text(href), href, depth + 1) : '';
      code = code.replace(m[0], () => (m[3].trim() ? `@media ${m[3]}{${inner}}` : inner));
    }
    const urls = new Map();
    for (const m of code.matchAll(URLS)) {
      const u = m[1] ?? m[2] ?? m[3];
      if (u && !/^(data:|#)/.test(u) && !urls.has(m[0])) urls.set(m[0], new URL(u, base).href);
    }
    await Promise.all([...urls].map(async ([k, href]) => urls.set(k, `url("${await data(href) ?? 'data:,'}")`)));
    return code.replace(URLS, (m) => urls.get(m) ?? m);
  };
  return { data, text, css };
}

async function clone(win, embed, { y, full, missing }) {
  const { document: doc } = win;
  const root = doc.documentElement;
  // 別の文書に写す。同じ文書の中だと、写した画像やスクリプトが動き出してしまう
  const copy = doc.implementation.createHTMLDocument('').importNode(root, true);
  const from = [root, ...root.querySelectorAll('*')];
  const to = [copy, ...copy.querySelectorAll('*')];
  const jobs = [];
  const gone = [];
  const replace = (a, b, src) => {
    // もとの要素に付いていたクラスや大きさのまま、画像に差し替える
    const img = b.ownerDocument.createElement('img');
    for (const { name, value } of a.attributes) if (/^(id|class|style)$/.test(name)) img.setAttribute(name, value);
    const s = win.getComputedStyle(a);
    img.style.width = s.width;
    img.style.height = s.height;
    // iframe には、CSS に書いていなくても枠が付いている
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) for (const k of ['Width', 'Style', 'Color']) img.style[`border${side}${k}`] = s[`border${side}${k}`];
    // 色を決めていない iframe の枠は、文字の色ではなく灰色で描かれる
    if (a.localName === 'iframe' && s.borderTopStyle === 'inset' && s.borderTopColor === s.color) img.style.borderColor = '#eee';
    img.style.boxSizing = s.boxSizing;
    if (src) img.src = src;
    b.replaceWith(img);
  };

  from.forEach((a, i) => {
    const b = to[i];
    for (const { name } of [...b.attributes]) if (!/^[\p{L}_][\p{L}\p{N}_.-]*(:[\p{L}_][\p{L}\p{N}_.-]*)?$/u.test(name) || /^on/i.test(name)) b.removeAttribute(name);
    if (b.hasAttribute('style')) jobs.push(embed.css(b.getAttribute('style'), doc.baseURI).then((s) => b.setAttribute('style', s)));
    if (!(a instanceof win.HTMLElement)) {
      if (a.localName === 'image' && a.href?.baseVal && !a.href.baseVal.startsWith('data:')) jobs.push(embed.data(new URL(a.href.baseVal, doc.baseURI).href).then((d) => { b.removeAttribute('xlink:href'); b.setAttribute('href', d ?? ''); }));
      return;
    }
    switch (a.localName) {
      case 'script': case 'noscript': case 'template': case 'base': case 'meta': case 'title': case 'object': case 'embed': gone.push(b); return;
      case 'link':
        if (!a.relList.contains('stylesheet') || a.disabled || a.relList.contains('alternate')) { gone.push(b); return; }
        jobs.push(embed.text(a.href).then((s) => embed.css(s, a.href)).then((s) => style(b, s, a.media)));
        return;
      case 'style': {
        // スクリプトが規則だけを足したものは、文字としては空になっている
        const code = a.textContent.trim() ? a.textContent : [...a.sheet?.cssRules ?? []].map((r) => r.cssText).join('\n');
        jobs.push(embed.css(code, doc.baseURI).then((s) => { b.textContent = s; }));
        return;
      }
      case 'source': if (a.parentNode.localName === 'picture') gone.push(b); return;
      case 'img': {
        b.removeAttribute('srcset');
        b.removeAttribute('loading');
        const src = a.currentSrc || a.src;
        // 読み込めていない画像は、代わりの文字（alt）が出たままにする
        if (!src || !a.complete || !a.naturalWidth) { if (src && src.startsWith('data:')) return; b.setAttribute('src', src ? 'data:,' : ''); return; }
        jobs.push(still(a, embed, src).then((d) => b.setAttribute('src', d ?? 'data:,')));
        return;
      }
      case 'canvas': { let d = ''; try { d = a.toDataURL(); } catch { /* ほかのサイトの画像を描いた canvas */ } replace(a, b, d); return; }
      case 'video': { const c = document.createElement('canvas'); [c.width, c.height] = [a.videoWidth || 1, a.videoHeight || 1]; let d = ''; try { c.getContext('2d').drawImage(a, 0, 0); d = c.toDataURL(); } catch { /* 同上 */ } replace(a, b, d); return; }
      case 'iframe': {
        const size = a.getBoundingClientRect();
        let inner = null;
        try { inner = a.contentDocument?.body && size.width > 1 && size.height > 1 ? a.contentWindow : null; } catch { /* ほかのサイト */ }
        if (!inner) { replace(a, b, ''); return; }
        jobs.push(draw(inner, false, missing).then(({ image, width, height }) => {
          const c = document.createElement('canvas');
          [c.width, c.height] = [width * 2, height * 2];
          c.getContext('2d').drawImage(image, 0, 0, c.width, c.height);
          replace(a, b, c.toDataURL());
        }).catch(() => replace(a, b, '')));
        return;
      }
      // 入力した値は属性には出ないので、書き写す
      case 'input':
        if (a.type === 'checkbox' || a.type === 'radio') b.toggleAttribute('checked', a.checked);
        else if (a.type !== 'file') b.setAttribute('value', a.value);
        b.removeAttribute('autofocus');
        return;
      case 'textarea': b.textContent = a.value; return;
      case 'option': b.toggleAttribute('selected', a.selected); return;
      default:
    }
    if (a === root || a === doc.body) return;
    // 中でスクロールしている要素は、見えていた位置までずらす
    if (a.scrollTop || a.scrollLeft) for (const c of b.children) if (c.style) c.style.translate = `${-a.scrollLeft}px ${-a.scrollTop}px`;
    // position: sticky で貼り付いているぶん
    if (!full && y && win.getComputedStyle(a).position === 'sticky') {
      const now = a.getBoundingClientRect().top;
      const old = a.getAttribute('style');
      a.style.setProperty('position', 'relative', 'important');
      a.style.setProperty('top', '0', 'important');
      const natural = a.getBoundingClientRect().top;
      if (old === null) a.removeAttribute('style'); else a.setAttribute('style', old);
      b.style.setProperty('position', 'relative', 'important');
      b.style.setProperty('top', `${now - natural}px`, 'important');
    }
  });
  await Promise.all(jobs);
  // adoptedStyleSheets（スクリプトで付けた CSS）
  for (const s of doc.adoptedStyleSheets ?? []) {
    const e = copy.ownerDocument.createElement('style');
    e.textContent = await embed.css([...s.cssRules].map((r) => r.cssText).join('\n'), doc.baseURI);
    copy.append(e);
  }
  for (const e of gone) e.remove();
  const comments = copy.ownerDocument.createTreeWalker(copy, NodeFilter.SHOW_COMMENT);
  const list = [];
  while (comments.nextNode()) list.push(comments.currentNode);
  for (const c of list) c.remove();
  return copy;
}

function style(old, code, media) {
  const s = old.ownerDocument.createElement('style');
  if (media) s.media = media;
  s.textContent = code;
  old.replaceWith(s);
}

/** 表示中の画像そのもの。取り直すと、そのつど変わる画像では別のものになってしまう */
async function still(img, embed, src) {
  try {
    const c = document.createElement('canvas');
    [c.width, c.height] = [img.naturalWidth, img.naturalHeight];
    if (/\.svg([?#]|$)|^data:image\/svg/i.test(src)) return await embed.data(src);
    c.getContext('2d').drawImage(img, 0, 0);
    return c.toDataURL();
  } catch {
    return embed.data(src);
  }
}
