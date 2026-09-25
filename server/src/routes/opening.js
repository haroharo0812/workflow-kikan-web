/**
 * 導入開始前の残高登録。
 *
 * 明細は表ごとにまとめて置き換える (PUT)。
 * 1 行ずつ足し引きさせると、画面の行と保存した行がずれたときに直せない。
 */

import { Router } from 'express';

import { handler, requireLogin } from '../lib/http.js';
import * as Codes from '../lib/codes.js';

export const openingRouter = Router();
openingRouter.use(requireLogin);

/*============================================================
 * 登録のまとまり
 *==========================================================*/

openingRouter.get('/', handler(async (req, res) => {
  res.json(await req.ctx.opening.listBatches());
}));

openingRouter.get('/settings', handler(async (req, res) => {
  res.json({
    tolerance: await req.ctx.opening.tolerance(),
    strict: await req.ctx.opening.strict(),
  });
}));

openingRouter.post('/', handler(async (req, res) => {
  const b = req.body ?? {};
  const openingId = await req.ctx.opening.createBatch(
    req.ctx.user, Number(b.fiscalYear), b.openingDate, b.title, b.remarks ?? null);
  res.json({ openingId });
}));

openingRouter.get('/:id', handler(async (req, res) => {
  res.json(await req.ctx.opening.getDetail(Number(req.params.id)));
}));

openingRouter.put('/:id', handler(async (req, res) => {
  await req.ctx.opening.updateBatch(req.ctx.user,
    { ...(req.body ?? {}), openingId: Number(req.params.id) });
  res.json({ ok: true });
}));

openingRouter.delete('/:id', handler(async (req, res) => {
  await req.ctx.opening.deleteBatch(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*============================================================
 * 明細 (表ごとに置き換える)
 *==========================================================*/

openingRouter.put('/:id/accounts', handler(async (req, res) => {
  await req.ctx.opening.saveAccounts(req.ctx.user, Number(req.params.id), req.body?.lines ?? []);
  res.json({ ok: true });
}));

openingRouter.put('/:id/receivables', handler(async (req, res) => {
  await req.ctx.opening.savePartnerLines(
    req.ctx.user, Number(req.params.id), Codes.OpeningAr, req.body?.lines ?? []);
  res.json({ ok: true });
}));

openingRouter.put('/:id/payables', handler(async (req, res) => {
  await req.ctx.opening.savePartnerLines(
    req.ctx.user, Number(req.params.id), Codes.OpeningAp, req.body?.lines ?? []);
  res.json({ ok: true });
}));

openingRouter.put('/:id/stocks', handler(async (req, res) => {
  await req.ctx.opening.saveStocks(req.ctx.user, Number(req.params.id), req.body?.lines ?? []);
  res.json({ ok: true });
}));

openingRouter.put('/:id/notes', handler(async (req, res) => {
  await req.ctx.opening.saveNotes(req.ctx.user, Number(req.params.id), req.body?.lines ?? []);
  res.json({ ok: true });
}));

openingRouter.put('/:id/projects', handler(async (req, res) => {
  await req.ctx.opening.saveProjects(req.ctx.user, Number(req.params.id), req.body?.lines ?? []);
  res.json({ ok: true });
}));

openingRouter.put('/:id/lots', handler(async (req, res) => {
  await req.ctx.opening.saveLots(req.ctx.user, Number(req.params.id), req.body?.lines ?? []);
  res.json({ ok: true });
}));

/*============================================================
 * 検算・確定
 *==========================================================*/

openingRouter.get('/:id/check', handler(async (req, res) => {
  res.json(await req.ctx.opening.check(Number(req.params.id)));
}));

openingRouter.post('/:id/fix', handler(async (req, res) => {
  res.json(await req.ctx.opening.fix(req.ctx.user, Number(req.params.id)));
}));

openingRouter.post('/:id/unfix', handler(async (req, res) => {
  await req.ctx.opening.unfix(req.ctx.user, Number(req.params.id), req.body?.reason ?? '');
  res.json({ ok: true });
}));
