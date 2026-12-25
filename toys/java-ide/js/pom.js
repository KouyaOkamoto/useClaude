// pom.xml を読み、Maven と同じ決まりで依存をたどる。取りに行くところ（js/maven.js）とは分けてあり、Node.js でも動く。
// 対応するもの: 親、properties、dependencyManagement（import も）、scope、exclusions、optional、近いものが優先。
// 対応しないもの: profiles、バージョンの範囲（[1,2) など）、Maven Central の外のリポジトリー、プラグイン、複数モジュール。

const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, n) => (n[0] === '#' ? String.fromCodePoint(n[1].toLowerCase() === 'x' ? parseInt(n.slice(2), 16) : Number(n.slice(1))) : ENTITIES[n] ?? all));

/** { name, text, children, at }。属性は使わない */
export function parseXml(source) {
  const root = { name: '', text: '', children: [], at: 0 };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)|</g;
  for (let m; (m = re.exec(source));) {
    const top = stack.at(-1);
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) {
      if (stack.length < 2 || top.name !== m[2]) throw Object.assign(new Error(`閉じタグ </${m[2]}> が、開始タグ${stack.length < 2 ? 'なしに' : ` <${top.name}> と合わずに`}あります`), { at: m.index });
      stack.pop();
    } else if (m[3]) {
      const e = { name: m[3], text: '', children: [], at: m.index };
      top.children.push(e);
      if (!m[5]) stack.push(e);
    } else if (m[6]) top.text += decode(m[6]);
    else if (m[0] === '<') throw Object.assign(new Error('< の使い方が正しくありません'), { at: m.index });
  }
  if (stack.length > 1) throw Object.assign(new Error(`<${stack.at(-1).name}> が閉じられていません`), { at: stack.at(-1).at });
  return root;
}

const child = (e, name) => e?.children.find((c) => c.name === name);
const value = (e, name) => child(e, name)?.text.trim() || null;
const list = (e, outer, inner) => child(e, outer)?.children.filter((c) => c.name === inner) ?? [];

const dependency = (e) => ({
  g: value(e, 'groupId'), a: value(e, 'artifactId'), v: value(e, 'version'), type: value(e, 'type') ?? 'jar', classifier: value(e, 'classifier') ?? '', scope: value(e, 'scope'), optional: value(e, 'optional'),
  exclusions: list(e, 'exclusions', 'exclusion').map((x) => `${value(x, 'groupId')}:${value(x, 'artifactId') ?? '*'}`), at: e.at,
});

/** 1 つの pom.xml に書いてあること */
export function readPom(source) {
  const p = child(parseXml(source), 'project');
  if (!p) throw Object.assign(new Error('<project> がありません'), { at: 0 });
  const parent = child(p, 'parent');
  return {
    parent: parent && { g: value(parent, 'groupId'), a: value(parent, 'artifactId'), v: value(parent, 'version'), at: parent.at },
    g: value(p, 'groupId'), a: value(p, 'artifactId'), v: value(p, 'version'), packaging: value(p, 'packaging') ?? 'jar',
    properties: Object.fromEntries((child(p, 'properties')?.children ?? []).map((c) => [c.name, c.text.trim()])),
    managed: list(child(p, 'dependencyManagement'), 'dependencies', 'dependency').map(dependency),
    dependencies: list(p, 'dependencies', 'dependency').map(dependency),
    modules: list(p, 'modules', 'module').map((m) => m.text.trim()),
  };
}

const keyOf = (d) => `${d.g}:${d.a}:${d.type === 'test-jar' ? 'jar:tests' : `${d.type}:${d.classifier}`}`;
const name = (d) => `${d.g}:${d.a}:${d.v}`;
const STRENGTH = { test: 0, provided: 1, runtime: 2, compile: 3 };
/** 依存の依存の scope。null なら入らない */
const inherit = (outer, inner) => (inner !== 'compile' && inner !== 'runtime' ? null : outer === 'compile' ? inner : outer);

/** fetchPom(g, a, v) は、pom.xml の文字列を返す */
export class Resolver {
  #poms = new Map();
  #models = new Map();
  constructor(fetchPom) { this.fetchPom = fetchPom; }

  #raw(d) {
    const k = name(d);
    if (!this.#poms.has(k)) this.#poms.set(k, this.fetchPom(d.g, d.a, d.v).then(readPom));
    return this.#poms.get(k);
  }

  #model(d) {
    const k = name(d);
    if (!this.#models.has(k)) this.#models.set(k, this.#raw(d).then((r) => this.effective(r)));
    return this.#models.get(k);
  }

  /** 親と重ね、${…} を埋めたもの */
  async effective(raw, trail = []) {
    const chain = [raw];
    for (let p = raw.parent; p;) {
      if (chain.length > 20) throw new Error('親の pom.xml が深すぎます');
      const r = await this.#raw(p).catch((e) => { throw Object.assign(new Error(`親の ${name(p)} を読めません: ${e.message}`), { at: chain.length === 1 ? p.at : undefined }); });
      chain.push({ ...r, g: r.g ?? r.parent?.g, v: r.v ?? r.parent?.v });
      p = r.parent;
    }
    const g = raw.g ?? raw.parent?.g;
    const v = raw.v ?? raw.parent?.v;
    const properties = Object.assign({}, ...chain.map((r) => r.properties).reverse());
    const own = { 'project.groupId': g, 'project.artifactId': raw.a, 'project.version': v, 'project.parent.groupId': raw.parent?.g, 'project.parent.version': raw.parent?.v, 'project.packaging': raw.packaging };
    for (const k of Object.keys(own)) { own[k.replace('project.', 'pom.')] = own[k]; }
    own.groupId = g; own.version = v; own.artifactId = raw.a;
    const fill = (s, depth = 0) => (typeof s !== 'string' || !s.includes('${') || depth > 20 ? s : fill(s.replace(/\$\{([^}]+)\}/g, (all, k) => own[k] ?? properties[k] ?? all), depth + 1) );
    const ready = (d) => ({ ...d, g: fill(d.g), a: fill(d.a), v: fill(d.v), type: fill(d.type), classifier: fill(d.classifier), scope: fill(d.scope), optional: fill(d.optional) === 'true', exclusions: d.exclusions.map((x) => fill(x)) });
    const managed = new Map();
    const boms = [];
    for (const [i, r] of chain.entries()) {
      for (const x of r.managed) {
        const d = ready(x);
        if (d.scope === 'import' && d.type === 'pom') boms.push(i ? { ...d, at: undefined } : d);
        else if (!managed.has(keyOf(d))) managed.set(keyOf(d), d);
      }
    }
    for (const m of await Promise.all(boms.map((b) => {
      if (trail.includes(name(b)) || trail.length > 10) return null;
      return this.#raw(b).then((r) => this.effective(r, [...trail, name(b)])).catch((e) => { throw Object.assign(new Error(`dependencyManagement の ${name(b)} を読めません: ${e.message}`), { at: b.at }); });
    }))) for (const [k, d] of m?.managed ?? []) if (!managed.has(k)) managed.set(k, d);
    const dependencies = new Map();
    for (const [i, r] of chain.entries()) {
      for (const x of r.dependencies) {
        const d = ready(x);
        const m = managed.get(keyOf(d));
        if (dependencies.has(keyOf(d))) continue;
        dependencies.set(keyOf(d), { ...d, v: d.v ?? m?.v ?? null, scope: d.scope ?? m?.scope ?? 'compile', exclusions: [...d.exclusions, ...(m?.exclusions ?? [])], at: i ? undefined : d.at });
      }
    }
    return { g, a: raw.a, v, packaging: raw.packaging, properties, managed, dependencies: [...dependencies.values()] };
  }

  /** pom.xml の文字列 → { model, list: [{ g, a, v, type, classifier, scope, direct, by }], problems: [{ at, message }] } */
  async resolve(source) {
    const model = await this.effective(readPom(source));
    const problems = [];
    const found = new Map();
    const out = (d, banned) => banned.some((x) => { const [g, a] = x.split(':'); return (g === '*' || g === d.g) && (a === '*' || a === d.a); });
    let level = model.dependencies.map((d) => ({ d, scope: d.scope, banned: d.exclusions, by: null, at: d.at, depth: 0 }));
    while (level.length) {
      const next = [];
      // 同じ深さのものは同時に取りに行き、書いてある順に片づける
      const wait = (x) => { const v = x.d.v; if (v && x.d.type !== 'pom-only' && x.scope !== 'system') this.#model(x.d).catch(() => {}); };
      level.forEach(wait);
      for (const x of level) {
        const { d } = x;
        const k = keyOf(d);
        const label = `${d.g}:${d.a}${x.by ? `（${x.by} が使う）` : ''}`;
        const old = found.get(k);
        if (old) {
          // 遠いほうの scope が広ければ、そちらに合わせる（自分で書いたものは変えない）
          if (old.depth === 0 || STRENGTH[old.scope] >= STRENGTH[x.scope]) continue;
          old.scope = x.scope;
        } else {
          if (!d.v) { problems.push({ at: x.at, message: `${label} の version が分かりません` }); continue; }
          if (/[[(,]/.test(d.v)) { problems.push({ at: x.at, message: `${label} の version が範囲（${d.v}）で書かれています。1 つの版で書いてください` }); continue; }
          if (d.v.includes('${')) { problems.push({ at: x.at, message: `${label} の version の ${d.v} が分かりません` }); continue; }
          if (x.scope === 'system') { problems.push({ at: x.at, message: `${label} の scope の system には対応していません` }); continue; }
          found.set(k, { g: d.g, a: d.a, v: d.v, type: d.type, classifier: d.type === 'test-jar' ? 'tests' : d.classifier, scope: x.scope, direct: x.depth === 0, by: x.by, at: x.at, depth: x.depth });
        }
        const at = found.get(k);
        let m;
        try { m = await this.#model({ ...d, v: at.v }); } catch (e) {
          if (!old) { problems.push({ at: x.at, message: `${label}:${at.v} を取れません: ${e.message}` }); found.delete(k); }
          continue;
        }
        for (const c of m.dependencies) {
          if (c.optional || out(c, x.banned)) continue;
          const over = model.managed.get(keyOf(c));
          const scope = inherit(x.scope, over?.scope ?? c.scope);
          if (!scope) continue;
          next.push({ d: { ...c, v: over?.v ?? c.v }, scope, banned: [...x.banned, ...c.exclusions, ...(over?.exclusions ?? [])], by: `${d.a}`, at: x.at, depth: x.depth + 1 });
        }
      }
      level = next;
    }
    return { model, list: [...found.values()].filter((x) => x.type !== 'pom').map(({ depth, ...x }) => x), problems };
  }
}
