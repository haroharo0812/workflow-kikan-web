/** 帳票・集計・ダッシュボード。参照だけなので、ログインしていれば誰でも使える。 */

import { Router } from 'express';
import { handler, requireLogin, qNum, qStr } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';

export const reportsRouter = Router();
reportsRouter.use(requireLogin);

/** 年度の指定が無ければ、いま開いている年度を使う。 */
async function year(req) {
  return qNum(req, 'fiscalYear') ?? await req.ctx.master.currentFiscalYear();
}

/*--- 試算表 ---*/

reportsRouter.get('/trial-balance', handler(async (req, res) => {
  const fy = await year(req);
  res.json({
    fiscalYear: fy,
    rows: await req.ctx.report.getTrialBalance(
      fy, qNum(req, 'fromPeriod', 1), qNum(req, 'toPeriod', 13),
      qStr(req, 'deptCode'), req.query.includeTransfer === '1'),
  });
}));

/*--- 総勘定元帳 ---*/

reportsRouter.get('/ledger', handler(async (req, res) => {
  const accountCode = qStr(req, 'accountCode');
  if (!accountCode) throw new BusinessError('勘定科目を選んでください。');

  const fy = await year(req);
  res.json(await req.ctx.report.getLedger(
    fy, accountCode, qNum(req, 'fromPeriod', 1), qNum(req, 'toPeriod', 13), qStr(req, 'deptCode')));
}));

/*--- 補助簿 ---*/

reportsRouter.get('/sub-ledger', handler(async (req, res) => {
  const fy = await year(req);
  const from = qNum(req, 'fromPeriod', 1);
  const to = qNum(req, 'toPeriod', 13);
  const acc = qStr(req, 'accountCode');

  res.json(qStr(req, 'by') === 'partner'
    ? await req.ctx.report.getSubLedgerByPartner(fy, from, to, acc)
    : await req.ctx.report.getSubLedgerByDept(fy, from, to, acc));
}));

/*--- 損益計算書・貸借対照表 ---*/

reportsRouter.get('/profit-and-loss', handler(async (req, res) => {
  const fy = await year(req);
  res.json({
    fiscalYear: fy,
    ...await req.ctx.report.getProfitAndLoss(fy, qNum(req, 'toPeriod', 13), qStr(req, 'deptCode')),
  });
}));

reportsRouter.get('/balance-sheet', handler(async (req, res) => {
  const fy = await year(req);
  res.json({
    fiscalYear: fy,
    ...await req.ctx.report.getBalanceSheet(fy, qNum(req, 'toPeriod', 13), qStr(req, 'deptCode')),
  });
}));

/*--- 経費の集計 ---*/

reportsRouter.get('/expense-summary', handler(async (req, res) => {
  const from = qStr(req, 'from');
  const to = qStr(req, 'to');
  if (!from || !to) throw new BusinessError('集計する期間を指定してください。');

  const [byCategory, byDept] = await Promise.all([
    req.ctx.report.getExpenseByCategory(from, to),
    req.ctx.report.getExpenseByDept(from, to),
  ]);
  res.json({ from, to, byCategory, byDept });
}));

/*--- ダッシュボード ---*/

reportsRouter.get('/dashboard', handler(async (req, res) => {
  res.json(await req.ctx.report.getDashboard(req.ctx.user));
}));
