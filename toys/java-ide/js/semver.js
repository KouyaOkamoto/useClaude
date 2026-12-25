// npm の版の範囲（^1.2.0 や >=1 <3 || 5.x など）。npm の semver と同じ答えになるようにしてある。
const VERSION = /^[v=\s]*(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?(?:\+[\w.-]+)?$/;

export function parse(text) {
  const m = VERSION.exec(String(text).trim());
  return m ? { n: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] } : null;
}

function order(a, b) {
  for (let i = 0; i < 3; i++) if (a.n[i] !== b.n[i]) return a.n[i] - b.n[i];
  if (!a.pre.length || !b.pre.length) return b.pre.length - a.pre.length; // 1.0.0-beta は 1.0.0 より前
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const [x, y] = [a.pre[i], b.pre[i]];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    if (x === y) continue;
    const [p, q] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (p && q) return Number(x) - Number(y);
    if (p !== q) return p ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}
export const compare = (a, b) => order(parse(a), parse(b));

const PART = String.raw`[v=\s]*([\dxX*]+)(?:\.([\dxX*]+)(?:\.([\dxX*]+)(?:-([\w.-]+))?(?:\+[\w.-]+)?)?)?`;
const ONE = new RegExp(`^(\\^|~>?|>=|<=|>|<|=)?\\s*(?:${PART})?$`);
const v = (a, b, c, pre = []) => ({ n: [a, b, c], pre });

/** 1 つの条件を、[記号, 版] の並びにする。読めなければ null */
function comparators(text) {
  const m = ONE.exec(text);
  if (!m || m[1] && m[2] === undefined) return null;
  const op = m[1] ?? '';
  const x = [];
  for (const p of m.slice(2, 5)) { if (p === undefined || !/^\d+$/.test(p)) break; x.push(Number(p)); }
  const pre = x.length === 3 && m[5] ? m[5].split('.') : [];
  const [a, b = 0, c = 0] = x;
  if (!x.length) return op === '<' || op === '>' ? [['<', v(0, 0, 0, ['0'])]] : [];
  const low = ['>=', v(a, b, c, pre)];
  const next = x.length === 1 ? v(a + 1, 0, 0, ['0']) : v(a, b + 1, 0, ['0']);
  switch (op) {
    case '^': return [low, ['<', a || x.length === 1 ? v(a + 1, 0, 0, ['0']) : b || x.length === 2 ? v(0, b + 1, 0, ['0']) : v(0, 0, c + 1, ['0'])]];
    case '~': case '~>': return [low, ['<', next]];
    case '>': return x.length === 3 ? [['>', low[1]]] : [['>=', { ...next, pre: [] }]];
    case '>=': return [low];
    case '<': return [['<', x.length === 3 ? low[1] : v(a, b, c, ['0'])]];
    case '<=': return x.length === 3 ? [['<=', low[1]]] : [['<', next]];
    default: return x.length === 3 ? [['=', low[1]]] : [low, ['<', next]];
  }
}

const ranges = new Map();
/** 範囲を読む。版の範囲でなければ（タグの名前や URL など）null */
export function range(text) {
  const key = String(text ?? '').trim();
  if (ranges.has(key)) return ranges.get(key);
  let out = [];
  for (const part of key.split('||')) {
    const s = part.trim();
    const h = /^(\S+)\s+-\s+(\S+)$/.exec(s);
    // 記号と版のあいだの空白を詰めてから、空白で分ける
    const words = h ? [`>=${h[1]}`, `<=${h[2]}`] : s.replace(/(\^|~>?|>=|<=|>|<|=)\s+/g, '$1').split(/\s+/);
    const list = words.map(comparators);
    if (list.includes(null)) { out = null; break; }
    out.push(list.flat());
  }
  ranges.set(key, out);
  return out;
}

const TEST = { '>': (d) => d > 0, '>=': (d) => d >= 0, '<': (d) => d < 0, '<=': (d) => d <= 0, '=': (d) => d === 0 };
export function satisfies(version, text) {
  const p = parse(version);
  const r = range(text);
  if (!p || !r) return false;
  return r.some((set) => set.every(([op, w]) => TEST[op](order(p, w)))
    // 試作版は、同じ x.y.z の試作版が範囲に書いてあるときだけ
    && (!p.pre.length || set.some(([, w]) => w.pre.length && w.n.every((n, i) => n === p.n[i]))));
}
