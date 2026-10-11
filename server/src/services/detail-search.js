/**
 * 明細の横断検索。
 *
 * 伝票の「明細行」を、種類をまたいで 1 つの形に揃えて探す。
 *
 *   仕訳明細 / 経費明細 / 請求明細 / 発注明細 / 入金充当 / 支払充当 / 証書
 *
 * 集計画面からのドリルダウン先にもなる。
 * 「試算表の交際費 120,000 円」を押したら、その 120,000 円を作っている
 * 仕訳明細がそのまま出る、という使い方をする。
 *
 * ---------------------------------------------------------------
 * 作りの方針
 *
 *   ・種類ごとに SELECT を 1 本ずつ書き、UNION ALL でつなぐ
 *   ・列は全部そろえる (足りないものは NULL)
 *   ・絞り込みは、つないだあとに 1 回だけ掛ける
 *
 * 種類ごとに WHERE を書き分けると、条件を 1 つ足すたびに
 * 7 か所直すことになり、必ず食い違う。
 * ---------------------------------------------------------------
 */

import { BusinessError } from '../lib/errors.js';
import * as Codes from '../lib/codes.js';
import { dateOnly, int, intOrNull, num, str, text } from '../db/values.js';

/** 探せる明細の種類。画面の選択肢もこれを読む。 */
export const SOURCES = [
  { value: 'JOURNAL', label: '仕訳明細' },
  { value: 'EXPENSE', label: '経費明細' },
  { value: 'INVOICE', label: '請求明細' },
  { value: 'ORDER', label: '発注明細' },
  { value: 'RECEIPT', label: '入金充当' },
  { value: 'PAYMENT', label: '支払充当' },
  { value: 'NOTE', label: '手形・債権' },
];

const ALL_SOURCES = SOURCES.map((s) => s.value);

/*============================================================
 * 種類ごとの SELECT
 *
 * 返す列は必ずこの 16 列。順番も同じにする (UNION ALL のため)。
 *   SourceType SourceId LineId LineNo SlipNo SlipDate
 *   AccountCode DeptCode PartnerCode ProjectId
 *   Amount TaxAmount Quantity UnitPrice
 *   Status Description
 *==========================================================*/

const PARTS = {
  JOURNAL: `
SELECT N'JOURNAL' AS SourceType, j.JournalId AS SourceId, l.JournalLineId AS LineId,
       l.[LineNo], j.JournalNo AS SlipNo, j.JournalDate AS SlipDate,
       l.AccountCode, l.DeptCode, l.PartnerCode, l.ProjectId,
       CASE WHEN l.DrCr = N'D' THEN l.Amount ELSE -l.Amount END AS Amount,
       l.TaxAmount, NULL AS Quantity, NULL AS UnitPrice,
       j.Status,
       ISNULL(l.Description, j.Description) AS Description
FROM dbo.t_journal_line l
JOIN dbo.t_journal j ON j.JournalId = l.JournalId
WHERE (@JnlFilter = 0
       OR (j.JournalType <> @Carry AND (@IncludeTransfer = 1 OR j.JournalType <> @Transfer)))
  AND (@DrCr IS NULL OR l.DrCr = @DrCr)
  AND (@Fy IS NULL OR (j.FiscalYear = @Fy AND j.PeriodNo BETWEEN @FromP AND @ToP))`,

  EXPENSE: `
SELECT N'EXPENSE', r.RequestId, l.LineId,
       NULL, r.RequestNo, l.ExpenseDate,
       l.AccountCode, l.DeptCode, l.PartnerCode, l.ProjectId,
       l.Amount, l.TaxAmount, NULL, NULL,
       r.Status,
       ISNULL(l.Description, r.Title)
FROM dbo.t_expense_line l
JOIN dbo.t_expense_request r ON r.RequestId = l.RequestId`,

  INVOICE: `
SELECT N'INVOICE', i.InvoiceId, l.InvoiceLineId,
       NULL, i.InvoiceNo, i.InvoiceDate,
       l.AccountCode, ISNULL(l.DeptCode, i.DeptCode), i.PartnerCode, i.ProjectId,
       l.Amount, l.TaxAmount, l.Quantity, l.UnitPrice,
       i.Status,
       ISNULL(NULLIF(l.ItemName, N''), i.Title)
FROM dbo.t_invoice_line l
JOIN dbo.t_invoice i ON i.InvoiceId = l.InvoiceId`,

  ORDER: `
SELECT N'ORDER', o.PurchaseOrderId, l.OrderLineId,
       NULL, o.OrderNo, o.OrderDate,
       l.AccountCode, ISNULL(l.DeptCode, o.DeptCode), o.PartnerCode, o.ProjectId,
       l.Amount, l.TaxAmount, l.Quantity, l.UnitPrice,
       o.Status,
       ISNULL(NULLIF(l.ItemName, N''), o.Title)
FROM dbo.t_purchase_order_line l
JOIN dbo.t_purchase_order o ON o.PurchaseOrderId = l.PurchaseOrderId`,

  RECEIPT: `
SELECT N'RECEIPT', rc.ReceiptId, d.ReceiptDetailId,
       NULL, rc.ReceiptNo, rc.ReceiptDate,
       rc.DepositAccountCode, NULL, rc.PartnerCode, NULL,
       d.AppliedAmount, 0, NULL, NULL,
       rc.Status,
       i.InvoiceNo
FROM dbo.t_receipt_detail d
JOIN dbo.t_receipt rc ON rc.ReceiptId = d.ReceiptId
LEFT JOIN dbo.t_invoice i ON i.InvoiceId = d.InvoiceId`,

  PAYMENT: `
SELECT N'PAYMENT', pm.PaymentId, d.PaymentDetailId,
       NULL, pm.PaymentNo, pm.PaymentDate,
       pm.PayFromAccount, NULL, pa.PayeePartnerCode, NULL,
       d.Amount, 0, NULL, NULL,
       pm.Status,
       pa.PayableNo
FROM dbo.t_payment_detail d
JOIN dbo.t_payment pm ON pm.PaymentId = d.PaymentId
LEFT JOIN dbo.t_payable pa ON pa.PayableId = d.PayableId`,

  NOTE: `
SELECT N'NOTE', n.NoteId, n.NoteId,
       NULL, n.NoteNo, n.IssueDate,
       n.CustodyAccountCode, NULL, n.PartnerCode, NULL,
       CASE WHEN n.NoteKind = N'RECEIVABLE' THEN n.Amount ELSE -n.Amount END,
       0, NULL, NULL,
       n.Status,
       ISNULL(n.Remarks, n.DraftNo)
FROM dbo.t_note n`,
};

/*============================================================
 * 絞り込み
 *
 * つないだ結果に対して 1 回だけ掛ける。
 * 使わない条件は NULL を渡せば素通しになる。
 *==========================================================*/

const FILTER = `
WHERE (@From IS NULL OR x.SlipDate >= @From OR (@Fy IS NOT NULL AND x.SourceType = N'JOURNAL'))
  AND (@To   IS NULL OR x.SlipDate <= @To   OR (@Fy IS NOT NULL AND x.SourceType = N'JOURNAL'))
  AND (@Account IS NULL OR x.AccountCode = @Account)
  AND (@AccountFrom IS NULL OR x.AccountCode >= @AccountFrom)
  AND (@AccountTo   IS NULL OR x.AccountCode <= @AccountTo)
  AND (@Dept IS NULL OR x.DeptCode = @Dept)
  AND (@Partner IS NULL OR x.PartnerCode = @Partner)
  AND (@Project IS NULL OR x.ProjectId = @Project)
  AND (@MinAmount IS NULL OR ABS(x.Amount) >= @MinAmount)
  AND (@MaxAmount IS NULL OR ABS(x.Amount) <= @MaxAmount)
  AND (@Status IS NULL OR x.Status = @Status)
  AND (@Kw IS NULL OR x.Description LIKE @Kw OR x.SlipNo LIKE @Kw)`;

function buildParams(f) {
  const n = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  const s = (v) => (v === null || v === undefined || v === '' ? null : String(v));

  /* C# 版・Java 版と同じく不具合を修正: 集計 (試算表) からのドリルダウンでは、集計と同じ仕訳だけを出す。
     journalTypes を渡すと次期繰越 (CARRY) を除き、includeTransfer が偽なら損益振替 (TRANSFER) も除く。
     明細検索の画面 (journalTypes なし) はすべての仕訳を探す。 */
  const types = f.journalTypes ?? null;

  return {
    JnlFilter: types ? 1 : 0,
    Carry: Codes.JnlCarry,
    Transfer: Codes.JnlTransfer,
    IncludeTransfer: types && types.includeTransfer ? 1 : 0,
    /* 試算表の借方・貸方のマスから降りるときは、その側の明細だけ (D / C)。仕訳にだけ効く */
    DrCr: f.drCr === 'D' || f.drCr === 'C' ? f.drCr : null,
    /* C# 版・Java 版と同じく不具合を修正: 会計期間 (period) を渡すと、仕訳は日付でなく期間番号で絞る
       (第 13 期間の決算振替を試算表と同じに扱うため)。仕訳以外の伝票は、これまでどおり日付の範囲で探す */
    Fy: f.period ? Number(f.period.fiscalYear) : null,
    FromP: f.period ? Number(f.period.fromPeriod) : null,
    ToP: f.period ? Number(f.period.toPeriod) : null,
    From: s(f.from), To: s(f.to),
    Account: s(f.accountCode),
    AccountFrom: s(f.accountFrom), AccountTo: s(f.accountTo),
    Dept: s(f.deptCode), Partner: s(f.partnerCode), Project: n(f.projectId),
    MinAmount: n(f.minAmount), MaxAmount: n(f.maxAmount),
    Status: s(f.status),
    Kw: f.keyword ? `%${f.keyword}%` : null,
  };
}

/** 探す種類を決める。指定がなければ全部。 */
function pickSources(sources) {
  const list = Array.isArray(sources) && sources.length > 0
    ? sources.filter((s) => ALL_SOURCES.includes(s))
    : ALL_SOURCES;

  if (list.length === 0) throw new BusinessError('探す明細の種類を 1 つ以上選んでください。');
  return list;
}

function union(sources) {
  const parts = [];

  /* C# 版・Java 版と同じく不具合を修正: 列の名前は先頭の SELECT (仕訳) にしか付けていないため、
     仕訳を探さないと名前の無い列ができて「'x' の列 1 に列名が指定されませんでした」で止まっていた
     (明細検索で内訳から仕訳以外の種類を選んだときなど)。0 行の仕訳を先頭に置いて名前だけを借りる。
     仕訳の SELECT は WHERE を持つので AND で足す。 */
  if (sources.length > 0 && sources[0] !== 'JOURNAL') parts.push(`${PARTS.JOURNAL}\n  AND 1 = 0`);

  parts.push(...sources.map((s) => PARTS[s]));
  return parts.join('\nUNION ALL\n');
}

function shape(r) {
  const type = text(r.SourceType);
  return {
    sourceType: type,
    sourceTypeName: SOURCES.find((s) => s.value === type)?.label ?? type,
    sourceId: int(r.SourceId),
    lineId: intOrNull(r.LineId),
    lineNo: intOrNull(r.LineNo),
    slipNo: text(r.SlipNo),
    slipDate: dateOnly(r.SlipDate),
    accountCode: str(r.AccountCode) || null,
    accountName: str(r.AccountName) || null,
    deptCode: str(r.DeptCode) || null,
    deptName: str(r.DeptName) || null,
    partnerCode: str(r.PartnerCode) || null,
    partnerName: str(r.PartnerName) || null,
    projectId: intOrNull(r.ProjectId),
    projectName: str(r.ProjectName) || null,
    amount: num(r.Amount),
    taxAmount: num(r.TaxAmount),
    quantity: r.Quantity === null || r.Quantity === undefined ? null : num(r.Quantity),
    unitPrice: r.UnitPrice === null || r.UnitPrice === undefined ? null : num(r.UnitPrice),
    status: str(r.Status) || null,
    description: str(r.Description) || null,
  };
}

export class DetailSearchService {
  constructor(db, master) {
    this.db = db;
    this.master = master;
  }

  /** 画面の選択肢。 */
  sources() {
    return SOURCES;
  }

  /**
   * 明細を探す。
   *
   * 件数が多くなりうるので上限を必ず掛ける。
   * 「もっとある」ことは hasMore で返し、画面で条件を絞ってもらう。
   */
  async search(filter = {}) {
    const sources = pickSources(filter.sources);
    const limit = Math.min(Math.max(Number(filter.limit) || 500, 1), 5000);

    const rows = await this.db.query(`
SELECT TOP (${limit + 1})
       x.SourceType, x.SourceId, x.LineId, x.[LineNo], x.SlipNo, x.SlipDate,
       x.AccountCode, x.DeptCode, x.PartnerCode, x.ProjectId,
       x.Amount, x.TaxAmount, x.Quantity, x.UnitPrice, x.Status,
       a.AccountName, d.DeptName, p.PartnerName, pj.ProjectName,
       x.Description
FROM (
${union(sources)}
) AS x
LEFT JOIN dbo.m_account a ON a.AccountCode = x.AccountCode
LEFT JOIN dbo.m_department d ON d.DeptCode = x.DeptCode
LEFT JOIN dbo.m_partner p ON p.PartnerCode = x.PartnerCode
LEFT JOIN dbo.m_project pj ON pj.ProjectId = x.ProjectId
${FILTER}
ORDER BY x.SlipDate DESC, x.SourceType, x.SourceId DESC, x.[LineNo];`,
    buildParams(filter));

    const hasMore = rows.length > limit;
    const list = (hasMore ? rows.slice(0, limit) : rows).map(shape);

    return {
      rows: list,
      count: list.length,
      hasMore,
      limit,
      totalAmount: list.reduce((t, r) => t + r.amount, 0),
    };
  }

  /**
   * 件数と合計だけを先に出す。
   * 「この条件だと 8 万件あります」と伝えて、絞ってもらうために使う。
   */
  async count(filter = {}) {
    const sources = pickSources(filter.sources);

    const r = await this.db.first(`
SELECT COUNT(*) AS Cnt, ISNULL(SUM(x.Amount), 0) AS Total
FROM (
${union(sources)}
) AS x
${FILTER};`, buildParams(filter));

    return { count: int(r.Cnt), totalAmount: num(r.Total) };
  }

  /**
   * 種類ごとの件数。画面の絞り込みに出す。
   */
  async breakdown(filter = {}) {
    const sources = pickSources(filter.sources);

    const rows = await this.db.query(`
SELECT x.SourceType, COUNT(*) AS Cnt, ISNULL(SUM(x.Amount), 0) AS Total
FROM (
${union(sources)}
) AS x
${FILTER}
GROUP BY x.SourceType
ORDER BY COUNT(*) DESC;`, buildParams(filter));

    return rows.map((r) => ({
      sourceType: text(r.SourceType),
      sourceTypeName: SOURCES.find((s) => s.value === text(r.SourceType))?.label ?? text(r.SourceType),
      count: int(r.Cnt),
      totalAmount: num(r.Total),
    }));
  }
}
