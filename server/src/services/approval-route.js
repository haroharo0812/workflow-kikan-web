/**
 * 承認ルートの組み立て。C# 版の ApprovalRouteBuilder に対応する。
 *
 * m_approval_rule を系統 (RuleGroup) と金額で絞り、StepNo 順に展開する。
 * 申請者自身が承認者になるステップは自動的にスキップする
 * (自分の申請を自分で承認させないため)。
 */

import { int, intOrNull, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';

export const GroupExpense = 'EXPENSE';

export async function buildRoute(tx, { ruleGroup, amount, deptCode, deptName, applicantUserId }) {
  const rules = await tx.query(`
SELECT StepNo, StepName, ApproverType, ApproverRole, ApproverUserId
FROM dbo.m_approval_rule
WHERE IsActive = 1
  AND RuleGroup = @Group
  AND @Amount >= MinAmount
  AND @Amount <= MaxAmount
ORDER BY StepNo;`, { Group: ruleGroup, Amount: amount });

  if (rules.length === 0) {
    throw new BusinessError(
      `承認ルートが定義されていません。(系統 ${ruleGroup} / 金額 ${Math.round(amount).toLocaleString('ja-JP')} 円)\n` +
      '承認ルートマスタを確認してください。');
  }

  const managerId = intOrNull(await tx.scalar(
    'SELECT ManagerUserId FROM dbo.m_department WHERE DeptCode = @D;', { D: deptCode }));

  const tasks = [];

  for (const rule of rules) {
    const type = text(rule.ApproverType);
    const role = str(rule.ApproverRole);
    const ruleUserId = intOrNull(rule.ApproverUserId);
    const stepName = text(rule.StepName);

    const task = {
      stepNo: int(rule.StepNo),
      stepName,
      approverType: type,
      approverRole: role,
      approverUserId: null,
      status: Codes.TaskWaiting,
      actedByUserId: null,
      actedAt: null,
      comment: null,
    };

    if (type === Codes.ApproverDeptManager) {
      if (managerId === null) {
        throw new BusinessError(
          `部門 '${deptName}' に部門長が設定されていません。管理者に連絡してください。`);
      }
      task.approverUserId = managerId;
    } else if (type === Codes.ApproverUser) {
      if (ruleUserId === null) {
        throw new BusinessError(`承認ルート「${stepName}」の承認者が設定されていません。`);
      }
      task.approverUserId = ruleUserId;
    } else if (type === Codes.ApproverRole) {
      if (!role) {
        throw new BusinessError(`承認ルート「${stepName}」のロールが設定されていません。`);
      }
      const n = int(await tx.scalar(
        'SELECT COUNT(*) AS n FROM dbo.m_user WHERE RoleCode = @R AND IsActive = 1 AND UserId <> @Me;',
        { R: role, Me: applicantUserId }));
      if (n === 0) {
        throw new BusinessError(
          `承認ルート「${stepName}」を担当できる利用者がいません。管理者に連絡してください。`);
      }
      task.approverUserId = null;
    }

    // 申請者自身が承認者になるステップは飛ばす
    if (task.approverUserId === applicantUserId) {
      task.status = Codes.TaskSkipped;
      task.actedByUserId = applicantUserId;
      task.actedAt = new Date();
      task.comment = '申請者本人のため自動スキップ';
    }

    tasks.push(task);
  }

  return tasks;
}

/** この利用者がそのステップを承認できるか。管理者は代行できる。 */
export function canAct(actor, approverType, approverRole, approverUserId) {
  return !!actor.isAdmin
    || (approverUserId !== null && approverUserId !== undefined && approverUserId === actor.userId)
    || (approverType === Codes.ApproverRole && approverRole === actor.roleCode);
}
