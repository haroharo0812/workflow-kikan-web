/**
 * 生産管理。C# 版の ProductionService に対応する。
 *
 *   作業区 / 生産計画 → 所要量計算 (MRP) → 製造・購買・外注の手配
 *   生産計画 → 設備負荷 (山積み)
 *
 * 所要量計算は部品表を展開し、在庫と入荷予定を差し引いて正味所要量を出す。
 */

import { bool, buf, dateOnly, dateTime, int, intOrNull, num, str, text, today } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { addDays, parse } from '../lib/dates.js';
import { BusinessError } from '../lib/errors.js';
import { nextLotNo, nextMrpRunNo, nextProductionPlanNo, nextSubcontractNo } from './numbering.js';
import { ratioRound } from './spa.js';

/** 部品表の入れ子をたどる深さの上限。これを超えたら輪になっているとみなす。 */
const MAX_BOM_LEVEL = 10;

const PLAN_SELECT = `
SELECT p.PlanId, p.PlanNo, p.Title, p.DeptCode, d.DeptName, p.PlanFrom, p.PlanTo,
       p.Bucket, p.Status, p.FixedAt, p.FixedByUserId, p.Remarks,
       p.CreatedAt, p.CreatedByUserId, p.UpdatedAt, p.UpdatedByUserId, p.RowVer
FROM dbo.t_production_plan p
LEFT JOIN dbo.m_department d ON d.DeptCode = p.DeptCode`;

const SUB_SELECT = `
SELECT s.SubcontractId, s.SubcontractNo, s.PartnerCode, p.PartnerName,
       s.WorkcenterCode, w.WorkcenterName, s.DeptCode, d.DeptName,
       s.ProductCode, pr.ProductName, s.ProcessCode, pc.ProcessName,
       s.LotId, l.LotNo, s.OrderQty, s.ReceivedQty, s.DefectQty,
       s.OrderDate, s.DueDate, s.ReceivedDate, s.SupplyType, s.ProcessingFee, s.SupplyAmount,
       s.Status, s.PurchaseOrderId, o.OrderNo, s.Remarks,
       s.CreatedAt, s.CreatedByUserId, s.UpdatedAt, s.UpdatedByUserId, s.RowVer
FROM dbo.t_subcontract_order s
LEFT JOIN dbo.m_partner p ON p.PartnerCode = s.PartnerCode
LEFT JOIN dbo.m_workcenter w ON w.WorkcenterCode = s.WorkcenterCode
LEFT JOIN dbo.m_department d ON d.DeptCode = s.DeptCode
LEFT JOIN dbo.m_product pr ON pr.ProductCode = s.ProductCode
LEFT JOIN dbo.m_process pc ON pc.ProcessCode = s.ProcessCode
LEFT JOIN dbo.t_lot l ON l.LotId = s.LotId
LEFT JOIN dbo.t_purchase_order o ON o.PurchaseOrderId = s.PurchaseOrderId`;

function shapeWorkcenter(r) {
  const isSubcontract = bool(r.IsSubcontract);
  const dailyHours = num(r.DailyHours);
  const parallelCount = int(r.ParallelCount);
  const efficiency = num(r.Efficiency);
  const name = text(r.WorkcenterName);
  const kindName = isSubcontract ? '委託' : '自社';

  return {
    workcenterCode: text(r.WorkcenterCode),
    workcenterName: name,
    deptCode: str(r.DeptCode),
    deptName: str(r.DeptName),
    isSubcontract,
    partnerCode: str(r.PartnerCode),
    partnerName: str(r.PartnerName),
    dailyHours,
    parallelCount,
    efficiency,
    hourlyRate: num(r.HourlyRate),
    description: str(r.Description),
    displayOrder: int(r.DisplayOrder),
    isActive: bool(r.IsActive),
    // 1 日あたりに流せる時間 (稼働率を考慮後)。C# と同じく小数 2 桁の偶数丸め
    dailyCapacity: ratioRound(dailyHours * parallelCount * efficiency, 100, 2, false),
    kindName,
    display: `${name} (${kindName})`,
  };
}

function shapePlan(r) {
  const status = text(r.Status);
  const bucket = text(r.Bucket);
  const planFrom = dateOnly(r.PlanFrom);
  const planTo = dateOnly(r.PlanTo);

  return {
    planId: int(r.PlanId),
    planNo: text(r.PlanNo),
    title: text(r.Title),
    deptCode: text(r.DeptCode),
    deptName: str(r.DeptName),
    planFrom,
    planTo,
    periodText: `${planFrom} 〜 ${planTo}`,
    bucket,
    bucketName: Codes.BucketName(bucket),
    status,
    statusName: Codes.PlanStatusName(status),
    isEditable: status === Codes.PlanDraft,
    canRunMrp: status === Codes.PlanFixed,
    fixedAt: dateTime(r.FixedAt),
    fixedByUserId: intOrNull(r.FixedByUserId),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
    lines: [],
  };
}

function shapeSubcontract(r) {
  const status = text(r.Status);
  const supplyType = text(r.SupplyType);
  const orderQty = num(r.OrderQty);
  const receivedQty = num(r.ReceivedQty);
  const defectQty = num(r.DefectQty);
  const dueDate = dateOnly(r.DueDate);

  return {
    subcontractId: int(r.SubcontractId),
    subcontractNo: text(r.SubcontractNo),
    partnerCode: text(r.PartnerCode),
    partnerName: str(r.PartnerName),
    workcenterCode: str(r.WorkcenterCode),
    workcenterName: str(r.WorkcenterName),
    deptCode: text(r.DeptCode),
    deptName: str(r.DeptName),
    productCode: text(r.ProductCode),
    productName: str(r.ProductName),
    processCode: str(r.ProcessCode),
    processName: str(r.ProcessName),
    lotId: intOrNull(r.LotId),
    lotNo: str(r.LotNo),
    orderQty,
    receivedQty,
    defectQty,
    remainingQty: Math.max(0, orderQty - receivedQty - defectQty),
    // C# 版・Java 版と同じく不具合を修正: .5 ちょうどを C# と同じ偶数丸めにする
    goodRate: ratioRound(receivedQty, orderQty, 1),
    orderDate: dateOnly(r.OrderDate),
    dueDate,
    receivedDate: dateOnly(r.ReceivedDate),
    supplyType,
    supplyTypeName: Codes.SupplyTypeName(supplyType),
    processingFee: num(r.ProcessingFee),
    supplyAmount: num(r.SupplyAmount),
    status,
    statusName: Codes.SubcontractStatusName(status),
    isEditable: status === Codes.SbcDraft,
    canSupply: status === Codes.SbcOrdered && supplyType !== Codes.SupplyNone,
    canReceive: status === Codes.SbcOrdered || status === Codes.SbcSupplied,
    isOverdue: (status === Codes.SbcOrdered || status === Codes.SbcSupplied)
      && !!dueDate && dueDate < today(),
    purchaseOrderId: intOrNull(r.PurchaseOrderId),
    purchaseOrderNo: str(r.OrderNo),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
    lines: [],
  };
}

export class ProductionService {
  constructor(db, audit, master, product, inventory) {
    this.db = db;
    this.audit = audit;
    this.master = master;
    this.product = product;
    this.inventory = inventory;
  }

  /*============================================================
   * 作業区
   *==========================================================*/

  async listWorkcenters(activeOnly = true) {
    const rows = await this.db.query(`
SELECT w.WorkcenterCode, w.WorkcenterName, w.DeptCode, d.DeptName, w.IsSubcontract,
       w.PartnerCode, p.PartnerName, w.DailyHours, w.ParallelCount, w.Efficiency,
       w.HourlyRate, w.Description, w.DisplayOrder, w.IsActive
FROM dbo.m_workcenter w
LEFT JOIN dbo.m_department d ON d.DeptCode = w.DeptCode
LEFT JOIN dbo.m_partner p ON p.PartnerCode = w.PartnerCode
WHERE (@ActiveOnly = 0 OR w.IsActive = 1)
ORDER BY w.DisplayOrder, w.WorkcenterCode;`, { ActiveOnly: activeOnly ? 1 : 0 });
    return rows.map(shapeWorkcenter);
  }

  async saveWorkcenter(actor, w) {
    if (!String(w.workcenterCode ?? '').trim() || !String(w.workcenterName ?? '').trim()) {
      throw new BusinessError('作業区のコードと名称を入力してください。');
    }
    if (w.isSubcontract && !String(w.partnerCode ?? '').trim()) {
      throw new BusinessError('委託の作業区には委託先を指定してください。');
    }
    if (!(w.dailyHours > 0) || w.dailyHours > 24) {
      throw new BusinessError('1 日の稼働時間は 0 より大きく 24 以下で入力してください。');
    }

    await this.db.execute(`
MERGE dbo.m_workcenter WITH (HOLDLOCK) AS t
USING (SELECT @Code AS WorkcenterCode) AS s ON t.WorkcenterCode = s.WorkcenterCode
WHEN MATCHED THEN UPDATE SET
    WorkcenterName = @Name, DeptCode = @Dept, IsSubcontract = @Sub, PartnerCode = @Partner,
    DailyHours = @Hours, ParallelCount = @Par, Efficiency = @Eff, HourlyRate = @Rate,
    Description = @Desc, DisplayOrder = @Order, IsActive = @Active
WHEN NOT MATCHED THEN INSERT
    (WorkcenterCode, WorkcenterName, DeptCode, IsSubcontract, PartnerCode, DailyHours,
     ParallelCount, Efficiency, HourlyRate, Description, DisplayOrder, IsActive)
    VALUES (@Code, @Name, @Dept, @Sub, @Partner, @Hours, @Par, @Eff, @Rate, @Desc, @Order, @Active);`, {
      Code: w.workcenterCode, Name: w.workcenterName,
      Dept: w.deptCode || null, Sub: !!w.isSubcontract, Partner: w.partnerCode || null,
      Hours: num(w.dailyHours), Par: int(w.parallelCount) || 1, Eff: num(w.efficiency) || 100,
      Rate: num(w.hourlyRate), Desc: w.description || null,
      Order: int(w.displayOrder), Active: w.isActive !== false,
    });

    const capacity = ratioRound(num(w.dailyHours) * (int(w.parallelCount) || 1) * (num(w.efficiency) || 100), 100, 2, false);
    await this.audit.log(actor, 'WORKCENTER_SAVE', 'WORKCENTER', w.workcenterCode,
      `${w.workcenterName} (${w.isSubcontract ? '委託' : '自社'}) 能力 ${round1(capacity)}h/日`);
  }

  /*============================================================
   * 生産計画
   *==========================================================*/

  async listPlans(status = null) {
    const rows = await this.db.query(`${PLAN_SELECT}
WHERE (@Status IS NULL OR p.Status = @Status)
ORDER BY p.PlanFrom DESC, p.PlanId DESC;`, { Status: status || null });
    return rows.map(shapePlan);
  }

  async getPlan(planId) {
    const row = await this.db.first(`${PLAN_SELECT} WHERE p.PlanId = @Id;`, { Id: planId });
    if (!row) return null;

    const p = shapePlan(row);
    p.lines = await this.listPlanLines(planId);
    p.totalQty = p.lines.reduce((s, l) => s + l.planQty, 0);
    return p;
  }

  async listPlanLines(planId) {
    const rows = await this.db.query(`
SELECT l.PlanLineId, l.PlanId, l.[LineNo], l.ProductCode, pr.ProductName, pr.UnitName,
       l.DueDate, l.PlanQty, l.DemandType, l.SalesQuotationId, l.ReleasedQty, l.Remarks
FROM dbo.t_production_plan_line l
LEFT JOIN dbo.m_product pr ON pr.ProductCode = l.ProductCode
WHERE l.PlanId = @Id ORDER BY l.[LineNo];`, { Id: planId });

    return rows.map((r) => {
      const planQty = num(r.PlanQty);
      const releasedQty = num(r.ReleasedQty);
      const demandType = text(r.DemandType);
      return {
        planLineId: int(r.PlanLineId),
        planId: int(r.PlanId),
        lineNo: int(r.LineNo),
        productCode: text(r.ProductCode),
        productName: str(r.ProductName),
        unitName: str(r.UnitName),
        dueDate: dateOnly(r.DueDate),
        planQty,
        demandType,
        demandTypeName: Codes.DemandTypeName(demandType),
        salesQuotationId: intOrNull(r.SalesQuotationId),
        releasedQty,
        remainingQty: Math.max(0, planQty - releasedQty),
        isFullyReleased: releasedQty >= planQty,
        remarks: str(r.Remarks),
      };
    });
  }

  async savePlan(actor, p) {
    if (!String(p.title ?? '').trim()) throw new BusinessError('計画の名称を入力してください。');
    if (!String(p.deptCode ?? '').trim()) throw new BusinessError('部門を選んでください。');
    if (p.planTo < p.planFrom) throw new BusinessError('計画期間の終了日は開始日以降にしてください。');
    if (p.planId > 0) {
      // C# 版・Java 版と同じく不具合を修正: 画面から送られた状態 (無ければ DRAFT 扱い) を信じていたため、
      // 確定済みの計画でも状態を付けずに送ると明細を書き換えられた。いまの状態を DB から読み直して確かめる
      const current = await this.getPlan(p.planId);
      if (!current) throw new BusinessError('生産計画が見つかりません。');
      if (current.status !== Codes.PlanDraft) throw new BusinessError('確定した計画は変更できません。');
      p.planNo = current.planNo;
    }

    for (const l of p.lines) {
      const label = l.productName || l.productCode;
      if (l.planQty <= 0) throw new BusinessError(`${label} : 数量は 1 以上で入力してください。`);
      if (l.dueDate < p.planFrom || l.dueDate > p.planTo) {
        throw new BusinessError(`${label} : 完成希望日が計画期間の外です。`);
      }
    }

    const id = await this.db.transaction(async (tx) => {
      let planId = p.planId;

      if (planId > 0) {
        await tx.execute(`
UPDATE dbo.t_production_plan
SET Title = @Title, DeptCode = @Dept, PlanFrom = @From, PlanTo = @To, Bucket = @Bucket,
    Remarks = @Remarks, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE PlanId = @Id;`, {
          Id: planId, Title: p.title, Dept: p.deptCode,
          From: p.planFrom, To: p.planTo, Bucket: p.bucket,
          Remarks: p.remarks || null, User: actor.userId,
        });

        await tx.execute('DELETE FROM dbo.t_production_plan_line WHERE PlanId = @Id;', { Id: planId });
      } else {
        const no = await nextProductionPlanNo(tx, p.planFrom);
        p.planNo = no;   // 監査ログに番号を残す (C# と同じ。以前は空のまま記録していた)
        planId = int(await tx.scalar(`
INSERT INTO dbo.t_production_plan
 (PlanNo, Title, DeptCode, PlanFrom, PlanTo, Bucket, Status, Remarks, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.PlanId
VALUES (@No, @Title, @Dept, @From, @To, @Bucket, @Status, @Remarks, @User, @User);`, {
          No: no, Title: p.title, Dept: p.deptCode,
          From: p.planFrom, To: p.planTo, Bucket: p.bucket,
          Status: Codes.PlanDraft, Remarks: p.remarks || null, User: actor.userId,
        }));
      }

      let no = 0;
      for (const l of p.lines) {
        no++;
        await tx.execute(`
INSERT INTO dbo.t_production_plan_line
 (PlanId, [LineNo], ProductCode, DueDate, PlanQty, DemandType, SalesQuotationId, ReleasedQty, Remarks)
VALUES (@Id, @No, @Product, @Due, @Qty, @Type, @Quote, @Released, @Remarks);`, {
          Id: planId, No: no, Product: l.productCode,
          Due: l.dueDate, Qty: num(l.planQty), Type: l.demandType,
          Quote: l.salesQuotationId ?? null, Released: num(l.releasedQty),
          Remarks: l.remarks || null,
        });
      }

      await auditTx(tx, actor, 'PLAN_SAVED', 'PRODUCTION_PLAN', planId,
        `${p.planNo} ${p.title} 明細 ${p.lines.length} 件`);
      return planId;
    });

    return this.getPlan(id);
  }

  async fixPlan(actor, planId) {
    const p = await this.getPlan(planId);
    if (!p) throw new BusinessError('生産計画が見つかりません。');
    if (p.status !== Codes.PlanDraft) throw new BusinessError('作成中の計画だけ確定できます。');
    if (p.lines.length === 0) throw new BusinessError('明細が 1 行もありません。');

    await this.db.execute(`
UPDATE dbo.t_production_plan
SET Status = @Status, FixedAt = SYSDATETIME(), FixedByUserId = @User,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE PlanId = @Id;`, { Id: planId, Status: Codes.PlanFixed, User: actor.userId });

    await this.audit.log(actor, 'PLAN_FIXED', 'PRODUCTION_PLAN', planId, p.planNo);
    return this.getPlan(planId);
  }

  async deletePlan(actor, planId) {
    const p = await this.getPlan(planId);
    if (!p) throw new BusinessError('生産計画が見つかりません。');
    if (p.status !== Codes.PlanDraft) throw new BusinessError('作成中の計画だけ削除できます。');

    await this.db.execute('DELETE FROM dbo.t_production_plan WHERE PlanId = @Id;', { Id: planId });
    await this.audit.log(actor, 'PLAN_DELETED', 'PRODUCTION_PLAN', planId, p.planNo);
  }

  /*============================================================
   * 所要量計算 (MRP)
   *==========================================================*/

  /**
   * 所要量計算を実行する。
   *
   *   1. 生産計画の各行を、部品表に沿って下位の品目へ展開する
   *   2. 品目ごとに、総所要量から在庫と入荷予定を引いて正味所要量を出す
   *   3. ロットサイズで丸め、リードタイムだけ前倒しして着手日を決める
   *   4. 品目の手配区分に応じて、製造 / 購買 / 外注へ振り分ける
   *
   * productFilter を渡すと、その品目だけを処理する。
   * 分散処理では品目をいくつかに分けて、シャードごとに呼ぶ。
   */
  async runMrp(actor, planId, jobId = null, productFilter = null) {
    const plan = await this.getPlan(planId);
    if (!plan) throw new BusinessError('生産計画が見つかりません。');
    if (!plan.canRunMrp) throw new BusinessError('確定した生産計画だけ所要量計算にかけられます。');

    const startedAt = Date.now();

    const runId = await this.db.transaction(async (tx) => {
      const no = await nextMrpRunNo(tx, today());
      return int(await tx.scalar(`
INSERT INTO dbo.t_mrp_run (PlanId, RunNo, RunByUserId, JobId, Status)
OUTPUT INSERTED.MrpRunId
VALUES (@Plan, @No, @User, @Job, @Status);`, {
        Plan: planId, No: no, User: actor.userId,
        Job: jobId ?? null, Status: Codes.MrpRunning,
      }));
    });

    try {
      const filter = productFilter ? new Set(productFilter) : null;

      /*--- 1. 部品表の展開 ---*/
      const bom = await this.#loadBom();
      const demands = [];

      for (const line of plan.lines) {
        if (line.remainingQty <= 0) continue;
        explode(bom, line.productCode, line.remainingQty, line.dueDate, 0, demands);
      }

      /*--- 2. 品目 × 期日ごとに総所要量をまとめる ---*/
      const products = await this.#loadProductPlanning();

      // 品目ごとの最大レベル (下位の品目ほど後に処理する)
      const maxLevel = new Map();
      for (const d of demands) {
        maxLevel.set(d.productCode, Math.max(maxLevel.get(d.productCode) ?? 0, d.level));
      }

      const groups = new Map();
      for (const d of demands) {
        if (filter && !filter.has(d.productCode)) continue;
        const key = `${d.productCode}|${d.dueDate}`;
        if (!groups.has(key)) {
          groups.set(key, {
            productCode: d.productCode, dueDate: d.dueDate,
            level: maxLevel.get(d.productCode) ?? 0, qty: 0,
          });
        }
        groups.get(key).qty += d.qty;
      }

      const grouped = [...groups.values()].sort((a, b) => (a.level - b.level)
        || a.productCode.localeCompare(b.productCode)
        || a.dueDate.localeCompare(b.dueDate));

      const onHand = await this.#loadOnHand();
      const scheduled = await this.#loadScheduled();
      const used = new Map();
      let shortage = 0;

      const results = [];

      for (const g of grouped) {
        const info = products.get(g.productCode);
        const stock = onHand.get(g.productCode) ?? 0;
        const incoming = scheduled.get(g.productCode) ?? 0;
        const already = used.get(g.productCode) ?? 0;

        const available = stock + incoming - already;
        const safety = info?.safetyStock ?? 0;
        let net = g.qty - available + safety;
        if (net < 0) net = 0;

        const lotSize = info?.lotSize ?? 1;
        const orderQty = net <= 0 ? 0
          : lotSize <= 1 ? net
            : Math.ceil(net / lotSize) * lotSize;

        used.set(g.productCode, already + Math.min(g.qty, Math.max(0, available)));

        const lead = info?.leadTimeDays ?? 0;
        const source = info?.sourceType ?? Codes.SourceBuy;

        if (net > 0) shortage++;

        results.push({
          productCode: g.productCode,
          bomLevel: g.level,
          dueDate: g.dueDate,
          grossQty: g.qty,
          onHandQty: stock,
          scheduledQty: incoming,
          safetyQty: safety,
          netQty: net,
          orderQty,
          sourceType: source,
          leadTimeDays: lead,
          startDate: addDays(g.dueDate, -lead),
          partnerCode: info?.partnerCode ?? null,
        });
      }

      /*--- 3. 保存 ---*/
      await this.db.transaction(async (tx) => {
        for (const r of results) {
          await tx.execute(`
INSERT INTO dbo.t_mrp_result
 (MrpRunId, ProductCode, BomLevel, DueDate, GrossQty, OnHandQty, ScheduledQty, SafetyQty,
  NetQty, OrderQty, SourceType, LeadTimeDays, StartDate, PartnerCode)
VALUES (@Run, @Product, @Level, @Due, @Gross, @OnHand, @Sched, @Safety,
        @Net, @Order, @Source, @Lead, @Start, @Partner);`, {
            Run: runId, Product: r.productCode, Level: r.bomLevel,
            Due: r.dueDate, Gross: r.grossQty, OnHand: r.onHandQty,
            Sched: r.scheduledQty, Safety: r.safetyQty, Net: r.netQty,
            Order: r.orderQty, Source: r.sourceType, Lead: r.leadTimeDays,
            Start: r.startDate, Partner: r.partnerCode,
          });
        }
      });

      const elapsedMs = Date.now() - startedAt;
      const productCount = new Set(results.map((r) => r.productCode)).size;

      await this.db.execute(`
UPDATE dbo.t_mrp_run
SET Status = @Status, ProductCount = @Count, ShortageCount = @Short, ElapsedMs = @Ms
WHERE MrpRunId = @Id;`, {
        Id: runId, Status: Codes.MrpDone,
        Count: productCount, Short: shortage, Ms: elapsedMs,
      });

      await this.audit.log(actor, 'MRP_RUN', 'MRP', runId,
        `${plan.planNo} 品目 ${results.length} 行 / 手配要 ${shortage} 件 / ${elapsedMs} ミリ秒`);

      return this.getMrpRun(runId);
    } catch (e) {
      await this.db.execute(
        'UPDATE dbo.t_mrp_run SET Status = @Status, ErrorMessage = @Msg WHERE MrpRunId = @Id;',
        { Id: runId, Status: Codes.MrpFailed, Msg: String(e.message).slice(0, 1000) });
      throw e;
    }
  }

  async #loadBom() {
    const rows = await this.db.query(`
SELECT ParentProductCode, ChildProductCode, Quantity, LossRate
FROM dbo.m_product_component ORDER BY ParentProductCode, [LineNo];`);

    const dict = new Map();
    for (const r of rows) {
      const parent = text(r.ParentProductCode);
      if (!dict.has(parent)) dict.set(parent, []);
      dict.get(parent).push({
        child: text(r.ChildProductCode),
        qty: num(r.Quantity),
        lossRate: num(r.LossRate),
      });
    }
    return dict;
  }

  async #loadProductPlanning() {
    const rows = await this.db.query(`
SELECT p.ProductCode, p.SourceType, p.LeadTimeDays, p.SafetyStock, p.LotSize,
       (SELECT TOP 1 s.PartnerCode FROM dbo.m_product_supplier s
        WHERE s.ProductCode = p.ProductCode AND s.IsActive = 1
        ORDER BY s.IsPrimary DESC, s.Priority) AS PartnerCode
FROM dbo.m_product p WHERE p.IsActive = 1;`);

    return new Map(rows.map((r) => [text(r.ProductCode), {
      sourceType: text(r.SourceType),
      leadTimeDays: int(r.LeadTimeDays),
      safetyStock: num(r.SafetyStock),
      lotSize: num(r.LotSize),
      partnerCode: str(r.PartnerCode),
    }]));
  }

  async #loadOnHand() {
    const rows = await this.db.query(
      'SELECT ProductCode, SUM(Quantity) AS Qty FROM dbo.t_inventory GROUP BY ProductCode;');
    return new Map(rows.map((r) => [text(r.ProductCode), num(r.Qty)]));
  }

  /** 入荷・完成の予定 (発注済みで未検収、製造中のロット)。 */
  async #loadScheduled() {
    const dict = new Map();

    const add = (rows) => {
      for (const r of rows) {
        const code = text(r.ProductCode);
        dict.set(code, (dict.get(code) ?? 0) + num(r.Qty));
      }
    };

    add(await this.db.query(`
SELECT l.ProductCode, SUM(l.Quantity) AS Qty
FROM dbo.t_purchase_order_line l
INNER JOIN dbo.t_purchase_order o ON o.PurchaseOrderId = l.PurchaseOrderId
WHERE o.Status = N'ORDERED' AND l.ProductCode IS NOT NULL
GROUP BY l.ProductCode;`));

    add(await this.db.query(`
SELECT ProductCode, SUM(PlannedQty - CompletedQty) AS Qty
FROM dbo.t_lot WHERE Status IN (N'PLANNED', N'RELEASED', N'WIP', N'SEMI')
GROUP BY ProductCode;`));

    return dict;
  }

  async listMrpRuns(planId = null) {
    const rows = await this.db.query(`
SELECT r.MrpRunId, r.PlanId, p.PlanNo, r.RunNo, r.RunAt, r.RunByUserId, u.UserName,
       r.JobId, r.Status, r.ProductCount, r.ShortageCount, r.ElapsedMs, r.ErrorMessage
FROM dbo.t_mrp_run r
INNER JOIN dbo.t_production_plan p ON p.PlanId = r.PlanId
LEFT JOIN dbo.m_user u ON u.UserId = r.RunByUserId
WHERE (@Plan IS NULL OR r.PlanId = @Plan)
ORDER BY r.MrpRunId DESC;`, { Plan: planId ?? null });

    return rows.map((r) => {
      const status = text(r.Status);
      return {
        mrpRunId: int(r.MrpRunId),
        planId: int(r.PlanId),
        planNo: str(r.PlanNo),
        runNo: text(r.RunNo),
        runAt: dateTime(r.RunAt),
        runByUserId: int(r.RunByUserId),
        runByName: str(r.UserName),
        jobId: intOrNull(r.JobId),
        status,
        statusName: mrpStatusName(status),
        productCount: int(r.ProductCount),
        shortageCount: int(r.ShortageCount),
        elapsedMs: int(r.ElapsedMs),
        errorMessage: str(r.ErrorMessage),
        results: [],
      };
    });
  }

  async getMrpRun(runId) {
    const run = (await this.listMrpRuns()).find((r) => r.mrpRunId === runId);
    if (!run) return null;
    run.results = await this.listMrpResults(runId);
    return run;
  }

  async listMrpResults(runId, shortageOnly = false) {
    const rows = await this.db.query(`
SELECT r.MrpResultId, r.MrpRunId, r.ProductCode, p.ProductName, p.UnitName, r.BomLevel,
       r.DueDate, r.GrossQty, r.OnHandQty, r.ScheduledQty, r.SafetyQty, r.NetQty, r.OrderQty,
       r.SourceType, r.LeadTimeDays, r.StartDate, r.PartnerCode, pt.PartnerName,
       r.IsReleased, r.LotId, r.PurchaseOrderId, r.SubcontractId, r.Remarks
FROM dbo.t_mrp_result r
LEFT JOIN dbo.m_product p ON p.ProductCode = r.ProductCode
LEFT JOIN dbo.m_partner pt ON pt.PartnerCode = r.PartnerCode
WHERE r.MrpRunId = @Id AND (@ShortageOnly = 0 OR r.NetQty > 0)
ORDER BY r.BomLevel, r.ProductCode, r.DueDate;`, {
      Id: runId, ShortageOnly: shortageOnly ? 1 : 0,
    });

    return rows.map((r) => {
      const sourceType = text(r.SourceType);
      return {
        mrpResultId: int(r.MrpResultId),
        mrpRunId: int(r.MrpRunId),
        productCode: text(r.ProductCode),
        productName: str(r.ProductName),
        unitName: str(r.UnitName),
        bomLevel: int(r.BomLevel),
        dueDate: dateOnly(r.DueDate),
        grossQty: num(r.GrossQty),
        onHandQty: num(r.OnHandQty),
        scheduledQty: num(r.ScheduledQty),
        safetyQty: num(r.SafetyQty),
        netQty: num(r.NetQty),
        orderQty: num(r.OrderQty),
        sourceType,
        sourceTypeName: Codes.SourceTypeName(sourceType),
        leadTimeDays: int(r.LeadTimeDays),
        startDate: dateOnly(r.StartDate),
        partnerCode: str(r.PartnerCode),
        partnerName: str(r.PartnerName),
        isReleased: bool(r.IsReleased),
        lotId: intOrNull(r.LotId),
        purchaseOrderId: intOrNull(r.PurchaseOrderId),
        subcontractId: intOrNull(r.SubcontractId),
        remarks: str(r.Remarks),
      };
    });
  }

  /**
   * 所要量計算の結果から、自社製造の分だけ製造ロットを起こす。
   * 購買と外注は、それぞれの画面から手配する。
   */
  async releaseMakeOrders(actor, runId, deptCode) {
    const targets = (await this.listMrpResults(runId, true))
      .filter((r) => r.sourceType === Codes.SourceMake && !r.isReleased && r.orderQty > 0);

    if (targets.length === 0) throw new BusinessError('製造の手配が必要な品目がありません。');

    return this.db.transaction(async (tx) => {
      let made = 0;

      for (const r of targets) {
        const planDate = r.startDate || today();
        const lotNo = await nextLotNo(tx, planDate);

        const lotId = int(await tx.scalar(`
INSERT INTO dbo.t_lot
 (LotNo, ProductCode, DeptCode, PlannedQty, PlanDate, Status, MrpResultId, Remarks,
  CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.LotId
VALUES (@No, @Product, @Dept, @Qty, @Date, @Status, @Mrp, @Remarks, @User, @User);`, {
          No: lotNo, Product: r.productCode, Dept: deptCode,
          Qty: r.orderQty, Date: planDate,
          Status: Codes.LotPlanned, Mrp: r.mrpResultId,
          Remarks: `所要量計算 ${runId} から自動作成 (完成希望 ${r.dueDate})`,
          User: actor.userId,
        }));

        await tx.execute(
          'UPDATE dbo.t_mrp_result SET IsReleased = 1, LotId = @Lot WHERE MrpResultId = @Id;',
          { Id: r.mrpResultId, Lot: lotId });
        made++;
      }

      await auditTx(tx, actor, 'MRP_RELEASED', 'MRP', runId, `製造ロットを ${made} 件作成`);
      return { released: made };
    });
  }

  /*============================================================
   * 外注加工 (委託生産)
   *==========================================================*/

  async searchSubcontracts(f = {}) {
    const rows = await this.db.query(`${SUB_SELECT}
WHERE (@Status IS NULL OR s.Status = @Status)
  AND (@Partner IS NULL OR s.PartnerCode = @Partner)
  AND (@From IS NULL OR s.OrderDate >= @From)
  AND (@To IS NULL OR s.OrderDate <= @To)
  AND (@OverdueOnly = 0 OR (s.Status IN (@Ordered, @Supplied) AND s.DueDate < CAST(GETDATE() AS DATE)))
ORDER BY s.SubcontractId DESC;`, {
      Status: f.status || null, Partner: f.partnerCode || null,
      From: f.from || null, To: f.to || null, OverdueOnly: f.overdueOnly ? 1 : 0,
      Ordered: Codes.SbcOrdered, Supplied: Codes.SbcSupplied,
    });
    return rows.map(shapeSubcontract);
  }

  async getSubcontract(id) {
    const row = await this.db.first(`${SUB_SELECT} WHERE s.SubcontractId = @Id;`, { Id: id });
    if (!row) return null;

    const s = shapeSubcontract(row);

    const lines = await this.db.query(`
SELECT l.SubcontractLineId, l.SubcontractId, l.[LineNo], l.ProductCode, p.ProductName, p.UnitName,
       l.SupplyQty, l.UnitPrice, l.Amount, l.SuppliedDate, l.InventoryMoveId, l.Remarks
FROM dbo.t_subcontract_line l
LEFT JOIN dbo.m_product p ON p.ProductCode = l.ProductCode
WHERE l.SubcontractId = @Id ORDER BY l.[LineNo];`, { Id: id });

    s.lines = lines.map((r) => ({
      subcontractLineId: int(r.SubcontractLineId),
      subcontractId: int(r.SubcontractId),
      lineNo: int(r.LineNo),
      productCode: text(r.ProductCode),
      productName: str(r.ProductName),
      unitName: str(r.UnitName),
      supplyQty: num(r.SupplyQty),
      unitPrice: num(r.UnitPrice),
      amount: num(r.Amount),
      suppliedDate: dateOnly(r.SuppliedDate),
      isSupplied: !!dateOnly(r.SuppliedDate),
      inventoryMoveId: intOrNull(r.InventoryMoveId),
      remarks: str(r.Remarks),
    }));

    return s;
  }

  async saveSubcontract(actor, s) {
    if (!String(s.partnerCode ?? '').trim()) throw new BusinessError('委託先を選んでください。');
    if (!String(s.productCode ?? '').trim()) throw new BusinessError('加工する品目を選んでください。');
    if (s.orderQty <= 0) throw new BusinessError('委託数量は 1 以上で入力してください。');
    if (s.dueDate && s.dueDate < s.orderDate) {
      throw new BusinessError('納期は委託日以降の日付にしてください。');
    }
    if (s.subcontractId > 0) {
      // C# 版・Java 版と同じく不具合を修正: 画面から送られた状態を信じていたため、発注済みでも
      // 状態を付けずに送ると書き換えられた。いまの状態を DB から読み直して確かめる
      const current = await this.getSubcontract(s.subcontractId);
      if (!current) throw new BusinessError('外注加工が見つかりません。');
      if (current.status !== Codes.SbcDraft) throw new BusinessError('発注済みの外注加工は変更できません。');
      s.subcontractNo = current.subcontractNo;
    }

    for (const l of s.lines) l.amount = roundAway(num(l.supplyQty) * num(l.unitPrice));
    const supplyAmount = s.supplyType === Codes.SupplyPaid
      ? s.lines.reduce((sum, l) => sum + l.amount, 0) : 0;

    const id = await this.db.transaction(async (tx) => {
      const args = {
        Id: s.subcontractId, Partner: s.partnerCode,
        Wc: s.workcenterCode || null, Dept: s.deptCode, Product: s.productCode,
        Process: s.processCode || null, Lot: s.lotId ?? null, Qty: num(s.orderQty),
        OrderDate: s.orderDate, Due: s.dueDate || null,
        Supply: s.supplyType, Fee: num(s.processingFee), SupplyAmt: supplyAmount,
        Remarks: s.remarks || null, User: actor.userId,
      };

      let subcontractId = s.subcontractId;

      if (subcontractId > 0) {
        await tx.execute(`
UPDATE dbo.t_subcontract_order
SET PartnerCode = @Partner, WorkcenterCode = @Wc, DeptCode = @Dept, ProductCode = @Product,
    ProcessCode = @Process, LotId = @Lot, OrderQty = @Qty, OrderDate = @OrderDate, DueDate = @Due,
    SupplyType = @Supply, ProcessingFee = @Fee, SupplyAmount = @SupplyAmt, Remarks = @Remarks,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE SubcontractId = @Id;`, args);

        await tx.execute('DELETE FROM dbo.t_subcontract_line WHERE SubcontractId = @Id;',
          { Id: subcontractId });
      } else {
        const no = await nextSubcontractNo(tx, s.orderDate);
        s.subcontractNo = no;   // 監査ログに番号を残す (C# と同じ。以前は空のまま記録していた)
        subcontractId = int(await tx.scalar(`
INSERT INTO dbo.t_subcontract_order
 (SubcontractNo, PartnerCode, WorkcenterCode, DeptCode, ProductCode, ProcessCode, LotId,
  OrderQty, OrderDate, DueDate, SupplyType, ProcessingFee, SupplyAmount, Status, Remarks,
  CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.SubcontractId
VALUES (@No, @Partner, @Wc, @Dept, @Product, @Process, @Lot, @Qty, @OrderDate, @Due,
        @Supply, @Fee, @SupplyAmt, @Status, @Remarks, @User, @User);`,
        { ...args, No: no, Status: Codes.SbcDraft }));
      }

      let no = 0;
      for (const l of s.lines) {
        no++;
        await tx.execute(`
INSERT INTO dbo.t_subcontract_line
 (SubcontractId, [LineNo], ProductCode, SupplyQty, UnitPrice, Amount, Remarks)
VALUES (@Id, @No, @Product, @Qty, @Price, @Amount, @Remarks);`, {
          Id: subcontractId, No: no, Product: l.productCode,
          Qty: num(l.supplyQty), Price: num(l.unitPrice), Amount: l.amount,
          Remarks: l.remarks || null,
        });
      }

      await auditTx(tx, actor, 'SUBCONTRACT_SAVED', 'SUBCONTRACT', subcontractId,
        `${s.subcontractNo} ${s.partnerName ?? ''} ${qty(s.orderQty)} (${Codes.SupplyTypeName(s.supplyType)})`);
      return subcontractId;
    });

    return this.getSubcontract(id);
  }

  async placeSubcontract(actor, id) {
    const s = await this.getSubcontract(id);
    if (!s) throw new BusinessError('外注加工が見つかりません。');
    if (s.status !== Codes.SbcDraft) throw new BusinessError('作成中のものだけ発注できます。');
    if (s.supplyType !== Codes.SupplyNone && s.lines.length === 0) {
      throw new BusinessError(
        '支給する材料を 1 行以上入れてください。支給しない場合は「支給なし」を選んでください。');
    }

    await this.db.execute(`
UPDATE dbo.t_subcontract_order SET Status = @Status, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE SubcontractId = @Id;`, { Id: id, Status: Codes.SbcOrdered, User: actor.userId });

    await this.audit.log(actor, 'SUBCONTRACT_ORDERED', 'SUBCONTRACT', id, s.subcontractNo);
    return this.getSubcontract(id);
  }

  /**
   * 材料を支給する。在庫を減らし、支給済みにする。
   * 有償支給でも無償支給でも、自社の在庫からは出ていく。
   */
  async supply(actor, id, suppliedDate) {
    const s = await this.getSubcontract(id);
    if (!s) throw new BusinessError('外注加工が見つかりません。');
    if (!s.canSupply) throw new BusinessError('発注済みで、支給のあるものだけ支給できます。');

    for (const l of s.lines.filter((x) => !x.isSupplied)) {
      // 在庫の増減と移動平均の計算は在庫サービスに任せる。
      // ここで直接テーブルを触ると、単価の計算が二重になってしまう。
      await this.inventory.issue(actor, l.productCode, Codes.StockMaterial, l.supplyQty,
        suppliedDate, 'SUBCONTRACT', s.subcontractId,
        `外注支給 ${s.subcontractNo} (${s.partnerName})`);

      await this.db.execute(
        'UPDATE dbo.t_subcontract_line SET SuppliedDate = @Date WHERE SubcontractLineId = @Id;',
        { Id: l.subcontractLineId, Date: suppliedDate });
    }

    await this.db.execute(`
UPDATE dbo.t_subcontract_order SET Status = @Status, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE SubcontractId = @Id;`, { Id: id, Status: Codes.SbcSupplied, User: actor.userId });

    await this.audit.log(actor, 'SUBCONTRACT_SUPPLIED', 'SUBCONTRACT', id,
      `${s.subcontractNo} 材料を支給 (${Codes.SupplyTypeName(s.supplyType)})`);

    return this.getSubcontract(id);
  }

  /**
   * 加工品を受け入れる。在庫を増やす。
   * 有償支給の場合は、支給額も含めた額で買い戻す形になる。
   */
  async receiveSubcontract(actor, id, receivedDate, goodQty, defectQty, note) {
    const s = await this.getSubcontract(id);
    if (!s) throw new BusinessError('外注加工が見つかりません。');
    if (!s.canReceive) throw new BusinessError('発注済みまたは支給済みのものだけ受け入れられます。');
    if (goodQty < 0 || defectQty < 0) throw new BusinessError('数量は 0 以上で入力してください。');
    if (goodQty + defectQty > s.orderQty) {
      throw new BusinessError(`受入数と不良数の合計が委託数量 ${qty(s.orderQty)} を超えています。`);
    }
    if (receivedDate < s.orderDate) {
      throw new BusinessError('受入日は委託日以降の日付にしてください。');
    }

    if (goodQty > 0) {
      // 加工後の 1 個あたりの原価 = (支給した材料 + 加工賃) ÷ 良品数
      const materialCost = s.lines.reduce((sum, l) => sum + l.amount, 0);
      const unitCost = round4((s.processingFee + materialCost) / goodQty);

      // 工程を委託した場合は半製品、完成品を委託した場合は製品として受け入れる
      const state = s.processCode ? Codes.StockSemi : Codes.StockFinished;

      await this.inventory.receive(actor, s.productCode, state, goodQty, unitCost,
        receivedDate, 'SUBCONTRACT', s.subcontractId,
        `外注受入 ${s.subcontractNo} (${s.partnerName})`);
    }

    await this.db.execute(`
UPDATE dbo.t_subcontract_order
SET ReceivedQty = ReceivedQty + @Good, DefectQty = DefectQty + @Defect,
    ReceivedDate = @Date, Status = @Status,
    Remarks = ISNULL(Remarks + CHAR(13) + CHAR(10), N'') + @Note,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE SubcontractId = @Id;`, {
      Id: id, Good: goodQty, Defect: defectQty,
      Date: receivedDate, Status: Codes.SbcReceived,
      // C# 版と同じ「MM/dd」の形にする (以前は yyyy-MM-dd の後ろを切り出して「MM-dd」になっていた)
      Note: String(note ?? '').trim() ? `[受入 ${String(receivedDate).slice(5, 10).replace('-', '/')}] ${note}` : '',
      User: actor.userId,
    });

    await this.audit.log(actor, 'SUBCONTRACT_RECEIVED', 'SUBCONTRACT', id,
      `${s.subcontractNo} 受入 ${qty(goodQty)} / 不良 ${qty(defectQty)}`);

    return this.getSubcontract(id);
  }

  async cancelSubcontract(actor, id, reason) {
    await this.db.execute(`
UPDATE dbo.t_subcontract_order
SET Status = @Status, Remarks = ISNULL(Remarks + CHAR(13) + CHAR(10), N'') + @Reason,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE SubcontractId = @Id;`, {
      Id: id, Status: Codes.SbcCanceled,
      Reason: `[取消] ${String(reason ?? '').trim()}`, User: actor.userId,
    });

    await this.audit.log(actor, 'SUBCONTRACT_CANCELED', 'SUBCONTRACT', id, reason);
    return this.getSubcontract(id);
  }

  /*============================================================
   * 設備負荷 (山積み)
   *==========================================================*/

  /**
   * 生産計画を工順に展開し、作業区ごと・日ごとの必要時間を積む。
   *
   * 必要時間 = 段取時間 + 標準時間 × 数量。
   * 完成希望日から逆算して、工程を 1 稼働日ずつさかのぼって割り当てる。
   * 能力を超えた日は「山崩し」が必要な日として印を付ける。
   */
  async calculateLoad(actor, planId) {
    const plan = await this.getPlan(planId);
    if (!plan) throw new BusinessError('生産計画が見つかりません。');

    const workcenters = new Map((await this.listWorkcenters()).map((w) => [w.workcenterCode, w]));

    const routeRows = await this.db.query(`
SELECT pp.ProductCode, pp.[LineNo], pp.ProcessCode, pp.StandardHours, pp.SetupHours,
       pp.WorkcenterCode, pp.IsSubcontract
FROM dbo.m_product_process pp
WHERE pp.WorkcenterCode IS NOT NULL
ORDER BY pp.ProductCode, pp.[LineNo];`);

    const byProduct = new Map();
    for (const r of routeRows) {
      const product = text(r.ProductCode);
      if (!byProduct.has(product)) byProduct.set(product, []);
      byProduct.get(product).push({
        lineNo: int(r.LineNo),
        hours: num(r.StandardHours),
        setup: num(r.SetupHours),
        workcenter: text(r.WorkcenterCode),
      });
    }
    for (const list of byProduct.values()) list.sort((a, b) => a.lineNo - b.lineNo);

    // 部品表も展開して、下位の品目の工程も積む
    const bom = await this.#loadBom();
    const demands = [];
    for (const line of plan.lines) {
      explode(bom, line.productCode, line.planQty, line.dueDate, 0, demands);
    }

    const load = new Map();

    for (const d of demands) {
      const route = byProduct.get(d.productCode);
      if (!route) continue;

      // 最終工程を完成希望日に置き、前の工程を 1 稼働日ずつ前へ。
      // 土日に積むと必ず能力超過になってしまうため、稼働日だけを使う。
      let day = previousWorkday(d.dueDate, true);

      for (let i = route.length - 1; i >= 0; i--) {
        const step = route[i];
        const hours = step.setup + step.hours * d.qty;
        if (hours <= 0) continue;

        const key = `${step.workcenter}|${day}`;
        load.set(key, (load.get(key) ?? 0) + hours);
        day = previousWorkday(addDays(day, -1), true);
      }
    }

    const saved = await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM dbo.t_workcenter_load WHERE PlanId = @Id;', { Id: planId });

      let n = 0;
      for (const key of [...load.keys()].sort()) {
        const [wcCode, day] = key.split('|');
        const hours = load.get(key);

        const wc = workcenters.get(wcCode);
        if (!wc) continue;

        const capacity = isWorkday(day) ? wc.dailyCapacity : 0;
        // C# と同じ偶数丸め (負荷率は小数 4 桁、負荷は小数 2 桁)
        const rate = capacity === 0 ? (hours > 0 ? 999 : 0) : ratioRound(hours, capacity, 4);

        await tx.execute(`
INSERT INTO dbo.t_workcenter_load
 (PlanId, WorkcenterCode, LoadDate, CapacityHours, LoadHours, LoadRate, IsOverload)
VALUES (@Plan, @Wc, @Date, @Cap, @Load, @Rate, @Over);`, {
          Plan: planId, Wc: wcCode, Date: day,
          Cap: capacity, Load: ratioRound(hours, 1, 2, false), Rate: rate, Over: hours > capacity,
        });
        n++;
      }

      await auditTx(tx, actor, 'LOAD_CALCULATED', 'PRODUCTION_PLAN', planId,
        `${plan.planNo} 山積み ${n} 行`);
      return n;
    });

    return { rows: saved, summary: await this.getLoadSummary(planId) };
  }

  async getLoadSummary(planId) {
    const rows = await this.db.query(`
SELECT l.LoadId, l.PlanId, l.WorkcenterCode, w.WorkcenterName, w.IsSubcontract,
       l.LoadDate, l.CapacityHours, l.LoadHours, l.LoadRate, l.IsOverload
FROM dbo.t_workcenter_load l
INNER JOIN dbo.m_workcenter w ON w.WorkcenterCode = l.WorkcenterCode
WHERE l.PlanId = @Id
ORDER BY w.DisplayOrder, l.LoadDate;`, { Id: planId });

    const groups = new Map();

    for (const r of rows) {
      const code = text(r.WorkcenterCode);
      if (!groups.has(code)) {
        groups.set(code, {
          workcenterCode: code,
          workcenterName: str(r.WorkcenterName) ?? code,
          isSubcontract: bool(r.IsSubcontract),
          kindName: bool(r.IsSubcontract) ? '委託' : '自社',
          totalCapacity: 0, totalLoad: 0, overloadDays: 0,
          days: [],
        });
      }

      const g = groups.get(code);
      const capacityHours = num(r.CapacityHours);
      const loadHours = num(r.LoadHours);
      const isOverload = bool(r.IsOverload);

      g.totalCapacity += capacityHours;
      g.totalLoad += loadHours;
      if (isOverload) g.overloadDays++;

      g.days.push({
        loadId: int(r.LoadId),
        planId: int(r.PlanId),
        workcenterCode: code,
        workcenterName: str(r.WorkcenterName),
        loadDate: dateOnly(r.LoadDate),
        capacityHours,
        loadHours,
        loadRate: num(r.LoadRate),
        isOverload,
      });
    }

    return [...groups.values()].map((g) => ({
      ...g,
      // C# 版・Java 版と同じく不具合を修正: .5 ちょうどを C# と同じ偶数丸めにする
      loadRate: ratioRound(g.totalLoad, g.totalCapacity, 1),
    }));
  }
}

/*============================================================
 * 補助
 *==========================================================*/

/** 所要量計算の状態の表示名 (C# 版は画面側で分岐している)。 */
function mrpStatusName(status) {
  return {
    [Codes.MrpRunning]: '実行中', [Codes.MrpDone]: '完了', [Codes.MrpFailed]: '失敗',
  }[status] ?? status;
}

/** 部品表を展開して、下位の品目の所要量を積む。 */
function explode(bom, productCode, qtyNeeded, dueDate, level, into) {
  if (level > MAX_BOM_LEVEL) return;   // 部品表が輪になっている場合の歯止め

  into.push({ productCode, level, qty: qtyNeeded, dueDate });

  const children = bom.get(productCode);
  if (!children) return;

  for (const c of children) {
    const need = qtyNeeded * c.qty * (1 + c.lossRate / 100);
    explode(bom, c.child, need, dueDate, level + 1, into);
  }
}

/** 土日は稼働しないものとする。祝日カレンダーは持っていない。 */
function isWorkday(isoDate) {
  const d = parse(isoDate).getDay();
  return d !== 0 && d !== 6;
}

/** その日を含めて、直前の稼働日までさかのぼる。 */
function previousWorkday(isoDate, includeSelf) {
  let d = includeSelf ? isoDate : addDays(isoDate, -1);
  let guard = 0;
  while (!isWorkday(d) && guard++ < 14) d = addDays(d, -1);
  return d;
}

async function auditTx(tx, actor, eventType, targetType, targetId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, @TargetType, @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType, TargetType: targetType,
    TargetId: String(targetId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function roundAway(v) {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

function round4(v) {
  const scaled = v * 10000;
  return (scaled < 0 ? -Math.round(-scaled) : Math.round(scaled)) / 10000;
}

function round2(v) {
  return Math.round(Number(v ?? 0) * 100) / 100;
}

function round1(v) {
  return Math.round(Number(v ?? 0) * 10) / 10;
}

function qty(v) {
  return Number(v ?? 0).toLocaleString('ja-JP', { maximumFractionDigits: 2 });
}
