/**
 * SQL の組み立て。
 *
 * C# 版の SQL をそのまま持ってこられるよう `@Name` を書けるようにし、
 * 実行時に ODBC の `?` へ直している。文字列リテラルやコメントの中の `@` や、
 * `@@ROWCOUNT` のような組み込み変数を書き換えてしまうと SQL が壊れるため、
 * そこを重点的に確かめる。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { bind, toSqlDate, toSqlDateTime } from '../server/src/db/database.js';

test('@Name を ? に直し、出てくる順に値を並べる', () => {
  const r = bind('SELECT * FROM t WHERE A = @Id AND B = @Name;', { Id: 1, Name: 'あ' });

  assert.equal(r.text.match(/\?/g).length, 2);
  assert.deepEqual(r.values, [1, 'あ']);
  assert.equal(r.text.includes('@'), false);
});

test('同じ名前を 2 回書いたら、値も 2 回渡す', () => {
  const r = bind('SELECT * FROM t WHERE A = @Id OR B = @Id;', { Id: 7 });

  assert.equal(r.text.match(/\?/g).length, 2);
  assert.deepEqual(r.values, [7, 7]);
});

test('値に合わせて型を明示する', () => {
  assert.ok(bind('SELECT @X;', { X: 1 }).text.includes('AS INT'));
  assert.ok(bind('SELECT @X;', { X: 1.5 }).text.includes('AS DECIMAL'));
  assert.ok(bind('SELECT @X;', { X: 'あ' }).text.includes('AS NVARCHAR'));
  assert.ok(bind('SELECT @X;', { X: true }).text.includes('AS BIT'));
  assert.ok(bind('SELECT @X;', { X: 3000000000 }).text.includes('AS BIGINT'));
  assert.ok(bind('SELECT @X;', { X: new Date(2026, 8, 15) }).text.includes('AS DATETIME2'));
});

test('NULL はパラメーターにせず、そのまま NULL と書く', () => {
  // `(@X IS NULL OR Col = @X)` の形は、型が決まらないと ODBC が実行できない
  const r = bind('SELECT * FROM t WHERE (@X IS NULL OR Col = @X);', { X: null });

  assert.equal(r.values.length, 0);
  assert.equal(r.text, 'SELECT * FROM t WHERE (NULL IS NULL OR Col = NULL);');
});

test('undefined は NULL として扱う', () => {
  const r = bind('SELECT @X;', { X: undefined });

  assert.equal(r.values.length, 0);
  assert.ok(r.text.includes('NULL'));
});

test('真偽値は 0 / 1 にする', () => {
  assert.deepEqual(bind('SELECT @X;', { X: true }).values, [1]);
  assert.deepEqual(bind('SELECT @X;', { X: false }).values, [0]);
});

test('文字列リテラルの中の @ は書き換えない', () => {
  // 摘要に「@」が入る SQL があるため
  const sql = "SELECT * FROM t WHERE Note = N'a@b.example' AND Id = @Id;";
  const r = bind(sql, { Id: 1 });

  assert.ok(r.text.includes("N'a@b.example'"));
  assert.equal(r.values.length, 1);
});

test("'' で継続する文字列リテラルも 1 つとして読む", () => {
  const sql = "SELECT N'it''s @here' AS X, @Id AS Y;";
  const r = bind(sql, { Id: 1 });

  assert.ok(r.text.includes("N'it''s @here'"));
  assert.equal(r.values.length, 1);
});

test('行コメントとブロックコメントの中は書き換えない', () => {
  const sql = `
-- @Comment は書き換えない
/* @Block も書き換えない */
SELECT @Id;`;

  const r = bind(sql, { Id: 1 });

  assert.ok(r.text.includes('-- @Comment'));
  assert.ok(r.text.includes('/* @Block'));
  assert.equal(r.values.length, 1);
});

test('@@ROWCOUNT などの組み込み変数はそのまま通す', () => {
  const sql = `
UPDATE t SET A = @A WHERE B = @B;
IF @@ROWCOUNT = 0 INSERT INTO t VALUES (@A, @B);`;

  const r = bind(sql, { A: 1, B: 'x' });

  assert.ok(r.text.includes('@@ROWCOUNT'));
  assert.deepEqual(r.values, [1, 'x', 1, 'x']);
});

test('@@VERSION・@@SERVERNAME もそのまま通す', () => {
  assert.equal(bind('SELECT @@VERSION AS V;', {}).text, 'SELECT @@VERSION AS V;');
  assert.equal(bind('SELECT @@SERVERNAME AS N;', {}).text, 'SELECT @@SERVERNAME AS N;');
});

test('値を渡し忘れたら、その場で分かるように投げる', () => {
  assert.throws(() => bind('SELECT @Missing;', {}), /@Missing/);
});

test('日付は SQL Server が確実に解釈できる形にする', () => {
  const d = new Date(2026, 8, 15, 13, 45, 7, 123);

  assert.equal(toSqlDateTime(d), '2026-09-15 13:45:07.123');
  assert.equal(toSqlDate(d), '2026-09-15');
  assert.equal(toSqlDate('2026-09-15'), '2026-09-15');
  assert.equal(toSqlDate(null), null);
});
