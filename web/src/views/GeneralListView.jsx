/** 申請一覧 (稟議など)。 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, DataGrid, DateInput, ErrorText, Loading, PageHead, ReasonModal, Select,
  StatusBadge, StatRow, Stat, TextInput, Toolbar,
} from '../components/ui.jsx';
import { GeneralDetail } from '../components/GeneralDetail.jsx';

const STATUSES = [
  { value: 'DRAFT', label: '下書き' },
  { value: 'PENDING', label: '承認待ち' },
  { value: 'RETURNED', label: '差戻し' },
  { value: 'APPROVED', label: '承認済' },
  { value: 'REJECTED', label: '却下' },
  { value: 'CANCELED', label: '取下げ' },
];

export default function GeneralListView() {
  const { user } = useSession();
  const navigate = useNavigate();

  const [filter, setFilter] = useState({
    from: '', to: '', status: '', requestTypeCode: '', keyword: '', mine: true,
  });
  const [applied, setApplied] = useState({ ...filter });
  const [selectedId, setSelectedId] = useState(null);
  const [reason, setReason] = useState(null);

  const query = {
    from: applied.from, to: applied.to, status: applied.status,
    requestTypeCode: applied.requestTypeCode, keyword: applied.keyword,
    applicantUserId: applied.mine ? user.userId : '',
  };

  const list = useAsync(() => api.get(`/api/general${qs(query)}`), [JSON.stringify(query)]);
  const detail = useAsync(
    () => (selectedId ? api.get(`/api/general/${selectedId}`) : Promise.resolve(null)), [selectedId]);
  const { data: types } = useAsync(() => api.get('/api/master/request-types'), []);

  const act = useAction(async () => { await list.reload(); await detail.reload(); });
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));
  const rows = list.data ?? [];

  return (
    <>
      <PageHead
        title="申請一覧 (稟議など)"
        description="稟議・購買・出張・押印・休暇などの申請です。種別ごとに入力項目が変わります。"
      />

      <div className="filters" style={{ marginBottom: 12 }}>
        <DateInput label="申請日 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="申請日 (まで)" value={filter.to} onChange={set('to')} />
        <Select
          label="種別" value={filter.requestTypeCode} onChange={set('requestTypeCode')} empty="すべて"
          options={(types ?? []).map((t) => ({ value: t.requestTypeCode, label: t.typeName }))}
        />
        <Select label="状態" value={filter.status} onChange={set('status')} empty="すべて" options={STATUSES} />
        <Select
          label="申請者" value={filter.mine ? 'me' : 'all'}
          onChange={(v) => set('mine')(v === 'me')}
          options={[{ value: 'me', label: '自分' }, { value: 'all', label: 'すべて' }]}
        />
        <TextInput label="キーワード" value={filter.keyword} onChange={set('keyword')} />
        <button type="button" className="btn primary" onClick={() => setApplied({ ...filter })}>検索</button>
      </div>

      <StatRow>
        <Stat label="件数" value={rows.length} format="qty" unit="件" />
        <Stat label="承認待ち" value={rows.filter((r) => r.status === 'PENDING').length} format="qty" unit="件" />
      </StatRow>

      <Toolbar>
        <button type="button" className="btn primary" onClick={() => navigate('/general/new')}>新規申請</button>
        <button
          type="button" className="btn" disabled={!detail.data?.isEditable}
          onClick={() => navigate(`/general/new?id=${selectedId}`)}
        >
          編集
        </button>
        <button
          type="button" className="btn" disabled={!detail.data?.isEditable}
          onClick={() => act.run(async () => { await api.post(`/api/general/${selectedId}/submit`, {}); })}
        >
          提出
        </button>
        <button
          type="button" className="btn"
          disabled={!detail.data || !['DRAFT', 'PENDING', 'RETURNED'].includes(detail.data.status)}
          onClick={() => setReason(true)}
        >
          取下げ
        </button>
        <button
          type="button" className="btn danger" disabled={detail.data?.status !== 'DRAFT'}
          onClick={() => act.run(
            async () => { await api.del(`/api/general/${selectedId}`); setSelectedId(null); },
            { confirmMessage: 'この下書きを削除します。よろしいですか？' })}
        >
          削除
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('申請', rows, [
            { key: 'requestNo', header: '申請番号' },
            { key: 'typeName', header: '種別' },
            { key: 'requestDate', header: '申請日' },
            { key: 'applicantName', header: '申請者' },
            { key: 'deptName', header: '部門' },
            { key: 'title', header: '件名' },
            { key: 'amount', header: '金額' },
            { key: 'statusName', header: '状態' },
          ])}
        >
          CSV出力
        </button>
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
                { key: 'requestNo', header: '申請番号', width: 130 },
                { key: 'typeName', header: '種別', width: 110 },
                { key: 'requestDate', header: '申請日', width: 95, format: 'date' },
                { key: 'applicantName', header: '申請者', width: 95 },
                { key: 'title', header: '件名' },
                { key: 'amount', header: '金額', width: 105, align: 'num', format: 'money' },
                {
                  key: 'statusName', header: '状態', width: 95,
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
            <GeneralDetail request={detail.data} />
          ) : <ErrorText>{detail.error}</ErrorText>}
        </div>
      </div>

      {reason && (
        <ReasonModal
          title="申請の取下げ" required={false} confirmLabel="取下げる"
          message="取下げると、承認の途中でも処理が終わります。"
          onClose={() => setReason(null)}
          onConfirm={async (text) => {
            setReason(null);
            await act.run(async () => {
              await api.post(`/api/general/${selectedId}/cancel`, { comment: text });
            });
          }}
        />
      )}
    </>
  );
}
