/** 掲示板・作業依頼。 */

import { Router } from 'express';
import { handler, requireLogin, qBool, qNum, qStr } from '../lib/http.js';

export const boardRouter = Router();
boardRouter.use(requireLogin);

/*============================================================
 * 掲示板
 *==========================================================*/

boardRouter.get('/bulletins', handler(async (req, res) => {
  res.json(await req.ctx.bulletin.search(req.ctx.user, {
    mineOnly: qBool(req, 'mineOnly'),
    status: qStr(req, 'status'),
    category: qStr(req, 'category'),
    importance: qStr(req, 'importance'),
    unreadOnly: qBool(req, 'unreadOnly'),
    includeExpired: qBool(req, 'includeExpired'),
    keyword: qStr(req, 'keyword'),
  }));
}));

boardRouter.get('/bulletins/new', handler(async (req, res) => {
  res.json(req.ctx.bulletin.createNew());
}));

/** 未読の件数 (ダッシュボードの表示に使う)。 */
boardRouter.get('/bulletins/unread-count', handler(async (req, res) => {
  res.json({ count: await req.ctx.bulletin.countUnread(req.ctx.user) });
}));

boardRouter.get('/bulletins/:id', handler(async (req, res) => {
  const b = await req.ctx.bulletin.get(req.ctx.user, Number(req.params.id));
  if (!b) return res.status(404).json({ message: '対象の掲示が見つかりません。' });
  return res.json(b);
}));

boardRouter.get('/bulletins/:id/readers', handler(async (req, res) => {
  res.json({
    read: await req.ctx.bulletin.listReaders(Number(req.params.id)),
    unread: await req.ctx.bulletin.listUnreadUsers(Number(req.params.id)),
  });
}));

boardRouter.post('/bulletins/validate', handler(async (req, res) => {
  res.json(req.ctx.bulletin.validate(req.body ?? {}));
}));

boardRouter.post('/bulletins', handler(async (req, res) => {
  res.json(await req.ctx.bulletin.save(req.ctx.user, req.body ?? {}));
}));

boardRouter.post('/bulletins/:id/publish', handler(async (req, res) => {
  res.json(await req.ctx.bulletin.publish(req.ctx.user, Number(req.params.id)));
}));

boardRouter.post('/bulletins/:id/unpublish', handler(async (req, res) => {
  res.json(await req.ctx.bulletin.unpublish(req.ctx.user, Number(req.params.id)));
}));

boardRouter.post('/bulletins/:id/close', handler(async (req, res) => {
  res.json(await req.ctx.bulletin.close(req.ctx.user, Number(req.params.id)));
}));

boardRouter.post('/bulletins/:id/read', handler(async (req, res) => {
  await req.ctx.bulletin.markRead(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

boardRouter.delete('/bulletins/:id', handler(async (req, res) => {
  await req.ctx.bulletin.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*============================================================
 * 作業依頼
 *==========================================================*/

boardRouter.get('/tasks', handler(async (req, res) => {
  res.json(await req.ctx.task.search({
    status: qStr(req, 'status'),
    priority: qStr(req, 'priority'),
    assigneeUserId: qNum(req, 'assigneeUserId'),
    requesterUserId: qNum(req, 'requesterUserId'),
    deptCode: qStr(req, 'deptCode'),
    relatedType: qStr(req, 'relatedType'),
    relatedId: qNum(req, 'relatedId'),
    openOnly: qBool(req, 'openOnly'),
    overdueOnly: qBool(req, 'overdueOnly'),
    keyword: qStr(req, 'keyword'),
  }));
}));

boardRouter.get('/tasks/new', handler(async (req, res) => {
  res.json(req.ctx.task.createNew(req.ctx.user));
}));

/** 自分が担当している未完了の作業。 */
boardRouter.get('/tasks/mine', handler(async (req, res) => {
  res.json(await req.ctx.task.myOpenTasks(req.ctx.user));
}));

/** 担当者ごとの未完了件数 (負荷の目安)。 */
boardRouter.get('/tasks/workload', handler(async (req, res) => {
  res.json(await req.ctx.task.workloadSummary());
}));

/** 関連づけできる伝票の候補。 */
boardRouter.get('/tasks/related', handler(async (req, res) => {
  res.json(await req.ctx.task.listRelated(qStr(req, 'relatedType')));
}));

boardRouter.get('/tasks/:id', handler(async (req, res) => {
  const t = await req.ctx.task.get(Number(req.params.id));
  if (!t) return res.status(404).json({ message: '対象の作業依頼が見つかりません。' });
  return res.json(t);
}));

boardRouter.post('/tasks/validate', handler(async (req, res) => {
  res.json(req.ctx.task.validate(req.body ?? {}));
}));

boardRouter.post('/tasks', handler(async (req, res) => {
  res.json(await req.ctx.task.save(
    req.ctx.user, req.body ?? {}, req.body?.comment ?? null, req.body?.spentHours ?? 0));
}));

boardRouter.post('/tasks/:id/assign', handler(async (req, res) => {
  res.json(await req.ctx.task.assign(
    req.ctx.user, Number(req.params.id), Number(req.body?.assigneeUserId), req.body?.comment));
}));

boardRouter.post('/tasks/:id/progress', handler(async (req, res) => {
  res.json(await req.ctx.task.updateProgress(
    req.ctx.user, Number(req.params.id), req.body?.status, Number(req.body?.progressRate) || 0,
    Number(req.body?.spentHours) || 0, req.body?.comment));
}));

boardRouter.post('/tasks/:id/comments', handler(async (req, res) => {
  res.json(await req.ctx.task.addComment(
    req.ctx.user, Number(req.params.id), req.body?.comment, Number(req.body?.spentHours) || 0));
}));

boardRouter.post('/tasks/:id/cancel', handler(async (req, res) => {
  res.json(await req.ctx.task.cancel(req.ctx.user, Number(req.params.id), req.body?.reason));
}));

boardRouter.delete('/tasks/:id', handler(async (req, res) => {
  await req.ctx.task.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));
