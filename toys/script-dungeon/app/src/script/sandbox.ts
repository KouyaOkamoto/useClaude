// QuickJS（WASM）でユーザースクリプトを実行する Brain。
// 1手番ごとに onTurn を呼び、戻り値の行動を1つ受け取る。
import { newQuickJSWASMModuleFromVariant, type QuickJSContext, type QuickJSRuntime, type QuickJSWASMModule } from "quickjs-emscripten-core";
import RELEASE_SYNC from "@jitl/quickjs-wasmfile-release-sync";
import type { Brain } from "../sim/dive";
import type { HeroApi } from "../sim/api";
import type { Action } from "../sim/types";
import { STEP_LIMIT } from "../sim/data";
import { prepare } from "./instrument";
import { PRELUDE } from "./prelude";

let modP: Promise<QuickJSWASMModule> | null = null;
export function loadQuickJS() { return (modP ??= newQuickJSWASMModuleFromVariant(RELEASE_SYNC)); }

const TURN_DEADLINE_MS = 250; // ステップ数の数え漏れに備えた保険
const LINE = /script\.js:(\d+)/;

export class ScriptBrain implements Brain {
  private rt: QuickJSRuntime;
  private vm: QuickJSContext;
  private api: HeroApi | null = null;
  private ready = false;
  private deadline = 0;
  private code: string;
  maxSteps = 0;

  // prepare() の検査（構文・AST ノード数）はここで投げる
  constructor(mod: QuickJSWASMModule, src: string) {
    this.code = prepare(src).code;
    this.rt = mod.newRuntime();
    this.rt.setMemoryLimit(32 * 1024 * 1024);
    this.rt.setMaxStackSize(512 * 1024);
    this.rt.setInterruptHandler(() => Date.now() > this.deadline);
    this.vm = this.rt.newContext();
    const host = this.vm.newFunction("__sd_host", (opH, argsH) => {
      const op = this.vm.getString(opH);
      let out: unknown;
      try {
        if (op === "__equipState") out = { ok: this.api!.equipState() };
        else if (op === "__grid") out = { ok: this.api!.grid() };
        else out = { ok: this.api!.call(op, JSON.parse(this.vm.getString(argsH))) ?? null };
      } catch (e) {
        out = { err: e instanceof Error ? e.message : String(e) };
      }
      return this.vm.newString(JSON.stringify(out));
    });
    this.vm.setProp(this.vm.global, "__sd_host", host);
    host.dispose();
    const log = this.vm.newFunction("__sd_log", (sH) => { this.api?.log(this.vm.getString(sH)); });
    this.vm.setProp(this.vm.global, "__sd_log", log);
    log.dispose();
  }

  private setup(api: HeroApi) {
    const cfg = { unlocked: [...api.unlocked], memorySlots: api.memorySlots, equips: api.equipState(), stepLimit: STEP_LIMIT };
    this.deadline = Date.now() + 2000;
    // ユーザーのコードは関数で包み、毎手番その関数を呼び直す（トップレベルの変数は持ち越されない）
    const fac = this.vm.evalCode(`globalThis.__sd_factory = function () {"use strict";${this.code}\n;return typeof onTurn === "function" ? onTurn : undefined; };`, "script.js");
    this.unwrap(fac).dispose();
    const c = this.vm.evalCode(`globalThis.__sd_cfg = ${JSON.stringify(cfg)};`, "cfg.js");
    this.unwrap(c).dispose();
    const p = this.vm.evalCode(PRELUDE, "prelude.js");
    this.unwrap(p).dispose();
    this.ready = true;
  }

  private unwrap(r: ReturnType<QuickJSContext["evalCode"]>) {
    if (r.error) {
      const e = this.vm.dump(r.error) as { message?: string; stack?: string; name?: string } | string;
      r.error.dispose();
      throw new Error(formatError(e));
    }
    return r.value;
  }

  onTurn(api: HeroApi): Action | null {
    this.api = api;
    if (!this.ready) this.setup(api);
    this.deadline = Date.now() + TURN_DEADLINE_MS;
    const r = this.vm.evalCode("__sd_turn()", "turn.js");
    if (r.error) {
      const e = this.vm.dump(r.error);
      r.error.dispose();
      const msg = formatError(e);
      if (/interrupted/i.test(msg)) throw new Error(`時間切れ（1手番 ${TURN_DEADLINE_MS}ms）。この手番は待機`);
      throw new Error(msg);
    }
    const out = JSON.parse(this.vm.getString(r.value)) as { limit?: boolean; action?: Action | null; steps?: number };
    r.value.dispose();
    if (out.limit) throw new Error(`ステップ数の上限（${STEP_LIMIT}）を超えた。この手番は待機`);
    this.maxSteps = Math.max(this.maxSteps, out.steps ?? 0);
    return out.action ?? null;
  }

  dispose() {
    try { this.vm.dispose(); this.rt.dispose(); } catch { /* 解放済み */ }
  }
}

function formatError(e: unknown): string {
  if (typeof e === "string") return e;
  const o = e as { message?: string; stack?: string; name?: string };
  const m = o?.stack?.match(LINE);
  const where = m ? `（${m[1]}行目）` : "";
  return `${o?.name && o.name !== "Error" ? o.name + ": " : ""}${o?.message ?? String(e)}${where}`;
}
