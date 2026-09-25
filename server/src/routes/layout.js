/**
 * 表示レイアウト : BI 画面のカードの並びと、帳票の列・用紙の設定。
 *
 * 画面が持っている表をそのまま送り返してもらい、
 * ここで保存済みのレイアウトどおりに並べ替えて Excel にする。
 * 集計をやり直さないので、画面に出ている数字と出力した数字が必ず一致する。
 */

import { Router } from 'express';

import { handler, requireLogin, qStr } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';
import { buildXlsx, buildTable, sheetName } from '../lib/xlsx.js';
import {
  BI_METRICS, REPORTS, PAPER_SIZES, CHART_KINDS, SORT_MODES,
  COLUMN_ALIGNS, VALUE_FORMATS,
  chartKindName, sortModeName, alignName, valueFormatName,
  defaultReportLayout, defaultBiCards, findReport,
} from '../lib/layout-catalog.js';
import { mergeBiWithCatalog } from '../services/layout.js';

export const layoutRouter = Router();
layoutRouter.use(requireLogin);

/*============================================================
 * 選べるものの一覧
 *==========================================================*/

/** 設定画面が最初に読む。指標・帳票・用紙・コード値の名前をまとめて返す。 */
layoutRouter.get('/catalog', handler(async (req, res) => {
  res.json({
    metrics: BI_METRICS,
    reports: REPORTS.map((r) => ({
      key: r.key, name: r.name, category: r.category,
      description: r.description, defaultOrientation: r.defaultOrientation,
      columns: r.columns,
    })),
    papers: PAPER_SIZES,
    chartKinds: CHART_KINDS.map((k) => ({ code: k, name: chartKindName(k) })),
    sortModes: SORT_MODES.map((k) => ({ code: k, name: sortModeName(k) })),
    aligns: COLUMN_ALIGNS.map((k) => ({ code: k, name: alignName(k) })),
    valueFormats: VALUE_FORMATS.map((k) => ({ code: k, name: valueFormatName(k) })),
  });
}));

/*============================================================
 * BI 画面
 *==========================================================*/

/** いま使うレイアウト (画面の描画用)。 */
layoutRouter.get('/bi', handler(async (req, res) => {
  const layout = await req.ctx.layout.resolveBiLayout(req.ctx.user.userId);

  /* 見出しが空のカードは指標の名前を出すので、対応表を添える
     (そのためだけに画面からカタログを読みに行かなくて済む) */
  const metricNames = {};
  for (const m of BI_METRICS) metricNames[m.key] = m.name;

  res.json({ ...layout, metricNames });
}));

/** 設定画面用。保存済みの一覧と、選ぶ候補を足した形で返す。 */
layoutRouter.get('/bi/list', handler(async (req, res) => {
  const list = await req.ctx.layout.listBiLayouts(req.ctx.user.userId);

  res.json({
    layouts: list.map(mergeBiWithCatalog),
    fallback: mergeBiWithCatalog({
      layoutId: 0, layoutName: '既定', ownerUserId: null,
      columnCount: 2, cardHeight: 260, showKpi: true, isDefault: true,
      cards: defaultBiCards(),
    }),
  });
}));

layoutRouter.post('/bi', handler(async (req, res) => {
  const body = req.body ?? {};

  /* 「全社」で保存できるのは管理者だけ。自分のぶんは誰でも変えられる */
  const ownerUserId = body.scope === 'ALL' ? null : req.ctx.user.userId;
  if (ownerUserId === null && !req.ctx.user.isAdmin) {
    throw new BusinessError('全社の設定を変えられるのはシステム管理者だけです。', 403);
  }

  res.json(await req.ctx.layout.saveBiLayout(req.ctx.user, { ...body, ownerUserId }));
}));

layoutRouter.delete('/bi/:id', handler(async (req, res) => {
  await assertOwnBiLayout(req, Number(req.params.id));
  await req.ctx.layout.deleteBiLayout(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

async function assertOwnBiLayout(req, layoutId) {
  const list = await req.ctx.layout.listBiLayouts(req.ctx.user.userId);
  const target = list.find((l) => l.layoutId === layoutId);

  if (!target) throw new BusinessError('対象の設定が見つかりません。', 404);
  if (target.ownerUserId === null && !req.ctx.user.isAdmin) {
    throw new BusinessError('全社の設定を消せるのはシステム管理者だけです。', 403);
  }
}

/*============================================================
 * 帳票
 *==========================================================*/

layoutRouter.get('/report/:reportKey', handler(async (req, res) => {
  res.json(await req.ctx.layout.resolveReportLayout(req.params.reportKey, req.ctx.user.userId));
}));

layoutRouter.get('/report/:reportKey/list', handler(async (req, res) => {
  const key = req.params.reportKey;
  if (!findReport(key)) throw new BusinessError(`知らない帳票です : ${key}`);

  res.json({
    layouts: await req.ctx.layout.listReportLayouts(key, req.ctx.user.userId),
    fallback: defaultReportLayout(key),
  });
}));

layoutRouter.post('/report', handler(async (req, res) => {
  const body = req.body ?? {};

  const ownerUserId = body.scope === 'ALL' ? null : req.ctx.user.userId;
  if (ownerUserId === null && !req.ctx.user.isAdmin) {
    throw new BusinessError('全社の設定を変えられるのはシステム管理者だけです。', 403);
  }

  res.json(await req.ctx.layout.saveReportLayout(req.ctx.user, { ...body, ownerUserId }));
}));

layoutRouter.delete('/report/:reportKey/:id', handler(async (req, res) => {
  const layoutId = Number(req.params.id);
  const list = await req.ctx.layout.listReportLayouts(req.params.reportKey, req.ctx.user.userId);
  const target = list.find((l) => l.layoutId === layoutId);

  if (!target) throw new BusinessError('対象の設定が見つかりません。', 404);
  if (target.ownerUserId === null && !req.ctx.user.isAdmin) {
    throw new BusinessError('全社の設定を消せるのはシステム管理者だけです。', 403);
  }

  await req.ctx.layout.deleteReportLayout(req.ctx.user, layoutId);
  res.json({ ok: true });
}));

/*============================================================
 * Excel 出力
 *==========================================================*/

/**
 * 画面の表をそのまま受け取り、.xlsx にして返す。
 *
 *   reportKey  : どの帳票として整えるか
 *   title      : 表題 (レイアウトに表題があればそちらが勝つ)
 *   subtitle   : 絞り込みの内容など
 *   columnKeys : 画面が持っている列の並び
 *   rows       : columnKeys と同じ並びの値の配列
 *   layout     : 画面で編集中のレイアウト (省略すると保存済みのものを使う)
 */
layoutRouter.post('/xlsx', handler(async (req, res) => {
  const body = req.body ?? {};
  const reportKey = String(body.reportKey ?? '');

  if (!findReport(reportKey)) throw new BusinessError(`知らない帳票です : ${reportKey}`);

  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (rows.length > 100000) {
    throw new BusinessError('一度に出力できるのは 100,000 行までです。条件を絞ってください。');
  }

  const layout = body.layout
    ? { ...defaultReportLayout(reportKey), ...body.layout, reportKey }
    : await req.ctx.layout.resolveReportLayout(reportKey, req.ctx.user.userId);

  const table = buildTable(layout, {
    title: body.title ?? findReport(reportKey).name,
    subtitle: body.subtitle ?? null,
    columnKeys: body.columnKeys ?? [],
    rows,
  });

  if (table.columns.length === 0) {
    throw new BusinessError('出力する列がありません。[レイアウト] で出す列を選んでください。');
  }

  const buffer = buildXlsx(table, layout);

  /* ファイル名は日本語を含むので、RFC 5987 の形で渡す。
     古い閲覧ソフト向けに、ASCII だけの名前も添える。 */
  const name = `${sheetName(table.title)}_${stampForFileName()}.xlsx`;

  res.setHeader('Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition',
    `attachment; filename="report.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.setHeader('Content-Length', String(buffer.length));

  res.end(buffer);
}));

function stampForFileName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

/*============================================================
 * 名前だけ引きたいとき
 *==========================================================*/

layoutRouter.get('/report-name', handler(async (req, res) => {
  const key = qStr(req, 'key') ?? '';
  res.json({ key, name: findReport(key)?.name ?? key });
}));
