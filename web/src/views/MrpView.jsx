/**
 * 所要量計算 (MRP)。
 *
 * 確定した生産計画を部品表に沿って展開し、在庫と入荷予定を差し引いて
 * 正味所要量を出す。自社製造の分はそのまま製造ロットに落とせる。
 */

import { useEffect, useRef, useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { date, qty } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, CheckBox, DataGrid, ErrorText, Loading, NoteBox, PageHead,
  Select, Stat, StatRow, StatusBadge, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function MrpView() {
  const { user } = useSession();

  const [planId, setPlanId] = useState('');
  const [runId, setRunId] = useState(null);
  const [shortageOnly, setShortageOnly] = useState(true);
  const [message, setMessage] = useState('');

  const { data: plans } = useAsync(() => api.get('/api/manufacturing/plans'), []);
  const runs = useAsync(() => api.get('/api/manufacturing/mrp/runs' + qs({ planId })), [planId]);

  const results = useAsync(
    () => (runId
      ? api.get(`/api/manufacturing/mrp/runs/${runId}/results` + qs({ shortageOnly }))
      : Promise.resolve(null)),
    [runId, shortageOnly]);

  const act = useAction(async () => { await runs.reload(); });

  const runRows = runs.data ?? [];
  const rows = results.data ?? [];
  const fixedPlans = (plans ?? []).filter((p) => p.canRunMrp);

  // デスクトップ版 (C#・Java) と同じく、開いたときは計算にかけられる計画 (確定・完了) の先頭を選んでおく。
  // 利用者が「すべて」に戻したあとは選び直さない
  const planPicked = useRef(false);
  useEffect(() => {
    if (planPicked.current || !plans) return;
    planPicked.current = true;
    const first = plans.find((p) => p.canRunMrp || p.status === 'CLOSED');
    if (first && !planId) setPlanId(String(first.planId));
  }, [plans, planId]);

  // デスクトップ版と同じく、実行ログの先頭 (いちばん新しい実行) の結果を出しておく
  useEffect(() => {
    if (!runs.data) return;
    if (!runs.data.some((r) => r.mrpRunId === runId)) setRunId(runs.data[0]?.mrpRunId ?? null);
  }, [runs.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const makeCount = rows.filter((r) => r.sourceType === 'MAKE' && !r.isReleased && r.orderQty > 0).length;

  return (
    <>
      <PageHead
        title="所要量計算 (MRP)"
        description="部品表を展開し、在庫と入荷予定を差し引いて正味所要量を出します。"
      />

      <NoteBox title="計算のしかた">
        正味所要量 = 総所要量 − (在庫 + 入荷予定) + 安全在庫。
        ロットサイズで丸め、リードタイムだけ前倒しして着手日を決めます。
      </NoteBox>

      <Toolbar note="実行ログの行をクリックすると、その結果を下に出します。">
        <Select
          label="生産計画" value={planId} onChange={setPlanId} empty="すべて"
          style={{ minWidth: 280 }}
          options={(plans ?? []).map((p) => ({ value: String(p.planId), label: `${p.planNo} ${p.title}` }))}
        />
        <button
          type="button" className="btn primary"
          disabled={act.busy || !planId || !fixedPlans.some((p) => String(p.planId) === planId)}
          onClick={() => act.run(async () => {
            const run = await api.post('/api/manufacturing/mrp/run', { planId });
            setRunId(run.mrpRunId);
            setMessage(`${run.runNo} : 品目 ${run.productCount} / 手配要 ${run.shortageCount} 件 `
              + `(${run.elapsedMs} ミリ秒)`);
          })}
        >
          所要量計算を実行
        </button>
      </Toolbar>

      {!planId && <WarnBox title="生産計画を選んでください">確定した計画だけ計算にかけられます。</WarnBox>}
      {message && <NoteBox title="実行しました">{message}</NoteBox>}

      <ErrorText>{runs.error || results.error || act.error}</ErrorText>

      <Card title="実行ログ">
        {runs.loading ? <Loading /> : (
          <DataGrid
            rows={runRows}
            rowKey={(r) => r.mrpRunId}
            selectedKey={runId}
            onSelect={(r) => setRunId(r.mrpRunId)}
            maxHeight={220}
            empty="所要量計算の記録がありません。"
            columns={[
              { key: 'runNo', header: '実行番号', width: 150 },
              { key: 'planNo', header: '計画番号', width: 150 },
              { key: 'runAt', header: '実行日時', width: 150, format: 'datetime' },
              { key: 'runByName', header: '実行者', width: 110 },
              {
                key: 'status', header: '結果', width: 85,
                render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
              },
              { key: 'productCount', header: '品目', width: 70, align: 'num' },
              { key: 'shortageCount', header: '手配要', width: 75, align: 'num' },
              { key: 'elapsedMs', header: '所要 (ms)', width: 90, align: 'num' },
              { key: 'errorMessage', header: 'エラー' },
            ]}
          />
        )}
      </Card>

      {runId && (
        <Card title="計算結果">
          <StatRow>
            <Stat label="表示中" value={rows.length} format="qty" unit="行" />
            <Stat label="自社製造" value={rows.filter((r) => r.sourceType === 'MAKE').length} format="qty" unit="件" />
            <Stat label="購買" value={rows.filter((r) => r.sourceType === 'BUY').length} format="qty" unit="件" />
            <Stat label="手配済み" value={rows.filter((r) => r.isReleased).length} format="qty" unit="件" />
          </StatRow>

          <Toolbar note="自社製造の分だけ、ここから製造ロットを起こせます。購買と外注は各画面から手配してください。">
            <CheckBox label="不足しているものだけ" checked={shortageOnly} onChange={setShortageOnly} />
            {user.isAccountingStaff && makeCount > 0 && (
              <button
                type="button" className="btn primary" disabled={act.busy}
                onClick={() => act.run(async () => {
                  const r = await api.post(`/api/manufacturing/mrp/runs/${runId}/release`,
                    { deptCode: user.deptCode });
                  setMessage(`製造ロットを ${r.released} 件作成しました。`);
                  await results.reload();
                })}
              >
                製造ロットを {makeCount} 件作成
              </button>
            )}
            <button
              type="button" className="btn" disabled={rows.length === 0}
              onClick={() => downloadCsv('所要量計算', rows, [
                { header: '階層', key: 'bomLevel' },
                { header: '品目コード', key: 'productCode' },
                { header: '品目名', key: 'productName' },
                { header: '完成希望日', key: 'dueDate' },
                { header: '総所要', key: 'grossQty' },
                { header: '在庫', key: 'onHandQty' },
                { header: '入荷予定', key: 'scheduledQty' },
                { header: '安全在庫', key: 'safetyQty' },
                { header: '正味所要', key: 'netQty' },
                { header: '手配数', key: 'orderQty' },
                { header: '手配区分', key: 'sourceTypeName' },
                { header: '着手日', key: 'startDate' },
                { header: '仕入先', key: 'partnerName' },
              ])}
            >
              CSV
            </button>
          </Toolbar>

          {results.loading ? <Loading /> : (
            <DataGrid
              rows={rows}
              rowKey={(r) => r.mrpResultId}
              maxHeight="44vh"
              empty={shortageOnly ? '不足している品目はありません。' : '計算結果がありません。'}
              columns={[
                { key: 'bomLevel', header: '階層', width: 55, align: 'num' },
                {
                  key: 'productCode', header: '品目', width: 240,
                  render: (r) => (
                    <span style={{ paddingLeft: r.bomLevel * 12 }}>
                      {r.productCode} {r.productName ?? ''}
                    </span>
                  ),
                },
                { key: 'dueDate', header: '完成希望日', width: 105, format: 'date' },
                { key: 'grossQty', header: '総所要', width: 90, align: 'num', format: 'qty' },
                { key: 'onHandQty', header: '在庫', width: 85, align: 'num', format: 'qty' },
                { key: 'scheduledQty', header: '入荷予定', width: 90, align: 'num', format: 'qty' },
                { key: 'safetyQty', header: '安全在庫', width: 85, align: 'num', format: 'qty' },
                {
                  key: 'netQty', header: '正味所要', width: 90, align: 'num',
                  render: (r) => (r.netQty > 0
                    ? <b className="minus">{qty(r.netQty)}</b> : qty(r.netQty)),
                },
                { key: 'orderQty', header: '手配数', width: 90, align: 'num', format: 'qty' },
                { key: 'sourceTypeName', header: '手配区分', width: 90 },
                { key: 'startDate', header: '着手日', width: 100, format: 'date' },
                { key: 'partnerName', header: '仕入先', width: 140 },
                {
                  key: 'isReleased', header: '手配済', width: 70, align: 'center',
                  render: (r) => (r.isReleased ? '○' : ''),
                },
              ]}
            />
          )}
        </Card>
      )}
    </>
  );
}
