/**
 * 処理分散の監視。
 *
 * 重い集計は「シャード」という単位に切って、統制データベースに並べる。
 * 処理する側 (ノード) は待機中のシャードを 1 件ずつ取り出して片づける。
 * この画面では、ノードの生死とジョブの進み具合を追える。
 */

import { useEffect, useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { percent, qty } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, CheckBox, ConfirmModal, DataGrid, ErrorText, Loading, NoteBox, OkBox,
  PageHead, Select, Stat, StatRow, StatusBadge, Tabs, Toolbar, WarnBox,
} from '../components/ui.jsx';

const JOB_STATUSES = [
  { value: 'QUEUED', label: '待機' },
  { value: 'RUNNING', label: '実行中' },
  { value: 'DONE', label: '完了' },
  { value: 'FAILED', label: '失敗あり' },
  { value: 'CANCELED', label: '中止' },
];

const JOB_TYPES = [
  { value: 'CONSOL_IMPORT', label: '連結 : 各社残高の取込' },
  { value: 'CONSOL_INTERCO', label: '連結 : 内部取引の抽出' },
  { value: 'BI_EXPORT', label: '分析用データのコピー' },
  { value: 'TRIAL_BALANCE', label: '試算表の集計' },
  { value: 'MRP', label: '所要量計算' },
  { value: 'PROJECT_COST', label: '工事原価の集計' },
];

/** 実行中のジョブがあるときの自動更新の間隔 (ミリ秒)。 */
const REFRESH_MS = 5000;

export default function ClusterMonitorView() {
  const { user } = useSession();

  const [filter, setFilter] = useState({ jobType: '', status: '', maxRows: 200 });
  const [selectedId, setSelectedId] = useState(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [tick, setTick] = useState(0);
  const [message, setMessage] = useState('');
  const [tab, setTab] = useState('shards');
  const [canceling, setCanceling] = useState(null);

  const monitor = useAsync(() => api.get('/api/cluster/monitor' + qs(filter)), [filter, tick]);

  const job = useAsync(
    () => (selectedId ? api.get(`/api/cluster/jobs/${selectedId}`) : Promise.resolve(null)),
    [selectedId, tick]);

  const logs = useAsync(
    () => (selectedId && tab === 'logs'
      ? api.get(`/api/cluster/jobs/${selectedId}/logs`) : Promise.resolve(null)),
    [selectedId, tab, tick]);

  const act = useAction(async () => { setTick((t) => t + 1); });

  const d = monitor.data;
  const nodes = d?.nodes ?? [];
  const jobs = d?.jobs ?? [];
  const rules = d?.rules ?? [];

  const running = jobs.filter((j) => j.status === 'RUNNING' || j.status === 'QUEUED');

  // 実行中のジョブがある間だけ、定期的に読み直す
  useEffect(() => {
    if (!autoRefresh || running.length === 0) return undefined;

    const timer = setInterval(() => setTick((t) => t + 1), REFRESH_MS);
    return () => clearInterval(timer);
  }, [autoRefresh, running.length]);

  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));
  const j = job.data;

  return (
    <>
      <PageHead
        title="処理分散"
        description="重い集計をシャードに切り、複数のノードで分担して処理します。"
      />

      <NoteBox title="しくみ">
        シャードの取り出しは 1 文の UPDATE ... OUTPUT で行うため、
        複数のノードが同時に取りにきても同じシャードを 2 度処理することはありません。
        ノードを増やせばそのまま速くなります。
      </NoteBox>

      {message && <OkBox title="実行しました">{message}</OkBox>}
      <ErrorText>{monitor.error || job.error || act.error}</ErrorText>

      {monitor.loading && !d ? <Loading /> : !d ? null : (
        <>
          <StatRow>
            <Stat label="ノード" value={nodes.length} format="qty" unit="台" />
            <Stat
              label="稼働中"
              value={nodes.filter((n) => n.isOnline).length} format="qty" unit="台"
            />
            <Stat label="このノードの並行数" value={d.maxParallel} format="qty" unit="件" />
            <Stat label="実行中のジョブ" value={running.length} format="qty" unit="件" />
            <Stat label="失敗のあるジョブ" value={d.failed} format="qty" unit="件" />
          </StatRow>

          <Card title="ノード">
            <Toolbar note={`このノード : ${d.nodeId}　生存通知が ${d.nodeTimeoutSeconds} 秒途絶えると停止扱いにします。`}>
              <CheckBox label="自動で更新する" checked={autoRefresh} onChange={setAutoRefresh} />
              <button type="button" className="btn" onClick={() => setTick((t) => t + 1)}>
                今すぐ更新
              </button>
              {user.isAdmin && (
                <button
                  type="button" className="btn" disabled={act.busy}
                  onClick={() => act.run(async () => {
                    const r = await api.post('/api/cluster/nodes/sweep');
                    setMessage(`停止扱いにしたノード : ${r.marked} 台`);
                  })}
                >
                  停止したノードを片づける
                </button>
              )}
            </Toolbar>

            <DataGrid
              rows={nodes}
              rowKey={(r) => r.nodeId}
              maxHeight={200}
              empty="ノードが登録されていません。ジョブを 1 回流すと登録されます。"
              columns={[
                {
                  key: 'nodeId', header: 'ノード', width: 240,
                  render: (r) => (r.isSelf ? <b>{r.nodeId}（このプロセス）</b> : r.nodeId),
                },
                { key: 'machineName', header: 'マシン', width: 150 },
                { key: 'processId', header: 'プロセス', width: 90, align: 'num' },
                { key: 'userName', header: '実行者', width: 130 },
                { key: 'maxParallel', header: '並行数', width: 80, align: 'num' },
                {
                  key: 'status', header: '状態', width: 90,
                  render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
                },
                { key: 'doneShards', header: '処理した数', width: 100, align: 'num' },
                { key: 'lastHeartbeat', header: '最終の生存通知', width: 160, format: 'datetime' },
                { key: 'startedAt', header: '開始', width: 160, format: 'datetime' },
              ]}
            />
          </Card>

          <Card title="ジョブ">
            <Toolbar note="行をクリックすると、シャードの内訳を下に出します。">
              <Select label="種類" value={filter.jobType} onChange={set('jobType')} empty="すべて" options={JOB_TYPES} />
              <Select label="状態" value={filter.status} onChange={set('status')} empty="すべて" options={JOB_STATUSES} />
              <button
                type="button" className="btn" disabled={jobs.length === 0}
                onClick={() => downloadCsv('ジョブ', jobs, [
                  { header: 'ジョブ', key: 'jobId' },
                  { header: '種類', key: 'jobType' },
                  { header: '名称', key: 'title' },
                  { header: '状態', key: 'statusName' },
                  { header: 'シャード', key: 'totalShards' },
                  { header: '完了', key: 'doneShards' },
                  { header: '失敗', key: 'failedShards' },
                  { header: '行数', key: 'totalRows' },
                  { header: '所要', key: 'elapsedText' },
                  { header: '要求者', key: 'requestedBy' },
                ])}
              >
                CSV
              </button>
              {user.isAdmin && (
                <button
                  type="button" className="btn" disabled={act.busy}
                  onClick={() => act.run(async () => {
                    const r = await api.post('/api/cluster/jobs/purge', { keepDays: 30 });
                    setMessage(`30 日より前の終わったジョブを ${r.deleted} 件 消しました。`);
                  })}
                >
                  古いジョブを消す
                </button>
              )}
            </Toolbar>

            <DataGrid
              rows={jobs}
              rowKey={(r) => r.jobId}
              selectedKey={selectedId}
              onSelect={(r) => setSelectedId(r.jobId)}
              maxHeight="32vh"
              empty="ジョブがありません。連結決算の取込などを実行すると記録されます。"
              columns={[
                { key: 'jobId', header: 'No', width: 65, align: 'num' },
                {
                  key: 'jobType', header: '種類', width: 180,
                  render: (r) => JOB_TYPES.find((t) => t.value === r.jobType)?.label ?? r.jobType,
                },
                { key: 'title', header: '名称', width: 260 },
                {
                  key: 'status', header: '状態', width: 90,
                  render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
                },
                {
                  key: 'progressRate', header: '進み具合', width: 180,
                  render: (r) => (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <div
                        className={`bar ${r.failedShards > 0 ? 'amber' : 'accent'}`}
                        style={{ flex: 1 }}
                      >
                        <span style={{ width: `${Math.min(100, r.progressRate)}%` }} />
                      </div>
                      <span style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>
                        {r.doneShards + r.failedShards}/{r.totalShards}
                      </span>
                    </div>
                  ),
                },
                {
                  key: 'failedShards', header: '失敗', width: 70, align: 'num',
                  render: (r) => (r.failedShards > 0
                    ? <span className="minus">{r.failedShards}</span> : '—'),
                },
                { key: 'totalRows', header: '行数', width: 100, align: 'num', format: 'qty' },
                { key: 'elapsedText', header: '所要', width: 90 },
                { key: 'requestedBy', header: '要求者', width: 110 },
                { key: 'queuedAt', header: '登録', width: 160, format: 'datetime' },
                {
                  key: 'cancel', header: '', width: 70, align: 'center',
                  render: (r) => (user.isAdmin && r.isRunning ? (
                    <button
                      type="button" className="btn small"
                      onClick={(ev) => { ev.stopPropagation(); setCanceling(r); }}
                    >
                      中止
                    </button>
                  ) : ''),
                },
              ]}
            />
          </Card>

          {j && (
            <Card title={`ジョブ ${j.jobId}　${j.title}`}>
              {j.errorMessage && <WarnBox title="エラー">{j.errorMessage}</WarnBox>}

              <div className="kv" style={{ marginBottom: 8 }}>
                <dt>状態</dt>
                <dd>{j.statusName}（{percent(j.progressRate)}）</dd>
                <dt>シャード</dt>
                <dd>
                  全 {j.totalShards} 件 / 完了 {j.doneShards} 件 / 失敗 {j.failedShards} 件
                </dd>
                <dt>扱った行数</dt><dd className="num">{qty(j.totalRows)}</dd>
                <dt>所要</dt><dd>{j.elapsedText || '実行中'}</dd>
              </div>

              <Tabs
                active={tab} onChange={setTab}
                tabs={[{ key: 'shards', label: 'シャード' }, { key: 'logs', label: 'ログ' }]}
              />

              {tab === 'shards' ? (
                <>
                  {user.isAdmin && j.failedShards > 0 && (
                    <Toolbar note="失敗したシャードを待機に戻すと、次の実行で拾い直されます。">
                      <button
                        type="button" className="btn primary" disabled={act.busy}
                        onClick={() => act.run(async () => {
                          const r = await api.post(`/api/cluster/jobs/${j.jobId}/retry`);
                          setMessage(`${r.requeued} 件を待機に戻しました。`);
                        })}
                      >
                        失敗した {j.failedShards} 件を待機に戻す
                      </button>
                    </Toolbar>
                  )}

                  <DataGrid
                    rows={j.shards}
                    rowKey={(r) => r.shardId}
                    maxHeight="32vh"
                    empty="シャードがありません。"
                    columns={[
                      { key: 'shardNo', header: 'No', width: 55, align: 'num' },
                      { key: 'label', header: '対象', width: 230 },
                      { key: 'shardKey', header: 'キー', width: 120 },
                      {
                        key: 'status', header: '状態', width: 90,
                        render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
                      },
                      { key: 'nodeId', header: '処理したノード', width: 220 },
                      { key: 'attempt', header: '試行', width: 60, align: 'num' },
                      { key: 'rowCount', header: '行数', width: 95, align: 'num', format: 'qty' },
                      { key: 'elapsedMs', header: '所要 (ms)', width: 95, align: 'num' },
                      { key: 'finishedAt', header: '完了', width: 160, format: 'datetime' },
                      { key: 'errorMessage', header: 'エラー' },
                    ]}
                  />
                </>
              ) : (
                logs.loading ? <Loading /> : (
                  <DataGrid
                    rows={logs.data ?? []}
                    rowKey={(r) => r.jobLogId}
                    maxHeight="32vh"
                    empty="ログがありません。"
                    columns={[
                      { key: 'loggedAt', header: '日時', width: 165, format: 'datetime' },
                      {
                        key: 'level', header: '種別', width: 70,
                        render: (r) => (r.level === 'ERROR'
                          ? <span className="minus">{r.level}</span> : r.level),
                      },
                      { key: 'nodeId', header: 'ノード', width: 220 },
                      { key: 'message', header: '内容' },
                    ]}
                  />
                )
              )}
            </Card>
          )}

          <Card title="分割の規則">
            <NoteBox title="規則の使いかた">
              ジョブの種類ごとに「何を単位に切るか」を決めてあります。
              1 シャードあたりの上限と既定の並行数は、この表の値を使います。
            </NoteBox>

            <DataGrid
              rows={rules}
              rowKey={(r) => r.jobType}
              maxHeight={220}
              empty="分割の規則が登録されていません。"
              columns={[
                { key: 'jobType', header: '種類', width: 160 },
                { key: 'jobName', header: '名称', width: 220 },
                { key: 'splitByName', header: '分割の単位', width: 120 },
                { key: 'maxShardSize', header: '1 シャードの上限', width: 130, align: 'num' },
                { key: 'defaultParallel', header: '既定の並行数', width: 115, align: 'num' },
                {
                  key: 'isActive', header: '有効', width: 55, align: 'center',
                  render: (r) => (r.isActive ? '○' : '—'),
                },
                { key: 'description', header: '説明' },
              ]}
            />
          </Card>
        </>
      )}

      {canceling && (
        <ConfirmModal
          title="ジョブを中止します"
          message={`ジョブ ${canceling.jobId} ${canceling.title} を中止します。`
            + 'まだ始まっていないシャードは「対象なし」になります。'
            + '処理中のシャードは、そのシャードが終わるまで続きます。'}
          danger
          onClose={() => setCanceling(null)}
          onConfirm={() => act.run(async () => {
            await api.post(`/api/cluster/jobs/${canceling.jobId}/cancel`);
            setCanceling(null);
            setMessage('ジョブを中止しました。');
          })}
        />
      )}
    </>
  );
}
