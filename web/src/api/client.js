/**
 * サーバーとのやり取り。
 *
 * 認証は httpOnly の Cookie。ブラウザ側には利用者情報を持たせない。
 * サーバーが返すエラーは { error: "..." } の形で来るため、
 * ここで Error に変え、画面はその message をそのまま出せばよいようにする。
 */

export class ApiError extends Error {
  constructor(message, status, payload) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload ?? {};
  }

  /** ログインが切れている。 */
  get needsLogin() {
    return this.status === 401;
  }
}

async function request(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError('サーバーに接続できません。サーバーが起動しているか確認してください。', 0);
  }

  const text = await res.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { error: text.slice(0, 300) };
    }
  }

  if (!res.ok) {
    throw new ApiError(payload?.error ?? `処理に失敗しました (${res.status})`, res.status, payload);
  }
  return payload;
}

export const api = {
  get: (path) => request('GET', path),
  post: (path, body) => request('POST', path, body ?? {}),
  put: (path, body) => request('PUT', path, body ?? {}),
  del: (path) => request('DELETE', path),
};

/** クエリ文字列を組み立てる。空の項目は落とす。 */
export function qs(params) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v === null || v === undefined || v === '') continue;
    p.set(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}
