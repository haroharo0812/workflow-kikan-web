/**
 * 予算。C# 版の BudgetService に対応する。
 *
 * 年度 × 部門で 1 件持ち、明細は勘定科目ごとに 12 か月分を横に並べる。
 * 月を縦に持つと 1 科目 12 行になり、画面もクエリも扱いにくいため、
 * M01〜M12 の列に展開している。
 *
 * 確定すると編集できなくなる。組み替えるときは解除してから直す。
 */

import { buf, dateTime, int, intOrNull, num, str, text, sameRowVer } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';

const SELECT = `
SELECT b.BudgetId, b.FiscalYear, b.DeptCode, d.DeptName, b.Title, b.Status,
       b.TotalAmount, b.Remarks, b.FixedAt, b.FixedByUserId,
       b.CreatedAt, b.UpdatedAt, b.RowVer
FROM dbo.t_budget b
INNER JOIN dbo.m_department d ON d.DeptCode = b.DeptCode`;

function shape(r) {
  const status = text(r.Status);

  return {
    budgetId: int(r.BudgetId),
    fiscalYear: int(r.FiscalYear),
    deptCode: text(r.DeptCode),
    deptName: str(r.DeptName),
    title: text(r.Title),
    status,
    statusName: Codes.BudgetStatusName(status),
    isFixed: status === Codes.BudgetFixed,
    isEditable: status !== Codes.BudgetFixed,
    totalAmount: num(r.TotalAmount),
    remarks: str(r.Remarks),
    fixedAt: dateTime(r.FixedAt),
    fixedByUserId: intOrNull(r.FixedByUserId),
    createdAt: dateTime(r.CreatedAt),
    updatedAt: dateTime(r.UpdatedAt),
    rowVer: buf(r.RowVer),
    lines: [],
    revenueTotal: 0,
    expenseTotal: 0,
    profitTotal: 0,
  };
}

function shapeLine(r) {
  const months = [];
  for (let i = 1; i <= 12; i++) months.push(num(r[`M${String(i).padStart(2, '0')}`]));

  const accountType = int(r.AccountType);
  const costBehavior = str(r.CostBehavior);

  return {
    budgetLineId: int(r.BudgetLineId),
    budgetId: int(r.BudgetId),
    accountCode: text(r.AccountCode),
    accountName: str(r.AccountName),
    accountType,
    isRevenue: accountType === Codes.TypeRevenue,
    isExpense: accountType === Codes.TypeExpense,
    costBehavior,
    costBehaviorName: Codes.CostBehaviorName(costBehavior),
    months,
    totalAmount: num(r.TotalAmount),
    remarks: str(r.Remarks),
  };
}

/** 収益・費用の小計を入れ直す。 */
function fillTotals(b) {
  b.revenueTotal = b.lines.filter((l) => l.isRevenue).reduce((s, l) => s + l.totalAmount, 0);
  b.expenseTotal = b.lines.filter((l) => l.isExpense).reduce((s, l) => s + l.totalAmount, 0);
  b.profitTotal = b.revenueTotal - b.expenseTotal;
  return b;
}

export class BudgetService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  /*============================================================
   * 参照
   *==========================================================*/

  async listBudgets(fiscalYear = null) {
    const rows = await this.db.query(`${SELECT}
WHERE (@Year IS NULL OR b.FiscalYear = @Year)
ORDER BY b.FiscalYear DESC, d.DisplayOrder, b.DeptCode;`, { Year: fiscalYear ?? null });

    return rows.map(shape);
  }

  async get(budgetId) {
    const row = await this.db.first(`${SELECT} WHERE b.BudgetId = @Id;`, { Id: budgetId });
    if (!row) return null;

    const b = shape(row);
    b.lines = await this.listLines(budgetId);
    return fillTotals(b);
  }

  async find(fiscalYear, deptCode) {
    const row = await this.db.first(
      `${SELECT} WHERE b.FiscalYear = @Y AND b.DeptCode = @D;`, { Y: fiscalYear, D: deptCode });
    if (!row) return null;

    const b = shape(row);
    b.lines = await this.listLines(b.budgetId);
    return fillTotals(b);
  }

  async listLines(budgetId) {
    const rows = await this.db.query(`
SELECT l.BudgetLineId, l.BudgetId, l.AccountCode, a.AccountName, a.AccountType, a.CostBehavior,
       l.M01, l.M02, l.M03, l.M04, l.M05, l.M06, l.M07, l.M08, l.M09, l.M10, l.M11, l.M12,
       l.TotalAmount, l.Remarks
FROM dbo.t_budget_line l
INNER JOIN dbo.m_account a ON a.AccountCode = l.AccountCode
WHERE l.BudgetId = @Id
ORDER BY a.DisplayOrder, l.AccountCode;`, { Id: budgetId });

    return rows.map(shapeLine);
  }

  /** 予算に使える勘定科目 (損益科目のうち、集計行でないもの)。 */
  async listAccounts() {
    const accounts = await this.master.listAccounts();

    return accounts
      .filter((a) => a.accountType === Codes.TypeRevenue || a.accountType === Codes.TypeExpense)
      .map((a) => ({
        accountCode: a.accountCode,
        accountName: a.accountName,
        accountType: a.accountType,
        costBehavior: a.costBehavior,
        costBehaviorName: Codes.CostBehaviorName(a.costBehavior),
        isRevenue: a.accountType === Codes.TypeRevenue,
      }));
  }

  /** 新規予算の初期値。 */
  createNew(fiscalYear, deptCode = Codes.DeptCommon) {
    return {
      budgetId: 0,
      fiscalYear,
      deptCode,
      deptName: null,
      title: `${fiscalYear}年度 予算`,
      status: Codes.BudgetDraft,
      statusName: Codes.BudgetStatusName(Codes.BudgetDraft),
      isFixed: false,
      isEditable: true,
      totalAmount: 0,
      remarks: null,
      rowVer: null,
      lines: [],
      revenueTotal: 0,
      expenseTotal: 0,
      profitTotal: 0,
    };
  }

  /*============================================================
   * 登録・更新
   *==========================================================*/

  validate(b) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    const lines = b.lines ?? [];

    if (!String(b.title ?? '').trim()) err('名称', '予算の名称を入力してください。');
    if (!String(b.deptCode ?? '').trim()) err('部門', '部門を選んでください。');

    const seen = new Set();
    const dup = new Set();
    for (const l of lines) {
      const code = String(l.accountCode ?? '').toUpperCase();
      if (seen.has(code)) dup.add(l.accountCode);
      seen.add(code);
    }
    if (dup.size > 0) err('明細', `同じ勘定科目が重複しています : ${[...dup].join(', ')}`);

    if (lines.some((l) => (l.months ?? []).some((m) => Number(m) < 0))) {
      err('金額', '予算にマイナスは入力できません。');
    }

    if (lines.length === 0) warn('明細', '明細が 1 行もありません。');

    if (lines.some((l) => sum(l.months) === 0)) {
      warn('明細', '金額がすべて 0 円の行があります。');
    }

    return issues;
  }

  async save(actor, b) {
    requirePermission(actor);

    const errors = this.validate(b).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    const lines = (b.lines ?? []).map((l) => ({
      accountCode: l.accountCode,
      months: normalizeMonths(l.months),
      remarks: trim(l.remarks),
    }));
    for (const l of lines) l.totalAmount = sum(l.months);

    const totalAmount = lines.reduce((s, l) => s + l.totalAmount, 0);

    const budgetId = await this.db.transaction(async (tx) => {
      const ps = {
        Year: int(b.fiscalYear), Dept: b.deptCode, Title: String(b.title).trim(),
        Total: totalAmount, Remarks: trim(b.remarks), User: actor.userId,
      };

      let id = int(b.budgetId);

      if (!id) {
        const dup = int(await tx.scalar(
          'SELECT COUNT(*) FROM dbo.t_budget WHERE FiscalYear = @Year AND DeptCode = @Dept;',
          { Year: ps.Year, Dept: ps.Dept }));

        if (dup > 0) {
          throw new BusinessError(`${ps.Year}年度のこの部門の予算は既に作られています。`);
        }

        id = int(await tx.scalar(`
INSERT INTO dbo.t_budget
 (FiscalYear, DeptCode, Title, Status, TotalAmount, Remarks, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.BudgetId
VALUES (@Year, @Dept, @Title, @Status, @Total, @Remarks, @User, @User);`,
          { ...ps, Status: Codes.BudgetDraft }));

        await auditTx(tx, actor, 'BUDGET_CREATED', id, ps.Title);
      } else {
        const cur = await tx.first(
          'SELECT Status, RowVer FROM dbo.t_budget WITH (UPDLOCK) WHERE BudgetId = @Id;', { Id: id });

        if (!cur) throw new BusinessError('対象の予算が見つかりません。');
        if (text(cur.Status) === Codes.BudgetFixed) {
          throw new BusinessError('確定した予算は編集できません。先に確定を解除してください。');
        }
        if (b.rowVer && !sameRowVer(cur.RowVer, b.rowVer)) {
          throw new BusinessError('他の利用者がこの予算を更新しました。画面を再表示してからやり直してください。');
        }

        await tx.execute(`
UPDATE dbo.t_budget
SET FiscalYear = @Year, DeptCode = @Dept, Title = @Title, TotalAmount = @Total, Remarks = @Remarks,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE BudgetId = @Id;`, { ...ps, Id: id });

        await tx.execute('DELETE FROM dbo.t_budget_line WHERE BudgetId = @Id;', { Id: id });
        await auditTx(tx, actor, 'BUDGET_UPDATED', id, ps.Title);
      }

      for (const l of lines) {
        const p = { Id: id, Code: l.accountCode, Total: l.totalAmount, Remarks: l.remarks };
        for (let i = 0; i < 12; i++) p[`M${String(i + 1).padStart(2, '0')}`] = l.months[i];

        await tx.execute(`
INSERT INTO dbo.t_budget_line
 (BudgetId, AccountCode, M01, M02, M03, M04, M05, M06, M07, M08, M09, M10, M11, M12,
  TotalAmount, Remarks)
VALUES (@Id, @Code, @M01, @M02, @M03, @M04, @M05, @M06, @M07, @M08, @M09, @M10, @M11, @M12,
        @Total, @Remarks);`, p);
      }

      return id;
    });

    return this.get(budgetId);
  }

  /** 予算を確定する。以後は編集できない。 */
  async fix(actor, budgetId) {
    requirePermission(actor);

    await this.db.transaction(async (tx) => {
      const cur = await loadForUpdate(tx, budgetId);
      if (cur.status === Codes.BudgetFixed) {
        throw new BusinessError('この予算は既に確定しています。');
      }

      const lines = int(await tx.scalar(
        'SELECT COUNT(*) FROM dbo.t_budget_line WHERE BudgetId = @Id;', { Id: budgetId }));

      if (lines === 0) throw new BusinessError('明細のない予算は確定できません。');

      await tx.execute(`
UPDATE dbo.t_budget
SET Status = @Status, FixedAt = SYSDATETIME(), FixedByUserId = @User,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE BudgetId = @Id;`,
        { Id: budgetId, Status: Codes.BudgetFixed, User: actor.userId });

      await auditTx(tx, actor, 'BUDGET_FIXED', budgetId, cur.title);
    });

    return this.get(budgetId);
  }

  /** 確定を解除する。組み替えの記録が残るよう理由を必須にする。 */
  async unfix(actor, budgetId, reason) {
    requirePermission(actor);

    if (!String(reason ?? '').trim()) {
      throw new BusinessError('確定を解除する理由を入力してください。');
    }

    await this.db.transaction(async (tx) => {
      const cur = await loadForUpdate(tx, budgetId);
      if (cur.status !== Codes.BudgetFixed) {
        throw new BusinessError('この予算は確定していません。');
      }

      await tx.execute(`
UPDATE dbo.t_budget
SET Status = @Status, FixedAt = NULL, FixedByUserId = NULL,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE BudgetId = @Id;`,
        { Id: budgetId, Status: Codes.BudgetDraft, User: actor.userId });

      await auditTx(tx, actor, 'BUDGET_UNFIXED', budgetId,
        `${cur.title} 理由: ${String(reason).trim()}`);
    });

    return this.get(budgetId);
  }

  async delete(actor, budgetId) {
    requirePermission(actor);

    await this.db.transaction(async (tx) => {
      const cur = await loadForUpdate(tx, budgetId);
      if (cur.status === Codes.BudgetFixed) {
        throw new BusinessError('確定した予算は削除できません。先に確定を解除してください。');
      }

      await tx.execute('DELETE FROM dbo.t_budget WHERE BudgetId = @Id;', { Id: budgetId });
      await auditTx(tx, actor, 'BUDGET_DELETED', budgetId, cur.title);
    });
  }

  /**
   * 前年度の予算を複製して、指定した年度の予算を作る。
   * 増減率 (%) を渡すと、その分だけ金額を増減させる。
   */
  async copyFrom(actor, sourceBudgetId, newFiscalYear, changeRate = 0) {
    requirePermission(actor);

    const source = await this.get(sourceBudgetId);
    if (!source) throw new BusinessError('複製元の予算が見つかりません。');

    const rate = Number(changeRate) || 0;
    const factor = 1 + rate / 100;
    if (factor < 0) {
      throw new BusinessError('増減率が小さすぎます (金額がマイナスになります)。');
    }

    const sign = rate > 0 ? '+' : '';

    const copy = {
      budgetId: 0,
      fiscalYear: newFiscalYear,
      deptCode: source.deptCode,
      title: `${newFiscalYear}年度 ${source.deptName ?? ''}予算`.replace('  ', ' '),
      remarks: `${source.fiscalYear}年度の予算から複製 (増減 ${sign}${rate}%)`,
      // 月ごとの形 (季節性) はそのまま残し、金額だけを増減させる
      lines: source.lines.map((l) => ({
        accountCode: l.accountCode,
        months: l.months.map((m) => Math.floor(m * factor)),
        remarks: l.remarks,
      })),
    };

    return this.save(actor, copy);
  }
}

/*============================================================
 * 共通
 *==========================================================*/

/** 12 か月の配列に揃える。足りない分は 0、多い分は捨てる。 */
function normalizeMonths(months) {
  const out = new Array(12).fill(0);
  const src = Array.isArray(months) ? months : [];
  for (let i = 0; i < 12; i++) out[i] = Math.round(Number(src[i]) || 0);
  return out;
}

function sum(months) {
  return (Array.isArray(months) ? months : []).reduce((s, m) => s + (Number(m) || 0), 0);
}

async function loadForUpdate(tx, budgetId) {
  const row = await tx.first(
    'SELECT Title, Status FROM dbo.t_budget WITH (UPDLOCK) WHERE BudgetId = @Id;', { Id: budgetId });

  if (!row) throw new BusinessError('対象の予算が見つかりません。');
  return { title: text(row.Title), status: text(row.Status) };
}

/** 予算は部門長・経理・役員・管理者が扱える。 */
export function requirePermission(actor) {
  if (canEditBudget(actor)) return;
  throw new BusinessError('予算の登録・変更は部門長・経理・役員・システム管理者だけが行えます。');
}

export function canEditBudget(actor) {
  return [Codes.RoleManager, Codes.RoleAccounting, Codes.RoleExecutive, Codes.RoleAdmin]
    .includes(actor.roleCode);
}

async function auditTx(tx, actor, eventType, budgetId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'BUDGET', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(budgetId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function trim(s) {
  const t = String(s ?? '').trim();
  return t || null;
}
