/**
 * SQL Server の接続先 (`.\SQLEXPRESS` のような表記) を、
 * ODBC ドライバーが確実につながる `tcp:ホスト,ポート` の形へ直す。
 *
 * 名前付きインスタンスをそのまま渡すと、ドライバーは名前付きパイプを先に試す。
 * 既定の構成では失敗して「ログイン タイムアウト」になるため、
 * ローカルのインスタンスはレジストリから TCP ポートを読んで明示する。
 */

import { execFileSync } from 'node:child_process';
import os from 'node:os';

const LOCAL_NAMES = new Set(['.', '(local)', 'localhost', '127.0.0.1', os.hostname().toLowerCase()]);

/** ホスト名がこの PC を指すか。 */
function isLocal(host) {
  return LOCAL_NAMES.has(String(host).toLowerCase());
}

/** `HKLM\...\Instance Names\SQL` からインスタンスの内部キー名を引く。 */
function instanceKey(instance) {
  const out = reg('HKLM\\SOFTWARE\\Microsoft\\Microsoft SQL Server\\Instance Names\\SQL');
  if (!out) return null;

  const wanted = instance.toUpperCase();
  for (const line of out.split(/\r?\n/)) {
    const m = line.trim().match(/^(\S+)\s+REG_SZ\s+(\S+)$/);
    if (m && m[1].toUpperCase() === wanted) return m[2];
  }
  return null;
}

/** インスタンスが待ち受けている TCP ポート。固定ポート優先、無ければ動的ポート。 */
function tcpPortOf(instance) {
  const key = instanceKey(instance);
  if (!key) return null;

  const out = reg(
    `HKLM\\SOFTWARE\\Microsoft\\Microsoft SQL Server\\${key}\\MSSQLServer\\SuperSocketNetLib\\Tcp\\IPAll`);
  if (!out) return null;

  const fixed = value(out, 'TcpPort');
  if (fixed) return fixed;

  // 動的ポートは "60388" または "0,60388" のように入る
  const dynamic = value(out, 'TcpDynamicPorts');
  if (!dynamic) return null;
  const ports = dynamic.split(',').map((p) => p.trim()).filter((p) => p && p !== '0');
  return ports.length > 0 ? ports[0] : null;
}

function value(regOutput, name) {
  for (const line of regOutput.split(/\r?\n/)) {
    const m = line.trim().match(/^(\S+)\s+REG_[A-Z_]+\s+(.*)$/);
    if (m && m[1] === name) return m[2].trim();
  }
  return null;
}

function reg(path) {
  try {
    return execFileSync('reg', ['query', path], { encoding: 'utf8', windowsHide: true });
  } catch {
    return null;
  }
}

/**
 * 接続先の表記を ODBC 用に直す。
 *
 *   .\SQLEXPRESS        → tcp:localhost,60388   (レジストリから解決できたとき)
 *   SRV01\SQLEXPRESS    → tcp:SRV01\SQLEXPRESS  (SQL Server Browser に任せる)
 *   SRV01,1433          → tcp:SRV01,1433        (そのまま)
 *   .                   → tcp:localhost,1433    (既定インスタンス)
 */
export function toOdbcServer(server) {
  const raw = String(server ?? '').trim();
  if (!raw) return 'tcp:localhost,1433';
  if (raw.toLowerCase().startsWith('tcp:')) return raw;

  // すでにポートが書いてある
  if (raw.includes(',')) {
    const [host, port] = raw.split(',');
    return `tcp:${isLocal(host) ? 'localhost' : host},${port.trim()}`;
  }

  const slash = raw.indexOf('\\');
  if (slash < 0) {
    // 既定インスタンス
    return `tcp:${isLocal(raw) ? 'localhost' : raw},1433`;
  }

  const host = raw.slice(0, slash);
  const instance = raw.slice(slash + 1);

  if (isLocal(host)) {
    const port = tcpPortOf(instance);
    if (port) return `tcp:localhost,${port}`;
  }

  // 別の PC のインスタンスは SQL Server Browser に解決してもらう
  return `tcp:${raw}`;
}
