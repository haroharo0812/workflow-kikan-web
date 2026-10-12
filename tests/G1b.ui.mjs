/**
 * G1b (仕訳・振替伝票・支払) の画面の確認 (実物の Chrome)。
 *
 *   node tests/G1b.ui.mjs ExpenseAccountingDb_WebTest_G1b 5312
 *
 * ・振替伝票・仕訳起票・仕訳一覧・債務支払を、通常 / 狭い窓 / 中身の最小で撮る
 * ・振替伝票で 1,005 円 (10%) × 3 行を「伝票単位」で登録し、明細の税額と調整額 (1 円) を DB で確かめる
 *   (C# 版・Java 版と同じく直した不具合: 明細の税額を 0 で保存し、伝票単位でも計算し直していなかった)
 * 撮影は tmp/ui-shots-<名前>/。
 */

import assert from 'node:assert/strict';
import { startApp, SIZES, overlaps } from './ui/harness.mjs';
import { Db, closeAllPools } from '../server/src/db/database.js';

const [name, portArg] = process.argv.slice(2);
if (!/^ExpenseAccountingDb_WebTest_\w+$/.test(name ?? '')) {
  console.error('使い方: node tests/G1b.ui.mjs ExpenseAccountingDb_WebTest_G1b 5312');
  process.exit(9);
}
const port = Number(portArg ?? 5312);

const app = await startApp({ name, port });
const problems = [];
try {
  const page = await app.login('keiri');

  for (const [route, label] of [
    ['/accounting/voucher', '振替伝票'],
    ['/accounting/journalize', '経費の仕訳起票'],
    ['/accounting/journal', '仕訳一覧'],
    ['/accounting/payable', '債務支払管理'],
  ]) {
    for (const [sizeName, size] of Object.entries(SIZES)) {
      const errors = await app.visit(page, route, `G1b_${label}_${sizeName}`, size);
      problems.push(...errors.map((e) => `${label} (${sizeName}): ${e}`));
      if (sizeName !== 'normal') {
        const o = await overlaps(page);
        problems.push(...o.map((e) => `${label} (${sizeName}) 重なり: ${typeof e === 'string' ? e : JSON.stringify(e)}`));
      }
    }
  }

  /*--- 振替伝票 : 伝票単位で登録 ---*/
  await app.visit(page, '/accounting/voucher', 'G1b_振替伝票_入力前', SIZES.normal);
  const head = await page.$$('.formgrid select');
  await head[1].select('VOUCHER');                        // 消費税の計算 : 伝票単位
  for (const field of await page.$$('.field')) {
    const label = await field.evaluate((e) => e.querySelector('label')?.textContent ?? '');
    if (label === '摘要') { await (await field.$('input')).type('G1b 振替伝票の税額'); break; }
  }

  const rows = await page.$$('table.grid tbody tr');
  for (let i = 0; i < 3; i++) {
    const sel = await rows[i].$$('select');
    await sel[0].select('6210');                          // 借方 : 旅費交通費
    await sel[2].select('T10');                           // 借方 税区分
    const nums = await rows[i].$$('input[type="number"]');
    await nums[0].type('1005');
  }
  {
    const sel = await rows[0].$$('select');
    await sel[3].select('1110');                          // 貸方 : 現金
    const nums = await rows[0].$$('input[type="number"]');
    await nums[1].type('3015');
  }
  await app.snapshot(page, 'G1b_振替伝票_入力後');

  const [saveBtn] = await page.$$('xpath/.//button[contains(., "登録 (未転記)")]');
  await saveBtn.click();
  await page.waitForFunction(() => /を登録しました/.test(document.body.innerText), { timeout: 60000 });
  const after = await app.snapshot(page, 'G1b_振替伝票_登録後');
  problems.push(...after.map((e) => `振替伝票の登録: ${e}`));

  const note = await page.evaluate(() => document.body.innerText.match(/JNL-\S+ を登録しました。[^\n]*/)?.[0] ?? '');
  console.log(note);
  assert.match(note, /伝票単位で計算・調整額 1 円/);

  const no = note.split(' ')[0];
  const db = new Db('.\\SQLEXPRESS', name);
  const j = await db.first('SELECT JournalId, TaxCalcMode, TaxAdjustment FROM dbo.t_journal WHERE JournalNo = @No;', { No: no });
  const lines = await db.query('SELECT TaxAmount FROM dbo.t_journal_line WHERE JournalId = @Id ORDER BY [LineNo];', { Id: j.JournalId });
  assert.equal(String(j.TaxCalcMode).trim(), 'VOUCHER');
  assert.equal(Number(j.TaxAdjustment), 1);
  assert.deepEqual(lines.map((l) => Number(l.TaxAmount)), [92, 91, 91, 0]);   // 借方 3 行 → 貸方 (登録は借方が先)
  console.log('DB:', no, j.TaxCalcMode, Number(j.TaxAdjustment), lines.map((l) => Number(l.TaxAmount)));
} finally {
  await app.close();
  await closeAllPools();
}

if (problems.length) {
  console.error('問題:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('G1b 画面の確認 : 問題なし');
