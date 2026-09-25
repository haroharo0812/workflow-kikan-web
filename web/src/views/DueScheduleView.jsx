/**
 * 期日管理・資金繰り。
 *
 * これから期日が来る入金と支払を 1 つに並べ、
 * 「いつ、いくら出入りするか」と「残高がどう動くか」を見る。
 *
 * 集計の行を押すと、その月・その取引先の明細が下に出る (ドリルダウン)。
 * 集計と明細で条件を同じにしてあるので、合計は必ず一致する。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { downloadCsv } from '../lib/csv.js';
import { ReportOutputButtons } from '../components/ReportOutput.jsx';
import { addMonths, money, monthStart, today } from '../lib/format.js';
import {
  Card, DataGrid, DateInput, ErrorText, Loading, NumberInput, PageHead,
  Select, Stat, StatRow, Tabs, Toolbar, WarnBox,
} from '../components/ui.jsx';
import { BarChart } from '../components/Chart.jsx';

export default function DueScheduleView() {
  const [filter, setFilter] = useState({
    from: monthStart(),
    to: addMonths(monthStart(), 6),
    direction: '',
    partnerCode: '',
    unit: 'MONTH',
    openingBalance: 0,
  });
  const [applied, setApplied] = useState({ ...filter });
  const [tab, setTab] = useState('summary');
  const [drill, setDrill] = useState(null);   // 押された行の条件

  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const overview = useAsync(
    () => api.get(`/api/finance/due/overview${qs(applied)}`), [JSON.stringify(applied)]);
  const alerts = useAsync(
    () => api.get(`/api/finance/due/alerts${qs({ asOf: today() })}`), []);

  /* 押された行に合わせて明細を読む。押していなければ全体の明細。 */
  const detailQuery = { ...applied, ...(drill ?? {}) };
  const detail = useAsync(
    () => api.get(`/api/finance/due/detail${qs(detailQuery)}`), [JSON.stringify(detailQuery)]);

  const o = overview.data;
  const overdue = (alerts.data ?? []).filter((a) => a.overdue);
  const soon = (alerts.data ?? []).filter((a) => !a.overdue);

  const partners = (lookups?.partners ?? []).map((p) => ({
    value: p.partnerCode, label: `${p.partnerCode} ${p.partnerName}`,
  }));

  return (
    <>
      <PageHead
        title="期日管理・資金繰り"
        description="これから期日が来る入金と支払を並べ、資金の出入りを見ます。行を押すと、その内訳が下に出ます。"
      />

      {(overdue.length > 0 || soon.length > 0) && (
        <WarnBox title="期日が近いもの・過ぎたもの">
          {overdue.length > 0 && (
            <div>
              <b>期日を過ぎています : {overdue.length} 件</b>
              （入金 {money(overdue.filter((a) => a.direction === 'IN').reduce((t, a) => t + a.amount, 0))} 円 /
              支払 {money(overdue.filter((a) => a.direction === 'OUT').reduce((t, a) => t + a.amount, 0))} 円）
            </div>
          )}
          {soon.length > 0 && (
            <div>
              まもなく期日 : {soon.length} 件
              （入金 {money(soon.filter((a) => a.direction === 'IN').reduce((t, a) => t + a.amount, 0))} 円 /
              支払 {money(soon.filter((a) => a.direction === 'OUT').reduce((t, a) => t + a.amount, 0))} 円）
            </div>
          )}
        </WarnBox>
      )}

      <div className="filters" style={{ marginBottom: 12 }}>
        <DateInput label="開始" value={filter.from} onChange={set('from')} />
        <DateInput label="終了" value={filter.to} onChange={set('to')} />
        <Select
          label="単位" value={filter.unit} onChange={set('unit')}
          options={[{ value: 'MONTH', label: '月別' }, { value: 'WEEK', label: '週別' }]}
        />
        <Select
          label="区分" value={filter.direction} onChange={set('direction')} empty="入金と支払"
          options={[{ value: 'IN', label: '入金のみ' }, { value: 'OUT', label: '支払のみ' }]}
        />
        <Select
          label="取引先" value={filter.partnerCode} onChange={set('partnerCode')} empty="すべて"
          options={partners}
        />
        <NumberInput label="期首の残高" value={filter.openingBalance} onChange={set('openingBalance')} />
        <button
          type="button" className="btn primary"
          onClick={() => { setDrill(null); setApplied({ ...filter }); }}
        >
          表示
        </button>
      </div>

      <ErrorText>{overview.error}</ErrorText>

      {overview.loading ? <Loading /> : o && (
        <>
          <StatRow>
            <Stat label="入金の予定" value={o.totals.inAmount} />
            <Stat label="支払の予定" value={o.totals.outAmount} />
            <Stat label="差引" value={o.totals.netAmount} />
            <Stat
              label="期末の見込み残高"
              value={Number(applied.openingBalance || 0) + o.totals.netAmount}
            />
          </StatRow>

          {o.summary.length > 0 && (
            <Card title="資金の出入り">
              <BarChart
                rows={o.summary}
                xKey="bucket"
                height={220}
                series={[
                  { key: 'inAmount', label: '入金', color: '#174e80' },
                  { key: 'outAmount', label: '支払', color: '#b87600' },
                ]}
                line={{ key: 'balance', label: '残高の見込み', color: '#008272' }}
              />
            </Card>
          )}

          <Toolbar>
            <ReportOutputButtons
              reportKey="rep.duesched"
              title="期日管理・資金繰り"
              subtitle={filter.unit === 'WEEK' ? '週別' : '月別'}
              rows={o.summary}
              fields={{
                Bucket: 'bucket',
                InCount: 'inCount',
                InAmount: 'inAmount',
                OutCount: 'outCount',
                OutAmount: 'outAmount',
                NetAmount: 'netAmount',
                Balance: 'balance',
              }}
            />
          </Toolbar>

          <Tabs
            tabs={[
              { key: 'summary', label: filter.unit === 'WEEK' ? '週別' : '月別' },
              { key: 'partner', label: '取引先別' },
              { key: 'instrument', label: '決済手段別' },
            ]}
            active={tab}
            onChange={setTab}
          />

          {tab === 'summary' && (
            <DataGrid
              rows={o.summary}
              rowKey={(r) => r.bucket}
              selectedKey={drill?.bucket}
              onSelect={(r) => setDrill({
                bucket: r.bucket,
                from: r.bucket,
                to: r.unit === 'WEEK' ? addDaysStr(r.bucket, 6) : endOfMonth(r.bucket),
              })}
              columns={[
                { key: 'bucket', header: filter.unit === 'WEEK' ? '週 (月曜)' : '月', width: 120 },
                { key: 'inCount', header: '入金件数', width: 90, align: 'num' },
                { key: 'inAmount', header: '入金', width: 130, align: 'num', format: 'money' },
                { key: 'outCount', header: '支払件数', width: 90, align: 'num' },
                { key: 'outAmount', header: '支払', width: 130, align: 'num', format: 'money' },
                { key: 'netAmount', header: '差引', width: 130, align: 'num', format: 'money' },
                { key: 'balance', header: '残高の見込み', width: 140, align: 'num', format: 'money' },
              ]}
              empty="この期間に期日の来るものはありません。"
            />
          )}

          {tab === 'partner' && (
            <DataGrid
              rows={o.byPartner}
              rowKey={(r) => r.partnerCode ?? '-'}
              selectedKey={drill?.partnerCode}
              onSelect={(r) => setDrill({ partnerCode: r.partnerCode })}
              columns={[
                { key: 'partnerName', header: '取引先', width: 220 },
                { key: 'nextDueDate', header: '直近の期日', width: 110 },
                { key: 'count', header: '件数', width: 80, align: 'num' },
                { key: 'inAmount', header: '入金', width: 130, align: 'num', format: 'money' },
                { key: 'outAmount', header: '支払', width: 130, align: 'num', format: 'money' },
                { key: 'netAmount', header: '差引', width: 130, align: 'num', format: 'money' },
              ]}
            />
          )}

          {tab === 'instrument' && (
            <DataGrid
              rows={o.byInstrument}
              rowKey={(r) => `${r.direction}-${r.instrumentType}`}
              selectedKey={drill && `${drill.direction}-${drill.instrumentType}`}
              onSelect={(r) => setDrill({
                direction: r.direction, instrumentType: r.instrumentType,
              })}
              columns={[
                { key: 'directionName', header: '区分', width: 80 },
                { key: 'instrumentName', header: '決済手段', width: 140 },
                { key: 'count', header: '件数', width: 80, align: 'num' },
                { key: 'amount', header: '金額', width: 140, align: 'num', format: 'money' },
              ]}
            />
          )}
        </>
      )}

      <Card title={drill ? '選んだ行の内訳' : 'この期間の明細'}>
        <Toolbar note={`${(detail.data ?? []).length} 件`}>
          {drill && (
            <button type="button" className="btn" onClick={() => setDrill(null)}>
              絞り込みを解除
            </button>
          )}
          <button
            type="button" className="btn" disabled={!(detail.data ?? []).length}
            onClick={() => downloadCsv('期日明細', detail.data, [
              { key: 'dueDate', header: '期日' },
              { key: 'directionName', header: '区分' },
              { key: 'sourceTypeName', header: '種類' },
              { key: 'sourceNo', header: '伝票番号' },
              { key: 'partnerName', header: '取引先' },
              { key: 'instrumentName', header: '決済手段' },
              { key: 'amount', header: '金額' },
              { key: 'description', header: '内容' },
            ])}
          >
            CSV出力
          </button>
        </Toolbar>

        {detail.loading ? <Loading /> : (
          <DataGrid
            rows={detail.data ?? []}
            rowKey={(r) => `${r.sourceType}-${r.sourceId}`}
            maxHeight="40vh"
            columns={[
              { key: 'dueDate', header: '期日', width: 100 },
              { key: 'directionName', header: '区分', width: 70 },
              { key: 'sourceTypeName', header: '種類', width: 80 },
              { key: 'sourceNo', header: '伝票番号', width: 150 },
              { key: 'partnerName', header: '取引先', width: 180 },
              { key: 'instrumentName', header: '決済手段', width: 110 },
              { key: 'amount', header: '金額', width: 130, align: 'num', format: 'money' },
              { key: 'description', header: '内容' },
            ]}
            empty="この条件に当てはまるものはありません。"
          />
        )}
      </Card>
    </>
  );
}

/*--- 月・週の終わりを出す小道具 ---------------------------*/

function endOfMonth(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  const e = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  const p = (n) => String(n).padStart(2, '0');
  return `${e.getFullYear()}-${p(e.getMonth() + 1)}-${p(e.getDate())}`;
}

function addDaysStr(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + days);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
