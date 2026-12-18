// C# の担当（Web Worker）。.NET（browser-wasm）を読み込み、Roslyn でコンパイルして、ゲームを動かす。
// 止めるとき（無限ループなど）は Worker ごと terminate する（次に動かすときに .NET を読み込み直す）。
// 受け取るもの: { id, type: 'compile', source } / { type: 'start', seed } / { type: 'frame', dt, down, pressed, mx, my, mflags }
// 返すもの:     { type: 'ready', version } / { id, type: 'result', ok, log, ms } / { type: 'started', out }
//               { type: 'frame', cmds: Float32Array, strings, overflow, out } / { type: 'error', message, out }
const OP_TEXT = 7;
const LEN = { 1: 2, 2: 6, 3: 7, 4: 5, 5: 6, 6: 7, 7: 7, 8: 2, 9: 3 };
const MAX_OUT = 20000;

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

function takeOut() {
  const s = lab.TakeOutput();
  return s.length > MAX_OUT ? s.slice(0, MAX_OUT) + '\n（出力が多すぎるので一部を省きました）\n' : s;
}

onmessage = ({ data }) => handle(data);

function handle(data) {
  if (!lab) return;
  try {
    if (data.type === 'compile') {
      const t0 = performance.now();
      const r = lab.Compile(data.source);
      const [head, ...rest] = r.split('\n');
      postMessage({ id: data.id, type: 'result', ok: head === 'OK', log: rest.join('\n'), ms: performance.now() - t0 });
    } else if (data.type === 'start') {
      const err = lab.Start(data.seed | 0);
      if (err) postMessage({ type: 'error', message: err, out: takeOut() });
      else postMessage({ type: 'started', out: takeOut() });
    } else if (data.type === 'frame') {
      const n = lab.Step(data.dt, data.down | 0, data.pressed | 0, data.mx, data.my, data.mflags);
      if (n < 0) {
        postMessage({ type: 'error', message: lab.Error(), out: takeOut() });
        return;
      }
      const view = lab.Commands();
      const cmds = new Float32Array(view.slice());
      view.dispose();
      const text = lab.Texts();
      const strings = [];
      for (let i = 0; i < n; i += LEN[cmds[i]] || n) {
        if (cmds[i] !== OP_TEXT) continue;
        strings.push(text.substr(cmds[i + 5], cmds[i + 6]));
        cmds[i + 5] = strings.length - 1;
        cmds[i + 6] = 0;
      }
      const overflow = lab.Overflow();
      lab.Reset();
      postMessage({ type: 'frame', cmds, strings, overflow, out: takeOut() }, [cmds.buffer]);
    }
  } catch (e) {
    postMessage({ id: data.id, type: 'error', message: String(e?.message || e), out: '' });
  }
}
