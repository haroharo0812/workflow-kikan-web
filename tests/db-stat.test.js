/**
 * テーブルの負荷と、データベース使用状況の検証。
 *
 * ここで守りたいのは 2 つ。
 *   ・テーブルと機能の対応がずれないこと
 *     (ずれると画面に「(未分類)」が並ぶか、別の機能の名前で出てしまう)
 *   ・累計の差の取り方が正しいこと
 *     (読み書きの回数はデータベースが閉じると 0 に戻る。
 *      素直に引き算すると「減った」という嘘の数字になる)
 *
 * 末尾に C# 版との突き合わせを置いてある。
 * 2 つの版は同じデータベースを読み書きするので、対応表が食い違うと
 * 片方の画面だけ機能名が出なくなる。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  TABLES, COMMON_GROUPS, CommonMaster, findTable, findCommon, isCommon,
} from '../server/src/lib/table-catalog.js';

import {
  DbStatService, delta, summarize, growth, sizeText, deltaText,
  takenByName, TakenManual, TakenAuto,
} from '../server/src/services/db-stat.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const csharpRoot = path.resolve(here, '..', '..', 'expense-accounting-system');

/*============================================================
 * テーブルと機能の対応
 *==========================================================*/

test('テーブル名は、重複していない', () => {
  const names = TABLES.map((t) => t.table.toLowerCase());
  assert.equal(new Set(names).size, names.length);
});

test('すべての行に、機能キーと内容が入っている', () => {
  for (const t of TABLES) {
    assert.ok(t.featureKey, `${t.table} に機能キーがありません`);
    assert.ok(t.role, `${t.table} に内容がありません`);
  }
});

test('共通の区分は、名前と区分を持っている', () => {
  for (const g of COMMON_GROUPS) {
    assert.ok(g.name);
    assert.ok(g.category);
  }

  assert.ok(isCommon(CommonMaster));
  assert.ok(!isCommon('acc.journal'));
});

test('探すときは、大文字小文字を区別しない', () => {
  assert.ok(findTable('t_journal'));
  assert.ok(findTable('T_JOURNAL'));
  assert.equal(findTable('t_nothing'), null);
  assert.equal(findTable(null), null);
});

test('共通の区分は、キーから引ける', () => {
  assert.equal(findCommon(CommonMaster).name, '共通マスタ');
  assert.equal(findCommon('acc.journal'), null);
});

test('機能キーは、db のスクリプトに出てくるものだけ', () => {
  /* m_feature に入るキーは db/*.sql が作る。
     書き間違いがあると、画面で機能名が出ずキーがそのまま出る。 */
  const dir = path.resolve(here, '..', 'db');
  const sql = fs.readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
    .join('\n');

  for (const key of new Set(TABLES.map((t) => t.featureKey))) {
    if (isCommon(key)) continue;
    assert.ok(sql.includes(`N'${key}'`), `${key} が db のスクリプトに見つかりません`);
  }
});

test('この機能が足すテーブルも、対応表に載っている', () => {
  assert.equal(findTable('t_db_snapshot').featureKey, 'sys.dbusage');
  assert.equal(findTable('t_db_snapshot_table').featureKey, 'sys.dbusage');
});

/*============================================================
 * 累計の差
 *==========================================================*/

test('累計が増えていれば、差がそのまま期間中の量になる', () => {
  assert.deepEqual(delta(100, 250), { value: 150, reset: false });
});

test('累計が減っていたら、0 に戻ったとみなす', () => {
  /* データベースが閉じると sys.dm_db_index_usage_stats は消える。
     「減った」と見せるより、後の値をそのまま期間中の量として出す。 */
  assert.deepEqual(delta(500, 30), { value: 30, reset: true });
});

test('同じ値なら、0 で戻っていない', () => {
  assert.deepEqual(delta(42, 42), { value: 0, reset: false });
});

test('空や null も 0 として扱う', () => {
  assert.deepEqual(delta(null, 10), { value: 10, reset: false });
  assert.deepEqual(delta(undefined, undefined), { value: 0, reset: false });
});

/*============================================================
 * 表示のための計算
 *==========================================================*/

test('大きさは、桁に応じて単位を変える', () => {
  assert.equal(sizeText(0), '0 KB');
  assert.equal(sizeText(512), '512 KB');
  assert.equal(sizeText(1024), '1.0 MB');
  assert.equal(sizeText(1024 * 1024 * 3 / 2), '1.50 GB');
});

test('増減は、減ったら三角で出す', () => {
  assert.equal(deltaText(0), '±0');
  assert.equal(deltaText(2048), '+2.0 MB');
  assert.equal(deltaText(-2048), '△2.0 MB');
});

test('記録の取り方に、名前が付いている', () => {
  assert.equal(takenByName(TakenManual), '手動');
  assert.equal(takenByName(TakenAuto), '自動');
});

test('機能ごとの集計は、行数と大きさを足し上げる', () => {
  const tables = [
    { tableName: 't_journal', featureKey: 'acc.journal', featureName: '仕訳',
      categoryName: '会計', rowCount: 100, totalKb: 40, reads: 5, writes: 2 },
    { tableName: 't_journal_line', featureKey: 'acc.journal', featureName: '仕訳',
      categoryName: '会計', rowCount: 300, totalKb: 60, reads: 7, writes: 3 },
    { tableName: 'm_user', featureKey: 'common.master', featureName: '共通マスタ',
      categoryName: '管理', rowCount: 9, totalKb: 16, reads: 0, writes: 0 },
  ];

  const summary = summarize(tables);

  assert.equal(summary.length, 2);

  const journal = summary.find((f) => f.featureKey === 'acc.journal');
  assert.equal(journal.tableCount, 2);
  assert.equal(journal.rowCount, 400);
  assert.equal(journal.totalKb, 100);
  assert.equal(journal.access, 17);

  // 大きい順に並ぶ
  assert.equal(summary[0].featureKey, 'acc.journal');
});

test('増え方から、空きを使い切るまでの日数を出す', () => {
  const g = growth(
    { takenAt: '2026-09-01T00:00:00', totalRows: 100, totalKb: 1000 },
    { takenAt: '2026-09-11T00:00:00', totalRows: 300, totalKb: 2000, dataFreeKb: 5000 });

  assert.equal(g.days, 10);
  assert.equal(g.rowDelta, 200);
  assert.equal(g.kbDelta, 1000);
  assert.equal(g.kbPerDay, 100);
  assert.equal(g.daysUntilFull, 50);      // 空き 5,000KB ÷ 100KB/日
});

test('増えていなければ、使い切るまでの日数は出さない', () => {
  const g = growth(
    { takenAt: '2026-09-01T00:00:00', totalRows: 0, totalKb: 2000 },
    { takenAt: '2026-09-11T00:00:00', totalRows: 0, totalKb: 2000, dataFreeKb: 5000 });

  assert.equal(g.kbPerDay, 0);
  assert.equal(g.daysUntilFull, null);
});

test('同じ日の記録どうしでは、1 日あたりを出さない', () => {
  // 0 日で割ると Infinity になる。出せないものは出さない
  const g = growth(
    { takenAt: '2026-09-01T09:00:00', totalRows: 0, totalKb: 0 },
    { takenAt: '2026-09-01T18:00:00', totalRows: 0, totalKb: 500, dataFreeKb: 5000 });

  assert.equal(g.days, 0);
  assert.equal(g.kbPerDay, null);
  assert.equal(g.daysUntilFull, null);
});

/*============================================================
 * 画面側の判定
 *==========================================================*/

test('注意は、しきい値を超えたものにだけ出る', async () => {
  const { warningText } = await import('../web/src/lib/db-stat-view.js');

  const limits = { warnRows: 1000, warnKb: 400, warnFragment: 30 };

  const quiet = {
    rowCount: 10, totalKb: 80, maxFragmentPercent: null,
    indexCount: 3, reads: 0, featureName: '仕訳',
  };
  assert.equal(warningText(quiet, limits), '');

  const noisy = {
    rowCount: 5000, totalKb: 900, maxFragmentPercent: 55,
    indexCount: 1, reads: 100, featureName: '仕訳',
  };
  const text = warningText(noisy, limits);
  assert.ok(text.includes('行数が多い'), text);
  assert.ok(text.includes('大きい'), text);
  assert.ok(text.includes('断片化'), text);
  assert.ok(text.includes('索引が主キーだけ'), text);
});

test('対応表に無いテーブルは、そうと分かるように出す', async () => {
  const { warningText } = await import('../web/src/lib/db-stat-view.js');

  const row = {
    rowCount: 0, totalKb: 0, maxFragmentPercent: null,
    indexCount: 2, reads: 0, featureName: '(未分類)',
  };

  assert.ok(warningText(row, { warnRows: 1e9, warnKb: 1e9, warnFragment: 100 })
    .includes('対応表に載っていない'));
});

test('画面の大きさの書き方は、サーバーと同じ', async () => {
  const view = await import('../web/src/lib/db-stat-view.js');

  for (const kb of [0, 1, 512, 1023, 1024, 100000, 1024 * 1024, 5_000_000]) {
    assert.equal(view.sizeText(kb), sizeText(kb), `${kb} KB で食い違っています`);
  }
});

test('記録が 1 件なら、増え方は出さない', async () => {
  const { forecast } = await import('../web/src/lib/db-stat-view.js');

  assert.match(forecast([]), /2 件以上/);
  assert.match(forecast([{ takenAt: '2026-09-01T00:00:00', totalKb: 10, dataFreeKb: 1 }]), /2 件以上/);
});

test('増え方は、新しい順の一覧から出す', async () => {
  const { forecast } = await import('../web/src/lib/db-stat-view.js');

  /* 画面には新しい順で来る。先頭が最新、末尾がいちばん古い */
  const rows = [
    { takenAt: '2026-09-11T00:00:00', totalKb: 2000, dataFreeKb: 5000 },
    { takenAt: '2026-09-01T00:00:00', totalKb: 1000, dataFreeKb: 6000 },
  ];

  const text = forecast(rows);
  assert.ok(text.includes('10 日'), text);
  assert.ok(text.includes('100 KB'), text);
});

/*============================================================
 * スキーマ
 *==========================================================*/

test('9 番のスクリプトが、会社ごとの一覧に入っている', async () => {
  const mod = await import('../server/src/services/company-provision.js');
  assert.ok(mod.COMPANY_SCRIPTS.includes('09_dbstat_schema.sql'));
});

test('9 番のスクリプトは、自分のデータベースへ切り替えている', () => {
  const sql = fs.readFileSync(path.resolve(here, '..', 'db', '09_dbstat_schema.sql'), 'utf8');

  assert.ok(/^\s*USE \[ExpenseAccountingDb\]/im.test(sql));
  assert.ok(/SET QUOTED_IDENTIFIER ON/i.test(sql));
});

test('記録を消すと、テーブルごとの値も一緒に消える', () => {
  /* 明細だけ残ると、次の比較で存在しない記録を参照してしまう */
  const sql = fs.readFileSync(path.resolve(here, '..', 'db', '09_dbstat_schema.sql'), 'utf8');

  assert.match(sql, /FK_dbt_snapshot[\s\S]{0,200}ON DELETE CASCADE/i);
});

test('2 つの機能キーが、スクリプトと画面の両方にある', async () => {
  const sql = fs.readFileSync(path.resolve(here, '..', 'db', '09_dbstat_schema.sql'), 'utf8');
  const { featureRoutes } = await import('../web/src/features.js');

  for (const key of ['sys.dbload', 'sys.dbusage']) {
    assert.ok(sql.includes(`N'${key}'`), `${key} がスクリプトにありません`);
    assert.ok(featureRoutes[key], `${key} の画面がありません`);
  }
});

/*============================================================
 * C# 版との突き合わせ
 *==========================================================*/

function readCsharp(relative) {
  const file = path.join(csharpRoot, relative);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

test('テーブルと機能の対応が、C# 版と一字一句そろっている', (t) => {
  const source = readCsharp('src/ExpenseAccounting.Core/Models/DbStat.cs');
  if (!source) return t.skip('C# 版が隣にありません');

  const CONST = {
    CommonMaster: 'common.master',
    CommonSystem: 'common.system',
    CommonEvidence: 'common.evidence',
  };

  const block = source.match(/public static readonly TableInfo\[\] Tables\s*=\s*\{([\s\S]*?)\n    \};/);
  assert.ok(block, '一覧が読み取れません');

  const cs = [...block[1].matchAll(/new\("(\w+)",\s*([\w.]+|"[^"]+"),\s*"([^"]+)"\)/g)]
    .map((m) => ({
      table: m[1],
      featureKey: CONST[m[2]] ?? m[2].replace(/"/g, ''),
      role: m[3],
    }));

  assert.deepEqual(TABLES.map((x) => ({ table: x.table, featureKey: x.featureKey, role: x.role })), cs);
  return undefined;
});

test('共通の区分が、C# 版と一致する', (t) => {
  const source = readCsharp('src/ExpenseAccounting.Core/Models/DbStat.cs');
  if (!source) return t.skip('C# 版が隣にありません');

  const block = source.match(/CommonGroups\s*=\s*\{([\s\S]*?)\};/);
  assert.ok(block);

  const cs = [...block[1].matchAll(/new\(\s*\w+\s*,\s*"([^"]+)"\s*,\s*"([^"]+)"\s*\)/g)]
    .map((m) => ({ name: m[1], category: m[2] }));

  assert.deepEqual(COMMON_GROUPS.map((g) => ({ name: g.name, category: g.category })), cs);
  return undefined;
});

test('9 番のスクリプトが、C# 版と同一', () => {
  /* スキーマは両方の版が同じデータベースに作る。
     片方だけ直すと、会社ごとに中身が食い違う。 */
  const web = fs.readFileSync(path.resolve(here, '..', 'db', '09_dbstat_schema.sql'), 'utf8');
  const cs = readCsharp('db/09_dbstat_schema.sql');

  if (cs === null) return;
  assert.equal(web.replace(/\r\n/g, '\n'), cs.replace(/\r\n/g, '\n'),
    '09_dbstat_schema.sql が 2 つの版で食い違っています');
});

test('権限の判定が、管理者だけを通す', () => {
  const service = new DbStatService(null, null, null);

  assert.rejects(() => service.take({ roleCode: 'ACCOUNTING' }), /システム管理者/);
  assert.rejects(() => service.deleteSnapshot({ roleCode: 'EMPLOYEE' }, 1), /システム管理者/);
});
