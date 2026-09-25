/**
 * 画面の骨格。
 *
 * 上部に会社と利用者、左にメニュー、右に本体。
 * メニューはサーバーが返した機能の一覧から組み立てる
 * (ロール・業態・親会社かどうかで出し分けるのはサーバー側の仕事)。
 */

import { Suspense, useState } from 'react';
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';

import { SessionProvider, useSession } from './api/session.jsx';
import { featureRoutes, pathOf } from './features.js';
import LoginView from './views/LoginView.jsx';
import { Loading } from './components/ui.jsx';

export default function App() {
  return (
    <SessionProvider>
      <BrowserRouter>
        <Root />
      </BrowserRouter>
    </SessionProvider>
  );
}

function Root() {
  const { ready, session } = useSession();

  if (!ready) return <Loading>起動しています ...</Loading>;
  if (!session) return <LoginView />;
  return <Shell />;
}

function Shell() {
  const { menu, visible } = useSession();

  // 最初に開く画面。ダッシュボードが見えなければメニューの先頭。
  const home = visible.has('dashboard')
    ? '/dashboard'
    : (pathOf(menu[0]?.items?.[0]?.featureKey) ?? '/dashboard');

  return (
    <div className="shell">
      <TopBar />
      <div className="body">
        <SideMenu />
        <main className="main">
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/" element={<Navigate to={home} replace />} />
              {Object.entries(featureRoutes).map(([key, r]) => (
                visible.has(key) && (
                  <Route key={key} path={r.path} element={<r.view />} />
                )
              ))}
              <Route path="*" element={<NotAllowed home={home} />} />
            </Routes>
          </Suspense>
        </main>
      </div>
    </div>
  );
}

function TopBar() {
  const { user, company, companies, switchCompany, logout } = useSession();
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  const onSwitch = async (code) => {
    if (code === company.companyCode) return;
    setBusy(true);
    try {
      await switchCompany(code);
      navigate('/');
    } catch (e) {
      window.alert(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <header className="topbar">
      <span className="brand">ワークフロー型基幹システム</span>

      <select
        value={company.companyCode}
        onChange={(e) => onSwitch(e.target.value)}
        disabled={busy || companies.length <= 1}
        title="操作する会社"
      >
        {companies.map((c) => (
          <option key={c.companyCode} value={c.companyCode}>
            {c.companyName}{c.isParent ? '（親会社）' : ''}
          </option>
        ))}
      </select>

      <span className="spacer" />

      <span className="who">{user.userName}（{user.roleName}／{user.deptName}）</span>
      <button type="button" className="linkbtn" onClick={logout}>ログアウト</button>
    </header>
  );
}

function SideMenu() {
  const { menu } = useSession();

  return (
    <nav className="sidemenu">
      {menu.map((group) => (
        <div key={group.categoryName}>
          <div className="cat">{group.categoryName}</div>
          {group.items.map((item) => {
            const to = pathOf(item.featureKey);
            if (!to) return null;
            return (
              <NavLink
                key={item.featureKey}
                to={to}
                title={item.description ?? undefined}
                className={({ isActive }) => (isActive ? 'active' : '')}
              >
                {item.featureName}
              </NavLink>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function NotAllowed({ home }) {
  const location = useLocation();
  return (
    <div>
      <div className="warn-box">
        <b>この画面は表示できません</b>
        {location.pathname} は、いまの会社・ロールでは使えない機能です。
        左のメニューから選び直してください。
      </div>
      <NavLink className="btn" to={home}>最初の画面へ</NavLink>
    </div>
  );
}
