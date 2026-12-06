// rig.js: loads the survivor monkey (models/monkey.glb, built by model/build_monkey.py)
// and poses its rig. Shared by the game (index.html) and the model viewer (viewer.html).
//
// Rig: root > spine > chest > neck > head (> jaw, eye_L, eye_R),
//      chest > shoulder > upperarm > forearm > hand > index1-3 / pinky1-3 / thumb1-3, both sides.
// The file faces +Z. This module turns it to face -Z (three.js forward), so the monkey's left is -X.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const IDENTITY = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);
const FORWARD = new THREE.Vector3(0, 0, -1);

// scratch objects, private to this module
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion(), qp = new THREE.Quaternion();
const va = new THREE.Vector3(), vb = new THREE.Vector3();
const aimP = new THREE.Vector3(), aimCur = new THREE.Vector3(), aimWant = new THREE.Vector3(), aimQ = new THREE.Quaternion(), aimD = new THREE.Quaternion();
const r1 = new THREE.Vector3(), r2 = new THREE.Vector3(), r3 = new THREE.Vector3(), r4 = new THREE.Vector3(), r5 = new THREE.Vector3();
const r6 = new THREE.Vector3(), q6 = new THREE.Quaternion(), q7 = new THREE.Quaternion(), tw = new THREE.Quaternion();
const eul = new THREE.Euler();
const TWIST_SHARE = 0.5;   // part of the hand's roll the forearm takes, so the wrist doesn't pinch

const worldPos = o => o.getWorldPosition(new THREE.Vector3());
const worldQuat = o => o.getWorldQuaternion(new THREE.Quaternion());

// Give a bone a world-space orientation.
function setWorldQuat(bone, q) {
  bone.parent.getWorldQuaternion(qp);
  bone.quaternion.copy(qp.invert().multiply(q));
  bone.updateMatrixWorld(true);
}

// Turn a bone the smallest amount so its along-the-bone axis points at a world position.
function aimBone(bone, axisLocal, target) {
  bone.getWorldPosition(aimP);
  bone.getWorldQuaternion(aimQ);
  aimCur.copy(axisLocal).applyQuaternion(aimQ);
  aimWant.subVectors(target, aimP).normalize();
  aimD.setFromUnitVectors(aimCur, aimWant).multiply(aimQ);
  setWorldQuat(bone, aimD);
}

// Bone-local axis that swings a bone pointing along dirWorld down toward the palm or chin.
function curlAxis(bone, dirWorld) {
  return new THREE.Vector3().crossVectors(dirWorld, DOWN).normalize().applyQuaternion(worldQuat(bone).invert());
}

function yawOf(q, out) {
  eul.setFromQuaternion(q, 'YXZ');
  return out.setFromAxisAngle(UP, eul.y);
}

export function loadMonkey(url, onProgress) {
  return new Promise((resolve, reject) =>
    new GLTFLoader().load(url, gltf => resolve(new Monkey(gltf.scene)), onProgress, reject));
}

// Same, from the bytes of a .glb (the viewer gets them from models/monkey-glb.js).
export async function parseMonkey(buffer) {
  const gltf = await new GLTFLoader().parseAsync(buffer, '');
  return new Monkey(gltf.scene);
}

export class Monkey {
  constructor(model) {
    this.root = new THREE.Group();
    this.root.name = 'monkey';
    model.rotation.y = Math.PI;
    this.root.add(model);
    this.model = model;

    // fur and muzzle colours are set by the player, so they get their own materials
    this.fur = new THREE.MeshStandardMaterial({ color: '#6e4a52', roughness: 1, flatShading: true });
    this.light = new THREE.MeshStandardMaterial({ color: '#d8cdc8', roughness: 0.9, flatShading: true });
    this.headParts = [];
    this.triangles = 0;
    model.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.frustumCulled = false;            // skinned parts move far from their rest bounds
      if (o.material.name === 'Fur') o.material = this.fur;
      else if (o.material.name === 'Light') o.material = this.light;
      if (o.name.startsWith('Head_')) this.headParts.push(o);
      this.triangles += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
    });

    const bone = n => {
      const b = model.getObjectByName(n);
      if (!b) throw new Error('monkey.glb has no bone ' + n);
      return b;
    };
    this.bones = [];
    model.traverse(o => {
      if (!o.isBone) return;
      o.userData.rest = { q: o.quaternion.clone(), p: o.position.clone(), s: o.scale.clone() };
      this.bones.push(o);
    });
    this.root.updateMatrixWorld(true);

    this.neck = bone('neck');
    this.head = bone('head');
    this.jaw = bone('jaw');
    this.eyes = [bone('eye_L'), bone('eye_R')];
    this.rest = {
      eyes: worldPos(this.eyes[0]).add(worldPos(this.eyes[1])).multiplyScalar(0.5),
      head: worldPos(this.head),
      neck: worldPos(this.neck),
      headQ: worldQuat(this.head),
      neckQ: worldQuat(this.neck),
    };
    this.jawAxis = curlAxis(this.jaw, FORWARD);
    for (const e of this.eyes) {
      const inv = worldQuat(e).invert();
      const up = UP.clone().applyQuaternion(inv);
      const a = [Math.abs(up.x), Math.abs(up.y), Math.abs(up.z)];
      e.userData.look = { up, right: RIGHT.clone().applyQuaternion(inv), blinkAxis: 'xyz'[a.indexOf(Math.max(...a))] };
    }

    this.arms = {};
    for (const [side, sign] of [['L', -1], ['R', 1]]) {
      const up = bone('upperarm_' + side), fore = bone('forearm_' + side), hand = bone('hand_' + side);
      const pu = worldPos(up), pf = worldPos(fore), ph = worldPos(hand), handQ = worldQuat(hand);
      const fingers = [];
      for (const f of ['index', 'pinky', 'thumb']) {
        const chain = [1, 2, 3].map(i => bone(`${f}${i}_${side}`));
        const pos = chain.map(worldPos);
        chain.forEach((b, i) => {
          const dir = (i < 2 ? pos[i + 1].clone().sub(pos[i]) : pos[2].clone().sub(pos[1])).normalize();
          fingers.push({ finger: f, bone: b, axis: curlAxis(b, dir), max: f === 'thumb' ? [0.5, 0.7, 0.5][i] : [1.2, 1.35, 1.0][i] });
        });
      }
      // the fist centre is the point that follows the controller
      const fist = worldPos(bone('index1_' + side)).add(worldPos(bone('pinky1_' + side))).multiplyScalar(0.5).lerp(ph, 0.2);
      this.arms[side] = {
        up, fore, hand, fingers,
        handQ,                                             // rest orientation: palm down, fingers forward
        shoulderRest: pu.clone(),                          // these two are in the monkey's own frame
        fistRest: fist.clone(),
        fistLocal: fist.sub(ph).applyQuaternion(handQ.clone().invert()),
        a: pu.distanceTo(pf), b: pf.distanceTo(ph),
        upAxis: fore.position.clone().normalize(),         // along the upper arm, in its own space
        foreAxis: hand.position.clone().normalize(),
        pole: new THREE.Vector3(sign * 0.8, -0.3, 0.55).normalize(),   // elbows bend out and back
      };
    }
  }

  // Put every bone back to the pose it was built in.
  resetPose() {
    for (const b of this.bones) {
      const r = b.userData.rest;
      b.quaternion.copy(r.q);
      b.position.copy(r.p);
      b.scale.copy(r.s);
    }
    this.root.updateMatrixWorld(true);
  }

  setColors(fur, light) {
    if (fur) this.fur.color.set(fur);
    if (light) this.light.color.set(light);
  }

  setSmooth(on) {
    for (const m of [this.fur, this.light]) { m.flatShading = !on; m.needsUpdate = true; }
  }

  // The game hides the head from your own eyes and shows it only in the mirror.
  showHead(visible) {
    for (const m of this.headParts) m.visible = visible;
  }

  // Game: put the eyes exactly on the camera. The body hangs below, turned with the head's yaw;
  // 40% of the look up/down/tilt goes into the neck, the rest into the head.
  followCamera(camPos, camQ) {
    const r = this.rest;
    const yaw = yawOf(camQ, qa);
    const neckTurn = qb.copy(yaw).invert().premultiply(camQ).slerp(IDENTITY, 0.6);
    const pivot = va.subVectors(r.eyes, r.head).applyQuaternion(camQ).negate().add(camPos);
    const neckQ = qc.copy(neckTurn).multiply(yaw);
    const base = vb.subVectors(r.head, r.neck).applyQuaternion(neckQ).negate().add(pivot);
    this.root.quaternion.copy(yaw);
    this.root.position.copy(r.neck).applyQuaternion(yaw).negate().add(base);
    this.root.updateMatrixWorld(true);
    setWorldQuat(this.neck, neckQ.multiply(r.neckQ));
    setWorldQuat(this.head, qa.copy(camQ).multiply(r.headQ));
  }

  // Viewer: turn the head (radians) while the body stays put.
  turnHead(yaw, pitch) {
    const look = qa.setFromEuler(eul.set(pitch, yaw, 0, 'YXZ'));
    const body = this.root.quaternion;
    setWorldQuat(this.neck, qb.copy(look).slerp(IDENTITY, 0.6).premultiply(body).multiply(this.rest.neckQ));
    setWorldQuat(this.head, qc.copy(body).multiply(look).multiply(this.rest.headQ));
  }

  // Arm IK: put the fist centre on `fist` (world) with the hand turned to `handQ` (world).
  // If the target is out of reach, the arm stretches so the hand never comes off.
  reach(side, fist, handQ) {
    const A = this.arms[side];
    const { up, fore, hand } = A;
    fore.position.copy(fore.userData.rest.p);
    hand.position.copy(hand.userData.rest.p);
    up.quaternion.copy(up.userData.rest.q);
    fore.quaternion.copy(fore.userData.rest.q);
    up.updateMatrixWorld(true);

    const wrist = r1.copy(A.fistLocal).applyQuaternion(handQ).negate().add(fist);
    const shoulder = up.getWorldPosition(r2);
    const dir = r3.subVectors(wrist, shoulder);
    let d = dir.length();
    dir.divideScalar(d || 1);
    let a = A.a, b = A.b;
    const longest = (a + b) * 0.999;
    if (d > longest) {
      const k = d / longest;
      fore.position.multiplyScalar(k);
      hand.position.multiplyScalar(k);
      a *= k; b *= k;
    }
    d = THREE.MathUtils.clamp(d, Math.abs(a - b) + 1e-4, a + b - 1e-4);
    const bend = r4.copy(A.pole).applyQuaternion(this.root.quaternion);
    bend.addScaledVector(dir, -bend.dot(dir));
    if (bend.lengthSq() < 1e-8) bend.copy(DOWN).addScaledVector(dir, -DOWN.dot(dir));
    bend.normalize();
    const cosA = (a * a + d * d - b * b) / (2 * a * d);
    const elbow = r5.copy(shoulder).addScaledVector(dir, a * cosA)
      .addScaledVector(bend, a * Math.sqrt(Math.max(0, 1 - cosA * cosA)));
    aimBone(up, A.upAxis, elbow);
    aimBone(fore, A.foreAxis, wrist);

    // the forearm takes part of the hand's roll around its own length
    fore.getWorldQuaternion(tw).invert().multiply(handQ).multiply(q7.copy(hand.userData.rest.q).invert());
    const ax = A.foreAxis, along = tw.x * ax.x + tw.y * ax.y + tw.z * ax.z;
    tw.set(ax.x * along, ax.y * along, ax.z * along, tw.w);
    if (tw.lengthSq() > 1e-8) {
      tw.normalize().slerp(IDENTITY, 1 - TWIST_SHARE);
      fore.quaternion.multiply(tw);
      fore.updateMatrixWorld(true);
    }
    setWorldQuat(hand, handQ);
  }

  // reach() with the target in the monkey's own frame (it faces -Z, its left is -X).
  // `turn` turns the hand from its rest pose (palm down, fingers forward), also in that frame.
  reachLocal(side, fistLocal, turn = IDENTITY) {
    this.root.updateMatrixWorld(true);
    const fist = r6.copy(fistLocal).applyMatrix4(this.root.matrixWorld);
    const q = q6.copy(this.root.quaternion).multiply(turn).multiply(this.arms[side].handQ);
    this.reach(side, fist, q);
  }

  // Rest fist position and hand orientation for one side, in world space.
  restFist(side, out = new THREE.Vector3()) {
    return out.copy(this.arms[side].fistRest).applyMatrix4(this.root.matrixWorld);
  }
  restHandQuat(side, out = new THREE.Quaternion()) {
    return out.copy(this.root.quaternion).multiply(this.arms[side].handQ);
  }

  // 0 = open hand, 1 = tight fist. Index finger and thumb can curl on their own (trigger, thumb rest).
  grip(side, amount, index = amount, thumb = amount) {
    for (const f of this.arms[side].fingers) {
      const k = f.finger === 'index' ? index : f.finger === 'thumb' ? thumb : amount;
      f.bone.quaternion.copy(f.bone.userData.rest.q).multiply(qa.setFromAxisAngle(f.axis, f.max * k));
    }
  }

  // 0 = closed, 1 = wide open
  mouth(open) {
    this.jaw.quaternion.copy(this.jaw.userData.rest.q).multiply(qa.setFromAxisAngle(this.jawAxis, 0.42 * open));
  }

  // eye turn in radians; blink 0 = open, 1 = shut
  eyesLook(yaw, pitch, blink) {
    for (const e of this.eyes) {
      const L = e.userData.look, R = e.userData.rest;
      e.quaternion.copy(R.q).multiply(qa.setFromAxisAngle(L.up, yaw)).multiply(qb.setFromAxisAngle(L.right, pitch));
      e.scale.copy(R.s);
      e.scale[L.blinkAxis] *= 1 - 0.92 * blink;
    }
  }
}
