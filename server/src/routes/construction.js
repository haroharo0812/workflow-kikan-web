/** 工事 : 工事マスタ・実行予算・出来高・工数・原価・配賦・積算・経審・請書。 */

import { Router } from 'express';
import { handler, requireLogin, qBool, qNum, qStr } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';
import { today } from '../db/values.js';

export const constructionRouter = Router();
constructionRouter.use(requireLogin);

function projectFilter(req) {
  return {
    from: qStr(req, 'from'),
    to: qStr(req, 'to'),
    status: qStr(req, 'status'),
    partnerCode: qStr(req, 'partnerCode'),
    deptCode: qStr(req, 'deptCode'),
    managerUserId: qNum(req, 'managerUserId'),
    keyword: qStr(req, 'keyword'),
    activeOnly: qBool(req, 'activeOnly'),
  };
}

/*============================================================
 * 工事マスタ
 *==========================================================*/

constructionRouter.get('/projects', handler(async (req, res) => {
  res.json(await req.ctx.project.search(projectFilter(req)));
}));

constructionRouter.get('/projects/new', handler(async (req, res) => {
  res.json(req.ctx.project.createNew(req.ctx.user));
}));

/** 原価を計上できる工事 (発注・経費・工数の入力候補)。 */
constructionRouter.get('/projects/open', handler(async (req, res) => {
  res.json(await req.ctx.project.listOpenProjects());
}));

/** 工事ごとの予算・実績・進捗。 */
constructionRouter.get('/projects/cost', handler(async (req, res) => {
  res.json(await req.ctx.project.listCost(projectFilter(req)));
}));

constructionRouter.get('/projects/:id', handler(async (req, res) => {
  const p = await req.ctx.project.get(Number(req.params.id));
  if (!p) throw new BusinessError('対象の工事が見つかりません。', 404);
  res.json(p);
}));

constructionRouter.get('/projects/:id/cost', handler(async (req, res) => {
  res.json(await req.ctx.project.getCost(Number(req.params.id)));
}));

constructionRouter.post('/projects/validate', handler(async (req, res) => {
  const p = normalizeProject(req.body, req.ctx.user);
  res.json(await req.ctx.project.validate(p, !!req.body?.isNew));
}));

constructionRouter.post('/projects', handler(async (req, res) => {
  res.json(await req.ctx.project.save(req.ctx.user, normalizeProject(req.body, req.ctx.user), true));
}));

constructionRouter.put('/projects/:id', handler(async (req, res) => {
  res.json(await req.ctx.project.save(req.ctx.user, {
    ...normalizeProject(req.body, req.ctx.user), projectId: Number(req.params.id),
  }, false));
}));

constructionRouter.post('/projects/:id/status', handler(async (req, res) => {
  res.json(await req.ctx.project.changeStatus(
    req.ctx.user, Number(req.params.id), req.body?.status, req.body?.note));
}));

constructionRouter.post('/projects/:id/complete', handler(async (req, res) => {
  res.json(await req.ctx.project.completeProject(
    req.ctx.user, Number(req.params.id),
    req.body?.completionDate || today(), req.body?.postJournal !== false));
}));

constructionRouter.post('/projects/:id/cancel-completion', handler(async (req, res) => {
  res.json(await req.ctx.project.cancelCompletion(
    req.ctx.user, Number(req.params.id), req.body?.reason));
}));

constructionRouter.delete('/projects/:id', handler(async (req, res) => {
  await req.ctx.project.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*============================================================
 * 実行予算
 *==========================================================*/

constructionRouter.get('/projects/:id/budgets', handler(async (req, res) => {
  res.json(await req.ctx.projectBudget.listBudgets(Number(req.params.id)));
}));

constructionRouter.get('/projects/:id/budgets/current', handler(async (req, res) => {
  res.json(await req.ctx.projectBudget.getCurrentBudget(Number(req.params.id)));
}));

/** 直前の版を引き継いだ、新しい版の下書き。 */
constructionRouter.get('/projects/:id/budgets/next', handler(async (req, res) => {
  res.json(await req.ctx.projectBudget.createNextVersion(Number(req.params.id)));
}));

constructionRouter.get('/budgets/:budgetId', handler(async (req, res) => {
  const b = await req.ctx.projectBudget.getBudget(Number(req.params.budgetId));
  if (!b) throw new BusinessError('対象の実行予算が見つかりません。', 404);
  res.json(b);
}));

constructionRouter.post('/budgets/validate', handler(async (req, res) => {
  const b = normalizeBudget(req.body);
  await req.ctx.projectBudget.recalculate(b);
  res.json({ budget: b, issues: await req.ctx.projectBudget.validateBudget(b) });
}));

constructionRouter.post('/budgets', handler(async (req, res) => {
  res.json(await req.ctx.projectBudget.saveBudget(req.ctx.user, normalizeBudget(req.body)));
}));

constructionRouter.put('/budgets/:budgetId', handler(async (req, res) => {
  res.json(await req.ctx.projectBudget.saveBudget(req.ctx.user, {
    ...normalizeBudget(req.body), budgetId: Number(req.params.budgetId),
  }));
}));

constructionRouter.post('/budgets/:budgetId/fix', handler(async (req, res) => {
  res.json(await req.ctx.projectBudget.fixBudget(req.ctx.user, Number(req.params.budgetId)));
}));

constructionRouter.delete('/budgets/:budgetId', handler(async (req, res) => {
  await req.ctx.projectBudget.deleteBudget(req.ctx.user, Number(req.params.budgetId));
  res.json({ ok: true });
}));

/*============================================================
 * 出来高査定
 *==========================================================*/

constructionRouter.get('/progress', handler(async (req, res) => {
  res.json(await req.ctx.projectBudget.listProgress(qNum(req, 'projectId'), qStr(req, 'periodYm')));
}));

/** 前回までの累計を引き継いだ、新しい査定の下書き。 */
constructionRouter.get('/progress/new', handler(async (req, res) => {
  const projectId = qNum(req, 'projectId');
  const periodYm = qStr(req, 'periodYm');
  if (!projectId || !periodYm) throw new BusinessError('工事と対象年月を指定してください。');
  res.json(await req.ctx.projectBudget.createProgress(projectId, periodYm));
}));

constructionRouter.post('/progress', handler(async (req, res) => {
  res.json(await req.ctx.projectBudget.saveProgress(req.ctx.user, normalizeProgress(req.body)));
}));

constructionRouter.put('/progress/:id', handler(async (req, res) => {
  res.json(await req.ctx.projectBudget.saveProgress(req.ctx.user, {
    ...normalizeProgress(req.body), progressId: Number(req.params.id),
  }));
}));

constructionRouter.post('/progress/:id/fix', handler(async (req, res) => {
  res.json(await req.ctx.projectBudget.fixProgress(req.ctx.user, Number(req.params.id)));
}));

constructionRouter.delete('/progress/:id', handler(async (req, res) => {
  await req.ctx.projectBudget.deleteProgress(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*============================================================
 * 工事進行基準の収益計上
 *==========================================================*/

constructionRouter.get('/revenue', handler(async (req, res) => {
  res.json(await req.ctx.projectBudget.listRevenue(qNum(req, 'projectId'), qNum(req, 'fiscalYear')));
}));

constructionRouter.get('/revenue/calculate', handler(async (req, res) => {
  const projectId = qNum(req, 'projectId');
  if (!projectId) throw new BusinessError('工事を選んでください。');

  res.json(await req.ctx.projectBudget.calculateRevenue(
    projectId,
    qNum(req, 'fiscalYear') ?? await req.ctx.master.currentFiscalYear(),
    qNum(req, 'periodNo', 1),
    qNum(req, 'progressRate', 0)));
}));

constructionRouter.post('/revenue', handler(async (req, res) => {
  const b = req.body ?? {};
  res.json(await req.ctx.projectBudget.postRevenue(req.ctx.user, {
    projectId: Number(b.projectId),
    fiscalYear: Number(b.fiscalYear),
    periodNo: Number(b.periodNo),
    recognizedRate: Number(b.recognizedRate ?? 0),
    revenueAmount: Number(b.revenueAmount ?? 0),
    costAmount: Number(b.costAmount ?? 0),
    remarks: b.remarks ?? null,
  }, b.journalDate || today(), b.postJournal !== false));
}));

/*============================================================
 * 工数
 *==========================================================*/

constructionRouter.get('/labor', handler(async (req, res) => {
  res.json(await req.ctx.projectLabor.search(
    qStr(req, 'from') ?? `${today().slice(0, 7)}-01`,
    qStr(req, 'to') ?? today(),
    qNum(req, 'projectId'),
    qBool(req, 'mine') ? req.ctx.user.userId : qNum(req, 'userId')));
}));

constructionRouter.get('/labor/default-rate', handler(async (req, res) => {
  res.json({ hourlyRate: await req.ctx.projectLabor.defaultHourlyRate() });
}));

constructionRouter.get('/labor/pending', handler(async (req, res) => {
  const periodYm = qStr(req, 'periodYm') ?? today().slice(0, 7).replace('-', '');
  res.json({ periodYm, rows: await req.ctx.projectLabor.pendingTransfers(periodYm) });
}));

constructionRouter.post('/labor/validate', handler(async (req, res) => {
  res.json(await req.ctx.projectLabor.validate(normalizeLabor(req.body, req.ctx.user)));
}));

constructionRouter.post('/labor', handler(async (req, res) => {
  res.json(await req.ctx.projectLabor.save(req.ctx.user, normalizeLabor(req.body, req.ctx.user)));
}));

constructionRouter.put('/labor/:id', handler(async (req, res) => {
  res.json(await req.ctx.projectLabor.save(req.ctx.user, {
    ...normalizeLabor(req.body, req.ctx.user), laborId: Number(req.params.id),
  }));
}));

constructionRouter.delete('/labor/:id', handler(async (req, res) => {
  await req.ctx.projectLabor.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

constructionRouter.post('/labor/transfer', handler(async (req, res) => {
  const b = req.body ?? {};
  res.json(await req.ctx.projectLabor.transferLabor(
    req.ctx.user, b.periodYm, b.journalDate || today(), b.postJournal !== false));
}));

/*============================================================
 * 配賦
 *==========================================================*/

constructionRouter.get('/allocation/rules', handler(async (req, res) => {
  res.json(await req.ctx.allocation.listRules(!qBool(req, 'includeInactive')));
}));

constructionRouter.get('/allocation/calculate', handler(async (req, res) => {
  const ruleCode = qStr(req, 'ruleCode');
  const periodYm = qStr(req, 'periodYm');
  if (!ruleCode || !periodYm) throw new BusinessError('配賦基準と対象年月を指定してください。');
  res.json(await req.ctx.allocation.calculate(ruleCode, periodYm));
}));

constructionRouter.get('/allocation/history', handler(async (req, res) => {
  res.json(await req.ctx.allocation.listHistory(qStr(req, 'periodYm')));
}));

constructionRouter.get('/allocation/:id/lines', handler(async (req, res) => {
  res.json(await req.ctx.allocation.listLines(Number(req.params.id)));
}));

constructionRouter.post('/allocation/execute', handler(async (req, res) => {
  const b = req.body ?? {};
  res.json(await req.ctx.allocation.execute(
    req.ctx.user, b.allocation, b.journalDate || today(), b.postJournal !== false));
}));

constructionRouter.post('/allocation/:id/cancel', handler(async (req, res) => {
  await req.ctx.allocation.cancel(req.ctx.user, Number(req.params.id), req.body?.reason);
  res.json({ ok: true });
}));

/*============================================================
 * 積算
 *==========================================================*/

constructionRouter.get('/estimates', handler(async (req, res) => {
  res.json(await req.ctx.estimate.search({
    from: qStr(req, 'from'), to: qStr(req, 'to'),
    status: qStr(req, 'status'), projectId: qNum(req, 'projectId'),
    keyword: qStr(req, 'keyword'),
  }));
}));

constructionRouter.get('/estimates/new', handler(async (req, res) => {
  res.json(await req.ctx.estimate.createNew(req.ctx.user));
}));

constructionRouter.get('/estimates/masters', handler(async (req, res) => {
  res.json({
    costItems: await req.ctx.estimate.listCostItems(),
    unitPrices: await req.ctx.estimate.listUnitPrices(qStr(req, 'keyword'), qStr(req, 'costType')),
    composites: await req.ctx.estimate.listComposites(true),
    defaultRates: await req.ctx.estimate.defaultRates(),
    constructionTypes: await req.ctx.keishin.listConstructionTypes(),
  });
}));

constructionRouter.get('/estimates/:id', handler(async (req, res) => {
  const e = await req.ctx.estimate.get(Number(req.params.id));
  if (!e) throw new BusinessError('積算が見つかりません。', 404);
  res.json(e);
}));

constructionRouter.post('/estimates/recalculate', handler(async (req, res) => {
  res.json(await req.ctx.estimate.recalculate(normalizeEstimate(req.body, req.ctx.user)));
}));

constructionRouter.post('/estimates', handler(async (req, res) => {
  res.json(await req.ctx.estimate.save(req.ctx.user, normalizeEstimate(req.body, req.ctx.user)));
}));

constructionRouter.put('/estimates/:id', handler(async (req, res) => {
  res.json(await req.ctx.estimate.save(req.ctx.user, {
    ...normalizeEstimate(req.body, req.ctx.user), estimateId: Number(req.params.id),
  }));
}));

constructionRouter.post('/estimates/:id/fix', handler(async (req, res) => {
  res.json(await req.ctx.estimate.fix(req.ctx.user, Number(req.params.id)));
}));

constructionRouter.post('/estimates/:id/cancel', handler(async (req, res) => {
  res.json(await req.ctx.estimate.cancel(req.ctx.user, Number(req.params.id), req.body?.reason));
}));

constructionRouter.delete('/estimates/:id', handler(async (req, res) => {
  await req.ctx.estimate.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/** 確定した積算から販売見積を作って保存する。 */
constructionRouter.post('/estimates/:id/sales-quote', handler(async (req, res) => {
  const id = Number(req.params.id);
  const draft = await req.ctx.estimate.buildSalesQuote(id);
  const saved = await req.ctx.salesQuotation.save(req.ctx.user, draft);
  await req.ctx.estimate.linkSalesQuote(req.ctx.user, id, saved.salesQuotationId);
  res.json(saved);
}));

/** 確定した積算から実行予算を作って保存する。 */
constructionRouter.post('/estimates/:id/budget', handler(async (req, res) => {
  const id = Number(req.params.id);
  const e = await req.ctx.estimate.get(id);
  if (!e?.projectId) throw new BusinessError('この積算には工事が紐づいていません。先に工事を選んでください。');

  const draft = await req.ctx.projectBudget.createNextVersion(e.projectId);
  draft.title = `積算 ${e.estimateNo} から`;
  draft.lines = await req.ctx.estimate.buildBudgetLines(id);

  const saved = await req.ctx.projectBudget.saveBudget(req.ctx.user, draft);
  await req.ctx.estimate.linkProjectBudget(req.ctx.user, id, saved.budgetId);
  res.json(saved);
}));

/*============================================================
 * 経営事項審査
 *==========================================================*/

constructionRouter.get('/keishin', handler(async (req, res) => {
  res.json(await req.ctx.keishin.listKeishin());
}));

constructionRouter.get('/keishin/masters', handler(async (req, res) => {
  res.json({
    constructionTypes: await req.ctx.keishin.listConstructionTypes(),
    engineers: await req.ctx.keishin.listEngineers(!qBool(req, 'includeRetired')),
    scoreRules: await req.ctx.keishin.listScoreRules(qStr(req, 'ruleType')),
    provisionalCount: await req.ctx.keishin.countProvisionalRules(),
  });
}));

constructionRouter.get('/keishin/history', handler(async (req, res) => {
  res.json(await req.ctx.keishin.getProjectHistory(
    qNum(req, 'fiscalYear', 0), qStr(req, 'constTypeCode')));
}));

constructionRouter.get('/keishin/:id', handler(async (req, res) => {
  const k = await req.ctx.keishin.get(Number(req.params.id));
  if (!k) throw new BusinessError('経審が見つかりません。', 404);
  res.json(k);
}));

constructionRouter.post('/keishin', handler(async (req, res) => {
  const b = req.body ?? {};
  res.json(await req.ctx.keishin.create(
    req.ctx.user, Number(b.fiscalYear), b.baseDate || today(), b.title ?? '経営事項審査'));
}));

constructionRouter.put('/keishin/:id', handler(async (req, res) => {
  res.json(await req.ctx.keishin.save(req.ctx.user, {
    ...normalizeKeishin(req.body), keishinId: Number(req.params.id),
  }));
}));

constructionRouter.delete('/keishin/:id', handler(async (req, res) => {
  await req.ctx.keishin.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

constructionRouter.post('/keishin/:id/collect-works', handler(async (req, res) => {
  res.json(await req.ctx.keishin.collectWorks(req.ctx.user, Number(req.params.id)));
}));

constructionRouter.post('/keishin/:id/collect-engineers', handler(async (req, res) => {
  res.json(await req.ctx.keishin.collectEngineers(req.ctx.user, Number(req.params.id)));
}));

constructionRouter.post('/keishin/:id/calculate', handler(async (req, res) => {
  res.json(await req.ctx.keishin.calculate(req.ctx.user, Number(req.params.id)));
}));

constructionRouter.post('/keishin/:id/submit', handler(async (req, res) => {
  res.json(await req.ctx.keishin.submit(req.ctx.user, Number(req.params.id)));
}));

constructionRouter.put('/keishin/:id/work', handler(async (req, res) => {
  const b = req.body ?? {};
  await req.ctx.keishin.saveWork(req.ctx.user, {
    keishinId: Number(req.params.id),
    constTypeCode: b.constTypeCode,
    fiscalYear: Number(b.fiscalYear),
    primePublicAmount: Number(b.primePublicAmount ?? 0),
    primePrivateAmount: Number(b.primePrivateAmount ?? 0),
    subAmount: Number(b.subAmount ?? 0),
  });
  res.json(await req.ctx.keishin.get(Number(req.params.id)));
}));

/*--- 技術職員・許可業種・換算表 ---*/

constructionRouter.post('/engineers', handler(async (req, res) => {
  res.json(await req.ctx.keishin.saveEngineer(req.ctx.user, normalizeEngineer(req.body)));
}));

constructionRouter.put('/engineers/:id', handler(async (req, res) => {
  res.json(await req.ctx.keishin.saveEngineer(req.ctx.user, {
    ...normalizeEngineer(req.body), engineerId: Number(req.params.id),
  }));
}));

constructionRouter.delete('/engineers/:id', handler(async (req, res) => {
  await req.ctx.keishin.deleteEngineer(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

constructionRouter.put('/construction-types/:code', handler(async (req, res) => {
  const b = req.body ?? {};
  await req.ctx.keishin.saveConstructionType(req.ctx.user, {
    constTypeCode: req.params.code,
    constTypeName: b.constTypeName ?? '',
    isLicensed: !!b.isLicensed,
    isSpecific: !!b.isSpecific,
    licenseNo: b.licenseNo ?? null,
    licenseDate: b.licenseDate || null,
  });
  res.json({ ok: true });
}));

constructionRouter.put('/score-rules/:id', handler(async (req, res) => {
  const b = req.body ?? {};
  await req.ctx.keishin.saveScoreRule(req.ctx.user, {
    scoreRuleId: Number(req.params.id),
    ruleType: b.ruleType ?? '',
    lowerBound: Number(b.lowerBound ?? 0),
    upperBound: b.upperBound === null || b.upperBound === '' ? null : Number(b.upperBound),
    slope: Number(b.slope ?? 0),
    intercept: Number(b.intercept ?? 0),
    minScore: b.minScore === null || b.minScore === '' ? null : Number(b.minScore),
    maxScore: b.maxScore === null || b.maxScore === '' ? null : Number(b.maxScore),
    description: b.description ?? null,
  });
  res.json({ ok: true });
}));

/*============================================================
 * 注文請書
 *==========================================================*/

constructionRouter.get('/acceptances', handler(async (req, res) => {
  res.json(await req.ctx.acceptance.search({
    status: qStr(req, 'status'), partnerCode: qStr(req, 'partnerCode'),
    from: qStr(req, 'from'), to: qStr(req, 'to'),
    overdueOnly: qBool(req, 'overdueOnly'),
  }));
}));

constructionRouter.get('/acceptances/pending-orders', handler(async (req, res) => {
  res.json(await req.ctx.acceptance.listOrdersWithoutAcceptance());
}));

constructionRouter.get('/acceptances/overdue-count', handler(async (req, res) => {
  res.json({ count: await req.ctx.acceptance.countOverdue() });
}));

constructionRouter.get('/acceptances/:id', handler(async (req, res) => {
  const a = await req.ctx.acceptance.get(Number(req.params.id));
  if (!a) throw new BusinessError('請書の記録が見つかりません。', 404);
  res.json(a);
}));

/** 印刷用の注文書 HTML。 */
constructionRouter.get('/orders/:orderId/sheet', handler(async (req, res) => {
  res.type('html').send(await req.ctx.acceptance.buildOrderSheetHtml(Number(req.params.orderId)));
}));

constructionRouter.post('/acceptances/issue', handler(async (req, res) => {
  const b = req.body ?? {};
  res.json(await req.ctx.acceptance.issue(
    req.ctx.user, Number(b.purchaseOrderId), b.sendMethod ?? 'MAIL',
    b.sentDate || today(), b.dueDate || null));
}));

constructionRouter.post('/acceptances/:id/receive', handler(async (req, res) => {
  const b = req.body ?? {};
  res.json(await req.ctx.acceptance.receive(
    req.ctx.user, Number(req.params.id), b.receivedDate || today(),
    b.receiveMethod ?? 'MAIL', Number(b.acceptedAmount ?? 0),
    b.evidenceId ?? null, b.remarks ?? null));
}));

for (const path of ['reject', 'waive']) {
  constructionRouter.post(`/acceptances/:id/${path}`, handler(async (req, res) => {
    res.json(await req.ctx.acceptance[path](req.ctx.user, Number(req.params.id), req.body?.reason));
  }));
}

constructionRouter.post('/acceptances/:id/remind', handler(async (req, res) => {
  res.json(await req.ctx.acceptance.remind(req.ctx.user, Number(req.params.id)));
}));

constructionRouter.delete('/acceptances/:id', handler(async (req, res) => {
  await req.ctx.acceptance.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*============================================================
 * 画面から来た値を整える
 *==========================================================*/

function num(v, fallback = 0) {
  return v === '' || v === null || v === undefined ? fallback : Number(v);
}

function normalizeProject(body, user) {
  const b = body ?? {};
  return {
    projectId: num(b.projectId),
    projectCode: String(b.projectCode ?? '').trim(),
    projectName: b.projectName ?? '',
    projectKana: b.projectKana ?? null,
    partnerCode: b.partnerCode ?? '',
    deptCode: b.deptCode || user.deptCode,
    managerUserId: b.managerUserId ? Number(b.managerUserId) : null,
    siteAddress: b.siteAddress ?? null,
    contractAmount: num(b.contractAmount),
    contractDate: b.contractDate || null,
    startDate: b.startDate || null,
    endDate: b.endDate || null,
    actualEndDate: b.actualEndDate || null,
    recognitionMethod: b.recognitionMethod ?? 'COMPLETED',
    isJv: !!b.isJv,
    jvShareRate: num(b.jvShareRate, 100),
    isSponsor: !!b.isSponsor,
    status: b.status ?? 'PLANNED',
    remarks: b.remarks ?? null,
    isActive: b.isActive !== false,
    rowVer: b.rowVer ?? null,
    jvMembers: (b.jvMembers ?? []).map((m) => ({
      partnerCode: m.partnerCode || null,
      memberName: m.memberName ?? '',
      shareRate: num(m.shareRate),
      isSelf: !!m.isSelf,
      isSponsor: !!m.isSponsor,
      remarks: m.remarks ?? null,
    })),
  };
}

function normalizeBudget(body) {
  const b = body ?? {};
  return {
    budgetId: num(b.budgetId),
    projectId: Number(b.projectId),
    version: num(b.version, 1),
    title: b.title ?? '',
    budgetDate: b.budgetDate || today(),
    totalAmount: 0, netAmount: 0,
    status: b.status ?? 'DRAFT',
    remarks: b.remarks ?? null,
    rowVer: b.rowVer ?? null,
    lines: (b.lines ?? []).map((l, i) => ({
      lineNo: i + 1,
      costCategory: l.costCategory ?? 'MATERIAL',
      itemName: l.itemName ?? '',
      spec: l.spec ?? null,
      quantity: num(l.quantity, 1),
      unitName: l.unitName ?? null,
      unitPrice: num(l.unitPrice),
      amount: 0,
      remarks: l.remarks ?? null,
    })),
  };
}

function normalizeProgress(body) {
  const b = body ?? {};
  return {
    progressId: num(b.progressId),
    projectId: Number(b.projectId),
    periodYm: b.periodYm ?? '',
    assessmentDate: b.assessmentDate || today(),
    progressRate: num(b.progressRate),
    assessedAmount: num(b.assessedAmount),
    previousAmount: num(b.previousAmount),
    status: b.status ?? 'DRAFT',
    remarks: b.remarks ?? null,
    rowVer: b.rowVer ?? null,
  };
}

function normalizeLabor(body, user) {
  const b = body ?? {};
  return {
    laborId: num(b.laborId),
    projectId: Number(b.projectId ?? 0),
    userId: b.userId ? Number(b.userId) : user.userId,
    workDate: b.workDate || today(),
    hours: num(b.hours),
    hourlyRate: num(b.hourlyRate),
    workType: b.workType ?? null,
    description: b.description ?? null,
  };
}

function normalizeEstimate(body, user) {
  const b = body ?? {};
  return {
    estimateId: num(b.estimateId),
    estimateNo: b.estimateNo ?? '',
    projectId: b.projectId ? Number(b.projectId) : null,
    partnerCode: b.partnerCode || null,
    deptCode: b.deptCode || user.deptCode,
    title: b.title ?? '',
    constTypeCode: b.constTypeCode || null,
    siteAddress: b.siteAddress ?? null,
    estimateDate: b.estimateDate || today(),
    status: b.status ?? 'DRAFT',
    materialCost: 0, laborCost: 0, subconCost: 0, machineCost: 0, otherCost: 0, directCost: 0,
    commonTempRate: num(b.commonTempRate), commonTempCost: 0,
    siteMgmtRate: num(b.siteMgmtRate), siteMgmtCost: 0,
    generalAdminRate: num(b.generalAdminRate), generalAdminCost: 0,
    netAmount: 0, taxCode: b.taxCode || null, taxAmount: 0, totalAmount: 0,
    quotedAmount: num(b.quotedAmount),
    remarks: b.remarks ?? null,
    rowVer: b.rowVer ?? null,
    lines: (b.lines ?? []).map((l, i) => ({
      lineNo: i + 1,
      itemLevel: num(l.itemLevel, 3),
      costItemCode: l.costItemCode || null,
      compositeCode: l.compositeCode || null,
      priceCode: l.priceCode || null,
      itemName: l.itemName ?? '',
      spec: l.spec ?? null,
      costType: l.costType ?? 'MATERIAL',
      unitName: l.unitName ?? null,
      quantity: num(l.quantity),
      unitPrice: num(l.unitPrice),
      amount: num(l.amount),
      remarks: l.remarks ?? null,
    })),
  };
}

function normalizeKeishin(body) {
  const b = body ?? {};
  return {
    keishinId: num(b.keishinId),
    title: b.title ?? '',
    baseDate: b.baseDate || today(),
    fiscalYear: Number(b.fiscalYear),
    averageYears: num(b.averageYears, 3),
    equityAmount: num(b.equityAmount),
    averageProfit: num(b.averageProfit),
    analysisScoreA: num(b.analysisScoreA),
    analysisAgency: b.analysisAgency ?? null,
    analysisDate: b.analysisDate || null,
    hasHealthInsurance: !!b.hasHealthInsurance,
    hasPensionInsurance: !!b.hasPensionInsurance,
    hasEmploymentInsurance: !!b.hasEmploymentInsurance,
    hasRetirementPlan: !!b.hasRetirementPlan,
    hasLegalWelfare: !!b.hasLegalWelfare,
    hasIso9001: !!b.hasIso9001,
    hasIso14001: !!b.hasIso14001,
    hasEcoAction21: !!b.hasEcoAction21,
    violationCount: num(b.violationCount),
    status: b.status ?? 'DRAFT',
    remarks: b.remarks ?? null,
  };
}

function normalizeEngineer(body) {
  const b = body ?? {};
  return {
    engineerId: num(b.engineerId),
    employeeCode: b.employeeCode || null,
    engineerName: b.engineerName ?? '',
    engineerKana: b.engineerKana ?? null,
    birthDate: b.birthDate || null,
    hireDate: b.hireDate || null,
    gradeCode: b.gradeCode ?? 'OTHER',
    qualificationName: b.qualificationName ?? null,
    constTypeCode1: b.constTypeCode1 || null,
    constTypeCode2: b.constTypeCode2 || null,
    cpdUnits: num(b.cpdUnits),
    isRetired: !!b.isRetired,
    remarks: b.remarks ?? null,
    isActive: b.isActive !== false,
  };
}
