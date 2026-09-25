/**
 * EB データ (銀行の入出金明細) の取り込みの検証。
 *
 * ここが甘いと「同じ会社なのに毎回不明になる」か
 * 「違う会社に自動で付いてしまう」かのどちらかになる。
 * 前者は手間が増えるだけだが、後者は売掛金が誤って消える。
 * そのため <b>落としすぎない</b> ことを重点的に確かめる。
 *
 * 末尾に <b>C# 版との突き合わせ</b> を置いてある。
 * 2 つの版は同じデータベースを読み書きするので、
 * コード値や受け皿の一覧がずれると、片方で取り込んだ明細が
 * もう片方で読めなくなる。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { normalize, similarity, editDistance } from '../server/src/lib/payer-name.js';
import * as Reader from '../server/src/lib/eb-reader.js';
import {
  EbImportService, match, matchStatusName, sourceName,
  MatchAuto, MatchConfirmed, MatchUnknown, MatchIgnored, MatchDone,
} from '../server/src/services/eb-import.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const csharpRoot = path.resolve(here, '..', '..', 'expense-accounting-system');

/*============================================================
 * 振込依頼人名の正規化
 *==========================================================*/

test('法人格の書き方が違っても、同じ形になる', () => {
  for (const input of [
    'ｶ)ﾔﾏﾀﾞｼｮｳｼﾞ', '(ｶ)ﾔﾏﾀﾞｼｮｳｼﾞ', '(ｶﾔﾏﾀﾞｼｮｳｼﾞ', 'ﾔﾏﾀﾞｼｮｳｼﾞ(ｶ',
    'ｶﾌﾞｼｷｶﾞｲｼｬﾔﾏﾀﾞｼｮｳｼﾞ', 'ﾕｳｹﾞﾝｶﾞｲｼｬﾔﾏﾀﾞｼｮｳｼﾞ',
  ]) {
    assert.equal(normalize(input), 'ﾔﾏﾀﾞｼﾖｳｼﾞ', `${input} が寄せられていません`);
  }
});

test('全角とひらがなと半角が、同じ形になる', () => {
  /* 銀行によって全角で来ることがある。
     全銀は小書きカナを使わないので、どれも大書き (ｼﾖｳｼﾞ) に寄せて揃える。
     揃えないと、同じ会社なのに一致しない。 */
  assert.equal(normalize('ヤマダショウジ'), 'ﾔﾏﾀﾞｼﾖｳｼﾞ');
  assert.equal(normalize('やまだしょうじ'), 'ﾔﾏﾀﾞｼﾖｳｼﾞ');
  assert.equal(normalize('ﾔﾏﾀﾞｼｮｳｼﾞ'), 'ﾔﾏﾀﾞｼﾖｳｼﾞ');

  assert.equal(similarity('ヤマダショウジ', 'ﾔﾏﾀﾞｼｮｳｼﾞ'), 100);
});

test('空白と区切り記号は、落とす', () => {
  assert.equal(normalize('ﾔﾏﾀﾞ ｼｮｳｼﾞ'), 'ﾔﾏﾀﾞｼﾖｳｼﾞ');
  assert.equal(normalize('ﾔﾏﾀﾞ･ｼｮｳｼﾞ'), 'ﾔﾏﾀﾞｼﾖｳｼﾞ');
  assert.equal(normalize('ﾔﾏﾀﾞｼｮｳｼﾞ.'), 'ﾔﾏﾀﾞｼﾖｳｼﾞ');
});

test('漢字だけの名前は、突合に使えない', () => {
  /* 銀行の明細はカナしか入らないので、全銀で使えない文字は落とす。
     結果として漢字だけの名前は空になり、何とも一致しない。
     そのため候補を探すときは取引先のカナと比べる。 */
  assert.equal(normalize('株式会社山田商事'), '');
  assert.equal(similarity('ﾔﾏﾀﾞｼﾖｳｼﾞ', '山田商事'), 0);
});

test('英数字は、大文字にそろえる', () => {
  assert.equal(normalize('abcｼｮｳｼﾞ'), 'ABCｼﾖｳｼﾞ');
  assert.equal(normalize('ＡＢＣｼｮｳｼﾞ'), 'ABCｼﾖｳｼﾞ');
});

test('部署名は、落とさない', () => {
  /* 落としてしまうと、部署ごとに振込元が違う相手を区別できなくなる。
     似ている度合いで拾えばよい、という判断。 */
  assert.equal(normalize('ｶ)ﾔﾏﾀﾞｼｮｳｼﾞ ｹｲﾘﾌﾞ'), 'ﾔﾏﾀﾞｼﾖｳｼﾞｹｲﾘﾌﾞ');
});

test('空や記号だけなら、空文字にする', () => {
  // 空どうしを一致させないため。一致させると全部が同じ相手になる
  assert.equal(normalize(null), '');
  assert.equal(normalize('   '), '');
  assert.equal(normalize('()'), '');
});

/*============================================================
 * 似ている度合い
 *==========================================================*/

test('同じ名義は、100 になる', () => {
  assert.equal(similarity('ｶ)ﾔﾏﾀﾞｼｮｳｼﾞ', 'ﾔﾏﾀﾞｼｮｳｼﾞ'), 100);
});

test('部署名が付いただけなら、高い点になる', () => {
  const score = similarity('ﾔﾏﾀﾞｼｮｳｼﾞｹｲﾘﾌﾞ', 'ﾔﾏﾀﾞｼｮｳｼﾞ');
  assert.ok(score >= 60, `部署名付きが拾えていません : ${score}`);
});

test('一文字違いなら、高い点になる', () => {
  const score = similarity('ﾔﾏﾀﾞｼｮｳｼﾞ', 'ﾔﾏﾀﾞｼｮｳﾃﾝ');
  assert.ok(score >= 55 && score <= 99, `点が外れています : ${score}`);
});

test('まったく別の名前は、低い点になる', () => {
  const score = similarity('ﾔﾏﾀﾞｼｮｳｼﾞ', 'ｽｽﾞｷｹﾝｾﾂ');
  assert.ok(score < 40, `別の会社に点が付きすぎています : ${score}`);
});

test('空とは、一致させない', () => {
  assert.equal(similarity('', 'ﾔﾏﾀﾞｼｮｳｼﾞ'), 0);
  assert.equal(similarity('ﾔﾏﾀﾞｼｮｳｼﾞ', null), 0);
});

test('短い名前が長い名前に含まれるだけでは、高くならない', () => {
  // 「ｱ」が「ｱｲｳｴｵｶｷｸｹｺ」に含まれるからといって、同じ相手ではない
  const score = similarity('ｱ', 'ｱｲｳｴｵｶｷｸｹｺ');
  assert.ok(score < 70, `短すぎる一致を拾っています : ${score}`);
});

test('編集距離は、よく知られた値と合う', () => {
  assert.equal(editDistance('kitten', 'sitting'), 3);
  assert.equal(editDistance('abc', 'abc'), 0);
  assert.equal(editDistance('', 'abc'), 3);
});

/*============================================================
 * ファイルの読み取り
 *==========================================================*/

function fixedFormat() {
  return {
    formatCode: 'T',
    formatName: '試験用 (固定長)',
    fileFormat: Reader.FileFormats.Fixed,
    fileEncoding: 'SHIFT_JIS',
    lengthUnit: Reader.LengthUnits.Byte,
    recordTypePos: 1,
    recordTypeLen: 1,
    dataRecordValue: '2',
    headerRecordValue: '1',
    dateFormat: 'yyMMdd',
    hasHeaderLine: false,
    skipLines: 0,
    skipFooterLines: 0,
    centuryPivot: 80,
    fields: [
      { recordType: 'HEADER', fieldName: '口座番号', targetField: Reader.Targets.SelfAccountNo, startPos: 2, fieldLength: 7, dataType: 'STRING' },
      { recordType: 'DATA', fieldName: '勘定日', targetField: Reader.Targets.ValueDate, startPos: 2, fieldLength: 6, dataType: 'DATE' },
      { recordType: 'DATA', fieldName: '入払区分', targetField: Reader.Targets.InOut, startPos: 8, fieldLength: 1, dataType: 'STRING' },
      { recordType: 'DATA', fieldName: '金額', targetField: Reader.Targets.Amount, startPos: 9, fieldLength: 10, dataType: 'AMOUNT' },
      { recordType: 'DATA', fieldName: '依頼人名', targetField: Reader.Targets.PayerName, startPos: 19, fieldLength: 20, dataType: 'KANA' },
    ],
  };
}

function csvFormat() {
  return {
    formatCode: 'C',
    formatName: '試験用 (CSV)',
    fileFormat: Reader.FileFormats.Csv,
    fileEncoding: 'UTF-8',
    lengthUnit: Reader.LengthUnits.Char,
    hasHeaderLine: true,
    skipLines: 0,
    skipFooterLines: 0,
    dateFormat: 'yyyy/MM/dd',
    centuryPivot: 80,
    fields: [
      { recordType: 'DATA', fieldName: '日付', targetField: Reader.Targets.ValueDate, columnIndex: 0, dataType: 'DATE' },
      { recordType: 'DATA', fieldName: '区分', targetField: Reader.Targets.InOut, columnIndex: 1, dataType: 'STRING' },
      { recordType: 'DATA', fieldName: '金額', targetField: Reader.Targets.Amount, columnIndex: 2, dataType: 'AMOUNT' },
      { recordType: 'DATA', fieldName: '依頼人', targetField: Reader.Targets.PayerName, columnIndex: 3, dataType: 'KANA' },
    ],
  };
}

/** 明細行を組み立てる。桁を手で数えると必ずどこかずれるため。 */
function dataLine(date, inOut, amount, payer, remarks = '') {
  return `2${date}${inOut}${String(amount).padStart(10, '0')}`
    + payer.padEnd(20) + remarks.padEnd(8);
}

/** 行の配列を、その形式の文字コードのバイト列に直す。 */
function toBuffer(lines, format) {
  const text = lines.join('\r\n');
  if (format.fileEncoding === 'UTF-8') return Buffer.from(text, 'utf8');

  /* Shift_JIS への変換は Node に無い。
     ここで使う文字は半角カナと英数字なので、
     全銀の変換表と同じ並びで 1 バイトに落とす。 */
  return Buffer.from(toSjisBytes(text));
}

function toSjisBytes(text) {
  const bytes = [];
  for (const c of text) {
    const code = c.codePointAt(0);
    if (code < 0x80) { bytes.push(code); continue; }
    if (code >= 0xff61 && code <= 0xff9f) { bytes.push(code - 0xff61 + 0xa1); continue; }

    // 全角は 2 バイト。中身は問わないので、桁だけ合わせる
    bytes.push(0x81, 0x40);
  }
  return bytes;
}

const only = (result) => {
  assert.equal(result.records.length, 1, '明細が 1 行ではありません');
  return result.records[0];
};

test('レコード区分で、ヘッダーと明細とその他を見分ける', () => {
  const format = fixedFormat();
  const lines = [
    '11234567',                                    // ヘッダー
    dataLine('260401', '1', 1234, 'ﾔﾏﾀﾞｼｮｳｼﾞ'),    // 明細
    '8000000000',                                  // トレーラ
    '9         ',                                  // エンド
  ];

  const result = Reader.read(toBuffer(lines, format), format);

  assert.ok(result.header);
  assert.equal(Reader.text(result.header, Reader.Targets.SelfAccountNo), '1234567');
  assert.equal(result.records.length, 1);
  assert.equal(result.skippedCount, 2);
});

test('固定長の桁を、正しく切り出す', () => {
  const format = fixedFormat();
  const rec = only(Reader.read(toBuffer([dataLine('260401', '1', 1234, 'ﾔﾏﾀﾞｼｮｳｼﾞ')], format), format));

  assert.equal(Reader.text(rec, Reader.Targets.ValueDate), '2026-04-01');
  assert.equal(Reader.text(rec, Reader.Targets.InOut), '1');
  assert.equal(Reader.money(rec, Reader.Targets.Amount), 1234);
  assert.equal(Reader.text(rec, Reader.Targets.PayerName), 'ﾔﾏﾀﾞｼｮｳｼﾞ');
});

test('バイトで数える設定なら、全角が混じっても桁がずれない', () => {
  /* 全銀の桁はバイトで決まっている。文字数で切ると、
     摘要に全角が入ったとたんに後ろの項目が全部ずれる。 */
  const format = fixedFormat();
  format.fields.push({
    recordType: 'DATA', fieldName: '摘要', targetField: Reader.Targets.Remarks,
    startPos: 39, fieldLength: 8, dataType: 'STRING',
  });

  /* 依頼人名の欄に全角を 2 文字 (= 4 バイト) 入れる。
     文字数で切ると、ここで 2 桁ずれて摘要が読めなくなる。 */
  const line = `2260401100000012340全角ﾔﾏﾀﾞｼｮｳｼﾞ${' '.repeat(20 - 4 - 9)}ﾃｷﾖｳ    `
    .replace('0全角', '全角');   // 金額は 10 桁。差し込んだぶんを戻す

  const rec = only(Reader.read(toBuffer([line], format), format));

  assert.equal(Reader.text(rec, Reader.Targets.Remarks), 'ﾃｷﾖｳ');
});

test('CSV は、見出し行を読み飛ばす', () => {
  const format = csvFormat();
  const lines = ['日付,区分,金額,依頼人', '2026/04/01,1,123456,ｶ)ﾔﾏﾀﾞｼｮｳｼﾞ'];

  const rec = only(Reader.read(toBuffer(lines, format), format));

  assert.equal(Reader.money(rec, Reader.Targets.Amount), 123456);
  assert.equal(Reader.text(rec, Reader.Targets.PayerName), 'ｶ)ﾔﾏﾀﾞｼｮｳｼﾞ');
});

test('囲み文字の中の区切りは、分けない', () => {
  assert.deepEqual(Reader.splitDelimited('a,"b,c",d', ',', '"'), ['a', 'b,c', 'd']);
});

test('囲みの中の囲み文字は、2 つ並べて表す', () => {
  assert.deepEqual(Reader.splitDelimited('"a""b",c', ',', '"'), ['a"b', 'c']);
});

test('年 2 桁は、基準で世紀を決める', () => {
  const cases = [
    ['260401', 'yyMMdd', 80, '2026-04-01'],
    ['990401', 'yyMMdd', 80, '1999-04-01'],   // 基準 80 より大きいので 1900 年代
    ['790401', 'yyMMdd', 80, '2079-04-01'],
    ['20260401', 'yyyyMMdd', 80, '2026-04-01'],
  ];

  for (const [raw, pattern, pivot, expected] of cases) {
    assert.equal(Reader.parseDate(raw, pattern, pivot), expected, `${raw} が読めていません`);
  }
});

test('書式が違っても、よくある形なら読める', () => {
  // 銀行ごとの細かな違いで取り込めない、という事態を避ける
  assert.equal(Reader.parseDate('2026/04/01', 'yyMMdd', 80), '2026-04-01');
  assert.equal(Reader.parseDate('2026-04-01', 'yyMMdd', 80), '2026-04-01');
  assert.equal(Reader.parseDate('ではない', 'yyMMdd', 80), null);
});

test('ありえない日付は、読めたことにしない', () => {
  assert.equal(Reader.parseDate('20260230', 'yyyyMMdd', 80), null);
  assert.equal(Reader.parseDate('20261301', 'yyyyMMdd', 80), null);
});

test('必須の項目が空なら、注記を残す', () => {
  const format = csvFormat();
  format.fields.find((f) => f.targetField === Reader.Targets.Amount).isRequired = true;

  const rec = only(Reader.read(toBuffer(['見出し', '2026/04/01,1,,ﾔﾏﾀﾞ'], format), format));

  assert.ok(rec.errors.length > 0);
});

test('読み飛ばしの指定が効く', () => {
  const format = csvFormat();
  format.hasHeaderLine = false;
  format.skipLines = 2;
  format.skipFooterLines = 1;

  const lines = [
    '捨てる1', '捨てる2',
    '2026/04/01,1,100,ｱ', '2026/04/02,1,200,ｲ',
    '捨てる3',
  ];

  assert.equal(Reader.read(toBuffer(lines, format), format).records.length, 2);
});

test('改行が CRLF でも LF でも、同じ行数になる', () => {
  const format = csvFormat();
  format.hasHeaderLine = false;

  const rows = ['2026/04/01,1,100,ｱ', '2026/04/02,1,200,ｲ'];

  for (const eol of ['\r\n', '\n', '\r']) {
    const buffer = Buffer.from(rows.join(eol) + eol, 'utf8');
    assert.equal(Reader.read(buffer, format).records.length, 2, `${JSON.stringify(eol)} で行数が合いません`);
  }
});

/*============================================================
 * 取引先の突き止め方
 *==========================================================*/

let seq = 0;

function account(partnerCode, payerName, accountNo = null) {
  seq += 1;
  return {
    accountId: seq,
    partnerCode,
    payerName,
    normalizedName: normalize(payerName),
    bankCode: null,
    branchCode: null,
    accountNo,
    isActive: true,
  };
}

function line(payerName, payerAccountNo = null) {
  return {
    payerName,
    normalizedName: normalize(payerName),
    payerAccountNo,
    amount: 100000,
  };
}

test('名義が完全一致すれば、自動で確定する', () => {
  // 書き方が違っても、正規化すれば同じ
  const result = match(line('ｶﾌﾞｼｷｶﾞｲｼｬﾔﾏﾀﾞｼｮｳｼﾞ'), [account('P001', 'ｶ)ﾔﾏﾀﾞｼｮｳｼﾞ')]);

  assert.equal(result.status, MatchAuto);
  assert.equal(result.partnerCode, 'P001');
});

test('登録が無ければ、不明にする', () => {
  const result = match(line('ｽｽﾞｷｹﾝｾﾂ'), []);

  assert.equal(result.status, MatchUnknown);
  assert.equal(result.partnerCode, null);
});

test('同じ名義が 2 社にあれば、自動で決めない', () => {
  /* ここで片方に付けてしまうと、売掛金が誤って消える。
     人が選ぶまで不明のままにする。 */
  const result = match(line('ﾔﾏﾀﾞｼｮｳｼﾞ'), [
    account('P001', 'ﾔﾏﾀﾞｼｮｳｼﾞ'),
    account('P002', 'ﾔﾏﾀﾞｼｮｳｼﾞ'),
  ]);

  assert.equal(result.status, MatchUnknown);
  assert.ok(result.reason.includes('2 社'), result.reason);
});

test('口座まで一致すれば、同じ名義が 2 社にあっても決まる', () => {
  const result = match(line('ﾔﾏﾀﾞｼｮｳｼﾞ', '1234567'), [
    account('P001', 'ﾔﾏﾀﾞｼｮｳｼﾞ', '1234567'),
    account('P002', 'ﾔﾏﾀﾞｼｮｳｼﾞ', '7654321'),
  ]);

  assert.equal(result.status, MatchAuto);
  assert.equal(result.partnerCode, 'P001');
});

test('口座番号の先頭の 0 は、無視して比べる', () => {
  // ファイルによって 0 埋めの有無が違う
  const result = match(line('ﾔﾏﾀﾞｼｮｳｼﾞ', '01234567'), [account('P001', 'ﾔﾏﾀﾞｼｮｳｼﾞ', '1234567')]);

  assert.equal(result.status, MatchAuto);
});

test('使用しない名義は、一致させない', () => {
  const accounts = [account('P001', 'ﾔﾏﾀﾞｼｮｳｼﾞ')];
  accounts[0].isActive = false;

  assert.equal(match(line('ﾔﾏﾀﾞｼｮｳｼﾞ'), accounts).status, MatchUnknown);
});

test('振込依頼人名が空なら、不明にする', () => {
  const result = match(line('   '), [account('P001', 'ﾔﾏﾀﾞｼｮｳｼﾞ')]);

  assert.equal(result.status, MatchUnknown);
  assert.ok(result.reason.includes('振込依頼人名'), result.reason);
});

test('コード値の名前が、すべて付いている', () => {
  for (const s of [MatchAuto, MatchConfirmed, MatchUnknown, MatchIgnored, MatchDone]) {
    assert.notEqual(matchStatusName(s), s, `${s} に名前が付いていません`);
  }

  for (const [key, name] of [...Reader.DATA_TARGETS, ...Reader.HEADER_TARGETS]) {
    assert.equal(Reader.targetName(key), name);
  }

  assert.notEqual(sourceName('MANUAL'), sourceName('LEARNED'));
});

test('入金伝票を消した行は、確定として見せる', () => {
  /* 伝票を消すと結び付きだけが外れる。
     「入金済なのに伝票が無い」と見えないよう、確定に戻して見せる。 */
  assert.equal(matchStatusName(MatchDone, false), matchStatusName(MatchConfirmed));
  assert.notEqual(matchStatusName(MatchDone, true), matchStatusName(MatchConfirmed));
});

test('明細とヘッダーで、選べる受け皿が分かれている', () => {
  const data = Reader.targetsFor(Reader.RecordTypes.Data).map(([k]) => k);
  const header = Reader.targetsFor(Reader.RecordTypes.Header).map(([k]) => k);

  assert.ok(data.includes(Reader.Targets.PayerName));
  assert.ok(!data.includes(Reader.Targets.SelfAccountNo));
  assert.ok(header.includes(Reader.Targets.SelfAccountNo));
});

/*============================================================
 * 形式の検証
 *==========================================================*/

const service = () => new EbImportService(null, null, null, null, null);

const errorsOf = (issues) => issues.filter((i) => i.isError).map((i) => i.message);
const warningsOf = (issues) => issues.filter((i) => !i.isError).map((i) => i.message);

test('既定の 2 つの形式は、そのまま保存できる', () => {
  for (const format of [fixedFormat(), csvFormat()]) {
    assert.deepEqual(errorsOf(service().validateFormat(format)), [], format.formatCode);
  }
});

test('金額と勘定日が無ければ、エラーにする', () => {
  const format = csvFormat();
  format.fields = format.fields.filter((f) => f.targetField !== Reader.Targets.Amount
    && f.targetField !== Reader.Targets.ValueDate);

  const errors = errorsOf(service().validateFormat(format)).join(' / ');

  assert.ok(errors.includes('取引金額'), errors);
  assert.ok(errors.includes('勘定日'), errors);
});

test('振込依頼人名が無ければ、注意にとどめる', () => {
  /* 取り込むだけならできる。自動判定ができなくなるだけなので、
     止めずに気づかせる。 */
  const format = csvFormat();
  format.fields = format.fields.filter((f) => f.targetField !== Reader.Targets.PayerName);

  const issues = service().validateFormat(format);

  assert.deepEqual(errorsOf(issues), []);
  assert.ok(warningsOf(issues).join(' / ').includes('振込依頼人名'));
});

test('同じ受け皿を 2 つの項目に割り付けたら、エラーにする', () => {
  const format = csvFormat();
  format.fields.push({
    recordType: 'DATA', fieldName: '金額 (控え)', targetField: Reader.Targets.Amount,
    columnIndex: 4, dataType: 'AMOUNT',
  });

  assert.ok(errorsOf(service().validateFormat(format)).join(' / ').includes('取引金額'));
});

test('固定長で桁が重なっていたら、注意を出す', () => {
  /* 桁が 1 つずれると、黙って違う値を取り込む。
     そのまま入金を作ると相手も金額も違う伝票ができるので、必ず気づかせる。 */
  const format = fixedFormat();
  format.fields.find((f) => f.targetField === Reader.Targets.Amount).fieldLength = 20;

  assert.ok(warningsOf(service().validateFormat(format)).join(' / ').includes('重なって'));
});

test('位置を入れ忘れたら、エラーにする', () => {
  const format = fixedFormat();
  format.fields.find((f) => f.targetField === Reader.Targets.PayerName).fieldLength = 0;

  assert.ok(errorsOf(service().validateFormat(format)).length > 0);
});

/*============================================================
 * 採番
 *==========================================================*/

test('取込番号の日付は、yyyy-MM-dd の文字列でなければ止める', async () => {
  /*
   * Date をそのまま渡していて、EB-Sun ep-0001 という番号ができた。
   * String(new Date()) を切ると曜日と月名が出るのに、
   * 例外にならないので気づけない。ここで止める。
   */
  const { nextNo } = await import('../server/src/services/numbering.js');

  await assert.rejects(() => nextNo(null, 'EB', new Date()), /yyyy-MM-dd/);
  await assert.rejects(() => nextNo(null, 'EB', null), /yyyy-MM-dd/);
});

test('取込番号は、今日の年月で採る', async () => {
  const { nextNo } = await import('../server/src/services/numbering.js');
  const { today } = await import('../server/src/db/values.js');

  /* 採番そのものはデータベースの中で起きる。
     ここでは「渡した日付が番号の形になる」ところだけを見る。 */
  const tx = { scalar: async () => 7 };

  assert.equal(await nextNo(tx, 'EB', '2026-09-20'), 'EB-202609-0007');
  assert.match(await nextNo(tx, 'EB', today()), /^EB-\d{6}-\d{4}$/);
});

/*============================================================
 * スキーマ
 *==========================================================*/

test('EB のスクリプトが、会社ごとの一覧に入っている', async () => {
  const mod = await import('../server/src/services/company-provision.js');
  assert.ok(mod.COMPANY_SCRIPTS.includes('08_eb_schema.sql'));
});

test('EB のスクリプトは、自分のデータベースへ切り替えている', () => {
  const sql = fs.readFileSync(path.resolve(here, '..', 'db', '08_eb_schema.sql'), 'utf8');

  assert.ok(/^\s*USE \[ExpenseAccountingDb\]/im.test(sql));
  assert.ok(/SET QUOTED_IDENTIFIER ON/i.test(sql));
});

test('EB の機能キーが、スクリプトと画面の両方にある', async () => {
  const sql = fs.readFileSync(path.resolve(here, '..', 'db', '08_eb_schema.sql'), 'utf8');
  const { featureRoutes } = await import('../web/src/features.js');

  for (const key of ['ar.ebimport', 'ar.ebformat']) {
    assert.ok(sql.includes(`N'${key}'`), `${key} がスクリプトにありません`);
    assert.ok(featureRoutes[key], `${key} の画面がありません`);
  }
});

test('入金伝票との結び付きは、伝票を消しても残せる形にしてある', () => {
  /* 参照を残したまま伝票を消すと、外部キーで削除が止まる。
     取り消しをそのまま使えるように SET NULL にしてある。 */
  const sql = fs.readFileSync(path.resolve(here, '..', 'db', '08_eb_schema.sql'), 'utf8');

  assert.match(sql, /FK_ebl_receipt[\s\S]{0,200}ON DELETE SET NULL/i);
});

/*============================================================
 * C# 版との突き合わせ
 *
 * 同じデータベースを 2 つの版が読み書きする。
 * コード値や受け皿の一覧がずれると、
 * 片方で取り込んだ明細がもう片方で読めなくなる。
 *==========================================================*/

/** 配列の書き出しから、中の文字列だけを取り出す。 */
function literalsIn(source, pattern) {
  const m = source.match(pattern);
  assert.ok(m, `一覧が読み取れません : ${pattern}`);
  return [...m[1].matchAll(/'([^']+)'|"([^"]+)"/g)].map((x) => x[1] ?? x[2]);
}

function readCsharp(relative) {
  const file = path.join(csharpRoot, relative);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

test('受け皿の一覧が、C# 版と一致する', (t) => {
  const source = readCsharp('src/ExpenseAccounting.Core/Models/Eb.cs');
  if (!source) return t.skip('C# 版が隣にありません');

  /* (ValueDate, "勘定日") の形で並んでいる。
     定数名ではなく画面に出る名前を突き合わせる。 */
  const block = (name) => {
    const m = source.match(new RegExp(`${name}\\s*=\\s*\\{([\\s\\S]*?)\\};`));
    assert.ok(m, `${name} が見つかりません`);
    return [...m[1].matchAll(/\(\s*\w+\s*,\s*"([^"]+)"\s*\)/g)].map((x) => x[1]);
  };

  assert.deepEqual(Reader.DATA_TARGETS.map(([, n]) => n), block('DataTargets'));
  assert.deepEqual(Reader.HEADER_TARGETS.map(([, n]) => n), block('HeaderTargets'));
  return undefined;
});

test('コード値の文字列が、C# 版と一致する', (t) => {
  const source = readCsharp('src/ExpenseAccounting.Core/Models/Eb.cs');
  if (!source) return t.skip('C# 版が隣にありません');

  /* データベースに入る値そのもの。ここがずれると、
     片方が付けた状態をもう片方が「知らない値」として扱う。 */
  const expected = [
    ...Object.values(Reader.FileFormats),
    ...Object.values(Reader.LengthUnits),
    ...Object.values(Reader.RecordTypes),
    ...Object.values(Reader.DataTypes),
    ...Object.values(Reader.Targets),
    MatchAuto, MatchConfirmed, MatchUnknown, MatchIgnored, MatchDone,
  ];

  const literals = new Set([...source.matchAll(/"([A-Z][A-Z_]*)"/g)].map((m) => m[1]));

  for (const value of expected) {
    assert.ok(literals.has(value), `C# 版に ${value} がありません`);
  }
  return undefined;
});

test('法人格の一覧が、C# 版と一字一句そろっている', (t) => {
  const source = readCsharp('src/ExpenseAccounting.Core/Services/PayerNameMatcher.cs');
  if (!source) return t.skip('C# 版が隣にありません');

  /* 片方だけ一覧が増えると、同じ名義が
     片方では一致し、もう片方では不明になる。 */
  const csForms = literalsIn(source, /var forms = new\[\]\s*\{([\s\S]*?)\};/);
  const csShort = literalsIn(source, /ShortForms\s*=\s*\{([\s\S]*?)\};/);

  const js = fs.readFileSync(path.resolve(here, '..', 'server', 'src', 'lib', 'payer-name.js'), 'utf8');
  const jsForms = literalsIn(js, /const CORPORATE_FORMS = \[([\s\S]*?)\]/);
  const jsShort = literalsIn(js, /const SHORT_FORMS = \[([\s\S]*?)\]/);

  assert.deepEqual(jsForms, csForms);
  assert.deepEqual(jsShort, csShort);

  // 一覧に載っているものは、どれも落ちる
  for (const form of jsForms) {
    assert.equal(normalize(`${form}ﾔﾏﾀﾞ`), 'ﾔﾏﾀﾞ', `${form} が落ちていません`);
  }

  // 略記は括弧とセットのときだけ落ちる (社名の一部を消さないため)
  for (const form of jsShort) {
    assert.equal(normalize(`(${form})ﾔﾏﾀﾞ`), 'ﾔﾏﾀﾞ', `(${form}) が落ちていません`);
  }
  return undefined;
});

test('取込形式の既定値が、C# 版と同じスクリプトから来ている', () => {
  /* 形式そのものはデータベースに入る。
     2 つの版で別のスクリプトを持つと、会社ごとに中身が食い違う。 */
  const web = fs.readFileSync(path.resolve(here, '..', 'db', '08_eb_schema.sql'), 'utf8');
  const cs = readCsharp('db/08_eb_schema.sql');

  if (cs === null) return;
  assert.equal(web.replace(/\r\n/g, '\n'), cs.replace(/\r\n/g, '\n'),
    '08_eb_schema.sql が 2 つの版で食い違っています');
});
