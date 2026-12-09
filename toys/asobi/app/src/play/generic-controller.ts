// 汎用コントローラ：親機から届いた UiScreen（宣言的 JSON）を描き、操作を ControlEvent にして送る。
import type { ControlEvent, DpadDir } from "../core/protocol/messages";
import type { ControllerSession } from "../core/session/controller-session";
import type { CustomControllerInstance } from "../core/game/types";
import type { UiNode, UiScreen } from "../core/ui/types";
import { clear, h } from "../core/ui/dom";
import { renderAvatar } from "../core/avatar/render";
import { orientationGuard, vibrate } from "../core/util/device";
import { loadCustomController } from "../games/controllers";
import { relativeQuat, requestMotionPermission, watchOrientation, type MotionPermission, type Quat } from "../core/util/motion";

/** イベントの時刻（performance.now と同じ時間軸）。event.timeStamp の方が実際の操作に近い */
function eventTime(ev?: Event): number {
  const t = ev?.timeStamp;
  return t && t > 0 && t <= performance.now() + 1 ? t : performance.now();
}

export class GenericController {
  private readonly cleanups: (() => void)[] = [];
  private customs: CustomControllerInstance[] = [];
  private lastKey: string | undefined;
  private readonly values = new Map<string, string>();
  private unguard: (() => void) | null = null;
  /** ボタンを押したときに短く振動させる */
  haptics = true;

  constructor(
    private readonly session: ControllerSession,
    private readonly root: HTMLElement,
  ) {}

  private send(ev: ControlEvent): void {
    this.session.sendControl(ev);
  }

  render(screen: UiScreen): void {
    // 同じ key の画面なら、入力中の値を引き継ぐ
    if (screen.key == null || screen.key !== this.lastKey) this.values.clear();
    else this.root.querySelectorAll<HTMLInputElement>("input[data-id]").forEach((i) => this.values.set(i.dataset.id!, i.value));
    this.lastKey = screen.key;
    this.dispose();
    clear(this.root);
    const el = h("section", { class: "gc", style: screen.accent ? `--pc:${screen.accent}` : null, "data-testid": "gc" });
    if (screen.title) el.append(h("h2", { class: "gc-title" }, screen.title));
    for (const n of screen.body) el.append(this.node(n));
    this.root.append(el);
    this.unguard = orientationGuard(screen.orientation ?? "any");
  }

  private node(n: UiNode): HTMLElement {
    switch (n.type) {
      case "row":
        return h("div", { class: "gc-row" }, n.children.map((c) => this.node(c)));
      case "column":
        return h("div", { class: "gc-col" }, n.children.map((c) => this.node(c)));
      case "message":
        return h("div", { class: `gc-msg size-${n.size ?? "m"} tone-${n.tone ?? "normal"}` }, n.text);
      case "wait":
        return h("div", { class: "gc-wait" }, h("div", { class: "spinner" }), h("div", null, n.text ?? "待っています…"));
      case "button":
        return this.button(n);
      case "dpad":
        return this.dpad(n.id);
      case "stick":
        return this.stick(n.id, n.rate ?? 30);
      case "pad":
        return this.pad(n);
      case "motion":
        return this.motion(n);
      case "choices":
        return this.choices(n);
      case "text":
        return this.textInput(n);
      case "number":
        return this.numberInput(n);
      case "avatar":
        return this.avatar(n);
      case "custom":
        return this.custom(n.game, n.props);
    }
  }

  private avatar(n: Extract<UiNode, { type: "avatar" }>): HTMLElement {
    const id = n.player ?? this.session.id;
    const p = this.session.players.find((x) => x.id === id) ?? (id === this.session.id ? this.session.me : null);
    const px = { s: 48, m: 96, l: 160, xl: 240 }[n.size ?? "m"];
    if (!p) return h("div", { class: "gc-avatar" });
    return h("div", { class: "gc-avatar" }, renderAvatar(p.avatar, { size: px, expression: n.expression, color: p.color, title: p.name }), n.label ? h("div", { class: "gc-avatar-name" }, p.name) : null);
  }

  private buzz(pattern: number | number[] = 12): void {
    if (this.haptics) vibrate(pattern);
  }

  private button(n: Extract<UiNode, { type: "button" }>): HTMLElement {
    const b = h(
      "button",
      { class: `gc-btn size-${n.size ?? "l"} tone-${n.tone ?? "normal"}`, disabled: !!n.disabled, style: n.color ? `--bc:${n.color}` : null, "data-control": n.id },
      n.label,
    );
    let down = false;
    // click ではなく pointerdown で送る（早押しの遅延を減らす）
    b.addEventListener("pointerdown", (ev) => {
      if (b.disabled) return;
      ev.preventDefault();
      down = true;
      b.classList.add("down");
      b.setPointerCapture?.(ev.pointerId);
      // 送信を先に（振動の呼び出しで遅らせない）
      this.send({ kind: "press", id: n.id, at: eventTime(ev) });
      if (n.haptic !== 0) this.buzz(n.haptic);
    });
    const up = (ev: Event) => {
      if (!down) return;
      down = false;
      b.classList.remove("down");
      if (n.hold) this.send({ kind: "release", id: n.id, at: eventTime(ev) });
    };
    b.addEventListener("pointerup", up);
    b.addEventListener("pointercancel", up);
    // キーボード（PC で試すとき）
    b.addEventListener("keydown", (ev) => {
      if ((ev.key === "Enter" || ev.key === " ") && !ev.repeat) this.send({ kind: "press", id: n.id, at: eventTime(ev) });
    });
    b.addEventListener("keyup", (ev) => {
      if ((ev.key === "Enter" || ev.key === " ") && n.hold) this.send({ kind: "release", id: n.id, at: eventTime(ev) });
    });
    b.addEventListener("contextmenu", (e) => e.preventDefault());
    return b;
  }

  private dpad(id: string): HTMLElement {
    const pad = h(
      "div",
      { class: "gc-dpad", "data-control": id },
      h("span", { class: "up" }, "▲"),
      h("span", { class: "left" }, "◀"),
      h("span", { class: "right" }, "▶"),
      h("span", { class: "down" }, "▼"),
    );
    let cur: DpadDir = "none";
    const set = (d: DpadDir, ev: Event) => {
      if (d === cur) return;
      cur = d;
      pad.dataset.dir = d;
      if (d !== "none") this.buzz();
      this.send({ kind: "dpad", id, dir: d, at: eventTime(ev) });
    };
    const dirAt = (ev: PointerEvent): DpadDir => {
      const r = pad.getBoundingClientRect();
      const x = ev.clientX - (r.left + r.width / 2), y = ev.clientY - (r.top + r.height / 2);
      if (Math.hypot(x, y) < r.width * 0.12) return "none";
      return Math.abs(x) > Math.abs(y) ? (x > 0 ? "right" : "left") : y > 0 ? "down" : "up";
    };
    pad.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      pad.setPointerCapture?.(ev.pointerId);
      set(dirAt(ev), ev);
    });
    pad.addEventListener("pointermove", (ev) => ev.buttons && set(dirAt(ev), ev));
    pad.addEventListener("pointerup", (ev) => set("none", ev));
    pad.addEventListener("pointercancel", (ev) => set("none", ev));
    return pad;
  }

  private stick(id: string, rate: number): HTMLElement {
    const knob = h("div", { class: "knob" });
    const base = h("div", { class: "gc-stick", "data-control": id }, knob);
    let x = 0, y = 0, active = false, lastSent = 0, dirty = false;
    const minGap = 1000 / Math.max(1, Math.min(60, rate));
    const flush = (force = false) => {
      const now = performance.now();
      if (!force && (!dirty || now - lastSent < minGap)) return;
      lastSent = now;
      dirty = false;
      this.send({ kind: "stick", id, x: round(x), y: round(y), at: now });
    };
    const move = (ev: PointerEvent) => {
      const r = base.getBoundingClientRect();
      const rad = r.width / 2;
      let dx = (ev.clientX - (r.left + rad)) / rad, dy = (ev.clientY - (r.top + rad)) / rad;
      const len = Math.hypot(dx, dy);
      if (len > 1) (dx /= len), (dy /= len);
      x = dx;
      y = dy;
      knob.style.transform = `translate(${dx * rad * 0.6}px, ${dy * rad * 0.6}px)`;
      dirty = true;
      flush();
    };
    base.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      active = true;
      base.setPointerCapture?.(ev.pointerId);
      move(ev);
    });
    base.addEventListener("pointermove", (ev) => active && move(ev));
    const end = () => {
      if (!active) return;
      active = false;
      x = y = 0;
      knob.style.transform = "";
      // 離したときの 0,0 は落ちると困るので ctrl チャネルで確実に送る
      this.session.send("control", { kind: "stick", id, x: 0, y: 0, at: performance.now() }, "ctrl");
    };
    base.addEventListener("pointerup", end);
    base.addEventListener("pointercancel", end);
    // input チャネルは落ちてもよい代わりに、押している間は値が変わらなくても定期的に送り直す
    const timer = setInterval(() => {
      if (active) {
        dirty = true;
        flush(performance.now() - lastSent > 100);
      }
    }, minGap);
    this.cleanups.push(() => clearInterval(timer));
    return base;
  }

  /** パッドの指の番号（指を置くたびに増える。再読み込みしても前の番号と重ならないよう時刻から始める） */
  private stroke = Date.now() % 1_000_000_000;

  private pad(n: Extract<UiNode, { type: "pad" }>): HTMLElement {
    const dot = h("div", { class: "gc-pad-dot" });
    const origin = h("div", { class: "gc-pad-origin" });
    const el = h("div", { class: "gc-pad", "data-control": n.id }, h("div", { class: "gc-pad-label" }, n.label ?? "指を置いてなぞる"), origin, dot);
    const minGap = 1000 / Math.max(1, Math.min(120, n.rate ?? 60));
    let pointer: number | null = null, stroke = 0, ox = 0, oy = 0, dx = 0, dy = 0, lastSent = 0, timer: ReturnType<typeof setTimeout> | null = null;
    const ev = (phase: "start" | "move" | "end", at: number) => ({ kind: "pad" as const, id: n.id, phase, stroke, dx: round1(dx), dy: round1(dy), at });
    const sendMove = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (pointer == null) return;
      lastSent = performance.now();
      this.send(ev("move", lastSent));
    };
    const place = (x: number, y: number, el2: HTMLElement) => {
      const r = el.getBoundingClientRect();
      el2.style.transform = `translate(${x - r.left}px, ${y - r.top}px)`;
    };
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (pointer != null) return; // 2 本目の指は数えない
      pointer = e.pointerId;
      stroke = ++this.stroke;
      ox = e.clientX;
      oy = e.clientY;
      dx = dy = 0;
      el.setPointerCapture?.(e.pointerId);
      el.classList.add("on");
      place(ox, oy, origin);
      place(ox, oy, dot);
      lastSent = performance.now();
      this.send(ev("start", eventTime(e)));
    });
    el.addEventListener("pointermove", (e) => {
      if (e.pointerId !== pointer) return;
      dx = e.clientX - ox;
      dy = e.clientY - oy;
      place(e.clientX, e.clientY, dot);
      const wait = minGap - (performance.now() - lastSent);
      if (wait <= 0) sendMove();
      else if (!timer) timer = setTimeout(sendMove, wait);
    });
    const end = (e?: PointerEvent) => {
      if (pointer == null || (e && e.pointerId !== pointer)) return;
      if (e) {
        dx = e.clientX - ox;
        dy = e.clientY - oy;
      }
      if (timer) clearTimeout(timer);
      timer = null;
      this.send(ev("end", e ? eventTime(e) : performance.now()));
      pointer = null;
      el.classList.remove("on");
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    // input チャネルは落ちることがあるので、指を止めている間も時々送り直す（合計の移動量なので何度届いても同じ）
    const keep = setInterval(() => pointer != null && performance.now() - lastSent > 120 && sendMove(), 120);
    this.cleanups.push(() => {
      clearInterval(keep);
      end();
    });
    return el;
  }

  // ---------------------------------------------------------------- スマホの向き（ジャイロ）

  /** センサーの許可（画面を描き直しても覚えておく） */
  private motionPerm: MotionPermission | null = null;
  /** 部品の id ごとの基底（calibrate の値が変わったら取り直す） */
  private readonly motionBase = new Map<string, { token: string; q: Quat }>();
  /** 基底を取った回数（motion の b） */
  private motionBaseCount = Date.now() % 1_000_000;
  /** 最後に届いた向き（端末→地面） */
  private motionLatest: Quat | null = null;

  private motion(n: Extract<UiNode, { type: "motion" }>): HTMLElement {
    const token = n.calibrate ?? "base";
    const el = h("div", { class: "gc-motion", "data-control": n.id });
    const minGap = 1000 / Math.max(1, Math.min(120, n.rate ?? 60));
    let stop: (() => void) | null = null;
    let lastSent = 0, lastRel: Quat | null = null, lastAt = 0, startedAt = 0;
    const base = () => {
      const b = this.motionBase.get(n.id);
      return b && b.token === token ? b.q : null;
    };
    const sendRel = (rel: Quat, at: number) => {
      lastSent = performance.now();
      this.send({ kind: "motion", id: n.id, q: [r4(rel[0]), r4(rel[1]), r4(rel[2]), r4(rel[3])], at, b: this.motionBaseCount });
    };
    const start = () => {
      if (stop) return;
      startedAt = performance.now();
      stop = watchOrientation((sm) => {
        this.motionLatest = sm.q;
        const b = base();
        if (!b) return;
        lastRel = relativeQuat(b, sm.q);
        lastAt = sm.at;
        if (performance.now() - lastSent >= minGap - 1) sendRel(lastRel, lastAt);
      });
    };
    // 基底を取る（縦に立てて画面を自分に向けた向き）
    const calibrate = (ev: Event): boolean => {
      const q = this.motionLatest;
      if (!q) return false;
      this.motionBase.set(n.id, { token, q });
      this.motionBaseCount++;
      lastRel = [0, 0, 0, 1];
      sendRel(lastRel, eventTime(ev));
      this.send({ kind: "submit", id: n.id, value: token, at: eventTime(ev) });
      this.buzz(30);
      return true;
    };
    const note = h("div", { class: "gc-motion-note", "data-testid": "motion-note" });
    const draw = () => {
      clear(el);
      const needsTap = this.motionPerm !== "granted" && this.motionPerm !== "not-needed" && hasPermissionApi();
      if (this.motionPerm === "denied" || this.motionPerm === "unsupported") {
        el.append(h("div", { class: "gc-msg size-m tone-danger" }, this.motionPerm === "denied" ? "センサーの使用が許可されませんでした。ページを再読み込みして「許可」を選んでください" : "このブラウザではセンサーが使えません（HTTPS で開いてください）"));
        return;
      }
      if (needsTap) {
        const b = h("button", { class: "gc-btn size-fill tone-primary", "data-control": `${n.id}-allow` }, "センサーを使う");
        b.addEventListener("click", () => {
          // iOS：タップの中で、await より前に呼ぶ
          void requestMotionPermission().then((r) => {
            this.motionPerm = r;
            if (r === "granted" || r === "not-needed") start();
            draw();
          });
        });
        el.append(h("div", { class: "gc-msg size-m" }, "スマホの傾きで操作します。ボタンを押して、センサーの使用を許可してください"), b);
        return;
      }
      start();
      if (!base()) {
        const b = h("button", { class: "gc-btn size-fill tone-primary gc-motion-ready", "data-control": `${n.id}-base` }, "構えた！");
        b.addEventListener("pointerdown", (ev) => {
          ev.preventDefault();
          if (calibrate(ev)) draw();
          else note.textContent = "センサーの値がまだ届いていません。少し待ってからもう一度";
        });
        el.append(h("div", { class: "gc-msg size-m gc-motion-prompt" }, n.prompt ?? "スマホを縦に立てて、画面を自分に向けて構えたら押す"), b, note);
        return;
      }
      const recal = h("button", { class: "gc-btn size-m", "data-control": `${n.id}-recal` }, "向きを直す");
      recal.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        calibrate(ev);
      });
      el.append(h("div", { class: "gc-row gc-motion-bar" }, h("span", { class: "gc-motion-hint" }, "縦に立てて押すと、まっすぐに戻る"), recal), note);
      if (n.hold) el.append(this.holdArea(n.hold.id, n.hold.label));
    };
    draw();
    // input チャネルは落ちることがあるので、動かしていなくても時々送り直す。センサーが動いていなければ知らせる
    const keep = setInterval(() => {
      if (lastRel && base() && performance.now() - lastSent > 100) sendRel(lastRel, lastAt);
      if (stop && !this.motionLatest && performance.now() - startedAt > 2500) note.textContent = "センサーの値が届きません。HTTPS で開いているか、センサーの許可を確かめてください";
    }, 100);
    this.cleanups.push(() => {
      clearInterval(keep);
      stop?.();
    });
    return el;
  }

  /** 押している間（画面の残りいっぱい）。press / release を送る */
  private holdArea(id: string, label: string): HTMLElement {
    const el = h("div", { class: "gc-hold", "data-control": id }, h("div", { class: "gc-hold-label" }, label));
    let pointer: number | null = null;
    el.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      if (pointer != null) return;
      pointer = ev.pointerId;
      el.setPointerCapture?.(ev.pointerId);
      el.classList.add("on");
      this.send({ kind: "press", id, at: eventTime(ev) });
      this.buzz(15);
    });
    const up = (ev?: PointerEvent) => {
      if (pointer == null || (ev && ev.pointerId !== pointer)) return;
      pointer = null;
      el.classList.remove("on");
      this.send({ kind: "release", id, at: ev ? eventTime(ev) : performance.now() });
    };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    this.cleanups.push(() => up());
    return el;
  }

  private choices(n: Extract<UiNode, { type: "choices" }>): HTMLElement {
    const box = h("div", { class: "gc-choices", "data-control": n.id });
    const picked = new Set<string>();
    for (const o of n.options) {
      const b = h("button", { class: "gc-choice", disabled: !!o.disabled, "data-value": o.value }, o.label);
      b.addEventListener("click", (ev) => {
        this.buzz();
        if (!n.multi) {
          box.querySelectorAll(".gc-choice").forEach((x) => x.classList.toggle("picked", x === b));
          this.send({ kind: "submit", id: n.id, value: o.value, at: eventTime(ev) });
          return;
        }
        if (picked.has(o.value)) picked.delete(o.value);
        else picked.add(o.value);
        b.classList.toggle("picked", picked.has(o.value));
      });
      box.append(b);
    }
    if (n.multi) {
      box.append(
        h("button", { class: "gc-btn size-m tone-primary", onclick: (ev: Event) => this.send({ kind: "change", id: n.id, value: [...picked], at: eventTime(ev) }) }, n.submitLabel ?? "決定"),
      );
    }
    return box;
  }

  private textInput(n: Extract<UiNode, { type: "text" }>): HTMLElement {
    const input = h("input", { type: "text", "data-id": n.id, placeholder: n.placeholder ?? "", maxLength: n.maxLength ?? 100, value: this.values.get(n.id) ?? n.value ?? "", enterKeyHint: "send" });
    const submit = (ev: Event) => {
      ev.preventDefault();
      this.send({ kind: "submit", id: n.id, value: input.value, at: eventTime(ev) });
    };
    return h(
      "form",
      { class: "gc-field", "data-control": n.id, onsubmit: submit },
      n.label ? h("label", null, n.label) : null,
      h("div", { class: "gc-inline" }, input, h("button", { class: "primary" }, n.submitLabel ?? "送る")),
    );
  }

  private numberInput(n: Extract<UiNode, { type: "number" }>): HTMLElement {
    const step = n.step ?? 1;
    const input = h("input", { type: "number", inputMode: "decimal", "data-id": n.id, min: n.min ?? "", max: n.max ?? "", step, value: this.values.get(n.id) ?? String(n.value ?? n.min ?? 0) });
    const clamp = (v: number) => Math.min(n.max ?? Infinity, Math.max(n.min ?? -Infinity, v));
    const bump = (d: number) => {
      input.value = String(clamp((Number(input.value) || 0) + d));
      this.buzz();
    };
    const submit = (ev: Event) => {
      ev.preventDefault();
      const v = clamp(Number(input.value));
      if (Number.isFinite(v)) this.send({ kind: "submit", id: n.id, value: v, at: eventTime(ev) });
    };
    return h(
      "form",
      { class: "gc-field", "data-control": n.id, onsubmit: submit },
      n.label ? h("label", null, n.label) : null,
      h(
        "div",
        { class: "gc-inline" },
        h("button", { type: "button", onclick: () => bump(-step) }, "−"),
        input,
        h("button", { type: "button", onclick: () => bump(step) }, "＋"),
        h("button", { class: "primary" }, n.submitLabel ?? "決定"),
      ),
    );
  }

  private custom(game: string, props: unknown): HTMLElement {
    const el = h("div", { class: "gc-custom" });
    const s = this.session;
    let disposed = false;
    this.cleanups.push(() => (disposed = true));
    void loadCustomController(game).then((mod) => {
      if (disposed) return;
      if (!mod) {
        el.textContent = `カスタム画面「${game}」が見つかりません（再読み込みしてください）`;
        return;
      }
      const subs: (() => void)[] = [];
      const inst = mod.mount(el, props, {
        me: s.me!,
        send: (data) => s.send("custom", { game, data }),
        onMessage: (cb) => {
          const u = s.custom.on((g, d) => g === game && cb(d));
          subs.push(u);
          return u;
        },
        sendControl: (ev) => s.sendControl(ev),
        vibrate: (p) => vibrate(p),
        stats: () => s.link.transport.stats(),
      });
      this.customs.push({ unmount: () => (subs.forEach((u) => u()), inst.unmount()) });
    });
    return el;
  }

  dispose(): void {
    this.cleanups.splice(0).forEach((f) => f());
    this.customs.splice(0).forEach((c) => c.unmount());
    this.unguard?.();
    this.unguard = null;
  }
}

function r4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

/** iOS など、センサーの使用に許可（タップ）が要るブラウザか */
function hasPermissionApi(): boolean {
  const O = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: unknown } }).DeviceOrientationEvent;
  return typeof O?.requestPermission === "function";
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}
