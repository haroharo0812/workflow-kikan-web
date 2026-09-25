/**
 * 統合 BI と連結税務。C# 版の GroupBiService に対応する。
 *
 * 会社ごとに接続を開き直して読み、アプリケーション側で合算する。
 * 連結パッケージ (消去仕訳まで入れたもの) とは別に、
 * 「グループ全体の商売がどうなっているか」を素早く見るための道具。
 */

import { dbFor, listCompanies } from '../db/companies.js';
import { int, num } from '../db/values.js';
import * as Codes from '../lib/codes.js';

/** C# の MidpointRounding.AwayFromZero に合わせる。 */
function roundAway(v) {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

/** 連結の対象になる会社。 */
async function consolidatedCompanies() {
  const all = await listCompanies();
  return all.filter((c) => c.consolidationScope !== Codes.ConsolNone);
}

export class GroupBiService {
  /*============================================================
   * 統合 BI
   *==========================================================*/

  /**
   * 会社ごとの売上・原価・販管費と、予算に対する達成率。
   * 1 社でも読めない会社があれば、その行の errorMessage に理由を入れて他は続ける。
   */
  async getPerformance(fiscalYear, periodNo = null) {
    const rows = [];

    for (const c of await consolidatedCompanies()) {
      const row = {
        companyCode: c.companyCode,
        companyName: c.companyName,
        sales: 0,
        costOfSales: 0,
        sga: 0,
        budgetSales: 0,
        errorMessage: null,
      };

      try {
        const db = dbFor(c);

        const pl = await db.first(`
SELECT
    SUM(CASE WHEN PlCategory = N'SALES' THEN CreditAmount - DebitAmount ELSE 0 END) AS Sales,
    SUM(CASE WHEN PlCategory = N'COGS'  THEN DebitAmount - CreditAmount ELSE 0 END) AS Cogs,
    SUM(CASE WHEN PlCategory = N'SGA'   THEN DebitAmount - CreditAmount ELSE 0 END) AS Sga
FROM dbo.v_journal_line_ext
WHERE FiscalYear = @Year
  AND Status = @Posted
  AND JournalType NOT IN (@Carry, @Transfer)
  AND (@Period IS NULL OR PeriodNo <= @Period);`, {
          Year: int(fiscalYear), Posted: Codes.JnlPosted,
          Carry: Codes.JnlCarry, Transfer: Codes.JnlTransfer,
          Period: periodNo ?? null,
        });

        row.sales = num(pl?.Sales);
        row.costOfSales = num(pl?.Cogs);
        row.sga = num(pl?.Sga);

        // 予算 (確定しているものだけ)
        row.budgetSales = num(await db.scalar(`
SELECT SUM(l.TotalAmount) AS N
FROM dbo.t_budget_line l
INNER JOIN dbo.t_budget b ON b.BudgetId = l.BudgetId
INNER JOIN dbo.m_account a ON a.AccountCode = l.AccountCode
WHERE b.FiscalYear = @Year AND b.Status = @Fixed AND a.PlCategory = N'SALES';`,
          { Year: int(fiscalYear), Fixed: Codes.BudgetFixed }));
      } catch (e) {
        row.errorMessage = e.message;
      }

      rows.push(fillPerformance(row));
    }

    return rows;
  }

  /** 会社ごと・月ごとの売上の推移。 */
  async getMonthlyTrend(fiscalYear) {
    const byMonth = new Map();

    for (const c of await consolidatedCompanies()) {
      try {
        const db = dbFor(c);

        const rows = await db.query(`
SELECT MONTH(JournalDate) AS M,
       SUM(CASE WHEN PlCategory = N'SALES' THEN CreditAmount - DebitAmount ELSE 0 END) AS Sales,
       SUM(CASE WHEN PlCategory = N'SALES' THEN CreditAmount - DebitAmount
                WHEN PlCategory IN (N'COGS', N'SGA') THEN -(DebitAmount - CreditAmount)
                ELSE 0 END) AS Profit
FROM dbo.v_journal_line_ext
WHERE FiscalYear = @Year AND Status = @Posted AND JournalType NOT IN (@Carry, @Transfer)
GROUP BY MONTH(JournalDate);`, {
          Year: int(fiscalYear), Posted: Codes.JnlPosted,
          Carry: Codes.JnlCarry, Transfer: Codes.JnlTransfer,
        });

        for (const r of rows) {
          const month = int(r.M);
          if (!byMonth.has(month)) {
            byMonth.set(month, {
              fiscalYear: int(fiscalYear),
              month,
              label: `${month}月`,
              salesByCompany: {},
              totalSales: 0,
              totalProfit: 0,
            });
          }

          const row = byMonth.get(month);
          row.salesByCompany[c.companyCode] = num(r.Sales);
          row.totalSales += num(r.Sales);
          row.totalProfit += num(r.Profit);
        }
      } catch {
        // 読めない会社は飛ばす。getPerformance 側で理由が分かる
      }
    }

    // 会計年度は 4 月始まりを想定して並べ替える
    return [...byMonth.values()]
      .sort((a, b) => (a.month >= 4 ? a.month - 4 : a.month + 8)
        - (b.month >= 4 ? b.month - 4 : b.month + 8));
  }

  /*============================================================
   * 連結税務 (グループ通算の試算)
   *==========================================================*/

  /**
   * グループ通算を前提にした所得と税額の試算。
   *
   * 黒字会社の所得と赤字会社の欠損を通算し、グループ全体での
   * 課税所得を求める。欠損は黒字会社へ所得の比で配分する。
   *
   * ※ 実際のグループ通算には、通算前の欠損金の切捨てや、
   *   投資簿価修正など多くの決まりがある。ここで出すのは
   *   「通算するとどれだけ変わるか」を掴むための試算である。
   */
  async calculateGroupTax(fiscalYear, taxRate = 23.2) {
    const rows = [];

    for (const c of await consolidatedCompanies()) {
      const row = {
        companyCode: c.companyCode,
        companyName: c.companyName,
        pretaxProfit: 0,
        taxableIncome: 0,
        carriedLoss: 0,
        allocatedLoss: 0,
        adjustedIncome: 0,
        corporateTax: 0,
        errorMessage: null,
      };

      try {
        const db = dbFor(c);

        // 税引前当期純利益 = 収益 − 費用 (法人税等を除く)
        const pretax = num(await db.scalar(`
SELECT
    SUM(CASE WHEN AccountType = 4 THEN CreditAmount - DebitAmount ELSE 0 END)
  - SUM(CASE WHEN AccountType = 5 AND ISNULL(PlCategory, N'') <> N'TAX'
             THEN DebitAmount - CreditAmount ELSE 0 END) AS Pretax
FROM dbo.v_journal_line_ext
WHERE FiscalYear = @Year AND Status = @Posted AND JournalType NOT IN (@Carry, @Transfer);`, {
          Year: int(fiscalYear), Posted: Codes.JnlPosted,
          Carry: Codes.JnlCarry, Transfer: Codes.JnlTransfer,
        }));

        row.pretaxProfit = pretax;

        // 税務調整 (交際費の損金不算入など) は税務申告の機能から引く
        const adjust = num(await db.scalar(`
SELECT SUM(CASE WHEN i.AdjustType = N'ADD' THEN a.Amount ELSE -a.Amount END) AS N
FROM dbo.t_tax_adjustment a
INNER JOIN dbo.m_tax_adjust_item i ON i.AdjustItemCode = a.AdjustItemCode
WHERE a.FiscalYear = @Year;`, { Year: int(fiscalYear) }));

        row.taxableIncome = pretax + adjust;
      } catch (e) {
        row.errorMessage = e.message;
      }

      rows.push(row);
    }

    /*--- 欠損を黒字会社へ配分する --------------------------------
       黒字会社の所得の比で、赤字会社の欠損を割り振る。
       欠損の合計が黒字の合計を超える場合は、黒字をすべて消す。 */
    const profitTotal = rows.filter((r) => r.taxableIncome > 0)
      .reduce((s, r) => s + r.taxableIncome, 0);
    const lossTotal = rows.filter((r) => r.taxableIncome < 0)
      .reduce((s, r) => s - r.taxableIncome, 0);

    const usableLoss = Math.min(lossTotal, profitTotal);
    const rate = Number(taxRate) || 23.2;

    for (const r of rows) {
      if (r.taxableIncome > 0 && profitTotal > 0) {
        r.allocatedLoss = roundAway(usableLoss * (r.taxableIncome / profitTotal));
        r.adjustedIncome = Math.max(0, r.taxableIncome - r.allocatedLoss);
      } else if (r.taxableIncome < 0) {
        // 赤字会社は、使われた分だけ欠損が減る (残りは繰り越す)
        r.allocatedLoss = lossTotal === 0
          ? 0 : -roundAway(usableLoss * (-r.taxableIncome / lossTotal));
        r.adjustedIncome = 0;
        r.carriedLoss = -r.taxableIncome + r.allocatedLoss;
      } else {
        r.adjustedIncome = 0;
      }

      r.corporateTax = roundAway(r.adjustedIncome * rate / 100);
      r.isLoss = r.taxableIncome < 0;
    }

    const totalTax = rows.reduce((s, r) => s + r.corporateTax, 0);
    const taxWithoutGrouping = roundAway(profitTotal * rate / 100);

    return {
      fiscalYear: int(fiscalYear),
      taxRate: rate,
      rows,
      totalProfitIncome: profitTotal,
      totalLossIncome: lossTotal,
      totalAdjustedIncome: rows.reduce((s, r) => s + r.adjustedIncome, 0),
      totalTax,
      // 通算しなかった場合の税額 (黒字会社だけで計算)
      taxWithoutGrouping,
      // 通算による差額 (節税になる額)
      taxSaving: taxWithoutGrouping - totalTax,
    };
  }

  /** 統合 BI の画面で使う数字をまとめて返す。 */
  async getDashboard(fiscalYear, periodNo = null) {
    const [performance, trend, companies] = await Promise.all([
      this.getPerformance(fiscalYear, periodNo),
      this.getMonthlyTrend(fiscalYear),
      consolidatedCompanies(),
    ]);

    const sum = (f) => performance.reduce((s, r) => s + f(r), 0);

    return {
      fiscalYear: int(fiscalYear),
      companies: companies.map((c) => ({
        companyCode: c.companyCode,
        companyName: c.companyName,
        shortName: c.shortName,
        isParent: c.isParent,
      })),
      performance,
      trend,
      total: {
        sales: sum((r) => r.sales),
        costOfSales: sum((r) => r.costOfSales),
        sga: sum((r) => r.sga),
        grossProfit: sum((r) => r.grossProfit),
        operatingProfit: sum((r) => r.operatingProfit),
        budgetSales: sum((r) => r.budgetSales),
      },
      failed: performance.filter((r) => r.errorMessage).length,
    };
  }
}

/** 会社 1 行分の粗利・営業利益・達成率を入れる。 */
function fillPerformance(row) {
  const grossProfit = row.sales - row.costOfSales;
  const operatingProfit = grossProfit - row.sga;

  return {
    ...row,
    grossProfit,
    operatingProfit,
    grossMarginRate: row.sales === 0 ? 0 : round1(grossProfit * 100 / row.sales),
    operatingMarginRate: row.sales === 0 ? 0 : round1(operatingProfit * 100 / row.sales),
    salesAchievementRate: row.budgetSales === 0 ? 0 : round1(row.sales * 100 / row.budgetSales),
    salesVariance: row.sales - row.budgetSales,
  };
}
