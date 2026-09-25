/**
 * 帳票の「年度 + 期間」の絞り込み。
 *
 * どの帳票でも同じ形にしたいので、状態の持ち方ごとここにまとめる。
 * 年度の初期値はサーバーが持つ「いま開いている年度」に合わせる。
 */

import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { Select } from './ui.jsx';

/** 第1〜12期間 + 決算整理 (第13期間)。 */
const PERIODS = [
  ...Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: `第${i + 1}期間` })),
  { value: '13', label: '決算整理' },
];

export function usePeriodFilter({ defaultFrom = 1, defaultTo = 13 } = {}) {
  const [fiscalYear, setFiscalYear] = useState(null);
  const [fromPeriod, setFromPeriod] = useState(defaultFrom);
  const [toPeriod, setToPeriod] = useState(defaultTo);

  const { data } = useAsync(() => api.get('/api/master/fiscal-years'), []);

  useEffect(() => {
    if (fiscalYear === null && data?.currentFiscalYear) setFiscalYear(data.currentFiscalYear);
  }, [data, fiscalYear]);

  return {
    fiscalYear, setFiscalYear,
    fromPeriod, setFromPeriod,
    toPeriod, setToPeriod,
    years: data?.years ?? [],
    ready: fiscalYear !== null,
  };
}

export function PeriodPicker({ filter, single = false }) {
  const f = filter;
  return (
    <>
      <Select
        label="会計年度" value={f.fiscalYear ?? ''} onChange={(v) => f.setFiscalYear(Number(v))}
        options={f.years.map((y) => ({
          value: String(y.fiscalYear),
          label: `${y.fiscalYear}年度${y.status === 'CLOSED' ? ' (確定)' : ''}`,
        }))}
      />
      {!single && (
        <Select
          label="開始" value={String(f.fromPeriod)} onChange={(v) => f.setFromPeriod(Number(v))}
          options={PERIODS}
        />
      )}
      <Select
        label={single ? '期間' : '終了'} value={String(f.toPeriod)}
        onChange={(v) => f.setToPeriod(Number(v))} options={PERIODS}
      />
    </>
  );
}
