/**
 * G7 (人事・給与) の不具合修正の確認。複製 DB に書き込む。
 *
 *   node tests/support/testdb.mjs create ExpenseAccountingDb_WebTest_G7
 *   set KIKAN_WEB_TESTDB=ExpenseAccountingDb_WebTest_G7 && node --test tests/G7.fix.test.js
 *
 * 環境変数 KIKAN_WEB_TESTDB が無いとき (npm test など) は何もしない (本番に書き込まないため)。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { Db, closeAllPools } from '../server/src/db/database.js';
import { AuditService } from '../server/src/services/audit.js';
import { MasterService } from '../server/src/services/master.js';
import { EmployeeService } from '../server/src/services/employee.js';
import { PayrollService } from '../server/src/services/payroll.js';

const NAME = process.env.KIKAN_WEB_TESTDB;
const enabled = !!NAME && /^ExpenseAccountingDb_WebTest_\w+$/.test(NAME);

function services() {
  const db = new Db('.\\SQLEXPRESS', NAME);
  const audit = new AuditService(db);
  const master = new MasterService(db, audit);
  const employees = new EmployeeService(db, audit);
  const payroll = new PayrollService(db, audit, master, employees);
  return { db, master, employees, payroll };
}

test.after(async () => { await closeAllPools(); });

test('その他控除があっても給与を確定でき、仕訳の貸借が一致する', { skip: !enabled && '複製 DB (KIKAN_WEB_TESTDB) のときだけ動かす' }, async () => {
  const { db, master, employees, payroll } = services();
  const keiri = (await master.listUsers()).find((u) => u.loginId === 'keiri');

  // 計算の対象になる社員を 1 人足す (資格手当の固定支給あり)
  const saved = await employees.save(keiri, {
    employeeId: 0,
    employeeNo: `G7W${Date.now().toString(36).toUpperCase()}`,
    lastName: '確定', firstName: '試験', deptCode: 'D200', positionCode: 'P60',
    employmentType: 'REGULAR', status: 'ACTIVE',
    birthDate: '1988-11-05', hireDate: '2020-04-01',
    basicSalary: 330000, commuteAllowance: 16000, dependentCount: 1, hasSpouse: true,
    healthInsured: true, pensionInsured: true, employmentInsured: true, residentTax: 18000,
    fixedPays: [{ payItemCode: 'QUALIFY', amount: 20000 }],
  });
  const empId = saved.employeeId;
  assert.equal(saved.fixedPays.length, 1);

  // 源泉徴収票のまだ無い 2027 年で、支給日が 2026 年度に入る月
  let ym = null;
  for (const m of ['202702', '202701', '202612', '202611', '202610']) {
    const n = Number(await db.scalar('SELECT COUNT(*) AS n FROM dbo.t_payroll WHERE PeriodYm = @Ym;', { Ym: m }));
    if (n === 0) { ym = m; break; }
  }
  assert.ok(ym, '空いている年月がありません');
  const y = Number(ym.slice(0, 4));
  const mo = Number(ym.slice(4));
  const payDate = new Date(Date.UTC(y, mo, 25)).toISOString().slice(0, 10);   // 翌月 25 日

  const created = await payroll.create(keiri, ym, payDate);
  const payrollId = typeof created === 'object' ? created.payrollId : created;

  await payroll.calculate(keiri, payrollId);
  await payroll.saveInput(keiri, payrollId, empId, { workDays: 20, overtimeHours: 20, otherDeduction: 5000, remarks: 'その他控除あり' });
  await payroll.calculate(keiri, payrollId);

  const before = await payroll.get(payrollId);
  const d = before.details.find((x) => x.employeeId === empId);
  assert.ok(d.lines.some((l) => l.payItemCode === 'OTHERDED' && Number(l.amount) === 5000));

  // 以前はここで「借方合計と貸方合計が一致していません」になった
  const { journalId } = await payroll.fix(keiri, payrollId, false);

  const fixed = await payroll.get(payrollId);
  assert.equal(fixed.status, 'FIXED');

  const t = await db.first('SELECT TotalDebit, TotalCredit FROM dbo.t_journal WHERE JournalId = @Id;', { Id: journalId });
  assert.equal(Number(t.TotalDebit), Number(t.TotalCredit));

  const company = fixed.details.reduce((s, x) => s + Number(x.healthInsurance) + Number(x.pensionInsurance), 0);
  assert.equal(Number(t.TotalDebit), Number(fixed.totalEarning) + company);

  const credit = async (desc) => Number(await db.scalar(
    "SELECT ISNULL(SUM(Amount), 0) AS n FROM dbo.t_journal_line WHERE JournalId = @Id AND DrCr = 'C' AND Description = @D;",
    { Id: journalId, D: desc }));
  assert.equal(await credit('社会保険料・源泉所得税・住民税の預り'), Number(fixed.totalDeduction) + company);
  assert.equal(await credit('差引支給額'), Number(fixed.totalNet));
});

test('固定支給を追加・変更して保存できる (サーバー側)', { skip: !enabled && '複製 DB (KIKAN_WEB_TESTDB) のときだけ動かす' }, async () => {
  const { master, employees } = services();
  const admin = (await master.listUsers()).find((u) => u.loginId === 'admin');

  const e = await employees.save(admin, {
    employeeId: 0, employeeNo: `G7P${Date.now().toString(36).toUpperCase()}`,
    lastName: '固定', firstName: '支給', deptCode: 'D300', employmentType: 'REGULAR', status: 'ACTIVE',
    birthDate: '1990-01-01', hireDate: '2025-04-01', basicSalary: 250000,
    commuteAllowance: 0, residentTax: 0, dependentCount: 0, hasSpouse: false,
    healthInsured: true, pensionInsured: true, employmentInsured: true,
    fixedPays: [{ payItemCode: 'QUALIFY', amount: 12000 }],
  });

  const edited = await employees.save(admin, {
    ...e,
    fixedPays: [{ payItemCode: 'QUALIFY', amount: 13000 }, { payItemCode: 'FAMILY', amount: 8000, remarks: '子 1 人' }],
  });
  const pays = await employees.listFixedPays(edited.employeeId);
  assert.equal(pays.length, 2);
  assert.ok(pays.some((p) => p.payItemCode === 'QUALIFY' && Number(p.amount) === 13000));
  assert.ok(pays.some((p) => p.payItemCode === 'FAMILY' && Number(p.amount) === 8000 && p.remarks === '子 1 人'));
});

/** 画面と同じく JSON を通した形にする (Buffer は { type: 'Buffer', data } になる)。 */
const viaJson = (x) => JSON.parse(JSON.stringify(x));

test('既存の社員・掲示・手配を画面から保存でき、古い版の保存は止める', { skip: !enabled && '複製 DB (KIKAN_WEB_TESTDB) のときだけ動かす' }, async () => {
  const { db, master, employees } = services();
  const { BulletinService } = await import('../server/src/services/bulletin.js');
  const { AssignmentService } = await import('../server/src/services/assignment.js');
  const audit = new AuditService(db);
  const bulletins = new BulletinService(db, audit);
  const assignments = new AssignmentService(db, audit, master);
  const admin = (await master.listUsers()).find((u) => u.loginId === 'admin');

  /*--- 社員 ---*/
  const list = await employees.search({ status: 'ACTIVE' });
  const e = viaJson(await employees.get(list[0].employeeId));
  const stale = viaJson(e);
  e.remarks = 'G7 版の確認';
  await employees.save(admin, e);                          // 以前は「他の利用者が…」で止まった
  assert.equal((await employees.get(e.employeeId)).remarks, 'G7 版の確認');
  await assert.rejects(() => employees.save(admin, stale), /他の利用者/);   // 古い版は止める

  /*--- 掲示 ---*/
  const nb = bulletins.createNew();
  nb.title = `G7 版の確認 ${Date.now()}`;
  nb.body = '本文';
  const id = await bulletins.save(admin, nb);
  const bid = typeof id === 'object' ? id.bulletinId : id;
  const b = viaJson(await bulletins.get(admin, bid));
  const staleB = viaJson(b);
  b.body = '本文を直した';
  await bulletins.save(admin, b);
  assert.equal((await bulletins.get(admin, bid)).body, '本文を直した');
  await assert.rejects(() => bulletins.save(admin, staleB), /他の利用者/);

  /*--- 手配 ---*/
  const found = await assignments.search({ includeCanceled: false });
  const target = found.find((x) => x.status !== 'DONE');
  if (target) {
    const a = viaJson(await assignments.get(target.assignmentId));
    const staleA = viaJson(a);
    a.remarks = 'G7 版の確認';
    await assignments.save(admin, a);
    assert.equal((await assignments.get(a.assignmentId)).remarks, 'G7 版の確認');
    await assert.rejects(() => assignments.save(admin, staleA), /他の利用者/);
  }
});
