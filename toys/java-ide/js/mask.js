// 証跡に残さない値を伏せる（scenario と debug。js/agent.js、js/trace.js）。
// 文字の一括置換だけだと、パスワードが admin のときにログイン ID まで消える。まず名前（password= など）を手がかりに値だけを伏せ、
// 名前のないところに出た分だけを、覚えておいた値で伏せる。
export const STAR = '＊＊＊';
const KEY = /password|passwd|pwd|passcode|secret|token|csrf|パスワード|暗証/i;
const EXACT = new Set(['pass', 'pw', 'jsessionid']);
const HEADER = /^(?:cookie|authorization|proxy-authorization)$/i;

/** 伏せると分かった値。画面のパスワード欄（js/page.js）と、http の password= などから集める */
export const secrets = new Set();
/** 伏せない欄にも入れた値。同じ文字でも、こちらは伏せない（ID もパスワードも admin のとき） */
export const plain = new Set();
/** scenario の set --secret と --hide-column。値は、除いた列にあった値 */
const rules = { names: new Set(), columns: new Set(), values: new Set() };
export function setRules({ secret = [], hide = [] } = {}) {
  rules.names = new Set(secret.map((x) => x.toLowerCase()));
  rules.columns = new Set(hide.map((x) => x.toLowerCase()));
  rules.values = new Set();
}

export const isSecret = (name) => { const n = name.trim().toLowerCase(); return KEY.test(n) || EXACT.has(n) || rules.names.has(n); };
/** 列の名前だけで決める（どの表の列か分からないとき） */
export const isSecretColumn = (name) => isSecret(name) || [...rules.columns].some((x) => x.endsWith('.' + name.toLowerCase()));

const keep = (set, v) => { if (typeof v === 'string' && v.length > 2) set.add(v); return v; };
const decode = (v) => { try { return decodeURIComponent(v.replace(/\+/g, ' ')); } catch { return v; } };

// ------------------------------------------------------------------ 値で伏せる

const escapes = [(v) => v, encodeURIComponent, (v) => encodeURIComponent(v).replace(/%20/g, '+'), (v) => JSON.stringify(v).slice(1, -1), (v) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
  (v) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&#034;').replace(/'/g, '&#039;'), (v) => v.replace(/'/g, "''"), (v) => v.replace(/[\\'"]/g, '\\$&')];
function replaceValues(text, values) {
  const all = new Set();
  for (const v of values) for (const f of escapes) { try { all.add(f(v)); } catch { /* 文字として正しくない値 */ } }
  // 長いものから。短い値が、長い値の一部だけを消さないように
  for (const v of [...all].sort((a, b) => b.length - a.length)) text = text.replaceAll(v, STAR);
  return text;
}
const hidden = () => [...rules.values].filter((v) => v.length >= 8);
/** 変数と SQL の記録用。同じ文字は、どこにあっても伏せる */
export const maskAll = (text) => replaceValues(text, [...secrets, ...hidden()]);

// ------------------------------------------------------------------ 名前で伏せる

/** "名前": 値 の値。文字だけでなく、配列や中のオブジェクトも。null と true・false は残す */
function maskJson(t) {
  const key = /"((?:\\.|[^"\\\n])*)"\s*:\s*/g;
  let out = '';
  let from = 0;
  for (let m; (m = key.exec(t));) {
    if (!isSecret(m[1])) continue;
    const start = key.lastIndex;
    let end = start;
    let depth = 0;
    do {
      const c = t[end];
      if (c === '"') { for (end++; end < t.length && t[end] !== '"'; end++) if (t[end] === '\\') end++; end++; } else if (c === '[' || c === '{') { depth++; end++; } else if (c === ']' || c === '}') { depth--; end++; } else if (depth) end++; else while (end < t.length && !/[\s,}\]]/.test(t[end])) end++;
    } while (depth > 0 && end < t.length);
    if (end <= start || /^(?:null|true|false)$/.test(t.slice(start, end))) continue;
    out += t.slice(from, start) + `"${STAR}"`;
    from = Math.min(end, t.length);
    key.lastIndex = from;
  }
  return out + t.slice(from);
}

/** 列 = '値' の値 */
export const maskSql = (t) => t.replace(/([\w$\u0080-\uffff]+)(`?\s*=\s*)('(?:''|\\.|[^'\\])*'|"(?:""|\\.|[^"\\])*")/g, (all, name, eq) => (isSecretColumn(name) ? `${name}${eq}'${STAR}'` : all));

/** 応答で初めて分かる値（セッション ID、CSRF のトークン）。ほかの手順にそのまま書かれていても伏せられるように、長いものだけ覚える */
const found = (v, min) => { if (v.length >= min && v !== STAR) secrets.add(v); };

/** 応答や出力の文章 */
export function maskText(t) {
  return maskJson(t)
    .replace(/^(set-cookie:\s*[^=;\r\n]+=)([^;\r\n]*)/gim, (all, head, v) => { found(v, 16); return head + STAR; })
    .replace(/^([\w-]+)(:[ \t]*)(\S.*)$/gm, (all, name, colon) => (HEADER.test(name) || isSecret(name) ? name + colon + STAR : all))
    .replace(/([?&])([^=&?\s"'<>]+)=([^&\s"'<>#]*)/g, (all, mark, name) => (isSecret(decode(name.replace(/^amp;/, ''))) ? `${mark}${name}=${STAR}` : all))
    .replace(/(;jsessionid=)[^?&#"'\s<>;]*/gi, `$1${STAR}`)
    // 画面の隠し項目（CSRF のトークンなど）
    .replace(/<(?:input|meta)\b[^>]*>/gi, (tag) => (isSecret(/\s(?:name|id)\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1] ?? '') ? tag.replace(/(\s(?:value|content)\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/i, (whole, head, v) => { found(v.replace(/^["']|["']$/g, ''), 8); return `${head}"${STAR}"`; }) : tag));
}

/** 証跡の文章の仕上げ */
export const clean = (t) => { const safe = maskText(t); return replaceValues(safe, [...[...secrets].filter((v) => !plain.has(v)), ...hidden()]); };
/** 合わなかった理由。「.user.password: "a" のはずが "b"」 */
export const cleanReason = (t) => clean(t.replace(/([^\s、]+): (.+?) のはずが (.+?)(?=、|$)/g, (all, at) => (isSecret(at.replace(/^.*\.(?=[^.]+$)/, '').replace(/\[.*$/, '')) ? `${at}: 値が違います` : all)));

// ------------------------------------------------------------------ 命令

/** 本文や URL の中の値を覚える */
function collect(value, secret) {
  if (Array.isArray(value)) for (const v of value) collect(v, secret);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) collect(v, secret || isSecret(k));
  else if (typeof value === 'string') keep(secret ? secrets : plain, value);
}

function maskArg(a) {
  if (/^\s*[[{]/.test(a)) {
    try { collect(JSON.parse(a), false); } catch { /* JSON ではない */ }
    return maskText(a);
  }
  const header = /^\s*([\w-]+)\s*:\s*(.+)$/s.exec(a);
  if (header && (HEADER.test(header[1]) || isSecret(header[1]))) {
    for (const v of /^cookie$/i.test(header[1]) ? header[2].split(';').map((x) => x.replace(/^[^=]*=/, '').trim()) : [header[2].replace(/^(?:Basic|Bearer)\s+/i, '')]) if (v.length >= 6) secrets.add(v);
    return `${header[1]}: ${STAR}`;
  }
  return maskText(a.replace(/(^|[?&])([^=&?\s]+)=([^&]*)/g, (all, mark, name, v) => {
    const secret = isSecret(decode(name));
    keep(secret ? secrets : plain, decode(v));
    return secret ? `${mark}${name}=${STAR}` : all;
  }));
}

const quoted = (a) => (/^[^\s"'\\]+$/.test(a) ? a : `"${a.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`);
/** 手順の命令。分けたあとの引数ごとに伏せる。伏せるものがなければ、書いたとおり */
export function maskCommand({ name, words, text }) {
  const safe = words.map((a, i) => {
    if (name === 'http' || name === 'open') return maskArg(a);
    if (name === 'sql' || name === 'expect-sql') return maskSql(a);
    if (name === 'fill' && i > 0 && !a.startsWith('--') && isSecret(words[i - 1])) { keep(secrets, a); return STAR; }
    return a;
  });
  return safe.every((a, i) => a === words[i]) ? text : [name, ...safe.map(quoted)].join(' ');
}

// ------------------------------------------------------------------ 表

/** 除く列か、伏せる値そのもの。NULL は残す */
const cell = (table, column, v) => (v !== null && v !== undefined && (rules.columns.has(`${table}.${column}`.toLowerCase()) || (secrets.has(v) && !plain.has(v))) ? STAR : v);

/** 除く列にある値を覚える。列の名前の間違いは、伏せたつもりで残るので知らせる */
export function learn(tables) {
  for (const x of rules.columns) {
    const [t, c] = x.split('.');
    const table = Object.entries(tables).find(([name]) => name.toLowerCase() === t)?.[1];
    if (!table) continue;
    const i = table.columns.findIndex((name) => name.toLowerCase() === c);
    if (i < 0) throw new Error(`--hide-column の列がありません: ${x}（${table.columns.join('、')}）`);
    for (const row of table.rows) keep(rules.values, row[i]);
  }
}
/** 証跡に書く形の表と、前後の違い。数えるのは、伏せる前のものを使う */
export const maskTables = (tables) => Object.fromEntries(Object.entries(tables).map(([t, x]) => [t, { ...x, result: { ...x.result, rows: x.result.rows.map((r) => r.map((v, i) => cell(t, x.columns[i], v))) } }]));
export const maskDiff = (diff) => Object.fromEntries(Object.entries(diff).map(([t, d]) => {
  const row = (r) => Object.fromEntries(Object.entries(r).map(([c, v]) => [c, cell(t, c, v)]));
  return [t, { added: d.added.map(row), changed: d.changed.map((c) => ({ key: row(c.key), before: row(c.before), after: row(c.after) })), deleted: d.deleted.map(row) }];
}));
