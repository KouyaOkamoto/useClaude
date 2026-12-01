// 素材づくりの作業台: ヘッドレスの Chromium でページを開き、作業フォルダのファイルを http://bake.local/ として渡す。
// 使い方: WORK=<作業フォルダ> node harness.cjs <ページの JS> [引数(JSON)]
// - ページの JS はこのフォルダ、models/ と node_modules/ は作業フォルダから読む。結果は 作業フォルダ/out/ に書く
// - CDN_DIR を指定すると、three.js を CDN ではなくそのフォルダのコピーから読む（ネットにつながらない環境向け）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ROOT = process.env.WORK || process.cwd();
const TOOLS = __dirname;
const CDN = process.env.CDN_DIR;
const [,, script, arg] = process.argv;
const types = { '.js': 'application/javascript', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.jpg': 'image/jpeg', '.png': 'image/png', '.html': 'text/html' };
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  if (CDN) {
    await page.route('https://cdn.jsdelivr.net/**', r => {
      const u = r.request().url();
      const f = u.endsWith('BufferGeometryUtils.js') ? 'BufferGeometryUtils.js' : u.endsWith('GLTFLoader.js') ? 'GLTFLoader.js' : 'three.module.js';
      r.fulfill({ body: fs.readFileSync(path.join(CDN, f)), contentType: 'application/javascript' });
    });
  }
  await page.route('http://bake.local/**', r => {
    const p = decodeURIComponent(new URL(r.request().url()).pathname);
    if (p === '/') {
      r.fulfill({ contentType: 'text/html', body: `<!doctype html><body><script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js","three/addons/":"https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/"}}</script><script type="module" src="/${script}"></script></body>` });
      return;
    }
    const f = p.startsWith('/models/') || p.startsWith('/node_modules/') ? path.join(ROOT, p) : path.join(TOOLS, p);
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: 'nf' });
    r.fulfill({ body: fs.readFileSync(f), contentType: types[path.extname(f)] || 'application/octet-stream' });
  });
  page.on('console', m => console.log('[page]', m.text().slice(0, 500)));
  page.on('pageerror', e => console.log('[pageerror]', e.message));
  await page.exposeFunction('saveFile', (name, b64) => { const f = path.join(ROOT, 'out', name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.from(b64, 'base64')); });
  await page.exposeFunction('getArg', () => arg || 'null');
  let done;
  const finished = new Promise(res => (done = res));
  await page.exposeFunction('finish', () => done());
  await page.goto('http://bake.local/');
  await finished;
  await browser.close();
})();
