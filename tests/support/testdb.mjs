/**
 * 自動テスト用のデータベース (本番の複製)。
 *
 * 本番 (ExpenseAccountingDb・子会社 3 社・統制 DB) をバックアップから複製し、
 * 統制 DB の会社一覧を複製の名前に書き換える。サーバーはこの複製を向く設定ファイルで起動する。
 * C# 版・Java 版と同じデータを共有しているので、テストで本番を書き換えないため。
 *
 *   node tests/support/testdb.mjs create <名前>   … 複製を作り、tmp/config-<名前>.json を書く
 *   node tests/support/testdb.mjs drop <名前>     … 複製を消す
 *
 * 名前の例: ExpenseAccountingDb_WebTest_G1a
 *   本体 <名前> / 子会社 <名前>_C002 _C003 _D004 / 統制 <名前>_Ctl
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { Db, closeAllPools } from '../../server/src/db/database.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, '..', '..');

export const SQL_SERVER = '.\\SQLEXPRESS';
const PRODUCTION = 'ExpenseAccountingDb';
const CONTROL = 'ExpenseAccountingCtlDb';
const COMPANIES = [
  ['ExpenseAccountingDb_C002', '_C002'],
  ['ExpenseAccountingDb_C003', '_C003'],
  ['ExpenseAccountingDb_Db_004', '_D004'],
];


/**
 * sqlcmd で SQL を流す (BACKUP / RESTORE は ODBC 経由だと進み具合の通知の途中で打ち切られるため)。
 * 結果は列を | で区切った行の配列。
 */
function sqlcmd(sql) {
  const out = execFileSync('sqlcmd', ['-S', SQL_SERVER, '-E', '-b', '-h', '-1', '-W', '-s', '|', '-Q', `SET NOCOUNT ON; ${sql}`],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
}

function copy(source, target) {
  const [dir] = sqlcmd("SELECT CAST(SERVERPROPERTY('InstanceDefaultBackupPath') AS NVARCHAR(4000));");
  const [data] = sqlcmd("SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS NVARCHAR(4000));");
  const file = path.win32.join(dir, `kikan_web_${target}.bak`);
  const lit = `N'${file.replace(/'/g, "''")}'`;
  sqlcmd(`BACKUP DATABASE [${source}] TO DISK = ${lit} WITH COPY_ONLY, INIT, FORMAT;`);
  sqlcmd(`IF DB_ID(N'${target}') IS NOT NULL BEGIN ALTER DATABASE [${target}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${target}]; END`);
  const files = sqlcmd(`RESTORE FILELISTONLY FROM DISK = ${lit};`)
    .map((l) => l.split('|')).filter((c) => c.length > 3 && (c[2] === 'D' || c[2] === 'L'));
  const moves = files.map((c, i) =>
    `MOVE N'${c[0].replace(/'/g, "''")}' TO N'${path.win32.join(data, target + (c[2] === 'L' ? `_log${i}.ldf` : `_${i}.mdf`))}'`).join(', ');
  sqlcmd(`RESTORE DATABASE [${target}] FROM DISK = ${lit} WITH REPLACE, ${moves};`);

  // 復元した DB は元の DB の設定を引き継ぐ（AUTO_CLOSE ON の頃のバックアップなら ON のまま）ので、OFF にし直す
  sqlcmd(`ALTER DATABASE [${target}] SET AUTO_CLOSE OFF;`);
}

/** 複製を作り、サーバー用の設定ファイルを書いてそのパスを返す。 */
export async function createCopies(name) {
  copy(PRODUCTION, name);
  for (const [src, suffix] of COMPANIES) {
    if (sqlcmd(`SELECT ISNULL(CAST(DB_ID(N'${src}') AS NVARCHAR(10)), N'-');`)[0] === '-') continue;
    copy(src, name + suffix);
  }
  copy(CONTROL, name + '_Ctl');

  const ctl = new Db(SQL_SERVER, name + '_Ctl');
  await ctl.execute('UPDATE dbo.m_company SET DatabaseName = @D WHERE DatabaseName = @S;', { D: name, S: PRODUCTION });
  for (const [src, suffix] of COMPANIES)
    await ctl.execute('UPDATE dbo.m_company SET DatabaseName = @D WHERE DatabaseName = @S;', { D: name + suffix, S: src });
  await closeAllPools();
  return writeConfig(name);
}

/** 複製を向くサーバーの設定ファイル (tmp/config-<名前>.json)。Entra ID は使わない。 */
export function writeConfig(name) {
  const dir = path.join(repoRoot, 'tmp');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `config-${name}.json`);
  fs.writeFileSync(file, JSON.stringify({
    sqlServer: SQL_SERVER,
    controlDatabase: name + '_Ctl',
    ediPollMinutes: 0,
    receiptFolder: path.join(dir, `receipts-${name}`),
    exportFolder: path.join(dir, `export-${name}`),
    entraId: { enabled: false },
  }, null, 2));
  return file;
}

/** 複製を消す。 */
export async function dropCopies(name) {
  await closeAllPools();
  for (const n of [name, name + '_Ctl', ...COMPANIES.map(([, s]) => name + s)]) {
    sqlcmd(`IF DB_ID(N'${n}') IS NOT NULL BEGIN ALTER DATABASE [${n}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${n}]; END`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, name] = process.argv.slice(2);
  if (!name || !/^ExpenseAccountingDb_\w+$/.test(name)) {
    console.error('使い方: node tests/support/testdb.mjs create|drop ExpenseAccountingDb_WebTest_<班名>');
    process.exit(9);
  }
  if (cmd === 'create') console.log(await createCopies(name));
  else if (cmd === 'drop') { await dropCopies(name); console.log('消しました'); }
  else { console.error('create か drop を指定してください'); process.exit(9); }
}
