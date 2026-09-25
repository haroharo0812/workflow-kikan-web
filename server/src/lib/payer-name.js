/**
 * 振込依頼人名の正規化と、似ている度合いの判定。
 *
 * 銀行から来る名義は、同じ相手でも書き方が揺れる。
 *
 *   ｶ)ﾔﾏﾀﾞｼｮｳｼﾞ   ｶﾌﾞｼｷｶﾞｲｼｬﾔﾏﾀﾞｼｮｳｼﾞ   ﾔﾏﾀﾞｼｮｳｼﾞ(ｶ
 *   ﾔﾏﾀﾞｼｮｳｼﾞ ｹｲﾘﾌﾞ        ﾔﾏﾀﾞｼｮｳｼﾞ.
 *
 * そこで比べる前に同じ形へ寄せる。
 *   ・全角・ひらがな → 半角カナ (全銀の変換をそのまま使う)
 *   ・小書きカナ → 大書き (全銀は小書きを使わないため、全角由来と形が変わる)
 *   ・法人格の表記を落とす
 *   ・空白・記号・長音を落とす
 *
 * 落としすぎると別の会社まで同じ形になるので、法人格と区切り記号だけに留める。
 * C# 版の PayerNameMatcher と同じ結果になること。
 */

import { toHalfWidthKana } from '../services/zengin.js';

/*============================================================
 * 小書きカナ
 *==========================================================*/

const SMALL_KANA = {
  ｧ: 'ｱ', ｨ: 'ｲ', ｩ: 'ｳ', ｪ: 'ｴ', ｫ: 'ｵ',
  ｬ: 'ﾔ', ｭ: 'ﾕ', ｮ: 'ﾖ', ｯ: 'ﾂ',
};

function foldSmallKana(text) {
  let out = '';
  for (const c of text) out += SMALL_KANA[c] ?? c;
  return out;
}

/*============================================================
 * 法人格
 *==========================================================*/

/** 銀行によって前にも後ろにも付くので、位置を問わず落とす。 */
const CORPORATE_FORMS = [
  'ｶﾌﾞｼｷｶﾞｲｼｬ', 'ﾕｳｹﾞﾝｶﾞｲｼｬ', 'ｺﾞｳﾄﾞｳｶﾞｲｼｬ', 'ｺﾞｳｼｶﾞｲｼｬ', 'ｺﾞｳﾒｲｶﾞｲｼｬ',
  'ｲｯﾊﾟﾝｼｬﾀﾞﾝﾎｳｼﾞﾝ', 'ｺｳｴｷｼｬﾀﾞﾝﾎｳｼﾞﾝ', 'ｲｯﾊﾟﾝｻﾞｲﾀﾞﾝﾎｳｼﾞﾝ', 'ｺｳｴｷｻﾞｲﾀﾞﾝﾎｳｼﾞﾝ',
  'ｲﾘｮｳﾎｳｼﾞﾝ', 'ｼｬｶｲﾌｸｼﾎｳｼﾞﾝ', 'ｶﾞｯｺｳﾎｳｼﾞﾝ', 'ｼｭｳｷｮｳﾎｳｼﾞﾝ', 'ﾄｸﾃｲﾋｴｲﾘｶﾂﾄﾞｳﾎｳｼﾞﾝ',
  'ｼﾞｷﾞｮｳｷｮｳﾄﾞｳｸﾐｱｲ', 'ｷｮｳﾄﾞｳｸﾐｱｲ',
]
  // 名義の側は先に寄せてあるので、一覧にも同じ寄せをかける
  .map(foldSmallKana)
  // 長いものから落とす (ｷｮｳﾄﾞｳｸﾐｱｲ を先に落とすと、長いほうの残りかすが出る)
  .sort((a, b) => b.length - a.length);

/** 括弧などで略した書き方。「(ｶ」「ｶ)」の形で出てくる。 */
const SHORT_FORMS = ['ｶ', 'ﾕ', 'ｼ', 'ｻﾞ', 'ｲ', 'ﾄ', 'ﾒ', 'ｹﾞ', 'ｺﾞ'];

function removeCorporateForms(text) {
  let out = text;
  for (const form of CORPORATE_FORMS) out = out.split(form).join('');

  /* 1 文字だけの略記を無条件に落とすと社名の一部まで消えるため、
     必ず括弧とセットで判定する */
  for (const s of SHORT_FORMS) {
    out = out.split(`(${s})`).join('')
      .split(`(${s}`).join('')
      .split(`${s})`).join('');
  }

  return out;
}

/*============================================================
 * 正規化
 *==========================================================*/

const DROP = new Set(['.', ',', '-', '/', '(', ')', '\\', '･', '｡', '､', 'ｰ']);

/** 突合に使う形に直す。空や記号だけなら空文字 (空どうしは一致させない)。 */
export function normalize(name) {
  if (!name || !String(name).trim()) return '';

  let text = toHalfWidthKana(String(name)).toUpperCase();
  text = foldSmallKana(text);
  text = removeCorporateForms(text);

  let out = '';
  for (const c of text) {
    if (/\s/.test(c)) continue;
    if (DROP.has(c)) continue;
    out += c;
  }
  return out;
}

/*============================================================
 * 似ている度合い
 *==========================================================*/

/** 編集距離。2 行だけ持って回す (名義はせいぜい 40 文字)。 */
export function editDistance(a, b) {
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = new Array(b.length + 1);
  let curr = new Array(b.length + 1);

  for (let j = 0; j <= b.length; j += 1) prev[j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }

  return prev[b.length];
}

/**
 * 0〜100 で返す。100 は完全一致。
 *
 * 基準は編集距離で、片方がもう片方を丸ごと含む場合は底上げする
 * (部署名が付いただけのものを拾いたいため)。
 */
export function similarity(a, b) {
  const x = normalize(a);
  const y = normalize(b);

  if (x.length === 0 || y.length === 0) return 0;
  if (x === y) return 100;

  const longer = Math.max(x.length, y.length);
  let score = Math.round((1 - editDistance(x, y) / longer) * 100);

  if (x.includes(y) || y.includes(x)) {
    /* 含んでいる場合は短いほうの長さが効くようにする。
       2 文字が 10 文字に含まれるだけでは高くならない */
    const contained = Math.round((Math.min(x.length, y.length) / longer) * 100);
    score = Math.max(score, Math.max(contained, 60));
  }

  return Math.min(100, Math.max(0, score));
}
