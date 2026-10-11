/**
 * EB 入金取込。
 *
 * 銀行の入出金明細を読み込み、振込依頼人名から取引先を突き止めて入金にする。
 *
 *   取込   : ファイルを選ぶ → 入金の行だけを取り込み、名義で自動判定する
 *   不明   : 相手の分からない行に、似ている取引先を候補として出す
 *   名義   : 一度確定した名義を覚えておく一覧 (次回から自動で一致する)
 *
 * ファイルはブラウザで読んで base64 で送る。Shift_JIS の復号はサーバーで行う。
 */

import { useEffect, useRef, useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { money } from '../lib/format.js';
import {
  Card, DataGrid, ErrorText, Loading, Modal, NoteBox, OkBox, PageHead,
  Select, Tabs, TextInput, Toolbar,
} from '../components/ui.jsx';
import EbCandidatePicker from '../components/EbCandidatePicker.jsx';
import EbAccountEditor from '../components/EbAccountEditor.jsx';

export default function EbImportView() {
  const [tab, setTab] = useState('import');
  const [formatCode, setFormatCode] = useState('');
  const [selectedImport, setSelectedImport] = useState(null);
  const [selectedLine, setSelectedLine] = useState(null);
  const [picking, setPicking] = useState(null);
  const [editingAccount, setEditingAccount] = useState(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [version, setVersion] = useState(0);

  const fileRef = useRef(null);

  const formats = useAsync(() => api.get('/api/eb/formats'), []);
  const imports = useAsync(() => api.get('/api/eb/imports'), [version]);
  const unknown = useAsync(() => api.get('/api/eb/unknown'), [version]);
  const accounts = useAsync(() => api.get('/api/eb/accounts'), [version]);

  const lines = useAsync(
    () => (selectedImport
      ? api.get(`/api/eb/imports/${selectedImport.importId}/lines`)
      : Promise.resolve([])),
    [selectedImport?.importId, version]);

  /* 形式を選んでいなければ、既定のものにする */
  useEffect(() => {
    if (!formatCode && (formats.data ?? []).length > 0) setFormatCode(formats.data[0].formatCode);
  }, [formats.data, formatCode]);

  /* 取込を選んでいなければ、いちばん新しいものにする */
  useEffect(() => {
    const list = imports.data ?? [];
    if (list.length === 0) { setSelectedImport(null); return; }
    if (!selectedImport || !list.some((i) => i.importId === selectedImport.importId)) {
      setSelectedImport(list[0]);
    }
  }, [imports.data, selectedImport]);

  const reload = () => setVersion((v) => v + 1);

  const run = async (work, done) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await work();
      if (done) setMessage(done(result));
      reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  /*--- 取込 -------------------------------------------------*/

  const onFile = async (file) => {
    if (!file) return;

    await run(async () => {
      const bytes = new Uint8Array(await file.arrayBuffer());

      /* そのまま btoa に渡すと、大きいファイルで引数が多すぎて落ちる。
         少しずつ文字にしてからまとめる */
      let binary = '';
      for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }

      return api.post('/api/eb/import', {
        formatCode,
        fileName: file.name,
        content: btoa(binary),
      });
    }, (r) => `${r.importNo} : 入金 ${r.depositCount} 件 / ${money(r.totalAmount)} 円`
      + `　自動一致 ${r.autoCount} 件 / 不明 ${r.unknownCount} 件`
      + (r.skippedCount > 0 ? `　取り込まなかった行 ${r.skippedCount} 件` : '')
      + (r.warnings.length > 0 ? `\n注記 : ${r.warnings.slice(0, 5).join(' / ')}` : ''));

    if (fileRef.current) fileRef.current.value = '';
  };

  /** 未入金の請求書から、取り込みの見本を作って保存する。 */
  const makeSample = () => run(async () => {
    const sample = await api.get(`/api/eb/sample/${formatCode}`);
    const format = (formats.data ?? []).find((f) => f.formatCode === formatCode);

    /* 固定長は Shift_JIS の半角だけなので、1 文字 1 バイトで書き出せる */
    const text = sample.lines.join('\r\n') + '\r\n';
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i += 1) {
      const code = text.codePointAt(i);
      bytes[i] = code < 0x80 ? code
        : (code >= 0xff61 && code <= 0xff9f ? code - 0xff61 + 0xa1 : 0x20);
    }

    const blob = format?.fileEncoding === 'UTF-8'
      ? new Blob([text], { type: 'text/plain' })
      : new Blob([bytes], { type: 'text/plain' });

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = sample.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    return sample;
  }, (s) => `${s.fileName} を保存しました (${s.lines.length} 行)。`
    + ' 実際の入金データではありません。取込の動きを確かめるためのものです。');

  /*--- 明細の操作 -------------------------------------------*/

  const confirmLine = (line, partnerCode, learn) => run(
    () => api.post(`/api/eb/lines/${line.lineId}/confirm`, { partnerCode, learn }),
    () => `${line.payerName} を ${partnerCode} で確定しました${learn ? ' (名義を登録)' : ''}。`);

  const ignoreLine = (line) => run(
    () => api.post(`/api/eb/lines/${line.lineId}/ignore`, {}),
    () => `${line.payerName} を対象外にしました。`);

  const resetLine = (line) => run(
    () => api.post(`/api/eb/lines/${line.lineId}/reset`, {}),
    () => '判定を戻しました。');

  const createReceipt = (line) => run(
    () => api.post(`/api/eb/lines/${line.lineId}/receipt`, {}),
    () => '入金伝票を作りました (未確定)。仕訳を立てるかは入金の画面で決めます。');

  const cancelReceipt = (line) => run(
    () => api.del(`/api/eb/lines/${line.lineId}/receipt`),
    () => '入金伝票を取り消しました。この行は「確定」に戻ります。');

  const createAll = () => run(
    () => api.post(`/api/eb/imports/${selectedImport.importId}/receipts`, {}),
    (r) => `${r.created} 件の入金伝票を作りました。`
      + (r.errors.length > 0 ? `\n作れなかったもの : ${r.errors.join(' / ')}` : ''));

  const cancelImport = (imp) => {
    if (!window.confirm(`${imp.importNo} の取込を取り消します。よろしいですか?`)) return;
    run(() => api.del(`/api/eb/imports/${imp.importId}`), () => '取込を取り消しました。');
  };

  const deleteAccount = (account) => {
    if (!window.confirm(`${account.partnerName} の名義「${account.payerName}」を削除します。よろしいですか?`)) return;
    run(() => api.del(`/api/eb/accounts/${account.accountId}`), () => '名義を削除しました。');
  };

  /*--- 明細の一覧 -------------------------------------------*/

  const lineColumns = (withReceipt) => [
    { key: 'lineNo', header: '行', width: 50, align: 'num' },
    { key: 'valueDate', header: '勘定日', width: 100, format: 'date' },
    { key: 'amount', header: '入金額', width: 120, align: 'num', format: 'money' },
    { key: 'payerName', header: '振込依頼人名', width: 200 },
    { key: 'remitBankName', header: '仕向銀行', width: 130 },
    {
      key: 'matchStatusName',
      header: '判定',
      width: 80,
      render: (r) => (
        <span className={r.matchStatus === 'UNKNOWN' ? 'minus' : ''}>{r.matchStatusName}</span>
      ),
    },
    {
      key: 'partnerName',
      header: '取引先',
      width: 190,
      render: (r) => (r.partnerCode ? `${r.partnerCode} ${r.partnerName ?? ''}` : ''),
    },
    // 幅の指定が無いと、狭い窓では他の列に押されて 1 文字ずつ折り返し、読めなくなっていた (C# 版の 280 にそろえる)
    { key: 'matchReason', header: '根拠', width: 280, wrap: true },
    ...(withReceipt ? [{ key: 'receiptNo', header: '入金伝票', width: 130 }] : []),
  ];

  const LineActions = ({ line, withReceipt }) => (
    <Toolbar>
      <button type="button" className="btn primary" disabled={busy || !line} onClick={() => setPicking(line)}>
        取引先を選ぶ
      </button>
      <button type="button" className="btn" disabled={busy || !line} onClick={() => ignoreLine(line)}>
        対象外にする
      </button>
      <button type="button" className="btn" disabled={busy || !line} onClick={() => resetLine(line)}>
        判定を戻す
      </button>
      {withReceipt && (
        <>
          <button
            type="button" className="btn"
            disabled={busy || !line?.canCreateReceipt}
            onClick={() => createReceipt(line)}
          >
            入金を作る
          </button>
          <button
            type="button" className="btn"
            disabled={busy || !selectedImport}
            onClick={createAll}
          >
            まとめて入金を作る
          </button>
          <button
            type="button" className="btn"
            disabled={busy || !line?.receiptId}
            onClick={() => cancelReceipt(line)}
          >
            入金を取り消す
          </button>
        </>
      )}
    </Toolbar>
  );

  return (
    <>
      <PageHead
        title="EB 入金取込"
        description={'銀行の入出金明細を取り込み、振込依頼人名から取引先を突き止めて入金にします。'
          + '一度確定した名義は覚えるので、次回からは自動で一致します。'}
      />

      <Toolbar note="取り込むのは入金の行だけです。出金と 0 円の行は取り込みません。">
        <Select
          label="取込形式" value={formatCode} onChange={setFormatCode}
          options={(formats.data ?? []).map((f) => ({ value: f.formatCode, label: f.formatName }))}
        />
        <div className="field">
          <label>ファイル</label>
          <input
            ref={fileRef} type="file" disabled={busy || !formatCode}
            onChange={(e) => onFile(e.target.files?.[0])}
          />
        </div>
        <button type="button" className="btn" disabled={busy || !formatCode} onClick={makeSample}>
          見本を作る
        </button>
      </Toolbar>

      <ErrorText>{error ?? formats.error ?? imports.error}</ErrorText>
      {message && <OkBox title="処理しました">{message}</OkBox>}

      <Tabs
        tabs={[
          { key: 'import', label: '取込' },
          { key: 'unknown', label: `不明一覧 (${(unknown.data ?? []).length})` },
          { key: 'accounts', label: `登録済みの名義 (${(accounts.data ?? []).length})` },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'import' && (
        <>
          <Card title="取込の履歴">
            <DataGrid
              rows={imports.data ?? []}
              rowKey={(r) => r.importId}
              selectedKey={selectedImport?.importId}
              onSelect={(r) => { setSelectedImport(r); setSelectedLine(null); }}
              maxHeight="26vh"
              empty="まだ取り込んでいません。上でファイルを選ぶか、[見本を作る] で試せます。"
              columns={[
                { key: 'importNo', header: '取込番号', width: 130 },
                { key: 'importedAt', header: '取込日時', width: 150 },
                { key: 'formatName', header: '形式', width: 190 },
                { key: 'fileName', header: 'ファイル', width: 200 },
                {
                  key: 'selfAccountNo',
                  header: '入金先の口座',
                  width: 190,
                  render: (r) => (r.selfAccountNo
                    ? `${r.selfBankName ?? ''} ${r.selfBranchName ?? ''} ${r.selfAccountNo}` : ''),
                },
                { key: 'totalCount', header: '件数', width: 60, align: 'num' },
                { key: 'totalAmount', header: '金額', width: 130, align: 'num', format: 'money' },
                {
                  key: 'counts',
                  header: '内訳',
                  render: (r) => ['AUTO', 'CONFIRMED', 'UNKNOWN', 'IGNORED', 'DONE']
                    .filter((k) => r.counts?.[k])
                    .map((k) => `${{ AUTO: '自動', CONFIRMED: '確定', UNKNOWN: '不明', IGNORED: '対象外', DONE: '入金済' }[k]} ${r.counts[k]}`)
                    .join(' / '),
                },
                {
                  key: 'cancel',
                  header: '',
                  width: 70,
                  render: (r) => (
                    <button type="button" className="btn small" disabled={busy} onClick={() => cancelImport(r)}>
                      取消
                    </button>
                  ),
                },
              ]}
            />
          </Card>

          <Card title="明細">
            <LineActions line={selectedLine} withReceipt />
            {lines.loading ? <Loading /> : (
              <DataGrid
                rows={lines.data ?? []}
                rowKey={(r) => r.lineId}
                selectedKey={selectedLine?.lineId}
                onSelect={setSelectedLine}
                onActivate={(r) => setPicking(r)}
                maxHeight="40vh"
                empty="明細がありません。"
                columns={lineColumns(true)}
              />
            )}
          </Card>
        </>
      )}

      {tab === 'unknown' && (
        <Card title="相手の分からない入金">
          <NoteBox title="ここで確定すると、次回から自動で一致します">
            行を選んで [取引先を選ぶ] を押すと、名義の似ている取引先と、
            同じ金額の未入金がある取引先が候補で出ます。
          </NoteBox>

          <LineActions line={selectedLine} withReceipt={false} />

          <DataGrid
            rows={unknown.data ?? []}
            rowKey={(r) => r.lineId}
            selectedKey={selectedLine?.lineId}
            onSelect={setSelectedLine}
            onActivate={(r) => setPicking(r)}
            maxHeight="52vh"
            empty="相手の分からない入金はありません。"
            columns={lineColumns(false)}
          />
        </Card>
      )}

      {tab === 'accounts' && (
        <Card title="取引先ごとの振込依頼人名">
          <NoteBox title="覚えた名義の一覧です">
            不明一覧で取引先を確定すると、その名義がここに自動で登録されます (出どころ = 取込で学習)。
            あらかじめ分かっている名義は、[追加] で先に登録しておけます。
          </NoteBox>

          <Toolbar>
            <button type="button" className="btn primary" onClick={() => setEditingAccount({})}>
              追加
            </button>
          </Toolbar>

          <DataGrid
            rows={accounts.data ?? []}
            rowKey={(r) => r.accountId}
            onActivate={setEditingAccount}
            maxHeight="56vh"
            empty="まだ登録されていません。"
            columns={[
              { key: 'partnerCode', header: '取引先', width: 90 },
              { key: 'partnerName', header: '取引先名', width: 200 },
              { key: 'payerName', header: '振込依頼人名', width: 200 },
              { key: 'normalizedName', header: '突合に使う形', width: 180 },
              {
                key: 'accountNo',
                header: '口座',
                width: 160,
                render: (r) => (r.accountNo
                  ? `${r.bankCode ?? ''}-${r.branchCode ?? ''} ${r.accountType === '2' ? '当座' : '普通'} ${r.accountNo}`
                  : ''),
              },
              { key: 'sourceName', header: '出どころ', width: 110 },
              { key: 'matchCount', header: '一致回数', width: 80, align: 'num' },
              { key: 'lastMatchedAt', header: '最後に一致', width: 110, format: 'date' },
              {
                key: 'edit',
                header: '',
                width: 120,
                render: (r) => (
                  <>
                    <button type="button" className="btn small" onClick={() => setEditingAccount(r)}>編集</button>
                    {' '}
                    <button type="button" className="btn small" onClick={() => deleteAccount(r)}>削除</button>
                  </>
                ),
              },
            ]}
          />
        </Card>
      )}

      {picking && (
        <EbCandidatePicker
          line={picking}
          onClose={() => setPicking(null)}
          onConfirm={(partnerCode, learn) => {
            setPicking(null);
            confirmLine(picking, partnerCode, learn);
          }}
        />
      )}

      {editingAccount && (
        <EbAccountEditor
          account={editingAccount}
          onClose={() => setEditingAccount(null)}
          onSaved={() => { setEditingAccount(null); reload(); }}
        />
      )}
    </>
  );
}
