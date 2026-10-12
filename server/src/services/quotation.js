/**
 * 見積の管理。C# 版の QuotationService に対応する。
 *
 * 購買・稟議などの申請に対して取引先ごとの見積を登録し、比較したうえで 1 件を採用する。
 * 採用した見積が発注の根拠になり、同じ申請の他の見積は自動的に不採用になる。
 *
 * 金額は本システム共通の扱いに合わせて税込で持ち、消費税は明細単位で計算する。
 */

import { bool, buf, dateOnly, dateTime, int, intOrNull, num, str, text, today, sameRowVer } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { nextQuotationNo } from './numbering.js';
import { calculateTax, findTransitionRate, parseRounding } from './tax.js';

const SELECT = `
SELECT q.QuotationId, q.QuotationNo, q.RequestId, gr.RequestNo, gr.Title AS RequestTitle,
       gr.Status AS RequestStatus, q.PartnerCode, p.PartnerName, q.PartnerQuoteNo, q.Title,
       q.QuotationDate, q.ValidUntil, q.DeliveryDays, q.PaymentTerms,
       q.Amount, q.TaxAmount, q.NetAmount, q.Status, q.DecidedAt, q.DecidedByUserId,
       du.UserName AS DecidedByName, q.DecisionReason, q.Remarks,
       q.CreatedAt, q.CreatedByUserId, q.UpdatedAt, q.UpdatedByUserId, q.RowVer
FROM dbo.t_quotation q
INNER JOIN dbo.m_partner p ON p.PartnerCode = q.PartnerCode
LEFT JOIN dbo.t_general_request gr ON gr.RequestId = q.RequestId
LEFT JOIN dbo.m_user du ON du.UserId = q.DecidedByUserId`;

const EDITABLE = [Codes.QuoDraft, Codes.QuoReceived];

function shape(r) {
  const status = text(r.Status);
  const validUntil = dateOnly(r.ValidUntil);
  return {
    quotationId: int(r.QuotationId),
    quotationNo: text(r.QuotationNo),
    requestId: intOrNull(r.RequestId),
    requestNo: str(r.RequestNo),
    requestTitle: str(r.RequestTitle),
    requestStatus: str(r.RequestStatus),
    partnerCode: text(r.PartnerCode),
    partnerName: str(r.PartnerName),
    partnerQuoteNo: str(r.PartnerQuoteNo),
    title: text(r.Title),
    quotationDate: dateOnly(r.QuotationDate),
    validUntil,
    deliveryDays: intOrNull(r.DeliveryDays),
    paymentTerms: str(r.PaymentTerms),
    amount: num(r.Amount),
    taxAmount: num(r.TaxAmount),
    netAmount: num(r.NetAmount),
    status,
    statusName: Codes.QuotationStatusName(status),
    decidedAt: dateTime(r.DecidedAt),
    decidedByUserId: intOrNull(r.DecidedByUserId),
    decidedByName: str(r.DecidedByName),
    decisionReason: str(r.DecisionReason),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
    isEditable: EDITABLE.includes(status),
    isExpired: !!validUntil && validUntil < today(),
    lines: [],
  };
}

function shapeLine(r) {
  return {
    quotationLineId: int(r.QuotationLineId),
    quotationId: int(r.QuotationId),
    lineNo: int(r.LineNo),
    itemName: text(r.ItemName),
    spec: str(r.Spec),
    quantity: num(r.Quantity),
    unitName: str(r.UnitName),
    unitPrice: num(r.UnitPrice),
    amount: num(r.Amount),
    taxCode: text(r.TaxCode),
    taxAmount: num(r.TaxAmount),
    netAmount: num(r.NetAmount),
    remarks: str(r.Remarks),
  };
}

export class QuotationService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  /*--- 参照 ---*/

  async get(quotationId, withLines = true) {
    const row = await this.db.first(`${SELECT} WHERE q.QuotationId = @Id;`, { Id: quotationId });
    if (!row) return null;

    const q = shape(row);
    if (withLines) q.lines = await this.listLines(quotationId);
    return q;
  }

  async listLines(quotationId) {
    const rows = await this.db.query(`
SELECT QuotationLineId, QuotationId, [LineNo], ItemName, Spec, Quantity, UnitName,
       UnitPrice, Amount, TaxCode, TaxAmount, NetAmount, Remarks
FROM dbo.t_quotation_line WHERE QuotationId = @Id ORDER BY [LineNo];`, { Id: quotationId });
    return rows.map(shapeLine);
  }

  /** 1 つの申請に紐づく見積 (比較表示用)。採用したものを先頭に、次は安い順。 */
  async listByRequest(requestId) {
    const rows = await this.db.query(`${SELECT}
WHERE q.RequestId = @Id
ORDER BY CASE q.Status WHEN N'ADOPTED' THEN 0 ELSE 1 END, q.Amount, q.QuotationNo;`,
      { Id: requestId });
    return rows.map(shape);
  }

  async search(f = {}) {
    const rows = await this.db.query(`${SELECT}
WHERE (@From IS NULL OR q.QuotationDate >= @From)
  AND (@To IS NULL OR q.QuotationDate <= @To)
  AND (@Status IS NULL OR q.Status = @Status)
  AND (@Partner IS NULL OR q.PartnerCode = @Partner)
  AND (@RequestId IS NULL OR q.RequestId = @RequestId)
  AND (@CreatedBy IS NULL OR q.CreatedByUserId = @CreatedBy)
  AND (@Keyword IS NULL OR q.Title LIKE @Keyword OR q.QuotationNo LIKE @Keyword
       OR q.PartnerQuoteNo LIKE @Keyword OR p.PartnerName LIKE @Keyword)
ORDER BY q.QuotationDate DESC, q.QuotationNo DESC;`, {
      From: f.from || null, To: f.to || null, Status: f.status || null,
      Partner: f.partnerCode || null, RequestId: f.requestId ?? null,
      CreatedBy: f.createdByUserId ?? null,
      Keyword: f.keyword ? `%${String(f.keyword).trim()}%` : null,
    });
    return rows.map(shape);
  }

  /*--- 金額の再計算 ---*/

  /**
   * 明細の税込金額 (数量 × 単価) と消費税を計算し、ヘッダの合計に反映する。
   * 適格請求書発行事業者でない取引先には経過措置の控除割合を適用する。
   */
  async recalculate(q) {
    const taxes = new Map((await this.master.listTaxClasses(false)).map((t) => [t.taxCode, t]));
    const mode = parseRounding(await this.master.getConfig(Codes.CfgTaxRounding, 'FLOOR'));
    const rate = findTransitionRate(await this.master.listInvoiceTransitions(), q.quotationDate);
    const partner = q.partnerCode ? await this.master.getPartner(q.partnerCode) : null;
    const hasInvoiceReg = partner?.hasInvoiceReg ?? false;

    let no = 1;
    for (const line of q.lines) {
      line.lineNo = no++;
      line.amount = roundAway(Number(line.quantity ?? 0) * Number(line.unitPrice ?? 0));

      const tax = taxes.get(line.taxCode);
      if (!tax) throw new BusinessError(`税区分 '${line.taxCode}' が存在しません。`);

      const r = calculateTax(line.amount, tax, hasInvoiceReg, rate, mode);
      line.taxAmount = r.taxAmount;
      line.netAmount = r.netAmount;
    }

    q.amount = q.lines.reduce((s, l) => s + l.amount, 0);
    q.taxAmount = q.lines.reduce((s, l) => s + l.taxAmount, 0);
    q.netAmount = q.lines.reduce((s, l) => s + l.netAmount, 0);
    return q;
  }

  /*--- 入力チェック ---*/

  async validate(q) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    if (!String(q.title ?? '').trim()) err('件名', '件名を入力してください。');
    if (!String(q.partnerCode ?? '').trim()) err('取引先', '見積の提出元となる取引先を選択してください。');
    if (q.lines.length === 0) err('明細', '明細を1件以上入力してください。');

    if (q.validUntil && q.validUntil < q.quotationDate) {
      err('有効期限', '有効期限は見積日以降の日付にしてください。');
    }

    for (const l of q.lines) {
      if (!String(l.itemName ?? '').trim()) err(`明細${l.lineNo}`, '品名を入力してください。');
      if (Number(l.quantity) <= 0) err(`明細${l.lineNo}`, '数量は 0 より大きい値にしてください。');
      if (Number(l.unitPrice) < 0) err(`明細${l.lineNo}`, '単価に負の値は入力できません。');
    }

    if (q.amount <= 0) warn('金額', '見積金額が 0 円です。内容を確認してください。');

    const partner = q.partnerCode ? await this.master.getPartner(q.partnerCode) : null;
    if (partner && !partner.hasInvoiceReg) {
      warn('インボイス',
        `${partner.partnerName} は適格請求書発行事業者として登録されていません。`
        + '仕入税額控除は経過措置の割合が適用されます。');
    }

    return issues;
  }

  /*--- 登録・更新 ---*/

  async save(actor, q) {
    if (q.quotationId && !EDITABLE.includes(q.status)) {
      throw new BusinessError(
        `ステータスが「${Codes.QuotationStatusName(q.status)}」の見積は編集できません。`);
    }

    if (q.quotationId) await this.#requireEdit(actor, q.quotationId);
    await this.recalculate(q);

    const errors = (await this.validate(q)).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    const id = await this.db.transaction(async (tx) => {
      if (q.requestId) {
        const exists = await tx.scalar(
          'SELECT 1 AS x FROM dbo.t_general_request WHERE RequestId = @Id;', { Id: q.requestId });
        if (exists === null || exists === undefined) {
          throw new BusinessError('紐づけ先の申請が見つかりません。');
        }
      }

      let quotationId = q.quotationId;

      if (!quotationId) {
        const no = await nextQuotationNo(tx, q.quotationDate);
        quotationId = int(await tx.scalar(`
INSERT INTO dbo.t_quotation
 (QuotationNo, RequestId, PartnerCode, PartnerQuoteNo, Title, QuotationDate, ValidUntil,
  DeliveryDays, PaymentTerms, Amount, TaxAmount, NetAmount, Status, Remarks,
  CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.QuotationId
VALUES (@No, @Req, @Partner, @PQNo, @Title, @Date, @Valid, @Days, @Terms,
        @Amount, @Tax, @Net, @Status, @Remarks, @User, @User);`, {
          No: no, Req: q.requestId ?? null, Partner: q.partnerCode,
          PQNo: q.partnerQuoteNo || null, Title: q.title, Date: q.quotationDate,
          Valid: q.validUntil || null, Days: q.deliveryDays ?? null, Terms: q.paymentTerms || null,
          Amount: q.amount, Tax: q.taxAmount, Net: q.netAmount,
          Status: q.status || Codes.QuoDraft, Remarks: q.remarks || null, User: actor.userId,
        }));

        await auditTx(tx, actor, 'QUOTATION_CREATED', quotationId,
          `${no} ${q.partnerCode} ${yen(q.amount)}円`);
      } else {
        const cur = await tx.first(
          'SELECT Status, RowVer FROM dbo.t_quotation WITH (UPDLOCK) WHERE QuotationId = @Id;',
          { Id: quotationId });
        if (!cur) throw new BusinessError('対象の見積が見つかりません。');

        if (!EDITABLE.includes(text(cur.Status))) {
          throw new BusinessError(
            `ステータスが「${Codes.QuotationStatusName(text(cur.Status))}」に変わっています。`
            + '画面を再表示してください。');
        }
        if (q.rowVer && !sameRowVer(cur.RowVer, q.rowVer)) {
          throw new BusinessError('他の利用者がこの見積を更新しました。画面を再表示してからやり直してください。');
        }

        await tx.execute(`
UPDATE dbo.t_quotation
SET RequestId = @Req, PartnerCode = @Partner, PartnerQuoteNo = @PQNo, Title = @Title,
    QuotationDate = @Date, ValidUntil = @Valid, DeliveryDays = @Days, PaymentTerms = @Terms,
    Amount = @Amount, TaxAmount = @Tax, NetAmount = @Net, Status = @Status, Remarks = @Remarks,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE QuotationId = @Id;`, {
          Id: quotationId, Req: q.requestId ?? null, Partner: q.partnerCode,
          PQNo: q.partnerQuoteNo || null, Title: q.title, Date: q.quotationDate,
          Valid: q.validUntil || null, Days: q.deliveryDays ?? null, Terms: q.paymentTerms || null,
          Amount: q.amount, Tax: q.taxAmount, Net: q.netAmount,
          Status: q.status, Remarks: q.remarks || null, User: actor.userId,
        });

        await tx.execute('DELETE FROM dbo.t_quotation_line WHERE QuotationId = @Id;', { Id: quotationId });
        await auditTx(tx, actor, 'QUOTATION_UPDATED', quotationId, q.quotationNo);
      }

      for (const l of q.lines) {
        await tx.execute(`
INSERT INTO dbo.t_quotation_line
 (QuotationId, [LineNo], ItemName, Spec, Quantity, UnitName, UnitPrice, Amount,
  TaxCode, TaxAmount, NetAmount, Remarks)
VALUES (@Id, @No, @Item, @Spec, @Qty, @Unit, @Price, @Amount, @Tax, @TaxAmt, @Net, @Remarks);`, {
          Id: quotationId, No: l.lineNo, Item: l.itemName, Spec: l.spec || null,
          Qty: l.quantity, Unit: l.unitName || null, Price: l.unitPrice,
          Amount: l.amount, Tax: l.taxCode, TaxAmt: l.taxAmount,
          Net: l.netAmount, Remarks: l.remarks || null,
        });
      }

      return quotationId;
    });

    return this.get(id);
  }

  /*--- 採用 / 不採用 ---*/

  /** 見積を採用する。同じ申請に紐づく他の見積は自動的に不採用にする。 */
  async adopt(actor, quotationId, reason) {
    await this.db.transaction(async (tx) => {
      const q = await loadForUpdate(tx, quotationId);
      requireDecide(actor, q);

      if (q.status === Codes.QuoAdopted) throw new BusinessError('この見積は既に採用済みです。');

      const expired = !!q.validUntil && q.validUntil < today();
      if (expired && !String(reason ?? '').trim()) {
        throw new BusinessError('有効期限が切れています。採用する場合は理由を入力してください。');
      }

      await tx.execute(`
UPDATE dbo.t_quotation
SET Status = @Status, DecidedAt = SYSDATETIME(), DecidedByUserId = @User, DecisionReason = @Reason,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE QuotationId = @Id;`, {
        Id: quotationId, Status: Codes.QuoAdopted, User: actor.userId,
        Reason: String(reason ?? '').trim() || null,
      });

      let others = 0;
      if (q.requestId) {
        others = await tx.execute(`
UPDATE dbo.t_quotation
SET Status = @Rejected, DecidedAt = SYSDATETIME(), DecidedByUserId = @User,
    DecisionReason = ISNULL(DecisionReason, @Auto),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Req AND QuotationId <> @Id AND Status <> @Rejected;`, {
          Req: q.requestId, Id: quotationId, Rejected: Codes.QuoRejected,
          User: actor.userId, Auto: `${q.quotationNo} を採用したため`,
        });
      }

      await auditTx(tx, actor, 'QUOTATION_ADOPTED', quotationId,
        `${q.quotationNo} を採用 (他 ${others} 件を不採用)`);
    });

    return this.get(quotationId);
  }

  async reject(actor, quotationId, reason) {
    if (!String(reason ?? '').trim()) throw new BusinessError('不採用の理由を入力してください。');

    await this.db.transaction(async (tx) => {
      const q = await loadForUpdate(tx, quotationId);
      requireDecide(actor, q);

      if (q.status === Codes.QuoRejected) throw new BusinessError('この見積は既に不採用です。');
      await ensureNotOrdered(tx, quotationId);

      await tx.execute(`
UPDATE dbo.t_quotation
SET Status = @Status, DecidedAt = SYSDATETIME(), DecidedByUserId = @User, DecisionReason = @Reason,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE QuotationId = @Id;`, {
        Id: quotationId, Status: Codes.QuoRejected, User: actor.userId, Reason: String(reason).trim(),
      });

      await auditTx(tx, actor, 'QUOTATION_REJECTED', quotationId,
        `${q.quotationNo} を不採用 : ${String(reason).trim()}`);
    });

    return this.get(quotationId);
  }

  /** 採用・不採用の判断を取り消し、入手済みに戻す。 */
  async resetDecision(actor, quotationId) {
    await this.db.transaction(async (tx) => {
      const q = await loadForUpdate(tx, quotationId);
      requireDecide(actor, q);

      if (EDITABLE.includes(q.status)) {
        throw new BusinessError('この見積はまだ採用・不採用が決まっていません。');
      }
      await ensureNotOrdered(tx, quotationId);

      await tx.execute(`
UPDATE dbo.t_quotation
SET Status = @Status, DecidedAt = NULL, DecidedByUserId = NULL, DecisionReason = NULL,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE QuotationId = @Id;`, { Id: quotationId, Status: Codes.QuoReceived, User: actor.userId });

      await auditTx(tx, actor, 'QUOTATION_DECISION_RESET', quotationId, q.quotationNo);
    });

    return this.get(quotationId);
  }

  async delete(actor, quotationId) {
    await this.db.transaction(async (tx) => {
      const q = await loadForUpdate(tx, quotationId);
      if (q.createdByUserId !== actor.userId && !actor.isAccountingStaff) {
        throw new BusinessError('他の利用者が登録した見積は編集できません。');
      }

      if (!EDITABLE.includes(q.status)) {
        throw new BusinessError(
          `ステータスが「${Codes.QuotationStatusName(q.status)}」の見積は削除できません。`
          + '先に判断を取り消してください。');
      }

      const used = int(await tx.scalar(
        'SELECT COUNT(*) AS n FROM dbo.t_purchase_order WHERE QuotationId = @Id;', { Id: quotationId }));
      if (used > 0) throw new BusinessError('この見積を参照している発注があるため削除できません。');

      await tx.execute('DELETE FROM dbo.t_quotation_line WHERE QuotationId = @Id;', { Id: quotationId });
      await tx.execute('DELETE FROM dbo.t_evidence WHERE SourceType = @T AND SourceId = @Id;',
        { T: 'QUOTATION', Id: quotationId });
      await tx.execute('DELETE FROM dbo.t_quotation WHERE QuotationId = @Id;', { Id: quotationId });

      await auditTx(tx, actor, 'QUOTATION_DELETED', quotationId, q.quotationNo);
    });
  }

  /** 登録した本人、経理、システム管理者が編集できる。 */
  async #requireEdit(actor, quotationId) {
    const owner = intOrNull(await this.db.scalar(
      'SELECT CreatedByUserId FROM dbo.t_quotation WHERE QuotationId = @Id;', { Id: quotationId }));
    if (owner === null) return;
    if (owner === actor.userId || actor.isAccountingStaff) return;
    throw new BusinessError('他の利用者が登録した見積は編集できません。');
  }
}

/*--- 補助 ---*/

/** 採用・不採用の判断は、登録者・部門長・経理・役員・管理者が行える。 */
function requireDecide(actor, q) {
  if (q.createdByUserId === actor.userId) return;
  if ([Codes.RoleManager, Codes.RoleAccounting, Codes.RoleExecutive, Codes.RoleAdmin]
    .includes(actor.roleCode)) return;
  throw new BusinessError('見積の採用・不採用を決める権限がありません。');
}

async function loadForUpdate(tx, quotationId) {
  const r = await tx.first(`
SELECT QuotationId, QuotationNo, RequestId, Status, ValidUntil, CreatedByUserId
FROM dbo.t_quotation WITH (UPDLOCK) WHERE QuotationId = @Id;`, { Id: quotationId });
  if (!r) throw new BusinessError('対象の見積が見つかりません。');

  return {
    quotationId: int(r.QuotationId),
    quotationNo: text(r.QuotationNo),
    requestId: intOrNull(r.RequestId),
    status: text(r.Status),
    validUntil: dateOnly(r.ValidUntil),
    createdByUserId: int(r.CreatedByUserId),
  };
}

async function ensureNotOrdered(tx, quotationId) {
  const used = int(await tx.scalar(
    'SELECT COUNT(*) AS n FROM dbo.t_purchase_order WHERE QuotationId = @Id AND Status <> @Canceled;',
    { Id: quotationId, Canceled: Codes.PoCanceled }));
  if (used > 0) {
    throw new BusinessError('この見積から発注が作成されています。先に発注を取り消してください。');
  }
}

async function auditTx(tx, actor, eventType, quotationId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'QUOTATION', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(quotationId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

/** 会計の四捨五入 (0.5 は絶対値の大きいほうへ)。 */
function roundAway(v) {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}
