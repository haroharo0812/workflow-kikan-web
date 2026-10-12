/**
 * G9a (手形・債権管理 / 期日管理 / 明細検索 / 導入残高 / 試算表からのドリルダウン) の画面の確認。
 * 実物の Chrome で開いて撮る (tmp/ui-shots-<名前>/)。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_G9a
 *   node tests/G9a.ui.mjs ExpenseAccountingDb_WebTest_G9a 5321
 *
 * 1. 4 画面を通常と狭い窓 (1180×720・890×610) で開き、エラーと重なりが無いことを確かめる。
 * 2. 試算表の借方・貸方のマスから明細へ降り、「集計と一致」と出ることを確かめる
 *    (未転記の仕訳を 1 本入れておく。決算振替を含む / 含まない の両方)。
 * 3. 明細検索で内訳の「手形・債権」(仕訳以外) を押して、その種類だけの一覧がエラーなく出ることを確かめる。
 */
import assert from 'node:assert/strict';
import { startApp, SIZES, overlaps } from './ui/harness.mjs';
import { Db, closeAllPools } from '../server/src/db/database.js';
import { AuditService } from '../server/src/services/audit.js';
import { MasterService } from '../server/src/services/master.js';
import { JournalService } from '../server/src/services/journal.js';

const [name = 'ExpenseAccountingDb_WebTest_G9a', port = '5321'] = process.argv.slice(2);
if (!/_WebTest_/.test(name)) throw new Error('複製 DB の名前を指定してください');

/* 未転記の仕訳を 1 本 (試算表は転記済みだけを集計するので、明細にも出てはいけない) */
const db = new Db('.\\SQLEXPRESS', name);
const audit = new AuditService(db);
const master = new MasterService(db, audit);
const keiri = (await master.listUsers()).find((u) => u.loginId === 'keiri');
const today = new Date().toISOString().slice(0, 10);
await new JournalService(db, audit, master).create(keiri, {
  journalDate: today, journalType: 'NORMAL', description: '未転記のテスト (画面)',
  lines: [
    { drCr: 'D', accountCode: '6120', deptCode: '*', amount: 444 },
    { drCr: 'C', accountCode: '1120', deptCode: '*', amount: 444 },
  ],
});
await closeAllPools();

const app = await startApp({ name, port: Number(port) });
const problems = [];
try {
  const page = await app.login('admin');

  /*--- 1. 画面を 3 つの大きさで ---*/
  for (const [route, shot] of [
    ['/finance/note', '手形・債権管理'], ['/finance/due', '期日管理'],
    ['/report/detail', '明細検索'], ['/accounting/opening', '導入残高'],
  ]) {
    for (const [sizeName, size] of Object.entries(SIZES)) {
      const errors = await app.visit(page, route, `G9a_${shot}_${sizeName}`, size);
      problems.push(...errors.map((e) => `${shot} ${sizeName}: ${e}`));
      if (sizeName !== 'minimum') problems.push(...(await overlaps(page)).map((e) => `${shot} ${sizeName}: ${e}`));
    }
  }

  /*--- 2. 試算表から明細へ降りる ---*/
  const drillFoot = async (account, column, shot) => {
    const clicked = await page.$$eval('table tbody tr', (trs, acc, col) => {
      const tr = trs.find((t) => t.querySelector('td')?.textContent.trim() === acc);
      const td = tr?.querySelectorAll('td')[col];
      if (!td || !td.classList.contains('drillcell')) return false;
      td.click();
      return true;
    }, account, column);
    if (!clicked) return null;
    await page.waitForSelector('.drill-foot b', { timeout: 60000 });
    await new Promise((r) => setTimeout(r, 500));
    const foot = await page.$eval('.drill-foot', (e) => e.textContent);
    problems.push(...(await app.snapshot(page, shot)).map((e) => `${shot}: ${e}`));
    const rows = await page.$$eval('.modal table tbody tr', (trs) => trs.map((t) => t.textContent));
    if (rows.some((t) => t.includes('未転記のテスト'))) problems.push(`${shot}: 未転記の仕訳が明細に出ている`);
    /* 閉じる */
    await page.$$eval('.modal button', (bs) => bs.find((b) => b.textContent.trim() === '閉じる')?.click());
    await new Promise((r) => setTimeout(r, 300));
    return foot;
  };

  /* 2026 年度の第 1 期間〜toNo 期間にする (第 1〜12 は第 13 期間の決算振替を拾わないこと) */
  const setPeriods = async (toNo) => {
    const selects = await page.$$('select');
    const kinds = await Promise.all(selects.map((s) => s.evaluate((e) => [...e.options].map((o) => o.text).join('|'))));
    const yearSel = selects[kinds.findIndex((k) => k.includes('2026年度'))];
    const periodSels = selects.filter((_, i) => kinds[i].includes('決算整理'));
    await yearSel.select('2026');
    await new Promise((r) => setTimeout(r, 800));
    await periodSels[0].select('1');
    await periodSels[1].select(String(toNo));
    await new Promise((r) => setTimeout(r, 1500));
  };

  for (const [include, toNo] of [[false, 13], [true, 13], [true, 12]]) {
    await app.visit(page, '/report/trial', `G9a_試算表_1から${toNo}期間_${include ? '決算振替あり' : '決算振替なし'}`, SIZES.normal);
    await setPeriods(toNo);
    if (include) {
      await page.$$eval('label', (ls) => ls.find((l) => l.textContent.includes('決算振替を含む'))?.querySelector('input')?.click());
      await new Promise((r) => setTimeout(r, 1500));
    }
    const label = `1から${toNo}期間_${include ? '決算振替あり' : '決算振替なし'}`;
    let checked = 0;
    for (const [account, column, side] of [['6120', 3, '借方'], ['6120', 4, '貸方'], ['1120', 3, '借方'], ['1120', 4, '貸方']]) {
      const foot = await drillFoot(account, column, `G9a_試算表ドリルダウン_${label}_${account}_${side}`);
      if (foot === null) continue;
      checked++;
      if (!foot.includes('集計と一致')) problems.push(`試算表 ${label} ${account} ${side}: ${foot.trim()}`);
    }
    if (checked === 0) problems.push(`試算表 ${label}: 明細へ降りられるマスが無い`);
  }

  /*--- 3. 明細検索で、仕訳以外の種類に絞る ---*/
  await app.visit(page, '/report/detail', 'G9a_明細検索_検索前', SIZES.narrow);
  await page.$$eval('button', (bs) => bs.find((b) => b.textContent.trim() === '検索')?.click());
  await page.waitForFunction(() => [...document.querySelectorAll('td')].some((t) => t.textContent.trim() === '手形・債権'),
    { timeout: 60000 });
  await page.$$eval('td', (tds) => tds.find((t) => t.textContent.trim() === '手形・債権')?.click());
  await new Promise((r) => setTimeout(r, 2000));
  problems.push(...(await app.snapshot(page, 'G9a_明細検索_手形で絞る')).map((e) => `明細検索 手形で絞る: ${e}`));
  const kinds = await page.$$eval('table tbody tr td:nth-child(2)', (tds) => tds.map((t) => t.textContent.trim()));
  if (!kinds.includes('手形・債権')) problems.push('明細検索 手形で絞る: 手形・債権の明細が出ていない');
} finally {
  await app.close();
}

console.log(problems.length === 0 ? 'G9a 画面の確認: 問題なし' : `G9a 画面の確認: 問題 ${problems.length} 件\n${problems.join('\n')}`);
assert.deepEqual(problems, []);
