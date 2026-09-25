/**
 * 機能 (メニュー) の表示制御。C# 版の FeatureService に対応する。
 *
 * 既定はロールで決まり、利用者ごとの設定があればそれが優先される。
 * これは導線の制御であって権限ではない。実際の操作可否は各サービスで判定する。
 */

import { bool, int, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';

const ALL_BUSINESS_TYPES = [Codes.BizRetail, Codes.BizConstruction, Codes.BizManufacturing];

/**
 * この機能が要求する業態。
 *
 * `MANUFACTURING+RETAIL` のように「+」で連ねたものは、
 * そのすべてを使っている会社でだけ出す、という意味になる。
 * 製造小売 (SPA) の画面は、作る側と売る側の両方があって初めて意味を持つ。
 */
export function requiredBusinessTypes(businessType) {
  return String(businessType ?? '').split('+').map((v) => v.trim()).filter(Boolean);
}

/** 有効な業態の一覧に照らして、この機能を使えるか。 */
export function isEnabledFor(businessType, enabledBusinessTypes) {
  const required = requiredBusinessTypes(businessType);
  if (required.length === 0) return true;

  const enabled = enabledBusinessTypes.map((v) => String(v).toUpperCase());
  return required.every((t) => enabled.includes(t.toUpperCase()));
}

function shape(r) {
  const businessType = str(r.BusinessType);
  const required = requiredBusinessTypes(businessType);
  return {
    featureKey: text(r.FeatureKey),
    featureName: text(r.FeatureName),
    categoryName: text(r.CategoryName),
    description: str(r.Description),
    defaultRoles: text(r.DefaultRoles),
    businessType,
    businessTypeName: required.length === 0
      ? '共通'
      : required.map((t) => Codes.BusinessTypeName(t)).join(' + '),
    parentOnly: bool(r.ParentOnly),
    displayOrder: int(r.DisplayOrder),
    isActive: bool(r.IsActive),
  };
}

function roles(feature) {
  return feature.defaultRoles.split(',').map((v) => v.trim()).filter(Boolean);
}

/** このロールに対する既定の表示可否。 */
export function isDefaultVisibleFor(feature, roleCode) {
  const want = String(roleCode ?? '').toUpperCase();
  return roles(feature).some((r) => r.toUpperCase() === want);
}

export class FeatureService {
  constructor(db, audit) {
    this.db = db;
    this.audit = audit;
  }

  /**
   * 有効な業態 (システム設定 BUSINESS_TYPES)。
   * 1 つの会社が物販・工事・製造を兼ねる前提で、複数を有効にできる。
   * 設定が空なら業態で絞らない。
   */
  async getEnabledBusinessTypes() {
    const value = await this.db.scalar(
      'SELECT ConfigValue FROM dbo.m_system_config WHERE ConfigKey = @Key;',
      { Key: Codes.CfgBusinessTypes });

    if (!value || !String(value).trim()) return [...ALL_BUSINESS_TYPES];

    return [...new Set(
      String(value).split(',').map((v) => v.trim().toUpperCase()).filter(Boolean))];
  }

  async setEnabledBusinessTypes(actor, businessTypes) {
    if (!actor.isAdmin) {
      throw new BusinessError('業態を変更できるのはシステム管理者だけです。');
    }

    const value = [...new Set(
      (businessTypes ?? []).map((v) => String(v).trim().toUpperCase()).filter(Boolean))].join(',');

    await this.db.execute(`
UPDATE dbo.m_system_config SET ConfigValue = @Value, UpdatedAt = SYSDATETIME()
WHERE ConfigKey = @Key;`, { Key: Codes.CfgBusinessTypes, Value: value });

    await this.audit.log(actor, 'BUSINESS_TYPES_CHANGED', 'CONFIG', Codes.CfgBusinessTypes, value);
    return value;
  }

  async listFeatures(activeOnly = true) {
    const rows = await this.db.query(`
SELECT FeatureKey, FeatureName, CategoryName, Description, DefaultRoles, BusinessType,
       ParentOnly, DisplayOrder, IsActive
FROM dbo.m_feature
WHERE (@ActiveOnly = 0 OR IsActive = 1)
ORDER BY DisplayOrder, FeatureKey;`, { ActiveOnly: activeOnly ? 1 : 0 });
    return rows.map(shape);
  }

  async getOverrides(userId) {
    const rows = await this.db.query(
      'SELECT FeatureKey, IsVisible FROM dbo.m_user_feature WHERE UserId = @Id;', { Id: userId });

    const map = new Map();
    for (const r of rows) map.set(text(r.FeatureKey), bool(r.IsVisible));
    return map;
  }

  /**
   * この利用者に出す機能キー。
   *
   * isParentCompany には、いま開いている会社が連結の頂点かどうかを渡す。
   * 連結決算などは子会社でログインしたときには出さない。
   */
  async getVisibleKeys(user, isParentCompany = true) {
    const [features, overrides, enabled] = await Promise.all([
      this.listFeatures(true),
      this.getOverrides(user.userId),
      this.getEnabledBusinessTypes(),
    ]);

    const enabledUpper = enabled.map((v) => v.toUpperCase());
    const visible = new Set();

    for (const f of features) {
      // 使っていない業態の機能は、利用者ごとの設定より先に落とす
      if (!isEnabledFor(f.businessType, enabledUpper)) continue;

      // 親会社だけの機能は、子会社では利用者の設定にかかわらず出さない
      if (f.parentOnly && !isParentCompany) continue;

      const ov = overrides.get(f.featureKey);
      const show = ov === undefined ? isDefaultVisibleFor(f, user.roleCode) : ov;
      if (show) visible.add(f.featureKey);
    }

    return visible;
  }

  /** メニューを分類ごとにまとめて返す。 */
  async getMenu(user, isParentCompany = true) {
    const [features, visible] = await Promise.all([
      this.listFeatures(true),
      this.getVisibleKeys(user, isParentCompany),
    ]);

    const groups = [];
    for (const f of features) {
      if (!visible.has(f.featureKey)) continue;

      let group = groups.find((g) => g.categoryName === f.categoryName);
      if (!group) {
        group = { categoryName: f.categoryName, items: [] };
        groups.push(group);
      }
      group.items.push({
        featureKey: f.featureKey,
        featureName: f.featureName,
        description: f.description,
        businessType: f.businessType,
        parentOnly: f.parentOnly,
      });
    }
    return groups;
  }

  /** 利用者ごとの設定画面用に、既定と個別設定を並べた一覧。 */
  async getVisibilityList(target) {
    const [features, overrides] = await Promise.all([
      this.listFeatures(false),
      this.getOverrides(target.userId),
    ]);

    return features.map((f) => ({
      ...f,
      defaultVisible: isDefaultVisibleFor(f, target.roleCode),
      override: overrides.has(f.featureKey) ? overrides.get(f.featureKey) : null,
    }));
  }

  /** 個別設定をまとめて保存する。override が null の項目は既定に戻す。 */
  async saveOverrides(actor, targetUserId, settings) {
    if (!actor.isAdmin && actor.userId !== targetUserId) {
      throw new BusinessError('他の利用者の機能表示設定を変更する権限がありません。');
    }

    await this.db.transaction(async (tx) => {
      for (const s of settings ?? []) {
        const key = String(s.featureKey ?? '').trim();
        if (!key) continue;

        if (s.visible === null || s.visible === undefined) {
          await tx.execute(
            'DELETE FROM dbo.m_user_feature WHERE UserId = @Id AND FeatureKey = @Key;',
            { Id: targetUserId, Key: key });
        } else {
          await tx.execute(`
MERGE dbo.m_user_feature WITH (HOLDLOCK) AS t
USING (SELECT @Id AS UserId, @Key AS FeatureKey) AS s
   ON t.UserId = s.UserId AND t.FeatureKey = s.FeatureKey
WHEN MATCHED THEN UPDATE SET IsVisible = @Visible
WHEN NOT MATCHED THEN INSERT (UserId, FeatureKey, IsVisible) VALUES (@Id, @Key, @Visible);`,
            { Id: targetUserId, Key: key, Visible: s.visible ? 1 : 0 });
        }
      }
    });

    await this.audit.log(actor, 'FEATURE_VISIBILITY_SAVED', 'USER', targetUserId);
  }
}
