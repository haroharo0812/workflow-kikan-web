/**
 * 明細の入力表。
 *
 * 見積・発注・販売見積・請求など、どれも
 * 「品名 / 数量 / 単価 / 税区分 …」の同じ形なので、
 * 使う列を指定するだけで組めるようにしておく。
 *
 * 金額の計算はサーバー側で行う (端数処理を 1 か所に集めるため)。
 * ここは入力を受け取るだけで、amount は表示だけにとどめる。
 */

import { money } from '../lib/format.js';

/** 列の定義。key を指定して使う。 */
const COLUMNS = {
  productCode: { header: '商品コード', width: 110, type: 'text' },
  itemName: { header: '品名', width: null, type: 'text' },
  spec: { header: '仕様・規格', width: 150, type: 'text' },
  quantity: { header: '数量', width: 80, type: 'number', align: 'num' },
  unitName: { header: '単位', width: 60, type: 'text' },
  unitPrice: { header: '単価 (税込)', width: 110, type: 'number', align: 'num' },
  salesUnitPrice: { header: '販売単価', width: 110, type: 'number', align: 'num', field: 'unitPrice' },
  accountCode: { header: '計上科目', width: 170, type: 'account' },
  deptCode: { header: '部門', width: 120, type: 'dept' },
  taxCode: { header: '税区分', width: 110, type: 'tax' },
  remarks: { header: '備考', width: 140, type: 'text' },
};

export function LineEditor({
  lines, onChange, readOnly, columns, taxes = [], accounts = [], departments = [],
  newLine, showAmount = true,
}) {
  const defs = columns.map((key) => ({ key, field: COLUMNS[key].field ?? key, ...COLUMNS[key] }));

  const update = (i, field, value) => {
    const next = lines.map((l, j) => (i === j ? { ...l, [field]: value } : l));
    onChange(next);
  };

  const add = () => onChange([...lines, newLine()]);
  const remove = (i) => onChange(lines.filter((_, j) => j !== i));

  const move = (i, delta) => {
    const j = i + delta;
    if (j < 0 || j >= lines.length) return;
    const next = [...lines];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    <>
      <div className="gridwrap">
        <table className="grid">
          <thead>
            <tr>
              <th style={{ width: 34 }}>行</th>
              {defs.map((c) => (
                <th key={c.key} className={c.align ?? ''} style={c.width ? { width: c.width } : undefined}>
                  {c.header}
                </th>
              ))}
              {showAmount && <th className="num" style={{ width: 110 }}>金額</th>}
              {!readOnly && <th style={{ width: 92 }} />}
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 ? (
              <tr><td className="empty" colSpan={defs.length + 3}>明細がありません。</td></tr>
            ) : lines.map((l, i) => (
              <tr key={i}>
                <td className="center">{i + 1}</td>
                {defs.map((c) => (
                  <td key={c.key} className={c.align ?? ''}>
                    <Cell
                      def={c} value={l[c.field]} readOnly={readOnly}
                      onChange={(v) => update(i, c.field, v)}
                      taxes={taxes} accounts={accounts} departments={departments}
                    />
                  </td>
                ))}
                {showAmount && <td className="num">{money(l.amount ?? 0)}</td>}
                {!readOnly && (
                  <td className="center" style={{ whiteSpace: 'nowrap' }}>
                    <button type="button" className="btn small" title="上へ" onClick={() => move(i, -1)}>↑</button>
                    <button type="button" className="btn small" title="下へ" onClick={() => move(i, 1)}>↓</button>
                    <button type="button" className="btn small" title="削除" onClick={() => remove(i)}>×</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!readOnly && (
        <div style={{ marginTop: 8 }}>
          <button type="button" className="btn" onClick={add}>行を追加</button>
        </div>
      )}
    </>
  );
}

function Cell({ def, value, readOnly, onChange, taxes, accounts, departments }) {
  if (readOnly) {
    if (def.type === 'tax') return taxes.find((t) => t.taxCode === value)?.taxName ?? value ?? '';
    if (def.type === 'account') {
      const a = accounts.find((x) => x.accountCode === value);
      return a ? `${a.accountCode} ${a.accountName}` : (value ?? '');
    }
    if (def.type === 'dept') return departments.find((d) => d.deptCode === value)?.deptName ?? value ?? '';
    if (def.type === 'number') return money(value ?? 0);
    return value ?? '';
  }

  if (def.type === 'tax') {
    return (
      <select className="cell" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        {taxes.map((t) => <option key={t.taxCode} value={t.taxCode}>{t.taxName}</option>)}
      </select>
    );
  }

  if (def.type === 'account') {
    return (
      <select className="cell" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">選んでください</option>
        {accounts.map((a) => (
          <option key={a.accountCode} value={a.accountCode}>{a.accountCode} {a.accountName}</option>
        ))}
      </select>
    );
  }

  if (def.type === 'dept') {
    return (
      <select className="cell" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        {departments.map((d) => <option key={d.deptCode} value={d.deptCode}>{d.deptName}</option>)}
      </select>
    );
  }

  if (def.type === 'number') {
    return (
      <input
        className="cell num" type="number" value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))}
      />
    );
  }

  return <input className="cell" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
}
