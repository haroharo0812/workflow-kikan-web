/**
 * 一覧を Excel に出す・紙に刷る。
 *
 * 画面が持っている表をそのまま使う。集計をやり直さないので、
 * 画面に出ている数字と、出力した数字が必ず一致する。
 *
 *   Excel : サーバーへ表を送り、.xlsx を作って返してもらう
 *           (ブラウザ側で ZIP を組むと、そのためだけに部品が増える)
 *   印刷  : レイアウトの用紙・余白・列幅を @page と表の幅に写し、
 *           別ウィンドウを開いて印刷にかける
 *
 * どちらも m_report_layout の設定を使うので、同じ形で出る。
 */

/*============================================================
 * 値の見せ方 (C# 版の ReportFormatter と同じ)
 *==========================================================*/

/** 数として読めるなら数値、読めなければ null。 */
export function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return null;

  const s = String(value).replace(/,/g, '').replace(/△/g, '-').trim();
  if (s === '' || !/^-?\d+(\.\d+)?$/.test(s)) return null;

  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** 金額は会計の慣行に合わせ、負数を △ で書く。 */
export function formatValue(value, valueFormat) {
  if (value === null || value === undefined || value === '') return '';

  if (valueFormat === 'MONEY' || valueFormat === 'NUMBER' || valueFormat === 'PERCENT') {
    const n = toNumber(value);
    if (n === null) return String(value);

    if (valueFormat === 'PERCENT') {
      return `${(Math.round(n * 10) / 10).toLocaleString('ja-JP', { minimumFractionDigits: 1 })}%`;
    }
    const text = Math.abs(Math.round(n)).toLocaleString('ja-JP');
    return n < 0 ? `△${text}` : text;
  }

  if (valueFormat === 'DATE') {
    const d = value instanceof Date ? value : new Date(String(value).replace(/\//g, '-'));
    if (Number.isNaN(d.getTime())) return String(value);

    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())}`;
  }

  return String(value);
}

/*============================================================
 * 表の組み立て
 *==========================================================*/

/**
 * 画面の表を、レイアウトどおりに並べ替える。
 * レイアウトにあって画面に無い列は飛ばす。
 */
export function arrange(layout, { columnKeys, rows }) {
  const keys = columnKeys ?? [];

  const picked = (layout.columns ?? [])
    .filter((c) => c.isVisible)
    .sort((a, b) => (a.displayOrder - b.displayOrder) || a.columnKey.localeCompare(b.columnKey))
    .map((c) => ({ column: c, index: keys.indexOf(c.columnKey) }))
    .filter((p) => p.index >= 0);

  return {
    columns: picked.map((p) => p.column),
    rows: (rows ?? []).map((row) => picked.map((p) => row[p.index] ?? null)),
  };
}

/** 合計行。足し上げる列だけ値が入り、ほかは null。 */
export function totalRow(table) {
  if (!table.columns.some((c) => c.isTotal)) return null;

  return table.columns.map((c, i) => {
    if (!c.isTotal) return null;

    let sum = 0;
    for (const row of table.rows) {
      const n = toNumber(row[i]);
      if (n !== null) sum += n;
    }
    return Math.round(sum * 100) / 100;
  });
}

/*============================================================
 * Excel
 *==========================================================*/

/**
 * サーバーに .xlsx を作らせて保存する。
 * 失敗したら、画面に出せるよう Error を投げる。
 */
export async function downloadXlsx({ reportKey, title, subtitle, columnKeys, rows, layout }) {
  const res = await fetch('/api/layout/xlsx', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ reportKey, title, subtitle, columnKeys, rows, layout }),
  });

  if (!res.ok) {
    /* 失敗のときは JSON で理由が返る */
    let message = `出力に失敗しました (${res.status})`;
    try {
      const payload = await res.json();
      if (payload?.error) message = payload.error;
    } catch { /* 本文が読めないときは上の文言のまま */ }
    throw new Error(message);
  }

  const blob = await res.blob();
  const name = fileNameOf(res.headers.get('Content-Disposition'))
    ?? `${title || '帳票'}_${stamp()}.xlsx`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();

  // すぐに revoke するとダウンロードが始まらないことがある
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Content-Disposition から日本語のファイル名を取り出す。 */
function fileNameOf(header) {
  if (!header) return null;

  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try { return decodeURIComponent(star[1]); } catch { /* 壊れていたら既定の名前 */ }
  }

  const plain = /filename="([^"]+)"/i.exec(header);
  return plain ? plain[1] : null;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

/*============================================================
 * 印刷
 *==========================================================*/

/**
 * 別ウィンドウに印刷用の内容を組み立て、印刷にかける。
 *
 * 画面をそのまま刷ると、メニューや絞り込みまで紙に出てしまう。
 * ここで帳票だけの文書を作り直すことで、用紙・余白・列幅を
 * レイアウトの設定どおりにできる (Excel に出したものと同じ形になる)。
 */
export function printReport({ layout, title, subtitle, companyName, columnKeys, rows }) {
  const table = arrange(layout, { columnKeys, rows });
  if (table.columns.length === 0) {
    throw new Error('印刷する列がありません。[レイアウト] で出す列を選んでください。');
  }

  const win = window.open('', '_blank', 'width=1000,height=760');
  if (!win) {
    throw new Error('印刷用の画面を開けませんでした。ブラウザのポップアップの設定を確認してください。');
  }

  win.document.open();
  win.document.write(buildHtml({ layout, table, title, subtitle, companyName }));
  win.document.close();

  /* 中身が組み上がってから印刷にかける。
     すぐ呼ぶと、まだ空の状態で印刷の画面が出ることがある */
  win.onload = () => {
    win.focus();
    win.print();
  };
}

/** 印刷用の文書を組み立てる。 */
export function buildHtml({ layout, table, title, subtitle, companyName }) {
  const heading = layout.title || title || '';
  const total = layout.showTotalRow ? totalRow(table) : null;

  const notes = [];
  if (subtitle) notes.push(subtitle);
  if (layout.headerText) notes.push(layout.headerText);
  if (layout.showPrintedAt) notes.push(`出力 ${printedAt()}`);

  const widths = table.columns.map((c) => Number(c.widthMm) || 25);
  const totalWidth = widths.reduce((a, b) => a + b, 0);

  const head = table.columns
    .map((c, i) => `<th style="width:${widths[i]}mm;${alignStyle(c.align)}">${esc(c.caption || c.columnKey)}</th>`)
    .join('');

  const body = table.rows.map((row, r) => {
    const cells = table.columns
      .map((c, i) => `<td style="${alignStyle(c.align)}">${esc(formatValue(row[i], c.valueFormat))}</td>`)
      .join('');
    const cls = layout.zebraStripe && r % 2 === 1 ? ' class="zebra"' : '';
    return `<tr${cls}>${cells}</tr>`;
  }).join('');

  const foot = total
    ? `<tfoot><tr>${table.columns.map((c, i) => {
      const value = i === 0 && total[i] === null ? '合計' : formatValue(total[i], c.valueFormat);
      return `<td style="${alignStyle(i === 0 && total[i] === null ? 'LEFT' : c.align)}">${esc(value)}</td>`;
    }).join('')}</tr></tfoot>`
    : '';

  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>${esc(heading)}</title>
<style>
  @page {
    size: ${paperCss(layout)};
    margin: ${layout.marginTopMm}mm ${layout.marginRightMm}mm ${layout.marginBottomMm}mm ${layout.marginLeftMm}mm;
  }
  body {
    font-family: "Meiryo UI", "Yu Gothic UI", sans-serif;
    font-size: ${layout.fontSize}pt;
    color: #000;
    margin: 0;
  }
  h1 { font-size: ${Number(layout.fontSize) + 5}pt; margin: 0 0 2mm; }
  .head { display: flex; justify-content: space-between; align-items: baseline; }
  .company { font-size: ${layout.fontSize}pt; color: #555; }
  .notes { font-size: ${Math.max(6, Number(layout.fontSize) - 1.5)}pt; color: #555; margin: 0 0 3mm; }
  table { border-collapse: collapse; width: ${totalWidth}mm; table-layout: fixed; }
  th, td {
    ${layout.gridLines ? 'border: 0.2mm solid #999;' : 'border: none;'}
    padding: 0.8mm 1.2mm;
    overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
    vertical-align: middle;
  }
  th { background: #e8eef5; font-weight: bold; text-align: center; }
  tr.zebra td { background: #f4f7fa; }
  tfoot td { background: #e8eef5; font-weight: bold; border-top: 0.5mm double #666; }
  /* ページをまたいだときに見出しを繰り返す */
  thead { display: ${layout.repeatHeader ? 'table-header-group' : 'table-row-group'}; }
  tfoot { display: table-row-group; }
  tr { break-inside: avoid; }
  .footer { margin-top: 3mm; font-size: ${Math.max(6, Number(layout.fontSize) - 1.5)}pt; color: #555; }
  @media print { .noprint { display: none; } }
</style></head>
<body>
  <div class="head">
    <h1>${esc(heading)}</h1>
    ${layout.showCompanyName && companyName ? `<div class="company">${esc(companyName)}</div>` : ''}
  </div>
  ${notes.length > 0 ? `<p class="notes">${esc(notes.join('　'))}</p>` : ''}

  <table>
    <thead><tr>${head}</tr></thead>
    <tbody>${body || '<tr><td>該当する明細がありません。</td></tr>'}</tbody>
    ${foot}
  </table>

  ${layout.footerText ? `<div class="footer">${esc(layout.footerText)}</div>` : ''}
  ${layout.showPageNo
    ? '<div class="footer">※ ページ番号はブラウザの印刷設定 (ヘッダーとフッター) で付きます。</div>'
    : ''}
</body></html>`;
}

function paperCss(layout) {
  const size = layout.paperSize === 'LETTER' ? 'letter' : layout.paperSize.toLowerCase();
  return `${size} ${layout.orientation === 'LANDSCAPE' ? 'landscape' : 'portrait'}`;
}

function alignStyle(align) {
  if (align === 'RIGHT') return 'text-align:right;';
  if (align === 'CENTER') return 'text-align:center;';
  return 'text-align:left;';
}

function printedAt() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
