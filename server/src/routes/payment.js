/** 債務 (未払金) と支払。 */

import { Router } from 'express';
import { handler, requireAccounting, requireLogin, qStr } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';
import { today } from '../db/values.js';

export const paymentRouter = Router();
paymentRouter.use(requireLogin);

/*--- 債務 ---*/

paymentRouter.get('/payables', handler(async (req, res) => {
  res.json(req.query.openOnly === '1'
    ? await req.ctx.payment.listOpenPayables(qStr(req, 'dueTo'))
    : await req.ctx.payment.listPayables({
      status: qStr(req, 'status'),
      dueTo: qStr(req, 'dueTo'),
      payeeType: qStr(req, 'payeeType'),
    }));
}));

paymentRouter.get('/payables/:id', handler(async (req, res) => {
  const p = await req.ctx.payment.getPayable(Number(req.params.id));
  if (!p) throw new BusinessError('対象の債務が見つかりません。', 404);
  res.json(p);
}));

/*--- 支払 ---*/

paymentRouter.get('/payments', handler(async (req, res) => {
  res.json(await req.ctx.payment.listPayments(
    qStr(req, 'from') ?? firstOfMonth(), qStr(req, 'to') ?? today()));
}));

paymentRouter.get('/payments/:id', handler(async (req, res) => {
  const p = await req.ctx.payment.getPayment(Number(req.params.id));
  if (!p) throw new BusinessError('対象の支払データが見つかりません。', 404);
  res.json(p);
}));

paymentRouter.post('/payments', requireAccounting, handler(async (req, res) => {
  const b = req.body ?? {};
  res.json(await req.ctx.payment.createPayment(req.ctx.user, {
    paymentDate: b.paymentDate || today(),
    payFromAccount: b.payFromAccount,
    payableIds: b.payableIds ?? [],
    remarks: b.remarks ?? null,
  }));
}));

paymentRouter.post('/payments/:id/confirm', requireAccounting, handler(async (req, res) => {
  res.json(await req.ctx.payment.confirmPayment(req.ctx.user, Number(req.params.id)));
}));

paymentRouter.delete('/payments/:id', requireAccounting, handler(async (req, res) => {
  await req.ctx.payment.deletePayment(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*--- 全銀データ ---*/

paymentRouter.post('/payments/:id/zengin', requireAccounting, handler(async (req, res) => {
  const r = await req.ctx.payment.exportZengin(req.ctx.user, Number(req.params.id));
  // 中身 (text) はブラウザからも保存できるよう、そのまま返す
  res.json(r);
}));

function firstOfMonth() {
  return `${today().slice(0, 7)}-01`;
}
