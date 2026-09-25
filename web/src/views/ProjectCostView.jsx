/**
 * 工事原価管理。
 *
 * 工事ごとに、実行予算に対して原価がどれだけ消化されたかを並べる。
 * 共通費の配賦もこの画面から実行する。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money, percent, qty, today } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, CheckBox, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead,
  ReasonModal, Select, Stat, StatRow, StatusBadge, Tabs, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function ProjectCostView() {
  const [tab, setTab] = useState('cost');

  return (
    <>
      <PageHead
        title="工事原価管理"
        description="実行予算に対する原価の消化と、共通費の配賦を扱います。"
      />

      <Tabs
        active={tab} onChange={setTab}
        tabs={[{ key: 'cost', label: '原価の消化' }, { key: 'allocation', label: '共通費の配賦' }]}
      />

      {tab === 'cost' ? <CostTab /> : <AllocationTab />}
    </>
  );
}

/*============================================================
 * 原価の消化
 *==========================================================*/

function CostTab() {
  const [filter, setFilter] = useState({ status: 'ACTIVE', partnerCode: '', deptCode: '', keyword: '' });
  const [overOnly, setOverOnly] = useState(false);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(() => api.get('/api/construction/projects/cost' + qs(filter)), [filter]);

  const all = list.data ?? [];
  const rows = overOnly ? all.filter((r) => r.isOverBudget) : all;
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  const sum = (key) => rows.reduce((s, r) => s + r[key], 0);

  return (
    <>
      <StatRow>
        <Stat label="請負金額" value={sum('contractAmount')} />
        <Stat label="実行予算" value={sum('budgetAmount')} />
        <Stat label="実績原価" value={sum('actualCost')} />
        <Stat label="予算残" value={sum('budgetAmount') - sum('actualCost')} />
        <Stat label="予算超過" value={all.filter((r) => r.isOverBudget).length} format="qty" unit="件" />
      </StatRow>

      <Toolbar note="消化率が 100% を超えた工事は赤で出ます。">
        <Select
          label="状態" value={filter.status} onChange={set('status')} empty="すべて"
          options={[
            { value: 'ORDERED', label: '受注' },
            { value: 'ACTIVE', label: '施工中' },
            { value: 'DONE', label: '完成' },
            { value: 'CLOSED', label: '精算済' },
          ]}
        />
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
        <CheckBox label="予算超過だけ" checked={overOnly} onChange={setOverOnly} />
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('工事原価', rows, [
            { header: '工事番号', key: 'projectCode' },
            { header: '工事名', key: 'projectName' },
            { header: '発注者', key: 'partnerName' },
            { header: '請負金額', key: 'contractAmount' },
            { header: '実行予算', key: 'budgetAmount' },
            { header: '実績原価', key: 'actualCost' },
            { header: '労務費', key: 'laborCost' },
            { header: '工数', key: 'laborHours' },
            { header: '消化率', key: 'costRate' },
            { header: '予算残', key: 'budgetRemaining' },
            { header: '出来高率', key: 'progressRate' },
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
          maxHeight="60vh"
          empty="条件に合う工事がありません。"
          columns={[
            { key: 'projectCode', header: '工事番号', width: 110 },
            { key: 'projectName', header: '工事名' },
            { key: 'partnerName', header: '発注者', width: 140 },
            { key: 'contractAmount', header: '請負金額', width: 120, align: 'num', format: 'money' },
            { key: 'budgetAmount', header: '実行予算', width: 120, align: 'num', format: 'money' },
            { key: 'actualCost', header: '実績原価', width: 120, align: 'num', format: 'money' },
            {
              key: 'costRate', header: '消化率', width: 140,
              render: (r) => (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <div className={`bar ${r.isOverBudget ? 'red' : ''}`} style={{ flex: 1 }}>
                    <span style={{ width: `${Math.min(100, r.costRate)}%` }} />
                  </div>
                  <span className={r.isOverBudget ? 'minus' : ''} style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>
                    {percent(r.costRate)}
                  </span>
                </div>
              ),
            },
            {
              key: 'budgetRemaining', header: '予算残', width: 120, align: 'num',
              render: (r) => (
                <span className={r.budgetRemaining < 0 ? 'minus' : ''}>{money(r.budgetRemaining)}</span>
              ),
            },
            {
              key: 'laborHours', header: '工数', width: 85, align: 'num',
              render: (r) => (r.laborHours ? `${qty(r.laborHours)}h` : ''),
            },
            {
              key: 'progressRate', header: '出来高', width: 75, align: 'num',
              render: (r) => (r.progressRate ? percent(r.progressRate) : ''),
            },
            {
              key: 'status', header: '状態', width: 75,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
          ]}
        />
      )}
    </>
  );
}

/*============================================================
 * 共通費の配賦
 *==========================================================*/

function AllocationTab() {
  const { user } = useSession();

  const [ruleCode, setRuleCode] = useState('');
  const [periodYm, setPeriodYm] = useState(today().slice(0, 7).replace('-', ''));
  const [calculated, setCalculated] = useState(null);
  const [journalDate, setJournalDate] = useState(today());
  const [postJournal, setPostJournal] = useState(true);
  const [openId, setOpenId] = useState(null);
  const [canceling, setCanceling] = useState(null);

  const { data: rules } = useAsync(() => api.get('/api/construction/allocation/rules'), []);
  const history = useAsync(() => api.get('/api/construction/allocation/history'), []);
  const act = useAction(async () => { await history.reload(); });

  const calculate = () => act.run(async () => {
    setCalculated(await api.get('/api/construction/allocation/calculate' + qs({ ruleCode, periodYm })));
  });

  const execute = () => act.run(async () => {
    await api.post('/api/construction/allocation/execute',
      { allocation: calculated, journalDate, postJournal });
    setCalculated(null);
  });

  const rows = history.data ?? [];

  return (
    <>
      <NoteBox title="共通費の配賦">
        工事が付いていない共通費を、決めた基準 (直接原価・工数・実行予算・均等) で工事へ配り、
        未成工事支出金へ振り替えます。端数は基準値が最大の工事に寄せて、合計を発生額に一致させます。
      </NoteBox>

      <Toolbar>
        <Select
          label="配賦基準" value={ruleCode} onChange={setRuleCode} empty="選んでください"
          style={{ minWidth: 240 }}
          options={(rules ?? []).map((r) => ({
            value: r.ruleCode, label: `${r.ruleName} (${r.basisTypeName})`,
          }))}
        />
        <TextInput
          label="対象年月 (yyyyMM)" value={periodYm} onChange={setPeriodYm}
          placeholder="202609" style={{ width: 130 }}
        />
        <button type="button" className="btn" disabled={!ruleCode || act.busy} onClick={calculate}>
          計算する
        </button>
        {user.isAccountingStaff && (
          <>
            <DateInput label="計上日" value={journalDate} onChange={setJournalDate} />
            <CheckBox label="同時に転記する" checked={postJournal} onChange={setPostJournal} />
            <button
              type="button" className="btn primary"
              disabled={act.busy || !calculated || calculated.lines.length === 0}
              onClick={execute}
            >
              配賦を実行
            </button>
          </>
        )}
      </Toolbar>

      <ErrorText>{history.error || act.error}</ErrorText>

      {calculated && (
        <Card title={`${calculated.ruleName} ${calculated.periodText} の配賦`}>
          <StatRow>
            <Stat label="配賦元の発生額" value={calculated.sourceAmount} />
            <Stat label="配賦先" value={calculated.lines.length} format="qty" unit="件" />
          </StatRow>

          {calculated.sourceAmount <= 0 && (
            <WarnBox title="配賦する金額がありません">
              この年月に、工事が付いていない配賦元の発生額がありません。
            </WarnBox>
          )}

          <DataGrid
            rows={calculated.lines}
            rowKey={(l) => l.projectId}
            maxHeight={280}
            empty="配賦先の工事がありません。"
            columns={[
              { key: 'projectCode', header: '工事番号', width: 120 },
              { key: 'projectName', header: '工事名' },
              { key: 'basisValue', header: '基準値', width: 120, align: 'num', format: 'qty' },
              {
                key: 'ratioPercent', header: '配賦率', width: 80, align: 'num',
                render: (l) => percent(l.ratioPercent),
              },
              { key: 'amount', header: '配賦額', width: 130, align: 'num', format: 'money' },
            ]}
          />
        </Card>
      )}

      <Card title="配賦の履歴">
        {history.loading ? <Loading /> : (
          <DataGrid
            rows={rows}
            rowKey={(r) => r.allocationId}
            onActivate={(r) => setOpenId(r.allocationId)}
            maxHeight="36vh"
            empty="配賦の履歴がありません。"
            columns={[
              { key: 'periodText', header: '対象年月', width: 110 },
              { key: 'ruleName', header: '配賦基準', width: 200 },
              { key: 'sourceAmount', header: '配賦額', width: 130, align: 'num', format: 'money' },
              { key: 'projectCount', header: '配賦先', width: 75, align: 'num' },
              { key: 'journalNo', header: '仕訳番号', width: 130 },
              {
                key: 'status', header: '状態', width: 80,
                render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
              },
              {
                key: 'cancel', header: '', width: 70,
                render: (r) => (user.isAccountingStaff && r.status === 'POSTED' ? (
                  <button
                    type="button" className="btn small"
                    onClick={(e) => { e.stopPropagation(); setCanceling(r.allocationId); }}
                  >
                    取消
                  </button>
                ) : ''),
              },
            ]}
          />
        )}
      </Card>

      {openId && <AllocationLinesModal allocationId={openId} onClose={() => setOpenId(null)} />}

      {canceling && (
        <ReasonModal
          title="配賦の取消"
          message="赤伝を起こして配賦を取り消します。理由を入力してください。"
          confirmLabel="取り消す"
          onClose={() => setCanceling(null)}
          onConfirm={(reason) => {
            const id = canceling;
            setCanceling(null);
            act.run(() => api.post(`/api/construction/allocation/${id}/cancel`, { reason }));
          }}
        />
      )}
    </>
  );
}

function AllocationLinesModal({ allocationId, onClose }) {
  const lines = useAsync(() => api.get(`/api/construction/allocation/${allocationId}/lines`), [allocationId]);

  return (
    <Modal title="配賦の内訳" onClose={onClose} width={760}
      footer={<button type="button" className="btn" onClick={onClose}>閉じる</button>}>
      {lines.loading ? <Loading /> : (
        <DataGrid
          rows={lines.data ?? []}
          rowKey={(l) => l.allocationLineId}
          maxHeight={420}
          columns={[
            { key: 'projectCode', header: '工事番号', width: 120 },
            { key: 'projectName', header: '工事名' },
            { key: 'basisValue', header: '基準値', width: 120, align: 'num', format: 'qty' },
            {
              key: 'ratioPercent', header: '配賦率', width: 80, align: 'num',
              render: (l) => percent(l.ratioPercent),
            },
            { key: 'amount', header: '配賦額', width: 130, align: 'num', format: 'money' },
          ]}
        />
      )}
      <ErrorText>{lines.error}</ErrorText>
    </Modal>
  );
}
