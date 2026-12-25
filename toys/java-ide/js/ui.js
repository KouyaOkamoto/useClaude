// 画面の部品（要素づくり・アイコン・メニュー・ダイアログ・仕切り）。Eclipse の見た目に合わせているが、アイコンはすべて自作。

export function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const e = document.createElement(name || 'div');
  if (classes.length) e.className = classes.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className += ' ' + v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return e;
}

// ------------------------------------------------------------------ アイコン（16×16）

const B = '#3b78c4', G = '#3c9a4b', O = '#c98a1b', R = '#cc3b3b', P = '#8a56b5', K = '#7a8594';
const page = (extra = '', c = K) => `<path d="M3.5 1.5h6l3 3v10h-9z" fill="var(--icon-paper)" stroke="${c}"/><path d="M9.5 1.5v3h3" fill="none" stroke="${c}"/>${extra}`;
const ball = (c, t) => `<circle cx="8" cy="8" r="6" fill="${c}"/><text x="8" y="11.2" font-size="9" font-weight="700" text-anchor="middle" fill="#fff" font-family="sans-serif">${t}</text>`;
const folder = (c = O, extra = '') => `<path d="M1.5 3.5h4.5l1.5 2h7v8h-13z" fill="${c}" fill-opacity=".35" stroke="${c}"/>${extra}`;
const cyl = (c = B) => `<path d="M2.5 3.5v9c0 1 2.5 2 5.5 2s5.5-1 5.5-2v-9" fill="${c}" fill-opacity=".25" stroke="${c}"/><ellipse cx="8" cy="3.5" rx="5.5" ry="2" fill="${c}" fill-opacity=".45" stroke="${c}"/><path d="M2.5 8c0 1 2.5 2 5.5 2s5.5-1 5.5-2" fill="none" stroke="${c}"/>`;
const letter = (t, c, size = 7) => `<text x="8" y="12" font-size="${size}" font-weight="700" text-anchor="middle" fill="${c}" font-family="sans-serif">${t}</text>`;
const play = (c = G) => `<circle cx="8" cy="8" r="6.5" fill="${c}"/><path d="M6.3 4.8v6.4l5-3.2z" fill="#fff"/>`;
const bug = (c = G) => `<ellipse cx="8" cy="9" rx="3.4" ry="4.5" fill="${c}"/><circle cx="8" cy="4" r="2" fill="${c}"/><path d="M4.8 7 2 5.5M4.6 9.2H1.5M4.9 11.2 2.4 13M11.2 7 14 5.5M11.4 9.2h3.1M11.1 11.2l2.5 1.8" stroke="${c}" stroke-width="1.2" fill="none"/><path d="M8 5.5v8" stroke="#fff" stroke-opacity=".6"/>`;
const arrow = (d) => `<path d="${d}" fill="none" stroke="${O}" stroke-width="1.8"/>`;
const server = (c = K) => `<rect x="2.5" y="2.5" width="11" height="4.5" rx="1" fill="${c}" fill-opacity=".25" stroke="${c}"/><rect x="2.5" y="9" width="11" height="4.5" rx="1" fill="${c}" fill-opacity=".25" stroke="${c}"/><circle cx="5" cy="4.8" r="1" fill="${G}"/><circle cx="5" cy="11.3" r="1" fill="${G}"/>`;
const ICONS = {
  project: folder(B, `<path d="M9 9h5v5H9z" fill="var(--icon-paper)" stroke="${B}"/><text x="11.5" y="13.2" font-size="5.5" font-weight="700" text-anchor="middle" fill="${B}" font-family="sans-serif">J</text>`),
  webproject: folder(B, `<circle cx="11.3" cy="11" r="3.4" fill="#cfe6ff" stroke="${B}"/><path d="M8 11h6.6M11.3 7.6c-2 2-2 5 0 6.8c2-2 2-5 0-6.8" fill="none" stroke="${B}" stroke-width=".8"/>`),
  source: folder(O, `<path d="M6 8h4v4H6z" fill="#fff" stroke="${O}"/><path d="M8 7v6M5 10h6" stroke="${O}" stroke-width=".8"/>`),
  package: `<path d="M2.5 2.5h11v11h-11z" fill="#f3dcae" stroke="${O}"/><path d="M8 2.5v11M2.5 8h11" stroke="${O}" stroke-width="1.6"/>`,
  packageEmpty: `<path d="M2.5 2.5h11v11h-11z" fill="none" stroke="${O}"/><path d="M8 2.5v11M2.5 8h11" stroke="${O}"/>`,
  folder: folder(),
  library: `<path d="M2.5 2.5h3v11h-3zM6.5 2.5h3v11h-3zM10.3 3l2.8-.6 2 10.6-2.8.6z" fill="${B}" fill-opacity=".35" stroke="${B}"/>`,
  jar: page(`<path d="M5.5 7.5h5v5h-5z" fill="${O}" fill-opacity=".4" stroke="${O}"/><path d="M7 6v1.5M9 6v1.5" stroke="${O}"/>`),
  java: page(letter('J', B, 8.5), B), class: ball(G, 'C'), interface: ball(P, 'I'), enum: ball(O, 'E'), record: ball(G, 'R'), annotation: ball(O, '@'),
  jsp: page(letter('JSP', G, 5), G), html: page(letter('‹›', B, 8), B), css: page(letter('#', P, 8), P), js: page(letter('JS', O, 6), O), xml: page(letter('X', O, 7), O),
  sql: page(letter('SQL', B, 5), B), text: page('<path d="M5.5 7h5M5.5 9h5M5.5 11h3.5" stroke="#8b95a3"/>'), image: page(`<path d="M5 12l2.5-3.5L9 10.5l1-1 1.5 2.5z" fill="${G}"/>`), file: page(),
  method: `<circle cx="8" cy="8" r="4" fill="${G}"/>`, methodPrivate: `<rect x="4.5" y="4.5" width="7" height="7" fill="${R}"/>`, methodProtected: `<path d="M8 3.5 12.5 8 8 12.5 3.5 8z" fill="${O}"/>`, methodDefault: `<path d="M8 4l4 7.5H4z" fill="${B}"/>`,
  field: `<circle cx="8" cy="8" r="3.6" fill="none" stroke="${G}" stroke-width="1.6"/>`, fieldPrivate: `<rect x="4.8" y="4.8" width="6.4" height="6.4" fill="none" stroke="${R}" stroke-width="1.6"/>`, variable: `<circle cx="8" cy="8" r="3.6" fill="none" stroke="${B}" stroke-width="1.6"/>`, imports: `<path d="M3 4h7M3 8h7M3 12h7" stroke="${O}" stroke-width="1.5"/><path d="M11 6l3 2-3 2z" fill="${B}"/>`,
  new: page(`<path d="M11 8.5v6M8 11.5h6" stroke="${G}" stroke-width="2"/>`), save: `<path d="M2.5 2.5h9.5l1.5 1.5v9.5h-11z" fill="${B}" fill-opacity=".35" stroke="${B}"/><path d="M5 2.5h5.5v4H5z" fill="var(--icon-paper)" stroke="${B}"/><path d="M4.5 9.5h7v4h-7z" fill="var(--icon-paper)" stroke="${B}"/>`,
  saveAll: `<path d="M4.5 1.5h8l1.5 1.5v8h-2" fill="none" stroke="${B}"/><path d="M1.5 4.5h8.5l1.5 1.5v8.5h-10z" fill="${B}" fill-opacity=".35" stroke="${B}"/><path d="M4 4.5h4.5V8H4z" fill="var(--icon-paper)" stroke="${B}"/>`,
  run: play(), debug: bug(), stop: `<rect x="3" y="3" width="10" height="10" rx="1" fill="${R}"/>`, server: server(), serverRun: server() + `<path d="M8.5 6.5v8l6-4z" fill="${G}"/>`,
  resume: `<path d="M2.5 3h2.5v10H2.5z" fill="${O}"/><path d="M6.5 3v10l7-5z" fill="${G}"/>`, into: arrow('M2 3.5h6.5v6M5.8 7.5l2.7 3 2.7-3') + `<circle cx="8.5" cy="13.5" r="1.5" fill="${B}"/>`, over: arrow('M2.5 9c0-6 9-6 9 0M9 7l2.5 2.5L14 7') + `<circle cx="7" cy="12.5" r="1.5" fill="${B}"/>`, out: arrow('M7 12V4M4.3 6.5 7 3.5l2.7 3') + `<circle cx="7" cy="14" r="1.5" fill="${B}"/>`, skip: `<circle cx="8" cy="8" r="4" fill="${B}" fill-opacity=".5"/><path d="M2 14 14 2" stroke="${R}" stroke-width="1.6"/>`,
  breakpoint: `<circle cx="8" cy="8" r="4.5" fill="${B}"/>`, breakpoints: `<circle cx="5.5" cy="5.5" r="3.5" fill="${B}"/><circle cx="10.5" cy="10.5" r="3.5" fill="${B}" fill-opacity=".6"/>`,
  variables: `<text x="8" y="12" font-size="10" font-style="italic" text-anchor="middle" fill="${B}" font-family="serif">x=</text>`, thread: `<path d="M5 2v12M8 2v12M11 2v12" stroke="${K}" stroke-width="1.4"/>`, frame: `<path d="M3 4h10M3 8h10M3 12h10" stroke="${B}" stroke-width="2"/>`,
  explorer: `<path d="M4 2.5v10h4M4 6.5h4" fill="none" stroke="${K}"/><path d="M2 1.5h4v3H2zM8 5h5v3H8zM8 11h5v3H8z" fill="${O}" fill-opacity=".5" stroke="${O}"/>`, outline: `<path d="M3 3h2M3 8h2M3 13h2" stroke="${G}" stroke-width="2.5"/><path d="M7 3h7M7 8h7M7 13h7" stroke="${K}" stroke-width="1.3"/>`,
  problems: `<path d="M2.5 2.5h11v11h-11z" fill="var(--icon-paper)" stroke="${K}"/><circle cx="5.5" cy="6" r="1.7" fill="${R}"/><path d="M5.5 9l2 3h-4z" fill="${O}"/><path d="M8.5 6h4M8.5 11h4" stroke="${K}"/>`, console: `<rect x="1.5" y="2.5" width="13" height="10" rx="1" fill="${B}" fill-opacity=".2" stroke="${B}"/><path d="M4 5.5l2 2-2 2M7.5 10h4" stroke="${B}" fill="none" stroke-width="1.3"/>`,
  claude: `<path d="M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2M5.5 2l5 12M10.5 2l-5 12" stroke="#d97757" stroke-width="1.3" stroke-linecap="round" fill="none"/>`,
  testOk: `<circle cx="8" cy="8" r="6" fill="${G}"/><path d="M4.8 8.2l2.3 2.4 4.2-5" fill="none" stroke="#fff" stroke-width="1.7"/>`, testFail: `<circle cx="8" cy="8" r="6" fill="${B}"/><path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="#fff" stroke-width="1.7"/>`, testError: `<circle cx="8" cy="8" r="6" fill="${R}"/><path d="M8 4.3v4.6M8 10.3v1.7" stroke="#fff" stroke-width="1.9"/>`,
  testSkip: `<circle cx="8" cy="8" r="5.5" fill="none" stroke="${K}" stroke-width="1.4"/><path d="M4.5 11.5l7-7" stroke="${K}" stroke-width="1.4"/>`, testRun: `<circle cx="8" cy="8" r="5.5" fill="none" stroke="${B}" stroke-width="1.6" stroke-dasharray="4 2"/>`, testNone: `<circle cx="8" cy="8" r="5.5" fill="none" stroke="${K}" stroke-width="1.2"/>`,
  testRerun: `<path d="M2 2.5v9l7-4.5z" fill="${G}"/><path d="M9.5 9.5l4.5 4.5M14 9.5l-4.5 4.5" stroke="${R}" stroke-width="1.7"/>`, junit: `<path d="M9 2v8.5a2.7 2.7 0 0 1-5.4 0" fill="none" stroke="${R}" stroke-width="2.2"/><path d="M11 9.5l1.5 1.8 2.5-3.5" fill="none" stroke="${G}" stroke-width="1.8"/>`,
  servers: server(B), terminal: `<rect x="1.5" y="2.5" width="13" height="11" rx="1" fill="#1e1e1e" stroke="${K}"/><path d="M4 5.5l2 2-2 2M7.5 10h4" stroke="#eee" fill="none" stroke-width="1.3"/>`, database: cyl(), databaseOff: cyl(K), schema: cyl(O), table: `<path d="M2.5 3.5h11v9h-11z" fill="var(--icon-paper)" stroke="${B}"/><path d="M2.5 3.5h11v3h-11z" fill="${B}" fill-opacity=".5"/><path d="M6 3.5v9M10 3.5v9M2.5 9.5h11" stroke="${B}" stroke-width=".8"/>`, view: `<path d="M2.5 3.5h11v9h-11z" fill="none" stroke="${P}" stroke-dasharray="2 1"/><path d="M4 8h8" stroke="${P}"/>`, column: `<path d="M5.5 2.5h5v11h-5z" fill="${B}" fill-opacity=".25" stroke="${B}"/>`, key: `<circle cx="5" cy="8" r="3" fill="none" stroke="${O}" stroke-width="1.7"/><path d="M8 8h6.5M12 8v3" stroke="${O}" stroke-width="1.7"/>`,
  result: `<path d="M2.5 2.5h11v11h-11z" fill="var(--icon-paper)" stroke="${G}"/><path d="M2.5 6h11M2.5 9.5h11M6.5 2.5v11" stroke="${G}"/>`, web: `<circle cx="8" cy="8" r="6" fill="#cfe6ff" stroke="${B}"/><path d="M2 8h12M8 2c-3.5 3.5-3.5 8.5 0 12c3.5-3.5 3.5-8.5 0-12" fill="none" stroke="${B}"/>`,
  error: `<circle cx="8" cy="8" r="6" fill="${R}"/><path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="#fff" stroke-width="1.7"/>`, warning: `<path d="M8 2l6.5 11.5h-13z" fill="#e9b53a" stroke="#b9862a"/><path d="M8 6v4M8 11.2v1.3" stroke="#5a3d00" stroke-width="1.5"/>`, info: ball(B, 'i'), question: ball(B, '?'),
  search: `<circle cx="7" cy="7" r="4" fill="${B}" fill-opacity=".2" stroke="${B}" stroke-width="1.5"/><path d="M10 10l4 4" stroke="${O}" stroke-width="2"/>`, refresh: `<path d="M13 8a5 5 0 1 1-1.5-3.5M13 2v3.5H9.5" fill="none" stroke="${G}" stroke-width="1.5"/>`, back: `<path d="M9 3 4 8l5 5M4 8h10" fill="none" stroke="${B}" stroke-width="1.7"/>`, forward: `<path d="M7 3l5 5-5 5M12 8H2" fill="none" stroke="${B}" stroke-width="1.7"/>`,
  clear: page(`<path d="M7 8l6 6M13 8l-6 6" stroke="${R}" stroke-width="1.5"/>`), remove: `<path d="M4 4l8 8M12 4l-8 8" stroke="${K}" stroke-width="2"/>`, removeAll: `<path d="M2.5 5l6 6M8.5 5l-6 6M8 5l6 6M14 5l-6 6" stroke="${K}" stroke-width="1.5"/>`, lock: `<path d="M3.5 7.5h9v6h-9z" fill="${O}" fill-opacity=".5" stroke="${O}"/><path d="M5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5" fill="none" stroke="${O}" stroke-width="1.3"/>`,
  collapse: `<path d="M4.5 4.5h9v9h-9z" fill="none" stroke="${K}"/><path d="M2.5 11V2.5H11M6.5 9h5" fill="none" stroke="${B}"/>`, link: `<path d="M2 5.5h9M8.5 3l3 2.5-3 2.5M14 10.5H5M7.5 8l-3 2.5 3 2.5" fill="none" stroke="${O}" stroke-width="1.3"/>`, clean: `<path d="M10 2 7.5 8M4 8.5h7l1 5.5H2.5z" fill="${O}" fill-opacity=".4" stroke="${O}"/>`, import: folder(O, `<path d="M8 7v5M5.8 10 8 12.5l2.2-2.5" fill="none" stroke="${G}" stroke-width="1.5"/>`), export: folder(O, `<path d="M8 12.5v-5M5.8 9.5 8 7l2.2 2.5" fill="none" stroke="${B}" stroke-width="1.5"/>`),
  delete: `<path d="M3.5 4.5h9l-1 10h-7z" fill="${R}" fill-opacity=".15" stroke="${R}"/><path d="M2 4.5h12M6 2.5h4" stroke="${R}" stroke-width="1.3"/>`, settings: `<circle cx="8" cy="8" r="4.5" fill="none" stroke="${K}" stroke-width="2.5" stroke-dasharray="2.2 1.330"/><circle cx="8" cy="8" r="3" fill="none" stroke="${K}" stroke-width="1.5"/>`, publish: server() + `<path d="M12 14.5v-6M9.5 11 12 8.5l2.5 2.5" fill="none" stroke="${B}" stroke-width="1.5"/>`, servlet: ball(B, 'S'), welcome: `<path d="M2 8l6-5.5L14 8M4 7v6.5h8V7" fill="#f3dcae" stroke="${O}" stroke-width="1.3"/>`,
  camera: `<path d="M1.5 4.5h3l1.2-2h4.6l1.2 2h3v9h-13z" fill="${B}" fill-opacity=".25" stroke="${B}"/><circle cx="8" cy="8.7" r="2.7" fill="var(--icon-paper)" stroke="${B}" stroke-width="1.4"/>`,
  splitRight: `<path d="M1.5 2.5h13v11h-13z" fill="var(--icon-paper)" stroke="${K}"/><path d="M8 2.5h6.5v11H8z" fill="${B}" fill-opacity=".35" stroke="${B}"/>`, splitDown: `<path d="M1.5 2.5h13v11h-13z" fill="var(--icon-paper)" stroke="${K}"/><path d="M1.5 8h13v5.5h-13z" fill="${B}" fill-opacity=".35" stroke="${B}"/>`,
  perspective: `<path d="M1.5 2.5h13v11h-13z" fill="var(--icon-paper)" stroke="${K}"/><path d="M1.5 5h13M6 5v8.5M6 10h8.5" stroke="${K}"/><path d="M1.5 2.5h13V5h-13z" fill="${B}" fill-opacity=".6"/>`, menu: `<path d="M3 6l5 5 5-5" fill="none" stroke="${K}" stroke-width="1.5"/>`, close: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" stroke-width="1.3"/>', max: `<path d="M3.5 3.5h9v9h-9z" fill="none" stroke="${K}"/><path d="M3.5 5h9" stroke="${K}" stroke-width="2"/>`,
};
export const APP_ICON = `<rect x="1" y="1" width="14" height="14" rx="3.5" fill="#3b4a7a"/><path d="M4.5 5.5h7M4.5 8h7M4.5 10.5h7" stroke="#ffd27a" stroke-width="1.4"/>`;
ICONS.app = APP_ICON;

export function icon(name, extra = '') {
  const s = document.createElement('span');
  s.className = 'icon ' + extra;
  s.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">${ICONS[name] ?? ICONS.file}</svg>`;
  return s;
}

export function fileIcon(path) {
  const name = path.split('/').pop();
  const ext = /\.([^.]+)$/.exec(name)?.[1].toLowerCase();
  return { java: 'java', jsp: 'jsp', jspf: 'jsp', html: 'html', htm: 'html', css: 'css', js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', xml: 'xml', tld: 'xml', xsd: 'xml', sql: 'sql', jar: 'jar', png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', svg: 'image', webp: 'image', ico: 'image', txt: 'text', md: 'text', properties: 'text', csv: 'text', json: 'text', log: 'text', yml: 'text' }[ext] ?? 'file';
}

// ------------------------------------------------------------------ メニュー

let openMenus = [];
export function closeMenus(from = 0) {
  for (const m of openMenus.splice(from)) m.remove();
  if (!openMenus.length) document.querySelector('.menubar .open')?.classList.remove('open');
}
document.addEventListener('pointerdown', (e) => { if (openMenus.length && !e.target.closest('.menu, .menubar')) closeMenus(); }, true);
window.addEventListener('blur', () => closeMenus());

/** items: { label, icon, key, run, enabled, checked, items } または '-' */
export function showMenu(items, x, y, level = 0) {
  closeMenus(level);
  const menu = h('div.menu', { role: 'menu', tabindex: '-1' });
  const list = items.filter((it, i, all) => it && (it !== '-' || (i > 0 && all[i - 1] !== '-' && i < all.length - 1)));
  for (const it of list) {
    if (it === '-') { menu.append(h('hr')); continue; }
    const row = h('div.item', { role: it.checked === undefined ? 'menuitem' : 'menuitemcheckbox', 'aria-disabled': it.enabled === false ? 'true' : null, 'aria-checked': it.checked === undefined ? null : String(it.checked), tabindex: '-1' },
      it.checked ? h('span.icon', {}, '✓') : it.icon ? icon(it.icon) : h('span.icon'), h('span.label', {}, it.label), h('span.key', {}, it.items ? '▸' : it.key ?? ''));
    const enter = () => {
      closeMenus(level + 1);
      for (const o of menu.querySelectorAll('.on')) o.classList.remove('on');
      row.classList.add('on');
      if (it.items && it.enabled !== false) {
        const r = row.getBoundingClientRect();
        showMenu(typeof it.items === 'function' ? it.items() : it.items, r.right - 3, r.top - 4, level + 1);
      }
    };
    row.addEventListener('pointerenter', enter);
    row.addEventListener('click', () => {
      if (it.enabled === false) return;
      if (it.items) { enter(); return; }
      closeMenus();
      it.run?.();
    });
    menu.append(row);
  }
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  const parent = level ? openMenus[level - 1].getBoundingClientRect() : null;
  menu.style.left = Math.max(2, x + r.width > innerWidth ? (parent ? parent.left - r.width + 3 : innerWidth - r.width - 4) : x) + 'px';
  menu.style.top = Math.max(2, Math.min(y, innerHeight - r.height - 4)) + 'px';
  openMenus.push(menu);
  if (level === 0) menu.focus({ preventScroll: true });
  menu.addEventListener('keydown', (e) => {
    const rows = [...menu.querySelectorAll('.item')];
    const at = rows.findIndex((x) => x.classList.contains('on'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      rows[at]?.classList.remove('on');
      const next = rows[(at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length];
      next.classList.add('on');
    } else if (e.key === 'Enter' || e.key === ' ') rows[at]?.click();
    else if (e.key === 'ArrowRight' && rows[at]) { rows[at].click(); openMenus[level + 1]?.focus(); }
    else if (e.key === 'ArrowLeft' && level) { closeMenus(level); openMenus[level - 1]?.focus(); }
    else if (e.key === 'Escape') closeMenus(level);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  return menu;
}

// ------------------------------------------------------------------ ダイアログ

/**
 * content は要素。buttons: [{ label, value, primary, disabled }]。value が関数なら呼び、undefined を返したら閉じない。
 * 閉じる・取り消しは null。
 */
export function dialog({ title, content, buttons, width = 480, className = '', header = null, cancelable = true }) {
  return new Promise((resolve) => {
    const d = h('dialog', { class: className, style: { width: `min(${width}px, calc(100vw - 24px))` } });
    const close = (v) => { d.close(); d.remove(); resolve(v); };
    const row = h('div.buttons', {}, buttons.map((b) => {
      const e = h('button', { type: b.primary ? 'submit' : 'button', class: b.primary ? 'primary' : '' }, b.label);
      const click = async (ev) => {
        ev.preventDefault();
        if (e.disabled) return;
        const v = typeof b.value === 'function' ? await b.value() : b.value;
        if (v !== undefined) close(v);
      };
      if (b.primary) d.submit = click;
      else e.addEventListener('click', click);
      b.element = e;
      return e;
    }));
    const form = h('form', { method: 'dialog', novalidate: true, onsubmit: (e) => { e.preventDefault(); d.submit?.(e); } },
      h('div.title', {}, icon('app'), h('span', {}, title), cancelable && h('button.x', { type: 'button', 'aria-label': '閉じる', onclick: () => close(null) }, icon('close'))),
      header && h('div.banner', {}, h('b', {}, header.title), h('div', {}, header.message)),
      h('div.content', {}, content), row);
    d.append(form);
    d.addEventListener('cancel', (e) => { e.preventDefault(); if (cancelable) close(null); });
    d.addEventListener('keydown', (e) => e.stopPropagation());
    document.body.append(d);
    d.showModal();
    (d.querySelector('[autofocus]') ?? d.querySelector('input:not([type=checkbox]):not([type=radio]), select, textarea') ?? d.querySelector('.primary'))?.focus();
    d.closeWith = close;
  });
}

const messageBox = (kind, title, message, buttons, detail) => dialog({
  title, width: 500, className: 'message',
  content: h('div.message-row', {}, icon(kind, 'big'), h('div', {}, h('div.text', {}, message), detail && h('pre.detail', {}, detail))), buttons,
});
export const alertBox = (title, message, kind = 'info', detail = null) => messageBox(kind, title, message, [{ label: 'OK', value: true, primary: true }], detail);
export const confirmBox = (title, message, ok = 'OK', kind = 'question') => messageBox(kind, title, message, [{ label: ok, value: true, primary: true }, { label: 'キャンセル', value: null }]);

/** fields: [{ name, label, type, value, options, hint }]。check(values) は誤りの説明か null を返す */
export function formDialog({ title, header, fields, ok = '完了(F)', check = () => null, width = 560, extra = null }) {
  const inputs = {};
  const error = h('div.form-error', { role: 'alert' });
  const values = () => Object.fromEntries(Object.entries(inputs).map(([k, e]) => [k, e.type === 'checkbox' ? e.checked : e.value]));
  const rows = fields.map((f) => {
    const id = 'f-' + f.name;
    const props = { id, disabled: f.disabled, autofocus: f.autofocus };
    const e = f.type === 'select' ? h('select', props, f.options.map((o) => h('option', { value: o.value ?? o, selected: (o.value ?? o) === f.value }, o.label ?? o)))
      : f.type === 'textarea' ? h('textarea', { ...props, rows: 4 }, f.value ?? '')
        : f.type === 'checkbox' ? h('input', { ...props, type: 'checkbox', checked: Boolean(f.value) })
          : h('input', { ...props, type: f.type ?? 'text', value: f.value ?? '', placeholder: f.hint, autocomplete: f.autocomplete ?? 'off', spellcheck: 'false' });
    inputs[f.name] = e;
    return f.type === 'checkbox' ? h('label.check', {}, e, ' ', f.label) : [h('label', { for: id }, f.label), e];
  });
  const buttons = [{ label: ok, primary: true, value: () => { touched = true; return update() ? undefined : values(); } }, { label: 'キャンセル', value: null }];
  let touched = false;
  const update = () => {
    const m = check(values(), inputs);
    error.textContent = touched && m ? '⛔ ' + m : '';
    if (buttons[0].element) buttons[0].element.disabled = Boolean(m);
    return m;
  };
  const content = h('div.fields', { oninput: () => { touched = true; update(); }, onchange: () => update() }, rows, extra, error);
  const result = dialog({ title, header, content, buttons, width });
  update();
  return result;
}

export function toast(message, kind = 'info') {
  let box = document.querySelector('.toasts');
  if (!box) document.body.append((box = h('div.toasts', { role: 'status' })));
  const t = h('div.toast', {}, icon(kind), h('span', {}, message));
  box.append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 9000 : 4500);
}

/** 仕切り。move(差分px) を呼ぶ */
export function splitter(direction, move, done) {
  const s = h('div.splitter.' + direction, { role: 'separator' });
  s.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    s.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing');
    let last = direction === 'col' ? e.clientX : e.clientY;
    const onMove = (m) => {
      const now = direction === 'col' ? m.clientX : m.clientY;
      move(now - last);
      last = now;
    };
    s.addEventListener('pointermove', onMove);
    s.addEventListener('lostpointercapture', () => {
      s.removeEventListener('pointermove', onMove);
      document.body.classList.remove('resizing');
      done?.();
    }, { once: true });
  });
  return s;
}

export function download(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

export function pickFiles({ accept, folder = false, multiple = false } = {}) {
  return new Promise((resolve) => {
    const i = h('input', { type: 'file', accept, multiple });
    if (folder) i.webkitdirectory = true;
    i.addEventListener('change', () => resolve([...i.files]));
    i.addEventListener('cancel', () => resolve([]));
    i.click();
  });
}
