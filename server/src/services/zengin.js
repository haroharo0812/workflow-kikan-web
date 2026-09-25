/**
 * 全銀協 総合振込フォーマット。C# 版の ZenginWriter に対応する。
 *
 * 1 レコード 120 バイト固定長 / Shift_JIS / 改行 CRLF。
 * 使える文字は半角の英大文字・数字・カナと一部の記号だけなので、
 * 全角は半角へ直し、使えない文字は空白にする。
 */

const RECORD_LENGTH = 120;

/*--- 全角カナ → 半角カナ ---*/

const FULL =
  'ァアィイゥウェエォオカガキギクグケゲコゴサザシジスズセゼソゾタダチヂッツヅテデトドナニヌネノ' +
  'ハバパヒビピフブプヘベペホボポマミムメモャヤュユョヨラリルレロヮワヰヱヲンヴー、。「」・゛゜';

const HALF = [
  'ｱ', 'ｱ', 'ｲ', 'ｲ', 'ｳ', 'ｳ', 'ｴ', 'ｴ', 'ｵ', 'ｵ',
  'ｶ', 'ｶﾞ', 'ｷ', 'ｷﾞ', 'ｸ', 'ｸﾞ', 'ｹ', 'ｹﾞ', 'ｺ', 'ｺﾞ',
  'ｻ', 'ｻﾞ', 'ｼ', 'ｼﾞ', 'ｽ', 'ｽﾞ', 'ｾ', 'ｾﾞ', 'ｿ', 'ｿﾞ',
  'ﾀ', 'ﾀﾞ', 'ﾁ', 'ﾁﾞ', 'ﾂ', 'ﾂ', 'ﾂﾞ', 'ﾃ', 'ﾃﾞ', 'ﾄ', 'ﾄﾞ',
  'ﾅ', 'ﾆ', 'ﾇ', 'ﾈ', 'ﾉ',
  'ﾊ', 'ﾊﾞ', 'ﾊﾟ', 'ﾋ', 'ﾋﾞ', 'ﾋﾟ', 'ﾌ', 'ﾌﾞ', 'ﾌﾟ', 'ﾍ', 'ﾍﾞ', 'ﾍﾟ', 'ﾎ', 'ﾎﾞ', 'ﾎﾟ',
  'ﾏ', 'ﾐ', 'ﾑ', 'ﾒ', 'ﾓ',
  'ﾔ', 'ﾔ', 'ﾕ', 'ﾕ', 'ﾖ', 'ﾖ',
  'ﾗ', 'ﾘ', 'ﾙ', 'ﾚ', 'ﾛ',
  'ﾜ', 'ﾜ', 'ｲ', 'ｴ', 'ｦ', 'ﾝ', 'ｳﾞ', '-',
  '､', '｡', '｢', '｣', '･', 'ﾞ', 'ﾟ',
];

const FULL_TO_HALF = (() => {
  const map = new Map();
  for (let i = 0; i < FULL.length && i < HALF.length; i++) map.set(FULL[i], HALF[i]);

  // ひらがなはカタカナ経由で変換する
  for (let c = 'ぁ'.codePointAt(0); c <= 'ん'.codePointAt(0); c++) {
    const kata = String.fromCodePoint(c + 0x60);
    if (map.has(kata)) map.set(String.fromCodePoint(c), map.get(kata));
  }
  return map;
})();

/** 全銀で使える文字か。 */
function isAllowed(c) {
  if (c >= 'A' && c <= 'Z') return true;
  if (c >= '0' && c <= '9') return true;
  if (' .-/()\\,'.includes(c)) return true;
  // 半角カナ (U+FF61 - U+FF9F)
  const code = c.codePointAt(0);
  return code >= 0xff61 && code <= 0xff9f;
}

/** 全角カナ・英数を半角に直し、使えない文字は空白にする。 */
export function toHalfWidthKana(input) {
  let out = '';
  for (const ch of String(input ?? '')) {
    const mapped = FULL_TO_HALF.get(ch);
    if (mapped !== undefined) { out += mapped; continue; }

    let c = ch;
    const code = c.codePointAt(0);
    // 全角英数字・記号 → 半角
    if (code >= 0xff01 && code <= 0xff5e) c = String.fromCodePoint(code - 0xfee0);
    if (c === '　') c = ' ';

    c = c.toUpperCase();
    out += isAllowed(c) ? c : ' ';
  }
  return out;
}

/** カナ項目 : 左詰めスペース埋め。 */
export function kana(value, length) {
  let s = toHalfWidthKana(value);
  if (s.length > length) s = s.slice(0, length);
  return s.padEnd(length, ' ');
}

/** 数字項目 : 右詰めゼロ埋め。 */
function numField(value, length) {
  let s = String(value ?? '').replace(/[^0-9]/g, '');
  if (s.length > length) s = s.slice(-length);
  return s.padStart(length, '0');
}

function fit(s) {
  return s.length >= RECORD_LENGTH ? s.slice(0, RECORD_LENGTH) : s.padEnd(RECORD_LENGTH, ' ');
}

function buildHeader(h) {
  const d = String(h.transferDate ?? '').slice(5).replace('-', '');   // MMdd
  return fit(
    '1' +                                   // データ区分
    '21' +                                  // 種別コード (総合振込)
    '0' +                                   // コード区分 (0=JIS)
    numField(h.requestorCode, 10) +         // 委託者コード
    kana(h.requestorName, 40) +             // 委託者名
    numField(d, 4) +                        // 取組日 MMDD
    numField(h.bankCode, 4) +               // 仕向銀行番号
    kana(h.bankName, 15) +                  // 仕向銀行名
    numField(h.branchCode, 3) +             // 仕向支店番号
    kana(h.branchName, 15) +                // 仕向支店名
    numField(h.accountType, 1) +            // 預金種目
    numField(h.accountNo, 7) +              // 口座番号
    ' '.repeat(17));                        // ダミー
}

function buildData(r) {
  return fit(
    '2' +                                   // データ区分
    numField(r.bankCode, 4) +               // 被仕向銀行番号
    kana(r.bankName, 15) +
    numField(r.branchCode, 3) +             // 被仕向支店番号
    kana(r.branchName, 15) +
    ' '.repeat(4) +                         // 手形交換所番号
    numField(r.accountType, 1) +            // 預金種目
    numField(r.accountNo, 7) +              // 口座番号
    kana(r.payeeName, 30) +                 // 受取人名
    numField(String(Math.trunc(Number(r.amount))), 10) +  // 振込金額
    '0' +                                   // 新規コード
    kana(r.customerCode1, 10) +             // 顧客コード1
    kana(r.customerCode2, 10) +             // 顧客コード2
    '7' +                                   // 振込指定区分 (7=テレ振込)
    ' ' +                                   // 識別表示
    ' '.repeat(7));                         // ダミー
}

function buildTrailer(count, total) {
  return fit('8' + numField(String(count), 6) +
    numField(String(Math.trunc(Number(total))), 12) + ' '.repeat(101));
}

function buildEnd() {
  return fit('9' + ' '.repeat(119));
}

/** テキスト全体を組み立てる。 */
export function buildZengin(header, records) {
  const total = records.reduce((s, r) => s + Number(r.amount || 0), 0);
  return [
    buildHeader(header),
    ...records.map(buildData),
    buildTrailer(records.length, total),
    buildEnd(),
  ].join('\r\n') + '\r\n';
}

/**
 * Shift_JIS のバイト列にする。
 * Node の TextEncoder は UTF-8 しか出せないため、
 * 全銀で使う文字だけを対象にした変換表で 1 バイトずつ組み立てる。
 * (全銀フォーマットは半角のみなので、これで過不足なく表せる)
 */
export function toShiftJisBytes(text) {
  const out = Buffer.alloc(text.length);
  for (let i = 0; i < text.length; i++) {
    const code = text.codePointAt(i);

    if (code < 0x80) {
      out[i] = code;                       // ASCII はそのまま
    } else if (code >= 0xff61 && code <= 0xff9f) {
      out[i] = code - 0xff61 + 0xa1;       // 半角カナ
    } else {
      out[i] = 0x20;                       // それ以外は空白 (ここには来ない想定)
    }
  }
  return out;
}
