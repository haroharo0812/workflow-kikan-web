/**
 * 消費税の計算。C# 版の TaxCalculator / VoucherTaxCalculator に対応する。
 *
 * 税抜経理方式・税込入力が前提。
 *   税額 = 税込額 × 税率 ÷ (1 + 税率)   を明細単位で端数処理
 * 適格請求書発行事業者以外からの課税仕入れは経過措置の控除割合を掛け、
 * 控除できない部分は費用に算入する。
 */

/** 端数処理の指定を読む。 */
export function parseRounding(value) {
  switch (String(value ?? '').trim().toUpperCase()) {
    case 'ROUND': return 'ROUND';
    case 'CEILING': return 'CEILING';
    default: return 'FLOOR';
  }
}

/** 円未満の処理。 */
export function roundYen(value, mode = 'FLOOR') {
  if (mode === 'ROUND') {
    // 会計では 0.5 は絶対値の大きいほうへ寄せる
    return value < 0 ? -Math.round(-value) : Math.round(value);
  }
  if (mode === 'CEILING') return Math.ceil(value);
  return Math.floor(value);
}

/**
 * 税込金額から税額を求める。
 *
 *   税額 = 税込額 × 税率 ÷ (1 + 税率)
 *
 * これをそのまま浮動小数点で計算すると、1,100 円 × 10% が
 * 99.99999999999999 になり、切り捨てで 1 円ずれる。
 * C# 版は decimal で計算しているため、こちらは整数に直して計算する。
 *
 * 税率は小数第 4 位まで (10% → 1000)、金額は銭まで (1 円 → 100) に直し、
 * 分子・分母とも整数にしてから割る。
 */
export function taxFromGross(amount, rate, mode = 'FLOOR') {
  const r = Math.round(Number(rate ?? 0) * 10000);
  if (r <= 0) return 0;

  const sen = Math.round(Number(amount ?? 0) * 100);   // 銭
  const taxSen = (sen * r) / (10000 + r);              // 分子・分母とも整数
  return roundYen(taxSen / 100, mode);
}

/**
 * 金額に割合を掛ける (経過措置の控除割合など)。
 * 上と同じ理由で、割合を整数に直してから計算する。
 */
export function applyRate(amount, rate, mode = 'FLOOR') {
  const r = Math.round(Number(rate ?? 0) * 10000);
  if (r <= 0) return 0;

  const sen = Math.round(Number(amount ?? 0) * 100);
  return roundYen((sen * r) / 10000 / 100, mode);
}

/**
 * 明細 1 件の税額。
 *
 * @param amount        税込金額
 * @param tax           税区分 (taxRate / isDeductible)
 * @param hasInvoiceReg 適格請求書があるか
 * @param transitionRate 適格請求書がない場合の控除割合 (0.8 / 0.5 / 0)
 */
export function calculateTax(amount, tax, hasInvoiceReg, transitionRate, mode = 'FLOOR') {
  const total = Number(amount ?? 0);
  const rate = Number(tax?.taxRate ?? 0);

  if (rate <= 0) {
    // 対象外・非課税・免税 : 税額なし
    return { amount: total, taxAmount: 0, netAmount: total, deductibleTax: 0, nonDeductibleTax: 0 };
  }

  let taxAmount = taxFromGross(total, rate, mode);
  if (taxAmount > total) taxAmount = total;
  const netAmount = total - taxAmount;

  if (!tax.isDeductible) {
    // 仕入税額控除の対象外
    return { amount: total, taxAmount, netAmount, deductibleTax: 0, nonDeductibleTax: taxAmount };
  }

  if (hasInvoiceReg) {
    return { amount: total, taxAmount, netAmount, deductibleTax: taxAmount, nonDeductibleTax: 0 };
  }

  const r = Math.min(Math.max(Number(transitionRate ?? 0), 0), 1);
  const deductible = applyRate(taxAmount, r, mode);
  return {
    amount: total, taxAmount, netAmount,
    deductibleTax: deductible,
    nonDeductibleTax: taxAmount - deductible,
  };
}

/** 費用として計上する額 (税抜額 + 控除対象外消費税)。 */
export function expenseCharge(result) {
  return Number(result.netAmount ?? 0) + Number(result.nonDeductibleTax ?? 0);
}

/** 指定日に適用される経過措置の控除割合。該当がなければ 0。 */
export function findTransitionRate(transitions, date) {
  const d = String(date ?? '').slice(0, 10);
  for (const t of transitions ?? []) {
    if (d >= String(t.startDate).slice(0, 10) && d <= String(t.endDate).slice(0, 10)) {
      return Number(t.deductionRate ?? 0);
    }
  }
  return 0;
}

/**
 * 伝票単位の消費税調整。
 *
 * 明細単位で切り捨てた税額の合計と、伝票全体で計算した税額がずれることがある。
 * 伝票単位を選んだ場合は、税区分ごとに「合計してから 1 回だけ端数処理」し、
 * 差額は<b>その税区分で金額が最大の明細 1 行に寄せる</b> (按分しない)。
 */
export function applyVoucherTax(lines, taxes, mode = 'FLOOR') {
  const byTax = new Map();
  for (const l of lines) {
    if (!byTax.has(l.taxCode)) byTax.set(l.taxCode, []);
    byTax.get(l.taxCode).push(l);
  }

  let adjustment = 0;

  for (const [taxCode, group] of byTax) {
    const tax = taxes.get(taxCode);
    const rate = Number(tax?.taxRate ?? 0);
    if (rate <= 0) continue;

    const lineSum = group.reduce((s, l) => s + Number(l.taxAmount ?? 0), 0);
    const gross = group.reduce((s, l) => s + Number(l.amount ?? 0), 0);
    const voucherTax = taxFromGross(gross, rate, mode);

    const diff = voucherTax - lineSum;
    if (diff === 0) continue;

    // その税区分で金額が最大の明細へ寄せる
    const target = group.reduce((a, b) => (Number(b.amount) > Number(a.amount) ? b : a));
    target.taxAmount = Number(target.taxAmount) + diff;
    target.netAmount = Number(target.amount) - Number(target.taxAmount);
    if (Number(target.deductibleTax) > 0) {
      target.deductibleTax = Number(target.deductibleTax) + diff;
    } else {
      target.nonDeductibleTax = Number(target.nonDeductibleTax) + diff;
    }
    adjustment += diff;
  }

  return adjustment;
}

/** 登録番号 (T + 数字13桁) の形式か。 */
export function isValidInvoiceRegNo(no) {
  const s = String(no ?? '').trim();
  return s.length === 14 && (s[0] === 'T' || s[0] === 't') && /^\d{13}$/.test(s.slice(1));
}
