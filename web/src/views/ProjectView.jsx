/**
 * 工事管理。
 *
 * 工事マスタと実行予算 (版管理) をここで扱う。
 * 原価は仕訳の工事コードに集まり、完成時に完成工事原価へ振り替える。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { date, money, percent, today } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  CheckBox, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead, ReasonModal,
  Select, Stat, StatRow, StatusBadge, Tabs, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

const STATUSES = [
  { value: 'PLANNED', label: '計画' },
  { value: 'ORDERED', label: '受注' },
  { value: 'ACTIVE', label: '施工中' },
  { value: 'DONE', label: '完成' },
  { value: 'CLOSED', label: '精算済' },
  { value: 'CANCELED', label: '中止' },
];

export default function ProjectView() {
  const { user } = useSession();

  const [filter, setFilter] = useState({ status: '', partnerCode: '', deptCode: '', keyword: '', activeOnly: true });
  const [editing, setEditing] = useState(null);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(() => api.get('/api/construction/projects' + qs(filter)), [filter]);

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  return (
    <>
      <PageHead
        title="工事管理"
        description="工事マスタと実行予算を管理します。原価は発注の検収・経費精算・工数の振替から集まります。"
      />

      <StatRow>
        <Stat label="表示中" value={rows.length} format="qty" unit="件" />
        <Stat label="施工中" value={rows.filter((r) => r.status === 'ACTIVE').length} format="qty" unit="件" />
        <Stat label="請負金額の合計" value={rows.reduce((s, r) => s + r.contractAmount, 0)} />
        <Stat
          label="進行基準" format="qty" unit="件"
          value={rows.filter((r) => r.isPercentage).length}
        />
      </StatRow>

      <Toolbar note="行をダブルクリックすると内容を開きます。">
        <Select label="状態" value={filter.status} onChange={set('status')} empty="すべて" options={STATUSES} />
        <Select
          label="発注者" value={filter.partnerCode} onChange={set('partnerCode')} empty="すべて"
          options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
        />
        <Select
          label="施工部門" value={filter.deptCode} onChange={set('deptCode')} empty="すべて"
          options={(lookups?.departments ?? [])
            .filter((d) => d.deptCode !== '*')
            .map((d) => ({ value: d.deptCode, label: d.deptName }))}
        />
        <TextInput label="キーワード" value={filter.keyword} onChange={set('keyword')} />
        <CheckBox label="有効なものだけ" checked={filter.activeOnly} onChange={set('activeOnly')} />
        <button
          type="button" className="btn primary"
          onClick={async () => setEditing({ isNew: true, project: await api.get('/api/construction/projects/new') })}
        >
          工事を登録
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('工事一覧', rows, [
            { header: '工事番号', key: 'projectCode' },
            { header: '工事名', key: 'projectName' },
            { header: '発注者', key: 'partnerName' },
            { header: '施工部門', key: 'deptName' },
            { header: '請負金額', key: 'contractAmount' },
            { header: '着工', key: 'startDate' },
            { header: '完成予定', key: 'endDate' },
            { header: '収益認識', key: 'recognitionName' },
            { header: '状態', key: 'statusName' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.projectId}
          onActivate={(r) => setEditing({ isNew: false, projectId: r.projectId })}
          maxHeight="58vh"
          empty="条件に合う工事がありません。"
          columns={[
            { key: 'projectCode', header: '工事番号', width: 110 },
            { key: 'projectName', header: '工事名' },
            { key: 'partnerName', header: '発注者', width: 150 },
            { key: 'deptName', header: '施工部門', width: 110 },
            { key: 'contractAmount', header: '請負金額', width: 125, align: 'num', format: 'money' },
            { key: 'startDate', header: '着工', width: 95, format: 'date' },
            {
              key: 'endDate', header: '完成予定', width: 100,
              render: (r) => (r.endDate
                ? (
                  <span className={r.status === 'ACTIVE' && r.endDate < today() ? 'minus' : ''}>
                    {date(r.endDate)}
                  </span>
                )
                : ''),
            },
            { key: 'recognitionName', header: '収益認識', width: 105 },
            {
              key: 'isJv', header: 'JV', width: 70, align: 'center',
              render: (r) => (r.isJv ? `${percent(r.jvShareRate)}` : ''),
            },
            {
              key: 'status', header: '状態', width: 80,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
          ]}
        />
      )}

      {editing && (
        <ProjectModal
          projectId={editing.projectId}
          initial={editing.project}
          isNew={editing.isNew}
          lookups={lookups}
          user={user}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

/*============================================================
 * 工事の登録・編集
 *==========================================================*/

function ProjectModal({ projectId, initial, isNew, lookups, user, onClose, onChanged }) {
  const [p, setP] = useState(initial ?? null);
  const [tab, setTab] = useState('basic');
  const [issues, setIssues] = useState([]);
  const [completing, setCompleting] = useState(false);
  const [canceling, setCanceling] = useState(false);

  const loaded = useAsync(
    () => (projectId ? api.get(`/api/construction/projects/${projectId}`).then((d) => { setP(d); return d; })
      : Promise.resolve(null)),
    [projectId]);

  const cost = useAsync(
    () => (projectId ? api.get(`/api/construction/projects/${projectId}/cost`) : Promise.resolve(null)),
    [projectId]);

  const act = useAction(async () => { await onChanged(); });

  if (projectId && (loaded.loading || !p)) {
    return <Modal title="工事" onClose={onClose}><Loading /></Modal>;
  }

  const editable = p.isEditable !== false;
  const set = (k) => (v) => setP((x) => ({ ...x, [k]: v }));

  const check = () => act.run(async () => {
    setIssues(await api.post('/api/construction/projects/validate', { ...p, isNew }));
  });

  const save = () => act.run(async () => {
    const saved = isNew
      ? await api.post('/api/construction/projects', p)
      : await api.put(`/api/construction/projects/${p.projectId}`, p);
    setP(saved);
    setIssues([]);
  });

  const errors = issues.filter((i) => i.isError);
  const warns = issues.filter((i) => !i.isError);

  return (
    <>
      <Modal
        title={p.projectCode ? `工事 ${p.projectCode} ${p.projectName}` : '工事の登録'}
        onClose={onClose}
        width={1040}
        footer={(
          <>
            <button type="button" className="btn" onClick={onClose}>閉じる</button>
            {editable && (
              <>
                <button type="button" className="btn" disabled={act.busy} onClick={check}>入力を確認</button>
                <button type="button" className="btn primary" disabled={act.busy} onClick={save}>保存</button>
              </>
            )}
            {p.projectId > 0 && p.status === 'PLANNED' && (
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => act.run(async () => setP(
                  await api.post(`/api/construction/projects/${p.projectId}/status`, { status: 'ORDERED' })))}
              >
                受注にする
              </button>
            )}
            {p.projectId > 0 && p.status === 'ORDERED' && (
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => act.run(async () => setP(
                  await api.post(`/api/construction/projects/${p.projectId}/status`, { status: 'ACTIVE' })))}
              >
                施工中にする
              </button>
            )}
            {p.projectId > 0 && p.status === 'ACTIVE' && user.isAccountingStaff && (
              <button type="button" className="btn primary" disabled={act.busy} onClick={() => setCompleting(true)}>
                完成工事振替
              </button>
            )}
            {p.projectId > 0 && p.status === 'DONE' && user.isAccountingStaff && (
              <button type="button" className="btn" disabled={act.busy} onClick={() => setCanceling(true)}>
                完成の取消
              </button>
            )}
          </>
        )}
      >
        {p.status === 'DONE' && (
          <NoteBox title="完成済み">
            {date(p.actualEndDate)} に完成工事振替を行いました。仕訳 {p.transferJournalNo}。
          </NoteBox>
        )}

        <Tabs
          active={tab} onChange={setTab}
          tabs={[
            { key: 'basic', label: '基本' },
            { key: 'jv', label: 'JV 構成' },
            { key: 'budget', label: '実行予算', disabled: !p.projectId },
          ].filter((t) => !t.disabled)}
        />

        {tab === 'basic' && (
          <>
            {cost.data && (
              <StatRow>
                <Stat label="請負金額" value={cost.data.contractAmount} />
                <Stat label="実行予算" value={cost.data.budgetAmount} />
                <Stat label="実績原価" value={cost.data.actualCost} />
                <Stat label="予算残" value={cost.data.budgetRemaining} />
                <Stat label="消化率" value={cost.data.costRate} format="percent" />
              </StatRow>
            )}

            <div className="formgrid">
              <TextInput label="工事番号" value={p.projectCode} onChange={set('projectCode')} disabled={!editable || !isNew} />
              <TextInput label="工事名" value={p.projectName} onChange={set('projectName')} disabled={!editable} />
              <TextInput label="カナ" value={p.projectKana ?? ''} onChange={set('projectKana')} disabled={!editable} />
              <Select
                label="発注者" value={p.partnerCode} onChange={set('partnerCode')} empty="選んでください"
                disabled={!editable}
                options={(lookups?.partners ?? []).map((x) => ({ value: x.partnerCode, label: x.partnerName }))}
              />
              <Select
                label="施工部門" value={p.deptCode} onChange={set('deptCode')} disabled={!editable}
                options={(lookups?.departments ?? [])
                  .filter((d) => d.deptCode !== '*')
                  .map((d) => ({ value: d.deptCode, label: d.deptName }))}
              />
              <Select
                label="工事担当者" value={String(p.managerUserId ?? '')}
                onChange={(v) => set('managerUserId')(v ? Number(v) : null)} empty="未定"
                disabled={!editable}
                options={(lookups?.users ?? []).map((u) => ({ value: String(u.userId), label: u.userName }))}
              />
              <TextInput label="現場住所" value={p.siteAddress ?? ''} onChange={set('siteAddress')} disabled={!editable} />
              <TextInput
                label="請負金額 (税込)" type="number" value={p.contractAmount}
                onChange={(v) => set('contractAmount')(Number(v) || 0)} disabled={!editable}
              />
              <DateInput label="契約日" value={p.contractDate ?? ''} onChange={set('contractDate')} disabled={!editable} />
              <DateInput label="着工日" value={p.startDate ?? ''} onChange={set('startDate')} disabled={!editable} />
              <DateInput label="完成予定日" value={p.endDate ?? ''} onChange={set('endDate')} disabled={!editable} />
              <Select
                label="収益認識" value={p.recognitionMethod} onChange={set('recognitionMethod')}
                disabled={!editable}
                options={[
                  { value: 'COMPLETED', label: '工事完成基準' },
                  { value: 'PERCENTAGE', label: '工事進行基準' },
                ]}
              />
              <CheckBox label="JV (共同企業体)" checked={p.isJv} onChange={set('isJv')} disabled={!editable} />
              <CheckBox label="有効" checked={p.isActive} onChange={set('isActive')} disabled={!editable} />
            </div>

            <TextInput label="備考" value={p.remarks ?? ''} onChange={set('remarks')} disabled={!editable} />
          </>
        )}

        {tab === 'jv' && (
          <JvTab p={p} setP={setP} lookups={lookups} editable={editable} />
        )}

        {tab === 'budget' && <BudgetTab projectId={p.projectId} />}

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

      {completing && (
        <CompleteModal
          project={p}
          cost={cost.data}
          onClose={() => setCompleting(false)}
          onDone={(updated) => { setCompleting(false); setP(updated); onChanged(); }}
        />
      )}

      {canceling && (
        <ReasonModal
          title="完成工事振替の取消"
          message="赤伝を起こして施工中に戻します。理由を入力してください。"
          confirmLabel="取り消す"
          onClose={() => setCanceling(false)}
          onConfirm={(reason) => {
            setCanceling(false);
            act.run(async () => {
              setP(await api.post(`/api/construction/projects/${p.projectId}/cancel-completion`, { reason }));
            });
          }}
        />
      )}
    </>
  );
}

function JvTab({ p, setP, lookups, editable }) {
  const setRow = (i, k, v) => setP((x) => ({
    ...x, jvMembers: x.jvMembers.map((m, j) => (i === j ? { ...m, [k]: v } : m)),
  }));

  const total = (p.jvMembers ?? []).reduce((s, m) => s + Number(m.shareRate ?? 0), 0);

  return (
    <>
      <NoteBox title="JV の出資比率">
        構成員の合計は 100% にしてください。原価と収益は自社の出資比率で按分して見ます。
        現在の合計 {percent(total)}。
      </NoteBox>

      <div className="formgrid" style={{ marginBottom: 10 }}>
        <TextInput
          label="自社の出資比率 (%)" type="number" value={p.jvShareRate}
          onChange={(v) => setP((x) => ({ ...x, jvShareRate: Number(v) || 0 }))}
          disabled={!editable || !p.isJv}
        />
        <CheckBox
          label="自社が幹事会社" checked={p.isSponsor}
          onChange={(v) => setP((x) => ({ ...x, isSponsor: v }))}
          disabled={!editable || !p.isJv}
        />
      </div>

      <div className="gridwrap">
        <table className="grid">
          <thead>
            <tr>
              <th style={{ width: 180 }}>取引先</th>
              <th style={{ width: 200 }}>構成員名</th>
              <th style={{ width: 90 }} className="num">出資比率</th>
              <th style={{ width: 55 }} className="center">自社</th>
              <th style={{ width: 55 }} className="center">幹事</th>
              <th>備考</th>
              {editable && <th style={{ width: 40 }} />}
            </tr>
          </thead>
          <tbody>
            {(p.jvMembers ?? []).length === 0 ? (
              <tr><td className="empty" colSpan={7}>構成員が登録されていません。</td></tr>
            ) : p.jvMembers.map((m, i) => (
              <tr key={i}>
                <td>
                  <select className="cell" value={m.partnerCode ?? ''} disabled={!editable}
                    onChange={(e) => setRow(i, 'partnerCode', e.target.value || null)}>
                    <option value="">指定しない</option>
                    {(lookups?.partners ?? []).map((x) => (
                      <option key={x.partnerCode} value={x.partnerCode}>{x.partnerName}</option>
                    ))}
                  </select>
                </td>
                <td><input className="cell" value={m.memberName ?? ''} disabled={!editable}
                  onChange={(e) => setRow(i, 'memberName', e.target.value)} /></td>
                <td className="num"><input className="cell num" type="number" value={m.shareRate} disabled={!editable}
                  onChange={(e) => setRow(i, 'shareRate', Number(e.target.value) || 0)} /></td>
                <td className="center"><input type="checkbox" checked={!!m.isSelf} disabled={!editable}
                  onChange={(e) => setRow(i, 'isSelf', e.target.checked)} /></td>
                <td className="center"><input type="checkbox" checked={!!m.isSponsor} disabled={!editable}
                  onChange={(e) => setRow(i, 'isSponsor', e.target.checked)} /></td>
                <td><input className="cell" value={m.remarks ?? ''} disabled={!editable}
                  onChange={(e) => setRow(i, 'remarks', e.target.value)} /></td>
                {editable && (
                  <td className="center">
                    <button
                      type="button" className="btn small"
                      onClick={() => setP((x) => ({ ...x, jvMembers: x.jvMembers.filter((_, j) => j !== i) }))}
                    >
                      ×
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editable && (
        <div style={{ marginTop: 8 }}>
          <button
            type="button" className="btn"
            onClick={() => setP((x) => ({
              ...x,
              jvMembers: [...(x.jvMembers ?? []), {
                partnerCode: null, memberName: '', shareRate: 0, isSelf: false, isSponsor: false, remarks: '',
              }],
            }))}
          >
            構成員を追加
          </button>
        </div>
      )}
    </>
  );
}

/*============================================================
 * 実行予算
 *==========================================================*/

function BudgetTab({ projectId }) {
  const [editing, setEditing] = useState(null);

  const list = useAsync(() => api.get(`/api/construction/projects/${projectId}/budgets`), [projectId]);
  const act = useAction(async () => { await list.reload(); });

  const rows = list.data ?? [];

  return (
    <>
      <Toolbar note="確定した版が 1 つだけ「有効」になります。">
        <button
          type="button" className="btn primary"
          onClick={async () => setEditing(await api.get(`/api/construction/projects/${projectId}/budgets/next`))}
        >
          新しい版を作る
        </button>
      </Toolbar>

      <ErrorText>{list.error || act.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.budgetId}
          onActivate={async (r) => setEditing(await api.get(`/api/construction/budgets/${r.budgetId}`))}
          maxHeight={280}
          empty="実行予算がまだありません。"
          columns={[
            { key: 'version', header: '版', width: 45, align: 'num' },
            { key: 'title', header: '件名' },
            { key: 'budgetDate', header: '作成日', width: 95, format: 'date' },
            { key: 'totalAmount', header: '予算額 (税込)', width: 130, align: 'num', format: 'money' },
            { key: 'netAmount', header: '税抜', width: 125, align: 'num', format: 'money' },
            {
              key: 'status', header: '状態', width: 75,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
            {
              key: 'isCurrent', header: '有効', width: 50, align: 'center',
              render: (r) => (r.isCurrent ? '○' : ''),
            },
            { key: 'fixedByName', header: '確定者', width: 100 },
          ]}
        />
      )}

      {editing && (
        <BudgetModal
          budget={editing}
          projectId={projectId}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

const COST_CATEGORIES = [
  { value: 'MATERIAL', label: '材料費' },
  { value: 'LABOR', label: '労務費' },
  { value: 'SUBCON', label: '外注費' },
  { value: 'MACHINE', label: '機械経費' },
  { value: 'EXPENSE', label: '経費' },
];

function BudgetModal({ budget, projectId, onClose, onChanged }) {
  const [b, setB] = useState({ ...budget, projectId });
  const [issues, setIssues] = useState([]);
  const act = useAction(async () => { await onChanged(); });

  const editable = !b.isFixed;

  const recalc = () => act.run(async () => {
    const r = await api.post('/api/construction/budgets/validate', b);
    setB((x) => ({ ...x, ...r.budget }));
    setIssues(r.issues);
  });

  const save = () => act.run(async () => {
    const saved = b.budgetId
      ? await api.put(`/api/construction/budgets/${b.budgetId}`, b)
      : await api.post('/api/construction/budgets', b);
    setB(saved);
    setIssues([]);
  });

  const setLine = (i, k, v) => setB((x) => ({
    ...x, lines: x.lines.map((l, j) => (i === j ? { ...l, [k]: v } : l)),
  }));

  const errors = issues.filter((i) => i.isError);
  const warns = issues.filter((i) => !i.isError);

  /** 原価区分ごとの小計。 */
  const byCategory = COST_CATEGORIES.map((c) => ({
    ...c,
    amount: (b.lines ?? []).filter((l) => l.costCategory === c.value).reduce((s, l) => s + (l.amount ?? 0), 0),
  })).filter((c) => c.amount !== 0);

  return (
    <Modal
      title={`実行予算 第${b.version}版`}
      onClose={onClose}
      width={980}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
          {editable && (
            <>
              <button type="button" className="btn" disabled={act.busy} onClick={recalc}>金額を計算</button>
              <button type="button" className="btn primary" disabled={act.busy} onClick={save}>保存</button>
            </>
          )}
          {editable && b.budgetId > 0 && (
            <button
              type="button" className="btn primary" disabled={act.busy}
              onClick={() => act.run(
                async () => setB(await api.post(`/api/construction/budgets/${b.budgetId}/fix`)),
                { confirmMessage: 'この版を確定し、有効な実行予算にします。以後この版は編集できません。' })}
            >
              確定して有効にする
            </button>
          )}
          {editable && b.budgetId > 0 && (
            <button
              type="button" className="btn danger" disabled={act.busy}
              onClick={() => act.run(
                () => api.del(`/api/construction/budgets/${b.budgetId}`).then(onClose),
                { confirmMessage: 'この版を削除します。よろしいですか。' })}
            >
              削除
            </button>
          )}
        </>
      )}
    >
      <div className="formgrid" style={{ marginBottom: 10 }}>
        <TextInput label="件名" value={b.title} onChange={(v) => setB((x) => ({ ...x, title: v }))} disabled={!editable} />
        <DateInput label="作成日" value={b.budgetDate} onChange={(v) => setB((x) => ({ ...x, budgetDate: v }))} disabled={!editable} />
      </div>

      <div className="gridwrap" style={{ maxHeight: '40vh' }}>
        <table className="grid">
          <thead>
            <tr>
              <th style={{ width: 30 }}>行</th>
              <th style={{ width: 110 }}>原価区分</th>
              <th style={{ width: 200 }}>名称</th>
              <th style={{ width: 140 }}>仕様</th>
              <th style={{ width: 80 }} className="num">数量</th>
              <th style={{ width: 55 }}>単位</th>
              <th style={{ width: 110 }} className="num">単価</th>
              <th style={{ width: 120 }} className="num">金額</th>
              {editable && <th style={{ width: 40 }} />}
            </tr>
          </thead>
          <tbody>
            {(b.lines ?? []).length === 0 ? (
              <tr><td className="empty" colSpan={9}>明細がありません。</td></tr>
            ) : b.lines.map((l, i) => (
              <tr key={i}>
                <td className="center">{i + 1}</td>
                <td>
                  <select className="cell" value={l.costCategory} disabled={!editable}
                    onChange={(e) => setLine(i, 'costCategory', e.target.value)}>
                    {COST_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                </td>
                <td><input className="cell" value={l.itemName ?? ''} disabled={!editable}
                  onChange={(e) => setLine(i, 'itemName', e.target.value)} /></td>
                <td><input className="cell" value={l.spec ?? ''} disabled={!editable}
                  onChange={(e) => setLine(i, 'spec', e.target.value)} /></td>
                <td className="num"><input className="cell num" type="number" value={l.quantity} disabled={!editable}
                  onChange={(e) => setLine(i, 'quantity', Number(e.target.value) || 0)} /></td>
                <td><input className="cell" value={l.unitName ?? ''} disabled={!editable}
                  onChange={(e) => setLine(i, 'unitName', e.target.value)} /></td>
                <td className="num"><input className="cell num" type="number" value={l.unitPrice} disabled={!editable}
                  onChange={(e) => setLine(i, 'unitPrice', Number(e.target.value) || 0)} /></td>
                <td className="num">{money(l.amount ?? 0)}</td>
                {editable && (
                  <td className="center">
                    <button
                      type="button" className="btn small"
                      onClick={() => setB((x) => ({ ...x, lines: x.lines.filter((_, j) => j !== i) }))}
                    >
                      ×
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editable && (
        <div style={{ marginTop: 8 }}>
          <button
            type="button" className="btn"
            onClick={() => setB((x) => ({
              ...x,
              lines: [...(x.lines ?? []), {
                costCategory: 'MATERIAL', itemName: '', spec: '',
                quantity: 1, unitName: '式', unitPrice: 0, amount: 0, remarks: '',
              }],
            }))}
          >
            行を追加
          </button>
        </div>
      )}

      <StatRow style={{ marginTop: 12 }}>
        {byCategory.map((c) => <Stat key={c.value} label={c.label} value={c.amount} />)}
        <Stat label="合計 (税込)" value={b.totalAmount} />
        <Stat label="合計 (税抜)" value={b.netAmount} />
      </StatRow>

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

/** 完成工事振替。未成工事支出金の残高を完成工事原価へ振り替える。 */
function CompleteModal({ project, cost, onClose, onDone }) {
  const [completionDate, setCompletionDate] = useState(today());
  const [postJournal, setPostJournal] = useState(true);
  const act = useAction();

  return (
    <Modal
      title={`完成工事振替 : ${project.projectCode}`}
      onClose={onClose}
      width={620}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(async () => {
              const updated = await api.post(
                `/api/construction/projects/${project.projectId}/complete`,
                { completionDate, postJournal });
              onDone(updated);
            })}
          >
            振り替える
          </button>
        </>
      )}
    >
      <NoteBox title="この操作で行うこと">
        未成工事支出金に積み上がった原価を、完成工事原価へ振り替えます。
        工事の状態は「完成」になります。
      </NoteBox>

      {cost && (
        <StatRow>
          <Stat label="請負金額" value={cost.contractAmount} />
          <Stat label="実行予算" value={cost.budgetAmount} />
          <Stat label="実績原価" value={cost.actualCost} />
          <Stat label="見込み利益" value={cost.contractAmount - cost.actualCost} />
        </StatRow>
      )}

      <Toolbar>
        <DateInput label="完成日 (計上日)" value={completionDate} onChange={setCompletionDate} />
        <CheckBox label="同時に転記する" checked={postJournal} onChange={setPostJournal} />
      </Toolbar>

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}
