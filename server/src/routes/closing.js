/** 月次締め・決算・期首残高。 */

import { Router } from 'express';
import { handler, requireAccounting, requireLogin, qNum } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';

export const closingRouter = Router();
closingRouter.use(requireLogin);

/** 年度・期間の一覧 (画面の見出しに使う)。 */
closingRouter.get('/status', handler(async (req, res) => {
  const fiscalYear = qNum(req, 'fiscalYear') ?? await req.ctx.master.currentFiscalYear();
  const [years, periods] = await Promise.all([
    req.ctx.master.listFiscalYears(),
    req.ctx.master.listPeriods(fiscalYear),
  ]);
  res.json({ fiscalYear, years, periods });
}));

/*--- 月次締め ---*/

closingRouter.get('/monthly/check', handler(async (req, res) => {
  const fy = qNum(req, 'fiscalYear');
  const p = qNum(req, 'periodNo');
  if (!fy || !p) throw new BusinessError('締める会計期間を選んでください。');
  res.json(await req.ctx.closing.checkMonthlyClosing(fy, p));
}));

closingRouter.post('/monthly/close', requireAccounting, handler(async (req, res) => {
  const { fiscalYear, periodNo } = req.body ?? {};
  await req.ctx.closing.closeMonthly(req.ctx.user, Number(fiscalYear), Number(periodNo));
  res.json({ ok: true });
}));

closingRouter.post('/monthly/reopen', requireAccounting, handler(async (req, res) => {
  const { fiscalYear, periodNo, reason } = req.body ?? {};
  await req.ctx.closing.reopenMonthly(req.ctx.user, Number(fiscalYear), Number(periodNo), reason);
  res.json({ ok: true });
}));

/*--- 決算 ---*/

closingRouter.get('/year/check', handler(async (req, res) => {
  const fy = qNum(req, 'fiscalYear');
  if (!fy) throw new BusinessError('決算する会計年度を選んでください。');
  res.json(await req.ctx.closing.checkYearClosing(fy));
}));

closingRouter.post('/year/close', requireAccounting, handler(async (req, res) => {
  res.json(await req.ctx.closing.closeFiscalYear(req.ctx.user, Number(req.body?.fiscalYear)));
}));

closingRouter.post('/year/create', requireAccounting, handler(async (req, res) => {
  const { fiscalYear, startDate } = req.body ?? {};
  if (!fiscalYear || !startDate) throw new BusinessError('年度と開始日を入力してください。');
  await req.ctx.closing.createFiscalYear(req.ctx.user, Number(fiscalYear), startDate);
  res.json({ ok: true });
}));

/*--- 期首残高 ---*/

closingRouter.get('/opening-balance', handler(async (req, res) => {
  const fy = qNum(req, 'fiscalYear') ?? await req.ctx.master.currentFiscalYear();
  res.json({ fiscalYear: fy, rows: await req.ctx.closing.getOpeningBalances(fy) });
}));

closingRouter.put('/opening-balance', requireAccounting, handler(async (req, res) => {
  const { fiscalYear, balances } = req.body ?? {};
  await req.ctx.closing.saveOpeningBalances(req.ctx.user, Number(fiscalYear), balances ?? []);
  res.json({ ok: true });
}));
