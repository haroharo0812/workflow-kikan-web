/**
 * 月次締め・決算。
 *
 * 締める前に必ず事前チェックを出す。「要対応」が 1 つでもあれば締められない。
 * 決算確定は取り消せないので、何が起きるかを確認画面で先に見せる。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useSession } from '../api/session.jsx';
import { useAsync, useAction } from '../lib/useAsync.js';
import { date, money } from '../lib/format.js';
import {
  Card, ConfirmModal, DataGrid, ErrorText, Loading, NoteBox, OkBox, PageHead,
  ReasonModal, Select, StatusBadge, Tabs, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function ClosingView() {
  const { user } = useSession();
  const canEdit = user.isAccountingStaff;

  const [tab, setTab] = useState('monthly');
  const [fiscalYear, setFiscalYear] = useState(null);

  const years = useAsync(() => api.get('/api/master/fiscal-years'), []);
  const fy = fiscalYear ?? years.data?.currentFiscalYear ?? null;

  const status = useAsync(
    () => (fy ? api.get('/api/closing/status' + qs({ fiscalYear: fy })) : Promise.resolve(null)),
    [fy]);

  return (
    <>
      <PageHead
        title="決算処理"
        description="月次締めと年度の決算確定を行います。締めた期間には仕訳を登録できなくなります。"
      />

      {!canEdit && (
        <WarnBox title="参照のみ">
          締め・決算を実行できるのは経理担当者と管理者だけです。状況の確認はできます。
        </WarnBox>
      )}

      <Toolbar>
        <Select
          label="会計年度" value={String(fy ?? '')} onChange={(v) => setFiscalYear(Number(v))}
          options={(years.data?.years ?? []).map((y) => ({
            value: String(y.fiscalYear),
            label: `${y.fiscalYear}年度 (${date(y.startDate)} 〜 ${date(y.endDate)})`
              + (y.status === 'CLOSED' ? ' 確定済' : ''),
          }))}
        />
      </Toolbar>

      <Tabs
        active={tab} onChange={setTab}
        tabs={[
          { key: 'monthly', label: '月次締め' },
          { key: 'year', label: '決算確定' },
          { key: 'opening', label: '期首残高' },
        ]}
      />

      <ErrorText>{years.error || status.error}</ErrorText>

      {!fy ? <Loading /> : tab === 'monthly' ? (
        <MonthlyTab
          fiscalYear={fy} canEdit={canEdit}
          periods={status.data?.periods ?? []} onChanged={status.reload}
        />
      ) : tab === 'year' ? (
        <YearTab
          fiscalYear={fy} canEdit={canEdit}
          year={(years.data?.years ?? []).find((y) => y.fiscalYear === fy)}
          onChanged={async () => { await years.reload(); await status.reload(); }}
        />
      ) : (
        <OpeningTab fiscalYear={fy} canEdit={canEdit} />
      )}
    </>
  );
}

/*============================================================
 * 月次締め
 *==========================================================*/

function MonthlyTab({ fiscalYear, canEdit, periods, onChanged }) {
  const [periodNo, setPeriodNo] = useState(null);
  const [reopening, setReopening] = useState(false);

  const target = periods.find((p) => p.periodNo === periodNo);

  const check = useAsync(
    () => (periodNo
      ? api.get('/api/closing/monthly/check' + qs({ fiscalYear, periodNo }))
      : Promise.resolve(null)),
    [fiscalYear, periodNo]);

  const act = useAction(async () => { await check.reload(); await onChanged(); });

  const checks = check.data ?? [];
  const blocking = checks.filter((c) => c.isBlocking);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '380px minmax(0, 1fr)', gap: 14 }}>
      <Card title={`${fiscalYear}年度 の会計期間`}>
        <DataGrid
          rows={periods}
          rowKey={(p) => p.periodNo}
          selectedKey={periodNo}
          onSelect={(p) => setPeriodNo(p.periodNo)}
          maxHeight="58vh"
          columns={[
            {
              key: 'periodNo', header: '期間', width: 80,
              render: (p) => (p.periodNo === 13 ? '決算整理' : `第${p.periodNo}期間`),
            },
            { key: 'startDate', header: '開始', width: 95, format: 'date' },
            { key: 'endDate', header: '終了', width: 95, format: 'date' },
            {
              key: 'status', header: '状態', width: 75,
              render: (p) => <StatusBadge status={p.status} label={p.isClosed ? '締め済' : 'オープン'} />,
            },
          ]}
        />
      </Card>

      <Card title="事前チェック">
        {!periodNo ? (
          <div style={{ color: 'var(--sub)' }}>左の一覧から締める会計期間を選んでください。</div>
        ) : check.loading ? <Loading /> : (
          <>
            <div className="check-list" style={{ marginBottom: 12 }}>
              {checks.map((c, i) => (
                <div key={i} className={`check-item ${c.isBlocking ? 'blocking' : ''}`}>
                  <div className="title">{c.isBlocking ? '要対応' : '確認'} : {c.title}</div>
                  <div>{c.detail}</div>
                </div>
              ))}
            </div>

            {blocking.length === 0 ? (
              <OkBox title="締められます">
                対応が必要な項目はありません。
              </OkBox>
            ) : (
              <WarnBox title={`${blocking.length} 件の対応が必要です`}>
                すべて解消してから締めてください。
              </WarnBox>
            )}

            <Toolbar>
              <button
                type="button" className="btn primary"
                disabled={!canEdit || act.busy || blocking.length > 0 || target?.isClosed}
                onClick={() => act.run(
                  () => api.post('/api/closing/monthly/close', { fiscalYear, periodNo }),
                  { confirmMessage: `第${periodNo}期間を締めます。この期間には仕訳を登録できなくなります。よろしいですか。` })}
              >
                この期間を締める
              </button>
              <button
                type="button" className="btn"
                disabled={!canEdit || act.busy || !target?.isClosed}
                onClick={() => setReopening(true)}
              >
                締めを解除する
              </button>
            </Toolbar>

            <ErrorText>{act.error}</ErrorText>
          </>
        )}
      </Card>

      {reopening && (
        <ReasonModal
          title="月次締めの解除"
          message={`第${periodNo}期間の締めを解除します。解除の理由は監査ログに残ります。`}
          confirmLabel="解除する"
          onClose={() => setReopening(false)}
          onConfirm={(reason) => {
            setReopening(false);
            act.run(() => api.post('/api/closing/monthly/reopen', { fiscalYear, periodNo, reason }));
          }}
        />
      )}
    </div>
  );
}

/*============================================================
 * 決算確定
 *==========================================================*/

function YearTab({ fiscalYear, canEdit, year, onChanged }) {
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState(null);

  const check = useAsync(
    () => api.get('/api/closing/year/check' + qs({ fiscalYear })),
    [fiscalYear]);

  const act = useAction(async () => { await check.reload(); await onChanged(); });

  const checks = check.data ?? [];
  const blocking = checks.filter((c) => c.isBlocking);

  const close = () => {
    setConfirming(false);
    act.run(async () => {
      setResult(await api.post('/api/closing/year/close', { fiscalYear }));
    });
  };

  return (
    <>
      <NoteBox title="決算確定で行うこと">
        <ol style={{ margin: '4px 0 0', paddingLeft: 20 }}>
          <li>収益・費用を損益勘定へ振り替え、当期純利益を繰越利益剰余金へ振り替えます。</li>
          <li>次年度 ({fiscalYear + 1}年度) を作り、貸借対照表科目の残高を期首残高として繰り越します。</li>
          <li>すべての会計期間と年度を締め、現在の会計年度を次年度に進めます。</li>
        </ol>
        確定した年度は仕訳の登録・変更ができなくなります。取り消しはできません。
      </NoteBox>

      {result && (
        <OkBox title="決算を確定しました">
          損益振替仕訳 (仕訳ID {result.transferJournalId}) を作成し、
          当期純利益 {money(result.netIncome)} 円を繰越利益剰余金へ振り替えました。
          {result.nextFiscalYear}年度へ {result.carriedCount} 件の期首残高を繰り越しています。
        </OkBox>
      )}

      <Card title={`${fiscalYear}年度 決算の事前チェック`}>
        {check.loading ? <Loading /> : (
          <>
            <div className="check-list" style={{ marginBottom: 12 }}>
              {checks.map((c, i) => (
                <div key={i} className={`check-item ${c.isBlocking ? 'blocking' : ''}`}>
                  <div className="title">{c.isBlocking ? '要対応' : '確認'} : {c.title}</div>
                  <div>{c.detail}</div>
                </div>
              ))}
            </div>

            {blocking.length === 0 ? (
              <OkBox title="決算を確定できます">対応が必要な項目はありません。</OkBox>
            ) : (
              <WarnBox title={`${blocking.length} 件の対応が必要です`}>
                すべて解消してから決算確定してください。
              </WarnBox>
            )}

            <Toolbar>
              <button
                type="button" className="btn primary"
                disabled={!canEdit || act.busy || blocking.length > 0 || year?.status === 'CLOSED'}
                onClick={() => setConfirming(true)}
              >
                {fiscalYear}年度の決算を確定する
              </button>
            </Toolbar>

            <ErrorText>{act.error}</ErrorText>
          </>
        )}
      </Card>

      {confirming && (
        <ConfirmModal
          title="決算確定"
          danger
          confirmLabel="確定する"
          message={`${fiscalYear}年度の決算を確定します。\n\n`
            + '・損益振替仕訳を作成して転記します\n'
            + `・${fiscalYear + 1}年度を作り、期首残高を繰り越します\n`
            + `・${fiscalYear}年度は仕訳の登録・変更ができなくなります\n\n`
            + 'この操作は取り消せません。よろしいですか。'}
          onClose={() => setConfirming(false)}
          onConfirm={close}
        />
      )}
    </>
  );
}

/*============================================================
 * 期首残高
 *==========================================================*/

function OpeningTab({ fiscalYear, canEdit }) {
  const ob = useAsync(
    () => api.get('/api/closing/opening-balance' + qs({ fiscalYear })),
    [fiscalYear]);

  const rows = ob.data?.rows ?? [];
  const dr = rows.reduce((s, r) => s + r.debitAmount, 0);
  const cr = rows.reduce((s, r) => s + r.creditAmount, 0);

  return (
    <>
      <NoteBox title="期首残高">
        前年度の決算確定で自動的に作られます。導入初年度だけ、ここに載る内容を
        システム管理者が直接登録します。借方合計と貸方合計は必ず一致します。
      </NoteBox>

      {Math.round(dr) === Math.round(cr) ? (
        <OkBox title="貸借は一致しています">借方・貸方とも {money(dr)} 円です。</OkBox>
      ) : (
        <WarnBox title="貸借が一致していません">
          借方 {money(dr)} 円 ／ 貸方 {money(cr)} 円。
        </WarnBox>
      )}

      <ErrorText>{ob.error}</ErrorText>

      {ob.loading ? <Loading /> : (
        <Card title={`${fiscalYear}年度 期首残高`}>
          <DataGrid
            rows={rows}
            rowKey={(r) => `${r.accountCode}-${r.deptCode}`}
            maxHeight="58vh"
            empty={canEdit
              ? '期首残高が登録されていません。前年度の決算を確定すると自動で作られます。'
              : '期首残高が登録されていません。'}
            columns={[
              { key: 'accountCode', header: 'コード', width: 80 },
              { key: 'accountName', header: '勘定科目', width: 200 },
              { key: 'deptName', header: '部門', width: 140 },
              { key: 'debitAmount', header: '借方', width: 140, align: 'num', format: 'money' },
              { key: 'creditAmount', header: '貸方', width: 140, align: 'num', format: 'money' },
            ]}
          />
        </Card>
      )}
    </>
  );
}
