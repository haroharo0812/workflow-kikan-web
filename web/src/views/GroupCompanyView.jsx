/**
 * グループ会社。
 *
 * 会社ごとに別のデータベースを使う。この画面は統制データベースの
 * 「どの会社が、どのサーバーの、どのデータベースを使うか」を管理する。
 * 接続できるかどうかもここで確かめられる。
 */

import { useState } from 'react';
import { api } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { percent } from '../lib/format.js';
import {
  Card, CheckBox, DataGrid, ErrorText, Loading, Modal, NoteBox, NumberInput, OkBox,
  PageHead, Select, Stat, StatRow, Tabs, TextArea, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

const SCOPES = [
  { value: 'FULL', label: '連結 (全部連結)' },
  { value: 'EQUITY', label: '持分法' },
  { value: 'NONE', label: '対象外' },
];

export default function GroupCompanyView() {
  const { user } = useSession();
  const [tab, setTab] = useState('companies');

  if (!user.isAdmin) {
    return (
      <>
        <PageHead title="グループ会社" />
        <WarnBox title="この画面は開けません">
          グループ会社の設定はシステム管理者だけが参照・変更できます。
        </WarnBox>
      </>
    );
  }

  return (
    <>
      <PageHead
        title="グループ会社"
        description="会社ごとの業務データベースと、連結の範囲を設定します。"
      />

      <Tabs
        active={tab} onChange={setTab}
        tabs={[
          { key: 'companies', label: '会社一覧' },
          { key: 'config', label: 'グループの設定' },
        ]}
      />

      {tab === 'companies' ? <CompanyTab /> : <ConfigTab />}
    </>
  );
}

/*============================================================
 * 会社一覧
 *==========================================================*/

function CompanyTab() {
  const [editing, setEditing] = useState(null);
  const [users, setUsers] = useState(null);
  const [message, setMessage] = useState('');

  const list = useAsync(() => api.get('/api/group/companies'), [message]);
  const rows = list.data ?? [];

  const failed = rows.filter((r) => r.connectionError);

  const provisionAct = useAction(async () => { setMessage(String(Date.now())); });

  /*
   * その会社のデータベースを作る。
   *
   * 会社を足しただけでは中身が無く、ログイン画面にも出てこない。
   * ここで同じスキーマと初期マスタを入れて、使える状態にする。
   */
  async function provisionCompany(company) {
    const ready = await api.get(`/api/group/companies/${company.companyCode}/ready`);

    const question = ready.ready
      ? `${company.companyCode} ${company.companyName} のデータベース
`
        + `'${company.databaseName}' には、もうテーブルがあります。

`
        + 'つくり直すと、この会社の業務データはすべて消えます。続けますか。'
      : `${company.companyCode} ${company.companyName} のデータベースを作ります。

`
        + `データベース : ${company.databaseName}

`
        + '初期マスタ (勘定科目・部門・利用者など) まで入ります。デモデータは入りません。';

    // eslint-disable-next-line no-alert
    if (!window.confirm(question)) return;

    provisionAct.run(async () => {
      const r = await api.post(
        `/api/group/companies/${company.companyCode}/provision`, { recreate: ready.ready });
      setMessage(r.message);
    });
  }

  return (
    <>
      <NoteBox title="データベースは会社ごとに分けます">
        1 つのデータベースを 2 社で使うとデータが混ざるため、保存時に弾きます。
        サーバー名を空にすると、既定のサーバー (config.json の sqlServer) を使います。
      </NoteBox>

      {message && <OkBox title="保存しました">{message}</OkBox>}

      {failed.length > 0 && (
        <WarnBox title={`接続できない会社が ${failed.length} 社あります`}>
          {failed.map((r) => `${r.companyName} : ${r.connectionError}`).join(' / ')}
        </WarnBox>
      )}

      {message && message.length > 13 && <OkBox title="完了">{message}</OkBox>}
      <ErrorText>{provisionAct.error}</ErrorText>

      <Toolbar note="行をダブルクリックすると編集できます。 接続できない会社は [データベースを作成] で作れます。">
        <button
          type="button" className="btn primary"
          onClick={() => api.get('/api/group/companies/new').then(setEditing)}
        >
          会社を追加
        </button>
        <button type="button" className="btn" onClick={list.reload} disabled={list.loading}>
          接続を確かめ直す
        </button>
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <>
          <StatRow>
            <Stat label="会社" value={rows.length} format="qty" unit="社" />
            <Stat label="有効" value={rows.filter((r) => r.isActive).length} format="qty" unit="社" />
            <Stat
              label="連結対象"
              value={rows.filter((r) => r.consolidationScope !== 'NONE').length}
              format="qty" unit="社"
            />
            <Stat label="接続できない" value={failed.length} format="qty" unit="社" />
          </StatRow>

          <DataGrid
            rows={rows}
            rowKey={(r) => r.companyCode}
            onActivate={setEditing}
            maxHeight="56vh"
            empty="会社が登録されていません。"
            columns={[
              { key: 'companyCode', header: 'コード', width: 85 },
              { key: 'companyName', header: '会社名', width: 240 },
              { key: 'shortName', header: '略称', width: 120 },
              {
                key: 'isParent', header: '親会社', width: 70, align: 'center',
                render: (r) => (r.isParent ? '○' : ''),
              },
              {
                key: 'ownershipRatio', header: '持株比率', width: 90, align: 'num',
                render: (r) => percent(r.ownershipRatio),
              },
              {
                key: 'consolidationScope', header: '連結の範囲', width: 100,
                render: (r) => SCOPES.find((s) => s.value === r.consolidationScope)?.label
                  ?? r.consolidationScope,
              },
              { key: 'serverText', header: 'サーバー', width: 160 },
              { key: 'databaseName', header: 'データベース', width: 210 },
              {
                key: 'fiscalMonth', header: '決算月', width: 75, align: 'num',
                render: (r) => `${r.fiscalMonth}月`,
              },
              {
                key: 'connectionError', header: '接続', width: 230,
                render: (r) => (r.connectionError
                  ? <span className="minus">{r.connectionError}</span> : '○'),
              },
              {
                key: 'isActive', header: '有効', width: 55, align: 'center',
                render: (r) => (r.isActive ? '○' : '—'),
              },
              {
                key: 'provision', header: '', width: 150, align: 'center',
                render: (r) => (r.connectionError
                  ? (
                    <button
                      type="button" className="btn small"
                      onClick={(ev) => { ev.stopPropagation(); provisionCompany(r); }}
                    >
                      データベースを作成
                    </button>
                  )
                  : null),
              },
              {
                key: 'users', header: '', width: 100, align: 'center',
                render: (r) => (
                  <button
                    type="button" className="btn small"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      api.get(`/api/group/companies/${r.companyCode}/users`)
                        .then((list2) => setUsers({ company: r, loginIds: list2.map((u) => u.loginId) }));
                    }}
                  >
                    ログイン許可
                  </button>
                ),
              },
            ]}
          />
        </>
      )}

      {editing && (
        <CompanyModal
          company={editing}
          companies={rows}
          onClose={() => setEditing(null)}
          onSaved={(note) => { setMessage(note); setEditing(null); }}
        />
      )}

      {users && (
        <UsersModal
          value={users}
          onChange={setUsers}
          onClose={() => setUsers(null)}
          onSaved={(note) => { setMessage(note); setUsers(null); }}
        />
      )}
    </>
  );
}

/*============================================================
 * 会社の編集
 *==========================================================*/

function CompanyModal({ company, companies, onClose, onSaved }) {
  const [c, setC] = useState(company);
  const [issues, setIssues] = useState([]);
  const [test, setTest] = useState(null);

  const act = useAction(async () => {});
  const set = (k) => (v) => setC((x) => ({ ...x, [k]: v }));

  const errors = issues.filter((i) => i.isError);
  const warnings = issues.filter((i) => !i.isError);

  async function save() {
    const found = await api.post('/api/group/companies/validate', c);
    setIssues(found);
    if (found.some((i) => i.isError)) return;

    const saved = await api.post('/api/group/companies', c);
    onSaved(`${saved.companyName} を保存しました。`);
  }

  return (
    <Modal
      title={c.isNew ? '会社の追加' : `${c.companyCode}　${c.companyName}`}
      onClose={onClose}
      width={720}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn" disabled={act.busy}
            onClick={() => act.run(async () => { setTest(await api.post('/api/group/companies/test', c)); })}
          >
            接続を確認
          </button>
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(save)}
          >
            保存
          </button>
        </>
      )}
    >
      {errors.length > 0 && (
        <WarnBox title={`直してください (${errors.length} 件)`}>
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {errors.map((i, n) => <li key={n}><b>{i.target}</b> : {i.message}</li>)}
          </ul>
        </WarnBox>
      )}
      {warnings.length > 0 && (
        <NoteBox title={`確認してください (${warnings.length} 件)`}>
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {warnings.map((i, n) => <li key={n}><b>{i.target}</b> : {i.message}</li>)}
          </ul>
        </NoteBox>
      )}

      {test && (test.ok
        ? <OkBox title="接続できました">{test.message}</OkBox>
        : <WarnBox title="接続できません">{test.message}</WarnBox>)}

      <div className="formgrid">
        <TextInput
          label="会社コード" value={c.companyCode} onChange={set('companyCode')}
          disabled={!c.isNew} maxLength={10}
        />
        <TextInput label="会社名" value={c.companyName} onChange={set('companyName')} />
        <TextInput label="略称" value={c.shortName ?? ''} onChange={set('shortName')} />
        <TextInput
          label="サーバー名" value={c.serverName ?? ''} onChange={(v) => set('serverName')(v || null)}
          placeholder="空なら既定のサーバー"
        />
        <TextInput label="データベース名" value={c.databaseName} onChange={set('databaseName')} />
        <Select
          label="親会社" value={c.parentCompanyCode ?? ''} empty="指定しない"
          onChange={(v) => set('parentCompanyCode')(v || null)}
          options={companies
            .filter((x) => x.companyCode !== c.companyCode)
            .map((x) => ({ value: x.companyCode, label: `${x.companyCode} ${x.companyName}` }))}
        />
        <NumberInput
          label="持株比率 (%)" value={c.ownershipRatio} step="0.01"
          onChange={(v) => set('ownershipRatio')(Number(v) || 0)}
        />
        <Select
          label="連結の範囲" value={c.consolidationScope}
          onChange={set('consolidationScope')} options={SCOPES}
        />
        <NumberInput
          label="決算月" value={c.fiscalMonth} min={1} max={12}
          onChange={(v) => set('fiscalMonth')(Number(v) || 3)}
        />
        <TextInput label="法人番号" value={c.corporateNumber ?? ''} onChange={(v) => set('corporateNumber')(v || null)} />
        <TextInput label="適格請求書の登録番号" value={c.invoiceRegNo ?? ''} onChange={(v) => set('invoiceRegNo')(v || null)} />
        <NumberInput
          label="表示順" value={c.displayOrder}
          onChange={(v) => set('displayOrder')(Number(v) || 0)}
        />
      </div>

      <TextInput label="住所" value={c.address ?? ''} onChange={(v) => set('address')(v || null)} />
      <TextArea label="備考" value={c.remarks ?? ''} onChange={(v) => set('remarks')(v || null)} rows={2} />

      <div className="check-list">
        <CheckBox label="連結の頂点になる親会社にする" checked={!!c.isParent} onChange={set('isParent')} />
        <CheckBox label="有効" checked={!!c.isActive} onChange={set('isActive')} />
      </div>

      {c.isParent && (
        <NoteBox title="親会社は 1 社だけ">
          保存すると、ほかの会社の「親会社」の印は外れます。
        </NoteBox>
      )}

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * 会社ごとのログイン許可
 *==========================================================*/

function UsersModal({ value, onChange, onClose, onSaved }) {
  const act = useAction(async () => {});
  const [adding, setAdding] = useState('');

  const { company, loginIds } = value;

  return (
    <Modal
      title={`${company.companyName} にログインできる利用者`}
      onClose={onClose}
      width={520}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(async () => {
              await api.post(`/api/group/companies/${company.companyCode}/users`, { loginIds });
              onSaved('ログイン許可を保存しました。');
            })}
          >
            保存
          </button>
        </>
      )}
    >
      <NoteBox title="1 件も登録しないときは制限なし">
        ログイン ID を 1 件も登録しなければ、全員がこの会社を選べます。
        1 件でも登録すると、登録した人だけがログイン画面でこの会社を選べるようになります。
      </NoteBox>

      <Toolbar>
        <TextInput
          label="ログイン ID" value={adding} onChange={setAdding}
          placeholder="admin など" style={{ minWidth: 200 }}
        />
        <button
          type="button" className="btn"
          onClick={() => {
            const id = adding.trim();
            if (!id || loginIds.includes(id)) return;
            onChange({ ...value, loginIds: [...loginIds, id] });
            setAdding('');
          }}
        >
          追加
        </button>
      </Toolbar>

      <Card>
        {loginIds.length === 0 ? (
          <div style={{ color: 'var(--sub)' }}>制限なし (全員がこの会社を選べます)。</div>
        ) : (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {loginIds.map((id) => (
              <span
                key={id}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                  border: '1px solid var(--border)', borderRadius: 3,
                  padding: '2px 4px 2px 8px', background: 'var(--paper)',
                }}
              >
                {id}
                <button
                  type="button" className="btn small"
                  onClick={() => onChange({
                    ...value, loginIds: loginIds.filter((x) => x !== id),
                  })}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </Card>

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * グループの設定
 *==========================================================*/

function ConfigTab() {
  const [edits, setEdits] = useState({});
  const [message, setMessage] = useState('');

  const data = useAsync(() => api.get('/api/group/control-config'), [message]);
  const act = useAction(async () => {});

  const config = { ...(data.data ?? {}), ...edits };
  const keys = Object.keys(data.data ?? {}).sort();
  const dirty = Object.keys(edits).length > 0;

  return (
    <>
      <NoteBox title="統制データベースの設定">
        会社をまたいで使う値です。GROUP_NAME はグループ名、
        HEARTBEAT_SECONDS と NODE_TIMEOUT_SECONDS は分散処理のノード監視に使います。
      </NoteBox>

      {message && <OkBox title="保存しました">{message}</OkBox>}
      <ErrorText>{data.error || act.error}</ErrorText>

      {data.loading ? <Loading /> : (
        <Card>
          <div className="formgrid">
            {keys.map((k) => (
              <TextInput
                key={k} label={k} value={config[k] ?? ''}
                onChange={(v) => setEdits((x) => ({ ...x, [k]: v }))}
              />
            ))}
          </div>

          <Toolbar>
            <button
              type="button" className="btn primary" disabled={act.busy || !dirty}
              onClick={() => act.run(async () => {
                await api.post('/api/group/control-config', edits);
                setEdits({});
                setMessage('グループの設定を保存しました。');
              })}
            >
              保存
            </button>
            <button type="button" className="btn" disabled={!dirty} onClick={() => setEdits({})}>
              入力を取り消す
            </button>
          </Toolbar>
        </Card>
      )}
    </>
  );
}
