/**
 * 表示レイアウトの保存と読み出し。
 *
 * BI 画面のカードの並びと、帳票の列・用紙の設定を扱う。
 * どちらも「全社の既定」と「利用者ごと」の 2 段になっていて、
 * 利用者の設定があればそちらを使う。
 *
 * どこにも設定が無ければカタログ (layout-catalog.js) の既定を返す。
 * だから、この表が空のままでも画面は今までどおり動く。
 *
 * C# 版の LayoutService.cs に対応する。同じ表を読み書きするので、
 * 片方で保存した設定はもう片方でもそのまま効く。
 */

import { BusinessError } from '../lib/errors.js';
import { bool, int, num, str, text } from '../db/values.js';
import {
  BI_METRICS, CHART_KINDS, COLUMN_ALIGNS, SORT_MODES, VALUE_FORMATS, PAPER_SIZES,
  ChartKinds, SortModes, ColumnAligns, ValueFormats,
  chartKindName, findMetric, findReport, defaultBiCards, defaultReportLayout,
  isNumericFormat,
} from '../lib/layout-catalog.js';

/*============================================================
 * 行 → 画面の形
 *==========================================================*/

function mapBiLayout(r) {
  return {
    layoutId: int(r.LayoutId),
    layoutName: text(r.LayoutName),
    ownerUserId: r.OwnerUserId === null || r.OwnerUserId === undefined ? null : int(r.OwnerUserId),
    description: str(r.Description),
    columnCount: int(r.ColumnCount),
    cardHeight: int(r.CardHeight),
    showKpi: bool(r.ShowKpi),
    isDefault: bool(r.IsDefault),
    cards: [],
  };
}

function mapBiCard(r) {
  return {
    cardNo: int(r.CardNo),
    metricKey: text(r.MetricKey),
    title: str(r.Title),
    chartKind: text(r.ChartKind),
    topN: int(r.TopN),
    columnSpan: int(r.ColumnSpan),
    showLegend: bool(r.ShowLegend),
    showValue: bool(r.ShowValue),
    sortMode: text(r.SortMode),
    displayOrder: int(r.DisplayOrder),
    isVisible: bool(r.IsVisible),
  };
}

function mapReportLayout(r) {
  return {
    layoutId: int(r.LayoutId),
    reportKey: text(r.ReportKey),
    layoutName: text(r.LayoutName),
    ownerUserId: r.OwnerUserId === null || r.OwnerUserId === undefined ? null : int(r.OwnerUserId),
    title: str(r.Title),
    paperSize: text(r.PaperSize),
    orientation: text(r.Orientation),
    marginTopMm: int(r.MarginTopMm),
    marginBottomMm: int(r.MarginBottomMm),
    marginLeftMm: int(r.MarginLeftMm),
    marginRightMm: int(r.MarginRightMm),
    fontSize: num(r.FontSize),
    headerText: str(r.HeaderText),
    footerText: str(r.FooterText),
    showCompanyName: bool(r.ShowCompanyName),
    showPrintedAt: bool(r.ShowPrintedAt),
    showPageNo: bool(r.ShowPageNo),
    repeatHeader: bool(r.RepeatHeader),
    zebraStripe: bool(r.ZebraStripe),
    gridLines: bool(r.GridLines),
    showTotalRow: bool(r.ShowTotalRow),
    isDefault: bool(r.IsDefault),
    columns: [],
  };
}

function mapReportColumn(r) {
  return {
    columnKey: text(r.ColumnKey),
    caption: str(r.Caption),
    displayOrder: int(r.DisplayOrder),
    widthMm: num(r.WidthMm),
    align: text(r.Align),
    valueFormat: text(r.ValueFormat),
    isVisible: bool(r.IsVisible),
    isTotal: bool(r.IsTotal),
  };
}

/*============================================================
 * カタログとの突き合わせ
 *==========================================================*/

/**
 * 保存済みのレイアウトと、いまのカタログを突き合わせる。
 *
 *   ・カタログに増えた列 → 隠した状態で足す (設定画面で出せる)
 *   ・カタログから消えた列 → 落とす (出しても値が無い)
 */
export function mergeWithCatalog(saved) {
  const def = findReport(saved.reportKey);
  if (!def) return saved;

  const known = new Set(def.columns.map((c) => c.key));
  const columns = saved.columns.filter((c) => known.has(c.columnKey));

  let maxOrder = columns.reduce((m, c) => Math.max(m, c.displayOrder), 0);

  for (const c of def.columns) {
    if (columns.some((x) => x.columnKey === c.key)) continue;

    maxOrder += 10;
    columns.push({
      columnKey: c.key,
      caption: c.caption,
      displayOrder: maxOrder,
      widthMm: c.widthMm,
      align: c.align,
      valueFormat: c.valueFormat,
      isVisible: false,
      isTotal: c.isTotal,
    });
  }

  return { ...saved, columns };
}

/** BI も同じ考え方で、増えた指標を隠した行として足す。 */
export function mergeBiWithCatalog(layout) {
  const cards = (layout.cards ?? []).filter((c) => findMetric(c.metricKey));

  let no = cards.reduce((m, c) => Math.max(m, c.cardNo), 0);
  let order = cards.reduce((m, c) => Math.max(m, c.displayOrder), 0);

  for (const metric of BI_METRICS) {
    if (cards.some((c) => c.metricKey === metric.key)) continue;

    no += 1;
    order += 10;
    cards.push({
      cardNo: no,
      metricKey: metric.key,
      title: null,
      chartKind: metric.defaultKind,
      topN: 0,
      columnSpan: 1,
      showLegend: true,
      showValue: metric.defaultKind === ChartKinds.HorizontalBar
              || metric.defaultKind === ChartKinds.Pie,
      sortMode: SortModes.None,
      displayOrder: order,
      isVisible: false,
    });
  }

  return { ...layout, cards };
}

/*============================================================
 * 本体
 *==========================================================*/

export class LayoutService {
  constructor(db, audit) {
    this.db = db;
    this.audit = audit;
  }

  /*--- BI 画面 ---------------------------------------------*/

  async listBiLayouts(userId) {
    const rows = await this.db.query(`
SELECT LayoutId, LayoutName, OwnerUserId, Description,
       ColumnCount, CardHeight, ShowKpi, IsDefault
FROM dbo.m_bi_layout
WHERE OwnerUserId IS NULL OR OwnerUserId = @User
ORDER BY CASE WHEN OwnerUserId IS NULL THEN 1 ELSE 0 END, LayoutName;`,
      { User: userId ?? null });

    const layouts = rows.map(mapBiLayout);
    for (const l of layouts) l.cards = await this.#biCards(l.layoutId);
    return layouts;
  }

  async #biCards(layoutId) {
    const rows = await this.db.query(`
SELECT CardNo, MetricKey, Title, ChartKind, TopN, ColumnSpan,
       ShowLegend, ShowValue, SortMode, DisplayOrder, IsVisible
FROM dbo.m_bi_layout_card
WHERE LayoutId = @Id
ORDER BY DisplayOrder, CardNo;`, { Id: layoutId });

    return rows.map(mapBiCard);
  }

  /**
   * その利用者が実際に使う BI レイアウト。
   * 自分の既定 → 自分の 1 つめ → 全社の既定 → 全社の 1 つめ → カタログの既定。
   */
  async resolveBiLayout(userId) {
    const all = await this.listBiLayouts(userId);

    const mine = userId ? all.filter((l) => l.ownerUserId === userId) : [];
    const common = all.filter((l) => l.ownerUserId === null);

    const chosen = mine.find((l) => l.isDefault) ?? mine[0]
                ?? common.find((l) => l.isDefault) ?? common[0] ?? null;

    if (chosen && chosen.cards.length > 0) return chosen;

    return {
      layoutId: 0,
      layoutName: '既定',
      ownerUserId: null,
      description: null,
      columnCount: 2,
      cardHeight: 260,
      showKpi: true,
      isDefault: true,
      cards: defaultBiCards(),
    };
  }

  async saveBiLayout(actor, input) {
    const layout = this.#validateBi(input);

    const id = await this.db.transaction(async (tx) => {
      let layoutId = layout.layoutId;

      if (!layoutId) {
        layoutId = int(await tx.scalar(`
INSERT INTO dbo.m_bi_layout
 (LayoutName, OwnerUserId, Description, ColumnCount, CardHeight, ShowKpi, IsDefault)
OUTPUT INSERTED.LayoutId
VALUES (@Name, @Owner, @Desc, @Cols, @Height, @Kpi, @Def);`, {
          Name: layout.layoutName, Owner: layout.ownerUserId, Desc: layout.description,
          Cols: layout.columnCount, Height: layout.cardHeight,
          Kpi: layout.showKpi ? 1 : 0, Def: layout.isDefault ? 1 : 0,
        }));
      } else {
        await tx.execute(`
UPDATE dbo.m_bi_layout
   SET LayoutName = @Name, Description = @Desc, ColumnCount = @Cols,
       CardHeight = @Height, ShowKpi = @Kpi, IsDefault = @Def, UpdatedAt = SYSDATETIME()
 WHERE LayoutId = @Id;`, {
          Id: layoutId, Name: layout.layoutName, Desc: layout.description,
          Cols: layout.columnCount, Height: layout.cardHeight,
          Kpi: layout.showKpi ? 1 : 0, Def: layout.isDefault ? 1 : 0,
        });
      }

      // 既定は持ち主ごとに 1 つ。ほかを降ろす
      if (layout.isDefault) {
        await tx.execute(`
UPDATE dbo.m_bi_layout SET IsDefault = 0
 WHERE LayoutId <> @Id
   AND ((@Owner IS NULL AND OwnerUserId IS NULL) OR OwnerUserId = @Owner);`,
          { Id: layoutId, Owner: layout.ownerUserId });
      }

      // カードは作り直す。数が減ることもあるため、消してから入れ直す
      await tx.execute('DELETE FROM dbo.m_bi_layout_card WHERE LayoutId = @Id;', { Id: layoutId });

      let no = 0;
      for (const c of layout.cards) {
        no += 1;
        await tx.execute(`
INSERT INTO dbo.m_bi_layout_card
 (LayoutId, CardNo, MetricKey, Title, ChartKind, TopN, ColumnSpan,
  ShowLegend, ShowValue, SortMode, DisplayOrder, IsVisible)
VALUES (@Id, @No, @Metric, @Title, @Kind, @Top, @Span, @Legend, @Value, @Sort, @Order, @Vis);`, {
          Id: layoutId, No: no, Metric: c.metricKey, Title: c.title || null,
          Kind: c.chartKind, Top: c.topN, Span: c.columnSpan,
          Legend: c.showLegend ? 1 : 0, Value: c.showValue ? 1 : 0,
          Sort: c.sortMode, Order: c.displayOrder || no * 10, Vis: c.isVisible ? 1 : 0,
        });
      }

      return layoutId;
    });

    await this.audit.log(actor, 'BI_LAYOUT_SAVE', 'm_bi_layout', String(id),
      `${layout.layoutName} / カード ${layout.cards.filter((c) => c.isVisible).length} 枚`);

    return { layoutId: id };
  }

  async deleteBiLayout(actor, layoutId) {
    await this.db.execute('DELETE FROM dbo.m_bi_layout WHERE LayoutId = @Id;', { Id: layoutId });
    await this.audit.log(actor, 'BI_LAYOUT_DELETE', 'm_bi_layout', String(layoutId));
  }

  #validateBi(input) {
    const layout = {
      layoutId: int(input.layoutId ?? 0),
      layoutName: String(input.layoutName ?? '').trim(),
      ownerUserId: input.ownerUserId ?? null,
      description: input.description ?? null,
      columnCount: int(input.columnCount ?? 2),
      cardHeight: int(input.cardHeight ?? 260),
      showKpi: input.showKpi !== false,
      isDefault: input.isDefault === true,
      cards: (input.cards ?? []).map((c, i) => ({
        cardNo: i + 1,
        metricKey: String(c.metricKey ?? ''),
        title: c.title ? String(c.title) : null,
        chartKind: String(c.chartKind ?? ChartKinds.Bar),
        topN: Math.max(0, int(c.topN ?? 0)),
        columnSpan: Math.max(1, int(c.columnSpan ?? 1)),
        showLegend: c.showLegend !== false,
        showValue: c.showValue === true,
        sortMode: String(c.sortMode ?? SortModes.None),
        displayOrder: int(c.displayOrder ?? (i + 1) * 10),
        isVisible: c.isVisible === true,
      })),
    };

    if (!layout.layoutName) throw new BusinessError('レイアウトの名前を入れてください。');

    if (layout.columnCount < 1 || layout.columnCount > 3) {
      throw new BusinessError('横に並べる枚数は 1 〜 3 で指定してください。');
    }
    if (layout.cardHeight < 140 || layout.cardHeight > 800) {
      throw new BusinessError('カードの高さは 140 〜 800 で指定してください。');
    }
    if (!layout.cards.some((c) => c.isVisible)) {
      throw new BusinessError('表示するカードが 1 枚もありません。');
    }

    for (const c of layout.cards) {
      const metric = findMetric(c.metricKey);
      if (!metric) throw new BusinessError(`知らない指標です : ${c.metricKey}`);

      if (!CHART_KINDS.includes(c.chartKind)) {
        throw new BusinessError(`知らない表示形式です : ${c.chartKind}`);
      }
      if (!metric.allowedKinds.includes(c.chartKind)) {
        throw new BusinessError(`${metric.name} は ${chartKindName(c.chartKind)} では出せません。`);
      }
      if (!SORT_MODES.includes(c.sortMode)) {
        throw new BusinessError(`知らない並べ方です : ${c.sortMode}`);
      }
      if (c.columnSpan > layout.columnCount) {
        throw new BusinessError(
          `${metric.name} の占める列数 (${c.columnSpan}) が、並べる枚数 (${layout.columnCount}) を超えています。`);
      }
    }

    return layout;
  }

  /*--- 帳票 -------------------------------------------------*/

  async listReportLayouts(reportKey, userId) {
    const rows = await this.db.query(`
SELECT LayoutId, ReportKey, LayoutName, OwnerUserId, Title,
       PaperSize, Orientation, MarginTopMm, MarginBottomMm, MarginLeftMm, MarginRightMm,
       FontSize, HeaderText, FooterText, ShowCompanyName, ShowPrintedAt, ShowPageNo,
       RepeatHeader, ZebraStripe, GridLines, ShowTotalRow, IsDefault
FROM dbo.m_report_layout
WHERE ReportKey = @Key
  AND (OwnerUserId IS NULL OR OwnerUserId = @User)
ORDER BY CASE WHEN OwnerUserId IS NULL THEN 1 ELSE 0 END, LayoutName;`,
      { Key: reportKey, User: userId ?? null });

    const layouts = rows.map(mapReportLayout);
    for (const l of layouts) l.columns = await this.#reportColumns(l.layoutId);
    return layouts;
  }

  async #reportColumns(layoutId) {
    const rows = await this.db.query(`
SELECT ColumnKey, Caption, DisplayOrder, WidthMm, Align, ValueFormat, IsVisible, IsTotal
FROM dbo.m_report_layout_column
WHERE LayoutId = @Id
ORDER BY DisplayOrder, ColumnKey;`, { Id: layoutId });

    return rows.map(mapReportColumn);
  }

  /**
   * その帳票で実際に使うレイアウト。
   * 自分の既定 → 自分の 1 つめ → 全社の既定 → 全社の 1 つめ → カタログの既定。
   */
  async resolveReportLayout(reportKey, userId) {
    if (!findReport(reportKey)) throw new BusinessError(`知らない帳票です : ${reportKey}`);

    const all = await this.listReportLayouts(reportKey, userId);

    const mine = userId ? all.filter((l) => l.ownerUserId === userId) : [];
    const common = all.filter((l) => l.ownerUserId === null);

    const chosen = mine.find((l) => l.isDefault) ?? mine[0]
                ?? common.find((l) => l.isDefault) ?? common[0] ?? null;

    if (!chosen || chosen.columns.length === 0) return defaultReportLayout(reportKey);

    return mergeWithCatalog(chosen);
  }

  async saveReportLayout(actor, input) {
    const layout = this.#validateReport(input);

    const id = await this.db.transaction(async (tx) => {
      let layoutId = layout.layoutId;
      const params = {
        Key: layout.reportKey, Name: layout.layoutName, Owner: layout.ownerUserId,
        Title: layout.title || null,
        Paper: layout.paperSize, Orient: layout.orientation,
        MT: layout.marginTopMm, MB: layout.marginBottomMm,
        ML: layout.marginLeftMm, MR: layout.marginRightMm,
        Font: layout.fontSize,
        Header: layout.headerText || null, Footer: layout.footerText || null,
        Comp: layout.showCompanyName ? 1 : 0,
        Printed: layout.showPrintedAt ? 1 : 0,
        PageNo: layout.showPageNo ? 1 : 0,
        Repeat: layout.repeatHeader ? 1 : 0,
        Zebra: layout.zebraStripe ? 1 : 0,
        Grid: layout.gridLines ? 1 : 0,
        Total: layout.showTotalRow ? 1 : 0,
        Def: layout.isDefault ? 1 : 0,
      };

      if (!layoutId) {
        layoutId = int(await tx.scalar(`
INSERT INTO dbo.m_report_layout
 (ReportKey, LayoutName, OwnerUserId, Title, PaperSize, Orientation,
  MarginTopMm, MarginBottomMm, MarginLeftMm, MarginRightMm, FontSize,
  HeaderText, FooterText, ShowCompanyName, ShowPrintedAt, ShowPageNo,
  RepeatHeader, ZebraStripe, GridLines, ShowTotalRow, IsDefault)
OUTPUT INSERTED.LayoutId
VALUES (@Key, @Name, @Owner, @Title, @Paper, @Orient,
        @MT, @MB, @ML, @MR, @Font,
        @Header, @Footer, @Comp, @Printed, @PageNo,
        @Repeat, @Zebra, @Grid, @Total, @Def);`, params));
      } else {
        await tx.execute(`
UPDATE dbo.m_report_layout
   SET LayoutName = @Name, Title = @Title, PaperSize = @Paper, Orientation = @Orient,
       MarginTopMm = @MT, MarginBottomMm = @MB, MarginLeftMm = @ML, MarginRightMm = @MR,
       FontSize = @Font, HeaderText = @Header, FooterText = @Footer,
       ShowCompanyName = @Comp, ShowPrintedAt = @Printed, ShowPageNo = @PageNo,
       RepeatHeader = @Repeat, ZebraStripe = @Zebra, GridLines = @Grid,
       ShowTotalRow = @Total, IsDefault = @Def, UpdatedAt = SYSDATETIME()
 WHERE LayoutId = @Id;`, { ...params, Id: layoutId });
      }

      if (layout.isDefault) {
        await tx.execute(`
UPDATE dbo.m_report_layout SET IsDefault = 0
 WHERE LayoutId <> @Id AND ReportKey = @Key
   AND ((@Owner IS NULL AND OwnerUserId IS NULL) OR OwnerUserId = @Owner);`,
          { Id: layoutId, Key: layout.reportKey, Owner: layout.ownerUserId });
      }

      await tx.execute('DELETE FROM dbo.m_report_layout_column WHERE LayoutId = @Id;',
        { Id: layoutId });

      for (const c of layout.columns) {
        await tx.execute(`
INSERT INTO dbo.m_report_layout_column
 (LayoutId, ColumnKey, Caption, DisplayOrder, WidthMm, Align, ValueFormat, IsVisible, IsTotal)
VALUES (@Id, @Key, @Caption, @Order, @Width, @Align, @Fmt, @Vis, @Total);`, {
          Id: layoutId, Key: c.columnKey, Caption: c.caption || null,
          Order: c.displayOrder, Width: c.widthMm, Align: c.align, Fmt: c.valueFormat,
          Vis: c.isVisible ? 1 : 0, Total: c.isTotal ? 1 : 0,
        });
      }

      return layoutId;
    });

    await this.audit.log(actor, 'REPORT_LAYOUT_SAVE', 'm_report_layout', String(id),
      `${findReport(layout.reportKey)?.name ?? layout.reportKey} / ${layout.layoutName}`);

    return { layoutId: id };
  }

  async deleteReportLayout(actor, layoutId) {
    await this.db.execute('DELETE FROM dbo.m_report_layout WHERE LayoutId = @Id;', { Id: layoutId });
    await this.audit.log(actor, 'REPORT_LAYOUT_DELETE', 'm_report_layout', String(layoutId));
  }

  #validateReport(input) {
    const layout = {
      layoutId: int(input.layoutId ?? 0),
      reportKey: String(input.reportKey ?? ''),
      layoutName: String(input.layoutName ?? '').trim(),
      ownerUserId: input.ownerUserId ?? null,
      title: input.title ? String(input.title).trim() : null,
      paperSize: String(input.paperSize ?? 'A4'),
      orientation: String(input.orientation ?? 'PORTRAIT'),
      marginTopMm: int(input.marginTopMm ?? 15),
      marginBottomMm: int(input.marginBottomMm ?? 15),
      marginLeftMm: int(input.marginLeftMm ?? 12),
      marginRightMm: int(input.marginRightMm ?? 12),
      fontSize: num(input.fontSize ?? 9),
      headerText: input.headerText ? String(input.headerText).trim() : null,
      footerText: input.footerText ? String(input.footerText).trim() : null,
      showCompanyName: input.showCompanyName !== false,
      showPrintedAt: input.showPrintedAt !== false,
      showPageNo: input.showPageNo !== false,
      repeatHeader: input.repeatHeader !== false,
      zebraStripe: input.zebraStripe === true,
      gridLines: input.gridLines !== false,
      showTotalRow: input.showTotalRow !== false,
      isDefault: input.isDefault === true,
      columns: (input.columns ?? []).map((c, i) => ({
        columnKey: String(c.columnKey ?? ''),
        caption: c.caption ? String(c.caption) : null,
        displayOrder: int(c.displayOrder ?? (i + 1) * 10),
        widthMm: Math.min(200, Math.max(5, num(c.widthMm ?? 25))),
        align: String(c.align ?? ColumnAligns.Left),
        valueFormat: String(c.valueFormat ?? ValueFormats.Text),
        isVisible: c.isVisible === true,
        isTotal: c.isTotal === true,
      })),
    };

    if (!layout.layoutName) throw new BusinessError('レイアウトの名前を入れてください。');

    const def = findReport(layout.reportKey);
    if (!def) throw new BusinessError(`知らない帳票です : ${layout.reportKey}`);

    if (!layout.columns.some((c) => c.isVisible)) {
      throw new BusinessError('出力する列が 1 つもありません。');
    }
    if (!PAPER_SIZES.some((p) => p.code === layout.paperSize)) {
      throw new BusinessError(`知らない用紙です : ${layout.paperSize}`);
    }
    if (layout.orientation !== 'PORTRAIT' && layout.orientation !== 'LANDSCAPE') {
      throw new BusinessError(`知らない向きです : ${layout.orientation}`);
    }
    if (layout.fontSize < 6 || layout.fontSize > 20) {
      throw new BusinessError('文字の大きさは 6 〜 20 pt で指定してください。');
    }
    for (const mm of [layout.marginTopMm, layout.marginBottomMm,
                      layout.marginLeftMm, layout.marginRightMm]) {
      if (mm < 0 || mm > 60) throw new BusinessError('余白は 0 〜 60 mm で指定してください。');
    }

    const known = new Set(def.columns.map((c) => c.key));
    for (const c of layout.columns) {
      if (!known.has(c.columnKey)) {
        throw new BusinessError(`${def.name} に無い列です : ${c.columnKey}`);
      }
      if (!COLUMN_ALIGNS.includes(c.align)) {
        throw new BusinessError(`知らない寄せ方です : ${c.align}`);
      }
      if (!VALUE_FORMATS.includes(c.valueFormat)) {
        throw new BusinessError(`知らない書式です : ${c.valueFormat}`);
      }
      if (c.isTotal && !isNumericFormat(c.valueFormat)) {
        throw new BusinessError(`${c.caption || c.columnKey} は文字の列なので、合計できません。`);
      }
    }

    return layout;
  }
}
