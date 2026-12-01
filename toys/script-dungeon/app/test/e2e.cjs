// ビルド結果（toys/script-dungeon/index.html）をブラウザで動かして確かめる。
//   node toys/script-dungeon/app/test/e2e.cjs [スクリーンショットの出力先]
// サーバーは立てず、Playwright のリクエスト横取りでリポジトリのファイルを返す（GitHub Pages と同じ静的配信）
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const out = process.argv[2] || ".";
const ROOT = path.resolve(__dirname, "../../../..");
const ORIGIN = "https://pages.test"; // クリップボード API は安全なオリジン（HTTPS）でだけ使える
const URL = `${ORIGIN}/toys/script-dungeon/`;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".png": "image/png", ".json": "application/json" };

function serve(route) {
  let p = decodeURIComponent(new globalThis.URL(route.request().url()).pathname);
  if (p.endsWith("/")) p += "index.html";
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: "not found" });
  route.fulfill({ status: 200, body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] || "application/octet-stream" });
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route(`${ORIGIN}/**`, serve);
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN });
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
  await page.evaluate(() => { const b = document.querySelector("#skip"); if (!b.disabled) b.click(); });
  await page.waitForSelector("dialog#result[open]", { timeout: 30000 });
  check(/練習フロア|力尽き|帰還|全滅|時間切れ/.test(await page.textContent("#result-body")), "練習フロアの精算が出る");
  await page.click("dialog#result button");

  // 本番の潜行
  await page.click("[data-speed='4']");
  await page.click("#dive");
  await page.waitForFunction(() => document.querySelector("#log").childElementCount > 3, null, { timeout: 30000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/script-dungeon-dive.png` });
  await page.evaluate(() => { const b = document.querySelector("#skip"); if (!b.disabled) b.click(); });
  await page.waitForSelector("dialog#result[open]", { timeout: 60000 });
  await page.screenshot({ path: `${out}/script-dungeon-result.png` });
  check((await page.locator("#result-body table tr").count()) >= 2, "フロアごとの成績が出る");
  await page.click("dialog#result button");
  check((await page.textContent("#panel-record")).includes("潜行 2 回"), "成績タブに回数が残る");

  // コピー / ペースト（コード全体）
  const code = () => page.evaluate(() => [...document.querySelectorAll(".cm-content .cm-line")].map((l) => l.textContent).join("\n"));
  const original = await code();
  await page.click("#copy");
  await page.waitForFunction(() => document.querySelector("#clip-msg").textContent.includes("コピーした"));
  check((await page.evaluate(() => navigator.clipboard.readText())) === original, "コピーでコード全体がクリップボードに入る");
  await page.click(".cm-content");
  await page.keyboard.press("Control+A");
  await page.keyboard.type("// 消えるはず");
  await page.evaluate(() => navigator.clipboard.writeText("function onTurn() {\n  return act.wait();\n}\n"));
  await page.click("#paste");
  await page.waitForFunction(() => document.querySelector("#clip-msg").textContent.includes("置き換えた"));
  check((await code()) === "function onTurn() {\n  return act.wait();\n}\n", "ペーストでコード全体が置き換わる");
  await page.keyboard.press("Control+z");
  check((await code()) === "// 消えるはず", "ペーストは Ctrl+Z で元に戻せる");
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await page.click("#paste");
  await page.waitForFunction(() => document.querySelector("#clip-msg").textContent.includes("空"));
  check((await code()) === "// 消えるはず", "クリップボードが空なら置き換えない");

  // クリップボードの読み取りが許可されていなくても、コピーボタンで写したものをペーストできる
  {
    const ctx2 = await browser.newContext();
    await ctx2.route(`${ORIGIN}/**`, serve);
    const p2 = await ctx2.newPage();
    await p2.goto(URL);
    await p2.waitForSelector(".cm-editor");
    const code2 = () => p2.evaluate(() => [...document.querySelectorAll(".cm-content .cm-line")].map((l) => l.textContent).join("\n"));
    const before = await code2();
    await p2.click("#copy");
    await p2.click(".cm-content");
    await p2.keyboard.press("Control+A");
    await p2.keyboard.type("x");
    await p2.click("#paste");
    await p2.waitForFunction(() => /置き換えた|読めなかった/.test(document.querySelector("#clip-msg").textContent));
    check((await code2()) === before, "読み取りが拒否されたらコピーボタンの内容でペーストする");
    await ctx2.close();
  }

  // 潜行中はペーストできない
  await page.click("#practice");
  await page.waitForFunction(() => document.querySelector("#paste").disabled, null, { timeout: 30000 }).catch(() => {});
  check(await page.evaluate(() => document.querySelector("#paste").disabled), "潜行中はペーストボタンが押せない");
  await page.evaluate(() => { const b = document.querySelector("#skip"); if (!b.disabled) b.click(); });
  await page.waitForSelector("dialog#result[open]", { timeout: 30000 });
  await page.click("dialog#result button");

  // 壊れたスクリプトはエラー表示される
  await page.click(".cm-content");
  await page.keyboard.press("Control+A");
  await page.keyboard.type("function onTurn( {");
  await page.waitForTimeout(600);
  check((await page.getAttribute("#check", "class")).includes("err"), "構文エラーを表示する");

  check(errors.length === 0, "コンソールにエラーがない " + errors.join(" / "));
  await browser.close();
})();
