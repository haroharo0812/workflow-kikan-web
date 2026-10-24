/**
 * 分析用データのコピー。C# 版の BiExportService に対応する。
 *
 * 集計を本番のデータベースで回すと、業務の入力と取り合いになる。
 * そこで、分析に要るテーブルとビューを別のインスタンス
 * (または同じインスタンスの別のデータベース) へ写してから集計する。
 *
 *   コピー先を設定から読む → 無ければデータベースを作る
 *     → 対象ごとに、テーブルを作り直して流し込む
 *     → 何をいつ何行写したかを記録する
 *
 * コピー先は「作り直してよい」前提で扱う。書き戻しはしない。
 *
 * C# 版は SqlBulkCopy を使うが、こちらは ODBC のため
 * 複数行 INSERT をまとめて送る。行数が多いと遅くなるので、
 * 1 回に送る行数は BATCH_ROWS で抑えている。
 */

import odbc from 'odbc';
import { toOdbcServer } from '../db/server-address.js';
import { dateTime, int, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';

/**
 * 1 回の INSERT にまとめる行数の上限。
 * SQL Server の複数行 VALUES は 1,000 行までで、
 * パラメーターは 1 文につき 2,100 個までのため、列数からも絞る。
 */
const MAX_ROWS_PER_INSERT = 1000;
const MAX_PARAMS_PER_INSERT = 2000;

function batchRows(columnCount) {
  return Math.max(1, Math.min(MAX_ROWS_PER_INSERT,
    Math.floor(MAX_PARAMS_PER_INSERT / Math.max(1, columnCount))));
}

export class BiExportService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  /*============================================================
   * 設定
   *==========================================================*/

  async loadTarget() {
    const c = await this.master.loadConfig();

    const get = (key, fallback) => {
      const v = String(c[key] ?? '').trim();
      return v || fallback;
    };

    const tables = get(Codes.CfgBiTargetTables, '')
      .split(',').map((s) => s.trim()).filter(Boolean);

    const auth = get(Codes.CfgBiTargetAuth, 'INTEGRATED');

    return {
      server: get(Codes.CfgBiTargetServer, '.\\SQLEXPRESS'),
      database: get(Codes.CfgBiTargetDatabase, 'ExpenseAccountingBiDb'),
      auth,
      isIntegrated: auth.toUpperCase() !== 'SQL',
      userId: str(c[Codes.CfgBiTargetUser]),
      // パスワードは画面へ返さない
      hasPassword: !!String(c[Codes.CfgBiTargetPassword] ?? '').trim(),
      tables,
      description: `${get(Codes.CfgBiTargetServer, '.\\SQLEXPRESS')} / `
        + `${get(Codes.CfgBiTargetDatabase, 'ExpenseAccountingBiDb')} `
        + `(${auth.toUpperCase() !== 'SQL' ? 'Windows 認証' : 'SQL Server 認証'})`,
    };
  }

  /** 接続に使う内部用の設定 (パスワードを含むので画面へは返さない)。 */
  async #secret() {
    const c = await this.master.loadConfig();
    const t = await this.loadTarget();
    return { ...t, password: str(c[Codes.CfgBiTargetPassword]) };
  }

  /** コピー先につながるかを確かめる。画面の「接続を確認」で使う。 */
  async testConnection() {
    const target = await this.#secret();

    try {
      // データベースがまだ無くても確かめられるよう master へつなぐ
      const con = await odbc.connect(destConnectionString(target, 'master'));
      try {
        const rows = await con.query('SELECT @@VERSION AS V;');
        const firstLine = String(rows[0]?.V ?? '').split('\n')[0].trim();
        const exists = await databaseExists(con, target.database);

        return {
          ok: true,
          message: `接続できました。\n${firstLine}\n\nコピー先のデータベース : `
            + (exists ? '既にあります' : 'まだありません (コピー時に作成します)'),
        };
      } finally {
        await con.close();
      }
    } catch (e) {
      return { ok: false, message: `接続できませんでした。\n\n${e.message}` };
    }
  }

  /*============================================================
   * コピー
   *==========================================================*/

  /**
   * 設定した対象をコピー先へ写す。
   * 会計年度を指定すると、年度の列を持つ対象だけその年度に絞る。
   */
  async exportData(actor, fiscalYear = null) {
    requirePermission(actor);

    const target = await this.#secret();

    if (target.tables.length === 0) {
      throw new BusinessError(
        'コピーする対象が設定されていません。システム設定の BI_TARGET_TABLES を確認してください。');
    }

    if (target.database.toLowerCase() === String(this.db.database).toLowerCase()
      && await this.#isSameServer(target.server)) {
      throw new BusinessError('コピー先が業務用のデータベースと同じです。別のデータベースを指定してください。');
    }

    const snapshotId = int(await this.db.scalar(`
INSERT INTO dbo.t_bi_snapshot (TargetServer, TargetDatabase, FiscalYear, CreatedByUserId)
OUTPUT INSERTED.SnapshotId
VALUES (@Server, @Db, @Year, @User);`, {
      Server: target.server, Db: target.database,
      Year: fiscalYear ?? null, User: actor.userId,
    }));

    let totalRows = 0;
    let tableCount = 0;

    try {
      await ensureDatabase(target);

      const dest = await odbc.connect(destConnectionString(target));
      try {
        for (const name of target.tables) {
          const started = Date.now();
          try {
            const rows = await this.#copyOne(dest, name, fiscalYear);
            await this.#recordTable(snapshotId, name, rows, Date.now() - started, null);
            totalRows += rows;
            tableCount++;
          } catch (e) {
            // 1 つ失敗しても残りは続ける。何が落ちたかは記録に残す
            await this.#recordTable(snapshotId, name, 0, Date.now() - started, e.message);
          }
        }
      } finally {
        await dest.close();
      }

      const failed = int(await this.db.scalar(`
SELECT COUNT(*) FROM dbo.t_bi_snapshot_table
WHERE SnapshotId = @Id AND ErrorMessage IS NOT NULL;`, { Id: snapshotId }));

      await this.#finish(snapshotId, failed === 0 ? Codes.SnapSuccess : Codes.SnapFailed,
        tableCount, totalRows, failed === 0 ? null : `${failed} 件の対象でエラーが発生しました。`);

      await this.audit.log(actor, 'BI_EXPORT', 'BI', String(snapshotId),
        `${target.server}/${target.database} ${tableCount}件 ${totalRows.toLocaleString('ja-JP')}行`);
    } catch (e) {
      await this.#finish(snapshotId, Codes.SnapFailed, tableCount, totalRows, e.message);
      throw new BusinessError(`コピーに失敗しました。\n\n${e.message}`);
    }

    return this.getSnapshot(snapshotId);
  }

  /**
   * 対象を 1 つコピーする。
   * コピー先は毎回作り直すので、業務側で列が増えても写した先に持ち越さない。
   */
  async #copyOne(dest, sourceName, fiscalYear) {
    if (!isSafeName(sourceName)) {
      throw new BusinessError(`コピー対象の名前が不正です : ${sourceName}`);
    }

    // 対象が業務側に実在するか (テーブルでもビューでもよい)
    const exists = int(await this.db.scalar(`
SELECT COUNT(*) FROM sys.objects
WHERE name = @Name AND type IN ('U', 'V') AND SCHEMA_NAME(schema_id) = 'dbo';`,
      { Name: sourceName }));

    if (exists === 0) throw new BusinessError(`${sourceName} は業務側に存在しません。`);

    const columns = await this.#columnsOf(sourceName);
    if (columns.length === 0) throw new BusinessError(`${sourceName} の列を読めませんでした。`);

    const hasYear = columns.some((c) => c.name === 'FiscalYear');
    const where = fiscalYear !== null && fiscalYear !== undefined && hasYear
      ? ' WHERE FiscalYear = @Year' : '';

    const rows = await this.db.query(
      `SELECT * FROM dbo.[${sourceName}]${where};`,
      where ? { Year: int(fiscalYear) } : {});

    // コピー先を作り直す
    await dest.query(
      `IF OBJECT_ID(N'dbo.[${sourceName}]', 'U') IS NOT NULL DROP TABLE dbo.[${sourceName}];`);
    await dest.query(buildCreateTable(sourceName, columns));

    if (rows.length === 0) return 0;

    const names = columns.map((c) => c.name);
    const columnList = names.map((n) => `[${n.replace(/]/g, ']]')}]`).join(', ');
    const placeholders = `(${names.map(() => '?').join(', ')})`;

    const size = batchRows(names.length);

    let copied = 0;
    for (let i = 0; i < rows.length; i += size) {
      const chunk = rows.slice(i, i + size);
      const values = [];

      for (const r of chunk) {
        for (const n of names) values.push(toParam(r[n]));
      }

      await dest.query(
        `INSERT INTO dbo.[${sourceName}] (${columnList}) VALUES `
        + chunk.map(() => placeholders).join(', ') + ';',
        values);

      copied += chunk.length;
    }

    return copied;
  }

  /** 業務側の列定義を読む。コピー先の型をそのまま合わせるために使う。 */
  async #columnsOf(objectName) {
    const rows = await this.db.query(`
SELECT c.name AS ColumnName, t.name AS TypeName, c.max_length AS MaxLength,
       c.precision AS Prec, c.scale AS Scale, c.column_id AS Ordinal
FROM sys.columns c
INNER JOIN sys.types t ON t.user_type_id = c.user_type_id
WHERE c.object_id = OBJECT_ID('dbo.' + @Name)
ORDER BY c.column_id;`, { Name: objectName });

    return rows.map((r) => ({
      name: text(r.ColumnName),
      type: text(r.TypeName).toLowerCase(),
      maxLength: int(r.MaxLength),
      precision: int(r.Prec),
      scale: int(r.Scale),
    }));
  }

  async #recordTable(snapshotId, name, rows, elapsedMs, error) {
    await this.db.execute(`
INSERT INTO dbo.t_bi_snapshot_table (SnapshotId, TableName, RowCountCopied, ElapsedMs, ErrorMessage)
VALUES (@Id, @Name, @Rows, @Ms, @Error);`, {
      Id: snapshotId, Name: name, Rows: rows, Ms: Math.round(elapsedMs),
      Error: error ? String(error).slice(0, 1000) : null,
    });
  }

  async #finish(snapshotId, status, tableCount, rows, error) {
    await this.db.execute(`
UPDATE dbo.t_bi_snapshot
SET FinishedAt = SYSDATETIME(), Status = @Status, TableCount = @Tables,
    RowCountTotal = @Rows, ErrorMessage = @Error
WHERE SnapshotId = @Id;`, {
      Id: snapshotId, Status: status, Tables: tableCount, Rows: rows,
      Error: error ? String(error).slice(0, 1000) : null,
    });
  }

  /** コピー先が業務用と同じサーバーかどうか (書式の揺れを吸収する)。 */
  async #isSameServer(server) {
    const current = String(await this.db.scalar('SELECT @@SERVERNAME AS N;') ?? '');
    const machine = process.env.COMPUTERNAME ?? '';

    const normalize = (s) => String(s)
      .replace(/\(local\)/gi, machine)
      .replace(/^\./, machine)
      .trim().toUpperCase();

    return normalize(current) === normalize(server);
  }

  /*============================================================
   * 実行履歴
   *==========================================================*/

  async listSnapshots(limit = 50) {
    const top = Math.min(500, Math.max(1, Number(limit) || 50));

    const rows = await this.db.query(`
SELECT TOP ${top}
       s.SnapshotId, s.StartedAt, s.FinishedAt, s.TargetServer, s.TargetDatabase,
       s.FiscalYear, s.TableCount, s.RowCountTotal, s.Status, s.ErrorMessage,
       s.CreatedByUserId, u.UserName AS CreatedByName
FROM dbo.t_bi_snapshot s
INNER JOIN dbo.m_user u ON u.UserId = s.CreatedByUserId
ORDER BY s.SnapshotId DESC;`);

    return rows.map(shapeSnapshot);
  }

  async getSnapshot(snapshotId) {
    const row = await this.db.first(`
SELECT s.SnapshotId, s.StartedAt, s.FinishedAt, s.TargetServer, s.TargetDatabase,
       s.FiscalYear, s.TableCount, s.RowCountTotal, s.Status, s.ErrorMessage,
       s.CreatedByUserId, u.UserName AS CreatedByName
FROM dbo.t_bi_snapshot s
INNER JOIN dbo.m_user u ON u.UserId = s.CreatedByUserId
WHERE s.SnapshotId = @Id;`, { Id: snapshotId });

    if (!row) return null;

    const s = shapeSnapshot(row);

    const tables = await this.db.query(`
SELECT SnapshotTableId, SnapshotId, TableName, RowCountCopied, ElapsedMs, ErrorMessage
FROM dbo.t_bi_snapshot_table
WHERE SnapshotId = @Id
ORDER BY SnapshotTableId;`, { Id: snapshotId });

    s.tables = tables.map((r) => {
      const errorMessage = str(r.ErrorMessage);
      const rowCount = num(r.RowCountCopied);
      return {
        snapshotTableId: int(r.SnapshotTableId),
        snapshotId: int(r.SnapshotId),
        tableName: text(r.TableName),
        rowCountCopied: rowCount,
        elapsedMs: int(r.ElapsedMs),
        errorMessage,
        isSuccess: errorMessage === null,
        resultText: errorMessage === null ? `${rowCount.toLocaleString('ja-JP')} 行` : '失敗',
      };
    });

    return s;
  }
}

/*============================================================
 * コピー先への接続
 *==========================================================*/

function destConnectionString(target, database = null) {
  const auth = target.isIntegrated
    ? 'Trusted_Connection=yes'
    : `Uid=${target.userId ?? ''};Pwd=${target.password ?? ''}`;

  return [
    'Driver={ODBC Driver 18 for SQL Server}',
    `Server=${toOdbcServer(target.server)}`,
    `Database=${database ?? target.database}`,
    auth,
    'Encrypt=no',
    'TrustServerCertificate=yes',
  ].join(';') + ';';
}

async function databaseExists(masterConnection, database) {
  const rows = await masterConnection.query(
    'SELECT COUNT(*) AS N FROM sys.databases WHERE name = ?;', [database]);
  return int(rows[0]?.N) > 0;
}

/** コピー先のデータベースが無ければ作る。 */
async function ensureDatabase(target) {
  const con = await odbc.connect(destConnectionString(target, 'master'));
  try {
    if (await databaseExists(con, target.database)) return;

    // データベース名は識別子なのでパラメーターにできない。角かっこで囲み、閉じかっこをエスケープする
    const safe = target.database.replace(/]/g, ']]');
    await con.query(`CREATE DATABASE [${safe}];`);

    // SQL Server Express は新しい DB を AUTO_CLOSE ON で作るので、作った直後に OFF にする（使うたびに開き直して遅くなるのを防ぐ）
    await con.query(`ALTER DATABASE [${safe}] SET AUTO_CLOSE OFF;`);
  } finally {
    await con.close();
  }
}

/*============================================================
 * 型とテーブル定義
 *==========================================================*/

/** 業務側の列定義から、コピー先のテーブル定義を組み立てる。 */
function buildCreateTable(tableName, columns) {
  const defs = columns.map((c) => `    [${c.name.replace(/]/g, ']]')}] ${sqlTypeOf(c)} NULL`);
  return `CREATE TABLE dbo.[${tableName}] (\n${defs.join(',\n')}\n);`;
}

/** 業務側の型を、コピー先で使える型にそろえる。 */
function sqlTypeOf(c) {
  switch (c.type) {
    case 'nvarchar':
    case 'nchar': {
      // max_length はバイト数なので 2 で割る。-1 は MAX
      const len = c.maxLength < 0 ? 'MAX' : Math.max(1, Math.floor(c.maxLength / 2));
      return `NVARCHAR(${len})`;
    }
    case 'varchar':
    case 'char':
    case 'text':
      return `NVARCHAR(${c.maxLength < 0 || c.type === 'text' ? 'MAX' : Math.max(1, c.maxLength)})`;

    case 'decimal':
    case 'numeric':
    case 'money':
    case 'smallmoney':
      return `DECIMAL(${c.precision || 18},${c.scale || 4})`;

    case 'int': return 'INT';
    case 'bigint': return 'BIGINT';
    case 'smallint': return 'SMALLINT';
    case 'tinyint': return 'TINYINT';
    case 'bit': return 'BIT';
    case 'float': return 'FLOAT';
    case 'real': return 'REAL';

    case 'date': return 'DATE';
    case 'time': return 'TIME(0)';
    case 'datetime':
    case 'smalldatetime':
    case 'datetime2': return 'DATETIME2(0)';
    case 'datetimeoffset': return 'DATETIMEOFFSET(0)';

    case 'uniqueidentifier': return 'UNIQUEIDENTIFIER';

    // ROWVERSION は書き込めないので、ただのバイト列として写す
    case 'timestamp':
    case 'rowversion': return 'VARBINARY(8)';

    case 'binary':
    case 'varbinary':
    case 'image':
      return 'VARBINARY(MAX)';

    default: return 'NVARCHAR(MAX)';
  }
}

/** 読んだ値を、そのままコピー先へ渡せる形にする。 */
function toParam(v) {
  if (v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}

/** 対象名に使えるのは英数字とアンダースコアだけ。SQL を組み立てる前に弾く。 */
function isSafeName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 128
    && /^[A-Za-z0-9_]+$/.test(name);
}

function shapeSnapshot(r) {
  const status = text(r.Status);
  const startedAt = dateTime(r.StartedAt);
  const finishedAt = dateTime(r.FinishedAt);

  const elapsedMs = finishedAt
    ? new Date(finishedAt).getTime() - new Date(startedAt).getTime() : null;

  return {
    snapshotId: int(r.SnapshotId),
    startedAt,
    finishedAt,
    targetServer: text(r.TargetServer),
    targetDatabase: text(r.TargetDatabase),
    targetText: `${text(r.TargetServer)} / ${text(r.TargetDatabase)}`,
    fiscalYear: r.FiscalYear === null || r.FiscalYear === undefined ? null : int(r.FiscalYear),
    tableCount: int(r.TableCount),
    rowCountTotal: num(r.RowCountTotal),
    status,
    statusName: Codes.SnapshotStatusName(status),
    isSuccess: status === Codes.SnapSuccess,
    elapsedText: elapsedMs === null ? '実行中' : `${(elapsedMs / 1000).toFixed(1)} 秒`,
    errorMessage: str(r.ErrorMessage),
    createdByUserId: int(r.CreatedByUserId),
    createdByName: str(r.CreatedByName),
    tables: [],
  };
}

/** コピーは経理・システム管理者だけが実行できる。 */
export function requirePermission(actor) {
  if (canRunExport(actor)) return;
  throw new BusinessError('分析用データのコピーは経理・システム管理者だけが実行できます。');
}

export function canRunExport(actor) {
  return [Codes.RoleAccounting, Codes.RoleAdmin].includes(actor.roleCode);
}
