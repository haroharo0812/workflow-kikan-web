/**
 * G4 (EDI 連携・EB データ取込) の画面を、通常・狭い (1180×720)・最小 (890×610) の大きさで開いて撮り、
 * 部品の重なり・はみ出しとエラーが無いことを確かめる。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_G4
 *   node tests/G4.ui.mjs            (撮影は tmp/ui-shots-ExpenseAccountingDb_WebTest_G4/)
 */

import { startApp, SIZES, overlaps } from './ui/harness.mjs';

const NAME = process.env.KIKAN_WEB_TESTDB || 'ExpenseAccountingDb_WebTest_G4';
if (NAME === 'ExpenseAccountingDb') throw new Error('本番の DB では動かさない。');

const app = await startApp({ name: NAME, port: 5315 });
const problems = [];

try {
  const page = await app.login('admin');
  const routes = [
    ['/procurement/edi', 'G4_EDI連携'],
    ['/sales/eb', 'G4_EB入金取込'],
    ['/sales/eb/format', 'G4_EBデータ形式設定'],
  ];

  for (const [route, name] of routes) {
    for (const [sizeName, size] of Object.entries(SIZES)) {
      const shot = `${name}_${sizeName}`;
      problems.push(...(await app.visit(page, route, shot, size)).map((e) => `${shot} : ${e}`));
      if (sizeName !== 'normal') problems.push(...(await overlaps(page)).map((e) => `${shot} : ${e}`));
    }
  }

  // EB 入金取込のタブ (不明一覧・登録済みの名義) と、EDI の実行ログのタブも狭い窓で開く
  for (const [route, tab, name] of [
    ['/sales/eb', '不明一覧', 'G4_EB入金取込_不明一覧_narrow'],
    ['/sales/eb', '登録済みの名義', 'G4_EB入金取込_登録済みの名義_narrow'],
    ['/procurement/edi', '実行ログ', 'G4_EDI実行ログ_narrow'],
  ]) {
    await app.visit(page, route, name, SIZES.narrow);
    const clicked = await page.$$eval('button, [role="tab"], .tab', (els, text) => {
      const t = els.find((e) => e.textContent.trim().startsWith(text));
      if (t) { t.click(); return true; }
      return false;
    }, tab);
    if (!clicked) problems.push(`${name} : タブ「${tab}」が見つからない`);
    problems.push(...(await app.snapshot(page, name)).map((e) => `${name} : ${e}`));
    problems.push(...(await overlaps(page)).map((e) => `${name} : ${e}`));
  }
} finally {
  await app.close();
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('G4 の画面 : 問題なし');
