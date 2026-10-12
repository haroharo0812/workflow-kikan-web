/**
 * 販売見積。C# 版の SalesQuotationService に対応する。
 *
 * 明細ごとに「売価」と「原価 (どの仕入先からいくらで引くか)」を並べて持たせ、
 * 見積の時点で粗利が分かるようにする。受注したら発注と請求へ展開できる。
 */

import { buf, dateOnly, dateTime, int, intOrNull, num, str, text, today, sameRowVer } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import * as TaxCodes from '../lib/tax-codes.js';
import { addDays, partnerDueDate } from '../lib/dates.js';
import { BusinessError } from '../lib/errors.js';
import { nextSalesQuoteNo } from './numbering.js';
import { calculateTax, expenseCharge, findTransitionRate, parseRounding } from './tax.js';

const SELECT = `
SELECT q.SalesQuotationId, q.QuoteNo, q.PartnerCode, p.PartnerName, q.DeptCode, d.DeptName,
       q.Title, q.QuoteDate, q.ExpiryDate, q.DeliveryDate, q.DeliveryPlace, q.PaymentTerms,
       q.Amount, q.TaxAmount, q.NetAmount, q.CostAmount, q.CostNetAmount, q.GrossProfit,
       q.Status, q.DecidedAt, q.DecidedByUserId, du.UserName AS DecidedByName,
       q.ResultReason, q.Remarks,
       q.CreatedAt, q.CreatedByUserId, cu.UserName AS CreatedByName,
       q.UpdatedAt, q.UpdatedByUserId, q.RowVer
FROM dbo.t_sales_quotation q
INNER JOIN dbo.m_partner p ON p.PartnerCode = q.PartnerCode
INNER JOIN dbo.m_department d ON d.DeptCode = q.DeptCode
LEFT JOIN dbo.m_user du ON du.UserId = q.DecidedByUserId
LEFT JOIN dbo.m_user cu ON cu.UserId = q.CreatedByUserId`;

const LINE_SELECT = `
SELECT l.SalesQuotationLineId, l.SalesQuotationId, l.[LineNo], l.ProductCode, l.ItemName, l.Spec,
       l.Quantity, l.UnitName, l.UnitPrice, l.Amount, l.TaxCode, l.TaxAmount, l.NetAmount,
       l.SupplierPartnerCode, sp.PartnerName AS SupplierName,
       l.CostUnitPrice, l.CostAmount, l.CostTaxAmount, l.CostNetAmount,
       l.AccountCode, l.DeptCode, l.Remarks
FROM dbo.t_sales_quotation_line l
LEFT JOIN dbo.m_partner sp ON sp.PartnerCode = l.SupplierPartnerCode`;

const EDITABLE = [Codes.SqDraft, Codes.SqSubmitted];

function shape(r) {
  const status = text(r.Status);
  const netAmount = num(r.NetAmount);
  const grossProfit = num(r.GrossProfit);
  const expiryDate = dateOnly(r.ExpiryDate);

  return {
    salesQuotationId: int(r.SalesQuotationId),
    quoteNo: text(r.QuoteNo),
    partnerCode: text(r.PartnerCode),
    partnerName: str(r.PartnerName),
    deptCode: text(r.DeptCode),
    deptName: str(r.DeptName),
    title: text(r.Title),
    quoteDate: dateOnly(r.QuoteDate),
    expiryDate,
    deliveryDate: dateOnly(r.DeliveryDate),
    deliveryPlace: str(r.DeliveryPlace),
    paymentTerms: str(r.PaymentTerms),
    amount: num(r.Amount),
    taxAmount: num(r.TaxAmount),
    netAmount,
    costAmount: num(r.CostAmount),
    costNetAmount: num(r.CostNetAmount),
    grossProfit,
    marginRate: netAmount === 0 ? 0 : round1(grossProfit * 100 / netAmount),
    status,
    statusName: Codes.SalesQuoteStatusName(status),
    decidedAt: dateTime(r.DecidedAt),
    decidedByUserId: intOrNull(r.DecidedByUserId),
    decidedByName: str(r.DecidedByName),
    resultReason: str(r.ResultReason),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    createdByName: str(r.CreatedByName),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
    isEditable: EDITABLE.includes(status),
    isExpired: !!expiryDate && expiryDate < today() && EDITABLE.includes(status),
    lines: [],
  };
}

function shapeLine(r) {
  const netAmount = num(r.NetAmount);
  const costNetAmount = num(r.CostNetAmount);
  const grossProfit = netAmount - costNetAmount;

  return {
    salesQuotationLineId: int(r.SalesQuotationLineId),
    salesQuotationId: int(r.SalesQuotationId),
    lineNo: int(r.LineNo),
    productCode: str(r.ProductCode),
    itemName: text(r.ItemName),
    spec: str(r.Spec),
    quantity: num(r.Quantity),
    unitName: str(r.UnitName),
    unitPrice: num(r.UnitPrice),
    amount: num(r.Amount),
    taxCode: text(r.TaxCode),
    taxAmount: num(r.TaxAmount),
    netAmount,
    supplierPartnerCode: str(r.SupplierPartnerCode),
    supplierName: str(r.SupplierName),
    costUnitPrice: num(r.CostUnitPrice),
    costAmount: num(r.CostAmount),
    costTaxAmount: num(r.CostTaxAmount),
    costNetAmount,
    accountCode: text(r.AccountCode),
    deptCode: text(r.DeptCode),
    remarks: str(r.Remarks),
    grossProfit,
    marginRate: netAmount === 0 ? 0 : round1(grossProfit * 100 / netAmount),
  };
}

export class SalesQuotationService {
  constructor(db, audit, master, product) {
    this.db = db;
    this.audit = audit;
    this.master = master;
    this.product = product;
  }

  /*--- 参照 ---*/

  async get(id, withLines = true) {
    const row = await this.db.first(`${SELECT} WHERE q.SalesQuotationId = @Id;`, { Id: id });
    if (!row) return null;

    const q = shape(row);
    if (withLines) q.lines = await this.listLines(id);
    return q;
  }

  async listLines(id) {
    const rows = await this.db.query(
      `${LINE_SELECT} WHERE l.SalesQuotationId = @Id ORDER BY l.[LineNo];`, { Id: id });
    return rows.map(shapeLine);
  }

  async search(f = {}) {
    const rows = await this.db.query(`${SELECT}
WHERE (@From IS NULL OR q.QuoteDate >= @From)
  AND (@To IS NULL OR q.QuoteDate <= @To)
  AND (@Status IS NULL OR q.Status = @Status)
  AND (@Partner IS NULL OR q.PartnerCode = @Partner)
  AND (@Dept IS NULL OR q.DeptCode = @Dept)
  AND (@CreatedBy IS NULL OR q.CreatedByUserId = @CreatedBy)
  AND (@Keyword IS NULL OR q.Title LIKE @Keyword OR q.QuoteNo LIKE @Keyword OR p.PartnerName LIKE @Keyword)
ORDER BY q.QuoteDate DESC, q.QuoteNo DESC;`, {
      From: f.from || null, To: f.to || null, Status: f.status || null,
      Partner: f.partnerCode || null, Dept: f.deptCode || null,
      CreatedBy: f.createdByUserId ?? null,
      Keyword: f.keyword ? `%${String(f.keyword).trim()}%` : null,
    });
    return rows.map(shape);
  }

  /** 予定粗利と実績粗利の対比 (粗利管理画面)。 */
  async listProfit(f = {}) {
    const rows = await this.db.query(`
SELECT SalesQuotationId, QuoteNo, PartnerCode, PartnerName, DeptCode, Title, QuoteDate, Status,
       PlanSalesNet, PlanCostNet, PlanGrossProfit,
       ActualSalesNet, ActualCostNet, ActualGrossProfit, InvoiceCount, OrderCount
FROM dbo.v_sales_profit
WHERE (@From IS NULL OR QuoteDate >= @From)
  AND (@To IS NULL OR QuoteDate <= @To)
  AND (@Status IS NULL OR Status = @Status)
  AND (@Partner IS NULL OR PartnerCode = @Partner)
  AND (@Dept IS NULL OR DeptCode = @Dept)
  AND (@Keyword IS NULL OR Title LIKE @Keyword OR QuoteNo LIKE @Keyword OR PartnerName LIKE @Keyword)
ORDER BY QuoteDate DESC, QuoteNo DESC;`, {
      From: f.from || null, To: f.to || null, Status: f.status || null,
      Partner: f.partnerCode || null, Dept: f.deptCode || null,
      Keyword: f.keyword ? `%${String(f.keyword).trim()}%` : null,
    });

    return rows.map((r) => {
      const planSalesNet = num(r.PlanSalesNet);
      const planGrossProfit = num(r.PlanGrossProfit);
      const actualSalesNet = num(r.ActualSalesNet);
      const actualGrossProfit = num(r.ActualGrossProfit);
      const status = text(r.Status);
      const invoiceCount = int(r.InvoiceCount);
      const orderCount = int(r.OrderCount);

      return {
        salesQuotationId: int(r.SalesQuotationId),
        quoteNo: text(r.QuoteNo),
        partnerCode: text(r.PartnerCode),
        partnerName: text(r.PartnerName),
        deptCode: text(r.DeptCode),
        title: text(r.Title),
        quoteDate: dateOnly(r.QuoteDate),
        status,
        statusName: Codes.SalesQuoteStatusName(status),
        planSalesNet,
        planCostNet: num(r.PlanCostNet),
        planGrossProfit,
        actualSalesNet,
        actualCostNet: num(r.ActualCostNet),
        actualGrossProfit,
        invoiceCount,
        orderCount,
        planMarginRate: planSalesNet === 0 ? 0 : round1(planGrossProfit * 100 / planSalesNet),
        actualMarginRate: actualSalesNet === 0 ? 0 : round1(actualGrossProfit * 100 / actualSalesNet),
        profitDifference: actualGrossProfit - planGrossProfit,
        hasActual: invoiceCount > 0 || orderCount > 0,
      };
    });
  }

  /*--- 商品からの明細作成 ---*/

  /**
   * 商品マスタの内容を明細に写す。
   * 売価・原価・仕入先は、指定がなければ商品マスタの標準値と既定の仕入先を使う。
   */
  async buildLine(productCode, quantity, deptCode, supplierPartnerCode = null) {
    const p = await this.product.get(productCode);
    if (!p) throw new BusinessError(`商品 '${productCode}' が見つかりません。`);

    const supplier = supplierPartnerCode
      ? p.suppliers.find((s) => s.partnerCode === supplierPartnerCode)
      : primarySupplier(p);

    // 単品は仕入先の単価、セット品・加工品は構成品の積み上げを原価にする
    const cost = p.isComposite
      ? (await this.product.calculateCost(productCode)).totalCost
      : supplier?.purchasePrice ?? p.standardCost;

    return {
      productCode: p.productCode,
      itemName: p.productName,
      spec: p.spec,
      quantity: quantity <= 0 ? 1 : quantity,
      unitName: p.unitName,
      unitPrice: p.standardPrice,
      taxCode: p.taxCode,
      supplierPartnerCode: p.isComposite ? null : supplier?.partnerCode ?? null,
      supplierName: p.isComposite ? null : supplier?.partnerName ?? null,
      costUnitPrice: cost,
      accountCode: p.salesAccountCode,
      deptCode,
      remarks: null,
      amount: 0, taxAmount: 0, netAmount: 0,
      costAmount: 0, costTaxAmount: 0, costNetAmount: 0,
    };
  }

  /*--- 金額と粗利の再計算 ---*/

  /**
   * 明細の売価・原価から税額と税抜額を求め、ヘッダの合計と粗利に反映する。
   *
   * 売上の消費税は仕入税額控除の対象ではないので経過措置を考えない。
   * 原価側は仕入先が適格請求書発行事業者でない場合、控除できない消費税が原価に乗るため、
   * 経費精算・発注と同じ規則で税抜額 (= 原価) を求める。
   */
  async recalculate(q) {
    const taxList = await this.master.listTaxClasses(false);
    const taxes = new Map(taxList.map((t) => [t.taxCode, t]));
    const mode = parseRounding(await this.master.getConfig(Codes.CfgTaxRounding, 'FLOOR'));
    const transitionRate = findTransitionRate(await this.master.listInvoiceTransitions(), q.quoteDate);

    // 仕入先のインボイス登録状況は 1 回だけ引く
    const supplierRegs = new Map();
    for (const code of new Set(q.lines.map((l) => l.supplierPartnerCode).filter(Boolean))) {
      supplierRegs.set(code, (await this.master.getPartner(code))?.hasInvoiceReg ?? true);
    }

    let no = 1;
    for (const line of q.lines) {
      line.lineNo = no++;
      line.amount = roundAway(Number(line.quantity ?? 0) * Number(line.unitPrice ?? 0));
      line.costAmount = roundAway(Number(line.quantity ?? 0) * Number(line.costUnitPrice ?? 0));

      const tax = taxes.get(line.taxCode);
      if (!tax) throw new BusinessError(`税区分 '${line.taxCode}' が存在しません。`);

      const sales = calculateTax(line.amount, tax, true, 1, mode);
      line.taxAmount = sales.taxAmount;
      line.netAmount = sales.netAmount;

      if (line.costAmount === 0) {
        line.costTaxAmount = 0;
        line.costNetAmount = 0;
      } else {
        const supplierHasReg = line.supplierPartnerCode
          ? supplierRegs.get(line.supplierPartnerCode) ?? true
          : true;

        const purchaseTax = purchaseTaxFor(taxList, taxes, line.taxCode);
        const cost = calculateTax(line.costAmount, purchaseTax, supplierHasReg, transitionRate, mode);

        line.costTaxAmount = cost.deductibleTax;
        // 控除できない消費税は原価に含める (経費精算・発注と同じ扱い)
        line.costNetAmount = expenseCharge(cost);
      }

      line.grossProfit = line.netAmount - line.costNetAmount;
      line.marginRate = line.netAmount === 0 ? 0 : round1(line.grossProfit * 100 / line.netAmount);
    }

    const sum = (key) => q.lines.reduce((s, l) => s + Number(l[key] ?? 0), 0);
    q.amount = sum('amount');
    q.taxAmount = sum('taxAmount');
    q.netAmount = sum('netAmount');
    q.costAmount = sum('costAmount');
    q.costNetAmount = sum('costNetAmount');
    q.grossProfit = q.netAmount - q.costNetAmount;
    q.marginRate = q.netAmount === 0 ? 0 : round1(q.grossProfit * 100 / q.netAmount);
    return q;
  }

  /*--- 入力チェック ---*/

  async validate(q) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    if (!String(q.title ?? '').trim()) err('件名', '件名を入力してください。');
    if (!String(q.partnerCode ?? '').trim()) err('得意先', '得意先を選択してください。');
    if (!String(q.deptCode ?? '').trim()) err('部門', '部門を選択してください。');
    if (q.lines.length === 0) err('明細', '明細を1件以上入力してください。');

    if (q.expiryDate && q.expiryDate < q.quoteDate) {
      err('有効期限', '有効期限は見積日以降の日付にしてください。');
    }
    if (q.deliveryDate && q.deliveryDate < q.quoteDate) {
      warn('納品予定日', '納品予定日が見積日より前になっています。');
    }

    for (const l of q.lines) {
      if (!String(l.itemName ?? '').trim()) err(`明細${l.lineNo}`, '品名を入力してください。');
      if (Number(l.quantity) <= 0) err(`明細${l.lineNo}`, '数量は 0 より大きい値にしてください。');
      if (Number(l.unitPrice) < 0 || Number(l.costUnitPrice) < 0) {
        err(`明細${l.lineNo}`, '単価に負の値は入力できません。');
      }

      if (Number(l.costUnitPrice) > 0 && !l.supplierPartnerCode) {
        warn(`明細${l.lineNo}`, '仕入先が未指定です。発注へ展開するときはこの明細が対象外になります。');
      }
      if (l.netAmount > 0 && l.grossProfit < 0) {
        warn(`明細${l.lineNo}`, `${l.itemName} が逆ざやです (粗利 ${yen(l.grossProfit)} 円)。`);
      }
    }

    if (q.amount <= 0) warn('金額', '見積金額が 0 円です。内容を確認してください。');

    const target = Number(await this.master.getConfig(Codes.CfgTargetMarginRate, '0')) || 0;
    if (target > 0 && q.netAmount > 0 && q.marginRate < target) {
      warn('粗利', `粗利率 ${q.marginRate}% が目標の ${target}% を下回っています。`);
    }

    return issues;
  }

  /*--- 登録・更新・削除 ---*/

  async save(actor, q) {
    if (q.salesQuotationId && !EDITABLE.includes(q.status)) {
      throw new BusinessError(
        `ステータスが「${Codes.SalesQuoteStatusName(q.status)}」の見積は編集できません。`);
    }

    await this.recalculate(q);

    const errors = (await this.validate(q)).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    const id = await this.db.transaction(async (tx) => {
      const ps = {
        Partner: q.partnerCode, Dept: q.deptCode, Title: q.title,
        Date: q.quoteDate, Expiry: q.expiryDate || null,
        Delivery: q.deliveryDate || null, Place: q.deliveryPlace || null,
        Terms: q.paymentTerms || null,
        Amount: q.amount, Tax: q.taxAmount, Net: q.netAmount,
        Cost: q.costAmount, CostNet: q.costNetAmount, Gp: q.grossProfit,
        Remarks: q.remarks || null, User: actor.userId,
      };

      let quotationId = q.salesQuotationId;

      if (!quotationId) {
        const no = await nextSalesQuoteNo(tx, q.quoteDate);
        quotationId = int(await tx.scalar(`
INSERT INTO dbo.t_sales_quotation
 (QuoteNo, PartnerCode, DeptCode, Title, QuoteDate, ExpiryDate, DeliveryDate, DeliveryPlace,
  PaymentTerms, Amount, TaxAmount, NetAmount, CostAmount, CostNetAmount, GrossProfit,
  Status, Remarks, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.SalesQuotationId
VALUES (@No, @Partner, @Dept, @Title, @Date, @Expiry, @Delivery, @Place, @Terms,
        @Amount, @Tax, @Net, @Cost, @CostNet, @Gp, @Status, @Remarks, @User, @User);`,
        { ...ps, No: no, Status: q.status || Codes.SqDraft }));

        await auditTx(tx, actor, 'SALES_QUOTE_CREATED', quotationId,
          `${no} ${q.partnerCode} 売価 ${yen(q.amount)}円 / 粗利 ${yen(q.grossProfit)}円`);
      } else {
        const cur = await tx.first(
          'SELECT Status, RowVer FROM dbo.t_sales_quotation WITH (UPDLOCK) WHERE SalesQuotationId = @Id;',
          { Id: quotationId });
        if (!cur) throw new BusinessError('対象の見積が見つかりません。');

        if (!EDITABLE.includes(text(cur.Status))) {
          throw new BusinessError(
            `ステータスが「${Codes.SalesQuoteStatusName(text(cur.Status))}」に変わっています。画面を再表示してください。`);
        }
        if (q.rowVer && !sameRowVer(cur.RowVer, q.rowVer)) {
          throw new BusinessError('他の利用者がこの見積を更新しました。画面を再表示してからやり直してください。');
        }

        await tx.execute(`
UPDATE dbo.t_sales_quotation
SET PartnerCode = @Partner, DeptCode = @Dept, Title = @Title, QuoteDate = @Date,
    ExpiryDate = @Expiry, DeliveryDate = @Delivery, DeliveryPlace = @Place, PaymentTerms = @Terms,
    Amount = @Amount, TaxAmount = @Tax, NetAmount = @Net,
    CostAmount = @Cost, CostNetAmount = @CostNet, GrossProfit = @Gp,
    Remarks = @Remarks, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE SalesQuotationId = @Id;`, { ...ps, Id: quotationId });

        await tx.execute(
          'DELETE FROM dbo.t_sales_quotation_line WHERE SalesQuotationId = @Id;', { Id: quotationId });

        await auditTx(tx, actor, 'SALES_QUOTE_UPDATED', quotationId, q.quoteNo);
      }

      for (const l of q.lines) {
        await tx.execute(`
INSERT INTO dbo.t_sales_quotation_line
 (SalesQuotationId, [LineNo], ProductCode, ItemName, Spec, Quantity, UnitName, UnitPrice, Amount,
  TaxCode, TaxAmount, NetAmount, SupplierPartnerCode, CostUnitPrice, CostAmount, CostTaxAmount,
  CostNetAmount, AccountCode, DeptCode, Remarks)
VALUES (@Id, @No, @Product, @Item, @Spec, @Qty, @Unit, @Price, @Amount,
        @Tax, @TaxAmt, @Net, @Supplier, @CPrice, @CAmount, @CTax, @CNet, @Acc, @Dept, @Remarks);`, {
          Id: quotationId, No: l.lineNo, Product: l.productCode || null,
          Item: l.itemName, Spec: l.spec || null, Qty: l.quantity, Unit: l.unitName || null,
          Price: l.unitPrice, Amount: l.amount, Tax: l.taxCode,
          TaxAmt: l.taxAmount, Net: l.netAmount,
          Supplier: l.supplierPartnerCode || null, CPrice: l.costUnitPrice,
          CAmount: l.costAmount, CTax: l.costTaxAmount, CNet: l.costNetAmount,
          Acc: l.accountCode, Dept: l.deptCode || q.deptCode, Remarks: l.remarks || null,
        });
      }

      return quotationId;
    });

    return this.get(id);
  }

  async delete(actor, id) {
    await this.db.transaction(async (tx) => {
      const q = await loadForUpdate(tx, id);

      if (q.status === Codes.SqAccepted) {
        throw new BusinessError('受注済みの見積は削除できません。先に受注を取り消してください。');
      }

      await ensureNotExpanded(tx, id);

      await tx.execute('DELETE FROM dbo.t_sales_quotation WHERE SalesQuotationId = @Id;', { Id: id });
      await auditTx(tx, actor, 'SALES_QUOTE_DELETED', id, q.quoteNo);
    });
  }

  /*--- 状態遷移 ---*/

  /** 得意先へ提出したことを記録する。 */
  async submit(actor, id) {
    await this.db.transaction(async (tx) => {
      const q = await loadForUpdate(tx, id);
      if (q.status !== Codes.SqDraft) {
        throw new BusinessError(
          `ステータスが「${Codes.SalesQuoteStatusName(q.status)}」の見積は提出できません。`);
      }

      await setStatus(tx, actor, id, Codes.SqSubmitted, null, false);
      await auditTx(tx, actor, 'SALES_QUOTE_SUBMITTED', id, q.quoteNo);
    });
    return this.get(id);
  }

  /** 受注する。以後は発注・請求へ展開できる。 */
  async accept(actor, id, note) {
    await this.db.transaction(async (tx) => {
      const q = await loadForUpdate(tx, id);

      if (q.status === Codes.SqAccepted) throw new BusinessError('この見積は既に受注済みです。');
      if (q.status === Codes.SqCanceled) throw new BusinessError('取消済みの見積は受注できません。');

      if (q.expiryDate && q.expiryDate < today() && !String(note ?? '').trim()) {
        throw new BusinessError('有効期限が切れています。受注する場合は理由を入力してください。');
      }

      await setStatus(tx, actor, id, Codes.SqAccepted, String(note ?? '').trim() || null, true);
      await auditTx(tx, actor, 'SALES_QUOTE_ACCEPTED', id,
        `${q.quoteNo} を受注 (粗利 ${yen(q.grossProfit)}円)`);
    });
    return this.get(id);
  }

  /** 失注にする。理由を必ず残す (次の見積の材料にするため)。 */
  async lose(actor, id, reason) {
    if (!String(reason ?? '').trim()) throw new BusinessError('失注の理由を入力してください。');

    await this.db.transaction(async (tx) => {
      const q = await loadForUpdate(tx, id);
      if (q.status === Codes.SqAccepted) {
        throw new BusinessError('受注済みの見積は失注にできません。先に受注を取り消してください。');
      }

      await setStatus(tx, actor, id, Codes.SqLost, String(reason).trim(), true);
      await auditTx(tx, actor, 'SALES_QUOTE_LOST', id, `${q.quoteNo} を失注 : ${String(reason).trim()}`);
    });
    return this.get(id);
  }

  /** 受注・失注の判断を取り消し、提出済みに戻す。 */
  async resetDecision(actor, id) {
    await this.db.transaction(async (tx) => {
      const q = await loadForUpdate(tx, id);

      if (EDITABLE.includes(q.status)) {
        throw new BusinessError('この見積はまだ受注・失注が決まっていません。');
      }
      await ensureNotExpanded(tx, id);

      await setStatus(tx, actor, id, Codes.SqSubmitted, null, false);
      await auditTx(tx, actor, 'SALES_QUOTE_DECISION_RESET', id, q.quoteNo);
    });
    return this.get(id);
  }

  async cancel(actor, id, reason) {
    if (!String(reason ?? '').trim()) throw new BusinessError('取消の理由を入力してください。');

    await this.db.transaction(async (tx) => {
      const q = await loadForUpdate(tx, id);
      if (q.status === Codes.SqCanceled) throw new BusinessError('この見積は既に取り消されています。');

      await setStatus(tx, actor, id, Codes.SqCanceled, String(reason).trim(), true);
      await auditTx(tx, actor, 'SALES_QUOTE_CANCELED', id, `${q.quoteNo} : ${String(reason).trim()}`);
    });
    return this.get(id);
  }

  /*--- 発注・請求への展開 ---*/

  /**
   * 受注した見積から発注 (下書き) を作る。
   * 仕入先ごとに 1 件ずつ作るため、複数の仕入先から引く見積は複数の発注になる。
   * 仕入先が未指定の明細と、原価が 0 の明細は対象外。
   */
  async buildOrders(id) {
    const q = await this.get(id);
    if (!q) throw new BusinessError('対象の見積が見つかりません。');

    if (q.status !== Codes.SqAccepted) {
      throw new BusinessError(
        `ステータスが「${q.statusName}」の見積からは発注を作れません。受注してから作成してください。`);
    }

    const targets = await this.#expandForPurchase(q);
    if (targets.length === 0) {
      throw new BusinessError('仕入先と仕入単価が入力された明細がありません。');
    }

    const purchaseTax = await this.master.getConfig(Codes.CfgProductPurchaseTax, 'T10');
    const cogs = await this.master.getConfig(Codes.CfgAccCogs, '5120');

    const groups = new Map();
    for (const l of targets) {
      if (!groups.has(l.supplierPartnerCode)) groups.set(l.supplierPartnerCode, []);
      groups.get(l.supplierPartnerCode).push(l);
    }

    const orders = [];
    for (const [partnerCode, group] of groups) {
      const partner = await this.master.getPartner(partnerCode);

      orders.push({
        purchaseOrderId: 0,
        orderNo: '',
        requestId: null, quotationId: null,
        salesQuotationId: q.salesQuotationId,
        salesQuoteNo: q.quoteNo,
        partnerCode,
        partnerName: partner?.partnerName ?? null,
        deptCode: q.deptCode,
        title: `${q.quoteNo} ${q.title}`,
        orderDate: today(),
        // 見積の希望納期が既に過ぎている場合は引き継がない。
        // 発注日より前の納期は指定できないため (未定として発注者が入れ直す)。
        deliveryDate: q.deliveryDate && q.deliveryDate >= today() ? q.deliveryDate : null,
        deliveryPlace: q.deliveryPlace,
        paymentTerms: null,
        status: Codes.PoDraft,
        remarks: `販売見積 ${q.quoteNo} (${q.partnerName}) から作成`,
        rowVer: null,
        amount: 0, taxAmount: 0, netAmount: 0, deductibleTax: 0, nonDeductibleTax: 0,
        lines: group.map((l, i) => ({
          lineNo: i + 1,
          productCode: l.productCode,
          itemName: l.itemName,
          spec: l.spec,
          quantity: l.quantity,
          unitName: l.unitName,
          unitPrice: l.costUnitPrice,
          accountCode: cogs,
          deptCode: l.deptCode || q.deptCode,
          taxCode: purchaseTax,
          remarks: l.remarks ?? `見積明細 ${l.lineNo}`,
          amount: 0, taxAmount: 0, netAmount: 0, deductibleTax: 0, nonDeductibleTax: 0,
        })),
      });
    }

    return orders;
  }

  /**
   * 発注に展開できる形に明細をならす。
   *
   * セット品・加工品はそのままでは買えないため、構成品に分解して仕入先を割り当てる
   * (加工費は自社の手間なので発注には含めない)。
   * 仕入先も仕入単価も決まらない明細は対象外として落とす。
   */
  async #expandForPurchase(q) {
    const result = [];

    for (const line of q.lines) {
      const product = line.productCode ? await this.product.get(line.productCode) : null;

      if (!product || !product.isComposite) {
        if (line.supplierPartnerCode && line.costAmount > 0) result.push(line);
        continue;
      }

      // セット品・加工品 : 構成品ごとに、その商品の既定の仕入先へ発注する
      for (const c of product.components) {
        const child = await this.product.get(c.childProductCode);
        const supplier = child ? primarySupplier(child) : null;
        if (!child || !supplier) continue;

        result.push({
          lineNo: line.lineNo,
          productCode: child.productCode,
          itemName: child.productName,
          spec: child.spec,
          quantity: line.quantity * c.quantity,
          unitName: child.unitName,
          supplierPartnerCode: supplier.partnerCode,
          costUnitPrice: supplier.purchasePrice,
          costAmount: line.quantity * c.quantity * supplier.purchasePrice,
          deptCode: line.deptCode,
          remarks: `${product.productName} の構成品`,
        });
      }
    }

    return result;
  }

  /**
   * 受注した見積から請求書 (未発行) を作る。
   * 売価をそのまま請求明細にし、原価も持たせて請求単位でも粗利が分かるようにする。
   */
  async buildInvoice(id) {
    const q = await this.get(id);
    if (!q) throw new BusinessError('対象の見積が見つかりません。');

    if (q.status !== Codes.SqAccepted) {
      throw new BusinessError(
        `ステータスが「${q.statusName}」の見積からは請求書を作れません。受注してから作成してください。`);
    }
    if (q.lines.length === 0) throw new BusinessError('明細がありません。');

    const partner = await this.master.getPartner(q.partnerCode);
    const invoiceDate = today();

    return {
      invoiceId: 0,
      invoiceNo: '',
      salesQuotationId: q.salesQuotationId,
      salesQuoteNo: q.quoteNo,
      projectId: null,
      partnerCode: q.partnerCode,
      partnerName: q.partnerName,
      deptCode: q.deptCode,
      deptName: q.deptName,
      title: q.title,
      invoiceDate,
      dueDate: partner ? partnerDueDate(partner, invoiceDate) : addMonthsIso(invoiceDate, 1),
      status: Codes.InvDraft,
      remarks: `販売見積 ${q.quoteNo} から作成`,
      rowVer: null,
      amount: 0, taxAmount: 0, netAmount: 0, costAmount: 0, costNetAmount: 0, grossProfit: 0,
      lines: q.lines.map((l, i) => ({
        lineNo: i + 1,
        productCode: l.productCode,
        itemName: l.itemName,
        spec: l.spec,
        quantity: l.quantity,
        unitName: l.unitName,
        unitPrice: l.unitPrice,
        costUnitPrice: l.costUnitPrice,
        accountCode: l.accountCode,
        deptCode: l.deptCode || q.deptCode,
        taxCode: l.taxCode,
        remarks: l.remarks,
        amount: 0, taxAmount: 0, netAmount: 0, costAmount: 0, costNetAmount: 0,
      })),
    };
  }

  /** この見積から作られた発注と請求 (画面で一覧表示するため)。 */
  async listLinked(id) {
    const orders = await this.db.query(`
SELECT PurchaseOrderId AS Id, OrderNo AS No, Status, Amount
FROM dbo.t_purchase_order WHERE SalesQuotationId = @Id ORDER BY OrderNo;`, { Id: id });

    const invoices = await this.db.query(`
SELECT InvoiceId AS Id, InvoiceNo AS No, Status, Amount
FROM dbo.t_invoice WHERE SalesQuotationId = @Id ORDER BY InvoiceNo;`, { Id: id });

    const map = (rows, nameOf) => rows.map((r) => ({
      id: int(r.Id), no: text(r.No), status: text(r.Status),
      statusName: nameOf(text(r.Status)), amount: num(r.Amount),
    }));

    return {
      orders: map(orders, Codes.OrderStatusName),
      invoices: map(invoices, Codes.InvoiceStatusName),
    };
  }

  /** 新規作成用の見積 (既定値入り)。 */
  createNew(actor) {
    return {
      salesQuotationId: 0, quoteNo: '',
      partnerCode: '', deptCode: actor.deptCode, title: '',
      quoteDate: today(), expiryDate: addDays(today(), 30),
      deliveryDate: null, deliveryPlace: '', paymentTerms: '',
      amount: 0, taxAmount: 0, netAmount: 0,
      costAmount: 0, costNetAmount: 0, grossProfit: 0, marginRate: 0,
      status: Codes.SqDraft, statusName: Codes.SalesQuoteStatusName(Codes.SqDraft),
      remarks: '', rowVer: null, isEditable: true, isExpired: false,
      lines: [],
    };
  }
}

/*--- 補助 ---*/

/** 既定の仕入先。未設定なら優先順位の最も高いもの。 */
function primarySupplier(product) {
  return [...(product.suppliers ?? [])]
    .filter((s) => s.isActive)
    .sort((a, b) => (Number(b.isPrimary) - Number(a.isPrimary))
      || (a.priority - b.priority)
      || (a.purchasePrice - b.purchasePrice))[0] ?? null;
}

/** 売上の税区分と同じ税率の課税仕入区分。原価の税抜額を求めるのに使う。 */
function purchaseTaxFor(taxList, taxes, salesTaxCode) {
  const sales = taxes.get(salesTaxCode);
  if (!sales) return { taxRate: 0, isDeductible: false };

  return taxList
    .filter((t) => t.taxType === TaxCodes.TypePurchase && t.taxRate === sales.taxRate)
    .sort((a, b) => a.taxCode.localeCompare(b.taxCode))[0] ?? sales;
}

async function loadForUpdate(tx, id) {
  const r = await tx.first(`
SELECT SalesQuotationId, QuoteNo, Status, GrossProfit, ExpiryDate
FROM dbo.t_sales_quotation WITH (UPDLOCK) WHERE SalesQuotationId = @Id;`, { Id: id });
  if (!r) throw new BusinessError('対象の見積が見つかりません。');

  return {
    salesQuotationId: int(r.SalesQuotationId),
    quoteNo: text(r.QuoteNo),
    status: text(r.Status),
    grossProfit: num(r.GrossProfit),
    expiryDate: dateOnly(r.ExpiryDate),
  };
}

/** 発注・請求へ展開済みでないことを確かめる。 */
async function ensureNotExpanded(tx, id) {
  const used = int(await tx.scalar(`
SELECT (SELECT COUNT(*) FROM dbo.t_purchase_order WHERE SalesQuotationId = @Id AND Status <> N'CANCELED')
     + (SELECT COUNT(*) FROM dbo.t_invoice WHERE SalesQuotationId = @Id AND Status <> N'CANCELED') AS n;`,
    { Id: id }));

  if (used > 0) {
    throw new BusinessError(`この見積から発注・請求が ${used} 件作られています。先にそちらを取り消してください。`);
  }
}

async function setStatus(tx, actor, id, status, reason, decided) {
  await tx.execute(`
UPDATE dbo.t_sales_quotation
SET Status = @Status,
    DecidedAt = CASE WHEN @Decided = 1 THEN SYSDATETIME() ELSE NULL END,
    DecidedByUserId = CASE WHEN @Decided = 1 THEN @User ELSE NULL END,
    ResultReason = @Reason,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE SalesQuotationId = @Id;`, {
    Id: id, Status: status, Reason: reason, Decided: decided ? 1 : 0, User: actor.userId,
  });
}

async function auditTx(tx, actor, eventType, id, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'SALES_QUOTE', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(id), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function addMonthsIso(isoDate, months) {
  const d = new Date(`${isoDate}T00:00:00`);
  d.setMonth(d.getMonth() + months);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function roundAway(v) {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}
