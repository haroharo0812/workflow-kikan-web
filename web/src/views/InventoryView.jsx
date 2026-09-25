/**
 * 在庫管理。
 *
 * 商品 × 在庫状態 (材料 / 仕掛 / 半製品 / 製品) ごとに数量と金額を持ち、
 * 単価は移動平均で求める。入出庫はすべて履歴に残す。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money, qty, today } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead,
  Select, Stat, StatRow, Tabs, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

const STATES = [
  { value: 'MATERIAL', label: '材料' },
  { value: 'WIP', label: '仕掛品' },
  { value: 'SEMI', label: '半製品' },
  { value: 'FINISHED', label: '製品' },
];

export default function InventoryView() {
  const [tab, setTab] = useState('stock');

  return (
    <>
      <PageHead
        title="在庫管理"
        description="商品ごと・状態ごとの在庫を見ます。単価は移動平均です。"
      />

      <Tabs
        active={tab} onChange={setTab}
        tabs={[{ key: 'stock', label: '在庫' }, { key: 'move', label: '入出庫の履歴' }]}
      />

      {tab === 'stock' ? <StockTab /> : <MoveTab />}
    </>
  );
}

function StockTab() {
  const { user } = useSession();
  const canEdit = user.isAccountingStaff || user.roleCode === 'MANAGER';

  const [filter, setFilter] = useState({ stockState: '', keyword: '' });
  const [action, setAction] = useState(null);

  const list = useAsync(() => api.get('/api/manufacturing/inventory' + qs(filter)), [filter]);
  const rows = list.data?.stock ?? [];
  const summary = list.data?.summary ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  return (
    <>
      <StatRow>
        {summary.map((s) => (
          <Stat key={s.stockState} label={s.stockStateName} value={s.amount} />
        ))}
        <Stat label="評価額の合計" value={summary.reduce((s, x) => s + x.amount, 0)} />
      </StatRow>

      <Toolbar note="棚卸調整は、帳簿数量と実地数量の差だけを入出庫として記録します。">
        <Select label="状態" value={filter.stockState} onChange={set('stockState')} empty="すべて" options={STATES} />
        <TextInput label="キーワード" value={filter.keyword} onChange={set('keyword')} />
        {canEdit && (
          <>
            <button type="button" className="btn" onClick={() => setAction({ kind: 'receive' })}>入庫</button>
            <button type="button" className="btn" onClick={() => setAction({ kind: 'issue' })}>出庫</button>
            <button type="button" className="btn" onClick={() => setAction({ kind: 'adjust' })}>棚卸調整</button>
          </>
        )}
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('在庫', rows, [
            { header: '商品コード', key: 'productCode' },
            { header: '商品名', key: 'productName' },
            { header: '状態', key: 'stockStateName' },
            { header: '数量', key: 'quantity' },
            { header: '単価', key: 'unitCost' },
            { header: '金額', key: 'amount' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => `${r.productCode}-${r.stockState}`}
          maxHeight="60vh"
          empty="在庫がありません。"
          columns={[
            { key: 'productCode', header: 'コード', width: 100 },
            { key: 'productName', header: '商品名' },
            { key: 'stockStateName', header: '状態', width: 90 },
            {
              key: 'quantity', header: '数量', width: 110, align: 'num',
              render: (r) => (
                <span className={r.quantity < 0 ? 'minus' : ''}>{qty(r.quantity)}{r.unitName ?? ''}</span>
              ),
            },
            { key: 'unitCost', header: '単価 (移動平均)', width: 130, align: 'num', format: 'money' },
            { key: 'amount', header: '金額', width: 130, align: 'num', format: 'money' },
            { key: 'updatedAt', header: '最終更新', width: 145, format: 'datetime' },
          ]}
        />
      )}

      {action && (
        <MoveModal
          kind={action.kind}
          onClose={() => setAction(null)}
          onDone={async () => { setAction(null); await list.reload(); }}
        />
      )}
    </>
  );
}

function MoveModal({ kind, onClose, onDone }) {
  const [form, setForm] = useState({
    productCode: '', stockState: 'MATERIAL', quantity: 0, unitCost: 0,
    actualQuantity: 0, moveDate: today(), description: '', reason: '',
  });

  const { data: products } = useAsync(() => api.get('/api/sales/products'), []);
  const current = useAsync(
    () => (form.productCode
      ? api.get('/api/manufacturing/inventory'
        + qs({ productCode: form.productCode, stockState: form.stockState }))
      : Promise.resolve(null)),
    [form.productCode, form.stockState]);

  const act = useAction();
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const stock = current.data?.stock?.[0];
  const title = { receive: '入庫', issue: '出庫', adjust: '棚卸調整' }[kind];

  const submit = () => act.run(async () => {
    await api.post(`/api/manufacturing/inventory/${kind}`, form);
    await onDone();
  });

  return (
    <Modal
      title={`在庫の${title}`}
      onClose={onClose}
      width={620}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy || !form.productCode}
            onClick={submit}
          >
            {title}する
          </button>
        </>
      )}
    >
      {kind === 'adjust' && (
        <NoteBox title="棚卸調整">
          実地で数えた数量を入れてください。帳簿との差だけを入出庫として記録します。
        </NoteBox>
      )}

      <div className="formgrid">
        <Select
          label="商品" value={form.productCode} onChange={set('productCode')} empty="選んでください"
          style={{ minWidth: 280 }}
          options={(products ?? []).map((p) => ({ value: p.productCode, label: p.displayName }))}
        />
        <Select label="状態" value={form.stockState} onChange={set('stockState')} options={STATES} />
        <DateInput label="日付" value={form.moveDate} onChange={set('moveDate')} />

        {kind === 'adjust' ? (
          <>
            <TextInput
              label="実地数量" type="number" value={form.actualQuantity}
              onChange={(v) => set('actualQuantity')(Number(v) || 0)}
            />
            <TextInput label="理由" value={form.reason} onChange={set('reason')} />
          </>
        ) : (
          <>
            <TextInput
              label="数量" type="number" value={form.quantity}
              onChange={(v) => set('quantity')(Number(v) || 0)}
            />
            {kind === 'receive' && (
              <TextInput
                label="単価" type="number" value={form.unitCost}
                onChange={(v) => set('unitCost')(Number(v) || 0)}
              />
            )}
            <TextInput label="摘要" value={form.description} onChange={set('description')} />
          </>
        )}
      </div>

      {stock && (
        <Card title="現在の在庫">
          <dl className="kv">
            <dt>数量</dt><dd className="num">{qty(stock.quantity)}{stock.unitName ?? ''}</dd>
            <dt>単価 (移動平均)</dt><dd className="num">{money(stock.unitCost)} 円</dd>
            <dt>金額</dt><dd className="num">{money(stock.amount)} 円</dd>
          </dl>
          {kind === 'issue' && form.quantity > stock.quantity && (
            <WarnBox title="在庫が足りません">
              在庫 {qty(stock.quantity)} に対して出庫 {qty(form.quantity)} です。このままでは出庫できません。
            </WarnBox>
          )}
        </Card>
      )}

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

function MoveTab() {
  const [filter, setFilter] = useState({
    from: `${today().slice(0, 7)}-01`, to: today(), productCode: '', stockState: '',
  });

  const { data: products } = useAsync(() => api.get('/api/sales/products'), []);
  const list = useAsync(() => api.get('/api/manufacturing/inventory/moves' + qs(filter)), [filter]);

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  return (
    <>
      <StatRow>
        <Stat label="件数" value={rows.length} format="qty" unit="件" />
        <Stat
          label="入庫金額"
          value={rows.filter((r) => r.moveType === 'IN').reduce((s, r) => s + r.amount, 0)}
        />
        <Stat
          label="出庫金額"
          value={-rows.filter((r) => r.moveType === 'OUT').reduce((s, r) => s + r.amount, 0)}
        />
      </StatRow>

      <Toolbar>
        <DateInput label="日付 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="日付 (まで)" value={filter.to} onChange={set('to')} />
        <Select
          label="商品" value={filter.productCode} onChange={set('productCode')} empty="すべて"
          style={{ minWidth: 220 }}
          options={(products ?? []).map((p) => ({ value: p.productCode, label: p.displayName }))}
        />
        <Select label="状態" value={filter.stockState} onChange={set('stockState')} empty="すべて" options={STATES} />
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('入出庫履歴', rows, [
            { header: '日付', key: 'moveDate' },
            { header: '商品コード', key: 'productCode' },
            { header: '商品名', key: 'productName' },
            { header: '状態', key: 'stockStateName' },
            { header: '区分', key: 'moveTypeName' },
            { header: '数量', key: 'quantity' },
            { header: '単価', key: 'unitCost' },
            { header: '金額', key: 'amount' },
            { header: '残数', key: 'balanceQty' },
            { header: '摘要', key: 'description' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.moveId}
          maxHeight="58vh"
          empty="この期間の入出庫がありません。"
          columns={[
            { key: 'moveDate', header: '日付', width: 100, format: 'date' },
            { key: 'productCode', header: 'コード', width: 100 },
            { key: 'productName', header: '商品名', width: 200 },
            { key: 'stockStateName', header: '状態', width: 85 },
            { key: 'moveTypeName', header: '区分', width: 85 },
            {
              key: 'quantity', header: '数量', width: 100, align: 'num',
              render: (r) => <span className={r.quantity < 0 ? 'minus' : ''}>{qty(r.quantity)}</span>,
            },
            { key: 'unitCost', header: '単価', width: 105, align: 'num', format: 'money' },
            { key: 'amount', header: '金額', width: 110, align: 'num', format: 'money' },
            { key: 'balanceQty', header: '残数', width: 100, align: 'num', format: 'qty' },
            { key: 'description', header: '摘要' },
            { key: 'createdByName', header: '登録者', width: 100 },
          ]}
        />
      )}
    </>
  );
}
