// 岩のモデルを軽くする（meshoptimizer で三角形を減らす）。出力は位置・法線・UV・番号の素のバイナリ。
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { MeshoptSimplifier } from "/node_modules/meshoptimizer/meshopt_simplifier.module.js";
await MeshoptSimplifier.ready;
const { names, target, error = 0.02, weld = false } = JSON.parse(await getArg());
const loader = new GLTFLoader();
const info = {};
for (const name of names) {
  const gltf = await loader.loadAsync(`/models/${name}/${name}.gltf`);
  gltf.scene.updateMatrixWorld(true);
  const geos = [];
  gltf.scene.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(k)) g.deleteAttribute(k);
    g.applyMatrix4(o.matrixWorld);
    geos.push(g.index ? g : g.setIndex([...Array(g.attributes.position.count).keys()]));
  });
  let geo = mergeGeometries(geos);
  // 三角形ごとに頂点がばらばらのモデルは、そのままでは減らせないので、位置と UV が同じ頂点をつなぐ
  if (weld) {
    geo.deleteAttribute("normal");
    geo = mergeVertices(geo, 1e-4);
    geo.computeVertexNormals();
  }
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  // 底の中心を原点に
  geo.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
  const pos = geo.attributes.position.array;
  const idx = new Uint32Array(geo.index.array);
  const before = idx.length / 3;
  const [simple, err] = MeshoptSimplifier.simplify(idx, pos, 3, Math.min(idx.length, target * 3), error);
  // 使われている頂点だけを残す
  const remap = new Map();
  const P = [], N = [], U = [], I = [];
  const n = geo.attributes.normal.array, uv = geo.attributes.uv.array;
  for (const k of simple) {
    if (!remap.has(k)) {
      remap.set(k, remap.size);
      P.push(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
      N.push(n[k * 3], n[k * 3 + 1], n[k * 3 + 2]);
      U.push(uv[k * 2], uv[k * 2 + 1]);
    }
    I.push(remap.get(k));
  }
  const vcount = remap.size;
  const buf = new ArrayBuffer(vcount * 32 + I.length * 2 + (I.length % 2) * 2);
  new Float32Array(buf, 0, vcount * 3).set(P);
  new Float32Array(buf, vcount * 12, vcount * 3).set(N);
  new Float32Array(buf, vcount * 24, vcount * 2).set(U);
  new Uint16Array(buf, vcount * 32, I.length).set(I);
  let s = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  await saveFile(`rock/${name}.bin`, btoa(s));
  const size = new THREE.Vector3().subVectors(bb.max, bb.min);
  info[name] = { vertices: vcount, indices: I.length, size: size.toArray().map(v => +v.toFixed(3)) };
  console.log(name, before | 0, "->", I.length / 3, "tris, error", err.toFixed(4), JSON.stringify(info[name]));
}
await saveFile("rock/info.json", btoa(JSON.stringify(info)));
finish();
