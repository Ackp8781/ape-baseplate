// world.js: the Stalker's hunting ground. The baseplate at night: thick purple fog, a dark forest,
// and broken stone ruins. Trees and pillars are solid: each one is a round collider { x, z, r, h }.
import * as THREE from 'three';

// the studded plate texture, in any colours
export function plateTexture(base, edge, stud, shine, repeat) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = edge; g.lineWidth = 4; g.strokeRect(0, 0, 128, 128);
  g.fillStyle = stud; g.beginPath(); g.arc(64, 64, 26, 0, Math.PI * 2); g.fill();
  g.fillStyle = shine; g.beginPath(); g.arc(58, 58, 12, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// plate: the baseplate mesh; hemi, sun: the scene's lights; size: plate width (m); keepClear: [{ x, z, r }]
export function buildNight(scene, { plate, hemi, sun, size, keepClear }) {
  scene.background = new THREE.Color(0x1d152b);
  scene.fog = new THREE.FogExp2(0x2e2242, 0.042);
  hemi.color.set(0x9d8acc);
  hemi.groundColor.set(0x120d18);
  hemi.intensity = 1.25;
  sun.color.set(0xb9a8ff);
  sun.intensity = 1.0;
  plate.material.map = plateTexture('#352c40', '#2b2335', '#3d3349', '#493e57', size);
  plate.material.needsUpdate = true;

  let seed = 1234567;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const colliders = [];
  const half = size / 2 - 1;
  const clear = [...keepClear];
  const free = (x, z, r) => clear.every(k => Math.hypot(x - k.x, z - k.z) > k.r + r);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), e = new THREE.Euler();

  // ---- ruins: a ring of broken pillars around an old floor, a broken wall, fallen blocks
  const stone = new THREE.MeshStandardMaterial({ color: 0x5d566b, roughness: 1, flatShading: true });
  const dark = new THREE.MeshStandardMaterial({ color: 0x433d4f, roughness: 1, flatShading: true });
  const box = new THREE.BoxGeometry(1, 1, 1);
  const ruin = (w, h, d, x, y, z, ry, rx = 0, rz = 0, mat = stone) => {
    const b = new THREE.Mesh(box, mat);
    b.scale.set(w, h, d);
    b.position.set(x, y, z);
    b.rotation.set(rx, ry, rz);
    b.castShadow = b.receiveShadow = true;
    scene.add(b);
    return b;
  };
  const RX = 10, RZ = 9;
  ruin(8.5, 0.12, 8.5, RX, 0.06, RZ, 0.2, 0, 0, dark);                 // old floor
  const pillars = [];
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2 + 0.2, x = RX + Math.cos(a) * 3.6, z = RZ + Math.sin(a) * 3.6;
    const h = [3.6, 3.6, 3.4, 0.7, 2.6, 3.6, 1.6, 0.9][i];
    ruin(0.75, h, 0.75, x, h / 2, z, -a);
    if (h > 3) ruin(0.95, 0.3, 0.95, x, h + 0.15, z, -a);                // capital
    colliders.push({ x, z, r: 0.55, h: h + 0.3 });
    pillars.push(new THREE.Vector3(x, h + 0.3, z));
  }
  {                                                                    // a lintel still across the first two
    const [a, b] = pillars, mid = a.clone().lerp(b, 0.5), len = a.distanceTo(b) + 0.9;
    ruin(len, 0.5, 0.8, mid.x, mid.y + 0.25, mid.z, -Math.atan2(b.z - a.z, b.x - a.x));
  }
  ruin(0.7, 0.7, 2.6, RX + 1.2, 0.35, RZ - 5.4, 0.9, 0, Math.PI / 2);      // fallen pillar
  colliders.push({ x: RX + 1.2, z: RZ - 5.4, r: 0.9, h: 0.7 });
  clear.push({ x: RX, z: RZ, r: 5.5 });
  const WX = -11, WZ = 10;
  for (let i = 0; i < 7; i++) {                                        // a wall with a gap in it
    if (i === 3) continue;
    const h = 1.2 + rnd() * 1.8, x = WX + i * 1.05;
    ruin(1, h, 0.7, x, h / 2, WZ, 0.05 * (rnd() - 0.5));
    colliders.push({ x, z: WZ, r: 0.6, h });
  }
  clear.push({ x: WX + 3, z: WZ, r: 4.5 });
  for (let i = 0; i < 18; i++) {                                       // rubble
    const x = (rnd() * 2 - 1) * half, z = (rnd() * 2 - 1) * half, sz = 0.25 + rnd() * 0.5;
    if (!free(x, z, 1)) continue;
    ruin(sz, sz * 0.7, sz * 1.2, x, sz * 0.3, z, rnd() * 3, rnd() * 0.4, rnd() * 0.4, rnd() < 0.5 ? stone : dark);
  }

  // ---- forest: tall dark trunks with faceted purple crowns
  const N = 70;
  const trunkGeo = new THREE.CylinderGeometry(0.65, 1, 1, 6).translate(0, 0.5, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x2b2231, roughness: 1, flatShading: true }), N);
  const crowns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ color: 0x3a2c4e, roughness: 1, flatShading: true }), N * 3);
  let t = 0, c = 0;
  for (let tries = 0; t < N && tries < 2000; tries++) {
    const x = (rnd() * 2 - 1) * half, z = (rnd() * 2 - 1) * half;
    const r = 0.16 + rnd() * 0.2;
    if (Math.hypot(x, z) < 7 || !free(x, z, 1.8)) continue;
    const h = 4 + rnd() * 5;
    q.setFromEuler(e.set((rnd() - 0.5) * 0.12, rnd() * 6.28, (rnd() - 0.5) * 0.12));
    trunks.setMatrixAt(t++, m.compose(p.set(x, 0, z), q, s.set(r, h, r)));
    for (let k = 0; k < 3; k++) {
      const cs = (1.4 + rnd() * 0.9) * (1 - k * 0.22);
      q.setFromEuler(e.set(rnd() * 3, rnd() * 3, rnd() * 3));
      crowns.setMatrixAt(c++, m.compose(p.set(x + (rnd() - 0.5) * 0.6, h * (0.72 + k * 0.17), z + (rnd() - 0.5) * 0.6), q, s.set(cs, cs * 0.85, cs)));
    }
    colliders.push({ x, z, r: r + 0.12, h });
    clear.push({ x, z, r: 0.4 });
  }
  trunks.count = t;
  crowns.count = c;
  trunks.castShadow = crowns.castShadow = true;
  trunks.receiveShadow = true;
  scene.add(trunks, crowns);
  return { colliders };
}
