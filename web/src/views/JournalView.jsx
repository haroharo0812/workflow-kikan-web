/**
 * 仕訳一覧・入力。
 *
 * 転記済みの仕訳は編集できない。訂正は赤伝 (貸借を反転した取消仕訳) で行う。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { downloadCsv } from '../lib/csv.js';
import { ReportOutputButtons } from '../components/ReportOutput.jsx';
import { money, today } from '../lib/format.js';
import {
  Card, DataGrid, DateInput, ErrorText, Loading, PageHead, ReasonModal, Select,
  StatusBadge, StatRow, Stat, TextInput, Toolbar,
} from '../components/ui.jsx';
import { JournalEditor } from '../components/JournalEditor.jsx';

export default function JournalView() {
  const { user } = useSession();

  const [filter, setFilter] = useState({
    from: `${new Date().getFullYear()}-01-01`, to: today(),
    status: '', journalType: '', keyword: '',
  });
  const [applied, setApplied] = useState({ ...filter });
  const [selectedId, setSelectedId] = useState(null);
  const [editing, setEditing] = useState(null);
  const [reverse, setReverse] = useState(false);
  const [checked, setChecked] = useState(new Set());

  const list = useAsync(() => api.get(`/api/accounting/journals${qs(applied)}`), [JSON.stringify(applied)]);
  const detail = useAsync(
    () => (selectedId ? api.get(`/api/accounting/journals/${selectedId}`) : Promise.resolve(null)),
    [selectedId]);

  const act = useAction(async () => {
    await list.reload();
    await detail.reload();
    setChecked(new Set());
  });

  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));
  const rows = list.data ?? [];
  const canEdit = user.isAccountingStaff;

  const toggle = (id) => setChecked((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const draftRows = rows.filter((r) => r.status === 'DRAFT');

  return (
    <>
      <PageHead
        title="仕訳一覧・入力"
        description="転記すると元帳に反映されます。転記済みの訂正は赤伝で行います。"
      />

      <div className="filters" style={{ marginBottom: 12 }}>
        <DateInput label="仕訳日 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="仕訳日 (まで)" value={filter.to} onChange={set('to')} />
        <Select
          label="状態" value={filter.status} onChange={set('status')} empty="すべて"
          options={[
            { value: 'DRAFT', label: '未転記' },
            { value: 'POSTED', label: '転記済' },
            { value: 'REVERSED', label: '取消済' },
          ]}
        />
        <Select
          label="種類" value={filter.journalType} onChange={set('journalType')} empty="すべて"
          options={[
            { value: 'NORMAL', label: '通常仕訳' },
            { value: 'EXPENSE', label: '経費精算' },
            { value: 'PAYMENT', label: '支払' },
            { value: 'ADJUST', label: '決算整理' },
            { value: 'TRANSFER', label: '損益振替' },
            { value: 'CARRY', label: '次期繰越' },
          ]}
        />
        <TextInput label="キーワード" value={filter.keyword} onChange={set('keyword')} />
        <button type="button" className="btn primary" onClick={() => setApplied({ ...filter })}>検索</button>
      </div>

      <StatRow>
        <Stat label="件数" value={rows.length} format="qty" unit="件" />
        <Stat label="未転記" value={draftRows.length} format="qty" unit="件" />
        <Stat label="借方合計" value={rows.reduce((s, r) => s + r.totalDebit, 0)} />
      </StatRow>

      <Toolbar note={checked.size > 0 ? `${checked.size} 件を選択中` : ''}>
        {canEdit && (
          <button type="button" className="btn primary" onClick={() => setEditing(newJournal())}>
            新規作成
          </button>
        )}
        {canEdit && (
          <button
            type="button" className="btn"
            disabled={!detail.data?.isEditable}
            onClick={() => setEditing(detail.data)}
          >
            修正
          </button>
        )}
        {canEdit && (
          <button
            type="button" className="btn"
            disabled={detail.data?.status !== 'DRAFT'}
            onClick={() => act.run(async () => {
              await api.post(`/api/accounting/journals/${selectedId}/post`, {});
            })}
          >
            転記
          </button>
        )}
        {canEdit && (
          <button
            type="button" className="btn"
            disabled={checked.size === 0}
            onClick={() => act.run(async () => {
              const r = await api.post('/api/accounting/journals/post-many',
                { journalIds: [...checked] });
              if (r.errors?.length) {
                window.alert(`${r.posted.length} 件を転記しました。\n\n転記できなかったもの:\n${r.errors.join('\n')}`);
              }
            })}
          >
            選択分を一括転記
          </button>
        )}
        {canEdit && (
          <button
            type="button" className="btn"
            disabled={detail.data?.status !== 'POSTED'}
            onClick={() => setReverse(true)}
          >
            取消 (赤伝)
          </button>
        )}
        {canEdit && (
          <button
            type="button" className="btn danger"
            disabled={detail.data?.status !== 'DRAFT'}
            onClick={() => act.run(
              async () => { await api.del(`/api/accounting/journals/${selectedId}`); setSelectedId(null); },
              { confirmMessage: 'この未転記の仕訳を削除します。よろしいですか？' })}
          >
            削除
          </button>
        )}
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('仕訳', rows, [
            { key: 'journalNo', header: '仕訳番号' },
            { key: 'journalDate', header: '仕訳日' },
            { key: 'journalTypeName', header: '種類' },
            { key: 'description', header: '摘要' },
            { key: 'totalDebit', header: '借方合計' },
            { key: 'totalCredit', header: '貸方合計' },
            { key: 'statusName', header: '状態' },
          ])}
        >
          CSV出力
        </button>
        <ReportOutputButtons
          reportKey="rep.journal"
          title="仕訳一覧"
          rows={rows}
          fields={{
            JournalNo: 'journalNo',
            JournalDate: 'journalDate',
            Type: 'journalTypeName',
            Description: 'description',
            TotalDebit: 'totalDebit',
            TotalCredit: 'totalCredit',
            Status: 'statusName',
          }}
        />
      </Toolbar>

      <ErrorText>{list.error || act.error}</ErrorText>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1fr)', gap: 14 }}>
        <div>
          {list.loading ? <Loading /> : (
            <div className="gridwrap" style={{ maxHeight: '58vh' }}>
              <table className="grid">
                <thead>
                  <tr>
                    <th style={{ width: 34 }}></th>
                    <th style={{ width: 145 }}>仕訳番号</th>
                    <th style={{ width: 95 }}>仕訳日</th>
                    <th style={{ width: 90 }}>種類</th>
                    <th>摘要</th>
                    <th style={{ width: 105 }} className="num">金額</th>
                    <th style={{ width: 80 }}>状態</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr><td className="empty" colSpan={7}>該当する仕訳はありません。</td></tr>
                  ) : rows.map((r) => (
                    <tr
                      key={r.journalId}
                      className={`selectable ${selectedId === r.journalId ? 'selected' : ''}`}
                      onClick={() => setSelectedId(r.journalId)}
                    >
                      <td className="center">
                        {r.status === 'DRAFT' && canEdit && (
                          <input
                            type="checkbox" checked={checked.has(r.journalId)}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => toggle(r.journalId)}
                          />
                        )}
                      </td>
                      <td>{r.journalNo}</td>
                      <td>{r.journalDate?.replace(/-/g, '/')}</td>
                      <td>{r.journalTypeName}</td>
                      <td>{r.description}</td>
                      <td className="num">{money(r.totalDebit)}</td>
                      <td><StatusBadge status={r.status} label={r.statusName} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div>
          {!selectedId ? (
            <Card title="仕訳の内容">
              <div style={{ color: 'var(--sub)' }}>左の一覧から仕訳を選んでください。</div>
            </Card>
          ) : detail.loading ? <Loading /> : detail.data ? (
            <JournalDetail journal={detail.data} />
          ) : <ErrorText>{detail.error}</ErrorText>}
        </div>
      </div>

      {editing && (
        <JournalEditor
          value={editing}
          onClose={() => setEditing(null)}
          onSaved={async (saved) => {
            setEditing(null);
            setSelectedId(saved.journalId);
            await list.reload();
          }}
        />
      )}

      {reverse && (
        <ReasonModal
          title="仕訳の取消 (赤伝)"
          required
          confirmLabel="赤伝を作る"
          message={'貸借を反転した仕訳を作り、元の仕訳を取消済みにします。\n元の仕訳は残ります。'}
          onClose={() => setReverse(false)}
          onConfirm={async (text) => {
            setReverse(false);
            await act.run(async () => {
              await api.post(`/api/accounting/journals/${selectedId}/reverse`,
                { reverseDate: today(), reason: text });
            });
          }}
        />
      )}
    </>
  );
}

export function JournalDetail({ journal }) {
  const j = journal;
  return (
    <>
      <Card title={`${j.journalNo}　${j.journalTypeName}`}>
        <dl className="kv">
          <dt>仕訳日</dt><dd>{j.journalDate?.replace(/-/g, '/')}（{j.fiscalYear}年度 第{j.periodNo}期間）</dd>
          <dt>摘要</dt><dd>{j.description}</dd>
          <dt>状態</dt>
          <dd>
            <StatusBadge status={j.status} label={j.statusName} />
            {j.postedAt && <span style={{ marginLeft: 8, color: 'var(--sub)' }}>転記 {j.postedAt}</span>}
          </dd>
          <dt>合計</dt>
          <dd>
            借方 <b>{money(j.totalDebit)}</b> 円 ／ 貸方 <b>{money(j.totalCredit)}</b> 円
            {j.totalDebit !== j.totalCredit && (
              <span className="error-text"> 貸借が一致していません</span>
            )}
          </dd>
          {j.taxAdjustment !== 0 && (
            <>
              <dt>税額調整</dt>
              <dd>{money(j.taxAdjustment)} 円（伝票単位で計算）</dd>
            </>
          )}
          {j.reversalOfId && <><dt>取消元</dt><dd>仕訳ID {j.reversalOfId}</dd></>}
        </dl>
      </Card>

      <Card title="明細">
        <DataGrid
          rows={j.lines}
          rowKey={(l) => l.lineNo}
          columns={[
            { key: 'lineNo', header: 'No', width: 40, align: 'num' },
            {
              key: 'drCr', header: '貸借', width: 50, align: 'center',
              render: (l) => (l.drCr === 'D' ? '借' : '貸'),
            },
            {
              key: 'accountName', header: '勘定科目', width: 165,
              render: (l) => `${l.accountCode} ${l.accountName}`,
            },
            { key: 'deptName', header: '部門', width: 95 },
            { key: 'partnerName', header: '取引先', width: 120 },
            {
              key: 'amount', header: '金額', width: 105, align: 'num',
              render: (l) => money(l.amount),
            },
            { key: 'taxCode', header: '税区分', width: 70 },
            { key: 'description', header: '摘要' },
          ]}
        />
      </Card>
    </>
  );
}

function newJournal() {
  return {
    journalId: 0, journalNo: '', journalDate: today(), journalType: 'NORMAL',
    description: '', status: 'DRAFT', taxCalcMode: 'LINE', taxAdjustment: 0,
    isEditable: true, rowVer: null,
    lines: [
      { drCr: 'D', accountCode: '', deptCode: '*', amount: 0, taxCode: '', taxAmount: 0, description: '' },
      { drCr: 'C', accountCode: '', deptCode: '*', amount: 0, taxCode: '', taxAmount: 0, description: '' },
    ],
  };
}
