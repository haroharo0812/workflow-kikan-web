/**
 * 「選べるもの」の一覧 — BI 画面に出せる指標と、帳票が持つ列。
 *
 * データベースではなくプログラムが持つ。理由は 2 つ。
 *
 *   ・指標や列は、集計する処理と一対一で結びついている。
 *     片方だけデータベースで増やしても、出すものが無い。
 *   ・こちらに持っておけば、列が増えても設定表を作り直さずに済む。
 *     利用者が変えた分だけが m_bi_layout / m_report_layout に入る。
 *
 * C# 版の Models/Catalogs.cs と同じ内容にすること。
 * 食い違うと、片方で作った設定がもう片方で行方不明になる
 * (2 つの版は同じデータベースを共有している)。
 * テスト tests/layout.test.js が、両方のファイルを読んで突き合わせている。
 */

/*============================================================
 * コード値
 *==========================================================*/

export const ChartKinds = {
  Bar: 'BAR',
  Line: 'LINE',
  HorizontalBar: 'HBAR',
  Pie: 'PIE',
  Table: 'TABLE',
};

export const CHART_KINDS = [
  ChartKinds.Bar, ChartKinds.Line, ChartKinds.HorizontalBar, ChartKinds.Pie, ChartKinds.Table,
];

const CHART_KIND_NAMES = {
  BAR: '棒グラフ', LINE: '折れ線', HBAR: '横棒', PIE: '円グラフ', TABLE: '表',
};

export function chartKindName(kind) {
  return CHART_KIND_NAMES[kind] ?? kind;
}

export const SortModes = { None: 'NONE', Desc: 'DESC', Asc: 'ASC' };
export const SORT_MODES = [SortModes.None, SortModes.Desc, SortModes.Asc];

const SORT_MODE_NAMES = { NONE: 'そのまま', DESC: '大きい順', ASC: '小さい順' };

export function sortModeName(mode) {
  return SORT_MODE_NAMES[mode] ?? mode;
}

export const ColumnAligns = { Left: 'LEFT', Center: 'CENTER', Right: 'RIGHT' };
export const COLUMN_ALIGNS = [ColumnAligns.Left, ColumnAligns.Center, ColumnAligns.Right];

const ALIGN_NAMES = { LEFT: '左', CENTER: '中央', RIGHT: '右' };

export function alignName(align) {
  return ALIGN_NAMES[align] ?? align;
}

export const ValueFormats = {
  Text: 'TEXT', Money: 'MONEY', Number: 'NUMBER', Date: 'DATE', Percent: 'PERCENT',
};
export const VALUE_FORMATS = [
  ValueFormats.Text, ValueFormats.Money, ValueFormats.Number, ValueFormats.Date, ValueFormats.Percent,
];

const FORMAT_NAMES = { TEXT: '文字', MONEY: '金額', NUMBER: '数値', DATE: '日付', PERCENT: '率' };

export function valueFormatName(format) {
  return FORMAT_NAMES[format] ?? format;
}

/** 足し算の対象にできる書式か。 */
export function isNumericFormat(format) {
  return format === ValueFormats.Money
      || format === ValueFormats.Number
      || format === ValueFormats.Percent;
}

/*============================================================
 * 用紙
 *==========================================================*/

export const PAPER_SIZES = [
  { code: 'A3', name: 'A3', widthMm: 297, heightMm: 420 },
  { code: 'A4', name: 'A4', widthMm: 210, heightMm: 297 },
  { code: 'A5', name: 'A5', widthMm: 148, heightMm: 210 },
  { code: 'B4', name: 'B4 (JIS)', widthMm: 257, heightMm: 364 },
  { code: 'B5', name: 'B5 (JIS)', widthMm: 182, heightMm: 257 },
  { code: 'LETTER', name: 'レター', widthMm: 215.9, heightMm: 279.4 },
];

/** 知らない用紙なら A4 にする。 */
export function findPaper(code) {
  return PAPER_SIZES.find((p) => p.code === code) ?? PAPER_SIZES[1];
}

/** 用紙の内側 (余白を除いた) の幅。ミリ。 */
export function bodyWidthMm(layout) {
  const paper = findPaper(layout.paperSize);
  const width = layout.orientation === 'LANDSCAPE' ? paper.heightMm : paper.widthMm;
  return Math.max(10, width - (layout.marginLeftMm ?? 0) - (layout.marginRightMm ?? 0));
}

/** 用紙の内側の高さ。ミリ。 */
export function bodyHeightMm(layout) {
  const paper = findPaper(layout.paperSize);
  const height = layout.orientation === 'LANDSCAPE' ? paper.widthMm : paper.heightMm;
  return Math.max(10, height - (layout.marginTopMm ?? 0) - (layout.marginBottomMm ?? 0));
}

/*============================================================
 * BI 画面の指標
 *==========================================================*/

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

export const BI_METRICS = [
  {
    key: Metrics.MonthlyRevenueExpense,
    name: '月次の収益と費用',
    description: '月ごとの収益・費用と、収益の予算を並べます。',
    allowedKinds: [ChartKinds.Bar, ChartKinds.Line, ChartKinds.Table],
    defaultKind: ChartKinds.Bar,
    supportsTopN: false,
    supportsSort: false,
  },
  {
    key: Metrics.MonthlyProfit,
    name: '月次の利益の推移',
    description: '月ごとの利益を、実績と予算で並べます。',
    allowedKinds: [ChartKinds.Line, ChartKinds.Bar, ChartKinds.Table],
    defaultKind: ChartKinds.Line,
    supportsTopN: false,
    supportsSort: false,
  },
  {
    key: Metrics.MonthlyRevenueCumulative,
    name: '売上高の累計',
    description: '期首からの売上高の積み上がりを、実績と予算で見ます。',
    allowedKinds: [ChartKinds.Line, ChartKinds.Bar, ChartKinds.Table],
    defaultKind: ChartKinds.Line,
    supportsTopN: false,
    supportsSort: false,
  },
  {
    key: Metrics.BudgetAchievement,
    name: '月次の予算達成率',
    description: '月ごとの売上高が、その月の予算の何 % かを見ます。',
    allowedKinds: [ChartKinds.Bar, ChartKinds.Line, ChartKinds.Table],
    defaultKind: ChartKinds.Bar,
    supportsTopN: false,
    supportsSort: false,
  },
  {
    key: Metrics.DeptRevenue,
    name: '部門別の売上高',
    description: '部門ごとの売上高を比べます。',
    allowedKinds: [ChartKinds.HorizontalBar, ChartKinds.Bar, ChartKinds.Pie, ChartKinds.Table],
    defaultKind: ChartKinds.HorizontalBar,
    supportsTopN: true,
    supportsSort: true,
  },
  {
    key: Metrics.DeptProfit,
    name: '部門別の営業利益',
    description: '部門ごとの営業利益を比べます。赤字の部門も分かります。',
    allowedKinds: [ChartKinds.HorizontalBar, ChartKinds.Bar, ChartKinds.Table],
    defaultKind: ChartKinds.HorizontalBar,
    supportsTopN: true,
    supportsSort: true,
  },
  {
    key: Metrics.DeptMarginRate,
    name: '部門別の限界利益率',
    description: '売上高に対する限界利益の割合を、部門ごとに比べます。',
    allowedKinds: [ChartKinds.HorizontalBar, ChartKinds.Bar, ChartKinds.Table],
    defaultKind: ChartKinds.HorizontalBar,
    supportsTopN: true,
    supportsSort: true,
  },
  {
    key: Metrics.ExpenseBreakdown,
    name: '費用の内訳',
    description: '費用を勘定科目ごとに分けて、大きいものを見ます。',
    allowedKinds: [ChartKinds.Pie, ChartKinds.HorizontalBar, ChartKinds.Table],
    defaultKind: ChartKinds.Pie,
    supportsTopN: true,
    supportsSort: true,
  },
];

export function findMetric(key) {
  return BI_METRICS.find((m) => m.key === key) ?? null;
}

export function metricName(key) {
  return findMetric(key)?.name ?? key;
}

/**
 * 何も設定が無いときに出す並び。今までの画面と同じ 4 枚。
 * 5 枚目から先は「出せることが分かる」ように行だけ作り、隠しておく。
 */
export function defaultBiCards() {
  const cards = [];
  let no = 0;

  const add = (metricKey, chartKind, columnSpan, topN = 0, sortMode = SortModes.None) => {
    no += 1;
    cards.push({
      cardNo: no,
      metricKey,
      title: null,
      chartKind,
      topN,
      columnSpan,
      // 横棒と円は 1 本ずつ数字を添えたほうが読みやすい。
      // 縦棒・折れ線は本数が多く、書くと重なるので添えない
      showLegend: true,
      showValue: chartKind === ChartKinds.HorizontalBar || chartKind === ChartKinds.Pie,
      sortMode,
      displayOrder: no * 10,
      isVisible: true,
    });
  };

  add(Metrics.MonthlyRevenueExpense, ChartKinds.Bar, 1);
  add(Metrics.ExpenseBreakdown, ChartKinds.Pie, 1, 8, SortModes.Desc);
  add(Metrics.MonthlyProfit, ChartKinds.Line, 1);
  add(Metrics.DeptRevenue, ChartKinds.HorizontalBar, 1, 0, SortModes.Desc);

  add(Metrics.MonthlyRevenueCumulative, ChartKinds.Line, 1);
  add(Metrics.BudgetAchievement, ChartKinds.Bar, 1);
  add(Metrics.DeptProfit, ChartKinds.HorizontalBar, 1, 0, SortModes.Desc);
  add(Metrics.DeptMarginRate, ChartKinds.HorizontalBar, 1, 0, SortModes.Desc);

  cards.slice(4).forEach((c) => { c.isVisible = false; });
  return cards;
}

/*============================================================
 * 帳票
 *==========================================================*/

const text = (key, caption, widthMm, hidden = false) =>
  ({ key, caption, widthMm, align: ColumnAligns.Left, valueFormat: ValueFormats.Text, isTotal: false, hiddenByDefault: hidden });

const date = (key, caption, widthMm = 22, hidden = false) =>
  ({ key, caption, widthMm, align: ColumnAligns.Center, valueFormat: ValueFormats.Date, isTotal: false, hiddenByDefault: hidden });

const money = (key, caption, widthMm = 26, isTotal = true, hidden = false) =>
  ({ key, caption, widthMm, align: ColumnAligns.Right, valueFormat: ValueFormats.Money, isTotal, hiddenByDefault: hidden });

const number = (key, caption, widthMm = 16, isTotal = false, hidden = false) =>
  ({ key, caption, widthMm, align: ColumnAligns.Right, valueFormat: ValueFormats.Number, isTotal, hiddenByDefault: hidden });

export const Reports = {
  TrialBalance: 'rep.trial',
  Ledger: 'rep.ledger',
  ProfitAndLoss: 'rep.pl',
  BalanceSheet: 'rep.bs',
  ExpenseList: 'rep.expense',
  InvoiceList: 'rep.invoice',
  JournalList: 'rep.journal',
  DueSchedule: 'rep.duesched',
  NoteList: 'rep.note',
  DetailSearch: 'rep.detail',
};

export const REPORTS = [
  {
    key: Reports.TrialBalance,
    name: '合計残高試算表',
    category: '会計帳票',
    description: '勘定科目ごとの前期繰越・当期間・累計・残高。',
    defaultOrientation: 'LANDSCAPE',
    columns: [
      text('AccountCode', 'コード', 16),
      text('AccountName', '勘定科目', 42),
      text('Type', '区分', 16),
      money('OpeningDebit', '前期繰越 借方'),
      money('OpeningCredit', '前期繰越 貸方'),
      money('PeriodDebit', '当期間 借方'),
      money('PeriodCredit', '当期間 貸方'),
      money('TotalDebit', '累計 借方', 26, true, true),
      money('TotalCredit', '累計 貸方', 26, true, true),
      money('BalanceDebit', '残高 借方'),
      money('BalanceCredit', '残高 貸方'),
    ],
  },
  {
    key: Reports.Ledger,
    name: '総勘定元帳',
    category: '会計帳票',
    description: '勘定科目 1 つぶんの、日付順の増減と残高。',
    defaultOrientation: 'LANDSCAPE',
    columns: [
      date('Date', '計上日'),
      text('JournalNo', '仕訳番号', 30),
      text('CounterAccount', '相手勘定', 40),
      text('Dept', '部門', 24),
      text('Partner', '取引先', 32),
      text('Description', '摘要', 44),
      money('Debit', '借方'),
      money('Credit', '貸方'),
      money('Balance', '残高', 28, false),
    ],
  },
  {
    key: Reports.ProfitAndLoss,
    name: '損益計算書',
    category: '会計帳票',
    description: '収益と費用の区分ごとの金額。',
    defaultOrientation: 'PORTRAIT',
    columns: [
      text('Label', '科目', 110),
      money('Amount', '金額', 40, false),
      text('Code', 'コード', 20, true),
    ],
  },
  {
    key: Reports.BalanceSheet,
    name: '貸借対照表',
    category: '会計帳票',
    description: '資産・負債・純資産の区分ごとの金額。',
    defaultOrientation: 'PORTRAIT',
    columns: [
      text('Label', '科目', 110),
      money('Amount', '金額', 40, false),
      text('Code', 'コード', 20, true),
    ],
  },
  {
    key: Reports.ExpenseList,
    name: '経費申請一覧',
    category: '申請',
    description: '経費精算の申請を、状態や期間で絞って並べたもの。',
    defaultOrientation: 'LANDSCAPE',
    columns: [
      text('RequestNo', '申請番号', 30),
      date('RequestDate', '申請日'),
      text('Applicant', '申請者', 24),
      text('Dept', '部門', 24),
      text('Title', '件名', 55),
      text('Method', '支払方法', 22),
      money('TotalAmount', '税込金額'),
      text('Status', '状態', 20),
      text('Step', '現在の承認', 30, true),
      text('JournalNo', '仕訳番号', 30, true),
    ],
  },
  {
    key: Reports.InvoiceList,
    name: '請求一覧',
    category: '販売',
    description: '発行した請求書と、入金済・残額。',
    defaultOrientation: 'LANDSCAPE',
    columns: [
      text('InvoiceNo', '請求番号', 30),
      text('Partner', '得意先', 40),
      text('Title', '件名', 48),
      date('InvoiceDate', '請求日'),
      date('DueDate', '入金期日'),
      money('Amount', '請求額 (税込)', 28),
      money('Received', '入金済'),
      money('Outstanding', '残額'),
      text('Dept', '計上部門', 24, true),
      text('Journal', '仕訳', 28, true),
      text('Status', '状態', 18),
    ],
  },
  {
    key: Reports.JournalList,
    name: '仕訳一覧',
    category: '会計帳票',
    description: '仕訳の見出しと、借方・貸方の合計。',
    defaultOrientation: 'LANDSCAPE',
    columns: [
      text('JournalNo', '仕訳番号', 32),
      date('JournalDate', '計上日'),
      text('Period', '会計期間', 22),
      text('Type', '種別', 22),
      text('Description', '摘要', 70),
      money('TotalDebit', '借方合計'),
      money('TotalCredit', '貸方合計'),
      text('Status', '状態', 18),
      text('CreatedBy', '作成者', 24, true),
    ],
  },
  {
    key: Reports.DueSchedule,
    name: '期日管理・資金繰り',
    category: '会計帳票',
    description: '月別・週別の入金と支払、残高の見込み。',
    defaultOrientation: 'PORTRAIT',
    columns: [
      text('Bucket', '期', 30),
      number('InCount', '入金件数', 16, true),
      money('InAmount', '入金'),
      number('OutCount', '支払件数', 16, true),
      money('OutAmount', '支払'),
      money('NetAmount', '差引'),
      money('Balance', '残高の見込み', 30, false),
    ],
  },
  {
    key: Reports.NoteList,
    name: '手形・債権一覧',
    category: '会計帳票',
    description: '受取手形・支払手形・でんさいの 1 枚ごとの明細。',
    defaultOrientation: 'LANDSCAPE',
    columns: [
      text('NoteNo', '番号', 30),
      text('Kind', '区分', 14),
      text('Instrument', '種類', 24),
      text('Partner', '取引先', 40),
      text('DraftNo', '手形番号', 26, true),
      date('IssueDate', '振出日'),
      date('DueDate', '期日'),
      money('Amount', '金額'),
      text('Status', '状態', 20),
      text('JournalNo', '発生仕訳', 28, true),
    ],
  },
  {
    key: Reports.DetailSearch,
    name: '明細検索',
    category: '帳票',
    description: '7 種類の伝票明細を横断して探した結果。',
    defaultOrientation: 'LANDSCAPE',
    columns: [
      date('SlipDate', '日付'),
      text('SourceType', '種類', 22),
      text('SlipNo', '伝票番号', 30),
      text('Account', '科目', 32),
      text('Dept', '部門', 24),
      text('Partner', '取引先', 36),
      money('Amount', '金額'),
      money('TaxAmount', '消費税', 22),
      text('Description', '摘要', 50),
    ],
  },
];

export function findReport(key) {
  return REPORTS.find((r) => r.key === key) ?? null;
}

export function reportName(key) {
  return findReport(key)?.name ?? key;
}

/** その帳票の、何も設定していないときのレイアウト。 */
export function defaultReportLayout(reportKey) {
  const def = findReport(reportKey);

  return {
    layoutId: 0,
    reportKey,
    layoutName: '既定',
    ownerUserId: null,
    title: null,
    paperSize: 'A4',
    orientation: def?.defaultOrientation ?? 'PORTRAIT',
    marginTopMm: 15,
    marginBottomMm: 15,
    marginLeftMm: 12,
    marginRightMm: 12,
    fontSize: 9,
    headerText: null,
    footerText: null,
    showCompanyName: true,
    showPrintedAt: true,
    showPageNo: true,
    repeatHeader: true,
    zebraStripe: false,
    gridLines: true,
    showTotalRow: true,
    isDefault: true,
    columns: (def?.columns ?? []).map((c, i) => ({
      columnKey: c.key,
      caption: c.caption,
      displayOrder: (i + 1) * 10,
      widthMm: c.widthMm,
      align: c.align,
      valueFormat: c.valueFormat,
      isVisible: !c.hiddenByDefault,
      isTotal: c.isTotal,
    })),
  };
}

/** 出す列だけを、並び順で返す。 */
export function visibleColumns(layout) {
  return (layout.columns ?? [])
    .filter((c) => c.isVisible)
    .sort((a, b) => (a.displayOrder - b.displayOrder) || a.columnKey.localeCompare(b.columnKey));
}

/** 出すカードだけを、並び順で返す。 */
export function visibleCards(layout) {
  return (layout.cards ?? [])
    .filter((c) => c.isVisible)
    .sort((a, b) => (a.displayOrder - b.displayOrder) || (a.cardNo - b.cardNo));
}
