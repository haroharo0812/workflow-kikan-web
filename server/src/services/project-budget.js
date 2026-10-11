/**
 * 実行予算・出来高査定・工事進行基準の収益計上。
 * C# 版の ProjectBudgetService に対応する。
 *
 * 実行予算は版管理し、確定した版が 1 つだけ「有効」になる。
 * 出来高は月ごとに累計で査定し、工事進行基準の工事はその進捗率で収益と原価を計上する。
 */

import { bool, buf, dateOnly, dateTime, int, intOrNull, num, str, text, today } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { calculateTax, parseRounding } from './tax.js';
import { createJournal, postJournal } from './journal.js';

const BUDGET_SELECT = `
SELECT b.BudgetId, b.ProjectId, p.ProjectCode, p.ProjectName, b.Version, b.Title, b.BudgetDate,
       b.TotalAmount, b.NetAmount, b.Status, b.IsCurrent, b.FixedAt, b.FixedByUserId,
       fu.UserName AS FixedByName, b.Remarks,
       b.CreatedAt, b.CreatedByUserId, b.UpdatedAt, b.UpdatedByUserId, b.RowVer
FROM dbo.t_project_budget b
INNER JOIN dbo.m_project p ON p.ProjectId = b.ProjectId
LEFT JOIN dbo.m_user fu ON fu.UserId = b.FixedByUserId`;

const PROGRESS_SELECT = `
SELECT g.ProgressId, g.ProjectId, p.ProjectCode, p.ProjectName, g.PeriodYm, g.AssessmentDate,
       g.ProgressRate, g.AssessedAmount, g.PreviousAmount, g.Status,
       g.AssessedByUserId, au.UserName AS AssessedByName, g.Remarks,
       g.CreatedAt, g.CreatedByUserId, g.UpdatedAt, g.UpdatedByUserId, g.RowVer
FROM dbo.t_project_progress g
INNER JOIN dbo.m_project p ON p.ProjectId = g.ProjectId
LEFT JOIN dbo.m_user au ON au.UserId = g.AssessedByUserId`;

function shapeBudget(r) {
  const status = text(r.Status);
  return {
    budgetId: int(r.BudgetId),
    projectId: int(r.ProjectId),
    projectCode: str(r.ProjectCode),
    projectName: str(r.ProjectName),
    version: int(r.Version),
    title: text(r.Title),
    budgetDate: dateOnly(r.BudgetDate),
    totalAmount: num(r.TotalAmount),
    netAmount: num(r.NetAmount),
    status,
    statusName: status === Codes.BudgetFixed ? '確定' : '作成中',
    isFixed: status === Codes.BudgetFixed,
    isCurrent: bool(r.IsCurrent),
    fixedAt: dateTime(r.FixedAt),
    fixedByUserId: intOrNull(r.FixedByUserId),
    fixedByName: str(r.FixedByName),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
    lines: [],
  };
}

function shapeBudgetLine(r) {
  const category = text(r.CostCategory);
  return {
    budgetLineId: int(r.BudgetLineId),
    budgetId: int(r.BudgetId),
    lineNo: int(r.LineNo),
    costCategory: category,
    costCategoryName: Codes.CostCategoryName(category),
    itemName: text(r.ItemName),
    spec: str(r.Spec),
    quantity: num(r.Quantity),
    unitName: str(r.UnitName),
    unitPrice: num(r.UnitPrice),
    amount: num(r.Amount),
    remarks: str(r.Remarks),
  };
}

function shapeProgress(r) {
  const status = text(r.Status);
  const assessedAmount = num(r.AssessedAmount);
  const previousAmount = num(r.PreviousAmount);
  const periodYm = text(r.PeriodYm);

  return {
    progressId: int(r.ProgressId),
    projectId: int(r.ProjectId),
    projectCode: str(r.ProjectCode),
    projectName: str(r.ProjectName),
    periodYm,
    periodText: periodText(periodYm),
    assessmentDate: dateOnly(r.AssessmentDate),
    progressRate: num(r.ProgressRate),
    assessedAmount,
    previousAmount,
    monthlyAmount: assessedAmount - previousAmount,
    status,
    statusName: status === Codes.BudgetFixed ? '確定' : '査定中',
    isFixed: status === Codes.BudgetFixed,
    assessedByUserId: intOrNull(r.AssessedByUserId),
    assessedByName: str(r.AssessedByName),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
  };
}

export class ProjectBudgetService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  /*============================================================
   * 実行予算
   *==========================================================*/

  async listBudgets(projectId) {
    const rows = await this.db.query(
      `${BUDGET_SELECT} WHERE b.ProjectId = @Id ORDER BY b.Version DESC;`, { Id: projectId });
    return rows.map(shapeBudget);
  }

  async getBudget(budgetId, withLines = true) {
    const row = await this.db.first(`${BUDGET_SELECT} WHERE b.BudgetId = @Id;`, { Id: budgetId });
    if (!row) return null;

    const b = shapeBudget(row);
    if (withLines) b.lines = await this.listBudgetLines(budgetId);
    return b;
  }

  /** 有効な (確定した最新の) 実行予算。 */
  async getCurrentBudget(projectId, withLines = true) {
    const row = await this.db.first(
      `${BUDGET_SELECT} WHERE b.ProjectId = @Id AND b.IsCurrent = 1;`, { Id: projectId });
    if (!row) return null;

    const b = shapeBudget(row);
    if (withLines) b.lines = await this.listBudgetLines(b.budgetId);
    return b;
  }

  async listBudgetLines(budgetId) {
    const rows = await this.db.query(`
SELECT BudgetLineId, BudgetId, [LineNo], CostCategory, ItemName, Spec, Quantity,
       UnitName, UnitPrice, Amount, Remarks
FROM dbo.t_project_budget_line WHERE BudgetId = @Id ORDER BY [LineNo];`, { Id: budgetId });
    return rows.map(shapeBudgetLine);
  }

  /** 明細から合計を計算し直す。実行予算は税込で入力し、比較用に税抜も持つ。 */
  async recalculate(b) {
    let no = 1;
    for (const l of b.lines) {
      l.lineNo = no++;
      l.amount = roundAway(Number(l.quantity ?? 0) * Number(l.unitPrice ?? 0));
      l.costCategoryName = Codes.CostCategoryName(l.costCategory);
    }

    b.totalAmount = b.lines.reduce((s, l) => s + l.amount, 0);
    b.netAmount = await this.#netOf(b.totalAmount);
    return b;
  }

  /** 税込額を、課税仕入の税区分で税抜に直す。 */
  async #netOf(total) {
    const taxes = new Map((await this.master.listTaxClasses(false)).map((t) => [t.taxCode, t]));
    const mode = parseRounding(await this.master.getConfig(Codes.CfgTaxRounding, 'FLOOR'));
    const code = await this.master.getConfig(Codes.CfgProductPurchaseTax, 'T10');

    const tax = taxes.get(code);
    return tax ? calculateTax(total, tax, true, 1, mode).netAmount : total;
  }

  async validateBudget(b) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    if (!String(b.title ?? '').trim()) err('件名', '予算の件名を入力してください。');
    if (b.lines.length === 0) err('明細', '予算明細を1件以上入力してください。');

    for (const l of b.lines) {
      if (!String(l.itemName ?? '').trim()) err(`明細${l.lineNo}`, '名称を入力してください。');
      if (Number(l.quantity) <= 0) err(`明細${l.lineNo}`, '数量は 0 より大きい値にしてください。');
      if (Number(l.unitPrice) < 0) err(`明細${l.lineNo}`, '単価に負の値は入力できません。');
    }

    const contract = num(await this.db.scalar(
      'SELECT ContractAmount FROM dbo.m_project WHERE ProjectId = @Id;', { Id: b.projectId }));

    if (contract > 0 && b.totalAmount > contract) {
      warn('予算',
        `実行予算 ${yen(b.totalAmount)} 円が請負金額 ${yen(contract)} 円を上回っています (赤字の見込み)。`);
    }

    return issues;
  }

  async saveBudget(actor, b) {
    await this.recalculate(b);

    const errors = (await this.validateBudget(b)).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    const id = await this.db.transaction(async (tx) => {
      let budgetId = b.budgetId;

      if (!budgetId) {
        // 版番号は既存の最大 + 1
        const version = int(await tx.scalar(
          'SELECT ISNULL(MAX(Version), 0) + 1 AS n FROM dbo.t_project_budget WHERE ProjectId = @Id;',
          { Id: b.projectId }));

        budgetId = int(await tx.scalar(`
INSERT INTO dbo.t_project_budget
 (ProjectId, Version, Title, BudgetDate, TotalAmount, NetAmount, Status, IsCurrent,
  Remarks, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.BudgetId
VALUES (@Project, @Version, @Title, @Date, @Total, @Net, @Status, 0, @Remarks, @User, @User);`, {
          Project: b.projectId, Version: version, Title: b.title,
          Date: b.budgetDate, Total: b.totalAmount, Net: b.netAmount,
          Status: Codes.BudgetDraft, Remarks: b.remarks || null, User: actor.userId,
        }));

        await auditTx(tx, actor, 'BUDGET_CREATED', 'BUDGET', budgetId,
          `第${version}版 ${b.title} ${yen(b.totalAmount)}円`);
      } else {
        const cur = await tx.first(
          'SELECT Status, RowVer FROM dbo.t_project_budget WITH (UPDLOCK) WHERE BudgetId = @Id;',
          { Id: budgetId });
        if (!cur) throw new BusinessError('対象の実行予算が見つかりません。');

        if (text(cur.Status) === Codes.BudgetFixed) {
          throw new BusinessError('確定した実行予算は編集できません。新しい版を作成してください。');
        }
        if (b.rowVer && !sameRowVer(cur.RowVer, b.rowVer)) {
          throw new BusinessError('他の利用者がこの予算を更新しました。画面を再表示してからやり直してください。');
        }

        await tx.execute(`
UPDATE dbo.t_project_budget
SET Title = @Title, BudgetDate = @Date, TotalAmount = @Total, NetAmount = @Net,
    Remarks = @Remarks, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE BudgetId = @Id;`, {
          Id: budgetId, Title: b.title, Date: b.budgetDate,
          Total: b.totalAmount, Net: b.netAmount, Remarks: b.remarks || null, User: actor.userId,
        });

        await tx.execute('DELETE FROM dbo.t_project_budget_line WHERE BudgetId = @Id;', { Id: budgetId });
        await auditTx(tx, actor, 'BUDGET_UPDATED', 'BUDGET', budgetId, b.title);
      }

      for (const l of b.lines) {
        await tx.execute(`
INSERT INTO dbo.t_project_budget_line
 (BudgetId, [LineNo], CostCategory, ItemName, Spec, Quantity, UnitName, UnitPrice, Amount, Remarks)
VALUES (@Id, @No, @Cat, @Item, @Spec, @Qty, @Unit, @Price, @Amount, @Remarks);`, {
          Id: budgetId, No: l.lineNo, Cat: l.costCategory,
          Item: l.itemName, Spec: l.spec || null, Qty: l.quantity,
          Unit: l.unitName || null, Price: l.unitPrice, Amount: l.amount,
          Remarks: l.remarks || null,
        });
      }

      return budgetId;
    });

    return this.getBudget(id);
  }

  /** 実行予算を確定し、有効な版にする。前の有効版は自動的に外れる。 */
  async fixBudget(actor, budgetId) {
    await this.db.transaction(async (tx) => {
      const b = await tx.first(`
SELECT ProjectId, Version, Title, Status
FROM dbo.t_project_budget WITH (UPDLOCK) WHERE BudgetId = @Id;`, { Id: budgetId });
      if (!b) throw new BusinessError('対象の実行予算が見つかりません。');

      if (text(b.Status) === Codes.BudgetFixed) {
        throw new BusinessError('この実行予算は既に確定しています。');
      }

      const lines = int(await tx.scalar(
        'SELECT COUNT(*) AS n FROM dbo.t_project_budget_line WHERE BudgetId = @Id;', { Id: budgetId }));
      if (lines === 0) throw new BusinessError('明細のない実行予算は確定できません。');

      // 有効な版は 1 つだけ
      await tx.execute(
        'UPDATE dbo.t_project_budget SET IsCurrent = 0 WHERE ProjectId = @P AND IsCurrent = 1;',
        { P: int(b.ProjectId) });

      await tx.execute(`
UPDATE dbo.t_project_budget
SET Status = @Status, IsCurrent = 1, FixedAt = SYSDATETIME(), FixedByUserId = @User,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE BudgetId = @Id;`, { Id: budgetId, Status: Codes.BudgetFixed, User: actor.userId });

      await auditTx(tx, actor, 'BUDGET_FIXED', 'BUDGET', budgetId,
        `第${int(b.Version)}版 ${text(b.Title)} を有効化`);
    });

    return this.getBudget(budgetId);
  }

  async deleteBudget(actor, budgetId) {
    await this.db.transaction(async (tx) => {
      const status = text(await tx.scalar(
        'SELECT Status FROM dbo.t_project_budget WITH (UPDLOCK) WHERE BudgetId = @Id;', { Id: budgetId }));
      if (!status) throw new BusinessError('対象の実行予算が見つかりません。');

      if (status === Codes.BudgetFixed) throw new BusinessError('確定した実行予算は削除できません。');

      await tx.execute('DELETE FROM dbo.t_project_budget WHERE BudgetId = @Id;', { Id: budgetId });
      await auditTx(tx, actor, 'BUDGET_DELETED', 'BUDGET', budgetId, null);
    });
  }

  /** 新しい版を、直前の版の内容を引き継いで作る。 */
  async createNextVersion(projectId) {
    const budgets = await this.listBudgets(projectId);
    const latest = budgets[0] ?? null;

    const budget = {
      budgetId: 0,
      projectId,
      version: (latest?.version ?? 0) + 1,
      title: latest ? `第${latest.version}回変更` : '当初予算',
      budgetDate: today(),
      totalAmount: 0, netAmount: 0,
      status: Codes.BudgetDraft, statusName: '作成中', isFixed: false, isCurrent: false,
      remarks: '', rowVer: null,
      lines: [],
    };

    if (latest) {
      budget.lines = (await this.listBudgetLines(latest.budgetId)).map((l) => ({
        costCategory: l.costCategory,
        costCategoryName: l.costCategoryName,
        itemName: l.itemName,
        spec: l.spec,
        quantity: l.quantity,
        unitName: l.unitName,
        unitPrice: l.unitPrice,
        amount: l.amount,
        remarks: l.remarks,
      }));
    }

    return budget;
  }

  /*============================================================
   * 出来高査定
   *==========================================================*/

  async listProgress(projectId = null, periodYm = null) {
    const rows = await this.db.query(`${PROGRESS_SELECT}
WHERE (@Project IS NULL OR g.ProjectId = @Project)
  AND (@Period IS NULL OR g.PeriodYm = @Period)
ORDER BY g.PeriodYm DESC, p.ProjectCode;`, {
      Project: projectId ?? null, Period: periodYm || null,
    });
    return rows.map(shapeProgress);
  }

  async getProgress(progressId) {
    const row = await this.db.first(`${PROGRESS_SELECT} WHERE g.ProgressId = @Id;`, { Id: progressId });
    return row ? shapeProgress(row) : null;
  }

  /** 査定を作る。前回までの累計を引き継ぎ、当月分の増加が分かるようにする。 */
  async createProgress(projectId, periodYm) {
    const previous = await this.db.first(`
SELECT TOP 1 AssessedAmount, ProgressRate FROM dbo.t_project_progress
WHERE ProjectId = @Id AND PeriodYm < @Period AND Status = @Fixed
ORDER BY PeriodYm DESC;`, { Id: projectId, Period: periodYm, Fixed: Codes.BudgetFixed });

    const amount = previous ? num(previous.AssessedAmount) : 0;
    const rate = previous ? num(previous.ProgressRate) : 0;

    return {
      progressId: 0,
      projectId,
      periodYm,
      periodText: periodText(periodYm),
      assessmentDate: today(),
      progressRate: rate,
      assessedAmount: amount,
      previousAmount: amount,
      monthlyAmount: 0,
      status: Codes.BudgetDraft, statusName: '査定中', isFixed: false,
      remarks: '', rowVer: null,
    };
  }

  async saveProgress(actor, g) {
    if (g.progressRate < 0 || g.progressRate > 100) {
      throw new BusinessError('出来高率は 0〜100% の範囲で入力してください。');
    }
    if (g.assessedAmount < g.previousAmount) {
      throw new BusinessError(
        `累計出来高 ${yen(g.assessedAmount)} 円が前回の累計 ${yen(g.previousAmount)} 円を下回っています。`);
    }

    const id = await this.db.transaction(async (tx) => {
      if (!g.progressId) {
        const progressId = int(await tx.scalar(`
INSERT INTO dbo.t_project_progress
 (ProjectId, PeriodYm, AssessmentDate, ProgressRate, AssessedAmount, PreviousAmount,
  Status, AssessedByUserId, Remarks, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.ProgressId
VALUES (@Project, @Period, @Date, @Rate, @Amount, @Prev, @Status, @User, @Remarks, @User, @User);`, {
          Project: g.projectId, Period: g.periodYm, Date: g.assessmentDate,
          Rate: g.progressRate, Amount: g.assessedAmount, Prev: g.previousAmount,
          Status: Codes.BudgetDraft, User: actor.userId, Remarks: g.remarks || null,
        }));

        await auditTx(tx, actor, 'PROGRESS_CREATED', 'PROGRESS', progressId,
          `${periodText(g.periodYm)} 出来高 ${round2(g.progressRate)}%`);
        return progressId;
      }

      const status = text(await tx.scalar(
        'SELECT Status FROM dbo.t_project_progress WITH (UPDLOCK) WHERE ProgressId = @Id;',
        { Id: g.progressId }));
      if (!status) throw new BusinessError('対象の査定が見つかりません。');
      if (status === Codes.BudgetFixed) throw new BusinessError('確定した査定は編集できません。');

      await tx.execute(`
UPDATE dbo.t_project_progress
SET AssessmentDate = @Date, ProgressRate = @Rate, AssessedAmount = @Amount,
    Remarks = @Remarks, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE ProgressId = @Id;`, {
        Id: g.progressId, Date: g.assessmentDate, Rate: g.progressRate,
        Amount: g.assessedAmount, Remarks: g.remarks || null, User: actor.userId,
      });

      await auditTx(tx, actor, 'PROGRESS_UPDATED', 'PROGRESS', g.progressId,
        `${periodText(g.periodYm)} ${round2(g.progressRate)}%`);
      return g.progressId;
    });

    return this.getProgress(id);
  }

  /** 査定を確定する。以後この月の出来高は変更できない。 */
  async fixProgress(actor, progressId) {
    await this.db.transaction(async (tx) => {
      const g = await tx.first(`
SELECT PeriodYm, Status, ProgressRate
FROM dbo.t_project_progress WITH (UPDLOCK) WHERE ProgressId = @Id;`, { Id: progressId });
      if (!g) throw new BusinessError('対象の査定が見つかりません。');

      if (text(g.Status) === Codes.BudgetFixed) throw new BusinessError('この査定は既に確定しています。');

      await tx.execute(`
UPDATE dbo.t_project_progress
SET Status = @Status, AssessedByUserId = @User, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE ProgressId = @Id;`, { Id: progressId, Status: Codes.BudgetFixed, User: actor.userId });

      await auditTx(tx, actor, 'PROGRESS_FIXED', 'PROGRESS', progressId,
        `${text(g.PeriodYm)} ${round2(num(g.ProgressRate))}% を確定`);
    });

    return this.getProgress(progressId);
  }

  async deleteProgress(actor, progressId) {
    await this.db.transaction(async (tx) => {
      const status = text(await tx.scalar(
        'SELECT Status FROM dbo.t_project_progress WITH (UPDLOCK) WHERE ProgressId = @Id;',
        { Id: progressId }));
      if (!status) throw new BusinessError('対象の査定が見つかりません。');
      if (status === Codes.BudgetFixed) throw new BusinessError('確定した査定は削除できません。');

      await tx.execute('DELETE FROM dbo.t_project_progress WHERE ProgressId = @Id;', { Id: progressId });
      await auditTx(tx, actor, 'PROGRESS_DELETED', 'PROGRESS', progressId, null);
    });
  }

  /*============================================================
   * 工事進行基準の収益計上
   *==========================================================*/

  async listRevenue(projectId = null, fiscalYear = null) {
    const rows = await this.db.query(`
SELECT r.ProjectRevenueId, r.ProjectId, p.ProjectCode, p.ProjectName, r.FiscalYear, r.PeriodNo,
       r.RecognizedRate, r.RevenueAmount, r.CostAmount, r.JournalId, j.JournalNo, r.Status,
       r.Remarks, r.CreatedAt, r.CreatedByUserId
FROM dbo.t_project_revenue r
INNER JOIN dbo.m_project p ON p.ProjectId = r.ProjectId
LEFT JOIN dbo.t_journal j ON j.JournalId = r.JournalId
WHERE (@Project IS NULL OR r.ProjectId = @Project)
  AND (@Year IS NULL OR r.FiscalYear = @Year)
ORDER BY r.FiscalYear DESC, r.PeriodNo DESC, p.ProjectCode;`, {
      Project: projectId ?? null, Year: fiscalYear ?? null,
    });

    return rows.map((r) => {
      const status = text(r.Status);
      const revenueAmount = num(r.RevenueAmount);
      const costAmount = num(r.CostAmount);
      return {
        projectRevenueId: int(r.ProjectRevenueId),
        projectId: int(r.ProjectId),
        projectCode: str(r.ProjectCode),
        projectName: str(r.ProjectName),
        fiscalYear: int(r.FiscalYear),
        periodNo: int(r.PeriodNo),
        recognizedRate: num(r.RecognizedRate),
        revenueAmount,
        costAmount,
        grossProfit: revenueAmount - costAmount,
        journalId: intOrNull(r.JournalId),
        journalNo: str(r.JournalNo),
        status,
        statusName: status === Codes.AllocPosted ? '計上済' : '未計上',
        isPosted: status === Codes.AllocPosted,
        remarks: str(r.Remarks),
        createdAt: dateTime(r.CreatedAt),
        createdByUserId: int(r.CreatedByUserId),
      };
    });
  }

  /**
   * 工事進行基準で当期に計上する収益と原価を計算する。
   *
   *   累計収益 = 請負金額 (税抜) × 進捗率
   *   累計原価 = 実行予算 (税抜) × 進捗率
   *   当期の計上額 = 累計 − 前期までの計上済み
   */
  async calculateRevenue(projectId, fiscalYear, periodNo, progressRate) {
    const project = await this.db.first(
      'SELECT ContractAmount, RecognitionMethod FROM dbo.m_project WHERE ProjectId = @Id;',
      { Id: projectId });
    if (!project) throw new BusinessError('対象の工事が見つかりません。');

    if (text(project.RecognitionMethod) !== Codes.RecogPercentage) {
      throw new BusinessError('この工事は工事完成基準です。工事進行基準の工事を選んでください。');
    }

    const budget = await this.getCurrentBudget(projectId, false);
    if (!budget) throw new BusinessError('有効な実行予算がありません。先に実行予算を確定してください。');

    // 請負金額は税込で持っているため、収益は税抜に直して計上する
    const taxes = new Map((await this.master.listTaxClasses(false)).map((t) => [t.taxCode, t]));
    const mode = parseRounding(await this.master.getConfig(Codes.CfgTaxRounding, 'FLOOR'));
    const salesTax = taxes.get(await this.master.getConfig(Codes.CfgProductSalesTax, 'T10S'));

    const contract = num(project.ContractAmount);
    const contractNet = salesTax ? calculateTax(contract, salesTax, true, 1, mode).netAmount : contract;

    const already = await this.db.first(`
SELECT ISNULL(SUM(RevenueAmount), 0) AS Revenue, ISNULL(SUM(CostAmount), 0) AS Cost
FROM dbo.t_project_revenue
WHERE ProjectId = @Id AND Status = @Posted;`, { Id: projectId, Posted: Codes.AllocPosted });

    const rate = Number(progressRate) / 100;
    const cumulativeRevenue = roundAway(contractNet * rate);
    const cumulativeCost = roundAway(budget.netAmount * rate);

    return {
      projectRevenueId: 0,
      projectId,
      fiscalYear,
      periodNo,
      recognizedRate: Number(progressRate),
      revenueAmount: cumulativeRevenue - num(already?.Revenue),
      costAmount: cumulativeCost - num(already?.Cost),
      status: Codes.BudgetDraft,
      statusName: '未計上',
      isPosted: false,
      remarks: '',
    };
  }

  /**
   * 工事進行基準の収益・原価を計上する。
   *   借) 完成工事未収入金 / 貸) 完成工事高
   *   借) 完成工事原価     / 貸) 未成工事支出金
   */
  async postRevenue(actor, rev, journalDate, post = true) {
    if (!actor.isAccountingStaff) {
      throw new BusinessError('収益の計上は経理・システム管理者だけが実行できます。');
    }
    if (rev.revenueAmount <= 0 && rev.costAmount <= 0) {
      throw new BusinessError('計上する金額がありません。進捗率を確認してください。');
    }

    const accounts = {
      receivable: await this.master.getConfig('ACC_RECEIVABLE_PROJECT', '1150'),
      sales: await this.master.getConfig(Codes.CfgAccProjectSales, '4110'),
      cogs: await this.master.getConfig(Codes.CfgAccProjectCogs, '5110'),
      wip: await this.master.getConfig(Codes.CfgAccProjectWip, '1310'),
    };

    const id = await this.db.transaction(async (tx) => {
      const project = await tx.first(
        'SELECT ProjectCode, ProjectName, DeptCode, PartnerCode FROM dbo.m_project WHERE ProjectId = @Id;',
        { Id: rev.projectId });
      if (!project) throw new BusinessError('対象の工事が見つかりません。');

      const duplicated = await tx.scalar(`
SELECT 1 AS x FROM dbo.t_project_revenue
WHERE ProjectId = @Id AND FiscalYear = @Y AND PeriodNo = @P;`,
        { Id: rev.projectId, Y: rev.fiscalYear, P: rev.periodNo });

      if (duplicated !== null && duplicated !== undefined) {
        throw new BusinessError(`${rev.fiscalYear}年度 第${rev.periodNo}期は既に計上されています。`);
      }

      const dept = text(project.DeptCode);
      const partner = text(project.PartnerCode);
      const lines = [];

      if (rev.revenueAmount > 0) {
        lines.push({
          drCr: Codes.Debit, accountCode: accounts.receivable, deptCode: dept,
          partnerCode: partner, projectId: rev.projectId,
          amount: rev.revenueAmount, taxAmount: 0, description: '工事進行基準による売上計上',
        });
        lines.push({
          drCr: Codes.Credit, accountCode: accounts.sales, deptCode: dept,
          partnerCode: partner, projectId: rev.projectId,
          amount: rev.revenueAmount, taxAmount: 0, description: '完成工事高',
        });
      }

      if (rev.costAmount > 0) {
        lines.push({
          drCr: Codes.Debit, accountCode: accounts.cogs, deptCode: dept, projectId: rev.projectId,
          amount: rev.costAmount, taxAmount: 0, description: '工事進行基準による原価計上',
        });
        lines.push({
          drCr: Codes.Credit, accountCode: accounts.wip, deptCode: dept, projectId: rev.projectId,
          amount: rev.costAmount, taxAmount: 0, description: '未成工事支出金の取崩',
        });
      }

      const journalId = await createJournal(tx, actor, {
        journalDate,
        journalType: Codes.JnlNormal,
        description: `工事進行基準 ${text(project.ProjectCode)} ${text(project.ProjectName)} `
          + `(進捗 ${round2(rev.recognizedRate)}%)`,
        status: Codes.JnlDraft,
        sourceType: 'PROJECT_REVENUE',
        sourceId: rev.projectId,
        taxCalcMode: 'LINE',
        taxAdjustment: 0,
        lines,
      });

      if (post) await postJournal(tx, actor, journalId);

      const revenueId = int(await tx.scalar(`
INSERT INTO dbo.t_project_revenue
 (ProjectId, FiscalYear, PeriodNo, RecognizedRate, RevenueAmount, CostAmount,
  JournalId, Status, Remarks, CreatedByUserId)
OUTPUT INSERTED.ProjectRevenueId
VALUES (@Project, @Y, @P, @Rate, @Rev, @Cost, @Journal, @Status, @Remarks, @User);`, {
        Project: rev.projectId, Y: rev.fiscalYear, P: rev.periodNo,
        Rate: rev.recognizedRate, Rev: rev.revenueAmount, Cost: rev.costAmount,
        Journal: journalId, Status: Codes.AllocPosted, Remarks: rev.remarks || null,
        User: actor.userId,
      }));

      await auditTx(tx, actor, 'PROJECT_REVENUE_POSTED', 'PROJECT', rev.projectId,
        `${text(project.ProjectCode)} ${rev.fiscalYear}年度第${rev.periodNo}期 `
        + `収益 ${yen(rev.revenueAmount)}円 / 原価 ${yen(rev.costAmount)}円`);

      return revenueId;
    });

    return (await this.listRevenue(rev.projectId)).find((r) => r.projectRevenueId === id) ?? null;
  }
}

/*--- 補助 ---*/

function periodText(periodYm) {
  const s = String(periodYm ?? '');
  return s.length === 6 ? `${s.slice(0, 4)}年${s.slice(4)}月` : s;
}

async function auditTx(tx, actor, eventType, targetType, targetId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, @TargetType, @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType, TargetType: targetType,
    TargetId: targetId === null || targetId === undefined ? null : String(targetId),
    Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function roundAway(v) {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

function round2(v) {
  return Math.round(Number(v ?? 0) * 100) / 100;
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}


/**
 * 画面から戻ってきた行の版 (rowVer) が、いまの DB の版と同じか。
 * 不具合を修正: 以前は `buf(cur.RowVer) !== p.rowVer` で比べていた。Buffer どうしの !== は中身でなく参照を比べ、
 * しかも画面から戻る rowVer は JSON の { type: 'Buffer', data: [...] } なので、既存の行を保存すると
 * 必ず「他の利用者が更新しました」になって保存できなかった。中身 (バイト列) で比べる。
 */
function sameRowVer(current, given) {
  const a = buf(current);
  let b = given;
  if (b && typeof b === 'object' && !Buffer.isBuffer(b) && Array.isArray(b.data)) b = Buffer.from(b.data);
  else if (typeof b === 'string') b = Buffer.from(b, /^[0-9a-f]+$/i.test(b) && b.length % 2 === 0 ? 'hex' : 'base64');
  else if (Array.isArray(b)) b = Buffer.from(b);
  else b = buf(b);
  return !!a && !!b && a.equals(b);
}
