// rig.js: loads the game's two characters and poses their rigs.
//   Monkey:  the survivor (models/monkey.glb, built by model/build_monkey.py)
//   Stalker: the monster  (models/stalker.glb, built by model/build_stalker.py)
// Shared by the game (index.html), the survivor bots (bots.js) and the model viewer (viewer.html).
//
// Both rigs: root > spine > chest > neck > head (> eye_L, eye_R),
//            chest > shoulder > upperarm > forearm > hand > finger bones, both sides.
// Monkey: a jaw under the head; index, pinky and thumb with 3 joints each; no legs.
// Stalker: index, middle, pinky and thumb with 2 joints each; root > thigh > shin > foot, both sides.
// The files face +Z. This module turns them to face -Z (three.js forward), so a character's left is -X.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

const IDENTITY = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);
const FORWARD = new THREE.Vector3(0, 0, -1);

// scratch objects, private to this module
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion(), qp = new THREE.Quaternion();
const va = new THREE.Vector3(), vb = new THREE.Vector3();
const aimP = new THREE.Vector3(), aimCur = new THREE.Vector3(), aimWant = new THREE.Vector3(), aimQ = new THREE.Quaternion(), aimD = new THREE.Quaternion();
const ikBase = new THREE.Vector3(), ikDir = new THREE.Vector3(), ikBend = new THREE.Vector3(), ikJoint = new THREE.Vector3();
const r1 = new THREE.Vector3(), r6 = new THREE.Vector3(), q6 = new THREE.Quaternion(), q7 = new THREE.Quaternion(), tw = new THREE.Quaternion();
const legHome = new THREE.Vector3(), legStep = new THREE.Vector3(), legQ = new THREE.Quaternion();
const eul = new THREE.Euler();
const TWIST_SHARE = 0.5;   // part of the hand's roll the forearm takes, so the wrist doesn't pinch
const STEP = 0.4;          // how far the body may move over a planted foot before it steps (m)
const STEP_TIME = 0.16;    // seconds per step
const STEP_LIFT = 0.16;    // how high a foot lifts mid-step (m)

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

const loadGLTF = url => new Promise((resolve, reject) => new GLTFLoader().load(url, resolve, undefined, reject));
const parseGLTF = buffer => new GLTFLoader().parseAsync(buffer, '');

export const loadMonkey = async url => new Monkey((await loadGLTF(url)).scene);
export const loadStalker = async url => new Stalker((await loadGLTF(url)).scene);
// Same, from the bytes of a .glb (the viewer gets them from models/*-glb.js).
export const parseMonkey = async buffer => new Monkey((await parseGLTF(buffer)).scene);
export const parseStalker = async buffer => new Stalker((await parseGLTF(buffer)).scene);

// One download, many survivors: each call of the returned function makes a monkey with its own skeleton.
export async function monkeyMaker(url) {
  const scene = (await loadGLTF(url)).scene;
  return () => new Monkey(cloneSkinned(scene));
}

export class Rig {
  // spec: name; materials: this character's own materials, by glTF material name; fingers: finger
  // names; joints: bones per finger; curl, thumbCurl: radians per joint for a full fist; legs: bool
  constructor(model, spec) {
    this.root = new THREE.Group();
    this.root.name = spec.name;
    model.rotation.y = Math.PI;
    this.root.add(model);
    this.model = model;
    this.materials = Object.values(spec.materials);

    this.headParts = [];
    this.meshes = [];
    this.triangles = 0;
    model.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.frustumCulled = false;            // skinned parts move far from their rest bounds
      const own = spec.materials[o.material.name];
      if (own) o.material = own;
      if (o.name.startsWith('Head_')) this.headParts.push(o);
      this.meshes.push(o);
      this.triangles += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
    });

    this.bones = [];
    this.boneByName = {};
    model.traverse(o => {
      if (!o.isBone) return;
      o.userData.rest = { q: o.quaternion.clone(), p: o.position.clone(), s: o.scale.clone() };
      this.bones.push(o);
      this.boneByName[o.name] = o;
    });
    this.root.updateMatrixWorld(true);
    // the root sits this high above the ground for the rest pose to stand on it
    this.groundOffset = -new THREE.Box3().setFromObject(model).min.y;
    const bone = n => this.bone(n);

    this.neck = bone('neck');
    this.head = bone('head');
    this.eyes = [bone('eye_L'), bone('eye_R')];
    this.rest = {
      eyes: worldPos(this.eyes[0]).add(worldPos(this.eyes[1])).multiplyScalar(0.5),
      head: worldPos(this.head),
      neck: worldPos(this.neck),
      headQ: worldQuat(this.head),
      neckQ: worldQuat(this.neck),
    };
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
      for (const f of spec.fingers) {
        const chain = Array.from({ length: spec.joints }, (_, i) => bone(`${f}${i + 1}_${side}`));
        const pos = chain.map(worldPos), n = chain.length;
        chain.forEach((b, i) => {
          const dir = (i < n - 1 ? pos[i + 1].clone().sub(pos[i]) : pos[n - 1].clone().sub(pos[n - 2])).normalize();
          fingers.push({ finger: f, bone: b, axis: curlAxis(b, dir), max: (f === 'thumb' ? spec.thumbCurl : spec.curl)[i] });
        });
      }
      // the fist centre is the point that follows the controller
      const fist = worldPos(bone('index1_' + side)).add(worldPos(bone('pinky1_' + side))).multiplyScalar(0.5).lerp(ph, 0.2);
      this.arms[side] = {
        up, fore, hand, fingers,
        handQ,                                             // rest orientation: palm down, fingers forward
        shoulderRest: pu.clone(),                          // these two are in the character's own frame
        fistRest: fist.clone(),
        fistLocal: fist.sub(ph).applyQuaternion(handQ.clone().invert()),
        a: pu.distanceTo(pf), b: pf.distanceTo(ph),
        upAxis: fore.position.clone().normalize(),         // along the upper arm, in its own space
        foreAxis: hand.position.clone().normalize(),
        pole: new THREE.Vector3(sign * 0.8, -0.3, 0.55).normalize(),   // elbows bend out and back
      };
    }

    this.legs = null;
    if (spec.legs) {
      this.legs = {};
      for (const [side, sign] of [['L', -1], ['R', 1]]) {
        const thigh = bone('thigh_' + side), shin = bone('shin_' + side), foot = bone('foot_' + side);
        const pt = worldPos(thigh), ps = worldPos(shin), pf = worldPos(foot);
        this.legs[side] = {
          thigh, shin, foot,
          a: pt.distanceTo(ps), b: ps.distanceTo(pf),
          upAxis: shin.position.clone().normalize(),
          lowAxis: foot.position.clone().normalize(),
          ankleRest: pf.clone(),                           // in the character's own frame
          ankleH: pf.y + this.groundOffset,                // ankle height above the ground
          footQ: worldQuat(foot),
          pole: new THREE.Vector3(sign * 0.3, 0, -1).normalize(),     // knees bend forward and a little out
          planted: new THREE.Vector3(), from: new THREE.Vector3(), t: 1, stepping: false, init: false,
        };
      }
    }
  }

  bone(name) {
    const b = this.boneByName[name];
    if (!b) throw new Error(`${this.root.name} has no bone ${name}`);
    return b;
  }

  // Put every bone back to the pose it was built in.
  resetPose() {
    for (const b of this.bones) {
      const r = b.userData.rest;
      b.quaternion.copy(r.q);
      b.position.copy(r.p);
      b.scale.copy(r.s);
    }
    if (this.legs) for (const g of Object.values(this.legs)) { g.init = false; g.stepping = false; }
    this.root.updateMatrixWorld(true);
  }

  setSmooth(on) {
    for (const m of this.materials) if ('flatShading' in m) { m.flatShading = !on; m.needsUpdate = true; }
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

  // Turn the head (radians) while the body stays put.
  turnHead(yaw, pitch) {
    const look = qa.setFromEuler(eul.set(pitch, yaw, 0, 'YXZ'));
    const body = this.root.quaternion;
    setWorldQuat(this.neck, qb.copy(look).slerp(IDENTITY, 0.6).premultiply(body).multiply(this.rest.neckQ));
    setWorldQuat(this.head, qc.copy(body).multiply(look).multiply(this.rest.headQ));
  }

  // Two-bone IK: turn `upper` and `lower` so the joint of `end` lands on `target` (world), the middle
  // joint bending toward `pole` (a direction in the character's frame). With stretch the bones grow
  // when the target is out of reach; without, the chain points straight at it.
  solveTwoBone(upper, lower, end, upAxis, lowAxis, a, b, target, pole, stretch) {
    lower.position.copy(lower.userData.rest.p);
    end.position.copy(end.userData.rest.p);
    upper.quaternion.copy(upper.userData.rest.q);
    lower.quaternion.copy(lower.userData.rest.q);
    upper.updateMatrixWorld(true);

    const base = upper.getWorldPosition(ikBase);
    const dir = ikDir.subVectors(target, base);
    let d = dir.length();
    dir.divideScalar(d || 1);
    const longest = (a + b) * 0.999;
    if (stretch && d > longest) {
      const k = d / longest;
      lower.position.multiplyScalar(k);
      end.position.multiplyScalar(k);
      a *= k; b *= k;
    }
    d = THREE.MathUtils.clamp(d, Math.abs(a - b) + 1e-4, a + b - 1e-4);
    const bend = ikBend.copy(pole).applyQuaternion(this.root.quaternion);
    bend.addScaledVector(dir, -bend.dot(dir));
    if (bend.lengthSq() < 1e-8) bend.copy(DOWN).addScaledVector(dir, -DOWN.dot(dir));
    bend.normalize();
    const cosA = (a * a + d * d - b * b) / (2 * a * d);
    const joint = ikJoint.copy(base).addScaledVector(dir, a * cosA)
      .addScaledVector(bend, a * Math.sqrt(Math.max(0, 1 - cosA * cosA)));
    aimBone(upper, upAxis, joint);
    aimBone(lower, lowAxis, target);
  }

  // Arm IK: put the fist centre on `fist` (world) with the hand turned to `handQ` (world).
  // If the target is out of reach, the arm stretches so the hand never comes off.
  reach(side, fist, handQ) {
    const A = this.arms[side];
    const wrist = r1.copy(A.fistLocal).applyQuaternion(handQ).negate().add(fist);
    this.solveTwoBone(A.up, A.fore, A.hand, A.upAxis, A.foreAxis, A.a, A.b, wrist, A.pole, true);

    // the forearm takes part of the hand's roll around its own length
    const fore = A.fore;
    fore.getWorldQuaternion(tw).invert().multiply(handQ).multiply(q7.copy(A.hand.userData.rest.q).invert());
    const ax = A.foreAxis, along = tw.x * ax.x + tw.y * ax.y + tw.z * ax.z;
    tw.set(ax.x * along, ax.y * along, ax.z * along, tw.w);
    if (tw.lengthSq() > 1e-8) {
      tw.normalize().slerp(IDENTITY, 1 - TWIST_SHARE);
      fore.quaternion.multiply(tw);
      fore.updateMatrixWorld(true);
    }
    setWorldQuat(A.hand, handQ);
  }

  // reach() with the target in the character's own frame (it faces -Z, its left is -X).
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
  // Where the fist centre is now, in world space.
  fist(side, out = new THREE.Vector3()) {
    const A = this.arms[side];
    return out.copy(A.fistLocal).applyMatrix4(A.hand.matrixWorld);
  }

  // Legs: each foot stays planted while the body moves over it. When the body has gone too far it
  // steps to its spot under the hips (a little ahead when moving). groundY null: in the air, legs hang.
  stepLegs(dt, groundY, vel) {
    if (!this.legs) return;
    this.root.updateMatrixWorld(true);
    for (const side of ['L', 'R']) {
      const g = this.legs[side], other = this.legs[side === 'L' ? 'R' : 'L'];
      const home = legHome.copy(g.ankleRest).applyMatrix4(this.root.matrixWorld);
      let target = home;
      if (groundY === null || groundY === undefined) {
        g.init = false;
        g.stepping = false;
      } else {
        if (vel) { home.x += vel.x * 0.12; home.z += vel.z * 0.12; }
        home.y = groundY + g.ankleH;
        if (!g.init) { g.planted.copy(home); g.init = true; }
        const far = g.planted.distanceTo(home);
        if (!g.stepping && far > STEP && (!other.stepping || far > STEP * 2.5)) {
          g.stepping = true;
          g.t = 0;
          g.from.copy(g.planted);
        }
        if (g.stepping) {
          g.t = Math.min(1, g.t + dt / STEP_TIME);
          target = legStep.copy(g.from).lerp(home, g.t);
          target.y += Math.sin(Math.PI * g.t) * STEP_LIFT;
          if (g.t >= 1) { g.stepping = false; g.planted.copy(home); }
        } else target = g.planted;
      }
      this.solveTwoBone(g.thigh, g.shin, g.foot, g.upAxis, g.lowAxis, g.a, g.b, target, g.pole, false);
      setWorldQuat(g.foot, legQ.copy(this.root.quaternion).multiply(g.footQ));
    }
  }

  // 0 = open hand, 1 = tight fist. Index finger and thumb can curl on their own (trigger, thumb rest).
  grip(side, amount, index = amount, thumb = amount) {
    for (const f of this.arms[side].fingers) {
      const k = f.finger === 'index' ? index : f.finger === 'thumb' ? thumb : amount;
      f.bone.quaternion.copy(f.bone.userData.rest.q).multiply(qa.setFromAxisAngle(f.axis, f.max * k));
    }
  }

  // 0 = closed, 1 = wide open. Only the monkey has a mouth.
  mouth() {}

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

// The survivor: legless, hunched, long heavy arms, faceted fur, a light muzzle and a mouth that talks.
export class Monkey extends Rig {
  constructor(model) {
    // fur and muzzle colours are set by the player, so they get their own materials
    const fur = new THREE.MeshStandardMaterial({ color: '#6e4a52', roughness: 1, flatShading: true });
    const light = new THREE.MeshStandardMaterial({ color: '#d8cdc8', roughness: 0.9, flatShading: true });
    super(model, {
      name: 'monkey', materials: { Fur: fur, Light: light },
      fingers: ['index', 'pinky', 'thumb'], joints: 3, curl: [1.2, 1.35, 1.0], thumbCurl: [0.5, 0.7, 0.5],
    });
    this.fur = fur;
    this.light = light;
    this.jaw = this.bone('jaw');
    this.jawAxis = curlAxis(this.jaw, FORWARD);
  }

  setColors(fur, light) {
    if (fur) this.fur.color.set(fur);
    if (light) this.light.color.set(light);
  }

  mouth(open) {
    this.jaw.quaternion.copy(this.jaw.userData.rest.q).multiply(qa.setFromAxisAngle(this.jawAxis, 0.42 * open));
  }
}

let halo = null;
function haloTexture() {
  if (halo) return halo;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  halo = new THREE.CanvasTexture(c);
  halo.colorSpace = THREE.SRGBColorSpace;
  return halo;
}

// The monster: dark maroon, hunched under a huge back, club-like arms on huge hands, short bent legs.
// No mouth; its two eyes glow, unlit and through the fog, with a soft halo that flares when you talk.
export class Stalker extends Rig {
  constructor(model) {
    const skin = new THREE.MeshStandardMaterial({ color: '#563341', roughness: 1, flatShading: true });
    const glow = new THREE.MeshBasicMaterial({ color: '#fff3ec', fog: false });
    super(model, {
      name: 'stalker', materials: { Skin: skin, Glow: glow },
      fingers: ['index', 'middle', 'pinky', 'thumb'], joints: 2, curl: [1.25, 1.45], thumbCurl: [0.6, 0.8],
      legs: true,
    });
    this.skin = skin;
    this.glow = glow;
    this.halos = this.eyes.map(e => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({
        map: haloTexture(), color: glow.color, blending: THREE.AdditiveBlending,
        transparent: true, opacity: 0.5, depthWrite: false, fog: false,
      }));
      s.position.copy(FORWARD).applyQuaternion(worldQuat(e).invert()).multiplyScalar(0.05);   // just in front of the eye
      s.scale.setScalar(0.3);
      e.add(s);
      this.headParts.push(s);
      return s;
    });
    this.glowLevel = 0;
    this.eyesOpen = 1;
    this.showHalos();
  }

  setColors(skin, eyes) {
    if (skin) this.skin.color.set(skin);
    if (eyes) {
      this.glow.color.set(eyes);
      for (const s of this.halos) s.material.color.set(eyes);
    }
  }

  // 0..1: how bright the halos around the eyes are
  setGlow(level) {
    this.glowLevel = level;
    this.showHalos();
  }

  // the halos go out with the eyes when they shut
  eyesLook(yaw, pitch, blink) {
    super.eyesLook(yaw, pitch, blink);
    this.eyesOpen = 1 - blink;
    this.showHalos();
  }

  showHalos() {
    for (const s of this.halos) {
      s.material.opacity = (0.4 + 0.6 * this.glowLevel) * this.eyesOpen;
      s.scale.setScalar(0.3 + 0.3 * this.glowLevel);
    }
  }
}
