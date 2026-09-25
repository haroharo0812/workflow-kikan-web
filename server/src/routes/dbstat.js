/**
 * データベースの負荷と使用状況。
 *
 * 参照はログインしていれば通す。記録を取る・消すのは管理者だけ
 * (サービス側でも同じ判定をしているので、ここを通らなくても守られる)。
 */

import { Router } from 'express';

import { handler, requireLogin, qNum, qStr } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';
import { TABLES, COMMON_GROUPS } from '../lib/table-catalog.js';

export const dbStatRouter = Router();
dbStatRouter.use(requireLogin);

/*============================================================
 * いまの負荷
 *==========================================================*/

/**
 * 断片化も調べるときは ?fragment=1。
 * ページを数えるぶん時間がかかるので、既定では調べない。
 */
dbStatRouter.get('/load', handler(async (req, res) => {
  const load = await req.ctx.dbStat.load(qStr(req, 'fragment') === '1');
  const thresholds = await req.ctx.dbStat.thresholds();

  res.json({ ...load, thresholds });
}));

dbStatRouter.get('/files', handler(async (req, res) => {
  res.json(await req.ctx.dbStat.files());
}));

/** テーブルと機能の対応。画面が「どの表がどの機能か」を出すために読む。 */
dbStatRouter.get('/catalog', handler(async (req, res) => {
  res.json({ tables: TABLES, commonGroups: COMMON_GROUPS });
}));

/*============================================================
 * 記録
 *==========================================================*/

dbStatRouter.get('/snapshots', handler(async (req, res) => {
  res.json(await req.ctx.dbStat.listSnapshots(qNum(req, 'max') ?? 200));
}));

dbStatRouter.get('/snapshots/:id', handler(async (req, res) => {
  const snapshot = await req.ctx.dbStat.getSnapshot(Number(req.params.id));
  if (!snapshot) return res.status(404).json({ error: '対象の記録が見つかりません。' });
  return res.json(snapshot);
}));

dbStatRouter.post('/snapshots', handler(async (req, res) => {
  res.json(await req.ctx.dbStat.take(req.ctx.user, req.body?.note));
}));

dbStatRouter.delete('/snapshots/:id', handler(async (req, res) => {
  await req.ctx.dbStat.deleteSnapshot(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/** 2 つの記録の差。 */
dbStatRouter.get('/compare', handler(async (req, res) => {
  const from = qNum(req, 'from');
  const to = qNum(req, 'to');

  if (!from || !to) throw new BusinessError('比べる 2 つの記録を選んでください。');
  if (from === to) throw new BusinessError('同じ記録どうしは比べられません。');

  res.json(await req.ctx.dbStat.compare(from, to));
}));
