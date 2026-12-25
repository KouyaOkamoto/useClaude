// pom.xml に書いた jar を、Maven Central からそろえる。たどり方は js/pom.js。
// repo1.maven.org はブラウザーからの読み取り（CORS）を許していないので、Google が公開している写しから取る。
// 送るのは部品の名前と版だけ。取った jar はブラウザーのキャッシュ（Cache Storage）に置き、ワークスペースには書かない（PC のフォルダーに何十 MB も流れないように）。
import { workspace, baseName } from './workspace.js';
import { toast } from './ui.js';
import { track } from './log.js';
import { Resolver, readPom } from './pom.js';

const MIRROR = 'https://storage.googleapis.com/storage/v1/b/maven-central/o/';
const CACHE = 'java-ide-maven';
const LIMIT = 8;
const STALL = 20000;

/** IDE に入っているので、取らないもの。Tomcat・JUnit・Connector/J が 2 つになると動かない */
const PROVIDED = [/^org\.junit\./, /^org\.opentest4j:/, /^org\.apiguardian:/, /^(com\.mysql:mysql-connector-j|mysql:mysql-connector-java)$/, /^org\.springframework\.boot:spring-boot-(devtools|docker-compose)$/];
const TOMCAT = [/^org\.apache\.tomcat(\.embed)?:/, /^jakarta\.servlet:jakarta\.servlet-api$/, /^jakarta\.servlet\.jsp:jakarta\.servlet\.jsp-api$/, /^jakarta\.el:jakarta\.el-api$/, /^jakarta\.websocket:/];

const cache = () => caches.open(CACHE).catch(() => null);
const pathOf = ({ g, a, v, classifier = '' }, ext) => `maven2/${g.replaceAll('.', '/')}/${a}/${v}/${a}-${v}${classifier ? `-${classifier}` : ''}.${ext}`;

/** 取る。キャッシュにあれば、ネットにはつながない */
async function get(path) {
  const url = `${MIRROR}${encodeURIComponent(path)}?alt=media`;
  const store = await cache();
  const hit = await store?.match(url);
  if (hit) return hit;
  let why;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => { setTimeout(r, 500 * i); });
    // 何も届かないまま 20 秒たったら、あきらめて取り直す
    const stop = new AbortController();
    let timer = 0;
    const wait = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), STALL); };
    wait();
    let r;
    try { r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: stop.signal }); } catch { clearTimeout(timer); why = stop.signal.aborted ? '返事がありません' : 'ネットにつながりません'; continue; }
    if (!r.ok) clearTimeout(timer);
    if (r.status === 404) throw new Error('Maven Central に見つかりません');
    if (!r.ok) { why = `HTTP ${r.status}`; continue; }
    // 途中で切れたものを残さないように、最後まで読んでから入れる
    let data;
    try {
      const parts = [];
      for (const reader = r.body.getReader(); ;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        wait();
      }
      data = await new Blob(parts).arrayBuffer();
    } catch { why = '途中で切れました'; continue; } finally { clearTimeout(timer); }
    await store?.put(url, new Response(data)).catch(() => { /* 容量切れ。取り直せばよい */ });
    return new Response(data);
  }
  throw Object.assign(new Error(why), { again: true });
}

/** jar 1 個。同じものは、いつも同じオブジェクトになる（js/java.js が、書いたかどうかを比べる） */
class Jar {
  constructor(d) { this.path = pathOf(d, 'jar'); this.name = baseName(this.path); this.id = `${d.g}_${this.name}`; }
  async load() { return new Uint8Array(await (await get(this.path)).arrayBuffer()); }
}
const jars = new Map();
const jarOf = (d) => { const p = pathOf(d, 'jar'); if (!jars.has(p)) jars.set(p, new Jar(d)); return jars.get(p); };

const NONE = { jars: [], problems: [] };

class Maven extends EventTarget {
  /** プロジェクト → { text, job, result, message } */
  #state = new Map();
  #resolver = null;

  /** { jars: [{ jar, scope }], problems }。pom.xml がなければ空 */
  async of(project) {
    const text = workspace.read(`${project}/pom.xml`);
    if (typeof text !== 'string') { this.#state.delete(project); return NONE; }
    const own = workspace.project(project);
    const key = `${own.web}\0${own.libs.join('\0')}\0${text}`;
    let s = this.#state.get(project);
    // 取れなかったものがあるときは、しばらくしたら、もう一度試す
    if (s?.key !== key || s.again && performance.now() > s.again) {
      s = { key, last: s?.last };
      this.#state.set(project, s);
      s.job = track(`${project} の pom.xml`, this.#collect(project, text, own, s)).then((r) => {
        s.last = r;
        s.message = '';
        if (r.again) s.again = performance.now() + 20000;
        this.dispatchEvent(new Event('change'));
        return r;
      });
    }
    return s.job;
  }

  /** いま分かっているもの（表示用） */
  now(project) { const s = this.#state.get(project); return s ? { jars: s.last?.jars ?? [], message: s.message ?? '' } : null; }

  async #collect(project, text, own, s) {
    const file = `${project}/pom.xml`;
    const problems = [];
    let again = false;
    const add = (at, message, error = false) => {
      const start = at ?? Math.max(0, text.indexOf('<project'));
      problems.push({ file, error, line: text.slice(0, start).split('\n').length, start, end: start + (/^<[^\s>]*>?/.exec(text.slice(start))?.[0].length ?? 1), code: 'ide.maven', message });
    };
    const say = (message) => { s.message = message; this.dispatchEvent(new Event('change')); };
    let raw;
    try { raw = readPom(text); } catch (e) { add(e.at, `pom.xml を読めません: ${e.message}`, true); return { jars: [], problems }; }
    if (raw.modules.length) add(undefined, '複数モジュールの pom.xml には対応していません。このファイルの dependencies だけを使います');

    say('依存を調べています…');
    // 1 つの部品を何度も調べないように使い回す。失敗を覚えたままにしないように、失敗したら捨てる
    const resolver = this.#resolver ??= new Resolver(async (g, a, v) => {
      try { return await (await get(pathOf({ g, a, v }, 'pom'))).text(); } catch (e) { again ||= Boolean(e.again); this.#resolver = null; throw e; }
    });
    let found;
    try { found = await resolver.resolve(text); } catch (e) { add(e.at, e.message); this.#resolver = null; return { jars: [], problems, again: true }; }

    // 自分で置いた jar があれば、そちらを使う
    const placed = new Set(own.libs.map((l) => baseName(l).replace(/(-\d[^/]*)?\.jar$/, '')));
    const skip = own.web ? [...PROVIDED, ...TOMCAT] : PROVIDED;
    for (const p of found.problems) if (![...placed].some((a) => p.message.includes(`:${a}:`))) add(p.at, p.message);
    if (found.problems.length) { again = true; this.#resolver = null; }
    const list = found.list.filter((d) => !skip.some((x) => x.test(`${d.g}:${d.a}`)) && !placed.has(d.a));
    const lombok = list.find((d) => d.a === 'lombok');
    if (lombok) add(lombok.at, 'Lombok のアノテーションは、この IDE では働きません。getter などは自分で書くか、record を使ってください');

    // jar を取る。あとで読むときは、キャッシュから
    const store = await cache();
    const missing = [];
    for (const d of list) if (!await store?.match(`${MIRROR}${encodeURIComponent(jarOf(d).path)}?alt=media`)) missing.push(d);
    const failed = new Set();
    if (missing.length) {
      toast(`pom.xml の jar を Maven Central から取っています（${missing.length} 個）`);
      let done = 0;
      const rest = [...missing];
      await Promise.all(Array.from({ length: LIMIT }, async () => {
        for (let d; (d = rest.shift());) {
          say(`jar を取っています ${done} / ${missing.length}`);
          try { await get(jarOf(d).path); } catch (e) {
            again = true;
            failed.add(d);
            add(d.at, `${d.g}:${d.a}:${d.v} の jar を取れません: ${e.message}`);
          }
          done++;
        }
      }));
      toast(failed.size ? `pom.xml の jar のうち ${failed.size} 個を取れませんでした。「問題」ビューを見てください` : 'pom.xml の jar がそろいました', failed.size ? 'error' : 'info');
    }
    return { jars: list.filter((d) => !failed.has(d)).map((d) => ({ jar: jarOf(d), scope: d.scope })), problems, again };
  }
}

export const maven = new Maven();
