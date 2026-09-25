/**
 * 粗利管理。
 *
 * 販売見積で見込んだ粗利と、そこから展開した請求・発注で出た実績粗利を並べる。
 * 差が出た案件がひと目で分かるようにする。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { money, percent } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  CheckBox, DataGrid, DateInput, ErrorText, Loading, NoteBox, PageHead,
  Select, Stat, StatRow, StatusBadge, TextInput, Toolbar,
} from '../components/ui.jsx';

export default function SalesProfitView() {
  const [filter, setFilter] = useState({ from: '', to: '', status: 'ACCEPTED', partnerCode: '', deptCode: '', keyword: '' });
  const [actualOnly, setActualOnly] = useState(false);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(() => api.get('/api/sales/quotations/profit' + qs(filter)), [filter]);

  const all = list.data ?? [];
  const rows = actualOnly ? all.filter((r) => r.hasActual) : all;
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  const sum = (key) => rows.reduce((s, r) => s + r[key], 0);
  const planNet = sum('planSalesNet');
  const actualNet = sum('actualSalesNet');

  return (
    <>
      <PageHead
        title="粗利管理"
        description="見積で見込んだ粗利と、請求・発注から出た実績粗利を並べます。"
      />

      <StatRow>
        <Stat label="予定売上 (税抜)" value={planNet} />
        <Stat label="予定粗利" value={sum('planGrossProfit')} />
        <Stat label="実績売上 (税抜)" value={actualNet} />
        <Stat label="実績粗利" value={sum('actualGrossProfit')} />
        <Stat
          label="実績粗利率" format="percent"
          value={actualNet === 0 ? 0 : sum('actualGrossProfit') * 100 / actualNet}
        />
      </StatRow>

      <Toolbar note="実績は「請求の売上 − 発注の原価」で見ています。">
        <DateInput label="見積日 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="見積日 (まで)" value={filter.to} onChange={set('to')} />
        <Select
          label="状態" value={filter.status} onChange={set('status')} empty="すべて"
          options={[
            { value: 'ACCEPTED', label: '受注' },
            { value: 'SUBMITTED', label: '提出済' },
            { value: 'LOST', label: '失注' },
            { value: 'DRAFT', label: '作成中' },
          ]}
        />
        <Select
          label="得意先" value={filter.partnerCode} onChange={set('partnerCode')} empty="すべて"
          options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
        />
        <Select
          label="部門" value={filter.deptCode} onChange={set('deptCode')} empty="すべて"
          options={(lookups?.departments ?? [])
            .filter((d) => d.deptCode !== '*')
            .map((d) => ({ value: d.deptCode, label: d.deptName }))}
        />
        <TextInput label="キーワード" value={filter.keyword} onChange={set('keyword')} />
        <CheckBox label="実績が出たものだけ" checked={actualOnly} onChange={setActualOnly} />
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('粗利管理', rows, [
            { header: '見積番号', key: 'quoteNo' },
            { header: '得意先', key: 'partnerName' },
            { header: '件名', key: 'title' },
            { header: '見積日', key: 'quoteDate' },
            { header: '状態', key: 'statusName' },
            { header: '予定売上', key: 'planSalesNet' },
            { header: '予定原価', key: 'planCostNet' },
            { header: '予定粗利', key: 'planGrossProfit' },
            { header: '予定粗利率', key: 'planMarginRate' },
            { header: '実績売上', key: 'actualSalesNet' },
            { header: '実績原価', key: 'actualCostNet' },
            { header: '実績粗利', key: 'actualGrossProfit' },
            { header: '実績粗利率', key: 'actualMarginRate' },
            { header: '差額', key: 'profitDifference' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      {rows.some((r) => r.hasActual && r.profitDifference < 0) && (
        <NoteBox title="予定を下回った案件があります">
          実績粗利が予定を下回っている案件は、差額が赤で出ます。原価の増減を確認してください。
        </NoteBox>
      )}

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.salesQuotationId}
          maxHeight="62vh"
          empty="条件に合う案件がありません。"
          columns={[
            { key: 'quoteNo', header: '見積番号', width: 135 },
            { key: 'partnerName', header: '得意先', width: 140 },
            { key: 'title', header: '件名' },
            { key: 'quoteDate', header: '見積日', width: 95, format: 'date' },
            {
              key: 'status', header: '状態', width: 75,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
            { key: 'planSalesNet', header: '予定売上', width: 115, align: 'num', format: 'money' },
            { key: 'planGrossProfit', header: '予定粗利', width: 110, align: 'num', format: 'money' },
            {
              key: 'planMarginRate', header: '予定率', width: 65, align: 'num',
              render: (r) => percent(r.planMarginRate),
            },
            {
              key: 'actualSalesNet', header: '実績売上', width: 115, align: 'num',
              render: (r) => (r.hasActual ? money(r.actualSalesNet) : '—'),
            },
            {
              key: 'actualGrossProfit', header: '実績粗利', width: 110, align: 'num',
              render: (r) => (r.hasActual
                ? <span className={r.actualGrossProfit < 0 ? 'minus' : ''}>{money(r.actualGrossProfit)}</span>
                : '—'),
            },
            {
              key: 'actualMarginRate', header: '実績率', width: 65, align: 'num',
              render: (r) => (r.hasActual ? percent(r.actualMarginRate) : '—'),
            },
            {
              key: 'profitDifference', header: '差額', width: 110, align: 'num',
              render: (r) => (r.hasActual
                ? <span className={r.profitDifference < 0 ? 'minus' : ''}>{money(r.profitDifference)}</span>
                : '—'),
            },
            {
              key: 'counts', header: '請求/発注', width: 85, align: 'center',
              render: (r) => `${r.invoiceCount} / ${r.orderCount}`,
            },
          ]}
        />
      )}
    </>
  );
}
