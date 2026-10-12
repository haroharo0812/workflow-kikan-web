/**
 * ワークフロー型基幹システム (ブラウザ版) のサーバー。
 *
 * 画面は React、データは C# 版と同じ SQL Server を読み書きする。
 * 会社ごとにデータベースが分かれる構成もそのまま引き継ぐ。
 */

import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import fs from 'node:fs';

import { config, serverRoot } from './config.js';
import { control, listCompanies } from './db/companies.js';
import { closeAllPools, connectionString } from './db/database.js';
import { BusinessError } from './lib/errors.js';
import { authRouter } from './routes/auth.js';
import { masterRouter } from './routes/master.js';
import { expenseRouter } from './routes/expense.js';
import { generalRouter } from './routes/general.js';
import { accountingRouter } from './routes/accounting.js';
import { paymentRouter } from './routes/payment.js';
import { reportsRouter } from './routes/reports.js';
import { closingRouter } from './routes/closing.js';
import { procurementRouter } from './routes/procurement.js';
import { ediRouter } from './routes/edi.js';
import { salesRouter } from './routes/sales.js';
import { constructionRouter } from './routes/construction.js';
import { manufacturingRouter } from './routes/manufacturing.js';
import { hrRouter } from './routes/hr.js';
import { biRouter } from './routes/bi.js';
import { taxRouter } from './routes/tax.js';
import { boardRouter } from './routes/board.js';
import { groupRouter } from './routes/group.js';
import { clusterRouter } from './routes/cluster.js';
import { financeRouter } from './routes/finance.js';
import { layoutRouter } from './routes/layout.js';
import { ebRouter } from './routes/eb.js';
import { dbStatRouter } from './routes/dbstat.js';
import { spaRouter } from './routes/spa.js';
import { openingRouter } from './routes/opening.js';
import { demoDataRouter } from './routes/demo-data.js';
import { startEdiRunner, stopEdiRunner } from './services/edi-runner.js';

const app = express();

app.disable('x-powered-by');

// リバースプロキシの後ろに置くと、req.protocol が常に http になる。
// X-Forwarded-Proto を見て https と判断させる (Entra ID のリダイレクト URI に効く)。
if (config.trustProxy) app.set('trust proxy', 1);

app.use(express.json({ limit: '8mb' }));
app.use(cookieParser());

/*--- API ---*/
app.use('/api/auth', authRouter);
app.use('/api/master', masterRouter);
app.use('/api/expense', expenseRouter);
app.use('/api/general', generalRouter);
app.use('/api/accounting', accountingRouter);
app.use('/api/payment', paymentRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/closing', closingRouter);
app.use('/api/procurement', procurementRouter);
app.use('/api/edi', ediRouter);
app.use('/api/sales', salesRouter);
app.use('/api/construction', constructionRouter);
app.use('/api/manufacturing', manufacturingRouter);
app.use('/api/hr', hrRouter);
app.use('/api/bi', biRouter);
app.use('/api/tax', taxRouter);
app.use('/api/board', boardRouter);
app.use('/api/group', groupRouter);
app.use('/api/cluster', clusterRouter);
app.use('/api/finance', financeRouter);
app.use('/api/layout', layoutRouter);
app.use('/api/eb', ebRouter);
app.use('/api/dbstat', dbStatRouter);
app.use('/api/spa', spaRouter);
app.use('/api/opening', openingRouter);
app.use('/api/demo-data', demoDataRouter);

/** 生きているかの確認。監視や起動確認に使う。 */
app.get('/api/health', async (_req, res) => {
  const problem = await control.testConnection();
  res.status(problem ? 503 : 200).json({
    ok: !problem,
    sqlServer: config.sqlServer,
    controlDatabase: config.controlDatabase,
    error: problem ?? undefined,
  });
});

/*--- 画面 (ビルド済みの React) ---*/
// 自動テストでは環境変数 KIKAN_WEB_DIST で、班ごとに組み立てた画面のフォルダを渡す
const webDist = process.env.KIKAN_WEB_DIST || path.resolve(serverRoot, '..', 'web', 'dist');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  // 画面側でのページ切り替えに対応する (どのパスでも index.html を返す)
  app.get(/^(?!\/api\/).*/, (_req, res) => {
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

/*--- エラー ---*/
app.use((err, req, res, _next) => {
  if (err instanceof BusinessError) {
    res.status(err.status).json({ error: err.message });
    return;
  }

  // 想定外はサーバー側にだけ詳細を残し、画面には一般的な文言を返す
  console.error(`[エラー] ${req.method} ${req.originalUrl}`);
  console.error(err);
  if (err?.stack) console.error(err.stack);

  res.status(500).json({
    error: '処理中に問題が起きました。しばらくしてからもう一度お試しください。',
  });
});

/*--- 起動 ---*/
async function start() {
  console.log('=====================================================');
  console.log(' ワークフロー型基幹システム (ブラウザ版)');
  console.log('=====================================================');
  console.log(`接続先     : ${config.sqlServer} / ${config.controlDatabase}`);

  const problem = await control.testConnection();
  if (problem) {
    console.error('');
    console.error('[エラー] 統制データベースへ接続できません。');
    console.error(`         ${problem}`);
    console.error('');
    console.error('確認事項:');
    console.error('  1. SQL Server が起動しているか');
    console.error('  2. config.json の sqlServer / controlDatabase が正しいか');
    console.error(`     ${path.join(serverRoot, 'config.json')}`);
    console.error(`  3. 接続文字列 : ${connectionString(config.sqlServer, config.controlDatabase)}`);
    process.exitCode = 2;
    return;
  }

  const companies = await listCompanies();
  console.log(`グループ会社 : ${companies.length} 社`);
  for (const c of companies) {
    console.log(`  ${c.companyCode}  ${c.companyName}${c.isParent ? '  (親会社)' : ''}  → ${c.databaseName}`);
  }

  startEdiRunner();

  const server = app.listen(config.port, () => {
    console.log('');
    console.log(`ブラウザで http://localhost:${config.port}/ を開いてください。`);
    if (!fs.existsSync(webDist)) {
      console.log('(画面はまだビルドされていません。web フォルダで npm run build を実行してください)');
    }
    console.log('');
  });

  const stop = async () => {
    console.log('');
    console.log('終了しています ...');
    stopEdiRunner();
    server.close();
    await closeAllPools();
    process.exit(0);
  };

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

start();
