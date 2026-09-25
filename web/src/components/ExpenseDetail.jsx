/**
 * 経費申請の内容表示。
 * 一覧・承認待ちの両方から使うため、部品として切り出してある。
 */

import { Card, DataGrid, StatusBadge } from './ui.jsx';
import { money, date as fmtDate } from '../lib/format.js';

export function ExpenseDetail({ request, compact = false }) {
  const r = request;

  return (
    <>
      <Card title={`${r.requestNo}　${r.title}`}>
        <dl className="kv">
          <dt>申請者</dt><dd>{r.applicantName}（{r.deptName}）</dd>
          <dt>申請日</dt><dd>{fmtDate(r.requestDate)}</dd>
          <dt>支払方法</dt>
          <dd>
            {r.paymentMethodName}
            {r.paymentMethod === 'ADVANCE' && ` ／ 仮払 ${money(r.advanceAmount)} 円`}
            {r.partnerName && ` ／ ${r.partnerName}`}
          </dd>
          <dt>状態</dt>
          <dd>
            <StatusBadge status={r.status} label={r.statusName} />
            {r.journalNo && <span style={{ marginLeft: 8 }}>仕訳 {r.journalNo}</span>}
          </dd>
          <dt>合計</dt>
          <dd>
            <b>{money(r.totalAmount)} 円</b>
            <span style={{ color: 'var(--sub)', marginLeft: 10 }}>
              （うち控除対象消費税 {money(r.totalTax)} 円 ／ 費用計上額 {money(r.totalNet)} 円）
            </span>
          </dd>
          {r.remarks && <><dt>備考</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{r.remarks}</dd></>}
        </dl>
      </Card>

      <Card title={`明細 (${r.lines.length} 件)`}>
        <DataGrid
          rows={r.lines}
          rowKey={(l) => l.lineNo}
          columns={[
            { key: 'lineNo', header: 'No', width: 42, align: 'num' },
            { key: 'expenseDate', header: '発生日', width: 95, format: 'date' },
            { key: 'categoryName', header: '費目', width: 120 },
            { key: 'description', header: '摘要' },
            { key: 'partnerName', header: '取引先', width: 120 },
            { key: 'amount', header: '金額(税込)', width: 100, align: 'num', format: 'money' },
            { key: 'taxAmount', header: '消費税', width: 85, align: 'num', format: 'money' },
            {
              key: 'nonDeductibleTax', header: '控除外税', width: 85, align: 'num',
              render: (l) => (l.nonDeductibleTax > 0
                ? <span style={{ color: 'var(--warning)' }}>{money(l.nonDeductibleTax)}</span>
                : ''),
            },
            {
              key: 'hasReceipt', header: '領収書', width: 65, align: 'center',
              render: (l) => (l.hasReceipt ? '○' : ''),
            },
            {
              key: 'hasInvoiceReg', header: 'インボイス', width: 80, align: 'center',
              render: (l) => (l.hasInvoiceReg ? '○' : ''),
            },
          ]}
        />
      </Card>

      {!compact && (
        <>
          <Card title="承認ルート">
            <DataGrid
              rows={r.tasks}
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
                { key: 'stepNo', header: '段', width: 42, align: 'num' },
                { key: 'comment', header: 'コメント' },
              ]}
              empty="履歴はありません。"
            />
          </Card>
        </>
      )}
    </>
  );
}
