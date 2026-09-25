/**
 * 統合 BI。
 *
 * 会社ごとに接続を開き直して読み、グループ全体の商売を並べて見る。
 * 連結パッケージ (消去仕訳まで入れたもの) とは別に、素早く見るための道具。
 * 内部取引は消していないため、単純合算である点に注意。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { money, percent } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, DataGrid, ErrorText, Loading, NoteBox, PageHead,
  Stat, StatRow, Toolbar, WarnBox,
} from '../components/ui.jsx';
import { PeriodPicker, usePeriodFilter } from '../components/PeriodPicker.jsx';
import { BarChart, COLORS } from '../components/Chart.jsx';

export default function GroupBiView() {
  const period = usePeriodFilter({ defaultFrom: 1, defaultTo: 12 });
  const [byCompany, setByCompany] = useState(true);

  const data = useAsync(
    () => (period.ready
      ? api.get('/api/group/bi' + qs({
        fiscalYear: period.fiscalYear,
        periodNo: Math.min(12, period.toPeriod),
      }))
      : Promise.resolve(null)),
    [period.fiscalYear, period.toPeriod]);

  const d = data.data;
  const performance = d?.performance ?? [];
  const trend = d?.trend ?? [];
  const companies = d?.companies ?? [];
  const total = d?.total;
  const failed = performance.filter((r) => r.errorMessage);

  return (
    <>
      <PageHead
        title="統合 BI"
        description="グループ各社の売上・利益を並べて見ます。内部取引は消していない単純合算です。"
      />

      <NoteBox title="連結決算との違い">
        こちらは会社ごとの数字をそのまま足したものです。
        内部売上や内部債権は消していないため、正式な連結の数字とは一致しません。
        制度上の数字は「連結精算表」を見てください。
      </NoteBox>

      <Toolbar note="期間は「第 1 期間から選んだ期間まで」の累計です。">
        <PeriodPicker filter={period} single />
        <button
          type="button" className="btn" disabled={performance.length === 0}
          onClick={() => downloadCsv('統合BI', performance, [
            { header: '会社コード', key: 'companyCode' },
            { header: '会社名', key: 'companyName' },
            { header: '売上高', key: 'sales' },
            { header: '売上原価', key: 'costOfSales' },
            { header: '売上総利益', key: 'grossProfit' },
            { header: '粗利率', key: 'grossMarginRate' },
            { header: '販管費', key: 'sga' },
            { header: '営業利益', key: 'operatingProfit' },
            { header: '営業利益率', key: 'operatingMarginRate' },
            { header: '売上予算', key: 'budgetSales' },
            { header: '達成率', key: 'salesAchievementRate' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{data.error}</ErrorText>

      {!period.ready || data.loading ? <Loading /> : !d ? null : (
        <>
          {failed.length > 0 && (
            <WarnBox title={`読めない会社が ${failed.length} 社あります`}>
              {failed.map((r) => `${r.companyName} : ${r.errorMessage}`).join(' / ')}
            </WarnBox>
          )}

          <StatRow>
            <Stat label="会社" value={companies.length} format="qty" unit="社" />
            <Stat label="売上高 (単純合算)" value={total.sales} />
            <Stat label="売上総利益" value={total.grossProfit} />
            <Stat label="営業利益" value={total.operatingProfit} />
            <Stat label="売上予算" value={total.budgetSales} />
            <Stat
              label="予算の達成率"
              value={total.budgetSales === 0 ? 0
                : Math.round(total.sales / total.budgetSales * 1000) / 10}
              format="percent"
            />
          </StatRow>

          <Card title="会社ごとの売上と営業利益">
            {performance.length === 0 ? (
              <div style={{ color: 'var(--sub)' }}>対象の会社がありません。</div>
            ) : (
              <BarChart
                rows={performance}
                xKey="companyName"
                series={[
                  { key: 'sales', label: '売上高', color: '#174e80' },
                  { key: 'budgetSales', label: '売上予算', color: '#174e80', faded: true },
                  { key: 'operatingProfit', label: '営業利益', color: '#008272' },
                ]}
                height={240}
              />
            )}
          </Card>

          <Card title="月ごとの売上の推移">
            <Toolbar>
              <button
                type="button" className="btn"
                onClick={() => setByCompany((v) => !v)}
              >
                {byCompany ? 'グループ合計で見る' : '会社ごとに見る'}
              </button>
            </Toolbar>

            {trend.length === 0 ? (
              <div style={{ color: 'var(--sub)' }}>この年度には転記済みの仕訳がありません。</div>
            ) : byCompany ? (
              <BarChart
                rows={trend.map((t) => ({
                  ...t,
                  ...Object.fromEntries(companies.map((c) => [c.companyCode, t.salesByCompany[c.companyCode] ?? 0])),
                }))}
                xKey="label"
                series={companies.map((c, i) => ({
                  key: c.companyCode, label: c.shortName, color: COLORS[i % COLORS.length],
                }))}
                height={240}
              />
            ) : (
              <BarChart
                rows={trend}
                xKey="label"
                series={[{ key: 'totalSales', label: '売上高 (合計)', color: '#174e80' }]}
                line={{ key: 'totalProfit', label: '利益 (合計)', color: '#008272' }}
                height={240}
              />
            )}
          </Card>

          <Card title="会社ごとの実績">
            <DataGrid
              rows={performance}
              rowKey={(r) => r.companyCode}
              maxHeight="34vh"
              empty="対象の会社がありません。"
              columns={[
                { key: 'companyCode', header: 'コード', width: 80 },
                { key: 'companyName', header: '会社名', width: 220 },
                { key: 'sales', header: '売上高', width: 130, align: 'num', format: 'money' },
                { key: 'costOfSales', header: '売上原価', width: 130, align: 'num', format: 'money' },
                { key: 'grossProfit', header: '売上総利益', width: 130, align: 'num', format: 'money' },
                {
                  key: 'grossMarginRate', header: '粗利率', width: 85, align: 'num',
                  render: (r) => percent(r.grossMarginRate),
                },
                { key: 'sga', header: '販管費', width: 125, align: 'num', format: 'money' },
                {
                  key: 'operatingProfit', header: '営業利益', width: 130, align: 'num',
                  render: (r) => (
                    <span className={r.operatingProfit < 0 ? 'minus' : ''}>
                      {money(r.operatingProfit)}
                    </span>
                  ),
                },
                {
                  key: 'operatingMarginRate', header: '営業利益率', width: 100, align: 'num',
                  render: (r) => (
                    <span className={r.operatingMarginRate < 0 ? 'minus' : ''}>
                      {percent(r.operatingMarginRate)}
                    </span>
                  ),
                },
                { key: 'budgetSales', header: '売上予算', width: 130, align: 'num', format: 'money' },
                {
                  key: 'salesAchievementRate', header: '達成率', width: 160,
                  render: (r) => (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <div
                        className={`bar ${r.salesAchievementRate >= 100 ? 'accent' : 'amber'}`}
                        style={{ flex: 1 }}
                      >
                        <span style={{ width: `${Math.min(100, Math.max(0, r.salesAchievementRate))}%` }} />
                      </div>
                      <span style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>
                        {r.budgetSales === 0 ? '—' : percent(r.salesAchievementRate)}
                      </span>
                    </div>
                  ),
                },
                { key: 'errorMessage', header: 'エラー' },
              ]}
            />
          </Card>
        </>
      )}
    </>
  );
}
