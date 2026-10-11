/**
 * G6 (工事) の画面の確認。複製 DB (ExpenseAccountingDb_WebTest_G6) で、ポート 5318 で起動して撮る。
 * 撮影は tmp/ui-shots-ExpenseAccountingDb_WebTest_G6/G6_*.png。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_G6
 *   node tests/G6.ui.mjs
 */

import assert from 'node:assert/strict';
import { startApp, SIZES } from './ui/harness.mjs';
import { Db, closeAllPools } from '../server/src/db/database.js';

const NAME = process.env.KIKAN_WEB_TESTDB || 'ExpenseAccountingDb_WebTest_G6';
if (NAME === 'ExpenseAccountingDb') throw new Error('本番の DB では動かさない。');
const PORT = 5318;

const PAGES = [
  ['/construction/project', '工事マスタ'],
  ['/construction/labor', '工数入力'],
  ['/construction/progress', '出来高査定'],
  ['/construction/cost', '工事原価管理'],
  ['/construction/estimate', '積算'],
  ['/construction/keishin', '経営事項審査'],
  ['/construction/acceptance', '発注書・請書'],
];

const app = await startApp({ name: NAME, port: PORT });
const failures = [];
try {
  const page = await app.login('admin');

  for (const [route, name] of PAGES) {
    for (const [size, label] of [[SIZES.normal, ''], [SIZES.narrow, '_狭い'], [SIZES.minimum, '_最小']]) {
      const errors = await app.visit(page, route, `G6_${name}${label}`, size);
      failures.push(...errors.map((e) => `${name}${label} : ${e}`));
    }
  }

  // 既存の工事を開いて、JV の構成員を直して保存する (直す前は必ず「他の利用者が更新しました」で保存できなかった)
  await app.visit(page, '/construction/project', 'G6_工事マスタ_編集前', SIZES.narrow);
  const rows = await page.$$('table.grid tbody tr');
  let opened = false;
  for (const r of rows) {
    const t = await r.evaluate((e) => e.textContent);
    if (t.includes('K2026-004')) { await r.click({ count: 2 }); opened = true; break; }
  }
  assert.ok(opened, 'K2026-004 の行がありません');
  await new Promise((r) => setTimeout(r, 1500));
  const tabs = await page.$$('.tabs button');
  for (const b of tabs) {
    if ((await b.evaluate((e) => e.textContent)).includes('JV')) { await b.click(); break; }
  }
  await new Promise((r) => setTimeout(r, 500));
  // 構成員の表の備考 (行の最後の入力欄)
  const remark = await page.evaluateHandle(() => {
    const row = [...document.querySelectorAll('table.grid tbody tr')].find((tr) => tr.querySelectorAll('input.cell').length >= 3);
    const inputs = row ? [...row.querySelectorAll('input.cell')] : [];
    return inputs[inputs.length - 1];
  });
  await remark.click({ count: 3 });
  await remark.type('ブラウザ画面で保存');
  await app.snapshot(page, 'G6_工事の編集_JV入力');
  const save = await page.evaluateHandle(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '保存'));
  await save.click();
  await new Promise((r) => setTimeout(r, 2000));
  const errors = await app.snapshot(page, 'G6_工事の編集_JV保存後');
  failures.push(...errors.map((e) => `JV 保存 : ${e}`));
  const warn = await page.$$eval('.warn-box, .error-text, .toast, [role="alert"]', (els) => els.map((e) => e.textContent.trim()).join(' / ')).catch(() => '');
  assert.ok(!warn.includes('他の利用者'), `保存できません : ${warn}`);

  const db = new Db('.\\SQLEXPRESS', NAME);
  const n = await db.scalar(`
SELECT COUNT(*) AS n FROM dbo.m_project_jv j INNER JOIN dbo.m_project p ON p.ProjectId = j.ProjectId
WHERE p.ProjectCode = N'K2026-004' AND j.Remarks = N'ブラウザ画面で保存';`);
  assert.ok(Number(n) >= 1, 'JV の備考が保存されていません');
} finally {
  await app.close();
  await closeAllPools();
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('G6 の画面: すべて開けて、JV の構成員を保存できました。');
