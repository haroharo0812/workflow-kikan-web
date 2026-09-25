/**
 * マスタ保守。
 *
 * 勘定科目・部門・利用者・取引先・経費費目・承認ルート・申請種別・
 * システム設定・業態・機能表示設定を 1 つの画面でタブに分けて扱う。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { money } from '../lib/format.js';
import {
  Card, CheckBox, DataGrid, ErrorText, Loading, Modal, NoteBox, NumberInput, PageHead,
  Select, StatusBadge, Tabs, TextArea, TextInput, Toolbar,
} from '../components/ui.jsx';

const TABS = [
  { key: 'account', label: '勘定科目' },
  { key: 'dept', label: '部門' },
  { key: 'user', label: '利用者' },
  { key: 'partner', label: '取引先' },
  { key: 'category', label: '経費費目' },
  { key: 'tax', label: '税区分' },
  { key: 'rule', label: '承認ルート' },
  { key: 'reqtype', label: '申請種別' },
  { key: 'feature', label: '機能表示設定' },
  { key: 'config', label: 'システム設定' },
];

export default function MasterView() {
  const { user } = useSession();
  const [tab, setTab] = useState('account');

  return (
    <>
      <PageHead
        title="マスタ保守"
        description="業務の土台になるコードと設定です。変更は監査ログに残ります。"
      />
      {!user.isAdmin && (
        <NoteBox title="参照のみ">
          変更できるのはシステム管理者だけです。内容の確認はどなたでもできます。
        </NoteBox>
      )}
      <Tabs tabs={TABS} active={tab} onChange={setTab} />

      {tab === 'account' && <AccountTab canEdit={user.isAdmin} />}
      {tab === 'dept' && <DeptTab canEdit={user.isAdmin} />}
      {tab === 'user' && <UserTab canEdit={user.isAdmin} />}
      {tab === 'partner' && <PartnerTab canEdit={user.isAdmin || user.isAccountingStaff} />}
      {tab === 'category' && <CategoryTab canEdit={user.isAdmin} />}
      {tab === 'tax' && <TaxTab />}
      {tab === 'rule' && <RuleTab />}
      {tab === 'reqtype' && <RequestTypeTab />}
      {tab === 'feature' && <FeatureTab canEdit={user.isAdmin} />}
      {tab === 'config' && <ConfigTab canEdit={user.isAdmin} />}
    </>
  );
}

/*============================================================
 * 勘定科目
 *==========================================================*/

function AccountTab({ canEdit }) {
  const [showAll, setShowAll] = useState(false);
  const { data, error, loading, reload } = useAsync(
    () => api.get(`/api/master/accounts${qs({ all: showAll, includeSummary: true })}`), [showAll]);
  const [edit, setEdit] = useState(null);

  if (loading) return <Loading />;
  if (error) return <ErrorText>{error}</ErrorText>;

  return (
    <>
      <Toolbar note={`${data.length} 件`}>
        {canEdit && (
          <button type="button" className="btn primary" onClick={() => setEdit(newAccount())}>
            新規作成
          </button>
        )}
        <CheckBox label="無効も表示" checked={showAll} onChange={setShowAll} />
      </Toolbar>

      <DataGrid
        rows={data}
        rowKey={(r) => r.accountCode}
        onActivate={canEdit ? setEdit : undefined}
        columns={[
          { key: 'accountCode', header: 'コード', width: 90 },
          { key: 'accountName', header: '科目名', width: 200 },
          { key: 'accountTypeName', header: '区分', width: 70 },
          {
            key: 'normalBalance', header: '正常残高', width: 80, align: 'center',
            render: (r) => (r.normalBalance === 'D' ? '借方' : '貸方'),
          },
          { key: 'statementType', header: '帳票', width: 60, align: 'center' },
          { key: 'bsCategory', header: 'BS区分', width: 80 },
          { key: 'plCategory', header: 'PL区分', width: 80 },
          {
            key: 'requiresDept', header: '部門必須', width: 80, align: 'center',
            render: (r) => (r.requiresDept ? '○' : ''),
          },
          {
            key: 'requiresPartner', header: '取引先必須', width: 90, align: 'center',
            render: (r) => (r.requiresPartner ? '○' : ''),
          },
          {
            key: 'costBehavior', header: '費用の性質', width: 90,
            render: (r) => ({ VARIABLE: '変動費', FIXED: '固定費' }[r.costBehavior] ?? ''),
          },
          {
            key: 'isActive', header: '状態', width: 70, align: 'center',
            render: (r) => (r.isActive ? '' : <StatusBadge status="CANCELED" label="無効" />),
          },
        ]}
      />

      {edit && (
        <AccountEditor
          value={edit}
          onClose={() => setEdit(null)}
          onSaved={async () => { setEdit(null); await reload(); }}
        />
      )}
    </>
  );
}

function newAccount() {
  return {
    isNew: true, accountCode: '', accountName: '', accountKana: '',
    accountType: 5, normalBalance: 'D', statementType: 'PL',
    bsCategory: '', plCategory: '', displayOrder: 0,
    requiresDept: false, requiresPartner: false, isTaxAccount: false, isControl: false,
    isActive: true, costBehavior: 'NONE',
  };
}

function AccountEditor({ value, onClose, onSaved }) {
  const [a, setA] = useState(value);
  const { busy, error, run } = useAction();
  const set = (k) => (v) => setA((x) => ({ ...x, [k]: v }));

  const save = () => run(async () => {
    if (a.isNew) await api.post('/api/master/accounts', a);
    else await api.put(`/api/master/accounts/${encodeURIComponent(a.accountCode)}`, a);
    await onSaved();
  });

  return (
    <Modal
      title={a.isNew ? '勘定科目の追加' : `勘定科目 ${a.accountCode}`}
      onClose={onClose}
      width={720}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button type="button" className="btn primary" onClick={save} disabled={busy}>保存</button>
        </>
      )}
    >
      <div className="formgrid">
        <TextInput label="科目コード" value={a.accountCode} onChange={set('accountCode')} readOnly={!a.isNew} />
        <TextInput label="科目名" value={a.accountName} onChange={set('accountName')} />
        <TextInput label="カナ" value={a.accountKana} onChange={set('accountKana')} />
        <Select
          label="区分" value={String(a.accountType)}
          onChange={(v) => set('accountType')(Number(v))}
          options={[
            { value: '1', label: '1 資産' }, { value: '2', label: '2 負債' },
            { value: '3', label: '3 純資産' }, { value: '4', label: '4 収益' },
            { value: '5', label: '5 費用' },
          ]}
        />
        <Select
          label="正常残高" value={a.normalBalance} onChange={set('normalBalance')}
          options={[{ value: 'D', label: '借方' }, { value: 'C', label: '貸方' }]}
        />
        <Select
          label="表示帳票" value={a.statementType} onChange={set('statementType')}
          options={[{ value: 'BS', label: '貸借対照表' }, { value: 'PL', label: '損益計算書' }]}
        />
        <TextInput label="BS区分" value={a.bsCategory} onChange={set('bsCategory')} />
        <TextInput label="PL区分" value={a.plCategory} onChange={set('plCategory')} />
        <NumberInput label="表示順" value={a.displayOrder} onChange={set('displayOrder')} />
        <Select
          label="費用の性質" value={a.costBehavior} onChange={set('costBehavior')}
          options={[
            { value: 'NONE', label: '区分しない' },
            { value: 'VARIABLE', label: '変動費' },
            { value: 'FIXED', label: '固定費' },
          ]}
        />
      </div>

      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 14 }}>
        <CheckBox label="部門が必須" checked={a.requiresDept} onChange={set('requiresDept')} />
        <CheckBox label="取引先が必須" checked={a.requiresPartner} onChange={set('requiresPartner')} />
        <CheckBox label="消費税の科目" checked={a.isTaxAccount} onChange={set('isTaxAccount')} />
        <CheckBox label="統制科目" checked={a.isControl} onChange={set('isControl')} />
        <CheckBox label="有効" checked={a.isActive} onChange={set('isActive')} />
      </div>

      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * 部門
 *==========================================================*/

function DeptTab({ canEdit }) {
  const { data, error, loading, reload } = useAsync(
    () => api.get('/api/master/departments?all=1&includeCommon=1'), []);
  const [edit, setEdit] = useState(null);

  if (loading) return <Loading />;
  if (error) return <ErrorText>{error}</ErrorText>;

  return (
    <>
      <Toolbar note={`${data.length} 件`}>
        {canEdit && (
          <button
            type="button" className="btn primary"
            onClick={() => setEdit({ isNew: true, deptCode: '', deptName: '', displayOrder: 0, isActive: true })}
          >
            新規作成
          </button>
        )}
      </Toolbar>

      <DataGrid
        rows={data}
        rowKey={(r) => r.deptCode}
        onActivate={canEdit ? setEdit : undefined}
        columns={[
          { key: 'deptCode', header: '部門コード', width: 110 },
          { key: 'deptName', header: '部門名', width: 220 },
          { key: 'parentDeptCode', header: '上位部門', width: 110 },
          { key: 'managerUserId', header: '部門長', width: 90, align: 'num' },
          { key: 'displayOrder', header: '表示順', width: 80, align: 'num' },
          {
            key: 'isActive', header: '状態', width: 70, align: 'center',
            render: (r) => (r.isActive ? '' : <StatusBadge status="CANCELED" label="無効" />),
          },
        ]}
      />

      {edit && (
        <DeptEditor
          value={edit}
          onClose={() => setEdit(null)}
          onSaved={async () => { setEdit(null); await reload(); }}
        />
      )}
    </>
  );
}

function DeptEditor({ value, onClose, onSaved }) {
  const [d, setD] = useState(value);
  const { busy, error, run } = useAction();
  const set = (k) => (v) => setD((x) => ({ ...x, [k]: v }));

  const { data: users } = useAsync(() => api.get('/api/master/users'), []);

  const save = () => run(async () => {
    if (d.isNew) await api.post('/api/master/departments', d);
    else await api.put(`/api/master/departments/${encodeURIComponent(d.deptCode)}`, d);
    await onSaved();
  });

  return (
    <Modal
      title={d.isNew ? '部門の追加' : `部門 ${d.deptCode}`}
      onClose={onClose}
      width={560}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button type="button" className="btn primary" onClick={save} disabled={busy}>保存</button>
        </>
      )}
    >
      <div className="formgrid">
        <TextInput label="部門コード" value={d.deptCode} onChange={set('deptCode')} readOnly={!d.isNew} />
        <TextInput label="部門名" value={d.deptName} onChange={set('deptName')} />
        <TextInput label="上位部門コード" value={d.parentDeptCode} onChange={set('parentDeptCode')} />
        <Select
          label="部門長"
          value={d.managerUserId ? String(d.managerUserId) : ''}
          onChange={(v) => set('managerUserId')(v ? Number(v) : null)}
          empty="（なし）"
          options={(users ?? []).map((u) => ({ value: String(u.userId), label: u.userName }))}
        />
        <NumberInput label="表示順" value={d.displayOrder} onChange={set('displayOrder')} />
      </div>
      <div style={{ marginTop: 12 }}>
        <CheckBox label="有効" checked={d.isActive} onChange={set('isActive')} />
      </div>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * 利用者
 *==========================================================*/

function UserTab({ canEdit }) {
  const [showAll, setShowAll] = useState(true);
  const { data, error, loading, reload } = useAsync(
    () => api.get(`/api/master/users${qs({ all: showAll })}`), [showAll]);
  const [edit, setEdit] = useState(null);
  const [reset, setReset] = useState(null);

  if (loading) return <Loading />;
  if (error) return <ErrorText>{error}</ErrorText>;

  return (
    <>
      <Toolbar note={`${data.length} 名`}>
        {canEdit && (
          <button
            type="button" className="btn primary"
            onClick={() => setEdit({
              isNew: true, loginId: '', userName: '', roleCode: 'EMPLOYEE',
              deptCode: '', email: '', isActive: true, initialPassword: '',
            })}
          >
            新規作成
          </button>
        )}
        <CheckBox label="無効も表示" checked={showAll} onChange={setShowAll} />
      </Toolbar>

      <DataGrid
        rows={data}
        rowKey={(r) => r.userId}
        onActivate={canEdit ? setEdit : undefined}
        columns={[
          { key: 'userId', header: 'ID', width: 60, align: 'num' },
          { key: 'loginId', header: 'ログインID', width: 120 },
          { key: 'userName', header: '氏名', width: 160 },
          { key: 'roleName', header: 'ロール', width: 110 },
          { key: 'deptName', header: '部門', width: 130 },
          { key: 'email', header: 'メール', width: 220 },
          {
            key: 'hasEntraLink', header: 'Entra', width: 70, align: 'center',
            render: (r) => (r.hasEntraLink ? <StatusBadge status="DONE" label="紐づけ済" /> : ''),
          },
          {
            key: 'isActive', header: '状態', width: 70, align: 'center',
            render: (r) => (r.isActive ? '' : <StatusBadge status="CANCELED" label="無効" />),
          },
          {
            key: 'ops', header: '', width: 160,
            render: (r) => (canEdit ? (
              <button type="button" className="btn small" onClick={(e) => { e.stopPropagation(); setReset(r); }}>
                パスワード初期化
              </button>
            ) : null),
          },
        ]}
      />

      {edit && (
        <UserEditor
          value={edit}
          onClose={() => setEdit(null)}
          onSaved={async () => { setEdit(null); await reload(); }}
        />
      )}
      {reset && (
        <PasswordResetDialog
          target={reset}
          onClose={() => setReset(null)}
          onDone={async () => { setReset(null); await reload(); }}
        />
      )}
    </>
  );
}

function UserEditor({ value, onClose, onSaved }) {
  const [u, setU] = useState(value);
  const { busy, error, run } = useAction();
  const set = (k) => (v) => setU((x) => ({ ...x, [k]: v }));
  const { data: depts } = useAsync(() => api.get('/api/master/departments?includeCommon=1'), []);

  const save = () => run(async () => {
    if (u.isNew) await api.post('/api/master/users', u);
    else await api.put(`/api/master/users/${u.userId}`, u);
    await onSaved();
  });

  return (
    <Modal
      title={u.isNew ? '利用者の追加' : `利用者 ${u.loginId}`}
      onClose={onClose}
      width={720}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button type="button" className="btn primary" onClick={save} disabled={busy}>保存</button>
        </>
      )}
    >
      <div className="formgrid">
        <TextInput label="ログインID" value={u.loginId} onChange={set('loginId')} readOnly={!u.isNew} />
        <TextInput label="氏名" value={u.userName} onChange={set('userName')} />
        <Select
          label="ロール" value={u.roleCode} onChange={set('roleCode')}
          options={[
            { value: 'EMPLOYEE', label: '一般' },
            { value: 'MANAGER', label: '部門長' },
            { value: 'ACCOUNTING', label: '経理' },
            { value: 'EXECUTIVE', label: '役員' },
            { value: 'ADMIN', label: 'システム管理者' },
          ]}
        />
        <Select
          label="部門" value={u.deptCode} onChange={set('deptCode')} empty="（選択）"
          options={(depts ?? []).map((d) => ({ value: d.deptCode, label: `${d.deptCode} ${d.deptName}` }))}
        />
        <TextInput label="メール" value={u.email} onChange={set('email')} />
        {u.isNew && (
          <TextInput
            label="初期パスワード" type="password"
            value={u.initialPassword} onChange={set('initialPassword')}
          />
        )}
      </div>

      <h3 style={{ fontSize: 13, marginTop: 18, marginBottom: 6 }}>振込先（経費の精算に使います）</h3>
      <div className="formgrid">
        <TextInput label="銀行コード" value={u.bankCode} onChange={set('bankCode')} />
        <TextInput label="支店コード" value={u.branchCode} onChange={set('branchCode')} />
        <Select
          label="預金種別" value={u.bankAccountType} onChange={set('bankAccountType')} empty="（未設定）"
          options={[{ value: '1', label: '普通' }, { value: '2', label: '当座' }]}
        />
        <TextInput label="口座番号" value={u.bankAccountNo} onChange={set('bankAccountNo')} />
        <TextInput label="口座名義 (カナ)" value={u.bankAccountKana} onChange={set('bankAccountKana')} />
      </div>

      <div style={{ marginTop: 12 }}>
        <CheckBox label="有効" checked={u.isActive} onChange={set('isActive')} />
      </div>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

function PasswordResetDialog({ target, onClose, onDone }) {
  const [pw, setPw] = useState('');
  const { busy, error, run } = useAction();

  return (
    <Modal
      title={`${target.userName} のパスワード初期化`}
      onClose={onClose}
      width={480}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={busy}
            onClick={() => run(async () => {
              await api.post(`/api/master/users/${target.userId}/reset-password`, { newPassword: pw });
              await onDone();
            })}
          >
            初期化する
          </button>
        </>
      )}
    >
      <p style={{ marginTop: 0 }}>
        8文字以上で、英大文字・英小文字・数字・記号のうち3種類以上を含めてください。
      </p>
      <TextInput label="新しいパスワード" type="password" value={pw} onChange={setPw} />
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * 取引先
 *==========================================================*/

function PartnerTab({ canEdit }) {
  const [showAll, setShowAll] = useState(false);
  const { data, error, loading, reload } = useAsync(
    () => api.get(`/api/master/partners${qs({ all: showAll })}`), [showAll]);
  const [edit, setEdit] = useState(null);

  if (loading) return <Loading />;
  if (error) return <ErrorText>{error}</ErrorText>;

  return (
    <>
      <Toolbar note={`${data.length} 件`}>
        {canEdit && (
          <button
            type="button" className="btn primary"
            onClick={() => setEdit({ isNew: true, partnerCode: '', partnerName: '', isActive: true })}
          >
            新規作成
          </button>
        )}
        <CheckBox label="無効も表示" checked={showAll} onChange={setShowAll} />
      </Toolbar>

      <DataGrid
        rows={data}
        rowKey={(r) => r.partnerCode}
        onActivate={canEdit ? setEdit : undefined}
        columns={[
          { key: 'partnerCode', header: 'コード', width: 90 },
          { key: 'partnerName', header: '取引先名', width: 240 },
          {
            key: 'invoiceRegNo', header: 'インボイス登録番号', width: 170,
            render: (r) => r.invoiceRegNo || <span style={{ color: 'var(--warning)' }}>未登録</span>,
          },
          { key: 'groupCompanyCode', header: 'グループ会社', width: 110 },
          { key: 'closingDay', header: '締日', width: 60, align: 'num' },
          { key: 'paymentMonthOffset', header: '支払月', width: 70, align: 'num' },
          { key: 'paymentDay', header: '支払日', width: 70, align: 'num' },
          {
            key: 'isActive', header: '状態', width: 70, align: 'center',
            render: (r) => (r.isActive ? '' : <StatusBadge status="CANCELED" label="無効" />),
          },
        ]}
      />

      {edit && (
        <PartnerEditor
          value={edit}
          onClose={() => setEdit(null)}
          onSaved={async () => { setEdit(null); await reload(); }}
        />
      )}
    </>
  );
}

function PartnerEditor({ value, onClose, onSaved }) {
  const [p, setP] = useState(value);
  const { busy, error, run } = useAction();
  const set = (k) => (v) => setP((x) => ({ ...x, [k]: v }));

  const save = () => run(async () => {
    if (p.isNew) await api.post('/api/master/partners', p);
    else await api.put(`/api/master/partners/${encodeURIComponent(p.partnerCode)}`, p);
    await onSaved();
  });

  return (
    <Modal
      title={p.isNew ? '取引先の追加' : `取引先 ${p.partnerCode}`}
      onClose={onClose}
      width={760}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button type="button" className="btn primary" onClick={save} disabled={busy}>保存</button>
        </>
      )}
    >
      <div className="formgrid">
        <TextInput label="取引先コード" value={p.partnerCode} onChange={set('partnerCode')} readOnly={!p.isNew} />
        <TextInput label="取引先名" value={p.partnerName} onChange={set('partnerName')} />
        <TextInput label="カナ" value={p.partnerKana} onChange={set('partnerKana')} />
        <TextInput label="インボイス登録番号" value={p.invoiceRegNo} onChange={set('invoiceRegNo')} />
        <TextInput
          label="グループ会社コード" value={p.groupCompanyCode} onChange={set('groupCompanyCode')}
        />
      </div>

      <NoteBox title="グループ会社コードについて">
        この取引先が自社グループの会社なら、その会社コード (C002 など) を入れてください。
        連結決算の内部取引の抽出は、ここが入っている取引先の仕訳だけを見ます。
      </NoteBox>

      <h3 style={{ fontSize: 13, marginTop: 14, marginBottom: 6 }}>支払条件</h3>
      <div className="formgrid">
        <NumberInput label="締日 (31=末日)" value={p.closingDay} onChange={set('closingDay')} />
        <NumberInput label="支払月 (0=当月 1=翌月)" value={p.paymentMonthOffset} onChange={set('paymentMonthOffset')} />
        <NumberInput label="支払日 (31=末日)" value={p.paymentDay} onChange={set('paymentDay')} />
      </div>

      <h3 style={{ fontSize: 13, marginTop: 14, marginBottom: 6 }}>振込先</h3>
      <div className="formgrid">
        <TextInput label="銀行コード" value={p.bankCode} onChange={set('bankCode')} />
        <TextInput label="支店コード" value={p.branchCode} onChange={set('branchCode')} />
        <Select
          label="預金種別" value={p.bankAccountType} onChange={set('bankAccountType')} empty="（未設定）"
          options={[{ value: '1', label: '普通' }, { value: '2', label: '当座' }]}
        />
        <TextInput label="口座番号" value={p.bankAccountNo} onChange={set('bankAccountNo')} />
        <TextInput label="口座名義 (カナ)" value={p.bankAccountKana} onChange={set('bankAccountKana')} />
      </div>

      <div style={{ marginTop: 12 }}>
        <CheckBox label="有効" checked={p.isActive} onChange={set('isActive')} />
      </div>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * 経費費目
 *==========================================================*/

function CategoryTab({ canEdit }) {
  const [showAll, setShowAll] = useState(false);
  const { data, error, loading, reload } = useAsync(
    () => api.get(`/api/master/categories${qs({ all: showAll })}`), [showAll]);
  const [edit, setEdit] = useState(null);

  if (loading) return <Loading />;
  if (error) return <ErrorText>{error}</ErrorText>;

  return (
    <>
      <Toolbar note={`${data.length} 件`}>
        {canEdit && (
          <button
            type="button" className="btn primary"
            onClick={() => setEdit({
              isNew: true, categoryCode: '', categoryName: '', accountCode: '',
              displayOrder: 0, isActive: true,
            })}
          >
            新規作成
          </button>
        )}
        <CheckBox label="無効も表示" checked={showAll} onChange={setShowAll} />
      </Toolbar>

      <DataGrid
        rows={data}
        rowKey={(r) => r.categoryCode}
        onActivate={canEdit ? setEdit : undefined}
        columns={[
          { key: 'categoryCode', header: 'コード', width: 90 },
          { key: 'categoryName', header: '費目名', width: 180 },
          {
            key: 'accountName', header: '勘定科目', width: 180,
            render: (r) => `${r.accountCode} ${r.accountName}`,
          },
          { key: 'defaultTaxCode', header: '既定税区分', width: 100 },
          { key: 'limitPerLine', header: '1件の上限', width: 110, align: 'num', format: 'money' },
          { key: 'receiptRequiredOver', header: '領収書必須額', width: 120, align: 'num', format: 'money' },
          {
            key: 'requiresPartner', header: '取引先', width: 70, align: 'center',
            render: (r) => (r.requiresPartner ? '必須' : ''),
          },
          {
            key: 'requiresAttendees', header: '参加者', width: 70, align: 'center',
            render: (r) => (r.requiresAttendees ? '必須' : ''),
          },
          {
            key: 'isActive', header: '状態', width: 70, align: 'center',
            render: (r) => (r.isActive ? '' : <StatusBadge status="CANCELED" label="無効" />),
          },
        ]}
      />

      {edit && (
        <CategoryEditor
          value={edit}
          onClose={() => setEdit(null)}
          onSaved={async () => { setEdit(null); await reload(); }}
        />
      )}
    </>
  );
}

function CategoryEditor({ value, onClose, onSaved }) {
  const [c, setC] = useState(value);
  const { busy, error, run } = useAction();
  const set = (k) => (v) => setC((x) => ({ ...x, [k]: v }));
  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);

  const save = () => run(async () => {
    if (c.isNew) await api.post('/api/master/categories', c);
    else await api.put(`/api/master/categories/${encodeURIComponent(c.categoryCode)}`, c);
    await onSaved();
  });

  return (
    <Modal
      title={c.isNew ? '経費費目の追加' : `経費費目 ${c.categoryCode}`}
      onClose={onClose}
      width={720}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button type="button" className="btn primary" onClick={save} disabled={busy}>保存</button>
        </>
      )}
    >
      <div className="formgrid">
        <TextInput label="費目コード" value={c.categoryCode} onChange={set('categoryCode')} readOnly={!c.isNew} />
        <TextInput label="費目名" value={c.categoryName} onChange={set('categoryName')} />
        <Select
          label="勘定科目" value={c.accountCode} onChange={set('accountCode')} empty="（選択）"
          options={(lookups?.accounts ?? [])
            .filter((a) => a.accountType === 5)
            .map((a) => ({ value: a.accountCode, label: `${a.accountCode} ${a.accountName}` }))}
        />
        <Select
          label="既定の税区分" value={c.defaultTaxCode} onChange={set('defaultTaxCode')} empty="（なし）"
          options={(lookups?.taxes ?? []).map((t) => ({ value: t.taxCode, label: `${t.taxCode} ${t.taxName}` }))}
        />
        <NumberInput label="1件あたりの上限額" value={c.limitPerLine} onChange={set('limitPerLine')} />
        <NumberInput label="領収書が必要になる金額" value={c.receiptRequiredOver} onChange={set('receiptRequiredOver')} />
        <NumberInput label="表示順" value={c.displayOrder} onChange={set('displayOrder')} />
      </div>

      <TextArea label="説明" value={c.description} onChange={set('description')} rows={2} style={{ marginTop: 12 }} />

      <div style={{ display: 'flex', gap: 18, marginTop: 12, flexWrap: 'wrap' }}>
        <CheckBox label="取引先が必須" checked={c.requiresPartner} onChange={set('requiresPartner')} />
        <CheckBox label="参加者が必須" checked={c.requiresAttendees} onChange={set('requiresAttendees')} />
        <CheckBox label="有効" checked={c.isActive} onChange={set('isActive')} />
      </div>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * 税区分・承認ルート・申請種別 (参照のみ)
 *==========================================================*/

function TaxTab() {
  const { data, error, loading } = useAsync(() => api.get('/api/master/tax-classes?all=1'), []);
  const { data: trans } = useAsync(() => api.get('/api/master/invoice-transitions'), []);

  if (loading) return <Loading />;
  if (error) return <ErrorText>{error}</ErrorText>;

  return (
    <>
      <Card title="税区分">
        <DataGrid
          rows={data}
          rowKey={(r) => r.taxCode}
          columns={[
            { key: 'taxCode', header: 'コード', width: 90 },
            { key: 'taxName', header: '名称', width: 200 },
            { key: 'taxRate', header: '税率', width: 90, align: 'num', render: (r) => `${(r.taxRate * 100).toFixed(2)}%` },
            { key: 'nationalRate', header: '国税分', width: 90, align: 'num', render: (r) => `${(r.nationalRate * 100).toFixed(2)}%` },
            { key: 'isIncluded', header: '税込', width: 70, align: 'center', render: (r) => (r.isIncluded ? '○' : '') },
            { key: 'isDeductible', header: '控除対象', width: 90, align: 'center', render: (r) => (r.isDeductible ? '○' : '') },
            { key: 'isActive', header: '状態', width: 70, align: 'center', render: (r) => (r.isActive ? '' : '無効') },
          ]}
        />
      </Card>

      <Card title="インボイス経過措置">
        <DataGrid
          rows={trans ?? []}
          rowKey={(r) => r.transitionId}
          columns={[
            { key: 'startDate', header: '開始', width: 110, format: 'date' },
            { key: 'endDate', header: '終了', width: 110, format: 'date' },
            {
              key: 'deductionRate', header: '控除割合', width: 100, align: 'num',
              render: (r) => `${(r.deductionRate * 100).toFixed(0)}%`,
            },
            { key: 'description', header: '説明' },
          ]}
        />
      </Card>
    </>
  );
}

function RuleTab() {
  const { data, error, loading } = useAsync(() => api.get('/api/master/approval-rules?all=1'), []);
  if (loading) return <Loading />;
  if (error) return <ErrorText>{error}</ErrorText>;

  return (
    <>
      <NoteBox title="この画面では参照だけです">
        承認ルートの変更は <code>m_approval_rule</code> を直接更新します。
        金額帯に切れ目や重なりがあると、申請の展開で承認者が決まらなくなります。
      </NoteBox>
      <DataGrid
        rows={data}
        rowKey={(r) => r.ruleId}
        columns={[
          { key: 'ruleGroup', header: '系統', width: 110 },
          { key: 'ruleName', header: 'ルート名', width: 170 },
          { key: 'minAmount', header: '下限', width: 120, align: 'num', format: 'money' },
          { key: 'maxAmount', header: '上限', width: 130, align: 'num', format: 'money' },
          { key: 'stepNo', header: '段', width: 50, align: 'num' },
          { key: 'stepName', header: 'ステップ', width: 140 },
          { key: 'approverType', header: '承認者の決め方', width: 130 },
          { key: 'approverRole', header: 'ロール', width: 110 },
          { key: 'approverUserId', header: '利用者ID', width: 90, align: 'num' },
          { key: 'isActive', header: '状態', width: 70, align: 'center', render: (r) => (r.isActive ? '' : '無効') },
        ]}
      />
    </>
  );
}

function RequestTypeTab() {
  const { data, error, loading } = useAsync(
    () => api.get('/api/master/request-types?all=1&withFields=1'), []);
  const [sel, setSel] = useState(null);

  if (loading) return <Loading />;
  if (error) return <ErrorText>{error}</ErrorText>;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
      <Card title="申請種別">
        <DataGrid
          rows={data}
          rowKey={(r) => r.requestTypeCode}
          selectedKey={sel?.requestTypeCode}
          onSelect={setSel}
          columns={[
            { key: 'requestTypeCode', header: 'コード', width: 100 },
            { key: 'typeName', header: '名称', width: 150 },
            { key: 'numberPrefix', header: '接頭辞', width: 80 },
            { key: 'ruleGroup', header: '承認系統', width: 110 },
            { key: 'hasAmount', header: '金額欄', width: 70, align: 'center', render: (r) => (r.hasAmount ? '○' : '') },
          ]}
        />
      </Card>

      <Card title={sel ? `${sel.typeName} の入力項目` : '入力項目'}>
        {!sel ? (
          <div style={{ color: 'var(--sub)' }}>左の一覧から申請種別を選んでください。</div>
        ) : (
          <DataGrid
            rows={sel.fields ?? []}
            rowKey={(r) => r.fieldNo}
            columns={[
              { key: 'fieldNo', header: 'No', width: 50, align: 'num' },
              { key: 'fieldName', header: '項目名', width: 160 },
              { key: 'fieldType', header: '型', width: 90 },
              { key: 'isRequired', header: '必須', width: 60, align: 'center', render: (r) => (r.isRequired ? '○' : '') },
              { key: 'choices', header: '選択肢' },
            ]}
            empty="入力項目はありません。"
          />
        )}
      </Card>
    </div>
  );
}

/*============================================================
 * 機能表示設定
 *==========================================================*/

function FeatureTab({ canEdit }) {
  const { user } = useSession();
  const { data: users } = useAsync(() => api.get('/api/master/users'), []);
  const [targetId, setTargetId] = useState(String(user.userId));
  const { data, error, loading, reload } = useAsync(
    () => api.get(`/api/master/features/${targetId}`), [targetId]);
  const { busy, error: saveError, run } = useAction(reload);
  const [draft, setDraft] = useState(null);

  const rows = draft ?? data;

  const setOverride = (key, value) => {
    setDraft((rows ?? []).map((f) => (f.featureKey === key ? { ...f, override: value } : f)));
  };

  const save = () => run(async () => {
    await api.put(`/api/master/features/${targetId}`, {
      settings: (rows ?? []).map((f) => ({ featureKey: f.featureKey, visible: f.override })),
    });
    setDraft(null);
  });

  return (
    <>
      <NoteBox title="これは導線の制御です">
        ここで隠しても、操作できるかどうかは変わりません。権限はロールで決まります。
      </NoteBox>

      <Toolbar>
        <Select
          label="対象の利用者" value={targetId} onChange={(v) => { setDraft(null); setTargetId(v); }}
          options={(users ?? []).map((u) => ({ value: String(u.userId), label: `${u.userName} (${u.roleName})` }))}
        />
        {canEdit && (
          <button type="button" className="btn primary" onClick={save} disabled={busy || !draft}>
            保存
          </button>
        )}
        {draft && <span className="note" style={{ color: 'var(--warning)' }}>未保存の変更があります</span>}
      </Toolbar>

      <ErrorText>{error || saveError}</ErrorText>
      {loading ? <Loading /> : (
        <DataGrid
          rows={rows ?? []}
          rowKey={(r) => r.featureKey}
          maxHeight="60vh"
          columns={[
            { key: 'categoryName', header: '分類', width: 100 },
            { key: 'featureName', header: '機能', width: 190 },
            { key: 'featureKey', header: 'キー', width: 150 },
            { key: 'businessTypeName', header: '業態', width: 90 },
            {
              key: 'parentOnly', header: '親会社のみ', width: 90, align: 'center',
              render: (r) => (r.parentOnly ? '○' : ''),
            },
            {
              key: 'defaultVisible', header: 'ロール既定', width: 90, align: 'center',
              render: (r) => (r.defaultVisible ? '表示' : '非表示'),
            },
            {
              key: 'override', header: '個別設定', width: 160,
              render: (r) => (
                <select
                  value={r.override === null ? '' : (r.override ? '1' : '0')}
                  disabled={!canEdit}
                  onChange={(e) => setOverride(
                    r.featureKey, e.target.value === '' ? null : e.target.value === '1')}
                >
                  <option value="">既定に従う</option>
                  <option value="1">表示する</option>
                  <option value="0">表示しない</option>
                </select>
              ),
            },
          ]}
        />
      )}
    </>
  );
}

/*============================================================
 * システム設定
 *==========================================================*/

function ConfigTab({ canEdit }) {
  const { data, error, loading, reload } = useAsync(() => api.get('/api/master/config'), []);
  const { data: biz, reload: reloadBiz } = useAsync(() => api.get('/api/master/business-types'), []);
  const [draft, setDraft] = useState(null);
  const { busy, error: saveError, run } = useAction(async () => { await reload(); await reloadBiz(); });

  if (loading) return <Loading />;
  if (error) return <ErrorText>{error}</ErrorText>;

  const values = draft ?? data;
  const keys = Object.keys(values).sort();

  const save = () => run(async () => {
    await api.put('/api/master/config', values);
    setDraft(null);
  });

  const toggleBiz = (value, on) => run(async () => {
    const current = new Set(biz.enabled);
    if (on) current.add(value); else current.delete(value);
    await api.put('/api/master/business-types', { enabled: [...current] });
  });

  return (
    <>
      <Card title="業態">
        <p style={{ marginTop: 0, color: 'var(--sub)', fontSize: 13 }}>
          有効にした業態の機能だけがメニューに出ます。1 つの会社で複数の業態を兼ねられます。
        </p>
        <div style={{ display: 'flex', gap: 18 }}>
          {(biz?.all ?? []).map((b) => (
            <CheckBox
              key={b.value}
              label={b.label}
              checked={(biz?.enabled ?? []).includes(b.value)}
              disabled={!canEdit || busy}
              onChange={(on) => toggleBiz(b.value, on)}
            />
          ))}
        </div>
      </Card>

      <Card title="システム設定">
        <Toolbar note={`${keys.length} 件`}>
          {canEdit && (
            <button type="button" className="btn primary" onClick={save} disabled={busy || !draft}>
              保存
            </button>
          )}
          {draft && <span className="note" style={{ color: 'var(--warning)' }}>未保存の変更があります</span>}
        </Toolbar>
        <ErrorText>{saveError}</ErrorText>

        <div className="gridwrap" style={{ maxHeight: '55vh' }}>
          <table className="grid">
            <thead>
              <tr><th style={{ width: 260 }}>キー</th><th>値</th></tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k}>
                  <td style={{ fontFamily: 'var(--mono)', fontSize: 12.5 }}>{k}</td>
                  <td>
                    <input
                      style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 3, padding: '3px 6px' }}
                      value={values[k]}
                      readOnly={!canEdit}
                      onChange={(e) => setDraft({ ...values, [k]: e.target.value })}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
