/**
 * 監査ログ。C# 版の AuditService に対応する。
 *
 * 記録に失敗しても業務は止めない (ログのために取引を落とさない)。
 */

import { dateTime, int, intOrNull, str, text } from '../db/values.js';

/** NULL を渡す列は、ODBC が型を決められるよう空文字と分けて扱う。 */
function cut(s, max) {
  if (s === null || s === undefined) return null;
  const t = String(s);
  return t.length <= max ? t : t.slice(0, max);
}

export class AuditService {
  constructor(db) {
    this.db = db;
  }

  /** 利用者を伴う操作。 */
  async log(user, eventType, targetType = null, targetId = null, detail = null) {
    await this.#write(
      user?.userId ?? null, user?.loginId ?? null, eventType, targetType, targetId, detail);
  }

  /** ログイン前など、利用者が確定していない操作。 */
  async logAnonymous(loginId, eventType, detail = null) {
    await this.#write(null, loginId, eventType, null, null, detail);
  }

  async #write(userId, loginId, eventType, targetType, targetId, detail) {
    try {
      await this.db.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, @TargetType, @TargetId, @Detail);`, {
        UserId: userId === null || userId === undefined ? null : Math.trunc(Number(userId)),
        LoginId: cut(loginId, 60),
        EventType: cut(eventType, 60) ?? '',
        TargetType: cut(targetType, 60),
        TargetId: cut(targetId, 60),
        Detail: cut(detail, 2000),
      });
    } catch (e) {
      // ログが書けないこと自体は業務を止める理由にしない
      console.error('[監査ログ] 記録できませんでした :', e.message);
    }
  }

  /** 監査ログの検索。 */
  async search({ from = null, to = null, loginId = null, eventType = null, keyword = null, limit = 500 } = {}) {
    const max = Math.min(Math.max(Number(limit) || 500, 1), 5000);

    const rows = await this.db.query(`
SELECT TOP (${max}) LogId, LoggedAt, UserId, LoginId, EventType, TargetType, TargetId, Detail
FROM dbo.t_audit_log
WHERE (@From IS NULL OR LoggedAt >= @From)
  AND (@To IS NULL OR LoggedAt < DATEADD(DAY, 1, @To))
  AND (@LoginId IS NULL OR LoginId = @LoginId)
  AND (@EventType IS NULL OR EventType = @EventType)
  AND (@Keyword IS NULL OR Detail LIKE '%' + @Keyword + '%' OR TargetId LIKE '%' + @Keyword + '%')
ORDER BY LogId DESC;`, {
      From: from || null, To: to || null,
      LoginId: loginId || null, EventType: eventType || null, Keyword: keyword || null,
    });

    return rows.map((r) => ({
      logId: int(r.LogId),
      loggedAt: dateTime(r.LoggedAt),
      userId: intOrNull(r.UserId),
      loginId: text(r.LoginId),
      eventType: text(r.EventType),
      targetType: text(r.TargetType),
      targetId: text(r.TargetId),
      detail: text(r.Detail),
    }));
  }

  /** 記録されている操作の種類。検索の絞り込み用。 */
  async listEventTypes() {
    const rows = await this.db.query(
      'SELECT DISTINCT EventType FROM dbo.t_audit_log ORDER BY EventType;');
    return rows.map((r) => text(r.EventType));
  }
}
