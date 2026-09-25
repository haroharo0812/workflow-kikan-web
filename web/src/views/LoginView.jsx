/**
 * ログイン画面。
 *
 * 会社を選んでから認証する。利用者マスタは会社ごとにあるため、
 * 会社を決めないと誰を照合すればよいか決まらない。
 *
 * Entra ID (Microsoft アカウント) でのサインインも、設定してあれば使える。
 * こちらはブラウザのリダイレクトで進むため、ボタンは画面遷移にする。
 * Entra ID から戻ったときの結果は、URL のクエリで受け取る。
 */

import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { ErrorText, Loading, NoteBox } from '../components/ui.jsx';

/** Entra ID から戻ったときのクエリを読み、URL からは消す。 */
function readEntraResult() {
  const q = new URLSearchParams(window.location.search);

  const result = {
    error: q.get('entraError') ?? '',
    linkTicket: q.get('entraLink') ?? '',
    upn: q.get('entraUpn') ?? '',
    companyCode: q.get('entraCompany') ?? '',
  };

  if (result.error || result.linkTicket) {
    // 再読み込みで同じ状態に戻らないよう、履歴から消しておく
    window.history.replaceState({}, '', window.location.pathname);
  }
  return result;
}

/**
 * 読み取りは 1 回だけにする。
 * URL を消す副作用があるため、描画のたびに呼ぶと 2 回目は空になり、
 * せっかくのエラー内容が消えてしまう (StrictMode では描画が 2 回走る)。
 */
const entraResult = readEntraResult();

export default function LoginView() {
  const { login } = useSession();

  const [boot, setBoot] = useState(null);
  const [companyCode, setCompanyCode] = useState('');
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Entra ID から戻ってきた結果 (読み取りは画面を開いたときの 1 回だけ)
  const entra = entraResult;
  const [linkTicket, setLinkTicket] = useState(entra.linkTicket);

  useEffect(() => {
    if (entra.error) setError(entra.error);

    api.get('/api/auth/bootstrap')
      .then((b) => {
        setBoot(b);
        setCompanyCode(
          entra.companyCode || b.defaultCompanyCode || b.companies[0]?.companyCode || '');
      })
      .catch((e) => setError(e.message));
  }, [entra.error, entra.companyCode]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (linkTicket) {
        // Entra ID のアカウントを、既存の利用者に紐づけてからログインする
        await api.post('/api/auth/entra/link', { ticket: linkTicket, loginId, password });
        window.location.href = '/';
        return;
      }
      await login(companyCode, loginId, password);
    } catch (err) {
      setError(err.message);
      setPassword('');
      // 紐づけの受付は 1 回で使い切るため、やり直し用の受付を受け取る
      if (linkTicket && err.payload?.ticket) setLinkTicket(err.payload.ticket);
      else if (linkTicket) setLinkTicket('');
    } finally {
      setBusy(false);
    }
  };

  const entraReady = !!boot?.entra?.enabled;
  const passwordAllowed = boot?.entra?.allowPasswordLogin !== false;

  return (
    <div className="login-page">
      <div className="login-left">
        <div className="rule" />
        <h1>ワークフロー型<br />基幹システム</h1>
        <div className="en">Workflow-driven Core Business System</div>
        <div className="en">申請 → 承認 → 購買・販売 → 会計</div>
        {boot?.groupName && (
          <div className="en" style={{ marginTop: 20 }}>{boot.groupName}</div>
        )}
      </div>

      <div className="login-right">
        {!boot && !error ? <Loading /> : (
          <form className="login-form" onSubmit={submit}>
            <h2>{linkTicket ? 'アカウントの紐づけ' : 'ログイン'}</h2>

            {linkTicket && (
              <NoteBox title="はじめてのサインインです">
                {entra.upn ? `${entra.upn} に` : 'このアカウントに'}
                対応する利用者がまだ登録されていません。
                いつものログインIDとパスワードを入れると、その利用者に紐づきます。
                次回からは Microsoft アカウントだけで入れます。
              </NoteBox>
            )}

            <div className="field">
              <label htmlFor="company">会社</label>
              <select
                id="company"
                value={companyCode}
                onChange={(e) => setCompanyCode(e.target.value)}
                disabled={busy || !boot || !!linkTicket}
              >
                {(boot?.companies ?? []).map((c) => (
                  <option key={c.companyCode} value={c.companyCode}>
                    {c.companyName}{c.isParent ? '（親会社）' : ''}
                  </option>
                ))}
              </select>
            </div>

            {(passwordAllowed || linkTicket) && (
              <>
                <div className="field">
                  <label htmlFor="loginId">ログインID</label>
                  <input
                    id="loginId"
                    value={loginId}
                    onChange={(e) => setLoginId(e.target.value)}
                    autoComplete="username"
                    autoFocus
                    disabled={busy}
                  />
                </div>

                <div className="field">
                  <label htmlFor="password">パスワード</label>
                  <input
                    id="password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    disabled={busy}
                  />
                </div>
              </>
            )}

            <ErrorText>{error}</ErrorText>

            {(passwordAllowed || linkTicket) && (
              <button type="submit" className="btn primary" disabled={busy || !boot}>
                {busy
                  ? (linkTicket ? '紐づけています ...' : 'ログインしています ...')
                  : (linkTicket ? '紐づけてログイン' : 'ログイン')}
              </button>
            )}

            {entraReady && !linkTicket && (
              <>
                {passwordAllowed && <div className="login-or">または</div>}
                <button
                  type="button"
                  className="btn"
                  disabled={busy || !boot || !companyCode}
                  onClick={() => {
                    window.location.href =
                      `/api/auth/entra/start?companyCode=${encodeURIComponent(companyCode)}`;
                  }}
                >
                  Microsoft アカウントでサインイン
                </button>
              </>
            )}

            {linkTicket && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => { window.location.href = '/'; }}
              >
                やめる
              </button>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
