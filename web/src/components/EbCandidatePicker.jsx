/**
 * 相手の分からない入金に、取引先を割り当てる。
 *
 * 上に明細の内容、下に候補を出す。候補は
 *   ・登録済みの名義に似ているか
 *   ・取引先のカナに似ているか
 *   ・同じ金額の未入金があるか
 * の 3 つで並べる。候補に無ければ、下の欄から直接選べる。
 *
 * [次回から自動で一致させる] を入れたまま確定すると、
 * この名義を取引先に覚えさせる。
 */

import { useState } from 'react';
import { api } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { money } from '../lib/format.js';
import {
  CheckBox, DataGrid, ErrorText, Loading, Modal, Select,
} from './ui.jsx';

export default function EbCandidatePicker({ line, onClose, onConfirm }) {
  const [partnerCode, setPartnerCode] = useState('');
  const [learn, setLearn] = useState(true);

  const data = useAsync(() => api.get(`/api/eb/lines/${line.lineId}/candidates`), [line.lineId]);
  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);

  const candidates = data.data?.candidates ?? [];

  /* 候補があれば、いちばん上を選んでおく */
  const selected = partnerCode || candidates[0]?.partnerCode || '';

  return (
    <Modal
      title="取引先を選ぶ"
      width={1020}
      onClose={onClose}
      footer={(
        <>
          <span style={{ color: 'var(--sub)', marginRight: 'auto' }}>
            候補に無い場合は、左の欄から直接選べます。
          </span>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
          <button
            type="button" className="btn primary" disabled={!selected}
            onClick={() => onConfirm(selected, learn)}
          >
            この取引先で確定
          </button>
        </>
      )}
    >
      <div className="tile-row" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: 1, minWidth: 260 }}>
          <div className="field"><label>勘定日</label><div>{line.valueDate ?? '—'}</div></div>
          <div className="field">
            <label>入金額</label>
            <div style={{ fontSize: 22, fontWeight: 600, fontFamily: 'var(--mono)' }}>
              {money(line.amount)} 円
            </div>
          </div>
        </div>
        <div style={{ flex: 2, minWidth: 320 }}>
          <div className="field">
            <label>振込依頼人名</label>
            <div style={{ fontWeight: 600 }}>{line.payerName ?? '—'}</div>
          </div>
          <div className="field">
            <label>突合に使う形</label>
            <div style={{ fontFamily: 'var(--mono)', color: 'var(--sub)' }}>{line.normalizedName}</div>
          </div>
          <div className="field">
            <label>仕向銀行</label>
            <div>{`${line.remitBankName ?? ''} ${line.remitBranchName ?? ''}`.trim() || '—'}</div>
          </div>
        </div>
      </div>

      <ErrorText>{data.error}</ErrorText>

      {data.loading ? <Loading /> : (
        <DataGrid
          rows={candidates}
          rowKey={(r) => r.partnerCode}
          selectedKey={selected}
          onSelect={(r) => setPartnerCode(r.partnerCode)}
          onActivate={(r) => onConfirm(r.partnerCode, learn)}
          maxHeight="34vh"
          empty="似ている取引先が見つかりませんでした。下の欄から選んでください。"
          columns={[
            { key: 'score', header: '似ている度', width: 90, align: 'num' },
            { key: 'partnerCode', header: '取引先', width: 90 },
            { key: 'partnerName', header: '取引先名', width: 200 },
            { key: 'knownName', header: '登録済みの名義', width: 170 },
            { key: 'openAmount', header: '未入金の残額', width: 130, align: 'num', format: 'money' },
            {
              key: 'amountMatches',
              header: '同額',
              width: 60,
              render: (r) => (r.amountMatches ? '○' : ''),
            },
            { key: 'reason', header: '根拠', wrap: true },
          ]}
        />
      )}

      <div className="formgrid" style={{ marginTop: 12 }}>
        <Select
          label="取引先" value={selected} onChange={setPartnerCode} empty="(選んでください)"
          options={(lookups?.partners ?? []).map((p) => ({
            value: p.partnerCode, label: `${p.partnerCode} ${p.partnerName}`,
          }))}
        />
      </div>

      <CheckBox
        label="次回から自動で一致させる (この名義を取引先に覚える)"
        checked={learn}
        onChange={setLearn}
      />
    </Modal>
  );
}
