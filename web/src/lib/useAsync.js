/**
 * 読み込みの決まり文句をまとめる。
 *
 * 画面はどれも「開いたら読む → 操作したら読み直す」の形なので、
 * その待ち・エラー・再読込をここで 1 つにしておく。
 */

import { useCallback, useEffect, useRef, useState } from 'react';

export function useAsync(fn, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);

  const run = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    setError('');
    try {
      const result = await fn();
      // 後から始めた読み込みが先に終わっていたら、古い結果は捨てる
      if (my === seq.current) setData(result);
      return result;
    } catch (e) {
      if (my === seq.current) setError(e.message);
      return null;
    } finally {
      if (my === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => { run(); }, [run]);

  return { data, error, loading, reload: run, setData, setError };
}

/**
 * 更新系の操作。実行中の二重押しを止め、失敗したらメッセージを返す。
 */
export function useAction(onDone) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = useCallback(async (fn, { confirmMessage } = {}) => {
    if (busy) return false;
    if (confirmMessage && !window.confirm(confirmMessage)) return false;

    setBusy(true);
    setError('');
    try {
      await fn();
      await onDone?.();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }, [busy, onDone]);

  return { busy, error, setError, run };
}
