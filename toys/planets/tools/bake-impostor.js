// 木を「見る方向ごとの写真」に焼く（半球を 8×8 の方向に分けた八面体インポスター）。
// 出力: 色（RGBA）と、法線＋陰り（RGBA）のアトラス、大きさの情報。
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
const { names, cell, grid } = JSON.parse(await getArg());
// 色は画像の値そのままで扱う（ゲーム側と同じ）
THREE.ColorManagement.enabled = false;
const size = cell * grid;
const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.setSize(64, 64);
const rt = new THREE.WebGLRenderTarget(size, size, { samples: 4 });
const loader = new GLTFLoader();

const decode = (ex, ey) => {
  const v = new THREE.Vector3((ex + ey) * 0.5, 0, (ex - ey) * 0.5);
  v.y = 1 - Math.abs(v.x) - Math.abs(v.z);
  return v.normalize();
};

const info = {};
// "モデル名#番号" で、まとめて入っているうちの1本だけを使う（番号は大きい順）
function objectsOf(scene) {
  let node = scene;
  while (node.children.length === 1 && !node.isMesh) node = node.children[0];
  const list = node.children.map(o => ({ o, box: new THREE.Box3().setFromObject(o) }));
  list.sort((a, b) => b.box.getSize(new THREE.Vector3()).y - a.box.getSize(new THREE.Vector3()).y);
  return list;
}
for (const spec of names) {
  const [name, pick] = spec.split("#");
  const gltf = await loader.loadAsync(`/models/${name}/${name}.gltf`);
  gltf.scene.updateMatrixWorld(true);
  let root = gltf.scene;
  if (pick !== undefined) {
    const objs = objectsOf(gltf.scene);
    console.log(name, "objects", objs.map(x => x.box.getSize(new THREE.Vector3()).toArray().map(v => v.toFixed(1)).join("x")).join(" / "));
    const chosen = objs[Number(pick)].o;
    const m = chosen.matrixWorld.clone();
    root = new THREE.Group();
    chosen.removeFromParent();
    chosen.matrixAutoUpdate = false;
    chosen.matrix.copy(m);
    root.add(chosen);
    root.updateMatrixWorld(true);
  }
  const outName = pick !== undefined ? `${name}_${pick}` : name;
  const box = new THREE.Box3().setFromObject(root);
  // 根もと（幹の中心・地面）を原点にする
  const base = new THREE.Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2);
  const c = box.getCenter(new THREE.Vector3());
  let R = 0;
  const v = new THREE.Vector3();
  root.traverse(o => {
    if (!o.isMesh) return;
    const p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i += 7) R = Math.max(R, v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).distanceTo(c));
  });
  R *= 1.02;

  const meshes = [];
  root.traverse(o => { if (o.isMesh) meshes.push(o); });
  const orig = meshes.map(m => m.material);
  for (const m of orig) {
    if (m.map) {
      m.map.colorSpace = THREE.NoColorSpace;
      m.map.needsUpdate = true;
    }
  }
  const albedoMats = orig.map(m => new THREE.MeshBasicMaterial({ map: m.map, color: m.color, alphaTest: 0.5, side: THREE.DoubleSide }));
  const normalMats = orig.map(m => new THREE.ShaderMaterial({
    uniforms: { map: { value: m.map }, hasMap: { value: m.map ? 1 : 0 }, uC: { value: c }, uR: { value: R } },
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec3 vN, vW; varying vec2 vUv;
      void main() { vUv = uv; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `
      uniform sampler2D map; uniform float hasMap; uniform vec3 uC; uniform float uR;
      varying vec3 vN, vW; varying vec2 vUv;
      void main() {
        if (hasMap > 0.5 && texture2D(map, vUv).a < 0.5) discard;
        vec3 n = normalize(vN);
        if (!gl_FrontFacing) n = -n;
        // 内側の葉や枝ほど暗い（光が届きにくい）
        float d = length(vW - uC) / uR;
        float ao = mix(0.3, 1.0, smoothstep(0.15, 0.85, d));
        gl_FragColor = vec4(n * 0.5 + 0.5, ao);
      }`,
  }));

  const scene = new THREE.Scene();
  scene.add(root);
  const cam = new THREE.OrthographicCamera(-R, R, R, -R, 0.01, R * 6);
  const out = {};
  for (const [pass, mats] of [["albedo", albedoMats], ["normal", normalMats]]) {
    meshes.forEach((m, i) => { m.material = mats[i]; });
    // 全体を消してから、1方向ずつ自分のマスにだけ描く
    // （three.js は setRenderTarget を呼んだときに rt.viewport を読むので、マスごとに呼び直す）
    rt.viewport.set(0, 0, size, size);
    rt.scissor.set(0, 0, size, size);
    rt.scissorTest = false;
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    rt.scissorTest = true;
    for (let j = 0; j < grid; j++) {
      for (let i = 0; i < grid; i++) {
        const d = decode(((i + 0.5) / grid) * 2 - 1, ((j + 0.5) / grid) * 2 - 1);
        cam.position.copy(c).addScaledVector(d, R * 3);
        cam.up.set(0, 1, 0);
        if (Math.abs(d.y) > 0.999) cam.up.set(0, 0, -1);
        cam.lookAt(c);
        cam.updateMatrixWorld();
        rt.viewport.set(i * cell, j * cell, cell, cell);
        rt.scissor.set(i * cell, j * cell, cell, cell);
        renderer.setRenderTarget(rt);
        renderer.render(scene, cam);
      }
    }
    rt.scissorTest = false;
    const px = new Uint8Array(size * size * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, size, size, px);
    // 画像は上の行から並べる（読み出しは下の行から）
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) img.data.set(px.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
    ctx.putImageData(img, 0, 0);
    await saveFile(`impostor/${outName}_${pass}.png`, canvas.toDataURL("image/png").split(",")[1]);
  }
  info[outName] = { radius: +R.toFixed(3), center: +(c.y - base.y).toFixed(3), height: +(box.max.y - box.min.y).toFixed(3), dx: +(c.x - base.x).toFixed(3), dz: +(c.z - base.z).toFixed(3) };
  console.log(outName, JSON.stringify(info[outName]));
  scene.remove(root);
  root.traverse(o => o.geometry?.dispose());
}
await saveFile("impostor/info.json", btoa(JSON.stringify(info)));
finish();
