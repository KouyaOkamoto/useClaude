// Service Worker から届いたリクエストを、ページの中の Tomcat に渡して応答を作る。
// Tomcat からは http://localhost:8080/アプリ名/… に見え、ブラウザからは このページ/@http/タブの番号/8080/アプリ名/… に見える。
// IDE のタブをいくつか開いていても、要求は、その画面を出しているタブの Tomcat だけに届く。
import { java } from './java.js';
import { TAB } from './tab.js';

export const PREFIX = new URL(`../@http/${TAB}/8080`, import.meta.url).pathname;
const ORIGIN = 'http://localhost:8080';

/** http://localhost:8080/… ⇔ このページの中の URL */
export const toInner = (url) => (url.startsWith(ORIGIN) ? PREFIX + (url.slice(ORIGIN.length) || '/') : url);
export function toOuter(href) {
  const u = new URL(href, location.href);
  return u.origin === location.origin && u.pathname.startsWith(PREFIX) ? ORIGIN + (u.pathname.slice(PREFIX.length) || '/') + u.search + u.hash : href;
}

class Web {
  /** 1 以上のあいだは、「このサイトを離れますか」を出さずにページを替える。出ると、人が答えるまで IDE ごと止まるので、AI が操作しているときと、自動の読み込み直しで使う */
  quiet = 0;
  /** 確認を出すページから離れた */
  asked = false;
  server = 0;
  /** 配備し直している間は、アプリが一瞬なくなって 404 になるので、終わるまで待つ */
  deploying = Promise.resolve();
  /** Service Worker の応答では Set-Cookie が効かないので、localhost:8080 の Cookie は自分で持つ */
  cookies = [];
  #other = { cookies: [] };
  /** 名前 → { cookies }。http --session 名前 */
  #named = new Map();
  /** 画面のブラウザーからの要求の記録と、いま処理中の数・最後に終わった時刻（js/page.js が、画面が落ち着いたかを見る） */
  log = [];
  active = 0;
  /** js/servers.js が入れる */
  before = async () => {};
  last = 0;

  /** Cookie を全部捨てる。画面のブラウザーのものも、http 命令のものも */
  forget() { this.cookies = []; this.#other.cookies = []; this.#named.clear(); }

  listen() {
    navigator.serviceWorker?.addEventListener('message', async ({ data, ports }) => {
      if (data?.type !== 'tomcat') return;
      if (data.tab !== TAB) { ports[0].postMessage(null); return; }
      const entry = { method: data.method, path: data.path + (data.query ? '?' + data.query : ''), destination: data.destination, status: 0 };
      if (this.log.length > 5000) this.log.splice(0, 4000);
      this.log.push(entry);
      this.active++;
      try {
        await this.deploying;
        if (!this.server) { ports[0].postMessage(null); return; }
        await this.before(data.path);
        const r = await this.#serve(data);
        entry.status = r.status;
        ports[0].postMessage(r);
      } catch (e) {
        entry.status = 500;
        ports[0].postMessage({ status: 500, headers: [['Content-Type', 'text/plain; charset=utf-8']], body: String(e?.stack ?? e) });
      } finally {
        this.active--;
        this.last = performance.now();
      }
    });
  }

  /** AI からの要求。応答は書き換えずに返す。Cookie は、session が browser なら画面のブラウザーのもの、名前ならその名前のもの、なければ画面と別の 1 組 */
  async ask(m, session = null) {
    await this.deploying;
    if (!this.server) throw new Error('サーバーが動いていません');
    if (session && session !== 'browser' && !this.#named.has(session)) this.#named.set(session, { cookies: [] });
    return this.#serve(m, session === 'browser' ? this : session ? this.#named.get(session) : this.#other);
  }

  /** other があれば、その Cookie を使う */
  async #serve(m, other = null) {
    const jar = other ?? this;
    const now = Date.now();
    jar.cookies = jar.cookies.filter((c) => !c.expires || c.expires > now);
    const cookie = jar.cookies.filter((c) => m.path === c.path || m.path.startsWith(c.path.replace(/\/?$/, '/'))).map((c) => `${c.name}=${c.value}`).join('; ');
    const headers = [['host', 'localhost:8080'], ['user-agent', navigator.userAgent], ['accept-language', navigator.languages.join(',')],
      ...m.headers.filter(([k]) => !['host', 'user-agent', 'accept-language', 'cookie', 'referer', 'content-length'].includes(k))];
    if (cookie) headers.push(['cookie', cookie]);
    if (m.referrer?.includes(PREFIX)) headers.push(['referer', toOuter(m.referrer)]);
    const r = await java.request(this.server, { method: m.method, uri: m.path, query: m.query, headers, body: new Uint8Array(m.body ?? 0) });
    if (other) {
      for (const [k, v] of r.headers) if (k.toLowerCase() === 'set-cookie') this.#cookie(v, m.path, other);
      return r;
    }
    const out = [];
    let html = false;
    for (const [k, v] of r.headers) {
      switch (k.toLowerCase()) {
        case 'set-cookie': this.#cookie(v, m.path); break;
        case 'location': {
          const u = new URL(v, ORIGIN + m.path);
          out.push([k, u.origin === ORIGIN ? location.origin + PREFIX + u.pathname + u.search + u.hash : u.href]);
          break;
        }
        case 'content-length': case 'transfer-encoding': break;
        case 'content-type': html = /^text\/html/i.test(v); // fallthrough
        default: out.push([k, v]);
      }
    }
    let { body } = r;
    if (html && body.length) {
      const type = out.find(([k]) => k.toLowerCase() === 'content-type');
      const charset = /charset=["']?([\w-]+)/i.exec(type[1])?.[1] ?? 'utf-8';
      body = new TextEncoder().encode(rewrite(new TextDecoder(charset).decode(body)));
      type[1] = 'text/html; charset=utf-8';
    }
    return { status: r.status || 500, headers: out, body };
  }

  #cookie(text, path, jar = this) {
    const [first, ...rest] = text.split(';');
    const i = first.indexOf('=');
    const c = { name: first.slice(0, i).trim(), value: first.slice(i + 1).trim(), path: path.replace(/\/[^/]*$/, '') || '/' };
    for (const a of rest) {
      const [k, v = ''] = a.trim().split('=');
      if (/^path$/i.test(k) && v) c.path = v;
      if (/^max-age$/i.test(k)) c.expires = Date.now() + Number(v) * 1000;
      if (/^expires$/i.test(k) && !c.expires) c.expires = Date.parse(v) || undefined;
    }
    jar.cookies = jar.cookies.filter((x) => x.name !== c.name || x.path !== c.path);
    if (!c.expires || c.expires > Date.now()) jar.cookies.push(c);
  }
}

/** ページの移動だけは Service Worker の範囲の外に出てしまうので、/アプリ名/… と http://localhost:8080/… のリンクを書き換える */
function rewrite(html) {
  const fix = (u) => (u.startsWith(ORIGIN) ? toInner(u) : /^\/(?!\/)/.test(u) && !u.startsWith(PREFIX) ? PREFIX + u : u);
  const text = html
    .replace(/(\s(?:href|src|action|formaction)\s*=\s*)("([^"]*)"|'([^']*)')/gi, (all, a, q, d, s) => a + q[0] + fix(d ?? s) + q[0])
    .replace(/(\blocation(?:\.href)?\s*=\s*|\blocation\.(?:assign|replace)\(\s*)(["'])(\/[^"']*|http:\/\/localhost:8080[^"']*)\2/g, (all, a, q, u) => a + q + fix(u) + q)
    .replace(/(<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*url=)([^"'>]+)/gi, (all, a, u) => a + fix(u));
  const script = `<script>(()=>{const P=${JSON.stringify(PREFIX)},O=${JSON.stringify(ORIGIN)},f=(u)=>u.startsWith(O)?P+u.slice(O.length):u.startsWith("/")&&!u.startsWith("//")&&!u.startsWith(P)?P+u:u;`
    // AI が操作しているあいだは、ダイアログの答えを IDE に聞く（js/page.js）
    + 'for(const k of["alert","confirm","prompt"]){const o=window[k].bind(window);window[k]=(m="",d)=>{let g;try{g=top.ideDialog}catch(e){}return g?g(k,String(m),d):k==="prompt"&&d!==undefined?o(m,d):o(m)}}'
    + 'addEventListener("beforeunload",(e)=>{if(!e.isTrusted)return;let q;try{q=top.ideLeave}catch(x){}if(!q||!q())return;e.stopImmediatePropagation();const s=document.createEvent("BeforeUnloadEvent");s.initEvent("beforeunload",false,true);dispatchEvent(s);if(s.defaultPrevented||s.returnValue)q(true)},true);'
    + 'addEventListener("click",(e)=>{const a=e.target.closest&&e.target.closest("a[href]");if(a)a.setAttribute("href",f(a.getAttribute("href")))},true);'
    + 'addEventListener("submit",(e)=>{const a=e.target.getAttribute("action");if(a)e.target.setAttribute("action",f(a))},true);document.currentScript.remove()})()</scr' + 'ipt>';
  return /<head[^>]*>/i.test(text) ? text.replace(/<head[^>]*>/i, (h) => h + script) : /<html[^>]*>/i.test(text) ? text.replace(/<html[^>]*>/i, (h) => h + script) : /^\s*<!doctype[^>]*>/i.test(text) ? text.replace(/^\s*<!doctype[^>]*>/i, (h) => h + script) : script + text;
}

export const web = new Web();
// ページに差し込んだ処理が呼ぶ。asked は、確認を出すページだったとき
window.ideLeave = (asked) => { if (asked) web.asked = true; return web.quiet > 0; };
