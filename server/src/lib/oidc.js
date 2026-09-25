/**
 * OpenID Connect (Microsoft Entra ID)。
 *
 * 認可コードフロー + PKCE で、サインインした本人の識別情報だけを受け取る。
 * Microsoft Graph は呼ばないため、要求するスコープは openid profile email だけで、
 * アクセストークンは使わない (受け取っても捨てる)。
 *
 * 追加の部品は使わない。fetch と node:crypto だけで書いてある。
 *
 * 利用者の突き合わせは services/auth.js の loginWithEntra が行う。
 * ここは「Entra ID が本人だと言っていること」を確かめるところまでを受け持つ。
 */

import { createHash, createPublicKey, createVerify, randomBytes, timingSafeEqual } from 'node:crypto';

/** 要求するスコープ。これ以上は要らない (Graph を呼ばないため)。 */
const SCOPE = 'openid profile email';

/** 署名方式は RS256 だけ許す。"none" や HS256 への差し替えを防ぐ。 */
const ALLOWED_ALG = 'RS256';

/** 時計のずれを許す幅 (秒)。 */
const CLOCK_SKEW = 300;

/**
 * 発見ドキュメントと署名鍵は頻繁には変わらないので、取ってきたら持っておく。
 * テナントごとに分けて持つ (テナントを変えて起動し直したときに混ざらないように)。
 */
const discoveryCache = new Map();
const jwksCache = new Map();

/** 推測できない値を作る (state / nonce / PKCE の検証子に使う)。 */
export function newSecret() {
  return randomBytes(32).toString('base64url');
}

/*============================================================
 * 1. 発見ドキュメント
 *==========================================================*/

/** エンドポイントの一覧を取ってくる。 */
export async function getDiscovery(tenantId, { refresh = false } = {}) {
  if (!refresh && discoveryCache.has(tenantId)) return discoveryCache.get(tenantId);

  const url = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}`
    + '/v2.0/.well-known/openid-configuration';

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(
      `Entra ID の設定を読めませんでした (${res.status})。テナント ID を確認してください。`);
  }

  const d = await res.json();
  for (const key of ['authorization_endpoint', 'token_endpoint', 'jwks_uri', 'issuer']) {
    if (!d[key]) throw new Error(`Entra ID の設定に ${key} がありません。`);
  }

  discoveryCache.set(tenantId, d);
  return d;
}

/*============================================================
 * 2. 認可 URL
 *==========================================================*/

/**
 * サインイン画面へ送る URL を組み立てる。
 *
 * state   : 戻ってきた要求が自分が始めたものかを確かめる (CSRF 対策)
 * nonce   : 受け取った ID トークンがこの要求に対するものかを確かめる (再生攻撃の対策)
 * PKCE    : 認可コードを横取りされても、検証子が無ければトークンに換えられない
 */
export function buildAuthUrl(discovery, { clientId, redirectUri, state, nonce, codeVerifier, loginHint }) {
  const challenge = createHash('sha256').update(codeVerifier).digest('base64url');

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    // form_post にすると POST で戻るため、SameSite=Lax の Cookie が送られない
    response_mode: 'query',
    scope: SCOPE,
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });

  if (loginHint) params.set('login_hint', loginHint);

  return `${discovery.authorization_endpoint}?${params}`;
}

/*============================================================
 * 3. 認可コードを ID トークンに換える
 *==========================================================*/

export async function exchangeCode(discovery, {
  clientId, clientSecret, redirectUri, code, codeVerifier,
}) {
  const res = await fetch(discovery.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
      scope: SCOPE,
    }),
  });

  let body;
  try {
    body = await res.json();
  } catch {
    throw new Error(`トークンを取得できませんでした (${res.status})。`);
  }

  if (!res.ok) {
    // error_description は原因が具体的に書かれているので、そのまま見せる
    throw new Error(body.error_description || body.error || `トークンを取得できませんでした (${res.status})。`);
  }
  if (!body.id_token) throw new Error('ID トークンが返りませんでした。');

  return body.id_token;
}

/*============================================================
 * 4. ID トークンの検証
 *==========================================================*/

/**
 * ID トークンを検証して、サインインした本人を取り出す。
 *
 * 署名・発行者・テナント・宛先・期限・nonce をすべて確かめる。
 * どれか 1 つでも省くと、他人が作ったトークンを通してしまう。
 */
export async function verifyIdToken(discovery, idToken, { clientId, tenantId, nonce }) {
  const parts = String(idToken ?? '').split('.');
  if (parts.length !== 3) throw new Error('ID トークンの形式が正しくありません。');

  const [h, p, s] = parts;

  let header;
  let claims;
  try {
    header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  } catch {
    throw new Error('ID トークンを読めませんでした。');
  }

  if (header.alg !== ALLOWED_ALG) {
    throw new Error(`ID トークンの署名方式が想定と違います : ${header.alg}`);
  }

  const key = await findKey(discovery, header.kid);
  const ok = createVerify('RSA-SHA256')
    .update(`${h}.${p}`)
    .verify(key, Buffer.from(s, 'base64url'));

  if (!ok) throw new Error('ID トークンの署名が正しくありません。');

  /*--- 中身を確かめる ---*/
  const now = Math.floor(Date.now() / 1000);

  // 発行者は、そのトークンが名乗るテナントから組み立てて突き合わせる。
  // 先に tid を確かめているので、別テナントの発行者は通らない。
  if (!sameTenant(claims.tid, tenantId, discovery)) {
    throw new Error('別のテナントのアカウントではサインインできません。');
  }

  const expectedIssuer = String(discovery.issuer).replace('{tenantid}', claims.tid);
  if (claims.iss !== expectedIssuer) {
    throw new Error('ID トークンの発行者が想定と違います。');
  }

  if (!equals(claims.aud, clientId)) {
    throw new Error('ID トークンの宛先がこのアプリではありません。');
  }

  if (!Number.isFinite(claims.exp) || claims.exp <= now - CLOCK_SKEW) {
    throw new Error('ID トークンの期限が切れています。サインインし直してください。');
  }

  if (Number.isFinite(claims.nbf) && claims.nbf > now + CLOCK_SKEW) {
    throw new Error('ID トークンがまだ有効ではありません。');
  }

  if (!equals(claims.nonce, nonce)) {
    throw new Error('サインインの照合に失敗しました。もう一度お試しください。');
  }

  if (!claims.oid) {
    throw new Error('Entra ID から利用者を識別できませんでした (oid がありません)。');
  }

  return {
    /* oid はテナント内で不変。アプリ登録を作り直しても変わらないため、これを鍵にする */
    objectId: String(claims.oid),
    /* preferred_username は変わりうる。表示と初回の自動紐づけにだけ使う */
    userPrincipalName: String(claims.preferred_username || claims.upn || claims.email || ''),
    displayName: claims.name ? String(claims.name) : null,
    tenantId: String(claims.tid),
  };
}

/**
 * 署名鍵の一覧を取ってくる。
 * 試験ではネットワークへ出さずに済むよう、差し替えられるようにしてある。
 */
async function defaultFetchJwks(uri) {
  const res = await fetch(uri);
  if (!res.ok) throw new Error(`署名鍵を取得できませんでした (${res.status})。`);
  return res.json();
}

let fetchJwks = defaultFetchJwks;

/** kid に対応する公開鍵。見つからなければ鍵を取り直して、もう一度だけ探す。 */
async function findKey(discovery, kid) {
  let jwk = pickKey(jwksCache.get(discovery.jwks_uri), kid);

  if (!jwk) {
    // 署名鍵は入れ替わる。持っている一覧が古いだけのことがあるので取り直す
    const jwks = await fetchJwks(discovery.jwks_uri);
    jwksCache.set(discovery.jwks_uri, jwks);
    jwk = pickKey(jwks, kid);
  }

  if (!jwk) throw new Error('ID トークンの署名鍵が見つかりません。');

  return createPublicKey({ key: jwk, format: 'jwk' });
}

function pickKey(jwks, kid) {
  return (jwks?.keys ?? []).find((k) => k.kid === kid && k.kty === 'RSA') ?? null;
}

/** テナントの一致。共通エンドポイント (common) を使う設定なら、どのテナントでも通す。 */
function sameTenant(claimed, configured, discovery) {
  if (!claimed) return false;
  if (!configured) return true;

  const c = String(configured).toLowerCase();
  if (c === 'common' || c === 'organizations' || c === 'consumers') return true;

  // テナント ID ではなく独自ドメインを設定している場合は、
  // 発見ドキュメントが返した発行者の GUID と突き合わせる
  const fromIssuer = /login\.microsoftonline\.com\/([0-9a-f-]{36})\//i.exec(discovery.issuer ?? '');
  if (fromIssuer) return String(claimed).toLowerCase() === fromIssuer[1].toLowerCase();

  return String(claimed).toLowerCase() === c;
}

/** 長さの違いで中身を推測されないように比べる。 */
function equals(a, b) {
  const x = Buffer.from(String(a ?? ''), 'utf8');
  const y = Buffer.from(String(b ?? ''), 'utf8');
  if (x.length !== y.length || x.length === 0) return false;
  return timingSafeEqual(x, y);
}

/*============================================================
 * サインアウト
 *==========================================================*/

/** Entra ID 側のサインアウトへ送る URL。アプリだけ切るなら使わない。 */
export function buildLogoutUrl(discovery, { redirectTo }) {
  if (!discovery.end_session_endpoint) return null;

  const params = new URLSearchParams();
  if (redirectTo) params.set('post_logout_redirect_uri', redirectTo);

  const query = params.toString();
  return query ? `${discovery.end_session_endpoint}?${query}` : discovery.end_session_endpoint;
}

/*============================================================
 * 試験のための入口
 *==========================================================*/

/** 持っている発見ドキュメントと署名鍵を捨てる。 */
export function clearCache() {
  discoveryCache.clear();
  jwksCache.clear();
}

/** 署名鍵の取得を差し替える。null を渡すと元に戻る。 */
export function setJwksFetcher(fn) {
  fetchJwks = fn ?? defaultFetchJwks;
}

export { SCOPE };
