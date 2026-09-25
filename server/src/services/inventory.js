/**
 * 在庫。C# 版の InventoryService に対応する。
 *
 * 商品 × 在庫状態 (材料 / 仕掛 / 半製品 / 製品) ごとに数量と金額を持ち、
 * 単価は移動平均で求める。入出庫はすべて履歴に残す。
 *
 * 製造・販売の各処理から同じトランザクションの中で呼べるよう、
 * 入出庫の中身は tx を受け取る関数として外に出してある。
 */

import { dateOnly, dateTime, int, intOrNull, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';

export class InventoryService {
  constructor(db, audit) {
    this.db = db;
    this.audit = audit;
  }

  /*--- 参照 ---*/

  async listStock(f = {}) {
    const rows = await this.db.query(`
SELECT i.ProductCode, p.ProductName, p.UnitName, i.StockState, i.Quantity, i.UnitCost,
       i.Amount, i.UpdatedAt
FROM dbo.t_inventory i
INNER JOIN dbo.m_product p ON p.ProductCode = i.ProductCode
WHERE (@State IS NULL OR i.StockState = @State)
  AND (@Product IS NULL OR i.ProductCode = @Product)
  AND (@Keyword IS NULL OR p.ProductName LIKE @Keyword OR i.ProductCode LIKE @Keyword)
ORDER BY i.StockState, i.ProductCode;`, {
      State: f.stockState || null, Product: f.productCode || null,
      Keyword: f.keyword ? `%${String(f.keyword).trim()}%` : null,
    });

    return rows.map((r) => {
      const stockState = text(r.StockState);
      return {
        productCode: text(r.ProductCode),
        productName: str(r.ProductName),
        unitName: str(r.UnitName),
        stockState,
        stockStateName: Codes.StockStateName(stockState),
        quantity: num(r.Quantity),
        unitCost: num(r.UnitCost),
        amount: num(r.Amount),
        updatedAt: dateTime(r.UpdatedAt),
      };
    });
  }

  async getStock(productCode, stockState) {
    return (await this.listStock({ productCode, stockState }))[0] ?? null;
  }

  async listMoves(f = {}) {
    const rows = await this.db.query(`
SELECT m.MoveId, m.MoveDate, m.ProductCode, p.ProductName, m.StockState, m.MoveType,
       m.Quantity, m.UnitCost, m.Amount, m.BalanceQty, m.SourceType, m.SourceId,
       m.Description, m.CreatedAt, m.CreatedByUserId, u.UserName AS CreatedByName
FROM dbo.t_inventory_move m
INNER JOIN dbo.m_product p ON p.ProductCode = m.ProductCode
INNER JOIN dbo.m_user u ON u.UserId = m.CreatedByUserId
WHERE (@From IS NULL OR m.MoveDate >= @From)
  AND (@To IS NULL OR m.MoveDate <= @To)
  AND (@Product IS NULL OR m.ProductCode = @Product)
  AND (@State IS NULL OR m.StockState = @State)
ORDER BY m.MoveDate DESC, m.MoveId DESC;`, {
      From: f.from || null, To: f.to || null,
      Product: f.productCode || null, State: f.stockState || null,
    });

    return rows.map((r) => {
      const stockState = text(r.StockState);
      const moveType = text(r.MoveType);
      return {
        moveId: int(r.MoveId),
        moveDate: dateOnly(r.MoveDate),
        productCode: text(r.ProductCode),
        productName: str(r.ProductName),
        stockState,
        stockStateName: Codes.StockStateName(stockState),
        moveType,
        moveTypeName: Codes.MoveTypeName(moveType),
        quantity: num(r.Quantity),
        unitCost: num(r.UnitCost),
        amount: num(r.Amount),
        balanceQty: num(r.BalanceQty),
        sourceType: str(r.SourceType),
        sourceId: intOrNull(r.SourceId),
        description: str(r.Description),
        createdAt: dateTime(r.CreatedAt),
        createdByUserId: int(r.CreatedByUserId),
        createdByName: str(r.CreatedByName),
      };
    });
  }

  /** 在庫の評価額の合計 (状態ごと)。 */
  async summary() {
    const rows = await this.db.query(`
SELECT StockState, SUM(Quantity) AS Quantity, SUM(Amount) AS Amount
FROM dbo.t_inventory
GROUP BY StockState
ORDER BY CASE StockState WHEN N'MATERIAL' THEN 1 WHEN N'WIP' THEN 2
                         WHEN N'SEMI' THEN 3 ELSE 4 END;`);

    return rows.map((r) => ({
      stockState: text(r.StockState),
      stockStateName: Codes.StockStateName(text(r.StockState)),
      quantity: num(r.Quantity),
      amount: num(r.Amount),
    }));
  }

  /*--- 入出庫 ---*/

  /** 入庫する (仕入・製造完成)。移動平均で単価を計算し直す。 */
  async receive(actor, productCode, stockState, quantity, unitCost, moveDate,
    sourceType = null, sourceId = null, description = null) {
    if (quantity <= 0) throw new BusinessError('入庫数量は 0 より大きい値にしてください。');

    await this.db.transaction((tx) => receiveInternal(
      tx, actor, productCode, stockState, quantity, unitCost, moveDate,
      sourceType, sourceId, description));
  }

  /** 出庫する (製造投入・売上)。在庫が足りなければ止める。 */
  async issue(actor, productCode, stockState, quantity, moveDate,
    sourceType = null, sourceId = null, description = null) {
    if (quantity <= 0) throw new BusinessError('出庫数量は 0 より大きい値にしてください。');

    return this.db.transaction((tx) => issueInternal(
      tx, actor, productCode, stockState, quantity, moveDate, sourceType, sourceId, description));
  }

  /** 棚卸で数量を合わせる。差分だけを入出庫として記録する。 */
  async adjust(actor, productCode, stockState, actualQuantity, moveDate, reason) {
    if (actualQuantity < 0) throw new BusinessError('実地数量に負の値は入力できません。');
    if (!String(reason ?? '').trim()) throw new BusinessError('棚卸調整の理由を入力してください。');

    await this.db.transaction(async (tx) => {
      const current = await loadStock(tx, productCode, stockState);
      const diff = actualQuantity - current.quantity;

      if (diff === 0) throw new BusinessError('帳簿数量と一致しているため、調整は不要です。');

      const amount = roundAway(diff * current.unitCost);

      await tx.execute(`
UPDATE dbo.t_inventory
SET Quantity = @Qty, Amount = @Amount, UpdatedAt = SYSDATETIME()
WHERE ProductCode = @Code AND StockState = @State;`, {
        Code: productCode, State: stockState, Qty: actualQuantity,
        Amount: roundAway(actualQuantity * current.unitCost),
      });

      await insertMove(tx, actor, moveDate, productCode, stockState, Codes.MoveAdjust,
        diff, current.unitCost, amount, actualQuantity, 'MANUAL', null, String(reason).trim());

      await auditTx(tx, actor, 'INVENTORY_ADJUSTED', productCode,
        `${Codes.StockStateName(stockState)} ${qty(current.quantity)} → ${qty(actualQuantity)} `
        + `(${String(reason).trim()})`);
    });
  }
}

/*============================================================
 * トランザクション内から呼ぶ処理
 *
 * 製造の完成入庫・材料出庫などが、同じトランザクションの中で在庫を動かせるようにする。
 *==========================================================*/

export async function receiveInternal(tx, actor, productCode, stockState, quantity, unitCost,
  moveDate, sourceType, sourceId, description) {
  const current = await loadStock(tx, productCode, stockState);

  const amount = roundAway(quantity * unitCost);
  const newQty = current.quantity + quantity;
  const newAmount = current.amount + amount;

  // 移動平均。数量が 0 になる場合は単価を持ち越す
  const newUnitCost = newQty > 0 ? round4(newAmount / newQty) : current.unitCost;

  await upsertStock(tx, productCode, stockState, newQty, newUnitCost, newAmount);

  await insertMove(tx, actor, moveDate, productCode, stockState, Codes.MoveIn,
    quantity, unitCost, amount, newQty, sourceType, sourceId, description);
}

export async function issueInternal(tx, actor, productCode, stockState, quantity,
  moveDate, sourceType, sourceId, description) {
  const current = await loadStock(tx, productCode, stockState);

  if (current.quantity < quantity) {
    throw new BusinessError(
      `在庫が足りません。${Codes.StockStateName(stockState)} ${productCode} : `
      + `在庫 ${qty(current.quantity)} / 出庫 ${qty(quantity)}`);
  }

  const amount = roundAway(quantity * current.unitCost);
  const newQty = current.quantity - quantity;
  let newAmount = current.amount - amount;
  if (newQty === 0) newAmount = 0;

  await upsertStock(tx, productCode, stockState, newQty, current.unitCost, newAmount);

  await insertMove(tx, actor, moveDate, productCode, stockState, Codes.MoveOut,
    -quantity, current.unitCost, -amount, newQty, sourceType, sourceId, description);

  return current.unitCost;
}

async function loadStock(tx, productCode, stockState) {
  const r = await tx.first(`
SELECT Quantity, UnitCost, Amount FROM dbo.t_inventory WITH (UPDLOCK)
WHERE ProductCode = @Code AND StockState = @State;`, { Code: productCode, State: stockState });

  return {
    productCode, stockState,
    quantity: r ? num(r.Quantity) : 0,
    unitCost: r ? num(r.UnitCost) : 0,
    amount: r ? num(r.Amount) : 0,
  };
}

async function upsertStock(tx, productCode, stockState, quantity, unitCost, amount) {
  await tx.execute(`
MERGE dbo.t_inventory WITH (HOLDLOCK) AS t
USING (SELECT @Code AS ProductCode, @State AS StockState) AS s
    ON t.ProductCode = s.ProductCode AND t.StockState = s.StockState
WHEN MATCHED THEN
    UPDATE SET Quantity = @Qty, UnitCost = @Unit, Amount = @Amount, UpdatedAt = SYSDATETIME()
WHEN NOT MATCHED THEN
    INSERT (ProductCode, StockState, Quantity, UnitCost, Amount)
    VALUES (@Code, @State, @Qty, @Unit, @Amount);`, {
    Code: productCode, State: stockState, Qty: quantity, Unit: unitCost, Amount: amount,
  });
}

async function insertMove(tx, actor, moveDate, productCode, stockState, moveType,
  quantity, unitCost, amount, balance, sourceType, sourceId, description) {
  await tx.execute(`
INSERT INTO dbo.t_inventory_move
 (MoveDate, ProductCode, StockState, MoveType, Quantity, UnitCost, Amount, BalanceQty,
  SourceType, SourceId, Description, CreatedByUserId)
VALUES (@Date, @Code, @State, @Type, @Qty, @Unit, @Amount, @Balance, @SrcType, @SrcId, @Desc, @User);`, {
    Date: moveDate, Code: productCode, State: stockState,
    Type: moveType, Qty: quantity, Unit: unitCost, Amount: amount,
    Balance: balance, SrcType: sourceType || null, SrcId: sourceId ?? null,
    Desc: description || null, User: actor.userId,
  });
}

async function auditTx(tx, actor, eventType, targetId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'INVENTORY', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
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

function qty(v) {
  return Number(v ?? 0).toLocaleString('ja-JP', { maximumFractionDigits: 2 });
}
