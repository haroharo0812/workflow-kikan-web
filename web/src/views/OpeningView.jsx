/**
 * 導入残高登録。
 *
 * 前のシステムから移ってくるとき、使い始める日の朝の残高を入れる。
 * 科目 × 部門の残高だけでは足りないので、その下に補助明細を置く。
 *
 *   売掛金 1,000 万円 ── 誰にいくら請求中なのか
 *   在庫   500 万円   ── 何がいくつあるのか
 *   手形   300 万円   ── いつ期日が来るのか
 *   工事              ── 受注・実行予算・累計原価・出来高の 4 つ
 *   製造ロット        ── 材料費・労務費・経費の内訳
 *
 * 入れ終わったら検算で、科目残高と補助明細の合計が一致しているかを見る。
 * 合わないまま確定すると、移行後に原因を探すことになる。
 */

import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import { downloadCsv } from '../lib/csv.js';
import {
  OPENING_TABS, blankLine, checkSummary, linesOf, lotTotal, projectJudge, savePathOf,
} from '../lib/opening-view.js';
import {
  Card, DataGrid, DateInput, ErrorText, Loading, Modal, NumberInput,
  PageHead, ReasonModal, Select, Stat, StatRow, StatusBadge, Tabs, TextInput, Toolbar,
} from '../components/ui.jsx';

const STOCK_STATES = [
  { value: 'MATERIAL', label: '材料' }, { value: 'WIP', label: '仕掛品' },
  { value: 'SEMI', label: '半製品' }, { value: 'FINISHED', label: '製品' },
];

const NOTE_DIRECTIONS = [{ value: 'RECEIVE', label: '受取' }, { value: 'PAY', label: '支払' }];

const NOTE_TYPES = [
  { value: 'PROMISSORY', label: '約束手形' },
  { value: 'CHECK', label: '小切手' },
  { value: 'DENSAI', label: '電子記録債権' },
];

export default function OpeningView() {
  const [selected, setSelected] = useState(null);
  const [tab, setTab] = useState('ACCOUNT');
  const [creating, setCreating] = useState(false);
  const [unfixing, setUnfixing] = useState(false);
  const [lines, setLines] = useState([]);
  const [tick, setTick] = useState(0);

  const reload = () => setTick((v) => v + 1);
  const { busy, error, run } = useAction(reload);

  const batches = useAsync(() => api.get('/api/opening'), [tick]);
  const masters = useAsync(() => api.get('/api/master/lookups'), []);
  const products = useAsync(() => api.get('/api/sales/products'), []);
  const stores = useAsync(() => api.get('/api/spa/stores'), []);
  const constTypes = useAsync(() => api.get('/api/demo-data/construction-types'), []);

  const batchRows = batches.data ?? [];
  const current = useMemo(
    () => batchRows.find((b) => b.openingId === selected) ?? batchRows[0] ?? null,
    [batchRows, selected]);

  const detail = useAsync(
    () => (current ? api.get(`/api/opening/${current.openingId}`) : Promise.resolve(null)),
    [current?.openingId, tick]);

  const check = useAsync(
    () => (current ? api.get(`/api/opening/${current.openingId}/check`) : Promise.resolve(null)),
    [current?.openingId, tick]);

  // タブや登録を切り替えたら、その表の行を入力用に取り直す
  useEffect(() => {
    setLines(linesOf(detail.data, tab).map((l) => ({ ...l })));
  }, [detail.data, tab]);

  if (batches.loading && !batches.data) return <Loading />;
  if (batches.error) return <ErrorText>{batches.error}</ErrorText>;

  const editable = current?.isEditable === true;
  const d = detail.data;
  const c = check.data;

  const accounts = masters.data?.accounts ?? [];
  const departments = masters.data?.departments ?? [];
  const partners = masters.data?.partners ?? [];

  const opt = (list, code, name) => list.map((x) => ({ value: x[code], label: `${x[code]} ${x[name]}` }));

  const createBatch = (value) => run(async () => {
    const created = await api.post('/api/opening', value);
    setSelected(created.openingId);
    setCreating(false);
  });

  const saveLines = () => run(async () => {
    const path = savePathOf(tab);
    await api.put(`/api/opening/${current.openingId}/${path}`, { lines });
  });

  const fix = () => run(async () => {
    const result = await api.post(`/api/opening/${current.openingId}/fix`, {});
    window.alert(`確定しました。\n${result.summary}`);
  }, {
    confirmMessage: '確定します。\n\n'
      + '・その年度の期首残高として試算表に出ます\n'
      + '・在庫の明細を在庫数量に反映します\n\nよろしいですか。',
  });

  const unfix = (reason) => run(async () => {
    await api.post(`/api/opening/${current.openingId}/unfix`, { reason });
    setUnfixing(false);
  });

  const remove = () => run(
    () => api.del(`/api/opening/${current.openingId}`),
    { confirmMessage: 'この導入残高を削除しますか。明細もすべて消えます。' });

  const exportCsv = () => downloadCsv('導入残高_検算', c?.rows ?? [], [
    { header: '区分', key: 'sectionName' },
    { header: '科目', key: 'accountName' },
    { header: '科目残高', key: 'accountAmount' },
    { header: '補助明細の合計', key: 'detailAmount' },
    { header: '明細数', key: 'detailCount' },
    { header: '差', key: 'diff' },
    { header: '判定', value: (r) => (r.isMatched ? '一致' : '不一致') },
  ]);

  const setLine = (index, key, v) =>
    setLines((rows) => rows.map((l, i) => (i === index ? { ...l, [key]: v } : l)));

  const addLine = () => setLines((rows) => [...rows, blankLine(tab, current)]);
  const removeLine = (index) => setLines((rows) => rows.filter((_, i) => i !== index));

  return (
    <>
      <PageHead
        title="導入残高登録"
        description={'使い始める前の残高を入れます。科目 × 部門の残高と、'
          + '売掛・買掛・在庫・手形・工事・仕掛の補助明細を突き合わせてから確定してください。'}
      />

      <StatRow>
        <Stat label="借方" value={c?.totalDebit ?? 0} />
        <Stat label="貸方" value={c?.totalCredit ?? 0} />
        <Stat label="貸借の差" value={c?.balanceDiff ?? 0} />
        <Stat label="明細" value={d?.totalLineCount ?? 0} format="qty" unit="行" />
        <Stat label="合わない区分" value={c?.mismatched?.length ?? 0} format="qty" unit="件" />
      </StatRow>

      <Toolbar note={checkSummary(c)}>
        <button type="button" className="btn primary" onClick={() => setCreating(true)}>新規作成</button>
        <button type="button" className="btn" disabled={!current || busy || !c?.canFix} onClick={fix}>確定</button>
        <button
          type="button" className="btn"
          disabled={!current || editable}
          onClick={() => setUnfixing(true)}
        >
          確定を取消
        </button>
        <button type="button" className="btn danger" disabled={!current || busy || !editable} onClick={remove}>
          削除
        </button>
        <button type="button" className="btn" onClick={exportCsv}>検算を CSV 出力</button>
        <button type="button" className="btn" onClick={reload}>最新にする</button>
      </Toolbar>

      <ErrorText>{error}</ErrorText>

      <Card title="導入残高">
        <DataGrid
          rows={batchRows}
          rowKey={(b) => b.openingId}
          selectedKey={current?.openingId}
          onSelect={(b) => setSelected(b.openingId)}
          maxHeight="20vh"
          empty="導入残高はまだありません。[新規作成] から始めてください。"
          columns={[
            { key: 'openingNo', header: '登録番号', width: 130 },
            { key: 'title', header: '名称', width: 230 },
            { key: 'fiscalYear', header: '年度', width: 70, align: 'num' },
            { key: 'openingDate', header: '基準日', width: 100, format: 'date' },
            {
              key: 'statusName',
              header: '状態',
              width: 90,
              render: (b) => <StatusBadge status={b.status} label={b.statusName} />,
            },
            { key: 'fixedAt', header: '確定日時', width: 140, format: 'datetime' },
            { key: 'createdByName', header: '作成者', width: 110 },
          ]}
        />
      </Card>

      {current && (
        <Card title="明細">
          <Tabs
            tabs={OPENING_TABS.map((t) => ({
              key: t.key,
              label: `${t.label} (${linesOf(d, t.key).length})`,
            }))}
            active={tab}
            onChange={setTab}
          />

          {!editable && <p className="sub">確定した導入残高は変更できません。</p>}

          <LineTable
            tab={tab}
            lines={lines}
            editable={editable}
            onChange={setLine}
            onRemove={removeLine}
            accountOptions={opt(accounts, 'accountCode', 'accountName')}
            deptOptions={opt(departments, 'deptCode', 'deptName')}
            partnerOptions={opt(partners, 'partnerCode', 'partnerName')}
            productOptions={opt(products.data ?? [], 'productCode', 'productName')}
            storeOptions={opt(stores.data ?? [], 'storeCode', 'storeName')}
            constTypeOptions={(constTypes.data ?? []).map((t) => ({
              value: t.constTypeCode, label: `${t.constTypeCode} ${t.constTypeName}`,
            }))}
          />

          <div className="toolbar" style={{ marginTop: 8 }}>
            <button type="button" className="btn" disabled={!editable} onClick={addLine}>行を追加</button>
            <span className="spacer" />
            <button type="button" className="btn primary" disabled={!editable || busy} onClick={saveLines}>
              この表を保存
            </button>
          </div>

          <p className="sub">{hintOf(tab)}</p>
        </Card>
      )}

      {current && (
        <Card title="検算 (科目残高と補助明細の突き合わせ)">
          <DataGrid
            rows={c?.rows ?? []}
            rowKey={(r) => `${r.section}|${r.accountCode}`}
            maxHeight="26vh"
            empty="補助明細がまだありません。"
            columns={[
              { key: 'sectionName', header: '区分', width: 140 },
              { key: 'accountName', header: '科目', width: 190 },
              { key: 'accountAmount', header: '科目残高', width: 140, align: 'num', format: 'money' },
              { key: 'detailAmount', header: '補助明細の合計', width: 150, align: 'num', format: 'money' },
              { key: 'detailCount', header: '明細数', width: 80, align: 'num', format: 'qty' },
              { key: 'diff', header: '差', width: 140, align: 'num', format: 'money' },
              {
                key: 'isMatched',
                header: '判定',
                width: 90,
                render: (r) => <span className={r.isMatched ? '' : 'minus'}>{r.isMatched ? '一致' : '不一致'}</span>,
              },
            ]}
          />
          <p className={c?.canFix ? 'ok' : 'minus'} style={{ marginTop: 6 }}>{checkSummary(c)}</p>
        </Card>
      )}

      {creating && <OpeningCreateModal busy={busy} onRun={createBatch} onClose={() => setCreating(false)} />}

      {unfixing && (
        <ReasonModal
          title="確定の取消"
          message={'期首残高は消しますが、在庫への反映は戻しません。\n'
            + '使い始めたあとの入出庫が乗っているため、戻すと帳簿と現物が合わなくなります。'}
          onConfirm={unfix}
          onClose={() => setUnfixing(false)}
        />
      )}
    </>
  );
}

function hintOf(tab) {
  switch (tab) {
    case 'ACCOUNT': return '借方と貸方は、どちらか一方だけに入れてください。';
    case 'AR':
    case 'AP': return '前のシステムでの番号を入れておくと、移行後の入金消込で突き合わせられます。';
    case 'STOCK': return '金額を空にすると、数量 × 単価で埋めます。置き場所を選ぶと、その店舗の在庫として確定時に反映します。';
    case 'NOTE': return '期日は資金繰り表が読みます。基準日より前の期日は入れられません (決済済みか不渡りのはずです)。';
    case 'PROJECT': return '受注・実行予算・累計原価・出来高の 4 つが揃って、移行後の原価管理と出来高査定が動きます。';
    default: return '材料費・労務費・経費の内訳が無いと、完成したときの原価が作れません。';
  }
}

/** タブごとの入力表。行の数が多くなるので、1 行ずつダイアログを開かせない。 */
function LineTable({
  tab, lines, editable, onChange, onRemove,
  accountOptions, deptOptions, partnerOptions, productOptions, storeOptions, constTypeOptions,
}) {
  const sel = (i, key, options, allowEmpty = false) => (
    <select
      className="w-full" value={lines[i][key] ?? ''} disabled={!editable}
      onChange={(e) => onChange(i, key, e.target.value)}
    >
      {allowEmpty && <option value="">(指定しない)</option>}
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );

  const txt = (i, key, maxLength = 200) => (
    <input
      value={lines[i][key] ?? ''} maxLength={maxLength} disabled={!editable}
      onChange={(e) => onChange(i, key, e.target.value)}
    />
  );

  const day = (i, key) => (
    <input
      type="date" value={lines[i][key] ?? ''} disabled={!editable}
      onChange={(e) => onChange(i, key, e.target.value || null)}
    />
  );

  const money = (i, key) => (
    <input
      className="num" value={lines[i][key] ?? 0} disabled={!editable}
      onChange={(e) => onChange(i, key, Number(e.target.value) || 0)}
    />
  );

  const remove = (i) => (
    <button type="button" className="btn small" disabled={!editable} onClick={() => onRemove(i)}>削除</button>
  );

  const layouts = {
    ACCOUNT: {
      headers: ['科目', '部門', '借方', '貸方', '備考', ''],
      widths: [230, 190, 130, 130, 240, 60],
      cells: (i) => [sel(i, 'accountCode', accountOptions), sel(i, 'deptCode', deptOptions),
        money(i, 'debitAmount'), money(i, 'creditAmount'), txt(i, 'remarks'), remove(i)],
    },
    AR: {
      headers: ['取引先', '科目', '部門', '請求番号', '請求日', '期日', '金額', '備考', ''],
      widths: [190, 180, 160, 130, 130, 130, 130, 180, 60],
      cells: (i) => [sel(i, 'partnerCode', partnerOptions), sel(i, 'accountCode', accountOptions),
        sel(i, 'deptCode', deptOptions), txt(i, 'documentNo', 40), day(i, 'documentDate'),
        day(i, 'dueDate'), money(i, 'amount'), txt(i, 'remarks'), remove(i)],
    },
    AP: {
      headers: ['取引先', '科目', '部門', '仕入番号', '仕入日', '期日', '金額', '備考', ''],
      widths: [190, 180, 160, 130, 130, 130, 130, 180, 60],
      cells: (i) => [sel(i, 'partnerCode', partnerOptions), sel(i, 'accountCode', accountOptions),
        sel(i, 'deptCode', deptOptions), txt(i, 'documentNo', 40), day(i, 'documentDate'),
        day(i, 'dueDate'), money(i, 'amount'), txt(i, 'remarks'), remove(i)],
    },
    STOCK: {
      headers: ['品目', '状態', '置き場所', '科目', '部門', '数量', '単価', '金額', ''],
      widths: [230, 110, 160, 160, 150, 100, 110, 130, 60],
      cells: (i) => [sel(i, 'productCode', productOptions), sel(i, 'stockState', STOCK_STATES),
        sel(i, 'storeCode', storeOptions, true), sel(i, 'accountCode', accountOptions),
        sel(i, 'deptCode', deptOptions), money(i, 'quantity'), money(i, 'unitCost'),
        money(i, 'amount'), remove(i)],
    },
    NOTE: {
      headers: ['受取/支払', '種類', '証書番号', '取引先', '科目', '部門', '振出日', '期日', '銀行', '金額', ''],
      widths: [100, 130, 140, 180, 170, 150, 130, 130, 140, 130, 60],
      cells: (i) => [sel(i, 'noteDirection', NOTE_DIRECTIONS), sel(i, 'noteType', NOTE_TYPES),
        txt(i, 'noteNo', 40), sel(i, 'partnerCode', partnerOptions), sel(i, 'accountCode', accountOptions),
        sel(i, 'deptCode', deptOptions), day(i, 'issueDate'), day(i, 'dueDate'),
        txt(i, 'bankName', 80), money(i, 'amount'), remove(i)],
    },
    PROJECT: {
      headers: ['工事コード', '工事名', '発注者', '業種', '部門', '着工', '完成予定',
        '受注金額', '実行予算', '累計原価', '計上済出来高', 'うち請求済', '見かた', ''],
      widths: [130, 210, 170, 170, 150, 130, 130, 140, 140, 140, 150, 140, 200, 60],
      cells: (i) => [txt(i, 'projectCode', 40), txt(i, 'projectName'),
        sel(i, 'partnerCode', partnerOptions, true), sel(i, 'constTypeCode', constTypeOptions, true),
        sel(i, 'deptCode', deptOptions), day(i, 'startDate'), day(i, 'endDate'),
        money(i, 'contractAmount'), money(i, 'budgetAmount'), money(i, 'costToDate'),
        money(i, 'progressAmount'), money(i, 'billedAmount'),
        <span className={projectJudge(lines[i]).warn ? 'minus' : 'sub'}>{projectJudge(lines[i]).text}</span>,
        remove(i)],
    },
    LOT: {
      headers: ['ロット番号', '品目', '部門', '計画数', '完成数', '材料費', '労務費', '経費', '合計', '着手日', ''],
      widths: [150, 230, 150, 100, 100, 130, 130, 130, 130, 130, 60],
      cells: (i) => [txt(i, 'lotNo', 40), sel(i, 'productCode', productOptions),
        sel(i, 'deptCode', deptOptions), money(i, 'plannedQty'), money(i, 'completedQty'),
        money(i, 'materialCost'), money(i, 'laborCost'), money(i, 'overheadCost'),
        <span className="bold">{lotTotal(lines[i]).toLocaleString('ja-JP')}</span>,
        day(i, 'startDate'), remove(i)],
    },
  };

  const layout = layouts[tab] ?? layouts.ACCOUNT;

  return (
    <div className="gridwrap" style={{ maxHeight: '38vh' }}>
      <table className="grid">
        <thead>
          <tr>
            {layout.headers.map((h, i) => (
              // 見出しは並びで区別する
              // eslint-disable-next-line react/no-array-index-key
              <th key={i} style={{ width: layout.widths[i] }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.length === 0 ? (
            <tr><td className="empty" colSpan={layout.headers.length}>[行を追加] から入力してください。</td></tr>
          ) : lines.map((_, i) => (
            // 行は並びで区別する。入力中の行に id は無い
            // eslint-disable-next-line react/no-array-index-key
            <tr key={i}>
              {layout.cells(i).map((cell, j) => (
                // eslint-disable-next-line react/no-array-index-key
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * 導入残高の登録を始める。
 * 基準日は「使い始める日の前日」。使い始める日そのものを入れると、初日の取引と残高が二重になる。
 */
function OpeningCreateModal({ busy, onRun, onClose }) {
  const now = new Date();
  const [form, setForm] = useState({
    title: `${now.getFullYear()} 年度 導入残高`,
    fiscalYear: now.getFullYear(),
    openingDate: new Date(Date.UTC(now.getFullYear(), now.getMonth(), 0)).toISOString().slice(0, 10),
    remarks: '',
  });

  const set = (key) => (v) => setForm((f) => ({ ...f, [key]: v }));

  return (
    <Modal
      title="導入残高の登録"
      width={640}
      onClose={onClose}
      footer={(
        <>
          <span className="spacer" />
          <button type="button" className="btn primary" disabled={busy} onClick={() => onRun(form)}>作成</button>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
        </>
      )}
    >
      <div className="form-grid">
        <TextInput label="名称" value={form.title} onChange={set('title')} maxLength={120} />
        <NumberInput label="年度" value={form.fiscalYear} onChange={set('fiscalYear')} />
        <DateInput label="基準日" value={form.openingDate} onChange={set('openingDate')} />
        <TextInput label="備考" value={form.remarks} onChange={set('remarks')} maxLength={400} />
      </div>
      <p className="sub">
        基準日は使い始める日の前日にしてください。その日の朝の残高を入れることになります。
        <br />
        確定できる導入残高は、1 つの年度につき 1 本だけです。
      </p>
    </Modal>
  );
}
