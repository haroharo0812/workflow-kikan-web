/**
 * BI 画面のカード 1 枚を描く。
 *
 * どの指標も { labels, series } の同じ形で渡ってくるので、
 * ここが表示形式 (棒・折れ線・横棒・円・表) の違いだけを引き受ける。
 * 表示形式は m_bi_layout_card の設定で切り替わる。
 *
 * 外部のグラフ部品は使わない。読み込みが重くなるうえ、
 * 配色が業務画面から浮くため、必要な分だけ素の SVG で描く。
 */

import { money, percent } from '../lib/format.js';

const SIZE = { width: 760, height: 260 };

/** 値の書き方。率の指標は「%」、それ以外は金額。 */
function fmt(value, isRate) {
  return isRate ? percent(value) : money(value);
}

/** 目盛りや棒のそばに書く短い形 (1,234,567 → 123万)。 */
function short(value, isRate) {
  if (isRate) return `${Math.round(value * 10) / 10}%`;

  const abs = Math.abs(value);
  if (abs >= 100_000_000) return `${Math.round(value / 100_000_000 * 10) / 10}億`;
  if (abs >= 10_000) return `${Math.round(value / 10_000)}万`;
  return String(Math.round(value));
}

/** おおよその文字の幅 (全角 1 字 = 文字の大きさ、半角はその 0.55 倍)。 */
function textWidth(text, fontSize) {
  let w = 0;
  for (const ch of String(text ?? '')) w += ch.charCodeAt(0) < 0x2000 ? fontSize * 0.55 : fontSize;
  return w;
}

/** 幅に入らない文字は末尾を「…」にする。 */
function ellipsize(text, fontSize, width) {
  const s = String(text ?? '');
  if (textWidth(s, fontSize) <= width) return s;
  let cut = s;
  while (cut.length > 1 && textWidth(`${cut}…`, fontSize) > width) cut = cut.slice(0, -1);
  return `${cut}…`;
}

export function MetricChart({ kind, data, showLegend = true, showValues = false, height = 260 }) {
  const labels = data?.labels ?? [];
  // 色の無い系列 (店舗売上・消化率などの画面から来るもの) は黒く塗られていたので、決まった順の色を当てる
  const series = (data?.series ?? []).map((x, i) => ({ ...x, color: x.color ?? PIE_COLORS[i % PIE_COLORS.length] }));
  if (data) data = { ...data, series };

  if (labels.length === 0 || series.length === 0) {
    return <div className="empty" style={{ padding: 20 }}>この条件では表示するデータがありません。</div>;
  }

  if (kind === 'TABLE') return <MetricTable data={data} />;
  if (kind === 'PIE') return <MetricPie data={data} showValues={showValues} />;
  if (kind === 'HBAR') return <MetricHBar data={data} showValues={showValues} height={height} />;

  return (
    <MetricBars
      data={data} height={height} showLegend={showLegend} showValues={showValues}
      allLines={kind === 'LINE'}
    />
  );
}

/*============================================================
 * 縦棒・折れ線
 *==========================================================*/

function MetricBars({ data, height, showLegend, showValues, allLines }) {
  const { labels, series, isRate } = data;
  const width = SIZE.width;
  const pad = { top: 14, right: 16, bottom: 30, left: 66 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const lines = series.filter((s) => allLines || s.asLine);
  const bars = allLines ? [] : series.filter((s) => !s.asLine);

  const values = series.flatMap((s) => s.values.map((v) => Number(v) || 0));
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;

  const y = (v) => pad.top + innerH - ((v - min) / span) * innerH;
  const bandW = innerW / Math.max(1, labels.length);
  const barW = bars.length === 0 ? 0 : Math.min((bandW - 8) / bars.length, 42);

  /* 目盛りは 5 本。C# 版・Java 版と同じく不具合を修正: グラフが低いと数字が重なっていたので、
     1 本あたり 24px 取れる数まで減らす */
  const tickCount = Math.max(1, Math.min(4, Math.floor(innerH / 24)));
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) => min + span * (i / tickCount));

  /* 横軸のラベルは、狭いときに間引く (重なると読めない)。
     C# 版・Java 版と同じく不具合を修正: 56px を目安にしていたため、長いラベルが重なっていた。
     いちばん長いラベルの幅 (と 8px の間) を目安にする */
  const longest = Math.max(56, ...labels.map((l) => textWidth(l, 10) + 8));
  const step = Math.max(1, Math.ceil(longest / bandW));

  return (
    <div style={{ overflowX: 'auto' }}>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', minWidth: 460 }} role="img">
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke="var(--border)" />
            <text
              x={pad.left - 6} y={y(t) + 4} textAnchor="end"
              fontSize="10" fill="var(--sub)" fontFamily="var(--mono)"
            >
              {short(t, isRate)}
            </text>
          </g>
        ))}

        {labels.map((label, i) => (
          <g key={i}>
            {bars.map((s, n) => {
              const v = Number(s.values[i]) || 0;
              const top = Math.min(y(v), y(0));
              const h = Math.max(1, Math.abs(y(v) - y(0)));
              const x = pad.left + i * bandW + (bandW - barW * bars.length) / 2 + barW * n;

              return (
                <g key={s.name}>
                  <rect x={x} y={top} width={Math.max(1, barW - 1)} height={h} fill={s.color}>
                    <title>{`${label} ${s.name} ${fmt(v, isRate)}`}</title>
                  </rect>
                  {showValues && barW >= 22 && (
                    <text
                      x={x + barW / 2} y={v >= 0 ? top - 3 : top + h + 10}
                      textAnchor="middle" fontSize="9" fill="var(--sub)" fontFamily="var(--mono)"
                    >
                      {short(v, isRate)}
                    </text>
                  )}
                </g>
              );
            })}

            {i % step === 0 && (
              <text
                x={pad.left + i * bandW + bandW / 2} y={height - 10}
                textAnchor="middle" fontSize="10" fill="var(--sub)"
              >
                {label}
              </text>
            )}
          </g>
        ))}

        {lines.map((s) => (
          <g key={s.name}>
            <polyline
              fill="none" stroke={s.color} strokeWidth="2"
              points={labels.map((_, i) =>
                `${pad.left + i * bandW + bandW / 2},${y(Number(s.values[i]) || 0)}`).join(' ')}
            />
            {labels.map((label, i) => (
              <circle
                key={i}
                cx={pad.left + i * bandW + bandW / 2}
                cy={y(Number(s.values[i]) || 0)}
                r="3" fill={s.color}
              >
                <title>{`${label} ${s.name} ${fmt(Number(s.values[i]) || 0, isRate)}`}</title>
              </circle>
            ))}
          </g>
        ))}

        <line x1={pad.left} x2={width - pad.right} y1={y(0)} y2={y(0)} stroke="var(--text)" />
      </svg>

      {showLegend && series.length > 1 && (
        <Legend series={series.map((s) => ({ ...s, asLine: allLines || s.asLine }))} />
      )}
    </div>
  );
}

/*============================================================
 * 横棒
 *==========================================================*/

function MetricHBar({ data, showValues, height }) {
  const { labels, series, isRate } = data;
  const s = series[0];

  const width = SIZE.width;
  /* C# 版・Java 版と同じく不具合を修正: 項目名の欄を 130px に固定し 12 文字で切っていたため、
     全角 12 文字の名前は欄からはみ出して左端が欠けていた。欄の幅を中身に合わせ
     (最小 130px、最大は幅の 35%)、それでも入らない名前は幅で末尾を「…」にする */
  const labelW = Math.max(130, Math.min(Math.max(0, ...labels.map((l) => textWidth(l, 11))) + 16, width * 0.35));
  const valueW = showValues ? 92 : 12;
  const innerW = width - labelW - valueW;

  const rowH = Math.max(18, Math.min(34, (height - 16) / Math.max(1, labels.length)));
  const svgH = Math.max(height, rowH * labels.length + 12);

  const values = s.values.map((v) => Number(v) || 0);
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;

  const x = (v) => labelW + ((v - min) / span) * innerW;
  const zero = x(0);

  return (
    <div style={{ overflowY: 'auto', maxHeight: height }}>
      <svg viewBox={`0 0 ${width} ${svgH}`} style={{ width: '100%', minWidth: 420 }} role="img">
        <line x1={zero} x2={zero} y1={0} y2={svgH} stroke="var(--border)" />

        {labels.map((label, i) => {
          const v = values[i];
          const top = i * rowH + 4;
          const barH = rowH - 8;
          const x1 = x(v);

          return (
            <g key={i}>
              <text
                x={labelW - 8} y={top + barH / 2 + 4} textAnchor="end"
                fontSize="11" fill="var(--text)"
              >
                {ellipsize(label, 11, labelW - 12)}
                <title>{label}</title>
              </text>

              <rect
                x={Math.min(zero, x1)} y={top}
                width={Math.max(1, Math.abs(x1 - zero))} height={barH}
                /* 赤字はひと目で分かるように色を変える */
                fill={v < 0 ? 'var(--danger, #b22828)' : s.color}
              >
                <title>{`${label} ${fmt(v, isRate)}`}</title>
              </rect>

              {showValues && (
                <text
                  x={Math.max(zero, x1) + 6} y={top + barH / 2 + 4}
                  fontSize="10" fill="var(--sub)" fontFamily="var(--mono)"
                >
                  {short(v, isRate)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/*============================================================
 * 円
 *==========================================================*/

function MetricPie({ data, showValues }) {
  const { labels, series, isRate } = data;
  const values = series[0].values.map((v) => Math.abs(Number(v) || 0));
  const total = values.reduce((a, b) => a + b, 0);

  if (total <= 0) return <div className="empty" style={{ padding: 20 }}>データがありません。</div>;

  const size = 200;
  const r = size / 2 - 4;
  const cx = size / 2;
  const cy = size / 2;

  let angle = -Math.PI / 2;
  const slices = values.map((value, i) => {
    const sweep = (value / total) * Math.PI * 2;
    const from = angle;
    angle += sweep;

    const x1 = cx + r * Math.cos(from);
    const y1 = cy + r * Math.sin(from);
    const x2 = cx + r * Math.cos(angle);
    const y2 = cy + r * Math.sin(angle);

    return {
      label: labels[i],
      value,
      color: PIE_COLORS[i % PIE_COLORS.length],
      // 100% のときは円弧で閉じられないので、円そのものを描く
      path: values.length === 1 ? null
        : `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${sweep > Math.PI ? 1 : 0} 1 ${x2} ${y2} Z`,
      rate: Math.round((value / total) * 1000) / 10,
    };
  });

  return (
    <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', flexWrap: 'wrap' }}>
      <svg viewBox={`0 0 ${size} ${size}`} style={{ width: size, height: size, flexShrink: 0 }} role="img">
        {slices.map((s, i) => (s.path
          ? <path key={i} d={s.path} fill={s.color}><title>{`${s.label} ${fmt(s.value, isRate)} (${s.rate}%)`}</title></path>
          : <circle key={i} cx={cx} cy={cy} r={r} fill={s.color}><title>{`${s.label} ${fmt(s.value, isRate)}`}</title></circle>
        ))}
      </svg>

      <table className="grid" style={{ flex: 1, minWidth: 220 }}>
        <tbody>
          {slices.map((s, i) => (
            <tr key={i}>
              <td style={{ width: 18 }}>
                <span style={{ display: 'inline-block', width: 11, height: 11, background: s.color, borderRadius: 2 }} />
              </td>
              <td>{s.label}</td>
              {showValues && (
                <td style={{ textAlign: 'right', fontFamily: 'var(--mono)' }}>{fmt(s.value, isRate)}</td>
              )}
              <td style={{ textAlign: 'right', fontFamily: 'var(--mono)', width: 56 }}>{s.rate}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const PIE_COLORS = [
  '#174e80', '#008272', '#b87600', '#b22828', '#6b4fa0',
  '#2b7a9e', '#8a6d3b', '#4a7c2f', '#a03e7a', '#5a6572',
];

/*============================================================
 * 表
 *==========================================================*/

function MetricTable({ data }) {
  const { labels, series, isRate } = data;

  return (
    <div className="gridwrap" style={{ maxHeight: '100%' }}>
      <table className="grid">
        <thead>
          <tr>
            <th style={{ width: 130 }}>項目</th>
            {series.map((s) => <th key={s.name} className="num">{s.name}</th>)}
          </tr>
        </thead>
        <tbody>
          {labels.map((label, i) => (
            <tr key={i}>
              <td>{label}</td>
              {series.map((s) => {
                const v = Number(s.values[i]) || 0;
                return (
                  <td key={s.name} className={`num${v < 0 ? ' minus' : ''}`}>
                    {fmt(v, isRate)}
                  </td>
                );
              })}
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

function Legend({ series }) {
  return (
    <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 4, fontSize: 12 }}>
      {series.map((s) => (
        <span key={s.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span style={{
            display: 'inline-block',
            width: s.asLine ? 14 : 11,
            height: s.asLine ? 3 : 11,
            background: s.color,
            borderRadius: 2,
          }}
          />
          <span style={{ color: 'var(--sub)' }}>{s.name}</span>
        </span>
      ))}
    </div>
  );
}
