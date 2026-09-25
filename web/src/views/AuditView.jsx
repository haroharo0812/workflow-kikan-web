/**
 * 監査ログ。
 *
 * 誰が・いつ・何をしたかの記録。消せない・変えられないことが前提なので、
 * ここには検索と書き出しだけを置く。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { downloadCsv } from '../lib/csv.js';
import {
  DataGrid, ErrorText, Loading, PageHead, Select, TextInput, DateInput, Toolbar,
} from '../components/ui.jsx';
import { today } from '../lib/format.js';

export default function AuditView() {
  const [filter, setFilter] = useState({
    from: monthAgo(), to: today(), loginId: '', eventType: '', keyword: '', limit: 500,
  });
  const [applied, setApplied] = useState(filter);

  const { data: eventTypes } = useAsync(() => api.get('/api/master/audit/event-types'), []);
  const { data, error, loading } = useAsync(
    () => api.get(`/api/master/audit${qs(applied)}`), [applied]);

  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  return (
    <>
      <PageHead
        title="監査ログ"
        description="操作の記録です。記録は変更・削除できません。"
      />

      <div className="filters" style={{ marginBottom: 12 }}>
        <DateInput label="開始日" value={filter.from} onChange={set('from')} />
        <DateInput label="終了日" value={filter.to} onChange={set('to')} />
        <TextInput label="ログインID" value={filter.loginId} onChange={set('loginId')} />
        <Select
          label="操作" value={filter.eventType} onChange={set('eventType')} empty="すべて"
          options={(eventTypes ?? []).map((t) => ({ value: t, label: t }))}
        />
        <TextInput label="キーワード" value={filter.keyword} onChange={set('keyword')} />
        <Select
          label="最大件数" value={String(filter.limit)} onChange={(v) => set('limit')(Number(v))}
          options={[500, 1000, 2000, 5000].map((n) => ({ value: String(n), label: `${n} 件` }))}
        />
        <button type="button" className="btn primary" onClick={() => setApplied({ ...filter })}>
          検索
        </button>
      </div>

      <Toolbar note={data ? `${data.length} 件` : ''}>
        <button
          type="button" className="btn" disabled={!data?.length}
          onClick={() => downloadCsv('監査ログ', data, [
            { key: 'loggedAt', header: '日時' },
            { key: 'loginId', header: 'ログインID' },
            { key: 'eventType', header: '操作' },
            { key: 'targetType', header: '対象種別' },
            { key: 'targetId', header: '対象' },
            { key: 'detail', header: '内容' },
          ])}
        >
          CSV出力
        </button>
      </Toolbar>

      <ErrorText>{error}</ErrorText>
      {loading ? <Loading /> : (
        <DataGrid
          rows={data}
          rowKey={(r) => r.logId}
          maxHeight="65vh"
          columns={[
            { key: 'loggedAt', header: '日時', width: 150, format: 'datetime' },
            { key: 'loginId', header: 'ログインID', width: 110 },
            { key: 'eventType', header: '操作', width: 170 },
            { key: 'targetType', header: '対象種別', width: 110 },
            { key: 'targetId', header: '対象', width: 130 },
            { key: 'detail', header: '内容' },
          ]}
          empty="この条件の記録はありません。"
        />
      )}
    </>
  );
}

function monthAgo() {
  const d = new Date();
  d.setMonth(d.getMonth() - 1);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
