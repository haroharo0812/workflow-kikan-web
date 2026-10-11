/**
 * G4 (EDI 連携・EB データ取込) で直した不具合の確認。複製 DB (既定 ExpenseAccountingDb_WebTest_G4) に向けて
 * サービスを直接呼ぶ。本番 (ExpenseAccountingDb) には書き込まない。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_G4
 *   node --test tests/G4.fix.test.js
 */

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Db, closeAllPools } from '../server/src/db/database.js';
import { AuditService } from '../server/src/services/audit.js';
import { MasterService } from '../server/src/services/master.js';
import { QuotationService } from '../server/src/services/quotation.js';
import { PurchaseOrderService } from '../server/src/services/purchase-order.js';
import { InvoiceService } from '../server/src/services/invoice.js';
import { ReceiptService } from '../server/src/services/receipt.js';
import { EdiService } from '../server/src/services/edi.js';
import { EbImportService } from '../server/src/services/eb-import.js';

const NAME = process.env.KIKAN_WEB_TESTDB || 'ExpenseAccountingDb_WebTest_G4';
if (NAME === 'ExpenseAccountingDb') throw new Error('本番の DB では動かさない。');

const db = new Db('.\\SQLEXPRESS', NAME);

// 複製 DB が無いとき (npm test をそのまま流したとき) は飛ばす
const exists = (await db.scalar('SELECT 1 AS ok;').catch(() => null)) != null;
const skip = exists ? false : `複製 DB ${NAME} が無いため飛ばします (node tests/support/testdb.mjs create ${NAME})。`;
const audit = new AuditService(db);
const master = new MasterService(db, audit);
const invoice = new InvoiceService(db, audit, master);
const receipt = new ReceiptService(db, audit, master, invoice);
const eb = new EbImportService(db, audit, master, invoice, receipt);

const admin = async () => (await master.listUsers(false)).find((u) => u.loginId === 'admin');

after(async () => { await closeAllPools(); });

/** CSV_STD 形式のファイルの中身 (ASCII だけで書くので Shift_JIS でも UTF-8 でも同じバイト列)。 */
async function csv(...data) {
  const format = await eb.getFormat('CSV_STD');
  const lines = [];
  if (format.hasHeaderLine) lines.push('date,inout,amount,payer,remarks');
  // 同じ中身のファイルは二重に取り込めないので、流すたびに摘要を変える
  const stamp = String(Date.now() % 1e8);
  lines.push(...data.map((l) => l + stamp));
  return { format, buffer: Buffer.from(lines.join('\r\n') + '\r\n', 'latin1') };
}

test('EB : 勘定日を読めない行は取り込まず、理由を残す', { skip }, async () => {
  const actor = await admin();
  const { format, buffer } = await csv(
    '2026/10/01,1,1000,GENKI SHOJI,FURIKOMI',
    'NODATE,1,2000,GENKI SHOJI,FURIKOMI');

  // 直す前は読めなかった文字がそのまま勘定日 (DATE 列) に入り、取込全体が SQL のエラーで止まっていた
  const result = await eb.import(actor, { buffer, fileName: 'g4fix_baddate.csv', formatCode: 'CSV_STD' });

  assert.equal(result.depositCount, 1);
  assert.equal(result.skippedCount, 1);
  const lineNo = format.hasHeaderLine ? 3 : 2;
  assert.ok(result.warnings.includes(`${lineNo} 行目 : 勘定日を読めないため取り込みません。`), result.warnings.join(' / '));

  const lines = await eb.listLines(result.importId);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].valueDate, '2026-10-01');
});

test('EB : 入金先の口座科目が空なら入金を作らずに知らせる (ブラウザ版は元から正しい)', { skip }, async () => {
  const actor = await admin();
  const { buffer } = await csv('2026/10/02,1,3333,TEST KAISHA,FURIKOMI');
  const result = await eb.import(actor, { buffer, fileName: 'g4fix_noacc.csv', formatCode: 'CSV_STD' });
  const [line] = await eb.listLines(result.importId);
  await eb.confirm(actor, line.lineId, 'P0040', false);

  const saved = await db.scalar("SELECT ConfigValue FROM dbo.m_system_config WHERE ConfigKey = N'ACC_BANK';");
  await db.execute("UPDATE dbo.m_eb_format SET DepositAccountCode = NULL WHERE FormatCode = N'CSV_STD';");
  await db.execute("DELETE FROM dbo.m_system_config WHERE ConfigKey = N'ACC_BANK';");
  try {
    await assert.rejects(() => eb.createReceipt(actor, line.lineId), (e) => {
      assert.equal(e.name, 'BusinessError');
      assert.equal(e.message, '入金先の口座科目が決まっていません。設定 ACC_BANK を確認してください。');
      return true;
    });
  } finally {
    if (saved !== null && saved !== undefined) {
      await db.execute("INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue) VALUES (N'ACC_BANK', @V);", { V: String(saved) });
    }
  }
});

test('EDI : 実行者が見つからなければ失敗として記録し、実行中のまま残さない', { skip }, async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'g4fix-edi-'));

  // 複製の本体にだけいる利用者を実行者にする。利用者を引く側 (MasterService) は子会社の複製に向けるので、
  // その利用者は「見つからない」 (外部キーがあるため、本体から利用者を消すことはできない)
  const userId = Number(await db.scalar(`
INSERT INTO dbo.m_user (LoginId, UserName, PasswordHash, PasswordSalt, RoleCode, DeptCode)
OUTPUT INSERTED.UserId
VALUES (@L, N'G4 確認用', 0x00, 0x00, N'ACCOUNTING', N'D100');`, { L: `g4web${Date.now() % 1e9}` }));

  const otherDb = new Db('.\\SQLEXPRESS', `${NAME}_C002`);
  const exists = await otherDb.scalar('SELECT 1 FROM dbo.m_user WHERE UserId = @Id;', { Id: userId });
  assert.ok(exists === null || exists === undefined, '子会社の複製にも同じ番号の利用者がいる');

  await db.execute(`
UPDATE dbo.m_edi_interface SET NextRunAt = DATEADD(DAY, 1, SYSDATETIME()) WHERE InterfaceCode <> N'EDI-RC-01';
UPDATE dbo.m_edi_interface
   SET RunAsUserId = @U, SourcePath = @P, ArchivePath = @P,
       NextRunAt = DATEADD(HOUR, -1, SYSDATETIME()), RunningSince = NULL
 WHERE InterfaceCode = N'EDI-RC-01';`, { U: userId, P: empty });

  const otherMaster = new MasterService(otherDb, new AuditService(otherDb));
  const quotation = new QuotationService(db, audit, otherMaster);
  const edi = new EdiService(db, audit, otherMaster, new PurchaseOrderService(db, audit, otherMaster, quotation), { enabled: false });

  // 直す前は例外で抜け、ジョブは RUNNING のまま、連携は 30 分「実行中」で止まっていた
  const jobs = await edi.runDue();

  assert.equal(jobs.length, 1);
  const job = jobs[0];
  assert.equal(job.status, 'FAILED');
  assert.match(job.message, /実行する利用者が見つかりません。/);
  assert.equal(await db.scalar('SELECT Status FROM dbo.t_edi_job_log WHERE JobLogId = @Id;', { Id: job.jobLogId }), 'FAILED');
  const def = await db.first("SELECT RunningSince, LastStatus FROM dbo.m_edi_interface WHERE InterfaceCode = N'EDI-RC-01';");
  assert.equal(def.RunningSince, null);
  assert.equal(def.LastStatus, 'FAILED');
  // 失敗の通知も記録される (SMTP 無効なので未送信)
  assert.equal(await db.scalar('SELECT Status FROM dbo.t_edi_notification WHERE JobLogId = @Id;', { Id: job.jobLogId }), 'SKIPPED');
});
