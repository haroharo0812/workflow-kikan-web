/**
 * 請求書。C# 版の InvoiceService に対応する。
 *
 * 発行した時点で売上と売掛金を計上し、入金で消し込む。
 * 単価・金額は本システム共通の扱いに合わせて税込。
 */

import { buf, dateOnly, dateTime, int, intOrNull, num, str, text, today, sameRowVer } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import * as TaxCodes from '../lib/tax-codes.js';
import { endOfNextMonth, partnerDueDate } from '../lib/dates.js';
import { BusinessError } from '../lib/errors.js';
import { nextInvoiceNo } from './numbering.js';
import { calculateTax, parseRounding } from './tax.js';
import { createJournal, postJournal, reverseJournal } from './journal.js';

const SELECT = `
SELECT i.InvoiceId, i.InvoiceNo, i.PartnerCode, p.PartnerName, i.DeptCode, d.DeptName,
       i.Title, i.InvoiceDate, i.DueDate, i.PeriodFrom, i.PeriodTo,
       i.Amount, i.TaxAmount, i.NetAmount, i.ReceivedAmount,
       i.CostAmount, i.CostNetAmount, i.GrossProfit, i.SalesQuotationId, sq.QuoteNo AS SalesQuoteNo,
       i.Status,
       i.IssuedAt, i.IssuedByUserId, iu.UserName AS IssuedByName,
       i.JournalId, j.JournalNo, i.Remarks,
       i.CreatedAt, i.CreatedByUserId, i.UpdatedAt, i.UpdatedByUserId, i.RowVer
FROM dbo.t_invoice i
INNER JOIN dbo.m_partner p ON p.PartnerCode = i.PartnerCode
INNER JOIN dbo.m_department d ON d.DeptCode = i.DeptCode
LEFT JOIN dbo.m_user iu ON iu.UserId = i.IssuedByUserId
LEFT JOIN dbo.t_journal j ON j.JournalId = i.JournalId
LEFT JOIN dbo.t_sales_quotation sq ON sq.SalesQuotationId = i.SalesQuotationId`;

const LINE_SELECT = `
SELECT l.InvoiceLineId, l.InvoiceId, l.[LineNo], l.ProductCode, l.ItemName, l.Spec,
       l.Quantity, l.UnitName, l.UnitPrice, l.Amount,
       l.CostUnitPrice, l.CostAmount, l.CostNetAmount,
       l.AccountCode, a.AccountName, l.DeptCode, l.TaxCode,
       l.TaxAmount, l.NetAmount, l.Remarks
FROM dbo.t_invoice_line l
INNER JOIN dbo.m_account a ON a.AccountCode = l.AccountCode`;

const OPEN = [Codes.InvIssued, Codes.InvPartial];

function shape(r) {
  const status = text(r.Status);
  const amount = num(r.Amount);
  const receivedAmount = num(r.ReceivedAmount);
  const netAmount = num(r.NetAmount);
  const grossProfit = num(r.GrossProfit);
  const dueDate = dateOnly(r.DueDate);
  const isOpen = OPEN.includes(status);

  return {
    invoiceId: int(r.InvoiceId),
    invoiceNo: text(r.InvoiceNo),
    partnerCode: text(r.PartnerCode),
    partnerName: str(r.PartnerName),
    deptCode: text(r.DeptCode),
    deptName: str(r.DeptName),
    title: text(r.Title),
    invoiceDate: dateOnly(r.InvoiceDate),
    dueDate,
    periodFrom: dateOnly(r.PeriodFrom),
    periodTo: dateOnly(r.PeriodTo),
    amount,
    taxAmount: num(r.TaxAmount),
    netAmount,
    receivedAmount,
    costAmount: num(r.CostAmount),
    costNetAmount: num(r.CostNetAmount),
    grossProfit,
    marginRate: netAmount === 0 ? 0 : round1(grossProfit * 100 / netAmount),
    hasCost: num(r.CostAmount) > 0,
    salesQuotationId: intOrNull(r.SalesQuotationId),
    salesQuoteNo: str(r.SalesQuoteNo),
    status,
    statusName: Codes.InvoiceStatusName(status),
    issuedAt: dateTime(r.IssuedAt),
    issuedByUserId: intOrNull(r.IssuedByUserId),
    issuedByName: str(r.IssuedByName),
    journalId: intOrNull(r.JournalId),
    journalNo: str(r.JournalNo),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
    isEditable: status === Codes.InvDraft,
    isOpen,
    outstandingAmount: amount - receivedAmount,
    isOverdue: isOpen && !!dueDate && dueDate < today(),
    lines: [],
  };
}

function shapeLine(r) {
  return {
    invoiceLineId: int(r.InvoiceLineId),
    invoiceId: int(r.InvoiceId),
    lineNo: int(r.LineNo),
    productCode: str(r.ProductCode),
    itemName: text(r.ItemName),
    spec: str(r.Spec),
    quantity: num(r.Quantity),
    unitName: str(r.UnitName),
    unitPrice: num(r.UnitPrice),
    amount: num(r.Amount),
    costUnitPrice: num(r.CostUnitPrice),
    costAmount: num(r.CostAmount),
    costNetAmount: num(r.CostNetAmount),
    accountCode: text(r.AccountCode),
    accountName: str(r.AccountName),
    deptCode: text(r.DeptCode),
    taxCode: text(r.TaxCode),
    taxAmount: num(r.TaxAmount),
    netAmount: num(r.NetAmount),
    remarks: str(r.Remarks),
  };
}

export class InvoiceService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  /*--- 参照 ---*/

  async get(invoiceId, withLines = true) {
    const row = await this.db.first(`${SELECT} WHERE i.InvoiceId = @Id;`, { Id: invoiceId });
    if (!row) return null;

    const inv = shape(row);
    if (withLines) inv.lines = await this.listLines(invoiceId);
    return inv;
  }

  async listLines(invoiceId) {
    const rows = await this.db.query(
      `${LINE_SELECT} WHERE l.InvoiceId = @Id ORDER BY l.[LineNo];`, { Id: invoiceId });
    return rows.map(shapeLine);
  }

  async search(f = {}) {
    const rows = await this.db.query(`${SELECT}
WHERE (@From IS NULL OR i.InvoiceDate >= @From)
  AND (@To IS NULL OR i.InvoiceDate <= @To)
  AND (@Status IS NULL OR i.Status = @Status)
  AND (@Partner IS NULL OR i.PartnerCode = @Partner)
  AND (@OpenOnly = 0 OR i.Status IN (N'ISSUED', N'PARTIAL'))
  AND (@OverdueOnly = 0 OR (i.Status IN (N'ISSUED', N'PARTIAL') AND i.DueDate < CAST(SYSDATETIME() AS DATE)))
  AND (@Keyword IS NULL OR i.Title LIKE @Keyword OR i.InvoiceNo LIKE @Keyword OR p.PartnerName LIKE @Keyword)
ORDER BY i.InvoiceDate DESC, i.InvoiceNo DESC;`, {
      From: f.from || null, To: f.to || null, Status: f.status || null,
      Partner: f.partnerCode || null,
      OpenOnly: f.openOnly ? 1 : 0, OverdueOnly: f.overdueOnly ? 1 : 0,
      Keyword: f.keyword ? `%${String(f.keyword).trim()}%` : null,
    });
    return rows.map(shape);
  }

  /** 指定した得意先の未入金の請求書 (入金の消込対象)。 */
  async listOpenByPartner(partnerCode) {
    const rows = await this.db.query(`${SELECT}
WHERE i.PartnerCode = @P AND i.Status IN (N'ISSUED', N'PARTIAL')
ORDER BY i.DueDate, i.InvoiceNo;`, { P: partnerCode });
    return rows.map(shape);
  }

  /*--- 金額の再計算 ---*/

  /** 明細の税込金額 (数量 × 単価) と消費税を計算し、ヘッダの合計に反映する。 */
  async recalculate(inv) {
    const taxList = await this.master.listTaxClasses(false);
    const taxes = new Map(taxList.map((t) => [t.taxCode, t]));
    const mode = parseRounding(await this.master.getConfig(Codes.CfgTaxRounding, 'FLOOR'));

    let no = 1;
    for (const line of inv.lines) {
      line.lineNo = no++;
      line.amount = roundAway(Number(line.quantity ?? 0) * Number(line.unitPrice ?? 0));

      const tax = taxes.get(line.taxCode);
      if (!tax) throw new BusinessError(`税区分 '${line.taxCode}' が存在しません。`);

      // 売上の消費税は仕入税額控除の対象ではないため、税額と税抜額だけを使う
      const r = calculateTax(line.amount, tax, true, 1, mode);
      line.taxAmount = r.taxAmount;
      line.netAmount = r.netAmount;

      // 物販の請求は原価も持たせて粗利を出す。原価が入っていない明細は 0 のまま
      line.costAmount = roundAway(Number(line.quantity ?? 0) * Number(line.costUnitPrice ?? 0));
      if (line.costAmount === 0) {
        line.costNetAmount = 0;
      } else {
        const purchaseTax = resolvePurchaseTax(taxList, taxes, line.taxCode);
        line.costNetAmount = calculateTax(line.costAmount, purchaseTax, true, 1, mode).netAmount;
      }
    }

    const sum = (key) => inv.lines.reduce((s, l) => s + Number(l[key] ?? 0), 0);
    inv.amount = sum('amount');
    inv.taxAmount = sum('taxAmount');
    inv.netAmount = sum('netAmount');
    inv.costAmount = sum('costAmount');
    inv.costNetAmount = sum('costNetAmount');
    inv.grossProfit = inv.netAmount - inv.costNetAmount;
    inv.marginRate = inv.netAmount === 0 ? 0 : round1(inv.grossProfit * 100 / inv.netAmount);
    return inv;
  }

  /** 得意先の支払条件から入金期日を求める。 */
  async calculateDueDate(partnerCode, invoiceDate) {
    const partner = partnerCode ? await this.master.getPartner(partnerCode) : null;
    return partner ? partnerDueDate(partner, invoiceDate) : endOfNextMonth(invoiceDate);
  }

  /*--- 入力チェック ---*/

  async validate(inv) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    if (!String(inv.title ?? '').trim()) err('件名', '件名を入力してください。');
    if (!String(inv.partnerCode ?? '').trim()) err('得意先', '請求先の得意先を選択してください。');
    if (inv.lines.length === 0) err('明細', '明細を1件以上入力してください。');

    if (inv.dueDate < inv.invoiceDate) {
      err('入金期日', '入金期日は請求日以降の日付にしてください。');
    }
    if (inv.periodFrom && inv.periodTo && inv.periodTo < inv.periodFrom) {
      err('請求対象期間', '終了日は開始日以降の日付にしてください。');
    }

    const accounts = new Map(
      (await this.master.listAccounts(false, true)).map((a) => [a.accountCode, a]));

    for (const l of inv.lines) {
      if (!String(l.itemName ?? '').trim()) err(`明細${l.lineNo}`, '品名を入力してください。');
      if (Number(l.quantity) <= 0) err(`明細${l.lineNo}`, '数量は 0 より大きい値にしてください。');

      if (!String(l.accountCode ?? '').trim()) {
        err(`明細${l.lineNo}`, '売上科目を選択してください。');
        continue;
      }

      const acc = accounts.get(l.accountCode);
      if (!acc) {
        err(`明細${l.lineNo}`, `勘定科目 '${l.accountCode}' が存在しません。`);
        continue;
      }
      if (acc.isControl) {
        err(`明細${l.lineNo}`, `統制勘定 ${acc.accountName} には直接計上できません。`);
      }
      if (acc.accountType !== Codes.TypeRevenue) {
        warn(`明細${l.lineNo}`, `${acc.accountName} は収益科目ではありません。売上仕訳の貸方に計上されます。`);
      }
    }

    if (inv.amount <= 0) err('金額', '請求金額が 0 円です。');

    return issues;
  }

  /*--- 登録・更新 ---*/

  async save(actor, inv) {
    if (inv.invoiceId && inv.status !== Codes.InvDraft) {
      throw new BusinessError(
        `ステータスが「${Codes.InvoiceStatusName(inv.status)}」の請求書は編集できません。`);
    }

    if (inv.invoiceId) await this.#requireEdit(actor, inv.invoiceId);
    await this.recalculate(inv);

    const errors = (await this.validate(inv)).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    const id = await this.db.transaction(async (tx) => {
      const ps = {
        Quote: inv.salesQuotationId ?? null,
        Partner: inv.partnerCode, Dept: inv.deptCode, Title: inv.title,
        Date: inv.invoiceDate, Due: inv.dueDate,
        From: inv.periodFrom || null, To: inv.periodTo || null,
        Amount: inv.amount, Tax: inv.taxAmount, Net: inv.netAmount,
        Cost: inv.costAmount, CostNet: inv.costNetAmount, Gp: inv.grossProfit,
        Remarks: inv.remarks || null, User: actor.userId,
      };

      let invoiceId = inv.invoiceId;

      if (!invoiceId) {
        const no = await nextInvoiceNo(tx, inv.invoiceDate);
        invoiceId = int(await tx.scalar(`
INSERT INTO dbo.t_invoice
 (InvoiceNo, SalesQuotationId, PartnerCode, DeptCode, Title, InvoiceDate, DueDate, PeriodFrom, PeriodTo,
  Amount, TaxAmount, NetAmount, ReceivedAmount, CostAmount, CostNetAmount, GrossProfit,
  Status, Remarks, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.InvoiceId
VALUES (@No, @Quote, @Partner, @Dept, @Title, @Date, @Due, @From, @To,
        @Amount, @Tax, @Net, 0, @Cost, @CostNet, @Gp, @Status, @Remarks, @User, @User);`,
        { ...ps, No: no, Status: Codes.InvDraft }));

        await auditTx(tx, actor, 'INVOICE_CREATED', invoiceId,
          `${no} ${inv.partnerCode} ${yen(inv.amount)}円`);
      } else {
        const cur = await tx.first(
          'SELECT Status, RowVer FROM dbo.t_invoice WITH (UPDLOCK) WHERE InvoiceId = @Id;',
          { Id: invoiceId });
        if (!cur) throw new BusinessError('対象の請求書が見つかりません。');

        if (text(cur.Status) !== Codes.InvDraft) {
          throw new BusinessError(
            `ステータスが「${Codes.InvoiceStatusName(text(cur.Status))}」に変わっています。画面を再表示してください。`);
        }
        if (inv.rowVer && !sameRowVer(cur.RowVer, inv.rowVer)) {
          throw new BusinessError('他の利用者がこの請求書を更新しました。画面を再表示してからやり直してください。');
        }

        await tx.execute(`
UPDATE dbo.t_invoice
SET SalesQuotationId = @Quote, PartnerCode = @Partner, DeptCode = @Dept, Title = @Title,
    InvoiceDate = @Date, DueDate = @Due,
    PeriodFrom = @From, PeriodTo = @To, Amount = @Amount, TaxAmount = @Tax, NetAmount = @Net,
    CostAmount = @Cost, CostNetAmount = @CostNet, GrossProfit = @Gp,
    Remarks = @Remarks, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE InvoiceId = @Id;`, { ...ps, Id: invoiceId });

        await tx.execute('DELETE FROM dbo.t_invoice_line WHERE InvoiceId = @Id;', { Id: invoiceId });
        await auditTx(tx, actor, 'INVOICE_UPDATED', invoiceId, inv.invoiceNo);
      }

      for (const l of inv.lines) {
        await tx.execute(`
INSERT INTO dbo.t_invoice_line
 (InvoiceId, [LineNo], ProductCode, ItemName, Spec, Quantity, UnitName, UnitPrice, Amount,
  CostUnitPrice, CostAmount, CostNetAmount,
  AccountCode, DeptCode, TaxCode, TaxAmount, NetAmount, Remarks)
VALUES (@Id, @No, @Product, @Item, @Spec, @Qty, @Unit, @Price, @Amount,
        @CPrice, @CAmount, @CNet, @Acc, @Dept, @Tax, @TaxAmt, @Net, @Remarks);`, {
          Id: invoiceId, No: l.lineNo, Product: l.productCode || null,
          Item: l.itemName, Spec: l.spec || null,
          Qty: l.quantity, Unit: l.unitName || null, Price: l.unitPrice, Amount: l.amount,
          CPrice: l.costUnitPrice ?? 0, CAmount: l.costAmount ?? 0, CNet: l.costNetAmount ?? 0,
          Acc: l.accountCode, Dept: l.deptCode || inv.deptCode,
          Tax: l.taxCode, TaxAmt: l.taxAmount, Net: l.netAmount, Remarks: l.remarks || null,
        });
      }

      return invoiceId;
    });

    return this.get(id);
  }

  /*--- 発行 (売上・売掛金の計上) ---*/

  /** 請求書を発行し、売上と売掛金の仕訳を起票する。 */
  async issue(actor, invoiceId, post = true) {
    requireAccounting(actor);

    const inv = await this.get(invoiceId);
    if (!inv) throw new BusinessError('対象の請求書が見つかりません。');

    const accReceivable = await this.master.getConfig(Codes.CfgAccReceivable, '1140');
    const accOutputTax = await this.master.getConfig(Codes.CfgAccOutputTax, '2210');

    await this.db.transaction(async (tx) => {
      const head = await loadForUpdate(tx, invoiceId);

      if (head.status !== Codes.InvDraft) {
        throw new BusinessError(
          `ステータスが「${Codes.InvoiceStatusName(head.status)}」の請求書は発行できません。`);
      }
      if (head.journalId) throw new BusinessError('この請求書は既に発行されています。');
      if (inv.lines.length === 0) throw new BusinessError('明細がありません。');

      const journal = buildSalesJournal(inv, accReceivable, accOutputTax);
      const journalId = await createJournal(tx, actor, journal);
      if (post) await postJournal(tx, actor, journalId);

      await tx.execute(`
UPDATE dbo.t_invoice
SET Status = @Status, IssuedAt = SYSDATETIME(), IssuedByUserId = @User, JournalId = @Jid,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE InvoiceId = @Id;`, {
        Id: invoiceId, Status: Codes.InvIssued, User: actor.userId, Jid: journalId,
      });

      await auditTx(tx, actor, 'INVOICE_ISSUED', invoiceId,
        `${inv.invoiceNo} ${inv.partnerName} ${yen(inv.amount)}円 → 仕訳ID ${journalId}`);
    });

    return this.get(invoiceId);
  }

  /** 発行時に起票する仕訳 (画面のプレビュー用)。 */
  async previewSalesJournal(invoiceId) {
    const inv = await this.get(invoiceId);
    if (!inv) throw new BusinessError('対象の請求書が見つかりません。');

    const j = buildSalesJournal(inv,
      await this.master.getConfig(Codes.CfgAccReceivable, '1140'),
      await this.master.getConfig(Codes.CfgAccOutputTax, '2210'));

    const accounts = new Map(
      (await this.master.listAccounts(false, true)).map((a) => [a.accountCode, a.accountName]));
    for (const l of j.lines) l.accountName = accounts.get(l.accountCode) ?? '';

    j.totalDebit = j.lines.filter((l) => l.drCr === Codes.Debit).reduce((s, l) => s + l.amount, 0);
    j.totalCredit = j.lines.filter((l) => l.drCr === Codes.Credit).reduce((s, l) => s + l.amount, 0);
    return j;
  }

  /** 発行を取り消して未発行に戻す。入金がある場合は取り消せない。 */
  async cancelIssue(actor, invoiceId, reason) {
    requireAccounting(actor);
    if (!String(reason ?? '').trim()) throw new BusinessError('発行を取り消す理由を入力してください。');

    await this.db.transaction(async (tx) => {
      const inv = await loadForUpdate(tx, invoiceId);

      if (!OPEN.includes(inv.status)) {
        throw new BusinessError(
          `ステータスが「${Codes.InvoiceStatusName(inv.status)}」の請求書は発行取消できません。`);
      }
      if (inv.receivedAmount > 0) {
        throw new BusinessError('この請求書には入金があります。先に入金を取り消してください。');
      }

      let draftJournalId = null;
      if (inv.journalId) {
        const status = text(await tx.scalar(
          'SELECT Status FROM dbo.t_journal WHERE JournalId = @Id;', { Id: inv.journalId }));

        if (status === Codes.JnlPosted) {
          await reverseJournal(tx, actor, inv.journalId, today(),
            `請求 ${inv.invoiceNo} の発行取消 : ${String(reason).trim()}`);
        } else if (status === Codes.JnlDraft) {
          // C# 版・Java 版と同じく不具合を修正: 伝票の JournalId が外部キーで参照したまま仕訳を消すと
          // FK 違反になるため、参照を外した後 (下の UPDATE の後) に消す。
          draftJournalId = inv.journalId;
        }
      }

      await tx.execute(`
UPDATE dbo.t_invoice
SET Status = @Status, IssuedAt = NULL, IssuedByUserId = NULL, JournalId = NULL,
    Remarks = LEFT(ISNULL(Remarks + N' / ', N'') + @Reason, 500),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE InvoiceId = @Id;`, {
        Id: invoiceId, Status: Codes.InvDraft,
        Reason: `発行取消 : ${String(reason).trim()}`, User: actor.userId,
      });

      if (draftJournalId) {
        await tx.execute('DELETE FROM dbo.t_journal_line WHERE JournalId = @Id;', { Id: draftJournalId });
        await tx.execute('DELETE FROM dbo.t_journal WHERE JournalId = @Id;', { Id: draftJournalId });
      }

      await auditTx(tx, actor, 'INVOICE_ISSUE_CANCELED', invoiceId,
        `${inv.invoiceNo} の発行を取消 : ${String(reason).trim()}`);
    });

    return this.get(invoiceId);
  }

  /** 請求そのものを取り消す (未発行のみ)。 */
  async cancel(actor, invoiceId, reason) {
    if (!String(reason ?? '').trim()) throw new BusinessError('取消理由を入力してください。');

    await this.db.transaction(async (tx) => {
      const inv = await loadForUpdate(tx, invoiceId);
      requireEdit(actor, inv);

      if (inv.status !== Codes.InvDraft) {
        throw new BusinessError(
          `ステータスが「${Codes.InvoiceStatusName(inv.status)}」の請求書は取り消せません。`
          + '先に発行取消を行ってください。');
      }

      await tx.execute(`
UPDATE dbo.t_invoice
SET Status = @Status, Remarks = LEFT(ISNULL(Remarks + N' / ', N'') + @Reason, 500),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE InvoiceId = @Id;`, {
        Id: invoiceId, Status: Codes.InvCanceled,
        Reason: `取消 : ${String(reason).trim()}`, User: actor.userId,
      });

      await auditTx(tx, actor, 'INVOICE_CANCELED', invoiceId,
        `${inv.invoiceNo} を取消 : ${String(reason).trim()}`);
    });

    return this.get(invoiceId);
  }

  async delete(actor, invoiceId) {
    await this.db.transaction(async (tx) => {
      const inv = await loadForUpdate(tx, invoiceId);
      requireEdit(actor, inv);

      if (![Codes.InvDraft, Codes.InvCanceled].includes(inv.status)) {
        throw new BusinessError(
          `ステータスが「${Codes.InvoiceStatusName(inv.status)}」の請求書は削除できません。`);
      }

      await tx.execute('DELETE FROM dbo.t_invoice_line WHERE InvoiceId = @Id;', { Id: invoiceId });
      await tx.execute('DELETE FROM dbo.t_evidence WHERE SourceType = @T AND SourceId = @Id;',
        { T: 'INVOICE', Id: invoiceId });
      await tx.execute('DELETE FROM dbo.t_invoice WHERE InvoiceId = @Id;', { Id: invoiceId });

      await auditTx(tx, actor, 'INVOICE_DELETED', invoiceId, inv.invoiceNo);
    });
  }

  async #requireEdit(actor, invoiceId) {
    const owner = intOrNull(await this.db.scalar(
      'SELECT CreatedByUserId FROM dbo.t_invoice WHERE InvoiceId = @Id;', { Id: invoiceId }));
    if (owner === null) return;
    if (owner === actor.userId || actor.isAccountingStaff) return;
    throw new BusinessError('他の利用者が作成した請求書は編集できません。');
  }

  /** 新規作成用の請求書 (既定値入り)。 */
  async createNew(actor) {
    const invoiceDate = today();
    return {
      invoiceId: 0, invoiceNo: '',
      salesQuotationId: null, salesQuoteNo: null,
      partnerCode: '', deptCode: actor.deptCode, title: '',
      invoiceDate, dueDate: endOfNextMonth(invoiceDate),
      periodFrom: null, periodTo: null,
      amount: 0, taxAmount: 0, netAmount: 0, receivedAmount: 0,
      costAmount: 0, costNetAmount: 0, grossProfit: 0, marginRate: 0,
      status: Codes.InvDraft, statusName: Codes.InvoiceStatusName(Codes.InvDraft),
      remarks: '', rowVer: null, isEditable: true, isOpen: false,
      outstandingAmount: 0, isOverdue: false,
      lines: [],
    };
  }
}

/*--- 売上仕訳 ---*/

function buildSalesJournal(inv, accReceivable, accOutputTax) {
  const lines = [];

  /*--- 借方 : 売掛金 (税込) ---*/
  lines.push({
    drCr: Codes.Debit,
    accountCode: accReceivable,
    deptCode: Codes.DeptCommon,
    partnerCode: inv.partnerCode,
    amount: inv.amount,
    taxAmount: 0,
    description: `${inv.partnerName} 請求 ${inv.invoiceNo}`,
  });

  /*--- 貸方 : 売上 (売上科目 × 部門で集約) ---*/
  const groups = new Map();
  for (const l of inv.lines) {
    const key = `${l.accountCode}|${l.deptCode}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(l);
  }

  for (const key of [...groups.keys()].sort()) {
    const g = groups.get(key);
    const [accountCode, deptCode] = key.split('|');
    const amount = g.reduce((s, l) => s + l.netAmount, 0);
    if (amount === 0) continue;

    const taxCodes = [...new Set(g.map((l) => l.taxCode))];
    lines.push({
      drCr: Codes.Credit,
      accountCode,
      deptCode,
      partnerCode: inv.partnerCode,
      amount,
      taxCode: taxCodes.length === 1 ? taxCodes[0] : null,
      taxAmount: g.reduce((s, l) => s + l.taxAmount, 0),
      description: shorten([...new Set(g.map((l) => l.itemName))].join(' / '), 200),
    });
  }

  /*--- 貸方 : 仮受消費税等 ---*/
  if (inv.taxAmount > 0) {
    lines.push({
      drCr: Codes.Credit,
      accountCode: accOutputTax,
      deptCode: Codes.DeptCommon,
      amount: inv.taxAmount,
      taxAmount: 0,
      description: `請求 ${inv.invoiceNo} 消費税`,
    });
  }

  return {
    journalDate: inv.invoiceDate,
    journalType: Codes.JnlNormal,
    description: `売上計上 ${inv.invoiceNo} ${inv.title} (${inv.partnerName})`,
    status: Codes.JnlDraft,
    sourceType: 'INVOICE',
    sourceId: inv.invoiceId,
    taxCalcMode: TaxCodes.CalcLine,
    taxAdjustment: 0,
    lines,
  };
}

/*--- 補助 ---*/

/** 発行・発行取消は経理とシステム管理者のみ。 */
function requireAccounting(actor) {
  if (!actor.isAccountingStaff) {
    throw new BusinessError('請求書を発行する権限がありません。経理担当者に依頼してください。');
  }
}

/** 作成した本人・経理・システム管理者が編集できる。 */
function requireEdit(actor, inv) {
  if (inv.createdByUserId === actor.userId || actor.isAccountingStaff) return;
  throw new BusinessError('他の利用者が作成した請求書は編集できません。');
}

/**
 * 原価の税抜額を求めるための税区分。売上の税区分と同じ税率の課税仕入区分を使う。
 * 見つからなければ売上の区分をそのまま使う (税率が同じなら税抜額は変わらない)。
 */
function resolvePurchaseTax(taxList, taxes, salesTaxCode) {
  const sales = taxes.get(salesTaxCode);
  if (!sales) return { taxRate: 0, isDeductible: false };

  return taxList
    .filter((t) => t.taxType === TaxCodes.TypePurchase && t.taxRate === sales.taxRate)
    .sort((a, b) => a.taxCode.localeCompare(b.taxCode))[0] ?? sales;
}

async function loadForUpdate(tx, invoiceId) {
  const r = await tx.first(`
SELECT InvoiceId, InvoiceNo, Status, Amount, ReceivedAmount, JournalId, CreatedByUserId
FROM dbo.t_invoice WITH (UPDLOCK) WHERE InvoiceId = @Id;`, { Id: invoiceId });
  if (!r) throw new BusinessError('対象の請求書が見つかりません。');

  return {
    invoiceId: int(r.InvoiceId),
    invoiceNo: text(r.InvoiceNo),
    status: text(r.Status),
    amount: num(r.Amount),
    receivedAmount: num(r.ReceivedAmount),
    journalId: intOrNull(r.JournalId),
    createdByUserId: int(r.CreatedByUserId),
  };
}

async function auditTx(tx, actor, eventType, invoiceId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'INVOICE', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(invoiceId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function roundAway(v) {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function shorten(s, max) {
  const t = String(s ?? '');
  return t.length <= max ? t : t.slice(0, max);
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}
