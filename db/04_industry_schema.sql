/**********************************************************************
 * ワークフロー型基幹システム
 * 04_industry_schema.sql : 工事 (経営事項審査・積算・発注/請書) と
 *                          製造 (工場型生産管理) の追加テーブル
 **********************************************************************/

SET NOCOUNT ON;
GO

USE [ExpenseAccountingDb];
GO

/*--------------------------------------------------------------------
 * 既存オブジェクトの削除 (再作成用)
 *------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.t_workcenter_load', 'U')     IS NOT NULL DROP TABLE dbo.t_workcenter_load;
IF OBJECT_ID(N'dbo.t_subcontract_line', 'U')    IS NOT NULL DROP TABLE dbo.t_subcontract_line;
IF OBJECT_ID(N'dbo.t_subcontract_order', 'U')   IS NOT NULL DROP TABLE dbo.t_subcontract_order;
IF OBJECT_ID(N'dbo.t_mrp_result', 'U')          IS NOT NULL DROP TABLE dbo.t_mrp_result;
IF OBJECT_ID(N'dbo.t_mrp_run', 'U')             IS NOT NULL DROP TABLE dbo.t_mrp_run;
IF OBJECT_ID(N'dbo.t_production_plan_line', 'U') IS NOT NULL DROP TABLE dbo.t_production_plan_line;
IF OBJECT_ID(N'dbo.t_production_plan', 'U')     IS NOT NULL DROP TABLE dbo.t_production_plan;
IF OBJECT_ID(N'dbo.m_workcenter', 'U')          IS NOT NULL DROP TABLE dbo.m_workcenter;

IF OBJECT_ID(N'dbo.t_order_acceptance', 'U')    IS NOT NULL DROP TABLE dbo.t_order_acceptance;

IF OBJECT_ID(N'dbo.t_estimate_line', 'U')       IS NOT NULL DROP TABLE dbo.t_estimate_line;
IF OBJECT_ID(N'dbo.t_estimate', 'U')            IS NOT NULL DROP TABLE dbo.t_estimate;
IF OBJECT_ID(N'dbo.m_composite_line', 'U')      IS NOT NULL DROP TABLE dbo.m_composite_line;
IF OBJECT_ID(N'dbo.m_composite_price', 'U')     IS NOT NULL DROP TABLE dbo.m_composite_price;
IF OBJECT_ID(N'dbo.m_unit_price', 'U')          IS NOT NULL DROP TABLE dbo.m_unit_price;
IF OBJECT_ID(N'dbo.m_cost_item', 'U')           IS NOT NULL DROP TABLE dbo.m_cost_item;

IF OBJECT_ID(N'dbo.t_keishin_engineer', 'U')    IS NOT NULL DROP TABLE dbo.t_keishin_engineer;
IF OBJECT_ID(N'dbo.t_keishin_work', 'U')        IS NOT NULL DROP TABLE dbo.t_keishin_work;
IF OBJECT_ID(N'dbo.t_keishin', 'U')             IS NOT NULL DROP TABLE dbo.t_keishin;
IF OBJECT_ID(N'dbo.m_keishin_score_rule', 'U')  IS NOT NULL DROP TABLE dbo.m_keishin_score_rule;
IF OBJECT_ID(N'dbo.m_engineer', 'U')            IS NOT NULL DROP TABLE dbo.m_engineer;
IF OBJECT_ID(N'dbo.m_construction_type', 'U')   IS NOT NULL DROP TABLE dbo.m_construction_type;
GO

/*====================================================================
 * 30. 経営事項審査
 *==================================================================*/

/*--- 30-1. 建設業の許可業種 ------------------------------------------
   建設業法の 29 業種。工事はいずれかの業種に属する。               */
CREATE TABLE dbo.m_construction_type (
    ConstTypeCode   NVARCHAR(4)    NOT NULL,      -- 土木一式 = 01 など
    ConstTypeName   NVARCHAR(40)   NOT NULL,
    ShortName       NVARCHAR(16)   NOT NULL,
    /* 一式工事 (土木一式・建築一式) は 1 */
    IsGeneral       BIT            NOT NULL CONSTRAINT DF_ct_gen DEFAULT 0,
    /* 自社が許可を受けている業種か。経審の対象業種の絞り込みに使う */
    IsLicensed      BIT            NOT NULL CONSTRAINT DF_ct_lic DEFAULT 0,
    /* 特定建設業か (一般建設業なら 0) */
    IsSpecific      BIT            NOT NULL CONSTRAINT DF_ct_spec DEFAULT 0,
    LicenseNo       NVARCHAR(40)   NULL,
    LicenseDate     DATE           NULL,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_ct_order DEFAULT 100,
    IsActive        BIT            NOT NULL CONSTRAINT DF_ct_active DEFAULT 1,
    CONSTRAINT PK_m_construction_type PRIMARY KEY (ConstTypeCode)
);
GO

/*--- 30-2. 技術職員名簿 ----------------------------------------------
   経審の Z 点 (技術力) の基礎になる。1 人につき最大 2 業種まで
   評価対象にできる (主たる業種・従たる業種)。

   GradeCode : L1 = 1 級監理受講者 (6 点)
               L2 = 1 級技術者     (5 点)
               L3 = 監理技術者補佐 (4 点)
               L4 = 基幹技能者     (3 点)
               L5 = 2 級技術者     (2 点)
               L6 = その他技術者   (1 点)
   点数は m_keishin_score_rule (RuleType = 'ENGINEER') から引く。   */
CREATE TABLE dbo.m_engineer (
    EngineerId      INT            IDENTITY(1,1) NOT NULL,
    EmployeeCode    NVARCHAR(20)   NULL,          -- m_employee と対応させる場合
    EngineerName    NVARCHAR(60)   NOT NULL,
    EngineerKana    NVARCHAR(60)   NULL,
    BirthDate       DATE           NULL,
    HireDate        DATE           NULL,          -- 審査基準日に 6 か月超の在籍が要件
    GradeCode       NVARCHAR(4)    NOT NULL CONSTRAINT DF_eng_grade DEFAULT N'L6',
    QualificationName NVARCHAR(120) NULL,         -- 1 級建築施工管理技士 など
    ConstTypeCode1  NVARCHAR(4)    NULL,          -- 評価対象の業種 (主)
    ConstTypeCode2  NVARCHAR(4)    NULL,          -- 評価対象の業種 (従)
    /* 継続教育 (CPD) の単位・技能講習の受講。W 点の加点に使う */
    CpdUnits        DECIMAL(9,2)   NOT NULL CONSTRAINT DF_eng_cpd DEFAULT 0,
    IsRetired       BIT            NOT NULL CONSTRAINT DF_eng_ret DEFAULT 0,
    Remarks         NVARCHAR(300)  NULL,
    IsActive        BIT            NOT NULL CONSTRAINT DF_eng_active DEFAULT 1,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_eng_cre DEFAULT SYSDATETIME(),
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_eng_upd DEFAULT SYSDATETIME(),
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_m_engineer PRIMARY KEY (EngineerId),
    CONSTRAINT FK_eng_type1 FOREIGN KEY (ConstTypeCode1) REFERENCES dbo.m_construction_type(ConstTypeCode),
    CONSTRAINT FK_eng_type2 FOREIGN KEY (ConstTypeCode2) REFERENCES dbo.m_construction_type(ConstTypeCode),
    CONSTRAINT CK_eng_cpd CHECK (CpdUnits >= 0)
);
GO
CREATE INDEX IX_eng_name ON dbo.m_engineer (EngineerName);
GO

/*--- 30-3. 評点の換算表 ----------------------------------------------
   経審の評点は、区分ごとに「傾き × 値 + 切片」で求める形が多い。
   告示が改正されると数値が変わるため、式そのものを表に持たせている。

   RuleType : X1_SALES    = 完成工事高
              X2_CAPITAL  = 自己資本額
              X2_PROFIT   = 平均利益額
              Z_ENGINEER  = 技術職員数
              Z_SALES     = 元請完成工事高
              Y_SCORE     = 経営状況分析 (A 点 → Y 点)
              ENGINEER    = 技術者 1 人あたりの点数 (LowerBound を使わない)
              W_ITEM      = その他審査項目の加点

   ※ 既定値は式の形を確かめるための仮置きである。
     実際の申請に使う前に、最新の告示の数値へ入れ替えること。      */
CREATE TABLE dbo.m_keishin_score_rule (
    ScoreRuleId     INT            IDENTITY(1,1) NOT NULL,
    RuleType        NVARCHAR(16)   NOT NULL,
    RuleKey         NVARCHAR(20)   NULL,          -- ENGINEER なら GradeCode、W_ITEM なら項目コード
    LowerBound      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_kr_lo DEFAULT 0,
    UpperBound      DECIMAL(18,2)  NULL,          -- NULL は上限なし
    Slope           DECIMAL(18,8)  NOT NULL CONSTRAINT DF_kr_slope DEFAULT 0,
    Intercept       DECIMAL(18,4)  NOT NULL CONSTRAINT DF_kr_int DEFAULT 0,
    MinScore        DECIMAL(9,2)   NULL,
    MaxScore        DECIMAL(9,2)   NULL,
    Description     NVARCHAR(200)  NULL,
    IsActive        BIT            NOT NULL CONSTRAINT DF_kr_active DEFAULT 1,
    CONSTRAINT PK_m_keishin_score_rule PRIMARY KEY (ScoreRuleId)
);
GO
CREATE INDEX IX_kr_type ON dbo.m_keishin_score_rule (RuleType, RuleKey, LowerBound);
GO

/*--- 30-4. 経審の申請 ------------------------------------------------
   Status : DRAFT = 作成中 / CALCULATED = 試算済 / SUBMITTED = 提出済  */
CREATE TABLE dbo.t_keishin (
    KeishinId       INT            IDENTITY(1,1) NOT NULL,
    KeishinNo       NVARCHAR(20)   NOT NULL,      -- KSN-yyyyMM-0001
    BaseDate        DATE           NOT NULL,      -- 審査基準日 (通常は直前の決算日)
    FiscalYear      INT            NOT NULL,      -- 審査対象の事業年度
    Title           NVARCHAR(120)  NOT NULL,
    Status          NVARCHAR(12)   NOT NULL CONSTRAINT DF_ks_status DEFAULT N'DRAFT',

    /*--- X1 : 完成工事高 (2 年または 3 年の平均) ---*/
    AverageYears    TINYINT        NOT NULL CONSTRAINT DF_ks_avg DEFAULT 2,
    TotalSales      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ks_sales DEFAULT 0,   -- 全業種の平均完成工事高
    ScoreX1         DECIMAL(9,2)   NOT NULL CONSTRAINT DF_ks_x1 DEFAULT 0,

    /*--- X2 : 自己資本額と平均利益額 ---*/
    EquityAmount    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ks_eq DEFAULT 0,      -- 自己資本額
    AverageProfit   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ks_pf DEFAULT 0,      -- 利払前税引前償却前利益の 2 期平均
    ScoreX2         DECIMAL(9,2)   NOT NULL CONSTRAINT DF_ks_x2 DEFAULT 0,

    /*--- Y : 経営状況分析 (登録経営状況分析機関の通知値を入れる) ---*/
    AnalysisScoreA  DECIMAL(9,2)   NOT NULL CONSTRAINT DF_ks_a DEFAULT 0,       -- A 点
    ScoreY          DECIMAL(9,2)   NOT NULL CONSTRAINT DF_ks_y DEFAULT 0,
    AnalysisAgency  NVARCHAR(80)   NULL,
    AnalysisDate    DATE           NULL,

    /*--- Z : 技術力 ---*/
    EngineerPoints  DECIMAL(12,2)  NOT NULL CONSTRAINT DF_ks_ep DEFAULT 0,      -- 技術職員数値
    PrimeSales      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ks_ps DEFAULT 0,      -- 元請完成工事高の平均
    ScoreZ          DECIMAL(9,2)   NOT NULL CONSTRAINT DF_ks_z DEFAULT 0,

    /*--- W : その他審査項目 (社会性等) ---*/
    ScoreW          DECIMAL(9,2)   NOT NULL CONSTRAINT DF_ks_w DEFAULT 0,
    /* W の内訳。加点対象かどうかを持たせて、合計を求める */
    HasHealthInsurance   BIT       NOT NULL CONSTRAINT DF_ks_w1 DEFAULT 1,      -- 健康保険
    HasPensionInsurance  BIT       NOT NULL CONSTRAINT DF_ks_w2 DEFAULT 1,      -- 厚生年金
    HasEmploymentInsurance BIT     NOT NULL CONSTRAINT DF_ks_w3 DEFAULT 1,      -- 雇用保険
    HasRetirementPlan    BIT       NOT NULL CONSTRAINT DF_ks_w4 DEFAULT 0,      -- 退職一時金・企業年金
    HasLegalWelfare      BIT       NOT NULL CONSTRAINT DF_ks_w5 DEFAULT 0,      -- 法定外労災
    HasIso9001           BIT       NOT NULL CONSTRAINT DF_ks_w6 DEFAULT 0,
    HasIso14001          BIT       NOT NULL CONSTRAINT DF_ks_w7 DEFAULT 0,
    HasEcoAction21       BIT       NOT NULL CONSTRAINT DF_ks_w8 DEFAULT 0,
    YoungEngineerRate    DECIMAL(7,4) NOT NULL CONSTRAINT DF_ks_w9 DEFAULT 0,   -- 若年技術者の比率 (%)
    ViolationCount       INT       NOT NULL CONSTRAINT DF_ks_w10 DEFAULT 0,     -- 建設業法違反の件数 (減点)

    /*--- P : 総合評定値 ---*/
    ScoreP          DECIMAL(9,2)   NOT NULL CONSTRAINT DF_ks_p DEFAULT 0,
    CalculatedAt    DATETIME2(0)   NULL,
    Remarks         NVARCHAR(1000) NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_ks_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_ks_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_keishin PRIMARY KEY (KeishinId),
    CONSTRAINT UQ_t_keishin_no UNIQUE (KeishinNo),
    CONSTRAINT FK_ks_created_by FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_ks_status CHECK (Status IN (N'DRAFT', N'CALCULATED', N'SUBMITTED')),
    CONSTRAINT CK_ks_avg CHECK (AverageYears IN (2, 3))
);
GO

/*--- 30-5. 業種別・年度別の完成工事高 ---------------------------------
   工事経歴書と工事施工金額 (様式第二号・第三号) の元になる。
   m_project から自動で集計し、必要なら手で直せるようにしてある。   */
CREATE TABLE dbo.t_keishin_work (
    KeishinWorkId   INT            IDENTITY(1,1) NOT NULL,
    KeishinId       INT            NOT NULL,
    ConstTypeCode   NVARCHAR(4)    NOT NULL,
    FiscalYear      INT            NOT NULL,      -- 直前 3 年のいずれか
    /* 元請・下請の別に完成工事高を持つ */
    PrimePublicAmount  DECIMAL(18,2) NOT NULL CONSTRAINT DF_kw_pp DEFAULT 0,   -- 元請 (公共)
    PrimePrivateAmount DECIMAL(18,2) NOT NULL CONSTRAINT DF_kw_pr DEFAULT 0,   -- 元請 (民間)
    SubAmount          DECIMAL(18,2) NOT NULL CONSTRAINT DF_kw_sb DEFAULT 0,   -- 下請
    ProjectCount       INT           NOT NULL CONSTRAINT DF_kw_cnt DEFAULT 0,
    IsManual           BIT           NOT NULL CONSTRAINT DF_kw_man DEFAULT 0,  -- 手で直したか
    CONSTRAINT PK_t_keishin_work PRIMARY KEY (KeishinWorkId),
    CONSTRAINT UQ_t_keishin_work UNIQUE (KeishinId, ConstTypeCode, FiscalYear),
    CONSTRAINT FK_kw_keishin FOREIGN KEY (KeishinId) REFERENCES dbo.t_keishin(KeishinId) ON DELETE CASCADE,
    CONSTRAINT FK_kw_type FOREIGN KEY (ConstTypeCode) REFERENCES dbo.m_construction_type(ConstTypeCode)
);
GO

/*--- 30-6. 技術職員の区分別人数 --------------------------------------*/
CREATE TABLE dbo.t_keishin_engineer (
    KeishinEngineerId INT          IDENTITY(1,1) NOT NULL,
    KeishinId       INT            NOT NULL,
    ConstTypeCode   NVARCHAR(4)    NOT NULL,
    GradeCode       NVARCHAR(4)    NOT NULL,
    PersonCount     INT            NOT NULL CONSTRAINT DF_ke_cnt DEFAULT 0,
    UnitPoint       DECIMAL(9,2)   NOT NULL CONSTRAINT DF_ke_up DEFAULT 0,     -- 1 人あたりの点
    TotalPoint      DECIMAL(12,2)  NOT NULL CONSTRAINT DF_ke_tp DEFAULT 0,
    CONSTRAINT PK_t_keishin_engineer PRIMARY KEY (KeishinEngineerId),
    CONSTRAINT UQ_t_keishin_engineer UNIQUE (KeishinId, ConstTypeCode, GradeCode),
    CONSTRAINT FK_ke_keishin FOREIGN KEY (KeishinId) REFERENCES dbo.t_keishin(KeishinId) ON DELETE CASCADE,
    CONSTRAINT FK_ke_type FOREIGN KEY (ConstTypeCode) REFERENCES dbo.m_construction_type(ConstTypeCode)
);
GO

/*====================================================================
 * 31. 積算
 *==================================================================*/

/*--- 31-1. 積算科目 --------------------------------------------------
   内訳書の階層。Level 1 = 大科目 / 2 = 中科目 / 3 = 細目          */
CREATE TABLE dbo.m_cost_item (
    CostItemCode    NVARCHAR(20)   NOT NULL,
    CostItemName    NVARCHAR(120)  NOT NULL,
    ParentCode      NVARCHAR(20)   NULL,
    ItemLevel       TINYINT        NOT NULL CONSTRAINT DF_cti_lv DEFAULT 1,
    /* 原価区分 : MATERIAL 材料費 / LABOR 労務費 / SUBCON 外注費 / MACHINE 機械経費 / EXPENSE 経費 */
    CostType        NVARCHAR(10)   NOT NULL CONSTRAINT DF_cti_type DEFAULT N'MATERIAL',
    UnitName        NVARCHAR(10)   NULL,
    /* 実行予算・原価集計で使う勘定科目 */
    AccountCode     NVARCHAR(10)   NULL,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_cti_order DEFAULT 100,
    IsActive        BIT            NOT NULL CONSTRAINT DF_cti_active DEFAULT 1,
    CONSTRAINT PK_m_cost_item PRIMARY KEY (CostItemCode),
    CONSTRAINT FK_cti_parent FOREIGN KEY (ParentCode) REFERENCES dbo.m_cost_item(CostItemCode),
    CONSTRAINT FK_cti_account FOREIGN KEY (AccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT CK_cti_level CHECK (ItemLevel BETWEEN 1 AND 3),
    CONSTRAINT CK_cti_type CHECK (CostType IN (N'MATERIAL', N'LABOR', N'SUBCON', N'MACHINE', N'EXPENSE'))
);
GO

/*--- 31-2. 単価マスタ ------------------------------------------------
   資材・労務・機械の単価。地区と適用年月で複数世代を持てる。       */
CREATE TABLE dbo.m_unit_price (
    UnitPriceId     INT            IDENTITY(1,1) NOT NULL,
    PriceCode       NVARCHAR(20)   NOT NULL,
    PriceName       NVARCHAR(120)  NOT NULL,
    Spec            NVARCHAR(200)  NULL,          -- 規格
    CostType        NVARCHAR(10)   NOT NULL CONSTRAINT DF_up_type DEFAULT N'MATERIAL',
    UnitName        NVARCHAR(10)   NOT NULL CONSTRAINT DF_up_unit DEFAULT N'式',
    UnitPrice       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_up_price DEFAULT 0,  -- 税抜
    AreaCode        NVARCHAR(10)   NOT NULL CONSTRAINT DF_up_area DEFAULT N'STD',
    EffectiveFrom   DATE           NOT NULL CONSTRAINT DF_up_from DEFAULT '2020-04-01',
    EffectiveTo     DATE           NULL,
    SourceName      NVARCHAR(80)   NULL,          -- 積算資料 / 見積 / 実績 など
    IsActive        BIT            NOT NULL CONSTRAINT DF_up_active DEFAULT 1,
    CONSTRAINT PK_m_unit_price PRIMARY KEY (UnitPriceId),
    CONSTRAINT UQ_m_unit_price UNIQUE (PriceCode, AreaCode, EffectiveFrom),
    CONSTRAINT CK_up_type CHECK (CostType IN (N'MATERIAL', N'LABOR', N'SUBCON', N'MACHINE', N'EXPENSE')),
    CONSTRAINT CK_up_price CHECK (UnitPrice >= 0)
);
GO
CREATE INDEX IX_up_name ON dbo.m_unit_price (PriceName);
GO

/*--- 31-3. 複合単価 (歩掛) -------------------------------------------
   「1 単位の施工に、材料・労務・機械がどれだけ要るか」を持つ。
   これを展開すると細目の単価が決まる。                             */
CREATE TABLE dbo.m_composite_price (
    CompositeId     INT            IDENTITY(1,1) NOT NULL,
    CompositeCode   NVARCHAR(20)   NOT NULL,
    CompositeName   NVARCHAR(120)  NOT NULL,
    Spec            NVARCHAR(200)  NULL,
    UnitName        NVARCHAR(10)   NOT NULL CONSTRAINT DF_cp_unit DEFAULT N'm2',
    /* 展開して求めた 1 単位あたりの原価 (税抜)。明細から再計算する */
    MaterialCost    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_cp_mat DEFAULT 0,
    LaborCost       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_cp_lab DEFAULT 0,
    MachineCost     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_cp_mac DEFAULT 0,
    OtherCost       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_cp_oth DEFAULT 0,
    TotalCost       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_cp_tot DEFAULT 0,
    EffectiveFrom   DATE           NOT NULL CONSTRAINT DF_cp_from DEFAULT '2020-04-01',
    Remarks         NVARCHAR(300)  NULL,
    IsActive        BIT            NOT NULL CONSTRAINT DF_cp_active DEFAULT 1,
    CONSTRAINT PK_m_composite_price PRIMARY KEY (CompositeId),
    CONSTRAINT UQ_m_composite_price UNIQUE (CompositeCode, EffectiveFrom)
);
GO

CREATE TABLE dbo.m_composite_line (
    CompositeLineId INT            IDENTITY(1,1) NOT NULL,
    CompositeId     INT            NOT NULL,
    [LineNo]        INT            NOT NULL,
    PriceCode       NVARCHAR(20)   NULL,          -- m_unit_price を引く場合
    ItemName        NVARCHAR(120)  NOT NULL,
    CostType        NVARCHAR(10)   NOT NULL CONSTRAINT DF_cl_type DEFAULT N'MATERIAL',
    UnitName        NVARCHAR(10)   NULL,
    Quantity        DECIMAL(18,4)  NOT NULL CONSTRAINT DF_cl_qty DEFAULT 0,   -- 歩掛 (1 単位あたりの数量)
    UnitPrice       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_cl_up DEFAULT 0,
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_cl_amt DEFAULT 0,
    CONSTRAINT PK_m_composite_line PRIMARY KEY (CompositeLineId),
    CONSTRAINT UQ_m_composite_line UNIQUE (CompositeId, [LineNo]),
    CONSTRAINT FK_cl_head FOREIGN KEY (CompositeId) REFERENCES dbo.m_composite_price(CompositeId) ON DELETE CASCADE,
    CONSTRAINT CK_cl_type CHECK (CostType IN (N'MATERIAL', N'LABOR', N'SUBCON', N'MACHINE', N'EXPENSE'))
);
GO

/*--- 31-4. 積算書 ----------------------------------------------------
   Status : DRAFT = 作成中 / FIXED = 確定 (見積・予算へ出せる) /
            CANCELED = 取消

   直接工事費に対して、共通仮設費・現場管理費・一般管理費を
   率で積み上げて工事価格を求める。                                */
CREATE TABLE dbo.t_estimate (
    EstimateId      INT            IDENTITY(1,1) NOT NULL,
    EstimateNo      NVARCHAR(20)   NOT NULL,      -- EST-yyyyMM-0001
    ProjectId       INT            NULL,          -- 受注済の工事に紐づける場合
    PartnerCode     NVARCHAR(10)   NULL,          -- 発注者 (見積段階)
    DeptCode        NVARCHAR(10)   NOT NULL,
    Title           NVARCHAR(160)  NOT NULL,
    ConstTypeCode   NVARCHAR(4)    NULL,
    SiteAddress     NVARCHAR(200)  NULL,
    EstimateDate    DATE           NOT NULL,
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_es_status DEFAULT N'DRAFT',

    /*--- 直接工事費 (明細から集計) ---*/
    MaterialCost    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_es_mat DEFAULT 0,
    LaborCost       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_es_lab DEFAULT 0,
    SubconCost      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_es_sub DEFAULT 0,
    MachineCost     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_es_mac DEFAULT 0,
    OtherCost       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_es_oth DEFAULT 0,
    DirectCost      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_es_dir DEFAULT 0,

    /*--- 諸経費 ---*/
    CommonTempRate  DECIMAL(7,4)   NOT NULL CONSTRAINT DF_es_ctr DEFAULT 0,   -- 共通仮設費率 (%)
    CommonTempCost  DECIMAL(18,2)  NOT NULL CONSTRAINT DF_es_ctc DEFAULT 0,
    SiteMgmtRate    DECIMAL(7,4)   NOT NULL CONSTRAINT DF_es_smr DEFAULT 0,   -- 現場管理費率 (%)
    SiteMgmtCost    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_es_smc DEFAULT 0,
    GeneralAdminRate DECIMAL(7,4)  NOT NULL CONSTRAINT DF_es_gar DEFAULT 0,   -- 一般管理費等率 (%)
    GeneralAdminCost DECIMAL(18,2) NOT NULL CONSTRAINT DF_es_gac DEFAULT 0,

    /*--- 工事価格 ---*/
    NetAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_es_net DEFAULT 0,   -- 工事価格 (税抜)
    TaxCode         NVARCHAR(10)   NULL,
    TaxAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_es_tax DEFAULT 0,
    TotalAmount     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_es_total DEFAULT 0, -- 工事費 (税込)
    /* 値引き後の提出金額。0 なら値引きなし */
    QuotedAmount    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_es_quo DEFAULT 0,

    /*--- 連携先 ---*/
    SalesQuotationId INT           NULL,          -- 販売見積へ出した
    ProjectBudgetId  INT           NULL,          -- 実行予算へ出した
    Remarks         NVARCHAR(1000) NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_es_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_es_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_estimate PRIMARY KEY (EstimateId),
    CONSTRAINT UQ_t_estimate_no UNIQUE (EstimateNo),
    CONSTRAINT FK_es_project FOREIGN KEY (ProjectId) REFERENCES dbo.m_project(ProjectId),
    CONSTRAINT FK_es_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_es_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_es_type FOREIGN KEY (ConstTypeCode) REFERENCES dbo.m_construction_type(ConstTypeCode),
    CONSTRAINT FK_es_tax FOREIGN KEY (TaxCode) REFERENCES dbo.m_tax_class(TaxCode),
    CONSTRAINT FK_es_created_by FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_es_status CHECK (Status IN (N'DRAFT', N'FIXED', N'CANCELED')),
    CONSTRAINT CK_es_rate CHECK (CommonTempRate >= 0 AND SiteMgmtRate >= 0 AND GeneralAdminRate >= 0)
);
GO
CREATE INDEX IX_es_project ON dbo.t_estimate (ProjectId);
CREATE INDEX IX_es_date ON dbo.t_estimate (EstimateDate DESC);
GO

/*--- 31-5. 積算明細 --------------------------------------------------
   ItemLevel で階層を表す。1 = 大科目 / 2 = 中科目 / 3 = 細目。
   金額を持つのは細目だけで、上位は下位の合計になる。               */
CREATE TABLE dbo.t_estimate_line (
    EstimateLineId  INT            IDENTITY(1,1) NOT NULL,
    EstimateId      INT            NOT NULL,
    [LineNo]        INT            NOT NULL,
    ItemLevel       TINYINT        NOT NULL CONSTRAINT DF_esl_lv DEFAULT 3,
    CostItemCode    NVARCHAR(20)   NULL,
    CompositeCode   NVARCHAR(20)   NULL,          -- 複合単価から展開した場合
    PriceCode       NVARCHAR(20)   NULL,          -- 単価マスタから引いた場合
    ItemName        NVARCHAR(160)  NOT NULL,
    Spec            NVARCHAR(200)  NULL,
    CostType        NVARCHAR(10)   NOT NULL CONSTRAINT DF_esl_type DEFAULT N'MATERIAL',
    UnitName        NVARCHAR(10)   NULL,
    Quantity        DECIMAL(18,4)  NOT NULL CONSTRAINT DF_esl_qty DEFAULT 0,
    UnitPrice       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_esl_up DEFAULT 0,
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_esl_amt DEFAULT 0,   -- 税抜
    Remarks         NVARCHAR(300)  NULL,
    CONSTRAINT PK_t_estimate_line PRIMARY KEY (EstimateLineId),
    CONSTRAINT UQ_t_estimate_line UNIQUE (EstimateId, [LineNo]),
    CONSTRAINT FK_esl_head FOREIGN KEY (EstimateId) REFERENCES dbo.t_estimate(EstimateId) ON DELETE CASCADE,
    CONSTRAINT FK_esl_item FOREIGN KEY (CostItemCode) REFERENCES dbo.m_cost_item(CostItemCode),
    CONSTRAINT CK_esl_level CHECK (ItemLevel BETWEEN 1 AND 3),
    CONSTRAINT CK_esl_type CHECK (CostType IN (N'MATERIAL', N'LABOR', N'SUBCON', N'MACHINE', N'EXPENSE'))
);
GO

/*====================================================================
 * 32. 発注書と請書
 *
 * EDI に対応できない外注先向けに、発注書を紙・PDF で出し、
 * 返ってきた請書 (注文請書) の受領を管理する。
 *==================================================================*/
CREATE TABLE dbo.t_order_acceptance (
    AcceptanceId    INT            IDENTITY(1,1) NOT NULL,
    PurchaseOrderId INT            NOT NULL,
    /* 発注書をどう届けたか : PRINT 印刷 / MAIL 郵送 / EMAIL メール / FAX / EDI */
    SendMethod      NVARCHAR(10)   NOT NULL CONSTRAINT DF_oa_send DEFAULT N'PRINT',
    SentDate        DATE           NULL,
    SentByUserId    INT            NULL,
    /* 請書の状態 : WAITING 未受領 / RECEIVED 受領済 / REJECTED 差戻し / WAIVED 省略 */
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_oa_status DEFAULT N'WAITING',
    /* 請書の返送期限。過ぎているものを督促一覧に出す */
    DueDate         DATE           NULL,
    ReceivedDate    DATE           NULL,
    ReceivedByUserId INT           NULL,
    /* 受領方法 : PAPER 紙 / EMAIL メール / FAX / SEAL 押印済 PDF */
    ReceiveMethod   NVARCHAR(10)   NULL,
    /* 請書に書かれていた金額。発注額と違えば要確認 */
    AcceptedAmount  DECIMAL(18,2)  NOT NULL CONSTRAINT DF_oa_amt DEFAULT 0,
    AmountDiff      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_oa_diff DEFAULT 0,
    /* 取り込んだ請書の控え (t_evidence へのリンク) */
    EvidenceId      INT            NULL,
    ReminderCount   INT            NOT NULL CONSTRAINT DF_oa_rc DEFAULT 0,
    LastReminderAt  DATETIME2(0)   NULL,
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_oa_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_oa_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_order_acceptance PRIMARY KEY (AcceptanceId),
    CONSTRAINT UQ_t_order_acceptance UNIQUE (PurchaseOrderId),
    CONSTRAINT FK_oa_order FOREIGN KEY (PurchaseOrderId) REFERENCES dbo.t_purchase_order(PurchaseOrderId) ON DELETE CASCADE,
    CONSTRAINT FK_oa_sent_by FOREIGN KEY (SentByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_oa_recv_by FOREIGN KEY (ReceivedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_oa_evidence FOREIGN KEY (EvidenceId) REFERENCES dbo.t_evidence(EvidenceId),
    CONSTRAINT CK_oa_send CHECK (SendMethod IN (N'PRINT', N'MAIL', N'EMAIL', N'FAX', N'EDI')),
    CONSTRAINT CK_oa_status CHECK (Status IN (N'WAITING', N'RECEIVED', N'REJECTED', N'WAIVED')),
    CONSTRAINT CK_oa_recv CHECK (ReceiveMethod IS NULL OR ReceiveMethod IN (N'PAPER', N'EMAIL', N'FAX', N'SEAL'))
);
GO
CREATE INDEX IX_oa_status ON dbo.t_order_acceptance (Status, DueDate);
GO

/*====================================================================
 * 33. 工場型生産管理
 *==================================================================*/

/*--- 33-1. 作業区 (設備・ライン) --------------------------------------
   能力の山積みに使う。委託 (外注) の作業区は IsSubcontract = 1 とし、
   PartnerCode に委託先を入れる。                                    */
CREATE TABLE dbo.m_workcenter (
    WorkcenterCode  NVARCHAR(20)   NOT NULL,
    WorkcenterName  NVARCHAR(100)  NOT NULL,
    DeptCode        NVARCHAR(10)   NULL,
    /* 自社工場か委託先か */
    IsSubcontract   BIT            NOT NULL CONSTRAINT DF_wc_sub DEFAULT 0,
    PartnerCode     NVARCHAR(10)   NULL,          -- 委託先 (IsSubcontract = 1 のとき)
    /* 1 日あたりの稼働時間と、同時に流せる本数 */
    DailyHours      DECIMAL(7,2)   NOT NULL CONSTRAINT DF_wc_hours DEFAULT 8,
    ParallelCount   INT            NOT NULL CONSTRAINT DF_wc_par DEFAULT 1,
    /* 稼働率 (%)。段取り・保全を見込んで 100 未満にすることが多い */
    Efficiency      DECIMAL(7,4)   NOT NULL CONSTRAINT DF_wc_eff DEFAULT 85,
    HourlyRate      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_wc_rate DEFAULT 0,  -- 賃率 (円/時)
    Description     NVARCHAR(200)  NULL,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_wc_order DEFAULT 100,
    IsActive        BIT            NOT NULL CONSTRAINT DF_wc_active DEFAULT 1,
    CONSTRAINT PK_m_workcenter PRIMARY KEY (WorkcenterCode),
    CONSTRAINT FK_wc_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_wc_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT CK_wc_hours CHECK (DailyHours > 0 AND DailyHours <= 24),
    CONSTRAINT CK_wc_par CHECK (ParallelCount >= 1),
    CONSTRAINT CK_wc_eff CHECK (Efficiency > 0 AND Efficiency <= 100)
);
GO

/*--- 33-2. 生産計画 (基準生産計画) ------------------------------------
   Status : DRAFT = 作成中 / FIXED = 確定 (所要量計算の対象) /
            CLOSED = 完了                                            */
CREATE TABLE dbo.t_production_plan (
    PlanId          INT            IDENTITY(1,1) NOT NULL,
    PlanNo          NVARCHAR(20)   NOT NULL,      -- MPS-yyyyMM-0001
    Title           NVARCHAR(120)  NOT NULL,
    DeptCode        NVARCHAR(10)   NOT NULL,
    PlanFrom        DATE           NOT NULL,      -- 計画期間
    PlanTo          DATE           NOT NULL,
    /* 計画の粒度 : DAY 日次 / WEEK 週次 / MONTH 月次 */
    Bucket          NVARCHAR(6)    NOT NULL CONSTRAINT DF_pp2_bucket DEFAULT N'WEEK',
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_pp2_status DEFAULT N'DRAFT',
    FixedAt         DATETIME2(0)   NULL,
    FixedByUserId   INT            NULL,
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pp2_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pp2_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_production_plan PRIMARY KEY (PlanId),
    CONSTRAINT UQ_t_production_plan_no UNIQUE (PlanNo),
    CONSTRAINT FK_pp2_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_pp2_created_by FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_pp2_status CHECK (Status IN (N'DRAFT', N'FIXED', N'CLOSED')),
    CONSTRAINT CK_pp2_bucket CHECK (Bucket IN (N'DAY', N'WEEK', N'MONTH')),
    CONSTRAINT CK_pp2_range CHECK (PlanTo >= PlanFrom)
);
GO

CREATE TABLE dbo.t_production_plan_line (
    PlanLineId      INT            IDENTITY(1,1) NOT NULL,
    PlanId          INT            NOT NULL,
    [LineNo]        INT            NOT NULL,
    ProductCode     NVARCHAR(20)   NOT NULL,
    DueDate         DATE           NOT NULL,      -- 完成させたい日
    PlanQty         DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ppl_qty DEFAULT 0,
    /* 需要の出どころ : ORDER 受注 / FORECAST 見込 / SAFETY 安全在庫補充 */
    DemandType      NVARCHAR(10)   NOT NULL CONSTRAINT DF_ppl_dt DEFAULT N'FORECAST',
    SalesQuotationId INT           NULL,          -- 受注引当の元
    ReleasedQty     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ppl_rel DEFAULT 0,   -- 製造指示に出した数
    Remarks         NVARCHAR(300)  NULL,
    CONSTRAINT PK_t_production_plan_line PRIMARY KEY (PlanLineId),
    CONSTRAINT UQ_t_production_plan_line UNIQUE (PlanId, [LineNo]),
    CONSTRAINT FK_ppl_head FOREIGN KEY (PlanId) REFERENCES dbo.t_production_plan(PlanId) ON DELETE CASCADE,
    CONSTRAINT FK_ppl_product FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode),
    CONSTRAINT CK_ppl_qty CHECK (PlanQty > 0),
    CONSTRAINT CK_ppl_dt CHECK (DemandType IN (N'ORDER', N'FORECAST', N'SAFETY'))
);
GO
CREATE INDEX IX_ppl_product ON dbo.t_production_plan_line (ProductCode, DueDate);
GO

/*--- 33-3. 所要量計算 (MRP) の実行 ------------------------------------*/
CREATE TABLE dbo.t_mrp_run (
    MrpRunId        INT            IDENTITY(1,1) NOT NULL,
    PlanId          INT            NOT NULL,
    RunNo           NVARCHAR(20)   NOT NULL,      -- MRP-yyyyMM-0001
    RunAt           DATETIME2(0)   NOT NULL CONSTRAINT DF_mr_at DEFAULT SYSDATETIME(),
    RunByUserId     INT            NOT NULL,
    /* 分散処理のジョブ番号 (統制データベースの t_job)。単独実行なら NULL */
    JobId           INT            NULL,
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_mr_status DEFAULT N'RUNNING',
    ProductCount    INT            NOT NULL CONSTRAINT DF_mr_pc DEFAULT 0,
    ShortageCount   INT            NOT NULL CONSTRAINT DF_mr_sc DEFAULT 0,    -- 正味所要のある品目数
    ElapsedMs       INT            NOT NULL CONSTRAINT DF_mr_ms DEFAULT 0,
    ErrorMessage    NVARCHAR(1000) NULL,
    CONSTRAINT PK_t_mrp_run PRIMARY KEY (MrpRunId),
    CONSTRAINT UQ_t_mrp_run_no UNIQUE (RunNo),
    CONSTRAINT FK_mr_plan FOREIGN KEY (PlanId) REFERENCES dbo.t_production_plan(PlanId) ON DELETE CASCADE,
    CONSTRAINT FK_mr_user FOREIGN KEY (RunByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_mr_status CHECK (Status IN (N'RUNNING', N'DONE', N'FAILED'))
);
GO

/*--- 33-4. 所要量計算の結果 ------------------------------------------
   品目 × 期日ごとに、総所要量から在庫・入荷予定を引いて
   正味所要量を求め、手配区分を決める。

   SourceType : MAKE  = 自社製造 (製造ロットへ)
                BUY   = 購買     (発注へ)
                SUBCON= 外注加工 (委託先へ)                          */
CREATE TABLE dbo.t_mrp_result (
    MrpResultId     INT            IDENTITY(1,1) NOT NULL,
    MrpRunId        INT            NOT NULL,
    ProductCode     NVARCHAR(20)   NOT NULL,
    BomLevel        INT            NOT NULL CONSTRAINT DF_mrr_lv DEFAULT 0,   -- 0 = 製品
    DueDate         DATE           NOT NULL,
    GrossQty        DECIMAL(18,3)  NOT NULL CONSTRAINT DF_mrr_gr DEFAULT 0,   -- 総所要量
    OnHandQty       DECIMAL(18,3)  NOT NULL CONSTRAINT DF_mrr_oh DEFAULT 0,   -- 手持在庫
    ScheduledQty    DECIMAL(18,3)  NOT NULL CONSTRAINT DF_mrr_sc DEFAULT 0,   -- 入荷・完成予定
    SafetyQty       DECIMAL(18,3)  NOT NULL CONSTRAINT DF_mrr_sf DEFAULT 0,   -- 安全在庫
    NetQty          DECIMAL(18,3)  NOT NULL CONSTRAINT DF_mrr_nt DEFAULT 0,   -- 正味所要量
    OrderQty        DECIMAL(18,3)  NOT NULL CONSTRAINT DF_mrr_oq DEFAULT 0,   -- 丸めた手配数量
    SourceType      NVARCHAR(8)    NOT NULL CONSTRAINT DF_mrr_st DEFAULT N'MAKE',
    LeadTimeDays    INT            NOT NULL CONSTRAINT DF_mrr_lt DEFAULT 0,
    StartDate       DATE           NULL,          -- 着手日 = 期日 - リードタイム
    PartnerCode     NVARCHAR(10)   NULL,          -- BUY / SUBCON のときの相手先
    /* 手配を出したかどうか */
    IsReleased      BIT            NOT NULL CONSTRAINT DF_mrr_rel DEFAULT 0,
    LotId           INT            NULL,          -- MAKE で作った製造ロット
    PurchaseOrderId INT            NULL,          -- BUY で作った発注
    SubcontractId   INT            NULL,          -- SUBCON で作った外注
    Remarks         NVARCHAR(300)  NULL,
    CONSTRAINT PK_t_mrp_result PRIMARY KEY (MrpResultId),
    CONSTRAINT FK_mrr_run FOREIGN KEY (MrpRunId) REFERENCES dbo.t_mrp_run(MrpRunId) ON DELETE CASCADE,
    CONSTRAINT FK_mrr_product FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode),
    CONSTRAINT FK_mrr_lot FOREIGN KEY (LotId) REFERENCES dbo.t_lot(LotId),
    CONSTRAINT CK_mrr_src CHECK (SourceType IN (N'MAKE', N'BUY', N'SUBCON'))
);
GO
CREATE INDEX IX_mrr_key ON dbo.t_mrp_result (MrpRunId, BomLevel, ProductCode);
GO

/*--- 33-5. 外注加工 (委託生産) ---------------------------------------
   SupplyType : FREE = 無償支給 (材料の所有権は自社のまま)
                PAID = 有償支給 (材料を売り、加工品を買い戻す)
                NONE = 支給なし (先方が材料も手配する)

   Status : DRAFT / ORDERED / SUPPLIED (支給済) / RECEIVED (受入済) /
            CLOSED / CANCELED                                        */
CREATE TABLE dbo.t_subcontract_order (
    SubcontractId   INT            IDENTITY(1,1) NOT NULL,
    SubcontractNo   NVARCHAR(20)   NOT NULL,      -- SBC-yyyyMM-0001
    PartnerCode     NVARCHAR(10)   NOT NULL,      -- 委託先
    WorkcenterCode  NVARCHAR(20)   NULL,          -- 委託先の作業区
    DeptCode        NVARCHAR(10)   NOT NULL,
    ProductCode     NVARCHAR(20)   NOT NULL,      -- 加工してもらう品目
    ProcessCode     NVARCHAR(20)   NULL,          -- 委託する工程
    LotId           INT            NULL,          -- 紐づく製造ロット
    OrderQty        DECIMAL(18,3)  NOT NULL CONSTRAINT DF_sc_qty DEFAULT 0,
    ReceivedQty     DECIMAL(18,3)  NOT NULL CONSTRAINT DF_sc_rq DEFAULT 0,
    DefectQty       DECIMAL(18,3)  NOT NULL CONSTRAINT DF_sc_dq DEFAULT 0,
    OrderDate       DATE           NOT NULL,
    DueDate         DATE           NULL,
    ReceivedDate    DATE           NULL,
    SupplyType      NVARCHAR(6)    NOT NULL CONSTRAINT DF_sc_sup DEFAULT N'FREE',
    /* 加工賃 (税込)。有償支給の場合は支給額も持つ */
    ProcessingFee   DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sc_fee DEFAULT 0,
    SupplyAmount    DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sc_sa DEFAULT 0,
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_sc_status DEFAULT N'DRAFT',
    PurchaseOrderId INT            NULL,          -- 加工賃の発注 (検収で費用計上)
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_sc_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_sc_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_t_subcontract_order PRIMARY KEY (SubcontractId),
    CONSTRAINT UQ_t_subcontract_no UNIQUE (SubcontractNo),
    CONSTRAINT FK_sc_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_sc_wc FOREIGN KEY (WorkcenterCode) REFERENCES dbo.m_workcenter(WorkcenterCode),
    CONSTRAINT FK_sc_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode),
    CONSTRAINT FK_sc_product FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode),
    CONSTRAINT FK_sc_process FOREIGN KEY (ProcessCode) REFERENCES dbo.m_process(ProcessCode),
    CONSTRAINT FK_sc_lot FOREIGN KEY (LotId) REFERENCES dbo.t_lot(LotId),
    CONSTRAINT FK_sc_po FOREIGN KEY (PurchaseOrderId) REFERENCES dbo.t_purchase_order(PurchaseOrderId),
    CONSTRAINT FK_sc_created_by FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_sc_sup CHECK (SupplyType IN (N'FREE', N'PAID', N'NONE')),
    CONSTRAINT CK_sc_status CHECK (Status IN (N'DRAFT', N'ORDERED', N'SUPPLIED', N'RECEIVED', N'CLOSED', N'CANCELED')),
    CONSTRAINT CK_sc_qty CHECK (OrderQty > 0 AND ReceivedQty >= 0 AND DefectQty >= 0)
);
GO
CREATE INDEX IX_sc_status ON dbo.t_subcontract_order (Status, DueDate);
GO

/*--- 33-6. 支給明細 --------------------------------------------------*/
CREATE TABLE dbo.t_subcontract_line (
    SubcontractLineId INT          IDENTITY(1,1) NOT NULL,
    SubcontractId   INT            NOT NULL,
    [LineNo]        INT            NOT NULL,
    ProductCode     NVARCHAR(20)   NOT NULL,      -- 支給する材料
    SupplyQty       DECIMAL(18,3)  NOT NULL CONSTRAINT DF_scl_qty DEFAULT 0,
    UnitPrice       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_scl_up DEFAULT 0,   -- 有償支給の単価 (税込)
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_scl_amt DEFAULT 0,
    SuppliedDate    DATE           NULL,
    /* 支給で在庫を減らしたときの在庫移動 */
    InventoryMoveId INT            NULL,
    Remarks         NVARCHAR(200)  NULL,
    CONSTRAINT PK_t_subcontract_line PRIMARY KEY (SubcontractLineId),
    CONSTRAINT UQ_t_subcontract_line UNIQUE (SubcontractId, [LineNo]),
    CONSTRAINT FK_scl_head FOREIGN KEY (SubcontractId) REFERENCES dbo.t_subcontract_order(SubcontractId) ON DELETE CASCADE,
    CONSTRAINT FK_scl_product FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode),
    CONSTRAINT CK_scl_qty CHECK (SupplyQty > 0)
);
GO

/*--- 33-7. 作業区の負荷 (山積み) --------------------------------------
   生産計画から工順を展開し、作業区ごと・日ごとの必要時間を積む。
   能力を超えた日が分かれば、計画を前後にずらす判断ができる。       */
CREATE TABLE dbo.t_workcenter_load (
    LoadId          INT            IDENTITY(1,1) NOT NULL,
    PlanId          INT            NOT NULL,
    WorkcenterCode  NVARCHAR(20)   NOT NULL,
    LoadDate        DATE           NOT NULL,
    CapacityHours   DECIMAL(12,2)  NOT NULL CONSTRAINT DF_wl_cap DEFAULT 0,   -- 能力 (稼働率考慮後)
    LoadHours       DECIMAL(12,2)  NOT NULL CONSTRAINT DF_wl_load DEFAULT 0,  -- 必要時間
    LoadRate        DECIMAL(9,4)   NOT NULL CONSTRAINT DF_wl_rate DEFAULT 0,  -- 負荷率 (%)
    IsOverload      BIT            NOT NULL CONSTRAINT DF_wl_over DEFAULT 0,
    CONSTRAINT PK_t_workcenter_load PRIMARY KEY (LoadId),
    CONSTRAINT UQ_t_workcenter_load UNIQUE (PlanId, WorkcenterCode, LoadDate),
    CONSTRAINT FK_wl_plan FOREIGN KEY (PlanId) REFERENCES dbo.t_production_plan(PlanId) ON DELETE CASCADE,
    CONSTRAINT FK_wl_wc FOREIGN KEY (WorkcenterCode) REFERENCES dbo.m_workcenter(WorkcenterCode)
);
GO

/*====================================================================
 * 34. 既存テーブルへの列の追加
 *==================================================================*/

/*--- 34-1. 工事 : 経営事項審査に必要な項目 ---------------------------*/
IF COL_LENGTH(N'dbo.m_project', N'ConstTypeCode') IS NULL
    ALTER TABLE dbo.m_project ADD ConstTypeCode NVARCHAR(4) NULL;
GO
IF COL_LENGTH(N'dbo.m_project', N'OrderType') IS NULL
    ALTER TABLE dbo.m_project ADD OrderType NVARCHAR(6) NOT NULL CONSTRAINT DF_pj_ordtype DEFAULT N'PRIME';
GO
IF COL_LENGTH(N'dbo.m_project', N'IsPublicWork') IS NULL
    ALTER TABLE dbo.m_project ADD IsPublicWork BIT NOT NULL CONSTRAINT DF_pj_public DEFAULT 0;
GO
IF COL_LENGTH(N'dbo.m_project', N'ChiefEngineerId') IS NULL
    ALTER TABLE dbo.m_project ADD ChiefEngineerId INT NULL;
GO
IF COL_LENGTH(N'dbo.m_project', N'EngineerRole') IS NULL
    ALTER TABLE dbo.m_project ADD EngineerRole NVARCHAR(10) NULL;   -- CHIEF 主任 / SUPER 監理
GO
IF COL_LENGTH(N'dbo.m_project', N'CompletionFiscalYear') IS NULL
    ALTER TABLE dbo.m_project ADD CompletionFiscalYear INT NULL;    -- 完成工事高を計上した年度
GO
IF COL_LENGTH(N'dbo.m_project', N'IsKeishinTarget') IS NULL
    ALTER TABLE dbo.m_project ADD IsKeishinTarget BIT NOT NULL CONSTRAINT DF_pj_ksn DEFAULT 1;
GO
IF COL_LENGTH(N'dbo.m_project', N'EstimateId') IS NULL
    ALTER TABLE dbo.m_project ADD EstimateId INT NULL;              -- 受注のもとになった積算
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_pj_ordtype')
    ALTER TABLE dbo.m_project ADD CONSTRAINT CK_pj_ordtype CHECK (OrderType IN (N'PRIME', N'SUB'));
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_pj_consttype')
    ALTER TABLE dbo.m_project ADD CONSTRAINT FK_pj_consttype
        FOREIGN KEY (ConstTypeCode) REFERENCES dbo.m_construction_type(ConstTypeCode);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_pj_engineer')
    ALTER TABLE dbo.m_project ADD CONSTRAINT FK_pj_engineer
        FOREIGN KEY (ChiefEngineerId) REFERENCES dbo.m_engineer(EngineerId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_pj_estimate')
    ALTER TABLE dbo.m_project ADD CONSTRAINT FK_pj_estimate
        FOREIGN KEY (EstimateId) REFERENCES dbo.t_estimate(EstimateId);
GO

/*--- 34-2. 品目 : 所要量計算に必要な項目 -----------------------------*/
IF COL_LENGTH(N'dbo.m_product', N'SourceType') IS NULL
    ALTER TABLE dbo.m_product ADD SourceType NVARCHAR(8) NOT NULL CONSTRAINT DF_pr_src DEFAULT N'BUY';
GO
IF COL_LENGTH(N'dbo.m_product', N'LeadTimeDays') IS NULL
    ALTER TABLE dbo.m_product ADD LeadTimeDays INT NOT NULL CONSTRAINT DF_pr_lead DEFAULT 0;
GO
IF COL_LENGTH(N'dbo.m_product', N'SafetyStock') IS NULL
    ALTER TABLE dbo.m_product ADD SafetyStock DECIMAL(18,3) NOT NULL CONSTRAINT DF_pr_safe DEFAULT 0;
GO
IF COL_LENGTH(N'dbo.m_product', N'LotSize') IS NULL
    ALTER TABLE dbo.m_product ADD LotSize DECIMAL(18,3) NOT NULL CONSTRAINT DF_pr_lotsize DEFAULT 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_pr_src')
    ALTER TABLE dbo.m_product ADD CONSTRAINT CK_pr_src CHECK (SourceType IN (N'MAKE', N'BUY', N'SUBCON'));
GO

/*--- 34-3. 部品表 : ロス率 -------------------------------------------*/
IF COL_LENGTH(N'dbo.m_product_component', N'LossRate') IS NULL
    ALTER TABLE dbo.m_product_component ADD LossRate DECIMAL(7,4) NOT NULL CONSTRAINT DF_pc_loss DEFAULT 0;
GO

/*--- 34-4. 標準工順 : 作業区と段取時間 -------------------------------*/
IF COL_LENGTH(N'dbo.m_product_process', N'WorkcenterCode') IS NULL
    ALTER TABLE dbo.m_product_process ADD WorkcenterCode NVARCHAR(20) NULL;
GO
IF COL_LENGTH(N'dbo.m_product_process', N'SetupHours') IS NULL
    ALTER TABLE dbo.m_product_process ADD SetupHours DECIMAL(9,2) NOT NULL CONSTRAINT DF_pp_setup DEFAULT 0;
GO
IF COL_LENGTH(N'dbo.m_product_process', N'IsSubcontract') IS NULL
    ALTER TABLE dbo.m_product_process ADD IsSubcontract BIT NOT NULL CONSTRAINT DF_pp_sub DEFAULT 0;
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_pp_workcenter')
    ALTER TABLE dbo.m_product_process ADD CONSTRAINT FK_pp_workcenter
        FOREIGN KEY (WorkcenterCode) REFERENCES dbo.m_workcenter(WorkcenterCode);
GO

/*--- 34-5. 製造ロット : 生産計画と外注への紐づけ ---------------------*/
IF COL_LENGTH(N'dbo.t_lot', N'PlanLineId') IS NULL
    ALTER TABLE dbo.t_lot ADD PlanLineId INT NULL;
GO
IF COL_LENGTH(N'dbo.t_lot', N'MrpResultId') IS NULL
    ALTER TABLE dbo.t_lot ADD MrpResultId INT NULL;
GO

PRINT N'04_industry_schema.sql : 工事・製造の追加テーブルを作成しました。';
GO
