/**
 * EDI 連携。
 *
 * 取引先や社内システムが出すファイルを、決めたレイアウトで読み取って
 * 発注・検収として取り込む。設定・手動実行・実行ログをこの画面で扱う。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { dateTime, money } from '../lib/format.js';
import {
  Card, CheckBox, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead,
  Select, Stat, StatRow, StatusBadge, Tabs, TextArea, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function EdiView() {
  const { user } = useSession();
  const [tab, setTab] = useState('interface');

  const { data: options } = useAsync(() => api.get('/api/edi/options'), []);

  return (
    <>
      <PageHead
        title="EDI 連携"
        description="ファイルを取り込んで発注・検収を作ります。取得方法とデータ種別は、後から追加できるよう枠を用意しています。"
      />

      <Tabs
        active={tab} onChange={setTab}
        tabs={[{ key: 'interface', label: '連携の設定' }, { key: 'log', label: '実行ログ' }]}
      />

      {!options ? <Loading />
        : tab === 'interface' ? <InterfaceTab options={options} user={user} />
          : <LogTab />}
    </>
  );
}

/*============================================================
 * 連携の設定
 *==========================================================*/

function InterfaceTab({ options, user }) {
  const [editing, setEditing] = useState(null);
  const [result, setResult] = useState(null);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);
  const list = useAsync(() => api.get('/api/edi/interfaces'), []);
  const act = useAction(async () => { await list.reload(); });

  const rows = list.data ?? [];

  return (
    <>
      <StatRow>
        <Stat label="登録済み" value={rows.length} format="qty" unit="件" />
        <Stat label="有効" value={rows.filter((r) => r.isActive).length} format="qty" unit="件" />
        <Stat label="自動実行" value={rows.filter((r) => r.scheduleType !== 'MANUAL' && r.isActive).length} format="qty" unit="件" />
        <Stat label="前回失敗" value={rows.filter((r) => r.lastStatus === 'FAILED').length} format="qty" unit="件" />
      </StatRow>

      <Toolbar note="行をダブルクリックすると設定を開きます。">
        {user.isAdmin && (
          <button
            type="button" className="btn primary"
            onClick={() => setEditing({ isNew: true, def: emptyDef(user) })}
          >
            連携を追加
          </button>
        )}
      </Toolbar>

      {result && (
        <NoteBox title={`実行しました : ${result.statusName}`}>
          {result.message}
          {result.files?.length > 0 && (
            <ul style={{ margin: '6px 0 0', paddingLeft: 20 }}>
              {result.files.map((f, i) => (
                <li key={i}>
                  {f.fileName} : {f.statusName} (行 {f.recordCount} / 取込 {f.successCount} / エラー {f.errorCount})
                </li>
              ))}
            </ul>
          )}
        </NoteBox>
      )}

      <ErrorText>{list.error || act.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.interfaceCode}
          onActivate={(r) => setEditing({ isNew: false, code: r.interfaceCode })}
          maxHeight="58vh"
          empty="連携が登録されていません。"
          columns={[
            { key: 'interfaceCode', header: 'コード', width: 110 },
            { key: 'interfaceName', header: '連携名', width: 220 },
            { key: 'dataTypeName', header: 'データ種別', width: 140 },
            { key: 'partnerName', header: '取引先', width: 130 },
            {
              key: 'sourcePath', header: '取得元', width: 220,
              render: (r) => `${r.sourcePath}\\${r.filePattern}`,
            },
            { key: 'scheduleText', header: 'スケジュール', width: 110 },
            {
              key: 'isActive', header: '有効', width: 55, align: 'center',
              render: (r) => (r.isActive ? '○' : '—'),
            },
            {
              key: 'lastStatus', header: '前回', width: 90,
              render: (r) => (r.lastStatus
                ? <StatusBadge status={r.lastStatus} label={r.lastStatusName} />
                : ''),
            },
            { key: 'lastRunAt', header: '前回実行', width: 140, format: 'datetime' },
            {
              key: 'run', header: '', width: 80,
              render: (r) => (user.isAccountingStaff && !r.unsupported ? (
                <button
                  type="button" className="btn small"
                  onClick={(e) => {
                    e.stopPropagation();
                    act.run(async () => {
                      setResult(await api.post(`/api/edi/interfaces/${r.interfaceCode}/run`));
                    });
                  }}
                >
                  実行
                </button>
              ) : ''),
            },
          ]}
        />
      )}

      {editing && (
        <InterfaceModal
          code={editing.code}
          initial={editing.def}
          isNew={editing.isNew}
          options={options}
          lookups={lookups}
          canEdit={user.isAdmin}
          onClose={() => setEditing(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

function InterfaceModal({ code, initial, isNew, options, lookups, canEdit, onClose, onChanged }) {
  const [def, setDef] = useState(initial ?? null);
  const [issues, setIssues] = useState([]);

  const loaded = useAsync(
    () => (code ? api.get(`/api/edi/interfaces/${code}`).then((d) => { setDef(d); return d; })
      : Promise.resolve(null)),
    [code]);

  const act = useAction(async () => { await onChanged(); });

  if (code && (loaded.loading || !def)) {
    return <Modal title="EDI 連携" onClose={onClose}><Loading /></Modal>;
  }

  const set = (k) => (v) => setDef((x) => ({ ...x, [k]: v }));
  const isFixed = def.fileFormat === 'FIXED';
  const targets = options.targets[def.dataType] ?? [];

  const check = () => act.run(async () => {
    setIssues(await api.post('/api/edi/interfaces/validate', def));
  });

  const save = () => act.run(async () => {
    const saved = isNew
      ? await api.post('/api/edi/interfaces', def)
      : await api.put(`/api/edi/interfaces/${def.interfaceCode}`, def);
    setDef(saved);
    setIssues([]);
  });

  const setField = (i, k, v) => setDef((x) => ({
    ...x, fields: x.fields.map((f, j) => (i === j ? { ...f, [k]: v } : f)),
  }));

  const errors = issues.filter((i) => i.isError);
  const warns = issues.filter((i) => !i.isError);

  return (
    <Modal
      title={isNew ? 'EDI 連携の追加' : `EDI 連携 ${def.interfaceCode}`}
      onClose={onClose}
      width={1080}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
          {canEdit && (
            <>
              <button type="button" className="btn" disabled={act.busy} onClick={check}>設定を確認</button>
              <button type="button" className="btn primary" disabled={act.busy} onClick={save}>保存</button>
            </>
          )}
          {canEdit && !isNew && (
            <button
              type="button" className="btn danger" disabled={act.busy}
              onClick={() => act.run(
                () => api.del(`/api/edi/interfaces/${def.interfaceCode}`).then(onClose),
                { confirmMessage: 'この連携の設定を削除します。よろしいですか。' })}
            >
              削除
            </button>
          )}
        </>
      )}
    >
      {def.unsupported && <WarnBox title="この設定では実行できません">{def.unsupported}</WarnBox>}

      <Card title="基本">
        <div className="formgrid">
          <TextInput
            label="連携コード" value={def.interfaceCode} onChange={set('interfaceCode')}
            disabled={!canEdit || !isNew}
          />
          <TextInput label="連携名" value={def.interfaceName} onChange={set('interfaceName')} disabled={!canEdit} />
          <Select label="方向" value={def.direction} onChange={set('direction')} options={options.directions} disabled={!canEdit} />
          <Select label="データ種別" value={def.dataType} onChange={set('dataType')} options={options.dataTypes} disabled={!canEdit} />
          <Select
            label="取引先" value={def.partnerCode ?? ''} onChange={set('partnerCode')} empty="指定しない"
            options={(lookups?.partners ?? []).map((p) => ({ value: p.partnerCode, label: p.partnerName }))}
            disabled={!canEdit}
          />
          <Select
            label="実行する利用者" value={String(def.runAsUserId ?? '')}
            onChange={(v) => set('runAsUserId')(Number(v))}
            options={(lookups?.users ?? []).map((u) => ({ value: String(u.userId), label: u.userName }))}
            disabled={!canEdit}
          />
          <CheckBox label="有効にする" checked={def.isActive} onChange={set('isActive')} disabled={!canEdit} />
        </div>
        <TextArea label="説明" value={def.description ?? ''} onChange={set('description')} rows={2} disabled={!canEdit} />
      </Card>

      <Card title="ファイルの取得">
        <div className="formgrid">
          <Select label="取得方法" value={def.sourceType} onChange={set('sourceType')} options={options.sourceTypes} disabled={!canEdit} />
          <TextInput label="取得元フォルダ" value={def.sourcePath} onChange={set('sourcePath')} disabled={!canEdit} />
          <TextInput label="ファイル名" value={def.filePattern} onChange={set('filePattern')} disabled={!canEdit} />
          <Select label="取得後の処理" value={def.afterAction} onChange={set('afterAction')} options={options.afterActions} disabled={!canEdit} />
          {def.afterAction === 'MOVE' && (
            <TextInput label="処理済みフォルダ" value={def.archivePath ?? ''} onChange={set('archivePath')} disabled={!canEdit} />
          )}
        </div>
      </Card>

      <Card title="ファイルの形式">
        <div className="formgrid">
          <Select label="形式" value={def.fileFormat} onChange={set('fileFormat')} options={options.fileFormats} disabled={!canEdit} />
          <Select label="文字コード" value={def.fileEncoding} onChange={set('fileEncoding')} options={options.encodings} disabled={!canEdit} />
          {!isFixed && def.fileFormat === 'CSV' && (
            <>
              <TextInput label="区切り文字" value={def.delimiter ?? ''} onChange={set('delimiter')} placeholder="," disabled={!canEdit} />
              <TextInput label="囲み文字" value={def.quoteChar ?? ''} onChange={set('quoteChar')} placeholder={'"'} disabled={!canEdit} />
            </>
          )}
          {!isFixed && (
            <CheckBox label="1行目は見出し" checked={def.hasHeaderLine} onChange={set('hasHeaderLine')} disabled={!canEdit} />
          )}
          <TextInput
            label="先頭の読み飛ばし行数" type="number" value={def.skipLines}
            onChange={(v) => set('skipLines')(Number(v) || 0)} disabled={!canEdit}
          />
          <TextInput
            label="末尾の読み飛ばし行数" type="number" value={def.skipFooterLines}
            onChange={(v) => set('skipFooterLines')(Number(v) || 0)} disabled={!canEdit}
          />
        </div>
      </Card>

      <Card title="スケジュールと動作">
        <div className="formgrid">
          <Select label="実行のしかた" value={def.scheduleType} onChange={set('scheduleType')} options={options.scheduleTypes} disabled={!canEdit} />
          {def.scheduleType === 'INTERVAL' && (
            <TextInput
              label="実行間隔 (分)" type="number" value={def.intervalMinutes ?? ''}
              onChange={(v) => set('intervalMinutes')(v === '' ? null : Number(v))} disabled={!canEdit}
            />
          )}
          {def.scheduleType === 'DAILY' && (
            <TextInput label="実行時刻 (HH:mm)" value={def.dailyTime ?? ''} onChange={set('dailyTime')} placeholder="06:00" disabled={!canEdit} />
          )}
          <CheckBox label="発注データは取り込んだあと発注確定する" checked={def.autoPlaceOrder} onChange={set('autoPlaceOrder')} disabled={!canEdit} />
          <CheckBox label="検収データの仕訳を同時に転記する" checked={def.autoPost} onChange={set('autoPost')} disabled={!canEdit} />
          <TextInput label="通知先メール (, 区切り)" value={def.notifyEmail ?? ''} onChange={set('notifyEmail')} disabled={!canEdit} />
          <CheckBox label="成功したときも通知する" checked={def.notifyOnSuccess} onChange={set('notifyOnSuccess')} disabled={!canEdit} />
        </div>
      </Card>

      <Card title="ファイルレイアウト">
        <NoteBox title="取り込み先について">
          {targets.filter((t) => t.required).map((t) => t.name).join('、')} は必ず割り当ててください。
        </NoteBox>

        <div className="gridwrap">
          <table className="grid">
            <thead>
              <tr>
                <th style={{ width: 34 }}>No</th>
                <th style={{ width: 150 }}>項目名</th>
                <th style={{ width: 210 }}>取り込み先</th>
                {isFixed
                  ? (<><th style={{ width: 80 }} className="num">開始位置</th><th style={{ width: 70 }} className="num">文字数</th></>)
                  : <th style={{ width: 70 }} className="num">列位置</th>}
                <th style={{ width: 90 }}>型</th>
                <th style={{ width: 100 }}>日付書式</th>
                <th style={{ width: 55 }} className="center">必須</th>
                <th style={{ width: 110 }}>既定値</th>
                {canEdit && <th style={{ width: 40 }} />}
              </tr>
            </thead>
            <tbody>
              {def.fields.length === 0 ? (
                <tr><td className="empty" colSpan={10}>項目がありません。</td></tr>
              ) : def.fields.map((f, i) => (
                <tr key={i}>
                  <td className="center">{i + 1}</td>
                  <td><input className="cell" value={f.fieldName ?? ''} disabled={!canEdit} onChange={(e) => setField(i, 'fieldName', e.target.value)} /></td>
                  <td>
                    <select className="cell" value={f.targetField ?? ''} disabled={!canEdit} onChange={(e) => setField(i, 'targetField', e.target.value)}>
                      <option value="">選んでください</option>
                      {targets.map((t) => (
                        <option key={t.field} value={t.field}>{t.name}{t.required ? ' *' : ''}</option>
                      ))}
                    </select>
                  </td>
                  {isFixed ? (
                    <>
                      <td className="num"><input className="cell num" type="number" value={f.startPos ?? ''} disabled={!canEdit} onChange={(e) => setField(i, 'startPos', e.target.value === '' ? null : Number(e.target.value))} /></td>
                      <td className="num"><input className="cell num" type="number" value={f.fieldLength ?? ''} disabled={!canEdit} onChange={(e) => setField(i, 'fieldLength', e.target.value === '' ? null : Number(e.target.value))} /></td>
                    </>
                  ) : (
                    <td className="num"><input className="cell num" type="number" value={f.columnIndex ?? ''} disabled={!canEdit} onChange={(e) => setField(i, 'columnIndex', e.target.value === '' ? null : Number(e.target.value))} /></td>
                  )}
                  <td>
                    <select className="cell" value={f.dataType} disabled={!canEdit} onChange={(e) => setField(i, 'dataType', e.target.value)}>
                      {options.fieldTypes.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                  </td>
                  <td><input className="cell" value={f.fieldFormat ?? ''} placeholder="yyyyMMdd" disabled={!canEdit || f.dataType !== 'DATE'} onChange={(e) => setField(i, 'fieldFormat', e.target.value)} /></td>
                  <td className="center"><input type="checkbox" checked={!!f.isRequired} disabled={!canEdit} onChange={(e) => setField(i, 'isRequired', e.target.checked)} /></td>
                  <td><input className="cell" value={f.defaultValue ?? ''} disabled={!canEdit} onChange={(e) => setField(i, 'defaultValue', e.target.value)} /></td>
                  {canEdit && (
                    <td className="center">
                      <button
                        type="button" className="btn small"
                        onClick={() => setDef((x) => ({ ...x, fields: x.fields.filter((_, j) => j !== i) }))}
                      >
                        ×
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {canEdit && (
          <div style={{ marginTop: 8 }}>
            <button
              type="button" className="btn"
              onClick={() => setDef((x) => ({
                ...x,
                fields: [...x.fields, {
                  fieldName: '', targetField: '', columnIndex: x.fields.length,
                  startPos: null, fieldLength: null, dataType: 'STRING',
                  fieldFormat: null, isRequired: false, defaultValue: null,
                }],
              }))}
            >
              項目を追加
            </button>
          </div>
        )}
      </Card>

      {errors.length > 0 && (
        <WarnBox title="設定を確認してください">
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {errors.map((e, i) => <li key={i}>[{e.target}] {e.message}</li>)}
          </ul>
        </WarnBox>
      )}
      {warns.length > 0 && (
        <NoteBox title="確認">
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {warns.map((e, i) => <li key={i}>[{e.target}] {e.message}</li>)}
          </ul>
        </NoteBox>
      )}

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * 実行ログ
 *==========================================================*/

function LogTab() {
  const [filter, setFilter] = useState({ from: '', to: '', interfaceCode: '', failureOnly: false });
  const [openId, setOpenId] = useState(null);

  const { data: interfaces } = useAsync(() => api.get('/api/edi/interfaces'), []);
  const list = useAsync(() => api.get('/api/edi/jobs' + qs(filter)), [filter]);

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  return (
    <>
      <StatRow>
        <Stat label="実行回数" value={rows.length} format="qty" unit="回" />
        <Stat label="取込件数" value={rows.reduce((s, r) => s + r.successCount, 0)} format="qty" unit="件" />
        <Stat label="エラー件数" value={rows.reduce((s, r) => s + r.errorCount, 0)} format="qty" unit="件" />
        <Stat label="失敗した実行" value={rows.filter((r) => r.isFailure).length} format="qty" unit="回" />
      </StatRow>

      <Toolbar note="行をダブルクリックすると、ファイルごとの結果とエラー内容を見られます。">
        <DateInput label="実行日 (から)" value={filter.from} onChange={set('from')} />
        <DateInput label="実行日 (まで)" value={filter.to} onChange={set('to')} />
        <Select
          label="連携" value={filter.interfaceCode} onChange={set('interfaceCode')} empty="すべて"
          options={(interfaces ?? []).map((i) => ({ value: i.interfaceCode, label: i.interfaceName }))}
        />
        <CheckBox label="失敗したものだけ" checked={filter.failureOnly} onChange={set('failureOnly')} />
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.jobLogId}
          onActivate={(r) => setOpenId(r.jobLogId)}
          maxHeight="56vh"
          empty="実行ログがありません。"
          columns={[
            { key: 'startedAt', header: '開始', width: 145, format: 'datetime' },
            { key: 'interfaceName', header: '連携', width: 200 },
            { key: 'triggeredByName', header: '契機', width: 100 },
            {
              key: 'status', header: '結果', width: 95,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
            { key: 'fileCount', header: 'ファイル', width: 70, align: 'num' },
            { key: 'recordCount', header: '行', width: 60, align: 'num' },
            { key: 'successCount', header: '取込', width: 60, align: 'num' },
            { key: 'errorCount', header: 'エラー', width: 65, align: 'num' },
            { key: 'message', header: 'メッセージ' },
          ]}
        />
      )}

      {openId && <JobModal jobLogId={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}

function JobModal({ jobLogId, onClose }) {
  const job = useAsync(() => api.get(`/api/edi/jobs/${jobLogId}`), [jobLogId]);
  const act = useAction(async () => { await job.reload(); });

  const j = job.data;

  return (
    <Modal title="EDI 実行ログ" onClose={onClose} width={960}
      footer={<button type="button" className="btn" onClick={onClose}>閉じる</button>}>
      {job.loading ? <Loading /> : !j ? <ErrorText>{job.error}</ErrorText> : (
        <>
          <dl className="kv" style={{ marginBottom: 12 }}>
            <dt>連携</dt><dd>{j.interfaceName} ({j.interfaceCode})</dd>
            <dt>契機</dt><dd>{j.triggeredByName}{j.runByName ? ` / ${j.runByName}` : ''}</dd>
            <dt>開始 〜 終了</dt><dd>{dateTime(j.startedAt)} 〜 {dateTime(j.finishedAt)}</dd>
            <dt>結果</dt><dd><StatusBadge status={j.status} label={j.statusName} /></dd>
            <dt>件数</dt>
            <dd className="num">
              ファイル {j.fileCount} / 行 {j.recordCount} / 取込 {j.successCount} / エラー {j.errorCount}
            </dd>
            <dt>メッセージ</dt><dd>{j.message}</dd>
          </dl>

          {j.files.map((f) => (
            <Card key={f.fileLogId} title={`${f.fileName} (${f.statusName})`}>
              <dl className="kv" style={{ marginBottom: 8 }}>
                <dt>件数</dt>
                <dd className="num">行 {f.recordCount} / 取込 {f.successCount} / エラー {f.errorCount}</dd>
                <dt>サイズ</dt><dd className="num">{money(f.fileSize)} バイト</dd>
                {f.sha256 && (<><dt>SHA-256</dt><dd style={{ fontFamily: 'var(--mono)', fontSize: 11 }}>{f.sha256}</dd></>)}
                {f.archivedPath && (<><dt>移動先</dt><dd>{f.archivedPath}</dd></>)}
                {f.message && (<><dt>メッセージ</dt><dd>{f.message}</dd></>)}
              </dl>

              {f.errors.length > 0 && (
                <DataGrid
                  rows={f.errors}
                  rowKey={(e) => e.ediErrorId}
                  maxHeight={240}
                  columns={[
                    { key: 'lineNo', header: '行', width: 55, align: 'num' },
                    { key: 'fieldName', header: '項目', width: 150 },
                    { key: 'message', header: '内容', width: 280 },
                    { key: 'rawValue', header: '元の値' },
                  ]}
                />
              )}
            </Card>
          ))}

          {j.notifications?.length > 0 && (
            <Card title="通知">
              <DataGrid
                rows={j.notifications}
                rowKey={(n) => n.notificationId}
                columns={[
                  { key: 'toAddress', header: '宛先', width: 220 },
                  { key: 'statusName', header: '状態', width: 90 },
                  { key: 'sentAt', header: '送信日時', width: 145, format: 'datetime' },
                  { key: 'errorMessage', header: 'エラー' },
                  {
                    key: 'resend', header: '', width: 70,
                    render: (n) => (
                      <button
                        type="button" className="btn small" disabled={act.busy}
                        onClick={() => act.run(() => api.post(`/api/edi/notifications/${n.notificationId}/resend`))}
                      >
                        再送
                      </button>
                    ),
                  },
                ]}
              />
              <ErrorText>{act.error}</ErrorText>
            </Card>
          )}
        </>
      )}
    </Modal>
  );
}

function emptyDef(user) {
  return {
    interfaceCode: '', interfaceName: '', description: '',
    direction: 'INBOUND', dataType: 'PURCHASE_ORDER', partnerCode: '',
    fileFormat: 'CSV', fileEncoding: 'UTF-8', delimiter: ',', quoteChar: '"',
    hasHeaderLine: true, skipLines: 0, skipFooterLines: 0,
    sourceType: 'LOCAL_FOLDER', sourcePath: '', filePattern: '*.csv',
    afterAction: 'MOVE', archivePath: '',
    scheduleType: 'MANUAL', intervalMinutes: null, dailyTime: '',
    autoPost: false, autoPlaceOrder: false, runAsUserId: user.userId,
    notifyEmail: '', notifyOnSuccess: false, isActive: true, displayOrder: 0,
    fields: [],
  };
}
