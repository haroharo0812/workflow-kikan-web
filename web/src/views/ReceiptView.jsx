/**
 * 入金管理。
 *
 * 得意先ごとに入金を登録し、未入金の請求書へ充当して売掛金を消し込む。
 * 充当先は期日の古い順に自動で割り当て、必要なら手で直す。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { date, money, today } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead,
  ReasonModal, Select, Stat, StatRow, StatusBadge, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function ReceiptView() {
  const { user } = useSession();
  const canEdit = user.isAccountingStaff;

  const [filter, setFilter] = useState({ from: '', to: '', status: '', partnerCode: '', keyword: '' });
  const [editing, setEditing] = useState(null);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(() => api.get('/api/sales/receipts' + qs(filter)), [filter]);

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  return (
    <>
      <PageHead
        title="入金管理"
        description="得意先からの入金を登録し、未入金の請求書へ充当して売掛金を消し込みます。"
      />

      {!canEdit && (
        <WarnBox title="参照のみ">
          入金の登録・確定を行えるのは経理担当者と管理者だけです。
        </WarnBox>
      )}

      <StatRow>
        <Stat label="表示中" value={rows.length} format="qty" unit="件" />
        <Stat label="入金額の合計" value={rows.reduce((s, r) => s + r.amount, 0)} />
        <Stat label="未確定" value={rows.filter((r) => r.status === 'DRAFT').length} format="qty" unit="件" />
      </StatRow>

      <Toolbar note="行をダブルクリックすると内容を開きます。">
        <DateInput label="入金日 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="入金日 (まで)" value={filter.to} onChange={set('to')} />
        <Select
          label="状態" value={filter.status} onChange={set('status')} empty="すべて"
          options={[{ value: 'DRAFT', label: '未確定' }, { value: 'CONFIRMED', label: '確定' }]}
        />
        <Select
          label="得意先" value={filter.partnerCode} onChange={set('partnerCode')} empty="すべて"
          options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
        />
        <TextInput label="キーワード" value={filter.keyword} onChange={set('keyword')} />
        {canEdit && (
          <button
            type="button" className="btn primary"
            onClick={async () => setEditing({ draft: await api.get('/api/sales/receipts/new') })}
          >
            入金を登録
          </button>
        )}
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('入金一覧', rows, [
            { header: '入金番号', key: 'receiptNo' },
            { header: '得意先', key: 'partnerName' },
            { header: '入金日', key: 'receiptDate' },
            { header: '入金口座', key: 'depositAccountName' },
            { header: '入金額', key: 'amount' },
            { header: '振込手数料', key: 'feeAmount' },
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
          rowKey={(r) => r.receiptId}
          onActivate={(r) => setEditing({ receiptId: r.receiptId })}
          maxHeight="60vh"
          empty="条件に合う入金がありません。"
          columns={[
            { key: 'receiptNo', header: '入金番号', width: 145 },
            { key: 'partnerName', header: '得意先', width: 170 },
            { key: 'receiptDate', header: '入金日', width: 100, format: 'date' },
            { key: 'depositAccountName', header: '入金口座', width: 140 },
            { key: 'amount', header: '入金額', width: 125, align: 'num', format: 'money' },
            { key: 'feeAmount', header: '振込手数料', width: 105, align: 'num', format: 'money' },
            {
              key: 'status', header: '状態', width: 80,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
            { key: 'journalNo', header: '仕訳番号', width: 130 },
            { key: 'remarks', header: '備考' },
          ]}
        />
      )}

      {editing && (
        <ReceiptModal
          receiptId={editing.receiptId}
          draft={editing.draft}
          lookups={lookups}
          canEdit={canEdit}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

function ReceiptModal({ receiptId, draft, lookups, canEdit, onClose, onChanged }) {
  const [r, setR] = useState(draft ?? null);
  const [issues, setIssues] = useState([]);
  const [preview, setPreview] = useState(null);
  const [canceling, setCanceling] = useState(false);

  const loaded = useAsync(
    () => (receiptId ? api.get(`/api/sales/receipts/${receiptId}`).then((d) => { setR(d); return d; })
      : Promise.resolve(null)),
    [receiptId]);

  const act = useAction(async () => { await onChanged(); });

  if (receiptId && (loaded.loading || !r)) {
    return <Modal title="入金" onClose={onClose}><Loading /></Modal>;
  }

  const editable = canEdit && (!r.receiptId || r.isEditable);
  const set = (k) => (v) => setR((x) => ({ ...x, [k]: v }));

  /** 得意先と入金額から、充当先の候補を引き直す。 */
  const loadCandidates = () => act.run(async () => {
    if (!r.partnerCode) return;
    const details = await api.get('/api/sales/receipts/candidates'
      + qs({ partnerCode: r.partnerCode, available: Number(r.amount) + Number(r.feeAmount) }));
    setR((x) => ({ ...x, details }));
  });

  const check = () => act.run(async () => {
    const res = await api.post('/api/sales/receipts/validate', r);
    setR((x) => ({ ...x, ...res.receipt }));
    setIssues(res.issues);
  });

  const save = () => act.run(async () => {
    const saved = r.receiptId
      ? await api.put(`/api/sales/receipts/${r.receiptId}`, r)
      : await api.post('/api/sales/receipts', r);
    setR(saved);
    setIssues([]);
  });

  const setDetail = (i, v) => setR((x) => ({
    ...x, details: x.details.map((d, j) => (i === j ? { ...d, appliedAmount: v } : d)),
  }));

  const appliedTotal = (r.details ?? []).reduce((s, d) => s + Number(d.appliedAmount ?? 0), 0);
  const available = Number(r.amount ?? 0) + Number(r.feeAmount ?? 0);
  const suspense = Math.max(0, available - appliedTotal);

  const errors = issues.filter((i) => i.isError);
  const warns = issues.filter((i) => !i.isError);

  // 預金・現金 (流動資産) から選ばせる
  const cashAccounts = (lookups?.accounts ?? []).filter(
    (a) => a.accountType === 1 && a.bsCategory === 'CA'
      && (a.accountName.includes('預金') || a.accountName.includes('現金')));

  return (
    <>
      <Modal
        title={r.receiptNo ? `入金 ${r.receiptNo}` : '入金の登録'}
        onClose={onClose}
        width={980}
        footer={(
          <>
            <button type="button" className="btn" onClick={onClose}>閉じる</button>
            {editable && (
              <>
                <button type="button" className="btn" disabled={act.busy} onClick={check}>内容を確認</button>
                <button
                  type="button" className="btn" disabled={act.busy}
                  onClick={() => act.run(async () => setPreview(await api.post('/api/sales/receipts/journal-preview', r)))}
                >
                  仕訳を確認
                </button>
                <button type="button" className="btn primary" disabled={act.busy} onClick={save}>保存</button>
              </>
            )}
            {canEdit && r.receiptId > 0 && r.status === 'DRAFT' && (
              <>
                <button
                  type="button" className="btn primary" disabled={act.busy}
                  onClick={() => act.run(
                    async () => setR(await api.post(`/api/sales/receipts/${r.receiptId}/confirm`, {})),
                    { confirmMessage: '確定すると売掛金が消し込まれ、仕訳が起票されます。よろしいですか。' })}
                >
                  確定する
                </button>
                <button
                  type="button" className="btn danger" disabled={act.busy}
                  onClick={() => act.run(
                    () => api.del(`/api/sales/receipts/${r.receiptId}`).then(onClose),
                    { confirmMessage: 'この入金を削除します。よろしいですか。' })}
                >
                  削除
                </button>
              </>
            )}
            {canEdit && r.status === 'CONFIRMED' && (
              <button type="button" className="btn" disabled={act.busy} onClick={() => setCanceling(true)}>
                確定取消
              </button>
            )}
          </>
        )}
      >
        {r.status === 'CONFIRMED' && (
          <NoteBox title="確定済み">
            {r.confirmedByName} が {date(r.confirmedAt)} に確定しました。仕訳 {r.journalNo}。
          </NoteBox>
        )}

        <div className="formgrid" style={{ marginBottom: 12 }}>
          <Select
            label="得意先" value={r.partnerCode} onChange={set('partnerCode')} empty="選んでください"
            disabled={!editable}
            options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
          />
          <DateInput label="入金日" value={r.receiptDate} onChange={set('receiptDate')} disabled={!editable} />
          <Select
            label="入金口座" value={r.depositAccountCode} onChange={set('depositAccountCode')}
            disabled={!editable}
            options={cashAccounts.map((a) => ({ value: a.accountCode, label: `${a.accountCode} ${a.accountName}` }))}
          />
          <TextInput
            label="入金額" type="number" value={r.amount}
            onChange={(v) => set('amount')(Number(v) || 0)} disabled={!editable}
          />
          <TextInput
            label="振込手数料 (先方が差し引いた額)" type="number" value={r.feeAmount}
            onChange={(v) => set('feeAmount')(Number(v) || 0)} disabled={!editable}
          />
          <TextInput label="備考" value={r.remarks ?? ''} onChange={set('remarks')} disabled={!editable} />
        </div>

        <Card title="充当先 (未入金の請求書)">
          {editable && (
            <Toolbar note="期日の古い順に、入金額を自動で割り当てます。">
              <button type="button" className="btn" disabled={act.busy || !r.partnerCode} onClick={loadCandidates}>
                候補を引き直す
              </button>
            </Toolbar>
          )}

          <div className="gridwrap" style={{ maxHeight: '36vh' }}>
            <table className="grid">
              <thead>
                <tr>
                  <th style={{ width: 140 }}>請求番号</th>
                  <th>件名</th>
                  <th style={{ width: 95 }}>請求日</th>
                  <th style={{ width: 95 }}>入金期日</th>
                  <th style={{ width: 115 }} className="num">請求額</th>
                  <th style={{ width: 110 }} className="num">入金済</th>
                  <th style={{ width: 115 }} className="num">充当額</th>
                  <th style={{ width: 110 }} className="num">充当後残</th>
                </tr>
              </thead>
              <tbody>
                {(r.details ?? []).length === 0 ? (
                  <tr><td className="empty" colSpan={8}>充当先がありません。得意先を選んで「候補を引き直す」を押してください。</td></tr>
                ) : r.details.map((d, i) => {
                  const remaining = d.invoiceAmount - d.alreadyReceived - Number(d.appliedAmount ?? 0);
                  const overdue = d.dueDate && d.dueDate < today();
                  return (
                    <tr key={d.invoiceId}>
                      <td>{d.invoiceNo}</td>
                      <td>{d.invoiceTitle}</td>
                      <td>{date(d.invoiceDate)}</td>
                      <td className={overdue ? 'minus' : ''}>{date(d.dueDate)}</td>
                      <td className="num">{money(d.invoiceAmount)}</td>
                      <td className="num">{money(d.alreadyReceived)}</td>
                      <td className="num">
                        {editable ? (
                          <input
                            className="cell num" type="number" value={d.appliedAmount}
                            onChange={(e) => setDetail(i, Number(e.target.value) || 0)}
                          />
                        ) : money(d.appliedAmount)}
                      </td>
                      <td className={`num ${remaining < 0 ? 'minus' : ''}`}>{money(remaining)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <StatRow style={{ marginTop: 10 }}>
            <Stat label="入金額 + 手数料" value={available} />
            <Stat label="充当額の合計" value={appliedTotal} />
            <Stat label="仮受金 (過入金)" value={suspense} />
          </StatRow>
        </Card>

        {preview && (
          <Card title="確定で起票される仕訳">
            <DataGrid
              rows={preview.lines}
              rowKey={(l, i) => i}
              columns={[
                { key: 'drCr', header: '貸借', width: 50, align: 'center', render: (l) => (l.drCr === 'D' ? '借' : '貸') },
                { key: 'accountName', header: '勘定科目', width: 190, render: (l) => `${l.accountCode} ${l.accountName}` },
                { key: 'amount', header: '金額', width: 120, align: 'num', format: 'money' },
                { key: 'description', header: '摘要' },
              ]}
            />
            <div style={{ marginTop: 8, textAlign: 'right', fontFamily: 'var(--mono)' }}>
              借方 {money(preview.totalDebit)} ／ 貸方 {money(preview.totalCredit)}
            </div>
          </Card>
        )}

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

      {canceling && (
        <ReasonModal
          title="入金の確定取消"
          message="消込と仕訳を戻します。理由を入力してください。"
          confirmLabel="取り消す"
          onClose={() => setCanceling(false)}
          onConfirm={(reason) => {
            setCanceling(false);
            act.run(async () => {
              setR(await api.post(`/api/sales/receipts/${r.receiptId}/cancel-confirm`, { reason }));
            });
          }}
        />
      )}
    </>
  );
}
