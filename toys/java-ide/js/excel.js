// シナリオの証跡（evidence/名前/）を Excel にまとめる。エビデンス（一覧と、ケースごとに 1 枚）と、テストの仕様書を渡したときはテスト仕様書。
// 使うのは、伏せ字にしたあとの results.json と証跡のファイル、仕様書だけ。.scenario や .java-ide/ の値は入れない。
import { readZip } from './zip.js';
import { Sheet, book, day, letter, naming, span, style } from './xlsx.js';
import { captions, expected, numbered, procedure, readTables, responseLines, sqlOf } from './testspec.js';

const dec = new TextDecoder();
const [DEEP, PALE, INPUT, GRAY, BLUE] = ['FF1F5C4A', 'FFE4EDE8', 'FFFFF9DB', 'FF7A867F', 'FF0563C1'];
const box = { line: 'box', wrap: true };
const S = {
  title: style({ size: 16, bold: true }), note: style({ color: 'FF55645D' }), text: style(), strong: style({ bold: true }),
  head: style({ bold: true, color: 'FFFFFFFF', fill: DEEP, line: 'box', align: 'center', middle: true, wrap: true }),
  label: style({ ...box, bold: true, fill: PALE }), cell: style(box), bold: style({ ...box, bold: true }), center: style({ ...box, align: 'center' }), right: style({ ...box, align: 'right' }),
  gray: style({ ...box, color: GRAY }), link: style({ ...box, color: BLUE, under: true }), linkCenter: style({ ...box, color: BLUE, under: true, align: 'center' }), jump: style({ color: BLUE, under: true }),
  date: style({ ...box, align: 'center', date: true }), section: style({ size: 12, bold: true, color: DEEP, line: 'under' }), group: style({ size: 12, bold: true, color: DEEP }),
  caption: style({ bold: true, fill: PALE }), mono: style({ size: 9, name: 'BIZ UDゴシック' }), sql: style({ size: 9, name: 'BIZ UDゴシック', color: 'FF55645D' }),
  input: style({ ...box, fill: INPUT }), inputCenter: style({ ...box, fill: INPUT, align: 'center' }), inputDate: style({ ...box, fill: INPUT, align: 'center', date: true }),
  ok: style({ ...box, bold: true, color: 'FF1F7A4D' }), ng: style({ ...box, bold: true, color: 'FFB3261E' }), hold: style({ ...box, bold: true, color: 'FF8A5A00' }),
};
const ADDED = 'FFD9F0DF';
const CHANGED = 'FFFFE9A8';
const DELETED = 'FFF6CFCB';
const tone = Object.fromEntries([ADDED, CHANGED, DELETED].map((fill) => [fill, { cell: style({ ...box, fill }), right: style({ ...box, fill, align: 'right' }), gray: style({ ...box, fill, color: GRAY }) }]));

const LIST = 'ケース一覧';
/** ERROR は、期待と比べられなかったもの */
const mark = (r) => ({ OK: 'OK', NG: 'NG' })[r] ?? '保留';
const markStyle = { OK: S.ok, NG: S.ng, 保留: S.hold };
const dateText = (iso) => new Date(Date.parse(iso) + 9 * 3600000).toISOString().slice(0, 10).replace(/-/g, '/');

// ------------------------------------------------------------------ ケースの中身

/** 1 件のケースについて、2 冊で使う文を作る */
function describe(c, { read, spec, states, by }) {
  const row = spec?.cases.find((x) => x.id === c.id);
  const called = (t) => spec?.names.get(t.toLowerCase());
  const db = c.db && { before: readTables(dec.decode(read(c.db.before))), after: readTables(dec.decode(read(c.db.after))) };
  const lines = [];
  for (const [t, d] of Object.entries(c.db?.changes ?? {})) {
    // 主キーは、記録した SQL の並び順から
    const keys = [...(/ ORDER BY (.*)$/.exec(db.before.find((x) => x.table === t)?.sql ?? '')?.[1] ?? '').matchAll(/`((?:[^`]|``)*)`/g)].map((m) => m[1].replace(/``/g, '`'));
    const which = (list) => (keys.length ? `（${keys.join('・')} ${list.slice(0, 10).map((r) => keys.map((k) => r[k]).join('-')).join('、')}${list.length > 10 ? ' など' : ''}）` : '');
    for (const [what, list] of [['追加', d.added], ['書き換え', d.changed.map((x) => x.key)], ['削除', d.deleted]]) if (list.length) lines.push(`${called(t) ?? t}：${what} ${list.length} 件${which(list)}`);
  }
  const state = states[c.restore];
  const given = row?.given || (!c.restore ? '' : state ? `${c.restore}${state.restore ? `\n（保存した状態 ${state.restore} に戻し、次を行う）` : '\n（次を行う）'}\n${numbered(procedure(state.steps))}` : `保存した状態 ${c.restore} に戻す`);
  const stopped = c.failure ? `\n（${c.failure.line} 行目で止まったので、この先は行っていない）` : '';
  const sql = c.steps.some((s) => /^sql\b/.test(s.command) && s.ok);
  const notes = [
    c.failure && `${c.failure.line} 行目: ${c.failure.reason}`,
    sql && lines.length && 'DB の変化には、手順の SQL によるものを含む',
  ].filter(Boolean);
  return {
    part: row?.part ?? '', view: row?.view ?? '', item: row?.item || c.title || '', why: row?.why ?? '', given,
    steps: numbered(procedure(c.steps)) + stopped, want: row ? expected(row.want, spec.messages, c.steps.some((s) => s.command === 'expect-db 0')) : '',
    result: mark(c.result), by, db, changes: c.db ? lines.join('\n') || '変化なし' : '', notes: notes.join('\n'), called,
  };
}

// ------------------------------------------------------------------ データベースの表

const WIDTHS = [16, 16, 18, 16, 18, 16, 21, 21, 21, 21];
/** 表の列を、シートの列に割り当てる。[使う列の数]。入りきらない列から順に、余っている列を足す（3 列まで） */
function spans(columns, rows) {
  const out = columns.map(() => 1);
  const need = columns.map((c, i) => Math.max(span(c), ...rows.map((r) => Math.max(...r[i].split('\n').map(span)))));
  const size = (i) => { const from = out.slice(0, i).reduce((a, b) => a + b, 0); return WIDTHS.slice(from, from + out[i]).reduce((a, b) => a + b, 0) || 21; };
  for (let spare = WIDTHS.length - columns.length; spare > 0; spare--) {
    const i = columns.map((_, k) => k).filter((k) => out[k] < 3 && need[k] * 1.05 > size(k)).sort((a, b) => need[b] / size(b) - need[a] / size(a))[0];
    if (i === undefined) break;
    out[i]++;
  }
  return out;
}
/** 表を 1 つ書く。paint(行, 列) は色。wide は spans の結果 */
function grid(s, t, wide, paint = () => null) {
  if (!t.columns) { for (const l of t.text.trimEnd().split('\n')) s.add([[l, S.mono]], 16.5); return; }
  if (!t.columns.length) { s.add([['（0 件）', S.text]], 16.5); return; }
  s.add(t.columns.map((c, i) => [c, S.head, { span: wide[i] }]));
  t.rows.forEach((r, k) => s.add(r.map((v, i) => {
    const look = tone[paint(k, i)] ?? S;
    const number = t.right[i] && String(Number(v)) === v && Math.abs(v) < 1e15;
    return [number ? Number(v) : v, v === 'NULL' ? look.gray : t.right[i] ? look.right : look.cell, { span: wide[i] }];
  })));
}
/** 変化のあった行の色。before と after の表の行を、記録した変化と突き合わせる。戻り値の missed は、見つからなかった数 */
function painter(t, d, now) {
  const same = (a, b) => (a ?? 'NULL').trimEnd() === b;
  const rows = new Map();
  let missed = 0;
  const seek = (want, color, columns) => {
    const k = t.rows.findIndex((r, i) => !rows.has(i) && Object.entries(want).every(([c, v]) => same(v, r[t.columns.indexOf(c)])));
    if (k < 0) missed++; else rows.set(k, { color, columns: columns?.map((c) => t.columns.indexOf(c)) });
  };
  for (const r of now ? d.added : d.deleted) seek(r, now ? ADDED : DELETED);
  // 書き換えは、変更後の表にだけ付ける
  if (now) for (const x of d.changed) seek({ ...x.key, ...x.after }, CHANGED, Object.keys(x.after));
  return { missed, paint: (k, i) => { const p = rows.get(k); return p && (!p.columns || p.columns.includes(i)) ? p.color : null; } };
}

// ------------------------------------------------------------------ エビデンス

function caseSheet(c, name, x, read) {
  const s = new Sheet(name, WIDTHS, { freeze: [0, 3] });
  const jumps = [];
  s.add([[`${c.id}　${x.item}`, S.title]], 30);
  s.add([['← ケース一覧へ', S.jump, { to: [LIST] }]], 16.5);
  s.add([], 16.5);
  s.add([], 9);
  const section = (title) => { s.add([], 12); s.hold(); jumps.push([title, s.add(WIDTHS.map((_, i) => [i ? '' : title, S.section]), 19.9)]); s.add([], 9); };
  s.keep(() => {
    const info = (label, text, look = S.cell) => {
      if (!text) return;
      // 1 行の高さには上限があるので、長い手順は分ける
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i += 20) s.add([[i ? '' : label, S.label], [lines.slice(i, i + 20).join('\n'), look, { span: WIDTHS.length - 1 }]]);
    };
    info('機能・観点', [x.part, x.view].filter(Boolean).join('　／　'));
    info('前提', x.given);
    info('操作手順・入力', x.steps);
    info('期待結果', x.want);
    info('根拠', x.why);
    info('結果', x.result, markStyle[x.result]);
    if (c.failure) info(x.result === 'NG' ? '違ったところ' : '実施できない理由', `${c.failure.line} 行目: ${c.failure.command}\n${c.failure.reason}`);
    info('実施', `${dateText(c.started)}${x.by ? `　${x.by}` : ''}${c.today ? `　（アプリの「今日」は ${c.today.replace(/-/g, '/')}）` : ''}`);
  });

  if (c.shots.length) {
    section('画面');
    const says = captions(c);
    const items = c.shots.map((f, i) => ({ name: f, bytes: read(f), caption: `${i + 1}. ${says.get(f)}　（${f}）` }));
    for (let i = 0; i < items.length; i += 2) s.keep(() => { s.pictures(items.slice(i, i + 2), [0, 5], 590, 820, S.caption, 5); });
  }
  if (c.http.length) {
    section('要求と応答');
    // 同時に送ったものも、記録は書いた順に並ぶ
    const sent = c.steps.filter((t) => /^http\b/.test(t.command));
    c.http.forEach((f, i) => s.keep(() => {
      if (i) s.add([], 9);
      s.add([[`■ ${f}`, S.strong]], 16.5);
      for (const l of responseLines(dec.decode(read(f)), sent[i]?.command ?? '', f)) s.add([[l, S.mono]], 16.5);
    }));
  }
  if (x.db) {
    section('DB の変化');
    const drawn = [];
    let missed = 0;
    for (const b of x.db.before) {
      const a = x.db.after.find((t) => t.table === b.table);
      const d = c.db.changes[b.table];
      const title = `${b.table}${x.called(b.table) ? `（${x.called(b.table)}）` : ''}`;
      const wide = b.columns && a?.columns ? spans(b.columns.length ? b.columns : a.columns, [...b.rows, ...a.rows]) : [];
      const changed = !a || !d || d.added.length + d.changed.length + d.deleted.length > 0;
      for (const [t, now, when, f] of changed ? [[b, false, '変更前（操作の前）', c.db.before], ...(a ? [[a, true, '変更後（操作のあと）', c.db.after]] : [])] : [[b, false, '変更前・変更後とも同じ', c.db.before]]) {
        const p = changed && d && t.columns ? painter(t, d, now) : { missed: 0 };
        missed += p.missed;
        drawn.push(() => {
          const r = s.add([[`■ ${title}　${when}${t.rows ? `　${t.rows.length} 件` : ''}　　取得日時 ${t.time}　（${f}）`, S.strong]], 16.5);
          if (changed) jumps.push([`${x.called(b.table) ?? b.table}の${now ? '変更後' : '変更前'}`, r]);
          s.add([[t.sql, S.sql]], 16.5);
          grid(s, t, wide, p.paint);
          s.add([], 12);
        });
      }
    }
    s.keep(() => {
      x.changes.split('\n').forEach((l, i) => s.add([[i ? '' : '変わったところ', S.strong], [l, S.strong]], 16.5));
      s.add([['色の意味', S.text], ['追加した行', tone[ADDED].cell], ['書き換えたセル', tone[CHANGED].cell], ['消えた行', tone[DELETED].cell]], 18);
      if (missed) s.add([['', S.text], [`色を付けられなかった行が ${missed} 行あります。${c.db.diff} を見てください`, S.text]], 16.5);
      s.add([], 9);
      drawn[0]?.();
    });
    for (const f of drawn.slice(1)) s.keep(f);
  }
  if (c.trace) {
    section('動きの記録');
    s.keep(() => { for (const l of dec.decode(read(c.trace)).replace(/\r\n?/g, '\n').trimEnd().split('\n')) s.add([[l, S.mono]], 16.5); });
  }
  // 見出しへのリンク。列が足りない分は出さない
  const row = s.rows[2];
  [['このシートの中'], ...jumps].slice(0, WIDTHS.length).forEach(([text, to], i) => { row.cells.push([i + 1, text, to ? S.jump : S.note]); if (to) row.links.push([i + 1, [name, to]]); });
  return s;
}

/** エビデンスの 1 冊。戻り値は { bytes, images } */
export async function evidenceBook({ title, project, cases, states = {}, read, spec = null, specFile = '', by = '' }) {
  const all = cases.map((c) => describe(c, { read, spec, states, by }));
  const name = naming([LIST]);
  const sheets = cases.map((c, i) => caseSheet(c, name(c.id), all[i], read));
  // 仕様書がなければ、そこから来る列は出さない
  const columns = [
    ['No', 24, (c, x, to) => [c.id, S.link, { to }]],
    ...(spec ? [['機能', 20, (c, x) => [x.part, S.cell]], ['観点', 8.6, (c, x) => [x.view, S.center]]] : []),
    ['テスト項目', 34, (c, x) => [x.item, S.cell]],
    ['結果', 8.6, (c, x) => [x.result, S.center]],
    ['実施日', 13.6, (c) => [day(c.started), S.date]],
    ['エビデンス', 14.6, (c, x, to) => ['開く', S.linkCenter, { to }]],
    ['画面', 9.6, (c) => [c.shots.length, S.center]],
    ['DB の変化', 40, (c, x) => [x.changes, x.changes === '変化なし' ? S.gray : S.cell]],
    ['備考', 44, (c, x) => [[!c.shots.length && c.http.length && '画面を使わず、要求を直接送るケース', x.notes].filter(Boolean).join('\n'), S.cell]],
  ];
  const [first, last] = [7, 6 + cases.length];
  const col = (h) => letter(columns.findIndex(([n]) => n === h) + 1);
  const range = (h) => `${col(h)}${first}:${col(h)}${last}`;
  const list = new Sheet(LIST, columns.map(([, w]) => w), { freeze: [1, 6], filter: `A6:${letter(columns.length)}${last}`, repeat: 6, results: range('結果') });
  list.add([[`${title} エビデンス　${project}`, S.title]], 30);
  list.add([[`No か「開く」を押すと、そのケースのシートに移動します。${specFile ? `手順と期待結果の元は「${specFile}」です。` : ''}`, S.note]], 16.5);
  list.add([], 9);
  const n = (k) => all.filter((x) => x.result === k).length;
  const images = cases.reduce((a, c) => a + c.shots.length, 0);
  const total = (label, v, formula) => [[label, S.label], [v, S.center, { formula }]];
  list.add([...total('ケース数', cases.length, `COUNTA(${range('No')})`), ...['OK', 'NG', '保留'].flatMap((k) => total(k, n(k), `COUNTIF(${range('結果')},"${k}")`))], 21.75);
  list.add(total('画面の枚数', images, `SUM(${range('画面')})`), 21.75);
  list.add(columns.map(([h]) => [h, S.head]), 21.75);
  cases.forEach((c, i) => list.add(columns.map(([, , cell]) => cell(c, all[i], [sheets[i].name]))));
  const bytes = await book([list, ...sheets]);
  await verify(bytes, cases, read);
  return { bytes, images };
}

/** できたものを読み直して、件数・画像・リンクの行き先が、証跡と合っているかを確かめる */
async function verify(bytes, cases, read) {
  const files = await readZip(bytes);
  const parse = parser(files);
  const fail = (what) => { throw new Error(`作った Excel が証跡と合いません（${what}）。保存していません`); };
  const names = [...parse('xl/workbook.xml').getElementsByTagName('sheet')].map((s) => s.getAttribute('name'));
  if (names.length !== cases.length + 1) fail('シートの数');
  let image = 0;
  names.forEach((_, i) => {
    const d = parse(`xl/worksheets/sheet${i + 1}.xml`);
    const links = [...d.getElementsByTagName('hyperlink')].map((x) => /^'(.*)'!A\d+$/.exec(x.getAttribute('location'))?.[1]);
    if (links.some((x) => !names.includes(x))) fail('リンクの行き先');
    // 一覧は、No と「開く」の 2 つずつ
    if (!i) { if (links.length !== cases.length * 2 || links.some((x, k) => x !== names[Math.floor(k / 2) + 1])) fail('一覧のリンク'); return; }
    const c = cases[i - 1];
    const drawing = files.has(`xl/drawings/drawing${i + 1}.xml`) ? parse(`xl/drawings/drawing${i + 1}.xml`).getElementsByTagName('xdr:pic').length : 0;
    if (drawing !== c.shots.length) fail(`${c.id} の画像の数`);
    for (const f of c.shots) { const [a, b] = [files.get(`xl/media/image${++image}.png`), read(f)]; if (a?.length !== b.length || a.some((x, k) => x !== b[k])) fail(`${c.id} の ${f}`); }
    if (!d.getElementsByTagName('t')[0]?.textContent.startsWith(c.id)) fail(`${c.id} のシート`);
  });
}
const parser = (files) => (path) => {
  const d = new DOMParser().parseFromString(dec.decode(files.get(path)), 'application/xml');
  if (d.querySelector('parsererror')) throw new Error(`作った Excel の ${path} が壊れています`);
  return d;
};

// ------------------------------------------------------------------ テスト仕様書

const PRIVATE = /パスワード|ハッシュ|password|passwd|secret|token/i;
const COVER = ['版・作成日', '作成', '承認', '目的', '対象', '対象外', '期待結果の根拠', '環境', '前提データ', '進め方', '証跡', '結果の付け方', '終了の条件'];

/** テスト仕様書の 1 冊。戻り値は { bytes, rows: テストケースの行の数 } */
export async function specBook({ title, project, scenario, dir, cases, states = {}, read, spec, evidenceFile, by = '' }) {
  // 仕様書の順に並べ、仕様書にないケースは最後に足す。まだ実施していないケースは、結果を空ける
  const rows = [...spec.cases.map((x) => [x, cases.find((c) => c.id === x.id)]), ...cases.filter((c) => !spec.cases.some((x) => x.id === c.id)).map((c) => [null, c])];
  const parts = [...new Set(rows.map(([x]) => x?.part ?? ''))];
  const today = [...new Set(cases.map((c) => c.today).filter(Boolean))];

  const cover = new Sheet('表紙', [20, 24, 24, 24, 24, 24]);
  cover.add([[`${title} 仕様書　${project}`, S.title]], 30);
  cover.add([], 16.5);
  cover.add([], 9);
  const auto = {
    作成: by, 対象: parts.filter(Boolean).join('、'), 期待結果の根拠: `${spec.files.join('、')}。「根拠」の列に、元の番号を書いた。`,
    環境: today.length ? `アプリの「今日」は ${today.map((t) => t.replace(/-/g, '/')).join('、')}（IDE の scenario の --today）` : '',
    前提データ: '「本データ」シート。ケースごとに、「前提」の列の状態に戻してから始める。',
    進め方: `1. 「テストデータ」シートの状態を用意する\n2. IDE の scenario で ${scenario} を実行する\n3. 結果と証跡から、この文書と「${evidenceFile}」を作る`,
    証跡: `${dir}/ に、No で始まる名前で保存した。画面は PNG、直接送るケースは要求と応答の txt、データベースは操作の前・あと・差分の txt。`,
    結果の付け方: 'OK：期待結果とすべて同じ　／　NG：1 つでも違う　／　保留：実施できない、または仕様の回答待ち\nNG でも期待結果は書き換えず、実際の結果を備考に書く。',
  };
  const given = new Map((spec.cover?.rows ?? []).map((r) => [r[0], r.slice(1).filter(Boolean).join('　')]));
  for (const k of new Set([...COVER, ...given.keys()])) { const v = given.get(k) || auto[k] || ''; cover.add([[k, S.label], [v, v ? S.cell : S.input, { span: 5 }]]); }
  cover.add([], 12);
  cover.add([['記入例（「テストケース」シートの黄色の欄。やり直すときに記入する）', S.strong]], 18);
  cover.add(['No', '結果', '実施日', '実施者', '備考・不具合 No'].map((h) => [h, S.head]), 24);
  cover.add([['（例）XX-01', S.cell], ...['NG', '2027/01/15', '（名前）', '3 件のはずが 2 件。不具合 1'].map((v) => [v, S.input])], 36);

  const table = (name, widths, head, sub, o = {}) => {
    const s = new Sheet(name, widths, { freeze: [0, 4], repeat: 4, ...o });
    s.add([[name === 'テストデータ' ? 'テストデータと SQL' : name === '対象機能' ? '対象機能と進み具合' : name, S.title]], 30);
    s.add([[sub, S.note]], 16.5);
    s.add([], 9);
    s.add(head.map((h) => [h, S.head]), 24);
    return s;
  };

  const last = 4 + rows.length;
  const list = table('テストケース', [15, 19, 7, 24, 26, 52, 54, 14, 32, 8, 12, 13, 34], ['No', '機能', '観点', 'テスト項目', '前提', '操作手順・入力', '期待結果', '根拠', '証跡ファイル', '結果', '実施日', '実施者', '備考・不具合 No'],
    '黄色の欄は、実施するときに記入します。', { freeze: [4, 4], filter: `A4:M${last}`, results: `J5:J${last}`, list: true });
  const tally = parts.map(() => ({ OK: 0, NG: 0, 保留: 0, 全部: 0 }));
  const sqls = [];
  for (const [x, c] of rows) {
    const t = tally[parts.indexOf(x?.part ?? '')];
    t.全部++;
    if (!c) { list.add([[x.id, S.cell], [x.part, S.cell], [x.view, S.center], [x.item, S.cell], [x.given, S.cell], [x.how, S.cell], [expected(x.want, spec.messages, false), S.cell], [x.why.replace(/、/g, '\n'), S.cell], ['', S.cell], ['', S.inputCenter], ['', S.inputDate], ['', S.input], ['', S.input]]); continue; }
    const d = describe(c, { read, spec, states, by });
    t[d.result]++;
    const files = [...c.shots, ...c.http, ...(c.db ? [c.db.before, c.db.after, c.db.diff] : []), ...(c.trace ? [c.trace] : [])];
    list.add([[c.id, S.cell], [d.part, S.cell], [d.view, S.center], [d.item, S.cell], [d.given, S.cell], [d.steps, S.cell], [d.want, S.cell], [d.why.replace(/、/g, '\n'), S.cell], [files.join('\n'), S.cell],
      [d.result, S.inputCenter], [day(c.started), S.inputDate], [by, S.input], [d.notes, S.input]]);
    for (const s of c.steps) if (/^sql\b/.test(s.command)) sqls.push([`${c.id} の途中で実行`, sqlOf(s)]);
  }

  const parted = table('対象機能', [24, 40, 62, 10, 10, 10, 10, 10], ['機能', 'URL', '結合する部品', 'ケース数', 'OK', 'NG', '保留', '未実施'], '件数は「テストケース」シートから自動で数えます。');
  const cols = [2, 3].map((_, k) => spec.parts?.columns[k + 1] !== undefined);
  parts.forEach((p, i) => {
    const r = 5 + i;
    const from = spec.parts?.rows.find((x) => x[0] === p);
    const t = tally[i];
    const names = `テストケース!$B$5:$B$${last},${p ? `$A${r}` : '""'}`;
    const count = (k) => [t[k], S.right, { formula: `COUNTIFS(${names},テストケース!$J$5:$J$${last},"${k}")` }];
    const about = cols.map((has, k) => { const v = (has && from?.[k + 1]) || ''; return [v, v ? S.cell : S.input]; });
    parted.add([[p || '（仕様書にない）', S.bold], ...about, [t.全部, S.right, { formula: `COUNTIFS(${names})` }], count('OK'), count('NG'), count('保留'), [t.全部 - t.OK - t.NG - t.保留, S.right, { formula: `D${r}-E${r}-F${r}-G${r}` }]]);
  });
  const sum = (k) => tally.reduce((a, t) => a + (k === '未実施' ? t.全部 - t.OK - t.NG - t.保留 : t[k]), 0);
  parted.add([['合計', S.label], ['', S.label], ['', S.label], ...['全部', 'OK', 'NG', '保留', '未実施'].map((k, i) => { const l = letter(4 + i); return [sum(k), S.label, { formula: `SUM(${l}5:${l}${4 + parts.length})` }]; })]);

  const data = table('テストデータ', [5, 40, 110], ['', '用途', 'SQL・コマンド'], 'ケースごとに「前提」の状態へ戻すので、終わったあとの後片付けは要りません。');
  const used = [...new Set(cases.map((c) => c.restore).filter(Boolean))];
  const kept = [...new Set([...used, ...Object.values(states).map((x) => x.restore)].filter((x) => x && !states[x]))];
  const recorded = [...new Set(cases.filter((c) => c.db).flatMap((c) => readTables(dec.decode(read(c.db.before))).map((t) => t.sql + ';')))];
  [
    ...kept.map((k) => [`前提の状態 ${k} に戻す\nケースごとに自動で行う`, `sh .java-ide/ide.sh db restore ${k}`]),
    ...used.filter((k) => states[k]).map((k) => [`前提の状態「${k}」を作る\n${states[k].restore ? `${states[k].restore} に戻してから実行` : ''}`.trim(), numbered(procedure(states[k].steps))]),
    ['すべてのケースを実施する', `sh .java-ide/ide.sh scenario ${scenario} --force`],
    ...sqls,
    ...(recorded.length ? [['DB の証跡\n操作の前とあとに実行', recorded.join('\n')]] : []),
  ].forEach(([a, b], i) => data.add([[i + 1, S.center], [a, S.cell], [b, S.cell]]));

  const seed = new Sheet('本データ', WIDTHS);
  seed.add([['本データ（前提データ）', S.title]], 30);
  // いちばん多く使った状態のデータ
  const often = used.sort((a, b) => cases.filter((c) => c.restore === b).length - cases.filter((c) => c.restore === a).length).find((k) => !states[k]) ?? used[0];
  const base = cases.find((c) => c.db && c.restore === often);
  seed.add([[base ? `${often ? `状態 ${often} の内容。` : ''}${base.id} の開始時に取ったもの。${today.length === 1 ? `アプリの「今日」は ${today[0].replace(/-/g, '/')}。` : ''}` : 'データベースの証跡がないので、仕様書の表だけです。', S.note]], 16.5);
  seed.add([], 9);
  const shown = base ? readTables(dec.decode(read(base.db.before))) : [];
  const called = (t) => spec.names.get(t.toLowerCase());
  const part = (heading, t) => seed.keep(() => { seed.add([[heading, S.group]], 19.9); seed.add([], 9); grid(seed, t, t.columns ? spans(t.columns, t.rows) : []); seed.add([], 12); });
  for (const t of shown) part(`${t.table}${called(t.table) ? `（${called(t.table)}）` : ''}${t.rows ? `　${t.rows.length} 件` : ''}`, t);
  for (const t of spec.data) {
    const name = t.label || t.heading.replace(/^[\d.]+\s*/, '');
    if (shown.some((x) => [x.table, called(x.table)].includes(name))) continue;
    const open = t.columns.map((c, i) => i).filter((i) => !PRIVATE.test(t.columns[i]));
    if (!open.length || t.columns.length > WIDTHS.length) continue;
    part(`${name}　${t.rows.length} 件${open.length < t.columns.length ? '。パスワードの列は除いた' : ''}`, { columns: open.map((i) => t.columns[i]), rows: t.rows.map((r) => open.map((i) => r[i])), right: open.map(() => false) });
  }

  const q = spec.questions ?? { columns: ['No', '件名', '今の動き（仕様書での扱い）', '変える場合の案', '関係するケース', '回答'], rows: [] };
  const ask = table('確認事項', q.columns.map((c, i) => Math.min(56, Math.max(i ? 16 : 6, span(c) + 4, ...q.rows.map((r) => span(r[i]) * 0.9), ...(q.rows.some((r) => r[i]) || !i ? [] : [30])))), q.columns, '仕様を決めるときに確かめる点と、その回答です。');
  for (const r of q.rows.length ? q.rows : Array.from({ length: 5 }, () => q.columns.map(() => ''))) ask.add(r.map((v) => [v, v ? S.cell : S.input]));

  const all = [cover, parted, list, data, seed, ask];
  const bytes = await book(all);
  // 読み直して、ケースの番号と結果が合っているかを確かめる
  const sheet = parser(await readZip(bytes))('xl/worksheets/sheet3.xml');
  const at = new Map([...sheet.getElementsByTagName('c')].map((x) => [x.getAttribute('r'), x.textContent]));
  rows.forEach(([x, c], i) => { if (at.get(`A${5 + i}`) !== (c ?? x).id || at.get(`J${5 + i}`) !== (c ? mark(c.result) : '')) throw new Error(`作った Excel が証跡と合いません（${(c ?? x).id} の行）。保存していません`); });
  return { bytes, rows: rows.length };
}
