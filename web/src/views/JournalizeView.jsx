/**
 * 経費の仕訳起票。
 *
 * 承認済みで未起票の申請を選び、仕訳の形を確かめてからまとめて起票する。
 * 起票と同時に、支払うべき債務 (未払金) も作られる。
 */

import { useState } from 'react';
import { api } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money, today } from '../lib/format.js';
import {
  Card, CheckBox, DataGrid, DateInput, ErrorText, Loading, NoteBox, PageHead,
  StatRow, Stat, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function JournalizeView() {
  const { user } = useSession();

  const [checked, setChecked] = useState(new Set());
  const [previewId, setPreviewId] = useState(null);
  const [journalDate, setJournalDate] = useState(today());
  const [postImmediately, setPostImmediately] = useState(true);
  const [result, setResult] = useState(null);

  const list = useAsync(() => api.get('/api/accounting/journalize/pending'), []);
  const preview = useAsync(
    () => (previewId
      ? api.get(`/api/accounting/journalize/${previewId}/preview?journalDate=${journalDate}`)
      : Promise.resolve(null)),
    [previewId, journalDate]);

  const act = useAction(async () => {
    await list.reload();
    setChecked(new Set());
    setPreviewId(null);
  });

  const rows = list.data ?? [];
  const canEdit = user.isAccountingStaff;

  const toggle = (id) => setChecked((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const toggleAll = () => setChecked((s) => (
    s.size === rows.length ? new Set() : new Set(rows.map((r) => r.requestId))));

  const journalize = () => act.run(async () => {
    const r = await api.post('/api/accounting/journalize', {
      requestIds: [...checked], journalDate, postImmediately,
    });
    setResult(r);
  });

  return (
    <>
      <PageHead
        title="経費の仕訳起票"
        description="承認済みで、まだ仕訳になっていない申請の一覧です。起票すると債務 (未払金) も作られます。"
      />

      {!canEdit && (
        <WarnBox title="参照のみ">
          起票できるのは経理担当者と管理者だけです。
        </WarnBox>
      )}

      <StatRow>
        <Stat label="起票待ち" value={rows.length} format="qty" unit="件" />
        <Stat label="金額の合計" value={rows.reduce((s, r) => s + r.totalAmount, 0)} />
        <Stat label="選択中" value={checked.size} format="qty" unit="件" />
      </StatRow>

      <Toolbar>
        <DateInput label="計上日" value={journalDate} onChange={setJournalDate} />
        <CheckBox label="起票と同時に転記する" checked={postImmediately} onChange={setPostImmediately} />
        <button
          type="button" className="btn primary"
          disabled={!canEdit || checked.size === 0 || act.busy}
          onClick={journalize}
        >
          選択分を起票
        </button>
        <button type="button" className="btn" onClick={toggleAll} disabled={rows.length === 0}>
          {checked.size === rows.length && rows.length > 0 ? '選択を解除' : 'すべて選択'}
        </button>
      </Toolbar>

      <ErrorText>{list.error || act.error}</ErrorText>

      {result && (
        <NoteBox title="起票しました">
          仕訳 {result.journalIds?.length ?? 0} 件を作成
          {result.posted ? `、うち ${result.posted.length} 件を転記` : ''}しました。
          {result.errors?.length > 0 && (
            <ul style={{ margin: '6px 0 0', paddingLeft: 20, color: 'var(--danger)' }}>
              {result.errors.map((e, i) => <li key={i}>{e}</li>)}
            </ul>
          )}
        </NoteBox>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 14 }}>
        <Card title="起票待ちの申請">
          {list.loading ? <Loading /> : (
            <div className="gridwrap" style={{ maxHeight: '55vh' }}>
              <table className="grid">
                <thead>
                  <tr>
                    <th style={{ width: 34 }}></th>
                    <th style={{ width: 135 }}>申請番号</th>
                    <th style={{ width: 95 }}>申請者</th>
                    <th>件名</th>
                    <th style={{ width: 95 }}>支払方法</th>
                    <th style={{ width: 105 }} className="num">金額</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr><td className="empty" colSpan={6}>起票待ちの申請はありません。</td></tr>
                  ) : rows.map((r) => (
                    <tr
                      key={r.requestId}
                      className={`selectable ${previewId === r.requestId ? 'selected' : ''}`}
                      onClick={() => setPreviewId(r.requestId)}
                    >
                      <td className="center">
                        <input
                          type="checkbox" checked={checked.has(r.requestId)} disabled={!canEdit}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => toggle(r.requestId)}
                        />
                      </td>
                      <td>{r.requestNo}</td>
                      <td>{r.applicantName}</td>
                      <td>{r.title}</td>
                      <td>{r.paymentMethodName}</td>
                      <td className="num">{money(r.totalAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="起票される仕訳">
          {!previewId ? (
            <div style={{ color: 'var(--sub)' }}>左の一覧から申請を選ぶと、仕訳の形が出ます。</div>
          ) : preview.loading ? <Loading /> : preview.data ? (
            <>
              <dl className="kv" style={{ marginBottom: 10 }}>
                <dt>計上日</dt><dd>{preview.data.journalDate?.replace(/-/g, '/')}</dd>
                <dt>摘要</dt><dd>{preview.data.description}</dd>
              </dl>
              <DataGrid
                rows={preview.data.lines}
                rowKey={(l, i) => i}
                columns={[
                  {
                    key: 'drCr', header: '貸借', width: 50, align: 'center',
                    render: (l) => (l.drCr === 'D' ? '借' : '貸'),
                  },
                  {
                    key: 'accountName', header: '勘定科目', width: 170,
                    render: (l) => `${l.accountCode} ${l.accountName}`,
                  },
                  { key: 'deptCode', header: '部門', width: 70 },
                  { key: 'amount', header: '金額', width: 105, align: 'num', format: 'money' },
                  { key: 'description', header: '摘要' },
                ]}
              />
              <div style={{ marginTop: 8, fontFamily: 'var(--mono)', textAlign: 'right' }}>
                借方 {money(preview.data.totalDebit)} ／ 貸方 {money(preview.data.totalCredit)}
              </div>
            </>
          ) : <ErrorText>{preview.error}</ErrorText>}
        </Card>
      </div>
    </>
  );
}
