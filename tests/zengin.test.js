/**
 * 全銀協 総合振込フォーマット。
 *
 * 1 レコード 120 バイト固定・Shift_JIS・改行は CRLF。
 * 桁がずれると銀行が受け付けないため、長さと詰め方を厳密に確かめる。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { buildZengin, kana, toHalfWidthKana, toShiftJisBytes } from '../server/src/services/zengin.js';

const HEADER = {
  transferDate: '2026-10-25',
  requestorCode: '1234567890',
  requestorName: 'サンプルクウチョウセツビ(カ',
  bankCode: '0001',
  bankName: 'ミズホ',
  branchCode: '001',
  branchName: 'ホンテン',
  accountType: '1',
  accountNo: '1234567',
};

const RECORD = {
  bankCode: '0005',
  bankName: 'ミツビシUFJ',
  branchCode: '002',
  branchName: 'マルノウチ',
  accountType: '1',
  accountNo: '7654321',
  payeeName: 'ナンボククウチョウサービス(カ',
  amount: 550000,
  customerCode1: '',
  customerCode2: '',
};

function lines(text) {
  return text.split('\r\n').filter((l) => l.length > 0);
}

test('全角カナ・英数字を半角に直す', () => {
  assert.equal(toHalfWidthKana('サンプル'), 'ｻﾝﾌﾟﾙ');
  assert.equal(toHalfWidthKana('ガギグゲゴ'), 'ｶﾞｷﾞｸﾞｹﾞｺﾞ');
  assert.equal(toHalfWidthKana('パピプペポ'), 'ﾊﾟﾋﾟﾌﾟﾍﾟﾎﾟ');
  assert.equal(toHalfWidthKana('ＡＢＣ１２３'), 'ABC123');
  assert.equal(toHalfWidthKana('（カ）'), '(ｶ)');
});

test('小文字は大文字に、使えない文字は空白にする', () => {
  assert.equal(toHalfWidthKana('abc'), 'ABC');
  assert.equal(toHalfWidthKana('空調'), '  ');      // 漢字は使えない
  assert.equal(toHalfWidthKana('　'), ' ');          // 全角空白
});

test('カナ項目は左詰めスペース埋めで、指定の長さに切りそろえる', () => {
  assert.equal(kana('ｱｲｳ', 10), 'ｱｲｳ       ');
  assert.equal(kana('ｱｲｳ', 10).length, 10);
  assert.equal(kana('ｱｲｳｴｵｶｷｸｹｺｻｼｽ', 5), 'ｱｲｳｴｵ');
  assert.equal(kana('', 5), '     ');
  assert.equal(kana(null, 5), '     ');
});

test('1 レコードは 120 文字ちょうど', () => {
  const text = buildZengin(HEADER, [RECORD]);

  for (const line of lines(text)) assert.equal(line.length, 120);
});

test('ヘッダ・データ・トレーラ・エンドの 4 レコードが並ぶ', () => {
  const l = lines(buildZengin(HEADER, [RECORD, RECORD]));

  assert.equal(l.length, 5);          // ヘッダ + データ 2 + トレーラ + エンド
  assert.equal(l[0][0], '1');         // ヘッダ
  assert.equal(l[1][0], '2');         // データ
  assert.equal(l[2][0], '2');
  assert.equal(l[3][0], '8');         // トレーラ
  assert.equal(l[4][0], '9');         // エンド
});

test('ヘッダは種別コード 21 (総合振込)・コード区分 0 (JIS)', () => {
  const header = lines(buildZengin(HEADER, [RECORD]))[0];

  assert.equal(header.slice(0, 4), '1210');
  // 委託者コードは右詰めゼロ埋め 10 桁
  assert.equal(header.slice(4, 14), '1234567890');
  // 取組日は MMDD
  assert.equal(header.slice(54, 58), '1025');
});

test('トレーラに件数と合計金額が入る', () => {
  const l = lines(buildZengin(HEADER, [RECORD, { ...RECORD, amount: 330000 }]));
  const trailer = l[l.length - 2];

  assert.equal(trailer.slice(0, 1), '8');
  assert.equal(trailer.slice(1, 7), '000002');            // 件数 6 桁
  assert.equal(trailer.slice(7, 19), '000000880000');     // 合計 12 桁 (550,000 + 330,000)
});

test('金額は 1 円未満を切り捨てて右詰めゼロ埋めにする', () => {
  const l = lines(buildZengin(HEADER, [{ ...RECORD, amount: 1234.9 }]));
  const trailer = l[l.length - 2];

  assert.equal(trailer.slice(7, 19), '000000001234');
});

test('改行は CRLF で、最後の行にも付く', () => {
  const text = buildZengin(HEADER, [RECORD]);

  assert.ok(text.endsWith('\r\n'));
  assert.equal(text.includes('\n\n'), false);
  // LF だけの改行は無い
  assert.equal(text.replace(/\r\n/g, '').includes('\n'), false);
});

test('Shift_JIS のバイト列にすると 1 文字 1 バイトになる', () => {
  const text = buildZengin(HEADER, [RECORD]);
  const bytes = toShiftJisBytes(text);

  assert.equal(bytes.length, text.length);

  // 半角カナは 0xA1〜0xDF に入る
  const kanaByte = toShiftJisBytes('ｱ')[0];
  assert.equal(kanaByte, 0xb1);
  assert.equal(toShiftJisBytes('A')[0], 0x41);
  assert.equal(toShiftJisBytes(' ')[0], 0x20);
});

test('振込先が 0 件でもトレーラとエンドは出る', () => {
  const l = lines(buildZengin(HEADER, []));

  assert.equal(l.length, 3);
  assert.equal(l[1].slice(1, 7), '000000');
  assert.equal(l[1].slice(7, 19), '000000000000');
});
