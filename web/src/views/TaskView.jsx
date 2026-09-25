/**
 * 作業依頼。
 *
 * 「誰に何をいつまでに」を登録し、担当者が状態と進捗を更新していく。
 * 承認をもらう申請 (汎用申請) とは目的が違い、日々の作業を割り当てて追いかけるためのもの。
 *
 *   新規 → 担当割当 → 対応中 → 確認待ち → 完了 → 終了
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { percent, qty } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, CheckBox, ConfirmModal, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox,
  NumberInput, PageHead, ReasonModal, Select, Stat, StatRow, StatusBadge, Tabs,
  TextArea, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

const STATUSES = [
  { value: 'NEW', label: '新規' },
  { value: 'ASSIGNED', label: '担当割当' },
  { value: 'IN_PROGRESS', label: '対応中' },
  { value: 'REVIEW', label: '確認待ち' },
  { value: 'DONE', label: '完了' },
  { value: 'CLOSED', label: '終了' },
  { value: 'CANCELED', label: '取消' },
];

const PRIORITIES = [
  { value: 'LOW', label: '低' },
  { value: 'NORMAL', label: '通常' },
  { value: 'HIGH', label: '高' },
  { value: 'URGENT', label: '緊急' },
];

const TASK_TYPES = [
  { value: 'REQUEST', label: '依頼' },
  { value: 'BUG', label: '不具合' },
  { value: 'IMPROVE', label: '改善' },
  { value: 'OTHER', label: 'その他' },
];

const RELATED_TYPES = [
  { value: 'PROJECT', label: '工事' },
  { value: 'REQUEST', label: '汎用申請' },
  { value: 'ORDER', label: '発注' },
  { value: 'INVOICE', label: '請求' },
  { value: 'LOT', label: '製造ロット' },
];

export default function TaskView() {
  const [tab, setTab] = useState('list');

  return (
    <>
      <PageHead
        title="作業依頼"
        description="「誰に何をいつまでに」を登録し、担当者が状態と進捗を更新していきます。"
      />

      <Tabs
        active={tab} onChange={setTab}
        tabs={[{ key: 'list', label: '依頼一覧' }, { key: 'workload', label: '担当者ごとの状況' }]}
      />

      {tab === 'list' ? <ListTab /> : <WorkloadTab />}
    </>
  );
}

/*============================================================
 * 依頼一覧
 *==========================================================*/

function ListTab() {
  const { user } = useSession();

  const [filter, setFilter] = useState({
    status: '', priority: '', assigneeUserId: '', deptCode: '',
    openOnly: true, overdueOnly: false, keyword: '',
  });

  const [editing, setEditing] = useState(null);
  const [message, setMessage] = useState('');

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(() => api.get('/api/board/tasks' + qs(filter)), [filter, message]);

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  const overdue = rows.filter((r) => r.isOverdue);
  const mine = rows.filter((r) => r.assigneeUserId === user.userId);

  return (
    <>
      {overdue.length > 0 && !filter.overdueOnly && (
        <WarnBox title={`期限を過ぎた作業が ${overdue.length} 件あります`}>
          {overdue.slice(0, 4).map((r) => `${r.taskNo} ${r.title}`).join('、')}
          {overdue.length > 4 ? ' ほか' : ''}。
        </WarnBox>
      )}

      {message && <NoteBox title="実行しました">{message}</NoteBox>}

      <Toolbar note="行をダブルクリックすると、内容と対応履歴を開きます。">
        <Select label="状態" value={filter.status} onChange={set('status')} empty="すべて" options={STATUSES} />
        <Select label="優先度" value={filter.priority} onChange={set('priority')} empty="すべて" options={PRIORITIES} />
        <Select
          label="担当者" value={filter.assigneeUserId} onChange={set('assigneeUserId')} empty="すべて"
          options={(lookups?.users ?? []).map((u) => ({ value: String(u.userId), label: u.userName }))}
        />
        <Select
          label="部門" value={filter.deptCode} onChange={set('deptCode')} empty="すべて"
          options={(lookups?.departments ?? []).map((d) => ({ value: d.deptCode, label: d.deptName }))}
        />
        <TextInput label="件名・番号" value={filter.keyword} onChange={set('keyword')} placeholder="部分一致" />
        <CheckBox label="未完了だけ" checked={filter.openOnly} onChange={set('openOnly')} />
        <CheckBox label="期限超過だけ" checked={filter.overdueOnly} onChange={set('overdueOnly')} />
        <button
          type="button" className="btn primary"
          onClick={() => api.get('/api/board/tasks/new').then(setEditing)}
        >
          依頼を作成
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('作業依頼', rows, [
            { header: '番号', key: 'taskNo' },
            { header: '件名', key: 'title' },
            { header: '優先度', key: 'priorityName' },
            { header: '状態', key: 'statusName' },
            { header: '進捗', key: 'progressRate' },
            { header: '依頼者', key: 'requesterName' },
            { header: '担当者', key: 'assigneeName' },
            { header: '部門', key: 'deptName' },
            { header: '開始', key: 'startDate' },
            { header: '期限', key: 'dueDate' },
            { header: '完了', key: 'doneDate' },
            { header: '見積工数', key: 'estimatedHours' },
            { header: '実績工数', key: 'actualHours' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <>
          <StatRow>
            <Stat label="表示中" value={rows.length} format="qty" unit="件" />
            <Stat label="自分が担当" value={mine.length} format="qty" unit="件" />
            <Stat label="期限超過" value={overdue.length} format="qty" unit="件" />
            <Stat label="見積工数" value={rows.reduce((s, r) => s + r.estimatedHours, 0)} format="qty" unit="h" />
            <Stat label="実績工数" value={rows.reduce((s, r) => s + r.actualHours, 0)} format="qty" unit="h" />
          </StatRow>

          <DataGrid
            rows={rows}
            rowKey={(r) => r.taskId}
            onActivate={(r) => api.get(`/api/board/tasks/${r.taskId}`).then(setEditing)}
            maxHeight="56vh"
            empty="条件に合う作業依頼がありません。"
            columns={[
              { key: 'taskNo', header: '番号', width: 145 },
              {
                key: 'priority', header: '優先', width: 60,
                render: (r) => (['URGENT', 'HIGH'].includes(r.priority)
                  ? <b className="minus">{r.priorityName}</b> : r.priorityName),
              },
              { key: 'title', header: '件名', width: 280 },
              {
                key: 'status', header: '状態', width: 90,
                render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
              },
              {
                key: 'progressRate', header: '進捗', width: 140,
                render: (r) => (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <div className="bar accent" style={{ flex: 1 }}>
                      <span style={{ width: `${r.progressRate}%` }} />
                    </div>
                    <span style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>{r.progressRate}%</span>
                  </div>
                ),
              },
              { key: 'assigneeName', header: '担当者', width: 110 },
              { key: 'requesterName', header: '依頼者', width: 110 },
              {
                key: 'dueDate', header: '期限', width: 110,
                render: (r) => (r.isOverdue
                  ? <span className="minus">{r.dueDate}</span> : (r.dueDate ?? '—')),
              },
              {
                key: 'hours', header: '工数 (実績/見積)', width: 130, align: 'num',
                render: (r) => (
                  <span className={r.isOverEstimate ? 'minus' : ''}>
                    {qty(r.actualHours)} / {qty(r.estimatedHours)}
                  </span>
                ),
              },
              { key: 'relatedId', header: '関連', width: 70, align: 'center',
                render: (r) => (r.relatedId ? '有' : '') },
            ]}
          />
        </>
      )}

      {editing && (
        <TaskModal
          task={editing}
          lookups={lookups}
          onClose={() => setEditing(null)}
          onChanged={(note) => { setMessage(note); setEditing(null); }}
        />
      )}
    </>
  );
}

/*============================================================
 * 編集・対応
 *==========================================================*/

function TaskModal({ task, lookups, onClose, onChanged }) {
  const [t, setT] = useState(task);
  const [tab, setTab] = useState('detail');
  const [issues, setIssues] = useState([]);
  const [canceling, setCanceling] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const act = useAction(async () => {});
  const isNew = !t.taskId;

  const { data: related } = useAsync(
    () => (t.relatedType ? api.get(`/api/board/tasks/related?relatedType=${t.relatedType}`)
      : Promise.resolve([])),
    [t.relatedType]);

  const set = (k) => (v) => setT((x) => ({ ...x, [k]: v }));

  const errors = issues.filter((i) => i.isError);
  const warnings = issues.filter((i) => !i.isError);

  async function save() {
    const found = await api.post('/api/board/tasks/validate', t);
    setIssues(found);
    if (found.some((i) => i.isError)) return;

    const saved = await api.post('/api/board/tasks', t);
    onChanged(`${saved.taskNo} を保存しました。`);
  }

  return (
    <Modal
      title={isNew ? '作業依頼の作成' : `${t.taskNo}　${t.title}`}
      onClose={onClose}
      width={880}
      footer={(
        <>
          {!isNew && (
            <button
              type="button" className="btn danger" style={{ marginRight: 'auto' }}
              onClick={() => setDeleting(true)}
            >
              削除
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          {t.isEditable && (
            <button
              type="button" className="btn primary" disabled={act.busy}
              onClick={() => act.run(save)}
            >
              保存
            </button>
          )}
        </>
      )}
    >
      {!t.isEditable && (
        <WarnBox title="取り消し済み">取り消した作業依頼は変更できません。</WarnBox>
      )}

      <Tabs
        active={tab} onChange={setTab}
        tabs={[
          { key: 'detail', label: '内容' },
          ...(isNew ? [] : [
            { key: 'progress', label: '進捗を更新' },
            { key: 'history', label: `対応履歴 (${t.comments?.length ?? 0})` },
          ]),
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

      {tab === 'detail' && (
        <>
          <TextInput label="件名" value={t.title} onChange={set('title')} disabled={!t.isEditable} />

          <div className="formgrid">
            <Select label="種類" value={t.taskType} onChange={set('taskType')} options={TASK_TYPES} disabled={!t.isEditable} />
            <Select label="優先度" value={t.priority} onChange={set('priority')} options={PRIORITIES} disabled={!t.isEditable} />
            <Select label="状態" value={t.status} onChange={set('status')} options={STATUSES} disabled={!t.isEditable} />
            <NumberInput
              label="進捗 (%)" value={t.progressRate} min={0} max={100} disabled={!t.isEditable}
              onChange={(v) => set('progressRate')(Math.min(100, Math.max(0, Number(v) || 0)))}
            />
            <Select
              label="担当者" value={t.assigneeUserId ?? ''} empty="未割当" disabled={!t.isEditable}
              onChange={(v) => set('assigneeUserId')(v ? Number(v) : null)}
              options={(lookups?.users ?? []).map((u) => ({
                value: String(u.userId), label: `${u.userName} (${u.deptName})`,
              }))}
            />
            <Select
              label="部門" value={t.deptCode ?? ''} onChange={set('deptCode')} empty="指定しない"
              disabled={!t.isEditable}
              options={(lookups?.departments ?? []).map((d) => ({
                value: d.deptCode, label: d.deptName,
              }))}
            />
            <DateInput label="開始日" value={t.startDate ?? ''} onChange={(v) => set('startDate')(v || null)} disabled={!t.isEditable} />
            <DateInput label="期限" value={t.dueDate ?? ''} onChange={(v) => set('dueDate')(v || null)} disabled={!t.isEditable} />
            <DateInput label="完了日" value={t.doneDate ?? ''} onChange={(v) => set('doneDate')(v || null)} disabled={!t.isEditable} />
            <NumberInput
              label="見積工数 (h)" value={t.estimatedHours} step="0.5" disabled={!t.isEditable}
              onChange={(v) => set('estimatedHours')(Number(v) || 0)}
            />
            <TextInput label="実績工数 (h)" value={qty(t.actualHours)} readOnly />
            <Select
              label="関連の種類" value={t.relatedType ?? ''} empty="なし" disabled={!t.isEditable}
              onChange={(v) => setT((x) => ({ ...x, relatedType: v || null, relatedId: null }))}
              options={RELATED_TYPES}
            />
          </div>

          {t.relatedType && (
            <Select
              label="関連する伝票" value={t.relatedId ?? ''} empty="選んでください"
              onChange={(v) => set('relatedId')(v ? Number(v) : null)}
              disabled={!t.isEditable}
              options={(related ?? []).map((r) => ({ value: String(r.id), label: r.name }))}
            />
          )}

          <TextArea
            label="内容" value={t.description ?? ''} onChange={set('description')}
            rows={6} disabled={!t.isEditable}
          />

          {!isNew && (
            <div className="kv" style={{ marginTop: 8 }}>
              <dt>依頼者</dt><dd>{t.requesterName}</dd>
              <dt>登録</dt><dd>{t.createdAt}</dd>
              {t.relatedName && (<><dt>関連</dt><dd>{t.relatedName}</dd></>)}
              {t.isEditable && (
                <>
                  <dt>取り消し</dt>
                  <dd>
                    <button type="button" className="btn small" onClick={() => setCanceling(true)}>
                      この依頼を取り消す
                    </button>
                  </dd>
                </>
              )}
            </div>
          )}
        </>
      )}

      {tab === 'progress' && (
        <ProgressTab task={t} onDone={onChanged} />
      )}

      {tab === 'history' && (
        <HistoryTab task={t} onDone={onChanged} />
      )}

      <ErrorText>{act.error}</ErrorText>

      {canceling && (
        <ReasonModal
          title="作業依頼を取り消します"
          message={`${t.taskNo} ${t.title} を取り消します。記録は残ります。`}
          confirmLabel="取り消す"
          onClose={() => setCanceling(false)}
          onConfirm={(reason) => act.run(async () => {
            await api.post(`/api/board/tasks/${t.taskId}/cancel`, { reason });
            setCanceling(false);
            onChanged('作業依頼を取り消しました。');
          })}
        />
      )}

      {deleting && (
        <ConfirmModal
          title="作業依頼を削除します"
          message={`${t.taskNo} ${t.title} を削除します。対応履歴もあわせて消えます。`
            + '記録を残したいときは「取り消す」を使ってください。'}
          danger
          onClose={() => setDeleting(false)}
          onConfirm={() => act.run(async () => {
            await api.del(`/api/board/tasks/${t.taskId}`);
            setDeleting(false);
            onChanged('作業依頼を削除しました。');
          })}
        />
      )}
    </Modal>
  );
}

/** 状態・進捗・作業時間をまとめて更新する。 */
function ProgressTab({ task, onDone }) {
  const [v, setV] = useState({
    status: task.status,
    progressRate: task.progressRate,
    spentHours: 0,
    comment: '',
  });

  const act = useAction(async () => {});
  const set = (k) => (x) => setV((s) => ({ ...s, [k]: x }));

  return (
    <>
      <NoteBox title="更新のしかた">
        「完了」「終了」にすると、進捗は 100%、完了日は今日が入ります。
        「対応中」にしたときに開始日が空なら、今日を入れます。作業時間は実績工数に足されます。
      </NoteBox>

      <div className="formgrid">
        <Select
          label="状態" value={v.status} options={STATUSES}
          onChange={(x) => setV((s) => ({
            ...s,
            status: x,
            progressRate: ['DONE', 'CLOSED'].includes(x) ? 100 : s.progressRate,
          }))}
        />
        <NumberInput
          label="進捗 (%)" value={v.progressRate} min={0} max={100}
          onChange={(x) => set('progressRate')(Math.min(100, Math.max(0, Number(x) || 0)))}
        />
        <NumberInput
          label="今回の作業時間 (h)" value={v.spentHours} step="0.5"
          onChange={(x) => set('spentHours')(Number(x) || 0)}
        />
      </div>

      <TextArea label="コメント" value={v.comment} onChange={set('comment')} rows={4} />

      <Toolbar>
        <button
          type="button" className="btn primary" disabled={act.busy}
          onClick={() => act.run(async () => {
            await api.post(`/api/board/tasks/${task.taskId}/progress`, v);
            onDone('進捗を更新しました。');
          })}
        >
          進捗を更新
        </button>
        <button
          type="button" className="btn"
          disabled={act.busy || (!v.comment.trim() && v.spentHours <= 0)}
          onClick={() => act.run(async () => {
            await api.post(`/api/board/tasks/${task.taskId}/comments`, {
              comment: v.comment, spentHours: v.spentHours,
            });
            onDone('コメントを追加しました。');
          })}
        >
          コメントだけ追加
        </button>
      </Toolbar>

      <ErrorText>{act.error}</ErrorText>
    </>
  );
}

/** 対応履歴。状態・進捗・担当者の変化をそのまま並べる。 */
function HistoryTab({ task }) {
  const comments = task.comments ?? [];

  return (
    <>
      <NoteBox title="対応履歴">
        状態・進捗・担当者が変わるたびに、その差分が記録されます。
      </NoteBox>

      <div style={{ maxHeight: '48vh', overflowY: 'auto' }}>
        {comments.length === 0 && <div style={{ color: 'var(--sub)' }}>履歴がありません。</div>}
        {comments.map((c) => (
          <Card key={c.taskCommentId} style={{ marginBottom: 8 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <b>{c.createdByName}</b>
              <span style={{ color: 'var(--sub)', fontSize: 12.5 }}>{c.createdAt}</span>
              {c.spentHours > 0 && (
                <span style={{ fontFamily: 'var(--mono)', fontSize: 12.5 }}>
                  作業 {qty(c.spentHours)}h
                </span>
              )}
            </div>

            <div style={{ fontSize: 12.5, color: 'var(--sub)', marginTop: 2 }}>
              {c.statusBefore && c.statusBefore !== c.statusAfter
                && `状態 : ${c.statusBeforeName} → ${c.statusAfterName}　`}
              {c.progressBefore !== null && c.progressBefore !== c.progressAfter
                && `進捗 : ${c.progressBefore}% → ${c.progressAfter}%　`}
              {c.assigneeBefore !== c.assigneeAfter
                && `担当 : ${c.assigneeBeforeName ?? '未割当'} → ${c.assigneeAfterName ?? '未割当'}`}
            </div>

            {c.comment && (
              <div style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{c.comment}</div>
            )}
          </Card>
        ))}
      </div>
    </>
  );
}

/*============================================================
 * 担当者ごとの状況
 *==========================================================*/

function WorkloadTab() {
  const list = useAsync(() => api.get('/api/board/tasks/workload'), []);
  const rows = list.data ?? [];
  const max = Math.max(1, ...rows.map((r) => r.openCount));

  return (
    <>
      <NoteBox title="未完了の件数">
        完了・終了・取消を除いた件数です。期限を過ぎているものは別に数えます。
      </NoteBox>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <>
          <StatRow>
            <Stat label="担当者" value={rows.length} format="qty" unit="名" />
            <Stat label="未完了の合計" value={rows.reduce((s, r) => s + r.openCount, 0)} format="qty" unit="件" />
            <Stat label="期限超過の合計" value={rows.reduce((s, r) => s + r.overdueCount, 0)} format="qty" unit="件" />
          </StatRow>

          <DataGrid
            rows={rows}
            rowKey={(r) => r.userId}
            maxHeight="58vh"
            empty="未完了の作業依頼がありません。"
            columns={[
              { key: 'userName', header: '担当者', width: 160 },
              { key: 'openCount', header: '未完了', width: 85, align: 'num' },
              {
                key: 'bar', header: '', width: 220,
                render: (r) => (
                  <div className={`bar ${r.overdueCount > 0 ? 'amber' : 'accent'}`}>
                    <span style={{ width: `${r.openCount / max * 100}%` }} />
                  </div>
                ),
              },
              {
                key: 'overdueCount', header: '期限超過', width: 95, align: 'num',
                render: (r) => (r.overdueCount > 0
                  ? <span className="minus">{r.overdueCount}</span> : '—'),
              },
              {
                key: 'rate', header: '超過の割合', width: 110, align: 'num',
                render: (r) => percent(r.openCount === 0 ? 0 : r.overdueCount / r.openCount * 100),
              },
            ]}
          />
        </>
      )}
    </>
  );
}
