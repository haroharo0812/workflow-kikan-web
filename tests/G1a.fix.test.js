/**
 * G1a (経費・申請・承認) で直した不具合の確認。複製 DB に書き込む。
 *
 *   set WEB_TESTDB=ExpenseAccountingDb_WebTest_G1a
 *   node --test tests/G1a.fix.test.js
 *
 * 環境変数が無いとき (npm test) は何もしない。本番の ExpenseAccountingDb には書き込まない。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Db, closeAllPools } from '../server/src/db/database.js';
import { AuditService } from '../server/src/services/audit.js';
import { MasterService } from '../server/src/services/master.js';
import { ExpenseService } from '../server/src/services/expense.js';
import { GeneralRequestService } from '../server/src/services/general-request.js';

const NAME = process.env.WEB_TESTDB;
const skip = !NAME || !/_WebTest_/.test(NAME) ? '複製 DB (WEB_TESTDB) を指定したときだけ動かす' : false;

let db, master, expense, general;
if (!skip) {
  db = new Db('.\\SQLEXPRESS', NAME);
  const audit = new AuditService(db);
  master = new MasterService(db, audit);
  expense = new ExpenseService(db, audit, master);
  general = new GeneralRequestService(db, audit, master);
}

test.after(async () => { if (!skip) await closeAllPools(); });

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

async function user(loginId) {
  return (await master.listUsers(false)).find((u) => u.loginId.toLowerCase() === loginId);
}

/** 画面 (ExpenseEditView) が送るのと同じ形の経費申請。 */
function expenseDraft(u, title, lines = 1) {
  return {
    requestId: 0, requestNo: '', applicantUserId: u.userId, deptCode: u.deptCode,
    requestDate: today(), title, paymentMethod: 'REIMBURSE', advanceAmount: 0, partnerCode: null,
    remarks: null, status: 'DRAFT', statusName: '下書き', isEditable: true, rowVer: null,
    totalAmount: 0, totalTax: 0, totalNet: 0,
    lines: Array.from({ length: lines }, (_, i) => ({
      lineNo: i + 1, expenseDate: daysAgo(3), categoryCode: 'E220', accountCode: '6250', deptCode: u.deptCode,
      partnerCode: null, description: 'テスト用 消耗品', attendees: null, amount: 2200, taxCode: 'T10',
      taxAmount: 0, netAmount: 0, deductibleTax: 0, nonDeductibleTax: 0,
      hasReceipt: true, hasInvoiceReg: true, invoiceRegNo: 'T1234567890123', receiptFileName: null,
    })),
  };
}

function ringiDraft(u, title) {
  return {
    requestId: 0, requestNo: '', requestTypeCode: 'RINGI', applicantUserId: u.userId, deptCode: u.deptCode,
    requestDate: today(), title, amount: 10000, body: 'テスト用', remarks: null,
    values: { 1: '業務効率化のため', 2: daysAgo(-10).replace(/-/g, '/') },
    status: 'DRAFT', statusName: '下書き', isEditable: true, rowVer: null,
  };
}

async function evidenceCount(sourceType, id) {
  return Number(await db.scalar('SELECT COUNT(*) FROM dbo.t_evidence WHERE SourceType = @T AND SourceId = @Id;',
    { T: sourceType, Id: id }));
}

/** WinForms 版・ASP.NET 版が登録するのと同じ形で証憑を 1 件入れる (ブラウザ版には証憑の登録画面が無い)。 */
async function addEvidence(sourceType, id, u, locked = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g1a_web_'));
  const file = path.join(dir, 'a.pdf');
  fs.writeFileSync(file, 'a');
  await db.execute(`
INSERT INTO dbo.t_evidence (SourceType, SourceId, [LineNo], FileName, FilePath, FolderPath, FileSize, Sha256,
  StorageMode, IsFolderLocked, Remarks, RegisteredByUserId)
VALUES (@T, @Id, NULL, N'a.pdf', @Path, @Folder, 1, REPLICATE('A', 64), N'LINK', @Locked, NULL, @User);`,
  { T: sourceType, Id: id, Path: file, Folder: dir, Locked: locked ? 1 : 0, User: u.userId });
  return file;
}

test('経費申請 : 下書きを削除すると証憑の登録も消える (ファイルは残す)', { skip }, async () => {
  const yamada = await user('yamada');
  const id = await expense.save(yamada, expenseDraft(yamada, 'G1a web 削除 証憑'));
  const file = await addEvidence('EXPENSE_REQUEST', id, yamada);
  assert.equal(await evidenceCount('EXPENSE_REQUEST', id), 1);

  await expense.delete(yamada, id);
  assert.equal(await expense.get(id), null);
  assert.equal(await evidenceCount('EXPENSE_REQUEST', id), 0);   // 修正前は 1 件残っていた
  assert.ok(fs.existsSync(file));
});

test('経費申請 : ロックした証憑があれば下書きを削除しない', { skip }, async () => {
  const yamada = await user('yamada');
  const id = await expense.save(yamada, expenseDraft(yamada, 'G1a web 削除 ロック'));
  await addEvidence('EXPENSE_REQUEST', id, yamada, true);

  await assert.rejects(() => expense.delete(yamada, id),
    { message: 'フォルダをロックした証憑があるため削除できません。先にロックを解除してください。' });
  assert.ok(await expense.get(id));
  await db.execute('DELETE FROM dbo.t_evidence WHERE SourceType = N\'EXPENSE_REQUEST\' AND SourceId = @Id;', { Id: id });
});

test('稟議 : 下書きを削除すると証憑の登録も消える', { skip }, async () => {
  const yamada = await user('yamada');
  const id = await general.save(yamada, ringiDraft(yamada, 'G1a web 稟議 削除 証憑'));
  await addEvidence('GENERAL_REQUEST', id, yamada);
  await general.delete(yamada, id);
  assert.equal(await evidenceCount('GENERAL_REQUEST', id), 0);
});

test('申請に失敗したあと、画面に戻した番号と RowVer で保存し直すと同じ下書きが更新される', { skip }, async () => {
  // 画面の流れ : 保存 (POST) → 申請 (submit) が失敗 → 直して保存し直す。
  // 修正後の画面は、保存の応答 (get の結果) から requestId と rowVer を受け取って次の保存に使う。
  const yamada = await user('yamada');
  const draft = expenseDraft(yamada, 'G1a web 申請失敗', 0);   // 明細なし → 申請は失敗する
  const id = await expense.save(yamada, draft);
  const saved = await expense.get(id);
  await assert.rejects(() => expense.submit(yamada, id), /入力内容にエラーがあります/);

  const before = Number(await db.scalar('SELECT COUNT(*) FROM dbo.t_expense_request WHERE Title = @T;', { T: draft.title }));
  const retry = { ...expenseDraft(yamada, draft.title), requestId: saved.requestId, requestNo: saved.requestNo, rowVer: saved.rowVer };
  const id2 = await expense.save(yamada, retry);
  assert.equal(id2, id);
  const after = Number(await db.scalar('SELECT COUNT(*) FROM dbo.t_expense_request WHERE Title = @T;', { T: draft.title }));
  assert.equal(after, before);   // 修正前の画面は requestId 0 のまま送るため、ここで 1 件増えていた

  await expense.submit(yamada, id);
  assert.equal((await expense.get(id)).status, 'PENDING');
});

test('稟議 : 保存の応答の RowVer で保存し直せる', { skip }, async () => {
  const yamada = await user('yamada');
  const id = await general.save(yamada, ringiDraft(yamada, 'G1a web 稟議 再保存'));
  const saved = await general.get(id);
  const id2 = await general.save(yamada, { ...ringiDraft(yamada, '2 回目'), requestId: id, requestNo: saved.requestNo, rowVer: saved.rowVer });
  assert.equal(id2, id);
  assert.equal((await general.get(id)).title, '2 回目');

  // 古い RowVer のままなら止まる (他の利用者の更新を上書きしない)
  await assert.rejects(() => general.save(yamada, { ...ringiDraft(yamada, '3 回目'), requestId: id, rowVer: saved.rowVer }),
    { message: '他の利用者がこの申請を更新しました。画面を再表示してからやり直してください。' });
});
