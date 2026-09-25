/**
 * 給与計算。
 *
 *   年月ごとに 1 件の給与計算を作る
 *     → 在籍している社員を並べ、支給と控除を計算する
 *     → 勤務日数・時間外時間・その他控除を直してから再計算する
 *     → 確定すると金額が固定され、給与仕訳が起票される
 *
 * 所得税は源泉徴収税額表を持たず、年間の税額を 12 で割る概算です。
 * 年末調整で精算する前提のため、税額表とは 1 円単位で一致しません。
 */

import { useState } from 'react';
import { api } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money, qty, today, addMonths } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, ConfirmModal, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, NumberInput,
  PageHead, Select, Stat, StatRow, StatusBadge, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

/** 前月を yyyyMM で返す。給与は締めた月の翌月に払うのが普通。 */
function lastMonthYm() {
  const prev = addMonths(today(), -1);
  return prev.slice(0, 4) + prev.slice(5, 7);
}

function ymText(ym) {
  return ym ? `${ym.slice(0, 4)}年${Number(ym.slice(4))}月` : '';
}

export default function PayrollView() {
  const { user } = useSession();

  const [year, setYear] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [creating, setCreating] = useState(null);
  const [confirmFix, setConfirmFix] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [message, setMessage] = useState('');

  const list = useAsync(() => api.get('/api/hr/payrolls' + (year ? `?year=${year}` : '')), [year]);
  const payroll = useAsync(
    () => (selectedId ? api.get(`/api/hr/payrolls/${selectedId}`) : Promise.resolve(null)),
    [selectedId]);

  const act = useAction(async () => { await list.reload(); await payroll.reload(); });

  const rows = list.data ?? [];
  const p = payroll.data;
  const canEdit = ['ACCOUNTING', 'EXECUTIVE', 'ADMIN'].includes(user.roleCode);

  const years = [...new Set(rows.map((r) => r.periodYm.slice(0, 4)))];

  if (!canEdit) {
    return (
      <>
        <PageHead title="給与計算" />
        <WarnBox title="この画面は開けません">
          給与の計算・確定は経理・役員・システム管理者だけが行えます。
        </WarnBox>
      </>
    );
  }

  return (
    <>
      <PageHead
        title="給与計算"
        description="年月ごとに給与を計算し、確定すると給与仕訳が起票されます。"
      />

      <NoteBox title="所得税の計算について">
        源泉徴収税額表 (月額表) は持たず、課税支給額を 12 倍して年間の税額を求め、
        12 で割る方法で概算しています。年末調整で精算する前提のため、税額表とは 1 円単位で一致しません。
      </NoteBox>

      {message && <NoteBox title="実行しました">{message}</NoteBox>}

      <Toolbar note="行をクリックすると、その月の明細を下に出します。">
        <Select
          label="年" value={year} onChange={setYear} empty="すべて"
          options={years.map((y) => ({ value: y, label: `${y}年` }))}
        />
        <button
          type="button" className="btn primary"
          onClick={() => setCreating({
            periodYm: lastMonthYm(),
            payDate: today(),
            title: '',
          })}
        >
          給与計算を作成
        </button>
      </Toolbar>

      <ErrorText>{list.error || payroll.error || act.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.payrollId}
          selectedKey={selectedId}
          onSelect={(r) => setSelectedId(r.payrollId)}
          maxHeight={260}
          empty="給与計算がありません。「給与計算を作成」から始めてください。"
          columns={[
            { key: 'periodText', header: '対象月', width: 110 },
            { key: 'title', header: '名称', width: 200 },
            { key: 'payDate', header: '支給日', width: 105, format: 'date' },
            {
              key: 'status', header: '状態', width: 80,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
            { key: 'employeeCount', header: '人数', width: 65, align: 'num' },
            { key: 'totalEarning', header: '支給計', width: 115, align: 'num', format: 'money' },
            { key: 'totalDeduction', header: '控除計', width: 115, align: 'num', format: 'money' },
            { key: 'totalNet', header: '差引支給額', width: 120, align: 'num', format: 'money' },
            { key: 'journalNo', header: '仕訳番号', width: 130 },
            { key: 'fixedAt', header: '確定日時', width: 140, format: 'datetime' },
          ]}
        />
      )}

      {payroll.loading && <Loading />}

      {p && (
        <Card title={`${p.title} の明細`}>
          <StatRow>
            <Stat label="人数" value={p.employeeCount} format="qty" unit="名" />
            <Stat label="支給の合計" value={p.totalEarning} />
            <Stat label="控除の合計" value={p.totalDeduction} />
            <Stat label="差引支給額" value={p.totalNet} />
          </StatRow>

          <Toolbar note={p.isFixed
            ? '確定済みのため、金額は変えられません。'
            : '行をダブルクリックすると、勤務日数・時間外時間・その他控除を入れられます。'}
          >
            {!p.isFixed && (
              <>
                <button
                  type="button" className="btn primary" disabled={act.busy}
                  onClick={() => act.run(async () => {
                    const r = await api.post(`/api/hr/payrolls/${p.payrollId}/calculate`);
                    setMessage(`${r.employeeCount} 名を計算しました (支給計 ${money(r.totalEarning)} 円)。`);
                  })}
                >
                  計算する
                </button>
                <button
                  type="button" className="btn" disabled={act.busy || p.details.length === 0}
                  onClick={() => setConfirmFix(true)}
                >
                  確定して仕訳を起票
                </button>
                <button
                  type="button" className="btn danger" disabled={act.busy}
                  onClick={() => setConfirmDelete(true)}
                >
                  削除
                </button>
              </>
            )}
            <button
              type="button" className="btn" disabled={p.details.length === 0}
              onClick={() => downloadCsv(`給与明細_${p.periodYm}`, p.details, [
                { header: '社員番号', key: 'employeeNo' },
                { header: '氏名', key: 'employeeName' },
                { header: '部門', key: 'deptName' },
                { header: '勤務日数', key: 'workDays' },
                { header: '時間外', key: 'overtimeHours' },
                { header: '総支給額', key: 'totalEarning' },
                { header: '課税支給額', key: 'taxableEarning' },
                { header: '標準報酬', key: 'insuranceBase' },
                { header: '健康保険', key: 'healthInsurance' },
                { header: '厚生年金', key: 'pensionInsurance' },
                { header: '雇用保険', key: 'employmentInsurance' },
                { header: '源泉所得税', key: 'incomeTax' },
                { header: '住民税', key: 'residentTax' },
                { header: '控除計', key: 'totalDeduction' },
                { header: '差引支給額', key: 'netPay' },
              ])}
            >
              CSV
            </button>
          </Toolbar>

          <DetailGrid payroll={p} onChanged={act} setMessage={setMessage} />
        </Card>
      )}

      {creating && (
        <CreateModal
          value={creating}
          onChange={setCreating}
          onClose={() => setCreating(null)}
          onCreated={(created) => {
            setCreating(null);
            setSelectedId(created.payrollId);
            list.reload();
          }}
        />
      )}

      {confirmFix && p && (
        <ConfirmModal
          title="給与を確定します"
          message={`${p.title} を確定し、給与仕訳を起票します。`
            + `差引支給額は ${money(p.totalNet)} 円です。確定すると金額は変えられません。`}
          confirmLabel="確定する"
          onClose={() => setConfirmFix(false)}
          onConfirm={() => act.run(async () => {
            const r = await api.post(`/api/hr/payrolls/${p.payrollId}/fix`, { postJournal: true });
            setMessage(`確定しました。仕訳 ID ${r.journalId} を起票しています。`);
            setConfirmFix(false);
          })}
        />
      )}

      {confirmDelete && p && (
        <ConfirmModal
          title="給与計算を削除します"
          message={`${p.title} を削除します。明細もあわせて消えます。`}
          danger
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => act.run(async () => {
            await api.del(`/api/hr/payrolls/${p.payrollId}`);
            setSelectedId(null);
            setConfirmDelete(false);
            setMessage('給与計算を削除しました。');
          })}
        />
      )}
    </>
  );
}

/*============================================================
 * 明細
 *==========================================================*/

function DetailGrid({ payroll, onChanged, setMessage }) {
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);

  return (
    <>
      <DataGrid
        rows={payroll.details}
        rowKey={(r) => r.payrollDetailId}
        onSelect={(r) => setViewing(r)}
        onActivate={(r) => (payroll.isFixed ? setViewing(r) : setEditing(r))}
        maxHeight="40vh"
        empty="まだ計算されていません。「計算する」を押してください。"
        columns={[
          { key: 'employeeNo', header: '社員番号', width: 95 },
          { key: 'employeeName', header: '氏名', width: 120 },
          { key: 'deptName', header: '部門', width: 120 },
          { key: 'workDays', header: '勤務日数', width: 85, align: 'num', format: 'qty' },
          { key: 'overtimeHours', header: '時間外(h)', width: 90, align: 'num', format: 'qty' },
          { key: 'totalEarning', header: '総支給額', width: 110, align: 'num', format: 'money' },
          { key: 'insuranceBase', header: '標準報酬', width: 105, align: 'num', format: 'money' },
          { key: 'socialInsurance', header: '社会保険', width: 105, align: 'num', format: 'money' },
          { key: 'incomeTax', header: '源泉所得税', width: 105, align: 'num', format: 'money' },
          { key: 'residentTax', header: '住民税', width: 95, align: 'num', format: 'money' },
          { key: 'totalDeduction', header: '控除計', width: 105, align: 'num', format: 'money' },
          { key: 'netPay', header: '差引支給額', width: 115, align: 'num', format: 'money' },
        ]}
      />

      {editing && (
        <InputModal
          payrollId={payroll.payrollId}
          detail={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            setMessage('入力を保存しました。金額に反映するには「計算する」を押してください。');
            await onChanged.run(async () => {});
          }}
        />
      )}

      {viewing && <PaySlipModal detailId={viewing.payrollDetailId} onClose={() => setViewing(null)} />}
    </>
  );
}

function InputModal({ payrollId, detail, onClose, onSaved }) {
  const other = detail.lines?.find((l) => l.payItemCode === 'OTHERDED')?.amount ?? 0;

  const [v, setV] = useState({
    employeeId: detail.employeeId,
    workDays: detail.workDays,
    overtimeHours: detail.overtimeHours,
    otherDeduction: other,
    remarks: detail.remarks ?? '',
  });

  const act = useAction(onSaved);
  const set = (k) => (x) => setV((s) => ({ ...s, [k]: x }));

  return (
    <Modal
      title={`${detail.employeeNo} ${detail.employeeName} の入力`}
      onClose={onClose}
      width={520}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(() => api.post(`/api/hr/payrolls/${payrollId}/input`, v))}
          >
            保存
          </button>
        </>
      )}
    >
      <NoteBox title="ここで入れた値は計算に引き継がれます">
        保存したあと「計算する」を押すと、時間外手当とその他控除が金額に反映されます。
      </NoteBox>

      <div className="formgrid">
        <NumberInput
          label="勤務日数" value={v.workDays} step="0.5"
          onChange={(x) => set('workDays')(Number(x) || 0)}
        />
        <NumberInput
          label="時間外時間 (h)" value={v.overtimeHours} step="0.5"
          onChange={(x) => set('overtimeHours')(Number(x) || 0)}
        />
        <NumberInput
          label="その他控除" value={v.otherDeduction}
          onChange={(x) => set('otherDeduction')(Number(x) || 0)}
        />
      </div>

      <TextInput label="備考" value={v.remarks} onChange={set('remarks')} />
      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * 給与明細書
 *==========================================================*/

function PaySlipModal({ detailId, onClose }) {
  const { data: d, loading, error } = useAsync(
    () => api.get(`/api/hr/payroll-details/${detailId}`), [detailId]);

  const earnings = (d?.lines ?? []).filter((l) => l.itemType === 'EARNING');
  const deductions = (d?.lines ?? []).filter((l) => l.itemType === 'DEDUCTION');

  return (
    <Modal
      title="給与明細書"
      onClose={onClose}
      width={720}
      footer={(
        <>
          <button type="button" className="btn" onClick={() => window.print()}>印刷</button>
          <button type="button" className="btn primary" onClick={onClose}>閉じる</button>
        </>
      )}
    >
      <ErrorText>{error}</ErrorText>
      {loading ? <Loading /> : d && (
        <>
          <div className="kv" style={{ marginBottom: 12 }}>
            <dt>対象月</dt><dd>{d.payroll?.periodText}</dd>
            <dt>支給日</dt><dd>{d.payroll?.payDate}</dd>
            <dt>社員</dt><dd>{d.employeeNo} {d.employeeName}</dd>
            <dt>部門</dt><dd>{d.deptName}</dd>
            <dt>勤務日数</dt><dd className="num">{qty(d.workDays)} 日</dd>
            <dt>時間外</dt><dd className="num">{qty(d.overtimeHours)} 時間</dd>
          </div>

          <div className="tile-row">
            <SlipColumn title="支給" lines={earnings} total={d.totalEarning} />
            <SlipColumn title="控除" lines={deductions} total={d.totalDeduction} />
          </div>

          <div className="kv" style={{ marginTop: 12 }}>
            <dt>標準報酬月額</dt><dd className="num">{money(d.insuranceBase)}</dd>
            <dt>課税支給額</dt><dd className="num">{money(d.taxableEarning)}</dd>
            <dt><b>差引支給額</b></dt><dd className="num"><b>{money(d.netPay)}</b></dd>
          </div>
        </>
      )}
    </Modal>
  );
}

function SlipColumn({ title, lines, total }) {
  return (
    <div className="tile" style={{ flex: 1 }}>
      <table className="grid">
        <thead>
          <tr><th>{title}</th><th style={{ textAlign: 'right', width: 110 }}>金額</th></tr>
        </thead>
        <tbody>
          {lines.length === 0 && <tr><td colSpan={2} style={{ color: 'var(--sub)' }}>なし</td></tr>}
          {lines.map((l) => (
            <tr key={l.payrollLineId || l.payItemCode}>
              <td>{l.payItemName}</td>
              <td style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}>{money(l.amount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td><b>{title}計</b></td>
            <td style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}><b>{money(total)}</b></td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/*============================================================
 * 新規作成
 *==========================================================*/

function CreateModal({ value, onChange, onClose, onCreated }) {
  const act = useAction(onCreated);
  const set = (k) => (v) => onChange({ ...value, [k]: v });

  const ym = value.periodYm ?? '';
  const valid = /^\d{6}$/.test(ym) && Number(ym.slice(4)) >= 1 && Number(ym.slice(4)) <= 12;

  return (
    <Modal
      title="給与計算の作成"
      onClose={onClose}
      width={520}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy || !valid}
            onClick={() => act.run(() => api.post('/api/hr/payrolls', value))}
          >
            作成
          </button>
        </>
      )}
    >
      <NoteBox title="作成したあと">
        「計算する」を押すと、在籍している社員が並び、支給と控除が計算されます。
      </NoteBox>

      <div className="formgrid">
        <TextInput
          label="対象年月 (yyyyMM)" value={ym} onChange={set('periodYm')}
          placeholder="202609" maxLength={6}
        />
        <DateInput label="支給日" value={value.payDate} onChange={set('payDate')} />
      </div>

      <TextInput
        label="名称" value={value.title} onChange={set('title')}
        placeholder={valid ? `${ymText(ym)}分 給与` : '空欄なら自動で付きます'}
      />

      {!valid && ym !== '' && (
        <WarnBox title="対象年月の形式">yyyyMM の 6 桁で、月は 01〜12 にしてください。</WarnBox>
      )}

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}
