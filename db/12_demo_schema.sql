/* ==================================================================
   12. デモデータの切替

   いまのデモデータは、初期化ツールに --demo を付けたときだけ入る。
   一度入れると、入れ直すには作り直すしかない。
   これでは

     ・建設業の会社に見せるのに、物販と製造のデモが混ざっている
     ・本番として使い始めたいのに、デモの伝票が残っている

   のどちらも直せない。画面から切り替えられるようにする。

     t_demo_history   いつ・誰が・どれに切り替えたかの記録

   いまの状態は m_system_config の DEMO_MODE / DEMO_CONST_TYPE に持つ。
   記録を別に残すのは、「本番のつもりだったのに誰かがデモを入れた」
   という事故を後から追えるようにするため。

   デモを消す操作は、伝票データを全部消す。
   マスタ (科目・部門・取引先・商品・利用者) は残す。
   消してよいテーブルの一覧は DemoDataService が持っていて、
   外部キーの向きに沿った順で消す。

   建設業の 29 業種
     建設業法が定める許可業種は、一式 2 と専門 27 の 29 業種。
     m_construction_type に 29 行そろっている。
     業種を選ぶと、その業種の工事・実行予算・原価・出来高のデモを作る。
   ================================================================== */

USE [ExpenseAccountingDb];
GO

SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

/*--- 12-1. 切替の記録 ----------------------------------------------*/

IF OBJECT_ID('dbo.t_demo_history', 'U') IS NULL
CREATE TABLE dbo.t_demo_history (
    HistoryId       INT            IDENTITY(1,1) NOT NULL,
    AppliedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_dmh_at DEFAULT (SYSDATETIME()),

    /* CLEAR 伝票データを消した / APPLY デモデータを入れた */
    Action          NVARCHAR(20)   NOT NULL,

    /* NONE データ無し / STANDARD 総合デモ / CONSTRUCTION 建設業の業種別 */
    Mode            NVARCHAR(20)   NOT NULL,
    ConstTypeCode   NVARCHAR(4)   NULL,
    ConstTypeName   NVARCHAR(80)   NULL,

    DeletedRows     INT            NOT NULL CONSTRAINT DF_dmh_del DEFAULT (0),
    InsertedRows    INT            NOT NULL CONSTRAINT DF_dmh_ins DEFAULT (0),
    /* 消したテーブルと件数を残す。あとで「何が消えたか」を説明できるようにする */
    Detail          NVARCHAR(MAX)  NULL,

    Note            NVARCHAR(400)  NULL,
    AppliedByUserId INT            NULL,

    CONSTRAINT PK_t_demo_history PRIMARY KEY (HistoryId),
    CONSTRAINT FK_dmh_user FOREIGN KEY (AppliedByUserId) REFERENCES dbo.m_user(UserId)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_dmh_at')
CREATE INDEX IX_dmh_at ON dbo.t_demo_history (AppliedAt DESC);
GO

/*--- 12-2. 機能 ----------------------------------------------------*/

IF NOT EXISTS (SELECT 1 FROM dbo.m_feature WHERE FeatureKey = N'sys.demodata')
INSERT INTO dbo.m_feature
 (FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType, DisplayOrder)
VALUES (N'sys.demodata', N'デモデータ切替', N'システム',
        N'デモデータを建設業 29 業種から選んで入れ替える。データ無し (本番開始) への切替もここで行う',
        N'ADMIN', NULL, 362);
GO

/*--- 12-3. 設定 ----------------------------------------------------*/

IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'DEMO_MODE')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'DEMO_MODE', N'STANDARD', N'いま入っているデモデータ (NONE=無し / STANDARD=総合 / CONSTRUCTION=建設業の業種別)');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'DEMO_CONST_TYPE')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'DEMO_CONST_TYPE', N'', N'建設業デモで選んでいる業種コード (m_construction_type)');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'DEMO_CLEAR_KEYWORD')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'DEMO_CLEAR_KEYWORD', N'削除', N'伝票データを消すときに入力させる確認の語');
GO
