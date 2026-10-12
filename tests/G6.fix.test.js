/**
 * G6 (工事) で直した不具合と、C# 版・Java 版で直した不具合がブラウザ版に無いことの確認。
 * 複製 DB (既定 ExpenseAccountingDb_WebTest_G6) に向けてサービスを直接呼ぶ。本番 (ExpenseAccountingDb) には書き込まない。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_G6
 *   node --test tests/G6.fix.test.js
 */

import test, { after } from 'node:test';
import assert from 'node:assert/strict';

import { Db, closeAllPools } from '../server/src/db/database.js';
import { AuditService } from '../server/src/services/audit.js';
import { MasterService } from '../server/src/services/master.js';
import { AllocationService } from '../server/src/services/allocation.js';
import { EstimateService } from '../server/src/services/estimate.js';
import { ProjectService } from '../server/src/services/project.js';
import { ProjectBudgetService } from '../server/src/services/project-budget.js';
import * as Codes from '../server/src/lib/codes.js';

const NAME = process.env.KIKAN_WEB_TESTDB || 'ExpenseAccountingDb_WebTest_G6';
if (NAME === 'ExpenseAccountingDb') throw new Error('本番の DB では動かさない。');

// 複製 DB が無いとき (npm test をそのまま流したとき) は飛ばす
const masterDb = new Db('.\\SQLEXPRESS', 'master');
const exists = (await masterDb.scalar('SELECT DB_ID(@N) AS id;', { N: NAME }).catch(() => null)) != null;
const skip = exists ? false : `複製 DB ${NAME} が無いため飛ばします (node tests/support/testdb.mjs create ${NAME})。`;

const db = new Db('.\\SQLEXPRESS', NAME);
const audit = new AuditService(db);
const master = new MasterService(db, audit);
const allocation = new AllocationService(db, audit, master);
const estimates = new EstimateService(db, audit, master);
const projects = new ProjectService(db, audit, master);
const budgets = new ProjectBudgetService(db, audit, master);

const admin = async () => (await master.listUsers(false)).find((u) => u.loginId === 'admin');

after(async () => { await closeAllPools(); });

test('取り消した月に同じ基準で配賦し直せる', { skip }, async () => {
  const actor = await admin();

  // 既に計上済みなら取り消してから始める
  for (const h of (await allocation.listHistory('202609')).filter((x) => x.ruleCode === 'ALLOC_EQUAL' && x.status === Codes.AllocPosted)) {
    await allocation.cancel(actor, h.allocationId, 'テストの準備');
  }

  const first = await allocation.execute(actor, await allocation.calculate('ALLOC_EQUAL', '202609'), '2026-09-30', true);
  await allocation.cancel(actor, first.allocationId, 'テスト');

  // 直す前は UQ_t_allocation (RuleCode, PeriodYm) の一意制約違反で SQL エラーになっていた
  const redo = await allocation.calculate('ALLOC_EQUAL', '202609');
  const second = await allocation.execute(actor, redo, '2026-09-30', true);

  const history = (await allocation.listHistory('202609')).filter((x) => x.ruleCode === 'ALLOC_EQUAL');
  assert.equal(history.length, 1);
  assert.equal(history[0].allocationId, second.allocationId);
  assert.equal(history[0].status, Codes.AllocPosted);

  const lines = await allocation.listLines(second.allocationId);
  assert.equal(lines.length, redo.lines.length);
  assert.equal(lines.reduce((s, l) => s + Number(l.amount), 0), redo.sourceAmount);

  // 再実行したものを二重に配賦することはできない
  await assert.rejects(
    async () => allocation.execute(actor, await allocation.calculate('ALLOC_EQUAL', '202609'), '2026-09-30', true),
    (e) => e.name === 'BusinessError');
});

test('積算の明細は複合単価・単価・積算科目のコードを保存する (ブラウザ版には不具合が無いことの確認)', { skip }, async () => {
  const actor = await admin();
  const c = (await estimates.listComposites(true))[0];
  const price = (await estimates.listUnitPrices())[0];
  const item = (await estimates.listCostItems())[0];

  const saved = await estimates.save(actor, {
    estimateId: 0, estimateNo: '', projectId: null, partnerCode: null, deptCode: actor.deptCode,
    title: 'G6 コード保存テスト', constTypeCode: null, siteAddress: null,
    estimateDate: new Date().toISOString().slice(0, 10), status: Codes.EstDraft,
    commonTempRate: 0, siteMgmtRate: 0, generalAdminRate: 0, quotedAmount: 0, taxCode: 'T10', remarks: null,
    lines: [
      { ...estimates.expandComposite(c, 2), lineNo: 1 },
      {
        lineNo: 2, itemLevel: 3, costItemCode: item.costItemCode, compositeCode: null, priceCode: price.priceCode,
        itemName: price.priceName, spec: price.spec, costType: price.costType, unitName: price.unitName,
        quantity: 1, unitPrice: price.price, amount: 0, remarks: null,
      },
    ],
  });

  // 保存し直しても残る
  const again = await estimates.save(actor, { ...saved, title: saved.title + ' (保存し直し)' });
  assert.equal(again.lines[0].compositeCode, c.compositeCode);
  assert.equal(again.lines[1].priceCode, price.priceCode);
  assert.equal(again.lines[1].costItemCode, item.costItemCode);
});

test('既存の工事を開いて JV の構成員を直して保存できる (画面から戻る rowVer を中身で比べる)', { skip }, async () => {
  const actor = await admin();
  const p = await projects.get((await projects.getByCode('K2026-004')).projectId);
  assert.ok(p.jvMembers.length > 0);

  // 画面とは JSON でやり取りするので、rowVer は { type: 'Buffer', data: [...] } の形で戻ってくる
  const fromScreen = JSON.parse(JSON.stringify(p));
  fromScreen.jvMembers[0].remarks = '画面で入力';
  // 直す前は Buffer と JSON の値を !== で比べていたため、必ず「他の利用者が更新しました」で保存できなかった
  const saved = await projects.save(actor, fromScreen, false);
  assert.equal(saved.jvMembers.length, p.jvMembers.length);
  assert.ok(saved.jvMembers.some((m) => m.remarks === '画面で入力'));

  // 本当に他で更新されていたら止める (古い rowVer のまま保存し直す)
  await assert.rejects(() => projects.save(actor, fromScreen, false), (e) => {
    assert.equal(e.message, '他の利用者がこの工事を更新しました。画面を再表示してからやり直してください。');
    return true;
  });
});

test('作成中の実行予算を開いて直して保存できる (画面から戻る rowVer を中身で比べる)', { skip }, async () => {
  const actor = await admin();
  const projectId = (await projects.getByCode('K2026-002')).projectId;
  const draft = await budgets.createNextVersion(projectId);
  const created = await budgets.saveBudget(actor, draft);
  const createdId = typeof created === 'object' ? created.budgetId : created;
  const loaded = await budgets.getBudget(createdId);

  const fromScreen = JSON.parse(JSON.stringify(loaded));
  fromScreen.title = '画面で直した版';
  await budgets.saveBudget(actor, fromScreen);
  assert.equal((await budgets.getBudget(createdId)).title, '画面で直した版');
});
