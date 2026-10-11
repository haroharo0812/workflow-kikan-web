/**
 * 入金業務。C# 版の ReceiptService に対応する。
 *
 * 得意先からの入金を登録し、発行済みの請求書に充当して売掛金を消し込む。
 *
 * 確定時の仕訳 :
 *   借) 普通預金 等      実際の入金額
 *   借) 支払手数料       先方が差し引いた振込手数料 (税抜 + 控除対象外)
 *   借) 仮払消費税等     手数料の控除対象消費税
 *       貸) 売掛金       充当した合計
 *       貸) 仮受金       充当しきれなかった額 (過入金)
 */

import { buf, dateOnly, dateTime, int, intOrNull, num, str, text, today, sameRowVer } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import * as TaxCodes from '../lib/tax-codes.js';
import { BusinessError } from '../lib/errors.js';
import { nextReceiptNo } from './numbering.js';
import { calculateTax, expenseCharge, parseRounding } from './tax.js';
import { createJournal, postJournal, reverseJournal } from './journal.js';

const SELECT = `
SELECT r.ReceiptId, r.ReceiptNo, r.PartnerCode, p.PartnerName, r.ReceiptDate,
       r.DepositAccountCode, a.AccountName AS DepositAccountName,
       r.Amount, r.FeeAmount, r.Status, r.JournalId, j.JournalNo,
       r.ConfirmedAt, r.ConfirmedByUserId, cu.UserName AS ConfirmedByName, r.Remarks,
       r.CreatedAt, r.CreatedByUserId, r.UpdatedAt, r.UpdatedByUserId, r.RowVer
FROM dbo.t_receipt r
INNER JOIN dbo.m_partner p ON p.PartnerCode = r.PartnerCode
INNER JOIN dbo.m_account a ON a.AccountCode = r.DepositAccountCode
LEFT JOIN dbo.t_journal j ON j.JournalId = r.JournalId
LEFT JOIN dbo.m_user cu ON cu.UserId = r.ConfirmedByUserId`;

function shape(r) {
  const status = text(r.Status);
  return {
    receiptId: int(r.ReceiptId),
    receiptNo: text(r.ReceiptNo),
    partnerCode: text(r.PartnerCode),
    partnerName: str(r.PartnerName),
    receiptDate: dateOnly(r.ReceiptDate),
    depositAccountCode: text(r.DepositAccountCode),
    depositAccountName: str(r.DepositAccountName),
    amount: num(r.Amount),
    feeAmount: num(r.FeeAmount),
    status,
    statusName: Codes.ReceiptStatusName(status),
    journalId: intOrNull(r.JournalId),
    journalNo: str(r.JournalNo),
    confirmedAt: dateTime(r.ConfirmedAt),
    confirmedByUserId: intOrNull(r.ConfirmedByUserId),
    confirmedByName: str(r.ConfirmedByName),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
    isEditable: status === Codes.RcpDraft,
    details: [],
  };
}

/** 消込明細に、計算で出せる値を足す。 */
function withTotals(receipt) {
  const appliedTotal = receipt.details.reduce((s, d) => s + Number(d.appliedAmount ?? 0), 0);
  const availableAmount = Number(receipt.amount ?? 0) + Number(receipt.feeAmount ?? 0);

  for (const d of receipt.details) {
    d.remainingAmount = d.invoiceAmount - d.alreadyReceived - d.appliedAmount;
  }

  receipt.appliedTotal = appliedTotal;
  receipt.availableAmount = availableAmount;
  receipt.suspenseAmount = Math.max(0, availableAmount - appliedTotal);
  return receipt;
}

export class ReceiptService {
  constructor(db, audit, master, invoice) {
    this.db = db;
    this.audit = audit;
    this.master = master;
    this.invoice = invoice;
  }

  /*--- 参照 ---*/

  async get(receiptId, withDetails = true) {
    const row = await this.db.first(`${SELECT} WHERE r.ReceiptId = @Id;`, { Id: receiptId });
    if (!row) return null;

    const receipt = shape(row);
    if (withDetails) receipt.details = await this.listDetails(receiptId);
    return withTotals(receipt);
  }

  async listDetails(receiptId) {
    const rows = await this.db.query(`
SELECT d.ReceiptDetailId, d.ReceiptId, d.InvoiceId, d.AppliedAmount,
       i.InvoiceNo, i.Title, i.InvoiceDate, i.DueDate, i.Amount,
       /* 確定済みの入金は請求書の入金済額に反映されているため、自分の充当分を差し引く */
       i.ReceivedAmount - CASE WHEN r.Status = N'CONFIRMED' THEN d.AppliedAmount ELSE 0 END AS AlreadyReceived
FROM dbo.t_receipt_detail d
INNER JOIN dbo.t_receipt r ON r.ReceiptId = d.ReceiptId
INNER JOIN dbo.t_invoice i ON i.InvoiceId = d.InvoiceId
WHERE d.ReceiptId = @Id
ORDER BY i.DueDate, i.InvoiceNo;`, { Id: receiptId });

    return rows.map((r) => ({
      receiptDetailId: int(r.ReceiptDetailId),
      receiptId: int(r.ReceiptId),
      invoiceId: int(r.InvoiceId),
      appliedAmount: num(r.AppliedAmount),
      invoiceNo: str(r.InvoiceNo),
      invoiceTitle: str(r.Title),
      invoiceDate: dateOnly(r.InvoiceDate),
      dueDate: dateOnly(r.DueDate),
      invoiceAmount: num(r.Amount),
      alreadyReceived: num(r.AlreadyReceived),
    }));
  }

  async search(f = {}) {
    const rows = await this.db.query(`${SELECT}
WHERE (@From IS NULL OR r.ReceiptDate >= @From)
  AND (@To IS NULL OR r.ReceiptDate <= @To)
  AND (@Status IS NULL OR r.Status = @Status)
  AND (@Partner IS NULL OR r.PartnerCode = @Partner)
  AND (@Keyword IS NULL OR r.ReceiptNo LIKE @Keyword OR p.PartnerName LIKE @Keyword OR r.Remarks LIKE @Keyword)
ORDER BY r.ReceiptDate DESC, r.ReceiptNo DESC;`, {
      From: f.from || null, To: f.to || null, Status: f.status || null,
      Partner: f.partnerCode || null,
      Keyword: f.keyword ? `%${String(f.keyword).trim()}%` : null,
    });
    return rows.map(shape);
  }

  /**
   * 得意先の未入金の請求書を、消込の候補として並べる。
   * 期日の古い順に、入金額を自動で割り当てる。
   */
  /**
   * 入金額を、未入金の請求書へ古い順に充当した案を作る。
   *
   * reserved には「まだ確定していない入金が、その請求書に対して既に押さえている額」を
   * Map で渡せる。請求書の入金済額は確定した入金しか数えないため、
   * 渡さないと同じ請求書を二重に充当した案ができてしまう。
   */
  async buildCandidates(partnerCode, available, reserved = null) {
    let remaining = Number(available ?? 0);
    const list = [];

    for (const inv of await this.invoice.listOpenByPartner(partnerCode)) {
      const outstanding = inv.outstandingAmount - (reserved?.get(inv.invoiceId) ?? 0);
      if (outstanding <= 0) continue;

      let applied = Math.min(remaining, outstanding);
      if (applied < 0) applied = 0;
      remaining -= applied;

      list.push({
        receiptDetailId: 0,
        invoiceId: inv.invoiceId,
        invoiceNo: inv.invoiceNo,
        invoiceTitle: inv.title,
        invoiceDate: inv.invoiceDate,
        dueDate: inv.dueDate,
        invoiceAmount: inv.amount,
        alreadyReceived: inv.receivedAmount,
        appliedAmount: applied,
        remainingAmount: inv.amount - inv.receivedAmount - applied,
      });
    }

    return list;
  }

  /*--- 入力チェック ---*/

  async validate(receipt) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    withTotals(receipt);

    if (!String(receipt.partnerCode ?? '').trim()) err('得意先', '入金元の得意先を選択してください。');
    if (receipt.amount <= 0) err('入金額', '入金額は 0 より大きい値にしてください。');
    if (receipt.feeAmount < 0) err('振込手数料', '振込手数料に負の値は入力できません。');
    if (!String(receipt.depositAccountCode ?? '').trim()) {
      err('入金口座', '入金先の口座科目を選択してください。');
    }

    const applied = receipt.details.filter((d) => d.appliedAmount > 0);

    if (applied.length === 0) {
      warn('消込', '充当する請求書がありません。入金額の全額が仮受金に計上されます。');
    }

    if (receipt.appliedTotal > receipt.availableAmount) {
      err('消込',
        `充当額の合計 ${yen(receipt.appliedTotal)} 円が、`
        + `入金額と手数料の合計 ${yen(receipt.availableAmount)} 円を超えています。`);
    }

    // 残額は画面の表示値ではなく、請求書の実データで判定する
    for (const d of applied) {
      const inv = await this.invoice.get(d.invoiceId, false);
      if (!inv) {
        err('消込', '充当先の請求書が見つかりません。');
        continue;
      }
      if (!inv.isOpen) {
        err(inv.invoiceNo, `ステータスが「${inv.statusName}」のため消し込めません。`);
        continue;
      }
      if (d.appliedAmount > inv.outstandingAmount) {
        err(inv.invoiceNo,
          `充当額 ${yen(d.appliedAmount)} 円が残額 ${yen(inv.outstandingAmount)} 円を超えています。`);
      }
    }

    if (receipt.suspenseAmount > 0) {
      warn('過入金', `充当しきれない ${yen(receipt.suspenseAmount)} 円は仮受金に計上されます。`);
    }

    return issues;
  }

  /*--- 登録・更新 ---*/

  async save(actor, receipt) {
    requireAccounting(actor);

    if (receipt.receiptId && receipt.status !== Codes.RcpDraft) {
      throw new BusinessError(
        `ステータスが「${Codes.ReceiptStatusName(receipt.status)}」の入金は編集できません。`);
    }

    const errors = (await this.validate(receipt)).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    const id = await this.db.transaction(async (tx) => {
      let receiptId = receipt.receiptId;

      if (!receiptId) {
        const no = await nextReceiptNo(tx, receipt.receiptDate);
        receiptId = int(await tx.scalar(`
INSERT INTO dbo.t_receipt
 (ReceiptNo, PartnerCode, ReceiptDate, DepositAccountCode, Amount, FeeAmount, Status,
  Remarks, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.ReceiptId
VALUES (@No, @Partner, @Date, @Acc, @Amount, @Fee, @Status, @Remarks, @User, @User);`, {
          No: no, Partner: receipt.partnerCode, Date: receipt.receiptDate,
          Acc: receipt.depositAccountCode, Amount: receipt.amount, Fee: receipt.feeAmount,
          Status: Codes.RcpDraft, Remarks: receipt.remarks || null, User: actor.userId,
        }));

        await auditTx(tx, actor, 'RECEIPT_CREATED', receiptId,
          `${no} ${receipt.partnerCode} ${yen(receipt.amount)}円`);
      } else {
        const cur = await tx.first(
          'SELECT Status, RowVer FROM dbo.t_receipt WITH (UPDLOCK) WHERE ReceiptId = @Id;',
          { Id: receiptId });
        if (!cur) throw new BusinessError('対象の入金が見つかりません。');

        if (text(cur.Status) !== Codes.RcpDraft) {
          throw new BusinessError(
            `ステータスが「${Codes.ReceiptStatusName(text(cur.Status))}」に変わっています。画面を再表示してください。`);
        }
        if (receipt.rowVer && !sameRowVer(cur.RowVer, receipt.rowVer)) {
          throw new BusinessError('他の利用者がこの入金を更新しました。画面を再表示してからやり直してください。');
        }

        await tx.execute(`
UPDATE dbo.t_receipt
SET PartnerCode = @Partner, ReceiptDate = @Date, DepositAccountCode = @Acc,
    Amount = @Amount, FeeAmount = @Fee, Remarks = @Remarks,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE ReceiptId = @Id;`, {
          Id: receiptId, Partner: receipt.partnerCode, Date: receipt.receiptDate,
          Acc: receipt.depositAccountCode, Amount: receipt.amount, Fee: receipt.feeAmount,
          Remarks: receipt.remarks || null, User: actor.userId,
        });

        await tx.execute('DELETE FROM dbo.t_receipt_detail WHERE ReceiptId = @Id;', { Id: receiptId });
        await auditTx(tx, actor, 'RECEIPT_UPDATED', receiptId, receipt.receiptNo);
      }

      for (const d of receipt.details.filter((x) => x.appliedAmount > 0)) {
        await tx.execute(`
INSERT INTO dbo.t_receipt_detail (ReceiptId, InvoiceId, AppliedAmount)
VALUES (@R, @I, @A);`, { R: receiptId, I: d.invoiceId, A: d.appliedAmount });
      }

      return receiptId;
    });

    return this.get(id);
  }

  /*--- 確定 (消込と仕訳) ---*/

  /** 入金を確定し、売掛金を消し込んで仕訳を起票する。 */
  async confirm(actor, receiptId, post = true) {
    requireAccounting(actor);

    const receipt = await this.get(receiptId);
    if (!receipt) throw new BusinessError('対象の入金が見つかりません。');

    const accounts = await this.#journalAccounts();
    const feeTax = await this.#feeTax();

    await this.db.transaction(async (tx) => {
      const head = await loadForUpdate(tx, receiptId);
      if (head.status !== Codes.RcpDraft) {
        throw new BusinessError(
          `ステータスが「${Codes.ReceiptStatusName(head.status)}」の入金は確定できません。`);
      }

      /*--- 請求書ごとに残額を確認しながら消し込む ---*/
      for (const d of receipt.details) {
        const inv = await tx.first(`
SELECT InvoiceNo, Status, Amount, ReceivedAmount
FROM dbo.t_invoice WITH (UPDLOCK) WHERE InvoiceId = @Id;`, { Id: d.invoiceId });
        if (!inv) throw new BusinessError('充当先の請求書が見つかりません。');

        const invNo = text(inv.InvoiceNo);
        const invStatus = text(inv.Status);
        const invAmount = num(inv.Amount);
        const invReceived = num(inv.ReceivedAmount);

        if (![Codes.InvIssued, Codes.InvPartial].includes(invStatus)) {
          throw new BusinessError(
            `${invNo} : ステータスが「${Codes.InvoiceStatusName(invStatus)}」のため消し込めません。`);
        }

        const outstanding = invAmount - invReceived;
        if (d.appliedAmount > outstanding) {
          throw new BusinessError(
            `${invNo} : 充当額 ${yen(d.appliedAmount)} 円が残額 ${yen(outstanding)} 円を超えています。`);
        }

        const received = invReceived + d.appliedAmount;
        const status = received >= invAmount ? Codes.InvPaid : Codes.InvPartial;

        await tx.execute(`
UPDATE dbo.t_invoice
SET ReceivedAmount = @Received, Status = @Status, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE InvoiceId = @Id;`, {
          Id: d.invoiceId, Received: received, Status: status, User: actor.userId,
        });
      }

      /*--- 仕訳 ---*/
      const journal = buildReceiptJournal(receipt, accounts, feeTax);
      const journalId = await createJournal(tx, actor, journal);
      if (post) await postJournal(tx, actor, journalId);

      await tx.execute(`
UPDATE dbo.t_receipt
SET Status = @Status, JournalId = @Jid, ConfirmedAt = SYSDATETIME(), ConfirmedByUserId = @User,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE ReceiptId = @Id;`, {
        Id: receiptId, Status: Codes.RcpConfirmed, Jid: journalId, User: actor.userId,
      });

      await auditTx(tx, actor, 'RECEIPT_CONFIRMED', receiptId,
        `${receipt.receiptNo} ${yen(receipt.amount)}円 / 消込 ${receipt.details.length} 件 → 仕訳ID ${journalId}`);
    });

    return this.get(receiptId);
  }

  /** 確定時に起票する仕訳 (画面のプレビュー用)。 */
  async previewReceiptJournal(receipt) {
    withTotals(receipt);

    const j = buildReceiptJournal(receipt, await this.#journalAccounts(), await this.#feeTax());

    const accounts = new Map(
      (await this.master.listAccounts(false, true)).map((a) => [a.accountCode, a.accountName]));
    for (const l of j.lines) l.accountName = accounts.get(l.accountCode) ?? '';

    j.totalDebit = j.lines.filter((l) => l.drCr === Codes.Debit).reduce((s, l) => s + l.amount, 0);
    j.totalCredit = j.lines.filter((l) => l.drCr === Codes.Credit).reduce((s, l) => s + l.amount, 0);
    return j;
  }

  /** 入金の確定を取り消し、消込と仕訳を戻す。 */
  async cancelConfirm(actor, receiptId, reason) {
    requireAccounting(actor);
    if (!String(reason ?? '').trim()) throw new BusinessError('確定を取り消す理由を入力してください。');

    const details = await this.listDetails(receiptId);

    await this.db.transaction(async (tx) => {
      const head = await loadForUpdate(tx, receiptId);
      if (head.status !== Codes.RcpConfirmed) {
        throw new BusinessError(
          `ステータスが「${Codes.ReceiptStatusName(head.status)}」の入金は取り消せません。`);
      }

      for (const d of details) {
        const inv = await tx.first(
          'SELECT InvoiceNo, Amount, ReceivedAmount FROM dbo.t_invoice WITH (UPDLOCK) WHERE InvoiceId = @Id;',
          { Id: d.invoiceId });
        if (!inv) continue;

        const invAmount = num(inv.Amount);
        let received = num(inv.ReceivedAmount) - d.appliedAmount;
        if (received < 0) received = 0;

        const status = received <= 0 ? Codes.InvIssued
          : received >= invAmount ? Codes.InvPaid
            : Codes.InvPartial;

        await tx.execute(`
UPDATE dbo.t_invoice
SET ReceivedAmount = @Received, Status = @Status, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE InvoiceId = @Id;`, {
          Id: d.invoiceId, Received: received, Status: status, User: actor.userId,
        });
      }

      let draftJournalId = null;
      if (head.journalId) {
        const status = text(await tx.scalar(
          'SELECT Status FROM dbo.t_journal WHERE JournalId = @Id;', { Id: head.journalId }));

        if (status === Codes.JnlPosted) {
          await reverseJournal(tx, actor, head.journalId, today(),
            `入金 ${head.receiptNo} の確定取消 : ${String(reason).trim()}`);
        } else if (status === Codes.JnlDraft) {
          // C# 版・Java 版と同じく不具合を修正: 伝票の JournalId が外部キーで参照したまま仕訳を消すと
          // FK 違反になるため、参照を外した後 (下の UPDATE の後) に消す。
          draftJournalId = head.journalId;
        }
      }

      await tx.execute(`
UPDATE dbo.t_receipt
SET Status = @Status, JournalId = NULL, ConfirmedAt = NULL, ConfirmedByUserId = NULL,
    Remarks = LEFT(ISNULL(Remarks + N' / ', N'') + @Reason, 500),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE ReceiptId = @Id;`, {
        Id: receiptId, Status: Codes.RcpDraft,
        Reason: `確定取消 : ${String(reason).trim()}`, User: actor.userId,
      });

      if (draftJournalId) {
        await tx.execute('DELETE FROM dbo.t_journal_line WHERE JournalId = @Id;', { Id: draftJournalId });
        await tx.execute('DELETE FROM dbo.t_journal WHERE JournalId = @Id;', { Id: draftJournalId });
      }

      await auditTx(tx, actor, 'RECEIPT_CONFIRM_CANCELED', receiptId,
        `${head.receiptNo} の確定を取消 : ${String(reason).trim()}`);
    });

    return this.get(receiptId);
  }

  async delete(actor, receiptId) {
    requireAccounting(actor);

    await this.db.transaction(async (tx) => {
      const head = await loadForUpdate(tx, receiptId);

      if (head.status !== Codes.RcpDraft) {
        throw new BusinessError(
          `ステータスが「${Codes.ReceiptStatusName(head.status)}」の入金は削除できません。`
          + '先に確定を取り消してください。');
      }

      await tx.execute('DELETE FROM dbo.t_receipt_detail WHERE ReceiptId = @Id;', { Id: receiptId });
      await tx.execute('DELETE FROM dbo.t_receipt WHERE ReceiptId = @Id;', { Id: receiptId });

      await auditTx(tx, actor, 'RECEIPT_DELETED', receiptId, head.receiptNo);
    });
  }

  /** 新規作成用の入金 (既定値入り)。 */
  async createNew() {
    return withTotals({
      receiptId: 0, receiptNo: '',
      partnerCode: '', partnerName: '',
      receiptDate: today(),
      depositAccountCode: await this.master.getConfig(Codes.CfgAccBank, '1130'),
      amount: 0, feeAmount: 0,
      status: Codes.RcpDraft, statusName: Codes.ReceiptStatusName(Codes.RcpDraft),
      remarks: '', rowVer: null, isEditable: true,
      details: [],
    });
  }

  async #journalAccounts() {
    return {
      receivable: await this.master.getConfig(Codes.CfgAccReceivable, '1140'),
      fee: await this.master.getConfig(Codes.CfgAccBankFee, '6290'),
      inputTax: await this.master.getConfig(Codes.CfgAccInputTax, '1210'),
      suspense: await this.master.getConfig(Codes.CfgAccSuspenseReceipt, '2150'),
      mode: parseRounding(await this.master.getConfig(Codes.CfgTaxRounding, 'FLOOR')),
    };
  }

  /** 振込手数料は金融機関からの課税仕入れ。適格請求書があるものとして扱う。 */
  async #feeTax() {
    const taxes = await this.master.listTaxClasses(false);
    return taxes.find((t) => t.taxCode === 'T10')
      ?? taxes.find((t) => t.taxType === TaxCodes.TypePurchase && t.taxRate > 0)
      ?? null;
  }
}

/*--- 入金仕訳 ---*/

function buildReceiptJournal(receipt, acc, feeTax) {
  const lines = [];

  /*--- 借方 : 入金口座 ---*/
  lines.push({
    drCr: Codes.Debit,
    accountCode: receipt.depositAccountCode,
    deptCode: Codes.DeptCommon,
    amount: receipt.amount,
    taxAmount: 0,
    description: `${receipt.partnerName} 入金`,
  });

  /*--- 借方 : 振込手数料 (税抜 + 控除対象外) と仮払消費税 ---*/
  if (receipt.feeAmount > 0) {
    const fee = feeTax
      ? calculateTax(receipt.feeAmount, feeTax, true, 1, acc.mode)
      : {
        amount: receipt.feeAmount, taxAmount: 0, netAmount: receipt.feeAmount,
        deductibleTax: 0, nonDeductibleTax: 0,
      };

    lines.push({
      drCr: Codes.Debit,
      accountCode: acc.fee,
      deptCode: Codes.DeptCommon,
      amount: expenseCharge(fee),
      taxCode: feeTax?.taxCode ?? null,
      taxAmount: fee.deductibleTax,
      description: `振込手数料 (${receipt.partnerName} 負担分の当社控除)`,
    });

    if (fee.deductibleTax > 0) {
      lines.push({
        drCr: Codes.Debit,
        accountCode: acc.inputTax,
        deptCode: Codes.DeptCommon,
        amount: fee.deductibleTax,
        taxAmount: 0,
        description: `入金 ${receipt.receiptNo} 手数料消費税`,
      });
    }
  }

  /*--- 貸方 : 売掛金 ---*/
  if (receipt.appliedTotal > 0) {
    lines.push({
      drCr: Codes.Credit,
      accountCode: acc.receivable,
      deptCode: Codes.DeptCommon,
      partnerCode: receipt.partnerCode,
      amount: receipt.appliedTotal,
      taxAmount: 0,
      description: `${receipt.partnerName} 売掛金の消込`,
    });
  }

  /*--- 貸方 : 仮受金 (過入金) ---*/
  if (receipt.suspenseAmount > 0) {
    lines.push({
      drCr: Codes.Credit,
      accountCode: acc.suspense,
      deptCode: Codes.DeptCommon,
      partnerCode: receipt.partnerCode,
      amount: receipt.suspenseAmount,
      taxAmount: 0,
      description: `${receipt.partnerName} 過入金 (充当先未定)`,
    });
  }

  return {
    journalDate: receipt.receiptDate,
    journalType: Codes.JnlNormal,
    description: `入金 ${receipt.receiptNo} ${receipt.partnerName}`,
    status: Codes.JnlDraft,
    sourceType: 'RECEIPT',
    sourceId: receipt.receiptId,
    taxCalcMode: TaxCodes.CalcLine,
    taxAdjustment: 0,
    lines,
  };
}

/*--- 補助 ---*/

function requireAccounting(actor) {
  if (!actor.isAccountingStaff) {
    throw new BusinessError('入金を登録・確定する権限がありません。経理担当者に依頼してください。');
  }
}

async function loadForUpdate(tx, receiptId) {
  const r = await tx.first(`
SELECT ReceiptId, ReceiptNo, Status, Amount, FeeAmount, JournalId, CreatedByUserId
FROM dbo.t_receipt WITH (UPDLOCK) WHERE ReceiptId = @Id;`, { Id: receiptId });
  if (!r) throw new BusinessError('対象の入金が見つかりません。');

  return {
    receiptId: int(r.ReceiptId),
    receiptNo: text(r.ReceiptNo),
    status: text(r.Status),
    amount: num(r.Amount),
    feeAmount: num(r.FeeAmount),
    journalId: intOrNull(r.JournalId),
    createdByUserId: int(r.CreatedByUserId),
  };
}

async function auditTx(tx, actor, eventType, receiptId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'RECEIPT', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(receiptId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}
