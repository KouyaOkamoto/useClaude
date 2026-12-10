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
  if (opts.sensors) await ctx.grantPermissions(["accelerometer", "gyroscope", "magnetometer"], { origin: ORIGIN });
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

// ---------------------------------------------------------------- 早撃ち勝負（開発モードで通し）

async function quickdraw(browser) {
  const ctx = await newContext(browser);
  const host = watch(await ctx.newPage(), "host(qd)");
  await host.goto(`${BASE}host.html?t=bc&room=qd`);
  const ctls = [];
  for (let i = 0; i < 3; i++) {
    const c = watch(await ctx.newPage(), `qd${i}`);
    await c.setViewportSize(PHONE);
    await c.goto(`${BASE}play.html?t=bc&room=qd`);
    await toLobby(c);
    ctls.push(c);
  }
  await host.waitForFunction(() => window.asobiHost.session.list().filter((p) => p.status === "connected").length === 3);
  const ids = await host.evaluate(() => window.asobiHost.session.list().map((p) => p.id));
  const shoot = (c) => c.dispatchEvent('[data-control="shoot"]', "pointerdown", { pointerId: 1 });
  const waitKind = (kind) => host.waitForSelector(`.qd-figure[data-kind=${kind}]`, { timeout: 10000 });
  const waitPhase = (p, timeout = 15000) => host.waitForFunction((p) => window.asobiQuickdraw?.phase === p, p, { timeout });
  // 乱数を差し替える：次の人影を一般人（0）か不審者（0.99）に
  const nextFigures = (...kinds) =>
    host.evaluate((kinds) => {
      const q = window.asobiQuickdraw;
      const seq = [];
      for (const k of kinds) seq.push(k === "civilian" ? 0 : 0.99, 0.5, 0); // 正体・ポーズ・待ち時間
      q.rand = () => (seq.length ? seq.shift() : 0.99);
    }, kinds);
  const shortSettings = (rounds) => host.evaluate((rounds) => Object.assign(window.asobiQuickdraw.settings, { waitMinMs: 500, waitMaxMs: 600, civilianRate: 0.5, civilianStayMs: 900, suspectTimeoutMs: 1500, rounds }), rounds);
  const gcText = (c) => c.textContent("[data-testid=gc]");
  // 回の結果の後、次の回の準備に入った（人影はまだ出ていない）
  const waitNextRound = () => host.waitForFunction(() => ["prep", "live"].includes(window.asobiQuickdraw?.phase) && !window.asobiQuickdraw.stage?.round.figures.length, null, { timeout: 15000 });

  // ---- 全員一緒モード
  await host.click("[data-game=quickdraw]");
  await host.click("[data-testid=start]");
  await host.waitForSelector("[data-testid=qd-mode-ffa]");
  await ctls[0].waitForSelector("[data-testid=gc]");
  check((await gcText(ctls[0])).includes("準備中"), "早撃ち：準備中はスマホに待機画面");
  await shot(host, "qd-setup");
  await shortSettings(2);
  await nextFigures("suspect");
  await host.click("[data-testid=qd-mode-ffa]");

  // 第 1 回：不審者 → 1 人目が命中
  await ctls[0].waitForSelector('[data-control="shoot"]:not([disabled])', { timeout: 10000 });
  const big = await ctls[0].evaluate(() => document.querySelector('[data-control="shoot"]').getBoundingClientRect().height / innerHeight);
  check(big > 0.5, `早撃ち：スマホの画面の大部分が撃つボタン（高さ ${Math.round(big * 100)}%）`);
  await shot(ctls[0], "qd-ctl-shoot");
  await host.waitForSelector(".qd-figure[data-kind=silhouette]", { timeout: 10000 });
  await shot(host, "qd-silhouette");
  // 解禁の瞬間にスマホの画面は変わらない
  const before = await ctls[1].evaluate(() => document.querySelector("[data-testid=gc]").outerHTML);
  await waitKind("suspect");
  await host.waitForTimeout(150);
  check((await ctls[1].evaluate(() => document.querySelector("[data-testid=gc]").outerHTML)) === before, "早撃ち：解禁の瞬間、スマホには何も送られない");
  await shot(host, "qd-suspect");
  await shoot(ctls[0]);
  await waitPhase("roundResult");
  await host.waitForTimeout(900);
  await shot(host, "qd-hit");
  const r1 = await host.evaluate(() => window.asobiQuickdraw.lastResult);
  check(r1.end === "hit" && r1.winners[0] === ids[0] && r1.points[ids[0]] === 1, "早撃ち：不審者を撃った人が +1");
  const ms = r1.shots[0].reaction;
  check(ms > 0 && ms < 2000, `早撃ち：反応時間を測る（${Math.round(ms)}ms）`);
  check((await host.textContent("[data-testid=qd-round-result]")).includes("ms"), "早撃ち：回の結果に反応時間が出る");
  check((await gcText(ctls[0])).includes("+1 命中"), "早撃ち：スマホに自分の結果（+1 命中）");
  await shot(ctls[0], "qd-ctl-result");
  check((await ctls[0].getAttribute("[data-testid=gc] svg.avatar", "data-expression")) === "joy" && (await ctls[1].getAttribute("[data-testid=gc] svg.avatar", "data-expression")) === "sad", "早撃ち：命中した人は喜び顔、ほかは悲しみ顔");

  // 第 2 回：一般人 → 2 人目が誤射 → 退場 → 不審者 → 3 人目が命中（1 人目と 3 人目が並ぶ）
  await waitNextRound();
  await nextFigures("civilian", "suspect");
  await waitKind("civilian");
  await shot(host, "qd-civilian");
  await shoot(ctls[1]);
  await ctls[1].waitForSelector("text=誤射！");
  check((await gcText(ctls[1])).includes("この回は撃てません") && (await ctls[1].isDisabled('[data-control="shoot"]')), "早撃ち：誤射するとボタンが無効になり、理由が出る");
  await shot(ctls[1], "qd-ctl-misfire");
  await waitKind("suspect");
  await shoot(ctls[2]);
  await waitPhase("roundResult");
  const r2 = await host.evaluate(() => window.asobiQuickdraw.lastResult);
  check(r2.points[ids[1]] === -1 && r2.points[ids[2]] === 1 && r2.shots.filter((s) => s.player === ids[1]).length === 1, "早撃ち：誤射 -1、その後に出た不審者を別の人が命中");

  // 並んだので 1 人目と 3 人目で再戦。2 人目は観戦
  await waitNextRound();
  await nextFigures("suspect");
  const ffa = await host.evaluate(() => ({ phase: window.asobiQuickdraw.ffa.phase, c: window.asobiQuickdraw.ffa.contenders }));
  check(ffa.phase === "rematch" && ffa.c.join() === [ids[0], ids[2]].join(), "早撃ち：1 位が並んだら、その人たちだけで再戦");
  await ctls[1].waitForSelector("text=観戦中");
  check(true, "早撃ち：再戦に出ない人は観戦画面");
  await host.waitForSelector(".qd-figure[data-kind=silhouette]", { timeout: 10000 });
  await shoot(ctls[0]); // フライング
  await ctls[0].waitForSelector("text=フライング！");
  await shoot(ctls[0]); // 2 発目は無視
  await waitKind("suspect");
  await shoot(ctls[2]);
  await host.waitForSelector("[data-testid=ranking]", { timeout: 15000 });
  const winnerName = (await ctls[2].textContent("[data-testid=me]")).trim();
  check((await host.textContent("[data-testid=result-winner]")).includes(winnerName), `早撃ち：再戦の勝者（${winnerName}）が最終結果で大きく出る`);
  const faces = await host.$$eval("[data-testid=ranking] svg.avatar", (els) => els.map((e) => e.dataset.expression));
  check(faces[0] === "joy" && faces.slice(1).every((f) => f === "sad"), "早撃ち：最終結果は勝者が喜び、ほかは悲しみ");
  await shot(host, "qd-final");

  // ---- トーナメント（3 人 → シード 1）
  await host.click("[data-testid=to-lobby]");
  await host.click("[data-testid=start]");
  await host.waitForSelector("[data-testid=qd-mode-tournament]");
  await shortSettings(1);
  await host.click("[data-testid=qd-mode-tournament]");
  await host.waitForSelector("[data-testid=qd-slots]");
  check((await host.$$(".qd-slot.bye")).length === 1, "トーナメント：3 人ならシード（不戦勝）が 1 つ");
  // 枠の入れ替え
  const slots0 = await host.evaluate(() => [...window.asobiQuickdraw.tour.slots]);
  const a = slots0.findIndex((x) => x);
  const b = slots0.findIndex((x, i) => x && i > (a | 1));
  await host.click(`[data-slot="${a}"]`);
  await host.click(`[data-slot="${b}"]`);
  const slots1 = await host.evaluate(() => [...window.asobiQuickdraw.tour.slots]);
  check(slots1[a] === slots0[b] && slots1[b] === slots0[a], "トーナメント：2 つの枠をタップして入れ替えられる");
  await shot(host, "qd-bracket-edit");
  await nextFigures("suspect");
  await host.click("[data-testid=qd-start-tournament]");
  const page = (id) => ctls[ids.indexOf(id)];
  // 1 回戦（1 回勝負）：誰も撃たず時間切れ → サドンデス → 撃った人の勝ち
  const m1 = await host.evaluate(() => { const m = window.asobiQuickdraw.tour.current(); return { a: m.a, b: m.b }; });
  const spect = ids.find((id) => id !== m1.a && id !== m1.b);
  await waitPhase("live", 15000);
  const spText = await gcText(page(spect));
  check(spText.includes("試合中") && /次の試合|次はあなた/.test(spText), "トーナメント：試合に出ない人は観戦画面（誰の試合か・次の試合）");
  await shot(page(spect), "qd-ctl-spectate");
  await waitPhase("roundResult", 15000);
  check((await host.evaluate(() => window.asobiQuickdraw.lastResult.end)) === "timeout", "トーナメント：誰も撃たなければ時間切れ（得点なし）");
  await waitNextRound();
  await nextFigures("suspect");
  check(await host.evaluate(() => window.asobiQuickdraw.tour.inSudden(window.asobiQuickdraw.tour.current())), "トーナメント：同点ならサドンデス");
  await waitKind("suspect");
  await shoot(page(m1.b));
  await waitPhase("matchIntro", 15000);
  const st = await host.evaluate(() => window.asobiQuickdraw.tour.rounds[0].map((m) => ({ w: m.winner, by: m.decidedBy })));
  check(st.some((m) => m.w === m1.b && m.by === "play") && st.some((m) => m.by === "bye"), "トーナメント：サドンデスで勝った人が勝ち上がる（シードは不戦勝）");
  await shot(host, "qd-bracket");
  // 決勝
  await nextFigures("suspect");
  const m2 = await host.evaluate(() => { const m = window.asobiQuickdraw.tour.current(); return { a: m.a, b: m.b }; });
  await waitKind("suspect");
  await shoot(page(m2.a));
  await host.waitForSelector("[data-testid=ranking]", { timeout: 20000 });
  const winText = await host.textContent("[data-testid=result-winner]");
  check(winText.includes((await page(m2.a).textContent("[data-testid=me]")).trim()), "トーナメント：決勝の勝者が優勝");
  check((await host.textContent("[data-testid=ranking]")).includes("準優勝"), "トーナメント：最終結果（優勝・準優勝）");
  await shot(host, "qd-tournament-final");

  // ---- トーナメントで試合中の人が切断 → 一時停止 → 戻らなければ不戦敗
  await host.click("[data-testid=to-lobby]");
  await host.click("[data-testid=start]");
  await host.waitForSelector("[data-testid=qd-mode-tournament]");
  await host.evaluate(() => Object.assign(window.asobiQuickdraw.settings, { rounds: 3, forfeitMs: 10000, waitMinMs: 5000, waitMaxMs: 6000 }));
  await host.click("[data-testid=qd-mode-tournament]");
  await host.click("[data-testid=qd-start-tournament]");
  const m3 = await host.evaluate(() => { const m = window.asobiQuickdraw.tour.current(); return { a: m.a, b: m.b }; });
  await waitPhase("live", 15000);
  await page(m3.a).close();
  await waitPhase("paused", 15000);
  check(await host.waitForFunction(() => document.querySelector("[data-testid=qd-stage]").textContent.includes("不戦敗"), null, { timeout: 3000 }).then(() => true, () => false), "トーナメント：試合中の人が切断すると一時停止し、不戦敗までの残りを出す");
  await shot(host, "qd-paused");
  await host.waitForFunction((a) => window.asobiQuickdraw.tour.rounds[0].some((m) => m.decidedBy === "forfeit" && m.winner !== a), m3.a, { timeout: 20000 });
  check(true, "トーナメント：一定時間内に戻らなければ不戦敗");
  host.once("dialog", (d) => d.accept());
  await host.click("text=終了して結果へ");
  await host.waitForSelector("[data-testid=ranking]", { timeout: 10000 });
  check(true, "トーナメント：途中で終えて結果へ進める");
  await ctx.close();
}

// ---------------------------------------------------------------- QR をカメラで読む経路（偽カメラに QR の映像を流す）

// ---------------------------------------------------------------- ホッケー（開発モードで通し）

async function hockey(browser) {
  const ctx = await newContext(browser);
  const host = watch(await ctx.newPage(), "host(hk)");
  await host.goto(`${BASE}host.html?t=bc&room=hk`);
  const LAND = { width: 760, height: 390 };
  const ctls = [];
  for (let i = 0; i < 2; i++) {
    const c = watch(await ctx.newPage(), `hk${i}`);
    await c.setViewportSize(LAND);
    await c.goto(`${BASE}play.html?t=bc&room=hk`);
    await toLobby(c);
    ctls.push(c);
  }
  await host.waitForFunction(() => window.asobiHost.session.list().filter((p) => p.status === "connected").length === 2);
  const ids = await host.evaluate(() => window.asobiHost.session.list().map((p) => p.id));
  await host.click("[data-game=hockey]");
  await host.click("[data-testid=start]");
  await host.waitForSelector("[data-testid=hk-start]");
  check((await host.$$("[data-member]")).length === 2 && (await host.$$('[data-team="0"] [data-member]')).length === 1, "ホッケー：2 人なら 1 対 1 に分かれる");
  // 入れ替え
  const t0 = await host.evaluate(() => window.asobiHockey.teams.map((t) => [...t]));
  await host.click(`[data-member="${t0[0][0]}"]`);
  await host.click(`[data-member="${t0[1][0]}"]`);
  const t1 = await host.evaluate(() => window.asobiHockey.teams.map((t) => [...t]));
  check(t1[0][0] === t0[1][0] && t1[1][0] === t0[0][0], "ホッケー：名前を 2 つタップしてチームを入れ替えられる");
  await shot(host, "hk-setup");
  await host.evaluate(() => (window.asobiHockey.settings.goalsToWin = 2));
  await host.click("[data-testid=hk-start]");
  const L = t1[0][0];
  const R = t1[1][0];
  const page = (id) => ctls[ids.indexOf(id)];
  const mallet = (id) => host.evaluate((id) => { const m = window.asobiHockey.world.mallets.get(id); return { x: m.x, y: m.y }; }, id);
  const phase = (p, timeout = 8000) => host.waitForFunction((p) => window.asobiHockey?.phase === p, p, { timeout });
  const settle = () => host.waitForTimeout(350);
  const cl = page(L);
  await cl.waitForSelector('[data-control="move"]');
  const box = await cl.evaluate(() => { const r = document.querySelector('[data-control="move"]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  check(box.h / LAND.height > 0.6 && box.w / LAND.width > 0.9, `ホッケー：横持ちのスマホの画面の大部分がタッチパッド（${Math.round((box.w * box.h * 100) / (LAND.width * LAND.height))}%）`);
  const gain = await host.evaluate(() => window.asobiHockey.trackers.values().next().value.opts.gain);

  // 指を置いた位置から相対的に動く
  await phase("play");
  const m0 = await mallet(L);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  await cl.mouse.move(cx + 120, cy - 60);
  await cl.mouse.down();
  await settle();
  const m1 = await mallet(L);
  check(Math.hypot(m1.x - m0.x, m1.y - m0.y) < 0.005, "ホッケー：指を置いただけでは動かない（置いた位置と結び付ける）");
  await cl.mouse.move(cx + 120, cy, { steps: 6 });
  await settle();
  const m2 = await mallet(L);
  check(Math.abs(m2.y - (m0.y + 60 * gain)) < 0.01 && Math.abs(m2.x - m0.x) < 0.01, `ホッケー：なぞった分だけ動く（下へ 60px → ${(m2.y - m0.y).toFixed(3)}）`);
  await shot(cl, "hk-ctl-pad");
  await cl.mouse.up();
  // 離して別の場所に置く → 飛ばない。そこから動かすと、その位置から動く
  await cl.mouse.move(box.x + 40, box.y + 100);
  await cl.mouse.down();
  await settle();
  const m3 = await mallet(L);
  check(Math.hypot(m3.x - m2.x, m3.y - m2.y) < 0.005, "ホッケー：指を離して別の場所に置いても、マレットは飛ばない");
  await cl.mouse.move(box.x + 40, box.y + 40, { steps: 6 });
  await settle();
  const m4 = await mallet(L);
  check(Math.abs(m4.y - (m3.y - 60 * gain)) < 0.01, "ホッケー：置き直した位置から、また相対的に動く");
  // 陣地の端で行き過ぎた分は捨てる
  await cl.mouse.move(box.x + 40, box.y + 340, { steps: 6 });
  await settle();
  const m5 = await mallet(L);
  await cl.mouse.move(box.x + 40, box.y + 310, { steps: 3 });
  await settle();
  const m6 = await mallet(L);
  check(m5.y > 0.93 && Math.abs(m6.y - (m5.y - 30 * gain)) < 0.01, `ホッケー：壁で止まった後、指を戻すとすぐ戻る（行き過ぎた分は捨てる。${m5.y.toFixed(3)} → ${m6.y.toFixed(3)}）`);
  await cl.mouse.up();

  // 打つ：パックを左の人のマレットの前に置き、なぞって打つ
  await host.evaluate((L) => {
    const w = window.asobiHockey.world;
    const m = w.mallets.get(L);
    w.puck.x = m.x + 0.25;
    w.puck.y = m.y;
    w.puck.vx = 0;
    w.puck.vy = 0;
  }, L);
  await cl.mouse.move(cx, cy);
  await cl.mouse.down();
  await cl.mouse.move(cx + 150, cy, { steps: 4 });
  await cl.mouse.up();
  const hit = await host.waitForFunction((L) => window.asobiHockey.stats.get(L).hits > 0, L, { timeout: 3000 }).then(() => true, () => false);
  check(hit, "ホッケー：なぞってパックを打てる（打った回数を数える）");
  await host.waitForTimeout(120);
  await shot(host, "hk-play");

  // ゴール：右の人が最後に触ったパックが左のゴールへ
  const goal = async (by) => {
    await phase("play");
    await host.evaluate((by) => {
      const q = window.asobiHockey;
      const w = q.world;
      for (const m of w.mallets.values()) {
        m.y = 0.12;
        m.ty = 0.12;
      }
      w.puck.x = 0.5;
      w.puck.y = 0.5;
      w.puck.vx = -2.5;
      w.puck.vy = 0;
      w.lastTouch = { id: by, team: q.teams[0].includes(by) ? 0 : 1 };
    }, by);
  };
  await goal(R);
  await phase("goal");
  check((await host.evaluate(() => window.asobiHockey.score.join("-"))) === "0-1" && (await host.textContent("[data-testid=hk-banner]")).includes("GOAL"), "ホッケー：ゴールに入ると相手チームに 1 点、GOAL! が出る");
  await host.waitForTimeout(400);
  await shot(host, "hk-goal");

  // 切断 → 一時停止 → このまま続ける
  await phase("play", 8000);
  await page(L).close();
  await phase("paused");
  check((await host.textContent("[data-testid=hk-banner]")).includes("一時停止"), "ホッケー：切断すると一時停止する");
  await shot(host, "hk-paused");
  await host.click("[data-testid=hk-continue]");
  await phase("play", 8000);
  check(true, "ホッケー：「このまま続ける」で再開できる");

  // 2 点目で終わり
  await goal(R);
  await host.waitForSelector("[data-testid=ranking]", { timeout: 10000 });
  const faces = await host.$$eval("[data-testid=ranking] svg.avatar", (els) => els.map((e) => e.dataset.expression));
  const rName = (await page(R).textContent("[data-testid=me]")).trim();
  check((await host.textContent("[data-testid=result-winner]")).includes(rName) && faces[0] === "joy" && faces[1] === "sad", "ホッケー：先取で勝ち。勝った人が喜び、負けた人が悲しみ");
  await shot(host, "hk-final");
  await ctx.close();
}

// ---------------------------------------------------------------- チャンバラ

async function chanbara(browser) {
  const ctx = await newContext(browser, { sensors: true });
  const host = watch(await ctx.newPage(), "host(cb)");
  await host.goto(`${BASE}host.html?t=bc&room=cb`);
  const ctls = [];
  for (let i = 0; i < 2; i++) {
    const c = watch(await ctx.newPage(), `cb${i}`);
    await c.setViewportSize(PHONE);
    await c.goto(`${BASE}play.html?t=bc&room=cb`);
    await toLobby(c);
    ctls.push(c);
  }
  await host.waitForFunction(() => window.asobiHost.session.list().filter((p) => p.status === "connected").length === 2);
  const ids = await host.evaluate(() => window.asobiHost.session.list().map((p) => p.id));
  await host.click("[data-game=chanbara]");
  await host.click("[data-testid=start]");
  await host.waitForSelector("[data-testid=cb-start]");
  check((await host.$$("[data-slot]")).length === 2, "チャンバラ：2 人なら 1 試合の対戦");
  await host.selectOption("[data-setting=wins]", "2");
  await host.selectOption("[data-setting=timeLimit]", "60");
  await shot(host, "cb-setup");
  await host.click("[data-testid=cb-start]");
  const phase = (p, timeout = 10000) => host.waitForFunction((p) => window.asobiChanbara?.phase === p, p, { timeout });
  const sides = await host.waitForFunction(() => window.asobiChanbara?.sides).then((h) => h.jsonValue());
  const page = (s) => ctls[ids.indexOf(sides[s])];
  // スマホの向き：縦に立てて画面を自分に向けた向き（beta 90）から、前に倒すと beta が減る
  const orient = (pg, beta, gamma = 0) => pg.evaluate(([b, g]) => window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: b, gamma: g })), [beta, gamma]);
  const swing = (pg) =>
    pg.evaluate(async () => {
      for (let i = 0; i <= 10; i++) {
        window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: 90 - i * 9, gamma: 0 }));
        await new Promise((r) => setTimeout(r, 18));
      }
      for (let i = 0; i <= 10; i++) {
        window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: i * 9, gamma: 0 }));
        await new Promise((r) => setTimeout(r, 30));
      }
    });
  const calibrate = async (pg) => {
    await pg.waitForSelector('[data-control="sword-allow"], [data-control="sword-base"]', { timeout: 10000 });
    if (await pg.$('[data-control="sword-allow"]')) await pg.click('[data-control="sword-allow"]');
    await pg.waitForSelector('[data-control="sword-base"]');
    await orient(pg, 90);
    await pg.waitForTimeout(50);
    await press(pg, "sword-base");
  };

  // 構え：2 人が「構えた！」を押すとカウントダウン
  await phase("calib");
  await page(0).waitForSelector('[data-control="sword-allow"], [data-control="sword-base"]');
  await shot(page(0), "cb-ctl-calib");
  check((await host.textContent("[data-testid=cb-banner]")).includes("構えて"), "チャンバラ：本の始めは 2 人の構えを待つ");
  await calibrate(page(0));
  await host.waitForFunction(() => window.asobiChanbara.calibrated[0]);
  check((await host.evaluate(() => window.asobiChanbara.phase)) === "calib", "チャンバラ：1 人だけ構えてもまだ始まらない");
  await calibrate(page(1));
  await phase("fight");
  check(true, "チャンバラ：2 人が構えたらカウントダウンして始まる");
  await page(0).waitForSelector('[data-control="guard"]');
  const box = await page(0).evaluate(() => { const r = document.querySelector('[data-control="guard"]').getBoundingClientRect(); return r.width * r.height; });
  check(box / (PHONE.width * PHONE.height) > 0.45, `チャンバラ：構えた後は、画面の大部分が防御の領域（${Math.round((box * 100) / (PHONE.width * PHONE.height))}%）`);
  await shot(page(0), "cb-ctl-fight");

  // スマホを前に倒すと、竹刀が前に倒れる
  await orient(page(0), 30);
  await host.waitForFunction(() => window.asobiChanbara.fight.fighters[0].dir[2] < -0.8);
  check(true, "チャンバラ：スマホを前に倒すと竹刀も前に倒れる");
  await orient(page(0), 90);
  await host.waitForFunction(() => window.asobiChanbara.fight.fighters[0].dir[1] > 0.95);

  // 振って当てる → 相手が下がり、自分は前へ
  const before = await host.evaluate(() => window.asobiChanbara.fight.fighters.map((f) => f.target));
  await swing(page(0));
  const hit = await host.waitForFunction(() => window.asobiChanbara.fight.fighters[0].hits > 0, null, { timeout: 3000 }).then(() => true, () => false);
  const after = await host.evaluate(() => window.asobiChanbara.fight.fighters.map((f) => f.target));
  check(hit && after[1] > before[1] + 0.5 && after[0] < before[0] - 0.5, `チャンバラ：振り下ろして当てると、相手が下がり自分は前へ（${before.map((x) => x.toFixed(2))} → ${after.map((x) => x.toFixed(2))}）`);
  await host.waitForTimeout(150);
  await shot(host, "cb-hit");

  // 画面を押している間は防御
  await page(1).dispatchEvent('[data-control="guard"]', "pointerdown", { pointerId: 1 });
  await host.waitForFunction(() => window.asobiChanbara.fight.fighters[1].guard);
  await orient(page(1), 60); // 前に倒しても…
  await host.waitForTimeout(150);
  const gdir = await host.evaluate(() => window.asobiChanbara.fight.fighters[1].dir);
  check(Math.abs(gdir[2]) < 1e-6, "チャンバラ：画面を押している間は防御。竹刀は前後に倒れない");
  await page(1).dispatchEvent('[data-control="guard"]', "pointerup", { pointerId: 1 });
  await host.waitForFunction(() => !window.asobiChanbara.fight.fighters[1].guard);
  await orient(page(1), 90);

  // 完璧な受け：横に寝かせた竹刀で縦の振りを受ける → 攻めた側がよろめく（親機で向きを入れる）
  await host.evaluate(() => {
    const f = window.asobiChanbara.fight;
    const s = Math.SQRT1_2;
    f.setGuard(1, true);
    f.setMotion(1, [0, 0, -s, s], 1e9, performance.now()); // 刀の先を右へ（横に寝かせる）
    f.fighters[0].cooldown = 0;
  });
  await host.waitForTimeout(300);
  await host.evaluate(async () => {
    const f = window.asobiChanbara.fight;
    let at = 2e9;
    for (let i = 0; i <= 10; i++) {
      const a = ((i * 9) / 2) * (Math.PI / 180);
      f.setMotion(0, [-Math.sin(a), 0, 0, Math.cos(a)], (at += 16), performance.now());
      await new Promise((r) => setTimeout(r, 16));
    }
  });
  const perfect = await host.waitForFunction(() => window.asobiChanbara.fight.fighters[0].stagger > 0, null, { timeout: 2000 }).then(() => true, () => false);
  check(perfect, "チャンバラ：縦の振りを横の竹刀で受けると、攻めた側がよろめく");
  await host.waitForTimeout(120);
  await shot(host, "cb-perfect");
  await host.evaluate(() => window.asobiChanbara.fight.setGuard(1, false));

  // 押し出す → 落ちて一本
  await host.evaluate(() => (window.asobiChanbara.fight.fighters[1].target += 20));
  await phase("bout");
  await host.waitForTimeout(900);
  check((await host.textContent("[data-testid=cb-banner]")).includes("一本"), "チャンバラ：水に落ちたら一本");
  check((await host.evaluate(() => [window.asobiChanbara.match.scoreA, window.asobiChanbara.match.scoreB].join("-"))) === "1-0", "チャンバラ：一本取った人に 1 点");
  await shot(host, "cb-ippon");

  // 次の一本はもう一度構えから
  await phase("calib", 8000);
  await page(0).waitForSelector('[data-control="sword-base"]');
  check(true, "チャンバラ：次の一本はもう一度構えから");
  await calibrate(page(0));
  await calibrate(page(1));
  await phase("fight");
  await host.evaluate(() => (window.asobiChanbara.fight.fighters[1].target += 20));
  await host.waitForSelector("[data-testid=ranking]", { timeout: 15000 });
  const wName = (await page(0).textContent("[data-testid=me]")).trim();
  const faces = await host.$$eval("[data-testid=ranking] svg.avatar", (els) => els.map((e) => e.dataset.expression));
  check((await host.textContent("[data-testid=result-winner]")).includes(wName) && faces[0] === "joy", "チャンバラ：2 本先取で勝ち、結果画面へ");
  await shot(host, "cb-final");
  await ctx.close();
}

// コントローラが 1 台だけ：CPU と対戦
async function chanbaraCpu(browser) {
  const ctx = await newContext(browser, { sensors: true });
  const host = watch(await ctx.newPage(), "host(cbcpu)");
  await host.goto(`${BASE}host.html?t=bc&room=cbcpu`);
  const c = watch(await ctx.newPage(), "cbcpu0");
  await c.setViewportSize(PHONE);
  await c.goto(`${BASE}play.html?t=bc&room=cbcpu`);
  await toLobby(c);
  await host.waitForFunction(() => window.asobiHost.session.list().filter((p) => p.status === "connected").length === 1);
  await host.click("[data-game=chanbara]");
  await host.click("[data-testid=start]");
  await host.waitForSelector("[data-testid=cb-start]");
  const slots = await host.$$eval("[data-slot]", (els) => els.map((e) => e.textContent));
  check(slots.length === 2 && slots.some((t) => t.includes("CPU")), `チャンバラ：1 人なら CPU と対戦（${slots.join(" vs ")}）`);
  check(await host.$eval('[data-setting=cpu] option[value="off"]', (o) => o.disabled), "チャンバラ：1 人のときは CPU を外せない");
  await host.selectOption("[data-setting=cpu]", "oni");
  check((await host.$$eval("[data-slot]", (els) => els.map((e) => e.textContent))).some((t) => t.includes("鬼つよ")), "チャンバラ：CPU に鬼つよがある");
  await host.selectOption("[data-setting=cpu]", "hard");
  await host.selectOption("[data-setting=wins]", "1");
  check((await host.$$eval("[data-slot]", (els) => els.map((e) => e.textContent))).some((t) => t.includes("つよい")), "チャンバラ：CPU の強さを選べる");
  await host.click("[data-testid=cb-start]");
  const phase = (p, timeout = 10000) => host.waitForFunction((p) => window.asobiChanbara?.phase === p, p, { timeout });
  await phase("calib");
  check(await host.evaluate(() => window.asobiChanbara.calibrated.filter(Boolean).length === 1), "チャンバラ：CPU は構えを待たない");
  await c.waitForSelector('[data-control="sword-allow"], [data-control="sword-base"]');
  if (await c.$('[data-control="sword-allow"]')) await c.click('[data-control="sword-allow"]');
  await c.waitForSelector('[data-control="sword-base"]');
  await c.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: 90, gamma: 0 })));
  await c.waitForTimeout(50);
  await press(c, "sword-base");
  await phase("fight");
  // CPU が振りかぶって打ってくる
  const cpuSide = await host.evaluate(() => window.asobiChanbara.cpu.side);
  const attacked = await host.waitForFunction((s) => window.asobiChanbara.fight.fighters[s].hits > 0, cpuSide, { timeout: 12000 }).then(() => true, () => false);
  check(attacked, "チャンバラ：CPU が打ってくる");
  await host.waitForFunction((s) => window.asobiChanbara.cpu.action.kind === "windup", cpuSide, { timeout: 8000 }).catch(() => {});
  await host.waitForTimeout(200);
  await shot(host, "cb-cpu");
  // CPU を押し出して勝つ
  await host.evaluate((s) => (window.asobiChanbara.fight.fighters[s].target += 20), cpuSide);
  await host.waitForSelector("[data-testid=ranking]", { timeout: 15000 });
  const result = await host.textContent(".result");
  const rows = await host.$$("[data-testid=ranking] li");
  check(rows.length === 1 && result.includes("CPU（つよい）に勝ちました"), "チャンバラ：CPU に勝つと結果画面（一覧は人だけ）");
  await ctx.close();
}

// ---------------------------------------------------------------- ニトロカート

async function kart(browser) {
  const ctx = await newContext(browser, { sensors: true });
  const host = watch(await ctx.newPage(), "host(kart)");
  await host.goto(`${BASE}host.html?t=bc&room=kart`);
  const ctls = [];
  for (let i = 0; i < 2; i++) {
    const c = watch(await ctx.newPage(), `kart${i}`);
    await c.setViewportSize({ width: 780, height: 380 });
    await c.goto(`${BASE}play.html?t=bc&room=kart`);
    await toLobby(c);
    ctls.push(c);
  }
  await host.waitForFunction(() => window.asobiHost.session.list().filter((p) => p.status === "connected").length === 2);
  await host.click("[data-game=kart]");
  await host.click("[data-testid=start]");
  await host.waitForSelector("[data-testid=kt-start]");
  await host.selectOption("[data-setting=laps]", "1");
  await host.selectOption("[data-setting=cpu]", "hard");
  // 準備の間に、スマホで操作をえらぶ（1 台目：傾き、2 台目：ボタン）
  const c0 = ctls[0], c1 = ctls[1];
  await c0.click('[data-control="mode-tilt"]');
  await c1.click('[data-control="mode-buttons"]');
  check(!(await c0.$('[data-control="kart-mode"]')), "ニトロカート：えらぶ画面に切り替えのボタンは無い");
  await c0.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: 60, gamma: 60 })));
  await c0.waitForTimeout(100);
  const preview = await c0.$eval(".kc-wheel", (e) => e.style.transform);
  check(/rotate\((?!0deg)/.test(preview), `ニトロカート：えらぶ画面で傾きを試せる（${preview}）`);
  await host.waitForFunction(() => [...document.querySelectorAll(".kt-player small")].map((e) => e.textContent).join(",") === "📱 傾き,🎮 ボタン");
  check(true, "ニトロカート：えらんだ操作が親機の準備画面に出る");
  await shot(host, "kart-setup");
  await shot(c0, "kart-ctl-choose");
  await host.click("[data-testid=kt-start]");
  const phase = (p, timeout = 15000) => host.waitForFunction((p) => window.asobiKart?.phase === p, p, { timeout });
  await phase("count");
  const info = await host.evaluate(() => ({ karts: window.asobiKart.race.karts.length, humans: window.asobiKart.slots.filter((s) => s.player).length }));
  check(info.karts === 8 && info.humans === 2, `ニトロカート：2 人 + CPU で 8 台（${info.karts} 台）`);
  await c0.waitForSelector('[data-control="drift"]');
  await c1.waitForSelector('[data-control="steer-right"]');
  check(!(await c0.$('[data-control="kart-allow"], [data-control="kart-mode"]')), "ニトロカート：レース中は許可や切り替えのボタンが出ない");
  await shot(c0, "kart-ctl-tilt");
  await shot(c1, "kart-ctl-buttons");
  await phase("race");
  const steerOf = (i) => host.evaluate((i) => {
    const g = window.asobiKart, id = g.slots.filter((s) => s.player)[i].player;
    return g.race.karts[g.slots.findIndex((s) => s.player === id)].input.steer;
  }, i);
  const tilt = async (gamma) => {
    for (let n = 0; n < 4; n++) {
      await c0.evaluate((gamma) => window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: 60, gamma })), gamma);
      await c0.waitForTimeout(60);
    }
    await host.waitForTimeout(150);
    return steerOf(0);
  };
  const right = await tilt(60), left = await tilt(-60), flat = await tilt(0);
  check(Math.abs(right) > 0.3 && Math.sign(right) === -Math.sign(left) && Math.abs(flat) < 0.05, `ニトロカート：傾けると曲がる（${right.toFixed(2)} / ${left.toFixed(2)} / ${flat.toFixed(2)}）`);
  await c1.dispatchEvent('[data-control="steer-right"]', "pointerdown", { pointerId: 1 });
  await host.waitForTimeout(600);
  const btn = await steerOf(1);
  await c1.dispatchEvent('[data-control="steer-right"]', "pointerup", { pointerId: 1 });
  check(btn > 0.5, `ニトロカート：ボタンで右に曲がる（${btn.toFixed(2)}）`);
  await press(c1, "nitro");
  const nitro = await host.waitForFunction(() => {
    const g = window.asobiKart, id = g.slots.filter((s) => s.player)[1].player;
    return g.race.karts[g.slots.findIndex((s) => s.player === id)].nitroOn;
  }, null, { timeout: 3000 }).then(() => true, () => false);
  check(nitro, "ニトロカート：ニトロのボタンで加速する");
  await host.waitForTimeout(800);
  await shot(host, "kart-race");
  const gauge = await c1.$eval(".kc-fuel", (e) => parseFloat(e.style.width));
  check(gauge < 50, `ニトロカート：スマホの燃料の表示が減る（${gauge}%）`);
  await c1.dispatchEvent('[data-control="nitro"]', "pointerup", { pointerId: 1 });
  // ゴールの手前まで飛ばして、走りきる（傾き 0 = まっすぐ）
  await host.evaluate(() => {
    const g = window.asobiKart, r = g.race;
    g.slots.forEach((s, i) => {
      if (!s.player) return;
      const k = r.karts[i];
      const at = r.track.length - 30 - (i % 4) * 3;
      const tp = r.track.at(at);
      k.p = r.track.pos(at, (i % 2 ? 1 : -1) * 3);
      k.heading = Math.atan2(tp.t[1], tp.t[0]);
      k.idx = r.track.locate(k.p, null).i;
      k.progress = at;
      k.speed = 20;
    });
  });
  await host.waitForSelector("[data-testid=ranking]", { timeout: 30000 });
  const rows = await host.$$("[data-testid=ranking] li");
  const msg = await host.textContent(".result");
  check(rows.length === 2, `ニトロカート：結果は人の順位（${rows.length} 人）：${msg.replace(/\s+/g, " ").slice(0, 80)}`);
  await shot(host, "kart-result");
  await ctx.close();
}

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
    if (run("quickdraw")) await quickdraw(browser);
    if (run("hockey")) await hockey(browser);
    if (run("chanbara")) await chanbara(browser);
    if (run("chanbara-cpu")) await chanbaraCpu(browser);
    if (run("kart")) await kart(browser);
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
