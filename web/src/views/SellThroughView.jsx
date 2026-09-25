/**
 * 店舗売上・消化率。
 *
 * 店頭で売れたぶんを登録し、店舗別・商品別の売上と粗利、
 * そして消化率 (店に入れた数のうち、いくつ売れたか) を見る。
 *
 * 消化率が低い商品は、作りすぎているか、置く店を間違えている。
 * どちらも次の販売計画・生産計画で直せる。
 * 売上と粗利だけ見ていると、在庫として残っているぶんが見えない。
 *
 * 製造ロットの原価を商品原価へ引き継ぐ操作もここに置いてある。
 * 原価が古いままだと、この画面の粗利そのものが間違った数字になるため。
 */

import { useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import { downloadCsv } from '../lib/csv.js';
import { judgeText, marginText, sellThroughText } from '../lib/spa-view.js';
import { MetricChart } from '../components/MetricChart.jsx';
import {
  Card, DataGrid, DateInput, ErrorText, Loading, Modal, NumberInput,
  PageHead, Select, Stat, StatRow, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

const COST_METHODS = [
  { value: 'LATEST', label: '直近ロット' },
  { value: 'AVERAGE', label: '加重平均' },
];

const today = () => new Date().toISOString().slice(0, 10);

function thisMonth() {
  const now = new Date();
  return {
    from: new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1)).toISOString().slice(0, 10),
    to: new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 0)).toISOString().slice(0, 10),
  };
}

export default function SellThroughView() {
  const period = thisMonth();
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  const [store, setStore] = useState('');
  const [tick, setTick] = useState(0);

  const [selling, setSelling] = useState(null);
  const [costOpen, setCostOpen] = useState(false);

  const reload = () => setTick((v) => v + 1);
  const { busy, error, run } = useAction(reload);

  const stores = useAsync(() => api.get('/api/spa/stores'), []);
  const products = useAsync(() => api.get('/api/sales/products'), []);
  const stock = useAsync(() => api.get('/api/spa/stock'), [tick]);

  const result = useAsync(() => {
    const q = new URLSearchParams({ from, to });
    if (store) q.set('store', store);
    return api.get(`/api/spa/sell-through?${q}`);
  }, [from, to, store, tick]);

  const data = result.data;
  const warnPercent = data?.warnPercent ?? 60;

  const chart = useMemo(() => {
    const low = (data?.byProduct ?? [])
      .filter((r) => r.receivedQty > 0)
      .sort((a, b) => a.sellThroughRate - b.sellThroughRate)
      .slice(0, 10);

    if (low.length === 0) return null;
    return {
      labels: low.map((r) => r.label),
      series: [{ name: '消化率 (%)', values: low.map((r) => r.sellThroughRate) }],
    };
  }, [data]);

  if (result.loading && !data) return <Loading />;
  if (result.error) return <ErrorText>{result.error}</ErrorText>;

  const registerSale = (value) => run(async () => {
    await api.post('/api/spa/sales', {
      storeCode: value.storeCode,
      productCode: value.productCode,
      quantity: Number(value.quantity),
      salePrice: Number(value.salePrice),
      moveDate: value.moveDate,
      description: value.description || null,
    });
    setSelling(null);
  });

  const exportCsv = () => downloadCsv('店舗売上_商品別', data?.byProduct ?? [], [
    { header: '商品', key: 'label' },
    { header: '分類', key: 'subLabel' },
    { header: '投入数', key: 'receivedQty' },
    { header: '販売数', key: 'soldQty' },
    { header: '残り', key: 'remainQty' },
    { header: '消化率', value: (r) => sellThroughText(r) },
    { header: '売上', key: 'salesAmount' },
    { header: '原価', key: 'costAmount' },
    { header: '粗利', key: 'grossProfit' },
    { header: '粗利率', value: (r) => marginText(r) },
    { header: '在庫金額', key: 'stockAmount' },
    { header: '見かた', value: (r) => judgeText(r, warnPercent) },
  ]);

  const openSale = () => {
    const first = (stores.data ?? [])[0];
    const product = (products.data ?? [])[0];
    setSelling({
      storeCode: store || first?.storeCode || '',
      productCode: product?.productCode ?? '',
      quantity: 1,
      salePrice: product?.standardPrice ?? 0,
      moveDate: today(),
      description: '',
    });
  };

  const columns = (labelHeader, subHeader) => [
    { key: 'label', header: labelHeader, width: 220 },
    { key: 'subLabel', header: subHeader, width: 120 },
    { key: 'receivedQty', header: '投入数 (累計)', width: 110, align: 'num', format: 'qty' },
    { key: 'soldQty', header: '販売数 (累計)', width: 110, align: 'num', format: 'qty' },
    { key: 'remainQty', header: '残り', width: 90, align: 'num', format: 'qty' },
    {
      key: 'sellThroughRate',
      header: '消化率',
      width: 80,
      align: 'num',
      render: (r) => <span className={r.isWarning ? 'minus' : ''}>{sellThroughText(r)}</span>,
    },
    { key: 'salesAmount', header: '売上', width: 120, align: 'num', format: 'money' },
    { key: 'costAmount', header: '原価', width: 120, align: 'num', format: 'money' },
    { key: 'grossProfit', header: '粗利', width: 120, align: 'num', format: 'money' },
    { key: 'grossMarginRate', header: '粗利率', width: 80, align: 'num', render: (r) => marginText(r) },
    { key: 'stockAmount', header: '在庫金額', width: 120, align: 'num', format: 'money' },
  ];

  return (
    <>
      <PageHead
        title="店舗売上・消化率"
        description={'店頭売上を登録し、店舗別・商品別の売上と粗利、'
          + '消化率 (店に入れた数のうち売れた割合) を見ます。'
          + '売上・粗利は期間のぶん、投入数・販売数・消化率は期末までの累計です。'}
      />

      <StatRow>
        <Stat label="売上" value={data?.totalSales ?? 0} />
        <Stat label="粗利" value={data?.totalProfit ?? 0} />
        <Stat label="粗利率" value={data?.totalMarginRate ?? 0} format="percent" />
        <Stat label="消化率" value={data?.totalSellThrough ?? 0} format="percent" />
        <Stat label="店舗の在庫" value={data?.totalStock ?? 0} />
      </StatRow>

      <Toolbar note={`消化率が ${warnPercent}% を下回る行は色を変えています。`}>
        <DateInput label="期間" value={from} onChange={setFrom} />
        <DateInput label="〜" value={to} onChange={setTo} />
        <Select
          label="店舗" value={store} onChange={setStore} empty="すべて"
          options={(stores.data ?? []).map((s) => ({ value: s.storeCode, label: `${s.storeCode} ${s.storeName}` }))}
        />
        <button
          type="button" className="btn primary"
          disabled={(stores.data ?? []).length === 0}
          onClick={openSale}
        >
          店頭売上を登録
        </button>
        <button type="button" className="btn" onClick={() => setCostOpen(true)}>製造原価を反映</button>
        <button type="button" className="btn" onClick={exportCsv}>CSV 出力</button>
        <button type="button" className="btn" onClick={reload}>最新にする</button>
      </Toolbar>

      <ErrorText>{error}</ErrorText>

      {(data?.slowProducts ?? []).length > 0 && (
        <WarnBox title={`消化率が ${warnPercent}% を下回る商品が ${data.slowProducts.length} 件あります`}>
          {data.slowProducts.slice(0, 5).map((r) => `${r.label} ${r.sellThroughRate.toFixed(1)}%`).join(' / ')}
          <br />
          作りすぎているか、置く店を間違えています。次の販売計画・生産計画で減らす候補です。
        </WarnBox>
      )}

      <div className="tile-row" style={{ alignItems: 'stretch' }}>
        <Card title="店舗別" style={{ flex: 3, minWidth: 560 }}>
          <DataGrid
            rows={[...(data?.byStore ?? [])].sort((a, b) => b.salesAmount - a.salesAmount)}
            rowKey={(r) => r.key}
            maxHeight="30vh"
            empty="この期間の動きがありません。"
            columns={columns('店舗', 'エリア')}
          />
        </Card>

        <Card title="消化率の低い商品" style={{ flex: 2, minWidth: 380 }}>
          {chart
            ? <MetricChart kind="HBAR" data={chart} showValues height={240} />
            : <div className="empty">表示するデータがありません。</div>}
        </Card>
      </div>

      <Card title="商品別">
        <DataGrid
          rows={[...(data?.byProduct ?? [])].sort((a, b) => b.salesAmount - a.salesAmount)}
          rowKey={(r) => r.key}
          maxHeight="38vh"
          empty="この期間の動きがありません。"
          columns={[
            ...columns('商品', '分類'),
            { key: 'judge', header: '見かた', width: 220, wrap: true, render: (r) => judgeText(r, warnPercent) },
          ]}
        />
      </Card>

      {selling && (
        <StoreSaleModal
          value={selling}
          busy={busy}
          stores={stores.data ?? []}
          products={products.data ?? []}
          stock={stock.data ?? []}
          onChange={setSelling}
          onSave={() => registerSale(selling)}
          onClose={() => setSelling(null)}
        />
      )}

      {costOpen && <ProductCostModal onClose={() => { setCostOpen(false); reload(); }} />}
    </>
  );
}

/**
 * 店頭売上の登録。
 * 売価は商品マスタの標準売価を初期値にするが、必ず直せるようにしてある。
 * 値引きして売ることのほうが多く、標準売価のまま記録すると粗利が実際より大きく出る。
 */
function StoreSaleModal({ value, busy, stores, products, stock, onChange, onSave, onClose }) {
  const set = (key) => (v) => onChange({ ...value, [key]: v });

  const current = stock.find((k) => k.storeCode === value.storeCode && k.productCode === value.productCode);
  const cost = (current?.unitCost ?? 0) * Number(value.quantity ?? 0);
  const sales = Number(value.salePrice ?? 0) * Number(value.quantity ?? 0);

  const chooseProduct = (code) => {
    const p = products.find((x) => x.productCode === code);
    onChange({ ...value, productCode: code, salePrice: p?.standardPrice ?? value.salePrice });
  };

  return (
    <Modal
      title="店頭売上の登録"
      width={680}
      onClose={onClose}
      footer={(
        <>
          <span className="spacer" />
          <button type="button" className="btn primary" disabled={busy} onClick={onSave}>登録</button>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
        </>
      )}
    >
      <div className="form-grid">
        <Select
          label="店舗" value={value.storeCode} onChange={set('storeCode')}
          options={stores.map((s) => ({ value: s.storeCode, label: `${s.storeCode} ${s.storeName}` }))}
        />
        <DateInput label="日付" value={value.moveDate} onChange={set('moveDate')} />
        <Select
          label="商品" value={value.productCode} onChange={chooseProduct}
          options={products.map((p) => ({ value: p.productCode, label: `${p.productCode} ${p.productName}` }))}
        />
        <NumberInput label="販売数" value={value.quantity} onChange={set('quantity')} />
        <NumberInput label="売価 (1 点)" value={value.salePrice} onChange={set('salePrice')} />
        <TextInput label="備考" value={value.description} onChange={set('description')} maxLength={200} />
      </div>

      <p className="sub">
        {current
          ? `この店の在庫 : ${current.quantity.toLocaleString('ja-JP')} (原価 ${current.unitCost.toLocaleString('ja-JP')})`
          : 'この店の在庫 : 0'}
      </p>
      <p className={sales - cost < 0 ? 'minus bold' : 'bold'}>
        売上 {Math.round(sales).toLocaleString('ja-JP')} − 原価 {Math.round(cost).toLocaleString('ja-JP')}
        {' '}= 粗利 {Math.round(sales - cost).toLocaleString('ja-JP')} 円
      </p>
      <p className="sub">売価は実際に売れた値を入れてください。値引きしたぶんは粗利と消化率にそのまま出ます。</p>
    </Modal>
  );
}

/**
 * 製造ロットの原価を、商品の標準原価へ引き継ぐ。
 *
 * 完成したロットには実際にかかった原価が付いている。
 * それを商品の原価に反映しないと、店で売ったときの粗利が
 * いつまでも標準原価のまま計算され、実際とずれ続ける。
 */
function ProductCostModal({ onClose }) {
  const [method, setMethod] = useState('LATEST');
  const [selected, setSelected] = useState('');
  const [tick, setTick] = useState(0);
  const [message, setMessage] = useState('');

  const { busy, error, run } = useAction(() => setTick((v) => v + 1));

  const candidates = useAsync(
    () => api.get(`/api/spa/cost/candidates?method=${method}`), [method, tick]);
  const history = useAsync(() => api.get('/api/spa/cost/history'), [tick]);

  const rows = candidates.data?.candidates ?? [];

  const apply = () => run(async () => {
    const applied = await api.post('/api/spa/cost/apply', { productCode: selected, method });
    setMessage(`${applied.productName} の標準原価を ${applied.beforeCost} → ${applied.afterCost} に変えました。`);
  }, { confirmMessage: 'この商品の標準原価を書き換えます。よろしいですか。' });

  const applyAll = () => run(async () => {
    const result = await api.post('/api/spa/cost/apply-all', { method });
    setMessage(result.failed.length === 0
      ? `${result.applied.length} 件の標準原価を反映しました。`
      : `${result.applied.length} 件を反映しました。反映できなかったもの : `
        + result.failed.map((f) => `${f.productName} (${f.message})`).join(' / '));
  }, { confirmMessage: '一覧のすべての標準原価を書き換えます。よろしいですか。' });

  return (
    <Modal
      title="製造原価を商品原価へ反映"
      width={1000}
      onClose={onClose}
      footer={(
        <>
          <span className="spacer" />
          <button type="button" className="btn primary" disabled={busy || !selected} onClick={apply}>反映する</button>
          <button type="button" className="btn" disabled={busy || rows.length === 0} onClick={applyAll}>すべて反映</button>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
        </>
      )}
    >
      <Toolbar note={rows.length === 0
        ? '引き継ぐものはありません。完成したロットが無いか、既に同じ原価になっています。'
        : `${rows.length} 件の商品で、いまの標準原価と完成ロットの単価が違います。`}
      >
        <Select label="引き継ぎ方" value={method} onChange={setMethod} options={COST_METHODS} />
      </Toolbar>

      <ErrorText>{error}</ErrorText>
      {message && <p className="ok">{message}</p>}

      <DataGrid
        rows={rows}
        rowKey={(c) => c.productCode}
        selectedKey={selected}
        onSelect={(c) => setSelected(selected === c.productCode ? '' : c.productCode)}
        maxHeight="30vh"
        empty="引き継げる商品がありません。"
        columns={[
          { key: 'productCode', header: '商品コード', width: 110 },
          { key: 'productName', header: '商品名', width: 220 },
          { key: 'lotCount', header: '完成ロット', width: 90, align: 'num', format: 'qty' },
          { key: 'completedQty', header: '完成数', width: 90, align: 'num', format: 'qty' },
          { key: 'standardCost', header: 'いまの原価', width: 110, align: 'num', format: 'qty' },
          { key: 'newCost', header: '引き継ぎ後', width: 110, align: 'num', format: 'qty' },
          {
            key: 'diff',
            header: '差',
            width: 110,
            align: 'num',
            // 原価が上がる (粗利が減る) 行は目立たせる
            render: (c) => <span className={c.diff > 0 ? 'minus' : ''}>{c.diff.toLocaleString('ja-JP')}</span>,
          },
          { key: 'latestLotNo', header: '直近ロット', width: 130 },
          { key: 'latestFinishDate', header: '完成日', width: 100, format: 'date' },
        ]}
      />

      <h3 style={{ marginTop: 16 }}>これまでの反映</h3>
      <DataGrid
        rows={history.data ?? []}
        rowKey={(h) => h.costId}
        maxHeight="24vh"
        empty="まだ反映していません。"
        columns={[
          { key: 'appliedAt', header: '反映日時', width: 140, format: 'datetime' },
          { key: 'productName', header: '商品', width: 220 },
          { key: 'beforeCost', header: '前の原価', width: 110, align: 'num', format: 'qty' },
          { key: 'afterCost', header: '後の原価', width: 110, align: 'num', format: 'qty' },
          { key: 'methodName', header: '引き継ぎ方', width: 110 },
          { key: 'lotNo', header: 'もとのロット', width: 130 },
          { key: 'appliedByName', header: '実施者', width: 110 },
        ]}
      />

      <p className="sub" style={{ marginTop: 8 }}>
        直近ロット = いちばん新しいロットの単価をそのまま使う (材料費の動きに追いつく) /
        加重平均 = 完成したロット全体の平均を使う (1 本の特異なロットに振り回されない)
      </p>
    </Modal>
  );
}
