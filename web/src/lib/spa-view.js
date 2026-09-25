/**
 * 製造小売 (SPA) の画面が使う、画面だけの計算。
 *
 * .jsx はテスト (node --test) から読み込めないので、
 * 素の JavaScript として確かめたいものはここに置く。
 */

/** 消化率の表示。まだ店に入れていないものは「—」。 */
export function sellThroughText(row) {
  if (!row || !(row.receivedQty > 0)) return '—';
  return `${Number(row.sellThroughRate ?? 0).toFixed(1)}%`;
}

/** 粗利率の表示。売上が 0 のときは「—」。 */
export function marginText(row) {
  if (!row || !(row.salesAmount > 0)) return '—';
  return `${Number(row.grossMarginRate ?? 0).toFixed(1)}%`;
}

/**
 * 数字の読みかたを一言で添える。
 * 並んだ数字だけでは、次に何をすればよいかが伝わらない。
 */
export function judgeText(row, warnPercent) {
  if (!row) return '';
  if (!(row.receivedQty > 0)) return 'まだ店に入れていません';
  if (row.sellThroughRate >= 90) return 'ほぼ売り切り。次は増やせます';
  if (row.sellThroughRate < warnPercent) {
    return `売れ残り ${Number(row.remainQty ?? 0).toLocaleString('ja-JP')} 点。次の計画で減らす候補`;
  }
  if (row.grossMarginRate < 10 && row.salesAmount > 0) return '粗利が薄いので売価か原価を見直し';
  return '';
}

/** 消化率が基準を下回っているか。 */
export function isSlow(row, warnPercent) {
  return !!row && row.receivedQty > 0 && row.sellThroughRate < warnPercent;
}

/**
 * 店舗在庫を動かす種類ごとに、要る入力だけを返す。
 * 使わない欄を出したまま「空で」にすると、必ず誤入力が出る。
 */
export function moveFields(moveType) {
  switch (moveType) {
    case 'SHIP':
      return { from: false, to: true, toLabel: '出荷先の店舗', qtyLabel: '出荷数' };
    case 'TRANSFER':
      return {
        from: true, to: true,
        fromLabel: '移動元の店舗', toLabel: '移動先の店舗', qtyLabel: '移動数',
      };
    case 'RETURN':
      return { from: true, to: false, fromLabel: '返品する店舗', qtyLabel: '返品数' };
    case 'ADJUST':
      // 棚卸は「増減」ではなく「数えた結果」を入れる。
      // 差をとるのはシステムの仕事で、人にさせると符号を間違える
      return { from: true, to: false, fromLabel: '店舗', qtyLabel: '数えた数' };
    default:
      return { from: false, to: false, qtyLabel: '数量' };
  }
}

/** 対象月 (yyyy-MM) として使える形か。 */
export function isValidMonth(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month ?? '').trim());
  if (!m) return false;
  const value = Number(m[2]);
  return value >= 1 && value <= 12;
}

/**
 * 全店ぶんの行を、店舗ごとに均等へ割り振る。
 * 端数は 1 店目に寄せる。実務では店ごとに重みを付けるが、まずは均等から直すほうが早い。
 */
export function splitToStores(quantity, storeCodes) {
  const total = Number(quantity ?? 0);
  if (!(total > 0) || storeCodes.length === 0) return [];

  const each = Math.floor(total / storeCodes.length);
  const rest = total - each * storeCodes.length;

  return storeCodes
    .map((storeCode, i) => ({ storeCode, quantity: each + (i === 0 ? rest : 0) }))
    .filter((x) => x.quantity > 0);
}

/** 生産計画への展開が押せるか。押せないときは理由を返す。 */
export function releaseBlockReason(plan) {
  if (!plan) return '計画を選んでください。';
  if (plan.status !== 'FIXED') return 'この計画はまだ確定していません。確定してから展開してください。';
  if (plan.isReleased) return `この計画は既に生産計画 ${plan.productionPlanNo} へ展開済みです。`;
  return null;
}
