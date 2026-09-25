/**
 * 販売見積。
 *
 * 明細ごとに「いくらで売るか」と「どこからいくらで引くか」を並べて入力し、
 * その場で粗利が見えるようにする。受注したら発注と請求へ展開できる。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { date, money, percent } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, CheckBox, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead,
  ReasonModal, Select, Stat, StatRow, StatusBadge, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function SalesQuotationView() {
  const { user } = useSession();

  const [filter, setFilter] = useState({ from: '', to: '', status: '', partnerCode: '', keyword: '', mine: false });
  const [editing, setEditing] = useState(null);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(() => api.get('/api/sales/quotations' + qs(filter)), [filter]);

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));
  const accepted = rows.filter((r) => r.status === 'ACCEPTED');

  return (
    <>
      <PageHead
        title="販売見積"
        description="売価と原価を並べて入力し、粗利を確かめてから提出します。受注後は発注・請求へ展開できます。"
      />

      <StatRow>
        <Stat label="表示中" value={rows.length} format="qty" unit="件" />
        <Stat label="受注額" value={accepted.reduce((s, r) => s + r.amount, 0)} />
        <Stat label="受注粗利" value={accepted.reduce((s, r) => s + r.grossProfit, 0)} />
        <Stat
          label="受注粗利率" format="percent"
          value={(() => {
            const net = accepted.reduce((s, r) => s + r.netAmount, 0);
            return net === 0 ? 0 : accepted.reduce((s, r) => s + r.grossProfit, 0) * 100 / net;
          })()}
        />
      </StatRow>

      <Toolbar note="行をダブルクリックすると内容を開きます。">
        <DateInput label="見積日 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="見積日 (まで)" value={filter.to} onChange={set('to')} />
        <Select
          label="状態" value={filter.status} onChange={set('status')} empty="すべて"
          options={[
            { value: 'DRAFT', label: '作成中' },
            { value: 'SUBMITTED', label: '提出済' },
            { value: 'ACCEPTED', label: '受注' },
            { value: 'LOST', label: '失注' },
            { value: 'CANCELED', label: '取消' },
          ]}
        />
        <Select
          label="得意先" value={filter.partnerCode} onChange={set('partnerCode')} empty="すべて"
          options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
        />
        <TextInput label="キーワード" value={filter.keyword} onChange={set('keyword')} />
        <CheckBox label="自分の作成分だけ" checked={filter.mine} onChange={set('mine')} />
        <button
          type="button" className="btn primary"
          onClick={async () => setEditing({ draft: await api.get('/api/sales/quotations/new') })}
        >
          見積を作成
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('販売見積', rows, [
            { header: '見積番号', key: 'quoteNo' },
            { header: '得意先', key: 'partnerName' },
            { header: '件名', key: 'title' },
            { header: '見積日', key: 'quoteDate' },
            { header: '売価', key: 'amount' },
            { header: '原価', key: 'costNetAmount' },
            { header: '粗利', key: 'grossProfit' },
            { header: '粗利率', key: 'marginRate' },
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
          rowKey={(r) => r.salesQuotationId}
          onActivate={(r) => setEditing({ salesQuotationId: r.salesQuotationId })}
          maxHeight="58vh"
          empty="条件に合う見積がありません。"
          columns={[
            { key: 'quoteNo', header: '見積番号', width: 135 },
            { key: 'partnerName', header: '得意先', width: 150 },
            { key: 'title', header: '件名' },
            { key: 'quoteDate', header: '見積日', width: 95, format: 'date' },
            {
              key: 'expiryDate', header: '有効期限', width: 105,
              render: (r) => (r.expiryDate
                ? <span className={r.isExpired ? 'minus' : ''}>{date(r.expiryDate)}</span> : ''),
            },
            { key: 'amount', header: '売価 (税込)', width: 115, align: 'num', format: 'money' },
            { key: 'grossProfit', header: '粗利', width: 110, align: 'num', format: 'money' },
            {
              key: 'marginRate', header: '粗利率', width: 70, align: 'num',
              render: (r) => <span className={r.marginRate < 0 ? 'minus' : ''}>{percent(r.marginRate)}</span>,
            },
            {
              key: 'status', header: '状態', width: 80,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
          ]}
        />
      )}

      {editing && (
        <QuoteModal
          salesQuotationId={editing.salesQuotationId}
          draft={editing.draft}
          lookups={lookups}
          user={user}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

/*============================================================
 * 見積の作成・編集
 *==========================================================*/

function QuoteModal({ salesQuotationId, draft, lookups, user, onClose, onChanged }) {
  const [q, setQ] = useState(draft ?? null);
  const [issues, setIssues] = useState([]);
  const [reasonFor, setReasonFor] = useState(null);
  const [expandResult, setExpandResult] = useState(null);

  const loaded = useAsync(
    () => (salesQuotationId
      ? api.get(`/api/sales/quotations/${salesQuotationId}`).then((d) => { setQ(d); return d; })
      : Promise.resolve(null)),
    [salesQuotationId]);

  const { data: products } = useAsync(() => api.get('/api/sales/products'), []);
  const linked = useAsync(
    () => (salesQuotationId
      ? api.get(`/api/sales/quotations/${salesQuotationId}/linked`)
      : Promise.resolve(null)),
    [salesQuotationId, expandResult]);

  const act = useAction(async () => { await onChanged(); });

  if (salesQuotationId && (loaded.loading || !q)) {
    return <Modal title="販売見積" onClose={onClose}><Loading /></Modal>;
  }

  const editable = !q.salesQuotationId || q.isEditable;
  const set = (k) => (v) => setQ((x) => ({ ...x, [k]: v }));

  const recalc = () => act.run(async () => {
    const r = await api.post('/api/sales/quotations/validate', q);
    setQ((x) => ({ ...x, ...r.quotation }));
    setIssues(r.issues);
  });

  const save = () => act.run(async () => {
    const saved = q.salesQuotationId
      ? await api.put(`/api/sales/quotations/${q.salesQuotationId}`, q)
      : await api.post('/api/sales/quotations', q);
    setQ(saved);
    setIssues([]);
  });

  const call = (path, body) => act.run(async () => {
    setQ(await api.post(`/api/sales/quotations/${q.salesQuotationId}/${path}`, body));
  });

  /** 商品を選んだら、売価・原価・仕入先を入れた明細を 1 行足す。 */
  const addFromProduct = (productCode) => act.run(async () => {
    const line = await api.get('/api/sales/quotations/line-from-product'
      + qs({ productCode, quantity: 1, deptCode: q.deptCode }));
    setQ((x) => ({ ...x, lines: [...x.lines, line] }));
  });

  const setLine = (i, k, v) => setQ((x) => ({
    ...x, lines: x.lines.map((l, j) => (i === j ? { ...l, [k]: v } : l)),
  }));

  const errors = issues.filter((i) => i.isError);
  const warns = issues.filter((i) => !i.isError);

  return (
    <>
      <Modal
        title={q.quoteNo ? `販売見積 ${q.quoteNo}` : '販売見積の作成'}
        onClose={onClose}
        width={1140}
        footer={(
          <>
            <button type="button" className="btn" onClick={onClose}>閉じる</button>
            {editable && (
              <>
                <button type="button" className="btn" disabled={act.busy} onClick={recalc}>粗利を計算</button>
                <button type="button" className="btn primary" disabled={act.busy} onClick={save}>保存</button>
              </>
            )}
            {q.salesQuotationId > 0 && q.status === 'DRAFT' && (
              <button type="button" className="btn" disabled={act.busy} onClick={() => call('submit')}>
                提出済にする
              </button>
            )}
            {q.salesQuotationId > 0 && !['ACCEPTED', 'CANCELED'].includes(q.status) && (
              <button type="button" className="btn primary" disabled={act.busy} onClick={() => setReasonFor('accept')}>
                受注する
              </button>
            )}
            {q.salesQuotationId > 0 && !['ACCEPTED', 'LOST', 'CANCELED'].includes(q.status) && (
              <button type="button" className="btn" disabled={act.busy} onClick={() => setReasonFor('lose')}>
                失注にする
              </button>
            )}
            {q.salesQuotationId > 0 && ['ACCEPTED', 'LOST'].includes(q.status) && (
              <button type="button" className="btn" disabled={act.busy} onClick={() => call('reset')}>
                判断を取消
              </button>
            )}
          </>
        )}
      >
        {q.status === 'ACCEPTED' && (
          <NoteBox title="受注済み">
            {q.decidedByName} が {date(q.decidedAt)} に受注としました。
            {q.resultReason && ` ${q.resultReason}`}
          </NoteBox>
        )}
        {q.isExpired && (
          <WarnBox title="有効期限が切れています">
            {date(q.expiryDate)} で期限切れです。受注する場合は理由の入力が必要です。
          </WarnBox>
        )}

        <div className="formgrid" style={{ marginBottom: 12 }}>
          <TextInput label="件名" value={q.title} onChange={set('title')} disabled={!editable} />
          <Select
            label="得意先" value={q.partnerCode} onChange={set('partnerCode')} empty="選んでください"
            disabled={!editable}
            options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
          />
          <Select
            label="部門" value={q.deptCode} onChange={set('deptCode')} disabled={!editable}
            options={(lookups?.departments ?? [])
              .filter((d) => d.deptCode !== '*')
              .map((d) => ({ value: d.deptCode, label: d.deptName }))}
          />
          <DateInput label="見積日" value={q.quoteDate} onChange={set('quoteDate')} disabled={!editable} />
          <DateInput label="有効期限" value={q.expiryDate ?? ''} onChange={set('expiryDate')} disabled={!editable} />
          <DateInput label="納品予定日" value={q.deliveryDate ?? ''} onChange={set('deliveryDate')} disabled={!editable} />
          <TextInput label="納品場所" value={q.deliveryPlace ?? ''} onChange={set('deliveryPlace')} disabled={!editable} />
          <TextInput label="支払条件" value={q.paymentTerms ?? ''} onChange={set('paymentTerms')} disabled={!editable} />
        </div>

        <Card title="明細 (売価と原価)">
          {editable && (
            <Toolbar>
              <Select
                label="商品から追加" value="" onChange={(v) => v && addFromProduct(v)} empty="商品を選ぶと行が増えます"
                style={{ minWidth: 300 }}
                options={(products ?? []).map((p) => ({
                  value: p.productCode,
                  label: `${p.productCode} ${p.productName} (売 ${money(p.standardPrice)} / 原 ${money(p.standardCost)})`,
                }))}
              />
              <button
                type="button" className="btn"
                onClick={() => setQ((x) => ({ ...x, lines: [...x.lines, emptyLine(lookups, x.deptCode)] }))}
              >
                空行を追加
              </button>
            </Toolbar>
          )}

          <div className="gridwrap" style={{ maxHeight: '38vh' }}>
            <table className="grid">
              <thead>
                <tr>
                  <th style={{ width: 30 }}>行</th>
                  <th style={{ width: 170 }}>品名</th>
                  <th style={{ width: 70 }} className="num">数量</th>
                  <th style={{ width: 50 }}>単位</th>
                  <th style={{ width: 100 }} className="num">売単価</th>
                  <th style={{ width: 100 }} className="num">売価</th>
                  <th style={{ width: 90 }}>税区分</th>
                  <th style={{ width: 140 }}>仕入先</th>
                  <th style={{ width: 100 }} className="num">仕入単価</th>
                  <th style={{ width: 100 }} className="num">原価</th>
                  <th style={{ width: 100 }} className="num">粗利</th>
                  <th style={{ width: 65 }} className="num">粗利率</th>
                  {editable && <th style={{ width: 40 }} />}
                </tr>
              </thead>
              <tbody>
                {q.lines.length === 0 ? (
                  <tr><td className="empty" colSpan={13}>明細がありません。</td></tr>
                ) : q.lines.map((l, i) => (
                  <tr key={i}>
                    <td className="center">{i + 1}</td>
                    <td><input className="cell" value={l.itemName ?? ''} disabled={!editable}
                      onChange={(e) => setLine(i, 'itemName', e.target.value)} /></td>
                    <td className="num"><input className="cell num" type="number" value={l.quantity} disabled={!editable}
                      onChange={(e) => setLine(i, 'quantity', Number(e.target.value) || 0)} /></td>
                    <td><input className="cell" value={l.unitName ?? ''} disabled={!editable}
                      onChange={(e) => setLine(i, 'unitName', e.target.value)} /></td>
                    <td className="num"><input className="cell num" type="number" value={l.unitPrice} disabled={!editable}
                      onChange={(e) => setLine(i, 'unitPrice', Number(e.target.value) || 0)} /></td>
                    <td className="num">{money(l.amount)}</td>
                    <td>
                      <select className="cell" value={l.taxCode ?? ''} disabled={!editable}
                        onChange={(e) => setLine(i, 'taxCode', e.target.value)}>
                        {(lookups?.taxes ?? []).map((t) => (
                          <option key={t.taxCode} value={t.taxCode}>{t.taxName}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select className="cell" value={l.supplierPartnerCode ?? ''} disabled={!editable}
                        onChange={(e) => setLine(i, 'supplierPartnerCode', e.target.value || null)}>
                        <option value="">指定しない</option>
                        {(lookups?.partners ?? []).map((p) => (
                          <option key={p.partnerCode} value={p.partnerCode}>{p.partnerName}</option>
                        ))}
                      </select>
                    </td>
                    <td className="num"><input className="cell num" type="number" value={l.costUnitPrice} disabled={!editable}
                      onChange={(e) => setLine(i, 'costUnitPrice', Number(e.target.value) || 0)} /></td>
                    <td className="num">{money(l.costNetAmount)}</td>
                    <td className={`num ${l.grossProfit < 0 ? 'minus' : ''}`}>{money(l.grossProfit)}</td>
                    <td className={`num ${l.marginRate < 0 ? 'minus' : ''}`}>{percent(l.marginRate ?? 0)}</td>
                    {editable && (
                      <td className="center">
                        <button
                          type="button" className="btn small"
                          onClick={() => setQ((x) => ({ ...x, lines: x.lines.filter((_, j) => j !== i) }))}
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

          <StatRow style={{ marginTop: 10 }}>
            <Stat label="売価 (税込)" value={q.amount} />
            <Stat label="売価 (税抜)" value={q.netAmount} />
            <Stat label="原価 (税抜)" value={q.costNetAmount} />
            <Stat label="粗利" value={q.grossProfit} />
            <Stat label="粗利率" value={q.marginRate} format="percent" />
          </StatRow>
        </Card>

        {q.status === 'ACCEPTED' && (
          <Card title="発注・請求への展開">
            <Toolbar note="発注は仕入先ごとに分かれます。">
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => act.run(async () => {
                  const saved = await api.post(`/api/sales/quotations/${q.salesQuotationId}/orders`);
                  setExpandResult(`発注 ${saved.length} 件を作成しました (${saved.map((o) => o.orderNo).join(', ')})`);
                })}
              >
                発注を作成
              </button>
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => act.run(async () => {
                  const draftInv = await api.get(`/api/sales/quotations/${q.salesQuotationId}/invoice`);
                  const saved = await api.post('/api/sales/invoices', draftInv);
                  setExpandResult(`請求書 ${saved.invoiceNo} を作成しました (未発行)`);
                })}
              >
                請求書を作成
              </button>
            </Toolbar>

            {expandResult && <NoteBox title="作成しました">{expandResult}</NoteBox>}

            {linked.data && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <DataGrid
                  rows={linked.data.orders} rowKey={(r) => r.id} empty="発注はまだありません。"
                  columns={[
                    { key: 'no', header: '発注番号', width: 135 },
                    { key: 'statusName', header: '状態', width: 80 },
                    { key: 'amount', header: '金額', width: 110, align: 'num', format: 'money' },
                  ]}
                />
                <DataGrid
                  rows={linked.data.invoices} rowKey={(r) => r.id} empty="請求書はまだありません。"
                  columns={[
                    { key: 'no', header: '請求番号', width: 140 },
                    { key: 'statusName', header: '状態', width: 80 },
                    { key: 'amount', header: '金額', width: 110, align: 'num', format: 'money' },
                  ]}
                />
              </div>
            )}
          </Card>
        )}

        <TextInput label="備考" value={q.remarks ?? ''} onChange={set('remarks')} disabled={!editable} />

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

      {reasonFor && (
        <ReasonModal
          title={reasonFor === 'accept' ? '受注' : '失注'}
          message={reasonFor === 'accept'
            ? (q.isExpired ? '有効期限が切れています。受注する理由を入力してください。' : 'メモがあれば入力してください。')
            : '失注の理由を入力してください。次の見積の材料になります。'}
          required={reasonFor === 'lose' || !!q.isExpired}
          confirmLabel={reasonFor === 'accept' ? '受注する' : '失注にする'}
          onClose={() => setReasonFor(null)}
          onConfirm={(reason) => {
            const path = reasonFor;
            setReasonFor(null);
            call(path, path === 'accept' ? { note: reason } : { reason });
          }}
        />
      )}
    </>
  );
}

function emptyLine(lookups, deptCode) {
  return {
    productCode: null, itemName: '', spec: '', quantity: 1, unitName: '式',
    unitPrice: 0, taxCode: (lookups?.taxes ?? [])[0]?.taxCode ?? '',
    supplierPartnerCode: null, costUnitPrice: 0,
    accountCode: '4120', deptCode, remarks: '',
    amount: 0, taxAmount: 0, netAmount: 0,
    costAmount: 0, costTaxAmount: 0, costNetAmount: 0, grossProfit: 0, marginRate: 0,
  };
}
