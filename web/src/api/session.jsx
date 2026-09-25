/**
 * ログイン状態を画面全体で共有する。
 *
 * ここが持つのは「サーバーが返した状態の写し」だけで、判断はサーバー側で行う。
 * 画面はメニューの出し分けにしか使わない (隠しても操作の可否は変わらない)。
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './client.js';

const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  const [state, setState] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    api.get('/api/auth/me')
      .then((s) => { if (alive) setState(s); })
      .catch(() => { if (alive) setState(null); })
      .finally(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, []);

  const login = useCallback(async (companyCode, loginId, password) => {
    const s = await api.post('/api/auth/login', { companyCode, loginId, password });
    setState(s);
    return s;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/api/auth/logout');
    } finally {
      setState(null);
    }
  }, []);

  const switchCompany = useCallback(async (companyCode) => {
    const s = await api.post('/api/auth/switch-company', { companyCode });
    setState(s);
    return s;
  }, []);

  /** ログインが切れたときに画面から呼ぶ。 */
  const clear = useCallback(() => setState(null), []);

  const value = useMemo(() => ({
    ready,
    session: state,
    user: state?.user ?? null,
    company: state?.company ?? null,
    companies: state?.companies ?? [],
    menu: state?.menu ?? [],
    visible: new Set((state?.menu ?? []).flatMap((g) => g.items.map((i) => i.featureKey))),
    login,
    logout,
    switchCompany,
    clear,
  }), [ready, state, login, logout, switchCompany, clear]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('SessionProvider の中で使ってください。');
  return ctx;
}
