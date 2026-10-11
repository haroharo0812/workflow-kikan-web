/**
 * 連結決算。C# 版の ConsolidationService に対応する。親会社のデータベースで動く。
 *
 * 各社の残高は、会社ごとに接続を開き直して読み出す。
 * データベースをまたぐ SQL は使わないため、会社ごとに
 * SQL Server のインスタンスが違っていても同じように動く。
 *
 * 取込は会社ごとに独立しているので、分散処理の 1 シャードに
 * そのまま割り当てられる (importOneCompany が 1 シャード分)。
 */

import { dbFor, getCompany, listCompanies } from '../db/companies.js';
import { bool, buf, dateOnly, dateTime, int, intOrNull, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { nextConsolidationNo } from './numbering.js';

/** 関係会社株式の勘定科目。投資と資本の消去でだけ使う。 */
const INVESTMENT_ACCOUNT = '1650';

/** 対応づけの無い売上原価の寄せ先。 */
const COST_OF_SALES = '5120';

/** C# の MidpointRounding.AwayFromZero に合わせる。 */
function roundAway(v) {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

function yen(v) {
  return Math.round(Number(v ?? 0)).toLocaleString('ja-JP');
}

export class ConsolidationService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  /*============================================================
   * 連結科目と対応づけ
   *==========================================================*/

  async listAccounts(activeOnly = true) {
    const rows = await this.db.query(`
SELECT ConsolAccountCode, ConsolAccountName, StatementType, AccountType, SectionName,
       NormalBalance, IsEliminationOnly, DisplayOrder, IsActive
FROM dbo.m_consol_account
WHERE (@ActiveOnly = 0 OR IsActive = 1)
ORDER BY StatementType DESC, DisplayOrder, ConsolAccountCode;`,
      { ActiveOnly: activeOnly ? 1 : 0 });

    return rows.map((r) => {
      const normalBalance = text(r.NormalBalance) || 'D';
      return {
        consolAccountCode: text(r.ConsolAccountCode),
        consolAccountName: text(r.ConsolAccountName),
        statementType: text(r.StatementType),
        accountType: text(r.AccountType),
        sectionName: text(r.SectionName),
        normalBalance,
        isDebitNormal: normalBalance === 'D',
        isEliminationOnly: bool(r.IsEliminationOnly),
        displayOrder: int(r.DisplayOrder),
        isActive: bool(r.IsActive),
      };
    });
  }

  /** 連結科目を、コードで引ける形にする。 */
  async accountMap() {
    const map = new Map();
    for (const a of await this.listAccounts()) map.set(a.consolAccountCode.toUpperCase(), a);
    return map;
  }

  async listMappings(companyCode = null) {
    const rows = await this.db.query(`
SELECT m.ConsolMappingId, m.CompanyCode, m.AccountCode, m.ConsolAccountCode,
       c.ConsolAccountName, m.Remarks
FROM dbo.m_consol_mapping m
INNER JOIN dbo.m_consol_account c ON c.ConsolAccountCode = m.ConsolAccountCode
WHERE (@Code IS NULL OR m.CompanyCode = @Code OR m.CompanyCode IS NULL)
ORDER BY m.AccountCode, m.CompanyCode;`, { Code: companyCode ?? null });

    return rows.map((r) => {
      const code = str(r.CompanyCode);
      return {
        consolMappingId: int(r.ConsolMappingId),
        companyCode: code,
        isDefault: !code,
        accountCode: text(r.AccountCode),
        consolAccountCode: text(r.ConsolAccountCode),
        consolAccountName: str(r.ConsolAccountName),
        remarks: str(r.Remarks),
      };
    });
  }

  /**
   * その会社の「勘定科目 → 連結科目」の対応表を作る。
   * 会社固有の対応があればそちらを優先し、無ければ既定を使う。
   */
  async buildMappingFor(companyCode) {
    const map = new Map();

    const list = await this.listMappings(companyCode);
    // 既定を先に入れ、会社固有で上書きする
    for (const m of list.filter((x) => x.isDefault)) {
      map.set(m.accountCode.toUpperCase(), m.consolAccountCode);
    }
    for (const m of list.filter((x) => !x.isDefault)) {
      map.set(m.accountCode.toUpperCase(), m.consolAccountCode);
    }
    return map;
  }

  async saveMapping(actor, m) {
    requireAccounting(actor);

    if (!String(m.accountCode ?? '').trim() || !String(m.consolAccountCode ?? '').trim()) {
      throw new BusinessError('勘定科目と連結科目の両方を指定してください。');
    }

    const p = {
      Company: m.companyCode || null,
      Acc: String(m.accountCode).trim(),
      Consol: String(m.consolAccountCode).trim(),
      Remarks: m.remarks || null,
    };

    if (int(m.consolMappingId) > 0) {
      await this.db.execute(`
UPDATE dbo.m_consol_mapping
SET CompanyCode = @Company, AccountCode = @Acc, ConsolAccountCode = @Consol, Remarks = @Remarks
WHERE ConsolMappingId = @Id;`, { ...p, Id: int(m.consolMappingId) });
    } else {
      await this.db.execute(`
INSERT INTO dbo.m_consol_mapping (CompanyCode, AccountCode, ConsolAccountCode, Remarks)
VALUES (@Company, @Acc, @Consol, @Remarks);`, p);
    }

    await this.audit.log(actor, 'CONSOL_MAPPING_SAVE', 'CONSOL_MAPPING',
      String(m.consolMappingId ?? 0), `${p.Company ?? '既定'} ${p.Acc} → ${p.Consol}`);

    return this.listMappings();
  }

  async deleteMapping(actor, id) {
    requireAccounting(actor);

    await this.db.execute('DELETE FROM dbo.m_consol_mapping WHERE ConsolMappingId = @Id;', { Id: id });
    await this.audit.log(actor, 'CONSOL_MAPPING_DELETE', 'CONSOL_MAPPING', String(id), '対応づけを削除');
  }

  /*============================================================
   * 連結パッケージ
   *==========================================================*/

  async listConsolidations() {
    const rows = await this.db.query(`${CONSOL_SELECT} ORDER BY FiscalYear DESC, PeriodNo DESC;`);
    return rows.map(shapeConsol);
  }

  async get(id) {
    const row = await this.db.first(`${CONSOL_SELECT} WHERE ConsolidationId = @Id;`, { Id: id });
    if (!row) return null;

    const c = shapeConsol(row);
    c.companies = await this.listConsolCompanies(id);
    return c;
  }

  async listConsolCompanies(consolidationId) {
    const rows = await this.db.query(`
SELECT ConsolCompanyId, ConsolidationId, CompanyCode, CompanyName, IsParent, OwnershipRatio,
       ConsolidationScope, ImportStatus, ImportedAt, AccountCount, TotalDebit, TotalCredit,
       ErrorMessage
FROM dbo.t_consol_company WHERE ConsolidationId = @Id
ORDER BY IsParent DESC, CompanyCode;`, { Id: consolidationId });

    return rows.map((r) => {
      const isParent = bool(r.IsParent);
      const ownershipRatio = num(r.OwnershipRatio);
      const scope = text(r.ConsolidationScope);
      const importStatus = text(r.ImportStatus);
      const totalDebit = num(r.TotalDebit);
      const totalCredit = num(r.TotalCredit);

      return {
        consolCompanyId: int(r.ConsolCompanyId),
        consolidationId: int(r.ConsolidationId),
        companyCode: text(r.CompanyCode),
        companyName: text(r.CompanyName),
        isParent,
        ownershipRatio,
        // 非支配株主に帰属する割合 (%)
        minorityRatio: isParent ? 0 : Math.max(0, 100 - ownershipRatio),
        consolidationScope: scope,
        scopeName: Codes.ConsolScopeName(scope),
        importStatus,
        importStatusName: Codes.ImportStatusName(importStatus),
        importedAt: dateTime(r.ImportedAt),
        accountCount: int(r.AccountCount),
        totalDebit,
        totalCredit,
        isBalanced: totalDebit === totalCredit,
        errorMessage: str(r.ErrorMessage),
      };
    });
  }

  /**
   * 連結パッケージを作り、統制データベースの会社一覧を写し取る。
   * 持株比率はこの時点のものを残す (あとで変わっても過去の連結は動かない)。
   */
  async create(actor, fiscalYear, periodNo, title, baseDate) {
    requireAccounting(actor);

    const dup = str(await this.db.scalar(
      'SELECT ConsolNo FROM dbo.t_consolidation WHERE FiscalYear = @Y AND PeriodNo = @P;',
      { Y: int(fiscalYear), P: int(periodNo) }));

    if (dup) {
      throw new BusinessError(`${fiscalYear}年度 第${periodNo}期の連結は既にあります (${dup})。`);
    }

    const all = await listCompanies();
    const companies = all.filter((c) => c.consolidationScope !== Codes.ConsolNone);

    if (companies.length === 0) {
      throw new BusinessError('連結の対象になる会社がありません。グループ会社の画面で登録してください。');
    }
    if (!companies.some((c) => c.isParent)) {
      throw new BusinessError('親会社が決まっていません。グループ会社の画面で 1 社を親会社にしてください。');
    }

    const id = await this.db.transaction(async (tx) => {
      const no = await nextConsolidationNo(tx, baseDate);

      const newId = int(await tx.scalar(`
INSERT INTO dbo.t_consolidation
 (ConsolNo, FiscalYear, PeriodNo, Title, BaseDate, Status, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.ConsolidationId
VALUES (@No, @Y, @P, @Title, @Date, @Status, @User, @User);`, {
        No: no, Y: int(fiscalYear), P: int(periodNo), Title: title,
        Date: baseDate, Status: Codes.CnsDraft, User: actor.userId,
      }));

      for (const c of companies) {
        await tx.execute(`
INSERT INTO dbo.t_consol_company
 (ConsolidationId, CompanyCode, CompanyName, IsParent, OwnershipRatio, ConsolidationScope,
  ImportStatus)
VALUES (@Id, @Code, @Name, @IsParent, @Ratio, @Scope, @Status);`, {
          Id: newId, Code: c.companyCode, Name: c.companyName,
          IsParent: c.isParent ? 1 : 0, Ratio: c.ownershipRatio,
          Scope: c.consolidationScope, Status: Codes.ImpPending,
        });
      }

      await auditTx(tx, actor, 'CONSOLIDATION_CREATE', newId,
        `${no} ${title} (${companies.length} 社)`);

      return newId;
    });

    return this.get(id);
  }

  async delete(actor, id) {
    requireAccounting(actor);

    const c = await this.get(id);
    if (!c) throw new BusinessError('連結が見つかりません。');
    if (c.status === Codes.CnsFixed) {
      throw new BusinessError('確定済みの連結は削除できません。先に確定を取り消してください。');
    }

    await this.db.execute('DELETE FROM dbo.t_consolidation WHERE ConsolidationId = @Id;', { Id: id });
    await this.audit.log(actor, 'CONSOLIDATION_DELETE', 'CONSOLIDATION', String(id), c.consolNo);
  }

  async fix(actor, id) {
    requireAccounting(actor);

    const c = await this.get(id);
    if (!c) throw new BusinessError('連結が見つかりません。');
    if (c.status === Codes.CnsFixed) throw new BusinessError('既に確定しています。');
    if (c.status === Codes.CnsDraft) throw new BusinessError('先に各社の残高を取り込んでください。');

    const unbalanced = (await this.listEliminations(id)).filter((e) => !e.isBalanced);
    if (unbalanced.length > 0) {
      throw new BusinessError(`貸借が一致していない消去仕訳が ${unbalanced.length} 件あります。`);
    }

    await this.db.execute(`
UPDATE dbo.t_consolidation
SET Status = @Status, FixedAt = SYSDATETIME(), FixedByUserId = @User,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE ConsolidationId = @Id;`,
      { Id: id, Status: Codes.CnsFixed, User: actor.userId });

    await this.audit.log(actor, 'CONSOLIDATION_FIX', 'CONSOLIDATION', String(id), c.consolNo);
    return this.get(id);
  }

  async unfix(actor, id) {
    requireAccounting(actor);

    await this.db.execute(`
UPDATE dbo.t_consolidation
SET Status = @Status, FixedAt = NULL, FixedByUserId = NULL,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE ConsolidationId = @Id;`,
      { Id: id, Status: Codes.CnsEliminated, User: actor.userId });

    await this.audit.log(actor, 'CONSOLIDATION_UNFIX', 'CONSOLIDATION', String(id), '確定を取り消し');
    return this.get(id);
  }

  /*============================================================
   * 各社残高の取込
   *==========================================================*/

  /**
   * 1 社分の残高を取り込む。分散処理では、これが 1 シャードになる。
   *
   * 取り込むのは「その会計年度の、計上済みの仕訳」を勘定科目ごとに
   * 借方・貸方で集計したもの。決算振替 (CARRY) と内部振替 (TRANSFER) は
   * 二重計上になるため除く。
   */
  async importOneCompany(consolidationId, companyCode) {
    const header = await this.get(consolidationId);
    if (!header) throw new BusinessError('連結が見つかりません。');

    if (!header.companies.some((c) => c.companyCode === companyCode)) {
      throw new BusinessError(`会社 ${companyCode} は、この連結の対象ではありません。`);
    }

    const company = await getCompany(companyCode);
    if (!company) throw new BusinessError(`会社 ${companyCode} が統制データベースにありません。`);

    await this.#setImportStatus(consolidationId, companyCode, Codes.ImpImporting, null);

    try {
      const source = dbFor(company);
      const map = await this.buildMappingFor(companyCode);
      const accounts = await this.accountMap();

      // 各社の勘定科目ごとの借方・貸方
      const rows = await source.query(`
SELECT AccountCode, DeptCode,
       SUM(DebitAmount)  AS Dr,
       SUM(CreditAmount) AS Cr
FROM dbo.v_journal_line_ext
WHERE FiscalYear = @Year
  AND Status = @Posted
  AND JournalType NOT IN (@Carry, @Transfer)
  AND (@Period >= 13 OR PeriodNo <= @Period)
GROUP BY AccountCode, DeptCode
HAVING SUM(DebitAmount) <> 0 OR SUM(CreditAmount) <> 0;`, {
        Year: header.fiscalYear, Posted: Codes.JnlPosted,
        Carry: Codes.JnlCarry, Transfer: Codes.JnlTransfer, Period: header.periodNo,
      });

      // 期首残高も足す (貸借対照表科目は前期からの繰越がある)
      const opening = await source.query(`
SELECT AccountCode, DeptCode, SUM(DebitAmount) AS Dr, SUM(CreditAmount) AS Cr
FROM dbo.t_opening_balance
WHERE FiscalYear = @Year
GROUP BY AccountCode, DeptCode;`, { Year: header.fiscalYear });

      // 連結科目ごとにまとめる
      const totals = new Map();

      const add = (accountCode, dept, dr, cr) => {
        let consolCode = map.get(String(accountCode).toUpperCase());
        if (!consolCode) {
          // 対応づけが無い科目は、同じコードの連結科目があればそれを使う
          if (!accounts.has(String(accountCode).toUpperCase())) return;
          consolCode = accountCode;
        }

        const key = JSON.stringify([consolCode, dept ?? '', accountCode]);
        const cur = totals.get(key) ?? { consolCode, dept, sourceCode: accountCode, dr: 0, cr: 0 };
        cur.dr += dr;
        cur.cr += cr;
        totals.set(key, cur);
      };

      for (const r of opening) add(text(r.AccountCode), str(r.DeptCode), num(r.Dr), num(r.Cr));
      for (const r of rows) add(text(r.AccountCode), str(r.DeptCode), num(r.Dr), num(r.Cr));

      return await this.db.transaction(async (tx) => {
        await tx.execute(
          'DELETE FROM dbo.t_consol_balance WHERE ConsolidationId = @Id AND CompanyCode = @Code;',
          { Id: consolidationId, Code: companyCode });

        let n = 0;
        let totalDr = 0;
        let totalCr = 0;

        for (const t of totals.values()) {
          if (t.dr === 0 && t.cr === 0) continue;

          const acc = accounts.get(t.consolCode.toUpperCase());
          const balance = acc
            ? (acc.isDebitNormal ? t.dr - t.cr : t.cr - t.dr)
            : t.dr - t.cr;

          await tx.execute(`
INSERT INTO dbo.t_consol_balance
 (ConsolidationId, CompanyCode, ConsolAccountCode, SourceAccountCode, DeptCode,
  DebitAmount, CreditAmount, Balance)
VALUES (@Id, @Code, @Consol, @Source, @Dept, @Dr, @Cr, @Bal);`, {
            Id: consolidationId, Code: companyCode, Consol: t.consolCode,
            Source: t.sourceCode, Dept: t.dept ?? null,
            Dr: t.dr, Cr: t.cr, Bal: balance,
          });

          n++;
          totalDr += t.dr;
          totalCr += t.cr;
        }

        await tx.execute(`
UPDATE dbo.t_consol_company
SET ImportStatus = @Status, ImportedAt = SYSDATETIME(), AccountCount = @N,
    TotalDebit = @Dr, TotalCredit = @Cr, ErrorMessage = NULL
WHERE ConsolidationId = @Id AND CompanyCode = @Code;`, {
          Id: consolidationId, Code: companyCode, Status: Codes.ImpDone,
          N: n, Dr: totalDr, Cr: totalCr,
        });

        return n;
      });
    } catch (e) {
      await this.#setImportStatus(consolidationId, companyCode, Codes.ImpFailed, e.message);
      throw e;
    }
  }

  async #setImportStatus(consolidationId, companyCode, status, error) {
    await this.db.execute(`
UPDATE dbo.t_consol_company SET ImportStatus = @Status, ErrorMessage = @Error
WHERE ConsolidationId = @Id AND CompanyCode = @Code;`, {
      Id: consolidationId, Code: companyCode, Status: status,
      Error: error ? String(error).slice(0, 500) : null,
    });
  }

  /** すべての会社の取込が終わったら、パッケージの状態を進める。 */
  async finishImport(actor, consolidationId) {
    const companies = await this.listConsolCompanies(consolidationId);
    const failed = companies.filter((c) => c.importStatus === Codes.ImpFailed).length;
    const done = companies.filter((c) => c.importStatus === Codes.ImpDone).length;

    if (done === 0) return;

    await this.db.execute(`
UPDATE dbo.t_consolidation
SET Status = CASE WHEN Status = @Draft THEN @Imported ELSE Status END,
    ImportedAt = SYSDATETIME(), UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE ConsolidationId = @Id;`, {
      Id: consolidationId, Draft: Codes.CnsDraft,
      Imported: Codes.CnsImported, User: actor.userId,
    });

    await this.audit.log(actor, 'CONSOLIDATION_IMPORT', 'CONSOLIDATION',
      String(consolidationId), `取込 ${done} 社 / 失敗 ${failed} 社`);
  }

  /*============================================================
   * 内部取引の照合
   *==========================================================*/

  /**
   * 1 社分の内部取引を抽出する。分散処理では、これが 1 シャードになる。
   *
   * 取引先マスタの GroupCompanyCode にグループ会社の印が付いている
   * 取引先との仕訳を集める。相手側の計上額との差は、あとで突き合わせる。
   */
  async extractIntercoFor(consolidationId, companyCode) {
    const header = await this.get(consolidationId);
    if (!header) throw new BusinessError('連結が見つかりません。');

    const company = await getCompany(companyCode);
    if (!company) throw new BusinessError(`会社 ${companyCode} がありません。`);

    const source = dbFor(company);
    const map = await this.buildMappingFor(companyCode);
    const accounts = await this.accountMap();

    const rows = await source.query(`
SELECT p.GroupCompanyCode AS Counter, e.AccountCode, e.AccountType, e.PlCategory,
       SUM(e.DebitAmount) AS Dr, SUM(e.CreditAmount) AS Cr
FROM dbo.v_journal_line_ext e
INNER JOIN dbo.m_partner p ON p.PartnerCode = e.PartnerCode
WHERE e.FiscalYear = @Year
  AND e.Status = @Posted
  AND e.JournalType NOT IN (@Carry, @Transfer)
  AND p.GroupCompanyCode IS NOT NULL
  AND (@Period >= 13 OR e.PeriodNo <= @Period)
GROUP BY p.GroupCompanyCode, e.AccountCode, e.AccountType, e.PlCategory
HAVING SUM(e.DebitAmount) <> 0 OR SUM(e.CreditAmount) <> 0;`, {
      Year: header.fiscalYear, Posted: Codes.JnlPosted,
      Carry: Codes.JnlCarry, Transfer: Codes.JnlTransfer, Period: header.periodNo,
    });

    return this.db.transaction(async (tx) => {
      await tx.execute(
        'DELETE FROM dbo.t_consol_interco WHERE ConsolidationId = @Id AND CompanyCode = @Code;',
        { Id: consolidationId, Code: companyCode });

      let n = 0;
      for (const r of rows) {
        const accountCode = text(r.AccountCode);
        const consolCode = map.get(accountCode.toUpperCase()) ?? accountCode;
        const acc = accounts.get(consolCode.toUpperCase());
        if (!acc) continue;

        // 関係会社株式は「内部債権」ではなく「投資」なので、ここでは拾わない。
        // 投資と資本の消去で別に処理する (両方で消すと二重消去になる)。
        if (consolCode === INVESTMENT_ACCOUNT) continue;

        const plCategory = str(r.PlCategory);
        const type = acc.accountType === 'REVENUE' && plCategory === 'NOI' && consolCode === '4830'
          ? Codes.IcDividend
          : (acc.accountType === 'REVENUE' || acc.accountType === 'EXPENSE')
            ? Codes.IcSales
            : Codes.IcReceivable;

        const dr = num(r.Dr);
        const cr = num(r.Cr);
        const amount = Math.abs(acc.isDebitNormal ? dr - cr : cr - dr);
        if (amount === 0) continue;

        await tx.execute(`
INSERT INTO dbo.t_consol_interco
 (ConsolidationId, CompanyCode, CounterCompanyCode, IntercoType, ConsolAccountCode, Amount)
VALUES (@Id, @Code, @Counter, @Type, @Consol, @Amount);`, {
          Id: consolidationId, Code: companyCode, Counter: text(r.Counter),
          Type: type, Consol: consolCode, Amount: amount,
        });
        n++;
      }
      return n;
    });
  }

  /**
   * 抽出した内部取引を、相手側の計上額と突き合わせる。
   * 売上と仕入、売掛金と買掛金のように、対になる科目の金額を比べる。
   */
  async matchInterco(consolidationId) {
    await this.db.execute(`
/* 自社が計上した金額に対して、相手会社が「自社を相手」として
   同じ種類で計上した金額を突き合わせる。 */
UPDATE a
SET CounterAmount = ISNULL(b.Amount, 0),
    Difference    = a.Amount - ISNULL(b.Amount, 0)
FROM dbo.t_consol_interco a
OUTER APPLY (
    SELECT SUM(x.Amount) AS Amount
    FROM dbo.t_consol_interco x
    WHERE x.ConsolidationId    = a.ConsolidationId
      AND x.CompanyCode        = a.CounterCompanyCode
      AND x.CounterCompanyCode = a.CompanyCode
      AND x.IntercoType        = a.IntercoType
) b
WHERE a.ConsolidationId = @Id;`, { Id: consolidationId });
  }

  async listInterco(consolidationId) {
    const rows = await this.db.query(`
SELECT i.IntercoId, i.ConsolidationId, i.CompanyCode, i.CounterCompanyCode, i.IntercoType,
       i.ConsolAccountCode, c.ConsolAccountName, i.Amount, i.CounterAmount, i.Difference,
       i.IsEliminated, i.Remarks
FROM dbo.t_consol_interco i
LEFT JOIN dbo.m_consol_account c ON c.ConsolAccountCode = i.ConsolAccountCode
WHERE i.ConsolidationId = @Id
ORDER BY i.IntercoType, i.CompanyCode, i.CounterCompanyCode, i.ConsolAccountCode;`,
      { Id: consolidationId });

    return rows.map((r) => {
      const intercoType = text(r.IntercoType);
      const difference = num(r.Difference);

      return {
        intercoId: int(r.IntercoId),
        consolidationId: int(r.ConsolidationId),
        companyCode: text(r.CompanyCode),
        counterCompanyCode: text(r.CounterCompanyCode),
        intercoType,
        typeName: Codes.IntercoTypeName(intercoType),
        consolAccountCode: text(r.ConsolAccountCode),
        consolAccountName: str(r.ConsolAccountName),
        amount: num(r.Amount),
        counterAmount: num(r.CounterAmount),
        difference,
        // 相手側と食い違っていて、消去する前に調べたほうがよい
        needsCheck: Math.abs(difference) >= 1,
        isEliminated: bool(r.IsEliminated),
        remarks: str(r.Remarks),
      };
    });
  }

  /*============================================================
   * 消去仕訳
   *==========================================================*/

  async listEliminations(consolidationId) {
    const rows = await this.db.query(`
SELECT ElimId, ConsolidationId, ElimNo, ElimType, Description, IsAuto,
       CompanyCodeA, CompanyCodeB, TotalDebit, TotalCredit, CreatedAt, CreatedByUserId
FROM dbo.t_consol_elimination WHERE ConsolidationId = @Id ORDER BY ElimNo;`,
      { Id: consolidationId });

    const list = rows.map((r) => {
      const elimType = text(r.ElimType);
      const totalDebit = num(r.TotalDebit);
      const totalCredit = num(r.TotalCredit);

      return {
        elimId: int(r.ElimId),
        consolidationId: int(r.ConsolidationId),
        elimNo: int(r.ElimNo),
        elimType,
        typeName: Codes.ElimTypeName(elimType),
        description: text(r.Description),
        isAuto: bool(r.IsAuto),
        companyCodeA: str(r.CompanyCodeA),
        companyCodeB: str(r.CompanyCodeB),
        totalDebit,
        totalCredit,
        isBalanced: totalDebit === totalCredit,
        createdAt: dateTime(r.CreatedAt),
        createdByUserId: int(r.CreatedByUserId),
        lines: [],
      };
    });

    if (list.length === 0) return list;

    const lines = await this.db.query(`
SELECT l.ElimLineId, l.ElimId, l.[LineNo], l.DrCr, l.ConsolAccountCode,
       c.ConsolAccountName, l.Amount, l.Description
FROM dbo.t_consol_elim_line l
INNER JOIN dbo.t_consol_elimination e ON e.ElimId = l.ElimId
LEFT JOIN dbo.m_consol_account c ON c.ConsolAccountCode = l.ConsolAccountCode
WHERE e.ConsolidationId = @Id
ORDER BY l.ElimId, l.[LineNo];`, { Id: consolidationId });

    const byElim = new Map();
    for (const r of lines) {
      const drCr = text(r.DrCr) || 'D';
      const isDebit = drCr === 'D';
      const amount = num(r.Amount);

      const line = {
        elimLineId: int(r.ElimLineId),
        elimId: int(r.ElimId),
        lineNo: int(r.LineNo),
        drCr,
        isDebit,
        drCrName: isDebit ? '借方' : '貸方',
        consolAccountCode: text(r.ConsolAccountCode),
        consolAccountName: str(r.ConsolAccountName),
        amount,
        debitAmount: isDebit ? amount : 0,
        creditAmount: isDebit ? 0 : amount,
        description: str(r.Description),
      };

      if (!byElim.has(line.elimId)) byElim.set(line.elimId, []);
      byElim.get(line.elimId).push(line);
    }

    for (const e of list) e.lines = byElim.get(e.elimId) ?? [];
    return list;
  }

  async saveElimination(actor, e) {
    requireAccounting(actor);

    const header = await this.get(e.consolidationId);
    if (!header) throw new BusinessError('連結が見つかりません。');
    if (!header.isEditable) throw new BusinessError('確定済みの連結は変更できません。');

    const lines = (e.lines ?? [])
      .map((l) => ({
        drCr: l.drCr === 'C' ? 'C' : 'D',
        consolAccountCode: String(l.consolAccountCode ?? '').trim(),
        amount: num(l.amount),
        description: l.description || null,
      }))
      .filter((l) => l.consolAccountCode && l.amount > 0);

    if (lines.length === 0) throw new BusinessError('明細を 1 行以上入力してください。');

    const totalDebit = lines.filter((l) => l.drCr === 'D').reduce((s, l) => s + l.amount, 0);
    const totalCredit = lines.filter((l) => l.drCr === 'C').reduce((s, l) => s + l.amount, 0);

    if (totalDebit !== totalCredit) {
      throw new BusinessError(
        `貸借が一致していません。借方 ${yen(totalDebit)} / 貸方 ${yen(totalCredit)}`);
    }

    await this.db.transaction(async (tx) => {
      let elimId = int(e.elimId);

      if (elimId > 0) {
        await tx.execute(`
UPDATE dbo.t_consol_elimination
SET ElimType = @Type, Description = @Desc, IsAuto = 0,
    CompanyCodeA = @A, CompanyCodeB = @B, TotalDebit = @Dr, TotalCredit = @Cr
WHERE ElimId = @Id;`, {
          Id: elimId, Type: e.elimType, Desc: e.description,
          A: e.companyCodeA || null, B: e.companyCodeB || null,
          Dr: totalDebit, Cr: totalCredit,
        });

        await tx.execute('DELETE FROM dbo.t_consol_elim_line WHERE ElimId = @Id;', { Id: elimId });
      } else {
        const no = int(await tx.scalar(`
SELECT ISNULL(MAX(ElimNo), 0) + 1 FROM dbo.t_consol_elimination WHERE ConsolidationId = @Id;`,
          { Id: e.consolidationId }));

        elimId = int(await tx.scalar(`
INSERT INTO dbo.t_consol_elimination
 (ConsolidationId, ElimNo, ElimType, Description, IsAuto, CompanyCodeA, CompanyCodeB,
  TotalDebit, TotalCredit, CreatedByUserId)
OUTPUT INSERTED.ElimId
VALUES (@Id, @No, @Type, @Desc, 0, @A, @B, @Dr, @Cr, @User);`, {
          Id: e.consolidationId, No: no, Type: e.elimType, Desc: e.description,
          A: e.companyCodeA || null, B: e.companyCodeB || null,
          Dr: totalDebit, Cr: totalCredit, User: actor.userId,
        }));
      }

      await insertLines(tx, elimId, lines);

      await tx.execute(`
UPDATE dbo.t_consolidation
SET Status = CASE WHEN Status = @Imported THEN @Eliminated ELSE Status END,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE ConsolidationId = @Id;`, {
        Id: e.consolidationId, Imported: Codes.CnsImported,
        Eliminated: Codes.CnsEliminated, User: actor.userId,
      });

      await auditTx(tx, actor, 'CONSOL_ELIM_SAVE', elimId,
        `${Codes.ElimTypeName(e.elimType)} ${e.description} ${yen(totalDebit)}`, 'CONSOL_ELIM');
    });

    return this.listEliminations(e.consolidationId);
  }

  async deleteElimination(actor, elimId) {
    requireAccounting(actor);

    await this.db.execute('DELETE FROM dbo.t_consol_elimination WHERE ElimId = @Id;', { Id: elimId });
    await this.audit.log(actor, 'CONSOL_ELIM_DELETE', 'CONSOL_ELIM', String(elimId), '消去仕訳を削除');
  }

  /**
   * 自動で作れる消去仕訳を作り直す。
   * 手で入れたもの (isAuto = false) には触らない。
   */
  async generateAutoEliminations(actor, consolidationId) {
    requireAccounting(actor);

    const header = await this.get(consolidationId);
    if (!header) throw new BusinessError('連結が見つかりません。');
    if (!header.isEditable) throw new BusinessError('確定済みの連結は変更できません。');
    if (header.status === Codes.CnsDraft) {
      throw new BusinessError('先に各社の残高を取り込んでください。');
    }

    await this.matchInterco(consolidationId);

    const interco = await this.listInterco(consolidationId);
    const balances = await this.listBalances(consolidationId);
    const accounts = await this.accountMap();
    const typeOf = (code) => accounts.get(String(code).toUpperCase())?.accountType;

    let made = 0;

    await this.db.execute(
      'DELETE FROM dbo.t_consol_elimination WHERE ConsolidationId = @Id AND IsAuto = 1;',
      { Id: consolidationId });

    /*--- 1. 内部売上高と内部仕入の消去 --------------------------
       A 社の売上 = B 社の仕入。同じ金額を両建てで消す。
       相手側の金額と差があるときは、小さいほうを消して差は残す
       (残った差は調べるべきものなので、勝手に消さない)。        */
    for (const i of interco.filter((x) => x.intercoType === Codes.IcSales
      && typeOf(x.consolAccountCode) === 'REVENUE')) {
      const amount = Math.min(i.amount, i.counterAmount === 0 ? i.amount : i.counterAmount);
      if (amount <= 0) continue;

      // 相手側の費用科目を探す (無ければ売上原価へ寄せる)
      const counterExpense = interco.find((x) => x.companyCode === i.counterCompanyCode
        && x.counterCompanyCode === i.companyCode
        && typeOf(x.consolAccountCode) === 'EXPENSE');

      const expenseCode = counterExpense?.consolAccountCode ?? COST_OF_SALES;
      if (!accounts.has(expenseCode.toUpperCase())) continue;

      made += await this.#addAuto(actor, consolidationId, Codes.ElimInterco,
        `内部売上の消去 ${i.companyCode} → ${i.counterCompanyCode}`,
        i.companyCode, i.counterCompanyCode, [
          { drCr: 'D', consolAccountCode: i.consolAccountCode, amount, description: '内部売上高の消去' },
          { drCr: 'C', consolAccountCode: expenseCode, amount, description: '内部仕入の消去' },
        ]);
    }

    /*--- 2. 内部債権債務の消去 ----------------------------------*/
    for (const i of interco.filter((x) => x.intercoType === Codes.IcReceivable
      && typeOf(x.consolAccountCode) === 'ASSET'
      && x.consolAccountCode !== INVESTMENT_ACCOUNT)) {
      const counterLiability = interco.find((x) => x.companyCode === i.counterCompanyCode
        && x.counterCompanyCode === i.companyCode
        && typeOf(x.consolAccountCode) === 'LIABILITY');

      if (!counterLiability) continue;

      const amount = Math.min(i.amount, counterLiability.amount);
      if (amount <= 0) continue;

      made += await this.#addAuto(actor, consolidationId, Codes.ElimReceivable,
        `内部債権債務の消去 ${i.companyCode} ⇔ ${i.counterCompanyCode}`,
        i.companyCode, i.counterCompanyCode, [
          {
            drCr: 'D', consolAccountCode: counterLiability.consolAccountCode,
            amount, description: '内部債務の消去',
          },
          { drCr: 'C', consolAccountCode: i.consolAccountCode, amount, description: '内部債権の消去' },
        ]);
    }

    /*--- 3. 受取配当金の消去 ------------------------------------*/
    for (const i of interco.filter((x) => x.intercoType === Codes.IcDividend && x.amount > 0)) {
      made += await this.#addAuto(actor, consolidationId, Codes.ElimDividend,
        `受取配当金の消去 ${i.companyCode} ← ${i.counterCompanyCode}`,
        i.companyCode, i.counterCompanyCode, [
          {
            drCr: 'D', consolAccountCode: i.consolAccountCode,
            amount: i.amount, description: '受取配当金の消去',
          },
          { drCr: 'C', consolAccountCode: '3310', amount: i.amount, description: '利益剰余金へ戻す' },
        ]);
    }

    /*--- 4. 投資と資本の消去 (のれん・非支配株主持分) -------------
       親会社の「関係会社株式」と、子会社の資本 (資本金 + 剰余金) を
       相殺する。持分を超える部分はのれん、持分に満たない部分は
       非支配株主持分として残す。                                 */
    const parentRow = header.companies.find((c) => c.isParent);
    const parent = parentRow ? await getCompany(parentRow.companyCode) : null;

    if (parentRow && parent) {
      for (const sub of header.companies.filter((c) => !c.isParent
        && c.consolidationScope === Codes.ConsolFull)) {
        // 投資額は、親会社の帳簿でその子会社を相手に計上した関係会社株式
        const investment = await this.getInvestmentIn(parent, sub.companyCode, header.fiscalYear);

        const subEquity = balances.filter((b) => b.companyCode === sub.companyCode
          && typeOf(b.consolAccountCode) === 'EQUITY');

        const equity = subEquity.reduce((s, b) => s + b.balance, 0);
        if (equity === 0 && investment === 0) continue;

        const ratio = sub.ownershipRatio / 100;
        const share = roundAway(equity * ratio);
        const minority = equity - share;

        // 投資額が入っていない場合は、持分相当額を投資額とみなす (のれんは 0 になる)
        const cost = investment > 0 ? investment : share;
        const goodwill = cost - share;

        const lines = [];

        // 子会社の資本を消す (借方)
        for (const b of subEquity.filter((x) => x.balance !== 0)) {
          lines.push({
            drCr: 'D', consolAccountCode: b.consolAccountCode,
            amount: Math.abs(b.balance), description: `${sub.companyName} の資本`,
          });
        }

        if (cost > 0) {
          lines.push({
            drCr: 'C', consolAccountCode: INVESTMENT_ACCOUNT,
            amount: cost, description: `${sub.companyName} への投資`,
          });
        }
        if (minority > 0) {
          lines.push({
            drCr: 'C', consolAccountCode: Codes.ConsolMinority,
            amount: minority, description: '非支配株主持分',
          });
        }
        if (goodwill > 0) {
          lines.push({
            drCr: 'D', consolAccountCode: Codes.ConsolGoodwill,
            amount: goodwill, description: 'のれん',
          });
        } else if (goodwill < 0) {
          lines.push({
            drCr: 'C', consolAccountCode: Codes.ConsolNegativeGoodwill,
            amount: -goodwill, description: '負ののれん発生益',
          });
        }

        const dr = lines.filter((l) => l.drCr === 'D').reduce((s, l) => s + l.amount, 0);
        const cr = lines.filter((l) => l.drCr === 'C').reduce((s, l) => s + l.amount, 0);
        if (lines.length === 0 || dr !== cr) continue;

        made += await this.#addAuto(actor, consolidationId, Codes.ElimCapital,
          `投資と資本の消去 ${sub.companyName} (持分 ${sub.ownershipRatio}%)`,
          parentRow.companyCode, sub.companyCode, lines);
      }
    }

    /*--- 5. 非支配株主に帰属する当期純利益 --------------------------
       子会社の当期純利益のうち、非支配株主の持分に相当する額を
       連結の当期純利益から振り替える。                            */
    for (const sub of header.companies.filter((c) => !c.isParent
      && c.consolidationScope === Codes.ConsolFull)) {
      if (sub.minorityRatio <= 0) continue;

      const subProfit = subsidiaryProfit(balances, typeOf, sub.companyCode);
      const minorityShare = roundAway(subProfit * sub.minorityRatio / 100);
      if (minorityShare === 0) continue;

      // 利益なら持分を増やし、損失なら持分を減らす
      made += minorityShare > 0
        ? await this.#addAuto(actor, consolidationId, Codes.ElimCapital,
          `非支配株主に帰属する当期純利益 ${sub.companyName} (${sub.minorityRatio}%)`,
          null, sub.companyCode, [
            {
              drCr: 'D', consolAccountCode: Codes.ConsolMinorityProfit,
              amount: minorityShare, description: '非支配株主に帰属する当期純利益',
            },
            {
              drCr: 'C', consolAccountCode: Codes.ConsolMinority,
              amount: minorityShare, description: '非支配株主持分の増加',
            },
          ])
        : await this.#addAuto(actor, consolidationId, Codes.ElimCapital,
          `非支配株主に帰属する当期純損失 ${sub.companyName} (${sub.minorityRatio}%)`,
          null, sub.companyCode, [
            {
              drCr: 'D', consolAccountCode: Codes.ConsolMinority,
              amount: -minorityShare, description: '非支配株主持分の減少',
            },
            {
              drCr: 'C', consolAccountCode: Codes.ConsolMinorityProfit,
              amount: -minorityShare, description: '非支配株主に帰属する当期純損失',
            },
          ]);
    }

    /*--- 6. のれんの償却 --------------------------------------------
       投資と資本の消去で出たのれんを、設定した年数で均等に償却する。 */
    const years = Number(await this.master.getConfig('CONSOL_GOODWILL_YEARS', '5')) || 5;

    if (years > 0) {
      const goodwill = (await this.listEliminations(consolidationId))
        .filter((e) => e.isAuto && e.elimType === Codes.ElimCapital)
        .flatMap((e) => e.lines)
        .filter((l) => l.consolAccountCode === Codes.ConsolGoodwill && l.isDebit)
        .reduce((s, l) => s + l.amount, 0);

      if (goodwill > 0) {
        const amortization = roundAway(goodwill / years);
        if (amortization > 0) {
          made += await this.#addAuto(actor, consolidationId, Codes.ElimCapital,
            `のれんの償却 (${years} 年均等)`, null, null, [
              {
                drCr: 'D', consolAccountCode: Codes.ConsolGoodwillAmort,
                amount: amortization, description: 'のれん償却額',
              },
              {
                drCr: 'C', consolAccountCode: Codes.ConsolGoodwill,
                amount: amortization, description: 'のれんの減少',
              },
            ]);
        }
      }
    }

    await this.db.execute(`
UPDATE dbo.t_consolidation
SET Status = CASE WHEN Status = @Imported THEN @Eliminated ELSE Status END,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE ConsolidationId = @Id;`, {
      Id: consolidationId, Imported: Codes.CnsImported,
      Eliminated: Codes.CnsEliminated, User: actor.userId,
    });

    await this.db.execute(
      'UPDATE dbo.t_consol_interco SET IsEliminated = 1 WHERE ConsolidationId = @Id;',
      { Id: consolidationId });

    await this.audit.log(actor, 'CONSOLIDATION_AUTO_ELIM', 'CONSOLIDATION',
      String(consolidationId), `自動消去 ${made} 件`);

    return { made, eliminations: await this.listEliminations(consolidationId) };
  }

  async #addAuto(actor, consolidationId, type, description, companyA, companyB, rawLines) {
    const lines = rawLines.filter((l) => l.amount > 0);
    if (lines.length === 0) return 0;

    const totalDebit = lines.filter((l) => l.drCr === 'D').reduce((s, l) => s + l.amount, 0);
    const totalCredit = lines.filter((l) => l.drCr === 'C').reduce((s, l) => s + l.amount, 0);
    if (totalDebit !== totalCredit) return 0;

    await this.db.transaction(async (tx) => {
      const no = int(await tx.scalar(`
SELECT ISNULL(MAX(ElimNo), 0) + 1 FROM dbo.t_consol_elimination WHERE ConsolidationId = @Id;`,
        { Id: consolidationId }));

      const elimId = int(await tx.scalar(`
INSERT INTO dbo.t_consol_elimination
 (ConsolidationId, ElimNo, ElimType, Description, IsAuto, CompanyCodeA, CompanyCodeB,
  TotalDebit, TotalCredit, CreatedByUserId)
OUTPUT INSERTED.ElimId
VALUES (@Id, @No, @Type, @Desc, 1, @A, @B, @Dr, @Cr, @User);`, {
        Id: consolidationId, No: no, Type: type, Desc: description,
        A: companyA ?? null, B: companyB ?? null,
        Dr: totalDebit, Cr: totalCredit, User: actor.userId,
      }));

      await insertLines(tx, elimId, lines);
    });

    return 1;
  }

  /**
   * 親会社が持っている、その子会社の株式の取得原価。
   *
   * 関係会社株式の残高のうち、取引先がその子会社であるものを集める。
   * 取引先マスタの GroupCompanyCode で子会社を見分ける。
   */
  async getInvestmentIn(parent, subsidiaryCode, fiscalYear) {
    const db = dbFor(parent);

    const v = await db.scalar(`
SELECT SUM(e.DebitAmount - e.CreditAmount) AS N
FROM dbo.v_journal_line_ext e
INNER JOIN dbo.m_partner p ON p.PartnerCode = e.PartnerCode
WHERE e.AccountCode = @Account
  AND e.Status = @Posted
  AND e.JournalType NOT IN (@Carry, @Transfer)
  AND e.FiscalYear <= @Year
  AND p.GroupCompanyCode = @Sub;`, {
      Account: INVESTMENT_ACCOUNT, Posted: Codes.JnlPosted,
      Carry: Codes.JnlCarry, Transfer: Codes.JnlTransfer,
      Year: int(fiscalYear), Sub: subsidiaryCode,
    });

    return v === null || v === undefined ? 0 : num(v);
  }

  /*============================================================
   * 精算表
   *==========================================================*/

  async listBalances(consolidationId) {
    const rows = await this.db.query(`
SELECT ConsolBalanceId, ConsolidationId, CompanyCode, ConsolAccountCode, SourceAccountCode,
       DeptCode, DebitAmount, CreditAmount, Balance
FROM dbo.t_consol_balance WHERE ConsolidationId = @Id;`, { Id: consolidationId });

    return rows.map((r) => ({
      consolBalanceId: int(r.ConsolBalanceId),
      consolidationId: int(r.ConsolidationId),
      companyCode: text(r.CompanyCode),
      consolAccountCode: text(r.ConsolAccountCode),
      sourceAccountCode: str(r.SourceAccountCode),
      deptCode: str(r.DeptCode),
      debitAmount: num(r.DebitAmount),
      creditAmount: num(r.CreditAmount),
      balance: num(r.Balance),
    }));
  }

  /**
   * 連結精算表を組む。
   * 個別合算 → 消去 → 連結 の並びで、連結科目ごとに 1 行。
   */
  async getWorksheet(consolidationId) {
    const accounts = await this.listAccounts();
    const balances = await this.listBalances(consolidationId);
    const elims = await this.listEliminations(consolidationId);

    const rows = new Map();
    for (const a of accounts) {
      rows.set(a.consolAccountCode.toUpperCase(), {
        consolAccountCode: a.consolAccountCode,
        consolAccountName: a.consolAccountName,
        statementType: a.statementType,
        accountType: a.accountType,
        sectionName: a.sectionName,
        normalBalance: a.normalBalance,
        displayOrder: a.displayOrder,
        byCompany: {},
        simple: 0,
        elimDebit: 0,
        elimCredit: 0,
      });
    }

    for (const b of balances) {
      const row = rows.get(b.consolAccountCode.toUpperCase());
      if (!row) continue;
      row.byCompany[b.companyCode] = (row.byCompany[b.companyCode] ?? 0) + b.balance;
      row.simple += b.balance;
    }

    for (const line of elims.flatMap((e) => e.lines)) {
      const row = rows.get(line.consolAccountCode.toUpperCase());
      if (!row) continue;
      if (line.isDebit) row.elimDebit += line.amount;
      else row.elimCredit += line.amount;
    }

    return [...rows.values()]
      .filter((r) => r.simple !== 0 || r.elimDebit !== 0 || r.elimCredit !== 0)
      .map(fillWorksheet)
      // BS を先に。
      // C# 版・Java 版と同じく不具合を修正: 文字列の降順 ("PL" > "BS") で並べていて PL が先に来ていた。
      // コメントどおり、貸借対照表 → 損益計算書の順にする
      .sort((a, b) => (a.statementType === 'BS' ? 0 : 1) - (b.statementType === 'BS' ? 0 : 1)
        || a.displayOrder - b.displayOrder
        || a.consolAccountCode.localeCompare(b.consolAccountCode));
  }

  /** 連結損益計算書の要約。 */
  async getProfitSummary(consolidationId) {
    const sheet = await this.getWorksheet(consolidationId);

    const s = {
      sales: 0, costOfSales: 0, sga: 0,
      nonOperatingIncome: 0, nonOperatingExpense: 0,
      extraordinaryIncome: 0, extraordinaryExpense: 0,
      incomeTax: 0, minorityProfit: 0,
    };

    const bucket = {
      売上高: 'sales',
      売上原価: 'costOfSales',
      '販売費及び一般管理費': 'sga',
      営業外収益: 'nonOperatingIncome',
      営業外費用: 'nonOperatingExpense',
      特別利益: 'extraordinaryIncome',
      特別損失: 'extraordinaryExpense',
    };

    for (const row of sheet.filter((r) => r.statementType === 'PL')) {
      const amount = row.consolidated;

      if (row.sectionName === '法人税等') {
        if (row.consolAccountCode === Codes.ConsolMinorityProfit) s.minorityProfit += amount;
        else s.incomeTax += amount;
        continue;
      }

      const key = bucket[row.sectionName];
      if (key) s[key] += amount;
    }

    const grossProfit = s.sales - s.costOfSales;
    const operatingProfit = grossProfit - s.sga;
    const ordinaryProfit = operatingProfit + s.nonOperatingIncome - s.nonOperatingExpense;
    const pretaxProfit = ordinaryProfit + s.extraordinaryIncome - s.extraordinaryExpense;
    const netProfit = pretaxProfit - s.incomeTax;

    return {
      ...s,
      grossProfit,
      operatingProfit,
      ordinaryProfit,
      pretaxProfit,
      netProfit,
      // 親会社株主に帰属する当期純利益
      parentNetProfit: netProfit - s.minorityProfit,
      grossMarginRate: s.sales === 0 ? 0 : Math.round(grossProfit * 1000 / s.sales) / 10,
      operatingMarginRate: s.sales === 0 ? 0 : Math.round(operatingProfit * 1000 / s.sales) / 10,
    };
  }

  /** 連結貸借対照表 / 損益計算書を、表示用の行の並びで返す。 */
  async getStatement(consolidationId, statementType) {
    const sheet = (await this.getWorksheet(consolidationId))
      .filter((r) => r.statementType === statementType);

    const sections = [];
    for (const row of sheet) {
      let section = sections.find((s) => s.name === row.sectionName);
      if (!section) {
        section = { name: row.sectionName, rows: [] };
        sections.push(section);
      }
      section.rows.push(row);
    }

    const result = [];
    for (const section of sections) {
      result.push({
        sectionName: section.name, consolAccountCode: '',
        consolAccountName: section.name, amount: 0, isSubtotal: true, indent: 0,
      });

      for (const row of [...section.rows].sort((a, b) => a.displayOrder - b.displayOrder)) {
        if (row.statementAmount === 0) continue;
        result.push({
          sectionName: section.name,
          consolAccountCode: row.consolAccountCode,
          consolAccountName: row.consolAccountName,
          amount: row.statementAmount,
          isSubtotal: false,
          indent: 1,
        });
      }

      result.push({
        sectionName: section.name,
        consolAccountCode: '',
        consolAccountName: `${section.name} 合計`,
        amount: section.rows.reduce((s, r) => s + r.statementAmount, 0),
        isSubtotal: true,
        indent: 0,
      });
    }

    return result;
  }
}

/*============================================================
 * 共通
 *==========================================================*/

const CONSOL_SELECT = `
SELECT ConsolidationId, ConsolNo, FiscalYear, PeriodNo, Title, BaseDate, Status,
       ImportedAt, FixedAt, FixedByUserId, Remarks, CreatedAt, CreatedByUserId,
       UpdatedAt, UpdatedByUserId, RowVer
FROM dbo.t_consolidation`;

function shapeConsol(r) {
  const status = text(r.Status);

  return {
    consolidationId: int(r.ConsolidationId),
    consolNo: text(r.ConsolNo),
    fiscalYear: int(r.FiscalYear),
    periodNo: int(r.PeriodNo),
    title: text(r.Title),
    baseDate: dateOnly(r.BaseDate),
    status,
    statusName: Codes.ConsolStatusName(status),
    isFixed: status === Codes.CnsFixed,
    isEditable: status !== Codes.CnsFixed,
    canEliminate: status === Codes.CnsImported || status === Codes.CnsEliminated,
    importedAt: dateTime(r.ImportedAt),
    fixedAt: dateTime(r.FixedAt),
    fixedByUserId: intOrNull(r.FixedByUserId),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
    companies: [],
  };
}

/** 精算表の 1 行に、消去の純額と財務諸表用の金額を入れる。 */
function fillWorksheet(row) {
  const isDebitNormal = row.normalBalance === 'D';

  // 消去の純額 (正常残高側を正とする)
  const elimNet = isDebitNormal
    ? row.elimDebit - row.elimCredit
    : row.elimCredit - row.elimDebit;

  const consolidated = row.simple + elimNet;

  /*
   * 財務諸表に載せるときは、資産と費用は借方を正、
   * 負債・純資産・収益は貸方を正とする。
   * 減価償却累計額のように区分と正常残高が逆の科目 (控除科目) は
   * 自動的にマイナスで出るため、区分ごとの合計をそのまま足せる。
   */
  const debitSide = row.accountType === 'ASSET' || row.accountType === 'EXPENSE';
  const sign = debitSide === isDebitNormal ? 1 : -1;

  return {
    ...row,
    elimNet,
    consolidated,
    statementAmount: consolidated * sign,
    simpleStatementAmount: row.simple * sign,
    isContraAccount: debitSide !== isDebitNormal,
  };
}

/** 取り込んだ残高から、その会社の当期純利益 (収益 − 費用) を求める。 */
function subsidiaryProfit(balances, typeOf, companyCode) {
  let revenue = 0;
  let expense = 0;

  for (const b of balances.filter((x) => x.companyCode === companyCode)) {
    const type = typeOf(b.consolAccountCode);
    if (type === 'REVENUE') revenue += b.balance;
    else if (type === 'EXPENSE') expense += b.balance;
  }

  return revenue - expense;
}

async function insertLines(tx, elimId, lines) {
  let lineNo = 0;
  for (const l of lines) {
    lineNo++;
    await tx.execute(`
INSERT INTO dbo.t_consol_elim_line (ElimId, [LineNo], DrCr, ConsolAccountCode, Amount, Description)
VALUES (@Id, @No, @DrCr, @Acc, @Amount, @Desc);`, {
      Id: elimId, No: lineNo, DrCr: l.drCr,
      Acc: l.consolAccountCode, Amount: l.amount, Desc: l.description ?? null,
    });
  }
}

function requireAccounting(actor) {
  if (!actor.isAccountingStaff) {
    throw new BusinessError('連結決算を操作する権限がありません。経理担当者に依頼してください。');
  }
}

async function auditTx(tx, actor, eventType, targetId, detail, targetType = 'CONSOLIDATION') {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, @TargetType, @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetType: targetType, TargetId: String(targetId),
    Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}
