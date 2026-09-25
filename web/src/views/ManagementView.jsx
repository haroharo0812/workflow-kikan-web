/**
 * 管理会計。
 *
 * 費用を変動費と固定費に分け、限界利益・損益分岐点・安全余裕率を出す。
 * 区分していない費用科目があると数字が歪むため、画面で注意を出す。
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

export default function ManagementView() {
  const period = usePeriodFilter({ defaultFrom: 1, defaultTo: 12 });
  const [selected, setSelected] = useState(null);

  const data = useAsync(
    () => (period.ready
      ? api.get('/api/bi/management' + qs({
        fiscalYear: period.fiscalYear,
        fromPeriod: period.fromPeriod,
        toPeriod: Math.min(12, period.toPeriod),
      }))
      : Promise.resolve(null)),
    [period.fiscalYear, period.fromPeriod, period.toPeriod]);

  const total = data.data?.total;
  const byDept = data.data?.byDept ?? [];
  const unclassified = data.data?.unclassified ?? [];
  const targetRate = data.data?.targetRate ?? 35;

  const open = byDept.find((d) => d.deptCode === selected) ?? total;

  return (
    <>
      <PageHead
        title="管理会計"
        description="費用を変動費と固定費に分け、限界利益・損益分岐点・安全余裕率を出します。"
      />

      <NoteBox title="計算のしかた">
        売上高 − 変動費 = 限界利益／限界利益 − 固定費 = 営業利益／
        固定費 ÷ 限界利益率 = 損益分岐点売上高。
        目標の限界利益率はシステム設定 (BI_TARGET_MARGIN_RATE) で変えられます。
      </NoteBox>

      <Toolbar note="決算整理 (第 13 期間) は含めません。">
        <PeriodPicker filter={period} />
        <button
          type="button" className="btn" disabled={byDept.length === 0}
          onClick={() => downloadCsv('管理会計', byDept, [
            { header: '部門', key: 'deptName' },
            { header: '売上高', key: 'revenue' },
            { header: '変動費', key: 'variableCost' },
            { header: '限界利益', key: 'marginalProfit' },
            { header: '限界利益率', key: 'marginalRate' },
            { header: '固定費', key: 'fixedCost' },
            { header: '未分類の費用', key: 'unclassifiedCost' },
            { header: '営業利益', key: 'operatingProfit' },
            { header: '損益分岐点売上高', key: 'breakEvenSales' },
            { header: '安全余裕率', key: 'safetyMarginRate' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{data.error}</ErrorText>

      {!period.ready || data.loading ? <Loading /> : (
        <>
          {unclassified.length > 0 && (
            <WarnBox title={`変動費・固定費に区分していない費用科目が ${unclassified.length} 件あります`}>
              {unclassified.map((a) => `${a.accountCode} ${a.accountName}`).join('、')}。
              区分するまでは「未分類の費用」として営業利益からだけ差し引き、
              限界利益と損益分岐点には含めません。勘定科目マスタで区分してください。
            </WarnBox>
          )}

          {total && (
            <StatRow>
              <Stat label="売上高" value={total.revenue} />
              <Stat label="限界利益" value={total.marginalProfit} />
              <Stat label="限界利益率" value={total.marginalRate} format="percent" />
              <Stat label="営業利益" value={total.operatingProfit} />
              <Stat
                label="損益分岐点売上高"
                value={total.breakEvenSales ?? 0}
                style={total.breakEvenSales === null ? { opacity: 0.5 } : undefined}
              />
              <Stat label="安全余裕率" value={total.safetyMarginRate ?? 0} format="percent" />
            </StatRow>
          )}

          {total && total.marginalRate < targetRate && total.revenue > 0 && (
            <WarnBox title="限界利益率が目標を下回っています">
              目標 {percent(targetRate)} に対して {percent(total.marginalRate)} です。
              変動費の見直しか、単価の引き上げを検討してください。
            </WarnBox>
          )}

          <Card title="部門ごとの採算">
            <DataGrid
              rows={byDept}
              rowKey={(r) => r.deptCode}
              selectedKey={selected}
              onSelect={(r) => setSelected(r.deptCode === selected ? null : r.deptCode)}
              maxHeight="36vh"
              empty="対象の期間に転記済みの仕訳がありません。"
              columns={[
                { key: 'deptName', header: '部門', width: 150 },
                { key: 'revenue', header: '売上高', width: 125, align: 'num', format: 'money' },
                { key: 'variableCost', header: '変動費', width: 120, align: 'num', format: 'money' },
                { key: 'marginalProfit', header: '限界利益', width: 125, align: 'num', format: 'money' },
                {
                  key: 'marginalRate', header: '限界利益率', width: 160,
                  render: (r) => (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <div
                        className={`bar ${r.marginalRate >= targetRate ? 'accent' : 'amber'}`}
                        style={{ flex: 1 }}
                      >
                        <span style={{ width: `${Math.min(100, Math.max(0, r.marginalRate))}%` }} />
                      </div>
                      <span style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>
                        {percent(r.marginalRate)}
                      </span>
                    </div>
                  ),
                },
                { key: 'fixedCost', header: '固定費', width: 120, align: 'num', format: 'money' },
                {
                  key: 'unclassifiedCost', header: '未分類', width: 110, align: 'num',
                  render: (r) => (r.unclassifiedCost > 0
                    ? <span className="minus">{money(r.unclassifiedCost)}</span> : '—'),
                },
                {
                  key: 'operatingProfit', header: '営業利益', width: 125, align: 'num',
                  render: (r) => (
                    <span className={r.isProfitable ? '' : 'minus'}>{money(r.operatingProfit)}</span>
                  ),
                },
                {
                  key: 'breakEvenSales', header: '損益分岐点', width: 130, align: 'num',
                  render: (r) => (r.breakEvenSales === null ? '—' : money(r.breakEvenSales)),
                },
                {
                  key: 'safetyMarginRate', header: '安全余裕率', width: 100, align: 'num',
                  render: (r) => (r.safetyMarginRate === null
                    ? '—'
                    : (
                      <span className={r.safetyMarginRate < 0 ? 'minus' : ''}>
                        {percent(r.safetyMarginRate)}
                      </span>
                    )),
                },
              ]}
            />
          </Card>

          {open && <BreakEvenCard profit={open} targetRate={targetRate} />}
        </>
      )}
    </>
  );
}

/*============================================================
 * 損益分岐点の図
 *==========================================================*/

/**
 * 損益分岐点を 1 本の帯で示す。
 * 売上のうち、どこまでが変動費・固定費で、どこから利益になるかを並べる。
 */
function BreakEvenCard({ profit, targetRate }) {
  const p = profit;
  const base = Math.max(p.revenue, p.variableCost + p.fixedCost + p.unclassifiedCost, 1);

  const w = (v) => `${Math.max(0, (v / base) * 100)}%`;
  const bep = p.breakEvenSales;

  return (
    <Card title={`${p.deptName} の損益分岐点`}>
      <div style={{ position: 'relative', marginBottom: 18 }}>
        <div style={{ display: 'flex', height: 34, border: '1px solid var(--border)', borderRadius: 3, overflow: 'hidden' }}>
          <Segment label="変動費" value={p.variableCost} width={w(p.variableCost)} color="#2b7a9e" />
          <Segment label="固定費" value={p.fixedCost} width={w(p.fixedCost)} color="#b87600" />
          {p.unclassifiedCost > 0 && (
            <Segment label="未分類" value={p.unclassifiedCost} width={w(p.unclassifiedCost)} color="#8a6d3b" />
          )}
          {p.operatingProfit > 0 && (
            <Segment label="営業利益" value={p.operatingProfit} width={w(p.operatingProfit)} color="#008272" />
          )}
          {p.operatingProfit < 0 && (
            <Segment label="不足" value={-p.operatingProfit} width={w(-p.operatingProfit)} color="#b22828" />
          )}
        </div>

        {bep !== null && bep <= base && (
          <div
            style={{
              position: 'absolute', top: -6, bottom: -14, left: w(bep),
              borderLeft: '2px dashed var(--danger)',
            }}
          >
            <span style={{
              position: 'absolute', top: -2, left: 4, fontSize: 11,
              color: 'var(--danger)', whiteSpace: 'nowrap',
            }}
            >
              損益分岐点 {money(bep)}
            </span>
          </div>
        )}
      </div>

      <div className="kv">
        <dt>売上高</dt><dd className="num">{money(p.revenue)}</dd>
        <dt>変動費</dt><dd className="num">{money(p.variableCost)}</dd>
        <dt>限界利益 (率)</dt>
        <dd className="num">{money(p.marginalProfit)}（{percent(p.marginalRate)}／目標 {percent(targetRate)}）</dd>
        <dt>固定費</dt><dd className="num">{money(p.fixedCost)}</dd>
        {p.unclassifiedCost > 0 && (
          <>
            <dt>未分類の費用</dt><dd className="num">{money(p.unclassifiedCost)}</dd>
          </>
        )}
        <dt>営業利益 (率)</dt>
        <dd className="num">{money(p.operatingProfit)}（{percent(p.operatingRate)}）</dd>
        <dt>損益分岐点売上高</dt>
        <dd className="num">{bep === null ? '限界利益が出ていないため求められません' : money(bep)}</dd>
        <dt>安全余裕率</dt>
        <dd className="num">
          {p.safetyMarginRate === null ? '—' : percent(p.safetyMarginRate)}
        </dd>
      </div>
    </Card>
  );
}

function Segment({ label, value, width, color }) {
  return (
    <div
      title={`${label} ${money(value)}`}
      style={{
        width,
        background: color,
        color: '#fff',
        fontSize: 11,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </div>
  );
}
