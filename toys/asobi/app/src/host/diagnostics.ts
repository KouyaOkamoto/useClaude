// 親機の診断画面：接続一覧、候補の種類（mDNS か実 IP か）、RTT、受信レート、環境
import { describeCandidate, environmentRows, onlyMdns, summarizeCandidates } from "../core/diagnostics";
import type { HostSession } from "../core/session/host-session";
import { candidatesFromSdp } from "../core/transport/webrtc";
import { decodeSignal } from "../core/signaling/sdp";
import { clear, h } from "../core/ui/dom";
import type { JoinPanel } from "./join-panel";

export class HostDiagnostics {
  readonly el = h("div", { class: "modal diag hidden", "data-testid": "diag" });
  private readonly body = h("div", { class: "diag-body" });
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly session: HostSession,
    private readonly join: JoinPanel | null,
  ) {
    this.el.append(h("div", { class: "modal-box" }, h("div", { class: "modal-head" }, h("h2", null, "診断"), h("button", { onclick: () => this.close() }, "閉じる")), this.body));
    this.el.addEventListener("click", (e) => e.target === this.el && this.close());
  }

  open(): void {
    this.el.classList.remove("hidden");
    void this.render();
    this.timer = setInterval(() => void this.render(), 1000);
  }

  close(): void {
    this.el.classList.add("hidden");
    if (this.timer) clearInterval(this.timer);
  }

  private async render(): Promise<void> {
    const now = performance.now();
    const rows = await Promise.all(
      this.session.list().map(async (p) => {
        const st = p.link ? await p.link.transport.stats() : null;
        return { p, st };
      }),
    );
    const t = h(
      "table",
      { class: "grid diag-table", "data-testid": "diag-table" },
      h("tr", null, ...["プレイヤー", "状態", "通信路", "自分（親機）の候補", "相手の候補", "使っている組", "RTT（ping / ICE）", "時計のずれ", "受信/秒 ctrl・input", "受信量", "ICE / 接続"].map((x) => h("th", null, x))),
    );
    for (const { p, st } of rows) {
      const warn = st && onlyMdns(st.localCandidates) ? " ⚠" : "";
      t.append(
        h(
          "tr",
          { "data-player": p.id },
          h("td", { style: `color:${p.color}` }, `${p.icon} ${p.name}`),
          h("td", null, p.status + (p.buildMismatch ? "（版違い）" : "")),
          h("td", null, st?.kind ?? "—"),
          h("td", { class: "cand-local" }, st ? summarizeCandidates(st.localCandidates) + warn : "—"),
          h("td", { class: "cand-remote" }, st ? summarizeCandidates(st.remoteCandidates) : "—"),
          h("td", null, st ? `${describeCandidate(st.selectedLocal)} ⇄ ${describeCandidate(st.selectedRemote)}` : "—"),
          h("td", null, `${fmtMs(p.clock.rtt)} / ${fmtMs(st?.iceRtt ?? null)}`),
          h("td", null, p.clock.offset == null ? "—" : `${Math.round(p.clock.offset)}ms ±${Math.round(p.clock.uncertainty ?? 0)}`),
          h("td", null, `${p.rate.ctrl.perSecond(now)} ・ ${p.rate.input.perSecond(now)}`),
          h("td", null, st ? `${kb(st.bytesReceived)} 受 / ${kb(st.bytesSent)} 送` : "—"),
          h("td", null, st ? Object.values(st.detail).join(" / ") : "—"),
        ),
      );
    }
    if (!rows.length) t.append(h("tr", null, h("td", { colSpan: 11, class: "muted" }, "まだ誰もつながっていません")));

    const offerRows: [string, string][] = [];
    const cur = this.join?.acceptor.current;
    if (cur) {
      try {
        const cands = candidatesFromSdp((await decodeSignal(cur.text)).sdp);
        offerRows.push(["いまの offer の候補", summarizeCandidates(cands) + (onlyMdns(cands) ? " ⚠ mDNS だけ（テザリングだとつながらないかも。カメラを許可して作り直す）" : "")]);
        offerRows.push(["offer の大きさ", `${cur.text.length} 文字（${cur.text[0] === "M" ? "最小 SDP" : "deflate"}）・ ICE 収集 ${cur.gathering === "complete" ? "完了" : "タイムアウト"}`]);
      } catch (e) {
        offerRows.push(["いまの offer", String(e)]);
      }
    }
    if (this.join) offerRows.push(["QR の読み取り", this.join.scannerEngine ?? "カメラ未起動"]);
    const env = await environmentRows(offerRows);
    clear(this.body);
    this.body.append(
      h("h3", null, "接続"),
      h("div", { class: "diag-scroll" }, t),
      h("p", { class: "muted small" }, "mDNS = ブラウザが IP を xxx.local で隠した候補。テザリングでは名前が解決できずつながらないことがある。実 IP が出るのはカメラを許可したページ。相手の候補が「非公開」なのは、相手が mDNS で、通信してきた送信元から見つけた（prflx）ため。"),
      h("h3", null, "この端末"),
      h("table", { class: "grid" }, ...env.map(([k, v]) => h("tr", null, h("th", null, k), h("td", null, v)))),
    );
  }
}

function fmtMs(v: number | null): string {
  return v == null ? "—" : `${Math.round(v)}ms`;
}
function kb(n: number): string {
  return n < 1024 ? `${n}B` : `${(n / 1024).toFixed(1)}KB`;
}
