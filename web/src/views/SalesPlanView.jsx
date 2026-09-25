/**
 * 販売計画。
 *
 * 店舗 × 商品 × 月で「いくつ売るつもりか」を立て、
 * そこからいくつ作ればよいかを出して生産計画へ渡す。
 *
 * 計画数をそのまま作ると作りすぎになる。
 * いま持っている在庫 (本部と店舗の合計) を引き、安全在庫を足したものが正味の所要量になる。
 * その内訳を出さないと、なぜその数なのかが誰にも分からない。
 */

import { useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import { downloadCsv } from '../lib/csv.js';
import { isValidMonth, releaseBlockReason, splitToStores } from '../lib/spa-view.js';
import {
  Card, DataGrid, DateInput, ErrorText, Loading, Modal, NumberInput,
  PageHead, Select, Stat, StatRow, StatusBadge, TextInput, Toolbar,
} from '../components/ui.jsx';

const monthOf = (iso) => String(iso ?? '').slice(0, 7);

function blankPlan() {
  const now = new Date();
  const first = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1));
  const to = new Date(Date.UTC(now.getFullYear(), now.getMonth() + 3, 0));
  return {
    planId: 0,
    title: `${now.getFullYear()}年${now.getMonth() + 1}月からの販売計画`,
    planFrom: first.toISOString().slice(0, 10),
    planTo: to.toISOString().slice(0, 10),
    remarks: '',
    lines: [],
  };
}

export default function SalesPlanView() {
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(null);
  const [releasing, setReleasing] = useState(null);
  const [tick, setTick] = useState(0);

  const reload = () => setTick((v) => v + 1);
  const { busy, error, run } = useAction(reload);

  const plans = useAsync(() => api.get('/api/spa/plans'), [tick]);
  const stores = useAsync(() => api.get('/api/spa/stores'), []);
  const products = useAsync(() => api.get('/api/sales/products'), []);
  const departments = useAsync(() => api.get('/api/master/departments'), []);

  const planRows = plans.data ?? [];
  const current = useMemo(
    () => planRows.find((p) => p.planId === selected) ?? planRows[0] ?? null,
    [planRows, selected]);

  const detail = useAsync(
    () => (current ? api.get(`/api/spa/plans/${current.planId}`) : Promise.resolve(null)),
    [current?.planId, tick]);

  const net = useAsync(
    () => (current ? api.get(`/api/spa/plans/${current.planId}/net`) : Promise.resolve(null)),
    [current?.planId, tick]);

  if (plans.loading && !plans.data) return <Loading />;
  if (plans.error) return <ErrorText>{plans.error}</ErrorText>;

  const lines = detail.data?.lines ?? [];
  const netLines = net.data?.lines ?? [];
  const makeCount = netLines.filter((n) => !n.isCovered).length;

  const openEdit = async (planId) => {
    if (planId === 0) { setEditing(blankPlan()); return; }
    const plan = await api.get(`/api/spa/plans/${planId}`);
    setEditing(plan);
  };

  const savePlan = (plan) => run(async () => {
    const body = {
      title: plan.title, planFrom: plan.planFrom, planTo: plan.planTo,
      remarks: plan.remarks || null, lines: plan.lines,
    };

    if (plan.planId > 0) await api.put(`/api/spa/plans/${plan.planId}`, body);
    else {
      const created = await api.post('/api/spa/plans', body);
      setSelected(created.planId);
    }
    setEditing(null);
  });

  const fixPlan = () => run(
    () => api.post(`/api/spa/plans/${current.planId}/fix`, {}),
    { confirmMessage: '確定すると明細は変更できません。よろしいですか。' });

  const deletePlan = () => run(
    () => api.del(`/api/spa/plans/${current.planId}`),
    { confirmMessage: 'この販売計画を削除しますか。' });

  const release = (deptCode) => run(async () => {
    const result = await api.post(`/api/spa/plans/${current.planId}/release`, { deptCode });
    setReleasing(null);
    window.alert(
      `生産計画 ${result.productionPlanNo} を作りました。\n`
      + `作る行 ${result.createdLineCount} 件 / 在庫でまかなえた行 ${result.skippedLineCount} 件\n`
      + `合計 ${result.totalQty.toLocaleString('ja-JP')} 個\n\n`
      + '作った生産計画は「生産計画」の画面で確認し、確定してください。');
  });

  const exportCsv = () => downloadCsv('販売計画', lines, [
    { header: '行', key: 'lineNo' },
    { header: '店舗', key: 'storeLabel' },
    { header: '商品コード', key: 'productCode' },
    { header: '商品名', key: 'productName' },
    { header: '対象月', key: 'targetMonth' },
    { header: '計画数', key: 'planQty' },
    { header: '計画売価', key: 'planPrice' },
    { header: '計画金額', key: 'planAmount' },
    { header: '展開数', key: 'releasedQty' },
  ]);

  return (
    <>
      <PageHead
        title="販売計画"
        description={'店舗 × 商品 × 月の販売計画を立てます。'
          + '[生産計画へ展開] を押すと、在庫を差し引いた正味の所要量で生産計画を作ります。'}
      />

      <StatRow>
        <Stat label="計画" value={planRows.length} format="qty" unit="本" />
        <Stat label="確定" value={planRows.filter((p) => p.status === 'FIXED').length} format="qty" unit="本" />
        <Stat label="展開済" value={planRows.filter((p) => p.isReleased).length} format="qty" unit="本" />
        <Stat label="作る行" value={makeCount} format="qty" unit="行" />
      </StatRow>

      <Toolbar note={net.data ? (net.data.useSafetyStock
        ? '安全在庫を上乗せしています (設定 SPA_PLAN_USE_SAFETY)。'
        : '安全在庫は上乗せしていません。') : ''}
      >
        <button type="button" className="btn primary" onClick={() => openEdit(0)}>新規作成</button>
        <button
          type="button" className="btn"
          disabled={!current || !current.isEditable}
          onClick={() => openEdit(current.planId)}
        >
          編集
        </button>
        <button type="button" className="btn" disabled={!current || busy} onClick={fixPlan}>確定</button>
        <button
          type="button" className="btn primary"
          disabled={!current}
          onClick={() => setReleasing(departments.data?.[0]?.deptCode ?? '')}
        >
          生産計画へ展開
        </button>
        <button type="button" className="btn danger" disabled={!current || busy} onClick={deletePlan}>削除</button>
        <button type="button" className="btn" onClick={exportCsv}>CSV 出力</button>
        <button type="button" className="btn" onClick={reload}>最新にする</button>
      </Toolbar>

      <ErrorText>{error}</ErrorText>

      <Card title="販売計画">
        <DataGrid
          rows={planRows}
          rowKey={(p) => p.planId}
          selectedKey={current?.planId}
          onSelect={(p) => setSelected(p.planId)}
          onActivate={(p) => p.isEditable && openEdit(p.planId)}
          maxHeight="26vh"
          empty="販売計画がまだありません。[新規作成] から始めてください。"
          columns={[
            { key: 'planNo', header: '計画番号', width: 130 },
            { key: 'title', header: '名称', width: 240 },
            { key: 'planFrom', header: '開始', width: 100, format: 'date' },
            { key: 'planTo', header: '終了', width: 100, format: 'date' },
            {
              key: 'statusName',
              header: '状態',
              width: 90,
              render: (p) => <StatusBadge status={p.status} label={p.statusName} />,
            },
            { key: 'productionPlanNo', header: '展開先の生産計画', width: 160 },
            { key: 'createdByName', header: '作成者', width: 110 },
          ]}
        />
      </Card>

      <div className="tile-row" style={{ alignItems: 'stretch' }}>
        <Card title={`明細${current ? ` - ${current.planNo}` : ''}`} style={{ flex: 1, minWidth: 520 }}>
          <DataGrid
            rows={lines}
            rowKey={(l) => l.planLineId}
            maxHeight="34vh"
            empty="明細がありません。"
            columns={[
              { key: 'lineNo', header: '行', width: 50, align: 'num' },
              { key: 'storeLabel', header: '店舗', width: 140 },
              { key: 'productName', header: '商品', width: 200 },
              { key: 'targetMonth', header: '対象月', width: 90 },
              { key: 'planQty', header: '計画数', width: 90, align: 'num', format: 'qty' },
              { key: 'planPrice', header: '計画売価', width: 100, align: 'num', format: 'money' },
              { key: 'planAmount', header: '計画金額', width: 120, align: 'num', format: 'money' },
              { key: 'releasedQty', header: '展開数', width: 90, align: 'num', format: 'qty' },
            ]}
          />
        </Card>

        <Card title="正味所要量 (この数で生産計画を作ります)" style={{ flex: 1, minWidth: 560 }}>
          <DataGrid
            rows={netLines}
            rowKey={(n) => `${n.productCode}|${n.targetMonth}`}
            maxHeight="34vh"
            empty="計算するものがありません。"
            columns={[
              { key: 'productName', header: '商品', width: 190 },
              { key: 'targetMonth', header: '対象月', width: 90 },
              { key: 'planQty', header: '計画数', width: 90, align: 'num', format: 'qty' },
              { key: 'warehouseQty', header: '本部在庫', width: 90, align: 'num', format: 'qty' },
              { key: 'storeQty', header: '店舗在庫', width: 90, align: 'num', format: 'qty' },
              { key: 'safetyStock', header: '安全在庫', width: 90, align: 'num', format: 'qty' },
              { key: 'lotSize', header: 'ロット単位', width: 90, align: 'num', format: 'qty' },
              {
                key: 'netQty',
                header: '作る数',
                width: 90,
                align: 'num',
                render: (n) => (
                  <span className={n.isCovered ? 'sub' : 'bold'}>{n.netQty.toLocaleString('ja-JP')}</span>
                ),
              },
              { key: 'reason', header: '計算の内訳', width: 280, wrap: true },
            ]}
          />
          <p className="sub" style={{ marginTop: 6 }}>
            作る行 {makeCount} / 全 {netLines.length} 行。在庫でまかなえる行は生産計画に入りません。
          </p>
        </Card>
      </div>

      {editing && (
        <SalesPlanEditModal
          value={editing}
          busy={busy}
          stores={stores.data ?? []}
          products={products.data ?? []}
          onChange={setEditing}
          onSave={() => savePlan(editing)}
          onClose={() => setEditing(null)}
        />
      )}

      {releasing !== null && current && (
        <Modal
          title={`生産計画へ展開 - ${current.planNo} ${current.title}`}
          width={560}
          onClose={() => setReleasing(null)}
          footer={(
            <>
              <span className="spacer" />
              <button
                type="button" className="btn primary"
                disabled={busy || !!releaseBlockReason(current)}
                onClick={() => release(releasing)}
              >
                生産計画を作る
              </button>
              <button type="button" className="btn" onClick={() => setReleasing(null)}>閉じる</button>
            </>
          )}
        >
          {releaseBlockReason(current)
            ? <p className="minus">{releaseBlockReason(current)}</p>
            : (
              <p className="sub">
                作る行 {makeCount} 件 / 合計
                {' '}{netLines.filter((n) => !n.isCovered).reduce((s, n) => s + n.netQty, 0).toLocaleString('ja-JP')} 個。
                在庫でまかなえる行は入りません。
              </p>
            )}
          <div className="form-grid">
            <Select
              label="作る部門" value={releasing} onChange={setReleasing}
              options={(departments.data ?? []).map((d) => ({ value: d.deptCode, label: `${d.deptCode} ${d.deptName}` }))}
            />
          </div>
        </Modal>
      )}
    </>
  );
}

/**
 * 販売計画の作成と編集。
 * 店舗 × 商品 × 月の行数は多くなるので、1 行ずつダイアログを開かせると入力にならない。
 */
function SalesPlanEditModal({ value, busy, stores, products, onChange, onSave, onClose }) {
  const set = (key) => (v) => onChange({ ...value, [key]: v });

  const setLine = (index, key, v) => {
    const lines = value.lines.map((l, i) => (i === index ? { ...l, [key]: v } : l));
    onChange({ ...value, lines });
  };

  const addLine = () => onChange({
    ...value,
    lines: [...value.lines, {
      storeCode: '', productCode: products[0]?.productCode ?? '',
      targetMonth: monthOf(value.planFrom), planQty: 0, planPrice: 0, remarks: '',
    }],
  });

  const removeLine = (index) => onChange({
    ...value, lines: value.lines.filter((_, i) => i !== index),
  });

  /** 全店ぶんの行を、店舗ごとの行へ均等に割り振る。 */
  const expandToStores = () => {
    if (stores.length === 0) { window.alert('先に店舗を登録してください。'); return; }

    const targets = value.lines.filter((l) => !l.storeCode && l.productCode);
    if (targets.length === 0) {
      window.alert('全店ぶんの行がありません。店舗を空にした行を作ってから押してください。');
      return;
    }
    if (!window.confirm(`全店ぶんの ${targets.length} 行を、${stores.length} 店舗へ均等に割り振ります。よろしいですか。`)) return;

    const codes = stores.map((s) => s.storeCode);
    const expanded = [];

    for (const l of value.lines) {
      if (l.storeCode || !l.productCode) { expanded.push(l); continue; }
      for (const part of splitToStores(l.planQty, codes)) {
        expanded.push({ ...l, storeCode: part.storeCode, planQty: part.quantity });
      }
    }

    onChange({ ...value, lines: expanded });
  };

  const totalQty = value.lines.reduce((s, l) => s + Number(l.planQty ?? 0), 0);
  const totalAmount = value.lines.reduce((s, l) => s + Number(l.planQty ?? 0) * Number(l.planPrice ?? 0), 0);
  const badMonth = value.lines.some((l) => l.productCode && !isValidMonth(l.targetMonth));

  return (
    <Modal
      title={value.planId === 0 ? '販売計画の作成' : `販売計画 - ${value.planNo}`}
      width={1080}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={addLine}>行を追加</button>
          <button type="button" className="btn" onClick={expandToStores}>店舗ごとに展開</button>
          <span className="spacer" />
          <span className="bold" style={{ marginRight: 12 }}>
            {totalQty.toLocaleString('ja-JP')} 点 / {totalAmount.toLocaleString('ja-JP')} 円
          </span>
          <button type="button" className="btn primary" disabled={busy || badMonth} onClick={onSave}>保存</button>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
        </>
      )}
    >
      <div className="form-grid">
        <TextInput label="名称" value={value.title} onChange={set('title')} maxLength={120} />
        <DateInput label="開始" value={value.planFrom} onChange={set('planFrom')} />
        <DateInput label="終了" value={value.planTo} onChange={set('planTo')} />
        <TextInput label="備考" value={value.remarks ?? ''} onChange={set('remarks')} maxLength={400} />
      </div>

      {badMonth && <ErrorText>対象月は yyyy-MM の形で入力してください。</ErrorText>}

      <div className="gridwrap" style={{ maxHeight: '44vh', marginTop: 12 }}>
        <table className="grid">
          <thead>
            <tr>
              <th style={{ width: 190 }}>店舗 (空なら全店)</th>
              <th style={{ width: 260 }}>商品</th>
              <th style={{ width: 120 }}>対象月</th>
              <th style={{ width: 100 }} className="num">計画数</th>
              <th style={{ width: 110 }} className="num">計画売価</th>
              <th style={{ width: 180 }}>備考</th>
              <th style={{ width: 60 }} />
            </tr>
          </thead>
          <tbody>
            {value.lines.length === 0 ? (
              <tr><td className="empty" colSpan={7}>[行を追加] から入力してください。</td></tr>
            ) : value.lines.map((l, i) => (
              // 行は並びで区別する。入力中の行に id は無い
              // eslint-disable-next-line react/no-array-index-key
              <tr key={i}>
                <td>
                  <select
                    className="w-full" value={l.storeCode ?? ''}
                    onChange={(e) => setLine(i, 'storeCode', e.target.value)}
                  >
                    <option value="">(全店)</option>
                    {stores.map((s) => (
                      <option key={s.storeCode} value={s.storeCode}>{s.storeCode} {s.storeName}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <select
                    className="w-full" value={l.productCode ?? ''}
                    onChange={(e) => setLine(i, 'productCode', e.target.value)}
                  >
                    <option value="" />
                    {products.map((p) => (
                      <option key={p.productCode} value={p.productCode}>{p.productCode} {p.productName}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    className={isValidMonth(l.targetMonth) ? '' : 'invalid'}
                    value={l.targetMonth ?? ''} placeholder="2026-10" maxLength={7}
                    onChange={(e) => setLine(i, 'targetMonth', e.target.value)}
                  />
                </td>
                <td className="num">
                  <input
                    className="num" value={l.planQty ?? 0}
                    onChange={(e) => setLine(i, 'planQty', Number(e.target.value) || 0)}
                  />
                </td>
                <td className="num">
                  <input
                    className="num" value={l.planPrice ?? 0}
                    onChange={(e) => setLine(i, 'planPrice', Number(e.target.value) || 0)}
                  />
                </td>
                <td>
                  <input
                    value={l.remarks ?? ''} maxLength={200}
                    onChange={(e) => setLine(i, 'remarks', e.target.value)}
                  />
                </td>
                <td>
                  <button type="button" className="btn small" onClick={() => removeLine(i)}>削除</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
