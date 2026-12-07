import "./style/base.css";
import { registerServiceWorker } from "./core/util/sw";

registerServiceWorker();

document.getElementById("open-dev")?.addEventListener("click", () => {
  window.open("host.html?t=bc", "_blank");
  for (let i = 0; i < 3; i++) window.open("play.html?t=bc", "_blank", "width=420,height=760");
});
