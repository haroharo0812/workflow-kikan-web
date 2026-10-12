/**
 * 振替伝票入力。
 *
 * 紙の伝票と同じく、借方と貸方を左右に並べて入れる。
 * 中身は仕訳と同じなので、保存すると仕訳一覧に出る。
 */

import { useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money, today } from '../lib/format.js';
import {
  Card, DateInput, ErrorText, Loading, NoteBox, PageHead, Select, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

const EMPTY_ROW = () => ({
  drAccount: '', drDept: '*', drPartner: '', drAmount: 0, drTax: '',
  crAccount: '', crDept: '*', crPartner: '', crAmount: 0, crTax: '',
  description: '',
});

export default function VoucherView() {
  const { user } = useSession();
  const { data: lookups, loading } = useAsync(() => api.get('/api/master/lookups'), []);

  const [head, setHead] = useState({
    journalDate: today(), description: '', journalType: 'NORMAL', taxCalcMode: 'LINE',
  });
  const [rows, setRows] = useState(() => Array.from({ length: 6 }, EMPTY_ROW));
  const [message, setMessage] = useState('');
  const save = useAction();

  const totals = useMemo(() => {
    const dr = rows.reduce((s, r) => s + Number(r.drAmount || 0), 0);
    const cr = rows.reduce((s, r) => s + Number(r.crAmount || 0), 0);
    return { dr, cr, diff: dr - cr };
  }, [rows]);

  if (loading) return <Loading />;
  if (!user.isAccountingStaff) {
    return (
      <>
        <PageHead title="振替伝票入力" />
        <WarnBox title="権限がありません">
          振替伝票を入力できるのは経理担当者と管理者だけです。
        </WarnBox>
      </>
    );
  }

  const setRow = (i, k, v) => setRows((rs) => {
    const n = [...rs];
    n[i] = { ...n[i], [k]: v };
    return n;
  });

  const addRows = (n = 3) => setRows((rs) => [...rs, ...Array.from({ length: n }, EMPTY_ROW)]);

  const fillDifference = () => {
    if (totals.diff === 0) return;
    const amount = Math.abs(totals.diff);
    const key = totals.diff > 0 ? 'crAmount' : 'drAmount';
    const accKey = totals.diff > 0 ? 'crAccount' : 'drAccount';

    setRows((rs) => {
      const n = [...rs];
      const idx = n.findIndex((r) => Number(r[key] || 0) === 0 && !r[accKey]);
      const target = idx >= 0 ? idx : n.length;
      if (idx < 0) n.push(EMPTY_ROW());
      n[target] = { ...n[target], [key]: amount };
      return n;
    });
  };

  const clear = () => {
    setRows(Array.from({ length: 6 }, EMPTY_ROW));
    setHead((h) => ({ ...h, description: '' }));
    setMessage('');
  };

  /** 伝票の形を、仕訳の明細の形に直す。 */
  const toJournal = () => ({
    journalDate: head.journalDate,
    journalType: head.journalType,
    description: head.description,
    taxCalcMode: head.taxCalcMode,
    // C# 版・Java 版と同じく不具合を修正: 明細の消費税額をサーバーで入れる (今までは 0 で保存していた)。
    // 伝票単位なら、明細単位との差だけを調整額にする
    fillLineTax: true,
    lines: [
      ...rows.filter((r) => Number(r.drAmount) > 0).map((r) => ({
        drCr: 'D', accountCode: r.drAccount, deptCode: r.drDept || '*',
        partnerCode: r.drPartner || null, amount: Number(r.drAmount),
        taxCode: r.drTax || null, taxAmount: 0, description: r.description || null,
      })),
      ...rows.filter((r) => Number(r.crAmount) > 0).map((r) => ({
        drCr: 'C', accountCode: r.crAccount, deptCode: r.crDept || '*',
        partnerCode: r.crPartner || null, amount: Number(r.crAmount),
        taxCode: r.crTax || null, taxAmount: 0, description: r.description || null,
      })),
    ],
  });

  const doSave = (thenPost) => save.run(async () => {
    const saved = await api.post('/api/accounting/journals', toJournal());
    if (thenPost) await api.post(`/api/accounting/journals/${saved.journalId}/post`, {});
    const taxNote = saved.taxCalcMode === 'VOUCHER'
      ? ` (消費税 : 伝票単位で計算・調整額 ${money(saved.taxAdjustment)} 円)` : '';
    // 不具合を修正: 先に知らせてから clear() していたため、clear() がお知らせを消し、登録できたことが表示されなかった
    clear();
    setMessage(`${saved.journalNo} を${thenPost ? '登録して転記' : '登録'}しました。${taxNote}`);
  });

  const accounts = (lookups?.accounts ?? []).filter((a) => !a.isControl);
  const depts = lookups?.departments ?? [];
  const partners = lookups?.partners ?? [];
  const taxes = lookups?.taxes ?? [];

  return (
    <>
      <PageHead
        title="振替伝票入力"
        description="紙の伝票と同じ形で入力します。借方だけ・貸方だけの行も使えます (複合仕訳)。"
      />

      <Card title="伝票">
        <div className="formgrid">
          <DateInput label="伝票日付" value={head.journalDate}
            onChange={(v) => setHead((h) => ({ ...h, journalDate: v }))} />
          <Select
            label="種類" value={head.journalType}
            onChange={(v) => setHead((h) => ({ ...h, journalType: v }))}
            options={[
              { value: 'NORMAL', label: '通常仕訳' },
              { value: 'ADJUST', label: '決算整理' },
            ]}
          />
          <Select
            label="消費税の計算" value={head.taxCalcMode}
            onChange={(v) => setHead((h) => ({ ...h, taxCalcMode: v }))}
            options={[
              { value: 'LINE', label: '明細単位' },
              { value: 'VOUCHER', label: '伝票単位' },
            ]}
          />
        </div>
        <TextInput label="摘要" value={head.description}
          onChange={(v) => setHead((h) => ({ ...h, description: v }))} style={{ marginTop: 12 }} />
      </Card>

      <Toolbar>
        <button type="button" className="btn" onClick={() => addRows(3)}>行を追加</button>
        <button type="button" className="btn" onClick={fillDifference} disabled={totals.diff === 0}>
          差額を入れる
        </button>
        <button type="button" className="btn" onClick={clear}>クリア</button>
        <span className="note" style={{ fontFamily: 'var(--mono)' }}>
          借方 {money(totals.dr)} ／ 貸方 {money(totals.cr)}
          {totals.diff !== 0 && <b className="error-text"> ／ 差額 {money(totals.diff)}</b>}
        </span>
      </Toolbar>

      <div className="gridwrap">
        {/* 狭い窓では列を潰さず横にスクロールする (部門の「全社共通」などが切れないように) */}
        <table className="grid" style={{ minWidth: 1130 }}>
          <thead>
            <tr>
              <th colSpan={4} style={{ textAlign: 'center', background: '#eef4fa' }}>借方</th>
              <th colSpan={4} style={{ textAlign: 'center', background: '#faf4ee' }}>貸方</th>
              <th style={{ width: 180 }}>摘要</th>
            </tr>
            <tr>
              <th style={{ width: 160 }}>勘定科目</th>
              <th style={{ width: 105 }}>部門</th>
              <th style={{ width: 95 }}>税区分</th>
              <th style={{ width: 105 }} className="num">金額</th>
              <th style={{ width: 160 }}>勘定科目</th>
              <th style={{ width: 105 }}>部門</th>
              <th style={{ width: 95 }}>税区分</th>
              <th style={{ width: 105 }} className="num">金額</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>
                  <AccountSelect value={r.drAccount} accounts={accounts}
                    onChange={(v) => setRow(i, 'drAccount', v)} />
                </td>
                <td>
                  <DeptSelect value={r.drDept} depts={depts} onChange={(v) => setRow(i, 'drDept', v)} />
                </td>
                <td>
                  <TaxSelect value={r.drTax} taxes={taxes} onChange={(v) => setRow(i, 'drTax', v)} />
                </td>
                <td className="num">
                  <input type="number" value={r.drAmount || ''} placeholder="0"
                    onChange={(e) => setRow(i, 'drAmount', Number(e.target.value || 0))}
                    style={{ ...cell, textAlign: 'right' }} />
                </td>
                <td>
                  <AccountSelect value={r.crAccount} accounts={accounts}
                    onChange={(v) => setRow(i, 'crAccount', v)} />
                </td>
                <td>
                  <DeptSelect value={r.crDept} depts={depts} onChange={(v) => setRow(i, 'crDept', v)} />
                </td>
                <td>
                  <TaxSelect value={r.crTax} taxes={taxes} onChange={(v) => setRow(i, 'crTax', v)} />
                </td>
                <td className="num">
                  <input type="number" value={r.crAmount || ''} placeholder="0"
                    onChange={(e) => setRow(i, 'crAmount', Number(e.target.value || 0))}
                    style={{ ...cell, textAlign: 'right' }} />
                </td>
                <td>
                  <input value={r.description}
                    onChange={(e) => setRow(i, 'description', e.target.value)} style={cell} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Toolbar>
        <button type="button" className="btn" onClick={() => doSave(false)}
          disabled={save.busy || totals.diff !== 0 || totals.dr === 0}>
          登録 (未転記)
        </button>
        <button type="button" className="btn primary" onClick={() => doSave(true)}
          disabled={save.busy || totals.diff !== 0 || totals.dr === 0}>
          登録して転記
        </button>
      </Toolbar>

      <ErrorText>{save.error}</ErrorText>
      {message && <NoteBox>{message}</NoteBox>}
    </>
  );
}

function AccountSelect({ value, accounts, onChange }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={cell}>
      <option value=""></option>
      {accounts.map((a) => (
        <option key={a.accountCode} value={a.accountCode}>{a.accountCode} {a.accountName}</option>
      ))}
    </select>
  );
}

function DeptSelect({ value, depts, onChange }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={cell}>
      {depts.map((d) => (
        <option key={d.deptCode} value={d.deptCode}>
          {d.deptCode === '*' ? '全社共通' : d.deptName}
        </option>
      ))}
    </select>
  );
}

function TaxSelect({ value, taxes, onChange }) {
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value)} style={cell}>
      <option value=""></option>
      {taxes.map((t) => <option key={t.taxCode} value={t.taxCode}>{t.taxCode}</option>)}
    </select>
  );
}

const cell = {
  width: '100%', border: '1px solid var(--border)', borderRadius: 3,
  padding: '3px 5px', fontSize: 12.5,
};
