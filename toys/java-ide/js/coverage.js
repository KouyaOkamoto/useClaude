// カバレッジ: 実行している間に、Java の文のどれが動いたか（Claude からの --coverage。js/agent.js）。
// 差し込みと記録は java/src/ide/Cov.java。ここでは、行ごとにまとめて、文章にし、エディターに色を付ける。
import { java } from './java.js';
import { workspace } from './workspace.js';
import { hooks, textEditors } from './editor.js';

/** 最後の結果。{ titles, files: [{ path, code, points, lines: Map(行 → { hit, miss, never, unknown }), hit, total }], failed: [パス], dropped: [パス], diff: 前回との差か null }。
 * never は、else のない if がいつも成り立っていたこと。unknown は、条件の途中で例外が出て、どちらにもならなかったこと */
export let last = null;

const paint = () => { for (const e of textEditors()) e.cover(e.dirty ? null : hooks.coverage(e.path)); };
/** エディターに付ける色。行 → full | part | none。記録したときから変わったファイルには付けない */
hooks.coverage = (path) => {
  const f = last?.files.find((x) => x.path === path);
  return f && workspace.read(path) === f.code ? new Map([...f.lines].map(([n, x]) => [n, kind(x)])) : null;
};
const kind = (x) => (!x.hit ? 'none' : x.miss || x.never || x.unknown ? 'part' : 'full');

export function clear() { last = null; paint(); }
export const start = () => java.coverage('start');

/** 行ごとにまとめる */
function sum({ path, code, points }) {
  const lines = new Map();
  const pairs = new Map();
  let hit = 0;
  let total = 0;
  for (const [n, type, on, of] of points) {
    if (!lines.has(n)) lines.set(n, { hit: 0, miss: 0, never: false, unknown: false });
    const x = lines.get(n);
    if (type !== 's') { pairs.set(of, { ...pairs.get(of), n, [type]: on }); continue; }
    total++;
    if (on) { hit++; x.hit++; } else x.miss++;
  }
  for (const { n, t, e } of pairs.values()) {
    const x = lines.get(n);
    // 動いていない if が、どちらにもなっていないのは当たり前なので言わない
    if (!x.hit || e) continue;
    if (t) x.never = true; else if (!x.miss) x.unknown = true;
  }
  return { path, code, points, lines: new Map([...lines].sort(([a], [b]) => a - b)), hit, total };
}

/** 前の結果との差。中身が同じファイルだけを比べる。{ was, now, total, same（動かしたものが同じか）, came, went: [[パス, [[行, 側]]]], changed: [パス] } */
function compare(before, after, add) {
  const d = { was: 0, now: 0, total: 0, same: add || before.titles.join('\n') === after.titles.join('\n'), came: [], went: [], changed: [] };
  for (const f of after.files) {
    const old = before.files.find((x) => x.path === f.path);
    if (!old) continue;
    if (old.code !== f.code) { d.changed.push(f.path); continue; }
    d.was += old.hit;
    d.now += f.hit;
    d.total += f.total;
    for (const [list, a, b] of [[d.came, old, f], [d.went, f, old]]) {
      // 同じ中身からは、同じ並びの印ができる
      const only = b.points.filter((p, i) => p[2] && p[1] !== 't' && !a.points[i][2]);
      // 成り立つ側（t）は、中の文で分かる。成り立たない側だけが違う行には、そう付ける
      const lines = new Map();
      for (const [n, type] of only) if (type === 's' || !lines.has(n)) lines.set(n, type === 's' ? '' : '（if が成り立たない側）');
      if (lines.size) list.push([f.path, [...lines].sort(([x], [y]) => x - y)]);
    }
  }
  return d;
}

function difference(d, short) {
  const n = d.now - d.was;
  const lines = (list) => list.map(([path, all]) => {
    const parts = [];
    for (const [line, side] of all) {
      const p = parts.at(-1);
      if (p && !side && !p.side && p.to === line - 1) p.to = line; else parts.push({ from: line, to: line, side });
    }
    return `${short(path)}: ${parts.map((p) => (p.from === p.to ? p.from : `${p.from}-${p.to}`) + p.side).join(', ')}`;
  }).join('、') || 'なし';
  const moved = d.came.length || d.went.length;
  const out = [moved ? `前回から: ${n < 0 ? '−' : n ? '＋' : '±'}${Math.abs(n)} 文（${d.was} → ${d.now} / ${d.total}）${d.same ? '' : '。動かしたものが違うので、行は出しません'}` : `前回から: 変わりなし（${d.now} / ${d.total} 文）`];
  if (moved && d.same) out.push(`  新しく通った行: ${lines(d.came)}`, `  通らなくなった行: ${lines(d.went)}`);
  if (d.changed.length) out.push(`  内容が変わったので、比べていないファイル: ${d.changed.map(short).join('、')}`);
  return out;
}

/** 記録を読んで、結果にする。テストのソースは数えない。add なら、前の結果に足す（中身が変わったファイルの、前の記録は外す）。
 * 何も動いていなければ、前の結果を残して null を返す */
export async function finish(projects, title, add = false) {
  const { files, failed } = JSON.parse(await java.coverage('report'));
  const wanted = (path) => projects.includes(path.split('/')[0]) && !workspace.project(path.split('/')[0]).tests.some((t) => path.startsWith(t + '/'));
  const now = new Map(files.filter((f) => wanted(f.path) && f.points.length).map((f) => [f.path, f]));
  if (!now.size) return null;
  const bad = new Set(failed.filter(wanted));
  const dropped = [];
  for (const old of add ? last.files : []) {
    const f = now.get(old.path);
    if ((f ? f.code : workspace.read(old.path)) !== old.code) { dropped.push(old.path); continue; }
    // 同じ中身からは、同じ並びの印ができる
    now.set(old.path, { ...old, points: old.points.map((p, i) => (f?.points[i][2] ? f.points[i] : p)) });
    bad.delete(old.path);
  }
  if (add) for (const p of last.failed) if (!now.has(p)) bad.add(p);
  const next = { titles: [...(add ? last.titles : []), title], files: [...now.values()].map(sum), failed: [...bad], dropped, diff: null };
  if (last) next.diff = compare(last, next, add);
  last = next;
  paint();
  return last;
}

const percent = (hit, total) => (total ? `${hit === total ? 100 : Math.min(99, Math.floor(hit / total * 100))}%` : '—');

export const heading = (result) => `===== カバレッジ: ${result.titles.join(' ＋ ')} =====\n`;

/** 通っていない行を、間に通った文がなければ 1 つの範囲にまとめる */
function ranges(f) {
  const out = [];
  let open = false;
  for (const [n, x] of f.lines) {
    if (kind(x) !== 'none') { open = false; continue; }
    if (open) out.at(-1)[1] = n; else out.push([n, n]);
    open = true;
  }
  return out;
}

/** 文章にする。only があれば、そのファイルだけを省略せずに。short は、フォルダーから見たパスにする関数 */
export function describe(result, { short = (p) => p, only = null, room = 60 } = {}) {
  const files = result.files.filter((f) => !only || f.path === only).sort((a, b) => (b.total - b.hit) - (a.total - a.hit) || (a.path < b.path ? -1 : 1));
  const sum = (k) => files.reduce((n, f) => n + f[k], 0);
  const out = [];
  if (!only && result.diff) out.push(...difference(result.diff, short));
  if (!only) out.push(`全体 ${percent(sum('hit'), sum('total'))}（文 ${sum('hit')} / ${sum('total')}、ファイル ${files.length} 個）`);
  const todo = [];
  for (const f of files) {
    const missed = ranges(f);
    out.push(`${percent(f.hit, f.total).padStart(4)}  ${short(f.path)}（${f.hit} / ${f.total}）${missed.length ? `　通っていない行: ${missed.map(([a, b]) => (a === b ? a : `${a}-${b}`)).join(', ')}` : ''}`);
    const code = f.code.split('\n');
    const lines = [];
    // 1 つも動いていないファイルは、行を並べても仕方がない
    if (f.hit || only) for (const [n, x] of f.lines) if (kind(x) !== 'full') lines.push(`  ${String(n).padStart(4)}| ${code[n - 1].trim().slice(0, 120)}${!x.hit ? '' : x.miss ? '　← この行の一部は通っていない' : x.never ? '　← この if は、いつも成り立っていた（成り立たない場合は試していない）' : '　← この if は、条件の途中で例外が出て、成り立つかどうかが決まっていない'}`);
    if (lines.length) todo.push([f, lines]);
  }
  let left = only ? Infinity : room;
  for (const [f, lines] of todo) {
    if (left <= 0) { out.push('', `ほかの ${todo.length - todo.findIndex(([x]) => x === f)} ファイルは省きました。coverage ファイル名 で見られます。`); break; }
    out.push('', `${short(f.path)}`, ...lines.slice(0, left));
    if (lines.length > left) out.push(`  （残り ${lines.length - left} 行は、coverage ファイル名 で見られます）`);
    left -= lines.length;
  }
  if (result.dropped.length && !only) out.push('', `内容が変わったので、前の記録を外したファイル: ${result.dropped.map(short).join('、')}`);
  if (result.failed.length && !only) out.push('', `記録できなかったファイル（コンパイルエラーか、メソッドが大きすぎる）: ${result.failed.map(short).join('、')}`);
  return out.join('\n') + '\n';
}
