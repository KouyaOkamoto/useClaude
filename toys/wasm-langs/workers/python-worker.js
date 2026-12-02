// Python（Pyodide = CPython を Wasm にしたもの）を動かす Web Worker。
// 受け取るもの: { id, type: 'init' | 'compile' | 'run', source, stdin }
import { CDN } from '../cdn.js';
import { makeOutput } from './output.js';

const { loadPyodide } = await import(CDN.pyodide);
const t0 = performance.now();
const py = await loadPyodide({ indexURL: CDN.pyodide.replace(/[^/]+$/, '') });
const loadMs = performance.now() - t0;

py.runPython(`
import sys, dis, io, traceback

def _lab_compile(src):
    try:
        code = compile(src, 'main.py', 'exec')
    except SyntaxError as e:
        return [False, ''.join(traceback.format_exception_only(type(e), e)), '']
    buf = io.StringIO()
    dis.dis(code, file=buf)
    return [True, '', buf.getvalue()]

def _lab_run(src):
    code = compile(src, 'main.py', 'exec')
    g = {'__name__': '__main__', '__builtins__': __builtins__}
    try:
        exec(code, g)
        return 0
    except SystemExit as e:
        c = e.code
        if c is None: return 0
        if isinstance(c, int): return c
        print(c, file=sys.stderr)
        return 1
    except BaseException as e:
        # トレースバックはユーザーのコード（main.py）から見せる
        tb = e.__traceback__
        while tb is not None and tb.tb_frame.f_code.co_filename != 'main.py':
            tb = tb.tb_next
        traceback.print_exception(type(e), e, tb)
        return 1
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
`);

const output = makeOutput();
const writer = (type) => {
  const dec = new TextDecoder();
  return { isatty: true, write: (b) => { output.write(type, dec.decode(b, { stream: true })); return b.length; } };
};
py.setStdout(writer('out'));
py.setStderr(writer('err'));

onmessage = ({ data }) => {
  const { id } = data;
  try {
    if (data.type === 'init') {
      postMessage({ id, type: 'ready', version: `Python ${py.runPython('import sys; sys.version.split()[0]')} (Pyodide ${py.version})`, ms: loadMs });
    } else if (data.type === 'compile') {
      const t = performance.now();
      const [ok, log, ir] = py.globals.get('_lab_compile')(data.source).toJs();
      postMessage({ id, type: 'compiled', ok, log, ir, ms: performance.now() - t });
    } else if (data.type === 'run') {
      const lines = data.stdin.split('\n');
      if (lines.at(-1) === '') lines.pop();
      py.setStdin({ stdin: () => (lines.length ? lines.shift() : null) });
      output.reset();
      const t = performance.now();
      const code = py.globals.get('_lab_run')(data.source);
      output.flush();
      postMessage({ id, type: 'exit', code, ms: performance.now() - t });
    }
  } catch (e) {
    postMessage({ id, type: 'error', message: String(e?.message || e) });
  }
};
postMessage({ type: 'loaded' });
