/**
 * 積算。C# 版の EstimateService に対応する。
 *
 *   積算科目 (内訳書の階層) / 単価マスタ / 複合単価 (歩掛) を元に内訳を組み、
 *   直接工事費 ─ 共通仮設費 ─ 現場管理費 ─ 一般管理費等 ─ 工事価格 と積み上げる。
 *
 * 確定した積算からは、提出用の販売見積と、受注後の実行予算を起こせる。
 */

import { bool, buf, dateOnly, dateTime, int, intOrNull, num, str, text, today } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { addDays } from '../lib/dates.js';
import { BusinessError } from '../lib/errors.js';
import { nextEstimateNo } from './numbering.js';

const ESTIMATE_SELECT = `
SELECT e.EstimateId, e.EstimateNo, e.ProjectId, p.ProjectCode, p.ProjectName,
       e.PartnerCode, pt.PartnerName, e.DeptCode, d.DeptName, e.Title,
       e.ConstTypeCode, ct.ConstTypeName, e.SiteAddress, e.EstimateDate, e.Status,
       e.MaterialCost, e.LaborCost, e.SubconCost, e.MachineCost, e.OtherCost, e.DirectCost,
       e.CommonTempRate, e.CommonTempCost, e.SiteMgmtRate, e.SiteMgmtCost,
       e.GeneralAdminRate, e.GeneralAdminCost,
       e.NetAmount, e.TaxCode, e.TaxAmount, e.TotalAmount, e.QuotedAmount,
       e.SalesQuotationId, e.ProjectBudgetId, e.Remarks,
       e.CreatedAt, e.CreatedByUserId, e.UpdatedAt, e.UpdatedByUserId, e.RowVer
FROM dbo.t_estimate e
LEFT JOIN dbo.m_project p ON p.ProjectId = e.ProjectId
LEFT JOIN dbo.m_partner pt ON pt.PartnerCode = e.PartnerCode
LEFT JOIN dbo.m_department d ON d.DeptCode = e.DeptCode
LEFT JOIN dbo.m_construction_type ct ON ct.ConstTypeCode = e.ConstTypeCode`;

function shapeEstimate(r) {
  const status = text(r.Status);
  const e = {
    estimateId: int(r.EstimateId),
    estimateNo: text(r.EstimateNo),
    projectId: intOrNull(r.ProjectId),
    projectCode: str(r.ProjectCode),
    projectName: str(r.ProjectName),
    partnerCode: str(r.PartnerCode),
    partnerName: str(r.PartnerName),
    deptCode: text(r.DeptCode),
    deptName: str(r.DeptName),
    title: text(r.Title),
    constTypeCode: str(r.ConstTypeCode),
    constTypeName: str(r.ConstTypeName),
    siteAddress: str(r.SiteAddress),
    estimateDate: dateOnly(r.EstimateDate),
    status,
    statusName: Codes.EstimateStatusName(status),
    isEditable: status === Codes.EstDraft,
    materialCost: num(r.MaterialCost),
    laborCost: num(r.LaborCost),
    subconCost: num(r.SubconCost),
    machineCost: num(r.MachineCost),
    otherCost: num(r.OtherCost),
    directCost: num(r.DirectCost),
    commonTempRate: num(r.CommonTempRate),
    commonTempCost: num(r.CommonTempCost),
    siteMgmtRate: num(r.SiteMgmtRate),
    siteMgmtCost: num(r.SiteMgmtCost),
    generalAdminRate: num(r.GeneralAdminRate),
    generalAdminCost: num(r.GeneralAdminCost),
    netAmount: num(r.NetAmount),
    taxCode: str(r.TaxCode),
    taxAmount: num(r.TaxAmount),
    totalAmount: num(r.TotalAmount),
    quotedAmount: num(r.QuotedAmount),
    salesQuotationId: intOrNull(r.SalesQuotationId),
    projectBudgetId: intOrNull(r.ProjectBudgetId),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
    lines: [],
  };

  return withDerived(e);
}

/** 計算で出せる値を足す。 */
function withDerived(e) {
  e.netConstructionCost = e.directCost + e.commonTempCost;          // 純工事費
  e.constructionCost = e.netConstructionCost + e.siteMgmtCost;      // 工事原価
  e.submitAmount = e.quotedAmount > 0 ? e.quotedAmount : e.totalAmount;
  e.discount = e.quotedAmount > 0 ? e.totalAmount - e.quotedAmount : 0;
  e.grossProfit = e.netAmount - e.constructionCost;
  e.grossMarginRate = e.netAmount === 0 ? 0 : round1(e.grossProfit * 100 / e.netAmount);
  return e;
}

function shapeLine(r) {
  const costType = text(r.CostType);
  const itemLevel = int(r.ItemLevel);
  return {
    estimateLineId: int(r.EstimateLineId),
    estimateId: int(r.EstimateId),
    lineNo: int(r.LineNo),
    itemLevel,
    isDetail: itemLevel >= 3,
    costItemCode: str(r.CostItemCode),
    compositeCode: str(r.CompositeCode),
    priceCode: str(r.PriceCode),
    itemName: text(r.ItemName),
    spec: str(r.Spec),
    costType,
    costTypeName: Codes.CostTypeName(costType),
    unitName: str(r.UnitName),
    quantity: num(r.Quantity),
    unitPrice: num(r.UnitPrice),
    amount: num(r.Amount),
    remarks: str(r.Remarks),
  };
}

export class EstimateService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  /*============================================================
   * 積算科目・単価・歩掛
   *==========================================================*/

  async listCostItems() {
    const rows = await this.db.query(`
SELECT CostItemCode, CostItemName, ParentCode, ItemLevel, CostType, UnitName,
       AccountCode, DisplayOrder, IsActive
FROM dbo.m_cost_item WHERE IsActive = 1 ORDER BY DisplayOrder, CostItemCode;`);

    return rows.map((r) => {
      const level = int(r.ItemLevel);
      const costType = text(r.CostType);
      return {
        costItemCode: text(r.CostItemCode),
        costItemName: text(r.CostItemName),
        parentCode: str(r.ParentCode),
        itemLevel: level,
        costType,
        costTypeName: Codes.CostTypeName(costType),
        unitName: str(r.UnitName),
        accountCode: str(r.AccountCode),
        displayOrder: int(r.DisplayOrder),
        isActive: bool(r.IsActive),
        indented: '　'.repeat(Math.max(0, level - 1)) + text(r.CostItemName),
      };
    });
  }

  async listUnitPrices(keyword = null, costType = null) {
    const rows = await this.db.query(`
SELECT UnitPriceId, PriceCode, PriceName, Spec, CostType, UnitName, UnitPrice,
       AreaCode, EffectiveFrom, EffectiveTo, SourceName, IsActive
FROM dbo.m_unit_price
WHERE IsActive = 1
  AND (@Kw IS NULL OR PriceName LIKE @Kw OR PriceCode LIKE @Kw OR Spec LIKE @Kw)
  AND (@Type IS NULL OR CostType = @Type)
ORDER BY CostType, PriceName;`, {
      Kw: keyword ? `%${String(keyword).trim()}%` : null,
      Type: costType || null,
    });

    return rows.map((r) => {
      const type = text(r.CostType);
      const spec = str(r.Spec);
      const name = text(r.PriceName);
      return {
        unitPriceId: int(r.UnitPriceId),
        priceCode: text(r.PriceCode),
        priceName: name,
        spec,
        costType: type,
        costTypeName: Codes.CostTypeName(type),
        unitName: text(r.UnitName),
        price: num(r.UnitPrice),
        areaCode: text(r.AreaCode),
        effectiveFrom: dateOnly(r.EffectiveFrom),
        effectiveTo: dateOnly(r.EffectiveTo),
        sourceName: str(r.SourceName),
        isActive: bool(r.IsActive),
        display: spec ? `${name} (${spec})` : name,
      };
    });
  }

  async saveUnitPrice(actor, p) {
    if (!String(p.priceCode ?? '').trim() || !String(p.priceName ?? '').trim()) {
      throw new BusinessError('単価コードと名称を入力してください。');
    }
    if (p.price < 0) throw new BusinessError('単価は 0 以上で入力してください。');

    const args = {
      Id: p.unitPriceId ?? 0, Code: p.priceCode, Name: p.priceName,
      Spec: p.spec || null, Type: p.costType, Unit: p.unitName,
      Price: p.price, Area: p.areaCode || 'STD', From: p.effectiveFrom,
      To: p.effectiveTo || null, Source: p.sourceName || null, Active: p.isActive !== false,
    };

    let id = p.unitPriceId ?? 0;

    if (id > 0) {
      await this.db.execute(`
UPDATE dbo.m_unit_price
SET PriceCode = @Code, PriceName = @Name, Spec = @Spec, CostType = @Type, UnitName = @Unit,
    UnitPrice = @Price, AreaCode = @Area, EffectiveFrom = @From, EffectiveTo = @To,
    SourceName = @Source, IsActive = @Active
WHERE UnitPriceId = @Id;`, args);
    } else {
      id = int(await this.db.scalar(`
INSERT INTO dbo.m_unit_price
 (PriceCode, PriceName, Spec, CostType, UnitName, UnitPrice, AreaCode, EffectiveFrom,
  EffectiveTo, SourceName, IsActive)
OUTPUT INSERTED.UnitPriceId
VALUES (@Code, @Name, @Spec, @Type, @Unit, @Price, @Area, @From, @To, @Source, @Active);`, args));
    }

    await this.audit.log(actor, 'UNIT_PRICE_SAVE', 'UNIT_PRICE', id,
      `${p.priceName} ${yen(p.price)}円/${p.unitName}`);
    return id;
  }

  async listComposites(withLines = false) {
    const rows = await this.db.query(`
SELECT CompositeId, CompositeCode, CompositeName, Spec, UnitName,
       MaterialCost, LaborCost, MachineCost, OtherCost, TotalCost,
       EffectiveFrom, Remarks, IsActive
FROM dbo.m_composite_price WHERE IsActive = 1 ORDER BY CompositeCode;`);

    const list = rows.map((r) => {
      const spec = str(r.Spec);
      const name = text(r.CompositeName);
      return {
        compositeId: int(r.CompositeId),
        compositeCode: text(r.CompositeCode),
        compositeName: name,
        spec,
        unitName: text(r.UnitName),
        materialCost: num(r.MaterialCost),
        laborCost: num(r.LaborCost),
        machineCost: num(r.MachineCost),
        otherCost: num(r.OtherCost),
        totalCost: num(r.TotalCost),
        effectiveFrom: dateOnly(r.EffectiveFrom),
        remarks: str(r.Remarks),
        isActive: bool(r.IsActive),
        display: spec ? `${name} (${spec})` : name,
        lines: [],
      };
    });

    if (!withLines || list.length === 0) return list;

    const lineRows = await this.db.query(`
SELECT CompositeLineId, CompositeId, [LineNo], PriceCode, ItemName, CostType,
       UnitName, Quantity, UnitPrice, Amount
FROM dbo.m_composite_line ORDER BY CompositeId, [LineNo];`);

    const lines = lineRows.map((r) => {
      const costType = text(r.CostType);
      return {
        compositeLineId: int(r.CompositeLineId),
        compositeId: int(r.CompositeId),
        lineNo: int(r.LineNo),
        priceCode: str(r.PriceCode),
        itemName: text(r.ItemName),
        costType,
        costTypeName: Codes.CostTypeName(costType),
        unitName: str(r.UnitName),
        quantity: num(r.Quantity),
        unitPrice: num(r.UnitPrice),
        amount: num(r.Amount),
      };
    });

    for (const c of list) c.lines = lines.filter((l) => l.compositeId === c.compositeId);
    return list;
  }

  /** 複合単価を保存する。明細の金額と合計は、単価マスタの最新値で組み立て直す。 */
  async saveComposite(actor, c) {
    if (!String(c.compositeCode ?? '').trim() || !String(c.compositeName ?? '').trim()) {
      throw new BusinessError('複合単価のコードと名称を入力してください。');
    }
    if (c.lines.length === 0) throw new BusinessError('内訳を 1 行以上入力してください。');

    // 単価マスタを参照している行は、最新の単価で置き換える
    const prices = new Map((await this.listUnitPrices()).map((p) => [p.priceCode, p]));
    for (const l of c.lines) {
      const p = l.priceCode ? prices.get(l.priceCode) : null;
      if (p) {
        l.unitPrice = p.price;
        l.costType = p.costType;
        if (!l.unitName) l.unitName = p.unitName;
      }
    }
    recalcComposite(c);

    const id = await this.db.transaction(async (tx) => {
      let compositeId = c.compositeId ?? 0;

      if (compositeId > 0) {
        await tx.execute(`
UPDATE dbo.m_composite_price
SET CompositeCode = @Code, CompositeName = @Name, Spec = @Spec, UnitName = @Unit,
    MaterialCost = @Mat, LaborCost = @Lab, MachineCost = @Mac, OtherCost = @Oth,
    TotalCost = @Total, Remarks = @Remarks, IsActive = @Active
WHERE CompositeId = @Id;`, {
          Id: compositeId, Code: c.compositeCode, Name: c.compositeName,
          Spec: c.spec || null, Unit: c.unitName,
          Mat: c.materialCost, Lab: c.laborCost, Mac: c.machineCost,
          Oth: c.otherCost, Total: c.totalCost,
          Remarks: c.remarks || null, Active: c.isActive !== false,
        });

        await tx.execute('DELETE FROM dbo.m_composite_line WHERE CompositeId = @Id;', { Id: compositeId });
      } else {
        compositeId = int(await tx.scalar(`
INSERT INTO dbo.m_composite_price
 (CompositeCode, CompositeName, Spec, UnitName, MaterialCost, LaborCost, MachineCost,
  OtherCost, TotalCost, EffectiveFrom, Remarks, IsActive)
OUTPUT INSERTED.CompositeId
VALUES (@Code, @Name, @Spec, @Unit, @Mat, @Lab, @Mac, @Oth, @Total, @From, @Remarks, @Active);`, {
          Code: c.compositeCode, Name: c.compositeName, Spec: c.spec || null,
          Unit: c.unitName, Mat: c.materialCost, Lab: c.laborCost,
          Mac: c.machineCost, Oth: c.otherCost, Total: c.totalCost,
          From: c.effectiveFrom || '2020-04-01', Remarks: c.remarks || null,
          Active: c.isActive !== false,
        }));
      }

      let no = 0;
      for (const l of c.lines) {
        no++;
        await tx.execute(`
INSERT INTO dbo.m_composite_line
 (CompositeId, [LineNo], PriceCode, ItemName, CostType, UnitName, Quantity, UnitPrice, Amount)
VALUES (@Id, @No, @Price, @Name, @Type, @Unit, @Qty, @Up, @Amount);`, {
          Id: compositeId, No: no, Price: l.priceCode || null,
          Name: l.itemName, Type: l.costType, Unit: l.unitName || null,
          Qty: l.quantity, Up: l.unitPrice, Amount: l.amount,
        });
      }

      await auditTx(tx, actor, 'COMPOSITE_SAVE', 'COMPOSITE', compositeId,
        `${c.compositeName} ${yen(c.totalCost)}円/${c.unitName}`);
      return compositeId;
    });

    return id;
  }

  /*============================================================
   * 積算書
   *==========================================================*/

  async search(f = {}) {
    const rows = await this.db.query(`${ESTIMATE_SELECT}
WHERE (@From IS NULL OR e.EstimateDate >= @From)
  AND (@To IS NULL OR e.EstimateDate <= @To)
  AND (@Status IS NULL OR e.Status = @Status)
  AND (@ProjectId IS NULL OR e.ProjectId = @ProjectId)
  AND (@Kw IS NULL OR e.Title LIKE @Kw OR e.EstimateNo LIKE @Kw)
ORDER BY e.EstimateId DESC;`, {
      From: f.from || null, To: f.to || null, Status: f.status || null,
      ProjectId: f.projectId ?? null,
      Kw: f.keyword ? `%${String(f.keyword).trim()}%` : null,
    });
    return rows.map(shapeEstimate);
  }

  async get(id) {
    const row = await this.db.first(`${ESTIMATE_SELECT} WHERE e.EstimateId = @Id;`, { Id: id });
    if (!row) return null;

    const e = shapeEstimate(row);
    e.lines = await this.listLines(id);
    return e;
  }

  async listLines(estimateId) {
    const rows = await this.db.query(`
SELECT EstimateLineId, EstimateId, [LineNo], ItemLevel, CostItemCode, CompositeCode, PriceCode,
       ItemName, Spec, CostType, UnitName, Quantity, UnitPrice, Amount, Remarks
FROM dbo.t_estimate_line WHERE EstimateId = @Id ORDER BY [LineNo];`, { Id: estimateId });
    return rows.map(shapeLine);
  }

  /** 諸経費率の既定値をシステム設定から読む。 */
  async defaultRates() {
    const read = async (key, fallback) => {
      const v = Number(await this.master.getConfig(key, String(fallback)));
      return Number.isFinite(v) ? v : fallback;
    };

    return {
      commonTemp: await read('ESTIMATE_COMMON_TEMP_RATE', 6.5),
      siteMgmt: await read('ESTIMATE_SITE_MGMT_RATE', 12.0),
      general: await read('ESTIMATE_GENERAL_RATE', 8.0),
    };
  }

  async #taxRateOf(taxCode) {
    if (!taxCode) return 0.10;
    const taxes = await this.master.listTaxClasses(false);
    return taxes.find((t) => t.taxCode === taxCode)?.taxRate ?? 0.10;
  }

  /** 金額を積み上げ直す (保存前の確認にも使う)。 */
  async recalculate(e) {
    recalcEstimate(e, await this.#taxRateOf(e.taxCode));
    return e;
  }

  async save(actor, e) {
    if (!String(e.title ?? '').trim()) throw new BusinessError('件名を入力してください。');
    if (!String(e.deptCode ?? '').trim()) throw new BusinessError('部門を選んでください。');
    if (e.estimateId > 0 && e.status !== Codes.EstDraft) {
      throw new BusinessError('確定した積算は変更できません。取消してから作り直してください。');
    }

    for (const l of e.lines.filter((x) => x.itemLevel >= 3)) {
      if (l.quantity < 0) throw new BusinessError(`${l.itemName} : 数量は 0 以上で入力してください。`);
      if (l.unitPrice < 0) throw new BusinessError(`${l.itemName} : 単価は 0 以上で入力してください。`);
    }

    await this.recalculate(e);

    const id = await this.db.transaction(async (tx) => {
      const ps = {
        Id: e.estimateId, ProjectId: e.projectId ?? null,
        Partner: e.partnerCode || null, Dept: e.deptCode, Title: e.title,
        Type: e.constTypeCode || null, Site: e.siteAddress || null, Date: e.estimateDate,
        Mat: e.materialCost, Lab: e.laborCost, Sub: e.subconCost,
        Mac: e.machineCost, Oth: e.otherCost, Direct: e.directCost,
        CtR: e.commonTempRate, CtC: e.commonTempCost,
        SmR: e.siteMgmtRate, SmC: e.siteMgmtCost,
        GaR: e.generalAdminRate, GaC: e.generalAdminCost,
        Net: e.netAmount, Tax: e.taxCode || null, TaxAmt: e.taxAmount,
        Total: e.totalAmount, Quoted: e.quotedAmount,
        Remarks: e.remarks || null, User: actor.userId,
      };

      let estimateId = e.estimateId;

      if (estimateId > 0) {
        await tx.execute(`
UPDATE dbo.t_estimate
SET ProjectId = @ProjectId, PartnerCode = @Partner, DeptCode = @Dept, Title = @Title,
    ConstTypeCode = @Type, SiteAddress = @Site, EstimateDate = @Date,
    MaterialCost = @Mat, LaborCost = @Lab, SubconCost = @Sub, MachineCost = @Mac, OtherCost = @Oth,
    DirectCost = @Direct, CommonTempRate = @CtR, CommonTempCost = @CtC,
    SiteMgmtRate = @SmR, SiteMgmtCost = @SmC, GeneralAdminRate = @GaR, GeneralAdminCost = @GaC,
    NetAmount = @Net, TaxCode = @Tax, TaxAmount = @TaxAmt, TotalAmount = @Total,
    QuotedAmount = @Quoted, Remarks = @Remarks,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE EstimateId = @Id;`, ps);

        await tx.execute('DELETE FROM dbo.t_estimate_line WHERE EstimateId = @Id;', { Id: estimateId });
      } else {
        const no = await nextEstimateNo(tx, e.estimateDate);
        estimateId = int(await tx.scalar(`
INSERT INTO dbo.t_estimate
 (EstimateNo, ProjectId, PartnerCode, DeptCode, Title, ConstTypeCode, SiteAddress, EstimateDate, Status,
  MaterialCost, LaborCost, SubconCost, MachineCost, OtherCost, DirectCost,
  CommonTempRate, CommonTempCost, SiteMgmtRate, SiteMgmtCost, GeneralAdminRate, GeneralAdminCost,
  NetAmount, TaxCode, TaxAmount, TotalAmount, QuotedAmount, Remarks, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.EstimateId
VALUES (@No, @ProjectId, @Partner, @Dept, @Title, @Type, @Site, @Date, @Status,
        @Mat, @Lab, @Sub, @Mac, @Oth, @Direct, @CtR, @CtC, @SmR, @SmC, @GaR, @GaC,
        @Net, @Tax, @TaxAmt, @Total, @Quoted, @Remarks, @User, @User);`,
        { ...ps, No: no, Status: Codes.EstDraft }));
      }

      let lineNo = 0;
      for (const l of e.lines) {
        lineNo++;
        await tx.execute(`
INSERT INTO dbo.t_estimate_line
 (EstimateId, [LineNo], ItemLevel, CostItemCode, CompositeCode, PriceCode, ItemName, Spec,
  CostType, UnitName, Quantity, UnitPrice, Amount, Remarks)
VALUES (@Id, @No, @Level, @Item, @Comp, @Price, @Name, @Spec, @Type, @Unit, @Qty, @Up, @Amount, @Remarks);`, {
          Id: estimateId, No: lineNo, Level: l.itemLevel,
          Item: l.costItemCode || null, Comp: l.compositeCode || null, Price: l.priceCode || null,
          Name: l.itemName, Spec: l.spec || null, Type: l.costType,
          Unit: l.unitName || null, Qty: l.quantity, Up: l.unitPrice,
          Amount: l.amount, Remarks: l.remarks || null,
        });
      }

      await auditTx(tx, actor, 'ESTIMATE_SAVED', 'ESTIMATE', estimateId,
        `${e.estimateNo} ${e.title} 工事価格 ${yen(e.netAmount)}`);
      return estimateId;
    });

    return this.get(id);
  }

  async fix(actor, id) {
    const e = await this.get(id);
    if (!e) throw new BusinessError('積算が見つかりません。');
    if (e.status !== Codes.EstDraft) throw new BusinessError('作成中の積算だけ確定できます。');
    if (e.lines.filter((l) => l.isDetail).length === 0) {
      throw new BusinessError('細目が 1 行もありません。');
    }
    if (e.directCost <= 0) throw new BusinessError('直接工事費が 0 です。数量と単価を入れてください。');

    await this.db.execute(`
UPDATE dbo.t_estimate SET Status = @Status, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE EstimateId = @Id;`, { Id: id, Status: Codes.EstFixed, User: actor.userId });

    await this.audit.log(actor, 'ESTIMATE_FIXED', 'ESTIMATE', id, `${e.estimateNo} を確定`);
    return this.get(id);
  }

  async cancel(actor, id, reason) {
    await this.db.execute(`
UPDATE dbo.t_estimate SET Status = @Status,
    Remarks = ISNULL(Remarks + CHAR(13) + CHAR(10), N'') + @Reason,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE EstimateId = @Id;`, {
      Id: id, Status: Codes.EstCanceled,
      Reason: `[取消] ${String(reason ?? '').trim()}`, User: actor.userId,
    });

    await this.audit.log(actor, 'ESTIMATE_CANCELED', 'ESTIMATE', id, reason);
    return this.get(id);
  }

  async delete(actor, id) {
    const e = await this.get(id);
    if (!e) throw new BusinessError('積算が見つかりません。');
    if (e.status !== Codes.EstDraft) throw new BusinessError('作成中の積算だけ削除できます。');

    await this.db.execute('DELETE FROM dbo.t_estimate WHERE EstimateId = @Id;', { Id: id });
    await this.audit.log(actor, 'ESTIMATE_DELETED', 'ESTIMATE', id, e.estimateNo);
  }

  /** 新規作成用の積算 (既定値入り)。 */
  async createNew(actor) {
    const rates = await this.defaultRates();
    return withDerived({
      estimateId: 0, estimateNo: '',
      projectId: null, partnerCode: '', deptCode: actor.deptCode,
      title: '', constTypeCode: '', siteAddress: '',
      estimateDate: today(),
      status: Codes.EstDraft, statusName: Codes.EstimateStatusName(Codes.EstDraft), isEditable: true,
      materialCost: 0, laborCost: 0, subconCost: 0, machineCost: 0, otherCost: 0, directCost: 0,
      commonTempRate: rates.commonTemp, commonTempCost: 0,
      siteMgmtRate: rates.siteMgmt, siteMgmtCost: 0,
      generalAdminRate: rates.general, generalAdminCost: 0,
      netAmount: 0, taxCode: 'T10S', taxAmount: 0, totalAmount: 0, quotedAmount: 0,
      salesQuotationId: null, projectBudgetId: null,
      remarks: '', rowVer: null,
      lines: [],
    });
  }

  /*============================================================
   * 複合単価の展開
   *==========================================================*/

  /** 複合単価を細目 1 行に展開する。単価は歩掛から求めた 1 単位あたりの原価。 */
  expandComposite(c, quantity) {
    const costType = dominantCostType(c);
    return {
      itemLevel: 3,
      isDetail: true,
      costItemCode: null,
      compositeCode: c.compositeCode,
      priceCode: null,
      itemName: c.compositeName,
      spec: c.spec,
      costType,
      costTypeName: Codes.CostTypeName(costType),
      unitName: c.unitName,
      quantity,
      unitPrice: c.totalCost,
      amount: roundAway(quantity * c.totalCost),
      remarks: '複合単価から展開',
    };
  }

  /*============================================================
   * 見積・実行予算への連携
   *==========================================================*/

  /**
   * 積算から販売見積を組み立てる (提出用)。
   * 明細は大科目ごとに 1 行へまとめる。細目をそのまま出すと
   * 原価の内訳が相手に見えてしまうため。
   */
  async buildSalesQuote(estimateId) {
    const e = await this.get(estimateId);
    if (!e) throw new BusinessError('積算が見つかりません。');
    if (e.status !== Codes.EstFixed) throw new BusinessError('確定した積算だけ見積へ出せます。');

    const taxRate = await this.#taxRateOf(e.taxCode);
    // 値引きがあれば、その比率を各行に配る
    const ratio = e.totalAmount === 0 ? 1 : e.submitAmount / e.totalAmount;
    const overhead = e.commonTempCost + e.siteMgmtCost + e.generalAdminCost;

    const lines = [];
    let no = 0;

    for (const head of e.lines.filter((l) => l.itemLevel === 1).sort((a, b) => a.lineNo - b.lineNo)) {
      if (head.amount <= 0) continue;
      no++;

      // 直接工事費に対する諸経費を按分して、提出金額に見合う額にする
      const share = e.directCost === 0 ? 0 : head.amount / e.directCost;
      const withOverhead = head.amount + roundAway(overhead * share);
      const net = roundAway(withOverhead * ratio);
      const gross = roundAway(net * (1 + taxRate));

      lines.push({
        lineNo: no,
        productCode: null,
        itemName: head.itemName,
        spec: head.spec,
        quantity: 1,
        unitName: '式',
        unitPrice: gross,
        amount: gross,
        taxCode: e.taxCode || 'T10',
        supplierPartnerCode: null,
        costUnitPrice: head.amount,
        costAmount: head.amount,
        costTaxAmount: 0, costNetAmount: 0,
        accountCode: '4110',
        deptCode: e.deptCode,
        remarks: null,
        taxAmount: 0, netAmount: 0,
      });
    }

    return {
      salesQuotationId: 0, quoteNo: '',
      partnerCode: e.partnerCode ?? '',
      deptCode: e.deptCode,
      title: e.title,
      quoteDate: today(),
      expiryDate: addDays(today(), 30),
      deliveryDate: null,
      deliveryPlace: e.siteAddress,
      paymentTerms: null,
      status: Codes.SqDraft,
      remarks: `積算 ${e.estimateNo} から作成`,
      rowVer: null,
      amount: 0, taxAmount: 0, netAmount: 0,
      costAmount: 0, costNetAmount: 0, grossProfit: 0, marginRate: 0,
      lines,
    };
  }

  /** 積算から工事実行予算の明細を組み立てる (受注後の原価の目標)。原価区分ごとにまとめる。 */
  async buildBudgetLines(estimateId) {
    const e = await this.get(estimateId);
    if (!e) throw new BusinessError('積算が見つかりません。');
    if (e.status !== Codes.EstFixed) throw new BusinessError('確定した積算だけ実行予算へ出せます。');

    const items = new Map((await this.listCostItems()).map((i) => [i.costItemCode, i]));

    const groups = new Map();
    for (const l of e.lines.filter((x) => x.isDetail && x.amount !== 0)) {
      if (!groups.has(l.costType)) groups.set(l.costType, []);
      groups.get(l.costType).push(l);
    }

    const lines = [];
    let no = 0;

    for (const costType of [...groups.keys()].sort()) {
      const g = groups.get(costType);
      no++;

      const accountCode = g
        .map((l) => (l.costItemCode ? items.get(l.costItemCode)?.accountCode : null))
        .find((a) => a) ?? '5110';

      const amount = g.reduce((s, l) => s + l.amount, 0);

      lines.push({
        lineNo: no,
        costCategory: costType,
        costCategoryName: Codes.CostCategoryName(costType),
        itemName: Codes.CostTypeName(costType),
        spec: null,
        quantity: 1,
        unitName: '式',
        unitPrice: amount,
        amount,
        remarks: `積算 ${e.estimateNo} から (${accountCode})`,
      });
    }

    // 諸経費は経費としてまとめて 1 行にする
    const overhead = e.commonTempCost + e.siteMgmtCost + e.generalAdminCost;
    if (overhead > 0) {
      lines.push({
        lineNo: no + 1,
        costCategory: Codes.CostExpense,
        costCategoryName: Codes.CostCategoryName(Codes.CostExpense),
        itemName: '現場経費・一般管理費',
        spec: null,
        quantity: 1,
        unitName: '式',
        unitPrice: overhead,
        amount: overhead,
        remarks: `積算 ${e.estimateNo} の諸経費`,
      });
    }

    return lines;
  }

  /** 積算に、連携した先を書き戻す。 */
  async linkSalesQuote(actor, estimateId, salesQuotationId) {
    await this.db.execute('UPDATE dbo.t_estimate SET SalesQuotationId = @Q WHERE EstimateId = @Id;',
      { Id: estimateId, Q: salesQuotationId });
    await this.audit.log(actor, 'ESTIMATE_LINKED', 'ESTIMATE', estimateId,
      `販売見積 ${salesQuotationId} へ連携`);
  }

  async linkProjectBudget(actor, estimateId, projectBudgetId) {
    await this.db.execute('UPDATE dbo.t_estimate SET ProjectBudgetId = @B WHERE EstimateId = @Id;',
      { Id: estimateId, B: projectBudgetId });
    await this.audit.log(actor, 'ESTIMATE_LINKED', 'ESTIMATE', estimateId,
      `実行予算 ${projectBudgetId} へ連携`);
  }
}

/*============================================================
 * 計算
 *==========================================================*/

/**
 * 明細から金額を積み上げ、諸経費と工事価格を求め直す。
 *
 *   直接工事費 ─ 共通仮設費 ─ 現場管理費 ─ 一般管理費等 ─ 工事価格
 *
 * 共通仮設費は直接工事費に対する率、現場管理費は純工事費に対する率、
 * 一般管理費等は工事原価に対する率で計算する。
 */
export function recalcEstimate(e, taxRate) {
  for (const l of e.lines) {
    l.isDetail = l.itemLevel >= 3;
    if (l.isDetail) l.amount = roundAway(Number(l.quantity ?? 0) * Number(l.unitPrice ?? 0));
    l.costTypeName = Codes.CostTypeName(l.costType);
  }

  const detail = e.lines.filter((l) => l.isDetail);
  const sumOf = (type) => detail.filter((l) => l.costType === type).reduce((s, l) => s + l.amount, 0);

  e.materialCost = sumOf(Codes.CostMaterial);
  e.laborCost = sumOf(Codes.CostLabor);
  e.subconCost = sumOf(Codes.CostSubcon);
  e.machineCost = sumOf(Codes.CostMachine);
  e.otherCost = sumOf(Codes.CostExpense);
  e.directCost = e.materialCost + e.laborCost + e.subconCost + e.machineCost + e.otherCost;

  e.commonTempCost = roundAway(e.directCost * e.commonTempRate / 100);
  const netConstruction = e.directCost + e.commonTempCost;
  e.siteMgmtCost = roundAway(netConstruction * e.siteMgmtRate / 100);
  const construction = netConstruction + e.siteMgmtCost;
  e.generalAdminCost = roundAway(construction * e.generalAdminRate / 100);

  e.netAmount = construction + e.generalAdminCost;
  e.taxAmount = roundAway(e.netAmount * taxRate);
  e.totalAmount = e.netAmount + e.taxAmount;

  rollUp(e.lines);
  return withDerived(e);
}

/** 大科目・中科目に、その配下の細目の合計を入れる。 */
function rollUp(lines) {
  const ordered = [...lines].sort((a, b) => a.lineNo - b.lineNo);

  for (let i = 0; i < ordered.length; i++) {
    const head = ordered[i];
    if (head.itemLevel >= 3) continue;

    let sum = 0;
    for (let j = i + 1; j < ordered.length; j++) {
      if (ordered[j].itemLevel <= head.itemLevel) break;
      if (ordered[j].itemLevel >= 3) sum += ordered[j].amount;
    }
    head.amount = sum;
  }
}

/** 複合単価の明細から 1 単位あたりの原価を求め直す。 */
export function recalcComposite(c) {
  for (const l of c.lines) {
    l.amount = roundAway(Number(l.quantity ?? 0) * Number(l.unitPrice ?? 0));
    l.costTypeName = Codes.CostTypeName(l.costType);
  }

  const sumOf = (...types) => c.lines
    .filter((l) => types.includes(l.costType))
    .reduce((s, l) => s + l.amount, 0);

  c.materialCost = sumOf(Codes.CostMaterial);
  c.laborCost = sumOf(Codes.CostLabor);
  c.machineCost = sumOf(Codes.CostMachine);
  c.otherCost = sumOf(Codes.CostSubcon, Codes.CostExpense);
  c.totalCost = c.materialCost + c.laborCost + c.machineCost + c.otherCost;
  return c;
}

/** 複合単価のうち、いちばん大きい原価区分を代表にする。 */
function dominantCostType(c) {
  const pairs = [
    [Codes.CostMaterial, c.materialCost],
    [Codes.CostLabor, c.laborCost],
    [Codes.CostMachine, c.machineCost],
    [Codes.CostExpense, c.otherCost],
  ];
  return pairs.sort((a, b) => b[1] - a[1])[0][0];
}

/*--- 補助 ---*/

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

function round1(v) {
  return Math.round(v * 10) / 10;
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}
