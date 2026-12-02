// Worker から画面へ出力を送る係。1 行ごとに postMessage すると、出力の多いプログラムで
// メッセージがあふれて画面が固まるので、まとめて送る。上限を超えたら 'limit' を送って以降は捨てる
// （画面側が Worker を止める）。
export const OUTPUT_LIMIT = 300_000;

export function makeOutput(post = (m) => postMessage(m)) {
  let buf = '';
  let kind = null;
  let total = 0;
  let over = false;
  let last = performance.now();
  const flush = () => {
    if (buf) post({ type: kind, text: buf });
    buf = '';
    last = performance.now();
  };
  return {
    write(type, text) {
      if (over || !text) return;
      if (kind !== type) { flush(); kind = type; }
      buf += text;
      total += text.length;
      if (total > OUTPUT_LIMIT) { flush(); over = true; post({ type: 'limit' }); return; }
      if (buf.length > 8192 || performance.now() - last > 30) flush();
    },
    flush,
    reset() { buf = ''; kind = null; total = 0; over = false; last = performance.now(); },
  };
}
