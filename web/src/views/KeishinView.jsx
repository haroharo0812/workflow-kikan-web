/**
 * 経営事項審査。
 *
 * 完成工事高は工事マスタから、技術職員数は名簿から集める。
 * 評点は換算表 (m_keishin_score_rule) に沿って試算する。
 *
 * ここで出る評点は試算である。申請に使う前に、換算表が最新の告示と
 * 合っているかを必ず確かめる必要がある。
 */

import { useState } from 'react';
import { api, qs } from '../api/client.js';
import { useAsync, useAction } from '../lib/useAsync.js';
import { date, money, percent, today } from '../lib/format.js';
import { downloadCsv } from '../lib/csv.js';
import {
  Card, CheckBox, DataGrid, DateInput, ErrorText, Loading, Modal, NoteBox, PageHead,
  Select, Stat, StatRow, StatusBadge, Tabs, TextArea, TextInput, Toolbar, WarnBox,
} from '../components/ui.jsx';

export default function KeishinView() {
  const [tab, setTab] = useState('keishin');
  const masters = useAsync(() => api.get('/api/construction/keishin/masters'), []);

  return (
    <>
      <PageHead
        title="経営事項審査"
        description="完成工事高と技術職員から評点を試算します。換算表は告示に合わせて保守してください。"
      />

      {masters.data?.provisionalCount > 0 && (
        <WarnBox title="換算表が仮置きのままです">
          評点の換算表に、告示の数値へ入れ替えていない行が {masters.data.provisionalCount} 件あります。
          この試算はそのまま申請には使えません。「換算表」タブで数値を入れ替えてください。
        </WarnBox>
      )}

      <Tabs
        active={tab} onChange={setTab}
        tabs={[
          { key: 'keishin', label: '経審' },
          { key: 'engineer', label: '技術職員名簿' },
          { key: 'type', label: '許可業種' },
          { key: 'rule', label: '換算表' },
          { key: 'history', label: '工事経歴' },
        ]}
      />

      {masters.loading ? <Loading />
        : tab === 'keishin' ? <KeishinTab masters={masters.data} />
          : tab === 'engineer' ? <EngineerTab masters={masters.data} onChanged={masters.reload} />
            : tab === 'type' ? <ConstructionTypeTab masters={masters.data} onChanged={masters.reload} />
              : tab === 'rule' ? <ScoreRuleTab masters={masters.data} onChanged={masters.reload} />
                : <HistoryTab masters={masters.data} />}
    </>
  );
}

/*============================================================
 * 経審
 *==========================================================*/

function KeishinTab({ masters }) {
  const [openId, setOpenId] = useState(null);
  const [creating, setCreating] = useState(false);

  const list = useAsync(() => api.get('/api/construction/keishin'), []);
  const rows = list.data ?? [];

  return (
    <>
      <StatRow>
        <Stat label="登録数" value={rows.length} format="qty" unit="件" />
        <Stat label="最新の総合評定値 P" value={rows[0]?.scoreP ?? 0} format="qty" />
      </StatRow>

      <Toolbar note="行をダブルクリックすると内容を開きます。">
        <button type="button" className="btn primary" onClick={() => setCreating(true)}>経審を作成</button>
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.keishinId}
          onActivate={(r) => setOpenId(r.keishinId)}
          maxHeight="56vh"
          empty="経審がまだ作られていません。"
          columns={[
            { key: 'keishinNo', header: '番号', width: 145 },
            { key: 'title', header: '件名' },
            { key: 'baseDate', header: '審査基準日', width: 110, format: 'date' },
            { key: 'fiscalYear', header: '年度', width: 70, align: 'num' },
            { key: 'scoreX1', header: 'X1', width: 70, align: 'num' },
            { key: 'scoreX2', header: 'X2', width: 70, align: 'num' },
            { key: 'scoreY', header: 'Y', width: 70, align: 'num' },
            { key: 'scoreZ', header: 'Z', width: 70, align: 'num' },
            { key: 'scoreW', header: 'W', width: 70, align: 'num' },
            {
              key: 'scoreP', header: 'P (総合)', width: 90, align: 'num',
              render: (r) => <b>{r.scoreP}</b>,
            },
            {
              key: 'status', header: '状態', width: 80,
              render: (r) => <StatusBadge status={r.status} label={r.statusName} />,
            },
          ]}
        />
      )}

      {creating && (
        <CreateModal
          onClose={() => setCreating(false)}
          onDone={async (k) => { setCreating(false); await list.reload(); setOpenId(k.keishinId); }}
        />
      )}

      {openId && (
        <KeishinModal
          keishinId={openId}
          masters={masters}
          onClose={() => setOpenId(null)}
          onChanged={list.reload}
        />
      )}
    </>
  );
}

function CreateModal({ onClose, onDone }) {
  const { data: years } = useAsync(() => api.get('/api/master/fiscal-years'), []);
  const [form, setForm] = useState({ fiscalYear: '', baseDate: today(), title: '' });
  const act = useAction();

  const fiscalYear = form.fiscalYear || years?.currentFiscalYear || '';
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Modal
      title="経審の作成" onClose={onClose} width={560}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button
            type="button" className="btn primary" disabled={act.busy || !fiscalYear}
            onClick={() => act.run(async () => {
              const k = await api.post('/api/construction/keishin', {
                fiscalYear, baseDate: form.baseDate,
                title: form.title || `${fiscalYear}年度 経営事項審査`,
              });
              await onDone(k);
            })}
          >
            作成する
          </button>
        </>
      )}
    >
      <div className="formgrid">
        <Select
          label="審査対象の年度" value={String(fiscalYear)} onChange={(v) => set('fiscalYear')(Number(v))}
          options={(years?.years ?? []).map((y) => ({ value: String(y.fiscalYear), label: `${y.fiscalYear}年度` }))}
        />
        <DateInput label="審査基準日" value={form.baseDate} onChange={set('baseDate')} />
        <TextInput label="件名" value={form.title} onChange={set('title')} placeholder="2026年度 経営事項審査" />
      </div>
      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

function KeishinModal({ keishinId, masters, onClose, onChanged }) {
  const [k, setK] = useState(null);
  const [tab, setTab] = useState('score');
  const [result, setResult] = useState(null);

  const loaded = useAsync(
    () => api.get(`/api/construction/keishin/${keishinId}`).then((d) => { setK(d); return d; }),
    [keishinId]);

  const act = useAction(async () => { await onChanged(); });

  if (loaded.loading || !k) {
    return <Modal title="経審" onClose={onClose}><Loading /></Modal>;
  }

  const editable = k.isEditable;
  const set = (key) => (v) => setK((x) => ({ ...x, [key]: v }));

  const call = (path) => act.run(async () => {
    const r = await api.post(`/api/construction/keishin/${keishinId}/${path}`);
    setK(r.keishin ?? r);
    if (r.breakdown) setResult(r.breakdown);
  });

  return (
    <Modal
      title={`経審 ${k.keishinNo} ${k.title}`}
      onClose={onClose}
      width={1040}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
          {editable && (
            <>
              <button
                type="button" className="btn" disabled={act.busy}
                onClick={() => act.run(async () => setK(await api.put(`/api/construction/keishin/${keishinId}`, k)))}
              >
                保存
              </button>
              <button type="button" className="btn" disabled={act.busy} onClick={() => call('collect-works')}>
                完成工事高を集計
              </button>
              <button type="button" className="btn" disabled={act.busy} onClick={() => call('collect-engineers')}>
                技術職員を集計
              </button>
              <button type="button" className="btn primary" disabled={act.busy} onClick={() => call('calculate')}>
                評点を試算
              </button>
            </>
          )}
          {editable && k.status === 'CALCULATED' && (
            <button
              type="button" className="btn primary" disabled={act.busy}
              onClick={() => act.run(
                async () => setK(await api.post(`/api/construction/keishin/${keishinId}/submit`)),
                { confirmMessage: '提出済みにします。以後この経審は変更できません。' })}
            >
              提出済みにする
            </button>
          )}
        </>
      )}
    >
      <StatRow>
        <Stat label="X1 完成工事高" value={k.scoreX1} format="qty" />
        <Stat label="X2 自己資本・利益" value={k.scoreX2} format="qty" />
        <Stat label="Y 経営状況" value={k.scoreY} format="qty" />
        <Stat label="Z 技術力" value={k.scoreZ} format="qty" />
        <Stat label="W その他" value={k.scoreW} format="qty" />
        <Stat label="P 総合評定値" value={k.scoreP} format="qty" />
      </StatRow>

      {result?.notes?.length > 0 && (
        <WarnBox title="試算にあたっての注意">
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {result.notes.map((n, i) => <li key={i}>{n}</li>)}
          </ul>
        </WarnBox>
      )}

      <Tabs
        active={tab} onChange={setTab}
        tabs={[
          { key: 'score', label: '基本と審査項目' },
          { key: 'works', label: `完成工事高 (${k.works.length})` },
          { key: 'engineers', label: `技術職員 (${k.engineers.length})` },
        ]}
      />

      {tab === 'score' && (
        <>
          <Card title="基本">
            <div className="formgrid">
              <TextInput label="件名" value={k.title} onChange={set('title')} disabled={!editable} />
              <DateInput label="審査基準日" value={k.baseDate} onChange={set('baseDate')} disabled={!editable} />
              <TextInput
                label="対象年度" type="number" value={k.fiscalYear}
                onChange={(v) => set('fiscalYear')(Number(v) || 0)} disabled={!editable}
              />
              <Select
                label="完成工事高の平均年数" value={String(k.averageYears)}
                onChange={(v) => set('averageYears')(Number(v))} disabled={!editable}
                options={[{ value: '2', label: '2年平均' }, { value: '3', label: '3年平均' }]}
              />
            </div>
          </Card>

          <Card title="X2 : 自己資本額・平均利益額">
            <div className="formgrid">
              <TextInput
                label="自己資本額 (円)" type="number" value={k.equityAmount}
                onChange={(v) => set('equityAmount')(Number(v) || 0)} disabled={!editable}
              />
              <TextInput
                label="平均利益額 (円)" type="number" value={k.averageProfit}
                onChange={(v) => set('averageProfit')(Number(v) || 0)} disabled={!editable}
              />
            </div>
          </Card>

          <Card title="Y : 経営状況分析">
            <NoteBox title="A 点について">
              登録経営状況分析機関が出す分析結果通知書の値を入れてください。
              ここでは計算できないため、外部から受け取った値をそのまま使います。
            </NoteBox>
            <div className="formgrid">
              <TextInput
                label="分析評点 A" type="number" step="0.1" value={k.analysisScoreA}
                onChange={(v) => set('analysisScoreA')(Number(v) || 0)} disabled={!editable}
              />
              <TextInput label="分析機関" value={k.analysisAgency ?? ''} onChange={set('analysisAgency')} disabled={!editable} />
              <DateInput label="分析日" value={k.analysisDate ?? ''} onChange={set('analysisDate')} disabled={!editable} />
            </div>
          </Card>

          <Card title="W : その他の審査項目">
            <div className="formgrid">
              <CheckBox label="健康保険に加入" checked={k.hasHealthInsurance} onChange={set('hasHealthInsurance')} disabled={!editable} />
              <CheckBox label="厚生年金保険に加入" checked={k.hasPensionInsurance} onChange={set('hasPensionInsurance')} disabled={!editable} />
              <CheckBox label="雇用保険に加入" checked={k.hasEmploymentInsurance} onChange={set('hasEmploymentInsurance')} disabled={!editable} />
              <CheckBox label="退職一時金・企業年金" checked={k.hasRetirementPlan} onChange={set('hasRetirementPlan')} disabled={!editable} />
              <CheckBox label="法定外労災" checked={k.hasLegalWelfare} onChange={set('hasLegalWelfare')} disabled={!editable} />
              <CheckBox label="ISO 9001" checked={k.hasIso9001} onChange={set('hasIso9001')} disabled={!editable} />
              <CheckBox label="ISO 14001" checked={k.hasIso14001} onChange={set('hasIso14001')} disabled={!editable} />
              <CheckBox label="エコアクション21" checked={k.hasEcoAction21} onChange={set('hasEcoAction21')} disabled={!editable} />
              <TextInput
                label="建設業法違反の件数" type="number" value={k.violationCount}
                onChange={(v) => set('violationCount')(Number(v) || 0)} disabled={!editable}
              />
              <TextInput label="若年技術者の比率 (%)" value={percent(k.youngEngineerRate)} readOnly />
            </div>
          </Card>

          <TextArea label="備考" value={k.remarks ?? ''} onChange={set('remarks')} rows={2} disabled={!editable} />
        </>
      )}

      {tab === 'works' && (
        <DataGrid
          rows={k.works}
          rowKey={(w) => w.keishinWorkId}
          maxHeight="46vh"
          empty="「完成工事高を集計」を押すと、工事マスタから集計します。"
          columns={[
            { key: 'constTypeName', header: '業種', width: 160 },
            { key: 'fiscalYear', header: '年度', width: 70, align: 'num' },
            { key: 'primePublicAmount', header: '元請 (公共)', width: 130, align: 'num', format: 'money' },
            { key: 'primePrivateAmount', header: '元請 (民間)', width: 130, align: 'num', format: 'money' },
            { key: 'subAmount', header: '下請', width: 130, align: 'num', format: 'money' },
            { key: 'totalAmount', header: '合計', width: 140, align: 'num', format: 'money' },
            { key: 'projectCount', header: '件数', width: 65, align: 'num' },
            {
              key: 'isManual', header: '手入力', width: 70, align: 'center',
              render: (w) => (w.isManual ? '○' : ''),
            },
          ]}
        />
      )}

      {tab === 'engineers' && (
        <DataGrid
          rows={k.engineers}
          rowKey={(e) => e.keishinEngineerId}
          maxHeight="46vh"
          empty="「技術職員を集計」を押すと、名簿から集計します。"
          columns={[
            { key: 'constTypeName', header: '業種', width: 180 },
            { key: 'gradeName', header: '区分', width: 180 },
            { key: 'personCount', header: '人数', width: 80, align: 'num' },
            { key: 'unitPoint', header: '1人あたり', width: 100, align: 'num' },
            { key: 'totalPoint', header: '点数', width: 100, align: 'num' },
          ]}
        />
      )}

      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * 技術職員名簿
 *==========================================================*/

function EngineerTab({ masters, onChanged }) {
  const [editing, setEditing] = useState(null);
  const rows = masters.engineers;

  return (
    <>
      <StatRow>
        <Stat label="在籍" value={rows.filter((e) => !e.isRetired).length} format="qty" unit="名" />
      </StatRow>

      <Toolbar note="評価の対象になるのは、審査基準日に在籍が 6 か月を超えている人です。">
        <button
          type="button" className="btn primary"
          onClick={() => setEditing({
            engineerId: 0, engineerName: '', engineerKana: '', employeeCode: '',
            birthDate: '', hireDate: '', gradeCode: 'OTHER', qualificationName: '',
            constTypeCode1: '', constTypeCode2: '', cpdUnits: 0,
            isRetired: false, remarks: '', isActive: true,
          })}
        >
          技術者を登録
        </button>
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('技術職員名簿', rows, [
            { header: '社員番号', key: 'employeeCode' },
            { header: '氏名', key: 'engineerName' },
            { header: '区分', key: 'gradeName' },
            { header: '資格', key: 'qualificationName' },
            { header: '業種1', key: 'constTypeName1' },
            { header: '業種2', key: 'constTypeName2' },
            { header: '生年月日', key: 'birthDate' },
            { header: '入社日', key: 'hireDate' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <DataGrid
        rows={rows}
        rowKey={(e) => e.engineerId}
        onActivate={(e) => setEditing(e)}
        maxHeight="60vh"
        empty="技術職員が登録されていません。"
        columns={[
          { key: 'employeeCode', header: '社員番号', width: 100 },
          { key: 'engineerName', header: '氏名', width: 140 },
          { key: 'gradeName', header: '区分', width: 190 },
          { key: 'qualificationName', header: '資格' },
          { key: 'constTypeName1', header: '業種 (主)', width: 150 },
          { key: 'constTypeName2', header: '業種 (従)', width: 150 },
          { key: 'hireDate', header: '入社日', width: 100, format: 'date' },
          {
            key: 'isRetired', header: '退職', width: 60, align: 'center',
            render: (e) => (e.isRetired ? '○' : ''),
          },
        ]}
      />

      {editing && (
        <EngineerModal
          engineer={editing}
          constructionTypes={masters.constructionTypes}
          onClose={() => setEditing(null)}
          onChanged={onChanged}
        />
      )}
    </>
  );
}

const GRADES = [
  { value: 'GRADE1', label: '1級監理受講者' },
  { value: 'GRADE2', label: '1級技術者' },
  { value: 'GRADE3', label: '基幹技能者・2級' },
  { value: 'GRADE4', label: 'その他技術者' },
  { value: 'OTHER', label: '対象外' },
];

function EngineerModal({ engineer, constructionTypes, onClose, onChanged }) {
  const [e, setE] = useState(engineer);
  const act = useAction(async () => { await onChanged(); });

  const set = (k) => (v) => setE((x) => ({ ...x, [k]: v }));
  const typeOptions = constructionTypes.map((t) => ({ value: t.constTypeCode, label: t.constTypeName }));

  return (
    <Modal
      title={e.engineerId ? `技術者 ${e.engineerName}` : '技術者の登録'}
      onClose={onClose}
      width={680}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
          {e.engineerId > 0 && (
            <button
              type="button" className="btn danger" disabled={act.busy}
              onClick={() => act.run(
                () => api.del(`/api/construction/engineers/${e.engineerId}`).then(onClose),
                { confirmMessage: 'この技術者を削除します。よろしいですか。' })}
            >
              削除
            </button>
          )}
          <button
            type="button" className="btn primary" disabled={act.busy}
            onClick={() => act.run(async () => {
              if (e.engineerId) await api.put(`/api/construction/engineers/${e.engineerId}`, e);
              else await api.post('/api/construction/engineers', e);
              onClose();
            })}
          >
            保存
          </button>
        </>
      )}
    >
      <div className="formgrid">
        <TextInput label="社員番号" value={e.employeeCode ?? ''} onChange={set('employeeCode')} />
        <TextInput label="氏名" value={e.engineerName} onChange={set('engineerName')} />
        <TextInput label="カナ" value={e.engineerKana ?? ''} onChange={set('engineerKana')} />
        <DateInput label="生年月日" value={e.birthDate ?? ''} onChange={set('birthDate')} />
        <DateInput label="入社日" value={e.hireDate ?? ''} onChange={set('hireDate')} />
        <Select label="区分" value={e.gradeCode} onChange={set('gradeCode')} options={GRADES} />
        <TextInput label="資格" value={e.qualificationName ?? ''} onChange={set('qualificationName')} />
        <Select
          label="評価業種 (主)" value={e.constTypeCode1 ?? ''} onChange={set('constTypeCode1')}
          empty="指定しない" options={typeOptions}
        />
        <Select
          label="評価業種 (従)" value={e.constTypeCode2 ?? ''} onChange={set('constTypeCode2')}
          empty="指定しない" options={typeOptions}
        />
        <TextInput
          label="CPD 単位" type="number" value={e.cpdUnits}
          onChange={(v) => set('cpdUnits')(Number(v) || 0)}
        />
        <CheckBox label="退職" checked={e.isRetired} onChange={set('isRetired')} />
        <CheckBox label="有効" checked={e.isActive} onChange={set('isActive')} />
      </div>

      <TextArea label="備考" value={e.remarks ?? ''} onChange={set('remarks')} rows={2} />
      <ErrorText>{act.error}</ErrorText>
    </Modal>
  );
}

/*============================================================
 * 許可業種・換算表・工事経歴
 *==========================================================*/

function ConstructionTypeTab({ masters, onChanged }) {
  const [editing, setEditing] = useState(null);
  const act = useAction(async () => { await onChanged(); });

  return (
    <>
      <NoteBox title="許可業種">
        建設業の許可を受けている業種に印を付けます。経審の集計と工事経歴書の対象になります。
      </NoteBox>

      <DataGrid
        rows={masters.constructionTypes}
        rowKey={(t) => t.constTypeCode}
        onActivate={(t) => setEditing(t)}
        maxHeight="62vh"
        columns={[
          { key: 'constTypeCode', header: 'コード', width: 80 },
          { key: 'constTypeName', header: '業種', width: 220 },
          { key: 'shortName', header: '略称', width: 80 },
          {
            key: 'isLicensed', header: '許可', width: 80, align: 'center',
            render: (t) => t.licenseText,
          },
          { key: 'licenseNo', header: '許可番号', width: 160 },
          { key: 'licenseDate', header: '許可日', width: 110, format: 'date' },
        ]}
      />

      {editing && (
        <Modal
          title={`許可業種 ${editing.constTypeName}`}
          onClose={() => setEditing(null)}
          width={560}
          footer={(
            <>
              <button type="button" className="btn" onClick={() => setEditing(null)}>キャンセル</button>
              <button
                type="button" className="btn primary" disabled={act.busy}
                onClick={() => act.run(async () => {
                  await api.put(`/api/construction/construction-types/${editing.constTypeCode}`, editing);
                  setEditing(null);
                })}
              >
                保存
              </button>
            </>
          )}
        >
          <div className="formgrid">
            <CheckBox
              label="許可を受けている" checked={editing.isLicensed}
              onChange={(v) => setEditing((x) => ({ ...x, isLicensed: v }))}
            />
            <CheckBox
              label="特定建設業" checked={editing.isSpecific}
              onChange={(v) => setEditing((x) => ({ ...x, isSpecific: v }))}
            />
            <TextInput
              label="許可番号" value={editing.licenseNo ?? ''}
              onChange={(v) => setEditing((x) => ({ ...x, licenseNo: v }))}
            />
            <DateInput
              label="許可日" value={editing.licenseDate ?? ''}
              onChange={(v) => setEditing((x) => ({ ...x, licenseDate: v }))}
            />
          </div>
          <ErrorText>{act.error}</ErrorText>
        </Modal>
      )}
    </>
  );
}

function ScoreRuleTab({ masters, onChanged }) {
  const [editing, setEditing] = useState(null);
  const act = useAction(async () => { await onChanged(); });

  return (
    <>
      <WarnBox title="換算表の保守">
        評点は「区分ごとの一次式 (傾き × 値 + 切片)」で求めます。告示が改正されたときは、
        この表の数値を入れ替えてください。説明に「仮置き」とある行は、まだ告示の数値に置き換えていません。
      </WarnBox>

      <DataGrid
        rows={masters.scoreRules}
        rowKey={(r) => r.scoreRuleId}
        onActivate={(r) => setEditing(r)}
        maxHeight="62vh"
        columns={[
          { key: 'ruleType', header: '種類', width: 120 },
          { key: 'ruleKey', header: '区分', width: 110 },
          { key: 'lowerBound', header: '下限', width: 120, align: 'num', format: 'qty' },
          { key: 'upperBound', header: '上限', width: 120, align: 'num', format: 'qty' },
          { key: 'slope', header: '傾き', width: 110, align: 'num' },
          { key: 'intercept', header: '切片', width: 110, align: 'num' },
          { key: 'minScore', header: '下限点', width: 85, align: 'num' },
          { key: 'maxScore', header: '上限点', width: 85, align: 'num' },
          {
            key: 'description', header: '説明',
            render: (r) => (
              <span className={r.isProvisional ? 'minus' : ''}>{r.description}</span>
            ),
          },
        ]}
      />

      {editing && (
        <Modal
          title={`換算表 ${editing.ruleType} ${editing.ruleKey ?? ''}`}
          onClose={() => setEditing(null)}
          width={620}
          footer={(
            <>
              <button type="button" className="btn" onClick={() => setEditing(null)}>キャンセル</button>
              <button
                type="button" className="btn primary" disabled={act.busy}
                onClick={() => act.run(async () => {
                  await api.put(`/api/construction/score-rules/${editing.scoreRuleId}`, editing);
                  setEditing(null);
                })}
              >
                保存
              </button>
            </>
          )}
        >
          <NoteBox title="式">
            評点 = 傾き × 値 + 切片。下限点・上限点を入れると、その範囲に収めます。
          </NoteBox>

          <div className="formgrid">
            {[
              ['lowerBound', '下限'], ['upperBound', '上限'],
              ['slope', '傾き'], ['intercept', '切片'],
              ['minScore', '下限点'], ['maxScore', '上限点'],
            ].map(([key, label]) => (
              <TextInput
                key={key} label={label} type="number" step="any" value={editing[key] ?? ''}
                onChange={(v) => setEditing((x) => ({ ...x, [key]: v === '' ? null : Number(v) }))}
              />
            ))}
          </div>

          <TextInput
            label="説明" value={editing.description ?? ''}
            onChange={(v) => setEditing((x) => ({ ...x, description: v }))}
          />
          <ErrorText>{act.error}</ErrorText>
        </Modal>
      )}
    </>
  );
}

function HistoryTab({ masters }) {
  const [filter, setFilter] = useState({ fiscalYear: 0, constTypeCode: '' });

  const { data: years } = useAsync(() => api.get('/api/master/fiscal-years'), []);
  const list = useAsync(() => api.get('/api/construction/keishin/history' + qs(filter)), [filter]);

  const rows = list.data ?? [];
  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v }));

  return (
    <>
      <NoteBox title="工事経歴書 (様式第二号) の元データ">
        経審の対象に印が付いた完成工事を、請負金額の大きい順に並べます。JV は自社の出資比率で按分しています。
      </NoteBox>

      <StatRow>
        <Stat label="件数" value={rows.length} format="qty" unit="件" />
        <Stat label="請負金額の合計" value={rows.reduce((s, r) => s + r.contractAmount, 0)} />
        <Stat label="元請" value={rows.filter((r) => r.orderType === 'PRIME').length} format="qty" unit="件" />
      </StatRow>

      <Toolbar>
        <Select
          label="完成年度" value={String(filter.fiscalYear)} onChange={(v) => set('fiscalYear')(Number(v))}
          options={[{ value: '0', label: 'すべて' },
            ...(years?.years ?? []).map((y) => ({ value: String(y.fiscalYear), label: `${y.fiscalYear}年度` }))]}
        />
        <Select
          label="業種" value={filter.constTypeCode} onChange={set('constTypeCode')} empty="すべて"
          options={masters.constructionTypes.map((t) => ({ value: t.constTypeCode, label: t.constTypeName }))}
        />
        <button
          type="button" className="btn" disabled={rows.length === 0}
          onClick={() => downloadCsv('工事経歴書', rows, [
            { header: '工事番号', key: 'projectCode' },
            { header: '工事名', key: 'projectName' },
            { header: '発注者', key: 'partnerName' },
            { header: '業種', key: 'constTypeName' },
            { header: '元請/下請', key: 'orderTypeName' },
            { header: '現場', key: 'siteAddress' },
            { header: '着工', key: 'startDate' },
            { header: '完成', key: 'actualEndDate' },
            { header: '請負金額', key: 'contractAmount' },
            { header: '主任技術者', key: 'chiefEngineerName' },
          ])}
        >
          CSV
        </button>
      </Toolbar>

      <ErrorText>{list.error}</ErrorText>

      {list.loading ? <Loading /> : (
        <DataGrid
          rows={rows}
          rowKey={(r) => r.projectCode}
          maxHeight="56vh"
          empty="対象の完成工事がありません。"
          columns={[
            { key: 'projectCode', header: '工事番号', width: 110 },
            { key: 'projectName', header: '工事名' },
            { key: 'partnerName', header: '発注者', width: 150 },
            { key: 'constTypeName', header: '業種', width: 140 },
            { key: 'orderTypeName', header: '元請/下請', width: 85 },
            {
              key: 'isPublicWork', header: '公共', width: 55, align: 'center',
              render: (r) => (r.isPublicWork ? '○' : ''),
            },
            { key: 'startDate', header: '着工', width: 95, format: 'date' },
            { key: 'actualEndDate', header: '完成', width: 95, format: 'date' },
            { key: 'contractAmount', header: '請負金額', width: 130, align: 'num', format: 'money' },
            { key: 'chiefEngineerName', header: '主任技術者', width: 110 },
          ]}
        />
      )}
    </>
  );
}
