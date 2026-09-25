/**
 * リクエストごとのサービス一式。
 *
 * ここで作る入れ物は req.ctx へそのまま展開される。
 *   req.ctx = { sessionId, user, company, ...servicesFor(company) }
 * そのため、この入れ物に company という名前があると
 * 「いま開いている会社」を上書きしてしまい、
 * 会社コードもデータベース名も取れなくなる (実際に起きた不具合)。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { servicesFor } from '../server/src/services/context.js';
import { Db } from '../server/src/db/database.js';

/** m_company の 1 行のうち、接続に要るところだけ。 */
const company = {
  companyCode: 'C001',
  companyName: 'テスト会社',
  databaseName: 'TestDb_ForUnitTest',
  serverName: 'tcp:localhost,1433',
  isParent: true,
};

test('サービスの入れ物は company という名前を持たない (req.ctx.company を潰さない)', () => {
  const s = servicesFor(company);

  assert.equal('company' in s, false,
    'company があると req.ctx.company が会社ではなくサービスになる');
  assert.ok(s.companyMaster, 'グループ会社マスタは companyMaster で持つ');
});

test('req.ctx を組み立てても、会社はそのまま残る', () => {
  const ctx = { user: { loginId: 'keiri' }, company, ...servicesFor(company) };

  assert.equal(ctx.company.companyCode, 'C001');
  assert.equal(ctx.company.databaseName, 'TestDb_ForUnitTest');
  assert.equal(ctx.company.isParent, true);
});

test('接続先が決まっていなければ、その場で分かる形で失敗する', () => {
  // 決まらないまま接続すると ODBC から
  // 「データベース "undefined" を開けません」という分かりにくい形で返る
  assert.throws(() => new Db('tcp:localhost,1433', undefined), /接続先が決まっていません/);
  assert.throws(() => new Db(undefined, 'SomeDb'), /接続先が決まっていません/);
});
