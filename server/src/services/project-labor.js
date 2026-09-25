/**
 * 工数。C# 版の ProjectLaborService に対応する。
 *
 * 誰がどの工事に何時間かかったかを記録し、月ごとに労務費として
 * 未成工事支出金へ振り替える (給与そのものは別途計上されている前提)。
 */

import { dateOnly, dateTime, int, intOrNull, num, str, text, today } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { createJournal, postJournal } from './journal.js';

const SELECT = `
SELECT l.LaborId, l.ProjectId, p.ProjectCode, p.ProjectName, l.UserId, u.UserName,
       l.WorkDate, l.Hours, l.HourlyRate, l.Amount, l.WorkType, l.Description,
       l.JournalId, l.CreatedAt, l.CreatedByUserId
FROM dbo.t_project_labor l
INNER JOIN dbo.m_project p ON p.ProjectId = l.ProjectId
INNER JOIN dbo.m_user u ON u.UserId = l.UserId`;

function shape(r) {
  return {
    laborId: int(r.LaborId),
    projectId: int(r.ProjectId),
    projectCode: str(r.ProjectCode),
    projectName: str(r.ProjectName),
    userId: int(r.UserId),
    userName: str(r.UserName),
    workDate: dateOnly(r.WorkDate),
    hours: num(r.Hours),
    hourlyRate: num(r.HourlyRate),
    amount: num(r.Amount),
    workType: str(r.WorkType),
    description: str(r.Description),
    journalId: intOrNull(r.JournalId),
    isTransferred: intOrNull(r.JournalId) !== null,
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
  };
}

export class ProjectLaborService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  async search(from, to, projectId = null, userId = null) {
    const rows = await this.db.query(`${SELECT}
WHERE l.WorkDate BETWEEN @From AND @To
  AND (@Project IS NULL OR l.ProjectId = @Project)
  AND (@User IS NULL OR l.UserId = @User)
ORDER BY l.WorkDate DESC, u.UserName, p.ProjectCode;`, {
      From: from, To: to, Project: projectId ?? null, User: userId ?? null,
    });
    return rows.map(shape);
  }

  async get(laborId) {
    const row = await this.db.first(`${SELECT} WHERE l.LaborId = @Id;`, { Id: laborId });
    return row ? shape(row) : null;
  }

  /** 既定の時間単価。設定が無ければシステム設定の値を使う。 */
  async defaultHourlyRate() {
    const v = Number(await this.master.getConfig(Codes.CfgProjectDefaultRate, '3500'));
    return Number.isFinite(v) ? v : 3500;
  }

  async validate(l) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    if (!l.projectId) err('工事', '工事を選択してください。');
    if (!l.userId) err('作業者', '作業者を選択してください。');
    if (l.hours <= 0 || l.hours > 24) {
      err('作業時間', '作業時間は 0 より大きく 24 時間以内で入力してください。');
    }
    if (l.hourlyRate < 0) err('時間単価', '時間単価に負の値は入力できません。');
    if (l.workDate > today()) warn('作業日', '未来の日付が入力されています。');

    // 同じ人・同じ日で 24 時間を超えていないか
    const already = num(await this.db.scalar(`
SELECT ISNULL(SUM(Hours), 0) AS n FROM dbo.t_project_labor
WHERE UserId = @User AND WorkDate = @Date AND LaborId <> @Id;`,
      { User: l.userId, Date: l.workDate, Id: l.laborId ?? 0 }));

    if (already + l.hours > 24) {
      warn('作業時間',
        `同じ日の合計が ${round2(already + l.hours)} 時間になります。入力内容を確認してください。`);
    }

    return issues;
  }

  async save(actor, l) {
    const errors = (await this.validate(l)).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    const amount = roundAway(Number(l.hours) * Number(l.hourlyRate));

    const id = await this.db.transaction(async (tx) => {
      const status = text(await tx.scalar(
        'SELECT Status FROM dbo.m_project WHERE ProjectId = @Id;', { Id: l.projectId }));
      if (!status) throw new BusinessError('対象の工事が見つかりません。');

      if (status === Codes.PjClosed || status === Codes.PjCanceled) {
        throw new BusinessError(
          `ステータスが「${Codes.ProjectStatusName(status)}」の工事には工数を入力できません。`);
      }

      if (!l.laborId) {
        const laborId = int(await tx.scalar(`
INSERT INTO dbo.t_project_labor
 (ProjectId, UserId, WorkDate, Hours, HourlyRate, Amount, WorkType, Description, CreatedByUserId)
OUTPUT INSERTED.LaborId
VALUES (@Project, @User, @Date, @Hours, @Rate, @Amount, @Type, @Desc, @Actor);`, {
          Project: l.projectId, User: l.userId, Date: l.workDate,
          Hours: l.hours, Rate: l.hourlyRate, Amount: amount,
          Type: l.workType || null, Desc: l.description || null, Actor: actor.userId,
        }));

        await auditTx(tx, actor, 'LABOR_CREATED', laborId,
          `${l.workDate} ${round2(l.hours)}h ${yen(amount)}円`);
        return laborId;
      }

      const journalId = intOrNull(await tx.scalar(
        'SELECT JournalId FROM dbo.t_project_labor WITH (UPDLOCK) WHERE LaborId = @Id;',
        { Id: l.laborId }));
      if (journalId !== null) throw new BusinessError('労務費として振替済みの工数は編集できません。');

      await tx.execute(`
UPDATE dbo.t_project_labor
SET ProjectId = @Project, UserId = @User, WorkDate = @Date, Hours = @Hours,
    HourlyRate = @Rate, Amount = @Amount, WorkType = @Type, Description = @Desc
WHERE LaborId = @Id;`, {
        Id: l.laborId, Project: l.projectId, User: l.userId, Date: l.workDate,
        Hours: l.hours, Rate: l.hourlyRate, Amount: amount,
        Type: l.workType || null, Desc: l.description || null,
      });

      await auditTx(tx, actor, 'LABOR_UPDATED', l.laborId, `${l.workDate} ${round2(l.hours)}h`);
      return l.laborId;
    });

    return this.get(id);
  }

  async delete(actor, laborId) {
    await this.db.transaction(async (tx) => {
      const journalId = intOrNull(await tx.scalar(
        'SELECT JournalId FROM dbo.t_project_labor WITH (UPDLOCK) WHERE LaborId = @Id;', { Id: laborId }));
      if (journalId !== null) throw new BusinessError('労務費として振替済みの工数は削除できません。');

      await tx.execute('DELETE FROM dbo.t_project_labor WHERE LaborId = @Id;', { Id: laborId });
      await auditTx(tx, actor, 'LABOR_DELETED', laborId, null);
    });
  }

  /*--- 労務費の振替 ---*/

  /** 指定した年月で、まだ振り替えていない工数の合計 (工事ごと)。 */
  async pendingTransfers(periodYm) {
    const rows = await this.db.query(`
SELECT l.ProjectId, p.ProjectCode, p.ProjectName, SUM(l.Hours) AS Hours, SUM(l.Amount) AS Amount
FROM dbo.t_project_labor l
INNER JOIN dbo.m_project p ON p.ProjectId = l.ProjectId
WHERE l.JournalId IS NULL AND FORMAT(l.WorkDate, 'yyyyMM') = @Period
GROUP BY l.ProjectId, p.ProjectCode, p.ProjectName
ORDER BY p.ProjectCode;`, { Period: periodYm });

    return rows.map((r) => ({
      projectId: int(r.ProjectId),
      projectCode: text(r.ProjectCode),
      projectName: text(r.ProjectName),
      hours: num(r.Hours),
      amount: num(r.Amount),
    }));
  }

  /**
   * 工数を労務費として振り替える。
   *   借) 未成工事支出金 (工事別) / 貸) 給料手当
   */
  async transferLabor(actor, periodYm, journalDate, post = true) {
    if (!actor.isAccountingStaff) {
      throw new BusinessError('労務費の振替は経理・システム管理者だけが実行できます。');
    }

    const pending = await this.pendingTransfers(periodYm);
    if (pending.length === 0) throw new BusinessError(`${periodYm} に振り替える工数がありません。`);

    const wip = await this.master.getConfig(Codes.CfgAccProjectWip, '1310');
    const source = await this.master.getConfig(Codes.CfgAccLaborTransfer, '6120');

    return this.db.transaction(async (tx) => {
      const lines = [];
      let total = 0;

      for (const p of pending) {
        if (p.amount <= 0) continue;

        const dept = text(await tx.scalar(
          'SELECT DeptCode FROM dbo.m_project WHERE ProjectId = @Id;', { Id: p.projectId }))
          || Codes.DeptCommon;

        lines.push({
          drCr: Codes.Debit, accountCode: wip, deptCode: dept, projectId: p.projectId,
          amount: p.amount, taxAmount: 0,
          description: `${p.projectCode} 労務費 ${round2(p.hours)}h`,
        });
        total += p.amount;
      }

      if (total <= 0) throw new BusinessError('振り替える金額がありません。');

      lines.push({
        drCr: Codes.Credit, accountCode: source, deptCode: Codes.DeptCommon,
        amount: total, taxAmount: 0, description: '労務費の振替',
      });

      const journalId = await createJournal(tx, actor, {
        journalDate,
        journalType: Codes.JnlTransfer,
        description: `労務費の工事振替 (${periodYm.slice(0, 4)}年${periodYm.slice(4)}月)`,
        status: Codes.JnlDraft,
        sourceType: 'LABOR',
        sourceId: null,
        taxCalcMode: 'LINE',
        taxAdjustment: 0,
        lines,
      });

      if (post) await postJournal(tx, actor, journalId);

      const updated = await tx.execute(`
UPDATE dbo.t_project_labor SET JournalId = @Journal
WHERE JournalId IS NULL AND FORMAT(WorkDate, 'yyyyMM') = @Period;`,
        { Journal: journalId, Period: periodYm });

      await auditTx(tx, actor, 'LABOR_TRANSFERRED', null,
        `${periodYm} ${updated} 件 / ${yen(total)}円 を振替`);

      return { journalId, count: updated, total };
    });
  }
}

async function auditTx(tx, actor, eventType, laborId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'LABOR', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: laborId === null || laborId === undefined ? null : String(laborId),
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
