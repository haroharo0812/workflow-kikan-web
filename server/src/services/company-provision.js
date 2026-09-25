/**
 * 会社のデータベースを作る。
 *
 * グループ会社は会社ごとに別のデータベースを使う。
 * 統制データベースの m_company に 1 行足しただけでは中身が無いので、
 * ここで同じスキーマと初期マスタを入れて、使える状態にする。
 *
 * もともと db-setup.js (コマンド) の中だけにあったが、
 * 「画面から会社を足したのにデータベースが無い」という行き止まりができるため、
 * 画面 (POST /api/group/companies/:code/provision) からも同じ手順を呼べるように
 * ここへ出した。db-setup.js もこのファイルを通す。
 *
 * C# 版の CompanyProvisioner に対応する。
 */

import fs from 'node:fs';
import path from 'node:path';
import odbc from 'odbc';

import { BusinessError } from '../lib/errors.js';
import { config, serverRoot } from '../config.js';
import { connectionString } from '../db/database.js';

/** スクリプトに書かれている既定のデータベース名。会社ごとの名前へ差し替える。 */
export const DEFAULT_DATABASE = 'ExpenseAccountingDb';

/** 会社ごとに流すスクリプト。この順に実行する。 */
export const COMPANY_SCRIPTS = [
  '01_schema.sql',
  '02_master_seed.sql',
  '03_group_schema.sql',
  '04_industry_schema.sql',
  '05_extension_seed.sql',
  '06_notes_schema.sql',
  '07_layout_schema.sql',
  '08_eb_schema.sql',
  '09_dbstat_schema.sql',
  '10_spa_schema.sql',
  '11_opening_schema.sql',
  '12_demo_schema.sql',
];

export const scriptDir = path.resolve(serverRoot, '..', 'db');

/** スクリプトが一式そろっているか。足りなければその名前を返す。 */
export function missingScripts() {
  return COMPANY_SCRIPTS.filter((n) => !fs.existsSync(path.join(scriptDir, n)));
}

/*============================================================
 * SQL
 *==========================================================*/

function open(database) {
  return odbc.connect({
    connectionString: connectionString(config.sqlServer, database),
    connectionTimeout: 30,
    loginTimeout: 30,
  });
}

/** GO で区切って順に流す。ODBC は GO を知らないため、ここで割る。 */
export async function runSql(con, sql, label) {
  const batches = sql
    .split(/^[ \t]*GO[ \t]*\r?$/im)
    .map((b) => b.trim())
    .filter((b) => b.length > 0);

  let n = 0;
  for (const batch of batches) {
    n++;
    try {
      await con.query(batch);
    } catch (e) {
      const detail = (e?.odbcErrors ?? [])
        .map((x) => String(x.message).replace(/\[Microsoft]\[ODBC Driver \d+ for SQL Server]/g, '').trim())
        .join(' / ') || e.message;
      throw new Error(`${label} の ${n} 番目のまとまりで失敗しました。\n${detail}`);
    }
  }
  return batches.length;
}

/**
 * スクリプトを 1 本流す。
 * database を渡すと、スクリプト中の既定のデータベース名をその名前へ差し替える。
 */
export async function runScript(con, fileName, database = null) {
  const file = path.join(scriptDir, fileName);
  if (!fs.existsSync(file)) throw new Error(`${fileName} が見つかりません : ${scriptDir}`);

  let sql = fs.readFileSync(file, 'utf8');
  if (database && database !== DEFAULT_DATABASE) {
    sql = sql.split(DEFAULT_DATABASE).join(database);
  }

  return runSql(con, sql, fileName);
}

/*============================================================
 * 状態
 *==========================================================*/

/** その会社のデータベースが、もう使える状態にあるか。 */
export async function isReady(company) {
  let con;
  try {
    con = await open(company.databaseName);
    const rows = await con.query(
      "SELECT COUNT(*) AS n FROM sys.tables WHERE name = 'm_user';");
    return Number(rows?.[0]?.n ?? 0) > 0;
  } catch {
    return false;
  } finally {
    if (con) await con.close().catch(() => {});
  }
}

/*============================================================
 * 作成
 *==========================================================*/

/**
 * 会社のデータベースを作る。
 *
 * 既にテーブルがある場合は recreate が true のときだけ作り直す。
 * 作り直すと、その会社の業務データは消える。呼ぶ側で必ず確認を取ること。
 */
export async function provision(company, { recreate = false, onStep = null } = {}) {
  if (!company?.databaseName) {
    throw new BusinessError('データベース名が設定されていません。');
  }

  const missing = missingScripts();
  if (missing.length > 0) {
    throw new BusinessError(
      `データベースを作るスクリプトが見つかりません。\n`
      + `探した場所 : ${scriptDir}\n`
      + `足りないもの : ${missing.join(' / ')}`);
  }

  if (company.serverName && company.serverName !== config.sqlServer) {
    throw new BusinessError(
      `${company.companyCode} は別のサーバー (${company.serverName}) を使う設定です。`
      + ' このサーバーからは作れません。');
  }

  if (!recreate && await isReady(company)) {
    throw new BusinessError(
      `データベース '${company.databaseName}' には、もうテーブルがあります。`
      + ' 作り直すと、その会社の業務データは消えます。');
  }

  const steps = [];
  const master = await open('master');
  try {
    for (const fileName of COMPANY_SCRIPTS) {
      onStep?.(fileName);
      await runScript(master, fileName, company.databaseName);
      steps.push(fileName);
    }
  } finally {
    await master.close().catch(() => {});
  }

  // 会社コードを、その会社のデータベース自身にも書いておく。
  // 画面がどの会社を開いているかを、接続先だけで判断できるようにするため。
  onStep?.('会社コードの記録');
  const target = await open(company.databaseName);
  try {
    await target.query(`
MERGE dbo.m_system_config AS t
USING (SELECT '${company.companyCode.replace(/'/g, "''")}' AS Code) AS s
   ON t.ConfigKey = N'COMPANY_CODE'
WHEN MATCHED THEN UPDATE SET ConfigValue = s.Code, UpdatedAt = SYSDATETIME()
WHEN NOT MATCHED THEN INSERT (ConfigKey, ConfigValue, Description)
     VALUES (N'COMPANY_CODE', s.Code, N'この データベースが属する会社コード');`);

    // 自社を指す取引先の行からはグループ会社の印を外す (内部取引の相手にはならない)
    await target.query(
      `UPDATE dbo.m_partner SET GroupCompanyCode = NULL
        WHERE GroupCompanyCode = '${company.companyCode.replace(/'/g, "''")}';`);
  } finally {
    await target.close().catch(() => {});
  }

  return { scripts: steps };
}
