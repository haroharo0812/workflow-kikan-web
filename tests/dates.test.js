/**
 * 日付の計算。
 *
 * 締日・支払月・支払日から支払期日を求める部分は、月末の扱いを間違えると
 * 支払が 1 か月ずれる。月の日数が違う組み合わせを重点的に確かめる。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  addDays, addMonths, daysInMonth, endOfMonth, endOfNextMonth,
  iso, parse, partnerDueDate, startOfMonth,
} from '../server/src/lib/dates.js';

test('日付を足す', () => {
  assert.equal(addDays('2026-09-15', 1), '2026-09-16');
  assert.equal(addDays('2026-09-30', 1), '2026-10-01');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');   // 閏年
});

test('月を足す。行き先に同じ日が無ければ月末に寄せる', () => {
  assert.equal(addMonths('2026-09-15', 1), '2026-10-15');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');   // 2 月に 31 日は無い
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');   // 閏年
  assert.equal(addMonths('2026-03-31', -1), '2026-02-28');
  assert.equal(addMonths('2026-12-15', 1), '2027-01-15');   // 年をまたぐ
});

test('月の日数', () => {
  assert.equal(daysInMonth(2026, 0), 31);    // 1 月
  assert.equal(daysInMonth(2026, 1), 28);    // 2 月
  assert.equal(daysInMonth(2028, 1), 29);    // 閏年の 2 月
  assert.equal(daysInMonth(2026, 3), 30);    // 4 月
});

test('月初と月末', () => {
  assert.equal(startOfMonth('2026-09-15'), '2026-09-01');
  assert.equal(endOfMonth('2026-09-15'), '2026-09-30');
  assert.equal(endOfMonth('2026-02-01'), '2026-02-28');
  assert.equal(endOfNextMonth('2026-01-15'), '2026-02-28');
  assert.equal(endOfNextMonth('2026-12-01'), '2027-01-31');
});

test('文字列と日付を往復しても同じ日になる', () => {
  for (const d of ['2026-01-01', '2026-02-28', '2026-09-15', '2026-12-31']) {
    assert.equal(iso(parse(d)), d);
  }
});

/*============================================================
 * 支払期日
 *==========================================================*/

/** 末日締め・翌月末払い。 */
const END_OF_MONTH = { closingDay: 31, paymentMonthOffset: 1, paymentDay: 31 };

/** 20 日締め・翌月 25 日払い。 */
const DAY_20 = { closingDay: 20, paymentMonthOffset: 1, paymentDay: 25 };

test('支払条件が無ければ翌月末', () => {
  assert.equal(partnerDueDate(null, '2026-09-15'), '2026-10-31');
  assert.equal(partnerDueDate({}, '2026-09-15'), '2026-10-31');
});

test('末日締め・翌月末払い', () => {
  assert.equal(partnerDueDate(END_OF_MONTH, '2026-09-01'), '2026-10-31');
  assert.equal(partnerDueDate(END_OF_MONTH, '2026-09-30'), '2026-10-31');
  // 締日 31 日は、日数の少ない月ではその月の末日として扱う
  assert.equal(partnerDueDate(END_OF_MONTH, '2026-02-28'), '2026-03-31');
});

test('20 日締めは、21 日以降の取引が翌月締めになる', () => {
  assert.equal(partnerDueDate(DAY_20, '2026-09-20'), '2026-10-25');
  assert.equal(partnerDueDate(DAY_20, '2026-09-21'), '2026-11-25');
  assert.equal(partnerDueDate(DAY_20, '2026-09-30'), '2026-11-25');
});

test('支払日が行き先の月に無ければ、その月の末日にする', () => {
  // 末日締め・翌月 31 日払い → 2 月は 28 日
  assert.equal(partnerDueDate(END_OF_MONTH, '2026-01-15'), '2026-02-28');
  assert.equal(partnerDueDate(END_OF_MONTH, '2028-01-15'), '2028-02-29');   // 閏年
});

test('支払月が 2 か月後でも年をまたいで正しく進む', () => {
  const twoMonths = { closingDay: 31, paymentMonthOffset: 2, paymentDay: 10 };

  assert.equal(partnerDueDate(twoMonths, '2026-11-15'), '2027-01-10');
  assert.equal(partnerDueDate(twoMonths, '2026-12-01'), '2027-02-10');
});

test('当月払い (支払月 0) も扱える', () => {
  const sameMonth = { closingDay: 15, paymentMonthOffset: 0, paymentDay: 25 };

  assert.equal(partnerDueDate(sameMonth, '2026-09-10'), '2026-09-25');
  assert.equal(partnerDueDate(sameMonth, '2026-09-16'), '2026-10-25');
});
