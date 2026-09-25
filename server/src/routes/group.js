/** グループ会社 : 会社マスタ・連結決算・連結精算表・統合 BI・連結税務。 */

import { Router } from 'express';
import { handler, requireLogin, requireAdmin, qNum, qStr } from '../lib/http.js';
import * as provision from '../services/company-provision.js';
import { today } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';

export const groupRouter = Router();
groupRouter.use(requireLogin);

async function fiscalYear(req) {
  return qNum(req, 'fiscalYear') ?? await req.ctx.master.currentFiscalYear();
}

/*============================================================
 * グループ会社
 *==========================================================*/

groupRouter.get('/companies', handler(async (req, res) => {
  res.json(await req.ctx.companyMaster.listWithStatus());
}));

groupRouter.get('/companies/new', handler(async (req, res) => {
  res.json(req.ctx.companyMaster.createNew());
}));

groupRouter.get('/control-config', handler(async (req, res) => {
  res.json(await req.ctx.companyMaster.loadControlConfig());
}));

groupRouter.post('/control-config', handler(async (req, res) => {
  res.json(await req.ctx.companyMaster.saveControlConfig(req.ctx.user, req.body ?? {}));
}));

groupRouter.get('/companies/:code', handler(async (req, res) => {
  const c = await req.ctx.companyMaster.get(req.params.code);
  if (!c) return res.status(404).json({ message: '対象の会社が見つかりません。' });
  return res.json(c);
}));

groupRouter.get('/companies/:code/users', handler(async (req, res) => {
  res.json(await req.ctx.companyMaster.listCompanyUsers(req.params.code));
}));

groupRouter.post('/companies/:code/users', handler(async (req, res) => {
  res.json(await req.ctx.companyMaster.setCompanyUsers(
    req.ctx.user, req.params.code, req.body?.loginIds ?? []));
}));

groupRouter.post('/companies/validate', handler(async (req, res) => {
  res.json(req.ctx.companyMaster.validate(req.body ?? {}));
}));

groupRouter.post('/companies/test', handler(async (req, res) => {
  const error = await req.ctx.companyMaster.testCompany(req.body ?? {});
  res.json({ ok: error === null, message: error ?? '接続できました。' });
}));

groupRouter.post('/companies', handler(async (req, res) => {
  res.json(await req.ctx.companyMaster.save(req.ctx.user, req.body ?? {}));
}));

/**
 * その会社のデータベースを作る。
 *
 * 会社を足しただけでは中身が無い。ここで同じスキーマと初期マスタを入れて、
 * ログインできる状態にする。db-setup.js と同じ手順を通る。
 *
 * recreate を付けると、もうテーブルがあっても作り直す。
 * その会社の業務データは消えるので、画面側で必ず確認を取ること。
 */
groupRouter.post('/companies/:code/provision', requireAdmin, handler(async (req, res) => {
  const company = await req.ctx.companyMaster.get(req.params.code);
  if (!company) throw new BusinessError('会社が見つかりません。', 404);

  const recreate = req.body?.recreate === true;
  const result = await provision.provision(company, { recreate });

  res.json({
    companyCode: company.companyCode,
    databaseName: company.databaseName,
    scripts: result.scripts,
    message: `${company.companyCode} ${company.companyName} のデータベースを作りました。`,
  });
}));

/** その会社のデータベースが、もう使える状態にあるか。 */
groupRouter.get('/companies/:code/ready', handler(async (req, res) => {
  const company = await req.ctx.companyMaster.get(req.params.code);
  if (!company) throw new BusinessError('会社が見つかりません。', 404);

  res.json({ ready: await provision.isReady(company), missing: provision.missingScripts() });
}));

/*============================================================
 * 連結決算
 *==========================================================*/

groupRouter.get('/consolidations', handler(async (req, res) => {
  res.json(await req.ctx.consolidation.listConsolidations());
}));

groupRouter.get('/consol-accounts', handler(async (req, res) => {
  res.json(await req.ctx.consolidation.listAccounts(true));
}));

groupRouter.get('/consol-mappings', handler(async (req, res) => {
  res.json(await req.ctx.consolidation.listMappings(qStr(req, 'companyCode')));
}));

groupRouter.post('/consol-mappings', handler(async (req, res) => {
  res.json(await req.ctx.consolidation.saveMapping(req.ctx.user, req.body ?? {}));
}));

groupRouter.delete('/consol-mappings/:id', handler(async (req, res) => {
  await req.ctx.consolidation.deleteMapping(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

groupRouter.post('/consolidations', handler(async (req, res) => {
  const year = Number(req.body?.fiscalYear) || await req.ctx.master.currentFiscalYear();
  const period = Number(req.body?.periodNo) || 13;

  res.json(await req.ctx.consolidation.create(
    req.ctx.user, year, period,
    req.body?.title || `${year}年度 連結決算`,
    req.body?.baseDate || today()));
}));

groupRouter.get('/consolidations/:id', handler(async (req, res) => {
  const c = await req.ctx.consolidation.get(Number(req.params.id));
  if (!c) return res.status(404).json({ message: '対象の連結が見つかりません。' });
  return res.json(c);
}));

/**
 * 各社の残高をまとめて取り込む。
 *
 * 取込は会社ごとに独立しているため、分散処理のジョブとして流す。
 * 進み具合は「処理分散」の画面でシャード単位に追える。
 */
groupRouter.post('/consolidations/:id/import', handler(async (req, res) => {
  const id = Number(req.params.id);

  const c = await req.ctx.consolidation.get(id);
  if (!c) throw new BusinessError('連結が見つかりません。');
  if (!c.isEditable) throw new BusinessError('確定済みの連結は変更できません。');

  const targets = c.companies.map((x) => ({ key: x.companyCode, label: x.companyName }));

  const run = await req.ctx.jobRunner.createAndRun(
    Codes.JobConsolImport, `${c.consolNo} 各社残高の取込`, null, targets,
    (shard) => req.ctx.consolidation.importOneCompany(id, shard.shardKey),
    { requestedBy: req.ctx.user.loginId });

  await req.ctx.consolidation.finishImport(req.ctx.user, id);

  // 取込の結果は t_consol_company に入っているので、読み直して返す
  const after = await req.ctx.consolidation.get(id);

  res.json({
    jobId: run.jobId,
    summary: run.summary,
    errors: run.errors,
    results: after.companies.map((x) => ({
      companyCode: x.companyCode,
      companyName: x.companyName,
      accountCount: x.accountCount,
      errorMessage: x.errorMessage,
    })),
    consolidation: after,
  });
}));

/** 1 社分だけ取り込む (分散処理の 1 シャードに当たる)。 */
groupRouter.post('/consolidations/:id/import/:company', handler(async (req, res) => {
  const n = await req.ctx.consolidation.importOneCompany(
    Number(req.params.id), req.params.company);

  await req.ctx.consolidation.finishImport(req.ctx.user, Number(req.params.id));
  res.json({ accountCount: n });
}));

groupRouter.get('/consolidations/:id/interco', handler(async (req, res) => {
  res.json(await req.ctx.consolidation.listInterco(Number(req.params.id)));
}));

/** 内部取引を抽出して照合する。取込と同じく、会社ごとのジョブとして流す。 */
groupRouter.post('/consolidations/:id/interco', handler(async (req, res) => {
  const id = Number(req.params.id);

  const c = await req.ctx.consolidation.get(id);
  if (!c) throw new BusinessError('連結が見つかりません。');
  if (!c.isEditable) throw new BusinessError('確定済みの連結は変更できません。');

  const targets = c.companies
    .filter((x) => x.consolidationScope !== Codes.ConsolNone)
    .map((x) => ({ key: x.companyCode, label: x.companyName }));

  const run = await req.ctx.jobRunner.createAndRun(
    Codes.JobConsolInterco, `${c.consolNo} 内部取引の抽出`, null, targets,
    (shard) => req.ctx.consolidation.extractIntercoFor(id, shard.shardKey),
    { requestedBy: req.ctx.user.loginId });

  await req.ctx.consolidation.matchInterco(id);

  res.json({
    jobId: run.jobId,
    summary: run.summary,
    errors: run.errors,
    interco: await req.ctx.consolidation.listInterco(id),
  });
}));

groupRouter.get('/consolidations/:id/eliminations', handler(async (req, res) => {
  res.json(await req.ctx.consolidation.listEliminations(Number(req.params.id)));
}));

groupRouter.post('/consolidations/:id/eliminations', handler(async (req, res) => {
  res.json(await req.ctx.consolidation.saveElimination(req.ctx.user, {
    ...req.body, consolidationId: Number(req.params.id),
  }));
}));

groupRouter.post('/consolidations/:id/eliminations/auto', handler(async (req, res) => {
  res.json(await req.ctx.consolidation.generateAutoEliminations(
    req.ctx.user, Number(req.params.id)));
}));

groupRouter.delete('/eliminations/:elimId', handler(async (req, res) => {
  await req.ctx.consolidation.deleteElimination(req.ctx.user, Number(req.params.elimId));
  res.json({ ok: true });
}));

groupRouter.post('/consolidations/:id/fix', handler(async (req, res) => {
  res.json(await req.ctx.consolidation.fix(req.ctx.user, Number(req.params.id)));
}));

groupRouter.post('/consolidations/:id/unfix', handler(async (req, res) => {
  res.json(await req.ctx.consolidation.unfix(req.ctx.user, Number(req.params.id)));
}));

groupRouter.delete('/consolidations/:id', handler(async (req, res) => {
  await req.ctx.consolidation.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*============================================================
 * 連結精算表・財務諸表
 *==========================================================*/

groupRouter.get('/consolidations/:id/worksheet', handler(async (req, res) => {
  const id = Number(req.params.id);

  res.json({
    consolidation: await req.ctx.consolidation.get(id),
    rows: await req.ctx.consolidation.getWorksheet(id),
    summary: await req.ctx.consolidation.getProfitSummary(id),
  });
}));

groupRouter.get('/consolidations/:id/statement', handler(async (req, res) => {
  res.json(await req.ctx.consolidation.getStatement(
    Number(req.params.id), qStr(req, 'statementType') || 'BS'));
}));

/*============================================================
 * 統合 BI・連結税務
 *==========================================================*/

groupRouter.get('/bi', handler(async (req, res) => {
  res.json(await req.ctx.groupBi.getDashboard(await fiscalYear(req), qNum(req, 'periodNo')));
}));

groupRouter.get('/tax', handler(async (req, res) => {
  res.json(await req.ctx.groupBi.calculateGroupTax(
    await fiscalYear(req), qNum(req, 'taxRate') ?? 23.2));
}));
