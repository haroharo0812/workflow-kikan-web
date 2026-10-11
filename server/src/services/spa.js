/**
 * 製造小売 (SPA)。C# 版の SpaService に対応する。
 *
 *   販売計画 ─→ 正味所要量 ─→ 生産計画 ─→ (所要量計算) ─→ 製造ロット
 *                                                            │
 *                                          完成したロットの単価
 *                                                            ↓
 *                          本部在庫 ─ 出荷 → 店舗在庫 ─ 店頭売上 → 粗利・消化率
 *
 * 本部 (倉庫) の在庫は既存の t_inventory、店舗の在庫は t_store_stock。
 * 出荷は「本部から出庫して、店舗へ入れる」1 つの操作として扱う。
 * 出庫だけ通って入庫で落ちると在庫が消えるため、必ず同じトランザクションで行う。
 */

import { bool, dateOnly, dateTime, int, intOrNull, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { issueInternal, receiveInternal } from './inventory.js';
import { nextNo } from './numbering.js';

/** ロットの単位へ切り上げる。単位が 0 以下なら切り上げない。 */
export function roundUpToLot(quantity, lotSize) {
  if (!(lotSize > 0)) return quantity;
  return Math.ceil(quantity / lotSize) * lotSize;
}

function round2(v) {
  return v < 0 ? -Math.round(-v * 100) / 100 : Math.round(v * 100) / 100;
}

function round4(v) {
  return v < 0 ? -Math.round(-v * 10000) / 10000 : Math.round(v * 10000) / 10000;
}

function rate(part, whole, digits = 1) {
  if (!whole) return 0;
  return ratioRound(part, whole, digits);
}

/**
 * part ÷ whole × 100 を小数 digits 桁へ偶数丸めする (C# の Math.Round(x, digits) と同じ)。
 * C# 版・Java 版と同じく不具合を修正: Math.round は .5 をいつも切り上げるため、
 * ちょうど半分のとき (例: 49 ÷ 400 = 12.25%) に C# 版の 12.2% と食い違って 12.3% になっていた。
 * 小数のずれが出ないよう、値を 10^6 倍した整数 (BigInt) で割り算する。
 */
export function ratioRound(part, whole, digits = 1, percent = true) {
  const SCALE = 1000000;
  const p = BigInt(Math.round(Number(part ?? 0) * SCALE));
  const w = BigInt(Math.round(Number(whole ?? 0) * SCALE));
  if (w === 0n) return 0;
  const f = 10n ** BigInt(digits);
  let n = p * f * (percent ? 100n : 1n);
  let d = w;
  if (d < 0n) { n = -n; d = -d; }
  const neg = n < 0n;
  if (neg) n = -n;
  let q = n / d;
  const r2 = (n % d) * 2n;
  if (r2 > d || (r2 === d && q % 2n === 1n)) q += 1n;
  const v = Number(neg ? -q : q) / Number(f);
  return v === 0 ? 0 : v;
}


function shapeStore(r) {
  const storeType = text(r.StoreType);
  const closeDate = dateOnly(r.CloseDate);
  return {
    storeCode: text(r.StoreCode),
    storeName: text(r.StoreName),
    storeKana: str(r.StoreKana),
    storeType,
    storeTypeName: Codes.StoreTypeName(storeType),
    deptCode: str(r.DeptCode),
    deptName: str(r.DeptName),
    areaName: str(r.AreaName),
    floorSpace: r.FloorSpace == null ? null : num(r.FloorSpace),
    openDate: dateOnly(r.OpenDate),
    closeDate,
    remarks: str(r.Remarks),
    displayOrder: int(r.DisplayOrder),
    isActive: bool(r.IsActive),
  };
}

function shapeStock(r) {
  const receivedQty = num(r.ReceivedQty);
  const soldQty = num(r.SoldQty);
  const salesAmount = num(r.SalesAmount);
  const costAmount = num(r.CostAmount);

  return {
    storeCode: text(r.StoreCode),
    storeName: str(r.StoreName),
    productCode: text(r.ProductCode),
    productName: str(r.ProductName),
    categoryName: str(r.CategoryName),
    quantity: num(r.Quantity),
    unitCost: num(r.UnitCost),
    amount: num(r.Amount),
    receivedQty,
    soldQty,
    salesAmount,
    costAmount,
    remainQty: receivedQty - soldQty,
    grossProfit: salesAmount - costAmount,
    grossMarginRate: rate(salesAmount - costAmount, salesAmount),
    // 入れた数が 0 のときは判断の材料が無いので 0 を返す (0 ÷ 0 にしない)
    sellThroughRate: rate(soldQty, receivedQty),
    firstReceivedAt: dateOnly(r.FirstReceivedAt),
    lastSoldAt: dateOnly(r.LastSoldAt),
  };
}

function shapeMove(r) {
  const moveType = text(r.MoveType);
  const saleAmount = r.SaleAmount == null ? null : num(r.SaleAmount);
  const amount = num(r.Amount);

  return {
    moveId: int(r.MoveId),
    moveDate: dateOnly(r.MoveDate),
    moveType,
    moveTypeName: Codes.StoreMoveTypeName(moveType),
    fromStoreCode: str(r.FromStoreCode),
    fromStoreName: str(r.FromStoreName),
    toStoreCode: str(r.ToStoreCode),
    toStoreName: str(r.ToStoreName),
    productCode: text(r.ProductCode),
    productName: str(r.ProductName),
    quantity: num(r.Quantity),
    unitCost: num(r.UnitCost),
    amount,
    salePrice: r.SalePrice == null ? null : num(r.SalePrice),
    saleAmount,
    grossProfit: moveType === Codes.SMoveSale ? (saleAmount ?? 0) - amount : 0,
    sourceType: str(r.SourceType),
    sourceId: intOrNull(r.SourceId),
    description: str(r.Description),
    createdAt: dateTime(r.CreatedAt),
    createdByName: str(r.CreatedByName),
  };
}

function shapePlanLine(r) {
  const storeCode = str(r.StoreCode);
  const targetMonth = text(r.TargetMonth);

  return {
    planLineId: int(r.PlanLineId),
    planId: int(r.PlanId),
    lineNo: int(r.LineNo),
    storeCode,
    storeName: str(r.StoreName),
    storeLabel: storeCode ? (str(r.StoreName) || storeCode) : '全店',
    isAllStores: !storeCode,
    productCode: text(r.ProductCode),
    productName: str(r.ProductName),
    targetMonth,
    planQty: num(r.PlanQty),
    planPrice: num(r.PlanPrice),
    planAmount: num(r.PlanAmount),
    releasedQty: num(r.ReleasedQty),
    remarks: str(r.Remarks),
  };
}

function shapePlan(r) {
  const status = text(r.Status);
  const productionPlanId = intOrNull(r.ProductionPlanId);

  return {
    planId: int(r.PlanId),
    planNo: text(r.PlanNo),
    title: text(r.Title),
    planFrom: dateOnly(r.PlanFrom),
    planTo: dateOnly(r.PlanTo),
    status,
    statusName: Codes.PlanStatusName(status),
    isEditable: status === Codes.PlanDraft,
    fixedAt: dateTime(r.FixedAt),
    fixedByName: str(r.FixedByName),
    productionPlanId,
    productionPlanNo: str(r.ProductionPlanNo),
    isReleased: !!productionPlanId,
    releasedAt: dateTime(r.ReleasedAt),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByName: str(r.CreatedByName),
    lines: [],
  };
}

/** その月の末日 (yyyy-MM → Date)。生産計画の完成希望日に使う。 */
export function monthEnd(targetMonth) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(targetMonth ?? '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

const STORE_SELECT = `
SELECT s.StoreCode, s.StoreName, s.StoreKana, s.StoreType, s.DeptCode, d.DeptName,
       s.AreaName, s.FloorSpace, s.OpenDate, s.CloseDate, s.Remarks, s.DisplayOrder, s.IsActive
FROM dbo.m_store s
LEFT JOIN dbo.m_department d ON d.DeptCode = s.DeptCode`;

const PLAN_SELECT = `
SELECT p.PlanId, p.PlanNo, p.Title, p.PlanFrom, p.PlanTo, p.Status,
       p.FixedAt, uf.UserName AS FixedByName, p.ProductionPlanId, pp.PlanNo AS ProductionPlanNo,
       p.ReleasedAt, p.Remarks, p.CreatedAt, uc.UserName AS CreatedByName
FROM dbo.t_sales_plan p
LEFT JOIN dbo.m_user uf ON uf.UserId = p.FixedByUserId
LEFT JOIN dbo.m_user uc ON uc.UserId = p.CreatedByUserId
LEFT JOIN dbo.t_production_plan pp ON pp.PlanId = p.ProductionPlanId`;

export class SpaService {
  constructor(db, audit) {
    this.db = db;
    this.audit = audit;
  }

  /*--- 設定 ---*/

  async config(key, fallback) {
    const v = await this.db.scalar(
      'SELECT ConfigValue FROM dbo.m_system_config WHERE ConfigKey = @Key;', { Key: key });
    const s = String(v ?? '').trim();
    return s.length > 0 ? s : fallback;
  }

  /** 消化率がこれを下回ると注意を出す (%)。 */
  async warnPercent() {
    const v = Number(await this.config(Codes.CfgSpaSellThroughWarn, '60'));
    return Number.isFinite(v) ? v : 60;
  }

  /** 製造原価を商品原価へ引き継ぐ既定の方法。 */
  async costMethod() {
    const v = (await this.config(Codes.CfgSpaCostMethod, Codes.CostMethodLatest)).toUpperCase();
    return v === Codes.CostMethodAverage ? Codes.CostMethodAverage : Codes.CostMethodLatest;
  }

  /** 生産計画へ展開するとき、安全在庫を上乗せするか。 */
  async useSafetyStock() {
    return (await this.config(Codes.CfgSpaPlanUseSafety, '1')) === '1';
  }

  /*============================================================
   * 店舗
   *==========================================================*/

  async listStores(activeOnly = true) {
    const rows = await this.db.query(`${STORE_SELECT}
WHERE (@ActiveOnly = 0 OR s.IsActive = 1)
ORDER BY s.DisplayOrder, s.StoreCode;`, { ActiveOnly: activeOnly ? 1 : 0 });
    return rows.map(shapeStore);
  }

  async getStore(storeCode) {
    const rows = await this.db.query(`${STORE_SELECT} WHERE s.StoreCode = @Code;`, { Code: storeCode });
    return rows.length > 0 ? shapeStore(rows[0]) : null;
  }

  async saveStore(actor, store, isNew) {
    const code = String(store.storeCode ?? '').trim();
    const name = String(store.storeName ?? '').trim();

    if (!code) throw new BusinessError('店舗コードを入力してください。');
    if (!name) throw new BusinessError('店舗名を入力してください。');
    if (code.length > 20) throw new BusinessError('店舗コードは 20 文字以内で入力してください。');
    if (store.closeDate && store.openDate && store.closeDate < store.openDate) {
      throw new BusinessError('閉店日は開店日以降にしてください。');
    }
    if (Number(store.floorSpace ?? 0) < 0) throw new BusinessError('売場面積に負の値は入力できません。');

    if (isNew && await this.getStore(code)) {
      throw new BusinessError(`店舗コード '${code}' は既に登録されています。`);
    }

    await this.db.execute(`
MERGE dbo.m_store WITH (HOLDLOCK) AS t
USING (SELECT @Code AS StoreCode) AS s ON t.StoreCode = s.StoreCode
WHEN MATCHED THEN UPDATE SET
    StoreName = @Name, StoreKana = @Kana, StoreType = @Type, DeptCode = @Dept,
    AreaName = @Area, FloorSpace = @Floor, OpenDate = @Open, CloseDate = @Close,
    Remarks = @Remarks, DisplayOrder = @Order, IsActive = @Active, UpdatedAt = SYSDATETIME()
WHEN NOT MATCHED THEN INSERT
    (StoreCode, StoreName, StoreKana, StoreType, DeptCode, AreaName, FloorSpace,
     OpenDate, CloseDate, Remarks, DisplayOrder, IsActive)
    VALUES (@Code, @Name, @Kana, @Type, @Dept, @Area, @Floor,
            @Open, @Close, @Remarks, @Order, @Active);`, {
      Code: code, Name: name, Kana: store.storeKana || null,
      Type: store.storeType || Codes.StoreDirect, Dept: store.deptCode || null,
      Area: store.areaName || null,
      Floor: store.floorSpace == null || store.floorSpace === '' ? null : Number(store.floorSpace),
      Open: store.openDate || null, Close: store.closeDate || null,
      Remarks: store.remarks || null, Order: Number(store.displayOrder ?? 0),
      Active: store.isActive === false ? 0 : 1,
    });

    await this.audit.log(actor, isNew ? 'STORE_CREATED' : 'STORE_UPDATED', 'STORE', code,
      `${name} (${Codes.StoreTypeName(store.storeType || Codes.StoreDirect)})`);
  }

  async deleteStore(actor, storeCode) {
    const used = Number(await this.db.scalar(`
SELECT (SELECT COUNT(*) FROM dbo.t_store_stock WHERE StoreCode = @Code)
     + (SELECT COUNT(*) FROM dbo.t_store_move WHERE FromStoreCode = @Code OR ToStoreCode = @Code)
     + (SELECT COUNT(*) FROM dbo.t_sales_plan_line WHERE StoreCode = @Code);`, { Code: storeCode }));

    // 在庫や動きが付いた店舗を消すと、過去の売上がどの店のものか分からなくなる
    if (used > 0) {
      throw new BusinessError(
        `この店舗には在庫・動き・計画が ${used.toLocaleString('ja-JP')} 件あるため削除できません。`
        + '閉店日を入れて無効にしてください。');
    }

    await this.db.execute('DELETE FROM dbo.m_store WHERE StoreCode = @Code;', { Code: storeCode });
    await this.audit.log(actor, 'STORE_DELETED', 'STORE', storeCode, null);
  }

  /*============================================================
   * 店舗在庫
   *==========================================================*/

  async listStoreStock(storeCode = null, productCode = null, hideZero = false) {
    const rows = await this.db.query(`
SELECT k.StoreCode, s.StoreName, k.ProductCode, p.ProductName, p.CategoryName,
       k.Quantity, k.UnitCost, k.Amount, k.ReceivedQty, k.SoldQty,
       k.SalesAmount, k.CostAmount, k.FirstReceivedAt, k.LastSoldAt
FROM dbo.t_store_stock k
INNER JOIN dbo.m_store s ON s.StoreCode = k.StoreCode
INNER JOIN dbo.m_product p ON p.ProductCode = k.ProductCode
WHERE (@Store IS NULL OR k.StoreCode = @Store)
  AND (@Product IS NULL OR k.ProductCode LIKE @Product OR p.ProductName LIKE @Product)
  AND (@HideZero = 0 OR k.Quantity <> 0)
ORDER BY s.DisplayOrder, k.StoreCode, k.ProductCode;`, {
      Store: storeCode || null,
      Product: productCode ? `%${String(productCode).trim()}%` : null,
      HideZero: hideZero ? 1 : 0,
    });

    return rows.map(shapeStock);
  }

  async listMoves(from, to, storeCode = null, moveType = null, max = 500) {
    const rows = await this.db.query(`
SELECT TOP (@Max) m.MoveId, m.MoveDate, m.MoveType,
       m.FromStoreCode, sf.StoreName AS FromStoreName,
       m.ToStoreCode,   st.StoreName AS ToStoreName,
       m.ProductCode, p.ProductName, m.Quantity, m.UnitCost, m.Amount,
       m.SalePrice, m.SaleAmount, m.SourceType, m.SourceId, m.Description,
       m.CreatedAt, u.UserName AS CreatedByName
FROM dbo.t_store_move m
LEFT JOIN dbo.m_store sf ON sf.StoreCode = m.FromStoreCode
LEFT JOIN dbo.m_store st ON st.StoreCode = m.ToStoreCode
LEFT JOIN dbo.m_product p ON p.ProductCode = m.ProductCode
LEFT JOIN dbo.m_user u ON u.UserId = m.CreatedByUserId
WHERE m.MoveDate BETWEEN @From AND @To
  AND (@Store IS NULL OR m.FromStoreCode = @Store OR m.ToStoreCode = @Store)
  AND (@Type IS NULL OR m.MoveType = @Type)
ORDER BY m.MoveDate DESC, m.MoveId DESC;`, {
      From: from, To: to, Store: storeCode || null, Type: moveType || null, Max: max,
    });

    return rows.map(shapeMove);
  }

  /*--- 出荷・移動・売上 ---*/

  /**
   * 本部 (倉庫) から店舗へ出荷する。
   * 本部の在庫を出庫し、その単価のまま店舗在庫へ入れる。
   * 出荷した数は消化率の分母 (ReceivedQty) に積む。
   */
  async shipToStore(actor, storeCode, productCode, quantity, moveDate,
    stockState = Codes.StockFinished, description = null) {
    if (!(quantity > 0)) throw new BusinessError('出荷数は 0 より大きい値にしてください。');

    const store = await this.getStore(storeCode);
    if (!store) throw new BusinessError('店舗が見つかりません。');
    if (!store.isActive) throw new BusinessError(`${store.storeName} は無効になっています。`);
    if (store.closeDate && moveDate > store.closeDate) {
      throw new BusinessError(`${store.storeName} は ${store.closeDate} に閉店しています。`);
    }

    return this.db.transaction(async (tx) => {
      // 本部から出す。足りなければここで止まる (店舗在庫は増えない)
      const unitCost = await issueInternal(tx, actor, productCode, stockState, quantity, moveDate,
        'STORE_SHIP', null, description ?? `${store.storeName} へ出荷`);

      const amount = round2(quantity * unitCost);

      await addStoreStock(tx, storeCode, productCode, quantity, amount, {
        received: quantity, sold: 0, sales: 0, cost: 0, receivedAt: moveDate, soldAt: null,
      });

      await insertMove(tx, actor, moveDate, Codes.SMoveShip, null, storeCode,
        productCode, quantity, unitCost, amount, null, null,
        description ?? `本部 → ${store.storeName}`);

      await auditTx(tx, actor, 'STORE_SHIPPED', `${storeCode}/${productCode}`,
        `${quantity} @ ${unitCost}`);

      return unitCost;
    });
  }

  /** 店舗から店舗へ移す。売れている店へ在庫を寄せるための操作。 */
  async transferBetweenStores(actor, fromStoreCode, toStoreCode, productCode,
    quantity, moveDate, description = null) {
    if (!(quantity > 0)) throw new BusinessError('移動数は 0 より大きい値にしてください。');
    if (String(fromStoreCode).toUpperCase() === String(toStoreCode).toUpperCase()) {
      throw new BusinessError('同じ店舗へは移動できません。');
    }

    const from = await this.getStore(fromStoreCode);
    const to = await this.getStore(toStoreCode);
    if (!from) throw new BusinessError('移動元の店舗が見つかりません。');
    if (!to) throw new BusinessError('移動先の店舗が見つかりません。');
    if (to.closeDate && moveDate > to.closeDate) {
      throw new BusinessError(`${to.storeName} は ${to.closeDate} に閉店しています。`);
    }

    await this.db.transaction(async (tx) => {
      const stock = await loadStoreStock(tx, fromStoreCode, productCode);
      if (stock.quantity < quantity) {
        throw new BusinessError(
          `${from.storeName} の在庫が足りません。在庫 ${stock.quantity} / 移動 ${quantity}`);
      }

      const amount = round2(quantity * stock.unitCost);

      /* 移動元は減らすだけ。投入数 (ReceivedQty) も一緒に減らさないと、
         移した店の消化率が「入れていないのに売れた」形で 100% を超える */
      await addStoreStock(tx, fromStoreCode, productCode, -quantity, -amount, {
        received: -quantity, sold: 0, sales: 0, cost: 0, receivedAt: null, soldAt: null,
      });

      await addStoreStock(tx, toStoreCode, productCode, quantity, amount, {
        received: quantity, sold: 0, sales: 0, cost: 0, receivedAt: moveDate, soldAt: null,
      });

      await insertMove(tx, actor, moveDate, Codes.SMoveTransfer, fromStoreCode, toStoreCode,
        productCode, quantity, stock.unitCost, amount, null, null,
        description ?? `${from.storeName} → ${to.storeName}`);

      await auditTx(tx, actor, 'STORE_TRANSFERRED',
        `${fromStoreCode}→${toStoreCode}/${productCode}`, String(quantity));
    });
  }

  /** 店舗から本部へ戻す (返品)。 */
  async returnToWarehouse(actor, storeCode, productCode, quantity, moveDate,
    stockState = Codes.StockFinished, description = null) {
    if (!(quantity > 0)) throw new BusinessError('返品数は 0 より大きい値にしてください。');

    const store = await this.getStore(storeCode);
    if (!store) throw new BusinessError('店舗が見つかりません。');

    await this.db.transaction(async (tx) => {
      const stock = await loadStoreStock(tx, storeCode, productCode);
      if (stock.quantity < quantity) {
        throw new BusinessError(
          `${store.storeName} の在庫が足りません。在庫 ${stock.quantity} / 返品 ${quantity}`);
      }

      const amount = round2(quantity * stock.unitCost);

      await addStoreStock(tx, storeCode, productCode, -quantity, -amount, {
        received: -quantity, sold: 0, sales: 0, cost: 0, receivedAt: null, soldAt: null,
      });

      await receiveInternal(tx, actor, productCode, stockState, quantity, stock.unitCost,
        moveDate, 'STORE_RETURN', null, description ?? `${store.storeName} から返品`);

      await insertMove(tx, actor, moveDate, Codes.SMoveReturn, storeCode, null,
        productCode, quantity, stock.unitCost, amount, null, null,
        description ?? `${store.storeName} → 本部`);

      await auditTx(tx, actor, 'STORE_RETURNED', `${storeCode}/${productCode}`, String(quantity));
    });
  }

  /**
   * 店頭で売れたぶんを登録する。
   * 売価は値引きすることがあるので、商品マスタの標準売価ではなく実際の値を受け取る。
   * 返すのは粗利。
   */
  async registerSale(actor, storeCode, productCode, quantity, salePrice, moveDate, description = null) {
    if (!(quantity > 0)) throw new BusinessError('販売数は 0 より大きい値にしてください。');
    if (salePrice < 0) throw new BusinessError('売価に負の値は入力できません。');

    const store = await this.getStore(storeCode);
    if (!store) throw new BusinessError('店舗が見つかりません。');

    return this.db.transaction(async (tx) => {
      const stock = await loadStoreStock(tx, storeCode, productCode);
      if (stock.quantity < quantity) {
        throw new BusinessError(
          `${store.storeName} の在庫が足りません。在庫 ${stock.quantity} / 販売 ${quantity}`);
      }

      const cost = round2(quantity * stock.unitCost);
      const sales = round2(quantity * salePrice);

      await addStoreStock(tx, storeCode, productCode, -quantity, -cost, {
        received: 0, sold: quantity, sales, cost, receivedAt: null, soldAt: moveDate,
      });

      await insertMove(tx, actor, moveDate, Codes.SMoveSale, storeCode, null,
        productCode, quantity, stock.unitCost, cost, salePrice, sales,
        description ?? `${store.storeName} 店頭売上`);

      await auditTx(tx, actor, 'STORE_SOLD', `${storeCode}/${productCode}`,
        `${quantity} × ${salePrice} = ${sales}`);

      return sales - cost;
    });
  }

  /** 棚卸で店舗の数量を合わせる。 */
  async adjustStoreStock(actor, storeCode, productCode, actualQuantity, moveDate, reason) {
    if (actualQuantity < 0) throw new BusinessError('実地数量に負の値は入力できません。');
    if (!String(reason ?? '').trim()) throw new BusinessError('棚卸調整の理由を入力してください。');

    return this.db.transaction(async (tx) => {
      const stock = await loadStoreStock(tx, storeCode, productCode);
      const diff = actualQuantity - stock.quantity;
      if (diff === 0) throw new BusinessError('帳簿数量と一致しているため、調整は不要です。');

      const amount = round2(diff * stock.unitCost);

      /* 棚卸の差は投入数には触らない。
         数え間違いや紛失を「店に入れた数」に混ぜると、消化率の意味が変わる */
      await addStoreStock(tx, storeCode, productCode, diff, amount, {
        received: 0, sold: 0, sales: 0, cost: 0, receivedAt: null, soldAt: null,
      });

      await insertMove(tx, actor, moveDate, Codes.SMoveAdjust, storeCode, null,
        productCode, diff, stock.unitCost, amount, null, null, String(reason).trim());

      await auditTx(tx, actor, 'STORE_ADJUSTED', `${storeCode}/${productCode}`,
        `${stock.quantity} → ${actualQuantity} (${String(reason).trim()})`);

      return diff;
    });
  }

  /*============================================================
   * 販売計画
   *==========================================================*/

  async listPlans(status = null) {
    const rows = await this.db.query(`${PLAN_SELECT}
WHERE (@Status IS NULL OR p.Status = @Status)
ORDER BY p.PlanFrom DESC, p.PlanId DESC;`, { Status: status || null });
    return rows.map(shapePlan);
  }

  async listPlanLines(planId) {
    const rows = await this.db.query(`
SELECT l.PlanLineId, l.PlanId, l.[LineNo], l.StoreCode, s.StoreName,
       l.ProductCode, p.ProductName, l.TargetMonth, l.PlanQty, l.PlanPrice, l.PlanAmount,
       l.ReleasedQty, l.Remarks
FROM dbo.t_sales_plan_line l
LEFT JOIN dbo.m_store s ON s.StoreCode = l.StoreCode
LEFT JOIN dbo.m_product p ON p.ProductCode = l.ProductCode
WHERE l.PlanId = @Id
ORDER BY l.[LineNo];`, { Id: planId });
    return rows.map(shapePlanLine);
  }

  async getPlan(planId) {
    const rows = await this.db.query(`${PLAN_SELECT} WHERE p.PlanId = @Id;`, { Id: planId });
    if (rows.length === 0) return null;

    const plan = shapePlan(rows[0]);
    plan.lines = await this.listPlanLines(planId);
    return plan;
  }

  async savePlan(actor, plan) {
    const title = String(plan.title ?? '').trim();
    if (!title) throw new BusinessError('計画の名称を入力してください。');
    if (plan.planTo < plan.planFrom) throw new BusinessError('計画期間の終了日は開始日以降にしてください。');

    if (plan.planId > 0) {
      const current = await this.getPlan(plan.planId);
      if (!current) throw new BusinessError('販売計画が見つかりません。');
      if (!current.isEditable) throw new BusinessError('確定した計画は変更できません。');
    }

    const lines = plan.lines ?? [];
    const monthFrom = `${String(plan.planFrom).slice(0, 7)}-01`;

    for (const l of lines) {
      const label = l.productName || l.productCode;
      if (!l.productCode) throw new BusinessError('商品を選んでいない行があります。');
      if (!(l.planQty > 0)) throw new BusinessError(`${label} : 計画数は 1 以上で入力してください。`);

      const due = monthEnd(l.targetMonth);
      if (!due) throw new BusinessError(`${label} : 対象月は yyyy-MM の形で入力してください。`);

      // 計画期間の外の月を入れると、生産計画へ展開したときに期間外の完成希望日になる
      if (due < monthFrom || due > plan.planTo) {
        throw new BusinessError(`${label} : 対象月 ${l.targetMonth} が計画期間の外です。`);
      }
    }

    return this.db.transaction(async (tx) => {
      let planId = plan.planId ?? 0;
      let planNo = plan.planNo ?? '';

      if (planId > 0) {
        await tx.execute(`
UPDATE dbo.t_sales_plan
SET Title = @Title, PlanFrom = @From, PlanTo = @To, Remarks = @Remarks, UpdatedAt = SYSDATETIME()
WHERE PlanId = @Id;`, {
          Id: planId, Title: title, From: plan.planFrom, To: plan.planTo,
          Remarks: plan.remarks || null,
        });

        await tx.execute('DELETE FROM dbo.t_sales_plan_line WHERE PlanId = @Id;', { Id: planId });
      } else {
        planNo = await nextNo(tx, 'SPL', plan.planFrom);
        planId = Number(await tx.scalar(`
INSERT INTO dbo.t_sales_plan (PlanNo, Title, PlanFrom, PlanTo, Status, Remarks, CreatedByUserId)
OUTPUT INSERTED.PlanId
VALUES (@No, @Title, @From, @To, @Status, @Remarks, @User);`, {
          No: planNo, Title: title, From: plan.planFrom, To: plan.planTo,
          Status: Codes.PlanDraft, Remarks: plan.remarks || null, User: actor.userId,
        }));
      }

      let no = 0;
      for (const l of lines) {
        no += 1;
        const amount = l.planAmount || Math.round(l.planQty * l.planPrice * 100) / 100;

        await tx.execute(`
INSERT INTO dbo.t_sales_plan_line
 (PlanId, [LineNo], StoreCode, ProductCode, TargetMonth, PlanQty, PlanPrice, PlanAmount, Remarks)
VALUES (@Id, @No, @Store, @Product, @Month, @Qty, @Price, @Amount, @Remarks);`, {
          Id: planId, No: no, Store: l.storeCode || null, Product: l.productCode,
          Month: l.targetMonth, Qty: l.planQty, Price: l.planPrice ?? 0,
          Amount: amount, Remarks: l.remarks || null,
        });
      }

      await auditTx(tx, actor, 'SALES_PLAN_SAVED', String(planId),
        `${planNo} ${title} 明細 ${lines.length} 件`, 'SALES_PLAN');

      return planId;
    });
  }

  async fixPlan(actor, planId) {
    const plan = await this.getPlan(planId);
    if (!plan) throw new BusinessError('販売計画が見つかりません。');
    if (plan.status !== Codes.PlanDraft) throw new BusinessError('作成中の計画だけ確定できます。');
    if (plan.lines.length === 0) throw new BusinessError('明細が 1 行もありません。');

    await this.db.execute(`
UPDATE dbo.t_sales_plan
SET Status = @Status, FixedAt = SYSDATETIME(), FixedByUserId = @User, UpdatedAt = SYSDATETIME()
WHERE PlanId = @Id;`, { Id: planId, Status: Codes.PlanFixed, User: actor.userId });

    await this.audit.log(actor, 'SALES_PLAN_FIXED', 'SALES_PLAN', String(planId), plan.planNo);
  }

  async deletePlan(actor, planId) {
    const plan = await this.getPlan(planId);
    if (!plan) throw new BusinessError('販売計画が見つかりません。');
    if (plan.status !== Codes.PlanDraft) throw new BusinessError('作成中の計画だけ削除できます。');
    if (plan.isReleased) throw new BusinessError('生産計画へ展開済みの計画は削除できません。');

    await this.db.execute('DELETE FROM dbo.t_sales_plan WHERE PlanId = @Id;', { Id: planId });
    await this.audit.log(actor, 'SALES_PLAN_DELETED', 'SALES_PLAN', String(planId), plan.planNo);
  }

  /*============================================================
   * 販売計画 → 生産計画
   *==========================================================*/

  /**
   * 正味所要量を計算する (保存はしない)。画面で内訳を見せるために使う。
   *
   *   正味 = 販売計画 − 本部在庫 − 店舗在庫 + 安全在庫
   *
   * マイナスになったものは作らない。
   * ロットの単位があるときは、その倍数へ切り上げる。
   */
  async calculateNet(planId) {
    const lines = await this.listPlanLines(planId);
    if (lines.length === 0) return [];

    const useSafety = await this.useSafetyStock();

    const stockRows = await this.db.query(`
SELECT p.ProductCode, p.ProductName, p.SafetyStock, p.LotSize,
       ISNULL(w.Qty, 0) AS WarehouseQty, ISNULL(s.Qty, 0) AS StoreQty
FROM dbo.m_product p
LEFT JOIN (SELECT ProductCode, SUM(Quantity) AS Qty FROM dbo.t_inventory GROUP BY ProductCode) w
       ON w.ProductCode = p.ProductCode
LEFT JOIN (SELECT ProductCode, SUM(Quantity) AS Qty FROM dbo.t_store_stock GROUP BY ProductCode) s
       ON s.ProductCode = p.ProductCode;`);

    const info = new Map();
    for (const r of stockRows) {
      info.set(text(r.ProductCode), {
        name: str(r.ProductName),
        safety: num(r.SafetyStock),
        lot: num(r.LotSize),
        warehouse: num(r.WarehouseQty),
        store: num(r.StoreQty),
      });
    }

    // 商品ごと・月ごとにまとめる。店舗別に計画していても、作るのは 1 か所
    const groups = new Map();
    for (const l of lines) {
      const key = `${l.productCode}\u0000${l.targetMonth}`;
      const g = groups.get(key) ?? {
        productCode: l.productCode, productName: l.productName, targetMonth: l.targetMonth, planQty: 0,
      };
      g.planQty += l.planQty;
      groups.set(key, g);
    }

    const ordered = [...groups.values()].sort((a, b) => (
      a.targetMonth.localeCompare(b.targetMonth) || a.productCode.localeCompare(b.productCode)));

    /* 在庫は 1 つしか無いのに、月が 2 つあると同じ在庫で 2 回引いてしまう。
       前の月で使ったぶんを覚えておいて、残りだけを次の月に回す */
    const remaining = new Map();

    /* 安全在庫は「常に持っておきたい量」なので、期間の最初の月に 1 度だけ足す */
    const safetyDone = new Set();

    return ordered.map((g) => {
      const i = info.get(g.productCode) ?? { name: g.productName, safety: 0, lot: 0, warehouse: 0, store: 0 };

      if (!remaining.has(g.productCode)) remaining.set(g.productCode, i.warehouse + i.store);
      const stock = remaining.get(g.productCode);

      let safety = 0;
      if (useSafety && !safetyDone.has(g.productCode)) {
        safety = i.safety;
        safetyDone.add(g.productCode);
      }

      const used = Math.min(stock, g.planQty);
      remaining.set(g.productCode, stock - used);

      const raw = g.planQty - used + safety;
      const net = raw <= 0 ? 0 : roundUpToLot(raw, i.lot);

      return {
        productCode: g.productCode,
        productName: i.name || g.productName,
        targetMonth: g.targetMonth,
        planQty: g.planQty,
        warehouseQty: i.warehouse,
        storeQty: i.store,
        safetyStock: safety,
        lotSize: i.lot,
        rawNetQty: raw,
        netQty: net,
        isCovered: net <= 0,
        reason: net <= 0
          ? '在庫でまかなえる'
          : `計画 ${g.planQty.toLocaleString('ja-JP')} − 在庫 ${(i.warehouse + i.store).toLocaleString('ja-JP')}`
            + ` + 安全在庫 ${safety.toLocaleString('ja-JP')}`,
      };
    });
  }

  /**
   * 確定した販売計画を生産計画へ展開する。
   * 作らなくてよい行 (在庫でまかなえる) は飛ばす。
   */
  async releaseToProduction(actor, planId, deptCode) {
    const plan = await this.getPlan(planId);
    if (!plan) throw new BusinessError('販売計画が見つかりません。');
    if (plan.status !== Codes.PlanFixed) {
      throw new BusinessError('確定した販売計画だけ生産計画へ展開できます。');
    }
    if (plan.isReleased) {
      throw new BusinessError(`この計画は既に生産計画 ${plan.productionPlanNo} へ展開済みです。`);
    }
    if (!deptCode) throw new BusinessError('生産計画を作る部門を選んでください。');

    const net = await this.calculateNet(planId);
    const targets = net.filter((n) => !n.isCovered);
    if (targets.length === 0) {
      throw new BusinessError('いまの在庫ですべてまかなえるため、作る必要がありません。');
    }

    // 展開した明細から販売計画の行を辿れるよう、商品と月の組で代表行を持っておく
    const lineByKey = new Map();
    for (const l of [...plan.lines].sort((a, b) => a.lineNo - b.lineNo)) {
      const key = `${l.productCode}\u0000${l.targetMonth}`;
      if (!lineByKey.has(key)) lineByKey.set(key, l.planLineId);
    }

    return this.db.transaction(async (tx) => {
      const planNo = await nextNo(tx, 'MPS', plan.planFrom);

      const productionPlanId = Number(await tx.scalar(`
INSERT INTO dbo.t_production_plan
 (PlanNo, Title, DeptCode, PlanFrom, PlanTo, Bucket, Status, Remarks, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.PlanId
VALUES (@No, @Title, @Dept, @From, @To, @Bucket, @Status, @Remarks, @User, @User);`, {
        No: planNo, Title: `${plan.title} (販売計画 ${plan.planNo} から)`,
        Dept: deptCode, From: plan.planFrom, To: plan.planTo,
        Bucket: Codes.BucketMonth, Status: Codes.PlanDraft,
        Remarks: `販売計画 ${plan.planNo} を展開 (在庫と安全在庫を差し引いた正味所要量)`,
        User: actor.userId,
      }));

      let no = 0;
      for (const t of targets) {
        no += 1;
        const salesPlanLineId = lineByKey.get(`${t.productCode}\u0000${t.targetMonth}`) ?? null;

        let due = monthEnd(t.targetMonth) ?? plan.planTo;
        if (due > plan.planTo) due = plan.planTo;

        await tx.execute(`
INSERT INTO dbo.t_production_plan_line
 (PlanId, [LineNo], ProductCode, DueDate, PlanQty, DemandType, ReleasedQty, SalesPlanLineId, Remarks)
VALUES (@Id, @No, @Product, @Due, @Qty, @Type, 0, @SalesLine, @Remarks);`, {
          Id: productionPlanId, No: no, Product: t.productCode, Due: due,
          Qty: t.netQty, Type: Codes.DemandSalesPlan,
          SalesLine: salesPlanLineId, Remarks: t.reason,
        });

        if (salesPlanLineId) {
          await tx.execute('UPDATE dbo.t_sales_plan_line SET ReleasedQty = @Qty WHERE PlanLineId = @Id;',
            { Id: salesPlanLineId, Qty: t.netQty });
        }
      }

      await tx.execute(`
UPDATE dbo.t_sales_plan
SET ProductionPlanId = @Pid, ReleasedAt = SYSDATETIME(), UpdatedAt = SYSDATETIME()
WHERE PlanId = @Id;`, { Id: planId, Pid: productionPlanId });

      await auditTx(tx, actor, 'SALES_PLAN_RELEASED', String(planId),
        `${plan.planNo} → 生産計画 ${planNo} (${targets.length} 行)`, 'SALES_PLAN');

      return {
        productionPlanId,
        productionPlanNo: planNo,
        lines: net,
        createdLineCount: targets.length,
        skippedLineCount: net.length - targets.length,
        totalQty: net.reduce((s, n) => s + n.netQty, 0),
      };
    });
  }

  /*============================================================
   * 製造原価 → 商品原価
   *==========================================================*/

  /**
   * 完成したロットがあるのに、商品の標準原価が古いままのものを探す。
   * 差が 0 のものは出さない (押す意味が無い)。
   */
  async listCostCandidates(method) {
    const rows = await this.db.query(`
SELECT p.ProductCode, p.ProductName, p.StandardCost,
       COUNT(l.LotId)      AS LotCount,
       SUM(l.CompletedQty) AS CompletedQty,
       SUM(l.TotalCost)    AS TotalCost
FROM dbo.m_product p
INNER JOIN dbo.t_lot l ON l.ProductCode = p.ProductCode
WHERE l.Status = @Finished AND l.CompletedQty > 0
GROUP BY p.ProductCode, p.ProductName, p.StandardCost
ORDER BY p.ProductCode;`, { Finished: Codes.LotFinished });

    const result = [];
    for (const r of rows) {
      const completedQty = num(r.CompletedQty);
      const totalCost = num(r.TotalCost);
      const standardCost = num(r.StandardCost);

      const latest = await this.db.query(`
SELECT TOP 1 LotId, LotNo, FinishDate, UnitCost
FROM dbo.t_lot
WHERE ProductCode = @Code AND Status = @Finished AND CompletedQty > 0
ORDER BY FinishDate DESC, LotId DESC;`, { Code: text(r.ProductCode), Finished: Codes.LotFinished });

      const latestUnitCost = latest.length > 0 ? num(latest[0].UnitCost) : 0;
      const averageUnitCost = completedQty === 0 ? 0 : round4(totalCost / completedQty);
      const newCost = method === Codes.CostMethodAverage ? averageUnitCost : latestUnitCost;

      if (newCost === standardCost) continue;

      result.push({
        productCode: text(r.ProductCode),
        productName: text(r.ProductName),
        standardCost,
        lotCount: int(r.LotCount),
        completedQty,
        latestLotId: latest.length > 0 ? int(latest[0].LotId) : null,
        latestLotNo: latest.length > 0 ? text(latest[0].LotNo) : null,
        latestFinishDate: latest.length > 0 ? dateOnly(latest[0].FinishDate) : null,
        latestUnitCost,
        averageUnitCost,
        newCost,
        diff: newCost - standardCost,
        diffRate: rate(newCost - standardCost, standardCost),
      });
    }

    return result;
  }

  /**
   * 製造ロットの原価を商品の標準原価へ引き継ぐ。
   * 上書き前の値を残すので、あとから「いつ、どのロットで変えたか」を追える。
   */
  async applyCost(actor, productCode, method, remarks = null) {
    if (![Codes.RoleAccounting, Codes.RoleAdmin].includes(actor.roleCode)) {
      throw new BusinessError('原価の引き継ぎは経理またはシステム管理者が行います。');
    }

    const candidates = await this.listCostCandidates(method);
    const c = candidates.find((x) => x.productCode.toUpperCase() === String(productCode).toUpperCase());
    if (!c) throw new BusinessError('引き継ぐ完成ロットがありません。');

    return this.db.transaction(async (tx) => {
      await tx.execute(
        'UPDATE dbo.m_product SET StandardCost = @Cost, UpdatedAt = SYSDATETIME() WHERE ProductCode = @Code;',
        { Code: productCode, Cost: c.newCost });

      const costId = Number(await tx.scalar(`
INSERT INTO dbo.t_product_cost
 (ProductCode, LotId, LotNo, CompletedQty, LotUnitCost, BeforeCost, AfterCost, Method, Remarks, AppliedByUserId)
OUTPUT INSERTED.CostId
VALUES (@Code, @LotId, @LotNo, @Qty, @LotCost, @Before, @After, @Method, @Remarks, @User);`, {
        Code: productCode, LotId: c.latestLotId, LotNo: c.latestLotNo,
        Qty: c.completedQty, LotCost: c.latestUnitCost,
        Before: c.standardCost, After: c.newCost, Method: method,
        Remarks: remarks || null, User: actor.userId,
      }));

      await auditTx(tx, actor, 'PRODUCT_COST_APPLIED', productCode,
        `${c.standardCost} → ${c.newCost} (${Codes.CostMethodName(method)})`, 'PRODUCT');

      return {
        costId,
        productCode,
        productName: c.productName,
        beforeCost: c.standardCost,
        afterCost: c.newCost,
        method,
        methodName: Codes.CostMethodName(method),
      };
    });
  }

  async listCostHistory(max = 200) {
    const rows = await this.db.query(`
SELECT TOP (@Max) c.CostId, c.ProductCode, p.ProductName, c.AppliedAt, c.LotId, c.LotNo,
       c.CompletedQty, c.LotUnitCost, c.BeforeCost, c.AfterCost, c.Method, c.Remarks,
       u.UserName AS AppliedByName
FROM dbo.t_product_cost c
LEFT JOIN dbo.m_product p ON p.ProductCode = c.ProductCode
LEFT JOIN dbo.m_user u ON u.UserId = c.AppliedByUserId
ORDER BY c.AppliedAt DESC, c.CostId DESC;`, { Max: max });

    return rows.map((r) => {
      const method = text(r.Method);
      const beforeCost = num(r.BeforeCost);
      const afterCost = num(r.AfterCost);
      return {
        costId: int(r.CostId),
        productCode: text(r.ProductCode),
        productName: str(r.ProductName),
        appliedAt: dateTime(r.AppliedAt),
        lotId: intOrNull(r.LotId),
        lotNo: str(r.LotNo),
        completedQty: num(r.CompletedQty),
        lotUnitCost: num(r.LotUnitCost),
        beforeCost,
        afterCost,
        diff: afterCost - beforeCost,
        diffRate: rate(afterCost - beforeCost, beforeCost),
        method,
        methodName: Codes.CostMethodName(method),
        remarks: str(r.Remarks),
        appliedByName: str(r.AppliedByName),
      };
    });
  }

  /*============================================================
   * 消化率・粗利
   *==========================================================*/

  /**
   * 期間の店舗売上から、店舗別と商品別のまとめを作る。
   *
   * 売上・原価・粗利は期間のぶん。
   * 投入数・販売数・消化率は期末までの累計で出す。
   *
   * ここを揃えて期間で切ると、先月入れて今月売れた商品が
   * 「投入 0 / 販売 229 / 消化率 4,580%」になる。
   * 店に入れた日と売れた日は同じ月とはかぎらないので、
   * 分母を期間で切った時点で消化率は意味を失う。
   * 累計で見れば 残り = 分母 − 分子 が実際の在庫と一致する。
   */
  async sellThrough(from, to, storeCode = null) {
    const warnPercent = await this.warnPercent();

    const sql = (keyExpr, labelExpr, subExpr) => `
SELECT ${keyExpr} AS GroupKey, ${labelExpr} AS GroupLabel, ${subExpr} AS SubLabel,
       /* 投入数・販売数は期末までの累計 (期間で切ると消化率が意味を失う) */
       SUM(CASE WHEN m.MoveType IN (@Ship, @Transfer) THEN m.Quantity ELSE 0 END) AS ReceivedQty,
       SUM(CASE WHEN m.MoveType = @Sale THEN m.Quantity ELSE 0 END) AS SoldQty,
       /* 売上・原価は期間のぶんだけ */
       SUM(CASE WHEN m.MoveType = @Sale AND m.MoveDate >= @From
                THEN ISNULL(m.SaleAmount, 0) ELSE 0 END) AS SalesAmount,
       SUM(CASE WHEN m.MoveType = @Sale AND m.MoveDate >= @From
                THEN m.Amount ELSE 0 END) AS CostAmount
FROM dbo.t_store_move m
LEFT JOIN dbo.m_store s ON s.StoreCode = COALESCE(m.ToStoreCode, m.FromStoreCode)
LEFT JOIN dbo.m_product p ON p.ProductCode = m.ProductCode
WHERE m.MoveDate <= @To
  AND (@Store IS NULL OR m.FromStoreCode = @Store OR m.ToStoreCode = @Store)
GROUP BY ${keyExpr}, ${labelExpr}, ${subExpr}
ORDER BY ${labelExpr};`;

    const params = {
      From: from, To: to, Store: storeCode || null,
      Ship: Codes.SMoveShip, Transfer: Codes.SMoveTransfer, Sale: Codes.SMoveSale,
    };

    const shapeRow = (r) => {
      const receivedQty = num(r.ReceivedQty);
      const soldQty = num(r.SoldQty);
      const salesAmount = num(r.SalesAmount);
      const costAmount = num(r.CostAmount);
      const sellThroughRate = rate(soldQty, receivedQty);

      return {
        key: str(r.GroupKey) ?? '',
        label: str(r.GroupLabel) ?? '',
        subLabel: str(r.SubLabel),
        receivedQty,
        soldQty,
        remainQty: receivedQty - soldQty,
        salesAmount,
        costAmount,
        stockAmount: 0,
        grossProfit: salesAmount - costAmount,
        grossMarginRate: rate(salesAmount - costAmount, salesAmount),
        sellThroughRate,
        isWarning: receivedQty > 0 && sellThroughRate < warnPercent,
      };
    };

    const byStore = (await this.db.query(
      sql('COALESCE(m.ToStoreCode, m.FromStoreCode)', 's.StoreName', 's.AreaName'), params)).map(shapeRow);
    const byProduct = (await this.db.query(
      sql('m.ProductCode', 'p.ProductName', 'p.CategoryName'), params)).map(shapeRow);

    /* 在庫金額は動きの合計では出ない (期間の外で入ったぶんがある)。いまの残高をそのまま足す */
    const storeStock = await this.db.query(`
SELECT StoreCode AS Code, SUM(Amount) AS Amount FROM dbo.t_store_stock
WHERE (@Store IS NULL OR StoreCode = @Store) GROUP BY StoreCode;`, { Store: storeCode || null });
    for (const r of storeStock) {
      const row = byStore.find((x) => x.key === text(r.Code));
      if (row) row.stockAmount = num(r.Amount);
    }

    const productStock = await this.db.query(`
SELECT ProductCode AS Code, SUM(Amount) AS Amount FROM dbo.t_store_stock
WHERE (@Store IS NULL OR StoreCode = @Store) GROUP BY ProductCode;`, { Store: storeCode || null });
    for (const r of productStock) {
      const row = byProduct.find((x) => x.key === text(r.Code));
      if (row) row.stockAmount = num(r.Amount);
    }

    const totalSales = byStore.reduce((s, r) => s + r.salesAmount, 0);
    const totalCost = byStore.reduce((s, r) => s + r.costAmount, 0);
    const totalReceived = byStore.reduce((s, r) => s + r.receivedQty, 0);
    const totalSold = byStore.reduce((s, r) => s + r.soldQty, 0);

    return {
      from, to, warnPercent, byStore, byProduct,
      totalSales,
      totalCost,
      totalProfit: totalSales - totalCost,
      totalMarginRate: rate(totalSales - totalCost, totalSales),
      totalStock: byStore.reduce((s, r) => s + r.stockAmount, 0),
      totalReceived,
      totalSold,
      totalSellThrough: rate(totalSold, totalReceived),
      slowProducts: byProduct.filter((r) => r.isWarning)
        .sort((a, b) => a.sellThroughRate - b.sellThroughRate),
    };
  }
}

/*============================================================
 * 店舗在庫の読み書き (トランザクション内)
 *==========================================================*/

async function loadStoreStock(tx, storeCode, productCode) {
  const r = await tx.first(`
SELECT Quantity, UnitCost, Amount FROM dbo.t_store_stock WITH (UPDLOCK, HOLDLOCK)
WHERE StoreCode = @Store AND ProductCode = @Product;`, { Store: storeCode, Product: productCode });

  return {
    storeCode,
    productCode,
    quantity: r ? num(r.Quantity) : 0,
    unitCost: r ? num(r.UnitCost) : 0,
    amount: r ? num(r.Amount) : 0,
  };
}

/**
 * 店舗在庫に差分を足す。単価は金額 ÷ 数量で持ち直す (移動平均)。
 * 数量が 0 になったときは、直前の単価を残す。次に入ってくるまでの目安になる。
 */
async function addStoreStock(tx, storeCode, productCode, qtyDelta, amountDelta, deltas) {
  const current = await loadStoreStock(tx, storeCode, productCode);

  const newQty = current.quantity + qtyDelta;
  const newAmount = newQty === 0 ? 0 : current.amount + amountDelta;
  const newUnitCost = newQty > 0 ? round4(newAmount / newQty) : current.unitCost;

  await tx.execute(`
MERGE dbo.t_store_stock WITH (HOLDLOCK) AS t
USING (SELECT @Store AS StoreCode, @Product AS ProductCode) AS s
    ON t.StoreCode = s.StoreCode AND t.ProductCode = s.ProductCode
WHEN MATCHED THEN UPDATE SET
    Quantity = @Qty, UnitCost = @Cost, Amount = @Amount,
    ReceivedQty = t.ReceivedQty + @Recv, SoldQty = t.SoldQty + @Sold,
    SalesAmount = t.SalesAmount + @Sales, CostAmount = t.CostAmount + @CostAmt,
    FirstReceivedAt = COALESCE(t.FirstReceivedAt, @RecvAt),
    LastSoldAt = COALESCE(@SoldAt, t.LastSoldAt),
    UpdatedAt = SYSDATETIME()
WHEN NOT MATCHED THEN INSERT
    (StoreCode, ProductCode, Quantity, UnitCost, Amount,
     ReceivedQty, SoldQty, SalesAmount, CostAmount, FirstReceivedAt, LastSoldAt)
    VALUES (@Store, @Product, @Qty, @Cost, @Amount,
            @Recv, @Sold, @Sales, @CostAmt, @RecvAt, @SoldAt);`, {
    Store: storeCode, Product: productCode,
    Qty: newQty, Cost: newUnitCost, Amount: newAmount,
    Recv: deltas.received, Sold: deltas.sold, Sales: deltas.sales, CostAmt: deltas.cost,
    RecvAt: deltas.receivedAt || null, SoldAt: deltas.soldAt || null,
  });
}

async function insertMove(tx, actor, moveDate, moveType, fromStore, toStore,
  productCode, quantity, unitCost, amount, salePrice, saleAmount, description) {
  await tx.execute(`
INSERT INTO dbo.t_store_move
 (MoveDate, MoveType, FromStoreCode, ToStoreCode, ProductCode, Quantity, UnitCost, Amount,
  SalePrice, SaleAmount, Description, CreatedByUserId)
VALUES (@Date, @Type, @From, @To, @Product, @Qty, @Cost, @Amount,
        @Price, @Sale, @Desc, @User);`, {
    Date: moveDate, Type: moveType, From: fromStore || null, To: toStore || null,
    Product: productCode, Qty: quantity, Cost: unitCost, Amount: amount,
    Price: salePrice ?? null, Sale: saleAmount ?? null,
    Desc: description || null, User: actor.userId,
  });
}

async function auditTx(tx, actor, eventType, targetId, detail, targetType = 'STORE_STOCK') {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, @TargetType, @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetType: targetType, TargetId: String(targetId),
    Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}
