/**
 * G5b (生産計画・所要量・外注・設備負荷・製造小売) で直した不具合の確認。複製 DB に書き込む。
 *
 *   set WEB_TESTDB=ExpenseAccountingDb_WebTest_G5b
 *   node --test tests/G5b.fix.test.js
 *
 * 環境変数が無いとき (npm test) は、DB を使わない確認 (丸め) だけを動かす。本番の ExpenseAccountingDb には書き込まない。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { Db, closeAllPools } from '../server/src/db/database.js';
import { AuditService } from '../server/src/services/audit.js';
import { MasterService } from '../server/src/services/master.js';
import { ProductService } from '../server/src/services/product.js';
import { InventoryService } from '../server/src/services/inventory.js';
import { ProductionService } from '../server/src/services/production.js';
import { SpaService, ratioRound } from '../server/src/services/spa.js';
import { BusinessError } from '../server/src/lib/errors.js';

const NAME = process.env.WEB_TESTDB;
const skip = !NAME || !/_WebTest_/.test(NAME) ? '複製 DB (WEB_TESTDB) を指定したときだけ動かす' : false;

let db, master, production, spa;
if (!skip) {
  db = new Db('.\\SQLEXPRESS', NAME);
  const audit = new AuditService(db);
  master = new MasterService(db, audit);
  const product = new ProductService(db, audit, master);
  const inventory = new InventoryService(db, audit);
  production = new ProductionService(db, audit, master, product, inventory);
  spa = new SpaService(db, audit);
}

test.after(async () => { if (!skip) await closeAllPools(); });

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

async function admin() {
  return (await master.listUsers(false)).find((u) => u.loginId.toLowerCase() === 'admin');
}

/*============================================================
 * 率の丸め (C# の Math.Round と同じ偶数丸め)
 *==========================================================*/

test('率はちょうど半分のとき C# と同じく偶数へ丸める', () => {
  assert.equal(ratioRound(49, 400), 12.2);    // 12.25 → 12.2 (以前は 12.3)
  assert.equal(ratioRound(51, 400), 12.8);    // 12.75 → 12.8
  assert.equal(ratioRound(1, 80), 1.2);       // 1.25 → 1.2
  assert.equal(ratioRound(3, 80), 3.8);       // 3.75 → 3.8
  assert.equal(ratioRound(-49, 400), -12.2);  // 負の値も偶数へ
  assert.equal(ratioRound(1, 3), 33.3);
  assert.equal(ratioRound(2, 3), 66.7);
  assert.equal(ratioRound(5, 0), 0);          // 0 で割らない
  // 作業区の能力 (時間 × 並列 × 稼働率 ÷ 100、小数 2 桁)
  assert.equal(ratioRound(8 * 2 * 85, 100, 2, false), 13.6);
  assert.equal(ratioRound(0.125, 1, 2, false), 0.12);   // 0.125 → 0.12
  assert.equal(ratioRound(0.135, 1, 2, false), 0.14);   // 0.135 → 0.14
});

/*============================================================
 * 確定した生産計画・発注済みの外注加工は書き換えられない
 *==========================================================*/

test('確定した生産計画は、状態を付けずに送っても書き換えられない', { skip }, async () => {
  const u = await admin();
  const due = addDays(20);
  const plan = await production.savePlan(u, {
    planId: 0, planNo: '', title: 'G5b 修正確認', deptCode: u.deptCode,
    planFrom: today(), planTo: addDays(60), bucket: 'WEEK', status: 'DRAFT', remarks: null,
    lines: [{ productCode: 'C1010', dueDate: due, planQty: 3, demandType: 'ORDER', releasedQty: 0 }],
  });

  // 新しく作った計画の監査ログに、採番した番号が残る (以前は空だった)
  const detail = await db.scalar(`
SELECT TOP 1 Detail FROM dbo.t_audit_log WHERE EventType = N'PLAN_SAVED' AND TargetId = @Id ORDER BY LogId DESC;`,
  { Id: String(plan.planId) });
  assert.ok(String(detail).startsWith(plan.planNo), detail);

  await production.fixPlan(u, plan.planId);

  // 画面・API の既定 (状態が無ければ DRAFT) のまま送ってくる場合を再現する
  await assert.rejects(
    production.savePlan(u, {
      planId: plan.planId, planNo: '', title: '書き換え', deptCode: u.deptCode,
      planFrom: today(), planTo: addDays(60), bucket: 'WEEK', status: 'DRAFT', remarks: null,
      lines: [{ productCode: 'C1010', dueDate: due, planQty: 999, demandType: 'ORDER', releasedQty: 0 }],
    }),
    (e) => e instanceof BusinessError && /確定した計画は変更できません/.test(e.message));

  const after = await production.getPlan(plan.planId);
  assert.equal(after.title, 'G5b 修正確認');
  assert.equal(after.lines[0].planQty, 3);
});

test('発注済みの外注加工は、状態を付けずに送っても書き換えられない', { skip }, async () => {
  const u = await admin();
  const s = await production.saveSubcontract(u, {
    subcontractId: 0, subcontractNo: '', partnerCode: 'P0010', partnerName: '株式会社ミライ商事',
    deptCode: u.deptCode, productCode: 'C1010', orderQty: 80, orderDate: today(), dueDate: addDays(10),
    supplyType: 'NONE', processingFee: 1000, status: 'DRAFT', lines: [],
  });

  // 監査ログに番号と委託先の名前が残る (以前は空の番号と委託先のコードだった)
  const detail = await db.scalar(`
SELECT TOP 1 Detail FROM dbo.t_audit_log WHERE EventType = N'SUBCONTRACT_SAVED' AND TargetId = @Id ORDER BY LogId DESC;`,
  { Id: String(s.subcontractId) });
  assert.ok(String(detail).startsWith(`${s.subcontractNo} 株式会社ミライ商事`), detail);

  await production.placeSubcontract(u, s.subcontractId);

  await assert.rejects(
    production.saveSubcontract(u, {
      subcontractId: s.subcontractId, partnerCode: 'P0010', deptCode: u.deptCode, productCode: 'C1010',
      orderQty: 999, orderDate: today(), supplyType: 'NONE', processingFee: 0, status: 'DRAFT', lines: [],
    }),
    (e) => e instanceof BusinessError && /発注済みの外注加工は変更できません/.test(e.message));
  assert.equal((await production.getSubcontract(s.subcontractId)).orderQty, 80);

  // 受入: 良品率は偶数丸め (1 ÷ 80 = 1.25% → 1.2%)、メモの日付は C# と同じ「MM/dd」
  const r = await production.receiveSubcontract(u, s.subcontractId, today(), 1, 0, '一部受入');
  assert.equal(r.goodRate, 1.2);
  assert.ok(r.remarks.includes(`[受入 ${today().slice(5).replace('-', '/')}] 一部受入`), r.remarks);
});

/*============================================================
 * 消化率の丸め
 *==========================================================*/

test('消化率は C# と同じく偶数へ丸める (1 ÷ 80 = 1.25% → 1.2%)', { skip }, async () => {
  const u = await admin();
  const code = `G5BW${Date.now() % 100000}`;
  await spa.saveStore(u, { storeCode: code, storeName: 'G5b 丸め確認店', storeType: 'DIRECT', isActive: true }, true);

  await spa.shipToStore(u, code, 'A2010', 80, today());
  await spa.registerSale(u, code, 'A2010', 1, 16500, today());

  const k = (await spa.listStoreStock(code, 'A2010'))[0];
  assert.equal(k.sellThroughRate, 1.2);

  const from = `${today().slice(0, 7)}-01`;
  const r = await spa.sellThrough(from, today(), code);
  const row = r.byStore.find((x) => x.key === code);
  assert.equal(row.receivedQty, 80);
  assert.equal(row.soldQty, 1);
  assert.equal(row.sellThroughRate, 1.2);
});
