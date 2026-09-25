/**
 * 請求管理。
 *
 * 発行すると売上と売掛金が計上される。入金で消し込むと状態が進む。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { date, money, percent } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import { ReportOutputButtons } from '../components/ReportOutput.jsx';
import {
  Card, CheckBox, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead,
  ReasonModal, Select, Stat, StatRow, StatusBadge, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function InvoiceView() {
  const { user } = useSession();

  const [filter, setFilter] = useState({
    from: '', to: '', status: '', partnerCode: '', keyword: '', openOnly: false, overdueOnly: false,
  });
  const [editing, setEditing] = useState(null);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(() => api.get('/api/sales/invoices' + qs(filter)), [filter]);

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));
  const open = rows.filter((r) => r.isOpen);

  return (
    <>
      <PageHead
        title="請求管理"
        description="発行すると売上と売掛金を計上します。入金で消し込むと「入金済」になります。"
      />

      {!user.isAccountingStaff && (
        <WarnBox title="発行は経理担当者のみ">
          請求書の作成・編集はできますが、発行は経理担当者と管理者だけが行えます。
        </WarnBox>
      )}

      <StatRow>
        <Stat label="表示中" value={rows.length} format="qty" unit="件" />
        <Stat label="請求額" value={rows.reduce((s, r) => s + r.amount, 0)} />
        <Stat label="未入金" value={open.reduce((s, r) => s + r.outstandingAmount, 0)} />
        <Stat label="期日超過" value={rows.filter((r) => r.isOverdue).length} format="qty" unit="件" />
      </StatRow>

      <Toolbar note="行をダブルクリックすると内容を開きます。">
        <DateInput label="請求日 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="請求日 (まで)" value={filter.to} onChange={set('to')} />
        <Select
          label="状態" value={filter.status} onChange={set('status')} empty="すべて"
          options={[
            { value: 'DRAFT', label: '未発行' },
            { value: 'ISSUED', label: '発行済' },
            { value: 'PARTIAL', label: '一部入金' },
            { value: 'PAID', label: '入金済' },
            { value: 'CANCELED', label: '取消' },
          ]}
        />
        <Select
          label="得意先" value={filter.partnerCode} onChange={set('partnerCode')} empty="すべて"
          options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
        />
        <TextInput label="キーワード" value={filter.keyword} onChange={set('keyword')} />
        <CheckBox label="未入金だけ" checked={filter.openOnly} onChange={set('openOnly')} />
        <CheckBox label="期日超過だけ" checked={filter.overdueOnly} onChange={set('overdueOnly')} />
        <button
          type="button" className="btn primary"
          onClick={async () => setEditing({ draft: await api.get('/api/sales/invoices/new') })}
        >
          請求書を作成
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('請求一覧', rows, [
            { header: '請求番号', key: 'invoiceNo' },
            { header: '得意先', key: 'partnerName' },
            { header: '件名', key: 'title' },
            { header: '請求日', key: 'invoiceDate' },
            { header: '入金期日', key: 'dueDate' },
            { header: '請求額', key: 'amount' },
            { header: '入金済', key: 'receivedAmount' },
            { header: '残額', key: 'outstandingAmount' },
            { header: '状態', key: 'statusName' },
          ])}
        >
          CSV
        </button>
        <ReportOutputButtons
          reportKey="rep.invoice"
          title="請求一覧"
          rows={rows}
          fields={{
            InvoiceNo: 'invoiceNo',
            Partner: 'partnerName',
            Title: 'title',
            InvoiceDate: 'invoiceDate',
            DueDate: 'dueDate',
            Amount: 'amount',
            Received: 'receivedAmount',
            Outstanding: 'outstandingAmount',
            Status: 'statusName',
          }}
        />
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.invoiceId}
          onActivate={(r) => setEditing({ invoiceId: r.invoiceId })}
          maxHeight="56vh"
          empty="条件に合う請求書がありません。"
          columns={[
            { key: 'invoiceNo', header: '請求番号', width: 140 },
            { key: 'partnerName', header: '得意先', width: 150 },
            { key: 'title', header: '件名' },
            { key: 'invoiceDate', header: '請求日', width: 95, format: 'date' },
            {
              key: 'dueDate', header: '入金期日', width: 100,
              render: (r) => <span className={r.isOverdue ? 'minus' : ''}>{date(r.dueDate)}</span>,
            },
            { key: 'amount', header: '請求額', width: 115, align: 'num', format: 'money' },
            { key: 'outstandingAmount', header: '残額', width: 110, align: 'num', format: 'money' },
            {
              key: 'status', header: '状態', width: 85,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
            { key: 'journalNo', header: '仕訳番号', width: 130 },
          ]}
        />
      )}

      {editing && (
        <InvoiceModal
          invoiceId={editing.invoiceId}
          draft={editing.draft}
          lookups={lookups}
          canIssue={user.isAccountingStaff}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

function InvoiceModal({ invoiceId, draft, lookups, canIssue, onClose, onChanged }) {
  const [inv, setInv] = useState(draft ?? null);
  const [issues, setIssues] = useState([]);
  const [reasonFor, setReasonFor] = useState(null);
  const [preview, setPreview] = useState(null);

  const loaded = useAsync(
    () => (invoiceId ? api.get(`/api/sales/invoices/${invoiceId}`).then((d) => { setInv(d); return d; })
      : Promise.resolve(null)),
    [invoiceId]);

  const act = useAction(async () => { await onChanged(); });

  if (invoiceId && (loaded.loading || !inv)) {
    return <Modal title="請求書" onClose={onClose}><Loading /></Modal>;
  }

  const editable = !inv.invoiceId || inv.isEditable;
  const set = (k) => (v) => setInv((x) => ({ ...x, [k]: v }));

  /** 得意先を変えたら、支払条件から入金期日を引き直す。 */
  const setPartner = (partnerCode) => act.run(async () => {
    const r = await api.get('/api/sales/invoices/due-date' + qs({ partnerCode, invoiceDate: inv.invoiceDate }));
    setInv((x) => ({ ...x, partnerCode, dueDate: r.dueDate }));
  });

  const recalc = () => act.run(async () => {
    const r = await api.post('/api/sales/invoices/validate', inv);
    setInv((x) => ({ ...x, ...r.invoice }));
    setIssues(r.issues);
  });

  const save = () => act.run(async () => {
    const saved = inv.invoiceId
      ? await api.put(`/api/sales/invoices/${inv.invoiceId}`, inv)
      : await api.post('/api/sales/invoices', inv);
    setInv(saved);
    setIssues([]);
  });

  const setLine = (i, k, v) => setInv((x) => ({
    ...x, lines: x.lines.map((l, j) => (i === j ? { ...l, [k]: v } : l)),
  }));

  const errors = issues.filter((i) => i.isError);
  const warns = issues.filter((i) => !i.isError);

  return (
    <>
      <Modal
        title={inv.invoiceNo ? `請求書 ${inv.invoiceNo}` : '請求書の作成'}
        onClose={onClose}
        width={1080}
        footer={(
          <>
            <button type="button" className="btn" onClick={onClose}>閉じる</button>
            {editable && (
              <>
                <button type="button" className="btn" disabled={act.busy} onClick={recalc}>金額を計算</button>
                <button type="button" className="btn primary" disabled={act.busy} onClick={save}>保存</button>
              </>
            )}
            {inv.invoiceId > 0 && inv.status === 'DRAFT' && (
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => act.run(async () => {
                  setPreview(await api.get(`/api/sales/invoices/${inv.invoiceId}/journal-preview`));
                })}
              >
                仕訳を確認
              </button>
            )}
            {canIssue && inv.invoiceId > 0 && inv.status === 'DRAFT' && (
              <button
                type="button" className="btn primary" disabled={act.busy}
                onClick={() => act.run(
                  async () => setInv(await api.post(`/api/sales/invoices/${inv.invoiceId}/issue`, {})),
                  { confirmMessage: '発行すると売上と売掛金が計上されます。よろしいですか。' })}
              >
                発行する
              </button>
            )}
            {canIssue && inv.isOpen && (
              <button type="button" className="btn" disabled={act.busy} onClick={() => setReasonFor('cancel-issue')}>
                発行取消
              </button>
            )}
            {inv.invoiceId > 0 && inv.status === 'DRAFT' && (
              <button type="button" className="btn danger" disabled={act.busy} onClick={() => setReasonFor('cancel')}>
                取消
              </button>
            )}
          </>
        )}
      >
        {inv.status !== 'DRAFT' && inv.issuedByName && (
          <NoteBox title={`${inv.statusName}`}>
            {inv.issuedByName} が {date(inv.issuedAt)} に発行しました。仕訳 {inv.journalNo}。
            入金済 {money(inv.receivedAmount)} 円 ／ 残額 {money(inv.outstandingAmount)} 円。
          </NoteBox>
        )}

        <div className="formgrid" style={{ marginBottom: 12 }}>
          <TextInput label="件名" value={inv.title} onChange={set('title')} disabled={!editable} />
          <Select
            label="得意先" value={inv.partnerCode} onChange={setPartner} empty="選んでください"
            disabled={!editable}
            options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
          />
          <Select
            label="部門" value={inv.deptCode} onChange={set('deptCode')} disabled={!editable}
            options={(lookups?.departments ?? [])
              .filter((d) => d.deptCode !== '*')
              .map((d) => ({ value: d.deptCode, label: d.deptName }))}
          />
          <DateInput label="請求日 (計上日)" value={inv.invoiceDate} onChange={set('invoiceDate')} disabled={!editable} />
          <DateInput label="入金期日" value={inv.dueDate} onChange={set('dueDate')} disabled={!editable} />
          <DateInput label="対象期間 (から)" value={inv.periodFrom ?? ''} onChange={set('periodFrom')} disabled={!editable} />
          <DateInput label="対象期間 (まで)" value={inv.periodTo ?? ''} onChange={set('periodTo')} disabled={!editable} />
          <TextInput label="元の販売見積" value={inv.salesQuoteNo ?? ''} readOnly />
        </div>

        <Card title="明細">
          {editable && (
            <Toolbar>
              <button
                type="button" className="btn"
                onClick={() => setInv((x) => ({ ...x, lines: [...x.lines, emptyLine(lookups, x.deptCode)] }))}
              >
                行を追加
              </button>
            </Toolbar>
          )}

          <div className="gridwrap" style={{ maxHeight: '36vh' }}>
            <table className="grid">
              <thead>
                <tr>
                  <th style={{ width: 30 }}>行</th>
                  <th style={{ width: 200 }}>品名</th>
                  <th style={{ width: 70 }} className="num">数量</th>
                  <th style={{ width: 50 }}>単位</th>
                  <th style={{ width: 105 }} className="num">単価 (税込)</th>
                  <th style={{ width: 110 }} className="num">金額</th>
                  <th style={{ width: 170 }}>売上科目</th>
                  <th style={{ width: 90 }}>税区分</th>
                  <th style={{ width: 100 }} className="num">仕入単価</th>
                  {editable && <th style={{ width: 40 }} />}
                </tr>
              </thead>
              <tbody>
                {inv.lines.length === 0 ? (
                  <tr><td className="empty" colSpan={10}>明細がありません。</td></tr>
                ) : inv.lines.map((l, i) => (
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
                      <select className="cell" value={l.accountCode ?? ''} disabled={!editable}
                        onChange={(e) => setLine(i, 'accountCode', e.target.value)}>
                        <option value="">選んでください</option>
                        {(lookups?.accounts ?? []).map((a) => (
                          <option key={a.accountCode} value={a.accountCode}>{a.accountCode} {a.accountName}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select className="cell" value={l.taxCode ?? ''} disabled={!editable}
                        onChange={(e) => setLine(i, 'taxCode', e.target.value)}>
                        {(lookups?.taxes ?? []).map((t) => (
                          <option key={t.taxCode} value={t.taxCode}>{t.taxName}</option>
                        ))}
                      </select>
                    </td>
                    <td className="num"><input className="cell num" type="number" value={l.costUnitPrice ?? 0} disabled={!editable}
                      onChange={(e) => setLine(i, 'costUnitPrice', Number(e.target.value) || 0)} /></td>
                    {editable && (
                      <td className="center">
                        <button
                          type="button" className="btn small"
                          onClick={() => setInv((x) => ({ ...x, lines: x.lines.filter((_, j) => j !== i) }))}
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
            <Stat label="請求額 (税込)" value={inv.amount} />
            <Stat label="うち消費税" value={inv.taxAmount} />
            {inv.hasCost && <Stat label="粗利" value={inv.grossProfit} />}
            {inv.hasCost && <Stat label="粗利率" value={inv.marginRate} format="percent" />}
          </StatRow>
        </Card>

        {preview && (
          <Card title="発行で起票される仕訳">
            <DataGrid
              rows={preview.lines}
              rowKey={(l, i) => i}
              columns={[
                { key: 'drCr', header: '貸借', width: 50, align: 'center', render: (l) => (l.drCr === 'D' ? '借' : '貸') },
                { key: 'accountName', header: '勘定科目', width: 190, render: (l) => `${l.accountCode} ${l.accountName}` },
                { key: 'deptCode', header: '部門', width: 70 },
                { key: 'amount', header: '金額', width: 115, align: 'num', format: 'money' },
                { key: 'description', header: '摘要' },
              ]}
            />
            <div style={{ marginTop: 8, textAlign: 'right', fontFamily: 'var(--mono)' }}>
              借方 {money(preview.totalDebit)} ／ 貸方 {money(preview.totalCredit)}
            </div>
          </Card>
        )}

        <TextInput label="備考" value={inv.remarks ?? ''} onChange={set('remarks')} disabled={!editable} />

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
          title={reasonFor === 'cancel-issue' ? '発行の取消' : '請求の取消'}
          message="理由を入力してください。監査ログに残ります。"
          confirmLabel="実行"
          onClose={() => setReasonFor(null)}
          onConfirm={(reason) => {
            const path = reasonFor;
            setReasonFor(null);
            act.run(async () => {
              setInv(await api.post(`/api/sales/invoices/${inv.invoiceId}/${path}`, { reason }));
            });
          }}
        />
      )}
    </>
  );
}

function emptyLine(lookups, deptCode) {
  return {
    productCode: null, itemName: '', spec: '', quantity: 1, unitName: '式',
    unitPrice: 0, costUnitPrice: 0,
    accountCode: '', deptCode, taxCode: (lookups?.taxes ?? [])[0]?.taxCode ?? '',
    remarks: '', amount: 0, taxAmount: 0, netAmount: 0, costAmount: 0, costNetAmount: 0,
  };
}
