/**
 * OpenID Connect (Entra ID) の検証。
 *
 * ID トークンの検証はここを 1 か所でも緩めると、他人が作ったトークンを
 * 通してしまう。実際に RSA の鍵を作ってトークンに署名し、
 * 「正しいものは通り、少しでも違えば弾く」ことを確かめる。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createSign, generateKeyPairSync } from 'node:crypto';

import {
  buildAuthUrl, clearCache, newSecret, setJwksFetcher, verifyIdToken,
} from '../server/src/lib/oidc.js';

const TENANT = '11111111-2222-3333-4444-555555555555';
const CLIENT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const KID = 'test-key-1';
const NONCE = 'nonce-for-this-request';

/** 発見ドキュメントの、検証で使うところだけ。 */
const DISCOVERY = {
  authorization_endpoint: `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize`,
  token_endpoint: `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`,
  jwks_uri: `https://login.microsoftonline.com/${TENANT}/discovery/v2.0/keys`,
  issuer: `https://login.microsoftonline.com/${TENANT}/v2.0`,
  end_session_endpoint: `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/logout`,
};

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

/** 別人が用意した鍵 (すり替えを試すのに使う)。 */
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });

/** 公開鍵の一覧の形にする。 */
function jwksOf(...keys) {
  return { keys: keys.map(({ key, kid }) => ({ ...key.export({ format: 'jwk' }), kid, kty: 'RSA' })) };
}

/** Entra ID の鍵の取得を差し替える (ネットワークへは出ない)。 */
let fetchCount = 0;

function useKeys(...pages) {
  clearCache();
  fetchCount = 0;

  // 呼ばれるたびに次の一覧を返す。最後の一覧はそれ以降も返し続ける
  setJwksFetcher(async () => {
    const page = pages[Math.min(fetchCount, pages.length - 1)];
    fetchCount++;
    return page;
  });
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

/** ID トークンを作る。既定は「正しいもの」で、渡した分だけ差し替える。 */
function makeToken({ claims = {}, header = {}, signWith = privateKey } = {}) {
  const now = Math.floor(Date.now() / 1000);

  const h = b64({ alg: 'RS256', typ: 'JWT', kid: KID, ...header });
  const p = b64({
    iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
    aud: CLIENT,
    tid: TENANT,
    oid: '99999999-8888-7777-6666-555555555555',
    preferred_username: 'yamada@example.onmicrosoft.com',
    name: '山田 一郎',
    nonce: NONCE,
    iat: now,
    nbf: now,
    exp: now + 3600,
    ...claims,
  });

  const signature = createSign('RSA-SHA256').update(`${h}.${p}`).sign(signWith, 'base64url');
  return `${h}.${p}.${signature}`;
}

const verify = (token, over = {}) =>
  verifyIdToken(DISCOVERY, token, { clientId: CLIENT, tenantId: TENANT, nonce: NONCE, ...over });

test.beforeEach(() => useKeys(jwksOf({ key: publicKey, kid: KID })));
test.after(() => { clearCache(); setJwksFetcher(null); });

/*============================================================
 * 認可 URL
 *==========================================================*/

test('認可 URL に state・nonce・PKCE が入る', () => {
  const url = new URL(buildAuthUrl(DISCOVERY, {
    clientId: CLIENT,
    redirectUri: 'http://localhost:5180/api/auth/entra/callback',
    state: 'S', nonce: 'N', codeVerifier: 'V',
  }));

  const q = url.searchParams;
  assert.equal(q.get('client_id'), CLIENT);
  assert.equal(q.get('response_type'), 'code');
  assert.equal(q.get('state'), 'S');
  assert.equal(q.get('nonce'), 'N');
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.ok(q.get('code_challenge'));
  // 送るのは検証子そのものではなく、その SHA-256。
  // 検証子を送ってしまうと PKCE の意味がなくなる
  assert.equal(
    q.get('code_challenge'),
    createHash('sha256').update('V').digest('base64url'));
  assert.equal([...q.values()].includes('V'), false);
});

test('復帰は GET にする (form_post だと Cookie が送られない)', () => {
  const url = new URL(buildAuthUrl(DISCOVERY, {
    clientId: CLIENT, redirectUri: 'http://x/cb', state: 'S', nonce: 'N', codeVerifier: 'V',
  }));
  assert.equal(url.searchParams.get('response_mode'), 'query');
});

test('要求するスコープは openid profile email だけ (Graph は呼ばない)', () => {
  const url = new URL(buildAuthUrl(DISCOVERY, {
    clientId: CLIENT, redirectUri: 'http://x/cb', state: 'S', nonce: 'N', codeVerifier: 'V',
  }));
  assert.equal(url.searchParams.get('scope'), 'openid profile email');
});

test('state と nonce は毎回違う値になる', () => {
  const values = new Set(Array.from({ length: 50 }, () => newSecret()));
  assert.equal(values.size, 50);
  assert.ok(newSecret().length >= 40);
});

/*============================================================
 * ID トークン : 正しいもの
 *==========================================================*/

test('正しい ID トークンから、識別に使う値を取り出す', async () => {
  const r = await verify(makeToken());

  assert.equal(r.objectId, '99999999-8888-7777-6666-555555555555');
  assert.equal(r.userPrincipalName, 'yamada@example.onmicrosoft.com');
  assert.equal(r.displayName, '山田 一郎');
  assert.equal(r.tenantId, TENANT);
});

test('preferred_username が無ければ upn・email の順に見る', async () => {
  const a = await verify(makeToken({
    claims: { preferred_username: undefined, upn: 'a@example.com' },
  }));
  assert.equal(a.userPrincipalName, 'a@example.com');

  const b = await verify(makeToken({
    claims: { preferred_username: undefined, upn: undefined, email: 'b@example.com' },
  }));
  assert.equal(b.userPrincipalName, 'b@example.com');
});

test('署名鍵が入れ替わったら、取り直して検証できる', async () => {
  const fresh = generateKeyPairSync('rsa', { modulusLength: 2048 });

  // 1 回目は古い一覧、2 回目から新しい一覧が返る
  useKeys(
    jwksOf({ key: publicKey, kid: KID }),
    jwksOf({ key: fresh.publicKey, kid: 'rotated' }));

  // まず古い鍵で 1 回通し、手元に古い一覧を持たせる
  await verify(makeToken());
  assert.equal(fetchCount, 1);

  // 入れ替わった鍵で署名されたトークンが来ても、取り直して通る
  const r = await verify(makeToken({ header: { kid: 'rotated' }, signWith: fresh.privateKey }));

  assert.equal(r.tenantId, TENANT);
  assert.equal(fetchCount, 2, '手元の一覧に無ければ取り直す');
});

test('一度取った鍵は持ち続け、毎回は取りに行かない', async () => {
  useKeys(jwksOf({ key: publicKey, kid: KID }));

  await verify(makeToken());
  await verify(makeToken());
  await verify(makeToken());

  assert.equal(fetchCount, 1);
});

/*============================================================
 * ID トークン : 弾くべきもの
 *==========================================================*/

test('署名が別の鍵なら弾く', async () => {
  await assert.rejects(
    verify(makeToken({ signWith: other.privateKey })), /署名が正しくありません/);
});

test('本文を書き換えたら弾く', async () => {
  const [h, , s] = makeToken().split('.');
  const tampered = b64({ oid: 'attacker', aud: CLIENT, tid: TENANT, nonce: NONCE });

  await assert.rejects(verify(`${h}.${tampered}.${s}`), /署名が正しくありません/);
});

test('alg を none にしたトークンは弾く', async () => {
  const now = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'none', typ: 'JWT', kid: KID });
  const p = b64({ aud: CLIENT, tid: TENANT, oid: 'x', nonce: NONCE, exp: now + 3600 });

  await assert.rejects(verify(`${h}.${p}.`), /署名方式が想定と違います/);
});

test('alg を HS256 に差し替えたトークンは弾く', async () => {
  await assert.rejects(
    verify(makeToken({ header: { alg: 'HS256' } })), /署名方式が想定と違います/);
});

test('別のテナントのアカウントは弾く', async () => {
  const foreign = '00000000-0000-0000-0000-000000000000';
  await assert.rejects(
    verify(makeToken({
      claims: { tid: foreign, iss: `https://login.microsoftonline.com/${foreign}/v2.0` },
    })),
    /別のテナント/);
});

test('発行者が違えば弾く', async () => {
  await assert.rejects(
    verify(makeToken({ claims: { iss: 'https://evil.example.com/v2.0' } })), /発行者/);
});

test('宛先が別のアプリなら弾く', async () => {
  await assert.rejects(
    verify(makeToken({ claims: { aud: 'another-app-id' } })), /宛先/);
});

test('期限が切れていれば弾く', async () => {
  const now = Math.floor(Date.now() / 1000);
  await assert.rejects(
    verify(makeToken({ claims: { exp: now - 3600 } })), /期限が切れています/);
});

test('まだ有効になっていないトークンは弾く', async () => {
  const now = Math.floor(Date.now() / 1000);
  await assert.rejects(
    verify(makeToken({ claims: { nbf: now + 3600 } })), /まだ有効ではありません/);
});

test('nonce が違えば弾く (別の要求への応答を使い回せない)', async () => {
  await assert.rejects(
    verify(makeToken({ claims: { nonce: 'another-request' } })), /照合に失敗/);
  await assert.rejects(
    verify(makeToken({ claims: { nonce: undefined } })), /照合に失敗/);
});

test('oid が無ければ利用者を識別できないので弾く', async () => {
  await assert.rejects(
    verify(makeToken({ claims: { oid: undefined } })), /識別できませんでした/);
});

test('形が JWT でないものは弾く', async () => {
  for (const bad of ['', 'abc', 'a.b', 'a.b.c.d', null, undefined]) {
    await assert.rejects(verify(bad), /形式が正しくありません/);
  }
});

test('取り直しても署名鍵が見つからなければ弾く', async () => {
  useKeys({ keys: [] });

  await assert.rejects(
    verify(makeToken({ header: { kid: 'unknown-key' } })), /署名鍵/);
});
