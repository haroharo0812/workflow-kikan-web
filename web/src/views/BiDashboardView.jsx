/**
 * 経営ダッシュボード。
 *
 * 何を・どの形で・何枚並べるかは [表示設定] から変えられる
 * (m_bi_layout / m_bi_layout_card)。
 * 設定が 1 つも無ければ既定の 4 枚を出すので、
 * 何もしなくても今までと同じ画面になる。
 *
 * グラフは傾向をつかむためのもので、数字は必ず表でも出す。
 * C# 版の BiDashboardView と同じ指標・同じ並びになる。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { money, percent } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import { buildMetric } from '../lib/bi-metrics.js';
import {
  Card, DataGrid, ErrorText, Loading, NoteBox, PageHead,
  Select, Stat, StatRow, Toolbar, WarnBox,
} from '../components/ui.jsx';
import { PeriodPicker, usePeriodFilter } from '../components/PeriodPicker.jsx';
import { MetricChart } from '../components/MetricChart.jsx';
import BiLayoutDialog from '../components/BiLayoutDialog.jsx';

export default function BiDashboardView() {
  const period = usePeriodFilter({ defaultFrom: 1, defaultTo: 12 });
  const [deptCode, setDeptCode] = useState('');
  const [editing, setEditing] = useState(false);
  /* 表示設定を保存したら、この値を変えて読み直させる */
  const [layoutVersion, setLayoutVersion] = useState(0);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);

  const layoutState = useAsync(() => api.get('/api/layout/bi'), [layoutVersion]);

  const data = useAsync(
    () => (period.ready
      ? api.get('/api/bi/dashboard' + qs({
        fiscalYear: period.fiscalYear,
        fromPeriod: period.fromPeriod,
        toPeriod: Math.min(12, period.toPeriod),
        deptCode,
      }))
      : Promise.resolve(null)),
    [period.fiscalYear, period.fromPeriod, period.toPeriod, deptCode]);

  const d = data.data;
  const layout = layoutState.data;
  const trend = d?.trend ?? [];
  const total = d?.total;
  const targetRate = d?.targetRate ?? 35;

  const cards = (layout?.cards ?? [])
    .filter((c) => c.isVisible)
    .sort((a, b) => (a.displayOrder - b.displayOrder) || (a.cardNo - b.cardNo));

  const columns = Math.max(1, layout?.columnCount ?? 2);

  return (
    <>
      <PageHead
        title="経営ダッシュボード"
        description={'月次の推移・部門ごとの採算・費用の内訳を、まとめて見ます。'
          + '出す指標とグラフの形は [表示設定] で変えられます。'}
      />

      <Toolbar note="グラフは傾向をつかむためのものです。金額は下の表で確かめてください。">
        <PeriodPicker filter={period} />
        <Select
          label="部門" value={deptCode} onChange={setDeptCode} empty="全社"
          options={(lookups?.departments ?? []).map((x) => ({
            value: x.deptCode, label: x.deptName,
          }))}
        />
        <button type="button" className="btn" onClick={() => setEditing(true)}>表示設定</button>
      </Toolbar>

      <ErrorText>{data.error ?? layoutState.error}</ErrorText>

      {!period.ready || data.loading || layoutState.loading ? <Loading /> : !d ? null : (
        <>
          {(layout?.showKpi ?? true) && (
            <StatRow>
              <Stat label="売上高" value={total.revenue} />
              <Stat label="限界利益" value={total.marginalProfit} />
              <Stat label="限界利益率" value={total.marginalRate} format="percent" />
              <Stat label="営業利益" value={total.operatingProfit} />
              <Stat label="年度の売上 (12 か月)" value={trend.reduce((s, t) => s + t.revenue, 0)} />
              <Stat label="予算の達成率" value={sumRate(trend)} format="percent" />
            </StatRow>
          )}

          {total.revenue > 0 && total.marginalRate < targetRate && (
            <WarnBox title="限界利益率が目標を下回っています">
              目標 {percent(targetRate)} に対して {percent(total.marginalRate)} です。
            </WarnBox>
          )}

          {/* カードは設定した枚数ずつ横に並べる。
              占める列数 (columnSpan) が大きいカードは、その分だけ幅を取る */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              gap: 12,
              marginBottom: 16,
            }}
          >
            {cards.map((c) => (
              <Card
                key={c.cardNo}
                title={c.title || metricTitle(c.metricKey, layout)}
                style={{
                  gridColumn: `span ${Math.min(Math.max(1, c.columnSpan), columns)}`,
                  margin: 0,
                }}
              >
                <div style={{ height: layout.cardHeight, overflow: 'auto' }}>
                  <MetricChart
                    kind={c.chartKind}
                    data={buildMetric(c, d)}
                    showLegend={c.showLegend}
                    showValues={c.showValue}
                    height={layout.cardHeight - 30}
                  />
                </div>
              </Card>
            ))}
          </div>

          <Card title="月ごとの数字">
            <Toolbar>
              <button
                type="button" className="btn" disabled={trend.length === 0}
                onClick={() => downloadCsv('月次推移', trend, [
                  { header: '期間', key: 'periodName' },
                  { header: '収益 (実績)', key: 'revenue' },
                  { header: '収益 (予算)', key: 'budgetRevenue' },
                  { header: '費用 (実績)', key: 'expense' },
                  { header: '費用 (予算)', key: 'budgetExpense' },
                  { header: '利益 (実績)', key: 'profit' },
                  { header: '利益 (予算)', key: 'budgetProfit' },
                  { header: '売上の達成率', key: 'revenueRate' },
                ])}
              >
                CSV
              </button>
            </Toolbar>

            <DataGrid
              rows={trend}
              rowKey={(r) => r.periodNo}
              maxHeight="34vh"
              columns={[
                { key: 'periodName', header: '期間', width: 80 },
                { key: 'revenue', header: '収益 (実績)', width: 125, align: 'num', format: 'money' },
                { key: 'budgetRevenue', header: '収益 (予算)', width: 125, align: 'num', format: 'money' },
                { key: 'expense', header: '費用 (実績)', width: 125, align: 'num', format: 'money' },
                { key: 'budgetExpense', header: '費用 (予算)', width: 125, align: 'num', format: 'money' },
                {
                  key: 'profit', header: '利益 (実績)', width: 125, align: 'num',
                  render: (r) => <span className={r.profit < 0 ? 'minus' : ''}>{money(r.profit)}</span>,
                },
                { key: 'budgetProfit', header: '利益 (予算)', width: 125, align: 'num', format: 'money' },
                {
                  key: 'revenueRate', header: '売上の達成率', width: 170,
                  render: (r) => (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <div
                        className={`bar ${r.revenueRate >= 100 ? 'accent' : 'amber'}`}
                        style={{ flex: 1 }}
                      >
                        <span style={{ width: `${Math.min(100, r.revenueRate)}%` }} />
                      </div>
                      <span style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>
                        {r.budgetRevenue === 0 ? '—' : percent(r.revenueRate)}
                      </span>
                    </div>
                  ),
                },
              ]}
            />
          </Card>

          {(d.unclassified ?? []).length > 0 && (
            <NoteBox title="費用の区分">
              変動費・固定費に区分していない費用科目が {d.unclassified.length} 件あります。
              限界利益と損益分岐点はその分を除いて計算しています。
            </NoteBox>
          )}
        </>
      )}

      {editing && (
        <BiLayoutDialog
          onClose={() => setEditing(false)}
          onSaved={() => setLayoutVersion((v) => v + 1)}
        />
      )}
    </>
  );
}

/** 見出しが空のときに出す名前。サーバーから来た一覧を引く。 */
function metricTitle(metricKey, layout) {
  return layout?.metricNames?.[metricKey] ?? DEFAULT_NAMES[metricKey] ?? metricKey;
}

/**
 * 指標の名前。サーバーの layout-catalog.js と同じ。
 * 見出しを出すだけのために毎回カタログを読みに行かなくて済むよう、ここにも置く。
 */
const DEFAULT_NAMES = {
  TREND_RE: '月次の収益と費用',
  TREND_PROFIT: '月次の利益の推移',
  TREND_CUM: '売上高の累計',
  TREND_RATE: '月次の予算達成率',
  DEPT_REVENUE: '部門別の売上高',
  DEPT_PROFIT: '部門別の営業利益',
  DEPT_MARGIN: '部門別の限界利益率',
  EXPENSE_BREAKDOWN: '費用の内訳',
};

/** 12 か月の売上予算に対する実績の割合。 */
function sumRate(trend) {
  const budget = trend.reduce((s, t) => s + t.budgetRevenue, 0);
  const actual = trend.reduce((s, t) => s + t.revenue, 0);
  return budget === 0 ? 0 : Math.round(actual / budget * 1000) / 10;
}
