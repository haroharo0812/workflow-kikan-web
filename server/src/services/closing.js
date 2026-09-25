/**
 * 月次締め・決算・繰越。C# 版の ClosingService に対応する。
 *
 * 締めた期間には仕訳を登録・変更できなくなる (JournalService が見る)。
 * 決算確定では、損益を繰越利益剰余金へ振り替え、
 * 貸借対照表科目の残高を次年度の期首残高として繰り越す。
 */

import { int, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { createJournal } from './journal.js';

/** 締めの事前チェック 1 件。 */
function check(isBlocking, title, detail) {
  return { isBlocking, title, detail, level: isBlocking ? '要対応' : '確認' };
}

export class ClosingService {
  constructor(db, audit, master, report) {
    this.db = db;
    this.audit = audit;
    this.master = master;
    this.report = report;
  }

  #requireAccounting(actor) {
    if (!actor.isAccountingStaff) {
      throw new BusinessError('決算処理を行う権限がありません。経理担当者に依頼してください。');
    }
  }

  /*--- 月次締め ---*/

  async checkMonthlyClosing(fiscalYear, periodNo) {
    const checks = [];

    const period = await this.master.getPeriod(fiscalYear, periodNo);
    if (!period) {
      checks.push(check(true, '会計期間', `${fiscalYear}年度 第${periodNo}期間が存在しません。`));
      return checks;
    }

    const label = `${fiscalYear}年度 第${periodNo}期間`;
    if (period.isClosed) checks.push(check(true, '会計期間', `${label} は既に締め済みです。`));

    const year = await this.master.getFiscalYear(fiscalYear);
    if (year?.status === Codes.YearClosed) {
      checks.push(check(true, '会計年度', `${fiscalYear}年度は決算確定済みです。`));
    }

    const openPrior = await this.db.query(`
SELECT PeriodNo FROM dbo.m_fiscal_period
WHERE FiscalYear = @Y AND PeriodNo < @P AND Status = @Open
ORDER BY PeriodNo;`, { Y: fiscalYear, P: periodNo, Open: Codes.PeriodOpen });

    if (openPrior.length > 0) {
      checks.push(check(true, '前月以前の締め',
        `先に第${openPrior.map((r) => int(r.PeriodNo)).join('・')}期間を締めてください。`));
    }

    const draftJournals = int(await this.db.scalar(`
SELECT COUNT(*) AS n FROM dbo.t_journal
WHERE FiscalYear = @Y AND PeriodNo = @P AND Status = @Draft;`,
      { Y: fiscalYear, P: periodNo, Draft: Codes.JnlDraft }));

    if (draftJournals > 0) {
      checks.push(check(true, '未転記の仕訳',
        `未転記の仕訳が ${draftJournals} 件あります。転記または削除してください。`));
    }

    const pendingExpense = int(await this.db.scalar(`
SELECT COUNT(*) AS n FROM dbo.t_expense_request
WHERE RequestDate BETWEEN @From AND @To AND Status IN (@Pending, @Returned);`, {
      From: period.startDate, To: period.endDate,
      Pending: Codes.ReqPending, Returned: Codes.ReqReturned,
    }));

    if (pendingExpense > 0) {
      checks.push(check(false, '承認途中の経費申請',
        `承認待ち・差戻し中の経費申請が ${pendingExpense} 件あります。締め後は当月付けで仕訳できません。`));
    }

    const unjournalized = int(await this.db.scalar(`
SELECT COUNT(*) AS n FROM dbo.t_expense_request
WHERE RequestDate BETWEEN @From AND @To AND Status = @Approved AND JournalId IS NULL;`, {
      From: period.startDate, To: period.endDate, Approved: Codes.ReqApproved,
    }));

    if (unjournalized > 0) {
      checks.push(check(true, '仕訳未起票の経費申請',
        `承認済みで未起票の経費申請が ${unjournalized} 件あります。仕訳起票を済ませてください。`));
    }

    const tb = await this.report.getTrialBalance(fiscalYear, 1, periodNo);
    const dr = tb.reduce((s, x) => s + x.totalDebit, 0);
    const cr = tb.reduce((s, x) => s + x.totalCredit, 0);

    if (dr !== cr) {
      checks.push(check(true, '貸借不一致',
        `試算表の借方合計 ${yen(dr)} 円と貸方合計 ${yen(cr)} 円が一致していません。`));
    } else {
      checks.push(check(false, '貸借一致', `借方・貸方とも ${yen(dr)} 円で一致しています。`));
    }

    return checks;
  }

  async closeMonthly(actor, fiscalYear, periodNo) {
    this.#requireAccounting(actor);

    const blocking = (await this.checkMonthlyClosing(fiscalYear, periodNo)).filter((c) => c.isBlocking);
    if (blocking.length > 0) {
      throw new BusinessError('月次締めができません。\n\n' +
        blocking.map((c) => `・${c.title} : ${c.detail}`).join('\n'));
    }

    await this.db.execute(`
UPDATE dbo.m_fiscal_period
SET Status = @Closed, ClosedAt = SYSDATETIME(), ClosedByUserId = @User
WHERE FiscalYear = @Y AND PeriodNo = @P;`, {
      Closed: Codes.PeriodClosed, User: actor.userId, Y: fiscalYear, P: periodNo,
    });

    await this.audit.log(actor, 'PERIOD_CLOSED', 'PERIOD', `${fiscalYear}-${periodNo}`);
  }

  async reopenMonthly(actor, fiscalYear, periodNo, reason) {
    this.#requireAccounting(actor);
    if (!String(reason ?? '').trim()) throw new BusinessError('締め解除の理由を入力してください。');

    const year = await this.master.getFiscalYear(fiscalYear);
    if (year?.status === Codes.YearClosed) {
      throw new BusinessError(`${fiscalYear}年度は決算確定済みのため、締め解除できません。`);
    }

    const laterClosed = await this.db.query(`
SELECT PeriodNo FROM dbo.m_fiscal_period
WHERE FiscalYear = @Y AND PeriodNo > @P AND Status = @Closed
ORDER BY PeriodNo;`, { Y: fiscalYear, P: periodNo, Closed: Codes.PeriodClosed });

    if (laterClosed.length > 0) {
      throw new BusinessError(
        `第${laterClosed.map((r) => int(r.PeriodNo)).join('・')}期間が締め済みです。新しい期間から順に解除してください。`);
    }

    await this.db.execute(`
UPDATE dbo.m_fiscal_period
SET Status = @Open, ClosedAt = NULL, ClosedByUserId = NULL
WHERE FiscalYear = @Y AND PeriodNo = @P;`,
      { Open: Codes.PeriodOpen, Y: fiscalYear, P: periodNo });

    await this.audit.log(actor, 'PERIOD_REOPENED', 'PERIOD', `${fiscalYear}-${periodNo}`, reason);
  }

  /*--- 決算 ---*/

  async checkYearClosing(fiscalYear) {
    const checks = [];

    const year = await this.master.getFiscalYear(fiscalYear);
    if (!year) {
      checks.push(check(true, '会計年度', `${fiscalYear}年度が存在しません。`));
      return checks;
    }

    if (year.status === Codes.YearClosed) {
      checks.push(check(true, '会計年度', `${fiscalYear}年度は既に決算確定済みです。`));
    }

    const openPeriods = await this.db.query(`
SELECT PeriodNo FROM dbo.m_fiscal_period
WHERE FiscalYear = @Y AND PeriodNo <= 12 AND Status = @Open
ORDER BY PeriodNo;`, { Y: fiscalYear, Open: Codes.PeriodOpen });

    if (openPeriods.length > 0) {
      checks.push(check(true, '月次締め',
        `第${openPeriods.map((r) => int(r.PeriodNo)).join('・')}期間が未締めです。すべての月次締めを完了してください。`));
    }

    const draft = int(await this.db.scalar(
      'SELECT COUNT(*) AS n FROM dbo.t_journal WHERE FiscalYear = @Y AND Status = @Draft;',
      { Y: fiscalYear, Draft: Codes.JnlDraft }));
    if (draft > 0) checks.push(check(true, '未転記の仕訳', `未転記の仕訳が ${draft} 件あります。`));

    const alreadyTransferred = int(await this.db.scalar(`
SELECT COUNT(*) AS n FROM dbo.t_journal
WHERE FiscalYear = @Y AND JournalType = @Transfer AND Status = @Posted;`,
      { Y: fiscalYear, Transfer: Codes.JnlTransfer, Posted: Codes.JnlPosted }));
    if (alreadyTransferred > 0) {
      checks.push(check(true, '損益振替', `損益振替仕訳が既に ${alreadyTransferred} 件作成されています。`));
    }

    const netIncome = await this.report.getNetIncome(fiscalYear, 13);
    checks.push(check(false, '当期純利益',
      `${yen(netIncome)} 円 (${netIncome >= 0 ? '利益' : '損失'}) を繰越利益剰余金へ振り替えます。`));

    const tb = await this.report.getTrialBalance(fiscalYear, 1, 13);
    const dr = tb.reduce((s, x) => s + x.totalDebit, 0);
    const cr = tb.reduce((s, x) => s + x.totalCredit, 0);
    if (dr !== cr) {
      checks.push(check(true, '貸借不一致', `借方 ${yen(dr)} 円 / 貸方 ${yen(cr)} 円が一致していません。`));
    }

    const nextYear = await this.master.getFiscalYear(fiscalYear + 1);
    checks.push(check(false, '次年度', nextYear
      ? `${fiscalYear + 1}年度は作成済みです。期首残高を再生成します。`
      : `${fiscalYear + 1}年度は未作成です。決算確定時に自動作成します。`));

    return checks;
  }

  /**
   * 決算を確定する。
   *  1. 損益振替 (収益・費用 → 損益 → 繰越利益剰余金) を作って転記する
   *  2. 次年度を作り、貸借対照表科目の残高を次年度の期首残高として繰り越す
   *  3. 会計年度を締める
   */
  async closeFiscalYear(actor, fiscalYear) {
    this.#requireAccounting(actor);

    const blocking = (await this.checkYearClosing(fiscalYear)).filter((c) => c.isBlocking);
    if (blocking.length > 0) {
      throw new BusinessError('決算確定ができません。\n\n' +
        blocking.map((c) => `・${c.title} : ${c.detail}`).join('\n'));
    }

    const year = await this.master.getFiscalYear(fiscalYear);

    return this.db.transaction(async (tx) => {
      const cfg = async (key, fallback) => {
        const v = await tx.scalar(
          'SELECT ConfigValue FROM dbo.m_system_config WHERE ConfigKey = @K;', { K: key });
        return v === null || v === undefined ? fallback : String(v);
      };

      const accIncomeSummary = await cfg(Codes.CfgAccIncomeSummary, '9990');
      const accRetained = await cfg(Codes.CfgAccRetainedEarn, '3310');

      /*--- 1. 損益振替 ---*/
      const plBalances = await tx.query(`
SELECT l.AccountCode, a.AccountName, a.AccountType,
       SUM(l.DebitAmount) - SUM(l.CreditAmount) AS RawBalance
FROM dbo.v_journal_line_ext l
INNER JOIN dbo.m_account a ON a.AccountCode = l.AccountCode
WHERE l.Status = @Posted AND l.FiscalYear = @Y
  AND l.StatementType = @Pl AND ISNULL(l.PlCategory, N'') <> N'SUMM'
  AND l.JournalType NOT IN (@Transfer, @Carry)
GROUP BY l.AccountCode, a.AccountName, a.AccountType
HAVING SUM(l.DebitAmount) - SUM(l.CreditAmount) <> 0;`, {
        Posted: Codes.JnlPosted, Y: fiscalYear, Pl: Codes.StPl,
        Transfer: Codes.JnlTransfer, Carry: Codes.JnlCarry,
      });

      const lines = [];
      let summaryCredit = 0;   // 損益勘定の貸方 (収益)
      let summaryDebit = 0;    // 損益勘定の借方 (費用)

      for (const b of [...plBalances].sort((x, y) => text(x.AccountCode).localeCompare(text(y.AccountCode)))) {
        const raw = num(b.RawBalance);
        const name = text(b.AccountName);

        if (raw < 0) {
          // 貸方残 (収益) → 借方に振り替えてゼロにする
          lines.push({
            drCr: Codes.Debit, accountCode: text(b.AccountCode), deptCode: Codes.DeptCommon,
            amount: -raw, taxAmount: 0, description: `${name} 損益振替`,
          });
          summaryCredit += -raw;
        } else {
          // 借方残 (費用) → 貸方に振り替えてゼロにする
          lines.push({
            drCr: Codes.Credit, accountCode: text(b.AccountCode), deptCode: Codes.DeptCommon,
            amount: raw, taxAmount: 0, description: `${name} 損益振替`,
          });
          summaryDebit += raw;
        }
      }

      if (summaryCredit > 0) {
        lines.push({
          drCr: Codes.Credit, accountCode: accIncomeSummary, deptCode: Codes.DeptCommon,
          amount: summaryCredit, taxAmount: 0, description: '収益 → 損益',
        });
      }
      if (summaryDebit > 0) {
        lines.push({
          drCr: Codes.Debit, accountCode: accIncomeSummary, deptCode: Codes.DeptCommon,
          amount: summaryDebit, taxAmount: 0, description: '費用 → 損益',
        });
      }

      const netIncome = summaryCredit - summaryDebit;
      if (netIncome > 0) {
        lines.push({
          drCr: Codes.Debit, accountCode: accIncomeSummary, deptCode: Codes.DeptCommon,
          amount: netIncome, taxAmount: 0, description: '当期純利益 振替',
        });
        lines.push({
          drCr: Codes.Credit, accountCode: accRetained, deptCode: Codes.DeptCommon,
          amount: netIncome, taxAmount: 0, description: '当期純利益 繰越利益剰余金へ',
        });
      } else if (netIncome < 0) {
        lines.push({
          drCr: Codes.Credit, accountCode: accIncomeSummary, deptCode: Codes.DeptCommon,
          amount: -netIncome, taxAmount: 0, description: '当期純損失 振替',
        });
        lines.push({
          drCr: Codes.Debit, accountCode: accRetained, deptCode: Codes.DeptCommon,
          amount: -netIncome, taxAmount: 0, description: '当期純損失 繰越利益剰余金へ',
        });
      }

      if (lines.length < 2) {
        throw new BusinessError('振り替える損益がありません。仕訳の登録状況を確認してください。');
      }

      const transferId = await createJournal(tx, actor, {
        journalDate: year.endDate,
        journalType: Codes.JnlTransfer,
        description: `${fiscalYear}年度 損益振替`,
        status: Codes.JnlDraft,
        sourceType: 'CLOSING',
        sourceId: fiscalYear,
        taxCalcMode: 'LINE',
        taxAdjustment: 0,
        lines,
      });

      await tx.execute(`
UPDATE dbo.t_journal SET Status = @Posted, PostedAt = SYSDATETIME(), PostedByUserId = @User
WHERE JournalId = @Id;`, { Posted: Codes.JnlPosted, User: actor.userId, Id: transferId });

      /*--- 2. 次年度の作成と繰越 ---*/
      const nextYear = fiscalYear + 1;
      await ensureFiscalYear(tx, nextYear, addDays(year.endDate, 1));

      const carry = await tx.query(`
SELECT AccountCode, DeptCode, SUM(Dr) - SUM(Cr) AS Net
FROM (
    SELECT AccountCode, DeptCode, DebitAmount AS Dr, CreditAmount AS Cr
    FROM dbo.t_opening_balance WHERE FiscalYear = @Y
    UNION ALL
    SELECT l.AccountCode, l.DeptCode, l.DebitAmount, l.CreditAmount
    FROM dbo.v_journal_line_ext l
    WHERE l.Status = @Posted AND l.FiscalYear = @Y
      AND l.StatementType = @Bs AND l.JournalType <> @Carry
) x
GROUP BY AccountCode, DeptCode
HAVING SUM(Dr) - SUM(Cr) <> 0;`, {
        Y: fiscalYear, Posted: Codes.JnlPosted, Bs: Codes.StBs, Carry: Codes.JnlCarry,
      });

      await tx.execute('DELETE FROM dbo.t_opening_balance WHERE FiscalYear = @Y;', { Y: nextYear });

      let carryDr = 0;
      let carryCr = 0;

      for (const c of carry) {
        const net = num(c.Net);
        carryDr += net > 0 ? net : 0;
        carryCr += net < 0 ? -net : 0;

        await tx.execute(`
INSERT INTO dbo.t_opening_balance (FiscalYear, AccountCode, DeptCode, DebitAmount, CreditAmount)
VALUES (@Y, @Acc, @Dept, @Dr, @Cr);`, {
          Y: nextYear, Acc: text(c.AccountCode), Dept: text(c.DeptCode),
          Dr: net > 0 ? net : 0, Cr: net < 0 ? -net : 0,
        });
      }

      if (carryDr !== carryCr) {
        throw new BusinessError(
          `繰越残高の貸借が一致しません (借方 ${yen(carryDr)} 円 / 貸方 ${yen(carryCr)} 円)。処理を中止しました。`);
      }

      /*--- 3. 年度・期間を締める ---*/
      await tx.execute(`
UPDATE dbo.m_fiscal_period
SET Status = @Closed, ClosedAt = SYSDATETIME(), ClosedByUserId = @User
WHERE FiscalYear = @Y AND Status = @Open;`, {
        Closed: Codes.PeriodClosed, Open: Codes.PeriodOpen, User: actor.userId, Y: fiscalYear,
      });

      await tx.execute(`
UPDATE dbo.m_fiscal_year
SET Status = @Closed, ClosedAt = SYSDATETIME(), ClosedByUserId = @User
WHERE FiscalYear = @Y;`, { Closed: Codes.YearClosed, User: actor.userId, Y: fiscalYear });

      await tx.execute(`
UPDATE dbo.m_system_config SET ConfigValue = @V, UpdatedAt = SYSDATETIME()
WHERE ConfigKey = @K;`, { V: String(nextYear), K: Codes.CfgCurrentFiscalYear });

      await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, N'YEAR_CLOSED', N'FISCAL_YEAR', @TargetId, @Detail);`, {
        UserId: actor.userId, LoginId: actor.loginId, TargetId: String(fiscalYear),
        Detail: `当期純利益 ${yen(netIncome)}円 / 繰越 ${carry.length}件 / 振替仕訳ID ${transferId}`,
      });

      return { transferJournalId: transferId, nextFiscalYear: nextYear, netIncome, carriedCount: carry.length };
    });
  }

  /*--- 期首残高 ---*/

  async getOpeningBalances(fiscalYear) {
    const rows = await this.db.query(`
SELECT o.AccountCode, a.AccountName, o.DeptCode, d.DeptName, o.DebitAmount, o.CreditAmount
FROM dbo.t_opening_balance o
INNER JOIN dbo.m_account a ON a.AccountCode = o.AccountCode
LEFT JOIN dbo.m_department d ON d.DeptCode = o.DeptCode
WHERE o.FiscalYear = @Y
ORDER BY a.DisplayOrder, o.AccountCode, o.DeptCode;`, { Y: fiscalYear });

    return rows.map((r) => ({
      accountCode: text(r.AccountCode),
      accountName: text(r.AccountName),
      deptCode: text(r.DeptCode),
      deptName: str(r.DeptName),
      debitAmount: num(r.DebitAmount),
      creditAmount: num(r.CreditAmount),
    }));
  }

  async saveOpeningBalances(actor, fiscalYear, balances) {
    this.#requireAccounting(actor);

    const list = (balances ?? []).filter(
      (b) => Number(b.debitAmount) !== 0 || Number(b.creditAmount) !== 0);

    const dr = list.reduce((s, b) => s + Number(b.debitAmount || 0), 0);
    const cr = list.reduce((s, b) => s + Number(b.creditAmount || 0), 0);
    if (dr !== cr) {
      throw new BusinessError(`期首残高の貸借が一致していません (借方 ${yen(dr)} 円 / 貸方 ${yen(cr)} 円)。`);
    }

    const year = await this.master.getFiscalYear(fiscalYear);
    if (!year) throw new BusinessError(`${fiscalYear}年度が存在しません。`);
    if (year.status === Codes.YearClosed) {
      throw new BusinessError(`${fiscalYear}年度は決算確定済みのため変更できません。`);
    }

    await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM dbo.t_opening_balance WHERE FiscalYear = @Y;', { Y: fiscalYear });
      for (const b of list) {
        await tx.execute(`
INSERT INTO dbo.t_opening_balance (FiscalYear, AccountCode, DeptCode, DebitAmount, CreditAmount)
VALUES (@Y, @Acc, @Dept, @Dr, @Cr);`, {
          Y: fiscalYear, Acc: b.accountCode, Dept: b.deptCode || Codes.DeptCommon,
          Dr: Number(b.debitAmount || 0), Cr: Number(b.creditAmount || 0),
        });
      }
    });

    await this.audit.log(actor, 'OPENING_BALANCE_SAVED', 'FISCAL_YEAR', fiscalYear,
      `${list.length}件 / ${yen(dr)}円`);
  }

  /** 会計年度を手動で追加する。 */
  async createFiscalYear(actor, fiscalYear, startDate) {
    this.#requireAccounting(actor);
    await this.db.transaction(async (tx) => {
      await ensureFiscalYear(tx, fiscalYear, startDate);
      await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, N'FISCAL_YEAR_CREATED', N'FISCAL_YEAR', @TargetId, NULL);`, {
        UserId: actor.userId, LoginId: actor.loginId, TargetId: String(fiscalYear),
      });
    });
  }
}

/** 会計年度と 12 + 1 期間を作る (既にあれば何もしない)。 */
async function ensureFiscalYear(tx, fiscalYear, startDate) {
  const exists = await tx.scalar(
    'SELECT 1 AS x FROM dbo.m_fiscal_year WHERE FiscalYear = @Y;', { Y: fiscalYear });
  if (exists !== null && exists !== undefined) return;

  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(start.getFullYear() + 1, start.getMonth(), start.getDate());
  end.setDate(end.getDate() - 1);

  await tx.execute(`
INSERT INTO dbo.m_fiscal_year (FiscalYear, StartDate, EndDate, Status)
VALUES (@Y, @Start, @End, @Open);`, {
    Y: fiscalYear, Start: iso(start), End: iso(end), Open: Codes.YearOpen,
  });

  for (let p = 1; p <= 12; p++) {
    const ps = new Date(start.getFullYear(), start.getMonth() + p - 1, start.getDate());
    const pe = new Date(ps.getFullYear(), ps.getMonth() + 1, 0);   // その月の末日
    await tx.execute(`
INSERT INTO dbo.m_fiscal_period (FiscalYear, PeriodNo, StartDate, EndDate, Status)
VALUES (@Y, @P, @Start, @End, @Open);`, {
      Y: fiscalYear, P: p, Start: iso(ps), End: iso(pe), Open: Codes.PeriodOpen,
    });
  }

  // 第13期間 : 決算整理用。期末日と同じ日付を持つ
  await tx.execute(`
INSERT INTO dbo.m_fiscal_period (FiscalYear, PeriodNo, StartDate, EndDate, Status)
VALUES (@Y, 13, @End, @End, @Open);`, {
    Y: fiscalYear, End: iso(end), Open: Codes.PeriodOpen,
  });
}

function iso(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00`);
  d.setDate(d.getDate() + days);
  return iso(d);
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}
