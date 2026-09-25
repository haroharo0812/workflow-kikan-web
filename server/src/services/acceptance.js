/**
 * 注文請書の管理。C# 版の OrderAcceptanceService に対応する。
 *
 * 発注書を送った記録を残し、請書が返ってくるまでを追う。
 * EDI に対応できない相手には、印刷用の注文書 HTML を渡せるようにする。
 */

import { bool, buf, dateOnly, dateTime, int, intOrNull, num, str, text, today } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { addDays } from '../lib/dates.js';
import { BusinessError } from '../lib/errors.js';

const SELECT = `
SELECT a.AcceptanceId, a.PurchaseOrderId, o.OrderNo, o.PartnerCode, p.PartnerName,
       o.Title AS OrderTitle, o.OrderDate, o.Amount AS OrderAmount,
       a.SendMethod, a.SentDate, a.SentByUserId, a.Status, a.DueDate,
       a.ReceivedDate, a.ReceivedByUserId, a.ReceiveMethod,
       a.AcceptedAmount, a.AmountDiff, a.EvidenceId, a.ReminderCount, a.LastReminderAt,
       a.Remarks, a.CreatedAt, a.CreatedByUserId, a.UpdatedAt, a.UpdatedByUserId, a.RowVer
FROM dbo.t_order_acceptance a
INNER JOIN dbo.t_purchase_order o ON o.PurchaseOrderId = a.PurchaseOrderId
LEFT JOIN dbo.m_partner p ON p.PartnerCode = o.PartnerCode`;

function shape(r) {
  const status = text(r.Status);
  const dueDate = dateOnly(r.DueDate);
  const sendMethod = text(r.SendMethod);
  const receiveMethod = str(r.ReceiveMethod);
  const amountDiff = num(r.AmountDiff);

  return {
    acceptanceId: int(r.AcceptanceId),
    purchaseOrderId: int(r.PurchaseOrderId),
    orderNo: str(r.OrderNo),
    partnerCode: str(r.PartnerCode),
    partnerName: str(r.PartnerName),
    orderTitle: str(r.OrderTitle),
    orderDate: dateOnly(r.OrderDate),
    orderAmount: num(r.OrderAmount),
    sendMethod,
    sendMethodName: Codes.SendMethodName(sendMethod),
    sentDate: dateOnly(r.SentDate),
    sentByUserId: intOrNull(r.SentByUserId),
    status,
    statusName: Codes.AcceptanceStatusName(status),
    dueDate,
    isOverdue: status === Codes.AccWaiting && !!dueDate && dueDate < today(),
    receivedDate: dateOnly(r.ReceivedDate),
    receivedByUserId: intOrNull(r.ReceivedByUserId),
    receiveMethod,
    receiveMethodName: receiveMethod ? Codes.SendMethodName(receiveMethod) : '',
    acceptedAmount: num(r.AcceptedAmount),
    amountDiff,
    hasAmountDiff: amountDiff !== 0,
    evidenceId: intOrNull(r.EvidenceId),
    reminderCount: int(r.ReminderCount),
    lastReminderAt: dateTime(r.LastReminderAt),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
  };
}

export class OrderAcceptanceService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  /*--- 参照 ---*/

  async search(f = {}) {
    const rows = await this.db.query(`${SELECT}
WHERE (@Status IS NULL OR a.Status = @Status)
  AND (@Partner IS NULL OR o.PartnerCode = @Partner)
  AND (@From IS NULL OR o.OrderDate >= @From)
  AND (@To IS NULL OR o.OrderDate <= @To)
  AND (@OverdueOnly = 0 OR (a.Status = @Waiting AND a.DueDate IS NOT NULL
                            AND a.DueDate < CAST(GETDATE() AS DATE)))
ORDER BY
  CASE WHEN a.Status = @Waiting AND a.DueDate < CAST(GETDATE() AS DATE) THEN 0 ELSE 1 END,
  a.DueDate, a.AcceptanceId DESC;`, {
      Status: f.status || null, Partner: f.partnerCode || null,
      From: f.from || null, To: f.to || null,
      OverdueOnly: f.overdueOnly ? 1 : 0, Waiting: Codes.AccWaiting,
    });
    return rows.map(shape);
  }

  async get(acceptanceId) {
    const row = await this.db.first(`${SELECT} WHERE a.AcceptanceId = @Id;`, { Id: acceptanceId });
    return row ? shape(row) : null;
  }

  async getByOrder(purchaseOrderId) {
    const row = await this.db.first(`${SELECT} WHERE a.PurchaseOrderId = @Id;`, { Id: purchaseOrderId });
    return row ? shape(row) : null;
  }

  /** まだ請書の管理を始めていない、発注済みの発注。 */
  async listOrdersWithoutAcceptance() {
    const rows = await this.db.query(`
SELECT o.PurchaseOrderId, o.OrderNo, ISNULL(p.PartnerName, N'') AS PartnerName,
       o.Title, o.OrderDate, o.Amount
FROM dbo.t_purchase_order o
LEFT JOIN dbo.m_partner p ON p.PartnerCode = o.PartnerCode
WHERE o.Status IN (N'ORDERED', N'RECEIVED')
  AND NOT EXISTS (SELECT 1 FROM dbo.t_order_acceptance a WHERE a.PurchaseOrderId = o.PurchaseOrderId)
ORDER BY o.OrderDate DESC;`);

    return rows.map((r) => ({
      purchaseOrderId: int(r.PurchaseOrderId),
      orderNo: text(r.OrderNo),
      partnerName: text(r.PartnerName),
      title: text(r.Title),
      orderDate: dateOnly(r.OrderDate),
      amount: num(r.Amount),
    }));
  }

  /*--- 発注書を出す ---*/

  /**
   * 発注書を出したことを記録し、請書の受領待ちにする。
   * 返送期限は、発注日からの日数 (システム設定) で決める。
   */
  async issue(actor, purchaseOrderId, sendMethod, sentDate, dueDate = null) {
    const order = await this.db.first(
      'SELECT OrderNo, Status, Amount, OrderDate FROM dbo.t_purchase_order WHERE PurchaseOrderId = @Id;',
      { Id: purchaseOrderId });

    if (!order) throw new BusinessError('発注が見つかりません。');
    if (text(order.Status) === Codes.PoDraft) {
      throw new BusinessError('発注が確定していません。先に発注を確定してください。');
    }

    const days = Number(await this.master.getConfig('ACCEPTANCE_DUE_DAYS', '14')) || 14;
    const due = dueDate || addDays(sentDate, days);
    const orderNo = text(order.OrderNo);

    const existing = await this.getByOrder(purchaseOrderId);

    if (existing) {
      await this.db.execute(`
UPDATE dbo.t_order_acceptance
SET SendMethod = @Method, SentDate = @Sent, SentByUserId = @User, DueDate = @Due,
    Status = CASE WHEN Status = @Received THEN Status ELSE @Waiting END,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE AcceptanceId = @Id;`, {
        Id: existing.acceptanceId, Method: sendMethod, Sent: sentDate,
        Due: due, User: actor.userId,
        Received: Codes.AccReceived, Waiting: Codes.AccWaiting,
      });

      await this.audit.log(actor, 'ACCEPTANCE_REISSUED', 'ACCEPTANCE', existing.acceptanceId,
        `${orderNo} 発注書を再発行 (${Codes.SendMethodName(sendMethod)})`);
      return this.get(existing.acceptanceId);
    }

    const id = int(await this.db.scalar(`
INSERT INTO dbo.t_order_acceptance
 (PurchaseOrderId, SendMethod, SentDate, SentByUserId, Status, DueDate, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.AcceptanceId
VALUES (@Order, @Method, @Sent, @User, @Status, @Due, @User, @User);`, {
      Order: purchaseOrderId, Method: sendMethod, Sent: sentDate,
      Status: Codes.AccWaiting, Due: due, User: actor.userId,
    }));

    await this.audit.log(actor, 'ACCEPTANCE_ISSUED', 'ACCEPTANCE', id,
      `${orderNo} 発注書を発行 (${Codes.SendMethodName(sendMethod)}) 請書期限 ${due}`);
    return this.get(id);
  }

  /*--- 請書を受け取る ---*/

  /**
   * 請書を受領した記録を残す。
   * 請書の金額が発注額と違う場合は差額を残し、確認できるようにする。
   */
  async receive(actor, acceptanceId, receivedDate, receiveMethod, acceptedAmount,
    evidenceId = null, remarks = null) {
    const a = await this.get(acceptanceId);
    if (!a) throw new BusinessError('請書の記録が見つかりません。');
    if (a.status === Codes.AccReceived) throw new BusinessError('既に受領済みです。');
    if (a.sentDate && receivedDate < a.sentDate) {
      throw new BusinessError('受領日は発注書の送付日以降の日付にしてください。');
    }

    const diff = Number(acceptedAmount) - a.orderAmount;

    await this.db.execute(`
UPDATE dbo.t_order_acceptance
SET Status = @Status, ReceivedDate = @Date, ReceivedByUserId = @User, ReceiveMethod = @Method,
    AcceptedAmount = @Amount, AmountDiff = @Diff, EvidenceId = @Evidence,
    Remarks = @Remarks, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE AcceptanceId = @Id;`, {
      Id: acceptanceId, Status: Codes.AccReceived, Date: receivedDate,
      User: actor.userId, Method: receiveMethod, Amount: Number(acceptedAmount),
      Diff: diff, Evidence: evidenceId ?? null, Remarks: remarks || null,
    });

    await this.audit.log(actor, 'ACCEPTANCE_RECEIVED', 'ACCEPTANCE', acceptanceId,
      `${a.orderNo} 請書を受領 ${yen(acceptedAmount)}`
      + (diff === 0 ? '' : ` (発注額との差 ${yen(diff)})`));

    return this.get(acceptanceId);
  }

  /** 請書を差し戻す (金額違い・押印漏れなど)。 */
  async reject(actor, acceptanceId, reason) {
    if (!String(reason ?? '').trim()) throw new BusinessError('差戻しの理由を入力してください。');

    await this.db.execute(`
UPDATE dbo.t_order_acceptance
SET Status = @Status, Remarks = ISNULL(Remarks + CHAR(13) + CHAR(10), N'') + @Reason,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE AcceptanceId = @Id;`, {
      Id: acceptanceId, Status: Codes.AccRejected,
      Reason: `[差戻] ${today()} ${String(reason).trim()}`, User: actor.userId,
    });

    await this.audit.log(actor, 'ACCEPTANCE_REJECTED', 'ACCEPTANCE', acceptanceId, reason);
    return this.get(acceptanceId);
  }

  /** 請書を省略する (少額・継続取引など、社内の決まりで不要な場合)。 */
  async waive(actor, acceptanceId, reason) {
    await this.db.execute(`
UPDATE dbo.t_order_acceptance
SET Status = @Status, Remarks = ISNULL(Remarks + CHAR(13) + CHAR(10), N'') + @Reason,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE AcceptanceId = @Id;`, {
      Id: acceptanceId, Status: Codes.AccWaived,
      Reason: `[省略] ${String(reason ?? '').trim()}`, User: actor.userId,
    });

    await this.audit.log(actor, 'ACCEPTANCE_WAIVED', 'ACCEPTANCE', acceptanceId, reason);
    return this.get(acceptanceId);
  }

  /** 督促した記録を残す。 */
  async remind(actor, acceptanceId) {
    const a = await this.get(acceptanceId);
    if (!a) throw new BusinessError('請書の記録が見つかりません。');
    if (a.status !== Codes.AccWaiting) throw new BusinessError('受領待ちのものだけ督促できます。');

    await this.db.execute(`
UPDATE dbo.t_order_acceptance
SET ReminderCount = ReminderCount + 1, LastReminderAt = SYSDATETIME(),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE AcceptanceId = @Id;`, { Id: acceptanceId, User: actor.userId });

    await this.audit.log(actor, 'ACCEPTANCE_REMINDED', 'ACCEPTANCE', acceptanceId,
      `${a.orderNo} ${a.partnerName} へ督促 (${a.reminderCount + 1} 回目)`);

    return this.get(acceptanceId);
  }

  async delete(actor, acceptanceId) {
    await this.db.execute('DELETE FROM dbo.t_order_acceptance WHERE AcceptanceId = @Id;',
      { Id: acceptanceId });
    await this.audit.log(actor, 'ACCEPTANCE_DELETED', 'ACCEPTANCE', acceptanceId, '請書の記録を削除');
  }

  /** 返送期限を過ぎている請書の件数。ダッシュボードに出す。 */
  async countOverdue() {
    return int(await this.db.scalar(`
SELECT COUNT(*) AS n FROM dbo.t_order_acceptance
WHERE Status = @Waiting AND DueDate IS NOT NULL AND DueDate < CAST(GETDATE() AS DATE);`,
      { Waiting: Codes.AccWaiting }));
  }

  /*--- 発注書の印刷 ---*/

  /**
   * 発注書を印刷・PDF 化するための HTML を組み立てる。
   * EDI に対応できない相手に、そのまま渡せる形にする。
   */
  async buildOrderSheetHtml(purchaseOrderId) {
    const o = await this.db.first(`
SELECT o.OrderNo, o.Title, o.OrderDate, o.DeliveryDate, o.DeliveryPlace, o.PaymentTerms,
       o.Amount, o.TaxAmount, o.NetAmount, o.Remarks,
       o.PartnerCode, ISNULL(p.PartnerName, N'') AS PartnerName,
       ISNULL(d.DeptName, N'') AS DeptName
FROM dbo.t_purchase_order o
LEFT JOIN dbo.m_partner p ON p.PartnerCode = o.PartnerCode
LEFT JOIN dbo.m_department d ON d.DeptCode = o.DeptCode
WHERE o.PurchaseOrderId = @Id;`, { Id: purchaseOrderId });

    if (!o) throw new BusinessError('発注が見つかりません。');

    const lines = await this.db.query(`
SELECT [LineNo], ItemName, Spec, Quantity, UnitName, UnitPrice, Amount
FROM dbo.t_purchase_order_line WHERE PurchaseOrderId = @Id ORDER BY [LineNo];`,
      { Id: purchaseOrderId });

    const company = await this.master.getConfig(Codes.CfgCompanyName, '');
    const deliveryDate = dateOnly(o.DeliveryDate);

    const rows = lines.map((l) => `<tr>`
      + `<td class="num">${int(l.LineNo)}</td>`
      + `<td>${esc(text(l.ItemName))}</td>`
      + `<td>${esc(str(l.Spec) ?? '')}</td>`
      + `<td class="num">${num(l.Quantity).toFixed(2)}</td>`
      + `<td>${esc(str(l.UnitName) ?? '')}</td>`
      + `<td class="num">${yen(l.UnitPrice)}</td>`
      + `<td class="num">${yen(l.Amount)}</td></tr>`).join('');

    return `<!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8"><title>注文書</title>
<style>
 @page { size: A4; margin: 18mm 16mm; }
 body { font-family: "Yu Gothic", "Meiryo", sans-serif; font-size: 11pt; color:#111; }
 h1 { text-align:center; font-size:20pt; letter-spacing:.6em; margin:0 0 6mm; }
 .head { display:flex; justify-content:space-between; margin-bottom:6mm; }
 .to { font-size:13pt; border-bottom:1px solid #111; padding-bottom:2mm; min-width:70mm; }
 .from { text-align:right; font-size:10pt; line-height:1.7; }
 table { width:100%; border-collapse:collapse; margin:4mm 0; }
 th,td { border:1px solid #444; padding:2mm 3mm; }
 th { background:#eee; text-align:center; }
 td.num { text-align:right; }
 .total { font-size:14pt; font-weight:bold; }
 .terms th { width:28mm; text-align:left; background:#f7f7f7; }
 .sign { margin-top:10mm; border:1px solid #444; padding:4mm; }
 .sign .box { display:inline-block; width:34mm; height:22mm; border:1px solid #888; margin-left:4mm; }
 .note { font-size:9pt; color:#555; margin-top:3mm; }
</style></head><body>
<h1>注文書</h1>
<div class="head">
  <div class="to">${esc(text(o.PartnerName))} 御中</div>
  <div class="from">
    注文番号 : ${esc(text(o.OrderNo))}<br>
    注文日 : ${jpDate(dateOnly(o.OrderDate))}<br>
    ${esc(company)}<br>${esc(text(o.DeptName))}
  </div>
</div>
<p>下記のとおり注文いたします。</p>
<p><b>件名 : ${esc(text(o.Title))}</b></p>
<table><thead><tr>
  <th style="width:10mm">No</th><th>品名</th><th>規格</th>
  <th style="width:18mm">数量</th><th style="width:14mm">単位</th>
  <th style="width:26mm">単価</th><th style="width:30mm">金額</th>
</tr></thead><tbody>
${rows}
<tr><td colspan="6" style="text-align:right">税抜金額</td><td class="num">${yen(o.NetAmount)}</td></tr>
<tr><td colspan="6" style="text-align:right">消費税</td><td class="num">${yen(o.TaxAmount)}</td></tr>
<tr class="total"><td colspan="6" style="text-align:right">合計金額 (税込)</td>
    <td class="num">${yen(o.Amount)}</td></tr>
</tbody></table>
<table class="terms">
<tr><th>納期</th><td>${deliveryDate ? jpDate(deliveryDate) : '別途協議'}</td></tr>
<tr><th>納入場所</th><td>${esc(str(o.DeliveryPlace) ?? '貴社指定場所')}</td></tr>
<tr><th>支払条件</th><td>${esc(str(o.PaymentTerms) ?? '月末締め翌月末払い')}</td></tr>
${str(o.Remarks) ? `<tr><th>備考</th><td>${esc(str(o.Remarks))}</td></tr>` : ''}
</table>
<div class="sign">
  <b>注文請書</b>　上記のとおり注文をお請けいたします。
  <div style="margin-top:4mm">
    受注日 : 　　　年　　月　　日　　貴社名 : ＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿＿
    <span class="box"></span>
  </div>
</div>
<p class="note">この用紙の下段に押印のうえ、1 部をご返送ください。EDI をご利用いただける場合は、電子データでの受発注も承ります。</p>
</body></html>`;
  }
}

/*--- 補助 ---*/

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function jpDate(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoDate ?? ''));
  return m ? `${m[1]}年${Number(m[2])}月${Number(m[3])}日` : '';
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}
