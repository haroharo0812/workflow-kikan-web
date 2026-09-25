/**
 * 債務・支払管理。
 *
 * 左で「まだ払っていない債務」を選び、まとめて支払データにする。
 * 確定すると 借) 未払金 / 貸) 預金 の仕訳ができ、債務が消し込まれる。
 * 確定した支払は、全銀協フォーマットの振込データとして書き出せる。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { date, money, today } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead, Select,
  Stat, StatRow, StatusBadge, Tabs, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function PayableView() {
  const { user } = useSession();
  const canEdit = user.isAccountingStaff;

  const [tab, setTab] = useState('payable');

  return (
    <>
      <PageHead
        title="債務・支払管理"
        description="経費精算や発注の検収でできた未払金を、まとめて支払います。"
      />

      {!canEdit && (
        <WarnBox title="参照のみ">
          支払データを作れるのは経理担当者と管理者だけです。
        </WarnBox>
      )}

      <Tabs
        active={tab} onChange={setTab}
        tabs={[{ key: 'payable', label: '債務一覧' }, { key: 'payment', label: '支払データ' }]}
      />

      {tab === 'payable' ? <PayableTab canEdit={canEdit} /> : <PaymentTab canEdit={canEdit} />}
    </>
  );
}

/*============================================================
 * 債務
 *==========================================================*/

function PayableTab({ canEdit }) {
  const [status, setStatus] = useState('OPEN');
  const [dueTo, setDueTo] = useState('');
  const [checked, setChecked] = useState(new Set());
  const [creating, setCreating] = useState(false);

  const list = useAsync(
    () => api.get('/api/payment/payables' + qs({ status, dueTo })),
    [status, dueTo]);

  const rows = list.data ?? [];
  const selected = rows.filter((r) => checked.has(r.payableId));
  const selectedTotal = selected.reduce((s, r) => s + r.remaining, 0);

  const toggle = (id) => setChecked((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const payableRows = rows.filter((r) => r.status === 'OPEN' || r.status === 'PARTIAL');

  return (
    <>
      <StatRow>
        <Stat label="表示中" value={rows.length} format="qty" unit="件" />
        <Stat label="未払残高" value={rows.reduce((s, r) => s + r.remaining, 0)} />
        <Stat label="選択中" value={selected.length} format="qty" unit="件" />
        <Stat label="支払予定額" value={selectedTotal} />
      </StatRow>

      <Toolbar note="支払期日を過ぎたものは赤で出ます。">
        <Select
          label="状態" value={status} onChange={setStatus} empty="すべて"
          options={[
            { value: 'OPEN', label: '未払' },
            { value: 'PARTIAL', label: '一部支払' },
            { value: 'PAID', label: '支払済' },
          ]}
        />
        <DateInput label="支払期日 (まで)" value={dueTo} onChange={setDueTo} />
        <button
          type="button" className="btn primary"
          disabled={!canEdit || selected.length === 0}
          onClick={() => setCreating(true)}
        >
          選択分の支払データを作る
        </button>
        <button
          type="button" className="btn"
          onClick={() => setChecked(checked.size === payableRows.length
            ? new Set()
            : new Set(payableRows.map((r) => r.payableId)))}
          disabled={payableRows.length === 0}
        >
          {checked.size === payableRows.length && payableRows.length > 0 ? '選択を解除' : '未払をすべて選択'}
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('債務一覧', rows, [
            { header: '債務番号', key: 'payableNo' },
            { header: '支払先', key: 'payeeName' },
            { header: '科目', key: 'accountName' },
            { header: '支払期日', key: 'dueDate' },
            { header: '金額', key: 'amount' },
            { header: '支払済', key: 'paidAmount' },
            { header: '残額', key: 'remaining' },
            { header: '状態', key: 'statusName' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <div className="gridwrap" style={{ maxHeight: '62vh' }}>
          <table className="grid">
            <thead>
              <tr>
                <th style={{ width: 34 }} />
                <th style={{ width: 145 }}>債務番号</th>
                <th style={{ width: 130 }}>支払先</th>
                <th style={{ width: 120 }}>科目</th>
                <th>摘要</th>
                <th style={{ width: 95 }}>支払期日</th>
                <th className="num" style={{ width: 110 }}>金額</th>
                <th className="num" style={{ width: 110 }}>残額</th>
                <th style={{ width: 80 }}>状態</th>
                <th style={{ width: 70 }} className="center">口座</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td className="empty" colSpan={10}>対象の債務がありません。</td></tr>
              ) : rows.map((r) => {
                const overdue = r.remaining > 0 && r.dueDate && r.dueDate < today();
                return (
                  <tr key={r.payableId} className={checked.has(r.payableId) ? 'selected' : ''}>
                    <td className="center">
                      <input
                        type="checkbox" checked={checked.has(r.payableId)}
                        disabled={!canEdit || r.remaining <= 0}
                        onChange={() => toggle(r.payableId)}
                      />
                    </td>
                    <td>{r.payableNo}</td>
                    <td>{r.payeeName}</td>
                    <td>{r.accountName}</td>
                    <td title={r.description}>{r.description}</td>
                    <td className={overdue ? 'minus' : ''}>{date(r.dueDate)}</td>
                    <td className="num">{money(r.amount)}</td>
                    <td className="num">{money(r.remaining)}</td>
                    <td><StatusBadge status={r.status} label={r.statusName} /></td>
                    <td className="center" title={r.hasBankAccount ? '振込先が登録されています' : '振込先が未登録です'}>
                      {r.hasBankAccount ? '○' : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {creating && (
        <CreatePaymentModal
          payables={selected}
          onClose={() => setCreating(false)}
          onDone={async () => {
            setCreating(false);
            setChecked(new Set());
            await list.reload();
          }}
        />
      )}
    </>
  );
}

/** 支払データを作る。出金元の口座と支払日を決めるだけ。 */
function CreatePaymentModal({ payables, onClose, onDone }) {
  const [paymentDate, setPaymentDate] = useState(today());
  const [payFromAccount, setPayFromAccount] = useState('');
  const [remarks, setRemarks] = useState('');

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const act = useAction();

  // 預金・現金 (流動資産) から選ばせる
  const cashAccounts = (lookups?.accounts ?? [])
    .filter((a) => a.accountType === 1 && a.bsCategory === 'CA'
      && (a.accountName.includes('預金') || a.accountName.includes('現金')));

  const total = payables.reduce((s, p) => s + p.remaining, 0);
  const noBank = payables.filter((p) => !p.hasBankAccount);

  const save = () => act.run(async () => {
    await api.post('/api/payment/payments', {
      paymentDate, payFromAccount, remarks,
      payableIds: payables.map((p) => p.payableId),
    });
    await onDone();
  });

  return (
    <Modal
      title="支払データの作成"
      onClose={onClose}
      width={720}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary"
            disabled={act.busy || !payFromAccount} onClick={save}
          >
            作成する
          </button>
        </>
      )}
    >
      <Toolbar>
        <DateInput label="支払日" value={paymentDate} onChange={setPaymentDate} />
        <Select
          label="出金元の口座" value={payFromAccount} onChange={setPayFromAccount}
          empty="選んでください" style={{ minWidth: 220 }}
          options={cashAccounts.map((a) => ({ value: a.accountCode, label: `${a.accountCode} ${a.accountName}` }))}
        />
        <TextInput label="備考" value={remarks} onChange={setRemarks} style={{ minWidth: 200 }} />
      </Toolbar>

      <NoteBox title={`${payables.length} 件 / 合計 ${money(total)} 円`}>
        作成した時点ではまだ仕訳はできません。確定すると仕訳ができ、債務が消し込まれます。
      </NoteBox>

      {noBank.length > 0 && (
        <WarnBox title="振込先が未登録の支払先があります">
          {noBank.map((p) => p.payeeName).join('、')} は口座が未登録のため、
          全銀データには含まれません (支払データ自体は作れます)。
        </WarnBox>
      )}

      <DataGrid
        rows={payables}
        rowKey={(p) => p.payableId}
        maxHeight={260}
        columns={[
          { key: 'payableNo', header: '債務番号', width: 145 },
          { key: 'payeeName', header: '支払先', width: 130 },
          { key: 'dueDate', header: '支払期日', width: 95, format: 'date' },
          { key: 'remaining', header: '支払額', width: 110, align: 'num', format: 'money' },
        ]}
      />

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * 支払データ
 *==========================================================*/

function PaymentTab({ canEdit }) {
  const [from, setFrom] = useState(`${today().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today());
  const [openId, setOpenId] = useState(null);

  const list = useAsync(() => api.get('/api/payment/payments' + qs({ from, to })), [from, to]);
  const rows = list.data ?? [];

  return (
    <>
      <StatRow>
        <Stat label="支払件数" value={rows.length} format="qty" unit="件" />
        <Stat label="合計金額" value={rows.reduce((s, r) => s + r.totalAmount, 0)} />
        <Stat
          label="未確定" format="qty" unit="件"
          value={rows.filter((r) => r.status === 'DRAFT').length}
        />
      </StatRow>

      <Toolbar note="行をダブルクリックすると明細を開きます。">
        <DateInput label="支払日 (から)" value={from} onChange={setFrom} />
        <DateInput label="支払日 (まで)" value={to} onChange={setTo} />
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.paymentId}
          onActivate={(r) => setOpenId(r.paymentId)}
          maxHeight="62vh"
          empty="この期間の支払データはありません。"
          columns={[
            { key: 'paymentNo', header: '支払番号', width: 150 },
            { key: 'paymentDate', header: '支払日', width: 100, format: 'date' },
            { key: 'payFromAccountName', header: '出金元', width: 140 },
            { key: 'totalAmount', header: '金額', width: 130, align: 'num', format: 'money' },
            {
              key: 'status', header: '状態', width: 80,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
            { key: 'journalNo', header: '仕訳番号', width: 130 },
            { key: 'fbFileName', header: '全銀ファイル', width: 190 },
            { key: 'remarks', header: '備考' },
          ]}
        />
      )}

      {openId && (
        <PaymentModal
          paymentId={openId}
          canEdit={canEdit}
          onClose={() => setOpenId(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

/** 支払データの明細と、確定・削除・全銀出力。 */
function PaymentModal({ paymentId, canEdit, onClose, onChanged }) {
  const [fb, setFb] = useState(null);
  const pm = useAsync(() => api.get(`/api/payment/payments/${paymentId}`), [paymentId]);
  const act = useAction(async () => { await pm.reload(); await onChanged(); });

  const p = pm.data;
  const isDraft = p?.status === 'DRAFT';

  return (
    <Modal
      title={p ? `支払 ${p.paymentNo}` : '支払データ'}
      onClose={onClose}
      width={900}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
          {canEdit && isDraft && (
            <button
              type="button" className="btn danger" disabled={act.busy}
              onClick={() => act.run(
                () => api.del(`/api/payment/payments/${paymentId}`).then(onClose),
                { confirmMessage: 'この支払データを削除します。よろしいですか。' })}
            >
              削除
            </button>
          )}
          {canEdit && !isDraft && (
            <button
              type="button" className="btn" disabled={act.busy}
              onClick={() => act.run(async () => {
                setFb(await api.post(`/api/payment/payments/${paymentId}/zengin`));
              })}
            >
              全銀データを出力
            </button>
          )}
          {canEdit && isDraft && (
            <button
              type="button" className="btn primary" disabled={act.busy}
              onClick={() => act.run(
                () => api.post(`/api/payment/payments/${paymentId}/confirm`),
                { confirmMessage: '確定すると仕訳ができ、債務が消し込まれます。よろしいですか。' })}
            >
              確定する
            </button>
          )}
        </>
      )}
    >
      {pm.loading ? <Loading /> : !p ? <ErrorText>{pm.error}</ErrorText> : (
        <>
          <dl className="kv" style={{ marginBottom: 12 }}>
            <dt>支払日</dt><dd>{date(p.paymentDate)}</dd>
            <dt>出金元</dt><dd>{p.payFromAccount} {p.payFromAccountName}</dd>
            <dt>合計</dt><dd className="num">{money(p.totalAmount)} 円</dd>
            <dt>状態</dt><dd><StatusBadge status={p.status} label={p.statusName} /></dd>
            {p.journalNo && (<><dt>仕訳番号</dt><dd>{p.journalNo}</dd></>)}
            {p.fbFileName && (<><dt>全銀ファイル</dt><dd>{p.fbFileName}</dd></>)}
            {p.remarks && (<><dt>備考</dt><dd>{p.remarks}</dd></>)}
          </dl>

          <Card title="明細">
            <DataGrid
              rows={p.details}
              rowKey={(d) => d.paymentDetailId}
              maxHeight={300}
              columns={[
                { key: 'lineNo', header: '行', width: 40, align: 'num' },
                {
                  key: 'payableNo', header: '債務番号', width: 150,
                  render: (d) => d.payable?.payableNo ?? '',
                },
                {
                  key: 'payeeName', header: '支払先', width: 140,
                  render: (d) => d.payable?.payeeName ?? '',
                },
                {
                  key: 'sourceNo', header: '起点', width: 150,
                  render: (d) => d.payable?.sourceNo ?? '',
                },
                { key: 'amount', header: '支払額', width: 120, align: 'num', format: 'money' },
              ]}
            />
          </Card>

          {fb && (
            <NoteBox title={`全銀データを書き出しました : ${fb.fileName}`}>
              {fb.count} 件 / {money(fb.total)} 円。サーバーの出力フォルダに保存しました。
              {fb.warnings?.length > 0 && (
                <ul style={{ margin: '6px 0 0', paddingLeft: 20, color: 'var(--warning)' }}>
                  {fb.warnings.map((w, i) => <li key={i}>{w}</li>)}
                </ul>
              )}
            </NoteBox>
          )}

          <ErrorText>{act.error}</ErrorText>
        </>
      )}
    </Modal>
  );
}
