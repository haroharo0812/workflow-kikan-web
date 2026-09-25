/** EDI 連携 : 定義・実行・実行ログ。 */

import { Router } from 'express';
import { handler, requireAdmin, requireLogin, qBool, qStr } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';
import * as Edi from '../services/edi-codes.js';

export const ediRouter = Router();
ediRouter.use(requireLogin);

/** 画面で使う選択肢。コードと表示名の対応をサーバー側にそろえておく。 */
ediRouter.get('/options', handler(async (_req, res) => {
  const opts = (values, name) => values.map((v) => ({ value: v, label: name(v) }));

  res.json({
    directions: [
      { value: Edi.Inbound, label: '受信 (取込)' },
      { value: Edi.Outbound, label: '送信 (拡張枠)' },
    ],
    dataTypes: opts([Edi.DataPurchaseOrder, Edi.DataOrderReceipt], Edi.DataTypeName),
    fileFormats: [
      { value: Edi.FormatCsv, label: 'CSV' },
      { value: Edi.FormatTsv, label: 'TSV' },
      { value: Edi.FormatFixed, label: '固定長' },
    ],
    encodings: [
      { value: Edi.EncodingUtf8, label: 'UTF-8' },
      { value: Edi.EncodingShiftJis, label: 'Shift_JIS' },
    ],
    sourceTypes: opts(
      [Edi.SourceLocalFolder, Edi.SourceFtp, Edi.SourceSftp, Edi.SourceHttps], Edi.SourceTypeName),
    afterActions: opts([Edi.AfterMove, Edi.AfterDelete, Edi.AfterNone], Edi.AfterActionName),
    scheduleTypes: opts([Edi.ScheduleManual, Edi.ScheduleInterval, Edi.ScheduleDaily], Edi.ScheduleTypeName),
    fieldTypes: opts([Edi.TypeString, Edi.TypeNumber, Edi.TypeAmount, Edi.TypeDate], Edi.FieldTypeName),
    targets: {
      [Edi.DataPurchaseOrder]: Edi.targetsFor(Edi.DataPurchaseOrder),
      [Edi.DataOrderReceipt]: Edi.targetsFor(Edi.DataOrderReceipt),
    },
  });
}));

/*--- 定義 ---*/

ediRouter.get('/interfaces', handler(async (req, res) => {
  res.json(await req.ctx.edi.listInterfaces(qBool(req, 'activeOnly'), qBool(req, 'withFields')));
}));

ediRouter.get('/interfaces/:code', handler(async (req, res) => {
  const def = await req.ctx.edi.getInterface(req.params.code);
  if (!def) throw new BusinessError('対象の連携が見つかりません。', 404);
  res.json(def);
}));

ediRouter.post('/interfaces/validate', handler(async (req, res) => {
  res.json(req.ctx.edi.validate(normalize(req.body)));
}));

ediRouter.post('/interfaces', requireAdmin, handler(async (req, res) => {
  res.json(await req.ctx.edi.saveInterface(req.ctx.user, normalize(req.body), true));
}));

ediRouter.put('/interfaces/:code', requireAdmin, handler(async (req, res) => {
  res.json(await req.ctx.edi.saveInterface(
    req.ctx.user, { ...normalize(req.body), interfaceCode: req.params.code }, false));
}));

ediRouter.delete('/interfaces/:code', requireAdmin, handler(async (req, res) => {
  await req.ctx.edi.deleteInterface(req.ctx.user, req.params.code);
  res.json({ ok: true });
}));

/*--- 実行 ---*/

ediRouter.post('/interfaces/:code/run', handler(async (req, res) => {
  res.json(await req.ctx.edi.runNow(req.ctx.user, req.params.code));
}));

/*--- 実行ログ ---*/

ediRouter.get('/jobs', handler(async (req, res) => {
  res.json(await req.ctx.edi.searchJobs({
    from: qStr(req, 'from'),
    to: qStr(req, 'to'),
    interfaceCode: qStr(req, 'interfaceCode'),
    status: qStr(req, 'status'),
    failureOnly: qBool(req, 'failureOnly'),
  }));
}));

ediRouter.get('/jobs/:id', handler(async (req, res) => {
  const job = await req.ctx.edi.getJob(Number(req.params.id));
  if (!job) throw new BusinessError('対象の実行ログが見つかりません。', 404);

  job.notifications = await req.ctx.edi.listNotifications(job.jobLogId);
  res.json(job);
}));

ediRouter.post('/notifications/:id/resend', handler(async (req, res) => {
  res.json(await req.ctx.edi.resendNotification(req.ctx.user, Number(req.params.id)));
}));

function normalize(body) {
  const b = body ?? {};
  const num = (v, fallback = null) => (v === '' || v === null || v === undefined ? fallback : Number(v));

  return {
    interfaceCode: String(b.interfaceCode ?? '').trim(),
    interfaceName: b.interfaceName ?? '',
    description: b.description ?? null,
    direction: b.direction ?? Edi.Inbound,
    dataType: b.dataType ?? Edi.DataPurchaseOrder,
    partnerCode: b.partnerCode || null,
    fileFormat: b.fileFormat ?? Edi.FormatCsv,
    fileEncoding: b.fileEncoding ?? Edi.EncodingUtf8,
    delimiter: b.delimiter ?? null,
    quoteChar: b.quoteChar ?? null,
    hasHeaderLine: !!b.hasHeaderLine,
    skipLines: num(b.skipLines, 0),
    skipFooterLines: num(b.skipFooterLines, 0),
    sourceType: b.sourceType ?? Edi.SourceLocalFolder,
    sourcePath: b.sourcePath ?? '',
    filePattern: b.filePattern ?? '*.csv',
    afterAction: b.afterAction ?? Edi.AfterMove,
    archivePath: b.archivePath ?? null,
    scheduleType: b.scheduleType ?? Edi.ScheduleManual,
    intervalMinutes: num(b.intervalMinutes),
    dailyTime: b.dailyTime || null,
    autoPost: !!b.autoPost,
    autoPlaceOrder: !!b.autoPlaceOrder,
    runAsUserId: num(b.runAsUserId, 0),
    notifyEmail: b.notifyEmail ?? null,
    notifyOnSuccess: !!b.notifyOnSuccess,
    isActive: b.isActive !== false,
    displayOrder: num(b.displayOrder, 0),
    fields: (b.fields ?? []).map((f, i) => ({
      fieldNo: i + 1,
      fieldName: f.fieldName ?? '',
      targetField: f.targetField ?? '',
      columnIndex: num(f.columnIndex),
      startPos: num(f.startPos),
      fieldLength: num(f.fieldLength),
      dataType: f.dataType ?? Edi.TypeString,
      fieldFormat: f.fieldFormat ?? null,
      isRequired: !!f.isRequired,
      defaultValue: f.defaultValue ?? null,
      displayOrder: i + 1,
    })),
  };
}
