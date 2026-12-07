// ブラウザの中の PostgreSQL（PGlite）。DB コースの問題を開いたときに読み込む（約 16 MB。2回目からはブラウザのキャッシュ）。
// Java からは自作の JDBC ドライバが CheerpJ の native メソッド経由で（js/java.js）、SQL コンソールと SQL の問題からは直接使う。
// セッションは1つだけ。判定はテストごとに DB を初期化し、判定のあとは問題の初期データに戻す。
import { PgBridge } from './pg.js';

const PGLITE = new URL('../vendor/pglite/index.js', import.meta.url).href;

class DbEngine {
  state = 'idle'; // idle | loading | ready | error
  message = '';
  #loading = null;
  #listeners = new Set();

  onChange(fn) {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  #set(state, message) {
    this.state = state;
    this.message = message;
    for (const fn of this.#listeners) fn(this);
  }

  /** PGlite を読み込んで PgBridge を返す（何度呼んでもよい） */
  bridge() {
    if (!this.#loading) {
      const t = performance.now();
      this.#set('loading', 'PostgreSQL（PGlite）を読み込み中…');
      this.#loading = import(PGLITE)
        .then(({ PGlite }) => PgBridge.create(PGlite))
        .then((b) => {
          this.#set('ready', `PostgreSQL 準備完了（${((performance.now() - t) / 1000).toFixed(1)} 秒）`);
          return b;
        })
        .catch((e) => {
          console.error(e);
          this.#loading = null;
          this.#set('error', 'PostgreSQL を読み込めませんでした: ' + (e?.message ?? e));
          throw e;
        });
    }
    return this.#loading;
  }

  /** 問題の初期データに戻す */
  async reset(setup) {
    const b = await this.bridge();
    await b.reset(setup ?? '');
    return b;
  }
}

export const db = new DbEngine();
