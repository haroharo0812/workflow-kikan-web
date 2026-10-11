/**
 * 期日管理 — 手形・でんさい・ファクタリング、および資金繰り。
 *
 * ここは受け渡しだけを行う。判断はすべて services/note.js と
 * services/due-schedule.js が持っている。
 */

import { Router } from 'express';
import { handler, requireLogin, requireAccounting, qNum, qStr, qBool } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';
import { SOURCES } from '../services/detail-search.js';

export const financeRouter = Router();
financeRouter.use(requireLogin);

/*============================================================
 * 証書 (手形・でんさい・ファクタリング)
 *==========================================================*/

financeRouter.get('/notes', handler(async (req, res) => {
  res.json(await req.ctx.note.search({
    noteKind: qStr(req, 'noteKind'),
    instrumentType: qStr(req, 'instrumentType'),
    status: qStr(req, 'status'),
    partnerCode: qStr(req, 'partnerCode'),
    dueFrom: qStr(req, 'dueFrom'),
    dueTo: qStr(req, 'dueTo'),
    keyword: qStr(req, 'keyword'),
    openOnly: qBool(req, 'openOnly'),
  }));
}));

/** 画面の選択肢。種類と状態の対応を画面に持たせないため、ここで配る。 */
financeRouter.get('/notes/options', handler(async (req, res) => {
  res.json({
    kinds: [
      { value: 'RECEIVABLE', label: '受取' },
      { value: 'PAYABLE', label: '支払' },
    ],
    instruments: [
      { value: 'BILL', label: '手形' },
      { value: 'DENSAI', label: 'でんさい (電子記録債権)' },
      { value: 'FACTORING', label: 'ファクタリング' },
      { value: 'CHECK', label: '小切手' },
    ],
    statuses: [
      { value: 'HELD', label: '保有' },
      { value: 'ENDORSED', label: '裏書譲渡' },
      { value: 'DISCOUNTED', label: '割引' },
      { value: 'FACTORED', label: '譲渡' },
      { value: 'SETTLED', label: '決済済' },
      { value: 'DISHONORED', label: '不渡' },
      { value: 'CANCELED', label: '取消' },
    ],
    alertDays: await req.ctx.note.alertDays(),
  });
}));

/** 手形で回収できる請求書。 */
financeRouter.get('/notes/open-invoices', handler(async (req, res) => {
  res.json(await req.ctx.note.openInvoices(qStr(req, 'partnerCode')));
}));

/** 手形で支払える債務。 */
financeRouter.get('/notes/open-payables', handler(async (req, res) => {
  res.json(await req.ctx.note.openPayables(qStr(req, 'partnerCode')));
}));

financeRouter.get('/notes/:id', handler(async (req, res) => {
  const n = await req.ctx.note.get(Number(req.params.id));
  if (!n) throw new BusinessError('対象の証書が見つかりません。', 404);
  res.json(n);
}));

/** 受取 (手形・でんさいを受け取り、請求書を消し込む)。 */
financeRouter.post('/notes/receive', requireAccounting, handler(async (req, res) => {
  const id = await req.ctx.note.receive(req.ctx.user, req.body ?? {});
  res.json(await req.ctx.note.get(id));
}));

/** 振出 (手形・でんさいを振り出し、債務を消し込む)。 */
financeRouter.post('/notes/issue', requireAccounting, handler(async (req, res) => {
  const id = await req.ctx.note.issue(req.ctx.user, req.body ?? {});
  res.json(await req.ctx.note.get(id));
}));

/*--- 証書に起きたこと -------------------------------------*/

financeRouter.post('/notes/:id/endorse', requireAccounting, handler(async (req, res) => {
  const id = Number(req.params.id);
  await req.ctx.note.endorse(req.ctx.user, id, req.body ?? {});
  res.json(await req.ctx.note.get(id));
}));

financeRouter.post('/notes/:id/discount', requireAccounting, handler(async (req, res) => {
  const id = Number(req.params.id);
  await req.ctx.note.discount(req.ctx.user, id, req.body ?? {});
  res.json(await req.ctx.note.get(id));
}));

financeRouter.post('/notes/:id/factor', requireAccounting, handler(async (req, res) => {
  const id = Number(req.params.id);
  await req.ctx.note.factor(req.ctx.user, id, req.body ?? {});
  res.json(await req.ctx.note.get(id));
}));

financeRouter.post('/notes/:id/settle', requireAccounting, handler(async (req, res) => {
  const id = Number(req.params.id);
  await req.ctx.note.settle(req.ctx.user, id, req.body ?? {});
  res.json(await req.ctx.note.get(id));
}));

financeRouter.post('/notes/:id/dishonor', requireAccounting, handler(async (req, res) => {
  const id = Number(req.params.id);
  await req.ctx.note.dishonor(req.ctx.user, id, req.body ?? {});
  res.json(await req.ctx.note.get(id));
}));

financeRouter.post('/notes/:id/jump', requireAccounting, handler(async (req, res) => {
  const id = Number(req.params.id);
  await req.ctx.note.jump(req.ctx.user, id, req.body ?? {});
  res.json(await req.ctx.note.get(id));
}));

financeRouter.post('/notes/:id/cancel', requireAccounting, handler(async (req, res) => {
  const id = Number(req.params.id);
  await req.ctx.note.cancel(req.ctx.user, id, req.body ?? {});
  res.json(await req.ctx.note.get(id));
}));

/*============================================================
 * 期日管理・資金繰り
 *==========================================================*/

/** 期日の条件。集計と明細で同じものを使う。 */
function dueFilter(req) {
  return {
    from: qStr(req, 'from'),
    to: qStr(req, 'to'),
    direction: qStr(req, 'direction'),
    partnerCode: qStr(req, 'partnerCode'),
    instrumentType: qStr(req, 'instrumentType'),
    unit: qStr(req, 'unit') || 'MONTH',
    openingBalance: qNum(req, 'openingBalance', 0),
  };
}

/** 画面をひと目で見せるための 1 回分 (月別・取引先別・決済手段別)。 */
financeRouter.get('/due/overview', handler(async (req, res) => {
  res.json(await req.ctx.dueSchedule.overview(dueFilter(req)));
}));

/** 月別 / 週別のまとめ。 */
financeRouter.get('/due/summary', handler(async (req, res) => {
  res.json(await req.ctx.dueSchedule.summary(dueFilter(req)));
}));

/** 集計から降りてくる先の明細。 */
financeRouter.get('/due/detail', handler(async (req, res) => {
  res.json(await req.ctx.dueSchedule.list(dueFilter(req)));
}));

/** 期日が近いもの・過ぎたもの。 */
financeRouter.get('/due/alerts', handler(async (req, res) => {
  const asOf = qStr(req, 'asOf') || new Date().toISOString().slice(0, 10);
  const days = qNum(req, 'days', null) ?? await req.ctx.note.alertDays();
  res.json(await req.ctx.dueSchedule.alerts(asOf, days));
}));

/*============================================================
 * 集計からのドリルダウン
 *
 * 集計画面は「会計年度・期間・科目・部門」で数字を出している。
 * 明細検索は日付で絞る。その変換をここで行い、
 * 画面側が会計カレンダーを知らなくて済むようにする。
 *==========================================================*/

/** 会計期間 (第 n 期) を、実際の日付の範囲に直す。 */
async function periodRange(ctx, fiscalYear, fromPeriod, toPeriod) {
  const r = await ctx.db.first(`
SELECT MIN(StartDate) AS StartDate, MAX(EndDate) AS EndDate
FROM dbo.m_fiscal_period
WHERE FiscalYear = @Fy AND PeriodNo BETWEEN @From AND @To;`, {
    Fy: fiscalYear, From: fromPeriod, To: toPeriod,
  });

  if (!r?.StartDate) {
    throw new BusinessError(`${fiscalYear} 年度の第 ${fromPeriod}〜${toPeriod} 期間が登録されていません。`);
  }
  return { from: String(r.StartDate).slice(0, 10), to: String(r.EndDate).slice(0, 10) };
}

/**
 * 集計の 1 マスから、その数字を作っている明細へ降りる。
 *
 *   試算表・財務諸表   : 科目 (+ 部門) で絞る
 *   予実対比・管理会計 : 同上
 *   元帳               : 科目が決まっているので、そのまま
 *
 * どれも仕訳明細を見るため、既定の対象は仕訳だけにしてある。
 * 経費や請求まで含めると、同じ金額が二重に見えてしまうため。
 */
financeRouter.post('/details/drilldown', handler(async (req, res) => {
  const b = req.body ?? {};

  const fiscalYear = Number(b.fiscalYear);
  if (!fiscalYear) throw new BusinessError('会計年度を指定してください。');

  const fromPeriod = Number(b.fromPeriod) || 1;
  const toPeriod = Number(b.toPeriod) || Number(b.fromPeriod) || 12;
  const range = await periodRange(req.ctx, fiscalYear, fromPeriod, toPeriod);

  const filter = {
    from: range.from,
    to: range.to,
    /* C# 版・Java 版と同じく不具合を修正: 仕訳は日付でなく期間番号で絞る (試算表と同じ決め方)。
       第 13 期間 (決算整理) の仕訳は日付が期中・期末日のことがあり、日付の範囲だけでは
       「第 1〜12 期間」に第 13 期間の決算振替まで入り、試算表と合わなかった */
    period: { fiscalYear, fromPeriod, toPeriod },
    accountCode: b.accountCode || null,
    accountFrom: b.accountFrom || null,
    accountTo: b.accountTo || null,
    deptCode: b.deptCode || null,
    partnerCode: b.partnerCode || null,
    projectId: b.projectId || null,
    keyword: b.keyword || null,
    /* 既定は仕訳だけ。呼び出し側が明示したときだけ広げる */
    sources: Array.isArray(b.sources) && b.sources.length > 0 ? b.sources : ['JOURNAL'],
    limit: b.limit || 1000,
    /* C# 版・Java 版と同じく不具合を修正: 試算表と同じ仕訳だけを出す。
       次期繰越 (CARRY) は常に除き、損益振替 (TRANSFER) は includeTransfer が偽なら除く (既定は含む)。
       状態 (試算表からは転記済み POSTED) と、借方・貸方のどちら側か (D / C) も呼び出し側から受け取る。 */
    journalTypes: { includeTransfer: b.includeTransfer !== false },
    status: b.status || null,
    drCr: b.drCr === 'D' || b.drCr === 'C' ? b.drCr : null,
  };

  const result = await req.ctx.detailSearch.search(filter);
  res.json({ ...result, range, filter });
}));

/*============================================================
 * 明細の横断検索
 *==========================================================*/

/** 探せる種類。 */
financeRouter.get('/details/sources', handler(async (_req, res) => {
  res.json(SOURCES);
}));

/** 条件は数が多いため、本文 (POST) で受け取る。 */
financeRouter.post('/details/search', handler(async (req, res) => {
  res.json(await req.ctx.detailSearch.search(req.body ?? {}));
}));

/** 件数と合計だけ。絞り込みの見当をつけるのに使う。 */
financeRouter.post('/details/count', handler(async (req, res) => {
  res.json(await req.ctx.detailSearch.count(req.body ?? {}));
}));

/** 種類ごとの件数。 */
financeRouter.post('/details/breakdown', handler(async (req, res) => {
  res.json(await req.ctx.detailSearch.breakdown(req.body ?? {}));
}));
