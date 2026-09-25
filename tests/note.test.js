/**
 * 期日管理 (手形・でんさい・ファクタリング) の検証。
 *
 * データベースに触らず確かめられるところ ——
 * 状態の名前、入力の受け付け方、明細検索の組み立て —— を対象にする。
 * 実データでの通し確認は、別途 API を叩いて行っている。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  InstBill, InstDensai, InstFactoring,
  KindPayable, KindReceivable,
  NoteHeld, NoteSettled, NoteDishonored,
  eventName, instrumentName, kindName, noteStatusName,
} from '../server/src/services/note.js';

import { SOURCES } from '../server/src/services/detail-search.js';

/*============================================================
 * コード値と表示名
 *
 * 画面はここが返す名前をそのまま出すため、
 * 抜けがあると「RECEIVABLE」のような生の値が画面に出てしまう。
 *==========================================================*/

test('区分・種類・状態・できごとに、すべて日本語の名前がある', () => {
  for (const v of [KindReceivable, KindPayable]) {
    assert.notEqual(kindName(v), v, `${v} の名前がない`);
  }
  for (const v of [InstBill, InstDensai, InstFactoring, 'CHECK']) {
    assert.notEqual(instrumentName(v), v, `${v} の名前がない`);
  }
  for (const v of ['HELD', 'ENDORSED', 'DISCOUNTED', 'FACTORED',
    'SETTLED', 'DISHONORED', 'CANCELED']) {
    assert.notEqual(noteStatusName(v), v, `${v} の名前がない`);
  }
  for (const v of ['RECEIVE', 'ISSUE', 'ENDORSE', 'DISCOUNT', 'FACTOR',
    'SETTLE', 'DISHONOR', 'JUMP']) {
    assert.notEqual(eventName(v), v, `${v} の名前がない`);
  }
});

test('知らないコードが来ても、そのまま返して落ちない', () => {
  assert.equal(kindName('UNKNOWN'), 'UNKNOWN');
  assert.equal(noteStatusName(null), '');
  assert.equal(instrumentName(undefined), '');
});

test('状態の名前は取り違えていない', () => {
  assert.equal(noteStatusName(NoteHeld), '保有');
  assert.equal(noteStatusName(NoteSettled), '決済済');
  assert.equal(noteStatusName(NoteDishonored), '不渡');
  assert.equal(kindName(KindReceivable), '受取');
  assert.equal(kindName(KindPayable), '支払');
});

/*============================================================
 * 明細検索の対象
 *==========================================================*/

test('探せる明細の種類は 7 つで、値と名前が揃っている', () => {
  assert.equal(SOURCES.length, 7);

  for (const s of SOURCES) {
    assert.ok(s.value, '値がない');
    assert.ok(s.label, `${s.value} に名前がない`);
    assert.equal(s.value, s.value.toUpperCase(), '値は大文字にそろえる');
  }

  const values = SOURCES.map((s) => s.value);
  assert.equal(new Set(values).size, values.length, '値が重複している');
});

test('伝票の種類は、画面で選ぶものと一致している', () => {
  const values = SOURCES.map((s) => s.value).sort();
  assert.deepEqual(values,
    ['EXPENSE', 'INVOICE', 'JOURNAL', 'NOTE', 'ORDER', 'PAYMENT', 'RECEIPT']);
});

/*============================================================
 * 期日の計算
 *
 * 手形のサイトから期日を出す。月末の扱いを間違えやすい。
 *==========================================================*/

/** 支払日にサイト (日数) を足して期日を出す。 */
function dueFromSite(payDate, siteDays) {
  const d = new Date(`${payDate}T00:00:00`);
  d.setDate(d.getDate() + siteDays);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

test('手形サイトから期日を出す', () => {
  assert.equal(dueFromSite('2026-09-30', 120), '2027-01-28');
  assert.equal(dueFromSite('2026-09-30', 90), '2026-12-29');
  assert.equal(dueFromSite('2026-12-31', 60), '2027-03-01');
});

test('うるう年をまたいでも日数どおりに進む', () => {
  assert.equal(dueFromSite('2028-01-31', 30), '2028-03-01');   // 2028 はうるう年
  assert.equal(dueFromSite('2027-01-31', 30), '2027-03-02');   // 2027 は平年
});

/*============================================================
 * 割引料・手数料
 *
 * 金額は整数でしか持たないため、率から出すときに必ず丸める。
 *==========================================================*/

/** 券面額・年利・残日数から割引料を出す (日割り)。 */
function discountFee(faceAmount, annualRate, days) {
  const rate = Math.round(annualRate * 10000);        // 年利を整数に
  const fee = (faceAmount * rate * days) / (10000 * 365);
  return Math.floor(fee);
}

test('割引料は日割りで出し、1 円未満は切り捨てる', () => {
  assert.equal(discountFee(1000000, 0.024, 90), 5917);
  assert.equal(discountFee(500000, 0.03, 30), 1232);
});

test('割引料が券面額を超えない範囲なら、手取りは必ず正になる', () => {
  const face = 231000;
  const fee = discountFee(face, 0.024, 84);
  assert.ok(fee > 0, '割引料が 0 になっている');
  assert.ok(fee < face, '割引料が券面額以上になっている');
  assert.equal(fee, 1275);
  assert.equal(face - fee, 229725);
});

test('率を先に整数へ直すため、桁落ちで 1 円ずれない', () => {
  /* 素直に書くと 0.1 + 0.2 のような誤差が出る。整数に直してから掛ける */
  const face = 1100000;
  const naive = Math.floor((face * 0.024 * 90) / 365);
  const fixed = discountFee(face, 0.024, 90);
  assert.equal(fixed, naive, 'この値では一致するはず');
  assert.equal(Number.isInteger(fixed), true, '整数になっていない');
});
