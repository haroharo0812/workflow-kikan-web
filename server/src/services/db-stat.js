/**
 * データベースの負荷と使用状況。C# 版の DbStatService に対応する。
 *
 * 見るもの
 *   ・テーブルごとの行数と大きさ  … sys.tables / sys.partitions / sys.allocation_units
 *   ・テーブルごとの読み書き回数  … sys.dm_db_index_usage_stats
 *   ・索引の断片化                … sys.dm_db_index_physical_stats (任意)
 *   ・ファイルの大きさと空き      … sys.database_files
 *
 * 画面には<b>機能名</b>で出す。テーブル名を並べても、
 * どの業務が重いのかが読み取れないため。対応は lib/table-catalog.js が持つ。
 *
 * 読み書きの回数は<b>データベースが開いてからの累計</b>であって、
 * 導入してからの累計ではない。AUTO_CLOSE が有効だと、
 * 最後の接続が切れた時点で 0 に戻る。
 * だから「記録を取って差を見る」形にしてある (t_db_snapshot)。
 */

import { bool, dateTime, int, num, str, text as textOf } from '../db/values.js';
import { BusinessError } from '../lib/errors.js';
import { nextNo } from './numbering.js';
import { findTable, findCommon, isCommon } from '../lib/table-catalog.js';

/*============================================================
 * コード値
 *==========================================================*/

export const TakenManual = 'MANUAL';
export const TakenAuto = 'AUTO';

export function takenByName(value) {
  return value === TakenAuto ? '自動' : '手動';
}

/*============================================================
 * 大きさの書き方
 *
 * 「524288 KB」と出しても大きさが掴めないので、桁に応じて単位を変える。
 * C# 版の SizeText と同じ規則にしてあり、テストで突き合わせている。
 *==========================================================*/

export function sizeText(kb) {
  const n = Number(kb) || 0;
  if (n <= 0) return '0 KB';
  if (n < 1024) return `${n.toLocaleString('en-US')} KB`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024).toFixed(2)} GB`;
}

/** 増減を符号つきで。減ったものは会計の慣行に合わせて △ で出す。 */
export function deltaText(kb) {
  const n = Number(kb) || 0;
  if (n === 0) return '±0';
  return (n > 0 ? '+' : '△') + sizeText(Math.abs(n));
}

/*============================================================
 * 読み書きの差
 *==========================================================*/

/**
 * 累計の差。後が前より小さければ、途中で 0 に戻ったとみなす。
 * 「減った」と見せるより、後の値をそのまま期間中の量として出す。
 */
export function delta(before, after) {
  const b = Number(before) || 0;
  const a = Number(after) || 0;
  return a >= b ? { value: a - b, reset: false } : { value: a, reset: true };
}

/*============================================================
 * SQL
 *==========================================================*/

const SIZE_SQL = `
SELECT t.name AS TableName,
       SUM(CASE WHEN p.index_id IN (0, 1) THEN p.rows ELSE 0 END)        AS RowCnt,
       SUM(CASE WHEN p.index_id IN (0, 1) THEN a.used_pages ELSE 0 END)  AS DataPages,
       SUM(CASE WHEN p.index_id NOT IN (0, 1) THEN a.used_pages ELSE 0 END) AS IndexPages,
       SUM(a.total_pages)                                                AS TotalPages,
       COUNT(DISTINCT CASE WHEN i.index_id > 0 THEN i.index_id END)      AS IndexCount
  FROM sys.tables t
  JOIN sys.indexes i      ON i.object_id = t.object_id
  JOIN sys.partitions p   ON p.object_id = i.object_id AND p.index_id = i.index_id
  JOIN sys.allocation_units a ON a.container_id = p.partition_id
 WHERE t.is_ms_shipped = 0
 GROUP BY t.name;`;

const USAGE_SQL = `
SELECT OBJECT_NAME(s.object_id) AS TableName,
       SUM(CAST(s.user_seeks AS bigint) + s.user_scans + s.user_lookups) AS Reads,
       SUM(CAST(s.user_updates AS bigint))                               AS Writes,
       MAX(x.LastAt)                                                     AS LastAccessAt
  FROM sys.dm_db_index_usage_stats s
 CROSS APPLY (SELECT MAX(v) AS LastAt FROM (VALUES
        (s.last_user_seek), (s.last_user_scan), (s.last_user_lookup), (s.last_user_update)) AS t(v)) x
 WHERE s.database_id = DB_ID()
 GROUP BY s.object_id;`;

const SNAPSHOT_SELECT = `
SELECT s.SnapshotId, s.SnapshotNo, s.TakenAt, s.DatabaseName, s.TakenBy,
       s.DataSizeKb, s.DataUsedKb, s.LogSizeKb, s.LogUsedKb, s.DataFileCount,
       s.TableCount, s.TotalRows, s.TotalKb,
       s.TotalReads, s.TotalWrites, s.StatsSinceAt, s.StatsAvailable,
       s.Note, s.TakenByUserId, u.UserName AS TakenByUserName
  FROM dbo.t_db_snapshot s
  LEFT JOIN dbo.m_user u ON u.UserId = s.TakenByUserId `;

/*============================================================
 * 行 → 画面の形
 *==========================================================*/

function mapSnapshot(r) {
  const dataSize = num(r.DataSizeKb);
  const dataUsed = num(r.DataUsedKb);
  const logSize = num(r.LogSizeKb);
  const logUsed = num(r.LogUsedKb);

  return {
    snapshotId: int(r.SnapshotId),
    snapshotNo: textOf(r.SnapshotNo),
    takenAt: dateTime(r.TakenAt),
    databaseName: textOf(r.DatabaseName),
    takenBy: textOf(r.TakenBy),
    takenByName: takenByName(textOf(r.TakenBy)),

    dataSizeKb: dataSize,
    dataUsedKb: dataUsed,
    logSizeKb: logSize,
    logUsedKb: logUsed,
    dataFileCount: int(r.DataFileCount),
    dataFreeKb: Math.max(0, dataSize - dataUsed),
    fileSizeKb: dataSize + logSize,
    dataUsedPercent: dataSize > 0 ? Math.round((dataUsed * 1000) / dataSize) / 10 : 0,
    logUsedPercent: logSize > 0 ? Math.round((logUsed * 1000) / logSize) / 10 : 0,

    tableCount: int(r.TableCount),
    totalRows: num(r.TotalRows),
    totalKb: num(r.TotalKb),

    totalReads: num(r.TotalReads),
    totalWrites: num(r.TotalWrites),
    statsSinceAt: dateTime(r.StatsSinceAt),
    statsAvailable: bool(r.StatsAvailable),

    note: str(r.Note),
    takenByUserId: r.TakenByUserId === null ? null : int(r.TakenByUserId),
    takenByUserName: str(r.TakenByUserName),
  };
}

function mapSnapshotTable(r) {
  return {
    snapshotId: int(r.SnapshotId),
    tableName: textOf(r.TableName),
    rowCount: num(r.RowCnt),
    dataKb: num(r.DataKb),
    indexKb: num(r.IndexKb),
    totalKb: num(r.TotalKb),
    reads: num(r.Reads),
    writes: num(r.Writes),
    lastAccessAt: dateTime(r.LastAccessAt),
  };
}

/*============================================================
 * 本体
 *==========================================================*/

export class DbStatService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  #requireAdmin(actor) {
    if (actor?.roleCode !== 'ADMIN') {
      throw new BusinessError('この操作はシステム管理者だけが行えます。');
    }
  }

  async #configInt(key, fallback) {
    const value = await this.master.getConfig(key);
    const n = Number(value);
    return Number.isFinite(n) && String(value ?? '').trim() !== '' ? n : fallback;
  }

  async thresholds() {
    return {
      warnRows: await this.#configInt('DBSTAT_WARN_ROWS', 1000000),
      warnKb: await this.#configInt('DBSTAT_WARN_KB', 512000),
      warnFragment: await this.#configInt('DBSTAT_WARN_FRAG', 30),
      fragmentMinPages: await this.#configInt('DBSTAT_FRAG_MIN_PAGES', 64),
      keepMonths: await this.#configInt('DBSTAT_KEEP_MONTHS', 24),
    };
  }

  /*----------------------------------------------------------
   * いまの負荷
   *--------------------------------------------------------*/

  /**
   * いまの負荷を読む。
   * withFragment を立てると索引の断片化も調べる (そのぶん時間がかかる)。
   */
  async load(withFragment = false) {
    const result = {
      databaseName: textOf(await this.db.scalar('SELECT DB_NAME() AS Name;')),
      fragmentChecked: !!withFragment,
      statsAvailable: false,
      statsNote: null,
      statsSinceAt: null,
      autoClose: false,
      tables: [],
      features: [],
    };

    /*--- 1. 大きさ ---*/
    const tables = (await this.db.query(SIZE_SQL)).map((r) => ({
      tableName: textOf(r.TableName),
      rowCount: num(r.RowCnt),
      dataKb: num(r.DataPages) * 8,
      indexKb: num(r.IndexPages) * 8,
      totalKb: num(r.TotalPages) * 8,
      indexCount: int(r.IndexCount),
      reads: 0,
      writes: 0,
      lastAccessAt: null,
      maxFragmentPercent: null,
    }));

    /*--- 2. 読み書き。権限が無ければここで諦める ---*/
    const usage = new Map();
    try {
      for (const r of await this.db.query(USAGE_SQL)) {
        const name = str(r.TableName);
        if (!name) continue;
        usage.set(name.toLowerCase(), {
          reads: num(r.Reads),
          writes: num(r.Writes),
          last: dateTime(r.LastAccessAt),
        });
      }
      result.statsAvailable = true;
    } catch (e) {
      /* VIEW DATABASE STATE が無いと読めない。
         大きさは読めているので、そこだけ出して理由を添える */
      result.statsAvailable = false;
      result.statsNote = '読み書きの回数を読めませんでした。'
        + 'データベースに対する VIEW DATABASE STATE の権限が要ります。'
        + ` (${e.message})`;
    }

    /*--- 3. いつからの数字か ---*/
    result.statsSinceAt = await this.#statsSince();
    result.autoClose = await this.#isAutoClose();

    if (result.statsAvailable && result.autoClose && !result.statsNote) {
      result.statsNote = 'このデータベースは AUTO_CLOSE が有効です。'
        + '最後の接続が切れると読み書きの回数は 0 に戻るため、'
        + '長い期間の傾向は「使用状況の記録」で見てください。';
    }

    /*--- 4. 断片化 (任意) ---*/
    const { fragmentMinPages } = await this.thresholds();
    const fragment = withFragment ? await this.#fragmentation(fragmentMinPages) : new Map();

    /*--- 5. 機能を結びつける ---*/
    const features = await this.#featureNames();

    for (const t of tables) {
      const u = usage.get(t.tableName.toLowerCase());
      if (u) {
        t.reads = u.reads;
        t.writes = u.writes;
        t.lastAccessAt = u.last;
      }

      const f = fragment.get(t.tableName.toLowerCase());
      if (f !== undefined) t.maxFragmentPercent = f;

      const info = findTable(t.tableName);
      t.featureKey = info?.featureKey ?? '';
      t.role = info?.role ?? '';

      if (!info) {
        /* 対応表に載っていないテーブル。スキーマを足して書き忘れるとここに出る。
           隠さずに、そうと分かる形で出す */
        t.featureName = '(未分類)';
        t.categoryName = '未分類';
      } else if (features.has(info.featureKey)) {
        const hit = features.get(info.featureKey);
        t.featureName = hit.name;
        t.categoryName = hit.category;
      } else {
        const common = findCommon(info.featureKey);
        t.featureName = common?.name ?? info.featureKey;
        t.categoryName = common?.category ?? 'その他';
      }

      t.bytesPerRow = t.rowCount > 0 ? Math.floor((t.totalKb * 1024) / t.rowCount) : 0;
      t.access = t.reads + t.writes;
    }

    tables.sort((a, b) => b.totalKb - a.totalKb);

    result.tables = tables;
    result.features = summarize(tables);
    result.tableCount = tables.length;
    result.totalRows = tables.reduce((s, t) => s + t.rowCount, 0);
    result.totalKb = tables.reduce((s, t) => s + t.totalKb, 0);
    result.totalReads = tables.reduce((s, t) => s + t.reads, 0);
    result.totalWrites = tables.reduce((s, t) => s + t.writes, 0);

    return result;
  }

  async #statsSince() {
    try {
      return dateTime(await this.db.scalar(
        'SELECT sqlserver_start_time AS StartedAt FROM sys.dm_os_sys_info;'));
    } catch {
      // VIEW SERVER STATE が無い。分からないものは分からないままにする
      return null;
    }
  }

  async #isAutoClose() {
    try {
      return bool(await this.db.scalar(
        'SELECT is_auto_close_on AS AutoClose FROM sys.databases WHERE database_id = DB_ID();'));
    } catch {
      return false;
    }
  }

  async #fragmentation(minPages) {
    const map = new Map();
    try {
      const rows = await this.db.query(`
SELECT OBJECT_NAME(ps.object_id) AS TableName,
       MAX(ps.avg_fragmentation_in_percent) AS Frag
  FROM sys.dm_db_index_physical_stats(DB_ID(), NULL, NULL, NULL, 'LIMITED') ps
 WHERE ps.page_count >= @MinPages
   AND ps.index_id > 0
 GROUP BY ps.object_id;`, { MinPages: minPages });

      for (const r of rows) {
        const name = str(r.TableName);
        if (name) map.set(name.toLowerCase(), Math.round(num(r.Frag) * 10) / 10);
      }
    } catch {
      // 権限が無ければ空のまま。画面には「—」が出る
    }
    return map;
  }

  async #featureNames() {
    const rows = await this.db.query(
      'SELECT FeatureKey, FeatureName, CategoryName FROM dbo.m_feature;');

    return new Map(rows.map((r) => [
      textOf(r.FeatureKey),
      { name: textOf(r.FeatureName), category: textOf(r.CategoryName) },
    ]));
  }

  /*----------------------------------------------------------
   * ファイル
   *--------------------------------------------------------*/

  async files() {
    const rows = await this.db.query(`
SELECT name, type_desc, physical_name,
       CAST(size AS bigint) * 8                                AS SizeKb,
       CAST(FILEPROPERTY(name, 'SpaceUsed') AS bigint) * 8      AS UsedKb,
       CASE WHEN max_size < 0 THEN max_size
            ELSE CAST(max_size AS bigint) * 8 END               AS MaxSizeKb
  FROM sys.database_files
 ORDER BY type_desc, name;`);

    return rows.map((r) => {
      const sizeKb = num(r.SizeKb);
      const usedKb = num(r.UsedKb);
      const maxSizeKb = num(r.MaxSizeKb);
      return {
        name: textOf(r.name),
        typeDesc: textOf(r.type_desc),
        physicalName: textOf(r.physical_name),
        sizeKb,
        usedKb,
        maxSizeKb,
        unlimited: maxSizeKb < 0,
        freeKb: Math.max(0, sizeKb - usedKb),
      };
    });
  }

  /*----------------------------------------------------------
   * 記録を取る
   *--------------------------------------------------------*/

  /**
   * いまの使用状況を記録する。
   * 読み書きの回数もそのまま残すので、2 つの記録の差で期間中の量が分かる。
   */
  async take(actor, note = null, takenBy = TakenManual) {
    this.#requireAdmin(actor);

    const load = await this.load(false);
    const files = await this.files();

    const rows = (t) => files.filter((f) => f.typeDesc === t);
    const sum = (list, key) => list.reduce((s, f) => s + f[key], 0);

    const header = {
      takenAt: new Date(),
      databaseName: load.databaseName,
      takenBy,
      dataSizeKb: sum(rows('ROWS'), 'sizeKb'),
      dataUsedKb: sum(rows('ROWS'), 'usedKb'),
      logSizeKb: sum(rows('LOG'), 'sizeKb'),
      logUsedKb: sum(rows('LOG'), 'usedKb'),
      dataFileCount: rows('ROWS').length,
      tableCount: load.tableCount,
      totalRows: load.totalRows,
      totalKb: load.totalKb,
      totalReads: load.totalReads,
      totalWrites: load.totalWrites,
      statsSinceAt: load.statsSinceAt,
      statsAvailable: load.statsAvailable,
      note: cut(note, 200),
    };

    const snapshotId = await this.db.transaction(async (tx) => {
      // 採番は yyyy-MM-dd の文字列で渡す (Date を渡すと番号が壊れる)
      const no = await nextNo(tx, 'DBS', isoDate(header.takenAt));

      const id = int(await tx.scalar(`
INSERT INTO dbo.t_db_snapshot
 (SnapshotNo, TakenAt, DatabaseName, TakenBy,
  DataSizeKb, DataUsedKb, LogSizeKb, LogUsedKb, DataFileCount,
  TableCount, TotalRows, TotalKb,
  TotalReads, TotalWrites, StatsSinceAt, StatsAvailable, Note, TakenByUserId)
OUTPUT INSERTED.SnapshotId
VALUES (@No, @At, @Db, @By,
        @Dsz, @Dus, @Lsz, @Lus, @Dfc,
        @Tc, @Tr, @Tk,
        @Rd, @Wr, @Since, @Sa, @Note, @User);`, {
        No: no,
        At: sqlDateTime(header.takenAt),
        Db: header.databaseName,
        By: header.takenBy,
        Dsz: header.dataSizeKb,
        Dus: header.dataUsedKb,
        Lsz: header.logSizeKb,
        Lus: header.logUsedKb,
        Dfc: header.dataFileCount,
        Tc: header.tableCount,
        Tr: header.totalRows,
        Tk: header.totalKb,
        Rd: header.totalReads,
        Wr: header.totalWrites,
        Since: header.statsSinceAt,
        Sa: header.statsAvailable ? 1 : 0,
        Note: header.note,
        User: actor.userId,
      }));

      for (const t of load.tables) {
        await tx.execute(`
INSERT INTO dbo.t_db_snapshot_table
 (SnapshotId, TableName, RowCnt, DataKb, IndexKb, TotalKb, Reads, Writes, LastAccessAt)
VALUES (@Id, @Table, @Rows, @Data, @Index, @Total, @Reads, @Writes, @Last);`, {
          Id: id,
          Table: t.tableName,
          Rows: t.rowCount,
          Data: t.dataKb,
          Index: t.indexKb,
          Total: t.totalKb,
          Reads: t.reads,
          Writes: t.writes,
          Last: t.lastAccessAt,
        });
      }

      return id;
    });

    await this.audit.log(actor, 'DBSTAT_TAKE', 't_db_snapshot', String(snapshotId),
      `${header.tableCount} 表 / ${header.totalRows} 行`);

    await this.#purge();

    return this.getSnapshot(snapshotId, false);
  }

  /** 古い記録を落とす。0 なら何もしない。 */
  async #purge() {
    const { keepMonths } = await this.thresholds();
    if (keepMonths <= 0) return;

    await this.db.execute(
      'DELETE FROM dbo.t_db_snapshot WHERE TakenAt < DATEADD(MONTH, -@M, SYSDATETIME());',
      { M: keepMonths });
  }

  /*----------------------------------------------------------
   * 記録を読む
   *--------------------------------------------------------*/

  async listSnapshots(max = 200) {
    /* 同じ時刻に 2 つ取ることがあるので、番号でも並べる。
       でないと「新しい順」が入れ替わって見える */
    const rows = await this.db.query(
      `SELECT TOP (@Max) * FROM (${SNAPSHOT_SELECT}) x ORDER BY TakenAt DESC, SnapshotId DESC;`,
      { Max: max });
    return rows.map(mapSnapshot);
  }

  async getSnapshot(snapshotId, withTables = true) {
    const row = await this.db.first(`${SNAPSHOT_SELECT} WHERE s.SnapshotId = @Id;`,
      { Id: snapshotId });
    if (!row) return null;

    const snapshot = mapSnapshot(row);
    snapshot.tables = withTables ? await this.listSnapshotTables(snapshotId) : [];
    return snapshot;
  }

  async listSnapshotTables(snapshotId) {
    const rows = await this.db.query(`
SELECT SnapshotId, TableName, RowCnt, DataKb, IndexKb, TotalKb, Reads, Writes, LastAccessAt
  FROM dbo.t_db_snapshot_table
 WHERE SnapshotId = @Id
 ORDER BY TotalKb DESC;`, { Id: snapshotId });

    return rows.map(mapSnapshotTable);
  }

  async deleteSnapshot(actor, snapshotId) {
    this.#requireAdmin(actor);

    await this.db.execute('DELETE FROM dbo.t_db_snapshot WHERE SnapshotId = @Id;',
      { Id: snapshotId });
    await this.audit.log(actor, 'DBSTAT_DELETE', 't_db_snapshot', String(snapshotId));
  }

  /*----------------------------------------------------------
   * 2 つの記録を比べる
   *--------------------------------------------------------*/

  async compare(fromId, toId) {
    let from = await this.getSnapshot(fromId);
    let to = await this.getSnapshot(toId);

    if (!from) throw new BusinessError('比べるもとの記録が見つかりません。');
    if (!to) throw new BusinessError('比べる先の記録が見つかりません。');

    /* C# 版・Java 版と同じく不具合を修正: 記録の時刻は秒までなので、同じ秒に取った 2 つは前後が決まらず、
       逆の順に比べてしまうことがあった。同じ時刻なら番号の小さいほうを前とする (一覧の並びと同じ) */
    const fromAt = new Date(from.takenAt).getTime();
    const toAt = new Date(to.takenAt).getTime();
    if (fromAt > toAt || (fromAt === toAt && from.snapshotId > to.snapshotId)) [from, to] = [to, from];

    const features = await this.#featureNames();
    const before = new Map(from.tables.map((t) => [t.tableName.toLowerCase(), t]));

    const rows = to.tables.map((t) => {
      const b = before.get(t.tableName.toLowerCase());
      const info = findTable(t.tableName);

      let featureName = '(未分類)';
      let categoryName = '未分類';
      if (info && features.has(info.featureKey)) {
        const hit = features.get(info.featureKey);
        featureName = hit.name;
        categoryName = hit.category;
      } else if (info) {
        const common = findCommon(info.featureKey);
        featureName = common?.name ?? '(未分類)';
        categoryName = common?.category ?? '未分類';
      }

      const r = delta(b?.reads ?? 0, t.reads);
      const w = delta(b?.writes ?? 0, t.writes);

      return row({
        tableName: t.tableName,
        featureName,
        categoryName,
        role: info?.role ?? '',
        fromRows: b?.rowCount ?? 0,
        toRows: t.rowCount,
        fromKb: b?.totalKb ?? 0,
        toKb: t.totalKb,
        reads: r.value,
        writes: w.value,
        counterReset: r.reset || w.reset,
      });
    });

    /* 前にあって後に無いテーブル (消したもの) も出す */
    const after = new Set(to.tables.map((t) => t.tableName.toLowerCase()));
    for (const b of from.tables) {
      if (after.has(b.tableName.toLowerCase())) continue;
      const info = findTable(b.tableName);
      rows.push(row({
        tableName: b.tableName,
        featureName: '(いまは無い)',
        categoryName: '未分類',
        role: info?.role ?? '',
        fromRows: b.rowCount,
        toRows: 0,
        fromKb: b.totalKb,
        toKb: 0,
        reads: 0,
        writes: 0,
        counterReset: false,
      }));
    }

    rows.sort((a, b) => (b.kbDelta - a.kbDelta) || (b.rowDelta - a.rowDelta));

    return { ...growth(from, to), rows };
  }
}

/*============================================================
 * 集計と計算 (画面と同じ数字をここで作る)
 *==========================================================*/

/** 機能ごとにまとめる。 */
export function summarize(tables) {
  const map = new Map();

  for (const t of tables) {
    const key = t.featureKey ?? '';
    if (!map.has(key)) {
      map.set(key, {
        featureKey: key,
        featureName: t.featureName,
        categoryName: t.categoryName,
        tableCount: 0,
        rowCount: 0,
        totalKb: 0,
        reads: 0,
        writes: 0,
      });
    }

    const f = map.get(key);
    f.tableCount += 1;
    f.rowCount += t.rowCount;
    f.totalKb += t.totalKb;
    f.reads += t.reads;
    f.writes += t.writes;
  }

  const list = [...map.values()];
  for (const f of list) f.access = f.reads + f.writes;

  list.sort((a, b) => b.totalKb - a.totalKb);
  return list;
}

/** 差の 1 行。増減と増加率をここで付ける。 */
function row(r) {
  const rowDelta = r.toRows - r.fromRows;
  const kbDelta = r.toKb - r.fromKb;

  let rowPercent = 0;
  if (r.fromRows > 0) rowPercent = Math.round((rowDelta * 1000) / r.fromRows) / 10;
  else if (r.toRows > 0) rowPercent = 100;

  return { ...r, rowDelta, kbDelta, rowPercent };
}

/** 2 つの記録の差 (全体)。 */
export function growth(from, to) {
  const days = Math.max(0, Math.round(
    (dateOf(to.takenAt) - dateOf(from.takenAt)) / 86400000));

  const rowDelta = to.totalRows - from.totalRows;
  const kbDelta = to.totalKb - from.totalKb;

  const kbPerDay = days > 0 ? Math.round((kbDelta / days) * 10) / 10 : null;

  /* いまの増え方が続いたとき、空きを使い切るまでの日数。
     増えていない (または減っている) ときは出さない */
  const daysUntilFull = kbPerDay !== null && kbPerDay > 0
    ? Math.floor(to.dataFreeKb / kbPerDay)
    : null;

  return { from, to, days, rowDelta, kbDelta, kbPerDay, daysUntilFull };
}

/*============================================================
 * 小さな道具
 *==========================================================*/

function dateOf(value) {
  const d = new Date(value);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

function isoDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function sqlDateTime(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${isoDate(d)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function cut(value, max) {
  const t = String(value ?? '').trim();
  if (!t) return null;
  return t.length <= max ? t : t.slice(0, max);
}

export { isCommon };
