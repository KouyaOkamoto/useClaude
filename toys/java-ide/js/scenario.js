// 画面の手順をまとめて実行し、証跡を残す（Claude からの scenario。js/agent.js）。
// 1 行が 1 つの命令で、書き方は ide.sh と同じ。case で始まる行でケースに分ける。
import { formatResult } from './mysql-client.js';

const STEPS = new Set(['open', 'look', 'fill', 'click', 'drag', 'expect', 'http', 'sql', 'shot', 'wait', 'expect-db', 'expect-sql']);
const SETTINGS = { '--db': 'db', '--table': 'table', '--restore': 'restore', '--width': 'width', '--secret': 'secret', '--hide-column': 'hide', '--today': 'today' };
const TOKYO = 9 * 3600000;
const DAY = 86400000;
/** --today の値 → ずらす幅（ミリ秒）。日付だけなら、時刻はいまのまま。日本の日付で数える。書き方が違えば null */
export function shiftOf(text, now = Date.now()) {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d))?)?$/.exec(text);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map((x) => Number(x ?? 0));
  const date = Date.UTC(y, mo - 1, d);
  if (new Date(date).toISOString().slice(0, 10) !== text.slice(0, 10) || h > 23 || mi > 59 || s > 59) return null;
  return m[4] === undefined ? date - Math.floor((now + TOKYO) / DAY) * DAY : date + ((h * 60 + mi) * 60 + s) * 1000 - TOKYO - now;
}
const NAME = /^[^\\/:*?"<>|\x00-\x1f\s.-][^\\/:*?"<>|\x00-\x1f\s]{0,79}$/;

/** シェルと同じように、空白で分ける。" の中では \n \t \" \\ が使え、' の中はそのまま */
export function words(line) {
  const out = [];
  let i = 0;
  for (;;) {
    while (/[ \t]/.test(line[i] ?? '')) i++;
    if (i >= line.length) return out;
    let word = '';
    while (i < line.length && !/[ \t]/.test(line[i])) {
      const q = line[i];
      if (q !== '"' && q !== "'") { word += line[i++]; continue; }
      for (i++; line[i] !== q; i++) {
        if (i >= line.length) throw new Error(`${q} が閉じていません`);
        if (q === '"' && line[i] === '\\' && i + 1 < line.length) { const c = line[++i]; word += { n: '\n', t: '\t', '"': '"', '\\': '\\' }[c] ?? '\\' + c; } else word += line[i];
      }
      i++;
    }
    out.push(word);
  }
}

/** ファイルを読む。{ before: [手順], states: Map(名前 → { id, line, set, steps }), cases: [{ id, title, line, set, steps }] }。
 * state は、データベースの状態を作る手順。ケースの --restore で選ばれたときに、初めて動かす。間違いは、まとめて投げる */
export function parse(text) {
  const errors = [];
  const common = {};
  const before = [];
  const cases = [];
  const states = new Map();
  let into = null;
  /** 読んでいる途中の parallel */
  let group = null;
  const open = () => `${group.line} 行目: parallel に、対応する end がありません\n    ${group.text}`;
  text.replace(/^\ufeff/, '').split(/\r?\n/).forEach((raw, n) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    try {
      const [name, ...args] = words(line);
      if (group && ['set', 'case', 'state', 'before'].includes(name)) { errors.push(open()); group = null; }
      if (name === 'end') {
        if (!group) throw new Error('対応する parallel がありません');
        const g = group;
        group = null;
        if (args.length) throw new Error('end は、それだけで 1 行に書きます');
        if (g.broken) return;
        if (g.group.length < 2 || g.group.length > 5) throw new Error(`parallel の中の http は、2〜5 個です（いまは ${g.group.length} 個）`);
        if (g.statuses && g.statuses.length !== g.group.length) throw new Error(`--statuses の番号は ${g.statuses.length} 個、中の http は ${g.group.length} 個です。同じ数にしてください`);
        // 番号は組み合わせで比べるので、1 つずつでは 400 以上でも失敗にしない
        if (g.statuses) for (const s of g.group) s.want.any = true;
        return;
      }
      if (group && name !== 'http') {
        group.broken = true;
        throw new Error(`parallel の中に書けるのは、http だけです${name === 'parallel' ? '（parallel の中に parallel は書けません）' : ''}`);
      }
      if (group) {
        const given = [...args];
        const was = group.broken;
        group.broken = true; // 書き方の間違いで抜けたら、数は確かめない
        group.group.push({ line: n + 1, text: line, name, words: given, ...expectations(name, args) });
        group.words.push(name, ...given); // 証跡が古いかどうか（js/stale.js）は、中の手順も合わせて見る
        if (group.group.at(-1).want.save) throw new Error('--save は、parallel の中では使えません');
        group.broken = was;
        return;
      }
      if (['set', 'case', 'state'].includes(name)) {
        const own = {};
        const rest = [];
        while (args.length) {
          const a = args.shift();
          if (SETTINGS[a]) { if (!args.length) throw new Error(`${a} に値がありません`); own[SETTINGS[a]] = args.shift(); } else if (a.startsWith('--')) throw new Error(`知らないオプションです: ${a}`); else rest.push(a);
        }
        if (own.table !== undefined) own.table = own.table.split(',').filter(Boolean);
        if (own.width !== undefined && !(Number(own.width) >= 200 && Number(own.width) <= 3000)) throw new Error('--width は 200〜3000 です');
        if (own.today !== undefined) {
          if (shiftOf(own.today) === null) throw new Error('--today は、2027-01-12 か "2027-01-12 09:00" のように書きます');
          if (own.today < '1971' || own.today >= '2038') throw new Error('--today は、1971 年から 2037 年までです（MySQL が、2038 年以降の日付では動かないため）');
        }
        for (const k of ['secret', 'hide']) if (own[k] !== undefined) { if (name !== 'set') throw new Error('--secret と --hide-column は、set の行にだけ書けます'); own[k] = [...(common[k] ?? []), ...own[k].split(',').filter(Boolean)]; }
        if (own.hide?.some((x) => !/^[^.]+\.[^.]+$/.test(x))) throw new Error('--hide-column は、表.列 で書きます（例: employee.password_hash）');
        if (name === 'set') {
          if (cases.length || rest.length) throw new Error('set は、最初の case より前に、オプションだけを書きます');
          Object.assign(common, own);
          return;
        }
        if (name === 'state') {
          into = [];
          if (cases.length) throw new Error('state は、最初の case より前に書きます');
          if (rest.length !== 1 || !NAME.test(rest[0]) || own.table || own.width) throw new Error('書き方: state 名前 [--restore 元の状態] [--db データベース名]');
          if (states.has(rest[0])) throw new Error(`名前が重なっています: ${rest[0]}`);
          states.set(rest[0], { id: rest[0], state: true, line: n + 1, set: own, steps: into });
          return;
        }
        const [id, ...title] = rest;
        // エラーがあっても、続きの手順の行き先は作る
        into = [];
        cases.push({ id, title: title.join(' '), line: n + 1, set: own, steps: into });
        if (!NAME.test(id ?? '')) throw new Error('case の次に番号を書いてください（例: case IT1-ADD-01 追加できる）。ファイル名に使うので、空白や / : * などは使えません');
        if (cases.some((c) => c !== cases.at(-1) && c.id?.toLowerCase() === id.toLowerCase())) throw new Error(`番号が重なっています: ${id}`);
        return;
      }
      if (name === 'before') {
        if (cases.length || args.length) throw new Error('before は、最初の case より前に、それだけで 1 行に書きます');
        into = before;
        return;
      }
      if (name === 'parallel') {
        group = { line: n + 1, text: line, name, words: [...args], args: [], group: [], statuses: null };
        if (!into) throw new Error('手順は、case か state か before の後に書きます');
        into.push(group);
        if (args.length) {
          if (args.length !== 2 || args[0] !== '--statuses' || !/^[1-5]\d\d(,[1-5]\d\d)+$/.test(args[1])) { group.broken = true; throw new Error('書き方: parallel [--statuses 200,302]（応答の番号の組み合わせ。順番は問わない）'); }
          group.statuses = args[1].split(',').map(Number);
        }
        return;
      }
      if (!STEPS.has(name)) throw new Error(`知らない命令です: ${name}（使えるもの: ${[...STEPS].join(' ')} parallel）`);
      if (!into) throw new Error('手順は、case か state か before の後に書きます');
      if ((name === 'shot' || name === 'expect-db') && [...states.values()].some((x) => x.steps === into)) throw new Error(`${name} は、state の中では使えません`);
      into.push({ line: n + 1, text: line, name, words: [...args], ...expectations(name, args) });
    } catch (e) { errors.push(`${n + 1} 行目: ${e.message}\n    ${line}`); }
  });
  if (group) errors.push(open());
  if (!errors.length) for (const c of [...states.values(), ...cases]) if (!c.steps.length) errors.push(`${c.line} 行目: 手順がありません: ${c.id ?? ''}`);
  if (!errors.length && !cases.length) errors.push('case の行がありません');
  if (errors.length) throw new Error(errors.join('\n'));
  for (const c of cases) c.set = { ...common, ...c.set };
  // 名前の書き間違い。--save を使わないファイルの ${…} は、ただの文字
  const all = [before, ...[...states.values()].map((c) => c.steps), ...cases.map((c) => c.steps)];
  if (all.flat().some((s) => s.want?.save)) {
    const see = (steps, names) => {
      for (const s of steps.flatMap((x) => x.group ?? [x])) {
        for (const [, k] of s.words.join('\n').matchAll(NAMED)) if (!names.has(k)) errors.push(`${s.line} 行目: \${${k}} は、ここまでの http … --save で付けていない名前です\n    ${s.text}`);
        for (const w of s.want?.save ?? []) names.add(w.name);
      }
      return names;
    };
    const first = see(before, new Set());
    for (const c of states.values()) see(c.steps, new Set());
    for (const c of cases) see(c.steps, new Set(first));
    if (errors.length) throw new Error(errors.join('\n'));
  }
  for (const c of states.values()) {
    c.set = { db: common.db, ...(common.today === undefined ? {} : { today: common.today }), ...c.set };
    if (!c.set.db) throw new Error(`${c.line} 行目: state には、set か state の行に --db が必要です`);
    for (let x = c, n = 0; x; x = states.get(x.set.restore)) if (n++ > states.size) throw new Error(`${c.line} 行目: --restore が、自分自身に戻ってきます: ${c.id}`);
  }
  return { before, states, cases };
}

const NAMED = /\$\{([\w\u0080-\uffff]+)\}/g;
/** ${名前} を、--save で付けた値に替えた手順 */
export function bind(step, vars) {
  if (!vars.size) return step;
  const put = (v) => (typeof v === 'string' ? v.replace(NAMED, (all, k) => vars.get(k) ?? all) : Array.isArray(v) ? v.map(put) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, put(x)])) : v);
  const { want } = step;
  return { ...step, args: put(step.args), ...(want ? { want: { ...want, has: put(want.has), exact: put(want.exact), json: put(want.json) } } : {}) };
}
/** 応答の本文から --save の値を取り出す。Map。取り出せなければ、理由の文 */
export function pick(save, body) {
  let json;
  try { json = JSON.parse(body); } catch { return '--save: 応答の本文が JSON ではありません'; }
  const out = new Map();
  for (const { name, path } of save) {
    const v = path.reduce((x, k) => (x !== null && typeof x === 'object' && Object.hasOwn(x, k) ? x[k] : undefined), json);
    if (v === undefined || v === null) return `--save: 応答に /${path.join('/')} がありません`;
    out.set(name, typeof v === 'string' ? v : JSON.stringify(v));
  }
  return out;
}

/** どの手順にも付けられる確かめ方を抜き出す。--status 番号、--has 文字、--blocked（入力チェックで止まる）、--exact 文字（改行と空白も区別）。
 * http には、--empty（本文がない）と --json '…'（書き方や項目の順番によらず、中身が同じ）も */
function expectations(name, args) {
  if (!['open', 'click', 'fill', 'drag', 'http', 'sql'].includes(name)) return { args };
  const rest = [];
  const want = { status: null, has: [], exact: [], json: null, empty: false, blocked: false };
  while (args.length) {
    const a = args.shift();
    if (a === '--blocked') want.blocked = true;
    else if (a === '--empty' && name === 'http') want.empty = true;
    else if (a === '--save' && name === 'http') {
      const m = /^([\w\u0080-\uffff]+)=((?:\/[^/]*)+)$/.exec(args.shift() ?? '');
      if (!m) throw new Error('--save は、名前=/場所 と書きます（例: --save token=/token、--save id=/items/0/id）');
      (want.save ??= []).push({ name: m[1], path: m[2].slice(1).split('/').map((x) => x.replace(/~1/g, '/').replace(/~0/g, '~')) });
    } else if (['--status', '--has', '--exact'].includes(a) || (a === '--json' && name === 'http')) {
      if (!args.length) throw new Error(`${a} に値がありません`);
      const v = args.shift();
      if (a === '--has') want.has.push(v);
      else if (a === '--exact') want.exact.push(v);
      else if (a === '--json') { try { want.json = { value: JSON.parse(v) }; } catch (e) { throw new Error(`--json の値が JSON ではありません（'…' で囲んでください）: ${e.message}`); } }
      else if (/^[1-5]\d\d$/.test(v)) want.status = Number(v);
      else throw new Error('--status は HTTP の番号です（例: --status 404）');
    } else rest.push(a);
  }
  return { args: rest, want };
}

const same = (s) => s.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
/** 改行と空白も区別して、文字があるか。なければ理由。違いが改行と空白だけなら、実際の文字を見せる */
export function exactly(text, want) {
  const [t, w] = [same(text), same(want)];
  if (t.includes(w)) return null;
  const near = w.trim() && new RegExp(w.trim().split(/\s+/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*')).exec(t);
  return near ? `改行か空白が違います。実際は ${JSON.stringify(near[0])}` : '見つかりません';
}

/** JSON の中身の違い。[場所と違い] */
export function jsonDiff(want, now, at = '全体') {
  const kind = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
  const inside = (k) => (at === '全体' ? '' : at) + k;
  if (kind(want) !== kind(now) || (typeof want !== 'object' || want === null)) return want === now ? [] : [`${at}: ${JSON.stringify(want)} のはずが ${JSON.stringify(now)?.slice(0, 200)}`];
  if (Array.isArray(want)) return [...(want.length === now.length ? [] : [`${at}: ${want.length} 個のはずが ${now.length} 個`]), ...want.slice(0, now.length).flatMap((v, i) => jsonDiff(v, now[i], inside(`[${i}]`)))];
  return [...Object.keys(want).flatMap((k) => (Object.hasOwn(now, k) ? jsonDiff(want[k], now[k], inside(`.${k}`)) : [`${inside(`.${k}`)}: ありません`])), ...Object.keys(now).filter((k) => !Object.hasOwn(want, k)).map((k) => `${inside(`.${k}`)}: 余分です`)];
}

/** 同時に送った要求の、応答の番号の組み合わせ。順番は問わない。違えば理由を返す */
export function judgeStatuses(want, now) {
  const sorted = (list) => [...list].sort().join('、');
  return sorted(want) === sorted(now.map((x) => x ?? '応答なし')) ? null : `応答の番号は ${sorted(want)} の組み合わせのはずが、${sorted(now.map((x) => x ?? '応答なし'))} でした`;
}

/** 手順の結果 [出力, 終了コード, HTTP の番号] が、期待どおりか。違えば理由を返す */
export function judge(step, out) {
  const [text, code, status] = out;
  const body = out.body ?? text;
  const { want } = step;
  if (!want) return code ? 'この手順が失敗しました' : null;
  const missing = want.has.filter((x) => !text.replace(/\s+/g, '').includes(x.replace(/\s+/g, '')));
  const blocked = /^入力チェック/m.test(text);
  if (want.status !== null && status !== want.status) return `HTTP ${want.status} のはずが、${status ? `HTTP ${status}` : '応答の番号がありません'}`;
  if (want.blocked && !blocked) return '入力チェックで止まるはずが、止まりませんでした';
  if (blocked && !want.blocked) return '入力チェックで止まりました（それが正しいなら --blocked）';
  if (missing.length) return `出力に「${missing.join('」「')}」がありません`;
  for (const x of want.exact) { const why = exactly(body, x); if (why) return `${JSON.stringify(x)} と、改行と空白も含めて同じ文字: ${why}`; }
  if (want.empty && body !== '') return `応答の本文は空のはずが、${body.length} 文字ありました`;
  if (want.json) {
    let now;
    try { now = JSON.parse(body); } catch { return '応答の本文が JSON ではありません'; }
    const diff = jsonDiff(want.json.value, now);
    if (diff.length) return `JSON の中身が違います: ${diff.slice(0, 5).join('、')}${diff.length > 5 ? ` など ${diff.length} か所` : ''}`;
  }
  if (want.status === null && !want.any && status >= 400) return `HTTP ${status} でした（それが正しいなら --status ${status}）`;
  if (code && !(code === 1 && (want.blocked || (want.status !== null && status === want.status)))) return 'この手順が失敗しました';
  return null;
}

// ------------------------------------------------------------------ データベースの前後

const id = (s) => '`' + s.replace(/`/g, '``') + '`';
const quote = (s) => "'" + s.replace(/[\\']/g, '\\$&') + "'";

/** 表の中身。{ 表の名前: { sql, key: [主キーの列の番号], columns, rows } } */
export async function snapshot(query, db, tables) {
  const out = {};
  await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  await query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
  for (const t of tables) {
    const key = (await query(`SELECT column_name FROM information_schema.statistics WHERE table_schema = ${quote(db)} AND table_name = ${quote(t)} AND index_name = 'PRIMARY' ORDER BY seq_in_index`)).rows.map((r) => r[0]);
    const sql = `SELECT * FROM ${id(t)}${key.length ? ` ORDER BY ${key.map(id).join(', ')}` : ''}`;
    const r = await query(sql);
    out[t] = { sql, result: r, columns: r.columns.map((c) => c.name), rows: r.rows, key: key.map((k) => r.columns.findIndex((c) => c.name === k)) };
  }
  await query('COMMIT');
  return out;
}

const record = (t, row) => Object.fromEntries(t.columns.map((c, i) => [c, row[i]]));
/** 前後の違い。{ 表の名前: { added: [行], changed: [{ key, before, after }], deleted: [行] } }。主キーがなければ、変更は削除と追加になる */
export function compare(before, after) {
  const out = {};
  for (const [name, b] of Object.entries(before)) {
    const a = after[name];
    const d = { added: [], changed: [], deleted: [] };
    const has = b.key.length > 0;
    const name1 = (t, row) => JSON.stringify(has ? t.key.map((i) => row[i]) : row);
    const old = new Map();
    for (const row of b.rows) { const k = name1(b, row); if (!old.has(k)) old.set(k, []); old.get(k).push(row); }
    for (const row of a.rows) {
      const was = old.get(name1(a, row))?.shift();
      if (!was) { d.added.push(record(a, row)); continue; }
      const now = record(a, row);
      const then = record(b, was);
      const columns = a.columns.filter((c) => now[c] !== then[c]);
      if (columns.length) d.changed.push({ key: Object.fromEntries(a.key.map((i) => [a.columns[i], row[i]])), before: Object.fromEntries(columns.map((c) => [c, then[c] ?? null])), after: Object.fromEntries(columns.map((c) => [c, now[c]])) });
    }
    for (const rows of old.values()) for (const row of rows) d.deleted.push(record(b, row));
    out[name] = d;
  }
  return out;
}

const show = (v) => (v === null ? 'NULL' : `「${v}」`);
const fields = (o) => Object.entries(o).map(([k, v]) => `${k}=${show(v)}`).join('、');
export const counts = (d) => [d.added.length, d.changed.length, d.deleted.length];
const brief = ([a, c, d]) => [a && `+${a}`, c && `~${c}`, d && `-${d}`].filter(Boolean).join(' ') || '変化なし';
export const summary = (diff) => Object.entries(diff).map(([t, d]) => `${t} ${brief(counts(d))}`).join('、');

export function diffText(diff) {
  return Object.entries(diff).map(([t, d]) => `${t}: 追加 ${d.added.length}、変更 ${d.changed.length}、削除 ${d.deleted.length}\n${[
    ...d.added.map((r) => `+ ${fields(r)}`), ...d.changed.map((c) => `~ ${fields(c.key)}: ${Object.keys(c.after).map((k) => `${k} ${show(c.before[k])} → ${show(c.after[k])}`).join('、')}`), ...d.deleted.map((r) => `- ${fields(r)}`),
  ].join('\n')}\n`).join('\n');
}

export const tableText = (title, time, tables) => Object.entries(tables).map(([t, x]) => `${title}の ${t} テーブル\n取得日時: ${time}\nSQL: ${x.sql}\n\n${formatResult(x.result, 0).replace(/ \(\d+\.\d+ sec\)/g, '')}`).join('\n');

/** expect-db [表] +1 ~0 -0 …。書かなかった種類は 0。0 だけなら変化なし */
export function expectChanges(args, diff, shown = diff) {
  const groups = [];
  for (const a of args) {
    const m = /^([+~-])(\d+)$/.exec(a);
    if (!m && a !== '0') { groups.push({ table: a, want: [0, 0, 0], any: false }); continue; }
    if (!groups.length) groups.push({ table: null, want: [0, 0, 0], any: false });
    groups.at(-1).any = true;
    if (m) groups.at(-1).want['+~-'.indexOf(m[1])] = Number(m[2]);
  }
  if (!groups.length || groups.some((g) => !g.any)) throw new Error('使い方: expect-db [表の名前] +追加 ~変更 -削除（例: expect-db +1、変わらないなら expect-db 0）');
  // 書かなかった表が変わっていたら、それも違い
  if (groups[0].table !== null) for (const t of Object.keys(diff)) if (!groups.some((g) => g.table === t)) groups.push({ table: t, want: [0, 0, 0] });
  const lines = groups.map(({ table, want }) => {
    if (table !== null && !diff[table]) throw new Error(`--table で選んでいない表です: ${table}`);
    const now = table !== null ? counts(diff[table]) : Object.values(diff).map(counts).reduce((x, y) => x.map((v, i) => v + y[i]), [0, 0, 0]);
    const ok = now.every((v, i) => v === want[i]);
    return [ok, `${ok ? '○' : '×'} ${table ?? 'データベース'}: ${brief(want)}${ok ? '' : `　→ 実際は ${brief(now)}`}`];
  });
  const ok = lines.every(([x]) => x);
  return [`${lines.map(([, s]) => s).join('\n')}\n${ok ? '' : `\n${diffText(shown)}`}`, ok ? 0 : 1];
}
