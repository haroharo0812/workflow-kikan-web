/**
 * グラフ。
 *
 * 経営ダッシュボードで使う棒・折れ線・円の 3 種類だけを、
 * 素の SVG で描く。外部のグラフ部品を入れると読み込みが重くなるうえ、
 * 配色も業務画面から浮くため、必要な分だけここに持つ。
 *
 * 数字そのものは必ず表と併記する前提で、グラフは傾向をつかむ用途に絞る。
 */

import { money } from '../lib/format.js';

/** 系列の色。順に使う。 */
const COLORS = [
  '#174e80', '#008272', '#b87600', '#b22828', '#6b4fa0',
  '#2b7a9e', '#8a6d3b', '#4a7c2f', '#a03e7a', '#5a6572',
];

/*============================================================
 * 棒グラフ + 折れ線 (月次推移)
 *==========================================================*/

/**
 * 月ごとの棒グラフ。`series` は [{ key, label, color? }]。
 * `line` を渡すと、その系列だけ折れ線で重ねる。
 */
export function BarChart({ rows, xKey, series, line = null, height = 220, format = money }) {
  const width = 760;
  const pad = { top: 16, right: 16, bottom: 28, left: 64 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const values = rows.flatMap((r) => series.map((s) => Number(r[s.key]) || 0))
    .concat(line ? rows.map((r) => Number(r[line.key]) || 0) : []);

  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;

  const y = (v) => pad.top + innerH - ((v - min) / span) * innerH;
  const bandW = innerW / Math.max(1, rows.length);
  const barW = Math.max(3, (bandW - 8) / series.length);

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => min + span * t);

  /* C# 版・Java 版と同じく不具合を修正: 横軸のラベルを全部書いていて、会社名のような長いラベルは
     重なっていた。いちばん長いラベルの幅 (と 8px の間) を目安に間引く */
  const longest = Math.max(...rows.map((r) => {
    let w = 0;
    for (const ch of String(r[xKey] ?? '')) w += ch.charCodeAt(0) < 0x2000 ? 5.5 : 10;
    return w + 8;
  }), 1);
  const step = Math.max(1, Math.ceil(longest / bandW));

  return (
    <div style={{ overflowX: 'auto' }}>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', minWidth: 520 }} role="img">
        {ticks.map((t, i) => (
          <g key={i}>
            <line
              x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)}
              stroke="var(--border)" strokeWidth="1"
            />
            <text
              x={pad.left - 6} y={y(t) + 4} textAnchor="end"
              fontSize="10" fill="var(--sub)" fontFamily="var(--mono)"
            >
              {shortYen(t)}
            </text>
          </g>
        ))}

        {rows.map((r, i) => (
          <g key={i}>
            {series.map((s, n) => {
              const v = Number(r[s.key]) || 0;
              const top = Math.min(y(v), y(0));
              const h = Math.abs(y(v) - y(0));
              return (
                <rect
                  key={s.key}
                  x={pad.left + i * bandW + 4 + n * barW}
                  y={top}
                  width={barW - 1}
                  height={Math.max(1, h)}
                  fill={s.color ?? COLORS[n % COLORS.length]}
                  opacity={s.faded ? 0.35 : 1}
                >
                  <title>{`${r[xKey]} ${s.label} ${format(v)}`}</title>
                </rect>
              );
            })}
            {i % step === 0 && (
              <text
                x={pad.left + i * bandW + bandW / 2} y={height - 8}
                textAnchor="middle" fontSize="10" fill="var(--sub)"
              >
                {r[xKey]}
              </text>
            )}
          </g>
        ))}

        {line && (
          <>
            <polyline
              fill="none"
              stroke={line.color ?? COLORS[3]}
              strokeWidth="2"
              points={rows.map((r, i) =>
                `${pad.left + i * bandW + bandW / 2},${y(Number(r[line.key]) || 0)}`).join(' ')}
            />
            {rows.map((r, i) => (
              <circle
                key={i}
                cx={pad.left + i * bandW + bandW / 2}
                cy={y(Number(r[line.key]) || 0)}
                r="3"
                fill={line.color ?? COLORS[3]}
              >
                <title>{`${r[xKey]} ${line.label} ${format(Number(r[line.key]) || 0)}`}</title>
              </circle>
            ))}
          </>
        )}

        <line
          x1={pad.left} x2={width - pad.right} y1={y(0)} y2={y(0)}
          stroke="var(--text)" strokeWidth="1"
        />
      </svg>

      <Legend items={[...series, ...(line ? [{ ...line, isLine: true }] : [])]} />
    </div>
  );
}

/*============================================================
 * 円グラフ (費用の内訳)
 *==========================================================*/

export function PieChart({ rows, nameKey = 'name', valueKey = 'amount', size = 220 }) {
  const total = rows.reduce((s, r) => s + (Number(r[valueKey]) || 0), 0);
  if (total <= 0) return <div style={{ color: 'var(--sub)' }}>データがありません。</div>;

  const r = size / 2 - 4;
  const cx = size / 2;
  const cy = size / 2;

  let angle = -Math.PI / 2;
  const slices = rows.map((row, i) => {
    const value = Number(row[valueKey]) || 0;
    const sweep = (value / total) * Math.PI * 2;
    const from = angle;
    angle += sweep;

    const x1 = cx + r * Math.cos(from);
    const y1 = cy + r * Math.sin(from);
    const x2 = cx + r * Math.cos(angle);
    const y2 = cy + r * Math.sin(angle);
    const large = sweep > Math.PI ? 1 : 0;

    return {
      key: row[nameKey],
      value,
      color: COLORS[i % COLORS.length],
      // 100% のときは円弧で閉じられないので、円そのものを描く
      path: rows.length === 1
        ? null
        : `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`,
      rate: Math.round((value / total) * 1000) / 10,
    };
  });

  return (
    <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
      <svg viewBox={`0 0 ${size} ${size}`} style={{ width: size, height: size, flexShrink: 0 }} role="img">
        {slices.map((s, i) => (s.path
          ? <path key={i} d={s.path} fill={s.color}><title>{`${s.key} ${money(s.value)} (${s.rate}%)`}</title></path>
          : <circle key={i} cx={cx} cy={cy} r={r} fill={s.color}><title>{`${s.key} ${money(s.value)}`}</title></circle>
        ))}
      </svg>

      <table className="grid" style={{ flex: 1, minWidth: 260 }}>
        <tbody>
          {slices.map((s, i) => (
            <tr key={i}>
              <td style={{ width: 18 }}>
                <span style={{
                  display: 'inline-block', width: 11, height: 11,
                  background: s.color, borderRadius: 2,
                }}
                />
              </td>
              <td>{s.key}</td>
              <td style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}>{money(s.value)}</td>
              <td style={{ textAlign: 'right', fontFamily: 'var(--mono)', width: 60 }}>{s.rate}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/*============================================================
 * 共通
 *==========================================================*/

function Legend({ items }) {
  return (
    <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 4, fontSize: 12 }}>
      {items.map((s, i) => (
        <span key={s.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span style={{
            display: 'inline-block',
            width: s.isLine ? 14 : 11,
            height: s.isLine ? 3 : 11,
            background: s.color ?? COLORS[i % COLORS.length],
            borderRadius: 2,
            opacity: s.faded ? 0.35 : 1,
          }}
          />
          <span style={{ color: 'var(--sub)' }}>{s.label}</span>
        </span>
      ))}
    </div>
  );
}

/** 目盛りの金額を短く出す (1,234,567 → 123万)。 */
function shortYen(v) {
  const a = Math.abs(v);
  if (a >= 100000000) return `${Math.round(v / 10000000) / 10}億`;
  if (a >= 10000) return `${Math.round(v / 10000)}万`;
  return String(Math.round(v));
}

export { COLORS };
