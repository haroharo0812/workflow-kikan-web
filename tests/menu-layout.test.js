/**
 * メニューの構成 (web/src/menuLayout.js) の検証。
 *
 * ・すべての機能 (画面のあるもの・データベースの m_feature) がちょうど 1 回ずつ載っている
 * ・C# 版 (ExpenseAccounting.Core/Navigation/MenuLayout.cs) と区分・並び・アイコン・色が同じ
 *   C# 版のリポジトリが隣に無い環境では、突き合わせだけ飛ばす
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  GROUPS, Glyphs, HOME_KEY, OTHER_GROUP_ID, glyphOf, groupOf, itemsOf, resolveMenu,
} from '../web/src/menuLayout.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const csharpRoot = path.resolve(root, '..', 'expense-accounting-system');

const layoutKeys = () => GROUPS.flatMap((g) => itemsOf(g).map((i) => i.key));

/** features.js の機能キー (React を読み込まずに文字列から拾う)。 */
function routeKeys() {
  const src = fs.readFileSync(path.join(root, 'web', 'src', 'features.js'), 'utf8');
  return [...src.matchAll(/^\s*'([a-z][a-z.]*)':\s*\{\s*path:/gm)].map((m) => m[1]);
}

/** データベースに登録される機能キー (db/*.sql の m_feature への INSERT)。 */
function seedKeys() {
  const keys = new Set();
  for (const file of fs.readdirSync(path.join(root, 'db')).filter((f) => f.endsWith('.sql'))) {
    const sql = fs.readFileSync(path.join(root, 'db', file), 'utf8');
    for (const block of sql.split(/INSERT INTO dbo\.m_feature/).slice(1)) {
      const values = block.slice(0, block.search(/;|\nGO\b|\nIF /) + 1 || undefined);
      for (const m of values.matchAll(/\(\s*N'([a-z][a-z.]*)'/g)) keys.add(m[1]);
    }
  }
  return [...keys];
}

test('すべての機能がメニューにちょうど 1 回ずつ載っている', () => {
  const keys = layoutKeys();
  const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
  assert.deepEqual(dup, [], `2 回載っている機能: ${dup.join(', ')}`);

  const missingRoutes = routeKeys().filter((k) => !keys.includes(k));
  assert.deepEqual(missingRoutes, [], `画面はあるのにメニューに無い機能: ${missingRoutes.join(', ')}`);

  const seed = seedKeys();
  assert.ok(seed.length >= 60, `m_feature の登録が読めていません (${seed.length})`);
  const missingSeed = seed.filter((k) => !keys.includes(k));
  assert.deepEqual(missingSeed, [], `m_feature にあるのにメニューに無い機能: ${missingSeed.join(', ')}`);
});

test('経理財務と人事総務、検索系と BI 分析系はそれぞれ 1 つの区分', () => {
  assert.equal(groupOf('acc.journal').title, '経理財務・人事総務');
  assert.equal(groupOf('hr.payroll').title, '経理財務・人事総務');
  assert.equal(groupOf('rep.detail').title, '検索・BI分析');
  assert.equal(groupOf('bi.dashboard').title, '検索・BI分析');
  assert.equal(groupOf('master').title, '管理');
  assert.equal(groupOf('sys.dbload').title, 'システム');
});

test('業種別業務は業種ごとに業務の流れの順', () => {
  const g = GROUPS.find((x) => x.id === 'industry');
  assert.deepEqual(g.lanes.map((l) => l.title), ['購買・販売', '工事', '製造', '製造小売']);
  const sales = g.lanes[0].items.map((i) => i.key);
  assert.ok(sales.indexOf('proc.order') < sales.indexOf('ar.invoice'));
  assert.ok(sales.indexOf('ar.invoice') < sales.indexOf('ar.receipt'));
  assert.ok(g.lanes.every((l) => l.flow === 'steps'));
});

test('見えない機能は落とし、載っていない機能は「その他」に出す', () => {
  const groups = resolveMenu(['expense.new', 'const.project', 'future.feature']);
  assert.deepEqual(groups.map((g) => g.id), ['home', 'request', 'industry', OTHER_GROUP_ID]);
  assert.deepEqual(itemsOf(groups[0]).map((i) => i.key), [HOME_KEY]);
  assert.equal(groups[2].lanes.length, 1);
  assert.equal(itemsOf(groups[3])[0].key, 'future.feature');
  assert.equal(glyphOf('future.feature'), Glyphs.Page);

  assert.deepEqual(resolveMenu(['dashboard'], false).flatMap(itemsOf).map((i) => i.key), ['dashboard']);
});

/*------------------------------------------------------------
 * C# 版との突き合わせ
 *----------------------------------------------------------*/

function readCsharp() {
  const layout = path.join(csharpRoot, 'src', 'ExpenseAccounting.Core', 'Navigation', 'MenuLayout.cs');
  const enums = path.join(csharpRoot, 'src', 'ExpenseAccounting.Core', 'Models', 'Enums.cs');
  if (!fs.existsSync(layout) || !fs.existsSync(enums)) return null;

  const cs = fs.readFileSync(layout, 'utf8');
  const featureSrc = fs.readFileSync(enums, 'utf8');
  const featureBlock = featureSrc.slice(featureSrc.indexOf('public static class Features'));
  const featureConst = Object.fromEntries(
    [...featureBlock.matchAll(/public const string (\w+)\s*=\s*"([^"]+)"/g)].map((m) => [m[1], m[2]]),
  );

  const glyphs = Object.fromEntries(
    [...cs.matchAll(/public const string (\w+)\s*=\s*"\\u([0-9A-Fa-f]{4})"/g)]
      .map((m) => [m[1], String.fromCharCode(parseInt(m[2], 16))]),
  );

  const groups = [...cs.matchAll(/new\("(\w+)", "([^"]+)", Glyphs\.(\w+), unchecked\(\(int\)0xFF([0-9A-Fa-f]{6})\)/g)]
    .map((m) => ({ id: m[1], title: m[2], glyph: glyphs[m[3]], accent: `#${m[4].toLowerCase()}` }));

  const lanes = [...cs.matchAll(/(Steps|Set)\("([^"]+)",/g)]
    .map((m) => ({ flow: m[1] === 'Steps' ? 'steps' : 'set', title: m[2] }))
    .filter((l) => l.title !== 'その他');   // Resolve の中で作る「その他」は定義の一覧ではない

  const items = [...cs.matchAll(/I\((?:Codes\.Features\.(\w+)|(HomeKey)), Glyphs\.(\w+)\)/g)]
    .map((m) => ({ key: m[2] ? HOME_KEY : featureConst[m[1]], glyph: glyphs[m[3]] }));

  return { glyphs, groups, lanes, items };
}

const csharp = readCsharp();

test('C# 版とアイコンの文字コードが同じ', { skip: !csharp && 'C# 版のリポジトリが見つかりません' }, () => {
  for (const [name, ch] of Object.entries(csharp.glyphs)) {
    assert.equal(Glyphs[name], ch, `Glyphs.${name}`);
  }
  assert.equal(Object.keys(Glyphs).length, Object.keys(csharp.glyphs).length);
});

test('C# 版と区分・色・流れ・並びが同じ', { skip: !csharp && 'C# 版のリポジトリが見つかりません' }, () => {
  assert.deepEqual(
    GROUPS.map((g) => ({ id: g.id, title: g.title, glyph: g.glyph, accent: g.accent })),
    csharp.groups,
  );
  assert.deepEqual(GROUPS.flatMap((g) => g.lanes.map((l) => ({ flow: l.flow, title: l.title }))), csharp.lanes);
  assert.deepEqual(GROUPS.flatMap((g) => itemsOf(g).map((i) => ({ key: i.key, glyph: i.glyph }))), csharp.items);
});

test('骨格の CSS は ASP.NET 版と同じ内容', { skip: !fs.existsSync(csharpRoot) && 'C# 版のリポジトリが見つかりません' }, () => {
  // 改行コードは git の設定で変わるので揃えてから比べる
  const read = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const mine = read(path.join(root, 'web', 'src', 'shell.css'));
  const theirs = read(path.join(csharpRoot, 'src', 'ExpenseAccounting.Web', 'wwwroot', 'css', 'shell.css'));
  assert.equal(mine, theirs, 'web/src/shell.css と ASP.NET 版の shell.css が違います');
});
