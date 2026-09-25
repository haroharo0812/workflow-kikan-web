/** 販売 : 商品マスタ・販売見積・請求・入金・粗利。 */

import { Router } from 'express';
import { handler, requireLogin, qBool, qNum, qStr } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';
import { today } from '../db/values.js';

export const salesRouter = Router();
salesRouter.use(requireLogin);

/*============================================================
 * 商品マスタ
 *==========================================================*/

salesRouter.get('/products', handler(async (req, res) => {
  res.json(await req.ctx.product.searchProducts(qStr(req, 'keyword'), !qBool(req, 'includeInactive')));
}));

salesRouter.get('/products/new', handler(async (req, res) => {
  res.json(await req.ctx.product.createNew());
}));

salesRouter.get('/products/:code', handler(async (req, res) => {
  const p = await req.ctx.product.get(req.params.code);
  if (!p) throw new BusinessError('対象の商品が見つかりません。', 404);
  res.json(p);
}));

salesRouter.get('/products/:code/cost', handler(async (req, res) => {
  res.json(await req.ctx.product.calculateCost(req.params.code));
}));

salesRouter.post('/products/validate', handler(async (req, res) => {
  res.json(await req.ctx.product.validate(normalizeProduct(req.body), !!req.body?.isNew));
}));

salesRouter.post('/products', handler(async (req, res) => {
  res.json(await req.ctx.product.save(req.ctx.user, normalizeProduct(req.body), true));
}));

salesRouter.put('/products/:code', handler(async (req, res) => {
  res.json(await req.ctx.product.save(
    req.ctx.user, { ...normalizeProduct(req.body), productCode: req.params.code }, false));
}));

salesRouter.delete('/products/:code', handler(async (req, res) => {
  await req.ctx.product.delete(req.ctx.user, req.params.code);
  res.json({ ok: true });
}));

salesRouter.post('/products/refresh-costs', handler(async (req, res) => {
  res.json({ updated: await req.ctx.product.refreshCompositeCosts(req.ctx.user) });
}));

/*============================================================
 * 販売見積
 *==========================================================*/

function salesFilter(req) {
  return {
    from: qStr(req, 'from'),
    to: qStr(req, 'to'),
    status: qStr(req, 'status'),
    partnerCode: qStr(req, 'partnerCode'),
    deptCode: qStr(req, 'deptCode'),
    keyword: qStr(req, 'keyword'),
    createdByUserId: qBool(req, 'mine') ? req.ctx.user.userId : null,
  };
}

salesRouter.get('/quotations', handler(async (req, res) => {
  res.json(await req.ctx.salesQuotation.search(salesFilter(req)));
}));

salesRouter.get('/quotations/new', handler(async (req, res) => {
  res.json(req.ctx.salesQuotation.createNew(req.ctx.user));
}));

salesRouter.get('/quotations/profit', handler(async (req, res) => {
  res.json(await req.ctx.salesQuotation.listProfit(salesFilter(req)));
}));

salesRouter.get('/quotations/:id', handler(async (req, res) => {
  const q = await req.ctx.salesQuotation.get(Number(req.params.id));
  if (!q) throw new BusinessError('対象の見積が見つかりません。', 404);
  res.json(q);
}));

salesRouter.get('/quotations/:id/linked', handler(async (req, res) => {
  res.json(await req.ctx.salesQuotation.listLinked(Number(req.params.id)));
}));

/** 商品を選んだときの明細 1 行を組み立てる。 */
salesRouter.get('/quotations/line-from-product', handler(async (req, res) => {
  const productCode = qStr(req, 'productCode');
  if (!productCode) throw new BusinessError('商品を選んでください。');

  res.json(await req.ctx.salesQuotation.buildLine(
    productCode, qNum(req, 'quantity', 1),
    qStr(req, 'deptCode') ?? req.ctx.user.deptCode,
    qStr(req, 'supplierPartnerCode')));
}));

salesRouter.post('/quotations/validate', handler(async (req, res) => {
  const q = normalizeSalesQuote(req.body, req.ctx.user);
  await req.ctx.salesQuotation.recalculate(q);
  res.json({ quotation: q, issues: await req.ctx.salesQuotation.validate(q) });
}));

salesRouter.post('/quotations', handler(async (req, res) => {
  res.json(await req.ctx.salesQuotation.save(
    req.ctx.user, normalizeSalesQuote(req.body, req.ctx.user)));
}));

salesRouter.put('/quotations/:id', handler(async (req, res) => {
  res.json(await req.ctx.salesQuotation.save(req.ctx.user, {
    ...normalizeSalesQuote(req.body, req.ctx.user), salesQuotationId: Number(req.params.id),
  }));
}));

salesRouter.delete('/quotations/:id', handler(async (req, res) => {
  await req.ctx.salesQuotation.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

for (const [path, method] of [
  ['submit', 'submit'], ['accept', 'accept'], ['lose', 'lose'],
  ['reset', 'resetDecision'], ['cancel', 'cancel'],
]) {
  salesRouter.post(`/quotations/:id/${path}`, handler(async (req, res) => {
    const arg = req.body?.reason ?? req.body?.note ?? null;
    const id = Number(req.params.id);
    res.json(method === 'submit' || method === 'resetDecision'
      ? await req.ctx.salesQuotation[method](req.ctx.user, id)
      : await req.ctx.salesQuotation[method](req.ctx.user, id, arg));
  }));
}

/** 受注した見積から、未保存の発注 (仕入先ごと) を組み立てる。 */
salesRouter.get('/quotations/:id/orders', handler(async (req, res) => {
  res.json(await req.ctx.salesQuotation.buildOrders(Number(req.params.id)));
}));

/** 組み立てた発注をまとめて保存する。 */
salesRouter.post('/quotations/:id/orders', handler(async (req, res) => {
  const drafts = await req.ctx.salesQuotation.buildOrders(Number(req.params.id));
  const saved = [];
  for (const d of drafts) saved.push(await req.ctx.order.save(req.ctx.user, d));
  res.json(saved);
}));

/** 受注した見積から、未保存の請求書を組み立てる。 */
salesRouter.get('/quotations/:id/invoice', handler(async (req, res) => {
  res.json(await req.ctx.salesQuotation.buildInvoice(Number(req.params.id)));
}));

/*============================================================
 * 請求
 *==========================================================*/

salesRouter.get('/invoices', handler(async (req, res) => {
  res.json(await req.ctx.invoice.search({
    from: qStr(req, 'from'),
    to: qStr(req, 'to'),
    status: qStr(req, 'status'),
    partnerCode: qStr(req, 'partnerCode'),
    keyword: qStr(req, 'keyword'),
    openOnly: qBool(req, 'openOnly'),
    overdueOnly: qBool(req, 'overdueOnly'),
  }));
}));

salesRouter.get('/invoices/new', handler(async (req, res) => {
  res.json(await req.ctx.invoice.createNew(req.ctx.user));
}));

salesRouter.get('/invoices/due-date', handler(async (req, res) => {
  res.json({
    dueDate: await req.ctx.invoice.calculateDueDate(
      qStr(req, 'partnerCode'), qStr(req, 'invoiceDate') ?? today()),
  });
}));

salesRouter.get('/invoices/:id', handler(async (req, res) => {
  const inv = await req.ctx.invoice.get(Number(req.params.id));
  if (!inv) throw new BusinessError('対象の請求書が見つかりません。', 404);
  res.json(inv);
}));

salesRouter.get('/invoices/:id/journal-preview', handler(async (req, res) => {
  res.json(await req.ctx.invoice.previewSalesJournal(Number(req.params.id)));
}));

salesRouter.post('/invoices/validate', handler(async (req, res) => {
  const inv = normalizeInvoice(req.body, req.ctx.user);
  await req.ctx.invoice.recalculate(inv);
  res.json({ invoice: inv, issues: await req.ctx.invoice.validate(inv) });
}));

salesRouter.post('/invoices', handler(async (req, res) => {
  res.json(await req.ctx.invoice.save(req.ctx.user, normalizeInvoice(req.body, req.ctx.user)));
}));

salesRouter.put('/invoices/:id', handler(async (req, res) => {
  res.json(await req.ctx.invoice.save(req.ctx.user, {
    ...normalizeInvoice(req.body, req.ctx.user), invoiceId: Number(req.params.id),
  }));
}));

salesRouter.post('/invoices/:id/issue', handler(async (req, res) => {
  res.json(await req.ctx.invoice.issue(
    req.ctx.user, Number(req.params.id), req.body?.postJournal !== false));
}));

salesRouter.post('/invoices/:id/cancel-issue', handler(async (req, res) => {
  res.json(await req.ctx.invoice.cancelIssue(req.ctx.user, Number(req.params.id), req.body?.reason));
}));

salesRouter.post('/invoices/:id/cancel', handler(async (req, res) => {
  res.json(await req.ctx.invoice.cancel(req.ctx.user, Number(req.params.id), req.body?.reason));
}));

salesRouter.delete('/invoices/:id', handler(async (req, res) => {
  await req.ctx.invoice.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*============================================================
 * 入金
 *==========================================================*/

salesRouter.get('/receipts', handler(async (req, res) => {
  res.json(await req.ctx.receipt.search({
    from: qStr(req, 'from'),
    to: qStr(req, 'to'),
    status: qStr(req, 'status'),
    partnerCode: qStr(req, 'partnerCode'),
    keyword: qStr(req, 'keyword'),
  }));
}));

salesRouter.get('/receipts/new', handler(async (req, res) => {
  res.json(await req.ctx.receipt.createNew());
}));

/** 得意先の未入金の請求書を、入金額の古い順に自動で割り当てた候補として返す。 */
salesRouter.get('/receipts/candidates', handler(async (req, res) => {
  const partnerCode = qStr(req, 'partnerCode');
  if (!partnerCode) throw new BusinessError('得意先を選んでください。');
  res.json(await req.ctx.receipt.buildCandidates(partnerCode, qNum(req, 'available', 0)));
}));

salesRouter.get('/receipts/:id', handler(async (req, res) => {
  const r = await req.ctx.receipt.get(Number(req.params.id));
  if (!r) throw new BusinessError('対象の入金が見つかりません。', 404);
  res.json(r);
}));

salesRouter.post('/receipts/journal-preview', handler(async (req, res) => {
  res.json(await req.ctx.receipt.previewReceiptJournal(normalizeReceipt(req.body)));
}));

salesRouter.post('/receipts/validate', handler(async (req, res) => {
  const r = normalizeReceipt(req.body);
  res.json({ receipt: r, issues: await req.ctx.receipt.validate(r) });
}));

salesRouter.post('/receipts', handler(async (req, res) => {
  res.json(await req.ctx.receipt.save(req.ctx.user, normalizeReceipt(req.body)));
}));

salesRouter.put('/receipts/:id', handler(async (req, res) => {
  res.json(await req.ctx.receipt.save(req.ctx.user, {
    ...normalizeReceipt(req.body), receiptId: Number(req.params.id),
  }));
}));

salesRouter.post('/receipts/:id/confirm', handler(async (req, res) => {
  res.json(await req.ctx.receipt.confirm(
    req.ctx.user, Number(req.params.id), req.body?.postJournal !== false));
}));

salesRouter.post('/receipts/:id/cancel-confirm', handler(async (req, res) => {
  res.json(await req.ctx.receipt.cancelConfirm(req.ctx.user, Number(req.params.id), req.body?.reason));
}));

salesRouter.delete('/receipts/:id', handler(async (req, res) => {
  await req.ctx.receipt.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*--- 画面から来た値を整える ---*/

function num(v, fallback = 0) {
  return v === '' || v === null || v === undefined ? fallback : Number(v);
}

function normalizeProduct(body) {
  const b = body ?? {};
  return {
    productCode: String(b.productCode ?? '').trim(),
    productName: b.productName ?? '',
    productKana: b.productKana ?? null,
    productType: b.productType ?? 'SINGLE',
    categoryName: b.categoryName ?? null,
    spec: b.spec ?? null,
    unitName: b.unitName ?? null,
    standardPrice: num(b.standardPrice),
    standardCost: num(b.standardCost),
    processingCost: num(b.processingCost),
    taxCode: b.taxCode ?? '',
    purchaseTaxCode: b.purchaseTaxCode ?? '',
    salesAccountCode: b.salesAccountCode ?? '',
    purchaseAccountCode: b.purchaseAccountCode ?? '',
    remarks: b.remarks ?? null,
    displayOrder: num(b.displayOrder, 100),
    isActive: b.isActive !== false,
    rowVer: b.rowVer ?? null,
    suppliers: (b.suppliers ?? []).map((s) => ({
      partnerCode: s.partnerCode ?? '',
      supplierItemNo: s.supplierItemNo ?? null,
      purchasePrice: num(s.purchasePrice),
      minOrderQty: num(s.minOrderQty, 1),
      leadTimeDays: num(s.leadTimeDays),
      priority: num(s.priority, 100),
      isPrimary: !!s.isPrimary,
      remarks: s.remarks ?? null,
      isActive: s.isActive !== false,
    })),
    components: (b.components ?? []).map((c) => ({
      childProductCode: c.childProductCode ?? '',
      quantity: num(c.quantity, 1),
      remarks: c.remarks ?? null,
    })),
  };
}

function normalizeSalesQuote(body, user) {
  const b = body ?? {};
  const deptCode = b.deptCode || user.deptCode;
  return {
    salesQuotationId: num(b.salesQuotationId),
    quoteNo: b.quoteNo ?? '',
    partnerCode: b.partnerCode ?? '',
    deptCode,
    title: b.title ?? '',
    quoteDate: b.quoteDate || today(),
    expiryDate: b.expiryDate || null,
    deliveryDate: b.deliveryDate || null,
    deliveryPlace: b.deliveryPlace ?? null,
    paymentTerms: b.paymentTerms ?? null,
    status: b.status ?? 'DRAFT',
    remarks: b.remarks ?? null,
    rowVer: b.rowVer ?? null,
    amount: 0, taxAmount: 0, netAmount: 0,
    costAmount: 0, costNetAmount: 0, grossProfit: 0, marginRate: 0,
    lines: (b.lines ?? []).map((l, i) => ({
      lineNo: i + 1,
      productCode: l.productCode || null,
      itemName: l.itemName ?? '',
      spec: l.spec ?? null,
      quantity: num(l.quantity),
      unitName: l.unitName ?? null,
      unitPrice: num(l.unitPrice),
      taxCode: l.taxCode ?? '',
      supplierPartnerCode: l.supplierPartnerCode || null,
      costUnitPrice: num(l.costUnitPrice),
      accountCode: l.accountCode ?? '',
      deptCode: l.deptCode || deptCode,
      remarks: l.remarks ?? null,
      amount: 0, taxAmount: 0, netAmount: 0,
      costAmount: 0, costTaxAmount: 0, costNetAmount: 0,
    })),
  };
}

function normalizeInvoice(body, user) {
  const b = body ?? {};
  const deptCode = b.deptCode || user.deptCode;
  return {
    invoiceId: num(b.invoiceId),
    invoiceNo: b.invoiceNo ?? '',
    salesQuotationId: b.salesQuotationId ? Number(b.salesQuotationId) : null,
    partnerCode: b.partnerCode ?? '',
    deptCode,
    title: b.title ?? '',
    invoiceDate: b.invoiceDate || today(),
    dueDate: b.dueDate || today(),
    periodFrom: b.periodFrom || null,
    periodTo: b.periodTo || null,
    status: b.status ?? 'DRAFT',
    remarks: b.remarks ?? null,
    rowVer: b.rowVer ?? null,
    amount: 0, taxAmount: 0, netAmount: 0,
    costAmount: 0, costNetAmount: 0, grossProfit: 0,
    lines: (b.lines ?? []).map((l, i) => ({
      lineNo: i + 1,
      productCode: l.productCode || null,
      itemName: l.itemName ?? '',
      spec: l.spec ?? null,
      quantity: num(l.quantity),
      unitName: l.unitName ?? null,
      unitPrice: num(l.unitPrice),
      costUnitPrice: num(l.costUnitPrice),
      accountCode: l.accountCode ?? '',
      deptCode: l.deptCode || deptCode,
      taxCode: l.taxCode ?? '',
      remarks: l.remarks ?? null,
      amount: 0, taxAmount: 0, netAmount: 0, costAmount: 0, costNetAmount: 0,
    })),
  };
}

function normalizeReceipt(body) {
  const b = body ?? {};
  return {
    receiptId: num(b.receiptId),
    receiptNo: b.receiptNo ?? '',
    partnerCode: b.partnerCode ?? '',
    partnerName: b.partnerName ?? '',
    receiptDate: b.receiptDate || today(),
    depositAccountCode: b.depositAccountCode ?? '',
    amount: num(b.amount),
    feeAmount: num(b.feeAmount),
    status: b.status ?? 'DRAFT',
    remarks: b.remarks ?? null,
    rowVer: b.rowVer ?? null,
    details: (b.details ?? []).map((d) => ({
      receiptDetailId: num(d.receiptDetailId),
      invoiceId: Number(d.invoiceId),
      invoiceNo: d.invoiceNo ?? null,
      invoiceTitle: d.invoiceTitle ?? null,
      invoiceDate: d.invoiceDate ?? null,
      dueDate: d.dueDate ?? null,
      invoiceAmount: num(d.invoiceAmount),
      alreadyReceived: num(d.alreadyReceived),
      appliedAmount: num(d.appliedAmount),
    })),
  };
}
