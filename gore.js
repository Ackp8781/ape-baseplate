// gore.js: tearing survivors apart.
// Every triangle of a survivor belongs to the body part (region) whose bones move it most: torso, head,
// left arm or right arm. Ripping a part hides its triangles on the survivor and bakes them, posed as
// they are, into a loose Piece with simple physics. Splitting bakes the whole body into a left and a
// right half. Back faces are drawn dark red, so every cut shows open flesh. Blood flies as small drops
// that leave stains where they land.
import * as THREE from 'three';
import { Rigid, GRAVITY } from './physics.js';

export const REGIONS = ['torso', 'head', 'armL', 'armR'];

// Which body part a bone belongs to.
export function regionOf(boneName) {
  if (/^(head|jaw|eye_[LR])$/.test(boneName)) return 'head';
  const m = /^(upperarm|forearm|hand|index\d|middle\d|pinky\d|thumb\d)_([LR])$/.exec(boneName);
  return m ? 'arm' + m[2] : 'torso';
}

// A closed mesh only shows its back faces through a cut: draw them as wet, dark-red flesh.
export function goreMaterial(m) {
  if (m.userData.gore) return m;
  m.userData.gore = true;
  m.side = THREE.DoubleSide;
  m.onBeforeCompile = s => {
    s.fragmentShader = s.fragmentShader
      .replace('#include <color_fragment>',
        '#include <color_fragment>\n  if (!gl_FrontFacing) diffuseColor.rgb = vec3(0.36, 0.02, 0.035);')
      .replace('#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\n  if (!gl_FrontFacing) roughnessFactor = 0.35;')
      .replace('#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n  if (!gl_FrontFacing) totalEmissiveRadiance += vec3(0.09, 0.0, 0.008);');
  };
  m.customProgramCacheKey = () => 'gore';
  m.needsUpdate = true;
  return m;
}

const vv = new THREE.Vector3();

// The given triangles of a skinned mesh, posed as they are now, as a plain world-space geometry.
function bake(mesh, lists, sideLists, side) {
  const map = new Map(), pos = [], idx = [];
  for (let k = 0; k < lists.length; k++) {
    const tris = lists[k], sides = sideLists[k];
    for (let t = 0; t < tris.length; t += 3) {
      if (side && sides[t / 3] !== side) continue;
      for (let j = 0; j < 3; j++) {
        const o = tris[t + j];
        let n = map.get(o);
        if (n === undefined) {
          mesh.getVertexPosition(o, vv).applyMatrix4(mesh.matrixWorld);
          n = pos.length / 3;
          pos.push(vv.x, vv.y, vv.z);
          map.set(o, n);
        }
        idx.push(n);
      }
    }
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return { geometry: g, material: mesh.material };
}

// One survivor's body, cut into regions. It gets its own copy of every mesh to hide triangles in.
export class Gore {
  constructor(rig) {
    this.rig = rig;
    this.attached = new Set(REGIONS);
    this.parts = [];
    for (const mesh of rig.meshes) {
      if (!mesh.isSkinnedMesh) continue;
      mesh.geometry = mesh.geometry.clone();
      const g = mesh.geometry, n = g.attributes.position.count;
      const src = g.index ? g.index.array : Uint32Array.from({ length: n }, (_, i) => i);
      const si = g.attributes.skinIndex, sw = g.attributes.skinWeight, pos = g.attributes.position;
      const boneRegion = mesh.skeleton.bones.map(b => REGIONS.indexOf(regionOf(b.name)));
      // how much each region moves each vertex
      const vr = new Float32Array(n * 4);
      for (let v = 0; v < n; v++) {
        const ids = [si.getX(v), si.getY(v), si.getZ(v), si.getW(v)];
        const ws = [sw.getX(v), sw.getY(v), sw.getZ(v), sw.getW(v)];
        for (let k = 0; k < 4; k++) if (ws[k] > 0) vr[v * 4 + boneRegion[ids[k]]] += ws[k];
      }
      const tris = REGIONS.map(() => []), sides = REGIONS.map(() => []);
      for (let t = 0; t < src.length; t += 3) {
        const a = src[t], b = src[t + 1], c = src[t + 2];
        let best = 0, bw = -1;
        for (let r = 0; r < 4; r++) {
          const w = vr[a * 4 + r] + vr[b * 4 + r] + vr[c * 4 + r];
          if (w > bw) { bw = w; best = r; }
        }
        tris[best].push(a, b, c);
        // left or right of the body's middle, in the rest pose (the model is symmetric about x = 0)
        sides[best].push(pos.getX(a) + pos.getX(b) + pos.getX(c) < 0 ? -1 : 1);
      }
      const index = new THREE.BufferAttribute(new Uint32Array(src.length), 1);
      g.setIndex(index);
      this.parts.push({ mesh, index, tris: tris.map(t => Uint32Array.from(t)), sides: sides.map(s => Int8Array.from(s)) });
    }
    this.refresh();
  }

  // Draw only the regions still attached.
  refresh() {
    for (const p of this.parts) {
      let n = 0;
      REGIONS.forEach((r, i) => {
        if (!this.attached.has(r)) return;
        p.index.array.set(p.tris[i], n);
        n += p.tris[i].length;
      });
      p.index.needsUpdate = true;
      p.mesh.geometry.setDrawRange(0, n);
      p.mesh.visible = n > 0;
    }
  }

  heal() {
    this.attached = new Set(REGIONS);
    this.refresh();
  }

  // The posed triangles of some regions, as [{ geometry, material }]; side -1 or 1 keeps one half.
  bakeRegions(regions, side = 0) {
    this.rig.root.updateMatrixWorld(true);
    const ids = regions.map(r => REGIONS.indexOf(r));
    const out = [];
    for (const p of this.parts) {
      const b = bake(p.mesh, ids.map(i => p.tris[i]), ids.map(i => p.sides[i]), side);
      if (b) out.push(b);
    }
    return out;
  }

  // Tear one region off. Returns its baked parts (null if it is already gone).
  rip(region) {
    if (!this.attached.has(region)) return null;
    const parts = this.bakeRegions([region]);
    this.attached.delete(region);
    this.refresh();
    return parts.length ? parts : null;
  }

  // Split everything still attached into a left and a right half: [parts, parts].
  split() {
    const regions = [...this.attached];
    const halves = [this.bakeRegions(regions, -1), this.bakeRegions(regions, 1)];
    this.attached.clear();
    this.refresh();
    return halves.filter(h => h.length);
  }
}

// A torn-off body part (or half a body): baked meshes in a group, with physics, bleeding from its cut.
export class Piece {
  constructor(scene, parts, cut, kind) {
    const c = new THREE.Vector3();
    let n = 0;
    for (const p of parts) {
      const a = p.geometry.attributes.position;
      for (let i = 0; i < a.count; i++) { c.x += a.getX(i); c.y += a.getY(i); c.z += a.getZ(i); n++; }
    }
    c.divideScalar(Math.max(1, n));
    this.group = new THREE.Group();
    this.group.position.copy(c);
    const box = new THREE.Box3();
    for (const p of parts) {
      p.geometry.translate(-c.x, -c.y, -c.z);
      p.geometry.computeBoundingBox();
      box.union(p.geometry.boundingBox);
      const m = new THREE.Mesh(p.geometry, p.material);
      m.castShadow = true;
      this.group.add(m);
    }
    const mid = box.getCenter(new THREE.Vector3()), pts = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      pts.push(new THREE.Vector3(x, y, z).lerp(mid, 0.15));
    }
    this.radius = Math.max(0.08, box.getSize(new THREE.Vector3()).length() * 0.3);
    this.body = new Rigid(this.group, new THREE.Vector3(), pts, this.radius);
    this.cut = cut.clone().sub(c);         // where it was torn, in its own frame
    this.kind = kind;                      // 'head', 'armL', 'armR' or 'half'
    this.bleedT = 4;
    this.drip = 0;
    this.age = 0;
    this.holder = null;                    // the hand holding it
    this.hitT = 0;                         // punch cooldown
    this.scene = scene;
    scene.add(this.group);
    this.body.centre(this.body.c);
  }

  update(dt, groundY, colliders, blood) {
    this.age += dt;
    this.hitT = Math.max(0, this.hitT - dt);
    if (!this.holder) this.body.step(dt, groundY, colliders);
    if (this.bleedT > 0) {
      this.bleedT -= dt;
      this.drip += dt * 30 * Math.min(1, this.bleedT);
      if (this.drip >= 1) {
        const at = vv.copy(this.cut).applyQuaternion(this.group.quaternion).add(this.group.position);
        const out = dripDir.copy(this.cut).applyQuaternion(this.group.quaternion).normalize();
        blood.spray(at, out, Math.floor(this.drip), 1.2, 0.5);
        this.drip %= 1;
      }
    }
  }

  dispose() {
    this.scene.remove(this.group);
    for (const m of this.group.children) m.geometry.dispose();
  }
}
const dripDir = new THREE.Vector3();

// Blood: drops fly and fall; each one that lands may leave a stain on the ground.
export class Blood {
  constructor(scene, max = 600, maxStains = 220) {
    this.max = max;
    this.n = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.drops = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0),
      new THREE.MeshStandardMaterial({ color: 0x8a0812, roughness: 0.3, emissive: 0x2a0004, flatShading: true }), max);
    this.drops.frustumCulled = false;
    this.drops.count = 0;
    scene.add(this.drops);

    const disc = new THREE.CircleGeometry(1, 10).rotateX(-Math.PI / 2);
    this.stains = new THREE.InstancedMesh(disc, new THREE.MeshStandardMaterial({
      color: 0x4c030a, roughness: 0.25, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    }), maxStains);
    this.stains.frustumCulled = false;
    this.stains.count = 0;
    this.stains.receiveShadow = true;
    this.maxStains = maxStains;
    this.nextStain = 0;
    scene.add(this.stains);
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.s = new THREE.Vector3();
    this.p = new THREE.Vector3();
  }

  // count drops from `at`, flying along `dir` at about `speed`, spread out by `spread` (0..1)
  spray(at, dir, count, speed, spread) {
    for (let i = 0; i < count; i++) {
      let k = this.n;
      if (k >= this.max) k = Math.floor(Math.random() * this.max);
      else this.n++;
      const s = speed * (0.35 + 0.65 * Math.random());
      this.pos.set([at.x, at.y, at.z], k * 3);
      this.vel[k * 3] = (dir.x + (Math.random() * 2 - 1) * spread) * s;
      this.vel[k * 3 + 1] = (dir.y + (Math.random() * 2 - 1) * spread) * s + Math.random() * 1.2;
      this.vel[k * 3 + 2] = (dir.z + (Math.random() * 2 - 1) * spread) * s;
      this.size[k] = 0.01 + Math.random() * 0.025;
    }
  }

  stain(x, y, z, r) {
    const k = this.nextStain;
    this.nextStain = (k + 1) % this.maxStains;
    this.stains.count = Math.max(this.stains.count, k + 1);
    this.q.setFromAxisAngle(this.p.set(0, 1, 0), Math.random() * 6.28);
    this.m.compose(this.p.set(x, y + 0.002 + k * 1e-6, z), this.q, this.s.set(r, 1, r));
    this.stains.setMatrixAt(k, this.m);
    this.stains.instanceMatrix.needsUpdate = true;
  }

  // groundAt(x, z): the ground height there, or -Infinity off the edge
  update(dt, groundAt) {
    const P = this.pos, V = this.vel;
    for (let i = 0; i < this.n; i++) {
      V[i * 3 + 1] += GRAVITY * dt;
      P[i * 3] += V[i * 3] * dt;
      P[i * 3 + 1] += V[i * 3 + 1] * dt;
      P[i * 3 + 2] += V[i * 3 + 2] * dt;
      const g = groundAt(P[i * 3], P[i * 3 + 2]);
      if (P[i * 3 + 1] < g || P[i * 3 + 1] < -30) {
        if (P[i * 3 + 1] > g - 0.5 && Math.random() < 0.45) this.stain(P[i * 3], g, P[i * 3 + 2], this.size[i] * (2 + Math.random() * 4));
        // remove: move the last drop into this slot
        this.n--;
        P.copyWithin(i * 3, this.n * 3, this.n * 3 + 3);
        V.copyWithin(i * 3, this.n * 3, this.n * 3 + 3);
        this.size[i] = this.size[this.n];
        i--;
      }
    }
    for (let i = 0; i < this.n; i++) {
      const s = this.size[i];
      this.m.makeScale(s, s, s).setPosition(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
      this.drops.setMatrixAt(i, this.m);
    }
    this.drops.count = this.n;
    this.drops.instanceMatrix.needsUpdate = true;
  }
}
