/**
 * EB データ (銀行の入出金明細) の読み取り。
 *
 * 形式 (固定長 / CSV)、文字コード、レコード区分、項目の位置は
 * m_eb_format の設定に従う。業務的な判断はここではしない。
 *
 * 固定長は<b>バイトのまま切る</b>。全銀の桁はバイトで決まっており、
 * 摘要に全角が混じると文字数とずれるため。
 * そのため読み取りはバイト列 (Buffer) のまま進め、
 * 切り出したあとに項目ごとへ文字へ直す。
 *
 * C# 版の EbFileReader に対応する。
 */

/*============================================================
 * コード値 (C# 版の EbCodes と同じ)
 *==========================================================*/

export const FileFormats = { Fixed: 'FIXED', Csv: 'CSV', Tsv: 'TSV' };
export const LengthUnits = { Byte: 'BYTE', Char: 'CHAR' };
export const RecordTypes = { Data: 'DATA', Header: 'HEADER' };

export const DataTypes = {
  String: 'STRING', Kana: 'KANA', Number: 'NUMBER', Amount: 'AMOUNT', Date: 'DATE',
};

export const Targets = {
  ValueDate: 'VALUE_DATE',
  StartDate: 'START_DATE',
  InOut: 'INOUT',
  Amount: 'AMOUNT',
  TranType: 'TRAN_TYPE',
  CheckNo: 'CHECK_NO',
  PayerName: 'PAYER_NAME',
  RemitBank: 'REMIT_BANK',
  RemitBranch: 'REMIT_BRANCH',
  Remarks: 'REMARKS',
  RefNo: 'REF_NO',
  EdiInfo: 'EDI_INFO',
  PayerBankCode: 'PAYER_BANK_CODE',
  PayerBranchCode: 'PAYER_BRANCH_CODE',
  PayerAccountNo: 'PAYER_ACCOUNT_NO',
  SelfBankCode: 'SELF_BANK_CODE',
  SelfBankName: 'SELF_BANK_NAME',
  SelfBranchCode: 'SELF_BRANCH_CODE',
  SelfBranchName: 'SELF_BRANCH_NAME',
  SelfAccountType: 'SELF_ACCOUNT_TYPE',
  SelfAccountNo: 'SELF_ACCOUNT_NO',
  SelfAccountName: 'SELF_ACCOUNT_NAME',
};

/** 明細行に割り付けられる項目。 */
export const DATA_TARGETS = [
  [Targets.ValueDate, '勘定日'],
  [Targets.StartDate, '起算日'],
  [Targets.InOut, '入払区分'],
  [Targets.Amount, '取引金額'],
  [Targets.TranType, '取引区分'],
  [Targets.CheckNo, '手形・小切手番号'],
  [Targets.PayerName, '振込依頼人名'],
  [Targets.RemitBank, '仕向銀行名'],
  [Targets.RemitBranch, '仕向店名'],
  [Targets.Remarks, '摘要'],
  [Targets.RefNo, '照会番号'],
  [Targets.EdiInfo, 'EDI 情報'],
  [Targets.PayerBankCode, '振込元 銀行番号'],
  [Targets.PayerBranchCode, '振込元 支店番号'],
  [Targets.PayerAccountNo, '振込元 口座番号'],
];

/** ヘッダー行に割り付けられる項目 (自社の口座)。 */
export const HEADER_TARGETS = [
  [Targets.SelfBankCode, '銀行番号'],
  [Targets.SelfBankName, '銀行名'],
  [Targets.SelfBranchCode, '支店番号'],
  [Targets.SelfBranchName, '支店名'],
  [Targets.SelfAccountType, '預金種目'],
  [Targets.SelfAccountNo, '口座番号'],
  [Targets.SelfAccountName, '口座名義人'],
];

export function targetName(key) {
  const hit = [...DATA_TARGETS, ...HEADER_TARGETS].find(([k]) => k === key);
  return hit ? hit[1] : key;
}

export function targetsFor(recordType) {
  return recordType === RecordTypes.Header ? HEADER_TARGETS : DATA_TARGETS;
}

/*============================================================
 * 文字コード
 *==========================================================*/

export function decoderFor(encoding) {
  const name = String(encoding ?? '').trim().toUpperCase();
  const label = ['SHIFT_JIS', 'SHIFT-JIS', 'SJIS', 'CP932'].includes(name) ? 'shift_jis' : 'utf-8';
  return new TextDecoder(label);
}

function decode(buffer, encoding) {
  return decoderFor(encoding).decode(buffer);
}

/*============================================================
 * 行に分ける
 *==========================================================*/

/** CRLF / LF / CR のどれでも分ける。末尾の空行は落とす。 */
export function splitLines(buffer) {
  const lines = [];
  let start = 0;

  for (let i = 0; i < buffer.length; i += 1) {
    const b = buffer[i];
    if (b !== 0x0a && b !== 0x0d) continue;

    lines.push(buffer.subarray(start, i));

    // CRLF は 2 バイトで 1 つの改行
    if (b === 0x0d && buffer[i + 1] === 0x0a) i += 1;
    start = i + 1;
  }

  if (start < buffer.length) lines.push(buffer.subarray(start));

  while (lines.length > 0 && lines[lines.length - 1].every((b) => b === 0x20 || b === 0x09)) {
    lines.pop();
  }

  return lines;
}

/*============================================================
 * 読み取り
 *==========================================================*/

const isFixed = (format) => format.fileFormat === FileFormats.Fixed;
const isByte = (format) => format.lengthUnit === LengthUnits.Byte;

function usesRecordType(format) {
  return format.recordTypePos > 0 && format.recordTypeLen > 0 && !!format.dataRecordValue;
}

function delimiterOf(format) {
  if (format.delimiter) return format.delimiter;
  return format.fileFormat === FileFormats.Tsv ? '\t' : ',';
}

/** 固定長から 1 項目を切り出す。 */
export function slice(lineBuffer, startPos, length, format) {
  if (!(startPos > 0) || !(length > 0)) return null;

  if (isByte(format)) {
    const offset = startPos - 1;
    if (offset >= lineBuffer.length) return null;
    return decode(lineBuffer.subarray(offset, offset + length), format.fileEncoding);
  }

  const text = decode(lineBuffer, format.fileEncoding);
  const from = startPos - 1;
  if (from >= text.length) return null;
  return text.substr(from, length);
}

/** 区切り文字で分ける。囲み文字の中の区切りは分けない。 */
export function splitDelimited(line, delimiter, quote = '"') {
  const values = [];
  let sb = '';
  let inQuote = false;
  let i = 0;

  while (i < line.length) {
    const c = line[i];

    if (inQuote) {
      if (c === quote) {
        // 囲みの中の囲み文字は 2 つ並べて表す
        if (line[i + 1] === quote) { sb += quote; i += 2; continue; }
        inQuote = false;
        i += 1;
        continue;
      }
      sb += c;
      i += 1;
      continue;
    }

    if (c === quote) { inQuote = true; i += 1; continue; }

    if (line.startsWith(delimiter, i)) {
      values.push(sb);
      sb = '';
      i += delimiter.length;
      continue;
    }

    sb += c;
    i += 1;
  }

  values.push(sb);
  return values;
}

/*============================================================
 * 日付
 *==========================================================*/

/**
 * 日付を読む。年 2 桁の書式は基準年で 19xx / 20xx を決める。
 * 読めなければ null。
 */
export function parseDate(raw, pattern, centuryPivot = 80) {
  const text = String(raw ?? '').trim();
  if (!text) return null;

  const digits = text.replace(/[^\d]/g, '');

  const byPattern = (p) => {
    if (p === 'yyyyMMdd' || p === 'yyyy/MM/dd' || p === 'yyyy-MM-dd') {
      if (digits.length !== 8) return null;
      return make(Number(digits.slice(0, 4)), Number(digits.slice(4, 6)), Number(digits.slice(6, 8)));
    }
    if (p === 'yyMMdd' || p === 'yy/MM/dd' || p === 'yy-MM-dd') {
      if (digits.length !== 6) return null;
      const two = Number(digits.slice(0, 2));
      const year = two < centuryPivot ? 2000 + two : 1900 + two;
      return make(year, Number(digits.slice(2, 4)), Number(digits.slice(4, 6)));
    }
    return null;
  };

  const make = (y, m, d) => {
    if (!(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return null;
    const date = new Date(Date.UTC(y, m - 1, d));
    if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };

  const first = byPattern(pattern);
  if (first) return first;

  // 書式が合わなくても、よくある形なら読めるようにしておく
  for (const alt of ['yyyyMMdd', 'yyMMdd']) {
    const value = byPattern(alt);
    if (value) return value;
  }

  return null;
}

/*============================================================
 * 1 行を割り付ける
 *==========================================================*/

function convert(raw, field, format, errors) {
  switch (field.dataType) {
    case DataTypes.Number:
    case DataTypes.Amount: {
      const text = raw.replace(/[^\d.-]/g, '') || '0';
      const n = Number(text);
      if (!Number.isFinite(n)) {
        errors.push(`${field.fieldName} を数として読めません : ${raw}`);
        return raw;
      }
      return String(n);
    }

    case DataTypes.Date: {
      const pattern = field.fieldFormat || format.dateFormat;
      const date = parseDate(raw, pattern, format.centuryPivot);
      if (!date) {
        errors.push(`${field.fieldName} を日付として読めません : ${raw}`);
        return raw;
      }
      return date;
    }

    default:
      // カナも文字も、見たままを残す (突き合わせるときに正規化する)
      return raw;
  }
}

function parse(lineBuffer, lineNo, format, isHeader) {
  const record = {
    lineNo,
    raw: decode(lineBuffer, format.fileEncoding),
    isHeader,
    values: {},
    errors: [],
  };

  const fields = (format.fields ?? [])
    .filter((f) => (f.recordType === RecordTypes.Header) === isHeader)
    .sort((a, b) => (a.displayOrder - b.displayOrder) || (a.fieldNo - b.fieldNo));

  const columns = isFixed(format)
    ? null
    : splitDelimited(record.raw, delimiterOf(format), (format.quoteChar || '"')[0]);

  for (const f of fields) {
    let raw = isFixed(format)
      ? slice(lineBuffer, f.startPos, f.fieldLength, format)
      : (f.columnIndex >= 0 && f.columnIndex < columns.length ? columns[f.columnIndex] : null);

    raw = raw === null || raw === undefined ? '' : String(raw).trim();

    if (!raw && f.defaultValue) raw = f.defaultValue;

    if (!raw) {
      if (f.isRequired) record.errors.push(`${f.fieldName} が空です。`);
      record.values[f.targetField] = null;
      continue;
    }

    record.values[f.targetField] = convert(raw, f, format, record.errors);
  }

  return record;
}

function kindOf(lineBuffer, format) {
  if (!usesRecordType(format)) return 'DATA';

  const value = (slice(lineBuffer, format.recordTypePos, format.recordTypeLen, format) ?? '').trim();

  if (value === format.dataRecordValue) return 'DATA';
  if (format.headerRecordValue && value === format.headerRecordValue) return 'HEADER';
  return 'OTHER';
}

/**
 * バイト列を読み、形式に従って各行を論理項目に割り付ける。
 * 返す形は { header, records, warnings, skippedCount }。
 */
export function read(buffer, format) {
  const lines = splitLines(buffer);

  const result = { header: null, records: [], warnings: [], skippedCount: 0 };

  const skipTop = (format.skipLines ?? 0)
    + (format.hasHeaderLine && !isFixed(format) ? 1 : 0);
  const skipBottom = format.skipFooterLines ?? 0;

  for (let i = 0; i < lines.length; i += 1) {
    if (i < skipTop) continue;
    if (i >= lines.length - skipBottom) continue;

    const line = lines[i];
    if (line.length === 0) continue;

    const kind = kindOf(line, format);

    if (kind === 'HEADER') {
      /* ヘッダーは 1 つだけ覚える。口座が複数入っているファイルは、
         口座ごとに分けて取り込んでもらう */
      if (!result.header) result.header = parse(line, i + 1, format, true);
      else result.warnings.push(`${i + 1} 行目 : ヘッダーが 2 つ以上あります。最初のものだけを使います。`);
      continue;
    }

    if (kind === 'OTHER') {
      result.skippedCount += 1;
      continue;
    }

    result.records.push(parse(line, i + 1, format, false));
  }

  return result;
}

/*============================================================
 * 値の取り出し
 *==========================================================*/

export function text(record, target) {
  const v = record?.values?.[target];
  return v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim();
}

export function money(record, target) {
  const n = Number(text(record, target));
  return Number.isFinite(n) ? n : 0;
}
