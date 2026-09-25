/**
 * ホーム。
 *
 * 「自分がいま何をすればよいか」だけを出す。
 * 数字は押せるようにして、そのまま担当の画面へ移れるようにする。
 */

import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync } from '../lib/useAsync.js';
import { money } from '../lib/format.js';
import { Card, ErrorText, Loading, NoteBox, PageHead } from '../components/ui.jsx';

export default function DashboardView() {
  const { user, company, visible } = useSession();
  const navigate = useNavigate();
  const { data, error, loading } = useAsync(() => api.get('/api/reports/dashboard'), []);

  if (loading) return <Loading />;
  if (error) return <ErrorText>{error}</ErrorText>;

  const d = data ?? {};

  /** 出す価値のあるものだけ並べる (0 件のものは出さない)。 */
  const tiles = [
    {
      key: 'approval', show: visible.has('approval'),
      label: '承認待ち (経費)', count: d.approvalWaitingCount, to: '/approval', tone: 'amber',
      hint: 'あなたの承認を待っています。',
    },
    {
      key: 'general', show: visible.has('approval'),
      label: '承認待ち (申請)', count: d.generalApprovalWaitingCount, to: '/approval', tone: 'amber',
      hint: 'あなたの承認を待っています。',
    },
    {
      key: 'returned', show: visible.has('expense.list'),
      label: '差戻し', count: d.myReturnedCount, to: '/expense', tone: 'red',
      hint: '直して出し直してください。',
    },
    {
      key: 'draft', show: visible.has('expense.list'),
      label: '作成中の経費申請', count: d.myDraftCount, to: '/expense', tone: 'gray',
      hint: 'まだ提出していません。',
    },
    {
      key: 'mypending', show: visible.has('expense.list'),
      label: '提出済み (承認待ち)', count: d.myPendingCount, to: '/expense', tone: 'blue',
      hint: '承認者の対応を待っています。',
    },
    {
      key: 'journalize', show: visible.has('acc.journalize'),
      label: '仕訳の起票待ち', count: d.unjournalizedCount, to: '/accounting/journalize', tone: 'amber',
      hint: `${money(d.unjournalizedAmount)} 円`,
    },
    {
      key: 'unposted', show: visible.has('acc.journal'),
      label: '未転記の仕訳', count: d.unpostedJournalCount, to: '/accounting/journal', tone: 'amber',
      hint: '転記すると帳票に反映されます。',
    },
    {
      key: 'payable', show: visible.has('acc.payable'),
      label: '未払いの債務', count: d.openPayableCount, to: '/accounting/payable', tone: 'blue',
      hint: `${money(d.openPayableAmount)} 円`,
    },
    {
      key: 'overdue', show: visible.has('acc.payable'),
      label: '支払期日を過ぎた債務', count: d.overduePayableCount, to: '/accounting/payable', tone: 'red',
      hint: '早めに支払ってください。',
    },
  ].filter((t) => t.show && Number(t.count) > 0);

  return (
    <>
      <PageHead
        title={`${user.userName} さん`}
        description={`${company.companyName} ／ ${d.currentPeriodLabel}`}
      />

      {tiles.length === 0 ? (
        <NoteBox title="対応することはありません">
          いま手を動かす必要のあるものはありません。左のメニューから各機能を開けます。
        </NoteBox>
      ) : (
        <div className="tile-row">
          {tiles.map((t) => (
            <button key={t.key} type="button" className={`tile ${t.tone}`} onClick={() => navigate(t.to)}>
              <div className="label">{t.label}</div>
              <div className="count">{t.count}<span>件</span></div>
              <div className="hint">{t.hint}</div>
            </button>
          ))}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 14 }}>
        <Card title="今期の経費">
          <dl className="kv">
            <dt>会計期間</dt><dd>{d.currentPeriodLabel}</dd>
            <dt>申請額 (却下・取消を除く)</dt><dd className="num">{money(d.monthExpenseAmount)} 円</dd>
          </dl>
        </Card>

        <Card title="支払の状況">
          <dl className="kv">
            <dt>未払いの債務</dt><dd className="num">{d.openPayableCount} 件 / {money(d.openPayableAmount)} 円</dd>
            <dt>期日超過</dt><dd className="num">{d.overduePayableCount} 件</dd>
            <dt>起票待ちの経費</dt><dd className="num">{d.unjournalizedCount} 件 / {money(d.unjournalizedAmount)} 円</dd>
          </dl>
        </Card>
      </div>
    </>
  );
}
