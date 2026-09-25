/**
 * 見積管理。
 *
 * 申請に対して取引先ごとの見積を登録し、比較して 1 件を採用する。
 * 採用すると、同じ申請の他の見積は自動的に不採用になる。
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

export default function QuotationView() {
  const { user } = useSession();

  const [filter, setFilter] = useState({ from: '', to: '', status: '', partnerCode: '', keyword: '', mine: false });
  const [editing, setEditing] = useState(null);
  const [compareRequestId, setCompareRequestId] = useState(null);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(() => api.get('/api/procurement/quotations' + qs(filter)), [filter]);

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  return (
    <>
      <PageHead
        title="見積管理"
        description="取引先から入手した見積を登録し、比較して採用します。採用した見積が発注の根拠になります。"
      />

      <StatRow>
        <Stat label="表示中" value={rows.length} format="qty" unit="件" />
        <Stat label="採用" value={rows.filter((r) => r.status === 'ADOPTED').length} format="qty" unit="件" />
        <Stat label="採用額の合計" value={rows.filter((r) => r.status === 'ADOPTED').reduce((s, r) => s + r.amount, 0)} />
        <Stat label="期限切れ" value={rows.filter((r) => r.isExpired && r.isEditable).length} format="qty" unit="件" />
      </StatRow>

      <Toolbar note="行をダブルクリックすると内容を開きます。">
        <DateInput label="見積日 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="見積日 (まで)" value={filter.to} onChange={set('to')} />
        <Select
          label="状態" value={filter.status} onChange={set('status')} empty="すべて"
          options={[
            { value: 'DRAFT', label: '下書き' },
            { value: 'RECEIVED', label: '入手済' },
            { value: 'ADOPTED', label: '採用' },
            { value: 'REJECTED', label: '不採用' },
          ]}
        />
        <Select
          label="取引先" value={filter.partnerCode} onChange={set('partnerCode')} empty="すべて"
          options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
        />
        <TextInput label="キーワード" value={filter.keyword} onChange={set('keyword')} />
        <CheckBox label="自分の登録分だけ" checked={filter.mine} onChange={set('mine')} />
        <button type="button" className="btn primary" onClick={() => setEditing({ isNew: true })}>
          見積を登録
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('見積一覧', rows, [
            { header: '見積番号', key: 'quotationNo' },
            { header: '取引先', key: 'partnerName' },
            { header: '件名', key: 'title' },
            { header: '見積日', key: 'quotationDate' },
            { header: '有効期限', key: 'validUntil' },
            { header: '金額', key: 'amount' },
            { header: '状態', key: 'statusName' },
            { header: '申請番号', key: 'requestNo' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.quotationId}
          onActivate={(r) => setEditing({ quotationId: r.quotationId })}
          maxHeight="60vh"
          empty="条件に合う見積がありません。"
          columns={[
            { key: 'quotationNo', header: '見積番号', width: 145 },
            { key: 'partnerName', header: '取引先', width: 150 },
            { key: 'title', header: '件名' },
            { key: 'quotationDate', header: '見積日', width: 95, format: 'date' },
            {
              key: 'validUntil', header: '有効期限', width: 110,
              render: (r) => (r.validUntil
                ? <span className={r.isExpired ? 'minus' : ''}>{date(r.validUntil)}</span>
                : ''),
            },
            { key: 'amount', header: '金額', width: 120, align: 'num', format: 'money' },
            {
              key: 'status', header: '状態', width: 80,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
            {
              key: 'requestNo', header: '申請', width: 145,
              render: (r) => (r.requestNo
                ? (
                  <button
                    type="button" className="btn small"
                    onClick={(e) => { e.stopPropagation(); setCompareRequestId(r.requestId); }}
                  >
                    {r.requestNo} 比較
                  </button>
                )
                : ''),
            },
          ]}
        />
      )}

      {editing && (
        <QuotationModal
          quotationId={editing.quotationId}
          lookups={lookups}
          canDecide={user.isAccountingStaff || ['MANAGER', 'EXECUTIVE', 'ADMIN'].includes(user.roleCode)}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}

      {compareRequestId && (
        <CompareModal requestId={compareRequestId} onClose={() => setCompareRequestId(null)} />
      )}
    </>
  );
}

/*============================================================
 * 見積の登録・編集
 *==========================================================*/

const EMPTY = {
  quotationId: 0, quotationNo: '', requestId: null, partnerCode: '', partnerQuoteNo: '',
  title: '', quotationDate: today(), validUntil: '', deliveryDays: null, paymentTerms: '',
  status: 'RECEIVED', remarks: '', amount: 0, taxAmount: 0, netAmount: 0, lines: [],
};

function QuotationModal({ quotationId, lookups, canDecide, onClose, onChanged }) {
  const [q, setQ] = useState(quotationId ? null : { ...EMPTY, lines: [newLine(lookups)] });
  const [issues, setIssues] = useState([]);
  const [rejecting, setRejecting] = useState(false);
  const [adopting, setAdopting] = useState(false);

  const loaded = useAsync(
    () => (quotationId
      ? api.get(`/api/procurement/quotations/${quotationId}`).then((d) => { setQ(d); return d; })
      : Promise.resolve(null)),
    [quotationId]);

  const act = useAction(async () => { await onChanged(); });

  if (quotationId && (loaded.loading || !q)) {
    return <Modal title="見積" onClose={onClose}><Loading /></Modal>;
  }

  const editable = q.quotationId === 0 || q.isEditable;
  const set = (k) => (v) => setQ((x) => ({ ...x, [k]: v }));

  /** 金額を確かめる。保存はせず、サーバー側の計算結果だけ受け取る。 */
  const recalc = () => act.run(async () => {
    const r = await api.post('/api/procurement/quotations/validate', q);
    setQ((x) => ({ ...x, ...r.quotation }));
    setIssues(r.issues);
  });

  const save = () => act.run(async () => {
    const saved = q.quotationId
      ? await api.put(`/api/procurement/quotations/${q.quotationId}`, q)
      : await api.post('/api/procurement/quotations', q);
    setQ(saved);
    setIssues([]);
  });

  const errors = issues.filter((i) => i.isError);
  const warns = issues.filter((i) => !i.isError);

  return (
    <>
      <Modal
        title={q.quotationNo ? `見積 ${q.quotationNo}` : '見積の登録'}
        onClose={onClose}
        width={1000}
        footer={(
          <>
            <button type="button" className="btn" onClick={onClose}>閉じる</button>
            {editable && (
              <>
                <button type="button" className="btn" disabled={act.busy} onClick={recalc}>
                  金額を計算
                </button>
                <button type="button" className="btn primary" disabled={act.busy} onClick={save}>
                  保存
                </button>
              </>
            )}
            {canDecide && q.quotationId > 0 && q.status !== 'ADOPTED' && (
              <button type="button" className="btn primary" disabled={act.busy} onClick={() => setAdopting(true)}>
                採用する
              </button>
            )}
            {canDecide && q.quotationId > 0 && q.status !== 'REJECTED' && (
              <button type="button" className="btn" disabled={act.busy} onClick={() => setRejecting(true)}>
                不採用にする
              </button>
            )}
            {canDecide && q.quotationId > 0 && !q.isEditable && (
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => act.run(async () => {
                  setQ(await api.post(`/api/procurement/quotations/${q.quotationId}/reset`));
                })}
              >
                判断を取消
              </button>
            )}
          </>
        )}
      >
        {!editable && (
          <NoteBox title={`状態 : ${q.statusName}`}>
            {q.decidedByName && `${q.decidedByName} が ${date(q.decidedAt)} に判断しました。`}
            {q.decisionReason && ` 理由 : ${q.decisionReason}`}
          </NoteBox>
        )}

        {q.isExpired && q.isEditable && (
          <WarnBox title="有効期限が切れています">
            {date(q.validUntil)} で期限切れです。採用する場合は理由の入力が必要です。
          </WarnBox>
        )}

        <div className="formgrid" style={{ marginBottom: 12 }}>
          <TextInput label="件名" value={q.title} onChange={set('title')} disabled={!editable} />
          <Select
            label="取引先" value={q.partnerCode} onChange={set('partnerCode')} empty="選んでください"
            disabled={!editable}
            options={(lookups?.partners ?? []).map((p) => ({
              value: p.partnerCode,
              label: p.partnerName + (p.hasInvoiceReg ? '' : ' (インボイス未登録)'),
            }))}
          />
          <TextInput
            label="先方の見積番号" value={q.partnerQuoteNo} onChange={set('partnerQuoteNo')}
            disabled={!editable}
          />
          <DateInput label="見積日" value={q.quotationDate} onChange={set('quotationDate')} disabled={!editable} />
          <DateInput label="有効期限" value={q.validUntil} onChange={set('validUntil')} disabled={!editable} />
          <TextInput
            label="納期 (日数)" type="number" value={q.deliveryDays ?? ''}
            onChange={(v) => set('deliveryDays')(v === '' ? null : Number(v))} disabled={!editable}
          />
          <TextInput label="支払条件" value={q.paymentTerms} onChange={set('paymentTerms')} disabled={!editable} />
          <Select
            label="紐づける申請" value={q.requestId ? String(q.requestId) : ''}
            onChange={(v) => set('requestId')(v ? Number(v) : null)} empty="紐づけない"
            disabled={!editable}
            options={q.requestNo ? [{ value: String(q.requestId), label: `${q.requestNo} ${q.requestTitle ?? ''}` }] : []}
          />
        </div>

        <Card title="明細">
          <LineEditor
            lines={q.lines}
            onChange={(lines) => setQ((x) => ({ ...x, lines }))}
            readOnly={!editable}
            taxes={lookups?.taxes ?? []}
            columns={['itemName', 'spec', 'quantity', 'unitName', 'unitPrice', 'taxCode', 'remarks']}
            newLine={() => newLine(lookups)}
          />
          <div style={{ marginTop: 8, textAlign: 'right', fontFamily: 'var(--mono)' }}>
            税込 {money(q.amount)} 円 ／ うち消費税 {money(q.taxAmount)} 円 ／ 税抜 {money(q.netAmount)} 円
          </div>
        </Card>

        <TextInput label="備考" value={q.remarks} onChange={set('remarks')} disabled={!editable} />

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

      {adopting && (
        <ReasonModal
          title="見積の採用"
          message={q.isExpired
            ? '有効期限が切れています。採用する理由を入力してください。'
            : 'この見積を採用します。同じ申請に紐づく他の見積は不採用になります。'}
          required={!!q.isExpired}
          confirmLabel="採用する"
          onClose={() => setAdopting(false)}
          onConfirm={(reason) => {
            setAdopting(false);
            act.run(async () => {
              setQ(await api.post(`/api/procurement/quotations/${q.quotationId}/adopt`, { reason }));
            });
          }}
        />
      )}

      {rejecting && (
        <ReasonModal
          title="見積の不採用"
          message="不採用にする理由を入力してください。"
          confirmLabel="不採用にする"
          onClose={() => setRejecting(false)}
          onConfirm={(reason) => {
            setRejecting(false);
            act.run(async () => {
              setQ(await api.post(`/api/procurement/quotations/${q.quotationId}/reject`, { reason }));
            });
          }}
        />
      )}
    </>
  );
}

/** 同じ申請の見積を並べて比べる。 */
function CompareModal({ requestId, onClose }) {
  const list = useAsync(() => api.get(`/api/procurement/quotations/by-request/${requestId}`), [requestId]);
  const rows = list.data ?? [];
  const min = rows.length > 0 ? Math.min(...rows.map((r) => r.amount)) : 0;

  return (
    <Modal title="見積の比較" onClose={onClose} width={860}
      footer={<button type="button" className="btn" onClick={onClose}>閉じる</button>}>
      {list.loading ? <Loading /> : (
        <>
          <NoteBox title={rows[0]?.requestNo ?? ''}>{rows[0]?.requestTitle ?? ''}</NoteBox>
          <DataGrid
            rows={rows}
            rowKey={(r) => r.quotationId}
            columns={[
              { key: 'quotationNo', header: '見積番号', width: 145 },
              { key: 'partnerName', header: '取引先', width: 160 },
              {
                key: 'amount', header: '金額', width: 130, align: 'num',
                render: (r) => (
                  <span style={r.amount === min ? { fontWeight: 700, color: 'var(--accent)' } : undefined}>
                    {money(r.amount)}
                  </span>
                ),
              },
              {
                key: 'diff', header: '最安との差', width: 120, align: 'num',
                render: (r) => (r.amount === min ? '—' : money(r.amount - min)),
              },
              { key: 'validUntil', header: '有効期限', width: 100, format: 'date' },
              { key: 'deliveryDays', header: '納期', width: 70, align: 'num',
                render: (r) => (r.deliveryDays ? `${r.deliveryDays}日` : '') },
              {
                key: 'status', header: '状態', width: 80,
                render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
              },
            ]}
          />
        </>
      )}
      <ErrorText>{list.error}</ErrorText>
    </Modal>
  );
}

function newLine(lookups) {
  return {
    itemName: '', spec: '', quantity: 1, unitName: '式', unitPrice: 0,
    taxCode: (lookups?.taxes ?? [])[0]?.taxCode ?? '', remarks: '',
    amount: 0, taxAmount: 0, netAmount: 0,
  };
}
