/**
 * G5b (生産計画・所要量・外注・設備負荷・製造小売) の画面を、通常 (1440×860) と狭い窓 (1180×720) で開いて撮り、
 * 狭い窓での部品の重なり・はみ出しとエラーを数える。撮影は tmp/ui-shots-<名前>/G5b_*.png。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_G5b
 *   node tests/G5b.ui.mjs ExpenseAccountingDb_WebTest_G5b 5317
 */

import { startApp, SIZES, overlaps } from './ui/harness.mjs';

const [name, portText] = process.argv.slice(2);
if (!name || !/_WebTest_/.test(name) || !portText) {
  console.error('使い方: node tests/G5b.ui.mjs <複製 DB の名前 (_WebTest_ を含む)> <ポート>');
  process.exit(9);
}

const ROUTES = [
  ['生産計画', '/manufacturing/plan'],
  ['所要量計算', '/manufacturing/mrp'],
  ['設備負荷', '/manufacturing/load'],
  ['外注加工', '/manufacturing/subcontract'],
  ['店舗・店舗在庫', '/spa/stores'],
  ['販売計画', '/spa/sales-plan'],
  ['店舗売上・消化率', '/spa/sell-through'],
];

const app = await startApp({ name, port: Number(portText) });
let problems = 0;
try {
  const page = await app.login('admin');
  for (const [title, route] of ROUTES) {
    for (const [sizeName, size] of [['通常', SIZES.normal], ['狭い窓', SIZES.narrow]]) {
      const errors = await app.visit(page, route, `G5b_${sizeName}_${title}`, size);
      const layout = sizeName === '狭い窓' ? await overlaps(page) : [];
      for (const e of [...errors, ...layout]) {
        problems++;
        console.log(`NG ${sizeName} ${title} : ${e}`);
      }
    }

    // 設備負荷・所要量計算は、デスクトップ版と同じく生産計画の先頭を選んだ状態で開く
    if (route === '/manufacturing/load' || route === '/manufacturing/mrp') {
      // 生産計画の選択欄 (選択肢に計画番号 MPS- が並ぶもの) で、選ばれている計画の番号
      const picked = await page.$$eval('select', (ss) => {
        const sel = ss.find((x) => [...x.options].some((o) => o.text.startsWith('MPS-')));
        return sel && sel.value ? sel.options[sel.selectedIndex].text.split(' ')[0] : '';
      });
      const rowCount = await page.$$eval('table tbody tr', (rs) => rs.length);
      if (!picked) { problems++; console.log(`NG ${title} : 生産計画が選ばれていません`); }
      if (rowCount === 0) { problems++; console.log(`NG ${title} : 表に行が出ていません`); }
      console.log(`${title} : 生産計画 ${picked} / 表の行 ${rowCount}`);
    }

    // 一覧の先頭の行を選んで、詳細 (明細・内訳) まで出した状態も狭い窓で撮る
    const row = await page.$('table tbody tr');
    if (row) {
      await row.click();
      const errors = await app.snapshot(page, `G5b_狭い窓_${title}_行を選択`);
      for (const e of [...errors, ...await overlaps(page)]) {
        problems++;
        console.log(`NG 狭い窓 ${title} (行を選択) : ${e}`);
      }
    }
  }
} finally {
  await app.close();
}

console.log(problems === 0 ? 'OK 問題なし' : `問題 ${problems} 件`);
process.exit(problems === 0 ? 0 : 1);
