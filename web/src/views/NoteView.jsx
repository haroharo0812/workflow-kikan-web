/**
 * 手形・債権管理。
 *
 * 受取手形・支払手形・でんさい・ファクタリングを 1 枚ずつ管理する。
 * 左に一覧、右に選んだ 1 枚の中身と、そこで行える操作を出す。
 *
 * 操作は状態によって変わる。保有中のものだけが動かせて、
 * 決済・裏書・割引が済んだものは記録を見るだけになる。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import { downloadCsv } from '../lib/csv.js';
import { ReportOutputButtons } from '../components/ReportOutput.jsx';
import { money, today } from '../lib/format.js';
import {
  Card, DataGrid, DateInput, ErrorText, Loading, Modal, NumberInput, PageHead,
  Select, StatusBadge, Stat, StatRow, TextArea, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

/** 状態ごとの色分け。保有中だけを目立たせる。 */
const TONE = {
  HELD: 'info', SETTLED: 'ok', DISHONORED: 'danger',
  ENDORSED: 'muted', DISCOUNTED: 'muted', FACTORED: 'muted', CANCELED: 'muted',
};

export default function NoteView() {
  const [filter, setFilter] = useState({
    noteKind: '', instrumentType: '', status: '', partnerCode: '',
    dueFrom: '', dueTo: '', keyword: '', openOnly: false,
  });
  const [applied, setApplied] = useState({ ...filter });
  const [selectedId, setSelectedId] = useState(null);
  const [dialog, setDialog] = useState(null);   // { mode, note }

  const { data: options } = useAsync(() => api.get('/api/finance/notes/options'), []);
  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);

  const list = useAsync(
    () => api.get(`/api/finance/notes${qs(applied)}`), [JSON.stringify(applied)]);

  const detail = useAsync(
    () => (selectedId ? api.get(`/api/finance/notes/${selectedId}`) : Promise.resolve(null)),
    [selectedId]);

  const act = useAction(async () => { await list.reload(); await detail.reload(); });

  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));
  const rows = list.data ?? [];
  const note = detail.data;

  /*--- 合計。保有中のものだけを数える (決済済みは資金繰りに関係しない) ---*/
  const held = rows.filter((r) => r.status === 'HELD');
  const totalIn = held.filter((r) => r.noteKind === 'RECEIVABLE')
    .reduce((t, r) => t + r.amount, 0);
  const totalOut = held.filter((r) => r.noteKind === 'PAYABLE')
    .reduce((t, r) => t + r.amount, 0);

  const partners = (lookups?.partners ?? []).map((p) => ({
    value: p.partnerCode, label: `${p.partnerCode} ${p.partnerName}`,
  }));
  const bankAccounts = (lookups?.accounts ?? [])
    .filter((a) => ['1110', '1120', '1130'].includes(a.accountCode))
    .map((a) => ({ value: a.accountCode, label: `${a.accountCode} ${a.accountName}` }));

  const canAct = note?.status === 'HELD';

  return (
    <>
      <PageHead
        title="手形・債権管理"
        description="受取手形・支払手形・でんさい・ファクタリングを 1 枚ずつ管理します。期日までの動きはすべて記録に残ります。"
      />

      <StatRow>
        <Stat label="保有している受取" value={totalIn} />
        <Stat label="振り出した支払" value={totalOut} />
        <Stat label="差引" value={totalIn - totalOut} />
        <Stat label="保有枚数" value={held.length} format="qty" unit="枚" />
      </StatRow>

      <div className="filters" style={{ marginBottom: 12 }}>
        <Select
          label="区分" value={filter.noteKind} onChange={set('noteKind')} empty="すべて"
          options={options?.kinds ?? []}
        />
        <Select
          label="種類" value={filter.instrumentType} onChange={set('instrumentType')} empty="すべて"
          options={options?.instruments ?? []}
        />
        <Select
          label="状態" value={filter.status} onChange={set('status')} empty="すべて"
          options={options?.statuses ?? []}
        />
        <Select
          label="取引先" value={filter.partnerCode} onChange={set('partnerCode')} empty="すべて"
          options={partners}
        />
        <DateInput label="期日 (から)" value={filter.dueFrom} onChange={set('dueFrom')} />
        <DateInput label="期日 (まで)" value={filter.dueTo} onChange={set('dueTo')} />
        <TextInput label="キーワード" value={filter.keyword} onChange={set('keyword')} />
        <button type="button" className="btn primary" onClick={() => setApplied({ ...filter })}>
          検索
        </button>
      </div>

      <Toolbar note={`${rows.length} 枚`}>
        <button type="button" className="btn primary"
          onClick={() => setDialog({ mode: 'receive' })}>
          受取を登録
        </button>
        <button type="button" className="btn"
          onClick={() => setDialog({ mode: 'issue' })}>
          振出を登録
        </button>
        <button
          type="button" className="btn" disabled={!rows.length}
          onClick={() => downloadCsv('手形・債権', rows, [
            { key: 'noteNo', header: '番号' },
            { key: 'kindName', header: '区分' },
            { key: 'instrumentName', header: '種類' },
            { key: 'partnerName', header: '取引先' },
            { key: 'draftNo', header: '手形番号' },
            { key: 'issueDate', header: '振出日' },
            { key: 'dueDate', header: '期日' },
            { key: 'amount', header: '金額' },
            { key: 'statusName', header: '状態' },
          ])}
        >
          CSV出力
        </button>
        <ReportOutputButtons
          reportKey="rep.note"
          title="手形・債権一覧"
          rows={rows}
          fields={{
            NoteNo: 'noteNo',
            Kind: 'kindName',
            Instrument: 'instrumentName',
            Partner: 'partnerName',
            DraftNo: 'draftNo',
            IssueDate: 'issueDate',
            DueDate: 'dueDate',
            Amount: 'amount',
            Status: 'statusName',
          }}
        />
      </Toolbar>

      <ErrorText>{list.error || act.error}</ErrorText>

      <div className="two-pane">
        <div className="pane-left">
          {list.loading ? <Loading /> : (
            <DataGrid
              rows={rows}
              rowKey={(r) => r.noteId}
              selectedKey={selectedId}
              onSelect={(r) => setSelectedId(r.noteId)}
              maxHeight="58vh"
              columns={[
                { key: 'noteNo', header: '番号', width: 140 },
                { key: 'kindName', header: '区分', width: 56 },
                { key: 'instrumentName', header: '種類', width: 100 },
                { key: 'partnerName', header: '取引先', width: 170 },
                { key: 'dueDate', header: '期日', width: 100 },
                { key: 'amount', header: '金額', width: 120, align: 'num', format: 'money' },
                {
                  key: 'statusName', header: '状態', width: 90,
                  render: (r) => (
                    <StatusBadge status={r.status} label={r.statusName} tone={TONE[r.status]} />
                  ),
                },
              ]}
              empty="この条件に当てはまる証書はありません。"
            />
          )}
        </div>

        <div className="pane-right">
          {!note ? (
            <Card title="内容">
              <p className="muted">左の一覧から 1 枚選んでください。</p>
            </Card>
          ) : (
            <>
              <Card title={`${note.noteNo}　${note.kindName}${note.instrumentName}`}>
                <dl className="kv">
                  <dt>取引先</dt><dd>{note.partnerName}</dd>
                  <dt>金額</dt><dd className="num">{money(note.amount)} 円</dd>
                  <dt>振出日</dt><dd>{note.issueDate}</dd>
                  <dt>支払期日</dt><dd><b>{note.dueDate}</b></dd>
                  <dt>状態</dt>
                  <dd><StatusBadge status={note.status} label={note.statusName} tone={TONE[note.status]} /></dd>
                  {note.draftNo && (<><dt>手形番号</dt><dd>{note.draftNo}</dd></>)}
                  {note.drawerName && (<><dt>振出人</dt><dd>{note.drawerName}</dd></>)}
                  {note.payerBankName && (
                    <><dt>支払場所</dt><dd>{note.payerBankName} {note.payerBranchName}</dd></>
                  )}
                  <dt>計上科目</dt><dd>{note.custodyAccountCode} {note.custodyAccountName}</dd>
                  {note.journalNo && (<><dt>発生仕訳</dt><dd>{note.journalNo}</dd></>)}
                  {note.settledDate && (<><dt>決済日</dt><dd>{note.settledDate}</dd></>)}
                  {note.remarks && (<><dt>備考</dt><dd>{note.remarks}</dd></>)}
                </dl>
              </Card>

              {canAct && (
                <Card title="この証書に対する操作">
                  <div className="btnrow">
                    <button type="button" className="btn primary" disabled={act.busy}
                      onClick={() => setDialog({ mode: 'settle', note })}>
                      決済
                    </button>
                    {note.noteKind === 'RECEIVABLE' && (
                      <>
                        <button type="button" className="btn" disabled={act.busy}
                          onClick={() => setDialog({ mode: 'discount', note })}>
                          割引
                        </button>
                        <button type="button" className="btn" disabled={act.busy}
                          onClick={() => setDialog({ mode: 'endorse', note })}>
                          裏書譲渡
                        </button>
                        <button type="button" className="btn" disabled={act.busy}
                          onClick={() => setDialog({ mode: 'factor', note })}>
                          ファクタリング
                        </button>
                        <button type="button" className="btn danger" disabled={act.busy}
                          onClick={() => setDialog({ mode: 'dishonor', note })}>
                          不渡
                        </button>
                      </>
                    )}
                    <button type="button" className="btn" disabled={act.busy}
                      onClick={() => setDialog({ mode: 'jump', note })}>
                      期日の延期
                    </button>
                    <button type="button" className="btn danger" disabled={act.busy}
                      onClick={() => act.run(
                        () => api.post(`/api/finance/notes/${note.noteId}/cancel`, {}),
                        { confirmMessage: 'この証書を取り消します。発生の仕訳は赤伝で戻り、消し込みも元に戻ります。よろしいですか。' })}>
                      取り消し
                    </button>
                  </div>
                </Card>
              )}

              {!canAct && (
                <WarnBox title="この証書はもう動かせません">
                  状態が「{note.statusName}」のため、操作はできません。
                  直す必要がある場合は、仕訳を手で入れて調整してください。
                </WarnBox>
              )}

              {note.applications.length > 0 && (
                <Card title="消し込んだ請求書・債務">
                  <DataGrid
                    rows={note.applications}
                    rowKey={(r) => r.noteAppId}
                    columns={[
                      { key: 'targetNo', header: '伝票番号', width: 150 },
                      { key: 'targetDueDate', header: '元の期日', width: 100 },
                      { key: 'appliedAmount', header: '充当額', width: 120, align: 'num', format: 'money' },
                      { key: 'targetTitle', header: '内容' },
                    ]}
                  />
                </Card>
              )}

              <Card title="これまでの動き">
                <DataGrid
                  rows={note.events}
                  rowKey={(r) => r.noteEventId}
                  columns={[
                    { key: 'eventDate', header: '日付', width: 100 },
                    { key: 'eventTypeName', header: 'できごと', width: 100 },
                    { key: 'amount', header: '金額', width: 110, align: 'num', format: 'money' },
                    { key: 'feeAmount', header: '手数料', width: 100, align: 'num', format: 'money' },
                    { key: 'counterPartnerName', header: '相手先', width: 140 },
                    { key: 'journalNo', header: '仕訳', width: 140 },
                    { key: 'remarks', header: '備考' },
                  ]}
                  empty="まだ動きはありません。"
                />
              </Card>
            </>
          )}
        </div>
      </div>

      {dialog && (
        <NoteDialog
          {...dialog}
          options={options}
          partners={partners}
          bankAccounts={bankAccounts}
          busy={act.busy}
          onClose={() => setDialog(null)}
          onDone={async (id) => {
            setDialog(null);
            if (id) setSelectedId(id);
            await list.reload();
            await detail.reload();
          }}
        />
      )}
    </>
  );
}

/*============================================================
 * 入力のダイアログ
 *
 * やることごとに聞く内容が違うだけで、流れは同じなので 1 つにまとめる。
 *==========================================================*/

const TITLES = {
  receive: '受取の登録', issue: '振出の登録',
  settle: '決済', discount: '割引', endorse: '裏書譲渡',
  factor: 'ファクタリング (債権譲渡)', dishonor: '不渡', jump: '期日の延期',
};

function NoteDialog({ mode, note, options, partners, bankAccounts, onClose, onDone }) {
  const isNew = mode === 'receive' || mode === 'issue';
  const isReceive = mode === 'receive';

  const [form, setForm] = useState(() => ({
    instrumentType: 'BILL',
    partnerCode: '',
    draftNo: '',
    issueDate: today(),
    dueDate: '',
    amount: 0,
    drawerName: '',
    payerBankName: '',
    payerBranchName: '',
    eventDate: today(),
    newDueDate: '',
    bankAccountCode: bankAccounts[0]?.value ?? '',
    counterPartnerCode: '',
    feeAmount: 0,
    payableId: '',
    remarks: '',
  }));
  const [picked, setPicked] = useState({});   // 消し込む相手 : id → 金額
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  /*--- 消し込む相手 (新規のときだけ) ---*/
  const targets = useAsync(() => {
    if (!isNew) return Promise.resolve([]);
    const path = isReceive ? 'open-invoices' : 'open-payables';
    return api.get(`/api/finance/notes/${path}${qs({ partnerCode: form.partnerCode })}`);
  }, [isNew, isReceive, form.partnerCode]);

  const targetRows = targets.data ?? [];
  const pickedTotal = Object.values(picked).reduce((t, v) => t + (Number(v) || 0), 0);

  /*--- 裏書のときに選ぶ債務 ---*/
  const payables = useAsync(
    () => (mode === 'endorse'
      ? api.get(`/api/finance/notes/open-payables${qs({ partnerCode: form.counterPartnerCode })}`)
      : Promise.resolve([])),
    [mode, form.counterPartnerCode]);

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      let result;
      if (isNew) {
        const applications = Object.entries(picked)
          .filter(([, v]) => Number(v) > 0)
          .map(([id, v]) => ({ targetId: Number(id), appliedAmount: Number(v) }));

        result = await api.post(`/api/finance/notes/${mode}`, {
          ...form, amount: Number(form.amount), applications,
        });
      } else {
        result = await api.post(`/api/finance/notes/${note.noteId}/${mode}`, {
          eventDate: form.eventDate,
          bankAccountCode: form.bankAccountCode || undefined,
          counterPartnerCode: form.counterPartnerCode || undefined,
          payableId: form.payableId ? Number(form.payableId) : undefined,
          feeAmount: Number(form.feeAmount) || 0,
          newDueDate: form.newDueDate || undefined,
          remarks: form.remarks || undefined,
        });
      }
      onDone(result?.noteId);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={TITLES[mode]}
      onClose={onClose}
      width={isNew ? 'min(980px, 94vw)' : 'min(560px, 94vw)'}
      footer={(
        <>
          <ErrorText>{error}</ErrorText>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>やめる</button>
          <button type="button" className="btn primary" onClick={submit} disabled={busy}>
            {busy ? '処理しています ...' : '実行'}
          </button>
        </>
      )}
    >
      {isNew ? (
        <>
          <div className="formgrid">
            <Select
              label="種類" value={form.instrumentType} onChange={set('instrumentType')}
              options={options?.instruments ?? []}
            />
            <Select
              label={isReceive ? '振出人 (得意先)' : '受取人 (仕入先)'}
              value={form.partnerCode} onChange={set('partnerCode')} empty="選んでください"
              options={partners}
            />
            <TextInput label="手形番号・記録番号" value={form.draftNo} onChange={set('draftNo')} />
            <DateInput label={isReceive ? '受取日' : '振出日'} value={form.issueDate} onChange={set('issueDate')} />
            <DateInput label="支払期日" value={form.dueDate} onChange={set('dueDate')} />
            <NumberInput label="金額" value={form.amount} onChange={set('amount')} />
            {isReceive && (
              <>
                <TextInput label="振出人名" value={form.drawerName} onChange={set('drawerName')} />
                <TextInput label="支払銀行" value={form.payerBankName} onChange={set('payerBankName')} />
                <TextInput label="支店" value={form.payerBranchName} onChange={set('payerBranchName')} />
              </>
            )}
          </div>
          <TextArea label="備考" value={form.remarks} onChange={set('remarks')} rows={2} />

          <h4>{isReceive ? '消し込む請求書' : '消し込む債務'}</h4>
          <p className="muted">
            充当する額を入れてください。合計 <b>{money(pickedTotal)}</b> 円
            {Number(form.amount) > 0 && ` / 券面 ${money(Number(form.amount))} 円`}
          </p>
          {targets.loading ? <Loading /> : (
            <DataGrid
              rows={targetRows}
              rowKey={(r) => r.invoiceId ?? r.payableId}
              maxHeight="30vh"
              columns={[
                { key: isReceive ? 'invoiceNo' : 'payableNo', header: '伝票番号', width: 150 },
                { key: 'partnerName', header: '取引先', width: 160 },
                { key: 'dueDate', header: '期日', width: 100 },
                { key: 'outstanding', header: '残額', width: 120, align: 'num', format: 'money' },
                {
                  key: 'pick', header: '充当額', width: 140,
                  render: (r) => {
                    const id = r.invoiceId ?? r.payableId;
                    return (
                      <input
                        type="number" className="cellinput" value={picked[id] ?? ''}
                        placeholder="0"
                        onChange={(e) => setPicked((p) => ({ ...p, [id]: e.target.value }))}
                      />
                    );
                  },
                },
              ]}
              empty="消し込める伝票がありません。"
            />
          )}
        </>
      ) : (
        <div className="formgrid">
          <DateInput label="日付" value={form.eventDate} onChange={set('eventDate')} />

          {['settle', 'discount', 'factor'].includes(mode) && (
            <Select
              label="入出金の口座" value={form.bankAccountCode} onChange={set('bankAccountCode')}
              options={bankAccounts}
            />
          )}

          {['discount', 'factor'].includes(mode) && (
            <NumberInput
              label={mode === 'discount' ? '割引料' : '手数料'}
              value={form.feeAmount} onChange={set('feeAmount')}
            />
          )}

          {['endorse', 'factor'].includes(mode) && (
            <Select
              label={mode === 'endorse' ? '裏書の相手先' : '譲渡先'}
              value={form.counterPartnerCode} onChange={set('counterPartnerCode')}
              empty="選んでください" options={partners}
            />
          )}

          {mode === 'endorse' && (
            <Select
              label="消し込む債務 (任意)" value={form.payableId} onChange={set('payableId')}
              empty="消し込まない"
              options={(payables.data ?? []).map((p) => ({
                value: String(p.payableId),
                label: `${p.payableNo} ${p.dueDate} ${money(p.outstanding)}円`,
              }))}
            />
          )}

          {mode === 'jump' && (
            <DateInput label="新しい期日" value={form.newDueDate} onChange={set('newDueDate')} />
          )}

          <TextArea label="備考" value={form.remarks} onChange={set('remarks')} rows={2} />
        </div>
      )}
    </Modal>
  );
}
