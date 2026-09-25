/**
 * 表を Excel のファイル (.xlsx) に書き出す。
 *
 * .xlsx は「XML を何枚か入れた ZIP」なので、部品を入れずに自分で組む。
 * ZIP も node:zlib の deflateRaw だけで作れる (格納するのは数ファイルで、
 * ディレクトリ項目も暗号化も要らない)。依存を増やさずに済む。
 *
 * 数字は文字列にせず数値のまま入れる。そうしないと受け取った側で
 * 並べ替えや合計ができない (CSV の一番の不満がこれだった)。
 * 日付も同じで、Excel の通し番号で入れて表示形式で日付に見せる。
 *
 * C# 版の XlsxWriter.cs と同じ形のファイルを作る。
 */

import zlib from 'node:zlib';

import {
  ValueFormats, visibleColumns, findPaper,
} from './layout-catalog.js';

/*--- 書式の番号。styles.xml に書いた cellXfs の並びと合わせる ---*/
const StyleTitle = 1;
const StyleSubtitle = 2;
const StyleHeader = 3;
const StyleText = 4;
const StyleMoney = 5;
const StyleNumber = 6;
const StyleDate = 7;
const StylePercent = 8;
const StyleTotalText = 9;
const StyleTotalMoney = 10;
const StyleTotalNumber = 11;

/** 1 文字ぶんのおおよその幅 (mm)。列幅の mm を Excel の文字数に直すのに使う。 */
const MM_PER_CHAR = 2.1;

/*============================================================
 * 入口
 *==========================================================*/

/**
 * 表を .xlsx のバイト列にする。
 *
 * table : { title, subtitle, columns, rows }
 *   columns は m_report_layout_column と同じ形 (出す列だけ・並び順)
 *   rows    は columns と同じ長さ・同じ並びの配列
 */
export function buildXlsx(table, layout) {
  const files = [
    ['[Content_Types].xml', CONTENT_TYPES],
    ['_rels/.rels', ROOT_RELS],
    ['xl/workbook.xml', workbookXml(table.title)],
    ['xl/_rels/workbook.xml.rels', WORKBOOK_RELS],
    ['xl/styles.xml', STYLES],
    ['xl/worksheets/sheet1.xml', sheetXml(table, layout)],
  ];

  return zip(files.map(([name, content]) => ({ name, data: Buffer.from(content, 'utf8') })));
}

/*============================================================
 * ZIP
 *==========================================================*/

/** CRC-32 の表。最初に 1 度だけ作る。 */
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0 ^ -1;
  for (let i = 0; i < buf.length; i += 1) c = (c >>> 8) ^ CRC_TABLE[(c ^ buf[i]) & 0xff];
  return (c ^ -1) >>> 0;
}

/**
 * 書庫を組む。格納するのは自分で作った XML だけなので、
 * 日時は固定 (1980-01-01)、方式は deflate の 1 種類でよい。
 */
function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const compressed = zlib.deflateRawSync(entry.data, { level: 9 });
    const crc = crc32(entry.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);   // 署名
    local.writeUInt16LE(20, 4);           // 必要な版
    local.writeUInt16LE(0x0800, 6);       // ファイル名は UTF-8
    local.writeUInt16LE(8, 8);            // deflate
    local.writeUInt16LE(0, 10);           // 時刻
    local.writeUInt16LE(33, 12);          // 日付 (1980-01-01)
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    locals.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);         // 作った版
    central.writeUInt16LE(20, 6);         // 必要な版
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(33, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);         // 追加情報
    central.writeUInt16LE(0, 32);         // 注釈
    central.writeUInt16LE(0, 34);         // ディスク番号
    central.writeUInt16LE(0, 36);         // 内部属性
    central.writeUInt32LE(0, 38);         // 外部属性
    central.writeUInt32LE(offset, 42);

    centrals.push(central, name);
    offset += local.length + name.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centrals);

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralBuf, end]);
}

/*============================================================
 * 入れ物 (ZIP の中の決まりきった部分)
 *==========================================================*/

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

const WORKBOOK_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="4">
<numFmt numFmtId="164" formatCode="#,##0;&quot;△&quot;#,##0"/>
<numFmt numFmtId="165" formatCode="yyyy/mm/dd"/>
<numFmt numFmtId="166" formatCode="#,##0.0&quot;%&quot;"/>
<numFmt numFmtId="167" formatCode="#,##0"/>
</numFmts>
<fonts count="4">
<font><sz val="11"/><name val="Meiryo UI"/></font>
<font><b/><sz val="11"/><name val="Meiryo UI"/></font>
<font><b/><sz val="14"/><name val="Meiryo UI"/></font>
<font><sz val="9"/><color rgb="FF666666"/><name val="Meiryo UI"/></font>
</fonts>
<fills count="3">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFEDF2F7"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="3">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FFB0B8C0"/></left><right style="thin"><color rgb="FFB0B8C0"/></right><top style="thin"><color rgb="FFB0B8C0"/></top><bottom style="thin"><color rgb="FFB0B8C0"/></bottom><diagonal/></border>
<border><left style="thin"><color rgb="FFB0B8C0"/></left><right style="thin"><color rgb="FFB0B8C0"/></right><top style="double"><color rgb="FF666666"/></top><bottom style="thin"><color rgb="FFB0B8C0"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="12">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="167" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="166" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="164" fontId="1" fillId="2" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="167" fontId="1" fillId="2" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
</cellXfs>
</styleSheet>`;

function workbookXml(title) {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + `<sheets><sheet name="${escapeXml(sheetName(title))}" sheetId="1" r:id="rId1"/></sheets>`
    + '</workbook>';
}

/*============================================================
 * シート本体
 *==========================================================*/

function sheetXml(table, layout) {
  const columns = table.columns ?? [];
  const rows = table.rows ?? [];
  const lastCol = Math.max(1, columns.length);

  const headerRow = 4;          // 1 表題 / 2 副題 / 3 出力日時 / 4 見出し
  const firstData = headerRow + 1;

  const out = [];
  out.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n');
  out.push('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">');

  const totalRow = layout.showTotalRow ? buildTotalRow(table) : null;
  let lastRow = firstData + rows.length - 1;
  if (totalRow) lastRow = firstData + rows.length;

  out.push(`<dimension ref="A1:${colName(lastCol)}${Math.max(lastRow, firstData)}"/>`);

  out.push('<sheetViews><sheetView workbookViewId="0">'
    + `<pane ySplit="${headerRow}" topLeftCell="A${firstData}" activePane="bottomLeft" state="frozen"/>`
    + '</sheetView></sheetViews>');

  out.push('<sheetFormatPr defaultRowHeight="18"/>');

  out.push('<cols>');
  columns.forEach((c, i) => {
    const chars = Math.min(90, Math.max(4, Math.round((Number(c.widthMm) || 25) / MM_PER_CHAR * 10) / 10));
    out.push(`<col min="${i + 1}" max="${i + 1}" width="${chars.toFixed(1)}" customWidth="1"/>`);
  });
  out.push('</cols>');

  out.push('<sheetData>');

  out.push(`<row r="1" ht="22" customHeight="1">${textCell('A1', table.title ?? '', StyleTitle)}</row>`);
  out.push(`<row r="2">${textCell('A2', table.subtitle ?? '', StyleSubtitle)}</row>`);
  out.push(`<row r="3">${textCell('A3', stamp(layout), StyleSubtitle)}</row>`);

  out.push(`<row r="${headerRow}" ht="22" customHeight="1">`);
  columns.forEach((c, i) => {
    out.push(textCell(`${colName(i + 1)}${headerRow}`, c.caption || c.columnKey, StyleHeader));
  });
  out.push('</row>');

  let r = firstData;
  for (const row of rows) {
    out.push(`<row r="${r}">`);
    columns.forEach((c, i) => {
      out.push(cell(`${colName(i + 1)}${r}`, row[i], c, false));
    });
    out.push('</row>');
    r += 1;
  }

  if (totalRow) {
    out.push(`<row r="${r}">`);
    columns.forEach((c, i) => {
      const ref = `${colName(i + 1)}${r}`;
      if (i === 0 && totalRow[i] === null) out.push(textCell(ref, '合計', StyleTotalText));
      else out.push(cell(ref, totalRow[i], c, true));
    });
    out.push('</row>');
  }

  out.push('</sheetData>');

  if (rows.length > 0) {
    out.push(`<autoFilter ref="A${headerRow}:${colName(lastCol)}${lastRow}"/>`);
  }

  out.push('<printOptions horizontalCentered="0"/>');
  out.push('<pageMargins'
    + ` left="${inch(layout.marginLeftMm)}" right="${inch(layout.marginRightMm)}"`
    + ` top="${inch(layout.marginTopMm)}" bottom="${inch(layout.marginBottomMm)}"`
    + ' header="0.3" footer="0.3"/>');
  out.push(`<pageSetup paperSize="${excelPaperCode(layout.paperSize)}"`
    + ` orientation="${layout.orientation === 'LANDSCAPE' ? 'landscape' : 'portrait'}"`
    + ' fitToWidth="1" fitToHeight="0"/>');

  out.push('</worksheet>');
  return out.join('');
}

function stamp(layout) {
  const parts = [];
  if (layout.headerText) parts.push(layout.headerText);
  if (layout.showPrintedAt) parts.push(`出力 ${formatNow()}`);
  return parts.join('　');
}

function formatNow() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/*============================================================
 * セル
 *==========================================================*/

function textCell(ref, value, style) {
  if (value === null || value === undefined || value === '') return `<c r="${ref}" s="${style}"/>`;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(value))}</t></is></c>`;
}

function cell(ref, value, column, isTotal) {
  if (value === null || value === undefined || value === '') {
    return `<c r="${ref}" s="${styleFor(column, isTotal)}"/>`;
  }

  if (column.valueFormat === ValueFormats.Money
   || column.valueFormat === ValueFormats.Number
   || column.valueFormat === ValueFormats.Percent) {
    const n = toNumber(value);
    if (n !== null) return `<c r="${ref}" s="${styleFor(column, isTotal)}"><v>${n}</v></c>`;
    return textCell(ref, value, isTotal ? StyleTotalText : StyleText);
  }

  if (column.valueFormat === ValueFormats.Date) {
    const serial = toExcelDate(value);
    if (serial !== null) return `<c r="${ref}" s="${styleFor(column, isTotal)}"><v>${serial}</v></c>`;
    return textCell(ref, value, isTotal ? StyleTotalText : StyleText);
  }

  return textCell(ref, value, isTotal ? StyleTotalText : StyleText);
}

function styleFor(column, isTotal) {
  switch (column.valueFormat) {
    case ValueFormats.Money: return isTotal ? StyleTotalMoney : StyleMoney;
    case ValueFormats.Number: return isTotal ? StyleTotalNumber : StyleNumber;
    case ValueFormats.Percent: return isTotal ? StyleTotalNumber : StylePercent;
    case ValueFormats.Date: return isTotal ? StyleTotalText : StyleDate;
    default: return isTotal ? StyleTotalText : StyleText;
  }
}

/*============================================================
 * 値の読み取り
 *==========================================================*/

/**
 * 数として読めるなら数値、読めなければ null。
 * 画面が書式済みの文字列を持っていることがあるので、
 * 「1,234」「△500」も拾う (C# 版の ReportTable.TryDecimal と同じ)。
 */
export function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return null;

  const s = String(value).replace(/,/g, '').replace(/△/g, '-').trim();
  if (s === '' || !/^-?\d+(\.\d+)?$/.test(s)) return null;

  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Excel の日付の通し番号。読めなければ null。 */
export function toExcelDate(value) {
  const d = value instanceof Date ? value : new Date(String(value).replace(/\//g, '-'));
  if (Number.isNaN(d.getTime())) return null;

  /* Excel の 1 日目は 1900-01-01。1900 年を閏年と誤って数えているため、
     1900-03-01 以降は 1899-12-30 からの日数と一致する。
     業務で扱う日付はすべてこの範囲に入る。 */
  const base = Date.UTC(1899, 11, 30);
  const utc = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((utc - base) / 86400000);
  return days > 0 ? days : null;
}

/** 合計行。足し上げる列だけ値が入り、ほかは null。 */
export function buildTotalRow(table) {
  const columns = table.columns ?? [];
  if (!columns.some((c) => c.isTotal)) return null;

  return columns.map((c, i) => {
    if (!c.isTotal) return null;

    let sum = 0;
    for (const row of table.rows ?? []) {
      const n = toNumber(row[i]);
      if (n !== null) sum += n;
    }
    /* 円単位の足し算で小数のごみが出ることがある。表示に響く桁で丸める */
    return Math.round(sum * 100) / 100;
  });
}

/*============================================================
 * 補助
 *==========================================================*/

/** 1 → A、27 → AA。 */
export function colName(index) {
  let name = '';
  let n = index;
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/** シート名に使えない文字を落とし、31 文字までに切る。 */
export function sheetName(title) {
  const name = String(title ?? '').replace(/[\\/?*[\]:]/g, '').trim();
  if (name.length === 0) return '帳票';
  return name.length > 31 ? name.slice(0, 31) : name;
}

/** Excel の用紙番号。知らない用紙なら A4 にする。 */
export function excelPaperCode(paper) {
  switch (paper) {
    case 'A3': return 8;
    case 'A4': return 9;
    case 'A5': return 11;
    case 'B4': return 12;
    case 'B5': return 13;
    case 'LETTER': return 1;
    default: return 9;
  }
}

function inch(mm) {
  return (Number(mm || 0) / 25.4).toFixed(3).replace(/0+$/, '').replace(/\.$/, '') || '0';
}

export function escapeXml(s) {
  let out = '';
  for (const c of String(s)) {
    const code = c.codePointAt(0);
    if (code < 0x20 && c !== '\t' && c !== '\n' && c !== '\r') continue;  // 制御文字は落とす

    if (c === '&') out += '&amp;';
    else if (c === '<') out += '&lt;';
    else if (c === '>') out += '&gt;';
    else if (c === '"') out += '&quot;';
    else if (c === "'") out += '&apos;';
    else out += c;
  }
  return out;
}

/**
 * 画面から送られてきた表を、レイアウトどおりに並べ替えて出力用の形にする。
 * レイアウトにあって画面に無い列は飛ばす (画面によっては出していない列がある)。
 */
export function buildTable(layout, { title, subtitle, columnKeys, rows }) {
  const keys = columnKeys ?? [];
  const picked = [];

  for (const col of visibleColumns(layout)) {
    const index = keys.indexOf(col.columnKey);
    if (index < 0) continue;
    picked.push({ column: col, index });
  }

  return {
    title: layout.title || title || '',
    subtitle: subtitle ?? null,
    columns: picked.map((p) => p.column),
    rows: (rows ?? []).map((row) => picked.map((p) => row[p.index] ?? null)),
  };
}

/** 用紙が収まるかを見るときに使う (画面と同じ計算)。 */
export { findPaper };
