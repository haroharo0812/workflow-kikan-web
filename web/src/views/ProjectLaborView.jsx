/**
 * 工数入力。
 *
 * 誰がどの工事に何時間かかったかを日ごとに入れ、
 * 月末にまとめて労務費として未成工事支出金へ振り替える。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money, qty, today } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, CheckBox, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead,
  Select, Stat, StatRow, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function ProjectLaborView() {
  const { user } = useSession();

  const [filter, setFilter] = useState({
    from: `${today().slice(0, 7)}-01`, to: today(), projectId: '', mine: true,
  });
  const [editing, setEditing] = useState(null);
  const [transferring, setTransferring] = useState(false);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const { data: projects } = useAsync(() => api.get('/api/construction/projects/open'), []);
  const { data: defaultRate } = useAsync(() => api.get('/api/construction/labor/default-rate'), []);

  const list = useAsync(() => api.get('/api/construction/labor' + qs(filter)), [filter]);
  const act = useAction(async () => { await list.reload(); });

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  return (
    <>
      <PageHead
        title="工数入力"
        description="工事ごとの作業時間を入れます。月末に労務費として工事原価へ振り替えます。"
      />

      <StatRow>
        <Stat label="表示中" value={rows.length} format="qty" unit="件" />
        <Stat label="合計時間" value={rows.reduce((s, r) => s + r.hours, 0)} format="qty" unit="h" />
        <Stat label="労務費" value={rows.reduce((s, r) => s + r.amount, 0)} />
        <Stat label="未振替" value={rows.filter((r) => !r.isTransferred).length} format="qty" unit="件" />
      </StatRow>

      <Toolbar note="振替済みの工数は編集できません。">
        <DateInput label="作業日 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="作業日 (まで)" value={filter.to} onChange={set('to')} />
        <Select
          label="工事" value={filter.projectId} onChange={set('projectId')} empty="すべて"
          style={{ minWidth: 220 }}
          options={(projects ?? []).map((p) => ({ value: String(p.projectId), label: p.displayName }))}
        />
        <CheckBox label="自分の入力分だけ" checked={filter.mine} onChange={set('mine')} />
        <button
          type="button" className="btn primary"
          onClick={() => setEditing({
            laborId: 0, projectId: '', userId: user.userId, workDate: today(),
            hours: 8, hourlyRate: defaultRate?.hourlyRate ?? 3500, workType: '', description: '',
          })}
        >
          工数を入力
        </button>
        {user.isAccountingStaff && (
          <button type="button" className="btn" onClick={() => setTransferring(true)}>
            労務費の振替
          </button>
        )}
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('工数', rows, [
            { header: '作業日', key: 'workDate' },
            { header: '工事番号', key: 'projectCode' },
            { header: '工事名', key: 'projectName' },
            { header: '作業者', key: 'userName' },
            { header: '時間', key: 'hours' },
            { header: '時間単価', key: 'hourlyRate' },
            { header: '金額', key: 'amount' },
            { header: '作業内容', key: 'workType' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error || act.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.laborId}
          onActivate={(r) => (r.isTransferred ? null : setEditing(r))}
          maxHeight="60vh"
          empty="この期間の工数がありません。"
          columns={[
            { key: 'workDate', header: '作業日', width: 100, format: 'date' },
            { key: 'projectCode', header: '工事番号', width: 110 },
            { key: 'projectName', header: '工事名' },
            { key: 'userName', header: '作業者', width: 110 },
            {
              key: 'hours', header: '時間', width: 70, align: 'num',
              render: (r) => `${qty(r.hours)}h`,
            },
            { key: 'hourlyRate', header: '時間単価', width: 100, align: 'num', format: 'money' },
            { key: 'amount', header: '金額', width: 110, align: 'num', format: 'money' },
            { key: 'workType', header: '作業内容', width: 120 },
            { key: 'description', header: '摘要' },
            {
              key: 'isTransferred', header: '振替', width: 60, align: 'center',
              render: (r) => (r.isTransferred ? '済' : ''),
            },
          ]}
        />
      )}

      {editing && (
        <LaborModal
          labor={editing}
          projects={projects ?? []}
          users={lookups?.users ?? []}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}

      {transferring && (
        <TransferModal onClose={() => setTransferring(false)} onDone={list.reload} />
      )}
    </>
  );
}

function LaborModal({ labor, projects, users, onClose, onChanged }) {
  const [l, setL] = useState(labor);
  const [issues, setIssues] = useState([]);
  const act = useAction(async () => { await onChanged(); });

  const set = (k) => (v) => setL((x) => ({ ...x, [k]: v }));

  const save = () => act.run(async () => {
    const found = await api.post('/api/construction/labor/validate', l);
    setIssues(found);
    if (found.some((i) => i.isError)) return;

    if (l.laborId) await api.put(`/api/construction/labor/${l.laborId}`, l);
    else await api.post('/api/construction/labor', l);
    onClose();
  });

  const errors = issues.filter((i) => i.isError);
  const warns = issues.filter((i) => !i.isError);

  return (
    <Modal
      title={l.laborId ? '工数の修正' : '工数の入力'}
      onClose={onClose}
      width={620}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          {l.laborId > 0 && (
            <button
              type="button" className="btn danger" disabled={act.busy}
              onClick={() => act.run(
                () => api.del(`/api/construction/labor/${l.laborId}`).then(onClose),
                { confirmMessage: 'この工数を削除します。よろしいですか。' })}
            >
              削除
            </button>
          )}
          <button type="button" className="btn primary" disabled={act.busy} onClick={save}>保存</button>
        </>
      )}
    >
      <div className="formgrid">
        <Select
          label="工事" value={String(l.projectId ?? '')} onChange={(v) => set('projectId')(Number(v))}
          empty="選んでください" style={{ minWidth: 260 }}
          options={projects.map((p) => ({ value: String(p.projectId), label: p.displayName }))}
        />
        <Select
          label="作業者" value={String(l.userId ?? '')} onChange={(v) => set('userId')(Number(v))}
          options={users.map((u) => ({ value: String(u.userId), label: u.userName }))}
        />
        <DateInput label="作業日" value={l.workDate} onChange={set('workDate')} />
        <TextInput
          label="作業時間 (h)" type="number" step="0.25" value={l.hours}
          onChange={(v) => set('hours')(Number(v) || 0)}
        />
        <TextInput
          label="時間単価" type="number" value={l.hourlyRate}
          onChange={(v) => set('hourlyRate')(Number(v) || 0)}
        />
        <TextInput label="作業内容" value={l.workType ?? ''} onChange={set('workType')} />
      </div>

      <TextInput label="摘要" value={l.description ?? ''} onChange={set('description')} />

      <div style={{ marginTop: 10, textAlign: 'right', fontFamily: 'var(--mono)' }}>
        労務費 {money(Math.round(Number(l.hours) * Number(l.hourlyRate)))} 円
      </div>

      {errors.length > 0 && (
        <WarnBox title="入力を確認してください">
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {errors.map((e, i) => <li key={i}>[{e.target}] {e.message}</li>)}
          </ul>
        </WarnBox>
      )}
      {warns.length > 0 && (
        <NoteBox title="確認">
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {warns.map((e, i) => <li key={i}>[{e.target}] {e.message}</li>)}
          </ul>
        </NoteBox>
      )}

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

/** 労務費の振替。その月の未振替の工数をまとめて未成工事支出金へ振り替える。 */
function TransferModal({ onClose, onDone }) {
  const [periodYm, setPeriodYm] = useState(today().slice(0, 7).replace('-', ''));
  const [journalDate, setJournalDate] = useState(today());
  const [postJournal, setPostJournal] = useState(true);
  const [result, setResult] = useState(null);

  const pending = useAsync(
    () => api.get('/api/construction/labor/pending' + qs({ periodYm })),
    [periodYm]);

  const act = useAction(async () => { await pending.reload(); await onDone(); });

  const rows = pending.data?.rows ?? [];
  const total = rows.reduce((s, r) => s + r.amount, 0);

  return (
    <Modal
      title="労務費の振替"
      onClose={onClose}
      width={760}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
          <button
            type="button" className="btn primary" disabled={act.busy || rows.length === 0}
            onClick={() => act.run(async () => {
              setResult(await api.post('/api/construction/labor/transfer',
                { periodYm, journalDate, postJournal }));
            })}
          >
            振り替える
          </button>
        </>
      )}
    >
      <NoteBox title="この操作で作る仕訳">
        借) 未成工事支出金 (工事別) ／ 貸) 給料手当。
        給与そのものは別途計上されている前提で、工事へ配分する振替として起票します。
      </NoteBox>

      <Toolbar>
        <TextInput
          label="対象年月 (yyyyMM)" value={periodYm} onChange={setPeriodYm}
          placeholder="202609" style={{ width: 130 }}
        />
        <DateInput label="計上日" value={journalDate} onChange={setJournalDate} />
        <CheckBox label="同時に転記する" checked={postJournal} onChange={setPostJournal} />
      </Toolbar>

      {result && (
        <NoteBox title="振り替えました">
          {result.count} 件 / {money(result.total)} 円を振り替えました (仕訳ID {result.journalId})。
        </NoteBox>
      )}

      {pending.loading ? <Loading /> : (
        <Card title={`${periodYm} の未振替の工数`}>
          <DataGrid
            rows={rows}
            rowKey={(r) => r.projectId}
            empty="未振替の工数はありません。"
            columns={[
              { key: 'projectCode', header: '工事番号', width: 120 },
              { key: 'projectName', header: '工事名' },
              { key: 'hours', header: '時間', width: 90, align: 'num', render: (r) => `${qty(r.hours)}h` },
              { key: 'amount', header: '労務費', width: 130, align: 'num', format: 'money' },
            ]}
          />
          <div style={{ marginTop: 8, textAlign: 'right', fontFamily: 'var(--mono)' }}>
            合計 {money(total)} 円
          </div>
        </Card>
      )}

      <ErrorText>{pending.error || act.error}</ErrorText>
    </Modal>
  );
}
