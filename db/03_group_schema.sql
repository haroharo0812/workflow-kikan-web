/**********************************************************************
 * ワークフロー型基幹システム
 * 03_group_schema.sql : 連結決算
 *
 * 各社のデータベースに同じ形で作るが、実際に使うのは親会社だけ。
 * 子会社では空のまま残る。
 *
 * 各社の残高はアプリケーション側が会社ごとの接続で読み出し、
 * t_consol_balance へ写す。データベースをまたぐ SQL は使わないため、
 * 会社ごとに SQL Server のインスタンスが違っていても動作する。
 **********************************************************************/

SET NOCOUNT ON;
GO

USE [ExpenseAccountingDb];
GO

/* フィルター付きの索引 (WHERE の付いた UNIQUE INDEX) を作るには
   この 2 つが ON である必要がある。sqlcmd で流すと OFF で入ってくる。 */
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

/*--------------------------------------------------------------------
 * 既存オブジェクトの削除 (再作成用)
 * 外部キーは 01_schema.sql の冒頭で一括して外れている。
 *------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.t_consol_interco', 'U')    IS NOT NULL DROP TABLE dbo.t_consol_interco;
IF OBJECT_ID(N'dbo.t_consol_elim_line', 'U')  IS NOT NULL DROP TABLE dbo.t_consol_elim_line;
IF OBJECT_ID(N'dbo.t_consol_elimination', 'U') IS NOT NULL DROP TABLE dbo.t_consol_elimination;
IF OBJECT_ID(N'dbo.t_consol_balance', 'U')    IS NOT NULL DROP TABLE dbo.t_consol_balance;
IF OBJECT_ID(N'dbo.t_consol_company', 'U')    IS NOT NULL DROP TABLE dbo.t_consol_company;
IF OBJECT_ID(N'dbo.t_consolidation', 'U')     IS NOT NULL DROP TABLE dbo.t_consolidation;
IF OBJECT_ID(N'dbo.m_consol_mapping', 'U')    IS NOT NULL DROP TABLE dbo.m_consol_mapping;
IF OBJECT_ID(N'dbo.m_consol_account', 'U')    IS NOT NULL DROP TABLE dbo.m_consol_account;
GO

/*====================================================================
 * 20. 連結科目
 *
 * 各社の勘定科目はそれぞれ独自に増えうるので、連結では
 * 「連結科目」という共通の器へ寄せてから合算する。
 *==================================================================*/
CREATE TABLE dbo.m_consol_account (
    ConsolAccountCode NVARCHAR(10) NOT NULL,
    ConsolAccountName NVARCHAR(60) NOT NULL,
    /* BS = 貸借対照表 / PL = 損益計算書 */
    StatementType   NVARCHAR(2)    NOT NULL,
    /* ASSET 資産 / LIABILITY 負債 / EQUITY 純資産 / REVENUE 収益 / EXPENSE 費用 */
    AccountType     NVARCHAR(12)   NOT NULL,
    /* 表示上の大分類 (流動資産・固定資産・売上高 など) */
    SectionName     NVARCHAR(40)   NOT NULL,
    /* 借方が増加なら D、貸方が増加なら C */
    NormalBalance   CHAR(1)        NOT NULL,
    /* 非支配株主持分・のれん など、消去仕訳だけで動く科目は 1 */
    IsEliminationOnly BIT          NOT NULL CONSTRAINT DF_ca_elim DEFAULT 0,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_ca_order DEFAULT 100,
    IsActive        BIT            NOT NULL CONSTRAINT DF_ca_active DEFAULT 1,
    CONSTRAINT PK_m_consol_account PRIMARY KEY (ConsolAccountCode),
    CONSTRAINT CK_ca_stmt CHECK (StatementType IN (N'BS', N'PL')),
    CONSTRAINT CK_ca_type CHECK (AccountType IN (N'ASSET', N'LIABILITY', N'EQUITY', N'REVENUE', N'EXPENSE')),
    CONSTRAINT CK_ca_normal CHECK (NormalBalance IN ('D', 'C'))
);
GO

/*--- 20-2. 各社科目 → 連結科目の対応 --------------------------------
   CompanyCode が NULL の行は「どの会社にも当てはまる既定の対応」。
   会社固有の対応があればそちらが優先される。                       */
CREATE TABLE dbo.m_consol_mapping (
    ConsolMappingId INT            IDENTITY(1,1) NOT NULL,
    CompanyCode     NVARCHAR(10)   NULL,
    AccountCode     NVARCHAR(10)   NOT NULL,      -- 各社の勘定科目コード
    ConsolAccountCode NVARCHAR(10) NOT NULL,
    Remarks         NVARCHAR(200)  NULL,
    CONSTRAINT PK_m_consol_mapping PRIMARY KEY (ConsolMappingId),
    CONSTRAINT FK_cm_consol FOREIGN KEY (ConsolAccountCode) REFERENCES dbo.m_consol_account(ConsolAccountCode)
);
GO
CREATE UNIQUE INDEX UQ_cm_default ON dbo.m_consol_mapping (AccountCode) WHERE CompanyCode IS NULL;
CREATE UNIQUE INDEX UQ_cm_company ON dbo.m_consol_mapping (CompanyCode, AccountCode) WHERE CompanyCode IS NOT NULL;
GO

/*====================================================================
 * 21. 連結パッケージ
 *
 * Status : DRAFT     = 作成中
 *          IMPORTED  = 各社の残高を取り込んだ
 *          ELIMINATED= 消去仕訳まで入れた
 *          FIXED     = 確定
 *==================================================================*/
CREATE TABLE dbo.t_consolidation (
    ConsolidationId INT            IDENTITY(1,1) NOT NULL,
    ConsolNo        NVARCHAR(20)   NOT NULL,      -- CNS-yyyyMM-0001
    FiscalYear      INT            NOT NULL,
    PeriodNo        INT            NOT NULL,      -- 13 = 年度末
    Title           NVARCHAR(120)  NOT NULL,
    BaseDate        DATE           NOT NULL,      -- 連結決算日
    Status          NVARCHAR(12)   NOT NULL CONSTRAINT DF_cn_status DEFAULT N'DRAFT',
    ImportedAt      DATETIME2(0)   NULL,
    FixedAt         DATETIME2(0)   NULL,
    FixedByUserId   INT            NULL,
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_cn_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_cn_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_consolidation PRIMARY KEY (ConsolidationId),
    CONSTRAINT UQ_t_consolidation_no UNIQUE (ConsolNo),
    CONSTRAINT UQ_t_consolidation_period UNIQUE (FiscalYear, PeriodNo),
    CONSTRAINT FK_cn_fixed_by FOREIGN KEY (FixedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_cn_created_by FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_cn_status CHECK (Status IN (N'DRAFT', N'IMPORTED', N'ELIMINATED', N'FIXED')),
    CONSTRAINT CK_cn_period CHECK (PeriodNo BETWEEN 1 AND 13)
);
GO

/*--- 21-2. 連結対象会社 ---------------------------------------------
   統制データベースの m_company から写し取る。
   連結時点の持株比率を残しておきたいため、パッケージごとに保持する。 */
CREATE TABLE dbo.t_consol_company (
    ConsolCompanyId INT            IDENTITY(1,1) NOT NULL,
    ConsolidationId INT            NOT NULL,
    CompanyCode     NVARCHAR(10)   NOT NULL,
    CompanyName     NVARCHAR(120)  NOT NULL,
    IsParent        BIT            NOT NULL CONSTRAINT DF_cc2_parent DEFAULT 0,
    OwnershipRatio  DECIMAL(7,4)   NOT NULL CONSTRAINT DF_cc2_own DEFAULT 100,
    ConsolidationScope NVARCHAR(10) NOT NULL CONSTRAINT DF_cc2_scope DEFAULT N'FULL',
    /* 取込の状況 : PENDING / IMPORTING / DONE / FAILED */
    ImportStatus    NVARCHAR(10)   NOT NULL CONSTRAINT DF_cc2_st DEFAULT N'PENDING',
    ImportedAt      DATETIME2(0)   NULL,
    AccountCount    INT            NOT NULL CONSTRAINT DF_cc2_acc DEFAULT 0,
    TotalDebit      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_cc2_dr DEFAULT 0,
    TotalCredit     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_cc2_cr DEFAULT 0,
    ErrorMessage    NVARCHAR(500)  NULL,
    CONSTRAINT PK_t_consol_company PRIMARY KEY (ConsolCompanyId),
    CONSTRAINT UQ_t_consol_company UNIQUE (ConsolidationId, CompanyCode),
    CONSTRAINT FK_cc2_consol FOREIGN KEY (ConsolidationId) REFERENCES dbo.t_consolidation(ConsolidationId) ON DELETE CASCADE,
    CONSTRAINT CK_cc2_st CHECK (ImportStatus IN (N'PENDING', N'IMPORTING', N'DONE', N'FAILED')),
    CONSTRAINT CK_cc2_scope CHECK (ConsolidationScope IN (N'FULL', N'EQUITY', N'NONE'))
);
GO

/*--- 21-3. 取り込んだ各社の残高 -------------------------------------
   各社の試算表を、連結科目に寄せた形で 1 行 1 科目として持つ。     */
CREATE TABLE dbo.t_consol_balance (
    ConsolBalanceId INT            IDENTITY(1,1) NOT NULL,
    ConsolidationId INT            NOT NULL,
    CompanyCode     NVARCHAR(10)   NOT NULL,
    ConsolAccountCode NVARCHAR(10) NOT NULL,
    SourceAccountCode NVARCHAR(10) NULL,          -- 取込元の各社科目 (参考)
    DeptCode        NVARCHAR(10)   NULL,          -- 統合 BI 用。連結合算では使わない
    DebitAmount     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_cb_dr DEFAULT 0,
    CreditAmount    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_cb_cr DEFAULT 0,
    Balance         DECIMAL(18,2)  NOT NULL CONSTRAINT DF_cb_bal DEFAULT 0,   -- 正常残高側を正とした金額
    CONSTRAINT PK_t_consol_balance PRIMARY KEY (ConsolBalanceId),
    CONSTRAINT FK_cb_consol FOREIGN KEY (ConsolidationId) REFERENCES dbo.t_consolidation(ConsolidationId) ON DELETE CASCADE,
    CONSTRAINT FK_cb_account FOREIGN KEY (ConsolAccountCode) REFERENCES dbo.m_consol_account(ConsolAccountCode)
);
GO
CREATE INDEX IX_cb_key ON dbo.t_consol_balance (ConsolidationId, CompanyCode, ConsolAccountCode);
GO

/*====================================================================
 * 22. 消去仕訳
 *
 * ElimType : CAPITAL   = 投資と資本の消去 (のれん・非支配株主持分)
 *            INTERCO   = 内部取引高の消去 (売上と仕入)
 *            RECEIVABLE= 内部債権債務の消去
 *            UNREALIZED= 未実現利益の消去
 *            DIVIDEND  = 受取配当金の消去
 *            OTHER     = その他 (手入力)
 *==================================================================*/
CREATE TABLE dbo.t_consol_elimination (
    ElimId          INT            IDENTITY(1,1) NOT NULL,
    ConsolidationId INT            NOT NULL,
    ElimNo          INT            NOT NULL,      -- パッケージ内の通し番号
    ElimType        NVARCHAR(12)   NOT NULL,
    Description     NVARCHAR(200)  NOT NULL,
    /* 自動生成したものは 1。手で直すと 0 になる */
    IsAuto          BIT            NOT NULL CONSTRAINT DF_ce_auto DEFAULT 0,
    CompanyCodeA    NVARCHAR(10)   NULL,          -- 相殺した相手 (参考)
    CompanyCodeB    NVARCHAR(10)   NULL,
    TotalDebit      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ce_dr DEFAULT 0,
    TotalCredit     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ce_cr DEFAULT 0,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_ce_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    CONSTRAINT PK_t_consol_elimination PRIMARY KEY (ElimId),
    CONSTRAINT UQ_t_consol_elimination UNIQUE (ConsolidationId, ElimNo),
    CONSTRAINT FK_ce_consol FOREIGN KEY (ConsolidationId) REFERENCES dbo.t_consolidation(ConsolidationId) ON DELETE CASCADE,
    CONSTRAINT CK_ce_type CHECK (ElimType IN (N'CAPITAL', N'INTERCO', N'RECEIVABLE', N'UNREALIZED', N'DIVIDEND', N'OTHER'))
);
GO

CREATE TABLE dbo.t_consol_elim_line (
    ElimLineId      INT            IDENTITY(1,1) NOT NULL,
    ElimId          INT            NOT NULL,
    [LineNo]        INT            NOT NULL,
    DrCr            CHAR(1)        NOT NULL,
    ConsolAccountCode NVARCHAR(10) NOT NULL,
    Amount          DECIMAL(18,2)  NOT NULL,
    Description     NVARCHAR(200)  NULL,
    CONSTRAINT PK_t_consol_elim_line PRIMARY KEY (ElimLineId),
    CONSTRAINT UQ_t_consol_elim_line UNIQUE (ElimId, [LineNo]),
    CONSTRAINT FK_cel_elim FOREIGN KEY (ElimId) REFERENCES dbo.t_consol_elimination(ElimId) ON DELETE CASCADE,
    CONSTRAINT FK_cel_account FOREIGN KEY (ConsolAccountCode) REFERENCES dbo.m_consol_account(ConsolAccountCode),
    CONSTRAINT CK_cel_drcr CHECK (DrCr IN ('D', 'C')),
    CONSTRAINT CK_cel_amount CHECK (Amount >= 0)
);
GO

/*--- 22-3. 内部取引の照合 -------------------------------------------
   各社の仕訳のうち、取引先がグループ会社であるものを集めて
   「A 社から見た B 社」と「B 社から見た A 社」を突き合わせる。
   差額があれば消去する前に調べる必要がある。                       */
CREATE TABLE dbo.t_consol_interco (
    IntercoId       INT            IDENTITY(1,1) NOT NULL,
    ConsolidationId INT            NOT NULL,
    /* 計上した会社と、その相手として書かれている会社 */
    CompanyCode     NVARCHAR(10)   NOT NULL,
    CounterCompanyCode NVARCHAR(10) NOT NULL,
    /* SALES = 売上/仕入 / RECEIVABLE = 債権債務 / DIVIDEND = 配当 */
    IntercoType     NVARCHAR(12)   NOT NULL,
    ConsolAccountCode NVARCHAR(10) NOT NULL,
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ci_amt DEFAULT 0,
    /* 相手側が計上していた金額。差額があれば要調査 */
    CounterAmount   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ci_camt DEFAULT 0,
    Difference      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ci_diff DEFAULT 0,
    IsEliminated    BIT            NOT NULL CONSTRAINT DF_ci_elim DEFAULT 0,
    Remarks         NVARCHAR(300)  NULL,
    CONSTRAINT PK_t_consol_interco PRIMARY KEY (IntercoId),
    CONSTRAINT FK_ci_consol FOREIGN KEY (ConsolidationId) REFERENCES dbo.t_consolidation(ConsolidationId) ON DELETE CASCADE,
    CONSTRAINT CK_ci_type CHECK (IntercoType IN (N'SALES', N'RECEIVABLE', N'DIVIDEND'))
);
GO
CREATE INDEX IX_ci_key ON dbo.t_consol_interco (ConsolidationId, CompanyCode, CounterCompanyCode);
GO

/*====================================================================
 * 23. 既存マスタへの追加
 *==================================================================*/

/*--- 取引先がグループ会社かどうか ------------------------------------
   内部取引の抽出に使う。統制データベースの会社コードを入れる。     */
IF COL_LENGTH(N'dbo.m_partner', N'GroupCompanyCode') IS NULL
    ALTER TABLE dbo.m_partner ADD GroupCompanyCode NVARCHAR(10) NULL;
GO

/*--- 親会社だけに出す機能かどうか ------------------------------------*/
IF COL_LENGTH(N'dbo.m_feature', N'ParentOnly') IS NULL
    ALTER TABLE dbo.m_feature ADD ParentOnly BIT NOT NULL CONSTRAINT DF_ft_parentonly DEFAULT 0;
GO

PRINT N'03_group_schema.sql : 連結決算のテーブルを作成しました。';
GO
