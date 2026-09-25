/**
 * 給与計算の計算部分。C# 版の PayrollCalculator / PayrollRates に対応する。
 *
 * データベースに触れないため、値を入れるだけで結果を確かめられる。
 *
 * 所得税は源泉徴収税額表 (月額表) を持たず、
 * 「年間の税額を求めて 12 で割る」方法で概算する。
 * 年末調整で精算されることを前提とした近似であり、税額表とは 1 円単位で一致しない。
 * この割り切りは設計書の制約事項にも記載している。
 */

/** 給与計算に使う料率の既定値。システム設定で上書きする。 */
export const DEFAULT_RATES = {
  /** 健康保険料率(%)。労使折半のため本人負担はこの半分。 */
  healthRate: 9.98,
  /** 介護保険料率(%)。対象年齢以上に加算する。労使折半。 */
  careRate: 1.59,
  /** 介護保険料の加算が始まる年齢。 */
  careAge: 40,
  /** 厚生年金保険料率(%)。労使折半。 */
  pensionRate: 18.30,
  /** 雇用保険料率(%)。本人負担分 (折半ではない)。 */
  employmentRate: 0.55,
  /** 時間外手当の割増率(%)。 */
  overtimeRate: 125,
  /** 時間単価を求めるときの月間所定労働時間。 */
  monthlyHours: 160,
  /** 基礎控除 (年額)。 */
  basicDeduction: 480000,
  /** 扶養親族等 1 人あたりの控除 (年額)。 */
  dependentDeduction: 380000,
};

/*============================================================
 * 端数の扱い
 *==========================================================*/

/**
 * 割合を掛ける。
 *
 * C# 版は decimal で計算している。JavaScript の数値は倍精度浮動小数点なので、
 * 100,000 × 1.021 が 102,099.99999999999 になり、切り捨てで 100 円ずれる。
 * 率を整数に直してから掛けて割ることで、この桁落ちを起こさない。
 *
 * @param value   金額
 * @param percent 割合 (%)。小数第 2 位まで
 */
function byPercent(value, percent) {
  const p = Math.round(Number(percent ?? 0) * 100);   // 9.98% → 998
  return (Number(value ?? 0) * p) / 10000;
}

/**
 * 計算の途中で出た 1e-9 程度の誤差を落としてから切り捨てる。
 * 掛け算を整数に直しても、割り算が続くと端数が残るため。
 */
function floorYen(value) {
  return Math.floor(snap(value));
}

function ceilYen(value) {
  return Math.ceil(snap(value));
}

/** ほぼ整数の値を整数に寄せる (誤差 1e-6 まで)。 */
function snap(value) {
  const r = Math.round(value);
  return Math.abs(value - r) < 1e-6 ? r : value;
}

/*============================================================
 * 社会保険
 *==========================================================*/

/** 報酬月額に当たる健康保険の等級を返す。表の外なら上下限の等級を返す。 */
export function findGrade(grades, monthly) {
  if (grades.length === 0) return null;

  const hit = grades.find((g) => matches(g, monthly));
  if (hit) return hit;

  const ordered = [...grades].sort((a, b) => a.standardAmount - b.standardAmount);
  return monthly < ordered[0].lowerAmount ? ordered[0] : ordered[ordered.length - 1];
}

function matches(grade, monthly) {
  return monthly >= grade.lowerAmount
    && (grade.upperAmount === null || grade.upperAmount === undefined || monthly < grade.upperAmount);
}

/** 標準報酬月額。等級表が無いときは報酬月額をそのまま使う。 */
export function standardAmount(grades, monthly) {
  return findGrade(grades, monthly)?.standardAmount ?? monthly;
}

/**
 * 厚生年金の標準報酬月額。健康保険より等級の幅が狭く、
 * 下限・上限の外側は下限額・上限額に丸められる。
 */
export function pensionStandardAmount(grades, monthly) {
  const withPension = grades.filter((g) => g.hasPension)
    .sort((a, b) => a.standardAmount - b.standardAmount);
  if (withPension.length === 0) return standardAmount(grades, monthly);

  const hit = withPension.find((g) => matches(g, monthly));
  if (hit) return hit.standardAmount;

  return monthly < withPension[0].lowerAmount
    ? withPension[0].standardAmount
    : withPension[withPension.length - 1].standardAmount;
}

/** 健康保険料 (本人負担)。介護保険の対象年齢なら介護保険料を上乗せする。 */
export function healthInsurance(standard, rates, age) {
  let rate = Number(rates.healthRate);
  if (age !== null && age !== undefined && age >= rates.careAge) rate += Number(rates.careRate);

  return floorYen(byPercent(standard, rate) / 2);
}

/** 厚生年金保険料 (本人負担)。 */
export function pensionInsurance(pensionStandard, rates) {
  return floorYen(byPercent(pensionStandard, rates.pensionRate) / 2);
}

/** 雇用保険料 (本人負担)。標準報酬ではなく、その月の総支給額にかかる。 */
export function employmentInsurance(totalEarning, rates) {
  return floorYen(byPercent(totalEarning, rates.employmentRate));
}

/*============================================================
 * 時間外手当
 *==========================================================*/

/**
 * 時間外手当。割増賃金の基礎になる手当の合計を月間所定労働時間で割り、
 * 割増率を掛けて時間数を掛ける。1 円未満は切り上げる (本人に不利にしない)。
 */
export function overtime(overtimeBase, hours, rates) {
  if (hours <= 0 || rates.monthlyHours <= 0) return 0;

  const hourly = overtimeBase / rates.monthlyHours;
  return ceilYen(byPercent(hourly, rates.overtimeRate) * hours);
}

/*============================================================
 * 所得税
 *==========================================================*/

/** 給与所得控除額 (年額)。 */
export function employmentIncomeDeduction(annualPayment) {
  if (annualPayment <= 0) return 0;
  if (annualPayment <= 1625000) return Math.min(550000, annualPayment);
  if (annualPayment <= 1800000) return byPercent(annualPayment, 40) - 100000;
  if (annualPayment <= 3600000) return byPercent(annualPayment, 30) + 80000;
  if (annualPayment <= 6600000) return byPercent(annualPayment, 20) + 440000;
  if (annualPayment <= 8500000) return byPercent(annualPayment, 10) + 1100000;
  return 1950000;
}

/** 所得税の速算表 (復興特別所得税を含まない年額)。 */
export function annualIncomeTax(taxableIncome) {
  if (taxableIncome <= 0) return 0;
  if (taxableIncome <= 1950000) return byPercent(taxableIncome, 5);
  if (taxableIncome <= 3300000) return byPercent(taxableIncome, 10) - 97500;
  if (taxableIncome <= 6950000) return byPercent(taxableIncome, 20) - 427500;
  if (taxableIncome <= 9000000) return byPercent(taxableIncome, 23) - 636000;
  if (taxableIncome <= 18000000) return byPercent(taxableIncome, 33) - 1536000;
  if (taxableIncome <= 40000000) return byPercent(taxableIncome, 40) - 2796000;
  return byPercent(taxableIncome, 45) - 4796000;
}

/** 復興特別所得税 (2.1%) を上乗せした税額。 */
export function withReconstructionTax(tax) {
  return byPercent(tax, 102.1);
}

/** 課税される所得金額。1,000 円未満は切り捨てる。 */
export function taxableIncome(annualPayment, socialInsurance, dependents, rates) {
  const deduction = employmentIncomeDeduction(annualPayment)
    + socialInsurance
    + rates.basicDeduction
    + dependents * rates.dependentDeduction;

  const income = annualPayment - deduction;
  return income <= 0 ? 0 : floorYen(income / 1000) * 1000;
}

/**
 * その月の源泉所得税。課税支給額と社会保険料を 12 倍して年間の税額を求め、
 * 12 で割って 10 円未満を切り捨てる。
 */
export function monthlyIncomeTax(taxableEarning, socialInsurance, dependents, rates) {
  const annual = taxableIncome(taxableEarning * 12, socialInsurance * 12, dependents, rates);
  const tax = withReconstructionTax(annualIncomeTax(annual));
  if (tax <= 0) return 0;

  return floorYen(tax / 12 / 10) * 10;
}

/** 年間の源泉徴収税額。源泉徴収票に載せる金額で、100 円未満を切り捨てる。 */
export function annualWithholdingTax(annualPayment, socialInsurance, dependents, rates) {
  const taxable = taxableIncome(annualPayment, socialInsurance, dependents, rates);
  const tax = withReconstructionTax(annualIncomeTax(taxable));
  if (tax <= 0) return 0;

  return floorYen(tax / 100) * 100;
}
