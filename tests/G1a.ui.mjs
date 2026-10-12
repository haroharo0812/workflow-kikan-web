/**
 * G1a (経費・申請・承認) の画面の確認。実物の Chrome で開いて撮る (tmp/ui-shots-<名前>/)。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_G1a
 *   node tests/G1a.ui.mjs ExpenseAccountingDb_WebTest_G1a 5311
 *
 * 1. 経費・稟議・承認待ちの画面を通常と狭い窓 (1180×720・890×610) で開き、エラーと重なりが無いことを確かめる。
 * 2. 「保存して提出」で提出だけが失敗したあと、もう一度押すと同じ下書きが提出される (重複や
 *    「他の利用者が更新しました」にならない) ことを確かめる。提出の失敗は、提出の API の応答を差し替えて起こす。
 */
import assert from 'node:assert/strict';
import { startApp, SIZES, overlaps } from './ui/harness.mjs';
import { Db, closeAllPools } from '../server/src/db/database.js';
import { AuditService } from '../server/src/services/audit.js';
import { MasterService } from '../server/src/services/master.js';
import { GeneralRequestService } from '../server/src/services/general-request.js';
import { ExpenseService } from '../server/src/services/expense.js';

const [name = 'ExpenseAccountingDb_WebTest_G1a', port = '5311'] = process.argv.slice(2);
if (!/_WebTest_/.test(name)) throw new Error('複製 DB の名前を指定してください');

const db = new Db('.\\SQLEXPRESS', name);
const audit = new AuditService(db);
const master = new MasterService(db, audit);
const general = new GeneralRequestService(db, audit, master);
const expense = new ExpenseService(db, audit, master);
const yamada = (await master.listUsers(false)).find((u) => u.loginId === 'yamada');
const today = new Date().toISOString().slice(0, 10);
const later = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10).replace(/-/g, '/');

const title = `G1a web 提出失敗 ${Date.now()}`;
const gid = await general.save(yamada, {
  requestId: 0, requestTypeCode: 'RINGI', applicantUserId: yamada.userId, deptCode: yamada.deptCode,
  requestDate: today, title, amount: 30000, body: 'テスト用', remarks: null,
  values: { 1: '業務効率化のため', 2: later }, isEditable: true, rowVer: null,
});
const eid = await expense.save(yamada, {
  requestId: 0, applicantUserId: yamada.userId, deptCode: yamada.deptCode, requestDate: today,
  title: 'G1a web 画面確認', paymentMethod: 'REIMBURSE', advanceAmount: 0, isEditable: true, rowVer: null,
  lines: [{ lineNo: 1, expenseDate: today, categoryCode: 'E220', accountCode: '6250', deptCode: yamada.deptCode,
    description: 'テスト用 消耗品', amount: 3300, taxCode: 'T10', hasReceipt: true, hasInvoiceReg: true,
    invoiceRegNo: 'T1234567890123' }],
});

const app = await startApp({ name, port: Number(port) });
const problems = [];
try {
  const page = await app.login('yamada');
  for (const [route, shot] of [
    ['/expense', '経費一覧'], [`/expense/new?id=${eid}`, '経費の編集'], ['/expense/new', '経費の新規'],
    ['/general', '稟議一覧'], [`/general/new?id=${gid}`, '稟議の編集'], ['/approval', '承認待ち'],
  ]) {
    for (const [sizeName, size] of Object.entries(SIZES)) {
      let errors;
      try {
        errors = await app.visit(page, route, `G1a_${shot}_${sizeName}`, size);
      } catch (e) {
        problems.push(`${shot} ${sizeName}: ${e.message}`);
        continue;
      }
      console.log(`開いた: ${shot} ${sizeName}`);
      problems.push(...errors.map((e) => `${shot} ${sizeName}: ${e}`));
      if (sizeName !== 'minimum') problems.push(...(await overlaps(page)).map((e) => `${shot} ${sizeName}: ${e}`));
    }
  }

  /*--- 提出だけが失敗したあと、もう一度押す ---*/
  await app.visit(page, `/general/new?id=${gid}`, 'G1a_稟議_提出前', SIZES.narrow);
  await page.setRequestInterception(true);
  let failOnce = true;
  let failOnceExpense = false;
  page.on('request', (r) => {
    if (failOnceExpense && r.method() === 'POST' && r.url().endsWith(`/api/expense/${eid}/submit`)) {
      failOnceExpense = false;
      r.respond({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'テスト用: 提出に失敗しました。', error: 'テスト用: 提出に失敗しました。' }) });
    } else if (failOnce && r.method() === 'POST' && r.url().endsWith(`/api/general/${gid}/submit`)) {
      failOnce = false;
      r.respond({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'テスト用: 提出に失敗しました。', error: 'テスト用: 提出に失敗しました。' }) });
    } else r.continue();
  });
  const clickSubmit = async () => {
    const [btn] = await page.$$('xpath/.//button[contains(., "保存して提出")]');
    await btn.click();
    await new Promise((r) => setTimeout(r, 2500));
  };
  await clickSubmit();
  await app.snapshot(page, 'G1a_稟議_提出失敗');
  await clickSubmit();   // 修正前は「他の利用者がこの申請を更新しました」で止まっていた
  const after = await app.snapshot(page, 'G1a_稟議_再提出');
  problems.push(...after.map((e) => `再提出: ${e}`));

  // 経費申請も同じ
  failOnceExpense = true;
  await app.visit(page, `/expense/new?id=${eid}`, 'G1a_経費_提出前', SIZES.narrow);
  await clickSubmit();
  await app.snapshot(page, 'G1a_経費_提出失敗');
  await clickSubmit();
  problems.push(...(await app.snapshot(page, 'G1a_経費_再提出')).map((e) => `経費 再提出: ${e}`));
  const er = await expense.get(eid);
  assert.equal(er.status, 'PENDING', `経費: 再提出で承認待ちになっていない (状態 ${er.status})`);

  const r = await general.get(gid);
  assert.equal(r.status, 'PENDING', `再提出で承認待ちになっていない (状態 ${r.status})`);
  const count = Number(await db.scalar('SELECT COUNT(*) FROM dbo.t_general_request WHERE Title = @T;', { T: title }));
  assert.equal(count, 1, '同じ件名の申請が重複している');
} finally {
  await app.close();
  await closeAllPools();
}

if (problems.length) {
  console.log('問題:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('G1a の画面: 問題なし');
