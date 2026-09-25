/**
 * 製造小売 (SPA)。店舗・店舗在庫・販売計画・消化率。
 *
 * 参照はログインしていれば通す。
 * 書き込みはサービス側でも判定しているので、ここを通らなくても守られる。
 */

import { Router } from 'express';

import { handler, requireLogin, qNum, qStr } from '../lib/http.js';
import { today } from '../db/values.js';

export const spaRouter = Router();
spaRouter.use(requireLogin);

/*============================================================
 * 店舗
 *==========================================================*/

spaRouter.get('/stores', handler(async (req, res) => {
  res.json(await req.ctx.spa.listStores(qStr(req, 'all') !== '1'));
}));

spaRouter.post('/stores', handler(async (req, res) => {
  await req.ctx.spa.saveStore(req.ctx.user, req.body ?? {}, req.body?.isNew !== false);
  res.json({ ok: true });
}));

spaRouter.put('/stores/:code', handler(async (req, res) => {
  await req.ctx.spa.saveStore(req.ctx.user, { ...(req.body ?? {}), storeCode: req.params.code }, false);
  res.json({ ok: true });
}));

spaRouter.delete('/stores/:code', handler(async (req, res) => {
  await req.ctx.spa.deleteStore(req.ctx.user, req.params.code);
  res.json({ ok: true });
}));

/*============================================================
 * 店舗在庫
 *==========================================================*/

spaRouter.get('/stock', handler(async (req, res) => {
  res.json(await req.ctx.spa.listStoreStock(
    qStr(req, 'store') || null, qStr(req, 'product') || null, qStr(req, 'hideZero') === '1'));
}));

spaRouter.get('/moves', handler(async (req, res) => {
  const to = qStr(req, 'to') || today();
  const from = qStr(req, 'from') || to;
  res.json(await req.ctx.spa.listMoves(
    from, to, qStr(req, 'store') || null, qStr(req, 'type') || null, qNum(req, 'max') || 500));
}));

/** 本部 → 店舗の出荷。 */
spaRouter.post('/ship', handler(async (req, res) => {
  const b = req.body ?? {};
  const unitCost = await req.ctx.spa.shipToStore(req.ctx.user, b.storeCode, b.productCode,
    Number(b.quantity), b.moveDate || today(), b.stockState, b.description ?? null);
  res.json({ ok: true, unitCost });
}));

/** 店舗 → 店舗の移動。 */
spaRouter.post('/transfer', handler(async (req, res) => {
  const b = req.body ?? {};
  await req.ctx.spa.transferBetweenStores(req.ctx.user, b.fromStoreCode, b.toStoreCode,
    b.productCode, Number(b.quantity), b.moveDate || today(), b.description ?? null);
  res.json({ ok: true });
}));

/** 店舗 → 本部の返品。 */
spaRouter.post('/return', handler(async (req, res) => {
  const b = req.body ?? {};
  await req.ctx.spa.returnToWarehouse(req.ctx.user, b.storeCode, b.productCode,
    Number(b.quantity), b.moveDate || today(), b.stockState, b.description ?? null);
  res.json({ ok: true });
}));

/** 店頭売上。 */
spaRouter.post('/sales', handler(async (req, res) => {
  const b = req.body ?? {};
  const profit = await req.ctx.spa.registerSale(req.ctx.user, b.storeCode, b.productCode,
    Number(b.quantity), Number(b.salePrice), b.moveDate || today(), b.description ?? null);
  res.json({ ok: true, grossProfit: profit });
}));

/** 棚卸調整。数えた数をそのまま渡す (増減ではない)。 */
spaRouter.post('/adjust', handler(async (req, res) => {
  const b = req.body ?? {};
  const diff = await req.ctx.spa.adjustStoreStock(req.ctx.user, b.storeCode, b.productCode,
    Number(b.actualQuantity), b.moveDate || today(), b.reason ?? '');
  res.json({ ok: true, diff });
}));

/*============================================================
 * 販売計画
 *==========================================================*/

spaRouter.get('/plans', handler(async (req, res) => {
  res.json(await req.ctx.spa.listPlans(qStr(req, 'status') || null));
}));

spaRouter.get('/plans/:id', handler(async (req, res) => {
  const plan = await req.ctx.spa.getPlan(Number(req.params.id));
  if (!plan) return res.status(404).json({ message: '販売計画が見つかりません。' });
  return res.json(plan);
}));

spaRouter.post('/plans', handler(async (req, res) => {
  const planId = await req.ctx.spa.savePlan(req.ctx.user, { ...(req.body ?? {}), planId: 0 });
  res.json({ planId });
}));

spaRouter.put('/plans/:id', handler(async (req, res) => {
  const planId = await req.ctx.spa.savePlan(req.ctx.user,
    { ...(req.body ?? {}), planId: Number(req.params.id) });
  res.json({ planId });
}));

spaRouter.post('/plans/:id/fix', handler(async (req, res) => {
  await req.ctx.spa.fixPlan(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

spaRouter.delete('/plans/:id', handler(async (req, res) => {
  await req.ctx.spa.deletePlan(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/** 正味所要量 (保存はしない)。画面で内訳を見せるために使う。 */
spaRouter.get('/plans/:id/net', handler(async (req, res) => {
  res.json({
    lines: await req.ctx.spa.calculateNet(Number(req.params.id)),
    useSafetyStock: await req.ctx.spa.useSafetyStock(),
  });
}));

/** 生産計画へ展開する。 */
spaRouter.post('/plans/:id/release', handler(async (req, res) => {
  res.json(await req.ctx.spa.releaseToProduction(
    req.ctx.user, Number(req.params.id), req.body?.deptCode));
}));

/*============================================================
 * 製造原価 → 商品原価
 *==========================================================*/

spaRouter.get('/cost/candidates', handler(async (req, res) => {
  const method = qStr(req, 'method') || await req.ctx.spa.costMethod();
  res.json({ method, candidates: await req.ctx.spa.listCostCandidates(method) });
}));

spaRouter.get('/cost/history', handler(async (req, res) => {
  res.json(await req.ctx.spa.listCostHistory(qNum(req, 'max') || 200));
}));

spaRouter.post('/cost/apply', handler(async (req, res) => {
  const b = req.body ?? {};
  const method = b.method || await req.ctx.spa.costMethod();
  res.json(await req.ctx.spa.applyCost(req.ctx.user, b.productCode, method, b.remarks ?? null));
}));

/**
 * 候補をまとめて反映する。
 * 1 件で止めず、失敗したものだけ返す。途中で止まると、どこまで済んだか分からなくなる。
 */
spaRouter.post('/cost/apply-all', handler(async (req, res) => {
  const method = req.body?.method || await req.ctx.spa.costMethod();
  const candidates = await req.ctx.spa.listCostCandidates(method);

  const applied = [];
  const failed = [];

  for (const c of candidates) {
    try {
      applied.push(await req.ctx.spa.applyCost(req.ctx.user, c.productCode, method));
    } catch (ex) {
      failed.push({ productName: c.productName, message: ex.message });
    }
  }

  res.json({ applied, failed });
}));

/*============================================================
 * 消化率・粗利
 *==========================================================*/

spaRouter.get('/sell-through', handler(async (req, res) => {
  const to = qStr(req, 'to') || today();
  const from = qStr(req, 'from') || to;
  res.json(await req.ctx.spa.sellThrough(from, to, qStr(req, 'store') || null));
}));

/** 画面が使う設定 (消化率の注意しきい値・原価の引き継ぎ方)。 */
spaRouter.get('/settings', handler(async (req, res) => {
  res.json({
    warnPercent: await req.ctx.spa.warnPercent(),
    costMethod: await req.ctx.spa.costMethod(),
    useSafetyStock: await req.ctx.spa.useSafetyStock(),
  });
}));
