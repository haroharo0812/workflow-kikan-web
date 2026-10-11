/**
 * RowVer の比較を直した確認 (画面)。既存の商品を開き、備考を書き換えて保存できること
 * (直す前は必ず「他の利用者がこの商品を更新しました」で保存できなかった)。
 * 複製 DB (既定 ExpenseAccountingDb_WebTest_Fix) で、ポート 5323 で起動して撮る。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_Fix
 *   node tests/rowver.ui.mjs
 */

import assert from 'node:assert/strict';
import { startApp, SIZES } from './ui/harness.mjs';
import { Db, closeAllPools } from '../server/src/db/database.js';

const NAME = process.env.KIKAN_WEB_TESTDB || 'ExpenseAccountingDb_WebTest_Fix';
if (NAME === 'ExpenseAccountingDb') throw new Error('本番の DB では動かさない。');
const PORT = 5323;
const TEXT = `画面から保存 ${Date.now() % 100000}`;

const app = await startApp({ name: NAME, port: PORT });
try {
  const page = await app.login('admin');
  await app.visit(page, '/sales/product', 'RowVer_商品一覧', SIZES.narrow);

  const row = await page.$('table.grid tbody tr');
  assert.ok(row, '商品の行がありません');
  const code = (await row.evaluate((e) => e.querySelector('td')?.textContent ?? '')).trim();
  await row.click({ count: 2 });
  await page.waitForSelector('textarea');
  await new Promise((r) => setTimeout(r, 800));

  const remarks = (await page.$$('textarea')).at(-1);
  await remarks.click({ count: 3 });
  await page.keyboard.press('Backspace');
  await remarks.type(TEXT);
  await app.snapshot(page, 'RowVer_商品の編集');

  const save = await page.evaluateHandle(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '保存'));
  await save.click();
  await new Promise((r) => setTimeout(r, 2000));
  const errors = await app.snapshot(page, 'RowVer_商品の保存後');
  assert.deepEqual(errors, [], `保存できません : ${errors.join(' / ')}`);

  const db = new Db('.\\SQLEXPRESS', NAME);
  const saved = await db.scalar('SELECT Remarks FROM dbo.m_product WHERE ProductCode = @C;', { C: code });
  assert.equal(saved, TEXT, `商品 ${code} の備考が保存されていません`);
  console.log(`商品 ${code} を画面から保存できました。`);
} finally {
  await app.close();
  await closeAllPools();
}
