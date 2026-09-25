/**
 * 積算 (工事の見積)。
 *
 * 直接工事費 → 共通仮設費 → 現場管理費 → 一般管理費等 の順に、
 * 前の段階までの合計へ率を掛けて積み上げる。掛ける相手を間違えると
 * 工事価格がまるごとずれるため、各段の土台を固定して確かめる。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { recalcComposite, recalcEstimate } from '../server/src/services/estimate.js';

/** 細目 1 行。 */
function detail(lineNo, costType, quantity, unitPrice) {
  return { lineNo, itemLevel: 3, costType, quantity, unitPrice, amount: 0 };
}

/** 率だけを指定した積算。 */
function estimate(lines, rates = {}) {
  return {
    lines,
    commonTempRate: 0,
    siteMgmtRate: 0,
    generalAdminRate: 0,
    ...rates,
  };
}

test('細目の金額は 数量 × 単価', () => {
  const e = recalcEstimate(estimate([
    detail(1, 'MATERIAL', 10, 1500),
    detail(2, 'LABOR', 8, 25000),
  ]), 0.10);

  assert.equal(e.lines[0].amount, 15000);
  assert.equal(e.lines[1].amount, 200000);
});

test('原価区分ごとに集計し、直接工事費にまとめる', () => {
  const e = recalcEstimate(estimate([
    detail(1, 'MATERIAL', 1, 100000),
    detail(2, 'LABOR', 1, 200000),
    detail(3, 'SUBCON', 1, 300000),
    detail(4, 'MACHINE', 1, 40000),
    detail(5, 'EXPENSE', 1, 60000),
  ]), 0.10);

  assert.equal(e.materialCost, 100000);
  assert.equal(e.laborCost, 200000);
  assert.equal(e.subconCost, 300000);
  assert.equal(e.machineCost, 40000);
  assert.equal(e.otherCost, 60000);
  assert.equal(e.directCost, 700000);
});

test('経費は直接工事費から順に積み上げる', () => {
  const e = recalcEstimate(estimate(
    [detail(1, 'MATERIAL', 1, 1000000)],
    { commonTempRate: 10, siteMgmtRate: 20, generalAdminRate: 5 }));

  // 直接工事費 1,000,000
  assert.equal(e.directCost, 1000000);
  // 共通仮設費 = 直接工事費 × 10%
  assert.equal(e.commonTempCost, 100000);
  // 現場管理費 = 純工事費 (1,100,000) × 20%   ← 直接工事費ではない
  assert.equal(e.siteMgmtCost, 220000);
  // 一般管理費等 = 工事原価 (1,320,000) × 5%
  assert.equal(e.generalAdminCost, 66000);
  // 工事価格
  assert.equal(e.netAmount, 1386000);
});

test('消費税と請負金額', () => {
  const e = recalcEstimate(estimate([detail(1, 'MATERIAL', 1, 1000000)]), 0.10);

  assert.equal(e.netAmount, 1000000);
  assert.equal(e.taxAmount, 100000);
  assert.equal(e.totalAmount, 1100000);
});

test('率が 0 なら工事価格は直接工事費と同じ', () => {
  const e = recalcEstimate(estimate([detail(1, 'LABOR', 3, 33333)]), 0);

  assert.equal(e.netAmount, e.directCost);
  assert.equal(e.taxAmount, 0);
});

test('端数は 0.5 を絶対値の大きいほうへ寄せる', () => {
  // 1,000,000 × 10.5% = 105,000 ちょうど。率に端数がある場合を見る
  const e = recalcEstimate(estimate(
    [detail(1, 'MATERIAL', 1, 1001)],
    { commonTempRate: 50 }));

  // 1,001 × 50% = 500.5 → 501
  assert.equal(e.commonTempCost, 501);
});

test('大科目・中科目には、その配下の細目の合計が入る', () => {
  const lines = [
    { lineNo: 1, itemLevel: 1, costType: null, quantity: 0, unitPrice: 0, amount: 0 },   // 大科目
    { lineNo: 2, itemLevel: 2, costType: null, quantity: 0, unitPrice: 0, amount: 0 },   // 中科目
    detail(3, 'MATERIAL', 1, 100000),
    detail(4, 'LABOR', 1, 200000),
    { lineNo: 5, itemLevel: 2, costType: null, quantity: 0, unitPrice: 0, amount: 0 },   // 別の中科目
    detail(6, 'SUBCON', 1, 50000),
    { lineNo: 7, itemLevel: 1, costType: null, quantity: 0, unitPrice: 0, amount: 0 },   // 別の大科目
    detail(8, 'EXPENSE', 1, 10000),
  ];

  const e = recalcEstimate(estimate(lines), 0.10);
  const at = (no) => e.lines.find((l) => l.lineNo === no).amount;

  assert.equal(at(1), 350000);    // 配下の細目 100,000 + 200,000 + 50,000
  assert.equal(at(2), 300000);
  assert.equal(at(5), 50000);
  assert.equal(at(7), 10000);
  assert.equal(e.directCost, 360000);
});

test('明細が無ければすべて 0', () => {
  const e = recalcEstimate(estimate([]), 0.10);

  assert.equal(e.directCost, 0);
  assert.equal(e.netAmount, 0);
  assert.equal(e.totalAmount, 0);
});

/*============================================================
 * 複合単価
 *==========================================================*/

test('複合単価は 1 単位あたりの原価を区分ごとに積む', () => {
  const c = recalcComposite({
    lines: [
      { costType: 'MATERIAL', quantity: 1.2, unitPrice: 5000 },
      { costType: 'LABOR', quantity: 0.5, unitPrice: 24000 },
      { costType: 'MACHINE', quantity: 0.1, unitPrice: 30000 },
      { costType: 'SUBCON', quantity: 1, unitPrice: 2000 },
      { costType: 'EXPENSE', quantity: 1, unitPrice: 500 },
    ],
  });

  assert.equal(c.materialCost, 6000);
  assert.equal(c.laborCost, 12000);
  assert.equal(c.machineCost, 3000);
  // 外注費と経費はまとめて「その他」に入れる
  assert.equal(c.otherCost, 2500);
  assert.equal(c.totalCost, 23500);
});
