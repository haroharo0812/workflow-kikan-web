/* ==================================================================
   08. EB データ (銀行の入出金明細) の取り込み

   会社口座に振り込まれた入金データを読み込み、
   振込依頼人名から取引先を突き止めて、入金明細として登録する。

     m_eb_format          取込形式 (レイアウト)。銀行ごとに作れる
     m_eb_field           その形式の項目定義 (位置・長さ・型)
     t_eb_import          取り込み 1 回ぶん
     t_eb_line            読み取った明細 1 行と、突合の結果
     m_partner_account    取引先の入金元口座・振込依頼人名 (突合のもと)

   突合の考え方
     ① 振込依頼人名を正規化し、m_partner_account と完全一致 → 自動で確定
     ② 一致しないものは「不明」として残し、似ているものを候補に出す
     ③ 人が選んで確定すると、その名義を m_partner_account に覚える
        → 次回からは ① で自動的に一致する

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

/*--- 8-1. 取込形式 (レイアウト) ------------------------------------*/

IF OBJECT_ID('dbo.m_eb_format', 'U') IS NULL
CREATE TABLE dbo.m_eb_format (
    FormatCode      NVARCHAR(20)   NOT NULL,
    FormatName      NVARCHAR(60)   NOT NULL,
    Description     NVARCHAR(300)  NULL,

    /*--- ファイルの形 ---*/
    FileFormat      NVARCHAR(10)   NOT NULL CONSTRAINT DF_ebf_fmt DEFAULT N'FIXED',  -- FIXED / CSV / TSV
    FileEncoding    NVARCHAR(20)   NOT NULL CONSTRAINT DF_ebf_enc DEFAULT N'SHIFT_JIS',
    Delimiter       NVARCHAR(4)    NULL,          -- CSV で区切り文字を変える場合
    QuoteChar       NVARCHAR(1)    NULL,          -- 囲み文字 (既定は ")
    /* 固定長の桁の数え方。全銀は半角のバイト数で決まっている */
    LengthUnit      NVARCHAR(10)   NOT NULL CONSTRAINT DF_ebf_unit DEFAULT N'BYTE',  -- BYTE / CHAR
    HasHeaderLine   BIT            NOT NULL CONSTRAINT DF_ebf_head DEFAULT 0,        -- CSV の見出し行
    SkipLines       INT            NOT NULL CONSTRAINT DF_ebf_skip DEFAULT 0,
    SkipFooterLines INT            NOT NULL CONSTRAINT DF_ebf_skipf DEFAULT 0,

    /*--- 行の見分け方 ---*/
    /* レコード区分の位置。空なら「全部の行が明細」とみなす */
    RecordTypePos   INT            NULL,
    RecordTypeLen   INT            NULL,
    DataRecordValue NVARCHAR(10)   NULL,          -- 明細行の値 (全銀は 2)
    HeaderRecordValue NVARCHAR(10) NULL,          -- ヘッダー行の値 (全銀は 1)

    /*--- 値の読み方 ---*/
    DateFormat      NVARCHAR(20)   NOT NULL CONSTRAINT DF_ebf_date DEFAULT N'yyMMdd',
    /* 和暦の年 2 桁を西暦にするときの基準年。00〜(BaseYear-2000) を 20xx とみなす */
    CenturyPivot    INT            NOT NULL CONSTRAINT DF_ebf_pivot DEFAULT 80,
    DepositValue    NVARCHAR(10)   NULL CONSTRAINT DF_ebf_in DEFAULT N'1',   -- 入払区分 : 入金
    WithdrawValue   NVARCHAR(10)   NULL CONSTRAINT DF_ebf_out DEFAULT N'2',  -- 入払区分 : 出金

    /*--- 取り込んだあと ---*/
    /* 入金伝票を作るときの入金先口座 (普通預金 など)。空なら設定 ACC_DEPOSIT を使う */
    DepositAccountCode NVARCHAR(10) NULL,

    IsDefault       BIT            NOT NULL CONSTRAINT DF_ebf_def DEFAULT 0,
    IsActive        BIT            NOT NULL CONSTRAINT DF_ebf_active DEFAULT 1,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_ebf_cre DEFAULT SYSDATETIME(),
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_ebf_upd DEFAULT SYSDATETIME(),
    CONSTRAINT PK_m_eb_format PRIMARY KEY (FormatCode),
    CONSTRAINT FK_ebf_account FOREIGN KEY (DepositAccountCode) REFERENCES dbo.m_account(AccountCode),
    CONSTRAINT CK_ebf_format CHECK (FileFormat IN (N'FIXED', N'CSV', N'TSV')),
    CONSTRAINT CK_ebf_unit CHECK (LengthUnit IN (N'BYTE', N'CHAR')),
    CONSTRAINT CK_ebf_pivot CHECK (CenturyPivot BETWEEN 0 AND 99)
);
GO

/*--- 8-2. 項目定義 -------------------------------------------------*/
/*
   TargetField (取り込み先の論理項目)

     明細行
       VALUE_DATE    勘定日            START_DATE   起算日
       INOUT         入払区分          AMOUNT       取引金額
       TRAN_TYPE     取引区分          CHECK_NO     手形・小切手番号
       PAYER_NAME    振込依頼人名      REMIT_BANK   仕向銀行名
       REMIT_BRANCH  仕向店名          REMARKS      摘要
       REF_NO        照会番号          EDI_INFO     EDI 情報
       PAYER_BANK_CODE / PAYER_BRANCH_CODE / PAYER_ACCOUNT_NO
                     振込元の口座 (CSV で付いてくる銀行がある。あれば名義と併せて判定する)

     ヘッダー行 (自社の口座。どの口座への入金かを記録するために読む)
       SELF_BANK_CODE / SELF_BANK_NAME / SELF_BRANCH_CODE / SELF_BRANCH_NAME
       SELF_ACCOUNT_TYPE / SELF_ACCOUNT_NO / SELF_ACCOUNT_NAME
*/

IF OBJECT_ID('dbo.m_eb_field', 'U') IS NULL
CREATE TABLE dbo.m_eb_field (
    FormatCode      NVARCHAR(20)   NOT NULL,
    FieldNo         INT            NOT NULL,
    RecordType      NVARCHAR(10)   NOT NULL CONSTRAINT DF_ebd_rec DEFAULT N'DATA',  -- DATA / HEADER
    FieldName       NVARCHAR(60)   NOT NULL,      -- ファイル側の項目名 (画面表示用)
    TargetField     NVARCHAR(30)   NOT NULL,      -- 取り込み先の論理項目
    ColumnIndex     INT            NULL,          -- CSV : 0 起点の列位置
    StartPos        INT            NULL,          -- FIXED : 1 起点の開始位置
    FieldLength     INT            NULL,          -- FIXED : 長さ
    DataType        NVARCHAR(10)   NOT NULL CONSTRAINT DF_ebd_type DEFAULT N'STRING',
    FieldFormat     NVARCHAR(30)   NULL,          -- DATE の書式 (形式の既定を上書きする場合)
    IsRequired      BIT            NOT NULL CONSTRAINT DF_ebd_req DEFAULT 0,
    DefaultValue    NVARCHAR(100)  NULL,
    DisplayOrder    INT            NOT NULL CONSTRAINT DF_ebd_order DEFAULT 0,
    CONSTRAINT PK_m_eb_field PRIMARY KEY (FormatCode, FieldNo),
    CONSTRAINT FK_ebd_format FOREIGN KEY (FormatCode)
        REFERENCES dbo.m_eb_format(FormatCode) ON DELETE CASCADE,
    CONSTRAINT CK_ebd_rec CHECK (RecordType IN (N'DATA', N'HEADER')),
    CONSTRAINT CK_ebd_type CHECK (DataType IN (N'STRING', N'KANA', N'NUMBER', N'AMOUNT', N'DATE')),
    CONSTRAINT CK_ebd_pos CHECK (ColumnIndex IS NOT NULL OR (StartPos IS NOT NULL AND FieldLength IS NOT NULL))
);
GO

/*--- 8-3. 取引先の入金元口座・振込依頼人名 -------------------------*/
/*
   m_partner の銀行欄は「こちらから払う先」の口座。
   EB データで突き合わせたいのは「先方が振り込んでくるときの名義」なので別に持つ。
   1 つの取引先が複数の名義で振り込んでくることがある (部署名・旧社名・代表者名) ため、
   取引先 1 : 名義 n の形にする。
*/

IF OBJECT_ID('dbo.m_partner_account', 'U') IS NULL
CREATE TABLE dbo.m_partner_account (
    AccountId       INT            IDENTITY(1,1) NOT NULL,
    PartnerCode     NVARCHAR(10)   NOT NULL,
    /* 明細に出てくる振込依頼人名 (見たままを残す) */
    PayerName       NVARCHAR(80)   NOT NULL,
    /* 突合に使う形 (半角カナ・法人格や空白を落としたもの)。保存時に必ず入れる */
    NormalizedName  NVARCHAR(80)   NOT NULL,
    /* 分かっていれば口座も持つ。持っていれば一致の裏づけに使う */
    BankCode        NVARCHAR(4)    NULL,
    BranchCode      NVARCHAR(3)    NULL,
    AccountType     NVARCHAR(1)    NULL,          -- 1=普通 2=当座
    AccountNo       NVARCHAR(7)    NULL,
    /* MANUAL=人が登録 / LEARNED=不明一覧で確定したときに覚えた */
    Source          NVARCHAR(10)   NOT NULL CONSTRAINT DF_pac_src DEFAULT N'MANUAL',
    MatchCount      INT            NOT NULL CONSTRAINT DF_pac_cnt DEFAULT 0,
    LastMatchedAt   DATETIME2(0)   NULL,
    IsActive        BIT            NOT NULL CONSTRAINT DF_pac_active DEFAULT 1,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_pac_cre DEFAULT SYSDATETIME(),
    CreatedByUserId INT            NULL,
    CONSTRAINT PK_m_partner_account PRIMARY KEY (AccountId),
    CONSTRAINT FK_pac_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_pac_user FOREIGN KEY (CreatedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_pac_src CHECK (Source IN (N'MANUAL', N'LEARNED')),
    CONSTRAINT CK_pac_type CHECK (AccountType IS NULL OR AccountType IN (N'1', N'2'))
);
GO

/* 同じ名義を 2 つの取引先が持つと、どちらに付けるか決まらない。
   口座まで分かっているものは口座込みで、分からないものは名義だけで一意にする。 */
IF OBJECT_ID('dbo.m_partner_account', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_pac_name')
CREATE UNIQUE INDEX UQ_pac_name ON dbo.m_partner_account (NormalizedName)
    WHERE AccountNo IS NULL AND IsActive = 1;
GO
IF OBJECT_ID('dbo.m_partner_account', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_pac_account')
CREATE UNIQUE INDEX UQ_pac_account ON dbo.m_partner_account (BankCode, BranchCode, AccountNo, NormalizedName)
    WHERE AccountNo IS NOT NULL AND IsActive = 1;
GO
IF OBJECT_ID('dbo.m_partner_account', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_pac_partner')
CREATE INDEX IX_pac_partner ON dbo.m_partner_account (PartnerCode);
GO

/*--- 8-4. 取り込み 1 回ぶん ----------------------------------------*/

IF OBJECT_ID('dbo.t_eb_import', 'U') IS NULL
CREATE TABLE dbo.t_eb_import (
    ImportId        INT            IDENTITY(1,1) NOT NULL,
    ImportNo        NVARCHAR(20)   NOT NULL,      -- EB-202609-0001
    FormatCode      NVARCHAR(20)   NOT NULL,
    FileName        NVARCHAR(260)  NOT NULL,
    /* 同じファイルを二重に取り込まないための印 (中身の SHA-256) */
    FileHash        NVARCHAR(64)   NULL,

    /*--- ヘッダーから読んだ自社の口座 ---*/
    SelfBankCode    NVARCHAR(4)    NULL,
    SelfBankName    NVARCHAR(40)   NULL,
    SelfBranchCode  NVARCHAR(3)    NULL,
    SelfBranchName  NVARCHAR(40)   NULL,
    SelfAccountType NVARCHAR(1)    NULL,
    SelfAccountNo   NVARCHAR(10)   NULL,
    SelfAccountName NVARCHAR(80)   NULL,

    TotalCount      INT            NOT NULL CONSTRAINT DF_ebi_total DEFAULT 0,
    TotalAmount     DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ebi_amount DEFAULT 0,
    Status          NVARCHAR(20)   NOT NULL CONSTRAINT DF_ebi_status DEFAULT N'IMPORTED',
    ImportedAt      DATETIME2(0)   NOT NULL CONSTRAINT DF_ebi_at DEFAULT SYSDATETIME(),
    ImportedByUserId INT           NULL,
    Remarks         NVARCHAR(300)  NULL,
    CONSTRAINT PK_t_eb_import PRIMARY KEY (ImportId),
    CONSTRAINT UQ_ebi_no UNIQUE (ImportNo),
    CONSTRAINT FK_ebi_format FOREIGN KEY (FormatCode) REFERENCES dbo.m_eb_format(FormatCode),
    CONSTRAINT FK_ebi_user FOREIGN KEY (ImportedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_ebi_status CHECK (Status IN (N'IMPORTED', N'DONE', N'CANCELED'))
);
GO

/*--- 8-5. 明細 1 行と、突合の結果 ----------------------------------*/

IF OBJECT_ID('dbo.t_eb_line', 'U') IS NULL
CREATE TABLE dbo.t_eb_line (
    LineId          INT            IDENTITY(1,1) NOT NULL,
    ImportId        INT            NOT NULL,
    [LineNo]        INT            NOT NULL,      -- ファイル内の行番号
    RawLine         NVARCHAR(500)  NULL,          -- 元の 1 行 (調べるときのため)

    /*--- 読み取った値 ---*/
    ValueDate       DATE           NULL,          -- 勘定日
    StartDate       DATE           NULL,          -- 起算日
    InOut           NVARCHAR(10)   NULL,          -- 入払区分 (読んだままの値)
    Amount          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_ebl_amount DEFAULT 0,
    TranType        NVARCHAR(10)   NULL,
    PayerName       NVARCHAR(80)   NULL,          -- 振込依頼人名 (見たまま)
    NormalizedName  NVARCHAR(80)   NULL,          -- 突合に使う形
    RemitBankName   NVARCHAR(40)   NULL,
    RemitBranchName NVARCHAR(40)   NULL,
    /* 振込元の口座。ファイルに入っていれば名義と併せて判定に使う */
    PayerBankCode   NVARCHAR(4)    NULL,
    PayerBranchCode NVARCHAR(3)    NULL,
    PayerAccountNo  NVARCHAR(10)   NULL,
    Remarks         NVARCHAR(200)  NULL,
    RefNo           NVARCHAR(30)   NULL,

    /*--- 突合の結果 ---*/
    /* AUTO=名義が完全一致 / CONFIRMED=人が確定 / UNKNOWN=相手が分からない
       IGNORED=取り込まない (自社間の移動・利息など) / DONE=入金伝票を作った */
    MatchStatus     NVARCHAR(10)   NOT NULL CONSTRAINT DF_ebl_status DEFAULT N'UNKNOWN',
    PartnerCode     NVARCHAR(10)   NULL,
    MatchedAccountId INT           NULL,          -- 一致した m_partner_account
    MatchReason     NVARCHAR(200)  NULL,
    ReceiptId       INT            NULL,          -- 作った入金
    ConfirmedAt     DATETIME2(0)   NULL,
    ConfirmedByUserId INT          NULL,
    CONSTRAINT PK_t_eb_line PRIMARY KEY (LineId),
    CONSTRAINT FK_ebl_import FOREIGN KEY (ImportId)
        REFERENCES dbo.t_eb_import(ImportId) ON DELETE CASCADE,
    CONSTRAINT FK_ebl_partner FOREIGN KEY (PartnerCode) REFERENCES dbo.m_partner(PartnerCode),
    CONSTRAINT FK_ebl_account FOREIGN KEY (MatchedAccountId) REFERENCES dbo.m_partner_account(AccountId),
    /* 入金伝票を消したら、結び付きだけ外す。
       行は「確定」の状態に戻り、入金を作り直せる。
       外さないと、入金の画面からの削除が制約違反で止まる */
    CONSTRAINT FK_ebl_receipt FOREIGN KEY (ReceiptId)
        REFERENCES dbo.t_receipt(ReceiptId) ON DELETE SET NULL,
    CONSTRAINT FK_ebl_user FOREIGN KEY (ConfirmedByUserId) REFERENCES dbo.m_user(UserId),
    CONSTRAINT CK_ebl_status CHECK (MatchStatus IN (N'AUTO', N'CONFIRMED', N'UNKNOWN', N'IGNORED', N'DONE')),
    CONSTRAINT CK_ebl_amount CHECK (Amount >= 0)
);
GO

IF OBJECT_ID('dbo.t_eb_line', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ebl_import')
CREATE INDEX IX_ebl_import ON dbo.t_eb_line (ImportId, [LineNo]);
GO
IF OBJECT_ID('dbo.t_eb_line', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ebl_status')
CREATE INDEX IX_ebl_status ON dbo.t_eb_line (MatchStatus, ValueDate);
GO

/*--- 8-6. 既定の取込形式 -------------------------------------------*/
/*
   2 つ用意する。どちらも画面から編集できる。

     ZENGIN200 : 全銀協 入出金明細 (固定長 200 バイト・Shift_JIS)
                 位置と長さは代表的な並びを入れてある。
                 <b>実際に使う前に、銀行の仕様書と必ず突き合わせること。</b>
     CSV_STD   : インターネットバンキングからの CSV (見出し行あり)
*/

IF NOT EXISTS (SELECT 1 FROM dbo.m_eb_format WHERE FormatCode = N'ZENGIN200')
INSERT INTO dbo.m_eb_format
 (FormatCode, FormatName, Description, FileFormat, FileEncoding, LengthUnit,
  RecordTypePos, RecordTypeLen, DataRecordValue, HeaderRecordValue,
  DateFormat, DepositValue, WithdrawValue, IsDefault)
VALUES (N'ZENGIN200', N'全銀 入出金明細 (200バイト固定長)',
        N'全銀協の入出金取引明細を想定した既定値。位置と長さは銀行の仕様書に合わせて調整すること。',
        N'FIXED', N'SHIFT_JIS', N'BYTE', 1, 1, N'2', N'1',
        N'yyMMdd', N'1', N'2', 1);
GO

IF NOT EXISTS (SELECT 1 FROM dbo.m_eb_format WHERE FormatCode = N'CSV_STD')
INSERT INTO dbo.m_eb_format
 (FormatCode, FormatName, Description, FileFormat, FileEncoding, LengthUnit,
  HasHeaderLine, DateFormat, DepositValue, WithdrawValue, IsDefault)
VALUES (N'CSV_STD', N'CSV (一般的な並び)',
        N'日付・入出金区分・金額・振込依頼人名・摘要 の順に並んだ CSV。列の位置は画面で変えられる。',
        N'CSV', N'SHIFT_JIS', N'CHAR', 1, N'yyyy/MM/dd', N'1', N'2', 0);
GO

/*--- 全銀 : ヘッダー行 ---*/
IF NOT EXISTS (SELECT 1 FROM dbo.m_eb_field WHERE FormatCode = N'ZENGIN200')
INSERT INTO dbo.m_eb_field
 (FormatCode, FieldNo, RecordType, FieldName, TargetField, StartPos, FieldLength, DataType, DisplayOrder)
VALUES
 (N'ZENGIN200',  1, N'HEADER', N'銀行番号',       N'SELF_BANK_CODE',    15,  4, N'STRING',  10),
 (N'ZENGIN200',  2, N'HEADER', N'銀行名',         N'SELF_BANK_NAME',    19, 15, N'KANA',    20),
 (N'ZENGIN200',  3, N'HEADER', N'支店番号',       N'SELF_BRANCH_CODE',  34,  3, N'STRING',  30),
 (N'ZENGIN200',  4, N'HEADER', N'支店名',         N'SELF_BRANCH_NAME',  37, 15, N'KANA',    40),
 (N'ZENGIN200',  5, N'HEADER', N'預金種目',       N'SELF_ACCOUNT_TYPE', 55,  1, N'STRING',  50),
 (N'ZENGIN200',  6, N'HEADER', N'口座番号',       N'SELF_ACCOUNT_NO',   56,  7, N'STRING',  60),
 (N'ZENGIN200',  7, N'HEADER', N'口座名義人',     N'SELF_ACCOUNT_NAME', 63, 40, N'KANA',    70),
 /*--- 全銀 : 明細行 ---*/
 (N'ZENGIN200', 11, N'DATA',   N'照会番号',       N'REF_NO',             2,  9, N'STRING',  10),
 (N'ZENGIN200', 12, N'DATA',   N'勘定日',         N'VALUE_DATE',        11,  6, N'DATE',    20),
 (N'ZENGIN200', 13, N'DATA',   N'起算日',         N'START_DATE',        17,  6, N'DATE',    30),
 (N'ZENGIN200', 14, N'DATA',   N'入払区分',       N'INOUT',             23,  1, N'STRING',  40),
 (N'ZENGIN200', 15, N'DATA',   N'取引金額',       N'AMOUNT',            24, 12, N'AMOUNT',  50),
 (N'ZENGIN200', 16, N'DATA',   N'取引区分',       N'TRAN_TYPE',         36,  2, N'STRING',  60),
 (N'ZENGIN200', 17, N'DATA',   N'手形・小切手番号', N'CHECK_NO',        38, 10, N'STRING',  70),
 (N'ZENGIN200', 18, N'DATA',   N'振込依頼人名',   N'PAYER_NAME',        48, 48, N'KANA',    80),
 (N'ZENGIN200', 19, N'DATA',   N'仕向銀行名',     N'REMIT_BANK',        96, 15, N'KANA',    90),
 (N'ZENGIN200', 20, N'DATA',   N'仕向店名',       N'REMIT_BRANCH',     111, 15, N'KANA',   100),
 (N'ZENGIN200', 21, N'DATA',   N'摘要',           N'REMARKS',          126, 20, N'KANA',   110),
 (N'ZENGIN200', 22, N'DATA',   N'EDI 情報',       N'EDI_INFO',         146, 20, N'STRING', 120);
GO

/*--- CSV : 明細行 ---*/
IF NOT EXISTS (SELECT 1 FROM dbo.m_eb_field WHERE FormatCode = N'CSV_STD')
INSERT INTO dbo.m_eb_field
 (FormatCode, FieldNo, RecordType, FieldName, TargetField, ColumnIndex, DataType, IsRequired, DisplayOrder)
VALUES
 (N'CSV_STD',  1, N'DATA', N'勘定日',       N'VALUE_DATE',  0, N'DATE',   1, 10),
 (N'CSV_STD',  2, N'DATA', N'入出金区分',   N'INOUT',       1, N'STRING', 0, 20),
 (N'CSV_STD',  3, N'DATA', N'取引金額',     N'AMOUNT',      2, N'AMOUNT', 1, 30),
 (N'CSV_STD',  4, N'DATA', N'振込依頼人名', N'PAYER_NAME',  3, N'KANA',   0, 40),
 (N'CSV_STD',  5, N'DATA', N'摘要',         N'REMARKS',     4, N'STRING', 0, 50);
GO

/*--- 8-7. 機能 -----------------------------------------------------*/

IF NOT EXISTS (SELECT 1 FROM dbo.m_feature WHERE FeatureKey = N'ar.ebimport')
INSERT INTO dbo.m_feature
 (FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType, DisplayOrder)
VALUES (N'ar.ebimport', N'EB 入金取込', N'販売',
        N'銀行の入出金明細を取り込み、振込依頼人名から取引先を突き止めて入金として登録する',
        N'ACCOUNTING,EXECUTIVE,ADMIN', NULL, 55);
GO

IF NOT EXISTS (SELECT 1 FROM dbo.m_feature WHERE FeatureKey = N'ar.ebformat')
INSERT INTO dbo.m_feature
 (FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType, DisplayOrder)
VALUES (N'ar.ebformat', N'EB データ形式設定', N'販売',
        N'銀行ごとのファイルの並び (固定長の位置・CSV の列) と、読み方を決める',
        N'ACCOUNTING,ADMIN', NULL, 56);
GO

/*--- 8-8. 設定 -----------------------------------------------------*/

IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'EB_IMPORT_FOLDER')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'EB_IMPORT_FOLDER', N'', N'EB データを置くフォルダ (空なら書類フォルダ)');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'EB_AUTO_APPLY')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'EB_AUTO_APPLY', N'1', N'入金伝票を作るとき、金額の合う請求書へ自動で充当するか (1=する)');
GO
IF NOT EXISTS (SELECT 1 FROM dbo.m_system_config WHERE ConfigKey = N'EB_CANDIDATE_MIN_SCORE')
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description)
VALUES (N'EB_CANDIDATE_MIN_SCORE', N'40', N'不明一覧で候補として出す最低の似ている度合い (0〜100)');
GO
