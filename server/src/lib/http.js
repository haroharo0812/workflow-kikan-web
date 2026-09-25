/**
 * ルートを書くための共通部品。
 */

import * as sessions from './sessions.js';
import { servicesFor } from '../services/context.js';
import { getCompany } from '../db/companies.js';
import { BusinessError } from './errors.js';

/**
 * async のハンドラを Express に渡せる形にする。
 * 投げた例外は最後のエラーハンドラへ送る (握りつぶさない)。
 */
export function handler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/** ログインしていることを求める。req.ctx に利用者・会社・サービスを載せる。 */
export const requireLogin = handler(async (req, res, next) => {
  const session = sessions.get(req.cookies?.[sessions.COOKIE_NAME]);
  if (!session) {
    res.status(401).json({ error: 'ログインしてください。', needsLogin: true });
    return;
  }

  // 会社の定義は変わりうるので毎回読み直す
  const company = (await getCompany(session.company.companyCode)) ?? session.company;

  req.session = session;
  req.ctx = {
    sessionId: session.id,
    user: session.user,
    company,
    ...servicesFor(company),
  };
  next();
});

/** 経理または管理者であることを求める。 */
export const requireAccounting = handler(async (req, res, next) => {
  if (!req.ctx?.user?.isAccountingStaff) {
    throw new BusinessError('この操作は経理または管理者だけが行えます。', 403);
  }
  next();
});

/** 管理者であることを求める。 */
export const requireAdmin = handler(async (req, res, next) => {
  if (!req.ctx?.user?.isAdmin) {
    throw new BusinessError('この操作はシステム管理者だけが行えます。', 403);
  }
  next();
});

/** 親会社で開いていることを求める (連結決算など)。 */
export const requireParentCompany = handler(async (req, res, next) => {
  if (!req.ctx?.company?.isParent) {
    throw new BusinessError('この機能は親会社を選んでログインしたときだけ使えます。', 403);
  }
  next();
});

/** クエリ文字列から数値。無ければ既定値。 */
export function qNum(req, name, fallback = null) {
  const v = req.query?.[name];
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** クエリ文字列から文字列。空なら null。 */
export function qStr(req, name, fallback = null) {
  const v = req.query?.[name];
  if (v === undefined || v === null || v === '') return fallback;
  return String(v);
}

/** クエリ文字列から真偽値。 */
export function qBool(req, name, fallback = false) {
  const v = req.query?.[name];
  if (v === undefined || v === null || v === '') return fallback;
  return v === '1' || v === 'true' || v === true;
}
