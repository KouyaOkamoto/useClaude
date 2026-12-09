// チャンバラの 3D 表示（three.js）。親機の画面を左右に分けて、それぞれの一人称の視点を描く。
//
//   左半分 = 0 の人の目（相手のアバターと、自分の竹刀が透けて見える）、右半分 = 1 の人の目
//   1 つの場面を 2 台のカメラで描く。自分の体は自分のカメラに映さない（three.js のレイヤー）。
//     レイヤー 0：舞台と効果（両方に映る）
//     レイヤー 1 / 2：0 の人 / 1 の人の体（相手のカメラにだけ映る）
//     レイヤー 3 / 4：0 の人 / 1 の人の透ける竹刀（自分のカメラにだけ映る）
// 舞台：夕方の池に架けた、細長い板の足場（このゲームのための絵。ほかのゲームの舞台を写したものではない）
import * as THREE from "three";
import type { AvatarData } from "../../core/avatar/schema";
import type { Expression } from "../../core/avatar/parts";
import { createAvatar3D, type Avatar3D, type V3 } from "../../core/avatar/model3d";
import { BLADE_FROM, BLADE_TO, GUARD_HAND, HAND, STAGE_WIDTH, WATER_Y, lerp, type Fight, type Fighter, type Side, type Vec3 } from "./fight";

const D = Math.PI / 180;
const BODY_LAYER = [1, 2] as const;
const SEE_LAYER = [3, 4] as const;
/**
 * 目の位置（自分の座標）と、少し下を見る角度。アバターは頭が大きいので、本当の目の位置だと相手の顔で画面が埋まる。
 * 自分の頭の少し後ろ・上から見る（自分の体は映さないので、見え方は一人称のまま）
 */
const EYE: Vec3 = [0, 3.75, 2.5];
const PITCH = -12 * D;

export interface FighterLook {
  avatar: AvatarData;
  color: string;
}

interface Effect {
  obj: THREE.Object3D;
  born: number;
  life: number;
  update(k: number, obj: THREE.Object3D): void;
}

export class ChanbaraView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly cameras: [THREE.PerspectiveCamera, THREE.PerspectiveCamera];
  private readonly roots: [THREE.Group, THREE.Group] = [new THREE.Group(), new THREE.Group()];
  private avatars: [Avatar3D | null, Avatar3D | null] = [null, null];
  private readonly see: [THREE.Group, THREE.Group];
  private readonly shadows: THREE.Mesh[] = [];
  private expressions: [Expression, Expression] = ["normal", "normal"];
  private stage: THREE.Group | null = null;
  private water!: THREE.Mesh;
  private waterTex!: THREE.CanvasTexture;
  private effects: Effect[] = [];
  private halfLength = 6;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setScissorTest(true);
    this.scene.background = skyTexture();
    this.scene.fog = new THREE.Fog("#f3d6b8", 40, 150);
    this.scene.add(new THREE.HemisphereLight("#fff4e6", "#5a6f86", 1.9));
    const sun = new THREE.DirectionalLight("#ffe2c0", 2.1);
    sun.position.set(-12, 14, 6);
    this.scene.add(sun);
    this.buildScenery();
    this.cameras = [0, 1].map((s) => {
      const cam = new THREE.PerspectiveCamera(54, 1, 0.05, 300);
      cam.position.set(...EYE);
      cam.rotation.set(PITCH, 0, 0);
      cam.layers.enable(BODY_LAYER[1 - s]);
      cam.layers.enable(SEE_LAYER[s]);
      this.roots[s].add(cam);
      return cam;
    }) as [THREE.PerspectiveCamera, THREE.PerspectiveCamera];
    this.see = [0, 1].map((s) => {
      const g = seeThroughShinai();
      g.traverse((o) => o.layers.set(SEE_LAYER[s]));
      this.roots[s].add(g);
      return g;
    }) as [THREE.Group, THREE.Group];
    for (const s of [0, 1] as Side[]) {
      this.roots[s].rotation.y = s === 0 ? 0 : Math.PI;
      this.scene.add(this.roots[s]);
      const sh = new THREE.Mesh(new THREE.CircleGeometry(0.9, 24), new THREE.MeshBasicMaterial({ color: "#000", transparent: true, opacity: 0.22, depthWrite: false }));
      sh.rotation.x = -Math.PI / 2;
      sh.position.y = 0.02;
      sh.layers.set(BODY_LAYER[s]);
      this.shadows.push(sh);
      this.scene.add(sh);
    }
    this.setStage(6);
  }

  /** 2 人のアバターを作り直す（試合ごと） */
  setFighters(looks: [FighterLook, FighterLook]): Promise<void> {
    const ready: Promise<void>[] = [];
    for (const s of [0, 1] as Side[]) {
      const old = this.avatars[s];
      if (old) {
        this.roots[s].remove(old.group);
        old.dispose();
      }
      const av = createAvatar3D(looks[s].avatar, { color: looks[s].color });
      av.group.rotation.y = Math.PI; // モデルは +z が正面。自分の座標は -z が前
      av.group.traverse((o) => o.layers.set(BODY_LAYER[s]));
      this.roots[s].add(av.group);
      this.avatars[s] = av;
      this.expressions[s] = "normal";
      ready.push(av.ready);
    }
    return Promise.all(ready).then(() => undefined);
  }

  setExpression(s: Side, e: Expression): void {
    if (this.expressions[s] === e) return;
    this.expressions[s] = e;
    this.avatars[s]?.setExpression(e);
  }

  /** 足場（長さが変わったら作り直す） */
  setStage(halfLength: number): void {
    if (this.stage && halfLength === this.halfLength) return;
    this.halfLength = halfLength;
    if (this.stage) {
      this.scene.remove(this.stage);
      disposeTree(this.stage);
    }
    this.stage = buildBridge(halfLength);
    this.scene.add(this.stage);
  }

  // ---------------------------------------------------------------- 毎フレーム

  /** 描く。solo を渡すとその人の視点だけを全体に（CPU と対戦するとき） */
  render(fight: Fight, now: number, solo: Side | null = null): void {
    const t = now / 1000;
    for (const s of [0, 1] as Side[]) this.placeFighter(fight.fighters[s], now);
    // 水面のゆらぎ
    this.waterTex.offset.set(Math.sin(t * 0.21) * 0.02, t * 0.012);
    this.effects = this.effects.filter((e) => {
      const k = (now - e.born) / e.life;
      if (k >= 1) {
        this.scene.remove(e.obj);
        disposeTree(e.obj);
        return false;
      }
      e.update(k, e.obj);
      return true;
    });
    // 左右に描く
    const el = this.canvas;
    const w = el.clientWidth, h = el.clientHeight;
    const dpr = this.renderer.getPixelRatio();
    if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) this.renderer.setSize(w, h, false);
    const half = solo == null ? Math.floor(w / 2) : w;
    for (const s of solo == null ? ([0, 1] as Side[]) : [solo]) {
      const cam = this.cameras[s];
      const x = solo != null || s === 0 ? 0 : w - half;
      cam.aspect = half / Math.max(1, h);
      cam.updateProjectionMatrix();
      this.renderer.setViewport(x, 0, half, h);
      this.renderer.setScissor(x, 0, half, h);
      this.renderer.render(this.scene, cam);
    }
  }

  private placeFighter(f: Fighter, now: number): void {
    const s = f.side;
    const root = this.roots[s];
    const sign = s === 0 ? 1 : -1;
    root.position.set(0, f.y, sign * f.pos);
    const shadow = this.shadows[s];
    shadow.visible = f.falling == null;
    shadow.position.set(0, 0.02, sign * f.pos);
    const av = this.avatars[s];
    // 打たれた・受けたときの揺れ、よろめき
    const since = (now - f.hurtAt) / 1000;
    const jolt = since < 0.35 ? Math.sin(since * 40) * (0.35 - since) * 0.25 : 0;
    const wobble = f.stagger > 0 ? Math.sin(now / 90) * 0.12 * Math.min(1, f.stagger) : 0;
    const lean = f.falling != null ? Math.min(1.4, f.falling * 2.4) : 0;
    if (av) {
      av.body.rotation.set(-(jolt + lean) * 1.0, 0, wobble);
      this.poseAvatar(av, f);
    }
    // カメラ：のけぞり・よろめき・落ちる
    const cam = this.cameras[s];
    cam.position.set(EYE[0] + wobble * 0.6, EYE[1], EYE[2] + jolt * 0.8);
    cam.rotation.set(PITCH + jolt * 0.6 + lean * 0.7, 0, wobble * 0.8);
    // 自分の竹刀（透ける）
    const g = this.see[s];
    g.position.set(...f.grip);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...f.dir));
    const mat = (g.userData.mats as THREE.MeshToonMaterial[]) ?? [];
    const guardTint = f.guardBlend;
    for (const m of mat) m.opacity = (m.userData.base as number) * (f.stagger > 0 ? 0.55 : 1) + guardTint * 0.12;
  }

  /** アバターの手と刀を、計算の竹刀に合わせる（自分の座標 → モデルの座標は x と z の符号を反転） */
  private poseAvatar(av: Avatar3D, f: Fighter): void {
    const m = (v: Vec3): V3 => [-v[0], v[1], -v[2]];
    const hand = lerp(HAND, GUARD_HAND, f.guardBlend);
    const d = f.dir;
    // ふだんは握りの上下に両手、受けのときは竹刀のまん中あたりを左右の手で持つ
    const spread = 0.18 + f.guardBlend * 0.3;
    const right: Vec3 = f.guardBlend > 0.01 ? [hand[0] + d[0] * spread, hand[1] + d[1] * spread, hand[2] + d[2] * spread] : f.grip;
    const left: Vec3 = [hand[0] - d[0] * spread - (1 - f.guardBlend) * 0.05, hand[1] - d[1] * spread, hand[2] - d[2] * spread];
    av.pose({ right: m(f.guardBlend > 0.01 ? right : f.grip), left: m(f.guardBlend > 0.01 ? left : [f.grip[0] - d[0] * 0.3, f.grip[1] - d[1] * 0.3, f.grip[2] - d[2] * 0.3]), sword: m(d) });
    av.sword?.position.set(...m(f.grip));
  }

  // ---------------------------------------------------------------- 効果

  /** 打った・受けた・ぶつかったときの光 */
  spark(at: Vec3, kind: "hit" | "block" | "perfect" | "clash", color = "#ffffff", now = performance.now()): void {
    const g = new THREE.Group();
    g.position.set(...at);
    const n = kind === "perfect" ? 18 : 10;
    const col = kind === "hit" ? color : kind === "perfect" ? "#ffe066" : "#ffffff";
    const parts: { m: THREE.Mesh; v: THREE.Vector3 }[] = [];
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(kind === "perfect" ? 0.08 : 0.06, 6, 4), new THREE.MeshBasicMaterial({ color: col, transparent: true }));
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).normalize().multiplyScalar(2 + Math.random() * 2.5);
      parts.push({ m, v });
      g.add(m);
    }
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.15, 0.24, 32), new THREE.MeshBasicMaterial({ color: col, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    g.add(ring);
    this.scene.add(g);
    this.effects.push({
      obj: g,
      born: now,
      life: kind === "perfect" ? 650 : 420,
      update: (k) => {
        for (const p of parts) {
          p.m.position.copy(p.v).multiplyScalar(k * 0.45);
          (p.m.material as THREE.MeshBasicMaterial).opacity = 1 - k;
        }
        ring.scale.setScalar(1 + k * (kind === "perfect" ? 9 : 5));
        (ring.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.9;
        // 輪はどちらのカメラからも見えるよう、z 軸（2 人を結ぶ向き）に向ける
        ring.rotation.set(0, 0, 0);
      },
    });
  }

  /** 水しぶき */
  splash(at: Vec3, now = performance.now()): void {
    const g = new THREE.Group();
    g.position.set(at[0], WATER_Y + 0.05, at[2]);
    const drops: { m: THREE.Mesh; v: THREE.Vector3 }[] = [];
    for (let i = 0; i < 40; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.12 + Math.random() * 0.12, 6, 4), new THREE.MeshBasicMaterial({ color: "#f4fbff", transparent: true }));
      const a = Math.random() * Math.PI * 2, r = 1 + Math.random() * 2.5;
      drops.push({ m, v: new THREE.Vector3(Math.cos(a) * r, 5 + Math.random() * 6, Math.sin(a) * r) });
      g.add(m);
    }
    const rings = [0, 1, 2].map((i) => {
      const r = new THREE.Mesh(new THREE.RingGeometry(0.8, 1.05, 40), new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, depthWrite: false }));
      r.rotation.x = -Math.PI / 2;
      r.userData.delay = i * 0.18;
      g.add(r);
      return r;
    });
    this.scene.add(g);
    const life = 1600;
    this.effects.push({
      obj: g,
      born: now,
      life,
      update: (k) => {
        const t = (k * life) / 1000;
        for (const d of drops) {
          d.m.position.set(d.v.x * t, Math.max(-0.2, d.v.y * t - 7 * t * t), d.v.z * t);
          (d.m.material as THREE.MeshBasicMaterial).opacity = 1 - k;
        }
        for (const r of rings) {
          const kk = Math.max(0, k - r.userData.delay);
          r.scale.setScalar(1 + kk * 7);
          (r.material as THREE.MeshBasicMaterial).opacity = kk > 0 ? (1 - k) * 0.8 : 0;
        }
      },
    });
  }

  // ---------------------------------------------------------------- 舞台

  private buildScenery(): void {
    // 水面
    this.waterTex = waterTexture();
    this.waterTex.wrapS = this.waterTex.wrapT = THREE.RepeatWrapping;
    this.waterTex.repeat.set(14, 14);
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshToonMaterial({ color: "#5aa6c8", map: this.waterTex }));
    this.water.rotation.x = -Math.PI / 2;
    this.water.position.y = WATER_Y;
    this.scene.add(this.water);
    // 遠くの山と島
    const hill = (x: number, z: number, r: number, h: number, color: string) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), toon(color));
      m.scale.y = h / r;
      m.position.set(x, WATER_Y - 0.2, z);
      this.scene.add(m);
    };
    hill(-70, -95, 40, 26, "#6f8fa6");
    hill(10, -120, 55, 34, "#7d98ad");
    hill(80, -90, 38, 22, "#6f8fa6");
    hill(-85, 70, 45, 28, "#7d98ad");
    hill(60, 110, 60, 30, "#6f8fa6");
    hill(-34, -40, 13, 6, "#5f9a5a");
    hill(38, 34, 11, 5, "#5f9a5a");
    // 島の松
    for (const [x, z] of [[-36, -38], [-30, -43], [-40, -44], [36, 32], [41, 36]] as [number, number][]) {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.5, 4, 8), toon("#6b4a32"));
      trunk.position.set(x, WATER_Y + 5, z);
      const crown = new THREE.Mesh(new THREE.ConeGeometry(3, 6, 10), toon("#2f6b45"));
      crown.position.set(x, WATER_Y + 9, z);
      this.scene.add(trunk, crown);
    }
    // 雲
    for (const [x, y, z, s] of [[-40, 34, -90, 1.4], [30, 40, -110, 1.8], [70, 30, 60, 1.2], [-60, 38, 80, 1.6], [0, 46, 120, 1.5]] as [number, number, number, number][]) {
      const c = new THREE.Group();
      for (let i = 0; i < 5; i++) {
        const b = new THREE.Mesh(new THREE.SphereGeometry(4 + (i % 3), 16, 10), new THREE.MeshBasicMaterial({ color: "#fffaf4", transparent: true, opacity: 0.92, fog: false }));
        b.position.set((i - 2) * 4.5, Math.sin(i * 1.7) * 1.5, Math.cos(i) * 1.5);
        c.add(b);
      }
      c.position.set(x, y, z);
      c.scale.setScalar(s);
      this.scene.add(c);
    }
    // 夕日
    const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(9, 40), new THREE.MeshBasicMaterial({ color: "#ffd9a0", fog: false }));
    sunDisc.position.set(-140, 26, -40);
    sunDisc.lookAt(0, 3, 0);
    this.scene.add(sunDisc);
  }

  dispose(): void {
    for (const av of this.avatars) av?.dispose();
    disposeTree(this.scene);
    this.renderer.dispose();
  }
}

// ---------------------------------------------------------------- 部品

let gradient: THREE.DataTexture | null = null;
function toon(color: string, extra: THREE.MeshToonMaterialParameters = {}): THREE.MeshToonMaterial {
  if (!gradient) {
    gradient = new THREE.DataTexture(new Uint8Array([120, 120, 120, 255, 200, 200, 200, 255, 255, 255, 255, 255]), 3, 1, THREE.RGBAFormat);
    gradient.minFilter = gradient.magFilter = THREE.NearestFilter;
    gradient.needsUpdate = true;
  }
  return new THREE.MeshToonMaterial({ color, gradientMap: gradient, ...extra });
}

/** 板の足場：板を並べ、両側に縁、下に水へ立つ柱。両端は切れていて、越えると落ちる */
function buildBridge(half: number): THREE.Group {
  const g = new THREE.Group();
  const W = STAGE_WIDTH;
  const plankLen = 0.5;
  const n = Math.round((half * 2) / plankLen);
  for (let i = 0; i < n; i++) {
    const z = -half + plankLen * (i + 0.5);
    const shade = ["#c99a64", "#bf8f5a", "#d2a46e"][i % 3];
    const p = new THREE.Mesh(new THREE.BoxGeometry(W, 0.2, plankLen - 0.04), toon(shade));
    p.position.set(0, -0.1, z);
    g.add(p);
  }
  // 縁（足場の両側）
  for (const s of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.34, half * 2), toon("#7a5232"));
    rail.position.set(s * (W / 2 + 0.11), -0.12, 0);
    g.add(rail);
  }
  // 両端の印（赤い帯）
  for (const s of [-1, 1]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(W + 0.44, 0.08, 0.18), toon("#d9473f"));
    band.position.set(0, 0.01, s * (half - 0.09));
    g.add(band);
  }
  // 柱と梁
  const posts = Math.max(2, Math.round(half / 1.5));
  for (let i = 0; i <= posts; i++) {
    const z = -half + 0.3 + ((half * 2 - 0.6) * i) / posts;
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, -WATER_Y + 1.4, 10), toon("#5e3f28"));
      post.position.set(s * (W / 2 - 0.25), (WATER_Y - 1.4) / 2 - 0.2, z);
      g.add(post);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(W, 0.18, 0.22), toon("#6b482e"));
    beam.position.set(0, -0.32, z);
    g.add(beam);
  }
  // 足場の端の外に、水に浮く灯籠（足場の上には置かない）
  for (const [x, z] of [[-W / 2 - 1.6, -half + 0.6], [W / 2 + 1.6, -half + 0.6], [-W / 2 - 1.6, half - 0.6], [W / 2 + 1.6, half - 0.6]] as [number, number][]) {
    const l = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 0.25, 8), toon("#8a6a4a"));
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.62, 0.55), toon("#ffe7b0", { emissive: new THREE.Color("#ffb45a"), emissiveIntensity: 0.55 }));
    lamp.position.y = 0.45;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.55, 0.32, 4), toon("#4b3a2c"));
    roof.position.y = 0.92;
    roof.rotation.y = Math.PI / 4;
    l.add(base, lamp, roof);
    l.position.set(x, WATER_Y + 0.05, z);
    g.add(l);
  }
  // 水に映る蓮の葉
  for (let i = 0; i < 14; i++) {
    const a = i * 2.4, r = W / 2 + 2.5 + (i % 4) * 1.7;
    const leaf = new THREE.Mesh(new THREE.CircleGeometry(0.45 + (i % 3) * 0.15, 16, 0.4, Math.PI * 1.75), toon("#4f9a55"));
    leaf.rotation.x = -Math.PI / 2;
    leaf.position.set(Math.cos(a) * r * (i % 2 ? 1 : -1), WATER_Y + 0.03, ((i / 14) * 2 - 1) * half * 1.3);
    g.add(leaf);
  }
  return g;
}

/** 自分の竹刀（透ける）。握りの中心が原点、刀の先が +y */
function seeThroughShinai(): THREE.Group {
  const g = new THREE.Group();
  const mats: THREE.MeshToonMaterial[] = [];
  const see = (c: string, op: number) => {
    const m = toon(c, { transparent: true, opacity: op, depthWrite: false });
    m.userData.base = op;
    mats.push(m);
    return m;
  };
  const len = BLADE_TO - BLADE_FROM;
  const blade = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.085, len, 16), see("#e9d9a6", 0.42));
  blade.position.y = BLADE_FROM + len / 2;
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), see("#f3efe4", 0.42));
  tip.position.y = BLADE_TO;
  const tsuba = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 24), see("#3a2e28", 0.5));
  tsuba.position.y = BLADE_FROM - 0.06;
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.08, 0.62, 14), see("#f4f0e8", 0.5));
  grip.position.y = 0.05;
  g.add(blade, tip, tsuba, grip);
  for (const y of [1.1, 1.8, 2.4]) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.092, 0.092, 0.035, 14), see("#6b4a2a", 0.5));
    band.position.y = y;
    g.add(band);
  }
  g.userData.mats = mats;
  return g;
}

function skyTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 4;
  c.height = 256;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, "#6f9fd4");
  grad.addColorStop(0.45, "#b9c9e0");
  grad.addColorStop(0.72, "#f6cfa8");
  grad.addColorStop(1, "#f6b98a");
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function waterTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = "rgba(40,90,130,.16)";
  g.lineWidth = 3;
  for (let i = 0; i < 9; i++) {
    const y = (i * 128) / 9 + (i % 2) * 6;
    g.beginPath();
    for (let x = 0; x <= 128; x += 8) g.lineTo(x, y + Math.sin((x / 128) * Math.PI * 4 + i) * 3);
    g.stroke();
  }
  g.strokeStyle = "rgba(255,255,255,.5)";
  g.lineWidth = 2;
  for (let i = 0; i < 6; i++) {
    const x = (i * 41) % 128, y = (i * 67) % 128;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + 14, y);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function disposeTree(o: THREE.Object3D): void {
  o.traverse((x) => {
    if (x instanceof THREE.Mesh) {
      x.geometry.dispose();
      (Array.isArray(x.material) ? x.material : [x.material]).forEach((m) => {
        (m as THREE.MeshBasicMaterial).map?.dispose();
        m.dispose();
      });
    }
  });
}
