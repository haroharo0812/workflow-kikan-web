/**
 * 画面に出す値の書き方をここに集める。
 * 会計の慣習にそろえる (負数は △、金額は 3 桁区切り、日付は yyyy/MM/dd)。
 */

/** 金額。小数は出さない。 */
export function money(v) {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return '';
  return n < 0
    ? `△${Math.round(Math.abs(n)).toLocaleString('ja-JP')}`
    : Math.round(n).toLocaleString('ja-JP');
}

/** 金額。0 のときは空欄にする (一覧を読みやすくするため)。 */
export function money0(v) {
  const n = Number(v ?? 0);
  return n === 0 ? '' : money(n);
}

/** 数量。小数第 2 位まで、末尾の 0 は落とす。 */
export function qty(v, digits = 2) {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return '';
  return n.toLocaleString('ja-JP', { maximumFractionDigits: digits });
}

/** 率。 */
export function percent(v, digits = 1) {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return '';
  return `${n.toFixed(digits)}%`;
}

/** 日付。`2026-09-15` → `2026/09/15`。 */
export function date(v) {
  if (!v) return '';
  const s = String(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[1]}/${m[2]}/${m[3]}` : s;
}

/** 日時。 */
export function dateTime(v) {
  if (!v) return '';
  const s = String(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}:\d{2})/.exec(s);
  return m ? `${m[1]}/${m[2]}/${m[3]} ${m[4]}` : s;
}

/** 入力欄に入れる `yyyy-MM-dd`。 */
export function isoDate(v) {
  if (!v) return '';
  const s = String(v);
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m ? m[1] : '';
}

/** 今日。 */
export function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 月初。 */
export function monthStart(base = today()) {
  return `${String(base).slice(0, 7)}-01`;
}

/** 何ヶ月か先の同じ日。月末をまたぐときはその月の末日に丸める。 */
export function addMonths(base, months) {
  const d = new Date(`${String(base).slice(0, 10)}T00:00:00`);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));

  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 何日か先の日付。 */
export function addDays(base, days) {
  const d = new Date(`${String(base).slice(0, 10)}T00:00:00`);
  d.setDate(d.getDate() + days);

  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 状態から色を選ぶ。一覧の見た目を機能ごとにばらけさせないため、ここに集める。 */
export function statusTone(status) {
  switch (String(status ?? '').toUpperCase()) {
    case 'DRAFT': case 'PENDING': case 'WAITING': case 'QUEUED': case 'PLANNED':
      return 'gray';
    case 'APPROVED': case 'POSTED': case 'DONE': case 'FIXED': case 'PAID':
    case 'RECEIVED': case 'CLOSED': case 'FINISHED': case 'SETTLED':
      return 'green';
    case 'RETURNED': case 'RUNNING': case 'WIP': case 'PARTIAL': case 'IMPORTING':
    case 'ORDERED': case 'SUPPLIED': case 'SEMI': case 'CALCULATED':
      return 'amber';
    case 'REJECTED': case 'FAILED': case 'CANCELED': case 'REVERSED': case 'OVERDUE':
      return 'red';
    default:
      return 'blue';
  }
}
