/**
 * 工程マスタと標準工順。
 *
 * 工程には賃率と製造経費率を持たせ、ロットの工程完了時にこれを使って原価を積む。
 * 標準工順は「製品ごとに、どの工程を何時間かけるか」の並び。
 */

import { useState } from 'react';
import { api } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money, qty } from '../lib/format.js';
import {
  Card, CheckBox, DataGrid, ErrorText, Loading, Modal, NoteBox, PageHead,
  Select, Stat, StatRow, Tabs, TextArea, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

const OUTPUT_STATES = [
  { value: 'WIP', label: '仕掛品' },
  { value: 'SEMI', label: '半製品' },
  { value: 'FINISHED', label: '製品' },
];

export default function ProcessView() {
  const [tab, setTab] = useState('process');

  return (
    <>
      <PageHead
        title="工程管理"
        description="工程の賃率と、製品ごとの標準工順を登録します。ロットの原価計算に使います。"
      />

      <Tabs
        active={tab} onChange={setTab}
        tabs={[{ key: 'process', label: '工程マスタ' }, { key: 'route', label: '標準工順' }]}
      />

      {tab === 'process' ? <ProcessTab /> : <RouteTab />}
    </>
  );
}

function ProcessTab() {
  const { user } = useSession();
  const canEdit = user.isAccountingStaff || user.roleCode === 'MANAGER';

  const [includeInactive, setIncludeInactive] = useState(false);
  const [editing, setEditing] = useState(null);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(
    () => api.get(`/api/manufacturing/processes${includeInactive ? '?includeInactive=1' : ''}`),
    [includeInactive]);

  const rows = list.data ?? [];

  return (
    <>
      {!canEdit && (
        <WarnBox title="参照のみ">
          工程マスタを更新できるのは、部門長・経理・システム管理者だけです。
        </WarnBox>
      )}

      <StatRow>
        <Stat label="工程数" value={rows.length} format="qty" unit="件" />
        <Stat
          label="平均賃率" format="money"
          value={rows.length === 0 ? 0 : rows.reduce((s, r) => s + r.hourlyRate, 0) / rows.length}
        />
      </StatRow>

      <Toolbar note="行をダブルクリックすると内容を開きます。">
        <CheckBox label="無効も表示" checked={includeInactive} onChange={setIncludeInactive} />
        {canEdit && (
          <button
            type="button" className="btn primary"
            onClick={() => setEditing({
              isNew: true,
              process: {
                processCode: '', processName: '', deptCode: '', hourlyRate: 0, overheadRate: 0,
                outputState: 'WIP', description: '', displayOrder: 100, isActive: true,
              },
            })}
          >
            工程を登録
          </button>
        )}
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.processCode}
          onActivate={(r) => setEditing({ isNew: false, process: r })}
          maxHeight="60vh"
          empty="工程が登録されていません。"
          columns={[
            { key: 'processCode', header: 'コード', width: 90 },
            { key: 'processName', header: '工程名', width: 180 },
            { key: 'deptName', header: '部門', width: 130 },
            {
              key: 'hourlyRate', header: '賃率 (円/h)', width: 115, align: 'num', format: 'money',
            },
            {
              key: 'overheadRate', header: '製造経費率 (円/h)', width: 140, align: 'num', format: 'money',
            },
            { key: 'outputStateName', header: '出力状態', width: 95 },
            { key: 'description', header: '説明' },
            {
              key: 'isActive', header: '有効', width: 55, align: 'center',
              render: (r) => (r.isActive ? '○' : '—'),
            },
          ]}
        />
      )}

      {editing && (
        <ProcessModal
          process={editing.process}
          isNew={editing.isNew}
          departments={(lookups?.departments ?? []).filter((d) => d.deptCode !== '*')}
          canEdit={canEdit}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

function ProcessModal({ process, isNew, departments, canEdit, onClose, onChanged }) {
  const [p, setP] = useState(process);
  const act = useAction(async () => { await onChanged(); });

  const set = (k) => (v) => setP((x) => ({ ...x, [k]: v }));

  return (
    <Modal
      title={isNew ? '工程の登録' : `工程 ${p.processCode}`}
      onClose={onClose}
      width={620}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
          {canEdit && !isNew && (
            <button
              type="button" className="btn danger" disabled={act.busy}
              onClick={() => act.run(
                () => api.del(`/api/manufacturing/processes/${p.processCode}`).then(onClose),
                { confirmMessage: 'この工程を削除します。よろしいですか。' })}
            >
              削除
            </button>
          )}
          {canEdit && (
            <button
              type="button" className="btn primary" disabled={act.busy}
              onClick={() => act.run(async () => {
                if (isNew) await api.post('/api/manufacturing/processes', p);
                else await api.put(`/api/manufacturing/processes/${p.processCode}`, p);
                onClose();
              })}
            >
              保存
            </button>
          )}
        </>
      )}
    >
      <NoteBox title="原価の積み方">
        工程を完了したとき、実績時間 × 賃率 を労務費、実績時間 × 製造経費率 を製造経費として
        ロットに積みます。出力状態は、その工程が終わったときのロットの状態です。
      </NoteBox>

      <div className="formgrid">
        <TextInput label="工程コード" value={p.processCode} onChange={set('processCode')} disabled={!canEdit || !isNew} />
        <TextInput label="工程名" value={p.processName} onChange={set('processName')} disabled={!canEdit} />
        <Select
          label="担当部門" value={p.deptCode ?? ''} onChange={set('deptCode')} empty="指定しない"
          disabled={!canEdit}
          options={departments.map((d) => ({ value: d.deptCode, label: d.deptName }))}
        />
        <TextInput
          label="賃率 (円/時)" type="number" value={p.hourlyRate}
          onChange={(v) => set('hourlyRate')(Number(v) || 0)} disabled={!canEdit}
        />
        <TextInput
          label="製造経費率 (円/時)" type="number" value={p.overheadRate}
          onChange={(v) => set('overheadRate')(Number(v) || 0)} disabled={!canEdit}
        />
        <Select label="出力状態" value={p.outputState} onChange={set('outputState')} options={OUTPUT_STATES} disabled={!canEdit} />
        <TextInput
          label="表示順" type="number" value={p.displayOrder}
          onChange={(v) => set('displayOrder')(Number(v) || 0)} disabled={!canEdit}
        />
        <CheckBox label="有効" checked={p.isActive} onChange={set('isActive')} disabled={!canEdit} />
      </div>

      <TextArea label="説明" value={p.description ?? ''} onChange={set('description')} rows={2} disabled={!canEdit} />
      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * 標準工順
 *==========================================================*/

function RouteTab() {
  const { user } = useSession();
  const canEdit = user.isAccountingStaff || user.roleCode === 'MANAGER';

  const [productCode, setProductCode] = useState('');
  const [rows, setRows] = useState([]);

  const { data: products } = useAsync(() => api.get('/api/sales/products'), []);
  const { data: processes } = useAsync(() => api.get('/api/manufacturing/processes'), []);

  const loaded = useAsync(
    () => (productCode
      ? api.get(`/api/manufacturing/products/${productCode}/processes`).then((d) => { setRows(d); return d; })
      : Promise.resolve([])),
    [productCode]);

  const act = useAction(async () => { await loaded.reload(); });

  const setRow = (i, k, v) => setRows((x) => x.map((r, j) => (i === j ? { ...r, [k]: v } : r)));

  const totalHours = rows.reduce((s, r) => s + Number(r.standardHours ?? 0), 0);
  const totalCost = rows.reduce((s, r) => {
    const p = (processes ?? []).find((x) => x.processCode === r.processCode);
    return s + Number(r.standardHours ?? 0) * ((p?.hourlyRate ?? 0) + (p?.overheadRate ?? 0));
  }, 0);

  return (
    <>
      <NoteBox title="標準工順">
        製品を作るときに通る工程の並びです。製造ロットを作ると、ここの内容がそのまま工程に写ります。
        標準時間は「1 個あたりの時間」として入れてください。
      </NoteBox>

      <Toolbar>
        <Select
          label="製品" value={productCode} onChange={setProductCode} empty="選んでください"
          style={{ minWidth: 300 }}
          options={(products ?? []).map((p) => ({ value: p.productCode, label: p.displayName }))}
        />
        {canEdit && productCode && (
          <>
            <button
              type="button" className="btn"
              onClick={() => setRows((x) => [...x, {
                processCode: (processes ?? [])[0]?.processCode ?? '', standardHours: 1, remarks: '',
              }])}
            >
              工程を追加
            </button>
            <button
              type="button" className="btn primary" disabled={act.busy}
              onClick={() => act.run(() => api.put(
                `/api/manufacturing/products/${productCode}/processes`, { processes: rows }))}
            >
              保存
            </button>
          </>
        )}
      </Toolbar>

      <ErrorText>{loaded.error || act.error}</ErrorText>

      {!productCode ? (
        <Card><div style={{ color: 'var(--sub)' }}>製品を選んでください。</div></Card>
      ) : loaded.loading ? <Loading /> : (
        <>
          <StatRow>
            <Stat label="工程数" value={rows.length} format="qty" unit="工程" />
            <Stat label="標準時間 (1個)" value={totalHours} format="qty" unit="h" />
            <Stat label="加工費 (1個)" value={totalCost} />
          </StatRow>

          <div className="gridwrap">
            <table className="grid">
              <thead>
                <tr>
                  <th style={{ width: 40 }}>順</th>
                  <th style={{ width: 220 }}>工程</th>
                  <th style={{ width: 110 }} className="num">標準時間 (h)</th>
                  <th style={{ width: 110 }} className="num">賃率</th>
                  <th style={{ width: 120 }} className="num">加工費 (1個)</th>
                  <th>備考</th>
                  {canEdit && <th style={{ width: 40 }} />}
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr><td className="empty" colSpan={7}>標準工順が登録されていません。</td></tr>
                ) : rows.map((r, i) => {
                  const p = (processes ?? []).find((x) => x.processCode === r.processCode);
                  const rate = (p?.hourlyRate ?? 0) + (p?.overheadRate ?? 0);
                  return (
                    <tr key={i}>
                      <td className="center">{i + 1}</td>
                      <td>
                        <select className="cell" value={r.processCode} disabled={!canEdit}
                          onChange={(e) => setRow(i, 'processCode', e.target.value)}>
                          {(processes ?? []).map((x) => (
                            <option key={x.processCode} value={x.processCode}>
                              {x.processCode} {x.processName}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="num">
                        <input className="cell num" type="number" step="0.01" value={r.standardHours} disabled={!canEdit}
                          onChange={(e) => setRow(i, 'standardHours', Number(e.target.value) || 0)} />
                      </td>
                      <td className="num">{money(rate)}</td>
                      <td className="num">{money(Number(r.standardHours ?? 0) * rate)}</td>
                      <td>
                        <input className="cell" value={r.remarks ?? ''} disabled={!canEdit}
                          onChange={(e) => setRow(i, 'remarks', e.target.value)} />
                      </td>
                      {canEdit && (
                        <td className="center">
                          <button
                            type="button" className="btn small"
                            onClick={() => setRows((x) => x.filter((_, j) => j !== i))}
                          >
                            ×
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
