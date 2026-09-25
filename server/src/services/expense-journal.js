/**
 * 経費精算からの仕訳起票。C# 版の ExpenseJournalService に対応する。
 *
 *  ■ 立替精算 (REIMBURSE)
 *     借) 各費用科目 / 仮払消費税等   貸) 未払金 (本人)
 *
 *  ■ 仮払精算 (ADVANCE)
 *     借) 各費用科目 / 仮払消費税等   貸) 仮払金 (仮払額)
 *     ・精算額 > 仮払額 : 貸) 未払金 (差額)   … 追加支給
 *     ・精算額 < 仮払額 : 借) 未収入金 (差額) … 返金対象
 *
 *  ■ 法人カード (CARD)
 *     借) 各費用科目 / 仮払消費税等   貸) 未払金 (カード会社)
 */

import { dateOnly, int, intOrNull, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { createJournal } from './journal.js';
import { nextPayableNo } from './numbering.js';

export class ExpenseJournalService {
  constructor(db, audit, expense, master) {
    this.db = db;
    this.audit = audit;
    this.expense = expense;
    this.master = master;
  }

  #requireAccounting(actor) {
    if (!actor.isAccountingStaff) {
      throw new BusinessError('仕訳を起票する権限がありません。経理担当者に依頼してください。');
    }
  }

  /** 1 件起票する。 */
  async journalize(actor, requestId, journalDate = null) {
    this.#requireAccounting(actor);
    return this.db.transaction((tx) => this.#journalizeInternal(tx, actor, requestId, journalDate));
  }

  /** まとめて起票する。できたものと、できなかった理由を返す。 */
  async journalizeMany(actor, requestIds, journalDate = null) {
    this.#requireAccounting(actor);

    const journalIds = [];
    const errors = [];

    for (const id of requestIds ?? []) {
      try {
        journalIds.push(
          await this.db.transaction((tx) => this.#journalizeInternal(tx, actor, id, journalDate)));
      } catch (e) {
        errors.push(`申請ID ${id}: ${e.message}`);
      }
    }
    return { journalIds, errors };
  }

  async #journalizeInternal(tx, actor, requestId, journalDate) {
    const req = await tx.first(`
SELECT r.RequestId, r.RequestNo, r.ApplicantUserId, u.UserName AS ApplicantName, r.DeptCode,
       r.RequestDate, r.Title, r.PaymentMethod, r.AdvanceAmount, r.PartnerCode,
       r.TotalAmount, r.TotalTax, r.TotalNet, r.Status, r.CompletedAt, r.JournalId
FROM dbo.t_expense_request r WITH (UPDLOCK)
INNER JOIN dbo.m_user u ON u.UserId = r.ApplicantUserId
WHERE r.RequestId = @Id;`, { Id: requestId });
    if (!req) throw new BusinessError('対象の申請が見つかりません。');

    const no = text(req.RequestNo);
    const status = text(req.Status);
    if (status !== Codes.ReqApproved) {
      throw new BusinessError(
        `${no} : ステータスが「${Codes.RequestStatusName(status)}」です。承認済みの申請のみ起票できます。`);
    }
    if (intOrNull(req.JournalId) !== null) {
      throw new BusinessError(`${no} : 既に仕訳が起票されています。`);
    }

    const lines = await tx.query(`
SELECT [LineNo], AccountCode, DeptCode, PartnerCode, Description,
       Amount, TaxCode, NetAmount, DeductibleTax, NonDeductibleTax
FROM dbo.t_expense_line WHERE RequestId = @Id ORDER BY [LineNo];`, { Id: requestId });

    if (lines.length === 0) throw new BusinessError(`${no} : 明細がありません。`);

    const cfg = async (key, fallback) => {
      const v = await tx.scalar(
        'SELECT ConfigValue FROM dbo.m_system_config WHERE ConfigKey = @K;', { K: key });
      return v === null || v === undefined ? fallback : String(v);
    };

    const accInputTax = await cfg(Codes.CfgAccInputTax, '1210');
    const accAdvance = await cfg(Codes.CfgAccAdvance, '1160');
    const accPayable = await cfg(Codes.CfgAccPayableOther, '2120');
    const accReceivable = await cfg(Codes.CfgAccReceivableOther, '1180');

    const date = journalDate
      || dateOnly(req.CompletedAt)
      || dateOnly(req.RequestDate);

    const applicantName = text(req.ApplicantName);
    const title = text(req.Title);
    const deptCode = text(req.DeptCode);
    const paymentMethod = text(req.PaymentMethod);
    const advanceAmount = num(req.AdvanceAmount);
    const partnerCode = str(req.PartnerCode);

    const journal = {
      journalDate: date,
      journalType: Codes.JnlExpense,
      description: `経費精算 ${no} ${title} (${applicantName})`,
      status: Codes.JnlDraft,
      sourceType: 'EXPENSE_REQUEST',
      sourceId: requestId,
      taxCalcMode: 'LINE',
      taxAdjustment: 0,
      lines: [],
    };

    /*--- 借方 : 費用 (勘定科目 × 部門でまとめる) ---*/
    const groups = new Map();
    for (const l of lines) {
      const key = `${text(l.AccountCode)}|${text(l.DeptCode)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(l);
    }

    for (const key of [...groups.keys()].sort()) {
      const g = groups.get(key);
      const [accountCode, dept] = key.split('|');
      const amount = g.reduce((s, l) => s + num(l.NetAmount) + num(l.NonDeductibleTax), 0);
      if (amount === 0) continue;

      const partners = [...new Set(g.map((l) => str(l.PartnerCode)))];
      const taxCodes = [...new Set(g.map((l) => text(l.TaxCode)))];
      const descriptions = [...new Set(g.map((l) => text(l.Description)))];

      journal.lines.push({
        drCr: Codes.Debit,
        accountCode,
        deptCode: dept,
        partnerCode: partners.length === 1 ? partners[0] : null,
        amount,
        taxCode: taxCodes.length === 1 ? taxCodes[0] : null,
        taxAmount: g.reduce((s, l) => s + num(l.DeductibleTax), 0),
        description: shorten(descriptions.join(' / '), 200),
      });
    }

    /*--- 借方 : 仮払消費税等 ---*/
    const inputTax = lines.reduce((s, l) => s + num(l.DeductibleTax), 0);
    if (inputTax > 0) {
      journal.lines.push({
        drCr: Codes.Debit, accountCode: accInputTax, deptCode: Codes.DeptCommon,
        amount: inputTax, taxAmount: 0, description: `経費精算 ${no} 消費税`,
      });
    }

    const debitTotal = journal.lines.reduce((s, l) => s + l.amount, 0);

    /*--- 貸方 ---*/
    let payableAmount = 0;
    let payeeType = Codes.PayeeEmployee;
    let payeePartner = null;

    if (paymentMethod === Codes.PayReimburse) {
      journal.lines.push({
        drCr: Codes.Credit, accountCode: accPayable, deptCode: Codes.DeptCommon,
        amount: debitTotal, taxAmount: 0, description: `${applicantName} 立替分`,
      });
      payableAmount = debitTotal;
    } else if (paymentMethod === Codes.PayAdvance) {
      journal.lines.push({
        drCr: Codes.Credit, accountCode: accAdvance, deptCode,
        amount: advanceAmount, taxAmount: 0, description: `${applicantName} 仮払金精算`,
      });

      const diff = debitTotal - advanceAmount;
      if (diff > 0) {
        journal.lines.push({
          drCr: Codes.Credit, accountCode: accPayable, deptCode: Codes.DeptCommon,
          amount: diff, taxAmount: 0, description: `${applicantName} 仮払超過分 (追加支給)`,
        });
        payableAmount = diff;
      } else if (diff < 0) {
        journal.lines.push({
          drCr: Codes.Debit, accountCode: accReceivable, deptCode: Codes.DeptCommon,
          amount: -diff, taxAmount: 0, description: `${applicantName} 仮払残 (返金予定)`,
        });
      }
    } else if (paymentMethod === Codes.PayCard) {
      if (!partnerCode) {
        throw new BusinessError(`${no} : 法人カードの取引先 (カード会社) が設定されていません。`);
      }
      journal.lines.push({
        drCr: Codes.Credit, accountCode: accPayable, deptCode: Codes.DeptCommon,
        partnerCode, amount: debitTotal, taxAmount: 0, description: '法人カード利用分',
      });
      payableAmount = debitTotal;
      payeeType = Codes.PayeePartner;
      payeePartner = partnerCode;
    } else {
      throw new BusinessError(`${no} : 支払方法 '${paymentMethod}' に対応する仕訳パターンがありません。`);
    }

    const journalId = await createJournal(tx, actor, journal);
    const journalNo = text(await tx.scalar(
      'SELECT JournalNo FROM dbo.t_journal WHERE JournalId = @Id;', { Id: journalId }));

    /*--- 債務の登録 ---*/
    let payableId = null;
    if (payableAmount > 0) {
      const dueDate = endOfNextMonth(date);
      const payableNo = await nextPayableNo(tx, date);

      payableId = int(await tx.scalar(`
INSERT INTO dbo.t_payable
 (PayableNo, PayeeType, PayeeUserId, PayeePartnerCode, SourceType, SourceId,
  AccountCode, DueDate, Amount, PaidAmount, Status, Description)
OUTPUT INSERTED.PayableId
VALUES (@No, @Type, @UserId, @Partner, @SrcType, @SrcId, @Acc, @Due, @Amount, 0, @Status, @Desc);`, {
        No: payableNo, Type: payeeType,
        UserId: payeeType === Codes.PayeeEmployee ? int(req.ApplicantUserId) : null,
        Partner: payeePartner, SrcType: 'EXPENSE_REQUEST', SrcId: requestId,
        Acc: accPayable, Due: dueDate, Amount: payableAmount,
        Status: Codes.PayableOpen, Desc: `経費精算 ${no} ${title}`,
      }));
    }

    await tx.execute(`
UPDATE dbo.t_expense_request
SET Status = @Status, JournalId = @Jid, PayableId = @Pid,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, {
      Status: Codes.ReqJournalized, Jid: journalId, Pid: payableId,
      User: actor.userId, Id: requestId,
    });

    await tx.execute(`
INSERT INTO dbo.t_approval_history (RequestId, StepNo, ActionCode, ActorUserId, Comment)
VALUES (@Req, 0, @Action, @User, @Comment);`, {
      Req: requestId, Action: Codes.ActJournal, User: actor.userId,
      Comment: `仕訳 ${journalNo} を起票 (計上日 ${date})`,
    });

    await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, N'EXPENSE_JOURNALIZED', N'EXPENSE', @TargetId, @Detail);`, {
      UserId: actor.userId, LoginId: actor.loginId, TargetId: String(requestId),
      Detail: `${no} → 仕訳 ${journalNo} / ${Math.round(debitTotal).toLocaleString('ja-JP')}円`,
    });

    return journalId;
  }

  /**
   * 起票を取消して、申請を「承認済 (未起票)」に戻す。
   * 転記済みの場合は削除せず赤伝を作る。
   */
  async unjournalize(actor, requestId, reason) {
    this.#requireAccounting(actor);
    if (!String(reason ?? '').trim()) throw new BusinessError('取消理由を入力してください。');

    await this.db.transaction(async (tx) => {
      const req = await tx.first(`
SELECT RequestNo, Status, JournalId, PayableId
FROM dbo.t_expense_request WITH (UPDLOCK) WHERE RequestId = @Id;`, { Id: requestId });
      if (!req) throw new BusinessError('対象の申請が見つかりません。');

      const status = text(req.Status);
      if (status !== Codes.ReqJournalized) {
        throw new BusinessError(
          `ステータスが「${Codes.RequestStatusName(status)}」のため取消できません。` +
          '支払済みの場合は支払を先に取消してください。');
      }

      const journalId = intOrNull(req.JournalId);
      if (journalId === null) throw new BusinessError('紐づく仕訳がありません。');

      const payableId = intOrNull(req.PayableId);
      if (payableId !== null) {
        const paid = num(await tx.scalar(
          'SELECT PaidAmount FROM dbo.t_payable WHERE PayableId = @Id;', { Id: payableId }));
        if (paid > 0) {
          throw new BusinessError('既に一部または全部が支払われています。支払を先に取消してください。');
        }
        await tx.execute('UPDATE dbo.t_payable SET Status = @Status WHERE PayableId = @Id;',
          { Status: Codes.PayableCanceled, Id: payableId });
      }

      const jStatus = text(await tx.scalar(
        'SELECT Status FROM dbo.t_journal WHERE JournalId = @Id;', { Id: journalId }));

      if (jStatus === Codes.JnlDraft) {
        await tx.execute(
          'UPDATE dbo.t_expense_request SET JournalId = NULL WHERE RequestId = @Id;', { Id: requestId });
        await tx.execute('DELETE FROM dbo.t_journal WHERE JournalId = @Id;', { Id: journalId });
      } else if (jStatus === Codes.JnlPosted) {
        // 転記済みは削除せず赤伝で取消す
        const src = await tx.first(`
SELECT JournalNo, JournalDate, JournalType, Description
FROM dbo.t_journal WHERE JournalId = @Id;`, { Id: journalId });

        const srcLines = await tx.query(`
SELECT [LineNo], DrCr, AccountCode, DeptCode, PartnerCode, ProjectId,
       Amount, TaxCode, TaxAmount, Description
FROM dbo.t_journal_line WHERE JournalId = @Id ORDER BY [LineNo];`, { Id: journalId });

        const rev = {
          journalDate: new Date().toISOString().slice(0, 10),
          journalType: text(src.JournalType),
          description: `【取消】${text(src.JournalNo)} ${text(src.Description)} / 理由: ${reason}`,
          status: Codes.JnlPosted,
          sourceType: 'EXPENSE_REQUEST',
          sourceId: requestId,
          reversalOfId: journalId,
          taxCalcMode: 'LINE',
          taxAdjustment: 0,
          lines: srcLines.map((l) => ({
            drCr: text(l.DrCr) === Codes.Debit ? Codes.Credit : Codes.Debit,
            accountCode: text(l.AccountCode),
            deptCode: text(l.DeptCode),
            partnerCode: str(l.PartnerCode),
            projectId: intOrNull(l.ProjectId),
            amount: num(l.Amount),
            taxCode: str(l.TaxCode),
            taxAmount: -num(l.TaxAmount),
            description: str(l.Description),
          })),
        };

        const newId = await createJournal(tx, actor, rev);
        await tx.execute(`
UPDATE dbo.t_journal SET Status = @Posted, PostedAt = SYSDATETIME(), PostedByUserId = @User
WHERE JournalId = @Id;`, { Posted: Codes.JnlPosted, User: actor.userId, Id: newId });

        await tx.execute('UPDATE dbo.t_journal SET Status = @Rev WHERE JournalId = @Id;',
          { Rev: Codes.JnlReversed, Id: journalId });
      } else {
        throw new BusinessError('この仕訳は既に取消済みです。');
      }

      await tx.execute(`
UPDATE dbo.t_expense_request
SET Status = @Status, JournalId = NULL, PayableId = NULL,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE RequestId = @Id;`, { Status: Codes.ReqApproved, User: actor.userId, Id: requestId });

      await tx.execute(`
INSERT INTO dbo.t_approval_history (RequestId, StepNo, ActionCode, ActorUserId, Comment)
VALUES (@Req, 0, @Action, @User, @Comment);`, {
        Req: requestId, Action: Codes.ActJournal, User: actor.userId,
        Comment: `仕訳起票を取消 / 理由: ${reason}`,
      });

      await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, N'EXPENSE_UNJOURNALIZED', N'EXPENSE', @TargetId, @Detail);`, {
        UserId: actor.userId, LoginId: actor.loginId, TargetId: String(requestId),
        Detail: `${text(req.RequestNo)} / 理由: ${reason}`,
      });
    });
  }

  /** 起票前に仕訳の形を見せる (保存しない)。 */
  async preview(requestId, journalDate = null) {
    const req = await this.expense.get(requestId);
    if (!req) throw new BusinessError('対象の申請が見つかりません。');

    const config = await this.master.loadConfig();
    const accInputTax = config[Codes.CfgAccInputTax] || '1210';
    const accAdvance = config[Codes.CfgAccAdvance] || '1160';
    const accPayable = config[Codes.CfgAccPayableOther] || '2120';
    const accReceivable = config[Codes.CfgAccReceivableOther] || '1180';

    const accounts = new Map((await this.master.listAccounts(false)).map((a) => [a.accountCode, a]));
    const nameOf = (code) => accounts.get(code)?.accountName ?? '';

    const date = journalDate || req.completedAt?.slice(0, 10) || req.requestDate;
    const lines = [];

    const groups = new Map();
    for (const l of req.lines) {
      const key = `${l.accountCode}|${l.deptCode}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(l);
    }

    for (const key of [...groups.keys()].sort()) {
      const g = groups.get(key);
      const [accountCode, deptCode] = key.split('|');
      const amount = g.reduce((s, l) => s + l.netAmount + l.nonDeductibleTax, 0);
      if (amount === 0) continue;
      lines.push({
        drCr: Codes.Debit, accountCode, accountName: nameOf(accountCode), deptCode,
        amount, description: shorten([...new Set(g.map((l) => l.description))].join(' / '), 200),
      });
    }

    const inputTax = req.lines.reduce((s, l) => s + l.deductibleTax, 0);
    if (inputTax > 0) {
      lines.push({
        drCr: Codes.Debit, accountCode: accInputTax, accountName: nameOf(accInputTax),
        deptCode: Codes.DeptCommon, amount: inputTax, description: `経費精算 ${req.requestNo} 消費税`,
      });
    }

    const debitTotal = lines.reduce((s, l) => s + l.amount, 0);

    if (req.paymentMethod === Codes.PayReimburse) {
      lines.push({
        drCr: Codes.Credit, accountCode: accPayable, accountName: nameOf(accPayable),
        deptCode: Codes.DeptCommon, amount: debitTotal, description: `${req.applicantName} 立替分`,
      });
    } else if (req.paymentMethod === Codes.PayAdvance) {
      lines.push({
        drCr: Codes.Credit, accountCode: accAdvance, accountName: nameOf(accAdvance),
        deptCode: req.deptCode, amount: req.advanceAmount,
        description: `${req.applicantName} 仮払金精算`,
      });
      const diff = debitTotal - req.advanceAmount;
      if (diff > 0) {
        lines.push({
          drCr: Codes.Credit, accountCode: accPayable, accountName: nameOf(accPayable),
          deptCode: Codes.DeptCommon, amount: diff,
          description: `${req.applicantName} 仮払超過分 (追加支給)`,
        });
      } else if (diff < 0) {
        lines.push({
          drCr: Codes.Debit, accountCode: accReceivable, accountName: nameOf(accReceivable),
          deptCode: Codes.DeptCommon, amount: -diff,
          description: `${req.applicantName} 仮払残 (返金予定)`,
        });
      }
    } else if (req.paymentMethod === Codes.PayCard) {
      lines.push({
        drCr: Codes.Credit, accountCode: accPayable, accountName: nameOf(accPayable),
        deptCode: Codes.DeptCommon, partnerCode: req.partnerCode,
        amount: debitTotal, description: '法人カード利用分',
      });
    }

    return {
      journalDate: date,
      journalType: Codes.JnlExpense,
      journalTypeName: Codes.JournalTypeName(Codes.JnlExpense),
      description: `経費精算 ${req.requestNo} ${req.title} (${req.applicantName})`,
      lines,
      totalDebit: lines.filter((l) => l.drCr === Codes.Debit).reduce((s, l) => s + l.amount, 0),
      totalCredit: lines.filter((l) => l.drCr === Codes.Credit).reduce((s, l) => s + l.amount, 0),
    };
  }
}

/** 翌月末。 */
function endOfNextMonth(isoDate) {
  const d = new Date(`${isoDate}T00:00:00`);
  const end = new Date(d.getFullYear(), d.getMonth() + 2, 0);
  const p = (n) => String(n).padStart(2, '0');
  return `${end.getFullYear()}-${p(end.getMonth() + 1)}-${p(end.getDate())}`;
}

function shorten(s, max) {
  const t = String(s ?? '');
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`;
}
