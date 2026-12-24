// MySQL 9.7（WebAssembly）を動かす Worker。
// サーバー（vendor/mysql/mysqld.wasm）は本物の接続スレッドで本物の MySQL プロトコルを話す。
// ここは、起動・データディレクトリーの保存（IndexedDB）・接続ごとのバイト列の受け渡しだけをする。
// 起動の手順は benmerckx/mysql-wasm（GPL-2.0）の src/engine.mjs と browser-worker.mjs をもとにしている。
import createEngine from '../vendor/mysql/mysqld.js';

const DIR = '/db-java-ide';
const LOCAL = /^(auto\.cnf|ibtmp1|#innodb_temp|.*\.pem|\..*)$/;
const ARGS = [
  '--no-defaults', '--user=root', '--basedir=/', `--datadir=${DIR}`,
  '--lc-messages-dir=/share', '--character-sets-dir=/share/charsets',
  '--secure-file-priv=NULL', '--pid-file=/tmp/mysqld.pid',
  '--skip-networking', '--skip-log-bin', '--port=3306',
  '--tls-version=', '--auto-generate-certs=OFF',
  '--caching-sha2-password-auto-generate-rsa-keys=OFF', '--sha256-password-auto-generate-rsa-keys=OFF',
  '--performance-schema=OFF',
  '--innodb-buffer-pool-size=33554432', '--innodb-log-buffer-size=1048576', '--innodb-redo-log-capacity=8388608',
  '--temptable-max-ram=67108864', '--innodb-read-io-threads=1', '--innodb-write-io-threads=1', '--innodb-purge-threads=1',
  '--max-connections=40', '--thread-cache-size=8', '--default-time-zone=+09:00',
];

let engine;
let release;
let listening;
const ready = new Promise((r) => { listening = r; });
const log = [];

const asset = async (name) => {
  const r = await fetch(new URL('../vendor/mysql/' + name, import.meta.url));
  if (!r.ok) throw new Error(`${name} を読み込めませんでした（HTTP ${r.status}）`);
  return new Uint8Array(await r.arrayBuffer());
};

/** 先頭4バイトが目次（JSON）の長さ、続いて目次と中身 */
function bundle(bytes) {
  const end = 4 + new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
  return { index: JSON.parse(new TextDecoder().decode(bytes.subarray(4, end))), offset: end };
}

function putAssets(fs, bytes) {
  let { index, offset } = bundle(bytes);
  for (const [path, size] of index) {
    fs.mkdirTree('/' + path.slice(0, path.lastIndexOf('/')));
    fs.writeFile('/' + path, bytes.subarray(offset, offset += size));
  }
}

async function putDatadir(fs, gz) {
  const bytes = new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  let { index, offset } = bundle(bytes);
  for (const [path, size, chunks] of index) {
    if (size === null) { fs.mkdir(`${DIR}/${path}`); continue; }
    const file = new Uint8Array(size);
    for (const [at, length] of chunks) file.set(bytes.subarray(offset, offset += length), at);
    fs.writeFile(`${DIR}/${path}`, file);
  }
}

const sync = (populate) => new Promise((resolve, reject) => engine.FS.syncfs(populate, (e) => (e ? reject(e) : resolve())));

let timer = 0;
let saving = Promise.resolve();
let persist = false;
/** 応答のたびに予約し、少しまとめて IndexedDB に写す。IDBFS は1回の写しの中で全ファイルを同時に読むので、途中の状態にはならない */
function save(now = false) {
  if (!persist) return Promise.resolve();
  clearTimeout(timer);
  timer = 0;
  const run = () => (saving = saving.catch(() => {}).then(() => sync(false)).then(
    () => postMessage({ type: 'saved' }), (e) => postMessage({ type: 'save-error', message: String(e?.message ?? e) })));
  if (now) return run();
  timer = setTimeout(run, 400);
  return saving;
}

async function lock() {
  if (!navigator.locks) return;
  await new Promise((resolve, reject) => {
    navigator.locks.request('java-ide-mysql', { ifAvailable: true }, (l) => {
      if (!l) { reject(new Error('locked')); return undefined; }
      resolve();
      return new Promise((r) => { release = r; });
    });
  });
}

async function start() {
  persist = true;
  try {
    await lock();
  } catch {
    persist = false; // 別のタブで使用中。こちらはメモリの中だけで動かす
  }
  const [files, template] = await Promise.all([asset('assets.data'), asset('datadir.data')]);
  postMessage({ type: 'progress', message: 'サーバーを起動中…' });
  engine = await createEngine({
    noInitialRun: true,
    locateFile: (file) => new URL('../vendor/mysql/' + file, import.meta.url).href,
    print: (line) => log.push(line),
    printErr: (line) => {
      log.push(line);
      if (log.length > 300) log.shift();
      postMessage({ type: 'log', line });
    },
    onWire(id, bytes) {
      if (bytes) postMessage({ type: 'data', id, bytes }, [bytes.buffer]);
      else postMessage({ type: 'closed', id });
      save();
    },
    onListening: () => listening(),
    quit(status, toThrow) { throw toThrow; },
    onExit: (code) => postMessage({ type: 'exit', code }),
    onAbort: (reason) => postMessage({ type: 'exit', code: -1, message: `${reason}\n${log.slice(-20).join('\n')}` }),
  });
  const fs = engine.FS;
  putAssets(fs, files);
  fs.mkdir(DIR);
  if (persist) {
    fs.mount(fs.filesystems.IDBFS, {}, DIR);
    await sync(true);
  }
  const fresh = !fs.readdir(DIR).some((n) => !LOCAL.test(n) && n !== '.' && n !== '..');
  if (fresh) await putDatadir(fs, template);
  engine.callMain(ARGS);
  await ready;
  return { fresh, persist };
}

const HANDLERS = {
  start,
  connect: () => engine.ccall('mysql_wasm_connect', 'number', [], []),
  save: () => save(true),
  /** 時計をずらす（scenario の --today）。tools/mysql/clock.mjs が足したもの */
  clock: ({ value }) => engine.shiftClock(value),
  async stop() {
    clearTimeout(timer);
    engine.ccall('mysql_wasm_finish', null, [], []);
  },
  async stopped() {
    if (persist) await sync(false);
    release?.();
  },
};

const CHUNK = 1 << 16;
onmessage = async ({ data: m }) => {
  if (m.type === 'send') {
    for (let i = 0; i < m.bytes.length; i += CHUNK) {
      const part = m.bytes.subarray(i, i + CHUNK);
      engine.ccall('mysql_wasm_send', null, ['number', 'array', 'number'], [m.id, part, part.length]);
    }
    return;
  }
  if (m.type === 'disconnect') { engine.ccall('mysql_wasm_disconnect', null, ['number'], [m.id]); return; }
  try {
    postMessage({ type: 'reply', call: m.call, value: await HANDLERS[m.type](m) });
  } catch (e) {
    postMessage({ type: 'reply', call: m.call, error: `${e?.message ?? e}` + (log.length ? '\n' + log.slice(-15).join('\n') : '') });
  }
};
