/**
 * SMTP によるメール送信。C# 版の MailNotifier に対応する。
 *
 * EDI 連携の失敗通知にしか使わないため、外部の依存を増やさず
 * node 標準の net / tls だけで必要最小限の手順を実装している
 * (EHLO → STARTTLS または暗黙 TLS → AUTH LOGIN → MAIL/RCPT/DATA)。
 *
 * 設定が未完了でも送信に失敗しても例外は投げず、結果を返すだけにする。
 * 通知が届かないことで取込処理そのものを止めないため。
 */

import net from 'node:net';
import tls from 'node:tls';

export function splitAddresses(s) {
  return String(s ?? '')
    .split(/[,;]/)
    .map((a) => a.trim())
    .filter((a) => a.length > 0);
}

export class MailNotifier {
  /**
   * @param smtp { host, port, useSsl, userName, password, fromAddress, fromName,
   *               defaultNotifyTo, timeoutSeconds }
   */
  constructor(smtp = {}) {
    this.smtp = smtp ?? {};
  }

  get isConfigured() {
    return !!(this.smtp.host && this.smtp.fromAddress);
  }

  get configurationProblem() {
    if (!this.smtp.host) return 'SMTP サーバーが設定されていません。';
    if (!this.smtp.fromAddress) return '差出人のメールアドレスが設定されていません。';
    return null;
  }

  get defaultRecipients() {
    return splitAddresses(this.smtp.defaultNotifyTo);
  }

  /** メールを送る。設定が未完了なら送らずにその理由を返す。 */
  async send(to, subject, body) {
    const recipients = [...new Set(splitAddresses((to ?? []).join(',')))];

    if (recipients.length === 0) {
      return { sent: false, errorMessage: '通知先のメールアドレスが設定されていません。' };
    }
    if (!this.isConfigured) {
      return { sent: false, errorMessage: this.configurationProblem };
    }

    try {
      await sendSmtp(this.smtp, recipients, subject, body);
      return { sent: true, errorMessage: null };
    } catch (e) {
      return { sent: false, errorMessage: `${e.name} : ${e.message}` };
    }
  }
}

/*--- SMTP の手順 ---*/

async function sendSmtp(smtp, recipients, subject, body) {
  const port = Number(smtp.port) || (smtp.useSsl ? 465 : 25);
  const timeout = Math.max(5, Number(smtp.timeoutSeconds) || 30) * 1000;

  // 465 は最初から TLS、587 / 25 は STARTTLS で切り替える
  const implicitTls = !!smtp.useSsl && port === 465;

  let socket = implicitTls
    ? tls.connect({ host: smtp.host, port, servername: smtp.host })
    : net.connect({ host: smtp.host, port });

  socket.setTimeout(timeout);

  const session = new SmtpSession(socket, timeout);

  try {
    await session.expect(220);
    let caps = await session.command(`EHLO ${hostName(smtp)}`, 250);

    if (!implicitTls && smtp.useSsl) {
      await session.command('STARTTLS', 220);
      socket = tls.connect({ socket, servername: smtp.host });
      await new Promise((resolve, reject) => {
        socket.once('secureConnect', resolve);
        socket.once('error', reject);
      });
      session.attach(socket);
      caps = await session.command(`EHLO ${hostName(smtp)}`, 250);
    }

    if (smtp.userName) {
      if (!/AUTH[ =].*LOGIN/i.test(caps)) {
        throw new Error('SMTP サーバーが AUTH LOGIN に対応していません。');
      }
      await session.command('AUTH LOGIN', 334);
      await session.command(Buffer.from(String(smtp.userName)).toString('base64'), 334);
      await session.command(Buffer.from(String(smtp.password ?? '')).toString('base64'), 235);
    }

    await session.command(`MAIL FROM:<${smtp.fromAddress}>`, 250);
    for (const r of recipients) await session.command(`RCPT TO:<${r}>`, 250);

    await session.command('DATA', 354);
    await session.command(buildMessage(smtp, recipients, subject, body) + '\r\n.', 250);
    await session.command('QUIT', 221).catch(() => {});
  } finally {
    socket.destroy();
  }
}

/** 1 本の接続に対するコマンドと応答のやり取り。 */
class SmtpSession {
  constructor(socket, timeout) {
    this.timeout = timeout;
    this.attach(socket);
  }

  attach(socket) {
    this.socket = socket;
    this.buffer = '';
    this.socket.setEncoding('utf8');
  }

  /** 応答を 1 つ読み、期待した番号かを確かめる。 */
  expect(code) {
    return new Promise((resolve, reject) => {
      const done = (fn) => (v) => {
        clearTimeout(timer);
        this.socket.off('data', onData);
        this.socket.off('error', onError);
        fn(v);
      };

      const timer = setTimeout(
        () => done(reject)(new Error('SMTP サーバーからの応答がありません (タイムアウト)。')), this.timeout);

      const onData = (chunk) => {
        this.buffer += chunk;

        // 複数行の応答は途中の行が `250-` で、最後の行だけが `250 ` になる。
        // その最後の行が届くまで待つ。
        const lines = this.buffer.split(/\r?\n/).filter((l) => l.length > 0);
        const last = lines[lines.length - 1];
        if (!last || !/^\d{3} /.test(last)) return;

        const reply = this.buffer;
        this.buffer = '';

        const actual = Number(last.slice(0, 3));
        if (actual !== code) {
          done(reject)(new Error(`SMTP エラー (${actual}) : ${reply.trim()}`));
          return;
        }
        done(resolve)(reply);
      };

      const onError = (e) => done(reject)(e);

      this.socket.on('data', onData);
      this.socket.on('error', onError);
    });
  }

  async command(line, code) {
    this.socket.write(`${line}\r\n`);
    return this.expect(code);
  }
}

function hostName(smtp) {
  return smtp.heloName || 'localhost';
}

function buildMessage(smtp, recipients, subject, body) {
  const from = smtp.fromName
    ? `${encodeHeader(smtp.fromName)} <${smtp.fromAddress}>`
    : smtp.fromAddress;

  const headers = [
    `From: ${from}`,
    `To: ${recipients.join(', ')}`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  ];

  // 本文は base64 で 76 文字ごとに折り返す (日本語をそのまま送れるようにする)
  const encoded = Buffer.from(String(body), 'utf8').toString('base64')
    .replace(/(.{76})/g, '$1\r\n');

  return `${headers.join('\r\n')}\r\n\r\n${encoded}`;
}

/** 日本語を含むヘッダーは MIME エンコードする。 */
function encodeHeader(s) {
  const t = String(s ?? '');
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7e]*$/.test(t)) return t;
  return `=?UTF-8?B?${Buffer.from(t, 'utf8').toString('base64')}?=`;
}
