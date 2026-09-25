/** 税務申告 : 消費税額試算表・消費税申告書・法人税申告書 (別表四)。 */

import { Router } from 'express';
import { handler, requireLogin, qNum, qStr } from '../lib/http.js';

export const taxRouter = Router();
taxRouter.use(requireLogin);

async function fiscalYear(req) {
  return qNum(req, 'fiscalYear') ?? await req.ctx.master.currentFiscalYear();
}

/*============================================================
 * 消費税
 *==========================================================*/

/** 消費税額試算表 (税区分ごとの課税標準・消費税額)。 */
taxRouter.get('/consumption/trial-balance', handler(async (req, res) => {
  res.json(await req.ctx.taxReturn.getTrialBalance(
    await fiscalYear(req), qNum(req, 'fromPeriod') ?? 1, qNum(req, 'toPeriod') ?? 13));
}));

/** 消費税申告書の試算。 */
taxRouter.get('/consumption', handler(async (req, res) => {
  res.json(await req.ctx.taxReturn.calculateConsumptionTax(
    await fiscalYear(req), qStr(req, 'method'), qNum(req, 'simpleCategory')));
}));

taxRouter.post('/consumption/save', handler(async (req, res) => {
  const calc = await req.ctx.taxReturn.calculateConsumptionTax(
    Number(req.body?.fiscalYear), req.body?.method ?? null, req.body?.simpleCategory ?? null);

  res.json(await req.ctx.taxReturn.saveConsumptionTaxReturn(
    req.ctx.user, calc, !!req.body?.fix, req.body?.remarks));
}));

/*============================================================
 * 法人税
 *==========================================================*/

/** 別表四の項目マスタ。 */
taxRouter.get('/corporate/items', handler(async (req, res) => {
  res.json(await req.ctx.taxReturn.listAdjustItems(true));
}));

/** 法人税申告書の試算 (別表四 + 税額計算)。 */
taxRouter.get('/corporate', handler(async (req, res) => {
  res.json(await req.ctx.taxReturn.calculateCorporateTax(await fiscalYear(req)));
}));

/** 別表四の加算・減算額を保存し、計算し直した結果を返す。 */
taxRouter.post('/corporate/adjustments', handler(async (req, res) => {
  res.json(await req.ctx.taxReturn.saveAdjustments(
    req.ctx.user, Number(req.body?.fiscalYear), req.body?.values ?? []));
}));

taxRouter.post('/corporate/save', handler(async (req, res) => {
  const calc = await req.ctx.taxReturn.calculateCorporateTax(Number(req.body?.fiscalYear));

  res.json(await req.ctx.taxReturn.saveCorporateTaxReturn(
    req.ctx.user, calc, !!req.body?.fix, req.body?.remarks));
}));

/*============================================================
 * 保存した申告書
 *==========================================================*/

taxRouter.get('/returns', handler(async (req, res) => {
  res.json(await req.ctx.taxReturn.listReturns(qNum(req, 'fiscalYear')));
}));

taxRouter.get('/returns/:year/:type', handler(async (req, res) => {
  const r = await req.ctx.taxReturn.getReturn(Number(req.params.year), req.params.type);
  if (!r) return res.status(404).json({ message: '保存された申告書がありません。' });
  return res.json(r);
}));

taxRouter.post('/returns/:year/:type/unfix', handler(async (req, res) => {
  res.json(await req.ctx.taxReturn.unfixReturn(
    req.ctx.user, Number(req.params.year), req.params.type, req.body?.reason));
}));
