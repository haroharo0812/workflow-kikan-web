/**
 * シャードを取り出して処理する働き手。C# 版の DistributedJobRunner に対応する。
 *
 * このクラス自身は「何をするか」を知らない。処理の中身は呼び出し側が渡す。
 * 1 つのジョブを複数のノードが同時に処理してよく、取り合いにはならない
 * (ClusterService.tryPickShard が 1 件ずつ確保する)。
 *
 * C# 版はスレッドで並行に動かすが、こちらは非同期の働き手を
 * maxParallel の数だけ走らせる。処理の重さは SQL Server 側にあるため、
 * 待っている間に他のシャードが進み、同じように速くなる。
 */

import * as Codes from '../lib/codes.js';

/** 1 シャードを処理した結果。 */
export function rows(n) {
  return { rowCount: Number(n) || 0, isEmpty: false };
}

/** 対象が無かったシャード。完了ではなく「対象なし」として記録する。 */
export const EMPTY = { rowCount: 0, isEmpty: true };

export class JobRunner {
  constructor(cluster) {
    this.cluster = cluster;
  }

  /**
   * ジョブのシャードを、無くなるまで処理する。
   * handler はシャード 1 件を処理し、扱った行数 (または EMPTY) を返す。
   * 例外を投げたシャードは失敗として記録し、他のシャードは続行する。
   */
  async run(jobId, handler, maxParallel = null, onProgress = null) {
    const cluster = this.cluster;
    const parallel = Math.max(1, maxParallel ?? cluster.maxParallel);

    const result = {
      jobId,
      doneShards: 0,
      failedShards: 0,
      skippedShards: 0,
      totalRows: 0,
      elapsedMs: 0,
      errors: [],
    };

    const started = Date.now();

    await cluster.registerNode();
    await cluster.startJob(jobId);
    await cluster.heartbeat(Codes.NodeBusy);

    const job = await cluster.getJob(jobId);
    const total = job?.totalShards ?? 0;
    let doneCount = 0;

    const worker = async () => {
      for (;;) {
        const shard = await cluster.tryPickShard(jobId);
        if (!shard) break;

        const shardStarted = Date.now();
        try {
          const outcome = await handler(shard);
          const elapsed = Date.now() - shardStarted;

          const isEmpty = outcome?.isEmpty === true;
          const rowCount = Number(outcome?.rowCount ?? outcome ?? 0) || 0;

          await cluster.completeShard(shard.shardId, rowCount, elapsed,
            isEmpty ? Codes.ShardSkipped : Codes.ShardDone);

          if (isEmpty) result.skippedShards++;
          else result.doneShards++;

          result.totalRows += rowCount;
        } catch (e) {
          const elapsed = Date.now() - shardStarted;

          await cluster.failShard(shard.shardId, e.message, elapsed);
          await cluster.log(jobId, shard.shardId, 'ERROR', `${shard.label} : ${e.message}`);

          result.failedShards++;
          result.errors.push(`${shard.label} : ${e.message}`);
        }

        doneCount++;
        if (onProgress) onProgress(doneCount, total, shard.label);
      }
    };

    try {
      await Promise.all(Array.from({ length: parallel }, () => worker()));
    } catch (e) {
      result.errors.push(e.message);
      await cluster.log(jobId, null, 'ERROR', e.message);
    } finally {
      result.elapsedMs = Date.now() - started;
      result.success = result.failedShards === 0;
      result.summary = summarize(result);

      await cluster.refreshJobStatus(jobId);
      await cluster.heartbeat(Codes.NodeOnline);
      await cluster.log(jobId, null, result.success ? 'INFO' : 'WARN',
        `このノードの処理を終えました。${result.summary}`);
    }

    return result;
  }

  /**
   * ジョブを作って、そのまま実行する。
   * 1 回で済ませたい呼び出し側のための短縮形。
   */
  async createAndRun(jobType, title, companyCode, keys, handler, options = {}) {
    const jobId = await this.cluster.createJob(
      jobType, title, companyCode, keys, options.requestedBy ?? null, options.parameters ?? null);

    return this.run(jobId, handler, options.maxParallel ?? null, options.onProgress ?? null);
  }
}

function summarize(r) {
  return `完了 ${r.doneShards} 件 / 失敗 ${r.failedShards} 件 / 対象なし ${r.skippedShards} 件`
    + ` / ${r.totalRows.toLocaleString('ja-JP')} 行 / ${(r.elapsedMs / 1000).toFixed(1)} 秒`;
}
