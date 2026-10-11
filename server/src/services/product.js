/**
 * 商品マスタ。C# 版の ProductService に対応する。
 *
 * 単品 (SINGLE) はそのまま仕入れて売る商品、セット品 (SET) は複数の商品を
 * 組み合わせたもの、加工品 (PROCESSED) は仕入れた商品に手を加えたもの。
 * セット品・加工品の原価は構成品の積み上げ + 加工費で求める。
 *
 * 金額は本システム共通の扱いに合わせてすべて税込。
 */

import { bool, buf, int, num, str, text, sameRowVer } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';

/** 構成の入れ子をたどる深さの上限。これを超えたら循環とみなす。 */
const MAX_DEPTH = 10;

const SELECT = `
SELECT ProductCode, ProductName, ProductKana, ProductType, CategoryName, Spec, UnitName,
       StandardPrice, StandardCost, ProcessingCost, TaxCode, PurchaseTaxCode,
       SalesAccountCode, PurchaseAccountCode, Remarks, DisplayOrder, IsActive, RowVer
FROM dbo.m_product`;

const COMPONENT_SELECT = `
SELECT c.ComponentId, c.ParentProductCode, c.[LineNo], c.ChildProductCode,
       p.ProductName AS ChildProductName, p.UnitName AS ChildUnitName, c.Quantity, c.Remarks
FROM dbo.m_product_component c
INNER JOIN dbo.m_product p ON p.ProductCode = c.ChildProductCode`;

function shape(r) {
  const productType = text(r.ProductType);
  const standardPrice = num(r.StandardPrice);
  const standardCost = num(r.StandardCost);
  const margin = standardPrice - standardCost;

  return {
    productCode: text(r.ProductCode),
    productName: text(r.ProductName),
    productKana: str(r.ProductKana),
    productType,
    typeName: Codes.ProductTypeName(productType),
    categoryName: str(r.CategoryName),
    spec: str(r.Spec),
    unitName: str(r.UnitName),
    standardPrice,
    standardCost,
    processingCost: num(r.ProcessingCost),
    taxCode: text(r.TaxCode),
    purchaseTaxCode: text(r.PurchaseTaxCode),
    salesAccountCode: text(r.SalesAccountCode),
    purchaseAccountCode: text(r.PurchaseAccountCode),
    remarks: str(r.Remarks),
    displayOrder: int(r.DisplayOrder),
    isActive: bool(r.IsActive),
    rowVer: buf(r.RowVer),
    isComposite: productType === Codes.ProductSet || productType === Codes.ProductProcessed,
    standardMargin: margin,
    standardMarginRate: standardPrice === 0 ? 0 : round1(margin * 100 / standardPrice),
    displayName: `${text(r.ProductCode)} ${text(r.ProductName)}`,
    suppliers: [],
    components: [],
  };
}

function shapeSupplier(r) {
  const leadTimeDays = int(r.LeadTimeDays);
  return {
    productSupplierId: int(r.ProductSupplierId),
    productCode: text(r.ProductCode),
    partnerCode: text(r.PartnerCode),
    partnerName: str(r.PartnerName),
    supplierItemNo: str(r.SupplierItemNo),
    purchasePrice: num(r.PurchasePrice),
    minOrderQty: num(r.MinOrderQty),
    leadTimeDays,
    leadTimeText: leadTimeDays === 0 ? '即日' : `${leadTimeDays}日`,
    priority: int(r.Priority),
    isPrimary: bool(r.IsPrimary),
    remarks: str(r.Remarks),
    isActive: bool(r.IsActive),
  };
}

function shapeComponent(r) {
  return {
    componentId: int(r.ComponentId),
    parentProductCode: text(r.ParentProductCode),
    lineNo: int(r.LineNo),
    childProductCode: text(r.ChildProductCode),
    childProductName: str(r.ChildProductName),
    childUnitName: str(r.ChildUnitName),
    quantity: num(r.Quantity),
    remarks: str(r.Remarks),
    unitCost: 0,
    amount: 0,
  };
}

export class ProductService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  /*--- 参照 ---*/

  async listProducts(activeOnly = true) {
    const rows = await this.db.query(`${SELECT}
WHERE (@ActiveOnly = 0 OR IsActive = 1)
ORDER BY DisplayOrder, ProductCode;`, { ActiveOnly: activeOnly ? 1 : 0 });
    return rows.map(shape);
  }

  /** コード・名称・カナ・型番の部分一致で探す (コード入力の候補用)。 */
  async searchProducts(keyword, activeOnly = true) {
    const rows = await this.db.query(`${SELECT}
WHERE (@ActiveOnly = 0 OR IsActive = 1)
  AND (@Key IS NULL OR ProductCode LIKE @Key OR ProductName LIKE @Key
       OR ProductKana LIKE @Key OR Spec LIKE @Key)
ORDER BY DisplayOrder, ProductCode;`, {
      ActiveOnly: activeOnly ? 1 : 0,
      Key: keyword ? `%${String(keyword).trim()}%` : null,
    });
    return rows.map(shape);
  }

  async get(productCode, withDetails = true) {
    const row = await this.db.first(`${SELECT} WHERE ProductCode = @C;`, { C: productCode });
    if (!row) return null;

    const p = shape(row);
    if (withDetails) {
      p.suppliers = await this.listSuppliers(productCode);
      p.components = await this.listComponents(productCode);

      const cost = await this.calculateCost(productCode);
      p.costBreakdown = cost;
      // 構成品の原価は積み上げた結果で置き換える (画面で内訳を見せるため)
      if (p.isComposite) p.components = cost.components;
    }
    return p;
  }

  async listSuppliers(productCode) {
    const rows = await this.db.query(`
SELECT s.ProductSupplierId, s.ProductCode, s.PartnerCode, p.PartnerName, s.SupplierItemNo,
       s.PurchasePrice, s.MinOrderQty, s.LeadTimeDays, s.Priority, s.IsPrimary, s.Remarks, s.IsActive
FROM dbo.m_product_supplier s
INNER JOIN dbo.m_partner p ON p.PartnerCode = s.PartnerCode
WHERE s.ProductCode = @C
ORDER BY s.IsPrimary DESC, s.Priority, s.PurchasePrice;`, { C: productCode });
    return rows.map(shapeSupplier);
  }

  async listComponents(parentCode) {
    const rows = await this.db.query(
      `${COMPONENT_SELECT} WHERE c.ParentProductCode = @C ORDER BY c.[LineNo];`, { C: parentCode });
    return rows.map(shapeComponent);
  }

  /** この商品を構成品として使っている親商品 (削除の可否判断に使う)。 */
  async listParents(childCode) {
    const rows = await this.db.query(
      'SELECT DISTINCT ParentProductCode FROM dbo.m_product_component WHERE ChildProductCode = @C;',
      { C: childCode });
    return rows.map((r) => text(r.ParentProductCode));
  }

  /*--- 原価計算 ---*/

  /**
   * 商品の原価を計算する。
   * 単品は登録された標準原価、セット品・加工品は構成品の積み上げ + 加工費。
   */
  async calculateCost(productCode) {
    const products = new Map((await this.listProducts(false)).map((p) => [p.productCode, p]));

    const rows = await this.db.query(
      `${COMPONENT_SELECT} ORDER BY c.ParentProductCode, c.[LineNo];`);

    const components = new Map();
    for (const r of rows) {
      const c = shapeComponent(r);
      if (!components.has(c.parentProductCode)) components.set(c.parentProductCode, []);
      components.get(c.parentProductCode).push(c);
    }

    return rollup(productCode, products, components, 0);
  }

  /**
   * セット品・加工品の標準原価を、構成品の積み上げ結果で更新する。
   * 構成を直したあとに呼ぶ。戻り値は更新した商品の数。
   */
  async refreshCompositeCosts(actor) {
    let updated = 0;

    for (const p of (await this.listProducts(false)).filter((x) => x.isComposite)) {
      const cost = (await this.calculateCost(p.productCode)).totalCost;
      if (cost === p.standardCost) continue;

      await this.db.execute(
        'UPDATE dbo.m_product SET StandardCost = @Cost, UpdatedAt = SYSDATETIME() WHERE ProductCode = @C;',
        { C: p.productCode, Cost: cost });
      updated++;
    }

    if (updated > 0) {
      await this.audit.log(actor, 'PRODUCT_COST_REFRESHED', 'PRODUCT', null, `${updated} 件の原価を再計算`);
    }
    return updated;
  }

  /*--- 入力チェック ---*/

  async validate(p, isNew) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    const isComposite = p.productType === Codes.ProductSet || p.productType === Codes.ProductProcessed;
    const typeName = Codes.ProductTypeName(p.productType);

    if (!String(p.productCode ?? '').trim()) {
      err('商品コード', '商品コードを入力してください。');
    } else if (isNew && await this.get(p.productCode, false)) {
      err('商品コード', `商品コード '${p.productCode}' は既に登録されています。`);
    }

    if (!String(p.productName ?? '').trim()) err('商品名', '商品名を入力してください。');

    if (p.standardPrice < 0 || p.standardCost < 0 || p.processingCost < 0) {
      err('金額', '金額に負の値は入力できません。');
    }

    if (!isComposite && p.processingCost > 0) {
      warn('加工費', '単品に加工費を入れても原価には反映されません。');
    }
    if (isComposite && p.components.length === 0) {
      warn('構成', `${typeName}ですが構成品が登録されていません。原価は標準原価の入力値をそのまま使います。`);
    }

    for (const c of p.components) {
      if (String(c.childProductCode ?? '').toUpperCase() === String(p.productCode ?? '').toUpperCase()) {
        err('構成', '自分自身を構成品にはできません。');
      }
      if (Number(c.quantity) <= 0) err('構成', '構成品の数量は 0 より大きい値にしてください。');
    }

    for (const d of duplicates(p.components.map((c) => c.childProductCode))) {
      warn('構成', `構成品 '${d}' が重複しています。数量にまとめられます。`);
    }

    const primaries = p.suppliers.filter((s) => s.isPrimary).length;
    if (primaries > 1) err('仕入先', '既定の仕入先は 1 件だけ指定してください。');
    if (p.suppliers.length > 0 && primaries === 0) {
      warn('仕入先', '既定の仕入先が指定されていません。優先順位の高いものを使います。');
    }

    for (const s of p.suppliers) {
      if (!String(s.partnerCode ?? '').trim()) err('仕入先', '仕入先を選択してください。');
      if (Number(s.purchasePrice) < 0) err('仕入先', '仕入単価に負の値は入力できません。');
      if (Number(s.minOrderQty) <= 0) err('仕入先', '最低発注数量は 0 より大きい値にしてください。');
    }

    for (const d of duplicates(p.suppliers.map((s) => s.partnerCode))) {
      err('仕入先', `仕入先 '${d}' が重複しています。`);
    }

    if (p.standardPrice > 0 && p.standardCost > p.standardPrice) {
      warn('粗利', '標準原価が標準売価を上回っています (逆ざや)。');
    }

    return issues;
  }

  /*--- 登録・更新・削除 ---*/

  async save(actor, p, isNew) {
    requirePermission(actor);

    const errors = (await this.validate(p, isNew)).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    const ps = {
      Code: p.productCode, Name: p.productName, Kana: p.productKana || null,
      Type: p.productType, Cat: p.categoryName || null, Spec: p.spec || null,
      Unit: p.unitName || null, Price: p.standardPrice, Cost: p.standardCost,
      Proc: p.processingCost, Tax: p.taxCode, PTax: p.purchaseTaxCode,
      SAcc: p.salesAccountCode, PAcc: p.purchaseAccountCode,
      Remarks: p.remarks || null, Order: p.displayOrder, Active: !!p.isActive,
    };

    await this.db.transaction(async (tx) => {
      if (isNew) {
        await tx.execute(`
INSERT INTO dbo.m_product
 (ProductCode, ProductName, ProductKana, ProductType, CategoryName, Spec, UnitName,
  StandardPrice, StandardCost, ProcessingCost, TaxCode, PurchaseTaxCode,
  SalesAccountCode, PurchaseAccountCode, Remarks, DisplayOrder, IsActive)
VALUES (@Code, @Name, @Kana, @Type, @Cat, @Spec, @Unit, @Price, @Cost, @Proc,
        @Tax, @PTax, @SAcc, @PAcc, @Remarks, @Order, @Active);`, ps);
      } else {
        const cur = await tx.first(
          'SELECT RowVer FROM dbo.m_product WITH (UPDLOCK) WHERE ProductCode = @C;',
          { C: p.productCode });
        if (!cur) throw new BusinessError('対象の商品が見つかりません。');

        if (p.rowVer && !sameRowVer(cur.RowVer, p.rowVer)) {
          throw new BusinessError('他の利用者がこの商品を更新しました。画面を再表示してからやり直してください。');
        }

        await tx.execute(`
UPDATE dbo.m_product
SET ProductName = @Name, ProductKana = @Kana, ProductType = @Type, CategoryName = @Cat,
    Spec = @Spec, UnitName = @Unit, StandardPrice = @Price, StandardCost = @Cost,
    ProcessingCost = @Proc, TaxCode = @Tax, PurchaseTaxCode = @PTax,
    SalesAccountCode = @SAcc, PurchaseAccountCode = @PAcc, Remarks = @Remarks,
    DisplayOrder = @Order, IsActive = @Active, UpdatedAt = SYSDATETIME()
WHERE ProductCode = @Code;`, ps);

        await tx.execute('DELETE FROM dbo.m_product_supplier WHERE ProductCode = @C;', { C: p.productCode });
        await tx.execute('DELETE FROM dbo.m_product_component WHERE ParentProductCode = @C;', { C: p.productCode });
      }

      for (const s of p.suppliers) {
        await tx.execute(`
INSERT INTO dbo.m_product_supplier
 (ProductCode, PartnerCode, SupplierItemNo, PurchasePrice, MinOrderQty, LeadTimeDays,
  Priority, IsPrimary, Remarks, IsActive)
VALUES (@Code, @Partner, @ItemNo, @Price, @MinQty, @Lead, @Prio, @Primary, @Remarks, @Active);`, {
          Code: p.productCode, Partner: s.partnerCode, ItemNo: s.supplierItemNo || null,
          Price: s.purchasePrice, MinQty: s.minOrderQty, Lead: s.leadTimeDays,
          Prio: s.priority, Primary: !!s.isPrimary, Remarks: s.remarks || null,
          Active: s.isActive !== false,
        });
      }

      let no = 1;
      for (const c of p.components) {
        await tx.execute(`
INSERT INTO dbo.m_product_component (ParentProductCode, [LineNo], ChildProductCode, Quantity, Remarks)
VALUES (@Parent, @No, @Child, @Qty, @Remarks);`, {
          Parent: p.productCode, No: no++, Child: c.childProductCode,
          Qty: c.quantity, Remarks: c.remarks || null,
        });
      }

      await auditTx(tx, actor, isNew ? 'PRODUCT_CREATED' : 'PRODUCT_UPDATED',
        p.productCode, `${p.productName} (${Codes.ProductTypeName(p.productType)})`);
    });

    return this.get(p.productCode);
  }

  /** 商品を削除する。取引で使われている商品は削除せず、無効にするよう促す。 */
  async delete(actor, productCode) {
    requirePermission(actor);

    await this.db.transaction(async (tx) => {
      const used = int(await tx.scalar(`
SELECT (SELECT COUNT(*) FROM dbo.t_sales_quotation_line WHERE ProductCode = @C)
     + (SELECT COUNT(*) FROM dbo.t_purchase_order_line WHERE ProductCode = @C)
     + (SELECT COUNT(*) FROM dbo.t_invoice_line WHERE ProductCode = @C) AS n;`, { C: productCode }));

      if (used > 0) {
        throw new BusinessError(
          `この商品は取引 ${used} 件で使われているため削除できません。使わない場合は「無効」にしてください。`);
      }

      const parents = await tx.query(
        'SELECT DISTINCT ParentProductCode FROM dbo.m_product_component WHERE ChildProductCode = @C;',
        { C: productCode });

      if (parents.length > 0) {
        throw new BusinessError(
          `この商品は ${parents.map((r) => text(r.ParentProductCode)).join(', ')} の構成品として使われています。`
          + '先に構成から外してください。');
      }

      try {
        await tx.execute('DELETE FROM dbo.m_product WHERE ProductCode = @C;', { C: productCode });
      } catch (e) {
        // C# 版・Java 版と同じく不具合を修正: 製造ロット・在庫・店舗在庫・生産計画などで使われている商品は
        // 外部キーで消せず、SQL のエラー (547) がそのまま出ていた。業務のメッセージにして、無効にするよう促す。
        if (!(e?.odbcErrors ?? []).some((x) => x.code === 547)) throw e;
        throw new BusinessError(
          'この商品は製造ロット・在庫・計画などの記録で使われているため削除できません。使わない場合は「無効」にしてください。');
      }
      await auditTx(tx, actor, 'PRODUCT_DELETED', productCode, null);
    });
  }

  /** 新規登録用に、システム設定の既定値を入れた商品を作る。 */
  async createNew() {
    return {
      productCode: '', productName: '', productKana: '',
      productType: Codes.ProductSingle,
      typeName: Codes.ProductTypeName(Codes.ProductSingle),
      categoryName: '', spec: '', unitName: '個',
      standardPrice: 0, standardCost: 0, processingCost: 0,
      taxCode: await this.master.getConfig(Codes.CfgProductSalesTax, 'T10S'),
      purchaseTaxCode: await this.master.getConfig(Codes.CfgProductPurchaseTax, 'T10'),
      salesAccountCode: await this.master.getConfig(Codes.CfgAccSales, '4120'),
      purchaseAccountCode: await this.master.getConfig(Codes.CfgAccCogs, '5120'),
      remarks: '', displayOrder: 100, isActive: true, rowVer: null,
      isComposite: false, standardMargin: 0, standardMarginRate: 0,
      suppliers: [], components: [],
    };
  }
}

/*--- 補助 ---*/

/** 構成を再帰でたどって原価を積み上げる。 */
function rollup(code, products, components, depth) {
  const product = products.get(code);
  if (!product) throw new BusinessError(`商品 '${code}' が見つかりません。`);

  if (depth > MAX_DEPTH) {
    throw new BusinessError(`商品 '${code}' の構成が循環しています。構成品を見直してください。`);
  }

  const result = {
    productCode: product.productCode,
    productName: product.productName,
    productType: product.productType,
    typeName: product.typeName,
    componentCost: 0,
    processingCost: product.processingCost,
    ownCost: product.standardCost,
    components: [],
  };

  const finish = () => {
    result.totalCost = product.isComposite
      ? result.componentCost + result.processingCost
      : result.ownCost;
    return result;
  };

  if (!product.isComposite) return finish();

  const children = components.get(code) ?? [];
  if (children.length === 0) {
    // 構成品が未登録のセット品は、登録済みの標準原価をそのまま使う
    result.componentCost = product.standardCost;
    return finish();
  }

  for (const c of children) {
    const child = rollup(c.childProductCode, products, components, depth + 1);
    const line = { ...c, unitCost: child.totalCost, amount: c.quantity * child.totalCost };
    result.components.push(line);
    result.componentCost += line.amount;
  }

  return finish();
}

/** 商品マスタを更新できるのは、部門長・経理・システム管理者。 */
function requirePermission(actor) {
  if (!actor.isAccountingStaff && actor.roleCode !== Codes.RoleManager) {
    throw new BusinessError('商品マスタを更新できるのは、部門長・経理・システム管理者だけです。');
  }
}

function duplicates(values) {
  const seen = new Map();
  for (const v of values) {
    const key = String(v ?? '').toUpperCase();
    if (!key) continue;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return [...seen.entries()].filter(([, n]) => n > 1).map(([k]) => k);
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

async function auditTx(tx, actor, eventType, productCode, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'PRODUCT', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: productCode, Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}
