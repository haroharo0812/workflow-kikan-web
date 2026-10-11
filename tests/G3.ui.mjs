/**
 * G3 (見積・発注・請求・入金) の画面を、通常・狭い窓・最小の大きさで撮って、重なり・エラーを調べる。
 * 一覧の先頭行をクリックして開く編集画面と、新規作成の画面も撮る。
 *
 *   node tests/G3.ui.mjs ExpenseAccountingDb_WebTest_G3 5314
 */

import { startApp, SIZES, overlaps } from './ui/harness.mjs';

const [name = 'ExpenseAccountingDb_WebTest_G3', port = '5314'] = process.argv.slice(2);

const screens = [
  ['見積', '/procurement/quotation'],
  ['発注', '/procurement/order'],
  ['請求', '/sales/invoice'],
  ['入金', '/sales/receipt'],
];

const app = await startApp({ name, port: Number(port), build: !process.env.G3_NO_BUILD });
const problems = [];
try {
  const page = await app.login('admin');
  for (const [label, route] of screens) {
    for (const [sizeName, size] of Object.entries(SIZES)) {
      const shot = `G3_${label}_${sizeName}`;
      problems.push(...(await app.visit(page, route, shot, size)).map((e) => `${shot}: ${e}`));
      problems.push(...(await overlaps(page)).map((e) => `${shot}: ${e}`));
    }

    // 一覧の先頭行を開く (狭い窓)
    await page.setViewport(SIZES.narrow);
    const row = await page.$('table tbody tr');
    if (row) {
      await row.click({ count: 2 });   // 行のダブルクリックで開く
      const shot = `G3_${label}_編集_narrow`;
      problems.push(...(await app.snapshot(page, shot)).map((e) => `${shot}: ${e}`));
      problems.push(...(await overlaps(page, '.modal button, .modal input, .modal select, .modal textarea, .modal label')).map((e) => `${shot}: ${e}`));
      await page.keyboard.press('Escape');
    }

    // 新規作成 (最初の primary ボタン)
    await app.visit(page, route, `G3_${label}_再表示`, SIZES.narrow);
    const add = await page.$('.btn.primary');
    if (add) {
      await add.click();
      const shot = `G3_${label}_新規_narrow`;
      problems.push(...(await app.snapshot(page, shot)).map((e) => `${shot}: ${e}`));
      problems.push(...(await overlaps(page, '.modal button, .modal input, .modal select, .modal textarea, .modal label')).map((e) => `${shot}: ${e}`));
    }
  }
} finally {
  await app.close();
}

if (problems.length) {
  console.log(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log('G3 の画面: 問題なし');
}
