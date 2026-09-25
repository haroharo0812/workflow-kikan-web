/** BI : 予算・予実対比・管理会計・経営ダッシュボード・分析用データのコピー。 */

import { Router } from 'express';
import { handler, requireLogin, qNum, qStr, qBool } from '../lib/http.js';

export const biRouter = Router();
biRouter.use(requireLogin);

/** 会計年度。省略されたら現在の年度を使う。 */
async function fiscalYear(req) {
  return qNum(req, 'fiscalYear') ?? await req.ctx.master.currentFiscalYear();
}

function periods(req) {
  return { fromPeriod: qNum(req, 'fromPeriod'), toPeriod: qNum(req, 'toPeriod') };
}

/*============================================================
 * 予算
 *==========================================================*/

biRouter.get('/budgets', handler(async (req, res) => {
  res.json(await req.ctx.budget.listBudgets(qNum(req, 'fiscalYear')));
}));

biRouter.get('/budgets/accounts', handler(async (req, res) => {
  res.json(await req.ctx.budget.listAccounts());
}));

biRouter.get('/budgets/new', handler(async (req, res) => {
  res.json(req.ctx.budget.createNew(await fiscalYear(req), qStr(req, 'deptCode') || undefined));
}));

biRouter.get('/budgets/:id', handler(async (req, res) => {
  const b = await req.ctx.budget.get(Number(req.params.id));
  if (!b) return res.status(404).json({ message: '対象の予算が見つかりません。' });
  return res.json(b);
}));

biRouter.post('/budgets/validate', handler(async (req, res) => {
  res.json(req.ctx.budget.validate(req.body ?? {}));
}));

biRouter.post('/budgets', handler(async (req, res) => {
  res.json(await req.ctx.budget.save(req.ctx.user, req.body ?? {}));
}));

biRouter.post('/budgets/:id/fix', handler(async (req, res) => {
  res.json(await req.ctx.budget.fix(req.ctx.user, Number(req.params.id)));
}));

biRouter.post('/budgets/:id/unfix', handler(async (req, res) => {
  res.json(await req.ctx.budget.unfix(req.ctx.user, Number(req.params.id), req.body?.reason));
}));

biRouter.post('/budgets/:id/copy', handler(async (req, res) => {
  res.json(await req.ctx.budget.copyFrom(
    req.ctx.user, Number(req.params.id),
    Number(req.body?.fiscalYear), Number(req.body?.changeRate) || 0));
}));

biRouter.delete('/budgets/:id', handler(async (req, res) => {
  await req.ctx.budget.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*============================================================
 * 予実対比
 *==========================================================*/

biRouter.get('/variance', handler(async (req, res) => {
  res.json(await req.ctx.management.getVariance({
    fiscalYear: await fiscalYear(req),
    ...periods(req),
    deptCode: qStr(req, 'deptCode'),
    groupByDept: qBool(req, 'groupByDept'),
  }));
}));

/*============================================================
 * 管理会計
 *==========================================================*/

biRouter.get('/management', handler(async (req, res) => {
  const year = await fiscalYear(req);
  const { fromPeriod, toPeriod } = periods(req);

  res.json({
    fiscalYear: year,
    total: await req.ctx.management.getProfitTotal(year, fromPeriod, toPeriod),
    byDept: await req.ctx.management.getProfitByDept(year, fromPeriod, toPeriod),
    unclassified: await req.ctx.management.listUnclassifiedAccounts(),
    targetRate: await req.ctx.management.targetMarginRate(),
  });
}));

/** 経営ダッシュボード (グラフの元データをまとめて返す)。 */
biRouter.get('/dashboard', handler(async (req, res) => {
  const year = await fiscalYear(req);
  const { fromPeriod, toPeriod } = periods(req);

  res.json({
    fiscalYear: year,
    ...await req.ctx.management.getDashboard(year, fromPeriod, toPeriod, qStr(req, 'deptCode')),
  });
}));

biRouter.get('/trend', handler(async (req, res) => {
  res.json(await req.ctx.management.getMonthlyTrend(await fiscalYear(req), qStr(req, 'deptCode')));
}));

/*============================================================
 * 分析用データのコピー
 *==========================================================*/

biRouter.get('/export/target', handler(async (req, res) => {
  res.json(await req.ctx.biExport.loadTarget());
}));

biRouter.post('/export/test', handler(async (req, res) => {
  res.json(await req.ctx.biExport.testConnection());
}));

biRouter.get('/export/snapshots', handler(async (req, res) => {
  res.json(await req.ctx.biExport.listSnapshots(qNum(req, 'limit') ?? 50));
}));

biRouter.get('/export/snapshots/:id', handler(async (req, res) => {
  const s = await req.ctx.biExport.getSnapshot(Number(req.params.id));
  if (!s) return res.status(404).json({ message: '対象の実行記録が見つかりません。' });
  return res.json(s);
}));

biRouter.post('/export/run', handler(async (req, res) => {
  const year = req.body?.fiscalYear ? Number(req.body.fiscalYear) : null;
  res.json(await req.ctx.biExport.exportData(req.ctx.user, year));
}));
