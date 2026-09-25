/**
 * 帳票レイアウト設定 (メニューから開くほう)。
 * 帳票を選べるので、まとめて整えたいときに使う。
 */

import { useSession } from '../api/session.jsx';
import { PageHead } from '../components/ui.jsx';
import ReportLayoutEditor from '../components/ReportLayoutEditor.jsx';

export default function ReportLayoutView() {
  const { user } = useSession();

  return (
    <>
      <PageHead
        title="帳票レイアウト設定"
        description={'帳票ごとに、出す列・順序・幅・寄せ・書式と、用紙や余白を決めます。'
          + 'ここで決めた形が、Excel 出力と印刷の両方に効きます。'}
      />

      <ReportLayoutEditor isAdmin={!!user?.isAdmin} />
    </>
  );
}
