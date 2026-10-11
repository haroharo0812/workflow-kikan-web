/**
 * 発注。C# 版の PurchaseOrderService に対応する。
 *
 * 承認済みの申請 (と採用した見積) を根拠に発注を確定し、
 * 検収すると費用の仕訳を起票して取引先への債務を作る。
 */

import { buf, dateOnly, dateTime, int, intOrNull, num, str, text, today, sameRowVer } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { partnerDueDate } from '../lib/dates.js';
import { BusinessError } from '../lib/errors.js';
import { nextOrderNo, nextPayableNo } from './numbering.js';
import { calculateTax, findTransitionRate, parseRounding } from './tax.js';
import { createJournal, postJournal, reverseJournal } from './journal.js';

const SELECT = `
SELECT o.PurchaseOrderId, o.OrderNo, o.RequestId, gr.RequestNo, gr.Status AS RequestStatus,
       o.QuotationId, q.QuotationNo, o.SalesQuotationId, sq.QuoteNo AS SalesQuoteNo,
       o.PartnerCode, p.PartnerName, o.DeptCode, d.DeptName,
       o.Title, o.OrderDate, o.DeliveryDate, o.DeliveryPlace, o.PaymentTerms,
       o.Amount, o.TaxAmount, o.NetAmount, o.DeductibleTax, o.NonDeductibleTax, o.Status,
       o.OrderedAt, o.OrderedByUserId, ou.UserName AS OrderedByName,
       o.ReceivedDate, o.ReceivedByUserId, ru.UserName AS ReceivedByName, o.ReceiptNote,
       o.JournalId, j.JournalNo, o.PayableId, pa.PayableNo, o.Remarks,
       o.CreatedAt, o.CreatedByUserId, o.UpdatedAt, o.UpdatedByUserId, o.RowVer
FROM dbo.t_purchase_order o
INNER JOIN dbo.m_partner p ON p.PartnerCode = o.PartnerCode
INNER JOIN dbo.m_department d ON d.DeptCode = o.DeptCode
LEFT JOIN dbo.t_general_request gr ON gr.RequestId = o.RequestId
LEFT JOIN dbo.t_quotation q ON q.QuotationId = o.QuotationId
LEFT JOIN dbo.t_sales_quotation sq ON sq.SalesQuotationId = o.SalesQuotationId
LEFT JOIN dbo.m_user ou ON ou.UserId = o.OrderedByUserId
LEFT JOIN dbo.m_user ru ON ru.UserId = o.ReceivedByUserId
LEFT JOIN dbo.t_journal j ON j.JournalId = o.JournalId
LEFT JOIN dbo.t_payable pa ON pa.PayableId = o.PayableId`;

const LINE_SELECT = `
SELECT l.OrderLineId, l.PurchaseOrderId, l.[LineNo], l.ProductCode, l.ItemName, l.Spec,
       l.Quantity, l.UnitName, l.UnitPrice, l.Amount, l.AccountCode, a.AccountName,
       l.DeptCode, l.TaxCode, l.TaxAmount, l.NetAmount, l.DeductibleTax, l.NonDeductibleTax, l.Remarks
FROM dbo.t_purchase_order_line l
INNER JOIN dbo.m_account a ON a.AccountCode = l.AccountCode`;

function shape(r) {
  const status = text(r.Status);
  const netAmount = num(r.NetAmount);
  const nonDeductibleTax = num(r.NonDeductibleTax);

  return {
    purchaseOrderId: int(r.PurchaseOrderId),
    orderNo: text(r.OrderNo),
    requestId: intOrNull(r.RequestId),
    requestNo: str(r.RequestNo),
    requestStatus: str(r.RequestStatus),
    quotationId: intOrNull(r.QuotationId),
    quotationNo: str(r.QuotationNo),
    salesQuotationId: intOrNull(r.SalesQuotationId),
    salesQuoteNo: str(r.SalesQuoteNo),
    partnerCode: text(r.PartnerCode),
    partnerName: str(r.PartnerName),
    deptCode: text(r.DeptCode),
    deptName: str(r.DeptName),
    title: text(r.Title),
    orderDate: dateOnly(r.OrderDate),
    deliveryDate: dateOnly(r.DeliveryDate),
    deliveryPlace: str(r.DeliveryPlace),
    paymentTerms: str(r.PaymentTerms),
    amount: num(r.Amount),
    taxAmount: num(r.TaxAmount),
    netAmount,
    deductibleTax: num(r.DeductibleTax),
    nonDeductibleTax,
    expenseCharge: netAmount + nonDeductibleTax,
    status,
    statusName: Codes.OrderStatusName(status),
    orderedAt: dateTime(r.OrderedAt),
    orderedByUserId: intOrNull(r.OrderedByUserId),
    orderedByName: str(r.OrderedByName),
    receivedDate: dateOnly(r.ReceivedDate),
    receivedByUserId: intOrNull(r.ReceivedByUserId),
    receivedByName: str(r.ReceivedByName),
    receiptNote: str(r.ReceiptNote),
    journalId: intOrNull(r.JournalId),
    journalNo: str(r.JournalNo),
    payableId: intOrNull(r.PayableId),
    payableNo: str(r.PayableNo),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
    isEditable: status === Codes.PoDraft,
    canReceive: status === Codes.PoOrdered,
    lines: [],
  };
}

function shapeLine(r) {
  const netAmount = num(r.NetAmount);
  const nonDeductibleTax = num(r.NonDeductibleTax);
  return {
    orderLineId: int(r.OrderLineId),
    purchaseOrderId: int(r.PurchaseOrderId),
    lineNo: int(r.LineNo),
    productCode: str(r.ProductCode),
    itemName: text(r.ItemName),
    spec: str(r.Spec),
    quantity: num(r.Quantity),
    unitName: str(r.UnitName),
    unitPrice: num(r.UnitPrice),
    amount: num(r.Amount),
    accountCode: text(r.AccountCode),
    accountName: str(r.AccountName),
    deptCode: text(r.DeptCode),
    taxCode: text(r.TaxCode),
    taxAmount: num(r.TaxAmount),
    netAmount,
    deductibleTax: num(r.DeductibleTax),
    nonDeductibleTax,
    expenseCharge: netAmount + nonDeductibleTax,
    remarks: str(r.Remarks),
  };
}

export class PurchaseOrderService {
  constructor(db, audit, master, quotation) {
    this.db = db;
    this.audit = audit;
    this.master = master;
    this.quotation = quotation;
  }

  /*--- 参照 ---*/

  async get(orderId, withLines = true) {
    const row = await this.db.first(`${SELECT} WHERE o.PurchaseOrderId = @Id;`, { Id: orderId });
    if (!row) return null;

    const o = shape(row);
    if (withLines) o.lines = await this.listLines(orderId);
    return o;
  }

  async listLines(orderId) {
    const rows = await this.db.query(
      `${LINE_SELECT} WHERE l.PurchaseOrderId = @Id ORDER BY l.[LineNo];`, { Id: orderId });
    return rows.map(shapeLine);
  }

  async listByRequest(requestId) {
    const rows = await this.db.query(
      `${SELECT} WHERE o.RequestId = @Id ORDER BY o.OrderDate, o.OrderNo;`, { Id: requestId });
    return rows.map(shape);
  }

  async search(f = {}) {
    const rows = await this.db.query(`${SELECT}
WHERE (@From IS NULL OR o.OrderDate >= @From)
  AND (@To IS NULL OR o.OrderDate <= @To)
  AND (@Status IS NULL OR o.Status = @Status)
  AND (@Partner IS NULL OR o.PartnerCode = @Partner)
  AND (@RequestId IS NULL OR o.RequestId = @RequestId)
  AND (@CreatedBy IS NULL OR o.CreatedByUserId = @CreatedBy)
  AND (@Keyword IS NULL OR o.Title LIKE @Keyword OR o.OrderNo LIKE @Keyword OR p.PartnerName LIKE @Keyword)
ORDER BY o.OrderDate DESC, o.OrderNo DESC;`, {
      From: f.from || null, To: f.to || null, Status: f.status || null,
      Partner: f.partnerCode || null, RequestId: f.requestId ?? null,
      CreatedBy: f.createdByUserId ?? null,
      Keyword: f.keyword ? `%${String(f.keyword).trim()}%` : null,
    });
    return rows.map(shape);
  }

  /*--- 見積からの発注作成 ---*/

  /** 採用した見積を引き写した発注 (未保存) を作る。計上科目は既定値を入れておく。 */
  async createFromQuotation(actor, quotationId, defaultAccountCode) {
    const q = await this.quotation.get(quotationId);
    if (!q) throw new BusinessError('対象の見積が見つかりません。');

    if (q.status !== Codes.QuoAdopted) {
      throw new BusinessError(
        `「${q.statusName}」の見積からは発注できません。先に採用してください。`);
    }

    let deptCode = actor.deptCode;
    if (q.requestId) {
      const d = str(await this.db.scalar(
        'SELECT DeptCode FROM dbo.t_general_request WHERE RequestId = @Id;', { Id: q.requestId }));
      if (d) deptCode = d;
    }

    const orderDate = today();
    const order = {
      purchaseOrderId: 0,
      orderNo: '',
      requestId: q.requestId,
      requestNo: q.requestNo,
      requestStatus: q.requestStatus,
      quotationId: q.quotationId,
      quotationNo: q.quotationNo,
      salesQuotationId: null,
      partnerCode: q.partnerCode,
      partnerName: q.partnerName,
      deptCode,
      title: q.title,
      orderDate,
      deliveryDate: q.deliveryDays ? addDaysIso(orderDate, q.deliveryDays) : null,
      deliveryPlace: null,
      paymentTerms: q.paymentTerms,
      status: Codes.PoDraft,
      remarks: `見積 ${q.quotationNo} より作成`,
      lines: q.lines.map((l) => ({
        lineNo: l.lineNo,
        productCode: null,
        itemName: l.itemName,
        spec: l.spec,
        quantity: l.quantity,
        unitName: l.unitName,
        unitPrice: l.unitPrice,
        amount: l.amount,
        accountCode: defaultAccountCode,
        deptCode,
        taxCode: l.taxCode,
        remarks: l.remarks,
      })),
    };

    await this.recalculate(order);
    return order;
  }

  /*--- 金額の再計算 ---*/

  async recalculate(o) {
    const taxes = new Map((await this.master.listTaxClasses(false)).map((t) => [t.taxCode, t]));
    const mode = parseRounding(await this.master.getConfig(Codes.CfgTaxRounding, 'FLOOR'));
    const rate = findTransitionRate(await this.master.listInvoiceTransitions(), o.orderDate);
    const partner = o.partnerCode ? await this.master.getPartner(o.partnerCode) : null;
    const hasInvoiceReg = partner?.hasInvoiceReg ?? false;

    let no = 1;
    for (const line of o.lines) {
      line.lineNo = no++;
      line.amount = roundAway(Number(line.quantity ?? 0) * Number(line.unitPrice ?? 0));

      const tax = taxes.get(line.taxCode);
      if (!tax) throw new BusinessError(`税区分 '${line.taxCode}' が存在しません。`);

      const r = calculateTax(line.amount, tax, hasInvoiceReg, rate, mode);
      line.taxAmount = r.taxAmount;
      line.netAmount = r.netAmount;
      line.deductibleTax = r.deductibleTax;
      line.nonDeductibleTax = r.nonDeductibleTax;
      line.expenseCharge = r.netAmount + r.nonDeductibleTax;
    }

    const sum = (key) => o.lines.reduce((s, l) => s + Number(l[key] ?? 0), 0);
    o.amount = sum('amount');
    o.taxAmount = sum('taxAmount');
    o.netAmount = sum('netAmount');
    o.deductibleTax = sum('deductibleTax');
    o.nonDeductibleTax = sum('nonDeductibleTax');
    o.expenseCharge = o.netAmount + o.nonDeductibleTax;
    return o;
  }

  /*--- 入力チェック ---*/

  /** 申請への紐づけが必須になる金額 (システム設定)。 */
  async requestRequiredAmount() {
    const v = await this.master.getConfig(Codes.CfgOrderRequestRequired, '100000');
    const n = Number(v);
    return Number.isFinite(n) ? n : 100000;
  }

  async validate(o) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    if (!String(o.title ?? '').trim()) err('件名', '件名を入力してください。');
    if (!String(o.partnerCode ?? '').trim()) err('取引先', '発注先を選択してください。');
    if (o.lines.length === 0) err('明細', '明細を1件以上入力してください。');

    if (o.deliveryDate && o.deliveryDate < o.orderDate) {
      err('納期', '納期は発注日以降の日付にしてください。');
    }

    const accounts = new Map(
      (await this.master.listAccounts(false, true)).map((a) => [a.accountCode, a]));

    for (const l of o.lines) {
      if (!String(l.itemName ?? '').trim()) err(`明細${l.lineNo}`, '品名を入力してください。');
      if (Number(l.quantity) <= 0) err(`明細${l.lineNo}`, '数量は 0 より大きい値にしてください。');

      if (!String(l.accountCode ?? '').trim()) {
        err(`明細${l.lineNo}`, '計上科目を選択してください。');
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
      if ([Codes.TypeLiability, Codes.TypeEquity, Codes.TypeRevenue].includes(acc.accountType)) {
        warn(`明細${l.lineNo}`,
          `${acc.accountName} は費用・資産科目ではありません。検収仕訳の借方に計上されます。`);
      }
    }

    if (o.amount <= 0) err('金額', '発注金額が 0 円です。');

    const partner = o.partnerCode ? await this.master.getPartner(o.partnerCode) : null;
    if (partner && !partner.hasInvoiceReg && o.nonDeductibleTax > 0) {
      warn('インボイス',
        `${partner.partnerName} は適格請求書発行事業者ではないため、`
        + `消費税 ${yen(o.nonDeductibleTax)} 円は控除できず費用に算入されます。`);
    }

    return issues;
  }

  /*--- 登録・更新 ---*/

  async save(actor, o) {
    if (o.purchaseOrderId && o.status !== Codes.PoDraft) {
      throw new BusinessError(
        `ステータスが「${Codes.OrderStatusName(o.status)}」の発注は編集できません。`);
    }

    if (o.purchaseOrderId) await this.#requireEdit(actor, o.purchaseOrderId);
    await this.recalculate(o);

    const errors = (await this.validate(o)).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    const id = await this.db.transaction(async (tx) => {
      let orderId = o.purchaseOrderId;

      if (!orderId) {
        const no = await nextOrderNo(tx, o.orderDate);
        orderId = int(await tx.scalar(`
INSERT INTO dbo.t_purchase_order
 (OrderNo, RequestId, QuotationId, SalesQuotationId, PartnerCode, DeptCode, Title, OrderDate, DeliveryDate,
  DeliveryPlace, PaymentTerms, Amount, TaxAmount, NetAmount, DeductibleTax, NonDeductibleTax,
  Status, Remarks, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.PurchaseOrderId
VALUES (@No, @Req, @Quo, @SQuo, @Partner, @Dept, @Title, @Date, @Delivery, @Place, @Terms,
        @Amount, @Tax, @Net, @DTax, @NDTax, @Status, @Remarks, @User, @User);`, {
          No: no, Req: o.requestId ?? null, Quo: o.quotationId ?? null,
          SQuo: o.salesQuotationId ?? null, Partner: o.partnerCode, Dept: o.deptCode,
          Title: o.title, Date: o.orderDate, Delivery: o.deliveryDate || null,
          Place: o.deliveryPlace || null, Terms: o.paymentTerms || null,
          Amount: o.amount, Tax: o.taxAmount, Net: o.netAmount,
          DTax: o.deductibleTax, NDTax: o.nonDeductibleTax,
          Status: Codes.PoDraft, Remarks: o.remarks || null, User: actor.userId,
        }));

        await auditTx(tx, actor, 'ORDER_CREATED', orderId,
          `${no} ${o.partnerCode} ${yen(o.amount)}円`);
      } else {
        const cur = await tx.first(
          'SELECT Status, RowVer FROM dbo.t_purchase_order WITH (UPDLOCK) WHERE PurchaseOrderId = @Id;',
          { Id: orderId });
        if (!cur) throw new BusinessError('対象の発注が見つかりません。');

        if (text(cur.Status) !== Codes.PoDraft) {
          throw new BusinessError(
            `ステータスが「${Codes.OrderStatusName(text(cur.Status))}」に変わっています。画面を再表示してください。`);
        }
        if (o.rowVer && !sameRowVer(cur.RowVer, o.rowVer)) {
          throw new BusinessError('他の利用者がこの発注を更新しました。画面を再表示してからやり直してください。');
        }

        await tx.execute(`
UPDATE dbo.t_purchase_order
SET RequestId = @Req, QuotationId = @Quo, SalesQuotationId = @SQuo,
    PartnerCode = @Partner, DeptCode = @Dept, Title = @Title,
    OrderDate = @Date, DeliveryDate = @Delivery, DeliveryPlace = @Place, PaymentTerms = @Terms,
    Amount = @Amount, TaxAmount = @Tax, NetAmount = @Net, DeductibleTax = @DTax,
    NonDeductibleTax = @NDTax, Remarks = @Remarks,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE PurchaseOrderId = @Id;`, {
          Id: orderId, Req: o.requestId ?? null, Quo: o.quotationId ?? null,
          SQuo: o.salesQuotationId ?? null, Partner: o.partnerCode, Dept: o.deptCode,
          Title: o.title, Date: o.orderDate, Delivery: o.deliveryDate || null,
          Place: o.deliveryPlace || null, Terms: o.paymentTerms || null,
          Amount: o.amount, Tax: o.taxAmount, Net: o.netAmount,
          DTax: o.deductibleTax, NDTax: o.nonDeductibleTax,
          Remarks: o.remarks || null, User: actor.userId,
        });

        await tx.execute(
          'DELETE FROM dbo.t_purchase_order_line WHERE PurchaseOrderId = @Id;', { Id: orderId });
        await auditTx(tx, actor, 'ORDER_UPDATED', orderId, o.orderNo);
      }

      for (const l of o.lines) {
        await tx.execute(`
INSERT INTO dbo.t_purchase_order_line
 (PurchaseOrderId, [LineNo], ProductCode, ItemName, Spec, Quantity, UnitName, UnitPrice, Amount,
  AccountCode, DeptCode, TaxCode, TaxAmount, NetAmount, DeductibleTax, NonDeductibleTax, Remarks)
VALUES (@Id, @No, @Product, @Item, @Spec, @Qty, @Unit, @Price, @Amount, @Acc, @Dept, @Tax,
        @TaxAmt, @Net, @DTax, @NDTax, @Remarks);`, {
          Id: orderId, No: l.lineNo, Product: l.productCode || null,
          Item: l.itemName, Spec: l.spec || null,
          Qty: l.quantity, Unit: l.unitName || null, Price: l.unitPrice, Amount: l.amount,
          Acc: l.accountCode, Dept: l.deptCode || o.deptCode, Tax: l.taxCode,
          TaxAmt: l.taxAmount, Net: l.netAmount,
          DTax: l.deductibleTax, NDTax: l.nonDeductibleTax, Remarks: l.remarks || null,
        });
      }

      return orderId;
    });

    return this.get(id);
  }

  /*--- 発注確定 ---*/

  /** 発注を確定する。一定金額以上は承認済みの申請への紐づけを求める。 */
  async placeOrder(actor, orderId) {
    requireBuyer(actor);
    const threshold = await this.requestRequiredAmount();

    await this.db.transaction(async (tx) => {
      const o = await loadForUpdate(tx, orderId);

      if (o.status !== Codes.PoDraft) {
        throw new BusinessError(
          `ステータスが「${Codes.OrderStatusName(o.status)}」の発注は確定できません。`);
      }
      if (o.amount <= 0) throw new BusinessError('発注金額が 0 円です。明細を確認してください。');

      if (o.requestId) {
        const status = text(await tx.scalar(
          'SELECT Status FROM dbo.t_general_request WHERE RequestId = @Id;', { Id: o.requestId }));
        if (!status) throw new BusinessError('紐づけ先の申請が見つかりません。');
        if (status !== Codes.ReqApproved) {
          throw new BusinessError(
            `根拠となる申請が「${Codes.RequestStatusName(status)}」です。承認済みの申請でなければ発注できません。`);
        }
      } else if (o.salesQuotationId) {
        // 物販 : 受注した販売見積が発注の根拠になる (仕入は受注に対する手配のため)
        const sqStatus = text(await tx.scalar(
          'SELECT Status FROM dbo.t_sales_quotation WHERE SalesQuotationId = @Id;',
          { Id: o.salesQuotationId }));
        if (!sqStatus) throw new BusinessError('紐づけ先の販売見積が見つかりません。');
        if (sqStatus !== Codes.SqAccepted) {
          throw new BusinessError(
            `根拠となる販売見積が「${Codes.SalesQuoteStatusName(sqStatus)}」です。`
            + '受注した見積からでなければ発注できません。');
        }
      } else if (o.amount >= threshold) {
        throw new BusinessError(
          `${yen(threshold)} 円以上の発注には、承認済みの申請への紐づけが必要です。\n`
          + '購買申請・稟議申請を作成して承認を得てから、発注に紐づけてください。');
      }

      if (o.quotationId) {
        const qStatus = text(await tx.scalar(
          'SELECT Status FROM dbo.t_quotation WHERE QuotationId = @Id;', { Id: o.quotationId }));
        if (qStatus && qStatus !== Codes.QuoAdopted) {
          throw new BusinessError(
            `紐づけた見積が「${Codes.QuotationStatusName(qStatus)}」です。採用した見積から発注してください。`);
        }
      }

      await tx.execute(`
UPDATE dbo.t_purchase_order
SET Status = @Status, OrderedAt = SYSDATETIME(), OrderedByUserId = @User,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE PurchaseOrderId = @Id;`,
        { Id: orderId, Status: Codes.PoOrdered, User: actor.userId });

      await auditTx(tx, actor, 'ORDER_PLACED', orderId,
        `${o.orderNo} を発注確定 (${yen(o.amount)}円)`);
    });

    return this.get(orderId);
  }

  /** 発注確定を取り消し、未発注に戻す。 */
  async withdrawOrder(actor, orderId, reason) {
    requireBuyer(actor);
    if (!String(reason ?? '').trim()) throw new BusinessError('発注を取り消す理由を入力してください。');

    await this.db.transaction(async (tx) => {
      const o = await loadForUpdate(tx, orderId);
      if (o.status !== Codes.PoOrdered) {
        throw new BusinessError(
          `ステータスが「${Codes.OrderStatusName(o.status)}」の発注は取り消せません。`);
      }

      await tx.execute(`
UPDATE dbo.t_purchase_order
SET Status = @Status, OrderedAt = NULL, OrderedByUserId = NULL,
    Remarks = LEFT(ISNULL(Remarks + N' / ', N'') + @Reason, 500),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE PurchaseOrderId = @Id;`, {
        Id: orderId, Status: Codes.PoDraft,
        Reason: `発注取消 : ${String(reason).trim()}`, User: actor.userId,
      });

      await auditTx(tx, actor, 'ORDER_WITHDRAWN', orderId,
        `${o.orderNo} の発注確定を取消 : ${String(reason).trim()}`);
    });

    return this.get(orderId);
  }

  /*--- 検収 (費用計上) ---*/

  /** 検収する。検収日を計上日として費用の仕訳を起票し、取引先への債務を登録する。 */
  async receive(actor, orderId, receivedDate, note, post = true) {
    requireBuyer(actor);

    const order = await this.get(orderId);
    if (!order) throw new BusinessError('対象の発注が見つかりません。');

    const partner = await this.master.getPartner(order.partnerCode);
    const accInputTax = await this.master.getConfig(Codes.CfgAccInputTax, '1210');
    const accPayable = await this.master.getConfig(Codes.CfgAccPayableOther, '2120');

    await this.db.transaction(async (tx) => {
      const head = await loadForUpdate(tx, orderId);

      if (head.status !== Codes.PoOrdered) {
        throw new BusinessError(
          `ステータスが「${Codes.OrderStatusName(head.status)}」の発注は検収できません。`
          + '発注確定してから検収してください。');
      }
      if (head.journalId) throw new BusinessError('この発注は既に検収済みです。');
      if (order.lines.length === 0) throw new BusinessError('明細がありません。');
      if (receivedDate < order.orderDate) {
        throw new BusinessError('検収日は発注日以降の日付にしてください。');
      }

      const journal = buildReceiptJournal(order, receivedDate, accInputTax, accPayable);
      const journalId = await createJournal(tx, actor, journal);
      if (post) await postJournal(tx, actor, journalId);

      /*--- 債務 (取引先への未払) ---*/
      const dueDate = partnerDueDate(partner, receivedDate);
      const payableNo = await nextPayableNo(tx, receivedDate);

      const payableId = int(await tx.scalar(`
INSERT INTO dbo.t_payable
 (PayableNo, PayeeType, PayeeUserId, PayeePartnerCode, SourceType, SourceId,
  AccountCode, DueDate, Amount, PaidAmount, Status, Description)
OUTPUT INSERTED.PayableId
VALUES (@No, @Type, NULL, @Partner, @SrcType, @SrcId, @Acc, @Due, @Amount, 0, @Status, @Desc);`, {
        No: payableNo, Type: Codes.PayeePartner, Partner: order.partnerCode,
        SrcType: 'PURCHASE_ORDER', SrcId: orderId, Acc: accPayable,
        Due: dueDate, Amount: order.amount, Status: Codes.PayableOpen,
        Desc: `発注 ${order.orderNo} ${order.title}`,
      }));

      await tx.execute(`
UPDATE dbo.t_purchase_order
SET Status = @Status, ReceivedDate = @Date, ReceivedByUserId = @User, ReceiptNote = @Note,
    JournalId = @Jid, PayableId = @Pid, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE PurchaseOrderId = @Id;`, {
        Id: orderId, Status: Codes.PoReceived, Date: receivedDate,
        User: actor.userId, Note: note || null, Jid: journalId, Pid: payableId,
      });

      await auditTx(tx, actor, 'ORDER_RECEIVED', orderId,
        `${order.orderNo} を検収 (計上日 ${receivedDate}) → 仕訳ID ${journalId} / 債務 ${payableNo}`);
    });

    return this.get(orderId);
  }

  /** 検収時に起票する仕訳 (画面のプレビュー用)。 */
  async previewReceiptJournal(orderId, receivedDate) {
    const order = await this.get(orderId);
    if (!order) throw new BusinessError('対象の発注が見つかりません。');

    const j = buildReceiptJournal(order, receivedDate,
      await this.master.getConfig(Codes.CfgAccInputTax, '1210'),
      await this.master.getConfig(Codes.CfgAccPayableOther, '2120'));

    const accounts = new Map(
      (await this.master.listAccounts(false, true)).map((a) => [a.accountCode, a.accountName]));
    for (const l of j.lines) l.accountName = accounts.get(l.accountCode) ?? '';

    j.totalDebit = j.lines.filter((l) => l.drCr === Codes.Debit).reduce((s, l) => s + l.amount, 0);
    j.totalCredit = j.lines.filter((l) => l.drCr === Codes.Credit).reduce((s, l) => s + l.amount, 0);
    return j;
  }

  /**
   * 検収を取り消す。仕訳が転記済みなら赤伝を作り、未払のままの債務は取り消す。
   * 支払済み・一部支払済みの債務がある場合は取り消せない。
   */
  async cancelReceipt(actor, orderId, reason) {
    requireBuyer(actor);
    if (!String(reason ?? '').trim()) throw new BusinessError('検収を取り消す理由を入力してください。');

    await this.db.transaction(async (tx) => {
      const o = await loadForUpdate(tx, orderId);

      if (o.status !== Codes.PoReceived) {
        throw new BusinessError(
          `ステータスが「${Codes.OrderStatusName(o.status)}」の発注は検収取消できません。`);
      }

      if (o.payableId) {
        const p = await tx.first(
          'SELECT PaidAmount, Status FROM dbo.t_payable WITH (UPDLOCK) WHERE PayableId = @Id;',
          { Id: o.payableId });

        if (p) {
          if (num(p.PaidAmount) > 0) {
            throw new BusinessError(
              'この発注の債務は既に支払われています。支払を取り消してから検収取消してください。');
          }
          await tx.execute('UPDATE dbo.t_payable SET Status = @Status WHERE PayableId = @Id;',
            { Status: Codes.PayableCanceled, Id: o.payableId });
        }
      }

      let draftJournalId = null;
      if (o.journalId) {
        const status = text(await tx.scalar(
          'SELECT Status FROM dbo.t_journal WHERE JournalId = @Id;', { Id: o.journalId }));

        if (status === Codes.JnlPosted) {
          await reverseJournal(tx, actor, o.journalId, today(),
            `発注 ${o.orderNo} の検収取消 : ${String(reason).trim()}`);
        } else if (status === Codes.JnlDraft) {
          // C# 版・Java 版と同じく不具合を修正: 伝票の JournalId が外部キーで参照したまま仕訳を消すと
          // FK 違反になるため、参照を外した後 (下の UPDATE の後) に消す。
          draftJournalId = o.journalId;
        }
      }

      await tx.execute(`
UPDATE dbo.t_purchase_order
SET Status = @Status, ReceivedDate = NULL, ReceivedByUserId = NULL,
    JournalId = NULL, PayableId = NULL,
    ReceiptNote = LEFT(ISNULL(ReceiptNote + N' / ', N'') + @Reason, 300),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE PurchaseOrderId = @Id;`, {
        Id: orderId, Status: Codes.PoOrdered,
        Reason: `検収取消 : ${String(reason).trim()}`, User: actor.userId,
      });

      if (draftJournalId) {
        await tx.execute('DELETE FROM dbo.t_journal_line WHERE JournalId = @Id;', { Id: draftJournalId });
        await tx.execute('DELETE FROM dbo.t_journal WHERE JournalId = @Id;', { Id: draftJournalId });
      }

      await auditTx(tx, actor, 'ORDER_RECEIPT_CANCELED', orderId,
        `${o.orderNo} の検収を取消 : ${String(reason).trim()}`);
    });

    return this.get(orderId);
  }

  /*--- 取消・削除 ---*/

  /** 発注そのものを取り消す (検収前のみ)。 */
  async cancel(actor, orderId, reason) {
    requireBuyer(actor);
    if (!String(reason ?? '').trim()) throw new BusinessError('取消理由を入力してください。');

    await this.db.transaction(async (tx) => {
      const o = await loadForUpdate(tx, orderId);

      if (o.status === Codes.PoReceived) {
        throw new BusinessError('検収済みの発注は取り消せません。先に検収取消を行ってください。');
      }
      if (o.status === Codes.PoCanceled) throw new BusinessError('この発注は既に取消済みです。');

      await tx.execute(`
UPDATE dbo.t_purchase_order
SET Status = @Status, Remarks = LEFT(ISNULL(Remarks + N' / ', N'') + @Reason, 500),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE PurchaseOrderId = @Id;`, {
        Id: orderId, Status: Codes.PoCanceled,
        Reason: `取消 : ${String(reason).trim()}`, User: actor.userId,
      });

      await auditTx(tx, actor, 'ORDER_CANCELED', orderId,
        `${o.orderNo} を取消 : ${String(reason).trim()}`);
    });

    return this.get(orderId);
  }

  async delete(actor, orderId) {
    await this.db.transaction(async (tx) => {
      const o = await loadForUpdate(tx, orderId);

      if (o.createdByUserId !== actor.userId && !actor.isAccountingStaff) {
        throw new BusinessError('他の利用者が作成した発注は編集できません。');
      }
      if (![Codes.PoDraft, Codes.PoCanceled].includes(o.status)) {
        throw new BusinessError(
          `ステータスが「${Codes.OrderStatusName(o.status)}」の発注は削除できません。`);
      }

      await tx.execute(
        'DELETE FROM dbo.t_purchase_order_line WHERE PurchaseOrderId = @Id;', { Id: orderId });
      await tx.execute('DELETE FROM dbo.t_evidence WHERE SourceType = @T AND SourceId = @Id;',
        { T: 'PURCHASE_ORDER', Id: orderId });
      await tx.execute('DELETE FROM dbo.t_purchase_order WHERE PurchaseOrderId = @Id;', { Id: orderId });

      await auditTx(tx, actor, 'ORDER_DELETED', orderId, o.orderNo);
    });
  }

  async #requireEdit(actor, orderId) {
    const owner = intOrNull(await this.db.scalar(
      'SELECT CreatedByUserId FROM dbo.t_purchase_order WHERE PurchaseOrderId = @Id;', { Id: orderId }));
    if (owner === null) return;
    if (owner === actor.userId || actor.isAccountingStaff) return;
    throw new BusinessError('他の利用者が作成した発注は編集できません。');
  }
}

/*--- 検収仕訳 ---*/

function buildReceiptJournal(order, date, accInputTax, accPayable) {
  const lines = [];

  /*--- 借方 : 費用・資産 (科目 × 部門で集約。控除できない消費税は費用に算入) ---*/
  const groups = new Map();
  for (const l of order.lines) {
    const key = `${l.accountCode}|${l.deptCode}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(l);
  }

  for (const key of [...groups.keys()].sort()) {
    const g = groups.get(key);
    const [accountCode, deptCode] = key.split('|');
    const amount = g.reduce((s, l) => s + l.expenseCharge, 0);
    if (amount === 0) continue;

    const taxCodes = [...new Set(g.map((l) => l.taxCode))];
    lines.push({
      drCr: Codes.Debit,
      accountCode,
      deptCode,
      partnerCode: order.partnerCode,
      amount,
      taxCode: taxCodes.length === 1 ? taxCodes[0] : null,
      taxAmount: g.reduce((s, l) => s + l.deductibleTax, 0),
      description: shorten([...new Set(g.map((l) => l.itemName))].join(' / '), 200),
    });
  }

  /*--- 借方 : 仮払消費税等 ---*/
  if (order.deductibleTax > 0) {
    lines.push({
      drCr: Codes.Debit,
      accountCode: accInputTax,
      deptCode: Codes.DeptCommon,
      amount: order.deductibleTax,
      taxAmount: 0,
      description: `発注 ${order.orderNo} 消費税`,
    });
  }

  /*--- 貸方 : 未払金 (取引先) ---*/
  lines.push({
    drCr: Codes.Credit,
    accountCode: accPayable,
    deptCode: Codes.DeptCommon,
    partnerCode: order.partnerCode,
    amount: lines.reduce((s, l) => s + l.amount, 0),
    taxAmount: 0,
    description: `${order.partnerName} 発注 ${order.orderNo}`,
  });

  return {
    journalDate: date,
    journalType: Codes.JnlNormal,
    description: `発注検収 ${order.orderNo} ${order.title} (${order.partnerName})`,
    status: Codes.JnlDraft,
    sourceType: 'PURCHASE_ORDER',
    sourceId: order.purchaseOrderId,
    taxCalcMode: 'LINE',
    taxAdjustment: 0,
    lines,
  };
}

/*--- 補助 ---*/

/** 発注確定・検収・取消は購買を担う経理とシステム管理者のみ。 */
function requireBuyer(actor) {
  if (!actor.isAccountingStaff) {
    throw new BusinessError('発注の確定・検収を行う権限がありません。経理担当者に依頼してください。');
  }
}

async function loadForUpdate(tx, orderId) {
  const r = await tx.first(`
SELECT PurchaseOrderId, OrderNo, RequestId, QuotationId, SalesQuotationId, Status, Amount, OrderDate,
       JournalId, PayableId, CreatedByUserId
FROM dbo.t_purchase_order WITH (UPDLOCK) WHERE PurchaseOrderId = @Id;`, { Id: orderId });
  if (!r) throw new BusinessError('対象の発注が見つかりません。');

  return {
    purchaseOrderId: int(r.PurchaseOrderId),
    orderNo: text(r.OrderNo),
    requestId: intOrNull(r.RequestId),
    quotationId: intOrNull(r.QuotationId),
    salesQuotationId: intOrNull(r.SalesQuotationId),
    status: text(r.Status),
    amount: num(r.Amount),
    orderDate: dateOnly(r.OrderDate),
    journalId: intOrNull(r.JournalId),
    payableId: intOrNull(r.PayableId),
    createdByUserId: int(r.CreatedByUserId),
  };
}

async function auditTx(tx, actor, eventType, orderId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'ORDER', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(orderId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function addDaysIso(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00`);
  d.setDate(d.getDate() + days);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 会計の四捨五入 (0.5 は絶対値の大きいほうへ。C# の MidpointRounding.AwayFromZero)。
 * ブラウザ版の不具合を修正: recalculate で使っているのにこのファイルに定義が無く、
 * 発注の保存・再計算が ReferenceError (roundAway is not defined) で止まっていた。
 */
function roundAway(v) {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

function shorten(s, max) {
  const t = String(s ?? '');
  return t.length <= max ? t : t.slice(0, max);
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}
