/**
 * データクラスタリングと処理分散。C# 版の ClusterService に対応する。
 *
 * 重い集計を「シャード」という単位に切り、統制データベースの
 * t_job_shard に並べる。処理する側 (ノード) は、待機中のシャードを
 * 1 件ずつ取り出して片づける。
 *
 * 取り出しは UPDATE ... OUTPUT の 1 文で行うため、複数のノードが
 * 同時に取りにきても同じシャードを 2 度処理することはない。
 * ノードは別プロセスでも別の PC でもよく、増やせばそのまま速くなる。
 */

import os from 'node:os';
import { control } from '../db/companies.js';
import { bool, dateTime, int, intOrNull, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { config } from '../config.js';

/** このプロセスのノード名。1 台で複数立てるときは config で分ける。 */
const NODE_ID = String(config.nodeId ?? '').trim() || `${os.hostname()}:${process.pid}`;

/** 同時に処理するシャードの数。 */
const MAX_PARALLEL = Number(config.clusterMaxParallel) > 0
  ? Number(config.clusterMaxParallel)
  : Math.max(2, Math.min(8, os.cpus().length));

function shorten(s, max) {
  const t = String(s ?? '');
  return t.length <= max ? t : t.slice(0, max);
}

export class ClusterService {
  constructor() {
    this.control = control;
    this.nodeId = NODE_ID;
    this.maxParallel = MAX_PARALLEL;
  }

  /*============================================================
   * ノード
   *==========================================================*/

  /** このプロセスをノードとして登録する。既に居れば生存時刻だけ更新する。 */
  async registerNode() {
    await control.execute(`
MERGE dbo.t_cluster_node WITH (HOLDLOCK) AS t
USING (SELECT @Id AS NodeId) AS s ON t.NodeId = s.NodeId
WHEN MATCHED THEN UPDATE SET
    LastHeartbeat = SYSDATETIME(), Status = @Status, MaxParallel = @Par
WHEN NOT MATCHED THEN INSERT (NodeId, MachineName, ProcessId, UserName, MaxParallel, Status)
    VALUES (@Id, @Machine, @Pid, @User, @Par, @Status);`, {
      Id: this.nodeId,
      Machine: os.hostname(),
      Pid: process.pid,
      User: os.userInfo().username,
      Par: this.maxParallel,
      Status: Codes.NodeOnline,
    });
  }

  async heartbeat(status = Codes.NodeOnline) {
    await control.execute(`
UPDATE dbo.t_cluster_node SET LastHeartbeat = SYSDATETIME(), Status = @Status
WHERE NodeId = @Id;`, { Id: this.nodeId, Status: status });
  }

  async unregisterNode() {
    try {
      await control.execute(`
UPDATE dbo.t_cluster_node SET Status = @Status, LastHeartbeat = SYSDATETIME()
WHERE NodeId = @Id;`, { Id: this.nodeId, Status: Codes.NodeOffline });
    } catch {
      /* 終了処理なので、失敗しても無視する */
    }
  }

  /** 生存通知が途絶えたノードを停止扱いにする。 */
  async markStaleNodesOffline(timeoutSeconds = 120) {
    return control.execute(`
UPDATE dbo.t_cluster_node
SET Status = @Offline
WHERE Status <> @Offline
  AND DATEDIFF(SECOND, LastHeartbeat, SYSDATETIME()) > @Timeout;`,
      { Offline: Codes.NodeOffline, Timeout: int(timeoutSeconds) });
  }

  async listNodes() {
    const rows = await control.query(`
SELECT NodeId, MachineName, ProcessId, UserName, MaxParallel, Status,
       StartedAt, LastHeartbeat, DoneShards
FROM dbo.t_cluster_node
ORDER BY Status, MachineName, ProcessId;`);

    return rows.map((r) => {
      const status = text(r.Status);
      const nodeId = text(r.NodeId);

      return {
        nodeId,
        machineName: text(r.MachineName),
        processId: int(r.ProcessId),
        userName: str(r.UserName),
        maxParallel: int(r.MaxParallel),
        status,
        statusName: Codes.NodeStatusName(status),
        isOnline: status !== Codes.NodeOffline,
        isSelf: nodeId === this.nodeId,
        startedAt: dateTime(r.StartedAt),
        lastHeartbeat: dateTime(r.LastHeartbeat),
        doneShards: int(r.DoneShards),
      };
    });
  }

  /*============================================================
   * 分割規則
   *==========================================================*/

  async listShardRules() {
    const rows = await control.query(`
SELECT JobType, JobName, SplitBy, MaxShardSize, DefaultParallel, Description, IsActive
FROM dbo.m_shard_rule ORDER BY JobType;`);

    return rows.map((r) => {
      const splitBy = text(r.SplitBy);
      return {
        jobType: text(r.JobType),
        jobName: text(r.JobName),
        splitBy,
        splitByName: Codes.SplitByName(splitBy),
        maxShardSize: int(r.MaxShardSize),
        defaultParallel: int(r.DefaultParallel),
        description: str(r.Description),
        isActive: bool(r.IsActive),
      };
    });
  }

  async getShardRule(jobType) {
    return (await this.listShardRules()).find((r) => r.jobType === jobType) ?? null;
  }

  /*============================================================
   * ジョブ
   *==========================================================*/

  /**
   * ジョブを作り、シャードを並べる。
   * keys は「シャード 1 件が処理する対象」を表す文字列 (会社コード・期・テーブル名など)。
   */
  async createJob(jobType, title, companyCode, keys, requestedBy = null, parameters = null) {
    const list = [...keys];
    if (list.length === 0) throw new BusinessError('処理する対象がありません。');

    return control.transaction(async (tx) => {
      const jobId = int(await tx.scalar(`
INSERT INTO dbo.t_job (JobType, Title, CompanyCode, Parameters, Status, TotalShards, RequestedBy)
OUTPUT INSERTED.JobId
VALUES (@Type, @Title, @Company, @Params, @Status, @Total, @By);`, {
        Type: jobType, Title: title,
        Company: companyCode || null, Params: parameters ?? null,
        Status: Codes.JobQueued, Total: list.length, By: requestedBy ?? null,
      }));

      let no = 0;
      for (const { key, label } of list) {
        no++;
        await tx.execute(`
INSERT INTO dbo.t_job_shard (JobId, ShardNo, ShardKey, ShardLabel, Status)
VALUES (@JobId, @No, @Key, @Label, @Status);`, {
          JobId: jobId, No: no, Key: key, Label: label ?? key, Status: Codes.ShardQueued,
        });
      }

      await tx.execute(`
INSERT INTO dbo.t_job_log (JobId, Level, NodeId, Message)
VALUES (@JobId, N'INFO', @Node, @Msg);`, {
        JobId: jobId, Node: this.nodeId,
        Msg: `ジョブを作成しました。シャード ${list.length} 件`,
      });

      return jobId;
    });
  }

  /**
   * 待機中のシャードを 1 件だけ確保する。
   * UPDATE ... OUTPUT なので、同時に呼ばれても 1 つのノードしか取れない。
   */
  async tryPickShard(jobId) {
    const row = await control.first(`
UPDATE TOP (1) s
SET Status = @Running, NodeId = @Node, Attempt = s.Attempt + 1, StartedAt = SYSDATETIME()
OUTPUT INSERTED.ShardId, INSERTED.JobId, INSERTED.ShardNo, INSERTED.ShardKey,
       INSERTED.ShardLabel, INSERTED.Status, INSERTED.NodeId, INSERTED.Attempt
FROM dbo.t_job_shard s WITH (READPAST, UPDLOCK)
WHERE s.JobId = @JobId AND s.Status = @Queued;`, {
      Running: Codes.ShardRunning, Queued: Codes.ShardQueued,
      Node: this.nodeId, JobId: jobId,
    });

    if (!row) return null;

    return {
      shardId: int(row.ShardId),
      jobId: int(row.JobId),
      shardNo: int(row.ShardNo),
      shardKey: text(row.ShardKey),
      shardLabel: str(row.ShardLabel),
      label: str(row.ShardLabel) || text(row.ShardKey),
      status: text(row.Status),
      nodeId: str(row.NodeId),
      attempt: int(row.Attempt),
    };
  }

  async completeShard(shardId, rows, elapsedMs, status = Codes.ShardDone) {
    await control.execute(`
UPDATE dbo.t_job_shard
SET Status = @Status, RowCountValue = @Rows, ElapsedMs = @Ms,
    FinishedAt = SYSDATETIME(), ErrorMessage = NULL
WHERE ShardId = @Id;`,
      { Id: shardId, Status: status, Rows: num(rows), Ms: Math.round(elapsedMs) });

    await control.execute(
      'UPDATE dbo.t_cluster_node SET DoneShards = DoneShards + 1 WHERE NodeId = @Node;',
      { Node: this.nodeId });
  }

  async failShard(shardId, message, elapsedMs) {
    await control.execute(`
UPDATE dbo.t_job_shard
SET Status = @Status, ElapsedMs = @Ms, FinishedAt = SYSDATETIME(), ErrorMessage = @Msg
WHERE ShardId = @Id;`, {
      Id: shardId, Status: Codes.ShardFailed,
      Ms: Math.round(elapsedMs), Msg: shorten(message, 1000),
    });
  }

  /** 失敗したシャードを待機中に戻して、もう一度流せるようにする。 */
  async retryFailedShards(jobId) {
    const n = await control.execute(`
UPDATE dbo.t_job_shard
SET Status = @Queued, NodeId = NULL, StartedAt = NULL, FinishedAt = NULL, ErrorMessage = NULL
WHERE JobId = @JobId AND Status = @Failed;`,
      { JobId: jobId, Queued: Codes.ShardQueued, Failed: Codes.ShardFailed });

    if (n > 0) {
      await control.execute(`
UPDATE dbo.t_job SET Status = @Queued, FinishedAt = NULL, ErrorMessage = NULL
WHERE JobId = @JobId;`, { JobId: jobId, Queued: Codes.JobQueued });

      await this.log(jobId, null, 'INFO', `失敗した ${n} 件を待機に戻しました。`);
    }
    return n;
  }

  async startJob(jobId) {
    await control.execute(`
UPDATE dbo.t_job
SET Status = @Running, StartedAt = ISNULL(StartedAt, SYSDATETIME())
WHERE JobId = @Id AND Status IN (@Queued, @Running);`,
      { Id: jobId, Running: Codes.JobRunning, Queued: Codes.JobQueued });
  }

  /** シャードの状況からジョブの進捗と状態を求め直す。 */
  async refreshJobStatus(jobId) {
    await control.execute(`
UPDATE j
SET DoneShards   = x.DoneCount,
    FailedShards = x.FailCount,
    TotalRows    = x.Rows,
    Status = CASE
        WHEN j.Status = @Canceled THEN @Canceled
        WHEN x.DoneCount + x.FailCount + x.SkipCount >= j.TotalShards AND x.FailCount > 0
            THEN @Failed
        WHEN x.DoneCount + x.FailCount + x.SkipCount >= j.TotalShards THEN @Done
        WHEN x.RunCount > 0 OR x.DoneCount > 0 OR x.FailCount > 0 THEN @Running
        ELSE @Queued END,
    FinishedAt = CASE
        WHEN x.DoneCount + x.FailCount + x.SkipCount >= j.TotalShards
            THEN ISNULL(j.FinishedAt, SYSDATETIME())
        ELSE NULL END
FROM dbo.t_job j
CROSS APPLY (
    SELECT
        SUM(CASE WHEN Status = @ShDone    THEN 1 ELSE 0 END) AS DoneCount,
        SUM(CASE WHEN Status = @ShFailed  THEN 1 ELSE 0 END) AS FailCount,
        SUM(CASE WHEN Status = @ShSkipped THEN 1 ELSE 0 END) AS SkipCount,
        SUM(CASE WHEN Status = @ShRunning THEN 1 ELSE 0 END) AS RunCount,
        ISNULL(SUM(CAST(RowCountValue AS BIGINT)), 0)        AS Rows
    FROM dbo.t_job_shard WHERE JobId = j.JobId
) x
WHERE j.JobId = @Id;`, {
      Id: jobId,
      Queued: Codes.JobQueued, Running: Codes.JobRunning,
      Done: Codes.JobDone, Failed: Codes.JobFailed, Canceled: Codes.JobCanceled,
      ShDone: Codes.ShardDone, ShFailed: Codes.ShardFailed,
      ShSkipped: Codes.ShardSkipped, ShRunning: Codes.ShardRunning,
    });

    const job = await this.getJob(jobId);
    if (!job) throw new BusinessError('ジョブが見つかりません。');
    return job;
  }

  async cancelJob(jobId) {
    await control.transaction(async (tx) => {
      await tx.execute(`
UPDATE dbo.t_job_shard SET Status = @Skipped, FinishedAt = SYSDATETIME()
WHERE JobId = @Id AND Status = @Queued;`,
        { Id: jobId, Skipped: Codes.ShardSkipped, Queued: Codes.ShardQueued });

      await tx.execute(
        'UPDATE dbo.t_job SET Status = @Canceled, FinishedAt = SYSDATETIME() WHERE JobId = @Id;',
        { Id: jobId, Canceled: Codes.JobCanceled });
    });

    await this.log(jobId, null, 'WARN', '利用者の操作で中止しました。');
    return this.getJob(jobId);
  }

  async setJobError(jobId, message) {
    await control.execute(`
UPDATE dbo.t_job SET Status = @Failed, ErrorMessage = @Msg, FinishedAt = SYSDATETIME()
WHERE JobId = @Id;`,
      { Id: jobId, Failed: Codes.JobFailed, Msg: shorten(message, 1000) });
  }

  /*============================================================
   * 参照
   *==========================================================*/

  async listJobs(f = {}) {
    const max = Math.min(2000, Math.max(1, Number(f.maxRows) || 200));

    const rows = await control.query(`
${JOB_SELECT}
WHERE (@Type IS NULL OR JobType = @Type)
  AND (@Status IS NULL OR Status = @Status)
  AND (@Company IS NULL OR CompanyCode = @Company)
ORDER BY JobId DESC
OFFSET 0 ROWS FETCH NEXT ${max} ROWS ONLY;`, {
      Type: f.jobType || null, Status: f.status || null, Company: f.companyCode || null,
    });

    return rows.map(shapeJob);
  }

  async getJob(jobId) {
    const row = await control.first(`${JOB_SELECT} WHERE JobId = @Id;`, { Id: jobId });
    if (!row) return null;

    const job = shapeJob(row);
    job.shards = await this.listShards(jobId);
    return job;
  }

  async listShards(jobId) {
    const rows = await control.query(`
SELECT ShardId, JobId, ShardNo, ShardKey, ShardLabel, Status, NodeId, Attempt,
       RowCountValue, ElapsedMs, StartedAt, FinishedAt, ErrorMessage
FROM dbo.t_job_shard WHERE JobId = @Id ORDER BY ShardNo;`, { Id: jobId });

    return rows.map((r) => {
      const status = text(r.Status);
      return {
        shardId: int(r.ShardId),
        jobId: int(r.JobId),
        shardNo: int(r.ShardNo),
        shardKey: text(r.ShardKey),
        shardLabel: str(r.ShardLabel),
        label: str(r.ShardLabel) || text(r.ShardKey),
        status,
        statusName: Codes.ShardStatusName(status),
        nodeId: str(r.NodeId),
        attempt: int(r.Attempt),
        rowCount: num(r.RowCountValue),
        elapsedMs: int(r.ElapsedMs),
        startedAt: dateTime(r.StartedAt),
        finishedAt: dateTime(r.FinishedAt),
        errorMessage: str(r.ErrorMessage),
      };
    });
  }

  async listLogs(jobId, maxRows = 300) {
    const max = Math.min(2000, Math.max(1, Number(maxRows) || 300));

    const rows = await control.query(`
SELECT TOP (${max})
       JobLogId, JobId, ShardId, LoggedAt, Level, NodeId, Message
FROM dbo.t_job_log WHERE JobId = @Id ORDER BY JobLogId DESC;`, { Id: jobId });

    return rows.map((r) => ({
      jobLogId: int(r.JobLogId),
      jobId: int(r.JobId),
      shardId: intOrNull(r.ShardId),
      loggedAt: dateTime(r.LoggedAt),
      level: text(r.Level),
      nodeId: str(r.NodeId),
      message: text(r.Message),
    }));
  }

  async log(jobId, shardId, level, message) {
    try {
      await control.execute(`
INSERT INTO dbo.t_job_log (JobId, ShardId, Level, NodeId, Message)
VALUES (@JobId, @ShardId, @Level, @Node, @Msg);`, {
        JobId: jobId, ShardId: shardId ?? null, Level: level,
        Node: this.nodeId, Msg: shorten(message, 1000),
      });
    } catch {
      /* ログの失敗で処理を止めない */
    }
  }

  /** 古いジョブを消す。既定では 30 日より前のもの。 */
  async purgeOldJobs(keepDays = 30) {
    return control.execute(`
DELETE FROM dbo.t_job
WHERE Status IN (@Done, @Canceled)
  AND FinishedAt IS NOT NULL
  AND DATEDIFF(DAY, FinishedAt, SYSDATETIME()) > @Days;`,
      { Done: Codes.JobDone, Canceled: Codes.JobCanceled, Days: int(keepDays) });
  }

  /** 画面の監視に使う、まとめた状態。 */
  async getMonitor(filter = {}) {
    const timeout = Number(await controlConfigValue('NODE_TIMEOUT_SECONDS', '120')) || 120;
    await this.markStaleNodesOffline(timeout);

    const [nodes, jobs, rules] = await Promise.all([
      this.listNodes(), this.listJobs(filter), this.listShardRules(),
    ]);

    return {
      nodeId: this.nodeId,
      maxParallel: this.maxParallel,
      nodeTimeoutSeconds: timeout,
      nodes,
      jobs,
      rules,
      running: jobs.filter((j) => j.status === Codes.JobRunning).length,
      failed: jobs.filter((j) => j.status === Codes.JobFailed).length,
    };
  }
}

/*============================================================
 * 共通
 *==========================================================*/

const JOB_SELECT = `
SELECT JobId, JobType, Title, CompanyCode, Parameters, Status, TotalShards, DoneShards,
       FailedShards, TotalRows, RequestedBy, QueuedAt, StartedAt, FinishedAt, ErrorMessage
FROM dbo.t_job`;

function shapeJob(r) {
  const status = text(r.Status);
  const totalShards = int(r.TotalShards);
  const doneShards = int(r.DoneShards);
  const failedShards = int(r.FailedShards);

  const queuedAt = dateTime(r.QueuedAt);
  const startedAt = dateTime(r.StartedAt);
  const finishedAt = dateTime(r.FinishedAt);

  const elapsedMs = startedAt && finishedAt
    ? new Date(finishedAt).getTime() - new Date(startedAt).getTime() : null;

  return {
    jobId: int(r.JobId),
    jobType: text(r.JobType),
    title: text(r.Title),
    companyCode: str(r.CompanyCode),
    parameters: str(r.Parameters),
    status,
    statusName: Codes.JobStatusName(status),
    isRunning: status === Codes.JobRunning || status === Codes.JobQueued,
    totalShards,
    doneShards,
    failedShards,
    progressRate: totalShards === 0
      ? 0 : Math.round((doneShards + failedShards) / totalShards * 1000) / 10,
    totalRows: num(r.TotalRows),
    requestedBy: str(r.RequestedBy),
    queuedAt,
    startedAt,
    finishedAt,
    elapsedText: elapsedMs === null ? '' : `${(elapsedMs / 1000).toFixed(1)} 秒`,
    errorMessage: str(r.ErrorMessage),
    shards: [],
  };
}

/** 統制データベースの設定を 1 件読む。 */
async function controlConfigValue(key, fallback) {
  const v = await control.scalar(
    'SELECT ConfigValue FROM dbo.m_control_config WHERE ConfigKey = @Key;', { Key: key });
  return v ?? fallback;
}
