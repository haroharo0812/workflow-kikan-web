/**
 * 社員マスタ。
 *
 * 給与計算・人員手配の土台になる。個人情報を扱うため、
 * 参照・更新とも部門長・経理・役員・管理者に限られる (画面側でも隠す)。
 * 所属・役職・基本給・在籍状況が変わったときは自動で人事履歴に残る。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { today } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  CheckBox, ConfirmModal, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox,
  NumberInput, PageHead, Select, Stat, StatRow, StatusBadge, Tabs, TextArea, TextInput,
  Toolbar, WarnBox,
} from '../components/ui.jsx';

const STATUSES = [
  { value: 'ACTIVE', label: '在籍' },
  { value: 'LEAVE', label: '休職' },
  { value: 'RETIRED', label: '退職' },
];

const TYPES = [
  { value: 'REGULAR', label: '正社員' },
  { value: 'CONTRACT', label: '契約社員' },
  { value: 'PART', label: 'パート・アルバイト' },
  { value: 'OFFICER', label: '役員' },
];

const GENDERS = [
  { value: 'M', label: '男性' },
  { value: 'F', label: '女性' },
  { value: 'O', label: 'その他' },
];

const EVENTS = [
  { value: 'HIRE', label: '入社' },
  { value: 'TRANSFER', label: '異動' },
  { value: 'PROMOTE', label: '昇格' },
  { value: 'DEMOTE', label: '降格' },
  { value: 'SALARY', label: '給与改定' },
  { value: 'LEAVE', label: '休職' },
  { value: 'RETURN', label: '復職' },
  { value: 'RETIRE', label: '退職' },
];

/** 部門長・経理・役員・管理者だけが社員情報を扱える。 */
function canEdit(user) {
  return ['MANAGER', 'ACCOUNTING', 'EXECUTIVE', 'ADMIN'].includes(user.roleCode);
}

export default function EmployeeView() {
  const { user } = useSession();

  const [filter, setFilter] = useState({ deptCode: '', status: 'ACTIVE', employmentType: '', keyword: '' });
  const [editing, setEditing] = useState(null);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(() => api.get('/api/hr/employees' + qs(filter)), [filter]);

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  if (!canEdit(user)) {
    return (
      <>
        <PageHead title="社員マスタ" />
        <WarnBox title="この画面は開けません">
          社員情報は個人情報を含むため、部門長・経理・役員・システム管理者だけが参照できます。
        </WarnBox>
      </>
    );
  }

  return (
    <>
      <PageHead
        title="社員マスタ"
        description="給与計算と人員手配の土台です。所属・役職・基本給・在籍状況の変更は人事履歴に残ります。"
      />

      <Toolbar note="行をダブルクリックすると編集できます。">
        <Select
          label="部門" value={filter.deptCode} onChange={set('deptCode')} empty="すべて"
          options={(lookups?.departments ?? [])
            .filter((d) => d.deptCode !== '*')
            .map((d) => ({ value: d.deptCode, label: d.deptName }))}
        />
        <Select label="在籍" value={filter.status} onChange={set('status')} empty="すべて" options={STATUSES} />
        <Select label="区分" value={filter.employmentType} onChange={set('employmentType')} empty="すべて" options={TYPES} />
        <TextInput
          label="社員番号・氏名" value={filter.keyword} onChange={set('keyword')}
          placeholder="部分一致" style={{ minWidth: 200 }}
        />
        <button
          type="button" className="btn primary"
          onClick={() => api.get('/api/hr/employees/new').then(setEditing)}
        >
          新規登録
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('社員一覧', rows, [
            { header: '社員番号', key: 'employeeNo' },
            { header: '氏名', key: 'fullName' },
            { header: 'カナ', key: 'fullNameKana' },
            { header: '部門', key: 'deptName' },
            { header: '役職', key: 'positionName' },
            { header: '区分', key: 'employmentTypeName' },
            { header: '在籍', key: 'statusName' },
            { header: '入社日', key: 'hireDate' },
            { header: '基本給', key: 'basicSalary' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <>
          <StatRow>
            <Stat label="表示中" value={rows.length} format="qty" unit="名" />
            <Stat label="在籍" value={rows.filter((r) => r.isActive).length} format="qty" unit="名" />
            <Stat label="基本給の合計" value={rows.reduce((s, r) => s + r.basicSalary, 0)} />
            <Stat
              label="利用者との紐づけ"
              value={rows.filter((r) => r.userId).length} format="qty" unit="名"
            />
          </StatRow>

          <DataGrid
            rows={rows}
            rowKey={(r) => r.employeeId}
            onActivate={(r) => api.get(`/api/hr/employees/${r.employeeId}`).then(setEditing)}
            maxHeight="62vh"
            empty="条件に合う社員がいません。"
            columns={[
              { key: 'employeeNo', header: '社員番号', width: 95 },
              { key: 'fullName', header: '氏名', width: 130 },
              { key: 'fullNameKana', header: 'カナ', width: 140 },
              { key: 'deptName', header: '部門', width: 130 },
              { key: 'positionName', header: '役職', width: 120 },
              { key: 'employmentTypeName', header: '区分', width: 100 },
              {
                key: 'status', header: '在籍', width: 70,
                render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
              },
              { key: 'hireDate', header: '入社日', width: 100, format: 'date' },
              { key: 'age', header: '年齢', width: 55, align: 'num' },
              { key: 'basicSalary', header: '基本給', width: 105, align: 'num', format: 'money' },
              { key: 'userLoginId', header: '利用者', width: 100 },
            ]}
          />
        </>
      )}

      {editing && (
        <EmployeeModal
          employee={editing}
          lookups={lookups}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

/*============================================================
 * 編集
 *==========================================================*/

function EmployeeModal({ employee, lookups, onClose, onChanged }) {
  const [e, setE] = useState(employee);
  const [tab, setTab] = useState('basic');
  const [issues, setIssues] = useState([]);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const act = useAction(async () => { await onChanged(); });
  const isNew = !e.employeeId;

  const { data: positions } = useAsync(() => api.get('/api/hr/positions'), []);
  const set = (k) => (v) => setE((x) => ({ ...x, [k]: v }));

  const errors = issues.filter((i) => i.isError);
  const warnings = issues.filter((i) => !i.isError);

  async function save() {
    // 固定支給は、項目が選ばれて金額が 0 でない行だけ、同じ項目は先の行だけを保存する
    // (WinForms 版 ReadPays と同じ。DB 側も一意制約で守っている)
    const seen = new Set();
    const fixedPays = (e.fixedPays ?? []).filter((p) => {
      if (!p.payItemCode || !Number(p.amount) || seen.has(p.payItemCode)) return false;
      seen.add(p.payItemCode);
      return true;
    });
    const body = { ...e, fixedPays };

    const found = await api.post('/api/hr/employees/validate', body);
    setIssues(found);
    if (found.some((i) => i.isError)) return;

    await api.post('/api/hr/employees', body);
    onClose();
  }

  return (
    <Modal
      title={isNew ? '社員の新規登録' : `${e.employeeNo} ${e.fullName}`}
      onClose={onClose}
      width={880}
      footer={(
        <>
          {!isNew && (
            <button
              type="button" className="btn danger" style={{ marginRight: 'auto' }}
              onClick={() => setConfirmDelete(true)}
            >
              削除
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(save)}
          >
            保存
          </button>
        </>
      )}
    >
      <Tabs
        active={tab} onChange={setTab}
        tabs={[
          { key: 'basic', label: '基本' },
          { key: 'payroll', label: '給与・社会保険' },
          // C# 版・Java 版と同じく不具合を修正: 固定支給は参照だけで追加・変更ができなかった。
          // 編集できるようにし、新規登録でも入れられるようにする
          { key: 'pay', label: '固定支給' },
          ...(isNew ? [] : [{ key: 'history', label: '人事履歴' }]),
        ]}
      />

      {errors.length > 0 && (
        <WarnBox title={`直してください (${errors.length} 件)`}>
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {errors.map((i, n) => <li key={n}><b>{i.target}</b> : {i.message}</li>)}
          </ul>
        </WarnBox>
      )}
      {warnings.length > 0 && (
        <NoteBox title={`確認してください (${warnings.length} 件)`}>
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {warnings.map((i, n) => <li key={n}><b>{i.target}</b> : {i.message}</li>)}
          </ul>
        </NoteBox>
      )}

      {tab === 'basic' && (
        <>
          <div className="formgrid">
            <TextInput label="社員番号" value={e.employeeNo ?? ''} onChange={set('employeeNo')} />
            <Select
              label="利用者 (ログイン)" value={e.userId ?? ''} empty="紐づけない"
              onChange={(v) => set('userId')(v ? Number(v) : null)}
              options={(lookups?.users ?? []).map((u) => ({
                value: String(u.userId), label: `${u.loginId} ${u.userName}`,
              }))}
            />
            <TextInput label="姓" value={e.lastName ?? ''} onChange={set('lastName')} />
            <TextInput label="名" value={e.firstName ?? ''} onChange={set('firstName')} />
            <TextInput label="姓 (カナ)" value={e.lastNameKana ?? ''} onChange={set('lastNameKana')} />
            <TextInput label="名 (カナ)" value={e.firstNameKana ?? ''} onChange={set('firstNameKana')} />
            <Select label="性別" value={e.gender ?? ''} onChange={set('gender')} empty="指定しない" options={GENDERS} />
            <DateInput label="生年月日" value={e.birthDate ?? ''} onChange={set('birthDate')} />
            <Select
              label="部門" value={e.deptCode ?? ''} onChange={set('deptCode')} empty="選んでください"
              options={(lookups?.departments ?? [])
                .filter((d) => d.deptCode !== '*')
                .map((d) => ({ value: d.deptCode, label: d.deptName }))}
            />
            <Select
              label="役職" value={e.positionCode ?? ''} onChange={set('positionCode')} empty="指定しない"
              options={(positions ?? []).map((p) => ({
                value: p.positionCode,
                label: `${p.positionName}${p.isManager ? ' (管理監督者)' : ''}`,
              }))}
            />
            <Select label="雇用区分" value={e.employmentType ?? ''} onChange={set('employmentType')} options={TYPES} />
            <Select label="在籍状況" value={e.status ?? ''} onChange={set('status')} options={STATUSES} />
            <DateInput label="入社日" value={e.hireDate ?? ''} onChange={set('hireDate')} />
            <DateInput label="退職日" value={e.retireDate ?? ''} onChange={set('retireDate')} />
            <TextInput label="郵便番号" value={e.postalCode ?? ''} onChange={set('postalCode')} />
            <TextInput label="電話" value={e.phone ?? ''} onChange={set('phone')} />
            <TextInput label="緊急連絡先 氏名" value={e.emergencyName ?? ''} onChange={set('emergencyName')} />
            <TextInput label="緊急連絡先 電話" value={e.emergencyPhone ?? ''} onChange={set('emergencyPhone')} />
          </div>

          <TextInput label="住所" value={e.address ?? ''} onChange={set('address')} />
          <TextArea label="備考" value={e.remarks ?? ''} onChange={set('remarks')} rows={2} />
        </>
      )}

      {tab === 'payroll' && (
        <>
          <NoteBox title="給与計算に使う値">
            役職手当は役職マスタから、時間外手当は給与項目の設定から自動で計算します。
            ここには毎月固定で変わらない値だけを入れてください。
          </NoteBox>

          <div className="formgrid">
            <NumberInput
              label="基本給 (月額)" value={e.basicSalary ?? 0}
              onChange={(v) => set('basicSalary')(Number(v) || 0)}
            />
            <NumberInput
              label="通勤手当 (月額)" value={e.commuteAllowance ?? 0}
              onChange={(v) => set('commuteAllowance')(Number(v) || 0)}
            />
            <NumberInput
              label="住民税 (月額)" value={e.residentTax ?? 0}
              onChange={(v) => set('residentTax')(Number(v) || 0)}
            />
            <NumberInput
              label="扶養親族の数" value={e.dependentCount ?? 0}
              onChange={(v) => set('dependentCount')(Number(v) || 0)}
            />
          </div>

          <div className="check-list">
            <CheckBox label="配偶者控除の対象" checked={!!e.hasSpouse} onChange={set('hasSpouse')} />
            <CheckBox label="健康保険に加入" checked={!!e.healthInsured} onChange={set('healthInsured')} />
            <CheckBox label="厚生年金に加入" checked={!!e.pensionInsured} onChange={set('pensionInsured')} />
            <CheckBox label="雇用保険に加入" checked={!!e.employmentInsured} onChange={set('employmentInsured')} />
          </div>

          {e.isManagerPosition && (
            <NoteBox title="管理監督者">
              この役職は管理監督者のため、時間外手当は計算されません。
            </NoteBox>
          )}
        </>
      )}

      {tab === 'pay' && (
        <FixedPayTab value={e.fixedPays ?? []} onChange={set('fixedPays')} />
      )}
      {tab === 'history' && <HistoryTab employee={e} positions={positions} lookups={lookups} />}

      <ErrorText>{act.error}</ErrorText>

      {confirmDelete && (
        <ConfirmModal
          title="社員を削除します"
          message={`${e.employeeNo} ${e.fullName} を削除します。給与や手配の記録がある社員は削除できません。`}
          danger
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => act.run(async () => {
            await api.del(`/api/hr/employees/${e.employeeId}`);
            setConfirmDelete(false);
            onClose();
          })}
        />
      )}
    </Modal>
  );
}

/*============================================================
 * 固定支給
 *==========================================================*/

function FixedPayTab({ value, onChange }) {
  const items = useAsync(() => api.get('/api/hr/pay-items'), []);
  // 社員ごとに入れる固定の支給だけ (自動計算の項目・控除は選ばせない)
  const choices = (items.data ?? []).filter((i) => i.itemType === 'EARNING' && i.calcType === 'FIXED');
  const rows = value.map((p, i) => ({ ...p, _i: i }));

  const update = (i, k, v) => onChange(value.map((p, n) => (n === i ? { ...p, [k]: v } : p)));
  const remove = (i) => onChange(value.filter((_, n) => n !== i));
  const add = () => onChange([...value, { payItemCode: '', amount: 0, validFrom: null, validTo: null, remarks: '' }]);

  const cell = { width: '100%', boxSizing: 'border-box' };

  return (
    <>
      <NoteBox title="固定支給">
        毎月決まって支給する手当です。基本給・役職手当・通勤手当は社員マスタの値を使うため、
        ここに入れても二重には足されません。変更は「保存」で反映されます。
      </NoteBox>

      <ErrorText>{items.error}</ErrorText>

      <Toolbar>
        <button type="button" className="btn" data-act="pay-add" onClick={add}>行を追加</button>
      </Toolbar>

      <DataGrid
        rows={rows}
        rowKey={(r) => r._i}
        maxHeight={300}
        empty="固定支給の登録がありません。「行を追加」から入れます。"
        columns={[
          {
            key: 'payItemCode', header: '項目', width: 170,
            render: (r) => (
              <select
                name={`pay-item-${r._i}`} style={cell} value={r.payItemCode ?? ''}
                onChange={(ev) => update(r._i, 'payItemCode', ev.target.value)}
              >
                <option value="">選んでください</option>
                {choices.map((i) => <option key={i.payItemCode} value={i.payItemCode}>{i.payItemName}</option>)}
              </select>
            ),
          },
          {
            key: 'amount', header: '金額', width: 120, align: 'num',
            render: (r) => (
              <input
                name={`pay-amount-${r._i}`} className="num" type="number" style={cell} value={r.amount ?? ''}
                onChange={(ev) => update(r._i, 'amount', ev.target.value === '' ? 0 : Number(ev.target.value))}
              />
            ),
          },
          {
            key: 'validFrom', header: '開始', width: 140,
            render: (r) => (
              <input
                type="date" style={cell} value={r.validFrom ?? ''}
                onChange={(ev) => update(r._i, 'validFrom', ev.target.value || null)}
              />
            ),
          },
          {
            key: 'validTo', header: '終了', width: 140,
            render: (r) => (
              <input
                type="date" style={cell} value={r.validTo ?? ''}
                onChange={(ev) => update(r._i, 'validTo', ev.target.value || null)}
              />
            ),
          },
          {
            key: 'remarks', header: '備考',
            render: (r) => (
              <input
                name={`pay-remarks-${r._i}`} style={cell} value={r.remarks ?? ''}
                onChange={(ev) => update(r._i, 'remarks', ev.target.value)}
              />
            ),
          },
          {
            key: 'remove', header: '', width: 60,
            render: (r) => <button type="button" className="btn small" onClick={() => remove(r._i)}>削除</button>,
          },
        ]}
      />
    </>
  );
}

/*============================================================
 * 人事履歴
 *==========================================================*/

function HistoryTab({ employee, positions, lookups }) {
  const [adding, setAdding] = useState(null);

  const list = useAsync(
    () => api.get(`/api/hr/employees/${employee.employeeId}/history`), [employee.employeeId]);

  const act = useAction(async () => { await list.reload(); });
  const rows = list.data ?? [];

  return (
    <>
      <Toolbar note="所属・役職・基本給・在籍状況を変えて保存すると、履歴は自動で残ります。">
        <button
          type="button" className="btn"
          onClick={() => setAdding({
            employeeId: employee.employeeId,
            eventDate: today(),
            eventType: 'TRANSFER',
            deptCode: employee.deptCode,
            positionCode: employee.positionCode,
            basicSalary: employee.basicSalary,
            description: '',
          })}
        >
          履歴を手で追加
        </button>
      </Toolbar>

      <ErrorText>{list.error || act.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.historyId}
          maxHeight={260}
          empty="人事履歴がありません。"
          columns={[
            { key: 'eventDate', header: '日付', width: 105, format: 'date' },
            { key: 'eventTypeName', header: '区分', width: 90 },
            { key: 'deptName', header: '部門', width: 120 },
            { key: 'positionName', header: '役職', width: 110 },
            { key: 'basicSalary', header: '基本給', width: 100, align: 'num', format: 'money' },
            { key: 'description', header: '内容' },
            {
              key: 'delete', header: '', width: 55, align: 'center',
              render: (r) => (
                <button
                  type="button" className="btn small" disabled={act.busy}
                  onClick={() => act.run(() => api.del(`/api/hr/history/${r.historyId}`))}
                >
                  削除
                </button>
              ),
            },
          ]}
        />
      )}

      {adding && (
        <Modal
          title="人事履歴の追加"
          onClose={() => setAdding(null)}
          width={560}
          footer={(
            <>
              <button type="button" className="btn" onClick={() => setAdding(null)}>キャンセル</button>
              <button
                type="button" className="btn primary" disabled={act.busy}
                onClick={() => act.run(async () => {
                  await api.post(`/api/hr/employees/${employee.employeeId}/history`, adding);
                  setAdding(null);
                })}
              >
                追加
              </button>
            </>
          )}
        >
          <div className="formgrid">
            <DateInput
              label="日付" value={adding.eventDate}
              onChange={(v) => setAdding((x) => ({ ...x, eventDate: v }))}
            />
            <Select
              label="区分" value={adding.eventType} options={EVENTS}
              onChange={(v) => setAdding((x) => ({ ...x, eventType: v }))}
            />
            <Select
              label="部門" value={adding.deptCode ?? ''} empty="指定しない"
              onChange={(v) => setAdding((x) => ({ ...x, deptCode: v }))}
              options={(lookups?.departments ?? [])
                .filter((d) => d.deptCode !== '*')
                .map((d) => ({ value: d.deptCode, label: d.deptName }))}
            />
            <Select
              label="役職" value={adding.positionCode ?? ''} empty="指定しない"
              onChange={(v) => setAdding((x) => ({ ...x, positionCode: v }))}
              options={(positions ?? []).map((p) => ({ value: p.positionCode, label: p.positionName }))}
            />
            <NumberInput
              label="基本給" value={adding.basicSalary ?? 0}
              onChange={(v) => setAdding((x) => ({ ...x, basicSalary: Number(v) || 0 }))}
            />
          </div>
          <TextInput
            label="内容" value={adding.description ?? ''}
            onChange={(v) => setAdding((x) => ({ ...x, description: v }))}
          />
          <ErrorText>{act.error}</ErrorText>
        </Modal>
      )}
    </>
  );
}
