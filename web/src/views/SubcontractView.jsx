/**
 * 外注加工 (委託生産)。
 *
 *   作成 → 発注 → 材料支給 → 受入
 *
 * 材料を支給すると在庫から出ていき、受け入れると
 * (支給材料 + 加工賃) ÷ 良品数 を単価として在庫に戻る。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import { date, money, percent, qty, today } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, CheckBox, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead,
  ReasonModal, Select, Stat, StatRow, StatusBadge, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

const SUPPLY_TYPES = [
  { value: 'NONE', label: '支給なし' },
  { value: 'FREE', label: '無償支給' },
  { value: 'PAID', label: '有償支給' },
];

export default function SubcontractView() {
  const [filter, setFilter] = useState({ status: '', partnerCode: '', from: '', to: '', overdueOnly: false });
  const [editing, setEditing] = useState(null);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(() => api.get('/api/manufacturing/subcontracts' + qs(filter)), [filter]);

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));
  const overdue = rows.filter((r) => r.isOverdue);

  return (
    <>
      <PageHead
        title="外注加工"
        description="工程や完成品の加工を委託します。材料の支給と受入で在庫が動きます。"
      />

      {overdue.length > 0 && (
        <WarnBox title={`納期を過ぎている外注が ${overdue.length} 件あります`}>
          {overdue.slice(0, 5).map((r) => `${r.subcontractNo} ${r.partnerName}`).join('、')}
          {overdue.length > 5 ? ' ほか' : ''}。
        </WarnBox>
      )}

      <StatRow>
        <Stat label="表示中" value={rows.length} format="qty" unit="件" />
        <Stat label="加工賃の合計" value={rows.reduce((s, r) => s + r.processingFee, 0)} />
        <Stat label="支給額の合計" value={rows.reduce((s, r) => s + r.supplyAmount, 0)} />
        <Stat label="納期超過" value={overdue.length} format="qty" unit="件" />
      </StatRow>

      <Toolbar note="行をダブルクリックすると内容を開きます。">
        <Select
          label="状態" value={filter.status} onChange={set('status')} empty="すべて"
          options={[
            { value: 'DRAFT', label: '作成中' },
            { value: 'ORDERED', label: '発注済' },
            { value: 'SUPPLIED', label: '支給済' },
            { value: 'RECEIVED', label: '受入済' },
            { value: 'CANCELED', label: '取消' },
          ]}
        />
        <Select
          label="委託先" value={filter.partnerCode} onChange={set('partnerCode')} empty="すべて"
          options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
        />
        <DateInput label="委託日 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="委託日 (まで)" value={filter.to} onChange={set('to')} />
        <CheckBox label="納期超過だけ" checked={filter.overdueOnly} onChange={set('overdueOnly')} />
        <button
          type="button" className="btn primary"
          onClick={() => setEditing({
            subcontractId: 0, subcontractNo: '', partnerCode: '', workcenterCode: '',
            productCode: '', processCode: '', lotId: null,
            orderQty: 1, orderDate: today(), dueDate: '',
            supplyType: 'NONE', processingFee: 0, supplyAmount: 0,
            status: 'DRAFT', isEditable: true, remarks: '', lines: [],
          })}
        >
          外注を登録
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('外注加工', rows, [
            { header: '外注番号', key: 'subcontractNo' },
            { header: '委託先', key: 'partnerName' },
            { header: '品目', key: 'productName' },
            { header: '工程', key: 'processName' },
            { header: '委託数', key: 'orderQty' },
            { header: '受入数', key: 'receivedQty' },
            { header: '不良数', key: 'defectQty' },
            { header: '委託日', key: 'orderDate' },
            { header: '納期', key: 'dueDate' },
            { header: '支給区分', key: 'supplyTypeName' },
            { header: '加工賃', key: 'processingFee' },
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
          rowKey={(r) => r.subcontractId}
          onActivate={async (r) => setEditing(await api.get(`/api/manufacturing/subcontracts/${r.subcontractId}`))}
          maxHeight="58vh"
          empty="条件に合う外注加工がありません。"
          columns={[
            { key: 'subcontractNo', header: '外注番号', width: 140 },
            { key: 'partnerName', header: '委託先', width: 160 },
            { key: 'productName', header: '品目' },
            { key: 'processName', header: '工程', width: 120 },
            {
              key: 'orderQty', header: '委託/受入', width: 110, align: 'num',
              render: (r) => `${qty(r.orderQty)} / ${qty(r.receivedQty)}`,
            },
            { key: 'orderDate', header: '委託日', width: 95, format: 'date' },
            {
              key: 'dueDate', header: '納期', width: 100,
              render: (r) => <span className={r.isOverdue ? 'minus' : ''}>{date(r.dueDate)}</span>,
            },
            { key: 'supplyTypeName', header: '支給', width: 85 },
            { key: 'processingFee', header: '加工賃', width: 110, align: 'num', format: 'money' },
            {
              key: 'status', header: '状態', width: 85,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
          ]}
        />
      )}

      {editing && (
        <SubcontractModal
          subcontract={editing}
          lookups={lookups}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

function SubcontractModal({ subcontract, lookups, onClose, onChanged }) {
  const [s, setS] = useState(subcontract);
  const [receiving, setReceiving] = useState(false);
  const [canceling, setCanceling] = useState(false);

  const { data: products } = useAsync(() => api.get('/api/sales/products'), []);
  const { data: processes } = useAsync(() => api.get('/api/manufacturing/processes'), []);
  const { data: workcenters } = useAsync(() => api.get('/api/manufacturing/workcenters'), []);
  const act = useAction(async () => { await onChanged(); });

  const editable = s.isEditable !== false;
  const set = (k) => (v) => setS((x) => ({ ...x, [k]: v }));

  const setLine = (i, k, v) => setS((x) => ({
    ...x, lines: x.lines.map((l, j) => (i === j ? { ...l, [k]: v } : l)),
  }));

  const call = (path, body) => act.run(async () => {
    setS(await api.post(`/api/manufacturing/subcontracts/${s.subcontractId}/${path}`, body));
  });

  const materialCost = s.lines.reduce((sum, l) => sum + Number(l.supplyQty ?? 0) * Number(l.unitPrice ?? 0), 0);

  return (
    <>
      <Modal
        title={s.subcontractNo ? `外注加工 ${s.subcontractNo}` : '外注加工の登録'}
        onClose={onClose}
        width={960}
        footer={(
          <>
            <button type="button" className="btn" onClick={onClose}>閉じる</button>
            {editable && (
              <button
                type="button" className="btn primary" disabled={act.busy}
                onClick={() => act.run(async () => {
                  setS(s.subcontractId
                    ? await api.put(`/api/manufacturing/subcontracts/${s.subcontractId}`, s)
                    : await api.post('/api/manufacturing/subcontracts', s));
                })}
              >
                保存
              </button>
            )}
            {s.subcontractId > 0 && s.status === 'DRAFT' && (
              <button type="button" className="btn primary" disabled={act.busy} onClick={() => call('place')}>
                発注する
              </button>
            )}
            {s.canSupply && (
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => call('supply', { suppliedDate: today() })}
              >
                材料を支給
              </button>
            )}
            {s.canReceive && (
              <button type="button" className="btn primary" disabled={act.busy} onClick={() => setReceiving(true)}>
                受け入れる
              </button>
            )}
            {s.subcontractId > 0 && s.status !== 'CANCELED' && s.status !== 'RECEIVED' && (
              <button type="button" className="btn danger" disabled={act.busy} onClick={() => setCanceling(true)}>
                取消
              </button>
            )}
          </>
        )}
      >
        {s.status === 'RECEIVED' && (
          <NoteBox title="受入済み">
            {date(s.receivedDate)} に受入 {qty(s.receivedQty)} / 不良 {qty(s.defectQty)}
            （良品率 {percent(s.goodRate)}）。
          </NoteBox>
        )}

        <div className="formgrid" style={{ marginBottom: 12 }}>
          <Select
            label="委託先" value={s.partnerCode} onChange={set('partnerCode')} empty="選んでください"
            disabled={!editable}
            options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
          />
          <Select
            label="作業区" value={s.workcenterCode ?? ''} onChange={set('workcenterCode')} empty="指定しない"
            disabled={!editable}
            options={(workcenters ?? []).filter((w) => w.isSubcontract)
              .map((w) => ({ value: w.workcenterCode, label: w.workcenterName }))}
          />
          <Select
            label="加工する品目" value={s.productCode} onChange={set('productCode')} empty="選んでください"
            disabled={!editable} style={{ minWidth: 240 }}
            options={(products ?? []).map((p) => ({ value: p.productCode, label: p.displayName }))}
          />
          <Select
            label="委託する工程" value={s.processCode ?? ''} onChange={set('processCode')}
            empty="完成品として委託" disabled={!editable}
            options={(processes ?? []).map((p) => ({ value: p.processCode, label: p.processName }))}
          />
          <Select
            label="部門" value={s.deptCode} onChange={set('deptCode')} disabled={!editable}
            options={(lookups?.departments ?? [])
              .filter((d) => d.deptCode !== '*')
              .map((d) => ({ value: d.deptCode, label: d.deptName }))}
          />
          <TextInput
            label="委託数量" type="number" value={s.orderQty}
            onChange={(v) => set('orderQty')(Number(v) || 0)} disabled={!editable}
          />
          <DateInput label="委託日" value={s.orderDate} onChange={set('orderDate')} disabled={!editable} />
          <DateInput label="納期" value={s.dueDate ?? ''} onChange={set('dueDate')} disabled={!editable} />
          <Select label="支給区分" value={s.supplyType} onChange={set('supplyType')} options={SUPPLY_TYPES} disabled={!editable} />
          <TextInput
            label="加工賃 (税込)" type="number" value={s.processingFee}
            onChange={(v) => set('processingFee')(Number(v) || 0)} disabled={!editable}
          />
        </div>

        {s.supplyType !== 'NONE' && (
          <Card title="支給する材料">
            {editable && (
              <Toolbar>
                <button
                  type="button" className="btn"
                  onClick={() => setS((x) => ({
                    ...x,
                    lines: [...x.lines, { productCode: '', supplyQty: 1, unitPrice: 0, remarks: '' }],
                  }))}
                >
                  行を追加
                </button>
              </Toolbar>
            )}

            <div className="gridwrap" style={{ maxHeight: 240 }}>
              <table className="grid">
                <thead>
                  <tr>
                    <th style={{ width: 35 }}>行</th>
                    <th style={{ width: 280 }}>品目</th>
                    <th style={{ width: 100 }} className="num">支給数</th>
                    <th style={{ width: 110 }} className="num">単価</th>
                    <th style={{ width: 115 }} className="num">金額</th>
                    <th style={{ width: 100 }}>支給日</th>
                    <th>備考</th>
                    {editable && <th style={{ width: 40 }} />}
                  </tr>
                </thead>
                <tbody>
                  {s.lines.length === 0 ? (
                    <tr><td className="empty" colSpan={8}>支給する材料がありません。</td></tr>
                  ) : s.lines.map((l, i) => (
                    <tr key={i}>
                      <td className="center">{i + 1}</td>
                      <td>
                        <select className="cell" value={l.productCode} disabled={!editable || l.isSupplied}
                          onChange={(e) => setLine(i, 'productCode', e.target.value)}>
                          <option value="">選んでください</option>
                          {(products ?? []).map((p) => (
                            <option key={p.productCode} value={p.productCode}>{p.displayName}</option>
                          ))}
                        </select>
                      </td>
                      <td className="num">
                        <input className="cell num" type="number" value={l.supplyQty}
                          disabled={!editable || l.isSupplied}
                          onChange={(e) => setLine(i, 'supplyQty', Number(e.target.value) || 0)} />
                      </td>
                      <td className="num">
                        <input className="cell num" type="number" value={l.unitPrice}
                          disabled={!editable || l.isSupplied}
                          onChange={(e) => setLine(i, 'unitPrice', Number(e.target.value) || 0)} />
                      </td>
                      <td className="num">{money(Number(l.supplyQty ?? 0) * Number(l.unitPrice ?? 0))}</td>
                      <td>{date(l.suppliedDate)}</td>
                      <td>
                        <input className="cell" value={l.remarks ?? ''} disabled={!editable || l.isSupplied}
                          onChange={(e) => setLine(i, 'remarks', e.target.value)} />
                      </td>
                      {editable && (
                        <td className="center">
                          <button
                            type="button" className="btn small" disabled={l.isSupplied}
                            onClick={() => setS((x) => ({ ...x, lines: x.lines.filter((_, j) => j !== i) }))}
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
        )}

        <StatRow style={{ marginTop: 10 }}>
          <Stat label="加工賃" value={s.processingFee} />
          <Stat label="支給材料の価額" value={materialCost} />
          <Stat label="受入原価 (合計)" value={s.processingFee + materialCost} />
          <Stat
            label="受入単価 (見込み)"
            value={s.orderQty > 0 ? Math.round((s.processingFee + materialCost) / s.orderQty) : 0}
          />
        </StatRow>

        <TextInput label="備考" value={s.remarks ?? ''} onChange={set('remarks')} disabled={!editable} />
        <ErrorText>{act.error}</ErrorText>
      </Modal>

      {receiving && (
        <ReceiveModal
          subcontract={s}
          materialCost={materialCost}
          onClose={() => setReceiving(false)}
          onDone={(updated) => { setReceiving(false); setS(updated); onChanged(); }}
        />
      )}

      {canceling && (
        <ReasonModal
          title="外注加工の取消"
          message="取消の理由を入力してください。"
          confirmLabel="取り消す"
          onClose={() => setCanceling(false)}
          onConfirm={(reason) => { setCanceling(false); call('cancel', { reason }); }}
        />
      )}
    </>
  );
}

function ReceiveModal({ subcontract, materialCost, onClose, onDone }) {
  const [goodQty, setGoodQty] = useState(subcontract.remainingQty);
  const [defectQty, setDefectQty] = useState(0);
  const [receivedDate, setReceivedDate] = useState(today());
  const [note, setNote] = useState('');
  const act = useAction();

  const unitCost = goodQty > 0
    ? Math.round((subcontract.processingFee + materialCost) / goodQty) : 0;

  return (
    <Modal
      title={`受入 : ${subcontract.subcontractNo}`}
      onClose={onClose}
      width={620}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(async () => {
              const updated = await api.post(
                `/api/manufacturing/subcontracts/${subcontract.subcontractId}/receive`,
                { receivedDate, goodQty, defectQty, note });
              onDone(updated);
            })}
          >
            受け入れる
          </button>
        </>
      )}
    >
      <NoteBox title="受入の原価">
        (支給した材料 {money(materialCost)} 円 + 加工賃 {money(subcontract.processingFee)} 円) ÷ 良品数
        を単価として在庫に受け入れます。
        {subcontract.processCode ? '工程を委託したため半製品' : '完成品を委託したため製品'}として入庫します。
      </NoteBox>

      <div className="formgrid">
        <TextInput label="委託数量" value={qty(subcontract.orderQty)} readOnly />
        <TextInput
          label="良品数" type="number" value={goodQty}
          onChange={(v) => setGoodQty(Number(v) || 0)}
        />
        <TextInput
          label="不良数" type="number" value={defectQty}
          onChange={(v) => setDefectQty(Number(v) || 0)}
        />
        <DateInput label="受入日" value={receivedDate} onChange={setReceivedDate} />
        <TextInput label="メモ" value={note} onChange={setNote} />
        <TextInput label="受入単価 (見込み)" value={money(unitCost)} readOnly />
      </div>

      {goodQty + defectQty > subcontract.orderQty && (
        <WarnBox title="数量が合いません">
          良品数と不良数の合計が委託数量 {qty(subcontract.orderQty)} を超えています。
        </WarnBox>
      )}

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}
