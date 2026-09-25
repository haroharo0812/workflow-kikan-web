/* ==================================================================
   07. 表示レイアウトの設定 (BI 画面 / 帳票)

   画面の見た目を、プログラムを直さずに変えられるようにする。

     m_bi_layout             BI 画面 1 枚ぶんの設定 (何列で並べるか等)
     m_bi_layout_card        その中のカード 1 枚 (どの指標を、どの形で出すか)
     m_report_layout         帳票 1 種類ぶんの用紙と書式
     m_report_layout_column  その帳票の列 (出す / 出さない・順・幅・寄せ・書式)

   「どんな指標があるか」「どんな列があり得るか」はプログラム側が持つ
   (C# は ReportCatalog / BiMetricCatalog、JS は report-catalog.js)。
   この表に入れるのは、利用者が既定から変えた内容だけ。
   だから列が増えても、この表を作り直す必要はない。

   持ち主 (OwnerUserId) が NULL の行は全社の既定。
   利用者ごとの行があれば、そちらが優先される。

   このファイルは何度流しても安全にしてある。
   既にあるデータベースへ後から足せるよう、すべてに存在チェックを付けている。
   ================================================================== */

USE [ExpenseAccountingDb];
GO

/* フィルター付きの索引 (WHERE の付いた UNIQUE INDEX) を作るには
   この 2 つが ON である必要がある。アプリの接続は既定で ON だが、
   sqlcmd で流すと OFF のまま入ってきて失敗する。
   接続ごとの設定なので、ここで一度入れておけば以降のまとまりにも効く。 */
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

/*--- 7-1. BI 画面の表示設定 ----------------------------------------*/

IF OBJECT_ID('dbo.m_bi_layout', 'U') IS NULL
CREATE TABLE dbo.m_bi_layout (
    LayoutId      INT            IDENTITY(1,1) NOT NULL,
    LayoutName    NVARCHAR(60)   NOT NULL,
    /* NULL = 全社の既定。値が入っていればその利用者だけの設定 */
    OwnerUserId   INT            NULL,
    Description   NVARCHAR(200)  NULL,
    /* カードを横に何枚並べるか (1〜3) */
    ColumnCount   INT            NOT NULL CONSTRAINT DF_bil_cols DEFAULT 2,
    /* カード 1 枚の高さ (ピクセル)。ブラウザ版も同じ値を使う */
    CardHeight    INT            NOT NULL CONSTRAINT DF_bil_height DEFAULT 260,
    /* 上部の数字 (売上高・営業利益) を出すか */
    ShowKpi       BIT            NOT NULL CONSTRAINT DF_bil_kpi DEFAULT 1,
    IsDefault     BIT            NOT NULL CONSTRAINT DF_bil_def DEFAULT 0,
    CreatedAt     DATETIME2(0)   NOT NULL CONSTRAINT DF_bil_cre DEFAULT SYSDATETIME(),
    UpdatedAt     DATETIME2(0)   NOT NULL CONSTRAINT DF_bil_upd DEFAULT SYSDATETIME(),
    CONSTRAINT PK_m_bi_layout PRIMARY KEY (LayoutId),
    CONSTRAINT FK_bil_user FOREIGN KEY (OwnerUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_bil_cols CHECK (ColumnCount BETWEEN 1 AND 3),
    CONSTRAINT CK_bil_height CHECK (CardHeight BETWEEN 140 AND 800)
);
GO

/* 同じ持ち主が同じ名前を二つ持たないようにする。
   OwnerUserId は NULL を取るため、フィルター付きの索引を 2 本に分ける。 */
IF OBJECT_ID('dbo.m_bi_layout', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_bil_name_user')
CREATE UNIQUE INDEX UQ_bil_name_user ON dbo.m_bi_layout (OwnerUserId, LayoutName)
    WHERE OwnerUserId IS NOT NULL;
GO
IF OBJECT_ID('dbo.m_bi_layout', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_bil_name_common')
CREATE UNIQUE INDEX UQ_bil_name_common ON dbo.m_bi_layout (LayoutName)
    WHERE OwnerUserId IS NULL;
GO

IF OBJECT_ID('dbo.m_bi_layout_card', 'U') IS NULL
CREATE TABLE dbo.m_bi_layout_card (
    LayoutId      INT            NOT NULL,
    CardNo        INT            NOT NULL,
    /* 何を出すか。BiMetricCatalog / bi-catalog.js が持つキー */
    MetricKey     NVARCHAR(40)   NOT NULL,
    /* カードの見出し。空なら指標の既定の名前を使う */
    Title         NVARCHAR(60)   NULL,
    /* どの形で出すか : BAR 棒 / LINE 折れ線 / HBAR 横棒 / PIE 円 / TABLE 表 */
    ChartKind     NVARCHAR(10)   NOT NULL CONSTRAINT DF_bic_kind DEFAULT N'BAR',
    /* 上位何件までにするか。0 = すべて */
    TopN          INT            NOT NULL CONSTRAINT DF_bic_top DEFAULT 0,
    /* 横に何列ぶんを占めるか (1〜3) */
    ColumnSpan    INT            NOT NULL CONSTRAINT DF_bic_span DEFAULT 1,
    ShowLegend    BIT            NOT NULL CONSTRAINT DF_bic_legend DEFAULT 1,
    /* 棒や点のそばに数字を書くか */
    ShowValue     BIT            NOT NULL CONSTRAINT DF_bic_value DEFAULT 0,
    /* NONE そのまま / DESC 大きい順 / ASC 小さい順 */
    SortMode      NVARCHAR(10)   NOT NULL CONSTRAINT DF_bic_sort DEFAULT N'NONE',
    DisplayOrder  INT            NOT NULL CONSTRAINT DF_bic_order DEFAULT 0,
    IsVisible     BIT            NOT NULL CONSTRAINT DF_bic_vis DEFAULT 1,
    CONSTRAINT PK_m_bi_layout_card PRIMARY KEY (LayoutId, CardNo),
    CONSTRAINT FK_bic_layout FOREIGN KEY (LayoutId)
        REFERENCES dbo.m_bi_layout(LayoutId) ON DELETE CASCADE,
    CONSTRAINT CK_bic_kind CHECK (ChartKind IN (N'BAR', N'LINE', N'HBAR', N'PIE', N'TABLE')),
    CONSTRAINT CK_bic_sort CHECK (SortMode IN (N'NONE', N'DESC', N'ASC')),
    CONSTRAINT CK_bic_span CHECK (ColumnSpan BETWEEN 1 AND 3),
    CONSTRAINT CK_bic_top CHECK (TopN >= 0)
);
GO

/*--- 7-2. 帳票レイアウト -------------------------------------------*/

IF OBJECT_ID('dbo.m_report_layout', 'U') IS NULL
CREATE TABLE dbo.m_report_layout (
    LayoutId        INT            IDENTITY(1,1) NOT NULL,
    /* どの帳票の設定か。ReportCatalog / report-catalog.js が持つキー */
    ReportKey       NVARCHAR(40)   NOT NULL,
    LayoutName      NVARCHAR(60)   NOT NULL,
    /* NULL = 全社の既定 */
    OwnerUserId     INT            NULL,
    /* 表題。空なら帳票の既定の名前を使う */
    Title           NVARCHAR(120)  NULL,

    /*--- 用紙 ---*/
    PaperSize       NVARCHAR(10)   NOT NULL CONSTRAINT DF_rpl_paper DEFAULT N'A4',
    Orientation     NVARCHAR(10)   NOT NULL CONSTRAINT DF_rpl_orient DEFAULT N'PORTRAIT',
    MarginTopMm     INT            NOT NULL CONSTRAINT DF_rpl_mt DEFAULT 15,
    MarginBottomMm  INT            NOT NULL CONSTRAINT DF_rpl_mb DEFAULT 15,
    MarginLeftMm    INT            NOT NULL CONSTRAINT DF_rpl_ml DEFAULT 12,
    MarginRightMm   INT            NOT NULL CONSTRAINT DF_rpl_mr DEFAULT 12,
    FontSize        DECIMAL(4,1)   NOT NULL CONSTRAINT DF_rpl_font DEFAULT 9.0,

    /*--- 見出しと脚注 ---*/
    HeaderText      NVARCHAR(200)  NULL,
    FooterText      NVARCHAR(200)  NULL,
    ShowCompanyName BIT            NOT NULL CONSTRAINT DF_rpl_comp DEFAULT 1,
    ShowPrintedAt   BIT            NOT NULL CONSTRAINT DF_rpl_pat DEFAULT 1,
    ShowPageNo      BIT            NOT NULL CONSTRAINT DF_rpl_page DEFAULT 1,
    /* ページをまたいだとき、列の見出しを繰り返すか */
    RepeatHeader    BIT            NOT NULL CONSTRAINT DF_rpl_rep DEFAULT 1,
    /* 1 行おきに薄く色を敷くか */
    ZebraStripe     BIT            NOT NULL CONSTRAINT DF_rpl_zebra DEFAULT 0,
    GridLines       BIT            NOT NULL CONSTRAINT DF_rpl_grid DEFAULT 1,
    /* 最終行に合計を出すか */
    ShowTotalRow    BIT            NOT NULL CONSTRAINT DF_rpl_total DEFAULT 1,

    IsDefault       BIT            NOT NULL CONSTRAINT DF_rpl_def DEFAULT 0,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_rpl_cre DEFAULT SYSDATETIME(),
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_rpl_upd DEFAULT SYSDATETIME(),
    CONSTRAINT PK_m_report_layout PRIMARY KEY (LayoutId),
    CONSTRAINT FK_rpl_user FOREIGN KEY (OwnerUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_rpl_paper CHECK (PaperSize IN (N'A3', N'A4', N'A5', N'B4', N'B5', N'LETTER')),
    CONSTRAINT CK_rpl_orient CHECK (Orientation IN (N'PORTRAIT', N'LANDSCAPE')),
    CONSTRAINT CK_rpl_font CHECK (FontSize BETWEEN 6.0 AND 20.0),
    CONSTRAINT CK_rpl_margin CHECK (MarginTopMm BETWEEN 0 AND 60 AND MarginBottomMm BETWEEN 0 AND 60
                               AND MarginLeftMm BETWEEN 0 AND 60 AND MarginRightMm BETWEEN 0 AND 60)
);
GO

IF OBJECT_ID('dbo.m_report_layout', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_rpl_name_user')
CREATE UNIQUE INDEX UQ_rpl_name_user ON dbo.m_report_layout (ReportKey, OwnerUserId, LayoutName)
    WHERE OwnerUserId IS NOT NULL;
GO
IF OBJECT_ID('dbo.m_report_layout', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_rpl_name_common')
CREATE UNIQUE INDEX UQ_rpl_name_common ON dbo.m_report_layout (ReportKey, LayoutName)
    WHERE OwnerUserId IS NULL;
GO

IF OBJECT_ID('dbo.m_report_layout_column', 'U') IS NULL
CREATE TABLE dbo.m_report_layout_column (
    LayoutId      INT            NOT NULL,
    /* 画面の列の名前と同じ。これで実データと結び付ける */
    ColumnKey     NVARCHAR(40)   NOT NULL,
    /* 見出し。空なら帳票の定義にある既定の見出しを使う */
    Caption       NVARCHAR(60)   NULL,
    DisplayOrder  INT            NOT NULL CONSTRAINT DF_rpc_order DEFAULT 0,
    /* 印刷したときの幅 (mm)。Excel では文字数に換算する */
    WidthMm       DECIMAL(6,1)   NOT NULL CONSTRAINT DF_rpc_width DEFAULT 25.0,
    Align         NVARCHAR(10)   NOT NULL CONSTRAINT DF_rpc_align DEFAULT N'LEFT',
    /* TEXT / MONEY / NUMBER / DATE / PERCENT */
    ValueFormat   NVARCHAR(10)   NOT NULL CONSTRAINT DF_rpc_fmt DEFAULT N'TEXT',
    IsVisible     BIT            NOT NULL CONSTRAINT DF_rpc_vis DEFAULT 1,
    /* 合計行で足し上げる列か */
    IsTotal       BIT            NOT NULL CONSTRAINT DF_rpc_total DEFAULT 0,
    CONSTRAINT PK_m_report_layout_column PRIMARY KEY (LayoutId, ColumnKey),
    CONSTRAINT FK_rpc_layout FOREIGN KEY (LayoutId)
        REFERENCES dbo.m_report_layout(LayoutId) ON DELETE CASCADE,
    CONSTRAINT CK_rpc_align CHECK (Align IN (N'LEFT', N'CENTER', N'RIGHT')),
    CONSTRAINT CK_rpc_fmt CHECK (ValueFormat IN (N'TEXT', N'MONEY', N'NUMBER', N'DATE', N'PERCENT')),
    CONSTRAINT CK_rpc_width CHECK (WidthMm BETWEEN 5.0 AND 200.0)
);
GO

/*--- 7-3. 機能 -----------------------------------------------------*/

IF NOT EXISTS (SELECT 1 FROM dbo.m_feature WHERE FeatureKey = N'rep.layout')
INSERT INTO dbo.m_feature
 (FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType, DisplayOrder)
VALUES (N'rep.layout', N'帳票レイアウト設定', N'帳票',
        N'帳票ごとに、出す列・順序・幅・寄せ・書式と、用紙や余白を決める',
        N'ACCOUNTING,EXECUTIVE,ADMIN', NULL, 77);
GO

/*--- 7-4. 設定 -----------------------------------------------------*/

IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'REPORT_DEFAULT_PAPER')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'REPORT_DEFAULT_PAPER', N'A4', N'帳票の既定の用紙サイズ');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'REPORT_DEFAULT_FONT_SIZE')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'REPORT_DEFAULT_FONT_SIZE', N'9', N'帳票の既定の文字の大きさ (pt)');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'REPORT_FOOTER_TEXT')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'REPORT_FOOTER_TEXT', N'', N'帳票の脚注に既定で入れる文言 (空なら入れない)');
GO
