/* ==================================================================
   06. 期日管理 (手形・電子記録債権・ファクタリング)

   振込以外の決済手段を「証書 (note)」として 1 枚ずつ管理し、
   期日が来るまでの状態の移り変わりを記録する。

     t_note             証書 1 枚 (受取手形・支払手形・でんさい・譲渡債権)
     t_note_event       その証書に起きたこと (受取・裏書・割引・決済・不渡・ジャンプ)
     t_note_application 証書と、請求書 / 債務 の消し込み

   このファイルは何度流しても安全にしてある。
   既にあるデータベースへ後から足せるようにするため、
   すべての作成に存在チェックを付けている。
   ================================================================== */

USE [ExpenseAccountingDb];
GO

/*--- 6-1. 取引先の支払条件 (手形サイトなど) --------------------------*/
/* 既存の m_partner に足す。締日・支払日は既にあるため、その続き。      */

IF COL_LENGTH('dbo.m_partner', 'SettlementType') IS NULL
    ALTER TABLE dbo.m_partner ADD SettlementType NVARCHAR(10) NULL;
GO
IF COL_LENGTH('dbo.m_partner', 'BillSiteDays') IS NULL
    ALTER TABLE dbo.m_partner ADD BillSiteDays INT NULL;
GO
IF COL_LENGTH('dbo.m_partner', 'CashRatio') IS NULL
    ALTER TABLE dbo.m_partner ADD CashRatio DECIMAL(5,2) NULL;
GO

/* SettlementType : TRANSFER=振込 / BILL=手形 / DENSAI=電子記録債権 / MIXED=現金手形併用
   BillSiteDays   : 支払日から手形期日までの日数 (サイト)。120 なら 4 か月後
   CashRatio      : 現金 (振込) の割合 %。MIXED のとき、残りを手形で払う      */
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_pt_settlement')
    ALTER TABLE dbo.m_partner ADD CONSTRAINT CK_pt_settlement
        CHECK (SettlementType IS NULL
               OR SettlementType IN (N'TRANSFER', N'BILL', N'DENSAI', N'MIXED'));
GO

/*--- 6-2. 証書 -----------------------------------------------------*/
/*
   NoteKind       : RECEIVABLE=受け取ったもの / PAYABLE=振り出したもの
   InstrumentType : BILL=手形 / DENSAI=電子記録債権 / FACTORING=譲渡した債権 / CHECK=小切手
   Status         : HELD       手元にある (受取) ／ 振出済 (支払)
                    ENDORSED   裏書譲渡した (受取のみ)
                    DISCOUNTED 割引した     (受取のみ)
                    FACTORED   譲渡した     (受取のみ)
                    SETTLED    期日に決済された
                    DISHONORED 不渡りになった
                    CANCELED   取り消した
*/
IF OBJECT_ID('dbo.t_note', 'U') IS NULL
CREATE TABLE dbo.t_note (
    NoteId          INT            IDENTITY(1,1) NOT NULL,
    NoteNo          NVARCHAR(20)   NOT NULL,      -- NTR-yyyyMM-0001 / NTP-yyyyMM-0001
    NoteKind        NVARCHAR(10)   NOT NULL,
    InstrumentType  NVARCHAR(10)   NOT NULL,
    PartnerCode     NVARCHAR(10)   NOT NULL,      -- 受取なら振出人、支払なら受取人
    DraftNo         NVARCHAR(30)   NULL,          -- 手形番号 / 記録番号
    IssueDate       DATE           NOT NULL,      -- 振出日 (発生日)
    DueDate         DATE           NOT NULL,      -- 支払期日
    Amount          DECIMAL(18,2)  NOT NULL,
    Status          NVARCHAR(12)   NOT NULL,

    /* 手形の券面 */
    DrawerName      NVARCHAR(80)   NULL,          -- 振出人名 (第三者振出のとき)
    PayerBankName   NVARCHAR(60)   NULL,          -- 支払場所 (銀行)
    PayerBranchName NVARCHAR(60)   NULL,

    /* 勘定 */
    CustodyAccountCode NVARCHAR(10) NOT NULL,     -- 受取手形 / 支払手形
    SettleAccountCode  NVARCHAR(10) NULL,         -- 決済した口座
    SettledDate     DATE           NULL,

    /* どこから生まれたか */
    SourceType      NVARCHAR(20)   NULL,          -- INVOICE / PAYABLE / MANUAL
    SourceId        INT            NULL,

    JournalId       INT            NULL,          -- 発生時の仕訳
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_nt_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_nt_upd DEFAULT SYSDATETIME(),
    UpdatedByUserId INT            NOT NULL,
    RowVer          ROWVERSION     NOT NULL,

    CONSTRAINT PK_t_note PRIMARY KEY (NoteId),
    CONSTRAINT UQ_t_note_no UNIQUE (NoteNo),
    CONSTRAINT FK_nt_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_nt_custody FOREIGN KEY (CustodyAccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_nt_settle FOREIGN KEY (SettleAccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_nt_journal FOREIGN KEY (JournalId) REFERENCES dbo.t_journal(JournalId),
    CONSTRAINT FK_nt_user FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_nt_kind CHECK (NoteKind IN (N'RECEIVABLE', N'PAYABLE')),
    CONSTRAINT CK_nt_inst CHECK (InstrumentType IN (N'BILL', N'DENSAI', N'FACTORING', N'CHECK')),
    CONSTRAINT CK_nt_status CHECK (Status IN
        (N'HELD', N'ENDORSED', N'DISCOUNTED', N'FACTORED', N'SETTLED', N'DISHONORED', N'CANCELED')),
    CONSTRAINT CK_nt_amount CHECK (Amount > 0),
    CONSTRAINT CK_nt_due CHECK (DueDate >= IssueDate)
);
GO

IF OBJECT_ID('dbo.t_note', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_nt_due')
    CREATE INDEX IX_nt_due ON dbo.t_note (DueDate, NoteKind, Status);
GO
IF OBJECT_ID('dbo.t_note', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_nt_partner')
    CREATE INDEX IX_nt_partner ON dbo.t_note (PartnerCode, NoteKind, Status);
GO

/*--- 6-3. 証書に起きたこと -----------------------------------------*/
/*
   EventType : RECEIVE   受け取った        (受取)
               ISSUE     振り出した        (支払)
               ENDORSE   裏書譲渡した      (受取)
               DISCOUNT  銀行で割り引いた  (受取)
               FACTOR    債権を譲渡した    (受取)
               SETTLE    期日に決済された  (両方)
               DISHONOR  不渡りになった    (両方)
               JUMP      期日を延ばした    (両方)
*/
IF OBJECT_ID('dbo.t_note_event', 'U') IS NULL
CREATE TABLE dbo.t_note_event (
    NoteEventId     INT            IDENTITY(1,1) NOT NULL,
    NoteId          INT            NOT NULL,
    [EventNo]       INT            NOT NULL,      -- 1 から連番
    EventType       NVARCHAR(12)   NOT NULL,
    EventDate       DATE           NOT NULL,
    Amount          DECIMAL(18,2)  NOT NULL,      -- 動いた金額 (通常は券面額)
    FeeAmount       DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ne_fee DEFAULT 0,  -- 割引料・譲渡手数料
    CounterPartnerCode NVARCHAR(10) NULL,         -- 裏書先・譲渡先
    BankAccountCode NVARCHAR(10)   NULL,          -- 入出金した口座
    NewDueDate      DATE           NULL,          -- ジャンプ後の期日
    JournalId       INT            NULL,
    Remarks         NVARCHAR(500)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_ne_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NOT NULL,

    CONSTRAINT PK_t_note_event PRIMARY KEY (NoteEventId),
    CONSTRAINT UQ_t_note_event UNIQUE (NoteId, [EventNo]),
    CONSTRAINT FK_ne_note FOREIGN KEY (NoteId) REFERENCES dbo.t_note(NoteId) ON DELETE CASCADE,
    CONSTRAINT FK_ne_counter FOREIGN KEY (CounterPartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_ne_acc FOREIGN KEY (BankAccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT FK_ne_journal FOREIGN KEY (JournalId) REFERENCES dbo.t_journal(JournalId),
    CONSTRAINT FK_ne_user FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_ne_type CHECK (EventType IN
        (N'RECEIVE', N'ISSUE', N'ENDORSE', N'DISCOUNT', N'FACTOR',
         N'SETTLE', N'DISHONOR', N'JUMP')),
    CONSTRAINT CK_ne_amount CHECK (Amount > 0 AND FeeAmount >= 0)
);
GO

/*--- 6-4. 証書と、請求書 / 債務 の消し込み --------------------------*/
/* 1 枚の証書で複数の請求書をまとめて回収することがあるため、別表にする。*/

IF OBJECT_ID('dbo.t_note_application', 'U') IS NULL
CREATE TABLE dbo.t_note_application (
    NoteAppId       INT            IDENTITY(1,1) NOT NULL,
    NoteId          INT            NOT NULL,
    TargetType      NVARCHAR(10)   NOT NULL,      -- INVOICE / PAYABLE
    TargetId        INT            NOT NULL,
    AppliedAmount   DECIMAL(18,2)  NOT NULL,

    CONSTRAINT PK_t_note_application PRIMARY KEY (NoteAppId),
    CONSTRAINT UQ_t_note_app UNIQUE (NoteId, TargetType, TargetId),
    CONSTRAINT FK_na_note FOREIGN KEY (NoteId) REFERENCES dbo.t_note(NoteId) ON DELETE CASCADE,
    CONSTRAINT CK_na_target CHECK (TargetType IN (N'INVOICE', N'PAYABLE')),
    CONSTRAINT CK_na_amount CHECK (AppliedAmount > 0)
);
GO

/*--- 6-5. 勘定科目 --------------------------------------------------*/
/* 手形の科目は既定のマスタに無いため、ここで足す。                      */

IF NOT EXISTS (SELECT 1 FROM dbo.m_account WHERE AccountCode = N'1145')
INSERT INTO dbo.m_account
 (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType,
  BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount)
VALUES (N'1145', N'受取手形', N'ｳｹﾄﾘﾃｶﾞﾀ', 1, N'D', N'BS', N'CA', NULL, 1045, 0, 1, 0);
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_account WHERE AccountCode = N'1146')
INSERT INTO dbo.m_account
 (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType,
  BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount)
VALUES (N'1146', N'不渡手形', N'ﾌﾜﾀﾘﾃｶﾞﾀ', 1, N'D', N'BS', N'CA', NULL, 1046, 0, 1, 0);
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_account WHERE AccountCode = N'1147')
INSERT INTO dbo.m_account
 (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType,
  BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount)
VALUES (N'1147', N'電子記録債権', N'ﾃﾞﾝｼｷﾛｸｻｲｹﾝ', 1, N'D', N'BS', N'CA', NULL, 1047, 0, 1, 0);
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_account WHERE AccountCode = N'2105')
INSERT INTO dbo.m_account
 (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType,
  BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount)
VALUES (N'2105', N'支払手形', N'ｼﾊﾗｲﾃｶﾞﾀ', 2, N'C', N'BS', N'CL', NULL, 2005, 0, 1, 0);
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_account WHERE AccountCode = N'2106')
INSERT INTO dbo.m_account
 (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType,
  BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount)
VALUES (N'2106', N'電子記録債務', N'ﾃﾞﾝｼｷﾛｸｻｲﾑ', 2, N'C', N'BS', N'CL', NULL, 2006, 0, 1, 0);
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_account WHERE AccountCode = N'7120')
INSERT INTO dbo.m_account
 (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType,
  BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount)
VALUES (N'7120', N'手形売却損', N'ﾃｶﾞﾀﾊﾞｲｷｬｸｿﾝ', 5, N'D', N'PL', NULL, N'NOE', 7120, 0, 0, 0);
GO

/*--- 6-6. 設定 -----------------------------------------------------*/

IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'ACC_NOTE_RECEIVABLE')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'ACC_NOTE_RECEIVABLE', N'1145', N'受取手形');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'ACC_NOTE_PAYABLE')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'ACC_NOTE_PAYABLE', N'2105', N'支払手形');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'ACC_DENSAI_RECEIVABLE')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'ACC_DENSAI_RECEIVABLE', N'1147', N'電子記録債権 (でんさい)');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'ACC_DENSAI_PAYABLE')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'ACC_DENSAI_PAYABLE', N'2106', N'電子記録債務');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'ACC_NOTE_DISHONORED')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'ACC_NOTE_DISHONORED', N'1146', N'不渡手形の振替先');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'ACC_NOTE_SALE_LOSS')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'ACC_NOTE_SALE_LOSS', N'7120', N'手形売却損 (割引料・ファクタリング手数料)');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'NOTE_ALERT_DAYS')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'NOTE_ALERT_DAYS', N'14', N'期日管理で「まもなく期日」として色を付ける日数');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'DUE_SCHEDULE_MONTHS')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'DUE_SCHEDULE_MONTHS', N'6', N'期日予定表で先まで見る月数');
GO

/*--- 6-7. メニュー --------------------------------------------------*/

IF NOT EXISTS (SELECT 1 FROM dbo.m_feature WHERE FeatureKey = N'fin.note')
INSERT INTO dbo.m_feature
 (FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType, DisplayOrder)
VALUES (N'fin.note', N'手形・債権管理', N'会計',
        N'受取手形・支払手形・でんさい・ファクタリングの登録と期日までの管理',
        N'ACCOUNTING,EXECUTIVE,ADMIN', NULL, 64);
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_feature WHERE FeatureKey = N'fin.duesched')
INSERT INTO dbo.m_feature
 (FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType, DisplayOrder)
VALUES (N'fin.duesched', N'期日管理・資金繰り', N'会計',
        N'入金と支払の期日を並べ、月別・週別の資金の出入りを見る',
        N'ACCOUNTING,EXECUTIVE,ADMIN', NULL, 65);
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_feature WHERE FeatureKey = N'rep.detail')
INSERT INTO dbo.m_feature
 (FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType, DisplayOrder)
VALUES (N'rep.detail', N'明細検索', N'帳票',
        N'仕訳・経費・請求・発注・入金・支払の明細を、条件を指定して横断的に探す',
        N'MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 76);
GO

/*--- 6-8. 連結科目 --------------------------------------------------*/
/*
   連結決算は、各社の勘定科目を「連結科目」に対応づけて集計する。
   その対応表は 05_extension_seed.sql が m_account から作っているため、
   あとから足した科目は対象外になる。ここで同じ形で追加する。

   対応づけが 1 つでも欠けると、連結の精算表でその科目の残高が落ちる。
*/
IF OBJECT_ID('dbo.m_consol_account', 'U') IS NOT NULL
INSERT INTO dbo.m_consol_account
    (ConsolAccountCode, ConsolAccountName, StatementType, AccountType,
     SectionName, NormalBalance, DisplayOrder)
SELECT
    a.AccountCode,
    a.AccountName,
    a.StatementType,
    CASE a.AccountType WHEN 1 THEN N'ASSET' WHEN 2 THEN N'LIABILITY' WHEN 3 THEN N'EQUITY'
                       WHEN 4 THEN N'REVENUE' ELSE N'EXPENSE' END,
    CASE
        WHEN a.StatementType = N'BS' THEN
            CASE a.BsCategory WHEN N'CA' THEN N'流動資産' WHEN N'FA' THEN N'固定資産'
                              WHEN N'CL' THEN N'流動負債' WHEN N'FL' THEN N'固定負債'
                              WHEN N'NA' THEN N'純資産'   ELSE N'その他' END
        ELSE
            CASE a.PlCategory WHEN N'SALES' THEN N'売上高'         WHEN N'COGS' THEN N'売上原価'
                              WHEN N'SGA'   THEN N'販売費及び一般管理費'
                              WHEN N'NOI'   THEN N'営業外収益'     WHEN N'NOE'  THEN N'営業外費用'
                              WHEN N'EXI'   THEN N'特別利益'       WHEN N'EXE'  THEN N'特別損失'
                              WHEN N'TAX'   THEN N'法人税等'       ELSE N'その他' END
    END,
    a.NormalBalance,
    a.DisplayOrder
FROM dbo.m_account a
WHERE a.AccountCode IN (N'1145', N'1146', N'1147', N'2105', N'2106', N'7120')
  AND a.IsActive = 1
  AND NOT EXISTS (SELECT 1 FROM dbo.m_consol_account c
                  WHERE c.ConsolAccountCode = a.AccountCode);
GO

/*--- 6-9. 期日の一覧 (集計で使う) -----------------------------------*/
/*
   入金 (売掛金・受取手形) と支払 (未払金・買掛金・支払手形) の
   「これから期日が来るもの」を 1 つに並べたビュー。
   期日管理画面と資金繰り表は、これを読む。
*/
IF OBJECT_ID('dbo.v_due_schedule', 'V') IS NOT NULL
    DROP VIEW dbo.v_due_schedule;
GO
CREATE VIEW dbo.v_due_schedule AS
    /* 入金 : 未回収の請求書 */
    SELECT
        N'IN'          AS Direction,
        N'INVOICE'     AS SourceType,
        i.InvoiceId    AS SourceId,
        i.InvoiceNo    AS SourceNo,
        i.DueDate      AS DueDate,
        i.PartnerCode  AS PartnerCode,
        N'TRANSFER'    AS InstrumentType,
        (i.Amount - i.ReceivedAmount) AS Amount,
        i.Title        AS Description
    FROM dbo.t_invoice i
    WHERE i.Status IN (N'ISSUED', N'PARTIAL')
      AND i.Amount > i.ReceivedAmount

    UNION ALL
    /* 入金 : 手元にある受取証書 */
    SELECT
        N'IN', N'NOTE', n.NoteId, n.NoteNo, n.DueDate, n.PartnerCode,
        n.InstrumentType, n.Amount, ISNULL(n.Remarks, N'')
    FROM dbo.t_note n
    WHERE n.NoteKind = N'RECEIVABLE' AND n.Status = N'HELD'

    UNION ALL
    /* 支払 : 未払の債務 */
    SELECT
        N'OUT', N'PAYABLE', p.PayableId, p.PayableNo, p.DueDate, p.PayeePartnerCode,
        N'TRANSFER', (p.Amount - p.PaidAmount), ISNULL(p.Description, N'')
    FROM dbo.t_payable p
    WHERE p.Status IN (N'OPEN', N'PARTIAL')
      AND p.Amount > p.PaidAmount

    UNION ALL
    /* 支払 : 振り出した証書 */
    SELECT
        N'OUT', N'NOTE', n.NoteId, n.NoteNo, n.DueDate, n.PartnerCode,
        n.InstrumentType, n.Amount, ISNULL(n.Remarks, N'')
    FROM dbo.t_note n
    WHERE n.NoteKind = N'PAYABLE' AND n.Status = N'HELD';
GO
