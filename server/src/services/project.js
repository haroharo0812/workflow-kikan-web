/**
 * 工事の管理。C# 版の ProjectService に対応する。
 *
 *   工事マスタ → 実行予算 (版管理) → 施工 → 出来高査定 → 完成 → 完成工事振替
 *
 * 原価は仕訳の ProjectId に集める。発注の検収・経費精算・工数の振替・配賦が
 * すべて未成工事支出金に積み上がり、完成したときに完成工事原価へ振り替える。
 */

import { bool, buf, dateOnly, dateTime, int, intOrNull, num, str, text, today } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { addMonths } from '../lib/dates.js';
import { BusinessError } from '../lib/errors.js';
import { createJournal, postJournal, reverseJournal } from './journal.js';

const SELECT = `
SELECT p.ProjectId, p.ProjectCode, p.ProjectName, p.ProjectKana, p.PartnerCode, pt.PartnerName,
       p.DeptCode, d.DeptName, p.ManagerUserId, mu.UserName AS ManagerName, p.SiteAddress,
       p.ContractAmount, p.ContractDate, p.StartDate, p.EndDate, p.ActualEndDate,
       p.RecognitionMethod, p.IsJv, p.JvShareRate, p.IsSponsor, p.Status,
       p.TransferJournalId, j.JournalNo AS TransferJournalNo, p.Remarks, p.IsActive,
       p.CreatedAt, p.CreatedByUserId, p.UpdatedAt, p.UpdatedByUserId, p.RowVer
FROM dbo.m_project p
INNER JOIN dbo.m_partner pt ON pt.PartnerCode = p.PartnerCode
INNER JOIN dbo.m_department d ON d.DeptCode = p.DeptCode
LEFT JOIN dbo.m_user mu ON mu.UserId = p.ManagerUserId
LEFT JOIN dbo.t_journal j ON j.JournalId = p.TransferJournalId`;

function shape(r) {
  const status = text(r.Status);
  const method = text(r.RecognitionMethod);
  const contractAmount = num(r.ContractAmount);
  const isJv = bool(r.IsJv);
  const jvShareRate = num(r.JvShareRate);

  return {
    projectId: int(r.ProjectId),
    projectCode: text(r.ProjectCode),
    projectName: text(r.ProjectName),
    projectKana: str(r.ProjectKana),
    partnerCode: text(r.PartnerCode),
    partnerName: str(r.PartnerName),
    deptCode: text(r.DeptCode),
    deptName: str(r.DeptName),
    managerUserId: intOrNull(r.ManagerUserId),
    managerName: str(r.ManagerName),
    siteAddress: str(r.SiteAddress),
    contractAmount,
    contractDate: dateOnly(r.ContractDate),
    startDate: dateOnly(r.StartDate),
    endDate: dateOnly(r.EndDate),
    actualEndDate: dateOnly(r.ActualEndDate),
    recognitionMethod: method,
    recognitionName: Codes.RecognitionName(method),
    isJv,
    jvShareRate,
    isSponsor: bool(r.IsSponsor),
    status,
    statusName: Codes.ProjectStatusName(status),
    transferJournalId: intOrNull(r.TransferJournalId),
    transferJournalNo: str(r.TransferJournalNo),
    remarks: str(r.Remarks),
    isActive: bool(r.IsActive),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
    isPercentage: method === Codes.RecogPercentage,
    acceptsCost: status === Codes.PjOrdered || status === Codes.PjActive,
    isEditable: status !== Codes.PjClosed && status !== Codes.PjCanceled,
    selfContractAmount: isJv ? roundAway(contractAmount * jvShareRate / 100) : contractAmount,
    displayName: `${text(r.ProjectCode)} ${text(r.ProjectName)}`,
    jvMembers: [],
  };
}

function shapeCostRow(r) {
  const budgetAmount = num(r.BudgetAmount);
  const actualCost = num(r.ActualCost);
  const contractAmount = num(r.ContractAmount);
  const status = text(r.Status);
  const method = text(r.RecognitionMethod);

  return {
    projectId: int(r.ProjectId),
    projectCode: text(r.ProjectCode),
    projectName: text(r.ProjectName),
    partnerCode: text(r.PartnerCode),
    partnerName: text(r.PartnerName),
    deptCode: text(r.DeptCode),
    status,
    statusName: Codes.ProjectStatusName(status),
    recognitionMethod: method,
    recognitionName: Codes.RecognitionName(method),
    contractAmount,
    startDate: dateOnly(r.StartDate),
    endDate: dateOnly(r.EndDate),
    actualEndDate: dateOnly(r.ActualEndDate),
    budgetAmount,
    actualCost,
    laborCost: num(r.LaborCost),
    laborHours: num(r.LaborHours),
    progressRate: num(r.ProgressRate),
    assessedAmount: num(r.AssessedAmount),
    recognizedRevenue: num(r.RecognizedRevenue),
    recognizedCost: num(r.RecognizedCost),
    costRate: budgetAmount === 0 ? 0 : round1(actualCost * 100 / budgetAmount),
    budgetRemaining: budgetAmount - actualCost,
    isOverBudget: budgetAmount > 0 && actualCost > budgetAmount,
    plannedProfit: contractAmount - budgetAmount,
  };
}

export class ProjectService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  /*--- 参照 ---*/

  async get(projectId, withJv = true) {
    const row = await this.db.first(`${SELECT} WHERE p.ProjectId = @Id;`, { Id: projectId });
    if (!row) return null;

    const p = shape(row);
    if (withJv) p.jvMembers = await this.listJvMembers(projectId);
    return p;
  }

  async getByCode(projectCode) {
    const row = await this.db.first(`${SELECT} WHERE p.ProjectCode = @C;`, { C: projectCode });
    return row ? shape(row) : null;
  }

  async search(f = {}) {
    const rows = await this.db.query(`${SELECT}
WHERE (@From IS NULL OR p.StartDate IS NULL OR p.StartDate >= @From)
  AND (@To IS NULL OR p.StartDate IS NULL OR p.StartDate <= @To)
  AND (@Status IS NULL OR p.Status = @Status)
  AND (@Partner IS NULL OR p.PartnerCode = @Partner)
  AND (@Dept IS NULL OR p.DeptCode = @Dept)
  AND (@Manager IS NULL OR p.ManagerUserId = @Manager)
  AND (@ActiveOnly = 0 OR p.IsActive = 1)
  AND (@Keyword IS NULL OR p.ProjectName LIKE @Keyword OR p.ProjectCode LIKE @Keyword
       OR p.ProjectKana LIKE @Keyword OR pt.PartnerName LIKE @Keyword)
ORDER BY p.Status, p.StartDate DESC, p.ProjectCode;`, {
      From: f.from || null, To: f.to || null, Status: f.status || null,
      Partner: f.partnerCode || null, Dept: f.deptCode || null,
      Manager: f.managerUserId ?? null, ActiveOnly: f.activeOnly ? 1 : 0,
      Keyword: f.keyword ? `%${String(f.keyword).trim()}%` : null,
    });
    return rows.map(shape);
  }

  /** 原価を計上できる工事 (発注・経費・工数の入力候補)。 */
  async listOpenProjects() {
    const rows = await this.db.query(`${SELECT}
WHERE p.IsActive = 1 AND p.Status IN (N'ORDERED', N'ACTIVE')
ORDER BY p.ProjectCode;`);
    return rows.map(shape);
  }

  async listJvMembers(projectId) {
    const rows = await this.db.query(`
SELECT j.ProjectJvId, j.ProjectId, j.PartnerCode, j.MemberName, j.ShareRate,
       j.IsSelf, j.IsSponsor, j.Remarks
FROM dbo.m_project_jv j
WHERE j.ProjectId = @Id
ORDER BY j.IsSponsor DESC, j.ShareRate DESC, j.ProjectJvId;`, { Id: projectId });

    return rows.map((r) => ({
      projectJvId: int(r.ProjectJvId),
      projectId: int(r.ProjectId),
      partnerCode: str(r.PartnerCode),
      memberName: text(r.MemberName),
      shareRate: num(r.ShareRate),
      isSelf: bool(r.IsSelf),
      isSponsor: bool(r.IsSponsor),
      roleName: bool(r.IsSponsor) ? '幹事会社' : '構成員',
      remarks: str(r.Remarks),
    }));
  }

  /** 工事ごとの予算・実績・進捗 (工事原価管理の一覧)。 */
  async listCost(f = {}) {
    const rows = await this.db.query(`
SELECT * FROM dbo.v_project_cost
WHERE (@Status IS NULL OR Status = @Status)
  AND (@Partner IS NULL OR PartnerCode = @Partner)
  AND (@Dept IS NULL OR DeptCode = @Dept)
  AND (@Keyword IS NULL OR ProjectName LIKE @Keyword OR ProjectCode LIKE @Keyword
       OR PartnerName LIKE @Keyword)
ORDER BY Status, ProjectCode;`, {
      Status: f.status || null, Partner: f.partnerCode || null, Dept: f.deptCode || null,
      Keyword: f.keyword ? `%${String(f.keyword).trim()}%` : null,
    });
    return rows.map(shapeCostRow);
  }

  /** 1 件分の原価と進捗。 */
  async getCost(projectId) {
    const rows = await this.listCost();
    return rows.find((r) => r.projectId === projectId) ?? null;
  }

  /*--- 入力チェック ---*/

  async validate(p, isNew) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    if (!String(p.projectCode ?? '').trim()) {
      err('工事番号', '工事番号を入力してください。');
    } else if (isNew && await this.getByCode(p.projectCode)) {
      err('工事番号', `工事番号 '${p.projectCode}' は既に登録されています。`);
    }

    if (!String(p.projectName ?? '').trim()) err('工事名', '工事名を入力してください。');
    if (!String(p.partnerCode ?? '').trim()) err('発注者', '発注者を選択してください。');
    if (!String(p.deptCode ?? '').trim()) err('施工部門', '施工部門を選択してください。');
    if (p.contractAmount < 0) err('請負金額', '請負金額に負の値は入力できません。');

    if (p.startDate && p.endDate && p.endDate < p.startDate) {
      err('工期', '完成予定日は着工日以降にしてください。');
    }

    if (p.isJv) {
      if (p.jvMembers.length === 0) {
        warn('JV', 'JV ですが構成員が登録されていません。自社の出資比率だけで計算します。');
      } else {
        const total = p.jvMembers.reduce((s, m) => s + Number(m.shareRate ?? 0), 0);
        if (Math.abs(total - 100) > 0.01) {
          err('JV', `構成員の出資比率の合計が ${round2(total)}% です。100% にしてください。`);
        }

        const self = p.jvMembers.filter((m) => m.isSelf);
        if (self.length === 0) {
          err('JV', '自社の行を 1 つ含めてください。');
        } else if (self.length > 1) {
          err('JV', '自社の行は 1 つだけにしてください。');
        } else if (Math.abs(self[0].shareRate - p.jvShareRate) > 0.01) {
          warn('JV',
            `自社の出資比率 ${round2(p.jvShareRate)}% と構成員の行 ${round2(self[0].shareRate)}% が食い違っています。`);
        }

        if (p.jvMembers.filter((m) => m.isSponsor).length > 1) {
          err('JV', '幹事会社は 1 社だけにしてください。');
        }
      }
    }

    if (p.recognitionMethod === Codes.RecogPercentage && p.contractAmount <= 0) {
      warn('収益認識', '工事進行基準ですが請負金額が 0 円です。収益を計上できません。');
    }

    return issues;
  }

  /*--- 登録・更新 ---*/

  async save(actor, p, isNew) {
    requirePermission(actor);

    const errors = (await this.validate(p, isNew)).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    const id = await this.db.transaction(async (tx) => {
      const ps = {
        Code: p.projectCode, Name: p.projectName, Kana: p.projectKana || null,
        Partner: p.partnerCode, Dept: p.deptCode, Manager: p.managerUserId ?? null,
        Site: p.siteAddress || null, Amount: p.contractAmount,
        ContractDate: p.contractDate || null, Start: p.startDate || null,
        End: p.endDate || null, ActualEnd: p.actualEndDate || null,
        Method: p.recognitionMethod, IsJv: !!p.isJv, JvRate: p.jvShareRate,
        Sponsor: !!p.isSponsor, Remarks: p.remarks || null, Active: p.isActive !== false,
        User: actor.userId,
      };

      let projectId = p.projectId;

      if (isNew) {
        projectId = int(await tx.scalar(`
INSERT INTO dbo.m_project
 (ProjectCode, ProjectName, ProjectKana, PartnerCode, DeptCode, ManagerUserId, SiteAddress,
  ContractAmount, ContractDate, StartDate, EndDate, ActualEndDate, RecognitionMethod,
  IsJv, JvShareRate, IsSponsor, Status, Remarks, IsActive, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.ProjectId
VALUES (@Code, @Name, @Kana, @Partner, @Dept, @Manager, @Site, @Amount, @ContractDate,
        @Start, @End, @ActualEnd, @Method, @IsJv, @JvRate, @Sponsor, @Status, @Remarks,
        @Active, @User, @User);`, { ...ps, Status: p.status || Codes.PjPlanned }));

        await auditTx(tx, actor, 'PROJECT_CREATED', projectId,
          `${p.projectCode} ${p.projectName} 請負 ${yen(p.contractAmount)}円`);
      } else {
        const cur = await tx.first(
          'SELECT Status, RowVer FROM dbo.m_project WITH (UPDLOCK) WHERE ProjectId = @Id;',
          { Id: projectId });
        if (!cur) throw new BusinessError('対象の工事が見つかりません。');

        if (p.rowVer && !sameRowVer(cur.RowVer, p.rowVer)) {
          throw new BusinessError('他の利用者がこの工事を更新しました。画面を再表示してからやり直してください。');
        }

        const curStatus = text(cur.Status);
        if (curStatus === Codes.PjClosed || curStatus === Codes.PjCanceled) {
          throw new BusinessError(
            `ステータスが「${Codes.ProjectStatusName(curStatus)}」の工事は編集できません。`);
        }

        await tx.execute(`
UPDATE dbo.m_project
SET ProjectName = @Name, ProjectKana = @Kana, PartnerCode = @Partner, DeptCode = @Dept,
    ManagerUserId = @Manager, SiteAddress = @Site, ContractAmount = @Amount,
    ContractDate = @ContractDate, StartDate = @Start, EndDate = @End, ActualEndDate = @ActualEnd,
    RecognitionMethod = @Method, IsJv = @IsJv, JvShareRate = @JvRate, IsSponsor = @Sponsor,
    Remarks = @Remarks, IsActive = @Active, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE ProjectId = @Id;`, { ...ps, Id: projectId });

        await tx.execute('DELETE FROM dbo.m_project_jv WHERE ProjectId = @Id;', { Id: projectId });

        await auditTx(tx, actor, 'PROJECT_UPDATED', projectId, `${p.projectCode} ${p.projectName}`);
      }

      for (const m of p.jvMembers) {
        await tx.execute(`
INSERT INTO dbo.m_project_jv (ProjectId, PartnerCode, MemberName, ShareRate, IsSelf, IsSponsor, Remarks)
VALUES (@Id, @Partner, @Name, @Rate, @Self, @Sponsor, @Remarks);`, {
          Id: projectId, Partner: m.partnerCode || null, Name: m.memberName,
          Rate: m.shareRate, Self: !!m.isSelf, Sponsor: !!m.isSponsor, Remarks: m.remarks || null,
        });
      }

      return projectId;
    });

    return this.get(id);
  }

  /*--- 状態遷移 ---*/

  /** 状態を進める (受注 → 施工中 など)。 */
  async changeStatus(actor, projectId, status, note) {
    requirePermission(actor);

    await this.db.transaction(async (tx) => {
      const cur = await loadForUpdate(tx, projectId);

      if (cur.status === status) {
        throw new BusinessError(`この工事は既に「${Codes.ProjectStatusName(status)}」です。`);
      }
      if (cur.status === Codes.PjDone && status !== Codes.PjClosed) {
        throw new BusinessError('完成した工事は「精算済」にしか進められません。');
      }
      if (status === Codes.PjDone) {
        throw new BusinessError('完成にするには「完成工事振替」を実行してください。');
      }

      await tx.execute(`
UPDATE dbo.m_project
SET Status = @Status,
    StartDate = CASE WHEN @Status = N'ACTIVE' AND StartDate IS NULL
                     THEN CAST(SYSDATETIME() AS DATE) ELSE StartDate END,
    Remarks = CASE WHEN @Note IS NULL THEN Remarks ELSE @Note END,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE ProjectId = @Id;`, {
        Id: projectId, Status: status,
        Note: String(note ?? '').trim() || null, User: actor.userId,
      });

      await auditTx(tx, actor, 'PROJECT_STATUS_CHANGED', projectId,
        `${cur.projectCode} : ${Codes.ProjectStatusName(cur.status)} → ${Codes.ProjectStatusName(status)}`);
    });

    return this.get(projectId);
  }

  /**
   * 完成工事振替。
   * 未成工事支出金に積み上がった原価を完成工事原価へ振り替えて、工事を完成にする。
   */
  async completeProject(actor, projectId, completionDate, post = true) {
    requireAccounting(actor);

    const wip = await this.master.getConfig(Codes.CfgAccProjectWip, '1310');
    const cogs = await this.master.getConfig(Codes.CfgAccProjectCogs, '5110');

    await this.db.transaction(async (tx) => {
      const project = await loadForUpdate(tx, projectId);

      if (project.status === Codes.PjDone || project.status === Codes.PjClosed) {
        throw new BusinessError('この工事は既に完成しています。');
      }
      if (project.status === Codes.PjCanceled) {
        throw new BusinessError('中止した工事は完成にできません。');
      }

      // 未成工事支出金の残高 (借方 − 貸方) を求める
      const balance = num(await tx.scalar(`
SELECT ISNULL(SUM(CASE WHEN l.DrCr = N'D' THEN l.Amount ELSE -l.Amount END), 0) AS n
FROM dbo.t_journal_line l
INNER JOIN dbo.t_journal j ON j.JournalId = l.JournalId
WHERE l.ProjectId = @Id AND l.AccountCode = @Wip AND j.Status = N'POSTED';`,
        { Id: projectId, Wip: wip }));

      if (balance <= 0) {
        throw new BusinessError(
          `未成工事支出金の残高がありません (現在 ${yen(balance)} 円)。原価を計上してから振り替えてください。`);
      }

      const journalId = await createJournal(tx, actor, {
        journalDate: completionDate,
        journalType: Codes.JnlNormal,
        description: `完成工事振替 ${project.projectCode} ${project.projectName}`,
        status: Codes.JnlDraft,
        sourceType: 'PROJECT',
        sourceId: projectId,
        taxCalcMode: 'LINE',
        taxAdjustment: 0,
        lines: [
          {
            drCr: Codes.Debit, accountCode: cogs, deptCode: project.deptCode,
            projectId, amount: balance, taxAmount: 0, description: '完成工事原価へ振替',
          },
          {
            drCr: Codes.Credit, accountCode: wip, deptCode: project.deptCode,
            projectId, amount: balance, taxAmount: 0, description: '未成工事支出金の取崩',
          },
        ],
      });

      if (post) await postJournal(tx, actor, journalId);

      await tx.execute(`
UPDATE dbo.m_project
SET Status = @Status, ActualEndDate = @Date, TransferJournalId = @JournalId,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE ProjectId = @Id;`, {
        Id: projectId, Status: Codes.PjDone, Date: completionDate,
        JournalId: journalId, User: actor.userId,
      });

      await auditTx(tx, actor, 'PROJECT_COMPLETED', projectId,
        `${project.projectCode} 完成工事振替 ${yen(balance)}円`);
    });

    return this.get(projectId);
  }

  /** 完成工事振替を取り消す (赤伝を起こして施工中に戻す)。 */
  async cancelCompletion(actor, projectId, reason) {
    requireAccounting(actor);
    if (!String(reason ?? '').trim()) throw new BusinessError('取り消す理由を入力してください。');

    await this.db.transaction(async (tx) => {
      const project = await loadForUpdate(tx, projectId);

      if (project.status !== Codes.PjDone) {
        throw new BusinessError('完成していない工事は取り消せません。');
      }

      if (project.transferJournalId) {
        await reverseJournal(tx, actor, project.transferJournalId, today(),
          `完成工事振替の取消 : ${String(reason).trim()}`);
      }

      await tx.execute(`
UPDATE dbo.m_project
SET Status = @Status, ActualEndDate = NULL, TransferJournalId = NULL,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE ProjectId = @Id;`, { Id: projectId, Status: Codes.PjActive, User: actor.userId });

      await auditTx(tx, actor, 'PROJECT_COMPLETION_CANCELED', projectId,
        `${project.projectCode} : ${String(reason).trim()}`);
    });

    return this.get(projectId);
  }

  async delete(actor, projectId) {
    requirePermission(actor);

    await this.db.transaction(async (tx) => {
      const project = await loadForUpdate(tx, projectId);

      const used = int(await tx.scalar(`
SELECT (SELECT COUNT(*) FROM dbo.t_journal_line WHERE ProjectId = @Id)
     + (SELECT COUNT(*) FROM dbo.t_purchase_order WHERE ProjectId = @Id)
     + (SELECT COUNT(*) FROM dbo.t_invoice WHERE ProjectId = @Id)
     + (SELECT COUNT(*) FROM dbo.t_project_labor WHERE ProjectId = @Id) AS n;`, { Id: projectId }));

      if (used > 0) {
        throw new BusinessError(
          `この工事は取引 ${used} 件で使われているため削除できません。使わない場合は「無効」にしてください。`);
      }

      await tx.execute('DELETE FROM dbo.m_project WHERE ProjectId = @Id;', { Id: projectId });
      await auditTx(tx, actor, 'PROJECT_DELETED', projectId, project.projectCode);
    });
  }

  /** 新規登録用の工事 (既定値入り)。 */
  createNew(actor) {
    return {
      projectId: 0, projectCode: '', projectName: '', projectKana: '',
      partnerCode: '', deptCode: actor.deptCode,
      managerUserId: actor.userId, siteAddress: '',
      contractAmount: 0,
      contractDate: today(), startDate: today(), endDate: addMonths(today(), 3),
      actualEndDate: null,
      recognitionMethod: Codes.RecogCompleted,
      recognitionName: Codes.RecognitionName(Codes.RecogCompleted),
      isJv: false, jvShareRate: 100, isSponsor: true,
      status: Codes.PjPlanned, statusName: Codes.ProjectStatusName(Codes.PjPlanned),
      remarks: '', isActive: true, rowVer: null,
      isPercentage: false, acceptsCost: false, isEditable: true,
      jvMembers: [],
    };
  }
}

/*--- 補助 ---*/

function requirePermission(actor) {
  if (!actor.isAccountingStaff
    && actor.roleCode !== Codes.RoleManager && actor.roleCode !== Codes.RoleExecutive) {
    throw new BusinessError('工事マスタを更新できるのは、部門長・役員・経理・システム管理者だけです。');
  }
}

function requireAccounting(actor) {
  if (!actor.isAccountingStaff) {
    throw new BusinessError('この操作は経理・システム管理者だけが実行できます。');
  }
}

async function loadForUpdate(tx, projectId) {
  const r = await tx.first(`
SELECT ProjectId, ProjectCode, ProjectName, DeptCode, Status, ContractAmount, TransferJournalId
FROM dbo.m_project WITH (UPDLOCK) WHERE ProjectId = @Id;`, { Id: projectId });
  if (!r) throw new BusinessError('対象の工事が見つかりません。');

  return {
    projectId: int(r.ProjectId),
    projectCode: text(r.ProjectCode),
    projectName: text(r.ProjectName),
    deptCode: text(r.DeptCode),
    status: text(r.Status),
    contractAmount: num(r.ContractAmount),
    transferJournalId: intOrNull(r.TransferJournalId),
  };
}

async function auditTx(tx, actor, eventType, projectId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'PROJECT', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(projectId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function roundAway(v) {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function round2(v) {
  return Math.round(v * 100) / 100;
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
