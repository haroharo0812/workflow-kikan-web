/**
 * ログイン状態の保持。
 *
 * ブラウザには推測できない ID だけを httpOnly の Cookie で渡し、
 * 中身はサーバー側に持つ。ブラウザ側に利用者 ID やロールを持たせない
 * (持たせると書き換えられるため)。
 *
 * サーバーを再起動するとログインし直しになる。
 * 業務データは SQL Server にあるため、失われるのはログイン状態だけ。
 */

import { randomBytes } from 'node:crypto';
import { config } from '../config.js';

const store = new Map();
const LIFETIME_MS = Math.max(5, Number(config.sessionMinutes) || 480) * 60_000;

export const COOKIE_NAME = 'wfk_sid';

/** 新しいログイン状態を作る。 */
export function create({ user, company }) {
  const id = randomBytes(32).toString('base64url');
  store.set(id, {
    id,
    user,
    company,
    createdAt: Date.now(),
    touchedAt: Date.now(),
  });
  sweep();
  return id;
}

/** Cookie の値から取り出す。期限切れなら null。 */
export function get(id) {
  if (!id) return null;
  const s = store.get(id);
  if (!s) return null;

  if (Date.now() - s.touchedAt > LIFETIME_MS) {
    store.delete(id);
    return null;
  }

  s.touchedAt = Date.now();
  return s;
}

/** 会社を切り替える。ログインし直さずに別の会社を開くときに使う。 */
export function setCompany(id, company) {
  const s = store.get(id);
  if (s) s.company = company;
}

/** 利用者の情報を入れ直す (権限や所属が変わったとき)。 */
export function setUser(id, user) {
  const s = store.get(id);
  if (s) s.user = user;
}

export function destroy(id) {
  if (id) store.delete(id);
}

/** 期限切れを片付ける。 */
function sweep() {
  const limit = Date.now() - LIFETIME_MS;
  for (const [id, s] of store) {
    if (s.touchedAt < limit) store.delete(id);
  }
}

/**
 * Cookie に付ける属性。
 *
 * sameSite は lax にする。Entra ID からの復帰は GET の画面遷移なので lax で送られる
 * (response_mode を form_post にすると POST で戻るため送られない)。
 */
export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: LIFETIME_MS,
    // https で公開するときは、Cookie を https に限る
    secure: !!config.trustProxy,
  };
}

/** いま保持しているログイン状態の数。監視用。 */
export function count() {
  return store.size;
}
