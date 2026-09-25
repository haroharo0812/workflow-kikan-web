/**
 * 税務申告。
 *
 *   消費税額試算表 : 税区分ごとの課税標準・消費税額 (帳簿値と理論値の差も出す)
 *   消費税申告書   : 原則課税 / 簡易課税
 *   法人税申告書   : 別表四 (当期利益 → 所得金額) と税額計算
 *
 * 計算はいつでもやり直せます。提出した内容は「確定」として保存します。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, DataGrid, ErrorText, Loading, NoteBox, OkBox, PageHead,
  ReasonModal, Select, Stat, StatRow, StatusBadge, Tabs, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';
import { PeriodPicker, usePeriodFilter } from '../components/PeriodPicker.jsx';

const METHODS = [
  { value: 'GENERAL', label: '原則課税' },
  { value: 'SIMPLE', label: '簡易課税' },
];

const CATEGORIES = [1, 2, 3, 4, 5, 6].map((n) => ({
  value: String(n),
  label: ['', '第1種 卸売業 (90%)', '第2種 小売業 (80%)', '第3種 製造業・建設業 (70%)',
    '第4種 その他 (60%)', '第5種 サービス業 (50%)', '第6種 不動産業 (40%)'][n],
}));

export default function TaxReturnView() {
  const [tab, setTab] = useState('ctax-tb');

  return (
    <>
      <PageHead
        title="税務申告"
        description="会計データから消費税と法人税の申告内容を組み立てます。計算はいつでもやり直せます。"
      />

      <NoteBox title="この画面で作るもの">
        申告書そのものの様式ではなく、様式に転記するための金額を出します。
        提出前には必ず内訳を確かめ、税理士の確認を受けてください。
      </NoteBox>

      <Tabs
        active={tab} onChange={setTab}
        tabs={[
          { key: 'ctax-tb', label: '消費税額試算表' },
          { key: 'ctax', label: '消費税申告書' },
          { key: 'corp', label: '法人税申告書' },
          { key: 'saved', label: '保存した申告書' },
        ]}
      />

      {tab === 'ctax-tb' && <TrialBalanceTab />}
      {tab === 'ctax' && <ConsumptionTab />}
      {tab === 'corp' && <CorporateTab />}
      {tab === 'saved' && <SavedTab />}
    </>
  );
}

/*============================================================
 * 消費税額試算表
 *==========================================================*/

function TrialBalanceTab() {
  const period = usePeriodFilter({ defaultFrom: 1, defaultTo: 13 });

  const data = useAsync(
    () => (period.ready
      ? api.get('/api/tax/consumption/trial-balance' + qs({
        fiscalYear: period.fiscalYear,
        fromPeriod: period.fromPeriod,
        toPeriod: period.toPeriod,
      }))
      : Promise.resolve(null)),
    [period.fiscalYear, period.fromPeriod, period.toPeriod]);

  const tb = data.data;
  const rows = tb?.rows ?? [];
  const mismatched = rows.filter((r) => r.difference !== 0);

  return (
    <>
      <NoteBox title="差額の見かた">
        「帳簿の税額」は仕訳に記録された消費税額、「理論値」は税抜額から計算し直した金額です。
        伝票単位の端数処理や手修正があると差が出ます。金額が大きいときは仕訳をたどってください。
      </NoteBox>

      <Toolbar>
        <PeriodPicker filter={period} />
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('消費税額試算表', rows, [
            { header: '税区分', key: 'taxCode' },
            { header: '名称', key: 'taxName' },
            { header: '種別', key: 'taxTypeName' },
            { header: '税率', key: 'taxRate' },
            { header: '課税標準 (税抜)', key: 'netAmount' },
            { header: '帳簿の税額', key: 'taxAmount' },
            { header: '理論値', key: 'theoreticalTax' },
            { header: '差額', key: 'difference' },
            { header: '国税相当', key: 'nationalTax' },
            { header: '明細数', key: 'lineCount' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{data.error}</ErrorText>

      {!period.ready || data.loading ? <Loading /> : tb && (
        <>
          <StatRow>
            <Stat label="課税売上 (税抜)" value={tb.taxableSalesNet} />
            <Stat label="課税売上の税額" value={tb.taxableSalesTax} />
            <Stat label="課税仕入 (税抜)" value={tb.taxablePurchaseNet} />
            <Stat label="課税仕入の税額" value={tb.taxablePurchaseTax} />
            <Stat label="非課税売上" value={tb.exemptSales} />
            <Stat label="免税売上" value={tb.exportSales} />
          </StatRow>

          {mismatched.length > 0 && (
            <WarnBox title={`帳簿の税額と理論値に差がある税区分が ${mismatched.length} 件あります`}>
              {mismatched.map((r) => `${r.taxName} (${money(r.difference)} 円)`).join('、')}。
              伝票単位の端数処理や手修正が原因のことが多いですが、金額が大きいときは仕訳を確かめてください。
            </WarnBox>
          )}

          <Card title={`${tb.from} 〜 ${tb.to}`}>
            <DataGrid
              rows={rows}
              rowKey={(r) => r.taxCode}
              maxHeight="52vh"
              empty="税区分がありません。"
              columns={[
                { key: 'taxCode', header: 'コード', width: 90 },
                { key: 'taxName', header: '税区分', width: 190 },
                { key: 'taxTypeName', header: '種別', width: 85 },
                {
                  key: 'taxRate', header: '税率', width: 70, align: 'num',
                  render: (r) => `${Math.round(r.taxRate * 1000) / 10}%`,
                },
                { key: 'netAmount', header: '課税標準 (税抜)', width: 140, align: 'num', format: 'money' },
                { key: 'taxAmount', header: '帳簿の税額', width: 125, align: 'num', format: 'money' },
                { key: 'theoreticalTax', header: '理論値', width: 125, align: 'num', format: 'money' },
                {
                  key: 'difference', header: '差額', width: 100, align: 'num',
                  render: (r) => (r.difference === 0
                    ? '—' : <span className="minus">{money(r.difference)}</span>),
                },
                { key: 'nationalTax', header: '国税相当', width: 120, align: 'num', format: 'money' },
                { key: 'lineCount', header: '明細数', width: 80, align: 'num' },
              ]}
            />
          </Card>
        </>
      )}
    </>
  );
}

/*============================================================
 * 消費税申告書
 *==========================================================*/

function ConsumptionTab() {
  const { user } = useSession();
  const period = usePeriodFilter({ defaultFrom: 1, defaultTo: 13 });

  const [method, setMethod] = useState('');
  const [category, setCategory] = useState('');
  const [remarks, setRemarks] = useState('');
  const [message, setMessage] = useState('');

  const data = useAsync(
    () => (period.ready
      ? api.get('/api/tax/consumption' + qs({
        fiscalYear: period.fiscalYear, method, simpleCategory: category,
      }))
      : Promise.resolve(null)),
    [period.fiscalYear, method, category]);

  const saved = useAsync(
    () => (period.ready
      ? api.get(`/api/tax/returns/${period.fiscalYear}/CONSUMPTION`).catch(() => null)
      : Promise.resolve(null)),
    [period.fiscalYear, message]);

  const act = useAction(async () => { await saved.reload(); });

  const c = data.data;
  const stored = saved.data;

  return (
    <>
      <Toolbar note="課税方式と事業区分は、システム設定 (CTAX_METHOD / CTAX_SIMPLE_CATEGORY) の値が既定です。">
        <PeriodPicker filter={period} single />
        <Select label="課税方式" value={method} onChange={setMethod} empty="設定どおり" options={METHODS} />
        {(method === 'SIMPLE' || c?.method === 'SIMPLE') && (
          <Select
            label="事業区分" value={category} onChange={setCategory} empty="設定どおり"
            options={CATEGORIES} style={{ minWidth: 220 }}
          />
        )}
      </Toolbar>

      <ErrorText>{data.error || act.error}</ErrorText>
      {message && <OkBox title="保存しました">{message}</OkBox>}

      {!period.ready || data.loading ? <Loading /> : c && (
        <>
          {stored?.isFixed && (
            <WarnBox title="この年度の消費税申告書は確定済みです">
              確定した内容は上書きできません。作り直すときは「保存した申告書」タブで確定を解除してください。
            </WarnBox>
          )}

          <StatRow>
            <Stat label="課税標準額" value={c.taxableBase} />
            <Stat label="消費税額 (国税)" value={c.nationalTaxOnSales} />
            <Stat label="控除対象仕入税額" value={c.deductiblePurchaseTax} />
            <Stat label="差引税額 (国税)" value={c.nationalTaxDue} />
            <Stat label="地方消費税" value={c.localTaxDue} />
            <Stat label="合計納付税額" value={c.totalTaxDue} />
          </StatRow>

          <Card title={`${c.methodName}　${c.periodFrom} 〜 ${c.periodTo}`}>
            <div className="kv" style={{ marginBottom: 10 }}>
              <dt>課税方式</dt>
              <dd>
                {c.methodName}
                {c.method === 'SIMPLE' ? `（${c.simpleCategoryName}）` : ''}
              </dd>
              <dt>課税売上割合</dt>
              <dd className="num">
                {c.taxableSalesRatio}%
                {c.taxableSalesRatio < 95 && c.method === 'GENERAL'
                  ? '　95% 未満のため一括比例配分方式で按分します' : ''}
              </dd>
            </div>

            <LineTable lines={c.lines} />
          </Card>

          {user.isAccountingStaff && !stored?.isFixed && (
            <Toolbar note="「確定して保存」すると、以後は上書きできなくなります。">
              <TextInput
                label="備考" value={remarks} onChange={setRemarks}
                style={{ minWidth: 280 }} placeholder="提出日・担当など"
              />
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => act.run(async () => {
                  await api.post('/api/tax/consumption/save', {
                    fiscalYear: c.fiscalYear, method: c.method,
                    simpleCategory: c.simpleCategory, fix: false, remarks,
                  });
                  setMessage('試算として保存しました。');
                })}
              >
                試算として保存
              </button>
              <button
                type="button" className="btn primary" disabled={act.busy}
                onClick={() => act.run(async () => {
                  await api.post('/api/tax/consumption/save', {
                    fiscalYear: c.fiscalYear, method: c.method,
                    simpleCategory: c.simpleCategory, fix: true, remarks,
                  });
                  setMessage('確定して保存しました。');
                })}
              >
                確定して保存
              </button>
            </Toolbar>
          )}
        </>
      )}
    </>
  );
}

/*============================================================
 * 法人税申告書
 *==========================================================*/

function CorporateTab() {
  const { user } = useSession();
  const period = usePeriodFilter({ defaultFrom: 1, defaultTo: 13 });

  const [edits, setEdits] = useState({});
  const [remarks, setRemarks] = useState('');
  const [message, setMessage] = useState('');

  const data = useAsync(
    () => (period.ready
      ? api.get(`/api/tax/corporate?fiscalYear=${period.fiscalYear}`)
      : Promise.resolve(null)),
    [period.fiscalYear, message]);

  const saved = useAsync(
    () => (period.ready
      ? api.get(`/api/tax/returns/${period.fiscalYear}/CORPORATE`).catch(() => null)
      : Promise.resolve(null)),
    [period.fiscalYear, message]);

  const act = useAction(async () => {});

  const c = data.data;
  const stored = saved.data;

  const amountOf = (r) => (r.adjustItemCode in edits ? edits[r.adjustItemCode] : r.amount);
  const dirty = Object.keys(edits).length > 0;

  // 入力中の値で、加算・減算・所得金額を出し直す
  const preview = c ? (() => {
    const rows = c.schedule4.filter((r) => r.isEditable);
    const add = rows.filter((r) => r.adjustType === 'ADD').reduce((s, r) => s + amountOf(r), 0);
    const sub = rows.filter((r) => r.adjustType === 'SUBTRACT').reduce((s, r) => s + amountOf(r), 0);
    return { add, sub, income: c.netIncome + add - sub };
  })() : null;

  return (
    <>
      <NoteBox title="別表四の入力">
        集計元の勘定科目がある項目には、当期の残高を参考値として出します。
        金額を入れて「加算・減算を保存」を押すと、所得金額と税額が計算し直されます。
      </NoteBox>

      <Toolbar>
        <PeriodPicker filter={period} single />
      </Toolbar>

      <ErrorText>{data.error || act.error}</ErrorText>
      {message && <OkBox title="実行しました">{message}</OkBox>}

      {!period.ready || data.loading ? <Loading /> : c && (
        <>
          {stored?.isFixed && (
            <WarnBox title="この年度の法人税申告書は確定済みです">
              確定した内容は上書きできません。作り直すときは「保存した申告書」タブで確定を解除してください。
            </WarnBox>
          )}

          <StatRow>
            <Stat label="当期利益" value={c.netIncome} />
            <Stat label="加算" value={preview.add} />
            <Stat label="減算" value={preview.sub} />
            <Stat label="所得金額" value={preview.income} />
            <Stat label="法人税額" value={c.corporateTax} />
            <Stat label="納付税額の合計" value={c.totalTaxDue} />
          </StatRow>

          {dirty && (
            <NoteBox title="未保存の入力があります">
              所得金額と税額は、保存するまで下の表には反映されません。上の「所得金額」は入力中の値です。
            </NoteBox>
          )}

          <Card title={`別表四　${c.periodFrom} 〜 ${c.periodTo}`}>
            <div style={{ maxHeight: '42vh', overflowY: 'auto' }}>
              <table className="grid">
                <thead>
                  <tr>
                    <th style={{ width: 55 }}>区分</th>
                    <th style={{ minWidth: 260 }}>項目</th>
                    <th style={{ width: 75 }}>処分</th>
                    <th style={{ width: 130, textAlign: 'right' }}>金額</th>
                    <th style={{ width: 130, textAlign: 'right' }}>参考値</th>
                    <th>説明</th>
                  </tr>
                </thead>
                <tbody>
                  {c.schedule4.map((r, i) => (
                    <tr key={i} className={r.isTotal ? 'subtotal' : ''}>
                      <td>{r.boxNo ?? ''}</td>
                      <td>{r.itemName}</td>
                      <td>{r.dispositionName}</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}>
                        {r.isEditable && !stored?.isFixed && user.isAccountingStaff ? (
                          <input
                            type="number" className="cell" value={amountOf(r)}
                            style={{ textAlign: 'right' }}
                            onChange={(e) => setEdits((x) => ({
                              ...x, [r.adjustItemCode]: Number(e.target.value) || 0,
                            }))}
                          />
                        ) : (r.isTotal ? <b>{money(r.amount)}</b> : money(r.amount))}
                      </td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--sub)' }}>
                        {r.suggestedAmount === null || r.suggestedAmount === undefined ? '' : (
                          <button
                            type="button" className="btn small"
                            disabled={stored?.isFixed || !user.isAccountingStaff}
                            onClick={() => setEdits((x) => ({
                              ...x, [r.adjustItemCode]: r.suggestedAmount,
                            }))}
                          >
                            {money(r.suggestedAmount)}
                          </button>
                        )}
                      </td>
                      <td style={{ color: 'var(--sub)', fontSize: 12.5 }}>{r.remarks ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {user.isAccountingStaff && !stored?.isFixed && (
              <Toolbar note="参考値のボタンを押すと、その金額を入力欄に入れます。">
                <button
                  type="button" className="btn primary" disabled={act.busy || !dirty}
                  onClick={() => act.run(async () => {
                    await api.post('/api/tax/corporate/adjustments', {
                      fiscalYear: c.fiscalYear,
                      values: Object.entries(edits).map(([code, amount]) => ({
                        adjustItemCode: code, amount,
                      })),
                    });
                    setEdits({});
                    setMessage('別表四の加算・減算を保存しました。');
                  })}
                >
                  加算・減算を保存
                </button>
                <button
                  type="button" className="btn" disabled={!dirty}
                  onClick={() => setEdits({})}
                >
                  入力を取り消す
                </button>
              </Toolbar>
            )}
          </Card>

          <Card title="税額計算">
            <div className="kv" style={{ marginBottom: 10 }}>
              <dt>法人の区分</dt>
              <dd>{c.isSmallCompany ? '中小法人 (軽減税率あり)' : '中小法人以外'}</dd>
              <dt>税率</dt>
              <dd>
                軽減 {c.lowRate}% ／ 本則 {c.highRate}% ／ 地方法人税 {c.localRate}%
              </dd>
            </div>

            <LineTable lines={c.taxCalculation} />
          </Card>

          {user.isAccountingStaff && !stored?.isFixed && (
            <Toolbar note="「確定して保存」すると、以後は上書きできなくなります。">
              <TextInput
                label="備考" value={remarks} onChange={setRemarks}
                style={{ minWidth: 280 }} placeholder="提出日・担当など"
              />
              <button
                type="button" className="btn" disabled={act.busy || dirty}
                onClick={() => act.run(async () => {
                  await api.post('/api/tax/corporate/save',
                    { fiscalYear: c.fiscalYear, fix: false, remarks });
                  setMessage('試算として保存しました。');
                })}
              >
                試算として保存
              </button>
              <button
                type="button" className="btn primary" disabled={act.busy || dirty}
                onClick={() => act.run(async () => {
                  await api.post('/api/tax/corporate/save',
                    { fiscalYear: c.fiscalYear, fix: true, remarks });
                  setMessage('確定して保存しました。');
                })}
              >
                確定して保存
              </button>
            </Toolbar>
          )}
        </>
      )}
    </>
  );
}

/*============================================================
 * 保存した申告書
 *==========================================================*/

function SavedTab() {
  const { user } = useSession();

  const [selected, setSelected] = useState(null);
  const [unfixing, setUnfixing] = useState(null);
  const [message, setMessage] = useState('');

  const list = useAsync(() => api.get('/api/tax/returns'), [message]);

  const detail = useAsync(
    () => (selected
      ? api.get(`/api/tax/returns/${selected.fiscalYear}/${selected.returnType}`)
      : Promise.resolve(null)),
    [selected, message]);

  const act = useAction(async () => { await list.reload(); });
  const rows = list.data ?? [];

  return (
    <>
      {message && <OkBox title="実行しました">{message}</OkBox>}
      <ErrorText>{list.error || act.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <Card title="保存した申告書">
          <DataGrid
            rows={rows}
            rowKey={(r) => r.taxReturnId}
            selectedKey={selected?.taxReturnId}
            onSelect={setSelected}
            maxHeight="30vh"
            empty="保存した申告書がありません。各タブで計算してから保存してください。"
            columns={[
              { key: 'fiscalYear', header: '年度', width: 80, align: 'num' },
              { key: 'returnTypeName', header: '種類', width: 140 },
              { key: 'methodName', header: '課税方式', width: 100 },
              { key: 'periodFrom', header: '期間 (自)', width: 105, format: 'date' },
              { key: 'periodTo', header: '期間 (至)', width: 105, format: 'date' },
              { key: 'taxableBase', header: '課税標準・所得', width: 140, align: 'num', format: 'money' },
              { key: 'nationalTax', header: '国税', width: 120, align: 'num', format: 'money' },
              { key: 'localTax', header: '地方税', width: 120, align: 'num', format: 'money' },
              { key: 'totalTax', header: '納付税額', width: 125, align: 'num', format: 'money' },
              {
                key: 'status', header: '状態', width: 80,
                render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
              },
              { key: 'fixedAt', header: '確定日時', width: 150, format: 'datetime' },
              { key: 'fixedByName', header: '確定者', width: 100 },
              {
                key: 'unfix', header: '', width: 90, align: 'center',
                render: (r) => (r.isFixed && user.isAccountingStaff ? (
                  <button
                    type="button" className="btn small"
                    onClick={(ev) => { ev.stopPropagation(); setUnfixing(r); }}
                  >
                    確定解除
                  </button>
                ) : ''),
              },
            ]}
          />
        </Card>
      )}

      {selected && (
        <Card title={`${selected.fiscalYear}年度 ${selected.returnTypeName} の内訳`}>
          {detail.loading ? <Loading /> : detail.data && (
            <>
              {detail.data.remarks && (
                <NoteBox title="備考">{detail.data.remarks}</NoteBox>
              )}
              <div style={{ maxHeight: '44vh', overflowY: 'auto' }}>
                <LineTable lines={detail.data.lines} />
              </div>
              <Toolbar>
                <button
                  type="button" className="btn"
                  onClick={() => downloadCsv(
                    `${selected.fiscalYear}_${selected.returnType}`, detail.data.lines, [
                      { header: '欄', key: 'boxNo' },
                      { header: '項目', key: 'itemName' },
                      { header: '金額', key: 'amount' },
                      { header: '区分', key: 'category' },
                      { header: '備考', key: 'remarks' },
                    ])}
                >
                  CSV
                </button>
              </Toolbar>
            </>
          )}
        </Card>
      )}

      {unfixing && (
        <ReasonModal
          title="申告書の確定を解除します"
          message={`${unfixing.fiscalYear}年度 ${unfixing.returnTypeName} の確定を解除します。`
            + '理由は備考に追記されます。'}
          confirmLabel="解除する"
          onClose={() => setUnfixing(null)}
          onConfirm={(reason) => act.run(async () => {
            await api.post(
              `/api/tax/returns/${unfixing.fiscalYear}/${unfixing.returnType}/unfix`, { reason });
            setMessage('確定を解除しました。');
            setUnfixing(null);
          })}
        />
      )}
    </>
  );
}

/*============================================================
 * 共通
 *==========================================================*/

/** 申告書の内訳を出す表。合計行は太字にする。 */
function LineTable({ lines }) {
  return (
    <table className="grid">
      <thead>
        <tr>
          <th style={{ width: 55 }}>欄</th>
          <th style={{ minWidth: 300 }}>項目</th>
          <th style={{ width: 140, textAlign: 'right' }}>金額</th>
          <th>備考</th>
        </tr>
      </thead>
      <tbody>
        {(lines ?? []).length === 0 && (
          <tr><td colSpan={4} style={{ color: 'var(--sub)' }}>内訳がありません。</td></tr>
        )}
        {(lines ?? []).map((l, i) => (
          <tr key={i} className={l.isTotal ? 'subtotal' : l.category === 'REF' ? 'blank' : ''}>
            <td>{l.boxNo ?? ''}</td>
            <td>{l.itemName}</td>
            <td style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}>
              {l.isTotal ? <b>{money(l.amount)}</b> : money(l.amount)}
            </td>
            <td style={{ color: 'var(--sub)', fontSize: 12.5 }}>{l.remarks ?? ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
