/**
 * 画面の骨格 (App.jsx) と業務メニュー (MenuView.jsx) で共有するもの。
 * App.jsx に置くと、MenuView との間で読み込みが循環するため分けてある。
 */

import { createContext, useContext } from 'react';

export const ShellContext = createContext(null);

/** 左メニュー・業務メニューに出す内容と、承認待ちの件数。 */
export function useShell() {
  return useContext(ShellContext);
}

/** アイコン 1 文字 (Segoe Fluent Icons)。 */
export function Glyph({ g }) {
  return <span className="ks-ico" aria-hidden="true">{g}</span>;
}
