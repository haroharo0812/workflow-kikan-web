/**
 * 生産計画 (基準生産計画)。
 *
 * 「いつまでに何をいくつ作るか」を並べ、確定すると
 * 所要量計算 (MRP) と設備負荷の計算にかけられるようになる。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { addMonths, date, qty, today } from '../lib/format.js';
 '../lib/csv.js';
import {
  Card, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead, Select, Stat,
  StatRow, StatusBadge, TextInput, Toolbar,
} from '../components/ui.jsx';

const BUCKETS = [
  { value: 'DAY', label: '日単位' },
  { value: 'WEEK', label: '週単位' },
  { value: 'MONTH', label: '月単位' },
];

const DEMAND_TYPES = [
  { value: 'FORECAST', label: '見込み' },
  { value: 'ORDER', label: '受注' },
  { value: 'STOCK', label: '在庫補充' },
];

export default function ProductionPlanView() {
  const { user } = useSession();

  const [status, setStatus] = useState('');
  const [editing, setEditing] = useState(null);

  const list = useAsync(() => api.get('/api/manufacturing/plans' + qs({ status })), [status]);
  const rows = list.data ?? [];

  return (
    <>
      <PageHead
        title="生産計画"
        description="いつまでに何をいくつ作るかを並べます。確定すると所要量計算と設備負荷にかけられます。"
      />

      <StatRow>
        <Stat label="計画数" value={rows.length} format="qty" unit="件" />
        <Stat label="確定済み" value={rows.filter((r) => r.status === 'FIXED').length} format="qty" unit="件" />
      </StatRow>

      <Toolbar note="行をダブルクリックすると内容を開きます。">
        <Select
          label="状態" value={status} onChange={setStatus} empty="すべて"
          options={[{ value: 'DRAFT', label: '作成中' }, { value: 'FIXED', label: '確定' }]}
        />
        <button
          type="button" className="btn primary"
          onClick={() => setEditing({
            planId: 0, planNo: '', title: '', deptCode: user.deptCode,
            planFrom: today(), planTo: addMonths(today(), 1), bucket: 'DAY',
            status: 'DRAFT', isEditable: true, remarks: '', lines: [],
          })}
        >
          計画を作成
        </button>
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.planId}
          onActivate={async (r) => setEditing(await api.get(`/api/manufacturing/plans/${r.planId}`))}
          maxHeight="60vh"
          empty="生産計画がありません。"
          columns={[
            { key: 'planNo', header: '計画番号', width: 150 },
            { key: 'title', header: '名称' },
            { key: 'deptName', header: '部門', width: 120 },
            { key: 'periodText', header: '計画期間', width: 200 },
            { key: 'bucketName', header: '単位', width: 80 },
            {
              key: 'status', header: '状態', width: 80,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
            { key: 'fixedAt', header: '確定日時', width: 145, format: 'datetime' },
          ]}
        />
      )}

      {editing && (
        <PlanModal plan={editing} onClose={() => setEditing(null)} onChanged={list.reload} />
      )}
    </>
  );
}

function PlanModal({ plan, onClose, onChanged }) {
  const [p, setP] = useState(plan);
  const [mrpResult, setMrpResult] = useState(null);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const { data: products } = useAsync(() => api.get('/api/sales/products'), []);
  const act = useAction(async () => { await onChanged(); });

  const editable = p.isEditable !== false;
  const set = (k) => (v) => setP((x) => ({ ...x, [k]: v }));

  const setLine = (i, k, v) => setP((x) => ({
    ...x, lines: x.lines.map((l, j) => (i === j ? { ...l, [k]: v } : l)),
  }));

  const save = () => act.run(async () => {
    setP(p.planId
      ? await api.put(`/api/manufacturing/plans/${p.planId}`, p)
      : await api.post('/api/manufacturing/plans', p));
  });

  const totalQty = p.lines.reduce((s, l) => s + Number(l.planQty ?? 0), 0);

  return (
    <Modal
      title={p.planNo ? `生産計画 ${p.planNo}` : '生産計画の作成'}
      onClose={onClose}
      width={1000}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
          {editable && (
            <button type="button" className="btn primary" disabled={act.busy} onClick={save}>保存</button>
          )}
          {editable && p.planId > 0 && (
            <>
              <button
                type="button" className="btn primary" disabled={act.busy}
                onClick={() => act.run(
                  async () => setP(await api.post(`/api/manufacturing/plans/${p.planId}/fix`)),
                  { confirmMessage: 'この計画を確定します。以後変更できません。' })}
              >
                確定する
              </button>
              <button
                type="button" className="btn danger" disabled={act.busy}
                onClick={() => act.run(
                  () => api.del(`/api/manufacturing/plans/${p.planId}`).then(onClose),
                  { confirmMessage: 'この計画を削除します。よろしいですか。' })}
              >
                削除
              </button>
            </>
          )}
          {p.canRunMrp && (
            <>
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => act.run(async () => {
                  const run = await api.post('/api/manufacturing/mrp/run', { planId: p.planId });
                  setMrpResult(`所要量計算 ${run.runNo} : 品目 ${run.productCount} / `
                    + `手配要 ${run.shortageCount} 件 (${run.elapsedMs} ミリ秒)`);
                })}
              >
                所要量計算
              </button>
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => act.run(async () => {
                  const r = await api.post(`/api/manufacturing/plans/${p.planId}/load`);
                  setMrpResult(`設備負荷を計算しました (${r.rows} 行)。`);
                })}
              >
                設備負荷を計算
              </button>
            </>
          )}
        </>
      )}
    >
      {mrpResult && <NoteBox title="実行しました">{mrpResult}</NoteBox>}

      <div className="formgrid" style={{ marginBottom: 12 }}>
        <TextInput label="名称" value={p.title} onChange={set('title')} disabled={!editable} />
        <Select
          label="部門" value={p.deptCode} onChange={set('deptCode')} disabled={!editable}
          options={(lookups?.departments ?? [])
            .filter((d) => d.deptCode !== '*')
            .map((d) => ({ value: d.deptCode, label: d.deptName }))}
        />
        <DateInput label="計画期間 (から)" value={p.planFrom} onChange={set('planFrom')} disabled={!editable} />
        <DateInput label="計画期間 (まで)" value={p.planTo} onChange={set('planTo')} disabled={!editable} />
        <Select label="計画単位" value={p.bucket} onChange={set('bucket')} options={BUCKETS} disabled={!editable} />
      </div>

      <Card title="計画明細">
        {editable && (
          <Toolbar>
            <button
              type="button" className="btn"
              onClick={() => setP((x) => ({
                ...x,
                lines: [...x.lines, {
                  productCode: '', dueDate: x.planTo, planQty: 1,
                  demandType: 'FORECAST', releasedQty: 0, remarks: '',
                }],
              }))}
            >
              行を追加
            </button>
          </Toolbar>
        )}

        <div className="gridwrap" style={{ maxHeight: '42vh' }}>
          <table className="grid">
            <thead>
              <tr>
                <th style={{ width: 35 }}>行</th>
                <th style={{ width: 280 }}>製品</th>
                <th style={{ width: 115 }}>完成希望日</th>
                <th style={{ width: 95 }} className="num">計画数</th>
                <th style={{ width: 100 }}>需要区分</th>
                <th style={{ width: 95 }} className="num">手配済</th>
                <th>備考</th>
                {editable && <th style={{ width: 40 }} />}
              </tr>
            </thead>
            <tbody>
              {p.lines.length === 0 ? (
                <tr><td className="empty" colSpan={8}>明細がありません。</td></tr>
              ) : p.lines.map((l, i) => (
                <tr key={i}>
                  <td className="center">{i + 1}</td>
                  <td>
                    <select className="cell" value={l.productCode} disabled={!editable}
                      onChange={(e) => setLine(i, 'productCode', e.target.value)}>
                      <option value="">選んでください</option>
                      {(products ?? []).map((x) => (
                        <option key={x.productCode} value={x.productCode}>{x.displayName}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input className="cell" type="date" value={l.dueDate ?? ''} disabled={!editable}
                      onChange={(e) => setLine(i, 'dueDate', e.target.value)} />
                  </td>
                  <td className="num">
                    <input className="cell num" type="number" value={l.planQty} disabled={!editable}
                      onChange={(e) => setLine(i, 'planQty', Number(e.target.value) || 0)} />
                  </td>
                  <td>
                    <select className="cell" value={l.demandType} disabled={!editable}
                      onChange={(e) => setLine(i, 'demandType', e.target.value)}>
                      {DEMAND_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                  </td>
                  <td className="num">{qty(l.releasedQty ?? 0)}</td>
                  <td>
                    <input className="cell" value={l.remarks ?? ''} disabled={!editable}
                      onChange={(e) => setLine(i, 'remarks', e.target.value)} />
                  </td>
                  {editable && (
                    <td className="center">
                      <button
                        type="button" className="btn small"
                        onClick={() => setP((x) => ({ ...x, lines: x.lines.filter((_, j) => j !== i) }))}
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

        <StatRow style={{ marginTop: 10 }}>
          <Stat label="明細数" value={p.lines.length} format="qty" unit="件" />
          <Stat label="計画数量の合計" value={totalQty} format="qty" />
        </StatRow>
      </Card>

      <TextInput label="備考" value={p.remarks ?? ''} onChange={set('remarks')} disabled={!editable} />
      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}
