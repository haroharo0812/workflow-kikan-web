/**
 * 画面の自動確認の補助 (実物の Chrome で画面を開いて撮る)。
 *
 *   1. web を班ごとのフォルダ (tmp/dist-<名前>) に組み立てる
 *   2. サーバーを、本番の複製 DB を向く設定 (tests/support/testdb.mjs) と班ごとのポートで起動する
 *   3. Chrome (headless) でログインし、画面を開いて PNG に撮る (tmp/ui-shots-<名前>/)
 *   4. その間に出たエラー (コンソールのエラー・画面の例外・API の 5xx・画面の .error-text) を集める
 *
 *   import { startApp } from './harness.mjs';
 *   const app = await startApp({ name: 'ExpenseAccountingDb_WebTest_G1a', port: 5301 });
 *   const page = await app.login('admin', 'Admin#2026');
 *   const errors = await app.visit(page, '/expense', '経費一覧', { width: 1440, height: 860 });
 *   await app.close();
 *
 * 画面の大きさ: 通常 1440×860、狭い窓 1180×720 (C# 版のメイン画面の最小と同じ)、
 * さらにメニューを除いた中身の目安として 890×610 も撮れる。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import { repoRoot, writeConfig } from '../support/testdb.mjs';

export const SIZES = {
  normal: { width: 1440, height: 860 },
  narrow: { width: 1180, height: 720 },
  minimum: { width: 890, height: 610 },
};

export const PASSWORDS = { admin: 'Admin#2026' };
export const passwordOf = (loginId) => PASSWORDS[loginId] ?? 'Pass#2026';

const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

/** web/src/features.js から、機能キーと画面のパスの対応を読む。 */
export function featurePaths() {
  const text = fs.readFileSync(path.join(repoRoot, 'web', 'src', 'features.js'), 'utf8');
  const map = {};
  for (const m of text.matchAll(/'([\w.]+)':\s*\{\s*path:\s*'([^']+)'/g)) map[m[1]] = m[2];
  return map;
}

/** web を組み立てる (班ごとのフォルダへ)。 */
// Express は「.」で始まるフォルダを含むパスのファイルを返さない (作業フォルダが .claude の下にあることがある) ので、
// 組み立て先は OS の一時フォルダにする
const distRoot = path.join(os.tmpdir(), 'kikan-web-ui');
export const distOf = (name) => path.join(distRoot, `dist-${name}`);

export function buildWeb(name) {
  const out = distOf(name);
  execFileSync(process.execPath, [path.join(repoRoot, 'web', 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'error'], {
    cwd: path.join(repoRoot, 'web'),
    env: { ...process.env, KIKAN_WEB_OUTDIR: out },
    stdio: 'inherit',
  });
  return out;
}

async function waitFor(url, seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return true;
    } catch { /* まだ起動していない */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/**
 * サーバーを起動し、Chrome を開く。
 * name : 複製 DB の名前 (先に `node tests/support/testdb.mjs create <名前>` で作っておく)
 */
export async function startApp({ name, port, build = true }) {
  const dist = build ? buildWeb(name) : distOf(name);
  const config = writeConfig(name);
  const shots = path.join(repoRoot, 'tmp', `ui-shots-${name}`);
  fs.mkdirSync(shots, { recursive: true });

  const log = fs.openSync(path.join(repoRoot, 'tmp', `server-${name}.log`), 'w');
  const server = spawn(process.execPath, [path.join(repoRoot, 'server', 'src', 'index.js')], {
    cwd: path.join(repoRoot, 'server'),
    env: { ...process.env, KIKAN_WEB_CONFIG: config, KIKAN_WEB_PORT: String(port), KIKAN_WEB_DIST: dist },
    stdio: ['ignore', log, log],
  });
  const base = `http://localhost:${port}`;
  if (!(await waitFor(base + '/', 120))) {
    server.kill();
    throw new Error(`サーバーが起動しません (${base})。tmp/server-${name}.log を見てください。`);
  }

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--lang=ja-JP', '--font-render-hinting=none', '--disable-gpu'],
  });

  const app = {
    base,
    shots,
    browser,
    server,

    /** 新しいページでログインする。会社は先頭 (親会社)。 */
    async login(loginId, password = passwordOf(loginId), size = SIZES.normal) {
      // 利用者ごとに別の閲覧環境 (Cookie を共有しない) で開く
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      await page.setViewport(size);
      watch(page);
      await page.goto(base + '/login', { waitUntil: 'networkidle0' });
      await page.waitForSelector('#loginId');
      await page.type('#loginId', loginId);
      await page.type('#password', password);
      await page.click('button[type="submit"]');
      // 画面の切り替えでなく、ログイン欄が消えることでログインできたと判断する
      try {
        await page.waitForFunction(() => !document.querySelector('#loginId'), { timeout: 60000 });
      } catch {
        const msg = await page.$$eval('.error-text', (els) => els.map((e) => e.textContent.trim()).join(' ')).catch(() => '');
        throw new Error(`${loginId} でログインできません ${msg}`);
      }
      await page.waitForNetworkIdle({ idleTime: 300, timeout: 60000 }).catch(() => {});
      page.__errors.length = 0;
      return page;
    },

    /**
     * 画面を開いて撮る。戻り値は、その間に出たエラー (空なら成功)。
     * shotName にはファイル名 (拡張子なし)。
     */
    async visit(page, route, shotName, size) {
      if (size) await page.setViewport(size);
      page.__errors.length = 0;
      await page.goto(base + route, { waitUntil: 'networkidle0', timeout: 120000 });
      await settle(page);
      return finish(page, shotName);
    },

    /** いまの画面を撮って、エラーを返す (操作の後に呼ぶ)。 */
    async snapshot(page, shotName) {
      await settle(page);
      return finish(page, shotName);
    },

    async close() {
      try { await browser.close(); } catch { /* 閉じ済み */ }
      server.kill();
      await new Promise((r) => setTimeout(r, 500));
    },
  };

  async function finish(page, shotName) {
    const safe = shotName.replace(/[\\/:*?"<>|]/g, '_');
    await page.screenshot({ path: path.join(shots, safe + '.png'), fullPage: false });
    const texts = await page.$$eval('.error-text', (els) => els.map((e) => e.textContent.trim()).filter((t) => t));
    const errors = [...page.__errors, ...texts.map((t) => `画面のエラー表示: ${t}`)];
    page.__errors.length = 0;
    return errors;
  }

  return app;
}

/** ページのエラーを集める。 */
function watch(page) {
  page.__errors = [];
  page.on('console', (m) => { if (m.type() === 'error') page.__errors.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => page.__errors.push(`例外: ${e.message}`));
  page.on('response', (r) => {
    if (r.url().includes('/api/') && r.status() >= 500) page.__errors.push(`API ${r.status()}: ${r.url()}`);
  });
}

/** 読み込み中の表示が消えるまで待つ。 */
async function settle(page) {
  for (let i = 0; i < 60; i++) {
    const loading = await page.$$eval('.loading', (els) => els.length).catch(() => 0);
    if (!loading) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  await new Promise((r) => setTimeout(r, 300));
}

/**
 * 重なりの検査: 指定した要素 (ボタン・入力欄・ラベル) の矩形が、互いに重なっていないか、
 * 画面の右端からはみ出していないかを調べる。問題の説明の配列を返す。
 */
export async function overlaps(page, selector = 'button, input, select, textarea, label, .toolbar-note') {
  return page.$$eval(selector, (els) => {
    // 横・縦にスクロールする枠 (表など) の中の部品は、枠の中で見られるので対象外にする
    const inScroller = (e) => {
      for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (['auto', 'scroll', 'hidden'].includes(s.overflowX) || ['auto', 'scroll'].includes(s.overflowY)) {
          if (p.scrollWidth > p.clientWidth + 1 || p.scrollHeight > p.clientHeight + 1) return true;
        }
      }
      return false;
    };
    const vis = els.filter((e) => {
      if (inScroller(e)) return false;
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !e.closest('.modal-backdrop[hidden]');
    });
    const out = [];
    const W = document.documentElement.clientWidth;
    const rects = vis.map((e) => [e, e.getBoundingClientRect()]);
    for (const [e, r] of rects) {
      if (r.right > W + 1) out.push(`右端からはみ出す: ${e.tagName} "${(e.textContent || e.value || '').trim().slice(0, 20)}" (${Math.round(r.right)} > ${W})`);
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const [a, ra] = rects[i];
        const [b, rb] = rects[j];
        if (a.contains(b) || b.contains(a)) continue;
        if (a.tagName === 'LABEL' && (a.control === b || a.contains(b))) continue;
        if (b.tagName === 'LABEL' && (b.control === a || b.contains(a))) continue;
        const ix = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const iy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (ix > 2 && iy > 2) out.push(`重なり: ${a.tagName} "${(a.textContent || a.value || '').trim().slice(0, 15)}" と ${b.tagName} "${(b.textContent || b.value || '').trim().slice(0, 15)}"`);
      }
    }
    return out;
  });
}
