/**
 * グループ会社。統制データベース (m_company) だけを見る。
 *
 * 業務データは会社ごとに別のデータベースにあるため、
 * 「どの会社が、どのサーバーの、どのデータベースを使うか」をここで解決する。
 * C# 版の CompanyService に対応する。
 */

import { Db } from './database.js';
import { bool, int, num, str, text } from './values.js';
import { config } from '../config.js';

/** 統制データベースへの入口。 */
export const control = new Db(config.sqlServer, config.controlDatabase);

const SELECT = `
SELECT CompanyCode, CompanyName, ShortName, DatabaseName, ServerName,
       ParentCompanyCode, IsParent, OwnershipRatio, ConsolidationScope,
       CorporateNumber, InvoiceRegNo, FiscalMonth, DisplayOrder, IsActive
FROM dbo.m_company`;

function shape(r) {
  return {
    companyCode: text(r.CompanyCode),
    companyName: text(r.CompanyName),
    shortName: text(r.ShortName) || text(r.CompanyName),
    databaseName: text(r.DatabaseName),
    serverName: str(r.ServerName) || null,
    parentCompanyCode: str(r.ParentCompanyCode) || null,
    isParent: bool(r.IsParent),
    ownershipRatio: num(r.OwnershipRatio),
    consolidationScope: text(r.ConsolidationScope),
    corporateNumber: str(r.CorporateNumber) || null,
    invoiceRegNo: str(r.InvoiceRegNo) || null,
    fiscalMonth: int(r.FiscalMonth) || 3,
    displayOrder: int(r.DisplayOrder),
    isActive: bool(r.IsActive),
  };
}

/** 有効な会社をすべて。 */
export async function listCompanies() {
  const rows = await control.query(
    `${SELECT} WHERE IsActive = 1 ORDER BY DisplayOrder, CompanyCode;`);
  return rows.map(shape);
}

/** 無効も含めてすべて。保守画面用。 */
export async function listAllCompanies() {
  const rows = await control.query(`${SELECT} ORDER BY DisplayOrder, CompanyCode;`);
  return rows.map(shape);
}

/** 会社コードで 1 社。 */
export async function getCompany(code) {
  const row = await control.first(`${SELECT} WHERE CompanyCode = @Code;`, { Code: code });
  return row ? shape(row) : null;
}

/** 親会社。 */
export async function getParent() {
  const row = await control.first(
    `${SELECT} WHERE IsParent = 1 AND IsActive = 1 ORDER BY DisplayOrder, CompanyCode;`);
  return row ? shape(row) : null;
}

/**
 * そのログイン ID が選べる会社。
 * m_company_user に行が無ければ、全社を選べる (小規模運用の既定)。
 */
export async function listSelectableCompanies(loginId) {
  if (!loginId) return listCompanies();

  const limited = await control.scalar(
    'SELECT COUNT(*) AS n FROM dbo.m_company_user WHERE LoginId = @Id;', { Id: loginId });

  if (!Number(limited)) return listCompanies();

  const rows = await control.query(`
${SELECT}
WHERE IsActive = 1
  AND EXISTS (SELECT 1 FROM dbo.m_company_user u
              WHERE u.LoginId = @Id AND u.CompanyCode = dbo.m_company.CompanyCode)
ORDER BY DisplayOrder, CompanyCode;`, { Id: loginId });

  return rows.map(shape);
}

/** その会社の業務データベースへの入口。 */
export function dbFor(company) {
  return new Db(company.serverName || config.sqlServer, company.databaseName);
}

/**
 * 会社の定義が変わったとき (保守画面での編集後) に呼ぶ。
 * 現時点では会社の一覧を持ち回っていないので何も捨てるものはないが、
 * 呼び出し側の意図を残すために用意してある。
 */
export function forgetCompanies() {
  /* 会社の一覧はそのつど読み直しているため、捨てるものはない */
}

/** グループ名など、会社をまたぐ設定。 */
export async function controlConfig(key, fallback = '') {
  const v = await control.scalar(
    'SELECT ConfigValue FROM dbo.m_control_config WHERE ConfigKey = @Key;', { Key: key });
  return v ?? fallback;
}
