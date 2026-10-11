/** 仕訳・経費の仕訳起票。 */

import { Router } from 'express';
import { handler, requireAccounting, requireLogin, qStr, qNum } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';
import { today } from '../db/values.js';

export const accountingRouter = Router();
accountingRouter.use(requireLogin);

/*--- 仕訳 ---*/

accountingRouter.get('/journals', handler(async (req, res) => {
  res.json(await req.ctx.journal.search({
    from: qStr(req, 'from') ?? firstOfYear(),
    to: qStr(req, 'to') ?? today(),
    status: qStr(req, 'status'),
    journalType: qStr(req, 'journalType'),
    keyword: qStr(req, 'keyword'),
  }));
}));

accountingRouter.get('/journals/:id', handler(async (req, res) => {
  const j = await req.ctx.journal.get(Number(req.params.id));
  if (!j) throw new BusinessError('対象の仕訳が見つかりません。', 404);
  res.json(j);
}));

accountingRouter.post('/journals', requireAccounting, handler(async (req, res) => {
  const j = normalizeJournal(req.body);
  // 振替伝票から : 明細の消費税額を入れ、伝票単位なら計算し直す (C# 版・Java 版と同じく不具合を修正)
  if (req.body?.fillLineTax) await req.ctx.journal.prepareVoucherTax(j, null, 'LINE');
  res.json(await req.ctx.journal.create(req.ctx.user, j));
}));

accountingRouter.put('/journals/:id', requireAccounting, handler(async (req, res) => {
  const j = { ...normalizeJournal(req.body), journalId: Number(req.params.id) };
  if (req.body?.fillLineTax) {
    // 開いたときと同じ明細は元の税額を使う
    const cur = await req.ctx.journal.get(j.journalId);
    await req.ctx.journal.prepareVoucherTax(j, cur?.lines ?? null, cur?.taxCalcMode ?? 'LINE');
  }
  res.json(await req.ctx.journal.update(req.ctx.user, j));
}));

accountingRouter.delete('/journals/:id', requireAccounting, handler(async (req, res) => {
  await req.ctx.journal.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

accountingRouter.post('/journals/:id/post', requireAccounting, handler(async (req, res) => {
  res.json(await req.ctx.journal.post(req.ctx.user, Number(req.params.id)));
}));

accountingRouter.post('/journals/post-many', requireAccounting, handler(async (req, res) => {
  res.json(await req.ctx.journal.postMany(req.ctx.user, req.body?.journalIds ?? []));
}));

accountingRouter.post('/journals/:id/reverse', requireAccounting, handler(async (req, res) => {
  res.json(await req.ctx.journal.reverse(
    req.ctx.user, Number(req.params.id),
    req.body?.reverseDate || today(), req.body?.reason));
}));

/*--- 伝票単位の消費税 ---*/

accountingRouter.post('/journals/voucher-tax/preview', requireAccounting, handler(async (req, res) => {
  res.json(await req.ctx.journal.previewVoucherTax(normalizeJournal(req.body)));
}));

accountingRouter.post('/journals/voucher-tax/reset', requireAccounting, handler(async (req, res) => {
  res.json(await req.ctx.journal.resetLineTax(normalizeJournal(req.body)));
}));

/*--- 経費の仕訳起票 ---*/

/** 起票待ちの申請 (承認済みで未起票)。 */
accountingRouter.get('/journalize/pending', handler(async (req, res) => {
  res.json(await req.ctx.expense.search({ approvedOnly: true }));
}));

accountingRouter.get('/journalize/:requestId/preview', handler(async (req, res) => {
  res.json(await req.ctx.expenseJournal.preview(
    Number(req.params.requestId), qStr(req, 'journalDate')));
}));

accountingRouter.post('/journalize', requireAccounting, handler(async (req, res) => {
  const ids = req.body?.requestIds ?? [];
  const journalDate = req.body?.journalDate || null;

  if (ids.length === 0) throw new BusinessError('起票する申請を選んでください。');

  const result = await req.ctx.expenseJournal.journalizeMany(req.ctx.user, ids, journalDate);

  // 続けて転記する指定があれば、起票したものをまとめて転記する
  if (req.body?.postImmediately && result.journalIds.length > 0) {
    const posted = await req.ctx.journal.postMany(req.ctx.user, result.journalIds);
    result.posted = posted.posted;
    result.errors = [...result.errors, ...posted.errors];
  }

  res.json(result);
}));

accountingRouter.post('/journalize/:requestId/cancel', requireAccounting, handler(async (req, res) => {
  await req.ctx.expenseJournal.unjournalize(
    req.ctx.user, Number(req.params.requestId), req.body?.reason);
  res.json({ ok: true });
}));

function normalizeJournal(body) {
  const b = body ?? {};
  return {
    journalId: Number(b.journalId ?? 0),
    journalNo: b.journalNo ?? '',
    journalDate: b.journalDate,
    journalType: b.journalType ?? 'NORMAL',
    description: b.description ?? '',
    status: b.status ?? 'DRAFT',
    taxCalcMode: b.taxCalcMode ?? 'LINE',
    taxAdjustment: Number(b.taxAdjustment ?? 0),
    sourceType: b.sourceType ?? null,
    sourceId: b.sourceId ?? null,
    reversalOfId: b.reversalOfId ?? null,
    rowVer: b.rowVer ?? null,
    lines: (b.lines ?? []).map((l) => ({
      drCr: l.drCr,
      accountCode: l.accountCode ?? '',
      deptCode: l.deptCode || '*',
      partnerCode: l.partnerCode || null,
      projectId: l.projectId ?? null,
      amount: Number(l.amount ?? 0),
      taxCode: l.taxCode || null,
      taxAmount: Number(l.taxAmount ?? 0),
      description: l.description ?? null,
    })),
  };
}

function firstOfYear() {
  return `${new Date().getFullYear()}-01-01`;
}
