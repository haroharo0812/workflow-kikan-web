/**
 * 製造。C# 版の ManufacturingService に対応する。
 *
 *   工程マスタ / 標準工順 → 製造ロット → 材料払出 → 工程完了 → 完成入庫
 *
 * 原価はロットに積み上げる。材料費は在庫の移動平均単価、
 * 労務費と製造経費は工程の賃率 × 実績時間で求める。
 */

import { bool, buf, dateOnly, dateTime, int, intOrNull, num, str, text, sameRowVer } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { nextLotNo } from './numbering.js';
import { issueInternal, receiveInternal } from './inventory.js';
import { createJournal, postJournal } from './journal.js';

const LOT_SELECT = `
SELECT l.LotId, l.LotNo, l.ProductCode, p.ProductName, p.UnitName, l.DeptCode, d.DeptName,
       l.PlannedQty, l.CompletedQty, l.DefectQty, l.PlanDate, l.StartDate, l.FinishDate, l.Status,
       l.MaterialCost, l.LaborCost, l.OverheadCost, l.TotalCost, l.UnitCost,
       l.JournalId, j.JournalNo, l.Remarks,
       l.CreatedAt, l.CreatedByUserId, l.UpdatedAt, l.UpdatedByUserId, l.RowVer
FROM dbo.t_lot l
INNER JOIN dbo.m_product p ON p.ProductCode = l.ProductCode
INNER JOIN dbo.m_department d ON d.DeptCode = l.DeptCode
LEFT JOIN dbo.t_journal j ON j.JournalId = l.JournalId`;

const EDITABLE = [Codes.LotPlanned, Codes.LotReleased];

function shapeProcess(r) {
  const outputState = text(r.OutputState);
  return {
    processCode: text(r.ProcessCode),
    processName: text(r.ProcessName),
    deptCode: str(r.DeptCode),
    deptName: str(r.DeptName),
    hourlyRate: num(r.HourlyRate),
    overheadRate: num(r.OverheadRate),
    outputState,
    outputStateName: Codes.StockStateName(outputState),
    description: str(r.Description),
    displayOrder: int(r.DisplayOrder),
    isActive: bool(r.IsActive),
  };
}

function shapeLot(r) {
  const status = text(r.Status);
  return {
    lotId: int(r.LotId),
    lotNo: text(r.LotNo),
    productCode: text(r.ProductCode),
    productName: str(r.ProductName),
    unitName: str(r.UnitName),
    deptCode: text(r.DeptCode),
    deptName: str(r.DeptName),
    plannedQty: num(r.PlannedQty),
    completedQty: num(r.CompletedQty),
    defectQty: num(r.DefectQty),
    planDate: dateOnly(r.PlanDate),
    startDate: dateOnly(r.StartDate),
    finishDate: dateOnly(r.FinishDate),
    status,
    statusName: Codes.LotStatusName(status),
    isEditable: EDITABLE.includes(status),
    materialCost: num(r.MaterialCost),
    laborCost: num(r.LaborCost),
    overheadCost: num(r.OverheadCost),
    totalCost: num(r.TotalCost),
    unitCost: num(r.UnitCost),
    journalId: intOrNull(r.JournalId),
    journalNo: str(r.JournalNo),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
    processes: [],
    materials: [],
  };
}

export class ManufacturingService {
  constructor(db, audit, master, product) {
    this.db = db;
    this.audit = audit;
    this.master = master;
    this.product = product;
  }

  /*============================================================
   * 工程マスタ
   *==========================================================*/

  async listProcesses(activeOnly = true) {
    const rows = await this.db.query(`
SELECT p.ProcessCode, p.ProcessName, p.DeptCode, d.DeptName, p.HourlyRate, p.OverheadRate,
       p.OutputState, p.Description, p.DisplayOrder, p.IsActive
FROM dbo.m_process p
LEFT JOIN dbo.m_department d ON d.DeptCode = p.DeptCode
WHERE (@ActiveOnly = 0 OR p.IsActive = 1)
ORDER BY p.DisplayOrder, p.ProcessCode;`, { ActiveOnly: activeOnly ? 1 : 0 });
    return rows.map(shapeProcess);
  }

  async getProcess(processCode) {
    return (await this.listProcesses(false)).find((p) => p.processCode === processCode) ?? null;
  }

  async saveProcess(actor, p, isNew) {
    requirePermission(actor);

    if (!String(p.processCode ?? '').trim()) throw new BusinessError('工程コードを入力してください。');
    if (!String(p.processName ?? '').trim()) throw new BusinessError('工程名を入力してください。');
    if (p.hourlyRate < 0 || p.overheadRate < 0) {
      throw new BusinessError('賃率・製造経費率に負の値は入力できません。');
    }

    const ps = {
      Code: p.processCode, Name: p.processName, Dept: p.deptCode || null,
      Rate: p.hourlyRate, Overhead: p.overheadRate, State: p.outputState,
      Desc: p.description || null, Order: int(p.displayOrder), Active: p.isActive !== false,
    };

    if (isNew) {
      if (await this.getProcess(p.processCode)) {
        throw new BusinessError(`工程コード '${p.processCode}' は既に登録されています。`);
      }
      await this.db.execute(`
INSERT INTO dbo.m_process
 (ProcessCode, ProcessName, DeptCode, HourlyRate, OverheadRate, OutputState, Description,
  DisplayOrder, IsActive)
VALUES (@Code, @Name, @Dept, @Rate, @Overhead, @State, @Desc, @Order, @Active);`, ps);
    } else {
      await this.db.execute(`
UPDATE dbo.m_process
SET ProcessName = @Name, DeptCode = @Dept, HourlyRate = @Rate, OverheadRate = @Overhead,
    OutputState = @State, Description = @Desc, DisplayOrder = @Order, IsActive = @Active
WHERE ProcessCode = @Code;`, ps);
    }

    await this.audit.log(actor, isNew ? 'PROCESS_CREATED' : 'PROCESS_UPDATED', 'PROCESS',
      p.processCode, `${p.processName} 賃率 ${yen(p.hourlyRate)}/時`);

    return this.getProcess(p.processCode);
  }

  async deleteProcess(actor, processCode) {
    requirePermission(actor);

    const used = int(await this.db.scalar(`
SELECT (SELECT COUNT(*) FROM dbo.m_product_process WHERE ProcessCode = @C)
     + (SELECT COUNT(*) FROM dbo.t_lot_process WHERE ProcessCode = @C) AS n;`, { C: processCode }));

    if (used > 0) {
      throw new BusinessError(`この工程は ${used} 件で使われているため削除できません。無効にしてください。`);
    }

    await this.db.execute('DELETE FROM dbo.m_process WHERE ProcessCode = @C;', { C: processCode });
    await this.audit.log(actor, 'PROCESS_DELETED', 'PROCESS', processCode, null);
  }

  /*============================================================
   * 標準工順
   *==========================================================*/

  async listProductProcesses(productCode) {
    const rows = await this.db.query(`
SELECT pp.ProductProcessId, pp.ProductCode, pp.[LineNo], pp.ProcessCode, p.ProcessName,
       pp.StandardHours, pp.Remarks
FROM dbo.m_product_process pp
INNER JOIN dbo.m_process p ON p.ProcessCode = pp.ProcessCode
WHERE pp.ProductCode = @C ORDER BY pp.[LineNo];`, { C: productCode });

    return rows.map((r) => ({
      productProcessId: int(r.ProductProcessId),
      productCode: text(r.ProductCode),
      lineNo: int(r.LineNo),
      processCode: text(r.ProcessCode),
      processName: str(r.ProcessName),
      standardHours: num(r.StandardHours),
      remarks: str(r.Remarks),
    }));
  }

  async saveProductProcesses(actor, productCode, processes) {
    requirePermission(actor);

    await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM dbo.m_product_process WHERE ProductCode = @C;', { C: productCode });

      let no = 1;
      for (const p of processes) {
        await tx.execute(`
INSERT INTO dbo.m_product_process (ProductCode, [LineNo], ProcessCode, StandardHours, Remarks)
VALUES (@Product, @No, @Process, @Hours, @Remarks);`, {
          Product: productCode, No: no++, Process: p.processCode,
          Hours: num(p.standardHours), Remarks: p.remarks || null,
        });
      }

      await auditTx(tx, actor, 'PRODUCT_PROCESS_SAVED', 'PRODUCT', productCode,
        `標準工順 ${processes.length} 工程`);
    });

    return this.listProductProcesses(productCode);
  }

  /*============================================================
   * 製造ロット
   *==========================================================*/

  async getLot(lotId, withDetails = true) {
    const row = await this.db.first(`${LOT_SELECT} WHERE l.LotId = @Id;`, { Id: lotId });
    if (!row) return null;

    const lot = shapeLot(row);
    if (withDetails) {
      lot.processes = await this.listLotProcesses(lotId);
      lot.materials = await this.listLotMaterials(lotId);
    }
    return lot;
  }

  async searchLots(f = {}) {
    const rows = await this.db.query(`${LOT_SELECT}
WHERE (@From IS NULL OR l.PlanDate >= @From)
  AND (@To IS NULL OR l.PlanDate <= @To)
  AND (@Status IS NULL OR l.Status = @Status)
  AND (@Product IS NULL OR l.ProductCode = @Product)
  AND (@Dept IS NULL OR l.DeptCode = @Dept)
  AND (@Keyword IS NULL OR l.LotNo LIKE @Keyword OR p.ProductName LIKE @Keyword)
ORDER BY l.PlanDate DESC, l.LotNo DESC;`, {
      From: f.from || null, To: f.to || null, Status: f.status || null,
      Product: f.productCode || null, Dept: f.deptCode || null,
      Keyword: f.keyword ? `%${String(f.keyword).trim()}%` : null,
    });
    return rows.map(shapeLot);
  }

  async listLotProcesses(lotId) {
    const rows = await this.db.query(`
SELECT lp.LotProcessId, lp.LotId, lp.[LineNo], lp.ProcessCode, p.ProcessName, lp.Status,
       lp.PlanHours, lp.ActualHours, lp.UserId, u.UserName, lp.StartAt, lp.FinishAt,
       lp.LaborCost, lp.OverheadCost, lp.OutputState, lp.Remarks
FROM dbo.t_lot_process lp
INNER JOIN dbo.m_process p ON p.ProcessCode = lp.ProcessCode
LEFT JOIN dbo.m_user u ON u.UserId = lp.UserId
WHERE lp.LotId = @Id ORDER BY lp.[LineNo];`, { Id: lotId });

    return rows.map((r) => {
      const status = text(r.Status);
      const outputState = text(r.OutputState);
      return {
        lotProcessId: int(r.LotProcessId),
        lotId: int(r.LotId),
        lineNo: int(r.LineNo),
        processCode: text(r.ProcessCode),
        processName: str(r.ProcessName),
        status,
        statusName: Codes.ProcessStatusName(status),
        isDone: status === Codes.ProcDone,
        planHours: num(r.PlanHours),
        actualHours: num(r.ActualHours),
        userId: intOrNull(r.UserId),
        userName: str(r.UserName),
        startAt: dateTime(r.StartAt),
        finishAt: dateTime(r.FinishAt),
        laborCost: num(r.LaborCost),
        overheadCost: num(r.OverheadCost),
        outputState,
        outputStateName: Codes.StockStateName(outputState),
        remarks: str(r.Remarks),
      };
    });
  }

  async listLotMaterials(lotId) {
    const rows = await this.db.query(`
SELECT m.LotMaterialId, m.LotId, m.[LineNo], m.ProductCode, p.ProductName, p.UnitName,
       m.Quantity, m.UnitCost, m.Amount, m.IssuedDate, m.Remarks
FROM dbo.t_lot_material m
INNER JOIN dbo.m_product p ON p.ProductCode = m.ProductCode
WHERE m.LotId = @Id ORDER BY m.[LineNo];`, { Id: lotId });

    return rows.map((r) => {
      const issuedDate = dateOnly(r.IssuedDate);
      return {
        lotMaterialId: int(r.LotMaterialId),
        lotId: int(r.LotId),
        lineNo: int(r.LineNo),
        productCode: text(r.ProductCode),
        productName: str(r.ProductName),
        unitName: str(r.UnitName),
        quantity: num(r.Quantity),
        unitCost: num(r.UnitCost),
        amount: num(r.Amount),
        issuedDate,
        isIssued: !!issuedDate,
        remarks: str(r.Remarks),
      };
    });
  }

  /*--- ロットの作成 ---*/

  /**
   * 製品と数量から、標準工順と構成品 (BOM) を写した製造ロットを組み立てる。
   * 商品マスタのセット品・加工品の構成をそのまま材料として使う。
   */
  async buildLot(productCode, quantity, deptCode, planDate) {
    const product = await this.product.get(productCode);
    if (!product) throw new BusinessError(`商品 '${productCode}' が見つかりません。`);
    if (quantity <= 0) throw new BusinessError('計画数量は 0 より大きい値にしてください。');

    const materials = [];
    let no = 1;
    for (const c of product.components) {
      const child = await this.product.get(c.childProductCode, false);
      materials.push({
        lotMaterialId: 0,
        lineNo: no++,
        productCode: c.childProductCode,
        productName: child?.productName ?? null,
        unitName: child?.unitName ?? null,
        quantity: c.quantity * quantity,
        unitCost: 0, amount: 0,
        issuedDate: null, isIssued: false,
        remarks: '構成品から',
      });
    }

    const processes = [];
    no = 1;
    for (const pp of await this.listProductProcesses(productCode)) {
      const process = await this.getProcess(pp.processCode);
      const outputState = process?.outputState ?? Codes.StockWip;

      processes.push({
        lotProcessId: 0,
        lineNo: no++,
        processCode: pp.processCode,
        processName: pp.processName,
        status: Codes.ProcWaiting,
        statusName: Codes.ProcessStatusName(Codes.ProcWaiting),
        isDone: false,
        planHours: pp.standardHours * quantity,
        actualHours: 0,
        userId: null,
        laborCost: 0, overheadCost: 0,
        outputState,
        outputStateName: Codes.StockStateName(outputState),
        remarks: null,
      });
    }

    return {
      lotId: 0, lotNo: '',
      productCode: product.productCode,
      productName: product.productName,
      unitName: product.unitName,
      deptCode,
      plannedQty: quantity,
      completedQty: 0, defectQty: 0,
      planDate,
      startDate: null, finishDate: null,
      status: Codes.LotPlanned,
      statusName: Codes.LotStatusName(Codes.LotPlanned),
      isEditable: true,
      materialCost: 0, laborCost: 0, overheadCost: 0, totalCost: 0, unitCost: 0,
      journalId: null, remarks: '', rowVer: null,
      processes, materials,
    };
  }

  async saveLot(actor, lot) {
    if (lot.plannedQty <= 0) throw new BusinessError('計画数量は 0 より大きい値にしてください。');
    if (!String(lot.productCode ?? '').trim()) throw new BusinessError('製品を選択してください。');

    const id = await this.db.transaction(async (tx) => {
      let lotId = lot.lotId;

      if (!lotId) {
        const no = await nextLotNo(tx, lot.planDate);
        lotId = int(await tx.scalar(`
INSERT INTO dbo.t_lot
 (LotNo, ProductCode, DeptCode, PlannedQty, PlanDate, Status, Remarks, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.LotId
VALUES (@No, @Product, @Dept, @Qty, @Date, @Status, @Remarks, @User, @User);`, {
          No: no, Product: lot.productCode, Dept: lot.deptCode,
          Qty: lot.plannedQty, Date: lot.planDate,
          Status: Codes.LotPlanned, Remarks: lot.remarks || null, User: actor.userId,
        }));

        await auditTx(tx, actor, 'LOT_CREATED', 'LOT', lotId,
          `${no} ${lot.productCode} ${qty(lot.plannedQty)}`);
      } else {
        const cur = await tx.first(
          'SELECT Status, RowVer FROM dbo.t_lot WITH (UPDLOCK) WHERE LotId = @Id;', { Id: lotId });
        if (!cur) throw new BusinessError('対象のロットが見つかりません。');

        if (!EDITABLE.includes(text(cur.Status))) {
          throw new BusinessError(
            `ステータスが「${Codes.LotStatusName(text(cur.Status))}」のロットは編集できません。`);
        }
        if (lot.rowVer && !sameRowVer(cur.RowVer, lot.rowVer)) {
          throw new BusinessError('他の利用者がこのロットを更新しました。画面を再表示してからやり直してください。');
        }

        await tx.execute(`
UPDATE dbo.t_lot
SET ProductCode = @Product, DeptCode = @Dept, PlannedQty = @Qty, PlanDate = @Date,
    Remarks = @Remarks, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE LotId = @Id;`, {
          Id: lotId, Product: lot.productCode, Dept: lot.deptCode,
          Qty: lot.plannedQty, Date: lot.planDate,
          Remarks: lot.remarks || null, User: actor.userId,
        });

        await tx.execute('DELETE FROM dbo.t_lot_process WHERE LotId = @Id;', { Id: lotId });
        await tx.execute(
          'DELETE FROM dbo.t_lot_material WHERE LotId = @Id AND IssuedDate IS NULL;', { Id: lotId });

        await auditTx(tx, actor, 'LOT_UPDATED', 'LOT', lotId, lot.lotNo);
      }

      let no = 1;
      for (const p of lot.processes) {
        await tx.execute(`
INSERT INTO dbo.t_lot_process
 (LotId, [LineNo], ProcessCode, Status, PlanHours, ActualHours, UserId, LaborCost, OverheadCost,
  OutputState, Remarks)
VALUES (@Lot, @No, @Process, @Status, @Plan, @Actual, @User, @Labor, @Overhead, @State, @Remarks);`, {
          Lot: lotId, No: no++, Process: p.processCode,
          Status: p.status || Codes.ProcWaiting, Plan: num(p.planHours), Actual: num(p.actualHours),
          User: p.userId ?? null, Labor: num(p.laborCost), Overhead: num(p.overheadCost),
          State: p.outputState || Codes.StockWip, Remarks: p.remarks || null,
        });
      }

      // 払出済みの材料はそのまま残っているので、その次の行番号から入れる
      const issued = int(await tx.scalar(
        'SELECT COUNT(*) AS n FROM dbo.t_lot_material WHERE LotId = @Id AND IssuedDate IS NOT NULL;',
        { Id: lotId }));

      let mno = issued + 1;
      for (const m of lot.materials.filter((x) => !x.isIssued)) {
        await tx.execute(`
INSERT INTO dbo.t_lot_material (LotId, [LineNo], ProductCode, Quantity, UnitCost, Amount, Remarks)
VALUES (@Lot, @No, @Product, @Qty, @Unit, @Amount, @Remarks);`, {
          Lot: lotId, No: mno++, Product: m.productCode,
          Qty: num(m.quantity), Unit: num(m.unitCost), Amount: num(m.amount),
          Remarks: m.remarks || null,
        });
      }

      return lotId;
    });

    return this.getLot(id);
  }

  /** 製造指示を出す (計画 → 製造指示済)。 */
  async releaseLot(actor, lotId) {
    await this.db.transaction(async (tx) => {
      const lot = await loadLot(tx, lotId);

      if (lot.status !== Codes.LotPlanned) {
        throw new BusinessError(
          `ステータスが「${Codes.LotStatusName(lot.status)}」のロットは指示できません。`);
      }

      const processes = int(await tx.scalar(
        'SELECT COUNT(*) AS n FROM dbo.t_lot_process WHERE LotId = @Id;', { Id: lotId }));
      if (processes === 0) {
        throw new BusinessError('工程が登録されていません。製品の標準工順を登録してください。');
      }

      await tx.execute(`
UPDATE dbo.t_lot SET Status = @Status, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE LotId = @Id;`, { Id: lotId, Status: Codes.LotReleased, User: actor.userId });

      await auditTx(tx, actor, 'LOT_RELEASED', 'LOT', lotId, lot.lotNo);
    });

    return this.getLot(lotId);
  }

  /*--- 材料の払出 ---*/

  /** 材料を在庫から払い出し、ロットの材料費に積む。 */
  async issueMaterials(actor, lotId, issueDate) {
    await this.db.transaction(async (tx) => {
      const lot = await loadLot(tx, lotId);

      if (lot.status === Codes.LotPlanned) {
        throw new BusinessError('製造指示を出してから材料を払い出してください。');
      }
      if (lot.status === Codes.LotFinished || lot.status === Codes.LotCanceled) {
        throw new BusinessError(
          `ステータスが「${Codes.LotStatusName(lot.status)}」のロットには払い出せません。`);
      }

      const pending = await tx.query(`
SELECT LotMaterialId, ProductCode, Quantity FROM dbo.t_lot_material
WHERE LotId = @Id AND IssuedDate IS NULL ORDER BY [LineNo];`, { Id: lotId });

      if (pending.length === 0) throw new BusinessError('払い出す材料がありません。');

      let total = 0;

      for (const m of pending) {
        const productCode = text(m.ProductCode);
        const quantity = num(m.Quantity);

        const unitCost = await issueInternal(tx, actor, productCode, Codes.StockMaterial,
          quantity, issueDate, 'LOT', lotId, `${lot.lotNo} へ払出`);

        const amount = roundAway(quantity * unitCost);

        await tx.execute(`
UPDATE dbo.t_lot_material SET UnitCost = @Unit, Amount = @Amount, IssuedDate = @Date
WHERE LotMaterialId = @Id;`, {
          Id: int(m.LotMaterialId), Unit: unitCost, Amount: amount, Date: issueDate,
        });

        total += amount;
      }

      await tx.execute(`
UPDATE dbo.t_lot
SET MaterialCost = MaterialCost + @Amount,
    Status = CASE WHEN Status = N'RELEASED' THEN N'WIP' ELSE Status END,
    StartDate = ISNULL(StartDate, @Date),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE LotId = @Id;`, { Id: lotId, Amount: total, Date: issueDate, User: actor.userId });

      await recalculateCost(tx, lotId);

      await auditTx(tx, actor, 'LOT_MATERIAL_ISSUED', 'LOT', lotId,
        `${lot.lotNo} 材料 ${pending.length} 件 / ${yen(total)}円`);
    });

    return this.getLot(lotId);
  }

  /*--- 工程の進行 ---*/

  /**
   * 工程を完了する。実績時間から労務費と製造経費を計算し、
   * 工程の出力状態に応じてロットの状態を進める。
   */
  async completeProcess(actor, lotProcessId, actualHours, workerUserId, remarks) {
    if (actualHours < 0) throw new BusinessError('実績時間に負の値は入力できません。');

    const lotId = await this.db.transaction(async (tx) => {
      const lp = await tx.first(`
SELECT lp.LotId, lp.[LineNo], lp.ProcessCode, lp.Status, lp.OutputState, l.LotNo, l.Status AS LotStatus
FROM dbo.t_lot_process lp
INNER JOIN dbo.t_lot l ON l.LotId = lp.LotId
WHERE lp.LotProcessId = @Id;`, { Id: lotProcessId });
      if (!lp) throw new BusinessError('対象の工程が見つかりません。');

      const status = text(lp.Status);
      const lotStatus = text(lp.LotStatus);

      if (status === Codes.ProcDone) throw new BusinessError('この工程は既に完了しています。');
      if (lotStatus === Codes.LotPlanned) {
        throw new BusinessError('製造指示を出してから工程を進めてください。');
      }
      if (lotStatus === Codes.LotFinished || lotStatus === Codes.LotCanceled) {
        throw new BusinessError(
          `ステータスが「${Codes.LotStatusName(lotStatus)}」のロットは進められません。`);
      }

      const process = await this.getProcess(text(lp.ProcessCode));
      if (!process) throw new BusinessError(`工程 '${text(lp.ProcessCode)}' が見つかりません。`);

      const labor = roundAway(actualHours * process.hourlyRate);
      const overhead = roundAway(actualHours * process.overheadRate);

      await tx.execute(`
UPDATE dbo.t_lot_process
SET Status = @Status, ActualHours = @Hours, UserId = @Worker, FinishAt = SYSDATETIME(),
    StartAt = ISNULL(StartAt, SYSDATETIME()), LaborCost = @Labor, OverheadCost = @Overhead,
    Remarks = @Remarks
WHERE LotProcessId = @Id;`, {
        Id: lotProcessId, Status: Codes.ProcDone, Hours: actualHours,
        Worker: workerUserId ?? null, Labor: labor, Overhead: overhead,
        Remarks: remarks || null,
      });

      // ロットの状態は、完了した工程の出力状態に合わせる
      // (完成入庫は別操作なので、ここでは半製品までしか進めない)
      const outputState = text(lp.OutputState);
      const newStatus = outputState === Codes.StockSemi || outputState === Codes.StockFinished
        ? Codes.LotSemi
        : Codes.LotWip;

      await tx.execute(`
UPDATE dbo.t_lot
SET LaborCost = LaborCost + @Labor, OverheadCost = OverheadCost + @Overhead,
    Status = @Status, StartDate = ISNULL(StartDate, CAST(SYSDATETIME() AS DATE)),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE LotId = @Id;`, {
        Id: int(lp.LotId), Labor: labor, Overhead: overhead,
        Status: newStatus, User: actor.userId,
      });

      await recalculateCost(tx, int(lp.LotId));

      await auditTx(tx, actor, 'LOT_PROCESS_DONE', 'LOT', int(lp.LotId),
        `${text(lp.LotNo)} 工程${int(lp.LineNo)} ${process.processName} `
        + `${round2(actualHours)}h / ${yen(labor + overhead)}円`);

      return int(lp.LotId);
    });

    return this.getLot(lotId);
  }

  /*--- 完成入庫 ---*/

  /**
   * ロットを完成させ、製品を在庫に受け入れる。
   *   借) 製品 / 貸) 仕掛品   (積み上げた原価を振り替える)
   */
  async completeLot(actor, lotId, completedQty, defectQty, finishDate, post = true) {
    if (completedQty <= 0) throw new BusinessError('完成数量は 0 より大きい値にしてください。');
    if (defectQty < 0) throw new BusinessError('不良数量に負の値は入力できません。');

    const wip = await this.master.getConfig(Codes.CfgAccWip, '1330');
    const finished = await this.master.getConfig(Codes.CfgAccFinished, '1350');

    await this.db.transaction(async (tx) => {
      const lot = await loadLot(tx, lotId);

      if (lot.status === Codes.LotFinished) throw new BusinessError('このロットは既に完成しています。');
      if (lot.status === Codes.LotPlanned || lot.status === Codes.LotCanceled) {
        throw new BusinessError(
          `ステータスが「${Codes.LotStatusName(lot.status)}」のロットは完成できません。`);
      }

      const pending = int(await tx.scalar(`
SELECT COUNT(*) AS n FROM dbo.t_lot_process
WHERE LotId = @Id AND Status IN (N'WAITING', N'RUNNING');`, { Id: lotId }));

      if (pending > 0) {
        throw new BusinessError(`未完了の工程が ${pending} 件あります。先に工程を完了してください。`);
      }

      await recalculateCost(tx, lotId);

      const cost = await tx.first(
        'SELECT MaterialCost, LaborCost, OverheadCost, TotalCost FROM dbo.t_lot WHERE LotId = @Id;',
        { Id: lotId });
      const total = num(cost?.TotalCost);

      const unitCost = completedQty > 0 ? round4(total / completedQty) : 0;

      // 製品として在庫へ受け入れる
      await receiveInternal(tx, actor, lot.productCode, Codes.StockFinished,
        completedQty, unitCost, finishDate, 'LOT', lotId, `${lot.lotNo} 完成入庫`);

      // 仕掛品 → 製品 の振替仕訳
      let journalId = 0;
      if (total > 0) {
        journalId = await createJournal(tx, actor, {
          journalDate: finishDate,
          journalType: Codes.JnlTransfer,
          description: `製造完成 ${lot.lotNo} ${lot.productCode} (${qty(completedQty)})`,
          status: Codes.JnlDraft,
          sourceType: 'LOT',
          sourceId: lotId,
          taxCalcMode: 'LINE',
          taxAdjustment: 0,
          lines: [
            {
              drCr: Codes.Debit, accountCode: finished, deptCode: lot.deptCode,
              amount: total, taxAmount: 0, description: '製品への振替',
            },
            {
              drCr: Codes.Credit, accountCode: wip, deptCode: lot.deptCode,
              amount: total, taxAmount: 0, description: '仕掛品の取崩',
            },
          ],
        });

        if (post) await postJournal(tx, actor, journalId);
      }

      await tx.execute(`
UPDATE dbo.t_lot
SET Status = @Status, CompletedQty = @Done, DefectQty = @Ng, FinishDate = @Date,
    UnitCost = @Unit, JournalId = @Journal, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE LotId = @Id;`, {
        Id: lotId, Status: Codes.LotFinished, Done: completedQty,
        Ng: defectQty, Date: finishDate, Unit: unitCost,
        Journal: journalId === 0 ? null : journalId, User: actor.userId,
      });

      await auditTx(tx, actor, 'LOT_COMPLETED', 'LOT', lotId,
        `${lot.lotNo} 完成 ${qty(completedQty)} / 原価 ${yen(total)}円 (単価 ${round2(unitCost)})`);
    });

    return this.getLot(lotId);
  }

  async cancelLot(actor, lotId, reason) {
    if (!String(reason ?? '').trim()) throw new BusinessError('中止の理由を入力してください。');

    await this.db.transaction(async (tx) => {
      const lot = await loadLot(tx, lotId);
      if (lot.status === Codes.LotFinished) throw new BusinessError('完成したロットは中止できません。');

      await tx.execute(`
UPDATE dbo.t_lot SET Status = @Status, Remarks = @Reason,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User WHERE LotId = @Id;`, {
        Id: lotId, Status: Codes.LotCanceled, Reason: String(reason).trim(), User: actor.userId,
      });

      await auditTx(tx, actor, 'LOT_CANCELED', 'LOT', lotId, `${lot.lotNo} : ${String(reason).trim()}`);
    });

    return this.getLot(lotId);
  }

  async deleteLot(actor, lotId) {
    await this.db.transaction(async (tx) => {
      const lot = await loadLot(tx, lotId);

      if (lot.status !== Codes.LotPlanned && lot.status !== Codes.LotCanceled) {
        throw new BusinessError('計画中か中止したロットだけ削除できます。');
      }

      const issued = int(await tx.scalar(
        'SELECT COUNT(*) AS n FROM dbo.t_lot_material WHERE LotId = @Id AND IssuedDate IS NOT NULL;',
        { Id: lotId }));
      if (issued > 0) throw new BusinessError('材料を払い出したロットは削除できません。');

      await tx.execute('DELETE FROM dbo.t_lot WHERE LotId = @Id;', { Id: lotId });
      await auditTx(tx, actor, 'LOT_DELETED', 'LOT', lotId, lot.lotNo);
    });
  }
}

/*--- 補助 ---*/

/** 材料費・労務費・製造経費を実績から集計し直す。 */
async function recalculateCost(tx, lotId) {
  await tx.execute(`
UPDATE l
SET MaterialCost = ISNULL(m.Amount, 0),
    LaborCost = ISNULL(p.Labor, 0),
    OverheadCost = ISNULL(p.Overhead, 0),
    TotalCost = ISNULL(m.Amount, 0) + ISNULL(p.Labor, 0) + ISNULL(p.Overhead, 0)
FROM dbo.t_lot l
OUTER APPLY (SELECT SUM(Amount) AS Amount FROM dbo.t_lot_material WHERE LotId = l.LotId) m
OUTER APPLY (SELECT SUM(LaborCost) AS Labor, SUM(OverheadCost) AS Overhead
             FROM dbo.t_lot_process WHERE LotId = l.LotId) p
WHERE l.LotId = @Id;`, { Id: lotId });
}

async function loadLot(tx, lotId) {
  const r = await tx.first(`
SELECT LotId, LotNo, ProductCode, DeptCode, Status, PlannedQty
FROM dbo.t_lot WITH (UPDLOCK) WHERE LotId = @Id;`, { Id: lotId });
  if (!r) throw new BusinessError('対象のロットが見つかりません。');

  return {
    lotId: int(r.LotId),
    lotNo: text(r.LotNo),
    productCode: text(r.ProductCode),
    deptCode: text(r.DeptCode),
    status: text(r.Status),
    plannedQty: num(r.PlannedQty),
  };
}

function requirePermission(actor) {
  if (!actor.isAccountingStaff && actor.roleCode !== Codes.RoleManager) {
    throw new BusinessError('工程マスタを更新できるのは、部門長・経理・システム管理者だけです。');
  }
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

function qty(v) {
  return Number(v ?? 0).toLocaleString('ja-JP', { maximumFractionDigits: 2 });
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}
