/**
 * データベースアクセス。
 *
 * C# 版の ExpenseAccounting.Core/Data/Database.cs に対応する。
 * SQL は C# 版から持ってくるため、`@Name` 形式の名前付きパラメーターを
 * そのまま書けるようにしてある (ODBC は `?` の位置指定しか扱えないため、
 * ここで並べ替える)。
 */

import odbc from 'odbc';
import { toOdbcServer } from './server-address.js';

/** 接続プール。データベース単位で 1 つ持つ。 */
const pools = new Map();

/** ODBC の接続文字列を組み立てる。 */
export function connectionString(server, database) {
  return [
    'Driver={ODBC Driver 18 for SQL Server}',
    `Server=${toOdbcServer(server)}`,
    `Database=${database}`,
    'Trusted_Connection=yes',
    'Encrypt=no',
    'TrustServerCertificate=yes',
  ].join(';') + ';';
}

async function poolFor(server, database) {
  const key = `${server}|${database}`;
  let pool = pools.get(key);
  if (!pool) {
    pool = odbc.pool({
      connectionString: connectionString(server, database),
      initialSize: 2,
      maxSize: 12,
      shrink: true,
      connectionTimeout: 15,
      loginTimeout: 15,
    });
    pools.set(key, pool);
  }
  return pool;
}

/** すべてのプールを閉じる。終了処理でだけ呼ぶ。 */
export async function closeAllPools() {
  for (const [, pool] of pools) {
    try {
      await (await pool).close();
    } catch {
      /* 閉じられなくても終了は続ける */
    }
  }
  pools.clear();
}

/**
 * `@Name` を `?` に直し、出てくる順に値を並べる。
 *
 *   SELECT * FROM t WHERE A = @Id AND B = @Id   →   ... A = ? AND B = ?   [id, id]
 *
 * 文字列リテラルと行コメントの中は書き換えない
 * (摘要に「@」が入る SQL があるため)。
 */
export function bind(sql, params = {}) {
  const values = [];
  let out = '';
  let i = 0;

  while (i < sql.length) {
    const c = sql[i];

    // 文字列リテラル : '...' ('' は継続)
    if (c === "'") {
      const start = i;
      i++;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") { i += 2; continue; }
        if (sql[i] === "'") { i++; break; }
        i++;
      }
      out += sql.slice(start, i);
      continue;
    }

    // 行コメント : -- ...
    if (c === '-' && sql[i + 1] === '-') {
      const nl = sql.indexOf('\n', i);
      const end = nl < 0 ? sql.length : nl;
      out += sql.slice(i, end);
      i = end;
      continue;
    }

    // ブロックコメント : /* ... */
    if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      const stop = end < 0 ? sql.length : end + 2;
      out += sql.slice(i, stop);
      i = stop;
      continue;
    }

    // 組み込み変数 : @@VERSION / @@ROWCOUNT など。名前ごとそのまま通す
    if (c === '@' && sql[i + 1] === '@') {
      const m = /^@@[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(i));
      const len = m ? m[0].length : 2;
      out += sql.slice(i, i + len);
      i += len;
      continue;
    }

    // パラメーター : @Name
    if (c === '@') {
      const m = /^@([A-Za-z_][A-Za-z0-9_]*)/.exec(sql.slice(i));
      if (m) {
        const name = m[1];
        if (!(name in params)) {
          throw new Error(`SQL のパラメーター @${name} に値が渡されていません。`);
        }

        const v = normalize(params[name]);

        if (v === null) {
          // NULL はパラメーターにせず、そのまま NULL と書く。
          //
          // `(@X IS NULL OR Col = @X)` のような書き方だと、ODBC は @X の型を
          // 決められない。NULL を渡す場合はここで型の問題そのものを無くす。
          out += 'NULL';
        } else {
          // 値を渡す場合も型を明示する。明示しないと、上と同じ理由で
          // 「キャストした文字コードが無効です」になることがある。
          out += castFor(v);
          values.push(v && typeof v === 'object' && 'sqlType' in v ? v.value : v);
        }

        i += m[0].length;
        continue;
      }
    }

    out += c;
    i++;
  }

  return { text: out, values };
}

/** JavaScript の値を ODBC が扱える形にそろえる。 */
function normalize(v) {
  if (v === undefined) return null;
  if (v === null) return null;
  if (v instanceof Date) return { sqlType: 'DATETIME2(3)', value: toSqlDateTime(v) };
  if (typeof v === 'boolean') return { sqlType: 'BIT', value: v ? 1 : 0 };
  if (Buffer.isBuffer(v)) return { sqlType: 'VARBINARY(MAX)', value: v };
  return v;
}

/**
 * 値に合わせた `CAST(? AS 型)` を組み立てる。
 *
 * 型を書かないと、SQL Server が「この ? は何型か」を決められない場面で
 * 実行時エラーになる。JavaScript 側の値から決めれば、
 * 各サービスは型を意識せずに済む。
 */
function castFor(v) {
  if (v && typeof v === 'object' && 'sqlType' in v) return `CAST(? AS ${v.sqlType})`;

  if (typeof v === 'number') {
    if (!Number.isInteger(v)) return 'CAST(? AS DECIMAL(19,6))';
    return Math.abs(v) > 2147483647 ? 'CAST(? AS BIGINT)' : 'CAST(? AS INT)';
  }

  if (typeof v === 'bigint') return 'CAST(? AS BIGINT)';

  // 文字列。日付として渡した文字列もここに入るが、
  // SQL Server 側で列の型へ暗黙に変換される。
  return 'CAST(? AS NVARCHAR(4000))';
}

/** SQL Server が確実に解釈できる `yyyy-MM-dd HH:mm:ss.fff` にする。 */
export function toSqlDateTime(d) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ` +
    `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
  );
}

/** `yyyy-MM-dd` だけの文字列にする (日付列に入れるとき)。 */
export function toSqlDate(d) {
  if (d === null || d === undefined) return null;
  const x = d instanceof Date ? d : new Date(d);
  const p = (n) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
}

/**
 * 1 つのデータベースに対する操作をまとめたもの。
 * 会社ごとにデータベースが分かれるため、会社の数だけこれを作る。
 */
export class Db {
  constructor(server, database) {
    // データベース名が決まらないまま接続すると、ODBC 側で
    // 「データベース "undefined" を開けません」という分かりにくい形で落ちる。
    if (!server || !database) {
      throw new Error(
        `接続先が決まっていません (サーバー: ${server ?? "未設定"} / データベース: ${database ?? "未設定"})。`);
    }
    this.server = server;
    this.database = database;
  }

  get label() {
    return `${this.server} / ${this.database}`;
  }

  async #run(conn, sql, params) {
    const { text, values } = bind(sql, params);
    return conn.query(text, values);
  }

  /** 複数行を返す。 */
  async query(sql, params = {}) {
    const pool = await poolFor(this.server, this.database);
    const { text, values } = bind(sql, params);
    return stripMeta(await (await pool).query(text, values));
  }

  /** 先頭の 1 行。無ければ null。 */
  async first(sql, params = {}) {
    const rows = await this.query(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  /** 1 つの値。 */
  async scalar(sql, params = {}) {
    const row = await this.first(sql, params);
    if (!row) return null;
    const keys = Object.keys(row);
    return keys.length > 0 ? row[keys[0]] : null;
  }

  /** 更新系。影響行数を返す。 */
  async execute(sql, params = {}) {
    const pool = await poolFor(this.server, this.database);
    const { text, values } = bind(sql, params);
    const rows = await (await pool).query(text, values);
    return rows?.count ?? 0;
  }

  /** 接続できるか確かめる。問題があればその内容、無ければ null。 */
  async testConnection() {
    try {
      await this.scalar('SELECT 1;');
      return null;
    } catch (e) {
      return describeOdbcError(e);
    }
  }

  /**
   * トランザクション。渡した関数が投げたら巻き戻す。
   * 関数には、同じ接続を使う操作の組が渡る。
   */
  async transaction(work) {
    const pool = await poolFor(this.server, this.database);
    const conn = await (await pool).connect();
    try {
      await conn.beginTransaction();

      const tx = {
        query: async (sql, params = {}) => stripMeta(await this.#run(conn, sql, params)),
        first: async (sql, params = {}) => {
          const rows = stripMeta(await this.#run(conn, sql, params));
          return rows.length > 0 ? rows[0] : null;
        },
        scalar: async (sql, params = {}) => {
          const rows = stripMeta(await this.#run(conn, sql, params));
          if (rows.length === 0) return null;
          const keys = Object.keys(rows[0]);
          return keys.length > 0 ? rows[0][keys[0]] : null;
        },
        execute: async (sql, params = {}) => {
          const rows = await this.#run(conn, sql, params);
          return rows?.count ?? 0;
        },
      };

      const result = await work(tx);
      await conn.commit();
      return result;
    } catch (e) {
      try { await conn.rollback(); } catch { /* 巻き戻せなくても元の例外を投げる */ }
      throw e;
    } finally {
      await conn.close();
    }
  }
}

/** odbc が付ける columns / statement などの付帯情報を落として、素の配列にする。 */
function stripMeta(rows) {
  if (!Array.isArray(rows)) return rows;
  const out = rows.map((r) => r);
  out.count = rows.count;
  return out;
}

/** ODBC の例外を読める 1 行にする。 */
export function describeOdbcError(e) {
  const details = (e?.odbcErrors ?? [])
    .map((x) => `${x.message}`.replace(/\[Microsoft]\[ODBC Driver \d+ for SQL Server]/g, '').trim())
    .filter(Boolean);
  return details.length > 0 ? details.join(' / ') : (e?.message ?? String(e));
}
