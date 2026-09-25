/** 製造 : 工程・ロット・在庫・生産計画・所要量計算・設備負荷・外注加工。 */

import { Router } from 'express';
import { handler, requireLogin, qBool, qNum, qStr } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';
import { today } from '../db/values.js';

export const manufacturingRouter = Router();
manufacturingRouter.use(requireLogin);

/*============================================================
 * 工程マスタ・標準工順
 *==========================================================*/

manufacturingRouter.get('/processes', handler(async (req, res) => {
  res.json(await req.ctx.manufacturing.listProcesses(!qBool(req, 'includeInactive')));
}));

manufacturingRouter.post('/processes', handler(async (req, res) => {
  res.json(await req.ctx.manufacturing.saveProcess(req.ctx.user, normalizeProcess(req.body), true));
}));

manufacturingRouter.put('/processes/:code', handler(async (req, res) => {
  res.json(await req.ctx.manufacturing.saveProcess(
    req.ctx.user, { ...normalizeProcess(req.body), processCode: req.params.code }, false));
}));

manufacturingRouter.delete('/processes/:code', handler(async (req, res) => {
  await req.ctx.manufacturing.deleteProcess(req.ctx.user, req.params.code);
  res.json({ ok: true });
}));

manufacturingRouter.get('/products/:code/processes', handler(async (req, res) => {
  res.json(await req.ctx.manufacturing.listProductProcesses(req.params.code));
}));

manufacturingRouter.put('/products/:code/processes', handler(async (req, res) => {
  res.json(await req.ctx.manufacturing.saveProductProcesses(
    req.ctx.user, req.params.code,
    (req.body?.processes ?? []).map((p) => ({
      processCode: p.processCode,
      standardHours: Number(p.standardHours ?? 0),
      remarks: p.remarks ?? null,
    }))));
}));

/*============================================================
 * 製造ロット
 *==========================================================*/

manufacturingRouter.get('/lots', handler(async (req, res) => {
  res.json(await req.ctx.manufacturing.searchLots({
    from: qStr(req, 'from'), to: qStr(req, 'to'), status: qStr(req, 'status'),
    productCode: qStr(req, 'productCode'), deptCode: qStr(req, 'deptCode'),
    keyword: qStr(req, 'keyword'),
  }));
}));

/** 製品と数量から、標準工順と構成品を写したロット (未保存) を組み立てる。 */
manufacturingRouter.get('/lots/build', handler(async (req, res) => {
  const productCode = qStr(req, 'productCode');
  if (!productCode) throw new BusinessError('製品を選んでください。');

  res.json(await req.ctx.manufacturing.buildLot(
    productCode, qNum(req, 'quantity', 1),
    qStr(req, 'deptCode') ?? req.ctx.user.deptCode,
    qStr(req, 'planDate') ?? today()));
}));

manufacturingRouter.get('/lots/:id', handler(async (req, res) => {
  const lot = await req.ctx.manufacturing.getLot(Number(req.params.id));
  if (!lot) throw new BusinessError('対象のロットが見つかりません。', 404);
  res.json(lot);
}));

manufacturingRouter.post('/lots', handler(async (req, res) => {
  res.json(await req.ctx.manufacturing.saveLot(req.ctx.user, normalizeLot(req.body, req.ctx.user)));
}));

manufacturingRouter.put('/lots/:id', handler(async (req, res) => {
  res.json(await req.ctx.manufacturing.saveLot(req.ctx.user, {
    ...normalizeLot(req.body, req.ctx.user), lotId: Number(req.params.id),
  }));
}));

manufacturingRouter.post('/lots/:id/release', handler(async (req, res) => {
  res.json(await req.ctx.manufacturing.releaseLot(req.ctx.user, Number(req.params.id)));
}));

manufacturingRouter.post('/lots/:id/issue-materials', handler(async (req, res) => {
  res.json(await req.ctx.manufacturing.issueMaterials(
    req.ctx.user, Number(req.params.id), req.body?.issueDate || today()));
}));

manufacturingRouter.post('/lots/:id/complete', handler(async (req, res) => {
  const b = req.body ?? {};
  res.json(await req.ctx.manufacturing.completeLot(
    req.ctx.user, Number(req.params.id),
    Number(b.completedQty ?? 0), Number(b.defectQty ?? 0),
    b.finishDate || today(), b.postJournal !== false));
}));

manufacturingRouter.post('/lots/:id/cancel', handler(async (req, res) => {
  res.json(await req.ctx.manufacturing.cancelLot(req.ctx.user, Number(req.params.id), req.body?.reason));
}));

manufacturingRouter.delete('/lots/:id', handler(async (req, res) => {
  await req.ctx.manufacturing.deleteLot(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

manufacturingRouter.post('/lot-processes/:id/complete', handler(async (req, res) => {
  const b = req.body ?? {};
  res.json(await req.ctx.manufacturing.completeProcess(
    req.ctx.user, Number(req.params.id), Number(b.actualHours ?? 0),
    b.workerUserId ? Number(b.workerUserId) : null, b.remarks ?? null));
}));

/*============================================================
 * 在庫
 *==========================================================*/

manufacturingRouter.get('/inventory', handler(async (req, res) => {
  res.json({
    stock: await req.ctx.inventory.listStock({
      stockState: qStr(req, 'stockState'),
      productCode: qStr(req, 'productCode'),
      keyword: qStr(req, 'keyword'),
    }),
    summary: await req.ctx.inventory.summary(),
  });
}));

manufacturingRouter.get('/inventory/moves', handler(async (req, res) => {
  res.json(await req.ctx.inventory.listMoves({
    from: qStr(req, 'from'), to: qStr(req, 'to'),
    productCode: qStr(req, 'productCode'), stockState: qStr(req, 'stockState'),
  }));
}));

manufacturingRouter.post('/inventory/receive', handler(async (req, res) => {
  const b = req.body ?? {};
  await req.ctx.inventory.receive(
    req.ctx.user, b.productCode, b.stockState, Number(b.quantity ?? 0), Number(b.unitCost ?? 0),
    b.moveDate || today(), 'MANUAL', null, b.description ?? null);
  res.json({ ok: true });
}));

manufacturingRouter.post('/inventory/issue', handler(async (req, res) => {
  const b = req.body ?? {};
  await req.ctx.inventory.issue(
    req.ctx.user, b.productCode, b.stockState, Number(b.quantity ?? 0),
    b.moveDate || today(), 'MANUAL', null, b.description ?? null);
  res.json({ ok: true });
}));

manufacturingRouter.post('/inventory/adjust', handler(async (req, res) => {
  const b = req.body ?? {};
  await req.ctx.inventory.adjust(
    req.ctx.user, b.productCode, b.stockState, Number(b.actualQuantity ?? 0),
    b.moveDate || today(), b.reason);
  res.json({ ok: true });
}));

/*============================================================
 * 作業区・生産計画
 *==========================================================*/

manufacturingRouter.get('/workcenters', handler(async (req, res) => {
  res.json(await req.ctx.production.listWorkcenters(!qBool(req, 'includeInactive')));
}));

manufacturingRouter.put('/workcenters/:code', handler(async (req, res) => {
  const b = req.body ?? {};
  await req.ctx.production.saveWorkcenter(req.ctx.user, {
    workcenterCode: req.params.code,
    workcenterName: b.workcenterName ?? '',
    deptCode: b.deptCode || null,
    isSubcontract: !!b.isSubcontract,
    partnerCode: b.partnerCode || null,
    dailyHours: Number(b.dailyHours ?? 8),
    parallelCount: Number(b.parallelCount ?? 1),
    efficiency: Number(b.efficiency ?? 100),
    hourlyRate: Number(b.hourlyRate ?? 0),
    description: b.description ?? null,
    displayOrder: Number(b.displayOrder ?? 0),
    isActive: b.isActive !== false,
  });
  res.json({ ok: true });
}));

manufacturingRouter.get('/plans', handler(async (req, res) => {
  res.json(await req.ctx.production.listPlans(qStr(req, 'status')));
}));

manufacturingRouter.get('/plans/:id', handler(async (req, res) => {
  const p = await req.ctx.production.getPlan(Number(req.params.id));
  if (!p) throw new BusinessError('生産計画が見つかりません。', 404);
  res.json(p);
}));

manufacturingRouter.post('/plans', handler(async (req, res) => {
  res.json(await req.ctx.production.savePlan(req.ctx.user, normalizePlan(req.body, req.ctx.user)));
}));

manufacturingRouter.put('/plans/:id', handler(async (req, res) => {
  res.json(await req.ctx.production.savePlan(req.ctx.user, {
    ...normalizePlan(req.body, req.ctx.user), planId: Number(req.params.id),
  }));
}));

manufacturingRouter.post('/plans/:id/fix', handler(async (req, res) => {
  res.json(await req.ctx.production.fixPlan(req.ctx.user, Number(req.params.id)));
}));

manufacturingRouter.delete('/plans/:id', handler(async (req, res) => {
  await req.ctx.production.deletePlan(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/*============================================================
 * 所要量計算 (MRP)
 *==========================================================*/

manufacturingRouter.get('/mrp/runs', handler(async (req, res) => {
  res.json(await req.ctx.production.listMrpRuns(qNum(req, 'planId')));
}));

manufacturingRouter.get('/mrp/runs/:id', handler(async (req, res) => {
  const run = await req.ctx.production.getMrpRun(Number(req.params.id));
  if (!run) throw new BusinessError('所要量計算の記録が見つかりません。', 404);
  res.json(run);
}));

manufacturingRouter.get('/mrp/runs/:id/results', handler(async (req, res) => {
  res.json(await req.ctx.production.listMrpResults(
    Number(req.params.id), qBool(req, 'shortageOnly')));
}));

manufacturingRouter.post('/mrp/run', handler(async (req, res) => {
  const b = req.body ?? {};
  res.json(await req.ctx.production.runMrp(req.ctx.user, Number(b.planId)));
}));

manufacturingRouter.post('/mrp/runs/:id/release', handler(async (req, res) => {
  res.json(await req.ctx.production.releaseMakeOrders(
    req.ctx.user, Number(req.params.id), req.body?.deptCode || req.ctx.user.deptCode));
}));

/*============================================================
 * 設備負荷 (山積み)
 *==========================================================*/

manufacturingRouter.get('/plans/:id/load', handler(async (req, res) => {
  res.json(await req.ctx.production.getLoadSummary(Number(req.params.id)));
}));

manufacturingRouter.post('/plans/:id/load', handler(async (req, res) => {
  res.json(await req.ctx.production.calculateLoad(req.ctx.user, Number(req.params.id)));
}));

/*============================================================
 * 外注加工
 *==========================================================*/

manufacturingRouter.get('/subcontracts', handler(async (req, res) => {
  res.json(await req.ctx.production.searchSubcontracts({
    status: qStr(req, 'status'), partnerCode: qStr(req, 'partnerCode'),
    from: qStr(req, 'from'), to: qStr(req, 'to'),
    overdueOnly: qBool(req, 'overdueOnly'),
  }));
}));

manufacturingRouter.get('/subcontracts/:id', handler(async (req, res) => {
  const s = await req.ctx.production.getSubcontract(Number(req.params.id));
  if (!s) throw new BusinessError('外注加工が見つかりません。', 404);
  res.json(s);
}));

manufacturingRouter.post('/subcontracts', handler(async (req, res) => {
  res.json(await req.ctx.production.saveSubcontract(
    req.ctx.user, normalizeSubcontract(req.body, req.ctx.user)));
}));

manufacturingRouter.put('/subcontracts/:id', handler(async (req, res) => {
  res.json(await req.ctx.production.saveSubcontract(req.ctx.user, {
    ...normalizeSubcontract(req.body, req.ctx.user), subcontractId: Number(req.params.id),
  }));
}));

manufacturingRouter.post('/subcontracts/:id/place', handler(async (req, res) => {
  res.json(await req.ctx.production.placeSubcontract(req.ctx.user, Number(req.params.id)));
}));

manufacturingRouter.post('/subcontracts/:id/supply', handler(async (req, res) => {
  res.json(await req.ctx.production.supply(
    req.ctx.user, Number(req.params.id), req.body?.suppliedDate || today()));
}));

manufacturingRouter.post('/subcontracts/:id/receive', handler(async (req, res) => {
  const b = req.body ?? {};
  res.json(await req.ctx.production.receiveSubcontract(
    req.ctx.user, Number(req.params.id), b.receivedDate || today(),
    Number(b.goodQty ?? 0), Number(b.defectQty ?? 0), b.note ?? null));
}));

manufacturingRouter.post('/subcontracts/:id/cancel', handler(async (req, res) => {
  res.json(await req.ctx.production.cancelSubcontract(
    req.ctx.user, Number(req.params.id), req.body?.reason));
}));

/*============================================================
 * 画面から来た値を整える
 *==========================================================*/

function num(v, fallback = 0) {
  return v === '' || v === null || v === undefined ? fallback : Number(v);
}

function normalizeProcess(body) {
  const b = body ?? {};
  return {
    processCode: String(b.processCode ?? '').trim(),
    processName: b.processName ?? '',
    deptCode: b.deptCode || null,
    hourlyRate: num(b.hourlyRate),
    overheadRate: num(b.overheadRate),
    outputState: b.outputState ?? 'WIP',
    description: b.description ?? null,
    displayOrder: num(b.displayOrder),
    isActive: b.isActive !== false,
  };
}

function normalizeLot(body, user) {
  const b = body ?? {};
  return {
    lotId: num(b.lotId),
    lotNo: b.lotNo ?? '',
    productCode: b.productCode ?? '',
    deptCode: b.deptCode || user.deptCode,
    plannedQty: num(b.plannedQty),
    planDate: b.planDate || today(),
    status: b.status ?? 'PLANNED',
    remarks: b.remarks ?? null,
    rowVer: b.rowVer ?? null,
    processes: (b.processes ?? []).map((p, i) => ({
      lineNo: i + 1,
      processCode: p.processCode,
      status: p.status ?? 'WAITING',
      planHours: num(p.planHours),
      actualHours: num(p.actualHours),
      userId: p.userId ? Number(p.userId) : null,
      laborCost: num(p.laborCost),
      overheadCost: num(p.overheadCost),
      outputState: p.outputState ?? 'WIP',
      remarks: p.remarks ?? null,
    })),
    materials: (b.materials ?? []).map((m, i) => ({
      lineNo: i + 1,
      productCode: m.productCode,
      quantity: num(m.quantity),
      unitCost: num(m.unitCost),
      amount: num(m.amount),
      isIssued: !!m.isIssued,
      remarks: m.remarks ?? null,
    })),
  };
}

function normalizePlan(body, user) {
  const b = body ?? {};
  return {
    planId: num(b.planId),
    planNo: b.planNo ?? '',
    title: b.title ?? '',
    deptCode: b.deptCode || user.deptCode,
    planFrom: b.planFrom || today(),
    planTo: b.planTo || today(),
    bucket: b.bucket ?? 'DAY',
    status: b.status ?? 'DRAFT',
    remarks: b.remarks ?? null,
    rowVer: b.rowVer ?? null,
    lines: (b.lines ?? []).map((l, i) => ({
      lineNo: i + 1,
      productCode: l.productCode ?? '',
      productName: l.productName ?? null,
      dueDate: l.dueDate,
      planQty: num(l.planQty),
      demandType: l.demandType ?? 'FORECAST',
      salesQuotationId: l.salesQuotationId ? Number(l.salesQuotationId) : null,
      releasedQty: num(l.releasedQty),
      remarks: l.remarks ?? null,
    })),
  };
}

function normalizeSubcontract(body, user) {
  const b = body ?? {};
  return {
    subcontractId: num(b.subcontractId),
    subcontractNo: b.subcontractNo ?? '',
    partnerCode: b.partnerCode ?? '',
    partnerName: b.partnerName ?? '',
    workcenterCode: b.workcenterCode || null,
    deptCode: b.deptCode || user.deptCode,
    productCode: b.productCode ?? '',
    processCode: b.processCode || null,
    lotId: b.lotId ? Number(b.lotId) : null,
    orderQty: num(b.orderQty),
    orderDate: b.orderDate || today(),
    dueDate: b.dueDate || null,
    supplyType: b.supplyType ?? 'NONE',
    processingFee: num(b.processingFee),
    status: b.status ?? 'DRAFT',
    remarks: b.remarks ?? null,
    rowVer: b.rowVer ?? null,
    lines: (b.lines ?? []).map((l, i) => ({
      lineNo: i + 1,
      productCode: l.productCode ?? '',
      supplyQty: num(l.supplyQty),
      unitPrice: num(l.unitPrice),
      amount: 0,
      isSupplied: !!l.isSupplied,
      remarks: l.remarks ?? null,
    })),
  };
}
