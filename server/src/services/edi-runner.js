/**
 * EDI 連携のスケジュール実行。
 *
 * C# 版ではタスクスケジューラに登録する EdiRunner が担っていた役割を、
 * ブラウザ版ではサーバープロセスの中のタイマーで行う。
 * 会社ごとにデータベースが分かれるため、全社を順に見る。
 *
 * 同時に複数のサーバーが動いても、実行対象はデータベース側で
 * 1 件ずつ確保する仕組み (m_edi_interface.RunningSince) になっているため重複しない。
 */

import { config } from '../config.js';
import { listCompanies } from '../db/companies.js';
import { servicesFor } from './context.js';

let timer = null;
let running = false;

export function startEdiRunner() {
  const minutes = Number(config.ediPollMinutes ?? 0);
  if (!(minutes > 0)) {
    console.log('EDI 自動実行 : 無効 (config.json の ediPollMinutes で設定できます)');
    return;
  }

  console.log(`EDI 自動実行 : ${minutes} 分ごとに確認します`);

  timer = setInterval(() => { runOnce(); }, minutes * 60000);
  // 起動直後の負荷を避けるため、1 回目は少し置いてから
  setTimeout(() => { runOnce(); }, 30000).unref?.();
  timer.unref?.();
}

export function stopEdiRunner() {
  if (timer) clearInterval(timer);
  timer = null;
}

/** 全社ぶんのスケジュール実行を 1 巡する。 */
export async function runOnce() {
  if (running) return;   // 前回が長引いている間は重ねない
  running = true;

  try {
    const companies = await listCompanies();

    for (const company of companies) {
      try {
        const jobs = await servicesFor(company).edi.runDue();
        for (const job of jobs) {
          console.log(`[EDI] ${company.companyCode} ${job.interfaceCode} : ${job.statusName} / ${job.message}`);
        }
      } catch (e) {
        // 1 社で失敗しても他社の実行は続ける
        console.error(`[EDI] ${company.companyCode} の実行に失敗 : ${e.message}`);
      }
    }
  } catch (e) {
    console.error(`[EDI] 会社一覧を読めませんでした : ${e.message}`);
  } finally {
    running = false;
  }
}
