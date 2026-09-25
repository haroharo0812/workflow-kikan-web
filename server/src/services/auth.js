/**
 * 認証。C# 版の AuthService / PasswordHasher に対応する。
 *
 * パスワードのハッシュは C# 版とまったく同じ方式 (PBKDF2-HMAC-SHA256 /
 * ソルト 16 バイト / 鍵長 32 バイト / 反復 100,000 回) にしてあるため、
 * 既存のデータベースの利用者でそのままログインできる。
 */

import { pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';
import { bool, buf, dateTime, int, str, text } from '../db/values.js';
import * as Codes from '../lib/codes.js';

const ITERATIONS = 100_000;
const SALT_SIZE = 16;
const KEY_SIZE = 32;

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

/*================================================================
 * パスワード
 *==============================================================*/

export function derive(password, salt) {
  return pbkdf2Sync(Buffer.from(password ?? '', 'utf8'), salt, ITERATIONS, KEY_SIZE, 'sha256');
}

export function createPassword(password) {
  const salt = randomBytes(SALT_SIZE);
  return { hash: derive(password, salt), salt };
}

export function verifyPassword(password, expectedHash, salt) {
  if (!expectedHash || !salt) return false;
  const actual = derive(password, salt);
  if (actual.length !== expectedHash.length) return false;
  return timingSafeEqual(actual, expectedHash);
}

/** パスワードの強度。問題がなければ null。 */
export function validateStrength(password) {
  if (!password) return 'パスワードを入力してください。';
  if (password.length < 8) return 'パスワードは8文字以上にしてください。';
  if (password.length > 128) return 'パスワードは128文字以内にしてください。';

  const kinds =
    (/[A-Z]/.test(password) ? 1 : 0) +
    (/[a-z]/.test(password) ? 1 : 0) +
    (/[0-9]/.test(password) ? 1 : 0) +
    (/[^A-Za-z0-9]/.test(password) ? 1 : 0);

  return kinds < 3
    ? '英大文字・英小文字・数字・記号のうち3種類以上を含めてください。'
    : null;
}

/*================================================================
 * 利用者
 *==============================================================*/

const USER_COLUMNS = `
u.UserId, u.LoginId, u.UserName, u.RoleCode, u.DeptCode, d.DeptName, u.Email,
u.EntraObjectId, u.BankCode, u.BranchCode, u.BankAccountType, u.BankAccountNo,
u.BankAccountKana, u.IsActive`;

export function shapeUser(r) {
  const roleCode = text(r.RoleCode) || Codes.RoleEmployee;
  return {
    userId: int(r.UserId),
    loginId: text(r.LoginId),
    userName: text(r.UserName),
    roleCode,
    roleName: Codes.RoleName(roleCode),
    deptCode: text(r.DeptCode),
    deptName: str(r.DeptName),
    email: str(r.Email),
    entraObjectId: str(r.EntraObjectId),
    bankCode: str(r.BankCode),
    branchCode: str(r.BranchCode),
    bankAccountType: str(r.BankAccountType),
    bankAccountNo: str(r.BankAccountNo),
    bankAccountKana: str(r.BankAccountKana),
    isActive: bool(r.IsActive),
    hasEntraLink: !!str(r.EntraObjectId),
    isAccountingStaff: roleCode === Codes.RoleAccounting || roleCode === Codes.RoleAdmin,
    isAdmin: roleCode === Codes.RoleAdmin,
  };
}

export class AuthService {
  constructor(db, audit) {
    this.db = db;
    this.audit = audit;
  }

  async #findUser(where, params) {
    const row = await this.db.first(`
SELECT ${USER_COLUMNS}
FROM dbo.m_user u
INNER JOIN dbo.m_department d ON d.DeptCode = u.DeptCode
WHERE ${where};`, params);
    return row ? shapeUser(row) : null;
  }

  /** ログイン ID とパスワードで認証する。 */
  async login(loginId, password) {
    const id = String(loginId ?? '').trim();
    if (!id) return fail('ログインIDを入力してください。');

    const row = await this.db.first(`
SELECT u.UserId, u.LoginId, u.UserName, u.PasswordHash, u.PasswordSalt, u.RoleCode,
       u.DeptCode, d.DeptName, u.Email, u.EntraObjectId, u.BankCode, u.BranchCode,
       u.BankAccountType, u.BankAccountNo, u.BankAccountKana, u.IsActive,
       u.FailedLoginCount, u.LockedUntil
FROM dbo.m_user u
INNER JOIN dbo.m_department d ON d.DeptCode = u.DeptCode
WHERE u.LoginId = @LoginId;`, { LoginId: id });

    // 利用者が居ない場合も、居る場合と同じだけ時間をかけ、同じ文言を返す
    if (!row) {
      derive(password ?? '', Buffer.alloc(SALT_SIZE));
      await this.audit.logAnonymous(id, 'LOGIN_FAILED', '利用者が存在しません');
      return fail('ログインIDまたはパスワードが正しくありません。');
    }

    const user = shapeUser(row);

    if (!user.isActive) {
      await this.audit.logAnonymous(id, 'LOGIN_FAILED', '無効な利用者');
      return fail('このアカウントは無効です。システム管理者に連絡してください。');
    }

    const lockedUntil = dateTime(row.LockedUntil);
    if (lockedUntil && new Date(lockedUntil.replace(' ', 'T')) > new Date()) {
      await this.audit.logAnonymous(id, 'LOGIN_LOCKED', `ロック中 (解除 ${lockedUntil})`);
      return fail(
        '連続してログインに失敗したため、アカウントがロックされています。\n' +
        `${lockedUntil} 以降に再試行してください。`);
    }

    const ok = verifyPassword(password ?? '', buf(row.PasswordHash), buf(row.PasswordSalt));
    if (!ok) {
      const failed = int(row.FailedLoginCount) + 1;
      const lockUntil = failed >= MAX_FAILED
        ? new Date(Date.now() + LOCK_MINUTES * 60_000)
        : null;

      await this.db.execute(
        'UPDATE dbo.m_user SET FailedLoginCount = @F, LockedUntil = @L WHERE UserId = @Id;',
        { F: failed, L: lockUntil, Id: user.userId });

      await this.audit.logAnonymous(id, 'LOGIN_FAILED', `パスワード不一致 (${failed}回目)`);

      return lockUntil === null
        ? fail('ログインIDまたはパスワードが正しくありません。\n' +
               `(あと ${MAX_FAILED - failed} 回失敗するとロックされます)`)
        : fail(`連続して${MAX_FAILED}回失敗したため、アカウントを${LOCK_MINUTES}分間ロックしました。`);
    }

    await this.db.execute(
      'UPDATE dbo.m_user SET FailedLoginCount = 0, LockedUntil = NULL WHERE UserId = @Id;',
      { Id: user.userId });

    await this.audit.log(user, 'LOGIN', 'USER', user.userId);
    return { success: true, user };
  }

  async logout(user) {
    await this.audit.log(user, 'LOGOUT', 'USER', user.userId);
  }

  /** ログイン中の利用者を読み直す (権限や所属が変わっている場合に備える)。 */
  async reload(userId) {
    return this.#findUser('u.UserId = @Id', { Id: userId });
  }

  /*--- Entra ID ---*/

  /**
   * Entra ID でサインインした利用者を、本システムの利用者に突き合わせる。
   * パスワードは検証しないため、連続失敗によるロックの対象外。
   */
  async loginWithEntra(signIn, autoLinkByEmail = true) {
    const objectId = String(signIn?.objectId ?? '').trim();
    if (!objectId) return fail('Entra ID から利用者を識別できませんでした。');

    const upn = String(signIn?.userPrincipalName ?? '').trim();

    let user = await this.#findUser('u.EntraObjectId = @Key', { Key: objectId });
    let linked = false;

    if (!user && autoLinkByEmail && upn) {
      user = await this.#findUser('u.Email = @Key AND u.EntraObjectId IS NULL', { Key: upn });
      linked = !!user;
    }

    if (!user) {
      await this.audit.logAnonymous(upn, 'LOGIN_FAILED', 'Entra ID : 対応する利用者が登録されていません');
      return {
        success: false,
        needsLink: true,
        errorMessage:
          `サインインした ${upn} に対応する利用者が登録されていません。\n` +
          'ログインIDとパスワードを入れると、既存の利用者に紐づけられます。',
      };
    }

    if (!user.isActive) {
      await this.audit.logAnonymous(upn, 'LOGIN_FAILED', 'Entra ID : 無効な利用者');
      return fail('このアカウントは無効です。システム管理者に連絡してください。');
    }

    if (linked) {
      await this.db.execute('UPDATE dbo.m_user SET EntraObjectId = @Oid WHERE UserId = @Id;',
        { Oid: objectId, Id: user.userId });
      await this.audit.log(user, 'ENTRA_LINKED', 'USER', user.userId, `UPN ${upn} を紐づけ`);
    }

    await this.db.execute(
      'UPDATE dbo.m_user SET FailedLoginCount = 0, LockedUntil = NULL WHERE UserId = @Id;',
      { Id: user.userId });

    await this.audit.log(user, 'LOGIN_ENTRA', 'USER', user.userId, upn);
    return { success: true, user };
  }

  /**
   * Entra ID でサインインした本人が、ログインIDとパスワードを示して
   * 既存の利用者に自分のアカウントを紐づける。
   * パスワードを検証してから紐づけるため、他人のアカウントは奪えない。
   */
  async linkAndLogin(loginId, password, signIn) {
    const objectId = String(signIn?.objectId ?? '').trim();
    if (!objectId) return fail('Entra ID から利用者を識別できませんでした。');

    const result = await this.login(loginId, password);
    if (!result.success) return result;

    const user = result.user;
    const upn = String(signIn?.userPrincipalName ?? '').trim();

    const owner = await this.db.scalar(
      'SELECT LoginId FROM dbo.m_user WHERE EntraObjectId = @Oid AND UserId <> @Id;',
      { Oid: objectId, Id: user.userId });

    if (owner) {
      await this.audit.logAnonymous(upn, 'ENTRA_LINK_FAILED', `既に ${owner} に紐づいています`);
      return fail(
        `このアカウントは既に利用者 ${owner} に紐づいています。\n` +
        'システム管理者に確認してください。');
    }

    await this.db.execute(`
UPDATE dbo.m_user
SET EntraObjectId = @Oid,
    Email = CASE WHEN @Upn = N'' THEN Email ELSE @Upn END
WHERE UserId = @Id;`, { Oid: objectId, Upn: upn, Id: user.userId });

    await this.audit.log(user, 'ENTRA_LINKED', 'USER', user.userId, `本人操作で ${upn} を紐づけ`);
    return { success: true, user: { ...user, entraObjectId: objectId, hasEntraLink: true } };
  }

  /** 管理者による紐づけ / 解除。 */
  async setEntraObjectId(admin, targetUserId, objectId) {
    if (!admin.isAdmin) {
      return 'Entra ID の紐づけを変更する権限がありません。';
    }

    const value = objectId && String(objectId).trim() ? String(objectId).trim() : null;

    if (value) {
      const dup = await this.db.scalar(
        'SELECT UserName FROM dbo.m_user WHERE EntraObjectId = @Oid AND UserId <> @Id;',
        { Oid: value, Id: targetUserId });
      if (dup) return `このオブジェクト ID は既に ${dup} に紐づいています。`;
    }

    await this.db.execute('UPDATE dbo.m_user SET EntraObjectId = @Oid WHERE UserId = @Id;',
      { Oid: value, Id: targetUserId });

    await this.audit.log(admin, value ? 'ENTRA_LINKED' : 'ENTRA_UNLINKED',
      'USER', targetUserId, value ?? '');
    return null;
  }

  /*--- パスワードの変更 ---*/

  /** 本人によるパスワード変更。成功時は null、失敗時はメッセージ。 */
  async changePassword(user, currentPassword, newPassword) {
    const strength = validateStrength(newPassword);
    if (strength) return strength;

    if (currentPassword === newPassword) {
      return '現在のパスワードと異なるものを設定してください。';
    }

    const row = await this.db.first(
      'SELECT PasswordHash, PasswordSalt FROM dbo.m_user WHERE UserId = @Id;',
      { Id: user.userId });

    if (!row) return '利用者が見つかりません。';

    if (!verifyPassword(currentPassword, buf(row.PasswordHash), buf(row.PasswordSalt))) {
      await this.audit.log(user, 'PASSWORD_CHANGE_FAILED', 'USER', user.userId);
      return '現在のパスワードが正しくありません。';
    }

    const { hash, salt } = createPassword(newPassword);
    await this.db.execute(
      'UPDATE dbo.m_user SET PasswordHash = @H, PasswordSalt = @S WHERE UserId = @Id;',
      { H: hash, S: salt, Id: user.userId });

    await this.audit.log(user, 'PASSWORD_CHANGED', 'USER', user.userId);
    return null;
  }

  /** 管理者によるパスワード初期化。 */
  async resetPassword(admin, targetUserId, newPassword) {
    if (!admin.isAdmin) return '権限がありません。';

    const strength = validateStrength(newPassword);
    if (strength) return strength;

    const { hash, salt } = createPassword(newPassword);
    const n = await this.db.execute(`
UPDATE dbo.m_user
SET PasswordHash = @H, PasswordSalt = @S, FailedLoginCount = 0, LockedUntil = NULL
WHERE UserId = @Id;`, { H: hash, S: salt, Id: targetUserId });

    if (!n) return '対象の利用者が見つかりません。';

    await this.audit.log(admin, 'PASSWORD_RESET', 'USER', targetUserId);
    return null;
  }

  /** ロックの解除。 */
  async unlock(admin, targetUserId) {
    await this.db.execute(
      'UPDATE dbo.m_user SET FailedLoginCount = 0, LockedUntil = NULL WHERE UserId = @Id;',
      { Id: targetUserId });
    await this.audit.log(admin, 'ACCOUNT_UNLOCKED', 'USER', targetUserId);
  }
}

function fail(message) {
  return { success: false, needsLink: false, errorMessage: message };
}
