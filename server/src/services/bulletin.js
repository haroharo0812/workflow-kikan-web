/**
 * 掲示板。C# 版の BulletinService に対応する。
 *
 * 掲示ごとに宛先 (全社 / 部門 / ロール / 個人) を複数持たせ、
 * そのいずれかに当てはまる利用者にだけ届くようにする。
 * 誰が読んだかを記録し、規程の周知などでは既読率を確認できる。
 */

import { bool, buf, dateOnly, dateTime, int, intOrNull, str, text, today } from '../db/values.js';
import * as Codes from '../lib/codes.js';
import { BusinessError } from '../lib/errors.js';

/**
 * 利用者がこの掲示の宛先に含まれるかを判定する条件。
 * 全社 / 自分の部門 / 自分のロール / 自分あて のいずれかに当たれば真。
 */
const TARGET_CONDITION = `
EXISTS (
    SELECT 1 FROM dbo.t_bulletin_target t
    WHERE t.BulletinId = b.BulletinId
      AND (t.TargetType = N'ALL'
        OR (t.TargetType = N'DEPT' AND t.TargetKey = @Dept)
        OR (t.TargetType = N'ROLE' AND t.TargetKey = @Role)
        OR (t.TargetType = N'USER' AND t.TargetKey = CONVERT(NVARCHAR(20), @UserId)))
)`;

/*
 * NVARCHAR(MAX) の列 (Body) は、必ず SELECT の最後に置く。
 * ODBC は長い列を読んだ後に前の列へ戻れず、
 * 「記述子のインデックスが無効です」になるため。
 */
const SELECT = `
SELECT b.BulletinId, b.Title, b.Category, b.Importance, b.PublishFrom, b.PublishTo,
       b.IsPinned, b.RequiresAck, b.Status, b.PublishedAt, b.PublishedByUserId,
       b.CreatedAt, b.CreatedByUserId, cu.UserName AS CreatedByName,
       b.UpdatedAt, b.UpdatedByUserId, b.RowVer,
       CASE WHEN r.UserId IS NULL THEN 0 ELSE 1 END AS IsRead,
       (SELECT COUNT(*) FROM dbo.t_bulletin_read x WHERE x.BulletinId = b.BulletinId) AS ReadCount,
       b.Body
FROM dbo.t_bulletin b
INNER JOIN dbo.m_user cu ON cu.UserId = b.CreatedByUserId
LEFT JOIN dbo.t_bulletin_read r ON r.BulletinId = b.BulletinId AND r.UserId = @UserId`;

function shape(r) {
  const status = text(r.Status);
  const category = text(r.Category);
  const importance = text(r.Importance);

  return {
    bulletinId: int(r.BulletinId),
    title: text(r.Title),
    body: text(r.Body),
    category,
    categoryName: Codes.BoardCategoryName(category),
    importance,
    importanceName: Codes.ImportanceName(importance),
    publishFrom: dateOnly(r.PublishFrom),
    publishTo: dateOnly(r.PublishTo),
    isPinned: bool(r.IsPinned),
    requiresAck: bool(r.RequiresAck),
    status,
    statusName: Codes.BoardStatusName(status),
    isPublished: status === Codes.BoardPublished,
    isClosed: status === Codes.BoardClosed,
    publishedAt: dateTime(r.PublishedAt),
    publishedByUserId: intOrNull(r.PublishedByUserId),
    createdAt: dateTime(r.CreatedAt),
    createdByUserId: int(r.CreatedByUserId),
    createdByName: str(r.CreatedByName),
    updatedAt: dateTime(r.UpdatedAt),
    updatedByUserId: int(r.UpdatedByUserId),
    rowVer: buf(r.RowVer),
    isRead: int(r.IsRead) === 1,
    readCount: int(r.ReadCount),
    targets: [],
    targetUserCount: 0,
  };
}

export class BulletinService {
  constructor(db, audit) {
    this.db = db;
    this.audit = audit;
  }

  /*============================================================
   * 参照
   *==========================================================*/

  /** 利用者に見せる掲示の一覧。 */
  async search(user, f = {}) {
    const rows = await this.db.query(`${SELECT}
WHERE (@MineOnly = 0 OR ${TARGET_CONDITION})
  AND (@Status IS NULL OR b.Status = @Status)
  AND (@Category IS NULL OR b.Category = @Category)
  AND (@Importance IS NULL OR b.Importance = @Importance)
  AND (@UnreadOnly = 0 OR r.UserId IS NULL)
  AND (@IncludeExpired = 1 OR b.PublishTo IS NULL OR b.PublishTo >= CAST(SYSDATETIME() AS DATE))
  AND (@Keyword IS NULL OR b.Title LIKE @Keyword OR b.Body LIKE @Keyword)
ORDER BY b.IsPinned DESC,
         CASE b.Importance WHEN N'URGENT' THEN 0 WHEN N'HIGH' THEN 1 ELSE 2 END,
         b.PublishFrom DESC, b.BulletinId DESC;`, {
      UserId: user.userId, Dept: user.deptCode, Role: user.roleCode,
      MineOnly: f.mineOnly ? 1 : 0,
      Status: f.status || null,
      Category: f.category || null,
      Importance: f.importance || null,
      UnreadOnly: f.unreadOnly ? 1 : 0,
      IncludeExpired: f.includeExpired ? 1 : 0,
      Keyword: f.keyword ? `%${String(f.keyword).trim()}%` : null,
    });

    const list = rows.map(shape);
    for (const b of list) b.targets = await this.listTargets(b.bulletinId);
    return list;
  }

  async get(user, bulletinId) {
    const row = await this.db.first(`${SELECT} WHERE b.BulletinId = @Id;`,
      { UserId: user.userId, Id: bulletinId });

    if (!row) return null;

    const b = shape(row);
    b.targets = await this.listTargets(bulletinId);
    b.targetUserCount = await this.countTargetUsers(b.targets);
    return b;
  }

  async listTargets(bulletinId) {
    const rows = await this.db.query(`
SELECT t.BulletinTargetId, t.BulletinId, t.TargetType, t.TargetKey,
       CASE t.TargetType
            WHEN N'DEPT' THEN (SELECT DeptName FROM dbo.m_department WHERE DeptCode = t.TargetKey)
            WHEN N'USER' THEN (SELECT UserName FROM dbo.m_user WHERE UserId = TRY_CONVERT(INT, t.TargetKey))
            ELSE NULL
       END AS TargetName
FROM dbo.t_bulletin_target t
WHERE t.BulletinId = @Id
ORDER BY CASE t.TargetType WHEN N'ALL' THEN 0 WHEN N'DEPT' THEN 1 WHEN N'ROLE' THEN 2 ELSE 3 END,
         t.TargetKey;`, { Id: bulletinId });

    return rows.map((r) => {
      const targetType = text(r.TargetType);
      const targetKey = str(r.TargetKey);

      // ロールはマスタを持たないので、コードから名前を引く
      const targetName = targetType === Codes.TargetRole && targetKey
        ? Codes.RoleName(targetKey) : str(r.TargetName);

      return {
        bulletinTargetId: int(r.BulletinTargetId),
        bulletinId: int(r.BulletinId),
        targetType,
        targetTypeName: Codes.TargetTypeName(targetType),
        targetKey,
        targetName,
      };
    });
  }

  /** 未読の件数 (ダッシュボードの表示に使う)。 */
  async countUnread(user) {
    return int(await this.db.scalar(`
SELECT COUNT(*)
FROM dbo.t_bulletin b
LEFT JOIN dbo.t_bulletin_read r ON r.BulletinId = b.BulletinId AND r.UserId = @UserId
WHERE b.Status = N'PUBLISHED'
  AND b.PublishFrom <= CAST(SYSDATETIME() AS DATE)
  AND (b.PublishTo IS NULL OR b.PublishTo >= CAST(SYSDATETIME() AS DATE))
  AND r.UserId IS NULL
  AND ${TARGET_CONDITION};`,
      { UserId: user.userId, Dept: user.deptCode, Role: user.roleCode }));
  }

  /** 宛先に含まれる利用者の数。既読率の分母に使う。 */
  async countTargetUsers(targets) {
    if (targets.length === 0) return 0;

    if (targets.some((t) => t.targetType === Codes.TargetAll)) {
      return int(await this.db.scalar('SELECT COUNT(*) FROM dbo.m_user WHERE IsActive = 1;'));
    }

    const { depts, roles, users } = splitTargets(targets);

    const all = await this.db.query(
      'SELECT UserId, DeptCode, RoleCode FROM dbo.m_user WHERE IsActive = 1;');

    return all.filter((u) => depts.has(text(u.DeptCode).toUpperCase())
      || roles.has(text(u.RoleCode).toUpperCase())
      || users.has(int(u.UserId))).length;
  }

  /*============================================================
   * 登録・更新
   *==========================================================*/

  validate(b) {
    const issues = [];
    const err = (target, message) => issues.push({ isError: true, target, message });
    const warn = (target, message) => issues.push({ isError: false, target, message });

    const targets = b.targets ?? [];

    if (!String(b.title ?? '').trim()) err('件名', '件名を入力してください。');
    if (!String(b.body ?? '').trim()) err('本文', '本文を入力してください。');
    if (targets.length === 0) err('宛先', '宛先を 1 つ以上指定してください (全社も選べます)。');

    if (b.publishTo && b.publishFrom && b.publishTo < b.publishFrom) {
      err('掲載期間', '掲載終了日は開始日以降にしてください。');
    }

    if (targets.some((t) => t.targetType === Codes.TargetAll) && targets.length > 1) {
      warn('宛先', '全社が含まれているため、他の宛先は効果がありません。');
    }

    if (b.importance === Codes.ImpUrgent && !b.isPinned) {
      warn('重要度', '緊急の掲示です。先頭に固定することを検討してください。');
    }

    return issues;
  }

  async save(actor, b) {
    requirePermission(actor);

    const errors = this.validate(b).filter((i) => i.isError);
    if (errors.length > 0) {
      throw new BusinessError(errors.map((e) => `[${e.target}] ${e.message}`).join('\n'));
    }

    const bulletinId = await this.db.transaction(async (tx) => {
      const ps = {
        Title: String(b.title).trim(), Body: String(b.body).trim(),
        Category: b.category || Codes.BoardNotice,
        Importance: b.importance || Codes.ImpNormal,
        From: b.publishFrom || today(), To: b.publishTo || null,
        Pinned: b.isPinned ? 1 : 0, Ack: b.requiresAck ? 1 : 0, User: actor.userId,
      };

      let id = int(b.bulletinId);

      if (!id) {
        id = int(await tx.scalar(`
INSERT INTO dbo.t_bulletin
 (Title, Body, Category, Importance, PublishFrom, PublishTo, IsPinned, RequiresAck,
  Status, CreatedByUserId, UpdatedByUserId)
OUTPUT INSERTED.BulletinId
VALUES (@Title, @Body, @Category, @Importance, @From, @To, @Pinned, @Ack,
        @Status, @User, @User);`, { ...ps, Status: Codes.BoardDraft }));

        await auditTx(tx, actor, 'BULLETIN_CREATED', id, ps.Title);
      } else {
        const cur = await tx.first(
          'SELECT Status, RowVer FROM dbo.t_bulletin WITH (UPDLOCK) WHERE BulletinId = @Id;',
          { Id: id });

        if (!cur) throw new BusinessError('対象の掲示が見つかりません。');
        if (text(cur.Status) === Codes.BoardClosed) {
          throw new BusinessError('掲載を終了した掲示は編集できません。');
        }
        if (b.rowVer && !sameRowVer(cur.RowVer, b.rowVer)) {
          throw new BusinessError('他の利用者がこの掲示を更新しました。画面を再表示してからやり直してください。');
        }

        await tx.execute(`
UPDATE dbo.t_bulletin
SET Title = @Title, Body = @Body, Category = @Category, Importance = @Importance,
    PublishFrom = @From, PublishTo = @To, IsPinned = @Pinned, RequiresAck = @Ack,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE BulletinId = @Id;`, { ...ps, Id: id });

        await tx.execute('DELETE FROM dbo.t_bulletin_target WHERE BulletinId = @Id;', { Id: id });
        await auditTx(tx, actor, 'BULLETIN_UPDATED', id, ps.Title);
      }

      for (const t of b.targets) {
        await tx.execute(`
INSERT INTO dbo.t_bulletin_target (BulletinId, TargetType, TargetKey)
VALUES (@Id, @Type, @Key);`, {
          Id: id, Type: t.targetType,
          Key: t.targetType === Codes.TargetAll ? null : String(t.targetKey ?? ''),
        });
      }

      return id;
    });

    return this.get(actor, bulletinId);
  }

  /** 掲示を公開する。 */
  async publish(actor, bulletinId) {
    requirePermission(actor);

    await this.db.transaction(async (tx) => {
      const b = await loadForUpdate(tx, bulletinId);
      if (b.status === Codes.BoardPublished) {
        throw new BusinessError('この掲示は既に掲載中です。');
      }

      const targets = int(await tx.scalar(
        'SELECT COUNT(*) FROM dbo.t_bulletin_target WHERE BulletinId = @Id;', { Id: bulletinId }));

      if (targets === 0) throw new BusinessError('宛先のない掲示は公開できません。');

      await tx.execute(`
UPDATE dbo.t_bulletin
SET Status = @Status, PublishedAt = SYSDATETIME(), PublishedByUserId = @User,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE BulletinId = @Id;`,
        { Id: bulletinId, Status: Codes.BoardPublished, User: actor.userId });

      await auditTx(tx, actor, 'BULLETIN_PUBLISHED', bulletinId, b.title);
    });

    return this.get(actor, bulletinId);
  }

  /** 掲載を終了する (データは残す)。 */
  async close(actor, bulletinId) {
    requirePermission(actor);

    await this.db.transaction(async (tx) => {
      const b = await loadForUpdate(tx, bulletinId);
      if (b.status === Codes.BoardClosed) {
        throw new BusinessError('この掲示は既に掲載終了です。');
      }

      await tx.execute(`
UPDATE dbo.t_bulletin SET Status = @Status, UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE BulletinId = @Id;`,
        { Id: bulletinId, Status: Codes.BoardClosed, User: actor.userId });

      await auditTx(tx, actor, 'BULLETIN_CLOSED', bulletinId, b.title);
    });

    return this.get(actor, bulletinId);
  }

  /** 下書きに戻す。 */
  async unpublish(actor, bulletinId) {
    requirePermission(actor);

    const n = await this.db.execute(`
UPDATE dbo.t_bulletin
SET Status = @Status, PublishedAt = NULL, PublishedByUserId = NULL,
    UpdatedAt = SYSDATETIME(), UpdatedByUserId = @User
WHERE BulletinId = @Id;`,
      { Id: bulletinId, Status: Codes.BoardDraft, User: actor.userId });

    if (n === 0) throw new BusinessError('対象の掲示が見つかりません。');

    await this.audit.log(actor, 'BULLETIN_UNPUBLISHED', 'BULLETIN', String(bulletinId), null);
    return this.get(actor, bulletinId);
  }

  async delete(actor, bulletinId) {
    requirePermission(actor);

    await this.db.transaction(async (tx) => {
      const b = await loadForUpdate(tx, bulletinId);

      await tx.execute('DELETE FROM dbo.t_bulletin WHERE BulletinId = @Id;', { Id: bulletinId });
      await auditTx(tx, actor, 'BULLETIN_DELETED', bulletinId, b.title);
    });
  }

  /*============================================================
   * 既読
   *==========================================================*/

  /** 既読にする。二重に登録しても 1 件のまま。 */
  async markRead(user, bulletinId) {
    await this.db.execute(`
MERGE dbo.t_bulletin_read WITH (HOLDLOCK) AS t
USING (SELECT @Id AS BulletinId, @User AS UserId) AS s
    ON t.BulletinId = s.BulletinId AND t.UserId = s.UserId
WHEN NOT MATCHED THEN
    INSERT (BulletinId, UserId) VALUES (@Id, @User);`,
      { Id: bulletinId, User: user.userId });
  }

  /** 既読者の一覧 (既読の確認を求める掲示で使う)。 */
  async listReaders(bulletinId) {
    const rows = await this.db.query(`
SELECT u.UserName, d.DeptName, r.ReadAt
FROM dbo.t_bulletin_read r
INNER JOIN dbo.m_user u ON u.UserId = r.UserId
INNER JOIN dbo.m_department d ON d.DeptCode = u.DeptCode
WHERE r.BulletinId = @Id
ORDER BY r.ReadAt DESC;`, { Id: bulletinId });

    return rows.map((r) => ({
      userName: text(r.UserName), deptName: text(r.DeptName), readAt: dateTime(r.ReadAt),
    }));
  }

  /** まだ読んでいない人 (宛先に含まれる人のうち)。 */
  async listUnreadUsers(bulletinId) {
    const targets = await this.listTargets(bulletinId);
    if (targets.length === 0) return [];

    const isAll = targets.some((t) => t.targetType === Codes.TargetAll);
    const { depts, roles, users } = splitTargets(targets);

    const rows = await this.db.query(`
SELECT u.UserId, u.UserName, d.DeptName, u.DeptCode, u.RoleCode
FROM dbo.m_user u
INNER JOIN dbo.m_department d ON d.DeptCode = u.DeptCode
WHERE u.IsActive = 1
  AND NOT EXISTS (SELECT 1 FROM dbo.t_bulletin_read r
                  WHERE r.BulletinId = @Id AND r.UserId = u.UserId)
ORDER BY d.DisplayOrder, u.UserName;`, { Id: bulletinId });

    return rows
      .filter((u) => isAll
        || depts.has(text(u.DeptCode).toUpperCase())
        || roles.has(text(u.RoleCode).toUpperCase())
        || users.has(int(u.UserId)))
      .map((u) => ({ userName: text(u.UserName), deptName: text(u.DeptName) }));
  }

  /** 新規作成用の掲示 (既定値入り)。 */
  createNew() {
    return {
      bulletinId: 0,
      title: '',
      body: '',
      category: Codes.BoardNotice,
      categoryName: Codes.BoardCategoryName(Codes.BoardNotice),
      importance: Codes.ImpNormal,
      importanceName: Codes.ImportanceName(Codes.ImpNormal),
      publishFrom: today(),
      publishTo: null,
      isPinned: false,
      requiresAck: false,
      status: Codes.BoardDraft,
      statusName: Codes.BoardStatusName(Codes.BoardDraft),
      isPublished: false,
      isClosed: false,
      rowVer: null,
      isRead: false,
      readCount: 0,
      targets: [{
        targetType: Codes.TargetAll,
        targetTypeName: Codes.TargetTypeName(Codes.TargetAll),
        targetKey: null,
        targetName: null,
      }],
      targetUserCount: 0,
    };
  }
}

/*============================================================
 * 共通
 *==========================================================*/

/** 宛先を種類ごとに分けて、突き合わせやすい形にする。 */
function splitTargets(targets) {
  const depts = new Set();
  const roles = new Set();
  const users = new Set();

  for (const t of targets) {
    const key = String(t.targetKey ?? '');
    if (t.targetType === Codes.TargetDept) depts.add(key.toUpperCase());
    else if (t.targetType === Codes.TargetRole) roles.add(key.toUpperCase());
    else if (t.targetType === Codes.TargetUser) {
      const id = Number(key);
      if (id > 0) users.add(id);
    }
  }

  return { depts, roles, users };
}

async function loadForUpdate(tx, bulletinId) {
  const row = await tx.first(
    'SELECT BulletinId, Title, Status FROM dbo.t_bulletin WITH (UPDLOCK) WHERE BulletinId = @Id;',
    { Id: bulletinId });

  if (!row) throw new BusinessError('対象の掲示が見つかりません。');
  return { bulletinId: int(row.BulletinId), title: text(row.Title), status: text(row.Status) };
}

/** 掲示を作れるのは部門長以上。一般社員は閲覧のみ。 */
export function requirePermission(actor) {
  if (canEditBulletin(actor)) return;
  throw new BusinessError('掲示を登録・変更できるのは、部門長・役員・経理・システム管理者だけです。');
}

export function canEditBulletin(actor) {
  return actor.isAccountingStaff
    || [Codes.RoleManager, Codes.RoleExecutive].includes(actor.roleCode);
}

async function auditTx(tx, actor, eventType, bulletinId, detail) {
  await tx.execute(`
INSERT INTO dbo.t_audit_log (UserId, LoginId, EventType, TargetType, TargetId, Detail)
VALUES (@UserId, @LoginId, @EventType, N'BULLETIN', @TargetId, @Detail);`, {
    UserId: actor.userId, LoginId: actor.loginId, EventType: eventType,
    TargetId: String(bulletinId), Detail: detail ? String(detail).slice(0, 2000) : null,
  });
}

/**
 * 行のバージョン (RowVer) が読み込んだときと同じか。
 * C# 版・Java 版と同じく不具合を修正: 以前は Buffer どうしを !== で比べていたため常に「違う」になり、
 * 既存のデータを画面から保存すると必ず「他の利用者が…更新しました」で止まっていた。
 * 画面から戻ってくる値は JSON にした Buffer ({ type: 'Buffer', data: [...] })・base64 文字列・Buffer のどれでもよい。
 */
function sameRowVer(current, given) {
  const a = buf(current);
  let b = null;
  if (Buffer.isBuffer(given)) b = given;
  else if (typeof given === 'string') b = Buffer.from(given, 'base64');
  else if (given && Array.isArray(given.data)) b = Buffer.from(given.data);
  else if (Array.isArray(given)) b = Buffer.from(given);
  else if (given) b = buf(given);
  return !!a && !!b && a.equals(b);
}
