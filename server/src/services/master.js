/**
 * マスタ。C# 版の MasterService に対応する。
 *
 * ここが返すものは他のほぼ全部の画面が使うため、
 * 形 (プロパティ名) は C# 版のモデルにそろえてある。
 */

import { bool, dateOnly, dateTime, int, intOrNull, num, numOrNull, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { createPassword, shapeUser, validateStrength } from './auth.js';

/*================================================================
 * 形を整える
 *==============================================================*/

function shapeDept(r) {
  return {
    deptCode: text(r.DeptCode),
    deptName: text(r.DeptName),
    parentDeptCode: str(r.ParentDeptCode),
    managerUserId: intOrNull(r.ManagerUserId),
    displayOrder: int(r.DisplayOrder),
    isActive: bool(r.IsActive),
  };
}

function shapeAccount(r) {
  const accountType = int(r.AccountType);
  const normalBalance = text(r.NormalBalance) || Codes.Debit;
  return {
    accountCode: text(r.AccountCode),
    accountName: text(r.AccountName),
    accountKana: str(r.AccountKana),
    accountType,
    accountTypeName: accountTypeName(accountType),
    normalBalance,
    statementType: text(r.StatementType),
    bsCategory: str(r.BsCategory),
    plCategory: str(r.PlCategory),
    displayOrder: int(r.DisplayOrder),
    requiresDept: bool(r.RequiresDept),
    requiresPartner: bool(r.RequiresPartner),
    isTaxAccount: bool(r.IsTaxAccount),
    isControl: bool(r.IsControl),
    isActive: bool(r.IsActive),
    costBehavior: text(r.CostBehavior) || Codes.CostNone,
  };
}

/** 勘定科目の区分。DB は数値 (1=資産 …) で持つ。 */
export function accountTypeName(t) {
  switch (int(t)) {
    case 1: return '資産';
    case 2: return '負債';
    case 3: return '純資産';
    case 4: return '収益';
    case 5: return '費用';
    default: return String(t ?? '');
  }
}

function shapeTax(r) {
  return {
    taxCode: text(r.TaxCode),
    taxName: text(r.TaxName),
    taxType: int(r.TaxType),
    taxRate: num(r.TaxRate),
    nationalRate: num(r.NationalRate),
    isIncluded: bool(r.IsIncluded),
    isDeductible: bool(r.IsDeductible),
    displayOrder: int(r.DisplayOrder),
    isActive: bool(r.IsActive),
  };
}

function shapePartner(r) {
  return {
    partnerCode: text(r.PartnerCode),
    partnerName: text(r.PartnerName),
    partnerKana: str(r.PartnerKana),
    invoiceRegNo: str(r.InvoiceRegNo),
    bankCode: str(r.BankCode),
    branchCode: str(r.BranchCode),
    bankAccountType: str(r.BankAccountType),
    bankAccountNo: str(r.BankAccountNo),
    bankAccountKana: str(r.BankAccountKana),
    closingDay: intOrNull(r.ClosingDay),
    paymentMonthOffset: intOrNull(r.PaymentMonthOffset),
    paymentDay: intOrNull(r.PaymentDay),
    groupCompanyCode: str(r.GroupCompanyCode),
    isActive: bool(r.IsActive),
    hasInvoiceReg: !!str(r.InvoiceRegNo),
  };
}

function shapeCategory(r) {
  return {
    categoryCode: text(r.CategoryCode),
    categoryName: text(r.CategoryName),
    accountCode: text(r.AccountCode),
    accountName: text(r.AccountName),
    defaultTaxCode: str(r.DefaultTaxCode),
    limitPerLine: numOrNull(r.LimitPerLine),
    receiptRequiredOver: numOrNull(r.ReceiptRequiredOver),
    requiresPartner: bool(r.RequiresPartner),
    requiresAttendees: bool(r.RequiresAttendees),
    description: str(r.Description),
    displayOrder: int(r.DisplayOrder),
    isActive: bool(r.IsActive),
  };
}

function shapeYear(r) {
  return {
    fiscalYear: int(r.FiscalYear),
    startDate: dateOnly(r.StartDate),
    endDate: dateOnly(r.EndDate),
    status: text(r.Status),
    closedAt: dateTime(r.ClosedAt),
    closedByUserId: intOrNull(r.ClosedByUserId),
  };
}

function shapePeriod(r) {
  return {
    fiscalYear: int(r.FiscalYear),
    periodNo: int(r.PeriodNo),
    startDate: dateOnly(r.StartDate),
    endDate: dateOnly(r.EndDate),
    status: text(r.Status),
    closedAt: dateTime(r.ClosedAt),
    closedByUserId: intOrNull(r.ClosedByUserId),
    isClosed: text(r.Status) === Codes.PeriodClosed,
  };
}

function shapeRequestType(r) {
  return {
    requestTypeCode: text(r.RequestTypeCode),
    typeName: text(r.TypeName),
    description: str(r.Description),
    numberPrefix: text(r.NumberPrefix),
    hasAmount: bool(r.HasAmount),
    amountLabel: str(r.AmountLabel),
    ruleGroup: text(r.RuleGroup),
    bodyLabel: str(r.BodyLabel),
    displayOrder: int(r.DisplayOrder),
    isActive: bool(r.IsActive),
    fields: [],
  };
}

/*================================================================
 * サービス
 *==============================================================*/

const ACCOUNT_SELECT = `
SELECT AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType,
       BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner,
       IsTaxAccount, IsControl, IsActive, CostBehavior
FROM dbo.m_account`;

const PARTNER_SELECT = `
SELECT PartnerCode, PartnerName, PartnerKana, InvoiceRegNo, BankCode, BranchCode,
       BankAccountType, BankAccountNo, BankAccountKana, ClosingDay,
       PaymentMonthOffset, PaymentDay, GroupCompanyCode, IsActive
FROM dbo.m_partner`;

const CATEGORY_SELECT = `
SELECT c.CategoryCode, c.CategoryName, c.AccountCode, a.AccountName, c.DefaultTaxCode,
       c.LimitPerLine, c.ReceiptRequiredOver, c.RequiresPartner, c.RequiresAttendees,
       c.Description, c.DisplayOrder, c.IsActive
FROM dbo.m_expense_category c
INNER JOIN dbo.m_account a ON a.AccountCode = c.AccountCode`;

const USER_SELECT = `
SELECT u.UserId, u.LoginId, u.UserName, u.RoleCode, u.DeptCode, d.DeptName, u.Email, u.EntraObjectId,
       u.BankCode, u.BranchCode, u.BankAccountType, u.BankAccountNo, u.BankAccountKana, u.IsActive
FROM dbo.m_user u
INNER JOIN dbo.m_department d ON d.DeptCode = u.DeptCode`;

const PERIOD_SELECT = `
SELECT FiscalYear, PeriodNo, StartDate, EndDate, Status, ClosedAt, ClosedByUserId
FROM dbo.m_fiscal_period`;

export class MasterService {
  constructor(db, audit) {
    this.db = db;
    this.audit = audit;
  }

  /*--- システム設定 ---*/

  async loadConfig() {
    const rows = await this.db.query('SELECT ConfigKey, ConfigValue FROM dbo.m_system_config;');
    const map = {};
    for (const r of rows) map[text(r.ConfigKey)] = text(r.ConfigValue);
    return map;
  }

  async getConfig(key, fallback = '') {
    const v = await this.db.scalar(
      'SELECT ConfigValue FROM dbo.m_system_config WHERE ConfigKey = @K;', { K: key });
    return v === null || v === undefined ? fallback : String(v);
  }

  async setConfig(actor, key, value) {
    await this.db.execute(`
UPDATE dbo.m_system_config SET ConfigValue = @V, UpdatedAt = SYSDATETIME() WHERE ConfigKey = @K;
IF @@ROWCOUNT = 0
    INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue) VALUES (@K, @V);`,
      { K: key, V: String(value ?? '') });
    await this.audit.log(actor, 'CONFIG_UPDATED', 'CONFIG', key, value);
  }

  /*--- 部門 ---*/

  async listDepartments(activeOnly = true, includeCommon = false) {
    const rows = await this.db.query(`
SELECT DeptCode, DeptName, ParentDeptCode, ManagerUserId, DisplayOrder, IsActive
FROM dbo.m_department
WHERE (@ActiveOnly = 0 OR IsActive = 1)
  AND (@IncludeCommon = 1 OR DeptCode <> N'*')
ORDER BY DisplayOrder, DeptCode;`,
      { ActiveOnly: activeOnly ? 1 : 0, IncludeCommon: includeCommon ? 1 : 0 });
    return rows.map(shapeDept);
  }

  async saveDepartment(actor, d, isNew) {
    if (!actor.isAdmin) throw new BusinessError('部門を変更する権限がありません。');
    if (!String(d.deptCode ?? '').trim()) throw new BusinessError('部門コードを入力してください。');
    if (!String(d.deptName ?? '').trim()) throw new BusinessError('部門名を入力してください。');

    const p = {
      Code: d.deptCode, Name: d.deptName, Parent: d.parentDeptCode || null,
      Mgr: d.managerUserId ?? null, Order: int(d.displayOrder), Active: d.isActive ? 1 : 0,
    };

    if (isNew) {
      const dup = await this.db.scalar(
        'SELECT COUNT(*) AS n FROM dbo.m_department WHERE DeptCode = @Code;', { Code: d.deptCode });
      if (int(dup) > 0) throw new BusinessError(`部門コード ${d.deptCode} は既に登録されています。`);

      await this.db.execute(`
INSERT INTO dbo.m_department (DeptCode, DeptName, ParentDeptCode, ManagerUserId, DisplayOrder, IsActive)
VALUES (@Code, @Name, @Parent, @Mgr, @Order, @Active);`, p);
    } else {
      await this.db.execute(`
UPDATE dbo.m_department
SET DeptName = @Name, ParentDeptCode = @Parent, ManagerUserId = @Mgr,
    DisplayOrder = @Order, IsActive = @Active
WHERE DeptCode = @Code;`, p);
    }

    await this.audit.log(actor, isNew ? 'DEPT_CREATED' : 'DEPT_UPDATED',
      'DEPARTMENT', d.deptCode, d.deptName);
  }

  /*--- 利用者 ---*/

  async listUsers(activeOnly = true) {
    const rows = await this.db.query(
      `${USER_SELECT} WHERE (@ActiveOnly = 0 OR u.IsActive = 1) ORDER BY u.UserId;`,
      { ActiveOnly: activeOnly ? 1 : 0 });
    return rows.map(shapeUser);
  }

  async getUser(userId) {
    const row = await this.db.first(`${USER_SELECT} WHERE u.UserId = @Id;`, { Id: userId });
    return row ? shapeUser(row) : null;
  }

  async listUsersByRole(roleCode) {
    const rows = await this.db.query(
      `${USER_SELECT} WHERE u.RoleCode = @R AND u.IsActive = 1 ORDER BY u.UserId;`, { R: roleCode });
    return rows.map(shapeUser);
  }

  async createUser(actor, u, initialPassword) {
    if (!actor.isAdmin) return '利用者を追加する権限がありません。';

    const loginId = String(u.loginId ?? '').trim();
    if (!loginId) return 'ログインIDを入力してください。';
    if (!String(u.userName ?? '').trim()) return '氏名を入力してください。';

    const strength = validateStrength(initialPassword);
    if (strength) return strength;

    const dup = await this.db.scalar(
      'SELECT COUNT(*) AS n FROM dbo.m_user WHERE LoginId = @Id;', { Id: loginId });
    if (int(dup) > 0) return `ログインID ${loginId} は既に使われています。`;

    const { hash, salt } = createPassword(initialPassword);

    await this.db.execute(`
INSERT INTO dbo.m_user
 (LoginId, UserName, PasswordHash, PasswordSalt, RoleCode, DeptCode, Email,
  BankCode, BranchCode, BankAccountType, BankAccountNo, BankAccountKana, IsActive)
VALUES (@LoginId, @Name, @H, @S, @Role, @Dept, @Email,
        @BankCode, @BranchCode, @AccType, @AccNo, @AccKana, @Active);`, {
      LoginId: loginId, Name: u.userName, H: hash, S: salt,
      Role: u.roleCode || Codes.RoleEmployee, Dept: u.deptCode, Email: u.email || null,
      BankCode: u.bankCode || null, BranchCode: u.branchCode || null,
      AccType: u.bankAccountType || null, AccNo: u.bankAccountNo || null,
      AccKana: u.bankAccountKana || null, Active: u.isActive === false ? 0 : 1,
    });

    await this.audit.log(actor, 'USER_CREATED', 'USER', loginId, u.userName);
    return null;
  }

  async updateUser(actor, u) {
    if (!actor.isAdmin && actor.userId !== u.userId) {
      return '他の利用者を変更する権限がありません。';
    }
    if (!String(u.userName ?? '').trim()) return '氏名を入力してください。';

    // 一般の利用者が自分を編集するときは、ロールと有効/無効は変えさせない
    const canChangeRole = actor.isAdmin;

    await this.db.execute(`
UPDATE dbo.m_user
SET UserName = @Name,
    RoleCode = CASE WHEN @CanRole = 1 THEN @Role ELSE RoleCode END,
    DeptCode = CASE WHEN @CanRole = 1 THEN @Dept ELSE DeptCode END,
    Email = @Email,
    BankCode = @BankCode, BranchCode = @BranchCode, BankAccountType = @AccType,
    BankAccountNo = @AccNo, BankAccountKana = @AccKana,
    IsActive = CASE WHEN @CanRole = 1 THEN @Active ELSE IsActive END
WHERE UserId = @Id;`, {
      Id: u.userId, Name: u.userName, CanRole: canChangeRole ? 1 : 0,
      Role: u.roleCode || Codes.RoleEmployee, Dept: u.deptCode, Email: u.email || null,
      BankCode: u.bankCode || null, BranchCode: u.branchCode || null,
      AccType: u.bankAccountType || null, AccNo: u.bankAccountNo || null,
      AccKana: u.bankAccountKana || null, Active: u.isActive === false ? 0 : 1,
    });

    await this.audit.log(actor, 'USER_UPDATED', 'USER', u.userId, u.userName);
    return null;
  }

  /*--- 勘定科目 ---*/

  async listAccounts(activeOnly = true, includeSummary = false) {
    const rows = await this.db.query(`${ACCOUNT_SELECT}
WHERE (@ActiveOnly = 0 OR IsActive = 1)
  AND (@IncludeSummary = 1 OR PlCategory IS NULL OR PlCategory <> N'SUMM')
ORDER BY DisplayOrder, AccountCode;`,
      { ActiveOnly: activeOnly ? 1 : 0, IncludeSummary: includeSummary ? 1 : 0 });
    return rows.map(shapeAccount);
  }

  async getAccount(accountCode) {
    const row = await this.db.first(`${ACCOUNT_SELECT} WHERE AccountCode = @C;`, { C: accountCode });
    return row ? shapeAccount(row) : null;
  }

  async saveAccount(actor, a, isNew) {
    if (!actor.isAdmin) throw new BusinessError('勘定科目を変更する権限がありません。');
    if (!String(a.accountCode ?? '').trim()) throw new BusinessError('科目コードを入力してください。');
    if (!String(a.accountName ?? '').trim()) throw new BusinessError('科目名を入力してください。');

    const p = {
      Code: a.accountCode, Name: a.accountName, Kana: a.accountKana || null,
      Type: int(a.accountType), NB: String(a.normalBalance || Codes.Debit),
      St: a.statementType, Bs: a.bsCategory || null, Pl: a.plCategory || null,
      Order: int(a.displayOrder), RDept: a.requiresDept ? 1 : 0, RPart: a.requiresPartner ? 1 : 0,
      Tax: a.isTaxAccount ? 1 : 0, Ctl: a.isControl ? 1 : 0, Active: a.isActive ? 1 : 0,
      Behavior: a.costBehavior || Codes.CostNone,
    };

    if (isNew) {
      const dup = await this.db.scalar(
        'SELECT COUNT(*) AS n FROM dbo.m_account WHERE AccountCode = @Code;', { Code: a.accountCode });
      if (int(dup) > 0) throw new BusinessError(`科目コード ${a.accountCode} は既に登録されています。`);

      await this.db.execute(`
INSERT INTO dbo.m_account
 (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType,
  BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount, IsControl,
  IsActive, CostBehavior)
VALUES (@Code, @Name, @Kana, @Type, @NB, @St, @Bs, @Pl, @Order, @RDept, @RPart, @Tax, @Ctl,
        @Active, @Behavior);`, p);
    } else {
      await this.db.execute(`
UPDATE dbo.m_account
SET AccountName = @Name, AccountKana = @Kana, AccountType = @Type, NormalBalance = @NB,
    StatementType = @St, BsCategory = @Bs, PlCategory = @Pl, DisplayOrder = @Order,
    RequiresDept = @RDept, RequiresPartner = @RPart, IsTaxAccount = @Tax,
    IsControl = @Ctl, IsActive = @Active, CostBehavior = @Behavior
WHERE AccountCode = @Code;`, p);
    }

    await this.audit.log(actor, isNew ? 'ACCOUNT_CREATED' : 'ACCOUNT_UPDATED',
      'ACCOUNT', a.accountCode, a.accountName);
  }

  /*--- 税区分 ---*/

  async listTaxClasses(activeOnly = true) {
    const rows = await this.db.query(`
SELECT TaxCode, TaxName, TaxType, TaxRate, NationalRate, IsIncluded, IsDeductible, DisplayOrder, IsActive
FROM dbo.m_tax_class
WHERE (@ActiveOnly = 0 OR IsActive = 1)
ORDER BY DisplayOrder, TaxCode;`, { ActiveOnly: activeOnly ? 1 : 0 });
    return rows.map(shapeTax);
  }

  async getTaxClass(taxCode) {
    const all = await this.listTaxClasses(false);
    return all.find((t) => t.taxCode === taxCode) ?? null;
  }

  /*--- 取引先 ---*/

  async listPartners(activeOnly = true) {
    const rows = await this.db.query(
      `${PARTNER_SELECT} WHERE (@ActiveOnly = 0 OR IsActive = 1) ORDER BY PartnerCode;`,
      { ActiveOnly: activeOnly ? 1 : 0 });
    return rows.map(shapePartner);
  }

  async getPartner(code) {
    const row = await this.db.first(`${PARTNER_SELECT} WHERE PartnerCode = @C;`, { C: code });
    return row ? shapePartner(row) : null;
  }

  async savePartner(actor, p, isNew) {
    if (!actor.isAdmin && !actor.isAccountingStaff) {
      throw new BusinessError('取引先を変更する権限がありません。');
    }
    if (!String(p.partnerCode ?? '').trim()) throw new BusinessError('取引先コードを入力してください。');
    if (!String(p.partnerName ?? '').trim()) throw new BusinessError('取引先名を入力してください。');

    const ps = {
      Code: p.partnerCode, Name: p.partnerName, Kana: p.partnerKana || null,
      Reg: p.invoiceRegNo || null, BankCode: p.bankCode || null, BranchCode: p.branchCode || null,
      AccType: p.bankAccountType || null, AccNo: p.bankAccountNo || null,
      AccKana: p.bankAccountKana || null,
      Closing: p.closingDay ?? null, Offset: p.paymentMonthOffset ?? null, PayDay: p.paymentDay ?? null,
      Group: p.groupCompanyCode || null, Active: p.isActive ? 1 : 0,
    };

    if (isNew) {
      const dup = await this.db.scalar(
        'SELECT COUNT(*) AS n FROM dbo.m_partner WHERE PartnerCode = @Code;', { Code: p.partnerCode });
      if (int(dup) > 0) throw new BusinessError(`取引先コード ${p.partnerCode} は既に登録されています。`);

      await this.db.execute(`
INSERT INTO dbo.m_partner
 (PartnerCode, PartnerName, PartnerKana, InvoiceRegNo, BankCode, BranchCode,
  BankAccountType, BankAccountNo, BankAccountKana, ClosingDay, PaymentMonthOffset, PaymentDay,
  GroupCompanyCode, IsActive)
VALUES (@Code, @Name, @Kana, @Reg, @BankCode, @BranchCode, @AccType, @AccNo, @AccKana,
        @Closing, @Offset, @PayDay, @Group, @Active);`, ps);
    } else {
      await this.db.execute(`
UPDATE dbo.m_partner
SET PartnerName = @Name, PartnerKana = @Kana, InvoiceRegNo = @Reg,
    BankCode = @BankCode, BranchCode = @BranchCode, BankAccountType = @AccType,
    BankAccountNo = @AccNo, BankAccountKana = @AccKana,
    ClosingDay = @Closing, PaymentMonthOffset = @Offset, PaymentDay = @PayDay,
    GroupCompanyCode = @Group, IsActive = @Active
WHERE PartnerCode = @Code;`, ps);
    }

    await this.audit.log(actor, isNew ? 'PARTNER_CREATED' : 'PARTNER_UPDATED',
      'PARTNER', p.partnerCode, p.partnerName);
  }

  /*--- 経費費目 ---*/

  async listCategories(activeOnly = true) {
    const rows = await this.db.query(`${CATEGORY_SELECT}
WHERE (@ActiveOnly = 0 OR c.IsActive = 1)
ORDER BY c.DisplayOrder, c.CategoryCode;`, { ActiveOnly: activeOnly ? 1 : 0 });
    return rows.map(shapeCategory);
  }

  async getCategory(code) {
    const row = await this.db.first(`${CATEGORY_SELECT} WHERE c.CategoryCode = @C;`, { C: code });
    return row ? shapeCategory(row) : null;
  }

  async saveCategory(actor, c, isNew) {
    if (!actor.isAdmin) throw new BusinessError('経費費目を変更する権限がありません。');
    if (!String(c.categoryCode ?? '').trim()) throw new BusinessError('費目コードを入力してください。');
    if (!String(c.categoryName ?? '').trim()) throw new BusinessError('費目名を入力してください。');
    if (!String(c.accountCode ?? '').trim()) throw new BusinessError('勘定科目を選んでください。');

    const ps = {
      Code: c.categoryCode, Name: c.categoryName, Acc: c.accountCode,
      Tax: c.defaultTaxCode || null, Limit: c.limitPerLine ?? null,
      Receipt: c.receiptRequiredOver ?? null,
      RPart: c.requiresPartner ? 1 : 0, RAtt: c.requiresAttendees ? 1 : 0,
      Desc: c.description || null, Order: int(c.displayOrder), Active: c.isActive ? 1 : 0,
    };

    if (isNew) {
      await this.db.execute(`
INSERT INTO dbo.m_expense_category
 (CategoryCode, CategoryName, AccountCode, DefaultTaxCode, LimitPerLine, ReceiptRequiredOver,
  RequiresPartner, RequiresAttendees, Description, DisplayOrder, IsActive)
VALUES (@Code, @Name, @Acc, @Tax, @Limit, @Receipt, @RPart, @RAtt, @Desc, @Order, @Active);`, ps);
    } else {
      await this.db.execute(`
UPDATE dbo.m_expense_category
SET CategoryName = @Name, AccountCode = @Acc, DefaultTaxCode = @Tax, LimitPerLine = @Limit,
    ReceiptRequiredOver = @Receipt, RequiresPartner = @RPart, RequiresAttendees = @RAtt,
    Description = @Desc, DisplayOrder = @Order, IsActive = @Active
WHERE CategoryCode = @Code;`, ps);
    }

    await this.audit.log(actor, isNew ? 'CATEGORY_CREATED' : 'CATEGORY_UPDATED',
      'CATEGORY', c.categoryCode, c.categoryName);
  }

  /*--- 会計年度・会計期間 ---*/

  async listFiscalYears() {
    const rows = await this.db.query(`
SELECT FiscalYear, StartDate, EndDate, Status, ClosedAt, ClosedByUserId
FROM dbo.m_fiscal_year ORDER BY FiscalYear;`);
    return rows.map(shapeYear);
  }

  async getFiscalYear(year) {
    const row = await this.db.first(`
SELECT FiscalYear, StartDate, EndDate, Status, ClosedAt, ClosedByUserId
FROM dbo.m_fiscal_year WHERE FiscalYear = @Y;`, { Y: year });
    return row ? shapeYear(row) : null;
  }

  /** いま開いている会計年度 (システム設定)。 */
  async currentFiscalYear() {
    const v = await this.getConfig(Codes.CfgCurrentFiscalYear, '');
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return n;

    const years = await this.listFiscalYears();
    return years.length > 0 ? years[years.length - 1].fiscalYear : new Date().getFullYear();
  }

  async listPeriods(fiscalYear) {
    const rows = await this.db.query(
      `${PERIOD_SELECT} WHERE FiscalYear = @Y ORDER BY PeriodNo;`, { Y: fiscalYear });
    return rows.map(shapePeriod);
  }

  async getPeriod(fiscalYear, periodNo) {
    const row = await this.db.first(
      `${PERIOD_SELECT} WHERE FiscalYear = @Y AND PeriodNo = @P;`, { Y: fiscalYear, P: periodNo });
    return row ? shapePeriod(row) : null;
  }

  /** 指定日が属する会計期間。無ければ null。 */
  async findPeriodByDate(date) {
    const row = await this.db.first(
      `${PERIOD_SELECT} WHERE PeriodNo <= 12 AND @D BETWEEN StartDate AND EndDate;`, { D: date });
    return row ? shapePeriod(row) : null;
  }

  /*--- 承認ルート ---*/

  async listApprovalRules(activeOnly = true, ruleGroup = null) {
    const rows = await this.db.query(`
SELECT RuleId, RuleGroup, RuleName, MinAmount, MaxAmount, StepNo, StepName,
       ApproverType, ApproverRole, ApproverUserId, IsActive
FROM dbo.m_approval_rule
WHERE (@ActiveOnly = 0 OR IsActive = 1)
  AND (@Group IS NULL OR RuleGroup = @Group)
ORDER BY RuleGroup, MinAmount, StepNo;`,
      { ActiveOnly: activeOnly ? 1 : 0, Group: ruleGroup || null });

    return rows.map((r) => ({
      ruleId: int(r.RuleId),
      ruleGroup: text(r.RuleGroup),
      ruleName: text(r.RuleName),
      minAmount: num(r.MinAmount),
      maxAmount: num(r.MaxAmount),
      stepNo: int(r.StepNo),
      stepName: text(r.StepName),
      approverType: text(r.ApproverType),
      approverRole: str(r.ApproverRole),
      approverUserId: intOrNull(r.ApproverUserId),
      isActive: bool(r.IsActive),
    }));
  }

  /*--- インボイス経過措置 ---*/

  async listInvoiceTransitions() {
    const rows = await this.db.query(`
SELECT TransitionId, StartDate, EndDate, DeductionRate, Description
FROM dbo.m_invoice_transition ORDER BY StartDate;`);
    return rows.map((r) => ({
      transitionId: int(r.TransitionId),
      startDate: dateOnly(r.StartDate),
      endDate: dateOnly(r.EndDate),
      deductionRate: num(r.DeductionRate),
      description: str(r.Description),
    }));
  }

  /** 申請種別 (稟議など)。 */
  async listRequestTypes(activeOnly = true, withFields = false) {
    const rows = await this.db.query(`
SELECT RequestTypeCode, TypeName, Description, NumberPrefix, HasAmount, AmountLabel,
       RuleGroup, BodyLabel, DisplayOrder, IsActive
FROM dbo.m_request_type
WHERE (@ActiveOnly = 0 OR IsActive = 1)
ORDER BY DisplayOrder, RequestTypeCode;`, { ActiveOnly: activeOnly ? 1 : 0 });

    const types = rows.map(shapeRequestType);

    if (withFields) {
      const fields = await this.listRequestFields(null);
      for (const t of types) {
        t.fields = fields.filter((f) => f.requestTypeCode === t.requestTypeCode);
      }
    }
    return types;
  }

  async getRequestType(code, withFields = true) {
    const row = await this.db.first(`
SELECT RequestTypeCode, TypeName, Description, NumberPrefix, HasAmount, AmountLabel,
       RuleGroup, BodyLabel, DisplayOrder, IsActive
FROM dbo.m_request_type WHERE RequestTypeCode = @C;`, { C: code });
    if (!row) return null;

    const t = shapeRequestType(row);
    if (withFields) t.fields = await this.listRequestFields(code);
    return t;
  }

  /** 申請種別ごとの入力項目。code に null を渡すと全種別ぶん。 */
  async listRequestFields(requestTypeCode) {
    const rows = await this.db.query(`
SELECT RequestTypeCode, FieldNo, FieldName, FieldType, IsRequired, Choices, HintText, DisplayOrder
FROM dbo.m_request_field
WHERE (@C IS NULL OR RequestTypeCode = @C)
ORDER BY RequestTypeCode, DisplayOrder, FieldNo;`, { C: requestTypeCode || null });

    return rows.map((r) => ({
      requestTypeCode: text(r.RequestTypeCode),
      fieldNo: int(r.FieldNo),
      fieldName: text(r.FieldName),
      fieldType: text(r.FieldType),
      isRequired: bool(r.IsRequired),
      choices: str(r.Choices),
      hintText: str(r.HintText),
      displayOrder: int(r.DisplayOrder),
    }));
  }
}
