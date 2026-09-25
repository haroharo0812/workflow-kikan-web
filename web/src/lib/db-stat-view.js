/**
 * テーブル負荷状況・データベース使用状況の、画面で使う計算。
 *
 * 画面 (.jsx) から出してあるのは、
 * <b>数字の作り方をテストで確かめられるようにする</b>ため。
 * サーバー側 (services/db-stat.js) と同じ規則にしてあり、
 * tests/db-stat.test.js が両方を突き合わせている。
 * 同じ数字が画面とサーバーで違って見えると、どちらが正しいのか分からなくなる。
 */

/** 桁に応じて単位を変える。「524288 KB」では大きさが掴めないため。 */
export function sizeText(kb) {
  const n = Number(kb) || 0;
  if (n <= 0) return '0 KB';
  if (n < 1024) return `${n.toLocaleString('en-US')} KB`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024).toFixed(2)} GB`;
}

/** 増減を符号つきで。減ったものは会計の慣行に合わせて △ で出す。 */
export function deltaText(kb) {
  const n = Number(kb) || 0;
  if (n === 0) return '±0';
  return (n > 0 ? '+' : '△') + sizeText(Math.abs(n));
}

/**
 * 気にしたほうがよい点を 1 つの文にする。無ければ空。
 * しきい値は設定 (DBSTAT_WARN_*) から来る。
 */
export function warningText(t, limits) {
  const notes = [];

  if (t.rowCount >= limits.warnRows) {
    notes.push(`行数が多い (${Number(t.rowCount).toLocaleString('en-US')} 行)`);
  }
  if (t.totalKb >= limits.warnKb) notes.push(`大きい (${sizeText(t.totalKb)})`);

  if (t.maxFragmentPercent !== null && t.maxFragmentPercent !== undefined
      && t.maxFragmentPercent >= limits.warnFragment) {
    notes.push(`索引の断片化 ${t.maxFragmentPercent}%`);
  }

  /* 索引が主キーだけで、よく読まれていて、しかも大きい。
     読み方の割に索引が少ないので、遅くなりやすい */
  if (t.indexCount <= 1 && t.reads > 0 && t.totalKb >= limits.warnKb / 4) {
    notes.push('索引が主キーだけ');
  }

  if (t.featureName === '(未分類)') notes.push('対応表に載っていない');

  return notes.join(' / ');
}

/**
 * いちばん古い記録と最新の記録から、増え方をひとこと。
 * 一覧は<b>新しい順</b>で渡す (画面に出ている順のまま渡せるように)。
 */
export function forecast(rows) {
  if (!rows || rows.length < 2) return '記録が 2 件以上あると、増え方を出します。';

  const to = rows[0];
  const from = rows[rows.length - 1];

  const days = Math.max(0, Math.round((dayOf(to.takenAt) - dayOf(from.takenAt)) / 86400000));
  if (days <= 0) return '同じ日の記録しかないため、増え方はまだ出せません。';

  const perDay = (to.totalKb - from.totalKb) / days;
  if (perDay <= 0) return `この ${days} 日で、テーブルの合計は増えていません。`;

  const until = Math.floor(to.dataFreeKb / perDay);
  return `この ${days} 日で 1 日あたり ${sizeText(perDay)} 増えています`
    + ` (いまの空きだと約 ${until.toLocaleString('en-US')} 日ぶん)`;
}

function dayOf(value) {
  const d = new Date(value);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}
