/**
 * 承認待ち。
 *
 * 自分が承認すべきものを、経費精算と汎用申請 (稟議など) のタブに分けて出す。
 * 内容を見てから承認・差戻し・却下を行う。
 */

import { useState } from 'react';
import { api } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import {
  Card, DataGrid, ErrorText, Loading, PageHead, ReasonModal, StatRow, Stat, Tabs, Toolbar,
} from '../components/ui.jsx';
import { ExpenseDetail } from '../components/ExpenseDetail.jsx';
import { GeneralDetail } from '../components/GeneralDetail.jsx';
import { money } from '../lib/format.js';

export default function ApprovalView() {
  const [tab, setTab] = useState('expense');

  const expense = useAsync(() => api.get('/api/expense/inbox'), []);
  const general = useAsync(() => api.get('/api/general/inbox'), []);

  const tabs = [
    { key: 'expense', label: `経費精算 (${expense.data?.length ?? 0})` },
    { key: 'general', label: `申請 (${general.data?.length ?? 0})` },
  ];

  return (
    <>
      <PageHead
        title="承認待ち"
        description="自分が承認する番になっているものだけが出ます。自分の申請は出ません。"
      />
      <Tabs tabs={tabs} active={tab} onChange={setTab} />

      {tab === 'expense' && <Inbox kind="expense" state={expense} />}
      {tab === 'general' && <Inbox kind="general" state={general} />}
    </>
  );
}

function Inbox({ kind, state }) {
  const [selectedId, setSelectedId] = useState(null);
  const [reason, setReason] = useState(null);

  const base = kind === 'expense' ? '/api/expense' : '/api/general';
  const idKey = kind === 'expense' ? 'requestId' : 'requestId';

  const detail = useAsync(
    () => (selectedId ? api.get(`${base}/${selectedId}`) : Promise.resolve(null)), [selectedId]);

  const act = useAction(async () => {
    setSelectedId(null);
    await state.reload();
  });

  const rows = state.data ?? [];
  const total = rows.reduce((s, r) => s + Number(r.totalAmount ?? r.amount ?? 0), 0);

  if (state.loading) return <Loading />;
  if (state.error) return <ErrorText>{state.error}</ErrorText>;

  const approve = () => act.run(async () => {
    await api.post(`${base}/${selectedId}/approve`, {});
  });

  return (
    <>
      <StatRow>
        <Stat label="承認待ち" value={rows.length} format="qty" unit="件" />
        <Stat label="金額の合計" value={total} />
      </StatRow>

      <Toolbar>
        <button type="button" className="btn primary" disabled={!selectedId || act.busy} onClick={approve}>
          承認
        </button>
        <button
          type="button" className="btn" disabled={!selectedId || act.busy}
          onClick={() => setReason({ action: 'return', title: '差戻し', label: '差戻す' })}
        >
          差戻し
        </button>
        <button
          type="button" className="btn danger" disabled={!selectedId || act.busy}
          onClick={() => setReason({ action: 'reject', title: '却下', label: '却下する' })}
        >
          却下
        </button>
      </Toolbar>

      <ErrorText>{act.error}</ErrorText>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.1fr)', gap: 14 }}>
        <DataGrid
          rows={rows}
          rowKey={(r) => r[idKey]}
          selectedKey={selectedId}
          onSelect={(r) => setSelectedId(r[idKey])}
          maxHeight="60vh"
          columns={[
            { key: 'requestNo', header: '番号', width: 135 },
            { key: 'applicantName', header: '申請者', width: 95 },
            { key: 'deptName', header: '部門', width: 95 },
            { key: 'title', header: '件名' },
            {
              key: 'totalAmount', header: '金額', width: 105, align: 'num',
              render: (r) => money(r.totalAmount ?? r.amount ?? 0),
            },
            { key: 'stepName', header: 'ステップ', width: 130 },
          ]}
          empty="承認待ちはありません。"
        />

        <div>
          {!selectedId ? (
            <Card title="内容">
              <div style={{ color: 'var(--sub)' }}>左の一覧から選ぶと内容が出ます。</div>
            </Card>
          ) : detail.loading ? <Loading /> : detail.data ? (
            kind === 'expense'
              ? <ExpenseDetail request={detail.data} />
              : <GeneralDetail request={detail.data} />
          ) : <ErrorText>{detail.error}</ErrorText>}
        </div>
      </div>

      {reason && (
        <ReasonModal
          title={reason.title}
          required
          confirmLabel={reason.label}
          message={reason.action === 'return'
            ? '申請者が直して出し直せる状態に戻します。理由を書いてください。'
            : 'この申請を終了させます。理由を書いてください。'}
          onClose={() => setReason(null)}
          onConfirm={async (text) => {
            const action = reason.action;
            setReason(null);
            await act.run(async () => {
              await api.post(`${base}/${selectedId}/${action}`, { comment: text });
            });
          }}
        />
      )}
    </>
  );
}
