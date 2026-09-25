/**
 * 伝票番号の採番。C# 版の NumberGenerator に対応する。
 *
 * MERGE + HOLDLOCK により同時実行でも重複しない。
 * 必ず業務処理と同じトランザクションの中で呼ぶこと
 * (別にすると、処理が失敗しても番号だけ進んでしまう)。
 */

const MERGE_SQL = `
MERGE dbo.t_number_sequence WITH (HOLDLOCK) AS t
USING (SELECT @Key AS SequenceKey) AS s
    ON t.SequenceKey = s.SequenceKey
WHEN MATCHED THEN
    UPDATE SET LastNumber = t.LastNumber + 1
WHEN NOT MATCHED THEN
    INSERT (SequenceKey, LastNumber) VALUES (@Key, 1)
OUTPUT INSERTED.LastNumber;`;

/**
 * `yyyyMM`。
 *
 * 受け取るのは `yyyy-MM-dd` の文字列だけ。
 * Date をそのまま渡すと "Sun Sep 20 2026 ..." を切ることになり、
 * <b>気づかないまま壊れた番号</b> (EB-Sun ep-0001) ができてしまう。
 * 実際に EB 取込で起きたので、ここで止める。
 */
function ym(date) {
  const s = String(date);
  if (!/^\d{4}-\d{2}-\d{2}/.test(s)) {
    throw new Error(`採番の日付は yyyy-MM-dd で渡してください : ${s}`);
  }
  return s.slice(0, 4) + s.slice(5, 7);
}

async function next(tx, key) {
  const v = await tx.scalar(MERGE_SQL, { Key: key });
  return Number(v);
}

function format(prefix, date, digits, seq) {
  return `${prefix}-${ym(date)}-${String(seq).padStart(digits, '0')}`;
}

/**
 * 接頭辞と日付から次の番号を作る。
 *   nextNo(tx, 'EXP', '2026-09-15')      → EXP-202609-0001
 *   nextNo(tx, 'JNL', '2026-09-15', 5)   → JNL-202609-00001
 */
export async function nextNo(tx, prefix, date, digits = 4) {
  const seq = await next(tx, `${prefix}-${ym(date)}`);
  return format(prefix, date, digits, seq);
}

/* よく使うものは名前を付けておく (C# 版と同じ接頭辞・桁数) */
export const nextExpenseNo = (tx, d) => nextNo(tx, 'EXP', d, 4);
export const nextJournalNo = (tx, d) => nextNo(tx, 'JNL', d, 5);
export const nextPayableNo = (tx, d) => nextNo(tx, 'PAY', d, 4);
export const nextGeneralNo = (tx, prefix, d) => nextNo(tx, prefix, d, 4);
export const nextQuotationNo = (tx, d) => nextNo(tx, 'QUO', d, 4);
export const nextSalesQuoteNo = (tx, d) => nextNo(tx, 'SQ', d, 4);
export const nextOrderNo = (tx, d) => nextNo(tx, 'PO', d, 4);
export const nextTaskNo = (tx, d) => nextNo(tx, 'TSK', d, 4);
export const nextLotNo = (tx, d) => nextNo(tx, 'LOT', d, 4);
export const nextInvoiceNo = (tx, d) => nextNo(tx, 'INV', d, 4);
export const nextReceiptNo = (tx, d) => nextNo(tx, 'RCP', d, 4);
export const nextPaymentNo = (tx, d) => nextNo(tx, 'PMT', d, 4);
export const nextConsolidationNo = (tx, d) => nextNo(tx, 'CNS', d, 4);
export const nextKeishinNo = (tx, d) => nextNo(tx, 'KSN', d, 4);
export const nextEstimateNo = (tx, d) => nextNo(tx, 'EST', d, 4);
export const nextProductionPlanNo = (tx, d) => nextNo(tx, 'MPS', d, 4);
export const nextMrpRunNo = (tx, d) => nextNo(tx, 'MRP', d, 4);
export const nextSubcontractNo = (tx, d) => nextNo(tx, 'SBC', d, 4);
