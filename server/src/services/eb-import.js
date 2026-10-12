/**
 * EB データ (銀行の入出金明細) の取り込み。C# 版の EbImportService に対応する。
 *
 * 流れ
 *   1. 形式 (レイアウト) を選んでファイルを読む         → t_eb_import / t_eb_line
 *   2. 振込依頼人名から取引先を突き止める               → matchStatus
 *        ・名義 (と分かれば口座) が完全一致 → AUTO
 *        ・一致しない                       → UNKNOWN
 *   3. 不明な行は候補を出し、人が選んで確定する         → CONFIRMED
 *        このとき名義を m_partner_account に覚える (次回から AUTO になる)
 *   4. 相手の決まった行から入金伝票を作る               → t_receipt
 *
 * 入金伝票の作成は既存の ReceiptService を通す (消込のルールを二重に持たないため)。
 */

import crypto from 'node:crypto';

import { BusinessError } from '../lib/errors.js';
import * as Codes from '../lib/codes.js';
import { bool, dateOnly, int, intOrNull, num, str, text as textOf, today } from '../db/values.js';
import { nextNo } from './numbering.js';
import * as Reader from '../lib/eb-reader.js';
import { normalize, similarity } from '../lib/payer-name.js';
import { kana, toHalfWidthKana } from './zengin.js';

/*============================================================
 * コード値
 *==========================================================*/

export const MatchAuto = 'AUTO';
export const MatchConfirmed = 'CONFIRMED';
export const MatchUnknown = 'UNKNOWN';
export const MatchIgnored = 'IGNORED';
export const MatchDone = 'DONE';

export const SourceManual = 'MANUAL';
export const SourceLearned = 'LEARNED';

export const ImportImported = 'IMPORTED';
export const ImportDone = 'DONE';

const MATCH_NAMES = {
  AUTO: '自動一致', CONFIRMED: '確定', UNKNOWN: '不明', IGNORED: '対象外', DONE: '入金済',
};

export function matchStatusName(status, hasReceipt = true) {
  /* 入金伝票を消すと結び付きだけが外れる。
     「入金済なのに伝票が無い」と見えないよう、確定に戻して見せる */
  if (status === MatchDone && !hasReceipt) return MATCH_NAMES[MatchConfirmed];
  return MATCH_NAMES[status] ?? status;
}

export function sourceName(source) {
  return source === SourceLearned ? '取込で学習' : '手で登録';
}

/*============================================================
 * 行 → 画面の形
 *==========================================================*/

function mapFormat(r) {
  return {
    formatCode: textOf(r.FormatCode),
    formatName: textOf(r.FormatName),
    description: str(r.Description),
    fileFormat: textOf(r.FileFormat),
    fileEncoding: textOf(r.FileEncoding),
    delimiter: str(r.Delimiter),
    quoteChar: str(r.QuoteChar),
    lengthUnit: textOf(r.LengthUnit),
    hasHeaderLine: bool(r.HasHeaderLine),
    skipLines: int(r.SkipLines),
    skipFooterLines: int(r.SkipFooterLines),
    recordTypePos: intOrNull(r.RecordTypePos),
    recordTypeLen: intOrNull(r.RecordTypeLen),
    dataRecordValue: str(r.DataRecordValue),
    headerRecordValue: str(r.HeaderRecordValue),
    dateFormat: textOf(r.DateFormat),
    centuryPivot: int(r.CenturyPivot),
    depositValue: str(r.DepositValue),
    withdrawValue: str(r.WithdrawValue),
    depositAccountCode: str(r.DepositAccountCode),
    isDefault: bool(r.IsDefault),
    isActive: bool(r.IsActive),
    fields: [],
  };
}

function mapField(r) {
  return {
    formatCode: textOf(r.FormatCode),
    fieldNo: int(r.FieldNo),
    recordType: textOf(r.RecordType),
    fieldName: textOf(r.FieldName),
    targetField: textOf(r.TargetField),
    columnIndex: intOrNull(r.ColumnIndex),
    startPos: intOrNull(r.StartPos),
    fieldLength: intOrNull(r.FieldLength),
    dataType: textOf(r.DataType),
    fieldFormat: str(r.FieldFormat),
    isRequired: bool(r.IsRequired),
    defaultValue: str(r.DefaultValue),
    displayOrder: int(r.DisplayOrder),
  };
}

function mapAccount(r) {
  return {
    accountId: int(r.AccountId),
    partnerCode: textOf(r.PartnerCode),
    partnerName: str(r.PartnerName),
    payerName: textOf(r.PayerName),
    normalizedName: textOf(r.NormalizedName),
    bankCode: str(r.BankCode),
    branchCode: str(r.BranchCode),
    accountType: str(r.AccountType),
    accountNo: str(r.AccountNo),
    source: textOf(r.Source),
    sourceName: sourceName(textOf(r.Source)),
    matchCount: int(r.MatchCount),
    lastMatchedAt: dateOnly(r.LastMatchedAt),
    isActive: bool(r.IsActive),
  };
}

function mapImport(r) {
  return {
    importId: int(r.ImportId),
    importNo: textOf(r.ImportNo),
    formatCode: textOf(r.FormatCode),
    formatName: str(r.FormatName),
    fileName: textOf(r.FileName),
    selfBankName: str(r.SelfBankName),
    selfBranchName: str(r.SelfBranchName),
    selfAccountType: str(r.SelfAccountType),
    selfAccountNo: str(r.SelfAccountNo),
    selfAccountName: str(r.SelfAccountName),
    totalCount: int(r.TotalCount),
    totalAmount: num(r.TotalAmount),
    status: textOf(r.Status),
    importedAt: str(r.ImportedAt),
    importedByName: str(r.ImportedByName),
  };
}

function mapLine(r) {
  const status = textOf(r.MatchStatus);
  const receiptId = intOrNull(r.ReceiptId);

  return {
    lineId: int(r.LineId),
    importId: int(r.ImportId),
    lineNo: int(r.LineNo),
    valueDate: dateOnly(r.ValueDate),
    amount: num(r.Amount),
    payerName: str(r.PayerName),
    normalizedName: str(r.NormalizedName),
    remitBankName: str(r.RemitBankName),
    remitBranchName: str(r.RemitBranchName),
    remarks: str(r.Remarks),
    payerBankCode: str(r.PayerBankCode),
    payerBranchCode: str(r.PayerBranchCode),
    payerAccountNo: str(r.PayerAccountNo),
    matchStatus: status,
    matchStatusName: matchStatusName(status, receiptId !== null),
    partnerCode: str(r.PartnerCode),
    partnerName: str(r.PartnerName),
    matchReason: str(r.MatchReason),
    receiptId,
    receiptNo: str(r.ReceiptNo),
    /* 一度作った伝票を消した行も、ここに戻ってくる (作り直せる) */
    canCreateReceipt: receiptId === null
      && [MatchAuto, MatchConfirmed, MatchDone].includes(status)
      && !!str(r.PartnerCode)
      && num(r.Amount) > 0,
  };
}

/*============================================================
 * 突合 (データベースに触らない部分)
 *==========================================================*/

const sameNumber = (a, b) =>
  !!a && !!b && String(a).replace(/^0+/, '') === String(b).replace(/^0+/, '');

/**
 * 1 行を、登録済みの名義と突き合わせる。
 *
 *   ・口座と名義が完全一致 → 自動で確定
 *   ・名義が完全一致し、その名義を持つ取引先が 1 つだけ → 自動で確定
 *   ・名義が完全一致するが取引先が 2 つ以上 → 不明 (どちらか決められない)
 */
export function match(line, accounts) {
  const normalized = line.normalizedName ?? '';
  if (!normalized) {
    return { status: MatchUnknown, partnerCode: null, accountId: null, reason: '振込依頼人名がありません。' };
  }

  const sameName = accounts.filter((a) => a.isActive && a.normalizedName === normalized);

  if (sameName.length === 0) {
    return { status: MatchUnknown, partnerCode: null, accountId: null, reason: '登録されている名義と一致しません。' };
  }

  if (line.payerAccountNo) {
    const byAccount = sameName.filter((a) => sameNumber(a.accountNo, line.payerAccountNo)
      && (!a.bankCode || sameNumber(a.bankCode, line.payerBankCode))
      && (!a.branchCode || sameNumber(a.branchCode, line.payerBranchCode)));

    if (byAccount.length === 1) {
      return {
        status: MatchAuto,
        partnerCode: byAccount[0].partnerCode,
        accountId: byAccount[0].accountId,
        reason: '口座と名義が一致しました。',
      };
    }
  }

  const partners = [...new Set(sameName.map((a) => a.partnerCode))];

  if (partners.length === 1) {
    return {
      status: MatchAuto,
      partnerCode: sameName[0].partnerCode,
      accountId: sameName[0].accountId,
      reason: `名義が一致しました (${sameName[0].payerName})。`,
    };
  }

  return {
    status: MatchUnknown,
    partnerCode: null,
    accountId: null,
    reason: `同じ名義が ${partners.length} 社に登録されているため、決められません。`,
  };
}

/*============================================================
 * 本体
 *==========================================================*/

const blank = (s) => (s === null || s === undefined || String(s).trim() === '' ? null : String(s).trim());
const cut = (s, n) => (s ? String(s).slice(0, n) : null);

export class EbImportService {
  constructor(db, audit, master, invoice, receipt) {
    this.db = db;
    this.audit = audit;
    this.master = master;
    this.invoice = invoice;
    this.receipt = receipt;
  }

  #requireAccounting(actor) {
    if (!actor?.isAccountingStaff) {
      throw new BusinessError('この操作は経理または管理者だけが行えます。', 403);
    }
  }

  /*--- 形式 -------------------------------------------------*/

  async listFormats(activeOnly = true) {
    const rows = await this.db.query(`
SELECT FormatCode, FormatName, Description, FileFormat, FileEncoding, Delimiter, QuoteChar,
       LengthUnit, HasHeaderLine, SkipLines, SkipFooterLines,
       RecordTypePos, RecordTypeLen, DataRecordValue, HeaderRecordValue,
       DateFormat, CenturyPivot, DepositValue, WithdrawValue,
       DepositAccountCode, IsDefault, IsActive
FROM dbo.m_eb_format
WHERE (@ActiveOnly = 0 OR IsActive = 1)
ORDER BY CASE WHEN IsDefault = 1 THEN 0 ELSE 1 END, FormatName;`,
      { ActiveOnly: activeOnly ? 1 : 0 });

    const formats = rows.map(mapFormat);
    for (const f of formats) f.fields = await this.listFields(f.formatCode);
    return formats;
  }

  async listFields(formatCode) {
    const rows = await this.db.query(`
SELECT FormatCode, FieldNo, RecordType, FieldName, TargetField, ColumnIndex, StartPos,
       FieldLength, DataType, FieldFormat, IsRequired, DefaultValue, DisplayOrder
FROM dbo.m_eb_field
WHERE FormatCode = @Code
ORDER BY RecordType DESC, DisplayOrder, FieldNo;`, { Code: formatCode });

    return rows.map(mapField);
  }

  async getFormat(formatCode) {
    const formats = await this.listFormats(false);
    return formats.find((f) => f.formatCode === formatCode) ?? null;
  }

  /** 形式の入力チェック。画面にそのまま出せる形で返す。 */
  validateFormat(format) {
    const issues = [];
    const error = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    if (!blank(format.formatCode)) error('形式コード', '入力してください。');
    if (!blank(format.formatName)) error('形式名', '入力してください。');

    if (!Object.values(Reader.FileFormats).includes(format.fileFormat)) {
      error('ファイルの形', '不正な値です。');
    }
    if (!Object.values(Reader.LengthUnits).includes(format.lengthUnit)) {
      error('桁の数え方', '不正な値です。');
    }

    const fields = format.fields ?? [];
    const data = fields.filter((f) => f.recordType !== Reader.RecordTypes.Header);

    if (data.length === 0) error('項目', '明細の項目が 1 つもありません。');
    if (!data.some((f) => f.targetField === Reader.Targets.Amount)) {
      error('項目', '取引金額 (AMOUNT) の項目が要ります。');
    }
    if (!data.some((f) => f.targetField === Reader.Targets.ValueDate)) {
      error('項目', '勘定日 (VALUE_DATE) の項目が要ります。');
    }
    if (!data.some((f) => f.targetField === Reader.Targets.PayerName)) {
      warn('項目', '振込依頼人名 (PAYER_NAME) がありません。取引先の自動判定ができません。');
    }
    if (!data.some((f) => f.targetField === Reader.Targets.InOut)) {
      warn('項目', '入払区分 (INOUT) がありません。すべての行を入金として扱います。');
    }

    /*--- 同じ受け皿を 2 つの項目に割り付けない ---*/
    const seen = new Map();
    for (const f of fields) {
      const key = `${f.recordType}/${f.targetField}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    for (const [key, count] of seen) {
      if (count > 1) error('項目', `${Reader.targetName(key.split('/')[1])} が ${count} 回出てきます。`);
    }

    /*--- 位置の指定 ---*/
    const fixed = format.fileFormat === Reader.FileFormats.Fixed;
    for (const f of fields) {
      if (fixed) {
        if (!(f.startPos > 0) || !(f.fieldLength > 0)) error(f.fieldName, '開始位置と長さを入れてください。');
      } else if (!(f.columnIndex >= 0)) {
        error(f.fieldName, '列の位置を入れてください。');
      }
    }

    /*--- 固定長は桁の重なりを見る。ずれると黙って違う値を拾う ---*/
    if (fixed) {
      for (const type of [Reader.RecordTypes.Data, Reader.RecordTypes.Header]) {
        const sorted = fields
          .filter((f) => (f.recordType === Reader.RecordTypes.Header) === (type === Reader.RecordTypes.Header))
          .filter((f) => f.startPos > 0 && f.fieldLength > 0)
          .sort((a, b) => a.startPos - b.startPos);

        for (let i = 1; i < sorted.length; i += 1) {
          const prev = sorted[i - 1];
          if (sorted[i].startPos <= prev.startPos + prev.fieldLength - 1) {
            warn(sorted[i].fieldName,
              `${prev.fieldName} (${prev.startPos}〜${prev.startPos + prev.fieldLength - 1}) と桁が重なっています。`);
          }
        }
      }
    }

    return issues;
  }

  async saveFormat(actor, input) {
    this.#requireAccounting(actor);

    const format = {
      ...input,
      formatCode: String(input.formatCode ?? '').trim(),
      formatName: String(input.formatName ?? '').trim(),
      fields: (input.fields ?? []).map((f, i) => ({
        ...f,
        fieldNo: i + 1,
        recordType: f.recordType === Reader.RecordTypes.Header
          ? Reader.RecordTypes.Header : Reader.RecordTypes.Data,
        displayOrder: (i + 1) * 10,
      })),
    };

    const errors = this.validateFormat(format).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    await this.db.transaction(async (tx) => {
      const exists = int(await tx.scalar(
        'SELECT COUNT(*) FROM dbo.m_eb_format WHERE FormatCode = @Code;',
        { Code: format.formatCode })) > 0;

      const p = {
        Code: format.formatCode,
        Name: format.formatName,
        Desc: blank(format.description),
        Fmt: format.fileFormat,
        Enc: format.fileEncoding,
        Delim: blank(format.delimiter),
        Quote: blank(format.quoteChar),
        Unit: format.lengthUnit,
        Head: format.hasHeaderLine ? 1 : 0,
        Skip: int(format.skipLines ?? 0),
        SkipF: int(format.skipFooterLines ?? 0),
        RtPos: format.recordTypePos || null,
        RtLen: format.recordTypeLen || null,
        RtData: blank(format.dataRecordValue),
        RtHead: blank(format.headerRecordValue),
        DateFmt: format.dateFormat || 'yyyyMMdd',
        Pivot: int(format.centuryPivot ?? 80),
        In: blank(format.depositValue),
        Out: blank(format.withdrawValue),
        Acc: blank(format.depositAccountCode),
        Def: format.isDefault ? 1 : 0,
        Active: format.isActive === false ? 0 : 1,
      };

      if (exists) {
        await tx.execute(`
UPDATE dbo.m_eb_format
   SET FormatName = @Name, Description = @Desc, FileFormat = @Fmt, FileEncoding = @Enc,
       Delimiter = @Delim, QuoteChar = @Quote, LengthUnit = @Unit, HasHeaderLine = @Head,
       SkipLines = @Skip, SkipFooterLines = @SkipF,
       RecordTypePos = @RtPos, RecordTypeLen = @RtLen,
       DataRecordValue = @RtData, HeaderRecordValue = @RtHead,
       DateFormat = @DateFmt, CenturyPivot = @Pivot,
       DepositValue = @In, WithdrawValue = @Out, DepositAccountCode = @Acc,
       IsDefault = @Def, IsActive = @Active, UpdatedAt = SYSDATETIME()
 WHERE FormatCode = @Code;`, p);
      } else {
        await tx.execute(`
INSERT INTO dbo.m_eb_format
 (FormatCode, FormatName, Description, FileFormat, FileEncoding, Delimiter, QuoteChar,
  LengthUnit, HasHeaderLine, SkipLines, SkipFooterLines,
  RecordTypePos, RecordTypeLen, DataRecordValue, HeaderRecordValue,
  DateFormat, CenturyPivot, DepositValue, WithdrawValue, DepositAccountCode, IsDefault, IsActive)
VALUES (@Code, @Name, @Desc, @Fmt, @Enc, @Delim, @Quote,
        @Unit, @Head, @Skip, @SkipF, @RtPos, @RtLen, @RtData, @RtHead,
        @DateFmt, @Pivot, @In, @Out, @Acc, @Def, @Active);`, p);
      }

      if (format.isDefault) {
        await tx.execute('UPDATE dbo.m_eb_format SET IsDefault = 0 WHERE FormatCode <> @Code;',
          { Code: format.formatCode });
      }

      await tx.execute('DELETE FROM dbo.m_eb_field WHERE FormatCode = @Code;',
        { Code: format.formatCode });

      for (const f of format.fields) {
        await tx.execute(`
INSERT INTO dbo.m_eb_field
 (FormatCode, FieldNo, RecordType, FieldName, TargetField, ColumnIndex, StartPos, FieldLength,
  DataType, FieldFormat, IsRequired, DefaultValue, DisplayOrder)
VALUES (@Code, @No, @Rec, @Name, @Target, @Col, @Start, @Len, @Type, @Format, @Req, @Default, @Order);`, {
          Code: format.formatCode, No: f.fieldNo, Rec: f.recordType,
          Name: f.fieldName || Reader.targetName(f.targetField), Target: f.targetField,
          Col: f.columnIndex ?? null, Start: f.startPos ?? null, Len: f.fieldLength ?? null,
          Type: f.dataType || Reader.DataTypes.String, Format: blank(f.fieldFormat),
          Req: f.isRequired ? 1 : 0, Default: blank(f.defaultValue), Order: f.displayOrder,
        });
      }
    });

    await this.audit.log(actor, 'EB_FORMAT_SAVE', 'm_eb_format', format.formatCode,
      `${format.formatName} / 項目 ${format.fields.length}`);

    return { formatCode: format.formatCode };
  }

  async deleteFormat(actor, formatCode) {
    this.#requireAccounting(actor);

    const used = int(await this.db.scalar(
      'SELECT COUNT(*) FROM dbo.t_eb_import WHERE FormatCode = @Code;', { Code: formatCode }));

    if (used > 0) {
      throw new BusinessError(
        `この形式で取り込んだ記録が ${used} 件あるため、削除できません。使わないなら「使用しない」にしてください。`);
    }

    await this.db.execute('DELETE FROM dbo.m_eb_format WHERE FormatCode = @Code;', { Code: formatCode });
    await this.audit.log(actor, 'EB_FORMAT_DELETE', 'm_eb_format', formatCode);
  }

  /*--- 取引先の名義 -----------------------------------------*/

  #accountSelect = `
SELECT a.AccountId, a.PartnerCode, p.PartnerName, a.PayerName, a.NormalizedName,
       a.BankCode, a.BranchCode, a.AccountType, a.AccountNo,
       a.Source, a.MatchCount, a.LastMatchedAt, a.IsActive
FROM dbo.m_partner_account a
JOIN dbo.m_partner p ON p.PartnerCode = a.PartnerCode`;

  async listAccounts(partnerCode = null, activeOnly = true) {
    const rows = await this.db.query(this.#accountSelect + `
WHERE (@Partner IS NULL OR a.PartnerCode = @Partner)
  AND (@ActiveOnly = 0 OR a.IsActive = 1)
ORDER BY p.PartnerName, a.PayerName;`,
      { Partner: blank(partnerCode), ActiveOnly: activeOnly ? 1 : 0 });

    return rows.map(mapAccount);
  }

  /**
   * 名義を登録する。正規化した形は必ずここで作る
   * (画面から来た値をそのまま入れると、突合できない形のまま入りうる)。
   */
  async saveAccount(actor, input) {
    this.#requireAccounting(actor);

    const partnerCode = blank(input.partnerCode);
    const payerName = blank(input.payerName);

    if (!partnerCode) throw new BusinessError('取引先を選んでください。');
    if (!payerName) throw new BusinessError('振込依頼人名を入れてください。');

    const normalized = normalize(payerName);
    if (!normalized) throw new BusinessError('振込依頼人名に、突き合わせに使える文字がありません。');

    const accountId = int(input.accountId ?? 0);
    const accountNo = blank(input.accountNo);

    /* 同じ名義を別の取引先が持っていないか。持っていると、どちらに付けるか決まらない */
    const conflicts = await this.db.query(this.#accountSelect + `
WHERE a.NormalizedName = @Norm AND a.IsActive = 1 AND a.AccountId <> @Id
  AND (@AccountNo IS NULL OR a.AccountNo IS NULL OR a.AccountNo = @AccountNo);`,
      { Norm: normalized, Id: accountId, AccountNo: accountNo });

    const conflict = conflicts.map(mapAccount).find((a) => a.partnerCode !== partnerCode);
    if (conflict) {
      throw new BusinessError(
        `同じ名義が ${conflict.partnerCode} ${conflict.partnerName} に登録されています。`
        + 'どちらの入金か決まらなくなるため、口座番号まで入れて区別してください。');
    }

    const p = {
      Id: accountId,
      Partner: partnerCode,
      Name: payerName,
      Norm: normalized,
      Bank: blank(input.bankCode),
      Branch: blank(input.branchCode),
      Type: blank(input.accountType),
      No: accountNo,
      Source: input.source === SourceLearned ? SourceLearned : SourceManual,
      Active: input.isActive === false ? 0 : 1,
      User: actor.userId,
    };

    if (accountId === 0) {
      const id = int(await this.db.scalar(`
INSERT INTO dbo.m_partner_account
 (PartnerCode, PayerName, NormalizedName, BankCode, BranchCode, AccountType, AccountNo,
  Source, IsActive, CreatedByUserId)
OUTPUT INSERTED.AccountId
VALUES (@Partner, @Name, @Norm, @Bank, @Branch, @Type, @No, @Source, @Active, @User);`, p));

      await this.audit.log(actor, 'EB_ACCOUNT_SAVE', 'm_partner_account', String(id),
        `${partnerCode} / ${payerName}`);
      return { accountId: id };
    }

    await this.db.execute(`
UPDATE dbo.m_partner_account
   SET PartnerCode = @Partner, PayerName = @Name, NormalizedName = @Norm,
       BankCode = @Bank, BranchCode = @Branch, AccountType = @Type, AccountNo = @No,
       Source = @Source, IsActive = @Active
 WHERE AccountId = @Id;`, p);

    await this.audit.log(actor, 'EB_ACCOUNT_SAVE', 'm_partner_account', String(accountId),
      `${partnerCode} / ${payerName}`);

    return { accountId };
  }

  async deleteAccount(actor, accountId) {
    this.#requireAccounting(actor);

    const used = int(await this.db.scalar(
      'SELECT COUNT(*) FROM dbo.t_eb_line WHERE MatchedAccountId = @Id;', { Id: accountId }));

    if (used > 0) {
      /* 取り込んだ行から参照されている場合は、消さずに使用しないへ倒す */
      await this.db.execute('UPDATE dbo.m_partner_account SET IsActive = 0 WHERE AccountId = @Id;',
        { Id: accountId });
      await this.audit.log(actor, 'EB_ACCOUNT_DISABLE', 'm_partner_account', String(accountId),
        `取込 ${used} 件から参照されているため無効化`);
      return;
    }

    await this.db.execute('DELETE FROM dbo.m_partner_account WHERE AccountId = @Id;', { Id: accountId });
    await this.audit.log(actor, 'EB_ACCOUNT_DELETE', 'm_partner_account', String(accountId));
  }

  /*--- 取り込み ---------------------------------------------*/

  /** 読むだけ。取り込む前に中身を見せるために使う。 */
  async preview(buffer, formatCode) {
    const format = await this.getFormat(formatCode);
    if (!format) throw new BusinessError(`取込形式 ${formatCode} が見つかりません。`);

    return Reader.read(buffer, format);
  }

  /**
   * ファイルを取り込み、入金の行だけを残して突合まで行う。
   * 出金・0 円・日付の読めない行は取り込まない (理由を warnings に残す)。
   */
  async import(actor, { buffer, fileName, formatCode }) {
    this.#requireAccounting(actor);

    const format = await this.getFormat(formatCode);
    if (!format) throw new BusinessError(`取込形式 ${formatCode} が見つかりません。`);

    const hash = crypto.createHash('sha256').update(buffer).digest('hex');

    const already = await this.db.first(`
SELECT ImportNo, ImportedAt FROM dbo.t_eb_import WHERE FileHash = @Hash AND Status <> N'CANCELED';`,
      { Hash: hash });

    if (already) {
      throw new BusinessError(
        `同じ内容のファイルが ${str(already.ImportedAt)} に ${textOf(already.ImportNo)} で取り込まれています。`);
    }

    const read = Reader.read(buffer, format);
    const result = {
      totalCount: read.records.length,
      depositCount: 0,
      skippedCount: read.skippedCount,
      autoCount: 0,
      unknownCount: 0,
      totalAmount: 0,
      warnings: [...read.warnings],
    };

    /* 取り込む行を選ぶ。ここで落としたものは後から見えないので、必ず理由を残す */
    const deposits = [];
    for (const rec of read.records) {
      for (const e of rec.errors) result.warnings.push(`${rec.lineNo} 行目 : ${e}`);

      const inOut = Reader.text(rec, Reader.Targets.InOut);
      if (inOut && format.depositValue && inOut !== format.depositValue) {
        result.skippedCount += 1;
        continue;
      }

      const amount = Reader.money(rec, Reader.Targets.Amount);
      if (amount <= 0) {
        result.warnings.push(`${rec.lineNo} 行目 : 金額が 0 のため取り込みません。`);
        result.skippedCount += 1;
        continue;
      }

      // C# 版・Java 版と同じく不具合を修正: 説明では「日付の読めない行は取り込まない」としているが、取り込もうとしていた。
      // ブラウザ版では読めなかった文字がそのまま勘定日 (DATE 列) に入り、取込全体が SQL のエラーで止まっていた
      // (C# 版では入金伝票が今日の日付で計上されていた)。理由を残して読み飛ばす。
      if (!isIsoDate(Reader.text(rec, Reader.Targets.ValueDate))) {
        result.warnings.push(`${rec.lineNo} 行目 : 勘定日を読めないため取り込みません。`);
        result.skippedCount += 1;
        continue;
      }

      deposits.push(rec);
    }

    result.depositCount = deposits.length;
    result.totalAmount = deposits.reduce((s, r) => s + Reader.money(r, Reader.Targets.Amount), 0);

    if (deposits.length === 0) {
      throw new BusinessError('取り込める入金の行がありませんでした。形式の設定を確認してください。');
    }

    const accounts = await this.listAccounts();
    const header = read.header;

    const { importId, importNo } = await this.db.transaction(async (tx) => {
      // 採番は yyyy-MM-dd の文字列で渡す (Date をそのまま渡すと番号が壊れる)
      const no = await nextNo(tx, 'EB', today());

      const id = int(await tx.scalar(`
INSERT INTO dbo.t_eb_import
 (ImportNo, FormatCode, FileName, FileHash,
  SelfBankCode, SelfBankName, SelfBranchCode, SelfBranchName,
  SelfAccountType, SelfAccountNo, SelfAccountName,
  TotalCount, TotalAmount, Status, ImportedByUserId)
OUTPUT INSERTED.ImportId
VALUES (@No, @Format, @File, @Hash,
        @BankCode, @BankName, @BranchCode, @BranchName,
        @AccType, @AccNo, @AccName, @Count, @Amount, @Status, @User);`, {
        No: no, Format: format.formatCode, File: cut(fileName, 260), Hash: hash,
        BankCode: Reader.text(header, Reader.Targets.SelfBankCode),
        BankName: Reader.text(header, Reader.Targets.SelfBankName),
        BranchCode: Reader.text(header, Reader.Targets.SelfBranchCode),
        BranchName: Reader.text(header, Reader.Targets.SelfBranchName),
        AccType: Reader.text(header, Reader.Targets.SelfAccountType),
        AccNo: Reader.text(header, Reader.Targets.SelfAccountNo),
        AccName: Reader.text(header, Reader.Targets.SelfAccountName),
        Count: deposits.length, Amount: result.totalAmount,
        Status: ImportImported, User: actor.userId,
      }));

      for (const rec of deposits) {
        const payerName = Reader.text(rec, Reader.Targets.PayerName);
        const line = {
          lineNo: rec.lineNo,
          valueDate: Reader.text(rec, Reader.Targets.ValueDate),
          startDate: Reader.text(rec, Reader.Targets.StartDate),
          inOut: Reader.text(rec, Reader.Targets.InOut),
          amount: Reader.money(rec, Reader.Targets.Amount),
          tranType: Reader.text(rec, Reader.Targets.TranType),
          payerName,
          normalizedName: normalize(payerName),
          remitBankName: Reader.text(rec, Reader.Targets.RemitBank),
          remitBranchName: Reader.text(rec, Reader.Targets.RemitBranch),
          remarks: Reader.text(rec, Reader.Targets.Remarks),
          refNo: Reader.text(rec, Reader.Targets.RefNo),
          payerBankCode: Reader.text(rec, Reader.Targets.PayerBankCode),
          payerBranchCode: Reader.text(rec, Reader.Targets.PayerBranchCode),
          payerAccountNo: Reader.text(rec, Reader.Targets.PayerAccountNo),
        };

        const m = match(line, accounts);

        await tx.execute(`
INSERT INTO dbo.t_eb_line
 (ImportId, [LineNo], RawLine, ValueDate, StartDate, InOut, Amount, TranType,
  PayerName, NormalizedName, RemitBankName, RemitBranchName, Remarks, RefNo,
  PayerBankCode, PayerBranchCode, PayerAccountNo,
  MatchStatus, PartnerCode, MatchedAccountId, MatchReason)
VALUES (@Import, @LineNo, @Raw, @ValueDate, @StartDate, @InOut, @Amount, @TranType,
        @Payer, @Norm, @Bank, @Branch, @Remarks, @Ref,
        @PBank, @PBranch, @PAcc, @Status, @Partner, @AccountId, @Reason);`, {
          Import: id, LineNo: line.lineNo, Raw: cut(rec.raw, 500),
          ValueDate: line.valueDate, StartDate: line.startDate,
          InOut: line.inOut, Amount: line.amount, TranType: line.tranType,
          Payer: cut(line.payerName, 80), Norm: cut(line.normalizedName, 80),
          Bank: cut(line.remitBankName, 40), Branch: cut(line.remitBranchName, 40),
          Remarks: cut(line.remarks, 200), Ref: cut(line.refNo, 30),
          PBank: cut(line.payerBankCode, 4), PBranch: cut(line.payerBranchCode, 3),
          PAcc: cut(line.payerAccountNo, 10),
          Status: m.status, Partner: m.partnerCode, AccountId: m.accountId,
          Reason: cut(m.reason, 200),
        });

        if (m.status === MatchAuto) {
          result.autoCount += 1;
          await tx.execute(`
UPDATE dbo.m_partner_account SET MatchCount = MatchCount + 1, LastMatchedAt = SYSDATETIME()
 WHERE AccountId = @Id;`, { Id: m.accountId });
        } else {
          result.unknownCount += 1;
        }
      }

      return { importId: id, importNo: no };
    });

    await this.audit.log(actor, 'EB_IMPORT', 't_eb_import', String(importId),
      `${fileName} / ${deposits.length} 件 / 自動一致 ${result.autoCount}`);

    return { ...result, importId, importNo };
  }

  /*--- 一覧 -------------------------------------------------*/

  async listImports(from = null, to = null) {
    const rows = await this.db.query(`
SELECT i.ImportId, i.ImportNo, i.FormatCode, f.FormatName, i.FileName,
       i.SelfBankName, i.SelfBranchName, i.SelfAccountType, i.SelfAccountNo, i.SelfAccountName,
       i.TotalCount, i.TotalAmount, i.Status, i.ImportedAt, u.UserName AS ImportedByName
FROM dbo.t_eb_import i
JOIN dbo.m_eb_format f ON f.FormatCode = i.FormatCode
LEFT JOIN dbo.m_user u ON u.UserId = i.ImportedByUserId
WHERE (@From IS NULL OR CAST(i.ImportedAt AS DATE) >= @From)
  AND (@To   IS NULL OR CAST(i.ImportedAt AS DATE) <= @To)
ORDER BY i.ImportId DESC;`, { From: from, To: to });

    const imports = rows.map(mapImport);

    for (const imp of imports) {
      const counts = await this.db.query(
        'SELECT MatchStatus, COUNT(*) AS Cnt FROM dbo.t_eb_line WHERE ImportId = @Id GROUP BY MatchStatus;',
        { Id: imp.importId });

      imp.counts = Object.fromEntries(counts.map((c) => [textOf(c.MatchStatus), int(c.Cnt)]));
    }

    return imports;
  }

  #lineSelect = `
SELECT l.LineId, l.ImportId, l.[LineNo], l.ValueDate, l.Amount,
       l.PayerName, l.NormalizedName, l.RemitBankName, l.RemitBranchName, l.Remarks,
       l.PayerBankCode, l.PayerBranchCode, l.PayerAccountNo,
       l.MatchStatus, l.PartnerCode, p.PartnerName, l.MatchReason, l.ReceiptId, rc.ReceiptNo
FROM dbo.t_eb_line l
LEFT JOIN dbo.m_partner p ON p.PartnerCode = l.PartnerCode
LEFT JOIN dbo.t_receipt rc ON rc.ReceiptId = l.ReceiptId`;

  async listLines(importId, matchStatus = null) {
    const rows = await this.db.query(this.#lineSelect + `
WHERE l.ImportId = @Id AND (@Status IS NULL OR l.MatchStatus = @Status)
ORDER BY l.[LineNo];`, { Id: importId, Status: blank(matchStatus) });

    return rows.map(mapLine);
  }

  async getLine(lineId) {
    const row = await this.db.first(this.#lineSelect + ' WHERE l.LineId = @Id;', { Id: lineId });
    return row ? mapLine(row) : null;
  }

  /** 取り込み全体をまたいで、まだ相手の決まっていない行。 */
  async listUnknown() {
    const rows = await this.db.query(this.#lineSelect + `
WHERE l.MatchStatus = @Unknown ORDER BY l.ValueDate, l.LineId;`, { Unknown: MatchUnknown });

    return rows.map(mapLine);
  }

  /*--- 候補 -------------------------------------------------*/

  /**
   * 不明な行に対して、取引先の候補を出す。
   *
   *   ・登録済みの名義との似ている度合い
   *   ・取引先のカナとの似ている度合い (銀行の明細はカナなので、漢字とは比べられない)
   *   ・未入金の請求書。金額がぴったり合えば強く推す
   */
  async candidates(line, max = 10) {
    const minScore = int((await this.master.getConfig('EB_CANDIDATE_MIN_SCORE')) || 40);
    const normalized = line.normalizedName ?? '';

    const best = new Map();

    const consider = (partnerCode, partnerName, score, reason, knownName) => {
      if (score <= 0) return;

      const exist = best.get(partnerCode);
      if (exist) {
        if (score <= exist.score) return;
        exist.score = score;
        exist.reason = reason;
        exist.knownName = knownName;
        return;
      }

      best.set(partnerCode, { partnerCode, partnerName, score, reason, knownName, openAmount: 0, amountMatches: false });
    };

    for (const a of await this.listAccounts()) {
      const score = similarity(normalized, a.normalizedName);
      if (score >= minScore) {
        consider(a.partnerCode, a.partnerName ?? a.partnerCode, score,
          `登録済みの名義に似ています (${a.payerName})`, a.payerName);
      }
    }

    for (const p of await this.master.listPartners()) {
      const byName = similarity(normalized, p.partnerName);
      const byKana = similarity(normalized, p.partnerKana);
      const score = Math.max(byName, byKana);

      if (score >= minScore) {
        consider(p.partnerCode, p.partnerName, score,
          byKana >= byName ? '取引先のカナに似ています' : '取引先名に似ています', null);
      }
    }

    for (const c of [...best.values()]) {
      const open = await this.invoice.listOpenByPartner(c.partnerCode);
      c.openAmount = open.reduce((s, i) => s + i.outstandingAmount, 0);
      c.amountMatches = open.some((i) => i.outstandingAmount === line.amount);

      if (c.amountMatches) {
        c.score = Math.min(100, c.score + 20);
        c.reason += ' / 同じ金額の未入金があります';
      }
    }

    /*--- 名前が似ていなくても、金額がぴったり合う相手は拾う ---*/
    const byAmount = await this.db.query(`
SELECT DISTINCT i.PartnerCode, p.PartnerName
FROM dbo.t_invoice i
JOIN dbo.m_partner p ON p.PartnerCode = i.PartnerCode
WHERE i.Status IN (@Issued, @Partial) AND i.Amount - i.ReceivedAmount = @Amount;`,
      { Issued: Codes.InvIssued, Partial: Codes.InvPartial, Amount: line.amount });

    for (const r of byAmount) {
      const code = textOf(r.PartnerCode);
      if (best.has(code)) continue;

      consider(code, str(r.PartnerName) ?? code, 45,
        '名義は似ていませんが、同じ金額の未入金があります', null);

      const c = best.get(code);
      c.amountMatches = true;
      c.openAmount = (await this.invoice.listOpenByPartner(code))
        .reduce((s, i) => s + i.outstandingAmount, 0);
    }

    return [...best.values()]
      .sort((a, b) => (b.score - a.score) || (Number(b.amountMatches) - Number(a.amountMatches)))
      .slice(0, max);
  }

  /*--- 確定・学習 -------------------------------------------*/

  /**
   * 不明な行に取引先を割り当てる。
   * learn が true のとき、その名義を覚える (次回から自動で一致する)。
   */
  async confirm(actor, lineId, partnerCode, learn = true) {
    this.#requireAccounting(actor);

    const line = await this.getLine(lineId);
    if (!line) throw new BusinessError('対象の明細が見つかりません。');
    if (line.receiptId) throw new BusinessError('入金伝票を作成済みのため、取引先を変えられません。');
    if (!blank(partnerCode)) throw new BusinessError('取引先を選んでください。');

    const partner = await this.master.getPartner(partnerCode);
    if (!partner) throw new BusinessError(`取引先 ${partnerCode} が見つかりません。`);

    let accountId = null;
    if (learn && line.normalizedName) accountId = await this.#learn(actor, line, partnerCode);

    await this.db.execute(`
UPDATE dbo.t_eb_line
   SET MatchStatus = @Status, PartnerCode = @Partner, MatchedAccountId = @AccountId,
       MatchReason = @Reason, ConfirmedAt = SYSDATETIME(), ConfirmedByUserId = @User
 WHERE LineId = @Id;`, {
      Id: lineId, Status: MatchConfirmed, Partner: partnerCode, AccountId: accountId,
      Reason: learn ? '人が確定し、名義を登録しました。' : '人が確定しました (名義は登録していません)。',
      User: actor.userId,
    });

    await this.audit.log(actor, 'EB_CONFIRM', 't_eb_line', String(lineId),
      `${line.payerName} → ${partnerCode} ${partner.partnerName}${learn ? ' (名義を登録)' : ''}`);
  }

  /** 名義を覚える。既に同じ名義があれば使い回す。 */
  async #learn(actor, line, partnerCode) {
    const rows = await this.db.query(this.#accountSelect + `
WHERE a.NormalizedName = @Norm AND a.PartnerCode = @Partner AND a.IsActive = 1;`,
      { Norm: line.normalizedName, Partner: partnerCode });

    if (rows.length > 0) return mapAccount(rows[0]).accountId;

    const saved = await this.saveAccount(actor, {
      partnerCode,
      payerName: line.payerName || line.normalizedName,
      bankCode: line.payerBankCode,
      branchCode: line.payerBranchCode,
      accountNo: line.payerAccountNo,
      source: SourceLearned,
    });

    return saved.accountId;
  }

  /** 取り込まない行にする (自社間の移動・利息など)。 */
  async ignore(actor, lineId, reason = null) {
    this.#requireAccounting(actor);

    const line = await this.getLine(lineId);
    if (!line) throw new BusinessError('対象の明細が見つかりません。');
    if (line.receiptId) throw new BusinessError('入金伝票を作成済みのため、対象外にできません。');

    await this.db.execute(`
UPDATE dbo.t_eb_line
   SET MatchStatus = @Status, PartnerCode = NULL, MatchedAccountId = NULL,
       MatchReason = @Reason, ConfirmedAt = SYSDATETIME(), ConfirmedByUserId = @User
 WHERE LineId = @Id;`, {
      Id: lineId, Status: MatchIgnored,
      Reason: cut(blank(reason) ?? '対象外にしました。', 200), User: actor.userId,
    });

    await this.audit.log(actor, 'EB_IGNORE', 't_eb_line', String(lineId), reason);
  }

  /** 確定を取り消して、不明に戻す。 */
  async reset(actor, lineId) {
    this.#requireAccounting(actor);

    const line = await this.getLine(lineId);
    if (!line) throw new BusinessError('対象の明細が見つかりません。');
    if (line.receiptId) {
      throw new BusinessError('入金伝票を作成済みのため、戻せません。先に入金を取り消してください。');
    }

    await this.db.execute(`
UPDATE dbo.t_eb_line
   SET MatchStatus = @Status, PartnerCode = NULL, MatchedAccountId = NULL,
       MatchReason = N'確定を取り消しました。', ConfirmedAt = NULL, ConfirmedByUserId = NULL
 WHERE LineId = @Id;`, { Id: lineId, Status: MatchUnknown });

    await this.audit.log(actor, 'EB_RESET', 't_eb_line', String(lineId));
  }

  /*--- 入金伝票 ---------------------------------------------*/

  /** その取引先に対して、まだ確定していない入金が押さえている額。 */
  async #reservedByDrafts(partnerCode) {
    const rows = await this.db.query(`
SELECT d.InvoiceId, SUM(d.AppliedAmount) AS Applied
FROM dbo.t_receipt_detail d
JOIN dbo.t_receipt r ON r.ReceiptId = d.ReceiptId
WHERE r.PartnerCode = @Partner AND r.Status = @Draft
GROUP BY d.InvoiceId;`, { Partner: partnerCode, Draft: Codes.RcpDraft });

    return new Map(rows.map((r) => [int(r.InvoiceId), num(r.Applied)]));
  }

  /**
   * 相手の決まった行から入金伝票を作る。
   * 伝票は未確定で作る。仕訳を立てるかは入金の画面で人が決める。
   */
  async createReceipt(actor, lineId) {
    this.#requireAccounting(actor);

    const line = await this.getLine(lineId);
    if (!line) throw new BusinessError('対象の明細が見つかりません。');
    if (line.receiptId) throw new BusinessError(`すでに入金 ${line.receiptNo} を作成しています。`);
    if (!line.canCreateReceipt) {
      throw new BusinessError('取引先が決まっていないか、金額が 0 のため入金を作れません。');
    }

    const formatCode = textOf(await this.db.scalar(
      'SELECT FormatCode FROM dbo.t_eb_import WHERE ImportId = @Id;', { Id: line.importId }));
    const format = await this.getFormat(formatCode);

    /* 入金先は、形式に指定があればそれ。無ければ設定の普通預金 */
    const account = format?.depositAccountCode || await this.master.getConfig('ACC_BANK');
    if (!account) {
      throw new BusinessError('入金先の口座科目が決まっていません。設定 ACC_BANK を確認してください。');
    }

    const autoApply = int((await this.master.getConfig('EB_AUTO_APPLY')) || 1) === 1;

    /* まとめて作ると、同じ金額の行が 2 つあったときに同じ請求書を二重に充当する。
       未確定の入金が押さえている分を引く */
    const details = autoApply
      ? await this.receipt.buildCandidates(line.partnerCode, line.amount,
        await this.#reservedByDrafts(line.partnerCode))
      : [];

    /* save は作った入金そのものを返す */
    const saved = await this.receipt.save(actor, {
      partnerCode: line.partnerCode,
      receiptDate: line.valueDate ?? new Date().toISOString().slice(0, 10),
      depositAccountCode: account,
      amount: line.amount,
      feeAmount: 0,
      remarks: `EB 取込 : ${line.payerName}${line.remarks ? ` / ${line.remarks}` : ''}`,
      details,
    });

    const receiptId = int(saved?.receiptId ?? saved);
    if (!receiptId) throw new BusinessError('入金伝票を作れませんでした。');

    await this.db.execute(
      'UPDATE dbo.t_eb_line SET ReceiptId = @Receipt, MatchStatus = @Status WHERE LineId = @Id;',
      { Id: lineId, Receipt: receiptId, Status: MatchDone });

    await this.audit.log(actor, 'EB_RECEIPT', 't_eb_line', String(lineId),
      `${line.partnerCode} / ${line.amount}`);

    return { receiptId };
  }

  /** 取り込み 1 回ぶんの、作れる行をまとめて入金にする。 */
  async createReceipts(actor, importId) {
    this.#requireAccounting(actor);

    let created = 0;
    const errors = [];

    for (const line of (await this.listLines(importId)).filter((l) => l.canCreateReceipt)) {
      try {
        await this.createReceipt(actor, line.lineId);
        created += 1;
      } catch (e) {
        /* 1 行の失敗で全部を止めない。作れたものは作り、残りを画面に出す */
        errors.push(`${line.lineNo} 行目 (${line.payerName}) : ${e.message}`);
      }
    }

    if (created > 0) {
      await this.db.execute(`
UPDATE dbo.t_eb_import SET Status = @Status
 WHERE ImportId = @Id
   AND NOT EXISTS (SELECT 1 FROM dbo.t_eb_line
                    WHERE ImportId = @Id AND MatchStatus IN (@Unknown, @Auto, @Confirmed));`, {
        Id: importId, Status: ImportDone,
        Unknown: MatchUnknown, Auto: MatchAuto, Confirmed: MatchConfirmed,
      });
    }

    await this.audit.log(actor, 'EB_RECEIPTS', 't_eb_import', String(importId),
      `作成 ${created} 件 / 失敗 ${errors.length} 件`);

    return { created, errors };
  }

  /** 作った入金伝票を取り消す。行は「確定」に戻り、作り直せる。 */
  async cancelReceipt(actor, lineId) {
    this.#requireAccounting(actor);

    const line = await this.getLine(lineId);
    if (!line) throw new BusinessError('対象の明細が見つかりません。');
    if (!line.receiptId) throw new BusinessError('入金伝票を作成していません。');

    /* 先に結び付きを外す。外部キーは ON DELETE SET NULL だが、状態も戻す必要がある */
    await this.db.execute(
      'UPDATE dbo.t_eb_line SET ReceiptId = NULL, MatchStatus = @Status WHERE LineId = @Id;',
      { Id: lineId, Status: MatchConfirmed });

    await this.receipt.delete(actor, line.receiptId);

    await this.audit.log(actor, 'EB_RECEIPT_CANCEL', 't_eb_line', String(lineId), line.receiptNo);
  }

  /** 取り込みを取り消す。入金伝票を作っていない場合だけ。 */
  async cancelImport(actor, importId) {
    this.#requireAccounting(actor);

    const withReceipt = int(await this.db.scalar(
      'SELECT COUNT(*) FROM dbo.t_eb_line WHERE ImportId = @Id AND ReceiptId IS NOT NULL;',
      { Id: importId }));

    if (withReceipt > 0) {
      throw new BusinessError(`入金伝票を ${withReceipt} 件作成しているため、取り消せません。`);
    }

    await this.db.execute('DELETE FROM dbo.t_eb_import WHERE ImportId = @Id;', { Id: importId });
    await this.audit.log(actor, 'EB_IMPORT_CANCEL', 't_eb_import', String(importId));
  }

  /*--- 見本 -------------------------------------------------*/

  /**
   * いまの未入金の請求書から、取り込みの見本になるファイルの中身を作る。
   * 銀行のファイルが手元に無くても動きを確かめられるようにするためのもの。
   */
  async buildSample(format, maxLines = 8) {
    const rows = await this.db.query(`
SELECT TOP (@Max) p.PartnerName, p.PartnerKana, i.Amount - i.ReceivedAmount AS Outstanding
FROM dbo.t_invoice i
JOIN dbo.m_partner p ON p.PartnerCode = i.PartnerCode
WHERE i.Status IN (@Issued, @Partial) AND i.Amount - i.ReceivedAmount > 0
ORDER BY i.InvoiceDate;`,
      { Max: maxLines, Issued: Codes.InvIssued, Partial: Codes.InvPartial });

    if (rows.length === 0) throw new BusinessError('未入金の請求書がないため、見本を作れません。');

    const open = rows.map((r) => ({
      name: textOf(r.PartnerName),
      kana: str(r.PartnerKana),
      amount: num(r.Outstanding),
    }));

    const today = new Date();
    const stamp = (pattern) => {
      const y = today.getFullYear();
      const m = String(today.getMonth() + 1).padStart(2, '0');
      const d = String(today.getDate()).padStart(2, '0');
      if (pattern.startsWith('yyyy')) return pattern.replace('yyyy', String(y)).replace('MM', m).replace('dd', d);
      return pattern.replace('yy', String(y).slice(2)).replace('MM', m).replace('dd', d);
    };

    if (format.fileFormat !== Reader.FileFormats.Fixed) {
      const delimiter = format.delimiter || (format.fileFormat === Reader.FileFormats.Tsv ? '\t' : ',');
      const lines = [];

      if (format.hasHeaderLine) lines.push(['勘定日', '入出金区分', '金額', '振込依頼人名', '摘要'].join(delimiter));

      for (const o of open) {
        lines.push([
          stamp(format.dateFormat),
          format.depositValue ?? '1',
          String(Math.round(o.amount)),
          toHalfWidthKana(o.kana ?? o.name).trim(),
          'ﾌﾘｺﾐ',
        ].join(delimiter));
      }
      return lines;
    }

    /*--- 固定長 ---*/
    const put = (buffer, field, value) => {
      if (!field?.startPos || !field.fieldLength) return;
      const text = String(value).slice(0, field.fieldLength).padEnd(field.fieldLength);
      for (let i = 0; i < text.length && field.startPos - 1 + i < buffer.length; i += 1) {
        buffer[field.startPos - 1 + i] = text[i];
      }
    };

    const fieldOf = (targets, target) =>
      format.fields.find((f) => f.targetField === target
        && (f.recordType === Reader.RecordTypes.Header) === (targets === 'HEADER'));

    const header = Array.from({ length: 200 }, () => ' ');
    header[0] = (format.headerRecordValue ?? '1')[0];
    put(header, fieldOf('HEADER', Reader.Targets.SelfBankCode), '0001');
    put(header, fieldOf('HEADER', Reader.Targets.SelfBankName), 'ﾐﾎﾝｷﾞﾝｺｳ');
    put(header, fieldOf('HEADER', Reader.Targets.SelfBranchCode), '001');
    put(header, fieldOf('HEADER', Reader.Targets.SelfBranchName), 'ﾎﾝﾃﾝ');
    put(header, fieldOf('HEADER', Reader.Targets.SelfAccountType), '1');
    put(header, fieldOf('HEADER', Reader.Targets.SelfAccountNo), '1234567');
    put(header, fieldOf('HEADER', Reader.Targets.SelfAccountName), 'ｻﾝﾌﾟﾙｸｳﾁｮｳｾﾂﾋﾞ(ｶ');

    const lines = [header.join('')];

    for (const o of open) {
      const row = Array.from({ length: 200 }, () => ' ');
      row[0] = (format.dataRecordValue ?? '2')[0];

      const amountField = fieldOf('DATA', Reader.Targets.Amount);
      const payerField = fieldOf('DATA', Reader.Targets.PayerName);

      put(row, fieldOf('DATA', Reader.Targets.ValueDate), stamp(format.dateFormat));
      put(row, fieldOf('DATA', Reader.Targets.StartDate), stamp(format.dateFormat));
      put(row, fieldOf('DATA', Reader.Targets.InOut), format.depositValue ?? '1');
      if (amountField) {
        put(row, amountField, String(Math.round(o.amount)).padStart(amountField.fieldLength, '0'));
      }
      if (payerField) put(row, payerField, kana(o.kana ?? o.name, payerField.fieldLength));
      put(row, fieldOf('DATA', Reader.Targets.RemitBank), 'ﾐﾎﾝｷﾞﾝｺｳ');
      put(row, fieldOf('DATA', Reader.Targets.RemitBranch), 'ﾎﾝﾃﾝ');

      lines.push(row.join(''));
    }

    lines.push('8' + '0'.repeat(199));
    lines.push('9' + ' '.repeat(199));
    return lines;
  }
}

/** 読み取りで正規化した勘定日 (yyyy-MM-dd) として正しい日付か。 */
function isIsoDate(v) {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
