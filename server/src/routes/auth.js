/** ログイン・ログアウト・会社の切り替え。 */

import { Router } from 'express';
import * as sessions from '../lib/sessions.js';
import * as oidc from '../lib/oidc.js';
import { handler, requireLogin } from '../lib/http.js';
import { listCompanies, listSelectableCompanies, getCompany, getParent, controlConfig } from '../db/companies.js';
import { servicesFor } from '../services/context.js';
import { config } from '../config.js';
import { BusinessError } from '../lib/errors.js';

export const authRouter = Router();

/**
 * ログイン画面が最初に読む情報。
 * 会社の一覧はログイン前に要るため、ここだけは認証不要。
 */
authRouter.get('/bootstrap', handler(async (req, res) => {
  const companies = await listCompanies();
  const parent = companies.find((c) => c.isParent) ?? null;

  res.json({
    groupName: await controlConfig('GROUP_NAME', 'グループ'),
    companies: companies.map((c) => ({
      companyCode: c.companyCode,
      companyName: c.companyName,
      shortName: c.shortName,
      isParent: c.isParent,
    })),
    defaultCompanyCode:
      config.defaultCompanyCode || parent?.companyCode || companies[0]?.companyCode || '',
    entra: {
      enabled: isEntraReady(),
      // Entra ID を使う設定でも、逃げ道としてパスワードを残せるようにしておく
      allowPasswordLogin: !isEntraReady() || config.entraId.allowPasswordLogin,
    },
  });
}));

/** ログイン。会社を選んでから認証する (利用者マスタは会社ごとにある)。 */
authRouter.post('/login', handler(async (req, res) => {
  const { companyCode, loginId, password } = req.body ?? {};

  const company = await getCompany(String(companyCode ?? '').trim());
  if (!company || !company.isActive) {
    throw new BusinessError('会社を選んでください。');
  }

  if (isEntraReady() && !config.entraId.allowPasswordLogin) {
    throw new BusinessError(
      'この環境では Microsoft アカウントでのサインインだけを使えます。');
  }

  const services = servicesFor(company);
  const result = await services.auth.login(loginId, password);

  if (!result.success) {
    res.status(401).json({
      error: result.errorMessage,
      needsLink: !!result.needsLink,
    });
    return;
  }

  const sid = sessions.create({ user: result.user, company });
  res.cookie(sessions.COOKIE_NAME, sid, sessions.cookieOptions());

  res.json(await describeSession(result.user, company));
}));

/** いまのログイン状態。画面の再読み込み時に使う。 */
authRouter.get('/me', requireLogin, handler(async (req, res) => {
  const { user, company } = req.ctx;
  res.json(await describeSession(user, company));
}));

/** 会社の切り替え。ログインし直さずに別の会社を開く。 */
authRouter.post('/switch-company', requireLogin, handler(async (req, res) => {
  const { companyCode } = req.body ?? {};

  const company = await getCompany(String(companyCode ?? '').trim());
  if (!company || !company.isActive) {
    throw new BusinessError('会社を選んでください。');
  }

  // 利用者マスタは会社ごとにある。同じログイン ID がその会社にも居るか確かめる。
  const services = servicesFor(company);
  const user = await services.auth.reload(req.ctx.user.userId);

  const same = user && user.loginId === req.ctx.user.loginId;
  const byLoginId = same ? user : await findByLoginId(services, req.ctx.user.loginId);

  if (!byLoginId) {
    throw new BusinessError(
      `${company.companyName} には利用者 ${req.ctx.user.loginId} が登録されていません。\n` +
      'ログイン画面からこの会社を選んでログインし直してください。');
  }
  if (!byLoginId.isActive) {
    throw new BusinessError(`${company.companyName} では、このアカウントは無効になっています。`);
  }

  sessions.setCompany(req.ctx.sessionId, company);
  sessions.setUser(req.ctx.sessionId, byLoginId);

  await services.audit.log(byLoginId, 'COMPANY_SWITCHED', 'COMPANY', company.companyCode);

  res.json(await describeSession(byLoginId, company));
}));

/*============================================================
 * Entra ID (OpenID Connect)
 *
 *   /entra/start     サインイン画面へ送り出す
 *   /entra/callback  Entra ID から戻ってくる先
 *   /entra/link      紐づいていない人が、ログインIDとパスワードで結びつける
 *
 * 認可コードフローはブラウザのリダイレクトで進むため、
 * start と callback は JSON ではなくリダイレクトで応答する。
 *==========================================================*/

/**
 * サインインの途中経過。
 *
 * state をブラウザに持たせ、中身 (nonce・PKCE の検証子・会社) はサーバーに置く。
 * 短命なので Map で足りる。サーバーを再起動すると、やり直しになる。
 */
const pending = new Map();
const PENDING_MS = 5 * 60_000;

function rememberPending(value) {
  const key = oidc.newSecret();
  pending.set(key, { ...value, at: Date.now() });

  for (const [k, v] of pending) {
    if (Date.now() - v.at > PENDING_MS) pending.delete(k);
  }
  return key;
}

function takePending(key) {
  const k = String(key ?? '');
  const v = pending.get(k);
  pending.delete(k);

  if (!v || Date.now() - v.at > PENDING_MS) return null;
  return v;
}

/** 設定が揃っているか。揃うまでは画面にボタンを出さない。 */
function isEntraReady() {
  const e = config.entraId;
  return !!(e.enabled && e.tenantId && e.clientId && e.clientSecret);
}

/** リダイレクト URI。設定が空なら、要求の Host から組み立てる。 */
function redirectUriOf(req) {
  if (config.entraId.redirectUri) return config.entraId.redirectUri;
  return `${req.protocol}://${req.get('host')}/api/auth/entra/callback`;
}

/** ログイン画面へ戻す (エラーは画面で読める形で渡す)。 */
function backToLogin(res, params) {
  const q = new URLSearchParams(params).toString();
  res.redirect(`/?${q}`);
}

/** サインインを始める。ログイン画面のボタンからここへ来る。 */
authRouter.get('/entra/start', handler(async (req, res) => {
  if (!isEntraReady()) {
    return backToLogin(res, { entraError: 'Entra ID サインインは設定されていません。' });
  }

  const e = config.entraId;

  // 利用者マスタは会社ごとにあるため、誰と照合するかは会社が決まらないと決められない
  const companyCode = String(req.query.companyCode ?? '').trim();
  const company = (companyCode && await getCompany(companyCode)) || await getParent();

  if (!company || !company.isActive) {
    return backToLogin(res, { entraError: '会社を選んでからサインインしてください。' });
  }

  const nonce = oidc.newSecret();
  const codeVerifier = oidc.newSecret();
  const state = rememberPending({ nonce, codeVerifier, companyCode: company.companyCode });

  try {
    const d = await oidc.getDiscovery(e.tenantId);
    return res.redirect(oidc.buildAuthUrl(d, {
      clientId: e.clientId,
      redirectUri: redirectUriOf(req),
      state,
      nonce,
      codeVerifier,
      loginHint: String(req.query.loginHint ?? '').trim() || undefined,
    }));
  } catch (err) {
    return backToLogin(res, { entraError: err.message });
  }
}));

/** Entra ID から戻ってくる先。 */
authRouter.get('/entra/callback', handler(async (req, res) => {
  const e = config.entraId;
  const { code, state, error, error_description: description } = req.query;

  if (error) {
    return backToLogin(res, { entraError: String(description || error) });
  }
  if (!isEntraReady()) {
    return backToLogin(res, { entraError: 'Entra ID サインインは設定されていません。' });
  }

  const saved = takePending(state);
  if (!saved?.nonce) {
    return backToLogin(res, {
      entraError: 'サインインの受付が見つかりませんでした。もう一度お試しください。',
    });
  }

  const company = await getCompany(saved.companyCode);
  if (!company || !company.isActive) {
    return backToLogin(res, { entraError: '会社を選んでからサインインしてください。' });
  }

  let signIn;
  try {
    const d = await oidc.getDiscovery(e.tenantId);

    const idToken = await oidc.exchangeCode(d, {
      clientId: e.clientId,
      clientSecret: e.clientSecret,
      redirectUri: redirectUriOf(req),
      code: String(code ?? ''),
      codeVerifier: saved.codeVerifier,
    });

    signIn = await oidc.verifyIdToken(d, idToken, {
      clientId: e.clientId,
      tenantId: e.tenantId,
      nonce: saved.nonce,
    });
  } catch (err) {
    return backToLogin(res, { entraError: err.message });
  }

  const services = servicesFor(company);
  const result = await services.auth.loginWithEntra(signIn, e.autoLinkByEmail);

  if (!result.success) {
    if (!result.needsLink) {
      return backToLogin(res, { entraError: result.errorMessage });
    }

    // 紐づけ画面へ。oid はサーバーに預けたままにして、ブラウザには渡さない
    const ticket = rememberPending({ signIn, companyCode: company.companyCode });

    return backToLogin(res, {
      entraLink: ticket,
      entraUpn: signIn.userPrincipalName,
      entraCompany: company.companyCode,
    });
  }

  const sid = sessions.create({ user: result.user, company });
  res.cookie(sessions.COOKIE_NAME, sid, sessions.cookieOptions());
  return res.redirect('/');
}));

/**
 * 紐づけ。
 * Entra ID でサインインした本人が、ログインIDとパスワードを示して既存の利用者に結びつける。
 * パスワードを検証してから紐づけるため、他人のアカウントは奪えない。
 */
authRouter.post('/entra/link', handler(async (req, res) => {
  const { ticket, loginId, password } = req.body ?? {};

  const saved = takePending(ticket);
  if (!saved?.signIn) {
    throw new BusinessError('サインインの受付が見つかりませんでした。もう一度サインインしてください。');
  }

  const company = await getCompany(saved.companyCode);
  if (!company || !company.isActive) throw new BusinessError('会社を選んでください。');

  const services = servicesFor(company);
  const result = await services.auth.linkAndLogin(loginId, password, saved.signIn);

  if (!result.success) {
    // 入力し直せるよう、受付はもう一度預け直す
    const again = rememberPending({ signIn: saved.signIn, companyCode: saved.companyCode });
    res.status(401).json({ error: result.errorMessage, ticket: again });
    return;
  }

  const sid = sessions.create({ user: result.user, company });
  res.cookie(sessions.COOKIE_NAME, sid, sessions.cookieOptions());
  res.json(await describeSession(result.user, company));
}));

authRouter.post('/logout', handler(async (req, res) => {
  const session = sessions.get(req.cookies?.[sessions.COOKIE_NAME]);
  if (session) {
    try {
      await servicesFor(session.company).auth.logout(session.user);
    } catch {
      /* 記録できなくてもログアウトは通す */
    }
    sessions.destroy(session.id);
  }
  res.clearCookie(sessions.COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
}));

/** パスワードの変更。 */
authRouter.post('/change-password', requireLogin, handler(async (req, res) => {
  const { currentPassword, newPassword } = req.body ?? {};
  const message = await req.ctx.auth.changePassword(req.ctx.user, currentPassword, newPassword);
  if (message) throw new BusinessError(message);
  res.json({ ok: true });
}));

async function findByLoginId(services, loginId) {
  const row = await services.db.first(`
SELECT u.UserId, u.LoginId, u.UserName, u.RoleCode, u.DeptCode, d.DeptName, u.Email,
       u.EntraObjectId, u.BankCode, u.BranchCode, u.BankAccountType, u.BankAccountNo,
       u.BankAccountKana, u.IsActive
FROM dbo.m_user u
INNER JOIN dbo.m_department d ON d.DeptCode = u.DeptCode
WHERE u.LoginId = @Id;`, { Id: loginId });

  if (!row) return null;
  const { shapeUser } = await import('../services/auth.js');
  return shapeUser(row);
}

/** 画面が必要とする「いまの状態」をまとめる。 */
async function describeSession(user, company) {
  const services = servicesFor(company);
  const [menu, companies, parent] = await Promise.all([
    services.features.getMenu(user, company.isParent),
    listSelectableCompanies(user.loginId),
    getParent(),
  ]);

  return {
    user: {
      userId: user.userId,
      loginId: user.loginId,
      userName: user.userName,
      roleCode: user.roleCode,
      roleName: user.roleName,
      deptCode: user.deptCode,
      deptName: user.deptName,
      isAccountingStaff: user.isAccountingStaff,
      isAdmin: user.isAdmin,
      hasEntraLink: user.hasEntraLink,
    },
    company: {
      companyCode: company.companyCode,
      companyName: company.companyName,
      shortName: company.shortName,
      isParent: company.isParent,
      fiscalMonth: company.fiscalMonth,
    },
    companies: companies.map((c) => ({
      companyCode: c.companyCode,
      companyName: c.companyName,
      shortName: c.shortName,
      isParent: c.isParent,
    })),
    parentCompanyCode: parent?.companyCode ?? null,
    menu,
  };
}
