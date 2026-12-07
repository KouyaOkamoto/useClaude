// ビルド結果をブラウザ（Chromium）で動かして確かめる E2E。
//   node toys/asobi/app/test/e2e.cjs [--dist] [スクリーンショットの出力先]
//     --dist  app/dist を配信する（既定は toys/asobi/ = コミットするビルド結果）
// サーバーは立てず、Playwright のリクエスト横取りでファイルを返す（GitHub Pages と同じ静的配信）。
// WebRTC は同じマシンのループバックでつなぐ（iceServers: []）。
const { chromium } = require("playwright");
const fs = require("fs");
const os = require("os");
const path = require("path");

const args = process.argv.slice(2);
const useDist = args.includes("--dist");
const OUT = args.find((a) => !a.startsWith("--")) || null;
const ROOT = useDist ? path.resolve(__dirname, "../dist") : path.resolve(__dirname, "../..");
const ORIGIN = "https://pages.test";
const BASE = `${ORIGIN}/asobi/`;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".y4m": "application/octet-stream" };
const qrcode = require(path.resolve(__dirname, "../node_modules/qrcode-generator"));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "asobi-e2e-"));

function serve(route) {
  let p = decodeURIComponent(new URL(route.request().url()).pathname);
  if (!p.startsWith("/asobi/")) return route.fulfill({ status: 404, body: "not found" });
  p = p.slice("/asobi".length);
  if (p.endsWith("/")) p += "index.html";
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return route.fulfill({ status: 404, body: "not found" });
  route.fulfill({ status: 200, body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] || "application/octet-stream" });
}

let failed = 0;
const check = (c, msg) => {
  if (!c) {
    console.error("NG:", msg);
    failed++;
    process.exitCode = 1;
  } else console.log("ok:", msg);
};
const shot = async (page, name) => OUT && (await page.screenshot({ path: path.join(OUT, `asobi-${name}.png`) }));

/** QR を描いた 1 フレームの Y4M（Chromium の偽カメラ用）を書く */
function writeQrVideo(file, text) {
  const W = 640, H = 480;
  const y = Buffer.alloc(W * H, 235);
  if (text) {
    const qr = qrcode(0, "L");
    qr.addData(text, "Byte");
    qr.make();
    const n = qr.getModuleCount();
    const cell = Math.floor(Math.min(W, H) * 0.9 / (n + 6));
    const ox = Math.floor((W - cell * n) / 2), oy = Math.floor((H - cell * n) / 2);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue;
      for (let dy = 0; dy < cell; dy++) y.fill(16, (oy + r * cell + dy) * W + ox + c * cell, (oy + r * cell + dy) * W + ox + (c + 1) * cell);
    }
  }
  const uv = Buffer.alloc((W / 2) * (H / 2) * 2, 128);
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\nFRAME\n`), y, uv]));
}

async function newContext(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1280, height: 860 }, ...(opts.serviceWorkers ? {} : { serviceWorkers: "block" }) });
  await ctx.route(`${ORIGIN}/**`, serve);
  if (opts.camera) await ctx.grantPermissions(["camera"], { origin: ORIGIN });
  return ctx;
}

const errors = [];
function watch(page, label) {
  page.on("pageerror", (e) => errors.push(`${label}: ${e}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`${label}: ${m.text()}`));
  return page;
}

const PHONE = { width: 390, height: 760 };
const press = (page, id) => page.dispatchEvent(`[data-control="${id}"]`, "pointerdown", { pointerId: 1 });
// 初めて参加するとアバターの編集画面が開くので、「できた」でロビーへ
async function toLobby(page, timeout = 20000) {
  await page.waitForSelector("[data-testid=lobby], [data-testid=avatar-editor], [data-testid=gc]", { timeout });
  if (await page.$("[data-testid=avatar-editor]")) await page.click("[data-testid=avatar-done]");
  await page.waitForSelector("[data-testid=lobby], [data-testid=gc]", { timeout });
}
const PREVIEW = "[data-testid=avatar-preview] svg";

// ---------------------------------------------------------------- 開発モード（タブ間）とサンプル

async function devModeAndSamples(browser) {
  const ctx = await newContext(browser);
  const host = watch(await ctx.newPage(), "host(bc)");
  await host.goto(`${BASE}host.html?t=bc&room=e2e`);
  const ctls = [];
  for (let i = 0; i < 2; i++) {
    const c = watch(await ctx.newPage(), `ctl${i}(bc)`);
    await c.setViewportSize(PHONE);
    await c.goto(`${BASE}play.html?t=bc&room=e2e`);
    // 初めての人はアバターの編集画面が開く（1台目は開いたままにして、下で操作する）
    await c.waitForSelector("[data-testid=avatar-editor]");
    if (i === 1) await toLobby(c);
    ctls.push(c);
  }
  await host.waitForFunction(() => document.querySelector("[data-testid=player-count]").textContent.startsWith("2 /"));
  check(true, "開発モード：親機と2つのタブがつながる");
  check(true, "アバター：初めて参加すると編集画面が開く");
  await shot(host, "home");

  // アバター：ロビーで変えると、親機の一覧にすぐ出る
  await host.click("[data-game=buzzer]");
  const c0 = ctls[0];
  await c0.click("[data-tab=hair]");
  const curHair = await c0.evaluate(() => Number(document.querySelector(".av-opt.on[data-field=hair]").dataset.id));
  const hair = curHair === 4 ? 6 : 4;
  await c0.click(`.av-opt[data-field=hair][data-id="${hair}"]`);
  const key0 = await c0.getAttribute(PREVIEW, "data-avatar");
  check(key0.split(".")[3] === String(hair), `アバター：プレビューが変わる（${key0}）`);
  const reflected = await host.waitForFunction((k) => document.querySelector(".player-card[data-player=p1] svg.avatar")?.dataset.avatar === k, key0, { timeout: 3000 }).then(() => true, () => false);
  check(reflected, "アバター：スマホで髪型を変えると、親機のロビーの一覧にすぐ出る");
  await c0.click("[data-testid=avatar-random]");
  const randKey = await c0.getAttribute(PREVIEW, "data-avatar");
  await c0.click("[data-testid=avatar-undo]");
  check(randKey !== key0 && (await c0.getAttribute(PREVIEW, "data-avatar")) === key0, "アバター：ランダムの後「元に戻す」で戻る");
  await c0.click("[data-tab=acc]");
  await c0.click('.av-opt[data-field=acc][data-id="1"]');
  await c0.click('.swatch[data-field=accColor][data-id="2"]');
  await c0.fill("[data-testid=avatar-name]", "あいこ");
  await shot(c0, "ctl-avatar-editor");
  await c0.click("[data-testid=avatar-done]");
  await c0.waitForSelector("[data-testid=lobby]");
  await host.waitForFunction(() => window.asobiHost.session.list()[0].name === "あいこ" && window.asobiHost.session.list()[0].avatar.acc === 1, null, { timeout: 3000 });
  const saved = await c0.evaluate(() => JSON.parse(sessionStorage.getItem("asobi.avatar")));
  check(saved.hair === hair && saved.acc === 1 && saved.accColor === 2, "アバター：名前と小物も親機に届き、端末に保存される");
  await shot(c0, "ctl-lobby-avatar");
  await shot(host, "lobby-avatar");
  await host.click("text=← ゲーム選択");

  // 早押し
  await host.click("[data-game=buzzer]");
  await host.click("[data-testid=start]");
  await host.click("[data-testid=bz-start]");
  await ctls[0].waitForSelector('[data-control="buzz"]');
  // ゲーム中はアバターを編集できない（メニューに出ない）
  await ctls[0].click(".ctl-bar button");
  check((await ctls[0].locator("text=アバターと名前を変える").count()) === 0, "アバター：ゲーム中は編集の入口が出ない");
  await ctls[0].click("text=閉じる");
  await host.waitForFunction(() => document.querySelector("[data-testid=bz-signal]").classList.contains("open"), null, { timeout: 8000 });
  await press(ctls[1], "buzz");
  await host.waitForTimeout(80);
  await press(ctls[0], "buzz");
  await host.waitForFunction(() => document.querySelector("[data-testid=bz-signal]").classList.contains("judged"), null, { timeout: 5000 });
  const firstRow = await host.textContent("[data-testid=bz-table] tr:nth-child(2)");
  check(firstRow.includes("プレイヤー2") && /0\.\d{3} 秒/.test(firstRow), `早押し：先に押した人が1着（${firstRow.trim().slice(0, 40)}…）`);
  check((await ctls[1].textContent("[data-testid=gc]")).includes("1着"), "早押し：コントローラに着順が出る");
  check((await ctls[1].getAttribute("[data-testid=gc] svg.avatar", "data-expression")) === "joy", "アバター：1着のスマホに喜び顔が出る（宣言的 UI の avatar 部品）");
  check((await host.getAttribute("[data-testid=bz-table] tr:nth-child(2) svg.avatar", "data-expression")) === "joy", "アバター：親機の表でも1着が喜び顔（ctx.avatar）");
  await shot(host, "buzzer");
  // フライング
  await host.click("[data-testid=bz-start]");
  await ctls[0].waitForSelector('[data-control="buzz"]');
  await press(ctls[0], "buzz");
  await host.waitForFunction(() => document.querySelector("[data-testid=bz-signal]").classList.contains("open"), null, { timeout: 8000 });
  await press(ctls[1], "buzz");
  await host.waitForFunction(() => document.querySelector("[data-testid=bz-signal]").classList.contains("judged"), null, { timeout: 5000 });
  check((await ctls[0].textContent("[data-testid=gc]")).includes("フライング"), "早押し：合図の前に押すとフライング");
  await host.click("text=終了して結果へ");
  await host.waitForSelector("[data-testid=ranking]");
  check((await host.textContent("[data-testid=ranking]")).includes("pt"), "結果画面にポイントが出る");
  await host.click("[data-testid=to-lobby]");
  await ctls[0].waitForSelector("[data-testid=lobby]");
  check(true, "結果 → ロビーに戻ると、コントローラもロビーに戻る");

  // みんなで動かす点（input チャネル）
  await host.click("text=← ゲーム選択");
  await host.click("[data-game=dots]");
  await host.click("[data-testid=start]");
  await ctls[0].waitForSelector('[data-control="move"]');
  const box = await ctls[0].locator('[data-control="move"]').boundingBox();
  await ctls[0].mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await ctls[0].mouse.down();
  await ctls[0].mouse.move(box.x + box.width - 5, box.y + box.height / 2, { steps: 5 });
  await host.waitForTimeout(1200);
  const rate = await host.evaluate(() => [...document.querySelectorAll("[data-testid=dots-stats] tr")][1]?.children[1]?.textContent);
  await shot(host, "dots");
  await ctls[0].mouse.up();
  check(Number(rate) >= 10, `点：スティックが input チャネルで届く（${rate} 回/秒）`);
  const p1 = await host.evaluate(() => window.asobiHost.session.list()[0].rate.input.total);
  check(p1 > 10, `点：親機が input チャネルで受信（累計 ${p1}）`);
  await host.click("text=終了して結果へ");
  await host.waitForSelector("[data-testid=ranking]");
  check((await host.textContent("[data-testid=ranking] li:first-child")).includes("あいこ"), "点：一番動かした人が1位");
  check((await host.getAttribute("[data-testid=ranking] li:first-child svg.avatar", "data-expression")) === "joy", "結果画面：1位のアバターは喜び顔");

  // タブを再読み込みしても同じプレイヤーに戻る（sessionStorage の token）
  const before = await ctls[1].textContent("[data-testid=me]");
  const avBefore = await host.evaluate(() => JSON.stringify(window.asobiHost.session.list()[1].avatar));
  await ctls[1].reload();
  await ctls[1].waitForSelector("[data-testid=me]");
  await host.waitForTimeout(300);
  check((await ctls[1].textContent("[data-testid=me]")) === before && (await host.evaluate(() => window.asobiHost.session.list().length)) === 2, "開発モード：タブを再読み込みしても同じプレイヤー");
  check((await host.evaluate(() => JSON.stringify(window.asobiHost.session.list()[1].avatar))) === avBefore && !(await ctls[1].$("[data-testid=avatar-editor]")), "アバター：再読み込み（再接続）しても同じアバターで、編集画面は開かない");

  // 満員（?max=1）
  const h2 = watch(await ctx.newPage(), "host(full)");
  await h2.goto(`${BASE}host.html?t=bc&room=full&max=1`);
  const a = await ctx.newPage();
  await a.goto(`${BASE}play.html?t=bc&room=full`);
  await toLobby(a);
  const z = await ctx.newPage();
  await z.goto(`${BASE}play.html?t=bc&room=full`);
  await z.waitForSelector("text=参加できませんでした");
  await z.waitForTimeout(1500);
  check((await z.textContent("body")).includes("満員"), "満員なら断られ、その表示が残る");
  await ctx.close();
}

// ---------------------------------------------------------------- WebRTC（親1＋子2）

async function webrtc(browser) {
  const hctx = await newContext(browser, { camera: true });
  const host = watch(await hctx.newPage(), "host");
  await host.goto(`${BASE}host.html`);
  await host.click("[data-game=ui-gallery]");
  let prev = "";
  const nextOffer = async () => {
    await host.waitForFunction((p) => { const v = document.querySelector("[data-testid=offer-text]").value; return v.includes("#o=") && v !== p; }, prev, { timeout: 15000 });
    prev = await host.inputValue("[data-testid=offer-text]");
    return prev;
  };
  const join = async (c) => {
    const url = await nextOffer();
    await c.goto(url);
    await c.waitForSelector("[data-testid=answer-text]", { state: "attached", timeout: 15000 });
    const answer = await c.inputValue("[data-testid=answer-text]");
    await host.evaluate((a) => window.asobiHost.joinPanel.submitAnswer(a), answer);
    await toLobby(c);
    return { url, answer };
  };

  const ctls = [];
  for (let i = 0; i < 2; i++) {
    const cctx = await newContext(browser, { viewport: PHONE });
    const c = watch(await cctx.newPage(), `ctl${i}`);
    const { url, answer } = await join(c);
    if (i === 0) {
      const v = await host.getAttribute("[data-testid=offer-qr]", "data-qr-version");
      console.log(`   offer URL ${url.length} 文字 / answer ${answer.length} 文字`);
      check(answer.startsWith("M") && answer.length < 140, "answer は最小 SDP（M 形式）で短い");
      check(Number(v) <= 10, `offer の QR は version ${v}`);
    }
    ctls.push(c);
  }
  await host.waitForFunction(() => window.asobiHost.session.list().filter((p) => p.status === "connected").length === 2);
  check(true, "WebRTC：親1＋子2がつながる");
  check((await host.textContent("[data-testid=join-next]")).includes("3人目"), "受付の「次の人」が 3人目 になる");
  await shot(host, "lobby");
  await shot(ctls[0], "ctl-lobby");

  // 診断：親機はカメラ許可済みなので実 IP の候補
  await host.click("[data-testid=open-diag]");
  await host.waitForSelector("[data-testid=diag-table] tr[data-player]");
  const local = await host.textContent("[data-testid=diag-table] tr[data-player] .cand-local");
  const remote = await host.textContent("[data-testid=diag-table] tr[data-player] .cand-remote");
  check(/IPv4|IPv6/.test(local), `診断：親機の候補は実 IP（${local}）`);
  check(/mDNS/.test(remote), `診断：カメラ許可のないスマホの候補は mDNS（${remote}）`);
  await shot(host, "diag");
  await host.click(".diag .modal-head button");

  // ゲーム（部品見本）：ボタン・input チャネル
  await host.click("[data-testid=start]");
  await ctls[0].waitForSelector('[data-control="big"]');
  await press(ctls[0], "big");
  await host.waitForFunction(() => document.querySelector(".gal-log")?.textContent.includes("press big"));
  check(true, "WebRTC：ボタンの操作が ctrl チャネルで届く");
  await press(ctls[1], "tab:1");
  await ctls[1].waitForSelector('[data-control="stick"]');
  const b = await ctls[1].locator('[data-control="stick"]').boundingBox();
  await ctls[1].mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await ctls[1].mouse.down();
  await ctls[1].mouse.move(b.x + 5, b.y + 5, { steps: 5 });
  await host.waitForTimeout(600);
  await ctls[1].mouse.up();
  const inputTotal = await host.evaluate(() => window.asobiHost.session.list()[1].rate.input.total);
  check(inputTotal > 5, `WebRTC：スティックが input チャネル（順序なし・再送なし）で届く（${inputTotal}）`);

  // 再接続：1台目がスリープで切れた（ページを離れた）→ 枠が保持される → 新しい QR で同じプレイヤーに戻る
  const token = await ctls[0].evaluate(() => localStorage.getItem("asobi.token.rtc"));
  const av0 = await host.evaluate(() => JSON.stringify(window.asobiHost.session.list()[0].avatar));
  await ctls[0].goto("about:blank");
  await host.waitForFunction(() => window.asobiHost.session.list()[0].status === "disconnected", null, { timeout: 15000 });
  check(true, "切断：heartbeat が途絶えて disconnected、枠は残る");
  await host.click("[data-testid=open-join]");
  await join(ctls[0]);
  await ctls[0].waitForSelector("[data-testid=gc]");
  check((await ctls[0].evaluate(() => localStorage.getItem("asobi.token.rtc"))) === token && (await host.evaluate(() => window.asobiHost.session.list().length)) === 2, "再接続：同じ token で同じプレイヤーに戻り、ゲーム画面が送り直される");
  check((await host.evaluate(() => window.asobiHost.session.list()[0].status)) === "connected", "再接続後は connected");
  check((await host.evaluate(() => JSON.stringify(window.asobiHost.session.list()[0].avatar))) === av0, "再接続：アバターも同じ（localStorage から）");
  await host.click(".modal-head button");

  // 退出
  await ctls[1].click(".ctl-bar button");
  ctls[1].once("dialog", (d) => d.accept());
  await ctls[1].click("text=退出する");
  await host.waitForFunction(() => window.asobiHost.session.list().length === 1);
  check(true, "退出：枠が空く");
  await hctx.close();
  for (const c of ctls) await c.context().close();
}

// ---------------------------------------------------------------- QR をカメラで読む経路（偽カメラに QR の映像を流す）

async function cameraScan() {
  const hostVideo = path.join(TMP, "host-cam.y4m");
  const ctlVideo = path.join(TMP, "ctl-cam.y4m");
  writeQrVideo(hostVideo, null);
  const launch = (video) => chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${video}`] });
  const hb = await launch(hostVideo);
  const hctx = await newContext(hb, { camera: true });
  const host = watch(await hctx.newPage(), "host(cam)");
  await host.goto(`${BASE}host.html`);
  await host.click("[data-game=ui-gallery]");
  await host.waitForFunction(() => document.querySelector("[data-testid=offer-text]").value.includes("#o="), null, { timeout: 15000 });
  const offerUrl = await host.inputValue("[data-testid=offer-text]");

  // スマホ：ページ内のカメラで親機の QR を読む
  writeQrVideo(ctlVideo, offerUrl);
  const cb = await launch(ctlVideo);
  const cctx = await newContext(cb, { viewport: PHONE, camera: true });
  const c = watch(await cctx.newPage(), "ctl(cam)");
  await c.goto(`${BASE}play.html`);
  // 参加前にアバターを作る（目を変えて保存 → hello で親機に届く）
  await c.click("[data-testid=prejoin-avatar]");
  await c.click("[data-tab=eyes]");
  await c.click('.av-opt[data-field=eyes][data-id="7"]');
  await c.fill("[data-testid=avatar-name]", "かめら");
  await c.click("[data-testid=avatar-done]");
  check((await c.getAttribute(".connect-avatar svg", "data-avatar")).split(".")[5] === "7", "アバター：参加前に作れる（接続画面に出る）");
  await c.click("text=QR を読む");
  await c.waitForSelector("[data-testid=answer-qr]", { timeout: 20000 });
  check(true, "スマホのページ内カメラで親機の QR を読める（jsQR）");
  await shot(c, "ctl-answer");
  const answer = await c.getAttribute("[data-testid=answer-qr]", "data-qr-text");

  // 親機：カメラで answer の QR を読む（映像を差し替えてカメラを入れ直す）
  writeQrVideo(hostVideo, answer);
  await host.click("text=カメラ オン/オフ");
  await host.click("text=カメラ オン/オフ");
  await c.waitForSelector("[data-testid=lobby]", { timeout: 20000 });
  check(true, "親機のカメラでスマホの QR を読んで接続できる");
  const hp = await host.evaluate(() => window.asobiHost.session.list()[0]);
  check(hp.avatar.eyes === 7 && hp.name === "かめら", "アバター：参加前に作ったアバターと名前で参加する（編集画面は開かない）");
  await host.click("[data-testid=open-diag]");
  await host.waitForSelector("[data-testid=diag-table] tr[data-player]");
  const remote = await host.textContent("[data-testid=diag-table] tr[data-player] .cand-remote");
  check(/IPv4|IPv6/.test(remote), `カメラを使ったスマホの候補は実 IP（${remote}）`);
  await hb.close();
  await cb.close();
}

// ---------------------------------------------------------------- オフライン（Service Worker）

// headless Chromium では、まれに Service Worker がナビゲーションを受け持たない（fetch イベントが来ない）ことがあるので、
// 新しいコンテキストで最大 3 回試す（何回目で通ったかを出す）
async function offline(browser) {
  for (let i = 1; i <= 3; i++) {
    const r = await offlineOnce(browser);
    if (r.play && r.host) return check(true, `オフライン：一度開いた端末は、回線がなくても play.html / host.html を開ける（${i} 回目）`);
    console.log(`   オフライン ${i} 回目: play=${r.play} host=${r.host}`);
  }
  check(false, "オフライン：一度開いた端末は、回線がなくても play.html / host.html を開ける");
}

async function offlineOnce(browser) {
  // Playwright のリクエスト横取り（route）と Service Worker は両立しないので、ここだけ本物の HTTP サーバー（localhost）で配信する
  const http = require("http");
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (!p.startsWith("/asobi/")) return res.writeHead(404).end();
    p = p.slice("/asobi".length);
    if (p.endsWith("/")) p += "index.html";
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" }).end(fs.readFileSync(file));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://localhost:${server.address().port}/asobi/`;
  const ctx = await browser.newContext({ viewport: PHONE });
  const page = watch(await ctx.newPage(), "offline");
  await page.goto(`${base}play.html`);
  // ページが SW の制御下に入り、キャッシュに host.html まで入るのを待つ
  await page.waitForFunction(
    async () => !!navigator.serviceWorker.controller && (await caches.match("host.html")) !== undefined && (await caches.match("play.html")) !== undefined,
    null,
    { timeout: 20000, polling: 200 },
  );
  await new Promise((r) => server.close(r));
  server.closeAllConnections?.();
  await ctx.setOffline(true);
  await page.goto(`${base}index.html`).catch(() => {});
  await page.goto(`${base}play.html#o=Mxyz`).catch(() => {});
  const play = await page.waitForSelector(".connect", { timeout: 8000 }).then(() => true, () => false);
  await page.goto(`${base}host.html`).catch(() => {});
  const host = await page.waitForSelector(".host-shell", { timeout: 8000 }).then(() => true, () => false);
  await ctx.close();
  return { play, host };
}

(async () => {
  const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  // ONLY=webrtc,offline のように一部だけ動かせる
  const only = (process.env.ONLY || "").split(",").filter(Boolean);
  const run = (name) => !only.length || only.includes(name);
  try {
    if (run("dev")) await devModeAndSamples(browser);
    if (run("webrtc")) await webrtc(browser);
    if (run("camera")) await cameraScan();
    if (run("offline")) await offline(browser);
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    await browser.close();
    fs.rmSync(TMP, { recursive: true, force: true });
  }
  const ignorable = (e) => /Failed to load resource|net::ERR_INTERNET_DISCONNECTED|ERR_FAILED|ERR_CONNECTION_REFUSED/.test(e);
  const real = errors.filter((e) => !ignorable(e));
  check(real.length === 0, `ページのエラーがない${real.length ? "：\n  " + real.join("\n  ") : ""}`);
  console.log(failed ? `${failed} 件失敗` : "すべて ok");
})();
