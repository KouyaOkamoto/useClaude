// 3D アバターの確認用ページ（avatar3d.html）。2D のアバターから作った 3D モデルを並べて見る。
//   ?mode=lineup（既定）… いろいろな髪型・輪郭・小物のアバターを並べる（この端末で作ったアバターがあれば先頭に）
//   ?mode=turn&i=N     … N 番目のアバターを 4 方向から＋4 つの表情
//   ?mode=duel         … 2 人が向かい合って構える
//   ?still=1           … 止めて描く（スクリーンショット用）
import "./style/base.css";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EXPRESSIONS, EXPRESSION_LABELS, normalizeAvatar, type AvatarData } from "./core/avatar";
import { REST_POSE, createAvatar3D, type Avatar3D } from "./core/avatar/model3d";
import { PLAYER_COLORS } from "./core/session/host-session";

const params = new URLSearchParams(location.search);
const mode = params.get("mode") ?? "lineup";
const still = params.has("still");

/** 髪型・輪郭・小物がひととおり出る組み合わせ */
const SAMPLES: AvatarData[] = [
  [0, 1, 1, 0, 1, 1, 0, 0, 0],
  [1, 2, 4, 3, 6, 2, 4, 6, 7],
  [2, 3, 5, 5, 3, 3, 5, 0, 0],
  [3, 0, 3, 1, 7, 4, 1, 1, 5],
  [4, 4, 8, 0, 0, 1, 2, 9, 1],
  [5, 1, 7, 9, 7, 2, 0, 8, 0],
  [6, 5, 2, 0, 4, 3, 3, 4, 2],
  [7, 7, 6, 4, 2, 6, 7, 7, 4],
  [0, 6, 9, 6, 5, 1, 6, 3, 5],
  [1, 2, 0, 0, 1, 0, 0, 5, 3],
].map(([face, skin, hair, hairColor, eyes, brows, mouth, acc, accColor]) => normalizeAvatar({ v: 1, face, skin, hair, hairColor, eyes, brows, mouth, acc, accColor }));

function ownAvatar(): AvatarData | null {
  for (const st of [localStorage, sessionStorage]) {
    try {
      const raw = st.getItem("asobi.avatar");
      if (raw) return normalizeAvatar(JSON.parse(raw));
    } catch {
      /* 読めなければなし */
    }
  }
  return null;
}

const app = document.getElementById("app")!;
app.style.cssText = "position:fixed;inset:0";
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
app.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color("#dfe9f3");
scene.fog = new THREE.Fog("#dfe9f3", 30, 60);
scene.add(new THREE.HemisphereLight("#ffffff", "#8a9bb0", 1.6));
const sun = new THREE.DirectionalLight("#ffffff", 2.2);
sun.position.set(6, 12, 9);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 12, bottom: -6, near: 1, far: 40 });
scene.add(sun);
const floor = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.MeshToonMaterial({ color: "#c9d8c0" }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

const avatars: Avatar3D[] = [];
const label = (text: string, x: number, z: number) => {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const g = c.getContext("2d")!;
  g.font = "bold 34px system-ui, sans-serif";
  g.textAlign = "center";
  g.fillStyle = "#33404f";
  g.fillText(text, 128, 44);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.6), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, 0.02, z + 1.3);
  scene.add(m);
};

if (mode === "duel") {
  // 向かい合って構える（刀を持ったときの見え方）
  const own = ownAvatar();
  const pair = [own ?? SAMPLES[0], SAMPLES[2]];
  pair.forEach((data, k) => {
    const av = createAvatar3D(data, { color: PLAYER_COLORS[k === 0 ? 0 : 1] });
    av.group.position.set(k === 0 ? -2.6 : 2.6, 0, 0);
    av.group.rotation.y = k === 0 ? Math.PI / 2 : -Math.PI / 2;
    scene.add(av.group);
    avatars.push(av);
  });
  camera.position.set(0.5, 6, 15);
  controls.target.set(0, 2.1, 0);
} else if (mode === "turn") {
  const i = Number(params.get("i") ?? 0);
  const own = ownAvatar();
  const data = params.get("own") && own ? own : SAMPLES[i % SAMPLES.length];
  const color = PLAYER_COLORS[i % PLAYER_COLORS.length];
  const angles: [number, string][] = [[0, "正面"], [Math.PI / 4, "ななめ"], [Math.PI / 2, "横"], [Math.PI, "後ろ"]];
  angles.forEach(([ang, name], k) => {
    const av = createAvatar3D(data, { color });
    av.group.position.set((k - 1.5) * 3.2, 0, -2.2);
    av.group.rotation.y = -ang;
    scene.add(av.group);
    avatars.push(av);
    void name;
  });
  EXPRESSIONS.forEach((e, k) => {
    const av = createAvatar3D(data, { color, expression: e });
    av.group.position.set((k - 1.5) * 3.2, 0, 3.2);
    av.group.rotation.y = -0.25;
    av.pose(REST_POSE);
    scene.add(av.group);
    avatars.push(av);
    label(EXPRESSION_LABELS[e], (k - 1.5) * 3.2, 3.2);
  });
  camera.position.set(0, 12, 21);
  controls.target.set(0, 1.9, 0.4);
} else {
  const own = ownAvatar();
  const list = own ? [own, ...SAMPLES.slice(0, 9)] : SAMPLES;
  list.forEach((data, k) => {
    const row = k < 5 ? 0 : 1;
    const col = k % 5;
    const av = createAvatar3D(data, { color: PLAYER_COLORS[k % PLAYER_COLORS.length] });
    av.pose(REST_POSE);
    av.group.position.set((col - 2) * 3 + row * 1.5, 0, row === 0 ? 2.2 : -2.2);
    av.group.rotation.y = (col - 2) * -0.12;
    scene.add(av.group);
    avatars.push(av);
    if (own && k === 0) label("あなた", av.group.position.x, av.group.position.z);
  });
  camera.position.set(0, 9.5, 21);
  controls.target.set(0.6, 2, 0);
}

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
resize();

const t0 = performance.now();
function frame(now: number) {
  const t = (now - t0) / 1000;
  if (!still)
    avatars.forEach((av, k) => {
      av.body.position.y = Math.abs(Math.sin(t * 2 + k)) * 0.04;
      av.head.rotation.z = Math.sin(t * 1.3 + k) * 0.05;
    });
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// スクリーンショット用：顔の絵を読み終わって 2 フレーム描いたら
(window as unknown as { avatar3dReady: Promise<void> }).avatar3dReady = Promise.all(avatars.map((a) => a.ready)).then(
  () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
);
