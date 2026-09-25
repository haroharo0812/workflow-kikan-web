/**
 * BI 画面のカード 1 枚ぶんの数字を作る。
 *
 * どの指標を選んでも同じ形 ({ labels, series }) に揃えるので、
 * 表示形式 (棒・折れ線・横棒・円・表) は後から自由に選べる。
 *
 * C# 版の BiDashboardView.BuildMetric と同じ中身にすること。
 * 片方だけ変えると、同じ設定でも版によって違う数字が出る。
 */

export const Metrics = {
  MonthlyRevenueExpense: 'TREND_RE',
  MonthlyProfit: 'TREND_PROFIT',
  MonthlyRevenueCumulative: 'TREND_CUM',
  BudgetAchievement: 'TREND_RATE',
  DeptRevenue: 'DEPT_REVENUE',
  DeptProfit: 'DEPT_PROFIT',
  DeptMarginRate: 'DEPT_MARGIN',
  ExpenseBreakdown: 'EXPENSE_BREAKDOWN',
};

/** 系列の色。C# 版の ChartPanel.Palette と同じ並び。 */
export const PALETTE = [
  '#174e80', '#008272', '#b87600', '#b22828', '#6b4fa0',
  '#2b7a9e', '#8a6d3b', '#4a7c2f', '#a03e7a', '#5a6572',
];

/** 期首からの積み上げ。 */
function cumulative(values) {
  let sum = 0;
  return values.map((v) => { sum += Number(v) || 0; return sum; });
}

/**
 * 区分別の指標 (部門別・科目別) を、並べ替えと上位 N 件の設定どおりに詰める。
 * 金額が 0 のものは、並べても読み取れる情報が無いので落とす。
 */
function fill(card, source, seriesName, colorIndex) {
  let rows = source.filter((r) => Number(r.value) !== 0);

  if (card.sortMode === 'DESC') rows = [...rows].sort((a, b) => b.value - a.value);
  else if (card.sortMode === 'ASC') rows = [...rows].sort((a, b) => a.value - b.value);

  if (card.topN > 0 && rows.length > card.topN) rows = rows.slice(0, card.topN);

  return {
    labels: rows.map((r) => r.name),
    series: [{
      name: seriesName,
      color: PALETTE[colorIndex % PALETTE.length],
      values: rows.map((r) => r.value),
      asLine: false,
    }],
  };
}

/**
 * カード 1 枚ぶんの数字。
 *
 * d : /api/bi/dashboard が返したもの ({ trend, byDept, breakdown, total })
 */
export function buildMetric(card, d) {
  const trend = d?.trend ?? [];
  const byDept = d?.byDept ?? [];
  const breakdown = d?.breakdown ?? [];

  const asLine = card.chartKind === 'LINE';
  const periods = trend.map((t) => t.periodName);

  switch (card.metricKey) {
    case Metrics.MonthlyRevenueExpense:
      return {
        labels: periods,
        series: [
          { name: '収益', color: PALETTE[0], values: trend.map((t) => t.revenue), asLine },
          { name: '費用', color: PALETTE[2], values: trend.map((t) => t.expense), asLine },
          { name: '収益 (予算)', color: PALETTE[1], values: trend.map((t) => t.budgetRevenue), asLine: true },
        ],
      };

    case Metrics.MonthlyProfit:
      return {
        labels: periods,
        series: [
          { name: '利益 (実績)', color: PALETTE[1], values: trend.map((t) => t.profit), asLine },
          { name: '利益 (予算)', color: PALETTE[4], values: trend.map((t) => t.budgetProfit), asLine },
        ],
      };

    case Metrics.MonthlyRevenueCumulative:
      return {
        labels: periods,
        series: [
          { name: '売上高 (累計)', color: PALETTE[0], values: cumulative(trend.map((t) => t.revenue)), asLine },
          { name: '予算 (累計)', color: PALETTE[1], values: cumulative(trend.map((t) => t.budgetRevenue)), asLine },
        ],
      };

    case Metrics.BudgetAchievement:
      return {
        isRate: true,
        labels: periods,
        series: [
          { name: '達成率', color: PALETTE[1], values: trend.map((t) => t.revenueRate), asLine },
        ],
      };

    case Metrics.DeptRevenue:
      return fill(card, byDept.map((p) => ({ name: p.deptName, value: p.revenue })), '売上高', 0);

    case Metrics.DeptProfit:
      return fill(card, byDept.map((p) => ({ name: p.deptName, value: p.operatingProfit })), '営業利益', 1);

    case Metrics.DeptMarginRate:
      return {
        isRate: true,
        ...fill(card,
          byDept.filter((p) => p.revenue !== 0).map((p) => ({ name: p.deptName, value: p.marginalRate })),
          '限界利益率', 3),
      };

    case Metrics.ExpenseBreakdown:
      return fill(card, breakdown.map((b) => ({ name: b.name, value: b.amount })), '費用', 0);

    default:
      return { labels: [], series: [] };
  }
}
