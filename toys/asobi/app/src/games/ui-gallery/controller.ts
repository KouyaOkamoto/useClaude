// 部品見本のカスタムコントローラ：タップした位置を親機に送り、返事（echo）を表示する
import type { CustomController } from "../../core/game/types";

const ctl: CustomController = {
  mount(el, props, api) {
    const color = (props as { color?: string })?.color ?? "#888";
    el.innerHTML = "";
    const pad = document.createElement("div");
    pad.style.cssText = `flex:1;min-height:200px;border-radius:16px;border:3px dashed ${color};display:grid;place-items:center;font-size:1.1rem;touch-action:none`;
    pad.textContent = "ここをタップ";
    const out = document.createElement("div");
    out.className = "muted";
    out.style.textAlign = "center";
    el.append(pad, out);
    pad.addEventListener("pointerdown", (e) => {
      const r = pad.getBoundingClientRect();
      api.send({ x: Math.round(((e.clientX - r.left) / r.width) * 100), y: Math.round(((e.clientY - r.top) / r.height) * 100) });
      api.vibrate(10);
    });
    const off = api.onMessage((d) => (out.textContent = `親機から: ${JSON.stringify(d)}`));
    return { unmount: () => off() };
  },
};
export default ctl;
