// package.json の dependencies から、node_modules の形（どの部品のどの版を、どこに置くか）を決める。npm install と同じ考え方で、
// なるべく上に置き、版が合わないときだけ、使う部品の下に置く。ネットには触らない（packument は呼ぶ側が渡す）。
import { satisfies, range, compare } from './semver.js';

const own = (o) => Object.entries(o ?? {});
/** 画面では使わないもの（型だけの部品） */
const TYPES = /^@types\//;

/** 部品の説明のうち、要るところだけ */
export const manifest = (m) => ({
  name: m.name, version: m.version, integrity: m.dist?.integrity ?? m.integrity ?? '',
  deps: Object.fromEntries(own(m.dependencies).filter(([k]) => !TYPES.test(k) && !(k in (m.optionalDependencies ?? {})))),
  peers: Object.fromEntries(own(m.peerDependencies).filter(([k]) => !TYPES.test(k) && !m.peerDependenciesMeta?.[k]?.optional)),
});

const parentOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf('/node_modules/')));
const under = (path, name) => `${path ? path + '/' : ''}node_modules/${name}`;

/** path の部品から name を使うときの置き場所。なければ null。nodes は、置き場所（node_modules/a/node_modules/b）→ 説明 */
export function lookup(nodes, path, name) {
  for (let p = path; ; p = parentOf(p)) {
    const at = under(p, name);
    if (nodes.has(at)) return at;
    if (!p) return null;
  }
}

/** npm:本当の名前@範囲 と書いた別名 */
const alias = (name, spec) => { const m = /^npm:((?:@[^/]+\/)?[^@]+)(?:@(.*))?$/.exec(spec); return m ? [m[1], m[2] ?? ''] : [name, spec]; };
const fits = (m, name, spec) => { const [real, want] = alias(name, spec); return m.name === real && (range(want) ? satisfies(m.version, want) : true); };

/**
 * deps: 名前 → 範囲。packument(名前): 配布サイトの説明。
 * have: なるべく使う版（IDE に入っているもの、前に決めたもの）。同じ package.json でも、日によって版が変わらないようにする
 * 戻り値は { nodes, problems: [{ name, message }] }
 */
export async function resolve(deps, packument, have = []) {
  const nodes = new Map();
  const problems = [];
  const edges = [];
  const failed = new Set();
  const add = (name, message) => { if (!problems.some((p) => p.message === message)) problems.push({ name, message }); };

  const pick = async (name, spec) => {
    const [real, want] = alias(name, spec);
    if (/^(file|link|workspace|git\+?\w*|https?|github):|^[\w.-]+\/[\w.-]+(#.*)?$/.test(want)) throw new Error('配布サイトの版ではない書き方（フォルダー・Git・URL）には対応していません');
    const known = have.filter((m) => m.name === real && range(want) && satisfies(m.version, want)).sort((a, b) => compare(b.version, a.version))[0];
    if (known) return known;
    const p = await packument(real);
    const tags = p['dist-tags'] ?? {};
    if (!range(want)) {
      if (!p.versions[tags[want]]) throw new Error(`"${want}" という版はありません`);
      return manifest(p.versions[tags[want]]);
    }
    if (tags.latest && p.versions[tags.latest] && (!want || want === '*' || satisfies(tags.latest, want))) return manifest(p.versions[tags.latest]);
    const all = Object.keys(p.versions).filter((x) => satisfies(x, want)).sort((a, b) => compare(b, a));
    const best = all.find((x) => !p.versions[x].deprecated) ?? all[0];
    if (!best) throw new Error(`${want} に合う版がありません（最新は ${tags.latest}）`);
    return manifest(p.versions[best]);
  };
  // 先に取り始めておく（1 つずつ待たない）
  const warm = (list) => { for (const [name, spec] of list) if (!lookup(nodes, '', name)) pick(name, spec).catch(() => {}); };

  const visit = async (path, via, name, spec, peer) => {
    const from = peer ? parentOf(path) : path;
    const who = path ? `${nodes.get(path).name} ${nodes.get(path).version}` : '';
    const label = path && via !== name ? `${via} が使う ${name}` : name;
    const at = lookup(nodes, from, name);
    if (at && (failed.has(at) || fits(nodes.get(at), name, spec))) { edges.push({ path: from, name, spec, at }); return null; }
    // 相手と 1 つを共有する約束の部品（react など）は、2 つ目を入れても動かない
    if (at && peer) { add(via, `${who} には ${name} ${spec} が要りますが、入るのは ${nodes.get(at).version} です。版をそろえてください`); return null; }
    let m;
    try { m = await pick(name, spec); } catch (e) {
      if (!failed.has(name)) add(via, `${label}${spec ? ` ${spec}` : ''} を取れません: ${e.message}`);
      failed.add(name);
      return null;
    }
    // なるべく上へ。途中に同じ名前のものがあるか、下の部品が使っているものを隠してしまうなら、その手前まで
    let place = null;
    for (let p = from; ; p = parentOf(p)) {
      const t = under(p, name);
      if (nodes.has(t)) break;
      const hides = edges.some((e) => e.name === name && (p === '' || e.path === p || e.path.startsWith(p + '/')) && e.at.length < t.length && !fits(m, name, e.spec));
      if (!hides) place = t;
      if (!p) break;
    }
    place ??= under(from, name);
    nodes.set(place, m);
    edges.push({ path: from, name, spec, at: place });
    warm([...own(m.deps), ...own(m.peers)]);
    return { path: place, via };
  };

  const byName = ([a], [b]) => a.localeCompare(b, 'en');
  warm(own(deps));
  let level = [];
  for (const [name, spec] of own(deps).sort(byName)) { const n = await visit('', name, name, spec, false); if (n) level.push(n); }
  while (level.length) {
    const next = [];
    for (const { path, via } of level.sort((a, b) => a.path.localeCompare(b.path, 'en'))) {
      const m = nodes.get(path);
      const list = [...own(m.deps).map(([n, s]) => [n, s, false]), ...own(m.peers).map(([n, s]) => [n, s, true])].sort(byName);
      for (const [name, spec, peer] of list) { const n = await visit(path, via, name, spec, peer); if (n) next.push(n); }
    }
    level = next;
  }
  return { nodes, problems };
}

/** package-lock.json から。package.json と合っていなければ null */
export function fromLock(text, json) {
  let lock;
  try { lock = JSON.parse(text); } catch { return null; }
  const root = lock.packages?.[''];
  const same = (a, b) => JSON.stringify(own(a).sort()) === JSON.stringify(own(b).sort());
  if (!root || !same(root.dependencies, json.dependencies) || !same(root.devDependencies, json.devDependencies)) return null;
  const nodes = new Map();
  for (const [path, m] of own(lock.packages)) {
    if (!path || m.link || !m.version) continue;
    nodes.set(path, { ...manifest(m), name: m.name ?? path.slice(path.lastIndexOf('node_modules/') + 13), extra: Boolean(m.dev || m.optional || m.devOptional || TYPES.test(path.slice(path.lastIndexOf('node_modules/') + 13))) });
  }
  return { nodes, problems: [] };
}
