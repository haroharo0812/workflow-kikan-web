/**
 * 予実対比。
 *
 * 予算と実績を並べ、差異と達成率を見る。
 * 差異の符号は科目の性質で意味が変わるため、
 * 「望ましい方向か」で色分けする (収益は超過が良く、費用は未消化が良い)。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { money, percent } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, CheckBox, DataGrid, ErrorText, Loading, NoteBox, PageHead,
  Select, Stat, StatRow, Toolbar, WarnBox,
} from '../components/ui.jsx';
import { PeriodPicker, usePeriodFilter } from '../components/PeriodPicker.jsx';

export default function VarianceView() {
  const period = usePeriodFilter({ defaultFrom: 1, defaultTo: 12 });

  const [deptCode, setDeptCode] = useState('');
  const [groupByDept, setGroupByDept] = useState(false);
  const [attentionOnly, setAttentionOnly] = useState(false);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);

  const query = {
    fiscalYear: period.fiscalYear,
    fromPeriod: period.fromPeriod,
    toPeriod: Math.min(12, period.toPeriod),
    deptCode,
    groupByDept: groupByDept ? 1 : '',
  };

  const list = useAsync(
    () => (period.ready ? api.get('/api/bi/variance' + qs(query)) : Promise.resolve(null)),
    [period.fiscalYear, period.fromPeriod, period.toPeriod, deptCode, groupByDept]);

  const all = list.data ?? [];
  const rows = attentionOnly ? all.filter((r) => r.needsAttention) : all;

  const revenue = all.filter((r) => r.isRevenue);
  const expense = all.filter((r) => r.isExpense);
  const attention = all.filter((r) => r.needsAttention);

  const total = (list2, key) => list2.reduce((s, r) => s + r[key], 0);

  return (
    <>
      <PageHead
        title="予実対比"
        description="予算と実績を並べ、差異と達成率を見ます。予算は指定した期間の月だけを足します。"
      />

      <NoteBox title="差異の見かた">
        収益は実績が予算を上回れば良い方向、費用は下回れば良い方向です。
        予算があり、望ましくない方向に 10% 以上ずれている行を「要確認」として色を付けます。
      </NoteBox>

      <Toolbar note="決算整理 (第 13 期間) は期中の損益に含めないため、対象は第 1〜12 期間です。">
        <PeriodPicker filter={period} />
        <Select
          label="部門" value={deptCode} onChange={setDeptCode} empty="すべて"
          options={(lookups?.departments ?? []).map((d) => ({
            value: d.deptCode, label: d.deptName,
          }))}
        />
        <CheckBox label="部門でまとめる" checked={groupByDept} onChange={setGroupByDept} />
        <CheckBox label="要確認だけ" checked={attentionOnly} onChange={setAttentionOnly} />
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('予実対比', rows, [
            { header: '部門', key: 'deptName' },
            { header: '科目コード', key: 'accountCode' },
            { header: '科目', key: 'accountName' },
            { header: '費用区分', key: 'costBehaviorName' },
            { header: '予算', key: 'budgetAmount' },
            { header: '実績', key: 'actualAmount' },
            { header: '差異', key: 'difference' },
            { header: '達成率', key: 'achievementRate' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {!period.ready || list.loading ? <Loading /> : (
        <>
          <StatRow>
            <Stat label="収益 予算" value={total(revenue, 'budgetAmount')} />
            <Stat label="収益 実績" value={total(revenue, 'actualAmount')} />
            <Stat label="費用 予算" value={total(expense, 'budgetAmount')} />
            <Stat label="費用 実績" value={total(expense, 'actualAmount')} />
            <Stat
              label="予算上の利益"
              value={total(revenue, 'budgetAmount') - total(expense, 'budgetAmount')}
            />
            <Stat
              label="実績の利益"
              value={total(revenue, 'actualAmount') - total(expense, 'actualAmount')}
            />
          </StatRow>

          {attention.length > 0 && !attentionOnly && (
            <WarnBox title={`要確認の行が ${attention.length} 件あります`}>
              {attention.slice(0, 5).map((r) => `${r.deptName} ${r.accountName}`).join('、')}
              {attention.length > 5 ? ' ほか' : ''}。
              「要確認だけ」で絞り込めます。
            </WarnBox>
          )}

          <Card>
            <DataGrid
              rows={rows}
              rowKey={(r) => `${r.deptCode}/${r.accountCode}`}
              maxHeight="56vh"
              empty="予算も実績もない期間です。"
              columns={[
                { key: 'deptName', header: '部門', width: 140 },
                { key: 'accountCode', header: 'コード', width: 80 },
                { key: 'accountName', header: '科目', width: 180 },
                { key: 'costBehaviorName', header: '費用区分', width: 80 },
                { key: 'budgetAmount', header: '予算', width: 125, align: 'num', format: 'money' },
                { key: 'actualAmount', header: '実績', width: 125, align: 'num', format: 'money' },
                {
                  key: 'difference', header: '差異', width: 125, align: 'num',
                  render: (r) => (
                    <span className={r.isFavorable ? '' : 'minus'}>
                      {r.difference > 0 ? '+' : ''}{money(r.difference)}
                    </span>
                  ),
                },
                {
                  key: 'achievementRate', header: '達成率', width: 170,
                  render: (r) => (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <div
                        className={`bar ${r.isFavorable ? 'accent' : 'amber'}`}
                        style={{ flex: 1 }}
                      >
                        <span style={{ width: `${Math.min(100, Math.abs(r.achievementRate))}%` }} />
                      </div>
                      <span style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>
                        {r.budgetAmount === 0 ? '—' : percent(r.achievementRate)}
                      </span>
                    </div>
                  ),
                },
                {
                  key: 'needsAttention', header: '要確認', width: 70, align: 'center',
                  render: (r) => (r.needsAttention ? <span className="minus">●</span> : ''),
                },
              ]}
            />
          </Card>
        </>
      )}
    </>
  );
}
