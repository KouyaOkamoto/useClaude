// ブラウザ内の Java（CheerpJ）。javac は CheerpJ の Java 21 ランタイムに入っているものを使い、
// コンパイル・時間切れの確認の差し込み・実行は runner/dojo.jar（dojo.Runner）が行う。
// CheerpJ はメインスレッドで動くので、Java の処理中は画面が止まる。呼び出しは1つずつ順番に行う。
export const CHEERPJ_LOADER = 'https://cjrtnc.leaningtech.com/5.0/loader.js';
export const JAVA_VERSION = 21;

// CheerpJ の中のファイルシステムでは、このページのサーバーが /app/ の下に見える
const JAR = '/app' + new URL('../runner/dojo.jar', import.meta.url).pathname;

class JavaEngine {
  state = 'idle'; // idle | loading | ready | error
  message = '';
  error = null;
  startedAt = 0;
  #listeners = new Set();
  #runner = null;
  #loading = null;
  #queue = Promise.resolve();

  onChange(fn) {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  #set(state, message) {
    this.state = state;
    this.message = message;
    for (const fn of this.#listeners) fn(this);
  }

  /** 読み込みを始める（何度呼んでもよい） */
  start() {
    if (!this.#loading) {
      this.startedAt = performance.now();
      this.#loading = this.#load().catch((e) => {
        console.error(e);
        this.error = e;
        this.#loading = null;
        this.#set('error', String(e?.message ?? e));
        throw e;
      });
    }
    return this.#loading;
  }

  async #load() {
    this.#set('loading', 'Java の実行環境（CheerpJ）を読み込み中…');
    if (!window.cheerpjInit) {
      await new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = CHEERPJ_LOADER;
        s.onload = resolve;
        s.onerror = () => reject(new Error('CheerpJ を読み込めませんでした（ネットワークを確認してください）'));
        document.head.append(s);
      });
    }
    // DB コース: 自作 JDBC ドライバの native メソッド（dojo.pg.Native.call0）を JavaScript で実装する。
    // async 関数（Promise）でよく、CheerpJ が結果を待ってから Java に戻すので、Java からは同期呼び出しに見える
    const natives = {
      async Java_dojo_pg_Native_call0(lib, request) {
        const { db } = await import('./db.js');
        return (await db.bridge()).handle(String(request));
      },
    };
    await window.cheerpjInit({ version: JAVA_VERSION, status: 'none', natives });
    this.#set('loading', '判定ツールを読み込み中…');
    const lib = await window.cheerpjRunLibrary(JAR);
    this.#runner = await lib.dojo.Runner;
    this.#set('loading', 'javac を準備中…（初回は 10 秒ほどかかります）');
    // 画面に文言を出してから重い処理に入る
    await new Promise((r) => setTimeout(r, 30));
    const warm = JSON.parse(String(await this.#runner.warmup(JAR)));
    if (warm.phase === 'internal') throw new Error('javac を起動できませんでした: ' + warm.error);
    this.#set('ready', `準備完了（${((performance.now() - this.startedAt) / 1000).toFixed(1)} 秒）`);
  }

  /**
   * コンパイルして実行する。結果は dojo.Runner.judge の JSON（オブジェクト）。
   * @param {string} files "名前\0ソース\0…"
   * @param {string} mainClass 実行するクラス
   */
  run(files, mainClass, { perTestMs = 1000, totalMs = 6000 } = {}) {
    const job = this.#queue.then(async () => {
      await this.start();
      // ボタンの「実行中…」を描いてから止まる
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      const t = performance.now();
      const out = JSON.parse(String(await this.#runner.judge(JAR, files, mainClass, perTestMs, totalMs)));
      out.totalMs = performance.now() - t;
      return out;
    });
    this.#queue = job.catch(() => {});
    return job;
  }
}

export const java = new JavaEngine();
