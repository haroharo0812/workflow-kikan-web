/**********************************************************************
 * ワークフロー型基幹システム
 * 02_master_seed.sql : マスタ初期データ
 *
 * パスワードは PBKDF2-HMAC-SHA256 / 反復 100,000 / ソルト16B / 鍵32B
 *   admin     : Admin#2026
 *   その他全員 : Pass#2026
 **********************************************************************/

USE [ExpenseAccountingDb];
GO
SET NOCOUNT ON;
GO

/*====================================================================
 * 1. システム設定
 *==================================================================*/
DELETE FROM dbo.m_system_config;
INSERT INTO dbo.m_system_config (ConfigKey, ConfigValue, Description) VALUES
 (N'COMPANY_NAME',            N'サンプル空調設備株式会社', N'会社名 (帳票ヘッダに表示)'),
 (N'CURRENT_FISCAL_YEAR',     N'2026',      N'現在の会計年度'),
 (N'EXPENSE_DEADLINE_DAYS',   N'60',        N'発生日から申請までの許容日数'),
 (N'TAX_ROUNDING',            N'FLOOR',     N'消費税端数処理 FLOOR/ROUND/CEILING'),
 (N'ACC_CASH',                N'1110',      N'現金'),
 (N'ACC_BANK',                N'1120',      N'普通預金 (支払出金元の既定)'),
 (N'ACC_ADVANCE',             N'1160',      N'仮払金'),
 (N'ACC_RECEIVABLE_OTHER',    N'1180',      N'未収入金 (仮払戻入)'),
 (N'ACC_INPUT_TAX',           N'1210',      N'仮払消費税等'),
 (N'ACC_PAYABLE_OTHER',       N'2120',      N'未払金'),
 (N'ACC_INCOME_SUMMARY',      N'9990',      N'損益 (決算振替用)'),
 (N'ACC_RETAINED_EARNINGS',   N'3310',      N'繰越利益剰余金'),
 (N'ACC_RECEIVABLE',          N'1140',      N'売掛金 (請求の計上先)'),
 (N'ACC_SALES',               N'4120',      N'売上高 (請求明細の既定科目)'),
 (N'ACC_OUTPUT_TAX',          N'2210',      N'仮受消費税等'),
 (N'ACC_BANK_FEE',            N'6290',      N'支払手数料 (入金時に差し引かれた振込手数料)'),
 (N'ACC_SUSPENSE_RECEIPT',    N'2150',      N'仮受金 (過入金の受け皿)'),
 (N'ORDER_REQUEST_REQUIRED_AMOUNT', N'100000', N'この金額以上の発注は承認済みの申請への紐づけを必須にする'),
 (N'EDI_DEFAULT_ORDER_ACCOUNT', N'6250',    N'EDI で取り込んだ発注明細の既定の計上科目'),
 (N'ACC_COGS',                N'5120',      N'売上原価 (商品マスタの既定の仕入科目)'),
 (N'PRODUCT_SALES_TAX',       N'T10S',      N'商品マスタの既定の売上税区分'),
 (N'PRODUCT_PURCHASE_TAX',    N'T10',       N'商品マスタの既定の仕入税区分'),
 (N'SALES_TARGET_MARGIN_RATE', N'25.0',     N'目標粗利率(%)。販売見積がこれを下回ると画面で警告する'),
 (N'BUSINESS_TYPES',          N'RETAIL,CONSTRUCTION,MANUFACTURING', N'有効な業態 (RETAIL=物販 / CONSTRUCTION=工事 / MANUFACTURING=製造)。ここに無い業態のメニューは表示しない'),
 (N'ACC_PROJECT_WIP',         N'1310',      N'未成工事支出金 (工事原価の集計先)'),
 (N'ACC_PROJECT_SALES',       N'4110',      N'完成工事高'),
 (N'ACC_PROJECT_COGS',        N'5110',      N'完成工事原価'),
 (N'ACC_PROJECT_ADVANCE',     N'2160',      N'未成工事受入金 (前受金)'),
 (N'ACC_LABOR_TRANSFER',      N'6120',      N'工数の労務費振替元 (給料手当)'),
 (N'PROJECT_DEFAULT_RATE',    N'3500',      N'工数入力の既定の時間単価 (円/時)'),
 (N'ACC_MATERIAL',            N'1320',      N'材料 (在庫)'),
 (N'ACC_WIP',                 N'1330',      N'仕掛品'),
 (N'ACC_SEMI',                N'1340',      N'半製品'),
 (N'ACC_FINISHED',            N'1350',      N'製品'),
 (N'CTAX_METHOD',             N'GENERAL',   N'消費税の課税方式 GENERAL=原則課税 / SIMPLE=簡易課税'),
 (N'CTAX_SIMPLE_CATEGORY',    N'5',         N'簡易課税の事業区分 (1〜6)'),
 (N'CTAX_TAXABLE_SALES_RATIO', N'95',       N'課税売上割合(%)。95%以上なら仕入税額を全額控除する'),
 (N'CORP_TAX_IS_SMALL',       N'1',         N'中小法人か (1=はい)。年800万円以下の軽減税率を使う'),
 (N'CORP_TAX_RATE_LOW',       N'15.0',      N'法人税率(%) 年800万円以下の部分'),
 (N'CORP_TAX_RATE_HIGH',      N'23.2',      N'法人税率(%) 年800万円超の部分'),
 (N'CORP_TAX_LOCAL_RATE',     N'10.3',      N'地方法人税率(%) 法人税額に対して'),
 (N'PAY_HEALTH_RATE',         N'9.98',      N'健康保険料率(%) 労使折半のため本人負担はこの半分'),
 (N'PAY_CARE_RATE',           N'1.59',      N'介護保険料率(%) 40歳以上65歳未満に加算。労使折半'),
 (N'PAY_CARE_AGE',            N'40',        N'介護保険料の加算が始まる年齢'),
 (N'PAY_PENSION_RATE',        N'18.30',     N'厚生年金保険料率(%) 労使折半のため本人負担はこの半分'),
 (N'PAY_EMPLOYMENT_RATE',     N'0.55',      N'雇用保険料率(%) 本人負担分 (労使折半ではない)'),
 (N'PAY_OVERTIME_RATE',       N'125',       N'時間外手当の割増率(%)'),
 (N'PAY_MONTHLY_HOURS',       N'160',       N'時間単価を求めるときの月間所定労働時間'),
 (N'PAY_BASIC_DEDUCTION',     N'480000',    N'基礎控除 (年額)'),
 (N'PAY_DEPENDENT_DEDUCTION', N'380000',    N'扶養親族等 1 人あたりの控除 (年額)'),
 (N'ACC_SALARY',              N'6120',      N'給料手当 (給与仕訳の借方)'),
 (N'ACC_OFFICER_SALARY',      N'6110',      N'役員報酬 (役員の給与仕訳の借方)'),
 (N'ACC_LEGAL_WELFARE',       N'6130',      N'法定福利費 (会社負担の社会保険料)'),
 (N'ACC_DEPOSIT',             N'2140',      N'預り金 (社会保険料・源泉所得税・住民税の預り)'),
 (N'ASSIGN_MAX_RATE',         N'100',       N'1 人が同じ日に手配される稼働率の合計の上限(%)。超えると画面で注意を出す'),
 (N'BI_TARGET_SERVER',        N'.\SQLEXPRESS', N'分析用データのコピー先サーバー (別インスタンスにする場合はここを変える)'),
 (N'BI_TARGET_DATABASE',      N'ExpenseAccountingBiDb', N'分析用データのコピー先データベース。無ければ作成する'),
 (N'BI_TARGET_AUTH',          N'INTEGRATED', N'コピー先の認証 INTEGRATED=Windows認証 / SQL=SQL Server認証'),
 (N'BI_TARGET_USER',          N'',          N'コピー先のログイン名 (SQL Server 認証のときだけ使う)'),
 (N'BI_TARGET_PASSWORD',      N'',          N'コピー先のパスワード (SQL Server 認証のときだけ使う)'),
 (N'BI_TARGET_TABLES',        N'v_journal_line_ext,m_account,m_department,m_partner,m_fiscal_period,t_budget,t_budget_line,v_sales_profit,v_project_cost', N'コピーする対象 (カンマ区切り)'),
 (N'BI_TARGET_MARGIN_RATE',   N'35.0',      N'目標限界利益率(%)。管理会計の画面でこれを下回ると注意を出す'),
 (N'FB_REQUESTOR_CODE',       N'0000000000', N'全銀データ 依頼人コード'),
 (N'FB_REQUESTOR_NAME',       N'ｻﾝﾌﾟﾙｸｳﾁｮｳｾﾂﾋﾞ(ｶ', N'全銀データ 依頼人名 (半角カナ40桁)'),
 (N'FB_BANK_CODE',            N'0001',      N'全銀データ 仕向銀行番号'),
 (N'FB_BANK_NAME',            N'ﾐｽﾞﾎ',       N'全銀データ 仕向銀行名'),
 (N'FB_BRANCH_CODE',          N'001',       N'全銀データ 仕向支店番号'),
 (N'FB_BRANCH_NAME',          N'ﾎﾝﾃﾝ',       N'全銀データ 仕向支店名'),
 (N'FB_ACCOUNT_TYPE',         N'1',         N'全銀データ 預金種目'),
 (N'FB_ACCOUNT_NO',           N'1234567',   N'全銀データ 口座番号');
GO

/*====================================================================
 * 2. 部門
 *==================================================================*/
DELETE FROM dbo.m_department;
INSERT INTO dbo.m_department (DeptCode, DeptName, ParentDeptCode, DisplayOrder) VALUES
 (N'*',    N'全社共通', NULL, 0);
INSERT INTO dbo.m_department (DeptCode, DeptName, ParentDeptCode, DisplayOrder) VALUES
 (N'D000', N'本社',     NULL, 10);
INSERT INTO dbo.m_department (DeptCode, DeptName, ParentDeptCode, DisplayOrder) VALUES
 (N'D100', N'営業部',   N'D000', 20),
 (N'D200', N'工事部',   N'D000', 30),
 (N'D300', N'技術部',   N'D000', 40),
 (N'D800', N'経理部',   N'D000', 80),
 (N'D900', N'管理本部', N'D000', 90);
GO

/*====================================================================
 * 3. 利用者
 *==================================================================*/
DELETE FROM dbo.m_user;
SET IDENTITY_INSERT dbo.m_user ON;

INSERT INTO dbo.m_user
 (UserId, LoginId, UserName, PasswordHash, PasswordSalt, RoleCode, DeptCode, Email,
  BankCode, BranchCode, BankAccountType, BankAccountNo, BankAccountKana)
VALUES
 (1, N'admin',     N'管理 太郎',   0x40AB1B2E3EB662869E8CB4D2EB594387667248061CED91B717AA9B91C68F882D, 0x7160D26A7EE0833F7754B392BF077ABE, N'ADMIN',      N'D900', N'admin@example.co.jp',     N'0001', N'001', N'1', N'1000001', N'ｶﾝﾘ ﾀﾛｳ'),
 (2, N'yamada',    N'山田 一郎',   0x076AC7CA08FDB092433ED90B8CF25AB0045891C5346AE1E5A0D7F8D2D46FD63F, 0x1C3D111E035A36CAC03A0F842F336DAC, N'EMPLOYEE',   N'D100', N'yamada@example.co.jp',    N'0005', N'123', N'1', N'2000002', N'ﾔﾏﾀﾞ ｲﾁﾛｳ'),
 (3, N'suzuki',    N'鈴木 部長',   0xCE35044A4ED6AC31242DF59C253DEFE6D25732C700ECAFB1600C0654CA6DCF5D, 0x5270A517FB8E3194E0CF5A736FA1028A, N'MANAGER',    N'D100', N'suzuki@example.co.jp',    N'0005', N'123', N'1', N'2000003', N'ｽｽﾞｷ ﾌﾞﾁｮｳ'),
 (4, N'tanaka',    N'田中 二郎',   0xD6784F99B3AEF552125AFCF5055CDAB33D4CA2A83A362490D7C1023866F7D1AA, 0xB239BDB72F2D03E321FF995D503C50AE, N'EMPLOYEE',   N'D200', N'tanaka@example.co.jp',    N'0009', N'045', N'1', N'3000004', N'ﾀﾅｶ ｼﾞﾛｳ'),
 (5, N'ito',       N'伊藤 部長',   0x0A7640A8E536C73E41E9BDD9E66D08E609D2E8137D50CA48E18B88B445B626AD, 0x110C35E84669A1A45128E992B28B18B5, N'MANAGER',    N'D200', N'ito@example.co.jp',       N'0009', N'045', N'1', N'3000005', N'ｲﾄｳ ﾌﾞﾁｮｳ'),
 (6, N'kobayashi', N'小林 花子',   0x972F33C632784CF9A912F83D57522AA92EB8DDF52931FE7B0EBAB11011EDFED5, 0x89DA07FCBB2B40B2B7872F81D9FF0261, N'EMPLOYEE',   N'D300', N'kobayashi@example.co.jp', N'0005', N'123', N'1', N'4000006', N'ｺﾊﾞﾔｼ ﾊﾅｺ'),
 (7, N'keiri',     N'経理 三郎',   0xC05357F1D3555D0FC0057A7D56CE9E4150B4B77EE71E6EEBCB79C7E962A99A81, 0x862900C40D55AC349713231F09A412C4, N'ACCOUNTING', N'D800', N'keiri@example.co.jp',     N'0001', N'001', N'1', N'5000007', N'ｹｲﾘ ｻﾌﾞﾛｳ'),
 (8, N'kbucho',    N'加藤 経理部長', 0x3512BFDB32BD4E9F7B962F415F3DF77C6D73B97CFA174A63097E1E469F280F76, 0x77FA9B9478F7CDFEDA44BE4C5BDEFE96, N'MANAGER',    N'D800', N'kato@example.co.jp',      N'0001', N'001', N'1', N'5000008', N'ｶﾄｳ ｹｲﾘﾌﾞﾁｮｳ'),
 (9, N'yakuin',    N'役員 四郎',   0x3DDC3551D4E3EE5E042F3430799BB6E20F9779730B842757A3D47EB80832BA67, 0xB55848DA5439F22822D584AFD9991CFE, N'EXECUTIVE',  N'D900', N'yakuin@example.co.jp',    N'0001', N'001', N'1', N'6000009', N'ﾔｸｲﾝ ｼﾛｳ');

SET IDENTITY_INSERT dbo.m_user OFF;
GO

/* 部門長の割当 */
UPDATE dbo.m_department SET ManagerUserId = 3 WHERE DeptCode = N'D100';  -- 営業部長 鈴木
UPDATE dbo.m_department SET ManagerUserId = 5 WHERE DeptCode = N'D200';  -- 工事部長 伊藤
UPDATE dbo.m_department SET ManagerUserId = 5 WHERE DeptCode = N'D300';  -- 技術部は工事部長が兼務
UPDATE dbo.m_department SET ManagerUserId = 8 WHERE DeptCode = N'D800';  -- 経理部長 加藤
UPDATE dbo.m_department SET ManagerUserId = 9 WHERE DeptCode IN (N'D900', N'D000');
GO

/*====================================================================
 * 4. 勘定科目
 *==================================================================*/
DELETE FROM dbo.m_account;

/*--- 資産 (AccountType=1 / 借方残) ---------------------------------*/
INSERT INTO dbo.m_account (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType, BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount) VALUES
 (N'1110', N'現金',               N'ｹﾞﾝｷﾝ',             1, N'D', N'BS', N'CA', NULL, 1010, 0, 0, 0),
 (N'1120', N'普通預金',           N'ﾌﾂｳﾖｷﾝ',            1, N'D', N'BS', N'CA', NULL, 1020, 0, 0, 0),
 (N'1130', N'当座預金',           N'ﾄｳｻﾞﾖｷﾝ',           1, N'D', N'BS', N'CA', NULL, 1030, 0, 0, 0),
 (N'1140', N'売掛金',             N'ｳﾘｶｹｷﾝ',            1, N'D', N'BS', N'CA', NULL, 1040, 0, 1, 0),
 (N'1150', N'完成工事未収入金',   N'ｶﾝｾｲｺｳｼﾞﾐｼｭｳﾆｭｳｷﾝ', 1, N'D', N'BS', N'CA', NULL, 1050, 0, 1, 0),
 (N'1160', N'仮払金',             N'ｶﾘﾊﾞﾗｲｷﾝ',          1, N'D', N'BS', N'CA', NULL, 1060, 1, 0, 0),
 (N'1170', N'立替金',             N'ﾀﾃｶｴｷﾝ',            1, N'D', N'BS', N'CA', NULL, 1070, 0, 0, 0),
 (N'1180', N'未収入金',           N'ﾐｼｭｳﾆｭｳｷﾝ',         1, N'D', N'BS', N'CA', NULL, 1080, 0, 0, 0),
 (N'1190', N'前払費用',           N'ﾏｴﾊﾞﾗｲﾋﾖｳ',         1, N'D', N'BS', N'CA', NULL, 1090, 0, 0, 0),
 (N'1310', N'未成工事支出金',     N'ﾐｾｲｺｳｼﾞｼｼｭﾂｷﾝ',    1, N'D', N'BS', N'CA', NULL, 1310, 1, 0, 0),
 (N'1320', N'材料',               N'ｻﾞｲﾘｮｳ',            1, N'D', N'BS', N'CA', NULL, 1320, 0, 0, 0),
 (N'1330', N'仕掛品',             N'ｼｶｶﾘﾋﾝ',            1, N'D', N'BS', N'CA', NULL, 1330, 1, 0, 0),
 (N'1340', N'半製品',             N'ﾊﾝｾｲﾋﾝ',            1, N'D', N'BS', N'CA', NULL, 1340, 0, 0, 0),
 (N'1350', N'製品',               N'ｾｲﾋﾝ',              1, N'D', N'BS', N'CA', NULL, 1350, 0, 0, 0),
 (N'1210', N'仮払消費税等',       N'ｶﾘﾊﾞﾗｲｼｮｳﾋｾﾞｲﾄｳ',   1, N'D', N'BS', N'CA', NULL, 1100, 0, 0, 1),
 (N'1510', N'建物',               N'ﾀﾃﾓﾉ',              1, N'D', N'BS', N'FA', NULL, 1510, 0, 0, 0),
 (N'1520', N'工具器具備品',       N'ｺｳｸﾞｷｸﾞﾋﾞﾋﾝ',       1, N'D', N'BS', N'FA', NULL, 1520, 0, 0, 0),
 (N'1530', N'車両運搬具',         N'ｼｬﾘｮｳｳﾝﾊﾟﾝｸﾞ',      1, N'D', N'BS', N'FA', NULL, 1530, 0, 0, 0),
 (N'1590', N'減価償却累計額',     N'ｹﾞﾝｶｼｮｳｷｬｸﾙｲｹｲｶﾞｸ', 1, N'C', N'BS', N'FA', NULL, 1590, 0, 0, 0),
 (N'1610', N'敷金',               N'ｼｷｷﾝ',              1, N'D', N'BS', N'FA', NULL, 1610, 0, 0, 0),
 (N'1620', N'ソフトウェア',       N'ｿﾌﾄｳｪｱ',            1, N'D', N'BS', N'FA', NULL, 1620, 0, 0, 0);

/*--- 負債 (2 / 貸方残) ---------------------------------------------*/
INSERT INTO dbo.m_account (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType, BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount) VALUES
 (N'2110', N'買掛金',             N'ｶｲｶｹｷﾝ',            2, N'C', N'BS', N'CL', NULL, 2010, 0, 1, 0),
 (N'2120', N'未払金',             N'ﾐﾊﾞﾗｲｷﾝ',           2, N'C', N'BS', N'CL', NULL, 2020, 0, 0, 0),
 (N'2130', N'未払費用',           N'ﾐﾊﾞﾗｲﾋﾖｳ',          2, N'C', N'BS', N'CL', NULL, 2030, 0, 0, 0),
 (N'2140', N'預り金',             N'ｱｽﾞｶﾘｷﾝ',           2, N'C', N'BS', N'CL', NULL, 2040, 0, 0, 0),
 (N'2150', N'仮受金',             N'ｶﾘｳｹｷﾝ',            2, N'C', N'BS', N'CL', NULL, 2050, 0, 0, 0),
 (N'2210', N'仮受消費税等',       N'ｶﾘｳｹｼｮｳﾋｾﾞｲﾄｳ',     2, N'C', N'BS', N'CL', NULL, 2060, 0, 0, 1),
 (N'2220', N'未払消費税等',       N'ﾐﾊﾞﾗｲｼｮｳﾋｾﾞｲﾄｳ',    2, N'C', N'BS', N'CL', NULL, 2070, 0, 0, 0),
 (N'2230', N'未払法人税等',       N'ﾐﾊﾞﾗｲﾎｳｼﾞﾝｾﾞｲﾄｳ',   2, N'C', N'BS', N'CL', NULL, 2080, 0, 0, 0),
 (N'2160', N'未成工事受入金',     N'ﾐｾｲｺｳｼﾞｳｹｲﾚｷﾝ',    2, N'C', N'BS', N'CL', NULL, 2055, 1, 0, 0),
 (N'2310', N'短期借入金',         N'ﾀﾝｷｶﾘｲﾚｷﾝ',         2, N'C', N'BS', N'CL', NULL, 2090, 0, 0, 0),
 (N'2510', N'長期借入金',         N'ﾁｮｳｷｶﾘｲﾚｷﾝ',        2, N'C', N'BS', N'FL', NULL, 2510, 0, 0, 0);

/*--- 純資産 (3 / 貸方残) -------------------------------------------*/
INSERT INTO dbo.m_account (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType, BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount) VALUES
 (N'3110', N'資本金',             N'ｼﾎﾝｷﾝ',             3, N'C', N'BS', N'NA', NULL, 3010, 0, 0, 0),
 (N'3210', N'利益準備金',         N'ﾘｴｷｼﾞｭﾝﾋﾞｷﾝ',       3, N'C', N'BS', N'NA', NULL, 3020, 0, 0, 0),
 (N'3310', N'繰越利益剰余金',     N'ｸﾘｺｼﾘｴｷｼﾞｮｳﾖｷﾝ',    3, N'C', N'BS', N'NA', NULL, 3030, 0, 0, 0);

/*--- 収益 (4 / 貸方残) ---------------------------------------------*/
INSERT INTO dbo.m_account (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType, BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount) VALUES
 (N'4110', N'完成工事高',         N'ｶﾝｾｲｺｳｼﾞﾀﾞｶ',       4, N'C', N'PL', NULL, N'SALES', 4010, 1, 0, 0),
 (N'4120', N'売上高',             N'ｳﾘｱｹﾞﾀﾞｶ',          4, N'C', N'PL', NULL, N'SALES', 4020, 1, 0, 0),
 (N'4810', N'受取利息',           N'ｳｹﾄﾘﾘｿｸ',           4, N'C', N'PL', NULL, N'NOI',   4810, 0, 0, 0),
 (N'4820', N'雑収入',             N'ｻﾞﾂｼｭｳﾆｭｳ',         4, N'C', N'PL', NULL, N'NOI',   4820, 0, 0, 0),
 (N'4910', N'固定資産売却益',     N'ｺﾃｲｼｻﾝﾊﾞｲｷｬｸｴｷ',    4, N'C', N'PL', NULL, N'EXI',   4910, 0, 0, 0);

/*--- 費用 (5 / 借方残) : 売上原価 -----------------------------------*/
INSERT INTO dbo.m_account (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType, BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount) VALUES
 (N'5110', N'完成工事原価',       N'ｶﾝｾｲｺｳｼﾞｹﾞﾝｶ',      5, N'D', N'PL', NULL, N'COGS',  5010, 1, 0, 0),
 (N'5120', N'売上原価',           N'ｳﾘｱｹﾞｹﾞﾝｶ',         5, N'D', N'PL', NULL, N'COGS',  5020, 1, 0, 0);

/*--- 費用 : 販売費及び一般管理費 ------------------------------------*/
INSERT INTO dbo.m_account (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType, BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount) VALUES
 (N'6110', N'役員報酬',           N'ﾔｸｲﾝﾎｳｼｭｳ',         5, N'D', N'PL', NULL, N'SGA', 6110, 1, 0, 0),
 (N'6120', N'給料手当',           N'ｷｭｳﾘｮｳﾃｱﾃ',         5, N'D', N'PL', NULL, N'SGA', 6120, 1, 0, 0),
 (N'6130', N'法定福利費',         N'ﾎｳﾃｲﾌｸﾘﾋ',          5, N'D', N'PL', NULL, N'SGA', 6130, 1, 0, 0),
 (N'6140', N'福利厚生費',         N'ﾌｸﾘｺｳｾｲﾋ',          5, N'D', N'PL', NULL, N'SGA', 6140, 1, 0, 0),
 (N'6210', N'旅費交通費',         N'ﾘｮﾋｺｳﾂｳﾋ',          5, N'D', N'PL', NULL, N'SGA', 6210, 1, 0, 0),
 (N'6220', N'通信費',             N'ﾂｳｼﾝﾋ',             5, N'D', N'PL', NULL, N'SGA', 6220, 1, 0, 0),
 (N'6230', N'交際費',             N'ｺｳｻｲﾋ',             5, N'D', N'PL', NULL, N'SGA', 6230, 1, 0, 0),
 (N'6240', N'会議費',             N'ｶｲｷﾞﾋ',             5, N'D', N'PL', NULL, N'SGA', 6240, 1, 0, 0),
 (N'6250', N'消耗品費',           N'ｼｮｳﾓｳﾋﾝﾋ',          5, N'D', N'PL', NULL, N'SGA', 6250, 1, 0, 0),
 (N'6260', N'事務用品費',         N'ｼﾞﾑﾖｳﾋﾝﾋ',          5, N'D', N'PL', NULL, N'SGA', 6260, 1, 0, 0),
 (N'6270', N'水道光熱費',         N'ｽｲﾄﾞｳｺｳﾈﾂﾋ',        5, N'D', N'PL', NULL, N'SGA', 6270, 1, 0, 0),
 (N'6280', N'新聞図書費',         N'ｼﾝﾌﾞﾝﾄｼｮﾋ',         5, N'D', N'PL', NULL, N'SGA', 6280, 1, 0, 0),
 (N'6290', N'支払手数料',         N'ｼﾊﾗｲﾃｽｳﾘｮｳ',        5, N'D', N'PL', NULL, N'SGA', 6290, 1, 0, 0),
 (N'6310', N'地代家賃',           N'ﾁﾀﾞｲﾔﾁﾝ',           5, N'D', N'PL', NULL, N'SGA', 6310, 1, 0, 0),
 (N'6320', N'修繕費',             N'ｼｭｳｾﾞﾝﾋ',           5, N'D', N'PL', NULL, N'SGA', 6320, 1, 0, 0),
 (N'6330', N'保険料',             N'ﾎｹﾝﾘｮｳ',            5, N'D', N'PL', NULL, N'SGA', 6330, 1, 0, 0),
 (N'6340', N'租税公課',           N'ｿｾﾞｲｺｳｶ',           5, N'D', N'PL', NULL, N'SGA', 6340, 1, 0, 0),
 (N'6350', N'減価償却費',         N'ｹﾞﾝｶｼｮｳｷｬｸﾋ',       5, N'D', N'PL', NULL, N'SGA', 6350, 1, 0, 0),
 (N'6360', N'車両費',             N'ｼｬﾘｮｳﾋ',            5, N'D', N'PL', NULL, N'SGA', 6360, 1, 0, 0),
 (N'6370', N'研修教育費',         N'ｹﾝｼｭｳｷｮｳｲｸﾋ',       5, N'D', N'PL', NULL, N'SGA', 6370, 1, 0, 0),
 (N'6380', N'広告宣伝費',         N'ｺｳｺｸｾﾝﾃﾞﾝﾋ',        5, N'D', N'PL', NULL, N'SGA', 6380, 1, 0, 0),
 (N'6390', N'諸会費',             N'ｼｮｶｲﾋ',             5, N'D', N'PL', NULL, N'SGA', 6390, 1, 0, 0),
 (N'6400', N'雑費',               N'ｻﾞｯﾋﾟ',             5, N'D', N'PL', NULL, N'SGA', 6400, 1, 0, 0);

/*--- 費用 : 営業外・特別・法人税等 ----------------------------------*/
INSERT INTO dbo.m_account (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType, BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount) VALUES
 (N'7110', N'支払利息',           N'ｼﾊﾗｲﾘｿｸ',           5, N'D', N'PL', NULL, N'NOE', 7110, 0, 0, 0),
 (N'7190', N'雑損失',             N'ｻﾞﾂｿﾝｼﾂ',           5, N'D', N'PL', NULL, N'NOE', 7190, 0, 0, 0),
 (N'7810', N'固定資産除却損',     N'ｺﾃｲｼｻﾝｼﾞｮｷｬｸｿﾝ',    5, N'D', N'PL', NULL, N'EXE', 7810, 0, 0, 0),
 (N'7910', N'法人税、住民税及び事業税', N'ﾎｳｼﾞﾝｾﾞｲﾄｳ',   5, N'D', N'PL', NULL, N'TAX', 7910, 0, 0, 0);

/*--- 決算振替用の集計勘定 -------------------------------------------*/
INSERT INTO dbo.m_account (AccountCode, AccountName, AccountKana, AccountType, NormalBalance, StatementType, BsCategory, PlCategory, DisplayOrder, RequiresDept, RequiresPartner, IsTaxAccount) VALUES
 (N'9990', N'損益',               N'ｿﾝｴｷ',              3, N'C', N'PL', NULL, N'SUMM', 9990, 0, 0, 0);
GO

/*--- 工事・製造の原価を集める科目に印を付ける ----------------------*/
UPDATE dbo.m_account SET IsProjectCost = 1
WHERE AccountCode IN (N'1310', N'1330', N'1340', N'5110');
GO

/*====================================================================
 * 5. 税区分
 *==================================================================*/
DELETE FROM dbo.m_tax_class;
INSERT INTO dbo.m_tax_class (TaxCode, TaxName, TaxType, TaxRate, NationalRate, IsIncluded, IsDeductible, DisplayOrder) VALUES
 (N'T00',  N'対象外',              0, 0.000, 0.0000, 1, 0, 10),
 (N'T10',  N'課税仕入10%',         1, 0.100, 0.0780, 1, 1, 20),
 (N'T08',  N'課税仕入8%(軽減)',    1, 0.080, 0.0624, 1, 1, 30),
 (N'TFR',  N'非課税仕入',          3, 0.000, 0.0000, 1, 0, 40),
 (N'T10S', N'課税売上10%',         2, 0.100, 0.0780, 1, 0, 50),
 (N'T08S', N'課税売上8%(軽減)',    2, 0.080, 0.0624, 1, 0, 60),
 (N'TFRS', N'非課税売上',          3, 0.000, 0.0000, 1, 0, 70),
 (N'TEXP', N'輸出免税売上',        4, 0.000, 0.0000, 1, 0, 80);
GO

/*====================================================================
 * 6. インボイス経過措置 (適格請求書発行事業者以外からの課税仕入れ)
 *   令和5年10月1日〜令和8年9月30日   : 仕入税額相当額の80%控除
 *   令和8年10月1日〜令和11年9月30日  : 仕入税額相当額の50%控除
 *   令和11年10月1日〜                : 控除不可
 *==================================================================*/
DELETE FROM dbo.m_invoice_transition;
INSERT INTO dbo.m_invoice_transition (StartDate, EndDate, DeductionRate, Description) VALUES
 ('2023-10-01', '2026-09-30', 0.800, N'経過措置 80%控除'),
 ('2026-10-01', '2029-09-30', 0.500, N'経過措置 50%控除'),
 ('2029-10-01', '2999-12-31', 0.000, N'控除不可');
GO

/*====================================================================
 * 7. 経費費目
 *==================================================================*/
DELETE FROM dbo.m_expense_category;
INSERT INTO dbo.m_expense_category
 (CategoryCode, CategoryName, AccountCode, DefaultTaxCode, LimitPerLine, ReceiptRequiredOver, RequiresPartner, RequiresAttendees, Description, DisplayOrder) VALUES
 (N'E010', N'電車・バス代',       N'6210', N'T10',  NULL,      30000, 0, 0, N'公共交通機関特例により3万円未満は領収書不要', 10),
 (N'E020', N'タクシー代',         N'6210', N'T10',  30000,         0, 0, 0, N'領収書必須。深夜・緊急時等の理由を摘要に記載', 20),
 (N'E030', N'宿泊費',             N'6210', N'T10',  15000,         0, 0, 0, N'1泊あたり15,000円まで', 30),
 (N'E040', N'出張日当',           N'6210', N'T10',  5000, 999999999, 0, 0, N'旅費規程に基づく日当。領収書不要', 40),
 (N'E050', N'航空券・新幹線',     N'6210', N'T10',  NULL,          0, 0, 0, N'原則エコノミー・普通車。領収書必須', 50),
 (N'E110', N'接待飲食費',         N'6230', N'T10',  50000,         0, 1, 1, N'参加者氏名・人数・会社名の記載必須', 110),
 (N'E120', N'手土産・贈答品',     N'6230', N'T10',  30000,         0, 1, 1, N'贈答先の記載必須', 120),
 (N'E130', N'社内会議費',         N'6240', N'T10',   5000,         0, 0, 1, N'1人あたり5,000円以下。参加者記載必須', 130),
 (N'E210', N'事務用品',           N'6260', N'T10',  NULL,          0, 0, 0, NULL, 210),
 (N'E220', N'消耗品',             N'6250', N'T10',  NULL,          0, 0, 0, N'10万円未満のもの', 220),
 (N'E230', N'書籍・新聞',         N'6280', N'T10',  NULL,          0, 0, 0, N'業務関連図書のみ', 230),
 (N'E310', N'通信費',             N'6220', N'T10',  NULL,          0, 0, 0, NULL, 310),
 (N'E320', N'郵送・宅配',         N'6220', N'T10',  NULL,          0, 0, 0, NULL, 320),
 (N'E410', N'研修受講料',         N'6370', N'T10',  NULL,          0, 1, 0, NULL, 410),
 (N'E420', N'資格試験受験料',     N'6370', N'TFR',  NULL,          0, 0, 0, N'受験料は非課税', 420),
 (N'E510', N'諸会費',             N'6390', N'T00',  NULL,          0, 1, 0, N'同業者団体の通常会費は不課税', 510),
 (N'E520', N'支払手数料',         N'6290', N'T10',  NULL,          0, 0, 0, NULL, 520),
 (N'E610', N'駐車場代',           N'6360', N'T10',  NULL,          0, 0, 0, NULL, 610),
 (N'E620', N'ガソリン代',         N'6360', N'T10',  NULL,          0, 0, 0, NULL, 620),
 (N'E900', N'その他経費',         N'6400', N'T10',  NULL,          0, 0, 0, N'該当費目がない場合。摘要に内容を必ず記載', 900);
GO

/*====================================================================
 * 8. 取引先
 *==================================================================*/
DELETE FROM dbo.m_partner;
INSERT INTO dbo.m_partner
 (PartnerCode, PartnerName, PartnerKana, InvoiceRegNo, BankCode, BranchCode, BankAccountType, BankAccountNo, BankAccountKana, ClosingDay, PaymentMonthOffset, PaymentDay) VALUES
 (N'P0010', N'株式会社ミライ商事',       N'ﾐﾗｲｼｮｳｼﾞ',       N'T1010001000001', N'0001', N'001', N'1', N'1111111', N'ｶ)ﾐﾗｲｼｮｳｼﾞ',      31, 1, 31),
 (N'P0020', N'東西電機株式会社',         N'ﾄｳｻﾞｲﾃﾞﾝｷ',      N'T2020002000002', N'0005', N'210', N'1', N'2222222', N'ｶ)ﾄｳｻﾞｲﾃﾞﾝｷ',     31, 2, 25),
 (N'P0030', N'南北空調サービス株式会社', N'ﾅﾝﾎﾞｸｸｳﾁｮｳ',     N'T3030003000003', N'0009', N'333', N'1', N'3333333', N'ｶ)ﾅﾝﾎﾞｸｸｳﾁｮｳ',    20, 1, 20),
 (N'P0040', N'グランドホテル東京',       N'ｸﾞﾗﾝﾄﾞﾎﾃﾙﾄｳｷｮｳ', N'T4040004000004', NULL,   NULL,  NULL,  NULL,      NULL,               NULL, NULL, NULL),
 (N'P0050', N'割烹 さくら',              N'ｶｯﾎﾟｳｻｸﾗ',       NULL,              NULL,   NULL,  NULL,  NULL,      NULL,               NULL, NULL, NULL),
 (N'P0060', N'日本ビジネス協会',         N'ﾆﾎﾝﾋﾞｼﾞﾈｽｷｮｳｶｲ', NULL,              N'0001', N'005', N'1', N'4444444', N'ﾆﾎﾝﾋﾞｼﾞﾈｽｷｮｳｶｲ',  NULL, NULL, NULL),
 (N'P0070', N'カードサービス株式会社',   N'ｶｰﾄﾞｻｰﾋﾞｽ',      N'T5050005000005', N'0001', N'009', N'1', N'5555555', N'ｶ)ｶｰﾄﾞｻｰﾋﾞｽ',     15, 1, 10),
 (N'P0080', N'テック研修センター',       N'ﾃｯｸｹﾝｼｭｳｾﾝﾀｰ',   N'T6060006000006', N'0005', N'112', N'1', N'6666666', N'ﾃｯｸｹﾝｼｭｳｾﾝﾀｰ',    31, 1, 31);
GO

/*====================================================================
 * 9. 会計年度・会計期間 (2025年度=決算済 / 2026年度=進行中)
 *   期首 4月 / 期末 3月
 *==================================================================*/
DELETE FROM dbo.m_fiscal_period;
DELETE FROM dbo.m_fiscal_year;

INSERT INTO dbo.m_fiscal_year (FiscalYear, StartDate, EndDate, Status) VALUES
 (2025, '2025-04-01', '2026-03-31', N'CLOSED'),
 (2026, '2026-04-01', '2027-03-31', N'OPEN');

DECLARE @fy INT, @p INT, @base DATE;
DECLARE fy_cur CURSOR LOCAL FAST_FORWARD FOR SELECT FiscalYear, StartDate FROM dbo.m_fiscal_year;
OPEN fy_cur;
FETCH NEXT FROM fy_cur INTO @fy, @base;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @p = 1;
    WHILE @p <= 12
    BEGIN
        INSERT INTO dbo.m_fiscal_period (FiscalYear, PeriodNo, StartDate, EndDate, Status)
        VALUES (@fy, @p,
                DATEADD(MONTH, @p - 1, @base),
                EOMONTH(DATEADD(MONTH, @p - 1, @base)),
                CASE WHEN @fy = 2025 THEN N'CLOSED' ELSE N'OPEN' END);
        SET @p = @p + 1;
    END
    /* 第13期間 = 決算整理期間 (期末日と同日) */
    INSERT INTO dbo.m_fiscal_period (FiscalYear, PeriodNo, StartDate, EndDate, Status)
    VALUES (@fy, 13,
            EOMONTH(DATEADD(MONTH, 11, @base)),
            EOMONTH(DATEADD(MONTH, 11, @base)),
            CASE WHEN @fy = 2025 THEN N'CLOSED' ELSE N'OPEN' END);
    FETCH NEXT FROM fy_cur INTO @fy, @base;
END
CLOSE fy_cur;
DEALLOCATE fy_cur;
GO

/*====================================================================
 * 10. 承認ルート定義
 *   〜  49,999 : 部門長 → 経理
 *   〜 299,999 : 部門長 → 経理 → 役員
 *   300,000〜  : 部門長 → 経理 → 経理部長 → 役員
 *==================================================================*/
DELETE FROM dbo.m_approval_rule;

/*--- 経費精算 (RuleGroup = EXPENSE) ---*/
INSERT INTO dbo.m_approval_rule (RuleGroup, RuleName, MinAmount, MaxAmount, StepNo, StepName, ApproverType, ApproverRole, ApproverUserId) VALUES
 (N'EXPENSE', N'少額 (5万円未満)',      0,      49999.99, 1, N'部門長承認',   N'DEPT_MANAGER', NULL,          NULL),
 (N'EXPENSE', N'少額 (5万円未満)',      0,      49999.99, 2, N'経理確認',     N'ROLE',         N'ACCOUNTING', NULL),

 (N'EXPENSE', N'中額 (5万〜30万円未満)', 50000, 299999.99, 1, N'部門長承認',   N'DEPT_MANAGER', NULL,          NULL),
 (N'EXPENSE', N'中額 (5万〜30万円未満)', 50000, 299999.99, 2, N'経理確認',     N'ROLE',         N'ACCOUNTING', NULL),
 (N'EXPENSE', N'中額 (5万〜30万円未満)', 50000, 299999.99, 3, N'役員承認',     N'ROLE',         N'EXECUTIVE',  NULL),

 (N'EXPENSE', N'高額 (30万円以上)', 300000, 999999999.99, 1, N'部門長承認',   N'DEPT_MANAGER', NULL,          NULL),
 (N'EXPENSE', N'高額 (30万円以上)', 300000, 999999999.99, 2, N'経理確認',     N'ROLE',         N'ACCOUNTING', NULL),
 (N'EXPENSE', N'高額 (30万円以上)', 300000, 999999999.99, 3, N'経理部長承認', N'USER',         NULL,          8),
 (N'EXPENSE', N'高額 (30万円以上)', 300000, 999999999.99, 4, N'役員承認',     N'ROLE',         N'EXECUTIVE',  NULL);

/*--- 稟議 (RuleGroup = RINGI) ---*/
INSERT INTO dbo.m_approval_rule (RuleGroup, RuleName, MinAmount, MaxAmount, StepNo, StepName, ApproverType, ApproverRole, ApproverUserId) VALUES
 (N'RINGI', N'稟議 (50万円未満)',      0,     499999.99, 1, N'部門長承認',   N'DEPT_MANAGER', NULL,          NULL),
 (N'RINGI', N'稟議 (50万円未満)',      0,     499999.99, 2, N'役員承認',     N'ROLE',         N'EXECUTIVE',  NULL),

 (N'RINGI', N'稟議 (50万円以上)', 500000, 999999999.99, 1, N'部門長承認',   N'DEPT_MANAGER', NULL,          NULL),
 (N'RINGI', N'稟議 (50万円以上)', 500000, 999999999.99, 2, N'経理確認',     N'ROLE',         N'ACCOUNTING', NULL),
 (N'RINGI', N'稟議 (50万円以上)', 500000, 999999999.99, 3, N'経理部長承認', N'USER',         NULL,          8),
 (N'RINGI', N'稟議 (50万円以上)', 500000, 999999999.99, 4, N'役員承認',     N'ROLE',         N'EXECUTIVE',  NULL);

/*--- 購買 (RuleGroup = PURCHASE) ---*/
INSERT INTO dbo.m_approval_rule (RuleGroup, RuleName, MinAmount, MaxAmount, StepNo, StepName, ApproverType, ApproverRole, ApproverUserId) VALUES
 (N'PURCHASE', N'購買 (10万円未満)',      0,      99999.99, 1, N'部門長承認', N'DEPT_MANAGER', NULL,          NULL),

 (N'PURCHASE', N'購買 (10万円以上)', 100000, 999999999.99, 1, N'部門長承認', N'DEPT_MANAGER', NULL,          NULL),
 (N'PURCHASE', N'購買 (10万円以上)', 100000, 999999999.99, 2, N'経理確認',   N'ROLE',         N'ACCOUNTING', NULL),
 (N'PURCHASE', N'購買 (10万円以上)', 100000, 999999999.99, 3, N'役員承認',   N'ROLE',         N'EXECUTIVE',  NULL);

/*--- 出張 (RuleGroup = TRIP) ---*/
INSERT INTO dbo.m_approval_rule (RuleGroup, RuleName, MinAmount, MaxAmount, StepNo, StepName, ApproverType, ApproverRole, ApproverUserId) VALUES
 (N'TRIP', N'出張 (10万円未満)',      0,      99999.99, 1, N'部門長承認', N'DEPT_MANAGER', NULL,         NULL),

 (N'TRIP', N'出張 (10万円以上)', 100000, 999999999.99, 1, N'部門長承認', N'DEPT_MANAGER', NULL,         NULL),
 (N'TRIP', N'出張 (10万円以上)', 100000, 999999999.99, 2, N'役員承認',   N'ROLE',         N'EXECUTIVE', NULL);

/*--- 契約書押印 (RuleGroup = CONTRACT) ---*/
INSERT INTO dbo.m_approval_rule (RuleGroup, RuleName, MinAmount, MaxAmount, StepNo, StepName, ApproverType, ApproverRole, ApproverUserId) VALUES
 (N'CONTRACT', N'押印申請', 0, 999999999.99, 1, N'部門長承認', N'DEPT_MANAGER', NULL,          NULL),
 (N'CONTRACT', N'押印申請', 0, 999999999.99, 2, N'経理確認',   N'ROLE',         N'ACCOUNTING', NULL),
 (N'CONTRACT', N'押印申請', 0, 999999999.99, 3, N'役員承認',   N'ROLE',         N'EXECUTIVE',  NULL);

/*--- 単純承認 (RuleGroup = SIMPLE / 部門長のみ) ---*/
INSERT INTO dbo.m_approval_rule (RuleGroup, RuleName, MinAmount, MaxAmount, StepNo, StepName, ApproverType, ApproverRole, ApproverUserId) VALUES
 (N'SIMPLE', N'部門長承認のみ', 0, 999999999.99, 1, N'部門長承認', N'DEPT_MANAGER', NULL, NULL);
GO

/*====================================================================
 * 11. 機能 (メニュー) と既定の表示ロール
 *==================================================================*/
DELETE FROM dbo.m_user_feature;
DELETE FROM dbo.m_feature;

INSERT INTO dbo.m_feature (FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType, DisplayOrder) VALUES
 (N'dashboard',      N'ダッシュボード',         N'ホーム',   N'承認待ち・申請状況の集約表示',           N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 10),

 (N'expense.list',   N'経費申請一覧',           N'経費精算', N'自分および部門の経費申請の確認・編集',   N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 20),
 (N'expense.new',    N'経費の新規申請',         N'経費精算', N'経費申請の新規作成',                     N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 21),

 (N'general.list',   N'申請一覧 (稟議など)',    N'申請',     N'稟議・購買・休暇などの汎用申請の一覧',   N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 30),
 (N'general.new',    N'新規申請 (稟議など)',    N'申請',     N'汎用申請の新規作成',                     N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 31),

 (N'approval',       N'承認待ち',               N'承認',     N'自分が承認すべき申請の一覧',             N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 40),

 (N'proc.quotation', N'見積管理',               N'購買',     N'申請に紐づく相見積の登録・比較・採用',   N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 45),
 (N'proc.order',     N'発注管理',               N'購買',     N'発注の作成・確定・検収 (検収で費用計上)', N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 46),

 (N'proc.edi',       N'EDI連携',                N'購買',     N'ファイル連携の設定・スケジュール実行・実行ログ', N'ACCOUNTING,ADMIN', NULL, 47),

 (N'sales.product',  N'商品マスタ',             N'販売',     N'商品・仕入先 (複数)・セット品/加工品の構成の登録', N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', N'RETAIL', 50),
 (N'sales.quotation', N'販売見積',              N'販売',     N'得意先向け見積の作成と粗利の確認・発注/請求への展開', N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', N'RETAIL', 51),
 (N'ar.invoice',     N'請求業務',               N'販売',     N'請求書の作成・発行 (発行で売上と売掛金を計上)', N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 52),
 (N'ar.receipt',     N'入金業務',               N'販売',     N'入金の登録と売掛金の消込',               N'ACCOUNTING,EXECUTIVE,ADMIN', NULL, 53),
 (N'sales.profit',   N'粗利管理',               N'販売',     N'販売見積の予定粗利と、請求・発注からの実績粗利の対比', N'MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', N'RETAIL', 54),

 (N'acc.journalize', N'経費の仕訳起票',         N'会計',     N'承認済み経費からの仕訳作成',             N'ACCOUNTING,ADMIN', NULL, 60),
 (N'acc.voucher',    N'振替伝票入力',           N'会計',     N'紙の振替伝票と同じ形式での複合仕訳入力', N'ACCOUNTING,ADMIN', NULL, 61),
 (N'acc.journal',    N'仕訳一覧・入力',         N'会計',     N'仕訳の検索・修正・転記・取消',           N'ACCOUNTING,ADMIN', NULL, 62),
 (N'acc.payable',    N'債務・支払管理',         N'会計',     N'未払金の管理と支払データ作成',           N'ACCOUNTING,ADMIN', NULL, 63),

 (N'rep.trial',      N'合計残高試算表',         N'帳票',     NULL, N'ACCOUNTING,ADMIN', NULL, 70),
 (N'rep.ledger',     N'総勘定元帳',             N'帳票',     NULL, N'ACCOUNTING,ADMIN', NULL, 71),
 (N'rep.statement',  N'損益計算書・貸借対照表', N'帳票',     NULL, N'ACCOUNTING,ADMIN', NULL, 72),
 (N'rep.expense',    N'経費集計',               N'帳票',     N'費目別・部門別の経費集計',               N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 73),

 (N'closing',        N'月次締め・決算',         N'決算',     N'月次締め・決算確定・期首残高',           N'ACCOUNTING,ADMIN', NULL, 80),
 (N'tax.return',     N'税務申告',               N'決算',     N'消費税額試算表・消費税申告書・法人税申告書', N'ACCOUNTING,ADMIN', NULL, 81),

 (N'const.project',  N'工事マスタ',             N'工事',     N'工事の登録・実行予算・JV・完成工事振替', N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', N'CONSTRUCTION', 55),
 (N'const.labor',    N'工数入力',               N'工事',     N'工事ごとの作業時間の登録と労務費の振替',   N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', N'CONSTRUCTION', 56),
 (N'const.progress', N'出来高査定',             N'工事',     N'月次の出来高査定と工事進行基準の収益計上', N'MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', N'CONSTRUCTION', 57),
 (N'const.cost',     N'工事原価管理',           N'工事',     N'予算と実績の対比・配賦の実行',             N'MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', N'CONSTRUCTION', 58),

 (N'mfg.lot',        N'製造ロット',             N'製造',     N'ロットの発行・工程の進行・完成入庫',       N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', N'MANUFACTURING', 65),
 (N'mfg.inventory',  N'在庫管理',               N'製造',     N'材料・仕掛品・半製品・製品の在庫と入出庫', N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', N'MANUFACTURING', 66),
 (N'mfg.process',    N'工程マスタ',             N'製造',     N'工程と賃率・製品ごとの標準工順',           N'MANAGER,ACCOUNTING,ADMIN', N'MANUFACTURING', 67),

 (N'board',          N'掲示板',                 N'ホーム',   N'全社・部門・ロール別のお知らせ',           N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 11),
 (N'task',           N'作業依頼',               N'申請',     N'作業の依頼・担当割当・進捗管理',           N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 32),

 (N'hr.employee',    N'社員マスタ',             N'人事',     N'社員の個人情報・所属・給与情報の登録と人事異動の履歴',   N'MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 70),
 (N'hr.payroll',     N'給与計算',               N'人事',     N'月次の給与計算・給与明細・給与仕訳の作成',               N'ACCOUNTING,EXECUTIVE,ADMIN', NULL, 71),
 (N'hr.withholding', N'源泉徴収票',             N'人事',     N'年間の給与を集計した源泉徴収票の作成',                   N'ACCOUNTING,EXECUTIVE,ADMIN', NULL, 72),
 (N'hr.assignment',  N'人員手配',               N'人事',     N'工事・製造ロットへの人員の割当と重複の確認',             N'EMPLOYEE,MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 73),

 (N'bi.budget',      N'予算入力',               N'BI',       N'年度・部門ごとの予算を勘定科目 × 月で入力する',           N'MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 80),
 (N'bi.variance',    N'予実対比',               N'BI',       N'予算と実績の差異を部門別・科目別・月別に見る',             N'MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 81),
 (N'bi.management',  N'管理会計',               N'BI',       N'限界利益・貢献利益・損益分岐点と部門別の採算',             N'MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 82),
 (N'bi.dashboard',   N'経営ダッシュボード',     N'BI',       N'売上・利益・予実・部門別採算をグラフで見る',               N'MANAGER,ACCOUNTING,EXECUTIVE,ADMIN', NULL, 83),
 (N'bi.export',      N'分析用データのコピー',   N'BI',       N'別インスタンスへのデータコピーと実行履歴',                 N'ACCOUNTING,ADMIN', NULL, 84),

 (N'master',         N'マスタ保守',             N'管理',     N'利用者・部門・勘定科目などの保守',       N'ADMIN', NULL, 90),
 (N'audit',          N'監査ログ',               N'管理',     N'操作履歴の検索',                         N'ADMIN', NULL, 91);
GO

/*====================================================================
 * 11-2. 法人税 別表四の加算・減算項目
 *
 * 「当期利益 → 所得金額」を導く過程の項目。会社ごとに増減できる。
 * 留保 (RESERVE) は別表五(一) に引き継ぐもの、社外流出 (OUTFLOW) は引き継がないもの。
 *==================================================================*/
DELETE FROM dbo.m_tax_adjust_item;

INSERT INTO dbo.m_tax_adjust_item
 (AdjustItemCode, ItemName, AdjustType, Disposition, Description, SourceAccount, IsBuiltIn, DisplayOrder) VALUES
 (N'ADD_TAX',     N'損金経理をした法人税及び地方法人税', N'ADD', N'RESERVE',
  N'当期に費用計上した法人税・地方法人税。所得計算では損金にならない。', N'7910', 1, 10),
 (N'ADD_RESIDENT',N'損金経理をした道府県民税及び市町村民税', N'ADD', N'RESERVE',
  N'当期に費用計上した住民税。所得計算では損金にならない。', NULL, 1, 20),
 (N'ADD_RESERVE', N'損金経理をした納税充当金',           N'ADD', N'RESERVE',
  N'未払法人税等として引き当てた額。', NULL, 1, 30),
 (N'ADD_PENALTY', N'損金経理をした附帯税・加算金・延滞金', N'ADD', N'OUTFLOW',
  N'延滞税・加算税など。社外流出。', NULL, 1, 40),
 (N'ADD_ENTERTAIN', N'交際費等の損金不算入額',           N'ADD', N'OUTFLOW',
  N'交際費のうち損金に算入できない部分。', N'6230', 1, 50),
 (N'ADD_DEPRE',   N'減価償却の償却超過額',               N'ADD', N'RESERVE',
  N'税法上の限度額を超えて計上した減価償却費。', N'6350', 1, 60),
 (N'ADD_OTHER',   N'その他の加算',                       N'ADD', N'RESERVE',
  N'上記以外の加算項目。', NULL, 0, 90),

 (N'SUB_TAX_PAID',N'納税充当金から支出した事業税等の金額', N'SUBTRACT', N'RESERVE',
  N'前期に引き当てた納税充当金から支払った事業税。', NULL, 1, 110),
 (N'SUB_DIVIDEND',N'受取配当等の益金不算入額',           N'SUBTRACT', N'OUTFLOW',
  N'受取配当のうち益金に算入しない部分。', NULL, 1, 120),
 (N'SUB_REFUND',  N'法人税等の還付金額',                 N'SUBTRACT', N'OUTFLOW',
  N'還付を受けた法人税等。益金にならない。', NULL, 1, 130),
 (N'SUB_DEPRE',   N'減価償却超過額の当期認容額',         N'SUBTRACT', N'RESERVE',
  N'前期以前の償却超過額のうち当期に認容される額。', NULL, 1, 140),
 (N'SUB_OTHER',   N'その他の減算',                       N'SUBTRACT', N'RESERVE',
  N'上記以外の減算項目。', NULL, 0, 190);
GO

/*====================================================================
 * 12. 申請種別 (汎用申請)
 *==================================================================*/
DELETE FROM dbo.m_request_field;
DELETE FROM dbo.m_request_type;

INSERT INTO dbo.m_request_type
 (RequestTypeCode, TypeName, Description, NumberPrefix, HasAmount, AmountLabel, RuleGroup, BodyLabel, DisplayOrder) VALUES
 (N'RINGI',    N'稟議申請',       N'一定金額以上の支出・契約・意思決定について、事前に承認を得るための申請です。', N'RNG', 1, N'稟議金額',     N'RINGI',    N'稟議事項', 10),
 (N'PURCHASE', N'購買申請',       N'物品・サービスの購入について事前承認を得るための申請です。',                   N'PUR', 1, N'購入予定金額', N'PURCHASE', N'購入理由', 20),
 (N'TRIP',     N'出張申請',       N'出張の実施について事前承認を得るための申請です。精算は経費申請で行います。',   N'TRP', 1, N'概算費用',     N'TRIP',     N'出張概要', 30),
 (N'CONTRACT', N'契約書押印申請', N'契約書・注文書などへの社印押印について承認を得るための申請です。',             N'SEL', 1, N'契約金額',     N'CONTRACT', N'申請理由', 40),
 (N'LEAVE',    N'休暇届',         N'年次有給休暇・特別休暇などの取得を届け出ます。',                               N'LVE', 0, NULL,           N'SIMPLE',   N'備考',     50);
GO

INSERT INTO dbo.m_request_field (RequestTypeCode, FieldNo, FieldName, FieldType, IsRequired, Choices, HintText, DisplayOrder) VALUES
 /*--- 稟議申請 ---*/
 (N'RINGI', 1, N'目的・背景',     N'MULTILINE', 1, NULL, N'なぜ必要か、実施しない場合の影響を記載してください。', 10),
 (N'RINGI', 2, N'実施予定日',     N'DATE',      1, NULL, NULL, 20),
 (N'RINGI', 3, N'発注先・相手先', N'TEXT',      0, NULL, N'相見積を取得している場合は候補も記載してください。', 30),
 (N'RINGI', 4, N'支払条件',       N'CHOICE',    0, N'一括払い|分割払い|月額 (継続)|その他', NULL, 40),
 (N'RINGI', 5, N'代替案の検討',   N'MULTILINE', 0, NULL, N'比較検討した案があれば記載してください。', 50),

 /*--- 購買申請 ---*/
 (N'PURCHASE', 1, N'品名・仕様', N'TEXT',      1, NULL, NULL, 10),
 (N'PURCHASE', 2, N'数量',       N'NUMBER',    1, NULL, NULL, 20),
 (N'PURCHASE', 3, N'仕入先',     N'TEXT',      0, NULL, NULL, 30),
 (N'PURCHASE', 4, N'希望納期',   N'DATE',      0, NULL, NULL, 40),
 (N'PURCHASE', 5, N'用途',       N'MULTILINE', 1, NULL, N'どの業務で使用するかを記載してください。', 50),

 /*--- 出張申請 ---*/
 (N'TRIP', 1, N'出張先', N'TEXT',      1, NULL, NULL, 10),
 (N'TRIP', 2, N'出発日', N'DATE',      1, NULL, NULL, 20),
 (N'TRIP', 3, N'帰着日', N'DATE',      1, NULL, NULL, 30),
 (N'TRIP', 4, N'目的',   N'MULTILINE', 1, NULL, N'訪問先・面談者・議題を記載してください。', 40),
 (N'TRIP', 5, N'同行者', N'TEXT',      0, NULL, NULL, 50),

 /*--- 契約書押印申請 ---*/
 (N'CONTRACT', 1, N'契約相手先', N'TEXT',   1, NULL, NULL, 10),
 (N'CONTRACT', 2, N'契約種類',   N'CHOICE', 1, N'業務委託契約|売買契約|賃貸借契約|秘密保持契約|基本取引契約|その他', NULL, 20),
 (N'CONTRACT', 3, N'契約期間',   N'TEXT',   0, NULL, N'例: 2026/10/01 〜 2027/09/30', 30),
 (N'CONTRACT', 4, N'押印希望日', N'DATE',   1, NULL, NULL, 40),
 (N'CONTRACT', 5, N'法務確認',   N'CHOICE', 1, N'確認済み|確認中|未確認', NULL, 50),

 /*--- 休暇届 ---*/
 (N'LEAVE', 1, N'休暇区分', N'CHOICE', 1, N'年次有給休暇|特別休暇|振替休日|代休|欠勤', NULL, 10),
 (N'LEAVE', 2, N'開始日',   N'DATE',   1, NULL, NULL, 20),
 (N'LEAVE', 3, N'終了日',   N'DATE',   1, NULL, NULL, 30),
 (N'LEAVE', 4, N'日数',     N'NUMBER', 1, NULL, N'半日単位の場合は 0.5 と入力してください。', 40),
 (N'LEAVE', 5, N'連絡先',   N'TEXT',   0, NULL, N'緊急時の連絡先があれば記載してください。', 50);
GO

/*====================================================================
 * 13. 前期繰越 (2026年度 期首残高)
 *==================================================================*/
DELETE FROM dbo.t_opening_balance;
INSERT INTO dbo.t_opening_balance (FiscalYear, AccountCode, DeptCode, DebitAmount, CreditAmount) VALUES
 (2026, N'1110', N'*',   500000, 0),
 (2026, N'1120', N'*', 48000000, 0),
 (2026, N'1140', N'*', 32000000, 0),
 (2026, N'1520', N'*',  6000000, 0),
 (2026, N'1530', N'*',  4200000, 0),
 (2026, N'1590', N'*',        0, 3400000),
 (2026, N'1610', N'*',  2400000, 0),
 (2026, N'2110', N'*',        0, 18500000),
 (2026, N'2120', N'*',        0,  1800000),
 (2026, N'2140', N'*',        0,  1250000),
 (2026, N'2510', N'*',        0, 15000000),
 (2026, N'3110', N'*',        0, 30000000),
 (2026, N'3210', N'*',        0,  2000000),
 (2026, N'3310', N'*',        0, 21150000);
GO

/*--- 期首残高の貸借一致チェック -------------------------------------*/
DECLARE @dr DECIMAL(18,2), @cr DECIMAL(18,2);
SELECT @dr = SUM(DebitAmount), @cr = SUM(CreditAmount) FROM dbo.t_opening_balance WHERE FiscalYear = 2026;
IF @dr <> @cr
BEGIN
    DECLARE @msg NVARCHAR(200) =
        N'期首残高の貸借が一致していません (借方=' + CONVERT(NVARCHAR(30), @dr)
        + N' 貸方=' + CONVERT(NVARCHAR(30), @cr) + N')';
    RAISERROR(@msg, 16, 1);
END
ELSE
    PRINT N'期首残高 貸借一致 OK : ' + CONVERT(NVARCHAR(30), @dr);
GO

/*====================================================================
 * 14. 採番の初期化
 *==================================================================*/
DELETE FROM dbo.t_number_sequence;
GO

/*====================================================================
 * 15. 商品マスタ (物販)
 *
 * 空調機器の販売を想定した最小限のサンプル。
 * 単品 (SINGLE) を仕入れ、組み合わせてセット品 (SET) や加工品 (PROCESSED) にする。
 * 金額はすべて税込。
 *==================================================================*/
DELETE FROM dbo.m_product_component;
DELETE FROM dbo.m_product_supplier;
DELETE FROM dbo.m_product;

INSERT INTO dbo.m_product
 (ProductCode, ProductName, ProductKana, ProductType, CategoryName, Spec, UnitName,
  StandardPrice, StandardCost, ProcessingCost, TaxCode, PurchaseTaxCode,
  SalesAccountCode, PurchaseAccountCode, DisplayOrder, Remarks) VALUES
 (N'A1010', N'ルームエアコン 6畳用',       N'ﾙｰﾑｴｱｺﾝ6ｼﾞｮｳ',   N'SINGLE', N'空調機器', N'RAS-2600', N'台',
   88000,   62000,      0, N'T10S', N'T10', N'4120', N'5120', 10, NULL),
 (N'A1020', N'業務用パッケージエアコン',   N'ｷﾞｮｳﾑﾖｳﾊﾟｯｹｰｼﾞ', N'SINGLE', N'空調機器', N'天井カセット4方向 5馬力', N'台',
   440000, 308000,      0, N'T10S', N'T10', N'4120', N'5120', 20, NULL),
 (N'A2010', N'ワイヤードリモコン',         N'ﾜｲﾔｰﾄﾞﾘﾓｺﾝ',     N'SINGLE', N'付属品',   N'RC-100',   N'個',
    16500,   9900,      0, N'T10S', N'T10', N'4120', N'5120', 30, NULL),
 (N'A2020', N'冷媒配管セット 4m',          N'ﾚｲﾊﾞｲﾊｲｶﾝｾｯﾄ',   N'SINGLE', N'付属品',   N'2分3分 4m', N'式',
    13200,   7700,      0, N'T10S', N'T10', N'4120', N'5120', 40, NULL),
 (N'A2030', N'室外機据付架台',             N'ｼﾂｶﾞｲｷｽｴﾂｹｶﾀﾞｲ', N'SINGLE', N'付属品',   N'標準タイプ', N'台',
     8800,   4950,      0, N'T10S', N'T10', N'4120', N'5120', 50, NULL),
 (N'A3010', N'交換用フィルター',           N'ｺｳｶﾝﾖｳﾌｨﾙﾀｰ',   N'SINGLE', N'消耗品',   N'汎用',     N'枚',
     5500,   2750,      0, N'T10S', N'T10', N'4120', N'5120', 60, NULL),
 (N'B1010', N'ルームエアコン 標準取付セット', N'ﾙｰﾑｴｱｺﾝｾｯﾄ',  N'SET',    N'セット品', N'本体+配管+架台', N'式',
   118800,  81250,   6600, N'T10S', N'T10', N'4120', N'5120', 70, N'原価 = 構成品 74,650 + 組立費 6,600'),
 (N'C1010', N'特注ダクト加工品',           N'ﾄｸﾁｭｳﾀﾞｸﾄ',     N'PROCESSED', N'加工品', N'現場寸法に合わせて加工', N'式',
    66000,  37400,  22000, N'T10S', N'T10', N'4120', N'5120', 80, N'原価 = 素材費 15,400 + 加工費 22,000');
GO

/*--- 15-1. 商品の仕入先 (同じ商品を複数社から引ける) ----------------*/
INSERT INTO dbo.m_product_supplier
 (ProductCode, PartnerCode, SupplierItemNo, PurchasePrice, MinOrderQty, LeadTimeDays, Priority, IsPrimary, Remarks) VALUES
 (N'A1010', N'P0020', N'TZ-RAS2600',  62000, 1,  3,  1, 1, N'標準の仕入先'),
 (N'A1010', N'P0010', N'MR-A1010',    64900, 1,  1,  2, 0, N'在庫が早い。単価は高い'),
 (N'A1020', N'P0020', N'TZ-PKG5',    308000, 1,  7,  1, 1, NULL),
 (N'A1020', N'P0030', N'NB-PKG5',    319000, 1,  4,  2, 0, N'短納期のとき'),
 (N'A2010', N'P0020', N'TZ-RC100',     9900, 1,  3,  1, 1, NULL),
 (N'A2020', N'P0010', N'MR-PIPE4',     7700, 5,  1,  1, 1, N'5 式単位'),
 (N'A2030', N'P0010', N'MR-STAND',     4950, 1,  1,  1, 1, NULL),
 (N'A3010', N'P0010', N'MR-FILTER',    2750, 10, 1,  1, 1, N'10 枚単位'),
 (N'A3010', N'P0030', N'NB-FILTER',    2970, 1,  2,  2, 0, N'少量でも買える');
GO

/*--- 15-2. セット品・加工品の構成 ----------------------------------*/
INSERT INTO dbo.m_product_component (ParentProductCode, [LineNo], ChildProductCode, Quantity, Remarks) VALUES
 (N'B1010', 1, N'A1010', 1, N'本体'),
 (N'B1010', 2, N'A2020', 1, N'配管'),
 (N'B1010', 3, N'A2030', 1, N'架台'),
 (N'C1010', 1, N'A2020', 2, N'素材として使用');
GO

/*====================================================================
 * 16. 工程マスタ・標準工順 (製造)
 *==================================================================*/
DELETE FROM dbo.m_product_process;
DELETE FROM dbo.m_process;

INSERT INTO dbo.m_process
 (ProcessCode, ProcessName, DeptCode, HourlyRate, OverheadRate, OutputState, Description, DisplayOrder) VALUES
 (N'P10', N'切断',   N'D300', 3200, 1200, N'WIP',      N'材料を寸法に切り出す',       10),
 (N'P20', N'加工',   N'D300', 3800, 1500, N'WIP',      N'曲げ・穴あけなどの機械加工', 20),
 (N'P30', N'溶接',   N'D300', 4200, 1800, N'SEMI',     N'組み立て溶接。ここで半製品',  30),
 (N'P40', N'塗装',   N'D300', 3000, 2000, N'SEMI',     N'下地処理と塗装',             40),
 (N'P50', N'組立検査', N'D300', 3500, 1000, N'FINISHED', N'最終組立と検査。ここで製品', 50);
GO

/*--- 16-1. 製品ごとの標準工順 --------------------------------------*/
INSERT INTO dbo.m_product_process (ProductCode, [LineNo], ProcessCode, StandardHours, Remarks) VALUES
 (N'C1010', 1, N'P10', 0.50, N'配管材の切断'),
 (N'C1010', 2, N'P20', 1.20, N'現場寸法に合わせて加工'),
 (N'C1010', 3, N'P30', 0.80, N'接合部の溶接'),
 (N'C1010', 4, N'P50', 0.50, N'寸法検査');
GO

/*====================================================================
 * 17. 配賦基準 (工事)
 *==================================================================*/
DELETE FROM dbo.m_allocation_rule;

INSERT INTO dbo.m_allocation_rule
 (RuleCode, RuleName, SourceAccount, TargetAccount, BasisType, TargetStatus, Description, DisplayOrder) VALUES
 (N'ALLOC_COMMON', N'現場共通費の配賦', N'6250', N'1310', N'COST',  N'ACTIVE', N'消耗品費などの共通費を、工事ごとの直接原価の比で配る', 10),
 (N'ALLOC_LABOR',  N'間接労務費の配賦', N'6130', N'1310', N'LABOR', N'ACTIVE', N'法定福利費を、工事ごとの工数の比で配る',               20),
 (N'ALLOC_EQUAL',  N'現場管理費の均等配賦', N'6290', N'1310', N'EQUAL', N'ACTIVE', N'施工中の工事へ均等に配る',                        30);
GO

/*====================================================================
 * 18. 役職・社員 (人事)
 *
 * 社員マスタは利用者マスタと 1 対 1 で結ぶ。ログインしない社員 (現場作業員など)
 * も登録できるように、UserId は必須にしていない。
 *==================================================================*/
DELETE FROM dbo.m_position;

INSERT INTO dbo.m_position (PositionCode, PositionName, Allowance, IsManager, DisplayOrder) VALUES
 (N'P10', N'代表取締役',   200000, 1, 10),
 (N'P20', N'取締役',       120000, 1, 20),
 (N'P30', N'部長',          80000, 1, 30),
 (N'P40', N'課長',          50000, 1, 40),
 (N'P50', N'係長',          30000, 0, 50),
 (N'P60', N'主任',          15000, 0, 60),
 (N'P90', N'一般',              0, 0, 90);
GO

DELETE FROM dbo.m_employee;
SET IDENTITY_INSERT dbo.m_employee ON;

INSERT INTO dbo.m_employee
 (EmployeeId, EmployeeNo, UserId, LastName, FirstName, LastNameKana, FirstNameKana,
  Gender, BirthDate, DeptCode, PositionCode, EmploymentType, Status, HireDate,
  PostalCode, Address, Phone, EmergencyName, EmergencyPhone,
  BasicSalary, CommuteAllowance, DependentCount, HasSpouse, ResidentTax,
  CreatedByUserId, UpdatedByUserId)
VALUES
 (1, N'E0001', 1, N'管理', N'太郎', N'カンリ', N'タロウ', N'MALE', '1980-04-02', N'D900', N'P40',
  N'REGULAR', N'ACTIVE', '2010-04-01', N'100-0001', N'東京都千代田区千代田1-1-1', N'03-1000-0001',
  N'管理 花子', N'090-1000-0001', 420000, 15000, 2, 1, 24000, 1, 1),
 (2, N'E0002', 2, N'山田', N'一郎', N'ヤマダ', N'イチロウ', N'MALE', '1992-08-15', N'D100', N'P90',
  N'REGULAR', N'ACTIVE', '2016-04-01', N'150-0002', N'東京都渋谷区渋谷2-2-2', N'03-1000-0002',
  N'山田 桜', N'090-1000-0002', 280000, 18000, 0, 0, 12000, 1, 1),
 (3, N'E0003', 3, N'鈴木', N'部長', N'スズキ', N'ブチョウ', N'MALE', '1975-01-20', N'D100', N'P30',
  N'REGULAR', N'ACTIVE', '2001-04-01', N'220-0003', N'神奈川県横浜市西区3-3-3', N'045-100-0003',
  N'鈴木 春子', N'090-1000-0003', 520000, 22000, 2, 1, 42000, 1, 1),
 (4, N'E0004', 4, N'田中', N'二郎', N'タナカ', N'ジロウ', N'MALE', '1988-11-05', N'D200', N'P60',
  N'REGULAR', N'ACTIVE', '2013-04-01', N'330-0004', N'埼玉県さいたま市大宮区4-4-4', N'048-100-0004',
  N'田中 冬美', N'090-1000-0004', 330000, 16000, 1, 1, 18000, 1, 1),
 (5, N'E0005', 5, N'伊藤', N'部長', N'イトウ', N'ブチョウ', N'MALE', '1972-06-11', N'D200', N'P30',
  N'REGULAR', N'ACTIVE', '1996-04-01', N'270-0005', N'千葉県松戸市5-5-5', N'047-100-0005',
  N'伊藤 夏子', N'090-1000-0005', 540000, 24000, 3, 1, 46000, 1, 1),
 (6, N'E0006', 6, N'小林', N'花子', N'コバヤシ', N'ハナコ', N'FEMALE', '1995-03-28', N'D300', N'P90',
  N'REGULAR', N'ACTIVE', '2018-04-01', N'166-0006', N'東京都杉並区6-6-6', N'03-1000-0006',
  N'小林 実', N'090-1000-0006', 265000, 14000, 0, 0, 11000, 1, 1),
 (7, N'E0007', 7, N'経理', N'三郎', N'ケイリ', N'サブロウ', N'MALE', '1985-09-09', N'D800', N'P50',
  N'REGULAR', N'ACTIVE', '2011-10-01', N'110-0007', N'東京都台東区7-7-7', N'03-1000-0007',
  N'経理 恵', N'090-1000-0007', 360000, 13000, 1, 1, 20000, 1, 1),
 (8, N'E0008', 8, N'加藤', N'経理部長', N'カトウ', N'ケイリブチョウ', N'FEMALE', '1974-12-01', N'D800', N'P30',
  N'REGULAR', N'ACTIVE', '1999-04-01', N'112-0008', N'東京都文京区8-8-8', N'03-1000-0008',
  N'加藤 明', N'090-1000-0008', 510000, 20000, 1, 1, 40000, 1, 1),
 (9, N'E0009', 9, N'役員', N'四郎', N'ヤクイン', N'シロウ', N'MALE', '1965-05-05', N'D900', N'P20',
  N'OFFICER', N'ACTIVE', '1990-04-01', N'107-0009', N'東京都港区9-9-9', N'03-1000-0009',
  N'役員 静', N'090-1000-0009', 900000, 0, 1, 1, 78000, 1, 1),
 /* ここから下はログインしない社員。人員手配の対象になる */
 (10, N'E0010', NULL, N'佐藤', N'健', N'サトウ', N'ケン', N'MALE', '1990-07-17', N'D200', N'P90',
  N'REGULAR', N'ACTIVE', '2015-04-01', N'340-0010', N'埼玉県草加市10-10-10', N'048-100-0010',
  N'佐藤 光', N'090-1000-0010', 300000, 17000, 2, 1, 15000, 1, 1),
 (11, N'E0011', NULL, N'高橋', N'翼', N'タカハシ', N'ツバサ', N'MALE', '1998-02-23', N'D200', N'P90',
  N'CONTRACT', N'ACTIVE', '2021-04-01', N'270-0011', N'千葉県柏市11-11-11', N'047-100-0011',
  N'高橋 巴', N'090-1000-0011', 250000, 12000, 0, 0, 8000, 1, 1),
 (12, N'E0012', NULL, N'渡辺', N'美咲', N'ワタナベ', N'ミサキ', N'FEMALE', '1994-10-30', N'D300', N'P90',
  N'REGULAR', N'ACTIVE', '2019-04-01', N'182-0012', N'東京都調布市12-12-12', N'042-100-0012',
  N'渡辺 空', N'090-1000-0012', 275000, 15000, 0, 0, 12000, 1, 1),
 (13, N'E0013', NULL, N'中村', N'誠', N'ナカムラ', N'マコト', N'MALE', '1983-04-08', N'D300', N'P60',
  N'REGULAR', N'ACTIVE', '2012-04-01', N'350-0013', N'埼玉県川越市13-13-13', N'049-100-0013',
  N'中村 泉', N'090-1000-0013', 340000, 19000, 2, 1, 21000, 1, 1),
 /* パート。健康保険・厚生年金は対象外にする */
 (14, N'E0014', NULL, N'小川', N'由紀', N'オガワ', N'ユキ', N'FEMALE', '1979-01-14', N'D800', N'P90',
  N'PART', N'ACTIVE', '2020-06-01', N'120-0014', N'東京都足立区14-14-14', N'03-1000-0014',
  N'小川 勉', N'090-1000-0014', 120000, 8000, 0, 0, 0, 1, 1),
 /* 退職者。在籍者だけを対象にする処理の確認に使う */
 (15, N'E0015', NULL, N'松本', N'昇', N'マツモト', N'ノボル', N'MALE', '1962-03-03', N'D100', N'P50',
  N'REGULAR', N'RETIRED', '1995-04-01', N'270-0015', N'千葉県船橋市15-15-15', N'047-100-0015',
  N'松本 幸', N'090-1000-0015', 380000, 21000, 0, 1, 0, 1, 1);

SET IDENTITY_INSERT dbo.m_employee OFF;
GO

UPDATE dbo.m_employee SET HealthInsured = 0, PensionInsured = 0 WHERE EmploymentType = N'PART';
UPDATE dbo.m_employee SET EmploymentInsured = 0 WHERE EmploymentType = N'OFFICER';
UPDATE dbo.m_employee SET RetireDate = '2026-03-31' WHERE Status = N'RETIRED';
GO

/*--- 人事異動の履歴 -------------------------------------------------
   全員に入社の記録を作り、その上で昇格・異動・給与改定を足す。        */
DELETE FROM dbo.t_employee_history;

INSERT INTO dbo.t_employee_history
 (EmployeeId, EventDate, EventType, DeptCode, PositionCode, BasicSalary, Description, CreatedByUserId)
SELECT EmployeeId, HireDate, N'HIRE', DeptCode, N'P90', NULL, N'入社', 1 FROM dbo.m_employee;

INSERT INTO dbo.t_employee_history
 (EmployeeId, EventDate, EventType, DeptCode, PositionCode, BasicSalary, Description, CreatedByUserId) VALUES
 (3,  '2018-04-01', N'PROMOTE',  N'D100', N'P30', 500000, N'営業部長に昇格',         1),
 (3,  '2026-04-01', N'SALARY',   NULL,    NULL,   520000, N'定期昇給',               1),
 (5,  '2015-04-01', N'PROMOTE',  N'D200', N'P30', 520000, N'工事部長に昇格',         1),
 (5,  '2026-04-01', N'SALARY',   NULL,    NULL,   540000, N'定期昇給',               1),
 (4,  '2022-04-01', N'PROMOTE',  N'D200', N'P60', 310000, N'主任に昇格',             1),
 (4,  '2026-04-01', N'SALARY',   NULL,    NULL,   330000, N'定期昇給',               1),
 (7,  '2020-04-01', N'TRANSFER', N'D800', N'P90', NULL,   N'営業部より経理部へ異動', 1),
 (7,  '2024-04-01', N'PROMOTE',  N'D800', N'P50', 350000, N'係長に昇格',             1),
 (8,  '2017-04-01', N'PROMOTE',  N'D800', N'P30', 490000, N'経理部長に昇格',         1),
 (9,  '2012-06-28', N'PROMOTE',  N'D900', N'P20', 900000, N'取締役に就任',           1),
 (13, '2023-04-01', N'PROMOTE',  N'D300', N'P60', 320000, N'主任に昇格',             1),
 (15, '2026-03-31', N'RETIRE',   N'D100', N'P50', NULL,   N'定年退職',               1);
GO

/*====================================================================
 * 19. 支給控除項目・標準報酬月額 (給与)
 *==================================================================*/
DELETE FROM dbo.m_employee_pay;
DELETE FROM dbo.m_pay_item;

INSERT INTO dbo.m_pay_item
 (PayItemCode, PayItemName, ItemType, CalcType, IsTaxable, IsInsuranceBase, IsOvertimeBase, AccountCode, DisplayOrder) VALUES
 (N'BASIC',     N'基本給',         N'EARNING',   N'FIXED',  1, 1, 1, N'6120', 10),
 (N'POSITION',  N'役職手当',       N'EARNING',   N'FIXED',  1, 1, 1, N'6120', 20),
 (N'QUALIFY',   N'資格手当',       N'EARNING',   N'FIXED',  1, 1, 1, N'6120', 30),
 (N'FAMILY',    N'家族手当',       N'EARNING',   N'FIXED',  1, 1, 0, N'6120', 40),
 (N'OVERTIME',  N'時間外手当',     N'EARNING',   N'AUTO',   1, 1, 0, N'6120', 50),
 (N'COMMUTE',   N'通勤手当',       N'EARNING',   N'FIXED',  0, 1, 0, N'6120', 60),
 (N'HEALTH',    N'健康保険料',     N'DEDUCTION', N'AUTO',   0, 0, 0, N'2140', 110),
 (N'PENSION',   N'厚生年金保険料', N'DEDUCTION', N'AUTO',   0, 0, 0, N'2140', 120),
 (N'EMPINS',    N'雇用保険料',     N'DEDUCTION', N'AUTO',   0, 0, 0, N'2140', 130),
 (N'INCOMETAX', N'源泉所得税',     N'DEDUCTION', N'AUTO',   0, 0, 0, N'2140', 140),
 (N'RESTAX',    N'住民税',         N'DEDUCTION', N'AUTO',   0, 0, 0, N'2140', 150),
 (N'OTHERDED',  N'その他控除',     N'DEDUCTION', N'MANUAL', 0, 0, 0, N'2140', 190);
GO

/* 社員ごとの固定手当。
   基本給・役職手当・通勤手当は社員マスタと役職マスタから求めるため、ここには持たない。 */
INSERT INTO dbo.m_employee_pay (EmployeeId, PayItemCode, Amount, Remarks) VALUES
 (4,  N'QUALIFY', 20000, N'1級管工事施工管理技士'),
 (5,  N'QUALIFY', 20000, N'1級管工事施工管理技士'),
 (13, N'QUALIFY', 10000, N'2級管工事施工管理技士'),
 (7,  N'QUALIFY',  5000, N'日商簿記2級'),
 (1,  N'FAMILY',  20000, N'配偶者・子2人'),
 (3,  N'FAMILY',  20000, N'配偶者・子2人'),
 (5,  N'FAMILY',  30000, N'配偶者・子3人'),
 (10, N'FAMILY',  20000, N'配偶者・子2人'),
 (13, N'FAMILY',  20000, N'配偶者・子2人');
GO

/*--- 標準報酬月額の等級 ---------------------------------------------
   協会けんぽの標準報酬月額表に合わせた区分。
   料率が変わったときは m_system_config の PAY_*_RATE を、
   等級区分が変わったときはこの表を更新する。                          */
DELETE FROM dbo.m_insurance_grade;

INSERT INTO dbo.m_insurance_grade (GradeNo, PensionGradeNo, StandardAmount, LowerAmount, UpperAmount) VALUES
 ( 1, NULL,     58000,         0,     63000),
 ( 2, NULL,     68000,     63000,     73000),
 ( 3, NULL,     78000,     73000,     83000),
 ( 4,    1,     88000,     83000,     93000),
 ( 5,    2,     98000,     93000,    101000),
 ( 6,    3,    104000,    101000,    107000),
 ( 7,    4,    110000,    107000,    114000),
 ( 8,    5,    118000,    114000,    122000),
 ( 9,    6,    126000,    122000,    130000),
 (10,    7,    134000,    130000,    138000),
 (11,    8,    142000,    138000,    146000),
 (12,    9,    150000,    146000,    155000),
 (13,   10,    160000,    155000,    165000),
 (14,   11,    170000,    165000,    175000),
 (15,   12,    180000,    175000,    185000),
 (16,   13,    190000,    185000,    195000),
 (17,   14,    200000,    195000,    210000),
 (18,   15,    220000,    210000,    230000),
 (19,   16,    240000,    230000,    250000),
 (20,   17,    260000,    250000,    270000),
 (21,   18,    280000,    270000,    290000),
 (22,   19,    300000,    290000,    310000),
 (23,   20,    320000,    310000,    330000),
 (24,   21,    340000,    330000,    350000),
 (25,   22,    360000,    350000,    370000),
 (26,   23,    380000,    370000,    395000),
 (27,   24,    410000,    395000,    425000),
 (28,   25,    440000,    425000,    455000),
 (29,   26,    470000,    455000,    485000),
 (30,   27,    500000,    485000,    515000),
 (31,   28,    530000,    515000,    545000),
 (32,   29,    560000,    545000,    575000),
 (33,   30,    590000,    575000,    605000),
 (34,   31,    620000,    605000,    635000),
 (35,   32,    650000,    635000,    665000),
 (36, NULL,    680000,    665000,    695000),
 (37, NULL,    710000,    695000,    730000),
 (38, NULL,    750000,    730000,    770000),
 (39, NULL,    790000,    770000,    810000),
 (40, NULL,    830000,    810000,    855000),
 (41, NULL,    880000,    855000,    905000),
 (42, NULL,    930000,    905000,    955000),
 (43, NULL,    980000,    955000,   1005000),
 (44, NULL,   1030000,   1005000,   1055000),
 (45, NULL,   1090000,   1055000,   1115000),
 (46, NULL,   1150000,   1115000,   1175000),
 (47, NULL,   1210000,   1175000,   1235000),
 (48, NULL,   1270000,   1235000,   1295000),
 (49, NULL,   1330000,   1295000,   1355000),
 (50, NULL,   1390000,   1355000,      NULL);
GO

/*====================================================================
 * 21. 費用の性質 (変動費 / 固定費)
 *
 * 管理会計で限界利益と損益分岐点を出すための区分。
 * 売上に比例して増える費用を変動費、売上と関係なく発生する費用を固定費とする。
 * どちらに寄せるか迷う科目 (水道光熱費・車両費など) は、
 * 実務では準変動費として按分することもあるが、ここでは実態に近いほうへ寄せている。
 *==================================================================*/
UPDATE dbo.m_account SET CostBehavior = N'NONE';

/*--- 変動費 : 売上に比例して動く ------------------------------------*/
UPDATE dbo.m_account SET CostBehavior = N'VARIABLE'
WHERE AccountCode IN (
    N'5110',   -- 完成工事原価
    N'5120',   -- 売上原価
    N'6250',   -- 消耗品費 (現場で使う分)
    N'6290',   -- 支払手数料
    N'6360'    -- 車両費 (現場への移動に伴う分)
);

/*--- 固定費 : 売上と関係なく毎月発生する ----------------------------*/
UPDATE dbo.m_account SET CostBehavior = N'FIXED'
WHERE AccountCode IN (
    N'6110', N'6120', N'6130', N'6140',              -- 人件費
    N'6210', N'6220', N'6230', N'6240', N'6260',     -- 旅費・通信・交際・会議・事務用品
    N'6270', N'6280', N'6310', N'6320', N'6330',     -- 水道光熱・図書・地代家賃・修繕・保険
    N'6340', N'6350', N'6370', N'6380', N'6390',     -- 租税公課・減価償却・研修・広告・諸会費
    N'6400', N'7110', N'7190'                        -- 雑費・支払利息・雑損失
);
GO

/*====================================================================
 * 22. 予算 (2026年度)
 *
 * 部門ごとに 1 件。'*' は全社共通 (どの部門にも属さない費用) の予算。
 * 明細は勘定科目ごとに 12 か月分を横に持つ。
 *==================================================================*/
DELETE FROM dbo.t_budget;

INSERT INTO dbo.t_budget (FiscalYear, DeptCode, Title, Status, Remarks, CreatedByUserId, UpdatedByUserId) VALUES
 (2026, N'*',    N'2026年度 全社共通予算', N'FIXED', N'部門に配賦しない共通費', 8, 8),
 (2026, N'D100', N'2026年度 営業部予算',   N'FIXED', NULL, 8, 8),
 (2026, N'D200', N'2026年度 工事部予算',   N'FIXED', NULL, 8, 8),
 (2026, N'D300', N'2026年度 技術部予算',   N'FIXED', NULL, 8, 8),
 (2026, N'D800', N'2026年度 経理部予算',   N'DRAFT', N'編集中', 8, 8);
GO

/*--- 予算明細 -------------------------------------------------------
   月額 × 12 を基本に、季節性のある科目だけ月ごとに変えている。       */
INSERT INTO dbo.t_budget_line
 (BudgetId, AccountCode, M01, M02, M03, M04, M05, M06, M07, M08, M09, M10, M11, M12, Remarks)
SELECT b.BudgetId, x.AccountCode,
       x.M01, x.M02, x.M03, x.M04, x.M05, x.M06, x.M07, x.M08, x.M09, x.M10, x.M11, x.M12, x.Remarks
FROM (VALUES
 /* 全社共通 : 人件費と本社経費 */
 (N'*',    N'6110', 1020000, 1020000, 1020000, 1020000, 1020000, 1020000, 1020000, 1020000, 1020000, 1020000, 1020000, 1020000, N'役員報酬'),
 (N'*',    N'6120', 5500000, 5500000, 5500000, 5500000, 5500000, 5500000, 5500000, 5500000, 5500000, 5500000, 5500000, 5500000, N'給料手当'),
 (N'*',    N'6130',  900000,  900000,  900000,  900000,  900000,  900000,  900000,  900000,  900000,  900000,  900000,  900000, N'社会保険料の会社負担'),
 (N'*',    N'6310',  600000,  600000,  600000,  600000,  600000,  600000,  600000,  600000,  600000,  600000,  600000,  600000, N'本社家賃'),
 (N'*',    N'6270',  180000,  160000,  150000,  150000,  170000,  220000,  260000,  280000,  240000,  180000,  170000,  190000, N'夏と冬に増える'),
 (N'*',    N'6220',   90000,   90000,   90000,   90000,   90000,   90000,   90000,   90000,   90000,   90000,   90000,   90000, NULL),
 (N'*',    N'6330',  120000,  120000,  120000,  120000,  120000,  120000,  120000,  120000,  120000,  120000,  120000,  120000, NULL),
 (N'*',    N'6340',   80000,   80000,   80000,   80000,   80000,   80000,   80000,   80000,   80000,   80000,   80000,   80000, NULL),
 (N'*',    N'6350',  350000,  350000,  350000,  350000,  350000,  350000,  350000,  350000,  350000,  350000,  350000,  350000, N'減価償却費'),
 /* 営業部 : 売上と販売費 */
 (N'D100', N'4120', 9000000, 9500000, 8000000,10000000,11000000,12000000,13000000,12000000,11000000,12000000,13000000,15000000, N'商品売上'),
 (N'D100', N'5120', 6300000, 6650000, 5600000, 7000000, 7700000, 8400000, 9100000, 8400000, 7700000, 8400000, 9100000,10500000, N'売上原価 (原価率70%)'),
 (N'D100', N'6210',  280000,  280000,  260000,  300000,  320000,  340000,  360000,  340000,  320000,  340000,  360000,  380000, N'営業の交通費'),
 (N'D100', N'6230',  150000,  150000,  120000,  150000,  180000,  180000,  200000,  180000,  180000,  200000,  220000,  260000, NULL),
 (N'D100', N'6380',  300000,  300000,  200000,  400000,  400000,  300000,  300000,  300000,  400000,  400000,  400000,  500000, N'広告宣伝費'),
 (N'D100', N'6360',   90000,   90000,   90000,   90000,   90000,   90000,   90000,   90000,   90000,   90000,   90000,   90000, NULL),
 /* 工事部 : 完成工事高と工事原価 */
 (N'D200', N'4110',12000000,14000000,10000000,16000000,18000000,20000000,22000000,20000000,18000000,20000000,22000000,26000000, N'完成工事高'),
 (N'D200', N'5110', 9000000,10500000, 7500000,12000000,13500000,15000000,16500000,15000000,13500000,15000000,16500000,19500000, N'完成工事原価 (原価率75%)'),
 (N'D200', N'6250',  400000,  400000,  350000,  450000,  500000,  550000,  600000,  550000,  500000,  550000,  600000,  700000, N'現場の消耗品'),
 (N'D200', N'6210',  320000,  320000,  300000,  340000,  360000,  380000,  400000,  380000,  360000,  380000,  400000,  420000, NULL),
 (N'D200', N'6360',  180000,  180000,  180000,  180000,  180000,  180000,  180000,  180000,  180000,  180000,  180000,  180000, N'現場への移動'),
 (N'D200', N'6320',  120000,  120000,  100000,  120000,  140000,  140000,  160000,  140000,  140000,  140000,  160000,  180000, NULL),
 /* 技術部 : 製造と設計 */
 (N'D300', N'6250',  250000,  250000,  220000,  280000,  300000,  320000,  340000,  320000,  300000,  320000,  340000,  400000, N'材料・消耗品'),
 (N'D300', N'6370',  100000,  100000,   80000,  150000,  150000,  100000,  100000,  100000,  150000,  150000,  100000,  100000, N'研修'),
 (N'D300', N'6280',   40000,   40000,   40000,   40000,   40000,   40000,   40000,   40000,   40000,   40000,   40000,   40000, NULL),
 (N'D300', N'6220',   35000,   35000,   35000,   35000,   35000,   35000,   35000,   35000,   35000,   35000,   35000,   35000, NULL),
 /* 経理部 : 編集中の予算 */
 (N'D800', N'6260',   50000,   50000,   50000,   50000,   50000,   50000,   50000,   50000,   50000,   50000,   50000,   50000, N'事務用品'),
 (N'D800', N'6290',   60000,   60000,   60000,   60000,   60000,   60000,   60000,   60000,   60000,   60000,   60000,   60000, N'振込手数料'),
 (N'D800', N'6390',   30000,   30000,   30000,   30000,   30000,   30000,   30000,   30000,   30000,   30000,   30000,   30000, NULL)
) AS x (DeptCode, AccountCode, M01, M02, M03, M04, M05, M06, M07, M08, M09, M10, M11, M12, Remarks)
INNER JOIN dbo.t_budget b ON b.FiscalYear = 2026 AND b.DeptCode = x.DeptCode;
GO

/* 合計を計算して持たせる */
UPDATE dbo.t_budget_line
SET TotalAmount = M01 + M02 + M03 + M04 + M05 + M06 + M07 + M08 + M09 + M10 + M11 + M12;

UPDATE b
SET TotalAmount = ISNULL((SELECT SUM(l.TotalAmount) FROM dbo.t_budget_line l WHERE l.BudgetId = b.BudgetId), 0)
FROM dbo.t_budget b;

UPDATE dbo.t_budget SET FixedAt = SYSDATETIME(), FixedByUserId = 8 WHERE Status = N'FIXED';
GO

PRINT N'02_master_seed.sql : 完了';
GO
