// C# の担当（Web Worker）。.NET（browser-wasm）を読み込み、Roslyn でスクリプトをコンパイルして、ゲームを動かす。
// 止めるとき（無限ループなど）は Worker ごと terminate する（次に使うときに .NET を読み込み直す）。
// やりとりは protocol.js に加えて
//   { id, type: 'compile', names, sources } → { id, type: 'compiled', ok, log, ms, scripts }
// 起動が終わると { type: 'ready', version }、読み込めなければ { type: 'fatal', message }
import { takeStrings, clip } from './protocol.js';

// .NET の読み込みが終わるまで onmessage を置かない（先に置くと、.NET が起動の途中で止まる）。
// メインスレッドは 'ready' を受け取ってから命令を送る
let lab = null;
try {
  const { dotnet } = await import('../csharp/_framework/dotnet.js');
  const rt = await dotnet.withConfig({ loadAllSatelliteResources: true }).create();
  await rt.runMain();
  lab = (await rt.getAssemblyExports('GameLab.dll')).GameDojo.Interop;
  postMessage({ type: 'ready', version: lab.Version() });
} catch (e) {
  postMessage({ type: 'fatal', message: `C# の環境を読み込めませんでした: ${e?.message || e}` });
}

const takeOut = () => clip(lab.TakeOutput());

onmessage = ({ data }) => {
  if (!lab) return;
  try {
    switch (data.type) {
      case 'compile': {
        const t0 = performance.now();
        const r = lab.Compile(data.names, data.sources);
        const [head, ...rest] = r.split('\n');
        const ok = head === 'OK';
        postMessage({ id: data.id, type: 'compiled', ok, log: rest.join('\n'), ms: performance.now() - t0, scripts: ok ? lab.Scripts() : '' });
        break;
      }
      case 'load': {
        const err = lab.Load(data.scene, data.seed | 0);
        if (err) postMessage({ type: 'error', message: err, out: takeOut() });
        else postMessage({ type: 'loaded', out: takeOut() });
        break;
      }
      case 'frame': {
        const n = lab.Step(data.dt, data.down | 0, data.pressed | 0, data.mx, data.my, data.mflags, data.lx ?? 0, data.ly ?? 0);
        if (n < 0) {
          postMessage({ type: 'error', message: lab.Error(), out: takeOut() });
          return;
        }
        const view = lab.Commands();
        const cmds = new Float32Array(view.slice());
        view.dispose();
        const text = lab.Texts();
        const strings = takeStrings(cmds, n, (off, len) => text.substr(off, len));
        const msg = { type: 'frame', cmds, strings, overflow: lab.Overflow(), out: takeOut() };
        if (data.snap >= 0) msg.snapshot = lab.Snapshot(data.snap | 0);
        const save = lab.TakeSave();
        if (save) msg.save = save.slice(2); // 1 行目の "S" を外す
        postMessage(msg, [cmds.buffer]);
        break;
      }
      case 'snapshot':
        postMessage({ type: 'snapshot', snapshot: lab.Snapshot(data.snap | 0) });
        break;
      case 'set':
        lab.Set(data.id | 0, data.path, String(data.value));
        break;
      case 'save':
        lab.SetSave(data.op, String(data.key ?? ''), String(data.value ?? ''));
        break;
    }
  } catch (e) {
    postMessage({ id: data.id, type: 'error', message: String(e?.message || e), out: '' });
  }
};
