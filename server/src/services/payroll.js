/**
 * 給与計算。C# 版の PayrollService に対応する。
 *
 *   年月ごとに 1 件の給与計算を作る
 *     → 在籍している社員を並べ、支給と控除を計算する
 *     → 勤務日数・時間外時間・その他控除は画面で直してから再計算する
 *     → 確定すると金額が固定され、給与仕訳が起票される
 *
 * 年が明けたら、その年の給与を集計して源泉徴収票を作る。
 *
 * 社会保険料と所得税の計算は payroll-calculator.js に分けてあり、
 * 料率はシステム設定から読む。制度改定はコードではなく設定の変更で吸収する。
 */

import { bool, buf, dateOnly, dateTime, int, intOrNull, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { createJournal, postJournal } from './journal.js';
import * as Calc from './payroll-calculator.js';

/** その他控除は給与項目マスタを持たない固定コード。 */
const OTHER_DEDUCTION = 'OTHERDED';

const SELECT = `
SELECT p.PayrollId, p.PeriodYm, p.PayDate, p.Title, p.Status,
       p.TotalEarning, p.TotalDeduction, p.TotalNet, p.EmployeeCount,
       p.JournalId, j.JournalNo, p.FixedAt, p.FixedByUserId, p.Remarks,
       p.CreatedAt, p.UpdatedAt, p.RowVer
FROM dbo.t_payroll p
LEFT JOIN dbo.t_journal j ON j.JournalId = p.JournalId`;

function shape(r) {
  const status = text(r.Status);
  const periodYm = text(r.PeriodYm);

  return {
    payrollId: int(r.PayrollId),
    periodYm,
    periodText: `${periodYm.slice(0, 4)}年${Number(periodYm.slice(4)) || ''}月`,
    payDate: dateOnly(r.PayDate),
    title: text(r.Title),
    status,
    statusName: Codes.PayrollStatusName(status),
    isFixed: status === Codes.PayrollFixed,
    totalEarning: num(r.TotalEarning),
    totalDeduction: num(r.TotalDeduction),
    totalNet: num(r.TotalNet),
    employeeCount: int(r.EmployeeCount),
    journalId: intOrNull(r.JournalId),
    journalNo: str(r.JournalNo),
    fixedAt: dateTime(r.FixedAt),
    fixedByUserId: intOrNull(r.FixedByUserId),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    updatedAt: dateTime(r.UpdatedAt),
    rowVer: buf(r.RowVer),
    details: [],
  };
}

const DETAIL_SELECT = `
SELECT d.PayrollDetailId, d.PayrollId, d.EmployeeId, e.EmployeeNo,
       e.LastName + N' ' + e.FirstName AS EmployeeName, e.DeptCode, dp.DeptName,
       d.WorkDays, d.OvertimeHours, d.TotalEarning, d.TaxableEarning, d.InsuranceBase,
       d.HealthInsurance, d.PensionInsurance, d.EmploymentInsurance,
       d.IncomeTax, d.ResidentTax, d.TotalDeduction, d.NetPay, d.Remarks
FROM dbo.t_payroll_detail d
INNER JOIN dbo.m_employee e ON e.EmployeeId = d.EmployeeId
INNER JOIN dbo.m_department dp ON dp.DeptCode = e.DeptCode`;

function shapeDetail(r) {
  const health = num(r.HealthInsurance);
  const pension = num(r.PensionInsurance);
  const empIns = num(r.EmploymentInsurance);

  return {
    payrollDetailId: int(r.PayrollDetailId),
    payrollId: int(r.PayrollId),
    employeeId: int(r.EmployeeId),
    employeeNo: str(r.EmployeeNo),
    employeeName: str(r.EmployeeName),
    deptCode: str(r.DeptCode),
    deptName: str(r.DeptName),
    workDays: num(r.WorkDays),
    overtimeHours: num(r.OvertimeHours),
    totalEarning: num(r.TotalEarning),
    taxableEarning: num(r.TaxableEarning),
    insuranceBase: num(r.InsuranceBase),
    healthInsurance: health,
    pensionInsurance: pension,
    employmentInsurance: empIns,
    socialInsurance: health + pension + empIns,
    incomeTax: num(r.IncomeTax),
    residentTax: num(r.ResidentTax),
    totalDeduction: num(r.TotalDeduction),
    netPay: num(r.NetPay),
    remarks: str(r.Remarks),
    lines: [],
  };
}

function shapeLine(r) {
  const itemType = str(r.ItemType);
  return {
    payrollLineId: int(r.PayrollLineId),
    payrollDetailId: int(r.PayrollDetailId),
    payItemCode: text(r.PayItemCode),
    payItemName: str(r.PayItemName),
    itemType,
    itemTypeName: Codes.PayItemTypeName(itemType),
    displayOrder: int(r.DisplayOrder),
    amount: num(r.Amount),
  };
}

export class PayrollService {
  constructor(db, audit, master, employees) {
    this.db = db;
    this.audit = audit;
    this.master = master;
    this.employees = employees;
  }

  /*============================================================
   * 料率・等級
   *==========================================================*/

  /** 料率をシステム設定から読む。設定が無い項目は既定値を使う。 */
  async loadRates() {
    const c = await this.master.loadConfig();

    const dec = (key, fallback) => {
      const v = Number(c[key]);
      return Number.isFinite(v) ? v : fallback;
    };

    return {
      healthRate: dec(Codes.CfgPayHealthRate, Calc.DEFAULT_RATES.healthRate),
      careRate: dec(Codes.CfgPayCareRate, Calc.DEFAULT_RATES.careRate),
      careAge: dec(Codes.CfgPayCareAge, Calc.DEFAULT_RATES.careAge),
      pensionRate: dec(Codes.CfgPayPensionRate, Calc.DEFAULT_RATES.pensionRate),
      employmentRate: dec(Codes.CfgPayEmpInsRate, Calc.DEFAULT_RATES.employmentRate),
      overtimeRate: dec(Codes.CfgPayOvertimeRate, Calc.DEFAULT_RATES.overtimeRate),
      monthlyHours: dec(Codes.CfgPayMonthlyHours, Calc.DEFAULT_RATES.monthlyHours),
      basicDeduction: dec(Codes.CfgPayBasicDeduction, Calc.DEFAULT_RATES.basicDeduction),
      dependentDeduction: dec(Codes.CfgPayDependentDed, Calc.DEFAULT_RATES.dependentDeduction),
    };
  }

  /** 標準報酬月額の等級表。 */
  async listGrades() {
    const rows = await this.db.query(`
SELECT GradeNo, PensionGradeNo, StandardAmount, LowerAmount, UpperAmount
FROM dbo.m_insurance_grade ORDER BY GradeNo;`);

    return rows.map((r) => ({
      gradeNo: int(r.GradeNo),
      pensionGradeNo: intOrNull(r.PensionGradeNo),
      standardAmount: num(r.StandardAmount),
      lowerAmount: num(r.LowerAmount),
      upperAmount: r.UpperAmount === null || r.UpperAmount === undefined ? null : num(r.UpperAmount),
      hasPension: intOrNull(r.PensionGradeNo) !== null,
    }));
  }

  /*============================================================
   * 参照
   *==========================================================*/

  async listPayrolls(year = null) {
    const rows = await this.db.query(`${SELECT}
WHERE (@Year IS NULL OR LEFT(p.PeriodYm, 4) = @Year)
ORDER BY p.PeriodYm DESC;`, { Year: year ? String(year) : null });

    return rows.map(shape);
  }

  async get(payrollId, withDetails = true) {
    const row = await this.db.first(`${SELECT} WHERE p.PayrollId = @Id;`, { Id: payrollId });
    if (!row) return null;

    const p = shape(row);
    if (!withDetails) return p;

    p.details = await this.listDetails(payrollId);

    const lines = await this.db.query(`
SELECT l.PayrollLineId, l.PayrollDetailId, l.PayItemCode, i.PayItemName, i.ItemType,
       i.DisplayOrder, l.Amount
FROM dbo.t_payroll_line l
INNER JOIN dbo.t_payroll_detail d ON d.PayrollDetailId = l.PayrollDetailId
INNER JOIN dbo.m_pay_item i ON i.PayItemCode = l.PayItemCode
WHERE d.PayrollId = @Id
ORDER BY i.DisplayOrder, l.PayItemCode;`, { Id: payrollId });

    const byDetail = new Map();
    for (const r of lines) {
      const line = shapeLine(r);
      if (!byDetail.has(line.payrollDetailId)) byDetail.set(line.payrollDetailId, []);
      byDetail.get(line.payrollDetailId).push(line);
    }
    for (const d of p.details) d.lines = byDetail.get(d.payrollDetailId) ?? [];

    return p;
  }

  async listDetails(payrollId) {
    const rows = await this.db.query(
      `${DETAIL_SELECT} WHERE d.PayrollId = @Id ORDER BY e.EmployeeNo;`, { Id: payrollId });
    return rows.map(shapeDetail);
  }

  /** 1 人分の給与明細 (給与明細書の印刷に使う)。 */
  async getDetail(payrollDetailId) {
    const row = await this.db.first(
      `${DETAIL_SELECT} WHERE d.PayrollDetailId = @Id;`, { Id: payrollDetailId });
    if (!row) return null;

    const d = shapeDetail(row);

    const lines = await this.db.query(`
SELECT l.PayrollLineId, l.PayrollDetailId, l.PayItemCode, i.PayItemName, i.ItemType,
       i.DisplayOrder, l.Amount
FROM dbo.t_payroll_line l
INNER JOIN dbo.m_pay_item i ON i.PayItemCode = l.PayItemCode
WHERE l.PayrollDetailId = @Id
ORDER BY i.DisplayOrder, l.PayItemCode;`, { Id: payrollDetailId });

    d.lines = lines.map(shapeLine);

    const header = await this.db.first(`${SELECT} WHERE p.PayrollId = @Id;`, { Id: d.payrollId });
    d.payroll = header ? shape(header) : null;
    return d;
  }

  /*============================================================
   * 給与計算
   *==========================================================*/

  /** 年月を指定して給与計算を作る。同じ年月は 1 件しか作れない。 */
  async create(actor, periodYm, payDate, title = null) {
    requirePermission(actor);

    const ym = String(periodYm ?? '');
    if (ym.length !== 6 || !/^\d{6}$/.test(ym)) {
      throw new BusinessError('対象年月は yyyyMM の形式で指定してください。');
    }
    if (!payDate) throw new BusinessError('支給日を指定してください。');

    return this.db.transaction(async (tx) => {
      const dup = int(await tx.scalar(
        'SELECT COUNT(*) FROM dbo.t_payroll WHERE PeriodYm = @Ym;', { Ym: ym }));

      if (dup > 0) {
        throw new BusinessError(`${ym.slice(0, 4)}年${Number(ym.slice(4))}月分は既に作成されています。`);
      }

      const name = String(title ?? '').trim()
        || `${ym.slice(0, 4)}年${Number(ym.slice(4))}月分 給与`;

      const payrollId = int(await tx.scalar(`
INSERT INTO dbo.t_payroll (PeriodYm, PayDate, Title, Status, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.PayrollId
VALUES (@Ym, @Date, @Title, @Status, @User, @User);`, {
        Ym: ym, Date: payDate, Title: name,
        Status: Codes.PayrollDraft, User: actor.userId,
      }));

      await auditTx(tx, actor, 'PAYROLL_CREATED', payrollId, name);
      return payrollId;
    });
  }

  /** 勤務日数・時間外時間・その他控除を保存する。金額は再計算で反映する。 */
  async saveInput(actor, payrollId, employeeId, input = {}) {
    requirePermission(actor);

    const workDays = num(input.workDays);
    const overtimeHours = num(input.overtimeHours);
    const otherDeduction = num(input.otherDeduction);

    if (workDays < 0 || overtimeHours < 0 || otherDeduction < 0) {
      throw new BusinessError('勤務日数・時間外時間・その他控除にマイナスは指定できません。');
    }

    await this.db.transaction(async (tx) => {
      await requireDraft(tx, payrollId);

      const detailId = intOrNull(await tx.scalar(`
SELECT PayrollDetailId FROM dbo.t_payroll_detail
WHERE PayrollId = @P AND EmployeeId = @E;`, { P: payrollId, E: employeeId }));

      if (detailId === null) {
        throw new BusinessError('この社員は給与計算の対象に含まれていません。先に計算を実行してください。');
      }

      await tx.execute(`
UPDATE dbo.t_payroll_detail
SET WorkDays = @Days, OvertimeHours = @Hours, Remarks = @Remarks
WHERE PayrollDetailId = @Id;`, {
        Id: detailId, Days: workDays, Hours: overtimeHours,
        Remarks: String(input.remarks ?? '').trim() || null,
      });

      await tx.execute(
        'DELETE FROM dbo.t_payroll_line WHERE PayrollDetailId = @Id AND PayItemCode = @Code;',
        { Id: detailId, Code: OTHER_DEDUCTION });

      if (otherDeduction > 0) {
        await tx.execute(`
INSERT INTO dbo.t_payroll_line (PayrollDetailId, PayItemCode, Amount)
VALUES (@Id, @Code, @Amount);`,
          { Id: detailId, Code: OTHER_DEDUCTION, Amount: otherDeduction });
      }
    });

    return this.get(payrollId);
  }

  /**
   * 給与を計算する。在籍している社員を対象にし、
   * 画面で入力済みの勤務日数・時間外時間・その他控除は引き継ぐ。
   */
  async calculate(actor, payrollId) {
    requirePermission(actor);

    const rates = await this.loadRates();
    const grades = await this.listGrades();

    const items = new Map();
    for (const i of await this.employees.listPayItems(false)) {
      items.set(i.payItemCode.toUpperCase(), i);
    }

    const employees = await this.employees.listPayrollTargets();

    await this.db.transaction(async (tx) => {
      const payroll = await requireDraft(tx, payrollId);

      // 画面で入力した値を残しておく
      const inputRows = await tx.query(`
SELECT d.EmployeeId, d.WorkDays, d.OvertimeHours, d.Remarks,
       ISNULL((SELECT SUM(Amount) FROM dbo.t_payroll_line l
               WHERE l.PayrollDetailId = d.PayrollDetailId AND l.PayItemCode = @Other), 0) AS OtherDed
FROM dbo.t_payroll_detail d WHERE d.PayrollId = @Id;`,
        { Id: payrollId, Other: OTHER_DEDUCTION });

      const inputs = new Map(inputRows.map((r) => [int(r.EmployeeId), {
        workDays: num(r.WorkDays),
        hours: num(r.OvertimeHours),
        remarks: str(r.Remarks),
        otherDed: num(r.OtherDed),
      }]));

      await tx.execute('DELETE FROM dbo.t_payroll_detail WHERE PayrollId = @Id;', { Id: payrollId });

      let totalEarning = 0;
      let totalDeduction = 0;
      let totalNet = 0;

      for (const e of employees) {
        const input = inputs.get(e.employeeId);

        const result = compute(e, rates, grades, items, payroll.payDate,
          input?.hours ?? 0, input?.otherDed ?? 0);

        const detailId = int(await tx.scalar(`
INSERT INTO dbo.t_payroll_detail
 (PayrollId, EmployeeId, WorkDays, OvertimeHours, TotalEarning, TaxableEarning, InsuranceBase,
  HealthInsurance, PensionInsurance, EmploymentInsurance, IncomeTax, ResidentTax,
  TotalDeduction, NetPay, Remarks)
OUTPUT INSERTED.PayrollDetailId
VALUES (@P, @E, @Days, @Hours, @Earn, @Taxable, @Base,
        @Health, @Pension, @EmpIns, @Tax, @ResTax, @Ded, @Net, @Remarks);`, {
          P: payrollId, E: e.employeeId,
          Days: input?.workDays ?? 0, Hours: input?.hours ?? 0,
          Earn: result.totalEarning, Taxable: result.taxableEarning,
          Base: result.insuranceBase, Health: result.healthInsurance,
          Pension: result.pensionInsurance, EmpIns: result.employmentInsurance,
          Tax: result.incomeTax, ResTax: result.residentTax,
          Ded: result.totalDeduction, Net: result.netPay,
          Remarks: input?.remarks ?? null,
        }));

        for (const line of result.lines) {
          if (line.amount === 0) continue;
          await tx.execute(`
INSERT INTO dbo.t_payroll_line (PayrollDetailId, PayItemCode, Amount)
VALUES (@Id, @Code, @Amount);`,
            { Id: detailId, Code: line.payItemCode, Amount: line.amount });
        }

        totalEarning += result.totalEarning;
        totalDeduction += result.totalDeduction;
        totalNet += result.netPay;
      }

      await tx.execute(`
UPDATE dbo.t_payroll
SET TotalEarning = @Earn, TotalDeduction = @Ded, TotalNet = @Net, EmployeeCount = @Count,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE PayrollId = @Id;`, {
        Id: payrollId, Earn: totalEarning, Ded: totalDeduction,
        Net: totalNet, Count: employees.length, User: actor.userId,
      });

      await auditTx(tx, actor, 'PAYROLL_CALCULATED', payrollId,
        `${employees.length}名 支給計 ${yen(totalEarning)}円`);
    });

    return this.get(payrollId);
  }

  /*============================================================
   * 確定・仕訳
   *==========================================================*/

  /**
   * 給与を確定し、給与仕訳を起票する。
   *
   *   借 給料手当 / 役員報酬   総支給額
   *   借 法定福利費            会社負担の社会保険料
   *   貸 預り金                本人負担の社会保険料 + 源泉所得税 + 住民税 + 会社負担分
   *   貸 未払金                差引支給額
   */
  async fix(actor, payrollId, post = true) {
    requirePermission(actor);

    const salaryAcc = await this.master.getConfig(Codes.CfgAccSalary, '6120');
    const officerAcc = await this.master.getConfig(Codes.CfgAccOfficerSalary, '6110');
    const welfareAcc = await this.master.getConfig(Codes.CfgAccLegalWelfare, '6130');
    const depositAcc = await this.master.getConfig(Codes.CfgAccDeposit, '2140');
    const payableAcc = await this.master.getConfig(Codes.CfgAccPayableOther, '2120');

    return this.db.transaction(async (tx) => {
      const payroll = await requireDraft(tx, payrollId);

      const rows = await tx.query(`
SELECT e.EmploymentType, e.DeptCode, d.TotalEarning, d.HealthInsurance, d.PensionInsurance,
       d.EmploymentInsurance, d.IncomeTax, d.ResidentTax, d.TotalDeduction, d.NetPay
FROM dbo.t_payroll_detail d
INNER JOIN dbo.m_employee e ON e.EmployeeId = d.EmployeeId
WHERE d.PayrollId = @Id;`, { Id: payrollId });

      if (rows.length === 0) {
        throw new BusinessError('計算されていません。先に計算を実行してください。');
      }

      const sum = (f) => rows.reduce((s, r) => s + f(r), 0);

      const officerPay = sum((r) => (text(r.EmploymentType) === Codes.EmpOfficer ? num(r.TotalEarning) : 0));
      const staffPay = sum((r) => (text(r.EmploymentType) === Codes.EmpOfficer ? 0 : num(r.TotalEarning)));

      // 健康保険・厚生年金は労使折半なので、会社負担は本人負担と同額とみなす
      const companyShare = sum((r) => num(r.HealthInsurance) + num(r.PensionInsurance));
      // C# 版・Java 版と同じく不具合を修正: 健保・厚年・雇用・所得税・住民税だけを預り金にしていたため、
      // その他控除 (OTHERDED) があると「差引支給額 = 総支給額 − 控除合計」との差だけ貸借が合わず、確定できなかった。
      // 控除合計 (その他控除を含む) をすべて預り金に計上する。
      const withheld = sum((r) => num(r.TotalDeduction));
      const net = sum((r) => num(r.NetPay));

      const lines = [];
      const add = (drCr, accountCode, amount, description) => {
        if (amount > 0) {
          lines.push({
            drCr, accountCode, deptCode: Codes.DeptCommon, amount, taxAmount: 0, description,
          });
        }
      };

      add(Codes.Debit, salaryAcc, staffPay, '給与');
      add(Codes.Debit, officerAcc, officerPay, '役員報酬');
      add(Codes.Debit, welfareAcc, companyShare, '社会保険料 会社負担分');
      add(Codes.Credit, depositAcc, withheld + companyShare, '社会保険料・源泉所得税・住民税の預り');
      add(Codes.Credit, payableAcc, net, '差引支給額');

      const journalId = await createJournal(tx, actor, {
        journalDate: payroll.payDate,
        journalType: Codes.JnlNormal,
        description: `${payroll.title} 給与計上`,
        status: Codes.JnlDraft,
        sourceType: 'PAYROLL',
        sourceId: payrollId,
        taxCalcMode: 'LINE',
        taxAdjustment: 0,
        lines,
      });

      if (post) await postJournal(tx, actor, journalId);

      await tx.execute(`
UPDATE dbo.t_payroll
SET Status = @Status, JournalId = @JournalId, FixedAt = SYSDATETIME(), FixedByUserId = @User,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE PayrollId = @Id;`, {
        Id: payrollId, Status: Codes.PayrollFixed, JournalId: journalId, User: actor.userId,
      });

      await auditTx(tx, actor, 'PAYROLL_FIXED', payrollId,
        `${payroll.title} 差引支給額 ${yen(net)}円`);

      return { payrollId, journalId };
    });
  }

  /** 計算中の給与を削除する。確定済みは消せない。 */
  async delete(actor, payrollId) {
    requirePermission(actor);

    await this.db.transaction(async (tx) => {
      const p = await requireDraft(tx, payrollId);

      await tx.execute('DELETE FROM dbo.t_payroll WHERE PayrollId = @Id;', { Id: payrollId });
      await auditTx(tx, actor, 'PAYROLL_DELETED', payrollId, p.title);
    });
  }

  /*============================================================
   * 源泉徴収票
   *==========================================================*/

  /**
   * 指定した年に確定した給与を集計し、社員ごとの源泉徴収票を作る。
   * 既にある年の分は作り直す (確定済みのものは残す)。
   */
  async createWithholdingSlips(actor, year) {
    requirePermission(actor);

    const rates = await this.loadRates();

    return this.db.transaction(async (tx) => {
      const sums = await tx.query(`
SELECT d.EmployeeId, e.DependentCount, e.HasSpouse,
       SUM(d.TaxableEarning) AS Payment,
       SUM(d.HealthInsurance + d.PensionInsurance + d.EmploymentInsurance) AS Social,
       SUM(d.IncomeTax) AS Tax
FROM dbo.t_payroll_detail d
INNER JOIN dbo.t_payroll p ON p.PayrollId = d.PayrollId
INNER JOIN dbo.m_employee e ON e.EmployeeId = d.EmployeeId
WHERE LEFT(p.PeriodYm, 4) = @Year AND p.Status = @Fixed
GROUP BY d.EmployeeId, e.DependentCount, e.HasSpouse;`,
        { Year: String(year), Fixed: Codes.PayrollFixed });

      if (sums.length === 0) {
        throw new BusinessError(`${year}年に確定した給与がありません。`);
      }

      await tx.execute(
        'DELETE FROM dbo.t_withholding_slip WHERE TargetYear = @Y AND Status = @Draft;',
        { Y: year, Draft: Codes.SlipDraft });

      let created = 0;
      for (const s of sums) {
        const employeeId = int(s.EmployeeId);

        const exists = int(await tx.scalar(
          'SELECT COUNT(*) FROM dbo.t_withholding_slip WHERE TargetYear = @Y AND EmployeeId = @E;',
          { Y: year, E: employeeId }));

        if (exists > 0) continue;   // 確定済みは作り直さない

        const payment = num(s.Payment);
        const social = num(s.Social);
        const hasSpouse = bool(s.HasSpouse);
        const dependentCount = int(s.DependentCount);

        const dependents = dependentCount + (hasSpouse ? 1 : 0);
        const empDeduction = Calc.employmentIncomeDeduction(payment);
        const afterDeduction = Math.max(0, payment - empDeduction);
        const deductionTotal = social + rates.basicDeduction + dependents * rates.dependentDeduction;

        await tx.execute(`
INSERT INTO dbo.t_withholding_slip
 (TargetYear, EmployeeId, PaymentAmount, EmploymentDeduction, IncomeAfterDeduction,
  SocialInsurance, DeductionTotal, WithholdingTax, DependentCount, HasSpouse, Status, CreatedByUserId)
VALUES (@Y, @E, @Payment, @EmpDed, @After, @Social, @DedTotal, @Tax, @Dep, @Spouse, @Status, @User);`, {
          Y: year, E: employeeId, Payment: payment,
          EmpDed: empDeduction, After: afterDeduction,
          Social: social, DedTotal: deductionTotal, Tax: num(s.Tax),
          Dep: dependentCount, Spouse: hasSpouse ? 1 : 0,
          Status: Codes.SlipDraft, User: actor.userId,
        });

        created++;
      }

      await auditTx(tx, actor, 'WITHHOLDING_CREATED', year, `${created}名分を作成`);
      return { year, created };
    });
  }

  async listSlips(year) {
    const rows = await this.db.query(`
SELECT s.SlipId, s.TargetYear, s.EmployeeId, e.EmployeeNo,
       e.LastName + N' ' + e.FirstName AS EmployeeName,
       ISNULL(e.LastNameKana, N'') + N' ' + ISNULL(e.FirstNameKana, N'') AS EmployeeKana,
       e.Address, p.PositionName,
       s.PaymentAmount, s.EmploymentDeduction, s.IncomeAfterDeduction, s.SocialInsurance,
       s.DeductionTotal, s.WithholdingTax, s.DependentCount, s.HasSpouse,
       s.Status, s.Remarks, s.CreatedAt
FROM dbo.t_withholding_slip s
INNER JOIN dbo.m_employee e ON e.EmployeeId = s.EmployeeId
LEFT JOIN dbo.m_position p ON p.PositionCode = e.PositionCode
WHERE s.TargetYear = @Year
ORDER BY e.EmployeeNo;`, { Year: year });

    return rows.map((r) => {
      const status = text(r.Status);
      return {
        slipId: int(r.SlipId),
        targetYear: int(r.TargetYear),
        employeeId: int(r.EmployeeId),
        employeeNo: str(r.EmployeeNo),
        employeeName: str(r.EmployeeName),
        employeeKana: str(r.EmployeeKana)?.trim() || null,
        address: str(r.Address),
        positionName: str(r.PositionName),
        paymentAmount: num(r.PaymentAmount),
        employmentDeduction: num(r.EmploymentDeduction),
        incomeAfterDeduction: num(r.IncomeAfterDeduction),
        socialInsurance: num(r.SocialInsurance),
        deductionTotal: num(r.DeductionTotal),
        withholdingTax: num(r.WithholdingTax),
        dependentCount: int(r.DependentCount),
        hasSpouse: bool(r.HasSpouse),
        status,
        statusName: status === Codes.SlipFixed ? '確定' : '作成中',
        isFixed: status === Codes.SlipFixed,
        remarks: str(r.Remarks),
        createdAt: dateTime(r.CreatedAt),
      };
    });
  }

  /** 源泉徴収票を確定する。以後は作り直しの対象から外れる。 */
  async fixSlip(actor, slipId) {
    requirePermission(actor);

    await this.db.transaction(async (tx) => {
      const updated = await tx.execute(
        'UPDATE dbo.t_withholding_slip SET Status = @Status WHERE SlipId = @Id;',
        { Id: slipId, Status: Codes.SlipFixed });

      if (!updated) throw new BusinessError('対象の源泉徴収票が見つかりません。');

      await auditTx(tx, actor, 'WITHHOLDING_FIXED', slipId, '');
    });
  }

  /** 源泉徴収票を作れる年の一覧 (確定済みの給与がある年)。 */
  async listSlipYears() {
    const rows = await this.db.query(`
SELECT LEFT(p.PeriodYm, 4) AS Y, COUNT(*) AS Cnt
FROM dbo.t_payroll p
WHERE p.Status = @Fixed
GROUP BY LEFT(p.PeriodYm, 4)
ORDER BY Y DESC;`, { Fixed: Codes.PayrollFixed });

    return rows.map((r) => ({ year: int(r.Y), payrollCount: int(r.Cnt) }));
  }
}

/*============================================================
 * 計算 (データベースに触れないので単体でも確かめられる)
 *==========================================================*/

/** 社員 1 人分の計算。 */
export function compute(e, rates, grades, items, payDate, overtimeHours, otherDeduction) {
  const lines = [];
  const item = (code) => items.get(String(code).toUpperCase());

  const add = (code, amount) => {
    if (!amount) return;
    const i = item(code);
    lines.push({
      payItemCode: code,
      payItemName: i?.payItemName ?? code,
      itemType: i?.itemType ?? Codes.PayEarning,
      displayOrder: i?.displayOrder ?? 100,
      amount,
    });
  };

  /*--- 支給 ---*/
  add(Codes.ItemBasic, e.basicSalary);
  add(Codes.ItemPosition, e.positionAllowance);

  for (const p of e.fixedPays ?? []) {
    if (!isValidOn(p, payDate)) continue;
    // 基本給・役職手当・通勤手当は社員マスタから求めるため、二重に足さない
    if ([Codes.ItemBasic, Codes.ItemPosition, Codes.ItemCommute].includes(p.payItemCode)) continue;
    add(p.payItemCode, p.amount);
  }

  // 時間外手当。管理監督者には付けない
  if (!e.isManagerPosition && overtimeHours > 0) {
    const otBase = lines
      .filter((l) => l.itemType === Codes.PayEarning && item(l.payItemCode)?.isOvertimeBase)
      .reduce((s, l) => s + l.amount, 0);

    add(Codes.ItemOvertime, Calc.overtime(otBase, overtimeHours, rates));
  }

  add(Codes.ItemCommute, e.commuteAllowance);

  const earnings = lines.filter((l) => l.itemType === Codes.PayEarning);
  const totalEarning = earnings.reduce((s, l) => s + l.amount, 0);

  const taxableEarning = earnings
    .filter((l) => (item(l.payItemCode)?.isTaxable ?? true))
    .reduce((s, l) => s + l.amount, 0);

  /*--- 社会保険 ---*/
  const insuranceMonthly = earnings
    .filter((l) => (item(l.payItemCode)?.isInsuranceBase ?? true))
    .reduce((s, l) => s + l.amount, 0);

  const insuranceBase = Calc.standardAmount(grades, insuranceMonthly);
  const age = ageAt(e.birthDate, payDate);

  const healthInsurance = e.healthInsured
    ? Calc.healthInsurance(insuranceBase, rates, age) : 0;

  const pensionInsurance = e.pensionInsured
    ? Calc.pensionInsurance(Calc.pensionStandardAmount(grades, insuranceMonthly), rates) : 0;

  const employmentInsurance = e.employmentInsured
    ? Calc.employmentInsurance(totalEarning, rates) : 0;

  const socialInsurance = healthInsurance + pensionInsurance + employmentInsurance;

  /*--- 税 ---*/
  const dependentTotal = (e.dependentCount ?? 0) + (e.hasSpouse ? 1 : 0);
  const incomeTax = Calc.monthlyIncomeTax(taxableEarning, socialInsurance, dependentTotal, rates);
  const residentTax = e.residentTax ?? 0;

  add(Codes.ItemHealth, healthInsurance);
  add(Codes.ItemPension, pensionInsurance);
  add(Codes.ItemEmpIns, employmentInsurance);
  add(Codes.ItemIncomeTax, incomeTax);
  add(Codes.ItemResTax, residentTax);
  add(OTHER_DEDUCTION, otherDeduction);

  const totalDeduction = lines
    .filter((l) => l.itemType === Codes.PayDeduction)
    .reduce((s, l) => s + l.amount, 0);

  return {
    employeeId: e.employeeId,
    overtimeHours,
    lines,
    totalEarning,
    taxableEarning,
    insuranceBase,
    healthInsurance,
    pensionInsurance,
    employmentInsurance,
    socialInsurance,
    incomeTax,
    residentTax,
    totalDeduction,
    netPay: totalEarning - totalDeduction,
  };
}

/** 固定支給がその支給日に有効か。 */
function isValidOn(p, payDate) {
  if (p.validFrom && payDate < p.validFrom) return false;
  if (p.validTo && payDate > p.validTo) return false;
  return true;
}

/** 基準日時点の年齢。介護保険の判定に使う。 */
function ageAt(birthDate, baseDate) {
  if (!birthDate) return null;

  const b = new Date(`${birthDate}T00:00:00`);
  const d = new Date(`${baseDate}T00:00:00`);

  let age = d.getFullYear() - b.getFullYear();
  if (d.getMonth() < b.getMonth() || (d.getMonth() === b.getMonth() && d.getDate() < b.getDate())) {
    age--;
  }
  return age;
}

/*============================================================
 * 共通
 *==========================================================*/

async function requireDraft(tx, payrollId) {
  const row = await tx.first(`
SELECT PayrollId, PeriodYm, PayDate, Title, Status
FROM dbo.t_payroll WITH (UPDLOCK) WHERE PayrollId = @Id;`, { Id: payrollId });

  if (!row) throw new BusinessError('対象の給与計算が見つかりません。');

  if (text(row.Status) === Codes.PayrollFixed) {
    throw new BusinessError('確定済みの給与は変更できません。');
  }

  return {
    payrollId: int(row.PayrollId),
    periodYm: text(row.PeriodYm),
    payDate: dateOnly(row.PayDate),
    title: text(row.Title),
    status: text(row.Status),
  };
}

/** 給与は経理・役員・システム管理者だけが扱える。 */
export function requirePermission(actor) {
  if (canEditPayroll(actor)) return;
  throw new BusinessError('給与の計算・確定は経理・役員・システム管理者だけが行えます。');
}

export function canEditPayroll(actor) {
  return [Codes.RoleAccounting, Codes.RoleExecutive, Codes.RoleAdmin].includes(actor.roleCode);
}

async function auditTx(tx, actor, eventType, targetId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'PAYROLL', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(targetId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}
