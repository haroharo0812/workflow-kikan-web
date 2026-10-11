/**
 * 行のバージョン (RowVer) の比較の不具合の確認 (取りまとめ役)。
 * 以前は `buf(cur.RowVer) !== x.rowVer` (Buffer の参照比較) だったため、画面から既存の行を保存すると
 * 必ず「他の利用者が更新しました」になっていた。中身で比べる sameRowVer に直した。
 * 複製 DB (既定 ExpenseAccountingDb_WebTest_Fix) に向けてサービスを直接呼ぶ。本番には書き込まない。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_Fix
 *   node --test tests/rowver.fix.test.js
 */

import test, { after } from 'node:test';
import assert from 'node:assert/strict';

import { Db, closeAllPools } from '../server/src/db/database.js';
import { sameRowVer } from '../server/src/db/values.js';
import { AuditService } from '../server/src/services/audit.js';
import { MasterService } from '../server/src/services/master.js';
import { ProductService } from '../server/src/services/product.js';
import { TaskService } from '../server/src/services/task.js';

const NAME = process.env.KIKAN_WEB_TESTDB || 'ExpenseAccountingDb_WebTest_Fix';
if (NAME === 'ExpenseAccountingDb') throw new Error('本番の DB では動かさない。');

const masterDb = new Db('.\\SQLEXPRESS', 'master');
const exists = (await masterDb.scalar('SELECT DB_ID(@N) AS id;', { N: NAME }).catch(() => null)) != null;
const skip = exists ? false : `複製 DB ${NAME} が無いため飛ばします。`;

const db = new Db('.\\SQLEXPRESS', NAME);
const audit = new AuditService(db);
const master = new MasterService(db, audit);
const products = new ProductService(db, audit, master);
const tasks = new TaskService(db, audit);
const admin = async () => (await master.listUsers(false)).find((u) => u.loginId === 'admin');

// 画面との受け渡し (JSON) を通した形にする
const viaJson = (x) => JSON.parse(JSON.stringify(x));

after(async () => { await closeAllPools(); });

test('sameRowVer は Buffer・JSON・16 進・base64・配列を中身で比べる', () => {
  const a = Buffer.from([0, 0, 0, 0, 0, 0, 0x12, 0x34]);
  assert.ok(sameRowVer(a, Buffer.from(a)));
  assert.ok(sameRowVer(a, viaJson(a)));
  assert.ok(sameRowVer(a, a.toString('hex')));
  assert.ok(sameRowVer(a, a.toString('base64')));
  assert.ok(sameRowVer(a, [...a]));
  assert.ok(!sameRowVer(a, Buffer.from([0, 0, 0, 0, 0, 0, 0x12, 0x35])));
  assert.ok(!sameRowVer(a, null));
});

test('既存の商品を画面と同じ形で保存でき、古い版では弾かれる', { skip }, async () => {
  const actor = await admin();
  const code = (await products.listProducts(false))[0].productCode;
  const p = viaJson(await products.get(code));
  assert.ok(p.rowVer, '版が返る');
  p.remarks = 'RowVer テスト 1';
  await products.save(actor, p, false); // 直す前は必ずここで「他の利用者が…」
  const after1 = await products.get(code);
  assert.equal(after1.remarks, 'RowVer テスト 1');

  p.remarks = 'RowVer テスト 2'; // p.rowVer は保存前の古い版
  await assert.rejects(products.save(actor, p, false), /他の利用者/);
});

test('既存のタスクを画面と同じ形で保存できる', { skip }, async () => {
  const actor = await admin();
  const list = await tasks.search({});
  if (!list.length) return;
  const t = viaJson(await tasks.get(list[0].taskId));
  t.title = `${t.title}`;
  await tasks.save(actor, t);
  const stale = viaJson(t);
  await assert.rejects(tasks.save(actor, stale), /他の利用者/);
});
