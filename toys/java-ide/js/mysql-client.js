// 画面（MySQL コマンドライン・データベースビュー・SQL ファイルの実行）用の、小さな MySQL クライアント。
// サーバーとは本物の MySQL プロトコルで話す（ユーザー認証も本物）。結果はテキスト形式で受け取る。

const enc = new TextEncoder();
const dec = new TextDecoder();

const LONG_PASSWORD = 1, LONG_FLAG = 4, CONNECT_WITH_DB = 8, PROTOCOL_41 = 512, TRANSACTIONS = 8192, SECURE = 32768,
  MULTI_RESULTS = 1 << 17, PLUGIN_AUTH = 1 << 19;
const UTF8MB4 = 255;

export const NUMERIC = new Set([0, 1, 2, 3, 4, 5, 8, 9, 13, 246]);

/** バイナリーの列（BLOB など）か。値は 0x… の文字列で渡す */
export const isBinary = (c) => c.charset === 63 && [252, 253, 254, 16, 255, 249, 250, 251].includes(c.type);

export class MySQLError extends Error {
  constructor(code, state, message) {
    super(message);
    this.code = code;
    this.state = state;
  }

  /** mysql コマンドと同じ書き方 */
  toString() { return `ERROR ${this.code} (${this.state}): ${this.message}`; }
}

class Reader {
  at = 0;
  constructor(b) { this.b = b; }
  int(n) {
    let v = 0;
    for (let i = 0; i < n; i++) v += this.b[this.at++] * 2 ** (8 * i);
    return v;
  }
  lenenc() {
    const f = this.b[this.at++];
    if (f < 251) return f;
    if (f === 251) return null;
    return this.int(f === 252 ? 2 : f === 253 ? 3 : 8);
  }
  bytes(n) { return this.b.subarray(this.at, this.at += n); }
  lenencBytes() {
    const n = this.lenenc();
    return n === null ? null : this.bytes(n);
  }
  text() {
    const b = this.lenencBytes();
    return b === null ? null : dec.decode(b);
  }
  zero() {
    const e = this.b.indexOf(0, this.at);
    const b = this.b.subarray(this.at, e < 0 ? this.b.length : e);
    this.at = e < 0 ? this.b.length : e + 1;
    return b;
  }
  rest() { return this.b.subarray(this.at); }
}

const sha256 = async (...parts) => {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return new Uint8Array(await crypto.subtle.digest('SHA-256', all));
};

async function scramble(password, nonce) {
  if (!password) return new Uint8Array(0);
  const a = await sha256(enc.encode(password));
  const b = await sha256(await sha256(a), nonce);
  return a.map((x, i) => x ^ b[i]);
}

export class MySQLClient {
  database = '';
  #buffer = new Uint8Array(0);
  #sequence = 0;
  #queue = Promise.resolve();

  static async connect(server, { user = 'root', password = '', database = '' } = {}) {
    const pipe = await server.connect();
    if (!pipe) throw new MySQLError(2003, 'HY000', "Can't connect to MySQL server on 'localhost:3306' (10061)");
    const c = new MySQLClient();
    c.pipe = pipe;
    c.user = user;
    try {
      await c.#handshake(user, password, database);
    } catch (e) {
      pipe.close();
      throw e;
    }
    c.database = database;
    return c;
  }

  get closed() { return this.pipe.closed; }

  async #packet() {
    const parts = [];
    for (;;) {
      while (this.#buffer.length < 4 || this.#buffer.length < 4 + (this.#buffer[0] | this.#buffer[1] << 8 | this.#buffer[2] << 16)) {
        const more = await this.pipe.receive();
        if (!more.length) throw new MySQLError(2013, 'HY000', 'Lost connection to MySQL server during query');
        const all = new Uint8Array(this.#buffer.length + more.length);
        all.set(this.#buffer);
        all.set(more, this.#buffer.length);
        this.#buffer = all;
      }
      const n = this.#buffer[0] | this.#buffer[1] << 8 | this.#buffer[2] << 16;
      this.#sequence = this.#buffer[3] + 1;
      parts.push(this.#buffer.subarray(4, 4 + n));
      this.#buffer = this.#buffer.subarray(4 + n);
      if (n < 0xffffff) break;
    }
    let b = parts[0];
    if (parts.length > 1) b = new Uint8Array(await new Blob(parts).arrayBuffer());
    if (b[0] === 0xff) {
      const r = new Reader(b);
      r.at = 1;
      const code = r.int(2);
      let state = 'HY000';
      if (b[3] === 0x23) { r.at = 4; state = dec.decode(r.bytes(5)); }
      throw new MySQLError(code, state, dec.decode(r.rest()));
    }
    return b;
  }

  #write(payload) {
    const out = [];
    for (let i = 0; ; i += 0xffffff) {
      const part = payload.subarray(i, i + 0xffffff);
      out.push(new Uint8Array([part.length & 255, part.length >> 8 & 255, part.length >> 16, this.#sequence++ & 255]), part);
      if (part.length < 0xffffff) break;
    }
    const all = new Uint8Array(out.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of out) { all.set(p, at); at += p.length; }
    this.pipe.send(all);
  }

  async #handshake(user, password, database) {
    const r = new Reader(await this.#packet());
    r.int(1);
    this.serverVersion = dec.decode(r.zero());
    this.connectionId = r.int(4);
    const nonce = [...r.bytes(8)];
    r.at += 1 + 2 + 1 + 2 + 2;
    const n = r.int(1);
    r.at += 10;
    nonce.push(...r.bytes(Math.max(13, n - 8)).subarray(0, 12));
    const flags = LONG_PASSWORD | LONG_FLAG | PROTOCOL_41 | TRANSACTIONS | SECURE | MULTI_RESULTS | PLUGIN_AUTH | (database ? CONNECT_WITH_DB : 0);
    const auth = await scramble(password, new Uint8Array(nonce));
    const head = new DataView(new ArrayBuffer(32));
    head.setUint32(0, flags >>> 0, true);
    head.setUint32(4, 1 << 24, true);
    head.setUint8(8, UTF8MB4);
    this.#write(new Uint8Array([
      ...new Uint8Array(head.buffer), ...enc.encode(user), 0, auth.length, ...auth,
      ...(database ? [...enc.encode(database), 0] : []), ...enc.encode('caching_sha2_password'), 0,
    ]));
    for (;;) {
      const b = await this.#packet();
      if (b[0] === 0) return;
      if (b[0] === 0xfe) { // 認証方式の切り替え
        const s = new Reader(b);
        s.at = 1;
        const plugin = dec.decode(s.zero());
        if (plugin !== 'caching_sha2_password') throw new MySQLError(2059, 'HY000', `Authentication plugin '${plugin}' cannot be loaded`);
        this.#write(await scramble(password, s.rest().subarray(0, 20)));
      } else if (b[0] === 1 && b[1] === 4) { // サーバーがまだ覚えていないパスワード。メモリの中の通信なのでそのまま送る
        this.#write(enc.encode(password + '\0'));
      }
    }
  }

  /** 1つの文を実行する。結果は1つ以上（ストアドプロシージャの CALL など） */
  query(sql) {
    const job = this.#queue.then(() => this.#query(sql));
    this.#queue = job.catch(() => {});
    return job;
  }

  async #query(sql) {
    this.#sequence = 0;
    this.#write(concat(3, enc.encode(sql)));
    const results = [];
    let more = true;
    while (more) {
      const b = await this.#packet();
      const r = new Reader(b);
      if (b[0] === 0) {
        r.at = 1;
        const affected = r.lenenc();
        const insertId = r.lenenc();
        const status = r.int(2);
        const warnings = r.int(2);
        results.push({ affected, insertId, warnings, info: dec.decode(r.rest()) });
        more = (status & 8) !== 0;
        continue;
      }
      if (b[0] === 0xfb) { // LOAD DATA LOCAL: 使えないので空で答える
        this.#write(new Uint8Array(0));
        continue;
      }
      const columns = [];
      for (let n = r.lenenc(); n > 0; n--) {
        const c = new Reader(await this.#packet());
        c.text();
        const schema = c.text();
        const table = c.text();
        const orgTable = c.text();
        const name = c.text();
        const orgName = c.text();
        c.lenenc();
        const charset = c.int(2);
        const length = c.int(4);
        const type = c.int(1);
        const flags = c.int(2);
        columns.push({ schema, table, orgTable, name, orgName, charset, length, type, flags });
      }
      await this.#packet(); // EOF
      const rows = [];
      for (;;) {
        const p = await this.#packet();
        const x = new Reader(p);
        if (p[0] === 0xfe && p.length < 9) {
          x.at = 1;
          const warnings = x.int(2);
          more = (x.int(2) & 8) !== 0;
          results.push({ columns, rows, warnings });
          break;
        }
        rows.push(columns.map((c) => {
          const v = x.lenencBytes();
          if (v === null) return null;
          // バイナリーの列（BLOB など）は mysql コマンドと同じく 0x… で見せる
          if (isBinary(c)) return '0x' + [...v].map((y) => y.toString(16).padStart(2, '0').toUpperCase()).join('');
          return dec.decode(v);
        }));
      }
    }
    const use = /^\s*use\s+`?([^`;\s]+)`?/i.exec(sql);
    if (use) this.database = use[1];
    return results;
  }

  close() {
    if (!this.pipe.closed) {
      this.#sequence = 0;
      this.#write(new Uint8Array([1]));
    }
    this.pipe.close();
  }
}

function concat(first, bytes) {
  const b = new Uint8Array(bytes.length + 1);
  b[0] = first;
  b.set(bytes, 1);
  return b;
}

/**
 * SQL を文に分ける。文字列・コメントの中の ; では切らず、DELIMITER にも対応する。
 * 戻り値は { sql, end（\G なら 'G'）, from }。最後の、まだ終わっていない文は rest に入る。
 */
export function splitSql(text) {
  const list = [];
  let delimiter = ';';
  let from = 0;
  let i = 0;
  const push = (to, end, next) => {
    const sql = text.slice(from, to);
    if (stripComments(sql).trim()) list.push({ sql: sql.trim(), end, from: from + sql.search(/\S/) });
    from = i = next;
  };
  while (i < text.length) {
    const c = text[i];
    if (!text.slice(from, i).trim()) {
      const d = /^delimiter[ \t]+(\S+)[^\n]*(\n|$)/i.exec(text.slice(i, i + 200));
      if (d) { delimiter = d[1]; from = i = i + d[0].length; continue; }
    }
    if (text.startsWith(delimiter, i)) { push(i, delimiter, i + delimiter.length); continue; }
    if (c === '\\' && (text[i + 1] === 'G' || text[i + 1] === 'g')) { push(i, text[i + 1], i + 2); continue; }
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\' && c !== '`') i++;
      i++;
    } else if (c === '#' || (c === '-' && text[i + 1] === '-' && /\s|$/.test(text[i + 2] ?? ''))) {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2);
      i = e < 0 ? text.length : e + 2;
    } else i++;
  }
  return { list, rest: text.slice(from), delimiter };
}

const stripComments = (s) => s.replace(/\/\*(?!!)[\s\S]*?\*\/|(^|\s)(--\s[^\n]*|--$|#[^\n]*)/g, '$1');

/** 等幅での表示幅（全角は2） */
export function width(s) {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    w += c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff)
      || (c >= 0xfe30 && c <= 0xfe6f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || c >= 0x1f300) ? 2 : 1;
  }
  return w;
}

/** mysql コマンドと同じ見た目の結果 */
export function formatResult(r, seconds, vertical = false) {
  const time = `(${seconds.toFixed(2)} sec)`;
  const warn = r.warnings ? `, ${r.warnings} warning${r.warnings > 1 ? 's' : ''}` : '';
  if (!r.columns) {
    let s = `Query OK, ${r.affected} row${r.affected === 1 ? '' : 's'} affected${warn} ${time}\n`;
    if (r.info) s += r.info.replace(/^[^A-Za-z]+/, '') + '\n';
    return s;
  }
  if (!r.rows.length) return `Empty set${warn} ${time}\n`;
  const count = `${r.rows.length} row${r.rows.length === 1 ? '' : 's'} in set${warn} ${time}\n`;
  if (vertical) {
    const w = Math.max(...r.columns.map((c) => width(c.name)));
    return r.rows.map((row, i) => `*************************** ${i + 1}. row ***************************\n`
      + row.map((v, k) => ' '.repeat(w - width(r.columns[k].name)) + r.columns[k].name + ': ' + (v ?? 'NULL')).join('\n') + '\n').join('') + count;
  }
  const w = r.columns.map((c, i) => Math.max(width(c.name), ...r.rows.map((row) => width(row[i] ?? 'NULL'))));
  const line = '+' + w.map((n) => '-'.repeat(n + 2)).join('+') + '+\n';
  const pad = (s, i, right) => { const p = ' '.repeat(Math.max(0, w[i] - width(s))); return right ? p + s : s + p; };
  return line + '| ' + r.columns.map((c, i) => pad(c.name, i, false)).join(' | ') + ' |\n' + line
    + r.rows.map((row) => '| ' + row.map((v, i) => pad(v ?? 'NULL', i, v !== null && NUMERIC.has(r.columns[i].type))).join(' | ') + ' |\n').join('') + line + count;
}
