/**
 * 掲示板。
 *
 * 掲示ごとに宛先 (全社 / 部門 / ロール / 個人) を複数持たせ、
 * そのいずれかに当てはまる利用者にだけ届く。
 * 誰が読んだかを記録するので、規程の周知などでは既読率を確認できる。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { percent, today } from '../lib/format.js';
import {
  Card, CheckBox, ConfirmModal, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox,
  PageHead, Select, Stat, StatRow, StatusBadge, TextArea, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

const CATEGORIES = [
  { value: 'NOTICE', label: 'お知らせ' },
  { value: 'RULE', label: '規程・通達' },
  { value: 'SYSTEM', label: 'システム連絡' },
  { value: 'EVENT', label: '行事' },
  { value: 'OTHER', label: 'その他' },
];

const IMPORTANCES = [
  { value: 'NORMAL', label: '通常' },
  { value: 'HIGH', label: '重要' },
  { value: 'URGENT', label: '緊急' },
];

const STATUSES = [
  { value: 'DRAFT', label: '下書き' },
  { value: 'PUBLISHED', label: '掲載中' },
  { value: 'CLOSED', label: '掲載終了' },
];

const ROLES = [
  { value: 'EMPLOYEE', label: '一般社員' },
  { value: 'MANAGER', label: '部門長' },
  { value: 'ACCOUNTING', label: '経理' },
  { value: 'EXECUTIVE', label: '役員' },
  { value: 'ADMIN', label: 'システム管理者' },
];

function canEdit(user) {
  return user.isAccountingStaff || ['MANAGER', 'EXECUTIVE'].includes(user.roleCode);
}

export default function BoardView() {
  const { user } = useSession();

  const [filter, setFilter] = useState({
    mineOnly: true, status: 'PUBLISHED', category: '', importance: '',
    unreadOnly: false, includeExpired: false, keyword: '',
  });

  const [reading, setReading] = useState(null);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [message, setMessage] = useState('');

  const list = useAsync(() => api.get('/api/board/bulletins' + qs(filter)), [filter, message]);
  const act = useAction(async () => { await list.reload(); });

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));
  const editable = canEdit(user);

  const unread = rows.filter((r) => !r.isRead && r.isPublished);

  async function open(b) {
    const full = await api.get(`/api/board/bulletins/${b.bulletinId}`);
    setReading(full);

    if (!b.isRead && b.isPublished) {
      await api.post(`/api/board/bulletins/${b.bulletinId}/read`);
      list.reload();
    }
  }

  return (
    <>
      <PageHead
        title="掲示板"
        description="全社・部門・ロール・個人あての掲示を読みます。開くと既読になります。"
      />

      {unread.length > 0 && (
        <NoteBox title={`未読の掲示が ${unread.length} 件あります`}>
          {unread.slice(0, 3).map((b) => b.title).join('、')}
          {unread.length > 3 ? ' ほか' : ''}。
        </NoteBox>
      )}

      {message && <NoteBox title="実行しました">{message}</NoteBox>}

      <Toolbar note="行をクリックすると本文を開きます。">
        <CheckBox label="自分あてだけ" checked={filter.mineOnly} onChange={set('mineOnly')} />
        <CheckBox label="未読だけ" checked={filter.unreadOnly} onChange={set('unreadOnly')} />
        <Select label="状態" value={filter.status} onChange={set('status')} empty="すべて" options={STATUSES} />
        <Select label="分類" value={filter.category} onChange={set('category')} empty="すべて" options={CATEGORIES} />
        <Select label="重要度" value={filter.importance} onChange={set('importance')} empty="すべて" options={IMPORTANCES} />
        <TextInput label="件名・本文" value={filter.keyword} onChange={set('keyword')} placeholder="部分一致" />
        <CheckBox label="期限切れも表示" checked={filter.includeExpired} onChange={set('includeExpired')} />
        {editable && (
          <button
            type="button" className="btn primary"
            onClick={() => api.get('/api/board/bulletins/new').then(setEditing)}
          >
            掲示を作成
          </button>
        )}
      </Toolbar>

      <ErrorText>{list.error || act.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <>
          <StatRow>
            <Stat label="表示中" value={rows.length} format="qty" unit="件" />
            <Stat label="未読" value={unread.length} format="qty" unit="件" />
            <Stat label="掲載中" value={rows.filter((r) => r.isPublished).length} format="qty" unit="件" />
          </StatRow>

          <DataGrid
            rows={rows}
            rowKey={(r) => r.bulletinId}
            onSelect={open}
            maxHeight="56vh"
            empty="条件に合う掲示がありません。"
            columns={[
              {
                key: 'isRead', header: '', width: 40, align: 'center',
                render: (r) => (r.isRead || !r.isPublished ? '' : <b className="minus">●</b>),
              },
              {
                key: 'isPinned', header: '', width: 34, align: 'center',
                render: (r) => (r.isPinned ? '📌' : ''),
              },
              {
                key: 'importance', header: '重要度', width: 70,
                render: (r) => (r.importance === 'NORMAL'
                  ? '通常'
                  : <span className="minus"><b>{r.importanceName}</b></span>),
              },
              { key: 'categoryName', header: '分類', width: 100 },
              { key: 'title', header: '件名', width: 320 },
              {
                key: 'targets', header: '宛先', width: 190,
                render: (r) => (r.targets ?? [])
                  .map((t) => (t.targetType === 'ALL' ? '全社' : `${t.targetName ?? t.targetKey}`))
                  .join('、'),
              },
              { key: 'publishFrom', header: '掲載開始', width: 105, format: 'date' },
              { key: 'publishTo', header: '掲載終了', width: 105, format: 'date' },
              {
                key: 'status', header: '状態', width: 85,
                render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
              },
              { key: 'createdByName', header: '作成者', width: 110 },
              { key: 'readCount', header: '既読', width: 65, align: 'num' },
            ]}
          />
        </>
      )}

      {reading && (
        <ReadModal
          bulletin={reading}
          editable={editable}
          onClose={() => setReading(null)}
          onEdit={() => { setEditing(reading); setReading(null); }}
          onDelete={() => { setDeleting(reading); setReading(null); }}
          onChanged={(note) => { setMessage(note); setReading(null); }}
        />
      )}

      {editing && (
        <EditModal
          bulletin={editing}
          onClose={() => setEditing(null)}
          onSaved={(note) => { setMessage(note); setEditing(null); }}
        />
      )}

      {deleting && (
        <ConfirmModal
          title="掲示を削除します"
          message={`${deleting.title} を削除します。既読の記録もあわせて消えます。`}
          danger
          onClose={() => setDeleting(null)}
          onConfirm={() => act.run(async () => {
            await api.del(`/api/board/bulletins/${deleting.bulletinId}`);
            setMessage('掲示を削除しました。');
            setDeleting(null);
          })}
        />
      )}
    </>
  );
}

/*============================================================
 * 本文を読む
 *==========================================================*/

function ReadModal({ bulletin, editable, onClose, onEdit, onDelete, onChanged }) {
  const b = bulletin;
  const [showReaders, setShowReaders] = useState(false);

  const act = useAction(async () => {});

  const readers = useAsync(
    () => (showReaders ? api.get(`/api/board/bulletins/${b.bulletinId}/readers`) : Promise.resolve(null)),
    [showReaders, b.bulletinId]);

  const rate = b.targetUserCount > 0
    ? Math.round(b.readCount / b.targetUserCount * 1000) / 10 : 0;

  return (
    <Modal
      title={b.title}
      onClose={onClose}
      width={820}
      footer={(
        <>
          {editable && !b.isClosed && (
            <button type="button" className="btn" style={{ marginRight: 'auto' }} onClick={onEdit}>
              編集
            </button>
          )}
          {editable && (
            <button type="button" className="btn danger" onClick={onDelete}>削除</button>
          )}
          <button type="button" className="btn primary" onClick={onClose}>閉じる</button>
        </>
      )}
    >
      <div className="kv">
        <dt>分類・重要度</dt>
        <dd>
          {b.categoryName} ／ {b.importance === 'NORMAL'
            ? b.importanceName : <b className="minus">{b.importanceName}</b>}
          {b.requiresAck ? '　（既読の確認を求めています）' : ''}
        </dd>
        <dt>掲載期間</dt>
        <dd>{b.publishFrom} 〜 {b.publishTo ?? '期限なし'}</dd>
        <dt>宛先</dt>
        <dd>
          {(b.targets ?? [])
            .map((t) => (t.targetType === 'ALL'
              ? '全社'
              : `${t.targetTypeName}：${t.targetName ?? t.targetKey}`))
            .join('、')}
        </dd>
        <dt>作成</dt>
        <dd>{b.createdByName}　{b.createdAt}</dd>
        <dt>既読</dt>
        <dd>
          {b.readCount} / {b.targetUserCount} 名（{percent(rate)}）
          <button
            type="button" className="btn small" style={{ marginLeft: 8 }}
            onClick={() => setShowReaders((v) => !v)}
          >
            {showReaders ? '閉じる' : '内訳を見る'}
          </button>
        </dd>
      </div>

      {showReaders && (
        readers.loading ? <Loading /> : readers.data && (
          <div className="tile-row" style={{ marginTop: 10 }}>
            <Card title={`既読 (${readers.data.read.length} 名)`} style={{ flex: 1, minWidth: 260 }}>
              <div style={{ maxHeight: 180, overflowY: 'auto', fontSize: 13 }}>
                {readers.data.read.length === 0 ? '—' : readers.data.read.map((u, i) => (
                  <div key={i}>{u.deptName} {u.userName}　<span style={{ color: 'var(--sub)' }}>{u.readAt}</span></div>
                ))}
              </div>
            </Card>
            <Card title={`未読 (${readers.data.unread.length} 名)`} style={{ flex: 1, minWidth: 260 }}>
              <div style={{ maxHeight: 180, overflowY: 'auto', fontSize: 13 }}>
                {readers.data.unread.length === 0 ? '全員が読みました。' : readers.data.unread.map((u, i) => (
                  <div key={i}>{u.deptName} {u.userName}</div>
                ))}
              </div>
            </Card>
          </div>
        )
      )}

      <Card title="本文" style={{ marginTop: 10 }}>
        <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.8 }}>{b.body}</div>
      </Card>

      {editable && (
        <Toolbar note="掲載を終了しても記録は残ります。">
          {!b.isPublished && !b.isClosed && (
            <button
              type="button" className="btn primary" disabled={act.busy}
              onClick={() => act.run(async () => {
                await api.post(`/api/board/bulletins/${b.bulletinId}/publish`);
                onChanged('掲示を公開しました。');
              })}
            >
              公開する
            </button>
          )}
          {b.isPublished && (
            <>
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => act.run(async () => {
                  await api.post(`/api/board/bulletins/${b.bulletinId}/unpublish`);
                  onChanged('下書きに戻しました。');
                })}
              >
                下書きに戻す
              </button>
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => act.run(async () => {
                  await api.post(`/api/board/bulletins/${b.bulletinId}/close`);
                  onChanged('掲載を終了しました。');
                })}
              >
                掲載を終了
              </button>
            </>
          )}
        </Toolbar>
      )}

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * 編集
 *==========================================================*/

function EditModal({ bulletin, onClose, onSaved }) {
  const [b, setB] = useState(bulletin);
  const [issues, setIssues] = useState([]);
  const [adding, setAdding] = useState({ targetType: 'DEPT', targetKey: '' });

  const act = useAction(async () => {});
  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);

  const set = (k) => (v) => setB((x) => ({ ...x, [k]: v }));

  const errors = issues.filter((i) => i.isError);
  const warnings = issues.filter((i) => !i.isError);

  const keyOptions = adding.targetType === 'DEPT'
    ? (lookups?.departments ?? []).filter((d) => d.deptCode !== '*')
      .map((d) => ({ value: d.deptCode, label: d.deptName }))
    : adding.targetType === 'ROLE'
      ? ROLES
      : (lookups?.users ?? []).map((u) => ({
        value: String(u.userId), label: `${u.userName} (${u.deptName})`,
      }));

  function addTarget() {
    if (adding.targetType !== 'ALL' && !adding.targetKey) return;

    const label = adding.targetType === 'ALL' ? null
      : keyOptions.find((o) => o.value === adding.targetKey)?.label ?? adding.targetKey;

    if (b.targets.some((t) => t.targetType === adding.targetType
      && String(t.targetKey ?? '') === String(adding.targetKey ?? ''))) return;

    setB((x) => ({
      ...x,
      targets: [...x.targets, {
        targetType: adding.targetType,
        targetTypeName: { ALL: '全社', DEPT: '部門', ROLE: 'ロール', USER: '個人' }[adding.targetType],
        targetKey: adding.targetType === 'ALL' ? null : adding.targetKey,
        targetName: label,
      }],
    }));
    setAdding((x) => ({ ...x, targetKey: '' }));
  }

  async function save() {
    const found = await api.post('/api/board/bulletins/validate', b);
    setIssues(found);
    if (found.some((i) => i.isError)) return;

    const saved = await api.post('/api/board/bulletins', b);
    onSaved(`${saved.title} を保存しました。`);
  }

  return (
    <Modal
      title={b.bulletinId ? `掲示の編集　${b.title}` : '掲示の作成'}
      onClose={onClose}
      width={820}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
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

      <TextInput label="件名" value={b.title} onChange={set('title')} maxLength={120} />

      <div className="formgrid">
        <Select label="分類" value={b.category} onChange={set('category')} options={CATEGORIES} />
        <Select label="重要度" value={b.importance} onChange={set('importance')} options={IMPORTANCES} />
        <DateInput label="掲載開始" value={b.publishFrom ?? today()} onChange={set('publishFrom')} />
        <DateInput label="掲載終了" value={b.publishTo ?? ''} onChange={(v) => set('publishTo')(v || null)} />
      </div>

      <div className="check-list">
        <CheckBox label="先頭に固定する" checked={b.isPinned} onChange={set('isPinned')} />
        <CheckBox label="既読の確認を求める" checked={b.requiresAck} onChange={set('requiresAck')} />
      </div>

      <TextArea label="本文" value={b.body} onChange={set('body')} rows={10} />

      <Card title="宛先">
        <Toolbar note="全社を入れると、他の宛先は効果がありません。">
          <Select
            label="種類" value={adding.targetType}
            onChange={(v) => setAdding({ targetType: v, targetKey: '' })}
            options={[
              { value: 'ALL', label: '全社' },
              { value: 'DEPT', label: '部門' },
              { value: 'ROLE', label: 'ロール' },
              { value: 'USER', label: '個人' },
            ]}
          />
          {adding.targetType !== 'ALL' && (
            <Select
              label="対象" value={adding.targetKey} empty="選んでください"
              onChange={(v) => setAdding((x) => ({ ...x, targetKey: v }))}
              options={keyOptions} style={{ minWidth: 220 }}
            />
          )}
          <button type="button" className="btn" onClick={addTarget}>追加</button>
        </Toolbar>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {b.targets.length === 0 && <span style={{ color: 'var(--sub)' }}>宛先がありません。</span>}
          {b.targets.map((t, i) => (
            <span
              key={i}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 6,
                border: '1px solid var(--border)', borderRadius: 3, padding: '2px 4px 2px 8px',
                background: 'var(--paper)',
              }}
            >
              {t.targetType === 'ALL' ? '全社' : `${t.targetTypeName}：${t.targetName ?? t.targetKey}`}
              <button
                type="button" className="btn small"
                onClick={() => setB((x) => ({ ...x, targets: x.targets.filter((_, n) => n !== i) }))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      </Card>

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}
