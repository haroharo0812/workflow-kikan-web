/**
 * 合計残高試算表。
 *
 * 期首残高 + 期間中の借方・貸方 → 残高。借方合計と貸方合計が一致するかを一番上に出す。
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, qs } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { money } from '../lib/format.js';
import { DrillDown } from '../components/DrillDown.jsx';
import { downloadCsv } from '../lib/csv.js';
import { ReportOutputButtons } from '../components/ReportOutput.jsx';
import {
  CheckBox, ErrorText, Loading, OkBox, PageHead, Select, Toolbar, WarnBox,
} from '../components/ui.jsx';
import { PeriodPicker, usePeriodFilter } from '../components/PeriodPicker.jsx';

export default function TrialBalanceView() {
  const navigate = useNavigate();
  const f = usePeriodFilter();
  const [deptCode, setDeptCode] = useState('');
  const [includeTransfer, setIncludeTransfer] = useState(false);
  const [hideEmpty, setHideEmpty] = useState(true);
  /* 押された金額のマス。押すと、その数字を作っている明細を出す */
  const [drill, setDrill] = useState(null);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const tb = useAsync(
    () => (f.ready
      ? api.get(`/api/reports/trial-balance${qs({
        fiscalYear: f.fiscalYear, fromPeriod: f.fromPeriod, toPeriod: f.toPeriod,
        deptCode, includeTransfer,
      })}`)
      : Promise.resolve(null)),
    [f.fiscalYear, f.fromPeriod, f.toPeriod, deptCode, includeTransfer, f.ready]);

  const all = tb.data?.rows ?? [];
  const rows = hideEmpty ? all.filter((r) => r.hasActivity || r.rawBalance !== 0) : all;

  const sum = (key) => rows.reduce((s, r) => s + r[key], 0);
  const totalDebit = sum('totalDebit');
  const totalCredit = sum('totalCredit');
  const balanced = Math.round(totalDebit) === Math.round(totalCredit);

  return (
    <>
      <PageHead
        title="合計残高試算表"
        description="転記済みの仕訳を集計します。未転記の仕訳は含みません。"
      />

      <Toolbar>
        <PeriodPicker filter={f} />
        <Select
          label="部門" value={deptCode} onChange={setDeptCode} empty="全社"
          options={(lookups?.departments ?? [])
            .filter((d) => d.deptCode !== '*')
            .map((d) => ({ value: d.deptCode, label: d.deptName }))}
        />
        <CheckBox label="残高0の科目も出す" checked={!hideEmpty} onChange={(v) => setHideEmpty(!v)} />
        <CheckBox label="損益振替を含める" checked={includeTransfer} onChange={setIncludeTransfer} />
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('試算表', rows, [
            { header: 'コード', key: 'accountCode' },
            { header: '勘定科目', key: 'accountName' },
            { header: '期首残高', key: 'openingBalance' },
            { header: '借方', key: 'periodDebit' },
            { header: '貸方', key: 'periodCredit' },
            { header: '借方残', key: 'debitBalance' },
            { header: '貸方残', key: 'creditBalance' },
          ])}
        >
          CSV
        </button>
        <ReportOutputButtons
          reportKey="rep.trial"
          title="合計残高試算表"
          subtitle={`${f.fiscalYear} 年度　${f.fromPeriod} 〜 ${f.toPeriod} 期　`
            + (deptCode
              ? (lookups?.departments ?? []).find((d) => d.deptCode === deptCode)?.deptName ?? deptCode
              : '全社')}
          rows={rows}
          fields={{
            AccountCode: 'accountCode',
            AccountName: 'accountName',
            OpeningDebit: 'openingDebit',
            OpeningCredit: 'openingCredit',
            PeriodDebit: 'periodDebit',
            PeriodCredit: 'periodCredit',
            TotalDebit: 'totalDebit',
            TotalCredit: 'totalCredit',
            BalanceDebit: 'debitBalance',
            BalanceCredit: 'creditBalance',
          }}
        />
      </Toolbar>

      {balanced ? (
        <OkBox title="貸借は一致しています">
          借方合計・貸方合計とも {money(totalDebit)} 円です。
        </OkBox>
      ) : (
        <WarnBox title="貸借が一致していません">
          借方合計 {money(totalDebit)} 円 ／ 貸方合計 {money(totalCredit)} 円
          （差額 {money(totalDebit - totalCredit)} 円）。仕訳の登録内容を確認してください。
        </WarnBox>
      )}

      <ErrorText>{tb.error}</ErrorText>

      {tb.loading ? <Loading /> : (
        <div className="gridwrap" style={{ maxHeight: '68vh' }}>
          <table className="grid">
            <thead>
              <tr>
                <th style={{ width: 70 }}>コード</th>
                <th style={{ width: 190 }}>勘定科目</th>
                <th className="num" style={{ width: 120 }}>期首残高</th>
                <th className="num" style={{ width: 120 }}>借方</th>
                <th className="num" style={{ width: 120 }}>貸方</th>
                <th className="num" style={{ width: 120 }}>借方残</th>
                <th className="num" style={{ width: 120 }}>貸方残</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td className="empty" colSpan={7}>集計対象の仕訳がありません。</td></tr>
              ) : rows.map((r) => (
                <tr
                  key={r.accountCode} className="selectable"
                  title="ダブルクリックで元帳を開きます"
                  onDoubleClick={() => navigate(
                    `/report/ledger?accountCode=${r.accountCode}&fiscalYear=${f.fiscalYear}`)}
                >
                  <td>{r.accountCode}</td>
                  <td>{r.accountName}</td>
                  <td className="num">{r.openingBalance === 0 ? '' : money(r.openingBalance)}</td>
                  <td
                    className={`num${r.periodDebit === 0 ? '' : ' drillcell'}`}
                    title={r.periodDebit === 0 ? undefined : 'クリックで明細を見る'}
                    onClick={(e) => {
                      if (r.periodDebit === 0) return;
                      e.stopPropagation();
                      setDrill({ row: r, expected: r.periodDebit, drCr: 'D' });
                    }}
                  >
                    {r.periodDebit === 0 ? '' : money(r.periodDebit)}
                  </td>
                  <td
                    className={`num${r.periodCredit === 0 ? '' : ' drillcell'}`}
                    title={r.periodCredit === 0 ? undefined : 'クリックで明細を見る'}
                    onClick={(e) => {
                      if (r.periodCredit === 0) return;
                      e.stopPropagation();
                      setDrill({ row: r, expected: -r.periodCredit, drCr: 'C' });
                    }}
                  >
                    {r.periodCredit === 0 ? '' : money(r.periodCredit)}
                  </td>
                  <td className="num">{r.debitBalance === 0 ? '' : money(r.debitBalance)}</td>
                  <td className="num">{r.creditBalance === 0 ? '' : money(r.creditBalance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}>合計</td>
                <td className="num">{money(sum('openingBalance'))}</td>
                <td className="num">{money(sum('periodDebit'))}</td>
                <td className="num">{money(sum('periodCredit'))}</td>
                <td className="num">{money(sum('debitBalance'))}</td>
                <td className="num">{money(sum('creditBalance'))}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* C# 版・Java 版と同じく不具合を修正: 試算表と同じ条件で明細を出す。
          転記済みだけ・「決算振替を含む」と同じ・押したマスの側 (借方 / 貸方) だけ */}
      {drill && (
        <DrillDown
          title={`${drill.row.accountCode} ${drill.row.accountName}`}
          fiscalYear={f.fiscalYear}
          fromPeriod={f.fromPeriod}
          toPeriod={f.toPeriod}
          accountCode={drill.row.accountCode}
          deptCode={deptCode || undefined}
          expected={drill.expected}
          status="POSTED"
          includeTransfer={includeTransfer}
          drCr={drill.drCr}
          onClose={() => setDrill(null)}
        />
      )}
    </>
  );
}
