/**
 * デモデータの切替。C# 版の DemoDataService に対応する。
 *
 *   ・データ無し      伝票データを全部消す。本番として使い始める前の状態にする
 *   ・建設業 29 業種  選んだ業種の工事・実行予算・原価・出来高のデモを作る
 *
 * マスタ (科目・部門・取引先・商品・利用者) は消さない。
 * 消すと、次にデモを入れることも本番を始めることもできなくなる。
 *
 * 消す順番は SQL Server が持っている外部キーの向きから自分で決める。
 * 表を足すたびに順番を書き足すやり方だと、書き忘れたときに
 * 「参照されているので削除できません」で止まる。
 */

import { dateTime, int, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';
import { TABLES, COMMON_GROUPS } from '../lib/table-catalog.js';
import { CONSTRUCTION_PRESETS, budgetTotal, findPreset } from '../lib/construction-demo.js';

/**
 * 消さずに残す表。
 *   t_number_sequence  採番。消すのではなく 0 に戻す
 *   t_demo_history     この切替そのものの記録
 *   t_audit_log        監査ログ。誰が何をしたかの記録は業務データではない
 *   t_db_snapshot*     データベース使用状況の記録。デモとは関係がない
 */
export const KEEP_TABLES = [
  't_number_sequence', 't_demo_history', 't_audit_log',
  't_db_snapshot', 't_db_snapshot_table',
];

/**
 * 名前は m_ で始まるが、中身は業務データなので消す表。
 *
 * 工事 (m_project) はマスタのような名前をしているが、
 * 「この会社が請けた 1 本の工事」であって、科目や部門のような設定ではない。
 * 残すと、デモの工事名が本番の工事一覧に並ぶ。
 */
export const EXTRA_TRANSACTION_TABLES = ['m_project', 'm_project_jv'];

/** 消す対象になる表 (伝票データ)。対応表から拾って、残す表を除く。 */
export function transactionTables() {
  return TABLES
    .map((t) => t.table)
    .filter((t) => t.startsWith('t_') || EXTRA_TRANSACTION_TABLES.includes(t))
    .filter((t) => !KEEP_TABLES.includes(t));
}

/**
 * 外部キーの向きから、消してよい順に並べ替える。
 * 参照している側 (子) を先に、参照されている側 (親) を後にする。
 *
 * 環 (お互いに参照し合う組) があると並べきれない。
 * そのときは残りをそのまま後ろに付けて返す。
 * 黙って一部だけ消えるより、呼ぶ側が気づけるほうが良い。
 */
export function orderForDelete(tables, foreignKeys) {
  const set = new Set(tables.map((t) => t.toLowerCase()));
  const children = new Map(tables.map((t) => [t, new Set()]));

  for (const { child, parent } of foreignKeys) {
    if (!set.has(String(child).toLowerCase()) || !set.has(String(parent).toLowerCase())) continue;
    if (String(child).toLowerCase() === String(parent).toLowerCase()) continue;  // 自己参照

    const key = tables.find((t) => t.toLowerCase() === String(parent).toLowerCase());
    const childKey = tables.find((t) => t.toLowerCase() === String(child).toLowerCase());
    if (key && childKey) children.get(key).add(childKey);
  }

  const ordered = [];
  const done = new Set();
  let remaining = [...tables].sort();

  while (remaining.length > 0) {
    // 子が全部消えた表を消す
    const ready = remaining.filter((t) => [...children.get(t)].every((c) => done.has(c)));
    if (ready.length === 0) {
      ordered.push(...remaining);   // 環。並べきれないぶんは末尾へ
      break;
    }

    for (const t of ready) {
      ordered.push(t);
      done.add(t);
    }
    remaining = remaining.filter((t) => !done.has(t));
  }

  return ordered;
}

/**
 * 環 (お互いに参照し合う組) の中で、まだ並べきれない表 (環に入っている表と、その親)。小文字で返す。
 */
export function stuckTables(tables, foreignKeys) {
  const lower = (t) => String(t).toLowerCase();
  const set = new Set(tables.map(lower));
  const children = new Map(tables.map((t) => [lower(t), new Set()]));
  for (const { child, parent } of foreignKeys) {
    if (!set.has(lower(child)) || !set.has(lower(parent))) continue;
    if (lower(child) === lower(parent)) continue;
    children.get(lower(parent)).add(lower(child));
  }
  const done = new Set();
  let remaining = tables.map(lower);
  for (;;) {
    const ready = remaining.filter((t) => [...children.get(t)].every((c) => done.has(c)));
    if (ready.length === 0) break;
    for (const t of ready) done.add(t);
    remaining = remaining.filter((t) => !done.has(t));
  }
  return new Set(remaining);
}

/**
 * 消す順番と、その前に NULL にする参照 (環をほどくもの) を決める。
 *
 * C# 版・Java 版と同じく不具合を修正: 以前は環 (m_project.EstimateId → t_estimate と
 * t_estimate.ProjectId → m_project など) があると残りを名前順に並べるだけだったため、
 * 「参照されているので削除できません」(FK_es_project) で止まっていた。
 * 環の中の外部キーのうち、列が NULL を許すものを先に NULL にしてからなら、その外部キーは順番から外せる。
 * 環がほどけるまで繰り返す。
 *
 * @param foreignKeys { name, child, parent, columns, nullable } の並び
 * @returns {{ order: string[], nullFirst: object[] }}
 */
export function planForDelete(tables, foreignKeys) {
  let remainingFks = [...foreignKeys];
  const nullFirst = [];
  for (;;) {
    const order = orderForDelete(tables, remainingFks);
    const stuck = stuckTables(tables, remainingFks);
    if (stuck.size === 0) return { order, nullFirst };

    const breakable = remainingFks.filter((f) => f.nullable
      && stuck.has(String(f.child).toLowerCase()) && stuck.has(String(f.parent).toLowerCase())
      && String(f.child).toLowerCase() !== String(f.parent).toLowerCase());
    if (breakable.length === 0) return { order, nullFirst };   // ほどけない。消すときに止まる

    nullFirst.push(...breakable);
    remainingFks = remainingFks.filter((f) => !breakable.includes(f));
  }
}

export class DemoDataService {
  constructor(db, audit, services) {
    this.db = db;
    this.audit = audit;
    // 建設業デモを作るのに使う (工事・実行予算・仕訳)
    this.services = services ?? {};
    this.featureNames = null;
  }

  /*--- 設定 ---*/

  async config(key, fallback) {
    const v = await this.db.scalar(
      'SELECT ConfigValue FROM dbo.m_system_config WHERE ConfigKey = @Key;', { Key: key });
    const s = String(v ?? '').trim();
    return s.length > 0 ? s : fallback;
  }

  async setConfig(tx, key, value) {
    await tx.execute(`
MERGE dbo.m_system_config WITH (HOLDLOCK) AS t
USING (SELECT @Key AS ConfigKey) AS s ON t.ConfigKey = s.ConfigKey
WHEN MATCHED THEN UPDATE SET ConfigValue = @Value, UpdatedAt = SYSDATETIME()
WHEN NOT MATCHED THEN INSERT (ConfigKey, ConfigValue, Description)
    VALUES (@Key, @Value, N'デモデータの切替が設定する値');`, { Key: key, Value: value });
  }

  async clearKeyword() {
    return this.config(Codes.CfgDemoClearKeyword, '削除');
  }

  /*============================================================
   * 状態
   *==========================================================*/

  async getState() {
    const mode = await this.config(Codes.CfgDemoMode, Codes.DemoStandard);
    const constTypeCode = (await this.config(Codes.CfgDemoConstType, '')) || null;

    const counts = await this.countRows();
    const transactionRows = counts.reduce((s, c) => s + c.rowCount, 0);

    let constTypeName = null;
    if (constTypeCode) {
      const v = await this.db.scalar(
        'SELECT ConstTypeName FROM dbo.m_construction_type WHERE ConstTypeCode = @Code;',
        { Code: constTypeCode });
      constTypeName = v == null ? null : String(v);
    }

    const last = await this.db.first(`
SELECT TOP 1 h.AppliedAt, u.UserName
FROM dbo.t_demo_history h
LEFT JOIN dbo.m_user u ON u.UserId = h.AppliedByUserId
ORDER BY h.AppliedAt DESC, h.HistoryId DESC;`);

    const modeName = Codes.DemoModeName(mode);

    return {
      mode,
      modeName,
      constTypeCode,
      constTypeName,
      label: mode === Codes.DemoConstruction && constTypeName
        ? `${modeName} : ${constTypeName}`
        : modeName,
      transactionRows,
      isEmpty: transactionRows === 0,
      counts,
      lastAppliedAt: last ? dateTime(last.AppliedAt) : null,
      lastAppliedBy: last ? str(last.UserName) : null,
    };
  }

  /** 表ごとの件数。画面には機能名で出す。 */
  async countRows() {
    const existing = new Set(
      (await this.db.query('SELECT name FROM sys.tables;')).map((r) => text(r.name).toLowerCase()));

    const targets = transactionTables().filter((t) => existing.has(t.toLowerCase()));
    if (targets.length === 0) return [];

    /* 1 表ずつ COUNT(*) を投げると 130 回の往復になる。UNION ALL で 1 回にまとめる */
    const sql = `SET NOCOUNT ON;\n${targets
      .map((t) => `SELECT N'${t}' AS TableName, COUNT_BIG(*) AS Cnt FROM dbo.[${t}]`)
      .join('\nUNION ALL\n')};
SET NOCOUNT OFF;`;
    /* C# 版と違い、ODBC の接続プールは返すときに SET の設定を戻さない (Java 版の HikariCP と同じ)。
       NOCOUNT が残ると、同じ接続で後に流す DELETE の件数が 0 になるので、ここで戻しておく */

    const rows = await this.db.query(sql);

    const result = [];
    for (const r of rows) {
      const tableName = text(r.TableName);
      result.push({
        tableName,
        rowCount: Number(r.Cnt ?? 0),
        featureName: await this.featureNameFor(tableName),
      });
    }

    return result.sort((a, b) => b.rowCount - a.rowCount || a.tableName.localeCompare(b.tableName));
  }

  async featureNameFor(table) {
    const info = TABLES.find((t) => t.table.toLowerCase() === table.toLowerCase());
    if (!info) return table;

    const common = COMMON_GROUPS.find((g) => g.key === info.featureKey);
    if (common) return common.name;

    if (!this.featureNames) {
      this.featureNames = new Map(
        (await this.db.query('SELECT FeatureKey, FeatureName FROM dbo.m_feature;'))
          .map((r) => [text(r.FeatureKey), text(r.FeatureName)]));
    }

    return this.featureNames.get(info.featureKey) ?? info.featureKey;
  }

  /*
   * ブラウザ版だけの不具合を修正: ODBC は NVARCHAR(MAX) の列 (Detail) より後ろの列を読めない
   * (「記述子のインデックスが無効です」)。切替の記録が 1 件でもあると履歴が出なかったので、Detail を最後の列にした。
   */
  async listHistory(max = 100) {
    const rows = await this.db.query(`
SELECT TOP (@Max) h.HistoryId, h.AppliedAt, h.Action, h.Mode, h.ConstTypeCode, h.ConstTypeName,
       h.DeletedRows, h.InsertedRows, h.Note, u.UserName AS AppliedByName, h.Detail
FROM dbo.t_demo_history h
LEFT JOIN dbo.m_user u ON u.UserId = h.AppliedByUserId
ORDER BY h.AppliedAt DESC, h.HistoryId DESC;`, { Max: max });

    return rows.map((r) => {
      const action = text(r.Action);
      const mode = text(r.Mode);
      return {
        historyId: int(r.HistoryId),
        appliedAt: dateTime(r.AppliedAt),
        action,
        actionName: action === Codes.DemoActionClear ? '削除' : '投入',
        mode,
        modeName: Codes.DemoModeName(mode),
        constTypeCode: str(r.ConstTypeCode),
        constTypeName: str(r.ConstTypeName),
        deletedRows: int(r.DeletedRows),
        insertedRows: int(r.InsertedRows),
        detail: str(r.Detail),
        note: str(r.Note),
        appliedByName: str(r.AppliedByName),
      };
    });
  }

  /** 選べる業種の一覧 (m_construction_type と、用意してあるデモの内容)。 */
  async listConstructionTypes() {
    const master = new Set(
      (await this.db.query('SELECT ConstTypeCode FROM dbo.m_construction_type;'))
        .map((r) => text(r.ConstTypeCode).toUpperCase()));

    return CONSTRUCTION_PRESETS.map((preset) => ({
      ...preset,
      totalContract: preset.projects.reduce((s, p) => s + p.contract, 0),
      hasMaster: master.has(preset.constTypeCode.toUpperCase()),
    }));
  }

  /*============================================================
   * 消す
   *==========================================================*/

  /** 外部キー (名前・参照している列・その列が NULL を許すか)。環をほどくのに使う。 */
  async foreignKeys() {
    const rows = await this.db.query(`
SELECT f.name AS FkName,
       OBJECT_NAME(f.parent_object_id) AS ChildTable,
       OBJECT_NAME(f.referenced_object_id) AS ParentTable,
       c.name AS ColumnName, c.is_nullable AS IsNullable
FROM sys.foreign_keys f
JOIN sys.foreign_key_columns fc ON fc.constraint_object_id = f.object_id
JOIN sys.columns c ON c.object_id = fc.parent_object_id AND c.column_id = fc.parent_column_id
ORDER BY f.name, fc.constraint_column_id;`);
    const map = new Map();
    for (const r of rows) {
      const name = text(r.FkName);
      if (!map.has(name)) {
        map.set(name, { name, child: text(r.ChildTable), parent: text(r.ParentTable), columns: [], nullable: true });
      }
      const fk = map.get(name);
      fk.columns.push(text(r.ColumnName));
      fk.nullable = fk.nullable && (r.IsNullable === true || Number(r.IsNullable) === 1);
    }
    return [...map.values()];
  }

  /**
   * 伝票データを全部消す (デモデータ無しの状態にする)。
   *
   * 押し間違いで消えると取り返しがつかないので、
   * 設定 DEMO_CLEAR_KEYWORD と同じ語を入力させる。
   */
  async clear(actor, confirmation, note = null, clearAuditLog = false) {
    requireAdmin(actor);

    const keyword = await this.clearKeyword();
    if (String(confirmation ?? '').trim() !== keyword) {
      throw new BusinessError(`確認のため「${keyword}」と入力してください。`);
    }

    const result = await this.clearInternal(actor, clearAuditLog);

    await this.recordHistory(actor, Codes.DemoActionClear, Codes.DemoNone,
      null, null, result.deletedRows, 0, result.deleted, note);

    await this.db.transaction(async (tx) => {
      await this.setConfig(tx, Codes.CfgDemoMode, Codes.DemoNone);
      await this.setConfig(tx, Codes.CfgDemoConstType, '');
    });

    result.mode = Codes.DemoNone;
    return result;
  }

  async clearInternal(actor, clearAuditLog) {
    const existing = new Set(
      (await this.db.query('SELECT name FROM sys.tables;')).map((r) => text(r.name).toLowerCase()));

    const targets = transactionTables().filter((t) => existing.has(t.toLowerCase()));
    const plan = planForDelete(targets, await this.foreignKeys());
    const order = plan.order;

    const result = {
      mode: Codes.DemoNone, constTypeName: null,
      deletedRows: 0, insertedRows: 0, deleted: [], created: [], warnings: [],
    };

    await this.db.transaction(async (tx) => {
      /* 環をほどく: 参照の列を先に NULL にする (どうせ両方とも消す行) */
      for (const fk of plan.nullFirst) {
        const set = fk.columns.map((c) => `[${c}] = NULL`).join(', ');
        const where = fk.columns.map((c) => `[${c}] IS NOT NULL`).join(' OR ');
        await tx.execute(`UPDATE dbo.[${fk.child}] SET ${set} WHERE ${where};`);
      }

      for (const table of order) {
        // NOCOUNT が接続に残っていても件数が取れるように
        const deleted = await tx.execute(`SET NOCOUNT OFF; DELETE FROM dbo.[${table}];`);
        if (!(deleted > 0)) continue;

        result.deleted.push({
          tableName: table,
          rowCount: deleted,
          featureName: await this.featureNameFor(table),
        });
        result.deletedRows += deleted;
      }

      if (clearAuditLog) {
        const deleted = await tx.execute('DELETE FROM dbo.t_audit_log;');
        if (deleted > 0) {
          result.deleted.push({ tableName: 't_audit_log', rowCount: deleted, featureName: '監査ログ' });
          result.deletedRows += deleted;
        }
      }

      /* 採番は消さずに 0 へ戻す。
         消すだけだと、次に採る番号が前の続きになってしまう表もある */
      await tx.execute('UPDATE dbo.t_number_sequence SET LastNumber = 0;');
    });

    if (!clearAuditLog) {
      result.warnings.push('監査ログとデータベース使用状況の記録は残しています。');
    }

    for (const c of (await this.countRows()).filter((c) => c.rowCount > 0)) {
      result.warnings.push(
        `${c.featureName} (${c.tableName}) に ${c.rowCount.toLocaleString('ja-JP')} 行が残りました。`);
    }

    await this.audit.log(actor, 'DEMO_CLEARED', 'DEMO', null,
      `伝票データ ${result.deletedRows.toLocaleString('ja-JP')} 行を削除 (対象 ${order.length} 表)`);

    return result;
  }

  /*============================================================
   * 建設業 29 業種のデモ
   *==========================================================*/

  /**
   * 選んだ業種のデモデータを入れる。
   * 先に伝票データを全部消してから作るので、前の業種のデモは残らない。
   */
  async applyConstruction(actor, constTypeCode, note = null) {
    requireAdmin(actor);

    const preset = findPreset(constTypeCode);
    if (!preset) throw new BusinessError(`業種コード '${constTypeCode}' のデモは用意されていません。`);

    const typeName = await this.db.scalar(
      'SELECT ConstTypeName FROM dbo.m_construction_type WHERE ConstTypeCode = @Code;',
      { Code: constTypeCode });
    if (typeName == null) {
      throw new BusinessError(`業種コード '${constTypeCode}' が m_construction_type にありません。`);
    }

    const result = await this.clearInternal(actor, false);
    result.mode = Codes.DemoConstruction;
    result.constTypeName = String(typeName);

    const created = await this.buildConstructionDemo(actor, preset, String(typeName), result);

    await this.recordHistory(actor, Codes.DemoActionApply, Codes.DemoConstruction,
      constTypeCode, String(typeName), result.deletedRows, created, result.deleted, note);

    await this.db.transaction(async (tx) => {
      await this.setConfig(tx, Codes.CfgDemoMode, Codes.DemoConstruction);
      await this.setConfig(tx, Codes.CfgDemoConstType, constTypeCode);

      /* 選んだ業種を「許可を受けている業種」にする。
         経営事項審査の画面が許可業種を見るので、揃えておかないと
         デモの工事と審査の対象業種が食い違う */
      await tx.execute('UPDATE dbo.m_construction_type SET IsLicensed = 1 WHERE ConstTypeCode = @Code;',
        { Code: constTypeCode });
    });

    result.insertedRows = created;
    return result;
  }

  /** 実際に工事・実行予算・原価・出来高を作る。作った件数を返す。 */
  async buildConstructionDemo(actor, preset, typeName, result) {
    const { project, projectBudget, journal } = this.services;
    if (!project || !projectBudget || !journal) {
      result.warnings.push('工事のデモを作るサービスが設定されていないため、工事は作りませんでした。');
      return 0;
    }

    const deptCode = await this.db.scalar(
      'SELECT TOP 1 DeptCode FROM dbo.m_department WHERE IsActive = 1 ORDER BY DisplayOrder, DeptCode;');
    if (deptCode == null) {
      throw new BusinessError('部門が 1 つも登録されていません。02_master_seed.sql を先に実行してください。');
    }

    /* C# 版・Java 版と同じく不具合を修正: m_partner.IsCustomer / IsSupplier を読んでいたが、その列は
       スキーマ (db/01_schema.sql) に無く「列名 'IsCustomer' が無効です」で止まっていた。
       得意先・仕入先の区別は持っていないので、グループ会社ではない有効な取引先から選ぶ */
    const customer = await this.db.scalar(`
SELECT TOP 1 PartnerCode FROM dbo.m_partner
WHERE IsActive = 1 AND GroupCompanyCode IS NULL ORDER BY PartnerCode;`)
      ?? await this.db.scalar(
        'SELECT TOP 1 PartnerCode FROM dbo.m_partner WHERE IsActive = 1 ORDER BY PartnerCode;');
    if (customer == null) throw new BusinessError('取引先が 1 つも登録されていません。');

    const supplier = await this.db.scalar(`
SELECT TOP 1 PartnerCode FROM dbo.m_partner
WHERE IsActive = 1 AND GroupCompanyCode IS NULL AND PartnerCode <> @Customer
ORDER BY PartnerCode DESC;`, { Customer: customer }) ?? customer;

    const managerId = int(await this.db.scalar(`
SELECT TOP 1 UserId FROM dbo.m_user WHERE IsActive = 1 ORDER BY
    CASE RoleCode WHEN N'MANAGER' THEN 0 WHEN N'ADMIN' THEN 1 ELSE 2 END, UserId;`));

    /* 基準日は「いまの月の 3 か月前の 1 日」。
       未来日で作ると、会計期間がまだ開いていない月に仕訳が入って締めで落ちる */
    const now = new Date();
    const base = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 3, 1));
    const iso = (d) => d.toISOString().slice(0, 10);
    const addMonths = (d, n) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate()));
    const addDays = (d, n) => new Date(d.getTime() + n * 86400000);

    let created = 0;
    let index = 0;

    for (const p of preset.projects) {
      index += 1;
      const code = `${preset.constTypeCode}-${iso(base).slice(0, 7).replace('-', '')}-${String(index).padStart(2, '0')}`;
      const start = addMonths(base, index - 1);
      const end = addDays(addMonths(start, 4), -1);

      let projectId;
      try {
        // ブラウザ版だけの不具合を修正: save・saveBudget・saveProgress は保存したもの (オブジェクト) を返すので、
        // そのまま番号として渡すと「Error binding parameters」で止まっていた。番号を取り出して使う
        projectId = (await project.save(actor, {
          projectCode: code,
          projectName: p.name,
          partnerCode: String(customer),
          deptCode: String(deptCode),
          managerUserId: managerId,
          contractAmount: p.contract,
          contractDate: iso(addDays(start, -14)),
          startDate: iso(start),
          endDate: iso(end),
          // 1 件目だけ工事進行基準。出来高の計上まで見せる
          recognitionMethod: index === 1 ? Codes.RecogPercentage : Codes.RecogCompleted,
          status: Codes.PjPlanned,
          // ブラウザ版だけの不具合を修正: 工事の保存は JV の構成員の並びを必ず読むため、渡さないと
          // 「p.jvMembers is not iterable」で 1 件も作れなかった (JV ではないので空の並び)
          isJv: false,
          jvMembers: [],
          jvShareRate: 100,
          isSponsor: true,
          // m_project は業種を列で持っていないので、備考に残して後から追えるようにする
          remarks: `${preset.constTypeCode} ${typeName} のデモ`,
        }, true)).projectId;
      } catch (ex) {
        result.warnings.push(`${code} を作れませんでした : ${ex.message}`);
        continue;
      }

      await project.changeStatus(actor, projectId, Codes.PjOrdered, `${typeName} のデモ`);
      result.created.push(`工事 ${code} ${p.name} (${p.contract.toLocaleString('ja-JP')} 円)`);
      created += 1;

      /*--- 実行予算 ---*/
      try {
        const b = await projectBudget.createNextVersion(projectId);
        b.lines = p.budget.map((x) => ({
          costCategory: x.category,
          itemName: x.item,
          quantity: x.quantity,
          unitName: x.unitName,
          unitPrice: x.unitPrice,
        }));

        const budgetId = (await projectBudget.saveBudget(actor, b)).budgetId;
        await projectBudget.fixBudget(actor, budgetId);
        created += p.budget.length;
      } catch (ex) {
        result.warnings.push(`${code} の実行予算を作れませんでした : ${ex.message}`);
      }

      /*--- 原価の発生 (借 未成工事支出金 / 貸 買掛金) ---*/
      // 1 件目は予算の 4 割、2 件目は 2 割、3 件目は計上しない。
      // 進み方の違う工事を並べないと、原価管理の画面が単調になる
      const costRate = index === 1 ? 0.4 : index === 2 ? 0.2 : 0;
      if (costRate > 0) {
        const amount = Math.round(budgetTotal(p) * costRate);
        try {
          await postCost(journal, actor, projectId, String(deptCode), String(supplier),
            iso(addMonths(start, 1)), amount, `${p.name} の原価`);
          created += 1;
        } catch (ex) {
          result.warnings.push(`${code} の原価を計上できませんでした : ${ex.message}`);
        }
      }

      /*--- 出来高 (工事進行基準の 1 件目だけ) ---*/
      if (index === 1) {
        try {
          const period = addMonths(start, 1);
          const periodYm = iso(period).slice(0, 7).replace('-', '');

          const g = await projectBudget.createProgress(projectId, periodYm);
          g.assessmentDate = iso(addDays(addMonths(period, 1), -period.getUTCDate()));
          g.progressRate = 35;
          g.assessedAmount = Math.round(p.contract * 0.35);

          const progressId = (await projectBudget.saveProgress(actor, g)).progressId;
          await projectBudget.fixProgress(actor, progressId);
          created += 1;
          result.created.push(`出来高 ${code} 35% (${g.assessedAmount.toLocaleString('ja-JP')} 円)`);
        } catch (ex) {
          result.warnings.push(`${code} の出来高を作れませんでした : ${ex.message}`);
        }
      }
    }

    return created;
  }

  async recordHistory(actor, action, mode, constTypeCode, constTypeName,
    deleted, inserted, detail, note) {
    const text2 = detail
      .slice()
      .sort((a, b) => b.rowCount - a.rowCount)
      .map((d) => `${d.tableName}\t${d.featureName}\t${d.rowCount}`)
      .join('\n');

    await this.db.execute(`
INSERT INTO dbo.t_demo_history
 (Action, Mode, ConstTypeCode, ConstTypeName, DeletedRows, InsertedRows, Detail, Note, AppliedByUserId)
VALUES (@Action, @Mode, @Code, @Name, @Del, @Ins, @Detail, @Note, @User);`, {
      Action: action, Mode: mode, Code: constTypeCode || null, Name: constTypeName || null,
      Del: deleted, Ins: inserted, Detail: text2 || null,
      Note: note || null, User: actor.userId,
    });
  }
}

function requireAdmin(actor) {
  if (actor.roleCode !== Codes.RoleAdmin) {
    throw new BusinessError('デモデータの切替はシステム管理者だけが行えます。');
  }
}

/** 工事に原価を計上する (借 未成工事支出金 / 貸 買掛金)。 */
async function postCost(journal, actor, projectId, deptCode, supplier, date, amount, description) {
  const created = await journal.create(actor, {
    journalDate: date,
    journalType: Codes.JnlNormal,
    description,
    status: Codes.JnlDraft,
    lines: [
      {
        lineNo: 1, drCr: Codes.Debit, accountCode: '1310', deptCode,
        projectId, amount, description,
      },
      {
        lineNo: 2, drCr: Codes.Credit, accountCode: '2110', deptCode,
        partnerCode: supplier, amount, description,
      },
    ],
  });

  await journal.post(actor, created.journalId);
}
