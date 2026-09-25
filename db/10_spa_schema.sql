/* ==================================================================
   10. 製造小売 (SPA) 方式

   作ったものを自分の店で売る形。
   いまの仕組みは「製造」と「物販」が別々に動いていて、
   その間 ―― 作った原価をいくらの商品として店に置くか、
   いつ何をいくつ作るか ―― が繋がっていない。
   ここで繋ぐ。

     m_store            店舗
     t_store_stock      店舗ごと・商品ごとの在庫と、投入数・販売数
     t_store_move       店舗在庫の動き (本部出荷・店舗間移動・店頭売上・返品・調整)
     t_sales_plan       販売計画 (ヘッダ)
     t_sales_plan_line  販売計画の明細 (店舗 × 商品 × 月)
     t_product_cost     製造ロットの原価を商品原価へ引き継いだ記録

   店舗在庫を t_inventory に相乗りさせなかった理由
     t_inventory の主キーは (ProductCode, StockState) で、店舗の軸が無い。
     ここへ店舗コードを足すと主キーが変わり、いまの在庫・製造・所要量計算が
     すべて影響を受ける。倉庫 (本部) の在庫はそのまま t_inventory に残し、
     店舗の在庫は別の表に持たせる。本部から店舗への出荷で、
     t_inventory から減らして t_store_stock へ移す。

   消化率
     投入数 (店舗に入れた数) に対して、どれだけ売れたか。
     アパレル・小売でいちばん見られる指標で、
     売れ残りの多い商品・店舗がそのまま次の生産計画の誤りになる。
     ReceivedQty と SoldQty を店舗在庫に持たせて、いつでも出せるようにする。

   このファイルは何度流しても安全にしてある。
   ================================================================== */

USE [ExpenseAccountingDb];
GO

SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

/*--- 10-0. 業態の指定を広げる --------------------------------------
   m_feature.BusinessType は 1 つの業態しか書けない長さだった。
   製造小売は「製造」と「物販」の両方があって初めて成り立つ機能なので、
   MANUFACTURING+RETAIL のように連ねて書けるよう広げておく。
   (判定は Feature.IsEnabledFor が行う)                              */

IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID('dbo.m_feature')
             AND name = N'BusinessType' AND max_length < 160)
    ALTER TABLE dbo.m_feature ALTER COLUMN BusinessType NVARCHAR(80) NULL;
GO

/*--- 10-1. 店舗 ----------------------------------------------------*/

IF OBJECT_ID('dbo.m_store', 'U') IS NULL
CREATE TABLE dbo.m_store (
    StoreCode       NVARCHAR(20)   NOT NULL,
    StoreName       NVARCHAR(80)   NOT NULL,
    StoreKana       NVARCHAR(80)   NULL,

    /* DIRECT 直営 / FC フランチャイズ / EC ネット / OUTLET アウトレット */
    StoreType       NVARCHAR(20)   NOT NULL CONSTRAINT DF_str_type DEFAULT (N'DIRECT'),

    /* 売上・粗利をどの部門に集めるか。部門別の損益とつながる */
    DeptCode        NVARCHAR(10)   NULL,

    AreaName        NVARCHAR(40)   NULL,
    /* 売場面積 (㎡)。面積あたり売上を出すために持つ */
    FloorSpace      DECIMAL(9,2)   NULL,

    OpenDate        DATE           NULL,
    CloseDate       DATE           NULL,

    Remarks         NVARCHAR(400)  NULL,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_str_ord DEFAULT (0),
    IsActive        BIT            NOT NULL CONSTRAINT DF_str_act DEFAULT (1),
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_str_cre DEFAULT (SYSDATETIME()),
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_str_upd DEFAULT (SYSDATETIME()),
    RowVer          ROWVERSION     NOT NULL,

    CONSTRAINT PK_m_store PRIMARY KEY (StoreCode),
    CONSTRAINT FK_str_dept FOREIGN KEY (DeptCode) REFERENCES dbo.m_department(DeptCode)
);
GO

/*--- 10-2. 店舗ごとの在庫 ------------------------------------------*/

IF OBJECT_ID('dbo.t_store_stock', 'U') IS NULL
CREATE TABLE dbo.t_store_stock (
    StoreCode       NVARCHAR(20)   NOT NULL,
    ProductCode     NVARCHAR(20)   NOT NULL,

    Quantity        DECIMAL(18,3)  NOT NULL CONSTRAINT DF_sst_qty DEFAULT (0),
    UnitCost        DECIMAL(18,4)  NOT NULL CONSTRAINT DF_sst_cst DEFAULT (0),
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sst_amt DEFAULT (0),

    /* 消化率のための累計。
       ReceivedQty は本部から入れた数 (返品で戻したぶんは引く)、
       SoldQty は店頭で売れた数。Quantity は現在庫なので、
       過去に売り切った商品の消化率は現在庫からは復元できない */
    ReceivedQty     DECIMAL(18,3)  NOT NULL CONSTRAINT DF_sst_rcv DEFAULT (0),
    SoldQty         DECIMAL(18,3)  NOT NULL CONSTRAINT DF_sst_sld DEFAULT (0),
    SalesAmount     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sst_sam DEFAULT (0),
    CostAmount      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_sst_cam DEFAULT (0),

    FirstReceivedAt DATE           NULL,
    LastSoldAt      DATE           NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_sst_upd DEFAULT (SYSDATETIME()),
    RowVer          ROWVERSION     NOT NULL,

    CONSTRAINT PK_t_store_stock PRIMARY KEY (StoreCode, ProductCode),
    CONSTRAINT FK_sst_store FOREIGN KEY (StoreCode) REFERENCES dbo.m_store(StoreCode),
    CONSTRAINT FK_sst_prod  FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_sst_prod')
CREATE INDEX IX_sst_prod ON dbo.t_store_stock (ProductCode);
GO

/*--- 10-3. 店舗在庫の動き ------------------------------------------*/

IF OBJECT_ID('dbo.t_store_move', 'U') IS NULL
CREATE TABLE dbo.t_store_move (
    MoveId          INT            IDENTITY(1,1) NOT NULL,
    MoveDate        DATE           NOT NULL,

    /* SHIP     本部 → 店舗の出荷
       TRANSFER 店舗 → 店舗の移動
       SALE     店頭での売上
       RETURN   店舗 → 本部の返品
       ADJUST   棚卸による調整 */
    MoveType        NVARCHAR(20)   NOT NULL,

    FromStoreCode   NVARCHAR(20)   NULL,
    ToStoreCode     NVARCHAR(20)   NULL,

    ProductCode     NVARCHAR(20)   NOT NULL,
    Quantity        DECIMAL(18,3)  NOT NULL,
    UnitCost        DECIMAL(18,4)  NOT NULL CONSTRAINT DF_smv_cst DEFAULT (0),
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_smv_amt DEFAULT (0),

    /* 売上のときだけ入る。値引きして売ることがあるので、
       商品マスタの標準売価ではなく実際に売れた値を残す */
    SalePrice       DECIMAL(18,2)  NULL,
    SaleAmount      DECIMAL(18,2)  NULL,

    SourceType      NVARCHAR(40)   NULL,
    SourceId        INT            NULL,
    Description     NVARCHAR(200)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_smv_cre DEFAULT (SYSDATETIME()),
    CreatedByUserId INT            NULL,

    CONSTRAINT PK_t_store_move PRIMARY KEY (MoveId),
    CONSTRAINT FK_smv_from FOREIGN KEY (FromStoreCode) REFERENCES dbo.m_store(StoreCode),
    CONSTRAINT FK_smv_to   FOREIGN KEY (ToStoreCode)   REFERENCES dbo.m_store(StoreCode),
    CONSTRAINT FK_smv_prod FOREIGN KEY (ProductCode)   REFERENCES dbo.m_product(ProductCode),
    CONSTRAINT FK_smv_user FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_smv_date')
CREATE INDEX IX_smv_date ON dbo.t_store_move (MoveDate DESC, MoveId DESC);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_smv_prod')
CREATE INDEX IX_smv_prod ON dbo.t_store_move (ProductCode, MoveDate);
GO

/*--- 10-4. 販売計画 ------------------------------------------------*/

IF OBJECT_ID('dbo.t_sales_plan', 'U') IS NULL
CREATE TABLE dbo.t_sales_plan (
    PlanId          INT            IDENTITY(1,1) NOT NULL,
    PlanNo          NVARCHAR(40)   NOT NULL,
    Title           NVARCHAR(120)  NOT NULL,

    PlanFrom        DATE           NOT NULL,
    PlanTo          DATE           NOT NULL,

    /* DRAFT 作成中 / FIXED 確定 (確定したものだけ生産計画へ展開できる) */
    Status          NVARCHAR(20)   NOT NULL CONSTRAINT DF_spl_sts DEFAULT (N'DRAFT'),
    FixedAt         DATETIME2(0)   NULL,
    FixedByUserId   INT            NULL,

    /* 展開して作った生産計画。作り直すときは古いほうを消す目印になる */
    ProductionPlanId INT           NULL,
    ReleasedAt      DATETIME2(0)   NULL,

    Remarks         NVARCHAR(400)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_spl_cre DEFAULT (SYSDATETIME()),
    CreatedByUserId INT            NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_spl_upd DEFAULT (SYSDATETIME()),
    RowVer          ROWVERSION     NOT NULL,

    CONSTRAINT PK_t_sales_plan PRIMARY KEY (PlanId),
    CONSTRAINT UQ_t_sales_plan_no UNIQUE (PlanNo),
    CONSTRAINT FK_spl_fixed FOREIGN KEY (FixedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT FK_spl_user  FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId)
);
GO

IF OBJECT_ID('dbo.t_sales_plan_line', 'U') IS NULL
CREATE TABLE dbo.t_sales_plan_line (
    PlanLineId      INT            IDENTITY(1,1) NOT NULL,
    PlanId          INT            NOT NULL,
    [LineNo]        INT            NOT NULL,

    /* 空なら全店ぶんの計画。店舗別に配分して初めて出荷数が決まる */
    StoreCode       NVARCHAR(20)   NULL,
    ProductCode     NVARCHAR(20)   NOT NULL,

    /* yyyy-MM。月より細かい計画は、いまの生産計画が月単位なので持たない */
    TargetMonth     NVARCHAR(7)    NOT NULL,

    PlanQty         DECIMAL(18,3)  NOT NULL CONSTRAINT DF_spn_qty DEFAULT (0),
    PlanPrice       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_spn_prc DEFAULT (0),
    PlanAmount      DECIMAL(18,2)  NOT NULL CONSTRAINT DF_spn_amt DEFAULT (0),

    /* 生産計画へ渡した数。計画数そのままではなく、
       在庫と安全在庫を差し引いた正味所要量が入る */
    ReleasedQty     DECIMAL(18,3)  NOT NULL CONSTRAINT DF_spn_rel DEFAULT (0),

    Remarks         NVARCHAR(200)  NULL,

    CONSTRAINT PK_t_sales_plan_line PRIMARY KEY (PlanLineId),
    CONSTRAINT FK_spn_plan  FOREIGN KEY (PlanId) REFERENCES dbo.t_sales_plan(PlanId) ON DELETE CASCADE,
    CONSTRAINT FK_spn_store FOREIGN KEY (StoreCode) REFERENCES dbo.m_store(StoreCode),
    CONSTRAINT FK_spn_prod  FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_spn_plan')
CREATE INDEX IX_spn_plan ON dbo.t_sales_plan_line (PlanId, [LineNo]);
GO

/*--- 10-5. 生産計画から販売計画へ戻れるようにする -------------------
   生産計画の明細は、もともと「何をもとに作った数か」を
   DemandType と SalesQuotationId で持っている。
   販売計画から作ったものを見分けられるよう、参照先を足す。       */

IF NOT EXISTS (SELECT 1 FROM sys.columns
               WHERE object_id = OBJECT_ID('dbo.t_production_plan_line')
                 AND name = N'SalesPlanLineId')
    ALTER TABLE dbo.t_production_plan_line ADD SalesPlanLineId INT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ppl_splan')
    ALTER TABLE dbo.t_production_plan_line
        ADD CONSTRAINT FK_ppl_splan FOREIGN KEY (SalesPlanLineId)
            REFERENCES dbo.t_sales_plan_line(PlanLineId);
GO

/* 需要区分は ORDER / FORECAST / SAFETY しか許していなかった。
   販売計画から作った行を見分けられるよう SALES_PLAN を足す。
   足さないと、展開した瞬間に CHECK 制約で落ちる (実際に落ちた)。 */
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_ppl_dt')
    ALTER TABLE dbo.t_production_plan_line DROP CONSTRAINT CK_ppl_dt;
GO

ALTER TABLE dbo.t_production_plan_line WITH CHECK
    ADD CONSTRAINT CK_ppl_dt CHECK
        (DemandType IN (N'ORDER', N'FORECAST', N'SAFETY', N'SALES_PLAN'));
GO

/*--- 10-6. 製造原価の引き継ぎ --------------------------------------
   製造ロットが完成すると、そのロットの単価が決まる。
   その単価を商品の原価として引き継がないと、
   店で売ったときの粗利が標準原価のままになり、実際とずれる。
   上書きした記録を残して、あとから「いつ、どのロットで変えたか」を追えるようにする。 */

IF OBJECT_ID('dbo.t_product_cost', 'U') IS NULL
CREATE TABLE dbo.t_product_cost (
    CostId          INT            IDENTITY(1,1) NOT NULL,
    ProductCode     NVARCHAR(20)   NOT NULL,
    AppliedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pcs_at DEFAULT (SYSDATETIME()),

    LotId           INT            NULL,
    LotNo           NVARCHAR(20)   NULL,
    CompletedQty    DECIMAL(18,3)  NOT NULL CONSTRAINT DF_pcs_qty DEFAULT (0),
    LotUnitCost     DECIMAL(18,4)  NOT NULL CONSTRAINT DF_pcs_luc DEFAULT (0),

    BeforeCost      DECIMAL(18,4)  NOT NULL CONSTRAINT DF_pcs_bef DEFAULT (0),
    AfterCost       DECIMAL(18,4)  NOT NULL CONSTRAINT DF_pcs_aft DEFAULT (0),

    /* LATEST  直近の完成ロットの単価をそのまま使う
       AVERAGE 完成したロットの加重平均を使う */
    Method          NVARCHAR(20)   NOT NULL CONSTRAINT DF_pcs_mtd DEFAULT (N'LATEST'),

    Remarks         NVARCHAR(200)  NULL,
    AppliedByUserId INT            NULL,

    CONSTRAINT PK_t_product_cost PRIMARY KEY (CostId),
    CONSTRAINT FK_pcs_prod FOREIGN KEY (ProductCode) REFERENCES dbo.m_product(ProductCode),
    CONSTRAINT FK_pcs_user FOREIGN KEY (AppliedByUserId) REFERENCES dbo.m_user(UserId)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_pcs_prod')
CREATE INDEX IX_pcs_prod ON dbo.t_product_cost (ProductCode, AppliedAt DESC);
GO

/*--- 10-7. 機能 ----------------------------------------------------
   BusinessType に 2 つ連ねてあるのは
   「製造と物販の両方を使っている会社にだけ出す」という意味。
   作るだけの会社にも、仕入れて売るだけの会社にも、この画面は要らない。 */

IF NOT EXISTS (SELECT 1 FROM dbo.m_feature WHERE FeatureKey = N'spa.store')
INSERT INTO dbo.m_feature
 (FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType, DisplayOrder)
VALUES (N'spa.store', N'店舗・店舗在庫', N'製造小売',
        N'店舗を登録し、本部から店舗への出荷・店舗間の移動と店舗ごとの在庫を見る',
        N'ADMIN,ACCOUNTING,MANAGER,EMPLOYEE', N'MANUFACTURING+RETAIL', 240);
GO

IF NOT EXISTS (SELECT 1 FROM dbo.m_feature WHERE FeatureKey = N'spa.salesplan')
INSERT INTO dbo.m_feature
 (FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType, DisplayOrder)
VALUES (N'spa.salesplan', N'販売計画', N'製造小売',
        N'店舗 × 商品 × 月の販売計画を立て、在庫を差し引いた正味所要量で生産計画へ展開する',
        N'ADMIN,ACCOUNTING,MANAGER', N'MANUFACTURING+RETAIL', 241);
GO

IF NOT EXISTS (SELECT 1 FROM dbo.m_feature WHERE FeatureKey = N'spa.sellthrough')
INSERT INTO dbo.m_feature
 (FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType, DisplayOrder)
VALUES (N'spa.sellthrough', N'店舗売上・消化率', N'製造小売',
        N'店頭売上を登録し、店舗別・商品別の売上と粗利、消化率 (売れ残り) を見る。製造原価の商品への引き継ぎもここで行う',
        N'ADMIN,ACCOUNTING,MANAGER', N'MANUFACTURING+RETAIL', 242);
GO

/*--- 10-8. 設定 ----------------------------------------------------*/

IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'SPA_SELLTHROUGH_WARN')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'SPA_SELLTHROUGH_WARN', N'60', N'消化率がこの % を下回ると注意を出す');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'SPA_COST_METHOD')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'SPA_COST_METHOD', N'LATEST', N'製造ロットの原価を商品原価へ引き継ぐ方法 (LATEST=直近ロット / AVERAGE=加重平均)');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'SPA_PLAN_USE_SAFETY')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'SPA_PLAN_USE_SAFETY', N'1', N'生産計画へ展開するとき安全在庫を上乗せする (1=する / 0=しない)');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'SPA_STOCK_ACCOUNT')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'SPA_STOCK_ACCOUNT', N'1350', N'店舗在庫を計上する勘定科目');
GO
