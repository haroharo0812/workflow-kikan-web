/**
 * 税務申告。C# 版の TaxReturnService に対応する。
 *
 *   消費税額試算表 : 税区分ごとの課税標準・消費税額の集計 (帳簿値と理論値の差も出す)
 *   消費税申告書   : 原則課税 / 簡易課税
 *   法人税申告書   : 別表四 (当期利益 → 所得金額) と税額計算
 *
 * 計算はいつでもやり直せる。提出した内容は「確定」として保存し、後から参照できる。
 */

import { bool, dateOnly, dateTime, int, intOrNull, num, numOrNull, str, text } from '../db/values.js';
import * as TaxCodes from '../lib/tax-codes.js';
import { BusinessError } from '../lib/errors.js';

/** 指定の単位で切り捨てる (千円未満切捨など)。負数は 0 に丸める。 */
export function floorTo(value, unit) {
  if (value <= 0) return 0;
  return Math.floor(value / unit) * unit;
}

/** C# の MidpointRounding.AwayFromZero に合わせる。 */
function roundAway(v) {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

function round2(v) {
  return roundAway(v * 100) / 100;
}

function line(boxNo, itemName, amount, isTotal = false, category = null, remarks = null) {
  return { boxNo, itemName, amount, subAmount: null, category, isTotal, remarks };
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}

export class TaxReturnService {
  constructor(db, audit, master, report) {
    this.db = db;
    this.audit = audit;
    this.master = master;
    this.report = report;
  }

  /*============================================================
   * 消費税額試算表
   *==========================================================*/

  /**
   * 税区分ごとに課税標準額と消費税額を集計する。
   *
   * 課税標準額は、その税区分が付いた仕訳明細の金額 (税抜) を集計したもの。
   * 消費税額は明細に記録された税額の合計で、税抜額から計算し直した理論値との差も出す
   * (伝票単位の端数処理や手修正があると差が出るため)。
   */
  async getTrialBalance(fiscalYear, fromPeriod = 1, toPeriod = 13) {
    const rows = await this.db.query(`
SELECT t.TaxCode, t.TaxName, t.TaxType, t.TaxRate, t.NationalRate,
       ISNULL(SUM(CASE WHEN t.TaxType = 2 OR t.TaxType = 3 OR t.TaxType = 4
                       THEN CASE WHEN l.DrCr = N'C' THEN l.Amount ELSE -l.Amount END
                       ELSE CASE WHEN l.DrCr = N'D' THEN l.Amount ELSE -l.Amount END END), 0) AS NetAmount,
       ISNULL(SUM(CASE WHEN t.TaxType = 2 OR t.TaxType = 3 OR t.TaxType = 4
                       THEN CASE WHEN l.DrCr = N'C' THEN l.TaxAmount ELSE -l.TaxAmount END
                       ELSE CASE WHEN l.DrCr = N'D' THEN l.TaxAmount ELSE -l.TaxAmount END END), 0) AS TaxAmount,
       COUNT(l.JournalLineId) AS LineCount
FROM dbo.m_tax_class t
LEFT JOIN dbo.t_journal_line l ON l.TaxCode = t.TaxCode
LEFT JOIN dbo.t_journal j ON j.JournalId = l.JournalId
     AND j.FiscalYear = @Year AND j.PeriodNo BETWEEN @From AND @To AND j.Status = N'POSTED'
WHERE l.JournalLineId IS NULL OR j.JournalId IS NOT NULL
GROUP BY t.TaxCode, t.TaxName, t.TaxType, t.TaxRate, t.NationalRate, t.DisplayOrder
ORDER BY t.DisplayOrder, t.TaxCode;`,
      { Year: int(fiscalYear), From: int(fromPeriod), To: int(toPeriod) });

    const list = rows.map((r) => {
      const taxType = int(r.TaxType);
      const taxRate = num(r.TaxRate);
      const nationalRate = num(r.NationalRate);
      const netAmount = num(r.NetAmount);
      const taxAmount = num(r.TaxAmount);
      const theoreticalTax = Math.floor(netAmount * taxRate);

      return {
        taxCode: text(r.TaxCode),
        taxName: text(r.TaxName),
        taxType,
        taxTypeName: TaxCodes.TaxTypeName(taxType),
        taxRate,
        nationalRate,
        netAmount,
        taxAmount,
        grossAmount: netAmount + taxAmount,
        theoreticalTax,
        difference: taxAmount - theoreticalTax,
        nationalTax: Math.floor(netAmount * nationalRate),
        lineCount: int(r.LineCount),
      };
    });

    const year = await this.master.getFiscalYear(fiscalYear);

    return {
      fiscalYear: int(fiscalYear),
      from: year?.startDate ?? `${fiscalYear}-04-01`,
      to: year?.endDate ?? `${fiscalYear + 1}-03-31`,
      rows: list,
      ...summarize(list),
    };
  }

  /*============================================================
   * 消費税申告書
   *==========================================================*/

  /**
   * 消費税の申告内容を計算する。
   *
   * 原則課税 : 課税標準額に対する消費税額 − 控除対象仕入税額
   * 簡易課税 : 課税標準額に対する消費税額 × (1 − みなし仕入率)
   *
   * 課税売上割合が 95% 未満の場合、原則課税では仕入税額を按分する (一括比例配分方式)。
   */
  async calculateConsumptionTax(fiscalYear, method = null, simpleCategory = null) {
    const tb = await this.getTrialBalance(fiscalYear, 1, 13);
    const config = await this.master.loadConfig();

    const get = (key, fallback) => {
      const v = String(config[key] ?? '').trim();
      return v || fallback;
    };

    const m = method || get('CTAX_METHOD', TaxCodes.MethodGeneral);
    const category = simpleCategory ?? (Number(get('CTAX_SIMPLE_CATEGORY', '5')) || 5);

    /*--- 課税売上と課税売上割合 ---*/
    const taxableSalesNet = tb.taxableSalesNet;   // 課税売上 (税抜)
    const exportSales = tb.exportSales;           // 免税売上
    const exemptSales = tb.exemptSales;           // 非課税売上

    const numerator = taxableSalesNet + exportSales;
    const denominator = numerator + exemptSales;
    const taxableSalesRatio = denominator === 0 ? 100 : round2(numerator / denominator * 100);

    /*--- 課税標準額 (千円未満切捨) ---*/
    const taxableBase = floorTo(taxableSalesNet, 1000);

    /*--- 課税標準額に対する消費税額 (国税) : 税率ごとに計算する ---*/
    const salesNationalTax = tb.sales
      .reduce((s, r) => s + Math.floor(floorTo(r.netAmount, 1000) * r.nationalRate), 0);

    /*--- 控除対象仕入税額 ---*/
    let deductible;

    if (m === TaxCodes.MethodSimple) {
      deductible = Math.floor(salesNationalTax * TaxCodes.DeemedPurchaseRate(category));
    } else {
      // 帳簿上の仮払消費税のうち、控除対象になっている税額を国税相当に換算する
      const purchaseNationalTax = tb.purchases
        .reduce((s, r) => s + (r.taxRate === 0 ? 0 : Math.floor(r.taxAmount * (r.nationalRate / r.taxRate))), 0);

      deductible = taxableSalesRatio >= 95
        ? purchaseNationalTax
        : Math.floor(purchaseNationalTax * (taxableSalesRatio / 100));
    }

    /*--- 差引税額 (国税、百円未満切捨) ---*/
    const nationalTaxDue = floorTo(salesNationalTax - deductible, 100);

    /*--- 地方消費税 (譲渡割額) : 国税 × 22 / 78 ---*/
    const localTaxDue = floorTo(nationalTaxDue * 22 / 78, 100);

    /*--- 申告書の内訳 ---*/
    const lines = [];
    lines.push(line('①', '課税標準額 (千円未満切捨)', taxableBase, true));
    lines.push(line('②', '消費税額 (国税)', salesNationalTax, true));

    for (const r of tb.sales.filter((x) => x.netAmount !== 0)) {
      lines.push(line(null, `　${r.taxName} 課税標準 ${yen(floorTo(r.netAmount, 1000))} 円`,
        Math.floor(floorTo(r.netAmount, 1000) * r.nationalRate), false, 'SALES'));
    }

    if (m === TaxCodes.MethodSimple) {
      const rate = TaxCodes.DeemedPurchaseRate(category);
      lines.push(line('③', `控除対象仕入税額 (みなし仕入率 ${rate * 100}%)`,
        deductible, true, null, TaxCodes.SimpleCategoryName(category)));
    } else {
      lines.push(line('③', '控除対象仕入税額', deductible, true, null,
        taxableSalesRatio >= 95
          ? '課税売上割合 95% 以上のため全額控除'
          : `課税売上割合 ${taxableSalesRatio}% で按分 (一括比例配分方式)`));

      for (const r of tb.purchases.filter((x) => x.taxAmount !== 0)) {
        const natTax = r.taxRate === 0 ? 0 : Math.floor(r.taxAmount * (r.nationalRate / r.taxRate));
        lines.push(line(null, `　${r.taxName} 消費税額 ${yen(r.taxAmount)} 円 のうち国税分`,
          natTax, false, 'PURCHASE'));
      }
    }

    lines.push(line('④', '差引税額 (国税、百円未満切捨)', nationalTaxDue, true));
    lines.push(line('⑤', '地方消費税 (譲渡割額 = ④ × 22/78)', localTaxDue, true));
    lines.push(line('⑥', '消費税及び地方消費税の合計納付税額', nationalTaxDue + localTaxDue, true));

    lines.push(line(null, '課税売上高 (税抜)', taxableSalesNet, false, 'REF'));
    lines.push(line(null, '免税売上高', exportSales, false, 'REF'));
    lines.push(line(null, '非課税売上高', exemptSales, false, 'REF'));
    lines.push(line(null, '課税売上割合 (%)', taxableSalesRatio, false, 'REF'));

    return {
      fiscalYear: int(fiscalYear),
      periodFrom: tb.from,
      periodTo: tb.to,
      method: m,
      methodName: TaxCodes.MethodName(m),
      simpleCategory: category,
      simpleCategoryName: TaxCodes.SimpleCategoryName(category),
      taxableBase,
      nationalTaxOnSales: salesNationalTax,
      deductiblePurchaseTax: deductible,
      nationalTaxDue,
      localTaxDue,
      totalTaxDue: nationalTaxDue + localTaxDue,
      taxableSalesRatio,
      trialBalance: tb,
      lines,
    };
  }

  /*============================================================
   * 法人税申告書
   *==========================================================*/

  async listAdjustItems(activeOnly = true) {
    const rows = await this.db.query(`
SELECT i.AdjustItemCode, i.ItemName, i.AdjustType, i.Disposition, i.Description,
       i.SourceAccount, a.AccountName AS SourceAccountName, i.IsBuiltIn, i.DisplayOrder, i.IsActive
FROM dbo.m_tax_adjust_item i
LEFT JOIN dbo.m_account a ON a.AccountCode = i.SourceAccount
WHERE (@ActiveOnly = 0 OR i.IsActive = 1)
ORDER BY i.DisplayOrder, i.AdjustItemCode;`, { ActiveOnly: activeOnly ? 1 : 0 });

    return rows.map((r) => {
      const adjustType = text(r.AdjustType);
      const disposition = text(r.Disposition);
      return {
        adjustItemCode: text(r.AdjustItemCode),
        itemName: text(r.ItemName),
        adjustType,
        adjustTypeName: TaxCodes.AdjustKindName(adjustType),
        disposition,
        dispositionName: TaxCodes.DispositionName(disposition),
        description: str(r.Description),
        sourceAccount: str(r.SourceAccount),
        sourceAccountName: str(r.SourceAccountName),
        isBuiltIn: bool(r.IsBuiltIn),
        displayOrder: int(r.DisplayOrder),
        isActive: bool(r.IsActive),
      };
    });
  }

  /** 年度ごとに入力した加算・減算額。 */
  async getAdjustments(fiscalYear) {
    const rows = await this.db.query(
      'SELECT AdjustItemCode, Amount FROM dbo.t_tax_adjustment WHERE FiscalYear = @Y;',
      { Y: int(fiscalYear) });

    const map = {};
    for (const r of rows) map[text(r.AdjustItemCode)] = num(r.Amount);
    return map;
  }

  async saveAdjustments(actor, fiscalYear, values) {
    requireAccounting(actor);

    const list = (values ?? []).map((v) => ({
      code: String(v.adjustItemCode ?? v.code ?? ''),
      amount: roundAway(Number(v.amount) || 0),
    })).filter((v) => v.code);

    await this.db.transaction(async (tx) => {
      for (const v of list) {
        if (v.amount === 0) {
          await tx.execute(
            'DELETE FROM dbo.t_tax_adjustment WHERE FiscalYear = @Y AND AdjustItemCode = @C;',
            { Y: int(fiscalYear), C: v.code });
          continue;
        }

        await tx.execute(`
UPDATE dbo.t_tax_adjustment
SET Amount = @A, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @U
WHERE FiscalYear = @Y AND AdjustItemCode = @C;
IF @@ROWCOUNT = 0
    INSERT INTO dbo.t_tax_adjustment (FiscalYear, AdjustItemCode, Amount, UpdatedByUserId)
    VALUES (@Y, @C, @A, @U);`,
          { Y: int(fiscalYear), C: v.code, A: v.amount, U: actor.userId });
      }

      await auditTx(tx, actor, 'TAX_ADJUSTMENT_SAVED', fiscalYear,
        `別表四の加算・減算 ${list.filter((v) => v.amount !== 0).length} 件`);
    });

    return this.calculateCorporateTax(fiscalYear);
  }

  /**
   * 法人税の申告内容を計算する。
   *
   * 別表四で当期利益から所得金額を導き、所得に税率を適用して法人税額を求める。
   * 中小法人の場合、年800万円以下の部分に軽減税率を使う。
   */
  async calculateCorporateTax(fiscalYear) {
    const config = await this.master.loadConfig();
    const year = await this.master.getFiscalYear(fiscalYear);

    const get = (key, fallback) => {
      const v = String(config[key] ?? '').trim();
      return v || fallback;
    };
    const dec = (key, fallback) => {
      const v = Number(get(key, ''));
      return Number.isFinite(v) ? v : fallback;
    };

    const isSmallCompany = get('CORP_TAX_IS_SMALL', '1') === '1';
    const lowRate = dec('CORP_TAX_RATE_LOW', 15.0);
    const highRate = dec('CORP_TAX_RATE_HIGH', 23.2);
    const localRate = dec('CORP_TAX_LOCAL_RATE', 10.3);

    /*--- 当期利益 ---*/
    const netIncome = roundAway(await this.report.getNetIncome(fiscalYear, 13));

    /*--- 別表四 ---*/
    const items = await this.listAdjustItems();
    const amounts = await this.getAdjustments(fiscalYear);
    const suggestions = await this.#suggestedAmounts(fiscalYear, items);

    const schedule4 = [];
    const row = (o) => ({
      boxNo: null, itemName: '', adjustItemCode: null, adjustType: null,
      disposition: null, dispositionName: '', amount: 0, suggestedAmount: null,
      isTotal: false, isEditable: false, remarks: null, ...o,
    });

    schedule4.push(row({
      boxNo: '1', itemName: '当期利益又は当期欠損の額',
      amount: netIncome, isTotal: true, remarks: '損益計算書の当期純利益',
    }));

    const push = (kind) => {
      schedule4.push(row({ itemName: kind === TaxCodes.AdjustAdd ? '加算' : '減算', isTotal: true }));

      for (const item of items.filter((i) => i.adjustType === kind)) {
        schedule4.push(row({
          itemName: `　${item.itemName}`,
          adjustItemCode: item.adjustItemCode,
          adjustType: item.adjustType,
          disposition: item.disposition,
          dispositionName: item.dispositionName,
          amount: amounts[item.adjustItemCode] ?? 0,
          suggestedAmount: suggestions[item.adjustItemCode] ?? null,
          isEditable: true,
          remarks: item.description,
        }));
      }
    };

    push(TaxCodes.AdjustAdd);
    const totalAdditions = schedule4
      .filter((r) => r.adjustType === TaxCodes.AdjustAdd).reduce((s, r) => s + r.amount, 0);
    schedule4.push(row({ boxNo: '11', itemName: '小計 (加算)', amount: totalAdditions, isTotal: true }));

    push(TaxCodes.AdjustSubtract);
    const totalSubtractions = schedule4
      .filter((r) => r.adjustType === TaxCodes.AdjustSubtract).reduce((s, r) => s + r.amount, 0);
    schedule4.push(row({ boxNo: '21', itemName: '小計 (減算)', amount: totalSubtractions, isTotal: true }));

    const taxableIncome = netIncome + totalAdditions - totalSubtractions;
    schedule4.push(row({
      boxNo: '52', itemName: '所得金額又は欠損金額', amount: taxableIncome, isTotal: true,
    }));

    /*--- 税額計算 ---*/
    const roundedIncome = taxableIncome <= 0 ? 0 : floorTo(taxableIncome, 1000);

    const LOW_BRACKET_LIMIT = 8000000;
    const lowBase = isSmallCompany ? Math.min(roundedIncome, LOW_BRACKET_LIMIT) : 0;
    const highBase = roundedIncome - lowBase;

    const lowBracketTax = Math.floor(lowBase * lowRate / 100);
    const highBracketTax = Math.floor(highBase * highRate / 100);
    const corporateTax = floorTo(lowBracketTax + highBracketTax, 100);
    const localCorporateTax = floorTo(corporateTax * localRate / 100, 100);

    const calc = [];
    calc.push(line('1', '所得金額 (千円未満切捨)', roundedIncome, true));

    if (isSmallCompany) {
      calc.push(line(null, `　年800万円以下の部分 ${yen(lowBase)} 円 × ${lowRate}%`, lowBracketTax));
      calc.push(line(null, `　年800万円超の部分 ${yen(highBase)} 円 × ${highRate}%`, highBracketTax));
    } else {
      calc.push(line(null, `　所得金額 ${yen(roundedIncome)} 円 × ${highRate}%`, highBracketTax));
    }

    calc.push(line('2', '法人税額 (百円未満切捨)', corporateTax, true));
    calc.push(line('3', `地方法人税額 (法人税額 × ${localRate}%)`, localCorporateTax, true));
    calc.push(line('4', '納付すべき法人税等の合計', corporateTax + localCorporateTax, true));

    if (taxableIncome <= 0) {
      calc.push(line(null,
        '所得金額が 0 以下のため、法人税額は 0 円です (欠損金の繰越控除は別途)', 0, false, 'NOTE'));
    }

    return {
      fiscalYear: int(fiscalYear),
      periodFrom: year?.startDate ?? `${fiscalYear}-04-01`,
      periodTo: year?.endDate ?? `${fiscalYear + 1}-03-31`,
      netIncome,
      totalAdditions,
      totalSubtractions,
      taxableIncome,
      roundedIncome,
      lowBracketTax,
      highBracketTax,
      corporateTax,
      localCorporateTax,
      totalTaxDue: corporateTax + localCorporateTax,
      isSmallCompany,
      lowRate,
      highRate,
      localRate,
      schedule4,
      taxCalculation: calc,
    };
  }

  /** 集計元の勘定科目がある項目について、当期の残高を参考値として提示する。 */
  async #suggestedAmounts(fiscalYear, items) {
    const withAccount = items.filter((i) => i.sourceAccount);
    if (withAccount.length === 0) return {};

    const balances = new Map();
    for (const r of await this.report.getTrialBalance(fiscalYear, 1, 13)) {
      balances.set(r.accountCode, r.balanceDebit - r.balanceCredit);
    }

    const result = {};
    for (const item of withAccount) {
      if (balances.has(item.sourceAccount)) {
        result[item.adjustItemCode] = roundAway(Math.abs(balances.get(item.sourceAccount)));
      }
    }
    return result;
  }

  /*============================================================
   * 申告書の保存
   *==========================================================*/

  async listReturns(fiscalYear = null) {
    const rows = await this.db.query(`${RETURN_SELECT}
WHERE (@Year IS NULL OR r.FiscalYear = @Year)
ORDER BY r.FiscalYear DESC, r.ReturnType;`, { Year: fiscalYear ?? null });

    return rows.map(shapeReturn);
  }

  async getReturn(fiscalYear, returnType) {
    const row = await this.db.first(
      `${RETURN_SELECT} WHERE r.FiscalYear = @Y AND r.ReturnType = @T;`,
      { Y: int(fiscalYear), T: returnType });

    if (!row) return null;

    const ret = shapeReturn(row);

    const lines = await this.db.query(`
SELECT TaxReturnLineId, TaxReturnId, [LineNo], BoxNo, ItemName, Amount, SubAmount,
       Category, IsTotal, Remarks
FROM dbo.t_tax_return_line WHERE TaxReturnId = @Id ORDER BY [LineNo];`,
      { Id: ret.taxReturnId });

    ret.lines = lines.map((r) => ({
      taxReturnLineId: int(r.TaxReturnLineId),
      taxReturnId: int(r.TaxReturnId),
      lineNo: int(r.LineNo),
      boxNo: str(r.BoxNo),
      itemName: text(r.ItemName),
      amount: num(r.Amount),
      subAmount: numOrNull(r.SubAmount),
      category: str(r.Category),
      isTotal: bool(r.IsTotal),
      remarks: str(r.Remarks),
    }));

    return ret;
  }

  /** 消費税の申告内容を保存する。確定した申告は上書きできない。 */
  async saveConsumptionTaxReturn(actor, calc, fix = false, remarks = null) {
    requireAccounting(actor);

    await this.#saveReturn(actor, {
      fiscalYear: calc.fiscalYear,
      returnType: TaxCodes.ReturnConsumption,
      taxMethod: calc.method,
      periodFrom: calc.periodFrom,
      periodTo: calc.periodTo,
      taxableBase: calc.taxableBase,
      nationalTax: calc.nationalTaxDue,
      localTax: calc.localTaxDue,
      totalTax: calc.totalTaxDue,
      remarks,
    }, calc.lines, fix);

    return this.getReturn(calc.fiscalYear, TaxCodes.ReturnConsumption);
  }

  /** 法人税の申告内容を保存する。 */
  async saveCorporateTaxReturn(actor, calc, fix = false, remarks = null) {
    requireAccounting(actor);

    const lines = [
      ...calc.schedule4.map((r) =>
        line(r.boxNo, r.itemName, r.amount, r.isTotal, 'SCHEDULE4', r.dispositionName)),
      ...calc.taxCalculation.map((l) =>
        line(l.boxNo, l.itemName, l.amount, l.isTotal, 'TAX', l.remarks)),
    ];

    await this.#saveReturn(actor, {
      fiscalYear: calc.fiscalYear,
      returnType: TaxCodes.ReturnCorporate,
      taxMethod: null,
      periodFrom: calc.periodFrom,
      periodTo: calc.periodTo,
      taxableBase: calc.roundedIncome,
      nationalTax: calc.corporateTax,
      localTax: calc.localCorporateTax,
      totalTax: calc.totalTaxDue,
      remarks,
    }, lines, fix);

    return this.getReturn(calc.fiscalYear, TaxCodes.ReturnCorporate);
  }

  async #saveReturn(actor, ret, lines, fix) {
    await this.db.transaction(async (tx) => {
      const existing = await tx.first(`
SELECT TaxReturnId, Status FROM dbo.t_tax_return WITH (UPDLOCK)
WHERE FiscalYear = @Y AND ReturnType = @T;`, { Y: ret.fiscalYear, T: ret.returnType });

      if (existing && text(existing.Status) === TaxCodes.ReturnFixed) {
        throw new BusinessError('確定済みの申告書です。作り直す場合は先に確定を解除してください。');
      }

      const status = fix ? TaxCodes.ReturnFixed : TaxCodes.ReturnDraft;

      const ps = {
        Y: ret.fiscalYear, T: ret.returnType, M: ret.taxMethod ?? null,
        From: ret.periodFrom, To: ret.periodTo,
        Base: roundAway(ret.taxableBase), Nat: roundAway(ret.nationalTax),
        Local: roundAway(ret.localTax), Total: roundAway(ret.totalTax),
        Status: status,
        FixedAt: fix ? new Date() : null,
        FixedBy: fix ? actor.userId : null,
        Remarks: ret.remarks ? String(ret.remarks).slice(0, 500) : null,
        User: actor.userId,
      };

      let id;
      if (!existing) {
        id = int(await tx.scalar(`
INSERT INTO dbo.t_tax_return
 (FiscalYear, ReturnType, TaxMethod, PeriodFrom, PeriodTo, TaxableBase, NationalTax, LocalTax,
  TotalTax, Status, FixedAt, FixedByUserId, Remarks, CreatedByUserId)
OUTPUT INSERTED.TaxReturnId
VALUES (@Y, @T, @M, @From, @To, @Base, @Nat, @Local, @Total, @Status, @FixedAt, @FixedBy,
        @Remarks, @User);`, ps));
      } else {
        id = int(existing.TaxReturnId);
        await tx.execute(`
UPDATE dbo.t_tax_return
SET TaxMethod = @M, PeriodFrom = @From, PeriodTo = @To, TaxableBase = @Base,
    NationalTax = @Nat, LocalTax = @Local, TotalTax = @Total, Status = @Status,
    FixedAt = @FixedAt, FixedByUserId = @FixedBy, Remarks = @Remarks
WHERE FiscalYear = @Y AND ReturnType = @T;`, ps);

        await tx.execute('DELETE FROM dbo.t_tax_return_line WHERE TaxReturnId = @Id;', { Id: id });
      }

      let no = 1;
      for (const l of lines) {
        await tx.execute(`
INSERT INTO dbo.t_tax_return_line
 (TaxReturnId, [LineNo], BoxNo, ItemName, Amount, SubAmount, Category, IsTotal, Remarks)
VALUES (@Id, @No, @Box, @Name, @Amount, @Sub, @Cat, @Total, @Remarks);`, {
          Id: id, No: no++, Box: l.boxNo ?? null, Name: shorten(l.itemName, 80),
          Amount: roundAway(l.amount), Sub: l.subAmount ?? null,
          Cat: l.category ?? null, Total: l.isTotal ? 1 : 0,
          Remarks: shorten(l.remarks, 300),
        });
      }

      await auditTx(tx, actor, fix ? 'TAX_RETURN_FIXED' : 'TAX_RETURN_SAVED', id,
        `${TaxCodes.ReturnTypeName(ret.returnType)} ${ret.fiscalYear}年度 / `
        + `納付税額 ${yen(ret.totalTax)}円`);
    });
  }

  /** 確定を解除して、申告内容を作り直せるようにする。 */
  async unfixReturn(actor, fiscalYear, returnType, reason) {
    requireAccounting(actor);

    if (!String(reason ?? '').trim()) {
      throw new BusinessError('確定を解除する理由を入力してください。');
    }

    const n = await this.db.execute(`
UPDATE dbo.t_tax_return
SET Status = @Draft, FixedAt = NULL, FixedByUserId = NULL,
    Remarks = LEFT(ISNULL(Remarks + N' / ', N'') + @Reason, 500)
WHERE FiscalYear = @Y AND ReturnType = @T AND Status = @Fixed;`, {
      Y: int(fiscalYear), T: returnType,
      Draft: TaxCodes.ReturnDraft, Fixed: TaxCodes.ReturnFixed,
      Reason: `確定解除 : ${String(reason).trim()}`,
    });

    if (n === 0) throw new BusinessError('確定済みの申告書が見つかりません。');

    await this.audit.log(actor, 'TAX_RETURN_UNFIXED', 'TAX',
      `${fiscalYear}/${returnType}`, String(reason).trim());

    return this.getReturn(fiscalYear, returnType);
  }
}

/*============================================================
 * 共通
 *==========================================================*/

const RETURN_SELECT = `
SELECT r.TaxReturnId, r.FiscalYear, r.ReturnType, r.TaxMethod, r.PeriodFrom, r.PeriodTo,
       r.TaxableBase, r.NationalTax, r.LocalTax, r.TotalTax, r.Status, r.FixedAt,
       r.FixedByUserId, fu.UserName AS FixedByName, r.Remarks, r.CreatedAt, r.CreatedByUserId
FROM dbo.t_tax_return r
LEFT JOIN dbo.m_user fu ON fu.UserId = r.FixedByUserId`;

function shapeReturn(r) {
  const status = text(r.Status);
  const returnType = text(r.ReturnType);
  const taxMethod = str(r.TaxMethod);

  return {
    taxReturnId: int(r.TaxReturnId),
    fiscalYear: int(r.FiscalYear),
    returnType,
    returnTypeName: TaxCodes.ReturnTypeName(returnType),
    taxMethod,
    methodName: taxMethod ? TaxCodes.MethodName(taxMethod) : '',
    periodFrom: dateOnly(r.PeriodFrom),
    periodTo: dateOnly(r.PeriodTo),
    taxableBase: num(r.TaxableBase),
    nationalTax: num(r.NationalTax),
    localTax: num(r.LocalTax),
    totalTax: num(r.TotalTax),
    status,
    statusName: TaxCodes.ReturnStatusName(status),
    isFixed: status === TaxCodes.ReturnFixed,
    fixedAt: dateTime(r.FixedAt),
    fixedByUserId: intOrNull(r.FixedByUserId),
    fixedByName: str(r.FixedByName),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    lines: [],
  };
}

/** 試算表の合計を求める (C# 版の計算プロパティに当たる)。 */
function summarize(rows) {
  const sales = rows.filter((r) => r.taxType === TaxCodes.TypeSales);
  const purchases = rows.filter((r) => r.taxType === TaxCodes.TypePurchase);
  const others = rows.filter((r) =>
    r.taxType !== TaxCodes.TypeSales && r.taxType !== TaxCodes.TypePurchase);

  const sum = (list, key) => list.reduce((s, r) => s + r[key], 0);

  return {
    sales,
    purchases,
    others,
    taxableSalesNet: sum(sales, 'netAmount'),
    taxableSalesTax: sum(sales, 'taxAmount'),
    taxablePurchaseNet: sum(purchases, 'netAmount'),
    taxablePurchaseTax: sum(purchases, 'taxAmount'),
    // 非課税売上 (課税売上割合の計算に使う)
    exemptSales: sum(rows.filter((r) => r.taxType === TaxCodes.TypeExempt && r.netAmount > 0), 'netAmount'),
    // 免税売上 (輸出等)。課税売上割合では分子に含める
    exportSales: sum(rows.filter((r) => r.taxType === TaxCodes.TypeExport), 'netAmount'),
  };
}

function requireAccounting(actor) {
  if (!actor.isAccountingStaff) {
    throw new BusinessError('税務申告を操作する権限がありません。経理担当者に依頼してください。');
  }
}

async function auditTx(tx, actor, eventType, targetId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'TAX', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(targetId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function shorten(s, max) {
  if (s === null || s === undefined) return null;
  const t = String(s);
  return t.length <= max ? t : t.slice(0, max);
}
