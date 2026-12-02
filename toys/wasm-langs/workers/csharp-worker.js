// C#（.NET ランタイムを Wasm にしたもの + Roslyn）を動かす Web Worker。
// _framework/ は GitHub Actions がビルドしてコミットする（README）。
// 受け取るもの: { id, type: 'init' | 'compile' | 'disasm' | 'run', source, optimize, stdin }
import { makeOutput } from './output.js';

const t0 = performance.now();
const output = makeOutput();
let lab;
try {
  const { dotnet } = await import('../csharp/_framework/dotnet.js');
  const rt = await dotnet
    .withConfig({ loadAllSatelliteResources: true }) // コンパイラの日本語メッセージ
    .create();
  rt.setModuleImports('cslab', {
    output: (text) => output.write('out', text),
  });
  await rt.runMain();
  const exports = await rt.getAssemblyExports('CsLab.dll');
  lab = exports.CsLab.Interop;
  postMessage({ type: 'loaded' });
} catch (e) {
  postMessage({ type: 'fatal', message: 'C# 環境を読み込めませんでした: ' + String(e?.message || e) });
}
const loadMs = performance.now() - t0;

onmessage = ({ data }) => {
  const { id } = data;
  try {
    if (data.type === 'init') {
      postMessage({ id, type: 'ready', version: lab.Version(), ms: loadMs });
    } else if (data.type === 'compile') {
      const t = performance.now();
      const text = lab.Compile(data.source, data.optimize);
      const ok = text.startsWith('OK');
      postMessage({ id, type: 'compiled', ok, log: text.slice(text.indexOf('\n') + 1), size: ok ? lab.ImageSize() : 0, ms: performance.now() - t });
    } else if (data.type === 'disasm') {
      postMessage({ id, type: 'disasm', text: lab.Disassemble() });
    } else if (data.type === 'run') {
      output.reset();
      const t = performance.now();
      const code = lab.Run(data.stdin);
      output.flush();
      postMessage({ id, type: 'exit', code, ms: performance.now() - t });
    }
  } catch (e) {
    postMessage({ id, type: 'error', message: String(e?.message || e) });
  }
};
