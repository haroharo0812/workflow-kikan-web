/**
 * 期日管理・資金繰り。
 *
 * 入金 (請求書・受取証書) と支払 (債務・支払証書) の期日を 1 つに並べ、
 * 「いつ、いくら出入りするか」を見えるようにする。
 *
 * 明細はビュー v_due_schedule が持っている。
 * ここは、そのビューを期間・単位 (月/週) でまとめ直すだけ。
 * 集計と明細で条件がずれないよう、どちらも同じ WHERE を通す。
 */

import { BusinessError } from '../lib/errors.js';
import { dateOnly, int, num, str, text } from '../db/values.js';
import { dueInstrumentName } from './note.js';

/** 期日の明細 1 行ぶん。集計もドリルダウンも、この形で返す。 */
const DUE_SELECT = `
SELECT d.Direction, d.SourceType, d.SourceId, d.SourceNo, d.DueDate,
       d.PartnerCode, d.InstrumentType, d.Amount,
       p.PartnerName,
       d.Description
FROM dbo.v_due_schedule d
LEFT JOIN dbo.m_partner p ON p.PartnerCode = d.PartnerCode`;

const DUE_WHERE = `
WHERE (@From IS NULL OR d.DueDate >= @From)
  AND (@To   IS NULL OR d.DueDate <= @To)
  AND (@Dir  IS NULL OR d.Direction = @Dir)
  AND (@Partner IS NULL OR d.PartnerCode = @Partner)
  AND (@Inst IS NULL OR d.InstrumentType = @Inst)`;

function shapeRow(r) {
  return {
    direction: text(r.Direction),
    directionName: text(r.Direction) === 'IN' ? '入金' : '支払',
    sourceType: text(r.SourceType),
    sourceTypeName: text(r.SourceType) === 'NOTE' ? '証書' :
      text(r.SourceType) === 'INVOICE' ? '請求' : '債務',
    sourceId: int(r.SourceId),
    sourceNo: text(r.SourceNo),
    dueDate: dateOnly(r.DueDate),
    partnerCode: str(r.PartnerCode) || null,
    partnerName: str(r.PartnerName) || null,
    instrumentType: text(r.InstrumentType),
    instrumentName: dueInstrumentName(text(r.InstrumentType)),
    amount: num(r.Amount),
    description: str(r.Description) || null,
  };
}

/** 集計と明細で同じ条件を使うため、1 か所で組み立てる。 */
function params(f) {
  return {
    From: f.from || null,
    To: f.to || null,
    Dir: f.direction || null,
    Partner: f.partnerCode || null,
    Inst: f.instrumentType || null,
  };
}

export class DueScheduleService {
  constructor(db, master) {
    this.db = db;
    this.master = master;
  }

  /**
   * 期日の一覧 (明細)。
   * 集計画面からのドリルダウン先にもなる。
   */
  async list(filter = {}) {
    const rows = await this.db.query(`${DUE_SELECT}${DUE_WHERE}
ORDER BY d.DueDate, d.Direction DESC, d.SourceNo;`, params(filter));
    return rows.map(shapeRow);
  }

  /**
   * 月別 / 週別のまとめ。
   *
   * 「期日が来ていないもの」しかビューに入っていないため、
   * これはこれからの予定であって、実績ではない。
   */
  async summary(filter = {}) {
    const unit = filter.unit === 'WEEK' ? 'WEEK' : 'MONTH';

    /* 期の切り出し方だけが違うので、その部分を差し替える */
    const bucket = unit === 'WEEK'
      /* その週の月曜日。DATEFIRST に左右されないよう曜日を計算して引く */
      ? "CONVERT(DATE, DATEADD(DAY, -((DATEDIFF(DAY, '19000101', d.DueDate)) % 7), d.DueDate))"
      : "DATEFROMPARTS(YEAR(d.DueDate), MONTH(d.DueDate), 1)";

    const rows = await this.db.query(`
SELECT ${bucket} AS Bucket,
       SUM(CASE WHEN d.Direction = N'IN'  THEN d.Amount ELSE 0 END) AS InAmount,
       SUM(CASE WHEN d.Direction = N'OUT' THEN d.Amount ELSE 0 END) AS OutAmount,
       SUM(CASE WHEN d.Direction = N'IN'  THEN 1 ELSE 0 END) AS InCount,
       SUM(CASE WHEN d.Direction = N'OUT' THEN 1 ELSE 0 END) AS OutCount
FROM dbo.v_due_schedule d
${DUE_WHERE}
GROUP BY ${bucket}
ORDER BY Bucket;`, params(filter));

    /* 残高の推移は、並べ直したあとでないと出せないのでここで足す */
    let running = Number(filter.openingBalance) || 0;

    return rows.map((r) => {
      const inAmount = num(r.InAmount);
      const outAmount = num(r.OutAmount);
      running += inAmount - outAmount;
      return {
        bucket: dateOnly(r.Bucket),
        unit,
        inAmount,
        outAmount,
        netAmount: inAmount - outAmount,
        balance: running,
        inCount: int(r.InCount),
        outCount: int(r.OutCount),
      };
    });
  }

  /**
   * 取引先ごとのまとめ。誰からいくら入り、誰へいくら出るか。
   */
  async byPartner(filter = {}) {
    const rows = await this.db.query(`
SELECT d.PartnerCode,
       MAX(p.PartnerName) AS PartnerName,
       SUM(CASE WHEN d.Direction = N'IN'  THEN d.Amount ELSE 0 END) AS InAmount,
       SUM(CASE WHEN d.Direction = N'OUT' THEN d.Amount ELSE 0 END) AS OutAmount,
       MIN(d.DueDate) AS NextDueDate,
       COUNT(*) AS Cnt
FROM dbo.v_due_schedule d
LEFT JOIN dbo.m_partner p ON p.PartnerCode = d.PartnerCode
${DUE_WHERE}
GROUP BY d.PartnerCode
ORDER BY SUM(d.Amount) DESC;`, params(filter));

    return rows.map((r) => ({
      partnerCode: str(r.PartnerCode) || null,
      partnerName: str(r.PartnerName) || '(取引先なし)',
      inAmount: num(r.InAmount),
      outAmount: num(r.OutAmount),
      netAmount: num(r.InAmount) - num(r.OutAmount),
      nextDueDate: dateOnly(r.NextDueDate),
      count: int(r.Cnt),
    }));
  }

  /**
   * 決済手段ごとのまとめ。振込と手形の比率を見るのに使う。
   */
  async byInstrument(filter = {}) {
    const rows = await this.db.query(`
SELECT d.Direction, d.InstrumentType,
       SUM(d.Amount) AS Amount, COUNT(*) AS Cnt
FROM dbo.v_due_schedule d
${DUE_WHERE}
GROUP BY d.Direction, d.InstrumentType
ORDER BY d.Direction DESC, SUM(d.Amount) DESC;`, params(filter));

    return rows.map((r) => ({
      direction: text(r.Direction),
      directionName: text(r.Direction) === 'IN' ? '入金' : '支払',
      instrumentType: text(r.InstrumentType),
      instrumentName: dueInstrumentName(text(r.InstrumentType)),
      amount: num(r.Amount),
      count: int(r.Cnt),
    }));
  }

  /**
   * 期日が近いもの・過ぎたもの。画面の上に出す注意書きに使う。
   */
  async alerts(asOf, alertDays = 14) {
    if (!asOf) throw new BusinessError('基準日を指定してください。');

    const rows = await this.db.query(`${DUE_SELECT}
WHERE d.DueDate <= DATEADD(DAY, @Days, @AsOf)
ORDER BY d.DueDate, d.Direction DESC;`, { AsOf: asOf, Days: alertDays });

    return rows.map((r) => {
      const row = shapeRow(r);
      row.overdue = row.dueDate < asOf;      // 期日を過ぎている
      return row;
    });
  }

  /**
   * 画面をひと目で見せるための 1 回分。
   * 集計・取引先別・決済手段別・注意すべきものを、まとめて返す。
   */
  async overview(filter = {}) {
    const [summary, byPartner, byInstrument] = await Promise.all([
      this.summary(filter),
      this.byPartner(filter),
      this.byInstrument(filter),
    ]);

    const totals = summary.reduce((t, s) => ({
      inAmount: t.inAmount + s.inAmount,
      outAmount: t.outAmount + s.outAmount,
    }), { inAmount: 0, outAmount: 0 });

    return {
      summary,
      byPartner,
      byInstrument,
      totals: { ...totals, netAmount: totals.inAmount - totals.outAmount },
    };
  }
}
