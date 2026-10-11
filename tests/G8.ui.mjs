/**
 * G8 (BI・予算・連結) の画面を、通常の大きさと狭い窓で撮る (tmp/ui-shots-<名前>/G8_*.png)。
 * 全社共通 (*) の予算を開いて部門が「*」のままか、連結精算表が BS から始まるかも確かめる。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_G8
 *   node tests/G8.ui.mjs [名前] [ポート]
 */

import assert from 'node:assert/strict';
import path from 'node:path';
import { repoRoot } from './support/testdb.mjs';

const name = process.argv[2] || 'ExpenseAccountingDb_WebTest_G8';
const port = Number(process.argv[3] || 5320);
process.env.KIKAN_WEB_CONFIG = path.join(repoRoot, 'tmp', `config-${name}.json`);

const { startApp, SIZES } = await import('./ui/harness.mjs');
const { getParent } = await import('../server/src/db/companies.js');
const { servicesFor } = await import('../server/src/services/context.js');
const { closeAllPools } = await import('../server/src/db/database.js');
const Codes = await import('../server/src/lib/codes.js');

/* 連結精算表に出す連結パッケージを、複製 DB に作っておく */
const parent = await getParent();
assert.ok(parent.databaseName.startsWith(name), `複製を向いていない: ${parent.databaseName}`);
const s = servicesFor(parent);
const actor = (await s.master.listUsers()).find((u) => u.loginId === 'keiri');
const year = Number(await s.master.getConfig(Codes.CfgCurrentFiscalYear, '2026')) || 2026;
for (const old of (await s.consolidation.listConsolidations()).filter((c) => c.fiscalYear === year && c.periodNo === 13)) {
  if (old.status === Codes.CnsFixed) await s.consolidation.unfix(actor, old.consolidationId);
  await s.consolidation.delete(actor, old.consolidationId);
}
const id = (await s.consolidation.create(actor, year, 13, '画面テストの連結', `${year + 1}-03-31`)).consolidationId;
for (const c of await s.consolidation.listConsolCompanies(id)) {
  if (c.consolidationScope !== Codes.ConsolNone) await s.consolidation.importOneCompany(id, c.companyCode);
}
await s.consolidation.finishImport(actor, id);
for (const c of await s.consolidation.listConsolCompanies(id)) {
  if (c.consolidationScope !== Codes.ConsolNone) await s.consolidation.extractIntercoFor(id, c.companyCode);
}
await s.consolidation.generateAutoEliminations(actor, id);

const app = await startApp({ name, port });
const errors = [];
try {
  const page = await app.login('admin');
  const screens = [
    ['/bi/budget', '予算入力'], ['/bi/variance', '予実対比'], ['/bi/management', '管理会計'],
    ['/bi/dashboard', '経営ダッシュボード'], ['/bi/export', '分析用データのコピー'],
    ['/report/layout', '帳票レイアウト設定'], ['/group/company', 'グループ会社'],
    ['/group/consolidation', '連結パッケージ'], ['/group/worksheet', '連結精算表'],
    ['/group/bi', '統合BI'], ['/group/tax', '連結税務'], ['/spa/sell-through', '消化率 (横棒の長い名前)'],
  ];
  for (const [route, label] of screens) {
    errors.push(...(await app.visit(page, route, `G8_${label}`, SIZES.normal)).map((e) => `${label}: ${e}`));
    errors.push(...(await app.visit(page, route, `G8_狭い_${label}`, SIZES.narrow)).map((e) => `${label} (狭い): ${e}`));
  }

  /* 全社共通 (*) の予算を開くと、部門は「*」のまま */
  await app.visit(page, '/bi/budget', 'G8_予算入力_一覧', SIZES.normal);
  const opened = await page.evaluate(() => {
    const row = [...document.querySelectorAll('table.grid tbody tr')].find((tr) => tr.textContent.includes('全社共通'));
    if (!row) return false;
    row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    return true;
  });
  assert.ok(opened, '全社共通の予算の行がありません');
  await new Promise((r) => setTimeout(r, 1500));
  errors.push(...await app.snapshot(page, 'G8_予算の編集_全社共通'));
  const dept = await page.evaluate(() => {
    const label = [...document.querySelectorAll('label, .field')].find((l) => l.textContent.trim().startsWith('部門'));
    const sel = label?.querySelector('select') ?? label?.parentElement?.querySelector('select');
    return sel ? sel.value : null;
  });
  assert.equal(dept, '*', '全社共通の予算の部門が「*」になっていない');

  /* 連結精算表は BS (資産) から始まる */
  await app.visit(page, '/group/worksheet', 'G8_連結精算表_選ぶ前', SIZES.normal);
  await page.evaluate((value) => {
    // 画面上部の会社の切り替えではなく、「連結」の選択欄
    const sel = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.textContent.includes('CNS-')));
    const opt = [...sel.options].find((o) => o.value === value) ?? sel.options[sel.options.length - 1];
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, opt.value);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }, String(id));
  await new Promise((r) => setTimeout(r, 3000));
  errors.push(...await app.snapshot(page, 'G8_連結精算表_並び'));
  const firstSection = await page.evaluate(() => {
    const table = [...document.querySelectorAll('table.grid')]
      .find((t) => [...t.querySelectorAll('th')].some((th) => th.textContent.trim() === '区分'));
    return table?.querySelector('tbody tr td')?.textContent?.trim() ?? '';
  });
  console.log('精算表の先頭の区分 :', firstSection);
  assert.equal(firstSection, 'BS', `精算表の先頭が貸借対照表になっていない: ${firstSection}`);
} finally {
  await app.close();
  await s.consolidation.delete(actor, id);
  await closeAllPools();
}

if (errors.length > 0) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log('G8 の画面: エラーなし');
process.exit(0);
