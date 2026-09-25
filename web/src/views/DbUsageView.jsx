/**
 * データベース使用状況。
 *
 * いまの値を見るだけなら「テーブル負荷状況」で足りる。
 * この画面は <b>記録を残して、いつからどれだけ増えたか</b>を見るためのもの。
 *
 * 記録が要る理由は 2 つ。
 *   ・読み書きの回数はデータベースが閉じると 0 に戻る
 *     (AUTO_CLOSE が有効だと、最後の接続が切れた時点で消える)
 *   ・行数と大きさは「いまいくつか」しか分からず、増え方が分からない
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import { dateTime } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import { MetricChart } from '../components/MetricChart.jsx';
import { deltaText, forecast, sizeText } from '../lib/db-stat-view.js';
import {
  Card, ConfirmModal, DataGrid, ErrorText, Loading, NoteBox, OkBox,
  PageHead, Select, Stat, StatRow, Tabs, TextInput, Toolbar,
} from '../components/ui.jsx';

export default function DbUsageView() {
  const [tick, setTick] = useState(0);
  const [note, setNote] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [growth, setGrowth] = useState(null);
  const [message, setMessage] = useState('');
  const [deleting, setDeleting] = useState(null);
  const [tab, setTab] = useState('growth');

  const snapshots = useAsync(() => api.get('/api/dbstat/snapshots'), [tick]);
  const files = useAsync(() => api.get('/api/dbstat/files'), [tick]);

  const { busy, error, setError, run } = useAction(() => setTick((v) => v + 1));

  const rows = snapshots.data ?? [];

  /* 既定は「いちばん古い → 最新」。いちばん知りたいのがそこなので、
     選ばせる手間を省いて、開いた時点で差まで出しておく。

     1 度だけ動かしたいので ref で見張る。
     依存に rows を置くと、読むたびに配列の中身が別物になって
     後始末が走り、せっかく取った結果を捨ててしまう。 */
  const autoCompared = useRef(false);

  useEffect(() => {
    if (autoCompared.current || rows.length < 2) return;
    autoCompared.current = true;

    const oldest = String(rows[rows.length - 1].snapshotId);
    const newest = String(rows[0].snapshotId);
    setFrom(oldest);
    setTo(newest);

    api.get(`/api/dbstat/compare?from=${oldest}&to=${newest}`)
      .then(setGrowth)
      .catch(() => { /* 出せなくても一覧は見られる */ });
  }, [rows]);

  const choices = rows.map((s) => ({
    value: String(s.snapshotId),
    label: `${dateTime(s.takenAt)}  ${s.snapshotNo}`,
  }));

  const chart = useMemo(() => {
    /* 記録は新しい順に来るので、グラフは古い順に直す */
    const ordered = [...rows].reverse().slice(-24);
    if (ordered.length === 0) return null;

    return {
      labels: ordered.map((s) => dateTime(s.takenAt).slice(5, 10)),
      series: [
        { name: 'テーブル合計 (MB)', values: ordered.map((s) => round1(s.totalKb / 1024)) },
        { name: 'データファイル (MB)', values: ordered.map((s) => round1(s.dataSizeKb / 1024)) },
      ],
    };
  }, [rows]);

  if (snapshots.loading && rows.length === 0) return <Loading />;
  if (snapshots.error) return <ErrorText>{snapshots.error}</ErrorText>;

  const latest = rows[0];

  const take = () => run(async () => {
    const s = await api.post('/api/dbstat/snapshots', { note });
    setNote('');
    setMessage(`${s.snapshotNo} として記録しました (${s.tableCount} 表 / ${sizeText(s.totalKb)})。`);
  });

  const compare = async () => {
    setError('');
    setMessage('');
    try {
      setGrowth(await api.get(`/api/dbstat/compare?from=${from}&to=${to}`));
      setTab('growth');
    } catch (e) {
      setError(e.message);
    }
  };

  const remove = () => run(async () => {
    await api.del(`/api/dbstat/snapshots/${deleting.snapshotId}`);
    setDeleting(null);
    setGrowth(null);
    setMessage('記録を消しました。');
  });

  return (
    <>
      <PageHead
        title="データベース使用状況"
        description={'使用状況を記録して残します。2 つの記録を選ぶと、その間にどれだけ増えたかが分かります。'}
      />

      <StatRow>
        <Stat label="記録" value={rows.length} format="qty" unit="件" />
        <Stat label="行数 (最新)" value={latest?.totalRows ?? 0} format="qty" unit="行" />
        <Stat label="テーブル合計" value={sizeText(latest?.totalKb)} format="text" />
        <Stat label="データファイル" value={sizeText(latest?.dataSizeKb)} format="text" />
        <Stat label="空き" value={sizeText(latest?.dataFreeKb)} format="text" />
      </StatRow>

      <Toolbar note={forecast(rows)}>
        <TextInput label="メモ" value={note} onChange={setNote} style={{ minWidth: 240 }} />
        <button type="button" className="btn primary" disabled={busy} onClick={take}>
          いま記録する
        </button>
        <Select label="比べる (前)" value={from} onChange={setFrom} options={choices} empty="(選ぶ)" />
        <Select label="(後)" value={to} onChange={setTo} options={choices} empty="(選ぶ)" />
        <button type="button" className="btn" disabled={!from || !to} onClick={compare}>比べる</button>
      </Toolbar>

      <ErrorText>{error}</ErrorText>
      {message && <OkBox title={message}>記録は下の一覧に残ります。</OkBox>}

      {rows.length === 0 && (
        <NoteBox title="まだ記録がありません">
          [いま記録する] を押すと、その時点の行数・大きさ・読み書きの回数を残します。
          2 回以上取ると、その間にどれだけ増えたかを出せます。
        </NoteBox>
      )}

      <div className="tile-row" style={{ alignItems: 'stretch' }}>
        <Card title="記録の一覧 (新しい順)" style={{ flex: 3, minWidth: 560 }}>
          <DataGrid
            rows={rows}
            rowKey={(s) => s.snapshotId}
            selectedKey={deleting?.snapshotId}
            onSelect={setDeleting}
            maxHeight="30vh"
            empty="まだ記録がありません。"
            columns={[
              { key: 'snapshotNo', header: '記録番号', width: 130 },
              { key: 'takenAt', header: '日時', width: 140, format: 'datetime' },
              { key: 'takenByName', header: '取り方', width: 70 },
              { key: 'tableCount', header: '表', width: 50, align: 'num' },
              { key: 'totalRows', header: '行数', width: 110, align: 'num', format: 'qty' },
              { key: 'totalKb', header: 'テーブル合計', width: 110, align: 'num', render: (s) => sizeText(s.totalKb) },
              {
                key: 'dataSizeKb',
                header: 'データファイル',
                width: 150,
                align: 'num',
                render: (s) => `${sizeText(s.dataSizeKb)} (使用 ${s.dataUsedPercent}%)`,
              },
              { key: 'dataFreeKb', header: '空き', width: 100, align: 'num', render: (s) => sizeText(s.dataFreeKb) },
              {
                key: 'logSizeKb',
                header: 'ログ',
                width: 130,
                align: 'num',
                render: (s) => `${sizeText(s.logSizeKb)} (${s.logUsedPercent}%)`,
              },
              {
                key: 'totalReads',
                header: '読み取り',
                width: 100,
                align: 'num',
                render: (s) => (s.statsAvailable ? s.totalReads.toLocaleString('en-US') : '—'),
              },
              {
                key: 'totalWrites',
                header: '更新',
                width: 100,
                align: 'num',
                render: (s) => (s.statsAvailable ? s.totalWrites.toLocaleString('en-US') : '—'),
              },
              { key: 'takenByUserName', header: '実行者', width: 100 },
              { key: 'note', header: 'メモ', wrap: true },
            ]}
          />
          <Toolbar>
            <button
              type="button" className="btn" disabled={!deleting}
              onClick={() => setDeleting((d) => (d ? { ...d, confirm: true } : null))}
            >
              選んだ記録を消す
            </button>
            <button
              type="button" className="btn"
              onClick={() => downloadCsv('データベース使用状況', rows, [
                { header: '記録番号', key: 'snapshotNo' },
                { header: '日時', key: 'takenAt' },
                { header: '取り方', key: 'takenByName' },
                { header: '表', key: 'tableCount' },
                { header: '行数', key: 'totalRows' },
                { header: 'テーブル合計KB', key: 'totalKb' },
                { header: 'データファイルKB', key: 'dataSizeKb' },
                { header: '使用KB', key: 'dataUsedKb' },
                { header: 'ログKB', key: 'logSizeKb' },
                { header: '読み取り', key: 'totalReads' },
                { header: '更新', key: 'totalWrites' },
                { header: '実行者', key: 'takenByUserName' },
                { header: 'メモ', key: 'note' },
              ])}
            >
              CSV 出力
            </button>
          </Toolbar>
        </Card>

        <Card title="推移" style={{ flex: 2, minWidth: 380 }}>
          {chart
            ? <MetricChart kind="LINE" data={chart} height={240} />
            : <div className="empty">記録が 1 件以上あると、推移を出します。</div>}
        </Card>
      </div>

      <Card>
        <Tabs
          active={tab}
          onChange={setTab}
          tabs={[
            { key: 'growth', label: '2 つの記録の差' },
            { key: 'files', label: 'いまのファイル' },
          ]}
        />

        {tab === 'growth' && (growth ? <Growth growth={growth} /> : (
          <NoteBox title="比べる 2 つの記録を選んでください">
            上の [比べる (前)] と [(後)] を選んで [比べる] を押すと、
            機能ごとにどれだけ増えたかが出ます。
          </NoteBox>
        ))}

        {tab === 'files' && (
          <DataGrid
            rows={files.data ?? []}
            rowKey={(f) => f.name}
            maxHeight="36vh"
            empty="ファイルの情報を読めませんでした。"
            columns={[
              { key: 'name', header: 'ファイル', width: 200 },
              { key: 'typeDesc', header: '種類', width: 80, render: (f) => (f.typeDesc === 'LOG' ? 'ログ' : 'データ') },
              { key: 'sizeKb', header: '確保済み', width: 110, align: 'num', render: (f) => sizeText(f.sizeKb) },
              { key: 'usedKb', header: '使用', width: 110, align: 'num', render: (f) => sizeText(f.usedKb) },
              { key: 'freeKb', header: '空き', width: 110, align: 'num', render: (f) => sizeText(f.freeKb) },
              {
                key: 'maxSizeKb',
                header: '上限',
                width: 110,
                align: 'num',
                render: (f) => (f.unlimited ? '無制限' : sizeText(f.maxSizeKb)),
              },
              { key: 'physicalName', header: '場所', wrap: true },
            ]}
          />
        )}
      </Card>

      {deleting?.confirm && (
        <ConfirmModal
          title="記録を消す"
          message={`${deleting.snapshotNo} (${dateTime(deleting.takenAt)}) の記録を消します。よろしいですか?`}
          danger
          onConfirm={remove}
          onClose={() => setDeleting((d) => ({ ...d, confirm: false }))}
        />
      )}
    </>
  );
}

/*============================================================
 * 差
 *==========================================================*/

function Growth({ growth }) {
  const { from, to, days, rowDelta, kbDelta, kbPerDay, daysUntilFull, rows } = growth;

  return (
    <>
      <p className="sub" style={{ margin: '0 0 10px' }}>
        {dateTime(from.takenAt)} → {dateTime(to.takenAt)} ({days} 日)
        {' ／ '}行 {rowDelta.toLocaleString('en-US')}
        {' ／ '}{deltaText(kbDelta)}
        {kbPerDay !== null && ` ／ 1 日あたり ${sizeText(kbPerDay)}`}
        {daysUntilFull !== null && ` ／ いまの空きだと約 ${daysUntilFull.toLocaleString('en-US')} 日ぶん`}
      </p>

      <DataGrid
        rows={rows}
        rowKey={(r) => r.tableName}
        maxHeight="36vh"
        empty="差がありません。"
        columns={[
          { key: 'categoryName', header: '区分', width: 85 },
          { key: 'featureName', header: '機能', width: 170 },
          { key: 'role', header: '内容', width: 200 },
          { key: 'fromRows', header: '前の行数', width: 100, align: 'num', format: 'qty' },
          { key: 'toRows', header: '後の行数', width: 100, align: 'num', format: 'qty' },
          { key: 'rowDelta', header: '増えた行数', width: 110, align: 'num', format: 'qty' },
          { key: 'rowPercent', header: '増加率', width: 80, align: 'num', render: (r) => `${r.rowPercent}%` },
          { key: 'kbDelta', header: '増えた大きさ', width: 120, align: 'num', render: (r) => deltaText(r.kbDelta) },
          { key: 'reads', header: '期間中の読み取り', width: 130, align: 'num', format: 'qty' },
          { key: 'writes', header: '期間中の更新', width: 120, align: 'num', format: 'qty' },
          {
            key: 'counterReset',
            header: '注記',
            wrap: true,
            render: (r) => (r.counterReset ? '読み書きの回数が途中で 0 に戻っています' : ''),
          },
        ]}
      />
    </>
  );
}

/*============================================================
 * 小さな道具
 *==========================================================*/

function round1(v) {
  return Math.round(v * 10) / 10;
}
