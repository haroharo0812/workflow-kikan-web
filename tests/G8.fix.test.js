/**
 * G8 (BI・予算・連結) の不具合修正の確認。C# 版・Java 版で直したものと同じ。
 *
 * 本番には書き込まない。複製 DB (既定 ExpenseAccountingDb_WebTest_G8。環境変数 KIKAN_WEB_TESTDB で変えられる) を
 * `node tests/support/testdb.mjs create <名前>` で作ってから流す。複製が無ければ DB のテストは飛ばす。
 *
 *   node --test tests/G8.fix.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const name = process.env.KIKAN_WEB_TESTDB || 'ExpenseAccountingDb_WebTest_G8';
const configFile = path.join(here, '..', 'tmp', `config-${name}.json`);
const available = fs.existsSync(configFile);

// サーバーの設定は読み込みの時点で決まるので、サービスを読む前に複製を向ける
if (available) process.env.KIKAN_WEB_CONFIG = configFile;

/*============================================================
 * 連結精算表の並び順
 *==========================================================*/

test('連結精算表は貸借対照表を先に並べる', { skip: !available && `複製 DB (${name}) がありません` }, async () => {
  const { getParent } = await import('../server/src/db/companies.js');
  const { servicesFor } = await import('../server/src/services/context.js');
  const { closeAllPools } = await import('../server/src/db/database.js');
  const Codes = await import('../server/src/lib/codes.js');

  const parent = await getParent();
  // 本番を向いていないことを確かめてから書く
  assert.ok(parent.databaseName.startsWith(name), `複製を向いていない: ${parent.databaseName}`);

  const s = servicesFor(parent);
  const actor = (await s.master.listUsers()).find((u) => u.loginId === 'keiri');
  const year = Number(await s.master.getConfig(Codes.CfgCurrentFiscalYear, '2026')) || 2026;

  for (const old of (await s.consolidation.listConsolidations()).filter((c) => c.fiscalYear === year && c.periodNo === 13)) {
    if (old.status === Codes.CnsFixed) await s.consolidation.unfix(actor, old.consolidationId);
    await s.consolidation.delete(actor, old.consolidationId);
  }

  const id = (await s.consolidation.create(actor, year, 13, 'テスト用の連結', `${year + 1}-03-31`)).consolidationId;
  try {
    for (const c of await s.consolidation.listConsolCompanies(id)) {
      if (c.consolidationScope !== Codes.ConsolNone) await s.consolidation.importOneCompany(id, c.companyCode);
    }
    await s.consolidation.finishImport(actor, id);

    const sheet = await s.consolidation.getWorksheet(id);
    assert.ok(sheet.length > 0);
    // 以前は文字列の降順で PL が先に来ていた
    assert.equal(sheet[0].statementType, 'BS');
    const firstPl = sheet.findIndex((r) => r.statementType === 'PL');
    assert.ok(firstPl > 0);
    assert.ok(sheet.slice(firstPl).every((r) => r.statementType === 'PL'));
    // 同じ区分の中は表示順
    const bs = sheet.slice(0, firstPl);
    for (let i = 1; i < bs.length; i++) assert.ok(bs[i - 1].displayOrder <= bs[i].displayOrder);
  } finally {
    await s.consolidation.delete(actor, id);
    await closeAllPools();
  }
});

/*============================================================
 * 予算の部門 (全社共通 *)
 *==========================================================*/

test('予算の部門の選択肢に全社共通 (*) が入っている', { skip: !available && `複製 DB (${name}) がありません` }, async () => {
  // ブラウザ版は画面の選択肢を /api/master/lookups (listDepartments(true, true)) から取るので、
  // C# 版・Java 版にあった「全社共通の予算が先頭の部門に変わる」不具合は無い。それを確かめておく
  const { getParent } = await import('../server/src/db/companies.js');
  const { servicesFor } = await import('../server/src/services/context.js');
  const { closeAllPools } = await import('../server/src/db/database.js');
  const s = servicesFor(await getParent());
  try {
    const depts = await s.master.listDepartments(true, true);
    assert.ok(depts.some((d) => d.deptCode === '*'));
  } finally {
    await closeAllPools();
  }
});
