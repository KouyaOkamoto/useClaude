// フェーズ2：WebRTC + QR の接続確認用の親機
import "../style/base.css";
import "../style/app.css";
import { readConfig, BUILD_ID } from "../core/config";
import { BroadcastChannelAcceptor } from "../core/transport/broadcast";
import type { Transport, TransportAcceptor } from "../core/transport/types";
import { hostLink, type HostLink } from "../core/protocol/link";
import { h, $, clear } from "../core/ui/dom";
import { JoinPanel } from "./join-panel";

const cfg = readConfig();
const app = $("#app");
const list = h("ul", { "data-testid": "conn-list" });
const log = h("pre", { class: "mono" });
const main = h("main", { style: "padding:16px;display:flex;flex-direction:column;gap:16px" }, h("h1", null, "親機（接続確認）"), h("p", { class: "muted" }, `transport=${cfg.transport} build=${BUILD_ID}`));
app.append(main);

let acceptor: TransportAcceptor;
let panel: JoinPanel | null = null;
if (cfg.transport === "bc") acceptor = new BroadcastChannelAcceptor(cfg.room);
else {
  panel = new JoinPanel(cfg);
  acceptor = panel.acceptor;
  main.append(panel.el);
}
main.append(list, log);

const links = new Set<HostLink>();
const render = async () => {
  clear(list);
  for (const l of links) {
    const s = await l.transport.stats();
    const cand = s.selectedRemote ? `${s.selectedRemote.addressKind} ${s.selectedRemote.address}` : "";
    list.append(h("li", null, `${l.transport.kind} ${l.transport.id} recv=${l.stats.received.ctrl}/${l.stats.received.input} ${cand}`));
  }
};
acceptor.onConnection((t: Transport) => {
  const link = hostLink(t);
  links.add(link);
  if (panel) panel.nextNumber = () => links.size + 1;
  t.onClose(() => {
    links.delete(link);
    void render();
  });
  link.on((e, ch) => {
    log.textContent = `${ch} ${e.t} ${JSON.stringify(e.p)}\n` + (log.textContent ?? "").slice(0, 2000);
    if (e.t === "hello") {
      link.send("welcome", { player: { id: t.id, name: e.p.name, color: "#d9774b", icon: "🙂", order: links.size, status: "connected" }, token: t.id, resumed: false, build: BUILD_ID });
    }
    void render();
  });
  void render();
});
