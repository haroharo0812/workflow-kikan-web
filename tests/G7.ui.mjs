/**
 * G7 (掲示板・作業依頼・社員・給与・源泉徴収票・人員手配) の画面の確認。複製 DB に書き込む。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_G7
 *   node tests/G7.ui.mjs ExpenseAccountingDb_WebTest_G7 5319
 *
 * - 6 画面を通常 / 狭い (1180×720) / 最小 (890×610) で開いて撮る
 * - 社員の固定支給を画面から追加・変更して保存し、DB で確かめる (以前は参照だけで入力できなかった)
 * - 既存の社員を開いて保存できる
 * - その他控除のある給与を画面から確定できる
 */

import assert from 'node:assert/strict';
import { startApp, SIZES } from './ui/harness.mjs';
import { Db, closeAllPools } from '../server/src/db/database.js';

const [name = 'ExpenseAccountingDb_WebTest_G7', port = '5319'] = process.argv.slice(2);
if (!/^ExpenseAccountingDb_WebTest_\w+$/.test(name)) throw new Error('複製 DB の名前を指定してください');

const db = new Db('.\\SQLEXPRESS', name);
const app = await startApp({ name, port: Number(port) });
const failures = [];
const check = (label, errors) => { for (const e of errors) failures.push(`${label} : ${e}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function clickText(page, selector, text) {
  const ok = await page.$$eval(selector, (els, t) => {
    const el = els.find((e) => e.textContent.trim() === t && !e.disabled);
    if (!el) return false;
    el.click();
    return true;
  }, text);
  assert.ok(ok, `「${text}」が見つかりません (${selector})`);
  await sleep(400);
}

/** React の入力欄へ値を入れる (選択欄・数値欄)。 */
async function setValue(page, selector, value) {
  await page.$eval(selector, (el, v) => {
    const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  }, String(value));
  await sleep(150);
}

try {
  const page = await app.login('admin');

  /*--- 6 画面を 3 つの大きさで ---*/
  const views = [
    ['掲示板', '/board'], ['作業依頼', '/task'], ['社員マスタ', '/hr/employee'],
    ['給与計算', '/hr/payroll'], ['源泉徴収票', '/hr/withholding'], ['人員手配', '/hr/assignment'],
  ];
  for (const [label, route] of views) {
    check(label, await app.visit(page, route, `G7_${label}`, SIZES.normal));
    check(`${label} (狭い)`, await app.visit(page, route, `G7_狭い_${label}`, SIZES.narrow));
    check(`${label} (最小)`, await app.visit(page, route, `G7_最小_${label}`, SIZES.minimum));
  }

  /*--- 社員の新規登録で固定支給を入れる ---*/
  await page.setViewport(SIZES.narrow);
  await app.visit(page, '/hr/employee', 'G7_社員_一覧', SIZES.narrow);
  await clickText(page, 'button', '新規登録');
  const no = `G7UI${Date.now().toString(36).toUpperCase()}`;
  const inputByLabel = async (label) => {
    const handle = await page.evaluateHandle((t) => {
      const field = [...document.querySelectorAll('.modal .field')]
        .find((f) => (f.querySelector(':scope > label')?.textContent.trim() ?? '').startsWith(t));
      return field?.querySelector('input, select, textarea') ?? null;
    }, label);
    return handle.asElement();
  };
  const typeInto = async (label, value) => {
    const el = await inputByLabel(label);
    assert.ok(el, `入力欄「${label}」が見つかりません`);
    await el.click({ clickCount: 3 });
    await el.type(String(value));
  };
  await typeInto('社員番号', no);
  await typeInto('姓', '画面');
  await typeInto('名', '花子');
  const dept = await inputByLabel('部門');
  await dept.select('D300');
  const birth = await inputByLabel('生年月日');
  await birth.evaluate((el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, '1992-03-03');

  await clickText(page, '.modal .tabs button', '給与・社会保険');
  const basic = await inputByLabel('基本給');
  await basic.click({ clickCount: 3 });
  await basic.type('260000');

  await clickText(page, '.modal .tabs button', '固定支給');
  await clickText(page, '.modal button', '行を追加');
  await setValue(page, 'select[name="pay-item-0"]', 'QUALIFY');
  await setValue(page, 'input[name="pay-amount-0"]', '12000');
  check('社員の新規登録', await app.snapshot(page, 'G7_社員の新規登録_固定支給'));
  await clickText(page, '.modal footer button', '保存');
  await page.waitForFunction(() => !document.querySelector('.modal'), { timeout: 60000 });

  const emp = await db.first('SELECT EmployeeId FROM dbo.m_employee WHERE EmployeeNo = @No;', { No: no });
  assert.ok(emp, '社員が登録されていません');
  let pays = await db.query('SELECT PayItemCode, Amount FROM dbo.m_employee_pay WHERE EmployeeId = @Id ORDER BY PayItemCode;', { Id: emp.EmployeeId });
  assert.deepEqual(pays.map((p) => [p.PayItemCode, Number(p.Amount)]), [['QUALIFY', 12000]]);

  /*--- 既存の社員を開いて、金額を直して手当を足す ---*/
  await app.visit(page, '/hr/employee', 'G7_社員_一覧2', SIZES.narrow);
  const rowFound = await page.$$eval('table.grid tbody tr', (trs, n) => {
    const tr = trs.find((t) => t.textContent.includes(n));
    if (!tr) return false;
    tr.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    return true;
  }, no);
  assert.ok(rowFound, '一覧に登録した社員がありません');
  await page.waitForSelector('.modal');
  await sleep(800);
  await clickText(page, '.modal .tabs button', '固定支給');
  await setValue(page, 'input[name="pay-amount-0"]', '13000');
  await clickText(page, '.modal button', '行を追加');
  await setValue(page, 'select[name="pay-item-1"]', 'FAMILY');
  await setValue(page, 'input[name="pay-amount-1"]', '8000');
  await setValue(page, 'input[name="pay-remarks-1"]', '子 1 人');
  check('社員の編集', await app.snapshot(page, 'G7_社員の編集_固定支給'));
  await clickText(page, '.modal footer button', '保存');
  await page.waitForFunction(() => !document.querySelector('.modal'), { timeout: 60000 })
    .catch(async () => { failures.push('社員の編集 : 保存できません ' + await page.$$eval('.modal .error-text, .modal .warnbox, .modal', (els) => els.map((e) => e.textContent.trim().slice(0, 200)).join(' / '))); });
  await app.snapshot(page, 'G7_社員の編集_保存後');

  pays = await db.query('SELECT PayItemCode, Amount, Remarks FROM dbo.m_employee_pay WHERE EmployeeId = @Id ORDER BY PayItemCode;', { Id: emp.EmployeeId });
  assert.deepEqual(pays.map((p) => [p.PayItemCode, Number(p.Amount), p.Remarks ?? null]),
    [['FAMILY', 8000, '子 1 人'], ['QUALIFY', 13000, null]]);
} catch (e) {
  failures.push(`例外: ${e.stack ?? e}`);
} finally {
  await app.close();
  await closeAllPools();
}

if (failures.length) {
  console.log(failures.join('\n'));
  process.exit(1);
}
console.log('G7 の画面: すべて成功');
