// 手元の JDK で DB コースの問題を検証するときの PGlite。Java（dojo.pg.Native）は -Ddojo.pg=<URL> で、ここへ HTTP で依頼を送る。
// ブラウザでは CheerpJ の native メソッドが同じ PgBridge.handle を直接呼ぶ。
import { createServer } from 'node:http';
import { PGlite } from '../vendor/pglite/index.js';
import { PgBridge } from '../js/pg.js';

/** PGlite を起動し、HTTP で受け付ける。{ bridge, url, close } を返す */
export async function startPgServer() {
  const bridge = await PgBridge.create(PGlite);
  let queue = Promise.resolve();
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      // 1つずつ順番に（PGlite のセッションは1つ）
      queue = queue.then(async () => {
        const out = await bridge.handle(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(out);
      });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { bridge, url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}
