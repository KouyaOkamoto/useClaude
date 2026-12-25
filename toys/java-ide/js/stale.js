// 証跡が、どのコード・手順・データで撮ったものかの印（scenario --stale。js/agent.js）。
// results.json は納品することがあり、手順にはパスワードも書かれる。そのままの SHA-256 では短い値を総当たりで当てられるので、
// .java-ide（納品しない）に置いた鍵を混ぜる。鍵がないところでは、比べられない。
import { workspace } from './workspace.js';
import { folder } from './folder.js';

const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 24);
const bytes = (v) => (typeof v === 'string' ? new TextEncoder().encode(v) : v);

/** 配備されるファイル。テストと、証跡・資料は入らない */
export function deployed(project) {
  const p = workspace.project(project);
  const inside = (dirs, f) => dirs.some((d) => f.startsWith(d + '/'));
  return workspace.under(project).filter((f) => !f.endsWith('/') && (p.webapp && f.startsWith(p.webapp + '/') || p.front && f.startsWith(p.front + '/') || inside(p.sources, f) && !inside(p.tests, f)
    || p.libs.includes(f) || f === `${project}/pom.xml` || f === `${project}/.classpath` || f === `${project}/.settings/org.eclipse.wst.common.component`)).sort();
}

/** 表示用に、ソースフォルダーと Web のフォルダーを省いたパス */
function brief(path) {
  const name = path.split('/')[0];
  if (!workspace.exists(name)) return path;
  const p = workspace.project(name);
  const top = [...p.sources, p.webapp, p.front].filter((d) => d && path.startsWith(d + '/')).sort((a, b) => b.length - a.length)[0];
  return path.slice((top ?? name).length + 1);
}

/** IDE の版。証跡の作り方に関わるファイルの中身から作る。読めなければ '' */
let edition = null;
const ide = () => (edition ??= Promise.all(['./agent.js', './page.js', './scenario.js', './screenshot.js', './mask.js', './web.js', '../vendor/jars/ide.jar'].map(async (f) => {
  const r = await fetch(new URL(f, import.meta.url), { cache: 'force-cache' });
  if (!r.ok) throw new Error(f);
  return crypto.subtle.digest('SHA-256', await r.arrayBuffer());
})).then((list) => crypto.subtle.digest('SHA-256', new Uint8Array(list.flatMap((b) => [...new Uint8Array(b)])))).then(hex).catch(() => { edition = null; return ''; }));

/** 印を付ける道具。make なら、鍵がないときに作る。鍵がなければ null */
export async function marker(make) {
  const secret = await folder.evidenceKey(make);
  if (!secret) return null;
  const key = await crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mark = async (v) => hex(await crypto.subtle.sign('HMAC', key, bytes(v)));
  /** パス → [中身, 印]。変わっていないファイルは、計算し直さない */
  const done = new Map();
  const markFile = async (path) => {
    const now = workspace.read(path);
    const old = done.get(path);
    if (old && old[0] === now) return old[1];
    const m = await mark(now);
    done.set(path, [now, m]);
    return m;
  };
  return {
    id: await mark('id'),
    ide: await ide(),
    /** いまのコード。{ id, files: { パス: 印 } } */
    async code(list) {
      const files = {};
      for (const p of list) for (const f of deployed(p)) files[f] = await markFile(f);
      return { id: (await mark(JSON.stringify(files))).slice(0, 12), files };
    },
    /** 1 つのケースの、手順とデータ。snapshot(名前) は、保存したデータベースの中身。find(書いたパス) は、手順で読むファイルのパスか null */
    async recipe(plan, c, snapshot, find) {
      const steps = async (list) => {
        const out = [];
        for (const s of list) {
          const read = [];
          for (const w of s.words) { const f = find(w); if (f) read.push([f, await markFile(f)]); }
          out.push([s.name, s.words, read]);
        }
        return out;
      };
      const states = [];
      const data = {};
      for (let name = c.set.restore; name; name = plan.states.get(name)?.set.restore) {
        const s = plan.states.get(name);
        if (s) states.push([name, s.set, await steps(s.steps)]); else data[name] = await mark(await snapshot(name) ?? '');
      }
      return { steps: await mark(JSON.stringify([c.id, c.title, c.set, await steps(plan.before), await steps(c.steps), states])), data };
    },
  };
}

/** 手順に出てくる、ほかのプロジェクトも */
export function projectsOf(plan, own, all) {
  const urls = [...plan.before, ...plan.cases.flatMap((c) => c.steps), ...[...plan.states.values()].flatMap((s) => s.steps)].flatMap((s) => s.words).join('\n');
  return all.filter((p) => { const x = workspace.project(p); return p === own || x.web && x.context && urls.includes(`/${x.context}/`); });
}

/** 証跡が古い理由。最新なら null。old は results.json のケース、sources はその中のコードの一覧、now は { id, code, recipe } */
export function reason(old, sources, now, dir) {
  if (!old) return '証跡がない';
  if (!old.made) return '記録がないので分からない（印を付ける前の証跡）';
  const lost = [...old.shots, ...old.http, ...(old.trace ? [old.trace] : []), ...(old.db ? [old.db.before, old.db.after, old.db.diff] : [])].filter((f) => !workspace.isFile(`${dir}/${f}`));
  if (lost.length) return `証跡のファイルがない: ${lost.slice(0, 3).join('、')}`;
  if (old.made.key !== now.id) return '記録がないので分からない（.java-ide/evidence.key が、撮ったときのものと違う）';
  if (!old.made.source) return '撮っている間に、コードが変わった';
  const out = [];
  const was = sources[old.made.source];
  if (!was) return '記録がないので分からない（撮ったときのコードの一覧がない）';
  if (old.made.source !== now.code.id) {
    const paths = [...new Set([...Object.keys(was), ...Object.keys(now.code.files)])].filter((f) => was[f] !== now.code.files[f]);
    const names = paths.map((f) => brief(f) + (!was[f] ? '（増えた）' : !now.code.files[f] ? '（なくなった）' : ''));
    out.push(`コードが変わった: ${names.slice(0, 3).join('、')}${names.length > 3 ? ` など ${names.length} 個` : ''}`);
  }
  if (old.made.steps !== now.recipe.steps) out.push('手順が変わった');
  const data = Object.keys(now.recipe.data).filter((n) => n in old.made.data && old.made.data[n] !== now.recipe.data[n]);
  if (data.length) out.push(`データが変わった: ${data.join('、')}`);
  return out.join('。') || null;
}
