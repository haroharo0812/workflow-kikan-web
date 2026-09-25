/**
 * 仕訳の入力。振替伝票の形に近づけて、借方・貸方を並べて入れる。
 *
 * 借方だけ・貸方だけの行を許すことで、複合仕訳 (n 対 m) をそのまま書ける。
 * 差額は「差額を入れる」で最後の行に寄せられる。
 */

import { useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money } from '../lib/format.js';
import {
  DateInput, ErrorText, Modal, NoteBox, Select, TextInput, Toolbar,
} from './ui.jsx';

export function JournalEditor({ value, onClose, onSaved }) {
  const [j, setJ] = useState(() => ({ ...value, lines: value.lines.map((l) => ({ ...l })) }));
  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const save = useAction();

  const set = (k) => (v) => setJ((x) => ({ ...x, [k]: v }));

  const setLine = (i, k, v) => setJ((x) => {
    const lines = [...x.lines];
    lines[i] = { ...lines[i], [k]: v };
    return { ...x, lines };
  });

  const addLine = (drCr) => setJ((x) => ({
    ...x,
    lines: [...x.lines, {
      drCr, accountCode: '', deptCode: '*', partnerCode: '',
      amount: 0, taxCode: '', taxAmount: 0, description: '',
    }],
  }));

  const removeLine = (i) => setJ((x) => ({ ...x, lines: x.lines.filter((_, n) => n !== i) }));

  const totals = useMemo(() => {
    const dr = j.lines.filter((l) => l.drCr === 'D').reduce((s, l) => s + Number(l.amount || 0), 0);
    const cr = j.lines.filter((l) => l.drCr === 'C').reduce((s, l) => s + Number(l.amount || 0), 0);
    return { dr, cr, diff: dr - cr };
  }, [j.lines]);

  /** 差額を、金額が 0 の行か最後の行に入れる。 */
  const fillDifference = () => {
    if (totals.diff === 0) return;
    const wantSide = totals.diff > 0 ? 'C' : 'D';
    const amount = Math.abs(totals.diff);

    setJ((x) => {
      const lines = [...x.lines];
      let idx = lines.findIndex((l) => l.drCr === wantSide && Number(l.amount || 0) === 0);
      if (idx < 0) {
        lines.push({
          drCr: wantSide, accountCode: '', deptCode: '*', partnerCode: '',
          amount, taxCode: '', taxAmount: 0, description: '',
        });
        return { ...x, lines };
      }
      lines[idx] = { ...lines[idx], amount };
      return { ...x, lines };
    });
  };

  const doSave = () => save.run(async () => {
    const saved = j.journalId
      ? await api.put(`/api/accounting/journals/${j.journalId}`, j)
      : await api.post('/api/accounting/journals', j);
    await onSaved(saved);
  });

  const accounts = lookups?.accounts ?? [];
  const depts = lookups?.departments ?? [];
  const partners = lookups?.partners ?? [];
  const taxes = lookups?.taxes ?? [];

  return (
    <Modal
      title={j.journalId ? `仕訳の修正　${j.journalNo}` : '仕訳の新規作成'}
      onClose={onClose}
      width={1080}
      footer={(
        <>
          <span style={{ marginRight: 'auto', fontFamily: 'var(--mono)' }}>
            借方 {money(totals.dr)} ／ 貸方 {money(totals.cr)}
            {totals.diff !== 0 && (
              <b className="error-text" style={{ marginLeft: 10 }}>差額 {money(totals.diff)}</b>
            )}
          </span>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" onClick={doSave}
            disabled={save.busy || totals.diff !== 0 || j.lines.length < 2}
          >
            保存
          </button>
        </>
      )}
    >
      <div className="formgrid">
        <DateInput label="仕訳日" value={j.journalDate} onChange={set('journalDate')} />
        <Select
          label="種類" value={j.journalType} onChange={set('journalType')}
          options={[
            { value: 'NORMAL', label: '通常仕訳' },
            { value: 'ADJUST', label: '決算整理' },
          ]}
        />
        <Select
          label="消費税の計算" value={j.taxCalcMode} onChange={set('taxCalcMode')}
          options={[
            { value: 'LINE', label: '明細単位' },
            { value: 'VOUCHER', label: '伝票単位' },
          ]}
        />
      </div>

      <TextInput label="摘要" value={j.description} onChange={set('description')}
        style={{ marginTop: 12 }} />

      <Toolbar>
        <button type="button" className="btn small" onClick={() => addLine('D')}>借方の行を追加</button>
        <button type="button" className="btn small" onClick={() => addLine('C')}>貸方の行を追加</button>
        <button type="button" className="btn small" onClick={fillDifference} disabled={totals.diff === 0}>
          差額を入れる
        </button>
      </Toolbar>

      <div className="gridwrap">
        <table className="grid">
          <thead>
            <tr>
              <th style={{ width: 62 }}>貸借</th>
              <th style={{ width: 175 }}>勘定科目</th>
              <th style={{ width: 120 }}>部門</th>
              <th style={{ width: 130 }}>取引先</th>
              <th style={{ width: 110 }} className="num">金額</th>
              <th style={{ width: 110 }}>税区分</th>
              <th>摘要</th>
              <th style={{ width: 50 }}></th>
            </tr>
          </thead>
          <tbody>
            {j.lines.map((l, i) => (
              <tr key={i}>
                <td>
                  <select value={l.drCr} onChange={(e) => setLine(i, 'drCr', e.target.value)} style={cell}>
                    <option value="D">借方</option>
                    <option value="C">貸方</option>
                  </select>
                </td>
                <td>
                  <select value={l.accountCode} onChange={(e) => setLine(i, 'accountCode', e.target.value)} style={cell}>
                    <option value="">（選択）</option>
                    {accounts.filter((a) => !a.isControl).map((a) => (
                      <option key={a.accountCode} value={a.accountCode}>
                        {a.accountCode} {a.accountName}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <select value={l.deptCode} onChange={(e) => setLine(i, 'deptCode', e.target.value)} style={cell}>
                    {depts.map((d) => (
                      <option key={d.deptCode} value={d.deptCode}>
                        {d.deptCode === '*' ? '全社共通' : d.deptName}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <select value={l.partnerCode ?? ''} onChange={(e) => setLine(i, 'partnerCode', e.target.value)} style={cell}>
                    <option value="">（なし）</option>
                    {partners.map((p) => (
                      <option key={p.partnerCode} value={p.partnerCode}>{p.partnerName}</option>
                    ))}
                  </select>
                </td>
                <td className="num">
                  <input
                    type="number" value={l.amount}
                    onChange={(e) => setLine(i, 'amount', Number(e.target.value || 0))}
                    style={{ ...cell, textAlign: 'right' }}
                  />
                </td>
                <td>
                  <select value={l.taxCode ?? ''} onChange={(e) => setLine(i, 'taxCode', e.target.value)} style={cell}>
                    <option value="">（なし）</option>
                    {taxes.map((t) => (
                      <option key={t.taxCode} value={t.taxCode}>{t.taxName}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    value={l.description ?? ''}
                    onChange={(e) => setLine(i, 'description', e.target.value)}
                    style={cell}
                  />
                </td>
                <td>
                  <button type="button" className="btn small" onClick={() => removeLine(i)}>削除</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {j.taxCalcMode === 'VOUCHER' && (
        <NoteBox title="伝票単位の消費税">
          税区分ごとに合計してから 1 回だけ端数処理します。
          明細単位との差額は、その税区分で金額が最大の明細に寄せます (按分はしません)。
        </NoteBox>
      )}

      <ErrorText>{save.error}</ErrorText>
    </Modal>
  );
}

const cell = {
  width: '100%', border: '1px solid var(--border)', borderRadius: 3,
  padding: '3px 5px', fontSize: 12.5,
};
