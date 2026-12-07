// フェーズ1：Transport の動作確認用の最小の親機（BroadcastChannel のみ）
import "../style/base.css";
import { readConfig, BUILD_ID } from "../core/config";
import { BroadcastChannelAcceptor } from "../core/transport/broadcast";
import { hostLink, type HostLink } from "../core/protocol/link";
import { h, $, clear } from "../core/ui/dom";

const cfg = readConfig();
const app = $("#app");
const list = h("ul");
const log = h("pre", { class: "mono" });
app.append(h("main", { style: "padding:16px" }, h("h1", null, "親機（Transport 確認）"), h("p", { class: "muted" }, `transport=${cfg.transport} room=${cfg.room}`), list, log));

if (cfg.transport !== "bc") {
  list.append(h("li", null, "WebRTC は未実装。?t=bc で開く"));
} else {
  const links = new Set<HostLink>();
  const render = () => {
    clear(list);
    for (const l of links) list.append(h("li", null, `${l.transport.id} recv=${l.stats.received.ctrl}/${l.stats.received.input}`));
  };
  const acc = new BroadcastChannelAcceptor(cfg.room);
  acc.onConnection((t) => {
    const link = hostLink(t);
    links.add(link);
    t.onClose(() => {
      links.delete(link);
      render();
    });
    link.on((e, ch) => {
      log.textContent = `${ch} ${e.t} ${JSON.stringify(e.p)}\n` + (log.textContent ?? "").slice(0, 2000);
      if (e.t === "hello") {
        link.send("welcome", { player: { id: t.id, name: e.p.name, color: "#d9774b", icon: "🙂", order: links.size, status: "connected" }, token: t.id, resumed: false, build: BUILD_ID });
      }
      render();
    });
    render();
  });
}
