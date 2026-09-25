/**
 * 一覧に「Excel出力」「印刷」「レイアウト」の 3 つを足す。
 *
 * 画面ごとに書くと同じ処理が 10 か所に散るので、ここにまとめる。
 * 画面がすることは、どの帳票として出すかと、
 * 列キー → 画面のデータ の対応 (fields) を渡すことだけ。
 *
 *   <ReportOutputButtons
 *     reportKey="rep.trial"
 *     title="合計残高試算表"
 *     subtitle="2026年度 4月〜3月"
 *     rows={rows}
 *     fields={{
 *       AccountCode: 'accountCode',
 *       AccountName: 'accountName',
 *       PeriodDebit: (r) => r.periodDebit,
 *     }}
 *   />
 *
 * 列キーは C# 版の ReportCatalog と同じもの。
 * 同じデータベースの設定を両方の版で使うため、ここは合わせる必要がある。
 */

import { useState } from 'react';
import { useSession } from '../api/session.jsx';
import { api } from '../api/client.js';
import { downloadXlsx, printReport } from '../lib/report-output.js';
import { ErrorText, Modal } from './ui.jsx';
import ReportLayoutEditor from './ReportLayoutEditor.jsx';

export function ReportOutputButtons({
  reportKey, title, subtitle, rows, fields, disabled = false,
}) {
  const { user, company } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(false);

  const columnKeys = Object.keys(fields ?? {});
  const empty = (rows ?? []).length === 0;

  /** 画面のデータを、列キーの並びの配列にする。 */
  const toArrays = () => (rows ?? []).map((row) => columnKeys.map((key) => {
    const field = fields[key];
    return typeof field === 'function' ? field(row) : row[field];
  }));

  const onExcel = async () => {
    setBusy(true);
    setError(null);
    try {
      await downloadXlsx({
        reportKey, title, subtitle, columnKeys, rows: toArrays(),
      });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const onPrint = async () => {
    setBusy(true);
    setError(null);
    try {
      const layout = await api.get(`/api/layout/report/${reportKey}`);
      printReport({
        layout,
        title,
        subtitle,
        companyName: company?.companyName,
        columnKeys,
        rows: toArrays(),
      });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="btn" disabled={disabled || empty || busy} onClick={onExcel}>
        Excel出力
      </button>
      <button type="button" className="btn" disabled={disabled || empty || busy} onClick={onPrint}>
        印刷
      </button>
      <button type="button" className="btn" disabled={busy} onClick={() => setEditing(true)}>
        レイアウト
      </button>

      <ErrorText>{error}</ErrorText>

      {editing && (
        <Modal
          title={`帳票レイアウト設定 — ${title}`}
          width={1100}
          onClose={() => setEditing(false)}
        >
          <ReportLayoutEditor reportKey={reportKey} isAdmin={!!user?.isAdmin} />
        </Modal>
      )}
    </>
  );
}
