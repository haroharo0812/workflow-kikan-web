/**
 * 業務メニュー (C# 版 BusinessMenuView / ASP.NET 版 Menu)。ログイン直後に開く。
 *
 * 使える機能を区分ごとのカードに並べ、業務の流れがあるものは番号と矢印でつなぐ。
 * 上の帯はあいさつと、よく使う機能への近道。
 */

import { Link } from 'react-router-dom';

import { useSession } from '../api/session.jsx';
import { pathOf } from '../features.js';
import { Glyphs } from '../menuLayout.js';
import { Glyph, useShell } from '../shellContext.jsx';

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];

export default function MenuView() {
  const { user, company, visible } = useSession();
  const { groups, nameOf, descriptionOf, badgeOf } = useShell();

  const now = new Date();
  const hour = now.getHours();
  const hello = hour < 11 ? 'おはようございます' : hour < 18 ? 'こんにちは' : 'おつかれさまです';
  const date = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 (${WEEK[now.getDay()]})`;

  const actions = [
    ['expense.new', Glyphs.Add, '経費を申請する', true],
    ['general.new', Glyphs.Folder, '稟議を申請する'],
    ['approval', Glyphs.Check, '承認待ち'],
    ['dashboard', Glyphs.Dashboard, 'ダッシュボード'],
    ['board', Glyphs.Message, '掲示板'],
  ].filter(([key]) => visible.has(key) && pathOf(key));

  // ホーム (この画面・ダッシュボード・掲示板) は上の帯の近道に回す
  const cards = groups.filter((g) => g.id !== 'home');

  return (
    <div className="ks-board">
      <div className="ks-hero">
        <h1>{hello}、{user.userName} さん</h1>
        <p>{date}   {company.companyName}   {user.deptName} / {user.roleName}</p>
        {actions.length > 0 && (
          <div className="ks-actions">
            {actions.map(([key, glyph, text, primary]) => {
              const badge = badgeOf(key);
              return (
                <Link key={key} className={`ks-action${primary ? ' primary' : ''}`} to={pathOf(key)}>
                  <Glyph g={glyph} />{text}
                  {badge > 0 && <span className="ks-badge">{badge > 99 ? '99+' : badge}</span>}
                </Link>
              );
            })}
          </div>
        )}
      </div>

      {cards.map((g) => (
        <section key={g.id} className="ks-card" style={{ '--accent': g.accent }}>
          <div className="ks-card-head">
            <span className="ks-card-icon"><Glyph g={g.glyph} /></span>
            <div>
              <h2>{g.title}</h2>
              <p>{g.description}</p>
            </div>
          </div>

          {g.lanes.map((lane) => {
            const steps = lane.flow === 'steps' && lane.items.length > 1;
            return (
              <div key={lane.title} className="ks-flow">
                <div className="ks-flow-label">
                  <b>{lane.title}</b>
                  <span className={`ks-tag${steps ? ' steps' : ''}`}>{steps ? '業務の流れ' : '機能'}</span>
                </div>
                <div className={`ks-tiles${steps ? ' steps' : ''}`}>
                  {lane.items.map((item, i) => {
                    const badge = badgeOf(item.key);
                    return (
                      <Link key={item.key} className="ks-tile" to={pathOf(item.key)} title={descriptionOf(item.key) ?? undefined}>
                        {steps && <span className="ks-step">{i + 1}</span>}
                        <span className="ks-tile-icon"><Glyph g={item.glyph} /></span>
                        <span className="ks-tile-name">{nameOf(item.key)}</span>
                        {badge > 0 && <span className="ks-badge">{badge > 99 ? '99+' : badge}</span>}
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}
