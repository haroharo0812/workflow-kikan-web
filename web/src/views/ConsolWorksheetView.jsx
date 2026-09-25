/**
 * 連結精算表。
 *
 * 個別合算 → 消去 → 連結 の並びで、連結科目ごとに 1 行にまとめる。
 * そのまま連結貸借対照表・連結損益計算書としても見られる。
 */

import { useState } from 'react';
import { api } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { money, percent } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, CheckBox, ErrorText, Loading, NoteBox, PageHead, Select,
  Stat, StatRow, StatusBadge, Tabs, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function ConsolWorksheetView() {
  const [consolId, setConsolId] = useState('');
  const [tab, setTab] = useState('worksheet');

  const { data: list } = useAsync(() => api.get('/api/group/consolidations'), []);

  const data = useAsync(
    () => (consolId
      ? api.get(`/api/group/consolidations/${consolId}/worksheet`)
      : Promise.resolve(null)),
    [consolId]);

  const c = data.data?.consolidation;
  const rows = data.data?.rows ?? [];
  const summary = data.data?.summary;

  return (
    <>
      <PageHead
        title="連結精算表"
        description="個別合算・消去・連結を並べて、連結の数字がどう出来ているかを見ます。"
      />

      <Toolbar note="消去仕訳まで入れ終わった連結を選んでください。">
        <Select
          label="連結" value={consolId} onChange={setConsolId} empty="選んでください"
          style={{ minWidth: 340 }}
          options={(list ?? []).map((x) => ({
            value: String(x.consolidationId),
            label: `${x.consolNo} ${x.title} (${x.statusName})`,
          }))}
        />
        {c && <StatusBadge status={c.status} label={c.statusName} />}
      </Toolbar>

      <ErrorText>{data.error}</ErrorText>

      {!consolId ? (
        <Card><div style={{ color: 'var(--sub)' }}>連結を選んでください。</div></Card>
      ) : data.loading ? <Loading /> : !c ? null : (
        <>
          {c.status === 'DRAFT' && (
            <WarnBox title="まだ取り込んでいません">
              連結決算の画面で、各社の残高を取り込んでください。
            </WarnBox>
          )}

          {summary && (
            <StatRow>
              <Stat label="売上高" value={summary.sales} />
              <Stat label="売上総利益" value={summary.grossProfit} />
              <Stat label="営業利益" value={summary.operatingProfit} />
              <Stat label="経常利益" value={summary.ordinaryProfit} />
              <Stat label="当期純利益" value={summary.netProfit} />
              <Stat label="親会社株主に帰属" value={summary.parentNetProfit} />
            </StatRow>
          )}

          <Tabs
            active={tab} onChange={setTab}
            tabs={[
              { key: 'worksheet', label: '精算表' },
              { key: 'bs', label: '連結貸借対照表' },
              { key: 'pl', label: '連結損益計算書' },
            ]}
          />

          {tab === 'worksheet' && <WorksheetTab consolidation={c} rows={rows} summary={summary} />}
          {tab === 'bs' && <StatementTab consolidationId={c.consolidationId} type="BS" />}
          {tab === 'pl' && <StatementTab consolidationId={c.consolidationId} type="PL" />}
        </>
      )}
    </>
  );
}

/*============================================================
 * 精算表
 *==========================================================*/

function WorksheetTab({ consolidation: c, rows, summary }) {
  const [statement, setStatement] = useState('');
  const [hideZero, setHideZero] = useState(true);

  const companies = c.companies;

  const shown = rows
    .filter((r) => !statement || r.statementType === statement)
    .filter((r) => !hideZero || r.consolidated !== 0 || r.elimDebit !== 0 || r.elimCredit !== 0);

  return (
    <Card title="連結精算表">
      <NoteBox title="金額の向き">
        各欄はその科目の正常残高側を正としています。消去欄は借方・貸方をそのまま出し、
        連結欄は「個別合算 + 消去の純額」です。
      </NoteBox>

      <Toolbar>
        <Select
          label="区分" value={statement} onChange={setStatement} empty="すべて"
          options={[{ value: 'BS', label: '貸借対照表' }, { value: 'PL', label: '損益計算書' }]}
        />
        <CheckBox label="金額が 0 の行を隠す" checked={hideZero} onChange={setHideZero} />
        <button
          type="button" className="btn" disabled={shown.length === 0}
          onClick={() => downloadCsv(`連結精算表_${c.consolNo}`, shown.map((r) => ({
            ...r,
            ...Object.fromEntries(companies.map((x) => [x.companyCode, r.byCompany[x.companyCode] ?? 0])),
          })), [
            { header: '区分', key: 'statementType' },
            { header: 'コード', key: 'consolAccountCode' },
            { header: '連結科目', key: 'consolAccountName' },
            ...companies.map((x) => ({ header: x.companyName, key: x.companyCode })),
            { header: '個別合算', key: 'simple' },
            { header: '消去 借方', key: 'elimDebit' },
            { header: '消去 貸方', key: 'elimCredit' },
            { header: '連結', key: 'consolidated' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <div style={{ overflowX: 'auto', maxHeight: '56vh', overflowY: 'auto' }}>
        <table className="grid">
          <thead>
            <tr>
              <th style={{ width: 45 }}>区分</th>
              <th style={{ width: 75 }}>コード</th>
              <th style={{ minWidth: 190 }}>連結科目</th>
              {companies.map((x) => (
                <th key={x.companyCode} style={{ width: 125, textAlign: 'right' }}>
                  {x.companyName.length > 8 ? `${x.companyName.slice(0, 8)}…` : x.companyName}
                </th>
              ))}
              <th style={{ width: 130, textAlign: 'right' }}>個別合算</th>
              <th style={{ width: 120, textAlign: 'right' }}>消去 借方</th>
              <th style={{ width: 120, textAlign: 'right' }}>消去 貸方</th>
              <th style={{ width: 135, textAlign: 'right' }}>連結</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <td colSpan={7 + companies.length} style={{ color: 'var(--sub)' }}>
                  表示できる行がありません。
                </td>
              </tr>
            )}
            {shown.map((r) => (
              <tr key={r.consolAccountCode}>
                <td>{r.statementType}</td>
                <td>{r.consolAccountCode}</td>
                <td>
                  {r.consolAccountName}
                  {r.isContraAccount && <span style={{ color: 'var(--sub)' }}>（控除）</span>}
                </td>
                {companies.map((x) => (
                  <td key={x.companyCode} style={num}>
                    {money(r.byCompany[x.companyCode] ?? 0)}
                  </td>
                ))}
                <td style={num}><b>{money(r.simple)}</b></td>
                <td style={num}>{r.elimDebit === 0 ? '' : money(r.elimDebit)}</td>
                <td style={num}>{r.elimCredit === 0 ? '' : money(r.elimCredit)}</td>
                <td style={num}><b>{money(r.consolidated)}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {summary && (
        <div className="kv" style={{ marginTop: 12 }}>
          <dt>売上高</dt><dd className="num">{money(summary.sales)}</dd>
          <dt>売上原価</dt><dd className="num">{money(summary.costOfSales)}</dd>
          <dt>売上総利益 (率)</dt>
          <dd className="num">{money(summary.grossProfit)}（{percent(summary.grossMarginRate)}）</dd>
          <dt>販売費及び一般管理費</dt><dd className="num">{money(summary.sga)}</dd>
          <dt>営業利益 (率)</dt>
          <dd className="num">{money(summary.operatingProfit)}（{percent(summary.operatingMarginRate)}）</dd>
          <dt>経常利益</dt><dd className="num">{money(summary.ordinaryProfit)}</dd>
          <dt>税引前当期純利益</dt><dd className="num">{money(summary.pretaxProfit)}</dd>
          <dt>法人税等</dt><dd className="num">{money(summary.incomeTax)}</dd>
          <dt>当期純利益</dt><dd className="num">{money(summary.netProfit)}</dd>
          <dt>非支配株主に帰属する当期純利益</dt><dd className="num">{money(summary.minorityProfit)}</dd>
          <dt><b>親会社株主に帰属する当期純利益</b></dt>
          <dd className="num"><b>{money(summary.parentNetProfit)}</b></dd>
        </div>
      )}
    </Card>
  );
}

/*============================================================
 * 連結財務諸表
 *==========================================================*/

function StatementTab({ consolidationId, type }) {
  const data = useAsync(
    () => api.get(`/api/group/consolidations/${consolidationId}/statement?statementType=${type}`),
    [consolidationId, type]);

  const rows = data.data ?? [];

  return (
    <Card title={type === 'BS' ? '連結貸借対照表' : '連結損益計算書'}>
      <Toolbar>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv(type === 'BS' ? '連結貸借対照表' : '連結損益計算書', rows, [
            { header: '区分', key: 'sectionName' },
            { header: 'コード', key: 'consolAccountCode' },
            { header: '科目', key: 'consolAccountName' },
            { header: '金額', key: 'amount' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{data.error}</ErrorText>

      {data.loading ? <Loading /> : (
        <div style={{ maxHeight: '58vh', overflowY: 'auto' }}>
          <table className="grid">
            <thead>
              <tr>
                <th style={{ minWidth: 320 }}>科目</th>
                <th style={{ width: 170, textAlign: 'right' }}>金額</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={2} style={{ color: 'var(--sub)' }}>データがありません。</td></tr>
              )}
              {rows.map((r, i) => (
                <tr key={i} className={r.isSubtotal ? 'subtotal' : ''}>
                  <td className={r.indent === 1 ? 'ind1' : ''}>
                    {r.isSubtotal ? <b>{r.consolAccountName}</b> : r.consolAccountName}
                  </td>
                  <td style={num}>
                    {r.isSubtotal && r.amount === 0 && !r.consolAccountName.includes('合計')
                      ? '' : (r.isSubtotal ? <b>{money(r.amount)}</b> : money(r.amount))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

const num = { textAlign: 'right', fontFamily: 'var(--mono)' };
