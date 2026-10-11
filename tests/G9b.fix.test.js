/**
 * G9b の不具合修正の確認 (C# 版・Java 版と同じ不具合をブラウザ版でも直したもの)。
 *
 *   1. デモデータ切替 : m_project と t_estimate が参照し合っていると FK_es_project で止まっていた
 *   2. 建設業デモ     : m_partner に無い列 IsCustomer を読んで止まっていた
 *   3. NOCOUNT        : ODBC の接続プールに SET NOCOUNT ON が残り、後の DELETE の件数が 0 になっていた
 *   4. DB 使用状況    : 同じ秒に取った 2 つの記録を逆の順に比べることがあった
 *
 * データベースを使う確認は、複製 DB (環境変数 KIKAN_WEB_TESTDB。例 ExpenseAccountingDb_WebTest_G9b) だけで行う。
 * 本番の ExpenseAccountingDb には書き込まない (環境変数が無ければスキップ)。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_G9b
 *   set KIKAN_WEB_TESTDB=ExpenseAccountingDb_WebTest_G9b
 *   node --test tests/G9b.fix.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { planForDelete, DemoDataService } from '../server/src/services/demo-data.js';
import { CONSTRUCTION_PRESETS, findPreset } from '../server/src/lib/construction-demo.js';
import * as Codes from '../server/src/lib/codes.js';

const fk = (name, child, parent, nullable) => ({ name, child, parent, columns: [`${parent}Id`], nullable });

/*============================================================
 * 環のほどき方 (データベースを使わない)
 *==========================================================*/

test('環は NULL にできる参照を先に外してほどく', () => {
  const tables = ['m_project', 't_estimate', 't_estimate_line'];
  const plan = planForDelete(tables, [
    fk('FK_pj_estimate', 'm_project', 't_estimate', true),
    fk('FK_es_project', 't_estimate', 'm_project', true),
    fk('FK_esl_head', 't_estimate_line', 't_estimate', false),
  ]);

  assert.equal(plan.nullFirst.length, 2);
  assert.ok(plan.order.indexOf('t_estimate_line') < plan.order.indexOf('t_estimate'));
  assert.equal(plan.order.length, 3);
});

test('環で片方だけ NULL にできるなら、そちらを外して親子の順に消す', () => {
  const plan = planForDelete(['t_a', 't_b'], [fk('FK_a_b', 't_a', 't_b', true), fk('FK_b_a', 't_b', 't_a', false)]);

  assert.deepEqual(plan.nullFirst.map((f) => f.name), ['FK_a_b']);
  assert.deepEqual(plan.order, ['t_b', 't_a']);
});

test('環が無ければ何も NULL にしない', () => {
  const plan = planForDelete(['t_parent', 't_child'], [fk('FK_c_p', 't_child', 't_parent', true)]);

  assert.deepEqual(plan.nullFirst, []);
  assert.deepEqual(plan.order, ['t_child', 't_parent']);
});

/*============================================================
 * 複製 DB での確認
 *==========================================================*/

const COPY = process.env.KIKAN_WEB_TESTDB;
const skip = !COPY || COPY === 'ExpenseAccountingDb'
  ? 'KIKAN_WEB_TESTDB (複製 DB の名前) が無いためスキップします (本番では動かさない)。' : false;

async function services() {
  const { servicesFor } = await import('../server/src/services/context.js');
  return servicesFor({ databaseName: COPY, serverName: '.\\SQLEXPRESS' });
}

async function admin(s) {
  return (await s.master.listUsers(false)).find((u) => u.loginId === 'admin');
}

/** 作る件数 = 工事ごとに (工事 1 + 予算の明細) + 原価 2 件 (1・2 件目) + 出来高 1 件 (1 件目)。 */
const expectedInserted = (p) => p.projects.reduce((n, x) => n + 1 + x.budget.length, 0) + 2 + 1;
const count = (st, table) => st.counts.filter((c) => c.tableName === table).reduce((n, c) => n + c.rowCount, 0);

test('DB 使用状況 : 同じ秒に取った記録は番号の小さいほうを前として比べる', { skip }, async () => {
  const s = await services();
  const user = await admin(s);
  const a = await s.dbStat.take(user, 'G9b 同じ秒 1');
  const b = await s.dbStat.take(user, 'G9b 同じ秒 2');
  // 同じ時刻にそろえる (秒の境目をまたいでも確かめられるように)
  await s.db.execute(
    'UPDATE dbo.t_db_snapshot SET TakenAt = (SELECT TakenAt FROM dbo.t_db_snapshot WHERE SnapshotId = @A) WHERE SnapshotId = @B;',
    { A: a.snapshotId, B: b.snapshotId });

  const g = await s.dbStat.compare(b.snapshotId, a.snapshotId);
  assert.equal(g.from.snapshotId, a.snapshotId);
  assert.equal(g.to.snapshotId, b.snapshotId);

  await s.dbStat.deleteSnapshot(user, a.snapshotId);
  await s.dbStat.deleteSnapshot(user, b.snapshotId);
});

test('デモデータ : 建設業への切替とデータ無しへの切替が最後まで成功し、記録が残る', { skip, timeout: 1800000 }, async () => {
  const s = await services();
  const svc = s.demoData;
  assert.ok(svc instanceof DemoDataService);
  const user = await admin(s);

  /*--- 1. 積算と工事が参照し合っている状態から建設業 08 へ ---*/
  const before = await svc.getState();   // ここで SET NOCOUNT ON を流す (接続に残っても件数が取れること)
  const historyBefore = (await svc.listHistory()).length;
  assert.ok(before.transactionRows > 0);

  const preset = findPreset('08');
  const r = await svc.applyConstruction(user, '08', 'G9b 切替');

  assert.equal(r.deletedRows, before.transactionRows, '伝票データは全部消え、件数も数えられる');
  assert.equal(r.insertedRows, expectedInserted(preset), r.warnings.join(' / '));
  assert.deepEqual(r.warnings, ['監査ログとデータベース使用状況の記録は残しています。']);
  assert.equal(r.created.length, 4);
  assert.equal(r.mode, Codes.DemoConstruction);

  const st = await svc.getState();
  assert.equal(st.label, '建設業 (業種別) : 電気工事');
  assert.equal(count(st, 'm_project'), 3);
  assert.equal(count(st, 't_project_budget'), 3);
  assert.equal(count(st, 't_project_budget_line'), preset.projects.reduce((n, x) => n + x.budget.length, 0));
  assert.equal(count(st, 't_journal'), 2);
  assert.equal(count(st, 't_journal_line'), 4);
  assert.equal(count(st, 't_project_progress'), 1);
  assert.equal(count(st, 't_estimate'), 0);
  const h1 = await svc.listHistory();
  assert.equal(h1.length, historyBefore + 1);
  assert.equal(h1[0].actionName, '投入');
  assert.equal(h1[0].deletedRows, before.transactionRows);

  /*--- 2. 29 業種のどれにも切り替わる ---*/
  let history = h1.length;
  for (const p of CONSTRUCTION_PRESETS) {
    const x = await svc.applyConstruction(user, p.constTypeCode);
    assert.equal(x.warnings.length, 1, `${p.constTypeCode} : ${x.warnings.join(' / ')}`);
    assert.equal(x.insertedRows, expectedInserted(p), p.constTypeCode);
    const s2 = await svc.getState();
    assert.equal(s2.label, `建設業 (業種別) : ${p.constTypeName}`);
    assert.equal(count(s2, 'm_project'), 3, p.constTypeCode);
    assert.equal(count(s2, 't_journal'), 2, p.constTypeCode);
    assert.equal(count(s2, 't_project_progress'), 1, p.constTypeCode);
    history += 1;
    assert.equal((await svc.listHistory()).length, history);
  }

  /*--- 3. データ無し ---*/
  const demoRows = (await svc.getState()).transactionRows;
  const k = await svc.clear(user, ' 削除 ', 'G9b', false);
  assert.equal(k.deletedRows, demoRows);
  assert.equal(k.mode, Codes.DemoNone);
  const st3 = await svc.getState();
  assert.equal(st3.label, 'データ無し (本番開始)');
  assert.equal(st3.transactionRows, 0);
  const h3 = await svc.listHistory();
  assert.equal(h3[0].actionName, '削除');
  assert.equal(h3[0].deletedRows, demoRows);

  // データ無しからでも建設業のデモを入れられる
  const again = await svc.applyConstruction(user, '01');
  assert.equal(again.deletedRows, 0);
  assert.equal(again.insertedRows, expectedInserted(findPreset('01')));
});

test.after(async () => {
  if (skip) return;
  const { closeAllPools } = await import('../server/src/db/database.js');
  await closeAllPools();
});
