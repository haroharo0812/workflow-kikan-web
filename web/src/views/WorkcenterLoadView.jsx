/**
 * 設備負荷 (山積み)。
 *
 * 生産計画を工順に展開し、作業区ごと・日ごとの必要時間を積む。
 * 能力を超えた日は赤で出し、山崩しの判断に使えるようにする。
 */

import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import { date, percent, qty } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, DataGrid, ErrorText, Loading, Modal, NoteBox, PageHead,
  Select, Stat, StatRow, Tabs, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function WorkcenterLoadView() {
  const [tab, setTab] = useState('load');

  return (
    <>
      <PageHead
        title="設備負荷"
        description="生産計画を工順に展開し、作業区ごと・日ごとの必要時間を積みます。"
      />

      <Tabs
        active={tab} onChange={setTab}
        tabs={[{ key: 'load', label: '山積み' }, { key: 'workcenter', label: '作業区マスタ' }]}
      />

      {tab === 'load' ? <LoadTab /> : <WorkcenterTab />}
    </>
  );
}

function LoadTab() {
  const [planId, setPlanId] = useState('');
  const [openCode, setOpenCode] = useState(null);

  const { data: plans } = useAsync(() => api.get('/api/manufacturing/plans'), []);
  const load = useAsync(
    () => (planId ? api.get(`/api/manufacturing/plans/${planId}/load`) : Promise.resolve(null)),
    [planId]);

  const act = useAction(async () => { await load.reload(); });

  const rows = load.data ?? [];

  // デスクトップ版 (C#・Java) と同じく、開いたときは生産計画の先頭を選んでおく
  const planPicked = useRef(false);
  useEffect(() => {
    if (planPicked.current || !plans) return;
    planPicked.current = true;
    if (plans.length > 0 && !planId) setPlanId(String(plans[0].planId));
  }, [plans, planId]);

  // デスクトップ版と同じく、作業区の先頭の日ごとの内訳を出しておく
  useEffect(() => {
    if (!load.data) return;
    if (!load.data.some((r) => r.workcenterCode === openCode)) setOpenCode(load.data[0]?.workcenterCode ?? null);
  }, [load.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const overloaded = rows.filter((r) => r.overloadDays > 0);
  const open = rows.find((r) => r.workcenterCode === openCode);

  return (
    <>
      {overloaded.length > 0 && (
        <WarnBox title={`能力を超える日がある作業区が ${overloaded.length} 件あります`}>
          {overloaded.map((r) => `${r.workcenterName} (${r.overloadDays}日)`).join('、')}。
          計画の前倒し・後ろ倒し、または外注への振り替えを検討してください。
        </WarnBox>
      )}

      <Toolbar note="行をクリックすると、日ごとの内訳を見られます。">
        <Select
          label="生産計画" value={planId} onChange={setPlanId} empty="選んでください"
          style={{ minWidth: 300 }}
          options={(plans ?? []).map((p) => ({
            value: String(p.planId), label: `${p.planNo} ${p.title} (${p.periodText})`,
          }))}
        />
        <button
          type="button" className="btn" disabled={!planId || act.busy}
          onClick={() => act.run(() => api.post(`/api/manufacturing/plans/${planId}/load`))}
        >
          再計算
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('設備負荷', rows.flatMap((r) => r.days), [
            { header: '作業区', key: 'workcenterName' },
            { header: '日付', key: 'loadDate' },
            { header: '能力 (h)', key: 'capacityHours' },
            { header: '負荷 (h)', key: 'loadHours' },
            { header: '負荷率 (%)', key: 'loadRate' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{load.error || act.error}</ErrorText>

      {!planId ? (
        <Card><div style={{ color: 'var(--sub)' }}>生産計画を選んでください。</div></Card>
      ) : load.loading ? <Loading /> : (
        <>
          <StatRow>
            <Stat label="作業区" value={rows.length} format="qty" unit="件" />
            <Stat label="能力の合計" value={rows.reduce((s, r) => s + r.totalCapacity, 0)} format="qty" unit="h" />
            <Stat label="負荷の合計" value={rows.reduce((s, r) => s + r.totalLoad, 0)} format="qty" unit="h" />
            <Stat label="能力超過の日" value={rows.reduce((s, r) => s + r.overloadDays, 0)} format="qty" unit="日" />
          </StatRow>

          <DataGrid
            rows={rows}
            rowKey={(r) => r.workcenterCode}
            onSelect={(r) => setOpenCode(r.workcenterCode)}
            selectedKey={openCode}
            maxHeight="34vh"
            empty="山積みの結果がありません。「再計算」を押してください。"
            columns={[
              { key: 'workcenterCode', header: 'コード', width: 100 },
              { key: 'workcenterName', header: '作業区', width: 180 },
              { key: 'kindName', header: '区分', width: 70 },
              { key: 'totalCapacity', header: '能力 (h)', width: 100, align: 'num', format: 'qty' },
              { key: 'totalLoad', header: '負荷 (h)', width: 100, align: 'num', format: 'qty' },
              {
                key: 'loadRate', header: '負荷率', width: 160,
                render: (r) => (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <div className={`bar ${r.loadRate > 100 ? 'red' : 'accent'}`} style={{ flex: 1 }}>
                      <span style={{ width: `${Math.min(100, r.loadRate)}%` }} />
                    </div>
                    <span className={r.loadRate > 100 ? 'minus' : ''} style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>
                      {percent(r.loadRate)}
                    </span>
                  </div>
                ),
              },
              {
                key: 'overloadDays', header: '超過の日', width: 85, align: 'num',
                render: (r) => (r.overloadDays > 0
                  ? <span className="minus">{r.overloadDays}日</span> : ''),
              },
            ]}
          />

          {open && (
            <Card title={`${open.workcenterName} の日ごとの負荷`}>
              <DataGrid
                rows={open.days}
                rowKey={(d) => d.loadId}
                maxHeight="30vh"
                columns={[
                  { key: 'loadDate', header: '日付', width: 110, format: 'date' },
                  { key: 'capacityHours', header: '能力 (h)', width: 100, align: 'num', format: 'qty' },
                  { key: 'loadHours', header: '負荷 (h)', width: 100, align: 'num', format: 'qty' },
                  {
                    key: 'loadRate', header: '負荷率', width: 200,
                    render: (d) => (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <div className={`bar ${d.isOverload ? 'red' : 'accent'}`} style={{ flex: 1 }}>
                          <span style={{ width: `${Math.min(100, d.loadRate)}%` }} />
                        </div>
                        <span className={d.isOverload ? 'minus' : ''} style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>
                          {d.capacityHours === 0 ? '休' : percent(d.loadRate)}
                        </span>
                      </div>
                    ),
                  },
                  {
                    key: 'diff', header: '過不足 (h)', width: 110, align: 'num',
                    render: (d) => {
                      const diff = d.capacityHours - d.loadHours;
                      return <span className={diff < 0 ? 'minus' : ''}>{qty(diff)}</span>;
                    },
                  },
                ]}
              />
            </Card>
          )}
        </>
      )}
    </>
  );
}

/*============================================================
 * 作業区マスタ
 *==========================================================*/

function WorkcenterTab() {
  const [editing, setEditing] = useState(null);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(() => api.get('/api/manufacturing/workcenters?includeInactive=1'), []);

  const rows = list.data ?? [];

  return (
    <>
      <NoteBox title="作業区の能力">
        1 日の能力 = 稼働時間 × 並行数 × 稼働率。委託の作業区には委託先を指定します。
      </NoteBox>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.workcenterCode}
          onActivate={(r) => setEditing(r)}
          maxHeight="62vh"
          empty="作業区が登録されていません。"
          columns={[
            { key: 'workcenterCode', header: 'コード', width: 110 },
            { key: 'workcenterName', header: '作業区', width: 180 },
            { key: 'kindName', header: '区分', width: 70 },
            { key: 'deptName', header: '部門', width: 120 },
            { key: 'partnerName', header: '委託先', width: 160 },
            { key: 'dailyHours', header: '稼働時間', width: 90, align: 'num', format: 'qty' },
            { key: 'parallelCount', header: '並行数', width: 75, align: 'num' },
            {
              key: 'efficiency', header: '稼働率', width: 80, align: 'num',
              render: (r) => percent(r.efficiency),
            },
            { key: 'dailyCapacity', header: '1日の能力 (h)', width: 115, align: 'num', format: 'qty' },
            { key: 'hourlyRate', header: '賃率', width: 100, align: 'num', format: 'money' },
            {
              key: 'isActive', header: '有効', width: 55, align: 'center',
              render: (r) => (r.isActive ? '○' : '—'),
            },
          ]}
        />
      )}

      {editing && (
        <WorkcenterModal
          workcenter={editing}
          lookups={lookups}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

function WorkcenterModal({ workcenter, lookups, onClose, onChanged }) {
  const [w, setW] = useState(workcenter);
  const act = useAction(async () => { await onChanged(); });

  const set = (k) => (v) => setW((x) => ({ ...x, [k]: v }));
  const capacity = Math.round(w.dailyHours * w.parallelCount * w.efficiency / 100 * 100) / 100;

  return (
    <Modal
      title={`作業区 ${w.workcenterCode}`}
      onClose={onClose}
      width={620}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(async () => {
              await api.put(`/api/manufacturing/workcenters/${w.workcenterCode}`, w);
              onClose();
            })}
          >
            保存
          </button>
        </>
      )}
    >
      <div className="formgrid">
        <TextInput label="作業区名" value={w.workcenterName} onChange={set('workcenterName')} />
        <Select
          label="部門" value={w.deptCode ?? ''} onChange={set('deptCode')} empty="指定しない"
          options={(lookups?.departments ?? [])
            .filter((d) => d.deptCode !== '*')
            .map((d) => ({ value: d.deptCode, label: d.deptName }))}
        />
        <Select
          label="区分" value={w.isSubcontract ? '1' : '0'}
          onChange={(v) => set('isSubcontract')(v === '1')}
          options={[{ value: '0', label: '自社' }, { value: '1', label: '委託' }]}
        />
        <Select
          label="委託先" value={w.partnerCode ?? ''} onChange={set('partnerCode')} empty="指定しない"
          disabled={!w.isSubcontract}
          options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
        />
        <TextInput
          label="1日の稼働時間 (h)" type="number" step="0.5" value={w.dailyHours}
          onChange={(v) => set('dailyHours')(Number(v) || 0)}
        />
        <TextInput
          label="並行数" type="number" value={w.parallelCount}
          onChange={(v) => set('parallelCount')(Number(v) || 1)}
        />
        <TextInput
          label="稼働率 (%)" type="number" value={w.efficiency}
          onChange={(v) => set('efficiency')(Number(v) || 0)}
        />
        <TextInput
          label="賃率 (円/時)" type="number" value={w.hourlyRate}
          onChange={(v) => set('hourlyRate')(Number(v) || 0)}
        />
        <TextInput label="1日の能力 (h)" value={qty(capacity)} readOnly />
        <TextInput
          label="表示順" type="number" value={w.displayOrder}
          onChange={(v) => set('displayOrder')(Number(v) || 0)}
        />
      </div>

      <TextInput label="説明" value={w.description ?? ''} onChange={set('description')} />
      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}
