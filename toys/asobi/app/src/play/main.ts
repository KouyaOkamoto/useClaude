// フェーズ1：Transport の動作確認用の最小のコントローラ（BroadcastChannel のみ）
import "../style/base.css";
import { readConfig, BUILD_ID } from "../core/config";
import { connectBroadcast } from "../core/transport/broadcast";
import { controllerLink } from "../core/protocol/link";
import { PROTOCOL_VERSION } from "../core/protocol/messages";
import { h, $ } from "../core/ui/dom";

const cfg = readConfig();
const status = h("p", null, "接続中…");
const btn = h("button", { class: "primary", disabled: true }, "押す");
$("#app").append(h("main", { style: "padding:16px" }, h("h1", null, "コントローラ（Transport 確認）"), status, btn));

if (cfg.transport === "bc") {
  connectBroadcast(cfg.room).then((t) => {
    const link = controllerLink(t);
    link.on((e) => {
      if (e.t === "welcome") status.textContent = `接続した: ${e.p.player.id}`;
    });
    link.send("hello", { token: null, name: "テスト", build: BUILD_ID, protocol: PROTOCOL_VERSION });
    btn.disabled = false;
    btn.onclick = () => link.send("control", { kind: "press", id: "a", at: performance.now() });
    t.onClose(() => (status.textContent = "切断された"));
    addEventListener("pagehide", () => t.close("pagehide"));
  });
} else status.textContent = "WebRTC は未実装。?t=bc で開く";
