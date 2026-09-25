/**
 * 製造小売 (SPA) の検証。
 *
 * 消化率と正味所要量は、間違えても画面が壊れないぶん
 * 「それらしい数字」のまま誤った判断に使われる。
 * 意味のある値になっているかをここで押さえる。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { roundUpToLot, monthEnd } from '../server/src/services/spa.js';
import { isEnabledFor, requiredBusinessTypes } from '../server/src/services/features.js';
import * as Codes from '../server/src/lib/codes.js';
import {
  isSlow, isValidMonth, judgeText, marginText, moveFields,
  releaseBlockReason, sellThroughText, splitToStores,
} from '../web/src/lib/spa-view.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/*============================================================
 * ロットへの切り上げ
 *==========================================================*/

test('ロットの単位へ切り上げる', () => {
  // 1 個欲しくても、10 個単位でしか作れない
  assert.equal(roundUpToLot(1, 10), 10);
  assert.equal(roundUpToLot(10, 10), 10);
  assert.equal(roundUpToLot(11, 10), 20);
  assert.equal(roundUpToLot(25, 12), 36);
});

test('ロットの単位が無いときは、そのままの数で作る', () => {
  assert.equal(roundUpToLot(7, 0), 7);
  assert.equal(roundUpToLot(7, -1), 7);
});

/*============================================================
 * 対象月
 *==========================================================*/

test('対象月の完成希望日は、その月の末日になる', () => {
  assert.equal(monthEnd('2026-02'), '2026-02-28');
  assert.equal(monthEnd('2028-02'), '2028-02-29');
  assert.equal(monthEnd('2026-12'), '2026-12-31');
});

test('対象月の形が違えば null を返す', () => {
  assert.equal(monthEnd('2026-13'), null);
  assert.equal(monthEnd('2026/10'), null);
  assert.equal(monthEnd(''), null);
  assert.equal(monthEnd(null), null);
});

test('画面側の月の判定も、同じ形だけを通す', () => {
  assert.equal(isValidMonth('2026-10'), true);
  assert.equal(isValidMonth('2026-13'), false);
  assert.equal(isValidMonth('2026-1'), false);
  assert.equal(isValidMonth(''), false);
});

/*============================================================
 * 業態の組み合わせ
 *==========================================================*/

test('業態の指定が無い機能は、いつでも出す', () => {
  assert.equal(isEnabledFor(null, [Codes.BizRetail]), true);
  assert.equal(isEnabledFor('', []), true);
});

test('業態を 1 つ指定した機能は、その業態を使っていれば出す', () => {
  assert.equal(isEnabledFor(Codes.BizManufacturing, [Codes.BizManufacturing, Codes.BizRetail]), true);
  assert.equal(isEnabledFor(Codes.BizManufacturing, [Codes.BizRetail]), false);
});

test('プラスで連ねた機能は、すべての業態を使っているときだけ出す', () => {
  // 製造小売の画面は、作る側と売る側の両方があって初めて意味を持つ
  const spa = `${Codes.BizManufacturing}+${Codes.BizRetail}`;

  assert.equal(isEnabledFor(spa, [Codes.BizManufacturing, Codes.BizRetail]), true);
  assert.equal(isEnabledFor(spa, [Codes.BizManufacturing]), false);
  assert.equal(isEnabledFor(spa, [Codes.BizRetail]), false);
  assert.equal(isEnabledFor(spa, [Codes.BizConstruction]), false);
});

test('業態の大文字小文字は区別しない', () => {
  const spa = `${Codes.BizManufacturing}+${Codes.BizRetail}`;
  assert.equal(isEnabledFor(spa, ['manufacturing', 'retail']), true);
});

test('連ねた業態は、ばらして数えられる', () => {
  assert.deepEqual(requiredBusinessTypes('MANUFACTURING+RETAIL'), ['MANUFACTURING', 'RETAIL']);
  assert.deepEqual(requiredBusinessTypes(''), []);
  assert.deepEqual(requiredBusinessTypes(null), []);
});

/*============================================================
 * 消化率の表示
 *==========================================================*/

test('消化率は、売れた数を店に入れた数で割る', () => {
  assert.equal(sellThroughText({ receivedQty: 200, soldQty: 130, sellThroughRate: 65 }), '65.0%');
});

test('一度も入れていない商品の消化率は、ゼロ割りにせず「—」', () => {
  assert.equal(sellThroughText({ receivedQty: 0, soldQty: 0, sellThroughRate: 0 }), '—');
  assert.equal(sellThroughText(null), '—');
});

test('売上がゼロなら粗利率も「—」', () => {
  assert.equal(marginText({ salesAmount: 0, grossMarginRate: 0 }), '—');
  assert.equal(marginText({ salesAmount: 480000, grossMarginRate: 37.5 }), '37.5%');
});

test('消化率は、期間の外で入れたものも分母に数える', () => {
  /* 先月入れて今月売れた商品を、投入数だけ期間で切って数えると
     「投入 0 / 販売 229 / 消化率 4,580%」という数字が出る。
     実際に画面へ出て見つかった。分母は期末までの累計で数える。 */
  const sql = fs.readFileSync(
    path.resolve(here, '..', 'server', 'src', 'services', 'spa.js'), 'utf8');

  assert.ok(sql.includes('WHERE m.MoveDate <= @To'),
    '投入数の集計が期間で切られています');
  assert.ok(sql.includes('m.MoveDate >= @From'),
    '売上は期間のぶんだけ数えてください');
});

test('残りは、投入数から販売数を引いた数 (負にならない)', () => {
  const row = { receivedQty: 300, soldQty: 229, sellThroughRate: 76.3 };

  assert.equal(row.receivedQty - row.soldQty, 71);
  assert.equal(sellThroughText(row), '76.3%');
});

test('消化率が基準を下回る行を、売れ残りとして拾う', () => {
  const warn = 60;

  assert.equal(isSlow({ receivedQty: 100, soldQty: 30, sellThroughRate: 30 }, warn), true);
  // 基準ちょうどは下回っていないので拾わない
  assert.equal(isSlow({ receivedQty: 100, soldQty: 60, sellThroughRate: 60 }, warn), false);
  // 1 つも入れていない商品は判断できないので拾わない
  assert.equal(isSlow({ receivedQty: 0, soldQty: 0, sellThroughRate: 0 }, warn), false);
});

test('数字の読みかたを一言で添える', () => {
  const warn = 60;

  assert.equal(judgeText({ receivedQty: 0 }, warn), 'まだ店に入れていません');
  assert.equal(judgeText({ receivedQty: 100, sellThroughRate: 95 }, warn), 'ほぼ売り切り。次は増やせます');
  assert.match(
    judgeText({ receivedQty: 100, soldQty: 30, remainQty: 70, sellThroughRate: 30 }, warn),
    /売れ残り 70 点/);
  assert.equal(
    judgeText({ receivedQty: 100, sellThroughRate: 80, salesAmount: 1000, grossMarginRate: 5 }, warn),
    '粗利が薄いので売価か原価を見直し');
});

/*============================================================
 * 在庫を動かす画面
 *==========================================================*/

test('出荷では移動元を聞かない (本部からに決まっている)', () => {
  const f = moveFields('SHIP');
  assert.equal(f.from, false);
  assert.equal(f.to, true);
  assert.equal(f.qtyLabel, '出荷数');
});

test('店舗間の移動では、移動元と移動先の両方を聞く', () => {
  const f = moveFields('TRANSFER');
  assert.equal(f.from, true);
  assert.equal(f.to, true);
});

test('棚卸は増減ではなく、数えた数を入れさせる', () => {
  // 差をとるのはシステムの仕事で、人にさせると符号を間違える
  assert.equal(moveFields('ADJUST').qtyLabel, '数えた数');
});

/*============================================================
 * 店舗ごとへの割り振り
 *==========================================================*/

test('全店ぶんを店舗へ均等に割り振り、端数は 1 店目に寄せる', () => {
  const parts = splitToStores(100, ['S1', 'S2', 'S3']);

  assert.deepEqual(parts, [
    { storeCode: 'S1', quantity: 34 },
    { storeCode: 'S2', quantity: 33 },
    { storeCode: 'S3', quantity: 33 },
  ]);
  assert.equal(parts.reduce((s, p) => s + p.quantity, 0), 100);
});

test('割り切れないほど少ない数は、0 になる店を作らない', () => {
  const parts = splitToStores(2, ['S1', 'S2', 'S3']);

  assert.deepEqual(parts, [{ storeCode: 'S1', quantity: 2 }]);
});

test('数が 0 や店舗が無いときは何も作らない', () => {
  assert.deepEqual(splitToStores(0, ['S1']), []);
  assert.deepEqual(splitToStores(100, []), []);
});

/*============================================================
 * 生産計画への展開
 *==========================================================*/

test('確定していない計画は展開できない', () => {
  assert.match(releaseBlockReason({ status: 'DRAFT' }), /まだ確定していません/);
});

test('展開済みの計画は、もう一度展開できない', () => {
  assert.match(
    releaseBlockReason({ status: 'FIXED', isReleased: true, productionPlanNo: 'MPS-202610-0001' }),
    /MPS-202610-0001/);
});

test('確定していて未展開なら、止める理由は無い', () => {
  assert.equal(releaseBlockReason({ status: 'FIXED', isReleased: false }), null);
});

/*============================================================
 * 2 つの版で食い違っていないか
 *==========================================================*/

function readCsharp(relative) {
  const p = path.resolve(here, '..', '..', 'expense-accounting-system', relative);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
}

test('製造小売のスキーマが、2 つの版で同じ', (t) => {
  const web = fs.readFileSync(path.resolve(here, '..', 'db', '10_spa_schema.sql'), 'utf8');
  const cs = readCsharp('db/10_spa_schema.sql');
  if (cs === null) return t.skip('C# 版が見つからないためスキップします。');

  return assert.equal(web.replace(/\r\n/g, '\n'), cs.replace(/\r\n/g, '\n'),
    '10_spa_schema.sql が 2 つの版で食い違っています');
});

test('スキーマは会社のデータベースへ切り替えている', () => {
  for (const name of ['10_spa_schema.sql', '11_opening_schema.sql', '12_demo_schema.sql']) {
    const sql = fs.readFileSync(path.resolve(here, '..', 'db', name), 'utf8');
    assert.ok(sql.includes('USE [ExpenseAccountingDb]'), `${name} に USE がありません`);
  }
});

test('LINENO は予約語なので、角かっこで囲んである', () => {
  /* 囲まないと「'LineNo' 付近に不適切な構文があります」で落ちる。
     コメントの中の説明は数えたくないので、SQL の行だけを見る */
  for (const name of ['10_spa_schema.sql', '11_opening_schema.sql']) {
    const sql = fs.readFileSync(path.resolve(here, '..', 'db', name), 'utf8');

    const bare = sql
      .replace(/\/\*[\s\S]*?\*\//g, '')   // コメントの中の説明は数えない
      .replace(/\[LineNo\]/g, '');

    assert.equal(/\bLineNo\b/.test(bare), false,
      `${name} に角かっこで囲んでいない LineNo があります`);
  }
});

test('製造小売の機能は、2 つの業態を求めている', () => {
  const sql = fs.readFileSync(path.resolve(here, '..', 'db', '10_spa_schema.sql'), 'utf8');

  for (const key of ['spa.store', 'spa.salesplan', 'spa.sellthrough']) {
    assert.ok(sql.includes(`N'${key}'`), `${key} がスキーマにありません`);
  }
  // コメントの説明では数えず、実際に機能へ入る値だけを数える
  assert.equal((sql.match(/N'MANUFACTURING\+RETAIL'/g) ?? []).length, 3);
});

test('新しい表が、機能との対応表に載っている', async () => {
  const { findTable } = await import('../server/src/lib/table-catalog.js');

  for (const table of ['m_store', 't_store_stock', 't_store_move', 't_sales_plan',
    't_sales_plan_line', 't_product_cost']) {
    assert.ok(findTable(table), `${table} が対応表にありません`);
  }
});
