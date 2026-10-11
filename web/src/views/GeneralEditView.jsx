/**
 * 新規申請 (稟議など)。
 *
 * 入力項目は申請種別マスタが決める。
 * 種別を変えると項目が入れ替わるため、画面側に種別ごとの分岐は書かない。
 */

import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { today } from '../lib/format.js';
import {
  Card, DateInput, ErrorText, Loading, NoteBox, NumberInput, PageHead, Select, TextArea,
  TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function GeneralEditView() {
  const { user } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const editId = params.get('id');

  const { data: types, loading: loadingTypes } = useAsync(
    () => api.get('/api/master/request-types?withFields=1'), []);
  const { data: loaded, loading: loadingReq } = useAsync(
    () => (editId ? api.get(`/api/general/${editId}`) : Promise.resolve(null)), [editId]);
  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);

  const [req, setReq] = useState(null);
  const [issues, setIssues] = useState([]);
  const save = useAction();

  useEffect(() => {
    if (loadingTypes || loadingReq || req) return;

    setReq(loaded ? { ...loaded } : {
      requestId: 0, requestNo: '', requestTypeCode: types?.[0]?.requestTypeCode ?? '',
      applicantUserId: user.userId, deptCode: user.deptCode, requestDate: today(),
      title: '', amount: 0, body: '', remarks: '', values: {},
      status: 'DRAFT', statusName: '下書き', isEditable: true, rowVer: null,
    });
  }, [loaded, loadingTypes, loadingReq, req, types, user]);

  const recheck = useCallback(async (draft) => {
    try {
      const r = await api.post('/api/general/validate', draft);
      setIssues(r.issues);
    } catch (e) {
      setIssues([{ isError: true, target: '確認', message: e.message }]);
    }
  }, []);

  useEffect(() => {
    if (!req?.requestTypeCode) return;
    const t = setTimeout(() => recheck(req), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req?.requestTypeCode, req?.title, req?.amount, req?.values, req?.requestDate]);

  if (loadingTypes || loadingReq || !req) return <Loading />;

  const type = (types ?? []).find((t) => t.requestTypeCode === req.requestTypeCode);
  const fields = [...(type?.fields ?? [])].sort((a, b) => a.displayOrder - b.displayOrder);
  const readOnly = !req.isEditable;

  const set = (k) => (v) => setReq((r) => ({ ...r, [k]: v }));
  const setValue = (fieldNo, v) => setReq((r) => ({ ...r, values: { ...r.values, [fieldNo]: v } }));

  const doSave = (thenSubmit) => save.run(async () => {
    const saved = req.requestId
      ? await api.put(`/api/general/${req.requestId}`, req)
      : await api.post('/api/general', req);
    // C# 版・Java 版と同じく不具合を修正: 下書きの保存は済んで申請 (submit) だけ失敗したとき、画面の申請は
    // 番号 0・古い RowVer のままだったため、直してもう一度押すと同じ下書きがもう 1 件できる
    // (既存の申請なら「他の利用者が更新しました」で止まる)。保存できた番号と RowVer を画面に戻す。
    setReq((r) => ({ ...r, requestId: saved.requestId, requestNo: saved.requestNo, rowVer: saved.rowVer }));

    if (thenSubmit) await api.post(`/api/general/${saved.requestId}/submit`, {});
    navigate('/general');
  });

  const errors = issues.filter((i) => i.isError);
  const warnings = issues.filter((i) => !i.isError);

  return (
    <>
      <PageHead
        title={req.requestId ? `申請の編集　${req.requestNo}` : '新規申請 (稟議など)'}
        description="種別を選ぶと、その種別の入力項目が出ます。"
      />

      {readOnly && (
        <WarnBox title="編集できません">
          状態が「{req.statusName}」のため、この申請は編集できません。
        </WarnBox>
      )}

      <Card title="申請">
        <div className="formgrid">
          <Select
            label="申請種別" value={req.requestTypeCode} disabled={readOnly || !!req.requestId}
            onChange={(v) => setReq((r) => ({ ...r, requestTypeCode: v, values: {} }))}
            options={(types ?? []).map((t) => ({ value: t.requestTypeCode, label: t.typeName }))}
          />
          <DateInput label="申請日" value={req.requestDate} onChange={set('requestDate')} disabled={readOnly} />
          <Select
            label="部門" value={req.deptCode} onChange={set('deptCode')} disabled={readOnly}
            options={(lookups?.departments ?? [])
              .filter((d) => d.deptCode !== '*')
              .map((d) => ({ value: d.deptCode, label: d.deptName }))}
          />
          {type?.hasAmount && (
            <NumberInput label={type.amountLabel || '金額'} value={req.amount}
              onChange={set('amount')} disabled={readOnly} />
          )}
        </div>

        <TextInput label="件名" value={req.title} onChange={set('title')} disabled={readOnly}
          style={{ marginTop: 12 }} />

        {type?.description && <NoteBox>{type.description}</NoteBox>}
      </Card>

      {fields.length > 0 && (
        <Card title="入力項目">
          <div className="formgrid">
            {fields.map((f) => (
              <FieldInput
                key={f.fieldNo}
                field={f}
                value={req.values?.[f.fieldNo] ?? ''}
                disabled={readOnly}
                onChange={(v) => setValue(f.fieldNo, v)}
              />
            ))}
          </div>
        </Card>
      )}

      <Card title={type?.bodyLabel || '内容'}>
        <TextArea value={req.body} onChange={set('body')} rows={6} disabled={readOnly} />
        <TextArea label="備考" value={req.remarks} onChange={set('remarks')} rows={2} disabled={readOnly}
          style={{ marginTop: 12 }} />
      </Card>

      {errors.length > 0 && (
        <WarnBox title={`直してください (${errors.length} 件)`}>
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {errors.map((e, i) => <li key={i}><b>{e.target}</b> : {e.message}</li>)}
          </ul>
        </WarnBox>
      )}
      {warnings.length > 0 && (
        <NoteBox title={`確認してください (${warnings.length} 件)`}>
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {warnings.map((w, i) => <li key={i}><b>{w.target}</b> : {w.message}</li>)}
          </ul>
        </NoteBox>
      )}

      <Toolbar>
        <button type="button" className="btn" onClick={() => navigate('/general')}>戻る</button>
        <button type="button" className="btn" onClick={() => doSave(false)} disabled={readOnly || save.busy}>
          下書き保存
        </button>
        <button
          type="button" className="btn primary" onClick={() => doSave(true)}
          disabled={readOnly || save.busy || errors.length > 0}
        >
          保存して提出
        </button>
      </Toolbar>

      <ErrorText>{save.error}</ErrorText>
    </>
  );
}

/** 項目の型に合わせた入力欄。 */
function FieldInput({ field, value, onChange, disabled }) {
  const label = field.fieldName + (field.isRequired ? ' *' : '');

  if (field.fieldType === 'DATE') {
    return <DateInput label={label} value={value} onChange={onChange} disabled={disabled} />;
  }
  if (field.fieldType === 'NUMBER' || field.fieldType === 'AMOUNT') {
    return (
      <NumberInput
        label={label} value={value === '' ? null : Number(value)}
        onChange={(v) => onChange(v === null ? '' : String(v))} disabled={disabled}
      />
    );
  }
  if (field.fieldType === 'CHOICE') {
    const choices = String(field.choices ?? '').split(',').map((c) => c.trim()).filter(Boolean);
    return (
      <Select
        label={label} value={value} onChange={onChange} disabled={disabled} empty="（選択）"
        options={choices.map((c) => ({ value: c, label: c }))}
      />
    );
  }
  if (field.fieldType === 'MULTILINE') {
    return (
      <TextArea label={label} value={value} onChange={onChange} rows={3} disabled={disabled}
        style={{ gridColumn: '1 / -1' }} />
    );
  }
  return (
    <TextInput label={label} value={value} onChange={onChange} disabled={disabled}
      placeholder={field.hintText ?? ''} />
  );
}
