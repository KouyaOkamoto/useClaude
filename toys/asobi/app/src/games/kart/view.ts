// カートの 3D 表示（three.js）。親機の画面を人数で分けて（1〜4）、それぞれのカートの後ろから見た視点を描く。
//
//   舞台：晴れた原っぱの中のサーキット（このゲームのための絵。ほかのゲームのコースを写したものではない）
//     道はコースの中心線から作る帯。カーブの内外には赤白の縁石、芝の外に低い壁、壁の外に木。
//   カート：eracoon の Racing Assets v1（CC0）のカートを、プレイヤー色に塗って使う。運転席にアバターを乗せる。
//   効果：ドリフトの火花（段で色が変わる）、ミニターボ・ニトロの炎、ニトロの燃料タンク（取ると消えて、少しして戻る）
import * as THREE from "three";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import kartObj from "./assets/kart.obj?raw";
import type { AvatarData } from "../../core/avatar/schema";
import type { Expression } from "../../core/avatar/parts";
import { createAvatar3D, type Avatar3D } from "../../core/avatar/model3d";
import { driftLevel, NITRO_SPEED, VMAX, type Kart, type Race } from "./race";
import type { Track } from "./track";

const D = Math.PI / 180;
/** カートのモデルの大きさ（元のモデルは幅 0.44） */
const KART_SCALE = 3.4;
/** 火花の色（ドリフトの段 1〜3） */
export const SPARK_COLORS = ["#ffffff", "#4fb6ff", "#ff9a2e", "#d86bff"];

export interface KartLook {
  avatar: AvatarData | null;
  color: string;
}

export interface Viewport {
  kart: number;
  /** 画面の中の場所（CSS px。左上が原点） */
  x: number;
  y: number;
  w: number;
  h: number;
}

interface KartObj {
  root: THREE.Group;
  /** 向き（ドリフトのすべり）と傾きを付ける */
  body: THREE.Group;
  avatar: Avatar3D | null;
  sparks: THREE.Mesh[];
  flame: THREE.Mesh;
  nitro: THREE.Mesh;
  shadow: THREE.Mesh;
  expression: Expression;
  /** 見た目のすべり角（なめらかに） */
  slip: number;
  lean: number;
}

interface Cam {
  cam: THREE.PerspectiveCamera;
  pos: THREE.Vector3;
  look: THREE.Vector3;
  fov: number;
}

export class KartView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  private karts: KartObj[] = [];
  private cams = new Map<number, Cam>();
  private fuelObjs = new Map<number, THREE.Group>();
  private world: THREE.Group | null = null;
  private kartModel: THREE.Group | null = null;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setScissorTest(true);
    this.scene.background = skyTexture();
    this.scene.fog = new THREE.Fog("#cfe6f5", 120, 420);
    this.scene.add(new THREE.HemisphereLight("#f4fbff", "#6d8c55", 2.0));
    const sun = new THREE.DirectionalLight("#fff3dc", 2.2);
    sun.position.set(-60, 120, 40);
    this.scene.add(sun);
  }

  // ---------------------------------------------------------------- 作る

  /** コースを作り直す */
  setTrack(track: Track): void {
    if (this.world) {
      this.scene.remove(this.world);
      disposeTree(this.world);
    }
    this.world = buildWorld(track);
    this.scene.add(this.world);
    this.fuelObjs.clear();
    for (const f of track.fuel) {
      const g = fuelTank();
      g.position.set(f.p[0], 0, f.p[1]);
      this.world.add(g);
      this.fuelObjs.set(f.id, g);
    }
  }

  /** カートを作り直す（レースごと） */
  setKarts(looks: KartLook[]): Promise<void> {
    for (const k of this.karts) {
      this.scene.remove(k.root);
      k.avatar?.dispose();
      disposeTree(k.root);
    }
    this.karts = [];
    this.cams.clear();
    if (!this.kartModel) this.kartModel = loadKartModel();
    const ready: Promise<void>[] = [];
    for (const look of looks) {
      const root = new THREE.Group();
      const body = new THREE.Group();
      root.add(body);
      const model = paintKart(this.kartModel, look.color);
      body.add(model);
      let avatar: Avatar3D | null = null;
      if (look.avatar) {
        avatar = createAvatar3D(look.avatar, { color: look.color, sword: false });
        // 座った運転手：体を小さくして運転席へ。脚はカートに隠れる
        avatar.group.scale.setScalar(0.36);
        avatar.group.position.set(-0.2, 0.12, 0);
        avatar.group.rotation.y = Math.PI / 2; // アバターは +z が正面。カートは +x が前
        avatar.pose({ right: [0.45, 1.55, 1.25], left: [-0.45, 1.55, 1.25], sword: [0, 0, 1] });
        body.add(avatar.group);
        ready.push(avatar.ready);
      }
      // 火花（左右の後輪の外）
      const sparks = [-1, 1].map((side) => {
        const m = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.1, 6, 1, true), new THREE.MeshBasicMaterial({ color: "#fff", transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
        m.rotation.z = Math.PI / 2;
        m.position.set(-1.25, 0.2, side * 0.85);
        m.visible = false;
        body.add(m);
        return m;
      });
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.26, 1.0, 10, 1, true), new THREE.MeshBasicMaterial({ color: "#ff7a18", transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
      flame.rotation.z = Math.PI / 2;
      flame.position.set(-1.5, 0.5, 0);
      flame.visible = false;
      body.add(flame);
      const nitro = new THREE.Mesh(new THREE.ConeGeometry(0.34, 1.7, 12, 1, true), new THREE.MeshBasicMaterial({ color: "#3aa8ff", transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
      nitro.rotation.z = Math.PI / 2;
      nitro.position.set(-1.85, 0.5, 0);
      nitro.visible = false;
      body.add(nitro);
      const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 1.7), new THREE.MeshBasicMaterial({ color: "#000", transparent: true, opacity: 0.28, depthWrite: false }));
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.2;
      root.add(shadow);
      this.scene.add(root);
      this.karts.push({ root, body, avatar, sparks, flame, nitro, shadow, expression: "normal", slip: 0, lean: 0 });
    }
    return Promise.all(ready).then(() => undefined);
  }

  setExpression(i: number, e: Expression): void {
    const k = this.karts[i];
    if (!k || k.expression === e) return;
    k.expression = e;
    k.avatar?.setExpression(e);
  }

  // ---------------------------------------------------------------- 毎フレーム

  /** 描く。viewports はプレイヤーごとの画面の区切り（CSS px） */
  render(race: Race, viewports: Viewport[], now: number, dt: number): void {
    const t = now / 1000;
    race.karts.forEach((k, i) => this.placeKart(this.karts[i], k, t, dt));
    for (const [id, g] of this.fuelObjs) {
      const taken = race.taken.has(id);
      g.visible = !taken;
      g.rotation.y = t * 1.6 + id;
      g.position.y = 0.9 + Math.sin(t * 3 + id) * 0.18;
    }
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(W * this.renderer.getPixelRatio()) || this.canvas.height !== Math.round(H * this.renderer.getPixelRatio())) this.renderer.setSize(W, H, false);
    this.renderer.setScissor(0, 0, W, H);
    this.renderer.setViewport(0, 0, W, H);
    this.renderer.setClearColor("#1b2433");
    this.renderer.clear();
    for (const vp of viewports) {
      const k = race.karts[vp.kart];
      if (!k) continue;
      const c = this.camFor(vp.kart, k);
      this.follow(c, k, dt);
      c.cam.aspect = vp.w / Math.max(1, vp.h);
      c.cam.updateProjectionMatrix();
      const y = H - vp.y - vp.h;
      this.renderer.setScissor(vp.x, y, vp.w, vp.h);
      this.renderer.setViewport(vp.x, y, vp.w, vp.h);
      this.renderer.render(this.scene, c.cam);
    }
  }

  private placeKart(o: KartObj | undefined, k: Kart, t: number, dt: number): void {
    if (!o) return;
    o.root.position.set(k.p[0], 0, k.p[1]);
    o.root.rotation.y = -k.heading;
    // ドリフト中は内へ向けて、すべっている見た目にする
    const slipWant = k.drift * 0.38;
    o.slip += (slipWant - o.slip) * Math.min(1, dt * 10);
    const leanWant = -Math.max(-1, Math.min(1, k.yawRate / 2)) * 0.09;
    o.lean += (leanWant - o.lean) * Math.min(1, dt * 8);
    o.body.rotation.set(o.lean, -o.slip, 0);
    // ぶつかった直後は少し跳ねる
    const bump = Math.max(0, 1 - (t - k.bumpAt) * 4);
    o.body.position.y = Math.sin(bump * Math.PI) * 0.25 + (k.offroad ? Math.sin(t * 40) * 0.04 : 0);
    const level = driftLevel(k.charge);
    for (const s of o.sparks) {
      s.visible = k.drift !== 0 && level > 0;
      if (s.visible) {
        (s.material as THREE.MeshBasicMaterial).color.set(SPARK_COLORS[level]);
        s.scale.set(1, 0.7 + Math.random() * 0.6, 1);
      }
    }
    o.flame.visible = k.turbo > 0;
    if (o.flame.visible) o.flame.scale.set(1, 0.8 + Math.random() * 0.5, 1);
    o.nitro.visible = k.nitroOn;
    if (o.nitro.visible) o.nitro.scale.set(1, 0.8 + Math.random() * 0.4, 1);
  }

  private camFor(id: number, k: Kart): Cam {
    let c = this.cams.get(id);
    if (!c) {
      const cam = new THREE.PerspectiveCamera(68, 1, 0.5, 600);
      const f = new THREE.Vector3(Math.cos(k.heading), 0, Math.sin(k.heading));
      const p = new THREE.Vector3(k.p[0], 0, k.p[1]);
      c = { cam, pos: p.clone().addScaledVector(f, -7).add(new THREE.Vector3(0, 3, 0)), look: p.clone().addScaledVector(f, 4), fov: 68 };
      this.cams.set(id, c);
    }
    return c;
  }

  /** 後ろから追う。速いほど少し引いて、画角を広げる */
  private follow(c: Cam, k: Kart, dt: number): void {
    const f = new THREE.Vector3(Math.cos(k.heading), 0, Math.sin(k.heading));
    const p = new THREE.Vector3(k.p[0], 0, k.p[1]);
    const fast = Math.max(0, k.speed) / VMAX;
    const back = 6.2 + fast * 1.2;
    const want = p.clone().addScaledVector(f, -back).add(new THREE.Vector3(0, 2.7 + fast * 0.3, 0));
    const lookWant = p.clone().addScaledVector(f, 5).add(new THREE.Vector3(0, 1.1, 0));
    const a = 1 - Math.exp(-dt * 7);
    c.pos.lerp(want, a);
    // 速いときに置いていかれないよう、カートからの距離を抑える
    const off = c.pos.clone().sub(p).setY(0);
    const maxBack = back + 1.5;
    if (off.length() > maxBack) {
      off.setLength(maxBack);
      c.pos.set(p.x + off.x, c.pos.y, p.z + off.z);
    }
    c.look.lerp(lookWant, 1 - Math.exp(-dt * 12));
    c.cam.position.copy(c.pos);
    c.cam.lookAt(c.look);
    const boost = k.nitroOn ? 1 : k.turbo > 0 ? 0.6 : 0;
    const fovWant = 66 + fast * 6 + boost * 8 + (k.speed > VMAX ? ((k.speed - VMAX) / NITRO_SPEED) * 4 : 0);
    c.fov += (fovWant - c.fov) * Math.min(1, dt * 4);
    c.cam.fov = c.fov;
  }

  dispose(): void {
    for (const k of this.karts) k.avatar?.dispose();
    disposeTree(this.scene);
    this.renderer.dispose();
  }
}

// ---------------------------------------------------------------- カートのモデル

function loadKartModel(): THREE.Group {
  const g = new OBJLoader().parse(kartObj);
  // 元のモデル：幅 x（-0.22〜0.22）、前後 z（-0.4〜0.34）。前は -z（下で確かめた）。カートの座標は +x が前、+z が右
  g.scale.setScalar(KART_SCALE);
  g.rotation.y = Math.PI / 2;
  const wrap = new THREE.Group();
  wrap.add(g);
  return wrap;
}

/** モデルを複製して、プレイヤー色に塗る（白い車体 → プレイヤー色、青・橙の飾り → 濃い色） */
function paintKart(src: THREE.Group, color: string): THREE.Group {
  const c = new THREE.Color(color);
  const hidden = new THREE.MeshBasicMaterial({ visible: false });
  const mats: Record<string, THREE.Material> = {
    white: new THREE.MeshStandardMaterial({ color: c, roughness: 0.45, metalness: 0.1 }),
    // 元のモデルの運転手（体・ヘルメット・バイザー）は消して、アバターを乗せる
    carmaterial_blue: hidden,
    carmaterial_orange: hidden,
    metal: new THREE.MeshStandardMaterial({ color: "#a9adb3", roughness: 0.35, metalness: 0.6 }),
    "metal.black": new THREE.MeshStandardMaterial({ color: "#2b2d31", roughness: 0.6 }),
    tires: new THREE.MeshStandardMaterial({ color: "#1d1e20", roughness: 0.9 }),
    windows: hidden,
  };
  const out = src.clone(true);
  out.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const pick = (x: THREE.Material) => mats[x.name] ?? mats.white;
    m.material = Array.isArray(m.material) ? m.material.map(pick) : pick(m.material);
  });
  return out;
}

// ---------------------------------------------------------------- コース

function buildWorld(track: Track): THREE.Group {
  const world = new THREE.Group();
  // 地面
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), new THREE.MeshLambertMaterial({ map: grassTexture(), color: "#ffffff" }));
  (ground.material as THREE.MeshLambertMaterial).map!.repeat.set(160, 160);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.25;
  world.add(ground);
  const w = track.width / 2;
  // 芝の帯（コースの近くだけ少し明るく、道との境を見やすく）
  world.add(ribbon(track, -track.wall, track.wall, 0, new THREE.MeshLambertMaterial({ color: "#7fc35a" })));
  // 道
  const road = ribbon(track, -w, w, 0.08, new THREE.MeshLambertMaterial({ map: roadTexture() }), 12);
  world.add(road);
  // 白い端の線
  const line = new THREE.MeshLambertMaterial({ color: "#f4f4f0" });
  world.add(ribbon(track, -w + 0.3, -w + 0.75, 0.15, line));
  world.add(ribbon(track, w - 0.75, w - 0.3, 0.15, line));
  // 縁石（曲がっている所の道の外）
  world.add(curbs(track));
  // スタートの線（市松）と門
  world.add(startLine(track));
  // 壁（低い板。赤と白）
  world.add(walls(track));
  // 木
  world.add(trees(track));
  return world;
}

/** 中心線に沿った帯（左 a m 〜 右 b m、高さ y）。uvLen m ごとに模様を繰り返す */
function ribbon(track: Track, a: number, b: number, y: number, mat: THREE.Material, uvLen = 0): THREE.Mesh {
  const n = track.pts.length;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const p = track.pts[i % n];
    for (const d of [a, b]) pos.push(p.p[0] + p.r[0] * d, y, p.p[1] + p.r[1] * d);
    const v = uvLen ? (i * (track.length / n)) / uvLen : 0;
    uv.push(0, v, 1, v);
    if (i < n) {
      const k = i * 2;
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  mat.side = THREE.DoubleSide;
  return new THREE.Mesh(g, mat);
}

function curbs(track: Track): THREE.Group {
  const g = new THREE.Group();
  const tex = stripeTexture("#e23b3b", "#f6f6f6");
  const mat = new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide });
  const n = track.pts.length;
  const w = track.width / 2;
  // 曲がりの強い区間をまとめて、外側と内側の両方に置く
  let start = -1;
  const flush = (end: number) => {
    if (end - start < 6) return;
    for (const side of [-1, 1]) {
      const pos: number[] = [], uv: number[] = [], idx: number[] = [];
      for (let i = start; i <= end; i++) {
        const p = track.pts[i % n];
        const d0 = side * w, d1 = side * (w + 1.3);
        pos.push(p.p[0] + p.r[0] * d0, 0.12, p.p[1] + p.r[1] * d0, p.p[0] + p.r[0] * d1, 0.2, p.p[1] + p.r[1] * d1);
        const v = (i - start) / 2.5;
        uv.push(0, v, 1, v);
        if (i < end) {
          const k = (i - start) * 2;
          idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mat);
      g.add(m);
    }
  };
  for (let i = 0; i < n; i++) {
    const sharp = Math.abs(track.pts[i].k) > 0.018;
    if (sharp && start < 0) start = i;
    if (!sharp && start >= 0) {
      flush(i);
      start = -1;
    }
  }
  if (start >= 0) flush(n);
  return g;
}

function walls(track: Track): THREE.Group {
  const g = new THREE.Group();
  const n = track.pts.length;
  const H = 0.9;
  const tex = stripeTexture("#e94a3f", "#ffffff", 8);
  const mat = new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide });
  for (const side of [-1, 1]) {
    const d = side * (track.wall + 0.2);
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let i = 0; i <= n; i++) {
      const p = track.pts[i % n];
      const x = p.p[0] + p.r[0] * d, z = p.p[1] + p.r[1] * d;
      pos.push(x, 0, z, x, H, z);
      const v = (i * (track.length / n)) / 4;
      uv.push(v, 0, v, 1);
      if (i < n) {
        const k = i * 2;
        idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    g.add(new THREE.Mesh(geo, mat));
  }
  return g;
}

function startLine(track: Track): THREE.Group {
  const g = new THREE.Group();
  const p = track.pts[0];
  const heading = Math.atan2(p.t[1], p.t[0]);
  const w = track.width;
  const line = new THREE.Mesh(new THREE.PlaneGeometry(2.4, w), new THREE.MeshLambertMaterial({ map: checkerTexture() }));
  line.rotation.x = -Math.PI / 2;
  const lg = new THREE.Group();
  lg.add(line);
  lg.rotation.y = -heading;
  lg.position.set(0, 0, 0);
  // 回転は中心まわりにしたいので、位置は子に持たせる
  line.position.set(0, 0.15, 0);
  lg.position.set(p.p[0], 0, p.p[1]);
  g.add(lg);
  // 門：2 本の柱と横断幕
  const gate = new THREE.Group();
  const postMat = new THREE.MeshLambertMaterial({ color: "#3d4a5c" });
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 7, 12), postMat);
    post.position.set(0, 3.5, side * (w / 2 + 2));
    gate.add(post);
  }
  const banner = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.6, w + 4.7), new THREE.MeshLambertMaterial({ map: bannerTexture() }));
  banner.position.set(0, 6.6, 0);
  gate.add(banner);
  gate.rotation.y = -heading;
  gate.position.set(p.p[0], 0, p.p[1]);
  g.add(gate);
  return g;
}

function trees(track: Track): THREE.Group {
  const g = new THREE.Group();
  const count = 260;
  const trunkGeo = new THREE.CylinderGeometry(0.35, 0.45, 2.2, 6);
  const leafGeo = new THREE.ConeGeometry(2.6, 6, 7);
  const ballGeo = new THREE.IcosahedronGeometry(2.6, 0);
  const trunk = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: "#7a5a3a" }), count);
  const cone = new THREE.InstancedMesh(leafGeo, new THREE.MeshLambertMaterial({ color: "#2f8f4e", flatShading: true }), count);
  const ball = new THREE.InstancedMesh(ballGeo, new THREE.MeshLambertMaterial({ color: "#5aa83c", flatShading: true }), count);
  let rng = 12345;
  const rand = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const m = new THREE.Matrix4();
  const xs = track.pts.map((p) => p.p[0]), zs = track.pts.map((p) => p.p[1]);
  const minX = Math.min(...xs) - 90, maxX = Math.max(...xs) + 90, minZ = Math.min(...zs) - 90, maxZ = Math.max(...zs) + 90;
  let placed = 0, tries = 0, cones = 0, balls = 0;
  while (placed < count && tries < 5000) {
    tries++;
    const x = minX + rand() * (maxX - minX), z = minZ + rand() * (maxZ - minZ);
    const loc = track.locate([x, z], null);
    if (Math.abs(loc.d) < track.wall + 4) continue;
    const s = 0.7 + rand() * 0.7;
    m.makeScale(s, s, s).setPosition(x, 1.1 * s, z);
    trunk.setMatrixAt(placed, m);
    if (rand() < 0.5) {
      m.makeScale(s, s, s).setPosition(x, (2.2 + 3) * s, z);
      cone.setMatrixAt(cones++, m);
    } else {
      m.makeScale(s, s * 1.1, s).setPosition(x, (2.2 + 2) * s, z);
      ball.setMatrixAt(balls++, m);
    }
    placed++;
  }
  trunk.count = placed;
  cone.count = cones;
  ball.count = balls;
  g.add(trunk, cone, ball);
  return g;
}

/** ニトロの燃料タンク（赤い缶と、光る輪） */
function fuelTank(): THREE.Group {
  const g = new THREE.Group();
  const can = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.15, 0.5), new THREE.MeshStandardMaterial({ color: "#e8402f", roughness: 0.35, metalness: 0.2, emissive: "#5a0d05" }));
  g.add(can);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.22, 10), new THREE.MeshStandardMaterial({ color: "#f2c230" }));
  cap.position.set(0.25, 0.68, 0);
  g.add(cap);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.05, 6, 12, Math.PI), new THREE.MeshStandardMaterial({ color: "#2b2d31" }));
  handle.position.set(-0.15, 0.6, 0);
  g.add(handle);
  const mark = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.55), new THREE.MeshBasicMaterial({ map: boltTexture(), transparent: true }));
  mark.position.set(0, 0, 0.26);
  g.add(mark);
  const mark2 = mark.clone();
  mark2.rotation.y = Math.PI;
  mark2.position.z = -0.26;
  g.add(mark2);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.06, 6, 28), new THREE.MeshBasicMaterial({ color: "#ffe680", transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false }));
  ring.rotation.x = Math.PI / 2;
  ring.position.y = -0.7;
  g.add(ring);
  return g;
}

// ---------------------------------------------------------------- 模様

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = true): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

function skyTexture(): THREE.CanvasTexture {
  return canvasTex(4, 256, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, "#4f9be0");
    grad.addColorStop(0.55, "#9fd0f2");
    grad.addColorStop(1, "#e6f4ff");
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 256);
  }, false);
}

function grassTexture(): THREE.CanvasTexture {
  return canvasTex(64, 64, (g) => {
    g.fillStyle = "#6db04a";
    g.fillRect(0, 0, 64, 64);
    let r = 7;
    const rand = () => ((r = (r * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    for (let i = 0; i < 120; i++) {
      g.fillStyle = rand() < 0.5 ? "rgba(255,255,255,.06)" : "rgba(0,40,0,.07)";
      g.fillRect(rand() * 64, rand() * 64, 3, 3);
    }
  });
}

/** 道：灰色に、まん中の白い破線 */
function roadTexture(): THREE.CanvasTexture {
  return canvasTex(128, 128, (g) => {
    g.fillStyle = "#5d6268";
    g.fillRect(0, 0, 128, 128);
    let r = 3;
    const rand = () => ((r = (r * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    for (let i = 0; i < 400; i++) {
      g.fillStyle = rand() < 0.5 ? "rgba(255,255,255,.05)" : "rgba(0,0,0,.07)";
      g.fillRect(rand() * 128, rand() * 128, 2, 2);
    }
    g.fillStyle = "rgba(255,255,255,.75)";
    g.fillRect(62, 0, 4, 64);
  });
}

function stripeTexture(a: string, b: string, n = 2): THREE.CanvasTexture {
  return canvasTex(8, 64, (g) => {
    for (let i = 0; i < n; i++) {
      g.fillStyle = i % 2 ? b : a;
      g.fillRect(0, (i * 64) / n, 8, 64 / n);
    }
  });
}

function checkerTexture(): THREE.CanvasTexture {
  const t = canvasTex(64, 256, (g) => {
    const s = 32;
    for (let y = 0; y < 256 / s; y++) for (let x = 0; x < 2; x++) {
      g.fillStyle = (x + y) % 2 ? "#111" : "#fff";
      g.fillRect(x * s, y * s, s, s);
    }
  }, false);
  return t;
}

function bannerTexture(): THREE.CanvasTexture {
  return canvasTex(512, 64, (g) => {
    g.fillStyle = "#1f6fd1";
    g.fillRect(0, 0, 512, 64);
    g.fillStyle = "#fff";
    g.font = "bold 40px sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("START  ／  FINISH", 256, 34);
  }, false);
}

function boltTexture(): THREE.CanvasTexture {
  return canvasTex(64, 64, (g) => {
    g.fillStyle = "#fff";
    g.beginPath();
    g.moveTo(36, 4);
    g.lineTo(14, 36);
    g.lineTo(30, 36);
    g.lineTo(24, 60);
    g.lineTo(50, 24);
    g.lineTo(34, 24);
    g.closePath();
    g.fill();
  }, false);
}

export function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (mat) (Array.isArray(mat) ? mat : [mat]).forEach((x) => {
      (x as THREE.MeshBasicMaterial).map?.dispose();
      x.dispose();
    });
  });
}

export { D };
