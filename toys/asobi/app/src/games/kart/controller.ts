// ニトロカートのコントローラ（スマホ。横持ち）。
//
//   傾き操作（既定）：スマホをハンドルのように横に持ち、左右に傾けて曲がる（画面の向きの中での重力の向きから角度を出す。
//     構えは要らない）。左にブレーキ、右にドリフト・ニトロ。
//   ボタン操作：左に ◀ ▶（押している間曲がる。押し始めはなめらかに強くなる）、右にドリフト・ニトロ、まん中の下にブレーキ。
//   どちらの操作かはスマホに保存する。ハンドルは stick "steer"（-1〜1）を input チャネルで 30Hz まで送る。
//   ボタンは press / release（ctrl チャネル）。親機からは順位・周回・燃料などが届く（KartStatus）。
import type { CustomController, CustomControllerApi } from "../../core/game/types";
import { conj, requestMotionPermission, rotate, watchOrientation, type MotionPermission } from "../../core/util/motion";
import type { KartStatus } from "./index";
import "./controller.css";

type Mode = "tilt" | "buttons";
const MODE_KEY = "asobi.kart.mode";
const SENS_KEY = "asobi.kart.tilt";
/** この角度（度）まで傾けるといっぱいに切る */
const TILT_FULL = [25, 35, 45];
const DEAD = 2.5;
const SPARK = ["", "#4fb6ff", "#ff9a2e", "#d86bff"];

const ctl: CustomController = {
  mount(el, props, api) {
    return new KartController(el, props as { color?: string }, api);
  },
};
export default ctl;

class KartController {
  private mode: Mode = (localStorage.getItem(MODE_KEY) as Mode) === "buttons" ? "buttons" : "tilt";
  private sens = Math.max(0, Math.min(2, Number(localStorage.getItem(SENS_KEY) ?? 1) || 1));
  private perm: MotionPermission | null = null;
  private steer = 0;
  private tiltAngle = 0;
  private hasTilt = false;
  private held = { left: false, right: false };
  private btnSteer = 0;
  private sentSteer = NaN;
  private sentAt = 0;
  private raf = 0;
  private lastFrame = performance.now();
  private stopOrient: (() => void) | null = null;
  private offMsg: () => void;
  private readonly root: HTMLElement;
  private readonly wheel: HTMLElement;
  private readonly info: HTMLElement;
  private readonly fuel: HTMLElement;
  private readonly countEl: HTMLElement;
  private readonly body: HTMLElement;
  private readonly note: HTMLElement;

  constructor(
    el: HTMLElement,
    props: { color?: string },
    private readonly api: CustomControllerApi,
  ) {
    el.innerHTML = "";
    this.root = div("kc", el);
    this.root.style.setProperty("--pc", props.color ?? "#e94a3f");
    const top = div("kc-top", this.root);
    this.info = div("kc-info", top);
    const gauge = div("kc-gauge", top);
    div("kc-gauge-label", gauge).textContent = "NITRO";
    this.fuel = div("kc-fuel", div("kc-gauge-bar", gauge));
    const modeBtn = document.createElement("button");
    modeBtn.className = "kc-mode";
    modeBtn.dataset.control = "kart-mode";
    modeBtn.addEventListener("click", () => {
      this.mode = this.mode === "tilt" ? "buttons" : "tilt";
      localStorage.setItem(MODE_KEY, this.mode);
      this.build();
    });
    top.append(modeBtn);
    this.body = div("kc-body", this.root);
    this.wheel = div("kc-wheel");
    this.note = div("kc-note");
    this.countEl = div("kc-count", this.root);
    this.offMsg = api.onMessage((d) => this.onStatus(d as KartStatus));
    this.build();
    this.loop();
  }

  update(): void {}

  unmount(): void {
    cancelAnimationFrame(this.raf);
    this.stopOrient?.();
    this.offMsg();
    // 押しっぱなしのまま画面が変わったら離す
    for (const id of ["drift", "nitro", "brake"]) this.api.sendControl({ kind: "release", id, at: performance.now() });
  }

  // ---------------------------------------------------------------- 画面

  private build(): void {
    const modeBtn = this.root.querySelector(".kc-mode") as HTMLButtonElement;
    modeBtn.textContent = this.mode === "tilt" ? "🎮 ボタン操作にする" : "📱 傾き操作にする";
    this.body.replaceChildren();
    this.body.className = `kc-body ${this.mode}`;
    this.held.left = this.held.right = false;
    if (this.mode === "tilt") {
      this.startTilt();
      const left = div("kc-side left", this.body);
      left.append(this.hold("brake", "ブレーキ", "kc-brake"));
      const mid = div("kc-mid", this.body);
      mid.append(this.wheel, this.note, this.sensRow());
      const right = div("kc-side right", this.body);
      right.append(this.hold("nitro", "ニトロ", "kc-nitro"), this.hold("drift", "ドリフト", "kc-drift"));
    } else {
      this.stopOrient?.();
      this.stopOrient = null;
      const left = div("kc-side left", this.body);
      const row = div("kc-arrows", left);
      row.append(this.steerBtn("left", "◀"), this.steerBtn("right", "▶"));
      const mid = div("kc-mid", this.body);
      mid.append(this.wheel, this.hold("brake", "ブレーキ", "kc-brake small"));
      const right = div("kc-side right", this.body);
      right.append(this.hold("nitro", "ニトロ", "kc-nitro"), this.hold("drift", "ドリフト", "kc-drift"));
    }
  }

  /** 押している間のボタン（press / release） */
  private hold(id: string, label: string, cls: string): HTMLElement {
    const b = document.createElement("button");
    b.className = `kc-btn ${cls}`;
    b.dataset.control = id;
    b.textContent = label;
    let down = false;
    const on = (e: Event) => {
      e.preventDefault();
      if (down) return;
      down = true;
      b.classList.add("down");
      this.api.sendControl({ kind: "press", id, at: performance.now() });
      this.api.vibrate(10);
    };
    const off = (e: Event) => {
      e.preventDefault();
      if (!down) return;
      down = false;
      b.classList.remove("down");
      this.api.sendControl({ kind: "release", id, at: performance.now() });
    };
    b.addEventListener("pointerdown", on);
    b.addEventListener("pointerup", off);
    b.addEventListener("pointercancel", off);
    b.addEventListener("pointerleave", off);
    b.addEventListener("contextmenu", (e) => e.preventDefault());
    return b;
  }

  private steerBtn(side: "left" | "right", label: string): HTMLElement {
    const b = document.createElement("button");
    b.className = `kc-btn kc-arrow ${side}`;
    b.dataset.control = `steer-${side}`;
    b.textContent = label;
    const set = (v: boolean) => (e: Event) => {
      e.preventDefault();
      this.held[side] = v;
      b.classList.toggle("down", v);
    };
    b.addEventListener("pointerdown", set(true));
    b.addEventListener("pointerup", set(false));
    b.addEventListener("pointercancel", set(false));
    b.addEventListener("pointerleave", set(false));
    b.addEventListener("contextmenu", (e) => e.preventDefault());
    return b;
  }

  private sensRow(): HTMLElement {
    const row = div("kc-sens");
    const labels = ["敏感", "ふつう", "ゆったり"];
    labels.forEach((l, i) => {
      const b = document.createElement("button");
      b.textContent = l;
      b.className = i === this.sens ? "on" : "";
      b.dataset.control = `tilt-${i}`;
      b.addEventListener("click", () => {
        this.sens = i;
        localStorage.setItem(SENS_KEY, String(i));
        row.querySelectorAll("button").forEach((x, j) => x.classList.toggle("on", j === i));
      });
      row.append(b);
    });
    return row;
  }

  // ---------------------------------------------------------------- 傾き

  private startTilt(): void {
    if (this.stopOrient) return;
    const need = this.perm !== "granted" && this.perm !== "not-needed" && hasPermissionApi();
    if (need) {
      this.note.replaceChildren();
      const b = document.createElement("button");
      b.className = "kc-btn kc-allow";
      b.dataset.control = "kart-allow";
      b.textContent = "傾きを使う（タップ）";
      b.addEventListener("click", () => {
        void requestMotionPermission().then((r) => {
          this.perm = r;
          if (r === "granted" || r === "not-needed") {
            this.note.replaceChildren();
            this.listen();
          } else this.note.textContent = "センサーが使えません。ボタン操作に切り替えてください";
        });
      });
      this.note.append(b);
      return;
    }
    this.listen();
  }

  private listen(): void {
    if (this.stopOrient) return;
    this.stopOrient = watchOrientation((s) => {
      this.hasTilt = true;
      // 端末の座標での重力 → 画面の座標（横向きの角度で回す）での重力 → ハンドルの角度
      const g = rotate(conj(s.q), [0, 0, -1]);
      const a = (screenAngle() * Math.PI) / 180;
      const gx = g[0] * Math.cos(a) - g[1] * Math.sin(a);
      const gy = g[0] * Math.sin(a) + g[1] * Math.cos(a);
      this.tiltAngle = (Math.atan2(gx, -gy) * 180) / Math.PI;
    });
    setTimeout(() => {
      if (!this.hasTilt && this.mode === "tilt") this.note.textContent = "傾きが届きません。HTTPS で開いているか確かめるか、ボタン操作に切り替えてください";
    }, 2500);
  }

  // ---------------------------------------------------------------- 送る

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (this.mode === "tilt") {
      const full = TILT_FULL[this.sens];
      const t = Math.abs(this.tiltAngle) < DEAD ? 0 : (Math.sign(this.tiltAngle) * (Math.abs(this.tiltAngle) - DEAD)) / (full - DEAD);
      this.steer = Math.max(-1, Math.min(1, t));
    } else {
      // 押し始めはなめらかに、離すと早く戻す
      const want = (this.held.right ? 1 : 0) - (this.held.left ? 1 : 0);
      const rate = want === 0 ? 9 : Math.sign(want) !== Math.sign(this.btnSteer) ? 9 : 4.5;
      this.btnSteer += Math.max(-rate * dt, Math.min(rate * dt, want - this.btnSteer));
      this.steer = this.btnSteer;
    }
    this.wheel.style.transform = `rotate(${this.steer * 90}deg)`;
    const v = Math.round(this.steer * 100) / 100;
    if ((v !== this.sentSteer && now - this.sentAt > 33) || now - this.sentAt > 250) {
      this.sentSteer = v;
      this.sentAt = now;
      this.api.sendControl({ kind: "stick", id: "steer", x: v, y: 0, at: now });
    }
  };

  private onStatus(s: KartStatus): void {
    this.root.style.setProperty("--pc", s.color);
    this.fuel.style.width = `${Math.round(s.fuel * 100)}%`;
    this.root.classList.toggle("drift", s.drift > 0);
    this.root.style.setProperty("--spark", SPARK[s.drift] || "transparent");
    if (s.phase === "setup") this.info.textContent = "親機でレースが始まるのを待っています";
    else if (s.finished) this.info.innerHTML = `<b>${s.place}</b><small>位</small> ゴール！`;
    else if (s.place) this.info.innerHTML = `<b>${s.place}</b><small>/${s.count}位</small>　LAP ${s.lap}/${s.laps}`;
    this.countEl.textContent = s.countdown != null && s.countdown > 0 && s.countdown <= 3 ? String(s.countdown) : "";
    this.countEl.classList.toggle("show", !!this.countEl.textContent);
  }
}

function div(cls: string, parent?: HTMLElement): HTMLElement {
  const d = document.createElement("div");
  d.className = cls;
  parent?.append(d);
  return d;
}

function screenAngle(): number {
  const a = screen.orientation?.angle;
  if (typeof a === "number") return a;
  const w = (window as unknown as { orientation?: number }).orientation;
  return typeof w === "number" ? (w + 360) % 360 : 0;
}

function hasPermissionApi(): boolean {
  const O = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: unknown } }).DeviceOrientationEvent;
  return typeof O?.requestPermission === "function";
}
