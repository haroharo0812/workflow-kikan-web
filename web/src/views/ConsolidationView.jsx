/**
 * 連結決算。
 *
 *   連結パッケージを作る → 各社の残高を取り込む
 *     → 内部取引を抽出して相手側と突き合わせる
 *     → 消去仕訳を作る (自動 + 手入力)
 *     → 確定する
 *
 * 取込は会社ごとに独立しているので、1 社だけやり直すこともできます。
 */

import { useState } from 'react';
import { api } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money, percent, today } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, ConfirmModal, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, NumberInput,
  OkBox, PageHead, Select, Stat, StatRow, StatusBadge, Tabs, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

const ELIM_TYPES = [
  { value: 'CAPITAL', label: '投資と資本の消去' },
  { value: 'INTERCO', label: '内部取引高の消去' },
  { value: 'RECEIVABLE', label: '内部債権債務の消去' },
  { value: 'UNREALIZED', label: '未実現利益の消去' },
  { value: 'DIVIDEND', label: '受取配当金の消去' },
  { value: 'OTHER', label: 'その他' },
];

export default function ConsolidationView() {
  const { user } = useSession();

  const [selectedId, setSelectedId] = useState(null);
  const [creating, setCreating] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [message, setMessage] = useState('');
  const [tab, setTab] = useState('companies');

  const list = useAsync(() => api.get('/api/group/consolidations'), [message]);
  const detail = useAsync(
    () => (selectedId ? api.get(`/api/group/consolidations/${selectedId}`) : Promise.resolve(null)),
    [selectedId, message]);

  const act = useAction(async () => { await list.reload(); });

  const rows = list.data ?? [];
  const c = detail.data;
  const canEdit = user.isAccountingStaff;

  return (
    <>
      <PageHead
        title="連結決算"
        description="各社の残高を取り込み、内部取引を消去して連結の数字を組み立てます。"
      />

      <NoteBox title="進めかた">
        パッケージを作る → 各社の残高を取り込む → 内部取引を抽出する →
        消去仕訳を作る → 確定する、の順で進みます。
        確定すると変更できなくなります。
      </NoteBox>

      {message && <OkBox title="実行しました">{message}</OkBox>}

      <Toolbar note="行をクリックすると、その連結の内容を下に出します。">
        {canEdit && (
          <button
            type="button" className="btn primary"
            onClick={() => setCreating({
              fiscalYear: new Date().getFullYear(),
              periodNo: 13,
              title: '',
              baseDate: today(),
            })}
          >
            連結パッケージを作成
          </button>
        )}
      </Toolbar>

      <ErrorText>{list.error || detail.error || act.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.consolidationId}
          selectedKey={selectedId}
          onSelect={(r) => setSelectedId(r.consolidationId)}
          maxHeight={220}
          empty="連結パッケージがありません。"
          columns={[
            { key: 'consolNo', header: '番号', width: 150 },
            { key: 'fiscalYear', header: '年度', width: 75, align: 'num' },
            {
              key: 'periodNo', header: '期間', width: 80, align: 'num',
              render: (r) => (r.periodNo >= 13 ? '決算' : `第${r.periodNo}期`),
            },
            { key: 'title', header: '名称', width: 260 },
            { key: 'baseDate', header: '基準日', width: 105, format: 'date' },
            {
              key: 'status', header: '状態', width: 110,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
            { key: 'importedAt', header: '取込日時', width: 150, format: 'datetime' },
            { key: 'fixedAt', header: '確定日時', width: 150, format: 'datetime' },
            {
              key: 'delete', header: '', width: 70, align: 'center',
              render: (r) => (canEdit && !r.isFixed ? (
                <button
                  type="button" className="btn small"
                  onClick={(ev) => { ev.stopPropagation(); setDeleting(r); }}
                >
                  削除
                </button>
              ) : ''),
            },
          ]}
        />
      )}

      {detail.loading && <Loading />}

      {c && (
        <>
          <StatRow>
            <Stat label="対象の会社" value={c.companies.length} format="qty" unit="社" />
            <Stat
              label="取込済み"
              value={c.companies.filter((x) => x.importStatus === 'DONE').length}
              format="qty" unit="社"
            />
            <Stat label="取込科目" value={c.companies.reduce((s, x) => s + x.accountCount, 0)} format="qty" unit="件" />
            <Stat label="借方の合計" value={c.companies.reduce((s, x) => s + x.totalDebit, 0)} />
            <Stat label="貸方の合計" value={c.companies.reduce((s, x) => s + x.totalCredit, 0)} />
          </StatRow>

          <Tabs
            active={tab} onChange={setTab}
            tabs={[
              { key: 'companies', label: '各社の取込' },
              { key: 'interco', label: '内部取引' },
              { key: 'elim', label: '消去仕訳' },
            ]}
          />

          {tab === 'companies' && (
            <CompaniesTab
              consolidation={c} canEdit={canEdit}
              onDone={(note) => setMessage(note)}
            />
          )}
          {tab === 'interco' && (
            <IntercoTab consolidation={c} canEdit={canEdit} onDone={setMessage} />
          )}
          {tab === 'elim' && (
            <ElimTab consolidation={c} canEdit={canEdit} onDone={setMessage} />
          )}
        </>
      )}

      {creating && (
        <CreateModal
          value={creating}
          onChange={setCreating}
          onClose={() => setCreating(null)}
          onCreated={(created) => {
            setCreating(null);
            setSelectedId(created.consolidationId);
            setMessage(`${created.consolNo} を作成しました。`);
          }}
        />
      )}

      {deleting && (
        <ConfirmModal
          title="連結パッケージを削除します"
          message={`${deleting.consolNo} ${deleting.title} を削除します。`
            + '取り込んだ残高・内部取引・消去仕訳もあわせて消えます。'}
          danger
          onClose={() => setDeleting(null)}
          onConfirm={() => act.run(async () => {
            await api.del(`/api/group/consolidations/${deleting.consolidationId}`);
            if (selectedId === deleting.consolidationId) setSelectedId(null);
            setDeleting(null);
            setMessage('連結パッケージを削除しました。');
          })}
        />
      )}
    </>
  );
}

/*============================================================
 * 各社の取込
 *==========================================================*/

function CompaniesTab({ consolidation: c, canEdit, onDone }) {
  const act = useAction(async () => {});
  const [results, setResults] = useState(null);

  const unbalanced = c.companies.filter((x) => x.importStatus === 'DONE' && !x.isBalanced);

  return (
    <Card title="各社の残高の取込">
      <NoteBox title="取り込む範囲">
        その会計年度の、計上済みの仕訳と期首残高です。
        決算振替と内部振替は二重に数えないため除きます。
      </NoteBox>

      {unbalanced.length > 0 && (
        <WarnBox title={`借方と貸方が一致しない会社が ${unbalanced.length} 社あります`}>
          {unbalanced.map((x) => x.companyName).join('、')}。
          期首残高か仕訳に偏りがないか確かめてください。
        </WarnBox>
      )}

      {canEdit && c.isEditable && (
        <Toolbar note="1 社だけやり直すこともできます。">
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(async () => {
              const r = await api.post(`/api/group/consolidations/${c.consolidationId}/import`);
              setResults(r.results);
              onDone(`${r.results.filter((x) => !x.errorMessage).length} 社を取り込みました。`);
            })}
          >
            すべて取り込む
          </button>
        </Toolbar>
      )}

      {results && (
        <NoteBox title="取込の結果">
          {results.map((r) => `${r.companyName} : ${r.errorMessage ?? `${r.accountCount} 科目`}`).join(' / ')}
        </NoteBox>
      )}

      <DataGrid
        rows={c.companies}
        rowKey={(r) => r.companyCode}
        maxHeight="40vh"
        columns={[
          { key: 'companyCode', header: 'コード', width: 85 },
          { key: 'companyName', header: '会社名', width: 230 },
          {
            key: 'isParent', header: '親会社', width: 70, align: 'center',
            render: (r) => (r.isParent ? '○' : ''),
          },
          {
            key: 'ownershipRatio', header: '持株比率', width: 90, align: 'num',
            render: (r) => percent(r.ownershipRatio),
          },
          { key: 'scopeName', header: '範囲', width: 80 },
          {
            key: 'importStatus', header: '取込', width: 90,
            render: (r) => <StatusBadge status={r.importStatus} label={r.importStatusName} />,
          },
          { key: 'accountCount', header: '科目', width: 70, align: 'num' },
          { key: 'totalDebit', header: '借方', width: 130, align: 'num', format: 'money' },
          { key: 'totalCredit', header: '貸方', width: 130, align: 'num', format: 'money' },
          {
            key: 'isBalanced', header: '貸借', width: 70, align: 'center',
            render: (r) => (r.accountCount === 0 ? '' : r.isBalanced
              ? '○' : <span className="minus">不一致</span>),
          },
          { key: 'errorMessage', header: 'エラー' },
          {
            key: 'redo', header: '', width: 80, align: 'center',
            render: (r) => (canEdit && c.isEditable ? (
              <button
                type="button" className="btn small" disabled={act.busy}
                onClick={() => act.run(async () => {
                  const x = await api.post(
                    `/api/group/consolidations/${c.consolidationId}/import/${r.companyCode}`);
                  onDone(`${r.companyName} を ${x.accountCount} 科目 取り込みました。`);
                })}
              >
                再取込
              </button>
            ) : ''),
          },
        ]}
      />

      <ErrorText>{act.error}</ErrorText>
    </Card>
  );
}

/*============================================================
 * 内部取引
 *==========================================================*/

function IntercoTab({ consolidation: c, canEdit, onDone }) {
  const list = useAsync(
    () => api.get(`/api/group/consolidations/${c.consolidationId}/interco`), [c.consolidationId]);

  const act = useAction(async () => { await list.reload(); });

  const rows = list.data ?? [];
  const mismatched = rows.filter((r) => r.needsCheck);

  return (
    <Card title="内部取引の照合">
      <NoteBox title="照合のしかた">
        取引先マスタでグループ会社の印が付いている取引先との仕訳を集め、
        相手会社が「自社を相手」として計上した金額と突き合わせます。
        差が残っているものは、消去する前に理由を確かめてください。
      </NoteBox>

      {mismatched.length > 0 && (
        <WarnBox title={`相手側と金額が食い違う内部取引が ${mismatched.length} 件あります`}>
          差額の大きいものから確かめてください。自動消去では、小さいほうの金額だけを消します。
        </WarnBox>
      )}

      {canEdit && c.isEditable && (
        <Toolbar>
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(async () => {
              const r = await api.post(`/api/group/consolidations/${c.consolidationId}/interco`);
              onDone(`内部取引を ${r.interco.length} 件 抽出しました。`);
            })}
          >
            内部取引を抽出して照合
          </button>
          <button
            type="button" className="btn" disabled={rows.length === 0}
            onClick={() => downloadCsv('内部取引', rows, [
              { header: '自社', key: 'companyCode' },
              { header: '相手', key: 'counterCompanyCode' },
              { header: '種類', key: 'typeName' },
              { header: '連結科目', key: 'consolAccountName' },
              { header: '自社の金額', key: 'amount' },
              { header: '相手の金額', key: 'counterAmount' },
              { header: '差額', key: 'difference' },
            ])}
          >
            CSV
          </button>
        </Toolbar>
      )}

      <ErrorText>{list.error || act.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.intercoId}
          maxHeight="40vh"
          empty="内部取引がありません。「抽出して照合」を押してください。"
          columns={[
            { key: 'companyCode', header: '自社', width: 80 },
            { key: 'counterCompanyCode', header: '相手', width: 80 },
            { key: 'typeName', header: '種類', width: 110 },
            { key: 'consolAccountCode', header: 'コード', width: 80 },
            { key: 'consolAccountName', header: '連結科目', width: 160 },
            { key: 'amount', header: '自社の金額', width: 130, align: 'num', format: 'money' },
            { key: 'counterAmount', header: '相手の金額', width: 130, align: 'num', format: 'money' },
            {
              key: 'difference', header: '差額', width: 120, align: 'num',
              render: (r) => (r.difference === 0
                ? '—' : <span className="minus">{money(r.difference)}</span>),
            },
            {
              key: 'isEliminated', header: '消去済', width: 75, align: 'center',
              render: (r) => (r.isEliminated ? '○' : ''),
            },
          ]}
        />
      )}
    </Card>
  );
}

/*============================================================
 * 消去仕訳
 *==========================================================*/

function ElimTab({ consolidation: c, canEdit, onDone }) {
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [confirmFix, setConfirmFix] = useState(false);

  const list = useAsync(
    () => api.get(`/api/group/consolidations/${c.consolidationId}/eliminations`),
    [c.consolidationId]);

  const { data: accounts } = useAsync(() => api.get('/api/group/consol-accounts'), []);
  const act = useAction(async () => { await list.reload(); });

  const rows = list.data ?? [];
  const unbalanced = rows.filter((r) => !r.isBalanced);

  return (
    <Card title="消去仕訳">
      <NoteBox title="自動と手入力">
        自動で作れるもの (内部売上・内部債権債務・受取配当金・投資と資本・
        非支配株主持分・のれん償却) は「自動作成」で作り直せます。
        手で入れたものには触れません。
      </NoteBox>

      {unbalanced.length > 0 && (
        <WarnBox title={`貸借が一致していない消去仕訳が ${unbalanced.length} 件あります`}>
          確定する前に直してください。
        </WarnBox>
      )}

      {canEdit && c.isEditable && (
        <Toolbar>
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(async () => {
              const r = await api.post(
                `/api/group/consolidations/${c.consolidationId}/eliminations/auto`);
              onDone(`消去仕訳を ${r.made} 件 自動で作成しました。`);
            })}
          >
            自動作成
          </button>
          <button
            type="button" className="btn"
            onClick={() => setEditing({
              consolidationId: c.consolidationId,
              elimId: 0,
              elimType: 'OTHER',
              description: '',
              companyCodeA: null,
              companyCodeB: null,
              lines: [
                { drCr: 'D', consolAccountCode: '', amount: 0, description: '' },
                { drCr: 'C', consolAccountCode: '', amount: 0, description: '' },
              ],
            })}
          >
            手で追加
          </button>
          <button
            type="button" className="btn" disabled={act.busy || rows.length === 0}
            onClick={() => setConfirmFix(true)}
          >
            連結を確定
          </button>
        </Toolbar>
      )}

      {c.isFixed && canEdit && (
        <Toolbar note="確定を取り消すと、消去仕訳を直せるようになります。">
          <button
            type="button" className="btn" disabled={act.busy}
            onClick={() => act.run(async () => {
              await api.post(`/api/group/consolidations/${c.consolidationId}/unfix`);
              onDone('確定を取り消しました。');
            })}
          >
            確定を取り消す
          </button>
        </Toolbar>
      )}

      <ErrorText>{list.error || act.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.elimId}
          onActivate={(r) => (c.isEditable && canEdit
            ? setEditing({ ...r, consolidationId: c.consolidationId }) : null)}
          maxHeight="40vh"
          empty="消去仕訳がありません。「自動作成」を押してください。"
          columns={[
            { key: 'elimNo', header: 'No', width: 55, align: 'num' },
            { key: 'typeName', header: '種類', width: 150 },
            { key: 'description', header: '内容', width: 320 },
            {
              key: 'isAuto', header: '作成', width: 70,
              render: (r) => (r.isAuto ? '自動' : '手入力'),
            },
            { key: 'companyCodeA', header: '会社 A', width: 80 },
            { key: 'companyCodeB', header: '会社 B', width: 80 },
            { key: 'totalDebit', header: '借方', width: 130, align: 'num', format: 'money' },
            { key: 'totalCredit', header: '貸方', width: 130, align: 'num', format: 'money' },
            {
              key: 'isBalanced', header: '貸借', width: 70, align: 'center',
              render: (r) => (r.isBalanced ? '○' : <span className="minus">不一致</span>),
            },
            {
              key: 'delete', header: '', width: 70, align: 'center',
              render: (r) => (canEdit && c.isEditable ? (
                <button
                  type="button" className="btn small"
                  onClick={(ev) => { ev.stopPropagation(); setDeleting(r); }}
                >
                  削除
                </button>
              ) : ''),
            },
          ]}
        />
      )}

      {editing && (
        <ElimModal
          elim={editing}
          accounts={accounts ?? []}
          companies={c.companies}
          onClose={() => setEditing(null)}
          onSaved={(note) => { setEditing(null); onDone(note); }}
        />
      )}

      {deleting && (
        <ConfirmModal
          title="消去仕訳を削除します"
          message={`${deleting.description} を削除します。`}
          danger
          onClose={() => setDeleting(null)}
          onConfirm={() => act.run(async () => {
            await api.del(`/api/group/eliminations/${deleting.elimId}`);
            setDeleting(null);
          })}
        />
      )}

      {confirmFix && (
        <ConfirmModal
          title="連結を確定します"
          message={`${c.consolNo} を確定します。確定すると消去仕訳を変更できなくなります。`}
          confirmLabel="確定する"
          onClose={() => setConfirmFix(false)}
          onConfirm={() => act.run(async () => {
            await api.post(`/api/group/consolidations/${c.consolidationId}/fix`);
            setConfirmFix(false);
            onDone('連結を確定しました。');
          })}
        />
      )}
    </Card>
  );
}

/** 消去仕訳の編集。 */
function ElimModal({ elim, accounts, companies, onClose, onSaved }) {
  const [e, setE] = useState(elim);
  const act = useAction(async () => {});

  const set = (k) => (v) => setE((x) => ({ ...x, [k]: v }));

  const setLine = (i, k, v) => setE((x) => ({
    ...x, lines: x.lines.map((l, n) => (n === i ? { ...l, [k]: v } : l)),
  }));

  const totalDebit = e.lines.filter((l) => l.drCr === 'D').reduce((s, l) => s + Number(l.amount || 0), 0);
  const totalCredit = e.lines.filter((l) => l.drCr === 'C').reduce((s, l) => s + Number(l.amount || 0), 0);
  const balanced = totalDebit === totalCredit && totalDebit > 0;

  const options = accounts.map((a) => ({
    value: a.consolAccountCode, label: `${a.consolAccountCode} ${a.consolAccountName}`,
  }));

  const companyOptions = companies.map((x) => ({
    value: x.companyCode, label: `${x.companyCode} ${x.companyName}`,
  }));

  return (
    <Modal
      title={e.elimId ? `消去仕訳 ${e.elimNo}` : '消去仕訳の追加'}
      onClose={onClose}
      width={820}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy || !balanced}
            onClick={() => act.run(async () => {
              await api.post(`/api/group/consolidations/${e.consolidationId}/eliminations`, e);
              onSaved('消去仕訳を保存しました。');
            })}
          >
            保存
          </button>
        </>
      )}
    >
      {e.isAuto && (
        <NoteBox title="自動で作った仕訳です">
          保存すると「手入力」になり、次の自動作成では作り直されなくなります。
        </NoteBox>
      )}

      <div className="formgrid">
        <Select label="種類" value={e.elimType} onChange={set('elimType')} options={ELIM_TYPES} />
        <Select
          label="会社 A" value={e.companyCodeA ?? ''} empty="指定しない"
          onChange={(v) => set('companyCodeA')(v || null)} options={companyOptions}
        />
        <Select
          label="会社 B" value={e.companyCodeB ?? ''} empty="指定しない"
          onChange={(v) => set('companyCodeB')(v || null)} options={companyOptions}
        />
      </div>

      <TextInput label="内容" value={e.description} onChange={set('description')} />

      <table className="grid" style={{ marginTop: 8 }}>
        <thead>
          <tr>
            <th style={{ width: 80 }}>貸借</th>
            <th style={{ minWidth: 240 }}>連結科目</th>
            <th style={{ width: 140, textAlign: 'right' }}>金額</th>
            <th>摘要</th>
            <th style={{ width: 55 }} />
          </tr>
        </thead>
        <tbody>
          {e.lines.map((l, i) => (
            <tr key={i}>
              <td>
                <select
                  className="cell" value={l.drCr}
                  onChange={(ev) => setLine(i, 'drCr', ev.target.value)}
                >
                  <option value="D">借方</option>
                  <option value="C">貸方</option>
                </select>
              </td>
              <td>
                <select
                  className="cell" value={l.consolAccountCode}
                  onChange={(ev) => setLine(i, 'consolAccountCode', ev.target.value)}
                >
                  <option value="">選んでください</option>
                  {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </td>
              <td>
                <input
                  type="number" className="cell" value={l.amount}
                  style={{ textAlign: 'right' }}
                  onChange={(ev) => setLine(i, 'amount', Number(ev.target.value) || 0)}
                />
              </td>
              <td>
                <input
                  className="cell" value={l.description ?? ''}
                  onChange={(ev) => setLine(i, 'description', ev.target.value)}
                />
              </td>
              <td>
                <button
                  type="button" className="btn small"
                  onClick={() => setE((x) => ({ ...x, lines: x.lines.filter((_, n) => n !== i) }))}
                >
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2}><b>合計</b></td>
            <td style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}>
              借 {money(totalDebit)} / 貸 {money(totalCredit)}
            </td>
            <td colSpan={2}>
              {balanced ? '' : <span className="minus">貸借が一致していません</span>}
            </td>
          </tr>
        </tfoot>
      </table>

      <Toolbar>
        <button
          type="button" className="btn"
          onClick={() => setE((x) => ({
            ...x,
            lines: [...x.lines, { drCr: 'D', consolAccountCode: '', amount: 0, description: '' }],
          }))}
        >
          行を追加
        </button>
      </Toolbar>

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * 新規作成
 *==========================================================*/

function CreateModal({ value, onChange, onClose, onCreated }) {
  const act = useAction(onCreated);
  const set = (k) => (v) => onChange({ ...value, [k]: v });

  const { data: years } = useAsync(() => api.get('/api/master/fiscal-years'), []);

  return (
    <Modal
      title="連結パッケージの作成"
      onClose={onClose}
      width={560}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(() => api.post('/api/group/consolidations', value))}
          >
            作成
          </button>
        </>
      )}
    >
      <NoteBox title="対象の会社">
        グループ会社のうち、連結の範囲が「対象外」でない会社を写し取ります。
        持株比率はこの時点のものを残すので、あとで変えても過去の連結は動きません。
      </NoteBox>

      <div className="formgrid">
        <Select
          label="会計年度" value={String(value.fiscalYear)}
          onChange={(v) => set('fiscalYear')(Number(v))}
          options={(years?.years ?? []).map((y) => ({
            value: String(y.fiscalYear), label: `${y.fiscalYear}年度`,
          }))}
        />
        <NumberInput
          label="期間 (13 = 決算)" value={value.periodNo} min={1} max={13}
          onChange={(v) => set('periodNo')(Number(v) || 13)}
        />
        <DateInput label="基準日" value={value.baseDate} onChange={set('baseDate')} />
      </div>

      <TextInput
        label="名称" value={value.title} onChange={set('title')}
        placeholder={`${value.fiscalYear}年度 連結決算`}
      />

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}
