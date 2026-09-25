/**
 * テーブル負荷状況。
 *
 * 機能が増えてテーブルが 130 を超えたので、
 * どの機能がどれだけ持っていて、どれだけ読み書きされているかを見る。
 *
 * 並べるのはテーブル名ではなく <b>機能名</b>。
 * テーブル名を並べても、どの業務が重いのかが読み取れないため。
 * テーブル名が要るときだけ列を足す。
 *
 * 読み書きの回数はデータベースが開いてからの累計で、閉じると 0 に戻る。
 * そのため画面の上に「いつからの数字か」を必ず出す。
 */

import { useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import { dateTime } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import { sizeText, warningText } from '../lib/db-stat-view.js';
import { MetricChart } from '../components/MetricChart.jsx';
import {
  Card, CheckBox, DataGrid, ErrorText, Loading, NoteBox, OkBox,
  PageHead, Select, Stat, StatRow, Toolbar, WarnBox,
} from '../components/ui.jsx';

const SORTS = [
  { value: 'size', label: '大きさ順' },
  { value: 'rows', label: '行数順' },
  { value: 'access', label: '読み書き順' },
  { value: 'perRow', label: '1行あたり順' },
  { value: 'feature', label: '機能順' },
];

export default function DbLoadView() {
  const [fragment, setFragment] = useState(false);
  const [showTable, setShowTable] = useState(false);
  const [sort, setSort] = useState('size');
  const [category, setCategory] = useState('');
  const [feature, setFeature] = useState('');
  const [message, setMessage] = useState('');
  const [tick, setTick] = useState(0);

  const load = useAsync(
    () => api.get(`/api/dbstat/load${fragment ? '?fragment=1' : ''}`), [fragment, tick]);

  const { busy, error, run } = useAction(() => setTick((v) => v + 1));

  const data = load.data;

  const categories = useMemo(() => {
    const set = new Set((data?.features ?? []).map((f) => f.categoryName));
    return [...set].sort();
  }, [data]);

  const rows = useMemo(() => {
    let list = data?.tables ?? [];

    if (category) list = list.filter((t) => t.categoryName === category);
    if (feature) list = list.filter((t) => t.featureKey === feature);

    const by = {
      size: (a, b) => b.totalKb - a.totalKb,
      rows: (a, b) => b.rowCount - a.rowCount,
      access: (a, b) => b.access - a.access,
      perRow: (a, b) => b.bytesPerRow - a.bytesPerRow,
      feature: (a, b) => (a.categoryName.localeCompare(b.categoryName)
        || a.featureName.localeCompare(b.featureName)
        || a.tableName.localeCompare(b.tableName)),
    };

    return [...list].sort(by[sort] ?? by.size);
  }, [data, category, feature, sort]);

  const chart = useMemo(() => {
    const top = (data?.features ?? []).slice(0, 10);
    if (top.length === 0) return null;

    return {
      labels: top.map((f) => f.featureName),
      series: [{
        name: '大きさ (MB)',
        values: top.map((f) => Math.round((f.totalKb / 1024) * 10) / 10),
      }],
    };
  }, [data]);

  if (load.loading && !data) return <Loading />;
  if (load.error) return <ErrorText>{load.error}</ErrorText>;

  const limits = data?.thresholds ?? { warnRows: 1e9, warnKb: 1e9, warnFragment: 100 };
  const totalKb = Math.max(1, data?.totalKb ?? 1);

  const take = () => run(async () => {
    await api.post('/api/dbstat/snapshots', { note: 'テーブル負荷状況から' });
    setMessage('いまの使用状況を記録しました。「データベース使用状況」で前の記録との差を見られます。');
  });

  const exportCsv = () => downloadCsv('テーブル負荷状況', rows, [
    { header: '区分', key: 'categoryName' },
    { header: '機能', key: 'featureName' },
    { header: '内容', key: 'role' },
    { header: 'テーブル', key: 'tableName' },
    { header: '行数', key: 'rowCount' },
    { header: 'データKB', key: 'dataKb' },
    { header: '索引KB', key: 'indexKb' },
    { header: '合計KB', key: 'totalKb' },
    { header: '1行あたりB', key: 'bytesPerRow' },
    { header: '読み取り', key: 'reads' },
    { header: '更新', key: 'writes' },
    { header: '最終アクセス', key: 'lastAccessAt' },
    { header: '断片化%', key: 'maxFragmentPercent' },
    { header: '注意', value: (t) => warningText(t, limits) },
  ]);

  return (
    <>
      <PageHead
        title="テーブル負荷状況"
        description={'どの機能がどれだけデータを持ち、どれだけ読み書きされているかを見ます。'
          + '読み書きの回数は、データベースが開いてからの累計です。'}
      />

      <StatRow>
        <Stat label="テーブル" value={data?.tableCount ?? 0} format="qty" unit="表" />
        <Stat label="行数の合計" value={data?.totalRows ?? 0} format="qty" unit="行" />
        <Stat label="大きさの合計" value={sizeText(data?.totalKb)} format="text" />
        <Stat label="読み取り" value={data?.totalReads ?? 0} format="qty" unit="回" />
        <Stat label="更新" value={data?.totalWrites ?? 0} format="qty" unit="回" />
      </StatRow>

      <Toolbar
        note={data?.statsAvailable
          ? `読み書きの回数は ${data.statsSinceAt ? dateTime(data.statsSinceAt) : '(いつからか不明)'} からの累計です`
          : '読み書きの回数は読めませんでした'}
      >
        <Select label="並び" value={sort} onChange={setSort} options={SORTS} />
        <Select
          label="区分" value={category} onChange={(v) => { setCategory(v); setFeature(''); }}
          empty="すべて" options={categories.map((c) => ({ value: c, label: c }))}
        />
        <CheckBox label="索引の断片化も調べる" checked={fragment} onChange={setFragment} />
        <CheckBox label="テーブル名も出す" checked={showTable} onChange={setShowTable} />
        <button type="button" className="btn" onClick={() => setTick((v) => v + 1)}>最新にする</button>
        <button type="button" className="btn primary" disabled={busy} onClick={take}>記録を取る</button>
        <button type="button" className="btn" onClick={exportCsv}>CSV 出力</button>
      </Toolbar>

      <ErrorText>{error}</ErrorText>
      {message && <OkBox title={message}>記録は「データベース使用状況」に残ります。</OkBox>}

      {data?.statsNote && <WarnBox title="読み書きの回数について">{data.statsNote}</WarnBox>}

      <div className="tile-row" style={{ alignItems: 'stretch' }}>
        <Card title="機能ごと" style={{ flex: 3, minWidth: 520 }}>
          <DataGrid
            rows={data?.features ?? []}
            rowKey={(f) => f.featureKey}
            selectedKey={feature}
            onSelect={(f) => setFeature(feature === f.featureKey ? '' : f.featureKey)}
            maxHeight="30vh"
            empty="表がありません。"
            columns={[
              { key: 'categoryName', header: '区分', width: 90 },
              { key: 'featureName', header: '機能', width: 190 },
              { key: 'tableCount', header: '表', width: 50, align: 'num' },
              { key: 'rowCount', header: '行数', width: 110, align: 'num', format: 'qty' },
              { key: 'totalKb', header: '大きさ', width: 100, align: 'num', render: (f) => sizeText(f.totalKb) },
              {
                key: 'share',
                header: '占める割合',
                width: 100,
                align: 'num',
                render: (f) => `${Math.round((f.totalKb * 1000) / totalKb) / 10}%`,
              },
              { key: 'reads', header: '読み取り', width: 100, align: 'num', format: 'qty' },
              { key: 'writes', header: '更新', width: 100, align: 'num', format: 'qty' },
            ]}
          />
          <p className="sub" style={{ marginTop: 6 }}>
            行を押すと、その機能のテーブルだけを下に出します。もう一度押すと元に戻ります。
          </p>
        </Card>

        <Card title="大きさの上位 (機能)" style={{ flex: 2, minWidth: 380 }}>
          {chart
            ? <MetricChart kind="HBAR" data={chart} showValues height={240} />
            : <div className="empty">表示するデータがありません。</div>}
        </Card>
      </div>

      <Card title={`テーブルごと (${rows.length} 表)`}>
        <DataGrid
          rows={rows}
          rowKey={(t) => t.tableName}
          maxHeight="46vh"
          empty="この条件に当てはまる表がありません。"
          columns={[
            { key: 'categoryName', header: '区分', width: 85 },
            { key: 'featureName', header: '機能', width: 160 },
            { key: 'role', header: '内容', width: 200 },
            ...(showTable ? [{ key: 'tableName', header: 'テーブル', width: 170 }] : []),
            { key: 'rowCount', header: '行数', width: 95, align: 'num', format: 'qty' },
            { key: 'dataKb', header: 'データ', width: 85, align: 'num', render: (t) => sizeText(t.dataKb) },
            { key: 'indexKb', header: '索引', width: 85, align: 'num', render: (t) => sizeText(t.indexKb) },
            { key: 'totalKb', header: '合計', width: 85, align: 'num', render: (t) => sizeText(t.totalKb) },
            {
              key: 'bytesPerRow',
              header: '1行あたり',
              width: 90,
              align: 'num',
              render: (t) => (t.rowCount > 0 ? `${t.bytesPerRow.toLocaleString('en-US')} B` : '—'),
            },
            { key: 'reads', header: '読み取り', width: 95, align: 'num', format: 'qty' },
            { key: 'writes', header: '更新', width: 95, align: 'num', format: 'qty' },
            {
              key: 'lastAccessAt',
              header: '最終アクセス',
              width: 140,
              render: (t) => (t.lastAccessAt ? dateTime(t.lastAccessAt) : '—'),
            },
            {
              key: 'maxFragmentPercent',
              header: '断片化',
              width: 80,
              align: 'num',
              render: (t) => (t.maxFragmentPercent === null ? '—' : `${t.maxFragmentPercent}%`),
            },
            { key: 'warn', header: '注意', wrap: true, render: (t) => warningText(t, limits) },
          ]}
        />
      </Card>

      {!data?.fragmentChecked && (
        <NoteBox title="断片化は既定では調べません">
          索引のページを数えるので、表が大きいと時間がかかります。
          必要なときだけ [索引の断片化も調べる] を入れてください。
        </NoteBox>
      )}
    </>
  );
}
