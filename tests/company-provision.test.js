/**
 * 会社のデータベースを作る仕組みの検証。
 *
 * 会社を足したあとにデータベースを作れないと、
 * 登録はできたのに使えない、という行き止まりになる。
 * ここではスクリプトの揃いと書き方を確かめる (データベースには触らない)。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const scriptDir = path.resolve(here, '..', 'db');

/** company-provision.js と同じ一覧。実体を読まずに済むよう、ここにも書く。 */
const COMPANY_SCRIPTS = [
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

const DEFAULT_DATABASE = 'ExpenseAccountingDb';

test('会社ごとに流すスクリプトが、全部そろっている', () => {
  const missing = COMPANY_SCRIPTS.filter((n) => !fs.existsSync(path.join(scriptDir, n)));
  assert.deepEqual(missing, []);
});

test('スクリプトの一覧が、実際の並びと一致している', async () => {
  const mod = await import('../server/src/services/company-provision.js');
  assert.deepEqual(mod.COMPANY_SCRIPTS, COMPANY_SCRIPTS);
  assert.equal(mod.DEFAULT_DATABASE, DEFAULT_DATABASE);
});

test('スクリプトは番号の順に並んでいる', () => {
  // 01 → 02 → … の順に流す前提で書かれている。
  // 並びが崩れると、まだ無いテーブルを参照して落ちる。
  assert.deepEqual([...COMPANY_SCRIPTS].sort(), COMPANY_SCRIPTS);
});

test('会社ごとのスクリプトは、自分のデータベースへ切り替えている', () => {
  /*
   * スクリプトは master に繋いだまま流し、先頭の USE で自分のデータベースへ
   * 切り替える。切り替えが無いと master に対して実行されてしまう。
   *
   * 実際に 06_notes_schema.sql だけ USE が無く、新規インストールが
   * 「dbo.m_partner が存在しない」で止まった。手で当てるときは
   * 接続先を指定するので気づけなかった。
   */
  const missing = COMPANY_SCRIPTS.filter((name) => {
    const file = path.join(scriptDir, name);
    if (!fs.existsSync(file)) return false;

    return !fs.readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .some((line) => line.trimStart().toUpperCase().startsWith(`USE [${DEFAULT_DATABASE.toUpperCase()}]`));
  });

  assert.deepEqual(missing, [],
    `USE でデータベースを切り替えていないスクリプト : ${missing.join(', ')}`);
});

test('既定のデータベース名は、スクリプトが使っている名前と同じ', () => {
  // スクリプト中のこの名前を、会社ごとの名前へ置き換えて流す。
  // 食い違うと置換が効かず、全社が同じデータベースを指してしまう。
  const schema = fs.readFileSync(path.join(scriptDir, '01_schema.sql'), 'utf8');
  assert.ok(schema.includes(`USE [${DEFAULT_DATABASE}]`));
});

test('統制データベースのスクリプトは、会社の名前に引きずられない', () => {
  /*
   * 会社ごとの置換は「スクリプト中の ExpenseAccountingDb を差し替える」形で行う。
   * 00_control.sql は会社ごとに流さないので対象外だが、
   * 万一まぎれ込むと統制データベースの名前まで変わってしまう。
   */
  assert.ok(!COMPANY_SCRIPTS.includes('00_control.sql'));
});

test('制約と索引の名前は、データベース全体で重ならない', () => {
  /*
   * 制約と索引の名前はデータベース全体で一意でなければならない。
   * テーブルごとに付けた名前が、別のテーブルのものとぶつかると
   * CREATE TABLE が「その名前のオブジェクトは既にあります」で落ちる。
   *
   * 実際に 07 の DF_bil_cre を DF_bl_cre と書いてしまい、
   * 掲示板 (t_bulletin) が先に使っていた名前と衝突した。
   */
  const found = new Map();

  /* あとの機能で CHECK 制約の許す値を増やすことがある
     (需要区分に SALES_PLAN を足した CK_ppl_dt など)。
     先に DROP してから作り直しているものは、名前のぶつかりではないので数えない。 */
  const redefined = new Set();

  for (const name of COMPANY_SCRIPTS) {
    const file = path.join(scriptDir, name);
    if (!fs.existsSync(file)) continue;

    const sql = fs.readFileSync(file, 'utf8');

    for (const m of sql.matchAll(/DROP\s+CONSTRAINT\s+((?:DF|CK|FK|PK|UQ|IX)_[A-Za-z0-9_]+)/gi)) {
      redefined.add(m[1].toUpperCase());
    }

    for (const m of sql.matchAll(/\b(?:CONSTRAINT|INDEX)\s+((?:DF|CK|FK|PK|UQ|IX)_[A-Za-z0-9_]+)/gi)) {
      const key = m[1].toUpperCase();
      if (!found.has(key)) found.set(key, new Set());
      found.get(key).add(name);
    }
  }

  const duplicated = [...found.entries()]
    .filter(([key]) => !redefined.has(key))
    .filter(([, files]) => files.size > 1)
    .map(([key, files]) => `${key} (${[...files].join(' と ')})`);

  assert.deepEqual(duplicated, [],
    `別のスクリプトと名前がぶつかっています : ${duplicated.join(' / ')}`);
});

test('フィルター付きの索引があるスクリプトは、QUOTED_IDENTIFIER を明示している', () => {
  /*
   * WHERE の付いた UNIQUE INDEX は、QUOTED_IDENTIFIER が ON でないと作れない。
   * アプリの接続は既定で ON だが、sqlcmd で流すと OFF のまま入ってくる。
   * 手で当てたときだけ失敗する、という分かりにくい形になるので、
   * スクリプト側で明示させる。
   */
  const missing = COMPANY_SCRIPTS.filter((name) => {
    const file = path.join(scriptDir, name);
    if (!fs.existsSync(file)) return false;

    const sql = fs.readFileSync(file, 'utf8');
    const hasFiltered = [...sql.matchAll(/CREATE\s+UNIQUE\s+INDEX[^;]*?;/gis)]
      .some((m) => /\bWHERE\b/i.test(m[0]));

    return hasFiltered && !/SET QUOTED_IDENTIFIER ON/i.test(sql);
  });

  assert.deepEqual(missing, [],
    `SET QUOTED_IDENTIFIER ON が要るスクリプト : ${missing.join(', ')}`);
});
