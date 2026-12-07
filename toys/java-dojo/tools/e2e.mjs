#!/usr/bin/env node
// 画面を通した動作確認（Playwright）。先に tools/serve.mjs を起動しておく。
//   node toys/java-dojo/tools/e2e.mjs [URL]   既定は http://localhost:8000/toys/java-dojo/
// 初回は CheerpJ の読み込みに数十秒かかる。
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { text } from '../js/judge-core.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.argv[2] ?? 'http://localhost:8000/toys/java-dojo/';
const SHOTS = process.env.SHOTS; // スクリーンショットの保存先（任意）
const LEVEL_FILES = ['lv1.json', 'lv2.json', 'lv3.json', 'lv4.json', 'lv5.json', 'lv6.json', 'lv7.json', 'lv8.json'];
const problems = Object.fromEntries(LEVEL_FILES
  .flatMap((f) => JSON.parse(readFileSync(join(root, 'data/normal', f), 'utf8')).problems).map((p) => [p.id, p]));
const webProblems = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8]
  .flatMap((n) => JSON.parse(readFileSync(join(root, `data/web/w${n}.json`), 'utf8')).problems).map((p) => [p.id, p]));
const dbProblems = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8]
  .flatMap((n) => JSON.parse(readFileSync(join(root, `data/db/d${n}.json`), 'utf8')).problems).map((p) => [p.id, p]));

let failed = 0;
const t0 = Date.now();
function check(cond, label) {
  console.log(`${cond ? 'OK  ' : 'NG  '} ${label}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  if (!cond) failed++;
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const shot = async (name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, name + '.png'), fullPage: true }); } };

// エディタに貼り付けイベントでコードを入れる（AI断ちでは止められるはず）
async function pasteCode(code) {
  await page.click('.cm-content');
  await page.keyboard.press('Control+a');
  await page.evaluate((code) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', code);
    document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, code);
}
const editorText = () => page.evaluate(() => [...document.querySelectorAll('.cm-line')].map((l) => l.textContent).join('\n'));
async function judge() {
  await page.waitForFunction(() => !document.querySelector('.toolbar .primary').disabled, null, { timeout: 180000 });
  await page.click('.toolbar .primary');
  await page.waitForFunction(() => {
    const b = document.querySelector('.toolbar .primary');
    return !b.disabled && b.textContent !== '実行中…';
  }, null, { timeout: 60000 });
}
const summary = () => page.textContent('.panel:not([hidden]) .summary').catch(() => '');
const open = async (hash) => { await page.goto(BASE + hash); await page.waitForSelector('#app > *:not(.muted)'); };

// 1. コース選択
await open('');
await page.evaluate(() => localStorage.clear());
await open('#/');
check(await page.locator('.card').count() === 4, 'コース選択に 4 コース');
check(await page.locator('.card.disabled').count() === 1, 'Web+DB は準備中（Web と DB は開いている）');
check(await page.locator('a.card[href="#/web"]').count() === 1, 'Web コースに入れる');
await shot('1-home');

// 2. コース画面
await page.click('a.card[href="#/normal"]');
await page.waitForSelector('.problems');
check(await page.locator('.problems li').count() === Object.keys(problems).length, `Lv1〜8 で ${Object.keys(problems).length} 問`);
check(await page.locator('.level.planned').count() === 0, '準備中のレベルはない');
check((await page.locator('.level-count').allTextContents()).every((t) => /^0 \/ \d+$/.test(t.trim())), 'レベルごとの進捗が 0 / N で出る');

// 3. 実装: 初期コードは不合格、模範解答でクリア
await open('#/normal/n1-01');
await page.waitForFunction(() => document.querySelector('.engine')?.dataset.state === 'ready', null, { timeout: 180000 });
check(true, 'Java の読み込み完了: ' + await page.textContent('.engine'));
// 段階ヒントと、クリア前の解説の扱い
check((await page.textContent('.hint-box button')).includes('ヒント 1（方針）'), '段階ヒント: 最初のボタンは「方針」');
await page.click('.hint-box button');
check((await page.textContent('.hint-step')).includes('1. 方針') && (await page.textContent('.hint-box button')).includes('ヒント 2（使う API）'), '段階ヒント: 1段目を見ると次は「使う API」');
check((await page.textContent('.after-clear')).includes('クリアすると表示') && await page.locator('.explanation').count() === 0, 'クリア前は解説を出さない');
await judge();
check((await summary()).includes('合格') && !(await summary()).includes('クリア'), '実装: 初期コードは不合格 → ' + await summary());
await pasteCode(text(problems['n1-01'].solution));
await judge();
check((await summary()).includes('クリア'), '実装: 模範解答でクリア');
check(await page.isVisible('.explanation') && (await page.textContent('.after-clear')).includes('解説（要点）'), 'クリア後に解説（要点）が出る');
await shot('3-implement-clear');

// 4. コンパイルエラー（行番号つき）
await pasteCode('public class Solution {\n    static int sum(int[] nums) {\n        int x = "a";\n        return y;\n    }\n}\n');
await judge();
const diag = await page.textContent('.diags');
check(diag.includes('3 行目') && diag.includes('4 行目'), 'コンパイルエラーに行番号: 3行目と4行目');
check(await page.locator('.cm-error-line').count() === 2, 'エディタのエラー行に印');
check(diag.includes('隠しテスト側のエラーが'), '隠しテスト側のエラーは、自分のエラーを直すまで件数だけ表示');
await shot('4-compile-error');

// 4b. 自分のコードは通るが、テストが呼ぶメソッドがない
await pasteCode('public class Solution {\n    static int sum(int[] nums) { return 0; }\n}\n');
await judge();
check((await page.textContent('.diags')).includes('テスト「max: 3,9,2」がコンパイルできません'), '隠しテスト側のエラーを、どのテストかつきで表示');

// 5. 無限ループ → 時間切れ
await pasteCode(text(problems['n1-01'].solution).replace('int total = 0;', 'int total = 0;\n        while (total >= 0) { }'));
await judge();
const timeoutRows = await page.locator('table.tests tr.fail').count();
check(timeoutRows >= 3 && (await page.textContent('table.tests')).includes('時間切れ'), `無限ループは時間切れで止まる（${timeoutRows} 件が時間切れ）`);
await shot('5-timeout');

// 6. 標準出力のテスト（FizzBuzz）と main の実行
await open('#/normal/n1-02');
await pasteCode(text(problems['n1-02'].solution));
await judge();
check((await summary()).includes('クリア'), '標準出力を比べるテストでクリア');
await pasteCode(text(problems['n1-02'].solution).replace(/}\s*$/, '    public static void main(String[] args) {\n        printAll(3);\n    }\n}\n'));
await page.click('text=main を実行');
await page.waitForFunction(() => document.querySelector('.stdout')?.textContent.includes('Fizz'), null, { timeout: 30000 });
check(true, 'main を実行 → 標準出力タブに出力');

// 7. 出力予測: 実行ボタンなし。まちがい → 正解
await open('#/normal/n1-04');
check(!(await page.isVisible('text=main を実行')) && (await page.textContent('.toolbar .primary')) === '答え合わせ', '出力予測: 実行ボタンがない');
await page.fill('textarea.answer', '7\n3\n3\n33');
await page.click('.toolbar .primary');
check((await summary()).includes('ちがいます'), '出力予測: まちがいを指摘');
await page.fill('textarea.answer', text(problems['n1-04'].answer));
await page.click('.toolbar .primary');
check((await summary()).includes('クリア'), '出力予測: 正解でクリア、解説が出る: ' + ((await page.locator('.after-clear h3').count()) > 0));
await shot('7-predict');

// 8. バグ修正
await open('#/normal/n1-05');
await judge();
check(!(await summary()).includes('クリア'), 'バグ修正: 初期コードは不合格 → ' + await summary());
await pasteCode(text(problems['n1-05'].solution));
await judge();
check((await summary()).includes('クリア'), 'バグ修正: 直すとクリア');

// 9. リファクタ: テストは通るが決まりを破っている → 書き直すとクリア
await open('#/normal/n1-06');
await judge();
const rf = await page.textContent('.panel:not([hidden])');
check(rf.includes('テスト 5 / 5 合格') && rf.includes('決まり 0 / 2'), 'リファクタ: 初期コードはテスト合格・決まり違反');
await pasteCode(text(problems['n1-06'].solution));
await judge();
check((await summary()).includes('クリア'), 'リファクタ: 書き直すとクリア');

// 10. Lv2 も1問（コレクション・import あり）
await open('#/normal/n2-03');
await pasteCode(text(problems['n2-03'].solution));
await judge();
check((await summary()).includes('クリア'), 'Lv2: Deque の問題もクリア');
// 自動 import: import を消しても通る。1行目のエラーの文字位置は自動 import の分を引いて見せる
await pasteCode(text(problems['n2-03'].solution).replace(/^import [\w.*]+;\n/gm, '') + '\nclass UsesObjects { boolean f(Object o) { return Objects.isNull(o); } }\n');
await judge();
check((await summary()).includes('クリア'), '自動 import: import を書かなくてもクリア');
await pasteCode('public class Solution { int x = "a"; }\n');
await judge();
const diagHead = await page.locator('.diag.error .diag-head').first().textContent();
check(diagHead.includes('1 行目 33 文字目'), '自動 import: 1行目のエラー位置がずれない（' + diagHead + '）');

// 11. AI断ち: 補完なし・貼り付け禁止・タイマー・自己ベスト
await open('#/normal/n2-01');
await page.click('.cm-content');
await page.keyboard.press('Control+End');
await page.keyboard.type('\nHas');
await page.waitForTimeout(400);
check(await page.locator('.cm-tooltip-autocomplete').count() > 0, 'AI断ち OFF: 補完が出る');
await page.keyboard.press('Escape');
await page.click('.switch');
check(await page.isVisible('.timer-box'), 'AI断ち ON: タイマーが見える');
const before = await editorText();
await pasteCode('貼り付けた文字');
check((await editorText()) === before && await page.isVisible('#toast'), 'AI断ち ON: 貼り付けが止まる');
await page.click('.cm-content');
await page.keyboard.press('Control+End');
await page.keyboard.type('\nHas');
await page.waitForTimeout(400);
check(await page.locator('.cm-tooltip-autocomplete').count() === 0, 'AI断ち ON: 補完が出ない');
await page.keyboard.type('(');
check((await editorText()).includes('Has()'), 'AI断ち ON: 括弧の自動補完は有効');
// 模範解答を1文字ずつ打つ代わりに、AI断ちを一時的に切って貼り、すぐ戻す（タイムは戻した時点から）
await page.click('.switch');
await pasteCode(text(problems['n2-01'].solution));
await page.click('.switch');
await page.waitForTimeout(1200);
await judge();
check((await summary()).includes('AI断ちタイム'), 'AI断ち ON でクリア → タイムを記録: ' + (await summary()).replace(/\s+/g, ' '));
check((await page.textContent('.best')).startsWith('自己ベスト 0'), '自己ベストを表示: ' + await page.textContent('.best'));
await shot('11-ai-free');

// 12. 保存（再読み込みしても残る）
await page.reload();
await page.waitForSelector('.cm-content');
check(await page.isChecked('#ai-free'), '再読み込み後も AI断ち ON のまま');
await open('#/normal');
check((await page.textContent('a[href="#/normal/n2-01"]')).includes('⚡'), 'コース画面に AI断ちクリアの印');
check((await page.textContent('a[href="#/normal/n1-01"]')).includes('クリア'), 'コース画面にクリアの印');
await shot('12-course-progress');
await page.click('.switch'); // 元に戻す

// 12b. レベルごとの進捗
const lv1 = page.locator('section.level').first();
check(/^[1-9] \/ 6/.test((await lv1.locator('.level-count').textContent()).trim()), 'コース画面: Lv1 の進捗が増える: ' + (await lv1.locator('.level-count').textContent()));

// 14. コンパイル可否予測
await open('#/normal/n5-05');
const cq = problems['n5-05'];
check(await page.locator('.cq').count() === cq.questions.length, `コンパイル可否: ${cq.questions.length} 問のカード`);
await page.click('.toolbar .primary');
check(!(await summary()).includes('クリア'), 'コンパイル可否: 未回答ではクリアにならない');
const answerCompile = async (wrongFirst) => {
  for (const [i, q] of cq.questions.entries()) {
    const card = page.locator('.cq').nth(i);
    const yes = wrongFirst && i === 0 ? !q.compiles : q.compiles;
    await card.locator(`input[value="${yes ? 'yes' : 'no'}"]`).check();
    if (!yes) await card.locator(`fieldset.reasons input[value="${q.compiles ? 0 : q.reason}"]`).check();
  }
  await page.click('.toolbar .primary');
};
await answerCompile(true);
check(!(await summary()).includes('クリア') && await page.locator('.cq.fail').count() === 1, 'コンパイル可否: 1問まちがえると、その問だけ印');
await answerCompile(false);
check((await summary()).includes('クリア') && await page.locator('.cq.pass').count() === cq.questions.length, 'コンパイル可否: 全問正解でクリア、解説: ' + await page.locator('.cq-reveal:not([hidden])').count());
await shot('14-compile');

// 15. 並行処理（仮想スレッド）とアルゴリズム（大きな入力）も画面から判定できる
for (const id of ['n7-02', 'n8-01']) {
  await open('#/normal/' + id);
  await pasteCode(text(problems[id].solution));
  await judge();
  check((await summary()).includes('クリア'), `${id}: 模範解答でクリア`);
}
await open('#/normal/n7-06');
await judge();
check((await page.textContent('table.tests')).includes('止まらない'), 'デッドロックする初期コードは「止まらない」と出て、画面は固まらない');
await shot('15-deadlock');

// 13. localStorage が使えなくても動く
const ctx2 = await browser.newContext();
await ctx2.addInitScript(() => {
  Storage.prototype.setItem = () => { throw new Error('QuotaExceededError'); };
  Storage.prototype.getItem = () => { throw new Error('SecurityError'); };
});
const p2 = await ctx2.newPage();
const errs2 = [];
p2.on('pageerror', (e) => errs2.push(e.message));
await p2.goto(BASE + '#/normal');
await p2.waitForSelector('.problems');
await p2.click('.switch');
check(errs2.length === 0 && await p2.isChecked('#ai-free'), 'localStorage が例外を投げても画面は動く');
await ctx2.close();

// 16. Web コース
await open('#/');
check((await page.textContent('a.card[href="#/web"]')).includes(`0 / ${Object.keys(webProblems).length} 問クリア`), 'コース選択: Web コースの進捗');
await page.click('a.card[href="#/web"]');
await page.waitForSelector('.problems');
check(await page.locator('.problems li').count() === Object.keys(webProblems).length, `Web: W1〜W8 で ${Object.keys(webProblems).length} 問`);
const heads = await page.locator('.level-head h2').allTextContents();
check(heads.length === 8 && heads[0].startsWith('W1 ') && heads[7].startsWith('W8 '), 'Web: 単元は W1〜W8: ' + heads.join(' / '));

// 16a. 表のある問題文と、学習用ライブラリの表示
await open('#/web/w1-03');
check(await page.locator('.md-table').count() === 2, 'Web: 問題文の表を描く');
await open('#/web/w4-01');
check(await page.locator('.lib-viewer').count() === 1 && (await page.textContent('.lib-viewer')).includes('HttpRequest.java')
  && !(await page.textContent('.lib-viewer')).includes('__Web'), 'Web: 学習用ライブラリを表示（判定用の隠しファイルは出さない）');

// 16b. 判定（リクエストのテスト）: 初期コードは不合格 → 模範解答でクリア
await page.waitForFunction(() => document.querySelector('.engine')?.dataset.state === 'ready', null, { timeout: 180000 });
await judge();
check(!(await summary()).includes('クリア') && (await page.textContent('table.tests')).includes('HTTP 501'), 'Web: 初期コードは不合格（実際のレスポンスを表示）');
await pasteCode(text(webProblems['w4-01'].solution));
await judge();
check((await summary()).includes('クリア'), 'Web: 模範解答でクリア（ステータス・ヘッダー・JSON の構造で判定）');
await shot('16-web-clear');

// 16c. HTTP クライアントパネル: 自由にリクエストを送る。送るたびに状態が積み重なる
await page.click('.tab:has-text("HTTP")');
const send = async () => {
  await page.click('.http-line .primary');
  await page.waitForFunction(() => !document.querySelector('.http-line .primary').disabled && !document.querySelector('.http-response').textContent.startsWith('送信中'), null, { timeout: 60000 });
  return page.textContent('.http-response');
};
await page.selectOption('.http-method', 'POST');
await page.fill('.http-path', '/todos');
await page.fill('.http-body', '{"title":"パネルから"}');
let res = await send();
check(res.startsWith('HTTP/1.1 201 Created') && res.includes('Location: /todos/1') && res.includes('"title":"パネルから"'), 'HTTP パネル: 自分のコードに POST → 201: ' + res.split('\n')[0]);
res = await send();
check(res.includes('Location: /todos/2'), 'HTTP パネル: 2回目は前のリクエストを流し直すので id 2');
await page.selectOption('.http-method', 'GET');
await page.fill('.http-body', '');
res = await send();
check(res.startsWith('HTTP/1.1 200 OK') && res.includes('"id":2'), 'HTTP パネル: GET で一覧（メモリ上の状態が見える）');
check(await page.locator('.http-history li').count() === 3, 'HTTP パネル: 送った履歴');
await page.click('.http-history-box button');
await page.fill('.http-path', '/todos/1');
res = await send();
check(res.startsWith('HTTP/1.1 404'), 'HTTP パネル: 状態をリセットすると新しいアプリ（404）');
await page.fill('.http-headers', 'X-Test: 1');
await page.fill('.http-path', '/todos/1');
await page.selectOption('.http-method', 'PATCH');
res = await send();
check(res.startsWith('HTTP/1.1 405') && res.includes('Allow: DELETE, GET, PUT'), 'HTTP パネル: 405 と Allow');
await shot('16-http-panel');
// AI断ちでは貼り付けできない
await page.click('.switch');
const blocked = await page.evaluate(() => {
  const dt = new DataTransfer();
  dt.setData('text/plain', 'x');
  const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
  document.querySelector('.http-body').dispatchEvent(ev);
  return ev.defaultPrevented;
});
check(blocked, 'HTTP パネル: AI断ちでは貼り付けできない');
await page.click('.switch');

// 16d. HTTP予測
await open('#/web/w4-04');
const hp = webProblems['w4-04'];
check(await page.locator('.hq').count() === hp.questions.length && !(await page.isVisible('text=main を実行')), `HTTP予測: ${hp.questions.length} 問のカード、実行ボタンなし`);
const fillHttp = async (wrongFirst) => {
  for (const [i, q] of hp.questions.entries()) {
    const card = page.locator('.hq').nth(i);
    await card.locator('.hq-status').fill(String(wrongFirst && i === 0 ? 200 : q.answer.status));
    for (const [k, v] of Object.entries(q.answer.headers ?? {})) await card.locator(`input[aria-label="問${i + 1} の ${k}"]`).fill(v ?? '');
    // JSON は空白やキーの順番を変えて入れる（構造で比べる）
    if ('json' in q.answer) await card.locator('.hq-body').fill(JSON.stringify(q.answer.json, null, 4));
    else if ('body' in q.answer) await card.locator('.hq-body').fill(text(q.answer.body));
  }
  await page.click('.toolbar .primary');
};
await fillHttp(true);
check(!(await summary()).includes('クリア') && await page.locator('.hq.fail').count() === 1 && (await page.textContent('.hq.fail .hq-parts')).includes('✗ ステータス'), 'HTTP予測: まちがえた問と欄に印');
await fillHttp(false);
check((await summary()).includes('クリア') && await page.locator('.hq.pass').count() === hp.questions.length, 'HTTP予測: 全問正解でクリア、正解と解説: ' + await page.locator('.cq-reveal:not([hidden])').count());
await shot('16-http-predict');

// 16e. 出力予測・コンパイル可否も Web コースで動く（ライブラリつき）
await open('#/web/w3-05');
await page.fill('textarea.answer', text(webProblems['w3-05'].answer));
await page.click('.toolbar .primary');
check((await summary()).includes('クリア'), 'Web: 出力予測（ライブラリの Json を使う）');
await open('#/web');
check((await page.textContent('a[href="#/web/w4-01"]')).includes('クリア'), 'Web: コース画面にクリアの印');

// 17. DB コース
await open('#/');
check(await page.locator('a.card[href="#/db"]').count() === 1, 'DB コースに入れる');
await page.click('a.card[href="#/db"]');
await page.waitForSelector('.problems li');
check(await page.locator('.problems li').count() === Object.keys(dbProblems).length, `DB: D1〜D8 で ${Object.keys(dbProblems).length} 問`);
const dbHeads = await page.locator('.level-head h2').allTextContents();
check(dbHeads.length === 8 && dbHeads[0].startsWith('D1 ') && dbHeads[7].startsWith('D8 '), 'DB: 単元は D1〜D8: ' + dbHeads.join(' / '));

// 17a. SQL を書く問題: 初期の SQL は不合格 → 模範解答でクリア（表で比べる）
const waitDb = () => page.waitForFunction(() => document.querySelector('.db-engine')?.dataset.state === 'ready', null, { timeout: 120000 });
await open('#/db/d1-01');
await waitDb();
check(await page.locator('.md-table').count() >= 1, 'DB: 問題文にテーブルの中身');
await judge();
check(!(await summary()).includes('クリア') && await page.locator('table.rs').count() >= 2, 'DB: 初期の SQL は不合格（期待と実際の表を表示）');
await pasteCode(text(dbProblems['d1-01'].solution));
await judge();
check((await summary()).includes('クリア'), 'DB: SQL の模範解答でクリア');
await shot('17-sql-clear');

// 17b. SQL コンソール: テーブルの一覧と列、SQL を流して結果を表で見る
await page.click('.tab:has-text("SQL コンソール")');
await page.waitForSelector('.sql-table');
const tables = await page.locator('.sql-table summary').allTextContents();
check(['customers', 'orders', 'order_items', 'products'].every((t) => tables.some((x) => x.includes(t))), 'SQL コンソール: テーブルの一覧: ' + tables.join(', '));
await page.locator('.sql-editor .cm-content').fill("UPDATE products SET stock = 0 WHERE id = 1; SELECT id, stock FROM products WHERE id <= 2 ORDER BY id");
await page.click('.sql-buttons button:has-text("実行")');
await page.waitForSelector('.sql-out table.rs');
const out = await page.textContent('.sql-out');
check(out.includes('UPDATE 1') && /1\s*0/.test(out.replace(/\s+/g, ' ')), 'SQL コンソール: 複数の文を流して結果を表で表示: ' + out.slice(0, 80));
await page.click('.sql-buttons button:has-text("DB を初期化")');
await page.locator('.sql-editor .cm-content').fill('SELECT stock FROM products WHERE id = 1');
await page.click('.sql-buttons button:has-text("実行")');
await page.waitForFunction(() => document.querySelector('.sql-out')?.textContent.includes('120'), null, { timeout: 30000 });
check(true, 'SQL コンソール: DB を初期化すると問題の初期データに戻る');
await shot('17-sql-console');

// 17c. SQL結果予測: まちがい → 正解。正解するまでコンソールは使えない
const sp = dbProblems['d1-04'];
await open('#/db/d1-04');
await waitDb();
const fmt = (v) => v === null ? 'NULL' : String(v);
check(await page.locator('.sq-answer').count() === sp.questions.length, `SQL結果予測: ${sp.questions.length} 問の入力欄`);
for (const [i, q] of sp.questions.entries()) await page.locator('.sq-answer').nth(i).fill(i === 0 ? '999' : fmt(q.answer));
await page.click('.toolbar .primary');
check(!(await summary()).includes('クリア'), 'SQL結果予測: まちがいがあると不合格');
await page.click('.tab:has-text("SQL コンソール")');
check(await page.locator('.sql-editor').count() === 0, 'SQL結果予測: 正解するまでコンソールで答えを確かめられない');
await page.click('.tab >> nth=0');
await page.locator('.sq-answer').nth(0).fill(fmt(sp.questions[0].answer));
await page.click('.toolbar .primary');
check((await summary()).includes('クリア'), 'SQL結果予測: 全問正解でクリア');
await page.click('.tab:has-text("SQL コンソール")');
check(await page.locator('.sql-editor').count() === 1, 'SQL結果予測: クリア後はコンソールが使える');

// 17d. Java + JDBC: 自作ドライバ（CheerpJ のネイティブ → PGlite）で判定。戻り値と DB の状態
await open('#/db/d3-01');
await waitDb();
await judge();
check(!(await summary()).includes('クリア'), 'JDBC: 初期コードは不合格');
await pasteCode(text(dbProblems['d3-01'].solution));
await judge();
check((await summary()).includes('クリア'), 'JDBC: 模範解答でクリア（java.sql は自動 import）');
await page.click('text=main を実行');
await page.waitForFunction(() => document.querySelector('.stdout')?.textContent.includes('紅茶'), null, { timeout: 60000 });
check((await page.textContent('.stdout')).includes('Optional[万年筆]'), 'JDBC: main を実行して DB を読む');
await open('#/db/d3-04');
await waitDb();
await pasteCode(text(dbProblems['d3-04'].solution).replace('stock + ? >= 0', 'stock + ? >= -1000'));
await judge();
check(!(await summary()).includes('クリア') && (await page.textContent('table.tests')).includes('-- SELECT'), 'JDBC: DB の状態の違いで不合格（期待と実際の表）');
await pasteCode(text(dbProblems['d3-04'].solution));
await judge();
check((await summary()).includes('クリア'), 'JDBC: 戻り値と DB の状態の両方が合ってクリア');
await page.click('.tab:has-text("SQL コンソール")');
await page.locator('.sql-editor .cm-content').fill('SELECT COUNT(*) AS n FROM products');
await page.click('.sql-buttons button:has-text("実行")');
await page.waitForSelector('.sql-out table.rs');
check((await page.textContent('.sql-out')).includes('8'), 'JDBC: 判定のあと DB は初期データに戻る');
await shot('17-jdbc');
await open('#/db');
check((await page.textContent('a[href="#/db/d3-04"]')).includes('クリア'), 'DB: コース画面にクリアの印');

check(errors.length === 0, 'ページのエラーなし ' + errors.join(' / '));
await browser.close();
console.log(failed ? `\n${failed} 件失敗` : '\nすべて OK');
process.exit(failed ? 1 : 0);
