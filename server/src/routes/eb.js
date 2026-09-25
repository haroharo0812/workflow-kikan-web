/**
 * EB データ (銀行の入出金明細) の取り込み。
 *
 * ファイルは<b>ブラウザで読んで base64 で送る</b>。
 * multipart を受ける部品を増やさずに済むうえ、Shift_JIS の復号も
 * サーバー側 (TextDecoder) に寄せられるため。
 */

import { Router } from 'express';

import { handler, requireLogin, requireAccounting, qStr, qNum } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';
import * as Reader from '../lib/eb-reader.js';
import { normalize } from '../lib/payer-name.js';

export const ebRouter = Router();
ebRouter.use(requireLogin);

/**
 * 一度に受け取るファイルの上限。
 * base64 は 4/3 に膨らむので、本文の上限 (8MB) に収まる 6MB までにする。
 * 全銀 200 バイトなら 3 万行ぶんで、1 か月の明細としては十分。
 */
const MAX_BYTES = 6 * 1024 * 1024;

function decodeUpload(body) {
  const base64 = String(body?.content ?? '');
  if (!base64) throw new BusinessError('ファイルの中身がありません。');

  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0) throw new BusinessError('ファイルが空です。');
  if (buffer.length > MAX_BYTES) {
    throw new BusinessError(`ファイルが大きすぎます (${Math.round(buffer.length / 1024 / 1024)}MB)。`
      + ' 期間を分けて取り込んでください。');
  }

  return buffer;
}

/*============================================================
 * 選べるもの
 *==========================================================*/

/** 設定画面が最初に読む。項目の受け皿とコード値の名前をまとめて返す。 */
ebRouter.get('/catalog', handler(async (req, res) => {
  res.json({
    dataTargets: Reader.DATA_TARGETS.map(([code, name]) => ({ code, name })),
    headerTargets: Reader.HEADER_TARGETS.map(([code, name]) => ({ code, name })),
    fileFormats: [
      { code: Reader.FileFormats.Fixed, name: '固定長' },
      { code: Reader.FileFormats.Csv, name: 'CSV' },
      { code: Reader.FileFormats.Tsv, name: 'TSV (タブ区切り)' },
    ],
    lengthUnits: [
      { code: Reader.LengthUnits.Byte, name: 'バイト' },
      { code: Reader.LengthUnits.Char, name: '文字' },
    ],
    recordTypes: [
      { code: Reader.RecordTypes.Data, name: '明細' },
      { code: Reader.RecordTypes.Header, name: 'ヘッダー' },
    ],
    dataTypes: [
      { code: Reader.DataTypes.String, name: '文字' },
      { code: Reader.DataTypes.Kana, name: 'カナ' },
      { code: Reader.DataTypes.Number, name: '数値' },
      { code: Reader.DataTypes.Amount, name: '金額' },
      { code: Reader.DataTypes.Date, name: '日付' },
    ],
    encodings: ['SHIFT_JIS', 'UTF-8'],
  });
}));

/*============================================================
 * 形式
 *==========================================================*/

ebRouter.get('/formats', handler(async (req, res) => {
  res.json(await req.ctx.ebImport.listFormats(qStr(req, 'all') !== '1'));
}));

ebRouter.get('/formats/:code', handler(async (req, res) => {
  const format = await req.ctx.ebImport.getFormat(req.params.code);
  if (!format) return res.status(404).json({ error: '対象の形式が見つかりません。' });
  return res.json(format);
}));

ebRouter.post('/formats/validate', handler(async (req, res) => {
  res.json(req.ctx.ebImport.validateFormat(req.body ?? {}));
}));

ebRouter.post('/formats', requireAccounting, handler(async (req, res) => {
  res.json(await req.ctx.ebImport.saveFormat(req.ctx.user, req.body ?? {}));
}));

ebRouter.delete('/formats/:code', requireAccounting, handler(async (req, res) => {
  await req.ctx.ebImport.deleteFormat(req.ctx.user, req.params.code);
  res.json({ ok: true });
}));

/*============================================================
 * 取引先の名義
 *==========================================================*/

ebRouter.get('/accounts', handler(async (req, res) => {
  res.json(await req.ctx.ebImport.listAccounts(qStr(req, 'partnerCode'), qStr(req, 'all') !== '1'));
}));

ebRouter.post('/accounts', requireAccounting, handler(async (req, res) => {
  res.json(await req.ctx.ebImport.saveAccount(req.ctx.user, req.body ?? {}));
}));

ebRouter.delete('/accounts/:id', requireAccounting, handler(async (req, res) => {
  await req.ctx.ebImport.deleteAccount(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/** 入力しながら、突合に使う形を見せるためのもの。 */
ebRouter.get('/normalize', handler(async (req, res) => {
  const name = qStr(req, 'name') ?? '';
  res.json({ name, normalized: normalize(name) });
}));

/*============================================================
 * 取り込み
 *==========================================================*/

/** 取り込む前に中身を見せる。データベースには何も書かない。 */
ebRouter.post('/preview', requireAccounting, handler(async (req, res) => {
  const buffer = decodeUpload(req.body);
  const read = await req.ctx.ebImport.preview(buffer, String(req.body?.formatCode ?? ''));

  res.json({
    header: read.header?.values ?? null,
    warnings: read.warnings,
    skippedCount: read.skippedCount,
    records: read.records.slice(0, 50).map((r) => ({
      lineNo: r.lineNo,
      values: r.values,
      errors: r.errors,
    })),
    totalCount: read.records.length,
  });
}));

ebRouter.post('/import', requireAccounting, handler(async (req, res) => {
  const buffer = decodeUpload(req.body);

  res.json(await req.ctx.ebImport.import(req.ctx.user, {
    buffer,
    fileName: String(req.body?.fileName ?? 'eb.txt'),
    formatCode: String(req.body?.formatCode ?? ''),
  }));
}));

ebRouter.get('/imports', handler(async (req, res) => {
  res.json(await req.ctx.ebImport.listImports(qStr(req, 'from'), qStr(req, 'to')));
}));

ebRouter.get('/imports/:id/lines', handler(async (req, res) => {
  res.json(await req.ctx.ebImport.listLines(Number(req.params.id), qStr(req, 'status')));
}));

ebRouter.delete('/imports/:id', requireAccounting, handler(async (req, res) => {
  await req.ctx.ebImport.cancelImport(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

/** 取り込みをまたいだ、相手の分からない入金。 */
ebRouter.get('/unknown', handler(async (req, res) => {
  res.json(await req.ctx.ebImport.listUnknown());
}));

/*============================================================
 * 明細の操作
 *==========================================================*/

ebRouter.get('/lines/:id/candidates', handler(async (req, res) => {
  const line = await req.ctx.ebImport.getLine(Number(req.params.id));
  if (!line) return res.status(404).json({ error: '対象の明細が見つかりません。' });

  return res.json({
    line,
    candidates: await req.ctx.ebImport.candidates(line, qNum(req, 'max') ?? 10),
  });
}));

ebRouter.post('/lines/:id/confirm', requireAccounting, handler(async (req, res) => {
  await req.ctx.ebImport.confirm(req.ctx.user, Number(req.params.id),
    String(req.body?.partnerCode ?? ''), req.body?.learn !== false);
  res.json({ ok: true });
}));

ebRouter.post('/lines/:id/ignore', requireAccounting, handler(async (req, res) => {
  await req.ctx.ebImport.ignore(req.ctx.user, Number(req.params.id), req.body?.reason);
  res.json({ ok: true });
}));

ebRouter.post('/lines/:id/reset', requireAccounting, handler(async (req, res) => {
  await req.ctx.ebImport.reset(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

ebRouter.post('/lines/:id/receipt', requireAccounting, handler(async (req, res) => {
  res.json(await req.ctx.ebImport.createReceipt(req.ctx.user, Number(req.params.id)));
}));

ebRouter.delete('/lines/:id/receipt', requireAccounting, handler(async (req, res) => {
  await req.ctx.ebImport.cancelReceipt(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

ebRouter.post('/imports/:id/receipts', requireAccounting, handler(async (req, res) => {
  res.json(await req.ctx.ebImport.createReceipts(req.ctx.user, Number(req.params.id)));
}));

/*============================================================
 * 見本
 *==========================================================*/

/**
 * いまの未入金の請求書から、取り込みの見本になるファイルを作る。
 * 銀行のファイルが手元に無くても動きを確かめられるようにするためのもの。
 * <b>実際の入金データではない</b>。
 */
ebRouter.get('/sample/:code', requireAccounting, handler(async (req, res) => {
  const format = await req.ctx.ebImport.getFormat(req.params.code);
  if (!format) throw new BusinessError(`取込形式 ${req.params.code} が見つかりません。`);

  const lines = await req.ctx.ebImport.buildSample(format, qNum(req, 'rows') ?? 8);

  res.json({
    formatCode: format.formatCode,
    fileName: `EB見本_${format.formatCode}_${stamp()}`
      + (format.fileFormat === Reader.FileFormats.Fixed ? '.txt' : '.csv'),
    lines,
  });
}));

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}
