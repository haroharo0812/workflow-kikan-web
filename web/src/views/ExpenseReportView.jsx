/**
 * 経費集計。
 *
 * 費目別・部門別の 2 つを並べて出す。
 * 却下・取消・作成中は集計に入れない (サーバー側で除いている)。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { money } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, DateInput, ErrorText, Loading, PageHead, Stat, StatRow, Toolbar,
} from '../components/ui.jsx';

export default function ExpenseReportView() {
  const [from, setFrom] = useState(`${new Date().getFullYear()}-01-01`);
  const [to, setTo] = useState(`${new Date().getFullYear()}-12-31`);

  const rep = useAsync(
    () => api.get('/api/reports/expense-summary' + qs({ from, to })),
    [from, to]);

  const byCategory = rep.data?.byCategory ?? [];
  const byDept = rep.data?.byDept ?? [];
  const total = byCategory.reduce((s, r) => s + r.amount, 0);
  const count = byCategory.reduce((s, r) => s + r.count, 0);

  return (
    <>
      <PageHead
        title="経費集計"
        description="申請日で絞り込みます。却下・取消・作成中のものは含みません。"
      />

      <Toolbar>
        <DateInput label="申請日 (から)" value={from} onChange={setFrom} />
        <DateInput label="申請日 (まで)" value={to} onChange={setTo} />
        <button
          type="button" className="btn" disabled={byCategory.length === 0}
          onClick={() => downloadCsv('経費集計_費目別', byCategory, [
            { header: '費目コード', key: 'code' },
            { header: '費目', key: 'name' },
            { header: '金額', key: 'amount' },
            { header: '件数', key: 'count' },
          ])}
        >
          CSV (費目別)
        </button>
        <button
          type="button" className="btn" disabled={byDept.length === 0}
          onClick={() => downloadCsv('経費集計_部門別', byDept, [
            { header: '部門コード', key: 'code' },
            { header: '部門', key: 'name' },
            { header: '金額', key: 'amount' },
            { header: '件数', key: 'count' },
          ])}
        >
          CSV (部門別)
        </button>
      </Toolbar>

      <StatRow>
        <Stat label="合計金額" value={total} />
        <Stat label="明細件数" value={count} format="qty" unit="件" />
        <Stat label="費目数" value={byCategory.length} format="qty" unit="件" />
      </StatRow>

      <ErrorText>{rep.error}</ErrorText>

      {rep.loading ? <Loading /> : (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 14 }}>
          <Card title="費目別">
            <SummaryTable rows={byCategory} total={total} headKey="費目" />
          </Card>
          <Card title="部門別">
            <SummaryTable rows={byDept} total={byDept.reduce((s, r) => s + r.amount, 0)} headKey="部門" />
          </Card>
        </div>
      )}
    </>
  );
}

/** 一覧と、金額の割合を示す横棒。 */
function SummaryTable({ rows, total, headKey }) {
  const max = Math.max(1, ...rows.map((r) => r.amount));

  return (
    <div className="gridwrap" style={{ maxHeight: '52vh' }}>
      <table className="grid">
        <thead>
          <tr>
            <th style={{ width: 70 }}>コード</th>
            <th style={{ width: 130 }}>{headKey}</th>
            <th className="num" style={{ width: 115 }}>金額</th>
            <th className="num" style={{ width: 60 }}>件数</th>
            <th style={{ width: 110 }}>構成比</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td className="empty" colSpan={5}>対象の経費がありません。</td></tr>
          ) : rows.map((r) => (
            <tr key={r.code}>
              <td>{r.code}</td>
              <td>{r.name}</td>
              <td className="num">{money(r.amount)}</td>
              <td className="num">{r.count}</td>
              <td>
                <div className="bar" title={`${total > 0 ? Math.round(r.amount / total * 100) : 0}%`}>
                  <span style={{ width: `${(r.amount / max) * 100}%` }} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2}>合計</td>
            <td className="num">{money(total)}</td>
            <td className="num">{rows.reduce((s, r) => s + r.count, 0)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
