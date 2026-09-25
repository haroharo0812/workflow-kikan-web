/**
 * 債務と支払。C# 版の PaymentService に対応する。
 *
 * 債務 (t_payable) は経費精算の起票や発注の検収で作られる。
 * ここでは「どれをまとめて払うか」を決め、確定すると
 * 借) 未払金 / 貸) 預金 の仕訳を作って転記し、債務を消し込む。
 */

import fs from 'node:fs';
import path from 'node:path';

import { bool, dateOnly, dateTime, int, intOrNull, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { createJournal } from './journal.js';
import { nextPaymentNo } from './numbering.js';
import { buildZengin, toShiftJisBytes } from './zengin.js';

const PAYABLE_SELECT = `
SELECT p.PayableId, p.PayableNo, p.PayeeType, p.PayeeUserId, p.PayeePartnerCode,
       CASE WHEN p.PayeeType = N'EMPLOYEE' THEN u.UserName ELSE pt.PartnerName END AS PayeeName,
       p.SourceType, p.SourceId, COALESCE(er.RequestNo, po.OrderNo) AS SourceNo,
       p.AccountCode, a.AccountName, p.DueDate, p.Amount, p.PaidAmount, p.Status,
       p.Description, p.CreatedAt,
       CASE WHEN p.PayeeType = N'EMPLOYEE' THEN u.BankCode        ELSE pt.BankCode        END AS BankCode,
       CASE WHEN p.PayeeType = N'EMPLOYEE' THEN u.BranchCode      ELSE pt.BranchCode      END AS BranchCode,
       CASE WHEN p.PayeeType = N'EMPLOYEE' THEN u.BankAccountType ELSE pt.BankAccountType END AS BankAccountType,
       CASE WHEN p.PayeeType = N'EMPLOYEE' THEN u.BankAccountNo   ELSE pt.BankAccountNo   END AS BankAccountNo,
       CASE WHEN p.PayeeType = N'EMPLOYEE' THEN u.BankAccountKana ELSE pt.BankAccountKana END AS BankAccountKana
FROM dbo.t_payable p
LEFT JOIN dbo.m_user u ON u.UserId = p.PayeeUserId
LEFT JOIN dbo.m_partner pt ON pt.PartnerCode = p.PayeePartnerCode
LEFT JOIN dbo.m_account a ON a.AccountCode = p.AccountCode
LEFT JOIN dbo.t_expense_request er ON er.RequestId = p.SourceId AND p.SourceType = N'EXPENSE_REQUEST'
LEFT JOIN dbo.t_purchase_order po ON po.PurchaseOrderId = p.SourceId AND p.SourceType = N'PURCHASE_ORDER'`;

function shapePayable(r) {
  const status = text(r.Status);
  const amount = num(r.Amount);
  const paid = num(r.PaidAmount);
  const bankCode = str(r.BankCode);
  const accountNo = str(r.BankAccountNo);

  return {
    payableId: int(r.PayableId),
    payableNo: text(r.PayableNo),
    payeeType: text(r.PayeeType),
    payeeUserId: intOrNull(r.PayeeUserId),
    payeePartnerCode: str(r.PayeePartnerCode),
    payeeName: text(r.PayeeName),
    sourceType: text(r.SourceType),
    sourceId: intOrNull(r.SourceId),
    sourceNo: str(r.SourceNo),
    accountCode: text(r.AccountCode),
    accountName: str(r.AccountName),
    dueDate: dateOnly(r.DueDate),
    amount,
    paidAmount: paid,
    remaining: amount - paid,
    status,
    statusName: Codes.PayableStatusName(status),
    description: str(r.Description),
    bankCode,
    branchCode: str(r.BranchCode),
    bankAccountType: str(r.BankAccountType),
    bankAccountNo: accountNo,
    bankAccountKana: str(r.BankAccountKana),
    hasBankAccount: !!(bankCode && str(r.BranchCode) && accountNo && str(r.BankAccountKana)),
  };
}

const PAYMENT_SELECT = `
SELECT p.PaymentId, p.PaymentNo, p.PaymentDate, p.PayFromAccount,
       a.AccountName AS PayFromAccountName, p.TotalAmount, p.Status, p.JournalId,
       j.JournalNo, p.FbFileName, p.Remarks, p.CreatedAt, p.CreatedByUserId
FROM dbo.t_payment p
LEFT JOIN dbo.m_account a ON a.AccountCode = p.PayFromAccount
LEFT JOIN dbo.t_journal j ON j.JournalId = p.JournalId`;

/** 支払データの状態の表示名 (C# 版は PayableStatusName を流用している)。 */
function paymentStatusName(status) {
  switch (status) {
    case Codes.PaymentDraft: return '作成中';
    case Codes.PaymentConfirmed: return '確定';
    case Codes.PaymentCanceled: return '取消';
    default: return status;
  }
}

function shapePayment(r) {
  const status = text(r.Status);
  return {
    paymentId: int(r.PaymentId),
    paymentNo: text(r.PaymentNo),
    paymentDate: dateOnly(r.PaymentDate),
    payFromAccount: text(r.PayFromAccount),
    payFromAccountName: str(r.PayFromAccountName),
    totalAmount: num(r.TotalAmount),
    status,
    statusName: paymentStatusName(status),
    journalId: intOrNull(r.JournalId),
    journalNo: str(r.JournalNo),
    fbFileName: str(r.FbFileName),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    details: [],
  };
}

export class PaymentService {
  constructor(db, audit, master, config) {
    this.db = db;
    this.audit = audit;
    this.master = master;
    this.config = config;
  }

  #requireAccounting(actor) {
    if (!actor.isAccountingStaff) {
      throw new BusinessError('支払処理を行う権限がありません。経理担当者に依頼してください。');
    }
  }

  /*--- 債務 ---*/

  async listPayables({ status = null, dueTo = null, payeeType = null } = {}) {
    const rows = await this.db.query(`${PAYABLE_SELECT}
WHERE (@Status IS NULL OR p.Status = @Status)
  AND (@DueTo IS NULL OR p.DueDate <= @DueTo)
  AND (@PayeeType IS NULL OR p.PayeeType = @PayeeType)
ORDER BY p.DueDate, p.PayableId;`, {
      Status: status || null, DueTo: dueTo || null, PayeeType: payeeType || null,
    });
    return rows.map(shapePayable);
  }

  /** 未払いのもの (未払・一部支払)。 */
  async listOpenPayables(dueTo = null) {
    const rows = await this.db.query(`${PAYABLE_SELECT}
WHERE p.Status IN (@Open, @Partial)
  AND (@DueTo IS NULL OR p.DueDate <= @DueTo)
ORDER BY p.DueDate, p.PayableId;`, {
      Open: Codes.PayableOpen, Partial: Codes.PayablePartial, DueTo: dueTo || null,
    });
    return rows.map(shapePayable);
  }

  async getPayable(payableId) {
    const row = await this.db.first(`${PAYABLE_SELECT} WHERE p.PayableId = @Id;`, { Id: payableId });
    return row ? shapePayable(row) : null;
  }

  /*--- 支払データ ---*/

  async listPayments(from, to) {
    const rows = await this.db.query(
      `${PAYMENT_SELECT} WHERE p.PaymentDate >= @From AND p.PaymentDate <= @To
ORDER BY p.PaymentDate DESC, p.PaymentId DESC;`, { From: from, To: to });
    return rows.map(shapePayment);
  }

  async getPayment(paymentId) {
    const row = await this.db.first(`${PAYMENT_SELECT} WHERE p.PaymentId = @Id;`, { Id: paymentId });
    if (!row) return null;

    const pm = shapePayment(row);

    const details = await this.db.query(`
SELECT d.PaymentDetailId, d.[LineNo], d.PayableId, d.Amount
FROM dbo.t_payment_detail d WHERE d.PaymentId = @Id ORDER BY d.[LineNo];`, { Id: paymentId });

    pm.details = [];
    for (const d of details) {
      const payable = await this.getPayable(int(d.PayableId));
      pm.details.push({
        paymentDetailId: int(d.PaymentDetailId),
        lineNo: int(d.LineNo),
        payableId: int(d.PayableId),
        amount: num(d.Amount),
        payable,
      });
    }
    return pm;
  }

  /** 支払データを作る (未確定)。選んだ債務の残額をそのまま載せる。 */
  async createPayment(actor, { paymentDate, payFromAccount, payableIds, remarks = null }) {
    this.#requireAccounting(actor);

    if (!payableIds || payableIds.length === 0) {
      throw new BusinessError('支払対象を1件以上選択してください。');
    }

    const paymentId = await this.db.transaction(async (tx) => {
      const paymentNo = await nextPaymentNo(tx, paymentDate);

      const id = int(await tx.scalar(`
INSERT INTO dbo.t_payment
 (PaymentNo, PaymentDate, PayFromAccount, TotalAmount, Status, Remarks, CreatedByUserId)
OUTPUT INSERTED.PaymentId
VALUES (@No, @Date, @Acc, 0, @Status, @Remarks, @User);`, {
        No: paymentNo, Date: paymentDate, Acc: payFromAccount,
        Status: Codes.PaymentDraft, Remarks: remarks, User: actor.userId,
      }));

      let total = 0;
      let lineNo = 1;

      for (const payableId of [...new Set(payableIds)]) {
        const pay = await tx.first(`
SELECT PayableNo, Amount, PaidAmount, Status
FROM dbo.t_payable WITH (UPDLOCK) WHERE PayableId = @Id;`, { Id: payableId });
        if (!pay) throw new BusinessError(`債務ID ${payableId} が見つかりません。`);

        const status = text(pay.Status);
        const no = text(pay.PayableNo);

        if (status === Codes.PayablePaid || status === Codes.PayableCanceled) {
          throw new BusinessError(`${no} は既に「${Codes.PayableStatusName(status)}」です。`);
        }

        const remaining = num(pay.Amount) - num(pay.PaidAmount);
        if (remaining <= 0) throw new BusinessError(`${no} の未払残高がありません。`);

        const already = await tx.scalar(`
SELECT 1 AS x FROM dbo.t_payment_detail d
INNER JOIN dbo.t_payment pm ON pm.PaymentId = d.PaymentId
WHERE d.PayableId = @Id AND pm.Status = @Draft;`, { Id: payableId, Draft: Codes.PaymentDraft });
        if (already !== null && already !== undefined) {
          throw new BusinessError(`${no} は作成中の別の支払データに含まれています。`);
        }

        await tx.execute(`
INSERT INTO dbo.t_payment_detail (PaymentId, [LineNo], PayableId, Amount)
VALUES (@Pm, @No, @Pa, @Amount);`, {
          Pm: id, No: lineNo++, Pa: payableId, Amount: remaining,
        });

        total += remaining;
      }

      await tx.execute('UPDATE dbo.t_payment SET TotalAmount = @T WHERE PaymentId = @Id;',
        { T: total, Id: id });

      await auditTx(tx, actor, 'PAYMENT_CREATED', id,
        `${paymentNo} ${payableIds.length}件 ${yen(total)}円`);

      return id;
    });

    return this.getPayment(paymentId);
  }

  /**
   * 支払を確定する。
   * 借) 未払金 / 貸) 預金 の仕訳を作って転記し、債務を消し込む。
   * 経費精算から出た債務は、申請のステータスも「支払済」にする。
   */
  async confirmPayment(actor, paymentId) {
    this.#requireAccounting(actor);

    await this.db.transaction(async (tx) => {
      const pm = await tx.first(`
SELECT PaymentNo, PaymentDate, PayFromAccount, TotalAmount, Status
FROM dbo.t_payment WITH (UPDLOCK) WHERE PaymentId = @Id;`, { Id: paymentId });
      if (!pm) throw new BusinessError('対象の支払データが見つかりません。');

      if (text(pm.Status) !== Codes.PaymentDraft) {
        throw new BusinessError('この支払データは既に確定または取消済みのため確定できません。');
      }

      const details = await tx.query(`
SELECT d.PayableId, d.Amount, p.PayeeType, p.PayeeUserId, p.PayeePartnerCode,
       p.AccountCode, p.Amount AS PayableAmount, p.PaidAmount, p.SourceType, p.SourceId
FROM dbo.t_payment_detail d
INNER JOIN dbo.t_payable p WITH (UPDLOCK) ON p.PayableId = d.PayableId
WHERE d.PaymentId = @Id
ORDER BY d.[LineNo];`, { Id: paymentId });

      if (details.length === 0) throw new BusinessError('支払明細がありません。');

      const paymentNo = text(pm.PaymentNo);
      const paymentDate = dateOnly(pm.PaymentDate);

      /*--- 支払仕訳 ---*/
      const groups = new Map();
      for (const d of details) {
        const key = `${text(d.AccountCode)}|${str(d.PayeePartnerCode) ?? ''}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(d);
      }

      const lines = [];
      for (const [key, g] of groups) {
        const [accountCode, partner] = key.split('|');
        lines.push({
          drCr: Codes.Debit, accountCode, deptCode: Codes.DeptCommon,
          partnerCode: partner || null,
          amount: g.reduce((s, d) => s + num(d.Amount), 0),
          taxAmount: 0, description: `支払 ${paymentNo} 消込`,
        });
      }

      const total = details.reduce((s, d) => s + num(d.Amount), 0);
      lines.push({
        drCr: Codes.Credit, accountCode: text(pm.PayFromAccount), deptCode: Codes.DeptCommon,
        amount: total, taxAmount: 0, description: `支払 ${paymentNo} 出金`,
      });

      const journalId = await createJournal(tx, actor, {
        journalDate: paymentDate,
        journalType: Codes.JnlPayment,
        description: `支払 ${paymentNo}`,
        status: Codes.JnlDraft,
        sourceType: 'PAYMENT',
        sourceId: paymentId,
        taxCalcMode: 'LINE',
        taxAdjustment: 0,
        lines,
      });

      await tx.execute(`
UPDATE dbo.t_journal SET Status = @Posted, PostedAt = SYSDATETIME(), PostedByUserId = @User
WHERE JournalId = @Id;`, { Posted: Codes.JnlPosted, User: actor.userId, Id: journalId });

      /*--- 債務の消込 ---*/
      for (const d of details) {
        const newPaid = num(d.PaidAmount) + num(d.Amount);
        const status = newPaid >= num(d.PayableAmount) ? Codes.PayablePaid : Codes.PayablePartial;

        await tx.execute(
          'UPDATE dbo.t_payable SET PaidAmount = @Paid, Status = @Status WHERE PayableId = @Id;',
          { Paid: newPaid, Status: status, Id: int(d.PayableId) });

        const sourceId = intOrNull(d.SourceId);
        if (status === Codes.PayablePaid && text(d.SourceType) === 'EXPENSE_REQUEST' && sourceId) {
          await tx.execute(`
UPDATE dbo.t_expense_request
SET Status = @Paid, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id AND Status = @Journalized;`, {
            Paid: Codes.ReqPaid, Journalized: Codes.ReqJournalized,
            User: actor.userId, Id: sourceId,
          });

          await tx.execute(`
INSERT INTO dbo.t_approval_history (RequestId, StepNo, ActionCode, ActorUserId, Comment)
VALUES (@Req, 0, @Action, @User, @Comment);`, {
            Req: sourceId, Action: Codes.ActPay, User: actor.userId,
            Comment: `支払 ${paymentNo} (${paymentDate}) で精算`,
          });
        }
      }

      await tx.execute(
        'UPDATE dbo.t_payment SET Status = @Confirmed, JournalId = @Jid WHERE PaymentId = @Id;',
        { Confirmed: Codes.PaymentConfirmed, Jid: journalId, Id: paymentId });

      await auditTx(tx, actor, 'PAYMENT_CONFIRMED', paymentId,
        `${paymentNo} ${yen(num(pm.TotalAmount))}円 → 仕訳ID ${journalId}`);
    });

    return this.getPayment(paymentId);
  }

  async deletePayment(actor, paymentId) {
    this.#requireAccounting(actor);

    await this.db.transaction(async (tx) => {
      const status = text(await tx.scalar(
        'SELECT Status FROM dbo.t_payment WITH (UPDLOCK) WHERE PaymentId = @Id;', { Id: paymentId }));
      if (!status) throw new BusinessError('対象の支払データが見つかりません。');

      if (status !== Codes.PaymentDraft) {
        throw new BusinessError('確定済みの支払データは削除できません。');
      }

      await tx.execute('DELETE FROM dbo.t_payment WHERE PaymentId = @Id;', { Id: paymentId });
      await auditTx(tx, actor, 'PAYMENT_DELETED', paymentId, '');
    });
  }

  /*--- 全銀データ ---*/

  /** 支払データから全銀協 総合振込フォーマットのファイルを出力する。 */
  async exportZengin(actor, paymentId) {
    this.#requireAccounting(actor);

    const payment = await this.getPayment(paymentId);
    if (!payment) throw new BusinessError('対象の支払データが見つかりません。');

    const config = await this.master.loadConfig();
    const cfg = (key, fallback) => (config[key] && String(config[key]).trim() ? config[key] : fallback);

    const warnings = [];
    const records = [];

    for (const d of payment.details) {
      const p = d.payable;
      if (!p) continue;

      if (!p.hasBankAccount) {
        warnings.push(`${p.payableNo} ${p.payeeName} : 振込先口座が未登録のため除外しました。`);
        continue;
      }

      records.push({
        bankCode: p.bankCode, bankName: '',
        branchCode: p.branchCode, branchName: '',
        accountType: p.bankAccountType, accountNo: p.bankAccountNo,
        payeeName: p.bankAccountKana, amount: d.amount,
        customerCode1: p.payeeType === Codes.PayeeEmployee
          ? `EMP${String(p.payeeUserId).padStart(7, '0')}`
          : (p.payeePartnerCode ?? ''),
        customerCode2: p.payableNo.replace('PAY-', '').replace(/-/g, ''),
      });
    }

    if (records.length === 0) {
      throw new BusinessError('振込可能な明細がありません。振込先口座の登録状況を確認してください。');
    }

    const text_ = buildZengin({
      requestorCode: cfg('FB_REQUESTOR_CODE', '0000000000'),
      requestorName: cfg('FB_REQUESTOR_NAME', ''),
      transferDate: payment.paymentDate,
      bankCode: cfg('FB_BANK_CODE', '0000'),
      bankName: cfg('FB_BANK_NAME', ''),
      branchCode: cfg('FB_BRANCH_CODE', '000'),
      branchName: cfg('FB_BRANCH_NAME', ''),
      accountType: cfg('FB_ACCOUNT_TYPE', '1'),
      accountNo: cfg('FB_ACCOUNT_NO', '0000000'),
    }, records);

    fs.mkdirSync(this.config.exportFolder, { recursive: true });
    const fileName = `FB_${payment.paymentNo}_${stamp()}.txt`;
    const filePath = path.join(this.config.exportFolder, fileName);
    fs.writeFileSync(filePath, toShiftJisBytes(text_));

    await this.db.execute('UPDATE dbo.t_payment SET FbFileName = @F WHERE PaymentId = @Id;',
      { F: fileName, Id: paymentId });

    const total = records.reduce((s, r) => s + r.amount, 0);
    await this.audit.log(actor, 'FB_EXPORTED', 'PAYMENT', paymentId,
      `${fileName} ${records.length}件 ${yen(total)}円`);

    return { fileName, filePath, count: records.length, total, warnings, text: text_ };
  }
}

async function auditTx(tx, actor, eventType, paymentId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'PAYMENT', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(paymentId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
