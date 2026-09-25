/** 人事 : 社員マスタ・給与計算・源泉徴収票・人員手配。 */

import { Router } from 'express';
import { handler, requireLogin, qBool, qNum, qStr } from '../lib/http.js';
import { today } from '../db/values.js';

export const hrRouter = Router();
hrRouter.use(requireLogin);

/*============================================================
 * 社員マスタ
 *==========================================================*/

hrRouter.get('/employees', handler(async (req, res) => {
  res.json(await req.ctx.employee.search({
    deptCode: qStr(req, 'deptCode'),
    status: qStr(req, 'status'),
    employmentType: qStr(req, 'employmentType'),
    keyword: qStr(req, 'keyword'),
  }));
}));

hrRouter.get('/employees/new', handler(async (req, res) => {
  res.json(req.ctx.employee.createNew());
}));

/** 給与計算の対象になる社員 (在籍者のみ)。 */
hrRouter.get('/employees/payroll-targets', handler(async (req, res) => {
  res.json(await req.ctx.employee.listPayrollTargets());
}));

/** ログインしている利用者に対応する社員。給与明細の自己参照に使う。 */
hrRouter.get('/employees/me', handler(async (req, res) => {
  res.json(await req.ctx.employee.getByUserId(req.ctx.user.userId));
}));

hrRouter.get('/positions', handler(async (req, res) => {
  res.json(await req.ctx.employee.listPositions(!qBool(req, 'includeInactive')));
}));

hrRouter.get('/pay-items', handler(async (req, res) => {
  res.json(await req.ctx.employee.listPayItems(!qBool(req, 'includeInactive')));
}));

hrRouter.get('/employees/:id', handler(async (req, res) => {
  const e = await req.ctx.employee.get(Number(req.params.id));
  if (!e) return res.status(404).json({ message: '対象の社員が見つかりません。' });
  return res.json(e);
}));

hrRouter.get('/employees/:id/history', handler(async (req, res) => {
  res.json(await req.ctx.employee.listHistory(Number(req.params.id)));
}));

hrRouter.get('/employees/:id/fixed-pays', handler(async (req, res) => {
  res.json(await req.ctx.employee.listFixedPays(Number(req.params.id)));
}));

hrRouter.post('/employees/validate', handler(async (req, res) => {
  res.json(req.ctx.employee.validate(req.body ?? {}));
}));

hrRouter.post('/employees', handler(async (req, res) => {
  res.json(await req.ctx.employee.save(req.ctx.user, req.body ?? {}));
}));

hrRouter.post('/employees/:id/history', handler(async (req, res) => {
  res.json(await req.ctx.employee.addHistory(req.ctx.user, {
    ...req.body, employeeId: Number(req.params.id),
  }));
}));

hrRouter.delete('/history/:id', handler(async (req, res) => {
  await req.ctx.employee.deleteHistory(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

hrRouter.delete('/employees/:id', handler(async (req, res) => {
  await req.ctx.employee.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*============================================================
 * 給与計算
 *==========================================================*/

/** 料率と等級表。計算の根拠を画面で見せるために返す。 */
hrRouter.get('/payroll/rates', handler(async (req, res) => {
  res.json({
    rates: await req.ctx.payroll.loadRates(),
    grades: await req.ctx.payroll.listGrades(),
  });
}));

hrRouter.get('/payrolls', handler(async (req, res) => {
  res.json(await req.ctx.payroll.listPayrolls(qNum(req, 'year')));
}));

hrRouter.get('/payrolls/:id', handler(async (req, res) => {
  const p = await req.ctx.payroll.get(Number(req.params.id));
  if (!p) return res.status(404).json({ message: '対象の給与計算が見つかりません。' });
  return res.json(p);
}));

/** 給与明細書 1 人分。 */
hrRouter.get('/payroll-details/:id', handler(async (req, res) => {
  const d = await req.ctx.payroll.getDetail(Number(req.params.id));
  if (!d) return res.status(404).json({ message: '対象の給与明細が見つかりません。' });
  return res.json(d);
}));

hrRouter.post('/payrolls', handler(async (req, res) => {
  const payrollId = await req.ctx.payroll.create(
    req.ctx.user, req.body?.periodYm, req.body?.payDate || today(), req.body?.title);

  res.json(await req.ctx.payroll.get(payrollId));
}));

hrRouter.post('/payrolls/:id/calculate', handler(async (req, res) => {
  res.json(await req.ctx.payroll.calculate(req.ctx.user, Number(req.params.id)));
}));

hrRouter.post('/payrolls/:id/input', handler(async (req, res) => {
  res.json(await req.ctx.payroll.saveInput(
    req.ctx.user, Number(req.params.id), Number(req.body?.employeeId), req.body ?? {}));
}));

hrRouter.post('/payrolls/:id/fix', handler(async (req, res) => {
  res.json(await req.ctx.payroll.fix(
    req.ctx.user, Number(req.params.id), req.body?.postJournal !== false));
}));

hrRouter.delete('/payrolls/:id', handler(async (req, res) => {
  await req.ctx.payroll.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*============================================================
 * 源泉徴収票
 *==========================================================*/

hrRouter.get('/withholding/years', handler(async (req, res) => {
  res.json(await req.ctx.payroll.listSlipYears());
}));

hrRouter.get('/withholding', handler(async (req, res) => {
  res.json(await req.ctx.payroll.listSlips(qNum(req, 'year') ?? new Date().getFullYear()));
}));

hrRouter.post('/withholding', handler(async (req, res) => {
  res.json(await req.ctx.payroll.createWithholdingSlips(req.ctx.user, Number(req.body?.year)));
}));

hrRouter.post('/withholding/:id/fix', handler(async (req, res) => {
  await req.ctx.payroll.fixSlip(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*============================================================
 * 人員手配
 *==========================================================*/

hrRouter.get('/assignments', handler(async (req, res) => {
  res.json(await req.ctx.assignment.search({
    targetType: qStr(req, 'targetType'),
    targetId: qNum(req, 'targetId'),
    employeeId: qNum(req, 'employeeId'),
    deptCode: qStr(req, 'deptCode'),
    status: qStr(req, 'status'),
    includeCanceled: qBool(req, 'includeCanceled'),
    from: qStr(req, 'from'),
    to: qStr(req, 'to'),
  }));
}));

hrRouter.get('/assignments/new', handler(async (req, res) => {
  res.json(req.ctx.assignment.createNew(qStr(req, 'targetType') || undefined));
}));

/** 手配の対象として選べるもの (工事・ロット・作業依頼)。 */
hrRouter.get('/assignments/targets', handler(async (req, res) => {
  res.json(await req.ctx.assignment.listTargets(qStr(req, 'targetType')));
}));

/** 社員ごとの手配の状況。空いている人を探すのに使う。 */
hrRouter.get('/assignments/workload', handler(async (req, res) => {
  res.json({
    maxRate: await req.ctx.assignment.maxRate(),
    rows: await req.ctx.assignment.workload(
      qStr(req, 'from') || today(), qStr(req, 'to') || today(), qStr(req, 'deptCode')),
  });
}));

hrRouter.get('/assignments/:id', handler(async (req, res) => {
  const a = await req.ctx.assignment.get(Number(req.params.id));
  if (!a) return res.status(404).json({ message: '対象の手配が見つかりません。' });
  return res.json(a);
}));

hrRouter.post('/assignments/validate', handler(async (req, res) => {
  res.json(await req.ctx.assignment.validateForSave(req.body ?? {}));
}));

hrRouter.post('/assignments', handler(async (req, res) => {
  res.json(await req.ctx.assignment.save(req.ctx.user, req.body ?? {}));
}));

hrRouter.post('/assignments/:id/status', handler(async (req, res) => {
  res.json(await req.ctx.assignment.changeStatus(
    req.ctx.user, Number(req.params.id), req.body?.status));
}));

hrRouter.delete('/assignments/:id', handler(async (req, res) => {
  await req.ctx.assignment.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));
