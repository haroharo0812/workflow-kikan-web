/** 処理分散 : ノードの監視・ジョブとシャードの状況。 */

import { Router } from 'express';
import { handler, requireLogin, qNum, qStr } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';

export const clusterRouter = Router();
clusterRouter.use(requireLogin);

function requireAdmin(req) {
  if (!req.ctx.user.isAdmin) {
    throw new BusinessError('処理分散の操作はシステム管理者だけが行えます。');
  }
}

/** ノード・ジョブ・分割規則をまとめて返す (画面の 1 回の読み込み用)。 */
clusterRouter.get('/monitor', handler(async (req, res) => {
  res.json(await req.ctx.cluster.getMonitor({
    jobType: qStr(req, 'jobType'),
    status: qStr(req, 'status'),
    companyCode: qStr(req, 'companyCode'),
    maxRows: qNum(req, 'maxRows') ?? 200,
  }));
}));

clusterRouter.get('/nodes', handler(async (req, res) => {
  res.json(await req.ctx.cluster.listNodes());
}));

clusterRouter.get('/rules', handler(async (req, res) => {
  res.json(await req.ctx.cluster.listShardRules());
}));

clusterRouter.get('/jobs', handler(async (req, res) => {
  res.json(await req.ctx.cluster.listJobs({
    jobType: qStr(req, 'jobType'),
    status: qStr(req, 'status'),
    companyCode: qStr(req, 'companyCode'),
    maxRows: qNum(req, 'maxRows') ?? 200,
  }));
}));

clusterRouter.get('/jobs/:id', handler(async (req, res) => {
  const job = await req.ctx.cluster.getJob(Number(req.params.id));
  if (!job) return res.status(404).json({ message: '対象のジョブが見つかりません。' });
  return res.json(job);
}));

clusterRouter.get('/jobs/:id/logs', handler(async (req, res) => {
  res.json(await req.ctx.cluster.listLogs(Number(req.params.id), qNum(req, 'maxRows') ?? 300));
}));

/** 失敗したシャードを待機に戻して、もう一度流せるようにする。 */
clusterRouter.post('/jobs/:id/retry', handler(async (req, res) => {
  requireAdmin(req);

  const n = await req.ctx.cluster.retryFailedShards(Number(req.params.id));
  res.json({ requeued: n, job: await req.ctx.cluster.getJob(Number(req.params.id)) });
}));

clusterRouter.post('/jobs/:id/cancel', handler(async (req, res) => {
  requireAdmin(req);
  res.json(await req.ctx.cluster.cancelJob(Number(req.params.id)));
}));

/** 進み具合を取り直す (実行中のジョブを画面で追うとき)。 */
clusterRouter.post('/jobs/:id/refresh', handler(async (req, res) => {
  res.json(await req.ctx.cluster.refreshJobStatus(Number(req.params.id)));
}));

/** 生存通知が途絶えたノードを停止扱いにする。 */
clusterRouter.post('/nodes/sweep', handler(async (req, res) => {
  requireAdmin(req);

  const n = await req.ctx.cluster.markStaleNodesOffline(qNum(req, 'timeoutSeconds') ?? 120);
  res.json({ marked: n, nodes: await req.ctx.cluster.listNodes() });
}));

/** 古いジョブを消す。 */
clusterRouter.post('/jobs/purge', handler(async (req, res) => {
  requireAdmin(req);

  const n = await req.ctx.cluster.purgeOldJobs(Number(req.body?.keepDays) || 30);
  res.json({ deleted: n });
}));
