/**
 * 分析用データのコピー。
 *
 * 集計を本番のデータベースで回すと、業務の入力と取り合いになる。
 * 分析に要るテーブルとビューを別のデータベースへ写してから集計する。
 * コピー先は「作り直してよい」前提で扱い、書き戻しはしない。
 */

import { useState } from 'react';
import { api } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import {
  Card, ConfirmModal, DataGrid, ErrorText, Loading, NoteBox, OkBox, PageHead,
  Select, Stat, StatRow, StatusBadge, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function BiExportView() {
  const { user } = useSession();

  const [year, setYear] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [confirmRun, setConfirmRun] = useState(false);
  const [test, setTest] = useState(null);
  const [message, setMessage] = useState('');

  const { data: target, loading: targetLoading, error: targetError } =
    useAsync(() => api.get('/api/bi/export/target'), []);

  const { data: years } = useAsync(() => api.get('/api/master/fiscal-years'), []);
  const list = useAsync(() => api.get('/api/bi/export/snapshots?limit=50'), []);

  const snapshot = useAsync(
    () => (selectedId ? api.get(`/api/bi/export/snapshots/${selectedId}`) : Promise.resolve(null)),
    [selectedId]);

  const act = useAction(async () => { await list.reload(); });

  const rows = list.data ?? [];
  const canRun = ['ACCOUNTING', 'ADMIN'].includes(user.roleCode);
  const detail = snapshot.data;

  return (
    <>
      <PageHead
        title="分析用データのコピー"
        description="分析に要るテーブルとビューを、別のデータベースへ写します。"
      />

      <NoteBox title="コピー先の扱い">
        コピー先のテーブルは毎回作り直します。写した先で行を足したり直したりしても、
        次のコピーで消えます。集計用のビューは、コピー先で別に作ってください。
        コピー先・対象はシステム設定 (BI_TARGET_*) で変えられます。
      </NoteBox>

      {message && <OkBox title="実行しました">{message}</OkBox>}
      {test && (test.ok
        ? <OkBox title="接続を確認しました"><pre style={preStyle}>{test.message}</pre></OkBox>
        : <WarnBox title="接続できません"><pre style={preStyle}>{test.message}</pre></WarnBox>)}

      <ErrorText>{targetError || list.error || act.error}</ErrorText>

      {targetLoading ? <Loading /> : target && (
        <Card title="コピー先">
          <div className="kv">
            <dt>サーバー</dt><dd>{target.server}</dd>
            <dt>データベース</dt><dd>{target.database}</dd>
            <dt>認証</dt>
            <dd>
              {target.isIntegrated ? 'Windows 認証' : `SQL Server 認証 (${target.userId || '利用者未設定'})`}
              {!target.isIntegrated && !target.hasPassword && (
                <span className="minus">　パスワードが設定されていません</span>
              )}
            </dd>
            <dt>対象 ({target.tables.length} 件)</dt>
            <dd>{target.tables.length > 0 ? target.tables.join('、') : '設定されていません'}</dd>
          </div>

          <Toolbar note="会計年度を指定すると、年度の列を持つ対象だけその年度に絞ります。">
            <button
              type="button" className="btn" disabled={act.busy}
              onClick={() => act.run(async () => {
                setTest(await api.post('/api/bi/export/test'));
              })}
            >
              接続を確認
            </button>
            <Select
              label="会計年度" value={year} onChange={setYear} empty="すべての年度"
              options={(years?.years ?? []).map((y) => ({
                value: String(y.fiscalYear), label: `${y.fiscalYear}年度`,
              }))}
            />
            {canRun && (
              <button
                type="button" className="btn primary"
                disabled={act.busy || target.tables.length === 0}
                onClick={() => setConfirmRun(true)}
              >
                コピーを実行
              </button>
            )}
          </Toolbar>

          {!canRun && (
            <div style={{ color: 'var(--sub)' }}>
              コピーの実行は経理・システム管理者だけが行えます。
            </div>
          )}
        </Card>
      )}

      <Card title="実行履歴">
        {list.loading ? <Loading /> : (
          <>
            <StatRow>
              <Stat label="記録" value={rows.length} format="qty" unit="件" />
              <Stat label="成功" value={rows.filter((r) => r.isSuccess).length} format="qty" unit="件" />
              <Stat
                label="直近のコピー行数"
                value={rows[0]?.rowCountTotal ?? 0} format="qty" unit="行"
              />
            </StatRow>

            <DataGrid
              rows={rows}
              rowKey={(r) => r.snapshotId}
              selectedKey={selectedId}
              onSelect={(r) => setSelectedId(r.snapshotId)}
              maxHeight="34vh"
              empty="まだコピーを実行していません。"
              columns={[
                { key: 'snapshotId', header: 'No', width: 60, align: 'num' },
                { key: 'startedAt', header: '開始', width: 150, format: 'datetime' },
                { key: 'targetText', header: 'コピー先', width: 260 },
                {
                  key: 'fiscalYear', header: '年度', width: 75, align: 'num',
                  render: (r) => (r.fiscalYear ? `${r.fiscalYear}年度` : 'すべて'),
                },
                {
                  key: 'status', header: '結果', width: 80,
                  render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
                },
                { key: 'tableCount', header: '対象', width: 65, align: 'num' },
                { key: 'rowCountTotal', header: '行数', width: 95, align: 'num', format: 'qty' },
                { key: 'elapsedText', header: '所要', width: 80 },
                { key: 'createdByName', header: '実行者', width: 110 },
                { key: 'errorMessage', header: 'エラー' },
              ]}
            />
          </>
        )}
      </Card>

      {selectedId && (
        <Card title="対象ごとの結果">
          {snapshot.loading ? <Loading /> : detail && (
            <DataGrid
              rows={detail.tables}
              rowKey={(r) => r.snapshotTableId}
              maxHeight="30vh"
              empty="対象の記録がありません。"
              columns={[
                { key: 'tableName', header: '対象', width: 240 },
                {
                  key: 'resultText', header: '結果', width: 120, align: 'num',
                  render: (r) => (r.isSuccess
                    ? r.resultText : <span className="minus">{r.resultText}</span>),
                },
                { key: 'elapsedMs', header: '所要 (ms)', width: 100, align: 'num' },
                { key: 'errorMessage', header: 'エラー' },
              ]}
            />
          )}
        </Card>
      )}

      {confirmRun && target && (
        <ConfirmModal
          title="分析用データをコピーします"
          message={`${target.server} / ${target.database} へ ${target.tables.length} 件の対象を写します。`
            + 'コピー先のテーブルは作り直されます。'
            + (year ? `対象の年度は ${year}年度です。` : '年度では絞りません。')}
          confirmLabel="実行する"
          onClose={() => setConfirmRun(false)}
          onConfirm={() => act.run(async () => {
            const r = await api.post('/api/bi/export/run',
              { fiscalYear: year ? Number(year) : null });

            setMessage(`${r.statusName} : ${r.tableCount} 件 / `
              + `${r.rowCountTotal.toLocaleString('ja-JP')} 行 (${r.elapsedText})`
              + (r.errorMessage ? `　${r.errorMessage}` : ''));

            setSelectedId(r.snapshotId);
            setConfirmRun(false);
            setTest(null);
          })}
        />
      )}
    </>
  );
}

const preStyle = {
  margin: '4px 0 0', whiteSpace: 'pre-wrap', fontFamily: 'var(--mono)', fontSize: 12,
};
