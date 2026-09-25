/**
 * デモデータの切替。
 *
 * 参照はログインしていれば通す。切り替えはシステム管理者だけ
 * (サービス側でも同じ判定をしているので、ここを通らなくても守られる)。
 */

import { Router } from 'express';

import { handler, requireLogin, qNum } from '../lib/http.js';

export const demoDataRouter = Router();
demoDataRouter.use(requireLogin);

/** いまの状態と、消える対象の件数。 */
demoDataRouter.get('/state', handler(async (req, res) => {
  res.json({
    ...(await req.ctx.demoData.getState()),
    clearKeyword: await req.ctx.demoData.clearKeyword(),
  });
}));

/** 建設業 29 業種の一覧 (マスタにあるかどうかも返す)。 */
demoDataRouter.get('/construction-types', handler(async (req, res) => {
  res.json(await req.ctx.demoData.listConstructionTypes());
}));

demoDataRouter.get('/history', handler(async (req, res) => {
  res.json(await req.ctx.demoData.listHistory(qNum(req, 'max') || 100));
}));

/**
 * 伝票データを全部消す。
 * 押し間違いで消えると取り返しがつかないので、決められた語を送らせる。
 */
demoDataRouter.post('/clear', handler(async (req, res) => {
  const b = req.body ?? {};
  res.json(await req.ctx.demoData.clear(
    req.ctx.user, b.confirmation ?? '', b.note ?? null, b.clearAuditLog === true));
}));

/** 選んだ業種のデモに入れ替える。 */
demoDataRouter.post('/construction', handler(async (req, res) => {
  const b = req.body ?? {};
  res.json(await req.ctx.demoData.applyConstruction(req.ctx.user, b.constTypeCode, b.note ?? null));
}));
