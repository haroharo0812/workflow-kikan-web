/**
 * 注文請書の管理。
 *
 * 発注書を送った記録を残し、請書が返ってくるまでを追う。
 * 期限を過ぎたものは上に出し、督促の記録を残せるようにする。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import { date, money, today } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, CheckBox, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead,
  ReasonModal, Select, Stat, StatRow, StatusBadge, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

const SEND_METHODS = [
  { value: 'MAIL', label: '郵送' },
  { value: 'EMAIL', label: 'メール' },
  { value: 'FAX', label: 'FAX' },
  { value: 'EDI', label: 'EDI' },
  { value: 'HANDOVER', label: '手渡し' },
];

export default function AcceptanceView() {
  const [filter, setFilter] = useState({ status: '', partnerCode: '', from: '', to: '', overdueOnly: false });
  const [openId, setOpenId] = useState(null);
  const [issuing, setIssuing] = useState(false);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(() => api.get('/api/construction/acceptances' + qs(filter)), [filter]);

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));
  const overdue = rows.filter((r) => r.isOverdue);

  return (
    <>
      <PageHead
        title="注文請書"
        description="発注書を送った記録を残し、請書が返るまでを追います。期限を過ぎたものは上に出ます。"
      />

      {overdue.length > 0 && (
        <WarnBox title={`返送期限を過ぎた請書が ${overdue.length} 件あります`}>
          {overdue.slice(0, 5).map((r) => `${r.orderNo} ${r.partnerName}`).join('、')}
          {overdue.length > 5 ? ' ほか' : ''}。督促の記録を残せます。
        </WarnBox>
      )}

      <StatRow>
        <Stat label="表示中" value={rows.length} format="qty" unit="件" />
        <Stat label="未受領" value={rows.filter((r) => r.status === 'WAITING').length} format="qty" unit="件" />
        <Stat label="期限超過" value={overdue.length} format="qty" unit="件" />
        <Stat label="金額に差あり" value={rows.filter((r) => r.hasAmountDiff).length} format="qty" unit="件" />
      </StatRow>

      <Toolbar note="行をダブルクリックすると内容を開きます。">
        <Select
          label="状態" value={filter.status} onChange={set('status')} empty="すべて"
          options={[
            { value: 'WAITING', label: '未受領' },
            { value: 'RECEIVED', label: '受領済' },
            { value: 'REJECTED', label: '差戻し' },
            { value: 'WAIVED', label: '省略' },
          ]}
        />
        <Select
          label="取引先" value={filter.partnerCode} onChange={set('partnerCode')} empty="すべて"
          options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
        />
        <DateInput label="発注日 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="発注日 (まで)" value={filter.to} onChange={set('to')} />
        <CheckBox label="期限超過だけ" checked={filter.overdueOnly} onChange={set('overdueOnly')} />
        <button type="button" className="btn primary" onClick={() => setIssuing(true)}>
          発注書の発行を記録
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('注文請書', rows, [
            { header: '発注番号', key: 'orderNo' },
            { header: '取引先', key: 'partnerName' },
            { header: '件名', key: 'orderTitle' },
            { header: '発注額', key: 'orderAmount' },
            { header: '送付方法', key: 'sendMethodName' },
            { header: '送付日', key: 'sentDate' },
            { header: '返送期限', key: 'dueDate' },
            { header: '受領日', key: 'receivedDate' },
            { header: '請書金額', key: 'acceptedAmount' },
            { header: '差額', key: 'amountDiff' },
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
          rowKey={(r) => r.acceptanceId}
          onActivate={(r) => setOpenId(r.acceptanceId)}
          maxHeight="58vh"
          empty="請書の記録がありません。"
          columns={[
            { key: 'orderNo', header: '発注番号', width: 140 },
            { key: 'partnerName', header: '取引先', width: 160 },
            { key: 'orderTitle', header: '件名' },
            { key: 'orderAmount', header: '発注額', width: 120, align: 'num', format: 'money' },
            { key: 'sendMethodName', header: '送付', width: 80 },
            { key: 'sentDate', header: '送付日', width: 95, format: 'date' },
            {
              key: 'dueDate', header: '返送期限', width: 100,
              render: (r) => <span className={r.isOverdue ? 'minus' : ''}>{date(r.dueDate)}</span>,
            },
            { key: 'receivedDate', header: '受領日', width: 95, format: 'date' },
            {
              key: 'amountDiff', header: '差額', width: 105, align: 'num',
              render: (r) => (r.hasAmountDiff
                ? <span className="minus">{money(r.amountDiff)}</span> : ''),
            },
            {
              key: 'reminderCount', header: '督促', width: 60, align: 'num',
              render: (r) => (r.reminderCount > 0 ? `${r.reminderCount}回` : ''),
            },
            {
              key: 'status', header: '状態', width: 80,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
          ]}
        />
      )}

      {issuing && (
        <IssueModal
          onClose={() => setIssuing(false)}
          onDone={async () => { setIssuing(false); await list.reload(); }}
        />
      )}

      {openId && (
        <AcceptanceModal
          acceptanceId={openId}
          onClose={() => setOpenId(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

/** 発注書を送った記録を残し、請書の受領待ちにする。 */
function IssueModal({ onClose, onDone }) {
  const [purchaseOrderId, setPurchaseOrderId] = useState('');
  const [sendMethod, setSendMethod] = useState('MAIL');
  const [sentDate, setSentDate] = useState(today());
  const [dueDate, setDueDate] = useState('');

  const orders = useAsync(() => api.get('/api/construction/acceptances/pending-orders'), []);
  const act = useAction();

  const selected = (orders.data ?? []).find((o) => String(o.purchaseOrderId) === String(purchaseOrderId));

  return (
    <Modal
      title="発注書の発行"
      onClose={onClose}
      width={760}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          {purchaseOrderId && (
            <button
              type="button" className="btn"
              onClick={() => window.open(`/api/construction/orders/${purchaseOrderId}/sheet`, '_blank', 'noopener')}
            >
              注文書を印刷
            </button>
          )}
          <button
            type="button" className="btn primary" disabled={act.busy || !purchaseOrderId}
            onClick={() => act.run(async () => {
              await api.post('/api/construction/acceptances/issue',
                { purchaseOrderId, sendMethod, sentDate, dueDate: dueDate || null });
              await onDone();
            })}
          >
            発行を記録
          </button>
        </>
      )}
    >
      <NoteBox title="返送期限">
        空欄のままにすると、システム設定の日数 (既定 14 日) を送付日に足した日になります。
      </NoteBox>

      <Toolbar>
        <Select
          label="発注" value={purchaseOrderId} onChange={setPurchaseOrderId} empty="選んでください"
          style={{ minWidth: 340 }}
          options={(orders.data ?? []).map((o) => ({
            value: String(o.purchaseOrderId),
            label: `${o.orderNo} ${o.partnerName} ${o.title} (${money(o.amount)}円)`,
          }))}
        />
        <Select label="送付方法" value={sendMethod} onChange={setSendMethod} options={SEND_METHODS} />
        <DateInput label="送付日" value={sentDate} onChange={setSentDate} />
        <DateInput label="返送期限" value={dueDate} onChange={setDueDate} />
      </Toolbar>

      {selected && (
        <Card title="選んだ発注">
          <dl className="kv">
            <dt>発注番号</dt><dd>{selected.orderNo}</dd>
            <dt>取引先</dt><dd>{selected.partnerName}</dd>
            <dt>件名</dt><dd>{selected.title}</dd>
            <dt>発注日</dt><dd>{date(selected.orderDate)}</dd>
            <dt>発注額</dt><dd className="num">{money(selected.amount)} 円</dd>
          </dl>
        </Card>
      )}

      {orders.loading ? <Loading /> : (orders.data ?? []).length === 0 && (
        <NoteBox title="対象の発注がありません">
          請書の管理を始めていない発注済みの発注がありません。先に発注を確定してください。
        </NoteBox>
      )}

      <ErrorText>{orders.error || act.error}</ErrorText>
    </Modal>
  );
}

function AcceptanceModal({ acceptanceId, onClose, onChanged }) {
  const [a, setA] = useState(null);
  const [receiving, setReceiving] = useState(false);
  const [reasonFor, setReasonFor] = useState(null);

  const loaded = useAsync(
    () => api.get(`/api/construction/acceptances/${acceptanceId}`).then((d) => { setA(d); return d; }),
    [acceptanceId]);

  const act = useAction(async () => { await onChanged(); });

  if (loaded.loading || !a) {
    return <Modal title="注文請書" onClose={onClose}><Loading /></Modal>;
  }

  const call = (path, body) => act.run(async () => {
    setA(await api.post(`/api/construction/acceptances/${acceptanceId}/${path}`, body));
  });

  return (
    <>
      <Modal
        title={`注文請書 ${a.orderNo}`}
        onClose={onClose}
        width={720}
        footer={(
          <>
            <button type="button" className="btn" onClick={onClose}>閉じる</button>
            <button
              type="button" className="btn"
              onClick={() => window.open(
                `/api/construction/orders/${a.purchaseOrderId}/sheet`, '_blank', 'noopener')}
            >
              注文書を印刷
            </button>
            {a.status === 'WAITING' && (
              <>
                <button type="button" className="btn primary" disabled={act.busy} onClick={() => setReceiving(true)}>
                  請書を受領
                </button>
                <button type="button" className="btn" disabled={act.busy} onClick={() => call('remind')}>
                  督促を記録
                </button>
                <button type="button" className="btn" disabled={act.busy} onClick={() => setReasonFor('waive')}>
                  省略する
                </button>
              </>
            )}
            {a.status !== 'REJECTED' && a.status !== 'WAIVED' && (
              <button type="button" className="btn" disabled={act.busy} onClick={() => setReasonFor('reject')}>
                差し戻す
              </button>
            )}
          </>
        )}
      >
        {a.isOverdue && (
          <WarnBox title="返送期限を過ぎています">
            期限 {date(a.dueDate)}。督促は {a.reminderCount} 回記録されています。
          </WarnBox>
        )}
        {a.hasAmountDiff && (
          <WarnBox title="請書の金額が発注額と違います">
            発注額 {money(a.orderAmount)} 円に対して請書 {money(a.acceptedAmount)} 円
            （差 {money(a.amountDiff)} 円）。内容を確認してください。
          </WarnBox>
        )}

        <dl className="kv">
          <dt>取引先</dt><dd>{a.partnerName}</dd>
          <dt>件名</dt><dd>{a.orderTitle}</dd>
          <dt>発注日 / 発注額</dt><dd className="num">{date(a.orderDate)} ／ {money(a.orderAmount)} 円</dd>
          <dt>送付</dt><dd>{a.sendMethodName} ({date(a.sentDate)})</dd>
          <dt>返送期限</dt><dd className={a.isOverdue ? 'minus' : ''}>{date(a.dueDate)}</dd>
          <dt>状態</dt><dd><StatusBadge status={a.status} label={a.statusName} /></dd>
          {a.receivedDate && (
            <>
              <dt>受領</dt>
              <dd>{date(a.receivedDate)} ({a.receiveMethodName}) ／ {money(a.acceptedAmount)} 円</dd>
            </>
          )}
          <dt>督促</dt>
          <dd>{a.reminderCount} 回{a.lastReminderAt ? ` (最終 ${date(a.lastReminderAt)})` : ''}</dd>
          {a.remarks && (<><dt>備考</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{a.remarks}</dd></>)}
        </dl>

        <ErrorText>{act.error}</ErrorText>
      </Modal>

      {receiving && (
        <ReceiveModal
          acceptance={a}
          onClose={() => setReceiving(false)}
          onDone={(updated) => { setReceiving(false); setA(updated); onChanged(); }}
        />
      )}

      {reasonFor && (
        <ReasonModal
          title={reasonFor === 'reject' ? '請書の差戻し' : '請書の省略'}
          message={reasonFor === 'reject'
            ? '金額違い・押印漏れなど、差し戻す理由を入力してください。'
            : '少額・継続取引など、請書を省略する理由を入力してください。'}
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

function ReceiveModal({ acceptance, onClose, onDone }) {
  const [receivedDate, setReceivedDate] = useState(today());
  const [receiveMethod, setReceiveMethod] = useState('MAIL');
  const [acceptedAmount, setAcceptedAmount] = useState(acceptance.orderAmount);
  const [remarks, setRemarks] = useState('');
  const act = useAction();

  const diff = Number(acceptedAmount) - acceptance.orderAmount;

  return (
    <Modal
      title="請書の受領"
      onClose={onClose}
      width={620}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(async () => {
              const updated = await api.post(
                `/api/construction/acceptances/${acceptance.acceptanceId}/receive`,
                { receivedDate, receiveMethod, acceptedAmount, remarks });
              onDone(updated);
            })}
          >
            受領を記録
          </button>
        </>
      )}
    >
      <div className="formgrid">
        <DateInput label="受領日" value={receivedDate} onChange={setReceivedDate} />
        <Select label="受領方法" value={receiveMethod} onChange={setReceiveMethod} options={SEND_METHODS} />
        <TextInput
          label="請書の金額" type="number" value={acceptedAmount}
          onChange={(v) => setAcceptedAmount(Number(v) || 0)}
        />
        <TextInput label="備考" value={remarks} onChange={setRemarks} />
      </div>

      {diff !== 0 && (
        <WarnBox title="発注額と違います">
          発注額 {money(acceptance.orderAmount)} 円との差は {money(diff)} 円です。
          記録は残せますが、内容を確認してください。
        </WarnBox>
      )}

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}
