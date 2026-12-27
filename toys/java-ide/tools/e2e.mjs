#!/usr/bin/env node
// 通しの検証。本物のブラウザで、Java・Tomcat・MySQL を動かして確かめる。
//   node toys/java-dojo/tools/serve.mjs 8000 &
//   node toys/java-ide/tools/e2e.mjs [java|threads|debug|editor|jdbc|terminal|web|storage|folder|agent|junit|split|shot|drive|recover|snapshot|cases|mask|tabs|quick|crypto|reset|coverage|gaps|stale|session|difference|today|clock|parallel|redeploy|spring|record|react|npm|maven|template|excel|trace|board|resave|range …]   （省略するとすべて。2つずつ並べて走らせる）
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const URL_ = process.env.IDE_URL ?? 'http://localhost:8000/toys/java-ide/';
const PASSWORD = 'pass$$w"ord';
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost' } : undefined;
const browser = await chromium.launch({ proxy });

async function open() {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 860 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL_);
  await page.waitForSelector('#f-password', { timeout: 20000 });
  await page.fill('#f-password', PASSWORD);
  await page.fill('#f-repeat', PASSWORD);
  await page.click('dialog .primary');
  await page.waitForFunction(() => window.ide.java.state === 'ready' && window.ide.mysql.state === 'running' && window.ide.prefs.get('dbPassword'), null, { timeout: 60000 });
  const t = {
    page, context, errors,
    write: (path, text) => page.evaluate(([p, x]) => window.ide.workspace.write(p, x), [path, text]),
    command: (name, file) => page.evaluate(async ([n, f]) => { if (f) { window.ide.openFile(f); await new Promise((r) => { setTimeout(r, 60); }); } window.ide.commands[n](); }, [name, file]),
    console: () => page.evaluate(() => document.querySelector('.console-page')?.innerText ?? ''),
    problems: () => page.innerText('[data-view=problems]'),
    text: () => page.evaluate(() => window.ide.workbench.active.text),
    breakpoint: (file, start) => page.evaluate(([f, s]) => { const e = window.ide.openFile(f); e.toggleBreakpointLine(e.text.split('\n').findIndex((l) => l.trim().startsWith(s)) + 1); }, [file, start]),
    async run(file) {
      // 前の実行と見分けられるように、いまのページに印を付けておく
      await page.evaluate(() => document.querySelector('.console-page')?.setAttribute('data-old', ''));
      await t.command('run', file);
      await page.waitForFunction(() => { const x = document.querySelector('.console-page'); return x && !x.hasAttribute('data-old') && x.innerText.startsWith('<終了>'); }, null, { timeout: 25000 }).catch(async () => { throw new Error('終わらない: ' + await t.console()); });
      await page.waitForTimeout(150);
      return t.console();
    },
    frame: () => page.frames().find((f) => f.url().includes('@http')),
    shows: (text) => page.waitForFunction((x) => document.querySelector('.browser iframe')?.contentDocument?.body?.innerText.includes(x), text, { timeout: 40000 }),
  };
  return t;
}

const main = (body, head = '') => `package t;\n\n${head}\npublic class T {\n\tpublic static void main(String[] args) throws Exception {\n${body}\n\t}\n}\n`;

/** フォルダーと連携し、AI の代わりに実行を頼めるようにする */
async function link(t) {
  const { page } = t;
  await page.evaluate(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('work', { create: true }); });
  await page.click('[data-command=claude]');
  await page.click('.claude .main');
  await page.click('dialog .primary');
  await page.waitForSelector('.linked[data-state=linked]');
  let n = 0;
  const ask = (args, { edit = null, nul = false } = {}) => page.evaluate(async ([a, id, zero, before]) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('work');
    const d = await root.getDirectoryHandle('.java-ide', { create: true });
    const [q, r] = [await d.getDirectoryHandle('requests', { create: true }), await d.getDirectoryHandle('results', { create: true })];
    if (before) { // 直前の編集も、実行に入る
      const parts = before[0].split('/');
      let x = root;
      for (const s of parts.slice(0, -1)) x = await x.getDirectoryHandle(s, { create: true });
      const w = await (await x.getFileHandle(parts.at(-1), { create: true })).createWritable();
      await w.write(before[1]);
      await w.close();
    }
    const w = await (await q.getFileHandle(id + '.req', { create: true })).createWritable();
    await w.write(zero ? a.join('\0') + '\0' : JSON.stringify({ args: a }));
    await w.close();
    const read = async (name) => (await (await r.getFileHandle(id + name)).getFile()).text();
    for (let i = 0; i < 600; i++) {
      const code = await read('.done').catch(() => '');
      if (code) return { code: Number(code), text: await read('.txt') };
      await new Promise((f) => { setTimeout(f, 100); });
    }
    throw new Error('返事がない: ' + a.join(' '));
  }, [args, String(++n).padStart(3, '0'), nul, edit]);
  const ok = async (args, want, code = 0, o) => { const r = await ask(args, o); assert.equal(r.code, code, `${args.join(' ')}: ${r.text}`); assert.match(r.text, want); return r.text; };
  return { ask, ok };
}

/** Spring Boot 4.0（JDBC）と JSTL。大きいのでリポジトリには入れず、Maven Central から 1 回だけ取って一時フォルダーに置く */
const SPRING = {
  'com/zaxxer': 'HikariCP:7.0.2',
  'commons-logging': 'commons-logging:1.3.5',
  'com/fasterxml/jackson/core': 'jackson-annotations:2.20',
  'tools/jackson/core': 'jackson-core:3.0.2 jackson-databind:3.0.2',
  'jakarta/annotation': 'jakarta.annotation-api:3.0.0',
  'org/jspecify': 'jspecify:1.0.0',
  'org/slf4j': 'jul-to-slf4j:2.0.17 slf4j-api:2.0.17',
  'org/apache/logging/log4j': 'log4j-api:2.25.2 log4j-to-slf4j:2.25.2',
  'ch/qos/logback': 'logback-classic:1.5.21 logback-core:1.5.21',
  'io/micrometer': 'micrometer-commons:1.16.0 micrometer-observation:1.16.0',
  'org/yaml': 'snakeyaml:2.5',
  'org/springframework': ['aop', 'beans', 'context', 'core', 'expression', 'jdbc', 'tx', 'web', 'webmvc'].map((x) => `spring-${x}:7.0.1`).join(' '),
  'org/springframework/boot': ['', '-autoconfigure', '-http-converter', '-jackson', '-jdbc', '-persistence', '-servlet', '-sql', '-transaction', '-webmvc'].map((x) => `spring-boot${x}:4.0.0`).join(' '),
  'org/glassfish/web': 'jakarta.servlet.jsp.jstl:3.0.1',
  'jakarta/servlet/jsp/jstl': 'jakarta.servlet.jsp.jstl-api:3.0.2',
};
async function springJars(context, want = () => true) {
  const { mkdir, readFile, writeFile, rename } = await import('node:fs/promises');
  const dir = `${(await import('node:os')).tmpdir()}/java-ide-e2e-jars`;
  await mkdir(dir, { recursive: true });
  return Promise.all(Object.entries(SPRING).flatMap(([group, list]) => list.split(' ').filter(want).map(async (x) => {
    const [name, version] = x.split(':');
    const file = `${name}-${version}.jar`;
    let data = await readFile(`${dir}/${file}`).catch(() => null);
    if (!data) {
      let r; // Maven Central は、あるのに 404 を返すことがあるので、だめなら Google の写しから取る
      for (const host of ['repo1.maven.org', 'maven-central.storage-download.googleapis.com']) {
        r = await context.request.get(`https://${host}/maven2/${group}/${name}/${version}/${file}`);
        if (r.ok()) break;
      }
      assert.ok(r.ok(), `${file}: HTTP ${r.status()}`);
      data = await r.body();
      await writeFile(`${dir}/${file}.part`, data);
      await rename(`${dir}/${file}.part`, `${dir}/${file}`);
    }
    return [file, data.toString('base64')];
  })));
}

const SCENARIOS = {
  async java(t) {
    assert.match(await t.run('HelloJava/src/intro/Hello.java'), /こんにちは！/);
    // 標準入力
    await t.command('run', 'HelloJava/src/intro/Greeting.java');
    await t.page.waitForSelector('.waiting .console-input');
    await t.page.keyboard.type('山田\n');
    await t.page.waitForTimeout(500);
    await t.page.keyboard.type('2\n');
    await t.page.waitForFunction(() => document.querySelector('.console-page').innerText.includes('2: こんにちは、山田さん'));
    // 例外の行番号・ファイル入出力・終わらないループの停止
    const f = 'HelloJava/src/t/T.java';
    await t.write(f, main('\t\tjava.nio.file.Files.writeString(java.nio.file.Path.of("out.txt"), "書いた");\n\t\tint[] a = new int[2];\n\t\ta[2] = 1;'));
    assert.match(await t.run(f), /ArrayIndexOutOfBoundsException: Index 2 out of bounds for length 2\s+at t\.T\.main\(T\.java:8\)/);
    await t.page.waitForFunction(() => window.ide.workspace.read('HelloJava/out.txt') === '書いた', null, { timeout: 5000 });
    await t.write(f, main('\t\tint i = 0;\n\t\twhile (true) { i++; }'));
    const run = t.run(f);
    await t.page.waitForTimeout(1500);
    await t.command('stop');
    await run;
  },

  async split(t) {
    const { page } = t;
    const [H, G, A] = ['HelloJava/src/intro/Hello.java', 'HelloJava/src/intro/Greeting.java', 'HelloJava/src/debug/Average.java'];
    /** グループごとのタブ。* は表示中 */
    const groups = () => page.evaluate(() => [...document.querySelectorAll('.stack.editors')].map((g) => [...g.querySelectorAll('.tab')].map((x) => x.querySelector(':scope > span:not([class])').innerText + (x.ariaSelected === 'true' ? '*' : '')).join(' ')));
    const box = (sel) => page.locator(sel).boundingBox();
    const tab = (path) => `[data-editor="file:${path}"]`;
    const drag = async (path, x, y) => {
      const b = await box(tab(path));
      await page.mouse.move(b.x + 20, b.y + 10);
      await page.mouse.down();
      await page.mouse.move(x - 10, y, { steps: 4 });
      await page.mouse.move(x, y, { steps: 2 });
      await page.mouse.up();
      await page.waitForTimeout(150);
    };
    await page.evaluate((list) => { for (const e of [...window.ide.workbench.editors]) window.ide.workbench.removeEditor(e); for (const f of list) window.ide.openFile(f); }, [H, G, A]);
    // 並べ替え
    let b = await box(tab(H));
    await drag(A, b.x + 3, b.y + 10);
    assert.deepEqual(await groups(), ['Average.java* Hello.java Greeting.java']);
    // 右端へ → 分割。文字としては落ちない
    const before = await t.text();
    const area = await box('.editor-area');
    await drag(A, area.x + area.width - 30, area.y + area.height / 2);
    assert.equal((await groups()).length, 2);
    assert.match((await groups())[1], /^Average\.java\*$/);
    assert.equal(await t.text(), before);
    assert.equal(await page.evaluate((f) => window.ide.openFile(f).dirty, A), false);
    // 両方が見えていて、押したほうが操作の対象になる
    assert.equal(await page.locator('.editor-layer > .editor:visible').count(), 2);
    const [l, r] = await page.evaluate(() => [...document.querySelectorAll('.editor-layer > .editor')].filter((e) => !e.hidden).map((e) => e.getBoundingClientRect()).sort((x, y) => x.left - y.left).map((x) => [x.left, x.right, x.width]));
    assert.ok(l[1] <= r[0] && l[2] > 150 && r[2] > 150, `${l} / ${r}`);
    await page.mouse.click(area.x + 150, area.y + area.height / 2);
    assert.notEqual(await page.evaluate(() => window.ide.workbench.active.path), A);
    await page.keyboard.type('zz');
    assert.match(await t.text(), /zz/);
    await page.keyboard.press('Control+z');
    // 仕切りを動かす
    const s = await box('.split > .splitter');
    await page.mouse.move(s.x + 2, s.y + 100);
    await page.mouse.down();
    await page.mouse.move(s.x + 82, s.y + 100, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(100);
    assert.ok(Math.abs((await box('.split > .splitter')).x - s.x - 80) < 4);
    // 下にも分割、キーでも分割
    b = await box('.stack.editors:last-child .body');
    await drag(G, b.x + b.width / 2, b.y + b.height - 10);
    assert.deepEqual(await groups(), ['Hello.java*', 'Average.java*', 'Greeting.java*']);
    assert.equal(await page.evaluate(() => document.querySelectorAll('.split[data-dir=row] > .split[data-dir=col] > .stack').length), 2);
    // 開き直しても同じ
    await t.command('save');
    await page.waitForTimeout(500);
    await page.reload();
    await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 20000 });
    assert.deepEqual(await groups(), ['Hello.java*', 'Average.java*', 'Greeting.java*']);
    assert.ok(Math.abs((await box('.split[data-dir=row] > .splitter')).x - s.x - 80) < 6);
    // 空になったグループは消える。別のグループの真ん中へ落とすと移る
    b = await box('.stack.editors .body >> nth=0');
    await drag(G, b.x + b.width / 2, b.y + b.height / 2);
    assert.deepEqual(await groups(), ['Hello.java Greeting.java*', 'Average.java*']);
    await page.evaluate((f) => { const w = window.ide.workbench; w.removeEditor(w.editors.find((e) => e.path === f)); }, A);
    assert.deepEqual(await groups(), ['Hello.java Greeting.java*']);
    await page.keyboard.press('Control+\\');
    assert.deepEqual(await groups(), ['Hello.java*', 'Greeting.java*']);
    // 1 つしかないグループは分けられない。まとめると 1 つに戻る
    await t.command('splitRight');
    assert.equal((await groups()).length, 2);
    // 内部ブラウザーは、動かしても読み込み直しにならない
    await t.page.waitForFunction(() => window.ide.java.state === 'ready', null, { timeout: 60000 });
    await t.command('run', 'WebSample/src/main/webapp/index.jsp');
    await t.page.waitForFunction(() => document.querySelector('.browser iframe')?.contentDocument?.querySelector('a'), null, { timeout: 40000 });
    await page.evaluate(() => { document.querySelector('.browser iframe').contentWindow.kept = 1; });
    await t.command('joinEditors');
    assert.equal((await groups()).length, 1);
    await t.command('splitRight');
    assert.equal((await groups()).length, 2);
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => document.querySelector('.browser iframe').contentWindow.kept), 1);
    // ブラウザーの中を押すと、そのグループが選ばれる
    await page.evaluate((f) => window.ide.openFile(f), H);
    assert.equal(await page.evaluate(() => window.ide.workbench.active.id), 'file:' + H);
    b = await box('.browser iframe');
    await page.mouse.click(b.x + b.width - 20, b.y + b.height - 20);
    await page.waitForFunction(() => window.ide.workbench.active.id === 'browser', null, { timeout: 3000 });
  },

  async shot(t) {
    const { page } = t;
    const W = 'WebSample/src/main/webapp/';
    await t.write(W + 'shot.css', ':root{--c:#246}body{margin:0;min-height:100vh;background:#eef url("dot.svg");color:var(--c)}header{position:sticky;top:0;background:#246;color:#fff;padding:12px}.hero{height:30vh;background:linear-gradient(90deg,#fc8,#f8c)}h2::before{content:"■";color:#c33}footer{position:fixed;bottom:0;right:0;background:#333;color:#fff}td{border:1px solid #999;padding:6px}a.n:link{color:#c33;background:#ff8}');
    await t.write(W + 'dot.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="3" fill="#99c"/></svg>');
    await t.write(W + 'shot.jsp', '<%@ page contentType="text/html; charset=UTF-8"%><!DOCTYPE html><html><head><title>t</title><link rel="stylesheet" href="shot.css"></head><body><header>書籍 & 検索&nbsp;<!-- a --></header><div class="hero"></div><h2>入力</h2><a href="/WebSample/a">リンク</a> <a class="n" href="b">別</a> <a>違う</a><input id="t" value="old"><input type="checkbox" id="c"><select id="s"><option>一<option>二</select><img src="dot.svg" width="60" height="60"><canvas id="k" width="90" height="50"></canvas><iframe src="hello" width="400" height="150"></iframe><table><% for (int i = 0; i < 40; i++) { %><tr><td>行 <%=i%></tr><% } %></table><footer>固定</footer></body></html>');
    await t.command('run', W + 'shot.jsp');
    await page.waitForFunction(() => document.querySelector('.browser iframe')?.contentDocument?.querySelector('iframe')?.contentDocument?.querySelector('input'), null, { timeout: 40000 });
    await page.evaluate(() => {
      const d = document.querySelector('.browser iframe').contentDocument;
      d.querySelector('#t').value = '新しい値';
      d.querySelector('#c').checked = true;
      d.querySelector('#s').selectedIndex = 1;
      d.querySelector('#k').getContext('2d').fillRect(5, 5, 70, 30);
    });
    await page.waitForTimeout(500);
    /** 本物の画面と違う画素の割合 */
    const differs = async (y) => {
      await page.evaluate((v) => document.querySelector('.browser iframe').contentWindow.scrollTo(0, v), y);
      await page.waitForTimeout(150);
      const real = (await page.locator('.browser iframe').screenshot()).toString('base64');
      return page.evaluate(async (b) => {
        const { capture } = await import('./js/screenshot.js');
        const s = await capture(document.querySelector('.browser iframe').contentWindow, { bar: false, scale: 1 });
        const pixels = async (blob) => { const i = await createImageBitmap(blob); const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height); };
        const [p, q] = [await pixels(s.blob), await pixels(await (await fetch('data:image/png;base64,' + b)).blob())];
        if (p.width !== q.width || p.height !== q.height) return `${p.width}×${p.height} / ${q.width}×${q.height}`;
        let n = 0;
        for (let i = 0; i < p.data.length; i += 4) if ([0, 1, 2].some((k) => Math.abs(p.data[i + k] - q.data[i + k]) > 24)) n++;
        return n / (p.width * p.height);
      }, real);
    };
    for (const y of [0, 330]) { const d = await differs(y); assert.ok(d < 0.002, `${y}: ${d}`); }

    // ボタンから。evidence に入る。それだけでは配備し直さない（セッションが切れないように）
    const log = await t.console();
    const shots = () => page.evaluate(() => [...window.ide.workspace.files.keys()].filter((p) => p.includes('/evidence/')));
    const size = (path) => page.evaluate(async (p) => { const i = await createImageBitmap(new Blob([window.ide.workspace.read(p)])); return [i.width, i.height]; }, path);
    await page.click('.browser [title=スクリーンショット]');
    await page.click('.menu >> text=ページ全体を保存');
    await page.waitForFunction(() => [...window.ide.workspace.files.keys()].some((p) => p.includes('/evidence/')));
    const [first] = await shots();
    assert.match(first, /^WebSample\/evidence\/\d{8}-\d{6}_shot-jsp\.png$/);
    assert.ok((await size(first))[1] > 1200);
    await page.waitForTimeout(1500);
    assert.equal(await t.console(), log);
    // コピー
    await t.context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.click('.browser [title=スクリーンショット]');
    await page.click('.menu >> text=見えている範囲をコピー');
    await page.waitForSelector('.toast:has-text("コピーしました")');
    assert.deepEqual(await page.evaluate(async () => (await navigator.clipboard.read())[0].types), ['image/png']);

    // AI から
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    // いま開いているページ。入力した値はそのまま
    await ok(['screenshot', '--visible', '-o', 'WebSample/evidence/IT-01.png'], /保存しました: WebSample\/evidence\/IT-01\.png（1280×836）[\s\S]*URL: http:\/\/localhost:8080\/WebSample\/shot\.jsp/);
    assert.equal(await page.evaluate(() => document.querySelector('.browser iframe').contentDocument.querySelector('#t').value), '新しい値');
    const bytes = await page.evaluate(async () => { let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('work'); for (const s of ['WebSample', 'evidence']) d = await d.getDirectoryHandle(s); return (await (await d.getFileHandle('IT-01.png')).getFile()).size; });
    assert.ok(bytes > 5000);
    await ok(['screenshot', '-o', 'WebSample/evidence/IT-01.png'], /もうあります/, 2);
    await ok(['screenshot', '/WebSample/hello', '--width', '800', '--no-bar', '--force', '-o', 'WebSample/evidence/IT-01.png'], /800×800[\s\S]*HTTP 200/);
    assert.deepEqual(await size('WebSample/evidence/IT-01.png'), [800, 800]);
    await ok(['screenshot', '/WebSample/none'], /evidence\/\d+-\d+_none\.png[\s\S]*HTTP 404/, 1);
    await ok(['screenshot', '-o', '../x.png'], /保存先は/, 2);
    await ok(['screenshot', '-o', 'WebSample/evidence/x.jpg'], /\.png/, 2);
    await ok(['screenshot', '/Nai/x'], /Web アプリがありません/, 2);
    assert.equal(await page.evaluate(() => document.querySelector('.browser iframe').style.width), '');
  },

  async drive(t) {
    const { page } = t;
    const W = 'WebSample/src/main/webapp/';
    const top = '<%@ page contentType="text/html; charset=UTF-8" import="java.util.*"%><% request.setCharacterEncoding("UTF-8"); List<String[]> books = (List<String[]>) application.getAttribute("books"); if (books == null) { books = new ArrayList<>(); books.add(new String[] {"吾輩は猫である", "880"}); books.add(new String[] {"鼻", "400"}); application.setAttribute("books", books); } %>';
    await t.write(W + 'list.jsp', top + `<!DOCTYPE html><title>一覧</title><h1>本棚</h1><% if (request.getParameter("done") != null) { %><p>登録しました</p><script>alert("ようこそ");</script><% } %>
      <table><tbody><% for (int i = 0; i < books.size(); i++) { %><tr><td><%=books.get(i)[0]%><td><%=books.get(i)[1]%>円<td><a href="form.jsp">編集</a><td><form action="save.jsp" method="post" onsubmit="return confirm('削除しますか？')"><input type="hidden" name="del" value="<%=i%>"><button>削除</button></form></tr><% } %></table>
      <ul><li><a href="err.jsp">編集ガイド</a> <a href="err.jsp">編集履歴</a> <span><a href="form.jsp">編集</a></span></ul><a href="form.jsp" target="_blank">追加</a> <button disabled>一括</button> <button onclick="fetch('part.jsp').then(r=>r.text()).then(s=>document.querySelector('#p').textContent=s)">取得</button><p id="p"></p><p style="display:none">秘密</p>
      <div style="position:relative;width:200px;height:40px"><button style="width:100%;height:100%">下</button><div id="cover" style="position:absolute;inset:0;background:#ccc">幕</div></div><button onclick="fetch('nai')">裏で404</button><div id="d">自作ボタン</div><script>document.querySelector('#d').addEventListener('click',()=>{document.querySelector('#p').textContent='押された '+prompt('名前は？','無名')});</script><a href="err.jsp">例外</a> <a href="csv.jsp">CSV</a>`);
    await t.write(W + 'form.jsp', `<%@ page contentType="text/html; charset=UTF-8"%><!DOCTYPE html><title>追加</title><form action="save.jsp" method="post"><table><tr><th>題名：<td><input name="title" required maxlength="10"></tr></table><label for="pr">値段 *</label><input id="pr" name="price" type="number"><br>著者: <input name="author" oninput="this.nextElementSibling.textContent=this.value.length+'文字'"><i></i><br>
      <label>分類 <select name="kind"><option value="a">小説<option value="b">詩集</select></label><label><input type="radio" name="st" value="1">読了</label><label><input type="radio" name="st" value="0">未読</label><input type="checkbox" name="c">確認した <input name="ro" value="x" readonly title="固定"><input type="file" name="f" title="添付"><button>登録</button></form>`);
    await t.write(W + 'save.jsp', top + '<% Thread.sleep(700); if (request.getParameter("del") != null) books.remove(Integer.parseInt(request.getParameter("del"))); else books.add(new String[] {request.getParameter("title") + "/" + request.getParameter("kind") + request.getParameter("st") + request.getParameter("c"), request.getParameter("price")}); response.sendRedirect("list.jsp" + (request.getParameter("del") == null ? "?done=1" : "")); %>');
    await t.write(W + 'part.jsp', '<%@ page contentType="text/plain; charset=UTF-8"%><% Thread.sleep(500); %>届いた');
    await t.write(W + 'err.jsp', '<% if (true) throw new IllegalStateException("だめ"); %>');
    await t.write(W + 'csv.jsp', '<%@ page contentType="text/csv; charset=UTF-8"%><% response.setHeader("Content-Disposition", "attachment; filename=a.csv"); %>a,b');
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);

    await ok(['click', '登録'], /先にページを開いて/, 2);
    await ok(['open', '/WebSample/list.jsp'], /HTTP 200/);
    const seen = await ok(['look'], /\[リンク\] 編集 ×3[\s\S]*\[ボタン\] 一括［無効］/);
    assert.doesNotMatch(seen, /秘密/);
    // 押す。新しいタブの指定でも続けられる
    await ok(['click', '追加'], /このタブで開きました[\s\S]*GET \/WebSample\/form\.jsp → 200[\s\S]*題名: 追加/);
    await ok(['look'], /\[入力\] 題名 \(title\) = 「」［必須・10 文字まで］[\s\S]*\[選択\] 分類 \(kind\) = 「小説」（小説 \/ 詩集）/);
    // 必須のまま送ると、ブラウザーに止められる
    await ok(['click', '登録'], /入力チェック: 入力「題名」: .+[\s\S]*form\.jsp/, 1);
    await ok(['fill', '題名', '注文の多い料理店と山猫', '値段', '500', '著者', '宮沢賢治', '分類', '詩集', '未読', 'on', '確認した', 'on', '添付', W + 'part.jsp'], /maxlength=10 なので、11 文字のうち 10 文字[\s\S]*4文字/);
    await ok(['expect', '--value', '題名', '注文の多い料理店と山', '--value', '分類', '詩集', '--value', '未読', 'on', '--value', '読了', 'off'], /4 件すべて/);
    await ok(['fill', '値段', '高い'], /入れられません.*数値だけ/, 1);
    await ok(['fill', '値段', '500'], /「500」/);
    await ok(['fill', '固定', 'y'], /読み取り専用/, 1);
    await ok(['fill', '分類', '漫画'], /選べるもの: 小説 \/ 詩集/, 1);
    // 遅い登録と、移った先の alert も待つ
    await ok(['click', '登録'], /alert が出ました: 「ようこそ」[\s\S]*POST \/WebSample\/save\.jsp → 302[\s\S]*GET \/WebSample\/list\.jsp\?done=1 → 200[\s\S]*注文の多い料理店と山\/b0on/);
    await ok(['expect', '登録しました', '--not', 'エラー', '--not', '秘密', '--url', 'done=1', '--title', '一覧', '--count', 'css=tbody tr', '3'], /○ 「登録しました」がある[\s\S]*6 件すべて/);
    await ok(['expect', '500円', '--in', '注文の多い料理店と山/b0on'], /1 件すべて/);
    await ok(['expect', '--timeout', '1', '400円', '999円', '--in', '鼻'], /○ 「400円」[\s\S]*× 「999円」[\s\S]*2 件のうち 1 件が違います/, 1);
    await ok(['screenshot', '-o', 'WebSample/evidence/IT-02.png'], /done=1/);
    // 同じ名前がいくつもあるとき
    await ok(['click', '削除'], /3 個あります[\s\S]*1\. ボタン「削除」.*吾輩は猫である/, 2);
    // 目印にした文字のほうに「編集」が入っていても、行の「編集」を押す
    await ok(['click', '編集', '--in', '編集ガイド'], /form\.jsp → 200/);
    await ok(['open', '/WebSample/list.jsp'], /HTTP 200/);
    await ok(['click', '削除', '--in', '鼻'], /confirm が出ました: 「削除しますか？」 → キャンセル/);
    await ok(['expect', '鼻'], /すべて/);
    await ok(['click', '削除', '--in', '鼻', '--accept'], /→ OK[\s\S]*save\.jsp → 302/);
    await ok(['expect', '--not', '鼻', '--count', 'css=tbody tr', '2'], /すべて/);
    // 裏の通信を待つ・見分けにくいボタン・押せないもの
    await ok(['click', '取得'], /part\.jsp → 200[\s\S]*届いた/);
    // 名前の一部だけで選んだら、そう伝える
    assert.doesNotMatch(await ok(['click', '取得'], /押しました/), /名前の一部/);
    await ok(['click', '取'], /押しました: ボタン「取得」\n注意: 「取」にちょうど合うものがない/);
    await ok(['click', '編集', '--nth', '3'], /list\.jsp|form\.jsp/);
    await ok(['open', '/WebSample/list.jsp'], /HTTP 200/);
    await ok(['click', '自作ボタン', '--answer', '太郎'], /→ 「太郎」[\s\S]*押された 太郎/);
    await ok(['click', '裏で404'], /nai → 404/);
    await ok(['click', '一括'], /無効/, 1);
    await ok(['click', '下'], /隠れていて押せません/, 1);
    await ok(['click', 'ないもの'], /見つかりません/, 1);
    await ok(['click', 'CSV'], /csv\.jsp → 200[\s\S]*一覧/);
    await ok(['click', '例外'], /err\.jsp → 500[\s\S]*IllegalStateException/, 1);
    // 操作が終われば、ダイアログは本物に戻る。IDE は止まっていない
    assert.equal(await page.evaluate(() => window.ideDialog), undefined);
    await ok(['open', '/WebSample/form.jsp'], /HTTP 200/);
    await ok(['fill', '題名', 'こころ', '--enter'], /Enter を押しました[\s\S]*save\.jsp → 302[\s\S]*こころ/);
  },

  async snapshot(t) {
    const { page } = t;
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    const file = (name) => page.evaluate(async (n) => window.ide.folder.readSnapshot(n), name);
    const sql = (text, want = /./, code = 0) => ok(['sql', '--db', 'sn', text], want, code);
    await ok(['db', 'list'], /保存したものはありません/);
    await ok(['db', 'save', 'x', '--db', 'nai'], /データベース nai はありません/, 2);
    await ok(['sql', `CREATE DATABASE sn CHARACTER SET utf8mb4; USE sn;
      CREATE TABLE book (id INT PRIMARY KEY AUTO_INCREMENT, title VARCHAR(100) COMMENT 'x AUTO_INCREMENT=99', price INT);
      INSERT INTO book (title, price) VALUES ('こころ', 480), ('a''b\\\\c;\\n改行 -- 😀', NULL), ('消す', 1); DELETE FROM book WHERE id = 3;
      CREATE TABLE \`odd\`\`名\` (a FLOAT, d DOUBLE, n DECIMAL(20,5), b VARBINARY(9), e BLOB, t BIT(12), j JSON, ts TIMESTAMP(3) NULL, dt DATETIME, y YEAR, tm TIME, k ENUM('あ','い'), g INT AS (y + 1) STORED, h INT INVISIBLE DEFAULT 7, p POINT, v VECTOR(2), l TEXT CHARACTER SET latin1);
      INSERT INTO \`odd\`\`名\` (a, d, n, b, e, t, j, ts, dt, y, tm, k, h, p, v, l) VALUES (1234567.8, 0.1, 12.5, 0x00FF27, '', b'101', '{"a": "\\\\"b"}', '2026-01-02 03:04:05.678', '2026-01-02 03:04:05', 2026, '-12:00:01', 'い', 8, 0x000000000101000000000000000000F03F0000000000000040, TO_VECTOR('[1.5,2]'), 'é');
      INSERT INTO \`odd\`\`名\` (a) VALUES (NULL);
      CREATE TABLE child (id INT PRIMARY KEY AUTO_INCREMENT, book_id INT, FOREIGN KEY (book_id) REFERENCES zparent (id)) `.replace('zparent', 'book') + `;
      INSERT INTO child (book_id) VALUES (2);
      CREATE TABLE zero (id INT PRIMARY KEY AUTO_INCREMENT); SET sql_mode='NO_AUTO_VALUE_ON_ZERO'; INSERT INTO zero VALUES (0);
      CREATE TABLE many (id INT PRIMARY KEY, s VARCHAR(200)); INSERT INTO many WITH RECURSIVE r AS (SELECT 1 n UNION ALL SELECT n + 1 FROM r WHERE n < 900) SELECT n, REPEAT('x', 199) FROM r; INSERT INTO many SELECT id + 900, s FROM many;
      CREATE VIEW b AS SELECT title FROM book; CREATE VIEW a AS SELECT * FROM b;
      DELIMITER ;;
      CREATE TRIGGER tr BEFORE INSERT ON book FOR EACH ROW BEGIN SET NEW.price = IFNULL(NEW.price, 100); END;;
      CREATE PROCEDURE pr() BEGIN SELECT 'x;y'; SELECT COUNT(*) FROM book; END;;
      DELIMITER ;`], /Query OK/);
    await ok(['db', 'save', 'start'], /book: 2 行（次の番号 4）[\s\S]*many: 1800 行\n[\s\S]*zero: 1 行（次の番号 1）/);
    await ok(['db', 'save', 'start'], /もう保存してあります/, 2);
    await ok(['db', 'save', 'before-restore'], /別の名前に/, 2);
    await ok(['db', 'save', '../x'], /使えない文字/, 2);
    const shown = await sql('SELECT *, h, HEX(b), HEX(p), HEX(v), a + 0e0 FROM `odd``名`; SELECT * FROM a; SHOW CREATE TABLE book');
    const strip = (s) => s.replace(/\(\d+\.\d+ sec\)/g, '');

    // 変えて、戻す。番号も戻り、あとから作った表は消える
    await sql("INSERT INTO book (title) VALUES ('追加'); UPDATE book SET price = 1; DELETE FROM `odd``名`; DROP VIEW a; DROP PROCEDURE pr; DROP TRIGGER tr; CREATE TABLE extra (n INT); ALTER TABLE child ADD c INT");
    await ok(['db', 'restore', 'start'], /sn を start の状態に戻しました\n[\s\S]*book: 2 行（次の番号 4）[\s\S]*db restore before-restore/);
    await ok(['db', 'save', 'again'], /保存しました/);
    assert.equal(await file('again'), await file('start'));
    assert.equal(strip(await sql('SELECT *, h, HEX(b), HEX(p), HEX(v), a + 0e0 FROM `odd``名`; SELECT * FROM a; SHOW CREATE TABLE book')), strip(shown));
    await sql("INSERT INTO book (title) VALUES ('番号'); SELECT id, price FROM book WHERE title = '番号'", /\| +4 \| +100 \|/);
    await sql('CALL pr()', /x;y/);
    // 取り消せる
    await ok(['db', 'restore', 'before-restore'], /extra: 0 行/);
    await sql("SELECT title FROM book WHERE id = 4", /追加/);

    // ほかの接続が使っていたら、何も変えずに理由を返す
    const before = await file('before-restore');
    await page.evaluate(async () => { const { MySQLClient } = await import('./js/mysql-client.js'); window.held = await MySQLClient.connect(window.ide.mysql, { user: 'root', password: window.ide.prefs.get('dbPassword'), database: 'sn' }); await window.held.query('START TRANSACTION'); await window.held.query('SELECT * FROM book'); });
    await ok(['db', 'restore', 'start'], /ほかの接続が表を使っています[\s\S]*復元する前の状態/, 1);
    await page.evaluate(() => window.held.query('COMMIT'));
    await sql('SELECT COUNT(*) FROM extra; SELECT title FROM book WHERE id = 4', /追加/);
    assert.notEqual(await file('before-restore'), before);
    // 途中で失敗したら、元に戻す
    await page.evaluate(async () => { const f = window.ide.folder; await f.writeSnapshot('broken', (await f.readSnapshot('start')).replace(/DROP TABLE IF EXISTS `many`;/, 'BROKEN;')); });
    await ok(['db', 'restore', 'broken'], /復元できませんでした[\s\S]*復元する前の状態のままです/, 1);
    await sql('SELECT COUNT(*) FROM extra; SELECT title FROM book WHERE id = 4', /追加/);
    // 接続は、使うデータベースを見失わない。データベースごと消えていても戻せる
    assert.equal(await page.evaluate(async () => (await window.held.query('SELECT DATABASE()'))[0].rows[0][0]), 'sn');
    await sql('DROP DATABASE sn');
    await ok(['db', 'restore', 'start'], /book: 2 行/);
    await ok(['db', 'list'], /start .*KB[\s\S]*again/);
    await ok(['db', 'restore', 'nai'], /保存されていません。あるもの: .*start/, 2);
  },

  async cases(t) {
    const { page } = t;
    const W = 'WebSample/src/main/webapp/';
    const top = `<%@ page contentType="text/html; charset=UTF-8" import="java.sql.*"%><% request.setCharacterEncoding("UTF-8"); Class.forName("com.mysql.cj.jdbc.Driver"); try (Connection c = DriverManager.getConnection("jdbc:mysql://localhost:3306/cs", "root", ${JSON.stringify(PASSWORD)}); Statement s = c.createStatement()) { %>`;
    await t.write(W + 'books.jsp', top + `<!DOCTYPE html><title>一覧</title><h1>本棚</h1><p><%= session.getAttribute("user") == null ? "ログインしていません" : session.getAttribute("user") + " さん" %></p><%= request.getParameter("done") != null ? "<p>追加しました</p>" : "" %>
      <table><tbody><% try (ResultSet r = s.executeQuery("SELECT * FROM book ORDER BY id")) { while (r.next()) { %><tr><td><%=r.getInt("id")%><td><%=r.getString("title")%><td><form action="save.jsp" method="post" onsubmit="return confirm('削除しますか？')"><input type="hidden" name="del" value="<%=r.getInt("id")%>"><button>削除</button></form></tr><% } } %></table>
      <form action="save.jsp" method="post"><label>題名 <input name="title" required></label><label>メモ <textarea name="memo"></textarea></label><button>追加</button></form><form action="login.jsp" method="post"><label>合言葉 <input type="password" name="pw"></label><button>ログイン</button></form><% } %>`);
    await t.write(W + 'login.jsp', '<% if ("himitsu".equals(request.getParameter("pw"))) session.setAttribute("user", "yamada"); response.sendRedirect("books.jsp"); %>');
    await t.write(W + 'save.jsp', top + `<% if (request.getParameter("del") != null) s.executeUpdate("DELETE FROM book WHERE id = " + request.getParameter("del")); else try (PreparedStatement p = c.prepareStatement("INSERT INTO book (title, memo) VALUES (?, ?)")) { p.setString(1, request.getParameter("title")); p.setString(2, request.getParameter("memo").replace("\\r", "")); p.executeUpdate(); } response.sendRedirect("books.jsp?done=1"); } %>`);
    await t.write(W + 'none.jsp', '<%@ page contentType="application/json; charset=UTF-8"%><% response.setStatus(404); %>{"error":"見つかりません"}');
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    const F = 'WebSample/test/IT1.scenario';
    const D = 'WebSample/evidence/IT1/';
    const run = (more, want, code, text) => ok(['scenario', F, ...more], want, code, text === undefined ? {} : { edit: [F, text] });
    const read = (name) => page.evaluate(async (path) => { let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('work'); const parts = path.split('/'); for (const x of parts.slice(0, -1)) d = await d.getDirectoryHandle(x); return (await (await d.getFileHandle(parts.at(-1))).getFile()).text(); }, D + name).catch(() => null);
    const files = () => page.evaluate((d) => window.ide.workspace.under(d).map((p) => p.slice(d.length)).sort(), D);

    // 間違いは、動かす前にまとめて知らせる
    await run([], /実行していません[\s\S]*2 行目: 知らない命令です: clik[\s\S]*3 行目: " が閉じて/, 2, 'case A-1\n  clik 追加\n  expect "x\n');
    await run([], /base は保存されていません/, 2, 'set --db cs --restore base\ncase A-1\n  open /WebSample/books.jsp\n');
    await ok(['sql', "CREATE DATABASE cs; USE cs; CREATE TABLE book (id INT PRIMARY KEY AUTO_INCREMENT, title VARCHAR(50), memo TEXT); INSERT INTO book (title) VALUES ('こころ'), ('鼻')"], /2 rows/);
    await ok(['db', 'save', 'base', '--db', 'cs'], /2 行（次の番号 3）/);
    // 始める前の状態は、ケースごとの復元で上書きされずに残る
    await ok(['sql', '--db', 'cs', "INSERT INTO book (title) VALUES ('始める前')"], /1 row/);

    const text = `# 本棚
set --db cs --table book --restore base
before
  open /WebSample/books.jsp
  expect ログインしていません
  fill 合言葉 himitsu
  click ログイン
  expect "yamada さん"

case ADD-1 追加できる
  fill 題名 "新しい 本" メモ "1 行目\\n2 行目"
  shot
  click 追加
  expect 追加しました "新しい 本"
  shot 追加後
  expect-db +1
  expect-sql "SELECT id, title, memo FROM book WHERE id > 2" 3 "新しい 本" "1 行目\\n2 行目"
case ADD-2 題名が空 --width 400
  click 追加 --blocked
  shot
  expect-db 0
case DEL-1 取り消し
  click 削除 --in 鼻 --has 削除しますか
  expect-db book 0
  click 削除 --in 鼻 --accept
  expect-db -1
case BAD-1 期待と違う
  fill 題名 x
  click 追加
  expect 登録しました --timeout 1
  shot
case BAD-2 押せない
  click ない
case API-1
  http GET /WebSample/none.jsp --status 404 --has 見つかりません
case API-2 番号の指定なし
  http GET /WebSample/none.jsp
`;
    const out = await run([], /7 件: OK 4、NG 2、実行できなかったもの 1/, 1, text);
    assert.match(out, /OK {4}ADD-1 追加できる（[\d.]+ 秒、画像 2、book \+1）/);
    assert.match(out, /NG {4}BAD-1[^\n]*book \+1）\n +\d+ 行目: expect 登録しました[\s\S]*× 「登録しました」/);
    assert.match(out, /ERROR BAD-2/);
    assert.match(out, /HTTP 404 でした（それが正しいなら --status 404）/);
    assert.match(out, /データベース cs は、始める前の状態に戻しました/);
    await ok(['sql', '--db', 'cs', 'SELECT COUNT(*) c FROM book'], /\| 3 \|/);
    const made = await files();
    for (const f of ['ADD-1_1.png', 'ADD-1_追加後.png', 'ADD-1_db_after.txt', 'ADD-1_db_before.txt', 'ADD-1_db_diff.txt', 'ADD-2_1.png', 'BAD-1_ng.png', 'BAD-2_error.png', 'API-1_http_1.txt', 'results.json']) assert.ok(made.includes(f), `${f}: ${made}`);
    assert.ok(!made.includes('BAD-1_1.png') && !made.includes('API-2_ng.png'));
    assert.match(await read('ADD-1_db_diff.txt'), /book: 追加 1、変更 0、削除 0\n\+ id=「3」、title=「新しい 本」/);
    assert.match(await read('ADD-1_db_after.txt'), /ADD-1　操作のあとの book テーブル\n取得日時: .*\nSQL: SELECT \* FROM `book` ORDER BY `id`[\s\S]*3 rows in set/);
    const json = await read('results.json');
    const all = JSON.parse(json);
    assert.deepEqual([all.scenario, all.total, all.ok, all.ng, all.error], [F, 7, 4, 2, 1]);
    assert.deepEqual(all.cases[2].db.changes.book.deleted, [{ id: '2', title: '鼻', memo: null }]);
    assert.doesNotMatch(json, /himitsu/);
    const width = await page.evaluate(async (p) => (await createImageBitmap(new Blob([window.ide.workspace.read(p)]))).width, D + 'ADD-2_1.png');
    assert.equal(width % 400, 0);

    // 前の証跡は、黙って上書きしない。一部だけの撮り直しは、ほかのケースを残す
    await run([], /前の証跡があります/, 2);
    await run(['--no-evidence', 'ADD-*'], /2 件: OK 2/, 0);
    assert.equal(await read('results.json'), json);
    await run(['--force', 'bad-1'], /1 件: OK 1/, 0, text.replace('expect 登録しました --timeout 1', 'expect 追加しました'));
    const now = JSON.parse(await read('results.json'));
    assert.deepEqual([now.total, now.ok, now.cases.map((c) => c.id).join()], [7, 5, 'ADD-1,ADD-2,DEL-1,BAD-1,BAD-2,API-1,API-2']);
    assert.ok((await files()).includes('BAD-1_1.png') && !(await files()).includes('BAD-1_ng.png'));
    await run(['ZZ'], /そのケースはありません/, 2);

    // 前提の状態を手順で作る。改行・空・JSON の中身を確かめる
    await t.write(W + 'view.jsp', top + '<!DOCTYPE html><title>表示</title><% try (ResultSet r = s.executeQuery("SELECT memo FROM book WHERE memo IS NOT NULL")) { while (r.next()) { %><p style="white-space:<%=request.getParameter("ws")%>"><%=r.getString(1)%></p><% } } } %>');
    await t.write(W + 'empty.jsp', '<% response.setStatus(204); %>');
    await t.write(W + 'json.jsp', '<%@ page contentType="application/json; charset=UTF-8"%>{ "b": [1, {"c": null}],\n "a": "x" }');
    await t.write('WebSample/test/new.sql', "DROP DATABASE IF EXISTS cn; CREATE DATABASE cn; USE cn; CREATE TABLE n (id INT PRIMARY KEY AUTO_INCREMENT, s VARCHAR(9)); INSERT INTO n (s) VALUES ('一');");
    const S = (body) => `set --db cs --table book --restore 追加後\nstate 追加後 --restore 二冊\n  open /WebSample/books.jsp\n  fill 題名 状態 メモ "1 行目\\n2 行目"\n  click 追加\n  expect 追加しました\nstate 二冊\n  sql "DELETE FROM book WHERE id > 2"\n  sql "ALTER TABLE book AUTO_INCREMENT = 3"\nstate 作る --db cn\n  sql -f WebSample/test/new.sql\nstate だめ --restore base\n  click ない\n${body}`;
    await run(['--no-evidence'], /自分自身に戻って/, 2, 'set --db cs\nstate a --restore b\n sql "SELECT 1"\nstate b --restore a\n sql "SELECT 1"\ncase X-1\n sql "SELECT 1"\n');
    const st = await run(['--no-evidence'], /10 件: OK 4、NG 4、実行できなかったもの 2/, 1, S(`case S-1 改行
  expect-sql "SELECT id, title FROM book WHERE id > 2" 3 状態
  open /WebSample/view.jsp?ws=pre-line --exact "1 行目\\n2 行目"
  expect --exact "1 行目\\n2 行目"
  expect "1 行目2 行目" --timeout 0.1
case S-2 改行がつぶれている
  open /WebSample/view.jsp?ws=normal
  expect "1 行目 2 行目"
  expect --exact "1 行目\\n2 行目" --timeout 0.2
case S-3
  http GET /WebSample/empty.jsp --status 204 --empty
  http GET /WebSample/json.jsp --json '{"a":"x","b":[1,{"c":null}]}'
case S-4
  http GET /WebSample/json.jsp --empty
case S-5
  http GET /WebSample/json.jsp --json '{"a":"y","b":[1,{"d":1}]}'
case S-6 できない前提 --restore だめ
  open /WebSample/books.jsp
case S-7 できない前提 --restore だめ
  open /WebSample/books.jsp
case S-8 ほかには影響しない --restore 二冊
  sql "INSERT INTO book (title) VALUES ('x')"
  expect-db +1
case S-9 --db cn --table n --restore 作る
  sql "INSERT INTO n (s) VALUES ('二')"
  expect-db n +1
case S-10 --restore 二冊
  open /WebSample/view.jsp
  expect --exact ない --timeout 0.1
`).replace('  expect "1 行目2 行目" --timeout 0.1\n', ''));
    assert.equal(st.match(/^準備 /gm).length, 3, st);
    assert.match(st, /改行か空白が違います。実際は "1 行目 2 行目"/);
    assert.match(st, /本文は空のはずが/);
    assert.match(st, /JSON の中身が違います: \.a: "y" のはずが "x"、\.b\[1\]\.d: ありません、\.b\[1\]\.c: 余分です/);
    assert.match(st, /S-7[\s\S]*前提の状態 だめ を作れていません/);
    assert.match(st, /cs は、始める前の状態に戻しました[\s\S]*cn は、始める前はなかった/);
    await ok(['sql', '--db', 'cs', 'SELECT title FROM book'], /始める前/);
  },

  async mask(t) {
    const { page } = t;
    const W = 'WebSample/src/main/webapp/';
    await t.write(W + 'echo.jsp', `<%@ page contentType="application/json; charset=UTF-8" import="java.sql.*"%><% request.setCharacterEncoding("UTF-8");
      String json = request.getContentType() != null && request.getContentType().contains("json") ? new String(request.getInputStream().readAllBytes(), "UTF-8") : null;
      if (json != null) { out.print(json); return; }
      Class.forName("com.mysql.cj.jdbc.Driver");
      try (Connection c = DriverManager.getConnection("jdbc:mysql://localhost:3306/mk", "root", ${JSON.stringify(PASSWORD)}); PreparedStatement p = c.prepareStatement("SELECT id FROM u WHERE hash = ?")) { p.setString(1, request.getParameter("password")); p.executeQuery(); }
      if (request.getParameter("boom") != null) throw new IllegalStateException("だめ: " + request.getParameter("password"));
      %>{"id": "<%=request.getParameter("id")%>", "password": "<%=String.valueOf(request.getParameter("password")).replace("\\"", "\\\\\\"")%>", "pin": "<%=request.getParameter("pin")%>", "n": 1}`);
    await t.write(W + 'form.jsp', '<%@ page contentType="text/html; charset=UTF-8"%><title>f</title><form><input type="hidden" name="_csrf" value="CANARY-csrf"><a href="<%=response.encodeURL("form.jsp")%>">次</a><label>ID <input name="id"></label><label>合言葉 <input type="password" name="pw"></label></form>');
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    await ok(['sql', "CREATE DATABASE mk; USE mk; CREATE TABLE u (id INT PRIMARY KEY, name VARCHAR(20), hash VARCHAR(40)); INSERT INTO u VALUES (1, 'a', 'CANARY-old')"], /1 row/);
    const F = 'WebSample/test/M.scenario';
    const E = '/WebSample/echo.jsp';
    const out = await ok(['scenario', F], /NG {4}M-6[\s\S]*11 件: OK 9、NG 2/, 1, { edit: [F, `set --db mk --table u --secret pin,会員番号 --hide-column u.hash
case M-1
  http POST ${E} -d "id=a&password=CANARY-x9&pin=CANARY-pin&n=1"
case M-2
  http POST ${E} -d "id=a&password=CANARY y\\"9 z&n=1" -H "Authorization: Bearer CANARY-auth"
case M-2b
  http POST ${E} -d '{"id": "a", "user": {"password": "CANARY \\\\" j", "accessTokens": ["CANARY-t1", {"a": "CANARY-t2"}]}, "token": null}' -H 'Cookie: a=CANARY-cookie' -H 'X-CSRF-Token: CANARY-x'
case M-3
  http GET /WebSample/form.jsp --has CANARY-csrf
case M-4
  http POST ${E} -d "id=admin&password=admin"
case M-5
  http POST ${E} -d "id=a&password=CANARY-x9" --has CANARY-x9 --json '{"id":"a","password":"CANARY-x9","pin":"null","n":1}'
case M-5b
  http POST ${E} -d "id=a&password=CANARY-x9" --json '{"id":"a","password":"CANARY-zz","pin":"null","n":1}'
case M-6
  http POST ${E} -d "id=a&boom=1&password=CANARY-x9"
case M-7
  sql "UPDATE u SET hash = 'CANARY-new' WHERE id = 1"
  expect-db ~1
case M-8
  open /WebSample/form.jsp
  fill ID admin 合言葉 admin
  look
case M-9
  open ${E}?id=a&password=CANARY-url
`] });
    const kept = await page.evaluate(() => window.ide.workspace.under('WebSample/evidence').filter((p) => !p.endsWith('.png')).map((p) => [p.split('/').pop(), window.ide.workspace.read(p)]));
    assert.ok(kept.length > 30);
    const leaks = [['返事', out], ...kept].flatMap(([n, x]) => x.split('\n').filter((l) => l.includes('CANARY')).map((l) => `${n}: ${l.slice(0, 300)}`));
    assert.deepEqual(leaks, []);
    const file = (name) => kept.find(([n]) => n === name)[1];
    assert.match(file('M-1_http_1.txt'), /id=a&password=＊＊＊&pin=＊＊＊&n=1[\s\S]*"id": "a", "password": "＊＊＊", "pin": "＊＊＊", "n": 1/);
    assert.match(file('M-2b_http_1.txt'), /"token": null/);
    assert.match(file('M-1_http_1.txt'), /set-cookie: JSESSIONID=＊＊＊;[^\n]*HttpOnly/i);
    assert.doesNotMatch(kept.map(([, x]) => x).join('\n'), /[0-9A-F]{32}/, 'セッション ID');
    assert.match(file('M-4_http_1.txt'), /id=admin&password=＊＊＊[\s\S]*"id": "admin", "password": "＊＊＊"/);
    assert.match(file('M-7_db_diff.txt'), /変更 1[\s\S]*hash 「＊＊＊」 → 「＊＊＊」/);
    const json = JSON.parse(file('results.json'));
    assert.deepEqual(json.cases.map((c) => [c.id, c.result]).filter(([, r]) => r !== 'OK').map(([i]) => i), ['M-5b', 'M-6']);
    assert.match(json.cases.find((c) => c.id === 'M-8').steps[2].output, /「admin」/);
  },

  async tabs(t) {
    const { page, context } = t;
    const app = async (p) => {
      await p.evaluate(([servlet]) => {
        const w = window.ide.workspace;
        w.write('WebSample/src/main/java/web/Count.java', servlet);
        w.write('WebSample/src/main/webapp/a.css', 'h1 { color: rgb(1, 2, 3); }');
      }, [`package web;
import java.io.IOException;
import jakarta.servlet.annotation.WebServlet;
import jakarta.servlet.http.*;
@WebServlet("/count")
public class Count extends HttpServlet {
	static int n;
	@Override protected void doGet(HttpServletRequest q, HttpServletResponse p) throws IOException {
		p.setContentType("text/html; charset=UTF-8");
		p.getWriter().print("<title>c</title><link rel=stylesheet href=/WebSample/a.css><h1>" + n + " 回 " + q.getSession().getAttribute("u") + "</h1><form method=post action=/WebSample/count><input name=u><button>送る</button></form><a href=/WebSample/count target=_blank>別</a><i></i><script>fetch('/WebSample/a.css').then((r) => r.text()).then((x) => { document.querySelector('i').textContent = x.length; });</script>");
	}
	@Override protected void doPost(HttpServletRequest q, HttpServletResponse p) throws IOException {
		n++;
		q.getSession().setAttribute("u", q.getParameter("u"));
		p.sendRedirect("/WebSample/count");
	}
}
`]);
      await p.evaluate(async () => { await (await import('./js/servers.js')).runOnServer('WebSample/src/main/webapp/index.jsp'); });
      await p.waitForFunction(() => window.ide.web.server && document.querySelector('.browser iframe')?.contentDocument?.title, null, { timeout: 40000 });
      await p.evaluate(async () => { const { toInner } = await import('./js/web.js'); document.querySelector('.browser iframe').contentWindow.location.href = toInner('http://localhost:8080/WebSample/count'); });
    };
    // 実行している間に別のタブを開いても、作業フォルダーは自分のもの。消えると、ワークスペースのファイルまで消えてしまう
    await t.write('HelloJava/src/Keep.java', 'import java.nio.file.*;\npublic class Keep {\n\tpublic static void main(String[] args) throws Exception {\n\t\tFiles.writeString(Path.of("keep.txt"), "A");\n\t\tSystem.out.println("書いた");\n\t\tSystem.in.read();\n\t\tSystem.out.println(Files.readString(Path.of("keep.txt")) + " を読んだ");\n\t}\n}\n');
    const hello = () => page.evaluate(() => window.ide.workspace.under('HelloJava').filter((p) => !p.endsWith('/')).sort());
    const had = await hello();
    await t.command('run', 'HelloJava/src/Keep.java');
    await page.waitForFunction(() => document.querySelector('.console-page')?.innerText.includes('書いた'), null, { timeout: 40000 });
    const B = await context.newPage();
    await B.goto(page.url());
    await B.waitForFunction(() => window.ide?.java.state === 'ready' && window.ide.mysql.state === 'running', null, { timeout: 60000 });
    await page.bringToFront();
    await page.click('.waiting .console-input');
    await page.keyboard.type('x\n');
    await page.waitForFunction(() => document.querySelector('.console-page')?.innerText.startsWith('<終了>'), null, { timeout: 20000 });
    assert.match(await t.console(), /A を読んだ/);
    await page.waitForFunction(() => window.ide.workspace.exists('HelloJava/keep.txt'), null, { timeout: 10000 });
    assert.deepEqual(await hello(), [...had, 'HelloJava/keep.txt'].sort());
    const h1 = (p, x) => p.waitForFunction((v) => document.querySelector('.browser iframe')?.contentDocument?.querySelector('h1')?.textContent === v, x, { timeout: 40000 }).catch(async () => { throw new Error(`「${x}」にならない: ${await p.evaluate(() => document.querySelector('.browser iframe')?.contentDocument?.body?.innerText)}`); });
    const send = (p, u) => p.evaluate((v) => { const d = document.querySelector('.browser iframe').contentDocument; d.querySelector('input').value = v; d.querySelector('button').click(); }, u);
    await app(page);
    await h1(page, '0 回 null');
    await app(B);
    await h1(B, '0 回 null');
    // T-1・T-2・T-5: A の POST は A だけで動く。絶対パスの CSS・fetch・転送も自分のもの
    await send(page, 'yamada');
    await h1(page, '1 回 yamada');
    await B.evaluate(() => document.querySelector('.browser iframe').contentWindow.location.reload());
    await B.waitForTimeout(1500);
    await h1(B, '0 回 null');
    await Promise.all([send(page, 'yamada'), send(B, 'sato')]);
    await h1(page, '2 回 yamada');
    await h1(B, '1 回 sato');
    for (const p of [page, B]) await p.waitForFunction(() => { const d = document.querySelector('.browser iframe').contentDocument; return d.querySelector('i')?.textContent === '27' && getComputedStyle(d.querySelector('h1')).color === 'rgb(1, 2, 3)'; });
    assert.equal(await page.inputValue('.browser input'), 'http://localhost:8080/WebSample/count');
    const [pop] = await Promise.all([context.waitForEvent('page'), page.evaluate(() => { document.querySelector('.browser iframe').contentDocument.querySelector('a').click(); })]);
    await pop.waitForFunction(() => document.querySelector('h1')?.textContent === '2 回 yamada');
    await pop.close();
    // T-6: 読み込み直しても同じ ID。複製は別の ID
    const id = (p) => p.evaluate(async () => (await import('./js/web.js')).PREFIX);
    const [a, b] = [await id(page), await id(B)];
    assert.notEqual(a, b);
    const [copy] = await Promise.all([context.waitForEvent('page'), page.evaluate(() => { window.open(location.href); })]);
    await copy.waitForFunction(() => window.ide?.java.state === 'ready', null, { timeout: 60000 });
    const copied = await id(copy);
    assert.notEqual(copied, a);
    await copy.close();
    // T-4: A を止めたら、A では開けない
    await page.evaluate(async () => { const m = await import('./js/servers.js'); await m.stopServer(); });
    const r = await page.evaluate(async () => { const { PREFIX } = await import('./js/web.js'); return (await fetch(PREFIX + '/WebSample/count')).status; });
    assert.equal(r, 503);
    await h1(B, '1 回 sato');
    await page.reload();
    await page.waitForFunction(() => window.ide?.java.state === 'ready', null, { timeout: 60000 });
    assert.equal(await id(page), a);
    // 閉じたタブの作業フォルダーは、次に始めたときに消える。開いているタブの分は残る
    const { left, mine } = await page.evaluate(async () => { const { java } = await import('./js/java.js'); return { left: await java.folders(), mine: (await import('./js/web.js')).PREFIX }; });
    const name = (p) => p.split('/').at(-2);
    assert.ok(mine === a && left.includes(name(b)) && !left.includes(name(copied)), JSON.stringify({ left, a, b, copied }));
  },

  async quick(t) {
    const { page } = t;
    const W = 'WebSample/src/main/webapp/';
    const jsp = (name, body) => t.write(W + name, `<%@ page contentType="text/html; charset=UTF-8"%><!DOCTYPE html><title>${name}</title>${body}`);
    await jsp('plain.jsp', '<h1>素の画面</h1><form><label>名前 <input name="n"></label><button>送る</button></form><a href="late.jsp">遅い画面へ</a>');
    await jsp('late.jsp', '<h1>遅い画面</h1><button type="button">読む</button><p id="o">まだ</p><label>候補 <input id="q"></label><ul></ul><script>document.querySelector("button").onclick = () => setTimeout(async () => { await fetch("plain.jsp"); o.textContent = "済み"; }, 200); q.oninput = () => setTimeout(() => { document.querySelector("ul").innerHTML = "<li style=\'background:rgb(255,0,0);height:100px\'>候補</li>"; }, 250); setTimeout(() => { document.querySelector("h1").textContent = "準備できた"; }, 200);</script>');
    await jsp('attr.jsp', '<form onsubmit="return confirm(\'よい？\')"><button>送る</button></form>');
    await jsp('anim.jsp', '<style>input:checked ~ div { background: rgb(255,0,0); } div { height: 300px; background: rgb(0,0,255); transition: background .25s; }</style><input type="checkbox" id="c"><label for="c">動かす</label><div></div>');
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    const F = 'WebSample/test/Q.scenario';
    await ok(['scenario', F], /5 件: OK 5/, 0, { edit: [F, `case W-1
  open /WebSample/late.jsp
  click 読む
  expect --not まだ --timeout 0.01
case W-2
  open /WebSample/late.jsp
  fill 候補 x
  shot --visible --no-bar
case W-3
  open /WebSample/plain.jsp
  click 送る
  fill 名前 a
  click 送る
case W-4
  open /WebSample/plain.jsp
  click 遅い画面へ
  expect 準備できた --timeout 0.01
case W-5
  open /WebSample/anim.jsp
  click 動かす
  shot --visible --no-bar
`] });
    const D = 'WebSample/evidence/Q/';
    const json = JSON.parse(await page.evaluate((p) => window.ide.workspace.read(p), D + 'results.json'));
    const at = (id) => json.cases.find((c) => c.id === id);
    const red = (name) => page.evaluate(async (p) => { const b = await createImageBitmap(new Blob([window.ide.workspace.read(p)])); const c = new OffscreenCanvas(b.width, b.height).getContext('2d'); c.drawImage(b, 0, 0); const d = c.getImageData(0, 0, b.width, b.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] === 255 && !d[i + 1] && !d[i + 2]) n++; return n / (d.length / 4); }, D + name);
    assert.ok(await red('W-2_1.png') > 0.05, '候補が写っていない');
    assert.ok(await red('W-5_1.png') > 0.2, '動き終わりが写っていない');
    assert.ok(Math.min(...at('W-3').steps.slice(1).map((s) => s.seconds)) <= 0.2, JSON.stringify(at('W-3').steps.map((s) => s.seconds)));
    assert.ok('restore' in at('W-3').times && 'fresh' in at('W-3').times && 'dbRead' in at('W-3').times);
    await ok(['open', '/WebSample/attr.jsp'], /200/);
    assert.equal(await page.evaluate(async () => (await import('./js/page.js')).lively(document.querySelector('.browser iframe').contentDocument)), true);
    await ok(['open', '/WebSample/plain.jsp'], /200/);
    assert.equal(await page.evaluate(async () => (await import('./js/page.js')).lively(document.querySelector('.browser iframe').contentDocument)), false);
    // confirm の答えも、これまでどおり
    await ok(['open', '/WebSample/attr.jsp'], /200/);
    await ok(['click', '送る'], /confirm が出ました: 「よい？」 → キャンセル/);
  },

  async crypto(t) {
    // ブラウザーの暗号機能で計算しても、JDK と同じ結果になる
    await t.write('HelloJava/src/Pb.java', `import java.util.*;
import javax.crypto.*;
import javax.crypto.spec.*;
public class Pb {
	static byte[] make(SecretKeyFactory f, String p, byte[] s, int n, int bits) throws Exception { return f.generateSecret(new PBEKeySpec(p.toCharArray(), s, n, bits)).getEncoded(); }
	public static void main(String[] args) throws Exception {
		int bad = 0;
		for (String a : List.of("PBKDF2WithHmacSHA1", "PBKDF2WithHmacSHA256", "PBKDF2WithHmacSHA384", "PBKDF2WithHmacSHA512"))
			for (String p : List.of("pass word", "パスワード𠮷", "", "x".repeat(200)))
				for (int bits : new int[] {128, 256, 776}) {
					byte[] salt = {1, -2, 3, 127, -128, 0, 7, 8};
					if (!Arrays.equals(make(SecretKeyFactory.getInstance(a), p, salt, 3, bits), make(SecretKeyFactory.getInstance(a, "SunJCE"), p, salt, 3, bits))) { bad++; System.out.println(a + " " + p + " " + bits); }
				}
		System.out.println("違い " + bad);
		System.out.println(HexFormat.of().formatHex(make(SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256"), "password", "salt".getBytes(), 4096, 256)));
		long t = System.currentTimeMillis();
		make(SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256"), "a", new byte[16], 600000, 256);
		System.out.println(System.currentTimeMillis() - t < 5000 ? "速い" : "遅い " + (System.currentTimeMillis() - t));
		SecretKeyFactory f = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
		SecretKey k = f.generateSecret(new PBEKeySpec("ab".toCharArray(), new byte[8], 5, 128));
		System.out.println(k.getAlgorithm() + " " + k.getFormat() + " " + ((PBEKeySpec) f.getKeySpec(k, PBEKeySpec.class)).getIterationCount() + " " + new SecretKeySpec(k.getEncoded(), "AES").getEncoded().length);
		try { f.generateSecret(new PBEKeySpec("ab".toCharArray())); } catch (java.security.spec.InvalidKeySpecException e) { System.out.println("例外 " + e.getMessage()); }
	}
}
`);
    assert.match(await t.run('HelloJava/src/Pb.java'), /違い 0\nc5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a\n速い\nPBKDF2WithHmacSHA256 RAW 5 16\n例外 Salt not found/);
  },

  async reset(t) {
    const r = await t.page.evaluate(async () => {
      const { dump, load, reset } = await import('./js/snapshot.js');
      const { MySQLClient } = await import('./js/mysql-client.js');
      const c = await MySQLClient.connect(window.ide.mysql, { user: window.ide.prefs.get('dbUser'), password: window.ide.prefs.get('dbPassword'), database: '' });
      const sent = [];
      const q = async (sql) => { sent.push(sql); return (await c.query(sql)).at(-1); };
      const all = async (text) => { for (const x of text.split(';').filter((y) => y.trim())) await q(x); };
      const base = `CREATE DATABASE rs; USE rs; CREATE TABLE a (id INT PRIMARY KEY AUTO_INCREMENT, s VARCHAR(20) UNIQUE, b BLOB, at TIMESTAMP NULL, x INT AS (LENGTH(s))); CREATE TABLE c (id INT PRIMARY KEY AUTO_INCREMENT, a INT, FOREIGN KEY (a) REFERENCES a (id) ON DELETE CASCADE); CREATE TABLE n (v FLOAT, j JSON); CREATE TABLE z (id INT PRIMARY KEY AUTO_INCREMENT);
        INSERT INTO a (id, s, b, at) VALUES (0, 'い''\\n', x'00ff', '2026-01-02 03:04:05'), (5, NULL, '', NULL); INSERT INTO c (a) VALUES (1), (5); INSERT INTO n VALUES (0.1, '{"a": [1]}'), (NULL, NULL); CREATE VIEW w AS SELECT * FROM a`;
      await all(base);
      const text = (await dump(q, 'rs')).text;
      await load(q, 'rs', text);
      const want = await dump(q, 'rs');
      const out = [];
      for (const [name, sql, quick] of [
        ['何もしない', 'DO 0', true], ['追加・変更・削除', "INSERT INTO c (a) VALUES (5); UPDATE a SET s = 'ろ' WHERE id = 1; DELETE FROM a WHERE id = 5; DELETE FROM n", true],
        ['番号だけ進む', "INSERT INTO z VALUES (); DELETE FROM z; INSERT IGNORE INTO a (s) VALUES ('い''\\n')", true], ['空にする', 'SET foreign_key_checks = 0; TRUNCATE a; TRUNCATE c; TRUNCATE n', true],
        ['列を足す', 'ALTER TABLE n ADD COLUMN k INT', false], ['表を足す', 'CREATE TABLE extra (i INT)', false], ['表を消す', 'DROP TABLE z', false], ['ビューを変える', 'CREATE OR REPLACE VIEW w AS SELECT 1 AS one', false], ['トリガー', 'CREATE TRIGGER tr BEFORE INSERT ON z FOR EACH ROW SET @x = 1', false],
      ]) {
        await q('USE rs');
        await q('SET foreign_key_checks = 1');
        await all(sql);
        sent.length = 0;
        const made = await reset(q, 'rs', want, await dump(q, 'rs'));
        const ddl = sent.some((x) => /^(DROP|CREATE)/.test(x));
        if (Boolean(made) !== quick || ddl) out.push(`${name}: ${made ? '速い' : '戻せない'}${ddl ? ' 作り直した' : ''}`);
        if (!made) await load(q, 'rs', text);
        if ((await dump(q, 'rs')).text !== want.text) out.push(`${name}: 元と違う`);
      }
      c.close();
      return out;
    });
    assert.deepEqual(r, []);
  },

  async coverage(t) {
    const { page } = t;
    const { ask, ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    // いろいろな書き方で、付けても付けなくても同じに動き、通った行だけが記録される。// の後ろが期待（n: 通らない、p: 一部、a: いつも成り立つ if）
    const C = 'HelloJava/src/cv/Cv.java';
    const code = `package cv;
import java.util.*;
import java.util.function.*;
public class Cv {
	enum K { A, B, C }
	static final int BASE;
	static { int x = 1; BASE = x + 1; }
	int field = 3;
	{ field++; }
	Cv() { super(); field += BASE; }
	static int arrow(K k) {
		switch (k) {
			case A -> System.out.println("A");
			case B -> System.out.println("B"); // n
			default -> throw new IllegalStateException("C"); // n
		}
		return switch (k) {
			case A -> 1;
			case B -> 2; // n
			case C -> { int q = 3; yield q; } // n
		};
	}
	static String old(int n) {
		String s;
		switch (n) {
			case 1:
				s = "一";
				break;
			case 2: // -
				s = "二"; // n
				break; // n
			default: s = "他"; // n
		}
		return s;
	}
	static int early(int n) {
		if (n < 0) return -1; // p
		if (n > 0) // a
			n++;
		if (n == 2) { n = 5; } else { n = 6; } // p
		for (int i = 0; i < 2; i++) if (i == 1) if (n == 5) n += 10; else n = 0; // p
		return n;
	}
	static int late(Object o) { // -
		if (o instanceof String s && !s.isEmpty()) return s.length(); // n
		return 0; // n
	}
	public static void main(String[] args) {
		System.out.println(new Cv().field + " " + arrow(K.A) + " " + old(1) + " " + early(1));
		Supplier<Integer> f = () -> {
			return 7;
		};
		Runnable never = () -> {
			System.out.println("never"); // n
		};
		outer:
		while (true) {
			for (String x : List.of("a", "b")) {
				if (x.equals("b")) break outer;
			}
		}
		try {
			Integer.parseInt("x");
			System.out.println("ここには来ない"); // n
		} catch (NumberFormatException e) {
			System.out.println("例外 " + f.get());
		} finally {
			System.out.println("最後");
		}
	}
}
`;
    await t.write(C, code);
    const plain = await ok(['run', C], /6 1 一 15\n例外 7\n最後/);
    const r = await ok(['run', '--coverage', C], /===== カバレッジ: run HelloJava\/src\/cv\/Cv\.java =====\n全体 \d+%/);
    assert.ok(r.startsWith(plain.trimEnd()), r);
    const lines = await page.evaluate(async (p) => { const c = await import('./js/coverage.js'); return [...c.last.files.find((f) => f.path === p).lines].map(([n, x]) => [n, !x.hit ? 'n' : x.miss ? 'p' : x.never ? 'a' : '']); }, C);
    const got = new Map(lines);
    code.split('\n').forEach((l, i) => { const want = /\/\/ (n|p|a|-)$/.exec(l)?.[1] ?? ''; if (want === '-') assert.ok(!got.has(i + 1), l); else assert.equal(got.get(i + 1) ?? '', want, `${i + 1}: ${l}`); });
    for (const n of [7, 9, 10, 13, 18, 50, 57]) assert.equal(got.get(n), '', `${n} 行目が数えられていない`);
    assert.match(r, /if \(n > 0\) \/\/ a　← この if は、いつも成り立っていた/);

    // エディターの色。書き換えた行は消える
    await page.evaluate((p) => { window.ide.openFile(p).reveal(38); }, C);
    await page.waitForSelector('.cm-cover-none');
    assert.ok(await page.locator('.cm-cover-full').count() > 3 && await page.locator('.cm-cover-part').count() > 0);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await ok(['coverage', 'Cv.java'], /never/);
    await ok(['coverage', 'Nai.java'], /最後の記録にありません/, 2);
    await ok(['coverage', 'clear'], /消しました/);
    assert.equal(await page.locator('.cm-cover-full').count(), 0);
    await ok(['coverage'], /記録がありません/, 2);
    await ok(['debug', 'test', '--coverage'], /一緒には使えません/, 2);

    // JUnit。テストのソースは数えない
    const j = (await ask(['test', '--coverage', 'JUnitSample'])).text;
    assert.match(j, /===== カバレッジ: test JUnitSample =====\n全体 \d+%/);
    assert.doesNotMatch(j.split('===== カバレッジ')[1], /PriceTest\.java（/);

    // scenario。サーブレットの初期化から記録し、証跡に残る。次の配備で、ふつうに戻る
    await t.write('WebSample/src/main/java/cv/S.java', `package cv;
import java.io.IOException;
import jakarta.servlet.annotation.WebServlet;
import jakarta.servlet.http.*;
@WebServlet("/cv")
public class S extends HttpServlet {
	@Override public void init() { getServletContext().setAttribute("a", 1); }
	@Override protected void doGet(HttpServletRequest q, HttpServletResponse p) throws IOException {
		p.setContentType("text/plain; charset=UTF-8");
		if (q.getParameter("x") != null) {
			p.getWriter().print("あり");
			return;
		}
		p.getWriter().print("なし");
	}
}
`);
    await t.write('WebSample/src/main/java/cv/Bad.java', 'package cv;\nclass Bad { int f() { return "x"; } }\n');
    await ok(['http', '/WebSample/cv'], /なし/);
    const F = 'WebSample/test/C.scenario';
    const s = await ok(['scenario', F, '--coverage', '--force'], /2 件: OK 2/, 0, { edit: [F, 'case C-1\n  http GET /WebSample/cv --has なし\ncase C-2\n  open /WebSample/cv\n'] });
    assert.match(s, /S\.java（\d+ \/ \d+）　通っていない行: 11-12/);
    assert.match(s, /記録できなかったファイル[^\n]*Bad\.java/);
    assert.match(s, /全部の行: WebSample\/evidence\/C\/coverage\.txt/);
    assert.match(await page.evaluate(() => window.ide.workspace.read('WebSample/evidence/C/coverage.txt')), /scenario WebSample\/test\/C\.scenario\n実行日時[\s\S]*11\| p\.getWriter\(\)\.print\("あり"\);/);
    await ok(['http', '/WebSample/cv?x=1'], /あり/);
    const again = await ok(['scenario', F, '--coverage', '--no-evidence', 'C-1'], /1 件: OK 1/);
    assert.match(again, /通っていない行: 11-12/, '前の要求が混ざった');
  },

  /** http で使うログインを選ぶ（http --session） */
  async session(t) {
    const { page } = t;
    const W = 'WebSample/src/main/webapp/';
    await t.write(W + 'in.jsp', '<%@ page contentType="text/html; charset=UTF-8"%><% if (request.getParameter("u") != null) session.setAttribute("u", request.getParameter("u")); if (request.getParameter("out") != null) { session.invalidate(); out.print("出ました"); return; } if (session.getAttribute("u") == null) { response.sendRedirect("login.html"); return; } %><!DOCTYPE html><title>in</title><p><%=session.getAttribute("u")%> さん</p>');
    await t.write(W + 'login.html', '<!DOCTYPE html><title>login</title><p>login</p>');
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    const P = '/WebSample/in.jsp';
    await ok(['http', P, '--session', 'browser'], /画面でログインしていません/, 2);
    await ok(['http', P, '--session', 'だ め'], /--session/, 2);
    await ok(['open', P + '?u=yamada'], /yamada さん/);
    await ok(['http', P, '--session', 'browser'], /HTTP 200[\s\S]*yamada さん/);
    await ok(['http', P], /HTTP 302/);
    await ok(['http', P + '?u=sato', '--session', 'a'], /sato さん/);
    await ok(['http', P + '?u=suzuki', '--session', 'b'], /suzuki さん/);
    await ok(['http', P, '--session', 'a'], /sato さん/);
    await ok(['http', P, '--session', 'b'], /suzuki さん/);
    await ok(['http', P], /HTTP 302/);
    await ok(['open', P], /yamada さん/);
    const F = 'WebSample/test/H.scenario';
    await ok(['scenario', F], /3 件: OK 3/, 0, { edit: [F, `case H-1
  open ${P}?u=yamada
  http GET ${P} --session browser --status 200 --has "yamada さん"
  http GET ${P}?u=sato --session a --has "sato さん"
case H-2
  http GET ${P} --session a --status 302
  http GET ${P} --status 302
case H-3
  open ${P}?u=yamada
  http GET ${P}?out=1 --session browser --has 出ました
  open ${P} --has login
`] });
    const kept = await page.evaluate(() => ['results.json', 'H-1_http_1.txt', 'H-1_http_2.txt'].map((f) => window.ide.workspace.read('WebSample/evidence/H/' + f)).join('\n'));
    assert.match(kept, /--session browser/);
    assert.match(kept, /JSESSIONID=＊＊＊/i);
    assert.doesNotMatch(kept, /JSESSIONID=[0-9A-F]{8}/i);
  },

  /** テスト用の日付（scenario の --today） */
  async today(t) {
    const { page } = t;
    const S = 'WebSample/src/main/java/td/';
    const W = 'WebSample/src/main/webapp/';
    await t.write(S + 'All.java', `package td;
import static java.time.LocalTime.now;
import java.io.*;
import java.time.*;
import java.util.*;
import java.util.function.*;
import java.util.stream.*;
import jakarta.servlet.annotation.WebServlet;
import jakarta.servlet.http.*;
@WebServlet("/all")
public class All extends HttpServlet {
	static final ZoneId Z = ZoneId.of("Asia/Tokyo");
	static final Clock CLOCK = Clock.systemDefaultZone();
	static String day(Instant i) { return i.atZone(Z).toLocalDate().toString(); }
	static String day(Calendar c) { return day(c.toInstant()); }
	@Override protected void doGet(HttpServletRequest q, HttpServletResponse p) throws IOException {
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("01", LocalDate.now());
		m.put("02", LocalDate.now(Z));
		m.put("03", LocalDateTime.now().toLocalDate());
		m.put("04", ZonedDateTime.now(Z).toLocalDate());
		m.put("05", OffsetDateTime.now().toLocalDate());
		m.put("06", day(Instant.now()));
		m.put("07", Year.now() + "-" + YearMonth.now().toString().substring(5) + "-" + MonthDay.now().toString().substring(5));
		m.put("08", day(Instant.ofEpochMilli(System.currentTimeMillis())));
		m.put("09", day(Calendar.getInstance()));
		m.put("10", day(Calendar.getInstance(TimeZone.getTimeZone(Z), Locale.JAPAN)));
		m.put("11", LocalDate.now(Clock.systemDefaultZone()));
		m.put("12", LocalDate.now(CLOCK));
		m.put("13", day(new Date().toInstant()));
		m.put("14", day(new java.util.Date().toInstant()));
		m.put("15", day(new GregorianCalendar()));
		m.put("16", java.time.LocalDate.now());
		Supplier<LocalDate> a = LocalDate::now;
		m.put("17", a.get());
		Supplier<Date> b = Date::new;
		m.put("18", day(b.get().toInstant()));
		m.put("19", Stream.generate(LocalDate::now).limit(1).findFirst().get());
		m.put("20", new java.sql.Date(new Date().getTime()));
		m.put("21", new SimpleDate().text());
		LongFunction<Date> c = Date::new;
		boolean kept = day(c.apply(0).toInstant()).equals("1970-01-01") && LocalDate.now(Clock.fixed(Instant.EPOCH, Z)).toString().equals("1970-01-01") && new Date(0).getTime() == 0;
		p.setContentType("text/plain; charset=UTF-8");
		p.getWriter().println(m.size() + "個 " + new TreeSet<>(m.values().stream().map(String::valueOf).toList()) + " そのまま=" + kept + " 時刻=" + now().withNano(0));
	}
	static class SimpleDate { String text() { return new java.text.SimpleDateFormat("yyyy-MM-dd").format(new Date()); } }
}
`);
    // 自分で作った LocalDate。import java.time.* より、同じパッケージのものが勝つ
    await t.write('WebSample/src/main/java/own/LocalDate.java', 'package own;\npublic class LocalDate { public static String now() { return "自作"; } }\n');
    await t.write('WebSample/src/main/java/own/Own.java', `package own;
import java.io.*;
import java.time.*;
import jakarta.servlet.annotation.WebServlet;
import jakarta.servlet.http.*;
@WebServlet("/own")
public class Own extends HttpServlet {
	@Override protected void doGet(HttpServletRequest q, HttpServletResponse p) throws IOException { p.setContentType("text/plain; charset=UTF-8"); p.getWriter().println(LocalDate.now() + " " + LocalDateTime.now().toLocalDate()); }
}
`);
    await t.write(S + 'Boot.java', `package td;
import java.time.LocalDate;
import jakarta.servlet.*;
import jakarta.servlet.annotation.WebListener;
@WebListener
public class Boot implements ServletContextListener {
	@Override public void contextInitialized(ServletContextEvent e) { e.getServletContext().setAttribute("boot", LocalDate.now()); }
}
`);
    await t.write(W + 'day.jsp', '<%@ page contentType="text/html; charset=UTF-8" import="java.util.*,java.text.*"%><!DOCTYPE html><title>day</title><% if (request.getParameter("in") != null) session.setAttribute("u", "yamada"); %><p>jsp=<%=new SimpleDateFormat("yyyy-MM-dd").format(new Date())%></p><p>boot=<%=application.getAttribute("boot")%></p><p>u=<%=session.getAttribute("u")%></p>');
    const { ok, ask } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    const real = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    const F = 'WebSample/test/T.scenario';
    const run = (want, text, code = 0, more = ['--force']) => ok(['scenario', F, ...more], want, code, { edit: [F, text] });

    await ok(['http', '/WebSample/all'], new RegExp(`21個 \\[${real()}\\] そのまま=true`)); // D-3
    for (const bad of ['2027-02-30', '2027/01/12', '"2027-01-12 24:00"']) await run(/2 行目: --today は/, `set --db x\ncase A --today ${bad}\n  open /WebSample/day.jsp\n`, 2);

    for (const far of ['1970-12-31', '2038-01-01']) await run(/1971 年から 2037 年まで/, `case A --today ${far}
  open /WebSample/day.jsp
`, 2);

    const out = await run(/6 件: OK 6/, `set --today 2027-01-12
case D-1
  http GET /WebSample/all --has "21個 [2027-01-12] そのまま=true"
  open /WebSample/day.jsp?in=1 --has "jsp=2027-01-12 boot=2027-01-12 u=yamada"
  open /WebSample/day.jsp --has u=yamada
case D-2 --today 2027-01-13
  open /WebSample/day.jsp --has "jsp=2027-01-13 boot=2027-01-13 u=null"
  http GET /WebSample/all --has "21個 [2027-01-13] そのまま=true"
case D-3 --today "2027-01-12 23:59:58"
  http GET /WebSample/all --has "[2027-01-12]" --has 時刻=23:59:5
  wait 3
  http GET /WebSample/all --has "[2027-01-13]" --has 時刻=00:00:0
case D-4 --today 2037-06-01
  open /WebSample/day.jsp?in=1 --has jsp=2037-06-01
  open /WebSample/day.jsp --has u=yamada
case D-5
  http GET /WebSample/own --has "自作 2027-01-12"
case D-6 --today 1999-12-31
  open /WebSample/day.jsp --has "jsp=1999-12-31 boot=1999-12-31"
`);
    if (process.env.SHOW) console.log(out);
    const [json, http] = await page.evaluate(() => ['results.json', 'D-2_http_1.txt'].map((f) => window.ide.workspace.read('WebSample/evidence/T/' + f)));
    assert.deepEqual(JSON.parse(json).cases.map((c) => c.today).slice(0, 3), ['2027-01-12', '2027-01-13', '2027-01-12 23:59:58']);
    assert.ok(JSON.parse(json).cases.every((c) => Math.abs(new Date(c.started) - Date.now()) < 120000));
    const [y, m, d] = real().split('-').map(Number);
    assert.match(http, new RegExp(`実行日時: ${y}/${m}/${d} [^\\n]*\\nテスト用の日付: 2027-01-13\\n`));
    // 終わったら、起動時に覚えた日付も戻る
    await ok(['http', '/WebSample/day.jsp'], new RegExp(`jsp=${real()}[^]*boot=${real()}`));

    // 指定のないケース、state の日付、失敗したあと
    await ok(['sql', 'CREATE DATABASE td; USE td; CREATE TABLE a (d VARCHAR(20)); CREATE TABLE b (n INT, at DATETIME DEFAULT CURRENT_TIMESTAMP)'], /OK|row/i);
    await t.write(W + 'put.jsp', `<%@ page import="java.sql.*"%><% Class.forName("com.mysql.cj.jdbc.Driver"); try (Connection c = DriverManager.getConnection("jdbc:mysql://localhost:3306/td", "root", ${JSON.stringify(PASSWORD)}); PreparedStatement p = c.prepareStatement("INSERT INTO a VALUES (?)")) { p.setString(1, java.time.LocalDate.now().toString()); p.executeUpdate(); c.createStatement().executeUpdate("INSERT INTO b (n) VALUES (1)"); } %>`);
    await run(/3 件: OK 2、NG 1/, `set --db td
state 予約 --today 2027-03-01
  sql "DELETE FROM a"
  sql "DELETE FROM b"
  http GET /WebSample/put.jsp --status 200
case E-1 --restore 予約 --today 2027-04-01
  expect-sql "SELECT d FROM a" 2027-03-01
  http GET /WebSample/put.jsp --status 200
  expect-sql "SELECT d FROM a ORDER BY d" 2027-03-01 2027-04-01
  expect-sql "SELECT DATE(at) FROM b UNION ALL SELECT CURDATE() UNION ALL SELECT DATE(SYSDATE())" 2027-03-01 2027-04-01 2027-04-01 2027-04-01
case E-2
  expect-sql "SELECT CURDATE()" ${real()}
  open /WebSample/day.jsp --has "jsp=${real()}"
case E-3 --today 2027-05-01
  http GET /WebSample/all --has ない
`, 1, ['--no-evidence']);
    await ok(['sql', 'SELECT CURDATE()'], new RegExp(real()));
    await ok(['http', '/WebSample/all'], new RegExp(`\\[${real()}\\]`)); // D-11
    // ▶ や run は、いつも本当の日付。ほかの書き方と組み合わせても動く
    await ok(['scenario', F, '--no-evidence', '--coverage', 'E-1'], /1 件: OK 1[^]*カバレッジ/);
    await ok(['debug', 'All.java', 'scenario', F, '--no-evidence', 'E-1'], /1 件: OK 1/);

    // 置き換えると型が合わなくなるファイル（親から受け継いだ LocalDate）は、本当の日付で黙って動かさない
    await t.write('WebSample/src/main/java/own/Base.java', 'package own;\npublic class Base { public static class LocalDate { public int mine() { return 7; } public static LocalDate now() { return new LocalDate(); } } }\n');
    await t.write('WebSample/src/main/java/td/Odd.java', 'package td;\nimport java.time.*;\npublic class Odd extends own.Base { int x() { return LocalDate.now().mine(); } }\n');
    const odd = (await ask(['scenario', F, '--no-evidence', 'E-1'])).text;
    assert.match(odd, /ERROR 予約[^]*--today の日付にできないファイルがあります[^\n]*\n +\| WebSample\/src\/main\/java\/td\/Odd\.java\nERROR E-1/);
    assert.doesNotMatch(odd, /All\.java/);
    await ok(['http', '/WebSample/all'], /21個/);
  },

  /** MySQL の時計をずらす（js/mysql.js の setClock）。待っている処理と、保存したデータに影響しないこと */
  async clock(t) {
    const { page } = t;
    const run = (job) => page.evaluate(async ([password, body]) => {
      const { MySQLClient } = await import('./js/mysql-client.js');
      const m = window.ide.mysql;
      const open = async () => { const c = await MySQLClient.connect(m, { user: 'root', password, database: '' }); return { rows: async (...list) => { let r; for (const s of list) r = (await c.query(s)).at(-1); return r.rows; }, close: () => c.close() }; };
      const AsyncFunction = (async () => {}).constructor;
      return new AsyncFunction('m', 'open', 'wait', 'day', body)(m, open, (ms) => new Promise((f) => { setTimeout(f, ms); }), 86400000);
    }, [PASSWORD, job]);
    const start = Date.now();
    const r = await run(`
      const [a, b] = [await open(), await open()];
      await a.rows('CREATE DATABASE k', 'USE k', 'CREATE TABLE t (n INT, d DATETIME DEFAULT CURRENT_TIMESTAMP, u TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)');
      await m.setClock(30 * day);
      const now = 'SELECT UNIX_TIMESTAMP(), UNIX_TIMESTAMP(SYSDATE()), UNIX_TIMESTAMP(CURRENT_TIMESTAMP)';
      const out = { a: await a.rows(now), b: await b.rows(now) };
      // 待っている間に、進めて戻す
      const t0 = performance.now();
      const s = a.rows('SELECT SLEEP(1.5)');
      await wait(300); await m.setClock(60 * day); await wait(300); await m.setClock(0);
      await s;
      out.waited = performance.now() - t0;
      for (let i = 0; i < 20; i++) {
        await m.setClock(30 * day);
        const e = await open(); await e.rows('USE k', 'INSERT INTO t (n) VALUES (1)'); e.close();
        await m.setClock(0);
        await a.rows('INSERT INTO t (n) VALUES (0)');
      }
      out.days = await a.rows('SELECT n, ROUND(TIMESTAMPDIFF(HOUR, NOW(), d) / 24), ROUND(TIMESTAMPDIFF(HOUR, NOW(), u) / 24), COUNT(*) FROM t GROUP BY 1, 2, 3 ORDER BY 1');
      // ロックを待っている間に、進めて戻しても、すぐには時間切れにならない
      await a.rows('START TRANSACTION', 'UPDATE t SET n = n');
      await b.rows('USE k', 'SET innodb_lock_wait_timeout = 20');
      const lock = b.rows('UPDATE t SET n = n').then(() => 'ok', (e) => e.message);
      await wait(500); await m.setClock(30 * day); await wait(1500); await m.setClock(0); await wait(1500);
      await a.rows('COMMIT');
      out.lock = await lock;
      out.far = await m.setClock(5000 * day).then(() => 'x', (e) => e.message);
      out.state = m.state;
      await m.save();
      return out;`);
    for (const x of [...r.a[0], ...r.b[0]]) assert.ok(x * 1000 > start + 30 * 86400000 - 2000 && x * 1000 < Date.now() + 30 * 86400000, x);
    assert.ok(r.waited > 1400 && r.waited < 4000, String(r.waited));
    assert.deepEqual(r.days, [['0', '0', '0', '20'], ['1', '30', '30', '20']]);
    assert.equal(r.lock, 'ok');
    assert.match(r.far, /2037 年まで/);
    assert.equal(r.state, 'running');
    await page.waitForTimeout(1500);
    await page.reload();
    await page.waitForFunction(() => window.ide?.mysql.state === 'running', null, { timeout: 60000 });
    assert.deepEqual(await run("const a = await open(); return [await a.rows('USE k', 'SELECT COUNT(*) FROM t'), (await a.rows('CHECK TABLE t'))[0][3]]"), [[['40']], 'OK']);
  },

  /** 同時の操作（scenario の parallel） */
  async parallel(t) {
    const { page } = t;
    const reserve = (name, lock) => `package pr;
import java.io.*; import java.sql.*;
import jakarta.servlet.annotation.WebServlet; import jakarta.servlet.http.*;
@WebServlet("/${name.toLowerCase()}")
public class ${name} extends HttpServlet {
	@Override protected void doPost(HttpServletRequest q, HttpServletResponse p) throws IOException {
		try {
			Class.forName("com.mysql.cj.jdbc.Driver");
			try (Connection c = DriverManager.getConnection("jdbc:mysql://localhost:3306/pr", "root", ${JSON.stringify(PASSWORD)}); Statement s = c.createStatement()) {
				c.setAutoCommit(false);
				${lock ? 's.executeQuery("SELECT id FROM item WHERE id = 1 FOR UPDATE").next();' : ''}
				ResultSet r = s.executeQuery("SELECT COUNT(*) FROM reserve");
				r.next();
				boolean free = r.getInt(1) == 0;
				if (free) s.executeUpdate("INSERT INTO reserve (who) VALUES ('" + q.getSession().getAttribute("u") + "')");
				c.commit();
				if (free) p.sendRedirect("done"); else p.setStatus(200);
			}
		} catch (Exception e) { throw new IOException(e); }
	}
}
`;
    const W = 'WebSample/src/main/java/pr/';
    await t.write(W + 'Naive.java', reserve('Naive', false));
    await t.write(W + 'Lock.java', reserve('Lock', true));
    await t.write('WebSample/src/main/webapp/pr.jsp', '<%@ page contentType="text/plain; charset=UTF-8"%><% String u = request.getParameter("u"); if (u != null) session.setAttribute("u", u); String ms = request.getParameter("ms"); if (ms != null) Thread.sleep(Long.parseLong(ms)); if (request.getParameter("bad") != null) throw new RuntimeException("わざと"); String st = request.getParameter("st"); if (st != null) response.setStatus(Integer.parseInt(st)); %>u=<%=session.getAttribute("u")%>');
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    const F = 'WebSample/test/P.scenario';
    const run = (want, text, code = 0, more = ['--force']) => ok(['scenario', F, ...more], want, code, { edit: [F, text] });
    const saved = (f) => page.evaluate((p) => window.ide.workspace.read(p), 'WebSample/evidence/P/' + f);

    // L-5 書き方の間違いは、行番号を付けて、実行の前に止める
    const G = '  http GET /WebSample/pr.jsp';
    for (const [text, want] of [
      [`case A\n  parallel\n${G}\n${G}\n`, /2 行目: parallel に、対応する end がありません/],
      [`case A\n  parallel\n${G}\ncase B\n${G}\n`, /2 行目: parallel に、対応する end がありません/],
      [`case A\n  parallel\n${G}\n  click 送信\n${G}\n  end\n`, /4 行目: parallel の中に書けるのは、http だけです/],
      [`case A\n  parallel\n  parallel\n${G}\n  end\n`, /3 行目: parallel の中に書けるのは/],
      [`case A\n  parallel\n${G}\n  end\n`, /4 行目: parallel の中の http は、2〜5 個です（いまは 1 個）/],
      [`case A\n  parallel --statuses 200,200,200\n${G}\n${G}\n  end\n`, /5 行目: --statuses の番号は 3 個、中の http は 2 個/],
      [`case A\n  parallel --statuses abc\n${G}\n${G}\n  end\n`, /2 行目: 書き方: parallel/],
      [`case A\n${G}\n  end\n`, /3 行目: 対応する parallel がありません/],
    ]) await run(want, text, 2);

    await ok(['sql', 'CREATE DATABASE pr; USE pr; CREATE TABLE item (id INT PRIMARY KEY); INSERT INTO item VALUES (1); CREATE TABLE reserve (id INT PRIMARY KEY AUTO_INCREMENT, who VARCHAR(20))'], /OK|row/i);
    await ok(['db', 'save', 'empty', '--db', 'pr'], /empty/);
    const both = (path) => `  http GET /WebSample/pr.jsp?u=a --session a
  http GET /WebSample/pr.jsp?u=b --session b
  parallel --statuses 200,302
    http POST /WebSample/${path} --session a
    http POST /WebSample/${path} --session b
  end
  expect-db +1
`;
    // L-1 重なって動く。応答の順番は問わない（L-4）。セッションは混ざらない
    await run(/2 件: OK 2/, `case L-1
  http GET /WebSample/pr.jsp?u=a --session a
  http GET /WebSample/pr.jsp?u=b --session b
  parallel
    http GET /WebSample/pr.jsp?ms=1500 --session a --has u=a
    http GET /WebSample/pr.jsp?ms=1500 --session b --has u=b
  end
case L-4
  parallel --statuses 200,404,500
    http GET /WebSample/pr.jsp?st=404
    http GET /WebSample/pr.jsp?bad=1
    http GET /WebSample/pr.jsp?ms=300
  end
`);
    const one = JSON.parse(await saved('results.json')).cases[0];
    const g = one.steps.at(-1);
    assert.ok(g.seconds >= 1.4 && g.seconds < 2.8, String(g.seconds));
    assert.deepEqual(one.http, ['L-1_http_1.txt', 'L-1_http_2.txt', 'L-1_http_3.txt', 'L-1_http_4.txt']);
    assert.deepEqual(one.steps.map((s) => s.parallel ?? 0), [0, 0, 4, 4, 0]);
    assert.match(await saved('L-1_http_4.txt'), /実行日時: [^\n]+\.\d{3}（応答: [^\n]+\.\d{3}）\n同時の操作: 2 つのうち 2 つ目\n[^]*u=b/);
    await ok(['scenario', F, '--stale'], /撮り直しが必要: 0 件/);

    // L-6 片方が失敗しても、もう片方の記録が残る。時間切れも同じ
    const r = await run(/3 件: OK 0、NG 2、実行できなかったもの 1/, `case L-6
  parallel
    http GET /WebSample/pr.jsp?bad=1
    http GET /WebSample/pr.jsp?ms=500
  end
case L-7
  parallel --statuses 200,302
    http GET /WebSample/pr.jsp
    http GET /WebSample/pr.jsp
  end
case L-8
  parallel
    http GET /WebSample/pr.jsp?ms=4000 --timeout 1
    http GET /WebSample/pr.jsp?ms=100
  end
`, 1);
    assert.match(r, /NG +L-6[^]*3 行目: http GET[^]*HTTP 500 でした[^]*3 行目: HTTP 500\n[^\n]*4 行目: HTTP 200/);
    assert.match(r, /NG +L-7[^]*応答の番号は 200、302 の組み合わせのはずが、200、200 でした/);
    assert.match(await saved('L-6_http_2.txt'), /HTTP 200/);
    assert.match(await saved('L-8_http_2.txt'), /HTTP 200/);
    await ok(['scenario', F, '--stale'], /撮り直しが必要: 0 件（3 件中）/);

    // L-2 ロックがなければ二重に登録され、L-3 行ロックがあれば、いつも 1 件だけ
    const ten = (path) => 'set --db pr --table reserve --restore empty\n' + Array.from({ length: 10 }, (_, i) => `case R-${i}\n${both(path)}`).join('');
    const naive = await run(/10 件: /, ten('naive'), 1, ['--no-evidence']);
    const double = (naive.match(/応答の番号は 200、302 の組み合わせのはずが、302、302 でした/g) ?? []).length;
    console.log(`  ロックなし: 10 回中 ${double} 回、二重に登録`);
    assert.ok(double >= 1);
    await run(/10 件: OK 10/, ten('lock'), 0, ['--no-evidence']);
  },

  /** 何度配備し直しても壊れないこと（CheerpJ。java/src/org/apache/tomcat/…/WebXmlParser.java）と、余分に配備しないこと */
  async spring(t) {
    const { page } = t;
    const M = 'WebSample/src/main/';
    const jars = await springJars(t.context);
    await page.evaluate(async ([lib, list]) => { await window.ide.workspace.apply(new Map(list.map(([n, x]) => [lib + n, Uint8Array.from(atob(x), (c) => c.charCodeAt(0))]))); }, [M + 'webapp/WEB-INF/lib/', jars]);
    await t.write(M + 'java/application.properties', `spring.datasource.url=jdbc:mysql://localhost:3306/spring\nspring.datasource.username=root\nspring.datasource.password=${PASSWORD}\n`);
    await t.write(M + 'java/boot/App.java', `package boot;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.servlet.support.SpringBootServletInitializer;
@SpringBootApplication
public class App extends SpringBootServletInitializer {
	@Override protected SpringApplicationBuilder configure(SpringApplicationBuilder b) { return b.sources(App.class); }
}
`);
    // kept は、jar のクラスを読み直したかどうか。own は、配備のたびに読み直すクラス
    const api = (extra) => `package boot;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
@RestController
public class Api {
	public static class Item {
		private String name;
		public Item() { }
		public Item(String name) { this.name = name; }
		public String getName() { return name; }
		public void setName(String name) { this.name = name; }
		${extra}
	}
	private final JdbcTemplate db;
	public Api(JdbcTemplate db) { this.db = db; }
	@GetMapping("/api/items") public List<Item> list() { return db.query("SELECT name FROM item ORDER BY id", (r, n) -> new Item(r.getString(1))); }
	@PostMapping("/api/items") @Transactional public Item add(@RequestBody Item x) {
		db.update("INSERT INTO item (name) VALUES (?)", x.getName());
		if (x.getName().equals("bad")) throw new IllegalStateException("取り消す");
		return x;
	}
	public record Pair(String name, List<Integer> values) { }
	@PostMapping("/api/pair") public Pair pair(@RequestBody Pair p, @RequestParam String suffix, @RequestParam(defaultValue = "9") int more) { return new Pair(p.name() + suffix, List.of(p.values().get(0) + 1, more)); }
	@GetMapping("/api/kept") public String kept() { return "kept=" + System.identityHashCode(JdbcTemplate.class) + " own=" + System.identityHashCode(Item.class) + "."; }
}
`;
    await t.write(M + 'java/boot/Api.java', api(''));
    await t.write(M + 'webapp/jstl.jsp', '<%@ page contentType="text/html; charset=UTF-8"%><%@ taglib prefix="c" uri="jakarta.tags.core"%><c:forEach begin="1" end="3" var="i">[${i}]</c:forEach>');
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    await ok(['sql', "CREATE DATABASE spring; USE spring; CREATE TABLE item (id INT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(50)); INSERT INTO item (name) VALUES ('最初')"], /Query OK/);
    const kept = async () => /kept=(\d+) own=(\d+)/.exec(await ok(['http', '/WebSample/api/kept'], /kept=/)).slice(1);
    await ok(['http', '/WebSample/api/items'], /HTTP 200[\s\S]*\[\{"name":"最初"\}\]/);
    const post = (name) => ['http', 'POST', '/WebSample/api/items', '-H', 'Content-Type: application/json', '-d', JSON.stringify({ name })];
    await ok(post('bad'), /HTTP 500/, 0);
    await ok(post('次'), /HTTP 200/);
    await ok(['http', '/WebSample/jstl.jsp'], /\[1\]\[2\]\[3\]/);
    // record と、引数の名前（CheerpJ のリフレクションにないものを Reflect.java で補う）
    await ok(['http', 'POST', '/WebSample/api/pair?suffix=!', '-H', 'Content-Type: application/json', '-d', '{"name":"組","values":[1,2]}'], /HTTP 200[\s\S]*\{"name":"組!","values":\[2,9\]\}/);
    const log = await page.evaluate(async () => (await import('./js/servers.js')).serverConsole().text);
    assert.match(log, /Started App in/);
    assert.ok(!log.includes('\x1b'), 'ログに色の記号が残っている');
    const a = await kept();

    // 直すと、プロジェクトのクラスだけを読み直す
    await ok(['http', '/WebSample/api/items'], /\[\{"name":"最初","extra":"増やした"\},\{"name":"次","extra":"増やした"\}\]/, 0, { edit: [M + 'java/boot/Api.java', api('public String getExtra() { return "増やした"; }')] });
    const b = await kept();
    assert.equal(b[0], a[0], 'jar のクラスを使い回していない');
    assert.notEqual(b[1], a[1]);
    // 部品のクラスを消す・名前とパッケージを変える。前のクラスが残ると、消したはずの URL が動いたり、URL が重なって起動できなかったりする
    const tmp = (pkg, name, text) => `package ${pkg};\nimport org.springframework.web.bind.annotation.*;\n@RestController\npublic class ${name} {\n\t@GetMapping("/api/tmp") public String tmp() { return "${text}"; }\n}\n`;
    const swap = (files) => page.evaluate((list) => window.ide.workspace.apply(new Map(list.map(([k, v]) => [k, v ?? undefined]))), Object.entries(files).map(([k, v]) => [`${M}java/boot/${k}`, v]));
    await swap({ 'Tmp.java': tmp('boot', 'Tmp', 'v1') });
    await ok(['http', '/WebSample/api/tmp'], /HTTP 200[\s\S]*v1/);
    await swap({ 'Tmp.java': null, 'sub/Moved.java': tmp('boot.sub', 'Moved', 'v2') });
    await ok(['http', '/WebSample/api/tmp'], /HTTP 200[\s\S]*v2/);
    await swap({ 'sub/Moved.java': null });
    await ok(['http', '/WebSample/api/tmp'], /HTTP 404/);
    await ok(['http', '/WebSample/api/items'], /HTTP 200[\s\S]*最初/);
    assert.equal((await kept())[0], a[0], 'クラスを消しただけなのに、jar を読み直した');
    // React の画面と合わせて使う。画面だけを直しても、Spring は起動し直さない
    const html = '<!doctype html><html><head><title>r</title></head><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>';
    const main = (title) => `import { useEffect, useState } from 'react';\nimport { createRoot } from 'react-dom/client';\nfunction App() { const [x, set] = useState([]); useEffect(() => { fetch(import.meta.env.BASE_URL + 'api/items').then((r) => r.json()).then(set); }, []); return <><h1>${title}</h1>{x.map((i) => <p key={i.name}>{i.name}</p>)}</>; }\ncreateRoot(document.getElementById('root')).render(<App />);\n`;
    await t.write('WebSample/frontend/src/main.jsx', main('画面'));
    await t.write('WebSample/frontend/index.html', html);
    await ok(['open', '/WebSample/'], /画面\s+最初\s+次/);
    const own = (await kept())[1];
    await ok(['open', '/WebSample/'], /直した\s+最初\s+次/, 0, { edit: ['WebSample/frontend/src/main.jsx', main('直した')] });
    assert.equal((await kept())[1], own, '画面だけなのに、Spring が起動し直した');
    // jar が変わったら読み直す
    await page.evaluate(async (f) => { const m = new Map([[f, undefined]]); await window.ide.workspace.apply(m); }, M + 'webapp/WEB-INF/lib/jul-to-slf4j-2.0.17.jar');
    const c = await kept();
    assert.notEqual(c[0], b[0], 'jar が変わったのに読み直していない');
    // サーバーを止めたら捨てる
    await page.evaluate(async () => { const m = await import('./js/servers.js'); await m.stopServer(); });
    assert.notEqual((await kept())[0], c[0], 'サーバーを止めても残っている');
    await ok(['http', '/WebSample/jstl.jsp'], /\[1\]\[2\]\[3\]/);
  },

  async record(t) {
    const { page } = t;
    const R = 'HelloJava/src/t/R.java';
    await t.write(R, `package t;
import java.lang.annotation.*;
import java.lang.reflect.*;
import java.util.*;
import java.util.function.*;
public class R {
	@Retention(RetentionPolicy.RUNTIME) @interface Note { String value(); }
	record P(@Note("め") int a, List<String> b) { static int count; P { count++; } }
	record Empty() { }
	record G<X>(X x) { }
	static class C { void hello(String who, int times) { } }
	public static void main(String[] args) throws Exception {
		System.out.println("1 " + P.class.isRecord() + C.class.isRecord() + Record.class.isRecord() + " " + Arrays.toString(P.class.getRecordComponents()) + Arrays.toString(C.class.getRecordComponents()) + Empty.class.getRecordComponents().length);
		RecordComponent[] c = P.class.getRecordComponents();
		System.out.println("2 " + c[1].getGenericType() + " " + c[0].getAnnotation(Note.class).value() + " " + c[0].getAccessor().invoke(new P(7, null)) + " " + c[0].getDeclaringRecord().getSimpleName() + " " + G.class.getRecordComponents()[0].getGenericType());
		Parameter[] m = C.class.getDeclaredMethod("hello", String.class, int.class).getParameters();
		System.out.println("3 " + m[0].isNamePresent() + " " + m[0].getName() + " " + m[1].getName() + " " + P.class.getDeclaredConstructors()[0].getParameters()[1].getName());
		Predicate<Class<?>> p = Class::isRecord;
		Function<Parameter, String> f = Parameter::getName;
		System.out.println("4 " + p.test(P.class) + p.test(C.class) + " " + f.apply(m[1]));
		System.out.println("5 " + String.class.getMethod("charAt", int.class).getParameters()[0].getName());
	}
}
`);
    const out = await t.run(R);
    assert.match(out, /1 truefalsefalse \[int a, java\.util\.List(<java\.lang\.String>)? b\]null0/);
    assert.match(out, /2 java\.util\.List<java\.lang\.String> め 7 P X/);
    assert.match(out, /3 true who times b/);
    assert.match(out, /4 truefalse times/);
    assert.match(out, /5 arg0/);

    // Spring を使わない Web アプリと、jar の中の Jackson
    const jars = await springJars(t.context, (x) => x.startsWith('jackson'));
    await page.evaluate(async (list) => { const m = new Map(); for (const [n, x] of list) for (const d of ['WebSample/src/main/webapp/WEB-INF/lib/', 'HelloJava/lib/']) m.set(d + n, Uint8Array.from(atob(x), (c) => c.charCodeAt(0))); await window.ide.workspace.apply(m); }, jars);
    const json = `var m = new tools.jackson.databind.json.JsonMapper(); String s = m.writeValueAsString(new P("名", java.util.List.of(1, 2))); String r = s + " " + m.readValue(s, P.class);`;
    await t.write('HelloJava/src/t/J.java', `package t;\npublic class J {\n\trecord P(String name, java.util.List<Integer> values) { }\n\tpublic static void main(String[] a) { ${json} System.out.println(r); }\n}\n`);
    const want = /\{"name":"名","values":\[1,2\]\} P\[name=名, values=\[1, 2\]\]/;
    assert.match(await t.run('HelloJava/src/t/J.java'), want);
    await t.write('WebSample/src/main/java/servlet/Json.java', `package servlet;
import java.io.IOException;
import jakarta.servlet.annotation.WebServlet;
import jakarta.servlet.http.*;
@WebServlet("/json")
public class Json extends HttpServlet {
	public record P(String name, java.util.List<Integer> values) { }
	@Override protected void doGet(HttpServletRequest q, HttpServletResponse res) throws IOException { res.setContentType("text/plain; charset=UTF-8"); ${json} res.getWriter().print(r); }
}
`);
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    await ok(['http', '/WebSample/json'], want);
  },

  async npm(t) {
    const { page } = t;
    const F = 'WebSample/frontend/';
    const pkg = (deps, dev) => JSON.stringify({ name: 'x', dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0', ...deps }, devDependencies: dev }, null, 2) + '\n';
    const put = (files) => page.evaluate((l) => window.ide.workspace.apply(new Map(l.map(([k, v]) => [k, v ?? undefined]))), Object.entries(files).map(([k, v]) => [F + k, v]));
    const main = (code) => `import { createRoot } from 'react-dom/client';\n${code}\ncreateRoot(document.getElementById('root')).render(<App />);\n`;
    let requests = [];
    let broken = null;
    await page.context().route(/^https:\/\/registry\.npmjs\.org\//, async (r) => {
      requests.push(r.request().url());
      if (broken === 'offline') return r.abort();
      if (broken === 'changed' && r.request().url().endsWith('.tgz')) return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: 'x' });
      return r.continue();
    });
    // React Router の URL を直接開いたときのために、Java 側で index.html を返す
    await t.write('WebSample/src/main/java/servlet/Screen.java', `package servlet;
import java.io.IOException;
import jakarta.servlet.ServletException;
import jakarta.servlet.annotation.WebServlet;
import jakarta.servlet.http.*;
@WebServlet({"/items/*"})
public class Screen extends HttpServlet {
	@Override protected void doGet(HttpServletRequest q, HttpServletResponse res) throws ServletException, IOException { q.getRequestDispatcher("/index.html").forward(q, res); }
}
`);
    const app = (title) => main(`import { BrowserRouter, Routes, Route, Link, useParams } from 'react-router';
import axios from 'axios';
import { useEffect, useState } from 'react';
const Item = () => <p>${title} {useParams().id}</p>;
function Top() {
  const [n, set] = useState(0);
  useEffect(() => { axios.get(import.meta.env.BASE_URL + 'data.json').then((r) => set(r.data.n)); }, []);
  return <p>はじめの画面 {n}</p>;
}
const App = () => <BrowserRouter basename={import.meta.env.BASE_URL}><Link to="/items/5">詳しく</Link><Routes><Route path="/" element={<Top />} /><Route path="/items/:id" element={<Item />} /></Routes></BrowserRouter>;`);
    await put({ 'index.html': '<!doctype html>\n<html><head><title>npm</title></head><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>\n', 'package.json': pkg(), 'src/main.jsx': app('品物'), 'public/data.json': '{ "n": 41 }\n' });
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);

    // 書いていない部品は、何をすればよいかを出す
    await ok(['build', 'WebSample'], /エラー +WebSample\/frontend\/src\/main\.jsx:2 +"react-router" は frontend\/package\.json の dependencies にありません/, 1);
    assert.deepEqual(requests, []);
    // ネットにつながらないときと、中身が違うとき
    broken = 'offline';
    const deps = { 'react-router': '^7.0.0', axios: '^1.7.0' };
    await ok(['build', 'WebSample'], /警告 +WebSample\/frontend\/package\.json:6 +react-router \^7\.0\.0 を取れません: ネットにつながりません/, 1, { edit: [F + 'package.json', pkg(deps)] });
    broken = 'changed';
    await put({ 'package.json': pkg({ ...deps, clsx: '^2.0.0' }) });
    await ok(['build', 'WebSample'], /clsx 2\.[\d.]+ を取れません: 届いた内容が、npm に登録されたものと違います/, 1);
    broken = null;
    await put({ 'package.json': pkg(deps) });
    await ok(['build', 'WebSample'], /^エラーはありません/);
    assert.equal(await page.evaluate(() => [...window.ide.workspace.files.keys()].some((f) => f.includes('node_modules') || f.endsWith('package-lock.json'))), false);

    // 画面を移る。IDE のアドレスも変わり、直接開いても、直したあとも、同じ画面になる
    await ok(['open', '/WebSample/'], /はじめの画面 41/);
    await ok(['click', '詳しく'], /品物 5/);
    assert.equal(await page.inputValue('.browser input'), 'http://localhost:8080/WebSample/items/5');
    await ok(['look'], /品物 5/, 0, { edit: [F + 'src/main.jsx', app('直した品物')] });
    await t.frame().locator('text=直した品物 5').waitFor();
    await ok(['open', '/WebSample/items/7'], /直した品物 7/);

    // 取ったものは、開き直しても、ネットにつながらなくても使える
    requests = [];
    broken = 'offline';
    const again = await page.evaluate(async () => { const { npm } = await import('./js/npm.js?again'); const r = await npm.of('WebSample'); return [r.nodes.size, r.problems.length]; });
    assert.ok(again[0] > 5 && again[1] === 0 && requests.length === 0, `${again} ${requests}`);
    // 部品を減らすのも、つながらなくてよい
    await put({ 'package.json': pkg({ axios: '^1.7.0' }), 'src/main.jsx': main("import axios from 'axios';\nconst App = () => <p>{typeof axios.get}</p>;") });
    await ok(['build', 'WebSample'], /^エラーはありません/);
    broken = null;

    // package-lock.json があれば、その版にする。CSS と画像の入った部品、画面で使う devDependencies
    const lock = (v) => JSON.stringify({ lockfileVersion: 3, packages: { '': { dependencies: JSON.parse(pkg({ clsx: v })).dependencies, devDependencies: { 'bootstrap-icons': '^1.11.0' } }, 'node_modules/react': { version: '19.3.1' }, 'node_modules/react-dom': { version: '19.3.1' }, 'node_modules/scheduler': { version: '0.28.0' }, 'node_modules/clsx': { version: '2.0.0' }, 'node_modules/bootstrap-icons': { version: '1.11.3', dev: true } } });
    await put({ 'package.json': pkg({ clsx: '^2.0.0' }, { 'bootstrap-icons': '^1.11.0' }), 'package-lock.json': lock('^2.0.0'), 'src/main.jsx': main("import clsx from 'clsx';\nimport 'bootstrap-icons/font/bootstrap-icons.css';\nconst App = () => <i className={clsx('bi', { 'bi-alarm': true })}>印</i>;") });
    await ok(['open', '/WebSample/'], /印/);
    const node = (name) => page.evaluate(async (n) => (await (await import('./js/npm.js')).npm.of('WebSample')).nodes.get('node_modules/' + n)?.version, name);
    assert.equal(await node('clsx'), '2.0.0');
    assert.match(await t.frame().evaluate(async () => { await document.fonts.load('16px bootstrap-icons'); return getComputedStyle(document.querySelector('i'), '::before').fontFamily + [...document.fonts].map((f) => f.status); }), /bootstrap-icons.*loaded/);
    await put({ 'package-lock.json': lock('^2.1.0') });
    await ok(['build', 'WebSample'], /package-lock\.json が package\.json と合っていない/);
    await put({ 'package-lock.json': null });

    // React 18 も使える。組み合わせの間違いは知らせる
    const version = main("import { version } from 'react';\nconst App = () => <p>React {version}</p>;");
    await put({ 'package.json': pkg({ react: '^18.2.0', 'react-dom': '^18.2.0' }), 'src/main.jsx': version });
    await ok(['open', '/WebSample/'], /React 18\.3\.1/);
    await ok(['build', 'WebSample'], /package\.json:5 +react-dom 19\.[\d.]+ には react \^19\.[\d.]+ が要りますが、入るのは 18/, 0, { edit: [F + 'package.json', pkg({ react: '^18.2.0' })] });
    await put({ 'src/main.jsx': "import 'fs';\n" + version });
    await put({ 'package.json': pkg({}, { tailwindcss: '^4.0.0' }) });
    await ok(['build', 'WebSample'], /tailwindcss は、CSS を作る道具が別に要る/, 1);
    await ok(['build', 'WebSample'], /"fs" は Node\.js の機能/, 1);
  },

  async template(t) {
    const { page } = t;
    // ようこそ画面から作る。パスワードは、初期設定のものが入っている
    await page.evaluate(() => window.ide.commands.welcome());
    await page.click('.card:has-text("React + Spring Boot")');
    assert.equal(await page.inputValue('#f-name'), 'TaskApp');
    await page.fill('#f-name', '1App');
    assert.ok(await page.isDisabled('dialog .primary'));
    await page.fill('#f-name', 'Todo');
    await page.fill('#f-database', 'todo_db');
    await page.click('dialog .primary');
    await page.waitForFunction(() => document.querySelector('.toasts')?.innerText.includes('▶ を押すと'));
    // 開いた App.jsx のまま、▶ を押すだけで動く
    await t.command('run');
    const f = () => t.frame();
    await page.waitForFunction(() => document.querySelector('.browser iframe')?.contentDocument?.body?.innerText.includes('残り 2 件'), null, { timeout: 90000 });
    assert.deepEqual(await f().locator('li span').allInnerTexts(), ['React の画面を見る', 'やることを追加する', 'App.jsx を書き換える']);

    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    await ok(['build', 'Todo'], /^エラーはありません/);
    await ok(['fill', 'やること', '牛乳を買う'], /入力しました/);
    await ok(['click', '追加', '--nth', '1'], /POST \/Todo\/api\/tasks → 201[\s\S]*牛乳を買う[\s\S]*残り 3 件/);
    await ok(['click', '追加', '--nth', '1'], /POST \/Todo\/api\/tasks → 400[\s\S]*やることを入力してください/);
    await ok(['click', '削除', '--nth', '1'], /DELETE \/Todo\/api\/tasks\/1 → 204/);
    await f().locator('li input').first().click();
    await f().locator('text=残り 2 件').waitFor();
    await ok(['sql', '--db', 'todo_db', 'SELECT id, title, done FROM task ORDER BY id'], /2 .*やることを追加する .*1[\s\S]*3 .*0[\s\S]*4 .*牛乳を買う .*0/);
    await ok(['http', 'DELETE', '/Todo/api/tasks/99'], /HTTP 404[\s\S]*99 番はありません/, 0);
    // 配備し直しても、データは増えない
    await ok(['http', '/Todo/api/tasks'], /HTTP 200[\s\S]*牛乳を買う/, 0, { edit: ['Todo/src/main/java/app/task/Task.java', await page.evaluate(() => window.ide.workspace.read('Todo/src/main/java/app/task/Task.java') + '// 直した\n')] });
    await ok(['sql', '--db', 'todo_db', 'SELECT COUNT(*) AS c FROM task'], /\b3\b/);
    await ok(['test', 'Todo'], /成功 4、失敗 0/);
  },

  async maven(t) {
    const { page } = t;
    const M = 'WebSample/src/main/';
    const dep = (g, a, more = '') => `\t\t<dependency>\n\t\t\t<groupId>${g}</groupId>\n\t\t\t<artifactId>${a}</artifactId>${more}\n\t\t</dependency>\n`;
    const boot = 'org.springframework.boot';
    const pom = (extra = '') => `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
	<modelVersion>4.0.0</modelVersion>
	<parent>
		<groupId>${boot}</groupId>
		<artifactId>spring-boot-starter-parent</artifactId>
		<version>4.0.0</version>
	</parent>
	<groupId>com.example</groupId>
	<artifactId>demo</artifactId>
	<version>0.0.1-SNAPSHOT</version>
	<packaging>war</packaging>
	<dependencies>
${dep(boot, 'spring-boot-starter-webmvc')}${dep(boot, 'spring-boot-starter-jdbc')}${dep(boot, 'spring-boot-starter-validation')}${dep('com.mysql', 'mysql-connector-j', '<scope>runtime</scope>')}${dep(boot, 'spring-boot-starter-webmvc-test', '<scope>test</scope>')}${extra}	</dependencies>
</project>
`;
    await t.write(M + 'resources/application.properties', `spring.datasource.url=jdbc:mysql://localhost:3306/mvn\nspring.datasource.username=root\nspring.datasource.password=${PASSWORD}\n`);
    await t.write(M + 'java/boot/App.java', `package boot;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.servlet.support.SpringBootServletInitializer;
@SpringBootApplication
public class App extends SpringBootServletInitializer {
	@Override protected SpringApplicationBuilder configure(SpringApplicationBuilder b) { return b.sources(App.class); }
}
`);
    await t.write(M + 'java/boot/Api.java', `package boot;
import java.util.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
@RestController
public class Api {
	public record Item(@NotBlank String name) { }
	public static class Tags { @NotBlank private String title; private List<@NotBlank String> tags; public String getTitle() { return title; } public void setTitle(String x) { title = x; } public List<String> getTags() { return tags; } public void setTags(List<String> x) { tags = x; } }
	@PostMapping("/api/tags") public Tags tags(@Valid @RequestBody Tags x) { return x; }
	private final JdbcTemplate db;
	public Api(JdbcTemplate db) { this.db = db; }
	@GetMapping("/api/items") public List<Item> list() { return db.query("SELECT name FROM item ORDER BY id", (r, n) -> new Item(r.getString(1))); }
	@PostMapping("/api/items") public Item add(@Valid @RequestBody Item x) { db.update("INSERT INTO item (name) VALUES (?)", x.name()); return x; }
}
`);
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    await ok(['build', 'WebSample'], /org\.springframework/, 1);
    const files = () => page.evaluate(() => [...window.ide.workspace.files.keys()].filter((f) => /\.jar$/.test(f)).join());
    const before = await files();

    // 書いただけで、依存の依存までそろう
    await ok(['build', 'WebSample'], /エラーはありません/, 0, { edit: ['WebSample/pom.xml', pom()] });
    const jars = await page.evaluate(async () => (await (await import('./js/maven.js')).maven.of('WebSample')).jars.map((x) => `${x.scope} ${x.jar.name}`));
    assert.ok(jars.includes('compile spring-webmvc-7.0.1.jar') && jars.includes('test spring-test-7.0.1.jar'), jars.join('\n'));
    assert.ok(!jars.some((x) => /tomcat-embed|mysql-connector| junit-/.test(x)), jars.join('\n'));
    assert.equal(await files(), before, 'ワークスペースに jar を書いている');
    await ok(['sql', "CREATE DATABASE mvn; USE mvn; CREATE TABLE item (id INT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(50)); INSERT INTO item (name) VALUES ('最初')"], /Query OK/);
    await ok(['http', '/WebSample/api/items'], /HTTP 200[\s\S]*\[\{"name":"最初"\}\]/);
    const post = (name) => ['http', 'POST', '/WebSample/api/items', '-H', 'Content-Type: application/json', '-d', JSON.stringify({ name })];
    await ok(post(''), /HTTP 400/, 0);
    await ok(post('次'), /HTTP 200/);
    // 型に付けた注釈（CheerpJ のリフレクションにないものを Reflect.java で補う）
    const tags = (title, list) => ['http', 'POST', '/WebSample/api/tags', '-H', 'Content-Type: application/json', '-d', JSON.stringify({ title, tags: list })];
    await ok(tags('題', ['a']), /HTTP 200[\s\S]*"tags":\["a"\]/);
    await ok(tags('', ['a']), /HTTP 400/, 0);
    await ok(tags('題', ['a', '']), /HTTP 400/, 0);

    // test の jar は、テストでだけ使える
    await t.write('WebSample/src/test/java/boot/ApiTest.java', `package boot;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;
import java.util.List;
import org.junit.jupiter.api.Test;
class ApiTest {
	@Test void list() { List<String> l = mock(); when(l.get(0)).thenReturn("a"); assertThat(l.get(0)).isEqualTo("a"); }
}
`);
    await ok(['test', 'WebSample'], /成功 1、失敗 0/);
    await t.write('WebSample/src/test/java/boot/WebTest.java', `package boot;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.jdbc.core.*;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
@WebMvcTest
class WebTest {
	@Autowired MockMvc mvc;
	@MockitoBean JdbcTemplate db;
	@Test void items() throws Exception {
		Mockito.when(db.query(Mockito.anyString(), Mockito.<RowMapper<Object>>any())).thenReturn(List.of(new Api.Item("偽物")));
		mvc.perform(get("/api/items")).andExpect(status().isOk()).andExpect(jsonPath("$[0].name").value("偽物"));
	}
}
`);
    await ok(['test', 'WebSample/src/test/java/boot/WebTest.java'], /成功 1、失敗 0/);

    // 取れないもの・書き方の間違い
    await ok(['build', 'WebSample'], /警告 +WebSample\/pom\.xml:\d+ +com\.example:nothing:1\.0 を取れません: Maven Central に見つかりません/, 0, { edit: ['WebSample/pom.xml', pom(dep('com.example', 'nothing', '<version>1.0</version>'))] });
    await ok(['build', 'WebSample'], /警告 +WebSample\/pom\.xml:\d+ +com\.example:none の version が分かりません/, 0, { edit: ['WebSample/pom.xml', pom(dep('com.example', 'none'))] });
    await ok(['build', 'WebSample'], /エラー +WebSample\/pom\.xml:\d+ +pom\.xml を読めません: 閉じタグ/, 1, { edit: ['WebSample/pom.xml', pom('<dependency><a></dependency>')] });
    // 返事が来ないときは、取り直す
    let held = 0;
    await page.context().route(/commons-lang3-3\.19\.0\.jar/, (r) => { if (held++) r.continue(); });
    await ok(['build', 'WebSample'], /エラーはありません/, 0, { edit: ['WebSample/pom.xml', pom(dep('org.apache.commons', 'commons-lang3', '<version>3.19.0</version>'))] });
    assert.equal(held, 2);
    await page.context().unroute(/commons-lang3-3\.19\.0\.jar/);
    // 2 回目からは、ネットにつながらなくても動く
    await page.context().route('https://storage.googleapis.com/**', (r) => r.abort());
    await ok(['build', 'WebSample'], /エラーはありません/, 0, { edit: ['WebSample/pom.xml', pom()] });
    await page.context().unroute('https://storage.googleapis.com/**');
    t.errors.splice(0, t.errors.length, ...t.errors.filter((e) => !/Failed to load resource/.test(e)));
  },

  async react(t) {
    const { page } = t;
    const F = 'WebSample/frontend/';
    await t.write('WebSample/src/main/java/servlet/Items.java', `package servlet;
import java.io.IOException;
import java.util.*;
import jakarta.servlet.annotation.WebServlet;
import jakarta.servlet.http.*;
@WebServlet("/api/items")
public class Items extends HttpServlet {
	static final String ID = UUID.randomUUID().toString();
	static final List<String> LIST = new ArrayList<>(List.of("最初"));
	@Override protected void doGet(HttpServletRequest q, HttpServletResponse res) throws IOException {
		res.setContentType("application/json; charset=UTF-8");
		res.setHeader("X-Id", ID);
		res.getWriter().print("[" + String.join(",", LIST.stream().map(x -> "\\"" + x + "\\"").toList()) + "]");
	}
	@Override protected void doPost(HttpServletRequest q, HttpServletResponse res) throws IOException { LIST.add(q.getReader().readLine()); }
}
`);
    const svg = (c) => new Uint8Array(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="${c}"/></svg>`));
    const app = (title, extra = '') => `import { useEffect, useState } from 'react';
import { List } from '@/List';
import logo from './logo.svg';
import style from './app.module.css';
import data from './data.json';

const API = \`\${import.meta.env.BASE_URL}api/items\`;

export default function App() {
  const [items, setItems] = useState([]);
  const [name, setName] = useState('');
  const load = () => fetch(API).then((r) => r.json()).then(setItems);
  useEffect(() => { load(); }, []);
  const add = async (e) => {
    e.preventDefault();
    await fetch(API, { method: 'POST', body: name });
    setName('');
    await load();
  };
  ${extra}
  return (
    <main>
      <h1 className={style.title}>${title}</h1>
      <img src={logo} alt="印" /><img src={\`\${import.meta.env.BASE_URL}pub.svg\`} alt="公開" />
      <p>{data.note} {import.meta.env.VITE_WORD}</p>
      <List items={items} />
      <form onSubmit={add}><label>名前<input value={name} onChange={(e) => setName(e.target.value)} /></label><button>追加</button></form>
    </main>
  );
}
`;
    const main = `import { StrictMode } from 'react';\nimport { createRoot } from 'react-dom/client';\nimport './index.css';\nimport App from './App.jsx';\n\ncreateRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);\n`;
    await page.evaluate((list) => window.ide.workspace.apply(new Map(list.map(([k, v]) => [k, typeof v === 'string' ? v : new Uint8Array(v)]))), Object.entries({
      'index.html': '<!doctype html>\n<html lang="ja">\n  <head>\n    <meta charset="UTF-8" />\n    <link rel="icon" href="/pub.svg" />\n    <title>React</title>\n  </head>\n  <body>\n    <div id="root"></div>\n    <script type="module" src="/src/main.jsx"></script>\n  </body>\n</html>\n',
      'package.json': '{\n  "name": "frontend",\n  "dependencies": {\n    "react": "^19.0.0",\n    "react-dom": "^19.0.0"\n  },\n  "devDependencies": {\n    "vite": "^7.0.0"\n  }\n}\n',
      '.env': 'VITE_WORD="環境の値"\nSECRET=himitsu\n',
      'public/pub.svg': [...svg('blue')],
      'src/main.jsx': main,
      'src/App.jsx': app('一覧'),
      'src/List.tsx': `type Props = { items: string[] };\nexport function List({ items }: Props) { return <ul>{items.map((x) => <li key={x}>{x}</li>)}</ul>; }\n`,
      'src/index.css': 'main { padding: 7px; }\n',
      'src/app.module.css': '.title { color: rgb(1, 2, 3); }\n',
      'src/data.json': '{ "note": "JSON の値" }\n',
      'src/logo.svg': [...svg('red')],
    }).map(([k, v]) => [F + k, v]));
    const { ok, ask } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    const asked = [];
    page.on('request', (r) => { if (r.url().includes('registry.npmjs.org')) asked.push(r.url()); });

    // まとめて、アプリの中に置く。ワークスペースには書かない
    const files = () => page.evaluate(() => [...window.ide.workspace.files.keys()].filter((f) => f.startsWith('WebSample/')).sort().join());
    const before = await files();
    await ok(['http', '/WebSample/'], /HTTP 200[\s\S]*href="\/WebSample\/pub\.svg"[\s\S]*src="\/WebSample\/assets\/index\.js"/);
    const text = await ok(['open', '/WebSample/'], /一覧[\s\S]*JSON の値 環境の値[\s\S]*最初[\s\S]*追加/);
    assert.ok(!/画面のエラー|注意/.test(text), text);
    await ok(['fill', '名前', 'React から'], /入力しました/);
    await ok(['click', '追加'], /POST \/WebSample\/api\/items → 200[\s\S]*最初\s+React から/);
    const look = await t.frame().evaluate(() => [getComputedStyle(document.querySelector('h1')).color, getComputedStyle(document.querySelector('main')).paddingTop, ...[...document.images].map((i) => i.naturalWidth)].join('|'));
    assert.equal(look, 'rgb(1, 2, 3)|7px|20|20');
    assert.equal(await files(), before);
    await ok(['build', 'WebSample'], /^エラーはありません/);
    assert.deepEqual(asked, [], 'React だけなのに、ネットにつないだ');
    const js = await t.frame().evaluate(async () => (await fetch('assets/index.js')).text());
    assert.ok(js.includes('環境の値') && !js.includes('himitsu'));

    // 画面だけを直したときは、Java は読み込み直さない。開いているページは自動で変わる
    const id = async () => /x-id: (\S+)/i.exec(await ok(['http', '/WebSample/api/items'], /HTTP 200/))[1];
    const a = await id();
    await t.write(F + 'src/App.jsx', app('直した一覧'));
    await page.waitForFunction(() => document.querySelector('.browser iframe').contentDocument.body?.innerText.includes('直した一覧'), null, { timeout: 15000 });
    await ok(['open', '/WebSample/'], /もう一度[\s\S]*React から/, 0, { edit: [F + 'src/App.jsx', app('もう一度')] });
    assert.equal(await id(), a, '画面だけなのに、アプリを読み込み直した');

    // 直してすぐに押しても、新しい画面を操作する
    await ok(['click', '追加'], /すぐ押す/, 0, { edit: [F + 'src/App.jsx', app('すぐ押す')] });

    // まとめられないとき
    await ok(['build', 'WebSample'], /エラー +WebSample\/frontend\/src\/App\.jsx:\d+ +閉じタグ/, 1, { edit: [F + 'src/App.jsx', app('一覧').replace('</h1>', '</h2>')] });
    await ok(['open', '/WebSample/'], /注意: 画面をビルドできなかった[\s\S]*画面をビルドできませんでした[\s\S]*frontend\/src\/App\.jsx:\d+/, 0);
    await ok(['build', 'WebSample'], /"axios" は frontend\/package\.json の dependencies にありません/, 1, { edit: [F + 'src/App.jsx', `import axios from 'axios';\n${app('一覧')}`] });
    await ok(['build', 'WebSample'], /"\.\/list" が見つかりません（大文字と小文字が違います: List\.tsx）/, 1, { edit: [F + 'src/App.jsx', app('一覧').replace('@/List', './list')] });
    // 動かしてから起きるエラー
    await ok(['open', '/WebSample/'], /画面のエラー（JavaScript）: .*nothing is not defined/, 1, { edit: [F + 'src/App.jsx', app('一覧', 'nothing.here;')] });
    const r = await ask(['open', '/WebSample/'], { edit: [F + 'src/App.jsx', app('戻した')] });
    assert.match(r.text, /戻した/);
    assert.equal(r.code, 0, r.text);
    // 開いているエディターにも印が付く
    await page.evaluate((f) => { window.ide.openFile(f); }, F + 'src/App.jsx');
    await t.write(F + 'src/App.jsx', app('一覧').replace('</h1>', '</h2>'));
    await page.waitForSelector('.cm-lintRange-error, .cm-lint-marker-error', { timeout: 15000 });
    // わざと起こした画面のエラー
    assert.ok(t.errors.every((e) => e.includes('nothing is not defined')), t.errors.join('\n'));
    t.errors.length = 0;
  },

  async redeploy(t) {
    const { page } = t;
    const X = 'WebSample/src/main/webapp/WEB-INF/web.xml';
    await t.write('WebSample/src/main/java/rd/Boot.java', `package rd;
import java.time.LocalDate;
import jakarta.servlet.*;
import jakarta.servlet.annotation.WebListener;
@WebListener
public class Boot implements ServletContextListener {
	@Override public void contextInitialized(ServletContextEvent e) { System.out.println("[配備]"); e.getServletContext().setAttribute("boot", LocalDate.now()); }
}
`);
    await t.write('WebSample/src/main/webapp/rd.jsp', '<%@ page contentType="text/html; charset=UTF-8"%><title>rd</title><p>boot=<%=application.getAttribute("boot")%></p>');
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    const count = () => page.evaluate(async () => (await import('./js/servers.js')).serverConsole().text.split('[配備]').length - 1);
    const real = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    await ok(['http', '/WebSample/rd.jsp'], new RegExp(`boot=${real}`));

    // 消したクラスや、名前を変えたクラスが、配備先に残らない
    const J = 'WebSample/src/main/java/rd/';
    const servlet = (name, text) => `package rd;
import java.io.IOException;
import jakarta.servlet.annotation.WebServlet;
import jakarta.servlet.http.*;
@WebServlet("/rdx")
public class ${name} extends HttpServlet {
	static class In { static String text() { return "${text}"; } }
	@Override protected void doGet(HttpServletRequest q, HttpServletResponse res) throws IOException {
		var p = new java.util.Properties();
		try (var in = ${name}.class.getResourceAsStream("/rd/msg.properties")) { p.load(in); }
		res.getWriter().print(In.text() + " msg=" + p.getProperty("a"));
	}
}
`;
    const change = (files) => page.evaluate((list) => window.ide.workspace.apply(new Map(list.map(([k, v]) => [k, v ?? undefined]))), Object.entries(files).map(([k, v]) => [J + k, v]));
    const rdx = ['http', '/WebSample/rdx'];
    const jsp = (n, code = 'rd.Util.NAME') => ({ edit: ['WebSample/src/main/webapp/rdu.jsp', `<%@ page contentType="text/plain"%><%=${code}%> ${n}`] });
    await change({ 'msg.properties': 'a=1\n', 'First.java': servlet('First', 'first'), 'Util.java': 'package rd;\npublic class Util { public static final String NAME = "util"; }\n' });
    await ok(rdx, /HTTP 200[^]*first msg=1/);
    await ok(['http', '/WebSample/rdu.jsp'], /HTTP 200[^]*util 1/, 0, jsp(1));
    await change({ 'First.java': null });
    await ok(rdx, /HTTP 404/);
    await change({ 'First.java': servlet('First', 'again') }); // 同じ名前で戻す。ほかのファイルは消えていない
    await ok(rdx, /HTTP 200[^]*again msg=1/);
    await change({ 'First.java': null, 'Second.java': servlet('Second', 'second') });
    await ok(rdx, /HTTP 200[^]*second msg=1/);
    // コンパイルエラーのあいだは、前に成功したクラスも動かない
    await change({ 'Second.java': servlet('Second', 'broken').replace('In.text()', 'In.nothing()') });
    await ok(rdx, /コンパイルエラーのあるクラスは配備されていません[^]*HTTP 404/);
    await change({ 'Second.java': servlet('Second', 'fixed') });
    await ok(rdx, /HTTP 200[^]*fixed msg=1/);
    // JSP のコンパイラは使い回している。足したメソッド・クラス・パッケージが見え、消したクラスは見えない
    await change({ 'Util.java': 'package rd;\npublic class Util { public static final String NAME = "util"; public static String more() { return "more"; } }\n' });
    await ok(['http', '/WebSample/rdu.jsp'], /HTTP 200[^]*more 3/, 0, jsp(3, 'rd.Util.more()'));
    await ok(['http', '/WebSample/rdu.jsp'], /HTTP 500[^]*rd\.sub/, 0, jsp(4, 'rd.sub.Late.text()'));
    await change({ 'sub/Late.java': 'package rd.sub;\npublic class Late { public static String text() { return "late"; } }\n' });
    await ok(['http', '/WebSample/rdu.jsp'], /HTTP 200[^]*late 5/, 0, jsp(5, 'rd.sub.Late.text()'));
    await change({ 'sub/Late.java': null });
    // JSP の書き間違いは、どこが悪いかまで画面に出る（日付を使う JSP でも）
    for (const c of ['nothing.here()', 'java.time.LocalDate.now().nothing()']) await ok(['http', '/WebSample/rdu.jsp'], /HTTP 500[^]*Unable to compile class for JSP[^]*nothing/, 0, jsp(6, c));
    await change({ 'Util.java': null });
    await ok(['http', '/WebSample/rdu.jsp'], /HTTP 500[^]*シンボルを見つけられません/, 0, jsp(2));
    await change({ 'Second.java': null, 'msg.properties': null });
    await t.page.evaluate(() => window.ide.workspace.apply(new Map([['WebSample/src/main/webapp/rdu.jsp', undefined]])));
    await ok(rdx, /HTTP 404/); // 片付けの分の配備を済ませてから、次を数える

    // 同じ日付で繰り返しても、配備は増えない
    const F = 'WebSample/test/D.scenario';
    const text = 'case A --today 2027-01-12\n  open /WebSample/rd.jsp --has boot=2027-01-12\n';
    const n = await count();
    for (let i = 0; i < 3; i++) await ok(['scenario', F, '--no-evidence'], /1 件: OK 1/, 0, i ? {} : { edit: [F, text] });
    assert.equal(await count(), n + 1);
    // 画面を使うときに、本当の日付で読み込み直す
    await page.evaluate(() => { document.querySelector('.browser iframe, iframe').contentWindow.location.reload(); });
    await page.waitForFunction((d) => [...document.querySelectorAll('iframe')].some((f) => f.contentDocument?.body?.textContent.includes(`boot=${d}`)), real, { timeout: 15000 });
    assert.equal(await count(), n + 2);

    // web.xml の間違いを直せば、また配備できる（読む部品を使い回しているので、前の間違いが残らないこと）
    const xml = await page.evaluate((p) => window.ide.workspace.read(p), X);
    const good = xml ?? '<?xml version="1.0" encoding="UTF-8"?>\n<web-app xmlns="https://jakarta.ee/xml/ns/jakartaee" version="6.1"></web-app>\n';
    const put = (s) => page.evaluate(([p, v]) => window.ide.workspace.apply(new Map([[p, v]])), [X, s]);
    for (let i = 0; i < 2; i++) {
      await put(good.replace('</web-app>', '<context-param><param-name>a</web-app>'));
      await ok(['http', '/WebSample/rd.jsp'], /配備できませんでした[^]*restart/, 1);
      await put(good.replace('</web-app>', `<context-param><param-name>a</param-name><param-value>${i}</param-value></context-param></web-app>`));
      await ok(['http', '/WebSample/rd.jsp'], /boot=/);
    }

    // 直す前は、35 回目で必ず壊れた
    const failed = await page.evaluate(async () => {
      const s = await import('./js/servers.js');
      const ws = window.ide.workspace;
      const f = 'WebSample/src/main/java/rd/Boot.java';
      const code = ws.read(f);
      for (let i = 1; i <= 60; i++) {
        await ws.apply(new Map([[f, `${code}// ${i}\n`]]));
        if (!await s.prepare('WebSample')) return `${i} 回目: ${s.serverConsole().text.slice(-1500)}`;
      }
      return '';
    });
    assert.equal(failed, '');
    await ok(['http', '/WebSample/rd.jsp'], /boot=/);
  },

  /** 証跡を Excel にまとめる。XLSX=パス を付けると、できたものを書き出す（openpyxl などで確かめるため） */
  async excel(t) {
    const { page } = t;
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    await t.write('WebSample/src/main/webapp/xl.jsp', `<%@ page contentType="text/html; charset=UTF-8" import="java.sql.*"%><!DOCTYPE html><title>xl</title><h1>備品 &lt;一覧&gt;</h1><%
request.setCharacterEncoding("UTF-8");
if (request.getMethod().equals("POST")) { Class.forName("com.mysql.cj.jdbc.Driver"); try (Connection c = DriverManager.getConnection("jdbc:mysql://localhost:3306/xl", "root", ${JSON.stringify(PASSWORD)}); Statement s = c.createStatement()) { s.executeUpdate("INSERT INTO item (name, memo) VALUES ('追加', NULL)"); s.executeUpdate("UPDATE item SET memo = '変更後' WHERE id = 1"); s.executeUpdate("DELETE FROM item WHERE id = 2"); } out.print("<p>登録しました</p>"); } %><form method="post"><button>登録</button></form><div style="height:1500px">長い画面</div>`);
    await ok(['sql', `CREATE DATABASE xl; USE xl; CREATE TABLE item (id INT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(50), memo VARCHAR(200)); INSERT INTO item (name, memo) VALUES ('=1+1', '1 行目\n2 行目 <&> _x0041_'), ('消える', 'もと')`], /OK|row/i);
    await ok(['db', 'save', 'start', '--db', 'xl'], /start/);
    const F = 'WebSample/test/XL.scenario';
    const text = `set --db xl --table item --restore start
case X-01 登録できる
  open /WebSample/xl.jsp
  shot
  click 登録 --has 登録しました
  shot 登録後 --visible
  expect-db +1 ~1 -1
case X-02 直接送る --today 2027-01-12
  http GET /WebSample/xl.jsp --has 備品
  http POST /WebSample/xl.jsp -d "password=himitsu999"
case [X]-03-${'なが'.repeat(16)} 名前が長い
  expect-db 0
case [X]-03-${'なが'.repeat(16)}2 名前が重なる
  expect-db 0
`;
    await ok(['excel', 'WebSample/test/XL.scenario'], /見つかりません/, 2);
    await ok(['scenario', F, '--force'], /4 件: OK 4/, 0, { edit: [F, text] });
    const said = await ok(['excel', F], /作りました: WebSample\/evidence\/XL\.xlsx[^]*4 件: OK 4、NG 0、実行できなかったもの 0。画像 2/);
    assert.doesNotMatch(said, /写しきれていません/);
    await ok(['excel', F], /もうあります[^]*--force/, 2);
    const get = (path = 'WebSample/evidence/XL.xlsx') => page.evaluate(async (file) => {
      const b = window.ide.workspace.read(file);
      const { readZip } = await import('./js/zip.js');
      const files = await readZip(b);
      const all = [...files].filter(([k]) => k.endsWith('.xml')).map(([, v]) => new TextDecoder().decode(v)).join('\n');
      let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
      return { names: [...files.keys()], all, sheet1: new TextDecoder().decode(files.get('xl/worksheets/sheet1.xml')), files: Object.fromEntries([...files].filter(([k]) => k.endsWith('.xml')).map(([k, v]) => [k, new TextDecoder().decode(v)])), b64: btoa(s) };
    }, path);
    const x = await get();
    if (process.env.XLSX) (await import('node:fs')).writeFileSync(process.env.XLSX, Buffer.from(x.b64, 'base64'));
    assert.equal(x.names.filter((f) => f.startsWith('xl/media/')).length, 2);
    assert.equal(x.names.filter((f) => f.startsWith('xl/worksheets/sheet')).length, 5);
    assert.ok(!x.all.includes('himitsu999'));
    assert.match(x.all, /_x005F_x0041_/);
    assert.match(x.sheet1, /item：追加 1 件（id 3）\nitem：書き換え 1 件（id 1）\nitem：削除 1 件（id 2）/);
    // 仕様書がなければ、そこから来る列はない
    assert.ok(!x.sheet1.includes('観点'));
    // 値の中の改行も 1 つのセルに入り、変わったところに色が付く
    const sheet2 = x.files['xl/worksheets/sheet2.xml'];
    assert.match(sheet2, /1 行目\n2 行目 &lt;&amp;&gt; _x005F_x0041_</);
    assert.match(sheet2, /1\. \/WebSample\/xl\.jsp を開く\n2\. 「登録」を押す/);
    assert.match(sheet2, /2\. 「登録」を押したあと　（X-01_登録後\.png）/);
    assert.match(x.files['xl/worksheets/sheet3.xml'], /本文: password=＊＊＊/);
    // PC のフォルダーにも出ている
    await page.waitForFunction(() => !window.ide.folder.problem);

    // 仕様書の表と合わせて、2 冊にする
    await t.write('WebSample/docs/01.md', '# 01 画面　見本（WebSample）\n\n## 5. メッセージ\n\n| 番号 | 文 |\n|---|---|\n| I-01 | 登録しました |\n\n## 6. item（備品）\n\n## 7. 対象機能\n\n| 機能 | URL | 部品 |\n|---|---|---|\n| 登録 | /xl.jsp | xl.jsp |\n');
    await ok(['excel', F, '--spec', 'WebSample/docs'], /仕様書に、このシナリオのケースがありません/, 2);
    await t.write('WebSample/docs/02.md', `# 02 テスト

## 1. 表紙

| 項目 | 内容 |
|---|---|
| 目的 | つないで動くことを<br>確かめる |

## 2. テストデータ

**社員**

| ID | パスワード | 役割 |
|---|---|---|
| yamada | himitsu999 | 社員 |

## 3. ケース

### 登録（ADD）　admin で行う

| No | 観点 | テスト項目 | 操作 | 期待結果 | 根拠 |
|---|---|---|---|---|---|
| X-01 | 正常 | 登録 | 登録する | I-01。\`a|b\` が（1。2）出る | R-01、R-02 |
| X-09 | 異常 | まだ | あとでする | E-99 | R-03 |

### 直接

| No | 観点 | テスト項目 | 操作 | 期待結果 | 根拠 |
|---|---|---|---|---|---|
| X-02 | 異常 | 直接送る | 送る | 200 | R-03 |

| No | 期待結果 |
|---|---|
| UT-01 | 別の段階 |
`);
    const two = await ok(['excel', F, '--spec', 'WebSample/docs', '--by', '確認 太郎'], /作りました: WebSample\/evidence\/XLエビデンス_WebSample\.xlsx[^]*作りました: WebSample\/evidence\/XL仕様書_WebSample\.xlsx/);
    assert.match(two, /シナリオにないケース（未実施として入れました）: X-09/);
    assert.match(two, /仕様書にないケース（期待結果が空です）: \[X\]-03/);
    const e = await get('WebSample/evidence/XLエビデンス_WebSample.xlsx');
    assert.match(e.files['xl/worksheets/sheet2.xml'], /・「登録しました」（I-01）\n・a\|b が（1。2）出る</);
    assert.match(e.sheet1, /備品：追加 1 件（id 3）/);
    const p = await get('WebSample/evidence/XL仕様書_WebSample.xlsx');
    if (process.env.XLSX) for (const [b, k] of [[e, 'e'], [p, 's']]) (await import('node:fs')).writeFileSync(process.env.XLSX.replace(/\.xlsx$/, `-${k}.xlsx`), Buffer.from(b.b64, 'base64'));
    assert.match(p.files['xl/workbook.xml'], /表紙.*対象機能.*テストケース.*テストデータ.*本データ.*確認事項/);
    assert.match(p.sheet1, /WebSample（見本）[^]*つないで動くことを\n確かめる/);
    assert.match(p.files['xl/worksheets/sheet2.xml'], /\/xl\.jsp[^]*COUNTIFS/);
    assert.match(p.files['xl/worksheets/sheet3.xml'], /X-09[^]*あとでする/);
    assert.match(p.files['xl/worksheets/sheet5.xml'], /yamada/);
    assert.ok(!p.all.includes('UT-01') && !p.all.includes('himitsu999'));

    // コードを変えたら、作らない。失敗したケースも、理由を付けて入る
    await t.write('WebSample/src/main/webapp/xl2.jsp', 'x');
    await ok(['excel', F, '--force'], /合わない証跡があるので、作っていません[^]*撮り直しが必要: 4 件/, 1);
    await ok(['scenario', F, '--force'], /4 件: OK 3、NG 1/, 1, { edit: [F, text.replace('--has 備品', '--has ない文字')] });
    await ok(['excel', F, '--force'], /4 件: OK 3、NG 1[^]*合格していないケースも/);
    assert.match((await get()).sheet1, /出力に「ない文字」がありません/);
  },

  /** カバレッジの、前回との差 */
  async difference(t) {
    const { page } = t;
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    const D = 'HelloJava/src/df/D.java';
    const code = `package df;
public class D {
	public static void main(String[] args) {
		int n = args.length;
		if (n == 0) {
			System.out.println("0");
		}
		if (n == 2) {
			System.out.println("2");
			System.out.println("two");
		}
	}
}
`;
    const run = (flag, want, more = [], edit) => ok(['run', flag, D, ...more], want, 0, edit ? { edit } : {});
    assert.doesNotMatch(await run('--coverage', /カバレッジ/, [], [D, code]), /前回/); // C-5
    await run('--coverage', /=====\n前回から: 変わりなし（4 \/ \d+ 文）\n全体/); // C-1
    // C-2・C-3
    const r = await run('--coverage-add', /前回から: ＋2 文（4 → 6 \/ \d+）\n/, ['x', 'y']);
    assert.match(r, /  新しく通った行: HelloJava\/src\/df\/D\.java: 5（if が成り立たない側）, 9-10\n  通らなくなった行: なし\n/);
    // 動かしたものが違えば、数だけ
    assert.doesNotMatch(await run('--coverage', /前回から: −2 文（6 → 4 \/ \d+）[^\n]*動かしたものが違う/), /通らなくなった行/);
    // 同じ動かし方で、通る行が減った（引数は題名に出ない）
    await run('--coverage', /新しく通った行: [^\n]*9-10\n  通らなくなった行: HelloJava\/src\/df\/D\.java: 6, 8（if が成り立たない側）\n/, ['x', 'y']);
    await run('--coverage', /前回から: 変わりなし[\s\S]*内容が変わったので、比べていないファイル: HelloJava\/src\/df\/D\.java/, [], [D, code + '\n']); // C-4
    const one = await ok(['coverage', 'D.java'], /D\.java/);
    assert.doesNotMatch(one, /前回/);
  },

  /** いまのコードと合わない証跡（scenario --stale） */
  async stale(t) {
    const { page } = t;
    const W = 'WebSample/src/main/webapp/';
    await t.write(W + 'p.jsp', '<%@ page contentType="text/html; charset=UTF-8"%><!DOCTYPE html><title>p</title><p>はい</p><form action="p.jsp"><label>合言葉 <input type="password" name="q"></label><button>送る</button></form>');
    await t.write('WebSample/test/make.sql', 'SELECT 1;');
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    const F = 'WebSample/test/S.scenario';
    const E = 'WebSample/evidence/S/';
    const read = (p) => page.evaluate((x) => window.ide.workspace.read(x), p);
    const all = () => page.evaluate((d) => JSON.stringify(window.ide.workspace.under(d).map((p) => [p, String(window.ide.workspace.read(p))])), E);
    await ok(['sql', 'CREATE DATABASE st; USE st; CREATE TABLE a (id INT PRIMARY KEY); INSERT INTO a VALUES (1)'], /1 row/);
    await ok(['db', 'save', 'base', '--db', 'st'], /1 行/);
    const text = `set --db st --restore base
before
  open /WebSample/p.jsp
state 二 --restore base
  sql -f WebSample/test/make.sql
case A-1 一つめ
  expect はい
  fill 合言葉 kn8z
case A-2
  http GET /WebSample/p.jsp --has はい
case A-3 --restore 二
  expect はい
`;
    const stale = async (want, ids, edit) => {
      const r = await ok(['scenario', F, '--stale'], want, ids.length ? 1 : 0, edit ? { edit } : {});
      assert.deepEqual([...r.matchAll(/^ {2}(A-\d) {2}/gm)].map((m) => m[1]), ids, r);
      return r;
    };
    const ALL = ['A-1', 'A-2', 'A-3'];
    await stale(/撮り直しが必要: 3 件（3 件中）[\s\S]*証跡がない/, ALL, [F, text]);
    assert.equal(await all(), '[]');
    await ok(['scenario', F], /3 件: OK 3/);
    const kept = await all();
    await stale(/^撮り直しが必要: 0 件（3 件中）\n$/, []); // S-1
    assert.equal(await all(), kept);

    // S-2・S-3・S-4
    const J = 'WebSample/src/main/java/servlet/HelloServlet.java';
    const java = await read(J);
    await stale(/コードが変わった: servlet\/HelloServlet\.java/, ALL, [J, java + '// x\n']);
    await ok(['scenario', F, 'A-2', '--force'], /1 件: OK 1/);
    assert.equal(Object.keys(JSON.parse(await read(E + 'results.json')).sources).length, 2);
    await stale(/2 件（3 件中）/, ['A-1', 'A-3']);
    await stale(/1 件（3 件中）/, ['A-2'], [J, java]);
    // 出たものだけを撮り直す。使わなくなった一覧は消える
    await ok(['scenario', F, '--stale', '--force'], /1 件（3 件中）[\s\S]*OK {4}A-2[\s\S]*1 件: OK 1/);
    assert.equal(Object.keys(JSON.parse(await read(E + 'results.json')).sources).length, 1);
    await ok(['scenario', F, '--stale', '--force'], /^撮り直しが必要: 0 件/);
    await ok(['scenario', F, '--stale', '--no-evidence'], /--stale に付けられるのは/, 2);

    // S-5。増えたとき、なくなったときも
    for (const [f, body] of [[W + 'p.jsp', 'x'], [W + 'new.css', 'a{}'], [W + 'WEB-INF/web.xml', '<web-app/>'], [W + 'WEB-INF/lib/x.jar', 'PK']]) {
      const before = await read(f);
      await stale(new RegExp(`コードが変わった: ${f.slice(W.length)}`), ALL, [f, body]);
      await page.evaluate(async ([p, b]) => { if (b === undefined) await window.ide.workspace.remove(p); else await window.ide.workspace.write(p, b); await window.ide.folder.sync(); }, [f, before]);
    }
    await stale(/0 件/, []);

    // S-6・S-7
    await stale(/手順が変わった/, ['A-1'], [F, text.replace('kn8z', 'kn8y')]); // パスワードだけの変更
    await stale(/手順が変わった/, ALL, [F, text.replace('p.jsp\n', 'p.jsp?x=1\n')]);
    await stale(/手順が変わった/, ['A-3'], [F, text.replace('  sql -f', '  sql "SELECT 2"\n  sql -f')]);
    await stale(/0 件/, [], [F, '# 注釈\n\n' + text.replace('case A-2', '\n# 二つめ\ncase A-2')]);
    await stale(/手順が変わった/, ['A-3'], ['WebSample/test/make.sql', 'SELECT 3;']);
    await stale(/0 件/, [], ['WebSample/test/make.sql', 'SELECT 1;']);
    await stale(/0 件/, [], ['WebSample/docs/a.md', 'x']);
    await ok(['sql', '--db', 'st', 'INSERT INTO a VALUES (2)'], /1 row/);
    await ok(['db', 'save', 'base', '--db', 'st', '--force'], /2 行/);
    await stale(/データが変わった: base/, ALL);
    await ok(['scenario', F, '--stale', '--force'], /3 件: OK 3/);

    // S-8・S-9。証跡のファイルが欠けたときと、鍵がないとき
    await ok(['scenario', F, '--stale'], /0 件（2 件中）\nシナリオにないケース: A-1/, 0, { edit: [F, text.replace(/case A-1[^]*?(?=case A-2)/, '')] });
    const json = await read(E + 'results.json');
    assert.doesNotMatch(json, /kn8z/);
    const bare = await page.evaluate(async () => { const f = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 24); return [await f('kn8z')]; });
    assert.ok(!json.includes(bare[0]));
    await page.evaluate((p) => window.ide.workspace.remove(p), E + 'A-2_http_1.txt');
    await stale(/証跡のファイルがない: A-2_http_1\.txt/, ['A-2'], [F, text]);
    await page.evaluate(async () => { await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle('work')).getDirectoryHandle('.java-ide')).removeEntry('evidence.key'); });
    await stale(/evidence\.key/, ALL);
    // 前の形の results.json
    await page.evaluate(async (p) => { const w = window.ide.workspace; const o = JSON.parse(w.read(p)); for (const c of o.cases) delete c.made; delete o.sources; await w.write(p, JSON.stringify(o)); await window.ide.folder.sync(); }, E + 'results.json');
    await stale(/印を付ける前の証跡/, ALL);
  },

  /** カバレッジの判定の細かいところと、ケースの間の Cookie。全部確かめてから、だめだったものをまとめて出す */
  async gaps(t) {
    const { page } = t;
    const { ask, ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    const bad = [];
    const soft = async (name, job) => { try { await job(); } catch (e) { bad.push(`■ ${name}\n${e.message.slice(0, 1500)}`); } };

    // 条件の途中で例外が出た if は、成り立ったことにしない
    const G = 'HelloJava/src/gp/G.java';
    await t.write(G, `package gp;
public class G {
	static int boom(int n) { if (n > 0) throw new IllegalStateException(); return 0; }
	static void a(int n) {
		if (boom(n) == 0) {
			System.out.println("a");
		}
	}
	static void b(int n) {
		if (n > 0) System.out.println("b");
		if (n > 1) { }
	}
	public static void main(String[] args) {
		int n = args.length;
		if (n == 0) { b(5); try { a(1); } catch (IllegalStateException e) { System.out.println("x"); } }
		else { a(0); b(0); }
	}
}
`);
    await soft('条件の例外', async () => {
      const r = await ok(['run', '--coverage', G], /===== カバレッジ/);
      assert.match(r, /5\| if \(boom\(n\) == 0\) \{　← この if は、条件の途中で例外が出て、成り立つかどうかが決まっていない/);
      assert.match(r, /10\| if \(n > 0\) System\.out\.println\("b"\);　← この if は、いつも成り立っていた/);
      assert.match(r, /11\| if \(n > 1\) \{ \}　← この if は、いつも成り立っていた/);
    });
    // 前の記録に足す
    await soft('合算', async () => {
      const r = await ok(['run', '--coverage-add', G, 'x'], /===== カバレッジ: run HelloJava\/src\/gp\/G\.java ＋ run HelloJava\/src\/gp\/G\.java =====\n[^]*100%  HelloJava\/src\/gp\/G\.java（15 \/ 15）\n/);
      assert.deepEqual(r.match(/^ +\d+\|.*←.*$/gm).map((l) => l.trim().slice(0, 2)), ['5|']); // boom は 0 しか返さない
    });
    await soft('使い方の間違いで、前の記録は消えない', async () => {
      await ok(['run', '--coverage', 'Nai.java'], /Nai/, 2);
      await ok(['coverage'], /G\.java（15 \/ 15）/);
    });
    await soft('別のプロジェクトを足す', async () => {
      const r = (await ask(['test', '--coverage-add', 'JUnitSample'])).text;
      assert.match(r, /G\.java（/);
      assert.match(r, /Price\.java（/);
    });
    await soft('変わったファイルは、足さない', async () => {
      await t.write(G, (await page.evaluate((p) => window.ide.workspace.read(p), G)) + '\n');
      const r = (await ask(['test', '--coverage-add', 'JUnitSample'])).text;
      assert.doesNotMatch(r, /G\.java（/);
      assert.match(r, /内容が変わったので、前の記録を外したファイル: HelloJava\/src\/gp\/G\.java/);
    });
    await soft('足す元がない', async () => {
      await ok(['coverage', 'clear'], /消しました/);
      await ok(['run', '--coverage-add', G], /足す元の記録がありません/, 2);
    });

    // http でログインしたケースの Cookie が、次のケースにも、次の実行にも残らない
    await t.write('WebSample/src/main/java/gp/S.java', `package gp;
import java.io.IOException;
import jakarta.servlet.annotation.WebServlet;
import jakarta.servlet.http.*;
@WebServlet("/gp")
public class S extends HttpServlet {
	@Override protected void doGet(HttpServletRequest q, HttpServletResponse p) throws IOException {
		p.setContentType("text/plain; charset=UTF-8");
		String had = q.getSession(false) == null ? "new" : "old";
		if (q.getParameter("in") != null) q.getSession();
		p.getWriter().print(had);
	}
}
`);
    await t.write('WebSample/src/main/java/gp/F.java', `package gp;
import java.io.IOException;
import jakarta.servlet.*;
import jakarta.servlet.annotation.WebFilter;
import jakarta.servlet.http.*;
@WebFilter("/gp")
public class F extends HttpFilter {
	@Override protected void doFilter(HttpServletRequest q, HttpServletResponse p, FilterChain c) throws IOException, ServletException {
		String uri = q.getRequestURI();
		c.doFilter(q, p);
	}
}
`);
    await soft('http の Cookie', async () => {
      const S = 'WebSample/test/G.scenario';
      await ok(['http', '/WebSample/gp?in=1'], /new/);
      await ok(['http', '/WebSample/gp'], /old/);
      const text = 'case G-1\n  http GET /WebSample/gp?in=1 --has new\n  http GET /WebSample/gp --has old\ncase G-2\n  http GET /WebSample/gp --has new\n';
      await ok(['scenario', S, '--no-evidence'], /2 件: OK 2/, 0, { edit: [S, text] });
    });
    // カバレッジのあとでも、debug で記録できる
    await soft('debug とカバレッジの行き来', async () => {
      const see = /F\.doFilter[^\n]*\n\s+9\| String uri/;
      await ok(['debug', 'F.java#doFilter', 'http', '/WebSample/gp'], see);
      assert.match((await ask(['scenario', 'WebSample/test/G.scenario', '--no-evidence', '--coverage', 'G-1'])).text, /カバレッジ/);
      await ok(['debug', 'F.java#doFilter', 'http', '/WebSample/gp'], see);
      await ok(['debug', 'F.java#doFilter', 'open', '/WebSample/gp'], see);
    });
    assert.equal(bad.join('\n'), '');
  },

  async trace(t) {
    const { page } = t;
    const J = 'WebSample/src/main/java/tr/';
    await t.write(J + 'Item.java', 'package tr;\npublic class Item {\n\tprivate String name;\n\tprivate int price;\n\tprivate String password = "himitsu";\n\tpublic Item(String name, int price) { this.name = name; this.price = price; }\n\tpublic String getName() { return name; }\n\tpublic int getPrice() { return price; }\n\t@Override public String toString() { throw new IllegalStateException("呼ばないで"); }\n}\n');
    await t.write(J + 'ItemDao.java', `package tr;
import java.sql.*;
import java.util.*;
public class ItemDao {
	private Connection open() throws SQLException {
		return DriverManager.getConnection("jdbc:mysql://localhost:3306/tr", "root", ${JSON.stringify(PASSWORD)});
	}
	public int insert(Item item) throws SQLException {
		String sql = "INSERT INTO item (name, price) VALUES (?, ?)";
		try (Connection c = open(); PreparedStatement p = c.prepareStatement(sql)) {
			p.setString(1, item.getName());
			p.setInt(2, item.getPrice());
			int rows = p.executeUpdate();
			return rows;
		}
	}
	public List<Item> all() {
		List<Item> list = new ArrayList<>();
		try (Connection c = open(); Statement s = c.createStatement(); ResultSet r = s.executeQuery("SELECT name, price FROM item ORDER BY id")) {
			while (r.next()) {
				list.add(new Item(r.getString(1), r.getInt(2)));
			}
			s.executeQuery("SELECT * FROM nai");
		} catch (SQLException e) {
			// 握りつぶす
		}
		return list;
	}
}
`);
    await t.write(J + 'ItemServlet.java', `package tr;
import java.io.IOException;
import jakarta.servlet.annotation.WebServlet;
import jakarta.servlet.http.*;
@WebServlet("/items")
public class ItemServlet extends HttpServlet {
	private final ItemDao dao = new ItemDao();
	@Override protected void doGet(HttpServletRequest q, HttpServletResponse p) throws IOException {
		if (q.getSession().getAttribute("n") == null) q.getSession().setAttribute("n", 0);
		p.setContentType("text/html; charset=UTF-8");
		p.getWriter().print("<title>i</title><h1>" + q.getSession().getAttribute("n") + " 回登録、" + dao.all().size() + " 件</h1><form method='post'><label>名前 <input name='name'></label><label>暗号 <input type='password' name='pw'></label><button>登録</button></form>");
	}
	@Override protected void doPost(HttpServletRequest q, HttpServletResponse p) throws IOException {
		q.setCharacterEncoding("UTF-8");
		String name = q.getParameter("name");
		int price = name.length() * 100;
		try {
			dao.insert(new Item(name, price));
		} catch (java.sql.SQLException e) {
			throw new RuntimeException("登録できません", e);
		}
		q.getSession().setAttribute("n", (Integer) q.getSession().getAttribute("n") + 1);
		p.sendRedirect("items");
	}
}
`);
    await t.write('HelloJava/src/tr/Loop.java', 'package tr;\npublic class Loop {\n\tpublic static void main(String[] args) {\n\t\tint sum = 0;\n\t\tfor (int i = 1; i <= 3; i++) {\n\t\t\tsum += i;\n\t\t}\n\t\tint[] a = {1, 2};\n\t\tString s = null;\n\t\tSystem.out.println("合計 " + sum);\n\t\tSystem.out.println(s.length());\n\t}\n}\n');
    const { ask, ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);

    // main。行と変数、変わったものだけ、例外
    let r = await ok(['debug', 'Loop.java:5-11', 'run', 'HelloJava/src/tr/Loop.java'], /合計 6/, 1);
    assert.match(r, /===== 動きの記録 =====\nLoop\.main　HelloJava\/src\/tr\/Loop\.java\n +5\| for \(int i = 1; i <= 3; i\+\+\) \{\n +args = String\[0\]\n +sum = 0\n +6\| sum \+= i;\n +i = 1\n +6\| sum \+= i;\n +sum = 1\n +i = 2\n/);
    assert.match(r, /s = null\n +11\| System\.out\.println\(s\.length\(\)\);\n +× 例外 java\.lang\.NullPointerException[^\n]*Loop\.java:11/);
    await ok(['debug', 'Loop.java:6', '--limit', '1', 'run', 'HelloJava/src/tr/Loop.java'], /残り \d+ 回は省きました/, 1);
    await ok(['debug', 'Loop.java:7', 'run', 'HelloJava/src/tr/Loop.java'], /通らなかった場所: Loop\.java:7/, 1);
    for (const [a, want] of [[['Nai.java', 'run', 'x'], /見つかりません/], [['Loop.java:99', 'run', 'x'], /行の番号が違います/], [['status'], /使い方/], [['a.jsp:3', 'http', '/'], /\.java だけ/]]) await ok(['debug', ...a], want, 2);

    r = (await ask(['debug', 'PriceTest.java', 'test', 'JUnitSample'])).text;
    assert.match(r, /===== 動きの記録 =====\n(PriceTest|.*PriceTest)[\s\S]*\d+\| /);

    // Web。SQL は値・件数・場所つき。ログイン中のセッションは残る
    await ok(['sql', "CREATE DATABASE tr; USE tr; CREATE TABLE item (id INT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(5) NOT NULL, price INT); INSERT INTO item (name, price) VALUES ('一', 1), (NULLIF('二','x'), NULL)"], /2 rows/);
    await ok(['open', '/WebSample/items'], /0 回登録、2 件/);
    await ok(['fill', '名前', '本'], /本/);
    r = await ok(['debug', 'click', '登録'], /1 回登録、3 件/);
    assert.match(r, /◆ SQL 1（ItemDao\.java:13）: INSERT INTO item \(name, price\) VALUES \('本', 100\)\n +→ 1 行（振られた番号 3）（\d+ ms）/);
    assert.match(r, /SELECT name, price FROM item ORDER BY id\n +→ 3 件（\d+ ms）\n +name="一", price="1"\n +name="二", price=NULL\n/);
    assert.match(r, /× SQL 3[^\n]*SELECT \* FROM nai\n +→ エラー 1146/);
    assert.match(r, /× 例外 [\w.]*SQLSyntaxErrorException: Table 'tr\.nai' doesn't exist（ItemDao\.all、ItemDao\.java:23）/);
    await ok(['fill', '名前', '雑誌', '暗号', 'zasshi-pw'], /＊/);
    r = await ok(['debug', 'tr/ItemDao.java#insert', 'ItemServlet.java:16-19', 'click', '登録'], /4 件/);
    assert.match(r, /2 回登録/, 'セッションが消えた');
    assert.match(r, /16\| int price = name\.length\(\) \* 100;\n[\s\S]*name = "雑誌"[\s\S]*ItemDao\.insert[^\n]*\n[\s\S]*item = Item\{name="雑誌", price=200, password=＊＊＊\}[\s\S]*INSERT INTO[^\n]*'雑誌', 200\)[\s\S]*14\| return rows;\n +rows = 1/);
    r = await ok(['debug', 'http', 'POST', '/WebSample/items', '-d', 'name=' + encodeURIComponent('長すぎる名前')], /HTTP 500/);
    assert.match(r, /エラー 1406[\s\S]*× 例外 [\w.]*MysqlDataTruncation[\s\S]*× 例外 java\.lang\.RuntimeException: 登録できません（ItemServlet\.doPost、ItemServlet\.java:20）\n +原因: /);

    // scenario の失敗には、記録が付く。成功には付かない。パスワードは残らない
    const S = 'WebSample/test/T.scenario';
    await ok(['scenario', S], /動きの記録（最後の 15 行）[\s\S]*INSERT INTO item[\s\S]*\n2 件: OK 1、NG 1、/, 1, { edit: [S, 'case T-1\n  open /WebSample/items\n  fill 名前 絵本 暗号 絵本\n  fill 名前 himitu1 暗号 himitu1\n  click 登録 --status 500\n  expect ない --timeout 0.1\ncase T-2\n  open /WebSample/items\n'] });
    const ev = await page.evaluate(() => window.ide.workspace.under('WebSample/evidence/T').map((p) => [p.split('/').pop(), p.endsWith('.png') ? '' : window.ide.workspace.read(p)]));
    assert.ok(ev.some(([n]) => n === 'T-1_trace.txt') && !ev.some(([n]) => n === 'T-2_trace.txt'), ev.map(([n]) => n).join());
    const kept = ev.find(([n]) => n === 'T-1_trace.txt')[1];
    assert.match(kept, /'＊＊＊', 700/);
    assert.doesNotMatch(kept, /himitu1/);
    r = await ok(['debug', 'tr/ItemDao.java#all', 'scenario', S, 'T-2', '--no-evidence'], /T-2[\s\S]*ItemDao\.all[\s\S]*list = ArrayList\(\d\)/);
    assert.equal(await page.evaluate(async () => (await import('./js/trace.js')).recorder.on), false);
  },

  async recover(t) {
    const { page } = t;
    await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    const at = async (p, f, ...a) => p.evaluate(`(async (...a) => { const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('work'); const d = await root.getDirectoryHandle('.java-ide', { create: true }); return (${f})(d, ...a); })(${a.map((x) => JSON.stringify(x)).join(',')})`);
    const send = (id, args) => at(page, async (d, i, a) => { const w = await (await (await d.getDirectoryHandle('requests', { create: true })).getFileHandle(i + '.req', { create: true })).createWritable(); await w.write(JSON.stringify({ args: a })); await w.close(); }, id, args);
    const read = (p, name) => at(p, async (d, n) => { let x = d; const parts = n.split('/'); for (const s of parts.slice(0, -1)) x = await x.getDirectoryHandle(s); return (await (await x.getFileHandle(parts.at(-1))).getFile()).text(); }, name).catch(() => null);
    const answer = async (id, s = 70) => { for (let i = 0; i < s * 5; i++) { const code = await read(page, `results/${id}.done`); if (code) return [Number(code), await read(page, `results/${id}.txt`)]; await page.waitForTimeout(200); } throw new Error('返事がない: ' + id); };

    // 保存していない編集があれば断る
    await page.evaluate(() => { const e = window.ide.openFile('HelloJava/src/intro/Hello.java'); e.view.dispatch({ changes: { from: 0, insert: '/' } }); });
    await send('a1', ['restart']);
    let r = await answer('a1');
    assert.equal(r[0], 1, r[1]);
    assert.match(r[1], /保存していない編集.*Hello\.java/);
    await page.evaluate(() => { const e = window.ide.workbench.active; e.view.dispatch({ changes: { from: 0, to: 1, insert: '' } }); return window.ide.commands.save(); });
    await page.waitForFunction(() => !window.ide.workbench.active.dirty);

    // ビルドが終わらなくなっても、再起動の依頼は通る。待っていた依頼にも返事が来る
    await page.evaluate(() => { window.before = true; window.ide.builder.build = () => new Promise(() => {}); });
    await send('b1', ['run', 'HelloJava/src/intro/Hello.java']);
    await page.waitForTimeout(3000);
    await send('b2', ['restart']);
    r = await answer('b1', 30);
    assert.equal(r[0], 125);
    assert.match(r[1], /再起動したので、中断/);
    r = await answer('b2');
    assert.equal(r[0], 0, r[1]);
    assert.match(r[1], /IDE を再起動しました（\d+ 秒）/);
    assert.equal(await page.evaluate(() => window.before), undefined);
    await send('c1', ['run', 'HelloJava/src/intro/Hello.java']);
    r = await answer('c1');
    assert.match(r[1], /こんにちは！/);
    // 記録は、読み込み直す前のものも残る
    await page.waitForTimeout(1500);
    const log = await read(page, 'log.txt');
    assert.match(log, /依頼 restart: 終了コード 1[\s\S]*再起動します[\s\S]*IDE のページを読み込みました[\s\S]*依頼 run: 終了コード 0/);

    // ページごと固まったら、見張りが知らせる。戻れば消える
    const other = await t.context.newPage();
    await other.goto(URL_ + 'style.css');
    page.evaluate(() => { const end = Date.now() + 40000; while (Date.now() < end); }).catch(() => {});
    let frozen = null;
    for (let i = 0; i < 40 && !frozen; i++) { await other.waitForTimeout(1000); frozen = await read(other, 'frozen.txt'); }
    assert.match(frozen ?? '', /固まっています/);
    await page.waitForFunction(() => window.ide);
    await page.waitForTimeout(4000);
    assert.equal(await read(page, 'frozen.txt'), null);
  },

  async junit(t) {
    const { page } = t;
    const view = () => page.innerText('[data-view=junit]');
    const ended = (counts) => page.waitForFunction((c) => { const x = document.querySelector('[data-view=junit]')?.innerText ?? ''; return /秒で終了/.test(x) && x.includes(c); }, counts, { timeout: 40000 }).catch(async () => { throw new Error('テストが終わらない: ' + await view()); });
    // サンプル: 1 つ失敗 → 直して再実行 → 緑
    await t.command('run', 'JUnitSample/test/shop/PriceTest.java');
    await ended('実行: 7/7');
    assert.match(await view(), /エラー: 0\s*失敗: 1[\s\S]*5000 円なら送料は 0 円[\s\S]*expected: <0> but was: <500>/);
    assert.equal(await page.getAttribute('.junit-bar', 'data-state'), 'bad');
    await page.click('.junit-trace a');
    assert.equal(await page.evaluate(() => { const v = window.ide.workbench.active.view; return v.state.doc.lineAt(v.state.selection.main.head).text.trim(); }), 'assertEquals(expected, Price.shipping(total));');
    await t.write('JUnitSample/src/shop/Price.java', await page.evaluate(() => window.ide.workspace.read('JUnitSample/src/shop/Price.java').replace('total > 5000', 'total >= 5000')));
    await page.click('[title="テストを再実行 - 失敗したものだけ"]');
    await ended('実行: 1/1');
    assert.equal(await page.getAttribute('.junit-bar', 'data-state'), 'good');

    // いろいろな書き方。JUnit は自動でビルド・パスに入り、行番号も出る
    const f = 'HelloJava/test/t/ATest.java';
    const code = (body) => `package t;\n\nimport static org.junit.jupiter.api.Assertions.*;\nimport org.junit.jupiter.api.*;\nimport org.junit.jupiter.params.ParameterizedTest;\nimport org.junit.jupiter.params.provider.*;\nclass ATest {\n${body}\n}\n`;
    await t.write(f, code(`	int n;
	@BeforeEach void before() { n++; }
	@Test void error() {
		Object o = null;
		o.toString();
	}
	@Test @Disabled("あとで") void off() { }
	@ParameterizedTest @ValueSource(ints = {1, 2}) void values(int i) { assertTrue(i > 0); }
	@ParameterizedTest @ValueSource(strings = {"a"}) @NullSource void strings(String s) { }
	@ParameterizedTest @MethodSource("list") void method(String s) { assertEquals(1, s.length()); }
	static java.util.stream.Stream<String> list() { return java.util.stream.Stream.of("a", "b"); }
	@TestFactory java.util.List<DynamicTest> made() { return java.util.List.of(DynamicTest.dynamicTest("d", () -> assertEquals(1, 1))); }
	@Test void temp(@org.junit.jupiter.api.io.TempDir java.nio.file.Path d) throws Exception { java.nio.file.Files.writeString(d.resolve("a"), "x"); }
	@Nested class Inner { @Test void deep() { assertEquals(1, n); System.out.println("deep"); } }`));
    await t.command('run', f);
    await ended('実行: 11/11（スキップ 1）');
    assert.match(await view(), /エラー: 1\s*失敗: 0[\s\S]*NullPointerException\s+at t\.ATest\.error\(ATest\.java:12\)/);
    assert.match(await t.console(), /<終了> ATest \[JUnit\][\s\S]*deep/);
    assert.match(await page.evaluate(() => window.ide.workspace.read('HelloJava/.classpath')), /path="test"[\s\S]*JUNIT_CONTAINER\/5/);

    // 終わらないテストを止める・ブレークポイントで止まる
    await t.write(f, code('\t@Test void loop() {\n\t\tint i = 0;\n\t\twhile (true) i++;\n\t}'));
    await t.command('run', f);
    await page.waitForFunction(() => window.ide.workbench && document.querySelector('[data-view=junit]').innerText.includes('loop()'), null, { timeout: 20000 });
    await page.waitForTimeout(500);
    await t.command('stop');
    await ended('実行: 0/1');
    await t.write(f, code('\t@Test void stop() {\n\t\tint i = 41;\n\t\ti++;\n\t\tassertEquals(42, i);\n\t}'));
    await t.breakpoint(f, 'i++;');
    await t.command('debug', f);
    await page.waitForFunction(() => document.querySelector('[data-view=variables]')?.innerText.includes('41'), null, { timeout: 20000 });
    await t.command('resume');
    await ended('実行: 1/1');

    // 新規作成: public メソッドごとのひな形
    await t.command('newTest', 'HelloJava/src/debug/Average.java');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.workbench.active?.path?.endsWith('AverageTest.java'));
    assert.match(await t.text(), /package debug;[\s\S]*import static org\.junit[\s\S]*class AverageTest \{[\s\S]*@Test\s+void test\(\)/);
    assert.ok(!(await page.evaluate(() => window.ide.builder.build('HelloJava'))).some((p) => p.error));

    // インポートの編成で、assertEquals の static インポートも入る
    await t.write('HelloJava/test/t/BTest.java', 'package t;\n\nclass BTest {\n\t@Test\n\tvoid a() {\n\t\tassertEquals(1, 1);\n\t}\n}\n');
    await t.command('organizeImports', 'HelloJava/test/t/BTest.java');
    await page.waitForFunction(() => /import static org\.junit\.jupiter\.api\.Assertions\.\*;\s+import org\.junit\.jupiter\.api\.Test;/.test(window.ide.workbench.active.text), null, { timeout: 20000 });
    await t.command('save');

    // Web プロジェクトのテストは、配備されない
    await t.write('WebSample/src/test/java/w/WTest.java', 'package w;\nimport org.junit.jupiter.api.*;\nclass WTest { @Test void a() { Assertions.assertNotNull(new jakarta.servlet.http.Cookie("a", "b")); } }\n');
    await t.command('run', 'WebSample/src/test/java/w/WTest.java');
    await ended('実行: 1/1');
    assert.equal(await page.getAttribute('.junit-bar', 'data-state'), 'good');
  },

  // CheerpJ のままだと、プールの shutdown でページごと固まる（java/src/ide/Pools.java）
  async threads(t) {
    const f = 'HelloJava/src/t/T.java';
    await t.write(f, main(`		try (var s = Executors.newFixedThreadPool(2)) {
			System.out.println(s.invokeAll(List.<Callable<Integer>>of(() -> 1, () -> 2)).get(1).get());
		}
		var q = Executors.newScheduledThreadPool(1);
		q.scheduleWithFixedDelay(() -> System.out.println("tick"), 0, 300, TimeUnit.MILLISECONDS);
		Thread.sleep(700);
		q.shutdownNow();
		System.out.println("scheduled " + q.awaitTermination(3, TimeUnit.SECONDS));
		var w = Executors.newWorkStealingPool();
		System.out.println(w.submit(() -> 7).get());
		w.shutdown();
		System.out.println("stealing " + w.awaitTermination(3, TimeUnit.SECONDS));`, 'import java.util.*;\nimport java.util.concurrent.*;'));
    assert.match(await t.run(f), /2\s+(tick\s+)+scheduled true\s+7\s+stealing true/);
  },

  async debug(t) {
    const f = 'HelloJava/src/debug/Average.java';
    await t.breakpoint(f, 'total +=');
    await t.command('debug', f);
    await t.page.waitForSelector('.cm-running');
    const vars = async () => { await t.page.waitForTimeout(400); return (await t.page.innerText('.vars')).replace(/\s+/g, ' '); };
    assert.match(await vars(), /total 0 i 1/);
    await t.page.locator('.vars .twist.closed').first().click();
    assert.match(await vars(), /\[0\] 60 \[1\] 70 \[2\] 80 \[3\] 90/);
    await t.page.keyboard.press('F6');
    assert.match(await vars(), /total 70 i 2/);
    await t.breakpoint(f, 'total +=');
    await t.page.keyboard.press('F8');
    await t.page.waitForFunction(() => document.querySelector('.console-page').innerText.includes('平均点: 60.0'));
  },

  async editor(t) {
    const { page } = t;
    await t.command('newClass', 'HelloJava/src/intro/Hello.java');
    await page.fill('#f-name', 'Work');
    await page.check('#f-main');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.workbench.active.title === 'Work.java');
    const pick = async () => { await page.waitForSelector('.cm-tooltip-autocomplete li'); await page.waitForTimeout(200); await page.keyboard.press('Enter'); };
    await page.keyboard.type('String s = "abc";\ns.substr');
    await pick();
    await page.keyboard.type('1);\nList<String> xs = new ArrayList<>();\nsyso');
    await pick();
    await page.keyboard.type('xs.size()');
    await page.keyboard.press('Control+Shift+O');
    await page.waitForFunction(() => window.ide.workbench.active.text.includes('import java.util.List;'));
    const code = await t.text();
    assert.ok(code.includes('import java.util.ArrayList;') && code.includes('s.substring(1);') && code.includes('System.out.println(xs.size());'), code);
    await page.evaluate(() => window.ide.workbench.active.replace('package intro;\npublic class Work\n{\npublic static void main(String[] args){\nfor(int i=0;i<3;i++){\ni+=1;}\nThread.sleep(10);\n}\n}\n'));
    await page.keyboard.press('Control+Shift+F');
    assert.ok((await t.text()).includes('\t\tfor (int i = 0; i < 3; i++) {\n\t\t\ti += 1;\n\t\t}'), await t.text());
    await page.waitForFunction(() => document.querySelector('[data-view=problems]').innerText.includes('InterruptedException'), null, { timeout: 10000 });
    await page.evaluate(() => { const e = window.ide.workbench.active; e.revealOffset(e.text.indexOf('sleep')); });
    await page.keyboard.press('Control+1');
    await page.waitForSelector('dialog .choices');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.workbench.active.text.includes('throws InterruptedException'));
    await page.waitForFunction(() => document.querySelector('[data-view=problems]').innerText.startsWith('エラー 0'), null, { timeout: 10000 });
    await t.command('rename');
    await page.fill('#f-name', 'Job');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.workbench.active?.path === 'HelloJava/src/intro/Job.java' && window.ide.workbench.active.text.includes('class Job'));
    // zip に書き出して、読み戻す
    await t.command('exportProjects');
    const [d] = await Promise.all([page.waitForEvent('download'), page.click('dialog .primary')]);
    const path = await d.path();
    await page.evaluate(() => window.ide.workspace.remove('HelloJava'));
    await t.command('openProjects');
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('dialog .primary')]);
    await fc.setFiles({ name: 'HelloJava.zip', mimeType: 'application/zip', buffer: (await import('node:fs')).readFileSync(path) });
    await page.waitForFunction(() => window.ide.workspace.isFile('HelloJava/src/intro/Job.java') && window.ide.workspace.isFile('HelloJava/.classpath'));
  },

  async jdbc(t) {
    await t.command('run', 'JdbcSample/sql/setup.sql');
    await t.page.waitForSelector('.grid td');
    assert.match(await t.run('JdbcSample/src/main/Main.java'), /SQLException: Access denied for user 'root'@'localhost'/);
    await t.page.evaluate((pw) => { const f = 'JdbcSample/src/dao/ConnectionFactory.java'; return window.ide.workspace.write(f, window.ide.workspace.read(f).replace(/PASSWORD = .*/, () => `PASSWORD = ${JSON.stringify(pw)};`)); }, PASSWORD);
    assert.match(await t.run('JdbcSample/src/main/Main.java'), /1: ノート（120円）[\s\S]*4: ふせん（150円）/);
    const f = 'JdbcSample/src/t/T.java';
    await t.write(f, main(`		try (Connection a = dao.ConnectionFactory.getConnection(); Connection b = dao.ConnectionFactory.getConnection()) {
			a.setAutoCommit(false);
			try (Statement s = a.createStatement()) { s.executeUpdate("INSERT INTO item (name, price) VALUES ('tx', 1)"); }
			System.out.println("差 " + (count(a) - count(b)));
			a.rollback();
			System.out.println("差 " + (count(a) - count(b)));
			try (Statement s = b.createStatement()) { s.executeUpdate("DELETE FROM nothing"); } catch (SQLException e) { System.out.println(e.getErrorCode() + " " + e.getSQLState()); }
			b.createStatement().execute("SELECT SLEEP(60)");
		}
	}
	static int count(Connection c) throws SQLException {
		try (Statement s = c.createStatement(); ResultSet r = s.executeQuery("SELECT COUNT(*) FROM item")) { r.next(); return r.getInt(1); }`, 'import java.sql.*;'));
    const run = t.run(f);
    await t.page.waitForFunction(() => document.querySelector('.console-page').innerText.includes('1146 42S02'), null, { timeout: 20000 });
    assert.match(await t.console(), /差 1\s+差 0/);
    await t.command('stop');
    await run;
  },

  async terminal(t) {
    const { page } = t;
    await t.command('mysqlTerminal');
    const send = async (s, want) => {
      await page.waitForFunction(() => document.querySelector('.term-prompt').textContent);
      await page.keyboard.type(s + '\n');
      await page.waitForFunction((w) => document.querySelector('.terminal').innerText.includes(w), want, { timeout: 15000 }).catch(async () => { throw new Error(`${s} → ${want} が出ない\n${await page.innerText('.terminal')}`); });
    };
    await page.waitForFunction(() => document.querySelector('.term-prompt').textContent.startsWith('Enter password'));
    await send(PASSWORD, 'Welcome to the MySQL monitor');
    await send('create database shop2; use shop2;', 'Database changed');
    await send('create table t(', '    ->');
    await send('id int primary key, name varchar(20));', 'Query OK, 0 rows');
    await send("insert into t values(1,'りんご'),(2,null);", 'Records: 2  Duplicates: 0  Warnings: 0');
    await send('select * from t;', '|  1 | りんご |\n|  2 | NULL   |');
    await send('selct 1;', 'ERROR 1064 (42000)');
    await send("show variables like 'port';", '| port          | 3306  |');
    await send('exit', 'Bye');
    await send('mysql -u root -pwrong', "ERROR 1045 (28000): Access denied for user 'root'@'localhost' (using password: YES)");
    await send('net stop mysql', '正常に停止されました');
    await send('mysql -u root', 'ERROR 2003 (HY000)');
    await send('net start mysql', '正常に開始されました');
    await send(`mysql -u root "-p${PASSWORD.replace('"', '')}"`, 'Warning');
  },

  async web(t) {
    const S = 'WebSample/src/main/java/servlet/';
    await t.command('run', S + 'HelloServlet.java');
    await t.shows('お名前');
    for (const [name, want] of [['山田 <b>', '1回目'], ['二郎', '二郎さん（2回目）']]) {
      await t.frame().fill('input[name=name]', name);
      await t.frame().click('button');
      await t.shows(want);
    }
    await t.frame().click('a');
    await t.shows('いまの時刻');
    await t.page.evaluate(() => { const f = 'WebSample/src/main/webapp/index.jsp'; return window.ide.workspace.write(f, window.ide.workspace.read(f).replace('いまの時刻', '書き換えた時刻')); });
    await t.page.waitForTimeout(2000);
    await t.page.click('.address button[title=更新]');
    await t.shows('書き換えた時刻');
    // CSS・JS・fetch が同時に来ても、全部返る
    const answers = await t.frame().evaluate(async () => {
      const all = [];
      for (let k = 0; k < 10; k++) all.push(...await Promise.all([...Array(8).keys()].map(async (i) => { const r = await fetch(`/WebSample/css/style.css?${i}`); return `${r.status} ${(await r.text()).length}`; })));
      return all;
    });
    assert.deepEqual([...new Set(answers)], [answers[0]]);
    assert.match(answers[0], /^200 [1-9]/);
    // サーブレットから JDBC。リダイレクトとブレークポイントも
    await t.write(S + 'DbServlet.java', `package servlet;
import java.io.IOException;
import java.sql.*;
import jakarta.servlet.*;
import jakarta.servlet.annotation.WebServlet;
import jakarta.servlet.http.*;
@WebServlet("/db")
public class DbServlet extends HttpServlet {
	protected void doGet(HttpServletRequest request, HttpServletResponse response) throws ServletException, IOException {
		String n = request.getParameter("n");
		if (n == null) { response.sendRedirect(request.getContextPath() + "/db?n=" + java.net.URLEncoder.encode("花子", "UTF-8")); return; }
		response.setContentType("text/html; charset=UTF-8");
		try (Connection c = DriverManager.getConnection("jdbc:mysql://localhost:3306/mysql", "root", ${JSON.stringify(PASSWORD)}); PreparedStatement s = c.prepareStatement("SELECT CONCAT(?, 'さん')")) {
			s.setString(1, n);
			ResultSet r = s.executeQuery();
			r.next();
			response.getWriter().println("<h1>" + r.getString(1) + "</h1>");
		} catch (SQLException e) { throw new ServletException(e); }
	}
}
`);
    await t.breakpoint(S + 'DbServlet.java', 's.setString');
    await t.command('debug', S + 'DbServlet.java');
    await t.page.waitForSelector('.cm-running', { timeout: 45000 });
    await t.page.waitForTimeout(400);
    assert.match(await t.page.innerText('.vars'), /花子/);
    await t.page.keyboard.press('F8');
    await t.shows('花子さん');
    await t.page.evaluate(() => window.ide.workbench.show('servers'));
    await t.page.click('.bottom .tools button[title=停止]');
    await t.page.waitForFunction(() => document.querySelector('[data-view=servers]').innerText.includes('[停止]'), null, { timeout: 15000 });
  },

  async storage(t) {
    const { page } = t;
    const query = (sql, password = PASSWORD) => page.evaluate(async ([s, pw]) => {
      const { MySQLClient } = await import('./js/mysql-client.js');
      const c = await MySQLClient.connect(window.ide.mysql, { user: 'root', password: pw });
      try { return (await c.query(s))[0].rows; } finally { c.close(); }
    }, [sql, password]);
    const up = (p) => p.waitForFunction(() => window.ide?.mysql.state === 'running', null, { timeout: 45000 });
    await query('CREATE DATABASE keep1');
    await t.write('HelloJava/src/intro/Kept.java', 'package intro;\n\nclass Kept {}\n');
    await page.evaluate(() => window.ide.mysql.save());
    await page.reload();
    await up(page);
    assert.deepEqual(await query("SHOW DATABASES LIKE 'keep%'"), [['keep1']]);
    assert.ok(await page.evaluate(() => window.ide.workspace.isFile('HelloJava/src/intro/Kept.java')));
    // 2つ目のタブは、保存しない別のデータベースになる
    const second = await t.context.newPage();
    await second.goto(URL_);
    await up(second);
    assert.equal(await second.evaluate(() => window.ide.mysql.persist), false);
    assert.deepEqual(await second.evaluate(async (pw) => {
      const { MySQLClient } = await import('./js/mysql-client.js');
      for (let i = 0; ; i++) {
        try { const c = await MySQLClient.connect(window.ide.mysql, { user: 'root', password: pw }); return (await c.query("SHOW DATABASES LIKE 'keep%'"))[0].rows; } catch (e) { if (i > 20) throw e; await new Promise((r) => { setTimeout(r, 200); }); }
      }
    }, PASSWORD), []);
    await second.close();
    // 再インストール
    await t.command('resetMySQL');
    await page.click('dialog .primary');
    await page.waitForSelector('#f-password', { timeout: 25000 });
    await page.fill('#f-password', 'new');
    await page.fill('#f-repeat', 'new');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.prefs.get('dbPassword') === 'new');
    assert.deepEqual(await query("SHOW DATABASES LIKE 'keep%'", 'new'), []);
  },
  // PC のフォルダーとの連携。選ぶ画面は自動では操作できないので、同じ API で使える OPFS のフォルダーを代わりに渡す
  async folder(t) {
    const { page } = t;
    const stub = () => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('work', { create: true }); };
    await page.evaluate(stub);
    const disk = (action, path, text) => page.evaluate(async ([a, p, x]) => {
      const parts = ('work/' + p).split('/');
      const name = parts.pop();
      let d = await navigator.storage.getDirectory();
      try {
        for (const s of parts) d = await d.getDirectoryHandle(s, { create: a === 'write' });
        if (a === 'remove') return await d.removeEntry(name, { recursive: true });
        const f = await d.getFileHandle(name, { create: a === 'write' });
        if (a === 'read') return await (await f.getFile()).text();
        const w = await f.createWritable();
        await w.write(x);
        return await w.close();
      } catch (e) { if (a === 'read' && ['NotFoundError', 'TypeMismatchError', 'NotReadableError'].includes(e.name)) return null; throw e; }
    }, [action, path, text]);
    const until = async (path, ok) => {
      const end = Date.now() + 15000;
      for (;;) {
        const x = await disk('read', path);
        if (ok(x)) return x;
        if (Date.now() > end) throw new Error(`${path} が変わらない: ${x}`);
        await page.waitForTimeout(100);
      }
    };
    const ide = (path, text) => page.waitForFunction(([p, x]) => (window.ide.workspace.read(p) ?? null) === x, [path, text], { timeout: 10000 });
    const sync = () => page.evaluate(() => window.ide.folder.sync());
    const link = async () => {
      await page.click('[data-command=claude]');
      await page.click('.claude .main');
      await page.waitForSelector('.link-plan');
    };
    const A = 'HelloJava/src/t/A.java';
    const src = (body) => `package t;\n\npublic class A {\n\tpublic static void main(String[] args) {\n\t\t${body}\n\t}\n}\n`;

    // 始める: 書き出しと、フォルダーにあるプロジェクトの取り込み
    await disk('write', 'FromDisk/src/d/D.java', 'package d;\r\n\r\nclass D {}\r\n');
    await disk('write', 'Photos/a.txt', 'プロジェクトではない');
    await t.write(A, src('System.out.println("one");'));
    await link();
    await page.check('.link-plan input[value=HelloJava]');
    await page.click('dialog .primary');
    await page.waitForSelector('.linked[data-state=linked]');
    assert.equal(await until(A, Boolean), src('System.out.println("one");'));
    await ide('FromDisk/src/d/D.java', 'package d;\n\nclass D {}\n');
    assert.equal(await page.evaluate(() => window.ide.workspace.exists('Photos')), false);
    assert.equal(await disk('read', 'JdbcSample/.project'), null);
    assert.match(await until('CLAUDE.md', Boolean), /@\.java-ide\/README\.md/);
    assert.match(await until('.java-ide/README.md', Boolean), /problems\.txt/);

    // フォルダー → IDE。開いているエディタとコンパイルエラー、AI 向けの書き出し
    await t.command('run', A);
    await until('.java-ide/console.txt', (x) => x?.includes('one'));
    await disk('write', A, src('int n = "two";'));
    await ide(A, src('int n = "two";'));
    assert.equal(await t.text(), src('int n = "two";'));
    await until('.java-ide/problems.txt', (x) => /状態: 完了[\s\S]*HelloJava\/src\/t\/A\.java:5/.test(x));
    await disk('write', A, src('System.out.println("three");'));
    await until('.java-ide/problems.txt', (x) => /状態: 完了[\s\S]*問題: 0 件/.test(x));
    assert.match(await t.run(A), /three/);
    await t.command('claude');
    await page.click(`.claude [data-path="${A}"] .path`);
    assert.match(await page.innerText('.diff-page'), /one[\s\S]*three/);

    // IDE → フォルダー。改行コードは元のまま。削除・改名・追加
    await t.write('FromDisk/src/d/D.java', 'package d;\n\nclass D { int x; }\n');
    await until('FromDisk/src/d/D.java', (x) => x === 'package d;\r\n\r\nclass D { int x; }\r\n');
    await page.evaluate(() => window.ide.workspace.rename('FromDisk/src/d', 'FromDisk/src/e'));
    await until('FromDisk/src/e/D.java', Boolean);
    await until('FromDisk/src/d/D.java', (x) => x === null);
    await disk('write', 'HelloJava/src/t/B.java', 'package t;\n\nclass B {}\n');
    await ide('HelloJava/src/t/B.java', 'package t;\n\nclass B {}\n');
    await disk('remove', 'HelloJava/src/t/B.java');
    await ide('HelloJava/src/t/B.java', null);

    // 保存していない編集とぶつかったら、上書きしないで聞く
    await t.command('claude', A);
    await page.evaluate((p) => { const e = window.ide.openFile(p); e.view.dispatch({ changes: { from: 0, insert: '// mine\n' } }); }, A);
    await disk('write', A, src('System.out.println("disk");'));
    await page.waitForFunction(() => window.ide.folder.conflicts.size === 1);
    assert.match(await page.evaluate((p) => window.ide.openFile(p).text, A), /^\/\/ mine/);
    assert.equal(await disk('read', A), src('System.out.println("disk");'));
    await t.command('claude');
    await page.click('.claude .row >> text=IDE を使う');
    await until(A, (x) => x?.startsWith('// mine'));
    await page.evaluate((p) => { const e = window.ide.openFile(p); e.view.dispatch({ changes: { from: 0, insert: '// again\n' } }); }, A);
    await disk('write', A, src('System.out.println("disk 2");'));
    await page.waitForFunction(() => window.ide.folder.conflicts.size === 1);
    await t.command('claude');
    await page.click('.claude .row >> text=フォルダーを使う');
    await ide(A, src('System.out.println("disk 2");'));
    assert.equal(await page.evaluate((p) => window.ide.openFile(p).text, A), src('System.out.println("disk 2");'));
    await page.waitForFunction(() => window.ide.folder.conflicts.size === 0, null, { timeout: 5000 });

    // プロジェクトが丸ごと消えても、IDE からは勝手に消さない
    // エクスプローラーのように、1 つずつゆっくり消えていくとき
    await page.evaluate(async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('work');
      const watch = setInterval(() => window.ide.folder.sync(), 30);
      try {
        const d = await root.getDirectoryHandle('FromDisk');
        const all = [];
        const list = async (x) => { for (const [n, h] of await Array.fromAsync(x.entries())) { if (h.kind === 'directory') await list(h); all.push([x, n]); } };
        await list(d);
        for (const [x, n] of all) { await x.removeEntry(n); await new Promise((r) => { setTimeout(r, 120); }); }
        await root.removeEntry('FromDisk');
      } finally { clearInterval(watch); }
    });
    await page.waitForFunction(() => window.ide.folder.missing.has('FromDisk'));
    assert.equal(await page.evaluate(() => window.ide.workspace.exists('FromDisk/src/e/D.java')), true);
    await t.command('claude');
    await page.click('.claude >> text=フォルダーに書き戻す');
    await until('FromDisk/src/e/D.java', Boolean);

    // 開き直すと続きから。閉じているあいだの変更も届く
    await sync();
    await page.goto('about:blank');
    const other = await t.context.newPage();
    await other.goto(new URL('style.css', URL_).href);
    await other.evaluate(async ([p, x]) => {
      let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('work');
      const parts = p.split('/');
      const name = parts.pop();
      for (const s of parts) d = await d.getDirectoryHandle(s);
      const w = await (await d.getFileHandle(name)).createWritable();
      await w.write(x);
      await w.close();
    }, [A, src('System.out.println("closed");')]);
    await other.close();
    await page.goto(URL_);
    await page.waitForFunction(() => window.ide?.folder.state === 'linked', null, { timeout: 20000 });
    await ide(A, src('System.out.println("closed");'));

    // 届いた変更は、開き直しても残る
    assert.match(await page.evaluate((p) => window.ide.folder.changes.get(p).before, A), /one/);
    await page.waitForTimeout(500);
    await page.reload();
    await page.waitForFunction((p) => window.ide?.folder.state === 'linked' && window.ide.folder.changes.has(p), A, { timeout: 20000 });

    // 元に戻す・解除・つなぎ直し（内容が違うとき）
    await t.command('claude');
    await page.click(`.claude [data-path="${A}"] >> text=元に戻す`);
    await page.click('dialog .primary');
    await until(A, (x) => x === src('System.out.println("one");'));
    await page.click('.linked >> text=連携を解除');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.state === 'none');
    await t.write(A, src('System.out.println("ide");'));
    await page.waitForTimeout(1500);
    assert.equal(await disk('read', A), src('System.out.println("one");'));
    await page.evaluate(stub);
    await link();
    await page.check('.link-plan input[value=ide]');
    await page.click('dialog .primary');
    await until(A, (x) => x === src('System.out.println("ide");'));
  },

  // AI からの実行の依頼（.java-ide/requests → results）。ide.sh と同じ 2 つの形式で置く
  async agent(t) {
    const { page } = t;
    const { ok, ask } = await link(t);

    // 許可するまでは動かない
    await ok(['run', 'HelloJava/src/intro/Hello.java'], /許可されていません/, 126);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);

    await ok(['status'], /main: HelloJava\/src\/intro\/Hello\.java[\s\S]*\/WebSample\//);
    const f = 'HelloJava/src/t/T.java';
    await ok(['run', f, 'a b', '', '"c"\nd'], /^3:a b\|\|"c"\nd\n/, 0, { nul: true, edit: [f, main('\t\tSystem.out.println(args.length + ":" + String.join("|", args));')] });
    await ok(['run', '--stdin', '山田\\n2\\n', 'HelloJava/src/intro/Greeting.java'], /2: こんにちは、山田さん/);
    await ok(['run', f], /NoSuchElementException/, 1, { edit: [f, main('\t\tnew java.util.Scanner(System.in).nextLine();')] });
    await ok(['run', f], /x\n/, 3, { edit: [f, main('\t\tSystem.out.println("x");\n\t\tSystem.exit(3);')] });
    await ok(['run', '--timeout', '2', f], /tick[\s\S]*2 秒で終わらなかった/, 124, { edit: [f, main('\t\tSystem.out.println("tick");\n\t\tint i = 0;\n\t\twhile (true) { i++; }')] });
    await ok(['run', f], /実行していません[\s\S]*T\.java:6/, 1, { edit: [f, main('\t\tint i = "x";')] });
    await ok(['build'], /T\.java:6/, 1);
    await ok(['run', 'HelloJava/none.java'], /見つかりません/, 2);
    await ok(['run', 'HelloJava'], /複数あります/, 2);
    await ok(['rm'], /使い方/, 2);

    await ok(['sql', "CREATE DATABASE ag; USE ag; CREATE TABLE x (n INT, s VARCHAR(20)); INSERT INTO x VALUES (1, '本; \\'棚\\'')"], /1 row affected/);
    await ok(['sql', '--db', 'ag', 'SELECT * FROM x'], /\| +1 \| 本; '棚' \|/);
    await ok(['sql', '--db', 'ag', 'SELECT 5; SELECT * FROM nothing'], /5[\s\S]*ERROR 1146/, 1);

    await ok(['http', 'GET', '/WebSample/hello'], /^HTTP 200[\s\S]*お名前/);
    await ok(['http', '/WebSample/none'], /^HTTP 404/);
    const S = 'WebSample/src/main/java/servlet/E.java';
    const servlet = (body) => `package servlet;\nimport jakarta.servlet.annotation.WebServlet;\nimport jakarta.servlet.http.*;\n@WebServlet("/e")\npublic class E extends HttpServlet {\n\tprotected void doPost(HttpServletRequest q, HttpServletResponse r) throws java.io.IOException {\n\t\t${body}\n\t}\n}\n`;
    await ok(['http', 'POST', '/WebSample/e', '-d', '{"a":"本"}', '-H', 'X-T: 1'], /^HTTP 201[\s\S]*application\/json[\s\S]*1\{"a":"本"\}2?/, 0, { edit: [S, servlet('r.setStatus(201); r.setContentType("application/json;charset=UTF-8"); r.getWriter().print(q.getHeader("X-T") + new String(q.getInputStream().readAllBytes(), "UTF-8"));')] });
    const count = 'Integer n = (Integer) q.getSession().getAttribute("n"); n = n == null ? 1 : n + 1; q.getSession().setAttribute("n", n); r.getWriter().print("n=" + n);';
    await ok(['http', 'POST', '/WebSample/e'], /n=1/, 0, { edit: [S, servlet(count)] });
    await ok(['http', 'POST', '/WebSample/e'], /n=2/);
    await ok(['http', 'POST', '/WebSample/e'], /^HTTP 500[\s\S]*Tomcat のログ[\s\S]*こわれた/, 0, { edit: [S, servlet('throw new IllegalStateException("こわれた");')] });

    // JUnit。test フォルダーに置くだけで動く
    const T = 'HelloJava/test/t/AgTest.java';
    const junit = (body) => `package t;\nimport static org.junit.jupiter.api.Assertions.*;\nimport org.junit.jupiter.api.Test;\nclass AgTest {\n\t@Test void plus() { assertEquals(2, 1 + 1); }\n\t@Test void minus() {\n\t\t${body}\n\t}\n}\n`;
    await ok(['build'], /./, 1);
    await ok(['test', T], /追加しました: ソース・フォルダー test、JUnit 5[\s\S]*コンパイルエラー[\s\S]*T\.java:6/, 1, { edit: [T, junit('assertEquals(1, 3 - 1);')] });
    await ok(['test', T], /^成功  t\.AgTest > plus\(\)\s+失敗  t\.AgTest > minus\(\)\s+[^\n]*expected: <1> but was: <2>\s+at t\.AgTest\.minus\(AgTest\.java:7\)[\s\S]*テスト 2 件: 成功 1、失敗 1/, 1, { edit: [f, main('')] });
    await ok(['test', T + '#plus'], /テスト 1 件: 成功 1、失敗 0/);
    await ok(['test', 'HelloJava'], /テスト 2 件: 成功 2/, 0, { edit: [T, junit('assertEquals(2, 3 - 1);')] });
    await ok(['test', '--timeout', '3', T], /3 秒で終わらなかった/, 124, { edit: [T, junit('while (true) { }')] });
    await ok(['test', 'JdbcSample'], /テストがありません/, 2);

    // 画面に出す
    assert.match(await page.innerText('.claude'), /HTTP 500[\s\S]*HTTP 404/);
    await ok(['open', '/WebSample/hello'], /表示しました[\s\S]*HTTP 200[\s\S]*お名前/);
    await t.shows('お名前');
    assert.equal(await page.evaluate(() => window.ide.workbench.active.id), 'browser');
    await ok(['open', '/WebSample/hello'], /HTTP 200/);
    await ok(['open', '/WebSample/none'], /HTTP 404/, 1);
    await ok(['open', 'https://example.com/'], /開けるのは/, 2);
    await t.command('claude');

    // 取り消すと、また断る。開き直しても許可は続く
    assert.match(await page.innerText('.claude'), /http POST \/WebSample\/e/);
    await page.reload();
    await page.waitForFunction(() => window.ide?.folder.state === 'linked' && window.ide.folder.agent && window.ide.java.state === 'ready', null, { timeout: 60000 });
    await t.command('claude');
    await page.uncheck('.claude section:has-text("Claude からの実行") input');
    await ok(['status'], /許可されていません/, 126);
  },
  /** 画面の操作の細かいところ: # だけの移動、隠れたファイルの欄、ドラッグ、SVG、選択肢、遅れて出る欄、離れる確認、応答の値の受け渡し */
  async board(t) {
    const { page } = t;
    const W = 'WebSample/src/main/webapp/';
    await t.write(W + 'board.jsp', `<%@ page contentType="text/html; charset=UTF-8"%><!DOCTYPE html><title>板</title><p id="where"></p>
<section><h2>未着手</h2><ul class="col" data-s="未着手"><li draggable="true">TASK-10 直す</li><li draggable="true">TASK-11 足す</li></ul></section>
<section aria-label="レビュー中"><h2>レビュー中</h2><ul class="col" data-s="レビュー中" style="min-height:40px"></ul></section><div id="shut">受け付けない所</div><ul class="col" data-s="隣"><li>隣の札</li></ul>
<svg width="60" height="30"><g role="button" aria-label="棒グラフ" tabindex="0"><rect width="60" height="30"/></g></svg>
<label>状態 <select><option>未着手</option><option>進行中</option><option>完了</option></select></label>
<label for="f">添付するファイル</label><input type="file" id="f" style="display:none"><button onclick="f.click()">選ぶ</button><p id="log"></p><div id="late"></div>
<script>const say=(x)=>log.append(x+" / ");where.textContent="場所"+location.hash;addEventListener("hashchange",()=>where.textContent="場所"+location.hash);say("読込"+(performance.getEntriesByType("navigation")[0].type));
document.querySelector("svg g").addEventListener("click",()=>say("棒を押した"));f.addEventListener("change",()=>say("選んだ "+f.files[0].name));
let held;for(const li of document.querySelectorAll("li")){li.addEventListener("dragstart",(e)=>{held=li;e.dataTransfer.setData("text/plain",li.textContent)});li.addEventListener("dragend",()=>say("終わり"))}
for(const u of document.querySelectorAll(".col")){u.addEventListener("dragover",(e)=>e.preventDefault());u.addEventListener("drop",(e)=>{e.preventDefault();u.append(held);say(e.dataTransfer.getData("text/plain")+"→"+u.dataset.s)})}
setTimeout(()=>{late.innerHTML='<label>遅い欄 <input></label><button onclick="say(\\'遅い釦\\')">遅いボタン</button>'},2500)</script>`);
    await t.write(W + 'edit.jsp', '<%@ page contentType="text/html; charset=UTF-8"%><!DOCTYPE html><title>編集</title><label>題 <input oninput="d=1"></label><a href="board.jsp">戻る</a><script>let d=0;addEventListener("beforeunload",(e)=>{if(d){e.preventDefault();e.returnValue="x"}})</script>');
    await t.write(W + 'token.jsp', '<%@ page contentType="application/json; charset=UTF-8"%><% if (session.getAttribute("t") == null) session.setAttribute("t", "tk-" + session.getId()); %>{"token": "<%= session.getAttribute("t") %>", "items": [{"id": 7}]}');
    await t.write(W + 'post.jsp', '<%@ page contentType="application/json; charset=UTF-8"%><% if (!String.valueOf(session.getAttribute("t")).equals(request.getHeader("X-CSRF-TOKEN"))) { response.setStatus(403); return; } %>{"id": "<%= request.getParameter("id") %>"}');
    await t.write('HelloJava/test/ta/OneTest.java', 'package ta;\nimport org.junit.jupiter.api.Test;\nclass OneTest { @Test void a() {} @Test void b() {} }\n');
    await t.write('HelloJava/test/ta/TwoTest.java', 'package ta;\nimport org.junit.jupiter.api.Test;\nclass TwoTest { @Test void c() {} @Test void d() { throw new IllegalStateException("二つ目"); } }\n');
    const { ok } = await link(t);
    await page.click('.claude section:has-text("Claude からの実行") input');
    await page.click('dialog .primary');
    await page.waitForFunction(() => window.ide.folder.agent);
    // 「このサイトを離れますか」が出たら、人が答えるまで止まる。出たことだけ覚えて、先へ進める
    const asked = [];
    page.on('dialog', (d) => { asked.push(d.type()); d.accept().catch(() => {}); });
    const wrong = [];
    const check = async (name, run) => { try { await run(); } catch (e) { wrong.push(`${name}: ${e.message.slice(0, 700)}`); } };

    await ok(['open', '/WebSample/board.jsp#/a'], /HTTP 200[\s\S]*場所#\/a/);
    await check('4 # だけの移動', async () => {
      const start = Date.now();
      await ok(['open', '/WebSample/board.jsp#/b', '--timeout', '8'], /URL: \S+#\/b[\s\S]*場所#\/b/);
      assert(Date.now() - start < 5000);
      await ok(['open', '/WebSample/board.jsp#/c', '--reload', '--timeout', '8'], /場所#\/c[\s\S]*読込reload/);
    });
    await ok(['open', '/WebSample/board.jsp?1', '--timeout', '20'], /HTTP 200/);
    await check('10 遅れて出る欄', async () => {
      await ok(['fill', '遅い欄', 'あ'], /「あ」/);
      await ok(['open', '/WebSample/board.jsp?2'], /HTTP 200/);
      await ok(['click', '遅いボタン'], /遅い釦/);
      const start = Date.now();
      await ok(['click', 'ないボタン'], /ないボタン/, 1);
      assert(Date.now() - start < 9000);
    });
    await check('5 隠れたファイルの欄', async () => {
      await ok(['look'], /添付するファイル.*隠れているファイルの欄/);
      await ok(['fill', '添付するファイル', W + 'token.jsp'], /選んだ token\.jsp/);
      await ok(['fill', 'css=input[type=file]', W + 'post.jsp'], /選んだ post\.jsp/);
    });
    await check('6 ドラッグ', async () => {
      await ok(['drag', 'TASK-10', '--to', 'レビュー中'], /動かしました[\s\S]*TASK-10 直す→レビュー中 \/ 終わり/);
      await ok(['drag', 'TASK-11', '--to', 'css=.col[data-s=レビュー中]'], /TASK-11 足す→レビュー中/);
      await ok(['drag', 'TASK-10', '--to', '未着手', '--to-nth', '1'], /TASK-10 直す→未着手/); // 見出しなら、すぐ下の一覧
      await ok(['drag', 'TASK-10', '--to', '受け付けない所'], /落とせません/, 1); // 隣の一覧には落とさない
      await ok(['drag', 'TASK-10'], /使い方: drag/, 2);
    });
    await check('8 SVG', () => ok(['click', '棒グラフ'], /棒を押した/));
    await check('9 選択肢', () => ok(['expect', '--count', 'css=select option', '3'], /すべて/));
    await check('7 テストを 2 つ', async () => {
      const text = await ok(['test', 'HelloJava/test/ta/OneTest.java', 'HelloJava/test/ta/TwoTest.java'], /二つ目/, 1);
      assert.match(text, /4/);
      await ok(['test', 'HelloJava/test/ta/OneTest.java#a', 'HelloJava/test/ta/TwoTest.java#c'], /2/);
      await ok(['test', 'HelloJava/test/ta/OneTest.java', 'HelloJava/test/ta/None.java'], /None/, 2);
    });
    const F = 'WebSample/test/B.scenario';
    const run = (text, want, code = 0) => ok(['scenario', F, '--force'], want, code, { edit: [F, text] });
    const get = '  http GET /WebSample/token.jsp --session a --save token=/token --save id=/items/0/id\n';
    const post = '  http POST /WebSample/post.jsp -d "id=${id}" --session a -H "X-CSRF-TOKEN: ${token}"';
    const good = post + ' --status 200 --json \'{"id": "${id}"}\'\n';
    await check('3 応答の値', async () => {
      await run(`case A 送れる\n${get}${good}  parallel --statuses 200,200\n${post}\n${post}\n  end\ncase B 印がない\n  http POST /WebSample/post.jsp -d id=1 --session a --status 403\n`, /OK\s+A[\s\S]*OK\s+B/);
      const kept = await page.evaluate(() => window.ide.workspace.under('WebSample/evidence/B').filter((k) => /\.(txt|json)$/.test(k)).map((k) => window.ide.workspace.read(k)).join('\n'));
      assert.match(kept, /post\.jsp/);
      assert.doesNotMatch(kept, /tk-/); // 証跡に値を残さない
      await run(`before\n${get}case A 前の手順の値\n${good}`, /OK\s+A/);
      await run(`case A\n${get}case B\n${good}`, /4 行目: \$\{id\} は/, 2);
      await run('case A\n  http GET /WebSample/token.jsp --save x=/none\n', /応答に \/none がありません/, 1);
      await run('case A\n  http GET /WebSample/token.jsp --save x\n', /--save は、名前=\/場所/, 2);
    });
    await check('11 離れる確認', async () => {
      const type = () => page.frames().find((f) => f.url().includes('edit.jsp')).locator('input').pressSequentially('x'); // 本物のキーでないと、確認は出ない
      const edit = async () => { await ok(['open', '/WebSample/edit.jsp'], /HTTP 200/); await type(); };
      await edit();
      await ok(['open', '/WebSample/board.jsp?3'], /HTTP 200/);
      await edit();
      await ok(['click', '戻る'], /「このサイトを離れますか」の確認が出るページでした/);
      await edit();
      await run('case A\n  open /WebSample/board.jsp?4\ncase B\n  open /WebSample/board.jsp?5\n', /OK\s+B/);
      await edit();
      await t.write(W + 'part.jsp', 'x'); // 保存したあとの、自動の読み込み直し
      await page.waitForTimeout(2500);
      assert.deepEqual(asked, []);
      // 人が自分で移るときは、いままでどおり出る
      await type();
      await page.frames().find((f) => f.url().includes('edit.jsp')).evaluate(() => { location.href = 'token.jsp'; });
      await page.waitForTimeout(1500);
      assert.deepEqual(asked, ['beforeunload']);
    });
    assert.equal(wrong.join('\n'), '');
  },

  /** 配備している間に保存しても、あとの内容が反映される */
  async resave(t) {
    const { page } = t;
    const F = 'WebSample/src/main/java/rs/V.java';
    const code = (n) => `package rs;\nimport jakarta.servlet.annotation.WebServlet; import jakarta.servlet.http.*;\n@WebServlet(urlPatterns = "/v", loadOnStartup = 1)\npublic class V extends HttpServlet {\n\t@Override public void init() { try { Thread.sleep(700); } catch (InterruptedException e) { } }\n\t@Override protected void doGet(HttpServletRequest q, HttpServletResponse p) throws java.io.IOException { p.getWriter().print("v${n}"); }\n}\n`;
    const got = await page.evaluate(async ([f, list]) => {
      const { prepare } = await import('./js/servers.js');
      const { web } = await import('./js/web.js');
      const ws = window.ide.workspace;
      const out = [];
      await ws.apply(new Map([[f, list[0]]]));
      await prepare('WebSample');
      for (let i = 1; i < list.length; i += 2) {
        await ws.apply(new Map([[f, list[i]]]));
        const job = prepare('WebSample');
        await new Promise((r) => { setTimeout(r, 150 * i); }); // 配備のいろいろな所で
        await ws.apply(new Map([[f, list[i + 1]]]));
        await job;
        await prepare('WebSample');
        const r = await web.ask({ method: 'GET', path: '/WebSample/v', query: '', headers: [], body: null });
        out.push(new TextDecoder().decode(r.body));
      }
      return out;
    }, [F, [0, 1, 2, 3, 4, 5, 6, 7, 8].map(code)]);
    assert.deepEqual(got, ['v2', 'v4', 'v6', 'v8']);
  },

  /** jar の一部だけを渡せないサーバーでも動く。jar を読めないときは、待ち続けずに失敗になる */
  async range() {
    const { createServer, get } = await import('node:http');
    const visit = async (when = '') => {
      let sent = 0;
      let broken = when === 'start';
      const server = createServer((q, s) => {
        const jar = q.url.endsWith('.jar');
        if (jar && broken && /tomcat-embed/.test(q.url)) { s.writeHead(503).end(); return; }
        const headers = { ...q.headers };
        if (jar) { delete headers.range; sent++; }
        get(new URL(q.url, URL_), { headers }, (r) => { s.writeHead(r.statusCode, r.headers); r.pipe(s); });
      });
      await new Promise((r) => { server.listen(0, r); });
      const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'ja-JP' });
      try {
        const page = await context.newPage();
        await page.goto(`http://localhost:${server.address().port}${new URL(URL_).pathname}`);
        await page.waitForSelector('#f-password', { timeout: 20000 });
        await page.fill('#f-password', PASSWORD);
        await page.fill('#f-repeat', PASSWORD);
        await page.click('dialog .primary');
        if (when !== 'start') await page.waitForFunction(() => window.ide.java.state === 'ready', null, { timeout: 60000 });
        broken ||= when === 'later';
        const run = page.evaluate(() => import('./js/servers.js').then((m) => m.prepare('WebSample')).then((v) => `終わり ${v}`, (e) => `失敗 ${e.message}`));
        run.catch(() => {});
        return [await Promise.race([run, new Promise((done) => { setTimeout(() => done('終わらない'), 60000); })]), sent];
      } finally { await context.close(); server.closeAllConnections(); server.close(); }
    };
    const [[whole, sent], [first], [later]] = await Promise.all([visit(), visit('start'), visit('later')]);
    assert.equal(whole, '終わり true');
    assert(sent > 0);
    assert.match(first, /失敗 .*読み込めませんでした.*restart/);
    assert.match(later, /失敗 .*読み込めませんでした.*restart/);
  },
};

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SCENARIOS);
let failed = 0;
const work = async () => {
  while (names.length) {
    const name = names.shift();
    const start = Date.now();
    let t;
    try {
      t = await open();
      await SCENARIOS[name](t);
      assert.deepEqual(t.errors, []);
      console.log(`✓ ${name}（${((Date.now() - start) / 1000).toFixed(1)} 秒）`);
    } catch (e) {
      failed++;
      console.log(`✗ ${name}\n${e.stack}`);
      await t?.page.screenshot({ path: `/tmp/java-ide-${name}.png` });
    }
    await t?.context.close();
  }
};
await Promise.all([work(), work()]);
await browser.close();
process.exit(failed ? 1 : 0);
