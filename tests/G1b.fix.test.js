/**
 * G1b (仕訳・振替伝票・支払) の不具合修正の確認。
 *
 * C# 版・Java 版と同じ不具合: 振替伝票は明細の消費税額を 0 で保存し、「伝票単位」を選んでも
 * 計算し直していなかった (伝票単位の試算では税額全体が差額になっていた)。
 * JournalService.prepareVoucherTax / previewVoucherTax を、本番の複製 DB に向けて直接呼んで確かめる。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_G1b
 *   set G1B_TESTDB=ExpenseAccountingDb_WebTest_G1b && node --test tests/G1b.fix.test.js
 *
 * G1B_TESTDB が無いとき (npm test) は飛ばす。本番 (ExpenseAccountingDb) には向けない。
 */

import test, { after } from 'node:test';
import assert from 'node:assert/strict';

import { Db, closeAllPools } from '../server/src/db/database.js';
import { AuditService } from '../server/src/services/audit.js';
import { MasterService } from '../server/src/services/master.js';
import { JournalService } from '../server/src/services/journal.js';

const NAME = process.env.G1B_TESTDB ?? '';
const skip = !/^ExpenseAccountingDb_WebTest_\w+$/.test(NAME) && '複製 DB (G1B_TESTDB) が指定されていないため飛ばす';

let svc;
function services() {
  if (!svc) {
    const db = new Db('.\\SQLEXPRESS', NAME);
    const audit = new AuditService(db);
    const master = new MasterService(db, audit);
    svc = { db, master, journal: new JournalService(db, audit, master) };
  }
  return svc;
}

after(async () => { if (!skip) await closeAllPools(); });

const line = (drCr, accountCode, amount, taxCode = null, taxAmount = 0) =>
  ({ drCr, accountCode, deptCode: '*', partnerCode: null, amount, taxCode, taxAmount, description: null });

/**
 * 1,005 円 (税込・10%) × 3 行 / 現金 3,015 円。
 * 明細単位 : floor(1,005 × 10/110) = 91 × 3 = 273、伝票単位 : floor(3,015 × 10/110) = 274 → 差 1 円。
 */
const sample = (taxCalcMode = 'LINE') => ({
  journalId: 0, journalNo: '', journalDate: '2026-09-14', journalType: 'NORMAL',
  description: 'G1b 振替伝票の税額', status: 'DRAFT', taxCalcMode, taxAdjustment: 0,
  sourceType: null, sourceId: null, reversalOfId: null, rowVer: null,
  lines: [
    line('D', '6210', 1005, 'T10'),
    line('C', '1110', 3015),
    line('D', '6210', 1005, 'T10'),
    line('D', '6210', 1005, 'T10'),
  ],
});

const taxes = (j) => j.lines.map((l) => Number(l.taxAmount));

test('明細単位 : 振替伝票の明細に消費税額を入れる (0 で保存しない)', { skip }, async () => {
  const j = await services().journal.prepareVoucherTax(sample('LINE'), null, 'LINE');
  assert.deepEqual(taxes(j), [91, 0, 91, 91]);
  assert.equal(j.taxCalcMode, 'LINE');
  assert.equal(j.taxAdjustment, 0);
});

test('伝票単位 : 調整額は明細単位との端数の差だけになる', { skip }, async () => {
  const j = await services().journal.prepareVoucherTax(sample('VOUCHER'), null, 'LINE');
  assert.equal(j.taxCalcMode, 'VOUCHER');
  assert.equal(j.taxAdjustment, 1);              // 修正前は 0 (計算し直していなかった)
  assert.equal(taxes(j).reduce((a, b) => a + b, 0), 274);
});

test('伝票単位の試算も、明細単位の税額を基準に差を出す', { skip }, async () => {
  const r = await services().journal.previewVoucherTax(sample('VOUCHER'));
  assert.equal(r.adjustment, 1);                 // 修正前は 274 (税額全体)
});

test('開いたときと同じ明細は元の税額を使う / 伝票単位から明細単位に戻すと寄せた分を外す', { skip }, async () => {
  const { journal } = services();
  const loaded = [line('D', '6210', 1005, 'T10', 80)];
  const j = await journal.prepareVoucherTax(sample('LINE'), loaded, 'LINE');
  assert.deepEqual(taxes(j), [80, 0, 91, 91]);   // 同じ明細は 1 回だけ使う

  const loadedVoucher = [line('D', '6210', 1005, 'T10', 92), line('C', '1110', 3015),
    line('D', '6210', 1005, 'T10', 91), line('D', '6210', 1005, 'T10', 91)];
  const back = await journal.prepareVoucherTax(sample('LINE'), loadedVoucher, 'VOUCHER');
  assert.deepEqual(taxes(back), [91, 0, 91, 91]);
  assert.equal(back.taxAdjustment, 0);
});

test('伝票単位で登録すると税額と調整額が DB に残る', { skip }, async () => {
  const { journal, master } = services();
  const keiri = (await master.listUsers(false)).find((u) => u.loginId === 'keiri');
  const j = await journal.prepareVoucherTax(sample('VOUCHER'), null, 'LINE');
  const saved = await journal.create(keiri, j);

  const got = await journal.get(saved.journalId);
  assert.equal(got.taxCalcMode, 'VOUCHER');
  assert.equal(got.taxAdjustment, 1);
  assert.equal(got.lines.reduce((s, l) => s + Number(l.taxAmount), 0), 274);
  assert.deepEqual(got.lines.map((l) => Number(l.taxAmount)), [92, 0, 91, 91]);
});
