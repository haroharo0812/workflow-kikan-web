/**
 * 帳票。C# 版の ReportService に対応する。
 *
 * 合計残高試算表・総勘定元帳・補助元帳・損益計算書・貸借対照表・
 * ダッシュボード・経費集計。
 *
 * どの帳票も「転記済みの仕訳」だけを見る。
 * 次期繰越 (CARRY) は常に外し、損益振替 (TRANSFER) も既定では外す
 * (入れると当期の損益が二重になるため)。
 */

import { bool, dateOnly, dateTime, int, intOrNull, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';

/** 勘定科目の区分から見た表示上の符号 (資産・費用は借方がプラス)。 */
function signed(accountType, rawBalance) {
  return accountType === 1 || accountType === 5 ? rawBalance : -rawBalance;
}

export class ReportService {
  constructor(db, master) {
    this.db = db;
    this.master = master;
  }

  /*--- 合計残高試算表 ---*/

  /**
   * 期首列には「会計期首残高 + 開始期間より前の仕訳」を入れる。
   */
  async getTrialBalance(fiscalYear, fromPeriod, toPeriod, deptCode = null, includeTransfer = false) {
    const rows = await this.db.query(`
WITH ob AS (
    SELECT AccountCode, SUM(DebitAmount) AS Dr, SUM(CreditAmount) AS Cr
    FROM dbo.t_opening_balance
    WHERE FiscalYear = @Fy AND (@Dept IS NULL OR DeptCode = @Dept)
    GROUP BY AccountCode
),
prior AS (
    SELECT AccountCode, SUM(DebitAmount) AS Dr, SUM(CreditAmount) AS Cr
    FROM dbo.v_journal_line_ext
    WHERE Status = @Posted AND FiscalYear = @Fy AND PeriodNo < @FromP
      AND JournalType <> @Carry
      AND (@IncludeTransfer = 1 OR JournalType <> @Transfer)
      AND (@Dept IS NULL OR DeptCode = @Dept)
    GROUP BY AccountCode
),
cur AS (
    SELECT AccountCode, SUM(DebitAmount) AS Dr, SUM(CreditAmount) AS Cr
    FROM dbo.v_journal_line_ext
    WHERE Status = @Posted AND FiscalYear = @Fy AND PeriodNo BETWEEN @FromP AND @ToP
      AND JournalType <> @Carry
      AND (@IncludeTransfer = 1 OR JournalType <> @Transfer)
      AND (@Dept IS NULL OR DeptCode = @Dept)
    GROUP BY AccountCode
)
SELECT a.AccountCode, a.AccountName, a.AccountType, a.NormalBalance, a.StatementType,
       a.BsCategory, a.PlCategory, a.DisplayOrder,
       ISNULL(ob.Dr, 0) + ISNULL(prior.Dr, 0) AS OpeningDebit,
       ISNULL(ob.Cr, 0) + ISNULL(prior.Cr, 0) AS OpeningCredit,
       ISNULL(cur.Dr, 0) AS PeriodDebit,
       ISNULL(cur.Cr, 0) AS PeriodCredit
FROM dbo.m_account a
LEFT JOIN ob    ON ob.AccountCode = a.AccountCode
LEFT JOIN prior ON prior.AccountCode = a.AccountCode
LEFT JOIN cur   ON cur.AccountCode = a.AccountCode
ORDER BY a.DisplayOrder, a.AccountCode;`, {
      Fy: fiscalYear, FromP: fromPeriod, ToP: toPeriod,
      Dept: deptCode || null, Posted: Codes.JnlPosted,
      Carry: Codes.JnlCarry, Transfer: Codes.JnlTransfer,
      IncludeTransfer: includeTransfer ? 1 : 0,
    });

    return rows.map((r) => {
      const accountType = int(r.AccountType);
      const openingDebit = num(r.OpeningDebit);
      const openingCredit = num(r.OpeningCredit);
      const periodDebit = num(r.PeriodDebit);
      const periodCredit = num(r.PeriodCredit);

      const totalDebit = openingDebit + periodDebit;
      const totalCredit = openingCredit + periodCredit;
      const rawBalance = totalDebit - totalCredit;

      return {
        accountCode: text(r.AccountCode),
        accountName: text(r.AccountName),
        accountType,
        normalBalance: text(r.NormalBalance),
        statementType: text(r.StatementType),
        bsCategory: str(r.BsCategory),
        plCategory: str(r.PlCategory),
        displayOrder: int(r.DisplayOrder),
        openingDebit, openingCredit, periodDebit, periodCredit,
        totalDebit, totalCredit,
        openingBalance: openingDebit - openingCredit,
        rawBalance,
        balance: signed(accountType, rawBalance),
        debitBalance: rawBalance > 0 ? rawBalance : 0,
        creditBalance: rawBalance < 0 ? -rawBalance : 0,
        hasActivity: totalDebit !== 0 || totalCredit !== 0,
      };
    });
  }

  /*--- 総勘定元帳 ---*/

  async getLedger(fiscalYear, accountCode, fromPeriod, toPeriod, deptCode = null) {
    const account = await this.master.getAccount(accountCode);
    if (!account) throw new BusinessError(`勘定科目 '${accountCode}' が見つかりません。`);

    const opening = num(await this.db.scalar(`
SELECT
  ISNULL((SELECT SUM(DebitAmount) - SUM(CreditAmount)
          FROM dbo.t_opening_balance
          WHERE FiscalYear = @Fy AND AccountCode = @Acc
            AND (@Dept IS NULL OR DeptCode = @Dept)), 0)
+ ISNULL((SELECT SUM(DebitAmount) - SUM(CreditAmount)
          FROM dbo.v_journal_line_ext
          WHERE Status = @Posted AND FiscalYear = @Fy AND AccountCode = @Acc
            AND PeriodNo < @FromP AND JournalType <> @Carry
            AND (@Dept IS NULL OR DeptCode = @Dept)), 0) AS Opening;`, {
      Fy: fiscalYear, Acc: accountCode, FromP: fromPeriod,
      Dept: deptCode || null, Posted: Codes.JnlPosted, Carry: Codes.JnlCarry,
    }));

    const rows = await this.db.query(`
SELECT l.JournalDate, l.JournalId, l.JournalNo, l.JournalType, l.[LineNo],
       ISNULL(NULLIF(l.LineDescription, N''), l.JournalDescription) AS Description,
       l.DeptCode, d.DeptName, p.PartnerName,
       l.DebitAmount, l.CreditAmount,
       ISNULL(STUFF((
           SELECT N' / ' + a2.AccountName
           FROM dbo.t_journal_line c
           INNER JOIN dbo.m_account a2 ON a2.AccountCode = c.AccountCode
           WHERE c.JournalId = l.JournalId AND c.DrCr <> l.DrCr
           GROUP BY a2.AccountName
           FOR XML PATH(N''), TYPE).value(N'.', N'NVARCHAR(MAX)'), 1, 3, N''), N'諸口') AS CounterAccount
FROM dbo.v_journal_line_ext l
LEFT JOIN dbo.m_department d ON d.DeptCode = l.DeptCode
LEFT JOIN dbo.m_partner p ON p.PartnerCode = l.PartnerCode
WHERE l.Status = @Posted
  AND l.FiscalYear = @Fy
  AND l.AccountCode = @Acc
  AND l.PeriodNo BETWEEN @FromP AND @ToP
  AND l.JournalType <> @Carry
  AND (@Dept IS NULL OR l.DeptCode = @Dept)
ORDER BY l.JournalDate, l.JournalId, l.[LineNo];`, {
      Fy: fiscalYear, Acc: accountCode, FromP: fromPeriod, ToP: toPeriod,
      Dept: deptCode || null, Posted: Codes.JnlPosted, Carry: Codes.JnlCarry,
    });

    // 先頭に前期繰越を置いて、累計残高を積む
    const result = [{
      journalDate: null, journalNo: '', description: '前期繰越', counterAccount: '',
      debitAmount: opening > 0 ? opening : 0,
      creditAmount: opening < 0 ? -opening : 0,
      runningBalance: opening,
      displayBalance: signed(account.accountType, opening),
      isOpening: true,
    }];

    let running = opening;
    for (const r of rows) {
      const debitAmount = num(r.DebitAmount);
      const creditAmount = num(r.CreditAmount);
      running += debitAmount - creditAmount;

      result.push({
        journalDate: dateOnly(r.JournalDate),
        journalId: int(r.JournalId),
        journalNo: text(r.JournalNo),
        journalType: text(r.JournalType),
        lineNo: int(r.LineNo),
        description: text(r.Description),
        deptCode: text(r.DeptCode),
        deptName: str(r.DeptName),
        partnerName: str(r.PartnerName),
        debitAmount, creditAmount,
        counterAccount: text(r.CounterAccount) || '諸口',
        runningBalance: running,
        displayBalance: signed(account.accountType, running),
        isOpening: false,
      });
    }

    return { account, rows: result };
  }

  /*--- 補助元帳 ---*/

  async getSubLedgerByDept(fiscalYear, fromPeriod, toPeriod, accountCode = null) {
    return this.#subLedger('DeptCode', 'dbo.m_department', 'DeptCode', 'DeptName',
      fiscalYear, fromPeriod, toPeriod, accountCode);
  }

  async getSubLedgerByPartner(fiscalYear, fromPeriod, toPeriod, accountCode = null) {
    return this.#subLedger('PartnerCode', 'dbo.m_partner', 'PartnerCode', 'PartnerName',
      fiscalYear, fromPeriod, toPeriod, accountCode);
  }

  async #subLedger(keyColumn, masterTable, masterKey, masterName,
    fiscalYear, fromPeriod, toPeriod, accountCode) {
    const rows = await this.db.query(`
SELECT l.AccountCode, a.AccountName, l.${keyColumn} AS KeyCode, m.${masterName} AS KeyName,
       SUM(l.DebitAmount) AS Dr, SUM(l.CreditAmount) AS Cr, COUNT(*) AS Cnt
FROM dbo.v_journal_line_ext l
INNER JOIN dbo.m_account a ON a.AccountCode = l.AccountCode
LEFT JOIN ${masterTable} m ON m.${masterKey} = l.${keyColumn}
WHERE l.Status = @Posted AND l.FiscalYear = @Fy
  AND l.PeriodNo BETWEEN @FromP AND @ToP
  AND l.JournalType <> @Carry
  AND (@Acc IS NULL OR l.AccountCode = @Acc)
GROUP BY l.AccountCode, a.AccountName, l.${keyColumn}, m.${masterName}, a.DisplayOrder
ORDER BY a.DisplayOrder, l.${keyColumn};`, {
      Fy: fiscalYear, FromP: fromPeriod, ToP: toPeriod,
      Acc: accountCode || null, Posted: Codes.JnlPosted, Carry: Codes.JnlCarry,
    });

    return rows.map((r) => {
      const dr = num(r.Dr);
      const cr = num(r.Cr);
      return {
        accountCode: text(r.AccountCode),
        accountName: text(r.AccountName),
        keyCode: text(r.KeyCode),
        keyName: text(r.KeyName) || text(r.KeyCode),
        debitAmount: dr,
        creditAmount: cr,
        balance: dr - cr,
        count: int(r.Cnt),
      };
    });
  }

  /*--- 損益計算書 ---*/

  async getProfitAndLoss(fiscalYear, toPeriod, deptCode = null) {
    const tb = (await this.getTrialBalance(fiscalYear, 1, toPeriod, deptCode, false))
      .filter((x) => x.statementType === Codes.StPl && x.plCategory !== 'SUMM');

    const sumOf = (category) => tb
      .filter((x) => x.plCategory === category)
      .reduce((s, x) => s + signed(x.accountType, x.rawBalance), 0);

    const rows = [];
    const addSection = (title, category) => {
      rows.push({ title, amount: 0, kind: 'section', indent: 0 });
      for (const d of tb.filter((x) => x.plCategory === category && x.hasActivity)
        .sort((a, b) => a.displayOrder - b.displayOrder)) {
        rows.push({
          title: d.accountName, amount: signed(d.accountType, d.rawBalance),
          kind: 'detail', indent: 1, accountCode: d.accountCode,
        });
      }
      rows.push({ title: `${title} 計`, amount: sumOf(category), kind: 'subtotal', indent: 1 });
      rows.push({ title: '', amount: 0, kind: 'blank', indent: 0 });
    };

    const sales = sumOf('SALES');
    const cogs = sumOf('COGS');
    const sga = sumOf('SGA');
    const noi = sumOf('NOI');
    const noe = sumOf('NOE');
    const exi = sumOf('EXI');
    const exe = sumOf('EXE');
    const tax = sumOf('TAX');

    const grossProfit = sales - cogs;
    const operatingIncome = grossProfit - sga;
    const ordinaryIncome = operatingIncome + noi - noe;
    const pretaxIncome = ordinaryIncome + exi - exe;
    const netIncome = pretaxIncome - tax;

    addSection('売上高', 'SALES');
    addSection('売上原価', 'COGS');
    rows.push({ title: '売上総利益', amount: grossProfit, kind: 'total', indent: 0 });
    rows.push({ title: '', amount: 0, kind: 'blank', indent: 0 });

    addSection('販売費及び一般管理費', 'SGA');
    rows.push({ title: '営業利益', amount: operatingIncome, kind: 'total', indent: 0 });
    rows.push({ title: '', amount: 0, kind: 'blank', indent: 0 });

    addSection('営業外収益', 'NOI');
    addSection('営業外費用', 'NOE');
    rows.push({ title: '経常利益', amount: ordinaryIncome, kind: 'total', indent: 0 });
    rows.push({ title: '', amount: 0, kind: 'blank', indent: 0 });

    addSection('特別利益', 'EXI');
    addSection('特別損失', 'EXE');
    rows.push({ title: '税引前当期純利益', amount: pretaxIncome, kind: 'total', indent: 0 });
    rows.push({ title: '', amount: 0, kind: 'blank', indent: 0 });

    addSection('法人税、住民税及び事業税', 'TAX');
    rows.push({ title: '当期純利益', amount: netIncome, kind: 'total', indent: 0 });

    return {
      rows,
      summary: { sales, cogs, grossProfit, sga, operatingIncome, ordinaryIncome, pretaxIncome, netIncome },
    };
  }

  /** 当期純利益 (貸借対照表の純資産に足す)。 */
  async getNetIncome(fiscalYear, toPeriod, deptCode = null) {
    const tb = await this.getTrialBalance(fiscalYear, 1, toPeriod, deptCode, false);
    return -tb
      .filter((x) => x.statementType === Codes.StPl && x.plCategory !== 'SUMM')
      .reduce((s, x) => s + x.rawBalance, 0);
  }

  /*--- 貸借対照表 ---*/

  async getBalanceSheet(fiscalYear, toPeriod, deptCode = null) {
    const tb = (await this.getTrialBalance(fiscalYear, 1, toPeriod, deptCode, false))
      .filter((x) => x.statementType === Codes.StBs);

    const netIncome = await this.getNetIncome(fiscalYear, toPeriod, deptCode);
    const rows = [];

    const addCategory = (title, category, indent) => {
      rows.push({ title, amount: 0, kind: 'section', indent });
      let total = 0;
      for (const d of tb.filter((x) => x.bsCategory === category && x.hasActivity)
        .sort((a, b) => a.displayOrder - b.displayOrder)) {
        const v = signed(d.accountType, d.rawBalance);
        total += v;
        rows.push({
          title: d.accountName, amount: v, kind: 'detail',
          indent: indent + 1, accountCode: d.accountCode,
        });
      }
      rows.push({ title: `${title}合計`, amount: total, kind: 'subtotal', indent: indent + 1 });
      return total;
    };

    const blank = () => rows.push({ title: '', amount: 0, kind: 'blank', indent: 0 });

    rows.push({ title: '【資産の部】', amount: 0, kind: 'section', indent: 0 });
    const ca = addCategory('流動資産', 'CA', 0);
    blank();
    const fa = addCategory('固定資産', 'FA', 0);
    blank();
    rows.push({ title: '資産合計', amount: ca + fa, kind: 'total', indent: 0 });
    blank();

    rows.push({ title: '【負債の部】', amount: 0, kind: 'section', indent: 0 });
    const cl = addCategory('流動負債', 'CL', 0);
    blank();
    const fl = addCategory('固定負債', 'FL', 0);
    blank();
    rows.push({ title: '負債合計', amount: cl + fl, kind: 'total', indent: 0 });
    blank();

    rows.push({ title: '【純資産の部】', amount: 0, kind: 'section', indent: 0 });
    let na = 0;
    for (const d of tb.filter((x) => x.bsCategory === 'NA' && x.hasActivity)
      .sort((a, b) => a.displayOrder - b.displayOrder)) {
      const v = signed(d.accountType, d.rawBalance);
      na += v;
      rows.push({ title: d.accountName, amount: v, kind: 'detail', indent: 1, accountCode: d.accountCode });
    }
    rows.push({ title: '当期純利益', amount: netIncome, kind: 'detail', indent: 1 });
    rows.push({ title: '純資産合計', amount: na + netIncome, kind: 'subtotal', indent: 1 });
    blank();
    rows.push({ title: '負債・純資産合計', amount: cl + fl + na + netIncome, kind: 'total', indent: 0 });

    const diff = (ca + fa) - (cl + fl + na + netIncome);
    if (diff !== 0) {
      blank();
      rows.push({
        title: `※ 貸借差額 ${Math.round(diff).toLocaleString('ja-JP')} 円 : 仕訳の整合性を確認してください`,
        amount: diff, kind: 'total', indent: 0,
      });
    }

    return {
      rows,
      summary: { assets: ca + fa, liabilities: cl + fl, netAssets: na + netIncome, netIncome, difference: diff },
    };
  }

  /*--- ダッシュボード ---*/

  async getDashboard(user) {
    const row = await this.db.first(`
SELECT
  (SELECT COUNT(*) FROM dbo.t_expense_request WHERE ApplicantUserId = @Me AND Status = @Draft)    AS MyDraft,
  (SELECT COUNT(*) FROM dbo.t_expense_request WHERE ApplicantUserId = @Me AND Status = @Pending)  AS MyPending,
  (SELECT COUNT(*) FROM dbo.t_expense_request WHERE ApplicantUserId = @Me AND Status = @Returned) AS MyReturned,
  (SELECT COUNT(*) FROM dbo.t_approval_task t
     INNER JOIN dbo.t_expense_request r ON r.RequestId = t.RequestId
   WHERE t.Status = @Waiting AND r.Status = @Pending AND t.StepNo = r.CurrentStepNo
     AND r.ApplicantUserId <> @Me
     AND (t.ApproverUserId = @Me OR (t.ApproverType = @RoleType AND t.ApproverRole = @MyRole))) AS ApprovalWaiting,
  (SELECT COUNT(*) FROM dbo.t_expense_request WHERE Status = @Approved AND JournalId IS NULL)     AS Unjournalized,
  (SELECT ISNULL(SUM(TotalAmount), 0) FROM dbo.t_expense_request WHERE Status = @Approved AND JournalId IS NULL) AS UnjournalizedAmt,
  (SELECT COUNT(*) FROM dbo.t_journal WHERE Status = @JnlDraft)                                   AS UnpostedJournal,
  (SELECT COUNT(*) FROM dbo.t_payable WHERE Status IN (@POpen, @PPartial))                        AS OpenPayable,
  (SELECT ISNULL(SUM(Amount - PaidAmount), 0) FROM dbo.t_payable WHERE Status IN (@POpen, @PPartial)) AS OpenPayableAmt,
  (SELECT COUNT(*) FROM dbo.t_payable WHERE Status IN (@POpen, @PPartial) AND DueDate < CAST(GETDATE() AS DATE)) AS OverduePayable,
  (SELECT COUNT(*) FROM dbo.t_general_approval_task t
     INNER JOIN dbo.t_general_request r ON r.RequestId = t.RequestId
   WHERE t.Status = @Waiting AND r.Status = @Pending AND t.StepNo = r.CurrentStepNo
     AND r.ApplicantUserId <> @Me
     AND (t.ApproverUserId = @Me OR (t.ApproverType = @RoleType AND t.ApproverRole = @MyRole))) AS GeneralWaiting,
  (SELECT COUNT(*) FROM dbo.t_general_request WHERE ApplicantUserId = @Me AND Status = @Pending) AS MyGeneralPending,
  (SELECT COUNT(*) FROM dbo.t_general_request WHERE ApplicantUserId = @Me AND Status = @Draft)   AS MyGeneralDraft;`, {
      Me: user.userId, Draft: Codes.ReqDraft, Pending: Codes.ReqPending,
      Returned: Codes.ReqReturned, Waiting: Codes.TaskWaiting,
      RoleType: Codes.ApproverRole, MyRole: user.roleCode,
      Approved: Codes.ReqApproved, JnlDraft: Codes.JnlDraft,
      POpen: Codes.PayableOpen, PPartial: Codes.PayablePartial,
    });

    const s = {
      myDraftCount: int(row?.MyDraft),
      myPendingCount: int(row?.MyPending),
      myReturnedCount: int(row?.MyReturned),
      approvalWaitingCount: int(row?.ApprovalWaiting),
      unjournalizedCount: int(row?.Unjournalized),
      unjournalizedAmount: num(row?.UnjournalizedAmt),
      unpostedJournalCount: int(row?.UnpostedJournal),
      openPayableCount: int(row?.OpenPayable),
      openPayableAmount: num(row?.OpenPayableAmt),
      overduePayableCount: int(row?.OverduePayable),
      generalApprovalWaitingCount: int(row?.GeneralWaiting),
      myGeneralPendingCount: int(row?.MyGeneralPending),
      myGeneralDraftCount: int(row?.MyGeneralDraft),
      currentPeriodLabel: '',
      monthExpenseAmount: 0,
    };

    const today = new Date().toISOString().slice(0, 10);
    const period = await this.master.findPeriodByDate(today);

    if (period) {
      s.currentPeriodLabel =
        `${period.fiscalYear}年度 第${period.periodNo}期間` +
        (period.isClosed ? ' (締め済)' : ' (オープン)');

      s.monthExpenseAmount = num(await this.db.scalar(`
SELECT ISNULL(SUM(TotalAmount), 0) AS n FROM dbo.t_expense_request
WHERE RequestDate BETWEEN @From AND @To AND Status NOT IN (@Rejected, @Canceled, @Draft);`, {
        From: period.startDate, To: period.endDate,
        Rejected: Codes.ReqRejected, Canceled: Codes.ReqCanceled, Draft: Codes.ReqDraft,
      }));
    } else {
      s.currentPeriodLabel = '会計期間が未登録です';
    }

    return s;
  }

  /*--- 経費集計 ---*/

  async getExpenseByCategory(from, to) {
    const rows = await this.db.query(`
SELECT c.CategoryCode AS Code, c.CategoryName AS Name, SUM(l.Amount) AS Amount, COUNT(*) AS Cnt
FROM dbo.t_expense_line l
INNER JOIN dbo.t_expense_request r ON r.RequestId = l.RequestId
INNER JOIN dbo.m_expense_category c ON c.CategoryCode = l.CategoryCode
WHERE r.RequestDate BETWEEN @From AND @To
  AND r.Status NOT IN (@Rejected, @Canceled, @Draft)
GROUP BY c.CategoryCode, c.CategoryName, c.DisplayOrder
ORDER BY c.DisplayOrder;`, {
      From: from, To: to,
      Rejected: Codes.ReqRejected, Canceled: Codes.ReqCanceled, Draft: Codes.ReqDraft,
    });
    return rows.map((r) => ({
      code: text(r.Code), name: text(r.Name), amount: num(r.Amount), count: int(r.Cnt),
    }));
  }

  async getExpenseByDept(from, to) {
    const rows = await this.db.query(`
SELECT d.DeptCode AS Code, d.DeptName AS Name, SUM(l.Amount) AS Amount, COUNT(*) AS Cnt
FROM dbo.t_expense_line l
INNER JOIN dbo.t_expense_request r ON r.RequestId = l.RequestId
INNER JOIN dbo.m_department d ON d.DeptCode = l.DeptCode
WHERE r.RequestDate BETWEEN @From AND @To
  AND r.Status NOT IN (@Rejected, @Canceled, @Draft)
GROUP BY d.DeptCode, d.DeptName, d.DisplayOrder
ORDER BY d.DisplayOrder;`, {
      From: from, To: to,
      Rejected: Codes.ReqRejected, Canceled: Codes.ReqCanceled, Draft: Codes.ReqDraft,
    });
    return rows.map((r) => ({
      code: text(r.Code), name: text(r.Name), amount: num(r.Amount), count: int(r.Cnt),
    }));
  }
}
