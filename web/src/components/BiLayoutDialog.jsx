/**
 * BI 画面の表示設定。
 *
 * 「何を」「どの形で」「どの順で」「何枚」出すかを、この 1 画面で決める。
 * カードは指標ごとに 1 行あり、出す / 出さないをチェックで切り替える。
 *
 * 保存するまでサーバーには送らない。
 * 「自分だけ」で保存すればその人の画面だけが変わり、
 * 「全社」で保存すると、自分用の設定を持たない人の画面が変わる
 * (全社にできるのはシステム管理者だけ)。
 *
 * C# 版の BiLayoutForm に対応する。
 */

import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import {
  CheckBox, ErrorText, Loading, Modal, NumberInput, Select, TextInput, Toolbar,
} from './ui.jsx';

export default function BiLayoutDialog({ onClose, onSaved }) {
  const { user } = useSession();

  const [catalog, setCatalog] = useState(null);
  const [savedList, setSavedList] = useState([]);
  const [fallback, setFallback] = useState(null);
  const [selectedId, setSelectedId] = useState(0);
  const [layout, setLayout] = useState(null);
  const [scope, setScope] = useState('MINE');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;

    Promise.all([api.get('/api/layout/catalog'), api.get('/api/layout/bi/list')])
      .then(([cat, list]) => {
        if (!alive) return;
        setCatalog(cat);
        setSavedList(list.layouts);
        setFallback(list.fallback);

        const first = list.layouts[0] ?? null;
        setSelectedId(first?.layoutId ?? 0);
        setLayout(clone(first ?? list.fallback));
        setScope(first && first.ownerUserId === null ? 'ALL' : 'MINE');
      })
      .catch((e) => { if (alive) setError(e.message); });

    return () => { alive = false; };
  }, []);

  if (error && !layout) {
    return (
      <Modal title="BI 画面の表示設定" onClose={onClose}>
        <ErrorText>{error}</ErrorText>
      </Modal>
    );
  }

  if (!layout || !catalog) {
    return <Modal title="BI 画面の表示設定" onClose={onClose}><Loading /></Modal>;
  }

  /*--- 画面の操作 -------------------------------------------*/

  const set = (patch) => setLayout((l) => ({ ...l, ...patch }));

  const setCard = (metricKey, patch) => setLayout((l) => ({
    ...l,
    cards: l.cards.map((c) => (c.metricKey === metricKey ? { ...c, ...patch } : c)),
  }));

  const move = (metricKey, delta) => setLayout((l) => {
    const sorted = sortCards(l.cards);
    const from = sorted.findIndex((c) => c.metricKey === metricKey);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= sorted.length) return l;

    const next = [...sorted];
    [next[from], next[to]] = [next[to], next[from]];

    return { ...l, cards: next.map((c, i) => ({ ...c, displayOrder: (i + 1) * 10 })) };
  });

  const pick = (id) => {
    setSelectedId(id);
    const found = savedList.find((l) => l.layoutId === id);
    setLayout(clone(found ?? fallback));
    setScope(found && found.ownerUserId === null ? 'ALL' : 'MINE');
  };

  const reset = () => setLayout((l) => ({
    ...clone(fallback), layoutId: l.layoutId, layoutName: l.layoutName,
  }));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const current = savedList.find((l) => l.layoutId === layout.layoutId);
      const changedScope = current && ((current.ownerUserId === null) !== (scope === 'ALL'));

      await api.post('/api/layout/bi', {
        ...layout,
        layoutId: changedScope ? 0 : layout.layoutId,
        scope,
      });

      onSaved?.();
      onClose?.();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!layout.layoutId) { setError('まだ保存されていない設定です。'); return; }
    if (!window.confirm(`${layout.layoutName} を削除します。よろしいですか?`)) return;

    setBusy(true);
    setError(null);
    try {
      await api.del(`/api/layout/bi/${layout.layoutId}`);
      onSaved?.();
      onClose?.();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  /*--- 描画 -------------------------------------------------*/

  const cards = sortCards(layout.cards);
  const metricOf = (key) => catalog.metrics.find((m) => m.key === key);
  const shown = cards.filter((c) => c.isVisible).length;

  return (
    <Modal
      title="BI 画面の表示設定"
      width={1060}
      onClose={onClose}
      footer={(
        <>
          <span style={{ color: 'var(--sub)', marginRight: 'auto' }}>
            {`出すカード ${shown} 枚　横に ${layout.columnCount} 枚ずつ並べます。`}
          </span>
          <button type="button" className="btn" disabled={busy || !layout.layoutId} onClick={remove}>
            削除
          </button>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
          <button type="button" className="btn primary" disabled={busy} onClick={save}>
            保存して反映
          </button>
        </>
      )}
    >
      <Toolbar>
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
        <NumberInput
          label="横に並べる枚数" value={layout.columnCount} min="1" max="3"
          onChange={(v) => set({ columnCount: clamp(Number(v) || 1, 1, 3) })}
        />
        <NumberInput
          label="カードの高さ" value={layout.cardHeight} min="140" max="800" step="10"
          onChange={(v) => set({ cardHeight: clamp(Number(v) || 260, 140, 800) })}
        />
        <CheckBox
          label="上に売上高と営業利益を出す" checked={layout.showKpi}
          onChange={(v) => set({ showKpi: v })}
        />
        <button type="button" className="btn" onClick={reset}>既定に戻す</button>
      </Toolbar>

      <ErrorText>{error}</ErrorText>

      <div className="gridwrap" style={{ maxHeight: '46vh' }}>
        <table className="grid">
          <thead>
            <tr>
              <th style={{ width: 44 }}>出す</th>
              <th style={{ width: 170 }}>指標</th>
              <th style={{ width: 150 }}>見出し</th>
              <th style={{ width: 106 }}>表示形式</th>
              <th style={{ width: 96 }}>並び</th>
              <th style={{ width: 64 }}>上位</th>
              <th style={{ width: 64 }}>列数</th>
              <th style={{ width: 48 }}>凡例</th>
              <th style={{ width: 48 }}>数字</th>
              <th style={{ width: 74 }}>順</th>
            </tr>
          </thead>
          <tbody>
            {cards.map((c, i) => {
              const metric = metricOf(c.metricKey);
              if (!metric) return null;

              return (
                <tr key={c.metricKey}>
                  <td>
                    <input
                      type="checkbox" checked={c.isVisible}
                      onChange={(e) => setCard(c.metricKey, { isVisible: e.target.checked })}
                    />
                  </td>
                  <td title={metric.description}>{metric.name}</td>
                  <td>
                    <input
                      className="cellinput" value={c.title ?? ''}
                      placeholder={metric.name}
                      onChange={(e) => setCard(c.metricKey, { title: e.target.value })}
                    />
                  </td>
                  <td>
                    <select
                      className="cellinput" value={c.chartKind}
                      onChange={(e) => setCard(c.metricKey, { chartKind: e.target.value })}
                    >
                      {/* その指標で出せる形だけを並べる */}
                      {metric.allowedKinds.map((k) => (
                        <option key={k} value={k}>
                          {catalog.chartKinds.find((x) => x.code === k)?.name ?? k}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select
                      className="cellinput" value={c.sortMode} disabled={!metric.supportsSort}
                      title={metric.supportsSort ? undefined : 'この指標では並べ替えは効きません'}
                      onChange={(e) => setCard(c.metricKey, { sortMode: e.target.value })}
                    >
                      {catalog.sortModes.map((s) => (
                        <option key={s.code} value={s.code}>{s.name}</option>
                      ))}
                    </select>
                  </td>
                  <td className="num">
                    <input
                      className="cellinput" type="number" min="0" max="50"
                      value={c.topN} disabled={!metric.supportsTopN}
                      title={metric.supportsTopN ? '0 ならすべて' : 'この指標では件数の絞り込みは効きません'}
                      style={{ textAlign: 'right' }}
                      onChange={(e) => setCard(c.metricKey, {
                        topN: clamp(Number(e.target.value) || 0, 0, 50),
                      })}
                    />
                  </td>
                  <td className="num">
                    <input
                      className="cellinput" type="number" min="1" max={layout.columnCount}
                      value={c.columnSpan} style={{ textAlign: 'right' }}
                      onChange={(e) => setCard(c.metricKey, {
                        columnSpan: clamp(Number(e.target.value) || 1, 1, layout.columnCount),
                      })}
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox" checked={c.showLegend}
                      onChange={(e) => setCard(c.metricKey, { showLegend: e.target.checked })}
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox" checked={c.showValue}
                      onChange={(e) => setCard(c.metricKey, { showValue: e.target.checked })}
                    />
                  </td>
                  <td>
                    <button
                      type="button" className="btn small" disabled={i === 0}
                      onClick={() => move(c.metricKey, -1)}
                    >
                      ↑
                    </button>
                    {' '}
                    <button
                      type="button" className="btn small" disabled={i === cards.length - 1}
                      onClick={() => move(c.metricKey, 1)}
                    >
                      ↓
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="formgrid" style={{ marginTop: 12 }}>
        <Select
          label="保存先" value={scope} onChange={setScope}
          options={[
            { value: 'MINE', label: '自分だけ' },
            ...(user?.isAdmin ? [{ value: 'ALL', label: '全社' }] : []),
          ]}
        />
        <TextInput
          label="設定の名前" value={layout.layoutName}
          onChange={(v) => set({ layoutName: v })}
        />
      </div>

      <CheckBox
        label="この設定を既定にする" checked={layout.isDefault}
        onChange={(v) => set({ isDefault: v })}
      />
    </Modal>
  );
}

function sortCards(cards) {
  return [...cards].sort((a, b) => (a.displayOrder - b.displayOrder) || (a.cardNo - b.cardNo));
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function clone(layout) {
  return JSON.parse(JSON.stringify(layout));
}
