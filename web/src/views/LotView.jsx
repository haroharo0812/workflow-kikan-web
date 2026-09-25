/**
 * 製造ロット。
 *
 *   計画 → 製造指示 → 材料払出 → 工程完了 → 完成入庫
 *
 * 原価はロットに積み上がり、完成すると仕掛品から製品へ振り替わる。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { date, money, qty, today } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, CheckBox, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead,
  ReasonModal, Select, Stat, StatRow, StatusBadge, TextInput, Toolbar,
} from '../components/ui.jsx';

export default function LotView() {
  const { user } = useSession();

  const [filter, setFilter] = useState({ from: '', to: '', status: '', productCode: '', keyword: '' });
  const [editing, setEditing] = useState(null);
  const [building, setBuilding] = useState(false);

  const { data: products } = useAsync(() => api.get('/api/sales/products'), []);
  const list = useAsync(() => api.get('/api/manufacturing/lots' + qs(filter)), [filter]);

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  return (
    <>
      <PageHead
        title="製造ロット"
        description="製造指示から完成入庫までを扱います。材料費・労務費・製造経費がロットに積み上がります。"
      />

      <StatRow>
        <Stat label="表示中" value={rows.length} format="qty" unit="件" />
        <Stat label="仕掛中" value={rows.filter((r) => ['RELEASED', 'WIP', 'SEMI'].includes(r.status)).length} format="qty" unit="件" />
        <Stat label="仕掛原価" value={rows.filter((r) => r.status !== 'FINISHED').reduce((s, r) => s + r.totalCost, 0)} />
        <Stat label="完成" value={rows.filter((r) => r.status === 'FINISHED').length} format="qty" unit="件" />
      </StatRow>

      <Toolbar note="行をダブルクリックすると内容を開きます。">
        <DateInput label="計画日 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="計画日 (まで)" value={filter.to} onChange={set('to')} />
        <Select
          label="状態" value={filter.status} onChange={set('status')} empty="すべて"
          options={[
            { value: 'PLANNED', label: '計画' },
            { value: 'RELEASED', label: '製造指示済' },
            { value: 'WIP', label: '仕掛' },
            { value: 'SEMI', label: '半製品' },
            { value: 'FINISHED', label: '製品' },
            { value: 'CANCELED', label: '中止' },
          ]}
        />
        <Select
          label="製品" value={filter.productCode} onChange={set('productCode')} empty="すべて"
          style={{ minWidth: 200 }}
          options={(products ?? []).map((p) => ({ value: p.productCode, label: p.displayName }))}
        />
        <TextInput label="キーワード" value={filter.keyword} onChange={set('keyword')} />
        <button type="button" className="btn primary" onClick={() => setBuilding(true)}>
          ロットを作成
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('製造ロット', rows, [
            { header: 'ロット番号', key: 'lotNo' },
            { header: '製品', key: 'productName' },
            { header: '計画数', key: 'plannedQty' },
            { header: '完成数', key: 'completedQty' },
            { header: '不良数', key: 'defectQty' },
            { header: '材料費', key: 'materialCost' },
            { header: '労務費', key: 'laborCost' },
            { header: '製造経費', key: 'overheadCost' },
            { header: '合計原価', key: 'totalCost' },
            { header: '単価', key: 'unitCost' },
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
          rowKey={(r) => r.lotId}
          onActivate={(r) => setEditing({ lotId: r.lotId })}
          maxHeight="58vh"
          empty="条件に合うロットがありません。"
          columns={[
            { key: 'lotNo', header: 'ロット番号', width: 140 },
            { key: 'productName', header: '製品' },
            { key: 'deptName', header: '製造部門', width: 110 },
            { key: 'planDate', header: '計画日', width: 95, format: 'date' },
            {
              key: 'plannedQty', header: '計画/完成', width: 105, align: 'num',
              render: (r) => `${qty(r.plannedQty)} / ${qty(r.completedQty)}`,
            },
            { key: 'materialCost', header: '材料費', width: 105, align: 'num', format: 'money' },
            { key: 'laborCost', header: '労務費', width: 105, align: 'num', format: 'money' },
            { key: 'overheadCost', header: '製造経費', width: 105, align: 'num', format: 'money' },
            { key: 'totalCost', header: '合計原価', width: 115, align: 'num', format: 'money' },
            {
              key: 'status', header: '状態', width: 90,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
          ]}
        />
      )}

      {building && (
        <BuildModal
          products={products ?? []}
          user={user}
          onClose={() => setBuilding(false)}
          onDone={(lot) => { setBuilding(false); setEditing({ draft: lot }); }}
        />
      )}

      {editing && (
        <LotModal
          lotId={editing.lotId}
          draft={editing.draft}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

/** 製品と数量を選んで、標準工順と構成品を写したロットを作る。 */
function BuildModal({ products, user, onClose, onDone }) {
  const [productCode, setProductCode] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [planDate, setPlanDate] = useState(today());
  const act = useAction();

  return (
    <Modal
      title="製造ロットの作成"
      onClose={onClose}
      width={620}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy || !productCode}
            onClick={() => act.run(async () => {
              const lot = await api.get('/api/manufacturing/lots/build'
                + qs({ productCode, quantity, deptCode: user.deptCode, planDate }));
              onDone(lot);
            })}
          >
            作成する
          </button>
        </>
      )}
    >
      <NoteBox title="標準工順と構成品から作ります">
        商品マスタのセット品・加工品の構成がそのまま材料に、標準工順がそのまま工程になります。
      </NoteBox>

      <div className="formgrid">
        <Select
          label="製品" value={productCode} onChange={setProductCode} empty="選んでください"
          style={{ minWidth: 280 }}
          options={products.map((p) => ({ value: p.productCode, label: p.displayName }))}
        />
        <TextInput
          label="計画数量" type="number" value={quantity}
          onChange={(v) => setQuantity(Number(v) || 0)}
        />
        <DateInput label="計画日" value={planDate} onChange={setPlanDate} />
      </div>

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

function LotModal({ lotId, draft, onClose, onChanged }) {
  const [lot, setLot] = useState(draft ?? null);
  const [completing, setCompleting] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [processFor, setProcessFor] = useState(null);

  const loaded = useAsync(
    () => (lotId ? api.get(`/api/manufacturing/lots/${lotId}`).then((d) => { setLot(d); return d; })
      : Promise.resolve(null)),
    [lotId]);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const act = useAction(async () => { await onChanged(); });

  if (lotId && (loaded.loading || !lot)) {
    return <Modal title="製造ロット" onClose={onClose}><Loading /></Modal>;
  }

  const editable = !lot.lotId || lot.isEditable;
  const pendingMaterials = lot.materials.filter((m) => !m.isIssued);

  const call = (path, body) => act.run(async () => {
    setLot(await api.post(`/api/manufacturing/lots/${lot.lotId}/${path}`, body));
  });

  return (
    <>
      <Modal
        title={lot.lotNo ? `製造ロット ${lot.lotNo}` : '製造ロットの作成'}
        onClose={onClose}
        width={1000}
        footer={(
          <>
            <button type="button" className="btn" onClick={onClose}>閉じる</button>
            {editable && (
              <button
                type="button" className="btn primary" disabled={act.busy}
                onClick={() => act.run(async () => {
                  setLot(lot.lotId
                    ? await api.put(`/api/manufacturing/lots/${lot.lotId}`, lot)
                    : await api.post('/api/manufacturing/lots', lot));
                })}
              >
                保存
              </button>
            )}
            {lot.lotId > 0 && lot.status === 'PLANNED' && (
              <button type="button" className="btn primary" disabled={act.busy} onClick={() => call('release')}>
                製造指示を出す
              </button>
            )}
            {lot.lotId > 0 && pendingMaterials.length > 0 && lot.status !== 'PLANNED' && (
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => call('issue-materials', { issueDate: today() })}
              >
                材料を払い出す
              </button>
            )}
            {lot.lotId > 0 && ['WIP', 'SEMI', 'RELEASED'].includes(lot.status) && (
              <button type="button" className="btn primary" disabled={act.busy} onClick={() => setCompleting(true)}>
                完成入庫
              </button>
            )}
            {lot.lotId > 0 && lot.status !== 'FINISHED' && lot.status !== 'CANCELED' && (
              <button type="button" className="btn danger" disabled={act.busy} onClick={() => setCanceling(true)}>
                中止
              </button>
            )}
          </>
        )}
      >
        {lot.status === 'FINISHED' && (
          <NoteBox title="完成済み">
            {date(lot.finishDate)} に完成 {qty(lot.completedQty)} / 不良 {qty(lot.defectQty)}。
            単価 {money(lot.unitCost)} 円。仕訳 {lot.journalNo}。
          </NoteBox>
        )}

        <StatRow>
          <Stat label="材料費" value={lot.materialCost} />
          <Stat label="労務費" value={lot.laborCost} />
          <Stat label="製造経費" value={lot.overheadCost} />
          <Stat label="合計原価" value={lot.totalCost} />
          <Stat label="完成単価" value={lot.unitCost} />
        </StatRow>

        <div className="formgrid" style={{ marginBottom: 12 }}>
          <TextInput label="製品" value={`${lot.productCode} ${lot.productName ?? ''}`} readOnly />
          <Select
            label="製造部門" value={lot.deptCode} onChange={(v) => setLot((x) => ({ ...x, deptCode: v }))}
            disabled={!editable}
            options={(lookups?.departments ?? [])
              .filter((d) => d.deptCode !== '*')
              .map((d) => ({ value: d.deptCode, label: d.deptName }))}
          />
          <TextInput
            label="計画数量" type="number" value={lot.plannedQty}
            onChange={(v) => setLot((x) => ({ ...x, plannedQty: Number(v) || 0 }))} disabled={!editable}
          />
          <DateInput
            label="計画日" value={lot.planDate}
            onChange={(v) => setLot((x) => ({ ...x, planDate: v }))} disabled={!editable}
          />
        </div>

        <Card title="工程">
          <DataGrid
            rows={lot.processes}
            rowKey={(p, i) => p.lotProcessId || i}
            maxHeight={240}
            empty="工程が登録されていません。製品の標準工順を登録してください。"
            columns={[
              { key: 'lineNo', header: '順', width: 40, align: 'num' },
              { key: 'processName', header: '工程', width: 140 },
              { key: 'planHours', header: '予定', width: 80, align: 'num', render: (p) => `${qty(p.planHours)}h` },
              { key: 'actualHours', header: '実績', width: 80, align: 'num', render: (p) => (p.actualHours ? `${qty(p.actualHours)}h` : '') },
              { key: 'userName', header: '作業者', width: 100 },
              { key: 'laborCost', header: '労務費', width: 105, align: 'num', format: 'money' },
              { key: 'overheadCost', header: '製造経費', width: 105, align: 'num', format: 'money' },
              { key: 'outputStateName', header: '出力', width: 80 },
              {
                key: 'status', header: '状態', width: 75,
                render: (p) => <StatusBadge status={p.status} label={p.statusName} />,
              },
              {
                key: 'action', header: '', width: 70,
                render: (p) => (!p.isDone && p.lotProcessId && lot.status !== 'PLANNED' ? (
                  <button
                    type="button" className="btn small"
                    onClick={(e) => { e.stopPropagation(); setProcessFor(p); }}
                  >
                    完了
                  </button>
                ) : ''),
              },
            ]}
          />
        </Card>

        <Card title="材料">
          <DataGrid
            rows={lot.materials}
            rowKey={(m, i) => m.lotMaterialId || i}
            maxHeight={220}
            empty="材料が登録されていません。"
            columns={[
              { key: 'lineNo', header: '行', width: 40, align: 'num' },
              { key: 'productName', header: '品目', width: 220, render: (m) => `${m.productCode} ${m.productName ?? ''}` },
              { key: 'quantity', header: '数量', width: 90, align: 'num', render: (m) => `${qty(m.quantity)}${m.unitName ?? ''}` },
              { key: 'unitCost', header: '単価', width: 105, align: 'num', format: 'money' },
              { key: 'amount', header: '金額', width: 110, align: 'num', format: 'money' },
              { key: 'issuedDate', header: '払出日', width: 100, format: 'date' },
              { key: 'remarks', header: '備考' },
            ]}
          />
          {pendingMaterials.length > 0 && lot.lotId > 0 && (
            <NoteBox title={`未払出の材料が ${pendingMaterials.length} 件あります`}>
              「材料を払い出す」を押すと、在庫から引き落として材料費に積みます。
            </NoteBox>
          )}
        </Card>

        <TextInput
          label="備考" value={lot.remarks ?? ''}
          onChange={(v) => setLot((x) => ({ ...x, remarks: v }))} disabled={!editable}
        />

        <ErrorText>{act.error}</ErrorText>
      </Modal>

      {processFor && (
        <ProcessModal
          process={processFor}
          users={lookups?.users ?? []}
          onClose={() => setProcessFor(null)}
          onDone={(updated) => { setProcessFor(null); setLot(updated); onChanged(); }}
        />
      )}

      {completing && (
        <CompleteModal
          lot={lot}
          onClose={() => setCompleting(false)}
          onDone={(updated) => { setCompleting(false); setLot(updated); onChanged(); }}
        />
      )}

      {canceling && (
        <ReasonModal
          title="ロットの中止"
          message="中止の理由を入力してください。"
          confirmLabel="中止する"
          onClose={() => setCanceling(false)}
          onConfirm={(reason) => { setCanceling(false); call('cancel', { reason }); }}
        />
      )}
    </>
  );
}

function ProcessModal({ process, users, onClose, onDone }) {
  const [actualHours, setActualHours] = useState(process.planHours);
  const [workerUserId, setWorkerUserId] = useState('');
  const [remarks, setRemarks] = useState('');
  const act = useAction();

  return (
    <Modal
      title={`工程の完了 : ${process.processName}`}
      onClose={onClose}
      width={560}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(async () => {
              const updated = await api.post(
                `/api/manufacturing/lot-processes/${process.lotProcessId}/complete`,
                { actualHours, workerUserId: workerUserId || null, remarks });
              onDone(updated);
            })}
          >
            完了にする
          </button>
        </>
      )}
    >
      <NoteBox title="労務費と製造経費">
        実績時間 × 工程の賃率 = 労務費、実績時間 × 製造経費率 = 製造経費 として積み上げます。
      </NoteBox>

      <div className="formgrid">
        <TextInput label="予定時間" value={`${qty(process.planHours)} h`} readOnly />
        <TextInput
          label="実績時間 (h)" type="number" step="0.25" value={actualHours}
          onChange={(v) => setActualHours(Number(v) || 0)}
        />
        <Select
          label="作業者" value={workerUserId} onChange={setWorkerUserId} empty="指定しない"
          options={users.map((u) => ({ value: String(u.userId), label: u.userName }))}
        />
        <TextInput label="備考" value={remarks} onChange={setRemarks} />
      </div>

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

function CompleteModal({ lot, onClose, onDone }) {
  const [completedQty, setCompletedQty] = useState(lot.plannedQty);
  const [defectQty, setDefectQty] = useState(0);
  const [finishDate, setFinishDate] = useState(today());
  const [postJournal, setPostJournal] = useState(true);
  const act = useAction();

  const unitCost = completedQty > 0 ? Math.round(lot.totalCost / completedQty) : 0;

  return (
    <Modal
      title={`完成入庫 : ${lot.lotNo}`}
      onClose={onClose}
      width={620}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(async () => {
              const updated = await api.post(`/api/manufacturing/lots/${lot.lotId}/complete`,
                { completedQty, defectQty, finishDate, postJournal });
              onDone(updated);
            })}
          >
            完成にする
          </button>
        </>
      )}
    >
      <NoteBox title="この操作で行うこと">
        製品を在庫に受け入れ、積み上げた原価 {money(lot.totalCost)} 円を
        仕掛品から製品へ振り替えます (借) 製品 / 貸) 仕掛品)。
      </NoteBox>

      <div className="formgrid">
        <TextInput label="計画数量" value={qty(lot.plannedQty)} readOnly />
        <TextInput
          label="完成数量" type="number" value={completedQty}
          onChange={(v) => setCompletedQty(Number(v) || 0)}
        />
        <TextInput
          label="不良数量" type="number" value={defectQty}
          onChange={(v) => setDefectQty(Number(v) || 0)}
        />
        <DateInput label="完成日" value={finishDate} onChange={setFinishDate} />
        <CheckBox label="同時に転記する" checked={postJournal} onChange={setPostJournal} />
      </div>

      <StatRow style={{ marginTop: 10 }}>
        <Stat label="積み上げた原価" value={lot.totalCost} />
        <Stat label="完成単価 (見込み)" value={unitCost} />
      </StatRow>

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}
