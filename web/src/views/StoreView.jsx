/**
 * 店舗・店舗在庫。
 *
 * 作ったものを自分の店で売る形 (製造小売) のうち、
 * 店をどこに持っていて、どの店に何がいくつあるかを扱う。
 *
 * 本部 (倉庫) の在庫は「在庫管理」が持っている。
 * ここから出荷すると、本部の在庫が減って店舗の在庫が増える。
 * 片方だけ動くことが無いよう、出荷は 1 つの処理としてまとめてある。
 */

import { useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import { downloadCsv } from '../lib/csv.js';
import { moveFields, sellThroughText } from '../lib/spa-view.js';
import {
  Card, CheckBox, DataGrid, DateInput, ErrorText, Field, Loading, Modal, NumberInput,
  PageHead, Select, Stat, StatRow, TextInput, Toolbar,
} from '../components/ui.jsx';

const STORE_TYPES = [
  { value: 'DIRECT', label: '直営' },
  { value: 'FC', label: 'フランチャイズ' },
  { value: 'EC', label: 'ネット' },
  { value: 'OUTLET', label: 'アウトレット' },
];

const MOVE_TYPES = [
  { value: 'SHIP', label: '本部から出荷' },
  { value: 'TRANSFER', label: '店舗間の移動' },
  { value: 'RETURN', label: '本部へ返品' },
  { value: 'ADJUST', label: '棚卸調整' },
];

const today = () => new Date().toISOString().slice(0, 10);

function blankStore() {
  return {
    storeCode: '', storeName: '', storeKana: '', storeType: 'DIRECT', deptCode: '',
    areaName: '', floorSpace: '', openDate: '', closeDate: '', remarks: '',
    displayOrder: 0, isActive: true,
  };
}

export default function StoreView() {
  const [store, setStore] = useState('');
  const [keyword, setKeyword] = useState('');
  const [hideZero, setHideZero] = useState(false);
  const [tick, setTick] = useState(0);

  const [editing, setEditing] = useState(null);     // 店舗の登録・修正
  const [moving, setMoving] = useState(null);       // 在庫を動かす

  const reload = () => setTick((v) => v + 1);
  const { busy, error, run } = useAction(reload);

  const stores = useAsync(() => api.get('/api/spa/stores?all=1'), [tick]);
  const stock = useAsync(() => api.get('/api/spa/stock'), [tick]);
  const settings = useAsync(() => api.get('/api/spa/settings'), []);
  const departments = useAsync(() => api.get('/api/master/departments'), []);
  const products = useAsync(() => api.get('/api/sales/products'), []);

  const moves = useAsync(() => {
    const to = today();
    const from = new Date(Date.now() - 92 * 86400000).toISOString().slice(0, 10);
    const q = new URLSearchParams({ from, to, max: '300' });
    if (store) q.set('store', store);
    return api.get(`/api/spa/moves?${q}`);
  }, [tick, store]);

  const warnPercent = settings.data?.warnPercent ?? 60;
  const storeRows = stores.data ?? [];
  const stockRows = stock.data ?? [];

  const filteredStock = useMemo(() => {
    const text = keyword.trim().toLowerCase();
    return stockRows.filter((k) => (
      (!store || k.storeCode === store)
      && (text === ''
        || k.productCode.toLowerCase().includes(text)
        || (k.productName ?? '').toLowerCase().includes(text))
      && (!hideZero || k.quantity !== 0)));
  }, [stockRows, store, keyword, hideZero]);

  const storeSummary = useMemo(() => storeRows.map((s) => {
    const mine = stockRows.filter((k) => k.storeCode === s.storeCode);
    return {
      ...s,
      itemCount: mine.filter((k) => k.quantity !== 0).length,
      stockAmount: mine.reduce((sum, k) => sum + k.amount, 0),
      stateText: !s.isActive ? '無効' : (s.closeDate && s.closeDate < today()) ? '閉店' : '営業中',
    };
  }), [storeRows, stockRows]);

  if (stores.loading && !stores.data) return <Loading />;
  if (stores.error) return <ErrorText>{stores.error}</ErrorText>;

  const saveStore = (value, isNew) => run(async () => {
    if (isNew) await api.post('/api/spa/stores', { ...value, isNew: true });
    else await api.put(`/api/spa/stores/${encodeURIComponent(value.storeCode)}`, value);
    setEditing(null);
  });

  const deleteStore = (code) => run(async () => {
    await api.del(`/api/spa/stores/${encodeURIComponent(code)}`);
    setEditing(null);
  }, { confirmMessage: 'この店舗を削除しますか。' });

  const doMove = (value) => run(async () => {
    const body = {
      storeCode: value.fromStore || value.toStore,
      fromStoreCode: value.fromStore,
      toStoreCode: value.toStore,
      productCode: value.productCode,
      quantity: Number(value.quantity),
      actualQuantity: Number(value.quantity),
      moveDate: value.moveDate,
      description: value.description || null,
      reason: value.description || '棚卸',
    };

    const path = {
      SHIP: '/api/spa/ship', TRANSFER: '/api/spa/transfer',
      RETURN: '/api/spa/return', ADJUST: '/api/spa/adjust',
    }[value.moveType];

    if (value.moveType === 'SHIP') body.storeCode = value.toStore;

    await api.post(path, body);
    setMoving(null);
  });

  const exportCsv = () => downloadCsv('店舗在庫', filteredStock, [
    { header: '店舗', key: 'storeName' },
    { header: '商品コード', key: 'productCode' },
    { header: '商品名', key: 'productName' },
    { header: '在庫', key: 'quantity' },
    { header: '単価', key: 'unitCost' },
    { header: '在庫金額', key: 'amount' },
    { header: '投入数', key: 'receivedQty' },
    { header: '販売数', key: 'soldQty' },
    { header: '消化率', value: (k) => sellThroughText(k) },
    { header: '売上', key: 'salesAmount' },
    { header: '粗利', key: 'grossProfit' },
  ]);

  return (
    <>
      <PageHead
        title="店舗・店舗在庫"
        description={'店舗を登録し、本部から店舗への出荷・店舗間の移動と、店舗ごとの在庫を見ます。'
          + '出荷すると本部の在庫が減り、その単価のまま店舗の在庫になります。'}
      />

      <StatRow>
        <Stat label="店舗" value={storeRows.filter((s) => s.isActive).length} format="qty" unit="店" />
        <Stat label="在庫金額" value={stockRows.reduce((s, k) => s + k.amount, 0)} />
        <Stat label="品目" value={stockRows.filter((k) => k.quantity !== 0).length} format="qty" unit="件" />
        <Stat
          label="売れ残り (消化率が低い)"
          value={stockRows.filter((k) => k.receivedQty > 0 && k.sellThroughRate < warnPercent).length}
          format="qty" unit="件"
        />
      </StatRow>

      <Toolbar note={`消化率 = 販売数 ÷ 投入数。${warnPercent}% を下回る行は色を変えています。`}>
        <Select
          label="店舗" value={store} onChange={setStore} empty="すべて"
          options={storeRows.map((s) => ({ value: s.storeCode, label: `${s.storeCode} ${s.storeName}` }))}
        />
        <TextInput label="商品" value={keyword} onChange={setKeyword} placeholder="商品コード・商品名" />
        <CheckBox label="在庫 0 は隠す" checked={hideZero} onChange={setHideZero} />
        <button type="button" className="btn primary" onClick={() => setEditing({ value: blankStore(), isNew: true })}>
          店舗を登録
        </button>
        {MOVE_TYPES.map((t) => (
          <button
            key={t.value} type="button"
            className={t.value === 'SHIP' ? 'btn primary' : 'btn'}
            disabled={storeRows.length === 0}
            onClick={() => setMoving({
              moveType: t.value, fromStore: store || storeRows[0]?.storeCode || '',
              toStore: store || storeRows[0]?.storeCode || '',
              productCode: products.data?.[0]?.productCode ?? '',
              quantity: 1, moveDate: today(), description: '',
            })}
          >
            {t.label}
          </button>
        ))}
        <button type="button" className="btn" onClick={exportCsv}>CSV 出力</button>
        <button type="button" className="btn" onClick={reload}>最新にする</button>
      </Toolbar>

      <ErrorText>{error}</ErrorText>

      <Card title="店舗 (行を押すと、その店の在庫だけになります)">
        <DataGrid
          rows={storeSummary}
          rowKey={(s) => s.storeCode}
          selectedKey={store}
          onSelect={(s) => setStore(store === s.storeCode ? '' : s.storeCode)}
          onActivate={(s) => setEditing({ value: { ...s }, isNew: false })}
          maxHeight="26vh"
          empty="店舗がまだありません。[店舗を登録] から始めてください。"
          columns={[
            { key: 'storeCode', header: 'コード', width: 80 },
            { key: 'storeName', header: '店舗名', width: 180 },
            { key: 'storeTypeName', header: '種類', width: 110 },
            { key: 'areaName', header: 'エリア', width: 100 },
            { key: 'deptName', header: '部門', width: 120 },
            { key: 'floorSpace', header: '売場面積', width: 90, align: 'num', format: 'qty' },
            { key: 'itemCount', header: '品目', width: 70, align: 'num', format: 'qty' },
            { key: 'stockAmount', header: '在庫金額', width: 120, align: 'num', format: 'money' },
            { key: 'openDate', header: '開店', width: 100, format: 'date' },
            { key: 'closeDate', header: '閉店', width: 100, format: 'date' },
            { key: 'stateText', header: '状態', width: 80 },
          ]}
        />
        <p className="sub" style={{ marginTop: 6 }}>行をダブルクリックすると、その店舗を修正できます。</p>
      </Card>

      <Card title={`店舗ごとの在庫 (${filteredStock.length} 件)`}>
        <DataGrid
          rows={filteredStock}
          rowKey={(k) => `${k.storeCode}|${k.productCode}`}
          maxHeight="38vh"
          empty="この条件に当てはまる在庫がありません。"
          columns={[
            { key: 'storeName', header: '店舗', width: 140 },
            { key: 'productCode', header: '商品コード', width: 110 },
            { key: 'productName', header: '商品名', width: 210 },
            { key: 'categoryName', header: '分類', width: 110 },
            { key: 'quantity', header: '在庫', width: 90, align: 'num', format: 'qty' },
            { key: 'unitCost', header: '単価', width: 100, align: 'num', format: 'qty' },
            { key: 'amount', header: '在庫金額', width: 120, align: 'num', format: 'money' },
            { key: 'receivedQty', header: '投入数', width: 90, align: 'num', format: 'qty' },
            { key: 'soldQty', header: '販売数', width: 90, align: 'num', format: 'qty' },
            {
              key: 'sellThroughRate',
              header: '消化率',
              width: 80,
              align: 'num',
              render: (k) => (
                <span className={k.receivedQty > 0 && k.sellThroughRate < warnPercent ? 'minus' : ''}>
                  {sellThroughText(k)}
                </span>
              ),
            },
            { key: 'salesAmount', header: '売上', width: 120, align: 'num', format: 'money' },
            { key: 'grossProfit', header: '粗利', width: 120, align: 'num', format: 'money' },
            { key: 'lastSoldAt', header: '最終販売', width: 100, format: 'date' },
          ]}
        />
      </Card>

      <Card title="直近 3 か月の動き">
        <DataGrid
          rows={moves.data ?? []}
          rowKey={(m) => m.moveId}
          maxHeight="30vh"
          empty="動きがありません。"
          columns={[
            { key: 'moveDate', header: '日付', width: 100, format: 'date' },
            { key: 'moveTypeName', header: '種類', width: 100 },
            {
              key: 'fromStoreName',
              header: '移動元',
              width: 130,
              render: (m) => m.fromStoreName ?? (m.moveType === 'SHIP' ? '本部' : ''),
            },
            {
              key: 'toStoreName',
              header: '移動先',
              width: 130,
              render: (m) => m.toStoreName ?? (m.moveType === 'RETURN' ? '本部' : ''),
            },
            { key: 'productName', header: '商品', width: 210 },
            { key: 'quantity', header: '数量', width: 90, align: 'num', format: 'qty' },
            { key: 'unitCost', header: '単価', width: 100, align: 'num', format: 'qty' },
            { key: 'amount', header: '原価', width: 110, align: 'num', format: 'money' },
            { key: 'saleAmount', header: '売上', width: 110, align: 'num', format: 'money' },
            { key: 'description', header: '内容', width: 230 },
            { key: 'createdByName', header: '登録者', width: 100 },
          ]}
        />
      </Card>

      {editing && (
        <StoreEditModal
          value={editing.value}
          isNew={editing.isNew}
          busy={busy}
          departments={departments.data ?? []}
          onSave={(v) => saveStore(v, editing.isNew)}
          onDelete={() => deleteStore(editing.value.storeCode)}
          onClose={() => setEditing(null)}
        />
      )}

      {moving && (
        <StoreMoveModal
          value={moving}
          busy={busy}
          stores={storeRows.filter((s) => s.isActive)}
          products={products.data ?? []}
          stock={stockRows}
          onChange={setMoving}
          onRun={() => doMove(moving)}
          onClose={() => setMoving(null)}
        />
      )}
    </>
  );
}

/**
 * 店舗の登録と修正。
 * 閉店した店舗は削除せず、閉店日を入れて残す。
 * 消してしまうと、その店で売った過去の売上がどこのものか分からなくなる。
 */
function StoreEditModal({ value, isNew, busy, departments, onSave, onDelete, onClose }) {
  const [form, setForm] = useState(value);
  const set = (key) => (v) => setForm((f) => ({ ...f, [key]: v }));

  return (
    <Modal
      title={isNew ? '店舗の登録' : `店舗の修正 - ${form.storeName}`}
      width={720}
      onClose={onClose}
      footer={(
        <>
          {!isNew && (
            <button type="button" className="btn danger" disabled={busy} onClick={onDelete}>削除</button>
          )}
          <span className="spacer" />
          <button type="button" className="btn primary" disabled={busy} onClick={() => onSave(form)}>保存</button>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
        </>
      )}
    >
      <div className="form-grid">
        <TextInput
          label="店舗コード" value={form.storeCode} onChange={set('storeCode')}
          disabled={!isNew} maxLength={20}
        />
        <Select label="種類" value={form.storeType} onChange={set('storeType')} options={STORE_TYPES} />
        <TextInput label="店舗名" value={form.storeName} onChange={set('storeName')} maxLength={80} />
        <TextInput label="店舗名カナ" value={form.storeKana ?? ''} onChange={set('storeKana')} maxLength={80} />
        <Select
          label="部門" value={form.deptCode ?? ''} onChange={set('deptCode')} empty="(指定しない)"
          options={departments.map((d) => ({ value: d.deptCode, label: `${d.deptCode} ${d.deptName}` }))}
        />
        <TextInput label="エリア" value={form.areaName ?? ''} onChange={set('areaName')} maxLength={40} />
        <NumberInput label="売場面積 (㎡)" value={form.floorSpace ?? ''} onChange={set('floorSpace')} />
        <NumberInput label="表示順" value={form.displayOrder ?? 0} onChange={set('displayOrder')} />
        <DateInput label="開店日" value={form.openDate ?? ''} onChange={set('openDate')} />
        <DateInput label="閉店日" value={form.closeDate ?? ''} onChange={set('closeDate')} />
        <TextInput label="備考" value={form.remarks ?? ''} onChange={set('remarks')} maxLength={400} />
        <CheckBox label="使う" checked={form.isActive !== false} onChange={set('isActive')} />
      </div>
      <p className="sub">
        閉店した店舗は削除せず、閉店日を入れて残してください。
        消すと、その店で売った過去の売上がどこのものか分からなくなります。
      </p>
    </Modal>
  );
}

/**
 * 店舗在庫を動かす。
 * 動かす種類によって要る項目が違うので、選んだ種類に合わせて出し入れする。
 */
function StoreMoveModal({ value, busy, stores, products, stock, onChange, onRun, onClose }) {
  const fields = moveFields(value.moveType);
  const set = (key) => (v) => onChange({ ...value, [key]: v });

  const storeOptions = stores.map((s) => ({ value: s.storeCode, label: `${s.storeCode} ${s.storeName}` }));
  const productOptions = products.map((p) => ({ value: p.productCode, label: `${p.productCode} ${p.productName}` }));

  const current = stock.find((k) => k.storeCode === value.fromStore && k.productCode === value.productCode);

  return (
    <Modal
      title={`店舗在庫を動かす - ${MOVE_TYPES.find((t) => t.value === value.moveType)?.label ?? ''}`}
      width={680}
      onClose={onClose}
      footer={(
        <>
          <span className="spacer" />
          <button type="button" className="btn primary" disabled={busy} onClick={onRun}>実行</button>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
        </>
      )}
    >
      <div className="form-grid">
        <Select label="動かす種類" value={value.moveType} onChange={set('moveType')} options={MOVE_TYPES} />
        <DateInput label="日付" value={value.moveDate} onChange={set('moveDate')} />
        {fields.from && (
          <Select label={fields.fromLabel} value={value.fromStore} onChange={set('fromStore')} options={storeOptions} />
        )}
        {fields.to && (
          <Select label={fields.toLabel} value={value.toStore} onChange={set('toStore')} options={storeOptions} />
        )}
        <Select label="商品" value={value.productCode} onChange={set('productCode')} options={productOptions} />
        <NumberInput label={fields.qtyLabel} value={value.quantity} onChange={set('quantity')} />
        <TextInput label="内容・理由" value={value.description} onChange={set('description')} maxLength={200} />
      </div>

      {fields.from && (
        <p className="sub">
          {current
            ? `この店の在庫 : ${current.quantity.toLocaleString('ja-JP')} (単価 ${current.unitCost.toLocaleString('ja-JP')})`
            : 'この店の在庫 : 0'}
        </p>
      )}
      {value.moveType === 'ADJUST' && (
        <p className="sub">棚卸は増減ではなく、数えた結果を入れてください。差はシステムが出します。</p>
      )}
    </Modal>
  );
}
