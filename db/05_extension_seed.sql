/**********************************************************************
 * ワークフロー型基幹システム
 * 05_extension_seed.sql : 追加機能の初期データ
 **********************************************************************/

SET NOCOUNT ON;
GO

USE [ExpenseAccountingDb];
GO

/*====================================================================
 * 1. 連結で使う勘定科目を各社の科目に追加する
 *==================================================================*/
MERGE dbo.m_account AS t
USING (VALUES
    (N'1650', N'関係会社株式',       N'ｶﾝｹｲｶﾞｲｼｬｶﾌﾞｼｷ',   1, 'D', N'BS', N'FA',  CAST(NULL AS NVARCHAR(10)), 1650),
    (N'1660', N'関係会社貸付金',     N'ｶﾝｹｲｶﾞｲｼｬｶｼﾂｹｷﾝ',  1, 'D', N'BS', N'FA',  NULL, 1660),
    (N'2170', N'関係会社借入金',     N'ｶﾝｹｲｶﾞｲｼｬｶﾘｲﾚｷﾝ',  2, 'C', N'BS', N'CL',  NULL, 2075),
    (N'4830', N'受取配当金',         N'ｳｹﾄﾘﾊｲﾄｳｷﾝ',       4, 'C', N'PL', NULL,   N'NOI', 4830)
) AS s (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType, BsCategory, PlCategory, DisplayOrder)
ON t.AccountCode = s.AccountCode
WHEN NOT MATCHED THEN INSERT
    (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType,
     BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount)
    VALUES (s.AccountCode, s.AccountName, s.AccountKana, s.AccountType, s.NormalBalance,
            s.StatementType, s.BsCategory, s.PlCategory, s.DisplayOrder, 0, 1, 0);
GO

/*====================================================================
 * 2. 連結科目
 *
 * 各社の勘定科目と同じコード体系をそのまま連結科目として使う。
 * こうしておくと既定の対応づけが「同じコード」で済み、
 * 会社ごとに科目を足しても、その会社の対応だけを直せばよい。
 *==================================================================*/
DELETE FROM dbo.m_consol_mapping;
DELETE FROM dbo.m_consol_account;
GO

INSERT INTO dbo.m_consol_account
    (ConsolAccountCode, ConsolAccountName, StatementType, AccountType, SectionName, NormalBalance, DisplayOrder)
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
WHERE a.IsActive = 1
  AND a.StatementType IN (N'BS', N'PL')
  AND a.AccountCode NOT IN (N'9999');   -- 決算振替の集計勘定は連結では使わない
GO

/*--- 連結固有の科目 (消去仕訳だけで動く) -----------------------------*/
MERGE dbo.m_consol_account AS t
USING (VALUES
    (N'C110', N'のれん',                     N'BS', N'ASSET',     N'固定資産',   'D', 1700),
    (N'C120', N'負ののれん発生益',           N'PL', N'REVENUE',   N'特別利益',   'C', 4950),
    (N'C210', N'非支配株主持分',             N'BS', N'EQUITY',    N'純資産',     'C', 3400),
    (N'C310', N'のれん償却額',               N'PL', N'EXPENSE',   N'販売費及び一般管理費', 'D', 6450),
    (N'C320', N'非支配株主に帰属する当期純利益', N'PL', N'EXPENSE', N'法人税等',  'D', 7950),
    (N'C330', N'持分法による投資損益',       N'PL', N'REVENUE',   N'営業外収益', 'C', 4840)
) AS s (ConsolAccountCode, ConsolAccountName, StatementType, AccountType, SectionName, NormalBalance, DisplayOrder)
ON t.ConsolAccountCode = s.ConsolAccountCode
WHEN MATCHED THEN UPDATE SET
    ConsolAccountName = s.ConsolAccountName, StatementType = s.StatementType,
    AccountType = s.AccountType, SectionName = s.SectionName,
    NormalBalance = s.NormalBalance, DisplayOrder = s.DisplayOrder, IsEliminationOnly = 1
WHEN NOT MATCHED THEN INSERT
    (ConsolAccountCode, ConsolAccountName, StatementType, AccountType, SectionName,
     NormalBalance, IsEliminationOnly, DisplayOrder)
    VALUES (s.ConsolAccountCode, s.ConsolAccountName, s.StatementType, s.AccountType,
            s.SectionName, s.NormalBalance, 1, s.DisplayOrder);
GO

/*--- 既定の対応づけ (同じコードへ) -----------------------------------*/
INSERT INTO dbo.m_consol_mapping (CompanyCode, AccountCode, ConsolAccountCode, Remarks)
SELECT NULL, c.ConsolAccountCode, c.ConsolAccountCode, N'既定 (同一コード)'
FROM dbo.m_consol_account c
WHERE c.IsEliminationOnly = 0;
GO

/*====================================================================
 * 3. 建設業の許可業種 (建設業法の 29 業種)
 *==================================================================*/
DELETE FROM dbo.m_construction_type;
GO
INSERT INTO dbo.m_construction_type (ConstTypeCode, ConstTypeName, ShortName, IsGeneral, IsLicensed, DisplayOrder) VALUES
 (N'01', N'土木一式工事',                 N'土木一式',   1, 1,  10),
 (N'02', N'建築一式工事',                 N'建築一式',   1, 1,  20),
 (N'03', N'大工工事',                     N'大工',       0, 0,  30),
 (N'04', N'左官工事',                     N'左官',       0, 0,  40),
 (N'05', N'とび・土工・コンクリート工事', N'とび土工',   0, 1,  50),
 (N'06', N'石工事',                       N'石',         0, 0,  60),
 (N'07', N'屋根工事',                     N'屋根',       0, 0,  70),
 (N'08', N'電気工事',                     N'電気',       0, 1,  80),
 (N'09', N'管工事',                       N'管',         0, 1,  90),
 (N'10', N'タイル・れんが・ブロック工事', N'タイル',     0, 0, 100),
 (N'11', N'鋼構造物工事',                 N'鋼構造物',   0, 0, 110),
 (N'12', N'鉄筋工事',                     N'鉄筋',       0, 0, 120),
 (N'13', N'舗装工事',                     N'舗装',       0, 0, 130),
 (N'14', N'しゅんせつ工事',               N'しゅんせつ', 0, 0, 140),
 (N'15', N'板金工事',                     N'板金',       0, 0, 150),
 (N'16', N'ガラス工事',                   N'ガラス',     0, 0, 160),
 (N'17', N'塗装工事',                     N'塗装',       0, 0, 170),
 (N'18', N'防水工事',                     N'防水',       0, 0, 180),
 (N'19', N'内装仕上工事',                 N'内装仕上',   0, 0, 190),
 (N'20', N'機械器具設置工事',             N'機械器具',   0, 1, 200),
 (N'21', N'熱絶縁工事',                   N'熱絶縁',     0, 1, 210),
 (N'22', N'電気通信工事',                 N'電気通信',   0, 0, 220),
 (N'23', N'造園工事',                     N'造園',       0, 0, 230),
 (N'24', N'さく井工事',                   N'さく井',     0, 0, 240),
 (N'25', N'建具工事',                     N'建具',       0, 0, 250),
 (N'26', N'水道施設工事',                 N'水道施設',   0, 0, 260),
 (N'27', N'消防施設工事',                 N'消防施設',   0, 0, 270),
 (N'28', N'清掃施設工事',                 N'清掃施設',   0, 0, 280),
 (N'29', N'解体工事',                     N'解体',       0, 1, 290);
GO

/*====================================================================
 * 4. 経審の評点換算表
 *
 * ★★ 重要 ★★
 * ここに入れてある数値は、計算の「形」を確かめるための仮置きである。
 * 経営事項審査の評点は国土交通省の告示で定められており、改正もある。
 * 実際の申請に使う前に、最新の告示の数値へ入れ替えること。
 * 入れ替えはこの表の行を直すだけでよく、プログラムの変更は要らない。
 *==================================================================*/
DELETE FROM dbo.m_keishin_score_rule;
GO

/*--- 4-1. X1 : 完成工事高評点 (区分ごとの一次式 / 金額は千円) --------*/
INSERT INTO dbo.m_keishin_score_rule
    (RuleType, RuleKey, LowerBound, UpperBound, Slope, Intercept, MinScore, MaxScore, Description) VALUES
 (N'X1_SALES', NULL,           0,      1000, 0.10000000,  397, 397, 2309, N'【仮置き】完成工事高 100 万円未満'),
 (N'X1_SALES', NULL,        1000,     10000, 0.02000000,  477, 397, 2309, N'【仮置き】100 万円以上 1000 万円未満'),
 (N'X1_SALES', NULL,       10000,    100000, 0.00600000,  617, 397, 2309, N'【仮置き】1000 万円以上 1 億円未満'),
 (N'X1_SALES', NULL,      100000,   1000000, 0.00120000,  857, 397, 2309, N'【仮置き】1 億円以上 10 億円未満'),
 (N'X1_SALES', NULL,     1000000,  10000000, 0.00024000, 1097, 397, 2309, N'【仮置き】10 億円以上 100 億円未満'),
 (N'X1_SALES', NULL,    10000000, 100000000, 0.00004800, 1337, 397, 2309, N'【仮置き】100 億円以上 1000 億円未満'),
 (N'X1_SALES', NULL,   100000000,      NULL, 0.00000000, 2309, 397, 2309, N'【仮置き】1000 億円以上 (上限)');
GO

/*--- 4-2. X2 : 自己資本額 (千円) -------------------------------------*/
INSERT INTO dbo.m_keishin_score_rule
    (RuleType, RuleKey, LowerBound, UpperBound, Slope, Intercept, MinScore, MaxScore, Description) VALUES
 (N'X2_CAPITAL', NULL,         0,     10000, 0.01500000,  454, 454, 2280, N'【仮置き】自己資本額 1000 万円未満'),
 (N'X2_CAPITAL', NULL,     10000,    100000, 0.00450000,  559, 454, 2280, N'【仮置き】1000 万円以上 1 億円未満'),
 (N'X2_CAPITAL', NULL,    100000,   1000000, 0.00090000,  919, 454, 2280, N'【仮置き】1 億円以上 10 億円未満'),
 (N'X2_CAPITAL', NULL,   1000000,  10000000, 0.00018000, 1279, 454, 2280, N'【仮置き】10 億円以上 100 億円未満'),
 (N'X2_CAPITAL', NULL,  10000000,      NULL, 0.00000000, 2280, 454, 2280, N'【仮置き】100 億円以上 (上限)');
GO

/*--- 4-3. X2 : 平均利益額 (千円) -------------------------------------*/
INSERT INTO dbo.m_keishin_score_rule
    (RuleType, RuleKey, LowerBound, UpperBound, Slope, Intercept, MinScore, MaxScore, Description) VALUES
 (N'X2_PROFIT', NULL,          0,      1000, 0.20000000,  454, 454, 2280, N'【仮置き】平均利益額 100 万円未満'),
 (N'X2_PROFIT', NULL,       1000,     10000, 0.04000000,  614, 454, 2280, N'【仮置き】100 万円以上 1000 万円未満'),
 (N'X2_PROFIT', NULL,      10000,    100000, 0.01000000,  914, 454, 2280, N'【仮置き】1000 万円以上 1 億円未満'),
 (N'X2_PROFIT', NULL,     100000,   1000000, 0.00100000, 1724, 454, 2280, N'【仮置き】1 億円以上 10 億円未満'),
 (N'X2_PROFIT', NULL,    1000000,      NULL, 0.00000000, 2280, 454, 2280, N'【仮置き】10 億円以上 (上限)');
GO

/*--- 4-4. Y : 経営状況分析の A 点 → Y 点 -----------------------------*/
INSERT INTO dbo.m_keishin_score_rule
    (RuleType, RuleKey, LowerBound, UpperBound, Slope, Intercept, MinScore, MaxScore, Description) VALUES
 (N'Y_SCORE', NULL, -100, NULL, 167.30000000, 583, 0, 1595, N'【仮置き】Y = 167.3 × A + 583 (0 〜 1595 で頭打ち)');
GO

/*--- 4-5. Z : 技術職員数値 (点) --------------------------------------*/
INSERT INTO dbo.m_keishin_score_rule
    (RuleType, RuleKey, LowerBound, UpperBound, Slope, Intercept, MinScore, MaxScore, Description) VALUES
 (N'Z_ENGINEER', NULL,      0,     10, 10.00000000,  456, 456, 2335, N'【仮置き】技術職員数値 10 点未満'),
 (N'Z_ENGINEER', NULL,     10,    100,  3.00000000,  526, 456, 2335, N'【仮置き】10 点以上 100 点未満'),
 (N'Z_ENGINEER', NULL,    100,   1000,  0.80000000,  746, 456, 2335, N'【仮置き】100 点以上 1000 点未満'),
 (N'Z_ENGINEER', NULL,   1000,  10000,  0.10000000, 1446, 456, 2335, N'【仮置き】1000 点以上 1 万点未満'),
 (N'Z_ENGINEER', NULL,  10000,   NULL,  0.00000000, 2335, 456, 2335, N'【仮置き】1 万点以上 (上限)');
GO

/*--- 4-6. Z : 元請完成工事高 (千円) ----------------------------------*/
INSERT INTO dbo.m_keishin_score_rule
    (RuleType, RuleKey, LowerBound, UpperBound, Slope, Intercept, MinScore, MaxScore, Description) VALUES
 (N'Z_SALES', NULL,         0,     10000, 0.02000000,  456, 456, 2280, N'【仮置き】元請完成工事高 1000 万円未満'),
 (N'Z_SALES', NULL,     10000,    100000, 0.00600000,  596, 456, 2280, N'【仮置き】1000 万円以上 1 億円未満'),
 (N'Z_SALES', NULL,    100000,   1000000, 0.00120000,   1076, 456, 2280, N'【仮置き】1 億円以上 10 億円未満'),
 (N'Z_SALES', NULL,   1000000,  10000000, 0.00020000, 1676, 456, 2280, N'【仮置き】10 億円以上 100 億円未満'),
 (N'Z_SALES', NULL,  10000000,      NULL, 0.00000000, 2280, 456, 2280, N'【仮置き】100 億円以上 (上限)');
GO

/*--- 4-7. 技術者 1 人あたりの点数 ------------------------------------*/
INSERT INTO dbo.m_keishin_score_rule
    (RuleType, RuleKey, LowerBound, UpperBound, Slope, Intercept, Description) VALUES
 (N'ENGINEER', N'L1', 0, NULL, 0, 6, N'1 級監理受講者'),
 (N'ENGINEER', N'L2', 0, NULL, 0, 5, N'1 級技術者'),
 (N'ENGINEER', N'L3', 0, NULL, 0, 4, N'監理技術者補佐'),
 (N'ENGINEER', N'L4', 0, NULL, 0, 3, N'登録基幹技能者'),
 (N'ENGINEER', N'L5', 0, NULL, 0, 2, N'2 級技術者'),
 (N'ENGINEER', N'L6', 0, NULL, 0, 1, N'その他の技術者');
GO

/*--- 4-8. W : その他審査項目の加減点 ---------------------------------*/
INSERT INTO dbo.m_keishin_score_rule
    (RuleType, RuleKey, LowerBound, UpperBound, Slope, Intercept, Description) VALUES
 (N'W_ITEM', N'HEALTH',      0, NULL, 0, -40, N'【仮置き】健康保険 未加入 (減点)'),
 (N'W_ITEM', N'PENSION',     0, NULL, 0, -40, N'【仮置き】厚生年金 未加入 (減点)'),
 (N'W_ITEM', N'EMPLOYMENT',  0, NULL, 0, -40, N'【仮置き】雇用保険 未加入 (減点)'),
 (N'W_ITEM', N'RETIREMENT',  0, NULL, 0,  15, N'【仮置き】退職一時金制度・企業年金 (加点)'),
 (N'W_ITEM', N'WELFARE',     0, NULL, 0,  15, N'【仮置き】法定外労働災害補償 (加点)'),
 (N'W_ITEM', N'ISO9001',     0, NULL, 0,   5, N'【仮置き】ISO 9001 登録 (加点)'),
 (N'W_ITEM', N'ISO14001',    0, NULL, 0,   5, N'【仮置き】ISO 14001 登録 (加点)'),
 (N'W_ITEM', N'ECOACTION',   0, NULL, 0,   3, N'【仮置き】エコアクション 21 認証 (加点)'),
 (N'W_ITEM', N'YOUNG',       0, NULL, 0,   1, N'【仮置き】若年技術者の育成 (加点)'),
 (N'W_ITEM', N'VIOLATION',   0, NULL, 0, -30, N'【仮置き】建設業法違反 1 件あたり (減点)'),
 (N'W_ITEM', N'SCALE',       0, NULL, 0,  10, N'【仮置き】W 点の換算係数 (合計 × 10 / 全項目数)');
GO

/*====================================================================
 * 5. 積算のマスタ
 *==================================================================*/
DELETE FROM dbo.m_composite_line;
DELETE FROM dbo.m_composite_price;
DELETE FROM dbo.m_unit_price;
DELETE FROM dbo.m_cost_item;
GO

/*--- 5-1. 積算科目 (空調設備工事を想定した例) ------------------------*/
INSERT INTO dbo.m_cost_item (CostItemCode, CostItemName, ParentCode, ItemLevel, CostType, UnitName, AccountCode, DisplayOrder) VALUES
 (N'A',      N'機器設備工事',       NULL,   1, N'MATERIAL', N'式', N'5110',  10),
 (N'A10',    N'空調機器',           N'A',   2, N'MATERIAL', N'式', N'5110',  11),
 (N'A10-01', N'パッケージエアコン', N'A10', 3, N'MATERIAL', N'台', N'5110',  12),
 (N'A10-02', N'全熱交換器',         N'A10', 3, N'MATERIAL', N'台', N'5110',  13),
 (N'A20',    N'換気機器',           N'A',   2, N'MATERIAL', N'式', N'5110',  14),
 (N'A20-01', N'送風機',             N'A20', 3, N'MATERIAL', N'台', N'5110',  15),
 (N'B',      N'配管工事',           NULL,   1, N'MATERIAL', N'式', N'5110',  20),
 (N'B10',    N'冷媒配管',           N'B',   2, N'MATERIAL', N'm',  N'5110',  21),
 (N'B10-01', N'銅管 (被覆付)',      N'B10', 3, N'MATERIAL', N'm',  N'5110',  22),
 (N'B20',    N'ドレン配管',         N'B',   2, N'MATERIAL', N'm',  N'5110',  23),
 (N'B20-01', N'塩ビ管 VP40',        N'B20', 3, N'MATERIAL', N'm',  N'5110',  24),
 (N'C',      N'ダクト工事',         NULL,   1, N'MATERIAL', N'式', N'5110',  30),
 (N'C10',    N'亜鉛鉄板ダクト',     N'C',   2, N'MATERIAL', N'm2', N'5110',  31),
 (N'C10-01', N'角ダクト 製作・据付', N'C10', 3, N'MATERIAL', N'm2', N'5110',  32),
 (N'D',      N'電気配線工事',       NULL,   1, N'SUBCON',   N'式', N'5110',  40),
 (N'D10',    N'動力配線',           N'D',   2, N'SUBCON',   N'm',  N'5110',  41),
 (N'E',      N'労務費',             NULL,   1, N'LABOR',    N'人', N'5110',  50),
 (N'E10',    N'設備工',             N'E',   2, N'LABOR',    N'人', N'5110',  51),
 (N'E20',    N'普通作業員',         N'E',   2, N'LABOR',    N'人', N'5110',  52),
 (N'F',      N'機械経費',           NULL,   1, N'MACHINE',  N'式', N'5110',  60),
 (N'F10',    N'揚重機械',           N'F',   2, N'MACHINE',  N'日', N'5110',  61),
 (N'G',      N'直接経費',           NULL,   1, N'EXPENSE',  N'式', N'5110',  70),
 (N'G10',    N'運搬費',             N'G',   2, N'EXPENSE',  N'式', N'5110',  71),
 (N'G20',    N'廃材処分費',         N'G',   2, N'EXPENSE',  N'式', N'5110',  72);
GO

/*--- 5-2. 単価マスタ -------------------------------------------------*/
INSERT INTO dbo.m_unit_price (PriceCode, PriceName, Spec, CostType, UnitName, UnitPrice, SourceName) VALUES
 (N'M-PAC-050', N'パッケージエアコン 天カセ4方向', N'5.0kW 三相200V', N'MATERIAL', N'台', 285000, N'メーカー見積'),
 (N'M-PAC-080', N'パッケージエアコン 天カセ4方向', N'8.0kW 三相200V', N'MATERIAL', N'台', 396000, N'メーカー見積'),
 (N'M-HEX-500', N'全熱交換器',                     N'500m3/h',        N'MATERIAL', N'台',  92000, N'メーカー見積'),
 (N'M-FAN-300', N'有圧換気扇',                     N'φ300',          N'MATERIAL', N'台',  38000, N'メーカー見積'),
 (N'M-CU-0635', N'被覆銅管 2分3分',                N'6.35/9.52',      N'MATERIAL', N'm',    1850, N'積算資料'),
 (N'M-CU-0952', N'被覆銅管 3分4分',                N'9.52/12.7',      N'MATERIAL', N'm',    2450, N'積算資料'),
 (N'M-VP-040',  N'硬質塩化ビニル管',               N'VP40',           N'MATERIAL', N'm',     680, N'積算資料'),
 (N'M-DCT-GAL', N'亜鉛鉄板 角ダクト',              N't=0.6',          N'MATERIAL', N'm2',   4200, N'積算資料'),
 (N'L-SETSUBI', N'設備工',                         NULL,              N'LABOR',    N'人',  27500, N'公共工事設計労務単価'),
 (N'L-FUTSU',   N'普通作業員',                     NULL,              N'LABOR',    N'人',  21000, N'公共工事設計労務単価'),
 (N'L-DENKI',   N'電工',                           NULL,              N'LABOR',    N'人',  26500, N'公共工事設計労務単価'),
 (N'K-YUNIC',   N'ユニック車 4t',                  NULL,              N'MACHINE',  N'日',  38000, N'リース見積'),
 (N'K-KOSHO',   N'高所作業車 10m',                 NULL,              N'MACHINE',  N'日',  22000, N'リース見積'),
 (N'S-DENKI',   N'電気配線工事 (外注)',            NULL,              N'SUBCON',   N'm',    1200, N'協力会社見積'),
 (N'E-UNPAN',   N'運搬費',                         NULL,              N'EXPENSE',  N'式', 120000, N'実績'),
 (N'E-HAIZAI',  N'廃材処分費',                     NULL,              N'EXPENSE',  N'm3',  18000, N'実績');
GO

/*--- 5-3. 複合単価 (歩掛) --------------------------------------------*/
INSERT INTO dbo.m_composite_price (CompositeCode, CompositeName, Spec, UnitName, Remarks) VALUES
 (N'CP-PAC-050', N'パッケージエアコン 据付 (5.0kW)', N'天カセ4方向', N'台', N'機器本体・据付手間・吊りボルトを含む'),
 (N'CP-CU-0635', N'冷媒配管 敷設 (2分3分)',          N'被覆銅管',    N'm',  N'材料・保温・支持金物・手間'),
 (N'CP-DCT-GAL', N'角ダクト 製作据付',               N't=0.6',       N'm2', N'材料・製作・吊り込み');
GO

INSERT INTO dbo.m_composite_line (CompositeId, [LineNo], PriceCode, ItemName, CostType, UnitName, Quantity, UnitPrice, Amount)
SELECT c.CompositeId, v.Ln, v.PriceCode, v.ItemName, v.CostType, v.UnitName, v.Qty, v.UnitPrice, v.Amount
FROM (VALUES
 (N'CP-PAC-050', 1, N'M-PAC-050', N'パッケージエアコン 5.0kW', N'MATERIAL', N'台', CAST(1.0000 AS DECIMAL(18,4)), CAST(285000 AS DECIMAL(18,2)), CAST(285000 AS DECIMAL(18,2))),
 (N'CP-PAC-050', 2, N'L-SETSUBI', N'設備工',                   N'LABOR',    N'人', 0.8000,  27500,  22000),
 (N'CP-PAC-050', 3, N'L-FUTSU',   N'普通作業員',               N'LABOR',    N'人', 0.4000,  21000,   8400),
 (N'CP-PAC-050', 4, N'K-KOSHO',   N'高所作業車',               N'MACHINE',  N'日', 0.2000,  22000,   4400),
 (N'CP-CU-0635', 1, N'M-CU-0635', N'被覆銅管 2分3分',          N'MATERIAL', N'm',  1.0500,   1850,   1943),
 (N'CP-CU-0635', 2, N'L-SETSUBI', N'設備工',                   N'LABOR',    N'人', 0.0600,  27500,   1650),
 (N'CP-DCT-GAL', 1, N'M-DCT-GAL', N'亜鉛鉄板 角ダクト',        N'MATERIAL', N'm2', 1.1000,   4200,   4620),
 (N'CP-DCT-GAL', 2, N'L-SETSUBI', N'設備工',                   N'LABOR',    N'人', 0.1500,  27500,   4125),
 (N'CP-DCT-GAL', 3, N'L-FUTSU',   N'普通作業員',               N'LABOR',    N'人', 0.0800,  21000,   1680)
) AS v (CompositeCode, Ln, PriceCode, ItemName, CostType, UnitName, Qty, UnitPrice, Amount)
INNER JOIN dbo.m_composite_price c ON c.CompositeCode = v.CompositeCode;
GO

/* 複合単価の合計を明細から求め直す */
UPDATE c SET
    MaterialCost = x.Mat, LaborCost = x.Lab, MachineCost = x.Mac, OtherCost = x.Oth,
    TotalCost = x.Mat + x.Lab + x.Mac + x.Oth
FROM dbo.m_composite_price c
INNER JOIN (
    SELECT CompositeId,
           SUM(CASE WHEN CostType = N'MATERIAL' THEN Amount ELSE 0 END) AS Mat,
           SUM(CASE WHEN CostType = N'LABOR'    THEN Amount ELSE 0 END) AS Lab,
           SUM(CASE WHEN CostType = N'MACHINE'  THEN Amount ELSE 0 END) AS Mac,
           SUM(CASE WHEN CostType IN (N'SUBCON', N'EXPENSE') THEN Amount ELSE 0 END) AS Oth
    FROM dbo.m_composite_line GROUP BY CompositeId
) x ON x.CompositeId = c.CompositeId;
GO

/*====================================================================
 * 6. 生産管理のマスタ
 *==================================================================*/
DELETE FROM dbo.m_workcenter;
GO

/* 製造の作業区は技術部に置く。無い環境では最初の実部門へ寄せる。 */
DECLARE @mfgDept NVARCHAR(10) =
    COALESCE((SELECT DeptCode FROM dbo.m_department WHERE DeptCode = N'D300' AND IsActive = 1),
             (SELECT TOP 1 DeptCode FROM dbo.m_department WHERE DeptCode <> N'*' AND IsActive = 1 ORDER BY DisplayOrder));
DECLARE @subPartner NVARCHAR(10) = (SELECT TOP 1 PartnerCode FROM dbo.m_partner WHERE IsActive = 1 ORDER BY PartnerCode);

INSERT INTO dbo.m_workcenter (WorkcenterCode, WorkcenterName, DeptCode, IsSubcontract, PartnerCode, DailyHours, ParallelCount, Efficiency, HourlyRate, Description, DisplayOrder) VALUES
 (N'WC-CUT',   N'切断ライン',     @mfgDept, 0, NULL,        8.0, 2, 85.0, 3800, N'自社工場 : 板金の切断',        10),
 (N'WC-BEND',  N'曲げ加工ライン', @mfgDept, 0, NULL,        8.0, 1, 85.0, 4200, N'自社工場 : プレスブレーキ',    20),
 (N'WC-WELD',  N'溶接ライン',     @mfgDept, 0, NULL,        8.0, 3, 80.0, 4600, N'自社工場 : 溶接',              30),
 (N'WC-ASSY',  N'組立ライン',     @mfgDept, 0, NULL,        8.0, 2, 90.0, 3500, N'自社工場 : 組立・検査',        40),
 (N'WC-PLAT',  N'めっき (委託)',  @mfgDept, 1, @subPartner, 8.0, 1, 95.0,    0, N'委託 : 表面処理を外部へ出す',  50),
 (N'WC-PAINT', N'塗装 (委託)',    @mfgDept, 1, @subPartner, 8.0, 1, 95.0,    0, N'委託 : 粉体塗装を外部へ出す',  60);
GO

/* 標準工順に作業区を割り当てる (未設定のものだけ) */
UPDATE pp SET WorkcenterCode = wc.WorkcenterCode
FROM dbo.m_product_process pp
INNER JOIN dbo.m_process p ON p.ProcessCode = pp.ProcessCode
CROSS APPLY (
    SELECT TOP 1 WorkcenterCode FROM dbo.m_workcenter
    WHERE IsActive = 1
      AND (p.ProcessName LIKE N'%切断%' AND WorkcenterCode = N'WC-CUT'
        OR p.ProcessName LIKE N'%曲げ%' AND WorkcenterCode = N'WC-BEND'
        OR p.ProcessName LIKE N'%溶接%' AND WorkcenterCode = N'WC-WELD'
        OR p.ProcessName LIKE N'%組立%' AND WorkcenterCode = N'WC-ASSY'
        OR p.ProcessName LIKE N'%塗装%' AND WorkcenterCode = N'WC-PAINT'
        OR p.ProcessName LIKE N'%めっき%' AND WorkcenterCode = N'WC-PLAT')
) wc
WHERE pp.WorkcenterCode IS NULL;
GO

/* 委託の作業区を使う工程は外注扱いにする */
UPDATE pp SET IsSubcontract = 1
FROM dbo.m_product_process pp
INNER JOIN dbo.m_workcenter wc ON wc.WorkcenterCode = pp.WorkcenterCode
WHERE wc.IsSubcontract = 1;
GO

/*--- 品目の手配区分 : 構成品を持つものは製造、持たないものは購買 ----*/
UPDATE p SET SourceType = N'MAKE', LeadTimeDays = 3, LotSize = 1
FROM dbo.m_product p
WHERE EXISTS (SELECT 1 FROM dbo.m_product_component c WHERE c.ParentProductCode = p.ProductCode);
GO
UPDATE p SET SourceType = N'BUY',
             LeadTimeDays = ISNULL((SELECT MIN(LeadTimeDays) FROM dbo.m_product_supplier s
                                    WHERE s.ProductCode = p.ProductCode AND s.IsActive = 1), 5),
             SafetyStock = 10, LotSize = 10
FROM dbo.m_product p
WHERE NOT EXISTS (SELECT 1 FROM dbo.m_product_component c WHERE c.ParentProductCode = p.ProductCode);
GO

/*====================================================================
 * 7. 追加した機能をメニューへ
 *==================================================================*/
DELETE FROM dbo.m_feature WHERE FeatureKey IN (
    N'group.company', N'consol.package', N'consol.worksheet', N'consol.bi', N'consol.tax',
    N'cluster.monitor',
    N'const.keishin', N'const.estimate', N'const.acceptance',
    N'mfg.plan', N'mfg.mrp', N'mfg.subcontract', N'mfg.load');
GO

INSERT INTO dbo.m_feature (FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType, ParentOnly, DisplayOrder) VALUES
 /*--- グループ・連結 (親会社のみ) ---*/
 (N'group.company',    N'グループ会社',       N'グループ', N'グループ会社の登録と、会社ごとのデータベースの状態',       N'ACCOUNTING,EXECUTIVE,ADMIN', NULL, 1, 300),
 (N'consol.package',   N'連結パッケージ',     N'グループ', N'連結決算の作成・各社残高の取込・消去仕訳',                 N'ACCOUNTING,EXECUTIVE,ADMIN', NULL, 1, 310),
 (N'consol.worksheet', N'連結精算表',         N'グループ', N'個別合算 → 消去 → 連結 の精算表と連結 BS/PL',            N'ACCOUNTING,EXECUTIVE,ADMIN', NULL, 1, 320),
 (N'consol.bi',        N'統合BI',             N'グループ', N'グループ全社の売上・利益・予実をまとめて見る',             N'MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 1, 330),
 (N'consol.tax',       N'連結税務',           N'グループ', N'グループ通算を前提とした所得と欠損金の通算試算',           N'ACCOUNTING,EXECUTIVE,ADMIN', NULL, 1, 340),

 /*--- 分散処理 ---*/
 (N'cluster.monitor',  N'分散処理モニタ',     N'システム', N'重い集計をシャードに分けて複数ノードで実行する',           N'ACCOUNTING,EXECUTIVE,ADMIN', NULL, 0, 350),

 /*--- 工事 ---*/
 (N'const.estimate',   N'積算',               N'工事',     N'内訳書の作成・複合単価の展開・見積/実行予算への連携',      N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', N'CONSTRUCTION', 0, 205),
 (N'const.keishin',    N'経営事項審査',       N'工事',     N'完成工事高の集計・技術職員名簿・評点の試算と帳票出力',     N'MANAGER,ACCOUNTING,EXECUTIVE,ADMIN',          N'CONSTRUCTION', 0, 206),
 (N'const.acceptance', N'発注書・請書',       N'工事',     N'発注書の発行と、注文請書の受領管理・督促',                 N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL,            0, 207),

 /*--- 製造 ---*/
 (N'mfg.plan',         N'生産計画',           N'製造',     N'基準生産計画の作成と製造指示への展開',                     N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', N'MANUFACTURING', 0, 225),
 (N'mfg.mrp',          N'所要量計算',         N'製造',     N'部品展開・在庫引当・製造/購買/外注の手配',                 N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', N'MANUFACTURING', 0, 226),
 (N'mfg.load',         N'設備負荷',           N'製造',     N'作業区ごとの能力と負荷の山積み',                           N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', N'MANUFACTURING', 0, 227),
 (N'mfg.subcontract',  N'外注加工',           N'製造',     N'委託先への加工依頼・材料の支給 (有償/無償)・受入',         N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', N'MANUFACTURING', 0, 228);
GO

/*====================================================================
 * 8. 取引先にグループ会社の印をつける
 *
 * 内部取引の抽出に使う。取引先マスタに他のグループ会社を
 * 登録しておき、GroupCompanyCode に会社コードを入れる。
 *==================================================================*/
MERGE dbo.m_partner AS t
USING (VALUES
    (N'G001', N'サンプル空調設備株式会社',     N'ｻﾝﾌﾟﾙｸｳﾁｮｳｾﾂﾋﾞ',   N'C001'),
    (N'G002', N'サンプル空調サービス株式会社', N'ｻﾝﾌﾟﾙｸｳﾁｮｳｻｰﾋﾞｽ', N'C002'),
    (N'G003', N'サンプル設備工業株式会社',     N'ｻﾝﾌﾟﾙｾﾂﾋﾞｺｳｷﾞｮｳ', N'C003')
) AS s (PartnerCode, PartnerName, PartnerKana, GroupCompanyCode)
ON t.PartnerCode = s.PartnerCode
WHEN MATCHED THEN UPDATE SET
    PartnerName = s.PartnerName, PartnerKana = s.PartnerKana,
    GroupCompanyCode = s.GroupCompanyCode
WHEN NOT MATCHED THEN INSERT (PartnerCode, PartnerName, PartnerKana, GroupCompanyCode, ClosingDay, PaymentMonthOffset, PaymentDay, IsActive)
     VALUES (s.PartnerCode, s.PartnerName, s.PartnerKana, s.GroupCompanyCode, 31, 1, 31, 1);
GO

/* 自社の行は内部取引の相手にはならないので、自社コードは外す */
UPDATE dbo.m_partner SET GroupCompanyCode = NULL
WHERE GroupCompanyCode = (SELECT ConfigValue FROM dbo.m_system_config WHERE ConfigKey = N'COMPANY_CODE');
GO

/*====================================================================
 * 9. システム設定の追加
 *==================================================================*/
MERGE dbo.m_system_config AS t
USING (VALUES
    (N'COMPANY_CODE',        N'C001',  N'この データベースが属する会社コード (統制データベースの m_company)'),
    (N'CONSOL_GOODWILL_YEARS', N'5',   N'のれんの償却年数'),
    (N'ESTIMATE_COMMON_TEMP_RATE', N'6.5',  N'積算の共通仮設費率の既定 (%)'),
    (N'ESTIMATE_SITE_MGMT_RATE',   N'12.0', N'積算の現場管理費率の既定 (%)'),
    (N'ESTIMATE_GENERAL_RATE',     N'8.0',  N'積算の一般管理費等率の既定 (%)'),
    (N'ACCEPTANCE_DUE_DAYS', N'14',    N'請書の返送期限 (発注日からの日数)'),
    (N'MRP_HORIZON_DAYS',    N'90',    N'所要量計算の対象期間 (日)')
) AS s (ConfigKey, ConfigValue, Description)
ON t.ConfigKey = s.ConfigKey
WHEN NOT MATCHED THEN INSERT (ConfigKey, ConfigValue, Description)
     VALUES (s.ConfigKey, s.ConfigValue, s.Description);
GO

PRINT N'05_extension_seed.sql : 追加機能の初期データを登録しました。';
GO
