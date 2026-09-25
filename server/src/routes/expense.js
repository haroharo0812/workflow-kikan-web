/** 経費精算。 */

import { Router } from 'express';
import { handler, requireLogin, qBool, qNum, qStr } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';

export const expenseRouter = Router();
expenseRouter.use(requireLogin);

expenseRouter.get('/', handler(async (req, res) => {
  res.json(await req.ctx.expense.search({
    from: qStr(req, 'from'), to: qStr(req, 'to'),
    status: qStr(req, 'status'),
    applicantUserId: qNum(req, 'applicantUserId'),
    deptCode: qStr(req, 'deptCode'),
    keyword: qStr(req, 'keyword'),
    approvedOnly: qBool(req, 'approvedOnly'),
  }));
}));

/** 自分が承認すべき申請。 */
expenseRouter.get('/inbox', handler(async (req, res) => {
  res.json(await req.ctx.expense.getApprovalInbox(req.ctx.user));
}));

expenseRouter.get('/:id', handler(async (req, res) => {
  const r = await req.ctx.expense.get(Number(req.params.id));
  if (!r) throw new BusinessError('対象の申請が見つかりません。', 404);
  res.json(r);
}));

/** 入力チェックだけを行う (保存はしない)。 */
expenseRouter.post('/validate', handler(async (req, res) => {
  const draft = normalize(req.body, req.ctx.user);
  await req.ctx.expense.recalculate(draft);
  res.json({ request: draft, issues: await req.ctx.expense.validate(draft) });
}));

expenseRouter.post('/', handler(async (req, res) => {
  const id = await req.ctx.expense.save(req.ctx.user, normalize(req.body, req.ctx.user));
  res.json(await req.ctx.expense.get(id));
}));

expenseRouter.put('/:id', handler(async (req, res) => {
  const id = await req.ctx.expense.save(req.ctx.user, {
    ...normalize(req.body, req.ctx.user), requestId: Number(req.params.id),
  });
  res.json(await req.ctx.expense.get(id));
}));

expenseRouter.delete('/:id', handler(async (req, res) => {
  await req.ctx.expense.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*--- ワークフロー ---*/

expenseRouter.post('/:id/submit', handler(async (req, res) => {
  await req.ctx.expense.submit(req.ctx.user, Number(req.params.id), req.body?.comment ?? null);
  res.json(await req.ctx.expense.get(Number(req.params.id)));
}));

expenseRouter.post('/:id/approve', handler(async (req, res) => {
  await req.ctx.expense.approve(req.ctx.user, Number(req.params.id), req.body?.comment ?? null);
  res.json(await req.ctx.expense.get(Number(req.params.id)));
}));

expenseRouter.post('/:id/reject', handler(async (req, res) => {
  await req.ctx.expense.reject(req.ctx.user, Number(req.params.id), req.body?.comment);
  res.json(await req.ctx.expense.get(Number(req.params.id)));
}));

expenseRouter.post('/:id/return', handler(async (req, res) => {
  await req.ctx.expense.return_(req.ctx.user, Number(req.params.id), req.body?.comment);
  res.json(await req.ctx.expense.get(Number(req.params.id)));
}));

expenseRouter.post('/:id/cancel', handler(async (req, res) => {
  await req.ctx.expense.cancel(req.ctx.user, Number(req.params.id), req.body?.comment ?? null);
  res.json(await req.ctx.expense.get(Number(req.params.id)));
}));

/** 画面から来た内容を、サービスが扱う形にそろえる。 */
function normalize(body, user) {
  const b = body ?? {};
  return {
    requestId: Number(b.requestId ?? 0),
    requestNo: b.requestNo ?? '',
    applicantUserId: Number(b.applicantUserId ?? user.userId),
    deptCode: b.deptCode ?? user.deptCode,
    requestDate: b.requestDate,
    title: b.title ?? '',
    paymentMethod: b.paymentMethod ?? 'REIMBURSE',
    advanceAmount: Number(b.advanceAmount ?? 0),
    partnerCode: b.partnerCode || null,
    remarks: b.remarks ?? null,
    status: b.status ?? 'DRAFT',
    statusName: b.statusName ?? '',
    isEditable: b.isEditable !== false,
    rowVer: b.rowVer ?? null,
    totalAmount: 0, totalTax: 0, totalNet: 0,
    lines: (b.lines ?? []).map((l, i) => ({
      lineNo: Number(l.lineNo ?? i + 1),
      expenseDate: l.expenseDate,
      categoryCode: l.categoryCode ?? '',
      accountCode: l.accountCode ?? '',
      deptCode: l.deptCode || b.deptCode || user.deptCode,
      partnerCode: l.partnerCode || null,
      description: l.description ?? '',
      attendees: l.attendees ?? null,
      amount: Number(l.amount ?? 0),
      taxCode: l.taxCode ?? '',
      taxAmount: 0, netAmount: 0, deductibleTax: 0, nonDeductibleTax: 0,
      hasReceipt: !!l.hasReceipt,
      hasInvoiceReg: !!l.hasInvoiceReg,
      invoiceRegNo: l.invoiceRegNo ?? null,
      receiptFileName: l.receiptFileName ?? null,
    })),
  };
}
