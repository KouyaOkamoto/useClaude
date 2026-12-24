// データベースの保存と復元（Claude からの db save / db restore。js/agent.js）。保存したものは、そのまま実行できる SQL。
// 表・データ・次に振られる番号（AUTO_INCREMENT）・ビュー・トリガー・ストアドルーチンが対象。イベントとユーザーは入れない。
// 復元は、データベースそのものは消さずに中身だけを入れ替える。消すと、使用中の接続（Tomcat や mysql コマンドライン）が、使うデータベースを見失う。
import { NUMERIC, isBinary, splitSql } from './mysql-client.js';

const CHUNK = 200000;
const id = (s) => '`' + s.replace(/`/g, '``') + '`';
const ESCAPE = { '\\': '\\\\', "'": "\\'", '\n': '\\n', '\r': '\\r', '\0': '\\0', '\x1a': '\\Z' };
const quote = (s) => "'" + s.replace(/[\\'\n\r\0\x1a]/g, (c) => ESCAPE[c]) + "'";
// TIMESTAMP はタイムゾーンで、0 の番号と 0000-00-00 は SQL モードで変わる。保存と復元で同じ設定にする。
// lock_wait_timeout は、使用中の表を待つ秒数。ふつうは 1 年
const SESSION = ["SET time_zone = '+00:00'", "SET sql_mode = 'NO_AUTO_VALUE_ON_ZERO'", 'SET foreign_key_checks = 0', 'SET unique_checks = 0', 'SET lock_wait_timeout = 10', 'SET innodb_lock_wait_timeout = 10'];

/** query(sql) は、最後の結果を返す関数 */
const rowsOf = (query) => async (sql) => (await query(sql)).rows;
const schemaOf = async (rows, db) => ({
  tables: (await rows(`SELECT table_name FROM information_schema.tables WHERE table_schema = ${quote(db)} AND table_type = 'BASE TABLE' ORDER BY table_name`)).map((r) => r[0]),
  views: (await rows(`SELECT table_name FROM information_schema.tables WHERE table_schema = ${quote(db)} AND table_type = 'VIEW' ORDER BY table_name`)).map((r) => r[0]),
  routines: await rows(`SELECT routine_type, routine_name FROM information_schema.routines WHERE routine_schema = ${quote(db)} ORDER BY routine_type, routine_name`),
});

/** 保存する SQL を作る。戻り値の summary は [表の名前, 行数, 次の番号]、notes は入れられなかったもの */
export async function dump(query, db) {
  const rows = rowsOf(query);
  for (const s of SESSION) await query(s);
  await query(`USE ${id(db)}`);
  await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  await query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
  try {
    const { tables, views, routines } = await schemaOf(rows, db);
    const notes = [];
    const summary = [];
    /** 表ごとの { create, inserts }。reset が使う */
    const parts = new Map();
    const out = [(await rows(`SHOW CREATE DATABASE ${id(db)}`))[0][1].replace(/^CREATE DATABASE (?!IF)/, 'CREATE DATABASE IF NOT EXISTS ') + ';', `USE ${id(db)};`, ...SESSION.map((s) => s + ';')];
    for (const t of tables) {
      const create = (await rows(`SHOW CREATE TABLE ${id(t)}`))[0][1];
      out.push('', `DROP TABLE IF EXISTS ${id(t)};`, create + ';');
      const columns = (await rows(`SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = ${quote(db)} AND table_name = ${quote(t)} AND generation_expression = '' ORDER BY ordinal_position`));
      const key = (await rows(`SELECT column_name FROM information_schema.statistics WHERE table_schema = ${quote(db)} AND table_name = ${quote(t)} AND index_name = 'PRIMARY' ORDER BY seq_in_index`)).map((r) => id(r[0]));
      // FLOAT は、そのまま読むと 6 桁に丸められる
      const select = columns.map(([c, type]) => (type === 'float' ? `(${id(c)} + 0e0)` : type === 'vector' ? `CONCAT('0x', HEX(${id(c)}))` : id(c)));
      const r = await query(`SELECT ${select.join(', ')} FROM ${id(t)}${key.length ? ` ORDER BY ${key.map((k) => `${id(t)}.${k}`).join(', ')}` : ''}`);
      const plain = r.columns.map((c, i) => NUMERIC.has(c.type) || columns[i][1] === 'vector');
      const hex = r.columns.map(isBinary);
      const cell = (v, i) => (v === null ? 'NULL' : hex[i] ? (v === '0x' ? "''" : v) : plain[i] ? v : quote(v));
      const head = `INSERT INTO ${id(t)} (${columns.map(([c]) => id(c)).join(', ')}) VALUES`;
      let part = [];
      let size = 0;
      const inserts = [];
      parts.set(t, { create, inserts });
      const flush = () => { if (part.length) { inserts.push(`${head}\n${part.join(',\n')}`); out.push(inserts.at(-1) + ';'); } part = []; size = 0; };
      for (const row of r.rows) {
        const line = `  (${row.map(cell).join(', ')})`;
        if (size + line.length > CHUNK) flush();
        part.push(line);
        size += line.length;
      }
      flush();
      summary.push([t, r.rows.length, /\) ENGINE=\S+ .*?AUTO_INCREMENT=(\d+)/.exec(create.slice(create.lastIndexOf('\n')))?.[1] ?? (/ AUTO_INCREMENT\b/.test(create) ? '1' : null)]);
    }
    const body = (drop, sql, mode) => out.push('', drop, `SET sql_mode = ${quote(mode)};`, 'DELIMITER ;;', sql + ' ;;', 'DELIMITER ;', `${SESSION[1]};`);
    for (const [type, name] of routines) {
      const [r] = await rows(`SHOW CREATE ${type} ${id(name)}`);
      if (r[2] === null) notes.push(`${name}（${type}）は、定義を読めないので入れていません`);
      else body(`DROP ${type} IF EXISTS ${id(name)};`, r[2], r[1]);
    }
    // ビューがビューを使うときは、使われるほうを先に作る
    const uses = views.length ? await rows(`SELECT view_name, table_name FROM information_schema.view_table_usage WHERE view_schema = ${quote(db)} AND table_schema = ${quote(db)}`) : [];
    const done = new Set();
    const add = async (v) => {
      if (done.has(v) || !views.includes(v)) return;
      done.add(v);
      for (const [a, b] of uses) if (a === v) await add(b);
      try { await query(`SELECT 1 FROM ${id(v)} LIMIT 0`); } catch (e) {
        if (!e.state) throw e;
        notes.push(`ビュー ${v} は、壊れているので入れていません（${e.message}）`);
        return;
      }
      out.push('', `DROP VIEW IF EXISTS ${id(v)};`, (await rows(`SHOW CREATE VIEW ${id(v)}`))[0][1] + ';');
    };
    for (const v of views) await add(v);
    for (const [name] of await rows(`SELECT trigger_name FROM information_schema.triggers WHERE trigger_schema = ${quote(db)} ORDER BY event_object_table, event_manipulation, action_timing, action_order`)) {
      const [r] = await rows(`SHOW CREATE TRIGGER ${id(name)}`);
      body(`DROP TRIGGER IF EXISTS ${id(name)};`, r[2], r[1]);
    }
    const events = await rows(`SELECT event_name FROM information_schema.events WHERE event_schema = ${quote(db)}`);
    if (events.length) notes.push(`イベントは保存の対象外です（${events.map((r) => r[0]).join('、')}）`);
    return { text: out.join('\n') + '\n', summary, notes, parts };
  } finally { await query('ROLLBACK').catch(() => {}); }
}

/** 中身を、dump の text の状態にする */
export async function load(query, db, text) {
  const rows = rowsOf(query);
  const { list, rest } = splitSql(text);
  if (rest.trim()) throw new Error('SQL が途中で終わっています');
  for (const s of SESSION) await query(s);
  if ((await rows(`SELECT 1 FROM information_schema.schemata WHERE schema_name = ${quote(db)}`)).length) {
    await query(`USE ${id(db)}`);
    const { tables, views, routines } = await schemaOf(rows, db);
    // 1 つの文なので、どれかが使用中なら 1 つも消えない
    if (tables.length) await query(`DROP TABLE ${tables.map(id).join(', ')}`);
    if (views.length) await query(`DROP VIEW ${views.map(id).join(', ')}`);
    for (const [type, name] of routines) await query(`DROP ${type} ${id(name)}`);
  }
  for (const { sql } of list) await query(sql);
}

/** 前に復元した直後の状態 want に、変わった表の中身だけを入れ替えて戻す。now は、いまの状態（どちらも dump の戻り値）。
 * 表を作り直さないので load より速い。戻せたことは、読み直して確かめる。できなければ null（load でやり直す） */
export async function reset(query, db, want, now) {
  if (now.text === want.text) return want;
  const bare = (sql) => { const i = sql.lastIndexOf('\n'); return sql.slice(0, i) + sql.slice(i).replace(/ AUTO_INCREMENT=\d+/, ''); };
  const [names, old] = [[...want.parts.keys()], [...now.parts.keys()]];
  // トリガーがあると、中身を入れ替えるときに動いてしまう
  if (/^DROP TRIGGER /m.test(want.text + now.text) || names.join('\0') !== old.join('\0') || names.some((t) => bare(want.parts.get(t).create) !== bare(now.parts.get(t).create))) return null;
  const changed = names.filter((t) => want.parts.get(t).create !== now.parts.get(t).create || want.parts.get(t).inserts.join('\0') !== now.parts.get(t).inserts.join('\0'));
  try {
    for (const s of SESSION) await query(s);
    await query('START TRANSACTION');
    for (const t of changed) {
      await query(`DELETE FROM ${id(t)}`);
      for (const sql of want.parts.get(t).inserts) await query(sql);
    }
    await query('COMMIT');
    for (const t of changed) {
      const next = want.summary.find(([name]) => name === t)[2];
      if (next !== null) await query(`ALTER TABLE ${id(t)} AUTO_INCREMENT = ${next}`);
    }
  } catch (e) {
    if (!e.state) throw e;
    await query('ROLLBACK');
    return null;
  }
  const made = await dump(query, db);
  return made.text === want.text ? made : null;
}

/** 保存したファイルの、どのデータベースのものか */
export const databaseOf = (text) => /^USE `((?:[^`]|``)+)`;$/m.exec(text)?.[1].replace(/``/g, '`') ?? null;
