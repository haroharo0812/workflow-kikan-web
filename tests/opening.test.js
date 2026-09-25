/**
 * 導入残高の検証。
 *
 * 移行の失敗は、たいてい「合計は合っているが中身が合っていない」で起きる。
 * 売掛金 1,000 万円と入れたのに取引先別の合計が 980 万円なら、
 * 20 万円ぶんは誰にも請求できない。ここで気づけるかどうかを押さえる。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  OPENING_TABS, blankLine, checkSummary, linesOf, lotTotal, projectJudge, savePathOf,
} from '../web/src/lib/opening-view.js';
import * as Codes from '../server/src/lib/codes.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/*============================================================
 * タブの並びと保存先
 *==========================================================*/

test('タブは 7 つ。科目残高と 6 つの補助明細', () => {
  assert.equal(OPENING_TABS.length, 7);
  assert.deepEqual(OPENING_TABS.map((t) => t.key),
    ['ACCOUNT', 'AR', 'AP', 'STOCK', 'NOTE', 'PROJECT', 'LOT']);
});

test('タブごとに保存先が決まっている', () => {
  for (const t of OPENING_TABS) {
    assert.ok(savePathOf(t.key), `${t.key} の保存先がありません`);
  }
  assert.equal(savePathOf('NOTHING'), null);
});

test('タブごとに、まとめて読んだ結果から明細を取り出せる', () => {
  const detail = {
    accounts: [1], receivables: [1, 2], payables: [1, 2, 3],
    stocks: [1], notes: [1, 2], projects: [], lots: [1],
  };

  assert.equal(linesOf(detail, 'ACCOUNT').length, 1);
  assert.equal(linesOf(detail, 'AR').length, 2);
  assert.equal(linesOf(detail, 'AP').length, 3);
  assert.equal(linesOf(detail, 'PROJECT').length, 0);
  assert.equal(linesOf(null, 'AR').length, 0);
});

test('新しい行の既定の科目は、その明細に合ったものになる', () => {
  // 売掛金の行に買掛金の科目が入っていると、検算が必ず合わなくなる
  assert.equal(blankLine('AR').accountCode, '1140');
  assert.equal(blankLine('AP').accountCode, '2110');
  assert.equal(blankLine('STOCK').accountCode, '1350');
  assert.equal(blankLine('NOTE').accountCode, '1145');
  assert.equal(blankLine('PROJECT').accountCode, '1310');
  assert.equal(blankLine('LOT').accountCode, '1330');
});

test('手形の新しい行は、基準日を期日の初期値にする', () => {
  assert.equal(blankLine('NOTE', { openingDate: '2026-09-30' }).dueDate, '2026-09-30');
});

/*============================================================
 * 仕掛ロット
 *==========================================================*/

test('仕掛ロットの原価は、材料費・労務費・経費の合計', () => {
  assert.equal(lotTotal({ materialCost: 200000, laborCost: 120000, overheadCost: 80000 }), 400000);
  assert.equal(lotTotal({}), 0);
  assert.equal(lotTotal(null), 0);
});

/*============================================================
 * 工事の読みかた
 *==========================================================*/

test('工事は、原価と出来高の進みをそれぞれ出す', () => {
  const j = projectJudge({
    contractAmount: 100_000_000, budgetAmount: 80_000_000,
    costToDate: 40_000_000, progressAmount: 45_000_000, billedAmount: 30_000_000,
  });

  assert.equal(j.costRate, 50);
  assert.equal(j.progressRate, 45);
  assert.equal(j.unbilled, 15_000_000);
  assert.equal(j.warn, false);
  assert.match(j.text, /未請求 15,000,000/);
});

test('原価だけ先に進んでいる工事を見分けられる', () => {
  // 予算の 7 割を使っているのに出来高は 4 割 ＝ このままなら赤字になる
  const risky = projectJudge({
    contractAmount: 100_000_000, budgetAmount: 80_000_000,
    costToDate: 56_000_000, progressAmount: 40_000_000, billedAmount: 0,
  });

  assert.equal(risky.warn, true);
  assert.match(risky.text, />/);
});

test('金額の入っていない工事は、危険と判定しない', () => {
  // 受注も予算も 0 の行で「原価が先行」と出ると、意味のない注意が並ぶ
  assert.equal(projectJudge({}).warn, false);
  assert.equal(projectJudge(null).warn, false);
});

/*============================================================
 * 検算の説明
 *==========================================================*/

test('検算の説明に、許容差があるときはそれも出す', () => {
  assert.equal(
    checkSummary({ summary: '貸借も補助明細も一致しています。', tolerance: 0 }),
    '貸借も補助明細も一致しています。');

  assert.equal(
    checkSummary({ summary: '貸借も補助明細も一致しています。', tolerance: 1 }),
    '貸借も補助明細も一致しています。 (許容差 1 円)');

  assert.equal(checkSummary(null), '');
});

/*============================================================
 * 補助明細の種類
 *==========================================================*/

test('補助明細の名前が、すべて付いている', () => {
  for (const s of [Codes.OpeningAccount, Codes.OpeningAr, Codes.OpeningAp,
    Codes.OpeningStock, Codes.OpeningNote, Codes.OpeningProject, Codes.OpeningLot]) {
    assert.notEqual(Codes.OpeningSectionName(s), s, `${s} の名前がありません`);
  }
});

test('タブのキーと、補助明細の種類が揃っている', () => {
  // 画面のタブと検算の単位が食い違うと、どの表を直せばよいか分からなくなる
  const sections = [Codes.OpeningAccount, Codes.OpeningAr, Codes.OpeningAp,
    Codes.OpeningStock, Codes.OpeningNote, Codes.OpeningProject, Codes.OpeningLot];

  assert.deepEqual(OPENING_TABS.map((t) => t.key), sections);
  for (const t of OPENING_TABS) {
    assert.equal(t.label, Codes.OpeningSectionName(t.key));
  }
});

/*============================================================
 * 2 つの版で食い違っていないか
 *==========================================================*/

function readCsharp(relative) {
  const p = path.resolve(here, '..', '..', 'expense-accounting-system', relative);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
}

test('導入残高のスキーマが、2 つの版で同じ', (t) => {
  const web = fs.readFileSync(path.resolve(here, '..', 'db', '11_opening_schema.sql'), 'utf8');
  const cs = readCsharp('db/11_opening_schema.sql');
  if (cs === null) return t.skip('C# 版が見つからないためスキップします。');

  return assert.equal(web.replace(/\r\n/g, '\n'), cs.replace(/\r\n/g, '\n'),
    '11_opening_schema.sql が 2 つの版で食い違っています');
});

test('確定できる導入残高は、年度ごとに 1 本だけにしてある', () => {
  // 同じ年度で 2 本確定できると、どちらが期首残高か決まらない
  const sql = fs.readFileSync(path.resolve(here, '..', 'db', '11_opening_schema.sql'), 'utf8');

  assert.ok(sql.includes('UQ_opb_fixed_year'));
  assert.match(sql, /CREATE UNIQUE INDEX UQ_opb_fixed_year[\s\S]*?WHERE Status = N'FIXED'/);
});

test('補助明細は、親を消すと一緒に消える', () => {
  // 作りかけの導入残高を消したいのに、明細が残って消せないということが起きないようにする
  const sql = fs.readFileSync(path.resolve(here, '..', 'db', '11_opening_schema.sql'), 'utf8');
  const refs = sql.match(/REFERENCES dbo\.t_opening_batch\(OpeningId\)[^,\n]*/g) ?? [];

  assert.equal(refs.length, 7, '導入残高を参照する明細の数が想定と違います');
  for (const r of refs) {
    assert.ok(r.includes('ON DELETE CASCADE'), `CASCADE が付いていません : ${r}`);
  }
});

test('新しい表が、機能との対応表に載っている', async () => {
  const { findTable } = await import('../server/src/lib/table-catalog.js');

  for (const table of ['t_opening_batch', 't_opening_account', 't_opening_ar', 't_opening_ap',
    't_opening_stock', 't_opening_note', 't_opening_project', 't_opening_lot']) {
    assert.ok(findTable(table), `${table} が対応表にありません`);
  }
});
