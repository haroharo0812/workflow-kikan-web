/* ==================================================================
   09. データベースの負荷と使用状況

   機能が増えてテーブルが 130 を超えたので、
   「どの機能がどれだけ使っているか」を見られるようにする。

     t_db_snapshot        使用状況の記録 1 回ぶん (ファイルの大きさ・合計)
     t_db_snapshot_table  その時点のテーブルごとの値 (行数・サイズ・読み書き)

   テーブルごとの現在値は SQL Server のカタログと動的管理ビュー
   (sys.dm_db_index_usage_stats) から直接読む。表には持たない。

   記録を残す理由
     読み書きの回数はデータベースが閉じると 0 に戻る。
     とくに AUTO_CLOSE が有効だと、最後の接続が切れた時点で消える。
     そのため「いまの値」だけでは増え方が分からない。
     記録を取って差を見る形にしてある。

   このファイルは何度流しても安全にしてある。
   既にあるデータベースへ後から足せるよう、すべてに存在チェックを付けている。
   ================================================================== */

USE [ExpenseAccountingDb];
GO

/* フィルター付きの索引を作るため。アプリの接続は既定で ON だが、
   sqlcmd で流すと OFF のまま入ってきて失敗する。 */
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

/*--- 9-1. 使用状況の記録 (1 回ぶん) --------------------------------*/

IF OBJECT_ID('dbo.t_db_snapshot', 'U') IS NULL
CREATE TABLE dbo.t_db_snapshot (
    SnapshotId      INT            IDENTITY(1,1) NOT NULL,
    SnapshotNo      NVARCHAR(20)   NOT NULL,
    TakenAt         DATETIME2(0)   NOT NULL CONSTRAINT DF_dbs_at DEFAULT (SYSDATETIME()),

    /* どのデータベースを測ったか。会社ごとに分かれているため必ず残す */
    DatabaseName    NVARCHAR(128)  NOT NULL,

    /* MANUAL = 画面から / AUTO = 決算や取込のあとに自動で */
    TakenBy         NVARCHAR(20)   NOT NULL CONSTRAINT DF_dbs_by DEFAULT (N'MANUAL'),

    /*--- ファイル (複数あれば合計) ---*/
    DataSizeKb      BIGINT         NOT NULL CONSTRAINT DF_dbs_dsz DEFAULT (0),
    DataUsedKb      BIGINT         NOT NULL CONSTRAINT DF_dbs_dus DEFAULT (0),
    LogSizeKb       BIGINT         NOT NULL CONSTRAINT DF_dbs_lsz DEFAULT (0),
    LogUsedKb       BIGINT         NOT NULL CONSTRAINT DF_dbs_lus DEFAULT (0),
    DataFileCount   INT            NOT NULL CONSTRAINT DF_dbs_dfc DEFAULT (0),

    /*--- 中身 ---*/
    TableCount      INT            NOT NULL CONSTRAINT DF_dbs_tc  DEFAULT (0),
    TotalRows       BIGINT         NOT NULL CONSTRAINT DF_dbs_tr  DEFAULT (0),
    TotalKb         BIGINT         NOT NULL CONSTRAINT DF_dbs_tk  DEFAULT (0),

    /*--- 読み書き。いつから積み上がった値かを必ず添える ---*/
    TotalReads      BIGINT         NOT NULL CONSTRAINT DF_dbs_rd  DEFAULT (0),
    TotalWrites     BIGINT         NOT NULL CONSTRAINT DF_dbs_wr  DEFAULT (0),
    StatsSinceAt    DATETIME2(0)   NULL,
    StatsAvailable  BIT            NOT NULL CONSTRAINT DF_dbs_sa  DEFAULT (0),

    Note            NVARCHAR(200)  NULL,
    TakenByUserId   INT            NULL,

    CONSTRAINT PK_t_db_snapshot PRIMARY KEY (SnapshotId),
    CONSTRAINT UQ_t_db_snapshot UNIQUE (SnapshotNo),
    CONSTRAINT FK_dbs_user FOREIGN KEY (TakenByUserId) REFERENCES dbo.m_user(UserId)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_dbs_at')
CREATE INDEX IX_dbs_at ON dbo.t_db_snapshot (TakenAt DESC);
GO

/*--- 9-2. 記録したテーブルごとの値 ---------------------------------*/

IF OBJECT_ID('dbo.t_db_snapshot_table', 'U') IS NULL
CREATE TABLE dbo.t_db_snapshot_table (
    SnapshotId      INT            NOT NULL,
    TableName       NVARCHAR(128)  NOT NULL,

    RowCnt          BIGINT         NOT NULL CONSTRAINT DF_dbt_rc DEFAULT (0),
    DataKb          BIGINT         NOT NULL CONSTRAINT DF_dbt_dk DEFAULT (0),
    IndexKb         BIGINT         NOT NULL CONSTRAINT DF_dbt_ik DEFAULT (0),
    TotalKb         BIGINT         NOT NULL CONSTRAINT DF_dbt_tk DEFAULT (0),

    Reads           BIGINT         NOT NULL CONSTRAINT DF_dbt_rd DEFAULT (0),
    Writes          BIGINT         NOT NULL CONSTRAINT DF_dbt_wr DEFAULT (0),
    LastAccessAt    DATETIME2(0)   NULL,

    CONSTRAINT PK_t_db_snapshot_table PRIMARY KEY (SnapshotId, TableName),
    CONSTRAINT FK_dbt_snapshot FOREIGN KEY (SnapshotId)
        REFERENCES dbo.t_db_snapshot(SnapshotId) ON DELETE CASCADE
);
GO

/*--- 9-3. 機能 -----------------------------------------------------*/

IF NOT EXISTS (SELECT 1 FROM dbo.m_feature WHERE FeatureKey = N'sys.dbload')
INSERT INTO dbo.m_feature
 (FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType, DisplayOrder)
VALUES (N'sys.dbload', N'テーブル負荷状況', N'システム',
        N'どの機能がどれだけデータを持ち、どれだけ読み書きされているかを機能名で見る',
        N'ADMIN', NULL, 360);
GO

IF NOT EXISTS (SELECT 1 FROM dbo.m_feature WHERE FeatureKey = N'sys.dbusage')
INSERT INTO dbo.m_feature
 (FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType, DisplayOrder)
VALUES (N'sys.dbusage', N'データベース使用状況', N'システム',
        N'使用状況を記録して残し、いつからどれだけ増えたかを見る',
        N'ADMIN', NULL, 361);
GO

/*--- 9-4. 設定 -----------------------------------------------------*/

IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'DBSTAT_KEEP_MONTHS')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'DBSTAT_KEEP_MONTHS', N'24', N'使用状況の記録を残す月数 (0 なら消さない)');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'DBSTAT_WARN_ROWS')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'DBSTAT_WARN_ROWS', N'1000000', N'この行数を超えたテーブルに注意を出す');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'DBSTAT_WARN_KB')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'DBSTAT_WARN_KB', N'512000', N'この大きさ (KB) を超えたテーブルに注意を出す');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'DBSTAT_WARN_FRAG')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'DBSTAT_WARN_FRAG', N'30', N'この断片化率 (%) を超えた索引に注意を出す');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'DBSTAT_FRAG_MIN_PAGES')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'DBSTAT_FRAG_MIN_PAGES', N'64', N'断片化を見る最小ページ数 (小さい索引は断片化率が当てにならない)');
GO
