/**
 * 仕訳。C# 版の JournalService に対応する。
 *
 * ・転記済みの仕訳は編集・削除できない。訂正は貸借を反転した赤伝で行う。
 * ・月次締め・決算確定が済んだ期間には登録・変更できない。
 * ・借方合計と貸方合計が一致しない仕訳は保存できない。
 */

import { bool, buf, dateOnly, dateTime, int, intOrNull, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { nextJournalNo } from './numbering.js';
import { applyVoucherTax, parseRounding, taxFromGross } from './tax.js';

const JOURNAL_SELECT = `
SELECT j.JournalId, j.JournalNo, j.FiscalYear, j.PeriodNo, j.JournalDate, j.JournalType,
       j.Description, j.TotalDebit, j.TotalCredit, j.Status, j.TaxCalcMode, j.TaxAdjustment,
       j.SourceType, j.SourceId, j.ReversalOfId, j.PostedAt, j.PostedByUserId,
       j.CreatedAt, j.CreatedByUserId, u.UserName AS CreatedByName,
       j.UpdatedAt, j.UpdatedByUserId, j.RowVer
FROM dbo.t_journal j
LEFT JOIN dbo.m_user u ON u.UserId = j.CreatedByUserId`;

const LINE_SELECT = `
SELECT l.JournalLineId, l.JournalId, l.[LineNo], l.DrCr, l.AccountCode, a.AccountName,
       l.DeptCode, d.DeptName, l.PartnerCode, p.PartnerName,
       l.ProjectId, pj.ProjectCode, pj.ProjectName,
       l.Amount, l.TaxCode, l.TaxAmount, l.Description
FROM dbo.t_journal_line l
INNER JOIN dbo.m_account a ON a.AccountCode = l.AccountCode
LEFT JOIN dbo.m_department d ON d.DeptCode = l.DeptCode
LEFT JOIN dbo.m_project pj ON pj.ProjectId = l.ProjectId
LEFT JOIN dbo.m_partner p ON p.PartnerCode = l.PartnerCode`;

/** 決算整理として第13期間に入れる仕訳の種類。 */
const ADJUST_TYPES = [Codes.JnlAdjust, Codes.JnlTransfer, Codes.JnlCarry];

function shapeJournal(r) {
  const status = text(r.Status);
  const type = text(r.JournalType);
  return {
    journalId: int(r.JournalId),
    journalNo: text(r.JournalNo),
    fiscalYear: int(r.FiscalYear),
    periodNo: int(r.PeriodNo),
    journalDate: dateOnly(r.JournalDate),
    journalType: type,
    journalTypeName: Codes.JournalTypeName(type),
    description: text(r.Description),
    totalDebit: num(r.TotalDebit),
    totalCredit: num(r.TotalCredit),
    status,
    statusName: Codes.JournalStatusName(status),
    taxCalcMode: text(r.TaxCalcMode) || 'LINE',
    taxAdjustment: num(r.TaxAdjustment),
    sourceType: str(r.SourceType),
    sourceId: intOrNull(r.SourceId),
    reversalOfId: intOrNull(r.ReversalOfId),
    postedAt: dateTime(r.PostedAt),
    postedByUserId: intOrNull(r.PostedByUserId),
    createdAt: dateTime(r.CreatedAt),
    createdByName: str(r.CreatedByName),
    rowVer: buf(r.RowVer)?.toString('base64') ?? null,
    isEditable: status === Codes.JnlDraft,
    lines: [],
  };
}

function shapeLine(r) {
  return {
    journalLineId: int(r.JournalLineId),
    lineNo: int(r.LineNo),
    drCr: text(r.DrCr),
    accountCode: text(r.AccountCode),
    accountName: text(r.AccountName),
    deptCode: text(r.DeptCode),
    deptName: str(r.DeptName),
    partnerCode: str(r.PartnerCode),
    partnerName: str(r.PartnerName),
    projectId: intOrNull(r.ProjectId),
    projectCode: str(r.ProjectCode),
    projectName: str(r.ProjectName),
    amount: num(r.Amount),
    taxCode: str(r.TaxCode),
    taxAmount: num(r.TaxAmount),
    description: str(r.Description),
  };
}

/*================================================================
 * 他のサービスからも使う操作
 *
 * 経費精算・検収・請求・支払などが「同じトランザクションの中で」
 * 仕訳を作るため、トランザクションを受け取る形で外に出しておく。
 *==============================================================*/

/** 指定日に仕訳を登録できるかを確かめ、その会計期間を返す。 */
export async function ensureOpenPeriod(tx, date, allowAdjustPeriod = false) {
  const period = await tx.first(`
SELECT FiscalYear, PeriodNo, StartDate, EndDate, Status
FROM dbo.m_fiscal_period
WHERE PeriodNo <= 12 AND @D BETWEEN StartDate AND EndDate;`, { D: date });

  if (!period) {
    throw new BusinessError(
      `${date} を含む会計期間が登録されていません。会計期間マスタを確認してください。`);
  }

  const fiscalYear = int(period.FiscalYear);
  const yearStatus = await tx.scalar(
    'SELECT Status FROM dbo.m_fiscal_year WHERE FiscalYear = @Y;', { Y: fiscalYear });

  if (text(yearStatus) === Codes.YearClosed) {
    throw new BusinessError(`${fiscalYear}年度は決算が確定しているため、仕訳を登録・変更できません。`);
  }

  if (text(period.Status) === Codes.PeriodClosed && !allowAdjustPeriod) {
    throw new BusinessError(
      `${fiscalYear}年度 第${int(period.PeriodNo)}期間 は月次締めが完了しているため、仕訳を登録・変更できません。`);
  }

  return { fiscalYear, periodNo: int(period.PeriodNo) };
}

/** 仕訳の内容を確かめる。問題があれば例外。 */
export async function validateJournal(tx, j) {
  if (!String(j.description ?? '').trim()) throw new BusinessError('摘要を入力してください。');

  const lines = (j.lines ?? []).filter((l) => Number(l.amount) !== 0);
  if (lines.length < 2) throw new BusinessError('仕訳明細は借方・貸方あわせて2行以上必要です。');

  if (lines.some((l) => Number(l.amount) < 0)) {
    throw new BusinessError('金額にマイナスは入力できません。貸借を入れ替えて入力してください。');
  }

  const hasDr = lines.some((l) => l.drCr === Codes.Debit);
  const hasCr = lines.some((l) => l.drCr === Codes.Credit);
  if (!hasDr || !hasCr) throw new BusinessError('借方・貸方の両方に明細が必要です。');

  const dr = sum(lines.filter((l) => l.drCr === Codes.Debit));
  const cr = sum(lines.filter((l) => l.drCr === Codes.Credit));
  if (dr !== cr) {
    throw new BusinessError(
      `借方合計 ${yen(dr)} 円と貸方合計 ${yen(cr)} 円が一致していません。(差額 ${yen(dr - cr)} 円)`);
  }

  j.lines = lines;

  for (const l of lines) {
    const acc = await tx.first(`
SELECT AccountCode, AccountName, IsControl, IsActive, RequiresPartner
FROM dbo.m_account WHERE AccountCode = @C;`, { C: l.accountCode });

    if (!acc) throw new BusinessError(`勘定科目 '${l.accountCode}' が存在しません。`);

    const name = `${text(acc.AccountCode)} ${text(acc.AccountName)}`;
    if (!bool(acc.IsActive)) throw new BusinessError(`勘定科目 '${name}' は使用停止です。`);
    if (bool(acc.IsControl)) {
      throw new BusinessError(`勘定科目 '${name}' は集計専用のため、直接仕訳できません。`);
    }
    if (bool(acc.RequiresPartner) && !l.partnerCode) {
      throw new BusinessError(`勘定科目 '${name}' は取引先の指定が必要です。`);
    }
  }
}

/** 仕訳を作る (未転記)。他のサービスからも同じトランザクションで呼ぶ。 */
export async function createJournal(tx, actor, j) {
  await validateJournal(tx, j);

  const isAdjust = ADJUST_TYPES.includes(j.journalType);
  const period = await ensureOpenPeriod(tx, j.journalDate, isAdjust);

  const fiscalYear = period.fiscalYear;
  const periodNo = isAdjust ? 13 : period.periodNo;

  if (periodNo === 13) {
    const exists = await tx.scalar(
      'SELECT 1 AS x FROM dbo.m_fiscal_period WHERE FiscalYear = @Y AND PeriodNo = 13;',
      { Y: fiscalYear });
    if (exists === null || exists === undefined) {
      throw new BusinessError(`${fiscalYear}年度の決算整理期間 (第13期間) が登録されていません。`);
    }
  }

  const totalDebit = sum((j.lines ?? []).filter((l) => l.drCr === Codes.Debit));
  const totalCredit = sum((j.lines ?? []).filter((l) => l.drCr === Codes.Credit));
  const journalNo = j.journalNo || await nextJournalNo(tx, j.journalDate);

  const id = int(await tx.scalar(`
INSERT INTO dbo.t_journal
 (JournalNo, FiscalYear, PeriodNo, JournalDate, JournalType, Description,
  TotalDebit, TotalCredit, Status, TaxCalcMode, TaxAdjustment, SourceType, SourceId, ReversalOfId,
  CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.JournalId
VALUES (@No, @Fy, @Pn, @Date, @Type, @Desc, @Dr, @Cr, @Status, @TaxMode, @TaxAdj,
        @SrcType, @SrcId, @RevOf, @User, @User);`, {
    No: journalNo, Fy: fiscalYear, Pn: periodNo, Date: j.journalDate,
    Type: j.journalType, Desc: j.description,
    Dr: totalDebit, Cr: totalCredit, Status: j.status || Codes.JnlDraft,
    TaxMode: j.taxCalcMode || 'LINE', TaxAdj: num(j.taxAdjustment),
    SrcType: j.sourceType || null, SrcId: j.sourceId ?? null, RevOf: j.reversalOfId ?? null,
    User: actor.userId,
  }));

  await insertLines(tx, id, j.lines);

  await auditTx(tx, actor, 'JOURNAL_CREATED', id,
    `${journalNo} ${j.description} ${yen(totalDebit)}円`);

  return id;
}

/** 仕訳を転記する。 */
export async function postJournal(tx, actor, journalId) {
  const j = await tx.first(`
SELECT JournalId, JournalNo, JournalDate, JournalType, Status, TotalDebit, TotalCredit
FROM dbo.t_journal WITH (UPDLOCK) WHERE JournalId = @Id;`, { Id: journalId });
  if (!j) throw new BusinessError('対象の仕訳が見つかりません。');

  const no = text(j.JournalNo);
  const status = text(j.Status);
  if (status === Codes.JnlPosted) throw new BusinessError(`仕訳 ${no} は既に転記済みです。`);
  if (status === Codes.JnlReversed) throw new BusinessError(`仕訳 ${no} は取消済みです。`);
  if (num(j.TotalDebit) !== num(j.TotalCredit)) {
    throw new BusinessError(`仕訳 ${no} の貸借が一致していません。`);
  }

  await ensureOpenPeriod(tx, dateOnly(j.JournalDate), ADJUST_TYPES.includes(text(j.JournalType)));

  await tx.execute(`
UPDATE dbo.t_journal
SET Status = @Posted, PostedAt = SYSDATETIME(), PostedByUserId = @User,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE JournalId = @Id;`, { Posted: Codes.JnlPosted, User: actor.userId, Id: journalId });

  await auditTx(tx, actor, 'JOURNAL_POSTED', journalId, no);
}

/** 赤伝 (貸借を反転した取消仕訳) を作って転記し、元の仕訳を取消済みにする。 */
export async function reverseJournal(tx, actor, journalId, reverseDate, reason) {
  const src = await tx.first(`${JOURNAL_SELECT} WHERE j.JournalId = @Id;`, { Id: journalId });
  if (!src) throw new BusinessError('対象の仕訳が見つかりません。');

  const j = shapeJournal(src);
  if (j.status !== Codes.JnlPosted) {
    throw new BusinessError('転記済みの仕訳のみ取消できます。未転記の仕訳は修正または削除してください。');
  }

  const already = await tx.scalar(
    'SELECT 1 AS x FROM dbo.t_journal WHERE ReversalOfId = @Id;', { Id: journalId });
  if (already !== null && already !== undefined) {
    throw new BusinessError('この仕訳は既に取消済みです。');
  }

  const lines = (await tx.query(`${LINE_SELECT} WHERE l.JournalId = @Id ORDER BY l.[LineNo];`,
    { Id: journalId })).map(shapeLine);

  const rev = {
    journalDate: reverseDate,
    journalType: j.journalType,
    description: `【取消】${j.journalNo} ${j.description} / 理由: ${reason}`,
    status: Codes.JnlPosted,
    sourceType: j.sourceType,
    sourceId: j.sourceId,
    reversalOfId: j.journalId,
    taxCalcMode: j.taxCalcMode,
    taxAdjustment: -j.taxAdjustment,
    lines: lines.map((l) => ({
      ...l,
      journalLineId: 0,
      drCr: l.drCr === Codes.Debit ? Codes.Credit : Codes.Debit,
      taxAmount: -l.taxAmount,
    })),
  };

  const newId = await createJournal(tx, actor, rev);

  await tx.execute(`
UPDATE dbo.t_journal
SET Status = @Posted, PostedAt = SYSDATETIME(), PostedByUserId = @User
WHERE JournalId = @Id;`, { Posted: Codes.JnlPosted, User: actor.userId, Id: newId });

  await tx.execute(`
UPDATE dbo.t_journal
SET Status = @Reversed, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE JournalId = @Id;`, { Reversed: Codes.JnlReversed, User: actor.userId, Id: journalId });

  await auditTx(tx, actor, 'JOURNAL_REVERSED', journalId,
    `${j.journalNo} → 赤伝ID ${newId} / 理由: ${reason}`);

  return newId;
}

async function insertLines(tx, journalId, lines) {
  let no = 1;
  for (const l of lines) {
    await tx.execute(`
INSERT INTO dbo.t_journal_line
 (JournalId, [LineNo], DrCr, AccountCode, DeptCode, PartnerCode, ProjectId,
  Amount, TaxCode, TaxAmount, Description)
VALUES (@J, @No, @DrCr, @Acc, @Dept, @Partner, @Project, @Amount, @Tax, @TaxAmt, @Desc);`, {
      J: journalId, No: no++, DrCr: l.drCr, Acc: l.accountCode,
      Dept: l.deptCode || Codes.DeptCommon,
      Partner: l.partnerCode || null, Project: l.projectId ?? null,
      Amount: num(l.amount), Tax: l.taxCode || null, TaxAmt: num(l.taxAmount),
      Desc: l.description || null,
    });
  }
}

export async function auditTx(tx, actor, eventType, journalId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'JOURNAL', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(journalId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function sum(lines) {
  return lines.reduce((s, l) => s + Number(l.amount || 0), 0);
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}

/*================================================================
 * サービス
 *==============================================================*/

export class JournalService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  #requireAccounting(actor) {
    if (!actor.isAccountingStaff) {
      throw new BusinessError('仕訳を操作する権限がありません。経理担当者に依頼してください。');
    }
  }

  async get(journalId) {
    const row = await this.db.first(`${JOURNAL_SELECT} WHERE j.JournalId = @Id;`, { Id: journalId });
    if (!row) return null;

    const j = shapeJournal(row);
    const lines = await this.db.query(
      `${LINE_SELECT} WHERE l.JournalId = @Id ORDER BY l.[LineNo];`, { Id: journalId });
    j.lines = lines.map(shapeLine);
    return j;
  }

  async search({ from, to, status, journalType, keyword } = {}) {
    const rows = await this.db.query(`${JOURNAL_SELECT}
WHERE j.JournalDate >= @From AND j.JournalDate <= @To
  AND (@Status IS NULL OR j.Status = @Status)
  AND (@Type IS NULL OR j.JournalType = @Type)
  AND (@Kw IS NULL OR j.Description LIKE @Kw OR j.JournalNo LIKE @Kw)
ORDER BY j.JournalDate DESC, j.JournalId DESC;`, {
      From: from, To: to,
      Status: status || null, Type: journalType || null,
      Kw: keyword ? `%${keyword}%` : null,
    });
    return rows.map(shapeJournal);
  }

  async create(actor, j) {
    this.#requireAccounting(actor);
    const id = await this.db.transaction((tx) => createJournal(tx, actor, j));
    return this.get(id);
  }

  async update(actor, j) {
    this.#requireAccounting(actor);

    await this.db.transaction(async (tx) => {
      const cur = await tx.first(
        'SELECT Status, RowVer FROM dbo.t_journal WITH (UPDLOCK) WHERE JournalId = @Id;',
        { Id: j.journalId });
      if (!cur) throw new BusinessError('対象の仕訳が見つかりません。');

      if (text(cur.Status) !== Codes.JnlDraft) {
        throw new BusinessError(
          '転記済み、または取消済みの仕訳は変更できません。取消 (赤伝) を作成してください。');
      }
      if (j.rowVer && buf(cur.RowVer)?.toString('base64') !== j.rowVer) {
        throw new BusinessError('他の利用者がこの仕訳を更新しました。画面を再表示してからやり直してください。');
      }

      await validateJournal(tx, j);

      const isAdjust = ADJUST_TYPES.includes(j.journalType);
      const period = await ensureOpenPeriod(tx, j.journalDate, isAdjust);
      const periodNo = isAdjust ? 13 : period.periodNo;

      const totalDebit = sum(j.lines.filter((l) => l.drCr === Codes.Debit));
      const totalCredit = sum(j.lines.filter((l) => l.drCr === Codes.Credit));

      await tx.execute(`
UPDATE dbo.t_journal
SET FiscalYear = @Fy, PeriodNo = @Pn, JournalDate = @Date, JournalType = @Type,
    Description = @Desc, TotalDebit = @Dr, TotalCredit = @Cr,
    TaxCalcMode = @TaxMode, TaxAdjustment = @TaxAdj,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE JournalId = @Id;`, {
        Id: j.journalId, Fy: period.fiscalYear, Pn: periodNo, Date: j.journalDate,
        Type: j.journalType, Desc: j.description, Dr: totalDebit, Cr: totalCredit,
        TaxMode: j.taxCalcMode || 'LINE', TaxAdj: num(j.taxAdjustment), User: actor.userId,
      });

      await tx.execute('DELETE FROM dbo.t_journal_line WHERE JournalId = @Id;', { Id: j.journalId });
      await insertLines(tx, j.journalId, j.lines);

      await auditTx(tx, actor, 'JOURNAL_UPDATED', j.journalId, j.journalNo);
    });

    return this.get(j.journalId);
  }

  async post(actor, journalId) {
    this.#requireAccounting(actor);
    await this.db.transaction((tx) => postJournal(tx, actor, journalId));
    return this.get(journalId);
  }

  /** まとめて転記する。できたものと、できなかった理由を返す。 */
  async postMany(actor, journalIds) {
    this.#requireAccounting(actor);

    const posted = [];
    const errors = [];

    for (const id of journalIds ?? []) {
      try {
        await this.db.transaction((tx) => postJournal(tx, actor, id));
        posted.push(id);
      } catch (e) {
        errors.push(`仕訳ID ${id}: ${e.message}`);
      }
    }
    return { posted, errors };
  }

  async reverse(actor, journalId, reverseDate, reason) {
    this.#requireAccounting(actor);
    if (!String(reason ?? '').trim()) throw new BusinessError('取消理由を入力してください。');

    const newId = await this.db.transaction(
      (tx) => reverseJournal(tx, actor, journalId, reverseDate, reason));
    return this.get(newId);
  }

  async delete(actor, journalId) {
    this.#requireAccounting(actor);

    await this.db.transaction(async (tx) => {
      const info = await tx.first(
        'SELECT Status, JournalNo FROM dbo.t_journal WITH (UPDLOCK) WHERE JournalId = @Id;',
        { Id: journalId });
      if (!info) throw new BusinessError('対象の仕訳が見つかりません。');

      if (text(info.Status) !== Codes.JnlDraft) {
        throw new BusinessError('未転記の仕訳のみ削除できます。');
      }

      const linked = await tx.scalar(
        'SELECT 1 AS x FROM dbo.t_expense_request WHERE JournalId = @Id;', { Id: journalId });
      if (linked !== null && linked !== undefined) {
        throw new BusinessError('経費精算に紐づく仕訳です。経費精算側で仕訳の取消を行ってください。');
      }

      await tx.execute('DELETE FROM dbo.t_journal WHERE JournalId = @Id;', { Id: journalId });
      await auditTx(tx, actor, 'JOURNAL_DELETED', journalId, text(info.JournalNo));
    });
  }

  /*--- 伝票単位の消費税 ---*/

  async #taxMap() {
    const list = await this.master.listTaxClasses(false);
    return new Map(list.map((t) => [t.taxCode, t]));
  }

  /** 伝票単位で計算した場合の差額を見せる (保存はしない)。 */
  async previewVoucherTax(journal) {
    const taxes = await this.#taxMap();
    const mode = parseRounding(await this.master.getConfig(Codes.CfgTaxRounding, 'FLOOR'));

    // C# 版・Java 版と同じく不具合を修正: 画面から来た明細の税額 (振替伝票では 0) のまま計算すると、
    // 税額全体が差額になっていた。明細単位の税額を基準にして、伝票単位との差だけを出す
    const copy = journal.lines.map((l) => ({ ...l, taxAmount: lineTaxOf(l, taxes, mode) }));
    const adjustment = applyVoucherTax(copy, taxes, mode);
    return { lines: copy, adjustment };
  }

  /**
   * 振替伝票を保存する前の消費税の仕上げ (C# 版 JournalService.PrepareVoucherTax と同じ動き)。
   *
   * C# 版・Java 版と同じく不具合を修正: 振替伝票は明細の消費税額を 0 で保存し、
   * 「伝票単位」を選んでも計算し直していなかった。
   * ・明細に税額を入れる。開いたときの明細 (loadedLines) に、貸借・科目・税区分・金額が同じ明細があれば
   *   その税額をそのまま使い、無ければ明細単位の計算 (resetLineTax と同じ式) で求める
   * ・伝票単位なら、明細単位の税額を基準に計算し直し、調整額は端数の差だけにする
   * ・伝票単位で保存した伝票を明細単位に戻したときは、寄せた調整額を外す
   * journal を書き換えて返す。
   */
  async prepareVoucherTax(journal, loadedLines = null, loadedTaxCalcMode = 'LINE') {
    const taxes = await this.#taxMap();
    const mode = parseRounding(await this.master.getConfig(Codes.CfgTaxRounding, 'FLOOR'));
    const voucher = journal.taxCalcMode === 'VOUCHER';
    const pool = [...(loadedLines ?? [])];
    const same = (a, b) => a.drCr === b.drCr
      && String(a.accountCode ?? '').toUpperCase() === String(b.accountCode ?? '').toUpperCase()
      && String(a.taxCode ?? '').toUpperCase() === String(b.taxCode ?? '').toUpperCase()
      && Number(a.amount) === Number(b.amount);

    journal.lines = journal.lines.map((l) => {
      if (!l.taxCode) return { ...l, taxAmount: 0 };
      if (voucher || loadedTaxCalcMode === 'VOUCHER') return { ...l, taxAmount: lineTaxOf(l, taxes, mode) };
      const i = pool.findIndex((o) => same(o, l));
      if (i >= 0) return { ...l, taxAmount: Number(pool.splice(i, 1)[0].taxAmount ?? 0) };
      return { ...l, taxAmount: lineTaxOf(l, taxes, mode) };
    });

    if (voucher) {
      journal.taxAdjustment = applyVoucherTax(journal.lines, taxes, mode);
    } else {
      journal.taxCalcMode = 'LINE';
      journal.taxAdjustment = 0;
    }
    return journal;
  }

  /** 明細単位に戻す。 */
  async resetLineTax(journal) {
    const taxes = await this.#taxMap();
    const mode = parseRounding(await this.master.getConfig(Codes.CfgTaxRounding, 'FLOOR'));

    const lines = journal.lines.map((l) => ({ ...l, taxAmount: lineTaxOf(l, taxes, mode) }));
    return { lines, adjustment: 0 };
  }
}

/** 明細単位の消費税額 (税区分が無い・税率 0 なら 0)。 */
function lineTaxOf(l, taxes, mode) {
  const tax = l.taxCode ? taxes.get(l.taxCode) : null;
  if (!tax || tax.taxRate <= 0) return 0;
  return taxFromGross(l.amount, tax.taxRate, mode);
}
