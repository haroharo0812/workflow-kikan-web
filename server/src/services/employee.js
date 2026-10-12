/**
 * 社員マスタ。C# 版の EmployeeService に対応する。
 *
 * 個人情報を扱うため、参照・更新とも部門長・経理・役員・管理者に限る。
 * 所属・役職・基本給・在籍状況が変わったときは、自動で人事履歴に残す。
 */

import { bool, buf, dateOnly, dateTime, int, intOrNull, num, numOrNull, str, text, today } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';

const SELECT = `
SELECT e.EmployeeId, e.EmployeeNo, e.UserId, u.LoginId AS UserLoginId,
       e.LastName, e.FirstName, e.LastNameKana, e.FirstNameKana, e.Gender, e.BirthDate,
       e.DeptCode, d.DeptName, e.PositionCode, p.PositionName,
       ISNULL(p.Allowance, 0) AS PositionAllowance, ISNULL(p.IsManager, 0) AS IsManagerPosition,
       e.EmploymentType, e.Status, e.HireDate, e.RetireDate,
       e.PostalCode, e.Address, e.Phone, e.EmergencyName, e.EmergencyPhone,
       e.BasicSalary, e.CommuteAllowance, e.DependentCount, e.HasSpouse,
       e.HealthInsured, e.PensionInsured, e.EmploymentInsured, e.ResidentTax,
       e.Remarks, e.CreatedAt, e.UpdatedAt, e.RowVer
FROM dbo.m_employee e
INNER JOIN dbo.m_department d ON d.DeptCode = e.DeptCode
LEFT JOIN dbo.m_position p ON p.PositionCode = e.PositionCode
LEFT JOIN dbo.m_user u ON u.UserId = e.UserId`;

function shape(r) {
  const status = text(r.Status);
  const employmentType = text(r.EmploymentType);
  const lastName = text(r.LastName);
  const firstName = text(r.FirstName);
  const lastNameKana = str(r.LastNameKana);
  const firstNameKana = str(r.FirstNameKana);
  const birthDate = dateOnly(r.BirthDate);
  const employeeNo = text(r.EmployeeNo);
  const fullName = `${lastName} ${firstName}`;

  return {
    employeeId: int(r.EmployeeId),
    employeeNo,
    userId: intOrNull(r.UserId),
    userLoginId: str(r.UserLoginId),
    lastName,
    firstName,
    lastNameKana,
    firstNameKana,
    fullName,
    fullNameKana: `${lastNameKana ?? ''} ${firstNameKana ?? ''}`.trim(),
    displayName: `${employeeNo} ${fullName}`,
    gender: str(r.Gender),
    genderName: Codes.GenderName(str(r.Gender)),
    birthDate,
    age: ageAt(birthDate, today()),
    deptCode: text(r.DeptCode),
    deptName: str(r.DeptName),
    positionCode: str(r.PositionCode),
    positionName: str(r.PositionName),
    positionAllowance: num(r.PositionAllowance),
    isManagerPosition: bool(r.IsManagerPosition),
    employmentType,
    employmentTypeName: Codes.EmploymentTypeName(employmentType),
    status,
    statusName: Codes.EmployeeStatusName(status),
    isActive: status === Codes.EmpActive,
    isPayrollTarget: status === Codes.EmpActive,
    hireDate: dateOnly(r.HireDate),
    retireDate: dateOnly(r.RetireDate),
    postalCode: str(r.PostalCode),
    address: str(r.Address),
    phone: str(r.Phone),
    emergencyName: str(r.EmergencyName),
    emergencyPhone: str(r.EmergencyPhone),
    basicSalary: num(r.BasicSalary),
    commuteAllowance: num(r.CommuteAllowance),
    dependentCount: int(r.DependentCount),
    hasSpouse: bool(r.HasSpouse),
    healthInsured: bool(r.HealthInsured),
    pensionInsured: bool(r.PensionInsured),
    employmentInsured: bool(r.EmploymentInsured),
    residentTax: num(r.ResidentTax),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    updatedAt: dateTime(r.UpdatedAt),
    rowVer: buf(r.RowVer),
    fixedPays: [],
  };
}

export class EmployeeService {
  constructor(db, audit) {
    this.db = db;
    this.audit = audit;
  }

  /*--- 参照 ---*/

  async search(f = {}) {
    const rows = await this.db.query(`${SELECT}
WHERE (@Dept IS NULL OR e.DeptCode = @Dept)
  AND (@Status IS NULL OR e.Status = @Status)
  AND (@Type IS NULL OR e.EmploymentType = @Type)
  AND (@Keyword IS NULL
       OR e.EmployeeNo LIKE @Keyword
       OR e.LastName + e.FirstName LIKE @Keyword
       OR ISNULL(e.LastNameKana, N'') + ISNULL(e.FirstNameKana, N'') LIKE @Keyword)
ORDER BY e.EmployeeNo;`, {
      Dept: f.deptCode || null, Status: f.status || null, Type: f.employmentType || null,
      Keyword: f.keyword ? `%${String(f.keyword).trim()}%` : null,
    });
    return rows.map(shape);
  }

  async get(employeeId) {
    const row = await this.db.first(`${SELECT} WHERE e.EmployeeId = @Id;`, { Id: employeeId });
    if (!row) return null;

    const e = shape(row);
    e.fixedPays = await this.listFixedPays(employeeId);
    return e;
  }

  /** ログインしている利用者に対応する社員。給与明細の自己参照に使う。 */
  async getByUserId(userId) {
    const row = await this.db.first(`${SELECT} WHERE e.UserId = @Id;`, { Id: userId });
    return row ? shape(row) : null;
  }

  /** 給与計算の対象になる社員 (在籍者のみ)。 */
  async listPayrollTargets() {
    const rows = await this.db.query(
      `${SELECT} WHERE e.Status = @Active ORDER BY e.EmployeeNo;`, { Active: Codes.EmpActive });

    const list = rows.map(shape);
    for (const e of list) e.fixedPays = await this.listFixedPays(e.employeeId);
    return list;
  }

  async listPositions(activeOnly = true) {
    const rows = await this.db.query(`
SELECT PositionCode, PositionName, Allowance, IsManager, DisplayOrder, IsActive
FROM dbo.m_position
WHERE (@ActiveOnly = 0 OR IsActive = 1)
ORDER BY DisplayOrder, PositionCode;`, { ActiveOnly: activeOnly ? 1 : 0 });

    return rows.map((r) => ({
      positionCode: text(r.PositionCode),
      positionName: text(r.PositionName),
      allowance: num(r.Allowance),
      isManager: bool(r.IsManager),
      displayOrder: int(r.DisplayOrder),
      isActive: bool(r.IsActive),
    }));
  }

  async listHistory(employeeId) {
    const rows = await this.db.query(`
SELECT h.HistoryId, h.EmployeeId, h.EventDate, h.EventType,
       h.DeptCode, d.DeptName, h.PositionCode, p.PositionName,
       h.BasicSalary, h.Description, h.CreatedAt, h.CreatedByUserId, u.UserName AS CreatedByName
FROM dbo.t_employee_history h
LEFT JOIN dbo.m_department d ON d.DeptCode = h.DeptCode
LEFT JOIN dbo.m_position p ON p.PositionCode = h.PositionCode
LEFT JOIN dbo.m_user u ON u.UserId = h.CreatedByUserId
WHERE h.EmployeeId = @Id
ORDER BY h.EventDate DESC, h.HistoryId DESC;`, { Id: employeeId });

    return rows.map((r) => {
      const eventType = text(r.EventType);
      const deptName = str(r.DeptName);
      const positionName = str(r.PositionName);
      const basicSalary = numOrNull(r.BasicSalary);

      // 異動後の所属・役職・給与を 1 行の文にまとめる
      const parts = [];
      if (deptName) parts.push(deptName);
      if (positionName) parts.push(positionName);
      if (basicSalary !== null) parts.push(`基本給 ${yen(basicSalary)}円`);

      return {
        historyId: int(r.HistoryId),
        employeeId: int(r.EmployeeId),
        eventDate: dateOnly(r.EventDate),
        eventType,
        eventTypeName: Codes.HrEventName(eventType),
        deptCode: str(r.DeptCode),
        deptName,
        positionCode: str(r.PositionCode),
        positionName,
        basicSalary,
        changeText: parts.join(' / '),
        description: str(r.Description),
        createdAt: dateTime(r.CreatedAt),
        createdByUserId: int(r.CreatedByUserId),
        createdByName: str(r.CreatedByName),
      };
    });
  }

  async listFixedPays(employeeId) {
    const rows = await this.db.query(`
SELECT ep.EmployeePayId, ep.EmployeeId, ep.PayItemCode, pi.PayItemName, pi.ItemType,
       ep.Amount, ep.ValidFrom, ep.ValidTo, ep.Remarks
FROM dbo.m_employee_pay ep
INNER JOIN dbo.m_pay_item pi ON pi.PayItemCode = ep.PayItemCode
WHERE ep.EmployeeId = @Id
ORDER BY pi.DisplayOrder, ep.PayItemCode;`, { Id: employeeId });

    return rows.map((r) => ({
      employeePayId: int(r.EmployeePayId),
      employeeId: int(r.EmployeeId),
      payItemCode: text(r.PayItemCode),
      payItemName: str(r.PayItemName),
      itemType: str(r.ItemType),
      amount: num(r.Amount),
      validFrom: dateOnly(r.ValidFrom),
      validTo: dateOnly(r.ValidTo),
      remarks: str(r.Remarks),
    }));
  }

  async listPayItems(activeOnly = true) {
    const rows = await this.db.query(`
SELECT PayItemCode, PayItemName, ItemType, CalcType, IsTaxable, IsInsuranceBase, IsOvertimeBase,
       AccountCode, DisplayOrder, IsActive
FROM dbo.m_pay_item
WHERE (@ActiveOnly = 0 OR IsActive = 1)
ORDER BY DisplayOrder, PayItemCode;`, { ActiveOnly: activeOnly ? 1 : 0 });

    return rows.map((r) => ({
      payItemCode: text(r.PayItemCode),
      payItemName: text(r.PayItemName),
      itemType: text(r.ItemType),
      itemTypeName: Codes.PayItemTypeName(text(r.ItemType)),
      calcType: text(r.CalcType),
      isTaxable: bool(r.IsTaxable),
      isInsuranceBase: bool(r.IsInsuranceBase),
      isOvertimeBase: bool(r.IsOvertimeBase),
      accountCode: str(r.AccountCode),
      displayOrder: int(r.DisplayOrder),
      isActive: bool(r.IsActive),
    }));
  }

  /*--- 登録・更新 ---*/

  validate(e) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    if (!String(e.employeeNo ?? '').trim()) err('社員番号', '社員番号を入力してください。');
    if (!String(e.lastName ?? '').trim() || !String(e.firstName ?? '').trim()) {
      err('氏名', '姓と名を入力してください。');
    }
    if (!String(e.deptCode ?? '').trim()) err('所属', '所属部門を選んでください。');

    if (e.basicSalary < 0 || e.commuteAllowance < 0 || e.residentTax < 0) {
      err('金額', '金額にマイナスは指定できません。');
    }

    if (e.retireDate && e.retireDate < e.hireDate) {
      err('退職日', '退職日は入社日以降にしてください。');
    }
    if (e.status === Codes.EmpRetired && !e.retireDate) {
      err('退職日', '退職の社員には退職日を入力してください。');
    }
    if (e.status !== Codes.EmpRetired && e.retireDate) {
      warn('退職日', '退職日が入っていますが、在籍状況が退職になっていません。');
    }

    if (e.birthDate && e.birthDate > today()) {
      err('生年月日', '生年月日が未来の日付になっています。');
    }

    if (e.status === Codes.EmpActive && e.basicSalary <= 0 && e.employmentType !== Codes.EmpPart) {
      warn('基本給', '基本給が 0 円です。給与計算では支給が発生しません。');
    }
    if (!e.birthDate) {
      warn('生年月日', '生年月日が未入力です。介護保険料の判定ができません。');
    }

    return issues;
  }

  async save(actor, e) {
    requirePermission(actor);

    const errors = this.validate(e).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((x) => `[${x.target}] ${x.message}`).join('\n'));
    }

    const id = await this.db.transaction(async (tx) => {
      const dup = int(await tx.scalar(
        'SELECT COUNT(*) AS n FROM dbo.m_employee WHERE EmployeeNo = @No AND EmployeeId <> @Id;',
        { No: String(e.employeeNo).trim(), Id: e.employeeId }));
      if (dup > 0) throw new BusinessError(`社員番号 ${e.employeeNo} は既に使われています。`);

      if (e.userId) {
        const dupUser = int(await tx.scalar(
          'SELECT COUNT(*) AS n FROM dbo.m_employee WHERE UserId = @U AND EmployeeId <> @Id;',
          { U: e.userId, Id: e.employeeId }));
        if (dupUser > 0) throw new BusinessError('この利用者は既に別の社員に紐づいています。');
      }

      const ps = {
        No: String(e.employeeNo).trim(), UserId: e.userId ?? null,
        LastName: String(e.lastName).trim(), FirstName: String(e.firstName).trim(),
        LastKana: trim(e.lastNameKana), FirstKana: trim(e.firstNameKana),
        Gender: trim(e.gender), Birth: e.birthDate || null,
        Dept: e.deptCode, Position: trim(e.positionCode),
        Type: e.employmentType, Status: e.status,
        Hire: e.hireDate, Retire: e.retireDate || null,
        Postal: trim(e.postalCode), Address: trim(e.address), Phone: trim(e.phone),
        EmName: trim(e.emergencyName), EmPhone: trim(e.emergencyPhone),
        Basic: e.basicSalary, Commute: e.commuteAllowance,
        Dep: int(e.dependentCount), Spouse: !!e.hasSpouse,
        Health: !!e.healthInsured, Pension: !!e.pensionInsured,
        EmpIns: !!e.employmentInsured, ResTax: e.residentTax,
        Remarks: trim(e.remarks), User: actor.userId,
      };

      let employeeId = e.employeeId;

      if (!employeeId) {
        employeeId = int(await tx.scalar(`
INSERT INTO dbo.m_employee
 (EmployeeNo, UserId, LastName, FirstName, LastNameKana, FirstNameKana, Gender, BirthDate,
  DeptCode, PositionCode, EmploymentType, Status, HireDate, RetireDate,
  PostalCode, Address, Phone, EmergencyName, EmergencyPhone,
  BasicSalary, CommuteAllowance, DependentCount, HasSpouse,
  HealthInsured, PensionInsured, EmploymentInsured, ResidentTax, Remarks,
  CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.EmployeeId
VALUES
 (@No, @UserId, @LastName, @FirstName, @LastKana, @FirstKana, @Gender, @Birth,
  @Dept, @Position, @Type, @Status, @Hire, @Retire,
  @Postal, @Address, @Phone, @EmName, @EmPhone,
  @Basic, @Commute, @Dep, @Spouse,
  @Health, @Pension, @EmpIns, @ResTax, @Remarks,
  @User, @User);`, ps));

        // 入社の記録を自動で残す
        await addHistoryInternal(tx, actor, employeeId, e.hireDate, Codes.HrHire,
          e.deptCode, e.positionCode, e.basicSalary, '入社');

        await auditTx(tx, actor, 'EMPLOYEE_CREATED', employeeId,
          `${e.employeeNo} ${e.lastName} ${e.firstName}`);
      } else {
        const cur = await tx.first(`
SELECT DeptCode, PositionCode, BasicSalary, Status, RowVer
FROM dbo.m_employee WITH (UPDLOCK) WHERE EmployeeId = @Id;`, { Id: employeeId });
        if (!cur) throw new BusinessError('対象の社員が見つかりません。');

        if (e.rowVer && !sameRowVer(cur.RowVer, e.rowVer)) {
          throw new BusinessError('他の利用者がこの社員を更新しました。画面を再表示してからやり直してください。');
        }

        await tx.execute(`
UPDATE dbo.m_employee
SET EmployeeNo = @No, UserId = @UserId, LastName = @LastName, FirstName = @FirstName,
    LastNameKana = @LastKana, FirstNameKana = @FirstKana, Gender = @Gender, BirthDate = @Birth,
    DeptCode = @Dept, PositionCode = @Position, EmploymentType = @Type, Status = @Status,
    HireDate = @Hire, RetireDate = @Retire,
    PostalCode = @Postal, Address = @Address, Phone = @Phone,
    EmergencyName = @EmName, EmergencyPhone = @EmPhone,
    BasicSalary = @Basic, CommuteAllowance = @Commute, DependentCount = @Dep, HasSpouse = @Spouse,
    HealthInsured = @Health, PensionInsured = @Pension, EmploymentInsured = @EmpIns,
    ResidentTax = @ResTax, Remarks = @Remarks,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE EmployeeId = @Id;`, { ...ps, Id: employeeId });

        // 所属・役職・基本給・在籍状況が変わったら履歴に残す
        await recordChange(tx, actor, { ...e, employeeId },
          text(cur.DeptCode), str(cur.PositionCode), num(cur.BasicSalary), text(cur.Status));

        await auditTx(tx, actor, 'EMPLOYEE_UPDATED', employeeId,
          `${e.employeeNo} ${e.lastName} ${e.firstName}`);
      }

      await saveFixedPays(tx, employeeId, e.fixedPays ?? []);
      return employeeId;
    });

    return this.get(id);
  }

  /** 人事異動を手で追加する (発令日をさかのぼって登録できる)。 */
  async addHistory(actor, h) {
    requirePermission(actor);
    if (!h.employeeId) throw new BusinessError('対象の社員を選んでください。');

    await this.db.transaction((tx) => addHistoryInternal(tx, actor, h.employeeId, h.eventDate,
      h.eventType, h.deptCode, h.positionCode, h.basicSalary, h.description));

    return this.listHistory(h.employeeId);
  }

  async deleteHistory(actor, historyId) {
    requirePermission(actor);
    await this.db.execute('DELETE FROM dbo.t_employee_history WHERE HistoryId = @Id;', { Id: historyId });
  }

  /** 社員を削除する。給与計算や手配に使われていれば消さない。 */
  async delete(actor, employeeId) {
    requirePermission(actor);

    await this.db.transaction(async (tx) => {
      const used = int(await tx.scalar(`
SELECT (SELECT COUNT(*) FROM dbo.t_payroll_detail WHERE EmployeeId = @Id)
     + (SELECT COUNT(*) FROM dbo.t_assignment WHERE EmployeeId = @Id)
     + (SELECT COUNT(*) FROM dbo.t_withholding_slip WHERE EmployeeId = @Id) AS n;`,
        { Id: employeeId }));

      if (used > 0) {
        throw new BusinessError(
          '給与計算・人員手配・源泉徴収票で使われているため削除できません。退職に変更してください。');
      }

      const no = text(await tx.scalar(
        'SELECT EmployeeNo FROM dbo.m_employee WHERE EmployeeId = @Id;', { Id: employeeId }));

      await tx.execute('DELETE FROM dbo.m_employee WHERE EmployeeId = @Id;', { Id: employeeId });
      await auditTx(tx, actor, 'EMPLOYEE_DELETED', employeeId, no);
    });
  }

  /** 新規登録用の社員 (既定値入り)。 */
  createNew() {
    return {
      employeeId: 0, employeeNo: '', userId: null,
      lastName: '', firstName: '', lastNameKana: '', firstNameKana: '',
      gender: '', birthDate: null,
      deptCode: '', positionCode: '',
      employmentType: Codes.EmpRegular, status: Codes.EmpActive,
      hireDate: today(), retireDate: null,
      postalCode: '', address: '', phone: '', emergencyName: '', emergencyPhone: '',
      basicSalary: 0, commuteAllowance: 0, dependentCount: 0, hasSpouse: false,
      healthInsured: true, pensionInsured: true, employmentInsured: true, residentTax: 0,
      remarks: '', rowVer: null,
      fixedPays: [],
    };
  }
}

/*--- 補助 ---*/

/** 更新前後を比べ、意味のある変更だけを履歴にする。 */
async function recordChange(tx, actor, e, oldDept, oldPosition, oldBasic, oldStatus) {
  const now = today();

  if (e.status !== oldStatus) {
    const type = e.status === Codes.EmpRetired ? Codes.HrRetire
      : e.status === Codes.EmpLeave ? Codes.HrLeave
        : oldStatus === Codes.EmpLeave ? Codes.HrReturn
          : Codes.HrTransfer;

    const date = type === Codes.HrRetire && e.retireDate ? e.retireDate : now;

    await addHistoryInternal(tx, actor, e.employeeId, date, type, e.deptCode, e.positionCode, null,
      `${Codes.EmployeeStatusName(oldStatus)} → ${Codes.EmployeeStatusName(e.status)}`);
  }

  if (String(e.deptCode ?? '') !== String(oldDept ?? '')) {
    await addHistoryInternal(tx, actor, e.employeeId, now, Codes.HrTransfer,
      e.deptCode, e.positionCode, null, '所属の変更');
  }

  if (String(e.positionCode ?? '') !== String(oldPosition ?? '')) {
    // 役職手当の大小で昇格・降格を分ける
    const allowanceOf = async (code) => (code
      ? num(await tx.scalar(
        'SELECT ISNULL(MAX(Allowance), 0) AS n FROM dbo.m_position WHERE PositionCode = @P;',
        { P: code }))
      : 0);

    const newAllow = await allowanceOf(e.positionCode);
    const oldAllow = await allowanceOf(oldPosition);

    await addHistoryInternal(tx, actor, e.employeeId, now,
      newAllow >= oldAllow ? Codes.HrPromote : Codes.HrDemote,
      e.deptCode, e.positionCode, null, '役職の変更');
  }

  if (e.basicSalary !== oldBasic) {
    await addHistoryInternal(tx, actor, e.employeeId, now, Codes.HrSalary,
      null, null, e.basicSalary, `基本給 ${yen(oldBasic)} 円 → ${yen(e.basicSalary)} 円`);
  }
}

async function addHistoryInternal(tx, actor, employeeId, date, type, dept, position,
  basicSalary, description) {
  return int(await tx.scalar(`
INSERT INTO dbo.t_employee_history
 (EmployeeId, EventDate, EventType, DeptCode, PositionCode, BasicSalary, Description, CreatedByUserId)
OUTPUT INSERTED.HistoryId
VALUES (@Id, @Date, @Type, @Dept, @Position, @Basic, @Desc, @User);`, {
    Id: employeeId, Date: date, Type: type,
    Dept: trim(dept), Position: trim(position),
    Basic: basicSalary === null || basicSalary === undefined ? null : Number(basicSalary),
    Desc: trim(description), User: actor.userId,
  }));
}

async function saveFixedPays(tx, employeeId, fixedPays) {
  await tx.execute('DELETE FROM dbo.m_employee_pay WHERE EmployeeId = @Id;', { Id: employeeId });

  for (const p of fixedPays.filter((x) => String(x.payItemCode ?? '').trim())) {
    await tx.execute(`
INSERT INTO dbo.m_employee_pay (EmployeeId, PayItemCode, Amount, ValidFrom, ValidTo, Remarks)
VALUES (@Id, @Code, @Amount, @From, @To, @Remarks);`, {
      Id: employeeId, Code: p.payItemCode, Amount: num(p.amount),
      From: p.validFrom || null, To: p.validTo || null, Remarks: trim(p.remarks),
    });
  }
}

/** 基準日時点の年齢。介護保険の加算の判定に使う。 */
export function ageAt(birthDate, baseDate) {
  if (!birthDate) return null;

  const b = new Date(`${birthDate}T00:00:00`);
  const d = new Date(`${baseDate}T00:00:00`);

  let age = d.getFullYear() - b.getFullYear();
  if (d.getMonth() < b.getMonth() || (d.getMonth() === b.getMonth() && d.getDate() < b.getDate())) {
    age--;
  }
  return age;
}

/** 個人情報を扱うため、部門長・経理・役員・管理者だけに開放する。 */
export function requirePermission(actor) {
  if (canEditEmployee(actor)) return;
  throw new BusinessError('社員情報の登録・変更は部門長・経理・役員・システム管理者だけが行えます。');
}

export function canEditEmployee(actor) {
  return [Codes.RoleManager, Codes.RoleAccounting, Codes.RoleExecutive, Codes.RoleAdmin]
    .includes(actor.roleCode);
}

async function auditTx(tx, actor, eventType, employeeId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'EMPLOYEE', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(employeeId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function trim(s) {
  const t = String(s ?? '').trim();
  return t || null;
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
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
