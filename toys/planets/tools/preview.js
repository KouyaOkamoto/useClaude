import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
const names = JSON.parse(await getArg());
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(256, 256);
document.body.append(renderer.domElement);
const loader = new GLTFLoader();
for (const name of names) {
  const gltf = await loader.loadAsync(`/models/${name}/${name}.gltf`);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0.75, 0.8, 0.85);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445544, 2), gltf.scene);
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.position.set(3, 5, 2);
  scene.add(sun);
  const box = new THREE.Box3().setFromObject(gltf.scene);
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  let tris = 0;
  gltf.scene.traverse(o => { if (o.isMesh) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
  const r = size.length() / 2;
  const cam = new THREE.PerspectiveCamera(35, 1, r * 0.1, r * 10);
  cam.position.set(c.x + r * 2.2, c.y + r * 0.9, c.z + r * 2.2);
  cam.lookAt(c);
  renderer.render(scene, cam);
  const url = renderer.domElement.toDataURL("image/png");
  await saveFile(`preview/${name}.png`, url.split(",")[1]);
  console.log(name, "tris", tris | 0, "size", size.toArray().map(v => v.toFixed(2)).join(" x "));
}
finish();
