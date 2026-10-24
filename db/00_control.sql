/**********************************************************************
 * ワークフロー型基幹システム
 * 00_control.sql : 統制データベース (グループ会社・分散処理)
 *
 * 業務データは会社ごとに別のデータベースへ完全に分離する。
 * このデータベースには「どの会社が存在し、どのデータベースを使うか」と、
 * 分散処理の実行状況だけを置く。業務データは 1 行も持たない。
 *
 * 対象 : Microsoft SQL Server 2019 以降 (Express Edition 可)
 **********************************************************************/

SET NOCOUNT ON;
GO

IF DB_ID(N'ExpenseAccountingCtlDb') IS NULL
BEGIN
    CREATE DATABASE [ExpenseAccountingCtlDb]
        COLLATE Japanese_CI_AS;
END
GO

/* SQL Server Express は新しい DB を AUTO_CLOSE ON で作る。使っていない間に DB が閉じ、
   アプリを起動するたびに開き直して数秒遅れるので OFF にする（既にある DB にも効く） */
IF EXISTS (SELECT 1 FROM sys.databases WHERE name = N'ExpenseAccountingCtlDb' AND is_auto_close_on = 1)
    ALTER DATABASE [ExpenseAccountingCtlDb] SET AUTO_CLOSE OFF;
GO

ALTER DATABASE [ExpenseAccountingCtlDb] SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE;
GO

USE [ExpenseAccountingCtlDb];
GO

/*--------------------------------------------------------------------
 * 既存オブジェクトの削除 (再作成用)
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

IF OBJECT_ID(N'dbo.t_job_log', 'U')       IS NOT NULL DROP TABLE dbo.t_job_log;
IF OBJECT_ID(N'dbo.t_job_shard', 'U')     IS NOT NULL DROP TABLE dbo.t_job_shard;
IF OBJECT_ID(N'dbo.t_job', 'U')           IS NOT NULL DROP TABLE dbo.t_job;
IF OBJECT_ID(N'dbo.t_cluster_node', 'U')  IS NOT NULL DROP TABLE dbo.t_cluster_node;
IF OBJECT_ID(N'dbo.m_shard_rule', 'U')    IS NOT NULL DROP TABLE dbo.m_shard_rule;
IF OBJECT_ID(N'dbo.m_company_user', 'U')  IS NOT NULL DROP TABLE dbo.m_company_user;
IF OBJECT_ID(N'dbo.m_company', 'U')       IS NOT NULL DROP TABLE dbo.m_company;
IF OBJECT_ID(N'dbo.m_control_config', 'U') IS NOT NULL DROP TABLE dbo.m_control_config;
GO

/*====================================================================
 * 1. 統制設定
 *==================================================================*/
CREATE TABLE dbo.m_control_config (
    ConfigKey       NVARCHAR(50)   NOT NULL,
    ConfigValue     NVARCHAR(200)  NOT NULL,
    Description     NVARCHAR(200)  NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_cc_upd DEFAULT SYSDATETIME(),
    CONSTRAINT PK_m_control_config PRIMARY KEY (ConfigKey)
);
GO

/*====================================================================
 * 2. グループ会社
 *
 * ConsolidationScope : FULL   = 連結 (全部連結・非支配株主持分を計上)
 *                      EQUITY = 持分法適用
 *                      NONE   = 連結対象外
 *
 * DatabaseName に書かれたデータベースが、その会社の業務データの
 * すべてである。会社をまたぐ参照は連結処理だけが行い、
 * 通常の業務画面は自社のデータベースしか開かない。
 *==================================================================*/
CREATE TABLE dbo.m_company (
    CompanyCode     NVARCHAR(10)   NOT NULL,
    CompanyName     NVARCHAR(120)  NOT NULL,
    ShortName       NVARCHAR(40)   NOT NULL,
    DatabaseName    NVARCHAR(128)  NOT NULL,      -- 業務データの置き場
    ServerName      NVARCHAR(128)  NULL,          -- 空なら既定の接続先と同じインスタンス
    ParentCompanyCode NVARCHAR(10) NULL,          -- 直接の親会社。親会社自身は NULL
    IsParent        BIT            NOT NULL CONSTRAINT DF_co_parent DEFAULT 0,  -- 連結の頂点 (1 社だけ)
    OwnershipRatio  DECIMAL(7,4)   NOT NULL CONSTRAINT DF_co_own DEFAULT 100,   -- 親から見た議決権比率 (%)
    ConsolidationScope NVARCHAR(10) NOT NULL CONSTRAINT DF_co_scope DEFAULT N'FULL',
    CorporateNumber NVARCHAR(13)   NULL,          -- 法人番号
    InvoiceRegNo    NVARCHAR(14)   NULL,          -- 適格請求書発行事業者登録番号
    FiscalMonth     TINYINT        NOT NULL CONSTRAINT DF_co_fm DEFAULT 3,      -- 決算月
    Address         NVARCHAR(200)  NULL,
    Remarks         NVARCHAR(500)  NULL,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_co_order DEFAULT 100,
    IsActive        BIT            NOT NULL CONSTRAINT DF_co_active DEFAULT 1,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_co_cre DEFAULT SYSDATETIME(),
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_co_upd DEFAULT SYSDATETIME(),
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT PK_m_company PRIMARY KEY (CompanyCode),
    CONSTRAINT UQ_m_company_db UNIQUE (DatabaseName),
    CONSTRAINT FK_co_parent FOREIGN KEY (ParentCompanyCode) REFERENCES dbo.m_company(CompanyCode),
    CONSTRAINT CK_co_scope CHECK (ConsolidationScope IN (N'FULL', N'EQUITY', N'NONE')),
    CONSTRAINT CK_co_own CHECK (OwnershipRatio > 0 AND OwnershipRatio <= 100),
    CONSTRAINT CK_co_fm CHECK (FiscalMonth BETWEEN 1 AND 12),
    CONSTRAINT CK_co_self CHECK (ParentCompanyCode IS NULL OR ParentCompanyCode <> CompanyCode)
);
GO
CREATE INDEX IX_co_parent ON dbo.m_company (ParentCompanyCode);
GO

/*--- 2-2. 会社ごとのログイン許可 --------------------------------------
   行が 1 件も無いログイン ID は、すべての会社を選べる。
   行がある場合は、書かれている会社だけをログイン画面に出す。       */
CREATE TABLE dbo.m_company_user (
    CompanyCode     NVARCHAR(10)   NOT NULL,
    LoginId         NVARCHAR(30)   NOT NULL,
    IsActive        BIT            NOT NULL CONSTRAINT DF_cu_active DEFAULT 1,
    CONSTRAINT PK_m_company_user PRIMARY KEY (CompanyCode, LoginId),
    CONSTRAINT FK_cu_company FOREIGN KEY (CompanyCode) REFERENCES dbo.m_company(CompanyCode) ON DELETE CASCADE
);
GO
CREATE INDEX IX_cu_login ON dbo.m_company_user (LoginId);
GO

/*====================================================================
 * 3. 分散処理 (データクラスタリング / 処理分散)
 *
 * 重い集計を「シャード」という単位に分割し、複数のノード
 * (別プロセス・別 PC でも可) が順に取り出して処理する。
 * 取り出しは UPDATE ... OUTPUT の 1 文で行うため、
 * 同じシャードを 2 つのノードが掴むことはない。
 *==================================================================*/

/*--- 3-1. ノード (処理を実行するプロセス) ---------------------------*/
CREATE TABLE dbo.t_cluster_node (
    NodeId          NVARCHAR(40)   NOT NULL,      -- マシン名 + プロセス ID
    MachineName     NVARCHAR(80)   NOT NULL,
    ProcessId       INT            NOT NULL,
    UserName        NVARCHAR(80)   NULL,
    MaxParallel     INT            NOT NULL CONSTRAINT DF_nd_par DEFAULT 4,    -- 同時に処理するシャード数
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_nd_status DEFAULT N'ONLINE',
    StartedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_nd_start DEFAULT SYSDATETIME(),
    LastHeartbeat   DATETIME2(0)   NOT NULL CONSTRAINT DF_nd_hb DEFAULT SYSDATETIME(),
    DoneShards      INT            NOT NULL CONSTRAINT DF_nd_done DEFAULT 0,
    CONSTRAINT PK_t_cluster_node PRIMARY KEY (NodeId),
    CONSTRAINT CK_nd_status CHECK (Status IN (N'ONLINE', N'BUSY', N'OFFLINE')),
    CONSTRAINT CK_nd_par CHECK (MaxParallel BETWEEN 1 AND 64)
);
GO

/*--- 3-2. シャード分割の規則 ----------------------------------------
   JobType ごとに、どの軸で何分割するかを決めておく。
   SplitBy : COMPANY = 会社ごと / PERIOD = 会計期ごと /
             DEPT    = 部門ごと / TABLE  = テーブルごと /
             PRODUCT = 品目ごと                                       */
CREATE TABLE dbo.m_shard_rule (
    JobType         NVARCHAR(30)   NOT NULL,
    JobName         NVARCHAR(80)   NOT NULL,
    SplitBy         NVARCHAR(12)   NOT NULL,
    MaxShardSize    INT            NOT NULL CONSTRAINT DF_sr_size DEFAULT 1,   -- 1 シャードに束ねる単位数
    DefaultParallel INT            NOT NULL CONSTRAINT DF_sr_par DEFAULT 4,
    Description     NVARCHAR(200)  NULL,
    IsActive        BIT            NOT NULL CONSTRAINT DF_sr_active DEFAULT 1,
    CONSTRAINT PK_m_shard_rule PRIMARY KEY (JobType),
    CONSTRAINT CK_sr_split CHECK (SplitBy IN (N'COMPANY', N'PERIOD', N'DEPT', N'TABLE', N'PRODUCT')),
    CONSTRAINT CK_sr_size CHECK (MaxShardSize >= 1)
);
GO

/*--- 3-3. ジョブ ----------------------------------------------------
   Status : QUEUED    = 待機 (シャードが取り出されるのを待つ)
            RUNNING   = 実行中
            DONE      = 完了
            FAILED    = 失敗したシャードがある
            CANCELED  = 中止                                          */
CREATE TABLE dbo.t_job (
    JobId           INT            IDENTITY(1,1) NOT NULL,
    JobType         NVARCHAR(30)   NOT NULL,
    Title           NVARCHAR(160)  NOT NULL,
    CompanyCode     NVARCHAR(10)   NULL,          -- 対象会社 (全社なら NULL)
    Parameters      NVARCHAR(1000) NULL,          -- JSON
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_job_status DEFAULT N'QUEUED',
    TotalShards     INT            NOT NULL CONSTRAINT DF_job_total DEFAULT 0,
    DoneShards      INT            NOT NULL CONSTRAINT DF_job_done DEFAULT 0,
    FailedShards    INT            NOT NULL CONSTRAINT DF_job_fail DEFAULT 0,
    TotalRows       BIGINT         NOT NULL CONSTRAINT DF_job_rows DEFAULT 0,
    RequestedBy     NVARCHAR(80)   NULL,
    QueuedAt        DATETIME2(0)   NOT NULL CONSTRAINT DF_job_q DEFAULT SYSDATETIME(),
    StartedAt       DATETIME2(0)   NULL,
    FinishedAt      DATETIME2(0)   NULL,
    ErrorMessage    NVARCHAR(1000) NULL,
    CONSTRAINT PK_t_job PRIMARY KEY (JobId),
    CONSTRAINT CK_job_status CHECK (Status IN (N'QUEUED', N'RUNNING', N'DONE', N'FAILED', N'CANCELED'))
);
GO
CREATE INDEX IX_job_status ON dbo.t_job (Status, JobId);
GO

/*--- 3-4. シャード (ジョブを分割した 1 単位) ------------------------*/
CREATE TABLE dbo.t_job_shard (
    ShardId         INT            IDENTITY(1,1) NOT NULL,
    JobId           INT            NOT NULL,
    ShardNo         INT            NOT NULL,
    ShardKey        NVARCHAR(200)  NOT NULL,      -- 会社コード / 期 / テーブル名など
    ShardLabel      NVARCHAR(200)  NULL,          -- 画面に出す文言
    Status          NVARCHAR(10)   NOT NULL CONSTRAINT DF_sh_status DEFAULT N'QUEUED',
    NodeId          NVARCHAR(40)   NULL,          -- 掴んだノード
    Attempt         INT            NOT NULL CONSTRAINT DF_sh_try DEFAULT 0,
    RowCountValue   BIGINT         NOT NULL CONSTRAINT DF_sh_rows DEFAULT 0,
    ElapsedMs       INT            NOT NULL CONSTRAINT DF_sh_ms DEFAULT 0,
    StartedAt       DATETIME2(0)   NULL,
    FinishedAt      DATETIME2(0)   NULL,
    ErrorMessage    NVARCHAR(1000) NULL,
    CONSTRAINT PK_t_job_shard PRIMARY KEY (ShardId),
    CONSTRAINT UQ_t_job_shard UNIQUE (JobId, ShardNo),
    CONSTRAINT FK_sh_job FOREIGN KEY (JobId) REFERENCES dbo.t_job(JobId) ON DELETE CASCADE,
    CONSTRAINT CK_sh_status CHECK (Status IN (N'QUEUED', N'RUNNING', N'DONE', N'FAILED', N'SKIPPED'))
);
GO
/* シャードの取り出しはこの索引で行う */
CREATE INDEX IX_sh_pick ON dbo.t_job_shard (Status, JobId, ShardNo);
GO

/*--- 3-5. 実行ログ --------------------------------------------------*/
CREATE TABLE dbo.t_job_log (
    JobLogId        INT            IDENTITY(1,1) NOT NULL,
    JobId           INT            NOT NULL,
    ShardId         INT            NULL,
    LoggedAt        DATETIME2(0)   NOT NULL CONSTRAINT DF_jl_at DEFAULT SYSDATETIME(),
    Level           NVARCHAR(8)    NOT NULL CONSTRAINT DF_jl_lv DEFAULT N'INFO',
    NodeId          NVARCHAR(40)   NULL,
    Message         NVARCHAR(1000) NOT NULL,
    CONSTRAINT PK_t_job_log PRIMARY KEY (JobLogId),
    CONSTRAINT FK_jl_job FOREIGN KEY (JobId) REFERENCES dbo.t_job(JobId) ON DELETE CASCADE,
    CONSTRAINT CK_jl_level CHECK (Level IN (N'INFO', N'WARN', N'ERROR'))
);
GO
CREATE INDEX IX_jl_job ON dbo.t_job_log (JobId, JobLogId);
GO

/*====================================================================
 * 4. 初期データ
 *==================================================================*/

MERGE dbo.m_control_config AS t
USING (VALUES
    (N'GROUP_NAME',        N'サンプル空調グループ', N'グループの呼称'),
    (N'SCHEMA_VERSION',    N'2.0',                  N'統制データベースの版'),
    (N'HEARTBEAT_SECONDS', N'30',                   N'ノードの生存通知の間隔 (秒)'),
    (N'NODE_TIMEOUT_SECONDS', N'120',               N'この秒数を超えたノードは OFFLINE とみなす')
) AS s (ConfigKey, ConfigValue, Description)
ON t.ConfigKey = s.ConfigKey
WHEN MATCHED THEN UPDATE SET ConfigValue = s.ConfigValue, Description = s.Description
WHEN NOT MATCHED THEN INSERT (ConfigKey, ConfigValue, Description)
     VALUES (s.ConfigKey, s.ConfigValue, s.Description);
GO

/*--- グループ会社 (親会社 1 社 + 子会社 2 社) ------------------------
   親会社のデータベース名は、単体で使っていたときと同じ名前にしてある。
   既存の環境をそのまま親会社として使えるようにするため。            */
MERGE dbo.m_company AS t
USING (VALUES
    (N'C001', N'サンプル空調設備株式会社',   N'空調設備', N'ExpenseAccountingDb',      CAST(NULL AS NVARCHAR(10)), 1, CAST(100.0000 AS DECIMAL(7,4)), N'FULL',   3, 10),
    (N'C002', N'サンプル空調サービス株式会社', N'空調サービス', N'ExpenseAccountingDb_C002', N'C001',                    0, CAST(100.0000 AS DECIMAL(7,4)), N'FULL',   3, 20),
    (N'C003', N'サンプル設備工業株式会社',   N'設備工業', N'ExpenseAccountingDb_C003', N'C001',                    0, CAST( 60.0000 AS DECIMAL(7,4)), N'FULL',   3, 30)
) AS s (CompanyCode, CompanyName, ShortName, DatabaseName, ParentCompanyCode, IsParent, OwnershipRatio, ConsolidationScope, FiscalMonth, DisplayOrder)
ON t.CompanyCode = s.CompanyCode
WHEN MATCHED THEN UPDATE SET
    CompanyName = s.CompanyName, ShortName = s.ShortName, DatabaseName = s.DatabaseName,
    ParentCompanyCode = s.ParentCompanyCode, IsParent = s.IsParent,
    OwnershipRatio = s.OwnershipRatio, ConsolidationScope = s.ConsolidationScope,
    FiscalMonth = s.FiscalMonth, DisplayOrder = s.DisplayOrder, UpdatedAt = SYSDATETIME()
WHEN NOT MATCHED THEN INSERT
    (CompanyCode, CompanyName, ShortName, DatabaseName, ParentCompanyCode, IsParent,
     OwnershipRatio, ConsolidationScope, FiscalMonth, DisplayOrder)
    VALUES (s.CompanyCode, s.CompanyName, s.ShortName, s.DatabaseName, s.ParentCompanyCode, s.IsParent,
            s.OwnershipRatio, s.ConsolidationScope, s.FiscalMonth, s.DisplayOrder);
GO

/*--- 分散処理の既定の分割規則 ---------------------------------------*/
MERGE dbo.m_shard_rule AS t
USING (VALUES
    (N'CONSOL_IMPORT', N'連結 : 各社残高の取込',   N'COMPANY', 1, 4, N'連結対象の会社ごとに 1 シャード'),
    (N'CONSOL_INTERCO', N'連結 : 内部取引の照合',  N'COMPANY', 1, 4, N'会社ごとに関係会社取引を抽出'),
    (N'BI_EXPORT',     N'BI : 分析用データの複写', N'TABLE',   1, 4, N'複写するテーブルごとに 1 シャード'),
    (N'TRIAL_BALANCE', N'会計 : 試算表の再集計',   N'PERIOD',  1, 4, N'会計期ごとに 1 シャード'),
    (N'MRP',           N'製造 : 所要量計算',       N'PRODUCT', 20, 4, N'品目 20 件ごとに 1 シャード'),
    (N'PROJECT_COST',  N'工事 : 原価の再集計',     N'DEPT',    1, 4, N'施工部門ごとに 1 シャード')
) AS s (JobType, JobName, SplitBy, MaxShardSize, DefaultParallel, Description)
ON t.JobType = s.JobType
WHEN MATCHED THEN UPDATE SET
    JobName = s.JobName, SplitBy = s.SplitBy, MaxShardSize = s.MaxShardSize,
    DefaultParallel = s.DefaultParallel, Description = s.Description
WHEN NOT MATCHED THEN INSERT (JobType, JobName, SplitBy, MaxShardSize, DefaultParallel, Description)
     VALUES (s.JobType, s.JobName, s.SplitBy, s.MaxShardSize, s.DefaultParallel, s.Description);
GO

PRINT N'00_control.sql : 統制データベースを作成しました。';
GO
