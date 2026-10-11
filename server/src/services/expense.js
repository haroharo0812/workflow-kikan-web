/**
 * 経費精算。C# 版の ExpenseService に対応する。
 *
 * 申請 → 承認 → (仕訳起票は ExpenseJournalService) の流れを扱う。
 * 入力チェックは「エラー」と「注意」に分け、エラーが 1 件でもあれば提出できない。
 */

import { bool, buf, dateOnly, dateTime, int, intOrNull, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { buildRoute, canAct, GroupExpense } from './approval-route.js';
import { nextExpenseNo } from './numbering.js';
import { calculateTax, expenseCharge, findTransitionRate, isValidInvoiceRegNo, parseRounding } from './tax.js';

const REQUEST_SELECT = `
SELECT r.RequestId, r.RequestNo, r.ApplicantUserId, u.UserName AS ApplicantName,
       r.DeptCode, d.DeptName, r.RequestDate, r.Title, r.PaymentMethod, r.AdvanceAmount,
       r.PartnerCode, p.PartnerName, r.TotalAmount, r.TotalTax, r.TotalNet, r.Status,
       r.CurrentStepNo, r.SubmittedAt, r.CompletedAt, r.JournalId, j.JournalNo, r.PayableId,
       r.Remarks, r.CreatedAt, r.CreatedByUserId, r.UpdatedAt, r.UpdatedByUserId, r.RowVer
FROM dbo.t_expense_request r
INNER JOIN dbo.m_user u ON u.UserId = r.ApplicantUserId
INNER JOIN dbo.m_department d ON d.DeptCode = r.DeptCode
LEFT JOIN dbo.m_partner p ON p.PartnerCode = r.PartnerCode
LEFT JOIN dbo.t_journal j ON j.JournalId = r.JournalId`;

const LINE_SELECT = `
SELECT l.LineId, l.RequestId, l.[LineNo], l.ExpenseDate, l.CategoryCode, c.CategoryName,
       l.AccountCode, a.AccountName, l.DeptCode, d.DeptName, l.PartnerCode, p.PartnerName,
       l.Description, l.Attendees, l.Amount, l.TaxCode, t.TaxName, l.TaxAmount, l.NetAmount,
       l.DeductibleTax, l.NonDeductibleTax, l.HasReceipt, l.HasInvoiceReg, l.InvoiceRegNo,
       l.ReceiptFileName
FROM dbo.t_expense_line l
INNER JOIN dbo.m_expense_category c ON c.CategoryCode = l.CategoryCode
INNER JOIN dbo.m_account a ON a.AccountCode = l.AccountCode
INNER JOIN dbo.m_department d ON d.DeptCode = l.DeptCode
INNER JOIN dbo.m_tax_class t ON t.TaxCode = l.TaxCode
LEFT JOIN dbo.m_partner p ON p.PartnerCode = l.PartnerCode`;

const TASK_SELECT = `
SELECT t.TaskId, t.RequestId, t.StepNo, t.StepName, t.ApproverType, t.ApproverRole,
       t.ApproverUserId, au.UserName AS ApproverName, t.Status, t.ActedByUserId,
       cu.UserName AS ActedByName, t.ActedAt, t.Comment
FROM dbo.t_approval_task t
LEFT JOIN dbo.m_user au ON au.UserId = t.ApproverUserId
LEFT JOIN dbo.m_user cu ON cu.UserId = t.ActedByUserId`;

/*================================================================
 * 形を整える
 *==============================================================*/

function shapeRequest(r) {
  const status = text(r.Status);
  return {
    requestId: int(r.RequestId),
    requestNo: text(r.RequestNo),
    applicantUserId: int(r.ApplicantUserId),
    applicantName: text(r.ApplicantName),
    deptCode: text(r.DeptCode),
    deptName: text(r.DeptName),
    requestDate: dateOnly(r.RequestDate),
    title: text(r.Title),
    paymentMethod: text(r.PaymentMethod),
    paymentMethodName: Codes.PaymentMethodName(text(r.PaymentMethod)),
    advanceAmount: num(r.AdvanceAmount),
    partnerCode: str(r.PartnerCode),
    partnerName: str(r.PartnerName),
    totalAmount: num(r.TotalAmount),
    totalTax: num(r.TotalTax),
    totalNet: num(r.TotalNet),
    status,
    statusName: Codes.RequestStatusName(status),
    currentStepNo: int(r.CurrentStepNo),
    submittedAt: dateTime(r.SubmittedAt),
    completedAt: dateTime(r.CompletedAt),
    journalId: intOrNull(r.JournalId),
    journalNo: str(r.JournalNo),
    payableId: intOrNull(r.PayableId),
    remarks: str(r.Remarks),
    rowVer: buf(r.RowVer)?.toString('base64') ?? null,
    isEditable: status === Codes.ReqDraft || status === Codes.ReqReturned,
    lines: [],
    tasks: [],
  };
}

function shapeLine(r) {
  return {
    lineId: int(r.LineId),
    requestId: int(r.RequestId),
    lineNo: int(r.LineNo),
    expenseDate: dateOnly(r.ExpenseDate),
    categoryCode: text(r.CategoryCode),
    categoryName: text(r.CategoryName),
    accountCode: text(r.AccountCode),
    accountName: text(r.AccountName),
    deptCode: text(r.DeptCode),
    deptName: text(r.DeptName),
    partnerCode: str(r.PartnerCode),
    partnerName: str(r.PartnerName),
    description: text(r.Description),
    attendees: str(r.Attendees),
    amount: num(r.Amount),
    taxCode: text(r.TaxCode),
    taxName: text(r.TaxName),
    taxAmount: num(r.TaxAmount),
    netAmount: num(r.NetAmount),
    deductibleTax: num(r.DeductibleTax),
    nonDeductibleTax: num(r.NonDeductibleTax),
    hasReceipt: bool(r.HasReceipt),
    hasInvoiceReg: bool(r.HasInvoiceReg),
    invoiceRegNo: str(r.InvoiceRegNo),
    receiptFileName: str(r.ReceiptFileName),
    expenseChargeAmount: num(r.NetAmount) + num(r.NonDeductibleTax),
  };
}

function shapeTask(r) {
  const status = text(r.Status);
  return {
    taskId: int(r.TaskId),
    requestId: int(r.RequestId),
    stepNo: int(r.StepNo),
    stepName: text(r.StepName),
    approverType: text(r.ApproverType),
    approverRole: str(r.ApproverRole),
    approverUserId: intOrNull(r.ApproverUserId),
    approverName: str(r.ApproverName),
    status,
    statusName: Codes.TaskStatusName(status),
    actedByUserId: intOrNull(r.ActedByUserId),
    actedByName: str(r.ActedByName),
    actedAt: dateTime(r.ActedAt),
    comment: str(r.Comment),
  };
}

/*================================================================
 * サービス
 *==============================================================*/

export class ExpenseService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  /*--- 参照 ---*/

  async get(requestId) {
    const row = await this.db.first(`${REQUEST_SELECT} WHERE r.RequestId = @Id;`, { Id: requestId });
    if (!row) return null;

    const req = shapeRequest(row);
    const [lines, tasks, history] = await Promise.all([
      this.db.query(`${LINE_SELECT} WHERE l.RequestId = @Id ORDER BY l.[LineNo];`, { Id: requestId }),
      this.db.query(`${TASK_SELECT} WHERE t.RequestId = @Id ORDER BY t.StepNo;`, { Id: requestId }),
      this.getHistory(requestId),
    ]);

    req.lines = lines.map(shapeLine);
    req.tasks = tasks.map(shapeTask);
    req.history = history;
    return req;
  }

  async search(f = {}) {
    const rows = await this.db.query(`${REQUEST_SELECT}
WHERE (@From IS NULL OR r.RequestDate >= @From)
  AND (@To IS NULL OR r.RequestDate <= @To)
  AND (@Status IS NULL OR r.Status = @Status)
  AND (@Applicant IS NULL OR r.ApplicantUserId = @Applicant)
  AND (@Dept IS NULL OR r.DeptCode = @Dept)
  AND (@Kw IS NULL OR r.Title LIKE @Kw OR r.RequestNo LIKE @Kw)
  AND (@ApprovedOnly = 0 OR (r.Status = @Approved AND r.JournalId IS NULL))
ORDER BY r.RequestId DESC;`, {
      From: f.from || null, To: f.to || null,
      Status: f.status || null,
      Applicant: f.applicantUserId ?? null,
      Dept: f.deptCode || null,
      Kw: f.keyword ? `%${f.keyword}%` : null,
      ApprovedOnly: f.approvedOnly ? 1 : 0,
      Approved: Codes.ReqApproved,
    });
    return rows.map(shapeRequest);
  }

  async getHistory(requestId) {
    const rows = await this.db.query(`
SELECT h.HistoryId, h.RequestId, h.StepNo, h.ActionCode, h.ActorUserId,
       u.UserName AS ActorName, h.Comment, h.ActedAt
FROM dbo.t_approval_history h
INNER JOIN dbo.m_user u ON u.UserId = h.ActorUserId
WHERE h.RequestId = @Id
ORDER BY h.HistoryId;`, { Id: requestId });

    return rows.map((r) => ({
      historyId: int(r.HistoryId),
      stepNo: int(r.StepNo),
      actionCode: text(r.ActionCode),
      actionName: Codes.ActionName(text(r.ActionCode)),
      actorUserId: int(r.ActorUserId),
      actorName: text(r.ActorName),
      comment: str(r.Comment),
      actedAt: dateTime(r.ActedAt),
    }));
  }

  /** 自分が承認すべき申請。 */
  async getApprovalInbox(user) {
    const rows = await this.db.query(`
SELECT r.RequestId, r.RequestNo, r.RequestDate, u.UserName AS ApplicantName,
       d.DeptName, r.Title, r.TotalAmount, t.StepNo, t.StepName, r.SubmittedAt
FROM dbo.t_approval_task t
INNER JOIN dbo.t_expense_request r ON r.RequestId = t.RequestId
INNER JOIN dbo.m_user u ON u.UserId = r.ApplicantUserId
INNER JOIN dbo.m_department d ON d.DeptCode = r.DeptCode
WHERE t.Status = @Waiting
  AND r.Status = @Pending
  AND t.StepNo = r.CurrentStepNo
  AND r.ApplicantUserId <> @Me
  AND ( t.ApproverUserId = @Me
     OR (t.ApproverType = @RoleType AND t.ApproverRole = @MyRole) )
ORDER BY r.SubmittedAt;`, {
      Waiting: Codes.TaskWaiting, Pending: Codes.ReqPending,
      Me: user.userId, RoleType: Codes.ApproverRole, MyRole: user.roleCode,
    });

    return rows.map((r) => ({
      requestId: int(r.RequestId),
      requestNo: text(r.RequestNo),
      requestDate: dateOnly(r.RequestDate),
      applicantName: text(r.ApplicantName),
      deptName: text(r.DeptName),
      title: text(r.Title),
      totalAmount: num(r.TotalAmount),
      stepNo: int(r.StepNo),
      stepName: text(r.StepName),
      submittedAt: dateTime(r.SubmittedAt),
    }));
  }

  /*--- 計算 ---*/

  /** 明細の消費税を計算し直し、ヘッダの合計を更新する。 */
  async recalculate(req) {
    const [taxList, transitions, roundingValue] = await Promise.all([
      this.master.listTaxClasses(false),
      this.master.listInvoiceTransitions(),
      this.master.getConfig(Codes.CfgTaxRounding, 'FLOOR'),
    ]);

    const taxes = new Map(taxList.map((t) => [t.taxCode, t]));
    const mode = parseRounding(roundingValue);

    for (const line of req.lines) {
      const tax = taxes.get(line.taxCode);
      if (!tax) throw new BusinessError(`税区分 '${line.taxCode}' が存在しません。`);

      const rate = findTransitionRate(transitions, line.expenseDate);
      const r = calculateTax(line.amount, tax, line.hasInvoiceReg, rate, mode);

      line.taxAmount = r.taxAmount;
      line.netAmount = r.netAmount;
      line.deductibleTax = r.deductibleTax;
      line.nonDeductibleTax = r.nonDeductibleTax;
      line.expenseChargeAmount = expenseCharge(r);
    }

    req.totalAmount = req.lines.reduce((s, l) => s + Number(l.amount || 0), 0);
    req.totalTax = req.lines.reduce((s, l) => s + Number(l.deductibleTax || 0), 0);
    req.totalNet = req.lines.reduce((s, l) => s + Number(l.expenseChargeAmount || 0), 0);
    return req;
  }

  /*--- 入力チェック ---*/

  /** エラーが 1 件でもあれば提出できない。注意は出すだけ。 */
  async validate(req) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    if (!String(req.title ?? '').trim()) err('件名', '件名を入力してください。');
    if ((req.lines ?? []).length === 0) err('明細', '明細を1件以上入力してください。');

    if (req.paymentMethod === Codes.PayCard && !req.partnerCode) {
      err('カード会社', '法人カードの場合はカード会社 (取引先) を指定してください。');
    }
    if (req.paymentMethod === Codes.PayAdvance && Number(req.advanceAmount) <= 0) {
      err('仮払金額', '仮払精算の場合は仮払金額を入力してください。');
    }
    if (req.paymentMethod !== Codes.PayAdvance && Number(req.advanceAmount) !== 0) {
      err('仮払金額', '仮払精算以外では仮払金額を0にしてください。');
    }

    const [catList, partnerList, deadlineValue] = await Promise.all([
      this.master.listCategories(false),
      this.master.listPartners(false),
      this.master.getConfig(Codes.CfgExpenseDeadline, '60'),
    ]);

    const categories = new Map(catList.map((c) => [c.categoryCode, c]));
    const partners = new Set(partnerList.map((p) => p.partnerCode));
    const deadlineDays = Number(deadlineValue) || 60;
    const today = new Date(); today.setHours(0, 0, 0, 0);

    for (const line of req.lines ?? []) {
      const target = `明細${line.lineNo}`;
      const cat = categories.get(line.categoryCode);

      if (!cat) {
        err(target, `費目 '${line.categoryCode}' が存在しません。`);
        continue;
      }
      if (!cat.isActive) err(target, `費目 '${cat.categoryName}' は現在使用できません。`);
      if (Number(line.amount) <= 0) err(target, '金額は1円以上で入力してください。');
      if (!String(line.description ?? '').trim()) err(target, '摘要を入力してください。');

      const d = new Date(`${line.expenseDate}T00:00:00`);
      if (d > today) err(target, `発生日 ${line.expenseDate} が未来日です。`);

      const elapsed = Math.round((today - d) / 86400000);
      if (elapsed > deadlineDays) {
        err(target, `発生日から${elapsed}日経過しています。申請期限は${deadlineDays}日以内です。経理へ相談してください。`);
      } else if (elapsed > deadlineDays * 0.75) {
        warn(target, `発生日から${elapsed}日経過しています (期限${deadlineDays}日)。早めに申請してください。`);
      }

      if (cat.limitPerLine !== null && Number(line.amount) > cat.limitPerLine) {
        err(target, `費目 '${cat.categoryName}' の上限 ${yen(cat.limitPerLine)} 円を超えています (申請額 ${yen(line.amount)} 円)。`);
      }
      if (!line.hasReceipt && Number(line.amount) > Number(cat.receiptRequiredOver ?? 0)) {
        err(target, `領収書が必要です (費目 '${cat.categoryName}' は ${yen(cat.receiptRequiredOver)} 円超で領収書必須)。`);
      }
      if (cat.requiresAttendees && !String(line.attendees ?? '').trim()) {
        err(target, `費目 '${cat.categoryName}' は参加者・相手先の記載が必要です。`);
      }
      if (cat.requiresPartner && !line.partnerCode) {
        err(target, `費目 '${cat.categoryName}' は取引先の指定が必要です。`);
      }
      if (line.partnerCode && !partners.has(line.partnerCode)) {
        err(target, `取引先 '${line.partnerCode}' が存在しません。`);
      }

      // インボイス : 登録番号がない課税仕入れは控除額が減るため注意を出す
      if (Number(line.taxAmount) > 0 && !line.hasInvoiceReg) {
        warn(target, `適格請求書 (インボイス) なしとして計上します。控除対象外消費税 ${yen(line.nonDeductibleTax)} 円を費用に算入します。`);
      }
      if (line.hasInvoiceReg && !line.invoiceRegNo) {
        warn(target, '登録番号 (T+13桁) が未入力です。');
      }
      if (line.invoiceRegNo && !isValidInvoiceRegNo(line.invoiceRegNo)) {
        warn(target, `登録番号 '${line.invoiceRegNo}' の形式が正しくありません (T + 数字13桁)。`);
      }
    }

    if (req.paymentMethod === Codes.PayAdvance && Number(req.advanceAmount) > 0) {
      const diff = Number(req.totalAmount) - Number(req.advanceAmount);
      if (diff > 0) warn('仮払精算', `仮払額を ${yen(diff)} 円超過しています。差額は未払金として追加支給します。`);
      else if (diff < 0) warn('仮払精算', `仮払額が ${yen(-diff)} 円余っています。差額は未収入金として返金対象になります。`);
    }

    return issues;
  }

  /*--- 登録・更新・削除 ---*/

  /** 下書きの保存。requestId を返す。 */
  async save(actor, req) {
    if (req.requestId && !req.isEditable) {
      throw new BusinessError(`ステータスが「${req.statusName}」の申請は編集できません。`);
    }
    if (req.requestId && req.applicantUserId !== actor.userId && !actor.isAdmin) {
      throw new BusinessError('他の利用者の申請は編集できません。');
    }

    await this.recalculate(req);

    return this.db.transaction(async (tx) => {
      let requestId = int(req.requestId);

      if (!requestId) {
        const requestNo = await nextExpenseNo(tx, req.requestDate);

        const id = await tx.scalar(`
INSERT INTO dbo.t_expense_request
 (RequestNo, ApplicantUserId, DeptCode, RequestDate, Title, PaymentMethod, AdvanceAmount,
  PartnerCode, TotalAmount, TotalTax, TotalNet, Status, CurrentStepNo, Remarks,
  CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.RequestId
VALUES (@No, @Applicant, @Dept, @Date, @Title, @Pm, @Adv, @Partner,
        @Total, @Tax, @Net, @Status, 0, @Remarks, @User, @User);`, {
          No: requestNo,
          Applicant: req.applicantUserId || actor.userId,
          Dept: req.deptCode || actor.deptCode,
          Date: req.requestDate, Title: req.title,
          Pm: req.paymentMethod, Adv: num(req.advanceAmount),
          Partner: req.partnerCode || null,
          Total: req.totalAmount, Tax: req.totalTax, Net: req.totalNet,
          Status: Codes.ReqDraft, Remarks: req.remarks || null, User: actor.userId,
        });

        requestId = int(id);
        req.requestNo = requestNo;
        await this.#auditTx(tx, actor, 'EXPENSE_CREATED', requestId, requestNo);
      } else {
        const cur = await tx.first(
          'SELECT Status, RowVer FROM dbo.t_expense_request WITH (UPDLOCK) WHERE RequestId = @Id;',
          { Id: requestId });
        if (!cur) throw new BusinessError('対象の申請が見つかりません。');

        const status = text(cur.Status);
        if (status !== Codes.ReqDraft && status !== Codes.ReqReturned) {
          throw new BusinessError(
            `ステータスが「${Codes.RequestStatusName(status)}」に変わっています。画面を再表示してください。`);
        }

        if (req.rowVer && buf(cur.RowVer)?.toString('base64') !== req.rowVer) {
          throw new BusinessError('他の利用者がこの申請を更新しました。画面を再表示してからやり直してください。');
        }

        await tx.execute(`
UPDATE dbo.t_expense_request
SET DeptCode = @Dept, RequestDate = @Date, Title = @Title, PaymentMethod = @Pm,
    AdvanceAmount = @Adv, PartnerCode = @Partner, TotalAmount = @Total, TotalTax = @Tax,
    TotalNet = @Net, Remarks = @Remarks, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, {
          Id: requestId, Dept: req.deptCode, Date: req.requestDate, Title: req.title,
          Pm: req.paymentMethod, Adv: num(req.advanceAmount), Partner: req.partnerCode || null,
          Total: req.totalAmount, Tax: req.totalTax, Net: req.totalNet,
          Remarks: req.remarks || null, User: actor.userId,
        });

        await tx.execute('DELETE FROM dbo.t_expense_line WHERE RequestId = @Id;', { Id: requestId });
        await this.#auditTx(tx, actor, 'EXPENSE_UPDATED', requestId, req.requestNo);
      }

      let no = 1;
      for (const l of req.lines) {
        l.lineNo = no++;
        await tx.execute(`
INSERT INTO dbo.t_expense_line
 (RequestId, [LineNo], ExpenseDate, CategoryCode, AccountCode, DeptCode, PartnerCode,
  Description, Attendees, Amount, TaxCode, TaxAmount, NetAmount, DeductibleTax,
  NonDeductibleTax, HasReceipt, HasInvoiceReg, InvoiceRegNo, ReceiptFileName)
VALUES (@Req, @No, @Date, @Cat, @Acc, @Dept, @Partner, @Desc, @Att, @Amount, @Tax,
        @TaxAmt, @Net, @Ded, @NonDed, @Receipt, @Inv, @InvNo, @File);`, {
          Req: requestId, No: l.lineNo, Date: l.expenseDate,
          Cat: l.categoryCode, Acc: l.accountCode, Dept: l.deptCode,
          Partner: l.partnerCode || null, Desc: l.description, Att: l.attendees || null,
          Amount: num(l.amount), Tax: l.taxCode, TaxAmt: num(l.taxAmount), Net: num(l.netAmount),
          Ded: num(l.deductibleTax), NonDed: num(l.nonDeductibleTax),
          Receipt: l.hasReceipt ? 1 : 0, Inv: l.hasInvoiceReg ? 1 : 0,
          InvNo: l.invoiceRegNo || null, File: l.receiptFileName || null,
        });
      }

      return requestId;
    });
  }

  async delete(actor, requestId) {
    await this.db.transaction(async (tx) => {
      const cur = await tx.first(
        'SELECT Status, RequestNo, ApplicantUserId FROM dbo.t_expense_request WITH (UPDLOCK) WHERE RequestId = @Id;',
        { Id: requestId });
      if (!cur) throw new BusinessError('対象の申請が見つかりません。');

      if (int(cur.ApplicantUserId) !== actor.userId && !actor.isAdmin) {
        throw new BusinessError('他の利用者の申請は削除できません。');
      }
      if (text(cur.Status) !== Codes.ReqDraft) {
        throw new BusinessError('下書きの申請のみ削除できます。申請済みのものは取下げてください。');
      }

      // C# 版・Java 版と同じく不具合を修正: 下書きを削除しても証憑の登録 (t_evidence) が残り、
      // どの申請にも属さない証憑になっていた (証憑は WinForms 版・ASP.NET 版から同じ DB に登録される)。
      // 登録だけを消す (ファイルの実体は消さない)。フォルダをロックした証憑があれば削除しない。
      const locked = int(await tx.scalar(
        'SELECT COUNT(*) FROM dbo.t_evidence WHERE SourceType = @T AND SourceId = @Id AND IsFolderLocked = 1;',
        { T: 'EXPENSE_REQUEST', Id: requestId }));
      if (locked > 0) {
        throw new BusinessError('フォルダをロックした証憑があるため削除できません。先にロックを解除してください。');
      }
      await tx.execute('DELETE FROM dbo.t_evidence WHERE SourceType = @T AND SourceId = @Id;',
        { T: 'EXPENSE_REQUEST', Id: requestId });

      await tx.execute('DELETE FROM dbo.t_expense_request WHERE RequestId = @Id;', { Id: requestId });
      await this.#auditTx(tx, actor, 'EXPENSE_DELETED', requestId, text(cur.RequestNo));
    });
  }

  /*--- ワークフロー ---*/

  /** 提出する。承認ルートを組み立てて承認待ちにする。 */
  async submit(actor, requestId, comment = null) {
    const req = await this.get(requestId);
    if (!req) throw new BusinessError('対象の申請が見つかりません。');

    if (req.applicantUserId !== actor.userId && !actor.isAdmin) {
      throw new BusinessError('他の利用者の申請は提出できません。');
    }
    if (!req.isEditable) {
      throw new BusinessError(`ステータスが「${req.statusName}」の申請は提出できません。`);
    }

    const issues = await this.validate(req);
    const errors = issues.filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError('入力内容にエラーがあります。\n\n' +
        errors.map((e) => `・${e.target} : ${e.message}`).join('\n'));
    }

    await this.db.transaction(async (tx) => {
      const steps = await buildRoute(tx, {
        ruleGroup: GroupExpense,
        amount: req.totalAmount,
        deptCode: req.deptCode,
        deptName: req.deptName || req.deptCode,
        applicantUserId: req.applicantUserId,
      });

      await tx.execute('DELETE FROM dbo.t_approval_task WHERE RequestId = @Id;', { Id: requestId });

      for (const s of steps) {
        await tx.execute(`
INSERT INTO dbo.t_approval_task
 (RequestId, StepNo, StepName, ApproverType, ApproverRole, ApproverUserId, Status,
  ActedByUserId, ActedAt, Comment)
VALUES (@Req, @Step, @Name, @Type, @Role, @User, @Status, @ActedBy, @ActedAt, @Comment);`, {
          Req: requestId, Step: s.stepNo, Name: s.stepName, Type: s.approverType,
          Role: s.approverRole, User: s.approverUserId, Status: s.status,
          ActedBy: s.actedByUserId, ActedAt: s.actedAt, Comment: s.comment,
        });
      }

      const firstWaiting = steps.find((s) => s.status === Codes.TaskWaiting);

      if (!firstWaiting) {
        // すべてスキップされた (申請者が全承認者) 場合は即承認済み
        await tx.execute(`
UPDATE dbo.t_expense_request
SET Status = @Status, CurrentStepNo = 0, SubmittedAt = SYSDATETIME(), CompletedAt = SYSDATETIME(),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, { Status: Codes.ReqApproved, User: actor.userId, Id: requestId });
      } else {
        await tx.execute(`
UPDATE dbo.t_expense_request
SET Status = @Status, CurrentStepNo = @Step, SubmittedAt = SYSDATETIME(), CompletedAt = NULL,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, {
          Status: Codes.ReqPending, Step: firstWaiting.stepNo, User: actor.userId, Id: requestId,
        });
      }

      await addHistory(tx, requestId, 0, Codes.ActSubmit, actor.userId, comment);
      await this.#auditTx(tx, actor, 'EXPENSE_SUBMITTED', requestId,
        `${req.requestNo} ${yen(req.totalAmount)}円`);
    });
  }

  approve(actor, requestId, comment) {
    return this.#actOnTask(actor, requestId, comment, Codes.TaskApproved);
  }

  reject(actor, requestId, comment) {
    if (!String(comment ?? '').trim()) throw new BusinessError('却下する場合は理由を入力してください。');
    return this.#actOnTask(actor, requestId, comment, Codes.TaskRejected);
  }

  return_(actor, requestId, comment) {
    if (!String(comment ?? '').trim()) throw new BusinessError('差戻しの場合は理由を入力してください。');
    return this.#actOnTask(actor, requestId, comment, Codes.TaskReturned);
  }

  async #actOnTask(actor, requestId, comment, action) {
    await this.db.transaction(async (tx) => {
      const req = await tx.first(`
SELECT RequestId, RequestNo, ApplicantUserId, Status, CurrentStepNo, TotalAmount
FROM dbo.t_expense_request WITH (UPDLOCK) WHERE RequestId = @Id;`, { Id: requestId });
      if (!req) throw new BusinessError('対象の申請が見つかりません。');

      const status = text(req.Status);
      if (status !== Codes.ReqPending) {
        throw new BusinessError(
          `ステータスが「${Codes.RequestStatusName(status)}」のため承認操作はできません。画面を再表示してください。`);
      }
      if (int(req.ApplicantUserId) === actor.userId) {
        throw new BusinessError('自分自身の申請は承認できません。');
      }

      const step = int(req.CurrentStepNo);
      const task = await tx.first(`
SELECT TaskId, StepNo, StepName, ApproverType, ApproverRole, ApproverUserId, Status
FROM dbo.t_approval_task WITH (UPDLOCK)
WHERE RequestId = @Id AND StepNo = @Step;`, { Id: requestId, Step: step });
      if (!task) throw new BusinessError('承認タスクが見つかりません。');

      if (text(task.Status) !== Codes.TaskWaiting) {
        throw new BusinessError('このステップは既に処理済みです。画面を再表示してください。');
      }
      if (!canAct(actor, text(task.ApproverType), str(task.ApproverRole), intOrNull(task.ApproverUserId))) {
        throw new BusinessError(`「${text(task.StepName)}」を承認する権限がありません。`);
      }

      await tx.execute(`
UPDATE dbo.t_approval_task
SET Status = @Status, ActedByUserId = @User, ActedAt = SYSDATETIME(), Comment = @Comment
WHERE TaskId = @TaskId;`, {
        Status: action, User: actor.userId, Comment: comment || null, TaskId: int(task.TaskId),
      });

      const no = text(req.RequestNo);

      if (action === Codes.TaskApproved) {
        const next = await tx.scalar(`
SELECT MIN(StepNo) AS n FROM dbo.t_approval_task
WHERE RequestId = @Id AND StepNo > @Step AND Status = @Waiting;`,
          { Id: requestId, Step: step, Waiting: Codes.TaskWaiting });

        if (next === null || next === undefined) {
          await tx.execute(`
UPDATE dbo.t_expense_request
SET Status = @Status, CurrentStepNo = 0, CompletedAt = SYSDATETIME(),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, { Status: Codes.ReqApproved, User: actor.userId, Id: requestId });
        } else {
          await tx.execute(`
UPDATE dbo.t_expense_request
SET CurrentStepNo = @Next, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, { Next: int(next), User: actor.userId, Id: requestId });
        }

        await addHistory(tx, requestId, int(task.StepNo), Codes.ActApprove, actor.userId, comment);
        await this.#auditTx(tx, actor, 'EXPENSE_APPROVED', requestId,
          `${no} step${int(task.StepNo)} ${text(task.StepName)}`);
      } else if (action === Codes.TaskRejected) {
        await tx.execute(`
UPDATE dbo.t_expense_request
SET Status = @Status, CurrentStepNo = 0, CompletedAt = SYSDATETIME(),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, { Status: Codes.ReqRejected, User: actor.userId, Id: requestId });

        await addHistory(tx, requestId, int(task.StepNo), Codes.ActReject, actor.userId, comment);
        await this.#auditTx(tx, actor, 'EXPENSE_REJECTED', requestId, no);
      } else if (action === Codes.TaskReturned) {
        await tx.execute(`
UPDATE dbo.t_expense_request
SET Status = @Status, CurrentStepNo = 0, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, { Status: Codes.ReqReturned, User: actor.userId, Id: requestId });

        await addHistory(tx, requestId, int(task.StepNo), Codes.ActReturn, actor.userId, comment);
        await this.#auditTx(tx, actor, 'EXPENSE_RETURNED', requestId, no);
      }
    });
  }

  /** 取下げ。申請者のみ、承認完了前に限る。 */
  async cancel(actor, requestId, comment) {
    await this.db.transaction(async (tx) => {
      const cur = await tx.first(
        'SELECT Status, RequestNo, ApplicantUserId FROM dbo.t_expense_request WITH (UPDLOCK) WHERE RequestId = @Id;',
        { Id: requestId });
      if (!cur) throw new BusinessError('対象の申請が見つかりません。');

      if (int(cur.ApplicantUserId) !== actor.userId && !actor.isAdmin) {
        throw new BusinessError('他の利用者の申請は取下げできません。');
      }

      const status = text(cur.Status);
      if (![Codes.ReqDraft, Codes.ReqPending, Codes.ReqReturned].includes(status)) {
        throw new BusinessError(
          `ステータスが「${Codes.RequestStatusName(status)}」の申請は取下げできません。`);
      }

      await tx.execute(`
UPDATE dbo.t_expense_request
SET Status = @Status, CurrentStepNo = 0, CompletedAt = SYSDATETIME(),
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, { Status: Codes.ReqCanceled, User: actor.userId, Id: requestId });

      await tx.execute(`
UPDATE dbo.t_approval_task SET Status = @Skipped
WHERE RequestId = @Id AND Status = @Waiting;`,
        { Skipped: Codes.TaskSkipped, Id: requestId, Waiting: Codes.TaskWaiting });

      await addHistory(tx, requestId, 0, Codes.ActCancel, actor.userId, comment);
      await this.#auditTx(tx, actor, 'EXPENSE_CANCELED', requestId, text(cur.RequestNo));
    });
  }

  /** トランザクションの中から監査ログを書く。 */
  async #auditTx(tx, actor, eventType, requestId, detail) {
    await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'EXPENSE', @TargetId, @Detail);`, {
      UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
      TargetId: String(requestId), Detail: detail ? String(detail).slice(0, 2000) : null,
    });
  }
}

async function addHistory(tx, requestId, stepNo, action, actorUserId, comment) {
  await tx.execute(`
INSERT INTO dbo.t_approval_history (RequestId, StepNo, ActionCode, ActorUserId, Comment)
VALUES (@Req, @Step, @Action, @User, @Comment);`, {
    Req: requestId, Step: stepNo, Action: action, User: actorUserId, Comment: comment || null,
  });
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}
