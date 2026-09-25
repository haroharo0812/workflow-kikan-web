/**
 * EDI ファイルの読み取り。C# 版の EdiFileReader に対応する。
 *
 * ファイル形式 (CSV / TSV / 固定長)、文字コード、読み飛ばし行、
 * レイアウト (列位置または開始位置+文字数) の設定に従って
 * 1 行を論理項目の集合に変換する。業務としての妥当性は呼び出し側で見る。
 */

import fs from 'node:fs';
import * as Edi from './edi-codes.js';

/** ファイル 1 行を、レイアウトに従って論理項目に割り付けた結果。 */
export class EdiRecord {
  constructor(lineNo, rawLine) {
    this.lineNo = lineNo;
    this.rawLine = rawLine;
    this.values = new Map();
    this.errors = [];
  }

  get hasError() {
    return this.errors.length > 0;
  }

  text(target) {
    const v = this.values.get(target);
    return v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim();
  }

  decimal(target, fallback = 0) {
    const t = this.text(target)?.replace(/,/g, '');
    const n = Number(t);
    return t !== null && t !== undefined && Number.isFinite(n) ? n : fallback;
  }

  /** 正規化済みの値 (yyyy-MM-dd) を日付として読む。 */
  date(target) {
    const t = this.text(target);
    return t && /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null;
  }
}

export function resolveEncoding(name) {
  switch (String(name ?? '').trim().toUpperCase()) {
    case 'SHIFT_JIS': case 'SHIFT-JIS': case 'SJIS': case 'CP932':
      return 'shift_jis';
    default:
      return 'utf-8';
  }
}

/** ファイルを読み、レイアウトに従って各行を論理項目に割り付ける。 */
export function readEdiFile(path, def) {
  const bytes = fs.readFileSync(path);
  let textAll = new TextDecoder(resolveEncoding(def.fileEncoding)).decode(bytes);

  // UTF-8 の BOM は落とす
  if (textAll.charCodeAt(0) === 0xfeff) textAll = textAll.slice(1);

  const lines = textAll.split(/\r\n|\r|\n/);
  // 末尾の空行は読み飛ばしの対象外にする (ファイル末尾の改行対策)
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();

  const isFixed = def.fileFormat === Edi.FormatFixed;
  const skipTop = Number(def.skipLines ?? 0) + (def.hasHeaderLine && !isFixed ? 1 : 0);
  const skipBottom = Number(def.skipFooterLines ?? 0);

  const records = [];
  for (let i = 0; i < lines.length; i++) {
    if (i < skipTop) continue;
    if (i >= lines.length - skipBottom) continue;

    const line = lines[i];
    if (line.trim() === '') continue;

    records.push(parseLine(line, i + 1, def));
  }
  return records;
}

function parseLine(line, lineNo, def) {
  const record = new EdiRecord(lineNo, line);
  const isFixed = def.fileFormat === Edi.FormatFixed;
  const columns = isFixed ? null : splitDelimited(line, effectiveDelimiter(def), effectiveQuote(def));

  const fields = [...def.fields].sort(
    (a, b) => (a.displayOrder - b.displayOrder) || (a.fieldNo - b.fieldNo));

  for (const f of fields) {
    let raw;
    if (isFixed) {
      raw = slice(line, f.startPos, f.fieldLength);
    } else {
      const index = f.columnIndex ?? -1;
      raw = index >= 0 && index < columns.length ? columns[index] : null;
    }

    raw = raw === null || raw === undefined ? null : String(raw).trim();

    if (!raw && f.defaultValue) raw = f.defaultValue;

    if (!raw) {
      if (f.isRequired) {
        record.errors.push({
          lineNo, fieldName: f.fieldName, rawValue: null, message: '必須項目が空です。',
        });
      }
      record.values.set(f.targetField, null);
      continue;
    }

    const { value, error } = convert(raw, f, lineNo);
    if (error) record.errors.push(error);
    record.values.set(f.targetField, value);
  }

  return record;
}

/** 項目の型に合わせて正規化する。変換できない場合はエラーを返し、値はそのまま残す。 */
function convert(raw, f, lineNo) {
  if (f.dataType === Edi.TypeNumber || f.dataType === Edi.TypeAmount) {
    const text = raw.replace(/,/g, '').replace(/円/g, '').trim();
    const n = Number(text);
    if (text === '' || !Number.isFinite(n)) {
      return {
        value: raw,
        error: { lineNo, fieldName: f.fieldName, rawValue: shorten(raw), message: '数値として読み取れません。' },
      };
    }
    return { value: String(n), error: null };
  }

  if (f.dataType === Edi.TypeDate) {
    const format = String(f.fieldFormat ?? '').trim() || 'yyyyMMdd';
    const parsed = parseDate(raw, format);
    if (parsed) return { value: parsed, error: null };

    return {
      value: raw,
      error: {
        lineNo, fieldName: f.fieldName, rawValue: shorten(raw),
        message: `日付として読み取れません (書式 ${format})。`,
      },
    };
  }

  return { value: raw, error: null };
}

/**
 * 日付を読む。設定した書式 → yyyyMMdd → `yyyy-MM-dd` / `yyyy/MM/dd` の順に試す。
 * 実行環境の地域設定に左右されないよう、自前で桁を取り出す。
 */
function parseDate(raw, format) {
  const byFormat = parseByFormat(raw, format);
  if (byFormat) return byFormat;

  const digits = raw.replace(/[/\-.]/g, '').trim();
  if (/^\d{8}$/.test(digits)) return makeDate(digits.slice(0, 4), digits.slice(4, 6), digits.slice(6, 8));

  const m = /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})/.exec(raw.trim());
  if (m) return makeDate(m[1], m[2], m[3]);

  return null;
}

/** `yyyyMMdd` `yyyy/MM/dd` のような書式の位置に従って年月日を取り出す。 */
function parseByFormat(raw, format) {
  const s = raw.trim();
  if (s.length !== format.length) return null;

  const pick = (token) => {
    const at = format.indexOf(token);
    return at < 0 ? null : s.slice(at, at + token.length);
  };

  const y = pick('yyyy');
  const mo = pick('MM');
  const d = pick('dd');
  if (!y || !mo || !d) return null;
  if (!/^\d{4}$/.test(y) || !/^\d{2}$/.test(mo) || !/^\d{2}$/.test(d)) return null;

  return makeDate(y, mo, d);
}

function makeDate(y, m, d) {
  const year = Number(y);
  const month = Number(m);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const dt = new Date(year, month - 1, day);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) return null;

  const p = (n) => String(n).padStart(2, '0');
  return `${year}-${p(month)}-${p(day)}`;
}

/** 固定長の切り出し。行が短い場合は取れる範囲だけ返す。 */
function slice(line, startPos, length) {
  if (!startPos || !length) return null;
  const from = startPos - 1;
  if (from < 0 || from >= line.length) return null;

  const take = Math.min(length, line.length - from);
  return take <= 0 ? null : line.substr(from, take);
}

/** 区切り文字で分割する。囲み文字の中の区切り文字と、二重にした囲み文字に対応する。 */
export function splitDelimited(line, delimiter, quote) {
  const result = [];
  let cur = '';
  let inQuote = false;

  for (let i = 0; i < line.length; i++) {
    const c = line[i];

    if (inQuote) {
      if (c === quote) {
        if (i + 1 < line.length && line[i + 1] === quote) { cur += quote; i++; } else { inQuote = false; }
      } else {
        cur += c;
      }
      continue;
    }

    if (c === quote) { inQuote = true; continue; }
    if (c === delimiter) { result.push(cur); cur = ''; continue; }
    cur += c;
  }

  result.push(cur);
  return result;
}

export function effectiveDelimiter(def) {
  if (def.fileFormat === Edi.FormatTsv) return '\t';
  return def.delimiter ? def.delimiter[0] : ',';
}

export function effectiveQuote(def) {
  return def.quoteChar ? def.quoteChar[0] : '"';
}

function shorten(s) {
  return s.length <= 200 ? s : s.slice(0, 200);
}
