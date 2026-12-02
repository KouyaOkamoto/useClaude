// シード付きの疑似乱数（mulberry32）。
// 内部状態は 32 ビットの整数 1 つだけなので、ゲームの state に数値のまま入れて JSON で配れる。

// 文字列や数値のシードを 32 ビットの整数にする（FNV-1a）
export function hashSeed(seed) {
  const str = String(seed);
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// 状態を1つ進めて、[0, 1) の値と次の状態を返す（純粋関数）
export function rngStep(rngState) {
  const a = (rngState + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { value: ((t ^ (t >>> 14)) >>> 0) / 4294967296, state: a };
}

// 0 以上 n 未満の整数と次の状態
export function rngInt(rngState, n) {
  const r = rngStep(rngState);
  return { value: Math.floor(r.value * n), state: r.state };
}

// 手元で使い回す乱数（盤面生成や CPU の思考用）。ゲームの state とは別に持つ
export function createRng(seed) {
  let s = typeof seed === 'number' ? seed >>> 0 : hashSeed(seed);
  return {
    next() {
      const r = rngStep(s);
      s = r.state;
      return r.value;
    },
    int(n) {
      return Math.floor(this.next() * n);
    },
    pick(arr) {
      return arr[this.int(arr.length)];
    },
    get state() {
      return s;
    },
  };
}
