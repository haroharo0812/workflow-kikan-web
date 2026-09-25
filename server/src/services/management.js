/**
 * 管理会計。C# 版の ManagementAccountingService に対応する。
 *
 * 財務会計 (試算表・財務諸表) が「制度に沿って外へ出す数字」なのに対し、
 * こちらは「社内で判断するための数字」を出す。
 *
 *   ・予実対比      : 予算と実績を並べ、差異と達成率を見る
 *   ・限界利益      : 費用を変動費と固定費に分け、売上に対する伸びしろを見る
 *   ・損益分岐点    : 固定費を賄うのに必要な売上高を求める
 *   ・月次の推移    : グラフに載せる 12 か月分の数字
 *
 * 実績は転記済みの仕訳だけを集計する。
 * 決算振替 (TRANSFER) と繰越 (CARRY) は、期中の損益を二重に数えないため除く。
 */

import { int, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';

/** 勘定科目区分から見た表示上の符号 (収益は貸方プラス、費用は借方プラス)。 */
function signed(accountType, debitMinusCredit) {
  return accountType === Codes.TypeAsset || accountType === Codes.TypeExpense
    ? debitMinusCredit : -debitMinusCredit;
}

/** 期中の損益を集める共通の条件。 */
const ACTUAL_WHERE = `
WHERE v.Status = @Posted
  AND v.FiscalYear = @Year
  AND v.JournalType NOT IN (@Transfer, @Carry)
  AND v.StatementType = N'PL'
  AND (v.PlCategory IS NULL OR v.PlCategory <> N'SUMM')
  AND (@FromP IS NULL OR v.PeriodNo >= @FromP)
  AND (@ToP IS NULL OR v.PeriodNo <= @ToP)
  AND (@Dept IS NULL OR v.DeptCode = @Dept)`;

function actualParams(f) {
  return {
    Posted: Codes.JnlPosted, Year: int(f.fiscalYear),
    Transfer: Codes.JnlTransfer, Carry: Codes.JnlCarry,
    FromP: f.fromPeriod ?? null, ToP: f.toPeriod ?? null, Dept: f.deptCode || null,
  };
}

/** 期間に当たる予算の月列を足し合わせる SQL 式を作る。 */
function monthColumns(fromPeriod, toPeriod) {
  let from = clamp(fromPeriod ?? 1);
  let to = clamp(toPeriod ?? 12);
  if (to < from) [from, to] = [to, from];

  const parts = [];
  for (let i = from; i <= to; i++) parts.push(`l.M${String(i).padStart(2, '0')}`);
  return parts.join(' + ');
}

function clamp(n) {
  return Math.min(12, Math.max(1, Number(n) || 1));
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

/** 予実対比の 1 行に、差異と達成率を入れる。 */
function fillVariance(r) {
  const difference = r.actualAmount - r.budgetAmount;
  const isFavorable = r.isRevenue ? difference >= 0 : difference <= 0;

  return {
    ...r,
    difference,
    achievementRate: r.budgetAmount === 0 ? 0 : round1(r.actualAmount / r.budgetAmount * 100),
    isFavorable,
    // 予算があり、望ましくない方向に 10% 以上ずれている行は注意して見る
    needsAttention: r.budgetAmount !== 0 && !isFavorable
      && Math.abs(difference) > Math.abs(r.budgetAmount) * 0.1,
  };
}

/** 限界利益・損益分岐点を計算する。 */
function fillProfit(p) {
  const marginalProfit = p.revenue - p.variableCost;
  const operatingProfit = marginalProfit - p.fixedCost - p.unclassifiedCost;

  const breakEvenSales = p.revenue > 0 && marginalProfit > 0
    ? Math.round((p.fixedCost + p.unclassifiedCost) / (marginalProfit / p.revenue))
    : null;

  return {
    ...p,
    marginalProfit,
    marginalRate: p.revenue === 0 ? 0 : round1(marginalProfit / p.revenue * 100),
    operatingProfit,
    operatingRate: p.revenue === 0 ? 0 : round1(operatingProfit / p.revenue * 100),
    breakEvenSales,
    safetyMarginRate: breakEvenSales === null || p.revenue <= 0
      ? null : round1((p.revenue - breakEvenSales) / p.revenue * 100),
    isProfitable: operatingProfit > 0,
  };
}

export class ManagementService {
  constructor(db, master) {
    this.db = db;
    this.master = master;
  }

  /*============================================================
   * 予実対比
   *==========================================================*/

  /**
   * 予算と実績を突き合わせる。
   *
   * 予算は月ごとの列を持つので、指定された期間の列だけを足す。
   * 予算にしかない科目・実績にしかない科目のどちらも落とさないよう、
   * 科目コードで突き合わせてから片側が無い分を 0 として扱う。
   */
  async getVariance(f = {}) {
    const months = monthColumns(f.fromPeriod, f.toPeriod);

    const budgetRows = await this.db.query(`
SELECT b.DeptCode, d.DeptName, l.AccountCode, a.AccountName, a.AccountType, a.CostBehavior,
       ${months} AS Amount
FROM dbo.t_budget_line l
INNER JOIN dbo.t_budget b ON b.BudgetId = l.BudgetId
INNER JOIN dbo.m_department d ON d.DeptCode = b.DeptCode
INNER JOIN dbo.m_account a ON a.AccountCode = l.AccountCode
WHERE b.FiscalYear = @Year
  AND (@Dept IS NULL OR b.DeptCode = @Dept);`,
      { Year: int(f.fiscalYear), Dept: f.deptCode || null });

    const budget = budgetRows.map((r) => base(r, num(r.Amount), 0));

    const actualRows = await this.db.query(`
SELECT v.DeptCode, d.DeptName, v.AccountCode, v.AccountName, v.AccountType, v.CostBehavior,
       SUM(v.DebitAmount) - SUM(v.CreditAmount) AS Raw
FROM dbo.v_journal_line_ext v
INNER JOIN dbo.m_department d ON d.DeptCode = v.DeptCode
${ACTUAL_WHERE}
GROUP BY v.DeptCode, d.DeptName, v.AccountCode, v.AccountName, v.AccountType, v.CostBehavior;`,
      actualParams(f));

    const actual = actualRows.map((r) =>
      base(r, 0, signed(int(r.AccountType), num(r.Raw))));

    const merged = f.groupByDept ? mergeByDept(budget, actual) : mergeByAccount(budget, actual);
    return merged.map(fillVariance);
  }

  /*============================================================
   * 限界利益・損益分岐点
   *==========================================================*/

  /**
   * 部門ごとの採算。売上高・変動費・固定費を集計し、
   * 限界利益と損益分岐点売上高を求める。
   */
  async getProfitByDept(fiscalYear, fromPeriod = null, toPeriod = null) {
    const rows = await this.db.query(`
SELECT v.DeptCode, d.DeptName, v.AccountType, v.CostBehavior,
       SUM(v.DebitAmount) - SUM(v.CreditAmount) AS Raw
FROM dbo.v_journal_line_ext v
INNER JOIN dbo.m_department d ON d.DeptCode = v.DeptCode
${ACTUAL_WHERE}
GROUP BY v.DeptCode, d.DeptName, v.AccountType, v.CostBehavior
ORDER BY v.DeptCode;`, actualParams({ fiscalYear, fromPeriod, toPeriod }));

    const map = new Map();

    for (const r of rows) {
      const deptCode = text(r.DeptCode);
      const type = int(r.AccountType);
      const behavior = str(r.CostBehavior);
      const amount = signed(type, num(r.Raw));

      if (!map.has(deptCode)) {
        map.set(deptCode, {
          deptCode, deptName: text(r.DeptName),
          revenue: 0, variableCost: 0, fixedCost: 0, unclassifiedCost: 0,
        });
      }

      const p = map.get(deptCode);
      if (type === Codes.TypeRevenue) p.revenue += amount;
      else if (behavior === Codes.CostVariable) p.variableCost += amount;
      else if (behavior === Codes.CostFixed) p.fixedCost += amount;
      else p.unclassifiedCost += amount;
    }

    return [...map.values()]
      .sort((a, b) => a.deptCode.localeCompare(b.deptCode))
      .map(fillProfit);
  }

  /** 全社の採算 (部門別を合算したもの)。 */
  async getProfitTotal(fiscalYear, fromPeriod = null, toPeriod = null) {
    const byDept = await this.getProfitByDept(fiscalYear, fromPeriod, toPeriod);
    const sum = (f) => byDept.reduce((s, p) => s + f(p), 0);

    return fillProfit({
      deptCode: Codes.DeptCommon,
      deptName: '全社',
      revenue: sum((p) => p.revenue),
      variableCost: sum((p) => p.variableCost),
      fixedCost: sum((p) => p.fixedCost),
      unclassifiedCost: sum((p) => p.unclassifiedCost),
    });
  }

  /** 変動費・固定費に区分していない費用科目 (画面で注意を出すのに使う)。 */
  async listUnclassifiedAccounts() {
    const accounts = await this.master.listAccounts();

    return accounts.filter((a) => a.accountType === Codes.TypeExpense
      && a.costBehavior === Codes.CostNone
      && a.plCategory !== 'TAX');
  }

  /*============================================================
   * 月次の推移 (グラフの元データ)
   *==========================================================*/

  /** 年度 12 か月分の収益・費用と、その月の予算。 */
  async getMonthlyTrend(fiscalYear, deptCode = null) {
    const actual = await this.db.query(`
SELECT v.PeriodNo, v.AccountType, SUM(v.DebitAmount) - SUM(v.CreditAmount) AS Raw
FROM dbo.v_journal_line_ext v
WHERE v.Status = @Posted
  AND v.FiscalYear = @Year
  AND v.JournalType NOT IN (@Transfer, @Carry)
  AND v.StatementType = N'PL'
  AND (v.PlCategory IS NULL OR v.PlCategory <> N'SUMM')
  AND v.PeriodNo BETWEEN 1 AND 12
  AND (@Dept IS NULL OR v.DeptCode = @Dept)
GROUP BY v.PeriodNo, v.AccountType;`, {
      Posted: Codes.JnlPosted, Year: int(fiscalYear),
      Transfer: Codes.JnlTransfer, Carry: Codes.JnlCarry, Dept: deptCode || null,
    });

    const actuals = actual.map((r) => ({
      period: int(r.PeriodNo),
      type: int(r.AccountType),
      amount: signed(int(r.AccountType), num(r.Raw)),
    }));

    const budgetRows = await this.db.query(`
SELECT a.AccountType,
       SUM(l.M01) AS M01, SUM(l.M02) AS M02, SUM(l.M03) AS M03, SUM(l.M04) AS M04,
       SUM(l.M05) AS M05, SUM(l.M06) AS M06, SUM(l.M07) AS M07, SUM(l.M08) AS M08,
       SUM(l.M09) AS M09, SUM(l.M10) AS M10, SUM(l.M11) AS M11, SUM(l.M12) AS M12
FROM dbo.t_budget_line l
INNER JOIN dbo.t_budget b ON b.BudgetId = l.BudgetId
INNER JOIN dbo.m_account a ON a.AccountCode = l.AccountCode
WHERE b.FiscalYear = @Year AND (@Dept IS NULL OR b.DeptCode = @Dept)
GROUP BY a.AccountType;`, { Year: int(fiscalYear), Dept: deptCode || null });

    const budgets = budgetRows.map((r) => {
      const months = [];
      for (let i = 1; i <= 12; i++) months.push(num(r[`M${String(i).padStart(2, '0')}`]));
      return { type: int(r.AccountType), months };
    });

    const periodRows = await this.db.query(`
SELECT PeriodNo, StartDate FROM dbo.m_fiscal_period
WHERE FiscalYear = @Year AND PeriodNo BETWEEN 1 AND 12
ORDER BY PeriodNo;`, { Year: int(fiscalYear) });

    // 期首が 4 月とは限らないので、期間の開始日から「n月」を作る
    const periodNames = new Map(periodRows.map((r) => [
      int(r.PeriodNo), `${new Date(r.StartDate).getMonth() + 1}月`,
    ]));

    const list = [];
    for (let no = 1; no <= 12; no++) {
      const pick = (type) => actuals
        .filter((a) => a.period === no && a.type === type)
        .reduce((s, a) => s + a.amount, 0);

      const pickBudget = (type) => budgets
        .filter((b) => b.type === type)
        .reduce((s, b) => s + b.months[no - 1], 0);

      const revenue = pick(Codes.TypeRevenue);
      const expense = pick(Codes.TypeExpense);
      const budgetRevenue = pickBudget(Codes.TypeRevenue);
      const budgetExpense = pickBudget(Codes.TypeExpense);

      list.push({
        periodNo: no,
        periodName: periodNames.get(no) ?? `第${no}期間`,
        revenue,
        expense,
        profit: revenue - expense,
        budgetRevenue,
        budgetExpense,
        budgetProfit: budgetRevenue - budgetExpense,
        revenueRate: budgetRevenue === 0 ? 0 : round1(revenue / budgetRevenue * 100),
      });
    }

    return list;
  }

  /** 費用の内訳 (円グラフ用)。金額の大きい順に返す。 */
  async getExpenseBreakdown(fiscalYear, fromPeriod = null, toPeriod = null,
    deptCode = null, topCount = 8) {
    const rows = await this.db.query(`
SELECT v.AccountName, SUM(v.DebitAmount) - SUM(v.CreditAmount) AS Raw
FROM dbo.v_journal_line_ext v
${ACTUAL_WHERE}
  AND v.AccountType = 5
GROUP BY v.AccountName
ORDER BY SUM(v.DebitAmount) - SUM(v.CreditAmount) DESC;`,
      actualParams({ fiscalYear, fromPeriod, toPeriod, deptCode }));

    const positive = rows
      .map((r) => ({ name: text(r.AccountName), amount: num(r.Raw) }))
      .filter((x) => x.amount > 0);

    if (positive.length <= topCount) return positive;

    const top = positive.slice(0, topCount);
    top.push({
      name: 'その他',
      amount: positive.slice(topCount).reduce((s, x) => s + x.amount, 0),
    });
    return top;
  }

  /** 目標限界利益率(%)。設定から読む。 */
  async targetMarginRate() {
    const v = Number(await this.master.getConfig(Codes.CfgBiMarginRate, '35.0'));
    return Number.isFinite(v) ? v : 35.0;
  }

  /** 経営ダッシュボードの一括取得 (画面で何度も往復させない)。 */
  async getDashboard(fiscalYear, fromPeriod = null, toPeriod = null, deptCode = null) {
    const [total, byDept, trend, breakdown, unclassified, targetRate] = await Promise.all([
      this.getProfitTotal(fiscalYear, fromPeriod, toPeriod),
      this.getProfitByDept(fiscalYear, fromPeriod, toPeriod),
      this.getMonthlyTrend(fiscalYear, deptCode),
      this.getExpenseBreakdown(fiscalYear, fromPeriod, toPeriod, deptCode),
      this.listUnclassifiedAccounts(),
      this.targetMarginRate(),
    ]);

    return { total, byDept, trend, breakdown, unclassified, targetRate };
  }
}

/*============================================================
 * 突き合わせ
 *==========================================================*/

function base(r, budgetAmount, actualAmount) {
  const accountType = int(r.AccountType);
  const costBehavior = str(r.CostBehavior);

  return {
    deptCode: text(r.DeptCode),
    deptName: text(r.DeptName),
    accountCode: text(r.AccountCode),
    accountName: text(r.AccountName),
    accountType,
    costBehavior,
    costBehaviorName: Codes.CostBehaviorName(costBehavior),
    isRevenue: accountType === Codes.TypeRevenue,
    isExpense: accountType === Codes.TypeExpense,
    budgetAmount,
    actualAmount,
  };
}

/** 部門 × 科目で突き合わせる。 */
function mergeByAccount(budget, actual) {
  const map = new Map();
  const key = (r) => JSON.stringify([r.deptCode, r.accountCode]);

  for (const b of budget) map.set(key(b), b);

  for (const a of actual) {
    const hit = map.get(key(a));
    if (hit) hit.actualAmount = a.actualAmount;
    else map.set(key(a), a);
  }

  return [...map.values()]
    .filter((r) => r.budgetAmount !== 0 || r.actualAmount !== 0)
    .sort((x, y) => x.deptCode.localeCompare(y.deptCode)
      || x.accountCode.localeCompare(y.accountCode));
}

/** 部門ごとにまとめる (科目は「収益」「費用」の 2 行に集約する)。 */
function mergeByDept(budget, actual) {
  const map = new Map();

  const row = (deptCode, deptName, type) => {
    const k = JSON.stringify([deptCode, type]);
    if (!map.has(k)) {
      map.set(k, {
        deptCode,
        deptName,
        accountCode: type === Codes.TypeRevenue ? 'REVENUE' : 'EXPENSE',
        accountName: type === Codes.TypeRevenue ? '収益' : '費用',
        accountType: type,
        costBehavior: null,
        costBehaviorName: '',
        isRevenue: type === Codes.TypeRevenue,
        isExpense: type === Codes.TypeExpense,
        budgetAmount: 0,
        actualAmount: 0,
      });
    }
    return map.get(k);
  };

  for (const b of budget) row(b.deptCode, b.deptName, b.accountType).budgetAmount += b.budgetAmount;
  for (const a of actual) row(a.deptCode, a.deptName, a.accountType).actualAmount += a.actualAmount;

  return [...map.values()]
    .filter((r) => r.budgetAmount !== 0 || r.actualAmount !== 0)
    .sort((x, y) => x.deptCode.localeCompare(y.deptCode) || x.accountType - y.accountType);
}
