/**
 * 経営事項審査。C# 版の KeishinService に対応する。
 *
 * 完成工事高は工事マスタから、技術職員数は技術職員名簿から集める。
 * 評点の計算式は m_keishin_score_rule に持たせてあり、告示が改正されても
 * 表の数値を入れ替えるだけで済む。
 *
 * ※ 出てくる評点は「試算」である。実際の申請に使う前に、
 *   換算表の数値が最新の告示と合っているかを必ず確かめること。
 */

import { bool, buf, dateOnly, dateTime, int, intOrNull, num, numOrNull, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { nextKeishinNo } from './numbering.js';

/** 総合評定値の重み。 P = 0.25 X1 + 0.15 X2 + 0.20 Y + 0.25 Z + 0.15 W */
export const WEIGHTS = [
  { key: 'X1', name: '完成工事高', weight: 0.25 },
  { key: 'X2', name: '自己資本額・利益額', weight: 0.15 },
  { key: 'Y', name: '経営状況', weight: 0.20 },
  { key: 'Z', name: '技術力', weight: 0.25 },
  { key: 'W', name: 'その他審査項目', weight: 0.15 },
];

const ENGINEER_SELECT = `
SELECT e.EngineerId, e.EmployeeCode, e.EngineerName, e.EngineerKana, e.BirthDate, e.HireDate,
       e.GradeCode, e.QualificationName, e.ConstTypeCode1, e.ConstTypeCode2,
       t1.ConstTypeName AS TypeName1, t2.ConstTypeName AS TypeName2,
       e.CpdUnits, e.IsRetired, e.Remarks, e.IsActive, e.RowVer
FROM dbo.m_engineer e
LEFT JOIN dbo.m_construction_type t1 ON t1.ConstTypeCode = e.ConstTypeCode1
LEFT JOIN dbo.m_construction_type t2 ON t2.ConstTypeCode = e.ConstTypeCode2`;

const KEISHIN_SELECT = `
SELECT KeishinId, KeishinNo, BaseDate, FiscalYear, Title, Status, AverageYears,
       TotalSales, ScoreX1, EquityAmount, AverageProfit, ScoreX2,
       AnalysisScoreA, ScoreY, AnalysisAgency, AnalysisDate,
       EngineerPoints, PrimeSales, ScoreZ, ScoreW,
       HasHealthInsurance, HasPensionInsurance, HasEmploymentInsurance, HasRetirementPlan,
       HasLegalWelfare, HasIso9001, HasIso14001, HasEcoAction21,
       YoungEngineerRate, ViolationCount, ScoreP, CalculatedAt, Remarks,
       CreatedAt, CreatedByUserId, UpdatedAt, UpdatedByUserId, RowVer
FROM dbo.t_keishin`;

function shapeEngineer(r) {
  const grade = text(r.GradeCode);
  const types = [str(r.ConstTypeCode1), str(r.ConstTypeCode2)].filter(Boolean);

  return {
    engineerId: int(r.EngineerId),
    employeeCode: str(r.EmployeeCode),
    engineerName: text(r.EngineerName),
    engineerKana: str(r.EngineerKana),
    birthDate: dateOnly(r.BirthDate),
    hireDate: dateOnly(r.HireDate),
    gradeCode: grade,
    gradeName: Codes.EngineerGradeName(grade),
    qualificationName: str(r.QualificationName),
    constTypeCode1: str(r.ConstTypeCode1),
    constTypeCode2: str(r.ConstTypeCode2),
    constTypeName1: str(r.TypeName1),
    constTypeName2: str(r.TypeName2),
    constTypes: types,
    cpdUnits: num(r.CpdUnits),
    isRetired: bool(r.IsRetired),
    remarks: str(r.Remarks),
    isActive: bool(r.IsActive),
    rowVer: buf(r.RowVer),
  };
}

function shapeKeishin(r) {
  const status = text(r.Status);
  const fiscalYear = int(r.FiscalYear);
  const averageYears = int(r.AverageYears) || 3;

  return {
    keishinId: int(r.KeishinId),
    keishinNo: text(r.KeishinNo),
    baseDate: dateOnly(r.BaseDate),
    fiscalYear,
    title: text(r.Title),
    status,
    statusName: Codes.KeishinStatusName(status),
    isEditable: status !== Codes.KsnSubmitted,
    averageYears,
    /** 直前 3 年の年度 (新しい順)。 */
    targetYears: [0, 1, 2].map((i) => fiscalYear - i),
    /** 平均に使う年度 (2 年平均か 3 年平均か)。 */
    averageTargetYears: Array.from({ length: averageYears }, (_, i) => fiscalYear - i),
    totalSales: num(r.TotalSales),
    scoreX1: num(r.ScoreX1),
    equityAmount: num(r.EquityAmount),
    averageProfit: num(r.AverageProfit),
    scoreX2: num(r.ScoreX2),
    analysisScoreA: num(r.AnalysisScoreA),
    scoreY: num(r.ScoreY),
    analysisAgency: str(r.AnalysisAgency),
    analysisDate: dateOnly(r.AnalysisDate),
    engineerPoints: num(r.EngineerPoints),
    primeSales: num(r.PrimeSales),
    scoreZ: num(r.ScoreZ),
    scoreW: num(r.ScoreW),
    hasHealthInsurance: bool(r.HasHealthInsurance),
    hasPensionInsurance: bool(r.HasPensionInsurance),
    hasEmploymentInsurance: bool(r.HasEmploymentInsurance),
    hasRetirementPlan: bool(r.HasRetirementPlan),
    hasLegalWelfare: bool(r.HasLegalWelfare),
    hasIso9001: bool(r.HasIso9001),
    hasIso14001: bool(r.HasIso14001),
    hasEcoAction21: bool(r.HasEcoAction21),
    youngEngineerRate: num(r.YoungEngineerRate),
    violationCount: int(r.ViolationCount),
    scoreP: num(r.ScoreP),
    calculatedAt: dateTime(r.CalculatedAt),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
    works: [],
    engineers: [],
  };
}

export class KeishinService {
  constructor(db, audit, master) {
    this.db = db;
    this.audit = audit;
    this.master = master;
  }

  /*============================================================
   * 許可業種
   *==========================================================*/

  async listConstructionTypes(licensedOnly = false) {
    const rows = await this.db.query(`
SELECT ConstTypeCode, ConstTypeName, ShortName, IsGeneral, IsLicensed, IsSpecific,
       LicenseNo, LicenseDate, DisplayOrder, IsActive
FROM dbo.m_construction_type
WHERE IsActive = 1 AND (@LicensedOnly = 0 OR IsLicensed = 1)
ORDER BY DisplayOrder;`, { LicensedOnly: licensedOnly ? 1 : 0 });

    return rows.map((r) => {
      const isLicensed = bool(r.IsLicensed);
      const isSpecific = bool(r.IsSpecific);
      return {
        constTypeCode: text(r.ConstTypeCode),
        constTypeName: text(r.ConstTypeName),
        shortName: text(r.ShortName),
        isGeneral: bool(r.IsGeneral),
        isLicensed,
        isSpecific,
        licenseNo: str(r.LicenseNo),
        licenseDate: dateOnly(r.LicenseDate),
        displayOrder: int(r.DisplayOrder),
        isActive: bool(r.IsActive),
        licenseText: !isLicensed ? '' : isSpecific ? '特定' : '一般',
        display: `${text(r.ConstTypeCode)} ${text(r.ConstTypeName)}`,
      };
    });
  }

  async saveConstructionType(actor, t) {
    await this.db.execute(`
UPDATE dbo.m_construction_type
SET IsLicensed = @Licensed, IsSpecific = @Specific, LicenseNo = @No, LicenseDate = @Date
WHERE ConstTypeCode = @Code;`, {
      Code: t.constTypeCode, Licensed: !!t.isLicensed, Specific: !!t.isSpecific,
      No: t.licenseNo || null, Date: t.licenseDate || null,
    });

    await this.audit.log(actor, 'KEISHIN_TYPE_SAVE', 'CONST_TYPE', t.constTypeCode,
      `${t.constTypeName} 許可=${!t.isLicensed ? '' : t.isSpecific ? '特定' : '一般'}`);
  }

  /*============================================================
   * 技術職員名簿
   *==========================================================*/

  async listEngineers(activeOnly = true) {
    const rows = await this.db.query(`${ENGINEER_SELECT}
WHERE (@ActiveOnly = 0 OR (e.IsActive = 1 AND e.IsRetired = 0))
ORDER BY e.EngineerName;`, { ActiveOnly: activeOnly ? 1 : 0 });
    return rows.map(shapeEngineer);
  }

  async getEngineer(id) {
    const row = await this.db.first(`${ENGINEER_SELECT} WHERE e.EngineerId = @Id;`, { Id: id });
    return row ? shapeEngineer(row) : null;
  }

  async saveEngineer(actor, e) {
    if (!String(e.engineerName ?? '').trim()) throw new BusinessError('氏名を入力してください。');
    if (e.constTypeCode1 && e.constTypeCode1 === e.constTypeCode2) {
      throw new BusinessError('評価対象の業種は、主と従で別の業種を指定してください。');
    }

    const p = {
      Id: e.engineerId ?? 0,
      Emp: e.employeeCode || null,
      Name: e.engineerName,
      Kana: e.engineerKana || null,
      Birth: e.birthDate || null,
      Hire: e.hireDate || null,
      Grade: e.gradeCode,
      Qual: e.qualificationName || null,
      T1: e.constTypeCode1 || null,
      T2: e.constTypeCode2 || null,
      Cpd: num(e.cpdUnits),
      Retired: !!e.isRetired,
      Remarks: e.remarks || null,
      Active: e.isActive !== false,
    };

    let id = e.engineerId ?? 0;

    if (id > 0) {
      await this.db.execute(`
UPDATE dbo.m_engineer
SET EmployeeCode = @Emp, EngineerName = @Name, EngineerKana = @Kana, BirthDate = @Birth,
    HireDate = @Hire, GradeCode = @Grade, QualificationName = @Qual,
    ConstTypeCode1 = @T1, ConstTypeCode2 = @T2, CpdUnits = @Cpd,
    IsRetired = @Retired, Remarks = @Remarks, IsActive = @Active, UpdatedAt = SYSDATETIME()
WHERE EngineerId = @Id;`, p);
    } else {
      id = int(await this.db.scalar(`
INSERT INTO dbo.m_engineer
 (EmployeeCode, EngineerName, EngineerKana, BirthDate, HireDate, GradeCode, QualificationName,
  ConstTypeCode1, ConstTypeCode2, CpdUnits, IsRetired, Remarks, IsActive)
OUTPUT INSERTED.EngineerId
VALUES (@Emp, @Name, @Kana, @Birth, @Hire, @Grade, @Qual, @T1, @T2, @Cpd, @Retired, @Remarks, @Active);`, p));
    }

    await this.audit.log(actor, 'ENGINEER_SAVE', 'ENGINEER', id,
      `${e.engineerName} ${Codes.EngineerGradeName(e.gradeCode)}`);
    return this.getEngineer(id);
  }

  async deleteEngineer(actor, id) {
    const used = int(await this.db.scalar(
      'SELECT COUNT(*) AS n FROM dbo.m_project WHERE ChiefEngineerId = @Id;', { Id: id }));
    if (used > 0) {
      throw new BusinessError(
        `この技術者は ${used} 件の工事に配置されています。削除ではなく退職の印を付けてください。`);
    }

    await this.db.execute('DELETE FROM dbo.m_engineer WHERE EngineerId = @Id;', { Id: id });
    await this.audit.log(actor, 'ENGINEER_DELETE', 'ENGINEER', id, '技術者を削除');
  }

  /*============================================================
   * 評点の換算表
   *==========================================================*/

  async listScoreRules(ruleType = null) {
    const rows = await this.db.query(`
SELECT ScoreRuleId, RuleType, RuleKey, LowerBound, UpperBound, Slope, Intercept,
       MinScore, MaxScore, Description, IsActive
FROM dbo.m_keishin_score_rule
WHERE IsActive = 1 AND (@Type IS NULL OR RuleType = @Type)
ORDER BY RuleType, RuleKey, LowerBound;`, { Type: ruleType || null });

    return rows.map((r) => {
      const description = str(r.Description);
      return {
        scoreRuleId: int(r.ScoreRuleId),
        ruleType: text(r.RuleType),
        ruleKey: str(r.RuleKey),
        lowerBound: num(r.LowerBound),
        upperBound: numOrNull(r.UpperBound),
        slope: num(r.Slope),
        intercept: num(r.Intercept),
        minScore: numOrNull(r.MinScore),
        maxScore: numOrNull(r.MaxScore),
        description,
        isActive: bool(r.IsActive),
        isProvisional: !!description && description.includes('仮置き'),
      };
    });
  }

  async saveScoreRule(actor, rule) {
    await this.db.execute(`
UPDATE dbo.m_keishin_score_rule
SET LowerBound = @Lo, UpperBound = @Hi, Slope = @Slope, Intercept = @Int,
    MinScore = @Min, MaxScore = @Max, Description = @Desc
WHERE ScoreRuleId = @Id;`, {
      Id: rule.scoreRuleId, Lo: rule.lowerBound, Hi: rule.upperBound ?? null,
      Slope: rule.slope, Int: rule.intercept,
      Min: rule.minScore ?? null, Max: rule.maxScore ?? null, Desc: rule.description || null,
    });

    await this.audit.log(actor, 'KEISHIN_RULE_SAVE', 'KEISHIN_RULE', rule.scoreRuleId,
      `${rule.ruleType} ${rule.description ?? ''}`);
  }

  /** 換算表のうち、告示の数値に入れ替えていないものの件数。 */
  async countProvisionalRules() {
    return int(await this.db.scalar(
      "SELECT COUNT(*) AS n FROM dbo.m_keishin_score_rule WHERE IsActive = 1 AND Description LIKE N'%仮置き%';"));
  }

  /*============================================================
   * 経審の申請
   *==========================================================*/

  async listKeishin() {
    const rows = await this.db.query(`${KEISHIN_SELECT} ORDER BY BaseDate DESC, KeishinId DESC;`);
    return rows.map(shapeKeishin);
  }

  async get(id) {
    const row = await this.db.first(`${KEISHIN_SELECT} WHERE KeishinId = @Id;`, { Id: id });
    if (!row) return null;

    const k = shapeKeishin(row);
    k.works = await this.listWorks(id);
    k.engineers = await this.listKeishinEngineers(id);
    return k;
  }

  async listWorks(keishinId) {
    const rows = await this.db.query(`
SELECT w.KeishinWorkId, w.KeishinId, w.ConstTypeCode, t.ConstTypeName, w.FiscalYear,
       w.PrimePublicAmount, w.PrimePrivateAmount, w.SubAmount, w.ProjectCount, w.IsManual
FROM dbo.t_keishin_work w
INNER JOIN dbo.m_construction_type t ON t.ConstTypeCode = w.ConstTypeCode
WHERE w.KeishinId = @Id
ORDER BY t.DisplayOrder, w.FiscalYear DESC;`, { Id: keishinId });

    return rows.map((r) => {
      const primePublicAmount = num(r.PrimePublicAmount);
      const primePrivateAmount = num(r.PrimePrivateAmount);
      const subAmount = num(r.SubAmount);
      const primeAmount = primePublicAmount + primePrivateAmount;

      return {
        keishinWorkId: int(r.KeishinWorkId),
        keishinId: int(r.KeishinId),
        constTypeCode: text(r.ConstTypeCode),
        constTypeName: str(r.ConstTypeName),
        fiscalYear: int(r.FiscalYear),
        primePublicAmount,
        primePrivateAmount,
        subAmount,
        primeAmount,
        totalAmount: primeAmount + subAmount,
        projectCount: int(r.ProjectCount),
        isManual: bool(r.IsManual),
      };
    });
  }

  async listKeishinEngineers(keishinId) {
    const rows = await this.db.query(`
SELECT e.KeishinEngineerId, e.KeishinId, e.ConstTypeCode, t.ConstTypeName,
       e.GradeCode, e.PersonCount, e.UnitPoint, e.TotalPoint
FROM dbo.t_keishin_engineer e
INNER JOIN dbo.m_construction_type t ON t.ConstTypeCode = e.ConstTypeCode
WHERE e.KeishinId = @Id
ORDER BY t.DisplayOrder, e.GradeCode;`, { Id: keishinId });

    return rows.map((r) => {
      const grade = text(r.GradeCode);
      return {
        keishinEngineerId: int(r.KeishinEngineerId),
        keishinId: int(r.KeishinId),
        constTypeCode: text(r.ConstTypeCode),
        constTypeName: str(r.ConstTypeName),
        gradeCode: grade,
        gradeName: Codes.EngineerGradeName(grade),
        personCount: int(r.PersonCount),
        unitPoint: num(r.UnitPoint),
        totalPoint: num(r.TotalPoint),
      };
    });
  }

  async create(actor, fiscalYear, baseDate, title) {
    const id = await this.db.transaction(async (tx) => {
      const no = await nextKeishinNo(tx, baseDate);

      const keishinId = int(await tx.scalar(`
INSERT INTO dbo.t_keishin (KeishinNo, BaseDate, FiscalYear, Title, Status, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.KeishinId
VALUES (@No, @Date, @Year, @Title, @Status, @User, @User);`, {
        No: no, Date: baseDate, Year: fiscalYear,
        Title: title, Status: Codes.KsnDraft, User: actor.userId,
      }));

      await auditTx(tx, actor, 'KEISHIN_CREATED', keishinId, `${no} ${title}`);
      return keishinId;
    });

    return this.get(id);
  }

  async delete(actor, id) {
    const k = await this.get(id);
    if (!k) throw new BusinessError('経審が見つかりません。');
    if (k.status === Codes.KsnSubmitted) throw new BusinessError('提出済みの経審は削除できません。');

    await this.db.execute('DELETE FROM dbo.t_keishin WHERE KeishinId = @Id;', { Id: id });
    await this.audit.log(actor, 'KEISHIN_DELETED', 'KEISHIN', id, k.keishinNo);
  }

  async save(actor, k) {
    if (k.status === Codes.KsnSubmitted) throw new BusinessError('提出済みの経審は変更できません。');

    await this.db.execute(`
UPDATE dbo.t_keishin
SET Title = @Title, BaseDate = @Date, FiscalYear = @Year, AverageYears = @Avg,
    EquityAmount = @Equity, AverageProfit = @Profit,
    AnalysisScoreA = @A, AnalysisAgency = @Agency, AnalysisDate = @AnalysisDate,
    HasHealthInsurance = @W1, HasPensionInsurance = @W2, HasEmploymentInsurance = @W3,
    HasRetirementPlan = @W4, HasLegalWelfare = @W5, HasIso9001 = @W6,
    HasIso14001 = @W7, HasEcoAction21 = @W8, ViolationCount = @W10,
    Remarks = @Remarks, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE KeishinId = @Id;`, {
      Id: k.keishinId, Title: k.title, Date: k.baseDate,
      Year: k.fiscalYear, Avg: k.averageYears,
      Equity: k.equityAmount, Profit: k.averageProfit,
      A: k.analysisScoreA, Agency: k.analysisAgency || null, AnalysisDate: k.analysisDate || null,
      W1: !!k.hasHealthInsurance, W2: !!k.hasPensionInsurance,
      W3: !!k.hasEmploymentInsurance, W4: !!k.hasRetirementPlan,
      W5: !!k.hasLegalWelfare, W6: !!k.hasIso9001,
      W7: !!k.hasIso14001, W8: !!k.hasEcoAction21, W10: int(k.violationCount),
      Remarks: k.remarks || null, User: actor.userId,
    });

    await this.audit.log(actor, 'KEISHIN_SAVED', 'KEISHIN', k.keishinId, k.title);
    return this.get(k.keishinId);
  }

  async submit(actor, id) {
    const k = await this.get(id);
    if (!k) throw new BusinessError('経審が見つかりません。');
    if (k.status === Codes.KsnDraft) throw new BusinessError('先に評点を試算してください。');

    await this.db.execute(`
UPDATE dbo.t_keishin SET Status = @Status, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE KeishinId = @Id;`, { Id: id, Status: Codes.KsnSubmitted, User: actor.userId });

    await this.audit.log(actor, 'KEISHIN_SUBMITTED', 'KEISHIN', id, k.keishinNo);
    return this.get(id);
  }

  /*============================================================
   * 完成工事高の集計
   *==========================================================*/

  /**
   * 工事マスタから、業種別・年度別の完成工事高を集計して取り込む。
   *
   * 対象は「完成した工事」で、経審の対象に印が付いているもの。
   * JV の工事は自社の出資比率をかけた額を計上する。
   * 手で直した行 (IsManual) は上書きしない。
   */
  async collectWorks(actor, keishinId) {
    const k = await this.get(keishinId);
    if (!k) throw new BusinessError('経審が見つかりません。');
    if (!k.isEditable) throw new BusinessError('提出済みの経審は変更できません。');

    const rows = await this.db.query(`
SELECT p.ConstTypeCode,
       p.CompletionFiscalYear AS Y,
       p.OrderType, p.IsPublicWork,
       SUM(p.ContractAmount * (CASE WHEN p.IsJv = 1 THEN p.JvShareRate ELSE 100 END) / 100.0) AS Amount,
       COUNT(*) AS Cnt
FROM dbo.m_project p
WHERE p.IsKeishinTarget = 1
  AND p.ConstTypeCode IS NOT NULL
  AND p.CompletionFiscalYear IS NOT NULL
  AND p.Status IN (N'DONE', N'CLOSED')
  AND p.CompletionFiscalYear IN (SELECT CAST(value AS INT) FROM STRING_SPLIT(@Years, ','))
GROUP BY p.ConstTypeCode, p.CompletionFiscalYear, p.OrderType, p.IsPublicWork;`,
      { Years: k.targetYears.join(',') });

    const manual = new Set(k.works.filter((w) => w.isManual).map((w) => `${w.constTypeCode}|${w.fiscalYear}`));

    const count = await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM dbo.t_keishin_work WHERE KeishinId = @Id AND IsManual = 0;',
        { Id: keishinId });

      const agg = new Map();

      for (const r of rows) {
        const type = text(r.ConstTypeCode);
        const year = int(r.Y);
        const key = `${type}|${year}`;
        if (manual.has(key)) continue;

        if (!agg.has(key)) {
          agg.set(key, {
            constTypeCode: type, fiscalYear: year,
            primePublicAmount: 0, primePrivateAmount: 0, subAmount: 0, projectCount: 0,
          });
        }

        const w = agg.get(key);
        const amount = num(r.Amount);

        if (text(r.OrderType) === Codes.OrderPrime) {
          if (bool(r.IsPublicWork)) w.primePublicAmount += amount;
          else w.primePrivateAmount += amount;
        } else {
          w.subAmount += amount;
        }
        w.projectCount += int(r.Cnt);
      }

      for (const w of agg.values()) {
        await tx.execute(`
INSERT INTO dbo.t_keishin_work
 (KeishinId, ConstTypeCode, FiscalYear, PrimePublicAmount, PrimePrivateAmount, SubAmount, ProjectCount, IsManual)
VALUES (@Id, @Type, @Year, @Pub, @Pri, @Sub, @Cnt, 0);`, {
          Id: keishinId, Type: w.constTypeCode, Year: w.fiscalYear,
          Pub: roundAway(w.primePublicAmount), Pri: roundAway(w.primePrivateAmount),
          Sub: roundAway(w.subAmount), Cnt: w.projectCount,
        });
      }

      await auditTx(tx, actor, 'KEISHIN_WORKS_COLLECTED', keishinId,
        `完成工事高を ${agg.size} 件集計`);
      return agg.size;
    });

    return { count, keishin: await this.get(keishinId) };
  }

  async saveWork(actor, w) {
    await this.db.execute(`
MERGE dbo.t_keishin_work WITH (HOLDLOCK) AS t
USING (SELECT @Id AS KeishinId, @Type AS ConstTypeCode, @Year AS FiscalYear) AS s
    ON t.KeishinId = s.KeishinId AND t.ConstTypeCode = s.ConstTypeCode AND t.FiscalYear = s.FiscalYear
WHEN MATCHED THEN UPDATE SET
    PrimePublicAmount = @Pub, PrimePrivateAmount = @Pri, SubAmount = @Sub, IsManual = 1
WHEN NOT MATCHED THEN INSERT
    (KeishinId, ConstTypeCode, FiscalYear, PrimePublicAmount, PrimePrivateAmount, SubAmount, IsManual)
    VALUES (@Id, @Type, @Year, @Pub, @Pri, @Sub, 1);`, {
      Id: w.keishinId, Type: w.constTypeCode, Year: w.fiscalYear,
      Pub: num(w.primePublicAmount), Pri: num(w.primePrivateAmount), Sub: num(w.subAmount),
    });

    await this.audit.log(actor, 'KEISHIN_WORK_SAVED', 'KEISHIN', w.keishinId,
      `${w.constTypeCode} ${w.fiscalYear}年度 を手入力`);
  }

  /** 技術職員名簿から、業種別・区分別の人数と点数を集計する。 */
  async collectEngineers(actor, keishinId) {
    const k = await this.get(keishinId);
    if (!k) throw new BusinessError('経審が見つかりません。');
    if (!k.isEditable) throw new BusinessError('提出済みの経審は変更できません。');

    const rules = await this.listScoreRules(Codes.RuleEngineer);
    const engineers = (await this.listEngineers()).filter((e) => isEligibleAt(e, k.baseDate));

    const agg = new Map();
    for (const e of engineers) {
      for (const type of e.constTypes) {
        const key = `${type}|${e.gradeCode}`;
        agg.set(key, (agg.get(key) ?? 0) + 1);
      }
    }

    const count = await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM dbo.t_keishin_engineer WHERE KeishinId = @Id;', { Id: keishinId });

      for (const [key, personCount] of agg) {
        const [type, grade] = key.split('|');
        const unit = rules.find((r) => r.ruleKey === grade)?.intercept ?? 1;

        await tx.execute(`
INSERT INTO dbo.t_keishin_engineer (KeishinId, ConstTypeCode, GradeCode, PersonCount, UnitPoint, TotalPoint)
VALUES (@Id, @Type, @Grade, @Cnt, @Unit, @Total);`, {
          Id: keishinId, Type: type, Grade: grade,
          Cnt: personCount, Unit: unit, Total: unit * personCount,
        });
      }

      // 若年技術者の比率も一緒に入れておく
      const young = engineers.filter((e) => isYoungAt(e, k.baseDate)).length;
      const rate = engineers.length === 0 ? 0 : round4(young * 100 / engineers.length);

      await tx.execute('UPDATE dbo.t_keishin SET YoungEngineerRate = @Rate WHERE KeishinId = @Id;',
        { Id: keishinId, Rate: rate });

      await auditTx(tx, actor, 'KEISHIN_ENGINEERS_COLLECTED', keishinId,
        `技術職員 ${engineers.length} 名 / 区分 ${agg.size} 件`);
      return agg.size;
    });

    return { count, keishin: await this.get(keishinId) };
  }

  /*============================================================
   * 評点の計算
   *==========================================================*/

  /**
   * X1 / X2 / Y / Z / W から総合評定値 P を求める。
   *   P = 0.25 X1 + 0.15 X2 + 0.20 Y + 0.25 Z + 0.15 W
   * 金額は千円単位で換算表に当てる。
   */
  async calculate(actor, keishinId) {
    const k = await this.get(keishinId);
    if (!k) throw new BusinessError('経審が見つかりません。');
    if (!k.isEditable) throw new BusinessError('提出済みの経審は変更できません。');

    const rules = await this.listScoreRules();
    const notes = [];

    /*--- X1 : 完成工事高 (平均) ---*/
    const avgYears = new Set(k.averageTargetYears);
    const target = k.works.filter((w) => avgYears.has(w.fiscalYear));
    const years = Math.max(1, k.averageYears);
    const totalSales = target.reduce((s, w) => s + w.totalAmount, 0) / years;
    const primeSales = target.reduce((s, w) => s + w.primeAmount, 0) / years;

    const x1 = applyRule(rules, Codes.RuleX1Sales, toThousand(totalSales));

    /*--- X2 : 自己資本額と平均利益額 ---*/
    const x2Capital = applyRule(rules, Codes.RuleX2Capital, toThousand(k.equityAmount));
    const x2Profit = applyRule(rules, Codes.RuleX2Profit, toThousand(k.averageProfit));
    const x2 = roundAway((x2Capital + x2Profit) / 2);

    /*--- Y : 経営状況分析 ---*/
    const y = applyRule(rules, Codes.RuleYScore, k.analysisScoreA);
    if (k.analysisScoreA === 0) {
      notes.push('経営状況分析の A 点が入っていません。登録経営状況分析機関の通知書の値を入れてください。');
    }

    /*--- Z : 技術力 ---*/
    const engineerPoints = k.engineers.reduce((s, e) => s + e.totalPoint, 0);
    const zEngineer = applyRule(rules, Codes.RuleZEngineer, engineerPoints);
    const zSales = applyRule(rules, Codes.RuleZSales, toThousand(primeSales));
    const z = roundAway(zEngineer * 0.8 + zSales * 0.2);

    /*--- W : その他審査項目 ---*/
    const item = (key) => rules.find(
      (r) => r.ruleType === Codes.RuleWItem && r.ruleKey === key)?.intercept ?? 0;

    let w = 0;
    if (!k.hasHealthInsurance) w += item('HEALTH');
    if (!k.hasPensionInsurance) w += item('PENSION');
    if (!k.hasEmploymentInsurance) w += item('EMPLOYMENT');
    if (k.hasRetirementPlan) w += item('RETIREMENT');
    if (k.hasLegalWelfare) w += item('WELFARE');
    if (k.hasIso9001) w += item('ISO9001');
    if (k.hasIso14001) w += item('ISO14001');
    if (k.hasEcoAction21) w += item('ECOACTION');
    if (k.youngEngineerRate >= 15) w += item('YOUNG');
    if (k.violationCount > 0) w += item('VIOLATION') * k.violationCount;

    const scale = item('SCALE');
    const scoreW = roundAway(w * (scale === 0 ? 1 : scale));

    /*--- P : 総合評定値 ---*/
    const p = roundAway(0.25 * x1 + 0.15 * x2 + 0.20 * y + 0.25 * z + 0.15 * scoreW);

    const provisional = await this.countProvisionalRules();
    if (provisional > 0) {
      notes.push(`評点の換算表に、告示の数値へ入れ替えていない行が ${provisional} 件あります。`
        + 'この試算はそのまま申請には使えません。');
    }

    await this.db.execute(`
UPDATE dbo.t_keishin
SET TotalSales = @Sales, ScoreX1 = @X1, ScoreX2 = @X2, ScoreY = @Y,
    EngineerPoints = @EP, PrimeSales = @PS, ScoreZ = @Z, ScoreW = @W, ScoreP = @P,
    Status = @Status, CalculatedAt = SYSDATETIME(), UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE KeishinId = @Id;`, {
      Id: keishinId, Sales: roundAway(totalSales),
      X1: x1, X2: x2, Y: y,
      EP: engineerPoints, PS: roundAway(primeSales),
      Z: z, W: scoreW, P: p,
      Status: Codes.KsnCalculated, User: actor.userId,
    });

    await this.audit.log(actor, 'KEISHIN_CALCULATED', 'KEISHIN', keishinId,
      `P=${p} (X1=${x1} X2=${x2} Y=${y} Z=${z} W=${scoreW})`);

    return {
      breakdown: { x1, x2, y, z, w: scoreW, p, notes, weights: WEIGHTS },
      keishin: await this.get(keishinId),
    };
  }

  /*============================================================
   * 帳票
   *==========================================================*/

  /** 工事経歴書 (様式第二号) の元になる工事の一覧。 */
  async getProjectHistory(fiscalYear, constTypeCode = null) {
    const rows = await this.db.query(`
SELECT p.ProjectCode, p.ProjectName, pt.PartnerName, p.ConstTypeCode, ct.ConstTypeName,
       p.OrderType, p.IsPublicWork, p.IsJv, p.SiteAddress, p.StartDate, p.ActualEndDate,
       p.ContractAmount * (CASE WHEN p.IsJv = 1 THEN p.JvShareRate ELSE 100 END) / 100.0 AS Amount,
       p.CompletionFiscalYear, e.EngineerName, p.EngineerRole
FROM dbo.m_project p
LEFT JOIN dbo.m_partner pt ON pt.PartnerCode = p.PartnerCode
LEFT JOIN dbo.m_construction_type ct ON ct.ConstTypeCode = p.ConstTypeCode
LEFT JOIN dbo.m_engineer e ON e.EngineerId = p.ChiefEngineerId
WHERE p.IsKeishinTarget = 1
  AND p.Status IN (N'DONE', N'CLOSED')
  AND (@Year = 0 OR p.CompletionFiscalYear = @Year)
  AND (@Type IS NULL OR p.ConstTypeCode = @Type)
ORDER BY p.ContractAmount DESC;`, {
      Year: fiscalYear ?? 0, Type: constTypeCode || null,
    });

    return rows.map((r) => {
      const orderType = text(r.OrderType);
      return {
        projectCode: text(r.ProjectCode),
        projectName: text(r.ProjectName),
        partnerName: str(r.PartnerName),
        constTypeCode: str(r.ConstTypeCode),
        constTypeName: str(r.ConstTypeName),
        orderType,
        orderTypeName: Codes.OrderTypeName(orderType),
        isPublicWork: bool(r.IsPublicWork),
        isJv: bool(r.IsJv),
        siteAddress: str(r.SiteAddress),
        startDate: dateOnly(r.StartDate),
        actualEndDate: dateOnly(r.ActualEndDate),
        contractAmount: num(r.Amount),
        completionFiscalYear: intOrNull(r.CompletionFiscalYear),
        chiefEngineerName: str(r.EngineerName),
        engineerRole: str(r.EngineerRole),
      };
    });
  }
}

/*============================================================
 * 計算の補助
 *==========================================================*/

/** 区分ごとの一次式を当てはめる。該当がなければ 0。 */
function applyRule(rules, ruleType, value, key = null) {
  const candidates = rules.filter((r) => r.ruleType === ruleType && (key === null || r.ruleKey === key));

  let band = candidates.find((r) => contains(r, value));
  // 上限を超えている場合は最後の区分を使う
  if (!band) band = [...candidates].sort((a, b) => b.lowerBound - a.lowerBound)[0];

  return band ? applyBand(band, value) : 0;
}

function contains(rule, value) {
  return value >= rule.lowerBound && (rule.upperBound === null || value < rule.upperBound);
}

function applyBand(rule, value) {
  let score = rule.slope * value + rule.intercept;
  if (rule.minScore !== null && score < rule.minScore) score = rule.minScore;
  if (rule.maxScore !== null && score > rule.maxScore) score = rule.maxScore;
  return roundAway(score);
}

function ageAt(engineer, date) {
  if (!engineer.birthDate) return null;
  const b = new Date(`${engineer.birthDate}T00:00:00`);
  const d = new Date(`${date}T00:00:00`);

  let age = d.getFullYear() - b.getFullYear();
  const anniversary = new Date(b.getFullYear() + age, b.getMonth(), b.getDate());
  if (d < anniversary) age--;
  return age;
}

/** 35 歳未満を若年技術者とする。 */
function isYoungAt(engineer, baseDate) {
  const age = ageAt(engineer, baseDate);
  return age !== null && age < 35;
}

/** 審査基準日に評価の対象になるか。在籍が 6 か月を超えていることが要件。 */
function isEligibleAt(engineer, baseDate) {
  if (engineer.isRetired || !engineer.isActive) return false;
  if (!engineer.hireDate) return true;

  const h = new Date(`${engineer.hireDate}T00:00:00`);
  h.setMonth(h.getMonth() + 6);
  return h <= new Date(`${baseDate}T00:00:00`);
}

function toThousand(yenValue) {
  return roundAway(Number(yenValue ?? 0) / 1000);
}

async function auditTx(tx, actor, eventType, keishinId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'KEISHIN', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(keishinId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

function roundAway(v) {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

function round4(v) {
  return Math.round(v * 10000) / 10000;
}
