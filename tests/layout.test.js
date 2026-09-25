/**
 * 表示レイアウト (BI 画面・帳票) の検証。
 *
 * データベースに触らず確かめられるところ ——
 * カタログの整合、Excel の組み立て、印刷用の文書 —— を対象にする。
 *
 * ここには **C# 版との突き合わせ** も入れてある。
 * 2 つの版は同じデータベースの設定を読み書きするので、
 * 指標のキーや帳票の列がずれると、片方で作った設定がもう片方で行方不明になる。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import {
  BI_METRICS, REPORTS, PAPER_SIZES, CHART_KINDS, COLUMN_ALIGNS, VALUE_FORMATS,
  findPaper, findReport, findMetric, defaultBiCards, defaultReportLayout,
  bodyWidthMm, isNumericFormat, visibleColumns,
} from '../server/src/lib/layout-catalog.js';

import {
  buildXlsx, buildTable, buildTotalRow, colName, sheetName,
  excelPaperCode, escapeXml, toNumber, toExcelDate,
} from '../server/src/lib/xlsx.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/*============================================================
 * BI 画面のカタログ
 *==========================================================*/

test('指標のキーは、重複していない', () => {
  const keys = BI_METRICS.map((m) => m.key);
  assert.equal(new Set(keys).size, keys.length);
});

test('指標の既定の形は、その指標で出せる形に入っている', () => {
  // 既定が出せない形だと、設定を開いた瞬間に保存できなくなる
  for (const m of BI_METRICS) assert.ok(m.allowedKinds.includes(m.defaultKind), m.key);
});

test('指標が選べる形は、すべて知っている形である', () => {
  for (const m of BI_METRICS) {
    for (const kind of m.allowedKinds) assert.ok(CHART_KINDS.includes(kind), `${m.key} / ${kind}`);
  }
});

test('何も設定しないときの並びは、今までの画面と同じ 4 枚', () => {
  const visible = defaultBiCards().filter((c) => c.isVisible);

  assert.equal(visible.length, 4);
  assert.deepEqual(visible.map((c) => c.metricKey),
    ['TREND_RE', 'EXPENSE_BREAKDOWN', 'TREND_PROFIT', 'DEPT_REVENUE']);
});

test('既定の並びには、すべての指標の行がある', () => {
  // 隠れていても行があれば、設定画面で出せることに気づける
  const cards = defaultBiCards();
  for (const m of BI_METRICS) assert.ok(cards.some((c) => c.metricKey === m.key), m.key);
});

/*============================================================
 * 帳票のカタログ
 *==========================================================*/

test('帳票のキーは、重複していない', () => {
  const keys = REPORTS.map((r) => r.key);
  assert.equal(new Set(keys).size, keys.length);
});

test('帳票の列のキーは、同じ帳票の中で重複していない', () => {
  // 重なっていると、設定を保存するときに主キーで落ちる
  for (const r of REPORTS) {
    const keys = r.columns.map((c) => c.key);
    assert.equal(new Set(keys).size, keys.length, r.key);
  }
});

test('帳票の列は、どれも知っている寄せ方と書式である', () => {
  for (const r of REPORTS) {
    for (const c of r.columns) {
      assert.ok(COLUMN_ALIGNS.includes(c.align), `${r.key} / ${c.key}`);
      assert.ok(VALUE_FORMATS.includes(c.valueFormat), `${r.key} / ${c.key}`);
    }
  }
});

test('合計する列は、数で持っている列だけ', () => {
  for (const r of REPORTS) {
    for (const c of r.columns.filter((x) => x.isTotal)) {
      assert.ok(isNumericFormat(c.valueFormat), `${r.name} の ${c.caption}`);
    }
  }
});

test('既定のレイアウトの列幅は、用紙に収まっている', () => {
  // 収まらなくても縮めて刷るが、既定でそうなっているのは設計の手落ち
  const over = [];
  for (const r of REPORTS) {
    const layout = defaultReportLayout(r.key);
    const used = visibleColumns(layout).reduce((s, c) => s + c.widthMm, 0);
    if (used > bodyWidthMm(layout) + 0.5) {
      over.push(`${r.name} : ${used} mm > ${bodyWidthMm(layout)} mm`);
    }
  }
  assert.deepEqual(over, []);
});

test('知らない用紙を指定したら、A4 として扱う', () => {
  assert.equal(findPaper('SOMETHING').code, 'A4');
  assert.equal(PAPER_SIZES.length, 6);
});

test('用紙は、縦と横で幅と高さが入れ替わる', () => {
  const layout = {
    paperSize: 'A4', orientation: 'PORTRAIT',
    marginLeftMm: 0, marginRightMm: 0, marginTopMm: 0, marginBottomMm: 0,
  };
  assert.equal(bodyWidthMm(layout), 210);
  assert.equal(bodyWidthMm({ ...layout, orientation: 'LANDSCAPE' }), 297);
});

/*============================================================
 * C# 版との突き合わせ
 *==========================================================*/

/** C# 側のカタログ。文字列として読んで、中の値を拾う。 */
function csharpCatalog() {
  const file = path.resolve(here, '..', '..', 'expense-accounting-system',
    'src', 'ExpenseAccounting.Core', 'Models', 'Catalogs.cs');

  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

test('BI の指標のキーが、C# 版と一致している', (t) => {
  const source = csharpCatalog();
  if (!source) return t.skip('C# 版が同じ場所に無いためスキップします。');

  /* public const string MonthlyProfit = "TREND_PROFIT"; の形で書いてある */
  const keys = [...source.matchAll(/public const string \w+ = "([A-Z_]+)";/g)]
    .map((m) => m[1])
    .filter((k) => !k.startsWith('rep.'));

  for (const m of BI_METRICS) {
    assert.ok(keys.includes(m.key), `C# 版に ${m.key} がありません`);
  }
});

test('帳票のキーと列が、C# 版と一致している', (t) => {
  const source = csharpCatalog();
  if (!source) return t.skip('C# 版が同じ場所に無いためスキップします。');

  for (const r of REPORTS) {
    assert.ok(source.includes(`"${r.key}"`), `C# 版に帳票 ${r.key} がありません`);

    for (const c of r.columns) {
      assert.ok(source.includes(`"${c.key}"`),
        `C# 版の ${r.name} に列 ${c.key} がありません`);
    }
  }
});

test('帳票の名前が、C# 版と一致している', (t) => {
  const source = csharpCatalog();
  if (!source) return t.skip('C# 版が同じ場所に無いためスキップします。');

  for (const r of REPORTS) {
    assert.ok(source.includes(`Name = "${r.name}"`), `C# 版の帳票名が違います : ${r.name}`);
  }
});

/*============================================================
 * 合計行
 *==========================================================*/

function sampleTable() {
  const layout = defaultReportLayout('rep.duesched');
  return {
    title: '期日管理',
    columns: visibleColumns(layout),
    rows: [
      ['2026/04', 3, 1000000, 2, 400000, 600000, 600000],
      ['2026/05', 1, 250000, 4, 900000, -650000, -50000],
    ],
  };
}

test('合計行は、合計する列だけ埋まる', () => {
  const total = buildTotalRow(sampleTable());

  assert.equal(total[0], null);          // 期 (文字)
  assert.equal(total[2], 1250000);       // 入金
  assert.equal(total[4], 1300000);       // 支払
  assert.equal(total[5], -50000);        // 差引
  assert.equal(total[6], null);          // 残高の見込みは足さない
});

test('件数の列も、合計する', () => {
  const total = buildTotalRow(sampleTable());
  assert.equal(total[1], 4);
  assert.equal(total[3], 6);
});

test('合計する列が無ければ、合計行は作らない', () => {
  assert.equal(buildTotalRow({
    columns: [{ columnKey: 'A', valueFormat: 'TEXT', isTotal: false }],
    rows: [['あ']],
  }), null);
});

test('画面から来た文字列の金額も、数として足せる', () => {
  // 画面の表が書式済みの文字列を持っていることがある
  assert.equal(toNumber('1,234'), 1234);
  assert.equal(toNumber('△500'), -500);
  assert.equal(toNumber('—'), null);
  assert.equal(toNumber(null), null);
  assert.equal(toNumber(true), null);
});

/*============================================================
 * Excel
 *==========================================================*/

/** 作った .xlsx を開いて、中の XML を取り出す。 */
function unzip(buffer) {
  const files = {};
  let offset = 0;

  while (offset + 4 <= buffer.length) {
    if (buffer.readUInt32LE(offset) !== 0x04034b50) break;

    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);

    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const start = offset + 30 + nameLength + extraLength;
    const data = buffer.subarray(start, start + compressedSize);

    files[name] = (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
    offset = start + compressedSize;
  }
  return files;
}

function sampleXlsx(overrides = {}) {
  const layout = { ...defaultReportLayout('rep.invoice'), ...overrides };
  const columns = visibleColumns(layout);

  const table = {
    title: '請求一覧',
    subtitle: '2026/04/01 〜 2026/04/30',
    columns,
    rows: [columns.map((c) => {
      if (c.valueFormat === 'MONEY') return 123456;
      if (c.valueFormat === 'DATE') return '2026-04-01';
      return 'あ&い<う>';
    })],
  };

  return { files: unzip(buildXlsx(table, layout)), layout, table };
}

test('決まった部品が、すべて入っている', () => {
  const { files } = sampleXlsx();

  for (const name of [
    '[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml',
    'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml',
  ]) {
    assert.ok(files[name], `${name} が入っていない`);
  }
});

test('金額は、文字ではなく数で書かれる', () => {
  /* ここが CSV との一番の違い。文字で入れると、
     受け取った側で並べ替えも合計もできない */
  const { files } = sampleXlsx();
  const sheet = files['xl/worksheets/sheet1.xml'];

  assert.ok(sheet.includes('<v>123456</v>'));
  assert.ok(!sheet.includes('>123,456<'));
});

test('日付は、Excel の通し番号で書かれる', () => {
  const { files } = sampleXlsx();
  const serial = toExcelDate('2026-04-01');

  assert.ok(files['xl/worksheets/sheet1.xml'].includes(`<v>${serial}</v>`));
});

test('Excel の通し番号は、よく知られた日付と合う', () => {
  // 1900 年の閏年の扱いを間違えると 1 日ずれる
  assert.equal(toExcelDate('2026-04-01'), 46113);
  assert.equal(toExcelDate('2000-01-01'), 36526);
  assert.equal(toExcelDate('ではない'), null);
});

test('記号は、XML として書けるように逃がす', () => {
  const { files } = sampleXlsx();
  assert.ok(files['xl/worksheets/sheet1.xml'].includes('あ&amp;い&lt;う&gt;'));
});

test('制御文字は、落とす', () => {
  // 貼り付けで紛れ込むと、そのままでは開けないファイルになる
  assert.equal(escapeXml('ab'), 'ab');
});

test('用紙と向きが、印刷の設定に入る', () => {
  const { files } = sampleXlsx({ paperSize: 'A3', orientation: 'LANDSCAPE' });
  const sheet = files['xl/worksheets/sheet1.xml'];

  assert.ok(sheet.includes('paperSize="8"'));
  assert.ok(sheet.includes('orientation="landscape"'));
});

test('合計を出さない設定なら、合計行を書かない', () => {
  const { files } = sampleXlsx({ showTotalRow: false });
  assert.ok(!files['xl/worksheets/sheet1.xml'].includes('合計'));
});

test('明細が 0 件でも、ファイルは作れる', () => {
  // 絞り込みの結果が空でも、様式だけ欲しいことがある
  const layout = defaultReportLayout('rep.invoice');
  const files = unzip(buildXlsx(
    { title: '請求一覧', columns: visibleColumns(layout), rows: [] }, layout));

  assert.ok(files['xl/worksheets/sheet1.xml']);
  assert.ok(!files['xl/worksheets/sheet1.xml'].includes('<autoFilter'));
});

test('列の名前は、26 列を越えても続く', () => {
  assert.equal(colName(1), 'A');
  assert.equal(colName(26), 'Z');
  assert.equal(colName(27), 'AA');
  assert.equal(colName(52), 'AZ');
  assert.equal(colName(53), 'BA');
});

test('シート名は、使えない文字を落として 31 文字までにする', () => {
  assert.equal(sheetName('請求/一覧[]'), '請求一覧');
  assert.equal(sheetName('あ'.repeat(40)).length, 31);
  assert.equal(sheetName('   '), '帳票');
});

test('知らない用紙は、A4 の番号にする', () => {
  assert.equal(excelPaperCode('A4'), 9);
  assert.equal(excelPaperCode('KAMI'), 9);
  assert.equal(excelPaperCode('LETTER'), 1);
});

/*============================================================
 * 画面の表 → 出力する表
 *==========================================================*/

test('レイアウトの順に並べ替えられる', () => {
  const layout = defaultReportLayout('rep.pl');
  const table = buildTable(layout, {
    title: '損益計算書',
    columnKeys: ['Amount', 'Label'],     // 画面の並びはレイアウトと逆
    rows: [[1000, '売上高']],
  });

  assert.deepEqual(table.columns.map((c) => c.columnKey), ['Label', 'Amount']);
  assert.deepEqual(table.rows[0], ['売上高', 1000]);
});

test('画面に無い列は、飛ばす', () => {
  // 画面によっては、同じ帳票でも出していない列がある
  const layout = defaultReportLayout('rep.trial');
  const table = buildTable(layout, {
    title: '試算表',
    columnKeys: ['AccountCode', 'AccountName'],
    rows: [['1110', '現金']],
  });

  assert.deepEqual(table.columns.map((c) => c.columnKey), ['AccountCode', 'AccountName']);
  assert.equal(table.rows[0].length, 2);
});

test('レイアウトに表題があれば、そちらを使う', () => {
  const layout = { ...defaultReportLayout('rep.pl'), title: '当社の損益計算書' };
  const table = buildTable(layout, { title: '損益計算書', columnKeys: ['Label'], rows: [] });

  assert.equal(table.title, '当社の損益計算書');
});

/*============================================================
 * スキーマ
 *==========================================================*/

test('レイアウトのスクリプトが、会社ごとの一覧に入っている', async () => {
  const mod = await import('../server/src/services/company-provision.js');
  assert.ok(mod.COMPANY_SCRIPTS.includes('07_layout_schema.sql'));
});

test('レイアウトのスクリプトは、自分のデータベースへ切り替えている', () => {
  const file = path.resolve(here, '..', 'db', '07_layout_schema.sql');
  const sql = fs.readFileSync(file, 'utf8');

  assert.ok(/^\s*USE \[ExpenseAccountingDb\]/im.test(sql));

  /* フィルター付きの索引は QUOTED_IDENTIFIER が ON でないと作れない。
     sqlcmd で流すと OFF で入ってくるため、スクリプト側で明示する */
  assert.ok(/SET QUOTED_IDENTIFIER ON/i.test(sql));
});

test('帳票の機能キーが、スクリプトに入っている', () => {
  const file = path.resolve(here, '..', 'db', '07_layout_schema.sql');
  assert.ok(fs.readFileSync(file, 'utf8').includes("N'rep.layout'"));
});

/*============================================================
 * 印刷用の文書
 *
 * 画面をそのまま刷るとメニューまで紙に出るので、
 * 帳票だけの文書を組み立て直している。その中身を見る。
 *==========================================================*/

test('印刷用の文書に、用紙と余白が入る', async () => {
  const { buildHtml } = await import('../web/src/lib/report-output.js');

  const layout = { ...defaultReportLayout('rep.trial'), paperSize: 'A3', orientation: 'LANDSCAPE' };
  const html = buildHtml({
    layout,
    table: { columns: visibleColumns(layout), rows: [] },
    title: '合計残高試算表',
    companyName: 'サンプル空調設備株式会社',
  });

  assert.match(html, /@page\s*\{[^}]*size:\s*a3 landscape/);
  assert.match(html, /margin:\s*15mm 12mm 15mm 12mm/);
  assert.ok(html.includes('サンプル空調設備株式会社'));
});

test('印刷用の文書は、列の幅をミリで書く', async () => {
  const { buildHtml } = await import('../web/src/lib/report-output.js');

  const layout = defaultReportLayout('rep.pl');
  const html = buildHtml({
    layout,
    table: { columns: visibleColumns(layout), rows: [['売上高', 1000]] },
    title: '損益計算書',
  });

  assert.ok(html.includes('width:110mm'));   // 科目
  assert.ok(html.includes('width:40mm'));    // 金額
});

test('印刷用の文書で、金額はマイナスを三角で書く', async () => {
  const { buildHtml, formatValue } = await import('../web/src/lib/report-output.js');

  assert.equal(formatValue(-1000, 'MONEY'), '△1,000');
  assert.equal(formatValue(1234567, 'MONEY'), '1,234,567');
  assert.equal(formatValue(12.5, 'PERCENT'), '12.5%');
  assert.equal(formatValue('2026-04-01', 'DATE'), '2026/04/01');
  assert.equal(formatValue(null, 'MONEY'), '');

  const layout = defaultReportLayout('rep.pl');
  const html = buildHtml({
    layout,
    table: { columns: visibleColumns(layout), rows: [['当期純損失', -500000]] },
    title: '損益計算書',
  });
  assert.ok(html.includes('△500,000'));
});

test('印刷用の文書に、記号がそのまま混ざらない', async () => {
  const { buildHtml } = await import('../web/src/lib/report-output.js');

  const layout = defaultReportLayout('rep.pl');
  const html = buildHtml({
    layout,
    table: { columns: visibleColumns(layout), rows: [['<script>alert(1)</script>', 0]] },
    title: '損益計算書',
  });

  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('合計を出す設定なら、印刷用の文書にも合計が入る', async () => {
  const { buildHtml, arrange } = await import('../web/src/lib/report-output.js');

  const layout = defaultReportLayout('rep.duesched');
  const table = arrange(layout, {
    columnKeys: ['Bucket', 'InCount', 'InAmount', 'OutCount', 'OutAmount', 'NetAmount', 'Balance'],
    rows: [['2026/04', 3, 1000000, 2, 400000, 600000, 600000]],
  });

  assert.ok(buildHtml({ layout, table, title: '期日管理' }).includes('<tfoot>'));
  assert.ok(!buildHtml({
    layout: { ...layout, showTotalRow: false }, table, title: '期日管理',
  }).includes('<tfoot>'));
});
