/**
 * 発注管理。
 *
 * 見積 → 発注確定 → 検収 の流れを 1 画面で扱う。
 * 検収すると費用の仕訳が起票され、取引先への債務 (未払金) ができる。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { date, money, today } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, CheckBox, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead,
  ReasonModal, Select, Stat, StatRow, StatusBadge, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';
import { LineEditor } from '../components/LineEditor.jsx';

export default function PurchaseOrderView() {
  const { user } = useSession();
  const canBuy = user.isAccountingStaff;

  const [filter, setFilter] = useState({ from: '', to: '', status: '', partnerCode: '', keyword: '', mine: false });
  const [editing, setEditing] = useState(null);
  const [fromQuotation, setFromQuotation] = useState(false);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const { data: settings } = useAsync(() => api.get('/api/procurement/orders/settings'), []);
  const list = useAsync(() => api.get('/api/procurement/orders' + qs(filter)), [filter]);

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  return (
    <>
      <PageHead
        title="発注管理"
        description={`発注を確定し、届いたものを検収します。${settings
          ? `${money(settings.requestRequiredAmount)} 円以上の発注には承認済みの申請が必要です。` : ''}`}
      />

      {!canBuy && (
        <WarnBox title="参照のみ">
          発注確定・検収を行えるのは経理担当者と管理者だけです。下書きの作成と編集はできます。
        </WarnBox>
      )}

      <StatRow>
        <Stat label="表示中" value={rows.length} format="qty" unit="件" />
        <Stat label="発注残 (未検収)" value={rows.filter((r) => r.status === 'ORDERED').reduce((s, r) => s + r.amount, 0)} />
        <Stat label="検収済" value={rows.filter((r) => r.status === 'RECEIVED').length} format="qty" unit="件" />
        <Stat label="下書き" value={rows.filter((r) => r.status === 'DRAFT').length} format="qty" unit="件" />
      </StatRow>

      <Toolbar note="行をダブルクリックすると内容を開きます。">
        <DateInput label="発注日 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="発注日 (まで)" value={filter.to} onChange={set('to')} />
        <Select
          label="状態" value={filter.status} onChange={set('status')} empty="すべて"
          options={[
            { value: 'DRAFT', label: '未発注' },
            { value: 'ORDERED', label: '発注済' },
            { value: 'RECEIVED', label: '検収済' },
            { value: 'CANCELED', label: '取消' },
          ]}
        />
        <Select
          label="取引先" value={filter.partnerCode} onChange={set('partnerCode')} empty="すべて"
          options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
        />
        <TextInput label="キーワード" value={filter.keyword} onChange={set('keyword')} />
        <CheckBox label="自分の作成分だけ" checked={filter.mine} onChange={set('mine')} />
        <button type="button" className="btn primary" onClick={() => setEditing({ draft: emptyOrder(user) })}>
          発注を作成
        </button>
        <button type="button" className="btn" onClick={() => setFromQuotation(true)}>
          採用見積から作成
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('発注一覧', rows, [
            { header: '発注番号', key: 'orderNo' },
            { header: '取引先', key: 'partnerName' },
            { header: '件名', key: 'title' },
            { header: '発注日', key: 'orderDate' },
            { header: '納期', key: 'deliveryDate' },
            { header: '金額', key: 'amount' },
            { header: '状態', key: 'statusName' },
            { header: '検収日', key: 'receivedDate' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.purchaseOrderId}
          onActivate={(r) => setEditing({ purchaseOrderId: r.purchaseOrderId })}
          maxHeight="58vh"
          empty="条件に合う発注がありません。"
          columns={[
            { key: 'orderNo', header: '発注番号', width: 140 },
            { key: 'partnerName', header: '取引先', width: 150 },
            { key: 'title', header: '件名' },
            { key: 'deptName', header: '部門', width: 110 },
            { key: 'orderDate', header: '発注日', width: 95, format: 'date' },
            {
              key: 'deliveryDate', header: '納期', width: 100,
              render: (r) => (r.deliveryDate
                ? (
                  <span className={r.status === 'ORDERED' && r.deliveryDate < today() ? 'minus' : ''}>
                    {date(r.deliveryDate)}
                  </span>
                )
                : ''),
            },
            { key: 'amount', header: '金額', width: 120, align: 'num', format: 'money' },
            {
              key: 'status', header: '状態', width: 80,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
            { key: 'journalNo', header: '仕訳番号', width: 130 },
          ]}
        />
      )}

      {editing && (
        <OrderModal
          purchaseOrderId={editing.purchaseOrderId}
          draft={editing.draft}
          lookups={lookups}
          canBuy={canBuy}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}

      {fromQuotation && (
        <PickQuotationModal
          onClose={() => setFromQuotation(false)}
          onPick={async (quotationId) => {
            const draft = await api.get(`/api/procurement/orders/from-quotation/${quotationId}`);
            setFromQuotation(false);
            setEditing({ draft });
          }}
        />
      )}
    </>
  );
}

/*============================================================
 * 発注の作成・編集・検収
 *==========================================================*/

function OrderModal({ purchaseOrderId, draft, lookups, canBuy, onClose, onChanged }) {
  const [o, setO] = useState(draft ?? null);
  const [issues, setIssues] = useState([]);
  const [receiving, setReceiving] = useState(false);
  const [reasonFor, setReasonFor] = useState(null);

  const loaded = useAsync(
    () => (purchaseOrderId
      ? api.get(`/api/procurement/orders/${purchaseOrderId}`).then((d) => { setO(d); return d; })
      : Promise.resolve(null)),
    [purchaseOrderId]);

  const act = useAction(async () => { await onChanged(); });

  if (purchaseOrderId && (loaded.loading || !o)) {
    return <Modal title="発注" onClose={onClose}><Loading /></Modal>;
  }

  const editable = !o.purchaseOrderId || o.isEditable;
  const set = (k) => (v) => setO((x) => ({ ...x, [k]: v }));

  const recalc = () => act.run(async () => {
    const r = await api.post('/api/procurement/orders/validate', o);
    setO((x) => ({ ...x, ...r.order }));
    setIssues(r.issues);
  });

  const save = () => act.run(async () => {
    const saved = o.purchaseOrderId
      ? await api.put(`/api/procurement/orders/${o.purchaseOrderId}`, o)
      : await api.post('/api/procurement/orders', o);
    setO(saved);
    setIssues([]);
  });

  const call = (path, body) => act.run(async () => {
    setO(await api.post(`/api/procurement/orders/${o.purchaseOrderId}/${path}`, body));
  });

  const errors = issues.filter((i) => i.isError);
  const warns = issues.filter((i) => !i.isError);

  return (
    <>
      <Modal
        title={o.orderNo ? `発注 ${o.orderNo}` : '発注の作成'}
        onClose={onClose}
        width={1060}
        footer={(
          <>
            <button type="button" className="btn" onClick={onClose}>閉じる</button>
            {editable && (
              <>
                <button type="button" className="btn" disabled={act.busy} onClick={recalc}>金額を計算</button>
                <button type="button" className="btn primary" disabled={act.busy} onClick={save}>保存</button>
              </>
            )}
            {canBuy && o.purchaseOrderId > 0 && o.status === 'DRAFT' && (
              <button
                type="button" className="btn primary" disabled={act.busy}
                onClick={() => act.run(
                  () => call('place'),
                  { confirmMessage: 'この発注を確定します。取引先へ発注する内容として記録されます。' })}
              >
                発注確定
              </button>
            )}
            {canBuy && o.status === 'ORDERED' && (
              <>
                <button type="button" className="btn primary" disabled={act.busy} onClick={() => setReceiving(true)}>
                  検収する
                </button>
                <button type="button" className="btn" disabled={act.busy} onClick={() => setReasonFor('withdraw')}>
                  発注取消
                </button>
              </>
            )}
            {canBuy && o.status === 'RECEIVED' && (
              <button type="button" className="btn" disabled={act.busy} onClick={() => setReasonFor('cancel-receipt')}>
                検収取消
              </button>
            )}
            {canBuy && o.purchaseOrderId > 0 && o.status === 'DRAFT' && (
              <button type="button" className="btn danger" disabled={act.busy} onClick={() => setReasonFor('cancel')}>
                取消
              </button>
            )}
          </>
        )}
      >
        {o.status === 'RECEIVED' && (
          <NoteBox title="検収済み">
            {date(o.receivedDate)} に {o.receivedByName} が検収しました。
            仕訳 {o.journalNo} ／ 債務 {o.payableNo}
            {o.receiptNote && <div>{o.receiptNote}</div>}
          </NoteBox>
        )}

        <div className="formgrid" style={{ marginBottom: 12 }}>
          <TextInput label="件名" value={o.title} onChange={set('title')} disabled={!editable} />
          <Select
            label="発注先" value={o.partnerCode} onChange={set('partnerCode')} empty="選んでください"
            disabled={!editable}
            options={(lookups?.partners ?? []).map((p) => ({
              value: p.partnerCode,
              label: p.partnerName + (p.hasInvoiceReg ? '' : ' (インボイス未登録)'),
            }))}
          />
          <Select
            label="部門" value={o.deptCode} onChange={set('deptCode')} disabled={!editable}
            options={(lookups?.departments ?? [])
              .filter((d) => d.deptCode !== '*')
              .map((d) => ({ value: d.deptCode, label: d.deptName }))}
          />
          <DateInput label="発注日" value={o.orderDate} onChange={set('orderDate')} disabled={!editable} />
          <DateInput label="納期" value={o.deliveryDate ?? ''} onChange={set('deliveryDate')} disabled={!editable} />
          <TextInput label="納入場所" value={o.deliveryPlace ?? ''} onChange={set('deliveryPlace')} disabled={!editable} />
          <TextInput label="支払条件" value={o.paymentTerms ?? ''} onChange={set('paymentTerms')} disabled={!editable} />
          <TextInput label="根拠" value={[o.requestNo, o.quotationNo, o.salesQuoteNo].filter(Boolean).join(' / ')} readOnly />
        </div>

        <Card title="明細">
          <LineEditor
            lines={o.lines}
            onChange={(lines) => setO((x) => ({ ...x, lines }))}
            readOnly={!editable}
            taxes={lookups?.taxes ?? []}
            accounts={lookups?.accounts ?? []}
            departments={(lookups?.departments ?? []).filter((d) => d.deptCode !== '*')}
            columns={['itemName', 'spec', 'quantity', 'unitName', 'unitPrice', 'accountCode', 'deptCode', 'taxCode']}
            newLine={() => newLine(lookups, o.deptCode)}
          />
          <div style={{ marginTop: 8, textAlign: 'right', fontFamily: 'var(--mono)' }}>
            税込 {money(o.amount)} 円 ／ 消費税 {money(o.taxAmount)} 円
            （控除可 {money(o.deductibleTax)} ／ 控除不可 {money(o.nonDeductibleTax)}）
          </div>
        </Card>

        <TextInput label="備考" value={o.remarks ?? ''} onChange={set('remarks')} disabled={!editable} />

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

      {receiving && (
        <ReceiveModal
          order={o}
          onClose={() => setReceiving(false)}
          onDone={async (updated) => { setReceiving(false); setO(updated); await onChanged(); }}
        />
      )}

      {reasonFor && (
        <ReasonModal
          title={{
            withdraw: '発注確定の取消', 'cancel-receipt': '検収の取消', cancel: '発注の取消',
          }[reasonFor]}
          message="理由を入力してください。監査ログに残ります。"
          confirmLabel="実行"
          onClose={() => setReasonFor(null)}
          onConfirm={(reason) => {
            const path = reasonFor;
            setReasonFor(null);
            call(path, { reason });
          }}
        />
      )}
    </>
  );
}

/** 検収。起票される仕訳を先に見せてから確定する。 */
function ReceiveModal({ order, onClose, onDone }) {
  const [receivedDate, setReceivedDate] = useState(today());
  const [note, setNote] = useState('');
  const [postJournal, setPostJournal] = useState(true);

  const preview = useAsync(
    () => api.get(`/api/procurement/orders/${order.purchaseOrderId}/receipt-preview` + qs({ receivedDate })),
    [receivedDate]);

  const act = useAction();

  return (
    <Modal
      title={`検収 : ${order.orderNo}`}
      onClose={onClose}
      width={880}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(async () => {
              const updated = await api.post(
                `/api/procurement/orders/${order.purchaseOrderId}/receive`,
                { receivedDate, note, postJournal });
              await onDone(updated);
            })}
          >
            検収する
          </button>
        </>
      )}
    >
      <Toolbar>
        <DateInput label="検収日 (計上日)" value={receivedDate} onChange={setReceivedDate} />
        <TextInput label="検収メモ" value={note} onChange={setNote} style={{ minWidth: 240 }} />
        <CheckBox label="検収と同時に転記する" checked={postJournal} onChange={setPostJournal} />
      </Toolbar>

      <NoteBox title="検収で行うこと">
        費用の仕訳を起票し、{order.partnerName} への債務 (未払金) {money(order.amount)} 円を登録します。
        支払期日は取引先の支払条件から決まります。
      </NoteBox>

      <Card title="起票される仕訳">
        {preview.loading ? <Loading /> : preview.data ? (
          <>
            <DataGrid
              rows={preview.data.lines}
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
              借方 {money(preview.data.totalDebit)} ／ 貸方 {money(preview.data.totalCredit)}
            </div>
          </>
        ) : <ErrorText>{preview.error}</ErrorText>}
      </Card>

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

/** 採用済みの見積から発注を起こす。 */
function PickQuotationModal({ onClose, onPick }) {
  const list = useAsync(() => api.get('/api/procurement/quotations' + qs({ status: 'ADOPTED' })), []);
  const act = useAction();

  return (
    <Modal title="採用した見積から発注を作成" onClose={onClose} width={860}
      footer={<button type="button" className="btn" onClick={onClose}>閉じる</button>}>
      {list.loading ? <Loading /> : (
        <DataGrid
          rows={list.data ?? []}
          rowKey={(r) => r.quotationId}
          onActivate={(r) => act.run(() => onPick(r.quotationId))}
          maxHeight={420}
          empty="採用済みの見積がありません。先に見積を採用してください。"
          columns={[
            { key: 'quotationNo', header: '見積番号', width: 145 },
            { key: 'partnerName', header: '取引先', width: 150 },
            { key: 'title', header: '件名' },
            { key: 'amount', header: '金額', width: 120, align: 'num', format: 'money' },
            { key: 'requestNo', header: '申請番号', width: 145 },
          ]}
        />
      )}
      <div style={{ marginTop: 8, color: 'var(--sub)', fontSize: 12.5 }}>
        行をダブルクリックすると、その見積の内容で発注の下書きを作ります。
      </div>
      <ErrorText>{list.error || act.error}</ErrorText>
    </Modal>
  );
}

function emptyOrder(user) {
  return {
    purchaseOrderId: 0, orderNo: '', requestId: null, quotationId: null, salesQuotationId: null,
    partnerCode: '', deptCode: user.deptCode, title: '', orderDate: today(),
    deliveryDate: '', deliveryPlace: '', paymentTerms: '', status: 'DRAFT', remarks: '',
    amount: 0, taxAmount: 0, netAmount: 0, deductibleTax: 0, nonDeductibleTax: 0,
    lines: [],
  };
}

function newLine(lookups, deptCode) {
  return {
    itemName: '', spec: '', quantity: 1, unitName: '式', unitPrice: 0,
    accountCode: '', deptCode, taxCode: (lookups?.taxes ?? [])[0]?.taxCode ?? '',
    amount: 0, taxAmount: 0, netAmount: 0, deductibleTax: 0, nonDeductibleTax: 0,
  };
}
