/**
 * 人員手配。C# 版の AssignmentService に対応する。
 *
 * 工事・製造ロット・作業依頼に対して「いつ・誰を・どれだけ」割り当てるかを決める。
 * 同じ人が同じ日に重ねて手配されていないかを確かめられるように、
 * 稼働率 (1 日の何割をその手配に充てるか) を持たせている。
 *
 * ここで扱うのは予定であり、実際にかかった時間は工数入力 (工事) や
 * 工程実績 (製造) で記録する。
 */

import { buf, dateOnly, dateTime, int, intOrNull, num, str, text } from '../db/values.js';
import { addDays, iso, parse } from '../lib/dates.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';

/** 予定として生きている手配 (重なりの計算に入れる)。 */
const LIVE_STATUS = [Codes.AsgPlanned, Codes.AsgConfirmed];

/** 対象の表示名。手配の種別ごとに引く先が違う。 */
const TARGET_NAME_SQL = `
       CASE a.TargetType
            WHEN N'PROJECT' THEN (SELECT p.ProjectCode + N' ' + p.ProjectName
                                  FROM dbo.m_project p WHERE p.ProjectId = a.TargetId)
            WHEN N'LOT'     THEN (SELECT l.LotNo + N' ' + pr.ProductName
                                  FROM dbo.t_lot l
                                  INNER JOIN dbo.m_product pr ON pr.ProductCode = l.ProductCode
                                  WHERE l.LotId = a.TargetId)
            WHEN N'TASK'    THEN (SELECT t.TaskNo + N' ' + t.Title
                                  FROM dbo.t_task t WHERE t.TaskId = a.TargetId)
            ELSE NULL
       END AS TargetName`;

const SELECT = `
SELECT a.AssignmentId, a.TargetType, a.TargetId,
${TARGET_NAME_SQL},
       a.EmployeeId, e.EmployeeNo, e.LastName + N' ' + e.FirstName AS EmployeeName,
       e.DeptCode, d.DeptName,
       a.RoleName, a.StartDate, a.EndDate, a.AllocationRate, a.PlannedHours,
       a.Status, a.Remarks, a.CreatedAt, a.UpdatedAt, a.RowVer
FROM dbo.t_assignment a
INNER JOIN dbo.m_employee e ON e.EmployeeId = a.EmployeeId
INNER JOIN dbo.m_department d ON d.DeptCode = e.DeptCode`;

function shape(r) {
  const status = text(r.Status);
  const targetType = text(r.TargetType);
  const startDate = dateOnly(r.StartDate);
  const endDate = dateOnly(r.EndDate);

  return {
    assignmentId: int(r.AssignmentId),
    targetType,
    targetTypeName: Codes.AssignTargetName(targetType),
    targetId: int(r.TargetId),
    targetName: str(r.TargetName),
    employeeId: int(r.EmployeeId),
    employeeNo: str(r.EmployeeNo),
    employeeName: str(r.EmployeeName),
    deptCode: str(r.DeptCode),
    deptName: str(r.DeptName),
    roleName: str(r.RoleName),
    startDate,
    endDate,
    periodText: `${startDate} 〜 ${endDate}`,
    days: dayCount(startDate, endDate),
    allocationRate: int(r.AllocationRate),
    plannedHours: num(r.PlannedHours),
    status,
    statusName: Codes.AssignStatusName(status),
    isActive: LIVE_STATUS.includes(status),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    updatedAt: dateTime(r.UpdatedAt),
    rowVer: buf(r.RowVer),
    overlapRate: 0,
  };
}

function dayCount(from, to) {
  if (!from || !to) return 0;
  return Math.floor((parse(to) - parse(from)) / 86400000) + 1;
}

export class AssignmentService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  /*============================================================
   * 参照
   *==========================================================*/

  async search(f = {}) {
    const rows = await this.db.query(`${SELECT}
WHERE (@Type IS NULL OR a.TargetType = @Type)
  AND (@TargetId IS NULL OR a.TargetId = @TargetId)
  AND (@EmployeeId IS NULL OR a.EmployeeId = @EmployeeId)
  AND (@Dept IS NULL OR e.DeptCode = @Dept)
  AND (@Status IS NULL OR a.Status = @Status)
  AND (@IncludeCanceled = 1 OR a.Status <> @Canceled)
  AND (@From IS NULL OR a.EndDate >= @From)
  AND (@To IS NULL OR a.StartDate <= @To)
ORDER BY a.StartDate, e.EmployeeNo, a.AssignmentId;`, {
      Type: f.targetType || null,
      TargetId: f.targetId ?? null,
      EmployeeId: f.employeeId ?? null,
      Dept: f.deptCode || null,
      Status: f.status || null,
      Canceled: Codes.AsgCanceled,
      IncludeCanceled: f.includeCanceled ? 1 : 0,
      From: f.from || null,
      To: f.to || null,
    });

    const list = rows.map(shape);
    await this.fillOverlap(list);
    return list;
  }

  async get(assignmentId) {
    const row = await this.db.first(`${SELECT} WHERE a.AssignmentId = @Id;`, { Id: assignmentId });
    if (!row) return null;

    const a = shape(row);
    a.overlapRate = await this.maxOverlapRate(a.employeeId, a.startDate, a.endDate, null);
    return a;
  }

  /** 手配ごとに、同じ社員で期間が重なる手配の稼働率の合計 (自分を含む) を入れる。 */
  async fillOverlap(list) {
    if (list.length === 0) return;

    const employeeIds = new Set(list.map((a) => a.employeeId));
    const from = list.reduce((m, a) => (a.startDate < m ? a.startDate : m), list[0].startDate);
    const to = list.reduce((m, a) => (a.endDate > m ? a.endDate : m), list[0].endDate);

    // 対象の社員の手配をまとめて読み、日ごとに重ね合わせる
    const rows = await this.db.query(`
SELECT EmployeeId, StartDate, EndDate, AllocationRate
FROM dbo.t_assignment
WHERE Status IN (@Planned, @Confirmed) AND EndDate >= @From AND StartDate <= @To;`,
      { Planned: Codes.AsgPlanned, Confirmed: Codes.AsgConfirmed, From: from, To: to });

    const all = rows
      .map((r) => ({
        employeeId: int(r.EmployeeId),
        start: dateOnly(r.StartDate),
        end: dateOnly(r.EndDate),
        rate: int(r.AllocationRate),
      }))
      .filter((x) => employeeIds.has(x.employeeId));

    for (const a of list) {
      const same = all.filter((x) => x.employeeId === a.employeeId
        && x.start <= a.endDate && x.end >= a.startDate);

      // 重なりが最も濃くなる日の合計をとる。手配の開始日は必ず候補に入る
      const days = new Set(same.map((x) => (x.start > a.startDate ? x.start : a.startDate)));
      const peaks = [...days].map((d) =>
        same.filter((x) => x.start <= d && x.end >= d).reduce((s, x) => s + x.rate, 0));

      a.overlapRate = peaks.length > 0 ? Math.max(...peaks) : a.allocationRate;
    }
  }

  /**
   * 指定した社員が、その期間に手配されている稼働率の最大値。
   * 手配を保存する前の重複確認に使う (自分自身は除ける)。
   */
  async maxOverlapRate(employeeId, from, to, excludeAssignmentId = null) {
    const rows = await this.db.query(`
SELECT StartDate, EndDate, AllocationRate
FROM dbo.t_assignment
WHERE EmployeeId = @E AND Status IN (@Planned, @Confirmed)
  AND EndDate >= @From AND StartDate <= @To
  AND (@Exclude IS NULL OR AssignmentId <> @Exclude);`, {
      E: employeeId, Planned: Codes.AsgPlanned, Confirmed: Codes.AsgConfirmed,
      From: from, To: to, Exclude: excludeAssignmentId ?? null,
    });

    if (rows.length === 0) return 0;

    const items = rows.map((r) => ({
      start: dateOnly(r.StartDate), end: dateOnly(r.EndDate), rate: int(r.AllocationRate),
    }));

    // 手配の開始日だけを見れば、重なりが最も濃くなる日を必ず拾える
    const days = new Set(items.map((x) => (x.start < from ? from : x.start)));
    return Math.max(...[...days].map((d) =>
      items.filter((x) => x.start <= d && x.end >= d).reduce((s, x) => s + x.rate, 0)));
  }

  /** 期間内に手配が重なっている社員の一覧 (画面の注意表示に使う)。 */
  async listOverBooked(from, to, maxRate = null) {
    const limit = maxRate ?? await this.maxRate();
    const list = await this.search({ from, to });
    return list.filter((a) => a.isActive && a.overlapRate > limit);
  }

  /** 社員ごとの手配の状況。空いている人を探すのに使う。 */
  async workload(from, to, deptCode = null, maxRate = null) {
    const limit = maxRate ?? await this.maxRate();

    const employees = await this.db.query(`
SELECT e.EmployeeId, e.EmployeeNo, e.LastName + N' ' + e.FirstName AS Name,
       e.DeptCode, d.DeptName
FROM dbo.m_employee e
INNER JOIN dbo.m_department d ON d.DeptCode = e.DeptCode
WHERE e.Status = @Active AND (@Dept IS NULL OR e.DeptCode = @Dept)
ORDER BY e.EmployeeNo;`, { Active: Codes.EmpActive, Dept: deptCode || null });

    const rows = await this.db.query(`
SELECT EmployeeId, StartDate, EndDate, AllocationRate, PlannedHours
FROM dbo.t_assignment
WHERE Status IN (@Planned, @Confirmed) AND EndDate >= @From AND StartDate <= @To;`,
      { Planned: Codes.AsgPlanned, Confirmed: Codes.AsgConfirmed, From: from, To: to });

    const all = rows.map((r) => ({
      employeeId: int(r.EmployeeId),
      start: dateOnly(r.StartDate),
      end: dateOnly(r.EndDate),
      rate: int(r.AllocationRate),
      hours: num(r.PlannedHours),
    }));

    // 期間の日数ぶん走査するので、長すぎる期間は締める
    const days = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      days.push(d);
      if (days.length > 400) break;
    }

    return employees.map((r) => {
      const employeeId = int(r.EmployeeId);
      const mine = all.filter((x) => x.employeeId === employeeId);

      let overBookedDays = 0;
      let peakRate = 0;

      for (const d of days) {
        const rate = mine.filter((x) => x.start <= d && x.end >= d).reduce((s, x) => s + x.rate, 0);
        if (rate > limit) overBookedDays++;
        if (rate > peakRate) peakRate = rate;
      }

      return {
        employeeId,
        employeeNo: text(r.EmployeeNo),
        employeeName: text(r.Name),
        deptCode: text(r.DeptCode),
        deptName: text(r.DeptName),
        count: mine.length,
        plannedHours: mine.reduce((s, x) => s + x.hours, 0),
        peakRate,
        overBookedDays,
        isFree: mine.length === 0,
      };
    });
  }

  /** 手配の対象として選べるもの (工事・ロット・作業依頼)。 */
  async listTargets(targetType) {
    const sql = {
      [Codes.AsgProject]: `
SELECT ProjectId AS Id, ProjectCode + N' ' + ProjectName AS Name
FROM dbo.m_project WHERE Status IN (N'PLANNED', N'ORDERED', N'ACTIVE') ORDER BY ProjectCode;`,
      [Codes.AsgLot]: `
SELECT l.LotId AS Id, l.LotNo + N' ' + p.ProductName AS Name
FROM dbo.t_lot l INNER JOIN dbo.m_product p ON p.ProductCode = l.ProductCode
WHERE l.Status <> N'CANCELED' ORDER BY l.LotNo;`,
      [Codes.AsgTask]: `
SELECT TaskId AS Id, TaskNo + N' ' + Title AS Name
FROM dbo.t_task WHERE Status NOT IN (N'CLOSED', N'CANCELED') ORDER BY TaskNo;`,
    }[targetType];

    if (!sql) return [];

    const rows = await this.db.query(sql);
    return rows.map((r) => ({ id: int(r.Id), name: text(r.Name) }));
  }

  /*============================================================
   * 登録・更新
   *==========================================================*/

  validate(a, maxRate, overlapRate) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    if (!(a.targetId > 0)) err('対象', '手配する工事・ロット・作業依頼を選んでください。');
    if (!(a.employeeId > 0)) err('社員', '手配する社員を選んでください。');
    if (!a.startDate || !a.endDate) err('期間', '開始日と終了日を指定してください。');
    else if (a.endDate < a.startDate) err('期間', '終了日は開始日以降にしてください。');

    const rate = Number(a.allocationRate);
    if (!(rate >= 1 && rate <= 100)) err('稼働率', '稼働率は 1〜100% で指定してください。');
    if (Number(a.plannedHours) < 0) err('予定工数', '予定工数にマイナスは指定できません。');

    const isActive = LIVE_STATUS.includes(a.status);

    // 重複は止めない。応援や短時間の掛け持ちは実務で起こるため、注意にとどめる
    if (isActive && overlapRate + rate > maxRate) {
      warn('重複',
        `この期間は他の手配と合わせて ${overlapRate + rate}% になります (上限 ${maxRate}%)。`);
    }

    if (Number(a.plannedHours) === 0 && isActive) warn('予定工数', '予定工数が 0 時間です。');

    return issues;
  }

  /** 保存前の検証。重複の注意は含めるが、保存は止めない。 */
  async validateForSave(a) {
    const maxRate = await this.maxRate();

    const overlap = a.employeeId > 0 && a.startDate && a.endDate
      ? await this.maxOverlapRate(a.employeeId, a.startDate, a.endDate, a.assignmentId || null)
      : 0;

    return { issues: this.validate(a, maxRate, overlap), maxRate, overlapRate: overlap };
  }

  async save(actor, a) {
    const { issues } = await this.validateForSave(a);
    const errors = issues.filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    const status = a.status || Codes.AsgPlanned;

    const assignmentId = await this.db.transaction(async (tx) => {
      await requireTargetExists(tx, a);

      const ps = {
        Type: a.targetType, TargetId: a.targetId, Employee: a.employeeId,
        Role: trim(a.roleName), Start: a.startDate, End: a.endDate,
        Rate: int(a.allocationRate), Hours: num(a.plannedHours), Status: status,
        Remarks: trim(a.remarks), User: actor.userId,
      };

      if (!a.assignmentId) {
        const id = int(await tx.scalar(`
INSERT INTO dbo.t_assignment
 (TargetType, TargetId, EmployeeId, RoleName, StartDate, EndDate, AllocationRate,
  PlannedHours, Status, Remarks, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.AssignmentId
VALUES (@Type, @TargetId, @Employee, @Role, @Start, @End, @Rate,
        @Hours, @Status, @Remarks, @User, @User);`, ps));

        await auditTx(tx, actor, 'ASSIGNMENT_CREATED', id,
          `${Codes.AssignTargetName(a.targetType)} ${a.startDate} 〜 ${a.endDate}`);
        return id;
      }

      const cur = await tx.first(
        'SELECT Status, RowVer FROM dbo.t_assignment WITH (UPDLOCK) WHERE AssignmentId = @Id;',
        { Id: a.assignmentId });

      if (!cur) throw new BusinessError('対象の手配が見つかりません。');
      if (text(cur.Status) === Codes.AsgDone) {
        throw new BusinessError('完了した手配は変更できません。');
      }
      if (a.rowVer && !sameRowVer(cur.RowVer, a.rowVer)) {
        throw new BusinessError('他の利用者がこの手配を更新しました。画面を再表示してからやり直してください。');
      }

      await tx.execute(`
UPDATE dbo.t_assignment
SET TargetType = @Type, TargetId = @TargetId, EmployeeId = @Employee, RoleName = @Role,
    StartDate = @Start, EndDate = @End, AllocationRate = @Rate, PlannedHours = @Hours,
    Status = @Status, Remarks = @Remarks,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE AssignmentId = @Id;`, { ...ps, Id: a.assignmentId });

      await auditTx(tx, actor, 'ASSIGNMENT_UPDATED', a.assignmentId,
        `${Codes.AssignTargetName(a.targetType)} ${a.startDate} 〜 ${a.endDate}`);

      return a.assignmentId;
    });

    return this.get(assignmentId);
  }

  /** 手配を確定する。 */
  confirm(actor, assignmentId) { return this.changeStatus(actor, assignmentId, Codes.AsgConfirmed); }

  /** 手配を完了にする。 */
  complete(actor, assignmentId) { return this.changeStatus(actor, assignmentId, Codes.AsgDone); }

  /** 手配を取り消す。記録は残す。 */
  cancel(actor, assignmentId) { return this.changeStatus(actor, assignmentId, Codes.AsgCanceled); }

  async changeStatus(actor, assignmentId, status) {
    await this.db.transaction(async (tx) => {
      const cur = text(await tx.scalar(
        'SELECT Status FROM dbo.t_assignment WITH (UPDLOCK) WHERE AssignmentId = @Id;',
        { Id: assignmentId }));

      if (!cur) throw new BusinessError('対象の手配が見つかりません。');
      if (cur === status) {
        throw new BusinessError(`この手配は既に${Codes.AssignStatusName(status)}です。`);
      }

      await tx.execute(`
UPDATE dbo.t_assignment
SET Status = @Status, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE AssignmentId = @Id;`, { Id: assignmentId, Status: status, User: actor.userId });

      await auditTx(tx, actor, 'ASSIGNMENT_STATUS', assignmentId,
        `${Codes.AssignStatusName(cur)} → ${Codes.AssignStatusName(status)}`);
    });

    return this.get(assignmentId);
  }

  async delete(actor, assignmentId) {
    await this.db.transaction(async (tx) => {
      const cur = text(await tx.scalar(
        'SELECT Status FROM dbo.t_assignment WITH (UPDLOCK) WHERE AssignmentId = @Id;',
        { Id: assignmentId }));

      if (!cur) throw new BusinessError('対象の手配が見つかりません。');
      if (cur === Codes.AsgDone) {
        throw new BusinessError('完了した手配は削除できません。記録として残してください。');
      }

      await tx.execute('DELETE FROM dbo.t_assignment WHERE AssignmentId = @Id;', { Id: assignmentId });
      await auditTx(tx, actor, 'ASSIGNMENT_DELETED', assignmentId, '');
    });
  }

  /** 新規手配の初期値。 */
  createNew(targetType = Codes.AsgProject) {
    const start = iso(new Date());
    return {
      assignmentId: 0,
      targetType,
      targetTypeName: Codes.AssignTargetName(targetType),
      targetId: 0,
      targetName: null,
      employeeId: 0,
      roleName: null,
      startDate: start,
      endDate: addDays(start, 6),
      allocationRate: 100,
      plannedHours: 0,
      status: Codes.AsgPlanned,
      statusName: Codes.AssignStatusName(Codes.AsgPlanned),
      remarks: null,
      rowVer: null,
      overlapRate: 0,
    };
  }

  /** 1 人が同じ日に手配される稼働率の上限(%)。 */
  async maxRate() {
    const v = Number(await this.master.getConfig(Codes.CfgAssignMaxRate, '100'));
    return Number.isFinite(v) && v > 0 ? Math.trunc(v) : 100;
  }
}

/** 手配先が実在するかを確かめる。存在しない ID を握らせない。 */
async function requireTargetExists(tx, a) {
  const sql = {
    [Codes.AsgProject]: 'SELECT COUNT(*) FROM dbo.m_project WHERE ProjectId = @Id;',
    [Codes.AsgLot]: 'SELECT COUNT(*) FROM dbo.t_lot WHERE LotId = @Id;',
    [Codes.AsgTask]: 'SELECT COUNT(*) FROM dbo.t_task WHERE TaskId = @Id;',
  }[a.targetType];

  if (!sql) throw new BusinessError('手配の対象の種別が正しくありません。');

  if (int(await tx.scalar(sql, { Id: a.targetId })) === 0) {
    throw new BusinessError(`手配の対象の${Codes.AssignTargetName(a.targetType)}が見つかりません。`);
  }
}

async function auditTx(tx, actor, eventType, assignmentId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'ASSIGNMENT', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(assignmentId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function trim(s) {
  const t = String(s ?? '').trim();
  return t || null;
}

/**
 * 行のバージョン (RowVer) が読み込んだときと同じか。
 * C# 版・Java 版と同じく不具合を修正: 以前は Buffer どうしを !== で比べていたため常に「違う」になり、
 * 既存のデータを画面から保存すると必ず「他の利用者が…更新しました」で止まっていた。
 * 画面から戻ってくる値は JSON にした Buffer ({ type: 'Buffer', data: [...] })・base64 文字列・Buffer のどれでもよい。
 */
function sameRowVer(current, given) {
  const a = buf(current);
  let b = null;
  if (Buffer.isBuffer(given)) b = given;
  else if (typeof given === 'string') b = Buffer.from(given, 'base64');
  else if (given && Array.isArray(given.data)) b = Buffer.from(given.data);
  else if (Array.isArray(given)) b = Buffer.from(given);
  else if (given) b = buf(given);
  return !!a && !!b && a.equals(b);
}
