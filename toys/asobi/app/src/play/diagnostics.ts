// コントローラの診断画面：自分の通信路の候補・RTT・環境
import { describeCandidate, environmentRows, summarizeCandidates } from "../core/diagnostics";
import type { ControllerSession } from "../core/session/controller-session";
import { clear, h } from "../core/ui/dom";

export function openControllerDiagnostics(session: ControllerSession | null): void {
  const body = h("div", { class: "diag-body" });
  const close = () => {
    clearInterval(timer);
    el.remove();
  };
  const el = h("div", { class: "modal diag", "data-testid": "ctl-diag" }, h("div", { class: "modal-box" }, h("div", { class: "modal-head" }, h("h2", null, "診断"), h("button", { onclick: close }, "閉じる")), body));
  const render = async () => {
    const st = session && !session.closed ? await session.link.transport.stats() : null;
    const rows: [string, string][] = st
      ? [
          ["通信路", st.kind],
          ["自分の候補", summarizeCandidates(st.localCandidates)],
          ["親機の候補", summarizeCandidates(st.remoteCandidates)],
          ["使っている組", `${describeCandidate(st.selectedLocal)} ⇄ ${describeCandidate(st.selectedRemote)}`],
          ["RTT（親機が測定 / ICE）", `${session?.rtt == null ? "—" : Math.round(session.rtt) + "ms"} / ${st.iceRtt == null ? "—" : Math.round(st.iceRtt) + "ms"}`],
          ["受信数 ctrl・input", `${session!.link.stats.received.ctrl} ・ ${session!.link.stats.received.input}`],
          ["送信数 ctrl・input", `${session!.link.stats.sent.ctrl} ・ ${session!.link.stats.sent.input}`],
          ["状態", Object.values(st.detail).join(" / ")],
        ]
      : [["通信路", "未接続"]];
    const env = await environmentRows();
    clear(body);
    body.append(h("table", { class: "grid" }, ...[...rows, ...env].map(([k, v]) => h("tr", null, h("th", null, k), h("td", null, v)))));
  };
  const timer = setInterval(() => void render(), 1000);
  void render();
  document.body.append(el);
}
