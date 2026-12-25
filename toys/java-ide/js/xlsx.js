// Excel（.xlsx）の書き出し。シートに行を足していき、最後に book() で 1 冊にする。
import { writeZip } from './zip.js';

const enc = new TextEncoder();
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACK = 'http://schemas.openxmlformats.org/package/2006';
const DRAW = 'http://schemas.openxmlformats.org/drawingml/2006';
const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** セルの文字。XML に書けない文字は、Excel の書き方（_x001B_）にする */
const cellText = (s) => xml(s.replace(/_x[0-9A-Fa-f]{4}_/g, '_x005F$&')
  .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, (c) => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`));
const MAX = 32000; // 1 つのセルに入る文字は 32767 まで
const LINE = 18; // 1 行の高さ（ポイント）
const TALL = 409; // Excel の行の高さの上限
// 幅を A4 横に合わせて印刷したときに、1 ページに入る高さ（幅が 190 文字くらいのシート）
const PAGE = 700;

// ------------------------------------------------------------------ 書式

const INK = 'FF24302B';
const fonts = [`<font><sz val="11"/><color rgb="${INK}"/><name val="Yu Gothic"/><family val="3"/><charset val="128"/></font>`];
const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
const once = (list, x) => { const i = list.indexOf(x); return i < 0 ? list.push(x) - 1 : i; };
const wraps = new Set();
const DATE = 176;

/** 書式を登録して、番号を返す。line は 'box'（四方）か 'under'（下の太い線） */
export function style({ size = 10, bold = false, color = INK, name = 'Yu Gothic', fill = '', line = '', align = '', middle = false, wrap = false, date = false, under = false } = {}) {
  const f = once(fonts, `<font>${bold ? '<b/>' : ''}${under ? '<u/>' : ''}<sz val="${size}"/><color rgb="${color}"/><name val="${name}"/><family val="3"/><charset val="128"/></font>`);
  const p = fill ? once(fills, `<fill><patternFill patternType="solid"><fgColor rgb="${fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
  const side = (s) => `<${s} style="thin"><color rgb="FFB8C4BE"/></${s}>`;
  const b = line === 'box' ? once(borders, `<border>${['left', 'right', 'top', 'bottom'].map(side).join('')}<diagonal/></border>`)
    : line === 'under' ? once(borders, '<border><left/><right/><top/><bottom style="medium"><color rgb="FF1F5C4A"/></bottom><diagonal/></border>') : 0;
  const i = once(xfs, `<xf numFmtId="${date ? DATE : 0}" fontId="${f}" fillId="${p}" borderId="${b}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="${middle ? 'center' : 'top'}"${align ? ` horizontal="${align}"` : ''}${wrap ? ' wrapText="1"' : ''}/></xf>`);
  if (wrap) wraps.add(i);
  return i;
}
const RESULTS = [['OK', 'FF1F7A4D'], ['NG', 'FFB3261E'], ['保留', 'FF8A5A00']];
const styles = () => {
  const list = (tag, items) => `<${tag} count="${items.length}">${items.join('')}</${tag}>`;
  return `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="${DATE}" formatCode="yyyy/mm/dd"/></numFmts>${list('fonts', fonts)}${list('fills', fills)}${list('borders', borders)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${list('cellXfs', xfs)}<cellStyles count="1"><cellStyle name="標準" xfId="0" builtinId="0"/></cellStyles>${list('dxfs', RESULTS.map(([, c]) => `<dxf><font><b/><color rgb="${c}"/></font></dxf>`))}</styleSheet>`;
};

// ------------------------------------------------------------------ シート

export const letter = (n) => (n > 26 ? letter(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + (n - 1) % 26);
/** 日本の日付の、Excel の値 */
export const day = (iso) => Math.floor((Date.parse(iso) + 9 * 3600000) / 86400000) + 25569;
/** 文字の幅。全角は 2 */
export const span = (s) => { let n = 0; for (const c of s) n += /[\x20-\x7e\uff61-\uff9f]/.test(c) ? 1 : 2; return n; };
/** 折り返したときの行数 */
const lineCount = (text, width) => text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(span(l) * 1.05 / width)), 0);

export class Sheet {
  rows = [];
  merges = [];
  images = []; // { row, col, width, height, bytes, name }
  breaks = [];
  #from = 0; // いまのページの始まりの行
  /** o: { freeze: [列, 行]（固定する数）, filter, repeat: 印刷でくり返す行, results: 結果の列の範囲, list: 結果を一覧から選べるようにする } */
  constructor(name, widths, o = {}) { Object.assign(this, { name, widths, o }); }

  /** cells は [値, 書式, { span, to, formula }] を左から並べたもの。null は 1 列空ける。to は [シート, 行] */
  add(cells = [], height = null) {
    const row = { cells: [], links: [] };
    const r = this.rows.push(row);
    let lines = 1;
    let col = 1;
    for (const c of cells) {
      if (!c) { col++; continue; }
      const [v, s = 0, { span: wide = 1, to, formula } = {}] = c;
      row.cells.push([col, v, s, formula]);
      for (let i = 1; i < wide; i++) row.cells.push([col + i, '', s]);
      if (wide > 1) this.merges.push(`${letter(col)}${r}:${letter(col + wide - 1)}${r}`);
      if (to) row.links.push([col, to]);
      if (wraps.has(s) && typeof v === 'string') lines = Math.max(lines, lineCount(v, this.widths.slice(col - 1, col - 1 + wide).reduce((a, b) => a + b, 0)));
      col += wide;
    }
    row.height = height ?? Math.min(TALL, lines * LINE + 4.9);
    return r;
  }

  /** この行から下を、なるべく 1 ページに収める。draw の中で足した行が入りきらなければ、前で改ページする */
  keep(draw) {
    const first = this.rows.length;
    const from = this.keepFrom ?? first;
    this.keepFrom = null;
    draw();
    const height = (a) => this.rows.slice(a).reduce((n, r) => n + r.height, 0);
    if (from > this.#from && height(this.#from) > PAGE) { this.breaks.push(from); this.#from = from; }
    // 1 ページより長いものは、Excel が行の間で分ける。続きは、残りの高さから数える
    while (height(this.#from) > PAGE) { let n = 0; let i = this.#from; while (n + this.rows[i].height <= PAGE) n += this.rows[i++].height; this.#from = Math.max(i, this.#from + 1); }
  }

  /** 次の keep に、いまの行（見出し）からを含める */
  hold() { this.keepFrom ??= this.rows.length; }

  /** PNG を横に並べる。items は [{ name, caption, bytes }]、cols は置く列、captions は見出しの書式 */
  pictures(items, cols, width, tall, caption, wide) {
    const sized = items.map((x) => {
      const v = new DataView(x.bytes.buffer, x.bytes.byteOffset);
      if (x.bytes.length < 24 || v.getUint32(0) !== 0x89504e47) throw new Error(`${x.name} は PNG ではありません`);
      const [w, h] = [v.getUint32(16), v.getUint32(20)];
      const scale = Math.min(1, width / w, tall / h);
      return { ...x, width: Math.round(w * scale), height: Math.round(h * scale) };
    });
    this.add(sized.map((x) => [x.caption, caption, { span: wide }]), 19.9);
    sized.forEach((x, i) => this.images.push({ ...x, row: this.rows.length, col: cols[i] }));
    for (let y = -14; y < Math.max(...sized.map((x) => x.height)); y += 24) this.add([], 18);
  }

  link(r, col, to) { this.rows[r - 1].links.push([col, to]); }

  xml(index) {
    const { freeze, filter, results, list } = this.o;
    const cell = (r, [col, v, s, formula]) => {
      const ref = letter(col) + r;
      if (formula) return `<c r="${ref}" s="${s}"><f>${xml(formula)}</f><v>${v}</v></c>`;
      if (typeof v === 'number') return `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
      const text = String(v ?? '').replace(/\r\n?/g, '\n');
      return text ? `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${cellText(text.length > MAX ? text.slice(0, MAX) + '…' : text)}</t></is></c>` : `<c r="${ref}" s="${s}"/>`;
    };
    const links = this.rows.flatMap((row, i) => row.links.map(([col, [sheet, line = 1]]) => `<hyperlink ref="${letter(col)}${i + 1}" location="${xml(`'${sheet}'!A${line}`)}"/>`));
    const pane = freeze && `<pane${freeze[0] ? ` xSplit="${freeze[0]}"` : ''} ySplit="${freeze[1]}" topLeftCell="${letter(freeze[0] + 1)}${freeze[1] + 1}" activePane="bottom${freeze[0] ? 'Right' : 'Left'}" state="frozen"/>`;
    return `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0"${index ? '' : ' tabSelected="1"'} workbookViewId="0">${pane || ''}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/>`
      + `<cols>${this.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      + `<sheetData>${this.rows.map((row, i) => `<row r="${i + 1}" ht="${row.height}" customHeight="1">${row.cells.map((c) => cell(i + 1, c)).join('')}</row>`).join('')}</sheetData>`
      + (filter ? `<autoFilter ref="${filter}"/>` : '')
      + (this.merges.length ? `<mergeCells count="${this.merges.length}">${this.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '')
      + (results ? `<conditionalFormatting sqref="${results}">${RESULTS.map(([v], i) => `<cfRule type="cellIs" dxfId="${i}" priority="${i + 1}" operator="equal"><formula>"${v}"</formula></cfRule>`).join('')}</conditionalFormatting>` : '')
      + (results && list ? `<dataValidations count="1"><dataValidation type="list" allowBlank="1" sqref="${results}"><formula1>"${RESULTS.map(([v]) => v).join(',')}"</formula1></dataValidation></dataValidations>` : '')
      + (links.length ? `<hyperlinks>${links.join('')}</hyperlinks>` : '')
      + `<pageMargins left="0.4" right="0.4" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" fitToHeight="0" orientation="landscape"/><headerFooter><oddFooter>&amp;C&amp;A　&amp;P / &amp;N</oddFooter></headerFooter>`
      + (this.breaks.length ? `<rowBreaks count="${this.breaks.length}" manualBreakCount="${this.breaks.length}">${this.breaks.map((b) => `<brk id="${b}" max="16383" man="1"/>`).join('')}</rowBreaks>` : '')
      + (this.images.length ? '<drawing r:id="rId1"/>' : '') + '</worksheet>';
  }
}

/** シートの名前。31 文字まで、記号の一部は使えず、大文字と小文字を区別しない */
export function naming(taken) {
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

/** シートを 1 冊にする。戻り値はバイト列 */
export async function book(all) {
  const files = new Map();
  const put = (path, text) => files.set(path, enc.encode(text));
  const rels = (items) => `${HEAD}<Relationships xmlns="${PACK}/relationships">${items.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;
  const drawn = all.map((s, i) => [s, i + 1]).filter(([s]) => s.images.length);
  const kind = (path, type) => `<Override PartName="/xl/${path}.xml" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`;
  put('[Content_Types].xml', `${HEAD}<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${kind('workbook', 'spreadsheetml.sheet.main')}${kind('styles', 'spreadsheetml.styles')}${all.map((_, i) => kind(`worksheets/sheet${i + 1}`, 'spreadsheetml.worksheet')).join('')}${drawn.map(([, i]) => kind(`drawings/drawing${i}`, 'drawing')).join('')}</Types>`);
  put('_rels/.rels', rels([['officeDocument', 'xl/workbook.xml']]));
  const fixed = (range) => range.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2');
  const names = all.flatMap(({ name, o }, i) => {
    const at = `'${name}'!`;
    return [o.filter && `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${xml(at + fixed(o.filter))}</definedName>`, o.repeat && `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${xml(`${at}$${o.repeat}:$${o.repeat}`)}</definedName>`].filter(Boolean);
  });
  put('xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView activeTab="0" tabRatio="800"/></bookViews><sheets>${all.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${names.length ? `<definedNames>${names.join('')}</definedNames>` : ''}<calcPr calcId="0" fullCalcOnLoad="1"/></workbook>`);
  put('xl/_rels/workbook.xml.rels', rels([...all.map((_, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml']]));
  put('xl/styles.xml', styles());
  all.forEach((s, i) => put(`xl/worksheets/sheet${i + 1}.xml`, s.xml(i)));
  let images = 0;
  for (const [s, i] of drawn) {
    put(`xl/worksheets/_rels/sheet${i}.xml.rels`, rels([['drawing', `../drawings/drawing${i}.xml`]]));
    const media = s.images.map((x) => { const path = `image${++images}.png`; files.set(`xl/media/${path}`, x.bytes); return path; });
    put(`xl/drawings/_rels/drawing${i}.xml.rels`, rels(media.map((m) => ['image', `../media/${m}`])));
    put(`xl/drawings/drawing${i}.xml`, `${HEAD}<xdr:wsDr xmlns:xdr="${DRAW}/spreadsheetDrawing" xmlns:a="${DRAW}/main" xmlns:r="${REL}">${s.images.map((x, k) => {
      const size = `cx="${x.width * 9525}" cy="${x.height * 9525}"`;
      return `<xdr:oneCellAnchor><xdr:from><xdr:col>${x.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${x.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext ${size}/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${k + 2}" name="${xml(x.name)}" descr="${xml(x.name)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${k + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:ln w="9525"><a:solidFill><a:srgbClr val="B8C4BE"/></a:solidFill></a:ln></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`;
    }).join('')}</xdr:wsDr>`);
  }
  return new Uint8Array(await (await writeZip(files)).arrayBuffer());
}
