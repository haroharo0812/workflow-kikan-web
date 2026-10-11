/**
 * サーバーの設定。実行フォルダの config.json を読む。
 * 無ければ既定値で動く (C# 版と同じデータベースを見る)。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const serverRoot = path.resolve(here, '..');

const defaults = {
  /** SQL Server の場所。`.\SQLEXPRESS` のような表記でよい。 */
  sqlServer: '.\\SQLEXPRESS',

  /** 会社の一覧を持つ統制データベース。 */
  controlDatabase: 'ExpenseAccountingCtlDb',

  /** ログイン画面で最初に選ぶ会社コード。空なら一覧の先頭。 */
  defaultCompanyCode: '',

  /** 待ち受けポート。 */
  port: 5180,

  /** 証憑の保管先。空ならサーバーフォルダ配下の receipts。 */
  receiptFolder: '',

  /** CSV・全銀データの出力先。空ならサーバーフォルダ配下の export。 */
  exportFolder: '',

  /** ログインしたままにする時間 (分)。 */
  sessionMinutes: 480,

  /** 分散処理で、このプロセスが同時に扱うシャードの数。0 なら CPU 数から決める。 */
  clusterMaxParallel: 0,

  /** 分散処理でのこのノードの名前。空なら「マシン名:プロセス ID」。 */
  nodeId: '',

  /** EDI 連携のスケジュール実行を何分ごとに確認するか。0 なら自動実行しない。 */
  ediPollMinutes: 5,

  /**
   * Entra ID (OpenID Connect) でのサインイン。
   *
   * tenantId / clientId / clientSecret が揃うまでは使わず、
   * ログイン画面にボタンも出さない。
   * 受け取るのはサインインした本人の識別情報だけで、
   * Microsoft Graph は呼ばない (要求するスコープは openid profile email のみ)。
   */
  entraId: {
    enabled: false,

    /** テナント ID (GUID) または独自ドメイン。 */
    tenantId: '',

    /** アプリケーション (クライアント) ID。 */
    clientId: '',

    /** クライアント シークレット。環境変数 ENTRA_CLIENT_SECRET でも渡せる。 */
    clientSecret: '',

    /** 従来のログインID・パスワードによるログインも許すか。 */
    allowPasswordLogin: true,

    /** 初回サインイン時に、UPN と一致するメールアドレスの利用者へ自動で紐づけるか。 */
    autoLinkByEmail: true,

    /**
     * リダイレクト URI。空なら要求の Host から組み立てる。
     * リバースプロキシの後ろに置く場合は、外から見える URL をここに書く。
     */
    redirectUri: '',
  },

  /**
   * リバースプロキシの後ろに置くか。
   * true にすると X-Forwarded-Proto を見て https と判断し、Cookie にも secure を付ける。
   */
  trustProxy: false,

  /**
   * EDI 連携の失敗通知に使う SMTP。host と fromAddress が空の間は通知を送らず、
   * 「送信せず」として記録するだけにする。
   */
  smtp: {
    host: '',
    port: 587,
    useSsl: true,
    userName: '',
    password: '',
    fromAddress: '',
    fromName: 'ワークフロー型基幹システム',
    defaultNotifyTo: '',
    timeoutSeconds: 30,
  },
};

function load() {
  // 自動テストでは環境変数 KIKAN_WEB_CONFIG で別の設定ファイル (本番の複製 DB を向くもの) を渡す
  const file = process.env.KIKAN_WEB_CONFIG || path.join(serverRoot, 'config.json');
  let fromFile = {};

  if (fs.existsSync(file)) {
    try {
      fromFile = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      console.error(`[設定] config.json を読めませんでした : ${e.message}`);
      console.error('[設定] 既定値で起動します。');
    }
  }

  const merged = { ...defaults, ...fromFile };
  merged.smtp = { ...defaults.smtp, ...(fromFile.smtp ?? {}) };
  merged.entraId = { ...defaults.entraId, ...(fromFile.entraId ?? {}) };

  // シークレットは設定ファイルに書かず、環境変数で渡すこともできる
  merged.entraId.clientSecret =
    process.env.ENTRA_CLIENT_SECRET || merged.entraId.clientSecret || '';

  if (process.env.KIKAN_WEB_PORT) merged.port = Number(process.env.KIKAN_WEB_PORT);

  merged.receiptFolder = merged.receiptFolder || path.join(serverRoot, 'receipts');
  merged.exportFolder = merged.exportFolder || path.join(serverRoot, 'export');

  for (const dir of [merged.receiptFolder, merged.exportFolder]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  return merged;
}

export const config = load();
