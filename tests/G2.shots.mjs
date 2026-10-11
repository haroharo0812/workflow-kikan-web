/**
 * G2 の画面 (ダッシュボード・帳票・締め・税務) を、狭い窓と最小の窓で開いて撮る。重なり・はみ出しも調べる。
 *   node tests/G2.shots.mjs [名前] [ポート]
 * 撮影は tmp/ui-shots-<名前>/G2_*.png。
 */

import { startApp, SIZES, overlaps } from './ui/harness.mjs';

const name = process.argv[2] ?? 'ExpenseAccountingDb_WebTest_G2';
const port = Number(process.argv[3] ?? 5313);
const ROUTES = [
  ['/dashboard', 'ダッシュボード'],
  ['/report/trial', '合計残高試算表'],
  ['/report/ledger', '総勘定元帳'],
  ['/report/statement', '損益計算書'],
  ['/report/expense', '経費集計'],
  ['/closing', '締め'],
  ['/tax', '税務申告'],
];

const app = await startApp({ name, port });
const problems = [];
try {
  const page = await app.login('admin');
  for (const [size, label] of [[SIZES.narrow, '狭い'], [SIZES.minimum, '最小']]) {
    for (const [route, shot] of ROUTES) {
      const errors = await app.visit(page, route, `G2_${label}_${shot}`, size);
      const over = await overlaps(page);
      for (const e of [...errors, ...over]) problems.push(`${label} ${route}: ${e}`);
    }
  }
} finally {
  await app.close();
}
console.log(problems.length === 0 ? 'OK 問題なし' : problems.join('\n'));
process.exit(problems.length === 0 ? 0 : 1);
