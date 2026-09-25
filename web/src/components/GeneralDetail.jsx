/** 汎用申請の内容表示。一覧と承認待ちの両方から使う。 */

import { Card, DataGrid, StatusBadge } from './ui.jsx';
import { money, date as fmtDate } from '../lib/format.js';

export function GeneralDetail({ request }) {
  const r = request;
  const fields = [...(r.fields ?? [])].sort((a, b) => a.displayOrder - b.displayOrder);

  return (
    <>
      <Card title={`${r.requestNo}　${r.title}`}>
        <dl className="kv">
          <dt>種別</dt><dd>{r.typeName}</dd>
          <dt>申請者</dt><dd>{r.applicantName}（{r.deptName}）</dd>
          <dt>申請日</dt><dd>{fmtDate(r.requestDate)}</dd>
          {r.hasAmount && <><dt>{r.amountLabel}</dt><dd><b>{money(r.amount)} 円</b></dd></>}
          <dt>状態</dt><dd><StatusBadge status={r.status} label={r.statusName} /></dd>
          {r.remarks && <><dt>備考</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{r.remarks}</dd></>}
        </dl>
      </Card>

      {fields.length > 0 && (
        <Card title="入力項目">
          <dl className="kv">
            {fields.map((f) => (
              <div key={f.fieldNo} style={{ display: 'contents' }}>
                <dt>{f.fieldName}</dt>
                <dd>{r.values?.[f.fieldNo] || <span style={{ color: 'var(--sub)' }}>（未入力）</span>}</dd>
              </div>
            ))}
          </dl>
        </Card>
      )}

      {r.body && (
        <Card title={r.bodyLabel}>
          <div style={{ whiteSpace: 'pre-wrap' }}>{r.body}</div>
        </Card>
      )}

      <Card title="承認ルート">
        <DataGrid
          rows={r.tasks ?? []}
          rowKey={(t) => t.taskId}
          columns={[
            { key: 'stepNo', header: '段', width: 42, align: 'num' },
            { key: 'stepName', header: 'ステップ', width: 150 },
            {
              key: 'approverName', header: '承認者', width: 130,
              render: (t) => t.approverName
                ?? (t.approverType === 'ROLE' ? `${t.approverRole} の誰か` : ''),
            },
            {
              key: 'statusName', header: '状態', width: 90,
              render: (t) => <StatusBadge status={t.status} label={t.statusName} />,
            },
            { key: 'actedByName', header: '処理者', width: 110 },
            { key: 'actedAt', header: '処理日時', width: 140, format: 'datetime' },
            { key: 'comment', header: 'コメント' },
          ]}
          empty="まだ提出されていません。"
        />
      </Card>

      <Card title="処理履歴">
        <DataGrid
          rows={r.history ?? []}
          rowKey={(h) => h.historyId}
          columns={[
            { key: 'actedAt', header: '日時', width: 140, format: 'datetime' },
            { key: 'actionName', header: '操作', width: 90 },
            { key: 'actorName', header: '操作者', width: 110 },
            { key: 'comment', header: 'コメント' },
          ]}
          empty="履歴はありません。"
        />
      </Card>
    </>
  );
}
