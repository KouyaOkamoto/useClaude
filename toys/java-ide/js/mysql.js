// ページの中の MySQL サーバー（js/mysql-worker.js）の開始・停止と、接続（バイト列のパイプ）。
// Java（Connector/J）からの接続も、画面の MySQL クライアント（js/mysql-client.js）も、同じ connect() を使う。
import { note, track } from './log.js';

class Pipe {
  chunks = [];
  closed = false;
  #waiter = null;

  constructor(server, id) {
    this.server = server;
    this.id = id;
  }

  push(bytes) {
    this.chunks.push(bytes);
    this.#wake();
  }

  end() {
    this.closed = true;
    this.#wake();
  }

  #wake() {
    this.#waiter?.();
    this.#waiter = null;
  }

  send(bytes) {
    if (!this.closed) this.server.worker?.postMessage({ type: 'send', id: this.id, bytes });
  }

  /** 届いているバイト列をまとめて返す。切断なら長さ 0、時間切れなら null */
  async receive(timeout = 0) {
    if (!this.chunks.length && !this.closed) {
      let timer;
      const late = await new Promise((resolve) => {
        this.#waiter = () => resolve(false);
        if (timeout > 0) timer = setTimeout(() => resolve(true), timeout);
      });
      clearTimeout(timer);
      if (late) { this.#waiter = null; return null; }
    }
    if (this.chunks.length === 1) return this.chunks.pop();
    const all = new Uint8Array(this.chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of this.chunks) { all.set(c, at); at += c.length; }
    this.chunks = [];
    return all;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.server.pipes.delete(this.id);
    this.server.worker?.postMessage({ type: 'disconnect', id: this.id });
    this.#wake();
  }
}

export class MySQLServer extends EventTarget {
  state = 'stopped'; // stopped | starting | running | stopping | error
  message = '';
  log = [];
  persist = true;
  worker = null;
  pipes = new Map();
  #calls = new Map();
  #sequence = 0;
  #starting = null;
  #exited = null;
  #shift = 0;

  #set(state, message = '') {
    if (state !== this.state) note(`MySQL: ${state} ${message}`);
    this.state = state;
    this.message = message;
    this.dispatchEvent(new Event('change'));
  }

  #call(type, value) {
    return track(`MySQL ${type}`, new Promise((resolve, reject) => {
      const call = ++this.#sequence;
      this.#calls.set(call, { resolve, reject });
      this.worker.postMessage({ type, call, value });
    }));
  }

  /** 起動する。戻り値の fresh は、まっさらなデータディレクトリーで始まったかどうか */
  start() {
    return (this.#starting ??= this.#start().catch((e) => {
      this.#starting = null;
      this.#kill();
      this.#set('error', e.message);
      throw e;
    }));
  }

  async #start() {
    this.#set('starting', '読み込み中…');
    if (!crossOriginIsolated) throw new Error('このページは cross-origin isolated ではないため、MySQL を動かせません（Service Worker が使えないブラウザか、プライベートウィンドウです）');
    this.worker = new Worker(new URL('./mysql-worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }) => this.#message(data);
    this.worker.onerror = (e) => {
      for (const c of this.#calls.values()) c.reject(new Error(e.message || 'MySQL の Worker が止まりました'));
      this.#calls.clear();
    };
    const result = await this.#call('start');
    this.persist = result.persist;
    if (this.#shift) await this.#call('clock', this.#shift);
    this.#set('running');
    return result;
  }

  #message(m) {
    switch (m.type) {
      case 'data': this.pipes.get(m.id)?.push(m.bytes); break;
      case 'closed':
        this.pipes.get(m.id)?.end();
        this.pipes.delete(m.id);
        break;
      case 'reply': {
        const c = this.#calls.get(m.call);
        this.#calls.delete(m.call);
        if (m.error) c?.reject(new Error(m.error));
        else c?.resolve(m.value);
        break;
      }
      case 'progress': if (this.state === 'starting') this.#set('starting', m.message); break;
      case 'log':
        this.log.push(m.line);
        if (this.log.length > 1000) this.log.shift();
        break;
      case 'save-error': this.dispatchEvent(Object.assign(new Event('save-error'), { message: m.message })); break;
      case 'exit':
        if (this.state === 'stopping') { this.#exited?.(); break; }
        for (const c of this.#calls.values()) c.reject(new Error(m.message || `MySQL が終了しました（${m.code}）`));
        this.#calls.clear();
        this.#kill();
        this.#starting = null;
        this.#set('error', m.message || `MySQL が終了しました（${m.code}）`);
        break;
      default:
    }
  }

  #kill() {
    this.worker?.terminate();
    this.worker = null;
    for (const p of this.pipes.values()) p.end();
    this.pipes.clear();
  }

  /** 接続する。起動中なら待つ。止まっていれば null */
  async connect() {
    if (this.state === 'starting') await this.start().catch(() => {});
    if (this.state !== 'running') return null;
    const id = await this.#call('connect');
    if (!id) return null;
    const pipe = new Pipe(this, id);
    this.pipes.set(id, pipe);
    return pipe;
  }

  /** 時計を ms だけずらす。NOW() も SYSDATE() も DEFAULT CURRENT_TIMESTAMP も変わり、時計は進む。どの接続にも効く */
  async setClock(ms) {
    if (ms === this.#shift) return;
    // 2038 年以降の時刻を見ると、MySQL は自分で終了する
    if (ms && !(Date.now() + ms > 0 && Date.now() + ms < Date.UTC(2038, 0, 10))) throw new Error('MySQL が対応していない日付です（1970 年から 2037 年まで）');
    this.#shift = ms;
    if (this.state === 'running') await this.#call('clock', ms);
  }

  /** 書き込みを IndexedDB に写し終わるまで待つ */
  save() { return this.state === 'running' ? this.#call('save') : Promise.resolve(); }

  async stop() {
    if (this.state !== 'running') return;
    this.#set('stopping');
    const exited = new Promise((r) => { this.#exited = r; });
    await this.#call('stop');
    // きれいに終わらなくても、InnoDB は次の起動で回復できる
    await Promise.race([exited, new Promise((r) => setTimeout(r, 8000))]);
    await Promise.race([this.#call('stopped'), new Promise((r) => setTimeout(r, 5000))]);
    this.#kill();
    this.#starting = null;
    this.#set('stopped');
  }

  /** データベースをすべて消して、インストールした直後の状態に戻す（再インストールにあたる） */
  async reset() {
    await this.stop();
    this.#kill();
    this.#starting = null;
    await new Promise((resolve, reject) => {
      const r = indexedDB.deleteDatabase('/db-java-ide');
      r.onsuccess = resolve;
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('別のタブで使用中です。ほかのタブを閉じてからやり直してください'));
    });
    this.#set('stopped');
  }
}
