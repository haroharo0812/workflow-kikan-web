/**
 * データベースの作成。C# 版の ExpenseAccounting.DbSetup に対応する。
 *
 *   node src/db-setup.js --status    今の状態を調べるだけ (作らない)
 *   node src/db-setup.js             統制データベースと、会社ごとのデータベースを作る
 *   node src/db-setup.js --force     既にあっても作り直す (データは消えます)
 *
 * 終了コード : 0 = 使える / 2 = SQL Server へ接続できない / 3 = まだ作られていない
 *
 * スクリプトは db フォルダの *.sql をそのまま流す。GO で区切って順に実行し、
 * 会社ごとのデータベースには、スクリプト中の既定のデータベース名を
 * その会社の名前へ差し替えてから流す。
 *
 * デモデータは入れない。C# 版の DbSetup で投入したデータは、
 * 同じデータベースを見るためそのまま使える。
 */

import fs from 'node:fs';
import path from 'node:path';
import odbc from 'odbc';

import { config } from './config.js';
import { connectionString } from './db/database.js';

// スクリプトの一覧と流し方は services/company-provision.js が持つ。
// 画面 (グループ会社 → データベースを作成) も同じものを呼ぶため、
// コマンドと画面で手順が食い違うことがない。
import {
  COMPANY_SCRIPTS, scriptDir, runScript as runScriptShared,
} from './services/company-provision.js';

/*============================================================
 * 表示
 *==========================================================*/

function title(text) {
  console.log('');
  console.log('=====================================================');
  console.log(` ${text}`);
  console.log('=====================================================');
}

function step(text) {
  console.log('');
  console.log(`[${text}]`);
}

const ok = (text) => console.log(`  OK   ${text}`);
const info = (text) => console.log(`       ${text}`);
const warn = (text) => console.log(`  !    ${text}`);
const ng = (text) => console.error(`  NG   ${text}`);

/*============================================================
 * SQL の実行
 *==========================================================*/

async function connect(database) {
  return odbc.connect({
    connectionString: connectionString(config.sqlServer, database),
    connectionTimeout: 30,
    loginTimeout: 30,
  });
}

/** GO で区切って順に実行する。 */
/** スクリプトを 1 本流す。中身は services/company-provision.js と共通。 */
async function runScript(con, fileName, database = null) {
  const count = await runScriptShared(con, fileName, database);
  info(`${fileName} (${count} のまとまり)`);
}

function describe(e) {
  const details = (e?.odbcErrors ?? [])
    .map((x) => String(x.message).replace(/\[Microsoft]\[ODBC Driver \d+ for SQL Server]/g, '').trim())
    .filter(Boolean);
  return details.length > 0 ? details.join('\n') : (e?.message ?? String(e));
}

/*============================================================
 * 状態を調べる
 *==========================================================*/

async function databaseExists(master, name) {
  const rows = await master.query('SELECT COUNT(*) AS N FROM sys.databases WHERE name = ?;', [name]);
  return Number(rows[0]?.N ?? 0) > 0;
}

async function hasTables(name) {
  let con;
  try {
    con = await connect(name);
    const rows = await con.query("SELECT COUNT(*) AS N FROM sys.tables WHERE name = N'm_user';");
    return Number(rows[0]?.N ?? 0) > 0;
  } catch {
    return false;
  } finally {
    await con?.close();
  }
}

/** 統制データベースに登録された会社。 */
async function listCompanies() {
  const con = await connect(config.controlDatabase);
  try {
    const rows = await con.query(`
SELECT CompanyCode, CompanyName, DatabaseName, ServerName
FROM dbo.m_company ORDER BY DisplayOrder, CompanyCode;`);

    return rows.map((r) => ({
      companyCode: String(r.CompanyCode),
      companyName: String(r.CompanyName),
      databaseName: String(r.DatabaseName),
      serverName: r.ServerName ? String(r.ServerName) : null,
    }));
  } finally {
    await con.close();
  }
}

/**
 * 今の状態。
 *   ready    : 統制と会社のデータベースが揃っている
 *   partial  : 統制はあるが、会社のデータベースが足りない
 *   missing  : まだ作られていない
 *   offline  : SQL Server へ接続できない
 */
async function inspect() {
  let master;
  try {
    master = await connect('master');
  } catch (e) {
    return { state: 'offline', message: describe(e) };
  }

  try {
    if (!await databaseExists(master, config.controlDatabase)) {
      return { state: 'missing', companies: [] };
    }

    const companies = await listCompanies();
    const missing = [];

    for (const c of companies) {
      if (c.serverName && c.serverName !== config.sqlServer) {
        // 別のサーバーにある会社は、このツールでは確かめない
        continue;
      }
      if (!await databaseExists(master, c.databaseName) || !await hasTables(c.databaseName)) {
        missing.push(c);
      }
    }

    return {
      state: missing.length === 0 && companies.length > 0 ? 'ready' : 'partial',
      companies,
      missing,
    };
  } finally {
    await master.close();
  }
}

/*============================================================
 * 作成
 *==========================================================*/

async function createAll(force) {
  const master = await connect('master');

  try {
    step('統制データベース');

    const exists = await databaseExists(master, config.controlDatabase);
    if (exists && !force) {
      ok(`${config.controlDatabase} は既にあります。`);
    } else {
      if (exists) warn(`${config.controlDatabase} を作り直します。`);
      await runScript(master, '00_control.sql');
      ok(`${config.controlDatabase} を作成しました。`);
    }
  } finally {
    await master.close();
  }

  const companies = await listCompanies();
  if (companies.length === 0) {
    ng('統制データベースに会社が登録されていません。');
    return false;
  }

  step(`会社ごとのデータベース (${companies.length} 社)`);

  let failed = 0;

  for (const c of companies) {
    if (c.serverName && c.serverName !== config.sqlServer) {
      warn(`${c.companyCode} ${c.companyName} は別のサーバー (${c.serverName}) です。飛ばします。`);
      continue;
    }

    console.log('');
    console.log(`  ${c.companyCode} ${c.companyName} → ${c.databaseName}`);

    const m = await connect('master');
    try {
      const already = await databaseExists(m, c.databaseName) && await hasTables(c.databaseName);
      if (already && !force) {
        ok('既にあります。');
        continue;
      }

      for (const fileName of COMPANY_SCRIPTS) {
        await runScript(m, fileName, c.databaseName);
      }
      ok('作成しました。');
    } catch (e) {
      ng(e.message);
      failed++;
    } finally {
      await m.close();
    }
  }

  return failed === 0;
}

/*============================================================
 * 入口
 *==========================================================*/

async function main() {
  const args = process.argv.slice(2);
  const statusOnly = args.includes('--status');
  const force = args.includes('--force');

  title('データベースの作成');
  info(`接続先 : ${config.sqlServer}`);
  info(`統制   : ${config.controlDatabase}`);
  info(`スクリプト : ${scriptDir}`);

  const state = await inspect();

  if (state.state === 'offline') {
    step('接続の確認');
    ng('SQL Server へ接続できません。');
    info(state.message);
    console.log('');
    info('確認すること :');
    info('  1. SQL Server が起動しているか');
    info('  2. ODBC Driver 18 for SQL Server が入っているか');
    info(`  3. config.json の sqlServer が正しいか (今は ${config.sqlServer})`);
    return 2;
  }

  if (statusOnly) {
    step('状態');

    if (state.state === 'missing') {
      warn('まだ作られていません。');
      return 3;
    }

    for (const c of state.companies) {
      const bad = state.missing.some((m) => m.companyCode === c.companyCode);
      console.log(`  ${bad ? 'NG  ' : 'OK  '} ${c.companyCode} ${c.companyName} → ${c.databaseName}`);
    }

    if (state.state === 'ready') {
      ok('すべて揃っています。');
      return 0;
    }

    warn(`${state.missing.length} 社のデータベースがありません。`);
    return 3;
  }

  if (state.state === 'ready' && !force) {
    step('状態');
    ok('データベースは既に揃っています。作り直すときは --force を付けてください。');
    return 0;
  }

  const success = await createAll(force);

  step('結果');
  if (!success) {
    ng('作成できなかったデータベースがあります。');
    return 1;
  }

  ok('データベースの準備ができました。');
  info('デモデータは入っていません。');
  info('利用者・勘定科目などのマスタは 02_master_seed.sql の内容が入っています。');
  return 0;
}

main()
  .then((code) => { process.exitCode = code; })
  .catch((e) => {
    console.error('');
    console.error(`[エラー] ${e.message}`);
    process.exitCode = 1;
  });
