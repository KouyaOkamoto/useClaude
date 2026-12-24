// シナリオの証跡（evidence/名前/）を、1 冊の Excel（.xlsx）にまとめる。1 枚目が一覧、あとはケースごとに 1 枚。
// 使うのは、伏せ字にしたあとの results.json と証跡のファイルだけ。.scenario や .java-ide/ の値は入れない。
import { readZip, writeZip } from './zip.js';

const enc = new TextEncoder();
const dec = new TextDecoder();
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACK = 'http://schemas.openxmlformats.org/package/2006';
const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** セルの文字。XML に書けない文字は、Excel の書き方（_x001B_）にする */
const cellText = (s) => xml(String(s).replace(/\r\n?/g, '\n').replace(/_x[0-9A-Fa-f]{4}_/g, '_x005F$&')
  .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, (c) => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`));
const MAX = 32000; // 1 つのセルに入る文字は 32767 まで

// 書式の番号。STYLES の cellXfs の順
const S = { normal: 0, title: 1, head: 2, cell: 3, link: 4, ok: 5, bad: 6, date: 7, mono: 8, section: 9, back: 10, label: 11, center: 12 };
const border = '<border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border>';
const font = (extra, size = 11, name = '游ゴシック') => `<font>${extra.includes('b') ? '<b/>' : ''}${extra.includes('u') ? '<u/>' : ''}<sz val="${size}"/><color rgb="${/#(\w+)/.exec(extra)?.[1] ?? 'FF000000'}"/><name val="${name}"/><family val="3"/><charset val="128"/></font>`;
const fill = (c) => `<fill><patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor indexed="64"/></patternFill></fill>`;
const xf = (f, fl, b, align = '', num = 0) => `<xf numFmtId="${num}" fontId="${f}" fillId="${fl}" borderId="${b}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"${align}/></xf>`;
const WRAP = ' wrapText="1"';
const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="176" formatCode="yyyy/mm/dd\\ hh:mm"/></numFmts>`
  + `<fonts count="6">${font('')}${font('b', 16)}${font('b')}${font('u #FF0563C1')}${font('', 10, 'ＭＳ ゴシック')}${font('b #FFC00000')}</fonts>`
  + `<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill('FFD9E1F2')}${fill('FFE2EFDA')}${fill('FFFCE4D6')}${fill('FFF2F2F2')}</fills>`
  + `<borders count="2">${border}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`
  + `<cellXfs count="13">${[xf(0, 0, 0), xf(1, 0, 0), xf(2, 2, 1, ' horizontal="center"'), xf(0, 0, 1, WRAP), xf(3, 0, 1, WRAP), xf(2, 3, 1, ' horizontal="center"'), xf(5, 4, 1, ' horizontal="center"'), xf(0, 0, 1, ' horizontal="center"', 176), xf(4, 0, 0), xf(2, 2, 0), xf(3, 0, 0), xf(2, 5, 1), xf(0, 0, 1, ' horizontal="center"')].join('')}</cellXfs>`
  + '<cellStyles count="1"><cellStyle name="標準" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

const letter = (n) => (n > 26 ? letter(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + (n - 1) % 26);
/** 日本の時刻の、Excel の日付の値 */
const serial = (iso) => (Date.parse(iso) + 9 * 3600000) / 86400000 + 25569;
/** 文字の幅。全角は 2 */
const span = (s) => { let n = 0; for (const c of s) n += /[\x20-\x7e\uff61-\uff9f]/.test(c) ? 1 : 2; return n; };

/** 1 枚のシート */
class Sheet {
  rows = [];
  links = [];
  merges = [];
  images = []; // { row, width, height, bytes, name }
  constructor(name, widths) { this.name = name; this.widths = widths; }

  /** cells は [値, 書式, リンク先のシート] の配列。null は空ける */
  add(cells = [], height = null) {
    const r = this.rows.length + 1;
    let lines = 1;
    const out = cells.map((c, i) => {
      if (!c) return '';
      const [v, style = S.normal, to] = c;
      const ref = letter(i + 1) + r;
      if (to) this.links.push([ref, to]);
      if (typeof v === 'number') return `<c r="${ref}" s="${style}"><v>${v}</v></c>`;
      const text = String(v ?? '');
      if ([S.cell, S.link].includes(style)) lines = Math.max(lines, text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(span(l) * 1.1 / (c[3] ?? this.widths[i]))), 0));
      return text ? `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${cellText(text.length > MAX ? text.slice(0, MAX) + '…' : text)}</t></is></c>` : `<c r="${ref}" s="${style}"/>`;
    }).join('');
    const ht = height ?? (lines > 1 ? Math.min(409, lines * 18.75) : 18.75);
    this.rows.push(`<row r="${r}" ht="${ht}" customHeight="1">${out}</row>`);
    return r;
  }

  section(text) { this.add(); this.add(this.widths.map((_, i) => [i ? '' : text, S.section])); }

  /** 等幅の文字を、1 行ずつ。長すぎる行は分ける */
  lines(text) {
    for (const l of text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n')) for (let i = 0; i === 0 || i < l.length; i += MAX) this.add([[l.slice(i, i + MAX), S.mono]], 14.25);
  }

  /** 画像。下に続く行と重ならないように、行を空ける */
  image(name, bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset);
    if (bytes.length < 24 || v.getUint32(0) !== 0x89504e47) throw new Error(`${name} は PNG ではありません`);
    const [w, h] = [v.getUint32(16), v.getUint32(20)];
    const scale = Math.min(1, 960 / w);
    this.add([[name, S.normal]]);
    const [width, height] = [Math.round(w * scale), Math.round(h * scale)];
    this.images.push({ row: this.rows.length, width, height, bytes, name });
    for (let y = -10; y < height; y += 25) this.add();
  }

  xml(index, { freeze = 0, filter = '' } = {}) {
    return `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0"${index ? '' : ' tabSelected="1"'} workbookViewId="0">${freeze ? `<pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/>` : ''}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="18.75"/>`
      + `<cols>${this.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${this.rows.join('')}</sheetData>`
      + (filter ? `<autoFilter ref="${filter}"/>` : '')
      + (this.merges.length ? `<mergeCells count="${this.merges.length}">${this.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '')
      + (this.links.length ? `<hyperlinks>${this.links.map(([ref, to]) => `<hyperlink ref="${ref}" location="${xml(`'${to}'!A1`)}"/>`).join('')}</hyperlinks>` : '')
      + '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/>'
      + (this.images.length ? '<drawing r:id="rId1"/>' : '') + '</worksheet>';
  }
}

/** シートの名前。31 文字まで、記号の一部は使えず、大文字と小文字を区別しない */
function naming(taken) {
  const used = new Set(taken.map((x) => x.toLowerCase()));
  return (id) => {
    const base = id.replace(/[[\]\\/:*?']/g, '_');
    for (let n = 1; ; n++) {
      const tail = n > 1 ? `~${n}` : '';
      const name = base.slice(0, 31 - tail.length) + tail;
      if (used.has(name.toLowerCase()) || name.toLowerCase() === 'history') continue;
      used.add(name.toLowerCase());
      return name;
    }
  };
}

const LIST = '一覧';
const result = (r) => [r, r === 'OK' ? S.ok : S.bad];
const count = (db) => (db ? Object.entries(db.changes).map(([t, d]) => `${t}: ${[d.added.length && `追加 ${d.added.length}`, d.changed.length && `変更 ${d.changed.length}`, d.deleted.length && `削除 ${d.deleted.length}`].filter(Boolean).join('、') || '変化なし'}`).join('\n') : '');
const shown = (v) => (v === null || v === undefined ? 'NULL' : v);

function caseSheet(c, name, read) {
  const s = new Sheet(name, [8, 8, 56, 18, 12, 12, 60]);
  s.add([[`${c.id}　${c.title ?? ''}`, S.title]], 27);
  s.add([['← 一覧に戻る', S.back, LIST]]);
  s.add();
  const info = (label, ...v) => { const r = s.add([[label, S.label], ['', S.label], v]); s.merges.push(`A${r}:B${r}`); };
  info('結果', ...result(c.result));
  info('実施日時', serial(c.started), S.date);
  if (c.today) info('テスト用の日付', c.today, S.cell);
  if (c.restore) info('前提の状態', c.restore, S.cell);
  if (c.db) info('DB の変化', count(c.db), S.cell);
  if (c.failure) info('失敗した理由', `${c.failure.line} 行目: ${c.failure.command}\n${c.failure.reason}\n${c.failure.output ?? ''}`.trim(), S.cell);

  s.section('手順');
  s.add(['No', '行', '命令', '結果', 'HTTP', '秒', '出力'].map((t) => [t, S.head]));
  c.steps.forEach((x, i) => {
    const out = (x.output ?? '').split('\n');
    // http の応答は、下に全部ある
    const text = /^http /.test(x.command) ? '（下の「要求と応答」）' : out.slice(0, 12).join('\n') + (out.length > 12 ? `\n…（ほか ${out.length - 12} 行）` : '');
    s.add([[i + 1, S.center], [x.line, S.center], [x.command, S.cell], x.ok ? ['OK', S.ok] : ['NG', S.bad], [x.status ?? '', S.center], [x.seconds, S.center], [text, S.cell]]);
  });

  if (c.shots.length) s.section('画面');
  for (const f of c.shots) s.image(f, read(f));

  if (c.db) {
    s.section('データベースの変化');
    const rows = Object.entries(c.db.changes).flatMap(([t, d]) => [
      ...d.added.map((r) => ['追加', t, Object.entries(r).map(([k, v]) => [k, '', shown(v)])]),
      ...d.changed.map((x) => ['変更', `${t}（${Object.entries(x.key).map(([k, v]) => `${k}=${shown(v)}`).join('、')}）`, Object.keys(x.after).map((k) => [k, shown(x.before[k]), shown(x.after[k])])]),
      ...d.deleted.map((r) => ['削除', t, Object.entries(r).map(([k, v]) => [k, shown(v), ''])]),
    ]);
    const line = (cells, styles, wide) => { const r = s.add([[cells[0], styles], ['', styles], [cells[1], styles], [cells[2], styles], [cells[3], styles, null, wide], ['', styles], [cells[4], styles]]); s.merges.push(`A${r}:B${r}`, `E${r}:F${r}`); };
    if (rows.length) line(['種類', '表', '列', '操作の前', '操作のあと'], S.head);
    else s.add([['変化はありません']]);
    for (const [kind, where, columns] of rows) columns.forEach(([k, b, a], i) => line([i ? '' : kind, i ? '' : where, k, b, a], S.cell, 24));
    s.section('データベース（操作の前）');
    s.lines(dec.decode(read(c.db.before)));
    s.section('データベース（操作のあと）');
    s.lines(dec.decode(read(c.db.after)));
  }

  if (c.http.length) s.section('要求と応答');
  c.http.forEach((f, i) => { if (i) s.add(); s.lines(dec.decode(read(f))); });
  if (c.trace) { s.section('動きの記録'); s.lines(dec.decode(read(c.trace))); }
  return s;
}

/** title は冊子の名前、cases は results.json のケース、read(ファイル名) は証跡の中身（バイト列）。戻り値は { bytes, images } */
export async function workbook({ title, scenario, cases, read, now = new Date() }) {
  const name = naming([LIST]);
  const sheets = cases.map((c) => caseSheet(c, name(c.id), read));
  const list = new Sheet(LIST, [6, 24, 48, 10, 18, 8, 18, 18, 8, 8, 28, 40]);
  list.add([[`${title} テスト結果`, S.title]], 27);
  const n = (k) => cases.filter((c) => c.result === k).length;
  list.add([[`シナリオ: ${scenario}`]]);
  list.add([[`件数: ${cases.length}（OK ${n('OK')}、NG ${n('NG')}、実行できなかったもの ${n('ERROR')}）`]]);
  list.add([[`作成日時: ${now.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}`]]);
  list.add();
  const top = list.add(['No', 'ケース', '内容', '結果', '実施日時', '秒', 'テスト用の日付', '前提の状態', '画像', 'HTTP', 'DB の変化', '備考'].map((t) => [t, S.head]));
  cases.forEach((c, i) => list.add([[i + 1, S.center], [c.id, S.link, sheets[i].name], [c.title ?? '', S.cell], result(c.result), [serial(c.started), S.date], [c.seconds, S.center], [c.today ?? '', S.cell], [c.restore ?? '', S.cell], [c.shots.length, S.center], [c.http.length, S.center], [count(c.db), S.cell], [c.failure ? `${c.failure.line} 行目: ${c.failure.reason}` : '', S.cell]]));

  const all = [list, ...sheets];
  const files = new Map();
  const put = (path, text) => files.set(path, enc.encode(text));
  const rels = (items) => `${HEAD}<Relationships xmlns="${PACK}/relationships">${items.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${type.startsWith('http') ? type : `${REL}/${type}`}" Target="${target}"/>`).join('')}</Relationships>`;
  const drawn = all.map((s, i) => [s, i + 1]).filter(([s]) => s.images.length);
  put('[Content_Types].xml', `${HEAD}<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${all.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}${drawn.map(([, i]) => `<Override PartName="/xl/drawings/drawing${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join('')}</Types>`);
  put('_rels/.rels', rels([['officeDocument', 'xl/workbook.xml']]));
  const filter = `A${top}:L${top + cases.length}`;
  put('xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView activeTab="0" tabRatio="800"/></bookViews><sheets>${all.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">${LIST}!$A$${top}:$L$${top + cases.length}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">${LIST}!$${top}:$${top}</definedName></definedNames></workbook>`);
  put('xl/_rels/workbook.xml.rels', rels([...all.map((_, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml']]));
  put('xl/styles.xml', STYLES);
  all.forEach((s, i) => put(`xl/worksheets/sheet${i + 1}.xml`, s.xml(i, i ? {} : { freeze: top, filter })));
  let images = 0;
  const A = 'http://schemas.openxmlformats.org/drawingml/2006';
  for (const [s, i] of drawn) {
    put(`xl/worksheets/_rels/sheet${i}.xml.rels`, rels([['drawing', `../drawings/drawing${i}.xml`]]));
    const media = s.images.map((x) => { const path = `image${++images}.png`; files.set(`xl/media/${path}`, x.bytes); return path; });
    put(`xl/drawings/_rels/drawing${i}.xml.rels`, rels(media.map((m) => ['image', `../media/${m}`])));
    put(`xl/drawings/drawing${i}.xml`, `${HEAD}<xdr:wsDr xmlns:xdr="${A}/spreadsheetDrawing" xmlns:a="${A}/main" xmlns:r="${REL}">${s.images.map((x, k) => `<xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${x.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="${x.width * 9525}" cy="${x.height * 9525}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${k + 2}" name="${xml(x.name)}" descr="${xml(x.name)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${k + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${x.width * 9525}" cy="${x.height * 9525}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:ln w="9525"><a:solidFill><a:srgbClr val="BFBFBF"/></a:solidFill></a:ln></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`).join('')}</xdr:wsDr>`);
  }
  const bytes = new Uint8Array(await (await writeZip(files)).arrayBuffer());
  await verify(bytes, cases, read);
  return { bytes, images };
}

/** できたものを読み直して、件数・画像・リンクの行き先が、証跡と合っているかを確かめる */
async function verify(bytes, cases, read) {
  const files = await readZip(bytes);
  const parse = (path) => {
    const d = new DOMParser().parseFromString(dec.decode(files.get(path)), 'application/xml');
    if (d.querySelector('parsererror')) throw new Error(`作った Excel の ${path} が壊れています`);
    return d;
  };
  const fail = (what) => { throw new Error(`作った Excel が証跡と合いません（${what}）。保存していません`); };
  const names = [...parse('xl/workbook.xml').getElementsByTagName('sheet')].map((s) => s.getAttribute('name'));
  if (names.length !== cases.length + 1) fail('シートの数');
  let image = 0;
  names.forEach((_, i) => {
    const d = parse(`xl/worksheets/sheet${i + 1}.xml`);
    const links = [...d.getElementsByTagName('hyperlink')].map((x) => /^'(.*)'!A1$/.exec(x.getAttribute('location'))?.[1]);
    if (links.some((x) => !names.includes(x))) fail('リンクの行き先');
    if (!i) { if (links.length !== cases.length || links.some((x, k) => x !== names[k + 1])) fail('一覧のリンク'); return; }
    const c = cases[i - 1];
    const drawing = files.has(`xl/drawings/drawing${i + 1}.xml`) ? parse(`xl/drawings/drawing${i + 1}.xml`).getElementsByTagName('xdr:pic').length : 0;
    if (drawing !== c.shots.length) fail(`${c.id} の画像の数`);
    for (const f of c.shots) { const [a, b] = [files.get(`xl/media/image${++image}.png`), read(f)]; if (a?.length !== b.length || a.some((x, k) => x !== b[k])) fail(`${c.id} の ${f}`); }
    if (!d.getElementsByTagName('t')[0]?.textContent.startsWith(c.id)) fail(`${c.id} のシート`);
  });
}
