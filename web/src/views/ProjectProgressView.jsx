/**
 * 出来高査定と工事進行基準の収益計上。
 *
 * 月ごとに累計の出来高率を査定し、確定する。
 * 工事進行基準の工事は、その進捗率で当期の収益と原価を計上する。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
 '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money, percent, today } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, CheckBox, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead, Select,
  Stat, StatRow, StatusBadge, Tabs, TextArea, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function ProjectProgressView() {
  const [tab, setTab] = useState('progress');

  return (
    <>
      <PageHead
        title="出来高・進行基準"
        description="月ごとに出来高を査定し、工事進行基準の工事は進捗率で収益と原価を計上します。"
      />

      <Tabs
        active={tab} onChange={setTab}
        tabs={[{ key: 'progress', label: '出来高査定' }, { key: 'revenue', label: '進行基準の収益計上' }]}
      />

      {tab === 'progress' ? <ProgressTab /> : <RevenueTab />}
    </>
  );
}

/*============================================================
 * 出来高査定
 *==========================================================*/

function ProgressTab() {
  const [filter, setFilter] = useState({ projectId: '', periodYm: '' });
  const [editing, setEditing] = useState(null);

  const { data: projects } = useAsync(() => api.get('/api/construction/projects/open'), []);
  const list = useAsync(() => api.get('/api/construction/progress' + qs(filter)), [filter]);
  const act = useAction(async () => { await list.reload(); });

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  const newProgress = async () => {
    if (!filter.projectId) return;
    const periodYm = filter.periodYm || today().slice(0, 7).replace('-', '');
    setEditing(await api.get('/api/construction/progress/new'
      + qs({ projectId: filter.projectId, periodYm })));
  };

  return (
    <>
      <StatRow>
        <Stat label="表示中" value={rows.length} format="qty" unit="件" />
        <Stat label="当月出来高" value={rows.reduce((s, r) => s + r.monthlyAmount, 0)} />
        <Stat label="査定中" value={rows.filter((r) => !r.isFixed).length} format="qty" unit="件" />
      </StatRow>

      <Toolbar note="確定した査定は編集できません。工事を選んでから「査定を作る」を押します。">
        <Select
          label="工事" value={filter.projectId} onChange={set('projectId')} empty="すべて"
          style={{ minWidth: 240 }}
          options={(projects ?? []).map((p) => ({ value: String(p.projectId), label: p.displayName }))}
        />
        <TextInput
          label="対象年月 (yyyyMM)" value={filter.periodYm} onChange={set('periodYm')}
          placeholder="202609" style={{ width: 130 }}
        />
        <button type="button" className="btn primary" disabled={!filter.projectId} onClick={newProgress}>
          査定を作る
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('出来高査定', rows, [
            { header: '対象年月', key: 'periodYm' },
            { header: '工事番号', key: 'projectCode' },
            { header: '工事名', key: 'projectName' },
            { header: '査定日', key: 'assessmentDate' },
            { header: '出来高率', key: 'progressRate' },
            { header: '累計出来高', key: 'assessedAmount' },
            { header: '当月出来高', key: 'monthlyAmount' },
            { header: '状態', key: 'statusName' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error || act.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.progressId}
          onActivate={(r) => setEditing(r)}
          maxHeight="58vh"
          empty="出来高査定がありません。"
          columns={[
            { key: 'periodText', header: '対象年月', width: 110 },
            { key: 'projectCode', header: '工事番号', width: 110 },
            { key: 'projectName', header: '工事名' },
            { key: 'assessmentDate', header: '査定日', width: 100, format: 'date' },
            {
              key: 'progressRate', header: '出来高率', width: 130,
              render: (r) => (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <div className="bar accent" style={{ flex: 1 }}>
                    <span style={{ width: `${Math.min(100, r.progressRate)}%` }} />
                  </div>
                  <span style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>{percent(r.progressRate)}</span>
                </div>
              ),
            },
            { key: 'assessedAmount', header: '累計出来高', width: 130, align: 'num', format: 'money' },
            { key: 'monthlyAmount', header: '当月出来高', width: 130, align: 'num', format: 'money' },
            {
              key: 'status', header: '状態', width: 80,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
            { key: 'assessedByName', header: '査定者', width: 100 },
          ]}
        />
      )}

      {editing && (
        <ProgressModal progress={editing} onClose={() => setEditing(null)} onChanged={list.reload} />
      )}
    </>
  );
}

function ProgressModal({ progress, onClose, onChanged }) {
  const [g, setG] = useState(progress);
  const act = useAction(async () => { await onChanged(); });

  const editable = !g.isFixed;
  const set = (k) => (v) => setG((x) => ({ ...x, [k]: v }));

  const save = () => act.run(async () => {
    const saved = g.progressId
      ? await api.put(`/api/construction/progress/${g.progressId}`, g)
      : await api.post('/api/construction/progress', g);
    setG(saved);
  });

  return (
    <Modal
      title={`出来高査定 ${g.periodText ?? ''}`}
      onClose={onClose}
      width={620}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
          {editable && (
            <button type="button" className="btn primary" disabled={act.busy} onClick={save}>保存</button>
          )}
          {editable && g.progressId > 0 && (
            <>
              <button
                type="button" className="btn primary" disabled={act.busy}
                onClick={() => act.run(
                  async () => setG(await api.post(`/api/construction/progress/${g.progressId}/fix`)),
                  { confirmMessage: 'この査定を確定します。以後この月の出来高は変更できません。' })}
              >
                確定する
              </button>
              <button
                type="button" className="btn danger" disabled={act.busy}
                onClick={() => act.run(
                  () => api.del(`/api/construction/progress/${g.progressId}`).then(onClose),
                  { confirmMessage: 'この査定を削除します。よろしいですか。' })}
              >
                削除
              </button>
            </>
          )}
        </>
      )}
    >
      {g.projectCode && (
        <NoteBox title={`${g.projectCode} ${g.projectName}`}>
          前回までの累計出来高 {money(g.previousAmount)} 円。
        </NoteBox>
      )}

      <div className="formgrid">
        <TextInput label="対象年月" value={g.periodYm} readOnly />
        <DateInput label="査定日" value={g.assessmentDate} onChange={set('assessmentDate')} disabled={!editable} />
        <TextInput
          label="累計出来高率 (%)" type="number" step="0.1" value={g.progressRate}
          onChange={(v) => set('progressRate')(Number(v) || 0)} disabled={!editable}
        />
        <TextInput
          label="累計出来高 (税抜)" type="number" value={g.assessedAmount}
          onChange={(v) => set('assessedAmount')(Number(v) || 0)} disabled={!editable}
        />
      </div>

      <div style={{ marginTop: 10, textAlign: 'right', fontFamily: 'var(--mono)' }}>
        当月の出来高 {money(Number(g.assessedAmount) - Number(g.previousAmount))} 円
      </div>

      <TextArea label="備考" value={g.remarks ?? ''} onChange={set('remarks')} rows={2} disabled={!editable} />

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * 工事進行基準の収益計上
 *==========================================================*/

function RevenueTab() {
  const [projectId, setProjectId] = useState('');
  const [posting, setPosting] = useState(false);

  const { data: projects } = useAsync(() => api.get('/api/construction/projects'), []);
  const list = useAsync(
    () => api.get('/api/construction/revenue' + qs({ projectId })),
    [projectId]);

  const rows = list.data ?? [];
  const percentageProjects = (projects ?? []).filter((p) => p.isPercentage);

  return (
    <>
      <NoteBox title="工事進行基準">
        累計収益 = 請負金額 (税抜) × 進捗率、累計原価 = 実行予算 (税抜) × 進捗率 とし、
        前期までの計上済みを差し引いた分を当期に計上します。
      </NoteBox>

      <StatRow>
        <Stat label="計上件数" value={rows.length} format="qty" unit="件" />
        <Stat label="計上収益" value={rows.reduce((s, r) => s + r.revenueAmount, 0)} />
        <Stat label="計上原価" value={rows.reduce((s, r) => s + r.costAmount, 0)} />
        <Stat label="粗利" value={rows.reduce((s, r) => s + r.grossProfit, 0)} />
      </StatRow>

      <Toolbar note="工事進行基準の工事だけが対象です。">
        <Select
          label="工事" value={projectId} onChange={setProjectId} empty="すべて"
          style={{ minWidth: 260 }}
          options={percentageProjects.map((p) => ({ value: String(p.projectId), label: p.displayName }))}
        />
        <button
          type="button" className="btn primary"
          disabled={percentageProjects.length === 0}
          onClick={() => setPosting(true)}
        >
          収益を計上する
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('進行基準の収益', rows, [
            { header: '工事番号', key: 'projectCode' },
            { header: '工事名', key: 'projectName' },
            { header: '年度', key: 'fiscalYear' },
            { header: '期間', key: 'periodNo' },
            { header: '進捗率', key: 'recognizedRate' },
            { header: '収益', key: 'revenueAmount' },
            { header: '原価', key: 'costAmount' },
            { header: '粗利', key: 'grossProfit' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.projectRevenueId}
          maxHeight="56vh"
          empty="計上済みの収益がありません。"
          columns={[
            { key: 'projectCode', header: '工事番号', width: 110 },
            { key: 'projectName', header: '工事名' },
            { key: 'fiscalYear', header: '年度', width: 70, align: 'num' },
            { key: 'periodNo', header: '期間', width: 60, align: 'num' },
            {
              key: 'recognizedRate', header: '進捗率', width: 80, align: 'num',
              render: (r) => percent(r.recognizedRate),
            },
            { key: 'revenueAmount', header: '収益', width: 130, align: 'num', format: 'money' },
            { key: 'costAmount', header: '原価', width: 130, align: 'num', format: 'money' },
            { key: 'grossProfit', header: '粗利', width: 130, align: 'num', format: 'money' },
            { key: 'journalNo', header: '仕訳番号', width: 130 },
            {
              key: 'status', header: '状態', width: 80,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
          ]}
        />
      )}

      {posting && (
        <PostRevenueModal
          projects={percentageProjects}
          onClose={() => setPosting(false)}
          onDone={async () => { setPosting(false); await list.reload(); }}
        />
      )}
    </>
  );
}

function PostRevenueModal({ projects, onClose, onDone }) {
  const [form, setForm] = useState({
    projectId: '', fiscalYear: '', periodNo: 1, progressRate: 0,
  });
  const [calculated, setCalculated] = useState(null);
  const [journalDate, setJournalDate] = useState(today());
  const [postJournal, setPostJournal] = useState(true);

  const { data: years } = useAsync(() => api.get('/api/master/fiscal-years'), []);
  const act = useAction();

  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const fiscalYear = form.fiscalYear || years?.currentFiscalYear || '';

  const calculate = () => act.run(async () => {
    setCalculated(await api.get('/api/construction/revenue/calculate' + qs({
      projectId: form.projectId, fiscalYear, periodNo: form.periodNo, progressRate: form.progressRate,
    })));
  });

  const post = () => act.run(async () => {
    await api.post('/api/construction/revenue', {
      ...calculated, journalDate, postJournal,
    });
    await onDone();
  });

  return (
    <Modal
      title="工事進行基準の収益計上"
      onClose={onClose}
      width={720}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn" disabled={act.busy || !form.projectId} onClick={calculate}
          >
            計算する
          </button>
          <button
            type="button" className="btn primary"
            disabled={act.busy || !calculated
              || (calculated.revenueAmount <= 0 && calculated.costAmount <= 0)}
            onClick={post}
          >
            計上する
          </button>
        </>
      )}
    >
      <div className="formgrid">
        <Select
          label="工事" value={form.projectId} onChange={set('projectId')} empty="選んでください"
          style={{ minWidth: 260 }}
          options={projects.map((p) => ({ value: String(p.projectId), label: p.displayName }))}
        />
        <Select
          label="会計年度" value={String(fiscalYear)} onChange={(v) => set('fiscalYear')(Number(v))}
          options={(years?.years ?? []).map((y) => ({ value: String(y.fiscalYear), label: `${y.fiscalYear}年度` }))}
        />
        <TextInput
          label="期間" type="number" value={form.periodNo}
          onChange={(v) => set('periodNo')(Number(v) || 1)}
        />
        <TextInput
          label="累計進捗率 (%)" type="number" step="0.1" value={form.progressRate}
          onChange={(v) => set('progressRate')(Number(v) || 0)}
        />
        <DateInput label="計上日" value={journalDate} onChange={setJournalDate} />
        <CheckBox label="同時に転記する" checked={postJournal} onChange={setPostJournal} />
      </div>

      {calculated && (
        <Card title="当期に計上する額">
          <StatRow>
            <Stat label="収益" value={calculated.revenueAmount} />
            <Stat label="原価" value={calculated.costAmount} />
            <Stat label="粗利" value={calculated.revenueAmount - calculated.costAmount} />
          </StatRow>
          {calculated.revenueAmount <= 0 && calculated.costAmount <= 0 && (
            <WarnBox title="計上する金額がありません">
              前期までの計上済みが、今回の累計に追いついています。進捗率を確認してください。
            </WarnBox>
          )}
        </Card>
      )}

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}
