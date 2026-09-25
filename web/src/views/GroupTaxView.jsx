/**
 * 連結税務 (グループ通算の試算)。
 *
 * 黒字会社の所得と赤字会社の欠損を通算し、グループ全体の課税所得を求める。
 * 欠損は黒字会社へ所得の比で配分する。
 *
 * 実際のグループ通算には、通算前の欠損金の切捨てや投資簿価修正など
 * 多くの決まりがあるため、ここで出すのは「通算するとどれだけ変わるか」を
 * 掴むための試算である。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { money, percent } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, DataGrid, ErrorText, Loading, NoteBox, NumberInput, PageHead,
  Stat, StatRow, Toolbar, WarnBox,
} from '../components/ui.jsx';
import { PeriodPicker, usePeriodFilter } from '../components/PeriodPicker.jsx';

export default function GroupTaxView() {
  const period = usePeriodFilter({ defaultFrom: 1, defaultTo: 13 });
  const [taxRate, setTaxRate] = useState(23.2);

  const data = useAsync(
    () => (period.ready
      ? api.get('/api/group/tax' + qs({ fiscalYear: period.fiscalYear, taxRate }))
      : Promise.resolve(null)),
    [period.fiscalYear, taxRate]);

  const d = data.data;
  const rows = d?.rows ?? [];
  const failed = rows.filter((r) => r.errorMessage);

  return (
    <>
      <PageHead
        title="連結税務"
        description="グループ通算を前提に、所得と法人税額を試算します。"
      />

      <NoteBox title="この試算の範囲">
        各社の税引前当期純利益に、税務申告で入力した加算・減算を足したものを所得とみなし、
        赤字会社の欠損を黒字会社へ所得の比で配分します。
        通算前の欠損金の切捨てや投資簿価修正は含みません。提出前には税理士の確認を受けてください。
      </NoteBox>

      <Toolbar>
        <PeriodPicker filter={period} single />
        <NumberInput
          label="法人税率 (%)" value={taxRate} step="0.1"
          onChange={(v) => setTaxRate(Number(v) || 23.2)}
        />
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('連結税務', rows, [
            { header: '会社コード', key: 'companyCode' },
            { header: '会社名', key: 'companyName' },
            { header: '税引前当期純利益', key: 'pretaxProfit' },
            { header: '所得金額', key: 'taxableIncome' },
            { header: '通算した欠損', key: 'allocatedLoss' },
            { header: '通算後の課税所得', key: 'adjustedIncome' },
            { header: '法人税額', key: 'corporateTax' },
            { header: '繰越欠損金', key: 'carriedLoss' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{data.error}</ErrorText>

      {!period.ready || data.loading ? <Loading /> : !d ? null : (
        <>
          {failed.length > 0 && (
            <WarnBox title={`読めない会社が ${failed.length} 社あります`}>
              {failed.map((r) => `${r.companyName} : ${r.errorMessage}`).join(' / ')}
            </WarnBox>
          )}

          <StatRow>
            <Stat label="黒字会社の所得" value={d.totalProfitIncome} />
            <Stat label="赤字会社の欠損" value={d.totalLossIncome} />
            <Stat label="通算後の課税所得" value={d.totalAdjustedIncome} />
            <Stat label="通算した場合の税額" value={d.totalTax} />
            <Stat label="通算しない場合" value={d.taxWithoutGrouping} />
            <Stat label="通算による差額" value={d.taxSaving} />
          </StatRow>

          {d.taxSaving > 0 && (
            <NoteBox title="通算による効果">
              黒字会社の所得 {money(d.totalProfitIncome)} 円に対して、
              赤字会社の欠損 {money(d.totalLossIncome)} 円のうち
              {money(Math.min(d.totalProfitIncome, d.totalLossIncome))} 円を通算できます。
              税額は {money(d.taxWithoutGrouping)} 円から {money(d.totalTax)} 円になり、
              差額は {money(d.taxSaving)} 円です (税率 {percent(d.taxRate)})。
            </NoteBox>
          )}

          <Card title="会社ごとの所得と税額">
            <DataGrid
              rows={rows}
              rowKey={(r) => r.companyCode}
              maxHeight="52vh"
              empty="対象の会社がありません。"
              columns={[
                { key: 'companyCode', header: 'コード', width: 80 },
                { key: 'companyName', header: '会社名', width: 220 },
                {
                  key: 'pretaxProfit', header: '税引前当期純利益', width: 150, align: 'num',
                  render: (r) => (
                    <span className={r.pretaxProfit < 0 ? 'minus' : ''}>{money(r.pretaxProfit)}</span>
                  ),
                },
                {
                  key: 'taxableIncome', header: '所得金額', width: 140, align: 'num',
                  render: (r) => (
                    <span className={r.isLoss ? 'minus' : ''}>{money(r.taxableIncome)}</span>
                  ),
                },
                {
                  key: 'allocatedLoss', header: '通算した欠損', width: 140, align: 'num',
                  render: (r) => (r.allocatedLoss === 0 ? '—' : money(r.allocatedLoss)),
                },
                { key: 'adjustedIncome', header: '通算後の課税所得', width: 150, align: 'num', format: 'money' },
                { key: 'corporateTax', header: '法人税額', width: 140, align: 'num', format: 'money' },
                {
                  key: 'carriedLoss', header: '繰り越す欠損金', width: 145, align: 'num',
                  render: (r) => (r.carriedLoss === 0 ? '—' : money(r.carriedLoss)),
                },
                { key: 'errorMessage', header: 'エラー' },
              ]}
            />
          </Card>

          <Card title="通算のしくみ">
            <table className="grid">
              <tbody>
                <tr>
                  <td>黒字会社の所得の合計</td>
                  <td style={numStyle}>{money(d.totalProfitIncome)}</td>
                </tr>
                <tr>
                  <td className="ind1">赤字会社の欠損の合計</td>
                  <td style={numStyle}>{money(d.totalLossIncome)}</td>
                </tr>
                <tr className="subtotal">
                  <td>通算できる欠損 (小さいほう)</td>
                  <td style={numStyle}>
                    {money(Math.min(d.totalProfitIncome, d.totalLossIncome))}
                  </td>
                </tr>
                <tr className="subtotal">
                  <td>通算後の課税所得</td>
                  <td style={numStyle}>{money(d.totalAdjustedIncome)}</td>
                </tr>
                <tr>
                  <td className="ind1">法人税率</td>
                  <td style={numStyle}>{percent(d.taxRate)}</td>
                </tr>
                <tr className="total">
                  <td>通算した場合の法人税額</td>
                  <td style={numStyle}>{money(d.totalTax)}</td>
                </tr>
                <tr>
                  <td>通算しなかった場合の法人税額</td>
                  <td style={numStyle}>{money(d.taxWithoutGrouping)}</td>
                </tr>
                <tr className="total">
                  <td>差額</td>
                  <td style={numStyle}>{money(d.taxSaving)}</td>
                </tr>
              </tbody>
            </table>
          </Card>
        </>
      )}
    </>
  );
}

const numStyle = { textAlign: 'right', fontFamily: 'var(--mono)', width: 180 };
