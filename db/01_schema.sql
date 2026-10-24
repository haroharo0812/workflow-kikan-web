/**********************************************************************
 * ワークフロー型基幹システム
 * 01_schema.sql : データベースおよびテーブル定義
 *
 * 対象 : Microsoft SQL Server 2019 以降 (Express Edition 可)
 * 文字 : NVARCHAR (Unicode) / 照合順序は Japanese_CI_AS
 * 金額 : DECIMAL(18,2) 円単位 (小数は消費税端数計算の途中経過のみ)
 **********************************************************************/

SET NOCOUNT ON;

/* フィルター付きの索引 (WHERE の付いた UNIQUE INDEX) を作るには
   この 2 つが ON である必要がある。アプリの接続は既定で ON だが、
   sqlcmd で流すと OFF のまま入ってきて失敗する。 */
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

/*--------------------------------------------------------------------
 * データベース
 *------------------------------------------------------------------*/
IF DB_ID(N'ExpenseAccountingDb') IS NULL
BEGIN
    CREATE DATABASE [ExpenseAccountingDb]
        COLLATE Japanese_CI_AS;
END
GO

/* SQL Server Express は新しい DB を AUTO_CLOSE ON で作る。使っていない間に DB が閉じ、
   アプリを起動するたびに開き直して数秒遅れるので OFF にする（既にある DB にも効く） */
IF EXISTS (SELECT 1 FROM sys.databases WHERE name = N'ExpenseAccountingDb' AND is_auto_close_on = 1)
    ALTER DATABASE [ExpenseAccountingDb] SET AUTO_CLOSE OFF;
GO

ALTER DATABASE [ExpenseAccountingDb] SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE;
GO

USE [ExpenseAccountingDb];
GO

/*--------------------------------------------------------------------
 * 既存オブジェクトの削除 (再作成用)
 *
 * m_department ⇔ m_user、t_expense_request ⇔ t_journal のように
 * 相互参照があるため、先に外部キーをすべて外してからテーブルを削除する。
 *------------------------------------------------------------------*/
DECLARE @dropFk NVARCHAR(MAX) = N'';
SELECT @dropFk = @dropFk
     + N'ALTER TABLE ' + QUOTENAME(SCHEMA_NAME(t.schema_id)) + N'.' + QUOTENAME(t.name)
     + N' DROP CONSTRAINT ' + QUOTENAME(f.name) + N';' + CHAR(13) + CHAR(10)
FROM sys.foreign_keys f
INNER JOIN sys.tables t ON t.object_id = f.parent_object_id
WHERE t.name LIKE N'm[_]%' OR t.name LIKE N't[_]%';

IF LEN(@dropFk) > 0 EXEC sp_executesql @dropFk;
GO

IF OBJECT_ID(N'dbo.v_project_cost', 'V')       IS NOT NULL DROP VIEW dbo.v_project_cost;
IF OBJECT_ID(N'dbo.v_sales_profit', 'V')       IS NOT NULL DROP VIEW dbo.v_sales_profit;
IF OBJECT_ID(N'dbo.v_trial_balance', 'V')      IS NOT NULL DROP VIEW dbo.v_trial_balance;
IF OBJECT_ID(N'dbo.v_journal_line_ext', 'V')   IS NOT NULL DROP VIEW dbo.v_journal_line_ext;

IF OBJECT_ID(N'dbo.t_bi_snapshot_table', 'U')  IS NOT NULL DROP TABLE dbo.t_bi_snapshot_table;
IF OBJECT_ID(N'dbo.t_bi_snapshot', 'U')        IS NOT NULL DROP TABLE dbo.t_bi_snapshot;
IF OBJECT_ID(N'dbo.t_budget_line', 'U')        IS NOT NULL DROP TABLE dbo.t_budget_line;
IF OBJECT_ID(N'dbo.t_budget', 'U')             IS NOT NULL DROP TABLE dbo.t_budget;
IF OBJECT_ID(N'dbo.t_assignment', 'U')          IS NOT NULL DROP TABLE dbo.t_assignment;
IF OBJECT_ID(N'dbo.t_withholding_slip', 'U')   IS NOT NULL DROP TABLE dbo.t_withholding_slip;
IF OBJECT_ID(N'dbo.t_payroll_line', 'U')       IS NOT NULL DROP TABLE dbo.t_payroll_line;
IF OBJECT_ID(N'dbo.t_payroll_detail', 'U')     IS NOT NULL DROP TABLE dbo.t_payroll_detail;
IF OBJECT_ID(N'dbo.t_payroll', 'U')            IS NOT NULL DROP TABLE dbo.t_payroll;
IF OBJECT_ID(N'dbo.t_employee_history', 'U')   IS NOT NULL DROP TABLE dbo.t_employee_history;
IF OBJECT_ID(N'dbo.t_task_watcher', 'U')       IS NOT NULL DROP TABLE dbo.t_task_watcher;
IF OBJECT_ID(N'dbo.t_task_comment', 'U')       IS NOT NULL DROP TABLE dbo.t_task_comment;
IF OBJECT_ID(N'dbo.t_task', 'U')               IS NOT NULL DROP TABLE dbo.t_task;
IF OBJECT_ID(N'dbo.t_bulletin_read', 'U')      IS NOT NULL DROP TABLE dbo.t_bulletin_read;
IF OBJECT_ID(N'dbo.t_bulletin_target', 'U')    IS NOT NULL DROP TABLE dbo.t_bulletin_target;
IF OBJECT_ID(N'dbo.t_bulletin', 'U')           IS NOT NULL DROP TABLE dbo.t_bulletin;
IF OBJECT_ID(N'dbo.t_inventory_move', 'U')     IS NOT NULL DROP TABLE dbo.t_inventory_move;
IF OBJECT_ID(N'dbo.t_inventory', 'U')          IS NOT NULL DROP TABLE dbo.t_inventory;
IF OBJECT_ID(N'dbo.t_lot_material', 'U')       IS NOT NULL DROP TABLE dbo.t_lot_material;
IF OBJECT_ID(N'dbo.t_lot_process', 'U')        IS NOT NULL DROP TABLE dbo.t_lot_process;
IF OBJECT_ID(N'dbo.t_lot', 'U')                IS NOT NULL DROP TABLE dbo.t_lot;
IF OBJECT_ID(N'dbo.t_fax_log', 'U')            IS NOT NULL DROP TABLE dbo.t_fax_log;
IF OBJECT_ID(N'dbo.t_allocation_line', 'U')    IS NOT NULL DROP TABLE dbo.t_allocation_line;
IF OBJECT_ID(N'dbo.t_allocation', 'U')         IS NOT NULL DROP TABLE dbo.t_allocation;
IF OBJECT_ID(N'dbo.t_project_revenue', 'U')    IS NOT NULL DROP TABLE dbo.t_project_revenue;
IF OBJECT_ID(N'dbo.t_project_labor', 'U')      IS NOT NULL DROP TABLE dbo.t_project_labor;
IF OBJECT_ID(N'dbo.t_project_progress', 'U')   IS NOT NULL DROP TABLE dbo.t_project_progress;
IF OBJECT_ID(N'dbo.t_project_budget_line', 'U') IS NOT NULL DROP TABLE dbo.t_project_budget_line;
IF OBJECT_ID(N'dbo.t_project_budget', 'U')     IS NOT NULL DROP TABLE dbo.t_project_budget;
IF OBJECT_ID(N'dbo.t_sales_quotation_line', 'U') IS NOT NULL DROP TABLE dbo.t_sales_quotation_line;
IF OBJECT_ID(N'dbo.t_sales_quotation', 'U')    IS NOT NULL DROP TABLE dbo.t_sales_quotation;
IF OBJECT_ID(N'dbo.t_audit_log', 'U')          IS NOT NULL DROP TABLE dbo.t_audit_log;
IF OBJECT_ID(N'dbo.t_evidence', 'U')           IS NOT NULL DROP TABLE dbo.t_evidence;
IF OBJECT_ID(N'dbo.t_tax_return_line', 'U')    IS NOT NULL DROP TABLE dbo.t_tax_return_line;
IF OBJECT_ID(N'dbo.t_tax_return', 'U')         IS NOT NULL DROP TABLE dbo.t_tax_return;
IF OBJECT_ID(N'dbo.t_tax_adjustment', 'U')     IS NOT NULL DROP TABLE dbo.t_tax_adjustment;
IF OBJECT_ID(N'dbo.t_edi_notification', 'U')   IS NOT NULL DROP TABLE dbo.t_edi_notification;
IF OBJECT_ID(N'dbo.t_edi_error', 'U')          IS NOT NULL DROP TABLE dbo.t_edi_error;
IF OBJECT_ID(N'dbo.t_edi_file_log', 'U')       IS NOT NULL DROP TABLE dbo.t_edi_file_log;
IF OBJECT_ID(N'dbo.t_edi_job_log', 'U')        IS NOT NULL DROP TABLE dbo.t_edi_job_log;
IF OBJECT_ID(N'dbo.t_receipt_detail', 'U')      IS NOT NULL DROP TABLE dbo.t_receipt_detail;
IF OBJECT_ID(N'dbo.t_receipt', 'U')            IS NOT NULL DROP TABLE dbo.t_receipt;
IF OBJECT_ID(N'dbo.t_invoice_line', 'U')       IS NOT NULL DROP TABLE dbo.t_invoice_line;
IF OBJECT_ID(N'dbo.t_invoice', 'U')            IS NOT NULL DROP TABLE dbo.t_invoice;
IF OBJECT_ID(N'dbo.t_purchase_order_line', 'U') IS NOT NULL DROP TABLE dbo.t_purchase_order_line;
IF OBJECT_ID(N'dbo.t_purchase_order', 'U')     IS NOT NULL DROP TABLE dbo.t_purchase_order;
IF OBJECT_ID(N'dbo.t_quotation_line', 'U')     IS NOT NULL DROP TABLE dbo.t_quotation_line;
IF OBJECT_ID(N'dbo.t_quotation', 'U')          IS NOT NULL DROP TABLE dbo.t_quotation;
IF OBJECT_ID(N'dbo.t_general_approval_history', 'U') IS NOT NULL DROP TABLE dbo.t_general_approval_history;
IF OBJECT_ID(N'dbo.t_general_approval_task', 'U')    IS NOT NULL DROP TABLE dbo.t_general_approval_task;
IF OBJECT_ID(N'dbo.t_general_request_value', 'U')    IS NOT NULL DROP TABLE dbo.t_general_request_value;
IF OBJECT_ID(N'dbo.t_general_request', 'U')          IS NOT NULL DROP TABLE dbo.t_general_request;
IF OBJECT_ID(N'dbo.t_payment_detail', 'U')     IS NOT NULL DROP TABLE dbo.t_payment_detail;
IF OBJECT_ID(N'dbo.t_payment', 'U')            IS NOT NULL DROP TABLE dbo.t_payment;
IF OBJECT_ID(N'dbo.t_payable', 'U')            IS NOT NULL DROP TABLE dbo.t_payable;
IF OBJECT_ID(N'dbo.t_journal_line', 'U')       IS NOT NULL DROP TABLE dbo.t_journal_line;
IF OBJECT_ID(N'dbo.t_journal', 'U')            IS NOT NULL DROP TABLE dbo.t_journal;
IF OBJECT_ID(N'dbo.t_opening_balance', 'U')    IS NOT NULL DROP TABLE dbo.t_opening_balance;
IF OBJECT_ID(N'dbo.t_approval_history', 'U')   IS NOT NULL DROP TABLE dbo.t_approval_history;
IF OBJECT_ID(N'dbo.t_approval_task', 'U')      IS NOT NULL DROP TABLE dbo.t_approval_task;
IF OBJECT_ID(N'dbo.t_expense_line', 'U')       IS NOT NULL DROP TABLE dbo.t_expense_line;
IF OBJECT_ID(N'dbo.t_expense_request', 'U')    IS NOT NULL DROP TABLE dbo.t_expense_request;
IF OBJECT_ID(N'dbo.t_number_sequence', 'U')    IS NOT NULL DROP TABLE dbo.t_number_sequence;

IF OBJECT_ID(N'dbo.m_insurance_grade', 'U')    IS NOT NULL DROP TABLE dbo.m_insurance_grade;
IF OBJECT_ID(N'dbo.m_employee_pay', 'U')       IS NOT NULL DROP TABLE dbo.m_employee_pay;
IF OBJECT_ID(N'dbo.m_pay_item', 'U')           IS NOT NULL DROP TABLE dbo.m_pay_item;
IF OBJECT_ID(N'dbo.m_employee', 'U')           IS NOT NULL DROP TABLE dbo.m_employee;
IF OBJECT_ID(N'dbo.m_position', 'U')           IS NOT NULL DROP TABLE dbo.m_position;
IF OBJECT_ID(N'dbo.m_allocation_rule', 'U')    IS NOT NULL DROP TABLE dbo.m_allocation_rule;
IF OBJECT_ID(N'dbo.m_project_jv', 'U')         IS NOT NULL DROP TABLE dbo.m_project_jv;
IF OBJECT_ID(N'dbo.m_project', 'U')            IS NOT NULL DROP TABLE dbo.m_project;
IF OBJECT_ID(N'dbo.m_product_process', 'U')    IS NOT NULL DROP TABLE dbo.m_product_process;
IF OBJECT_ID(N'dbo.m_process', 'U')            IS NOT NULL DROP TABLE dbo.m_process;
IF OBJECT_ID(N'dbo.m_product_component', 'U')  IS NOT NULL DROP TABLE dbo.m_product_component;
IF OBJECT_ID(N'dbo.m_product_supplier', 'U')   IS NOT NULL DROP TABLE dbo.m_product_supplier;
IF OBJECT_ID(N'dbo.m_product', 'U')            IS NOT NULL DROP TABLE dbo.m_product;
IF OBJECT_ID(N'dbo.m_tax_adjust_item', 'U')    IS NOT NULL DROP TABLE dbo.m_tax_adjust_item;
IF OBJECT_ID(N'dbo.m_edi_field', 'U')          IS NOT NULL DROP TABLE dbo.m_edi_field;
IF OBJECT_ID(N'dbo.m_edi_interface', 'U')      IS NOT NULL DROP TABLE dbo.m_edi_interface;
IF OBJECT_ID(N'dbo.m_request_field', 'U')      IS NOT NULL DROP TABLE dbo.m_request_field;
IF OBJECT_ID(N'dbo.m_request_type', 'U')       IS NOT NULL DROP TABLE dbo.m_request_type;
IF OBJECT_ID(N'dbo.m_user_feature', 'U')       IS NOT NULL DROP TABLE dbo.m_user_feature;
IF OBJECT_ID(N'dbo.m_feature', 'U')            IS NOT NULL DROP TABLE dbo.m_feature;
IF OBJECT_ID(N'dbo.m_approval_rule', 'U')      IS NOT NULL DROP TABLE dbo.m_approval_rule;
IF OBJECT_ID(N'dbo.m_expense_category', 'U')   IS NOT NULL DROP TABLE dbo.m_expense_category;
IF OBJECT_ID(N'dbo.m_invoice_transition', 'U') IS NOT NULL DROP TABLE dbo.m_invoice_transition;
IF OBJECT_ID(N'dbo.m_tax_class', 'U')          IS NOT NULL DROP TABLE dbo.m_tax_class;
IF OBJECT_ID(N'dbo.m_partner', 'U')            IS NOT NULL DROP TABLE dbo.m_partner;
IF OBJECT_ID(N'dbo.m_account', 'U')            IS NOT NULL DROP TABLE dbo.m_account;
IF OBJECT_ID(N'dbo.m_fiscal_period', 'U')      IS NOT NULL DROP TABLE dbo.m_fiscal_period;
IF OBJECT_ID(N'dbo.m_fiscal_year', 'U')        IS NOT NULL DROP TABLE dbo.m_fiscal_year;
IF OBJECT_ID(N'dbo.m_user', 'U')               IS NOT NULL DROP TABLE dbo.m_user;
IF OBJECT_ID(N'dbo.m_department', 'U')         IS NOT NULL DROP TABLE dbo.m_department;
IF OBJECT_ID(N'dbo.m_system_config', 'U')      IS NOT NULL DROP TABLE dbo.m_system_config;
GO

/*====================================================================
 * 1. マスタ
 *==================================================================*/

/*--- 1-1. システム設定 ---------------------------------------------*/
CREATE TABLE dbo.m_system_config (
    ConfigKey       NVARCHAR(50)   NOT NULL,
    ConfigValue     NVARCHAR(200)  NOT NULL,
    Description     NVARCHAR(200)  NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_config_upd DEFAULT SYSDATETIME(),
    CONSTRAINT PK_m_system_config PRIMARY KEY (ConfigKey)
);
GO

/*--- 1-2. 部門 -----------------------------------------------------*/
CREATE TABLE dbo.m_department (
    DeptCode        NVARCHAR(10)   NOT NULL,
    DeptName        NVARCHAR(60)   NOT NULL,
    ParentDeptCode  NVARCHAR(10)   NULL,
    ManagerUserId   INT            NULL,           -- 部門長 (承認ルートの DEPT_MANAGER で参照)
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_dept_order DEFAULT 0,
    IsActive        BIT            NOT NULL CONSTRAINT DF_dept_active DEFAULT 1,
    CONSTRAINT PK_m_department PRIMARY KEY (DeptCode),
    CONSTRAINT FK_dept_parent FOREIGN KEY (ParentDeptCode) REFERENCES dbo.m_department(DeptCode)
);
GO

/*--- 1-3. 利用者 ---------------------------------------------------*/
/* RoleCode : EMPLOYEE=一般 / MANAGER=部門長 / ACCOUNTING=経理 /
              EXECUTIVE=役員 / ADMIN=システム管理者                   */
CREATE TABLE dbo.m_user (
    UserId          INT            IDENTITY(1,1) NOT NULL,
    LoginId         NVARCHAR(30)   NOT NULL,
    UserName        NVARCHAR(60)   NOT NULL,
    PasswordHash    VARBINARY(32)  NOT NULL,
    PasswordSalt    VARBINARY(16)  NOT NULL,
    RoleCode        NVARCHAR(20)   NOT NULL,
    DeptCode        NVARCHAR(10)   NOT NULL,
    Email           NVARCHAR(120)  NULL,
    /* Microsoft Entra ID のオブジェクト ID (サインイン時に照合する) */
    EntraObjectId   NVARCHAR(64)   NULL,
    /* 個人の振込先 (立替精算の支払先) */
    BankCode        NVARCHAR(4)    NULL,
    BranchCode      NVARCHAR(3)    NULL,
    BankAccountType NVARCHAR(1)    NULL,   -- 1=普通 2=当座
    BankAccountNo   NVARCHAR(7)    NULL,
    BankAccountKana NVARCHAR(30)   NULL,
    IsActive        BIT            NOT NULL CONSTRAINT DF_user_active DEFAULT 1,
    FailedLoginCount INT           NOT NULL CONSTRAINT DF_user_fail DEFAULT 0,
    LockedUntil     DATETIME2(0)   NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_user_cre DEFAULT SYSDATETIME(),
    CONSTRAINT PK_m_user PRIMARY KEY (UserId),
    CONSTRAINT UQ_m_user_login UNIQUE (LoginId),
    CONSTRAINT FK_user_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT CK_user_role CHECK (RoleCode IN (N'EMPLOYEE', N'MANAGER', N'ACCOUNTING', N'EXECUTIVE', N'ADMIN')),
    CONSTRAINT CK_user_bank_type CHECK (BankAccountType IS NULL OR BankAccountType IN (N'1', N'2'))
);
GO
/* Entra ID のオブジェクト ID は、設定されている場合のみ一意 */
CREATE UNIQUE INDEX UQ_m_user_entra ON dbo.m_user (EntraObjectId) WHERE EntraObjectId IS NOT NULL;
GO

/* m_department.ManagerUserId は m_user 作成後に外部キーを付与 */
ALTER TABLE dbo.m_department
    ADD CONSTRAINT FK_dept_manager FOREIGN KEY (ManagerUserId) REFERENCES dbo.m_user(UserId);
GO

/*--- 1-4. 会計年度 -------------------------------------------------*/
CREATE TABLE dbo.m_fiscal_year (
    FiscalYear      INT            NOT NULL,       -- 例: 2026 (2026/04/01 - 2027/03/31)
    StartDate       DATE           NOT NULL,
    EndDate         DATE           NOT NULL,
    Status          NVARCHAR(10)   NOT NULL,       -- OPEN / CLOSING / CLOSED
    ClosedAt        DATETIME2(0)   NULL,
    ClosedByUserId  INT            NULL,
    CONSTRAINT PK_m_fiscal_year PRIMARY KEY (FiscalYear),
    CONSTRAINT CK_fy_status CHECK (Status IN (N'OPEN', N'CLOSING', N'CLOSED')),
    CONSTRAINT CK_fy_range CHECK (StartDate < EndDate),
    CONSTRAINT FK_fy_user FOREIGN KEY (ClosedByUserId) REFERENCES dbo.m_user(UserId)
);
GO

/*--- 1-5. 会計期間 (月次) ------------------------------------------*/
CREATE TABLE dbo.m_fiscal_period (
    FiscalYear      INT            NOT NULL,
    PeriodNo        INT            NOT NULL,       -- 1..12 (期首月から) / 13=決算整理期間
    StartDate       DATE           NOT NULL,
    EndDate         DATE           NOT NULL,
    Status          NVARCHAR(10)   NOT NULL,       -- OPEN / CLOSED
    ClosedAt        DATETIME2(0)   NULL,
    ClosedByUserId  INT            NULL,
    CONSTRAINT PK_m_fiscal_period PRIMARY KEY (FiscalYear, PeriodNo),
    CONSTRAINT FK_fp_fy FOREIGN KEY (FiscalYear) REFERENCES dbo.m_fiscal_year(FiscalYear),
    CONSTRAINT CK_fp_status CHECK (Status IN (N'OPEN', N'CLOSED')),
    CONSTRAINT CK_fp_no CHECK (PeriodNo BETWEEN 1 AND 13),
    CONSTRAINT FK_fp_user FOREIGN KEY (ClosedByUserId) REFERENCES dbo.m_user(UserId)
);
GO

/*--- 1-6. 勘定科目 -------------------------------------------------*/
/* AccountType   : 1=資産 2=負債 3=純資産 4=収益 5=費用
   NormalBalance : D=借方残 C=貸方残
   StatementType : BS=貸借対照表 PL=損益計算書
   BsCategory    : CA=流動資産 FA=固定資産 CL=流動負債 FL=固定負債 NA=純資産
   PlCategory    : SALES=売上高 COGS=売上原価 SGA=販売費及び一般管理費
                   NOI=営業外収益 NOE=営業外費用 EXI=特別利益 EXE=特別損失
                   TAX=法人税等 SUMM=集計用(損益勘定)                       */
CREATE TABLE dbo.m_account (
    AccountCode     NVARCHAR(10)   NOT NULL,
    AccountName     NVARCHAR(60)   NOT NULL,
    AccountKana     NVARCHAR(60)   NULL,
    AccountType     TINYINT        NOT NULL,
    NormalBalance   NCHAR(1)       NOT NULL,
    StatementType   NVARCHAR(2)    NOT NULL,
    BsCategory      NVARCHAR(4)    NULL,
    PlCategory      NVARCHAR(6)    NULL,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_acc_order DEFAULT 0,
    RequiresDept    BIT            NOT NULL CONSTRAINT DF_acc_rdept DEFAULT 0,
    RequiresPartner BIT            NOT NULL CONSTRAINT DF_acc_rpart DEFAULT 0,
    IsTaxAccount    BIT            NOT NULL CONSTRAINT DF_acc_tax DEFAULT 0,   -- 仮払/仮受消費税
    /* 工事・製造の原価を集める科目か (未成工事支出金・仕掛品など) */
    IsProjectCost   BIT            NOT NULL CONSTRAINT DF_acc_pjcost DEFAULT 0,
    /* 費用の性質。管理会計で限界利益と損益分岐点を出すのに使う
       VARIABLE = 変動費 / FIXED = 固定費 / NONE = 対象外 (収益・資産・負債) */
    CostBehavior    NVARCHAR(10)   NOT NULL CONSTRAINT DF_acc_behavior DEFAULT N'NONE',
    IsControl       BIT            NOT NULL CONSTRAINT DF_acc_ctl DEFAULT 0,   -- 集計専用(直接仕訳不可)
    IsActive        BIT            NOT NULL CONSTRAINT DF_acc_active DEFAULT 1,
    CONSTRAINT PK_m_account PRIMARY KEY (AccountCode),
    CONSTRAINT CK_acc_type CHECK (AccountType BETWEEN 1 AND 5),
    CONSTRAINT CK_acc_nb CHECK (NormalBalance IN (N'D', N'C')),
    CONSTRAINT CK_acc_st CHECK (StatementType IN (N'BS', N'PL')),
    CONSTRAINT CK_acc_behavior CHECK (CostBehavior IN (N'VARIABLE', N'FIXED', N'NONE')),
    CONSTRAINT CK_acc_bs CHECK (BsCategory IS NULL OR BsCategory IN (N'CA', N'FA', N'CL', N'FL', N'NA')),
    CONSTRAINT CK_acc_pl CHECK (PlCategory IS NULL OR PlCategory IN (N'SALES', N'COGS', N'SGA', N'NOI', N'NOE', N'EXI', N'EXE', N'TAX', N'SUMM'))
);
GO
CREATE INDEX IX_account_order ON dbo.m_account (StatementType, DisplayOrder);
GO

/*--- 1-7. 取引先 ---------------------------------------------------*/
CREATE TABLE dbo.m_partner (
    PartnerCode     NVARCHAR(10)   NOT NULL,
    PartnerName     NVARCHAR(80)   NOT NULL,
    PartnerKana     NVARCHAR(80)   NULL,
    InvoiceRegNo    NVARCHAR(14)   NULL,           -- 適格請求書発行事業者登録番号 T+13桁
    BankCode        NVARCHAR(4)    NULL,
    BranchCode      NVARCHAR(3)    NULL,
    BankAccountType NVARCHAR(1)    NULL,
    BankAccountNo   NVARCHAR(7)    NULL,
    BankAccountKana NVARCHAR(30)   NULL,
    ClosingDay      INT            NULL,           -- 締日 (31=末日)
    PaymentMonthOffset INT         NULL,           -- 支払月 (翌月=1)
    PaymentDay      INT            NULL,           -- 支払日 (31=末日)
    IsActive        BIT            NOT NULL CONSTRAINT DF_pt_active DEFAULT 1,
    CONSTRAINT PK_m_partner PRIMARY KEY (PartnerCode),
    CONSTRAINT CK_pt_bank_type CHECK (BankAccountType IS NULL OR BankAccountType IN (N'1', N'2'))
);
GO

/*--- 1-8. 税区分 ---------------------------------------------------*/
/* TaxType : 0=対象外 1=課税仕入 2=課税売上 3=非課税 4=免税              */
CREATE TABLE dbo.m_tax_class (
    TaxCode         NVARCHAR(10)   NOT NULL,
    TaxName         NVARCHAR(40)   NOT NULL,
    TaxType         TINYINT        NOT NULL,
    TaxRate         DECIMAL(5,3)   NOT NULL,       -- 0.100 / 0.080 / 0.000
    /* 消費税申告で国税と地方税に分けるための内訳 (10% = 7.8% + 2.2% / 8%軽減 = 6.24% + 1.76%) */
    NationalRate    DECIMAL(6,4)   NOT NULL CONSTRAINT DF_tax_nat DEFAULT 0,
    IsIncluded      BIT            NOT NULL CONSTRAINT DF_tax_incl DEFAULT 1,  -- 1=税込入力
    IsDeductible    BIT            NOT NULL CONSTRAINT DF_tax_ded DEFAULT 1,   -- 仕入税額控除対象
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_tax_order DEFAULT 0,
    IsActive        BIT            NOT NULL CONSTRAINT DF_tax_active DEFAULT 1,
    CONSTRAINT PK_m_tax_class PRIMARY KEY (TaxCode),
    CONSTRAINT CK_tax_type CHECK (TaxType BETWEEN 0 AND 4),
    CONSTRAINT CK_tax_rate CHECK (TaxRate >= 0 AND TaxRate < 1)
);
GO

/*--- 1-9. インボイス経過措置 ---------------------------------------*/
/* 適格請求書発行事業者以外からの課税仕入れに係る控除割合                 */
CREATE TABLE dbo.m_invoice_transition (
    TransitionId    INT            IDENTITY(1,1) NOT NULL,
    StartDate       DATE           NOT NULL,
    EndDate         DATE           NOT NULL,
    DeductionRate   DECIMAL(5,3)   NOT NULL,       -- 0.800 / 0.500 / 0.000
    Description     NVARCHAR(100)  NULL,
    CONSTRAINT PK_m_invoice_transition PRIMARY KEY (TransitionId),
    CONSTRAINT CK_it_rate CHECK (DeductionRate BETWEEN 0 AND 1),
    CONSTRAINT CK_it_range CHECK (StartDate <= EndDate)
);
GO

/*--- 1-10. 経費費目 ------------------------------------------------*/
CREATE TABLE dbo.m_expense_category (
    CategoryCode        NVARCHAR(10)  NOT NULL,
    CategoryName        NVARCHAR(60)  NOT NULL,
    AccountCode         NVARCHAR(10)  NOT NULL,    -- 対応する費用科目
    DefaultTaxCode      NVARCHAR(10)  NOT NULL,
    LimitPerLine        DECIMAL(18,2) NULL,        -- 1明細あたり上限 (NULL=無制限)
    ReceiptRequiredOver DECIMAL(18,2) NOT NULL CONSTRAINT DF_ec_receipt DEFAULT 0,  -- この額を超えたら領収書必須
    RequiresPartner     BIT           NOT NULL CONSTRAINT DF_ec_rpart DEFAULT 0,
    RequiresAttendees   BIT           NOT NULL CONSTRAINT DF_ec_ratt DEFAULT 0,     -- 交際費の参加者記載
    Description         NVARCHAR(200) NULL,
    DisplayOrder        INT           NOT NULL CONSTRAINT DF_ec_order DEFAULT 0,
    IsActive            BIT           NOT NULL CONSTRAINT DF_ec_active DEFAULT 1,
    CONSTRAINT PK_m_expense_category PRIMARY KEY (CategoryCode),
    CONSTRAINT FK_ec_account FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_ec_tax FOREIGN KEY (DefaultTaxCode) REFERENCES dbo.m_tax_class(TaxCode)
);
GO

/*--- 1-11. 承認ルート定義 ------------------------------------------*/
/* 申請金額 (合計) が MinAmount 以上 MaxAmount 以下のとき、
   StepNo 昇順に承認ステップを組み立てる。
   ApproverType : DEPT_MANAGER=申請者部門の部門長
                  ROLE        =指定ロールの利用者 (誰か1名が承認)
                  USER        =指定利用者                                */
CREATE TABLE dbo.m_approval_rule (
    RuleId          INT            IDENTITY(1,1) NOT NULL,
    RuleGroup       NVARCHAR(20)   NOT NULL CONSTRAINT DF_ar_group DEFAULT N'EXPENSE',  -- 経費/稟議など申請の系統
    RuleName        NVARCHAR(60)   NOT NULL,
    MinAmount       DECIMAL(18,2)  NOT NULL,
    MaxAmount       DECIMAL(18,2)  NOT NULL,
    StepNo          INT            NOT NULL,
    StepName        NVARCHAR(40)   NOT NULL,
    ApproverType    NVARCHAR(20)   NOT NULL,
    ApproverRole    NVARCHAR(20)   NULL,
    ApproverUserId  INT            NULL,
    IsActive        BIT            NOT NULL CONSTRAINT DF_ar_active DEFAULT 1,
    CONSTRAINT PK_m_approval_rule PRIMARY KEY (RuleId),
    CONSTRAINT CK_ar_type CHECK (ApproverType IN (N'DEPT_MANAGER', N'ROLE', N'USER')),
    CONSTRAINT CK_ar_amount CHECK (MinAmount <= MaxAmount),
    CONSTRAINT FK_ar_user FOREIGN KEY (ApproverUserId) REFERENCES dbo.m_user(UserId)
);
GO

/*--- 1-12. 機能 (メニュー・画面の単位) -----------------------------*/
/* DefaultRoles : 既定で表示するロールをカンマ区切りで保持する         */
CREATE TABLE dbo.m_feature (
    FeatureKey      NVARCHAR(40)   NOT NULL,
    FeatureName     NVARCHAR(60)   NOT NULL,
    CategoryName    NVARCHAR(30)   NOT NULL,
    Description     NVARCHAR(200)  NULL,
    DefaultRoles    NVARCHAR(200)  NOT NULL,
    /* 業態 (NULL = どの業態でも使う共通機能)。
       有効な業態は m_system_config の BUSINESS_TYPES で切り替える。 */
    BusinessType    NVARCHAR(20)   NULL,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_ft_order DEFAULT 0,
    IsActive        BIT            NOT NULL CONSTRAINT DF_ft_active DEFAULT 1,
    CONSTRAINT PK_m_feature PRIMARY KEY (FeatureKey)
);
GO

/*--- 1-13. 利用者別の機能表示設定 ----------------------------------*/
/* 行が存在する場合のみロール既定を上書きする                          */
CREATE TABLE dbo.m_user_feature (
    UserId          INT            NOT NULL,
    FeatureKey      NVARCHAR(40)   NOT NULL,
    IsVisible       BIT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_uf_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NULL,
    CONSTRAINT PK_m_user_feature PRIMARY KEY (UserId, FeatureKey),
    CONSTRAINT FK_uf_user FOREIGN KEY (UserId) REFERENCES dbo.m_user(UserId) ON DELETE CASCADE,
    CONSTRAINT FK_uf_feature FOREIGN KEY (FeatureKey) REFERENCES dbo.m_feature(FeatureKey) ON DELETE CASCADE,
    CONSTRAINT FK_uf_updater FOREIGN KEY (UpdatedByUserId) REFERENCES dbo.m_user(UserId)
);
GO

/*--- 1-14. 申請種別 (稟議・購買・休暇などの汎用申請) ----------------*/
/* RuleGroup : m_approval_rule.RuleGroup と対応させ承認ルートを決める  */
CREATE TABLE dbo.m_request_type (
    RequestTypeCode NVARCHAR(20)   NOT NULL,
    TypeName        NVARCHAR(60)   NOT NULL,
    Description     NVARCHAR(300)  NULL,
    NumberPrefix    NVARCHAR(6)    NOT NULL,
    HasAmount       BIT            NOT NULL CONSTRAINT DF_rt_amount DEFAULT 0,
    AmountLabel     NVARCHAR(40)   NULL,
    RuleGroup       NVARCHAR(20)   NOT NULL,
    BodyLabel       NVARCHAR(40)   NULL,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_rt_order DEFAULT 0,
    IsActive        BIT            NOT NULL CONSTRAINT DF_rt_active DEFAULT 1,
    CONSTRAINT PK_m_request_type PRIMARY KEY (RequestTypeCode)
);
GO

/*--- 1-15. 申請種別ごとの入力項目 ----------------------------------*/
CREATE TABLE dbo.m_request_field (
    RequestTypeCode NVARCHAR(20)   NOT NULL,
    FieldNo         INT            NOT NULL,
    FieldName       NVARCHAR(60)   NOT NULL,
    FieldType       NVARCHAR(12)   NOT NULL,   -- TEXT/MULTILINE/NUMBER/AMOUNT/DATE/CHOICE
    IsRequired      BIT            NOT NULL CONSTRAINT DF_rf_req DEFAULT 0,
    Choices         NVARCHAR(400)  NULL,       -- CHOICE の選択肢 (改行区切り)
    HintText        NVARCHAR(200)  NULL,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_rf_order DEFAULT 0,
    CONSTRAINT PK_m_request_field PRIMARY KEY (RequestTypeCode, FieldNo),
    CONSTRAINT FK_rf_type FOREIGN KEY (RequestTypeCode) REFERENCES dbo.m_request_type(RequestTypeCode) ON DELETE CASCADE,
    CONSTRAINT CK_rf_type CHECK (FieldType IN (N'TEXT', N'MULTILINE', N'NUMBER', N'AMOUNT', N'DATE', N'CHOICE'))
);
GO



/*--- 1-18. 法人税 別表四の加算・減算項目 ---------------------------
 *
 * 当期利益から所得金額を導く過程 (別表四) の項目を、
 * 会社ごとに増減できるようにマスタで持つ。
 *------------------------------------------------------------------*/
CREATE TABLE dbo.m_tax_adjust_item (
    AdjustItemCode  NVARCHAR(20)   NOT NULL,
    ItemName        NVARCHAR(80)   NOT NULL,
    AdjustType      NVARCHAR(10)   NOT NULL,      -- ADD=加算 / SUBTRACT=減算
    /* 社外流出の区分 (別表四の「処分」欄)。留保 = 別表五(一) に引き継ぐ */
    Disposition     NVARCHAR(10)   NOT NULL,      -- RESERVE=留保 / OUTFLOW=社外流出
    Description     NVARCHAR(300)  NULL,
    /* 集計元の勘定科目 (指定すると当期の残高を初期値として提示する) */
    SourceAccount   NVARCHAR(10)   NULL,
    IsBuiltIn       BIT            NOT NULL CONSTRAINT DF_tai_builtin DEFAULT 0,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_tai_order DEFAULT 0,
    IsActive        BIT            NOT NULL CONSTRAINT DF_tai_active DEFAULT 1,
    CONSTRAINT PK_m_tax_adjust_item PRIMARY KEY (AdjustItemCode),
    CONSTRAINT FK_tai_acc FOREIGN KEY (SourceAccount) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT CK_tai_type CHECK (AdjustType IN (N'ADD', N'SUBTRACT')),
    CONSTRAINT CK_tai_disp CHECK (Disposition IN (N'RESERVE', N'OUTFLOW'))
);
GO

/*--- 1-16. EDI 連携インターフェース --------------------------------
 *
 * 取引先とのファイル連携を、画面の設定だけで足せるようにしたもの。
 * 「ファイル形式」「取得方法」「レイアウト」「スケジュール」を 1 件の
 * インターフェースとして定義し、種別 (DataType) ごとの取込処理に渡す。
 *
 * 取得方法 (SourceType) と種別 (DataType) は拡張枠として文字列で持ち、
 * 実装済みのものだけをアプリ側で受け付ける。
 *------------------------------------------------------------------*/
CREATE TABLE dbo.m_edi_interface (
    InterfaceCode   NVARCHAR(20)   NOT NULL,
    InterfaceName   NVARCHAR(60)   NOT NULL,
    Description     NVARCHAR(300)  NULL,
    Direction       NVARCHAR(10)   NOT NULL,      -- INBOUND (受信) / OUTBOUND (送信 : 拡張枠)
    DataType        NVARCHAR(30)   NOT NULL,      -- PURCHASE_ORDER / ORDER_RECEIPT (拡張枠)
    PartnerCode     NVARCHAR(10)   NULL,          -- 特定の取引先に限定する場合

    /*--- ファイル形式 ---*/
    FileFormat      NVARCHAR(10)   NOT NULL,      -- CSV / TSV / FIXED
    FileEncoding    NVARCHAR(20)   NOT NULL,      -- UTF-8 / SHIFT_JIS
    Delimiter       NVARCHAR(4)    NULL,          -- CSV で区切り文字を変える場合
    QuoteChar       NVARCHAR(1)    NULL,          -- 囲み文字 (既定は ")
    HasHeaderLine   BIT            NOT NULL CONSTRAINT DF_edi_header DEFAULT 1,
    SkipLines       INT            NOT NULL CONSTRAINT DF_edi_skip DEFAULT 0,   -- 先頭の読み飛ばし行数
    SkipFooterLines INT            NOT NULL CONSTRAINT DF_edi_skipf DEFAULT 0,  -- 末尾の読み飛ばし行数

    /*--- 取得方法 ---*/
    SourceType      NVARCHAR(20)   NOT NULL,      -- LOCAL_FOLDER (実装済) / FTP / SFTP / HTTPS (拡張枠)
    SourcePath      NVARCHAR(400)  NOT NULL,      -- 取得元フォルダ
    FilePattern     NVARCHAR(100)  NOT NULL CONSTRAINT DF_edi_pattern DEFAULT N'*.csv',
    AfterAction     NVARCHAR(10)   NOT NULL,      -- MOVE / DELETE / NONE
    ArchivePath     NVARCHAR(400)  NULL,          -- MOVE のときの移動先

    /*--- スケジュール ---*/
    ScheduleType    NVARCHAR(10)   NOT NULL,      -- MANUAL / INTERVAL / DAILY
    IntervalMinutes INT            NULL,          -- INTERVAL のとき
    DailyTime       TIME(0)        NULL,          -- DAILY のとき
    NextRunAt       DATETIME2(0)   NULL,          -- 次回の実行予定 (実行時に更新)
    RunningSince    DATETIME2(0)   NULL,          -- 実行中の目印 (二重起動の防止)

    /*--- 取込後の処理 ---*/
    AutoPost        BIT            NOT NULL CONSTRAINT DF_edi_post DEFAULT 0,   -- 仕訳を転記まで行うか
    AutoPlaceOrder  BIT            NOT NULL CONSTRAINT DF_edi_place DEFAULT 0,  -- 発注確定まで行うか
    RunAsUserId     INT            NOT NULL,      -- 取込を実行する利用者 (権限と監査ログの主体)

    /*--- 失敗通知 ---*/
    NotifyEmail     NVARCHAR(400)  NULL,          -- 失敗時の通知先 (カンマ区切り)
    NotifyOnSuccess BIT            NOT NULL CONSTRAINT DF_edi_notifyok DEFAULT 0,

    IsActive        BIT            NOT NULL CONSTRAINT DF_edi_active DEFAULT 1,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_edi_order DEFAULT 0,
    LastRunAt       DATETIME2(0)   NULL,
    LastStatus      NVARCHAR(10)   NULL,          -- SUCCESS / PARTIAL / FAILED
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_edi_cre DEFAULT SYSDATETIME(),
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_edi_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NULL,
    CONSTRAINT PK_m_edi_interface PRIMARY KEY (InterfaceCode),
    CONSTRAINT FK_edi_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_edi_user FOREIGN KEY (RunAsUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_edi_direction CHECK (Direction IN (N'INBOUND', N'OUTBOUND')),
    CONSTRAINT CK_edi_format CHECK (FileFormat IN (N'CSV', N'TSV', N'FIXED')),
    CONSTRAINT CK_edi_after CHECK (AfterAction IN (N'MOVE', N'DELETE', N'NONE')),
    CONSTRAINT CK_edi_schedule CHECK (ScheduleType IN (N'MANUAL', N'INTERVAL', N'DAILY')),
    CONSTRAINT CK_edi_interval CHECK (ScheduleType <> N'INTERVAL' OR (IntervalMinutes IS NOT NULL AND IntervalMinutes >= 1)),
    CONSTRAINT CK_edi_daily CHECK (ScheduleType <> N'DAILY' OR DailyTime IS NOT NULL),
    CONSTRAINT CK_edi_archive CHECK (AfterAction <> N'MOVE' OR ArchivePath IS NOT NULL)
);
GO

/*--- 1-17. EDI ファイルレイアウト ----------------------------------*/
CREATE TABLE dbo.m_edi_field (
    InterfaceCode   NVARCHAR(20)   NOT NULL,
    FieldNo         INT            NOT NULL,
    FieldName       NVARCHAR(60)   NOT NULL,      -- ファイル側の項目名 (画面表示用)
    TargetField     NVARCHAR(30)   NOT NULL,      -- 取り込み先の論理項目 (ITEM_NAME 等)
    ColumnIndex     INT            NULL,          -- CSV/TSV : 0 起点の列位置
    StartPos        INT            NULL,          -- FIXED : 1 起点の開始位置 (バイト数ではなく文字数)
    FieldLength     INT            NULL,          -- FIXED : 文字数
    DataType        NVARCHAR(10)   NOT NULL,      -- STRING / NUMBER / AMOUNT / DATE
    FieldFormat     NVARCHAR(30)   NULL,          -- DATE の書式 (yyyyMMdd 等)
    IsRequired      BIT            NOT NULL CONSTRAINT DF_edif_req DEFAULT 0,
    DefaultValue    NVARCHAR(100)  NULL,          -- 空欄のときに補う値
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_edif_order DEFAULT 0,
    CONSTRAINT PK_m_edi_field PRIMARY KEY (InterfaceCode, FieldNo),
    CONSTRAINT FK_edif_interface FOREIGN KEY (InterfaceCode) REFERENCES dbo.m_edi_interface(InterfaceCode) ON DELETE CASCADE,
    CONSTRAINT CK_edif_type CHECK (DataType IN (N'STRING', N'NUMBER', N'AMOUNT', N'DATE')),
    CONSTRAINT CK_edif_pos CHECK (ColumnIndex IS NOT NULL OR (StartPos IS NOT NULL AND FieldLength IS NOT NULL))
);
GO

/*====================================================================
 * 2. 採番
 *==================================================================*/
CREATE TABLE dbo.t_number_sequence (
    SequenceKey     NVARCHAR(30)   NOT NULL,       -- 例: EXP-202609 / JNL-2026
    LastNumber      INT            NOT NULL,
    CONSTRAINT PK_t_number_sequence PRIMARY KEY (SequenceKey)
);
GO

/*====================================================================
 * 3. 経費精算ワークフロー
 *==================================================================*/

/*--- 3-1. 経費申請ヘッダ -------------------------------------------*/
/* Status : DRAFT      = 下書き
            PENDING    = 承認待ち
            RETURNED   = 差戻し (申請者が修正して再申請可)
            REJECTED   = 却下 (終了)
            CANCELED   = 取下げ (終了)
            APPROVED   = 承認済 (仕訳未起票)
            JOURNALIZED= 仕訳起票済
            PAID       = 支払済
   PaymentMethod : REIMBURSE=立替精算 / ADVANCE=仮払精算 / CARD=法人カード */
CREATE TABLE dbo.t_expense_request (
    RequestId       INT            IDENTITY(1,1) NOT NULL,
    RequestNo       NVARCHAR(20)   NOT NULL,
    ApplicantUserId INT            NOT NULL,
    DeptCode        NVARCHAR(10)   NOT NULL,
    RequestDate     DATE           NOT NULL,
    Title           NVARCHAR(100)  NOT NULL,
    PaymentMethod   NVARCHAR(10)   NOT NULL,
    AdvanceAmount   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_er_adv DEFAULT 0,   -- 仮払金額
    PartnerCode     NVARCHAR(10)   NULL,           -- 法人カードの場合のカード会社
    TotalAmount     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_er_total DEFAULT 0, -- 税込合計
    TotalTax        DECIMAL(18,2)  NOT NULL CONSTRAINT DF_er_tax DEFAULT 0,   -- 消費税相当額
    TotalNet        DECIMAL(18,2)  NOT NULL CONSTRAINT DF_er_net DEFAULT 0,   -- 税抜合計
    Status          NVARCHAR(12)   NOT NULL,
    CurrentStepNo   INT            NOT NULL CONSTRAINT DF_er_step DEFAULT 0,
    SubmittedAt     DATETIME2(0)   NULL,
    CompletedAt     DATETIME2(0)   NULL,
    JournalId       INT            NULL,
    PayableId       INT            NULL,
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_er_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_er_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_expense_request PRIMARY KEY (RequestId),
    CONSTRAINT UQ_t_expense_request_no UNIQUE (RequestNo),
    CONSTRAINT FK_er_user FOREIGN KEY (ApplicantUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_er_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_er_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT CK_er_status CHECK (Status IN (N'DRAFT', N'PENDING', N'RETURNED', N'REJECTED', N'CANCELED', N'APPROVED', N'JOURNALIZED', N'PAID')),
    CONSTRAINT CK_er_pm CHECK (PaymentMethod IN (N'REIMBURSE', N'ADVANCE', N'CARD')),
    CONSTRAINT CK_er_amount CHECK (TotalAmount >= 0 AND AdvanceAmount >= 0)
);
GO
CREATE INDEX IX_er_applicant ON dbo.t_expense_request (ApplicantUserId, Status);
CREATE INDEX IX_er_status ON dbo.t_expense_request (Status, RequestDate);
GO

/*--- 3-2. 経費申請明細 ---------------------------------------------*/
CREATE TABLE dbo.t_expense_line (
    LineId          INT            IDENTITY(1,1) NOT NULL,
    RequestId       INT            NOT NULL,
    [LineNo]        INT            NOT NULL,
    ExpenseDate     DATE           NOT NULL,
    CategoryCode    NVARCHAR(10)   NOT NULL,
    AccountCode     NVARCHAR(10)   NOT NULL,
    DeptCode        NVARCHAR(10)   NOT NULL,
    PartnerCode     NVARCHAR(10)   NULL,
    ProjectId       INT            NULL,          -- 工事に紐づく経費 (工事業)
    Description     NVARCHAR(200)  NOT NULL,
    Attendees       NVARCHAR(200)  NULL,           -- 交際費の参加者
    Amount          DECIMAL(18,2)  NOT NULL,       -- 税込金額
    TaxCode         NVARCHAR(10)   NOT NULL,
    TaxAmount       DECIMAL(18,2)  NOT NULL,       -- 消費税相当額
    NetAmount       DECIMAL(18,2)  NOT NULL,       -- 税抜金額
    DeductibleTax   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_el_dtax DEFAULT 0,  -- 控除対象消費税
    NonDeductibleTax DECIMAL(18,2) NOT NULL CONSTRAINT DF_el_ndtax DEFAULT 0, -- 控除対象外(費用算入)
    HasReceipt      BIT            NOT NULL CONSTRAINT DF_el_receipt DEFAULT 0,
    HasInvoiceReg   BIT            NOT NULL CONSTRAINT DF_el_inv DEFAULT 0,   -- 適格請求書か
    InvoiceRegNo    NVARCHAR(14)   NULL,
    ReceiptFileName NVARCHAR(260)  NULL,
    CONSTRAINT PK_t_expense_line PRIMARY KEY (LineId),
    CONSTRAINT UQ_t_expense_line_no UNIQUE (RequestId, [LineNo]),
    CONSTRAINT FK_el_req FOREIGN KEY (RequestId) REFERENCES dbo.t_expense_request(RequestId) ON DELETE CASCADE,
    CONSTRAINT FK_el_cat FOREIGN KEY (CategoryCode) REFERENCES dbo.m_expense_category(CategoryCode),
    CONSTRAINT FK_el_acc FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_el_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_el_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_el_tax FOREIGN KEY (TaxCode) REFERENCES dbo.m_tax_class(TaxCode),
    CONSTRAINT CK_el_amount CHECK (Amount > 0)
);
GO
CREATE INDEX IX_el_req ON dbo.t_expense_line (RequestId, [LineNo]);
GO

/*--- 3-3. 承認タスク -----------------------------------------------*/
CREATE TABLE dbo.t_approval_task (
    TaskId          INT            IDENTITY(1,1) NOT NULL,
    RequestId       INT            NOT NULL,
    StepNo          INT            NOT NULL,
    StepName        NVARCHAR(40)   NOT NULL,
    ApproverType    NVARCHAR(20)   NOT NULL,
    ApproverRole    NVARCHAR(20)   NULL,
    ApproverUserId  INT            NULL,           -- 解決済みの承認者 (ROLE の場合は NULL)
    Status          NVARCHAR(10)   NOT NULL,       -- WAITING / APPROVED / REJECTED / RETURNED / SKIPPED
    ActedByUserId   INT            NULL,
    ActedAt         DATETIME2(0)   NULL,
    Comment         NVARCHAR(500)  NULL,
    CONSTRAINT PK_t_approval_task PRIMARY KEY (TaskId),
    CONSTRAINT UQ_t_approval_task UNIQUE (RequestId, StepNo),
    CONSTRAINT FK_at_req FOREIGN KEY (RequestId) REFERENCES dbo.t_expense_request(RequestId) ON DELETE CASCADE,
    CONSTRAINT FK_at_user FOREIGN KEY (ApproverUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_at_acted FOREIGN KEY (ActedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_at_status CHECK (Status IN (N'WAITING', N'APPROVED', N'REJECTED', N'RETURNED', N'SKIPPED'))
);
GO
CREATE INDEX IX_at_pending ON dbo.t_approval_task (Status, ApproverUserId);
GO

/*--- 3-4. 承認履歴 -------------------------------------------------*/
CREATE TABLE dbo.t_approval_history (
    HistoryId       INT            IDENTITY(1,1) NOT NULL,
    RequestId       INT            NOT NULL,
    StepNo          INT            NOT NULL,
    ActionCode      NVARCHAR(12)   NOT NULL,       -- SUBMIT/APPROVE/REJECT/RETURN/CANCEL/JOURNAL/PAY
    ActorUserId     INT            NOT NULL,
    Comment         NVARCHAR(500)  NULL,
    ActedAt         DATETIME2(0)   NOT NULL CONSTRAINT DF_ah_at DEFAULT SYSDATETIME(),
    CONSTRAINT PK_t_approval_history PRIMARY KEY (HistoryId),
    CONSTRAINT FK_ah_req FOREIGN KEY (RequestId) REFERENCES dbo.t_expense_request(RequestId) ON DELETE CASCADE,
    CONSTRAINT FK_ah_user FOREIGN KEY (ActorUserId) REFERENCES dbo.m_user(UserId)
);
GO
CREATE INDEX IX_ah_req ON dbo.t_approval_history (RequestId, ActedAt);
GO

/*====================================================================
 * 4. 会計
 *==================================================================*/

/*--- 4-1. 期首残高 -------------------------------------------------*/
CREATE TABLE dbo.t_opening_balance (
    FiscalYear      INT            NOT NULL,
    AccountCode     NVARCHAR(10)   NOT NULL,
    DeptCode        NVARCHAR(10)   NOT NULL CONSTRAINT DF_ob_dept DEFAULT N'*',
    DebitAmount     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ob_dr DEFAULT 0,
    CreditAmount    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ob_cr DEFAULT 0,
    CONSTRAINT PK_t_opening_balance PRIMARY KEY (FiscalYear, AccountCode, DeptCode),
    CONSTRAINT FK_ob_fy FOREIGN KEY (FiscalYear) REFERENCES dbo.m_fiscal_year(FiscalYear),
    CONSTRAINT FK_ob_acc FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode)
);
GO

/*--- 4-2. 仕訳ヘッダ -----------------------------------------------*/
/* JournalType : NORMAL=通常 EXPENSE=経費精算連携 PAYMENT=支払
                 ADJUST=決算整理 TRANSFER=損益振替 CARRY=繰越
   Status      : DRAFT=未転記 POSTED=転記済 REVERSED=取消済              */
CREATE TABLE dbo.t_journal (
    JournalId       INT            IDENTITY(1,1) NOT NULL,
    JournalNo       NVARCHAR(20)   NOT NULL,
    FiscalYear      INT            NOT NULL,
    PeriodNo        INT            NOT NULL,
    JournalDate     DATE           NOT NULL,
    JournalType     NVARCHAR(10)   NOT NULL,
    Description     NVARCHAR(200)  NOT NULL,
    TotalDebit      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_j_dr DEFAULT 0,
    TotalCredit     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_j_cr DEFAULT 0,
    Status          NVARCHAR(10)   NOT NULL,
    /* 消費税の端数処理 : LINE=明細単位 (既定) / VOUCHER=伝票単位 */
    TaxCalcMode     NVARCHAR(10)   NOT NULL CONSTRAINT DF_j_taxmode DEFAULT N'LINE',
    /* 伝票単位で計算し直したときの、明細合計との差額 */
    TaxAdjustment   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_j_taxadj DEFAULT 0,
    SourceType      NVARCHAR(20)   NULL,           -- EXPENSE_REQUEST / PAYMENT / MANUAL
    SourceId        INT            NULL,
    ReversalOfId    INT            NULL,           -- 赤伝の対象仕訳
    PostedAt        DATETIME2(0)   NULL,
    PostedByUserId  INT            NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_j_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_j_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_journal PRIMARY KEY (JournalId),
    CONSTRAINT UQ_t_journal_no UNIQUE (JournalNo),
    CONSTRAINT FK_j_period FOREIGN KEY (FiscalYear, PeriodNo) REFERENCES dbo.m_fiscal_period(FiscalYear, PeriodNo),
    CONSTRAINT FK_j_rev FOREIGN KEY (ReversalOfId) REFERENCES dbo.t_journal(JournalId),
    CONSTRAINT CK_j_type CHECK (JournalType IN (N'NORMAL', N'EXPENSE', N'PAYMENT', N'ADJUST', N'TRANSFER', N'CARRY')),
    CONSTRAINT CK_j_status CHECK (Status IN (N'DRAFT', N'POSTED', N'REVERSED')),
    CONSTRAINT CK_j_taxmode CHECK (TaxCalcMode IN (N'LINE', N'VOUCHER')),
    CONSTRAINT CK_j_balance CHECK (TotalDebit = TotalCredit)
);
GO
CREATE INDEX IX_j_period ON dbo.t_journal (FiscalYear, PeriodNo, Status);
CREATE INDEX IX_j_date ON dbo.t_journal (JournalDate, Status);
CREATE INDEX IX_j_source ON dbo.t_journal (SourceType, SourceId);
GO

/*--- 4-3. 仕訳明細 -------------------------------------------------*/
CREATE TABLE dbo.t_journal_line (
    JournalLineId   INT            IDENTITY(1,1) NOT NULL,
    JournalId       INT            NOT NULL,
    [LineNo]        INT            NOT NULL,
    DrCr            NCHAR(1)       NOT NULL,       -- D=借方 C=貸方
    AccountCode     NVARCHAR(10)   NOT NULL,
    DeptCode        NVARCHAR(10)   NOT NULL CONSTRAINT DF_jl_dept DEFAULT N'*',
    PartnerCode     NVARCHAR(10)   NULL,
    ProjectId       INT            NULL,          -- 工事別の原価集計に使う (工事業)
    Amount          DECIMAL(18,2)  NOT NULL,
    TaxCode         NVARCHAR(10)   NULL,
    TaxAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_jl_tax DEFAULT 0,
    Description     NVARCHAR(200)  NULL,
    CONSTRAINT PK_t_journal_line PRIMARY KEY (JournalLineId),
    CONSTRAINT UQ_t_journal_line_no UNIQUE (JournalId, [LineNo]),
    CONSTRAINT FK_jl_j FOREIGN KEY (JournalId) REFERENCES dbo.t_journal(JournalId) ON DELETE CASCADE,
    CONSTRAINT FK_jl_acc FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_jl_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_jl_tax FOREIGN KEY (TaxCode) REFERENCES dbo.m_tax_class(TaxCode),
    CONSTRAINT CK_jl_drcr CHECK (DrCr IN (N'D', N'C')),
    CONSTRAINT CK_jl_amount CHECK (Amount >= 0)
);
GO
CREATE INDEX IX_jl_account ON dbo.t_journal_line (AccountCode, JournalId);
CREATE INDEX IX_jl_dept ON dbo.t_journal_line (DeptCode, AccountCode);
GO

/*--- 4-4. 債務 (未払金) --------------------------------------------*/
/* PayeeType : EMPLOYEE=従業員立替 / PARTNER=取引先                     */
CREATE TABLE dbo.t_payable (
    PayableId       INT            IDENTITY(1,1) NOT NULL,
    PayableNo       NVARCHAR(20)   NOT NULL,
    PayeeType       NVARCHAR(10)   NOT NULL,
    PayeeUserId     INT            NULL,
    PayeePartnerCode NVARCHAR(10)  NULL,
    SourceType      NVARCHAR(20)   NOT NULL,       -- EXPENSE_REQUEST / MANUAL
    SourceId        INT            NULL,
    AccountCode     NVARCHAR(10)   NOT NULL,       -- 相手勘定 (未払金 等)
    DueDate         DATE           NOT NULL,
    Amount          DECIMAL(18,2)  NOT NULL,
    PaidAmount      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pa_paid DEFAULT 0,
    Status          NVARCHAR(10)   NOT NULL,       -- OPEN / PARTIAL / PAID / CANCELED
    Description     NVARCHAR(200)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pa_cre DEFAULT SYSDATETIME(),
    CONSTRAINT PK_t_payable PRIMARY KEY (PayableId),
    CONSTRAINT UQ_t_payable_no UNIQUE (PayableNo),
    CONSTRAINT FK_pa_user FOREIGN KEY (PayeeUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_pa_partner FOREIGN KEY (PayeePartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_pa_acc FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT CK_pa_type CHECK (PayeeType IN (N'EMPLOYEE', N'PARTNER')),
    CONSTRAINT CK_pa_status CHECK (Status IN (N'OPEN', N'PARTIAL', N'PAID', N'CANCELED')),
    CONSTRAINT CK_pa_amount CHECK (Amount > 0 AND PaidAmount >= 0 AND PaidAmount <= Amount)
);
GO
CREATE INDEX IX_pa_status ON dbo.t_payable (Status, DueDate);
GO

/*--- 4-5. 支払 ----------------------------------------------------*/
CREATE TABLE dbo.t_payment (
    PaymentId       INT            IDENTITY(1,1) NOT NULL,
    PaymentNo       NVARCHAR(20)   NOT NULL,
    PaymentDate     DATE           NOT NULL,
    PayFromAccount  NVARCHAR(10)   NOT NULL,       -- 出金元 (普通預金 等)
    TotalAmount     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pm_total DEFAULT 0,
    Status          NVARCHAR(10)   NOT NULL,       -- DRAFT / CONFIRMED / CANCELED
    JournalId       INT            NULL,
    FbFileName      NVARCHAR(260)  NULL,
    Remarks         NVARCHAR(200)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pm_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    CONSTRAINT PK_t_payment PRIMARY KEY (PaymentId),
    CONSTRAINT UQ_t_payment_no UNIQUE (PaymentNo),
    CONSTRAINT FK_pm_acc FOREIGN KEY (PayFromAccount) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_pm_j FOREIGN KEY (JournalId) REFERENCES dbo.t_journal(JournalId),
    CONSTRAINT CK_pm_status CHECK (Status IN (N'DRAFT', N'CONFIRMED', N'CANCELED'))
);
GO

CREATE TABLE dbo.t_payment_detail (
    PaymentDetailId INT            IDENTITY(1,1) NOT NULL,
    PaymentId       INT            NOT NULL,
    [LineNo]        INT            NOT NULL,
    PayableId       INT            NOT NULL,
    Amount          DECIMAL(18,2)  NOT NULL,
    CONSTRAINT PK_t_payment_detail PRIMARY KEY (PaymentDetailId),
    CONSTRAINT UQ_t_payment_detail UNIQUE (PaymentId, [LineNo]),
    CONSTRAINT FK_pd_pm FOREIGN KEY (PaymentId) REFERENCES dbo.t_payment(PaymentId) ON DELETE CASCADE,
    CONSTRAINT FK_pd_pa FOREIGN KEY (PayableId) REFERENCES dbo.t_payable(PayableId),
    CONSTRAINT CK_pd_amount CHECK (Amount > 0)
);
GO

/*--- 4-6. 監査ログ -------------------------------------------------*/
CREATE TABLE dbo.t_audit_log (
    LogId           BIGINT         IDENTITY(1,1) NOT NULL,
    LoggedAt        DATETIME2(0)   NOT NULL CONSTRAINT DF_al_at DEFAULT SYSDATETIME(),
    UserId          INT            NULL,
    LoginId         NVARCHAR(30)   NULL,
    EventType       NVARCHAR(30)   NOT NULL,
    TargetType      NVARCHAR(30)   NULL,
    TargetId        NVARCHAR(30)   NULL,
    Detail          NVARCHAR(1000) NULL,
    CONSTRAINT PK_t_audit_log PRIMARY KEY (LogId)
);
GO
CREATE INDEX IX_al_at ON dbo.t_audit_log (LoggedAt DESC);
GO

/*====================================================================
 * 5. 汎用申請 (稟議・購買・休暇など)
 *
 * 経費精算と同じワークフロー (申請 → 多段階承認 → 差戻し/却下) を、
 * 申請種別マスタで定義した任意の入力項目に対して適用する。
 *==================================================================*/

CREATE TABLE dbo.t_general_request (
    RequestId       INT            IDENTITY(1,1) NOT NULL,
    RequestNo       NVARCHAR(20)   NOT NULL,
    RequestTypeCode NVARCHAR(20)   NOT NULL,
    ApplicantUserId INT            NOT NULL,
    DeptCode        NVARCHAR(10)   NOT NULL,
    RequestDate     DATE           NOT NULL,
    Title           NVARCHAR(100)  NOT NULL,
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_gr_amount DEFAULT 0,
    Body            NVARCHAR(2000) NULL,
    Status          NVARCHAR(12)   NOT NULL,
    CurrentStepNo   INT            NOT NULL CONSTRAINT DF_gr_step DEFAULT 0,
    SubmittedAt     DATETIME2(0)   NULL,
    CompletedAt     DATETIME2(0)   NULL,
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_gr_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_gr_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_general_request PRIMARY KEY (RequestId),
    CONSTRAINT UQ_t_general_request_no UNIQUE (RequestNo),
    CONSTRAINT FK_gr_type FOREIGN KEY (RequestTypeCode) REFERENCES dbo.m_request_type(RequestTypeCode),
    CONSTRAINT FK_gr_user FOREIGN KEY (ApplicantUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_gr_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT CK_gr_status CHECK (Status IN (N'DRAFT', N'PENDING', N'RETURNED', N'REJECTED', N'CANCELED', N'APPROVED')),
    CONSTRAINT CK_gr_amount CHECK (Amount >= 0)
);
GO
CREATE INDEX IX_gr_applicant ON dbo.t_general_request (ApplicantUserId, Status);
CREATE INDEX IX_gr_status ON dbo.t_general_request (Status, RequestDate);
GO

CREATE TABLE dbo.t_general_request_value (
    RequestId       INT            NOT NULL,
    FieldNo         INT            NOT NULL,
    FieldValue      NVARCHAR(1000) NULL,
    CONSTRAINT PK_t_general_request_value PRIMARY KEY (RequestId, FieldNo),
    CONSTRAINT FK_grv_req FOREIGN KEY (RequestId) REFERENCES dbo.t_general_request(RequestId) ON DELETE CASCADE
);
GO

CREATE TABLE dbo.t_general_approval_task (
    TaskId          INT            IDENTITY(1,1) NOT NULL,
    RequestId       INT            NOT NULL,
    StepNo          INT            NOT NULL,
    StepName        NVARCHAR(40)   NOT NULL,
    ApproverType    NVARCHAR(20)   NOT NULL,
    ApproverRole    NVARCHAR(20)   NULL,
    ApproverUserId  INT            NULL,
    Status          NVARCHAR(10)   NOT NULL,
    ActedByUserId   INT            NULL,
    ActedAt         DATETIME2(0)   NULL,
    Comment         NVARCHAR(500)  NULL,
    CONSTRAINT PK_t_general_approval_task PRIMARY KEY (TaskId),
    CONSTRAINT UQ_t_general_approval_task UNIQUE (RequestId, StepNo),
    CONSTRAINT FK_gat_req FOREIGN KEY (RequestId) REFERENCES dbo.t_general_request(RequestId) ON DELETE CASCADE,
    CONSTRAINT FK_gat_user FOREIGN KEY (ApproverUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_gat_acted FOREIGN KEY (ActedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_gat_status CHECK (Status IN (N'WAITING', N'APPROVED', N'REJECTED', N'RETURNED', N'SKIPPED'))
);
GO
CREATE INDEX IX_gat_pending ON dbo.t_general_approval_task (Status, ApproverUserId);
GO

CREATE TABLE dbo.t_general_approval_history (
    HistoryId       INT            IDENTITY(1,1) NOT NULL,
    RequestId       INT            NOT NULL,
    StepNo          INT            NOT NULL,
    ActionCode      NVARCHAR(12)   NOT NULL,
    ActorUserId     INT            NOT NULL,
    Comment         NVARCHAR(500)  NULL,
    ActedAt         DATETIME2(0)   NOT NULL CONSTRAINT DF_gah_at DEFAULT SYSDATETIME(),
    CONSTRAINT PK_t_general_approval_history PRIMARY KEY (HistoryId),
    CONSTRAINT FK_gah_req FOREIGN KEY (RequestId) REFERENCES dbo.t_general_request(RequestId) ON DELETE CASCADE,
    CONSTRAINT FK_gah_user FOREIGN KEY (ActorUserId) REFERENCES dbo.m_user(UserId)
);
GO

/*====================================================================
 * 6. 証憑
 *
 * 選択されたファイルのパスを登録し、必要に応じて格納フォルダに
 * 書き込み・削除の拒否 ACL を設定する (改ざん・誤削除の防止)。
 * SHA-256 を記録し、後から差し替えを検知できるようにする。
 *==================================================================*/
CREATE TABLE dbo.t_evidence (
    EvidenceId      INT            IDENTITY(1,1) NOT NULL,
    SourceType      NVARCHAR(20)   NOT NULL,   -- EXPENSE_REQUEST / GENERAL_REQUEST / QUOTATION / PURCHASE_ORDER / INVOICE
    SourceId        INT            NOT NULL,
    [LineNo]        INT            NULL,       -- 経費明細に紐づく場合の明細番号
    FileName        NVARCHAR(260)  NOT NULL,
    FilePath        NVARCHAR(500)  NOT NULL,
    FolderPath      NVARCHAR(500)  NOT NULL,
    FileSize        BIGINT         NOT NULL,
    Sha256          NVARCHAR(64)   NOT NULL,
    StorageMode     NVARCHAR(10)   NOT NULL,   -- COPY=保管フォルダへ取込 / LINK=元の場所を参照
    IsFolderLocked  BIT            NOT NULL CONSTRAINT DF_ev_lock DEFAULT 0,
    LockedAt        DATETIME2(0)   NULL,
    Remarks         NVARCHAR(300)  NULL,
    RegisteredAt    DATETIME2(0)   NOT NULL CONSTRAINT DF_ev_at DEFAULT SYSDATETIME(),
    RegisteredByUserId INT         NOT NULL,
    CONSTRAINT PK_t_evidence PRIMARY KEY (EvidenceId),
    CONSTRAINT FK_ev_user FOREIGN KEY (RegisteredByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_ev_source CHECK (SourceType IN (N'EXPENSE_REQUEST', N'GENERAL_REQUEST', N'QUOTATION', N'PURCHASE_ORDER', N'INVOICE')),
    CONSTRAINT CK_ev_mode CHECK (StorageMode IN (N'COPY', N'LINK'))
);
GO
CREATE INDEX IX_ev_source ON dbo.t_evidence (SourceType, SourceId);
GO


/*====================================================================
 * 7. 見積・発注
 *
 * 購買・稟議などの申請から、相見積の記録 → 採用 → 発注 → 検収 までを
 * 管理する。検収した時点で費用計上の仕訳と債務を自動生成し、
 * 既存の支払管理 (t_payable → t_payment) に合流させる。
 *
 * 金額は本システム共通の扱いに合わせ、単価・金額とも「税込」で保持する。
 * 消費税は明細単位で計算し、インボイス経過措置も経費精算と同じ規則で適用する。
 *==================================================================*/

/*--- 7-1. 見積 -----------------------------------------------------*/
CREATE TABLE dbo.t_quotation (
    QuotationId     INT            IDENTITY(1,1) NOT NULL,
    QuotationNo     NVARCHAR(20)   NOT NULL,      -- 社内管理番号 QUO-yyyyMM-0001
    RequestId       INT            NULL,          -- 紐づく汎用申請 (購買・稟議など)
    PartnerCode     NVARCHAR(10)   NOT NULL,      -- 見積提出元
    PartnerQuoteNo  NVARCHAR(40)   NULL,          -- 取引先が採番した見積番号
    Title           NVARCHAR(100)  NOT NULL,
    QuotationDate   DATE           NOT NULL,      -- 見積日
    ValidUntil      DATE           NULL,          -- 見積有効期限
    DeliveryDays    INT            NULL,          -- 納期 (日数)
    PaymentTerms    NVARCHAR(100)  NULL,
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_q_amount DEFAULT 0,  -- 税込合計
    TaxAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_q_tax DEFAULT 0,
    NetAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_q_net DEFAULT 0,
    Status          NVARCHAR(10)   NOT NULL,      -- DRAFT / RECEIVED / ADOPTED / REJECTED
    DecidedAt       DATETIME2(0)   NULL,          -- 採用/不採用を決めた日時
    DecidedByUserId INT            NULL,
    DecisionReason  NVARCHAR(300)  NULL,          -- 採用理由 / 不採用理由
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_q_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_q_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_quotation PRIMARY KEY (QuotationId),
    CONSTRAINT UQ_t_quotation_no UNIQUE (QuotationNo),
    CONSTRAINT FK_q_request FOREIGN KEY (RequestId) REFERENCES dbo.t_general_request(RequestId),
    CONSTRAINT FK_q_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_q_decided FOREIGN KEY (DecidedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_q_status CHECK (Status IN (N'DRAFT', N'RECEIVED', N'ADOPTED', N'REJECTED')),
    CONSTRAINT CK_q_amount CHECK (Amount >= 0 AND TaxAmount >= 0 AND NetAmount >= 0),
    CONSTRAINT CK_q_valid CHECK (ValidUntil IS NULL OR ValidUntil >= QuotationDate)
);
GO
CREATE INDEX IX_q_request ON dbo.t_quotation (RequestId, Status);
CREATE INDEX IX_q_partner ON dbo.t_quotation (PartnerCode, QuotationDate);
GO

/*--- 7-2. 見積明細 -------------------------------------------------*/
CREATE TABLE dbo.t_quotation_line (
    QuotationLineId INT            IDENTITY(1,1) NOT NULL,
    QuotationId     INT            NOT NULL,
    [LineNo]        INT            NOT NULL,
    ItemName        NVARCHAR(120)  NOT NULL,
    Spec            NVARCHAR(200)  NULL,          -- 仕様・型番
    Quantity        DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ql_qty DEFAULT 1,
    UnitName        NVARCHAR(10)   NULL,          -- 個 / 式 / 人月 など
    UnitPrice       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ql_price DEFAULT 0,  -- 税込単価
    Amount          DECIMAL(18,2)  NOT NULL,      -- 税込金額 (数量 × 単価)
    TaxCode         NVARCHAR(10)   NOT NULL,
    TaxAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ql_tax DEFAULT 0,
    NetAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ql_net DEFAULT 0,
    Remarks         NVARCHAR(200)  NULL,
    CONSTRAINT PK_t_quotation_line PRIMARY KEY (QuotationLineId),
    CONSTRAINT UQ_t_quotation_line UNIQUE (QuotationId, [LineNo]),
    CONSTRAINT FK_ql_quotation FOREIGN KEY (QuotationId) REFERENCES dbo.t_quotation(QuotationId) ON DELETE CASCADE,
    CONSTRAINT FK_ql_tax FOREIGN KEY (TaxCode) REFERENCES dbo.m_tax_class(TaxCode),
    CONSTRAINT CK_ql_qty CHECK (Quantity > 0),
    CONSTRAINT CK_ql_amount CHECK (Amount >= 0)
);
GO

/*--- 7-3. 発注 -----------------------------------------------------*/
CREATE TABLE dbo.t_purchase_order (
    PurchaseOrderId INT            IDENTITY(1,1) NOT NULL,
    OrderNo         NVARCHAR(20)   NOT NULL,      -- PO-yyyyMM-0001
    RequestId       INT            NULL,          -- 発注根拠となる汎用申請 (承認済であること)
    QuotationId     INT            NULL,          -- 採用した見積 (仕入先からの相見積)
    SalesQuotationId INT           NULL,          -- 販売見積から展開した場合 (物販)
    ProjectId       INT            NULL,          -- 原価を集める工事 (工事業)
    ExternalNo      NVARCHAR(40)   NULL,          -- EDI で取り込んだ場合の先方伝票番号 (再取込の防止に使う)
    PartnerCode     NVARCHAR(10)   NOT NULL,
    DeptCode        NVARCHAR(10)   NOT NULL,      -- 負担部門
    Title           NVARCHAR(100)  NOT NULL,
    OrderDate       DATE           NOT NULL,
    DeliveryDate    DATE           NULL,          -- 希望納期
    DeliveryPlace   NVARCHAR(100)  NULL,
    PaymentTerms    NVARCHAR(100)  NULL,
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_po_amount DEFAULT 0,  -- 税込合計
    TaxAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_po_tax DEFAULT 0,
    NetAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_po_net DEFAULT 0,
    DeductibleTax   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_po_dtax DEFAULT 0,
    NonDeductibleTax DECIMAL(18,2) NOT NULL CONSTRAINT DF_po_ndtax DEFAULT 0,
    Status          NVARCHAR(10)   NOT NULL,      -- DRAFT / ORDERED / RECEIVED / CANCELED
    OrderedAt       DATETIME2(0)   NULL,
    OrderedByUserId INT            NULL,
    ReceivedDate    DATE           NULL,          -- 検収日 (= 費用計上日)
    ReceivedByUserId INT           NULL,
    ReceiptNote     NVARCHAR(300)  NULL,          -- 検収メモ
    JournalId       INT            NULL,          -- 検収仕訳
    PayableId       INT            NULL,          -- 検収で発生した債務
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_po_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_po_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_purchase_order PRIMARY KEY (PurchaseOrderId),
    CONSTRAINT UQ_t_purchase_order_no UNIQUE (OrderNo),
    CONSTRAINT FK_po_request FOREIGN KEY (RequestId) REFERENCES dbo.t_general_request(RequestId),
    CONSTRAINT FK_po_quotation FOREIGN KEY (QuotationId) REFERENCES dbo.t_quotation(QuotationId),
    CONSTRAINT FK_po_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_po_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_po_ordered_by FOREIGN KEY (OrderedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_po_received_by FOREIGN KEY (ReceivedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_po_journal FOREIGN KEY (JournalId) REFERENCES dbo.t_journal(JournalId),
    CONSTRAINT FK_po_payable FOREIGN KEY (PayableId) REFERENCES dbo.t_payable(PayableId),
    CONSTRAINT CK_po_status CHECK (Status IN (N'DRAFT', N'ORDERED', N'RECEIVED', N'CANCELED')),
    CONSTRAINT CK_po_amount CHECK (Amount >= 0),
    CONSTRAINT CK_po_delivery CHECK (DeliveryDate IS NULL OR DeliveryDate >= OrderDate)
);
GO
CREATE INDEX IX_po_status ON dbo.t_purchase_order (Status, OrderDate);
CREATE INDEX IX_po_request ON dbo.t_purchase_order (RequestId);
CREATE INDEX IX_po_partner ON dbo.t_purchase_order (PartnerCode, OrderDate);
/* 同じ取引先の同じ伝票番号は 1 回しか取り込まない */
CREATE UNIQUE INDEX UQ_po_external ON dbo.t_purchase_order (PartnerCode, ExternalNo) WHERE ExternalNo IS NOT NULL;
GO

/*--- 7-4. 発注明細 -------------------------------------------------*/
CREATE TABLE dbo.t_purchase_order_line (
    OrderLineId     INT            IDENTITY(1,1) NOT NULL,
    PurchaseOrderId INT            NOT NULL,
    [LineNo]        INT            NOT NULL,
    ProductCode     NVARCHAR(20)   NULL,          -- 商品マスタから引いた場合 (物販)
    ItemName        NVARCHAR(120)  NOT NULL,
    Spec            NVARCHAR(200)  NULL,
    Quantity        DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pol_qty DEFAULT 1,
    UnitName        NVARCHAR(10)   NULL,
    UnitPrice       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pol_price DEFAULT 0,  -- 税込単価
    Amount          DECIMAL(18,2)  NOT NULL,      -- 税込金額
    AccountCode     NVARCHAR(10)   NOT NULL,      -- 検収時の計上科目
    DeptCode        NVARCHAR(10)   NOT NULL,
    TaxCode         NVARCHAR(10)   NOT NULL,
    TaxAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pol_tax DEFAULT 0,
    NetAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pol_net DEFAULT 0,
    DeductibleTax   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pol_dtax DEFAULT 0,
    NonDeductibleTax DECIMAL(18,2) NOT NULL CONSTRAINT DF_pol_ndtax DEFAULT 0,
    Remarks         NVARCHAR(200)  NULL,
    CONSTRAINT PK_t_purchase_order_line PRIMARY KEY (OrderLineId),
    CONSTRAINT UQ_t_purchase_order_line UNIQUE (PurchaseOrderId, [LineNo]),
    CONSTRAINT FK_pol_order FOREIGN KEY (PurchaseOrderId) REFERENCES dbo.t_purchase_order(PurchaseOrderId) ON DELETE CASCADE,
    CONSTRAINT FK_pol_acc FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_pol_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_pol_tax FOREIGN KEY (TaxCode) REFERENCES dbo.m_tax_class(TaxCode),
    CONSTRAINT CK_pol_qty CHECK (Quantity > 0),
    CONSTRAINT CK_pol_amount CHECK (Amount >= 0)
);
GO


/*====================================================================
 * 8. 請求・入金
 *
 * 得意先への請求書を発行して売上と売掛金を計上し、入金で消し込む。
 * 購買側 (発注 → 検収 → 未払金 → 支払) と対になる、販売側の一連の流れ。
 *
 *   請求書 (未確定) → 発行 [売上・売掛金の仕訳] → 入金 [消込] → 入金済
 *
 * 金額は本システム共通の扱いに合わせ、単価・金額とも「税込」で保持する。
 *==================================================================*/

/*--- 8-1. 請求書 ---------------------------------------------------*/
CREATE TABLE dbo.t_invoice (
    InvoiceId       INT            IDENTITY(1,1) NOT NULL,
    InvoiceNo       NVARCHAR(20)   NOT NULL,      -- INV-yyyyMM-0001
    SalesQuotationId INT           NULL,          -- 販売見積から展開した場合 (物販)
    ProjectId       INT            NULL,          -- 売上を計上する工事 (工事業)
    PartnerCode     NVARCHAR(10)   NOT NULL,      -- 得意先
    DeptCode        NVARCHAR(10)   NOT NULL,      -- 計上部門
    Title           NVARCHAR(100)  NOT NULL,
    InvoiceDate     DATE           NOT NULL,      -- 請求日 (= 売上計上日)
    DueDate         DATE           NOT NULL,      -- 入金期日
    PeriodFrom      DATE           NULL,          -- 請求対象期間
    PeriodTo        DATE           NULL,
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_iv_amount DEFAULT 0,  -- 税込合計
    TaxAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_iv_tax DEFAULT 0,
    NetAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_iv_net DEFAULT 0,
    ReceivedAmount  DECIMAL(18,2)  NOT NULL CONSTRAINT DF_iv_recv DEFAULT 0,    -- 入金済額
    CostAmount      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_iv_cost DEFAULT 0,     -- 原価 税込合計 (物販)
    CostNetAmount   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_iv_costnet DEFAULT 0,  -- 原価 税抜合計
    GrossProfit     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_iv_gp DEFAULT 0,       -- 粗利 (税抜売上 - 税抜原価)
    Status          NVARCHAR(10)   NOT NULL,      -- DRAFT / ISSUED / PARTIAL / PAID / CANCELED
    IssuedAt        DATETIME2(0)   NULL,
    IssuedByUserId  INT            NULL,
    JournalId       INT            NULL,          -- 売上計上の仕訳
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_iv_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_iv_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_invoice PRIMARY KEY (InvoiceId),
    CONSTRAINT UQ_t_invoice_no UNIQUE (InvoiceNo),
    CONSTRAINT FK_iv_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_iv_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_iv_issued_by FOREIGN KEY (IssuedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_iv_journal FOREIGN KEY (JournalId) REFERENCES dbo.t_journal(JournalId),
    CONSTRAINT CK_iv_status CHECK (Status IN (N'DRAFT', N'ISSUED', N'PARTIAL', N'PAID', N'CANCELED')),
    CONSTRAINT CK_iv_amount CHECK (Amount >= 0 AND ReceivedAmount >= 0 AND ReceivedAmount <= Amount),
    CONSTRAINT CK_iv_due CHECK (DueDate >= InvoiceDate),
    CONSTRAINT CK_iv_period CHECK (PeriodFrom IS NULL OR PeriodTo IS NULL OR PeriodTo >= PeriodFrom)
);
GO
CREATE INDEX IX_iv_status ON dbo.t_invoice (Status, DueDate);
CREATE INDEX IX_iv_partner ON dbo.t_invoice (PartnerCode, InvoiceDate);
GO

/*--- 8-2. 請求明細 -------------------------------------------------*/
CREATE TABLE dbo.t_invoice_line (
    InvoiceLineId   INT            IDENTITY(1,1) NOT NULL,
    InvoiceId       INT            NOT NULL,
    [LineNo]        INT            NOT NULL,
    ProductCode     NVARCHAR(20)   NULL,          -- 商品マスタから引いた場合 (物販)
    ItemName        NVARCHAR(120)  NOT NULL,
    Spec            NVARCHAR(200)  NULL,
    Quantity        DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ivl_qty DEFAULT 1,
    UnitName        NVARCHAR(10)   NULL,
    UnitPrice       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ivl_price DEFAULT 0,  -- 税込単価
    Amount          DECIMAL(18,2)  NOT NULL,      -- 税込金額 (数量 × 単価)
    AccountCode     NVARCHAR(10)   NOT NULL,      -- 売上科目
    DeptCode        NVARCHAR(10)   NOT NULL,
    TaxCode         NVARCHAR(10)   NOT NULL,
    TaxAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ivl_tax DEFAULT 0,
    NetAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ivl_net DEFAULT 0,
    CostUnitPrice   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ivl_cprice DEFAULT 0,  -- 仕入単価 (税込・物販)
    CostAmount      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ivl_camount DEFAULT 0,
    CostNetAmount   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ivl_cnet DEFAULT 0,
    Remarks         NVARCHAR(200)  NULL,
    CONSTRAINT PK_t_invoice_line PRIMARY KEY (InvoiceLineId),
    CONSTRAINT UQ_t_invoice_line UNIQUE (InvoiceId, [LineNo]),
    CONSTRAINT FK_ivl_invoice FOREIGN KEY (InvoiceId) REFERENCES dbo.t_invoice(InvoiceId) ON DELETE CASCADE,
    CONSTRAINT FK_ivl_acc FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_ivl_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_ivl_tax FOREIGN KEY (TaxCode) REFERENCES dbo.m_tax_class(TaxCode),
    CONSTRAINT CK_ivl_qty CHECK (Quantity > 0),
    CONSTRAINT CK_ivl_amount CHECK (Amount >= 0)
);
GO

/*--- 8-3. 入金 -----------------------------------------------------*/
CREATE TABLE dbo.t_receipt (
    ReceiptId       INT            IDENTITY(1,1) NOT NULL,
    ReceiptNo       NVARCHAR(20)   NOT NULL,      -- RCP-yyyyMM-0001
    PartnerCode     NVARCHAR(10)   NOT NULL,      -- 入金元の得意先
    ReceiptDate     DATE           NOT NULL,
    DepositAccountCode NVARCHAR(10) NOT NULL,     -- 入金先の口座科目 (普通預金 等)
    Amount          DECIMAL(18,2)  NOT NULL,      -- 実際に入金された額
    FeeAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_rc_fee DEFAULT 0,  -- 先方が差し引いた振込手数料 (当社負担)
    Status          NVARCHAR(10)   NOT NULL,      -- DRAFT / CONFIRMED / CANCELED
    JournalId       INT            NULL,
    ConfirmedAt     DATETIME2(0)   NULL,
    ConfirmedByUserId INT          NULL,
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_rc_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_rc_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_receipt PRIMARY KEY (ReceiptId),
    CONSTRAINT UQ_t_receipt_no UNIQUE (ReceiptNo),
    CONSTRAINT FK_rc_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_rc_acc FOREIGN KEY (DepositAccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_rc_journal FOREIGN KEY (JournalId) REFERENCES dbo.t_journal(JournalId),
    CONSTRAINT FK_rc_user FOREIGN KEY (ConfirmedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_rc_status CHECK (Status IN (N'DRAFT', N'CONFIRMED', N'CANCELED')),
    CONSTRAINT CK_rc_amount CHECK (Amount > 0 AND FeeAmount >= 0)
);
GO
CREATE INDEX IX_rc_status ON dbo.t_receipt (Status, ReceiptDate);
GO

/*--- 8-4. 入金の消込明細 -------------------------------------------*/
CREATE TABLE dbo.t_receipt_detail (
    ReceiptDetailId INT            IDENTITY(1,1) NOT NULL,
    ReceiptId       INT            NOT NULL,
    InvoiceId       INT            NOT NULL,
    AppliedAmount   DECIMAL(18,2)  NOT NULL,      -- この請求書に充当した額
    CONSTRAINT PK_t_receipt_detail PRIMARY KEY (ReceiptDetailId),
    CONSTRAINT UQ_t_receipt_detail UNIQUE (ReceiptId, InvoiceId),
    CONSTRAINT FK_rcd_receipt FOREIGN KEY (ReceiptId) REFERENCES dbo.t_receipt(ReceiptId) ON DELETE CASCADE,
    CONSTRAINT FK_rcd_invoice FOREIGN KEY (InvoiceId) REFERENCES dbo.t_invoice(InvoiceId),
    CONSTRAINT CK_rcd_amount CHECK (AppliedAmount > 0)
);
GO


/*====================================================================
 * 9. EDI 連携の実行ログ
 *
 * 1 回の実行 (ジョブ) → 取得したファイル → 明細のエラー、の3階層で残す。
 * 失敗した場合は通知の記録も残し、送信できたかどうかを追えるようにする。
 *==================================================================*/

/*--- 9-1. ジョブ ---------------------------------------------------*/
CREATE TABLE dbo.t_edi_job_log (
    JobLogId        INT            IDENTITY(1,1) NOT NULL,
    InterfaceCode   NVARCHAR(20)   NOT NULL,
    TriggeredBy     NVARCHAR(10)   NOT NULL,      -- SCHEDULE / MANUAL
    StartedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_ejl_start DEFAULT SYSDATETIME(),
    FinishedAt      DATETIME2(0)   NULL,
    Status          NVARCHAR(10)   NOT NULL,      -- RUNNING / SUCCESS / PARTIAL / FAILED
    FileCount       INT            NOT NULL CONSTRAINT DF_ejl_fc DEFAULT 0,
    RecordCount     INT            NOT NULL CONSTRAINT DF_ejl_rc DEFAULT 0,
    SuccessCount    INT            NOT NULL CONSTRAINT DF_ejl_sc DEFAULT 0,
    ErrorCount      INT            NOT NULL CONSTRAINT DF_ejl_ec DEFAULT 0,
    Message         NVARCHAR(1000) NULL,
    RunByUserId     INT            NULL,
    CONSTRAINT PK_t_edi_job_log PRIMARY KEY (JobLogId),
    CONSTRAINT FK_ejl_interface FOREIGN KEY (InterfaceCode) REFERENCES dbo.m_edi_interface(InterfaceCode),
    CONSTRAINT FK_ejl_user FOREIGN KEY (RunByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_ejl_trigger CHECK (TriggeredBy IN (N'SCHEDULE', N'MANUAL')),
    CONSTRAINT CK_ejl_status CHECK (Status IN (N'RUNNING', N'SUCCESS', N'PARTIAL', N'FAILED'))
);
GO
CREATE INDEX IX_ejl_interface ON dbo.t_edi_job_log (InterfaceCode, StartedAt DESC);
GO

/*--- 9-2. ファイル -------------------------------------------------*/
CREATE TABLE dbo.t_edi_file_log (
    FileLogId       INT            IDENTITY(1,1) NOT NULL,
    JobLogId        INT            NOT NULL,
    FileName        NVARCHAR(260)  NOT NULL,
    FilePath        NVARCHAR(500)  NOT NULL,
    FileSize        BIGINT         NOT NULL CONSTRAINT DF_efl_size DEFAULT 0,
    Sha256          NVARCHAR(64)   NULL,
    Status          NVARCHAR(10)   NOT NULL,      -- SUCCESS / PARTIAL / FAILED
    RecordCount     INT            NOT NULL CONSTRAINT DF_efl_rc DEFAULT 0,
    SuccessCount    INT            NOT NULL CONSTRAINT DF_efl_sc DEFAULT 0,
    ErrorCount      INT            NOT NULL CONSTRAINT DF_efl_ec DEFAULT 0,
    ArchivedPath    NVARCHAR(500)  NULL,
    Message         NVARCHAR(1000) NULL,
    ProcessedAt     DATETIME2(0)   NOT NULL CONSTRAINT DF_efl_at DEFAULT SYSDATETIME(),
    CONSTRAINT PK_t_edi_file_log PRIMARY KEY (FileLogId),
    CONSTRAINT FK_efl_job FOREIGN KEY (JobLogId) REFERENCES dbo.t_edi_job_log(JobLogId) ON DELETE CASCADE,
    CONSTRAINT CK_efl_status CHECK (Status IN (N'SUCCESS', N'PARTIAL', N'FAILED'))
);
GO

/*--- 9-3. 明細のエラー ---------------------------------------------*/
CREATE TABLE dbo.t_edi_error (
    EdiErrorId      INT            IDENTITY(1,1) NOT NULL,
    FileLogId       INT            NOT NULL,
    [LineNo]        INT            NOT NULL,      -- ファイル内の行番号 (1 起点)
    FieldName       NVARCHAR(60)   NULL,
    RawValue        NVARCHAR(200)  NULL,
    Message         NVARCHAR(500)  NOT NULL,
    CONSTRAINT PK_t_edi_error PRIMARY KEY (EdiErrorId),
    CONSTRAINT FK_ee_file FOREIGN KEY (FileLogId) REFERENCES dbo.t_edi_file_log(FileLogId) ON DELETE CASCADE
);
GO

/*--- 9-4. 失敗通知 -------------------------------------------------*/
CREATE TABLE dbo.t_edi_notification (
    NotificationId  INT            IDENTITY(1,1) NOT NULL,
    JobLogId        INT            NOT NULL,
    ToAddress       NVARCHAR(400)  NOT NULL,
    Subject         NVARCHAR(200)  NOT NULL,
    Body            NVARCHAR(MAX)  NOT NULL,
    Status          NVARCHAR(10)   NOT NULL,      -- SENT / FAILED / SKIPPED
    SentAt          DATETIME2(0)   NULL,
    ErrorMessage    NVARCHAR(1000) NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_en_cre DEFAULT SYSDATETIME(),
    CONSTRAINT PK_t_edi_notification PRIMARY KEY (NotificationId),
    CONSTRAINT FK_en_job FOREIGN KEY (JobLogId) REFERENCES dbo.t_edi_job_log(JobLogId) ON DELETE CASCADE,
    CONSTRAINT CK_en_status CHECK (Status IN (N'SENT', N'FAILED', N'SKIPPED'))
);
GO


/*====================================================================
 * 10. 税務申告
 *
 * 消費税と法人税の申告書を、会計データから組み立てて保存する。
 * 計算は都度やり直せるが、提出した内容を残せるよう確定保存もできる。
 *==================================================================*/

/*--- 10-1. 法人税 別表四の加算・減算額 ------------------------------*/
CREATE TABLE dbo.t_tax_adjustment (
    TaxAdjustmentId INT            IDENTITY(1,1) NOT NULL,
    FiscalYear      INT            NOT NULL,
    AdjustItemCode  NVARCHAR(20)   NOT NULL,
    Amount          DECIMAL(18,0)  NOT NULL CONSTRAINT DF_ta_amount DEFAULT 0,
    Remarks         NVARCHAR(300)  NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_ta_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    CONSTRAINT PK_t_tax_adjustment PRIMARY KEY (TaxAdjustmentId),
    CONSTRAINT UQ_t_tax_adjustment UNIQUE (FiscalYear, AdjustItemCode),
    CONSTRAINT FK_ta_year FOREIGN KEY (FiscalYear) REFERENCES dbo.m_fiscal_year(FiscalYear),
    CONSTRAINT FK_ta_item FOREIGN KEY (AdjustItemCode) REFERENCES dbo.m_tax_adjust_item(AdjustItemCode),
    CONSTRAINT FK_ta_user FOREIGN KEY (UpdatedByUserId) REFERENCES dbo.m_user(UserId)
);
GO

/*--- 10-2. 申告書 (確定保存) ---------------------------------------*/
CREATE TABLE dbo.t_tax_return (
    TaxReturnId     INT            IDENTITY(1,1) NOT NULL,
    FiscalYear      INT            NOT NULL,
    ReturnType      NVARCHAR(20)   NOT NULL,      -- CONSUMPTION=消費税 / CORPORATE=法人税
    /* 消費税の課税方式 : GENERAL=原則課税 / SIMPLE=簡易課税 */
    TaxMethod       NVARCHAR(10)   NULL,
    PeriodFrom      DATE           NOT NULL,
    PeriodTo        DATE           NOT NULL,
    /* 申告書の要約値 (明細は t_tax_return_line) */
    TaxableBase     DECIMAL(18,0)  NOT NULL CONSTRAINT DF_tr_base DEFAULT 0,   -- 課税標準額 / 所得金額
    NationalTax     DECIMAL(18,0)  NOT NULL CONSTRAINT DF_tr_nat DEFAULT 0,    -- 国税
    LocalTax        DECIMAL(18,0)  NOT NULL CONSTRAINT DF_tr_local DEFAULT 0,  -- 地方税
    TotalTax        DECIMAL(18,0)  NOT NULL CONSTRAINT DF_tr_total DEFAULT 0,  -- 納付税額
    Status          NVARCHAR(10)   NOT NULL,      -- DRAFT=試算 / FIXED=確定
    FixedAt         DATETIME2(0)   NULL,
    FixedByUserId   INT            NULL,
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_tr_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    CONSTRAINT PK_t_tax_return PRIMARY KEY (TaxReturnId),
    CONSTRAINT UQ_t_tax_return UNIQUE (FiscalYear, ReturnType),
    CONSTRAINT FK_tr_year FOREIGN KEY (FiscalYear) REFERENCES dbo.m_fiscal_year(FiscalYear),
    CONSTRAINT FK_tr_user FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_tr_fixed FOREIGN KEY (FixedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_tr_type CHECK (ReturnType IN (N'CONSUMPTION', N'CORPORATE')),
    CONSTRAINT CK_tr_method CHECK (TaxMethod IS NULL OR TaxMethod IN (N'GENERAL', N'SIMPLE')),
    CONSTRAINT CK_tr_status CHECK (Status IN (N'DRAFT', N'FIXED'))
);
GO

/*--- 10-3. 申告書の明細 --------------------------------------------*/
CREATE TABLE dbo.t_tax_return_line (
    TaxReturnLineId INT            IDENTITY(1,1) NOT NULL,
    TaxReturnId     INT            NOT NULL,
    [LineNo]        INT            NOT NULL,
    /* 申告書上の欄番号 (別表四の「1」「9」など。任意) */
    BoxNo           NVARCHAR(10)   NULL,
    ItemName        NVARCHAR(80)   NOT NULL,
    Amount          DECIMAL(18,0)  NOT NULL CONSTRAINT DF_trl_amount DEFAULT 0,
    /* 別表四の処分欄 (留保 / 社外流出) や、消費税の税区分など */
    SubAmount       DECIMAL(18,0)  NULL,
    Category        NVARCHAR(20)   NULL,
    IsTotal         BIT            NOT NULL CONSTRAINT DF_trl_total DEFAULT 0,
    Remarks         NVARCHAR(300)  NULL,
    CONSTRAINT PK_t_tax_return_line PRIMARY KEY (TaxReturnLineId),
    CONSTRAINT UQ_t_tax_return_line UNIQUE (TaxReturnId, [LineNo]),
    CONSTRAINT FK_trl_return FOREIGN KEY (TaxReturnId) REFERENCES dbo.t_tax_return(TaxReturnId) ON DELETE CASCADE
);
GO

/*--- 外部キーの後付け (循環参照回避) -------------------------------*/
ALTER TABLE dbo.t_expense_request
    ADD CONSTRAINT FK_er_journal FOREIGN KEY (JournalId) REFERENCES dbo.t_journal(JournalId);
GO
ALTER TABLE dbo.t_expense_request
    ADD CONSTRAINT FK_er_payable FOREIGN KEY (PayableId) REFERENCES dbo.t_payable(PayableId);
GO

/*====================================================================
 * 11. 物販 (商品・販売見積・粗利)
 *
 * 商品を仕入れて売る業種向け。仕入原価と売価を突き合わせて粗利を出す。
 *
 *   商品マスタ ─┬─ 仕入先 (複数)             : 同じ商品を複数の仕入先から引ける
 *               └─ 構成品 (セット品・加工品) : 子商品の原価を積み上げる
 *
 *   販売見積 (得意先) ─┬─→ 発注 (仕入先ごとに分割) ─→ 検収 [原価の実績]
 *                      └─→ 請求 (売上) ─────────────→ 入金 [売上の実績]
 *
 * 金額は本システム共通の扱いに合わせ、単価・金額とも「税込」で保持する。
 * 粗利は税抜どうしで比較する (税抜売上 − 税抜原価)。
 *==================================================================*/

/*--- 11-1. 商品マスタ ----------------------------------------------
   ProductType : SINGLE    = 単品 (仕入れてそのまま売る)
                 SET       = セット品 (複数の商品を組み合わせて 1 つとして売る)
                 PROCESSED = 加工品 (仕入れた商品に自社で手を加えて売る)
   SET / PROCESSED の原価は m_product_component の積み上げ + 加工費。      */
CREATE TABLE dbo.m_product (
    ProductCode     NVARCHAR(20)   NOT NULL,
    ProductName     NVARCHAR(120)  NOT NULL,
    ProductKana     NVARCHAR(120)  NULL,
    ProductType     NVARCHAR(10)   NOT NULL CONSTRAINT DF_pr_type DEFAULT N'SINGLE',
    CategoryName    NVARCHAR(60)   NULL,          -- 商品分類 (自由記述)
    Spec            NVARCHAR(200)  NULL,          -- 規格・型番
    UnitName        NVARCHAR(10)   NULL,          -- 個 / 台 / 式 など
    StandardPrice   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pr_price DEFAULT 0,  -- 標準売価 (税込)
    StandardCost    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pr_cost DEFAULT 0,   -- 標準原価 (税込)
    ProcessingCost  DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pr_proc DEFAULT 0,   -- 加工費 (税込・SET/PROCESSED のみ)
    TaxCode         NVARCHAR(10)   NOT NULL,      -- 売上の税区分
    PurchaseTaxCode NVARCHAR(10)   NOT NULL,      -- 仕入の税区分
    SalesAccountCode    NVARCHAR(10) NOT NULL,    -- 売上科目
    PurchaseAccountCode NVARCHAR(10) NOT NULL,    -- 仕入科目
    Remarks         NVARCHAR(300)  NULL,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_pr_order DEFAULT 100,
    IsActive        BIT            NOT NULL CONSTRAINT DF_pr_active DEFAULT 1,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pr_cre DEFAULT SYSDATETIME(),
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pr_upd DEFAULT SYSDATETIME(),
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_m_product PRIMARY KEY (ProductCode),
    CONSTRAINT FK_pr_tax FOREIGN KEY (TaxCode) REFERENCES dbo.m_tax_class(TaxCode),
    CONSTRAINT FK_pr_ptax FOREIGN KEY (PurchaseTaxCode) REFERENCES dbo.m_tax_class(TaxCode),
    CONSTRAINT FK_pr_sales_acc FOREIGN KEY (SalesAccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_pr_purchase_acc FOREIGN KEY (PurchaseAccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT CK_pr_type CHECK (ProductType IN (N'SINGLE', N'SET', N'PROCESSED')),
    CONSTRAINT CK_pr_amount CHECK (StandardPrice >= 0 AND StandardCost >= 0 AND ProcessingCost >= 0)
);
GO
CREATE INDEX IX_pr_name ON dbo.m_product (ProductName);
GO

/*--- 11-2. 商品の仕入先 (複数) --------------------------------------
   同じ商品を複数の仕入先から引けるようにする。
   Priority が小さいものから優先。IsPrimary は既定の仕入先 (商品ごとに 1 件)。 */
CREATE TABLE dbo.m_product_supplier (
    ProductSupplierId INT          IDENTITY(1,1) NOT NULL,
    ProductCode     NVARCHAR(20)   NOT NULL,
    PartnerCode     NVARCHAR(10)   NOT NULL,      -- 仕入先
    SupplierItemNo  NVARCHAR(40)   NULL,          -- 先方の品番
    PurchasePrice   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ps_price DEFAULT 0,  -- 仕入単価 (税込)
    MinOrderQty     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ps_minqty DEFAULT 1, -- 最低発注数量
    LeadTimeDays    INT            NOT NULL CONSTRAINT DF_ps_lead DEFAULT 0,   -- 標準納期 (日)
    Priority        INT            NOT NULL CONSTRAINT DF_ps_prio DEFAULT 100,
    IsPrimary       BIT            NOT NULL CONSTRAINT DF_ps_primary DEFAULT 0,
    Remarks         NVARCHAR(200)  NULL,
    IsActive        BIT            NOT NULL CONSTRAINT DF_ps_active DEFAULT 1,
    CONSTRAINT PK_m_product_supplier PRIMARY KEY (ProductSupplierId),
    CONSTRAINT UQ_m_product_supplier UNIQUE (ProductCode, PartnerCode),
    CONSTRAINT FK_ps_product FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode) ON DELETE CASCADE,
    CONSTRAINT FK_ps_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT CK_ps_price CHECK (PurchasePrice >= 0 AND MinOrderQty > 0 AND LeadTimeDays >= 0)
);
GO
/* 既定の仕入先は商品ごとに 1 件だけ */
CREATE UNIQUE INDEX UQ_ps_primary ON dbo.m_product_supplier (ProductCode) WHERE IsPrimary = 1;
GO

/*--- 11-3. セット品・加工品の構成 ----------------------------------*/
CREATE TABLE dbo.m_product_component (
    ComponentId     INT            IDENTITY(1,1) NOT NULL,
    ParentProductCode NVARCHAR(20) NOT NULL,
    [LineNo]        INT            NOT NULL,
    ChildProductCode  NVARCHAR(20) NOT NULL,
    Quantity        DECIMAL(18,3)  NOT NULL CONSTRAINT DF_pc_qty DEFAULT 1,
    Remarks         NVARCHAR(200)  NULL,
    CONSTRAINT PK_m_product_component PRIMARY KEY (ComponentId),
    CONSTRAINT UQ_m_product_component UNIQUE (ParentProductCode, [LineNo]),
    CONSTRAINT FK_pc_parent FOREIGN KEY (ParentProductCode) REFERENCES dbo.m_product(ProductCode) ON DELETE CASCADE,
    CONSTRAINT FK_pc_child FOREIGN KEY (ChildProductCode) REFERENCES dbo.m_product(ProductCode),
    CONSTRAINT CK_pc_qty CHECK (Quantity > 0),
    CONSTRAINT CK_pc_self CHECK (ParentProductCode <> ChildProductCode)
);
GO

/*--- 11-4. 販売見積 (得意先向け) ------------------------------------
   Status : DRAFT     = 作成中
            SUBMITTED = 提出済 (得意先へ出した)
            ACCEPTED  = 受注 (発注・請求へ展開できる)
            LOST      = 失注 (理由必須)
            EXPIRED   = 有効期限切れ
            CANCELED  = 取消                                            */
CREATE TABLE dbo.t_sales_quotation (
    SalesQuotationId INT           IDENTITY(1,1) NOT NULL,
    QuoteNo         NVARCHAR(20)   NOT NULL,      -- SQ-yyyyMM-0001
    PartnerCode     NVARCHAR(10)   NOT NULL,      -- 得意先
    DeptCode        NVARCHAR(10)   NOT NULL,
    Title           NVARCHAR(100)  NOT NULL,
    QuoteDate       DATE           NOT NULL,
    ExpiryDate      DATE           NULL,          -- 見積有効期限
    DeliveryDate    DATE           NULL,          -- 納品予定日
    DeliveryPlace   NVARCHAR(100)  NULL,
    PaymentTerms    NVARCHAR(100)  NULL,
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sq_amount DEFAULT 0,   -- 売価 税込合計
    TaxAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sq_tax DEFAULT 0,
    NetAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sq_net DEFAULT 0,      -- 売価 税抜合計
    CostAmount      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sq_cost DEFAULT 0,     -- 原価 税込合計
    CostNetAmount   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sq_costnet DEFAULT 0,  -- 原価 税抜合計
    GrossProfit     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sq_gp DEFAULT 0,       -- 粗利 (税抜売上 - 税抜原価)
    Status          NVARCHAR(10)   NOT NULL,
    DecidedAt       DATETIME2(0)   NULL,          -- 受注 / 失注が決まった日時
    DecidedByUserId INT            NULL,
    ResultReason    NVARCHAR(300)  NULL,          -- 失注理由・受注時のメモ
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_sq_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_sq_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_sales_quotation PRIMARY KEY (SalesQuotationId),
    CONSTRAINT UQ_t_sales_quotation_no UNIQUE (QuoteNo),
    CONSTRAINT FK_sq_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_sq_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_sq_decided_by FOREIGN KEY (DecidedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_sq_created_by FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_sq_status CHECK (Status IN (N'DRAFT', N'SUBMITTED', N'ACCEPTED', N'LOST', N'EXPIRED', N'CANCELED')),
    CONSTRAINT CK_sq_amount CHECK (Amount >= 0 AND CostAmount >= 0),
    CONSTRAINT CK_sq_expiry CHECK (ExpiryDate IS NULL OR ExpiryDate >= QuoteDate)
);
GO
CREATE INDEX IX_sq_status ON dbo.t_sales_quotation (Status, QuoteDate);
CREATE INDEX IX_sq_partner ON dbo.t_sales_quotation (PartnerCode, QuoteDate);
GO

/*--- 11-5. 販売見積明細 --------------------------------------------
   1 明細に「売価」と「原価」を並べて持たせ、明細ごとに粗利を出せるようにする。
   SupplierPartnerCode は、その明細をどの仕入先から引くか (明細ごとに変えられる)。 */
CREATE TABLE dbo.t_sales_quotation_line (
    SalesQuotationLineId INT       IDENTITY(1,1) NOT NULL,
    SalesQuotationId INT           NOT NULL,
    [LineNo]        INT            NOT NULL,
    ProductCode     NVARCHAR(20)   NULL,          -- 商品マスタから選んだ場合
    ItemName        NVARCHAR(120)  NOT NULL,
    Spec            NVARCHAR(200)  NULL,
    Quantity        DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sql_qty DEFAULT 1,
    UnitName        NVARCHAR(10)   NULL,
    UnitPrice       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sql_price DEFAULT 0,  -- 売価 (税込)
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sql_amount DEFAULT 0,
    TaxCode         NVARCHAR(10)   NOT NULL,
    TaxAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sql_tax DEFAULT 0,
    NetAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sql_net DEFAULT 0,
    SupplierPartnerCode NVARCHAR(10) NULL,        -- 仕入先
    CostUnitPrice   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sql_cprice DEFAULT 0, -- 仕入単価 (税込)
    CostAmount      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sql_camount DEFAULT 0,
    CostTaxAmount   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sql_ctax DEFAULT 0,
    CostNetAmount   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sql_cnet DEFAULT 0,
    AccountCode     NVARCHAR(10)   NOT NULL,      -- 売上科目
    DeptCode        NVARCHAR(10)   NOT NULL,
    Remarks         NVARCHAR(200)  NULL,
    CONSTRAINT PK_t_sales_quotation_line PRIMARY KEY (SalesQuotationLineId),
    CONSTRAINT UQ_t_sales_quotation_line UNIQUE (SalesQuotationId, [LineNo]),
    CONSTRAINT FK_sql_quote FOREIGN KEY (SalesQuotationId) REFERENCES dbo.t_sales_quotation(SalesQuotationId) ON DELETE CASCADE,
    CONSTRAINT FK_sql_product FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode),
    CONSTRAINT FK_sql_supplier FOREIGN KEY (SupplierPartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_sql_acc FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_sql_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_sql_tax FOREIGN KEY (TaxCode) REFERENCES dbo.m_tax_class(TaxCode),
    CONSTRAINT CK_sql_qty CHECK (Quantity > 0),
    CONSTRAINT CK_sql_amount CHECK (Amount >= 0 AND CostAmount >= 0)
);
GO
CREATE INDEX IX_sql_product ON dbo.t_sales_quotation_line (ProductCode);
GO

/*--- 11-6. 販売見積からの展開を記録する外部キー ---------------------*/
ALTER TABLE dbo.t_purchase_order
    ADD CONSTRAINT FK_po_sales_quote FOREIGN KEY (SalesQuotationId) REFERENCES dbo.t_sales_quotation(SalesQuotationId);
GO
ALTER TABLE dbo.t_invoice
    ADD CONSTRAINT FK_iv_sales_quote FOREIGN KEY (SalesQuotationId) REFERENCES dbo.t_sales_quotation(SalesQuotationId);
GO
ALTER TABLE dbo.t_purchase_order_line
    ADD CONSTRAINT FK_pol_product FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode);
GO
ALTER TABLE dbo.t_invoice_line
    ADD CONSTRAINT FK_ivl_product FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode);
GO

/*====================================================================
 * 13. 工事 (工事マスタ・実行予算・出来高・工数・進行基準・JV・配賦)
 *
 * 工事ごとに原価を集め、完成したら振り替える業種向け。
 *
 *   工事マスタ ─┬─ 実行予算 (版管理)      : 原価区分ごとの予算
 *               ├─ 出来高査定 (月次)      : 進捗率と査定金額
 *               ├─ 工数 (日次)            : 誰が何時間かかったか → 労務費
 *               ├─ JV 構成員              : 共同企業体の出資比率
 *               └─ 配賦                   : 共通費を工事へ配る
 *
 *   原価の流れ : 発注の検収 / 経費 / 工数 / 配賦 → 未成工事支出金
 *                完成 → 完成工事原価へ振替 (完成工事振替)
 *                工事進行基準なら、進捗率に応じて期ごとに収益と原価を計上する
 *
 * 金額は本システム共通の扱いに合わせ、税込で保持する (原価の集計は税抜)。
 *==================================================================*/

/*--- 13-1. 工事マスタ ----------------------------------------------
   Status : PLANNED  = 受注前 (見込み)
            ORDERED  = 受注済 (着工前)
            ACTIVE   = 施工中
            DONE     = 完成 (完成工事振替まで済み)
            CLOSED   = 精算完了
            CANCELED = 中止
   RecognitionMethod : COMPLETED  = 工事完成基準
                       PERCENTAGE = 工事進行基準                       */
CREATE TABLE dbo.m_project (
    ProjectId       INT            IDENTITY(1,1) NOT NULL,
    ProjectCode     NVARCHAR(20)   NOT NULL,      -- 工事番号 (利用者が付ける)
    ProjectName     NVARCHAR(120)  NOT NULL,
    ProjectKana     NVARCHAR(120)  NULL,
    PartnerCode     NVARCHAR(10)   NOT NULL,      -- 発注者 (得意先)
    DeptCode        NVARCHAR(10)   NOT NULL,      -- 施工部門
    ManagerUserId   INT            NULL,          -- 工事責任者
    SiteAddress     NVARCHAR(200)  NULL,          -- 現場
    ContractAmount  DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pj_contract DEFAULT 0,  -- 請負金額 (税込)
    ContractDate    DATE           NULL,
    StartDate       DATE           NULL,          -- 着工
    EndDate         DATE           NULL,          -- 完成予定
    ActualEndDate   DATE           NULL,          -- 完成日
    RecognitionMethod NVARCHAR(12) NOT NULL CONSTRAINT DF_pj_method DEFAULT N'COMPLETED',
    IsJv            BIT            NOT NULL CONSTRAINT DF_pj_jv DEFAULT 0,
    JvShareRate     DECIMAL(7,4)   NOT NULL CONSTRAINT DF_pj_jvrate DEFAULT 100,  -- 自社の出資比率(%)
    IsSponsor       BIT            NOT NULL CONSTRAINT DF_pj_sponsor DEFAULT 1,   -- スポンサー(幹事会社)か
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_pj_status DEFAULT N'PLANNED',
    TransferJournalId INT          NULL,          -- 完成工事振替の仕訳
    Remarks         NVARCHAR(500)  NULL,
    IsActive        BIT            NOT NULL CONSTRAINT DF_pj_active DEFAULT 1,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pj_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pj_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_m_project PRIMARY KEY (ProjectId),
    CONSTRAINT UQ_m_project_code UNIQUE (ProjectCode),
    CONSTRAINT FK_pj_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_pj_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_pj_manager FOREIGN KEY (ManagerUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_pj_journal FOREIGN KEY (TransferJournalId) REFERENCES dbo.t_journal(JournalId),
    CONSTRAINT CK_pj_status CHECK (Status IN (N'PLANNED', N'ORDERED', N'ACTIVE', N'DONE', N'CLOSED', N'CANCELED')),
    CONSTRAINT CK_pj_method CHECK (RecognitionMethod IN (N'COMPLETED', N'PERCENTAGE')),
    CONSTRAINT CK_pj_amount CHECK (ContractAmount >= 0),
    CONSTRAINT CK_pj_jvrate CHECK (JvShareRate > 0 AND JvShareRate <= 100),
    CONSTRAINT CK_pj_date CHECK (EndDate IS NULL OR StartDate IS NULL OR EndDate >= StartDate)
);
GO
CREATE INDEX IX_pj_status ON dbo.m_project (Status, StartDate);
CREATE INDEX IX_pj_partner ON dbo.m_project (PartnerCode);
GO

/*--- 13-2. JV 構成員 ------------------------------------------------
   共同企業体で施工する工事の、各社の出資比率。自社を含めて 100% になるようにする。 */
CREATE TABLE dbo.m_project_jv (
    ProjectJvId     INT            IDENTITY(1,1) NOT NULL,
    ProjectId       INT            NOT NULL,
    PartnerCode     NVARCHAR(10)   NULL,          -- 他社 (自社の行は NULL)
    MemberName      NVARCHAR(120)  NOT NULL,      -- 構成員名 (自社は自社名)
    ShareRate       DECIMAL(7,4)   NOT NULL,      -- 出資比率 (%)
    IsSelf          BIT            NOT NULL CONSTRAINT DF_jv_self DEFAULT 0,
    IsSponsor       BIT            NOT NULL CONSTRAINT DF_jv_sponsor DEFAULT 0,
    Remarks         NVARCHAR(200)  NULL,
    CONSTRAINT PK_m_project_jv PRIMARY KEY (ProjectJvId),
    CONSTRAINT FK_jv_project FOREIGN KEY (ProjectId) REFERENCES dbo.m_project(ProjectId) ON DELETE CASCADE,
    CONSTRAINT FK_jv_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT CK_jv_rate CHECK (ShareRate > 0 AND ShareRate <= 100)
);
GO
CREATE INDEX IX_jv_project ON dbo.m_project_jv (ProjectId);
GO

/*--- 13-3. 実行予算 (版管理) ----------------------------------------
   着工前に組み、変更のたびに版を上げる。有効な版は 1 つだけ。          */
CREATE TABLE dbo.t_project_budget (
    BudgetId        INT            IDENTITY(1,1) NOT NULL,
    ProjectId       INT            NOT NULL,
    Version         INT            NOT NULL,      -- 1 から。改訂で +1
    Title           NVARCHAR(100)  NOT NULL,      -- 当初予算 / 第1回変更 など
    BudgetDate      DATE           NOT NULL,
    TotalAmount     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pb_total DEFAULT 0,   -- 税込
    NetAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pb_net DEFAULT 0,     -- 税抜
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_pb_status DEFAULT N'DRAFT',  -- DRAFT/FIXED
    IsCurrent       BIT            NOT NULL CONSTRAINT DF_pb_current DEFAULT 0,
    FixedAt         DATETIME2(0)   NULL,
    FixedByUserId   INT            NULL,
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pb_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pb_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_project_budget PRIMARY KEY (BudgetId),
    CONSTRAINT UQ_t_project_budget UNIQUE (ProjectId, Version),
    CONSTRAINT FK_pb_project FOREIGN KEY (ProjectId) REFERENCES dbo.m_project(ProjectId) ON DELETE CASCADE,
    CONSTRAINT FK_pb_fixed_by FOREIGN KEY (FixedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_pb_status CHECK (Status IN (N'DRAFT', N'FIXED')),
    CONSTRAINT CK_pb_version CHECK (Version > 0)
);
GO
/* 有効な版は工事ごとに 1 つだけ */
CREATE UNIQUE INDEX UQ_pb_current ON dbo.t_project_budget (ProjectId) WHERE IsCurrent = 1;
GO

/*--- 13-4. 実行予算の明細 ------------------------------------------
   CostCategory : MATERIAL = 材料費 / LABOR = 労務費 / SUBCON = 外注費 / EXPENSE = 経費 */
CREATE TABLE dbo.t_project_budget_line (
    BudgetLineId    INT            IDENTITY(1,1) NOT NULL,
    BudgetId        INT            NOT NULL,
    [LineNo]        INT            NOT NULL,
    CostCategory    NVARCHAR(10)   NOT NULL,
    ItemName        NVARCHAR(120)  NOT NULL,
    Spec            NVARCHAR(200)  NULL,
    Quantity        DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pbl_qty DEFAULT 1,
    UnitName        NVARCHAR(10)   NULL,
    UnitPrice       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pbl_price DEFAULT 0,
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pbl_amount DEFAULT 0,
    Remarks         NVARCHAR(200)  NULL,
    CONSTRAINT PK_t_project_budget_line PRIMARY KEY (BudgetLineId),
    CONSTRAINT UQ_t_project_budget_line UNIQUE (BudgetId, [LineNo]),
    CONSTRAINT FK_pbl_budget FOREIGN KEY (BudgetId) REFERENCES dbo.t_project_budget(BudgetId) ON DELETE CASCADE,
    CONSTRAINT CK_pbl_category CHECK (CostCategory IN (N'MATERIAL', N'LABOR', N'SUBCON', N'EXPENSE')),
    CONSTRAINT CK_pbl_qty CHECK (Quantity > 0)
);
GO

/*--- 13-5. 出来高査定 ----------------------------------------------
   月次で進捗を査定し、工事進行基準の収益計上や請求の根拠にする。       */
CREATE TABLE dbo.t_project_progress (
    ProgressId      INT            IDENTITY(1,1) NOT NULL,
    ProjectId       INT            NOT NULL,
    PeriodYm        CHAR(6)        NOT NULL,      -- 査定対象の年月 (yyyyMM)
    AssessmentDate  DATE           NOT NULL,      -- 査定日
    ProgressRate    DECIMAL(7,4)   NOT NULL,      -- 出来高率 (%) 累計
    AssessedAmount  DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pp_amount DEFAULT 0,   -- 累計出来高 (税抜)
    PreviousAmount  DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pp_prev DEFAULT 0,     -- 前回までの累計
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_pp_status DEFAULT N'DRAFT',  -- DRAFT/FIXED
    AssessedByUserId INT           NULL,
    Remarks         NVARCHAR(300)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pp_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pp_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_project_progress PRIMARY KEY (ProgressId),
    CONSTRAINT UQ_t_project_progress UNIQUE (ProjectId, PeriodYm),
    CONSTRAINT FK_pp_project FOREIGN KEY (ProjectId) REFERENCES dbo.m_project(ProjectId) ON DELETE CASCADE,
    CONSTRAINT FK_pp_assessed_by FOREIGN KEY (AssessedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_pp_status CHECK (Status IN (N'DRAFT', N'FIXED')),
    CONSTRAINT CK_pp_rate CHECK (ProgressRate >= 0 AND ProgressRate <= 100)
);
GO

/*--- 13-6. 工数 ----------------------------------------------------
   誰がどの工事に何時間かかったか。時間単価を掛けて労務費にする。       */
CREATE TABLE dbo.t_project_labor (
    LaborId         INT            IDENTITY(1,1) NOT NULL,
    ProjectId       INT            NOT NULL,
    UserId          INT            NOT NULL,
    WorkDate        DATE           NOT NULL,
    Hours           DECIMAL(9,2)   NOT NULL,      -- 作業時間
    HourlyRate      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pl_rate DEFAULT 0,     -- 時間単価
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pl_amount DEFAULT 0,   -- 労務費 (税抜)
    WorkType        NVARCHAR(30)   NULL,          -- 作業区分 (現場 / 設計 など)
    Description     NVARCHAR(200)  NULL,
    JournalId       INT            NULL,          -- 労務費の振替仕訳 (月次でまとめて起票)
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pl_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    CONSTRAINT PK_t_project_labor PRIMARY KEY (LaborId),
    CONSTRAINT FK_pl_project FOREIGN KEY (ProjectId) REFERENCES dbo.m_project(ProjectId) ON DELETE CASCADE,
    CONSTRAINT FK_pl_user FOREIGN KEY (UserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_pl_journal FOREIGN KEY (JournalId) REFERENCES dbo.t_journal(JournalId),
    CONSTRAINT CK_pl_hours CHECK (Hours > 0 AND Hours <= 24)
);
GO
CREATE INDEX IX_pl_project ON dbo.t_project_labor (ProjectId, WorkDate);
CREATE INDEX IX_pl_user ON dbo.t_project_labor (UserId, WorkDate);
GO

/*--- 13-7. 工事進行基準の収益計上 ----------------------------------
   進捗率 × 請負金額 を収益、進捗率 × 見積総原価 を原価として期ごとに計上する。 */
CREATE TABLE dbo.t_project_revenue (
    ProjectRevenueId INT           IDENTITY(1,1) NOT NULL,
    ProjectId       INT            NOT NULL,
    FiscalYear      INT            NOT NULL,
    PeriodNo        INT            NOT NULL,
    RecognizedRate  DECIMAL(7,4)   NOT NULL,      -- この期までの累計進捗率 (%)
    RevenueAmount   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_prv_rev DEFAULT 0,      -- 当期の計上収益 (税抜)
    CostAmount      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_prv_cost DEFAULT 0,     -- 当期の計上原価 (税抜)
    JournalId       INT            NULL,
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_prv_status DEFAULT N'DRAFT',  -- DRAFT/POSTED
    Remarks         NVARCHAR(300)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_prv_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    CONSTRAINT PK_t_project_revenue PRIMARY KEY (ProjectRevenueId),
    CONSTRAINT UQ_t_project_revenue UNIQUE (ProjectId, FiscalYear, PeriodNo),
    CONSTRAINT FK_pr_project FOREIGN KEY (ProjectId) REFERENCES dbo.m_project(ProjectId) ON DELETE CASCADE,
    CONSTRAINT FK_pr_journal FOREIGN KEY (JournalId) REFERENCES dbo.t_journal(JournalId),
    CONSTRAINT CK_pr_status CHECK (Status IN (N'DRAFT', N'POSTED'))
);
GO

/*--- 13-8. 配賦基準 ------------------------------------------------
   共通費 (現場共通費・機械経費など) を工事へ配る規則。
   BasisType : COST   = 直接原価の比
               LABOR  = 工数の比
               BUDGET = 実行予算の比
               EQUAL  = 均等                                            */
CREATE TABLE dbo.m_allocation_rule (
    RuleCode        NVARCHAR(20)   NOT NULL,
    RuleName        NVARCHAR(100)  NOT NULL,
    SourceAccount   NVARCHAR(10)   NOT NULL,      -- 配賦元の勘定科目 (共通費)
    TargetAccount   NVARCHAR(10)   NOT NULL,      -- 配賦先の勘定科目 (未成工事支出金など)
    BasisType       NVARCHAR(10)   NOT NULL,
    TargetStatus    NVARCHAR(10)   NULL,          -- 対象にする工事の状態 (NULL = 施工中)
    Description     NVARCHAR(200)  NULL,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_alr_order DEFAULT 100,
    IsActive        BIT            NOT NULL CONSTRAINT DF_alr_active DEFAULT 1,
    CONSTRAINT PK_m_allocation_rule PRIMARY KEY (RuleCode),
    CONSTRAINT FK_ar_source FOREIGN KEY (SourceAccount) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_ar_target FOREIGN KEY (TargetAccount) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT CK_ar_basis CHECK (BasisType IN (N'COST', N'LABOR', N'BUDGET', N'EQUAL'))
);
GO

/*--- 13-9. 配賦の実行結果 ------------------------------------------*/
CREATE TABLE dbo.t_allocation (
    AllocationId    INT            IDENTITY(1,1) NOT NULL,
    RuleCode        NVARCHAR(20)   NOT NULL,
    PeriodYm        CHAR(6)        NOT NULL,
    SourceAmount    DECIMAL(18,2)  NOT NULL,      -- 配賦した共通費の総額
    ProjectCount    INT            NOT NULL,
    JournalId       INT            NULL,
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_al_status DEFAULT N'DRAFT',  -- DRAFT/POSTED/CANCELED
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_al_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    CONSTRAINT PK_t_allocation PRIMARY KEY (AllocationId),
    CONSTRAINT UQ_t_allocation UNIQUE (RuleCode, PeriodYm),
    CONSTRAINT FK_al_rule FOREIGN KEY (RuleCode) REFERENCES dbo.m_allocation_rule(RuleCode),
    CONSTRAINT FK_al_journal FOREIGN KEY (JournalId) REFERENCES dbo.t_journal(JournalId),
    CONSTRAINT CK_al_status CHECK (Status IN (N'DRAFT', N'POSTED', N'CANCELED'))
);
GO

/*--- 13-10. 配賦の明細 (工事ごとの配賦額) ---------------------------*/
CREATE TABLE dbo.t_allocation_line (
    AllocationLineId INT           IDENTITY(1,1) NOT NULL,
    AllocationId    INT            NOT NULL,
    ProjectId       INT            NOT NULL,
    BasisValue      DECIMAL(18,2)  NOT NULL,      -- 配賦基準の値 (原価・工数など)
    Ratio           DECIMAL(9,6)   NOT NULL,      -- 配賦比率
    Amount          DECIMAL(18,2)  NOT NULL,      -- 配賦額
    CONSTRAINT PK_t_allocation_line PRIMARY KEY (AllocationLineId),
    CONSTRAINT UQ_t_allocation_line UNIQUE (AllocationId, ProjectId),
    CONSTRAINT FK_all_alloc FOREIGN KEY (AllocationId) REFERENCES dbo.t_allocation(AllocationId) ON DELETE CASCADE,
    CONSTRAINT FK_all_project FOREIGN KEY (ProjectId) REFERENCES dbo.m_project(ProjectId)
);
GO

/*--- 13-11. FAX 送信ログ (発注書などの送信) -------------------------
   実際の送信は複合機や FAX ゲートウェイの監視フォルダに置く運用を想定し、
   本システムは送信ファイルの生成と履歴の記録までを行う。               */
CREATE TABLE dbo.t_fax_log (
    FaxLogId        INT            IDENTITY(1,1) NOT NULL,
    DocumentType    NVARCHAR(20)   NOT NULL,      -- PURCHASE_ORDER など
    DocumentId      INT            NOT NULL,      -- 対象の伝票 ID
    DocumentNo      NVARCHAR(20)   NOT NULL,
    PartnerCode     NVARCHAR(10)   NOT NULL,
    FaxNumber       NVARCHAR(30)   NOT NULL,
    FilePath        NVARCHAR(400)  NULL,          -- 生成した送信ファイル
    Status          NVARCHAR(10)   NOT NULL,      -- QUEUED / SENT / FAILED
    ErrorMessage    NVARCHAR(500)  NULL,
    SentAt          DATETIME2(0)   NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_fx_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    CONSTRAINT PK_t_fax_log PRIMARY KEY (FaxLogId),
    CONSTRAINT FK_fx_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_fx_user FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_fx_status CHECK (Status IN (N'QUEUED', N'SENT', N'FAILED'))
);
GO
CREATE INDEX IX_fx_document ON dbo.t_fax_log (DocumentType, DocumentId);
GO

/*--- 13-12. 既存の伝票から工事を参照する ----------------------------*/
ALTER TABLE dbo.t_purchase_order
    ADD CONSTRAINT FK_po_project FOREIGN KEY (ProjectId) REFERENCES dbo.m_project(ProjectId);
GO
ALTER TABLE dbo.t_invoice
    ADD CONSTRAINT FK_iv_project FOREIGN KEY (ProjectId) REFERENCES dbo.m_project(ProjectId);
GO
ALTER TABLE dbo.t_journal_line
    ADD CONSTRAINT FK_jl_project FOREIGN KEY (ProjectId) REFERENCES dbo.m_project(ProjectId);
GO
ALTER TABLE dbo.t_expense_line
    ADD CONSTRAINT FK_el_project FOREIGN KEY (ProjectId) REFERENCES dbo.m_project(ProjectId);
GO
/*====================================================================
 * 14. 製造 (工程・製造ロット・在庫)
 *
 * ロット単位で作り、工程を進めながら原価を積む業種向け。
 * 工事の原価管理と考え方は同じで、集計の単位が「工事」ではなく「ロット」になる。
 *
 *   製品 (m_product) ─ 工程 (m_product_process) : 標準時間と工程順
 *          │
 *          ↓
 *   製造ロット ─┬─ 材料投入 (在庫から払い出す)   → 材料費
 *               ├─ 工程実績 (作業時間 × 賃率)     → 労務費
 *               └─ 経費・配賦                     → 製造経費
 *          │
 *          ↓  状態遷移
 *   仕掛品 → 半製品 → 製品        (完成すると在庫へ受け入れる)
 *
 * 金額は税抜で集計する (原価計算のため)。
 *==================================================================*/

/*--- 14-1. 工程マスタ ----------------------------------------------*/
CREATE TABLE dbo.m_process (
    ProcessCode     NVARCHAR(20)   NOT NULL,
    ProcessName     NVARCHAR(100)  NOT NULL,
    DeptCode        NVARCHAR(10)   NULL,          -- 担当部門
    HourlyRate      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pc_rate DEFAULT 0,    -- 賃率 (円/時)
    OverheadRate    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pc_oh DEFAULT 0,      -- 製造経費率 (円/時)
    /* この工程を終えた時点の状態。仕掛のままか、半製品・製品になるか */
    OutputState     NVARCHAR(12)   NOT NULL CONSTRAINT DF_pc_state DEFAULT N'WIP',
    Description     NVARCHAR(200)  NULL,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_pc_order DEFAULT 100,
    IsActive        BIT            NOT NULL CONSTRAINT DF_pc_active DEFAULT 1,
    CONSTRAINT PK_m_process PRIMARY KEY (ProcessCode),
    CONSTRAINT FK_pc_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT CK_pc_state CHECK (OutputState IN (N'WIP', N'SEMI', N'FINISHED')),
    CONSTRAINT CK_pc_rate CHECK (HourlyRate >= 0 AND OverheadRate >= 0)
);
GO

/*--- 14-2. 製品ごとの工程 (標準工順) --------------------------------*/
CREATE TABLE dbo.m_product_process (
    ProductProcessId INT           IDENTITY(1,1) NOT NULL,
    ProductCode     NVARCHAR(20)   NOT NULL,
    [LineNo]        INT            NOT NULL,      -- 工程順
    ProcessCode     NVARCHAR(20)   NOT NULL,
    StandardHours   DECIMAL(9,2)   NOT NULL CONSTRAINT DF_pp_hours DEFAULT 0,   -- 1 個あたりの標準時間
    Remarks         NVARCHAR(200)  NULL,
    CONSTRAINT PK_m_product_process PRIMARY KEY (ProductProcessId),
    CONSTRAINT UQ_m_product_process UNIQUE (ProductCode, [LineNo]),
    CONSTRAINT FK_pp_product FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode) ON DELETE CASCADE,
    CONSTRAINT FK_pp_process FOREIGN KEY (ProcessCode) REFERENCES dbo.m_process(ProcessCode),
    CONSTRAINT CK_pp_hours CHECK (StandardHours >= 0)
);
GO

/*--- 14-3. 製造ロット ----------------------------------------------
   Status : PLANNED  = 計画
            RELEASED = 製造指示済 (着手前)
            WIP      = 仕掛
            SEMI     = 半製品 (次の工程を待つ)
            FINISHED = 製品 (在庫へ受入済み)
            CANCELED = 中止                                             */
CREATE TABLE dbo.t_lot (
    LotId           INT            IDENTITY(1,1) NOT NULL,
    LotNo           NVARCHAR(20)   NOT NULL,      -- LOT-yyyyMM-0001
    ProductCode     NVARCHAR(20)   NOT NULL,      -- 作る製品
    DeptCode        NVARCHAR(10)   NOT NULL,
    PlannedQty      DECIMAL(18,2)  NOT NULL,      -- 計画数量
    CompletedQty    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_lot_done DEFAULT 0,   -- 完成数量
    DefectQty       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_lot_ng DEFAULT 0,     -- 不良数量
    PlanDate        DATE           NOT NULL,      -- 製造予定日
    StartDate       DATE           NULL,
    FinishDate      DATE           NULL,
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_lot_status DEFAULT N'PLANNED',
    MaterialCost    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_lot_mat DEFAULT 0,    -- 材料費 (税抜)
    LaborCost       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_lot_lab DEFAULT 0,    -- 労務費
    OverheadCost    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_lot_oh DEFAULT 0,     -- 製造経費
    TotalCost       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_lot_total DEFAULT 0,  -- 合計
    UnitCost        DECIMAL(18,4)  NOT NULL CONSTRAINT DF_lot_unit DEFAULT 0,   -- 完成品 1 個あたり
    JournalId       INT            NULL,          -- 完成時の振替仕訳 (仕掛品 → 製品)
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_lot_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_lot_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_lot PRIMARY KEY (LotId),
    CONSTRAINT UQ_t_lot_no UNIQUE (LotNo),
    CONSTRAINT FK_lot_product FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode),
    CONSTRAINT FK_lot_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_lot_journal FOREIGN KEY (JournalId) REFERENCES dbo.t_journal(JournalId),
    CONSTRAINT CK_lot_status CHECK (Status IN (N'PLANNED', N'RELEASED', N'WIP', N'SEMI', N'FINISHED', N'CANCELED')),
    CONSTRAINT CK_lot_qty CHECK (PlannedQty > 0 AND CompletedQty >= 0 AND DefectQty >= 0)
);
GO
CREATE INDEX IX_lot_status ON dbo.t_lot (Status, PlanDate);
CREATE INDEX IX_lot_product ON dbo.t_lot (ProductCode, PlanDate);
GO

/*--- 14-4. ロットの工程実績 ----------------------------------------*/
CREATE TABLE dbo.t_lot_process (
    LotProcessId    INT            IDENTITY(1,1) NOT NULL,
    LotId           INT            NOT NULL,
    [LineNo]        INT            NOT NULL,
    ProcessCode     NVARCHAR(20)   NOT NULL,
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_lp_status DEFAULT N'WAITING',  -- WAITING/RUNNING/DONE/SKIPPED
    PlanHours       DECIMAL(9,2)   NOT NULL CONSTRAINT DF_lp_plan DEFAULT 0,
    ActualHours     DECIMAL(9,2)   NOT NULL CONSTRAINT DF_lp_actual DEFAULT 0,
    UserId          INT            NULL,          -- 作業者
    StartAt         DATETIME2(0)   NULL,
    FinishAt        DATETIME2(0)   NULL,
    LaborCost       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_lp_labor DEFAULT 0,
    OverheadCost    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_lp_oh DEFAULT 0,
    OutputState     NVARCHAR(12)   NOT NULL CONSTRAINT DF_lp_state DEFAULT N'WIP',
    Remarks         NVARCHAR(200)  NULL,
    CONSTRAINT PK_t_lot_process PRIMARY KEY (LotProcessId),
    CONSTRAINT UQ_t_lot_process UNIQUE (LotId, [LineNo]),
    CONSTRAINT FK_lp_lot FOREIGN KEY (LotId) REFERENCES dbo.t_lot(LotId) ON DELETE CASCADE,
    CONSTRAINT FK_lp_process FOREIGN KEY (ProcessCode) REFERENCES dbo.m_process(ProcessCode),
    CONSTRAINT FK_lp_user FOREIGN KEY (UserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_lp_status CHECK (Status IN (N'WAITING', N'RUNNING', N'DONE', N'SKIPPED')),
    CONSTRAINT CK_lp_state CHECK (OutputState IN (N'WIP', N'SEMI', N'FINISHED')),
    CONSTRAINT CK_lp_hours CHECK (PlanHours >= 0 AND ActualHours >= 0)
);
GO

/*--- 14-5. ロットへの材料投入 --------------------------------------*/
CREATE TABLE dbo.t_lot_material (
    LotMaterialId   INT            IDENTITY(1,1) NOT NULL,
    LotId           INT            NOT NULL,
    [LineNo]        INT            NOT NULL,
    ProductCode     NVARCHAR(20)   NOT NULL,      -- 投入する材料 (商品マスタ)
    Quantity        DECIMAL(18,2)  NOT NULL,
    UnitCost        DECIMAL(18,4)  NOT NULL CONSTRAINT DF_lm_unit DEFAULT 0,    -- 払出単価 (税抜)
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_lm_amount DEFAULT 0,
    IssuedDate      DATE           NULL,          -- 払出日 (NULL = 未払出)
    Remarks         NVARCHAR(200)  NULL,
    CONSTRAINT PK_t_lot_material PRIMARY KEY (LotMaterialId),
    CONSTRAINT UQ_t_lot_material UNIQUE (LotId, [LineNo]),
    CONSTRAINT FK_lm_lot FOREIGN KEY (LotId) REFERENCES dbo.t_lot(LotId) ON DELETE CASCADE,
    CONSTRAINT FK_lm_product FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode),
    CONSTRAINT CK_lm_qty CHECK (Quantity > 0)
);
GO

/*--- 14-6. 在庫 ----------------------------------------------------
   商品ごとの数量と評価額。単価は移動平均で持つ。                       */
CREATE TABLE dbo.t_inventory (
    ProductCode     NVARCHAR(20)   NOT NULL,
    Quantity        DECIMAL(18,2)  NOT NULL CONSTRAINT DF_inv_qty DEFAULT 0,
    UnitCost        DECIMAL(18,4)  NOT NULL CONSTRAINT DF_inv_unit DEFAULT 0,   -- 移動平均単価 (税抜)
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_inv_amount DEFAULT 0,
    /* 在庫の状態。材料・仕掛品・半製品・製品を同じ表で持つ */
    StockState      NVARCHAR(12)   NOT NULL CONSTRAINT DF_inv_state DEFAULT N'MATERIAL',
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_inv_upd DEFAULT SYSDATETIME(),
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_inventory PRIMARY KEY (ProductCode, StockState),
    CONSTRAINT FK_inv_product FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode),
    CONSTRAINT CK_inv_state CHECK (StockState IN (N'MATERIAL', N'WIP', N'SEMI', N'FINISHED')),
    CONSTRAINT CK_inv_qty CHECK (Quantity >= 0)
);
GO

/*--- 14-7. 入出庫 --------------------------------------------------
   MoveType : IN       = 入庫 (仕入・完成)
              OUT      = 出庫 (製造投入・売上)
              ADJUST   = 棚卸調整                                       */
CREATE TABLE dbo.t_inventory_move (
    MoveId          INT            IDENTITY(1,1) NOT NULL,
    MoveDate        DATE           NOT NULL,
    ProductCode     NVARCHAR(20)   NOT NULL,
    StockState      NVARCHAR(12)   NOT NULL,
    MoveType        NVARCHAR(10)   NOT NULL,
    Quantity        DECIMAL(18,2)  NOT NULL,      -- 符号付き (出庫は負)
    UnitCost        DECIMAL(18,4)  NOT NULL CONSTRAINT DF_im_unit DEFAULT 0,
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_im_amount DEFAULT 0,
    BalanceQty      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_im_bal DEFAULT 0,     -- 移動後の残高
    SourceType      NVARCHAR(20)   NULL,          -- LOT / ORDER / INVOICE / MANUAL
    SourceId        INT            NULL,
    Description     NVARCHAR(200)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_im_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    CONSTRAINT PK_t_inventory_move PRIMARY KEY (MoveId),
    CONSTRAINT FK_im_product FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode),
    CONSTRAINT FK_im_user FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_im_type CHECK (MoveType IN (N'IN', N'OUT', N'ADJUST')),
    CONSTRAINT CK_im_state CHECK (StockState IN (N'MATERIAL', N'WIP', N'SEMI', N'FINISHED'))
);
GO
CREATE INDEX IX_im_product ON dbo.t_inventory_move (ProductCode, MoveDate);
CREATE INDEX IX_im_source ON dbo.t_inventory_move (SourceType, SourceId);
GO
/*====================================================================
 * 15. 掲示板
 *
 * 全社・部門・ロール・個人を宛先にした社内のお知らせ。
 * 宛先は 1 件の掲示に複数付けられ、そのいずれかに当てはまる利用者へ届く。
 *
 *   掲示 ─┬─ 宛先 (全社 / 部門 / ロール / 個人)
 *         └─ 既読 (利用者ごと)
 *
 * 掲載期間を過ぎたものは自動的に一覧から外れる (データは残す)。
 *==================================================================*/

/*--- 15-1. 掲示 ----------------------------------------------------
   Category   : NOTICE = お知らせ / RULE = 規程・通達 / SYSTEM = システム連絡
                EVENT  = 行事     / OTHER = その他
   Importance : NORMAL = 通常 / HIGH = 重要 / URGENT = 緊急
   Status     : DRAFT = 下書き / PUBLISHED = 掲載中 / CLOSED = 掲載終了   */
CREATE TABLE dbo.t_bulletin (
    BulletinId      INT            IDENTITY(1,1) NOT NULL,
    Title           NVARCHAR(120)  NOT NULL,
    Body            NVARCHAR(MAX)  NOT NULL,
    Category        NVARCHAR(10)   NOT NULL CONSTRAINT DF_bl_cat DEFAULT N'NOTICE',
    Importance      NVARCHAR(10)   NOT NULL CONSTRAINT DF_bl_imp DEFAULT N'NORMAL',
    PublishFrom     DATE           NOT NULL,
    PublishTo       DATE           NULL,          -- NULL = 期限なし
    IsPinned        BIT            NOT NULL CONSTRAINT DF_bl_pin DEFAULT 0,   -- 先頭に固定する
    RequiresAck     BIT            NOT NULL CONSTRAINT DF_bl_ack DEFAULT 0,   -- 既読の確認を求める
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_bl_status DEFAULT N'DRAFT',
    PublishedAt     DATETIME2(0)   NULL,
    PublishedByUserId INT          NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_bl_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_bl_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_bulletin PRIMARY KEY (BulletinId),
    CONSTRAINT FK_bl_created_by FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_bl_published_by FOREIGN KEY (PublishedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_bl_category CHECK (Category IN (N'NOTICE', N'RULE', N'SYSTEM', N'EVENT', N'OTHER')),
    CONSTRAINT CK_bl_importance CHECK (Importance IN (N'NORMAL', N'HIGH', N'URGENT')),
    CONSTRAINT CK_bl_status CHECK (Status IN (N'DRAFT', N'PUBLISHED', N'CLOSED')),
    CONSTRAINT CK_bl_period CHECK (PublishTo IS NULL OR PublishTo >= PublishFrom)
);
GO
CREATE INDEX IX_bl_status ON dbo.t_bulletin (Status, PublishFrom DESC);
GO

/*--- 15-2. 掲示の宛先 ----------------------------------------------
   TargetType : ALL  = 全社 (TargetKey は NULL)
                DEPT = 部門 (TargetKey = DeptCode)
                ROLE = ロール (TargetKey = RoleCode)
                USER = 個人 (TargetKey = UserId の文字列)                */
CREATE TABLE dbo.t_bulletin_target (
    BulletinTargetId INT           IDENTITY(1,1) NOT NULL,
    BulletinId      INT            NOT NULL,
    TargetType      NVARCHAR(10)   NOT NULL,
    TargetKey       NVARCHAR(20)   NULL,
    CONSTRAINT PK_t_bulletin_target PRIMARY KEY (BulletinTargetId),
    CONSTRAINT FK_blt_bulletin FOREIGN KEY (BulletinId) REFERENCES dbo.t_bulletin(BulletinId) ON DELETE CASCADE,
    CONSTRAINT CK_blt_type CHECK (TargetType IN (N'ALL', N'DEPT', N'ROLE', N'USER')),
    CONSTRAINT CK_blt_key CHECK (
        (TargetType = N'ALL' AND TargetKey IS NULL) OR
        (TargetType <> N'ALL' AND TargetKey IS NOT NULL))
);
GO
CREATE INDEX IX_blt_bulletin ON dbo.t_bulletin_target (BulletinId);
GO

/*--- 15-3. 既読 ----------------------------------------------------*/
CREATE TABLE dbo.t_bulletin_read (
    BulletinId      INT            NOT NULL,
    UserId          INT            NOT NULL,
    ReadAt          DATETIME2(0)   NOT NULL CONSTRAINT DF_blr_at DEFAULT SYSDATETIME(),
    CONSTRAINT PK_t_bulletin_read PRIMARY KEY (BulletinId, UserId),
    CONSTRAINT FK_blr_bulletin FOREIGN KEY (BulletinId) REFERENCES dbo.t_bulletin(BulletinId) ON DELETE CASCADE,
    CONSTRAINT FK_blr_user FOREIGN KEY (UserId) REFERENCES dbo.m_user(UserId)
);
GO

/*====================================================================
 * 16. 作業依頼 (タスク)
 *
 * 「誰に何をいつまでに」を登録し、担当者が進捗を更新していく仕組み。
 * 申請 (承認をもらう) とは別に、日々の作業を割り当てて追いかけるために使う。
 *
 *   作業依頼 ─┬─ 対応履歴 (コメント・状態や進捗の変更)
 *             └─ ウォッチャー (依頼者・担当者以外で経過を追う人)
 *
 * 工事・申請・請求などの伝票に紐づけられるようにして、
 * 「この工事のこの作業」という形で追えるようにする。
 *==================================================================*/

/*--- 16-1. 作業依頼 ------------------------------------------------
   Status   : NEW = 新規 / ASSIGNED = 担当割当済 / IN_PROGRESS = 対応中
              REVIEW = 確認待ち / DONE = 完了 / CLOSED = 終了 / CANCELED = 取消
   Priority : LOW = 低 / NORMAL = 通常 / HIGH = 高 / URGENT = 緊急        */
CREATE TABLE dbo.t_task (
    TaskId          INT            IDENTITY(1,1) NOT NULL,
    TaskNo          NVARCHAR(20)   NOT NULL,      -- TSK-yyyyMM-0001
    Title           NVARCHAR(120)  NOT NULL,
    Description     NVARCHAR(MAX)  NULL,
    TaskType        NVARCHAR(20)   NOT NULL CONSTRAINT DF_tk_type DEFAULT N'REQUEST',
    Priority        NVARCHAR(10)   NOT NULL CONSTRAINT DF_tk_prio DEFAULT N'NORMAL',
    Status          NVARCHAR(12)   NOT NULL CONSTRAINT DF_tk_status DEFAULT N'NEW',
    ProgressRate    INT            NOT NULL CONSTRAINT DF_tk_progress DEFAULT 0,   -- 0〜100 (%)
    RequesterUserId INT            NOT NULL,      -- 依頼者
    AssigneeUserId  INT            NULL,          -- 担当者 (未割当は NULL)
    DeptCode        NVARCHAR(10)   NULL,          -- 担当部門
    ParentTaskId    INT            NULL,          -- 親作業 (分割したとき)
    StartDate       DATE           NULL,
    DueDate         DATE           NULL,
    DoneDate        DATE           NULL,
    EstimatedHours  DECIMAL(9,2)   NOT NULL CONSTRAINT DF_tk_est DEFAULT 0,
    ActualHours     DECIMAL(9,2)   NOT NULL CONSTRAINT DF_tk_act DEFAULT 0,
    /* 関連する伝票 (PROJECT / REQUEST / ORDER / INVOICE / LOT など) */
    RelatedType     NVARCHAR(20)   NULL,
    RelatedId       INT            NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_tk_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_tk_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_task PRIMARY KEY (TaskId),
    CONSTRAINT UQ_t_task_no UNIQUE (TaskNo),
    CONSTRAINT FK_tk_requester FOREIGN KEY (RequesterUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_tk_assignee FOREIGN KEY (AssigneeUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_tk_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_tk_parent FOREIGN KEY (ParentTaskId) REFERENCES dbo.t_task(TaskId),
    CONSTRAINT CK_tk_status CHECK (Status IN (N'NEW', N'ASSIGNED', N'IN_PROGRESS', N'REVIEW',
                                              N'DONE', N'CLOSED', N'CANCELED')),
    CONSTRAINT CK_tk_priority CHECK (Priority IN (N'LOW', N'NORMAL', N'HIGH', N'URGENT')),
    CONSTRAINT CK_tk_progress CHECK (ProgressRate BETWEEN 0 AND 100),
    CONSTRAINT CK_tk_hours CHECK (EstimatedHours >= 0 AND ActualHours >= 0),
    CONSTRAINT CK_tk_due CHECK (DueDate IS NULL OR StartDate IS NULL OR DueDate >= StartDate)
);
GO
CREATE INDEX IX_tk_assignee ON dbo.t_task (AssigneeUserId, Status, DueDate);
CREATE INDEX IX_tk_requester ON dbo.t_task (RequesterUserId, Status);
CREATE INDEX IX_tk_related ON dbo.t_task (RelatedType, RelatedId);
GO

/*--- 16-2. 対応履歴 ------------------------------------------------
   コメントと、状態・進捗・担当者の変更を 1 本の時系列で残す。         */
CREATE TABLE dbo.t_task_comment (
    TaskCommentId   INT            IDENTITY(1,1) NOT NULL,
    TaskId          INT            NOT NULL,
    Comment         NVARCHAR(MAX)  NULL,
    StatusBefore    NVARCHAR(12)   NULL,
    StatusAfter     NVARCHAR(12)   NULL,
    ProgressBefore  INT            NULL,
    ProgressAfter   INT            NULL,
    AssigneeBefore  INT            NULL,
    AssigneeAfter   INT            NULL,
    SpentHours      DECIMAL(9,2)   NOT NULL CONSTRAINT DF_tc_hours DEFAULT 0,  -- この対応でかかった時間
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_tc_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    CONSTRAINT PK_t_task_comment PRIMARY KEY (TaskCommentId),
    CONSTRAINT FK_tc_task FOREIGN KEY (TaskId) REFERENCES dbo.t_task(TaskId) ON DELETE CASCADE,
    CONSTRAINT FK_tc_user FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_tc_before FOREIGN KEY (AssigneeBefore) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_tc_after FOREIGN KEY (AssigneeAfter) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_tc_hours CHECK (SpentHours >= 0)
);
GO
CREATE INDEX IX_tc_task ON dbo.t_task_comment (TaskId, CreatedAt);
GO

/*--- 16-3. ウォッチャー --------------------------------------------*/
CREATE TABLE dbo.t_task_watcher (
    TaskId          INT            NOT NULL,
    UserId          INT            NOT NULL,
    CONSTRAINT PK_t_task_watcher PRIMARY KEY (TaskId, UserId),
    CONSTRAINT FK_tw_task FOREIGN KEY (TaskId) REFERENCES dbo.t_task(TaskId) ON DELETE CASCADE,
    CONSTRAINT FK_tw_user FOREIGN KEY (UserId) REFERENCES dbo.m_user(UserId)
);
GO
/*====================================================================
 * 17. 人事
 *
 * 利用者マスタ (m_user) はログインと承認のための最小限の情報しか持たないため、
 * 人事情報は社員マスタに分けて持つ。1 人の社員に 1 つの利用者を紐づける。
 *
 *   社員マスタ ─┬─ 人事異動の履歴 (入社・異動・昇格・休職・退職)
 *               └─ 扶養親族
 *
 * マイナンバーは保持しない (取り扱いに別の管理体制が要るため)。
 *==================================================================*/

/*--- 17-1. 役職マスタ ----------------------------------------------*/
CREATE TABLE dbo.m_position (
    PositionCode    NVARCHAR(10)   NOT NULL,
    PositionName    NVARCHAR(60)   NOT NULL,
    /* 役職手当 (月額)。給与計算の固定支給に使う */
    Allowance       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pos_allow DEFAULT 0,
    /* 管理監督者か (残業手当の対象外にする) */
    IsManager       BIT            NOT NULL CONSTRAINT DF_pos_mgr DEFAULT 0,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_pos_order DEFAULT 100,
    IsActive        BIT            NOT NULL CONSTRAINT DF_pos_active DEFAULT 1,
    CONSTRAINT PK_m_position PRIMARY KEY (PositionCode),
    CONSTRAINT CK_pos_allow CHECK (Allowance >= 0)
);
GO

/*--- 17-2. 社員マスタ ----------------------------------------------
   EmploymentType : REGULAR = 正社員 / CONTRACT = 契約社員
                    PART    = パート・アルバイト / OFFICER = 役員
   Status         : ACTIVE = 在籍 / LEAVE = 休職 / RETIRED = 退職      */
CREATE TABLE dbo.m_employee (
    EmployeeId      INT            IDENTITY(1,1) NOT NULL,
    EmployeeNo      NVARCHAR(20)   NOT NULL,      -- 社員番号
    UserId          INT            NULL,          -- 対応する利用者 (ログインしない社員は NULL)
    LastName        NVARCHAR(40)   NOT NULL,
    FirstName       NVARCHAR(40)   NOT NULL,
    LastNameKana    NVARCHAR(40)   NULL,
    FirstNameKana   NVARCHAR(40)   NULL,
    Gender          NVARCHAR(10)   NULL,          -- MALE / FEMALE / OTHER
    BirthDate       DATE           NULL,
    DeptCode        NVARCHAR(10)   NOT NULL,
    PositionCode    NVARCHAR(10)   NULL,
    EmploymentType  NVARCHAR(10)   NOT NULL CONSTRAINT DF_emp_type DEFAULT N'REGULAR',
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_emp_status DEFAULT N'ACTIVE',
    HireDate        DATE           NOT NULL,
    RetireDate      DATE           NULL,
    /* 連絡先 */
    PostalCode      NVARCHAR(8)    NULL,
    Address         NVARCHAR(200)  NULL,
    Phone           NVARCHAR(20)   NULL,
    EmergencyName   NVARCHAR(60)   NULL,
    EmergencyPhone  NVARCHAR(20)   NULL,
    /* 給与計算に使う情報 */
    BasicSalary     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_emp_basic DEFAULT 0,   -- 基本給 (月額)
    CommuteAllowance DECIMAL(18,2) NOT NULL CONSTRAINT DF_emp_commute DEFAULT 0, -- 通勤手当 (非課税)
    DependentCount  INT            NOT NULL CONSTRAINT DF_emp_dep DEFAULT 0,     -- 扶養親族の数
    HasSpouse       BIT            NOT NULL CONSTRAINT DF_emp_spouse DEFAULT 0,
    /* 社会保険 */
    HealthInsured   BIT            NOT NULL CONSTRAINT DF_emp_health DEFAULT 1,  -- 健康保険
    PensionInsured  BIT            NOT NULL CONSTRAINT DF_emp_pension DEFAULT 1, -- 厚生年金
    EmploymentInsured BIT          NOT NULL CONSTRAINT DF_emp_empins DEFAULT 1,  -- 雇用保険
    ResidentTax     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_emp_restax DEFAULT 0,  -- 住民税 (特別徴収の月額)
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_emp_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_emp_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_m_employee PRIMARY KEY (EmployeeId),
    CONSTRAINT UQ_m_employee_no UNIQUE (EmployeeNo),
    CONSTRAINT FK_emp_user FOREIGN KEY (UserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_emp_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_emp_position FOREIGN KEY (PositionCode) REFERENCES dbo.m_position(PositionCode),
    CONSTRAINT CK_emp_type CHECK (EmploymentType IN (N'REGULAR', N'CONTRACT', N'PART', N'OFFICER')),
    CONSTRAINT CK_emp_status CHECK (Status IN (N'ACTIVE', N'LEAVE', N'RETIRED')),
    CONSTRAINT CK_emp_gender CHECK (Gender IS NULL OR Gender IN (N'MALE', N'FEMALE', N'OTHER')),
    CONSTRAINT CK_emp_amount CHECK (BasicSalary >= 0 AND CommuteAllowance >= 0 AND ResidentTax >= 0),
    CONSTRAINT CK_emp_retire CHECK (RetireDate IS NULL OR RetireDate >= HireDate)
);
GO
CREATE UNIQUE INDEX UQ_emp_user ON dbo.m_employee (UserId) WHERE UserId IS NOT NULL;
CREATE INDEX IX_emp_dept ON dbo.m_employee (DeptCode, Status);
GO

/*--- 17-3. 人事異動の履歴 ------------------------------------------
   EventType : HIRE = 入社 / TRANSFER = 異動 / PROMOTE = 昇格
               DEMOTE = 降格 / LEAVE = 休職 / RETURN = 復職 / RETIRE = 退職
               SALARY = 給与改定                                        */
CREATE TABLE dbo.t_employee_history (
    HistoryId       INT            IDENTITY(1,1) NOT NULL,
    EmployeeId      INT            NOT NULL,
    EventDate       DATE           NOT NULL,      -- 発令日
    EventType       NVARCHAR(10)   NOT NULL,
    DeptCode        NVARCHAR(10)   NULL,          -- 異動後の部門
    PositionCode    NVARCHAR(10)   NULL,          -- 異動後の役職
    BasicSalary     DECIMAL(18,2)  NULL,          -- 改定後の基本給
    Description     NVARCHAR(300)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_eh_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    CONSTRAINT PK_t_employee_history PRIMARY KEY (HistoryId),
    CONSTRAINT FK_eh_employee FOREIGN KEY (EmployeeId) REFERENCES dbo.m_employee(EmployeeId) ON DELETE CASCADE,
    CONSTRAINT FK_eh_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_eh_position FOREIGN KEY (PositionCode) REFERENCES dbo.m_position(PositionCode),
    CONSTRAINT CK_eh_type CHECK (EventType IN (N'HIRE', N'TRANSFER', N'PROMOTE', N'DEMOTE',
                                                N'LEAVE', N'RETURN', N'RETIRE', N'SALARY'))
);
GO
CREATE INDEX IX_eh_employee ON dbo.t_employee_history (EmployeeId, EventDate DESC);
GO

/*====================================================================
 * 18. 給与
 *
 *   支給控除項目マスタ ─ 社員ごとの固定額
 *          │
 *          ↓
 *   給与計算 (年月) ─┬─ 社員ごとの計算結果 (支給計・控除計・差引支給額)
 *                    └─ 明細 (項目ごとの金額)
 *          │
 *          ↓
 *   源泉徴収票 (年単位で集計)
 *
 * 社会保険料は標準報酬月額 × 料率、所得税は源泉徴収税額表の簡易計算で求める。
 * 料率と計算方法はシステム設定から読むため、改定時にコードを変えずに済む。
 *==================================================================*/

/*--- 18-1. 支給控除項目 --------------------------------------------
   ItemType : EARNING = 支給 / DEDUCTION = 控除
   CalcType : FIXED  = 社員ごとの固定額 / MANUAL = 毎月入力
              AUTO   = 計算で求める (社会保険料・所得税など)             */
CREATE TABLE dbo.m_pay_item (
    PayItemCode     NVARCHAR(20)   NOT NULL,
    PayItemName     NVARCHAR(60)   NOT NULL,
    ItemType        NVARCHAR(10)   NOT NULL,
    CalcType        NVARCHAR(10)   NOT NULL CONSTRAINT DF_pi_calc DEFAULT N'FIXED',
    IsTaxable       BIT            NOT NULL CONSTRAINT DF_pi_tax DEFAULT 1,      -- 課税対象か
    IsInsuranceBase BIT            NOT NULL CONSTRAINT DF_pi_ins DEFAULT 1,      -- 社会保険の算定基礎か
    /* 割増賃金 (時間外手当) の基礎に入れるか。
       通勤手当・家族手当などは労働基準法で基礎から除くため 0 にする */
    IsOvertimeBase  BIT            NOT NULL CONSTRAINT DF_pi_ot DEFAULT 1,
    AccountCode     NVARCHAR(10)   NULL,          -- 仕訳の科目
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_pi_order DEFAULT 100,
    IsActive        BIT            NOT NULL CONSTRAINT DF_pi_active DEFAULT 1,
    CONSTRAINT PK_m_pay_item PRIMARY KEY (PayItemCode),
    CONSTRAINT FK_pi_account FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT CK_pi_type CHECK (ItemType IN (N'EARNING', N'DEDUCTION')),
    CONSTRAINT CK_pi_calc CHECK (CalcType IN (N'FIXED', N'MANUAL', N'AUTO'))
);
GO

/*--- 18-2. 社員ごとの固定支給控除 ----------------------------------*/
CREATE TABLE dbo.m_employee_pay (
    EmployeePayId   INT            IDENTITY(1,1) NOT NULL,
    EmployeeId      INT            NOT NULL,
    PayItemCode     NVARCHAR(20)   NOT NULL,
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ep_amount DEFAULT 0,
    ValidFrom       DATE           NULL,
    ValidTo         DATE           NULL,
    Remarks         NVARCHAR(200)  NULL,
    CONSTRAINT PK_m_employee_pay PRIMARY KEY (EmployeePayId),
    CONSTRAINT UQ_m_employee_pay UNIQUE (EmployeeId, PayItemCode),
    CONSTRAINT FK_ep_employee FOREIGN KEY (EmployeeId) REFERENCES dbo.m_employee(EmployeeId) ON DELETE CASCADE,
    CONSTRAINT FK_ep_item FOREIGN KEY (PayItemCode) REFERENCES dbo.m_pay_item(PayItemCode)
);
GO

/*--- 18-3. 標準報酬月額の等級 --------------------------------------
   報酬月額が下限以上・上限未満の等級を使う。上限が NULL なら上限なし。   */
CREATE TABLE dbo.m_insurance_grade (
    GradeNo         INT            NOT NULL,      -- 健康保険の等級
    PensionGradeNo  INT            NULL,          -- 厚生年金の等級 (対象外は NULL)
    StandardAmount  DECIMAL(18,2)  NOT NULL,      -- 標準報酬月額
    LowerAmount     DECIMAL(18,2)  NOT NULL,      -- 報酬月額の下限
    UpperAmount     DECIMAL(18,2)  NULL,          -- 報酬月額の上限 (未満)
    CONSTRAINT PK_m_insurance_grade PRIMARY KEY (GradeNo),
    CONSTRAINT CK_ig_amount CHECK (StandardAmount > 0 AND LowerAmount >= 0)
);
GO

/*--- 18-4. 給与計算 (年月ごと) -------------------------------------
   Status : DRAFT = 計算中 / FIXED = 確定 (以後は再計算しない)          */
CREATE TABLE dbo.t_payroll (
    PayrollId       INT            IDENTITY(1,1) NOT NULL,
    PeriodYm        CHAR(6)        NOT NULL,      -- 対象年月 (yyyyMM)
    PayDate         DATE           NOT NULL,      -- 支給日
    Title           NVARCHAR(100)  NOT NULL,
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_pay_status DEFAULT N'DRAFT',
    TotalEarning    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pay_earn DEFAULT 0,
    TotalDeduction  DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pay_ded DEFAULT 0,
    TotalNet        DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pay_net DEFAULT 0,
    EmployeeCount   INT            NOT NULL CONSTRAINT DF_pay_count DEFAULT 0,
    JournalId       INT            NULL,          -- 給与計上の仕訳
    FixedAt         DATETIME2(0)   NULL,
    FixedByUserId   INT            NULL,
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pay_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pay_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_payroll PRIMARY KEY (PayrollId),
    CONSTRAINT UQ_t_payroll_period UNIQUE (PeriodYm),
    CONSTRAINT FK_pay_journal FOREIGN KEY (JournalId) REFERENCES dbo.t_journal(JournalId),
    CONSTRAINT FK_pay_fixed_by FOREIGN KEY (FixedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_pay_status CHECK (Status IN (N'DRAFT', N'FIXED'))
);
GO

/*--- 18-5. 社員ごとの計算結果 --------------------------------------*/
CREATE TABLE dbo.t_payroll_detail (
    PayrollDetailId INT            IDENTITY(1,1) NOT NULL,
    PayrollId       INT            NOT NULL,
    EmployeeId      INT            NOT NULL,
    WorkDays        DECIMAL(9,2)   NOT NULL CONSTRAINT DF_pd_days DEFAULT 0,
    OvertimeHours   DECIMAL(9,2)   NOT NULL CONSTRAINT DF_pd_ot DEFAULT 0,
    TotalEarning    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pd_earn DEFAULT 0,     -- 支給合計
    TaxableEarning  DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pd_taxable DEFAULT 0,  -- 課税対象額
    InsuranceBase   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pd_insbase DEFAULT 0,  -- 標準報酬月額
    HealthInsurance DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pd_health DEFAULT 0,   -- 健康保険料
    PensionInsurance DECIMAL(18,2) NOT NULL CONSTRAINT DF_pd_pension DEFAULT 0,  -- 厚生年金保険料
    EmploymentInsurance DECIMAL(18,2) NOT NULL CONSTRAINT DF_pd_empins DEFAULT 0,-- 雇用保険料
    IncomeTax       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pd_tax DEFAULT 0,      -- 源泉所得税
    ResidentTax     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pd_restax DEFAULT 0,   -- 住民税
    TotalDeduction  DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pd_ded DEFAULT 0,      -- 控除合計
    NetPay          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_pd_net DEFAULT 0,      -- 差引支給額
    Remarks         NVARCHAR(300)  NULL,
    CONSTRAINT PK_t_payroll_detail PRIMARY KEY (PayrollDetailId),
    CONSTRAINT UQ_t_payroll_detail UNIQUE (PayrollId, EmployeeId),
    CONSTRAINT FK_pd_payroll FOREIGN KEY (PayrollId) REFERENCES dbo.t_payroll(PayrollId) ON DELETE CASCADE,
    CONSTRAINT FK_pd_employee FOREIGN KEY (EmployeeId) REFERENCES dbo.m_employee(EmployeeId)
);
GO
CREATE INDEX IX_pd_employee ON dbo.t_payroll_detail (EmployeeId);
GO

/*--- 18-6. 支給控除の明細 ------------------------------------------*/
CREATE TABLE dbo.t_payroll_line (
    PayrollLineId   INT            IDENTITY(1,1) NOT NULL,
    PayrollDetailId INT            NOT NULL,
    PayItemCode     NVARCHAR(20)   NOT NULL,
    Amount          DECIMAL(18,2)  NOT NULL,
    CONSTRAINT PK_t_payroll_line PRIMARY KEY (PayrollLineId),
    CONSTRAINT UQ_t_payroll_line UNIQUE (PayrollDetailId, PayItemCode),
    CONSTRAINT FK_pl_detail FOREIGN KEY (PayrollDetailId) REFERENCES dbo.t_payroll_detail(PayrollDetailId) ON DELETE CASCADE,
    CONSTRAINT FK_pl_item FOREIGN KEY (PayItemCode) REFERENCES dbo.m_pay_item(PayItemCode)
);
GO

/*--- 18-7. 源泉徴収票 ----------------------------------------------
   その年に支給した給与を社員ごとに集計したもの。                       */
CREATE TABLE dbo.t_withholding_slip (
    SlipId          INT            IDENTITY(1,1) NOT NULL,
    TargetYear      INT            NOT NULL,
    EmployeeId      INT            NOT NULL,
    PaymentAmount   DECIMAL(18,2)  NOT NULL,      -- 支払金額 (課税支給額の合計)
    EmploymentDeduction DECIMAL(18,2) NOT NULL,   -- 給与所得控除額
    IncomeAfterDeduction DECIMAL(18,2) NOT NULL,  -- 給与所得控除後の金額
    SocialInsurance DECIMAL(18,2)  NOT NULL,      -- 社会保険料等の金額
    DeductionTotal  DECIMAL(18,2)  NOT NULL,      -- 所得控除の額の合計額
    WithholdingTax  DECIMAL(18,2)  NOT NULL,      -- 源泉徴収税額
    DependentCount  INT            NOT NULL CONSTRAINT DF_ws_dep DEFAULT 0,
    HasSpouse       BIT            NOT NULL CONSTRAINT DF_ws_spouse DEFAULT 0,
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_ws_status DEFAULT N'DRAFT',
    Remarks         NVARCHAR(300)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_ws_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    CONSTRAINT PK_t_withholding_slip PRIMARY KEY (SlipId),
    CONSTRAINT UQ_t_withholding_slip UNIQUE (TargetYear, EmployeeId),
    CONSTRAINT FK_ws_employee FOREIGN KEY (EmployeeId) REFERENCES dbo.m_employee(EmployeeId),
    CONSTRAINT CK_ws_status CHECK (Status IN (N'DRAFT', N'FIXED'))
);
GO

/*====================================================================
 * 19. 人員手配
 *
 * 工事・製造ロット・作業依頼に対して「いつ・誰を・どれだけ」割り当てるかを決める。
 * 同じ人が同じ期間に重複して手配されていないかを確認できるようにする。
 *
 *   手配 : 対象 (工事 / ロット / 作業依頼) × 社員 × 期間 × 稼働率
 *
 * 実際にかかった時間は工数入力 (工事) や工程実績 (製造) で記録するため、
 * ここでは「予定」を扱う。
 *==================================================================*/

/*--- 19-1. 人員手配 ------------------------------------------------
   TargetType : PROJECT = 工事 / LOT = 製造ロット / TASK = 作業依頼
   Status     : PLANNED = 予定 / CONFIRMED = 確定 / DONE = 完了 / CANCELED = 取消 */
CREATE TABLE dbo.t_assignment (
    AssignmentId    INT            IDENTITY(1,1) NOT NULL,
    TargetType      NVARCHAR(10)   NOT NULL,
    TargetId        INT            NOT NULL,
    EmployeeId      INT            NOT NULL,
    RoleName        NVARCHAR(60)   NULL,          -- 現場での役割 (職長・作業員など)
    StartDate       DATE           NOT NULL,
    EndDate         DATE           NOT NULL,
    /* 稼働率 (%)。1 日の何割をこの手配に充てるか。半日なら 50 */
    AllocationRate  INT            NOT NULL CONSTRAINT DF_as_rate DEFAULT 100,
    PlannedHours    DECIMAL(9,2)   NOT NULL CONSTRAINT DF_as_hours DEFAULT 0,    -- 予定工数
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_as_status DEFAULT N'PLANNED',
    Remarks         NVARCHAR(300)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_as_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_as_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_assignment PRIMARY KEY (AssignmentId),
    CONSTRAINT FK_as_employee FOREIGN KEY (EmployeeId) REFERENCES dbo.m_employee(EmployeeId),
    CONSTRAINT CK_as_target CHECK (TargetType IN (N'PROJECT', N'LOT', N'TASK')),
    CONSTRAINT CK_as_status CHECK (Status IN (N'PLANNED', N'CONFIRMED', N'DONE', N'CANCELED')),
    CONSTRAINT CK_as_rate CHECK (AllocationRate BETWEEN 1 AND 100),
    CONSTRAINT CK_as_period CHECK (EndDate >= StartDate)
);
GO
CREATE INDEX IX_as_employee ON dbo.t_assignment (EmployeeId, StartDate, EndDate);
CREATE INDEX IX_as_target ON dbo.t_assignment (TargetType, TargetId);
GO

/*====================================================================
 * 20. BI (予算・管理会計・分析用データ)
 *
 * 帳簿は「いくら使ったか」しか答えないので、
 *   ・予算を入れて実績と比べる
 *   ・費用を変動費と固定費に分けて、限界利益と損益分岐点を出す
 *   ・重い集計は本番と別のデータベースへ写してから行う
 * の 3 つを足す。
 *
 *   予算 (年度 × 部門) ─┬─ 明細 (勘定科目 × 12 か月)
 *                        └─ 実績は v_journal_line_ext から引く
 *
 *   分析用コピー : 接続先を設定で持ち、テーブル単位で写した記録を残す
 *==================================================================*/

/*--- 20-1. 予算 ----------------------------------------------------
   年度 × 部門 で 1 件。部門 '*' は全社共通の予算を表す。
   Status : DRAFT = 編集中 / FIXED = 確定 (以後は編集しない)          */
CREATE TABLE dbo.t_budget (
    BudgetId        INT            IDENTITY(1,1) NOT NULL,
    FiscalYear      INT            NOT NULL,
    DeptCode        NVARCHAR(10)   NOT NULL,
    Title           NVARCHAR(100)  NOT NULL,
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_bg_status DEFAULT N'DRAFT',
    TotalAmount     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_bg_total DEFAULT 0,
    Remarks         NVARCHAR(500)  NULL,
    FixedAt         DATETIME2(0)   NULL,
    FixedByUserId   INT            NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_bg_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_bg_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_budget PRIMARY KEY (BudgetId),
    CONSTRAINT UQ_t_budget UNIQUE (FiscalYear, DeptCode),
    CONSTRAINT FK_bg_year FOREIGN KEY (FiscalYear) REFERENCES dbo.m_fiscal_year(FiscalYear),
    CONSTRAINT FK_bg_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_bg_fixed_by FOREIGN KEY (FixedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_bg_status CHECK (Status IN (N'DRAFT', N'FIXED'))
);
GO

/*--- 20-2. 予算明細 ------------------------------------------------
   勘定科目ごとに 12 か月分を横に持つ。
   月を縦に持つと 1 科目 12 行になり、画面もクエリも扱いにくいため。      */
CREATE TABLE dbo.t_budget_line (
    BudgetLineId    INT            IDENTITY(1,1) NOT NULL,
    BudgetId        INT            NOT NULL,
    AccountCode     NVARCHAR(10)   NOT NULL,
    M01             DECIMAL(18,2)  NOT NULL CONSTRAINT DF_bl_m01 DEFAULT 0,
    M02             DECIMAL(18,2)  NOT NULL CONSTRAINT DF_bl_m02 DEFAULT 0,
    M03             DECIMAL(18,2)  NOT NULL CONSTRAINT DF_bl_m03 DEFAULT 0,
    M04             DECIMAL(18,2)  NOT NULL CONSTRAINT DF_bl_m04 DEFAULT 0,
    M05             DECIMAL(18,2)  NOT NULL CONSTRAINT DF_bl_m05 DEFAULT 0,
    M06             DECIMAL(18,2)  NOT NULL CONSTRAINT DF_bl_m06 DEFAULT 0,
    M07             DECIMAL(18,2)  NOT NULL CONSTRAINT DF_bl_m07 DEFAULT 0,
    M08             DECIMAL(18,2)  NOT NULL CONSTRAINT DF_bl_m08 DEFAULT 0,
    M09             DECIMAL(18,2)  NOT NULL CONSTRAINT DF_bl_m09 DEFAULT 0,
    M10             DECIMAL(18,2)  NOT NULL CONSTRAINT DF_bl_m10 DEFAULT 0,
    M11             DECIMAL(18,2)  NOT NULL CONSTRAINT DF_bl_m11 DEFAULT 0,
    M12             DECIMAL(18,2)  NOT NULL CONSTRAINT DF_bl_m12 DEFAULT 0,
    /* 12 か月の合計。画面と集計を軽くするため保存時に計算して持つ */
    TotalAmount     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_bl_total DEFAULT 0,
    Remarks         NVARCHAR(200)  NULL,
    CONSTRAINT PK_t_budget_line PRIMARY KEY (BudgetLineId),
    CONSTRAINT UQ_t_budget_line UNIQUE (BudgetId, AccountCode),
    CONSTRAINT FK_bl_budget FOREIGN KEY (BudgetId) REFERENCES dbo.t_budget(BudgetId) ON DELETE CASCADE,
    CONSTRAINT FK_bl_account FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode)
);
GO

/*--- 20-3. 分析用データのコピー ------------------------------------
   本番のデータベースで重い集計を回さずに済むよう、
   別のインスタンス (または別のデータベース) へ写した記録を残す。
   Status : RUNNING = 実行中 / SUCCESS = 成功 / FAILED = 失敗          */
CREATE TABLE dbo.t_bi_snapshot (
    SnapshotId      INT            IDENTITY(1,1) NOT NULL,
    StartedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_bs_start DEFAULT SYSDATETIME(),
    FinishedAt      DATETIME2(0)   NULL,
    TargetServer    NVARCHAR(200)  NOT NULL,      -- コピー先のサーバー
    TargetDatabase  NVARCHAR(200)  NOT NULL,      -- コピー先のデータベース
    FiscalYear      INT            NULL,          -- 対象年度 (NULL = 全期間)
    TableCount      INT            NOT NULL CONSTRAINT DF_bs_tables DEFAULT 0,
    RowCountTotal   BIGINT         NOT NULL CONSTRAINT DF_bs_rows DEFAULT 0,
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_bs_status DEFAULT N'RUNNING',
    ErrorMessage    NVARCHAR(1000) NULL,
    CreatedByUserId INT            NOT NULL,
    CONSTRAINT PK_t_bi_snapshot PRIMARY KEY (SnapshotId),
    CONSTRAINT FK_bs_user FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_bs_status CHECK (Status IN (N'RUNNING', N'SUCCESS', N'FAILED'))
);
GO

/*--- 20-4. コピーしたテーブルごとの記録 ----------------------------*/
CREATE TABLE dbo.t_bi_snapshot_table (
    SnapshotTableId INT            IDENTITY(1,1) NOT NULL,
    SnapshotId      INT            NOT NULL,
    TableName       NVARCHAR(128)  NOT NULL,
    RowCountCopied  BIGINT         NOT NULL CONSTRAINT DF_bst_rows DEFAULT 0,
    ElapsedMs       INT            NOT NULL CONSTRAINT DF_bst_ms DEFAULT 0,
    ErrorMessage    NVARCHAR(1000) NULL,
    CONSTRAINT PK_t_bi_snapshot_table PRIMARY KEY (SnapshotTableId),
    CONSTRAINT FK_bst_snapshot FOREIGN KEY (SnapshotId) REFERENCES dbo.t_bi_snapshot(SnapshotId) ON DELETE CASCADE
);
GO
CREATE INDEX IX_bst_snapshot ON dbo.t_bi_snapshot_table (SnapshotId);
GO

/*====================================================================
 * 21. ビュー
 *==================================================================*/

/*--- 21-1. 仕訳明細 (ヘッダ結合済) ---------------------------------*/
CREATE VIEW dbo.v_journal_line_ext
AS
SELECT
    jl.JournalLineId,
    j.JournalId,
    j.JournalNo,
    j.FiscalYear,
    j.PeriodNo,
    j.JournalDate,
    j.JournalType,
    j.Status,
    j.Description        AS JournalDescription,
    jl.[LineNo],
    jl.DrCr,
    jl.AccountCode,
    a.AccountName,
    a.AccountType,
    a.NormalBalance,
    a.StatementType,
    a.BsCategory,
    a.PlCategory,
    a.CostBehavior,
    a.DisplayOrder,
    jl.DeptCode,
    jl.PartnerCode,
    jl.Amount,
    jl.TaxCode,
    jl.TaxAmount,
    jl.Description       AS LineDescription,
    CASE WHEN jl.DrCr = N'D' THEN jl.Amount ELSE 0 END AS DebitAmount,
    CASE WHEN jl.DrCr = N'C' THEN jl.Amount ELSE 0 END AS CreditAmount
FROM dbo.t_journal_line jl
INNER JOIN dbo.t_journal j ON j.JournalId = jl.JournalId
INNER JOIN dbo.m_account a ON a.AccountCode = jl.AccountCode;
GO

/*--- 21-2. 販売見積の粗利 (見積 vs 実績) ----------------------------
   予定 = 販売見積そのもの
   実績 = その見積から展開した請求 (売上) と発注 (原価)
   発注は検収済みのものだけを原価の実績として数える。                   */
CREATE VIEW dbo.v_sales_profit
AS
SELECT
    q.SalesQuotationId,
    q.QuoteNo,
    q.PartnerCode,
    p.PartnerName,
    q.DeptCode,
    q.Title,
    q.QuoteDate,
    q.Status,
    q.NetAmount             AS PlanSalesNet,
    q.CostNetAmount         AS PlanCostNet,
    q.GrossProfit           AS PlanGrossProfit,
    ISNULL(iv.SalesNet, 0)  AS ActualSalesNet,
    ISNULL(po.CostNet, 0)   AS ActualCostNet,
    ISNULL(iv.SalesNet, 0) - ISNULL(po.CostNet, 0) AS ActualGrossProfit,
    ISNULL(iv.InvoiceCount, 0) AS InvoiceCount,
    ISNULL(po.OrderCount, 0)   AS OrderCount
FROM dbo.t_sales_quotation q
INNER JOIN dbo.m_partner p ON p.PartnerCode = q.PartnerCode
OUTER APPLY (
    SELECT SUM(i.NetAmount) AS SalesNet, COUNT(*) AS InvoiceCount
    FROM dbo.t_invoice i
    WHERE i.SalesQuotationId = q.SalesQuotationId
      AND i.Status <> N'CANCELED'
) iv
OUTER APPLY (
    SELECT SUM(o.NetAmount) AS CostNet, COUNT(*) AS OrderCount
    FROM dbo.t_purchase_order o
    WHERE o.SalesQuotationId = q.SalesQuotationId
      AND o.Status = N'RECEIVED'
) po;
GO

/*--- 21-3. 工事の原価と進捗 ----------------------------------------
   予算 (有効な版) / 実際原価 (仕訳の工事別集計) / 工数 / 出来高 を 1 行にまとめる。
   実際原価は、原価を集める勘定科目 (IsProjectCost = 1) への借方計上額とする。 */
CREATE VIEW dbo.v_project_cost
AS
SELECT
    p.ProjectId,
    p.ProjectCode,
    p.ProjectName,
    p.PartnerCode,
    pt.PartnerName,
    p.DeptCode,
    p.Status,
    p.RecognitionMethod,
    p.ContractAmount,
    p.StartDate,
    p.EndDate,
    p.ActualEndDate,
    ISNULL(b.NetAmount, 0)        AS BudgetAmount,
    ISNULL(j.ActualCost, 0)       AS ActualCost,
    ISNULL(l.LaborCost, 0)        AS LaborCost,
    ISNULL(l.LaborHours, 0)       AS LaborHours,
    ISNULL(g.ProgressRate, 0)     AS ProgressRate,
    ISNULL(g.AssessedAmount, 0)   AS AssessedAmount,
    ISNULL(r.RecognizedRevenue, 0) AS RecognizedRevenue,
    ISNULL(r.RecognizedCost, 0)   AS RecognizedCost
FROM dbo.m_project p
INNER JOIN dbo.m_partner pt ON pt.PartnerCode = p.PartnerCode
OUTER APPLY (
    SELECT TOP 1 NetAmount FROM dbo.t_project_budget
    WHERE ProjectId = p.ProjectId AND IsCurrent = 1
) b
OUTER APPLY (
    SELECT SUM(CASE WHEN jl.DrCr = N'D' THEN jl.Amount ELSE -jl.Amount END) AS ActualCost
    FROM dbo.t_journal_line jl
    INNER JOIN dbo.t_journal jn ON jn.JournalId = jl.JournalId
    INNER JOIN dbo.m_account a ON a.AccountCode = jl.AccountCode
    WHERE jl.ProjectId = p.ProjectId
      AND jn.Status = N'POSTED'
      AND a.IsProjectCost = 1
) j
OUTER APPLY (
    SELECT SUM(Amount) AS LaborCost, SUM(Hours) AS LaborHours
    FROM dbo.t_project_labor WHERE ProjectId = p.ProjectId
) l
OUTER APPLY (
    SELECT TOP 1 ProgressRate, AssessedAmount
    FROM dbo.t_project_progress
    WHERE ProjectId = p.ProjectId AND Status = N'FIXED'
    ORDER BY PeriodYm DESC
) g
OUTER APPLY (
    SELECT SUM(RevenueAmount) AS RecognizedRevenue, SUM(CostAmount) AS RecognizedCost
    FROM dbo.t_project_revenue
    WHERE ProjectId = p.ProjectId AND Status = N'POSTED'
) r;
GO

PRINT N'01_schema.sql : 完了';
GO
