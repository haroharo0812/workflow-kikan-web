/**
 * 帳票レイアウトの設定。
 *
 * 左に列の一覧 (出す / 出さない・順・見出し・幅・寄せ・書式・合計)、
 * 右に用紙の設定を置く。保存するまでサーバーには送らない。
 *
 * この部品を、帳票の画面から開くダイアログと、
 * メニューの「帳票レイアウト設定」(ReportLayoutView) の両方で使う。
 * C# 版の ReportLayoutEditor に対応する。
 */

import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import {
  CheckBox, ErrorText, Loading, NumberInput, OkBox, Select, TextInput, Toolbar,
} from './ui.jsx';

export default function ReportLayoutEditor({ reportKey: fixedKey, isAdmin = false }) {
  const catalog = useAsync(() => api.get('/api/layout/catalog'), []);

  const [reportKey, setReportKey] = useState(fixedKey ?? '');
  const [savedList, setSavedList] = useState([]);
  const [fallback, setFallback] = useState(null);
  const [selectedId, setSelectedId] = useState(0);
  const [layout, setLayout] = useState(null);
  const [scope, setScope] = useState('MINE');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);

  const reports = catalog.data?.reports ?? [];

  /* 帳票を選んでいなければ、先頭のものにする */
  useEffect(() => {
    if (!reportKey && reports.length > 0) setReportKey(fixedKey ?? reports[0].key);
  }, [reports, reportKey, fixedKey]);

  /* 帳票が決まったら、保存済みの設定を読む */
  useEffect(() => {
    if (!reportKey) return;

    let alive = true;
    setError(null);
    api.get(`/api/layout/report/${reportKey}/list`)
      .then((d) => {
        if (!alive) return;
        setSavedList(d.layouts);
        setFallback(d.fallback);

        const first = d.layouts[0] ?? null;
        setSelectedId(first?.layoutId ?? 0);
        setLayout(clone(first ?? d.fallback));
        setScope(first && first.ownerUserId === null ? 'ALL' : 'MINE');
      })
      .catch((e) => { if (alive) setError(e.message); });

    return () => { alive = false; };
  }, [reportKey]);

  const def = reports.find((r) => r.key === reportKey);
  const papers = catalog.data?.papers ?? [];

  const bodyWidth = useMemo(() => {
    if (!layout) return 0;
    const paper = papers.find((p) => p.code === layout.paperSize);
    if (!paper) return 0;
    const width = layout.orientation === 'LANDSCAPE' ? paper.heightMm : paper.widthMm;
    return Math.round((width - layout.marginLeftMm - layout.marginRightMm) * 10) / 10;
  }, [layout, papers]);

  const usedWidth = useMemo(() => {
    if (!layout) return 0;
    return Math.round(layout.columns.filter((c) => c.isVisible)
      .reduce((s, c) => s + (Number(c.widthMm) || 0), 0) * 10) / 10;
  }, [layout]);

  if (catalog.loading) return <Loading />;
  if (catalog.error) return <ErrorText>{catalog.error}</ErrorText>;

  /*--- 画面の操作 -------------------------------------------*/

  const set = (patch) => setLayout((l) => ({ ...l, ...patch }));

  const setColumn = (key, patch) => setLayout((l) => ({
    ...l,
    columns: l.columns.map((c) => (c.columnKey === key ? { ...c, ...patch } : c)),
  }));

  const move = (key, delta) => setLayout((l) => {
    const sorted = sortColumns(l.columns);
    const from = sorted.findIndex((c) => c.columnKey === key);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= sorted.length) return l;

    const next = [...sorted];
    [next[from], next[to]] = [next[to], next[from]];

    return { ...l, columns: next.map((c, i) => ({ ...c, displayOrder: (i + 1) * 10 })) };
  });

  const setAllVisible = (visible) => setLayout((l) => ({
    ...l, columns: l.columns.map((c) => ({ ...c, isVisible: visible })),
  }));

  /** 出す列の幅を、用紙の内側にちょうど収まるよう同じ割合で伸縮させる。 */
  const fitWidths = () => setLayout((l) => {
    const shown = l.columns.filter((c) => c.isVisible);
    const total = shown.reduce((s, c) => s + (Number(c.widthMm) || 0), 0);
    if (shown.length === 0 || total <= 0) return l;

    const scale = bodyWidth / total;
    return {
      ...l,
      columns: l.columns.map((c) => (c.isVisible
        ? { ...c, widthMm: clamp(Math.round((Number(c.widthMm) || 0) * scale * 10) / 10, 5, 200) }
        : c)),
    };
  });

  const pick = (id) => {
    setSelectedId(id);
    setMessage(null);

    const found = savedList.find((l) => l.layoutId === id);
    setLayout(clone(found ?? fallback));
    setScope(found && found.ownerUserId === null ? 'ALL' : 'MINE');
  };

  const reset = () => {
    setMessage(null);
    setLayout((l) => ({ ...clone(fallback), layoutId: l.layoutId, layoutName: l.layoutName }));
  };

  const reload = async (keepId) => {
    const d = await api.get(`/api/layout/report/${reportKey}/list`);
    setSavedList(d.layouts);
    setFallback(d.fallback);

    const found = d.layouts.find((l) => l.layoutId === keepId) ?? d.layouts[0] ?? null;
    setSelectedId(found?.layoutId ?? 0);
    setLayout(clone(found ?? d.fallback));
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      /* 保存先を変えたときは新しい行にする (自分用として写しを作る動きになる) */
      const current = savedList.find((l) => l.layoutId === layout.layoutId);
      const changedScope = current
        && ((current.ownerUserId === null) !== (scope === 'ALL'));

      const res = await api.post('/api/layout/report', {
        ...layout,
        layoutId: changedScope ? 0 : layout.layoutId,
        reportKey,
        scope,
      });

      setMessage(scope === 'ALL' ? '全社の設定として保存しました。' : '自分の設定として保存しました。');
      await reload(res.layoutId);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!layout?.layoutId) { setError('まだ保存されていない設定です。'); return; }
    if (!window.confirm(`${layout.layoutName} を削除します。よろしいですか?`)) return;

    setBusy(true);
    setError(null);
    try {
      await api.del(`/api/layout/report/${reportKey}/${layout.layoutId}`);
      setMessage('削除しました。');
      await reload(0);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  /*--- 描画 -------------------------------------------------*/

  if (!layout) return <Loading />;

  const columns = sortColumns(layout.columns);

  return (
    <>
      <Toolbar note={def?.description}>
        <Select
          label="帳票" value={reportKey} onChange={setReportKey} disabled={!!fixedKey}
          options={reports.map((r) => ({ value: r.key, label: `${r.category} : ${r.name}` }))}
        />
        <Select
          label="設定" value={String(selectedId)} onChange={(v) => pick(Number(v))}
          options={[
            { value: '0', label: '(新規に作る)' },
            ...savedList.map((l) => ({
              value: String(l.layoutId),
              label: `${l.ownerUserId === null ? '全社' : '自分'} : ${l.layoutName}${l.isDefault ? ' (既定)' : ''}`,
            })),
          ]}
        />
        <button type="button" className="btn" onClick={reset}>既定に戻す</button>
      </Toolbar>

      <ErrorText>{error}</ErrorText>
      {message && <OkBox title={message}>この設定は、Excel 出力と印刷の両方に効きます。</OkBox>}

      <div className="tile-row" style={{ alignItems: 'flex-start' }}>
        {/*--- 列 ---*/}
        <div style={{ flex: 2, minWidth: 520 }}>
          <Toolbar note={`列の幅の合計 ${usedWidth} mm ／ 用紙の内側 ${bodyWidth} mm`
            + (usedWidth > bodyWidth ? '　※ 縮めて刷られます' : '')}
          >
            <button type="button" className="btn" onClick={() => setAllVisible(true)}>全部出す</button>
            <button type="button" className="btn" onClick={() => setAllVisible(false)}>全部隠す</button>
            <button type="button" className="btn" onClick={fitWidths}>幅を用紙に合わせる</button>
          </Toolbar>

          <div className="gridwrap" style={{ maxHeight: '52vh' }}>
            <table className="grid">
              <thead>
                <tr>
                  <th style={{ width: 44 }}>出す</th>
                  <th style={{ width: 150 }}>見出し</th>
                  <th style={{ width: 86 }}>幅 (mm)</th>
                  <th style={{ width: 84 }}>寄せ</th>
                  <th style={{ width: 92 }}>書式</th>
                  <th style={{ width: 48 }}>合計</th>
                  <th style={{ width: 74 }}>並び</th>
                </tr>
              </thead>
              <tbody>
                {columns.map((c, i) => (
                  <tr key={c.columnKey}>
                    <td>
                      <input
                        type="checkbox" checked={c.isVisible}
                        onChange={(e) => setColumn(c.columnKey, { isVisible: e.target.checked })}
                      />
                    </td>
                    <td>
                      <input
                        className="cellinput" value={c.caption ?? ''} style={{ width: '100%' }}
                        onChange={(e) => setColumn(c.columnKey, { caption: e.target.value })}
                      />
                    </td>
                    <td className="num">
                      <input
                        className="cellinput" type="number" min="5" max="200" step="1"
                        value={c.widthMm} style={{ width: 70, textAlign: 'right' }}
                        onChange={(e) => setColumn(c.columnKey, {
                          widthMm: clamp(Number(e.target.value) || 0, 5, 200),
                        })}
                      />
                    </td>
                    <td>
                      <select
                        className="cellinput" value={c.align} style={{ width: '100%' }}
                        onChange={(e) => setColumn(c.columnKey, { align: e.target.value })}
                      >
                        {(catalog.data.aligns ?? []).map((a) => (
                          <option key={a.code} value={a.code}>{a.name}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select
                        className="cellinput" value={c.valueFormat} style={{ width: '100%' }}
                        onChange={(e) => setColumn(c.columnKey, {
                          valueFormat: e.target.value,
                          // 文字に変えたら、合計のチェックも外す (保存で弾かれるため)
                          isTotal: isNumeric(e.target.value) ? c.isTotal : false,
                        })}
                      >
                        {(catalog.data.valueFormats ?? []).map((f) => (
                          <option key={f.code} value={f.code}>{f.name}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        type="checkbox" checked={c.isTotal} disabled={!isNumeric(c.valueFormat)}
                        title={isNumeric(c.valueFormat) ? undefined : '文字の列は合計できません'}
                        onChange={(e) => setColumn(c.columnKey, { isTotal: e.target.checked })}
                      />
                    </td>
                    <td>
                      <button
                        type="button" className="btn small" disabled={i === 0}
                        onClick={() => move(c.columnKey, -1)}
                      >
                        ↑
                      </button>
                      {' '}
                      <button
                        type="button" className="btn small" disabled={i === columns.length - 1}
                        onClick={() => move(c.columnKey, 1)}
                      >
                        ↓
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/*--- 用紙 ---*/}
        <div style={{ flex: 1, minWidth: 300 }}>
          <div className="formgrid">
            <Select
              label="用紙" value={layout.paperSize} onChange={(v) => set({ paperSize: v })}
              options={papers.map((p) => ({ value: p.code, label: p.name }))}
            />
            <Select
              label="向き" value={layout.orientation} onChange={(v) => set({ orientation: v })}
              options={[{ value: 'PORTRAIT', label: '縦' }, { value: 'LANDSCAPE', label: '横' }]}
            />
            <NumberInput label="上の余白 (mm)" value={layout.marginTopMm} onChange={(v) => set({ marginTopMm: v })} />
            <NumberInput label="下の余白 (mm)" value={layout.marginBottomMm} onChange={(v) => set({ marginBottomMm: v })} />
            <NumberInput label="左の余白 (mm)" value={layout.marginLeftMm} onChange={(v) => set({ marginLeftMm: v })} />
            <NumberInput label="右の余白 (mm)" value={layout.marginRightMm} onChange={(v) => set({ marginRightMm: v })} />
            <NumberInput label="文字の大きさ (pt)" value={layout.fontSize} onChange={(v) => set({ fontSize: v })} />
            <TextInput label="表題" value={layout.title ?? ''} onChange={(v) => set({ title: v })} />
            <TextInput label="見出しの文言" value={layout.headerText ?? ''} onChange={(v) => set({ headerText: v })} />
            <TextInput label="脚注" value={layout.footerText ?? ''} onChange={(v) => set({ footerText: v })} />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, margin: '10px 0' }}>
            <CheckBox label="会社名を出す" checked={layout.showCompanyName} onChange={(v) => set({ showCompanyName: v })} />
            <CheckBox label="出力した日時を出す" checked={layout.showPrintedAt} onChange={(v) => set({ showPrintedAt: v })} />
            <CheckBox label="ページ番号を出す" checked={layout.showPageNo} onChange={(v) => set({ showPageNo: v })} />
            <CheckBox label="ページごとに見出しを繰り返す" checked={layout.repeatHeader} onChange={(v) => set({ repeatHeader: v })} />
            <CheckBox label="罫線を引く" checked={layout.gridLines} onChange={(v) => set({ gridLines: v })} />
            <CheckBox label="1 行おきに色を敷く" checked={layout.zebraStripe} onChange={(v) => set({ zebraStripe: v })} />
            <CheckBox label="最後に合計を出す" checked={layout.showTotalRow} onChange={(v) => set({ showTotalRow: v })} />
          </div>

          <div className="formgrid">
            <Select
              label="保存先" value={scope} onChange={setScope}
              options={[
                { value: 'MINE', label: '自分だけ' },
                ...(isAdmin ? [{ value: 'ALL', label: '全社' }] : []),
              ]}
            />
            <TextInput
              label="設定の名前" value={layout.layoutName}
              onChange={(v) => set({ layoutName: v })}
            />
          </div>

          <CheckBox
            label="この帳票の既定にする" checked={layout.isDefault}
            onChange={(v) => set({ isDefault: v })}
          />

          <Toolbar>
            <button type="button" className="btn primary" disabled={busy} onClick={save}>保存</button>
            <button type="button" className="btn" disabled={busy || !layout.layoutId} onClick={remove}>
              この設定を削除
            </button>
          </Toolbar>
        </div>
      </div>
    </>
  );
}

/*============================================================
 * 補助
 *==========================================================*/

function sortColumns(columns) {
  return [...columns].sort((a, b) =>
    (a.displayOrder - b.displayOrder) || a.columnKey.localeCompare(b.columnKey));
}

function isNumeric(format) {
  return format === 'MONEY' || format === 'NUMBER' || format === 'PERCENT';
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function clone(layout) {
  return JSON.parse(JSON.stringify(layout));
}
