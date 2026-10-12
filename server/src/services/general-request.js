/**
 * 汎用申請 (稟議・購買・出張・押印・休暇)。
 * C# 版の GeneralRequestService に対応する。
 *
 * 種別ごとの入力項目はマスタ (m_request_type / m_request_field) が決めるため、
 * 種別を増やしてもコードを変えずに済む。
 * 承認ルートの展開は経費精算と同じ ApprovalRouteBuilder を使う。
 */

import { bool, buf, dateOnly, dateTime, int, intOrNull, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { buildRoute, canAct } from './approval-route.js';
import { nextGeneralNo } from './numbering.js';

export const FieldTypes = {
  Text: 'TEXT', Multiline: 'MULTILINE', Number: 'NUMBER',
  Amount: 'AMOUNT', Date: 'DATE', Choice: 'CHOICE',
};

const REQUEST_SELECT = `
SELECT r.RequestId, r.RequestNo, r.RequestTypeCode, t.TypeName, t.HasAmount, t.AmountLabel,
       t.BodyLabel, r.ApplicantUserId, u.UserName AS ApplicantName, r.DeptCode, d.DeptName,
       r.RequestDate, r.Title, r.Amount, r.Body, r.Status, r.CurrentStepNo,
       r.SubmittedAt, r.CompletedAt, r.Remarks, r.RowVer
FROM dbo.t_general_request r
INNER JOIN dbo.m_request_type t ON t.RequestTypeCode = r.RequestTypeCode
INNER JOIN dbo.m_user u ON u.UserId = r.ApplicantUserId
INNER JOIN dbo.m_department d ON d.DeptCode = r.DeptCode`;

const TASK_SELECT = `
SELECT t.TaskId, t.RequestId, t.StepNo, t.StepName, t.ApproverType, t.ApproverRole,
       t.ApproverUserId, au.UserName AS ApproverName, t.Status, t.ActedByUserId,
       cu.UserName AS ActedByName, t.ActedAt, t.Comment
FROM dbo.t_general_approval_task t
LEFT JOIN dbo.m_user au ON au.UserId = t.ApproverUserId
LEFT JOIN dbo.m_user cu ON cu.UserId = t.ActedByUserId`;

function shapeRequest(r) {
  const status = text(r.Status);
  return {
    requestId: int(r.RequestId),
    requestNo: text(r.RequestNo),
    requestTypeCode: text(r.RequestTypeCode),
    typeName: text(r.TypeName),
    hasAmount: bool(r.HasAmount),
    amountLabel: str(r.AmountLabel) || '金額',
    bodyLabel: str(r.BodyLabel) || '内容',
    applicantUserId: int(r.ApplicantUserId),
    applicantName: text(r.ApplicantName),
    deptCode: text(r.DeptCode),
    deptName: text(r.DeptName),
    requestDate: dateOnly(r.RequestDate),
    title: text(r.Title),
    amount: num(r.Amount),
    body: str(r.Body),
    status,
    statusName: Codes.RequestStatusName(status),
    currentStepNo: int(r.CurrentStepNo),
    submittedAt: dateTime(r.SubmittedAt),
    completedAt: dateTime(r.CompletedAt),
    remarks: str(r.Remarks),
    rowVer: buf(r.RowVer)?.toString('base64') ?? null,
    isEditable: status === Codes.ReqDraft || status === Codes.ReqReturned,
    values: {},
    tasks: [],
    history: [],
  };
}

function shapeTask(r) {
  const status = text(r.Status);
  return {
    taskId: int(r.TaskId),
    stepNo: int(r.StepNo),
    stepName: text(r.StepName),
    approverType: text(r.ApproverType),
    approverRole: str(r.ApproverRole),
    approverUserId: intOrNull(r.ApproverUserId),
    approverName: str(r.ApproverName),
    status,
    statusName: Codes.TaskStatusName(status),
    actedByUserId: intOrNull(r.ActedByUserId),
    actedByName: str(r.ActedByName),
    actedAt: dateTime(r.ActedAt),
    comment: str(r.Comment),
  };
}

export class GeneralRequestService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  async get(requestId) {
    const row = await this.db.first(`${REQUEST_SELECT} WHERE r.RequestId = @Id;`, { Id: requestId });
    if (!row) return null;

    const req = shapeRequest(row);
    const [tasks, values, history, type] = await Promise.all([
      this.db.query(`${TASK_SELECT} WHERE t.RequestId = @Id ORDER BY t.StepNo;`, { Id: requestId }),
      this.db.query(
        'SELECT FieldNo, FieldValue FROM dbo.t_general_request_value WHERE RequestId = @Id;',
        { Id: requestId }),
      this.getHistory(requestId),
      this.master.getRequestType(req.requestTypeCode),
    ]);

    req.tasks = tasks.map(shapeTask);
    req.history = history;
    req.fields = type?.fields ?? [];
    for (const v of values) req.values[int(v.FieldNo)] = str(v.FieldValue);
    return req;
  }

  async search(f = {}) {
    const rows = await this.db.query(`${REQUEST_SELECT}
WHERE (@From IS NULL OR r.RequestDate >= @From)
  AND (@To IS NULL OR r.RequestDate <= @To)
  AND (@Status IS NULL OR r.Status = @Status)
  AND (@Type IS NULL OR r.RequestTypeCode = @Type)
  AND (@Applicant IS NULL OR r.ApplicantUserId = @Applicant)
  AND (@Dept IS NULL OR r.DeptCode = @Dept)
  AND (@Kw IS NULL OR r.Title LIKE @Kw OR r.RequestNo LIKE @Kw OR r.Body LIKE @Kw)
ORDER BY r.RequestId DESC;`, {
      From: f.from || null, To: f.to || null,
      Status: f.status || null, Type: f.requestTypeCode || null,
      Applicant: f.applicantUserId ?? null, Dept: f.deptCode || null,
      Kw: f.keyword ? `%${f.keyword}%` : null,
    });
    return rows.map(shapeRequest);
  }

  async getHistory(requestId) {
    const rows = await this.db.query(`
SELECT h.HistoryId, h.StepNo, h.ActionCode, h.ActorUserId, u.UserName AS ActorName,
       h.Comment, h.ActedAt
FROM dbo.t_general_approval_history h
INNER JOIN dbo.m_user u ON u.UserId = h.ActorUserId
WHERE h.RequestId = @Id
ORDER BY h.HistoryId;`, { Id: requestId });

    return rows.map((r) => ({
      historyId: int(r.HistoryId),
      stepNo: int(r.StepNo),
      actionCode: text(r.ActionCode),
      actionName: Codes.ActionName(text(r.ActionCode)),
      actorUserId: int(r.ActorUserId),
      actorName: text(r.ActorName),
      comment: str(r.Comment),
      actedAt: dateTime(r.ActedAt),
    }));
  }

  async getApprovalInbox(user) {
    const rows = await this.db.query(`
SELECT r.RequestId, r.RequestNo, r.RequestDate, u.UserName AS ApplicantName,
       d.DeptName, t.TypeName + N' : ' + r.Title AS Title, r.Amount,
       k.StepNo, k.StepName, r.SubmittedAt
FROM dbo.t_general_approval_task k
INNER JOIN dbo.t_general_request r ON r.RequestId = k.RequestId
INNER JOIN dbo.m_request_type t ON t.RequestTypeCode = r.RequestTypeCode
INNER JOIN dbo.m_user u ON u.UserId = r.ApplicantUserId
INNER JOIN dbo.m_department d ON d.DeptCode = r.DeptCode
WHERE k.Status = @Waiting
  AND r.Status = @Pending
  AND k.StepNo = r.CurrentStepNo
  AND r.ApplicantUserId <> @Me
  AND ( k.ApproverUserId = @Me
     OR (k.ApproverType = @RoleType AND k.ApproverRole = @MyRole) )
ORDER BY r.SubmittedAt;`, {
      Waiting: Codes.TaskWaiting, Pending: Codes.ReqPending,
      Me: user.userId, RoleType: Codes.ApproverRole, MyRole: user.roleCode,
    });

    return rows.map((r) => ({
      requestId: int(r.RequestId),
      requestNo: text(r.RequestNo),
      requestDate: dateOnly(r.RequestDate),
      applicantName: text(r.ApplicantName),
      deptName: text(r.DeptName),
      title: text(r.Title),
      totalAmount: num(r.Amount),
      stepNo: int(r.StepNo),
      stepName: text(r.StepName),
      submittedAt: dateTime(r.SubmittedAt),
    }));
  }

  /*--- 入力チェック ---*/

  async validate(req, type) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    if (!String(req.title ?? '').trim()) err('件名', '件名を入力してください。');

    const amountLabel = type.amountLabel || '金額';
    if (type.hasAmount && Number(req.amount) <= 0) {
      warn(amountLabel, `${amountLabel}が 0 円です。金額が不要な申請でなければ入力してください。`);
    }

    const today = new Date().toISOString().slice(0, 10);
    if (String(req.requestDate) > today) err('申請日', '申請日が未来日です。');

    for (const field of [...(type.fields ?? [])].sort((a, b) => a.displayOrder - b.displayOrder)) {
      const value = String(req.values?.[field.fieldNo] ?? '').trim();

      if (field.isRequired && !value) {
        err(field.fieldName, '入力してください。');
        continue;
      }
      if (!value) continue;

      if (field.fieldType === FieldTypes.Date && Number.isNaN(Date.parse(value))) {
        err(field.fieldName, `日付として認識できません (${value})。`);
      }
      if ((field.fieldType === FieldTypes.Number || field.fieldType === FieldTypes.Amount)
          && !Number.isFinite(Number(value.replace(/,/g, '')))) {
        err(field.fieldName, `数値として認識できません (${value})。`);
      }
      if (field.fieldType === FieldTypes.Choice) {
        const choices = String(field.choices ?? '').split(',').map((c) => c.trim()).filter(Boolean);
        if (choices.length > 0 && !choices.includes(value)) {
          err(field.fieldName, `選択肢にない値です (${value})。`);
        }
      }
    }

    // 期間の整合
    const find = (name) => {
      const f = (type.fields ?? []).find((x) => x.fieldName === name);
      return f ? String(req.values?.[f.fieldNo] ?? '') : '';
    };
    const start = find('開始日') || find('出発日');
    const end = find('終了日') || find('帰着日');
    if (start && end && !Number.isNaN(Date.parse(start)) && !Number.isNaN(Date.parse(end))
        && Date.parse(end) < Date.parse(start)) {
      err('期間', '終了日が開始日より前になっています。');
    }

    return issues;
  }

  /*--- 登録・更新・削除 ---*/

  async save(actor, req) {
    if (req.requestId && !req.isEditable) {
      throw new BusinessError(`ステータスが「${req.statusName}」の申請は編集できません。`);
    }
    if (req.requestId && req.applicantUserId !== actor.userId && !actor.isAdmin) {
      throw new BusinessError('他の利用者の申請は編集できません。');
    }

    const type = await this.master.getRequestType(req.requestTypeCode);
    if (!type) throw new BusinessError(`申請種別 '${req.requestTypeCode}' が存在しません。`);

    return this.db.transaction(async (tx) => {
      let requestId = int(req.requestId);

      if (!requestId) {
        const requestNo = await nextGeneralNo(tx, type.numberPrefix, req.requestDate);

        const id = await tx.scalar(`
INSERT INTO dbo.t_general_request
 (RequestNo, RequestTypeCode, ApplicantUserId, DeptCode, RequestDate, Title, Amount, Body,
  Status, CurrentStepNo, Remarks, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.RequestId
VALUES (@No, @Type, @Applicant, @Dept, @Date, @Title, @Amount, @Body, @Status, 0,
        @Remarks, @User, @User);`, {
          No: requestNo, Type: req.requestTypeCode,
          Applicant: req.applicantUserId || actor.userId,
          Dept: req.deptCode || actor.deptCode, Date: req.requestDate,
          Title: req.title, Amount: num(req.amount), Body: req.body || null,
          Status: Codes.ReqDraft, Remarks: req.remarks || null, User: actor.userId,
        });

        requestId = int(id);
        req.requestNo = requestNo;
        await auditTx(tx, actor, 'GENERAL_CREATED', requestId, `${requestNo} ${type.typeName}`);
      } else {
        const cur = await tx.first(
          'SELECT Status, RowVer FROM dbo.t_general_request WITH (UPDLOCK) WHERE RequestId = @Id;',
          { Id: requestId });
        if (!cur) throw new BusinessError('対象の申請が見つかりません。');

        const status = text(cur.Status);
        if (status !== Codes.ReqDraft && status !== Codes.ReqReturned) {
          throw new BusinessError(
            `ステータスが「${Codes.RequestStatusName(status)}」に変わっています。画面を再表示してください。`);
        }
        if (req.rowVer && buf(cur.RowVer)?.toString('base64') !== req.rowVer) {
          throw new BusinessError('他の利用者がこの申請を更新しました。画面を再表示してからやり直してください。');
        }

        await tx.execute(`
UPDATE dbo.t_general_request
SET DeptCode = @Dept, RequestDate = @Date, Title = @Title, Amount = @Amount, Body = @Body,
    Remarks = @Remarks, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, {
          Id: requestId, Dept: req.deptCode, Date: req.requestDate, Title: req.title,
          Amount: num(req.amount), Body: req.body || null, Remarks: req.remarks || null,
          User: actor.userId,
        });

        await tx.execute('DELETE FROM dbo.t_general_request_value WHERE RequestId = @Id;',
          { Id: requestId });
        await auditTx(tx, actor, 'GENERAL_UPDATED', requestId, req.requestNo);
      }

      for (const [fieldNo, value] of Object.entries(req.values ?? {})) {
        if (!String(value ?? '').trim()) continue;
        await tx.execute(`
INSERT INTO dbo.t_general_request_value (RequestId, FieldNo, FieldValue)
VALUES (@Id, @No, @Value);`,
          { Id: requestId, No: Number(fieldNo), Value: String(value).trim() });
      }

      return requestId;
    });
  }

  async delete(actor, requestId) {
    await this.db.transaction(async (tx) => {
      const cur = await tx.first(
        'SELECT Status, RequestNo, ApplicantUserId FROM dbo.t_general_request WITH (UPDLOCK) WHERE RequestId = @Id;',
        { Id: requestId });
      if (!cur) throw new BusinessError('対象の申請が見つかりません。');

      if (int(cur.ApplicantUserId) !== actor.userId && !actor.isAdmin) {
        throw new BusinessError('他の利用者の申請は削除できません。');
      }
      if (text(cur.Status) !== Codes.ReqDraft) {
        throw new BusinessError('下書きの申請のみ削除できます。申請済みのものは取下げてください。');
      }

      // C# 版・Java 版と同じく不具合を修正: 下書きを削除しても証憑の登録 (t_evidence) が残り、
      // どの申請にも属さない証憑になっていた (証憑は WinForms 版・ASP.NET 版から同じ DB に登録される)。
      // 登録だけを消す (ファイルの実体は消さない)。フォルダをロックした証憑があれば削除しない。
      const locked = int(await tx.scalar(
        'SELECT COUNT(*) FROM dbo.t_evidence WHERE SourceType = @T AND SourceId = @Id AND IsFolderLocked = 1;',
        { T: 'GENERAL_REQUEST', Id: requestId }));
      if (locked > 0) {
        throw new BusinessError('フォルダをロックした証憑があるため削除できません。先にロックを解除してください。');
      }
      await tx.execute('DELETE FROM dbo.t_evidence WHERE SourceType = @T AND SourceId = @Id;',
        { T: 'GENERAL_REQUEST', Id: requestId });

      await tx.execute('DELETE FROM dbo.t_general_request WHERE RequestId = @Id;', { Id: requestId });
      await auditTx(tx, actor, 'GENERAL_DELETED', requestId, text(cur.RequestNo));
    });
  }

  /*--- ワークフロー ---*/

  async submit(actor, requestId, comment = null) {
    const req = await this.get(requestId);
    if (!req) throw new BusinessError('対象の申請が見つかりません。');

    if (req.applicantUserId !== actor.userId && !actor.isAdmin) {
      throw new BusinessError('他の利用者の申請は提出できません。');
    }
    if (!req.isEditable) {
      throw new BusinessError(`ステータスが「${req.statusName}」の申請は提出できません。`);
    }

    const type = await this.master.getRequestType(req.requestTypeCode);
    const issues = await this.validate(req, type);
    const errors = issues.filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError('入力内容にエラーがあります。\n\n' +
        errors.map((e) => `・${e.target} : ${e.message}`).join('\n'));
    }

    await this.db.transaction(async (tx) => {
      const steps = await buildRoute(tx, {
        ruleGroup: type.ruleGroup,
        amount: req.amount,
        deptCode: req.deptCode,
        deptName: req.deptName || req.deptCode,
        applicantUserId: req.applicantUserId,
      });

      await tx.execute('DELETE FROM dbo.t_general_approval_task WHERE RequestId = @Id;',
        { Id: requestId });

      for (const s of steps) {
        await tx.execute(`
INSERT INTO dbo.t_general_approval_task
 (RequestId, StepNo, StepName, ApproverType, ApproverRole, ApproverUserId, Status,
  ActedByUserId, ActedAt, Comment)
VALUES (@Req, @Step, @Name, @Type, @Role, @User, @Status, @ActedBy, @ActedAt, @Comment);`, {
          Req: requestId, Step: s.stepNo, Name: s.stepName, Type: s.approverType,
          Role: s.approverRole, User: s.approverUserId, Status: s.status,
          ActedBy: s.actedByUserId, ActedAt: s.actedAt, Comment: s.comment,
        });
      }

      const firstWaiting = steps.find((s) => s.status === Codes.TaskWaiting);

      await tx.execute(`
UPDATE dbo.t_general_request
SET Status = @Status, CurrentStepNo = @Step, SubmittedAt = SYSDATETIME(),
    CompletedAt = @Completed, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, {
        Status: firstWaiting ? Codes.ReqPending : Codes.ReqApproved,
        Step: firstWaiting ? firstWaiting.stepNo : 0,
        Completed: firstWaiting ? null : new Date(),
        User: actor.userId, Id: requestId,
      });

      await addHistory(tx, requestId, 0, Codes.ActSubmit, actor.userId, comment);
      await auditTx(tx, actor, 'GENERAL_SUBMITTED', requestId, req.requestNo);
    });
  }

  approve(actor, requestId, comment) {
    return this.#actOnTask(actor, requestId, comment, Codes.TaskApproved);
  }

  reject(actor, requestId, comment) {
    if (!String(comment ?? '').trim()) throw new BusinessError('却下する場合は理由を入力してください。');
    return this.#actOnTask(actor, requestId, comment, Codes.TaskRejected);
  }

  return_(actor, requestId, comment) {
    if (!String(comment ?? '').trim()) throw new BusinessError('差戻しの場合は理由を入力してください。');
    return this.#actOnTask(actor, requestId, comment, Codes.TaskReturned);
  }

  async #actOnTask(actor, requestId, comment, action) {
    await this.db.transaction(async (tx) => {
      const req = await tx.first(`
SELECT RequestId, RequestNo, ApplicantUserId, Status, CurrentStepNo
FROM dbo.t_general_request WITH (UPDLOCK) WHERE RequestId = @Id;`, { Id: requestId });
      if (!req) throw new BusinessError('対象の申請が見つかりません。');

      const status = text(req.Status);
      if (status !== Codes.ReqPending) {
        throw new BusinessError(
          `ステータスが「${Codes.RequestStatusName(status)}」のため承認操作はできません。画面を再表示してください。`);
      }
      if (int(req.ApplicantUserId) === actor.userId) {
        throw new BusinessError('自分自身の申請は承認できません。');
      }

      const step = int(req.CurrentStepNo);
      const task = await tx.first(`
SELECT TaskId, StepNo, StepName, ApproverType, ApproverRole, ApproverUserId, Status
FROM dbo.t_general_approval_task WITH (UPDLOCK)
WHERE RequestId = @Id AND StepNo = @Step;`, { Id: requestId, Step: step });
      if (!task) throw new BusinessError('承認タスクが見つかりません。');

      if (text(task.Status) !== Codes.TaskWaiting) {
        throw new BusinessError('このステップは既に処理済みです。画面を再表示してください。');
      }
      if (!canAct(actor, text(task.ApproverType), str(task.ApproverRole), intOrNull(task.ApproverUserId))) {
        throw new BusinessError(`「${text(task.StepName)}」を承認する権限がありません。`);
      }

      await tx.execute(`
UPDATE dbo.t_general_approval_task
SET Status = @Status, ActedByUserId = @User, ActedAt = SYSDATETIME(), Comment = @Comment
WHERE TaskId = @TaskId;`, {
        Status: action, User: actor.userId, Comment: comment || null, TaskId: int(task.TaskId),
      });

      if (action === Codes.TaskApproved) {
        const next = await tx.scalar(`
SELECT MIN(StepNo) AS n FROM dbo.t_general_approval_task
WHERE RequestId = @Id AND StepNo > @Step AND Status = @Waiting;`,
          { Id: requestId, Step: step, Waiting: Codes.TaskWaiting });

        if (next === null || next === undefined) {
          await tx.execute(`
UPDATE dbo.t_general_request
SET Status = @Status, CurrentStepNo = 0, CompletedAt = SYSDATETIME(),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, { Status: Codes.ReqApproved, User: actor.userId, Id: requestId });
        } else {
          await tx.execute(`
UPDATE dbo.t_general_request
SET CurrentStepNo = @Next, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, { Next: int(next), User: actor.userId, Id: requestId });
        }
        await addHistory(tx, requestId, int(task.StepNo), Codes.ActApprove, actor.userId, comment);
        await auditTx(tx, actor, 'GENERAL_APPROVED', requestId, text(req.RequestNo));
      } else {
        const newStatus = action === Codes.TaskRejected ? Codes.ReqRejected : Codes.ReqReturned;
        await tx.execute(`
UPDATE dbo.t_general_request
SET Status = @Status, CurrentStepNo = 0,
    CompletedAt = CASE WHEN @Status = @Rejected THEN SYSDATETIME() ELSE CompletedAt END,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, {
          Status: newStatus, Rejected: Codes.ReqRejected, User: actor.userId, Id: requestId,
        });

        await addHistory(tx, requestId, int(task.StepNo),
          action === Codes.TaskRejected ? Codes.ActReject : Codes.ActReturn,
          actor.userId, comment);
        await auditTx(tx, actor,
          action === Codes.TaskRejected ? 'GENERAL_REJECTED' : 'GENERAL_RETURNED',
          requestId, text(req.RequestNo));
      }
    });
  }

  async cancel(actor, requestId, comment) {
    await this.db.transaction(async (tx) => {
      const cur = await tx.first(
        'SELECT Status, RequestNo, ApplicantUserId FROM dbo.t_general_request WITH (UPDLOCK) WHERE RequestId = @Id;',
        { Id: requestId });
      if (!cur) throw new BusinessError('対象の申請が見つかりません。');

      if (int(cur.ApplicantUserId) !== actor.userId && !actor.isAdmin) {
        throw new BusinessError('他の利用者の申請は取下げできません。');
      }

      const status = text(cur.Status);
      if (![Codes.ReqDraft, Codes.ReqPending, Codes.ReqReturned].includes(status)) {
        throw new BusinessError(`ステータスが「${Codes.RequestStatusName(status)}」の申請は取下げできません。`);
      }

      await tx.execute(`
UPDATE dbo.t_general_request
SET Status = @Status, CurrentStepNo = 0, CompletedAt = SYSDATETIME(),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, { Status: Codes.ReqCanceled, User: actor.userId, Id: requestId });

      await tx.execute(`
UPDATE dbo.t_general_approval_task SET Status = @Skipped
WHERE RequestId = @Id AND Status = @Waiting;`,
        { Skipped: Codes.TaskSkipped, Id: requestId, Waiting: Codes.TaskWaiting });

      await addHistory(tx, requestId, 0, Codes.ActCancel, actor.userId, comment);
      await auditTx(tx, actor, 'GENERAL_CANCELED', requestId, text(cur.RequestNo));
    });
  }
}

async function addHistory(tx, requestId, stepNo, action, actorUserId, comment) {
  await tx.execute(`
INSERT INTO dbo.t_general_approval_history (RequestId, StepNo, ActionCode, ActorUserId, Comment)
VALUES (@Req, @Step, @Action, @User, @Comment);`, {
    Req: requestId, Step: stepNo, Action: action, User: actorUserId, Comment: comment || null,
  });
}

async function auditTx(tx, actor, eventType, requestId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'GENERAL', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(requestId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}
