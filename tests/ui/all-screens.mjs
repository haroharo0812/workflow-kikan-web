/**
 * 全画面の通し確認 (ブラウザ版)。
 *
 *   node tests/ui/all-screens.mjs <複製 DB の名前> <ポート> [利用者 ...]
 *
 * 利用者ごとにログインし、メニューに出る機能の画面をすべて開いて、
 * 通常 (1440×860) と狭い窓 (1180×720) で撮る。エラーと、狭い窓での部品の重なり・はみ出しを数える。
 * 問題があれば終了コード 1。
 */

import { startApp, featurePaths, SIZES, overlaps } from './harness.mjs';

const [name, portText, ...users] = process.argv.slice(2);
if (!name || !portText) {
  console.error('使い方: node tests/ui/all-screens.mjs <複製 DB の名前> <ポート> [利用者 ...]');
  process.exit(9);
}

const app = await startApp({ name, port: Number(portText) });
const paths = featurePaths();
let problems = 0;
let opened = 0;

try {
  for (const user of users.length ? users : ['admin', 'keiri', 'yamada', 'suzuki']) {
    const page = await app.login(user);
    // メニューに出ている機能 (サーバーが決める) を、メニュー画面のリンクから集める
    await page.goto(app.base + '/menu', { waitUntil: 'networkidle0' });
    const hrefs = await page.$$eval('a[href]', (as) => [...new Set(as.map((a) => a.getAttribute('href')))]);
    const routes = ['/menu', ...Object.values(paths).filter((p) => hrefs.includes(p))];
    for (const route of [...new Set(routes)]) {
      for (const [sizeName, size] of [['通常', SIZES.normal], ['狭い窓', SIZES.narrow]]) {
        const shot = `${user}_${sizeName}_${route.replace(/\//g, '_')}`;
        const errors = await app.visit(page, route, shot, size);
        opened++;
        const layout = sizeName === '狭い窓' ? await overlaps(page) : [];
        for (const e of [...errors, ...layout]) {
          problems++;
          console.log(`NG ${user} ${sizeName} ${route} : ${e}`);
        }
      }
    }
    await page.close();
  }
} finally {
  await app.close();
}

console.log(`開いた画面: ${opened} / 問題: ${problems}  (撮影: ${app.shots})`);
process.exit(problems ? 1 : 0);
