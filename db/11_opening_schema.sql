/* ==================================================================
   11. 導入開始前の残高登録

   前のシステムから移ってくるとき、途中から使い始めることになる。
   そのとき「使い始める日の朝の残高」を入れておかないと、
   試算表も債権債務の一覧も、移行後に起きたぶんしか出ない。

   科目 × 部門の残高は、もともと t_opening_balance が持っている。
   ただしそれだけでは足りない。

     ・売掛金 1,000 万円、とだけ入れても、誰にいくら請求中なのかが分からない
     ・在庫 500 万円、とだけ入れても、何がいくつあるのかが分からない
     ・手形 300 万円、とだけ入れても、いつ期日が来るのかが分からない
     ・進行中の工事は、受注額・実行予算・累計原価・出来高が揃って初めて
       次の月の原価管理と出来高査定が動く
     ・仕掛のロットは、材料費・労務費・経費の内訳が無いと完成時の原価が出ない

   そこで、科目残高の下に補助明細を置く。

     t_opening_batch    登録 1 回ぶん (基準日・状態)
     t_opening_account  科目 × 部門の残高 (確定時に t_opening_balance へ反映)
     t_opening_ar       売掛金の取引先別明細
     t_opening_ap       買掛金の取引先別明細
     t_opening_stock    在庫の品目別明細
     t_opening_note     手形・でんさいの証書別明細
     t_opening_project  進行中の工事
     t_opening_lot      仕掛の製造ロット

   科目残高を t_opening_balance に直接書かず、いったん
   t_opening_account に持つ理由
     確定するまで何度でも直せるようにするため。
     t_opening_balance は試算表がそのまま読む表なので、
     途中の値が見えてしまうと、作業中の数字で試算表が出る。
     確定したときにだけ、まとめて反映する。

   このファイルは何度流しても安全にしてある。
   ================================================================== */

USE [ExpenseAccountingDb];
GO

SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

/* 列名の [LineNo] を角かっこで囲んでいるのは、LINENO が T-SQL の予約語だから。
   囲まないと「'LineNo' 付近に不適切な構文があります」で落ちる。
   既存の明細テーブルも同じ書き方にしてある。 */

/*--- 11-1. 登録 1 回ぶん -------------------------------------------*/

IF OBJECT_ID('dbo.t_opening_batch', 'U') IS NULL
CREATE TABLE dbo.t_opening_batch (
    OpeningId       INT            IDENTITY(1,1) NOT NULL,
    OpeningNo       NVARCHAR(20)   NOT NULL,
    Title           NVARCHAR(120)  NOT NULL,

    /* 何年度の期首残高か。t_opening_balance と揃える */
    FiscalYear      INT            NOT NULL,
    /* 残高の基準日。ふつうは使い始める日の前日 */
    OpeningDate     DATE           NOT NULL,

    /* DRAFT 作成中 / FIXED 確定 (確定すると試算表に出る) */
    Status          NVARCHAR(20)   NOT NULL CONSTRAINT DF_opb_sts DEFAULT (N'DRAFT'),
    FixedAt         DATETIME2(0)   NULL,
    FixedByUserId   INT            NULL,

    Remarks         NVARCHAR(400)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_opb_cre DEFAULT (SYSDATETIME()),
    CreatedByUserId INT            NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_opb_upd DEFAULT (SYSDATETIME()),
    RowVer          ROWVERSION     NOT NULL,

    CONSTRAINT PK_t_opening_batch PRIMARY KEY (OpeningId),
    CONSTRAINT UQ_t_opening_batch_no UNIQUE (OpeningNo),
    CONSTRAINT FK_opb_fixed FOREIGN KEY (FixedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_opb_user  FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId)
);
GO

/* 同じ年度で確定したものが 2 つあると、どちらが期首残高か決まらない。
   作成中 (DRAFT) は何本あってもよい */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UQ_opb_fixed_year')
CREATE UNIQUE INDEX UQ_opb_fixed_year ON dbo.t_opening_batch (FiscalYear)
    WHERE Status = N'FIXED';
GO

/*--- 11-2. 科目 × 部門の残高 ---------------------------------------*/

IF OBJECT_ID('dbo.t_opening_account', 'U') IS NULL
CREATE TABLE dbo.t_opening_account (
    LineId          INT            IDENTITY(1,1) NOT NULL,
    OpeningId       INT            NOT NULL,
    [LineNo]        INT            NOT NULL,

    AccountCode     NVARCHAR(10)   NOT NULL,
    DeptCode        NVARCHAR(10)   NOT NULL,

    DebitAmount     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_opa_dr DEFAULT (0),
    CreditAmount    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_opa_cr DEFAULT (0),

    Remarks         NVARCHAR(200)  NULL,

    CONSTRAINT PK_t_opening_account PRIMARY KEY (LineId),
    CONSTRAINT UQ_t_opening_account_key UNIQUE (OpeningId, AccountCode, DeptCode),
    CONSTRAINT FK_opa_batch FOREIGN KEY (OpeningId)
        REFERENCES dbo.t_opening_batch(OpeningId) ON DELETE CASCADE,
    CONSTRAINT FK_opa_acct FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_opa_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode)
);
GO

/*--- 11-3. 売掛金の取引先別明細 ------------------------------------*/

IF OBJECT_ID('dbo.t_opening_ar', 'U') IS NULL
CREATE TABLE dbo.t_opening_ar (
    LineId          INT            IDENTITY(1,1) NOT NULL,
    OpeningId       INT            NOT NULL,
    [LineNo]        INT            NOT NULL,

    PartnerCode     NVARCHAR(10)   NOT NULL,
    /* 前のシステムでの請求番号。入金の消込で突き合わせる手がかりになる */
    InvoiceNo       NVARCHAR(40)   NULL,
    InvoiceDate     DATE           NULL,
    DueDate         DATE           NULL,

    AccountCode     NVARCHAR(10)   NOT NULL CONSTRAINT DF_oar_acc DEFAULT (N'1140'),
    DeptCode        NVARCHAR(10)   NOT NULL,
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_oar_amt DEFAULT (0),

    Remarks         NVARCHAR(200)  NULL,

    CONSTRAINT PK_t_opening_ar PRIMARY KEY (LineId),
    CONSTRAINT FK_oar_batch FOREIGN KEY (OpeningId)
        REFERENCES dbo.t_opening_batch(OpeningId) ON DELETE CASCADE,
    CONSTRAINT FK_oar_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_oar_acct FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_oar_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_oar_batch')
CREATE INDEX IX_oar_batch ON dbo.t_opening_ar (OpeningId, [LineNo]);
GO

/*--- 11-4. 買掛金の取引先別明細 ------------------------------------*/

IF OBJECT_ID('dbo.t_opening_ap', 'U') IS NULL
CREATE TABLE dbo.t_opening_ap (
    LineId          INT            IDENTITY(1,1) NOT NULL,
    OpeningId       INT            NOT NULL,
    [LineNo]        INT            NOT NULL,

    PartnerCode     NVARCHAR(10)   NOT NULL,
    BillNo          NVARCHAR(40)   NULL,
    BillDate        DATE           NULL,
    DueDate         DATE           NULL,

    AccountCode     NVARCHAR(10)   NOT NULL CONSTRAINT DF_oap_acc DEFAULT (N'2110'),
    DeptCode        NVARCHAR(10)   NOT NULL,
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_oap_amt DEFAULT (0),

    Remarks         NVARCHAR(200)  NULL,

    CONSTRAINT PK_t_opening_ap PRIMARY KEY (LineId),
    CONSTRAINT FK_oap_batch FOREIGN KEY (OpeningId)
        REFERENCES dbo.t_opening_batch(OpeningId) ON DELETE CASCADE,
    CONSTRAINT FK_oap_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_oap_acct FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_oap_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_oap_batch')
CREATE INDEX IX_oap_batch ON dbo.t_opening_ap (OpeningId, [LineNo]);
GO

/*--- 11-5. 在庫の品目別明細 ----------------------------------------*/

IF OBJECT_ID('dbo.t_opening_stock', 'U') IS NULL
CREATE TABLE dbo.t_opening_stock (
    LineId          INT            IDENTITY(1,1) NOT NULL,
    OpeningId       INT            NOT NULL,
    [LineNo]        INT            NOT NULL,

    ProductCode     NVARCHAR(20)   NOT NULL,
    /* 在庫の状態 (材料・仕掛品・半製品・製品)。t_inventory と同じ値を使う */
    StockState      NVARCHAR(12)   NOT NULL CONSTRAINT DF_ost_sta DEFAULT (N'FINISHED'),
    /* 店舗にある在庫はここに店舗コードを入れる。空なら本部 (倉庫) */
    StoreCode       NVARCHAR(20)   NULL,

    Quantity        DECIMAL(18,3)  NOT NULL CONSTRAINT DF_ost_qty DEFAULT (0),
    UnitCost        DECIMAL(18,4)  NOT NULL CONSTRAINT DF_ost_cst DEFAULT (0),
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ost_amt DEFAULT (0),

    AccountCode     NVARCHAR(10)   NOT NULL CONSTRAINT DF_ost_acc DEFAULT (N'1350'),
    DeptCode        NVARCHAR(10)   NOT NULL,
    Remarks         NVARCHAR(200)  NULL,

    CONSTRAINT PK_t_opening_stock PRIMARY KEY (LineId),
    CONSTRAINT FK_ost_batch FOREIGN KEY (OpeningId)
        REFERENCES dbo.t_opening_batch(OpeningId) ON DELETE CASCADE,
    CONSTRAINT FK_ost_prod  FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode),
    CONSTRAINT FK_ost_store FOREIGN KEY (StoreCode) REFERENCES dbo.m_store(StoreCode),
    CONSTRAINT FK_ost_acct FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_ost_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ost_batch')
CREATE INDEX IX_ost_batch ON dbo.t_opening_stock (OpeningId, [LineNo]);
GO

/*--- 11-6. 手形・でんさいの証書別明細 ------------------------------*/

IF OBJECT_ID('dbo.t_opening_note', 'U') IS NULL
CREATE TABLE dbo.t_opening_note (
    LineId          INT            IDENTITY(1,1) NOT NULL,
    OpeningId       INT            NOT NULL,
    [LineNo]        INT            NOT NULL,

    /* RECEIVE 受取 (債権) / PAY 支払 (債務) */
    NoteDirection   NVARCHAR(10)   NOT NULL CONSTRAINT DF_ont_dir DEFAULT (N'RECEIVE'),
    /* PROMISSORY 約束手形 / CHECK 小切手 / DENSAI 電子記録債権 */
    NoteType        NVARCHAR(20)   NOT NULL CONSTRAINT DF_ont_typ DEFAULT (N'PROMISSORY'),

    NoteNo          NVARCHAR(40)   NOT NULL,
    PartnerCode     NVARCHAR(10)   NOT NULL,
    IssueDate       DATE           NULL,
    /* 期日。資金繰り表がここを読むので、入れないと移行後の見通しが立たない */
    DueDate         DATE           NOT NULL,
    BankName        NVARCHAR(80)   NULL,

    AccountCode     NVARCHAR(10)   NOT NULL CONSTRAINT DF_ont_acc DEFAULT (N'1145'),
    DeptCode        NVARCHAR(10)   NOT NULL,
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ont_amt DEFAULT (0),

    Remarks         NVARCHAR(200)  NULL,

    CONSTRAINT PK_t_opening_note PRIMARY KEY (LineId),
    CONSTRAINT FK_ont_batch FOREIGN KEY (OpeningId)
        REFERENCES dbo.t_opening_batch(OpeningId) ON DELETE CASCADE,
    CONSTRAINT FK_ont_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_ont_acct FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_ont_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ont_batch')
CREATE INDEX IX_ont_batch ON dbo.t_opening_note (OpeningId, [LineNo]);
GO

/*--- 11-7. 進行中の工事 --------------------------------------------
   工事は 1 本が何か月も続く。途中から使い始めると、
   「いくらで請け、いくらの予算で、いまいくら使っていて、いくら出来高を上げたか」
   の 4 つが揃っていないと、その月の原価管理も出来高査定も動かない。 */

IF OBJECT_ID('dbo.t_opening_project', 'U') IS NULL
CREATE TABLE dbo.t_opening_project (
    LineId          INT            IDENTITY(1,1) NOT NULL,
    OpeningId       INT            NOT NULL,
    [LineNo]        INT            NOT NULL,

    ProjectCode     NVARCHAR(40)   NOT NULL,
    ProjectName     NVARCHAR(200)  NOT NULL,
    PartnerCode     NVARCHAR(10)   NULL,
    ConstTypeCode   NVARCHAR(4)   NULL,

    StartDate       DATE           NULL,
    EndDate         DATE           NULL,

    /* 受注金額 */
    ContractAmount  DECIMAL(18,2)  NOT NULL CONSTRAINT DF_opj_con DEFAULT (0),
    /* 実行予算 (総原価の見込み) */
    BudgetAmount    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_opj_bud DEFAULT (0),
    /* 基準日までに使った原価の累計 = 未成工事支出金の残高 */
    CostToDate      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_opj_cst DEFAULT (0),
    /* 基準日までに計上した出来高 (完成工事高) の累計 */
    ProgressAmount  DECIMAL(18,2)  NOT NULL CONSTRAINT DF_opj_prg DEFAULT (0),
    /* うち請求済みの額。差額が未請求の出来高になる */
    BilledAmount    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_opj_bil DEFAULT (0),

    AccountCode     NVARCHAR(10)   NOT NULL CONSTRAINT DF_opj_acc DEFAULT (N'1310'),
    DeptCode        NVARCHAR(10)   NOT NULL,
    Remarks         NVARCHAR(200)  NULL,

    CONSTRAINT PK_t_opening_project PRIMARY KEY (LineId),
    CONSTRAINT UQ_t_opening_project_code UNIQUE (OpeningId, ProjectCode),
    CONSTRAINT FK_opj_batch FOREIGN KEY (OpeningId)
        REFERENCES dbo.t_opening_batch(OpeningId) ON DELETE CASCADE,
    CONSTRAINT FK_opj_acct FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_opj_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode)
);
GO

/*--- 11-8. 仕掛の製造ロット ----------------------------------------*/

IF OBJECT_ID('dbo.t_opening_lot', 'U') IS NULL
CREATE TABLE dbo.t_opening_lot (
    LineId          INT            IDENTITY(1,1) NOT NULL,
    OpeningId       INT            NOT NULL,
    [LineNo]        INT            NOT NULL,

    LotNo           NVARCHAR(20)   NOT NULL,
    ProductCode     NVARCHAR(20)   NOT NULL,

    PlannedQty      DECIMAL(18,3)  NOT NULL CONSTRAINT DF_olt_pqt DEFAULT (0),
    CompletedQty    DECIMAL(18,3)  NOT NULL CONSTRAINT DF_olt_cqt DEFAULT (0),

    /* 内訳が無いと完成したときの原価が作れない。3 つに分けて持つ */
    MaterialCost    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_olt_mat DEFAULT (0),
    LaborCost       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_olt_lab DEFAULT (0),
    OverheadCost    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_olt_ovh DEFAULT (0),

    StartDate       DATE           NULL,
    PlanDate        DATE           NULL,

    AccountCode     NVARCHAR(10)   NOT NULL CONSTRAINT DF_olt_acc DEFAULT (N'1330'),
    DeptCode        NVARCHAR(10)   NOT NULL,
    Remarks         NVARCHAR(200)  NULL,

    CONSTRAINT PK_t_opening_lot PRIMARY KEY (LineId),
    CONSTRAINT UQ_t_opening_lot_no UNIQUE (OpeningId, LotNo),
    CONSTRAINT FK_olt_batch FOREIGN KEY (OpeningId)
        REFERENCES dbo.t_opening_batch(OpeningId) ON DELETE CASCADE,
    CONSTRAINT FK_olt_prod FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode),
    CONSTRAINT FK_olt_acct FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_olt_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode)
);
GO

/*--- 11-9. 機能 ----------------------------------------------------*/

IF NOT EXISTS (SELECT 1 FROM dbo.m_feature WHERE FeatureKey = N'acc.opening')
INSERT INTO dbo.m_feature
 (FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType, DisplayOrder)
VALUES (N'acc.opening', N'導入残高登録', N'会計',
        N'使い始める前の残高を入れる。科目 × 部門の残高と、売掛・買掛・在庫・手形・工事・仕掛の補助明細を突き合わせて確定する',
        N'ADMIN,ACCOUNTING', NULL, 59);
GO

/*--- 11-10. 設定 ---------------------------------------------------*/

IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'OPENING_TOLERANCE')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'OPENING_TOLERANCE', N'0', N'科目残高と補助明細の差として許す金額 (円)');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'OPENING_STRICT')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'OPENING_STRICT', N'1', N'補助明細と科目残高が合わないと確定させない (1=させない / 0=注意だけ)');
GO
