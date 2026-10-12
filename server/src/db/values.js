/**
 * 取り出した列の値をそろえる。
 *
 * ODBC は型をそのままの形では返さない。
 *   BIT        → "1" / "0" の文字列   ← そのまま真偽値として使うと 0 が真になる
 *   DATE       → "2026-04-30" の文字列
 *   DATETIME2  → "2026-09-15 16:10:56" の文字列
 *   VARBINARY  → ArrayBuffer
 *   DECIMAL    → 数値
 * ここを一か所に集め、各サービスは必ずこの関数を通して読む。
 */

/** 文字列。NULL は null。空文字はそのまま。 */
export function str(v) {
  if (v === null || v === undefined) return null;
  return String(v);
}

/** 文字列。NULL を空文字にする (画面にそのまま出す欄で使う)。 */
export function text(v) {
  return v === null || v === undefined ? '' : String(v);
}

/** 数値。NULL は 0。 */
export function num(v) {
  if (v === null || v === undefined || v === '') return 0;
  return typeof v === 'number' ? v : Number(v);
}

/** 数値。NULL は null のまま。 */
export function numOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  return typeof v === 'number' ? v : Number(v);
}

/** 整数。NULL は 0。 */
export function int(v) {
  return Math.trunc(num(v));
}

/** 整数。NULL は null のまま。 */
export function intOrNull(v) {
  const n = numOrNull(v);
  return n === null ? null : Math.trunc(n);
}

/**
 * 真偽値。
 * BIT は "1" / "0" の文字列で返るため、文字列の "0" を偽として扱う。
 */
export function bool(v) {
  if (v === null || v === undefined) return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  const s = String(v).trim().toLowerCase();
  return !(s === '' || s === '0' || s === 'false');
}

/** 日付。`yyyy-MM-dd` の文字列。時刻は落とす。NULL は null。 */
export function dateOnly(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : toIsoDate(d);
}

/** 日時。`yyyy-MM-dd HH:mm:ss` の文字列。NULL は null。 */
export function dateTime(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v);
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(s);
  if (m) return `${m[1]} ${m[2]}`;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  const p = (n) => String(n).padStart(2, '0');
  return `${toIsoDate(d)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** バイト列。ODBC は ArrayBuffer で返す。 */
export function buf(v) {
  if (v === null || v === undefined) return null;
  if (Buffer.isBuffer(v)) return v;
  if (v instanceof ArrayBuffer) return Buffer.from(v);
  if (ArrayBuffer.isView(v)) return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  return Buffer.from(v);
}

/** Date から `yyyy-MM-dd`。 */
export function toIsoDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 今日を `yyyy-MM-dd` で。 */
export function today() {
  return toIsoDate(new Date());
}

/** 日付文字列に日数を足す。 */
export function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00`);
  d.setDate(d.getDate() + days);
  return toIsoDate(d);
}

/** 2 つの日付の差 (日)。a - b。 */
export function diffDays(a, b) {
  const x = new Date(`${a}T00:00:00`).getTime();
  const y = new Date(`${b}T00:00:00`).getTime();
  return Math.round((x - y) / 86400000);
}

/**
 * 行のバージョン (ROWVERSION) が同じか。
 *
 * 不具合を修正: 以前は各サービスで `buf(cur.RowVer) !== x.rowVer` と比べていた。
 * Buffer どうしの !== は中身でなく参照を比べ、さらに画面から戻る値は JSON ({type:'Buffer', data:[…]})
 * なので、既存の行を保存すると必ず「他の利用者が更新しました」になっていた。中身 (バイト列) で比べる。
 * 画面から戻る形 (JSON の Buffer・バイトの配列・base64 / 16 進の文字列・Buffer) のどれでも受け付ける。
 */
export function sameRowVer(current, given) {
  const a = buf(current);
  let b = given;
  if (b && typeof b === 'object' && !Buffer.isBuffer(b) && Array.isArray(b.data)) b = Buffer.from(b.data);
  else if (typeof b === 'string') b = Buffer.from(b, /^[0-9a-f]+$/i.test(b) && b.length % 2 === 0 ? 'hex' : 'base64');
  else if (Array.isArray(b)) b = Buffer.from(b);
  else b = buf(b);
  return !!a && !!b && a.equals(b);
}
