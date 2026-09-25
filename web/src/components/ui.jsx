/**
 * 画面を組むための共通部品。
 *
 * 業務画面は「絞り込み → 一覧 → 明細 → 操作ボタン」の形の繰り返しなので、
 * その形をここで 1 つに決めておき、各画面は中身だけを書く。
 */

import { useEffect, useState } from 'react';
import { money, percent, qty, statusTone, date as fmtDate, dateTime as fmtDateTime } from '../lib/format.js';

/*============================================================
 * 見出し・入れ物
 *==========================================================*/

export function PageHead({ title, description, children }) {
  return (
    <div className="pagehead">
      <h1>{title}</h1>
      {description && <p>{description}</p>}
      {children}
    </div>
  );
}

export function Card({ title, children, style }) {
  return (
    <section className="card" style={style}>
      {title && <h2>{title}</h2>}
      <div className="inner">{children}</div>
    </section>
  );
}

export function Toolbar({ children, note }) {
  return (
    <div className="toolbar">
      {children}
      {note && <span className="note">{note}</span>}
    </div>
  );
}

export function Tabs({ tabs, active, onChange }) {
  return (
    <div className="tabs">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          className={t.key === active ? 'active' : ''}
          onClick={() => onChange(t.key)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/*============================================================
 * 入力
 *==========================================================*/

export function Field({ label, children, style }) {
  return (
    <div className="field" style={style}>
      {label && <label>{label}</label>}
      {children}
    </div>
  );
}

export function TextInput({ label, value, onChange, style, ...rest }) {
  return (
    <Field label={label} style={style}>
      <input
        value={value ?? ''}
        onChange={(e) => onChange?.(e.target.value)}
        {...rest}
      />
    </Field>
  );
}

export function NumberInput({ label, value, onChange, style, ...rest }) {
  return (
    <Field label={label} style={style}>
      <input
        className="num"
        type="number"
        value={value ?? ''}
        onChange={(e) => onChange?.(e.target.value === '' ? null : Number(e.target.value))}
        {...rest}
      />
    </Field>
  );
}

export function DateInput({ label, value, onChange, style, ...rest }) {
  return (
    <Field label={label} style={style}>
      <input type="date" value={value ?? ''} onChange={(e) => onChange?.(e.target.value)} {...rest} />
    </Field>
  );
}

/**
 * 選択欄。options は { value, label } の配列。
 * empty を渡すと「すべて」のような空の選択肢を先頭に足す。
 */
export function Select({ label, value, onChange, options, empty, style, ...rest }) {
  return (
    <Field label={label} style={style}>
      <select value={value ?? ''} onChange={(e) => onChange?.(e.target.value)} {...rest}>
        {empty !== undefined && <option value="">{empty}</option>}
        {(options ?? []).map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </Field>
  );
}

export function CheckBox({ label, checked, onChange, ...rest }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange?.(e.target.checked)} {...rest} />
      {label}
    </label>
  );
}

export function TextArea({ label, value, onChange, rows = 4, style, ...rest }) {
  return (
    <Field label={label} style={style}>
      <textarea rows={rows} value={value ?? ''} onChange={(e) => onChange?.(e.target.value)} {...rest} />
    </Field>
  );
}

/*============================================================
 * 一覧
 *==========================================================*/

/**
 * 表。
 *
 * columns は次の形:
 *   { key, header, width, align: 'num'|'center', render: (row) => ReactNode }
 * render を省くと row[key] をそのまま出す。
 */
export function DataGrid({
  columns, rows, rowKey, selectedKey, onSelect, onActivate, empty = 'データがありません。', maxHeight,
}) {
  const keyOf = (r, i) => (rowKey ? rowKey(r) : i);

  return (
    <div className="gridwrap" style={maxHeight ? { maxHeight } : undefined}>
      <table className="grid">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={c.align ?? ''} style={c.width ? { width: c.width } : undefined}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(rows ?? []).length === 0 ? (
            <tr><td className="empty" colSpan={columns.length}>{empty}</td></tr>
          ) : (
            rows.map((r, i) => {
              const k = keyOf(r, i);
              return (
                <tr
                  key={k}
                  className={[
                    onSelect || onActivate ? 'selectable' : '',
                    selectedKey !== undefined && selectedKey === k ? 'selected' : '',
                  ].join(' ').trim()}
                  onClick={() => onSelect?.(r)}
                  onDoubleClick={() => onActivate?.(r)}
                >
                  {columns.map((c) => (
                    <td key={c.key} className={cellClass(c, r)} title={titleOf(c, r)}>
                      {c.render ? c.render(r) : defaultCell(c, r)}
                    </td>
                  ))}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

/** 省略された文字を hover で読めるようにする。 */
function titleOf(c, row) {
  const v = row[c.key];
  if (v === null || v === undefined || typeof v === 'object') return undefined;
  const s = String(v);
  return s.length > 12 ? s : undefined;
}

function cellClass(c, row) {
  const classes = [c.align ?? '', c.wrap ? 'wrap' : ''];
  if (c.align === 'num' && c.negative !== false) {
    const v = row[c.key];
    if (typeof v === 'number' && v < 0) classes.push('minus');
  }
  return classes.join(' ').trim();
}

function defaultCell(c, row) {
  const v = row[c.key];
  if (v === null || v === undefined) return '';
  if (c.format === 'money') return money(v);
  if (c.format === 'qty') return qty(v);
  if (c.format === 'percent') return percent(v);
  if (c.format === 'date') return fmtDate(v);
  if (c.format === 'datetime') return fmtDateTime(v);
  if (typeof v === 'boolean') return v ? '○' : '';
  return String(v);
}

/** 状態を色つきで出す。 */
export function StatusBadge({ status, label, tone }) {
  return <span className={`badge ${tone ?? statusTone(status)}`}>{label ?? status}</span>;
}

/*============================================================
 * 数字のまとめ
 *==========================================================*/

export function StatRow({ children, style }) {
  return <div className="stat-row" style={style}>{children}</div>;
}

export function Stat({ label, value, format = 'money', unit }) {
  const n = Number(value ?? 0);
  const shown =
    format === 'money' ? money(n)
      : format === 'percent' ? percent(n)
        : format === 'qty' ? qty(n)
          : String(value ?? '');
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className={`value ${format !== 'text' && n < 0 ? 'minus' : ''}`}>
        {shown}{unit ? <span style={{ fontSize: 12, marginLeft: 3 }}>{unit}</span> : null}
      </div>
    </div>
  );
}

/*============================================================
 * 通知
 *==========================================================*/

export function NoteBox({ title, children }) {
  return <div className="note-box">{title && <b>{title}</b>}{children}</div>;
}

export function WarnBox({ title, children }) {
  return <div className="warn-box">{title && <b>{title}</b>}{children}</div>;
}

export function OkBox({ title, children }) {
  return <div className="ok-box">{title && <b>{title}</b>}{children}</div>;
}

export function ErrorText({ children }) {
  if (!children) return null;
  return <div className="error-text">{children}</div>;
}

export function Loading({ children = '読み込んでいます ...' }) {
  return <div className="loading">{children}</div>;
}

/*============================================================
 * ダイアログ
 *==========================================================*/

export function Modal({ title, children, onClose, footer, width }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className="modal" style={width ? { width } : undefined}>
        <header>{title}</header>
        <div className="content">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

/** はい / いいえ を聞く。 */
export function ConfirmModal({ title, message, confirmLabel = 'はい', danger, onConfirm, onClose }) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      width={460}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button type="button" className={`btn ${danger ? 'danger' : 'primary'}`} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </>
      )}
    >
      <div style={{ whiteSpace: 'pre-wrap' }}>{message}</div>
    </Modal>
  );
}

/** 理由を入力させる。必須にもできる。 */
export function ReasonModal({ title, message, required = true, confirmLabel = '実行', onConfirm, onClose }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const submit = () => {
    if (required && !reason.trim()) {
      setError('理由を入力してください。');
      return;
    }
    onConfirm(reason.trim());
  };

  return (
    <Modal
      title={title}
      onClose={onClose}
      width={520}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button type="button" className="btn primary" onClick={submit}>{confirmLabel}</button>
        </>
      )}
    >
      {message && <p style={{ marginTop: 0 }}>{message}</p>}
      <TextArea label={`理由${required ? ' (必須)' : ''}`} value={reason} onChange={setReason} rows={4} />
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}
