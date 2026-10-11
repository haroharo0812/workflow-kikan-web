/**
 * EDI 連携。C# 版の EdiService に対応する。
 *
 * 取引先からのファイル (発注データ・検収データ) を決めた形式で読み取り、
 * 発注や検収として取り込む。取得方法・データ種別は拡張枠を持ち、
 * 設定だけできて実行は拒否するものを分けている。
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { bool, dateOnly, dateTime, int, intOrNull, num, str, text } from '../db/values.js';
import { BusinessError } from '../lib/errors.js';
import { MailNotifier, splitAddresses } from '../lib/mail.js';
import * as Edi from './edi-codes.js';
import * as Codes from '../lib/codes.js';
import { readEdiFile } from './edi-reader.js';

const INTERFACE_SELECT = `
SELECT i.InterfaceCode, i.InterfaceName, i.Description, i.Direction, i.DataType,
       i.PartnerCode, p.PartnerName, i.FileFormat, i.FileEncoding, i.Delimiter, i.QuoteChar,
       i.HasHeaderLine, i.SkipLines, i.SkipFooterLines,
       i.SourceType, i.SourcePath, i.FilePattern, i.AfterAction, i.ArchivePath,
       i.ScheduleType, i.IntervalMinutes, i.DailyTime, i.NextRunAt, i.RunningSince,
       i.AutoPost, i.AutoPlaceOrder, i.RunAsUserId, u.UserName AS RunAsUserName,
       i.NotifyEmail, i.NotifyOnSuccess, i.IsActive, i.DisplayOrder, i.LastRunAt, i.LastStatus
FROM dbo.m_edi_interface i
LEFT JOIN dbo.m_partner p ON p.PartnerCode = i.PartnerCode
INNER JOIN dbo.m_user u ON u.UserId = i.RunAsUserId`;

const FIELD_SELECT = `
SELECT InterfaceCode, FieldNo, FieldName, TargetField, ColumnIndex, StartPos, FieldLength,
       DataType, FieldFormat, IsRequired, DefaultValue, DisplayOrder
FROM dbo.m_edi_field`;

const JOB_SELECT = `
SELECT j.JobLogId, j.InterfaceCode, i.InterfaceName, j.TriggeredBy, j.StartedAt, j.FinishedAt,
       j.Status, j.FileCount, j.RecordCount, j.SuccessCount, j.ErrorCount, j.Message,
       j.RunByUserId, u.UserName AS RunByName
FROM dbo.t_edi_job_log j
INNER JOIN dbo.m_edi_interface i ON i.InterfaceCode = j.InterfaceCode
LEFT JOIN dbo.m_user u ON u.UserId = j.RunByUserId`;

function shapeInterface(r) {
  const def = {
    interfaceCode: text(r.InterfaceCode),
    interfaceName: text(r.InterfaceName),
    description: str(r.Description),
    direction: text(r.Direction),
    dataType: text(r.DataType),
    partnerCode: str(r.PartnerCode),
    partnerName: str(r.PartnerName),
    fileFormat: text(r.FileFormat),
    fileEncoding: text(r.FileEncoding),
    delimiter: str(r.Delimiter),
    quoteChar: str(r.QuoteChar),
    hasHeaderLine: bool(r.HasHeaderLine),
    skipLines: int(r.SkipLines),
    skipFooterLines: int(r.SkipFooterLines),
    sourceType: text(r.SourceType),
    sourcePath: text(r.SourcePath),
    filePattern: text(r.FilePattern),
    afterAction: text(r.AfterAction),
    archivePath: str(r.ArchivePath),
    scheduleType: text(r.ScheduleType),
    intervalMinutes: intOrNull(r.IntervalMinutes),
    dailyTime: timeText(r.DailyTime),
    nextRunAt: dateTime(r.NextRunAt),
    runningSince: dateTime(r.RunningSince),
    autoPost: bool(r.AutoPost),
    autoPlaceOrder: bool(r.AutoPlaceOrder),
    runAsUserId: int(r.RunAsUserId),
    runAsUserName: str(r.RunAsUserName),
    notifyEmail: str(r.NotifyEmail),
    notifyOnSuccess: bool(r.NotifyOnSuccess),
    isActive: bool(r.IsActive),
    displayOrder: int(r.DisplayOrder),
    lastRunAt: dateTime(r.LastRunAt),
    lastStatus: str(r.LastStatus),
    fields: [],
  };

  def.dataTypeName = Edi.DataTypeName(def.dataType);
  def.sourceTypeName = Edi.SourceTypeName(def.sourceType);
  def.scheduleTypeName = Edi.ScheduleTypeName(def.scheduleType);
  def.lastStatusName = def.lastStatus ? Edi.StatusName(def.lastStatus) : '';
  def.scheduleText = scheduleText(def);
  def.isFixedLength = def.fileFormat === Edi.FormatFixed;
  def.unsupported = Edi.unsupportedReason(def);
  return def;
}

function shapeField(r) {
  return {
    interfaceCode: text(r.InterfaceCode),
    fieldNo: int(r.FieldNo),
    fieldName: text(r.FieldName),
    targetField: text(r.TargetField),
    columnIndex: intOrNull(r.ColumnIndex),
    startPos: intOrNull(r.StartPos),
    fieldLength: intOrNull(r.FieldLength),
    dataType: text(r.DataType),
    fieldFormat: str(r.FieldFormat),
    isRequired: bool(r.IsRequired),
    defaultValue: str(r.DefaultValue),
    displayOrder: int(r.DisplayOrder),
  };
}

function shapeJob(r) {
  const status = text(r.Status);
  const trigger = text(r.TriggeredBy);
  return {
    jobLogId: int(r.JobLogId),
    interfaceCode: text(r.InterfaceCode),
    interfaceName: str(r.InterfaceName),
    triggeredBy: trigger,
    triggeredByName: Edi.TriggerName(trigger),
    startedAt: dateTime(r.StartedAt),
    finishedAt: dateTime(r.FinishedAt),
    status,
    statusName: Edi.StatusName(status),
    isFailure: status === Edi.StatusFailed || status === Edi.StatusPartial,
    fileCount: int(r.FileCount),
    recordCount: int(r.RecordCount),
    successCount: int(r.SuccessCount),
    errorCount: int(r.ErrorCount),
    message: str(r.Message),
    runByUserId: intOrNull(r.RunByUserId),
    runByName: str(r.RunByName),
    files: [],
  };
}

export class EdiService {
  constructor(db, audit, master, order, smtp) {
    this.db = db;
    this.audit = audit;
    this.master = master;
    this.order = order;
    this.mail = new MailNotifier(smtp);
  }

  /*--- インターフェース定義の参照 ---*/

  async listInterfaces(activeOnly = false, withFields = false) {
    const rows = await this.db.query(`${INTERFACE_SELECT}
WHERE (@ActiveOnly = 0 OR i.IsActive = 1)
ORDER BY i.DisplayOrder, i.InterfaceCode;`, { ActiveOnly: activeOnly ? 1 : 0 });

    const list = rows.map(shapeInterface);

    if (withFields) {
      const fields = await this.listAllFields();
      for (const i of list) i.fields = fields.filter((f) => f.interfaceCode === i.interfaceCode);
    }
    return list;
  }

  async getInterface(code, withFields = true) {
    const row = await this.db.first(`${INTERFACE_SELECT} WHERE i.InterfaceCode = @C;`, { C: code });
    if (!row) return null;

    const def = shapeInterface(row);
    if (withFields) def.fields = await this.listFields(code);
    return def;
  }

  async listFields(interfaceCode) {
    const rows = await this.db.query(
      `${FIELD_SELECT} WHERE InterfaceCode = @C ORDER BY DisplayOrder, FieldNo;`, { C: interfaceCode });
    return rows.map(shapeField);
  }

  async listAllFields() {
    const rows = await this.db.query(`${FIELD_SELECT} ORDER BY InterfaceCode, DisplayOrder, FieldNo;`);
    return rows.map(shapeField);
  }

  /*--- 入力チェック ---*/

  validate(def) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    if (!String(def.interfaceCode ?? '').trim()) err('連携コード', '連携コードを入力してください。');
    if (!String(def.interfaceName ?? '').trim()) err('連携名', '連携名を入力してください。');
    if (!String(def.sourcePath ?? '').trim()) err('取得元', '取得元のフォルダを指定してください。');
    if (!String(def.filePattern ?? '').trim()) {
      err('ファイル名', '対象のファイル名パターンを入力してください (例 *.csv)。');
    }

    if (def.afterAction === Edi.AfterMove && !String(def.archivePath ?? '').trim()) {
      err('処理済みフォルダ', '移動先のフォルダを指定してください。');
    }

    if (def.scheduleType === Edi.ScheduleInterval
      && (def.intervalMinutes === null || def.intervalMinutes === undefined || def.intervalMinutes < 1)) {
      err('実行間隔', '実行間隔 (分) を 1 以上で入力してください。');
    }
    if (def.scheduleType === Edi.ScheduleDaily && !def.dailyTime) {
      err('実行時刻', '実行時刻を入力してください。');
    }

    /*--- レイアウト ---*/
    const fields = def.fields ?? [];
    if (fields.length === 0) err('レイアウト', 'ファイルレイアウトを 1 項目以上定義してください。');

    const isFixed = def.fileFormat === Edi.FormatFixed;
    for (const f of fields) {
      if (!String(f.fieldName ?? '').trim()) err(`項目${f.fieldNo}`, '項目名を入力してください。');
      if (!String(f.targetField ?? '').trim()) err(`項目${f.fieldNo}`, '取り込み先を選択してください。');

      if (isFixed) {
        if (!f.startPos || f.startPos < 1 || !f.fieldLength || f.fieldLength < 1) {
          err(`項目${f.fieldNo}`, '固定長では開始位置と文字数が必要です。');
        }
      } else if (f.columnIndex === null || f.columnIndex === undefined || f.columnIndex < 0) {
        err(`項目${f.fieldNo}`, '列位置を指定してください。');
      }
    }

    const seen = new Map();
    for (const f of fields) {
      const key = String(f.targetField ?? '').toUpperCase();
      if (!key) continue;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    for (const [key, count] of seen) {
      if (count > 1) err('レイアウト', `取り込み先 '${key}' が重複しています。`);
    }

    /*--- 種別ごとの必須項目 ---*/
    const mapped = new Set(fields.map((f) => String(f.targetField ?? '').toUpperCase()));
    for (const t of Edi.targetsFor(def.dataType)) {
      if (t.required && !mapped.has(t.field)) {
        err('レイアウト', `必須の取り込み先「${t.name}」が割り当てられていません。`);
      }
    }

    /*--- 拡張枠 ---*/
    const reason = Edi.unsupportedReason(def);
    if (reason) warn('拡張枠', `${reason} 設定は保存できます。`);

    if (def.sourcePath && def.sourceType === Edi.SourceLocalFolder && !fs.existsSync(def.sourcePath)) {
      warn('取得元', `フォルダが見つかりません : ${def.sourcePath}`);
    }

    return issues;
  }

  /*--- インターフェース定義の保存 ---*/

  async saveInterface(actor, def, isNew) {
    requireAdmin(actor);

    const errors = this.validate(def).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    const p = interfaceParams(def, actor);

    await this.db.transaction(async (tx) => {
      if (isNew) {
        const exists = await tx.scalar(
          'SELECT 1 AS x FROM dbo.m_edi_interface WHERE InterfaceCode = @C;', { C: def.interfaceCode });
        if (exists !== null && exists !== undefined) {
          throw new BusinessError(`連携コード '${def.interfaceCode}' は既に登録されています。`);
        }

        await tx.execute(`
INSERT INTO dbo.m_edi_interface
 (InterfaceCode, InterfaceName, Description, Direction, DataType, PartnerCode,
  FileFormat, FileEncoding, Delimiter, QuoteChar, HasHeaderLine, SkipLines, SkipFooterLines,
  SourceType, SourcePath, FilePattern, AfterAction, ArchivePath,
  ScheduleType, IntervalMinutes, DailyTime, AutoPost, AutoPlaceOrder, RunAsUserId,
  NotifyEmail, NotifyOnSuccess, IsActive, DisplayOrder, UpdatedByUserId)
VALUES (@Code, @Name, @Desc, @Dir, @Type, @Partner,
        @Format, @Enc, @Delim, @Quote, @Header, @Skip, @SkipF,
        @Src, @Path, @Pattern, @After, @Archive,
        @Sched, @Interval, @Daily, @Post, @Place, @RunAs,
        @Notify, @NotifyOk, @Active, @Order, @By);`, p);

        await auditTx(tx, actor, 'EDI_INTERFACE_CREATED', def.interfaceCode, def.interfaceName);
      } else {
        await tx.execute(`
UPDATE dbo.m_edi_interface
SET InterfaceName = @Name, Description = @Desc, Direction = @Dir, DataType = @Type, PartnerCode = @Partner,
    FileFormat = @Format, FileEncoding = @Enc, Delimiter = @Delim, QuoteChar = @Quote,
    HasHeaderLine = @Header, SkipLines = @Skip, SkipFooterLines = @SkipF,
    SourceType = @Src, SourcePath = @Path, FilePattern = @Pattern, AfterAction = @After, ArchivePath = @Archive,
    ScheduleType = @Sched, IntervalMinutes = @Interval, DailyTime = @Daily,
    AutoPost = @Post, AutoPlaceOrder = @Place, RunAsUserId = @RunAs,
    NotifyEmail = @Notify, NotifyOnSuccess = @NotifyOk, IsActive = @Active, DisplayOrder = @Order,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @By
WHERE InterfaceCode = @Code;`, p);

        await auditTx(tx, actor, 'EDI_INTERFACE_UPDATED', def.interfaceCode, def.interfaceName);
      }

      await tx.execute('DELETE FROM dbo.m_edi_field WHERE InterfaceCode = @C;', { C: def.interfaceCode });

      let no = 1;
      const isFixed = def.fileFormat === Edi.FormatFixed;
      for (const f of def.fields) {
        await tx.execute(`
INSERT INTO dbo.m_edi_field
 (InterfaceCode, FieldNo, FieldName, TargetField, ColumnIndex, StartPos, FieldLength,
  DataType, FieldFormat, IsRequired, DefaultValue, DisplayOrder)
VALUES (@C, @No, @Name, @Target, @Col, @Start, @Len, @Type, @Format, @Req, @Default, @Order);`, {
          C: def.interfaceCode, No: no, Name: f.fieldName, Target: f.targetField,
          Col: isFixed ? null : (f.columnIndex ?? null),
          Start: isFixed ? (f.startPos ?? null) : null,
          Len: isFixed ? (f.fieldLength ?? null) : null,
          Type: f.dataType || Edi.TypeString, Format: f.fieldFormat || null,
          Req: !!f.isRequired, Default: f.defaultValue || null, Order: no,
        });
        no++;
      }
    });

    return this.getInterface(def.interfaceCode);
  }

  async deleteInterface(actor, code) {
    requireAdmin(actor);

    await this.db.transaction(async (tx) => {
      const used = int(await tx.scalar(
        'SELECT COUNT(*) AS n FROM dbo.t_edi_job_log WHERE InterfaceCode = @C;', { C: code }));
      if (used > 0) throw new BusinessError('実行ログが残っているため削除できません。無効にしてください。');

      await tx.execute('DELETE FROM dbo.m_edi_field WHERE InterfaceCode = @C;', { C: code });
      await tx.execute('DELETE FROM dbo.m_edi_interface WHERE InterfaceCode = @C;', { C: code });

      await auditTx(tx, actor, 'EDI_INTERFACE_DELETED', code, null);
    });
  }

  /*--- 実行 ---*/

  /**
   * スケジュールが来ているインターフェースを実行する。
   * 同時に動いても二重処理にならないよう、データベース側で 1 件ずつ確保してから実行する。
   */
  async runDue(now = new Date()) {
    const results = [];

    for (;;) {
      const code = await this.#claimNext(now);
      if (!code) break;

      const def = await this.getInterface(code);
      if (!def) continue;

      results.push(await this.#execute(def, Edi.TriggerSchedule, null));
    }
    return results;
  }

  /** 実行対象を 1 件だけ確保する。30 分以上「実行中」のものは異常終了とみなす。 */
  async #claimNext(at) {
    const row = await this.db.first(`
UPDATE TOP (1) dbo.m_edi_interface
SET RunningSince = SYSDATETIME()
OUTPUT INSERTED.InterfaceCode
WHERE IsActive = 1
  AND Direction = N'INBOUND'
  AND ScheduleType <> N'MANUAL'
  AND (NextRunAt IS NULL OR NextRunAt <= @At)
  AND (RunningSince IS NULL OR RunningSince < DATEADD(MINUTE, -30, SYSDATETIME()));`,
      { At: toSqlDateTime(at) });

    return row ? text(row.InterfaceCode) : null;
  }

  /** 1 件のインターフェースを手動で実行する。 */
  async runNow(actor, interfaceCode) {
    requireOperator(actor);

    const def = await this.getInterface(interfaceCode);
    if (!def) throw new BusinessError(`連携 '${interfaceCode}' が見つかりません。`);
    if (def.unsupported) throw new BusinessError(def.unsupported);

    return this.#execute(def, Edi.TriggerManual, actor);
  }

  /** 取得 → 読込 → 取込 → 後処理 → ログ → 通知。 */
  async #execute(def, trigger, runBy) {
    const startedAt = new Date();

    const jobLogId = int(await this.db.scalar(`
INSERT INTO dbo.t_edi_job_log (InterfaceCode, TriggeredBy, StartedAt, Status, RunByUserId)
OUTPUT INSERTED.JobLogId
VALUES (@C, @T, @S, @Status, @U);`, {
      C: def.interfaceCode, T: trigger, S: toSqlDateTime(startedAt),
      Status: Edi.StatusRunning, U: runBy?.userId ?? null,
    }));

    const job = {
      jobLogId,
      interfaceCode: def.interfaceCode,
      interfaceName: def.interfaceName,
      triggeredBy: trigger,
      triggeredByName: Edi.TriggerName(trigger),
      startedAt: toIsoDateTime(startedAt),
      status: Edi.StatusRunning,
      fileCount: 0, recordCount: 0, successCount: 0, errorCount: 0,
      message: '',
      runByUserId: runBy?.userId ?? null,
      runByName: runBy?.userName ?? null,
      files: [],
    };

    const actor = runBy ?? await this.master.getUser(def.runAsUserId);

    try {
      // C# 版・Java 版と同じく不具合を修正: 以前はジョブログを「実行中」で入れたあと、ここで例外を投げて抜けていた。
      // ジョブが実行中のまま残り、連携も 30 分間「実行中」扱いで止まり、予定分のまとめ実行 (edi-runner.js) も
      // その会社の残りを中断していた。失敗として記録し、通知まで行う。
      if (!actor) throw new BusinessError('実行する利用者が見つかりません。');

      if (def.unsupported) throw new BusinessError(def.unsupported);

      const files = collectFiles(def);
      job.fileCount = files.length;

      if (files.length === 0) {
        job.status = Edi.StatusSuccess;
        job.message = '対象のファイルはありませんでした。';
      } else {
        for (const p of files) {
          const fileLog = await this.#processFile(def, actor, jobLogId, p);
          job.files.push(fileLog);
          job.recordCount += fileLog.recordCount;
          job.successCount += fileLog.successCount;
          job.errorCount += fileLog.errorCount;
        }

        job.status = job.errorCount === 0 ? Edi.StatusSuccess
          : job.successCount > 0 ? Edi.StatusPartial : Edi.StatusFailed;

        job.message = `${job.fileCount} ファイル / ${job.recordCount} 行 : `
          + `取込 ${job.successCount} 件, エラー ${job.errorCount} 件`;
      }
    } catch (e) {
      job.status = Edi.StatusFailed;
      job.message = `${e.name} : ${e.message}`;
    }

    const finishedAt = new Date();
    job.finishedAt = toIsoDateTime(finishedAt);
    job.statusName = Edi.StatusName(job.status);
    job.isFailure = job.status === Edi.StatusFailed || job.status === Edi.StatusPartial;

    await this.db.execute(`
UPDATE dbo.t_edi_job_log
SET FinishedAt = @F, Status = @Status, FileCount = @FC, RecordCount = @RC,
    SuccessCount = @SC, ErrorCount = @EC, Message = @Msg
WHERE JobLogId = @Id;`, {
      Id: jobLogId, F: toSqlDateTime(finishedAt), Status: job.status,
      FC: job.fileCount, RC: job.recordCount, SC: job.successCount, EC: job.errorCount,
      Msg: shorten(job.message, 1000),
    });

    await this.db.execute(`
UPDATE dbo.m_edi_interface
SET LastRunAt = @At, LastStatus = @Status, RunningSince = NULL, NextRunAt = @Next
WHERE InterfaceCode = @C;`, {
      C: def.interfaceCode, At: toSqlDateTime(finishedAt), Status: job.status,
      Next: calculateNextRun(def, finishedAt),
    });

    await this.audit.log(actor, 'EDI_RUN', 'EDI', def.interfaceCode,
      `${def.interfaceName} : ${Edi.StatusName(job.status)} / ${job.message}`);

    await this.#notify(def, job);

    return job;
  }

  /*--- ファイル 1 件の処理 ---*/

  async #processFile(def, actor, jobLogId, filePath) {
    const log = {
      jobLogId,
      fileName: path.basename(filePath),
      filePath,
      fileSize: fs.existsSync(filePath) ? fs.statSync(filePath).size : 0,
      sha256: null,
      status: Edi.StatusSuccess,
      recordCount: 0, successCount: 0, errorCount: 0,
      archivedPath: null,
      message: null,
      processedAt: toIsoDateTime(new Date()),
      errors: [],
    };

    try {
      log.sha256 = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');

      const records = readEdiFile(filePath, def);
      log.recordCount = records.length;

      const result = def.dataType === Edi.DataPurchaseOrder
        ? await this.#importPurchaseOrders(def, actor, records)
        : def.dataType === Edi.DataOrderReceipt
          ? await this.#importOrderReceipts(def, actor, records)
          : (() => { throw new BusinessError(`データ種別 '${def.dataType}' に対応する取込処理がありません。`); })();

      log.successCount = result.success;
      log.errors = result.errors;
      log.errorCount = result.errors.length;
      log.status = result.errors.length === 0 ? Edi.StatusSuccess
        : result.success > 0 ? Edi.StatusPartial : Edi.StatusFailed;
    } catch (e) {
      log.status = Edi.StatusFailed;
      log.message = `${e.name} : ${e.message}`;
      log.errorCount = Math.max(1, log.errorCount);
    }

    // 取込に成功したファイルだけを移動・削除する (失敗したファイルは原因調査のため残す)
    if (log.status !== Edi.StatusFailed) {
      try {
        log.archivedPath = afterProcess(def, filePath);
      } catch (e) {
        log.message = join(log.message, `後処理に失敗 : ${e.message}`);
      }
    }

    log.statusName = Edi.StatusName(log.status);
    await this.#saveFileLog(log);
    return log;
  }

  async #saveFileLog(log) {
    log.fileLogId = int(await this.db.scalar(`
INSERT INTO dbo.t_edi_file_log
 (JobLogId, FileName, FilePath, FileSize, Sha256, Status, RecordCount, SuccessCount, ErrorCount,
  ArchivedPath, Message, ProcessedAt)
OUTPUT INSERTED.FileLogId
VALUES (@Job, @Name, @Path, @Size, @Hash, @Status, @RC, @SC, @EC, @Archive, @Msg, @At);`, {
      Job: log.jobLogId, Name: shorten(log.fileName, 260), Path: shorten(log.filePath, 500),
      Size: log.fileSize, Hash: log.sha256, Status: log.status,
      RC: log.recordCount, SC: log.successCount, EC: log.errorCount,
      Archive: shorten(log.archivedPath, 500), Msg: shorten(log.message, 1000),
      At: log.processedAt.replace('T', ' '),
    }));

    for (const e of log.errors.slice(0, 500)) {
      await this.db.execute(`
INSERT INTO dbo.t_edi_error (FileLogId, [LineNo], FieldName, RawValue, Message)
VALUES (@F, @L, @Field, @Raw, @Msg);`, {
        F: log.fileLogId, L: e.lineNo, Field: shorten(e.fieldName, 60),
        Raw: shorten(e.rawValue, 200), Msg: shorten(e.message, 500) ?? '',
      });
    }
  }

  /*--- 取込 : 発注データ ---*/

  /**
   * 発注データを取り込む。先方伝票番号でまとめ、1 伝票 = 1 発注にする。
   * 同じ取引先・同じ伝票番号が既に取り込まれている場合は読み飛ばす (再取込の防止)。
   */
  async #importPurchaseOrders(def, actor, records) {
    const errors = [];
    let success = 0;

    const accounts = new Map((await this.master.listAccounts(false, true)).map((a) => [a.accountCode, a]));
    const partners = new Map((await this.master.listPartners(false)).map((p) => [p.partnerCode, p]));
    const depts = new Set((await this.master.listDepartments(false, true)).map((d) => d.deptCode));
    const taxes = new Set((await this.master.listTaxClasses(false)).map((t) => t.taxCode));

    const defaultAccount = await this.master.getConfig('EDI_DEFAULT_ORDER_ACCOUNT', '6250');
    const defaultTax = 'T10';

    // 行の変換に失敗したものは、その時点で除外する
    const usable = [];
    for (const r of records) {
      if (r.hasError) { errors.push(...r.errors); continue; }
      usable.push(r);
    }

    const groups = new Map();
    for (const r of usable) {
      const key = r.text(Edi.Target.ExternalNo) ?? '';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }

    for (const [externalNo, group] of groups) {
      const first = group[0];

      if (!externalNo.trim()) {
        errors.push(toError(first, Edi.Target.ExternalNo, '先方伝票番号が空のため取り込めません。'));
        continue;
      }

      const partnerCode = first.text(Edi.Target.PartnerCode) ?? def.partnerCode ?? '';
      const partner = partners.get(partnerCode);
      if (!partner) {
        errors.push(toError(first, Edi.Target.PartnerCode,
          `取引先コード '${partnerCode}' がマスタにありません。`));
        continue;
      }

      const already = str(await this.db.scalar(
        'SELECT OrderNo FROM dbo.t_purchase_order WHERE PartnerCode = @P AND ExternalNo = @E;',
        { P: partner.partnerCode, E: externalNo }));
      if (already) {
        errors.push(toError(first, Edi.Target.ExternalNo,
          `伝票番号 '${externalNo}' は既に ${already} として取り込まれています。`));
        continue;
      }

      const orderDate = first.date(Edi.Target.OrderDate);
      if (!orderDate) {
        errors.push(toError(first, Edi.Target.OrderDate, '発注日を読み取れません。'));
        continue;
      }

      const deptCode = first.text(Edi.Target.DeptCode) ?? actor.deptCode;
      if (!depts.has(deptCode)) {
        errors.push(toError(first, Edi.Target.DeptCode, `部門コード '${deptCode}' がマスタにありません。`));
        continue;
      }

      const order = {
        purchaseOrderId: 0,
        orderNo: '',
        requestId: null, quotationId: null, salesQuotationId: null,
        partnerCode: partner.partnerCode,
        deptCode,
        title: first.text(Edi.Target.Title) ?? `EDI 取込 ${externalNo}`,
        orderDate,
        deliveryDate: first.date(Edi.Target.DeliveryDate),
        deliveryPlace: first.text(Edi.Target.DeliveryPlace),
        paymentTerms: null,
        remarks: join(first.text(Edi.Target.Remarks),
          `EDI 連携 ${def.interfaceCode} / 伝票 ${externalNo}`),
        status: Codes.PoDraft,
        rowVer: null,
        amount: 0, taxAmount: 0, netAmount: 0, deductibleTax: 0, nonDeductibleTax: 0,
        lines: [],
      };

      let lineError = false;

      for (const r of group) {
        const itemName = r.text(Edi.Target.ItemName);
        if (!itemName) {
          errors.push(toError(r, Edi.Target.ItemName, '品名が空です。'));
          lineError = true;
          continue;
        }

        const qty = r.decimal(Edi.Target.Quantity);
        if (qty <= 0) {
          errors.push(toError(r, Edi.Target.Quantity, '数量が 0 以下です。'));
          lineError = true;
          continue;
        }

        const accountCode = r.text(Edi.Target.AccountCode) ?? defaultAccount;
        const account = accounts.get(accountCode);
        if (!account || account.isControl) {
          errors.push(toError(r, Edi.Target.AccountCode, `計上科目 '${accountCode}' が使えません。`));
          lineError = true;
          continue;
        }

        const taxCode = r.text(Edi.Target.TaxCode) ?? defaultTax;
        if (!taxes.has(taxCode)) {
          errors.push(toError(r, Edi.Target.TaxCode, `税区分 '${taxCode}' がマスタにありません。`));
          lineError = true;
          continue;
        }

        order.lines.push({
          lineNo: order.lines.length + 1,
          productCode: null,
          itemName,
          spec: r.text(Edi.Target.Spec),
          quantity: qty,
          unitName: r.text(Edi.Target.UnitName),
          unitPrice: r.decimal(Edi.Target.UnitPrice),
          accountCode,
          deptCode,
          taxCode,
          remarks: null,
          amount: 0, taxAmount: 0, netAmount: 0, deductibleTax: 0, nonDeductibleTax: 0,
        });
      }

      if (lineError || order.lines.length === 0) {
        if (order.lines.length === 0) {
          errors.push(toError(first, null, `伝票 '${externalNo}' に有効な明細がありません。`));
        }
        continue;
      }

      try {
        const saved = await this.order.save(actor, order);

        await this.db.execute(
          'UPDATE dbo.t_purchase_order SET ExternalNo = @E WHERE PurchaseOrderId = @Id;',
          { E: externalNo, Id: saved.purchaseOrderId });

        if (def.autoPlaceOrder) await this.order.placeOrder(actor, saved.purchaseOrderId);

        success++;
      } catch (e) {
        errors.push(toError(first, null, `伝票 '${externalNo}' : ${e.message}`));
      }
    }

    return { success, errors };
  }

  /*--- 取込 : 検収データ ---*/

  /** 検収データを取り込み、発注番号で特定した発注を検収する (仕訳と債務が発生する)。 */
  async #importOrderReceipts(def, actor, records) {
    const errors = [];
    let success = 0;

    for (const r of records) {
      if (r.hasError) { errors.push(...r.errors); continue; }

      const orderNo = r.text(Edi.Target.OrderNo);
      if (!orderNo) {
        errors.push(toError(r, Edi.Target.OrderNo, '発注番号が空です。'));
        continue;
      }

      const receivedDate = r.date(Edi.Target.ReceivedDate);
      if (!receivedDate) {
        errors.push(toError(r, Edi.Target.ReceivedDate, '検収日を読み取れません。'));
        continue;
      }

      const found = await this.db.first(
        'SELECT PurchaseOrderId, Status FROM dbo.t_purchase_order WHERE OrderNo = @No;', { No: orderNo });

      if (!found) {
        errors.push(toError(r, Edi.Target.OrderNo, `発注番号 '${orderNo}' が見つかりません。`));
        continue;
      }

      const status = text(found.Status);
      if (status !== Codes.PoOrdered) {
        errors.push(toError(r, Edi.Target.OrderNo,
          `${orderNo} : ステータスが「${Codes.OrderStatusName(status)}」のため検収できません。`));
        continue;
      }

      try {
        await this.order.receive(actor, int(found.PurchaseOrderId), receivedDate,
          join(r.text(Edi.Target.ReceiptNote), `EDI 連携 ${def.interfaceCode} により検収`),
          def.autoPost);
        success++;
      } catch (e) {
        errors.push(toError(r, null, `${orderNo} : ${e.message}`));
      }
    }

    return { success, errors };
  }

  /*--- 失敗通知 ---*/

  async #notify(def, job) {
    const shouldNotify = job.isFailure || (def.notifyOnSuccess && job.status === Edi.StatusSuccess);
    if (!shouldNotify) return;

    let addresses = splitAddresses(def.notifyEmail);
    if (addresses.length === 0) addresses = this.mail.defaultRecipients;

    const subject = `[${Edi.StatusName(job.status)}] EDI 連携 ${def.interfaceName} (${def.interfaceCode})`;
    const body = buildNotificationBody(def, job);

    const result = await this.mail.send(addresses, subject, body);

    const status = result.sent ? Edi.NotifySent
      : addresses.length === 0 || !this.mail.isConfigured ? Edi.NotifySkipped
        : Edi.NotifyFailed;

    await this.db.execute(`
INSERT INTO dbo.t_edi_notification (JobLogId, ToAddress, Subject, Body, Status, SentAt, ErrorMessage)
VALUES (@Job, @To, @Subject, @Body, @Status, @SentAt, @Err);`, {
      Job: job.jobLogId, To: shorten(addresses.join(', '), 400) ?? '',
      Subject: shorten(subject, 200), Body: body, Status: status,
      SentAt: result.sent ? toSqlDateTime(new Date()) : null,
      Err: shorten(result.errorMessage, 1000),
    });
  }

  /*--- 実行ログの参照 ---*/

  async searchJobs(f = {}) {
    const rows = await this.db.query(`${JOB_SELECT}
WHERE (@From IS NULL OR j.StartedAt >= @From)
  AND (@To IS NULL OR j.StartedAt < DATEADD(DAY, 1, @To))
  AND (@Code IS NULL OR j.InterfaceCode = @Code)
  AND (@Status IS NULL OR j.Status = @Status)
  AND (@FailureOnly = 0 OR j.Status IN (N'FAILED', N'PARTIAL'))
ORDER BY j.StartedAt DESC, j.JobLogId DESC;`, {
      From: f.from || null, To: f.to || null, Code: f.interfaceCode || null,
      Status: f.status || null, FailureOnly: f.failureOnly ? 1 : 0,
    });
    return rows.map(shapeJob);
  }

  async getJob(jobLogId) {
    const row = await this.db.first(`${JOB_SELECT} WHERE j.JobLogId = @Id;`, { Id: jobLogId });
    if (!row) return null;

    const job = shapeJob(row);

    const files = await this.db.query(`
SELECT FileLogId, JobLogId, FileName, FilePath, FileSize, Sha256, Status,
       RecordCount, SuccessCount, ErrorCount, ArchivedPath, Message, ProcessedAt
FROM dbo.t_edi_file_log WHERE JobLogId = @Id ORDER BY FileLogId;`, { Id: jobLogId });

    job.files = files.map((r) => ({
      fileLogId: int(r.FileLogId),
      jobLogId: int(r.JobLogId),
      fileName: text(r.FileName),
      filePath: text(r.FilePath),
      fileSize: num(r.FileSize),
      sha256: str(r.Sha256),
      status: text(r.Status),
      statusName: Edi.StatusName(text(r.Status)),
      recordCount: int(r.RecordCount),
      successCount: int(r.SuccessCount),
      errorCount: int(r.ErrorCount),
      archivedPath: str(r.ArchivedPath),
      message: str(r.Message),
      processedAt: dateTime(r.ProcessedAt),
      errors: [],
    }));

    for (const file of job.files) {
      const errs = await this.db.query(`
SELECT EdiErrorId, FileLogId, [LineNo], FieldName, RawValue, Message
FROM dbo.t_edi_error WHERE FileLogId = @Id ORDER BY [LineNo], EdiErrorId;`, { Id: file.fileLogId });

      file.errors = errs.map((r) => ({
        ediErrorId: int(r.EdiErrorId),
        fileLogId: int(r.FileLogId),
        lineNo: int(r.LineNo),
        fieldName: str(r.FieldName),
        rawValue: str(r.RawValue),
        message: text(r.Message),
      }));
    }

    return job;
  }

  async listNotifications(jobLogId) {
    const rows = await this.db.query(`
SELECT NotificationId, JobLogId, ToAddress, Subject, Status, SentAt, ErrorMessage, CreatedAt, Body
FROM dbo.t_edi_notification WHERE JobLogId = @Id ORDER BY NotificationId;`, { Id: jobLogId });

    return rows.map((r) => ({
      notificationId: int(r.NotificationId),
      jobLogId: int(r.JobLogId),
      toAddress: text(r.ToAddress),
      subject: text(r.Subject),
      body: text(r.Body),
      status: text(r.Status),
      statusName: Edi.NotifyStatusName(text(r.Status)),
      sentAt: dateTime(r.SentAt),
      errorMessage: str(r.ErrorMessage),
      createdAt: dateTime(r.CreatedAt),
    }));
  }

  /** 通知の再送。設定を直したあとに送り直すために使う。 */
  async resendNotification(actor, notificationId) {
    requireOperator(actor);

    const n = await this.db.first(`
SELECT NotificationId, ToAddress, Subject, Body
FROM dbo.t_edi_notification WHERE NotificationId = @Id;`, { Id: notificationId });
    if (!n) throw new BusinessError('対象の通知が見つかりません。');

    const result = await this.mail.send(splitAddresses(text(n.ToAddress)), text(n.Subject), text(n.Body));

    await this.db.execute(`
UPDATE dbo.t_edi_notification
SET Status = @Status, SentAt = @SentAt, ErrorMessage = @Err
WHERE NotificationId = @Id;`, {
      Id: notificationId,
      Status: result.sent ? Edi.NotifySent : Edi.NotifyFailed,
      SentAt: result.sent ? toSqlDateTime(new Date()) : null,
      Err: shorten(result.errorMessage, 1000),
    });

    await this.audit.log(actor, 'EDI_NOTIFICATION_RESENT', 'EDI', notificationId,
      result.sent ? '送信成功' : result.errorMessage ?? '送信失敗');

    return result;
  }
}

/*============================================================
 * 補助
 *==========================================================*/

/** 次回の実行予定。手動のみの場合は null。 */
export function calculateNextRun(def, from) {
  if (def.scheduleType === Edi.ScheduleInterval) {
    const minutes = def.intervalMinutes > 0 ? def.intervalMinutes : 60;
    return toSqlDateTime(new Date(from.getTime() + minutes * 60000));
  }

  if (def.scheduleType === Edi.ScheduleDaily) {
    if (!def.dailyTime) {
      const next = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1);
      return toSqlDateTime(next);
    }
    const [h, m] = String(def.dailyTime).split(':').map(Number);
    let at = new Date(from.getFullYear(), from.getMonth(), from.getDate(), h || 0, m || 0, 0);
    if (at <= from) at = new Date(at.getTime() + 24 * 3600 * 1000);
    return toSqlDateTime(at);
  }

  return null;
}

/** 取得 (拡張枠 : 現在はフォルダのみ)。 */
function collectFiles(def) {
  if (def.sourceType !== Edi.SourceLocalFolder) {
    throw new BusinessError(`取得方法 '${Edi.SourceTypeName(def.sourceType)}' は未実装です。`);
  }
  if (!fs.existsSync(def.sourcePath)) {
    throw new BusinessError(`取得元のフォルダが見つかりません : ${def.sourcePath}`);
  }

  const re = patternToRegExp(def.filePattern);
  return fs.readdirSync(def.sourcePath, { withFileTypes: true })
    .filter((e) => e.isFile() && re.test(e.name))
    .map((e) => e.name)
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
    .map((name) => path.join(def.sourcePath, name));
}

/** `*.csv` のようなワイルドカードを正規表現にする。 */
function patternToRegExp(pattern) {
  const escaped = String(pattern ?? '*')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

function afterProcess(def, filePath) {
  if (def.afterAction === Edi.AfterDelete) {
    fs.unlinkSync(filePath);
    return null;
  }

  if (def.afterAction === Edi.AfterMove) {
    fs.mkdirSync(def.archivePath, { recursive: true });

    const ext = path.extname(filePath);
    const name = path.basename(filePath, ext);
    const dest = path.join(def.archivePath, `${name}_${stamp()}${ext}`);

    fs.renameSync(filePath, dest);
    return dest;
  }

  return null;
}

/** 通知メールの本文。エラーの中身が分かるように先頭 20 件を並べる。 */
export function buildNotificationBody(def, job) {
  const lines = [
    'EDI 連携の実行結果をお知らせします。',
    '',
    `連携        : ${def.interfaceName} (${def.interfaceCode})`,
    `データ種別  : ${Edi.DataTypeName(def.dataType)}`,
    `取得元      : ${def.sourcePath}\\${def.filePattern}`,
    `実行の契機  : ${Edi.TriggerName(job.triggeredBy)}`,
    `開始 / 終了 : ${job.startedAt} 〜 ${job.finishedAt}`,
    `結果        : ${Edi.StatusName(job.status)}`,
    `件数        : ファイル ${job.fileCount} / 行 ${job.recordCount} / `
      + `取込 ${job.successCount} / エラー ${job.errorCount}`,
  ];

  if (job.message) lines.push(`メッセージ  : ${job.message}`);

  for (const file of job.files) {
    lines.push('', `--- ${file.fileName} (${Edi.StatusName(file.status)}) ---`);
    lines.push(`  行 ${file.recordCount} / 取込 ${file.successCount} / エラー ${file.errorCount}`);
    if (file.message) lines.push(`  ${file.message}`);

    for (const e of file.errors.slice(0, 20)) {
      lines.push(`  ${e.lineNo}行目 ${e.fieldName ?? ''} : ${e.message}`);
    }
    if (file.errors.length > 20) {
      lines.push(`  ... 他 ${file.errors.length - 20} 件 (詳細はアプリの EDI 実行ログを参照してください)`);
    }
  }

  lines.push('', '※ このメールはシステムが自動送信しています。');
  return lines.join('\n');
}

function interfaceParams(d, actor) {
  return {
    Code: d.interfaceCode, Name: d.interfaceName, Desc: d.description || null,
    Dir: d.direction, Type: d.dataType, Partner: d.partnerCode || null,
    Format: d.fileFormat, Enc: d.fileEncoding, Delim: d.delimiter || null, Quote: d.quoteChar || null,
    Header: !!d.hasHeaderLine, Skip: Number(d.skipLines ?? 0), SkipF: Number(d.skipFooterLines ?? 0),
    Src: d.sourceType, Path: d.sourcePath, Pattern: d.filePattern,
    After: d.afterAction, Archive: d.archivePath || null,
    Sched: d.scheduleType, Interval: d.intervalMinutes ?? null, Daily: d.dailyTime || null,
    Post: !!d.autoPost, Place: !!d.autoPlaceOrder, RunAs: Number(d.runAsUserId),
    Notify: d.notifyEmail || null, NotifyOk: !!d.notifyOnSuccess,
    Active: !!d.isActive, Order: Number(d.displayOrder ?? 0), By: actor.userId,
  };
}

/** 連携の定義を変更できるのはシステム管理者だけ。 */
function requireAdmin(actor) {
  if (!actor.isAdmin) throw new BusinessError('EDI 連携の設定を変更する権限がありません。');
}

/** 手動実行・再送は経理とシステム管理者。 */
function requireOperator(actor) {
  if (!actor.isAccountingStaff) {
    throw new BusinessError('EDI 連携を実行する権限がありません。経理担当者に依頼してください。');
  }
}

function scheduleText(def) {
  if (def.scheduleType === Edi.ScheduleInterval) return `${def.intervalMinutes} 分ごと`;
  if (def.scheduleType === Edi.ScheduleDaily) {
    return def.dailyTime ? `毎日 ${def.dailyTime}` : '毎日';
  }
  return '手動のみ';
}

function toError(record, field, message) {
  return {
    lineNo: record.lineNo,
    fieldName: field,
    rawValue: record.rawLine.length <= 200 ? record.rawLine : record.rawLine.slice(0, 200),
    message,
  };
}

/** SQL Server の TIME 列を `HH:mm` にする。 */
function timeText(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) {
    const p = (n) => String(n).padStart(2, '0');
    return `${p(v.getHours())}:${p(v.getMinutes())}`;
  }
  const m = /(\d{1,2}):(\d{2})/.exec(String(v));
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : String(v);
}

function toSqlDateTime(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} `
    + `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function toIsoDateTime(d) {
  return toSqlDateTime(d).replace(' ', 'T');
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
    + `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function shorten(s, max) {
  if (s === null || s === undefined) return null;
  const t = String(s);
  return t.length <= max ? t : t.slice(0, max);
}

function join(a, b) {
  return a && String(a).trim() ? `${a} / ${b}` : b;
}

async function auditTx(tx, actor, eventType, targetId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'EDI', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(targetId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}
