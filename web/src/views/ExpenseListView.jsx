/**
 * 経費申請一覧。
 *
 * 検索して選び、右側で内容・承認ルート・履歴を見る。
 * 操作 (提出・取下げ・削除) はここから行う。
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { downloadCsv } from '../lib/csv.js';
import { ReportOutputButtons } from '../components/ReportOutput.jsx';
import { money } from '../lib/format.js';
import {
  Card, DataGrid, DateInput, ErrorText, Loading, PageHead, ReasonModal, Select, StatusBadge,
  StatRow, Stat, TextInput, Toolbar,
} from '../components/ui.jsx';
import { ExpenseDetail } from '../components/ExpenseDetail.jsx';

const STATUSES = [
  { value: 'DRAFT', label: '下書き' },
  { value: 'PENDING', label: '承認待ち' },
  { value: 'RETURNED', label: '差戻し' },
  { value: 'APPROVED', label: '承認済' },
  { value: 'JOURNALIZED', label: '仕訳起票済' },
  { value: 'PAID', label: '支払済' },
  { value: 'REJECTED', label: '却下' },
  { value: 'CANCELED', label: '取下げ' },
];

export default function ExpenseListView() {
  const { user } = useSession();
  const navigate = useNavigate();

  const [filter, setFilter] = useState({
    from: '', to: '', status: '', applicantUserId: '', keyword: '', mine: true,
  });
  const [applied, setApplied] = useState({ ...filter });
  const [selectedId, setSelectedId] = useState(null);
  const [reason, setReason] = useState(null);

  const query = {
    from: applied.from, to: applied.to, status: applied.status,
    keyword: applied.keyword,
    applicantUserId: applied.mine ? user.userId : (applied.applicantUserId || ''),
  };

  const list = useAsync(() => api.get(`/api/expense${qs(query)}`), [JSON.stringify(query)]);
  const detail = useAsync(
    () => (selectedId ? api.get(`/api/expense/${selectedId}`) : Promise.resolve(null)), [selectedId]);
  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);

  const act = useAction(async () => { await list.reload(); await detail.reload(); });

  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));
  const rows = list.data ?? [];

  const total = rows.reduce((s, r) => s + r.totalAmount, 0);
  const pending = rows.filter((r) => r.status === 'PENDING').length;

  return (
    <>
      <PageHead
        title="経費申請一覧"
        description="自分の申請と、検索した申請を確認します。下書きと差戻しは編集できます。"
      />

      <div className="filters" style={{ marginBottom: 12 }}>
        <DateInput label="申請日 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="申請日 (まで)" value={filter.to} onChange={set('to')} />
        <Select label="状態" value={filter.status} onChange={set('status')} empty="すべて" options={STATUSES} />
        <Select
          label="申請者"
          value={filter.mine ? 'me' : (filter.applicantUserId || '')}
          onChange={(v) => setFilter((f) => ({
            ...f, mine: v === 'me', applicantUserId: v === 'me' ? '' : v,
          }))}
          options={[
            { value: 'me', label: '自分' },
            ...(lookups?.users ?? []).map((u) => ({ value: String(u.userId), label: u.userName })),
          ]}
          empty="すべて"
        />
        <TextInput label="キーワード" value={filter.keyword} onChange={set('keyword')} />
        <button type="button" className="btn primary" onClick={() => setApplied({ ...filter })}>検索</button>
      </div>

      <StatRow>
        <Stat label="件数" value={rows.length} format="qty" unit="件" />
        <Stat label="合計金額" value={total} />
        <Stat label="承認待ち" value={pending} format="qty" unit="件" />
      </StatRow>

      <Toolbar>
        <button type="button" className="btn primary" onClick={() => navigate('/expense/new')}>
          新規申請
        </button>
        <button
          type="button" className="btn"
          disabled={!detail.data?.isEditable}
          onClick={() => navigate(`/expense/new?id=${selectedId}`)}
        >
          編集
        </button>
        <button
          type="button" className="btn"
          disabled={!detail.data?.isEditable}
          onClick={() => act.run(async () => {
            await api.post(`/api/expense/${selectedId}/submit`, {});
          })}
        >
          提出
        </button>
        <button
          type="button" className="btn"
          disabled={!detail.data || !['DRAFT', 'PENDING', 'RETURNED'].includes(detail.data.status)}
          onClick={() => setReason({ kind: 'cancel', title: '申請の取下げ', required: false })}
        >
          取下げ
        </button>
        <button
          type="button" className="btn danger"
          disabled={detail.data?.status !== 'DRAFT'}
          onClick={() => act.run(
            async () => { await api.del(`/api/expense/${selectedId}`); setSelectedId(null); },
            { confirmMessage: 'この下書きを削除します。よろしいですか？' })}
        >
          削除
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('経費申請', rows, [
            { key: 'requestNo', header: '申請番号' },
            { key: 'requestDate', header: '申請日' },
            { key: 'applicantName', header: '申請者' },
            { key: 'deptName', header: '部門' },
            { key: 'title', header: '件名' },
            { key: 'paymentMethodName', header: '支払方法' },
            { key: 'totalAmount', header: '合計金額' },
            { key: 'statusName', header: '状態' },
            { key: 'journalNo', header: '仕訳番号' },
          ])}
        >
          CSV出力
        </button>
        <ReportOutputButtons
          reportKey="rep.expense"
          title="経費申請一覧"
          rows={rows}
          fields={{
            RequestNo: 'requestNo',
            RequestDate: 'requestDate',
            Applicant: 'applicantName',
            Dept: 'deptName',
            Title: 'title',
            Method: 'paymentMethodName',
            TotalAmount: 'totalAmount',
            Status: 'statusName',
            JournalNo: 'journalNo',
          }}
        />
      </Toolbar>

      <ErrorText>{list.error || act.error}</ErrorText>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 1fr)', gap: 14 }}>
        <div>
          {list.loading ? <Loading /> : (
            <DataGrid
              rows={rows}
              rowKey={(r) => r.requestId}
              selectedKey={selectedId}
              onSelect={(r) => setSelectedId(r.requestId)}
              maxHeight="58vh"
              columns={[
                { key: 'requestNo', header: '申請番号', width: 135 },
                { key: 'requestDate', header: '申請日', width: 95, format: 'date' },
                { key: 'applicantName', header: '申請者', width: 95 },
                { key: 'title', header: '件名' },
                { key: 'totalAmount', header: '合計', width: 105, align: 'num', format: 'money' },
                {
                  key: 'statusName', header: '状態', width: 100,
                  render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
                },
              ]}
              empty="該当する申請はありません。"
            />
          )}
        </div>

        <div>
          {!selectedId ? (
            <Card title="内容">
              <div style={{ color: 'var(--sub)' }}>左の一覧から申請を選んでください。</div>
            </Card>
          ) : detail.loading ? <Loading /> : detail.data ? (
            <ExpenseDetail request={detail.data} />
          ) : <ErrorText>{detail.error}</ErrorText>}
        </div>
      </div>

      {reason && (
        <ReasonModal
          title={reason.title}
          required={reason.required}
          confirmLabel="取下げる"
          message="取下げると、承認の途中でも処理が終わります。"
          onClose={() => setReason(null)}
          onConfirm={async (text) => {
            setReason(null);
            await act.run(async () => {
              await api.post(`/api/expense/${selectedId}/cancel`, { comment: text });
            });
          }}
        />
      )}
    </>
  );
}
