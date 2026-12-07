// フェーズ2：WebRTC + QR の接続確認用のコントローラ
import "../style/base.css";
import "../style/app.css";
import { readConfig, BUILD_ID } from "../core/config";
import { connectBroadcast } from "../core/transport/broadcast";
import type { Transport } from "../core/transport/types";
import { controllerLink } from "../core/protocol/link";
import { PROTOCOL_VERSION } from "../core/protocol/messages";
import { h, $, clear } from "../core/ui/dom";
import { ConnectView, takeOfferFromUrl } from "./connect-view";

const cfg = readConfig();
const app = $("#app");

function connected(t: Transport): void {
  clear(app);
  const status = h("p", { "data-testid": "status" }, "接続した。welcome 待ち…");
  const btn = h("button", { class: "primary big" }, "押す");
  app.append(h("main", { class: "connect" }, h("h2", null, "コントローラ（接続確認）"), status, btn));
  const link = controllerLink(t);
  link.on((e) => {
    if (e.t === "welcome") status.textContent = `接続した: ${e.p.player.id}`;
  });
  link.send("hello", { token: null, name: "テスト", build: BUILD_ID, protocol: PROTOCOL_VERSION });
  btn.onclick = () => link.send("control", { kind: "press", id: "a", at: performance.now() });
  t.onClose(() => (status.textContent = "切断された"));
  addEventListener("pagehide", () => t.close("pagehide"));
}

if (cfg.transport === "bc") {
  app.append(h("p", { class: "connect" }, "親機（タブ）を探しています…"));
  void connectBroadcast(cfg.room).then(connected);
} else {
  const view = new ConnectView(cfg, {
    title: "遊び大全に参加",
    onConnected: (t) => {
      view.releaseCamera();
      connected(t);
    },
  });
  app.append(view.el);
  view.start(takeOfferFromUrl());
}
