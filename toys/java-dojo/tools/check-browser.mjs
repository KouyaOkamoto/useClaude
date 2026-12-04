#!/usr/bin/env node
// tools/check.html を Playwright で開き、全問をブラウザの CheerpJ で検証する。先に tools/serve.mjs を起動しておく。
//   node tools/check-browser.mjs [id の先頭,…] [URL]
import { chromium } from 'playwright';

const only = process.argv[2] ?? '';
const base = process.argv[3] ?? 'http://localhost:8000/toys/java-dojo/';
const browser = await chromium.launch();
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('ページのエラー:', e.message));
let printed = 0;
await page.goto(base + 'tools/check.html' + (only ? `?only=${encodeURIComponent(only)}` : ''));
// 進み具合を流しながら待つ
for (;;) {
  const { done, text } = await page.evaluate(() => ({ done: !!window.__done, text: document.getElementById('log').textContent }));
  const lines = text.split('\n');
  for (; printed < lines.length - 1; printed++) console.log(lines[printed]);
  if (done) { console.log(lines.slice(printed).join('\n')); break; }
  await new Promise((r) => setTimeout(r, 1000));
}
const results = await page.evaluate(() => window.__results);
await browser.close();
process.exit(results.length && results.every((r) => r.errors.length === 0) ? 0 : 1);
