// ブラウザ内の Java（CheerpJ・Java 21）。中身は vendor/jars/ide.jar（java/src/ide）。
// CheerpJ はページのメインスレッドで動く。利用者のプログラムはループのたびに制御を返すので、実行中も画面は動く。
import { TAB, whenClosed } from './tab.js';
import { maven } from './maven.js';
import { workspace, toBytes } from './workspace.js';
import { note, track, listeners } from './log.js';
import { Tap, recorder } from './trace.js';

const LOADER = 'https://cjrtnc.leaningtech.com/5.0/loader.js';
const jar = (n) => '/app' + new URL(`../vendor/jars/${n}.jar`, import.meta.url).pathname;
const CORE = [jar('ide'), jar('mysql-connector-j-9.7.0')];
const TOMCAT = ['tomcat-embed-core-11.0.30', 'tomcat-embed-jasper-11.0.30', 'tomcat-embed-el-11.0.30', 'tomcat-annotations-api-11.0.30', 'tomcat-dbcp-11.0.30'].map(jar);
/** JUnit 5。プロジェクトのビルド・パスにあるときだけ使う（中身を読むのも、そのとき初めて） */
const JUNIT = ['junit-jupiter-api-5.14.5', 'junit-jupiter-params-5.14.5', 'junit-jupiter-engine-5.14.5', 'junit-platform-commons-1.14.5', 'junit-platform-engine-1.14.5', 'junit-platform-launcher-1.14.5', 'opentest4j-1.3.0', 'apiguardian-api-1.1.2'].map((n) => jar('junit/' + n));
/** /files は、同じサイトのタブで共有される。分けないと、別のタブを開いたときに作業フォルダーが空になり、
 * 「プログラムがファイルを消した」と見えて、ワークスペースからも消えてしまう */
const TABS = '/files/tabs';
const HOME = `${TABS}/${TAB}`;
export const CWD = HOME + '/ws';
const enc = new TextEncoder();
const signed = (u8) => new Int8Array(u8.buffer, u8.byteOffset, u8.byteLength);
const unsigned = (b) => new Uint8Array(b);

/** 記録のための読み取りで間違えても、本来の通信は止めない */
const tapped = (f) => { try { f(); } catch (e) { console.warn('SQL を記録できませんでした', e); } };

class Java extends EventTarget {
  state = 'idle'; // idle | loading | ready | error
  message = '';
  /** 実行中のもの: 番号 → { out(err, bytes), exit(status), event } */
  consoles = new Map();
  /** デバッガ: js/debug.js が入れる */
  onSuspend = async () => 'r';
  onRequest = null;
  mysql = null;
  #main = null;
  #loading = null;
  #queue = Promise.resolve();
  #sequence = 0;
  #pipes = new Map();
  #inputs = new Map();
  #written = new Map();
  #responses = new Map();
  #serverJobs = new Map();

  #set(state, message = '') {
    if (this.#error && state !== 'error') return;
    this.state = state;
    this.message = message;
    note(`Java: ${state} ${message}`);
    this.dispatchEvent(new Event('change'));
  }

  start() {
    return (this.#loading ??= Promise.race([this.#load(), this.#failure]).catch((e) => {
      console.error(e);
      this.#set('error', String(e?.message ?? e));
      throw e;
    }));
  }

  async #load() {
    this.#set('loading', 'Java を読み込み中…');
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = LOADER;
      s.crossOrigin = 'anonymous';
      s.onload = resolve;
      s.onerror = () => reject(new Error('Java の実行環境（CheerpJ）を読み込めませんでした。ネットワークを確認してください'));
      document.head.append(s);
    });
    await window.cheerpjInit({ version: 21, status: 'none', natives: this.#natives(), javaProperties: ['user.dir=' + CWD, 'java.awt.headless=true', 'spring.output.ansi.enabled=never'] });
    const lib = await window.cheerpjRunLibrary([...CORE, ...TOMCAT].join(':'));
    this.#main = await lib.ide.Main;
    this.#set('loading', 'コンパイラを準備中…');
    await new Promise((r) => setTimeout(r, 30));
    const error = String(await this.#main.init(CORE.join(':')));
    if (error) throw new Error(error);
    // 前回の実行の残り（作業フォルダー）を消しておく
    await this.#main.clear(HOME);
    // 閉じたタブの分も
    for (const id of String(await this.#main.folders(TABS)).split('\n')) if (id && id !== TAB) await whenClosed(id, () => this.#main.remove(`${TABS}/${id}`));
    this.#set('ready');
  }

  #natives() {
    const pipes = this.#pipes;
    return {
      Java_ide_Native_out: (lib, id, err, b) => { this.consoles.get(id)?.out(err, unsigned(b)); },
      Java_ide_Native_stdin: async (lib, id) => {
        const line = await new Promise((resolve) => {
          this.#inputs.set(id, resolve);
          this.consoles.get(id)?.wait?.(true);
        });
        this.#inputs.delete(id);
        this.consoles.get(id)?.wait?.(false);
        return signed(enc.encode(line));
      },
      Java_ide_Native_pause: () => new Promise((r) => setTimeout(r, 0)),
      Java_ide_Native_event: (lib, json) => { this.#event(JSON.parse(String(json))); },
      Java_ide_Native_suspend: (lib, json) => this.onSuspend(JSON.parse(String(json))),
      Java_ide_Native_response: (lib, id, status, headers, body) => {
        const h = String(headers).split('\0');
        const list = [];
        for (let i = 0; i + 1 < h.length; i += 2) list.push([h[i], h[i + 1]]);
        this.#responses.get(id)?.({ status, headers: list, body: unsigned(body) });
        this.#responses.delete(id);
      },
      Java_ide_Native_dbOpen: async (lib, console) => {
        const p = await this.mysql?.connect();
        if (!p) return 0;
        p.console = console;
        p.tap = new Tap();
        pipes.set(p.id, p);
        return p.id;
      },
      Java_ide_Native_dbSend: (lib, id, b) => {
        const p = pipes.get(id);
        const bytes = unsigned(b);
        tapped(() => p?.tap.send(bytes));
        p?.send(bytes);
      },
      Java_ide_Native_dbReceive: async (lib, id, timeout) => {
        const p = pipes.get(id);
        if (!p) return new Int8Array(0);
        const b = await p.receive(timeout);
        if (b) tapped(() => p.tap.receive(b));
        return b && signed(b);
      },
      Java_ide_Native_pbkdf2: async (lib, hash, password, salt, iterations, bits) => {
        try {
          const key = await crypto.subtle.importKey('raw', unsigned(password).slice(), 'PBKDF2', false, ['deriveBits']);
          return signed(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: String(hash), salt: unsigned(salt).slice(), iterations }, key, bits)));
        } catch (e) { console.warn('PBKDF2 は Java で計算します', e); return null; }
      },
      Java_ide_Native_dbClose: (lib, id) => {
        pipes.get(id)?.close();
        pipes.delete(id);
      },
    };
  }

  #event(e) {
    if (e.type === 'exit') {
      this.#drop(e.console);
      this.consoles.get(e.console)?.exit(e.status);
      this.consoles.delete(e.console);
    } else if (e.type === 'trace') {
      if (recorder.on) recorder.add(e);
    } else if (e.type === 'db') {
      const tap = this.#pipes.get(e.connection)?.tap;
      if (tap) tap.where = `${e.source}:${e.line}`;
    } else if (e.type === 'test') {
      this.consoles.get(e.console)?.test?.(e);
    } else if (e.type === 'server') {
      this.#serverJobs.get(e.job)?.(e);
      this.#serverJobs.delete(e.job);
    }
  }

  /** 閉じ忘れた DB 接続を切る（本物でもプログラムが終われば切れる） */
  #drop(console) {
    for (const [id, p] of this.#pipes) if (p.console === console) { p.close(); this.#pipes.delete(id); }
  }

  /** 部品を読めなかった。CheerpJ は二度と読み直さないので、待っている処理も、このあとの処理も、失敗として終わらせる */
  #error = null;
  #fail;
  #failure = new Promise((_, no) => { this.#fail = no; });
  broken(name) {
    if (this.#error) return;
    const error = `${name}を読み込めませんでした。ネットワークを確かめて、IDE を読み込み直してください（sh .java-ide/ide.sh restart）。`;
    this.#error = new Error(error);
    this.#failure.catch(() => {});
    this.#fail(this.#error);
    this.#set('error', error);
    for (const [job, done] of this.#serverJobs) { this.#serverJobs.delete(job); done({ error }); }
    for (const [id, done] of this.#responses) { this.#responses.delete(id); done({ status: 500, headers: [['Content-Type', 'text/plain; charset=utf-8']], body: enc.encode(error) }); }
  }

  /** Java のメソッドは1つずつ呼ぶ */
  #call(name, ...args) {
    const job = this.#queue.then(async () => {
      await this.start();
      if (this.#error) throw this.#error;
      return track(`Java ${name}`, Promise.race([this.#main[name](...args), this.#failure]));
    });
    this.#queue = job.catch(() => {});
    return job;
  }

  // ---------------------------------------------------------------- コンパイル

  /** プロジェクトのコンパイルに渡すもの。overrides は保存していないエディタの内容 */
  async #input(name, overrides = null, skip = [], deploying = false) {
    const p = workspace.project(name);
    const libs = [];
    for (const l of p.libs) {
      const path = `${HOME}/libs/${l}`;
      const data = workspace.read(l);
      if (this.#written.get(path) !== data) {
        const error = String(await this.#call('write', path, signed(toBytes(data).slice())));
        if (error) throw new Error(error);
        this.#written.set(path, data);
      }
      libs.push(path);
    }
    // /files（IndexedDB）に置くと、いくつものスレッドが同時に読んだときに、あるのに「ない」になることがある。配備も、ここに置いたものを使う（java/src/ide/Libs.java）
    for (const { jar, scope } of (await maven.of(name)).jars) {
      if (deploying && scope === 'test') continue;
      const path = `/str/${jar.id}`; // フォルダーは作れない
      if (this.#written.get(path) !== jar) {
        window.cheerpOSAddStringFile(path, await jar.load());
        this.#written.set(path, jar);
      }
      libs.push(path);
    }
    const files = workspace.javaFiles(name).filter((k) => !skip.some((s) => k.startsWith(s + '/'))).map((k) => k + '\0' + (overrides?.get(k) ?? workspace.read(k)) + '\0').join('');
    return { p, libs, files, classPath: [...CORE, ...(p.web ? TOMCAT : []), ...(p.junit ? JUNIT : []), ...libs].join(':') };
  }

  async #put(path, data) {
    const error = String(await this.#call('write', path, signed(toBytes(data).slice())));
    if (error) throw new Error(error);
    this.#written.set(path, data);
  }

  async check(name, overrides) {
    const { files, classPath } = await this.#input(name, overrides);
    return JSON.parse(String(await this.#call('check', classPath, files)));
  }

  async complete(name, overrides, file, offset) {
    const { files, classPath } = await this.#input(name, overrides);
    const r = JSON.parse(String(await this.#call('complete', classPath, files, file, offset)));
    if (r.error) throw new Error(r.error);
    return r;
  }

  async types(junit = false) { return JSON.parse(String(await this.#call('types', [...CORE, ...TOMCAT, ...(junit ? JUNIT : [])].join(':')))); }

  // ---------------------------------------------------------------- 実行

  /** 作業フォルダー（C:\\workspace_java\\プロジェクト にあたる）に、プロジェクトのファイルをそろえる */
  async #folder(name) {
    const want = new Map(workspace.under(name).filter((k) => !k.endsWith('/')).map((k) => [k.slice(name.length + 1), workspace.read(k)]));
    if (this.cwdProject !== name) {
      await this.#call('clear', CWD);
      for (const k of [...this.#written.keys()]) if (k.startsWith(CWD + '/')) this.#written.delete(k);
      this.cwdProject = name;
    }
    const now = JSON.parse(String(await this.#call('list', CWD)));
    for (const k of Object.keys(now)) if (!want.has(k)) await this.#call('remove', `${CWD}/${k}`);
    for (const [k, data] of want) {
      const path = `${CWD}/${k}`;
      if (now[k] && this.#written.get(path) === data) continue;
      await this.#call('write', path, signed(toBytes(data).slice()));
      this.#written.set(path, data);
    }
    return JSON.parse(String(await this.#call('list', CWD)));
  }

  /** プログラムが作ったり書き換えたりしたファイルを、ワークスペースに取り込む */
  async #collect(name, before) {
    const { isTextPath, decodeText } = await import('./workspace.js');
    const after = JSON.parse(String(await this.#call('list', CWD)));
    const changes = new Map();
    for (const [k, [size, time]] of Object.entries(after)) {
      if (before[k] && before[k][0] === size && before[k][1] === time) continue;
      const bytes = unsigned(await this.#call('read', `${CWD}/${k}`));
      const data = isTextPath(k) ? decodeText(bytes) : bytes;
      if (data === workspace.read(`${name}/${k}`)) continue;
      this.#written.set(`${CWD}/${k}`, data);
      changes.set(`${name}/${k}`, data);
    }
    for (const k of Object.keys(before)) if (!after[k]) changes.set(`${name}/${k}`, undefined);
    if (changes.size && this.cwdProject === name) await workspace.apply(changes);
  }

  /** console は { out, wait, exit }。breakpoints が文字列ならデバッグ実行。戻り値は番号 */
  run(name, mainClass, args, console, breakpoints = null) {
    return this.#launch(name, console, (id, classPath, path, files) => this.#call('run', id, classPath, path, files, mainClass, args, breakpoints));
  }

  /** JUnit のテストを動かす。selection は [クラス名、クラス名#メソッド名、@JUnit の番号]。経過は console.test に届く */
  test(name, selection, console, breakpoints = null) {
    return this.#launch(name, console, (id, classPath, path, files) => this.#call('test', id, classPath, path, JUNIT.join(':'), files, selection.join('\0'), breakpoints));
  }

  async #launch(name, console, call) {
    await this.start();
    const before = await this.#folder(name);
    const { p, libs, files, classPath } = await this.#input(name);
    const id = ++this.#sequence;
    const run = [...libs, ...p.sources.map((s) => `${CWD}/${s.slice(name.length + 1)}/`)].join(':');
    this.consoles.set(id, {
      ...console,
      exit: (status) => {
        console.exit(status);
        this.#collect(name, before).catch((e) => globalThis.console.warn(e));
      },
    });
    const error = String(await call(id, classPath, run, files));
    if (error) {
      this.consoles.delete(id);
      throw new Error(error);
    }
    return id;
  }

  input(id, line) { this.#inputs.get(id)?.(line); }

  async stop(id) {
    await this.#main.stop(id);
    this.#inputs.get(id)?.('');
    this.dispatchEvent(Object.assign(new Event('stop'), { console: id }));
    // DB の応答を待っているなら、接続を切って戻らせる
    setTimeout(() => { if (this.consoles.has(id)) this.#drop(id); }, 300);
  }

  /** 作業フォルダーのあるタブの番号（検証用） */
  async folders() { return String(await this.#call('folders', TABS)).split('\n').filter(Boolean); }

  /** 止めずに記録する。places は "ファイル\t最初の行\t最後の行\tメソッド\n…"、limit は行の数。0 で終わる。戻り値は省いた数 */
  async record(places, limit) { return Number(await this.#call('record', places, limit)); }

  /** サーバーの中の日付をずらす（scenario の --today）。ms が null なら変えない。日付をずらせないファイルを返す */
  async today(ms = null) { return String(await this.#call('today', ms === null ? '' : String(ms))).split('\n').filter(Boolean); }

  /** カバレッジ。start で記録を始め、report で JSON を返す */
  async coverage(what) { return String(await this.#call('coverage', what)); }

  breakpoints(text) { return this.state === 'ready' ? this.#main.breakpoints(text) : undefined; }
  skipBreakpoints(skip) { return this.state === 'ready' ? this.#main.skipBreakpoints(skip) : undefined; }

  // ---------------------------------------------------------------- サーバー

  async #server(job, method, ...args) {
    const done = new Promise((r) => this.#serverJobs.set(job, r));
    const error = String(await this.#call(method, ...args));
    if (error) { this.#serverJobs.delete(job); throw new Error(error); }
    const e = await track(`Tomcat ${job}`, done);
    if (e.error) throw new Error(e.error);
    return e.ms;
  }

  async serverStart(console) {
    await this.start();
    const id = ++this.#sequence;
    this.consoles.set(id, console);
    const ms = await this.#server('start', 'serverStart', id, HOME + '/tomcat');
    return { id, ms };
  }

  /** Web アプリの中身を置く。screen は、js/front.js がまとめた画面のファイル。戻り値は { folder, changed } */
  async publish(name, screen = null) {
    const p = workspace.project(name);
    const folder = `${HOME}/tomcat/webapps/${p.context.replace(/\//g, '#') || 'ROOT'}`;
    const want = new Map();
    for (const k of workspace.under(p.webapp)) if (!k.endsWith('/') && !/\/WEB-INF\/lib\/mysql-connector[^/]*$/i.test(k)) want.set(k.slice(p.webapp.length + 1), workspace.read(k));
    // テストは配備しない
    for (const s of p.sources.filter((x) => !p.tests.includes(x))) for (const k of workspace.under(s)) if (!k.endsWith('/') && !k.endsWith('.java') && !k.startsWith(p.webapp + '/')) want.set('WEB-INF/classes/' + k.slice(s.length + 1), workspace.read(k));
    for (const [k, data] of screen ?? []) want.set(k, data);
    let changed = 0;
    for (const [k, data] of want) {
      const path = `${folder}/${k}`;
      if (this.#written.get(path) === data) continue;
      await this.#put(path, data);
      changed++;
    }
    for (const path of [...this.#written.keys()]) {
      if (path.startsWith(folder + '/') && !want.has(path.slice(folder.length + 1))) {
        await this.#call('remove', path);
        this.#written.delete(path);
        changed++;
      }
    }
    await this.#call('refreshPages');
    return { folder, changed };
  }

  async deploy(server, name, breakpoints = null, screen = null) {
    const { folder } = await this.publish(name, screen);
    const { p, files, classPath } = await this.#input(name, null, workspace.project(name).tests, true);
    return this.#server('deploy', 'deploy', server, p.context ? '/' + p.context : '', folder, classPath, files, breakpoints);
  }

  async request(server, { method, uri, query, headers, body }) {
    const id = ++this.#sequence;
    const done = new Promise((r) => this.#responses.set(id, r));
    // CheerpJ は同時に2つ呼び出すと失敗する（1ページの CSS と JS が同時に来る）ので、順番に渡す。
    // 渡すだけですぐ戻り、中身は Java のスレッドが処理するので、ブレークポイントで止まっていても詰まらない
    await this.#call('request', server, id, method, uri, query, headers.map(([k, v]) => `${k}\0${v}\0`).join(''), signed(body));
    return track(`Tomcat への要求 ${method} ${uri}`, done);
  }

  async serverStop(id) {
    await this.#server('stop', 'serverStop', id);
    this.#drop(id);
    this.consoles.delete(id);
  }
}

export const java = new Java();

// Java の部品（jar）を読めなかったとき、CheerpJ は記録に書くだけで、待っている処理は終わらない。ここで失敗にする
listeners.add((text) => { const m = /^Network error for (\S+):/.exec(text); if (m) java.broken(m[1].startsWith('http') ? `Java の部品（${m[1].split('/').pop()}）` : 'Java の部品'); });
