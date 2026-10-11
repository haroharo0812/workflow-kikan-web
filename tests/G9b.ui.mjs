/**
 * G9b (システム管理) の画面の確認 (ブラウザ版)。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_G9b
 *   node tests/G9b.ui.mjs ExpenseAccountingDb_WebTest_G9b 5322
 *
 * 担当の画面を、メイン画面が最小のとき (1180×720) と中の画面の最小 (890×610) で開いて撮り、
 * 部品の重なりが無いことを見る。デモデータ切替は、画面から建設業のデモへ切り替え、
 * 続けて「データ無し」にして、記録の一覧に残ることを確かめる (複製 DB だけ)。
 * 撮影は tmp/ui-shots-<名前>/。
 */

import { startApp, SIZES, overlaps } from './ui/harness.mjs';

const [name = 'ExpenseAccountingDb_WebTest_G9b', port = '5322'] = process.argv.slice(2);
if (/^ExpenseAccountingDb$/i.test(name)) throw new Error('本番では動かさない');

const SCREENS = [
  ['マスタ保守', '/system/master'],
  ['監査ログ', '/system/audit'],
  ['テーブル負荷状況', '/system/db-load'],
  ['データベース使用状況', '/system/db-usage'],
  ['分散処理モニタ', '/system/cluster'],
  ['デモデータ切替', '/system/demo-data'],
];

const failures = [];
const app = await startApp({ name, port: Number(port) });
try {
  const page = await app.login('admin');
  page.on('dialog', (d) => d.accept());

  for (const [title, route] of SCREENS) {
    for (const [sizeName, size] of [['narrow', SIZES.narrow], ['minimum', SIZES.minimum]]) {
      const errors = await app.visit(page, route, `G9b_${title}_${sizeName}`, size);
      failures.push(...errors.map((e) => `${title} (${sizeName}) : ${e}`));
      const ov = await overlaps(page);
      failures.push(...ov.map((o) => `${title} (${sizeName}) 重なり : ${JSON.stringify(o)}`));
    }
  }

  /*--- デモデータ切替 : 画面から建設業 08 へ切り替え、データ無しにする ---*/
  await app.visit(page, '/system/demo-data', 'G9b_デモ_前', SIZES.narrow);
  const picked = await page.$$eval('tr', (rows) => {
    const r = rows.find((x) => x.querySelector('td')?.textContent.trim() === '08');
    if (!r) return false;
    r.click();
    return true;
  });
  if (!picked) failures.push('業種 08 の行が見つかりません');

  const clickByText = async (text) => {
    const ok = await page.$$eval('button', (bs, t) => {
      const b = bs.find((x) => x.textContent.trim() === t && !x.disabled);
      if (!b) return false;
      b.click();
      return true;
    }, text);
    if (!ok) failures.push(`[${text}] が押せません`);
  };

  await clickByText('この業種のデモにする');
  await page.waitForFunction(() => document.body.innerText.includes('のデモに入れ替えました'), { timeout: 600000 })
    .catch(() => failures.push('建設業のデモに入れ替わりません'));
  failures.push(...(await app.snapshot(page, 'G9b_デモ_電気工事に切替')));
  const text1 = await page.evaluate(() => document.body.innerText);
  if (!text1.includes('建設業 (業種別) : 電気工事')) failures.push('いまのデモが「電気工事」になっていません');

  await clickByText('データ無しにする');
  await page.waitForSelector('.modal input[type="text"], .modal input:not([type])', { timeout: 30000 });
  const input = await page.$('.modal input[type="text"], .modal input:not([type])');
  const okDisabled = () => page.$$eval('.modal button', (bs) => bs.find((b) => b.textContent.trim() === '消す')?.disabled);
  if (!(await okDisabled())) failures.push('入力前に [消す] が押せます');
  await input.type('削除');
  if (await okDisabled()) failures.push('決めた語で [消す] が押せません');
  failures.push(...(await app.snapshot(page, 'G9b_デモ_消す確認')));
  failures.push(...(await overlaps(page, '.modal button, .modal input, .modal label')).map((o) => `消す確認の重なり : ${JSON.stringify(o)}`));

  await page.$$eval('.modal button', (bs) => bs.find((b) => b.textContent.trim() === '消す').click());
  await page.waitForFunction(() => document.body.innerText.includes('伝票データを消しました'), { timeout: 600000 })
    .catch(() => failures.push('データ無しになりません'));
  failures.push(...(await app.snapshot(page, 'G9b_デモ_データ無し')));
  const text2 = await page.evaluate(() => document.body.innerText);
  if (!text2.includes('データ無し (本番開始)')) failures.push('いまのデモが「データ無し」になっていません');
} finally {
  await app.close();
}

if (failures.length > 0) {
  console.log(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log('G9b の画面 : 問題なし');
}
