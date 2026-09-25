/**
 * 人員手配。
 *
 * 工事・製造ロット・作業依頼に対して「いつ・誰を・どれだけ」割り当てる。
 * 同じ人が同じ日に重ねて手配されていないかを、稼働率の重なりで確かめられる。
 *
 * ここで扱うのは予定で、実際にかかった時間は工数入力 (工事) や
 * 工程実績 (製造) で記録する。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import { today, addDays, addMonths } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  CheckBox, ConfirmModal, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox,
  NumberInput, PageHead, Select, Stat, StatRow, StatusBadge, Tabs, TextArea, TextInput,
  Toolbar, WarnBox,
} from '../components/ui.jsx';

const TARGET_TYPES = [
  { value: 'PROJECT', label: '工事' },
  { value: 'LOT', label: '製造ロット' },
  { value: 'TASK', label: '作業依頼' },
];

const STATUSES = [
  { value: 'PLANNED', label: '予定' },
  { value: 'CONFIRMED', label: '確定' },
  { value: 'DONE', label: '完了' },
  { value: 'CANCELED', label: '取消' },
];

export default function AssignmentView() {
  const [tab, setTab] = useState('list');

  return (
    <>
      <PageHead
        title="人員手配"
        description="工事・製造ロット・作業依頼に、いつ・誰を・どれだけ割り当てるかを決めます。"
      />

      <Tabs
        active={tab} onChange={setTab}
        tabs={[{ key: 'list', label: '手配一覧' }, { key: 'workload', label: '社員ごとの状況' }]}
      />

      {tab === 'list' ? <ListTab /> : <WorkloadTab />}
    </>
  );
}

/*============================================================
 * 手配一覧
 *==========================================================*/

function ListTab() {
  const [filter, setFilter] = useState({
    targetType: '',
    deptCode: '',
    status: '',
    includeCanceled: false,
    from: today(),
    to: addMonths(today(), 3),
  });

  const [editing, setEditing] = useState(null);
  const [message, setMessage] = useState('');

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(() => api.get('/api/hr/assignments' + qs(filter)), [filter]);
  const act = useAction(async () => { await list.reload(); });

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  const overBooked = rows.filter((r) => r.isActive && r.overlapRate > 100);

  return (
    <>
      {overBooked.length > 0 && (
        <WarnBox title={`手配が重なっている社員がいます (${overBooked.length} 件)`}>
          {[...new Set(overBooked.map((r) => r.employeeName))].join('、')}。
          期間をずらすか、稼働率を見直してください。
        </WarnBox>
      )}

      {message && <NoteBox title="実行しました">{message}</NoteBox>}

      <Toolbar note="行をダブルクリックすると編集できます。重なり率は、同じ日に重なる手配の稼働率の合計です。">
        <Select
          label="対象" value={filter.targetType} onChange={set('targetType')} empty="すべて"
          options={TARGET_TYPES}
        />
        <Select
          label="部門" value={filter.deptCode} onChange={set('deptCode')} empty="すべて"
          options={(lookups?.departments ?? [])
            .filter((d) => d.deptCode !== '*')
            .map((d) => ({ value: d.deptCode, label: d.deptName }))}
        />
        <Select label="状態" value={filter.status} onChange={set('status')} empty="すべて" options={STATUSES} />
        <DateInput label="期間 (自)" value={filter.from} onChange={set('from')} />
        <DateInput label="期間 (至)" value={filter.to} onChange={set('to')} />
        <CheckBox label="取消も表示" checked={filter.includeCanceled} onChange={set('includeCanceled')} />
        <button
          type="button" className="btn primary"
          onClick={() => api.get('/api/hr/assignments/new').then(setEditing)}
        >
          手配を追加
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('人員手配', rows, [
            { header: '対象区分', key: 'targetTypeName' },
            { header: '対象', key: 'targetName' },
            { header: '社員番号', key: 'employeeNo' },
            { header: '氏名', key: 'employeeName' },
            { header: '部門', key: 'deptName' },
            { header: '役割', key: 'roleName' },
            { header: '開始', key: 'startDate' },
            { header: '終了', key: 'endDate' },
            { header: '稼働率', key: 'allocationRate' },
            { header: '予定工数', key: 'plannedHours' },
            { header: '状態', key: 'statusName' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error || act.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <>
          <StatRow>
            <Stat label="表示中" value={rows.length} format="qty" unit="件" />
            <Stat label="予定" value={rows.filter((r) => r.status === 'PLANNED').length} format="qty" unit="件" />
            <Stat label="確定" value={rows.filter((r) => r.status === 'CONFIRMED').length} format="qty" unit="件" />
            <Stat label="予定工数の合計" value={rows.reduce((s, r) => s + r.plannedHours, 0)} format="qty" unit="h" />
          </StatRow>

          <DataGrid
            rows={rows}
            rowKey={(r) => r.assignmentId}
            onActivate={(r) => api.get(`/api/hr/assignments/${r.assignmentId}`).then(setEditing)}
            maxHeight="56vh"
            empty="条件に合う手配がありません。"
            columns={[
              { key: 'targetTypeName', header: '区分', width: 85 },
              { key: 'targetName', header: '対象', width: 230 },
              { key: 'employeeNo', header: '社員番号', width: 90 },
              { key: 'employeeName', header: '氏名', width: 110 },
              { key: 'deptName', header: '部門', width: 110 },
              { key: 'roleName', header: '役割', width: 110 },
              { key: 'startDate', header: '開始', width: 100, format: 'date' },
              { key: 'endDate', header: '終了', width: 100, format: 'date' },
              { key: 'days', header: '日数', width: 60, align: 'num' },
              {
                key: 'allocationRate', header: '稼働率', width: 75, align: 'num',
                render: (r) => `${r.allocationRate}%`,
              },
              {
                key: 'overlapRate', header: '重なり', width: 130,
                render: (r) => (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <div className={`bar ${r.overlapRate > 100 ? 'red' : 'accent'}`} style={{ flex: 1 }}>
                      <span style={{ width: `${Math.min(100, r.overlapRate)}%` }} />
                    </div>
                    <span
                      className={r.overlapRate > 100 ? 'minus' : ''}
                      style={{ fontFamily: 'var(--mono)', fontSize: 12 }}
                    >
                      {r.overlapRate}%
                    </span>
                  </div>
                ),
              },
              { key: 'plannedHours', header: '予定工数', width: 90, align: 'num', format: 'qty' },
              {
                key: 'status', header: '状態', width: 75,
                render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
              },
            ]}
          />
        </>
      )}

      {editing && (
        <AssignmentModal
          assignment={editing}
          onClose={() => setEditing(null)}
          onChanged={async (note) => {
            if (note) setMessage(note);
            await act.run(async () => {});
          }}
        />
      )}
    </>
  );
}

/*============================================================
 * 編集
 *==========================================================*/

function AssignmentModal({ assignment, onClose, onChanged }) {
  const [a, setA] = useState(assignment);
  const [issues, setIssues] = useState([]);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const act = useAction(async () => { await onChanged(); });
  const isNew = !a.assignmentId;

  const { data: employees } = useAsync(() => api.get('/api/hr/employees?status=ACTIVE'), []);
  const { data: targets } = useAsync(
    () => api.get(`/api/hr/assignments/targets?targetType=${a.targetType}`), [a.targetType]);

  const set = (k) => (v) => setA((x) => ({ ...x, [k]: v }));

  const errors = issues.filter((i) => i.isError);
  const warnings = issues.filter((i) => !i.isError);

  async function check() {
    const r = await api.post('/api/hr/assignments/validate', a);
    setIssues(r.issues);
    return r;
  }

  async function save() {
    const r = await check();
    if (r.issues.some((i) => i.isError)) return;

    await api.post('/api/hr/assignments', a);
    onClose();
  }

  const done = a.status === 'DONE';

  return (
    <Modal
      title={isNew ? '人員手配の追加' : `手配 ${a.targetName ?? ''}`}
      onClose={onClose}
      width={680}
      footer={(
        <>
          {!isNew && !done && (
            <button
              type="button" className="btn danger" style={{ marginRight: 'auto' }}
              onClick={() => setConfirmDelete(true)}
            >
              削除
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button type="button" className="btn" disabled={act.busy} onClick={() => act.run(check)}>
            確認
          </button>
          <button
            type="button" className="btn primary" disabled={act.busy || done}
            onClick={() => act.run(save)}
          >
            保存
          </button>
        </>
      )}
    >
      {done && <WarnBox title="完了した手配">完了した手配は変更も削除もできません。</WarnBox>}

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

      <div className="formgrid">
        <Select
          label="対象の区分" value={a.targetType} options={TARGET_TYPES} disabled={done}
          onChange={(v) => setA((x) => ({ ...x, targetType: v, targetId: 0, targetName: null }))}
        />
        <Select
          label="対象" value={a.targetId || ''} empty="選んでください" disabled={done}
          onChange={(v) => set('targetId')(Number(v) || 0)}
          options={(targets ?? []).map((t) => ({ value: String(t.id), label: t.name }))}
        />
        <Select
          label="社員" value={a.employeeId || ''} empty="選んでください" disabled={done}
          onChange={(v) => set('employeeId')(Number(v) || 0)}
          options={(employees ?? []).map((e) => ({
            value: String(e.employeeId), label: `${e.employeeNo} ${e.fullName} (${e.deptName})`,
          }))}
        />
        <TextInput
          label="役割" value={a.roleName ?? ''} onChange={set('roleName')} disabled={done}
          placeholder="現場代理人・主任技術者 など"
        />
        <DateInput
          label="開始日" value={a.startDate} disabled={done}
          onChange={(v) => setA((x) => ({
            ...x, startDate: v, endDate: x.endDate < v ? v : x.endDate,
          }))}
        />
        <DateInput label="終了日" value={a.endDate} onChange={set('endDate')} disabled={done} />
        <NumberInput
          label="稼働率 (%)" value={a.allocationRate} min={1} max={100} disabled={done}
          onChange={(v) => set('allocationRate')(Number(v) || 0)}
        />
        <NumberInput
          label="予定工数 (h)" value={a.plannedHours} step="0.5" disabled={done}
          onChange={(v) => set('plannedHours')(Number(v) || 0)}
        />
      </div>

      <TextArea label="備考" value={a.remarks ?? ''} onChange={set('remarks')} rows={2} disabled={done} />

      {!isNew && (
        <Toolbar note="状態を変えると、そのまま保存されます。">
          {a.status === 'PLANNED' && (
            <button
              type="button" className="btn" disabled={act.busy}
              onClick={() => act.run(async () => {
                await api.post(`/api/hr/assignments/${a.assignmentId}/status`, { status: 'CONFIRMED' });
                onChanged('手配を確定しました。');
                onClose();
              })}
            >
              確定する
            </button>
          )}
          {!done && a.status !== 'CANCELED' && (
            <>
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => act.run(async () => {
                  await api.post(`/api/hr/assignments/${a.assignmentId}/status`, { status: 'DONE' });
                  onChanged('手配を完了にしました。');
                  onClose();
                })}
              >
                完了にする
              </button>
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => act.run(async () => {
                  await api.post(`/api/hr/assignments/${a.assignmentId}/status`, { status: 'CANCELED' });
                  onChanged('手配を取り消しました。');
                  onClose();
                })}
              >
                取り消す
              </button>
            </>
          )}
        </Toolbar>
      )}

      <ErrorText>{act.error}</ErrorText>

      {confirmDelete && (
        <ConfirmModal
          title="手配を削除します"
          message="この手配を削除します。記録を残したいときは「取り消す」を使ってください。"
          danger
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => act.run(async () => {
            await api.del(`/api/hr/assignments/${a.assignmentId}`);
            setConfirmDelete(false);
            onClose();
          })}
        />
      )}
    </Modal>
  );
}

/*============================================================
 * 社員ごとの状況
 *==========================================================*/

function WorkloadTab() {
  const [filter, setFilter] = useState({
    from: today(),
    to: addDays(today(), 30),
    deptCode: '',
  });

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const load = useAsync(() => api.get('/api/hr/assignments/workload' + qs(filter)), [filter]);

  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  const rows = load.data?.rows ?? [];
  const maxRate = load.data?.maxRate ?? 100;

  return (
    <>
      <NoteBox title="空いている人を探す">
        指定した期間について、社員ごとの手配の件数・予定工数・最も重なる日の稼働率を出します。
        稼働率が上限 ({maxRate}%) を超える日がある社員は、件数を赤で出します。
      </NoteBox>

      <Toolbar>
        <DateInput label="期間 (自)" value={filter.from} onChange={set('from')} />
        <DateInput label="期間 (至)" value={filter.to} onChange={set('to')} />
        <Select
          label="部門" value={filter.deptCode} onChange={set('deptCode')} empty="すべて"
          options={(lookups?.departments ?? [])
            .filter((d) => d.deptCode !== '*')
            .map((d) => ({ value: d.deptCode, label: d.deptName }))}
        />
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('社員ごとの手配状況', rows, [
            { header: '社員番号', key: 'employeeNo' },
            { header: '氏名', key: 'employeeName' },
            { header: '部門', key: 'deptName' },
            { header: '手配件数', key: 'count' },
            { header: '予定工数', key: 'plannedHours' },
            { header: '最大稼働率', key: 'peakRate' },
            { header: '超過日数', key: 'overBookedDays' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{load.error}</ErrorText>

      {load.loading ? <Loading /> : (
        <>
          <StatRow>
            <Stat label="社員" value={rows.length} format="qty" unit="名" />
            <Stat label="手配なし" value={rows.filter((r) => r.isFree).length} format="qty" unit="名" />
            <Stat
              label="超過あり" value={rows.filter((r) => r.overBookedDays > 0).length}
              format="qty" unit="名"
            />
            <Stat label="予定工数の合計" value={rows.reduce((s, r) => s + r.plannedHours, 0)} format="qty" unit="h" />
          </StatRow>

          <DataGrid
            rows={rows}
            rowKey={(r) => r.employeeId}
            maxHeight="58vh"
            empty="社員がいません。"
            columns={[
              { key: 'employeeNo', header: '社員番号', width: 95 },
              { key: 'employeeName', header: '氏名', width: 130 },
              { key: 'deptName', header: '部門', width: 140 },
              {
                key: 'count', header: '手配件数', width: 90, align: 'num',
                render: (r) => (r.overBookedDays > 0
                  ? <span className="minus">{r.count}</span> : r.count),
              },
              { key: 'plannedHours', header: '予定工数 (h)', width: 110, align: 'num', format: 'qty' },
              {
                key: 'peakRate', header: '最大稼働率', width: 180,
                render: (r) => (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <div
                      className={`bar ${r.peakRate > maxRate ? 'red' : r.peakRate === 0 ? '' : 'accent'}`}
                      style={{ flex: 1 }}
                    >
                      <span style={{ width: `${Math.min(100, r.peakRate)}%` }} />
                    </div>
                    <span
                      className={r.peakRate > maxRate ? 'minus' : ''}
                      style={{ fontFamily: 'var(--mono)', fontSize: 12 }}
                    >
                      {r.peakRate}%
                    </span>
                  </div>
                ),
              },
              {
                key: 'overBookedDays', header: '超過の日', width: 85, align: 'num',
                render: (r) => (r.overBookedDays > 0
                  ? <span className="minus">{r.overBookedDays}日</span> : '—'),
              },
              {
                key: 'isFree', header: '空き', width: 60, align: 'center',
                render: (r) => (r.isFree ? '○' : ''),
              },
            ]}
          />
        </>
      )}
    </>
  );
}
