// ジャイロの確認ページ（gyro.html）。スマホで開いて、ブラウザからジャイロが使えるかと、
// 「縦に立てて基底を取る → 倒すと画面の竹刀が連動する」かを確かめる。親機は要らない（スマホだけで動く）。
import "./style/base.css";
import * as THREE from "three";
import { normalizeAvatar, randomAvatar } from "./core/avatar";
import { GUARD_POSE, createAvatar3D } from "./core/avatar/model3d";
import { h } from "./core/ui/dom";
import { angleBetween, relativeQuat, requestMotionPermission, swordAngles, watchMotion, watchOrientation, type Quat } from "./core/util/motion";

const app = document.getElementById("app")!;
const stage = h("div", { class: "gy-stage" });
const info = h("div", { class: "gy-info", "data-testid": "gy-info" });
const nums = h("div", { class: "gy-nums", "data-testid": "gy-nums" });
const startBtn = h("button", { class: "primary big", "data-testid": "gy-start" }, "センサーを使う");
const baseBtn = h("button", { class: "primary big", disabled: true, "data-testid": "gy-base" }, "基底を取る");
const lockBtn = h("button", { class: "small" }, "全画面・縦に固定（Android）");
app.append(
  h(
    "main",
    { class: "gy" },
    h("h1", null, "ジャイロの確認"),
    info,
    stage,
    h("div", { class: "gy-buttons" }, startBtn, baseBtn),
    h("p", { class: "gy-how" }, "① 「センサーを使う」→ 許可　② スマホを縦にして立て、画面を自分に向けて「基底を取る」　③ 前に倒す・横に倒す・ねじる・振る"),
    nums,
    h("div", { class: "gy-buttons" }, lockBtn, h("a", { href: "./" }, "← 遊び大全")),
    h("p", { class: "gy-how small" }, "iPhone は画面の向きを固定できないので、コントロールセンターで「画面縦向きのロック」をオンにして試してください（オフだと横にしたときに画面が回る）。値は端末の向きで計算するので、画面が回っても変わりません。"),
  ),
);

const style = document.createElement("style");
style.textContent = `
.gy { max-width: 640px; margin: 0 auto; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
.gy h1 { margin: 0; font-size: 1.3rem; }
.gy-stage { position: relative; height: 46vh; min-height: 240px; border-radius: 16px; overflow: hidden; background: #cfe0ef; }
.gy-stage canvas { width: 100%; height: 100%; display: block; }
.gy-buttons { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.gy-buttons .big { flex: 1; min-height: 56px; font-size: 1.1rem; }
.gy-info { font-size: .9rem; line-height: 1.5; }
.gy-info .ok { color: var(--ok); font-weight: 700; } .gy-info .ng { color: var(--bad); font-weight: 700; }
.gy-nums { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; font-variant-numeric: tabular-nums; font-size: .95rem; }
.gy-nums b { font-size: 1.3rem; }
.gy-how { margin: 0; color: var(--muted); font-size: .9rem; }
`;
document.head.append(style);

// ---------------------------------------------------------------- 環境

const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const hasOrientation = "DeviceOrientationEvent" in window;
const needsPermission = typeof (window.DeviceOrientationEvent as unknown as { requestPermission?: unknown })?.requestPermission === "function";
const hasGenericSensor = "RelativeOrientationSensor" in window;
const env = {
  端末: isIOS ? "iOS / iPadOS" : /Android/.test(ua) ? "Android" : "その他",
  HTTPS: window.isSecureContext,
  deviceorientation: hasOrientation,
  "許可が必要（requestPermission）": needsPermission,
  "Generic Sensor（RelativeOrientationSensor）": hasGenericSensor,
};
let permission = "未確認";
let rate = 0;
let motionRate = 0;
function renderInfo() {
  const yes = (v: boolean) => h("span", { class: v ? "ok" : "ng" }, v ? "あり" : "なし");
  info.replaceChildren(
    ...Object.entries(env).map(([k, v]) => h("div", null, `${k}：`, typeof v === "boolean" ? yes(v) : v)),
    h("div", null, "許可：", h("span", { class: permission === "使える" ? "ok" : permission.startsWith("未") ? "" : "ng" }, permission)),
    h("div", null, `受信：向き ${rate} 回/秒・動き ${motionRate} 回/秒`),
  );
}
renderInfo();

// ---------------------------------------------------------------- 3D（一人称：相手が見えて、自分の竹刀が透ける）

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.outputColorSpace = THREE.SRGBColorSpace;
stage.append(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color("#cfe0ef");
scene.add(new THREE.HemisphereLight("#ffffff", "#8090a0", 1.8));
const sun = new THREE.DirectionalLight("#ffffff", 2);
sun.position.set(3, 8, 6);
scene.add(sun);
const floor = new THREE.Mesh(new THREE.CircleGeometry(7, 48), new THREE.MeshToonMaterial({ color: "#d9c7a0" }));
floor.rotation.x = -Math.PI / 2;
scene.add(floor);
const camera = new THREE.PerspectiveCamera(62, 1, 0.05, 100);
camera.position.set(0, 3.3, 4.2);
camera.lookAt(0, 2.6, -1);
scene.add(camera);

// 相手（この端末のアバターがあればそれ、なければランダム）
let mine = null;
try {
  mine = JSON.parse(localStorage.getItem("asobi.avatar") ?? "null");
} catch {
  mine = null;
}
const opp = createAvatar3D(mine ? normalizeAvatar(mine) : randomAvatar(), { color: "#3e8ef7" });
opp.pose(GUARD_POSE);
opp.group.position.set(0, 0, -2.4);
scene.add(opp.group);

// 自分の竹刀（カメラに付ける。半透明）
const shinai = new THREE.Group();
const see = (c: string) => new THREE.MeshToonMaterial({ color: c, transparent: true, opacity: 0.5, depthWrite: false });
const blade = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 2.2, 16), see("#e9d9a6"));
blade.position.y = 1.45;
const tip = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 8), see("#f3efe4"));
tip.position.y = 2.55;
const tsuba = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 24), see("#3a2e28"));
tsuba.position.y = 0.32;
const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.08, 0.6, 14), see("#f4f0e8"));
for (const y of [0.9, 1.6, 2.3]) {
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.03, 14), see("#6b4a2a"));
  band.position.y = y;
  shinai.add(band);
}
shinai.add(blade, tip, tsuba, grip);
// 手の位置（画面の右下）。縦に立てた基底で、竹刀はまっすぐ上を向く
shinai.position.set(0.32, -0.75, -1.3);
shinai.scale.setScalar(0.62);
camera.add(shinai);

function resize() {
  const r = stage.getBoundingClientRect();
  renderer.setSize(r.width, r.height, false);
  camera.aspect = r.width / Math.max(1, r.height);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);
resize();

// ---------------------------------------------------------------- センサー

let base: Quat | null = null;
let now: Quat | null = null;
let raw = { alpha: 0, beta: 0, gamma: 0 };
let swing = 0, swingPeak = 0;
let count = 0, mcount = 0;
let interval = 0;
/** 基底を取ってからの「じっとしている間」の向きのずれ（ジャイロのドリフト） */
let stillFrom: { q: Quat; at: number } | null = null;
let drift = "—";

setInterval(() => {
  rate = count;
  motionRate = mcount;
  count = mcount = 0;
  renderInfo();
}, 1000);

startBtn.addEventListener("click", () => {
  // タップの中で、await より前に呼ぶ（iOS）
  requestMotionPermission().then((r) => {
    permission = r === "granted" || r === "not-needed" ? "使える" : r === "denied" ? "断られた（設定で許可するか、ページを開き直す）" : "使えない（HTTPS でない・未対応）";
    renderInfo();
    if (permission !== "使える") return;
    watchOrientation((s) => {
      count++;
      now = s.q;
      raw = s;
      baseBtn.disabled = false;
      if (!base) base = s.q; // 最初の 1 回で仮の基底
    });
    watchMotion((r, _a, at, iv) => {
      mcount++;
      interval = iv;
      swing = Math.hypot(...r);
      swingPeak = Math.max(swingPeak * 0.995, swing);
      // じっとしている間のずれを測る
      if (swing < 3 && now) {
        if (!stillFrom) stillFrom = { q: now, at };
        else if (at - stillFrom.at > 3000) drift = `${(angleBetween(stillFrom.q, now) / ((at - stillFrom.at) / 60000)).toFixed(1)} °/分`;
      } else stillFrom = null;
    });
    setTimeout(() => {
      if (!now) {
        permission = "許可は出たが、値が来ない（センサーのない端末）";
        renderInfo();
      }
    }, 1500);
    startBtn.disabled = true;
    startBtn.textContent = "センサー：使用中";
  });
});

baseBtn.addEventListener("click", () => {
  if (now) base = now;
  swingPeak = 0;
  navigator.vibrate?.(30);
});

lockBtn.addEventListener("click", async () => {
  try {
    await document.documentElement.requestFullscreen();
    await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.("portrait");
  } catch {
    /* 対応していない */
  }
});

// ---------------------------------------------------------------- 毎フレーム

function frame() {
  if (base && now) {
    const rel = relativeQuat(base, now);
    // 端末の座標（x 右・y 上・z 手前）＝ カメラの座標なので、そのまま竹刀の向きにする
    shinai.quaternion.set(rel[0], rel[1], rel[2], rel[3]);
    const a = swordAngles(rel);
    nums.replaceChildren(
      h("div", null, "前に倒す ", h("b", null, `${a.forward.toFixed(0)}°`)),
      h("div", null, "横に倒す ", h("b", null, `${a.side.toFixed(0)}°`)),
      h("div", null, "ねじり ", h("b", null, `${a.twist.toFixed(0)}°`)),
      h("div", null, "振りの速さ ", h("b", null, `${swing.toFixed(0)}`), ` °/秒（最大 ${swingPeak.toFixed(0)}）`),
      h("div", null, `生の値 α ${raw.alpha.toFixed(0)} β ${raw.beta.toFixed(0)} γ ${raw.gamma.toFixed(0)}`),
      h("div", null, `向きのずれ（じっとした時）${drift}・動きの間隔 ${interval ? interval.toFixed(0) + "ms" : "—"}`),
    );
  }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// E2E 用
(window as unknown as { asobiGyro: unknown }).asobiGyro = { get base() { return base; }, get now() { return now; }, shinai };
