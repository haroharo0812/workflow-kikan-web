/**
 * グループ会社の保守。C# 版の CompanyService の更新部分に対応する。
 *
 * 参照 (一覧・選択できる会社・接続の解決) は db/companies.js が持ち、
 * ここは統制データベースへの登録・更新と、接続の確認を受け持つ。
 *
 * 会社をまたいでデータを読むのは連結処理と統合 BI だけで、
 * そのときも会社ごとに接続を開き直す。
 */

import { control, dbFor, forgetCompanies, listAllCompanies, getCompany } from '../db/companies.js';
import { bool, int, num, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { forgetServices } from './context.js';

export class CompanyService {
  constructor(audit) {
    this.audit = audit;
  }

  /*============================================================
   * 参照
   *==========================================================*/

  listCompanies(activeOnly = true) {
    return listAllCompanies().then((list) => (activeOnly ? list.filter((c) => c.isActive) : list));
  }

  get(companyCode) {
    return getCompany(companyCode);
  }

  /** 一覧の各社について接続を確かめ、connectionError に結果を入れて返す。 */
  async listWithStatus() {
    const list = await listAllCompanies();

    for (const c of list) {
      c.connectionError = await this.testCompany(c);
      c.serverText = c.serverName || '(既定のサーバー)';
    }
    return list;
  }

  /** 接続できるか確かめる。成功なら null、失敗ならメッセージ。 */
  async testCompany(company) {
    try {
      const db = dbFor(company);

      const error = await db.testConnection();
      if (error) return error;

      // テーブルが作られているかどうかまで見る
      const hasTables = int(await db.scalar(
        "SELECT COUNT(*) FROM sys.tables WHERE name = N'm_user';"));

      return hasTables > 0 ? null : 'データベースはありますが、テーブルが作られていません。';
    } catch (e) {
      return e.message;
    }
  }

  /*============================================================
   * 更新
   *==========================================================*/

  validate(c) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    if (!String(c.companyCode ?? '').trim()) err('会社コード', '会社コードを入力してください。');
    if (!String(c.companyName ?? '').trim()) err('会社名', '会社名を入力してください。');
    if (!String(c.databaseName ?? '').trim()) err('データベース', 'データベース名を入力してください。');

    const ratio = Number(c.ownershipRatio);
    if (!(ratio > 0 && ratio <= 100)) {
      err('持株比率', '持株比率は 0 より大きく 100 以下で入力してください。');
    }

    const fm = Number(c.fiscalMonth);
    if (!(fm >= 1 && fm <= 12)) err('決算月', '決算月は 1 〜 12 で入力してください。');

    if (c.parentCompanyCode && c.parentCompanyCode === c.companyCode) {
      err('親会社', '自分自身を親会社にはできません。');
    }

    if (c.consolidationScope === Codes.ConsolEquity && ratio >= 50) {
      warn('連結の範囲', '持株比率が 50% 以上ですが、持分法適用になっています。');
    }
    if (c.consolidationScope === Codes.ConsolFull && ratio < 50 && !c.isParent) {
      warn('連結の範囲', '持株比率が 50% 未満ですが、全部連結になっています。');
    }

    return issues;
  }

  async save(actor, c) {
    requireAdmin(actor);

    const errors = this.validate(c).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    // 同じデータベースを 2 社が使うと、データが混ざる
    const dup = str(await control.scalar(`
SELECT TOP 1 CompanyCode FROM dbo.m_company
WHERE DatabaseName = @Db AND CompanyCode <> @Code;`,
      { Db: c.databaseName, Code: c.companyCode }));

    if (dup) {
      throw new BusinessError(
        `データベース '${c.databaseName}' は会社 ${dup} が使っています。会社ごとに別のデータベースが必要です。`);
    }

    const p = {
      Code: String(c.companyCode).trim(),
      Name: String(c.companyName).trim(),
      Short: String(c.shortName ?? c.companyName).trim(),
      Db: String(c.databaseName).trim(),
      Server: trim(c.serverName),
      Parent: trim(c.parentCompanyCode),
      IsParent: c.isParent ? 1 : 0,
      Ratio: num(c.ownershipRatio),
      Scope: c.consolidationScope || Codes.ConsolFull,
      CorpNo: trim(c.corporateNumber),
      InvNo: trim(c.invoiceRegNo),
      FM: int(c.fiscalMonth) || 3,
      Addr: trim(c.address),
      Remarks: trim(c.remarks),
      Order: int(c.displayOrder),
      Active: c.isActive ? 1 : 0,
    };

    const exists = int(await control.scalar(
      'SELECT COUNT(*) FROM dbo.m_company WHERE CompanyCode = @Code;', { Code: p.Code })) > 0;

    if (exists) {
      await control.execute(`
UPDATE dbo.m_company
SET CompanyName = @Name, ShortName = @Short, DatabaseName = @Db, ServerName = @Server,
    ParentCompanyCode = @Parent, IsParent = @IsParent, OwnershipRatio = @Ratio,
    ConsolidationScope = @Scope, CorporateNumber = @CorpNo, InvoiceRegNo = @InvNo,
    FiscalMonth = @FM, Address = @Addr, Remarks = @Remarks,
    DisplayOrder = @Order, IsActive = @Active, UpdatedAt = SYSDATETIME()
WHERE CompanyCode = @Code;`, p);
    } else {
      await control.execute(`
INSERT INTO dbo.m_company
 (CompanyCode, CompanyName, ShortName, DatabaseName, ServerName, ParentCompanyCode,
  IsParent, OwnershipRatio, ConsolidationScope, CorporateNumber, InvoiceRegNo,
  FiscalMonth, Address, Remarks, DisplayOrder, IsActive)
VALUES (@Code, @Name, @Short, @Db, @Server, @Parent, @IsParent, @Ratio, @Scope,
        @CorpNo, @InvNo, @FM, @Addr, @Remarks, @Order, @Active);`, p);
    }

    // 連結の頂点は 1 社だけ
    if (c.isParent) {
      await control.execute(
        'UPDATE dbo.m_company SET IsParent = 0 WHERE CompanyCode <> @Code;', { Code: p.Code });
    }

    await this.audit.log(actor, exists ? 'COMPANY_UPDATED' : 'COMPANY_CREATED',
      'COMPANY', p.Code, `${p.Name} → ${p.Db}`);

    // 会社の定義が変わったので、作り置きの接続とサービスを捨てる
    forgetCompanies();
    forgetServices();

    return this.get(p.Code);
  }

  /** 新規登録の初期値。 */
  createNew() {
    return {
      companyCode: '',
      companyName: '',
      shortName: '',
      databaseName: '',
      serverName: null,
      parentCompanyCode: null,
      isParent: false,
      ownershipRatio: 100,
      consolidationScope: Codes.ConsolFull,
      corporateNumber: null,
      invoiceRegNo: null,
      fiscalMonth: 3,
      address: null,
      remarks: null,
      displayOrder: 100,
      isActive: true,
      isNew: true,
    };
  }

  /*============================================================
   * 会社ごとのログイン許可
   *==========================================================*/

  async listCompanyUsers(companyCode) {
    const rows = await control.query(`
SELECT CompanyCode, LoginId, IsActive FROM dbo.m_company_user
WHERE CompanyCode = @Code ORDER BY LoginId;`, { Code: companyCode });

    return rows.map((r) => ({
      companyCode: text(r.CompanyCode),
      loginId: text(r.LoginId),
      isActive: bool(r.IsActive),
    }));
  }

  async setCompanyUsers(actor, companyCode, loginIds) {
    requireAdmin(actor);

    const ids = [...new Set((loginIds ?? [])
      .map((x) => String(x ?? '').trim())
      .filter(Boolean))];

    await control.transaction(async (tx) => {
      await tx.execute('DELETE FROM dbo.m_company_user WHERE CompanyCode = @Code;',
        { Code: companyCode });

      for (const id of ids) {
        await tx.execute(
          'INSERT INTO dbo.m_company_user (CompanyCode, LoginId) VALUES (@Code, @Id);',
          { Code: companyCode, Id: id });
      }
    });

    await this.audit.log(actor, 'COMPANY_USERS_SET', 'COMPANY', companyCode,
      ids.length === 0 ? '制限なし (全員が選べる)' : `${ids.length} 名に限定`);

    return this.listCompanyUsers(companyCode);
  }

  /*============================================================
   * 統制設定
   *==========================================================*/

  async loadControlConfig() {
    const rows = await control.query(
      'SELECT ConfigKey, ConfigValue FROM dbo.m_control_config ORDER BY ConfigKey;');

    const map = {};
    for (const r of rows) map[text(r.ConfigKey)] = text(r.ConfigValue);
    return map;
  }

  async saveControlConfig(actor, values) {
    requireAdmin(actor);

    const entries = Object.entries(values ?? {});

    await control.transaction(async (tx) => {
      for (const [key, value] of entries) {
        await tx.execute(`
MERGE dbo.m_control_config WITH (HOLDLOCK) AS t
USING (SELECT @Key AS ConfigKey) AS s ON t.ConfigKey = s.ConfigKey
WHEN MATCHED THEN UPDATE SET ConfigValue = @Value
WHEN NOT MATCHED THEN INSERT (ConfigKey, ConfigValue) VALUES (@Key, @Value);`,
          { Key: key, Value: String(value ?? '') });
      }
    });

    await this.audit.log(actor, 'CONTROL_CONFIG_SAVED', 'COMPANY', null,
      `${entries.length} 件を更新`);

    return this.loadControlConfig();
  }

  async groupName() {
    const config = await this.loadControlConfig();
    return config.GROUP_NAME || 'グループ';
  }
}

function requireAdmin(actor) {
  if (!actor.isAdmin) {
    throw new BusinessError('グループ会社の設定はシステム管理者だけが変更できます。');
  }
}

function trim(s) {
  const t = String(s ?? '').trim();
  return t || null;
}
