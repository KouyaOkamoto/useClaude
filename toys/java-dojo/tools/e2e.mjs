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
check(await page.locator('.card.disabled').count() === 3, 'Web / DB / Web+DB は準備中');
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

check(errors.length === 0, 'ページのエラーなし ' + errors.join(' / '));
await browser.close();
console.log(failed ? `\n${failed} 件失敗` : '\nすべて OK');
process.exit(failed ? 1 : 0);
