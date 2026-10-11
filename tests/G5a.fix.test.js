/**
 * G5a (商品・在庫) で直した不具合の確認。複製 DB (既定 ExpenseAccountingDb_WebTest_G5a) に向けて
 * サービスを直接呼ぶ。本番 (ExpenseAccountingDb) には書き込まない。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_G5a
 *   node --test tests/G5a.fix.test.js
 */

import test, { after } from 'node:test';
import assert from 'node:assert/strict';

import { Db, closeAllPools } from '../server/src/db/database.js';
import { AuditService } from '../server/src/services/audit.js';
import { MasterService } from '../server/src/services/master.js';
import { ProductService } from '../server/src/services/product.js';
import { InventoryService } from '../server/src/services/inventory.js';
import * as Codes from '../server/src/lib/codes.js';

const NAME = process.env.KIKAN_WEB_TESTDB || 'ExpenseAccountingDb_WebTest_G5a';
if (NAME === 'ExpenseAccountingDb') throw new Error('本番の DB では動かさない。');

// 複製が無ければ (npm test で全体を流したときなど) このファイルのテストは飛ばす
const masterDb = new Db('.\\SQLEXPRESS', 'master');
const exists = !!(await masterDb.query('SELECT DB_ID(@N) AS Id;', { N: NAME }))[0]?.Id;
const opts = exists ? {} : { skip: `複製 DB ${NAME} が無いため (node tests/support/testdb.mjs create ${NAME})` };

const db = new Db('.\\SQLEXPRESS', NAME);
const audit = new AuditService(db);
const master = new MasterService(db, audit);
const product = new ProductService(db, audit, master);
const inventory = new InventoryService(db, audit);

const keiri = async () => (await master.listUsers(false)).find((u) => u.loginId === 'keiri');
const today = () => new Date().toISOString().slice(0, 10);

after(async () => { await closeAllPools(); });

test('製造や在庫で使われた商品の削除は業務のメッセージで止める', opts, async () => {
  const actor = await keiri();
  if (!(await product.get('G5A-DEL'))) {
    const p = await product.createNew();
    p.productCode = 'G5A-DEL';
    p.productName = '削除できない商品';
    await product.save(actor, p, true);
  }
  await inventory.receive(actor, 'G5A-DEL', Codes.StockMaterial, 1, 100, today(), 'MANUAL', null, null);

  // 直す前は外部キーの SQL エラー (547) がそのまま出ていた
  await assert.rejects(() => product.delete(actor, 'G5A-DEL'), (e) => {
    assert.equal(e.name, 'BusinessError');
    assert.equal(e.message,
      'この商品は製造ロット・在庫・計画などの記録で使われているため削除できません。使わない場合は「無効」にしてください。');
    return true;
  });
  assert.ok(await product.get('G5A-DEL'));
});

test('在庫の行が無い商品も棚卸で数量を入れられる', opts, async () => {
  const actor = await keiri();
  await db.execute("DELETE FROM dbo.t_inventory_move WHERE ProductCode = N'A1020' AND StockState = N'MATERIAL';");
  await db.execute("DELETE FROM dbo.t_inventory WHERE ProductCode = N'A1020' AND StockState = N'MATERIAL';");
  assert.equal(await inventory.getStock('A1020', Codes.StockMaterial), null);

  // 直す前は履歴だけが残り、在庫の行ができなかった
  await inventory.adjust(actor, 'A1020', Codes.StockMaterial, 3, today(), '初回棚卸');

  const s = await inventory.getStock('A1020', Codes.StockMaterial);
  assert.ok(s);
  assert.equal(Number(s.quantity), 3);
  const moves = await inventory.listMoves({ productCode: 'A1020', stockState: Codes.StockMaterial });
  assert.equal(moves.length, 1);
});
