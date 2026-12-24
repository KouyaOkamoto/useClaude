// カバレッジ: 実行している間に、Java の文のどれが動いたか（Claude からの --coverage。js/agent.js）。
// 差し込みと記録は java/src/ide/Cov.java。ここでは、行ごとにまとめて、文章にし、エディターに色を付ける。
import { java } from './java.js';
import { workspace } from './workspace.js';
import { hooks, textEditors } from './editor.js';

/** 最後の結果。{ files: [{ path, code, lines: Map(行 → { hit, miss, never }), hit, total }], failed: [パス] }。
 * never は、else のない if が、一度も偽になっていないこと */
export let last = null;

const paint = () => { for (const e of textEditors()) e.cover(e.dirty ? null : hooks.coverage(e.path)); };
/** エディターに付ける色。行 → full | part | none。記録したときから変わったファイルには付けない */
hooks.coverage = (path) => {
  const f = last?.files.find((x) => x.path === path);
  return f && workspace.read(path) === f.code ? new Map([...f.lines].map(([n, x]) => [n, kind(x)])) : null;
};
const kind = (x) => (!x.hit ? 'none' : x.miss || x.never ? 'part' : 'full');

export function clear() { last = null; paint(); }
export const start = () => java.coverage('start');

/** 記録を読んで、結果にする。テストのソースは数えない */
export async function finish(projects) {
  const { files, failed } = JSON.parse(await java.coverage('report'));
  const wanted = (path) => projects.includes(path.split('/')[0]) && !workspace.project(path.split('/')[0]).tests.some((t) => path.startsWith(t + '/'));
  last = {
    failed: failed.filter(wanted),
    files: files.filter((f) => wanted(f.path) && f.points.length).map(({ path, code, points }) => {
      const lines = new Map();
      let hit = 0;
      let total = 0;
      for (const [n, type, on] of points) {
        if (!lines.has(n)) lines.set(n, { hit: 0, miss: 0, never: false });
        const x = lines.get(n);
        if (type === 'e') { if (!on) x.never = true; continue; }
        total++;
        if (on) { hit++; x.hit++; } else x.miss++;
      }
      // 動いていない if が偽になっていないのは、当たり前なので言わない
      for (const x of lines.values()) if (!x.hit) x.never = false;
      return { path, code, lines: new Map([...lines].sort(([a], [b]) => a - b)), hit, total };
    }),
  };
  paint();
  return last;
}

const percent = (hit, total) => (total ? `${hit === total ? 100 : Math.min(99, Math.floor(hit / total * 100))}%` : '—');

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
  if (!only) out.push(`全体 ${percent(sum('hit'), sum('total'))}（文 ${sum('hit')} / ${sum('total')}、ファイル ${files.length} 個）`);
  const todo = [];
  for (const f of files) {
    const missed = ranges(f);
    out.push(`${percent(f.hit, f.total).padStart(4)}  ${short(f.path)}（${f.hit} / ${f.total}）${missed.length ? `　通っていない行: ${missed.map(([a, b]) => (a === b ? a : `${a}-${b}`)).join(', ')}` : ''}`);
    const code = f.code.split('\n');
    const lines = [];
    // 1 つも動いていないファイルは、行を並べても仕方がない
    if (f.hit || only) for (const [n, x] of f.lines) if (kind(x) !== 'full') lines.push(`  ${String(n).padStart(4)}| ${code[n - 1].trim().slice(0, 120)}${!x.hit ? '' : x.miss ? '　← この行の一部は通っていない' : '　← この if は、いつも成り立っていた（成り立たない場合は試していない）'}`);
    if (lines.length) todo.push([f, lines]);
  }
  let left = only ? Infinity : room;
  for (const [f, lines] of todo) {
    if (left <= 0) { out.push('', `ほかの ${todo.length - todo.findIndex(([x]) => x === f)} ファイルは省きました。coverage ファイル名 で見られます。`); break; }
    out.push('', `${short(f.path)}`, ...lines.slice(0, left));
    if (lines.length > left) out.push(`  （残り ${lines.length - left} 行は、coverage ファイル名 で見られます）`);
    left -= lines.length;
  }
  if (result.failed.length && !only) out.push('', `記録できなかったファイル（コンパイルエラーか、メソッドが大きすぎる）: ${result.failed.map(short).join('、')}`);
  return out.join('\n') + '\n';
}
