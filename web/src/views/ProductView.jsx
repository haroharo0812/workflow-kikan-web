/**
 * 商品マスタ。
 *
 * 単品・セット品・加工品の 3 種類を扱う。セット品と加工品は構成品を登録すると、
 * その積み上げ + 加工費が原価になる。仕入先は商品ごとに複数登録できる。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money, percent } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, CheckBox, DataGrid, ErrorText, Loading, Modal, NoteBox, PageHead,
  Select, Stat, StatRow, TextArea, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function ProductView() {
  const { user } = useSession();
  const canEdit = user.isAccountingStaff || user.roleCode === 'MANAGER';

  const [keyword, setKeyword] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [editing, setEditing] = useState(null);
  const [message, setMessage] = useState('');

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(
    () => api.get('/api/sales/products' + qs({ keyword, includeInactive })),
    [keyword, includeInactive]);

  const act = useAction(async () => { await list.reload(); });
  const rows = list.data ?? [];

  return (
    <>
      <PageHead
        title="商品マスタ"
        description="販売する商品を登録します。セット品・加工品は構成品から原価を積み上げます。"
      />

      {!canEdit && (
        <WarnBox title="参照のみ">
          商品マスタを更新できるのは、部門長・経理・システム管理者だけです。
        </WarnBox>
      )}

      <StatRow>
        <Stat label="登録数" value={rows.length} format="qty" unit="件" />
        <Stat label="単品" value={rows.filter((r) => r.productType === 'SINGLE').length} format="qty" unit="件" />
        <Stat label="セット品・加工品" value={rows.filter((r) => r.isComposite).length} format="qty" unit="件" />
        <Stat
          label="平均粗利率" format="percent"
          value={rows.length === 0 ? 0
            : rows.reduce((s, r) => s + r.standardMarginRate, 0) / rows.length}
        />
      </StatRow>

      <Toolbar note="行をダブルクリックすると内容を開きます。">
        <TextInput label="キーワード" value={keyword} onChange={setKeyword} placeholder="コード・名称・カナ・型番" />
        <CheckBox label="無効も表示" checked={includeInactive} onChange={setIncludeInactive} />
        {canEdit && (
          <>
            <button
              type="button" className="btn primary"
              onClick={async () => setEditing({ isNew: true, product: await api.get('/api/sales/products/new') })}
            >
              商品を登録
            </button>
            <button
              type="button" className="btn" disabled={act.busy}
              onClick={() => act.run(async () => {
                const r = await api.post('/api/sales/products/refresh-costs');
                setMessage(`セット品・加工品 ${r.updated} 件の標準原価を再計算しました。`);
              })}
            >
              原価を再計算
            </button>
          </>
        )}
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('商品マスタ', rows, [
            { header: '商品コード', key: 'productCode' },
            { header: '商品名', key: 'productName' },
            { header: '種別', key: 'typeName' },
            { header: '分類', key: 'categoryName' },
            { header: '標準売価', key: 'standardPrice' },
            { header: '標準原価', key: 'standardCost' },
            { header: '粗利', key: 'standardMargin' },
            { header: '粗利率', key: 'standardMarginRate' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      {message && <NoteBox title="完了">{message}</NoteBox>}
      <ErrorText>{list.error || act.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.productCode}
          onActivate={(r) => setEditing({ isNew: false, code: r.productCode })}
          maxHeight="60vh"
          empty="条件に合う商品がありません。"
          columns={[
            { key: 'productCode', header: 'コード', width: 90 },
            { key: 'productName', header: '商品名', width: 220 },
            { key: 'typeName', header: '種別', width: 80 },
            { key: 'categoryName', header: '分類', width: 110 },
            { key: 'spec', header: '型番・仕様', width: 140 },
            { key: 'unitName', header: '単位', width: 55, align: 'center' },
            { key: 'standardPrice', header: '標準売価', width: 110, align: 'num', format: 'money' },
            { key: 'standardCost', header: '標準原価', width: 110, align: 'num', format: 'money' },
            { key: 'standardMargin', header: '粗利', width: 110, align: 'num', format: 'money' },
            {
              key: 'standardMarginRate', header: '粗利率', width: 75, align: 'num',
              render: (r) => (
                <span className={r.standardMarginRate < 0 ? 'minus' : ''}>
                  {percent(r.standardMarginRate)}
                </span>
              ),
            },
            {
              key: 'isActive', header: '有効', width: 50, align: 'center',
              render: (r) => (r.isActive ? '○' : '—'),
            },
          ]}
        />
      )}

      {editing && (
        <ProductModal
          code={editing.code}
          initial={editing.product}
          isNew={editing.isNew}
          lookups={lookups}
          canEdit={canEdit}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

function ProductModal({ code, initial, isNew, lookups, canEdit, onClose, onChanged }) {
  const [p, setP] = useState(initial ?? null);
  const [issues, setIssues] = useState([]);

  const loaded = useAsync(
    () => (code ? api.get(`/api/sales/products/${code}`).then((d) => { setP(d); return d; })
      : Promise.resolve(null)),
    [code]);

  const { data: all } = useAsync(() => api.get('/api/sales/products' + qs({ includeInactive: true })), []);
  const act = useAction(async () => { await onChanged(); });

  if (code && (loaded.loading || !p)) {
    return <Modal title="商品" onClose={onClose}><Loading /></Modal>;
  }

  const set = (k) => (v) => setP((x) => ({ ...x, [k]: v }));
  const isComposite = p.productType === 'SET' || p.productType === 'PROCESSED';

  const check = () => act.run(async () => {
    setIssues(await api.post('/api/sales/products/validate', { ...p, isNew }));
  });

  const save = () => act.run(async () => {
    const saved = isNew
      ? await api.post('/api/sales/products', p)
      : await api.put(`/api/sales/products/${p.productCode}`, p);
    setP(saved);
    setIssues([]);
  });

  const setRow = (key, i, k, v) => setP((x) => ({
    ...x, [key]: x[key].map((row, j) => (i === j ? { ...row, [k]: v } : row)),
  }));

  const removeRow = (key, i) => setP((x) => ({ ...x, [key]: x[key].filter((_, j) => j !== i) }));

  const errors = issues.filter((i) => i.isError);
  const warns = issues.filter((i) => !i.isError);

  const componentCost = (p.components ?? []).reduce((s, c) => s + (c.amount ?? 0), 0);

  return (
    <Modal
      title={isNew ? '商品の登録' : `商品 ${p.productCode}`}
      onClose={onClose}
      width={980}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
          {canEdit && (
            <>
              <button type="button" className="btn" disabled={act.busy} onClick={check}>入力を確認</button>
              <button type="button" className="btn primary" disabled={act.busy} onClick={save}>保存</button>
            </>
          )}
          {canEdit && !isNew && (
            <button
              type="button" className="btn danger" disabled={act.busy}
              onClick={() => act.run(
                () => api.del(`/api/sales/products/${p.productCode}`).then(onClose),
                { confirmMessage: 'この商品を削除します。よろしいですか。' })}
            >
              削除
            </button>
          )}
        </>
      )}
    >
      <Card title="基本">
        <div className="formgrid">
          <TextInput label="商品コード" value={p.productCode} onChange={set('productCode')} disabled={!canEdit || !isNew} />
          <TextInput label="商品名" value={p.productName} onChange={set('productName')} disabled={!canEdit} />
          <TextInput label="カナ" value={p.productKana ?? ''} onChange={set('productKana')} disabled={!canEdit} />
          <Select
            label="種別" value={p.productType} onChange={set('productType')} disabled={!canEdit}
            options={[
              { value: 'SINGLE', label: '単品' },
              { value: 'SET', label: 'セット品' },
              { value: 'PROCESSED', label: '加工品' },
            ]}
          />
          <TextInput label="分類" value={p.categoryName ?? ''} onChange={set('categoryName')} disabled={!canEdit} />
          <TextInput label="型番・仕様" value={p.spec ?? ''} onChange={set('spec')} disabled={!canEdit} />
          <TextInput label="単位" value={p.unitName ?? ''} onChange={set('unitName')} disabled={!canEdit} />
          <CheckBox label="有効" checked={p.isActive} onChange={set('isActive')} disabled={!canEdit} />
        </div>
      </Card>

      <Card title="金額と科目">
        <div className="formgrid">
          <TextInput
            label="標準売価 (税込)" type="number" value={p.standardPrice}
            onChange={(v) => set('standardPrice')(Number(v) || 0)} disabled={!canEdit}
          />
          <TextInput
            label={isComposite ? '標準原価 (構成未登録のとき使用)' : '標準原価 (税込)'}
            type="number" value={p.standardCost}
            onChange={(v) => set('standardCost')(Number(v) || 0)} disabled={!canEdit}
          />
          <TextInput
            label="加工費 (税込)" type="number" value={p.processingCost}
            onChange={(v) => set('processingCost')(Number(v) || 0)} disabled={!canEdit || !isComposite}
          />
          <Select
            label="売上の税区分" value={p.taxCode} onChange={set('taxCode')} disabled={!canEdit}
            options={(lookups?.taxes ?? []).map((t) => ({ value: t.taxCode, label: t.taxName }))}
          />
          <Select
            label="仕入の税区分" value={p.purchaseTaxCode} onChange={set('purchaseTaxCode')} disabled={!canEdit}
            options={(lookups?.taxes ?? []).map((t) => ({ value: t.taxCode, label: t.taxName }))}
          />
          <Select
            label="売上科目" value={p.salesAccountCode} onChange={set('salesAccountCode')} disabled={!canEdit}
            options={(lookups?.accounts ?? []).map((a) => ({ value: a.accountCode, label: `${a.accountCode} ${a.accountName}` }))}
          />
          <Select
            label="仕入科目" value={p.purchaseAccountCode} onChange={set('purchaseAccountCode')} disabled={!canEdit}
            options={(lookups?.accounts ?? []).map((a) => ({ value: a.accountCode, label: `${a.accountCode} ${a.accountName}` }))}
          />
        </div>

        <div style={{ marginTop: 8, textAlign: 'right', fontFamily: 'var(--mono)' }}>
          粗利 {money(p.standardPrice - p.standardCost)} 円
          （{percent(p.standardPrice === 0 ? 0 : (p.standardPrice - p.standardCost) * 100 / p.standardPrice)}）
        </div>
      </Card>

      <Card title="仕入先">
        <div className="gridwrap">
          <table className="grid">
            <thead>
              <tr>
                <th style={{ width: 190 }}>仕入先</th>
                <th style={{ width: 120 }}>先方品番</th>
                <th style={{ width: 110 }} className="num">仕入単価</th>
                <th style={{ width: 90 }} className="num">最低発注数</th>
                <th style={{ width: 90 }} className="num">リードタイム</th>
                <th style={{ width: 70 }} className="num">優先</th>
                <th style={{ width: 55 }} className="center">既定</th>
                <th style={{ width: 55 }} className="center">有効</th>
                {canEdit && <th style={{ width: 40 }} />}
              </tr>
            </thead>
            <tbody>
              {(p.suppliers ?? []).length === 0 ? (
                <tr><td className="empty" colSpan={9}>仕入先が登録されていません。</td></tr>
              ) : p.suppliers.map((s, i) => (
                <tr key={i}>
                  <td>
                    <select className="cell" value={s.partnerCode} disabled={!canEdit}
                      onChange={(e) => setRow('suppliers', i, 'partnerCode', e.target.value)}>
                      <option value="">選んでください</option>
                      {(lookups?.partners ?? []).map((x) => (
                        <option key={x.partnerCode} value={x.partnerCode}>{x.partnerName}</option>
                      ))}
                    </select>
                  </td>
                  <td><input className="cell" value={s.supplierItemNo ?? ''} disabled={!canEdit}
                    onChange={(e) => setRow('suppliers', i, 'supplierItemNo', e.target.value)} /></td>
                  <td className="num"><input className="cell num" type="number" value={s.purchasePrice} disabled={!canEdit}
                    onChange={(e) => setRow('suppliers', i, 'purchasePrice', Number(e.target.value) || 0)} /></td>
                  <td className="num"><input className="cell num" type="number" value={s.minOrderQty} disabled={!canEdit}
                    onChange={(e) => setRow('suppliers', i, 'minOrderQty', Number(e.target.value) || 0)} /></td>
                  <td className="num"><input className="cell num" type="number" value={s.leadTimeDays} disabled={!canEdit}
                    onChange={(e) => setRow('suppliers', i, 'leadTimeDays', Number(e.target.value) || 0)} /></td>
                  <td className="num"><input className="cell num" type="number" value={s.priority} disabled={!canEdit}
                    onChange={(e) => setRow('suppliers', i, 'priority', Number(e.target.value) || 0)} /></td>
                  <td className="center"><input type="checkbox" checked={!!s.isPrimary} disabled={!canEdit}
                    onChange={(e) => setRow('suppliers', i, 'isPrimary', e.target.checked)} /></td>
                  <td className="center"><input type="checkbox" checked={s.isActive !== false} disabled={!canEdit}
                    onChange={(e) => setRow('suppliers', i, 'isActive', e.target.checked)} /></td>
                  {canEdit && (
                    <td className="center">
                      <button type="button" className="btn small" onClick={() => removeRow('suppliers', i)}>×</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canEdit && (
          <div style={{ marginTop: 8 }}>
            <button
              type="button" className="btn"
              onClick={() => setP((x) => ({
                ...x,
                suppliers: [...(x.suppliers ?? []), {
                  partnerCode: '', supplierItemNo: '', purchasePrice: 0,
                  minOrderQty: 1, leadTimeDays: 0, priority: 100, isPrimary: false, isActive: true,
                }],
              }))}
            >
              仕入先を追加
            </button>
          </div>
        )}
      </Card>

      {isComposite && (
        <Card title="構成品">
          <NoteBox title="原価の積み上げ">
            構成品の原価合計 {money(componentCost)} 円 + 加工費 {money(p.processingCost)} 円
            = {money(componentCost + p.processingCost)} 円。
            「原価を再計算」を実行すると、この値が標準原価に反映されます。
          </NoteBox>

          <div className="gridwrap">
            <table className="grid">
              <thead>
                <tr>
                  <th style={{ width: 260 }}>構成品</th>
                  <th style={{ width: 90 }} className="num">数量</th>
                  <th style={{ width: 110 }} className="num">単価 (原価)</th>
                  <th style={{ width: 110 }} className="num">金額</th>
                  <th>備考</th>
                  {canEdit && <th style={{ width: 40 }} />}
                </tr>
              </thead>
              <tbody>
                {(p.components ?? []).length === 0 ? (
                  <tr><td className="empty" colSpan={6}>構成品が登録されていません。</td></tr>
                ) : p.components.map((c, i) => (
                  <tr key={i}>
                    <td>
                      <select className="cell" value={c.childProductCode} disabled={!canEdit}
                        onChange={(e) => setRow('components', i, 'childProductCode', e.target.value)}>
                        <option value="">選んでください</option>
                        {(all ?? []).filter((x) => x.productCode !== p.productCode).map((x) => (
                          <option key={x.productCode} value={x.productCode}>
                            {x.productCode} {x.productName}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="num"><input className="cell num" type="number" value={c.quantity} disabled={!canEdit}
                      onChange={(e) => setRow('components', i, 'quantity', Number(e.target.value) || 0)} /></td>
                    <td className="num">{money(c.unitCost ?? 0)}</td>
                    <td className="num">{money(c.amount ?? 0)}</td>
                    <td><input className="cell" value={c.remarks ?? ''} disabled={!canEdit}
                      onChange={(e) => setRow('components', i, 'remarks', e.target.value)} /></td>
                    {canEdit && (
                      <td className="center">
                        <button type="button" className="btn small" onClick={() => removeRow('components', i)}>×</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {canEdit && (
            <div style={{ marginTop: 8 }}>
              <button
                type="button" className="btn"
                onClick={() => setP((x) => ({
                  ...x,
                  components: [...(x.components ?? []), { childProductCode: '', quantity: 1, remarks: '' }],
                }))}
              >
                構成品を追加
              </button>
            </div>
          )}
        </Card>
      )}

      <TextArea label="備考" value={p.remarks ?? ''} onChange={set('remarks')} rows={2} disabled={!canEdit} />

      {errors.length > 0 && (
        <WarnBox title="入力を確認してください">
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {errors.map((e, i) => <li key={i}>[{e.target}] {e.message}</li>)}
          </ul>
        </WarnBox>
      )}
      {warns.length > 0 && (
        <NoteBox title="確認">
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {warns.map((e, i) => <li key={i}>[{e.target}] {e.message}</li>)}
          </ul>
        </NoteBox>
      )}

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}
