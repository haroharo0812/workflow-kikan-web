/**
 * 消費税の計算。
 *
 * C# 版は decimal で計算している。JavaScript の数値は倍精度浮動小数点なので、
 * 同じ式をそのまま書くと 1 円ずれる。整数に直して計算していることを確かめる。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyRate, applyVoucherTax, calculateTax, expenseCharge,
  findTransitionRate, isValidInvoiceRegNo, parseRounding, roundYen, taxFromGross,
} from '../server/src/services/tax.js';

/** 課税仕入 10%。 */
const TAX10 = { taxCode: 'C10', taxRate: 0.10, isDeductible: true };

/** 軽減税率 8%。 */
const TAX8 = { taxCode: 'C08', taxRate: 0.08, isDeductible: true };

test('税込額から税額を求める (10%)', () => {
  // 1,100 × 10 / 110 = 100。浮動小数点だと 99.999… になり、切り捨てで 99 になる
  assert.equal(taxFromGross(1100, 0.10), 100);
  assert.equal(taxFromGross(11000, 0.10), 1000);
  assert.equal(taxFromGross(110000, 0.10), 10000);
  assert.equal(taxFromGross(1100000, 0.10), 100000);
});

test('税込額から税額を求める (軽減税率 8%)', () => {
  assert.equal(taxFromGross(1080, 0.08), 80);
  assert.equal(taxFromGross(10800, 0.08), 800);
  assert.equal(taxFromGross(1000, 0.08), 74);     // 74.07… → 切り捨て
});

test('端数処理の指定が効く', () => {
  assert.equal(taxFromGross(1000, 0.10, 'FLOOR'), 90);     // 90.909…
  assert.equal(taxFromGross(1000, 0.10, 'ROUND'), 91);
  assert.equal(taxFromGross(1000, 0.10, 'CEILING'), 91);
});

test('円未満の処理は会計の流儀 (0.5 は絶対値の大きいほうへ)', () => {
  assert.equal(roundYen(0.5, 'ROUND'), 1);
  assert.equal(roundYen(1.5, 'ROUND'), 2);
  assert.equal(roundYen(2.5, 'ROUND'), 3);      // 銀行丸めなら 2 になる
  assert.equal(roundYen(-0.5, 'ROUND'), -1);
  assert.equal(roundYen(-1.5, 'ROUND'), -2);
});

test('端数処理の指定を読む', () => {
  assert.equal(parseRounding('ROUND'), 'ROUND');
  assert.equal(parseRounding(' ceiling '), 'CEILING');
  assert.equal(parseRounding(''), 'FLOOR');
  assert.equal(parseRounding(null), 'FLOOR');
  assert.equal(parseRounding('なにか'), 'FLOOR');
});

test('割合を掛ける (経過措置の控除割合)', () => {
  assert.equal(applyRate(1000, 0.80), 800);
  assert.equal(applyRate(1000, 0.50), 500);
  assert.equal(applyRate(333, 0.80), 266);      // 266.4 → 切り捨て
  assert.equal(applyRate(1000, 0), 0);
});

test('税率が 0 の区分 (対象外・非課税・免税) は税額なし', () => {
  const r = calculateTax(10000, { taxCode: 'X', taxRate: 0, isDeductible: false }, true, null);

  assert.equal(r.taxAmount, 0);
  assert.equal(r.netAmount, 10000);
  assert.equal(r.deductibleTax, 0);
  assert.equal(r.nonDeductibleTax, 0);
});

test('適格請求書発行事業者からの仕入れは全額控除できる', () => {
  const r = calculateTax(11000, TAX10, true, null);

  assert.equal(r.taxAmount, 1000);
  assert.equal(r.netAmount, 10000);
  assert.equal(r.deductibleTax, 1000);
  assert.equal(r.nonDeductibleTax, 0);
  // 控除できない税額が無いので、費用に算入する額は税抜額と同じ
  assert.equal(expenseCharge(r), 10000);
});

test('登録番号が無い相手からの仕入れは経過措置の割合だけ控除する', () => {
  const r = calculateTax(11000, TAX10, false, 0.80);

  assert.equal(r.taxAmount, 1000);
  assert.equal(r.deductibleTax, 800);
  assert.equal(r.nonDeductibleTax, 200);
  // 控除できない 200 円は費用に算入する
  assert.equal(expenseCharge(r), 10200);
});

test('仕入税額控除の対象外の区分は、税額を全額 費用に算入する', () => {
  const r = calculateTax(11000, { taxCode: 'N10', taxRate: 0.10, isDeductible: false }, true, null);

  assert.equal(r.taxAmount, 1000);
  assert.equal(r.deductibleTax, 0);
  assert.equal(r.nonDeductibleTax, 1000);
  assert.equal(expenseCharge(r), 11000);
});

test('経過措置の割合は日付で決まる', () => {
  const transitions = [
    { startDate: '2023-10-01', endDate: '2026-09-30', deductionRate: 0.80 },
    { startDate: '2026-10-01', endDate: '2029-09-30', deductionRate: 0.50 },
  ];

  assert.equal(findTransitionRate(transitions, '2026-09-30'), 0.80);
  assert.equal(findTransitionRate(transitions, '2026-10-01'), 0.50);
  assert.equal(findTransitionRate(transitions, '2023-09-30'), 0);   // 制度の開始前
  assert.equal(findTransitionRate(transitions, '2030-01-01'), 0);   // 経過措置の終了後
});

test('伝票単位の端数処理は、税区分ごとにまとめてから丸める', () => {
  const taxes = new Map([['C10', TAX10]]);

  // 1 行ずつ切り捨てると 90 + 90 = 180。
  // 伝票全体では 2,000 × 10/110 = 181 なので、1 円の差が出る
  const lines = [1000, 1000].map((amount) => ({
    taxCode: 'C10', amount, ...calculateTax(amount, TAX10, true, null),
  }));

  const adjustment = applyVoucherTax(lines, taxes);

  assert.equal(adjustment, 1);
  assert.equal(lines.reduce((s, l) => s + l.taxAmount, 0), 181);
  // 差額は按分せず、金額が最大の明細 1 行へ寄せる
  assert.equal(lines[0].taxAmount + lines[1].taxAmount, 181);
  assert.ok(lines.some((l) => l.taxAmount === 91));
});

test('伝票単位でも、差が出ない伝票はそのまま', () => {
  const taxes = new Map([['C10', TAX10]]);

  const lines = [1100, 2200].map((amount) => ({
    taxCode: 'C10', amount, ...calculateTax(amount, TAX10, true, null),
  }));

  assert.equal(applyVoucherTax(lines, taxes), 0);
  assert.equal(lines.reduce((s, l) => s + l.taxAmount, 0), 300);
});

test('税区分が混ざっていても、区分ごとに独立して調整する', () => {
  const taxes = new Map([['C10', TAX10], ['C08', TAX8]]);

  const lines = [
    { taxCode: 'C10', amount: 1000, ...calculateTax(1000, TAX10, true, null) },
    { taxCode: 'C10', amount: 1000, ...calculateTax(1000, TAX10, true, null) },
    { taxCode: 'C08', amount: 1080, ...calculateTax(1080, TAX8, true, null) },
  ];

  applyVoucherTax(lines, taxes);

  const t10 = lines.filter((l) => l.taxCode === 'C10').reduce((s, l) => s + l.taxAmount, 0);
  const t08 = lines.filter((l) => l.taxCode === 'C08').reduce((s, l) => s + l.taxAmount, 0);

  assert.equal(t10, 181);
  assert.equal(t08, 80);   // 差が出ないので変わらない
});

test('適格請求書の登録番号の形を確かめる', () => {
  assert.equal(isValidInvoiceRegNo('T1234567890123'), true);
  assert.equal(isValidInvoiceRegNo('t1234567890123'), true);
  assert.equal(isValidInvoiceRegNo('T123456789012'), false);    // 12 桁
  assert.equal(isValidInvoiceRegNo('1234567890123'), false);    // T が無い
  assert.equal(isValidInvoiceRegNo(''), false);
  assert.equal(isValidInvoiceRegNo(null), false);
});
