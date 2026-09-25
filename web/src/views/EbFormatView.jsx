/**
 * EB データ形式設定。
 *
 * 銀行ごとにファイルの並びが違うので、位置と長さを画面から決められるようにする。
 * 既定として全銀 200 バイト固定長と、一般的な CSV の 2 つが入っている。
 */

import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import {
  CheckBox, ErrorText, Loading, NoteBox, NumberInput, OkBox, PageHead,
  Select, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

const FIXED = 'FIXED';
const HEADER = 'HEADER';

export default function EbFormatView() {
  const catalog = useAsync(() => api.get('/api/eb/catalog'), []);

  const [version, setVersion] = useState(0);
  const formats = useAsync(() => api.get('/api/eb/formats?all=1'), [version]);

  const [code, setCode] = useState('');
  const [format, setFormat] = useState(null);
  const [isNew, setIsNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [issues, setIssues] = useState([]);

  /* 形式を選んでいなければ、先頭のものにする */
  useEffect(() => {
    const list = formats.data ?? [];
    if (list.length === 0) return;
    if (!code || !list.some((f) => f.formatCode === code)) {
      setCode(list[0].formatCode);
      setFormat(clone(list[0]));
      setIsNew(false);
    }
  }, [formats.data, code]);

  const targetsOf = (recordType) => (recordType === HEADER
    ? catalog.data?.headerTargets ?? []
    : catalog.data?.dataTargets ?? []);

  const usedWidth = useMemo(() => {
    if (!format || format.fileFormat !== FIXED) return null;
    return (format.fields ?? []).reduce(
      (m, f) => Math.max(m, (f.startPos ?? 0) + (f.fieldLength ?? 0) - 1), 0);
  }, [format]);

  if (catalog.loading || formats.loading) return <Loading />;
  if (catalog.error) return <ErrorText>{catalog.error}</ErrorText>;

  /*--- 操作 -------------------------------------------------*/

  const pick = (value) => {
    setCode(value);
    setMessage(null);
    setIssues([]);
    setIsNew(false);

    const found = (formats.data ?? []).find((f) => f.formatCode === value);
    setFormat(found ? clone(found) : null);
  };

  const startNew = () => {
    setIsNew(true);
    setMessage(null);
    setIssues([]);
    setFormat({
      formatCode: '',
      formatName: '新しい形式',
      description: '',
      fileFormat: 'CSV',
      fileEncoding: 'SHIFT_JIS',
      lengthUnit: 'CHAR',
      hasHeaderLine: true,
      skipLines: 0,
      skipFooterLines: 0,
      dateFormat: 'yyyy/MM/dd',
      centuryPivot: 80,
      depositValue: '1',
      withdrawValue: '2',
      isDefault: false,
      isActive: true,
      fields: [
        { recordType: 'DATA', fieldName: '勘定日', targetField: 'VALUE_DATE', columnIndex: 0, startPos: 1, fieldLength: 8, dataType: 'DATE', isRequired: true },
        { recordType: 'DATA', fieldName: '取引金額', targetField: 'AMOUNT', columnIndex: 1, startPos: 9, fieldLength: 12, dataType: 'AMOUNT', isRequired: true },
        { recordType: 'DATA', fieldName: '振込依頼人名', targetField: 'PAYER_NAME', columnIndex: 2, startPos: 21, fieldLength: 48, dataType: 'KANA', isRequired: false },
      ],
    });
  };

  const copy = () => {
    if (!format) return;
    setIsNew(true);
    setMessage(null);
    setFormat({ ...clone(format), formatCode: '', formatName: `${format.formatName} の写し`, isDefault: false });
  };

  const set = (patch) => setFormat((f) => ({ ...f, ...patch }));

  const setField = (index, patch) => setFormat((f) => ({
    ...f,
    fields: f.fields.map((x, i) => (i === index ? { ...x, ...patch } : x)),
  }));

  const addField = () => setFormat((f) => ({
    ...f,
    fields: [...f.fields, {
      recordType: 'DATA', fieldName: '新しい項目', targetField: 'REMARKS',
      columnIndex: f.fields.length, startPos: 1, fieldLength: 10,
      dataType: 'STRING', isRequired: false,
    }],
  }));

  const removeField = (index) => setFormat((f) => ({
    ...f, fields: f.fields.filter((_, i) => i !== index),
  }));

  const moveField = (index, delta) => setFormat((f) => {
    const to = index + delta;
    if (to < 0 || to >= f.fields.length) return f;

    const fields = [...f.fields];
    [fields[index], fields[to]] = [fields[to], fields[index]];
    return { ...f, fields };
  });

  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      const found = await api.post('/api/eb/formats/validate', format);
      setIssues(found);
      setMessage(found.length === 0 ? '問題は見つかりませんでした。' : null);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const found = await api.post('/api/eb/formats/validate', format);
      setIssues(found);

      const warnings = found.filter((i) => !i.isError);
      if (!found.some((i) => i.isError) && warnings.length > 0) {
        const text = warnings.map((w) => `・${w.target} : ${w.message}`).join('\n');
        if (!window.confirm(`次の点が気になります。このまま保存しますか?\n\n${text}`)) {
          setBusy(false);
          return;
        }
      }

      await api.post('/api/eb/formats', format);
      setMessage('保存しました。');
      setIsNew(false);
      setCode(format.formatCode);
      setVersion((v) => v + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`${format.formatName} を削除します。よろしいですか?`)) return;

    setBusy(true);
    setError(null);
    try {
      await api.del(`/api/eb/formats/${format.formatCode}`);
      setCode('');
      setFormat(null);
      setVersion((v) => v + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  /*--- 描画 -------------------------------------------------*/

  const fixed = format?.fileFormat === FIXED;

  return (
    <>
      <PageHead
        title="EB データ形式設定"
        description={'銀行ごとのファイルの並び (固定長の位置・CSV の列) と、日付や入払区分の読み方を決めます。'
          + 'ここで決めた形で、EB 入金取込がファイルを読みます。'}
      />

      <Toolbar>
        <Select
          label="形式" value={code} onChange={pick} disabled={isNew}
          options={(formats.data ?? []).map((f) => ({
            value: f.formatCode,
            label: `${f.formatName}${f.isDefault ? ' (既定)' : ''}${f.isActive ? '' : ' [使用しない]'}`,
          }))}
        />
        <button type="button" className="btn primary" onClick={startNew}>新規作成</button>
        <button type="button" className="btn" disabled={!format} onClick={copy}>複製</button>
        <button type="button" className="btn" disabled={busy || !format || isNew} onClick={remove}>
          削除
        </button>
      </Toolbar>

      <ErrorText>{error ?? formats.error}</ErrorText>
      {message && <OkBox title={message}>この形式で、EB 入金取込がファイルを読みます。</OkBox>}

      {issues.length > 0 && (
        <WarnBox title={`エラー ${issues.filter((i) => i.isError).length} / 注意 ${issues.filter((i) => !i.isError).length}`}>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {issues.map((i, n) => (
              <li key={n}>{`[${i.isError ? 'エラー' : '注意'}] ${i.target} : ${i.message}`}</li>
            ))}
          </ul>
        </WarnBox>
      )}

      {!format ? <NoteBox title="形式を選んでください">左上から選ぶか、[新規作成] で作れます。</NoteBox> : (
        <>
          {format.formatCode === 'ZENGIN200' && (
            <NoteBox title="全銀の位置は、銀行の仕様書と突き合わせてください">
              既定値は代表的な並びを入れてあります。桁が 1 つずれると、黙って違う値を取り込みます。
              取り込む前に [見本を作る] で 1 度試すか、少数の明細で確かめてください。
            </NoteBox>
          )}

          <div className="formgrid">
            <TextInput
              label="形式コード" value={format.formatCode} readOnly={!isNew}
              onChange={(v) => set({ formatCode: v })}
            />
            <TextInput label="形式名" value={format.formatName} onChange={(v) => set({ formatName: v })} />
            <Select
              label="ファイルの形" value={format.fileFormat} onChange={(v) => set({ fileFormat: v })}
              options={(catalog.data.fileFormats ?? []).map((x) => ({ value: x.code, label: x.name }))}
            />
            <Select
              label="文字コード" value={format.fileEncoding} onChange={(v) => set({ fileEncoding: v })}
              options={(catalog.data.encodings ?? []).map((x) => ({ value: x, label: x }))}
            />
            {fixed && (
              <Select
                label="桁の数え方" value={format.lengthUnit} onChange={(v) => set({ lengthUnit: v })}
                options={(catalog.data.lengthUnits ?? []).map((x) => ({ value: x.code, label: x.name }))}
              />
            )}
            {!fixed && (
              <TextInput
                label="区切り文字 (空なら CSV は , )" value={format.delimiter ?? ''}
                onChange={(v) => set({ delimiter: v })}
              />
            )}
            <TextInput label="日付の書式" value={format.dateFormat} onChange={(v) => set({ dateFormat: v })} />
            <NumberInput
              label="年2桁の基準" value={format.centuryPivot}
              onChange={(v) => set({ centuryPivot: Number(v) || 0 })}
            />
            <TextInput label="入金の値" value={format.depositValue ?? ''} onChange={(v) => set({ depositValue: v })} />
            <TextInput label="出金の値" value={format.withdrawValue ?? ''} onChange={(v) => set({ withdrawValue: v })} />
            <NumberInput
              label="読み飛ばし (先頭)" value={format.skipLines}
              onChange={(v) => set({ skipLines: Number(v) || 0 })}
            />
            <NumberInput
              label="読み飛ばし (末尾)" value={format.skipFooterLines}
              onChange={(v) => set({ skipFooterLines: Number(v) || 0 })}
            />
            {fixed && (
              <>
                <NumberInput
                  label="レコード区分 位置 (0=使わない)" value={format.recordTypePos ?? 0}
                  onChange={(v) => set({ recordTypePos: Number(v) || null })}
                />
                <NumberInput
                  label="レコード区分 長さ" value={format.recordTypeLen ?? 0}
                  onChange={(v) => set({ recordTypeLen: Number(v) || null })}
                />
                <TextInput
                  label="明細の値" value={format.dataRecordValue ?? ''}
                  onChange={(v) => set({ dataRecordValue: v })}
                />
                <TextInput
                  label="ヘッダーの値" value={format.headerRecordValue ?? ''}
                  onChange={(v) => set({ headerRecordValue: v })}
                />
              </>
            )}
          </div>

          <TextInput
            label="説明" value={format.description ?? ''} style={{ marginTop: 10 }}
            onChange={(v) => set({ description: v })}
          />

          <div style={{ display: 'flex', gap: 18, margin: '12px 0' }}>
            {!fixed && (
              <CheckBox
                label="見出し行がある" checked={format.hasHeaderLine}
                onChange={(v) => set({ hasHeaderLine: v })}
              />
            )}
            <CheckBox label="既定にする" checked={format.isDefault} onChange={(v) => set({ isDefault: v })} />
            <CheckBox label="使用する" checked={format.isActive} onChange={(v) => set({ isActive: v })} />
          </div>

          <Toolbar note={fixed ? `いちばん後ろの桁 : ${usedWidth}` : `項目 ${format.fields.length} 件`}>
            <button type="button" className="btn" onClick={addField}>行を足す</button>
            <button type="button" className="btn" disabled={busy} onClick={check}>確かめる</button>
            <button type="button" className="btn primary" disabled={busy} onClick={save}>保存</button>
          </Toolbar>

          <div className="gridwrap" style={{ maxHeight: '44vh' }}>
            <table className="grid">
              <thead>
                <tr>
                  <th style={{ width: 90 }}>行</th>
                  <th style={{ width: 160 }}>項目名</th>
                  <th style={{ width: 170 }}>取り込み先</th>
                  {fixed ? <th style={{ width: 90 }}>開始位置</th> : <th style={{ width: 90 }}>列 (0起点)</th>}
                  {fixed && <th style={{ width: 80 }}>長さ</th>}
                  <th style={{ width: 90 }}>型</th>
                  <th style={{ width: 110 }}>書式</th>
                  <th style={{ width: 50 }}>必須</th>
                  <th style={{ width: 110 }}>並び</th>
                </tr>
              </thead>
              <tbody>
                {format.fields.map((f, i) => (
                  <tr key={i}>
                    <td>
                      <select
                        className="cellinput" value={f.recordType}
                        onChange={(e) => setField(i, {
                          recordType: e.target.value,
                          // 行の種類が変わると受け皿も変わる。先頭のものに寄せる
                          targetField: targetsOf(e.target.value)[0]?.code ?? f.targetField,
                        })}
                      >
                        {(catalog.data.recordTypes ?? []).map((t) => (
                          <option key={t.code} value={t.code}>{t.name}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        className="cellinput" value={f.fieldName}
                        onChange={(e) => setField(i, { fieldName: e.target.value })}
                      />
                    </td>
                    <td>
                      <select
                        className="cellinput" value={f.targetField}
                        onChange={(e) => setField(i, { targetField: e.target.value })}
                      >
                        {targetsOf(f.recordType).map((t) => (
                          <option key={t.code} value={t.code}>{t.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="num">
                      <input
                        className="cellinput" type="number" style={{ textAlign: 'right' }}
                        value={fixed ? (f.startPos ?? '') : (f.columnIndex ?? '')}
                        onChange={(e) => setField(i, fixed
                          ? { startPos: Number(e.target.value) || null }
                          : { columnIndex: Number(e.target.value) })}
                      />
                    </td>
                    {fixed && (
                      <td className="num">
                        <input
                          className="cellinput" type="number" style={{ textAlign: 'right' }}
                          value={f.fieldLength ?? ''}
                          onChange={(e) => setField(i, { fieldLength: Number(e.target.value) || null })}
                        />
                      </td>
                    )}
                    <td>
                      <select
                        className="cellinput" value={f.dataType}
                        onChange={(e) => setField(i, { dataType: e.target.value })}
                      >
                        {(catalog.data.dataTypes ?? []).map((t) => (
                          <option key={t.code} value={t.code}>{t.name}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        className="cellinput" value={f.fieldFormat ?? ''}
                        placeholder={format.dateFormat}
                        onChange={(e) => setField(i, { fieldFormat: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        type="checkbox" checked={!!f.isRequired}
                        onChange={(e) => setField(i, { isRequired: e.target.checked })}
                      />
                    </td>
                    <td>
                      <button type="button" className="btn small" disabled={i === 0} onClick={() => moveField(i, -1)}>↑</button>
                      {' '}
                      <button type="button" className="btn small" disabled={i === format.fields.length - 1} onClick={() => moveField(i, 1)}>↓</button>
                      {' '}
                      <button type="button" className="btn small" onClick={() => removeField(i)}>×</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

function clone(format) {
  return JSON.parse(JSON.stringify(format));
}
