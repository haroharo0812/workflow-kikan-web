/**
 * 画面の骨格。
 *
 * 上部に会社と利用者、左にメニュー、右に本体、下に状態表示。
 * C# 版 (WinForms 版・ASP.NET 版) と同じ見た目・同じ並び (menuLayout.js / shell.css)。
 * メニューに出す機能はサーバーが返した一覧で決まる
 * (ロール・業態・親会社かどうかで出し分けるのはサーバー側の仕事)。
 */

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';

import { SessionProvider, useSession } from './api/session.jsx';
import { api } from './api/client.js';
import { featureRoutes, pathOf } from './features.js';
import { Glyphs, HOME_KEY, resolveMenu } from './menuLayout.js';
import LoginView from './views/LoginView.jsx';
import MenuView from './views/MenuView.jsx';
import { Loading } from './components/ui.jsx';
import { Glyph, ShellContext, useShell } from './shellContext.jsx';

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

/*============================================================
 * メニューの内容 (左メニューと業務メニューで共有する)
 *==========================================================*/

function useShellState() {
  const { menu, visible } = useSession();
  const location = useLocation();
  const [approvalWaiting, setApprovalWaiting] = useState(0);

  const names = useMemo(() => {
    const m = new Map([[HOME_KEY, '業務メニュー']]);
    for (const g of menu) for (const i of g.items) m.set(i.featureKey, i.featureName);
    return m;
  }, [menu]);

  const descriptions = useMemo(() => {
    const m = new Map([[HOME_KEY, '使える機能を、業務の流れの順にアイコンで一覧します。']]);
    for (const g of menu) for (const i of g.items) if (i.description) m.set(i.featureKey, i.description);
    return m;
  }, [menu]);

  // サーバーの表示順 (m_feature.DisplayOrder) のまま、画面のある機能だけを渡す
  const keys = useMemo(
    () => menu.flatMap((g) => g.items.map((i) => i.featureKey)).filter((k) => pathOf(k)),
    [menu],
  );
  const groups = useMemo(() => resolveMenu(keys), [keys]);

  // 承認待ちの件数 : 業務メニュー・承認・ダッシュボードを開いたときに取り直す
  const refreshKey = ['/menu', '/approval', '/dashboard'].includes(location.pathname) ? location.pathname : null;
  useEffect(() => {
    if (!visible.has('approval')) return undefined;
    let alive = true;
    api.get('/api/reports/dashboard')
      .then((d) => {
        const total = d?.totalApprovalWaitingCount
          ?? ((d?.approvalWaitingCount ?? 0) + (d?.generalApprovalWaitingCount ?? 0));
        if (alive) setApprovalWaiting(total);
      })
      .catch(() => { /* 件数が取れなくてもメニューは使える */ });
    return () => { alive = false; };
  }, [refreshKey, visible]);

  const nameOf = useCallback((k) => names.get(k) ?? k, [names]);
  const descriptionOf = useCallback((k) => descriptions.get(k) ?? null, [descriptions]);
  const badgeOf = useCallback((k) => (k === 'approval' ? approvalWaiting : 0), [approvalWaiting]);

  return { groups, nameOf, descriptionOf, badgeOf };
}

/*============================================================
 * 骨格
 *==========================================================*/

function readStore(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}

function writeStore(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 保存できなくても動く */ }
}

function Shell() {
  const { visible } = useSession();
  const shell = useShellState();
  const [compact, setCompact] = useState(() => readStore('ks.compact', 0) === 1);

  // ASP.NET 版と同じく <html> に付ける (CSS は共通)
  useEffect(() => {
    document.documentElement.classList.toggle('ks-compact', compact);
    writeStore('ks.compact', compact ? 1 : 0);
  }, [compact]);

  const home = '/menu';

  return (
    <ShellContext.Provider value={shell}>
      <TopBar onToggle={() => setCompact((c) => !c)} />
      <div className="ks-body">
        <SideMenu />
        <main className="ks-main">
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/" element={<Navigate to={home} replace />} />
              <Route path="/menu" element={<MenuView />} />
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
      <StatusBar />
    </ShellContext.Provider>
  );
}

function TopBar({ onToggle }) {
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

  const onLogout = () => {
    if (window.confirm('ログアウトしますか?')) logout();
  };

  return (
    <header className="ks-top">
      <button type="button" className="ks-burger" onClick={onToggle} title="メニューの幅を切り替えます (アイコンだけの表示)">
        <Glyph g={Glyphs.Menu} />
      </button>
      <NavLink className="ks-logo" to="/menu">
        <span className="ks-logo-mark"><Glyph g={Glyphs.Accept} /></span>
        <span className="ks-title">ワークフロー型基幹システム</span>
      </NavLink>

      {/* 会社名の札。ブラウザ版はここで会社を切り替えられる */}
      <span className="ks-chip" title="操作する会社">
        <Glyph g={Glyphs.Building} />
        <select
          value={company.companyCode}
          onChange={(e) => onSwitch(e.target.value)}
          disabled={busy || companies.length <= 1}
        >
          {companies.map((c) => (
            <option key={c.companyCode} value={c.companyCode}>
              {c.companyName}{c.isParent ? '  (親会社)' : ''}
            </option>
          ))}
        </select>
      </span>

      <span className="ks-spacer" />

      <span className="ks-user">
        <span className="ks-avatar">{user.userName?.slice(0, 1) || '?'}</span>
        <span className="ks-user-text"><b>{user.userName}</b><small>{user.deptName} / {user.roleName}</small></span>
      </span>
      <button type="button" className="ks-btn" onClick={onLogout}><Glyph g={Glyphs.Logout} />ログアウト</button>
    </header>
  );
}

function SideMenu() {
  const { groups, nameOf, descriptionOf, badgeOf } = useShell();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(() => new Set(readStore('ks.collapsed', [])));

  const toggle = (id) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      writeStore('ks.collapsed', [...next]);
      return next;
    });
  };

  const hrefOf = (key) => (key === HOME_KEY ? '/menu' : pathOf(key));
  // 最も長く一致する URL の機能を選ぶ (C# 版と同じ)
  const activeKey = groups
    .flatMap((g) => g.lanes.flatMap((l) => l.items.map((i) => i.key)))
    .map((k) => ({ k, p: hrefOf(k) }))
    .filter(({ p }) => p && (location.pathname === p || location.pathname.startsWith(`${p}/`)))
    .sort((a, b) => b.p.length - a.p.length)[0]?.k;

  if (groups.length === 0) {
    return <nav className="ks-nav"><div className="ks-nav-empty">表示できる機能がありません。<br />システム管理者に連絡してください。</div></nav>;
  }

  return (
    <nav className="ks-nav" aria-label="メニュー">
      {groups.map((g) => {
        // 選んでいる画面の区分は閉じない (C# 版と同じ)
        const isCollapsed = collapsed.has(g.id) && !g.lanes.some((l) => l.items.some((i) => i.key === activeKey));
        return (
          <section key={g.id} className={`ks-group${isCollapsed ? ' collapsed' : ''}`} style={{ '--accent': g.accent }}>
            <button type="button" className="ks-group-head" onClick={() => toggle(g.id)}>
              <Glyph g={g.glyph} /><span>{g.title}</span><span className="ks-ico ks-chev" aria-hidden="true">{Glyphs.ChevronDn}</span>
            </button>
            <div className="ks-group-body">
              {g.lanes.map((lane) => (
                <div key={lane.title}>
                  {g.lanes.length > 1 && <div className="ks-lane">{lane.title}</div>}
                  {lane.items.map((item) => {
                    const badge = badgeOf(item.key);
                    const name = nameOf(item.key);
                    return (
                      <NavLink
                        key={item.key}
                        to={hrefOf(item.key)}
                        title={descriptionOf(item.key) ?? name}
                        className={`ks-item${item.key === activeKey ? ' selected' : ''}`}
                      >
                        <Glyph g={item.glyph} /><span className="ks-label">{name}</span>
                        {badge > 0 && <span className="ks-badge">{badge > 99 ? '99+' : badge}</span>}
                      </NavLink>
                    );
                  })}
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </nav>
  );
}

function StatusBar() {
  const { company, user } = useSession();
  return (
    <footer className="ks-status">
      {company.companyName}{company.isParent ? ' (親会社)' : ''}
      {'   |   '}ログイン中 : {user.userName} ({user.deptName} / {user.roleName})
      {'   |   '}ブラウザ版 (React + Node.js) {window.location.host}
    </footer>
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
      <NavLink className="btn" to={home}>業務メニューへ</NavLink>
    </div>
  );
}
