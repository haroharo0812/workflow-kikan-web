/**
 * 共通費の配賦。C# 版の AllocationService に対応する。
 *
 * 工事が付いていない共通費を、決めた基準 (直接原価・工数・実行予算・均等) で
 * 工事へ配り、未成工事支出金へ振り替える。
 */

import { bool, dateTime, int, intOrNull, num, str, text, today } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { endOfMonth, startOfMonth } from '../lib/dates.js';
import { BusinessError } from '../lib/errors.js';
import { createJournal, postJournal, reverseJournal } from './journal.js';

function shapeRule(r) {
  const basisType = text(r.BasisType);
  return {
    ruleCode: text(r.RuleCode),
    ruleName: text(r.RuleName),
    sourceAccount: text(r.SourceAccount),
    sourceAccountName: str(r.SourceAccountName),
    targetAccount: text(r.TargetAccount),
    targetAccountName: str(r.TargetAccountName),
    basisType,
    basisTypeName: Codes.BasisTypeName(basisType),
    targetStatus: str(r.TargetStatus),
    description: str(r.Description),
    displayOrder: int(r.DisplayOrder),
    isActive: bool(r.IsActive),
  };
}

export class AllocationService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  /*--- 配賦基準 ---*/

  async listRules(activeOnly = true) {
    const rows = await this.db.query(`
SELECT r.RuleCode, r.RuleName, r.SourceAccount, sa.AccountName AS SourceAccountName,
       r.TargetAccount, ta.AccountName AS TargetAccountName, r.BasisType, r.TargetStatus,
       r.Description, r.DisplayOrder, r.IsActive
FROM dbo.m_allocation_rule r
INNER JOIN dbo.m_account sa ON sa.AccountCode = r.SourceAccount
INNER JOIN dbo.m_account ta ON ta.AccountCode = r.TargetAccount
WHERE (@ActiveOnly = 0 OR r.IsActive = 1)
ORDER BY r.DisplayOrder, r.RuleCode;`, { ActiveOnly: activeOnly ? 1 : 0 });
    return rows.map(shapeRule);
  }

  async getRule(ruleCode) {
    return (await this.listRules(false)).find((r) => r.ruleCode === ruleCode) ?? null;
  }

  /*--- 配賦の計算 ---*/

  /**
   * 指定した年月の配賦を計算する (登録はしない)。
   * 配賦元の発生額と、対象工事ごとの基準値・配賦額を返す。
   */
  async calculate(ruleCode, periodYm) {
    const rule = await this.getRule(ruleCode);
    if (!rule) throw new BusinessError(`配賦基準 '${ruleCode}' が見つかりません。`);

    const { from, to } = monthRange(periodYm);

    // 配賦元 : その月に発生した共通費 (工事が付いていないもの)
    const source = num(await this.db.scalar(`
SELECT ISNULL(SUM(CASE WHEN l.DrCr = N'D' THEN l.Amount ELSE -l.Amount END), 0) AS n
FROM dbo.t_journal_line l
INNER JOIN dbo.t_journal j ON j.JournalId = l.JournalId
WHERE l.AccountCode = @Account AND l.ProjectId IS NULL
  AND j.Status = N'POSTED' AND j.JournalDate BETWEEN @From AND @To;`,
      { Account: rule.sourceAccount, From: from, To: to }));

    let targets = await this.#loadBasis(rule, from, to);

    const result = {
      allocationId: 0,
      ruleCode: rule.ruleCode,
      ruleName: rule.ruleName,
      periodYm,
      periodText: periodText(periodYm),
      sourceAmount: source,
      projectCount: targets.length,
      journalId: null,
      status: Codes.AllocDraft,
      statusName: '未実行',
      lines: [],
    };

    if (source <= 0 || targets.length === 0) return result;

    let totalBasis = targets.reduce((s, t) => s + t.basis, 0);

    // 基準値がすべて 0 のときは均等に配る
    if (totalBasis <= 0) {
      totalBasis = targets.length;
      targets = targets.map((t) => ({ ...t, basis: 1 }));
    }

    let assigned = 0;
    for (const t of targets) {
      const ratio = t.basis / totalBasis;
      const amount = roundAway(source * ratio);

      result.lines.push({
        allocationLineId: 0,
        projectId: t.projectId,
        projectCode: t.code,
        projectName: t.name,
        basisValue: t.basis,
        ratio,
        ratioPercent: round2(ratio * 100),
        amount,
      });
      assigned += amount;
    }

    // 端数は基準値が最大の工事に寄せて、合計を発生額に一致させる
    const diff = source - assigned;
    if (diff !== 0 && result.lines.length > 0) {
      const target = [...result.lines]
        .sort((a, b) => (b.basisValue - a.basisValue) || (a.projectId - b.projectId))[0];
      target.amount += diff;
    }

    return result;
  }

  /** 配賦基準ごとの、工事別の基準値。 */
  async #loadBasis(rule, from, to) {
    const status = rule.targetStatus || Codes.PjActive;

    const map = (rows) => rows.map((r) => ({
      projectId: int(r.ProjectId),
      code: text(r.ProjectCode),
      name: text(r.ProjectName),
      basis: num(r.Basis),
    }));

    if (rule.basisType === Codes.BasisLabor) {
      return map(await this.db.query(`
SELECT p.ProjectId, p.ProjectCode, p.ProjectName, ISNULL(SUM(l.Hours), 0) AS Basis
FROM dbo.m_project p
LEFT JOIN dbo.t_project_labor l ON l.ProjectId = p.ProjectId AND l.WorkDate BETWEEN @From AND @To
WHERE p.Status = @Status AND p.IsActive = 1
GROUP BY p.ProjectId, p.ProjectCode, p.ProjectName
ORDER BY p.ProjectCode;`, { From: from, To: to, Status: status }));
    }

    if (rule.basisType === Codes.BasisBudget) {
      return map(await this.db.query(`
SELECT p.ProjectId, p.ProjectCode, p.ProjectName, ISNULL(b.NetAmount, 0) AS Basis
FROM dbo.m_project p
LEFT JOIN dbo.t_project_budget b ON b.ProjectId = p.ProjectId AND b.IsCurrent = 1
WHERE p.Status = @Status AND p.IsActive = 1
ORDER BY p.ProjectCode;`, { Status: status }));
    }

    if (rule.basisType === Codes.BasisEqual) {
      return map(await this.db.query(`
SELECT p.ProjectId, p.ProjectCode, p.ProjectName, CAST(1 AS DECIMAL(18,2)) AS Basis
FROM dbo.m_project p
WHERE p.Status = @Status AND p.IsActive = 1
ORDER BY p.ProjectCode;`, { Status: status }));
    }

    // 既定 : 直接原価の比
    return map(await this.db.query(`
SELECT p.ProjectId, p.ProjectCode, p.ProjectName,
       ISNULL(SUM(CASE WHEN l.DrCr = N'D' THEN l.Amount ELSE -l.Amount END), 0) AS Basis
FROM dbo.m_project p
LEFT JOIN dbo.t_journal_line l ON l.ProjectId = p.ProjectId
LEFT JOIN dbo.t_journal j ON j.JournalId = l.JournalId AND j.Status = N'POSTED'
    AND j.JournalDate BETWEEN @From AND @To
LEFT JOIN dbo.m_account a ON a.AccountCode = l.AccountCode AND a.IsProjectCost = 1
WHERE p.Status = @Status AND p.IsActive = 1
GROUP BY p.ProjectId, p.ProjectCode, p.ProjectName
ORDER BY p.ProjectCode;`, { From: from, To: to, Status: status }));
  }

  /*--- 配賦の実行 ---*/

  /**
   * 配賦を確定して仕訳を起こす。
   *   借) 未成工事支出金 (工事別) / 貸) 配賦元の共通費
   */
  async execute(actor, allocation, journalDate, post = true) {
    if (!actor.isAccountingStaff) {
      throw new BusinessError('配賦の実行は経理・システム管理者だけが実行できます。');
    }
    if (allocation.lines.length === 0) throw new BusinessError('配賦先の工事がありません。');
    if (allocation.sourceAmount <= 0) throw new BusinessError('配賦する金額がありません。');

    const rule = await this.getRule(allocation.ruleCode);
    if (!rule) throw new BusinessError(`配賦基準 '${allocation.ruleCode}' が見つかりません。`);

    const id = await this.db.transaction(async (tx) => {
      const duplicated = await tx.scalar(`
SELECT 1 AS x FROM dbo.t_allocation
WHERE RuleCode = @Rule AND PeriodYm = @Period AND Status <> @Canceled;`, {
        Rule: allocation.ruleCode, Period: allocation.periodYm, Canceled: Codes.AllocCanceled,
      });

      if (duplicated !== null && duplicated !== undefined) {
        throw new BusinessError(
          `${periodText(allocation.periodYm)} の「${rule.ruleName}」は既に配賦済みです。`
          + '取り消してからやり直してください。');
      }

      const lines = [];
      for (const line of allocation.lines.filter((l) => l.amount !== 0)) {
        const dept = text(await tx.scalar(
          'SELECT DeptCode FROM dbo.m_project WHERE ProjectId = @Id;', { Id: line.projectId }))
          || Codes.DeptCommon;

        lines.push({
          drCr: Codes.Debit, accountCode: rule.targetAccount, deptCode: dept,
          projectId: line.projectId, amount: line.amount, taxAmount: 0,
          description: `${line.projectCode} へ配賦 (${round2(line.ratio * 100)}%)`,
        });
      }

      lines.push({
        drCr: Codes.Credit, accountCode: rule.sourceAccount, deptCode: Codes.DeptCommon,
        amount: allocation.sourceAmount, taxAmount: 0, description: rule.ruleName,
      });

      const journalId = await createJournal(tx, actor, {
        journalDate,
        journalType: Codes.JnlTransfer,
        description: `配賦 ${rule.ruleName} (${periodText(allocation.periodYm)})`,
        status: Codes.JnlDraft,
        sourceType: 'ALLOCATION',
        sourceId: null,
        taxCalcMode: 'LINE',
        taxAdjustment: 0,
        lines,
      });

      if (post) await postJournal(tx, actor, journalId);

      // C# 版・Java 版と同じく不具合を修正: t_allocation には (RuleCode, PeriodYm) の一意制約 UQ_t_allocation があるため、
      // 取り消した月に同じ配賦基準で再実行すると INSERT が一意制約違反で失敗していた。
      // スキーマは変えずに、取り消し済みの行があればその行を新しい内容で使い直す
      // (取り消した仕訳と赤伝は t_journal に残り、監査ログにも記録する)。
      const canceled = await tx.scalar(`
SELECT AllocationId FROM dbo.t_allocation WITH (UPDLOCK)
WHERE RuleCode = @Rule AND PeriodYm = @Period AND Status = @Canceled;`, {
        Rule: allocation.ruleCode, Period: allocation.periodYm, Canceled: Codes.AllocCanceled,
      });

      let allocationId;
      if (canceled !== null && canceled !== undefined) {
        allocationId = int(canceled);
        await tx.execute('DELETE FROM dbo.t_allocation_line WHERE AllocationId = @Id;', { Id: allocationId });
        await tx.execute(`
UPDATE dbo.t_allocation
SET SourceAmount = @Amount, ProjectCount = @Count, JournalId = @Journal, Status = @Status,
    CreatedAt = SYSDATETIME(), CreatedByUserId = @User
WHERE AllocationId = @Id;`, {
          Id: allocationId, Amount: allocation.sourceAmount, Count: allocation.lines.length,
          Journal: journalId, Status: Codes.AllocPosted, User: actor.userId,
        });
        await auditTx(tx, actor, 'ALLOCATION_REEXECUTED', allocationId,
          `${rule.ruleName} ${periodText(allocation.periodYm)} : 取消済みの配賦を使い直して再実行`);
      } else {
        allocationId = int(await tx.scalar(`
INSERT INTO dbo.t_allocation
 (RuleCode, PeriodYm, SourceAmount, ProjectCount, JournalId, Status, CreatedByUserId)
OUTPUT INSERTED.AllocationId
VALUES (@Rule, @Period, @Amount, @Count, @Journal, @Status, @User);`, {
          Rule: allocation.ruleCode, Period: allocation.periodYm,
          Amount: allocation.sourceAmount, Count: allocation.lines.length,
          Journal: journalId, Status: Codes.AllocPosted, User: actor.userId,
        }));
      }

      for (const line of allocation.lines) {
        await tx.execute(`
INSERT INTO dbo.t_allocation_line (AllocationId, ProjectId, BasisValue, Ratio, Amount)
VALUES (@Id, @Project, @Basis, @Ratio, @Amount);`, {
          Id: allocationId, Project: line.projectId,
          Basis: line.basisValue, Ratio: line.ratio, Amount: line.amount,
        });
      }

      await auditTx(tx, actor, 'ALLOCATION_EXECUTED', allocationId,
        `${rule.ruleName} ${periodText(allocation.periodYm)} `
        + `${yen(allocation.sourceAmount)}円 → ${allocation.lines.length}件`);

      return allocationId;
    });

    return (await this.listHistory(allocation.periodYm)).find((a) => a.allocationId === id) ?? null;
  }

  /** 配賦を取り消す (赤伝を起こす)。 */
  async cancel(actor, allocationId, reason) {
    if (!actor.isAccountingStaff) {
      throw new BusinessError('配賦の取消は経理・システム管理者だけが実行できます。');
    }
    if (!String(reason ?? '').trim()) throw new BusinessError('取り消す理由を入力してください。');

    await this.db.transaction(async (tx) => {
      const a = await tx.first(`
SELECT RuleCode, PeriodYm, Status, JournalId
FROM dbo.t_allocation WITH (UPDLOCK) WHERE AllocationId = @Id;`, { Id: allocationId });
      if (!a) throw new BusinessError('対象の配賦が見つかりません。');

      if (text(a.Status) === Codes.AllocCanceled) {
        throw new BusinessError('この配賦は既に取り消されています。');
      }

      const journalId = intOrNull(a.JournalId);
      if (journalId) {
        await reverseJournal(tx, actor, journalId, today(), `配賦の取消 : ${String(reason).trim()}`);
      }

      await tx.execute('UPDATE dbo.t_allocation SET Status = @Status WHERE AllocationId = @Id;',
        { Id: allocationId, Status: Codes.AllocCanceled });

      await auditTx(tx, actor, 'ALLOCATION_CANCELED', allocationId,
        `${text(a.RuleCode)} ${text(a.PeriodYm)} : ${String(reason).trim()}`);
    });
  }

  /** 配賦の実行履歴。 */
  async listHistory(periodYm = null) {
    const rows = await this.db.query(`
SELECT a.AllocationId, a.RuleCode, r.RuleName, a.PeriodYm, a.SourceAmount, a.ProjectCount,
       a.JournalId, j.JournalNo, a.Status, a.CreatedAt, a.CreatedByUserId
FROM dbo.t_allocation a
INNER JOIN dbo.m_allocation_rule r ON r.RuleCode = a.RuleCode
LEFT JOIN dbo.t_journal j ON j.JournalId = a.JournalId
WHERE (@Period IS NULL OR a.PeriodYm = @Period)
ORDER BY a.PeriodYm DESC, r.DisplayOrder;`, { Period: periodYm || null });

    return rows.map((r) => {
      const status = text(r.Status);
      const period = text(r.PeriodYm);
      return {
        allocationId: int(r.AllocationId),
        ruleCode: text(r.RuleCode),
        ruleName: str(r.RuleName),
        periodYm: period,
        periodText: periodText(period),
        sourceAmount: num(r.SourceAmount),
        projectCount: int(r.ProjectCount),
        journalId: intOrNull(r.JournalId),
        journalNo: str(r.JournalNo),
        status,
        statusName: status === Codes.AllocPosted ? '計上済'
          : status === Codes.AllocCanceled ? '取消' : '未実行',
        createdAt: dateTime(r.CreatedAt),
        createdByUserId: int(r.CreatedByUserId),
        lines: [],
      };
    });
  }

  async listLines(allocationId) {
    const rows = await this.db.query(`
SELECT l.AllocationLineId, l.AllocationId, l.ProjectId, p.ProjectCode, p.ProjectName,
       l.BasisValue, l.Ratio, l.Amount
FROM dbo.t_allocation_line l
INNER JOIN dbo.m_project p ON p.ProjectId = l.ProjectId
WHERE l.AllocationId = @Id
ORDER BY l.Amount DESC;`, { Id: allocationId });

    return rows.map((r) => {
      const ratio = num(r.Ratio);
      return {
        allocationLineId: int(r.AllocationLineId),
        allocationId: int(r.AllocationId),
        projectId: int(r.ProjectId),
        projectCode: str(r.ProjectCode),
        projectName: str(r.ProjectName),
        basisValue: num(r.BasisValue),
        ratio,
        ratioPercent: round2(ratio * 100),
        amount: num(r.Amount),
      };
    });
  }
}

/*--- 補助 ---*/

function monthRange(periodYm) {
  const s = String(periodYm ?? '');
  if (s.length !== 6 || !/^\d{6}$/.test(s)) {
    throw new BusinessError(`年月の指定が正しくありません : ${periodYm}`);
  }
  const first = `${s.slice(0, 4)}-${s.slice(4)}-01`;
  return { from: startOfMonth(first), to: endOfMonth(first) };
}

function periodText(periodYm) {
  const s = String(periodYm ?? '');
  return s.length === 6 ? `${s.slice(0, 4)}年${s.slice(4)}月` : s;
}

async function auditTx(tx, actor, eventType, allocationId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'ALLOCATION', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(allocationId), Detail: detail ? String(detail).slice(0, 2000) : null,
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
