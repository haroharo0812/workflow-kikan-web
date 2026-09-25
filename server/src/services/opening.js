/**
 * 導入開始前の残高登録。C# 版の OpeningService に対応する。
 *
 * 前のシステムから移ってくるときに、使い始める日の朝の残高を入れる。
 *
 *   科目 × 部門の残高 ── 補助明細 ┬ 売掛金 (取引先別)
 *                                  ├ 買掛金 (取引先別)
 *                                  ├ 在庫   (品目別)
 *                                  ├ 手形・でんさい (証書別)
 *                                  ├ 工事   (実行予算・累計原価・出来高)
 *                                  └ 製造ロット (材料費・労務費・経費)
 *
 * 確定すると
 *   ・科目 × 部門の残高を t_opening_balance へ入れる (試算表がここを読む)
 *   ・在庫の明細を t_inventory / t_store_stock へ反映する
 * 確定する前に、補助明細の合計と科目残高が合っているかを検算する。
 */

import { dateOnly, dateTime, int, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { nextNo } from './numbering.js';

function rate(part, whole, digits = 1) {
  if (!whole) return 0;
  const f = 10 ** digits;
  return Math.round((part * 100 * f) / whole) / f;
}

function round2(v) {
  return v < 0 ? -Math.round(-v * 100) / 100 : Math.round(v * 100) / 100;
}

function round4(v) {
  return v < 0 ? -Math.round(-v * 10000) / 10000 : Math.round(v * 10000) / 10000;
}

const BATCH_SELECT = `
SELECT b.OpeningId, b.OpeningNo, b.Title, b.FiscalYear, b.OpeningDate, b.Status,
       b.FixedAt, uf.UserName AS FixedByName, b.Remarks, b.CreatedAt, uc.UserName AS CreatedByName
FROM dbo.t_opening_batch b
LEFT JOIN dbo.m_user uf ON uf.UserId = b.FixedByUserId
LEFT JOIN dbo.m_user uc ON uc.UserId = b.CreatedByUserId`;

function shapeBatch(r) {
  const status = text(r.Status);
  return {
    openingId: int(r.OpeningId),
    openingNo: text(r.OpeningNo),
    title: text(r.Title),
    fiscalYear: int(r.FiscalYear),
    openingDate: dateOnly(r.OpeningDate),
    status,
    statusName: Codes.OpeningStatusName(status),
    isEditable: status === Codes.OpeningDraft,
    fixedAt: dateTime(r.FixedAt),
    fixedByName: str(r.FixedByName),
    remarks: str(r.Remarks),
    createdAt: dateTime(r.CreatedAt),
    createdByName: str(r.CreatedByName),
  };
}

export class OpeningService {
  constructor(db, audit) {
    this.db = db;
    this.audit = audit;
  }

  /*--- 設定 ---*/

  async config(key, fallback) {
    const v = await this.db.scalar(
      'SELECT ConfigValue FROM dbo.m_system_config WHERE ConfigKey = @Key;', { Key: key });
    const s = String(v ?? '').trim();
    return s.length > 0 ? s : fallback;
  }

  /** 科目残高と補助明細の差として許す金額。 */
  async tolerance() {
    const v = Number(await this.config(Codes.CfgOpeningTolerance, '0'));
    return Number.isFinite(v) ? Math.abs(v) : 0;
  }

  /** 合わないときに確定を止めるか。 */
  async strict() {
    return (await this.config(Codes.CfgOpeningStrict, '1')) === '1';
  }

  /*============================================================
   * 登録のまとまり
   *==========================================================*/

  async listBatches() {
    const rows = await this.db.query(`${BATCH_SELECT}
ORDER BY b.FiscalYear DESC, b.OpeningId DESC;`);
    return rows.map(shapeBatch);
  }

  async getBatch(openingId) {
    const rows = await this.db.query(`${BATCH_SELECT} WHERE b.OpeningId = @Id;`, { Id: openingId });
    return rows.length > 0 ? shapeBatch(rows[0]) : null;
  }

  async createBatch(actor, fiscalYear, openingDate, title, remarks = null) {
    if (![Codes.RoleAccounting, Codes.RoleAdmin].includes(actor.roleCode)) {
      throw new BusinessError('導入残高を登録できるのは経理またはシステム管理者です。');
    }
    if (!String(title ?? '').trim()) throw new BusinessError('名称を入力してください。');
    if (!(fiscalYear >= 1900 && fiscalYear <= 2999)) throw new BusinessError('年度を正しく入力してください。');

    const fixedCount = Number(await this.db.scalar(
      'SELECT COUNT(*) FROM dbo.t_opening_batch WHERE FiscalYear = @Year AND Status = @Fixed;',
      { Year: fiscalYear, Fixed: Codes.OpeningFixed }));

    // 同じ年度で確定したものが 2 つあると、どちらが期首残高か決まらない
    if (fixedCount > 0) throw new BusinessError(`${fiscalYear} 年度の導入残高は既に確定しています。`);

    return this.db.transaction(async (tx) => {
      const no = await nextNo(tx, 'OPN', openingDate);
      const id = Number(await tx.scalar(`
INSERT INTO dbo.t_opening_batch
 (OpeningNo, Title, FiscalYear, OpeningDate, Status, Remarks, CreatedByUserId)
OUTPUT INSERTED.OpeningId
VALUES (@No, @Title, @Year, @Date, @Status, @Remarks, @User);`, {
        No: no, Title: String(title).trim(), Year: fiscalYear, Date: openingDate,
        Status: Codes.OpeningDraft, Remarks: remarks || null, User: actor.userId,
      }));

      await auditTx(tx, actor, 'OPENING_CREATED', String(id),
        `${no} ${title} (${fiscalYear} 年度 / 基準日 ${openingDate})`);
      return id;
    });
  }

  async updateBatch(actor, batch) {
    const current = await this.getBatch(batch.openingId);
    if (!current) throw new BusinessError('導入残高が見つかりません。');
    if (!current.isEditable) throw new BusinessError('確定した導入残高は変更できません。');

    await this.db.execute(`
UPDATE dbo.t_opening_batch
SET Title = @Title, OpeningDate = @Date, Remarks = @Remarks, UpdatedAt = SYSDATETIME()
WHERE OpeningId = @Id;`, {
      Id: batch.openingId, Title: String(batch.title ?? '').trim(),
      Date: batch.openingDate, Remarks: batch.remarks || null,
    });

    await this.audit.log(actor, 'OPENING_UPDATED', 'OPENING', String(batch.openingId), batch.title);
  }

  async deleteBatch(actor, openingId) {
    const b = await this.getBatch(openingId);
    if (!b) throw new BusinessError('導入残高が見つかりません。');
    if (!b.isEditable) throw new BusinessError('確定した導入残高は削除できません。');

    // 明細は外部キーの ON DELETE CASCADE で一緒に消える
    await this.db.execute('DELETE FROM dbo.t_opening_batch WHERE OpeningId = @Id;', { Id: openingId });
    await this.audit.log(actor, 'OPENING_DELETED', 'OPENING', String(openingId), b.openingNo);
  }

  async requireEditable(openingId) {
    const b = await this.getBatch(openingId);
    if (!b) throw new BusinessError('導入残高が見つかりません。');
    if (!b.isEditable) throw new BusinessError('確定した導入残高は変更できません。');
    return b;
  }

  /*============================================================
   * 科目 × 部門の残高
   *==========================================================*/

  async listAccounts(openingId) {
    const rows = await this.db.query(`
SELECT l.LineId, l.OpeningId, l.[LineNo], l.AccountCode, a.AccountName,
       l.DeptCode, d.DeptName, l.DebitAmount, l.CreditAmount, l.Remarks
FROM dbo.t_opening_account l
LEFT JOIN dbo.m_account a ON a.AccountCode = l.AccountCode
LEFT JOIN dbo.m_department d ON d.DeptCode = l.DeptCode
WHERE l.OpeningId = @Id
ORDER BY l.AccountCode, l.DeptCode;`, { Id: openingId });

    return rows.map((r) => {
      const debitAmount = num(r.DebitAmount);
      const creditAmount = num(r.CreditAmount);
      return {
        lineId: int(r.LineId),
        openingId: int(r.OpeningId),
        lineNo: int(r.LineNo),
        accountCode: text(r.AccountCode),
        accountName: str(r.AccountName),
        deptCode: text(r.DeptCode),
        deptName: str(r.DeptName),
        debitAmount,
        creditAmount,
        netAmount: debitAmount - creditAmount,
        remarks: str(r.Remarks),
      };
    });
  }

  async saveAccounts(actor, openingId, lines) {
    await this.requireEditable(openingId);

    for (const l of lines) {
      const label = l.accountName || l.accountCode;
      if (!l.accountCode) throw new BusinessError('科目を選んでいない行があります。');
      if (!l.deptCode) throw new BusinessError('部門を選んでいない行があります。');
      if (l.debitAmount < 0 || l.creditAmount < 0) throw new BusinessError('金額に負の値は入力できません。');
      if (l.debitAmount !== 0 && l.creditAmount !== 0) {
        throw new BusinessError(`${label} : 借方と貸方の両方には入力できません。どちらか一方にしてください。`);
      }
    }

    // 同じ科目 × 部門が 2 行あると、どちらが正しいか決まらない
    const seen = new Set();
    const duplicated = [];
    for (const l of lines) {
      const key = `${l.accountCode}/${l.deptCode}`;
      if (seen.has(key)) duplicated.push(key);
      seen.add(key);
    }
    if (duplicated.length > 0) {
      throw new BusinessError(`同じ科目と部門の行が重複しています : ${[...new Set(duplicated)].join(', ')}`);
    }

    await this.replace(actor, openingId, 'dbo.t_opening_account', lines.length,
      'OPENING_ACCOUNTS_SAVED', async (tx) => {
        let no = 0;
        for (const l of lines) {
          no += 1;
          await tx.execute(`
INSERT INTO dbo.t_opening_account
 (OpeningId, [LineNo], AccountCode, DeptCode, DebitAmount, CreditAmount, Remarks)
VALUES (@Id, @No, @Account, @Dept, @Dr, @Cr, @Remarks);`, {
            Id: openingId, No: no, Account: l.accountCode, Dept: l.deptCode,
            Dr: l.debitAmount ?? 0, Cr: l.creditAmount ?? 0, Remarks: l.remarks || null,
          });
        }
      });
  }

  /*============================================================
   * 売掛金 / 買掛金
   *==========================================================*/

  async listPartnerLines(openingId, section) {
    const isAr = section !== Codes.OpeningAp;
    const table = isAr ? 'dbo.t_opening_ar' : 'dbo.t_opening_ap';
    const docNo = isAr ? 'InvoiceNo' : 'BillNo';
    const docDate = isAr ? 'InvoiceDate' : 'BillDate';

    const rows = await this.db.query(`
SELECT l.LineId, l.OpeningId, l.[LineNo], l.PartnerCode, p.PartnerName,
       l.${docNo} AS DocumentNo, l.${docDate} AS DocumentDate, l.DueDate,
       l.AccountCode, a.AccountName, l.DeptCode, d.DeptName, l.Amount, l.Remarks
FROM ${table} l
LEFT JOIN dbo.m_partner p ON p.PartnerCode = l.PartnerCode
LEFT JOIN dbo.m_account a ON a.AccountCode = l.AccountCode
LEFT JOIN dbo.m_department d ON d.DeptCode = l.DeptCode
WHERE l.OpeningId = @Id
ORDER BY l.[LineNo];`, { Id: openingId });

    return rows.map((r) => ({
      lineId: int(r.LineId),
      openingId: int(r.OpeningId),
      lineNo: int(r.LineNo),
      section: isAr ? Codes.OpeningAr : Codes.OpeningAp,
      partnerCode: text(r.PartnerCode),
      partnerName: str(r.PartnerName),
      documentNo: str(r.DocumentNo),
      documentDate: dateOnly(r.DocumentDate),
      dueDate: dateOnly(r.DueDate),
      accountCode: text(r.AccountCode),
      accountName: str(r.AccountName),
      deptCode: text(r.DeptCode),
      deptName: str(r.DeptName),
      amount: num(r.Amount),
      remarks: str(r.Remarks),
    }));
  }

  async savePartnerLines(actor, openingId, section, lines) {
    await this.requireEditable(openingId);

    const isAr = section !== Codes.OpeningAp;
    const table = isAr ? 'dbo.t_opening_ar' : 'dbo.t_opening_ap';
    const docNo = isAr ? 'InvoiceNo' : 'BillNo';
    const docDate = isAr ? 'InvoiceDate' : 'BillDate';

    for (const l of lines) {
      const label = l.partnerName || l.partnerCode;
      if (!l.partnerCode) throw new BusinessError('取引先を選んでいない行があります。');
      if (!l.accountCode) throw new BusinessError('科目を選んでいない行があります。');
      if (!l.deptCode) throw new BusinessError('部門を選んでいない行があります。');
      if (!(l.amount > 0)) throw new BusinessError(`${label} : 金額は 0 より大きい値にしてください。`);
    }

    await this.replace(actor, openingId, table, lines.length,
      isAr ? 'OPENING_AR_SAVED' : 'OPENING_AP_SAVED', async (tx) => {
        let no = 0;
        for (const l of lines) {
          no += 1;
          await tx.execute(`
INSERT INTO ${table}
 (OpeningId, [LineNo], PartnerCode, ${docNo}, ${docDate}, DueDate, AccountCode, DeptCode, Amount, Remarks)
VALUES (@Id, @No, @Partner, @DocNo, @DocDate, @Due, @Account, @Dept, @Amount, @Remarks);`, {
            Id: openingId, No: no, Partner: l.partnerCode,
            DocNo: l.documentNo || null, DocDate: l.documentDate || null, Due: l.dueDate || null,
            Account: l.accountCode, Dept: l.deptCode, Amount: l.amount, Remarks: l.remarks || null,
          });
        }
      });
  }

  /*============================================================
   * 在庫
   *==========================================================*/

  async listStocks(openingId) {
    const rows = await this.db.query(`
SELECT l.LineId, l.OpeningId, l.[LineNo], l.ProductCode, p.ProductName, l.StockState,
       l.StoreCode, s.StoreName, l.Quantity, l.UnitCost, l.Amount,
       l.AccountCode, a.AccountName, l.DeptCode, d.DeptName, l.Remarks
FROM dbo.t_opening_stock l
LEFT JOIN dbo.m_product p ON p.ProductCode = l.ProductCode
LEFT JOIN dbo.m_store s ON s.StoreCode = l.StoreCode
LEFT JOIN dbo.m_account a ON a.AccountCode = l.AccountCode
LEFT JOIN dbo.m_department d ON d.DeptCode = l.DeptCode
WHERE l.OpeningId = @Id
ORDER BY l.[LineNo];`, { Id: openingId });

    return rows.map((r) => {
      const stockState = text(r.StockState);
      const storeCode = str(r.StoreCode);
      const quantity = num(r.Quantity);
      const unitCost = num(r.UnitCost);
      return {
        lineId: int(r.LineId),
        openingId: int(r.OpeningId),
        lineNo: int(r.LineNo),
        productCode: text(r.ProductCode),
        productName: str(r.ProductName),
        stockState,
        stockStateName: Codes.StockStateName(stockState),
        storeCode,
        storeName: str(r.StoreName),
        placeLabel: storeCode ? (str(r.StoreName) || storeCode) : '本部',
        quantity,
        unitCost,
        amount: num(r.Amount),
        calculatedAmount: round2(quantity * unitCost),
        accountCode: text(r.AccountCode),
        accountName: str(r.AccountName),
        deptCode: text(r.DeptCode),
        deptName: str(r.DeptName),
        remarks: str(r.Remarks),
      };
    });
  }

  async saveStocks(actor, openingId, lines) {
    await this.requireEditable(openingId);

    for (const l of lines) {
      const label = l.productName || l.productCode;
      if (!l.productCode) throw new BusinessError('品目を選んでいない行があります。');
      if (!l.deptCode) throw new BusinessError('部門を選んでいない行があります。');
      if (!(l.quantity > 0)) throw new BusinessError(`${label} : 数量は 0 より大きい値にしてください。`);
      if (l.unitCost < 0) throw new BusinessError(`${label} : 単価に負の値は入力できません。`);

      // 金額を入れていなければ数量 × 単価で埋める
      if (!l.amount) l.amount = round2(l.quantity * l.unitCost);
    }

    await this.replace(actor, openingId, 'dbo.t_opening_stock', lines.length,
      'OPENING_STOCK_SAVED', async (tx) => {
        let no = 0;
        for (const l of lines) {
          no += 1;
          await tx.execute(`
INSERT INTO dbo.t_opening_stock
 (OpeningId, [LineNo], ProductCode, StockState, StoreCode, Quantity, UnitCost, Amount,
  AccountCode, DeptCode, Remarks)
VALUES (@Id, @No, @Product, @State, @Store, @Qty, @Cost, @Amount, @Account, @Dept, @Remarks);`, {
            Id: openingId, No: no, Product: l.productCode,
            State: l.stockState || Codes.StockFinished, Store: l.storeCode || null,
            Qty: l.quantity, Cost: l.unitCost ?? 0, Amount: l.amount,
            Account: l.accountCode || '1350', Dept: l.deptCode, Remarks: l.remarks || null,
          });
        }
      });
  }

  /*============================================================
   * 手形・でんさい
   *==========================================================*/

  async listNotes(openingId) {
    const rows = await this.db.query(`
SELECT l.LineId, l.OpeningId, l.[LineNo], l.NoteDirection, l.NoteType, l.NoteNo,
       l.PartnerCode, p.PartnerName, l.IssueDate, l.DueDate, l.BankName,
       l.AccountCode, a.AccountName, l.DeptCode, d.DeptName, l.Amount, l.Remarks
FROM dbo.t_opening_note l
LEFT JOIN dbo.m_partner p ON p.PartnerCode = l.PartnerCode
LEFT JOIN dbo.m_account a ON a.AccountCode = l.AccountCode
LEFT JOIN dbo.m_department d ON d.DeptCode = l.DeptCode
WHERE l.OpeningId = @Id
ORDER BY l.DueDate, l.[LineNo];`, { Id: openingId });

    return rows.map((r) => {
      const noteDirection = text(r.NoteDirection);
      return {
        lineId: int(r.LineId),
        openingId: int(r.OpeningId),
        lineNo: int(r.LineNo),
        noteDirection,
        directionName: Codes.NoteDirectionName(noteDirection),
        noteType: text(r.NoteType),
        noteNo: text(r.NoteNo),
        partnerCode: text(r.PartnerCode),
        partnerName: str(r.PartnerName),
        issueDate: dateOnly(r.IssueDate),
        dueDate: dateOnly(r.DueDate),
        bankName: str(r.BankName),
        accountCode: text(r.AccountCode),
        accountName: str(r.AccountName),
        deptCode: text(r.DeptCode),
        deptName: str(r.DeptName),
        amount: num(r.Amount),
        remarks: str(r.Remarks),
      };
    });
  }

  async saveNotes(actor, openingId, lines) {
    const batch = await this.requireEditable(openingId);

    for (const l of lines) {
      if (!String(l.noteNo ?? '').trim()) throw new BusinessError('証書番号を入力していない行があります。');
      if (!l.partnerCode) throw new BusinessError('取引先を選んでいない行があります。');
      if (!l.deptCode) throw new BusinessError('部門を選んでいない行があります。');
      if (!(l.amount > 0)) throw new BusinessError(`${l.noteNo} : 金額は 0 より大きい値にしてください。`);

      /* 期日が基準日より前の手形は、もう決済されているはず。
         残っているなら不渡りなので、そのまま入れさせず気づかせる */
      if (l.dueDate < batch.openingDate) {
        throw new BusinessError(
          `${l.noteNo} : 期日 ${l.dueDate} が基準日 ${batch.openingDate} より前です。`
          + '決済済みなら残高に含めず、不渡りなら不渡手形の科目で登録してください。');
      }
    }

    const seen = new Set();
    const duplicated = [];
    for (const l of lines) {
      const key = `${l.noteDirection}/${l.noteNo}`;
      if (seen.has(key)) duplicated.push(l.noteNo);
      seen.add(key);
    }
    if (duplicated.length > 0) {
      throw new BusinessError(`同じ証書番号の行が重複しています : ${[...new Set(duplicated)].join(', ')}`);
    }

    await this.replace(actor, openingId, 'dbo.t_opening_note', lines.length,
      'OPENING_NOTE_SAVED', async (tx) => {
        let no = 0;
        for (const l of lines) {
          no += 1;
          await tx.execute(`
INSERT INTO dbo.t_opening_note
 (OpeningId, [LineNo], NoteDirection, NoteType, NoteNo, PartnerCode, IssueDate, DueDate,
  BankName, AccountCode, DeptCode, Amount, Remarks)
VALUES (@Id, @No, @Dir, @Type, @NoteNo, @Partner, @Issue, @Due, @Bank, @Account, @Dept, @Amount, @Remarks);`, {
            Id: openingId, No: no,
            Dir: l.noteDirection || Codes.NoteReceive, Type: l.noteType || 'PROMISSORY',
            NoteNo: String(l.noteNo).trim(), Partner: l.partnerCode,
            Issue: l.issueDate || null, Due: l.dueDate, Bank: l.bankName || null,
            Account: l.accountCode || '1145', Dept: l.deptCode,
            Amount: l.amount, Remarks: l.remarks || null,
          });
        }
      });
  }

  /*============================================================
   * 進行中の工事
   *==========================================================*/

  async listProjects(openingId) {
    const rows = await this.db.query(`
SELECT l.LineId, l.OpeningId, l.[LineNo], l.ProjectCode, l.ProjectName,
       l.PartnerCode, p.PartnerName, l.ConstTypeCode, c.ConstTypeName,
       l.StartDate, l.EndDate, l.ContractAmount, l.BudgetAmount, l.CostToDate,
       l.ProgressAmount, l.BilledAmount, l.AccountCode, l.DeptCode, d.DeptName, l.Remarks
FROM dbo.t_opening_project l
LEFT JOIN dbo.m_partner p ON p.PartnerCode = l.PartnerCode
LEFT JOIN dbo.m_construction_type c ON c.ConstTypeCode = l.ConstTypeCode
LEFT JOIN dbo.m_department d ON d.DeptCode = l.DeptCode
WHERE l.OpeningId = @Id
ORDER BY l.[LineNo];`, { Id: openingId });

    return rows.map((r) => {
      const contractAmount = num(r.ContractAmount);
      const budgetAmount = num(r.BudgetAmount);
      const costToDate = num(r.CostToDate);
      const progressAmount = num(r.ProgressAmount);
      const billedAmount = num(r.BilledAmount);

      const costRate = rate(costToDate, budgetAmount);
      const progressRate = rate(progressAmount, contractAmount);

      return {
        lineId: int(r.LineId),
        openingId: int(r.OpeningId),
        lineNo: int(r.LineNo),
        projectCode: text(r.ProjectCode),
        projectName: text(r.ProjectName),
        partnerCode: str(r.PartnerCode),
        partnerName: str(r.PartnerName),
        constTypeCode: str(r.ConstTypeCode),
        constTypeName: str(r.ConstTypeName),
        startDate: dateOnly(r.StartDate),
        endDate: dateOnly(r.EndDate),
        contractAmount,
        budgetAmount,
        costToDate,
        progressAmount,
        billedAmount,
        costRate,
        progressRate,
        unbilledAmount: progressAmount - billedAmount,
        // 原価だけ先に進んでいると赤字の兆候になる
        isCostAhead: budgetAmount > 0 && contractAmount > 0 && costRate > progressRate + 10,
        accountCode: text(r.AccountCode),
        deptCode: text(r.DeptCode),
        deptName: str(r.DeptName),
        remarks: str(r.Remarks),
      };
    });
  }

  async saveProjects(actor, openingId, lines) {
    await this.requireEditable(openingId);

    for (const l of lines) {
      if (!String(l.projectCode ?? '').trim()) throw new BusinessError('工事コードを入力していない行があります。');
      if (!String(l.projectName ?? '').trim()) throw new BusinessError(`${l.projectCode} : 工事名を入力してください。`);
      if (!l.deptCode) throw new BusinessError(`${l.projectCode} : 部門を選んでください。`);

      const amounts = [l.contractAmount, l.budgetAmount, l.costToDate, l.progressAmount, l.billedAmount];
      if (amounts.some((v) => Number(v ?? 0) < 0)) {
        throw new BusinessError(`${l.projectCode} : 金額に負の値は入力できません。`);
      }

      /* 請求した額が出来高を超えているのは前受。
         ここで気づかせないと、移行後の売掛金が過大になる */
      if (l.billedAmount > l.progressAmount) {
        throw new BusinessError(
          `${l.projectCode} : 請求済額 ${l.billedAmount} が出来高 ${l.progressAmount} を超えています。`
          + '前受金は工事の残高ではなく、科目残高 (未成工事受入金) で登録してください。');
      }

      if (l.contractAmount > 0 && l.progressAmount > l.contractAmount) {
        throw new BusinessError(
          `${l.projectCode} : 出来高 ${l.progressAmount} が受注金額 ${l.contractAmount} を超えています。`);
      }
    }

    const seen = new Set();
    const duplicated = [];
    for (const l of lines) {
      if (seen.has(l.projectCode)) duplicated.push(l.projectCode);
      seen.add(l.projectCode);
    }
    if (duplicated.length > 0) {
      throw new BusinessError(`同じ工事コードの行が重複しています : ${[...new Set(duplicated)].join(', ')}`);
    }

    await this.replace(actor, openingId, 'dbo.t_opening_project', lines.length,
      'OPENING_PROJECT_SAVED', async (tx) => {
        let no = 0;
        for (const l of lines) {
          no += 1;
          await tx.execute(`
INSERT INTO dbo.t_opening_project
 (OpeningId, [LineNo], ProjectCode, ProjectName, PartnerCode, ConstTypeCode,
  StartDate, EndDate, ContractAmount, BudgetAmount, CostToDate, ProgressAmount, BilledAmount,
  AccountCode, DeptCode, Remarks)
VALUES (@Id, @No, @Code, @Name, @Partner, @Type, @Start, @End,
        @Contract, @Budget, @Cost, @Progress, @Billed, @Account, @Dept, @Remarks);`, {
            Id: openingId, No: no, Code: String(l.projectCode).trim(),
            Name: String(l.projectName).trim(),
            Partner: l.partnerCode || null, Type: l.constTypeCode || null,
            Start: l.startDate || null, End: l.endDate || null,
            Contract: l.contractAmount ?? 0, Budget: l.budgetAmount ?? 0,
            Cost: l.costToDate ?? 0, Progress: l.progressAmount ?? 0, Billed: l.billedAmount ?? 0,
            Account: l.accountCode || '1310', Dept: l.deptCode, Remarks: l.remarks || null,
          });
        }
      });
  }

  /*============================================================
   * 仕掛の製造ロット
   *==========================================================*/

  async listLots(openingId) {
    const rows = await this.db.query(`
SELECT l.LineId, l.OpeningId, l.[LineNo], l.LotNo, l.ProductCode, p.ProductName,
       l.PlannedQty, l.CompletedQty, l.MaterialCost, l.LaborCost, l.OverheadCost,
       l.StartDate, l.PlanDate, l.AccountCode, l.DeptCode, d.DeptName, l.Remarks
FROM dbo.t_opening_lot l
LEFT JOIN dbo.m_product p ON p.ProductCode = l.ProductCode
LEFT JOIN dbo.m_department d ON d.DeptCode = l.DeptCode
WHERE l.OpeningId = @Id
ORDER BY l.[LineNo];`, { Id: openingId });

    return rows.map((r) => {
      const plannedQty = num(r.PlannedQty);
      const completedQty = num(r.CompletedQty);
      const materialCost = num(r.MaterialCost);
      const laborCost = num(r.LaborCost);
      const overheadCost = num(r.OverheadCost);
      const totalCost = materialCost + laborCost + overheadCost;

      return {
        lineId: int(r.LineId),
        openingId: int(r.OpeningId),
        lineNo: int(r.LineNo),
        lotNo: text(r.LotNo),
        productCode: text(r.ProductCode),
        productName: str(r.ProductName),
        plannedQty,
        completedQty,
        materialCost,
        laborCost,
        overheadCost,
        totalCost,
        // できている数で割る。0 個なら計算できないので 0
        unitCost: completedQty === 0 ? 0 : round4(totalCost / completedQty),
        progressRate: rate(completedQty, plannedQty),
        startDate: dateOnly(r.StartDate),
        planDate: dateOnly(r.PlanDate),
        accountCode: text(r.AccountCode),
        deptCode: text(r.DeptCode),
        deptName: str(r.DeptName),
        remarks: str(r.Remarks),
      };
    });
  }

  async saveLots(actor, openingId, lines) {
    await this.requireEditable(openingId);

    for (const l of lines) {
      const total = (l.materialCost ?? 0) + (l.laborCost ?? 0) + (l.overheadCost ?? 0);
      if (!String(l.lotNo ?? '').trim()) throw new BusinessError('ロット番号を入力していない行があります。');
      if (!l.productCode) throw new BusinessError(`${l.lotNo} : 品目を選んでください。`);
      if (!l.deptCode) throw new BusinessError(`${l.lotNo} : 部門を選んでください。`);
      if (!(l.plannedQty > 0)) throw new BusinessError(`${l.lotNo} : 計画数は 0 より大きい値にしてください。`);
      if (l.completedQty < 0) throw new BusinessError(`${l.lotNo} : 完成数に負の値は入力できません。`);
      if (l.completedQty > l.plannedQty) throw new BusinessError(`${l.lotNo} : 完成数が計画数を超えています。`);
      if ([l.materialCost, l.laborCost, l.overheadCost].some((v) => Number(v ?? 0) < 0)) {
        throw new BusinessError(`${l.lotNo} : 原価に負の値は入力できません。`);
      }
      if (total === 0) throw new BusinessError(`${l.lotNo} : 材料費・労務費・経費のいずれかを入力してください。`);
    }

    const seen = new Set();
    const duplicated = [];
    for (const l of lines) {
      if (seen.has(l.lotNo)) duplicated.push(l.lotNo);
      seen.add(l.lotNo);
    }
    if (duplicated.length > 0) {
      throw new BusinessError(`同じロット番号の行が重複しています : ${[...new Set(duplicated)].join(', ')}`);
    }

    await this.replace(actor, openingId, 'dbo.t_opening_lot', lines.length,
      'OPENING_LOT_SAVED', async (tx) => {
        let no = 0;
        for (const l of lines) {
          no += 1;
          await tx.execute(`
INSERT INTO dbo.t_opening_lot
 (OpeningId, [LineNo], LotNo, ProductCode, PlannedQty, CompletedQty,
  MaterialCost, LaborCost, OverheadCost, StartDate, PlanDate, AccountCode, DeptCode, Remarks)
VALUES (@Id, @No, @LotNo, @Product, @Planned, @Completed,
        @Material, @Labor, @Overhead, @Start, @Plan, @Account, @Dept, @Remarks);`, {
            Id: openingId, No: no, LotNo: String(l.lotNo).trim(), Product: l.productCode,
            Planned: l.plannedQty, Completed: l.completedQty ?? 0,
            Material: l.materialCost ?? 0, Labor: l.laborCost ?? 0, Overhead: l.overheadCost ?? 0,
            Start: l.startDate || null, Plan: l.planDate || null,
            Account: l.accountCode || '1330', Dept: l.deptCode, Remarks: l.remarks || null,
          });
        }
      });
  }

  /** 明細をまとめて入れ替える共通処理。 */
  async replace(actor, openingId, table, count, eventType, insert) {
    await this.db.transaction(async (tx) => {
      await tx.execute(`DELETE FROM ${table} WHERE OpeningId = @Id;`, { Id: openingId });
      await insert(tx);
      await auditTx(tx, actor, eventType, String(openingId), `${count} 行`);
    });
  }

  /*============================================================
   * まとめて読む
   *==========================================================*/

  async getDetail(openingId) {
    const batch = await this.getBatch(openingId);
    if (!batch) throw new BusinessError('導入残高が見つかりません。');

    const [accounts, receivables, payables, stocks, notes, projects, lots] = await Promise.all([
      this.listAccounts(openingId),
      this.listPartnerLines(openingId, Codes.OpeningAr),
      this.listPartnerLines(openingId, Codes.OpeningAp),
      this.listStocks(openingId),
      this.listNotes(openingId),
      this.listProjects(openingId),
      this.listLots(openingId),
    ]);

    return {
      batch,
      accounts,
      receivables,
      payables,
      stocks,
      notes,
      projects,
      lots,
      totalLineCount: accounts.length + receivables.length + payables.length
        + stocks.length + notes.length + projects.length + lots.length,
    };
  }

  /*============================================================
   * 検算
   *==========================================================*/

  /**
   * 科目残高と補助明細を突き合わせる。
   *
   * 科目残高は「借方 − 貸方」で持っている。
   * 補助明細は残高の額 (プラス) で持っているので、
   * 貸方科目 (買掛金・支払手形) は符号を合わせてから比べる。
   */
  async check(openingId) {
    const detail = await this.getDetail(openingId);
    const [tolerance, strict] = await Promise.all([this.tolerance(), this.strict()]);

    const accountRows = await this.db.query('SELECT AccountCode, AccountName, NormalBalance FROM dbo.m_account;');
    const isCredit = new Map();
    const nameOf = new Map();
    for (const r of accountRows) {
      isCredit.set(text(r.AccountCode).toUpperCase(), text(r.NormalBalance).trim() === Codes.Credit);
      nameOf.set(text(r.AccountCode).toUpperCase(), text(r.AccountName));
    }

    const accountBalance = (accountCode) => {
      const key = String(accountCode).toUpperCase();
      const net = detail.accounts
        .filter((a) => a.accountCode.toUpperCase() === key)
        .reduce((s, a) => s + a.netAmount, 0);
      return isCredit.get(key) ? -net : net;
    };

    const rows = [];
    const add = (section, lines, amountOf) => {
      const groups = new Map();
      for (const l of lines) {
        const g = groups.get(l.accountCode) ?? { amount: 0, count: 0 };
        g.amount += amountOf(l);
        g.count += 1;
        groups.set(l.accountCode, g);
      }

      for (const [accountCode, g] of groups) {
        const accountAmount = accountBalance(accountCode);
        rows.push({
          section,
          sectionName: Codes.OpeningSectionName(section),
          accountCode,
          accountName: nameOf.get(String(accountCode).toUpperCase()) ?? accountCode,
          accountAmount,
          detailAmount: g.amount,
          detailCount: g.count,
          diff: accountAmount - g.amount,
          isMatched: Math.abs(accountAmount - g.amount) <= tolerance,
        });
      }
    };

    add(Codes.OpeningAr, detail.receivables, (l) => l.amount);
    add(Codes.OpeningAp, detail.payables, (l) => l.amount);
    add(Codes.OpeningStock, detail.stocks, (l) => l.amount);
    add(Codes.OpeningNote, detail.notes, (l) => l.amount);
    add(Codes.OpeningProject, detail.projects, (l) => l.costToDate);
    add(Codes.OpeningLot, detail.lots, (l) => l.totalCost);

    const totalDebit = detail.accounts.reduce((s, a) => s + a.debitAmount, 0);
    const totalCredit = detail.accounts.reduce((s, a) => s + a.creditAmount, 0);
    const balanceDiff = totalDebit - totalCredit;
    const isBalanced = balanceDiff === 0;
    const mismatched = rows.filter((r) => !r.isMatched);

    return {
      tolerance,
      strict,
      totalDebit,
      totalCredit,
      balanceDiff,
      isBalanced,
      rows,
      mismatched,
      canFix: isBalanced && (!strict || mismatched.length === 0),
      summary: !isBalanced
        ? `貸借が ${Math.abs(balanceDiff).toLocaleString('ja-JP')} 円ずれています。`
        : mismatched.length > 0
          ? `科目残高と合わない補助明細が ${mismatched.length} 件あります。`
          : '貸借も補助明細も一致しています。',
    };
  }

  /*============================================================
   * 確定
   *==========================================================*/

  /**
   * 導入残高を確定する。
   *   ・科目 × 部門の残高を t_opening_balance へ入れる (試算表がここを読む)
   *   ・在庫の明細を t_inventory / t_store_stock へ反映する
   */
  async fix(actor, openingId) {
    if (![Codes.RoleAccounting, Codes.RoleAdmin].includes(actor.roleCode)) {
      throw new BusinessError('導入残高を確定できるのは経理またはシステム管理者です。');
    }

    const batch = await this.requireEditable(openingId);
    const check = await this.check(openingId);

    if (!check.isBalanced) {
      throw new BusinessError(
        `貸借が ${Math.abs(check.balanceDiff).toLocaleString('ja-JP')} 円ずれています。`
        + `借方 ${check.totalDebit.toLocaleString('ja-JP')} / 貸方 ${check.totalCredit.toLocaleString('ja-JP')}`);
    }

    if (check.strict && check.mismatched.length > 0) {
      const detail = check.mismatched
        .map((m) => `${m.sectionName} ${m.accountName} 科目 ${m.accountAmount} ≠ 明細 ${m.detailAmount}`)
        .join(' / ');
      throw new BusinessError(`科目残高と補助明細が合いません。${detail}`);
    }

    const accounts = await this.listAccounts(openingId);
    if (accounts.length === 0) throw new BusinessError('科目残高が 1 行もありません。');

    const stocks = await this.listStocks(openingId);

    await this.db.transaction(async (tx) => {
      /* その年度の期首残高を置き換える。
         前に入れたものが残っていると、足し合わさって倍になる */
      await tx.execute('DELETE FROM dbo.t_opening_balance WHERE FiscalYear = @Year;',
        { Year: batch.fiscalYear });

      for (const a of accounts) {
        await tx.execute(`
INSERT INTO dbo.t_opening_balance (FiscalYear, AccountCode, DeptCode, DebitAmount, CreditAmount)
VALUES (@Year, @Account, @Dept, @Dr, @Cr);`, {
          Year: batch.fiscalYear, Account: a.accountCode, Dept: a.deptCode,
          Dr: a.debitAmount, Cr: a.creditAmount,
        });
      }

      /* 在庫は数量が要る。金額だけでは、次の出庫で単価が出ない */
      for (const s of stocks) {
        if (!s.storeCode) {
          await tx.execute(`
MERGE dbo.t_inventory WITH (HOLDLOCK) AS t
USING (SELECT @Product AS ProductCode, @State AS StockState) AS s
    ON t.ProductCode = s.ProductCode AND t.StockState = s.StockState
WHEN MATCHED THEN UPDATE SET
    Quantity = @Qty, UnitCost = @Cost, Amount = @Amount, UpdatedAt = SYSDATETIME()
WHEN NOT MATCHED THEN INSERT (ProductCode, StockState, Quantity, UnitCost, Amount)
    VALUES (@Product, @State, @Qty, @Cost, @Amount);`, {
            Product: s.productCode, State: s.stockState,
            Qty: s.quantity, Cost: s.unitCost, Amount: s.amount,
          });
        } else {
          /* 店舗在庫は消化率の分母 (投入数) も一緒に入れる。
             入れないと、移行直後の消化率が 0 ÷ 0 で出せない */
          await tx.execute(`
MERGE dbo.t_store_stock WITH (HOLDLOCK) AS t
USING (SELECT @Store AS StoreCode, @Product AS ProductCode) AS s
    ON t.StoreCode = s.StoreCode AND t.ProductCode = s.ProductCode
WHEN MATCHED THEN UPDATE SET
    Quantity = @Qty, UnitCost = @Cost, Amount = @Amount,
    ReceivedQty = @Qty, FirstReceivedAt = @Date, UpdatedAt = SYSDATETIME()
WHEN NOT MATCHED THEN INSERT
    (StoreCode, ProductCode, Quantity, UnitCost, Amount, ReceivedQty, FirstReceivedAt)
    VALUES (@Store, @Product, @Qty, @Cost, @Amount, @Qty, @Date);`, {
            Store: s.storeCode, Product: s.productCode,
            Qty: s.quantity, Cost: s.unitCost, Amount: s.amount, Date: batch.openingDate,
          });
        }
      }

      await tx.execute(`
UPDATE dbo.t_opening_batch
SET Status = @Status, FixedAt = SYSDATETIME(), FixedByUserId = @User, UpdatedAt = SYSDATETIME()
WHERE OpeningId = @Id;`, { Id: openingId, Status: Codes.OpeningFixed, User: actor.userId });

      await auditTx(tx, actor, 'OPENING_FIXED', String(openingId),
        `${batch.openingNo} ${batch.fiscalYear} 年度 科目 ${accounts.length} 行 / 在庫 ${stocks.length} 行`);
    });

    return check;
  }

  /** 確定を取り消す。期首残高と在庫の反映は元に戻せないため、注意を返す。 */
  async unfix(actor, openingId, reason) {
    if (actor.roleCode !== Codes.RoleAdmin) {
      throw new BusinessError('確定の取り消しはシステム管理者だけが行えます。');
    }
    if (!String(reason ?? '').trim()) throw new BusinessError('取り消しの理由を入力してください。');

    const batch = await this.getBatch(openingId);
    if (!batch) throw new BusinessError('導入残高が見つかりません。');
    if (batch.isEditable) throw new BusinessError('まだ確定していません。');

    await this.db.transaction(async (tx) => {
      // 期首残高は消す。在庫は動かさない
      await tx.execute('DELETE FROM dbo.t_opening_balance WHERE FiscalYear = @Year;',
        { Year: batch.fiscalYear });

      await tx.execute(`
UPDATE dbo.t_opening_batch
SET Status = @Status, FixedAt = NULL, FixedByUserId = NULL, UpdatedAt = SYSDATETIME()
WHERE OpeningId = @Id;`, { Id: openingId, Status: Codes.OpeningDraft });

      await auditTx(tx, actor, 'OPENING_UNFIXED', String(openingId),
        `${batch.openingNo} : ${String(reason).trim()} (在庫の反映は戻していません)`);
    });
  }
}

async function auditTx(tx, actor, eventType, targetId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'OPENING', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(targetId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}
