/**
 * 経費の申請入力。
 *
 * 費目を選ぶと勘定科目と税区分が自動で入る。
 * 金額を入れるたびにサーバー側で税額を計算し直し、入力チェックの結果も同時に返す
 * (計算の仕方を画面とサーバーで二重に持たないため)。
 */

import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money, today } from '../lib/format.js';
import {
  Card, DateInput, ErrorText, Loading, NumberInput, PageHead, Select, StatRow, Stat,
  TextArea, TextInput, Toolbar, WarnBox, NoteBox,
} from '../components/ui.jsx';

export default function ExpenseEditView() {
  const { user } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const editId = params.get('id');

  const { data: lookups, loading: loadingLookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const { data: loaded, loading: loadingReq } = useAsync(
    () => (editId ? api.get(`/api/expense/${editId}`) : Promise.resolve(null)), [editId]);

  const [req, setReq] = useState(null);
  const [issues, setIssues] = useState([]);
  const [checking, setChecking] = useState(false);
  const save = useAction();

  // 読み込みが済んだら編集用の状態を作る
  useEffect(() => {
    if (loadingLookups || loadingReq) return;
    if (req) return;

    setReq(loaded ? { ...loaded } : {
      requestId: 0, requestNo: '', applicantUserId: user.userId,
      deptCode: user.deptCode, requestDate: today(), title: '',
      paymentMethod: 'REIMBURSE', advanceAmount: 0, partnerCode: '',
      remarks: '', totalAmount: 0, totalTax: 0, totalNet: 0, lines: [],
      status: 'DRAFT', statusName: '下書き', isEditable: true, rowVer: null,
    });
  }, [loaded, loadingLookups, loadingReq, req, user]);

  /** サーバーに税計算と入力チェックをさせる。 */
  const recheck = useCallback(async (draft) => {
    setChecking(true);
    try {
      const r = await api.post('/api/expense/validate', draft);
      setReq((cur) => ({
        ...cur,
        totalAmount: r.request.totalAmount,
        totalTax: r.request.totalTax,
        totalNet: r.request.totalNet,
        // ブラウザ版の不具合を修正: 計算結果が変わらなくても明細を新しい配列にしていたため、
        // 「明細が変わったら計算し直す」が 400ms ごとに繰り返され、明細のある申請を開くと検証の API を呼び続けていた。
        // 税額が変わった明細があるときだけ置き換える。
        lines: sameTax(cur.lines, r.request.lines)
          ? cur.lines
          : cur.lines.map((l, i) => ({ ...l, ...pickTax(r.request.lines[i]) })),
      }));
      setIssues(r.issues);
    } catch (e) {
      setIssues([{ isError: true, target: '計算', message: e.message }]);
    } finally {
      setChecking(false);
    }
  }, []);

  // 明細が変わったら少し待って計算し直す (打鍵のたびには呼ばない)
  useEffect(() => {
    if (!req || req.lines.length === 0) { setIssues([]); return; }
    const t = setTimeout(() => recheck(req), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req?.lines, req?.paymentMethod, req?.advanceAmount, req?.title]);

  if (loadingLookups || loadingReq || !req) return <Loading />;

  const set = (k) => (v) => setReq((r) => ({ ...r, [k]: v }));
  const readOnly = !req.isEditable;

  const setLine = (i, k, v) => setReq((r) => {
    const lines = [...r.lines];
    lines[i] = { ...lines[i], [k]: v };

    // 費目を選んだら勘定科目と税区分をそろえる
    if (k === 'categoryCode') {
      const cat = (lookups.categories ?? []).find((c) => c.categoryCode === v);
      if (cat) {
        lines[i].accountCode = cat.accountCode;
        if (cat.defaultTaxCode) lines[i].taxCode = cat.defaultTaxCode;
      }
    }
    return { ...r, lines };
  });

  const addLine = () => setReq((r) => ({
    ...r,
    lines: [...r.lines, {
      lineNo: r.lines.length + 1, expenseDate: today(),
      categoryCode: '', accountCode: '', deptCode: r.deptCode,
      partnerCode: '', description: '', attendees: '',
      amount: 0, taxCode: 'T10', taxAmount: 0, netAmount: 0,
      deductibleTax: 0, nonDeductibleTax: 0,
      hasReceipt: false, hasInvoiceReg: false, invoiceRegNo: '',
    }],
  }));

  const removeLine = (i) => setReq((r) => ({
    ...r,
    lines: r.lines.filter((_, x) => x !== i).map((l, x) => ({ ...l, lineNo: x + 1 })),
  }));

  const copyLine = (i) => setReq((r) => {
    const lines = [...r.lines];
    lines.splice(i + 1, 0, { ...lines[i], lineNo: 0 });
    return { ...r, lines: lines.map((l, x) => ({ ...l, lineNo: x + 1 })) };
  });

  const doSave = (thenSubmit) => save.run(async () => {
    const saved = req.requestId
      ? await api.put(`/api/expense/${req.requestId}`, req)
      : await api.post('/api/expense', req);
    // C# 版・Java 版と同じく不具合を修正: 下書きの保存は済んで申請 (submit) だけ失敗したとき、画面の申請は
    // 番号 0・古い RowVer のままだったため、直してもう一度押すと同じ下書きがもう 1 件できる
    // (既存の申請なら「他の利用者が更新しました」で止まる)。保存できた番号と RowVer を画面に戻す。
    setReq((r) => ({ ...r, requestId: saved.requestId, requestNo: saved.requestNo, rowVer: saved.rowVer }));

    if (thenSubmit) {
      await api.post(`/api/expense/${saved.requestId}/submit`, {});
    }
    navigate('/expense');
  });

  const errors = issues.filter((i) => i.isError);
  const warnings = issues.filter((i) => !i.isError);

  return (
    <>
      <PageHead
        title={req.requestId ? `経費申請の編集　${req.requestNo}` : '経費の新規申請'}
        description="明細を入れると、消費税と費用計上額が自動で計算されます。"
      />

      {readOnly && (
        <WarnBox title="編集できません">
          状態が「{req.statusName}」のため、この申請は編集できません。
        </WarnBox>
      )}

      <Card title="申請">
        <div className="formgrid">
          <DateInput label="申請日" value={req.requestDate} onChange={set('requestDate')} disabled={readOnly} />
          <Select
            label="部門" value={req.deptCode} onChange={set('deptCode')} disabled={readOnly}
            options={(lookups.departments ?? [])
              .filter((d) => d.deptCode !== '*')
              .map((d) => ({ value: d.deptCode, label: d.deptName }))}
          />
          <Select
            label="支払方法" value={req.paymentMethod} onChange={set('paymentMethod')} disabled={readOnly}
            options={[
              { value: 'REIMBURSE', label: '立替精算' },
              { value: 'ADVANCE', label: '仮払精算' },
              { value: 'CARD', label: '法人カード' },
            ]}
          />
          {req.paymentMethod === 'ADVANCE' && (
            <NumberInput label="仮払金額" value={req.advanceAmount} onChange={set('advanceAmount')} disabled={readOnly} />
          )}
          {req.paymentMethod === 'CARD' && (
            <Select
              label="カード会社" value={req.partnerCode} onChange={set('partnerCode')} empty="（選択）"
              disabled={readOnly}
              options={(lookups.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
            />
          )}
        </div>

        <TextInput label="件名" value={req.title} onChange={set('title')} disabled={readOnly}
          style={{ marginTop: 12 }} />
        <TextArea label="備考" value={req.remarks} onChange={set('remarks')} rows={2} disabled={readOnly}
          style={{ marginTop: 12 }} />
      </Card>

      <Card title={`明細 (${req.lines.length} 件)`}>
        <Toolbar note={checking ? '計算しています ...' : ''}>
          <button type="button" className="btn" onClick={addLine} disabled={readOnly}>行を追加</button>
        </Toolbar>

        <div className="gridwrap">
          {/* 狭い窓では列が詰まって費目・摘要が読めなくなっていたので、最小幅を決めて横にスクロールさせる */}
          <table className="grid" style={{ minWidth: 1180 }}>
            <thead>
              <tr>
                <th style={{ width: 36 }}>No</th>
                <th style={{ width: 130 }}>発生日</th>
                <th style={{ width: 150 }}>費目</th>
                <th>摘要</th>
                <th style={{ width: 130 }}>取引先</th>
                <th style={{ width: 110 }} className="num">金額(税込)</th>
                <th style={{ width: 110 }}>税区分</th>
                <th style={{ width: 90 }} className="num">消費税</th>
                <th style={{ width: 70 }} className="center">領収書</th>
                <th style={{ width: 80 }} className="center">インボイス</th>
                <th style={{ width: 90 }}></th>
              </tr>
            </thead>
            <tbody>
              {req.lines.length === 0 ? (
                <tr><td className="empty" colSpan={11}>「行を追加」で明細を入れてください。</td></tr>
              ) : req.lines.map((l, i) => {
                const cat = (lookups.categories ?? []).find((c) => c.categoryCode === l.categoryCode);
                return (
                  <tr key={i}>
                    <td className="num">{l.lineNo}</td>
                    <td>
                      <input type="date" value={l.expenseDate} disabled={readOnly}
                        onChange={(e) => setLine(i, 'expenseDate', e.target.value)} style={cell} />
                    </td>
                    <td>
                      <select value={l.categoryCode} disabled={readOnly}
                        onChange={(e) => setLine(i, 'categoryCode', e.target.value)} style={cell}>
                        <option value="">（選択）</option>
                        {(lookups.categories ?? []).map((c) => (
                          <option key={c.categoryCode} value={c.categoryCode}>{c.categoryName}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input value={l.description} disabled={readOnly}
                        onChange={(e) => setLine(i, 'description', e.target.value)} style={cell} />
                      {cat?.requiresAttendees && (
                        <input
                          value={l.attendees ?? ''} disabled={readOnly} placeholder="参加者・相手先"
                          onChange={(e) => setLine(i, 'attendees', e.target.value)}
                          style={{ ...cell, marginTop: 3 }} />
                      )}
                    </td>
                    <td>
                      <select value={l.partnerCode ?? ''} disabled={readOnly}
                        onChange={(e) => setLine(i, 'partnerCode', e.target.value)} style={cell}>
                        <option value="">（なし）</option>
                        {(lookups.partners ?? []).map((p) => (
                          <option key={p.partnerCode} value={p.partnerCode}>{p.partnerName}</option>
                        ))}
                      </select>
                    </td>
                    <td className="num">
                      <input type="number" value={l.amount} disabled={readOnly}
                        onChange={(e) => setLine(i, 'amount', Number(e.target.value || 0))}
                        style={{ ...cell, textAlign: 'right' }} />
                    </td>
                    <td>
                      <select value={l.taxCode} disabled={readOnly}
                        onChange={(e) => setLine(i, 'taxCode', e.target.value)} style={cell}>
                        {(lookups.taxes ?? []).map((t) => (
                          <option key={t.taxCode} value={t.taxCode}>{t.taxName}</option>
                        ))}
                      </select>
                    </td>
                    <td className="num">
                      {money(l.taxAmount)}
                      {l.nonDeductibleTax > 0 && (
                        <div style={{ fontSize: 11, color: 'var(--warning)' }}>
                          控除外 {money(l.nonDeductibleTax)}
                        </div>
                      )}
                    </td>
                    <td className="center">
                      <input type="checkbox" checked={!!l.hasReceipt} disabled={readOnly}
                        onChange={(e) => setLine(i, 'hasReceipt', e.target.checked)} />
                    </td>
                    <td className="center">
                      <input type="checkbox" checked={!!l.hasInvoiceReg} disabled={readOnly}
                        onChange={(e) => setLine(i, 'hasInvoiceReg', e.target.checked)} />
                      {l.hasInvoiceReg && (
                        <input
                          value={l.invoiceRegNo ?? ''} disabled={readOnly} placeholder="T+13桁"
                          onChange={(e) => setLine(i, 'invoiceRegNo', e.target.value)}
                          style={{ ...cell, marginTop: 3, fontSize: 11 }} />
                      )}
                    </td>
                    <td>
                      <button type="button" className="btn small" disabled={readOnly}
                        onClick={() => copyLine(i)}>複製</button>
                      <button type="button" className="btn small" disabled={readOnly}
                        style={{ marginLeft: 4 }} onClick={() => removeLine(i)}>削除</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <StatRow>
          <Stat label="合計 (税込)" value={req.totalAmount} />
          <Stat label="控除対象消費税" value={req.totalTax} />
          <Stat label="費用計上額" value={req.totalNet} />
        </StatRow>
      </Card>

      {errors.length > 0 && (
        <WarnBox title={`直してください (${errors.length} 件)`}>
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {errors.map((e, i) => <li key={i}><b>{e.target}</b> : {e.message}</li>)}
          </ul>
        </WarnBox>
      )}
      {warnings.length > 0 && (
        <NoteBox title={`確認してください (${warnings.length} 件)`}>
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {warnings.map((w, i) => <li key={i}><b>{w.target}</b> : {w.message}</li>)}
          </ul>
        </NoteBox>
      )}

      <Toolbar>
        <button type="button" className="btn" onClick={() => navigate('/expense')}>戻る</button>
        <button type="button" className="btn" onClick={() => doSave(false)} disabled={readOnly || save.busy}>
          下書き保存
        </button>
        <button
          type="button" className="btn primary"
          onClick={() => doSave(true)}
          disabled={readOnly || save.busy || errors.length > 0 || req.lines.length === 0}
        >
          保存して提出
        </button>
      </Toolbar>

      <ErrorText>{save.error}</ErrorText>
    </>
  );
}

const cell = {
  width: '100%', border: '1px solid var(--border)', borderRadius: 3,
  padding: '3px 5px', fontSize: 12.5,
};

/** サーバーが計算した税額だけを取り込む。 */
/** 画面の明細の税額が、サーバーの計算結果と同じか。 */
function sameTax(lines, computed) {
  if (!computed || computed.length !== lines.length) return false;
  return lines.every((l, i) => {
    const c = pickTax(computed[i]);
    return Number(l.taxAmount) === Number(c.taxAmount) && Number(l.netAmount) === Number(c.netAmount)
      && Number(l.deductibleTax) === Number(c.deductibleTax) && Number(l.nonDeductibleTax) === Number(c.nonDeductibleTax);
  });
}

function pickTax(l) {
  if (!l) return {};
  return {
    taxAmount: l.taxAmount, netAmount: l.netAmount,
    deductibleTax: l.deductibleTax, nonDeductibleTax: l.nonDeductibleTax,
  };
}
