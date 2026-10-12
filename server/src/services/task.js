/**
 * 作業依頼。C# 版の TaskService に対応する。
 *
 * 「誰に何をいつまでに」を登録し、担当者が状態と進捗を更新していく。
 * 承認をもらう申請 (汎用申請) とは目的が違い、日々の作業を割り当てて追いかけるためのもの。
 *
 *   新規 → 担当割当 → 対応中 → 確認待ち → 完了 → 終了
 *
 * 状態・進捗・担当者を変えるたびに履歴を残すので、後から経緯をたどれる。
 */

import {
  addDays, buf, dateOnly, dateTime, diffDays, int, intOrNull, num, str, text, today, sameRowVer } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { nextTaskNo } from './numbering.js';

/** 未完了とみなさない状態。 */
const CLOSED_STATUS = [Codes.WorkDone, Codes.WorkClosed, Codes.WorkCanceled];

/*
 * NVARCHAR(MAX) の列 (Description) は、必ず SELECT の最後に置く。
 * ODBC は長い列を読んだ後に前の列へ戻れず、
 * 「記述子のインデックスが無効です」になるため。
 */
const SELECT = `
SELECT t.TaskId, t.TaskNo, t.Title, t.TaskType, t.Priority, t.Status, t.ProgressRate,
       t.RequesterUserId, ru.UserName AS RequesterName,
       t.AssigneeUserId, au.UserName AS AssigneeName,
       t.DeptCode, d.DeptName, t.ParentTaskId, pt.TaskNo AS ParentTaskNo,
       t.StartDate, t.DueDate, t.DoneDate, t.EstimatedHours, t.ActualHours,
       t.RelatedType, t.RelatedId,
       t.CreatedAt, t.CreatedByUserId, t.UpdatedAt, t.UpdatedByUserId, t.RowVer,
       t.Description
FROM dbo.t_task t
INNER JOIN dbo.m_user ru ON ru.UserId = t.RequesterUserId
LEFT JOIN dbo.m_user au ON au.UserId = t.AssigneeUserId
LEFT JOIN dbo.m_department d ON d.DeptCode = t.DeptCode
LEFT JOIN dbo.t_task pt ON pt.TaskId = t.ParentTaskId`;

function shape(r) {
  const status = text(r.Status);
  const priority = text(r.Priority);
  const dueDate = dateOnly(r.DueDate);
  const estimatedHours = num(r.EstimatedHours);
  const actualHours = num(r.ActualHours);

  const isOpen = !CLOSED_STATUS.includes(status);
  const now = today();

  return {
    taskId: int(r.TaskId),
    taskNo: text(r.TaskNo),
    title: text(r.Title),
    description: str(r.Description),
    taskType: text(r.TaskType),
    priority,
    priorityName: Codes.PriorityName(priority),
    status,
    statusName: Codes.WorkTaskStatusName(status),
    progressRate: int(r.ProgressRate),
    requesterUserId: int(r.RequesterUserId),
    requesterName: str(r.RequesterName),
    assigneeUserId: intOrNull(r.AssigneeUserId),
    assigneeName: str(r.AssigneeName),
    deptCode: str(r.DeptCode),
    deptName: str(r.DeptName),
    parentTaskId: intOrNull(r.ParentTaskId),
    parentTaskNo: str(r.ParentTaskNo),
    startDate: dateOnly(r.StartDate),
    dueDate,
    doneDate: dateOnly(r.DoneDate),
    estimatedHours,
    actualHours,
    relatedType: str(r.RelatedType),
    relatedId: intOrNull(r.RelatedId),
    relatedName: null,
    isOpen,
    isEditable: status !== Codes.WorkCanceled,
    isOverdue: isOpen && !!dueDate && dueDate < now,
    daysToDue: dueDate ? diffDays(now, dueDate) : null,
    // 見積に対する実績の割合 (%)。見積が 0 のときは出さない
    hourRate: estimatedHours > 0 ? Math.round(actualHours / estimatedHours * 1000) / 10 : 0,
    isOverEstimate: estimatedHours > 0 && actualHours > estimatedHours,
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
    comments: [],
    watchers: [],
  };
}

export class TaskService {
  constructor(db, audit) {
    this.db = db;
    this.audit = audit;
  }

  /*============================================================
   * 参照
   *==========================================================*/

  async get(taskId, withDetails = true) {
    const row = await this.db.first(`${SELECT} WHERE t.TaskId = @Id;`, { Id: taskId });
    if (!row) return null;

    const t = shape(row);
    if (!withDetails) return t;

    t.comments = await this.listComments(taskId);

    const watchers = await this.db.query(
      'SELECT UserId FROM dbo.t_task_watcher WHERE TaskId = @Id;', { Id: taskId });
    t.watchers = watchers.map((w) => int(w.UserId));

    t.relatedName = await this.#relatedName(t.relatedType, t.relatedId);
    return t;
  }

  async search(f = {}) {
    const rows = await this.db.query(`${SELECT}
WHERE (@Status IS NULL OR t.Status = @Status)
  AND (@Priority IS NULL OR t.Priority = @Priority)
  AND (@Assignee IS NULL OR t.AssigneeUserId = @Assignee)
  AND (@Requester IS NULL OR t.RequesterUserId = @Requester)
  AND (@Dept IS NULL OR t.DeptCode = @Dept)
  AND (@RelatedType IS NULL OR (t.RelatedType = @RelatedType AND t.RelatedId = @RelatedId))
  AND (@OpenOnly = 0 OR t.Status NOT IN (N'DONE', N'CLOSED', N'CANCELED'))
  AND (@OverdueOnly = 0 OR (t.DueDate < CAST(SYSDATETIME() AS DATE)
                            AND t.Status NOT IN (N'DONE', N'CLOSED', N'CANCELED')))
  AND (@Keyword IS NULL OR t.Title LIKE @Keyword OR t.TaskNo LIKE @Keyword
       OR t.Description LIKE @Keyword)
ORDER BY CASE t.Priority WHEN N'URGENT' THEN 0 WHEN N'HIGH' THEN 1 WHEN N'NORMAL' THEN 2 ELSE 3 END,
         CASE WHEN t.DueDate IS NULL THEN 1 ELSE 0 END, t.DueDate, t.TaskId DESC;`, {
      Status: f.status || null,
      Priority: f.priority || null,
      Assignee: f.assigneeUserId ?? null,
      Requester: f.requesterUserId ?? null,
      Dept: f.deptCode || null,
      RelatedType: f.relatedType || null,
      RelatedId: f.relatedId ?? null,
      OpenOnly: f.openOnly ? 1 : 0,
      OverdueOnly: f.overdueOnly ? 1 : 0,
      Keyword: f.keyword ? `%${String(f.keyword).trim()}%` : null,
    });

    return rows.map(shape);
  }

  async listComments(taskId) {
    const rows = await this.db.query(`
SELECT c.TaskCommentId, c.TaskId, c.StatusBefore, c.StatusAfter,
       c.ProgressBefore, c.ProgressAfter, c.AssigneeBefore, bu.UserName AS AssigneeBeforeName,
       c.AssigneeAfter, au.UserName AS AssigneeAfterName, c.SpentHours,
       c.CreatedAt, c.CreatedByUserId, u.UserName AS CreatedByName,
       c.Comment
FROM dbo.t_task_comment c
INNER JOIN dbo.m_user u ON u.UserId = c.CreatedByUserId
LEFT JOIN dbo.m_user bu ON bu.UserId = c.AssigneeBefore
LEFT JOIN dbo.m_user au ON au.UserId = c.AssigneeAfter
WHERE c.TaskId = @Id
ORDER BY c.CreatedAt, c.TaskCommentId;`, { Id: taskId });

    return rows.map((r) => {
      const statusBefore = str(r.StatusBefore);
      const statusAfter = str(r.StatusAfter);

      return {
        taskCommentId: int(r.TaskCommentId),
        taskId: int(r.TaskId),
        comment: str(r.Comment),
        statusBefore,
        statusBeforeName: statusBefore ? Codes.WorkTaskStatusName(statusBefore) : null,
        statusAfter,
        statusAfterName: statusAfter ? Codes.WorkTaskStatusName(statusAfter) : null,
        progressBefore: intOrNull(r.ProgressBefore),
        progressAfter: intOrNull(r.ProgressAfter),
        assigneeBefore: intOrNull(r.AssigneeBefore),
        assigneeBeforeName: str(r.AssigneeBeforeName),
        assigneeAfter: intOrNull(r.AssigneeAfter),
        assigneeAfterName: str(r.AssigneeAfterName),
        spentHours: num(r.SpentHours),
        createdAt: dateTime(r.CreatedAt),
        createdByUserId: int(r.CreatedByUserId),
        createdByName: str(r.CreatedByName),
      };
    });
  }

  /** 自分が担当している未完了の作業 (ダッシュボード用)。 */
  myOpenTasks(user) {
    return this.search({ assigneeUserId: user.userId, openOnly: true });
  }

  /** 担当者ごとの未完了件数 (負荷の目安)。 */
  async workloadSummary() {
    const rows = await this.db.query(`
SELECT u.UserId, u.UserName,
       COUNT(*) AS OpenCount,
       SUM(CASE WHEN t.DueDate < CAST(SYSDATETIME() AS DATE) THEN 1 ELSE 0 END) AS OverdueCount
FROM dbo.t_task t
INNER JOIN dbo.m_user u ON u.UserId = t.AssigneeUserId
WHERE t.Status NOT IN (N'DONE', N'CLOSED', N'CANCELED')
GROUP BY u.UserId, u.UserName
ORDER BY COUNT(*) DESC;`);

    return rows.map((r) => ({
      userId: int(r.UserId),
      userName: text(r.UserName),
      openCount: int(r.OpenCount),
      overdueCount: int(r.OverdueCount),
    }));
  }

  /*============================================================
   * 登録・更新
   *==========================================================*/

  validate(t) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    const progress = int(t.progressRate);
    const estimated = num(t.estimatedHours);
    const actual = num(t.actualHours);

    if (!String(t.title ?? '').trim()) err('件名', '件名を入力してください。');
    if (progress < 0 || progress > 100) err('進捗', '進捗は 0〜100% の範囲で入力してください。');
    if (estimated < 0 || actual < 0) err('工数', '工数に負の値は入力できません。');

    if (t.startDate && t.dueDate && t.dueDate < t.startDate) {
      err('期限', '期限は開始日以降にしてください。');
    }

    if (t.status !== Codes.WorkNew && !t.assigneeUserId) {
      err('担当者', '担当者を決めてから状態を進めてください。');
    }

    if (t.status === Codes.WorkDone && progress !== 100) {
      warn('進捗', '完了にしますが進捗が 100% ではありません。');
    }

    const isOpen = !CLOSED_STATUS.includes(t.status);
    if (isOpen && t.dueDate && t.dueDate < today()) {
      warn('期限', `期限 ${t.dueDate} を過ぎています。`);
    }

    if (estimated > 0 && actual > estimated) {
      warn('工数', `実績 ${actual}h が見積 ${estimated}h を超えています。`);
    }

    return issues;
  }

  /**
   * 作業依頼を登録・更新する。
   * 状態・進捗・担当者が変わった場合は、その差分を履歴に残す。
   */
  async save(actor, t, comment = null, spentHours = 0) {
    const errors = this.validate(t).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    const hours = num(spentHours);

    const taskId = await this.db.transaction(async (tx) => {
      let statusBefore = null;
      let progressBefore = null;
      let assigneeBefore = null;

      const ps = {
        Title: String(t.title).trim(), Desc: trim(t.description),
        Type: t.taskType || 'REQUEST', Priority: t.priority || Codes.PrioNormal,
        Status: t.status || Codes.WorkNew, Progress: int(t.progressRate),
        Requester: int(t.requesterUserId) || actor.userId,
        Assignee: t.assigneeUserId ?? null,
        Dept: trim(t.deptCode), Parent: t.parentTaskId ?? null,
        Start: t.startDate || null, Due: t.dueDate || null, Done: t.doneDate || null,
        Est: num(t.estimatedHours), Act: num(t.actualHours),
        RelType: trim(t.relatedType), RelId: t.relatedId ?? null,
        User: actor.userId,
      };

      let id = int(t.taskId);

      if (!id) {
        const taskNo = await nextTaskNo(tx, today());

        id = int(await tx.scalar(`
INSERT INTO dbo.t_task
 (TaskNo, Title, Description, TaskType, Priority, Status, ProgressRate,
  RequesterUserId, AssigneeUserId, DeptCode, ParentTaskId, StartDate, DueDate, DoneDate,
  EstimatedHours, ActualHours, RelatedType, RelatedId, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.TaskId
VALUES (@No, @Title, @Desc, @Type, @Priority, @Status, @Progress,
        @Requester, @Assignee, @Dept, @Parent, @Start, @Due, @Done,
        @Est, @Act, @RelType, @RelId, @User, @User);`, { ...ps, No: taskNo }));

        await auditTx(tx, actor, 'TASK_CREATED', id,
          `${taskNo} ${ps.Title} (担当 ${t.assigneeName ?? '未割当'})`);
      } else {
        const cur = await tx.first(`
SELECT TaskNo, Status, ProgressRate, AssigneeUserId, RowVer
FROM dbo.t_task WITH (UPDLOCK) WHERE TaskId = @Id;`, { Id: id });

        if (!cur) throw new BusinessError('対象の作業依頼が見つかりません。');
        if (t.rowVer && !sameRowVer(cur.RowVer, t.rowVer)) {
          throw new BusinessError('他の利用者がこの作業依頼を更新しました。画面を再表示してからやり直してください。');
        }

        statusBefore = text(cur.Status);
        progressBefore = int(cur.ProgressRate);
        assigneeBefore = intOrNull(cur.AssigneeUserId);

        await tx.execute(`
UPDATE dbo.t_task
SET Title = @Title, Description = @Desc, TaskType = @Type, Priority = @Priority,
    Status = @Status, ProgressRate = @Progress, AssigneeUserId = @Assignee, DeptCode = @Dept,
    ParentTaskId = @Parent, StartDate = @Start, DueDate = @Due, DoneDate = @Done,
    EstimatedHours = @Est, ActualHours = @Act, RelatedType = @RelType, RelatedId = @RelId,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE TaskId = @Id;`, { ...ps, Id: id });

        await auditTx(tx, actor, 'TASK_UPDATED', id, `${text(cur.TaskNo)} ${ps.Title}`);
      }

      // 変更かコメントがあれば履歴に残す
      const changed = statusBefore !== ps.Status
        || progressBefore !== ps.Progress
        || assigneeBefore !== ps.Assignee;

      if (changed || String(comment ?? '').trim() || hours > 0) {
        await tx.execute(`
INSERT INTO dbo.t_task_comment
 (TaskId, Comment, StatusBefore, StatusAfter, ProgressBefore, ProgressAfter,
  AssigneeBefore, AssigneeAfter, SpentHours, CreatedByUserId)
VALUES (@Id, @Comment, @SB, @SA, @PB, @PA, @AB, @AA, @Hours, @User);`, {
          Id: id, Comment: trim(comment),
          SB: statusBefore, SA: ps.Status,
          PB: progressBefore, PA: ps.Progress,
          AB: assigneeBefore, AA: ps.Assignee,
          Hours: hours, User: actor.userId,
        });
      }

      if (hours > 0) {
        await tx.execute(
          'UPDATE dbo.t_task SET ActualHours = ActualHours + @Hours WHERE TaskId = @Id;',
          { Id: id, Hours: hours });
      }

      // 担当者は自動的にウォッチャーにする (経過が追えるように)
      if (ps.Assignee) {
        await tx.execute(`
MERGE dbo.t_task_watcher WITH (HOLDLOCK) AS w
USING (SELECT @Id AS TaskId, @User AS UserId) AS s
    ON w.TaskId = s.TaskId AND w.UserId = s.UserId
WHEN NOT MATCHED THEN INSERT (TaskId, UserId) VALUES (@Id, @User);`,
          { Id: id, User: ps.Assignee });
      }

      return id;
    });

    return this.get(taskId);
  }

  /** 担当者を割り当てる。状態が「新規」なら「担当割当」に進める。 */
  async assign(actor, taskId, assigneeUserId, comment = null) {
    const task = await this.get(taskId, false);
    if (!task) throw new BusinessError('対象の作業依頼が見つかりません。');
    if (!task.isEditable) throw new BusinessError('取り消した作業依頼は変更できません。');

    task.assigneeUserId = assigneeUserId;
    if (task.status === Codes.WorkNew) task.status = Codes.WorkAssigned;

    return this.save(actor, task, comment);
  }

  /**
   * 進捗と状態を更新する。作業時間を足すこともできる。
   * 完了にすると進捗を 100% にし、完了日を入れる。
   */
  async updateProgress(actor, taskId, status, progressRate, spentHours = 0, comment = null) {
    const task = await this.get(taskId, false);
    if (!task) throw new BusinessError('対象の作業依頼が見つかりません。');
    if (!task.isEditable) throw new BusinessError('取り消した作業依頼は変更できません。');

    task.status = status;
    task.progressRate = int(progressRate);

    if (status === Codes.WorkDone || status === Codes.WorkClosed) {
      task.progressRate = 100;
      task.doneDate = task.doneDate ?? today();
    } else if (status === Codes.WorkInProgress && !task.startDate) {
      task.startDate = today();
    }

    return this.save(actor, task, comment, spentHours);
  }

  /** コメントだけを追加する。 */
  async addComment(actor, taskId, comment, spentHours = 0) {
    const hours = num(spentHours);

    if (!String(comment ?? '').trim() && hours <= 0) {
      throw new BusinessError('コメントか作業時間を入力してください。');
    }

    await this.db.transaction(async (tx) => {
      const exists = await tx.scalar('SELECT 1 AS N FROM dbo.t_task WHERE TaskId = @Id;', { Id: taskId });
      if (exists === null || exists === undefined) {
        throw new BusinessError('対象の作業依頼が見つかりません。');
      }

      await tx.execute(`
INSERT INTO dbo.t_task_comment (TaskId, Comment, SpentHours, CreatedByUserId)
VALUES (@Id, @Comment, @Hours, @User);`,
        { Id: taskId, Comment: trim(comment), Hours: hours, User: actor.userId });

      if (hours > 0) {
        await tx.execute(
          'UPDATE dbo.t_task SET ActualHours = ActualHours + @Hours WHERE TaskId = @Id;',
          { Id: taskId, Hours: hours });
      }
    });

    return this.get(taskId);
  }

  async cancel(actor, taskId, reason) {
    if (!String(reason ?? '').trim()) {
      throw new BusinessError('取り消す理由を入力してください。');
    }

    const task = await this.get(taskId, false);
    if (!task) throw new BusinessError('対象の作業依頼が見つかりません。');

    task.status = Codes.WorkCanceled;
    return this.save(actor, task, `取消 : ${String(reason).trim()}`);
  }

  async delete(actor, taskId) {
    await this.db.transaction(async (tx) => {
      const task = await tx.first(
        'SELECT TaskNo, Status FROM dbo.t_task WITH (UPDLOCK) WHERE TaskId = @Id;', { Id: taskId });

      if (!task) throw new BusinessError('対象の作業依頼が見つかりません。');

      const children = int(await tx.scalar(
        'SELECT COUNT(*) FROM dbo.t_task WHERE ParentTaskId = @Id;', { Id: taskId }));

      if (children > 0) {
        throw new BusinessError(`子の作業依頼が ${children} 件あります。先にそちらを削除してください。`);
      }

      await tx.execute('DELETE FROM dbo.t_task WHERE TaskId = @Id;', { Id: taskId });
      await auditTx(tx, actor, 'TASK_DELETED', taskId, text(task.TaskNo));
    });
  }

  /*============================================================
   * 補助
   *==========================================================*/

  /** 関連する伝票の表示名。 */
  async #relatedName(relatedType, relatedId) {
    if (!relatedType || !relatedId) return null;

    const sql = {
      PROJECT: 'SELECT ProjectCode + N\' \' + ProjectName AS N FROM dbo.m_project WHERE ProjectId = @Id;',
      REQUEST: 'SELECT RequestNo + N\' \' + Title AS N FROM dbo.t_general_request WHERE RequestId = @Id;',
      ORDER: 'SELECT OrderNo + N\' \' + Title AS N FROM dbo.t_purchase_order WHERE PurchaseOrderId = @Id;',
      INVOICE: 'SELECT InvoiceNo + N\' \' + Title AS N FROM dbo.t_invoice WHERE InvoiceId = @Id;',
      LOT: 'SELECT LotNo AS N FROM dbo.t_lot WHERE LotId = @Id;',
    }[String(relatedType).toUpperCase()];

    if (!sql) return null;
    return str(await this.db.scalar(sql, { Id: relatedId }));
  }

  /** 関連づけできる伝票の候補。 */
  async listRelated(relatedType) {
    const sql = {
      PROJECT: `SELECT TOP 200 ProjectId AS Id, ProjectCode + N' ' + ProjectName AS Name
                FROM dbo.m_project ORDER BY ProjectCode DESC;`,
      REQUEST: `SELECT TOP 200 RequestId AS Id, RequestNo + N' ' + Title AS Name
                FROM dbo.t_general_request ORDER BY RequestId DESC;`,
      ORDER: `SELECT TOP 200 PurchaseOrderId AS Id, OrderNo + N' ' + Title AS Name
              FROM dbo.t_purchase_order ORDER BY PurchaseOrderId DESC;`,
      INVOICE: `SELECT TOP 200 InvoiceId AS Id, InvoiceNo + N' ' + Title AS Name
                FROM dbo.t_invoice ORDER BY InvoiceId DESC;`,
      LOT: 'SELECT TOP 200 LotId AS Id, LotNo AS Name FROM dbo.t_lot ORDER BY LotId DESC;',
    }[String(relatedType ?? '').toUpperCase()];

    if (!sql) return [];

    const rows = await this.db.query(sql);
    return rows.map((r) => ({ id: int(r.Id), name: text(r.Name) }));
  }

  /** 新規作成用の作業依頼 (既定値入り)。 */
  createNew(actor) {
    const start = today();
    return {
      taskId: 0,
      taskNo: '',
      title: '',
      description: null,
      taskType: 'REQUEST',
      priority: Codes.PrioNormal,
      priorityName: Codes.PriorityName(Codes.PrioNormal),
      status: Codes.WorkNew,
      statusName: Codes.WorkTaskStatusName(Codes.WorkNew),
      progressRate: 0,
      requesterUserId: actor.userId,
      requesterName: actor.userName,
      assigneeUserId: null,
      assigneeName: null,
      deptCode: actor.deptCode,
      deptName: actor.deptName ?? null,
      parentTaskId: null,
      startDate: start,
      dueDate: addDays(start, 7),
      doneDate: null,
      estimatedHours: 0,
      actualHours: 0,
      relatedType: null,
      relatedId: null,
      relatedName: null,
      isOpen: true,
      isEditable: true,
      isOverdue: false,
      hourRate: 0,
      isOverEstimate: false,
      rowVer: null,
      comments: [],
      watchers: [],
    };
  }
}

/*============================================================
 * 共通
 *==========================================================*/

async function auditTx(tx, actor, eventType, taskId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'TASK', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(taskId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function trim(s) {
  const t = String(s ?? '').trim();
  return t || null;
}
