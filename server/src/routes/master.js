/** マスタの参照と保守。 */

import { Router } from 'express';
import { handler, requireAdmin, requireLogin, qBool, qNum, qStr } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';
import * as Codes from '../lib/codes.js';

export const masterRouter = Router();
masterRouter.use(requireLogin);

/**
 * 画面が最初に読む選択肢のまとめ。
 * 勘定科目・部門・取引先などは多くの画面で同時に要るため、1 回で返す。
 */
masterRouter.get('/lookups', handler(async (req, res) => {
  const m = req.ctx.master;
  const [accounts, departments, partners, taxes, categories, users, years, config] = await Promise.all([
    m.listAccounts(true),
    m.listDepartments(true, true),
    m.listPartners(true),
    m.listTaxClasses(true),
    m.listCategories(true),
    m.listUsers(true),
    m.listFiscalYears(),
    m.loadConfig(),
  ]);

  res.json({
    accounts, departments, partners, taxes, categories,
    users: users.map((u) => ({
      userId: u.userId, loginId: u.loginId, userName: u.userName,
      roleCode: u.roleCode, roleName: u.roleName, deptCode: u.deptCode, deptName: u.deptName,
    })),
    fiscalYears: years,
    currentFiscalYear: await m.currentFiscalYear(),
    config,
  });
}));

masterRouter.get('/config', handler(async (req, res) => {
  res.json(await req.ctx.master.loadConfig());
}));

masterRouter.put('/config', requireAdmin, handler(async (req, res) => {
  const entries = Object.entries(req.body ?? {});
  for (const [key, value] of entries) {
    await req.ctx.master.setConfig(req.ctx.user, key, value);
  }
  res.json({ ok: true, saved: entries.length });
}));

/*--- 部門 ---*/
masterRouter.get('/departments', handler(async (req, res) => {
  res.json(await req.ctx.master.listDepartments(
    !qBool(req, 'all'), qBool(req, 'includeCommon', true)));
}));

masterRouter.post('/departments', requireAdmin, handler(async (req, res) => {
  await req.ctx.master.saveDepartment(req.ctx.user, req.body, true);
  res.json({ ok: true });
}));

masterRouter.put('/departments/:code', requireAdmin, handler(async (req, res) => {
  await req.ctx.master.saveDepartment(req.ctx.user, { ...req.body, deptCode: req.params.code }, false);
  res.json({ ok: true });
}));

/*--- 利用者 ---*/
masterRouter.get('/users', handler(async (req, res) => {
  res.json(await req.ctx.master.listUsers(!qBool(req, 'all')));
}));

masterRouter.post('/users', requireAdmin, handler(async (req, res) => {
  const { initialPassword, ...u } = req.body ?? {};
  const message = await req.ctx.master.createUser(req.ctx.user, u, initialPassword);
  if (message) throw new BusinessError(message);
  res.json({ ok: true });
}));

masterRouter.put('/users/:id', handler(async (req, res) => {
  const message = await req.ctx.master.updateUser(
    req.ctx.user, { ...req.body, userId: Number(req.params.id) });
  if (message) throw new BusinessError(message);
  res.json({ ok: true });
}));

masterRouter.post('/users/:id/reset-password', requireAdmin, handler(async (req, res) => {
  const message = await req.ctx.auth.resetPassword(
    req.ctx.user, Number(req.params.id), req.body?.newPassword);
  if (message) throw new BusinessError(message);
  res.json({ ok: true });
}));

masterRouter.post('/users/:id/unlock', requireAdmin, handler(async (req, res) => {
  await req.ctx.auth.unlock(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

masterRouter.put('/users/:id/entra', requireAdmin, handler(async (req, res) => {
  const message = await req.ctx.auth.setEntraObjectId(
    req.ctx.user, Number(req.params.id), req.body?.objectId ?? null);
  if (message) throw new BusinessError(message);
  res.json({ ok: true });
}));

/*--- 勘定科目 ---*/
masterRouter.get('/accounts', handler(async (req, res) => {
  res.json(await req.ctx.master.listAccounts(!qBool(req, 'all'), qBool(req, 'includeSummary')));
}));

masterRouter.post('/accounts', requireAdmin, handler(async (req, res) => {
  await req.ctx.master.saveAccount(req.ctx.user, req.body, true);
  res.json({ ok: true });
}));

masterRouter.put('/accounts/:code', requireAdmin, handler(async (req, res) => {
  await req.ctx.master.saveAccount(req.ctx.user, { ...req.body, accountCode: req.params.code }, false);
  res.json({ ok: true });
}));

/*--- 税区分 ---*/
masterRouter.get('/tax-classes', handler(async (req, res) => {
  res.json(await req.ctx.master.listTaxClasses(!qBool(req, 'all')));
}));

/*--- 取引先 ---*/
masterRouter.get('/partners', handler(async (req, res) => {
  res.json(await req.ctx.master.listPartners(!qBool(req, 'all')));
}));

masterRouter.post('/partners', handler(async (req, res) => {
  await req.ctx.master.savePartner(req.ctx.user, req.body, true);
  res.json({ ok: true });
}));

masterRouter.put('/partners/:code', handler(async (req, res) => {
  await req.ctx.master.savePartner(req.ctx.user, { ...req.body, partnerCode: req.params.code }, false);
  res.json({ ok: true });
}));

/*--- 経費費目 ---*/
masterRouter.get('/categories', handler(async (req, res) => {
  res.json(await req.ctx.master.listCategories(!qBool(req, 'all')));
}));

masterRouter.post('/categories', requireAdmin, handler(async (req, res) => {
  await req.ctx.master.saveCategory(req.ctx.user, req.body, true);
  res.json({ ok: true });
}));

masterRouter.put('/categories/:code', requireAdmin, handler(async (req, res) => {
  await req.ctx.master.saveCategory(
    req.ctx.user, { ...req.body, categoryCode: req.params.code }, false);
  res.json({ ok: true });
}));

/*--- 会計期間 ---*/
masterRouter.get('/fiscal-years', handler(async (req, res) => {
  res.json({
    years: await req.ctx.master.listFiscalYears(),
    currentFiscalYear: await req.ctx.master.currentFiscalYear(),
  });
}));

masterRouter.get('/periods', handler(async (req, res) => {
  const year = qNum(req, 'year') ?? await req.ctx.master.currentFiscalYear();
  res.json(await req.ctx.master.listPeriods(year));
}));

/*--- 承認ルート・申請種別・経過措置 ---*/
masterRouter.get('/approval-rules', handler(async (req, res) => {
  res.json(await req.ctx.master.listApprovalRules(!qBool(req, 'all'), qStr(req, 'group')));
}));

masterRouter.get('/request-types', handler(async (req, res) => {
  res.json(await req.ctx.master.listRequestTypes(!qBool(req, 'all'), qBool(req, 'withFields')));
}));

masterRouter.get('/request-types/:code', handler(async (req, res) => {
  const t = await req.ctx.master.getRequestType(req.params.code);
  if (!t) throw new BusinessError('申請種別が見つかりません。', 404);
  res.json(t);
}));

masterRouter.get('/invoice-transitions', handler(async (req, res) => {
  res.json(await req.ctx.master.listInvoiceTransitions());
}));

/*--- 業態 ---*/
masterRouter.get('/business-types', handler(async (req, res) => {
  res.json({
    enabled: await req.ctx.features.getEnabledBusinessTypes(),
    all: [
      { value: Codes.BizRetail, label: Codes.BusinessTypeName(Codes.BizRetail) },
      { value: Codes.BizConstruction, label: Codes.BusinessTypeName(Codes.BizConstruction) },
      { value: Codes.BizManufacturing, label: Codes.BusinessTypeName(Codes.BizManufacturing) },
    ],
  });
}));

masterRouter.put('/business-types', requireAdmin, handler(async (req, res) => {
  const value = await req.ctx.features.setEnabledBusinessTypes(req.ctx.user, req.body?.enabled ?? []);
  res.json({ ok: true, value });
}));

/*--- 機能表示設定 ---*/
masterRouter.get('/features/:userId', handler(async (req, res) => {
  const target = await req.ctx.master.getUser(Number(req.params.userId));
  if (!target) throw new BusinessError('対象の利用者が見つかりません。', 404);
  res.json(await req.ctx.features.getVisibilityList(target));
}));

masterRouter.put('/features/:userId', handler(async (req, res) => {
  await req.ctx.features.saveOverrides(
    req.ctx.user, Number(req.params.userId), req.body?.settings ?? []);
  res.json({ ok: true });
}));

/*--- 監査ログ ---*/
masterRouter.get('/audit', requireAdmin, handler(async (req, res) => {
  res.json(await req.ctx.audit.search({
    from: qStr(req, 'from'), to: qStr(req, 'to'),
    loginId: qStr(req, 'loginId'), eventType: qStr(req, 'eventType'),
    keyword: qStr(req, 'keyword'), limit: qNum(req, 'limit', 500),
  }));
}));

masterRouter.get('/audit/event-types', requireAdmin, handler(async (req, res) => {
  res.json(await req.ctx.audit.listEventTypes());
}));
