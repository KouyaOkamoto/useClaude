// 動きの記録（Claude からの debug。js/agent.js）。通った行と変数・例外・SQL を、起きた順に並べる。
// 行と例外は Java から届く（java/src/ide/Dbg.java）。SQL は、Java と MySQL の間の通信を読む。アプリのコードには手を入れない。
import { workspace, baseName } from './workspace.js';

const dec = new TextDecoder();
const DEPRECATE_EOF = 1 << 24;
const QUERY_ATTRIBUTES = 1 << 27;
const EMPTY = new Uint8Array(0);
const join = (a, b) => { if (!a.length) return b; const out = new Uint8Array(a.length + b.length); out.set(a); out.set(b, a.length); return out; };

/** パケットに分ける。{ sequence, body } */
class Packets {
  #rest = EMPTY;
  *read(bytes) {
    let b = join(this.#rest, bytes);
    while (b.length >= 4) {
      const n = b[0] | b[1] << 8 | b[2] << 16;
      if (b.length < 4 + n) break;
      yield { sequence: b[3], body: b.subarray(4, 4 + n) };
      b = b.subarray(4 + n);
    }
    this.#rest = b.slice();
  }
}

/** 長さや件数。[値, 次の位置]。NULL は null */
function lenenc(b, at) {
  const f = b[at];
  if (f < 251) return [f, at + 1];
  if (f === 251) return [null, at + 1];
  const n = f === 252 ? 2 : f === 253 ? 3 : 8;
  let v = 0;
  for (let i = 0; i < n; i++) v += b[at + 1 + i] * 2 ** (8 * i);
  return [v, at + 1 + n];
}

/** ドライバーが自分のために送るもの。アプリの SQL ではない */
const internal = (sql) => /^\/\* mysql-connector-j|^SET (NAMES|character_set_results|sql_mode|SESSION TRANSACTION READ)|^SELECT @@session\.(transaction_read_only|autocommit|transaction_isolation)/i.test(sql);

/** 1 本の接続。いつ記録が始まってもよいように、最初から見ている */
export class Tap {
  where = '';
  #out = new Packets();
  #in = new Packets();
  #flags = null;
  #prepared = new Map();
  #now = null;
  #used = false;

  send(bytes) {
    for (const { sequence, body: b } of this.#out.read(bytes)) {
      if (this.#flags === null) { this.#flags = new DataView(b.buffer, b.byteOffset).getUint32(0, true); continue; }
      if (sequence !== 0) continue;
      this.#now = null;
      const command = b[0];
      if (command === 0x03 || command === 0x16) {
        let at = 1;
        // 問い合わせに付ける属性。ふつうは 0 個
        if (command === 0x03 && this.#flags & QUERY_ATTRIBUTES) { if (b[1] !== 0) continue; at = 3; }
        const sql = dec.decode(b.subarray(at)).trim();
        if (command === 0x16) this.#now = { prepare: sql, phase: 'first' };
        // つないだ直後の autocommit は、ドライバーが送るもの。アプリが切り替えたものは残す
        else if (!internal(sql) && (this.#used || !/^SET autocommit=1$/i.test(sql))) {
          this.#used = true;
          if (recorder.on) this.#begin(sql);
        }
      } else if (command === 0x17 && recorder.on) {
        const id = new DataView(b.buffer, b.byteOffset).getUint32(1, true);
        this.#begin(`${this.#prepared.get(id) ?? '（不明な SQL）'}　（サーバー側の PreparedStatement なので、値は読めません）`, true);
      }
    }
  }

  #begin(sql, binary = false) {
    const entry = { kind: 'sql', sql, where: this.where, start: performance.now(), ms: null, result: '', sample: '' };
    recorder.add(entry);
    this.#now = { entry, binary, phase: 'first', columns: [], left: 0, rows: 0, sample: [] };
  }

  receive(bytes) {
    for (const { body } of this.#in.read(bytes)) if (this.#now) this.#take(this.#now, body);
  }

  #take(q, b) {
    const done = (text, status = 0) => {
      q.entry.result += (q.entry.result ? '、' : '') + text;
      q.entry.ms = performance.now() - q.entry.start;
      if (status & 8) Object.assign(q, { phase: 'first', columns: [], rows: 0, sample: [] }); else this.#now = null;
    };
    if (b[0] === 0xff) {
      if (q.prepare) { this.#now = null; return; }
      const at = b[3] === 0x23 ? 9 : 3;
      done(`エラー ${b[1] | b[2] << 8}: ${dec.decode(b.subarray(at))}`);
      q.entry.bad = true;
      return;
    }
    if (q.prepare) {
      if (b[0] === 0) this.#prepared.set(new DataView(b.buffer, b.byteOffset).getUint32(1, true), q.prepare);
      this.#now = null;
      return;
    }
    if (q.phase === 'first') {
      if (b[0] === 0) {
        const [n, at] = lenenc(b, 1);
        const [id, next] = lenenc(b, at);
        const change = /^\s*(insert|update|delete|replace)/i.test(q.entry.sql);
        done(change || n ? `${n} 行${id ? `（振られた番号 ${id}）` : ''}` : 'OK', b[next] | b[next + 1] << 8);
        return;
      }
      q.left = lenenc(b, 0)[0] ?? 0;
      q.phase = 'columns';
      return;
    }
    if (q.phase === 'columns') {
      if (q.left > 0) {
        let at = 0;
        let name = '';
        for (let i = 0; i < 5; i++) { const [n, p] = lenenc(b, at); name = dec.decode(b.subarray(p, p + n)); at = p + n; }
        q.columns.push(name);
        // 新しい形式では、列のあとの区切りがない
        if (--q.left === 0 && this.#flags & DEPRECATE_EOF) q.phase = 'rows';
      } else q.phase = 'rows';
      return;
    }
    if (b[0] === 0xfe && b.length < 0xffffff && (this.#flags & DEPRECATE_EOF || b.length < 9)) {
      let at = 3;
      if (this.#flags & DEPRECATE_EOF) at = lenenc(b, lenenc(b, 1)[1])[1];
      const sample = q.sample.map((r) => `\n        ${r}`).join('');
      q.entry.sample += sample + (q.rows > q.sample.length && q.sample.length ? '\n        …' : '');
      done(`${q.rows} 件`, b[at] | b[at + 1] << 8);
      return;
    }
    if (q.rows++ < 3 && !q.binary) {
      const cells = [];
      for (let at = 0, i = 0; i < q.columns.length; i++) {
        const [n, p] = lenenc(b, at);
        const v = n === null ? null : dec.decode(b.subarray(p, p + n));
        cells.push(`${q.columns[i]}=${v === null ? 'NULL' : v.length > 60 ? JSON.stringify(v.slice(0, 60)) + '…' : JSON.stringify(v)}`);
        at = p + (n ?? 0);
      }
      q.sample.push(cells.join(', '));
    }
  }
}

/** パスワードの欄に入れた値。記録には残さない（js/page.js が入れる） */
export const secrets = new Set();
export const mask = (text) => { for (const s of secrets) if (s.length > 2) text = text.replaceAll(s, '＊＊＊').replaceAll(encodeURIComponent(s), '＊＊＊'); return text; };

class Recorder {
  on = false;
  list = [];
  skipped = 0;

  start() { this.on = true; this.clear(); }
  stop() { this.on = false; }
  clear() { this.list = []; this.skipped = 0; }
  add(entry) { if (this.list.length < 1000) this.list.push(entry); else this.skipped++; }

  /** 起きた順の文章。short は、フォルダーから見たパスにする関数 */
  text(short = (p) => p) {
    const out = [];
    const last = new Map();
    let head = '';
    let sql = 0;
    for (const e of this.list) {
      if (e.kind === 'sql') {
        out.push(`  ${e.bad ? '×' : '◆'} SQL ${++sql}${e.where ? `（${e.where}）` : ''}: ${e.sql.replace(/\s+/g, ' ').slice(0, 1000)}\n      → ${e.ms === null ? '応答なし' : `${e.result}（${Math.round(e.ms)} ms）${e.sample}`}`);
        head = e.where ? head : '';
        continue;
      }
      const name = `${e.class ? e.class.replace(/\$/g, '.') + '.' : ''}${e.method.replace('<init>', 'コンストラクター')}`;
      // 同じ呼び出しの中では、前から変わった変数だけを見せる
      const old = last.get(e.call);
      const vars = Object.entries(e.vars).filter(([k, v]) => !old || old[k] !== v).map(([k, v]) => `${k} = ${v}`);
      last.set(e.call, { ...old, ...e.vars });
      const shown = vars.length ? `\n          ${vars.join('\n          ')}` : '';
      if (e.kind === 'throw') {
        out.push(`  × 例外 ${e.exception}${e.message === 'null' ? '' : `: ${e.message}`}（${name}、${e.source}:${e.line}）${e.cause ? `\n      原因: ${e.cause}` : ''}${shown}`);
        continue;
      }
      const now = `${name}　${short(e.file)}`;
      if (`${now}#${e.call}` !== head) { out.push(`${now}${old ? '（続き）' : ''}`); head = `${now}#${e.call}`; }
      const code = (workspace.read(e.file)?.split('\n')[e.line - 1] ?? '').trim().slice(0, 120);
      if (e.kind === 'after') { if (vars.length) out.push(`    （${e.line} 行目の前まで進んだところ）${shown}`); } else out.push(`  ${String(e.line).padStart(4)}| ${code}${shown}`);
    }
    if (this.skipped) out.push(`（多すぎるので、残り ${this.skipped} 回は省きました。場所をしぼるか、--limit で増やせます）`);
    return mask(out.join('\n'));
  }
}
export const recorder = new Recorder();

/** 場所の書き方: BookDao.java、BookDao.java:42、BookDao.java:40-60、BookDao.java#insert。違う形なら null */
export function place(text) {
  const m = /^(.+\.\w+)(?::(\d+)(?:-(\d+))?|#([\w$<>]+))?$/.exec(text.replace(/\\/g, '/'));
  if (!m) return null;
  const [, path, from, to, method = ''] = m;
  return { path: path.replace(/^(\.?\/)+/, ''), from: Number(from ?? 1), to: Number(to ?? from ?? 1e9), method, single: from !== undefined && to === undefined };
}

/** ファイル名だけでも選べるように */
export const candidates = (path, files) => { const exact = files.filter((f) => f === path || f.endsWith('/' + path)); return exact.length ? exact : files.filter((f) => baseName(f) === path); };
