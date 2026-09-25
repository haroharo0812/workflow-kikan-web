/**
 * 期日管理 — 手形・電子記録債権 (でんさい)・ファクタリング。
 *
 * 振込以外の決済手段を「証書」として 1 枚ずつ持ち、
 * 受け取ってから期日が来るまでの移り変わりを記録する。
 *
 *   受取 : 受取 → (裏書 / 割引 / 譲渡) → 決済 or 不渡
 *   支払 : 振出 →                        決済
 *
 * 証書が起きたとき・動いたときには、必ず仕訳を作る。
 * 仕訳を作らない操作は「取り消し」だけで、それも下書きの間に限る。
 *
 * 状態の持ち方は t_note.Status、履歴は t_note_event。
 * 「いま何が起きているか」は Status を見れば足り、
 * 「どうしてそうなったか」は履歴を見れば分かる、という分担にしている。
 */

import { BusinessError } from '../lib/errors.js';
import * as Codes from '../lib/codes.js';
import { dateOnly, dateTime, int, intOrNull, num, str, text } from '../db/values.js';
import { nextNo } from './numbering.js';
import { createJournal, postJournal, reverseJournal } from './journal.js';

/*============================================================
 * コード値
 *
 * 数が少なく、この機能でしか使わないため、ここに置いている。
 * (C# 版の Enums.cs にも同じものがある)
 *==========================================================*/

export const KindReceivable = 'RECEIVABLE';
export const KindPayable = 'PAYABLE';

export const InstBill = 'BILL';            // 手形
export const InstDensai = 'DENSAI';        // 電子記録債権
export const InstFactoring = 'FACTORING';  // 譲渡した債権
export const InstCheck = 'CHECK';          // 小切手

export const NoteHeld = 'HELD';
export const NoteEndorsed = 'ENDORSED';
export const NoteDiscounted = 'DISCOUNTED';
export const NoteFactored = 'FACTORED';
export const NoteSettled = 'SETTLED';
export const NoteDishonored = 'DISHONORED';
export const NoteCanceled = 'CANCELED';

export const EvReceive = 'RECEIVE';
export const EvIssue = 'ISSUE';
export const EvEndorse = 'ENDORSE';
export const EvDiscount = 'DISCOUNT';
export const EvFactor = 'FACTOR';
export const EvSettle = 'SETTLE';
export const EvDishonor = 'DISHONOR';
export const EvJump = 'JUMP';

const KIND_NAME = { [KindReceivable]: '受取', [KindPayable]: '支払' };
const INST_NAME = {
  [InstBill]: '手形', [InstDensai]: 'でんさい',
  [InstFactoring]: 'ファクタリング', [InstCheck]: '小切手',
};
const STATUS_NAME = {
  [NoteHeld]: '保有', [NoteEndorsed]: '裏書譲渡', [NoteDiscounted]: '割引',
  [NoteFactored]: '譲渡', [NoteSettled]: '決済済', [NoteDishonored]: '不渡',
  [NoteCanceled]: '取消',
};
const EVENT_NAME = {
  [EvReceive]: '受取', [EvIssue]: '振出', [EvEndorse]: '裏書譲渡',
  [EvDiscount]: '割引', [EvFactor]: '債権譲渡', [EvSettle]: '決済',
  [EvDishonor]: '不渡', [EvJump]: '期日延期',
};

export const kindName = (v) => KIND_NAME[v] ?? String(v ?? '');
export const instrumentName = (v) => INST_NAME[v] ?? String(v ?? '');
export const noteStatusName = (v) => STATUS_NAME[v] ?? String(v ?? '');
export const eventName = (v) => EVENT_NAME[v] ?? String(v ?? '');

/*
 * 期日一覧の「決済手段」の表示名。
 *
 * v_due_schedule は、請求と債務には決済条件のコード (TRANSFER)、
 * 証書には証書の種類のコード (BILL / DENSAI …) を入れている。
 * どちらで来ても読める名前にする。
 */
const DUE_INST_NAME = { ...INST_NAME, TRANSFER: '振込', MIXED: '現金・手形併用' };

export const dueInstrumentName = (v) => DUE_INST_NAME[v] ?? String(v ?? '');

/*============================================================
 * 読み取り
 *==========================================================*/

const NOTE_SELECT = `
SELECT n.NoteId, n.NoteNo, n.NoteKind, n.InstrumentType, n.PartnerCode,
       n.DraftNo, n.IssueDate, n.DueDate, n.Amount, n.Status,
       n.DrawerName, n.PayerBankName, n.PayerBranchName,
       n.CustodyAccountCode, n.SettleAccountCode, n.SettledDate,
       n.SourceType, n.SourceId, n.JournalId,
       n.CreatedAt, n.UpdatedAt,
       p.PartnerName, a.AccountName AS CustodyAccountName,
       j.JournalNo,
       n.Remarks
FROM dbo.t_note n
LEFT JOIN dbo.m_partner p ON p.PartnerCode = n.PartnerCode
LEFT JOIN dbo.m_account a ON a.AccountCode = n.CustodyAccountCode
LEFT JOIN dbo.t_journal j ON j.JournalId = n.JournalId`;

function shapeNote(r) {
  return {
    noteId: int(r.NoteId),
    noteNo: text(r.NoteNo),
    noteKind: text(r.NoteKind),
    kindName: kindName(text(r.NoteKind)),
    instrumentType: text(r.InstrumentType),
    instrumentName: instrumentName(text(r.InstrumentType)),
    partnerCode: text(r.PartnerCode),
    partnerName: text(r.PartnerName),
    draftNo: str(r.DraftNo) || null,
    issueDate: dateOnly(r.IssueDate),
    dueDate: dateOnly(r.DueDate),
    amount: num(r.Amount),
    status: text(r.Status),
    statusName: noteStatusName(text(r.Status)),
    drawerName: str(r.DrawerName) || null,
    payerBankName: str(r.PayerBankName) || null,
    payerBranchName: str(r.PayerBranchName) || null,
    custodyAccountCode: text(r.CustodyAccountCode),
    custodyAccountName: text(r.CustodyAccountName),
    settleAccountCode: str(r.SettleAccountCode) || null,
    settledDate: r.SettledDate ? dateOnly(r.SettledDate) : null,
    sourceType: str(r.SourceType) || null,
    sourceId: intOrNull(r.SourceId),
    journalId: intOrNull(r.JournalId),
    journalNo: str(r.JournalNo) || null,
    createdAt: dateTime(r.CreatedAt),
    updatedAt: dateTime(r.UpdatedAt),
    /* NVARCHAR(MAX) ではないが、長い列は後ろに置く決まりに合わせている */
    remarks: str(r.Remarks) || null,
  };
}

export class NoteService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  /*--- 権限 -------------------------------------------------*/

  #requireAccounting(actor) {
    if (!actor?.isAccountingStaff) {
      throw new BusinessError('この操作は経理または管理者だけが行えます。', 403);
    }
  }

  /*--- 設定 -------------------------------------------------*/

  /** 仕訳に使う勘定科目。設定 (m_system_config) から引く。 */
  async #accounts() {
    const get = async (key, fallback) => (await this.master.getConfig(key)) || fallback;
    return {
      noteReceivable: await get('ACC_NOTE_RECEIVABLE', '1145'),
      notePayable: await get('ACC_NOTE_PAYABLE', '2105'),
      densaiReceivable: await get('ACC_DENSAI_RECEIVABLE', '1147'),
      densaiPayable: await get('ACC_DENSAI_PAYABLE', '2106'),
      dishonored: await get('ACC_NOTE_DISHONORED', '1146'),
      saleLoss: await get('ACC_NOTE_SALE_LOSS', '7120'),
      receivable: await get('ACC_RECEIVABLE', '1140'),
      payableOther: await get('ACC_PAYABLE_OTHER', '2120'),
      bank: await get('ACC_BANK', '1120'),
    };
  }

  /** その証書を載せる勘定科目。でんさいは手形と分けている。 */
  async custodyAccountFor(noteKind, instrumentType) {
    const a = await this.#accounts();
    if (noteKind === KindReceivable) {
      return instrumentType === InstDensai ? a.densaiReceivable : a.noteReceivable;
    }
    return instrumentType === InstDensai ? a.densaiPayable : a.notePayable;
  }

  /** まもなく期日、とみなす日数。 */
  async alertDays() {
    return Number(await this.master.getConfig('NOTE_ALERT_DAYS')) || 14;
  }

  /*--- 一覧・明細 -------------------------------------------*/

  /**
   * 証書の検索。
   * 期日で絞るのが主な使い方なので、期間は必須にしていない (未指定なら全件)。
   */
  async search({
    noteKind = null, instrumentType = null, status = null, partnerCode = null,
    dueFrom = null, dueTo = null, keyword = null, openOnly = false,
  } = {}) {
    const rows = await this.db.query(`${NOTE_SELECT}
WHERE (@Kind IS NULL OR n.NoteKind = @Kind)
  AND (@Inst IS NULL OR n.InstrumentType = @Inst)
  AND (@Status IS NULL OR n.Status = @Status)
  AND (@Partner IS NULL OR n.PartnerCode = @Partner)
  AND (@From IS NULL OR n.DueDate >= @From)
  AND (@To IS NULL OR n.DueDate <= @To)
  AND (@Open = 0 OR n.Status = N'${NoteHeld}')
  AND (@Kw IS NULL OR n.NoteNo LIKE @Kw OR n.DraftNo LIKE @Kw
       OR n.DrawerName LIKE @Kw OR n.Remarks LIKE @Kw)
ORDER BY n.DueDate, n.NoteId;`, {
      Kind: noteKind || null, Inst: instrumentType || null,
      Status: status || null, Partner: partnerCode || null,
      From: dueFrom || null, To: dueTo || null,
      Open: openOnly ? 1 : 0,
      Kw: keyword ? `%${keyword}%` : null,
    });
    return rows.map(shapeNote);
  }

  async get(noteId) {
    const row = await this.db.first(`${NOTE_SELECT}
WHERE n.NoteId = @Id;`, { Id: noteId });
    if (!row) return null;

    const note = shapeNote(row);
    note.events = await this.listEvents(noteId);
    note.applications = await this.listApplications(noteId);
    return note;
  }

  async listEvents(noteId) {
    const rows = await this.db.query(`
SELECT e.NoteEventId, e.NoteId, e.[EventNo], e.EventType, e.EventDate, e.Amount, e.FeeAmount,
       e.CounterPartnerCode, e.BankAccountCode, e.NewDueDate, e.JournalId, e.CreatedAt,
       p.PartnerName AS CounterPartnerName, a.AccountName AS BankAccountName,
       j.JournalNo, u.UserName AS CreatedByName,
       e.Remarks
FROM dbo.t_note_event e
LEFT JOIN dbo.m_partner p ON p.PartnerCode = e.CounterPartnerCode
LEFT JOIN dbo.m_account a ON a.AccountCode = e.BankAccountCode
LEFT JOIN dbo.t_journal j ON j.JournalId = e.JournalId
LEFT JOIN dbo.m_user u ON u.UserId = e.CreatedByUserId
WHERE e.NoteId = @Id
ORDER BY e.[EventNo];`, { Id: noteId });

    return rows.map((r) => ({
      noteEventId: int(r.NoteEventId),
      eventNo: int(r.EventNo),
      eventType: text(r.EventType),
      eventTypeName: eventName(text(r.EventType)),
      eventDate: dateOnly(r.EventDate),
      amount: num(r.Amount),
      feeAmount: num(r.FeeAmount),
      counterPartnerCode: str(r.CounterPartnerCode) || null,
      counterPartnerName: str(r.CounterPartnerName) || null,
      bankAccountCode: str(r.BankAccountCode) || null,
      bankAccountName: str(r.BankAccountName) || null,
      newDueDate: r.NewDueDate ? dateOnly(r.NewDueDate) : null,
      journalId: intOrNull(r.JournalId),
      journalNo: str(r.JournalNo) || null,
      createdAt: dateTime(r.CreatedAt),
      createdByName: str(r.CreatedByName) || null,
      remarks: str(r.Remarks) || null,
    }));
  }

  /** その証書で消し込んだ請求書・債務。 */
  async listApplications(noteId) {
    const rows = await this.db.query(`
SELECT ap.NoteAppId, ap.TargetType, ap.TargetId, ap.AppliedAmount,
       CASE ap.TargetType WHEN N'INVOICE' THEN i.InvoiceNo ELSE pa.PayableNo END AS TargetNo,
       CASE ap.TargetType WHEN N'INVOICE' THEN i.DueDate  ELSE pa.DueDate  END AS TargetDueDate,
       CASE ap.TargetType WHEN N'INVOICE' THEN i.Title    ELSE pa.Description END AS TargetTitle
FROM dbo.t_note_application ap
LEFT JOIN dbo.t_invoice i ON ap.TargetType = N'INVOICE' AND i.InvoiceId = ap.TargetId
LEFT JOIN dbo.t_payable pa ON ap.TargetType = N'PAYABLE' AND pa.PayableId = ap.TargetId
WHERE ap.NoteId = @Id
ORDER BY ap.NoteAppId;`, { Id: noteId });

    return rows.map((r) => ({
      noteAppId: int(r.NoteAppId),
      targetType: text(r.TargetType),
      targetId: int(r.TargetId),
      targetNo: str(r.TargetNo) || null,
      targetDueDate: r.TargetDueDate ? dateOnly(r.TargetDueDate) : null,
      targetTitle: str(r.TargetTitle) || null,
      appliedAmount: num(r.AppliedAmount),
    }));
  }

  /*--- 消し込みの相手を探す ---------------------------------*/

  /** 手形で回収できる請求書 (未回収のもの)。 */
  async openInvoices(partnerCode = null) {
    const rows = await this.db.query(`
SELECT i.InvoiceId, i.InvoiceNo, i.PartnerCode, i.InvoiceDate, i.DueDate,
       i.Amount, i.ReceivedAmount, (i.Amount - i.ReceivedAmount) AS Outstanding,
       p.PartnerName, i.Title
FROM dbo.t_invoice i
LEFT JOIN dbo.m_partner p ON p.PartnerCode = i.PartnerCode
WHERE i.Status IN (N'ISSUED', N'PARTIAL')
  AND i.Amount > i.ReceivedAmount
  AND (@Partner IS NULL OR i.PartnerCode = @Partner)
ORDER BY i.DueDate, i.InvoiceId;`, { Partner: partnerCode || null });

    return rows.map((r) => ({
      invoiceId: int(r.InvoiceId),
      invoiceNo: text(r.InvoiceNo),
      partnerCode: text(r.PartnerCode),
      partnerName: text(r.PartnerName),
      invoiceDate: dateOnly(r.InvoiceDate),
      dueDate: dateOnly(r.DueDate),
      amount: num(r.Amount),
      receivedAmount: num(r.ReceivedAmount),
      outstanding: num(r.Outstanding),
      title: text(r.Title),
    }));
  }

  /** 手形で支払える債務 (未払のもの)。 */
  async openPayables(partnerCode = null) {
    const rows = await this.db.query(`
SELECT pa.PayableId, pa.PayableNo, pa.PayeePartnerCode, pa.DueDate,
       pa.Amount, pa.PaidAmount, (pa.Amount - pa.PaidAmount) AS Outstanding,
       p.PartnerName, pa.Description
FROM dbo.t_payable pa
LEFT JOIN dbo.m_partner p ON p.PartnerCode = pa.PayeePartnerCode
WHERE pa.Status IN (N'OPEN', N'PARTIAL')
  AND pa.Amount > pa.PaidAmount
  AND pa.PayeeType = N'PARTNER'
  AND (@Partner IS NULL OR pa.PayeePartnerCode = @Partner)
ORDER BY pa.DueDate, pa.PayableId;`, { Partner: partnerCode || null });

    return rows.map((r) => ({
      payableId: int(r.PayableId),
      payableNo: text(r.PayableNo),
      partnerCode: text(r.PayeePartnerCode),
      partnerName: text(r.PartnerName),
      dueDate: dateOnly(r.DueDate),
      amount: num(r.Amount),
      paidAmount: num(r.PaidAmount),
      outstanding: num(r.Outstanding),
      description: str(r.Description) || null,
    }));
  }

  /*============================================================
   * 書き込み
   *
   * どれも「読み直す → 状態を見る → 仕訳を作る → 状態を移す → 履歴を残す」
   * の順で書いてある。更新系はこの形で揃えている。
   *==========================================================*/

  /**
   * 受取証書の登録。請求書の消し込みも同時に行う。
   *
   *   借 受取手形 / 貸 売掛金
   */
  async receive(actor, input) {
    this.#requireAccounting(actor);

    const note = normalizeInput(input, KindReceivable);
    const acc = await this.#accounts();
    const custody = await this.custodyAccountFor(KindReceivable, note.instrumentType);
    const partner = await this.master.getPartner(note.partnerCode);
    if (!partner) throw new BusinessError('取引先を選んでください。');

    const applications = normalizeApplications(input.applications, 'INVOICE');
    const applied = applications.reduce((t, a) => t + a.appliedAmount, 0);
    if (applied > note.amount) {
      throw new BusinessError(
        `消し込む合計 ${yen(applied)} 円が、券面額 ${yen(note.amount)} 円を超えています。`);
    }

    return this.db.transaction(async (tx) => {
      /*--- 請求書の残額を確かめながら消し込む ---*/
      for (const a of applications) {
        const inv = await tx.first(`
SELECT InvoiceNo, Status, Amount, ReceivedAmount
FROM dbo.t_invoice WITH (UPDLOCK) WHERE InvoiceId = @Id;`, { Id: a.targetId });
        if (!inv) throw new BusinessError('消し込む請求書が見つかりません。');

        const invNo = text(inv.InvoiceNo);
        const outstanding = num(inv.Amount) - num(inv.ReceivedAmount);
        if (!['ISSUED', 'PARTIAL'].includes(text(inv.Status))) {
          throw new BusinessError(`${invNo} : この請求書は消し込めない状態です。`);
        }
        if (a.appliedAmount > outstanding) {
          throw new BusinessError(
            `${invNo} : 消し込む額 ${yen(a.appliedAmount)} 円が残額 ${yen(outstanding)} 円を超えています。`);
        }

        const received = num(inv.ReceivedAmount) + a.appliedAmount;
        await tx.execute(`
UPDATE dbo.t_invoice
SET ReceivedAmount = @Recv, Status = @Status, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE InvoiceId = @Id;`, {
          Id: a.targetId, Recv: received, User: actor.userId,
          Status: received >= num(inv.Amount) ? 'PAID' : 'PARTIAL',
        });
      }

      /*--- 仕訳 : 借 受取手形 / 貸 売掛金 ---*/
      const label = `${partner.partnerName} ${instrumentName(note.instrumentType)}受取`;
      const journalId = await createJournal(tx, actor, {
        journalDate: note.issueDate,
        journalType: Codes.JnlNormal,
        description: label,
        sourceType: 'NOTE',
        lines: [
          line(Codes.Debit, custody, note.amount, note.partnerCode, label),
          line(Codes.Credit, acc.receivable, note.amount, note.partnerCode, label),
        ],
      });
      await postJournal(tx, actor, journalId);

      const noteId = await this.#insertNote(tx, actor, {
        ...note, custodyAccountCode: custody, status: NoteHeld, journalId,
      });

      for (const a of applications) {
        await tx.execute(`
INSERT INTO dbo.t_note_application (NoteId, TargetType, TargetId, AppliedAmount)
VALUES (@Note, @Type, @Target, @Amount);`, {
          Note: noteId, Type: a.targetType, Target: a.targetId, Amount: a.appliedAmount,
        });
      }

      await this.#addEvent(tx, actor, noteId, {
        eventType: EvReceive, eventDate: note.issueDate, amount: note.amount, journalId,
        remarks: note.remarks,
      });

      await auditNote(tx, actor, 'NOTE_RECEIVED', noteId, `${label} ${yen(note.amount)}円`);
      return noteId;
    });
  }

  /**
   * 支払証書の振出。債務の消し込みも同時に行う。
   *
   *   借 買掛金・未払金 / 貸 支払手形
   */
  async issue(actor, input) {
    this.#requireAccounting(actor);

    const note = normalizeInput(input, KindPayable);
    const acc = await this.#accounts();
    const custody = await this.custodyAccountFor(KindPayable, note.instrumentType);
    const partner = await this.master.getPartner(note.partnerCode);
    if (!partner) throw new BusinessError('取引先を選んでください。');

    const applications = normalizeApplications(input.applications, 'PAYABLE');
    const applied = applications.reduce((t, a) => t + a.appliedAmount, 0);
    if (applied > note.amount) {
      throw new BusinessError(
        `消し込む合計 ${yen(applied)} 円が、券面額 ${yen(note.amount)} 円を超えています。`);
    }

    return this.db.transaction(async (tx) => {
      let payableAccount = acc.payableOther;

      for (const a of applications) {
        const pa = await tx.first(`
SELECT PayableNo, Status, Amount, PaidAmount, AccountCode
FROM dbo.t_payable WITH (UPDLOCK) WHERE PayableId = @Id;`, { Id: a.targetId });
        if (!pa) throw new BusinessError('消し込む債務が見つかりません。');

        const paNo = text(pa.PayableNo);
        const outstanding = num(pa.Amount) - num(pa.PaidAmount);
        if (!['OPEN', 'PARTIAL'].includes(text(pa.Status))) {
          throw new BusinessError(`${paNo} : この債務は消し込めない状態です。`);
        }
        if (a.appliedAmount > outstanding) {
          throw new BusinessError(
            `${paNo} : 消し込む額 ${yen(a.appliedAmount)} 円が残額 ${yen(outstanding)} 円を超えています。`);
        }

        /* 相手勘定は債務側に合わせる (買掛金か未払金か) */
        payableAccount = text(pa.AccountCode) || payableAccount;

        const paid = num(pa.PaidAmount) + a.appliedAmount;
        await tx.execute(`
UPDATE dbo.t_payable SET PaidAmount = @Paid, Status = @Status WHERE PayableId = @Id;`, {
          Id: a.targetId, Paid: paid,
          Status: paid >= num(pa.Amount) ? 'PAID' : 'PARTIAL',
        });
      }

      /*--- 仕訳 : 借 買掛金 / 貸 支払手形 ---*/
      const label = `${partner.partnerName} ${instrumentName(note.instrumentType)}振出`;
      const journalId = await createJournal(tx, actor, {
        journalDate: note.issueDate,
        journalType: Codes.JnlNormal,
        description: label,
        sourceType: 'NOTE',
        lines: [
          line(Codes.Debit, payableAccount, note.amount, note.partnerCode, label),
          line(Codes.Credit, custody, note.amount, note.partnerCode, label),
        ],
      });
      await postJournal(tx, actor, journalId);

      const noteId = await this.#insertNote(tx, actor, {
        ...note, custodyAccountCode: custody, status: NoteHeld, journalId,
      });

      for (const a of applications) {
        await tx.execute(`
INSERT INTO dbo.t_note_application (NoteId, TargetType, TargetId, AppliedAmount)
VALUES (@Note, @Type, @Target, @Amount);`, {
          Note: noteId, Type: a.targetType, Target: a.targetId, Amount: a.appliedAmount,
        });
      }

      await this.#addEvent(tx, actor, noteId, {
        eventType: EvIssue, eventDate: note.issueDate, amount: note.amount, journalId,
        remarks: note.remarks,
      });

      await auditNote(tx, actor, 'NOTE_ISSUED', noteId, `${label} ${yen(note.amount)}円`);
      return noteId;
    });
  }

  /**
   * 裏書譲渡。受け取った手形を、そのまま支払に回す。
   *
   *   借 買掛金 / 貸 受取手形
   */
  async endorse(actor, noteId, { eventDate, counterPartnerCode, payableId = null, remarks = null }) {
    this.#requireAccounting(actor);

    const acc = await this.#accounts();
    const counter = await this.master.getPartner(counterPartnerCode);
    if (!counter) throw new BusinessError('裏書の相手先を選んでください。');

    return this.db.transaction(async (tx) => {
      const note = await this.#lock(tx, noteId, KindReceivable, '裏書');
      let payableAccount = acc.payableOther;

      if (payableId) {
        const pa = await tx.first(`
SELECT PayableNo, Status, Amount, PaidAmount, AccountCode
FROM dbo.t_payable WITH (UPDLOCK) WHERE PayableId = @Id;`, { Id: payableId });
        if (!pa) throw new BusinessError('消し込む債務が見つかりません。');

        const outstanding = num(pa.Amount) - num(pa.PaidAmount);
        if (note.amount > outstanding) {
          throw new BusinessError(
            `${text(pa.PayableNo)} : 券面額 ${yen(note.amount)} 円が残額 ${yen(outstanding)} 円を超えています。`);
        }
        payableAccount = text(pa.AccountCode) || payableAccount;

        const paid = num(pa.PaidAmount) + note.amount;
        await tx.execute(`
UPDATE dbo.t_payable SET PaidAmount = @Paid, Status = @Status WHERE PayableId = @Id;`, {
          Id: payableId, Paid: paid,
          Status: paid >= num(pa.Amount) ? 'PAID' : 'PARTIAL',
        });
      }

      const label = `${note.noteNo} ${counter.partnerName} へ裏書譲渡`;
      const journalId = await createJournal(tx, actor, {
        journalDate: eventDate,
        journalType: Codes.JnlNormal,
        description: label,
        sourceType: 'NOTE',
        sourceId: noteId,
        lines: [
          line(Codes.Debit, payableAccount, note.amount, counterPartnerCode, label),
          line(Codes.Credit, note.custodyAccountCode, note.amount, note.partnerCode, label),
        ],
      });
      await postJournal(tx, actor, journalId);

      await this.#setStatus(tx, actor, noteId, NoteEndorsed);
      await this.#addEvent(tx, actor, noteId, {
        eventType: EvEndorse, eventDate, amount: note.amount,
        counterPartnerCode, journalId, remarks,
      });

      await auditNote(tx, actor, 'NOTE_ENDORSED', noteId, label);
      return noteId;
    });
  }

  /**
   * 割引。銀行に持ち込んで、期日前に現金化する。
   *
   *   借 当座預金 (券面 - 割引料)
   *   借 手形売却損 (割引料)
   *   貸 受取手形 (券面)
   */
  async discount(actor, noteId, { eventDate, bankAccountCode, feeAmount = 0, remarks = null }) {
    this.#requireAccounting(actor);

    const acc = await this.#accounts();
    const fee = Math.max(0, Math.round(Number(feeAmount) || 0));
    const bank = bankAccountCode || acc.bank;

    return this.db.transaction(async (tx) => {
      const note = await this.#lock(tx, noteId, KindReceivable, '割引');
      if (fee >= note.amount) {
        throw new BusinessError('割引料が券面額以上になっています。');
      }

      const label = `${note.noteNo} 割引`;
      const lines = [
        line(Codes.Debit, bank, note.amount - fee, null, label),
      ];
      if (fee > 0) lines.push(line(Codes.Debit, acc.saleLoss, fee, null, `${label} 割引料`));
      lines.push(line(Codes.Credit, note.custodyAccountCode, note.amount, note.partnerCode, label));

      const journalId = await createJournal(tx, actor, {
        journalDate: eventDate,
        journalType: Codes.JnlNormal,
        description: label,
        sourceType: 'NOTE',
        sourceId: noteId,
        lines,
      });
      await postJournal(tx, actor, journalId);

      await this.#setStatus(tx, actor, noteId, NoteDiscounted);
      await this.#addEvent(tx, actor, noteId, {
        eventType: EvDiscount, eventDate, amount: note.amount, feeAmount: fee,
        bankAccountCode: bank, journalId, remarks,
      });

      await auditNote(tx, actor, 'NOTE_DISCOUNTED', noteId,
        `${label} 割引料 ${yen(fee)}円`);
      return noteId;
    });
  }

  /**
   * ファクタリング。債権を譲渡して、期日前に資金化する。
   * 会計上の動きは割引と同じ形で、相手先と手数料の名前が変わる。
   *
   *   借 普通預金 (額面 - 手数料)
   *   借 手形売却損 (手数料)
   *   貸 受取手形 / 売掛金
   */
  async factor(actor, noteId, {
    eventDate, bankAccountCode, feeAmount = 0, counterPartnerCode = null, remarks = null,
  }) {
    this.#requireAccounting(actor);

    const acc = await this.#accounts();
    const fee = Math.max(0, Math.round(Number(feeAmount) || 0));
    const bank = bankAccountCode || acc.bank;

    return this.db.transaction(async (tx) => {
      const note = await this.#lock(tx, noteId, KindReceivable, 'ファクタリング');
      if (fee >= note.amount) {
        throw new BusinessError('手数料が額面以上になっています。');
      }

      const label = `${note.noteNo} 債権譲渡 (ファクタリング)`;
      const lines = [
        line(Codes.Debit, bank, note.amount - fee, null, label),
      ];
      if (fee > 0) lines.push(line(Codes.Debit, acc.saleLoss, fee, null, `${label} 手数料`));
      lines.push(line(Codes.Credit, note.custodyAccountCode, note.amount, note.partnerCode, label));

      const journalId = await createJournal(tx, actor, {
        journalDate: eventDate,
        journalType: Codes.JnlNormal,
        description: label,
        sourceType: 'NOTE',
        sourceId: noteId,
        lines,
      });
      await postJournal(tx, actor, journalId);

      await this.#setStatus(tx, actor, noteId, NoteFactored);
      await this.#addEvent(tx, actor, noteId, {
        eventType: EvFactor, eventDate, amount: note.amount, feeAmount: fee,
        bankAccountCode: bank, counterPartnerCode, journalId, remarks,
      });

      await auditNote(tx, actor, 'NOTE_FACTORED', noteId, `${label} 手数料 ${yen(fee)}円`);
      return noteId;
    });
  }

  /**
   * 期日の決済。
   *
   *   受取 : 借 当座預金   / 貸 受取手形
   *   支払 : 借 支払手形   / 貸 当座預金
   */
  async settle(actor, noteId, { eventDate, bankAccountCode, remarks = null }) {
    this.#requireAccounting(actor);

    const acc = await this.#accounts();
    const bank = bankAccountCode || acc.bank;

    return this.db.transaction(async (tx) => {
      const note = await this.#lock(tx, noteId, null, '決済');
      const isReceive = note.noteKind === KindReceivable;
      const label = `${note.noteNo} 期日決済`;

      const journalId = await createJournal(tx, actor, {
        journalDate: eventDate,
        journalType: Codes.JnlNormal,
        description: label,
        sourceType: 'NOTE',
        sourceId: noteId,
        lines: isReceive
          ? [
            line(Codes.Debit, bank, note.amount, null, label),
            line(Codes.Credit, note.custodyAccountCode, note.amount, note.partnerCode, label),
          ]
          : [
            line(Codes.Debit, note.custodyAccountCode, note.amount, note.partnerCode, label),
            line(Codes.Credit, bank, note.amount, null, label),
          ],
      });
      await postJournal(tx, actor, journalId);

      await tx.execute(`
UPDATE dbo.t_note
SET Status = @Status, SettleAccountCode = @Acc, SettledDate = @Date,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE NoteId = @Id;`, {
        Id: noteId, Status: NoteSettled, Acc: bank, Date: eventDate, User: actor.userId,
      });

      await this.#addEvent(tx, actor, noteId, {
        eventType: EvSettle, eventDate, amount: note.amount,
        bankAccountCode: bank, journalId, remarks,
      });

      await auditNote(tx, actor, 'NOTE_SETTLED', noteId, `${label} ${yen(note.amount)}円`);
      return noteId;
    });
  }

  /**
   * 不渡り。受取手形を不渡手形へ振り替える。
   *
   *   借 不渡手形 / 貸 受取手形
   */
  async dishonor(actor, noteId, { eventDate, remarks = null }) {
    this.#requireAccounting(actor);
    const acc = await this.#accounts();

    return this.db.transaction(async (tx) => {
      const note = await this.#lock(tx, noteId, KindReceivable, '不渡');

      const label = `${note.noteNo} 不渡`;
      const journalId = await createJournal(tx, actor, {
        journalDate: eventDate,
        journalType: Codes.JnlNormal,
        description: label,
        sourceType: 'NOTE',
        sourceId: noteId,
        lines: [
          line(Codes.Debit, acc.dishonored, note.amount, note.partnerCode, label),
          line(Codes.Credit, note.custodyAccountCode, note.amount, note.partnerCode, label),
        ],
      });
      await postJournal(tx, actor, journalId);

      await this.#setStatus(tx, actor, noteId, NoteDishonored);
      await this.#addEvent(tx, actor, noteId, {
        eventType: EvDishonor, eventDate, amount: note.amount, journalId, remarks,
      });

      await auditNote(tx, actor, 'NOTE_DISHONORED', noteId, label);
      return noteId;
    });
  }

  /**
   * 期日の延期 (ジャンプ)。
   * 券面の金額は動かないため、仕訳は作らない。期日だけを書き換える。
   */
  async jump(actor, noteId, { eventDate, newDueDate, remarks = null }) {
    this.#requireAccounting(actor);
    if (!newDueDate) throw new BusinessError('新しい期日を入れてください。');

    return this.db.transaction(async (tx) => {
      const note = await this.#lock(tx, noteId, null, '期日の延期');
      if (newDueDate <= note.dueDate) {
        throw new BusinessError('新しい期日は、いまの期日より後にしてください。');
      }

      await tx.execute(`
UPDATE dbo.t_note
SET DueDate = @Due, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE NoteId = @Id;`, { Id: noteId, Due: newDueDate, User: actor.userId });

      await this.#addEvent(tx, actor, noteId, {
        eventType: EvJump, eventDate, amount: note.amount, newDueDate, remarks,
      });

      await auditNote(tx, actor, 'NOTE_JUMPED', noteId,
        `${note.noteNo} 期日 ${note.dueDate} → ${newDueDate}`);
      return noteId;
    });
  }

  /**
   * 取り消し。発生の仕訳を赤伝で戻し、消し込みも元に戻す。
   * 状態が動いた (裏書・割引・決済した) ものは取り消せない。
   */
  async cancel(actor, noteId, { reason = null } = {}) {
    this.#requireAccounting(actor);

    return this.db.transaction(async (tx) => {
      const note = await this.#lock(tx, noteId, null, '取り消し');

      const moved = await tx.scalar(`
SELECT COUNT(*) AS n FROM dbo.t_note_event
WHERE NoteId = @Id AND EventType NOT IN (N'${EvReceive}', N'${EvIssue}');`, { Id: noteId });
      if (Number(moved) > 0) {
        throw new BusinessError(
          '裏書・割引・決済などを行ったあとの証書は取り消せません。' +
          '取り消す場合は、その操作を戻す仕訳を手で入れてください。');
      }

      /*--- 消し込みを戻す ---*/
      const apps = await tx.query(
        'SELECT TargetType, TargetId, AppliedAmount FROM dbo.t_note_application WHERE NoteId = @Id;',
        { Id: noteId });

      for (const a of apps) {
        const amount = num(a.AppliedAmount);
        if (text(a.TargetType) === 'INVOICE') {
          await tx.execute(`
UPDATE dbo.t_invoice
SET ReceivedAmount = ReceivedAmount - @Amount,
    Status = CASE WHEN ReceivedAmount - @Amount <= 0 THEN N'ISSUED' ELSE N'PARTIAL' END,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE InvoiceId = @Id;`, { Id: int(a.TargetId), Amount: amount, User: actor.userId });
        } else {
          await tx.execute(`
UPDATE dbo.t_payable
SET PaidAmount = PaidAmount - @Amount,
    Status = CASE WHEN PaidAmount - @Amount <= 0 THEN N'OPEN' ELSE N'PARTIAL' END
WHERE PayableId = @Id;`, { Id: int(a.TargetId), Amount: amount });
        }
      }

      await tx.execute('DELETE FROM dbo.t_note_application WHERE NoteId = @Id;', { Id: noteId });

      /*--- 発生の仕訳を赤伝で戻す ---*/
      if (note.journalId) {
        await reverseJournal(tx, actor, note.journalId, todayStr(),
          reason || `${note.noteNo} の取り消し`);
      }

      await this.#setStatus(tx, actor, noteId, NoteCanceled);
      await auditNote(tx, actor, 'NOTE_CANCELED', noteId,
        `${note.noteNo} ${reason ? `理由: ${reason}` : ''}`);
      return noteId;
    });
  }

  /*============================================================
   * 内側の道具
   *==========================================================*/

  /** 更新のために 1 枚を読み、動かせる状態かを確かめる。 */
  async #lock(tx, noteId, expectedKind, operation) {
    const r = await tx.first(`
SELECT NoteId, NoteNo, NoteKind, InstrumentType, PartnerCode, DueDate, Amount, Status,
       CustodyAccountCode, JournalId
FROM dbo.t_note WITH (UPDLOCK) WHERE NoteId = @Id;`, { Id: noteId });

    if (!r) throw new BusinessError('対象の証書が見つかりません。');

    const note = {
      noteId: int(r.NoteId),
      noteNo: text(r.NoteNo),
      noteKind: text(r.NoteKind),
      instrumentType: text(r.InstrumentType),
      partnerCode: text(r.PartnerCode),
      dueDate: dateOnly(r.DueDate),
      amount: num(r.Amount),
      status: text(r.Status),
      custodyAccountCode: text(r.CustodyAccountCode),
      journalId: intOrNull(r.JournalId),
    };

    if (note.status !== NoteHeld) {
      throw new BusinessError(
        `${note.noteNo} : 状態が「${noteStatusName(note.status)}」のため、${operation}はできません。`);
    }
    if (expectedKind && note.noteKind !== expectedKind) {
      throw new BusinessError(
        `${note.noteNo} : ${kindName(expectedKind)}の証書でないため、${operation}はできません。`);
    }
    return note;
  }

  async #insertNote(tx, actor, n) {
    const prefix = n.noteKind === KindReceivable ? 'NTR' : 'NTP';
    const noteNo = await nextNo(tx, prefix, n.issueDate, 4);

    return int(await tx.scalar(`
INSERT INTO dbo.t_note
 (NoteNo, NoteKind, InstrumentType, PartnerCode, DraftNo, IssueDate, DueDate, Amount, Status,
  DrawerName, PayerBankName, PayerBranchName, CustodyAccountCode,
  SourceType, SourceId, JournalId, Remarks, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.NoteId
VALUES (@No, @Kind, @Inst, @Partner, @Draft, @Issue, @Due, @Amount, @Status,
        @Drawer, @Bank, @Branch, @Custody,
        @SrcType, @SrcId, @Journal, @Remarks, @User, @User);`, {
      No: noteNo, Kind: n.noteKind, Inst: n.instrumentType, Partner: n.partnerCode,
      Draft: n.draftNo, Issue: n.issueDate, Due: n.dueDate, Amount: n.amount, Status: n.status,
      Drawer: n.drawerName, Bank: n.payerBankName, Branch: n.payerBranchName,
      Custody: n.custodyAccountCode,
      SrcType: n.sourceType, SrcId: n.sourceId, Journal: n.journalId,
      Remarks: n.remarks, User: actor.userId,
    }));
  }

  async #setStatus(tx, actor, noteId, status) {
    await tx.execute(`
UPDATE dbo.t_note
SET Status = @Status, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE NoteId = @Id;`, { Id: noteId, Status: status, User: actor.userId });
  }

  async #addEvent(tx, actor, noteId, e) {
    const no = Number(await tx.scalar(
      'SELECT ISNULL(MAX([EventNo]), 0) + 1 AS n FROM dbo.t_note_event WHERE NoteId = @Id;',
      { Id: noteId }));

    await tx.execute(`
INSERT INTO dbo.t_note_event
 (NoteId, [EventNo], EventType, EventDate, Amount, FeeAmount,
  CounterPartnerCode, BankAccountCode, NewDueDate, JournalId, Remarks, CreatedByUserId)
VALUES (@Note, @No, @Type, @Date, @Amount, @Fee,
        @Counter, @Bank, @NewDue, @Journal, @Remarks, @User);`, {
      Note: noteId, No: no, Type: e.eventType, Date: e.eventDate,
      Amount: e.amount, Fee: e.feeAmount ?? 0,
      Counter: e.counterPartnerCode ?? null, Bank: e.bankAccountCode ?? null,
      NewDue: e.newDueDate ?? null, Journal: e.journalId ?? null,
      Remarks: e.remarks ?? null, User: actor.userId,
    });
  }
}

/*============================================================
 * 入力の整え
 *==========================================================*/

function normalizeInput(input, noteKind) {
  const amount = Math.round(Number(input?.amount) || 0);
  if (amount <= 0) throw new BusinessError('金額を入れてください。');

  const issueDate = str(input?.issueDate);
  const dueDate = str(input?.dueDate);
  if (!issueDate) throw new BusinessError(noteKind === KindReceivable ? '受取日を入れてください。' : '振出日を入れてください。');
  if (!dueDate) throw new BusinessError('支払期日を入れてください。');
  if (dueDate < issueDate) throw new BusinessError('支払期日は、振出日以降にしてください。');

  const instrumentType = str(input?.instrumentType) || InstBill;
  if (![InstBill, InstDensai, InstFactoring, InstCheck].includes(instrumentType)) {
    throw new BusinessError('証書の種類が正しくありません。');
  }

  return {
    noteKind,
    instrumentType,
    partnerCode: str(input?.partnerCode),
    draftNo: str(input?.draftNo) || null,
    issueDate,
    dueDate,
    amount,
    drawerName: str(input?.drawerName) || null,
    payerBankName: str(input?.payerBankName) || null,
    payerBranchName: str(input?.payerBranchName) || null,
    sourceType: str(input?.sourceType) || null,
    sourceId: input?.sourceId ?? null,
    remarks: str(input?.remarks) || null,
  };
}

function normalizeApplications(list, targetType) {
  return (Array.isArray(list) ? list : [])
    .map((a) => ({
      targetType,
      targetId: Number(a?.targetId ?? a?.invoiceId ?? a?.payableId ?? 0),
      appliedAmount: Math.round(Number(a?.appliedAmount) || 0),
    }))
    .filter((a) => a.targetId > 0 && a.appliedAmount > 0);
}

/** 仕訳の 1 行。部門は共通、税区分は付けない (資金の動きだけのため)。 */
function line(drCr, accountCode, amount, partnerCode, description) {
  return {
    drCr,
    accountCode,
    deptCode: Codes.DeptCommon,
    partnerCode: partnerCode ?? null,
    amount,
    taxCode: null,
    taxAmount: 0,
    description,
  };
}

const yen = (v) => Number(v ?? 0).toLocaleString('ja-JP');

/** きょうの日付 (YYYY-MM-DD)。取り消しの赤伝に使う。 */
function todayStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 証書の操作を監査ログに残す。
 *
 * journal.js の auditTx は対象種別を 'JOURNAL' で固定しているため、
 * 証書には使えない。記録できないこと自体は業務を止める理由にしないので、
 * 失敗しても握って先へ進める。
 */
async function auditNote(tx, actor, eventType, noteId, detail) {
  try {
    await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'NOTE', @TargetId, @Detail);`, {
      UserId: actor?.userId ?? null,
      LoginId: actor?.loginId ?? null,
      EventType: eventType,
      TargetId: String(noteId),
      Detail: detail ? String(detail).slice(0, 2000) : null,
    });
  } catch (e) {
    console.error('[監査ログ] 記録できませんでした :', e.message);
  }
}
