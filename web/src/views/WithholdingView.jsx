/**
 * 源泉徴収票。
 *
 * その年に確定した給与を社員ごとに集計して作る。
 * 一度確定した票は作り直しの対象から外れるため、
 * 年末調整をやり直したいときは作成前に給与側を直す。
 */

import { useState } from 'react';
import { api } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, ConfirmModal, DataGrid, ErrorText, Loading, Modal, NoteBox, PageHead,
  Select, Stat, StatRow, StatusBadge, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function WithholdingView() {
  const { user } = useSession();

  const [year, setYear] = useState('');
  const [viewing, setViewing] = useState(null);
  const [confirmCreate, setConfirmCreate] = useState(false);
  const [message, setMessage] = useState('');

  const { data: years, loading: yearsLoading } = useAsync(
    () => api.get('/api/hr/withholding/years'), []);

  const target = year || String(years?.[0]?.year ?? new Date().getFullYear());

  const list = useAsync(() => api.get(`/api/hr/withholding?year=${target}`), [target]);
  const act = useAction(async () => { await list.reload(); });

  const rows = list.data ?? [];
  const canEdit = ['ACCOUNTING', 'EXECUTIVE', 'ADMIN'].includes(user.roleCode);
  const drafts = rows.filter((r) => !r.isFixed);

  if (!canEdit) {
    return (
      <>
        <PageHead title="源泉徴収票" />
        <WarnBox title="この画面は開けません">
          源泉徴収票の作成・確定は経理・役員・システム管理者だけが行えます。
        </WarnBox>
      </>
    );
  }

  return (
    <>
      <PageHead
        title="源泉徴収票"
        description="その年に確定した給与を社員ごとに集計し、源泉徴収票を作ります。"
      />

      <NoteBox title="作り直しの範囲">
        確定していない票だけを作り直します。確定済みの票はそのまま残るため、
        作り直したい社員がいるときは、その票の確定を待ってから作成してください。
      </NoteBox>

      {message && <NoteBox title="実行しました">{message}</NoteBox>}

      <Toolbar note="行をダブルクリックすると、票の内容を見られます。">
        <Select
          label="対象年" value={target} onChange={setYear}
          options={(years ?? []).map((y) => ({
            value: String(y.year), label: `${y.year}年 (確定した給与 ${y.payrollCount} 件)`,
          }))}
        />
        <button
          type="button" className="btn primary" disabled={act.busy}
          onClick={() => setConfirmCreate(true)}
        >
          {target}年分を作成
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv(`源泉徴収票_${target}`, rows, [
            { header: '社員番号', key: 'employeeNo' },
            { header: '氏名', key: 'employeeName' },
            { header: '役職', key: 'positionName' },
            { header: '支払金額', key: 'paymentAmount' },
            { header: '給与所得控除後', key: 'incomeAfterDeduction' },
            { header: '社会保険料', key: 'socialInsurance' },
            { header: '所得控除の合計', key: 'deductionTotal' },
            { header: '源泉徴収税額', key: 'withholdingTax' },
            { header: '扶養親族', key: 'dependentCount' },
            { header: '状態', key: 'statusName' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error || act.error}</ErrorText>

      {yearsLoading || list.loading ? <Loading /> : (years ?? []).length === 0 ? (
        <Card>
          <div style={{ color: 'var(--sub)' }}>
            確定した給与がまだありません。給与計算の画面で確定してから作成してください。
          </div>
        </Card>
      ) : (
        <>
          <StatRow>
            <Stat label="対象人数" value={rows.length} format="qty" unit="名" />
            <Stat label="支払金額の合計" value={rows.reduce((s, r) => s + r.paymentAmount, 0)} />
            <Stat label="源泉徴収税額の合計" value={rows.reduce((s, r) => s + r.withholdingTax, 0)} />
            <Stat label="未確定" value={drafts.length} format="qty" unit="件" />
          </StatRow>

          <DataGrid
            rows={rows}
            rowKey={(r) => r.slipId}
            onActivate={(r) => setViewing(r)}
            maxHeight="58vh"
            empty={`${target}年分の源泉徴収票がありません。「作成」を押してください。`}
            columns={[
              { key: 'employeeNo', header: '社員番号', width: 95 },
              { key: 'employeeName', header: '氏名', width: 120 },
              { key: 'positionName', header: '役職', width: 110 },
              { key: 'paymentAmount', header: '支払金額', width: 120, align: 'num', format: 'money' },
              { key: 'employmentDeduction', header: '給与所得控除', width: 120, align: 'num', format: 'money' },
              { key: 'incomeAfterDeduction', header: '控除後の金額', width: 125, align: 'num', format: 'money' },
              { key: 'socialInsurance', header: '社会保険料', width: 115, align: 'num', format: 'money' },
              { key: 'deductionTotal', header: '所得控除の合計', width: 130, align: 'num', format: 'money' },
              { key: 'withholdingTax', header: '源泉徴収税額', width: 120, align: 'num', format: 'money' },
              {
                key: 'dependentCount', header: '扶養', width: 70, align: 'num',
                render: (r) => `${r.dependentCount}人${r.hasSpouse ? ' +配' : ''}`,
              },
              {
                key: 'status', header: '状態', width: 80,
                render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
              },
              {
                key: 'fix', header: '', width: 70, align: 'center',
                render: (r) => (r.isFixed ? '' : (
                  <button
                    type="button" className="btn small" disabled={act.busy}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      act.run(() => api.post(`/api/hr/withholding/${r.slipId}/fix`));
                    }}
                  >
                    確定
                  </button>
                )),
              },
            ]}
          />
        </>
      )}

      {confirmCreate && (
        <ConfirmModal
          title={`${target}年分の源泉徴収票を作成します`}
          message={'確定した給与を社員ごとに集計します。'
            + '未確定の票は作り直され、確定済みの票はそのまま残ります。'}
          confirmLabel="作成する"
          onClose={() => setConfirmCreate(false)}
          onConfirm={() => act.run(async () => {
            const r = await api.post('/api/hr/withholding', { year: Number(target) });
            setMessage(`${r.year}年分を ${r.created} 名分作成しました。`);
            setConfirmCreate(false);
          })}
        />
      )}

      {viewing && <SlipModal slip={viewing} year={target} onClose={() => setViewing(null)} />}
    </>
  );
}

/*============================================================
 * 票の内容
 *==========================================================*/

function SlipModal({ slip, year, onClose }) {
  return (
    <Modal
      title={`${year}年分 給与所得の源泉徴収票`}
      onClose={onClose}
      width={640}
      footer={(
        <>
          <button type="button" className="btn" onClick={() => window.print()}>印刷</button>
          <button type="button" className="btn primary" onClick={onClose}>閉じる</button>
        </>
      )}
    >
      <div className="kv">
        <dt>社員番号</dt><dd>{slip.employeeNo}</dd>
        <dt>氏名</dt><dd>{slip.employeeName}{slip.employeeKana ? `（${slip.employeeKana}）` : ''}</dd>
        <dt>役職</dt><dd>{slip.positionName ?? '—'}</dd>
        <dt>住所</dt><dd>{slip.address ?? '—'}</dd>
      </div>

      <table className="grid" style={{ marginTop: 12 }}>
        <tbody>
          <tr>
            <td>支払金額</td>
            <td style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}>{money(slip.paymentAmount)}</td>
          </tr>
          <tr>
            <td className="ind1">給与所得控除額</td>
            <td style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}>{money(slip.employmentDeduction)}</td>
          </tr>
          <tr className="subtotal">
            <td>給与所得控除後の金額</td>
            <td style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}>{money(slip.incomeAfterDeduction)}</td>
          </tr>
          <tr>
            <td className="ind1">社会保険料等の金額</td>
            <td style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}>{money(slip.socialInsurance)}</td>
          </tr>
          <tr>
            <td>所得控除の額の合計額</td>
            <td style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}>{money(slip.deductionTotal)}</td>
          </tr>
          <tr className="total">
            <td>源泉徴収税額</td>
            <td style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}>{money(slip.withholdingTax)}</td>
          </tr>
        </tbody>
      </table>

      <div className="kv" style={{ marginTop: 12 }}>
        <dt>控除対象配偶者</dt><dd>{slip.hasSpouse ? '有' : '無'}</dd>
        <dt>控除対象扶養親族</dt><dd>{slip.dependentCount} 人</dd>
        <dt>状態</dt><dd>{slip.statusName}</dd>
      </div>

      <NoteBox title="この票の税額について">
        毎月の源泉徴収額を合計した金額です。年末調整の過不足は反映していないため、
        提出前に確認してください。
      </NoteBox>
    </Modal>
  );
}
