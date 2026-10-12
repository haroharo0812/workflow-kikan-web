/**
 * G2 (レポート・決算・税務・帳票出力) : C# 版・Java 版で直した不具合が、ブラウザ版に無いことの確認。
 *
 *   帳票 (印刷・Excel) の合計の二重
 *     C# 版・Java 版は画面の「合計」行も明細として出力し、帳票の合計行で二重に足していた。
 *     ブラウザ版の試算表は合計を表の脚 (tfoot) に別に出し、帳票へ渡す行 (rows) には入れていないので、二重にならない。
 *   副題の「年度」の二重
 *     ブラウザ版の副題は年度の数字 (fiscalYear) から組み立てているので、「年度 (期間) 年度」にはならない。
 *
 * 複製 DB (KIKAN_WEB_TESTDB、既定 ExpenseAccountingDb_WebTest_G2) を読むだけ。本番には触れない。
 *   node --test tests/G2.fix.test.js
 */

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Db, closeAllPools } from '../server/src/db/database.js';
import { AuditService } from '../server/src/services/audit.js';
import { MasterService } from '../server/src/services/master.js';
import { ReportService } from '../server/src/services/report.js';
import { defaultReportLayout } from '../server/src/lib/layout-catalog.js';
import { arrange, buildHtml, totalRow } from '../web/src/lib/report-output.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const NAME = process.env.KIKAN_WEB_TESTDB ?? 'ExpenseAccountingDb_WebTest_G2';
assert.notEqual(NAME, 'ExpenseAccountingDb', '本番 DB では動かさない');

const db = new Db('.\\SQLEXPRESS', NAME);
const master = new MasterService(db, new AuditService(db));
const report = new ReportService(db, master);

after(() => closeAllPools());

/* 複製 DB が無いとき (npm test をそのまま流したとき) は、DB を使うテストを飛ばす */
let available = true;
try {
  await db.query('SELECT 1 AS One;');
} catch {
  available = false;
}
const needDb = available ? {} : { skip: `複製 DB ${NAME} がありません (node tests/support/testdb.mjs create ${NAME})` };

/** 画面 (TrialBalanceView) と同じ列キー → 項目の対応。 */
const FIELDS = {
  AccountCode: 'accountCode',
  AccountName: 'accountName',
  OpeningDebit: 'openingDebit',
  OpeningCredit: 'openingCredit',
  PeriodDebit: 'periodDebit',
  PeriodCredit: 'periodCredit',
  TotalDebit: 'totalDebit',
  TotalCredit: 'totalCredit',
  BalanceDebit: 'debitBalance',
  BalanceCredit: 'creditBalance',
};

test('試算表の帳票の合計は画面の合計と一致し、二重に足されない', needDb, async () => {
  const years = await master.listFiscalYears();
  const fy = years.at(-1).fiscalYear ?? years.at(-1).year;
  const all = await report.getTrialBalance(fy, 1, 13);

  /* 画面と同じく、動きのない科目を隠す */
  const rows = all.filter((r) => r.hasActivity || r.rawBalance !== 0);
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.accountName !== '合計'), '帳票へ渡す行に合計行が入っている');

  const columnKeys = Object.keys(FIELDS);
  const arrays = rows.map((r) => columnKeys.map((k) => r[FIELDS[k]]));

  const layout = defaultReportLayout('rep.trial');
  assert.ok(layout.showTotalRow);
  const table = arrange(layout, { columnKeys, rows: arrays });
  assert.equal(table.rows.length, rows.length);

  const total = totalRow(table);
  const screenDebit = rows.reduce((s, r) => s + r.debitBalance, 0);
  const screenCredit = rows.reduce((s, r) => s + r.creditBalance, 0);
  const iDebit = table.columns.findIndex((c) => c.columnKey === 'BalanceDebit');
  const iCredit = table.columns.findIndex((c) => c.columnKey === 'BalanceCredit');
  assert.equal(Math.round(total[iDebit]), Math.round(screenDebit));
  assert.equal(Math.round(total[iCredit]), Math.round(screenCredit));
  assert.equal(Math.round(screenDebit), Math.round(screenCredit), '貸借が一致しない');

  /* 印刷の文書でも合計行は 1 つだけ */
  const html = buildHtml({ layout, table, title: '合計残高試算表', subtitle: `${fy} 年度`, companyName: 'テスト' });
  assert.equal((html.match(/<tfoot>/g) ?? []).length, 1);
  assert.equal((html.match(/>合計</g) ?? []).length, 1);
});

test('帳票の副題は年度の数字から組み立てていて、「年度」が重ならない', () => {
  const views = path.join(here, '..', 'web', 'src', 'views');
  for (const name of ['TrialBalanceView.jsx', 'LedgerView.jsx', 'StatementView.jsx']) {
    const src = fs.readFileSync(path.join(views, name), 'utf8');
    const m = /subtitle=\{`([^`]*)`/.exec(src);
    assert.ok(m, `${name} に副題がありません`);
    assert.match(m[1], /\$\{f\.fiscalYear\} 年度/, `${name} の副題`);
  }
});
