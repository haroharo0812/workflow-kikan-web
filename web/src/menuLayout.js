/**
 * メニューの構成 (区分 → 流れ → 機能)。
 *
 * C# 版 (WinForms 版・ASP.NET 版) の ExpenseAccounting.Core/Navigation/MenuLayout.cs と同じ内容。
 * 区分・並び・アイコン・色を揃えて、どの版を開いても同じ画面の構成にする。
 * 片方を直したら、もう片方にも写す (tests/menu-layout.test.js が突き合わせる)。
 *
 *   - 業種別業務     : 購買・販売 / 工事 / 製造 / 製造小売 を、業務を進める順に並べる
 *   - 経理財務・人事総務 : 業種に関係なく会社全体で行う業務
 *   - 検索・BI分析   : 帳票 (検索系) と BI
 *   - グループ / 管理 / システム : 従来どおり
 *
 * どの機能を出すかはサーバー (m_feature とロール・利用者の表示設定) が決める。
 * ここに無い機能が届いた場合は「その他」に出す (載せ忘れても消えない)。
 *
 * このファイルは React に依存しない (テストから node で直接読むため)。
 */

/** 業務メニュー (ログイン直後の画面)。m_feature には無く、すべての版に共通の画面。 */
export const HOME_KEY = 'home.menu';
export const OTHER_GROUP_ID = 'other';

/** Segoe Fluent Icons の文字 (C# 版 MenuLayout.Glyphs と同じ)。 */
export const Glyphs = {
  Menu: '\uE700', Home: '\uE80F', Dashboard: '\uF246', Message: '\uE8BD', Add: '\uE710',
  Card: '\uE8C7', Check: '\uE73A', Folder: '\uE8F4', Document: '\uE8A5', Checklist: '\uE9D5',
  Tag: '\uE8EC', Calc: '\uE8EF', Clipboard: '\uF0E3', Cart: '\uE7BF', Swap: '\uE8AB',
  Invoice: '\uE8A1', Bank: '\uE825', Import: '\uE8B5', Pie: '\uEB05', Project: '\uE8B7',
  Ruler: '\uEB3C', Contract: '\uEADF', Clock: '\uE823', Gauge: '\uEC4A', Report: '\uE9F9',
  Flag: '\uE7C1', Nodes: '\uEBD2', Calendar: '\uE787', Gears: '\uE9F5', Box: '\uE7B8',
  Outsource: '\uE8DE', Shelves: '\uE8F1', Shop: '\uE719', Area: '\uE9D2', Database: '\uEE94',
  Export: '\uE8E5', Book: '\uE82D', List: '\uE8FD', Page: '\uE7C3', DateTime: '\uEC92',
  Accept: '\uE8FB', Setting: '\uE713', Contact: '\uE77B', People: '\uE716', Search: '\uE721',
  Grid: '\uE80A', Sliders: '\uE9E9', UpDown: '\uE8CB', Copy: '\uE8C8', Group: '\uE902',
  History: '\uE81C', Network: '\uE968', Pulse: '\uE9D9', Sync: '\uE895', Key: '\uE8D7',
  Logout: '\uE7E8', Chevron: '\uE76C', ChevronDn: '\uE70D', Building: '\uE80A', Apps: '\uE71D',
};

const G = Glyphs;
const I = (key, glyph) => ({ key, glyph });
const steps = (title, ...items) => ({ title, flow: 'steps', items });
const set = (title, ...items) => ({ title, flow: 'set', items });

/** 区分の一覧 (「その他」は含まない)。accent は C# 版の AccentArgb と同じ色。 */
export const GROUPS = [
  {
    id: 'home', title: 'ホーム', glyph: G.Home, accent: '#174e80',
    description: '業務メニューとダッシュボード、社内の掲示板。',
    lanes: [set('ホーム', I(HOME_KEY, G.Apps), I('dashboard', G.Dashboard), I('board', G.Message))],
  },
  {
    id: 'request', title: '申請・承認', glyph: G.Document, accent: '#00826f',
    description: '経費精算・稟議などの申請から承認まで。全社員が使う入口。',
    lanes: [
      steps('経費精算', I('expense.new', G.Add), I('expense.list', G.Card), I('approval', G.Check)),
      steps('稟議・作業依頼', I('general.new', G.Folder), I('general.list', G.Document), I('task', G.Checklist)),
    ],
  },
  {
    id: 'industry', title: '業種別業務', glyph: G.Shop, accent: '#2f6fd0',
    description: '業種ごとの業務を、仕事を進める順に左から並べています。',
    lanes: [
      steps('購買・販売',
        I('sales.product', G.Tag), I('sales.quotation', G.Calc), I('proc.quotation', G.Clipboard),
        I('proc.order', G.Cart), I('proc.edi', G.Swap), I('ar.invoice', G.Invoice),
        I('ar.receipt', G.Bank), I('ar.ebimport', G.Import), I('sales.profit', G.Pie)),
      steps('工事',
        I('const.project', G.Project), I('const.estimate', G.Ruler), I('const.acceptance', G.Contract),
        I('const.labor', G.Clock), I('const.progress', G.Gauge), I('const.cost', G.Report),
        I('const.keishin', G.Flag)),
      steps('製造',
        I('mfg.process', G.Nodes), I('mfg.plan', G.Calendar), I('mfg.mrp', G.Calc),
        I('mfg.load', G.Gears), I('mfg.lot', G.Box), I('mfg.subcontract', G.Outsource),
        I('mfg.inventory', G.Shelves)),
      steps('製造小売', I('spa.store', G.Shop), I('spa.salesplan', G.Area), I('spa.sellthrough', G.Pie)),
    ],
  },
  {
    id: 'corporate', title: '経理財務・人事総務', glyph: G.Bank, accent: '#7a4fb8',
    description: '業種に関係なく会社全体で行う業務。経理は日々の記帳から決算・申告の順。',
    lanes: [
      steps('経理',
        I('acc.opening', G.Database), I('acc.journalize', G.Export), I('acc.voucher', G.Book),
        I('acc.journal', G.List), I('acc.payable', G.Card), I('closing', G.Accept),
        I('tax.return', G.Clipboard)),
      set('財務 (資金・債権)', I('fin.note', G.Page), I('fin.duesched', G.DateTime), I('ar.ebformat', G.Setting)),
      steps('人事総務',
        I('hr.employee', G.Contact), I('hr.assignment', G.People), I('hr.payroll', G.Calc),
        I('hr.withholding', G.Document)),
    ],
  },
  {
    id: 'analysis', title: '検索・BI分析', glyph: G.Search, accent: '#c2410c',
    description: '明細の検索・帳票の出力と、予算から経営分析までの BI。',
    lanes: [
      set('検索・帳票',
        I('rep.detail', G.Search), I('rep.ledger', G.Book), I('rep.trial', G.Grid),
        I('rep.statement', G.Report), I('rep.expense', G.Pie), I('rep.layout', G.Sliders)),
      steps('BI分析',
        I('bi.budget', G.Calc), I('bi.variance', G.UpDown), I('bi.management', G.Area),
        I('bi.dashboard', G.Dashboard), I('bi.export', G.Copy)),
    ],
  },
  {
    id: 'group', title: 'グループ', glyph: G.Group, accent: '#0e7490',
    description: 'グループ会社の登録と連結決算 (親会社でログインしたときだけ表示)。',
    lanes: [
      steps('連結',
        I('group.company', G.Group), I('consol.package', G.Box), I('consol.worksheet', G.Grid),
        I('consol.bi', G.Area), I('consol.tax', G.Clipboard)),
    ],
  },
  {
    id: 'admin', title: '管理', glyph: G.Setting, accent: '#4b5563',
    description: 'マスタの保守と監査ログ。',
    lanes: [set('管理', I('master', G.Setting), I('audit', G.History))],
  },
  {
    id: 'system', title: 'システム', glyph: G.Network, accent: '#4b5563',
    description: '処理の分散・データベースの状態・デモデータ。',
    lanes: [
      set('システム',
        I('cluster.monitor', G.Network), I('sys.dbload', G.Pulse), I('sys.dbusage', G.Database),
        I('sys.demodata', G.Sync)),
    ],
  },
];

const index = new Map(
  GROUPS.flatMap((g) => g.lanes.flatMap((l) => l.items.map((i) => [i.key, { group: g, item: i }]))),
);

/** 機能キーが載っている区分 (無ければ null)。 */
export const groupOf = (key) => index.get(key)?.group ?? null;

/** 機能キーのアイコン (無ければ汎用のアイコン)。 */
export const glyphOf = (key) => index.get(key)?.item.glyph ?? G.Page;

/** 区分の中の全機能。 */
export const itemsOf = (group) => group.lanes.flatMap((l) => l.items);

/**
 * 表示できる機能だけを残した構成を作る (C# 版 MenuLayout.Resolve と同じ)。
 * 空になった流れ・区分は落とし、どこにも載っていない機能は末尾の「その他」へ集める。
 * @param {string[]} visibleKeys 表示してよい機能キー (並びはサーバーの表示順)
 * @param {boolean} includeHome 業務メニュー自体を含めるか
 */
export function resolveMenu(visibleKeys, includeHome = true) {
  const visible = new Set(visibleKeys);
  if (includeHome) visible.add(HOME_KEY);

  const result = [];
  for (const g of GROUPS) {
    const lanes = g.lanes
      .map((l) => ({ ...l, items: l.items.filter((i) => visible.has(i.key)) }))
      .filter((l) => l.items.length > 0);
    if (lanes.length > 0) result.push({ ...g, lanes });
  }

  const others = [...new Set(visibleKeys)].filter((k) => !index.has(k)).map((k) => I(k, G.Page));
  if (others.length > 0) {
    result.push({
      id: OTHER_GROUP_ID, title: 'その他', glyph: G.Apps, accent: '#4b5563',
      description: '追加された機能。', lanes: [set('その他', ...others)],
    });
  }
  return result;
}
