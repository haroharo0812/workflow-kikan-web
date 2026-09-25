/**
 * 明細検索。
 *
 * 伝票の「明細行」を、種類をまたいで探す。
 *   仕訳・経費・請求・発注・入金充当・支払充当・手形
 *
 * 条件が多いので、先に件数だけを数えて「何件あるか」を出し、
 * 多すぎるときは絞ってもらってから一覧を出す。
 * いきなり数万件を描くと、画面が固まるためです。
 */

import { useState } from 'react';
import { api } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { downloadCsv } from '../lib/csv.js';
import { ReportOutputButtons } from '../components/ReportOutput.jsx';
import { addMonths, money, today } from '../lib/format.js';
import {
  Card, DataGrid, DateInput, ErrorText, Loading, NumberInput, PageHead,
  Select, Stat, StatRow, TextInput, Toolbar, NoteBox,
} from '../components/ui.jsx';

/** これを超えたら、いったん止めて絞ってもらう。 */
const CONFIRM_OVER = 2000;

const EMPTY = {
  from: addMonths(today(), -3),
  to: today(),
  sources: [],
  accountCode: '',
  accountFrom: '',
  accountTo: '',
  deptCode: '',
  partnerCode: '',
  projectId: '',
  minAmount: '',
  maxAmount: '',
  keyword: '',
  limit: 500,
};

export default function DetailSearchView() {
  const [form, setForm] = useState({ ...EMPTY });
  const [applied, setApplied] = useState(null);   // 押されるまで検索しない
  const [forced, setForced] = useState(false);    // 件数が多くても出す

  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const { data: sources } = useAsync(() => api.get('/api/finance/details/sources'), []);

  /*--- まず件数を数える ---*/
  const counted = useAsync(
    () => (applied
      ? api.post('/api/finance/details/count', applied)
      : Promise.resolve(null)),
    [JSON.stringify(applied)]);

  const tooMany = (counted.data?.count ?? 0) > CONFIRM_OVER;
  const shouldLoad = applied && (!tooMany || forced);

  /*--- 多すぎなければ一覧を出す ---*/
  const result = useAsync(
    () => (shouldLoad
      ? api.post('/api/finance/details/search', applied)
      : Promise.resolve(null)),
    [JSON.stringify(applied), shouldLoad]);

  const breakdown = useAsync(
    () => (applied
      ? api.post('/api/finance/details/breakdown', applied)
      : Promise.resolve([])),
    [JSON.stringify(applied)]);

  const rows = result.data?.rows ?? [];

  const search = () => {
    setForced(false);
    setApplied({
      ...form,
      minAmount: form.minAmount === '' ? null : Number(form.minAmount),
      maxAmount: form.maxAmount === '' ? null : Number(form.maxAmount),
      projectId: form.projectId === '' ? null : Number(form.projectId),
      limit: Number(form.limit) || 500,
    });
  };

  const toggleSource = (value) => {
    setForm((f) => ({
      ...f,
      sources: f.sources.includes(value)
        ? f.sources.filter((s) => s !== value)
        : [...f.sources, value],
    }));
  };

  const accounts = (lookups?.accounts ?? []).map((a) => ({
    value: a.accountCode, label: `${a.accountCode} ${a.accountName}`,
  }));
  const departments = (lookups?.departments ?? []).map((d) => ({
    value: d.deptCode, label: `${d.deptCode} ${d.deptName}`,
  }));
  const partners = (lookups?.partners ?? []).map((p) => ({
    value: p.partnerCode, label: `${p.partnerCode} ${p.partnerName}`,
  }));

  return (
    <>
      <PageHead
        title="明細検索"
        description="仕訳・経費・請求・発注・入金・支払の明細を、種類をまたいで探します。"
      />

      <Card title="条件">
        <div className="filters">
          <DateInput label="日付 (から)" value={form.from} onChange={set('from')} />
          <DateInput label="日付 (まで)" value={form.to} onChange={set('to')} />
          <Select
            label="勘定科目" value={form.accountCode} onChange={set('accountCode')} empty="すべて"
            options={accounts}
          />
          <Select
            label="部門" value={form.deptCode} onChange={set('deptCode')} empty="すべて"
            options={departments}
          />
          <Select
            label="取引先" value={form.partnerCode} onChange={set('partnerCode')} empty="すべて"
            options={partners}
          />
          <NumberInput label="金額 (以上)" value={form.minAmount} onChange={set('minAmount')} />
          <NumberInput label="金額 (以下)" value={form.maxAmount} onChange={set('maxAmount')} />
          <TextInput label="摘要・伝票番号" value={form.keyword} onChange={set('keyword')} />
          <Select
            label="最大件数" value={String(form.limit)} onChange={(v) => set('limit')(Number(v))}
            options={[500, 1000, 2000, 5000].map((n) => ({ value: String(n), label: `${n} 件` }))}
          />
        </div>

        <div className="sourcepick">
          <span className="sourcelabel">探す明細</span>
          {(sources ?? []).map((s) => (
            <label key={s.value} className="sourcechip">
              <input
                type="checkbox"
                checked={form.sources.length === 0 || form.sources.includes(s.value)}
                onChange={() => toggleSource(s.value)}
              />
              {s.label}
            </label>
          ))}
          <span className="muted">（何も選ばなければ、すべてを探します）</span>
        </div>

        <div className="btnrow">
          <button type="button" className="btn primary" onClick={search}>検索</button>
          <button
            type="button" className="btn"
            onClick={() => { setForm({ ...EMPTY }); setApplied(null); }}
          >
            条件をクリア
          </button>
        </div>
      </Card>

      <ErrorText>{counted.error || result.error}</ErrorText>

      {applied && counted.loading && <Loading>件数を数えています ...</Loading>}

      {applied && counted.data && (
        <>
          <StatRow>
            <Stat label="見つかった件数" value={counted.data.count} format="qty" unit="件" />
            <Stat label="金額の合計" value={counted.data.totalAmount} />
          </StatRow>

          {(breakdown.data ?? []).length > 0 && (
            <Card title="種類ごとの内訳">
              <DataGrid
                rows={breakdown.data}
                rowKey={(r) => r.sourceType}
                onSelect={(r) => {
                  setForced(false);
                  setApplied((a) => ({ ...a, sources: [r.sourceType] }));
                  setForm((f) => ({ ...f, sources: [r.sourceType] }));
                }}
                columns={[
                  { key: 'sourceTypeName', header: '種類', width: 160 },
                  { key: 'count', header: '件数', width: 100, align: 'num' },
                  { key: 'totalAmount', header: '金額', width: 160, align: 'num', format: 'money' },
                ]}
              />
              <p className="muted">行を押すと、その種類だけに絞り込みます。</p>
            </Card>
          )}

          {tooMany && !forced && (
            <NoteBox title="件数が多いため、まだ一覧は出していません">
              この条件では <b>{counted.data.count.toLocaleString()} 件</b> あります。
              期間・科目・取引先などで絞ると探しやすくなります。
              <div className="btnrow" style={{ marginTop: 8 }}>
                <button type="button" className="btn" onClick={() => setForced(true)}>
                  それでも一覧を出す（上限 {applied.limit} 件）
                </button>
              </div>
            </NoteBox>
          )}
        </>
      )}

      {shouldLoad && (
        <Card title="明細">
          <Toolbar
            note={result.data
              ? `${result.data.count} 件${result.data.hasMore ? '（上限まで表示）' : ''}`
              : ''}
          >
            <button
              type="button" className="btn" disabled={!rows.length}
              onClick={() => downloadCsv('明細検索', rows, [
                { key: 'slipDate', header: '日付' },
                { key: 'sourceTypeName', header: '種類' },
                { key: 'slipNo', header: '伝票番号' },
                { key: 'accountCode', header: '科目コード' },
                { key: 'accountName', header: '科目' },
                { key: 'deptName', header: '部門' },
                { key: 'partnerName', header: '取引先' },
                { key: 'projectName', header: '工事' },
                { key: 'quantity', header: '数量' },
                { key: 'unitPrice', header: '単価' },
                { key: 'amount', header: '金額' },
                { key: 'taxAmount', header: '消費税' },
                { key: 'description', header: '摘要' },
              ])}
            >
              CSV出力
            </button>
            <ReportOutputButtons
              reportKey="rep.detail"
              title="明細検索"
              rows={rows}
              fields={{
                SlipDate: 'slipDate',
                SourceType: 'sourceTypeName',
                SlipNo: 'slipNo',
                Account: 'accountName',
                Dept: 'deptName',
                Partner: 'partnerName',
                Amount: 'amount',
                TaxAmount: 'taxAmount',
                Description: 'description',
              }}
            />
          </Toolbar>

          {result.loading ? <Loading /> : (
            <DataGrid
              rows={rows}
              rowKey={(r) => `${r.sourceType}-${r.lineId ?? r.sourceId}`}
              maxHeight="56vh"
              columns={[
                { key: 'slipDate', header: '日付', width: 100 },
                { key: 'sourceTypeName', header: '種類', width: 90 },
                { key: 'slipNo', header: '伝票番号', width: 150 },
                { key: 'accountName', header: '科目', width: 140 },
                { key: 'deptName', header: '部門', width: 110 },
                { key: 'partnerName', header: '取引先', width: 160 },
                { key: 'amount', header: '金額', width: 120, align: 'num', format: 'money' },
                { key: 'description', header: '摘要' },
              ]}
              empty="この条件に当てはまる明細はありません。"
            />
          )}
        </Card>
      )}

      {!applied && (
        <NoteBox title="使い方">
          期間と、絞りたい条件を入れて [検索] を押してください。<br />
          先に件数と種類ごとの内訳が出ます。内訳の行を押すと、その種類だけに絞り込めます。
        </NoteBox>
      )}
    </>
  );
}
