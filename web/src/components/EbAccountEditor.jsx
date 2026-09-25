/**
 * 取引先の振込依頼人名を、手で登録・編集する。
 *
 * 入力しながら「突合に使う形」を出す。
 * 落としすぎて空になっていないかを、その場で気づけるようにするため。
 */

import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAsync } from '../lib/useAsync.js';
import { CheckBox, ErrorText, Modal, Select, TextInput } from './ui.jsx';

export default function EbAccountEditor({ account, onClose, onSaved }) {
  const [form, setForm] = useState({
    accountId: account.accountId ?? 0,
    partnerCode: account.partnerCode ?? '',
    payerName: account.payerName ?? '',
    bankCode: account.bankCode ?? '',
    branchCode: account.branchCode ?? '',
    accountType: account.accountType ?? '',
    accountNo: account.accountNo ?? '',
    isActive: account.isActive !== false,
  });

  const [normalized, setNormalized] = useState(account.normalizedName ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const { data: lookups } = useAsync(() => api.get('/api/master/lookups'), []);

  /* 突合に使う形はサーバーの規則で決まる。入力のたびに聞いて、そのまま出す */
  useEffect(() => {
    if (!form.payerName) { setNormalized(''); return undefined; }

    let alive = true;
    const timer = setTimeout(() => {
      api.get(`/api/eb/normalize?name=${encodeURIComponent(form.payerName)}`)
        .then((r) => { if (alive) setNormalized(r.normalized); })
        .catch(() => { /* 出せなくても入力は続けられる */ });
    }, 250);

    return () => { alive = false; clearTimeout(timer); };
  }, [form.payerName]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/eb/accounts', form);
      onSaved();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={form.accountId ? '振込依頼人名の編集' : '振込依頼人名の登録'}
      width={620}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>閉じる</button>
          <button type="button" className="btn primary" disabled={busy} onClick={save}>保存</button>
        </>
      )}
    >
      <ErrorText>{error}</ErrorText>

      <div className="formgrid">
        <Select
          label="取引先" value={form.partnerCode} onChange={(v) => set({ partnerCode: v })}
          empty="(選んでください)"
          options={(lookups?.partners ?? []).map((p) => ({
            value: p.partnerCode, label: `${p.partnerCode} ${p.partnerName}`,
          }))}
        />
        <TextInput
          label="振込依頼人名 (銀行の明細に出てくる名義)"
          value={form.payerName} onChange={(v) => set({ payerName: v })}
        />
      </div>

      <p style={{ color: 'var(--sub)', fontFamily: 'var(--mono)', margin: '4px 0 12px' }}>
        {normalized
          ? `突合に使う形 : ${normalized}`
          : '突合に使う形 : (突き合わせに使える文字がありません)'}
      </p>

      <div className="formgrid">
        <TextInput label="銀行番号" value={form.bankCode} onChange={(v) => set({ bankCode: v })} />
        <TextInput label="支店番号" value={form.branchCode} onChange={(v) => set({ branchCode: v })} />
        <Select
          label="預金種目" value={form.accountType} onChange={(v) => set({ accountType: v })}
          empty="(指定なし)"
          options={[{ value: '1', label: '普通' }, { value: '2', label: '当座' }]}
        />
        <TextInput label="口座番号" value={form.accountNo} onChange={(v) => set({ accountNo: v })} />
      </div>

      <p style={{ color: 'var(--sub)', marginTop: 4 }}>
        口座まで入れると、同じ名義の相手と区別できます。分からなければ空のままで構いません。
      </p>

      <CheckBox label="使用する" checked={form.isActive} onChange={(v) => set({ isActive: v })} />
    </Modal>
  );
}
