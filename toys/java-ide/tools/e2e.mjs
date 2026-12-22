#!/usr/bin/env node
// 通しの検証。本物のブラウザで、Java・Tomcat・MySQL を動かして確かめる。
//   node toys/java-dojo/tools/serve.mjs 8000 &
//   node toys/java-ide/tools/e2e.mjs [java|threads|debug|editor|jdbc|terminal|web|storage|folder|agent …]   （省略するとすべて。2つずつ並べて走らせる）
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const URL_ = process.env.IDE_URL ?? 'http://localhost:8000/toys/java-ide/';
const PASSWORD = 'pass$$w"ord';
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost' } : undefined;
const browser = await chromium.launch({ proxy });

async function open() {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 860 }, locale: 'ja-JP' });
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
    await until(A, (x) => x.startsWith('// mine'));
    await page.evaluate((p) => { const e = window.ide.openFile(p); e.view.dispatch({ changes: { from: 0, insert: '// again\n' } }); }, A);
    await disk('write', A, src('System.out.println("disk 2");'));
    await page.waitForFunction(() => window.ide.folder.conflicts.size === 1);
    await t.command('claude');
    await page.click('.claude .row >> text=フォルダーを使う');
    await ide(A, src('System.out.println("disk 2");'));
    assert.equal(await page.evaluate((p) => window.ide.openFile(p).text, A), src('System.out.println("disk 2");'));
    await page.waitForFunction(() => window.ide.folder.conflicts.size === 0, null, { timeout: 5000 });

    // プロジェクトが丸ごと消えても、IDE からは勝手に消さない
    await disk('remove', 'FromDisk');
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

    // 許可するまでは動かない
    await ok(['run', 'HelloJava/src/intro/Hello.java'], /許可されていません/, 126);
    await page.check('.claude section:has-text("Claude からの実行") input');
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
