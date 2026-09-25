/**
 * 日付の計算。
 *
 * 業務の日付は `yyyy-MM-dd` の文字列で持ち回る。
 * Date に直すときは必ず時刻を付けてローカル時刻として読む
 * (`new Date('2026-09-15')` は UTC 扱いになり、日本時間では前日になる)。
 */

/** `yyyy-MM-dd` にする。 */
export function iso(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 文字列を Date にする。 */
export function parse(isoDate) {
  return new Date(`${String(isoDate).slice(0, 10)}T00:00:00`);
}

export function addDays(isoDate, days) {
  const d = parse(isoDate);
  d.setDate(d.getDate() + days);
  return iso(d);
}

export function addMonths(isoDate, months) {
  const d = parse(isoDate);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  // 月末をまたぐときは、その月の末日に丸める (1/31 + 1ヶ月 = 2/28)
  d.setDate(Math.min(day, daysInMonth(d.getFullYear(), d.getMonth())));
  return iso(d);
}

export function daysInMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate();
}

/** その月の初日。 */
export function startOfMonth(isoDate) {
  return `${String(isoDate).slice(0, 7)}-01`;
}

/** その月の末日。 */
export function endOfMonth(isoDate) {
  const d = parse(isoDate);
  return iso(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

/** 翌月末。支払条件が決まっていない取引先の既定の支払期日。 */
export function endOfNextMonth(isoDate) {
  const d = parse(isoDate);
  return iso(new Date(d.getFullYear(), d.getMonth() + 2, 0));
}

/**
 * 取引先の支払条件から支払期日を求める。
 *
 * 締日を過ぎた取引は翌月締めになり、そこから「何ヶ月後の何日」で支払う。
 * 条件が登録されていなければ翌月末とする。
 */
export function partnerDueDate(partner, transactionDate) {
  const hasTerms = partner
    && partner.closingDay !== null && partner.closingDay !== undefined
    && partner.paymentMonthOffset !== null && partner.paymentMonthOffset !== undefined
    && partner.paymentDay !== null && partner.paymentDay !== undefined;

  if (!hasTerms) return endOfNextMonth(transactionDate);

  const d = parse(transactionDate);
  const closing = Number(partner.closingDay);

  let closingMonth = new Date(d.getFullYear(), d.getMonth(), 1);
  if (d.getDate() > Math.min(closing, daysInMonth(d.getFullYear(), d.getMonth()))) {
    closingMonth = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  }

  const payMonth = new Date(
    closingMonth.getFullYear(), closingMonth.getMonth() + Number(partner.paymentMonthOffset), 1);
  const day = Math.min(
    Number(partner.paymentDay), daysInMonth(payMonth.getFullYear(), payMonth.getMonth()));

  return iso(new Date(payMonth.getFullYear(), payMonth.getMonth(), day));
}

/** 今日。 */
export function today() {
  return iso(new Date());
}
