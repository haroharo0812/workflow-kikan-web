/**
 * G3 (発注・請求・入金) の不具合修正の確認。
 *
 * 検収・発行・入金確定を「仕訳を転記せずに」行ったあと取り消すと、以前は伝票の JournalId が
 * 仕訳を参照したまま仕訳を消そうとして FK 違反で止まっていた (C# 版・Java 版と同じ不具合)。
 * 取消ができ、下書きの仕訳が消えることを、複製 DB に向けたサービスで確かめる。
 * あわせて、発注の保存で roundAway が未定義のため ReferenceError になっていた不具合 (ブラウザ版のみ) も、
 * 発注を保存できることで確かめる。
 *
 *   KIKAN_WEB_TESTDB=ExpenseAccountingDb_WebTest_G3 node --test tests/G3.fix.test.js
 *
 * 環境変数が無いときは何もしない (本番の ExpenseAccountingDb には絶対に書き込まない)。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { Db, closeAllPools } from '../server/src/db/database.js';
import { today } from '../server/src/db/values.js';
import * as Codes from '../server/src/lib/codes.js';
import { AuditService } from '../server/src/services/audit.js';
import { MasterService } from '../server/src/services/master.js';
import { QuotationService } from '../server/src/services/quotation.js';
import { PurchaseOrderService } from '../server/src/services/purchase-order.js';
import { InvoiceService } from '../server/src/services/invoice.js';
import { ReceiptService } from '../server/src/services/receipt.js';

const NAME = process.env.KIKAN_WEB_TESTDB;
const skip = !NAME || !/_WebTest_/.test(NAME) ? '複製 DB (KIKAN_WEB_TESTDB) を指定したときだけ動かす' : false;

function services() {
  const db = new Db('.\\SQLEXPRESS', NAME);
  const audit = new AuditService(db);
  const master = new MasterService(db, audit);
  const quotation = new QuotationService(db, audit, master);
  const invoice = new InvoiceService(db, audit, master);
  return {
    db, master,
    order: new PurchaseOrderService(db, audit, master, quotation),
    invoice,
    receipt: new ReceiptService(db, audit, master, invoice),
  };
}

async function keiri(master) {
  return (await master.listUsers(false)).find((u) => u.loginId === 'keiri');
}

async function journalExists(db, id) {
  return (await db.scalar('SELECT 1 FROM dbo.t_journal WHERE JournalId = @Id;', { Id: id })) != null;
}

test.after(async () => { if (!skip) await closeAllPools(); });

test('下書きの検収仕訳がある発注の検収を取り消せる', { skip }, async () => {
  const s = services();
  const actor = await keiri(s.master);
  const { purchaseOrderId: id } = await s.order.save(actor, {
    partnerCode: 'P0010', deptCode: 'D800', title: 'G3 検収取消 (下書き仕訳)', orderDate: today(),
    lines: [{ itemName: '備品', quantity: 1, unitPrice: 22000, accountCode: '6250', taxCode: 'T10' }],
  });
  await s.order.placeOrder(actor, id);

  const { journalId } = await s.order.receive(actor, id, today(), null, false);
  assert.ok(await journalExists(s.db, journalId));

  await s.order.cancelReceipt(actor, id, '数量違い');

  const back = await s.order.get(id);
  assert.equal(back.status, Codes.PoOrdered);
  assert.equal(back.journalId ?? null, null);
  assert.equal(back.payableId ?? null, null);
  assert.equal(await journalExists(s.db, journalId), false);
});

test('下書きの売上仕訳がある請求の発行を取り消せる', { skip }, async () => {
  const s = services();
  const actor = await keiri(s.master);
  const { invoiceId: id } = await s.invoice.save(actor, {
    partnerCode: 'P0030', deptCode: 'D200', title: 'G3 発行取消 (下書き仕訳)',
    invoiceDate: today(), dueDate: today(),
    lines: [{ itemName: '点検', quantity: 1, unitPrice: 110000, accountCode: '4120', taxCode: 'T10S' }],
  });

  const { journalId } = await s.invoice.issue(actor, id, false);
  assert.ok(await journalExists(s.db, journalId));

  await s.invoice.cancelIssue(actor, id, '宛名誤り');

  const back = await s.invoice.get(id);
  assert.equal(back.status, Codes.InvDraft);
  assert.equal(back.journalId ?? null, null);
  assert.equal(await journalExists(s.db, journalId), false);
});

test('下書きの入金仕訳がある入金の確定を取り消せる', { skip }, async () => {
  const s = services();
  const actor = await keiri(s.master);
  const { invoiceId: invId } = await s.invoice.save(actor, {
    partnerCode: 'P0010', deptCode: 'D100', title: 'G3 確定取消 (下書き仕訳)',
    invoiceDate: today(), dueDate: today(),
    lines: [{ itemName: '保守', quantity: 1, unitPrice: 33000, accountCode: '4120', taxCode: 'T10S' }],
  });
  await s.invoice.issue(actor, invId, true);

  const { receiptId: id } = await s.receipt.save(actor, {
    partnerCode: 'P0010', receiptDate: today(), depositAccountCode: '1120', amount: 33000, feeAmount: 0,
    details: [{ invoiceId: invId, appliedAmount: 33000 }],
  });
  const { journalId } = await s.receipt.confirm(actor, id, false);
  assert.equal((await s.invoice.get(invId)).status, Codes.InvPaid);

  await s.receipt.cancelConfirm(actor, id, '取り直し');

  const back = await s.receipt.get(id);
  assert.equal(back.status, Codes.RcpDraft);
  assert.equal(back.journalId ?? null, null);
  assert.equal(await journalExists(s.db, journalId), false);
  const inv = await s.invoice.get(invId);
  assert.equal(inv.status, Codes.InvIssued);
  assert.equal(Number(inv.receivedAmount), 0);

  // 下書きに戻ったので削除できる
  await s.receipt.delete(actor, id);
  assert.equal(await s.receipt.get(id), null);
});
