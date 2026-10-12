/**
 * 集計から明細へ降りるための共通部品。
 *
 * 集計画面はどれも「会計年度・期間・科目・部門」で数字を出しているので、
 * その座標を渡せば、その数字を作っている仕訳明細が出る。
 *
 * 使い方
 *   const [drill, setDrill] = useState(null);
 *   ...
 *   <DataGrid onRowClick={(r) => setDrill({ title: r.accountName, accountCode: r.accountCode, ... })} />
 *   {drill && <DrillDown {...drill} onClose={() => setDrill(null)} />}
 *
 * 合計が集計の数字と合うかは、画面の下に出して確かめられるようにしている。
 */

import { useState } from 'react';
import { api } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { downloadCsv } from '../lib/csv.js';
import { money } from '../lib/format.js';
import { DataGrid, ErrorText, Loading, Modal } from './ui.jsx';

export function DrillDown({
  title,
  fiscalYear, fromPeriod, toPeriod,
  accountCode, accountFrom, accountTo,
  deptCode, partnerCode, projectId,
  expected,          // 集計側の数字。渡すと突き合わせを表示する
  sources,           // 既定は仕訳だけ
  includeTransfer,   // 損益振替を含めるか (集計と同じにする。既定は含める)
  status,            // 伝票の状態で絞る (試算表からは転記済み POSTED)
  drCr,              // 借方 'D' / 貸方 'C' のマスから降りるとき、その側の明細だけ
  onClose,
}) {
  const [showAll, setShowAll] = useState(false);

  const body = {
    fiscalYear, fromPeriod, toPeriod,
    accountCode, accountFrom, accountTo,
    deptCode, partnerCode, projectId,
    /* 「すべての伝票」を選ぶと、経費や請求の明細まで広げる */
    sources: showAll ? undefined : (sources ?? ['JOURNAL']),
    limit: 2000,
    /* C# 版・Java 版と同じく不具合を修正: 集計と同じ条件 (決算振替・状態・借方/貸方) で明細を出す */
    includeTransfer: includeTransfer ?? true,
    status,
    drCr,
  };

  const { data, error, loading } = useAsync(
    () => api.post('/api/finance/details/drilldown', body),
    [JSON.stringify(body)]);

  const rows = data?.rows ?? [];
  const total = data?.totalAmount ?? 0;
  const diff = expected === undefined || expected === null ? null : total - expected;

  return (
    <Modal
      title={`明細 : ${title ?? ''}`}
      onClose={onClose}
      width="min(1100px, 94vw)"
      footer={(
        <>
          <span className="drill-foot">
            {data && (
              <>
                {data.count} 件 / 合計 <b>{money(total)}</b> 円
                {data.hasMore && <span className="warn-inline">（上限まで表示しています）</span>}
                {diff !== null && (
                  <span className={diff === 0 ? 'drill-ok' : 'drill-diff'}>
                    {diff === 0 ? '　集計と一致' : `　集計との差 ${money(diff)} 円`}
                  </span>
                )}
              </>
            )}
          </span>
          <button
            type="button" className="btn" disabled={!rows.length}
            onClick={() => downloadCsv(`明細_${title ?? ''}`, rows, [
              { key: 'slipDate', header: '日付' },
              { key: 'sourceTypeName', header: '種類' },
              { key: 'slipNo', header: '伝票番号' },
              { key: 'accountCode', header: '科目コード' },
              { key: 'accountName', header: '科目' },
              { key: 'deptName', header: '部門' },
              { key: 'partnerName', header: '取引先' },
              { key: 'amount', header: '金額' },
              { key: 'description', header: '摘要' },
            ])}
          >
            CSV出力
          </button>
          <button type="button" className="btn primary" onClick={onClose}>閉じる</button>
        </>
      )}
    >
      <div className="drill-head">
        <span>
          {data?.range && `${data.range.from} 〜 ${data.range.to}`}
          {accountCode && `　科目 ${accountCode}`}
          {deptCode && `　部門 ${deptCode}`}
        </span>
        <label className="drill-toggle">
          <input
            type="checkbox" checked={showAll}
            onChange={(e) => setShowAll(e.target.checked)}
          />
          すべての伝票を見る（経費・請求・発注も含む）
        </label>
      </div>

      <ErrorText>{error}</ErrorText>

      {loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => `${r.sourceType}-${r.lineId ?? r.sourceId}`}
          maxHeight="52vh"
          columns={[
            { key: 'slipDate', header: '日付', width: 100 },
            ...(showAll ? [{ key: 'sourceTypeName', header: '種類', width: 90 }] : []),
            { key: 'slipNo', header: '伝票番号', width: 150 },
            { key: 'accountName', header: '科目', width: 140 },
            { key: 'deptName', header: '部門', width: 110 },
            { key: 'partnerName', header: '取引先', width: 150 },
            { key: 'amount', header: '金額', width: 120, align: 'num', format: 'money' },
            { key: 'description', header: '摘要' },
          ]}
          empty="この条件に当てはまる明細はありません。"
        />
      )}
    </Modal>
  );
}
