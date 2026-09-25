/**
 * 給与計算。
 *
 * 社会保険料は等級表から標準報酬月額を引き、労使折半して切り捨てる。
 * 所得税は源泉徴収税額表を持たず、年間の税額を 12 で割る概算である
 * (年末調整で精算する前提。設計書の制約事項にも記載している)。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_RATES, annualIncomeTax, annualWithholdingTax, employmentIncomeDeduction,
  employmentInsurance, findGrade, healthInsurance, monthlyIncomeTax, overtime,
  pensionInsurance, pensionStandardAmount, standardAmount, taxableIncome, withReconstructionTax,
} from '../server/src/services/payroll-calculator.js';

import { compute } from '../server/src/services/payroll.js';

/** 試験用の等級表 (実際の表の一部)。 */
const GRADES = [
  { gradeNo: 1, standardAmount: 58000, lowerAmount: 0, upperAmount: 250000, hasPension: false },
  { gradeNo: 20, standardAmount: 260000, lowerAmount: 250000, upperAmount: 270000, hasPension: true },
  { gradeNo: 30, standardAmount: 500000, lowerAmount: 270000, upperAmount: 515000, hasPension: true },
  { gradeNo: 32, standardAmount: 590000, lowerAmount: 515000, upperAmount: 605000, hasPension: false },
];

test('報酬月額から等級を引く', () => {
  assert.equal(findGrade(GRADES, 260000).gradeNo, 20);
  assert.equal(findGrade(GRADES, 250000).gradeNo, 20);   // 下限はその等級に入る
  assert.equal(findGrade(GRADES, 269999).gradeNo, 20);
  assert.equal(findGrade(GRADES, 270000).gradeNo, 30);   // 上限は次の等級から
});

test('表の外は上下限の等級に丸める', () => {
  assert.equal(findGrade(GRADES, 1).gradeNo, 1);
  assert.equal(findGrade(GRADES, 9999999).gradeNo, 32);
  assert.equal(findGrade([], 300000), null);
});

test('等級表が無ければ報酬月額をそのまま標準報酬とする', () => {
  assert.equal(standardAmount([], 333333), 333333);
  assert.equal(standardAmount(GRADES, 500000), 500000);
});

test('厚生年金の標準報酬は、年金の等級の上限で頭打ちになる', () => {
  // 健康保険は 590,000 の等級まであるが、年金は 500,000 が上限
  assert.equal(standardAmount(GRADES, 600000), 590000);
  assert.equal(pensionStandardAmount(GRADES, 600000), 500000);
});

test('健康保険料は労使折半で切り捨てる', () => {
  // 500,000 × 9.98% ÷ 2 = 24,950
  assert.equal(healthInsurance(500000, DEFAULT_RATES, 30), 24950);
});

test('介護保険は 40 歳から上乗せする', () => {
  // 500,000 × (9.98% + 1.59%) ÷ 2 = 28,925
  assert.equal(healthInsurance(500000, DEFAULT_RATES, 40), 28925);
  assert.equal(healthInsurance(500000, DEFAULT_RATES, 39), 24950);
  // 年齢が分からないときは上乗せしない
  assert.equal(healthInsurance(500000, DEFAULT_RATES, null), 24950);
});

test('厚生年金保険料は労使折半で切り捨てる', () => {
  // 500,000 × 18.30% ÷ 2 = 45,750
  assert.equal(pensionInsurance(500000, DEFAULT_RATES), 45750);
});

test('雇用保険料は標準報酬ではなく、その月の総支給額にかかる', () => {
  // 505,000 × 0.55% = 2,777.5 → 切り捨て
  assert.equal(employmentInsurance(505000, DEFAULT_RATES), 2777);
});

test('時間外手当は 1 円未満を切り上げる (本人に不利にしない)', () => {
  // 320,000 ÷ 160 × 125% × 10h = 25,000
  assert.equal(overtime(320000, 10, DEFAULT_RATES), 25000);
  // 端数が出る場合は切り上げ
  assert.equal(overtime(333333, 1, DEFAULT_RATES), Math.ceil(333333 / 160 * 1.25));
  assert.equal(overtime(320000, 0, DEFAULT_RATES), 0);
});

test('給与所得控除額', () => {
  assert.equal(employmentIncomeDeduction(0), 0);
  assert.equal(employmentIncomeDeduction(500000), 500000);        // 収入が控除額を下回る
  assert.equal(employmentIncomeDeduction(1625000), 550000);
  assert.equal(employmentIncomeDeduction(1800000), 1800000 * 0.40 - 100000);
  assert.equal(employmentIncomeDeduction(3600000), 3600000 * 0.30 + 80000);
  assert.equal(employmentIncomeDeduction(6600000), 6600000 * 0.20 + 440000);
  assert.equal(employmentIncomeDeduction(8500000), 8500000 * 0.10 + 1100000);
  assert.equal(employmentIncomeDeduction(20000000), 1950000);     // 上限
});

test('所得税の速算表', () => {
  assert.equal(annualIncomeTax(0), 0);
  assert.equal(annualIncomeTax(1950000), 1950000 * 0.05);
  assert.equal(annualIncomeTax(3300000), 3300000 * 0.10 - 97500);
  assert.equal(annualIncomeTax(6950000), 6950000 * 0.20 - 427500);
  assert.equal(annualIncomeTax(9000000), 9000000 * 0.23 - 636000);
  assert.equal(annualIncomeTax(18000000), 18000000 * 0.33 - 1536000);
  assert.equal(annualIncomeTax(40000000), 40000000 * 0.40 - 2796000);
  assert.equal(annualIncomeTax(50000000), 50000000 * 0.45 - 4796000);
});

test('復興特別所得税は 2.1%', () => {
  assert.equal(withReconstructionTax(100000), 102100);
});

test('課税所得は 1,000 円未満を切り捨てる', () => {
  const income = taxableIncome(5000000, 700000, 1, DEFAULT_RATES);
  assert.equal(income % 1000, 0);

  // 控除が収入を超えるときは 0
  assert.equal(taxableIncome(500000, 100000, 3, DEFAULT_RATES), 0);
});

test('毎月の源泉所得税は 10 円未満を切り捨てる', () => {
  const tax = monthlyIncomeTax(400000, 60000, 1, DEFAULT_RATES);
  assert.equal(tax % 10, 0);
  assert.ok(tax > 0);

  // 所得が控除の範囲に収まれば 0
  assert.equal(monthlyIncomeTax(50000, 5000, 3, DEFAULT_RATES), 0);
});

test('年間の源泉徴収税額は 100 円未満を切り捨てる', () => {
  const tax = annualWithholdingTax(6000000, 900000, 1, DEFAULT_RATES);
  assert.equal(tax % 100, 0);
  assert.ok(tax > 0);
});

/*============================================================
 * 1 人分の給与計算
 *==========================================================*/

/** 給与項目マスタ (計算に使う設定だけ)。 */
const ITEMS = new Map(Object.entries({
  BASIC: { payItemCode: 'BASIC', payItemName: '基本給', itemType: 'EARNING', displayOrder: 10, isTaxable: true, isInsuranceBase: true, isOvertimeBase: true },
  POSITION: { payItemCode: 'POSITION', payItemName: '役職手当', itemType: 'EARNING', displayOrder: 20, isTaxable: true, isInsuranceBase: true, isOvertimeBase: true },
  FAMILY: { payItemCode: 'FAMILY', payItemName: '家族手当', itemType: 'EARNING', displayOrder: 30, isTaxable: true, isInsuranceBase: true, isOvertimeBase: false },
  OVERTIME: { payItemCode: 'OVERTIME', payItemName: '時間外手当', itemType: 'EARNING', displayOrder: 40, isTaxable: true, isInsuranceBase: true, isOvertimeBase: false },
  COMMUTE: { payItemCode: 'COMMUTE', payItemName: '通勤手当', itemType: 'EARNING', displayOrder: 50, isTaxable: false, isInsuranceBase: true, isOvertimeBase: false },
  HEALTH: { payItemCode: 'HEALTH', payItemName: '健康保険料', itemType: 'DEDUCTION', displayOrder: 60 },
  PENSION: { payItemCode: 'PENSION', payItemName: '厚生年金保険料', itemType: 'DEDUCTION', displayOrder: 70 },
  EMPINS: { payItemCode: 'EMPINS', payItemName: '雇用保険料', itemType: 'DEDUCTION', displayOrder: 80 },
  INCOMETAX: { payItemCode: 'INCOMETAX', payItemName: '源泉所得税', itemType: 'DEDUCTION', displayOrder: 90 },
  RESTAX: { payItemCode: 'RESTAX', payItemName: '住民税', itemType: 'DEDUCTION', displayOrder: 100 },
  OTHERDED: { payItemCode: 'OTHERDED', payItemName: 'その他控除', itemType: 'DEDUCTION', displayOrder: 110 },
}));

/** 41 歳・基本給 42 万・役職手当 5 万・家族手当 2 万・通勤 1.5 万の社員。 */
function employee(extra = {}) {
  return {
    employeeId: 1,
    birthDate: '1985-04-01',
    basicSalary: 420000,
    positionAllowance: 50000,
    commuteAllowance: 15000,
    dependentCount: 1,
    hasSpouse: false,
    healthInsured: true,
    pensionInsured: true,
    employmentInsured: true,
    residentTax: 24000,
    isManagerPosition: false,
    fixedPays: [{ payItemCode: 'FAMILY', amount: 20000, validFrom: null, validTo: null }],
    ...extra,
  };
}

test('1 人分の給与を計算する', () => {
  const r = compute(employee(), DEFAULT_RATES, GRADES, ITEMS, '2026-10-25', 0, 0);

  // 支給 : 420,000 + 50,000 + 20,000 + 15,000
  assert.equal(r.totalEarning, 505000);
  // 通勤手当は非課税
  assert.equal(r.taxableEarning, 490000);
  // 標準報酬 500,000 (505,000 は 485,000〜515,000 の等級)
  assert.equal(r.insuranceBase, 500000);
  // 41 歳なので介護保険料を上乗せ
  assert.equal(r.healthInsurance, 28925);
  assert.equal(r.pensionInsurance, 45750);
  assert.equal(r.employmentInsurance, 2777);
  assert.equal(r.residentTax, 24000);
  assert.equal(r.netPay, r.totalEarning - r.totalDeduction);
});

test('39 歳なら介護保険料は付かない', () => {
  const r = compute(employee({ birthDate: '1987-04-01' }),
    DEFAULT_RATES, GRADES, ITEMS, '2026-10-25', 0, 0);

  assert.equal(r.healthInsurance, 24950);
});

test('社会保険に加入していなければ保険料は 0', () => {
  const r = compute(
    employee({ healthInsured: false, pensionInsured: false, employmentInsured: false }),
    DEFAULT_RATES, GRADES, ITEMS, '2026-10-25', 0, 0);

  assert.equal(r.healthInsurance, 0);
  assert.equal(r.pensionInsurance, 0);
  assert.equal(r.employmentInsurance, 0);
  assert.equal(r.socialInsurance, 0);
});

test('時間外手当は、割増賃金の基礎になる手当だけから計算する', () => {
  const r = compute(employee(), DEFAULT_RATES, GRADES, ITEMS, '2026-10-25', 10, 0);

  // 基礎は基本給 420,000 + 役職手当 50,000 = 470,000 (家族手当・通勤手当は入らない)
  const expected = Math.ceil(470000 / 160 * 1.25 * 10);
  const line = r.lines.find((l) => l.payItemCode === 'OVERTIME');

  assert.equal(line.amount, expected);
  assert.equal(r.totalEarning, 505000 + expected);
});

test('管理監督者には時間外手当を付けない', () => {
  const r = compute(employee({ isManagerPosition: true }),
    DEFAULT_RATES, GRADES, ITEMS, '2026-10-25', 20, 0);

  assert.equal(r.lines.some((l) => l.payItemCode === 'OVERTIME'), false);
  assert.equal(r.totalEarning, 505000);
});

test('基本給・役職手当・通勤手当は固定支給に入れても二重に足さない', () => {
  const dup = employee({
    fixedPays: [
      { payItemCode: 'BASIC', amount: 999999, validFrom: null, validTo: null },
      { payItemCode: 'COMMUTE', amount: 999999, validFrom: null, validTo: null },
      { payItemCode: 'FAMILY', amount: 20000, validFrom: null, validTo: null },
    ],
  });

  const r = compute(dup, DEFAULT_RATES, GRADES, ITEMS, '2026-10-25', 0, 0);
  assert.equal(r.totalEarning, 505000);
});

test('固定支給は有効期間の外なら足さない', () => {
  const past = employee({
    fixedPays: [{
      payItemCode: 'FAMILY', amount: 20000, validFrom: '2020-04-01', validTo: '2021-03-31',
    }],
  });

  const r = compute(past, DEFAULT_RATES, GRADES, ITEMS, '2026-10-25', 0, 0);
  assert.equal(r.totalEarning, 485000);   // 家族手当の 20,000 が入らない
});

test('その他控除は差引支給額から引かれる', () => {
  const a = compute(employee(), DEFAULT_RATES, GRADES, ITEMS, '2026-10-25', 0, 0);
  const b = compute(employee(), DEFAULT_RATES, GRADES, ITEMS, '2026-10-25', 0, 3000);

  assert.equal(b.totalDeduction - a.totalDeduction, 3000);
  assert.equal(a.netPay - b.netPay, 3000);
});
