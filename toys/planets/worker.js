// 地形を作るワーカー。浸食と水の計算は数秒かかるので、画面とは別のスレッドで動かす。
import { TERRAIN_KEYS } from "./planet.js";

const ready = (async () => {
  const url = new URL("terrain.wasm", import.meta.url);
  const { instance } = await WebAssembly.instantiateStreaming(fetch(url), {})
    .catch(async () => WebAssembly.instantiate(await (await fetch(url)).arrayBuffer(), {}));
  return instance.exports;
})();

onmessage = async ({ data }) => {
  let wasm;
  try {
    wasm = await ready;
  } catch (err) {
    postMessage({ type: "error", message: String(err) });
    return;
  }
  const { id, seed, n, world, terrain } = data;
  new Float32Array(wasm.memory.buffer, wasm.terrain_params(), 32).set(TERRAIN_KEYS.map(k => terrain[k] ?? 0));
  const t0 = performance.now();
  const ptr = wasm.terrain_generate(seed, n, world);
  const ms = performance.now() - t0;
  const get = (Type, kind) => new Type(wasm.memory.buffer, wasm.terrain_ptr(ptr, kind), wasm.terrain_len(ptr, kind)).slice();
  const heights = get(Float32Array, 0);
  const map = get(Uint8Array, 1);
  const water = get(Float32Array, 2);
  const features = get(Float32Array, 3);
  const sea = wasm.terrain_sea(ptr);
  wasm.terrain_free(ptr);
  postMessage({ type: "terrain", id, ms, heights, map, water, features, sea }, [heights.buffer, map.buffer, water.buffer, features.buffer]);
};
