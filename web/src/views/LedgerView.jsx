/**
 * 総勘定元帳・補助簿。
 *
 * 科目を選ぶと、前期繰越から順に取引を並べ、残高を積み上げて出す。
 * 相手科目も一緒に出して、その行が何の取引だったかを追えるようにする。
 */

import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, qs } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { date, money } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import { ReportOutputButtons } from '../components/ReportOutput.jsx';
import {
  Card, DataGrid, ErrorText, Loading, PageHead, Select, Tabs, Toolbar,
} from '../components/ui.jsx';
import { PeriodPicker, usePeriodFilter } from '../components/PeriodPicker.jsx';

export default function LedgerView() {
  const [params] = useSearchParams();
  const f = usePeriodFilter();
  const [tab, setTab] = useState('ledger');
  const [accountCode, setAccountCode] = useState(params.get('accountCode') ?? '');
  const [deptCode, setDeptCode] = useState('');

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);

  // 試算表から飛んできたときは、その年度に合わせる
  useEffect(() => {
    const y = Number(params.get('fiscalYear'));
    if (y) f.setFiscalYear(y);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // lookups の科目は集計科目を除いたもの (サーバー側で除外済み)
  const accounts = lookups?.accounts ?? [];

  const ledger = useAsync(
    () => (f.ready && accountCode && tab === 'ledger'
      ? api.get('/api/reports/ledger' + qs({
        fiscalYear: f.fiscalYear, accountCode, fromPeriod: f.fromPeriod, toPeriod: f.toPeriod, deptCode,
      }))
      : Promise.resolve(null)),
    [f.ready, f.fiscalYear, f.fromPeriod, f.toPeriod, accountCode, deptCode, tab]);

  const sub = useAsync(
    () => (f.ready && tab !== 'ledger'
      ? api.get('/api/reports/sub-ledger' + qs({
        fiscalYear: f.fiscalYear, fromPeriod: f.fromPeriod, toPeriod: f.toPeriod,
        accountCode, by: tab === 'partner' ? 'partner' : 'dept',
      }))
      : Promise.resolve(null)),
    [f.ready, f.fiscalYear, f.fromPeriod, f.toPeriod, accountCode, tab]);

  const rows = ledger.data?.rows ?? [];
  const account = ledger.data?.account;
  const moves = rows.filter((r) => !r.isOpening);

  return (
    <>
      <PageHead
        title="総勘定元帳"
        description="転記済みの仕訳を、科目ごとに発生順で並べます。"
      />

      <Tabs
        active={tab} onChange={setTab}
        tabs={[
          { key: 'ledger', label: '総勘定元帳' },
          { key: 'dept', label: '補助簿 (部門別)' },
          { key: 'partner', label: '補助簿 (取引先別)' },
        ]}
      />

      <Toolbar note={tab === 'ledger' ? '' : '科目を選ばないと全科目を出します。'}>
        <PeriodPicker filter={f} />
        <Select
          label="勘定科目" value={accountCode} onChange={setAccountCode}
          empty={tab === 'ledger' ? '選んでください' : 'すべて'}
          style={{ minWidth: 220 }}
          options={accounts.map((a) => ({ value: a.accountCode, label: `${a.accountCode} ${a.accountName}` }))}
        />
        {tab === 'ledger' && (
          <Select
            label="部門" value={deptCode} onChange={setDeptCode} empty="全社"
            options={(lookups?.departments ?? [])
              .filter((d) => d.deptCode !== '*')
              .map((d) => ({ value: d.deptCode, label: d.deptName }))}
          />
        )}
        <button
          type="button" className="btn"
          disabled={tab === 'ledger' ? moves.length === 0 : (sub.data ?? []).length === 0}
          onClick={() => (tab === 'ledger'
            ? downloadCsv(`元帳_${accountCode}`, rows, [
              { header: '日付', key: 'journalDate' },
              { header: '仕訳番号', key: 'journalNo' },
              { header: '摘要', key: 'description' },
              { header: '相手科目', key: 'counterAccount' },
              { header: '借方', key: 'debitAmount' },
              { header: '貸方', key: 'creditAmount' },
              { header: '残高', key: 'displayBalance' },
            ])
            : downloadCsv('補助簿', sub.data ?? [], [
              { header: '科目コード', key: 'accountCode' },
              { header: '勘定科目', key: 'accountName' },
              { header: 'コード', key: 'keyCode' },
              { header: '名称', key: 'keyName' },
              { header: '借方', key: 'debitAmount' },
              { header: '貸方', key: 'creditAmount' },
              { header: '残高', key: 'balance' },
            ]))}
        >
          CSV
        </button>
        {tab === 'ledger' && (
          <ReportOutputButtons
            reportKey="rep.ledger"
            title="総勘定元帳"
            subtitle={`${accountCode}　${f.fiscalYear} 年度　${f.fromPeriod} 〜 ${f.toPeriod} 期`}
            rows={rows}
            fields={{
              Date: 'journalDate',
              JournalNo: 'journalNo',
              CounterAccount: 'counterAccount',
              Dept: 'deptName',
              Partner: 'partnerName',
              Description: 'description',
              Debit: 'debitAmount',
              Credit: 'creditAmount',
              Balance: 'displayBalance',
            }}
          />
        )}
      </Toolbar>

      <ErrorText>{ledger.error || sub.error}</ErrorText>

      {tab === 'ledger' ? (
        !accountCode ? (
          <Card><div style={{ color: 'var(--sub)' }}>勘定科目を選んでください。</div></Card>
        ) : ledger.loading ? <Loading /> : (
          <Card title={account ? `${account.accountCode} ${account.accountName}` : '元帳'}>
            <div className="gridwrap" style={{ maxHeight: '64vh' }}>
              <table className="grid">
                <thead>
                  <tr>
                    <th style={{ width: 95 }}>日付</th>
                    <th style={{ width: 130 }}>仕訳番号</th>
                    <th>摘要</th>
                    <th style={{ width: 150 }}>相手科目</th>
                    <th style={{ width: 80 }}>部門</th>
                    <th className="num" style={{ width: 115 }}>借方</th>
                    <th className="num" style={{ width: 115 }}>貸方</th>
                    <th className="num" style={{ width: 125 }}>残高</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className={r.isOpening ? 'subtotal' : ''}>
                      <td>{date(r.journalDate)}</td>
                      <td>{r.journalNo}</td>
                      <td>{r.description}</td>
                      <td>{r.counterAccount}</td>
                      <td>{r.deptName ?? ''}</td>
                      <td className="num">{r.debitAmount === 0 ? '' : money(r.debitAmount)}</td>
                      <td className="num">{r.creditAmount === 0 ? '' : money(r.creditAmount)}</td>
                      <td className={`num ${r.displayBalance < 0 ? 'minus' : ''}`}>
                        {money(r.displayBalance)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={5}>期間計</td>
                    <td className="num">{money(moves.reduce((s, r) => s + r.debitAmount, 0))}</td>
                    <td className="num">{money(moves.reduce((s, r) => s + r.creditAmount, 0))}</td>
                    <td className="num">{money(rows.length > 0 ? rows[rows.length - 1].displayBalance : 0)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </Card>
        )
      ) : sub.loading ? <Loading /> : (
        <DataGrid
          rows={sub.data ?? []}
          rowKey={(r) => `${r.accountCode}-${r.keyCode}`}
          maxHeight="64vh"
          empty="集計対象の仕訳がありません。"
          columns={[
            { key: 'accountCode', header: 'コード', width: 70 },
            { key: 'accountName', header: '勘定科目', width: 170 },
            { key: 'keyCode', header: tab === 'partner' ? '取引先コード' : '部門コード', width: 110 },
            { key: 'keyName', header: tab === 'partner' ? '取引先' : '部門', width: 180 },
            { key: 'debitAmount', header: '借方', width: 120, align: 'num', format: 'money' },
            { key: 'creditAmount', header: '貸方', width: 120, align: 'num', format: 'money' },
            { key: 'balance', header: '残高', width: 130, align: 'num', format: 'money' },
            { key: 'count', header: '件数', width: 70, align: 'num' },
          ]}
        />
      )}
    </>
  );
}
