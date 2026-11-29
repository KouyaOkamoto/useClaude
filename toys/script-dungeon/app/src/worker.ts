// シミュレーションを Web Worker で回す（UI を止めない）。描画は main 側がイベントログを再生する。
import { Dive, type Loadout } from "./sim/dive";
import { loadQuickJS, ScriptBrain } from "./script/sandbox";

export interface RunRequest { code: string; loadout: Loadout; seed: number; practice: boolean }

self.onmessage = async (ev: MessageEvent<RunRequest>) => {
  const { code, loadout, seed, practice } = ev.data;
  try {
    const mod = await loadQuickJS();
    const brain = new ScriptBrain(mod, code);
    const t0 = performance.now();
    const events = new Dive({ seed, loadout, practice }).run(brain);
    const ms = Math.round(performance.now() - t0);
    brain.dispose();
    postMessage({ ok: true, events, ms, maxSteps: brain.maxSteps });
  } catch (e) {
    postMessage({ ok: false, message: e instanceof Error ? e.message : String(e) });
  }
};
