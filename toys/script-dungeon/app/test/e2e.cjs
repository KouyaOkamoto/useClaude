// ビルド結果（toys/script-dungeon/index.html）をブラウザで動かして確かめる。
//   node toys/script-dungeon/app/test/e2e.cjs [スクリーンショットの出力先]
// サーバーは立てず、Playwright のリクエスト横取りでリポジトリのファイルを返す（GitHub Pages と同じ静的配信）
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const out = process.argv[2] || ".";
const ROOT = path.resolve(__dirname, "../../../..");
const ORIGIN = "http://pages.test";
const URL = `${ORIGIN}/toys/script-dungeon/`;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".png": "image/png", ".json": "application/json" };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route(`${ORIGIN}/**`, (route) => {
    let p = decodeURIComponent(new globalThis.URL(route.request().url()).pathname);
    if (p.endsWith("/")) p += "index.html";
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: "not found" });
    route.fulfill({ status: 200, body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] || "application/octet-stream" });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(URL);
  await page.waitForSelector(".cm-editor");
  await page.waitForFunction(() => document.querySelector("#game canvas"));
  const check = (c, msg) => { if (!c) { console.error("NG:", msg); process.exitCode = 1; } else console.log("ok:", msg); };

  check((await page.textContent("#check")).startsWith("AST"), "サンプルスクリプトが検査を通る");
  check((await page.locator("#panel-api tr.locked").count()) > 0, "未解放の API が表に出る");

  // 練習フロア
  await page.click("[data-speed='16']");
  await page.click("#practice");
  await page.waitForFunction(() => !document.querySelector("#skip").disabled, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/script-dungeon-play.png` });
  await page.click("#skip");
  await page.waitForSelector("dialog#result[open]", { timeout: 30000 });
  check(/練習フロア|力尽き|帰還|全滅|時間切れ/.test(await page.textContent("#result-body")), "練習フロアの精算が出る");
  await page.click("dialog#result button");

  // 本番の潜行
  await page.click("[data-speed='4']");
  await page.click("#dive");
  await page.waitForFunction(() => document.querySelector("#log").childElementCount > 3, null, { timeout: 30000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/script-dungeon-dive.png` });
  await page.click("#skip");
  await page.waitForSelector("dialog#result[open]", { timeout: 60000 });
  await page.screenshot({ path: `${out}/script-dungeon-result.png` });
  check((await page.locator("#result-body table tr").count()) >= 2, "フロアごとの成績が出る");
  await page.click("dialog#result button");
  check((await page.textContent("#panel-record")).includes("潜行 2 回"), "成績タブに回数が残る");

  // 壊れたスクリプトはエラー表示される
  await page.click(".cm-content");
  await page.keyboard.press("Control+A");
  await page.keyboard.type("function onTurn( {");
  await page.waitForTimeout(600);
  check((await page.getAttribute("#check", "class")).includes("err"), "構文エラーを表示する");

  check(errors.length === 0, "コンソールにエラーがない " + errors.join(" / "));
  await browser.close();
})();
