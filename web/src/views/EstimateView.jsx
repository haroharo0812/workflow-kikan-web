/**
 * 積算。
 *
 * 単価マスタ・複合単価 (歩掛) から内訳を組み、
 *   直接工事費 ─ 共通仮設費 ─ 現場管理費 ─ 一般管理費等 ─ 工事価格
 * の順に積み上げる。確定すると販売見積と実行予算へ出せる。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money, percent, qty } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead, ReasonModal,
  Select, Stat, StatRow, StatusBadge, Tabs, TextInput, Toolbar,
} from '../components/ui.jsx';

const COST_TYPES = [
  { value: 'MATERIAL', label: '材料費' },
  { value: 'LABOR', label: '労務費' },
  { value: 'SUBCON', label: '外注費' },
  { value: 'MACHINE', label: '機械経費' },
  { value: 'EXPENSE', label: '経費' },
];

export default function EstimateView() {
  const [tab, setTab] = useState('estimate');
  const { data: masters } = useAsync(() => api.get('/api/construction/estimates/masters'), []);

  return (
    <>
      <PageHead
        title="積算"
        description="内訳を組んで工事価格を積み上げます。確定すると販売見積・実行予算へ展開できます。"
      />

      <Tabs
        active={tab} onChange={setTab}
        tabs={[
          { key: 'estimate', label: '積算書' },
          { key: 'price', label: '単価マスタ' },
          { key: 'composite', label: '複合単価 (歩掛)' },
        ]}
      />

      {!masters ? <Loading />
        : tab === 'estimate' ? <EstimateTab masters={masters} />
          : tab === 'price' ? <UnitPriceTab prices={masters.unitPrices} />
            : <CompositeTab composites={masters.composites} />}
    </>
  );
}

/*============================================================
 * 積算書
 *==========================================================*/

function EstimateTab({ masters }) {
  const [filter, setFilter] = useState({ from: '', to: '', status: '', keyword: '' });
  const [editing, setEditing] = useState(null);

  const list = useAsync(() => api.get('/api/construction/estimates' + qs(filter)), [filter]);
  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  return (
    <>
      <StatRow>
        <Stat label="表示中" value={rows.length} format="qty" unit="件" />
        <Stat label="工事価格の合計" value={rows.reduce((s, r) => s + r.netAmount, 0)} />
        <Stat label="確定" value={rows.filter((r) => r.status === 'FIXED').length} format="qty" unit="件" />
      </StatRow>

      <Toolbar note="行をダブルクリックすると内訳を開きます。">
        <DateInput label="積算日 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="積算日 (まで)" value={filter.to} onChange={set('to')} />
        <Select
          label="状態" value={filter.status} onChange={set('status')} empty="すべて"
          options={[
            { value: 'DRAFT', label: '作成中' },
            { value: 'FIXED', label: '確定' },
            { value: 'CANCELED', label: '取消' },
          ]}
        />
        <TextInput label="キーワード" value={filter.keyword} onChange={set('keyword')} />
        <button
          type="button" className="btn primary"
          onClick={async () => setEditing(await api.get('/api/construction/estimates/new'))}
        >
          積算を作成
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('積算一覧', rows, [
            { header: '積算番号', key: 'estimateNo' },
            { header: '件名', key: 'title' },
            { header: '積算日', key: 'estimateDate' },
            { header: '直接工事費', key: 'directCost' },
            { header: '工事原価', key: 'constructionCost' },
            { header: '工事価格', key: 'netAmount' },
            { header: '提出金額', key: 'submitAmount' },
            { header: '粗利', key: 'grossProfit' },
            { header: '状態', key: 'statusName' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.estimateId}
          onActivate={async (r) => setEditing(await api.get(`/api/construction/estimates/${r.estimateId}`))}
          maxHeight="56vh"
          empty="条件に合う積算がありません。"
          columns={[
            { key: 'estimateNo', header: '積算番号', width: 140 },
            { key: 'title', header: '件名' },
            { key: 'projectCode', header: '工事番号', width: 110 },
            { key: 'estimateDate', header: '積算日', width: 95, format: 'date' },
            { key: 'directCost', header: '直接工事費', width: 125, align: 'num', format: 'money' },
            { key: 'netAmount', header: '工事価格', width: 125, align: 'num', format: 'money' },
            { key: 'grossProfit', header: '粗利', width: 120, align: 'num', format: 'money' },
            {
              key: 'grossMarginRate', header: '粗利率', width: 70, align: 'num',
              render: (r) => <span className={r.grossMarginRate < 0 ? 'minus' : ''}>{percent(r.grossMarginRate)}</span>,
            },
            {
              key: 'status', header: '状態', width: 80,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
          ]}
        />
      )}

      {editing && (
        <EstimateModal
          estimate={editing}
          masters={masters}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

function EstimateModal({ estimate, masters, onClose, onChanged }) {
  const [e, setE] = useState(estimate);
  const [canceling, setCanceling] = useState(false);
  const [message, setMessage] = useState('');

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const { data: projects } = useAsync(() => api.get('/api/construction/projects'), []);
  const act = useAction(async () => { await onChanged(); });

  const editable = e.isEditable;
  const set = (k) => (v) => setE((x) => ({ ...x, [k]: v }));

  const recalc = () => act.run(async () => {
    setE(await api.post('/api/construction/estimates/recalculate', e));
  });

  const save = () => act.run(async () => {
    const saved = e.estimateId
      ? await api.put(`/api/construction/estimates/${e.estimateId}`, e)
      : await api.post('/api/construction/estimates', e);
    setE(saved);
  });

  const setLine = (i, k, v) => setE((x) => ({
    ...x, lines: x.lines.map((l, j) => (i === j ? { ...l, [k]: v } : l)),
  }));

  const addLine = (level) => setE((x) => ({
    ...x,
    lines: [...x.lines, {
      itemLevel: level, isDetail: level >= 3,
      costItemCode: null, compositeCode: null, priceCode: null,
      itemName: '', spec: '', costType: 'MATERIAL', unitName: '式',
      quantity: level >= 3 ? 1 : 0, unitPrice: 0, amount: 0, remarks: '',
    }],
  }));

  /** 単価マスタから細目を 1 行足す。 */
  const addFromPrice = (priceCode) => {
    const p = masters.unitPrices.find((x) => x.priceCode === priceCode);
    if (!p) return;
    setE((x) => ({
      ...x,
      lines: [...x.lines, {
        itemLevel: 3, isDetail: true,
        costItemCode: null, compositeCode: null, priceCode: p.priceCode,
        itemName: p.priceName, spec: p.spec, costType: p.costType,
        unitName: p.unitName, quantity: 1, unitPrice: p.price, amount: p.price, remarks: '',
      }],
    }));
  };

  /** 複合単価を細目 1 行に展開する。 */
  const addFromComposite = (compositeCode) => {
    const c = masters.composites.find((x) => x.compositeCode === compositeCode);
    if (!c) return;
    setE((x) => ({
      ...x,
      lines: [...x.lines, {
        itemLevel: 3, isDetail: true,
        costItemCode: null, compositeCode: c.compositeCode, priceCode: null,
        itemName: c.compositeName, spec: c.spec, costType: 'MATERIAL',
        unitName: c.unitName, quantity: 1, unitPrice: c.totalCost, amount: c.totalCost,
        remarks: '複合単価から展開',
      }],
    }));
  };

  return (
    <>
      <Modal
        title={e.estimateNo ? `積算 ${e.estimateNo}` : '積算の作成'}
        onClose={onClose}
        width={1140}
        footer={(
          <>
            <button type="button" className="btn" onClick={onClose}>閉じる</button>
            {editable && (
              <>
                <button type="button" className="btn" disabled={act.busy} onClick={recalc}>金額を計算</button>
                <button type="button" className="btn primary" disabled={act.busy} onClick={save}>保存</button>
              </>
            )}
            {editable && e.estimateId > 0 && (
              <button
                type="button" className="btn primary" disabled={act.busy}
                onClick={() => act.run(
                  async () => setE(await api.post(`/api/construction/estimates/${e.estimateId}/fix`)),
                  { confirmMessage: 'この積算を確定します。以後変更できません。' })}
              >
                確定する
              </button>
            )}
            {e.status === 'FIXED' && (
              <>
                <button
                  type="button" className="btn" disabled={act.busy}
                  onClick={() => act.run(async () => {
                    const q = await api.post(`/api/construction/estimates/${e.estimateId}/sales-quote`);
                    setMessage(`販売見積 ${q.quoteNo} を作成しました。`);
                  })}
                >
                  販売見積を作る
                </button>
                <button
                  type="button" className="btn" disabled={act.busy || !e.projectId}
                  onClick={() => act.run(async () => {
                    const b = await api.post(`/api/construction/estimates/${e.estimateId}/budget`);
                    setMessage(`実行予算 第${b.version}版 を作成しました。`);
                  })}
                >
                  実行予算を作る
                </button>
              </>
            )}
            {editable && e.estimateId > 0 && (
              <button type="button" className="btn danger" disabled={act.busy} onClick={() => setCanceling(true)}>
                取消
              </button>
            )}
          </>
        )}
      >
        {message && <NoteBox title="作成しました">{message}</NoteBox>}

        <div className="formgrid" style={{ marginBottom: 12 }}>
          <TextInput label="件名" value={e.title} onChange={set('title')} disabled={!editable} />
          <Select
            label="工事" value={String(e.projectId ?? '')} onChange={(v) => set('projectId')(v ? Number(v) : null)}
            empty="紐づけない" disabled={!editable} style={{ minWidth: 230 }}
            options={(projects ?? []).map((p) => ({ value: String(p.projectId), label: p.displayName }))}
          />
          <Select
            label="発注者" value={e.partnerCode ?? ''} onChange={set('partnerCode')} empty="未定"
            disabled={!editable}
            options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
          />
          <Select
            label="部門" value={e.deptCode} onChange={set('deptCode')} disabled={!editable}
            options={(lookups?.departments ?? [])
              .filter((d) => d.deptCode !== '*')
              .map((d) => ({ value: d.deptCode, label: d.deptName }))}
          />
          <Select
            label="工事種別" value={e.constTypeCode ?? ''} onChange={set('constTypeCode')} empty="未指定"
            disabled={!editable}
            options={masters.constructionTypes.map((t) => ({ value: t.constTypeCode, label: t.constTypeName }))}
          />
          <DateInput label="積算日" value={e.estimateDate} onChange={set('estimateDate')} disabled={!editable} />
          <TextInput label="現場住所" value={e.siteAddress ?? ''} onChange={set('siteAddress')} disabled={!editable} />
          <Select
            label="税区分" value={e.taxCode ?? ''} onChange={set('taxCode')} disabled={!editable}
            options={(lookups?.taxes ?? []).map((t) => ({ value: t.taxCode, label: t.taxName }))}
          />
        </div>

        <Card title="内訳">
          {editable && (
            <Toolbar>
              <button type="button" className="btn" onClick={() => addLine(1)}>大科目</button>
              <button type="button" className="btn" onClick={() => addLine(2)}>中科目</button>
              <button type="button" className="btn" onClick={() => addLine(3)}>細目</button>
              <Select
                label="単価マスタから" value="" onChange={(v) => v && addFromPrice(v)}
                empty="選ぶと細目が増えます" style={{ minWidth: 260 }}
                options={masters.unitPrices.map((p) => ({
                  value: p.priceCode, label: `${p.display} ${money(p.price)}円/${p.unitName}`,
                }))}
              />
              <Select
                label="複合単価から" value="" onChange={(v) => v && addFromComposite(v)}
                empty="選ぶと細目が増えます" style={{ minWidth: 260 }}
                options={masters.composites.map((c) => ({
                  value: c.compositeCode, label: `${c.display} ${money(c.totalCost)}円/${c.unitName}`,
                }))}
              />
            </Toolbar>
          )}

          <div className="gridwrap" style={{ maxHeight: '36vh' }}>
            <table className="grid">
              <thead>
                <tr>
                  <th style={{ width: 30 }}>行</th>
                  <th style={{ width: 70 }}>階層</th>
                  <th style={{ width: 210 }}>名称</th>
                  <th style={{ width: 130 }}>仕様</th>
                  <th style={{ width: 100 }}>原価区分</th>
                  <th style={{ width: 80 }} className="num">数量</th>
                  <th style={{ width: 55 }}>単位</th>
                  <th style={{ width: 105 }} className="num">単価</th>
                  <th style={{ width: 120 }} className="num">金額</th>
                  {editable && <th style={{ width: 40 }} />}
                </tr>
              </thead>
              <tbody>
                {e.lines.length === 0 ? (
                  <tr><td className="empty" colSpan={10}>内訳がありません。</td></tr>
                ) : e.lines.map((l, i) => (
                  <tr key={i} className={l.itemLevel === 1 ? 'heading' : l.itemLevel === 2 ? 'subtotal' : ''}>
                    <td className="center">{i + 1}</td>
                    <td>
                      <select className="cell" value={l.itemLevel} disabled={!editable}
                        onChange={(ev) => setLine(i, 'itemLevel', Number(ev.target.value))}>
                        <option value={1}>大科目</option>
                        <option value={2}>中科目</option>
                        <option value={3}>細目</option>
                      </select>
                    </td>
                    <td className={`ind${Math.min(l.itemLevel - 1, 2)}`}>
                      <input className="cell" value={l.itemName ?? ''} disabled={!editable}
                        onChange={(ev) => setLine(i, 'itemName', ev.target.value)} />
                    </td>
                    <td><input className="cell" value={l.spec ?? ''} disabled={!editable}
                      onChange={(ev) => setLine(i, 'spec', ev.target.value)} /></td>
                    <td>
                      <select className="cell" value={l.costType} disabled={!editable || l.itemLevel < 3}
                        onChange={(ev) => setLine(i, 'costType', ev.target.value)}>
                        {COST_TYPES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                      </select>
                    </td>
                    <td className="num">
                      {l.itemLevel >= 3 ? (
                        <input className="cell num" type="number" step="0.01" value={l.quantity} disabled={!editable}
                          onChange={(ev) => setLine(i, 'quantity', Number(ev.target.value) || 0)} />
                      ) : ''}
                    </td>
                    <td>
                      {l.itemLevel >= 3 ? (
                        <input className="cell" value={l.unitName ?? ''} disabled={!editable}
                          onChange={(ev) => setLine(i, 'unitName', ev.target.value)} />
                      ) : ''}
                    </td>
                    <td className="num">
                      {l.itemLevel >= 3 ? (
                        <input className="cell num" type="number" value={l.unitPrice} disabled={!editable}
                          onChange={(ev) => setLine(i, 'unitPrice', Number(ev.target.value) || 0)} />
                      ) : ''}
                    </td>
                    <td className="num">{money(l.amount ?? 0)}</td>
                    {editable && (
                      <td className="center">
                        <button
                          type="button" className="btn small"
                          onClick={() => setE((x) => ({ ...x, lines: x.lines.filter((_, j) => j !== i) }))}
                        >
                          ×
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="諸経費と工事価格">
          <div className="formgrid">
            <TextInput
              label="共通仮設費率 (%)" type="number" step="0.1" value={e.commonTempRate}
              onChange={(v) => set('commonTempRate')(Number(v) || 0)} disabled={!editable}
            />
            <TextInput
              label="現場管理費率 (%)" type="number" step="0.1" value={e.siteMgmtRate}
              onChange={(v) => set('siteMgmtRate')(Number(v) || 0)} disabled={!editable}
            />
            <TextInput
              label="一般管理費等率 (%)" type="number" step="0.1" value={e.generalAdminRate}
              onChange={(v) => set('generalAdminRate')(Number(v) || 0)} disabled={!editable}
            />
            <TextInput
              label="提出金額 (値引き後。0 なら工事費のまま)" type="number" value={e.quotedAmount}
              onChange={(v) => set('quotedAmount')(Number(v) || 0)} disabled={!editable}
            />
          </div>

          <div className="gridwrap" style={{ marginTop: 10 }}>
            <table className="grid">
              <tbody>
                <tr><td>材料費</td><td className="num">{money(e.materialCost)}</td>
                  <td>労務費</td><td className="num">{money(e.laborCost)}</td>
                  <td>外注費</td><td className="num">{money(e.subconCost)}</td></tr>
                <tr><td>機械経費</td><td className="num">{money(e.machineCost)}</td>
                  <td>経費</td><td className="num">{money(e.otherCost)}</td>
                  <td /><td /></tr>
                <tr className="subtotal"><td>直接工事費</td><td className="num">{money(e.directCost)}</td>
                  <td>共通仮設費</td><td className="num">{money(e.commonTempCost)}</td>
                  <td>純工事費</td><td className="num">{money(e.netConstructionCost)}</td></tr>
                <tr className="subtotal"><td>現場管理費</td><td className="num">{money(e.siteMgmtCost)}</td>
                  <td>工事原価</td><td className="num">{money(e.constructionCost)}</td>
                  <td>一般管理費等</td><td className="num">{money(e.generalAdminCost)}</td></tr>
                <tr className="total"><td>工事価格 (税抜)</td><td className="num">{money(e.netAmount)}</td>
                  <td>消費税</td><td className="num">{money(e.taxAmount)}</td>
                  <td>合計 (税込)</td><td className="num">{money(e.totalAmount)}</td></tr>
                <tr className="total"><td>提出金額</td><td className="num">{money(e.submitAmount)}</td>
                  <td>値引額</td><td className="num">{money(e.discount)}</td>
                  <td>予定粗利</td>
                  <td className={`num ${e.grossProfit < 0 ? 'minus' : ''}`}>
                    {money(e.grossProfit)} ({percent(e.grossMarginRate)})
                  </td></tr>
              </tbody>
            </table>
          </div>
        </Card>

        <TextInput label="備考" value={e.remarks ?? ''} onChange={set('remarks')} disabled={!editable} />

        <ErrorText>{act.error}</ErrorText>
      </Modal>

      {canceling && (
        <ReasonModal
          title="積算の取消"
          message="取消の理由を入力してください。"
          confirmLabel="取り消す"
          onClose={() => setCanceling(false)}
          onConfirm={(reason) => {
            setCanceling(false);
            act.run(async () => {
              setE(await api.post(`/api/construction/estimates/${e.estimateId}/cancel`, { reason }));
            });
          }}
        />
      )}
    </>
  );
}

/*============================================================
 * 単価マスタ・複合単価
 *==========================================================*/

function UnitPriceTab({ prices }) {
  const [costType, setCostType] = useState('');
  const rows = costType ? prices.filter((p) => p.costType === costType) : prices;

  return (
    <>
      <StatRow>
        <Stat label="登録数" value={rows.length} format="qty" unit="件" />
      </StatRow>

      <Toolbar note="単価は公表歩掛・見積の実績などから登録します。">
        <Select
          label="原価区分" value={costType} onChange={setCostType} empty="すべて" options={COST_TYPES}
        />
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('単価マスタ', rows, [
            { header: 'コード', key: 'priceCode' },
            { header: '名称', key: 'priceName' },
            { header: '仕様', key: 'spec' },
            { header: '原価区分', key: 'costTypeName' },
            { header: '単位', key: 'unitName' },
            { header: '単価', key: 'price' },
            { header: '適用開始', key: 'effectiveFrom' },
            { header: '出典', key: 'sourceName' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <DataGrid
        rows={rows}
        rowKey={(p) => p.unitPriceId}
        maxHeight="62vh"
        empty="単価が登録されていません。"
        columns={[
          { key: 'priceCode', header: 'コード', width: 110 },
          { key: 'priceName', header: '名称', width: 220 },
          { key: 'spec', header: '仕様' },
          { key: 'costTypeName', header: '原価区分', width: 95 },
          { key: 'unitName', header: '単位', width: 60, align: 'center' },
          { key: 'price', header: '単価', width: 110, align: 'num', format: 'money' },
          { key: 'effectiveFrom', header: '適用開始', width: 100, format: 'date' },
          { key: 'sourceName', header: '出典', width: 150 },
        ]}
      />
    </>
  );
}

function CompositeTab({ composites }) {
  const [openId, setOpenId] = useState(null);
  const open = composites.find((c) => c.compositeId === openId);

  return (
    <>
      <NoteBox title="複合単価 (歩掛)">
        1 単位あたりの材料・労務・機械の内訳を持ちます。積算では、この合計をそのまま細目の単価に使います。
      </NoteBox>

      <DataGrid
        rows={composites}
        rowKey={(c) => c.compositeId}
        onActivate={(c) => setOpenId(c.compositeId)}
        maxHeight="60vh"
        empty="複合単価が登録されていません。"
        columns={[
          { key: 'compositeCode', header: 'コード', width: 110 },
          { key: 'compositeName', header: '名称', width: 220 },
          { key: 'spec', header: '仕様' },
          { key: 'unitName', header: '単位', width: 60, align: 'center' },
          { key: 'materialCost', header: '材料費', width: 105, align: 'num', format: 'money' },
          { key: 'laborCost', header: '労務費', width: 105, align: 'num', format: 'money' },
          { key: 'machineCost', header: '機械経費', width: 105, align: 'num', format: 'money' },
          { key: 'otherCost', header: 'その他', width: 105, align: 'num', format: 'money' },
          { key: 'totalCost', header: '合計', width: 115, align: 'num', format: 'money' },
        ]}
      />

      {open && (
        <Modal title={`複合単価 ${open.compositeName}`} onClose={() => setOpenId(null)} width={760}
          footer={<button type="button" className="btn" onClick={() => setOpenId(null)}>閉じる</button>}>
          <NoteBox title={`1 ${open.unitName} あたり ${money(open.totalCost)} 円`}>
            {open.spec}
          </NoteBox>

          <DataGrid
            rows={open.lines}
            rowKey={(l) => l.compositeLineId}
            columns={[
              { key: 'itemName', header: '構成', width: 220 },
              { key: 'costTypeName', header: '原価区分', width: 95 },
              {
                key: 'quantity', header: '歩掛', width: 90, align: 'num',
                render: (l) => `${qty(l.quantity, 3)}${l.unitName ?? ''}`,
              },
              { key: 'unitPrice', header: '単価', width: 105, align: 'num', format: 'money' },
              { key: 'amount', header: '金額', width: 110, align: 'num', format: 'money' },
            ]}
          />
        </Modal>
      )}
    </>
  );
}
