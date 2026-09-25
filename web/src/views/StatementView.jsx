/**
 * 損益計算書・貸借対照表。
 *
 * 行の種類 (section / detail / subtotal / total / blank) は
 * サーバーが決めて返すので、ここでは見た目を当てるだけにする。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { money } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import { ReportOutputButtons } from '../components/ReportOutput.jsx';
import {
  Card, ErrorText, Loading, PageHead, Select, Stat, StatRow, Tabs, Toolbar, WarnBox,
} from '../components/ui.jsx';
import { PeriodPicker, usePeriodFilter } from '../components/PeriodPicker.jsx';

export default function StatementView() {
  const f = usePeriodFilter();
  const [tab, setTab] = useState('pl');
  const [deptCode, setDeptCode] = useState('');

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);

  const rep = useAsync(
    () => (f.ready
      ? api.get(`/api/reports/${tab === 'pl' ? 'profit-and-loss' : 'balance-sheet'}`
        + qs({ fiscalYear: f.fiscalYear, toPeriod: f.toPeriod, deptCode }))
      : Promise.resolve(null)),
    [f.ready, f.fiscalYear, f.toPeriod, deptCode, tab]);

  const rows = rep.data?.rows ?? [];
  const s = rep.data?.summary ?? {};

  return (
    <>
      <PageHead
        title="財務諸表"
        description="転記済みの仕訳から作ります。期間は「年度のはじめから選んだ期間まで」の累計です。"
      />

      <Tabs
        active={tab} onChange={setTab}
        tabs={[{ key: 'pl', label: '損益計算書' }, { key: 'bs', label: '貸借対照表' }]}
      />

      <Toolbar note={deptCode ? '部門を絞ると、その部門の仕訳だけを集計します。' : ''}>
        <PeriodPicker filter={f} single />
        <Select
          label="部門" value={deptCode} onChange={setDeptCode} empty="全社"
          options={(lookups?.departments ?? [])
            .filter((d) => d.deptCode !== '*')
            .map((d) => ({ value: d.deptCode, label: d.deptName }))}
        />
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv(tab === 'pl' ? '損益計算書' : '貸借対照表',
            rows.filter((r) => r.kind !== 'blank'), [
              { header: '項目', key: 'title' },
              { header: '金額', key: 'amount' },
            ])}
        >
          CSV
        </button>
        <ReportOutputButtons
          reportKey={tab === 'pl' ? 'rep.pl' : 'rep.bs'}
          title={tab === 'pl' ? '損益計算書' : '貸借対照表'}
          subtitle={`${f.fiscalYear} 年度　${f.toPeriod} 期まで`}
          rows={rows.filter((r) => r.kind !== 'blank')}
          fields={{ Label: 'title', Amount: 'amount', Code: 'accountCode' }}
        />
      </Toolbar>

      {tab === 'pl' ? (
        <StatRow>
          <Stat label="売上高" value={s.sales} />
          <Stat label="売上総利益" value={s.grossProfit} />
          <Stat label="営業利益" value={s.operatingIncome} />
          <Stat label="経常利益" value={s.ordinaryIncome} />
          <Stat label="当期純利益" value={s.netIncome} />
        </StatRow>
      ) : (
        <StatRow>
          <Stat label="資産合計" value={s.assets} />
          <Stat label="負債合計" value={s.liabilities} />
          <Stat label="純資産合計" value={s.netAssets} />
          <Stat label="当期純利益" value={s.netIncome} />
        </StatRow>
      )}

      {tab === 'bs' && Math.round(s.difference ?? 0) !== 0 && (
        <WarnBox title="貸借差額があります">
          資産合計と「負債・純資産合計」が {money(s.difference)} 円ずれています。
          未転記の仕訳や、貸借の合わない仕訳がないか確認してください。
        </WarnBox>
      )}

      <ErrorText>{rep.error}</ErrorText>

      {rep.loading ? <Loading /> : (
        <Card title={`${rep.data?.fiscalYear ?? ''}年度 ${tab === 'pl' ? '損益計算書' : '貸借対照表'}`}>
          <div className="gridwrap" style={{ maxHeight: '62vh' }}>
            <table className="grid">
              <thead>
                <tr>
                  <th>項目</th>
                  <th className="num" style={{ width: 170 }}>金額</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className={rowClass(r)}>
                    <td className={`ind${Math.min(r.indent, 2)}`}>{r.title}</td>
                    <td className={`num ${r.amount < 0 ? 'minus' : ''}`}>
                      {r.kind === 'section' || r.kind === 'blank' ? '' : money(r.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}

function rowClass(r) {
  if (r.kind === 'section') return 'heading';
  if (r.kind === 'subtotal') return 'subtotal';
  if (r.kind === 'total') return 'total';
  if (r.kind === 'blank') return 'blank';
  return '';
}
