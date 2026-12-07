// 親機のプレイヤー枠カード
import type { HostPlayer } from "../core/session/host-session";
import { h } from "../core/ui/dom";

const STATUS_TEXT = { connecting: "接続中", connected: "接続", disconnected: "切断中", left: "退室" } as const;

export function playerCard(p: HostPlayer, opts: { holdMs: number; now: number; onKick?: (p: HostPlayer) => void; extra?: Node | string | null }): HTMLElement {
  const rtt = p.clock.rtt;
  let sub: string = STATUS_TEXT[p.status];
  if (p.status === "connected" && rtt != null) sub += ` ・ ${Math.round(rtt)}ms`;
  if (p.status === "disconnected" && p.disconnectedAt != null) {
    const left = Math.max(0, opts.holdMs - (opts.now - p.disconnectedAt));
    const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
    sub += `（あと ${m}:${String(s).padStart(2, "0")} 枠を保持）`;
  }
  return h(
    "div",
    { class: `player-card ${p.status}`, style: `--pc:${p.color}`, "data-player": p.id },
    h("div", { class: "pc-icon" }, p.icon),
    h(
      "div",
      { class: "pc-body" },
      h("div", { class: "pc-name" }, h("span", { class: "pc-order" }, `${p.order}`), p.name),
      h("div", { class: "pc-status" }, h("span", { class: `dot ${p.status}` }), " ", sub),
      p.buildMismatch ? h("div", { class: "pc-warn" }, "版が違う（再読み込みを）") : null,
      opts.extra ?? null,
    ),
    opts.onKick ? h("button", { class: "pc-kick", title: "退出させる", onclick: () => confirm(`${p.name} を退出させますか？`) && opts.onKick!(p) }, "×") : null,
  );
}
