/**
 * デモデータ切替の検証。
 *
 * デモは「見せる相手に中身を信用してもらう」ためのもの。
 * とび・土工の工事に内装の予算が並んでいると、
 * その時点で機能の説明まで疑われる。
 *
 * 消す操作は取り返しがつかないので、何が消えるかの定義も見張る。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CONSTRUCTION_PRESETS, budgetTotal, findPreset, marginRate,
} from '../server/src/lib/construction-demo.js';
import {
  EXTRA_TRANSACTION_TABLES, KEEP_TABLES, orderForDelete, transactionTables,
} from '../server/src/services/demo-data.js';
import * as Codes from '../server/src/lib/codes.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/*============================================================
 * 建設業 29 業種
 *==========================================================*/

test('建設業法の許可業種と同じ 29 業種そろっている', () => {
  // 一式 2 (土木一式・建築一式) と専門 27 で 29
  assert.equal(CONSTRUCTION_PRESETS.length, 29);
});

test('業種コードは 01 から 29 まで重複なく並んでいる', () => {
  const codes = CONSTRUCTION_PRESETS.map((p) => p.constTypeCode);

  assert.equal(new Set(codes).size, codes.length);
  assert.deepEqual(codes, Array.from({ length: 29 }, (_, i) => String(i + 1).padStart(2, '0')));
});

test('すべての業種に、工事が 3 件ずつある', () => {
  for (const p of CONSTRUCTION_PRESETS) {
    assert.equal(p.projects.length, 3, `${p.constTypeName} の工事が 3 件ではありません`);
  }
});

test('すべての工事に、名前と受注金額と予算がある', () => {
  for (const p of CONSTRUCTION_PRESETS) {
    for (const x of p.projects) {
      assert.ok(x.name.trim().length > 0);
      assert.ok(x.contract > 0, `${x.name} の受注金額が 0`);
      assert.equal(x.budget.length, 4, `${x.name} の予算が 4 行ではありません`);
    }
  }
});

test('実行予算の原価区分は、使える値だけ', () => {
  const allowed = [Codes.CostMaterial, Codes.CostLabor, Codes.CostSubcon, Codes.CostExpense];

  for (const p of CONSTRUCTION_PRESETS) {
    for (const x of p.projects) {
      for (const b of x.budget) {
        assert.ok(allowed.includes(b.category), `${b.item} の原価区分が ${b.category}`);
        assert.ok(b.item.trim().length > 0);
        assert.ok(b.unitName.trim().length > 0, `${b.item} に単位が無い`);
        assert.ok(b.quantity > 0, `${b.item} の数量が 0`);
        assert.ok(b.unitPrice > 0, `${b.item} の単価が 0`);
      }
    }
  }
});

test('実行予算は、受注金額より小さい', () => {
  /* 予算が受注金額を超えているデモは、最初から赤字の工事になる。
     原価管理の画面が「全件が赤」で埋まって、何も伝わらない */
  for (const p of CONSTRUCTION_PRESETS) {
    for (const x of p.projects) {
      assert.ok(budgetTotal(x) < x.contract,
        `${p.constTypeName} / ${x.name} : 予算 ${budgetTotal(x)} ≧ 受注 ${x.contract}`);
    }
  }
});

test('粗利率は、建設業として現実的な範囲に収まっている', () => {
  // 極端に儲かる / 儲からないデモを見せても参考にならない
  for (const p of CONSTRUCTION_PRESETS) {
    for (const x of p.projects) {
      const rate = marginRate(x);
      assert.ok(rate >= 5 && rate <= 45, `${p.constTypeName} / ${x.name} の粗利率 ${rate}%`);
    }
  }
});

test('業種コードから探せる', () => {
  assert.equal(findPreset('08')?.constTypeName, '電気工事');
  assert.equal(findPreset('29')?.constTypeName, '解体工事');
  assert.equal(findPreset('99'), null);
  assert.equal(findPreset(''), null);
  assert.equal(findPreset(null), null);
});

test('工事名は、業種の中で重複していない', () => {
  for (const p of CONSTRUCTION_PRESETS) {
    const names = p.projects.map((x) => x.name);
    assert.equal(new Set(names).size, names.length, `${p.constTypeName} に同じ工事名があります`);
  }
});

/*============================================================
 * 消す順番
 *==========================================================*/

test('参照している側を、先に消す', () => {
  const order = orderForDelete(['t_parent', 't_child'], [{ child: 't_child', parent: 't_parent' }]);

  assert.deepEqual(order, ['t_child', 't_parent']);
});

test('3 段の親子でも、葉から順に消す', () => {
  const order = orderForDelete(['t_a', 't_b', 't_c'],
    [{ child: 't_c', parent: 't_b' }, { child: 't_b', parent: 't_a' }]);

  assert.deepEqual(order, ['t_c', 't_b', 't_a']);
});

test('対象外の表への参照は、順番に影響しない', () => {
  // マスタ (消さない表) を参照していても、消す順番は決められる
  assert.deepEqual(orderForDelete(['t_x'], [{ child: 't_x', parent: 'm_partner' }]), ['t_x']);
});

test('自分自身への参照は、順番を決められなくしない', () => {
  // 承認ルートのように、同じ表の中で親子になっているものがある
  assert.deepEqual(orderForDelete(['t_tree'], [{ child: 't_tree', parent: 't_tree' }]), ['t_tree']);
});

test('環になっていても、全部の表を返す', () => {
  /* お互いに参照し合う組があると並べきれない。
     そこで止めるのではなく、残りを後ろに付けて返す。
     呼ぶ側が「消せなかった」と気づけるほうが、黙って一部だけ消えるより良い */
  const order = orderForDelete(['t_a', 't_b'],
    [{ child: 't_a', parent: 't_b' }, { child: 't_b', parent: 't_a' }]);

  assert.equal(order.length, 2);
  assert.ok(order.includes('t_a'));
  assert.ok(order.includes('t_b'));
});

/*============================================================
 * 消す対象
 *==========================================================*/

test('消す対象は、伝票の表と業務データを持つ表だけ', () => {
  for (const t of transactionTables()) {
    assert.ok(t.startsWith('t_') || EXTRA_TRANSACTION_TABLES.includes(t),
      `${t} が消す対象に入っています`);
  }
});

test('工事は、名前がマスタ風でも消す対象に入る', () => {
  // m_project は「この会社が請けた 1 本の工事」で、設定ではない
  assert.ok(transactionTables().includes('m_project'));
  assert.ok(transactionTables().includes('m_project_jv'));
});

test('科目や部門は、消す対象に入らない', () => {
  for (const t of ['m_account', 'm_department', 'm_partner', 'm_user',
    'm_product', 'm_construction_type', 'm_store']) {
    assert.ok(!transactionTables().includes(t), `${t} が消す対象に入っています`);
  }
});

test('採番と記録の表は、消す対象に入らない', () => {
  /* 採番を消すと次の番号が前の続きになり、
     記録を消すと「いつ誰が消したか」が分からなくなる */
  for (const keep of KEEP_TABLES) {
    assert.ok(!transactionTables().includes(keep), `${keep} が消す対象に入っています`);
  }
});

test('主な伝票の表は、消す対象に入っている', () => {
  for (const t of ['t_journal', 't_expense_request', 'm_project', 't_lot',
    't_store_move', 't_opening_batch']) {
    assert.ok(transactionTables().includes(t), `${t} が消す対象にありません`);
  }
});

/*============================================================
 * 2 つの版で食い違っていないか
 *==========================================================*/

function readCsharp(relative) {
  const p = path.resolve(here, '..', '..', 'expense-accounting-system', relative);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
}

test('デモ切替のスキーマが、2 つの版で同じ', (t) => {
  const web = fs.readFileSync(path.resolve(here, '..', 'db', '12_demo_schema.sql'), 'utf8');
  const cs = readCsharp('db/12_demo_schema.sql');
  if (cs === null) return t.skip('C# 版が見つからないためスキップします。');

  return assert.equal(web.replace(/\r\n/g, '\n'), cs.replace(/\r\n/g, '\n'),
    '12_demo_schema.sql が 2 つの版で食い違っています');
});

test('29 業種のデモの中身が、C# 版と同じ', (t) => {
  const cs = readCsharp('src/ExpenseAccounting.Core/Models/DemoData.cs');
  if (cs === null) return t.skip('C# 版が見つからないためスキップします。');

  /* C# 側は Preset("01", "土木一式工事", P("工事名", 88_000_000m, ...)) の形。
     数を合わせるだけでなく、名前と金額まで突き合わせる。
     食い違うと、2 つの版で違うデモが入る */
  const presets = [...cs.matchAll(/Preset\("(\d{2})", "([^"]+)",/g)]
    .map((m) => ({ code: m[1], name: m[2] }));

  assert.equal(presets.length, CONSTRUCTION_PRESETS.length);
  for (let i = 0; i < presets.length; i += 1) {
    assert.equal(CONSTRUCTION_PRESETS[i].constTypeCode, presets[i].code);
    assert.equal(CONSTRUCTION_PRESETS[i].constTypeName, presets[i].name);
  }

  const projects = [...cs.matchAll(/P\("([^"]+)", ([0-9_]+)m,/g)]
    .map((m) => ({ name: m[1], contract: Number(m[2].replace(/_/g, '')) }));

  const flat = CONSTRUCTION_PRESETS.flatMap((p) => p.projects);
  assert.equal(projects.length, flat.length);

  for (let i = 0; i < projects.length; i += 1) {
    assert.equal(flat[i].name, projects[i].name);
    assert.equal(flat[i].contract, projects[i].contract);
  }

  return undefined;
});

test('切替の記録の表が、機能との対応表に載っている', async () => {
  const { findTable } = await import('../server/src/lib/table-catalog.js');

  assert.ok(findTable('t_demo_history'));
});
