/**
 * G9a (期日管理・明細検索・導入残高) : C# 版・Java 版で直した不具合を、ブラウザ版でも直したことの確認。
 *
 *   ・明細検索で仕訳以外の種類だけを探すと「'x' の列 1 に列名が指定されませんでした」で止まっていた
 *   ・試算表からのドリルダウンが、未転記の仕訳・次期繰越 (CARRY)・(決算振替を外したときの) 損益振替 (TRANSFER) を
 *     含めてしまい、試算表と合計が合わなかった
 *   ・(ブラウザ版だけ) 試算表の借方・貸方のマスから降りても、両側の明細の差引が出て合計が合わなかった
 *
 * 複製 DB (KIKAN_WEB_TESTDB、既定 ExpenseAccountingDb_WebTest_G9a) に仕訳を 2 本書き込む。本番には触れない。
 *   node --test tests/G9a.fix.test.js
 */

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';

import { Db, closeAllPools } from '../server/src/db/database.js';
import { AuditService } from '../server/src/services/audit.js';
import { MasterService } from '../server/src/services/master.js';
import { ReportService } from '../server/src/services/report.js';
import { JournalService } from '../server/src/services/journal.js';
import { DetailSearchService, SOURCES } from '../server/src/services/detail-search.js';

const NAME = process.env.KIKAN_WEB_TESTDB ?? 'ExpenseAccountingDb_WebTest_G9a';
assert.notEqual(NAME, 'ExpenseAccountingDb', '本番 DB では動かさない');

const db = new Db('.\\SQLEXPRESS', NAME);

// 複製 DB が無いとき (npm test をそのまま流したとき) は飛ばす
const exists = (await db.scalar('SELECT 1 AS ok;').catch(() => null)) != null;
const skip = exists ? false : `複製 DB ${NAME} が無いため飛ばします (node tests/support/testdb.mjs create ${NAME})。`;
const audit = new AuditService(db);
const master = new MasterService(db, audit);
const report = new ReportService(db, master);
const journal = new JournalService(db, audit, master);
const search = new DetailSearchService(db, master);

after(() => closeAllPools());

const WIDE = { from: '2000-01-01', to: '2100-12-31', limit: 5000 };

test('仕訳以外の種類だけでも探せる (列名のエラーで止まらない)', { skip }, async () => {
  for (const s of SOURCES) {
    const f = { ...WIDE, sources: [s.value] };
    const result = await search.search(f);
    assert.ok(result.rows.every((r) => r.sourceType === s.value), s.value);

    const count = await search.count(f);
    const breakdown = await search.breakdown(f);
    assert.equal(count.count, breakdown.reduce((n, b) => n + b.count, 0), s.value);
  }
});

let range;
let actor;

before(async () => {
  const rows = await db.query(
    'SELECT MIN(StartDate) AS S, MAX(EndDate) AS E FROM dbo.m_fiscal_period WHERE FiscalYear = 2026;');
  const d = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
  range = { from: d(rows[0].S), to: d(rows[0].E) };

  actor = (await master.listUsers()).find((u) => u.loginId === 'keiri');
  assert.ok(actor, '経理の利用者がいない');

  const line = (drCr, accountCode, amount) => ({ drCr, accountCode, deptCode: '*', amount });

  /* 未転記の仕訳 (試算表は転記済みだけを集計する) */
  await journal.create(actor, {
    journalDate: '2026-10-11', journalType: 'NORMAL', description: '未転記のテスト (ブラウザ版)',
    lines: [line('D', '6120', 555), line('C', '1120', 555)],
  });

  /* 次期繰越 (CARRY) の仕訳 (試算表は常に除く) */
  const carry = await journal.create(actor, {
    journalDate: '2026-10-11', journalType: 'NORMAL', description: '次期繰越のテスト (ブラウザ版)',
    lines: [line('D', '6120', 777), line('C', '1120', 777)],
  });
  await journal.post(actor, carry.journalId);
  await db.execute('UPDATE dbo.t_journal SET JournalType = N\'CARRY\' WHERE JournalId = @Id;', { Id: carry.journalId });
});

test('試算表の借方・貸方のマスから降りた明細の合計が、決算振替の有無どちらでも試算表と一致する', { skip }, async () => {
  for (const includeTransfer of [false, true]) {
    const tb = await report.getTrialBalance(2026, 1, 13, null, includeTransfer);

    for (const account of ['6120', '1330']) {
      const row = tb.find((r) => r.accountCode === account);
      assert.ok(row, `${account} が試算表に無い`);

      /* 画面 (TrialBalanceView → DrillDown → /details/drilldown) が渡すのと同じ条件 */
      const drill = (drCr) => search.search({
        ...range, accountCode: account, sources: ['JOURNAL'], limit: 5000,
        journalTypes: { includeTransfer }, status: 'POSTED', drCr,
      });

      const debit = await drill('D');
      assert.equal(Math.round(debit.totalAmount), Math.round(row.periodDebit),
        `${account} 借方 (決算振替 ${includeTransfer ? 'あり' : 'なし'})`);

      const credit = await drill('C');
      assert.equal(Math.round(credit.totalAmount) + 0, Math.round(-row.periodCredit) + 0,
        `${account} 貸方 (決算振替 ${includeTransfer ? 'あり' : 'なし'})`);

      for (const r of [...debit.rows, ...credit.rows]) {
        assert.ok(!String(r.description).includes('未転記のテスト'), '未転記の仕訳が出ている');
        assert.ok(!String(r.description).includes('次期繰越のテスト'), '次期繰越の仕訳が出ている');
      }
    }
  }

  /* 損益振替の有無で、試算表の数字が実際に変わること (確かめたことになるように) */
  const off = (await report.getTrialBalance(2026, 1, 13, null, false)).find((r) => r.accountCode === '6120');
  const on = (await report.getTrialBalance(2026, 1, 13, null, true)).find((r) => r.accountCode === '6120');
  assert.notEqual(off.periodCredit, on.periodCredit, '複製 DB に損益振替が無く、確かめられない');
});

test('明細検索の画面 (条件なし) は、今までどおり仕訳の種類や状態で絞らない', { skip }, async () => {
  const result = await search.search({ ...range, accountCode: '6120', sources: ['JOURNAL'], limit: 5000 });
  assert.ok(result.rows.some((r) => String(r.description).includes('未転記のテスト')));
  assert.ok(result.rows.some((r) => String(r.description).includes('次期繰越のテスト')));
});

test('第 1〜12 期間 (決算振替を含む) のドリルダウンは第 13 期間の決算振替を拾わず、第 1〜13・第 13 期間だけでも試算表と一致する', { skip }, async () => {
  const periodDates = async (fromNo, toNo) => {
    const r = await db.first(
      'SELECT MIN(StartDate) AS S, MAX(EndDate) AS E FROM dbo.m_fiscal_period WHERE FiscalYear = 2026 AND PeriodNo BETWEEN @F AND @T;',
      { F: fromNo, T: toNo });
    const d = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
    return { from: d(r.S), to: d(r.E) };
  };

  for (const [fromNo, toNo] of [[1, 12], [1, 13], [13, 13]]) {
    const tb = await report.getTrialBalance(2026, fromNo, toNo, null, true);
    const dates = await periodDates(fromNo, toNo);

    for (const account of ['6120', '1330']) {
      const row = tb.find((r) => r.accountCode === account);
      const net = row ? row.periodDebit - row.periodCredit : 0;

      /* 画面 (/details/drilldown) と同じ条件 : 期間番号・転記済み・決算振替を含む */
      const drill = await search.search({
        ...dates, period: { fiscalYear: 2026, fromPeriod: fromNo, toPeriod: toNo },
        accountCode: account, sources: ['JOURNAL'], limit: 5000,
        journalTypes: { includeTransfer: true }, status: 'POSTED',
      });
      assert.equal(Math.round(drill.totalAmount) + 0, Math.round(net) + 0, `${account} 第 ${fromNo}〜${toNo} 期間`);
    }
  }

  /* 第 13 期間に損益振替があり、1〜12 と 1〜13 で試算表が違うこと (確かめたことになるように) */
  const t12 = (await report.getTrialBalance(2026, 1, 12, null, true)).find((r) => r.accountCode === '6120');
  const t13 = (await report.getTrialBalance(2026, 1, 13, null, true)).find((r) => r.accountCode === '6120');
  assert.notEqual(t12.periodCredit, t13.periodCredit, '第 13 期間に損益振替が無く、確かめられない');
});
