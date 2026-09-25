/**
 * 一覧を CSV で書き出す。
 *
 * Excel でそのまま開けるよう UTF-8 の BOM を付ける
 * (付けないと日本語が化ける)。
 */

export function toCsv(rows, columns) {
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const header = columns.map((c) => esc(c.header)).join(',');
  const body = (rows ?? []).map((r) => columns
    .map((c) => esc(c.value ? c.value(r) : r[c.key]))
    .join(','));

  return [header, ...body].join('\r\n');
}

export function downloadCsv(name, rows, columns) {
  const csv = toCsv(rows, columns);
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}_${stamp()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();

  // すぐに revoke するとダウンロードが始まらないことがある
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}
