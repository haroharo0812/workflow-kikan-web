/**
 * デモデータ切替。
 *
 * できることは 2 つ。
 *   ・建設業 29 業種から選んで、その業種のデモに入れ替える
 *   ・伝票データを全部消して、本番として使い始める状態にする
 *
 * 消す操作は取り返しがつかないので、
 *   1. 何がどれだけ消えるかを先に一覧で見せる
 *   2. 決められた語を入力させる
 * の 2 段にしてある。確認のダイアログだけでは、押し慣れた人ほど素通りする。
 *
 * マスタ (科目・部門・取引先・商品・利用者) は消さない。
 * 消してしまうと、次にデモを入れることも本番を始めることもできなくなる。
 */

import { useState } from 'react';
import { api } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import {
  Card, DataGrid, ErrorText, Loading, Modal, OkBox,
  PageHead, Stat, StatRow, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function DemoDataView() {
  const [selected, setSelected] = useState('');
  const [note, setNote] = useState('');
  const [clearing, setClearing] = useState(false);
  const [message, setMessage] = useState('');
  const [tick, setTick] = useState(0);

  const reload = () => setTick((v) => v + 1);
  const { busy, error, run } = useAction(reload);

  const state = useAsync(() => api.get('/api/demo-data/state'), [tick]);
  const types = useAsync(() => api.get('/api/demo-data/construction-types'), [tick]);
  const history = useAsync(() => api.get('/api/demo-data/history'), [tick]);

  if (state.loading && !state.data) return <Loading />;
  if (state.error) return <ErrorText>{state.error}</ErrorText>;

  const s = state.data;
  const typeRows = (types.data ?? []).map((t) => ({
    ...t,
    projectCount: t.projects.length,
    sample: t.projects.slice(0, 2).map((p) => p.name).join(' / '),
    masterText: t.hasMaster ? 'あり' : 'なし',
  }));

  const counts = (s?.counts ?? []).filter((c) => c.rowCount > 0);
  const current = typeRows.find((t) => t.constTypeCode === (selected || s?.constTypeCode));

  const describe = (result, title) => {
    let text = `${title}\n削除 ${result.deletedRows.toLocaleString('ja-JP')} 行`
      + ` / 投入 ${result.insertedRows.toLocaleString('ja-JP')} 行`;
    if (result.created?.length) text += `\n\n作ったもの\n${result.created.slice(0, 10).join('\n')}`;
    if (result.warnings?.length) text += `\n\n注意\n${result.warnings.slice(0, 10).join('\n')}`;
    return text;
  };

  const applyConstruction = () => run(async () => {
    const result = await api.post('/api/demo-data/construction', {
      constTypeCode: current.constTypeCode, note: note.trim() || null,
    });
    setMessage(describe(result, `「${result.constTypeName}」のデモに入れ替えました。`));
    setNote('');
  }, {
    confirmMessage: `デモデータを「${current?.constTypeName}」に入れ替えます。\n\n`
      + `・いま入っている伝票データ ${(s?.transactionRows ?? 0).toLocaleString('ja-JP')} 行を消します\n`
      + `・${current?.constTypeName} の工事 ${current?.projectCount} 件と実行予算・原価・出来高を作ります\n\n`
      + '元に戻すことはできません。よろしいですか。',
  });

  const clear = (confirmation, clearAuditLog) => run(async () => {
    const result = await api.post('/api/demo-data/clear', {
      confirmation, note: note.trim() || null, clearAuditLog,
    });
    setMessage(describe(result, '伝票データを消しました。本番として使い始められます。'));
    setClearing(false);
    setNote('');
  });

  return (
    <>
      <PageHead
        title="デモデータ切替"
        description={'建設業 29 業種から選んでデモを入れ替えます。'
          + 'データ無し (本番開始) への切替もここで行います。マスタは消しません。'}
      />

      <StatRow>
        <Stat label="いまのデモ" value={s?.label ?? ''} format="text" />
        <Stat label="伝票データ" value={s?.transactionRows ?? 0} format="qty" unit="行" />
        <Stat label="対象の表" value={counts.length} format="qty" unit="表" />
        <Stat label="選べる業種" value={typeRows.length} format="qty" unit="業種" />
      </StatRow>

      <Toolbar note="切り替えると、いま入っている伝票データは消えます。元に戻すことはできません。">
        <TextInput label="メモ" value={note} onChange={setNote} placeholder="切替の理由 (記録に残ります)" />
        <button
          type="button" className="btn primary"
          disabled={busy || !current || !current.hasMaster}
          onClick={applyConstruction}
        >
          この業種のデモにする
        </button>
        <button type="button" className="btn danger" disabled={busy} onClick={() => setClearing(true)}>
          データ無しにする
        </button>
        <button type="button" className="btn" onClick={reload}>最新にする</button>
      </Toolbar>

      <ErrorText>{error}</ErrorText>
      {message && <OkBox title="切り替えました"><span style={{ whiteSpace: 'pre-wrap' }}>{message}</span></OkBox>}

      {s?.isEmpty && (
        <WarnBox title="伝票データはありません">
          本番として使い始められる状態です。使い始める前の残高は「導入残高登録」で入れてください。
        </WarnBox>
      )}

      <div className="tile-row" style={{ alignItems: 'stretch' }}>
        <Card title="建設業 29 業種 (建設業法の許可業種)" style={{ flex: 3, minWidth: 560 }}>
          <DataGrid
            rows={typeRows}
            rowKey={(t) => t.constTypeCode}
            selectedKey={current?.constTypeCode}
            onSelect={(t) => setSelected(t.constTypeCode)}
            maxHeight="44vh"
            empty="業種がありません。"
            columns={[
              { key: 'constTypeCode', header: '業種', width: 60 },
              { key: 'constTypeName', header: '業種名', width: 200 },
              { key: 'projectCount', header: '工事', width: 60, align: 'num', format: 'qty' },
              { key: 'totalContract', header: '受注金額の合計', width: 140, align: 'num', format: 'money' },
              { key: 'sample', header: '作る工事の例', width: 300, wrap: true },
              {
                key: 'masterText',
                header: 'マスタ',
                width: 80,
                render: (t) => <span className={t.hasMaster ? '' : 'minus'}>{t.masterText}</span>,
              },
            ]}
          />
        </Card>

        <Card title="いま入っている伝票データ" style={{ flex: 2, minWidth: 420 }}>
          <DataGrid
            rows={counts}
            rowKey={(c) => c.tableName}
            maxHeight="44vh"
            empty="伝票データはありません。"
            columns={[
              { key: 'featureName', header: '機能', width: 200 },
              { key: 'tableName', header: 'テーブル', width: 180 },
              { key: 'rowCount', header: '行数', width: 100, align: 'num', format: 'qty' },
            ]}
          />
          <p className="sub" style={{ marginTop: 6 }}>切り替えると、ここに出ている行が消えます。</p>
        </Card>
      </div>

      <Card title="切り替えた記録">
        <DataGrid
          rows={history.data ?? []}
          rowKey={(h) => h.historyId}
          maxHeight="26vh"
          empty="まだ切り替えていません。"
          columns={[
            { key: 'appliedAt', header: '日時', width: 140, format: 'datetime' },
            {
              key: 'actionName',
              header: '操作',
              width: 70,
              render: (h) => <span className={h.action === 'CLEAR' ? 'minus' : ''}>{h.actionName}</span>,
            },
            { key: 'modeName', header: '内容', width: 160 },
            { key: 'constTypeName', header: '業種', width: 170 },
            { key: 'deletedRows', header: '削除', width: 100, align: 'num', format: 'qty' },
            { key: 'insertedRows', header: '投入', width: 100, align: 'num', format: 'qty' },
            { key: 'note', header: 'メモ', width: 240 },
            { key: 'appliedByName', header: '実施者', width: 110 },
          ]}
        />
      </Card>

      {clearing && (
        <DemoClearModal
          state={s}
          counts={counts}
          busy={busy}
          onRun={clear}
          onClose={() => setClearing(false)}
        />
      )}
    </>
  );
}

/**
 * 伝票データを消す前の確認。
 * 決められた語を入力させる。「はい / いいえ」だけだと、押し慣れた人ほど中身を読まずに押す。
 */
function DemoClearModal({ state, counts, busy, onRun, onClose }) {
  const [input, setInput] = useState('');
  const [clearAuditLog, setClearAuditLog] = useState(false);
  const keyword = state?.clearKeyword ?? '削除';

  return (
    <Modal
      title="伝票データを消す"
      width={760}
      onClose={onClose}
      footer={(
        <>
          <span className="spacer" />
          <button
            type="button" className="btn danger"
            disabled={busy || input.trim() !== keyword}
            onClick={() => onRun(input.trim(), clearAuditLog)}
          >
            消す
          </button>
          <button type="button" className="btn" onClick={onClose}>やめる</button>
        </>
      )}
    >
      <p className="minus bold">
        伝票データ {(state?.transactionRows ?? 0).toLocaleString('ja-JP')} 行を消します。元に戻すことはできません。
        <br />
        続ける場合は、下の欄に「{keyword}」と入力してください。
      </p>

      <div className="form-grid">
        <TextInput label="確認" value={input} onChange={setInput} />
        <label className="check">
          <input
            type="checkbox" checked={clearAuditLog}
            onChange={(e) => setClearAuditLog(e.target.checked)}
          />
          監査ログも消す (通常は残します)
        </label>
      </div>

      <DataGrid
        rows={counts}
        rowKey={(c) => c.tableName}
        maxHeight="34vh"
        empty="消えるものはありません。"
        columns={[
          { key: 'featureName', header: '機能', width: 200 },
          { key: 'tableName', header: 'テーブル', width: 190 },
          { key: 'rowCount', header: '消える行数', width: 110, align: 'num', format: 'qty' },
        ]}
      />

      <p className="sub" style={{ marginTop: 8 }}>
        マスタ (科目・部門・取引先・商品・利用者) と、監査ログ・データベース使用状況の記録は残します。
      </p>
    </Modal>
  );
}
