/**
 * 予算。
 *
 * 年度 × 部門で 1 件持ち、明細は勘定科目ごとに 12 か月分を横に並べる。
 * 確定すると編集できなくなる。組み替えるときは理由を添えて解除する。
 */

import { useState } from 'react';
import { api } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  ConfirmModal, DataGrid, ErrorText, Loading, Modal, NoteBox, NumberInput,
  PageHead, ReasonModal, Select, Stat, StatRow, StatusBadge, TextArea, TextInput,
  Toolbar, WarnBox,
} from '../components/ui.jsx';

const MONTH_LABELS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];

function canEdit(user) {
  return ['MANAGER', 'ACCOUNTING', 'EXECUTIVE', 'ADMIN'].includes(user.roleCode);
}

export default function BudgetView() {
  const { user } = useSession();

  const [year, setYear] = useState('');
  const [editing, setEditing] = useState(null);
  const [copying, setCopying] = useState(null);
  const [unfixing, setUnfixing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [message, setMessage] = useState('');

  const { data: years } = useAsync(() => api.get('/api/master/fiscal-years'), []);
  const list = useAsync(() => api.get('/api/bi/budgets' + (year ? `?fiscalYear=${year}` : '')), [year]);
  const act = useAction(async () => { await list.reload(); });

  const rows = list.data ?? [];
  const editable = canEdit(user);

  return (
    <>
      <PageHead
        title="予算"
        description="年度 × 部門で 1 件の予算を持ち、勘定科目ごとに 12 か月分を入れます。"
      />

      <NoteBox title="予実対比のもとになります">
        ここで入れた月ごとの金額を、予実対比・経営ダッシュボードがそのまま使います。
        季節性のある科目は、月ごとに金額を分けて入れてください。
      </NoteBox>

      {message && <NoteBox title="実行しました">{message}</NoteBox>}

      <Toolbar note="行をダブルクリックすると編集できます。">
        <Select
          label="会計年度" value={year} onChange={setYear} empty="すべて"
          options={(years?.years ?? []).map((y) => ({
            value: String(y.fiscalYear), label: `${y.fiscalYear}年度`,
          }))}
        />
        {editable && (
          <button
            type="button" className="btn primary"
            onClick={() => api
              .get(`/api/bi/budgets/new${year ? `?fiscalYear=${year}` : ''}`)
              .then(setEditing)}
          >
            予算を作成
          </button>
        )}
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('予算', rows, [
            { header: '年度', key: 'fiscalYear' },
            { header: '部門', key: 'deptName' },
            { header: '名称', key: 'title' },
            { header: '状態', key: 'statusName' },
            { header: '合計', key: 'totalAmount' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error || act.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <>
          <StatRow>
            <Stat label="予算" value={rows.length} format="qty" unit="件" />
            <Stat label="確定" value={rows.filter((r) => r.isFixed).length} format="qty" unit="件" />
            <Stat label="合計" value={rows.reduce((s, r) => s + r.totalAmount, 0)} />
          </StatRow>

          <DataGrid
            rows={rows}
            rowKey={(r) => r.budgetId}
            onActivate={(r) => api.get(`/api/bi/budgets/${r.budgetId}`).then(setEditing)}
            maxHeight="58vh"
            empty="予算がありません。「予算を作成」から始めてください。"
            columns={[
              { key: 'fiscalYear', header: '年度', width: 75, align: 'num' },
              { key: 'deptName', header: '部門', width: 150 },
              { key: 'title', header: '名称', width: 220 },
              {
                key: 'status', header: '状態', width: 80,
                render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
              },
              { key: 'totalAmount', header: '合計', width: 130, align: 'num', format: 'money' },
              { key: 'fixedAt', header: '確定日時', width: 150, format: 'datetime' },
              {
                key: 'actions', header: '', width: 190, align: 'center',
                render: (r) => (editable ? (
                  <div style={{ display: 'flex', gap: 4, justifyContent: 'center' }}>
                    <button
                      type="button" className="btn small"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setCopying({ source: r, fiscalYear: r.fiscalYear + 1, changeRate: 0 });
                      }}
                    >
                      複製
                    </button>
                    {r.isFixed ? (
                      <button
                        type="button" className="btn small"
                        onClick={(ev) => { ev.stopPropagation(); setUnfixing(r); }}
                      >
                        確定解除
                      </button>
                    ) : (
                      <>
                        <button
                          type="button" className="btn small" disabled={act.busy}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            act.run(async () => {
                              await api.post(`/api/bi/budgets/${r.budgetId}/fix`);
                              setMessage(`${r.title} を確定しました。`);
                            });
                          }}
                        >
                          確定
                        </button>
                        <button
                          type="button" className="btn small"
                          onClick={(ev) => { ev.stopPropagation(); setDeleting(r); }}
                        >
                          削除
                        </button>
                      </>
                    )}
                  </div>
                ) : '')
              },
            ]}
          />
        </>
      )}

      {editing && (
        <BudgetModal
          budget={editing}
          years={years}
          onClose={() => setEditing(null)}
          onSaved={(note) => { setMessage(note); setEditing(null); list.reload(); }}
        />
      )}

      {copying && (
        <CopyModal
          value={copying}
          onChange={setCopying}
          onClose={() => setCopying(null)}
          onCopied={(b) => {
            setCopying(null);
            setMessage(`${b.title} を作成しました。`);
            list.reload();
          }}
        />
      )}

      {unfixing && (
        <ReasonModal
          title="予算の確定を解除します"
          message={`${unfixing.title} の確定を解除します。組み替えの記録として理由が残ります。`}
          confirmLabel="解除する"
          onClose={() => setUnfixing(null)}
          onConfirm={(reason) => act.run(async () => {
            await api.post(`/api/bi/budgets/${unfixing.budgetId}/unfix`, { reason });
            setMessage(`${unfixing.title} の確定を解除しました。`);
            setUnfixing(null);
          })}
        />
      )}

      {deleting && (
        <ConfirmModal
          title="予算を削除します"
          message={`${deleting.title} を削除します。明細もあわせて消えます。`}
          danger
          onClose={() => setDeleting(null)}
          onConfirm={() => act.run(async () => {
            await api.del(`/api/bi/budgets/${deleting.budgetId}`);
            setMessage('予算を削除しました。');
            setDeleting(null);
          })}
        />
      )}
    </>
  );
}

/*============================================================
 * 編集
 *==========================================================*/

function BudgetModal({ budget, years, onClose, onSaved }) {
  const [b, setB] = useState(budget);
  const [issues, setIssues] = useState([]);
  const [adding, setAdding] = useState('');

  const act = useAction(async () => {});

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const { data: accounts } = useAsync(() => api.get('/api/bi/budgets/accounts'), []);

  const set = (k) => (v) => setB((x) => ({ ...x, [k]: v }));
  const readOnly = b.isFixed;

  const errors = issues.filter((i) => i.isError);
  const warnings = issues.filter((i) => !i.isError);

  const revenue = b.lines.filter((l) => l.isRevenue).reduce((s, l) => s + sum(l.months), 0);
  const expense = b.lines.filter((l) => l.isExpense).reduce((s, l) => s + sum(l.months), 0);

  function addLine(code) {
    const a = (accounts ?? []).find((x) => x.accountCode === code);
    if (!a) return;
    if (b.lines.some((l) => l.accountCode === code)) return;

    setB((x) => ({
      ...x,
      lines: [...x.lines, {
        budgetLineId: 0,
        accountCode: a.accountCode,
        accountName: a.accountName,
        accountType: a.accountType,
        isRevenue: a.isRevenue,
        isExpense: !a.isRevenue,
        costBehavior: a.costBehavior,
        costBehaviorName: a.costBehaviorName,
        months: new Array(12).fill(0),
        totalAmount: 0,
        remarks: null,
      }],
    }));
    setAdding('');
  }

  function setMonth(index, month, value) {
    setB((x) => ({
      ...x,
      lines: x.lines.map((l, i) => (i === index
        ? { ...l, months: l.months.map((m, n) => (n === month ? value : m)) }
        : l)),
    }));
  }

  /** 年額を 12 か月へ均等に割り振る。端数は最後の月で調整する。 */
  function spread(index, annual) {
    const monthly = Math.floor(annual / 12);
    const months = new Array(12).fill(monthly);
    months[11] = annual - monthly * 11;
    setB((x) => ({
      ...x,
      lines: x.lines.map((l, i) => (i === index ? { ...l, months } : l)),
    }));
  }

  async function save() {
    const found = await api.post('/api/bi/budgets/validate', b);
    setIssues(found);
    if (found.some((i) => i.isError)) return;

    const saved = await api.post('/api/bi/budgets', b);
    onSaved(`${saved.title} を保存しました。`);
  }

  return (
    <Modal
      title={b.budgetId ? `${b.fiscalYear}年度 ${b.deptName ?? ''} ${b.title}` : '予算の作成'}
      onClose={onClose}
      width={1080}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
          {!readOnly && (
            <button
              type="button" className="btn primary" disabled={act.busy}
              onClick={() => act.run(save)}
            >
              保存
            </button>
          )}
        </>
      )}
    >
      {readOnly && (
        <WarnBox title="確定済み">
          この予算は確定しているため編集できません。組み替えるときは、一覧から確定を解除してください。
        </WarnBox>
      )}

      {errors.length > 0 && (
        <WarnBox title={`直してください (${errors.length} 件)`}>
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {errors.map((i, n) => <li key={n}><b>{i.target}</b> : {i.message}</li>)}
          </ul>
        </WarnBox>
      )}
      {warnings.length > 0 && (
        <NoteBox title={`確認してください (${warnings.length} 件)`}>
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {warnings.map((i, n) => <li key={n}><b>{i.target}</b> : {i.message}</li>)}
          </ul>
        </NoteBox>
      )}

      <div className="formgrid">
        <Select
          label="会計年度" value={String(b.fiscalYear)} disabled={readOnly}
          onChange={(v) => set('fiscalYear')(Number(v))}
          options={(years?.years ?? []).map((y) => ({
            value: String(y.fiscalYear), label: `${y.fiscalYear}年度`,
          }))}
        />
        <Select
          label="部門" value={b.deptCode} onChange={set('deptCode')} disabled={readOnly}
          options={(lookups?.departments ?? []).map((d) => ({
            value: d.deptCode, label: d.deptName,
          }))}
        />
        <TextInput label="名称" value={b.title} onChange={set('title')} disabled={readOnly} />
      </div>

      <TextArea label="備考" value={b.remarks ?? ''} onChange={set('remarks')} rows={2} disabled={readOnly} />

      <StatRow style={{ marginTop: 8 }}>
        <Stat label="収益の予算" value={revenue} />
        <Stat label="費用の予算" value={expense} />
        <Stat label="予算上の利益" value={revenue - expense} />
        <Stat label="明細" value={b.lines.length} format="qty" unit="行" />
      </StatRow>

      {!readOnly && (
        <Toolbar note="科目を選ぶと明細に追加されます。年額を入れて「均等割」を押すと 12 か月へ割り振ります。">
          <Select
            label="科目を追加" value={adding} onChange={addLine} empty="選んでください"
            style={{ minWidth: 280 }}
            options={(accounts ?? [])
              .filter((a) => !b.lines.some((l) => l.accountCode === a.accountCode))
              .map((a) => ({
                value: a.accountCode,
                label: `${a.accountCode} ${a.accountName}`
                  + `${a.isRevenue ? ' (収益)' : a.costBehaviorName ? ` (${a.costBehaviorName})` : ''}`,
              }))}
          />
        </Toolbar>
      )}

      <div style={{ overflowX: 'auto', maxHeight: '38vh', overflowY: 'auto' }}>
        <table className="grid">
          <thead>
            <tr>
              <th style={{ minWidth: 190 }}>科目</th>
              <th style={{ width: 70 }}>区分</th>
              {MONTH_LABELS.map((m) => (
                <th key={m} style={{ width: 92, textAlign: 'right' }}>{m}月</th>
              ))}
              <th style={{ width: 110, textAlign: 'right' }}>年額</th>
              {!readOnly && <th style={{ width: 120 }} />}
            </tr>
          </thead>
          <tbody>
            {b.lines.length === 0 && (
              <tr>
                <td colSpan={16} style={{ color: 'var(--sub)' }}>
                  明細がありません。上の「科目を追加」から入れてください。
                </td>
              </tr>
            )}
            {b.lines.map((l, i) => (
              <tr key={l.accountCode}>
                <td>{l.accountCode} {l.accountName}</td>
                <td>{l.isRevenue ? '収益' : l.costBehaviorName || '費用'}</td>
                {l.months.map((m, n) => (
                  <td key={n} style={{ textAlign: 'right' }}>
                    {readOnly ? money(m) : (
                      <input
                        type="number" className="cell" value={m}
                        onChange={(e) => setMonth(i, n, Number(e.target.value) || 0)}
                        style={{ textAlign: 'right' }}
                      />
                    )}
                  </td>
                ))}
                <td style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}>
                  <b>{money(sum(l.months))}</b>
                </td>
                {!readOnly && (
                  <td>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <SpreadButton onSpread={(v) => spread(i, v)} />
                      <button
                        type="button" className="btn small"
                        onClick={() => setB((x) => ({
                          ...x, lines: x.lines.filter((_, n) => n !== i),
                        }))}
                      >
                        削除
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}><b>合計</b></td>
              {MONTH_LABELS.map((_, n) => (
                <td key={n} style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}>
                  {money(b.lines.reduce((s, l) => s + (l.months[n] || 0), 0))}
                </td>
              ))}
              <td style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}>
                <b>{money(b.lines.reduce((s, l) => s + sum(l.months), 0))}</b>
              </td>
              {!readOnly && <td />}
            </tr>
          </tfoot>
        </table>
      </div>

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

/** 年額を入れて 12 か月へ割り振るボタン。 */
function SpreadButton({ onSpread }) {
  const [open, setOpen] = useState(false);
  const [annual, setAnnual] = useState(0);

  if (!open) {
    return (
      <button type="button" className="btn small" onClick={() => setOpen(true)}>均等割</button>
    );
  }

  return (
    <span style={{ display: 'inline-flex', gap: 3 }}>
      <input
        type="number" className="cell" value={annual} autoFocus
        onChange={(e) => setAnnual(Number(e.target.value) || 0)}
        style={{ width: 92, textAlign: 'right' }}
      />
      <button
        type="button" className="btn small primary"
        onClick={() => { onSpread(annual); setOpen(false); }}
      >
        割る
      </button>
    </span>
  );
}

/*============================================================
 * 複製
 *==========================================================*/

function CopyModal({ value, onChange, onClose, onCopied }) {
  const act = useAction(onCopied);
  const s = value.source;

  return (
    <Modal
      title="予算の複製"
      onClose={onClose}
      width={520}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(() => api.post(`/api/bi/budgets/${s.budgetId}/copy`, {
              fiscalYear: value.fiscalYear, changeRate: value.changeRate,
            }))}
          >
            複製
          </button>
        </>
      )}
    >
      <NoteBox title="月ごとの形はそのまま残します">
        季節性を崩さないよう、月ごとの金額の比率は変えずに、増減率のぶんだけ金額を上下させます。
      </NoteBox>

      <div className="kv">
        <dt>複製元</dt>
        <dd>{s.fiscalYear}年度 {s.deptName} {s.title}</dd>
        <dt>合計</dt>
        <dd className="num">{money(s.totalAmount)}</dd>
      </div>

      <div className="formgrid">
        <NumberInput
          label="新しい年度" value={value.fiscalYear}
          onChange={(v) => onChange({ ...value, fiscalYear: Number(v) || 0 })}
        />
        <NumberInput
          label="増減率 (%)" value={value.changeRate} step="0.1"
          onChange={(v) => onChange({ ...value, changeRate: Number(v) || 0 })}
        />
      </div>

      <div style={{ color: 'var(--sub)' }}>
        複製後のおよその合計 : {money(Math.floor(s.totalAmount * (1 + value.changeRate / 100)))} 円
      </div>

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

function sum(months) {
  return (months ?? []).reduce((s, m) => s + (Number(m) || 0), 0);
}
