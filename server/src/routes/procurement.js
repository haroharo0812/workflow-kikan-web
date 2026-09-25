/** 購買 : 見積・発注。 */

import { Router } from 'express';
import { handler, requireLogin, qBool, qNum, qStr } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';
import { today } from '../db/values.js';

export const procurementRouter = Router();
procurementRouter.use(requireLogin);

function filterOf(req) {
  return {
    from: qStr(req, 'from'),
    to: qStr(req, 'to'),
    status: qStr(req, 'status'),
    partnerCode: qStr(req, 'partnerCode'),
    requestId: qNum(req, 'requestId'),
    keyword: qStr(req, 'keyword'),
    createdByUserId: qBool(req, 'mine') ? req.ctx.user.userId : null,
  };
}

/*============================================================
 * 見積
 *==========================================================*/

procurementRouter.get('/quotations', handler(async (req, res) => {
  res.json(await req.ctx.quotation.search(filterOf(req)));
}));

procurementRouter.get('/quotations/:id', handler(async (req, res) => {
  const q = await req.ctx.quotation.get(Number(req.params.id));
  if (!q) throw new BusinessError('対象の見積が見つかりません。', 404);
  res.json(q);
}));

/** 1 つの申請に紐づく見積 (比較表示用)。 */
procurementRouter.get('/quotations/by-request/:requestId', handler(async (req, res) => {
  res.json(await req.ctx.quotation.listByRequest(Number(req.params.requestId)));
}));

procurementRouter.post('/quotations/validate', handler(async (req, res) => {
  const q = normalizeQuotation(req.body);
  await req.ctx.quotation.recalculate(q);
  res.json({ quotation: q, issues: await req.ctx.quotation.validate(q) });
}));

procurementRouter.post('/quotations', handler(async (req, res) => {
  res.json(await req.ctx.quotation.save(req.ctx.user, normalizeQuotation(req.body)));
}));

procurementRouter.put('/quotations/:id', handler(async (req, res) => {
  res.json(await req.ctx.quotation.save(req.ctx.user, {
    ...normalizeQuotation(req.body), quotationId: Number(req.params.id),
  }));
}));

procurementRouter.post('/quotations/:id/adopt', handler(async (req, res) => {
  res.json(await req.ctx.quotation.adopt(req.ctx.user, Number(req.params.id), req.body?.reason));
}));

procurementRouter.post('/quotations/:id/reject', handler(async (req, res) => {
  res.json(await req.ctx.quotation.reject(req.ctx.user, Number(req.params.id), req.body?.reason));
}));

procurementRouter.post('/quotations/:id/reset', handler(async (req, res) => {
  res.json(await req.ctx.quotation.resetDecision(req.ctx.user, Number(req.params.id)));
}));

procurementRouter.delete('/quotations/:id', handler(async (req, res) => {
  await req.ctx.quotation.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*============================================================
 * 発注
 *==========================================================*/

procurementRouter.get('/orders', handler(async (req, res) => {
  res.json(await req.ctx.order.search(filterOf(req)));
}));

procurementRouter.get('/orders/settings', handler(async (req, res) => {
  res.json({ requestRequiredAmount: await req.ctx.order.requestRequiredAmount() });
}));

procurementRouter.get('/orders/:id', handler(async (req, res) => {
  const o = await req.ctx.order.get(Number(req.params.id));
  if (!o) throw new BusinessError('対象の発注が見つかりません。', 404);
  res.json(o);
}));

/** 採用した見積から、未保存の発注を組み立てて返す。 */
procurementRouter.get('/orders/from-quotation/:quotationId', handler(async (req, res) => {
  res.json(await req.ctx.order.createFromQuotation(
    req.ctx.user, Number(req.params.quotationId),
    qStr(req, 'accountCode') ?? await req.ctx.master.getConfig('ACC_COGS', '5110')));
}));

procurementRouter.post('/orders/validate', handler(async (req, res) => {
  const o = normalizeOrder(req.body, req.ctx.user);
  await req.ctx.order.recalculate(o);
  res.json({ order: o, issues: await req.ctx.order.validate(o) });
}));

procurementRouter.post('/orders', handler(async (req, res) => {
  res.json(await req.ctx.order.save(req.ctx.user, normalizeOrder(req.body, req.ctx.user)));
}));

procurementRouter.put('/orders/:id', handler(async (req, res) => {
  res.json(await req.ctx.order.save(req.ctx.user, {
    ...normalizeOrder(req.body, req.ctx.user), purchaseOrderId: Number(req.params.id),
  }));
}));

procurementRouter.post('/orders/:id/place', handler(async (req, res) => {
  res.json(await req.ctx.order.placeOrder(req.ctx.user, Number(req.params.id)));
}));

procurementRouter.post('/orders/:id/withdraw', handler(async (req, res) => {
  res.json(await req.ctx.order.withdrawOrder(req.ctx.user, Number(req.params.id), req.body?.reason));
}));

procurementRouter.get('/orders/:id/receipt-preview', handler(async (req, res) => {
  res.json(await req.ctx.order.previewReceiptJournal(
    Number(req.params.id), qStr(req, 'receivedDate') ?? today()));
}));

procurementRouter.post('/orders/:id/receive', handler(async (req, res) => {
  const b = req.body ?? {};
  res.json(await req.ctx.order.receive(
    req.ctx.user, Number(req.params.id), b.receivedDate || today(),
    b.note ?? null, b.postJournal !== false));
}));

procurementRouter.post('/orders/:id/cancel-receipt', handler(async (req, res) => {
  res.json(await req.ctx.order.cancelReceipt(req.ctx.user, Number(req.params.id), req.body?.reason));
}));

procurementRouter.post('/orders/:id/cancel', handler(async (req, res) => {
  res.json(await req.ctx.order.cancel(req.ctx.user, Number(req.params.id), req.body?.reason));
}));

procurementRouter.delete('/orders/:id', handler(async (req, res) => {
  await req.ctx.order.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*--- 画面から来た値を整える ---*/

function normalizeQuotation(body) {
  const b = body ?? {};
  return {
    quotationId: Number(b.quotationId ?? 0),
    quotationNo: b.quotationNo ?? '',
    requestId: b.requestId ? Number(b.requestId) : null,
    partnerCode: b.partnerCode ?? '',
    partnerQuoteNo: b.partnerQuoteNo ?? null,
    title: b.title ?? '',
    quotationDate: b.quotationDate || today(),
    validUntil: b.validUntil || null,
    deliveryDays: b.deliveryDays === '' || b.deliveryDays === null || b.deliveryDays === undefined
      ? null : Number(b.deliveryDays),
    paymentTerms: b.paymentTerms ?? null,
    status: b.status ?? 'DRAFT',
    remarks: b.remarks ?? null,
    rowVer: b.rowVer ?? null,
    amount: 0, taxAmount: 0, netAmount: 0,
    lines: (b.lines ?? []).map((l, i) => ({
      lineNo: i + 1,
      itemName: l.itemName ?? '',
      spec: l.spec ?? null,
      quantity: Number(l.quantity ?? 0),
      unitName: l.unitName ?? null,
      unitPrice: Number(l.unitPrice ?? 0),
      taxCode: l.taxCode ?? '',
      remarks: l.remarks ?? null,
      amount: 0, taxAmount: 0, netAmount: 0,
    })),
  };
}

function normalizeOrder(body, user) {
  const b = body ?? {};
  const deptCode = b.deptCode || user.deptCode;
  return {
    purchaseOrderId: Number(b.purchaseOrderId ?? 0),
    orderNo: b.orderNo ?? '',
    requestId: b.requestId ? Number(b.requestId) : null,
    quotationId: b.quotationId ? Number(b.quotationId) : null,
    salesQuotationId: b.salesQuotationId ? Number(b.salesQuotationId) : null,
    partnerCode: b.partnerCode ?? '',
    partnerName: b.partnerName ?? '',
    deptCode,
    title: b.title ?? '',
    orderDate: b.orderDate || today(),
    deliveryDate: b.deliveryDate || null,
    deliveryPlace: b.deliveryPlace ?? null,
    paymentTerms: b.paymentTerms ?? null,
    status: b.status ?? 'DRAFT',
    remarks: b.remarks ?? null,
    rowVer: b.rowVer ?? null,
    amount: 0, taxAmount: 0, netAmount: 0, deductibleTax: 0, nonDeductibleTax: 0,
    lines: (b.lines ?? []).map((l, i) => ({
      lineNo: i + 1,
      productCode: l.productCode ?? null,
      itemName: l.itemName ?? '',
      spec: l.spec ?? null,
      quantity: Number(l.quantity ?? 0),
      unitName: l.unitName ?? null,
      unitPrice: Number(l.unitPrice ?? 0),
      accountCode: l.accountCode ?? '',
      deptCode: l.deptCode || deptCode,
      taxCode: l.taxCode ?? '',
      remarks: l.remarks ?? null,
      amount: 0, taxAmount: 0, netAmount: 0, deductibleTax: 0, nonDeductibleTax: 0,
    })),
  };
}
