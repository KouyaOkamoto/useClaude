// DB コースの PostgreSQL（PGlite: Wasm にビルドした PostgreSQL をメモリ上で動かす）とのやり取り。
// ブラウザ（js/db.js）と手元の検証（tools/pg-server.mjs）の両方で使う。PGlite のクラスは呼び出し側が渡す。
//
// - 値は PostgreSQL の「テキスト形式」のまま受け渡す（全部の型の parser を素通しにする）。
//   Java 側の自作 JDBC ドライバ（dojo.pg）が、列の型（OID）を見て Integer / BigDecimal / Timestamp などに変える
// - Java からは CheerpJ の native メソッド（dojo.pg.Native.call0）で JSON の文字列をやり取りする（handle）
// - 結果の比べ方は「正規形」の文字列（canonTable）。SQL を書く問題・SQL 結果予測・判定後の DB の状態の確認で共通

export const OID = {
  bool: 16, int8: 20, int2: 21, int4: 23, text: 25, oid: 26, json: 114, float4: 700, float8: 701,
  varchar: 1043, date: 1082, time: 1083, timestamp: 1114, timestamptz: 1184, interval: 1186, numeric: 1700, uuid: 2950, jsonb: 3802,
};
const NUMERIC = new Set([OID.int2, OID.int4, OID.int8, OID.numeric, OID.float4, OID.float8, OID.oid]);
const JSONS = new Set([OID.json, OID.jsonb]);

/** 列の型の名前（コンソールの表示用） */
export const TYPE_NAMES = {
  16: 'boolean', 20: 'bigint', 21: 'smallint', 23: 'integer', 25: 'text', 26: 'oid', 114: 'json', 700: 'real', 701: 'double precision',
  1042: 'char', 1043: 'varchar', 1082: 'date', 1083: 'time', 1114: 'timestamp', 1184: 'timestamptz', 1186: 'interval', 1700: 'numeric',
  2950: 'uuid', 3802: 'jsonb', 1007: 'integer[]', 1009: 'text[]', 1016: 'bigint[]',
};

/** 数の文字列を比べやすい形にする（12.50 → 12.5、3.0 → 3、-0 → 0） */
export function canonNumber(s) {
  s = String(s).trim();
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m) {
    const n = Number(s);
    return Number.isFinite(n) ? canonNumber(n.toFixed(20).replace(/0+$/, '')) : s;
  }
  const int = m[2].replace(/^0+(?=\d)/, '') || '0';
  const frac = (m[3] ?? '').replace(/0+$/, '');
  const out = frac ? `${int}.${frac}` : int;
  return out === '0' ? '0' : (m[1] === '-' ? '-' : '') + out;
}

/** JSON を、キーを並べ替えた空白なしの形にする */
export function canonJson(v) {
  if (Array.isArray(v)) return '[' + v.map(canonJson).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonJson(v[k])).join(',') + '}';
  if (typeof v === 'number') return canonNumber(String(v));
  return JSON.stringify(v);
}

/** DB から来た値（テキスト形式と型）を正規形に: 数は 12.5、真偽は true / false、NULL は null、JSON は整えた JSON、それ以外は "文字列" */
export function canonCell(text, oid) {
  if (text == null) return 'null';
  if (NUMERIC.has(oid)) return canonNumber(text);
  if (oid === OID.bool) return text === 't' || text === 'true' ? 'true' : 'false';
  if (JSONS.has(oid)) {
    try { return canonJson(JSON.parse(text)); } catch { return JSON.stringify(text); }
  }
  return JSON.stringify(text);
}

/** 問題データに書いた期待値（JSON の値）を正規形に */
export function canonExpectedCell(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return canonNumber(String(v));
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  return canonJson(v);
}

/**
 * 表の正規形: 1行目が列名（" | " でつなぐ）、続いて1行ずつ。行がなければ "(0 行)"。
 * ordered でなければ行を並べ替えてから比べる（ORDER BY を指定しない問題は順番を問わない）。
 */
export function canonTable(columns, cells, ordered = true) {
  const lines = cells.map((r) => r.join(' | '));
  if (!ordered) lines.sort();
  return [columns.join(' | '), ...(lines.length ? lines : ['(0 行)'])].join('\n');
}

/** 期待する表（{ columns, rows }。rows は JSON の値の配列の配列）を正規形に */
export function expectedTable(t, ordered = true) {
  return canonTable(t.columns ?? [], (t.rows ?? []).map((r) => r.map(canonExpectedCell)), ordered);
}

/** 1つの結果（normalize した形）を正規形に */
export function resultTable(r, ordered = true) {
  return canonTable(r.columns.map((c) => c.name), r.rows.map((row) => row.map((v, i) => canonCell(v, r.columns[i].oid))), ordered);
}

/** 正規形の文字列の比べ方: 列名は大文字小文字を問わない */
export function sameTable(a, b) {
  const [ha, ...ra] = a.split('\n');
  const [hb, ...rb] = b.split('\n');
  return ha.toLowerCase() === hb.toLowerCase() && ra.join('\n') === rb.join('\n');
}

/** SQL の文字列リテラル・識別子・コメントを除いた形（ORDER BY の有無を調べるなど） */
export function stripSql(sql) {
  return String(sql).replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
}

const RESET_SQL = [
  'DISCARD ALL',
  "SET TimeZone = 'UTC'",
];

export class PgBridge {
  /** @param pg PGlite のインスタンス */
  constructor(pg) {
    this.pg = pg;
    this.queries = 0; // ドライバ経由で送られた SQL の数（N+1 の確認に使う）
    this.log = []; // ドライバ経由で送られた SQL（最後の 200 件）
    this.opts = null;
  }

  static async create(PGlite) {
    const b = new PgBridge(await PGlite.create());
    await b.init();
    return b;
  }

  async init() {
    const oids = (await this.pg.query('SELECT oid::int FROM pg_type', [], { rowMode: 'array' })).rows.map((r) => r[0]);
    const same = {};
    for (const o of oids) same[o] = (x) => x;
    // 値はすべてテキスト形式のまま受け取り、パラメータもテキストのまま送る
    this.opts = { rowMode: 'array', parsers: same, serializers: same };
    await this.pg.exec("SET TimeZone = 'UTC'");
  }

  /** DB をまっさらにして、問題の初期データを入れる */
  async reset(setup = '') {
    try { await this.pg.exec('ROLLBACK'); } catch { /* トランザクションの外なら何もしない */ }
    for (const s of RESET_SQL) await this.pg.exec(s);
    const schemas = (await this.pg.query(
      "SELECT nspname FROM pg_namespace WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'", [], this.opts)).rows.map((r) => r[0]);
    await this.pg.exec(schemas.map((s) => `DROP SCHEMA "${s.replace(/"/g, '""')}" CASCADE;`).join('') + 'CREATE SCHEMA public;');
    if (setup.trim()) await this.pg.exec(setup);
    this.queries = 0;
    this.log = [];
  }

  static #normalize(r) {
    return {
      columns: (r.fields ?? []).map((f) => ({ name: f.name, oid: f.dataTypeID })),
      rows: r.rows ?? [],
      command: r.command ?? '',
      count: r.rowCount ?? r.affectedRows ?? 0,
      hasRows: (r.fields ?? []).length > 0,
    };
  }

  /** 複数の文を順に実行（単純問い合わせ）。結果は文ごと */
  async exec(sql) {
    const rs = await this.pg.exec(sql, this.opts);
    return rs.map((r) => PgBridge.#normalize(r));
  }

  /** 1つの文をパラメータ付きで実行（拡張問い合わせ。$1, $2 …） */
  async query(sql, params = []) {
    return PgBridge.#normalize(await this.pg.query(sql, params, this.opts));
  }

  /** SQL の結果の正規形（最後の結果セット） */
  async table(sql, ordered = true) {
    const rs = await this.exec(sql);
    const last = [...rs].reverse().find((r) => r.hasRows);
    if (!last) throw new Error('結果セットを返しませんでした: ' + sql);
    return resultTable(last, ordered);
  }

  /** テーブルの一覧と列の定義（コンソール用） */
  async tables() {
    const cols = (await this.pg.query(`
      SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull,
             pg_get_expr(d.adbin, d.adrelid), a.attidentity, c.relkind
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'p')
      ORDER BY c.relname, a.attnum`, [], this.opts)).rows;
    const keys = (await this.pg.query(`
      SELECT c.relname, con.contype, pg_get_constraintdef(con.oid)
      FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' ORDER BY c.relname, con.contype, con.conname`, [], this.opts)).rows;
    const idx = (await this.pg.query(
      "SELECT tablename, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY tablename, indexname", [], this.opts)).rows;
    const map = new Map();
    for (const [table, name, type, notNull, def, identity, kind] of cols) {
      if (!map.has(table)) map.set(table, { name: table, view: kind === 'v', columns: [], constraints: [], indexes: [], rows: null });
      map.get(table).columns.push({
        name, type, notNull: notNull === 't' || notNull === 'true',
        default: identity === 'a' ? 'GENERATED ALWAYS AS IDENTITY' : identity === 'd' ? 'GENERATED BY DEFAULT AS IDENTITY' : def,
      });
    }
    for (const [table, , def] of keys) map.get(table)?.constraints.push(def);
    for (const [table, def] of idx) map.get(table)?.indexes.push(def);
    for (const t of map.values()) {
      if (t.view) continue;
      const r = await this.pg.query(`SELECT count(*) FROM "${t.name.replace(/"/g, '""')}"`, [], this.opts);
      t.rows = Number(r.rows[0][0]);
    }
    return [...map.values()];
  }

  /**
   * Java（自作 JDBC ドライバと dojo.Db）からの依頼を処理する。依頼も返事も JSON の文字列。
   *   {op:"query", sql, params?, simple?, count?}  → {results:[{columns:[[名前, OID]…], rows, command, count, hasRows}]}
   *   {op:"table", sql, ordered?, rollback?} → {text}（正規形。判定で DB の中身を比べる。rollback ならコミットされていない変更を捨ててから）
   *   {op:"exec", sql}                     → {}（テストの準備用。数に入れない）
   *   {op:"reset", setup}                  → {}
   *   {op:"count"} / {op:"log"}            → {count} / {log}
   * 失敗したら {error:{message, code, detail, hint, position}}
   */
  async handle(text) {
    let req;
    try {
      req = JSON.parse(text);
      switch (req.op) {
        case 'query': {
          if (req.count !== false) {
            this.queries++;
            this.log.push(req.sql);
            if (this.log.length > 200) this.log.shift();
          }
          const rs = req.simple ? await this.exec(req.sql) : [await this.query(req.sql, req.params ?? [])];
          return JSON.stringify({ results: rs.map((r) => ({ ...r, columns: r.columns.map((c) => [c.name, c.oid]) })) });
        }
        case 'table':
          if (req.rollback) {
            try { await this.pg.exec('ROLLBACK'); } catch { /* トランザクションの外 */ }
          }
          return JSON.stringify({ text: await this.table(req.sql, req.ordered !== false) });
        case 'exec': await this.pg.exec(req.sql); return '{}';
        case 'reset': await this.reset(req.setup ?? ''); return '{}';
        case 'count': return JSON.stringify({ count: this.queries });
        case 'log': return JSON.stringify({ log: this.log });
        default: throw new Error('知らない依頼: ' + req.op);
      }
    } catch (e) {
      return JSON.stringify({ error: errorInfo(e) });
    }
  }
}

/** PGlite の例外から、利用者に見せる情報を取り出す */
export function errorInfo(e) {
  return {
    message: String(e?.message ?? e),
    code: e?.code ?? '',
    detail: e?.detail ?? '',
    hint: e?.hint ?? '',
    position: e?.position ? Number(e.position) : 0,
  };
}
