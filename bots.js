// bots.js: the survivors the Stalker hunts. Each is a monkey (rig.js) with its own skeleton and its own
// copy of the mesh, so it can be torn apart (gore.js), and a rigid body (physics.js) for when it is
// punched, thrown, held or dead. Survivors wander the baseplate, run when the Stalker comes close,
// scream when grabbed, and a new one turns up a while after one dies.
//
// States: wander, flee (on their knuckles), tumble (flying or rolling), getup, held (moved by
// monster.js), dead (a body on the ground), gone (hidden until it respawns).
import * as THREE from 'three';
import { Rigid, pushOut } from './physics.js';
import { Gore, goreMaterial } from './gore.js';

const FURS = [['#6e4a52', '#d8cdc8'], ['#7a5a3a', '#e3cfb2'], ['#5b4b45', '#cfc4bd'], ['#8a6f55', '#efe0c8'],
              ['#4f4a58', '#c9c3d6'], ['#94765c', '#f1e2cf'], ['#3f3a36', '#bdb2a8'], ['#6a5a6e', '#e0d4e6']];
const WALK = 1.2, RUN = 3.4;   // m/s
const SCARED = 9, CALM = 16;   // a survivor runs when the Stalker is this close, and calms down this far away
const UP = new THREE.Vector3(0, 1, 0);
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();
const q1 = new THREE.Quaternion();

// distance from p to the segment ab
function segDist(p, a, b) {
  const ab = v4.subVectors(b, a), t = THREE.MathUtils.clamp(v3.subVectors(p, a).dot(ab) / Math.max(1e-8, ab.lengthSq()), 0, 1);
  return v3.copy(a).addScaledVector(ab, t).distanceTo(p);
}

export class Survivor {
  // world: { scene, blood, sfx, colliders, half (half the plate size), groundAt(x, z), spot(away) }
  constructor(rig, world) {
    this.rig = rig;
    this.world = world;
    this.seed = Math.random() * 100;
    this.voice = 0.85 + Math.random() * 0.4;
    const [fur, face] = FURS[Math.floor(Math.random() * FURS.length)];
    rig.setColors(fur, face);
    rig.setSmooth(false);
    for (const m of rig.meshes) goreMaterial(m.material);
    this.gore = new Gore(rig);

    // physics body: centre of mass in the chest; ground points just inside the rest pose's box
    const box = new THREE.Box3().setFromObject(rig.model), mid = box.getCenter(new THREE.Vector3()), pts = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      pts.push(new THREE.Vector3(x, y, z).lerp(mid, 0.3));
    }
    pts.push(rig.rest.head.clone().add(new THREE.Vector3(0, 0.18, 0)));
    const com = rig.bone('chest').getWorldPosition(new THREE.Vector3()).lerp(rig.bone('root').getWorldPosition(new THREE.Vector3()), 0.5);
    this.body = new Rigid(rig.root, com, pts, 0.3);
    this.chestBone = rig.bone('chest');
    this.rootBone = rig.bone('root');

    this.holds = [];
    this.stumps = [];
    this.t = Math.random() * 10;
    world.scene.add(rig.root);
    this.spawn(world.spot());
  }

  spawn(p) {
    const r = this.rig;
    this.state = 'wander';
    this.health = 100;
    this.gore.heal();
    r.root.visible = true;
    r.resetPose();
    r.root.position.set(p.x, r.groundOffset, p.z);
    this.heading = Math.random() * Math.PI * 2;
    r.root.quaternion.setFromAxisAngle(UP, this.heading);
    this.body.vel.set(0, 0, 0);
    this.body.spin.set(0, 0, 0);
    this.holds.length = 0;
    this.stumps.length = 0;
    this.goal = null;
    this.timer = 0;
    this.phase = 0;
    this.speed = 0;
    this.hitT = 0;
    this.deadT = 0;
    this.nextScream = 0;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.blinkT = 0;
    this.nextBlink = 1 + Math.random() * 3;
    r.root.updateMatrixWorld(true);
  }

  get upright() { return this.state === 'wander' || this.state === 'flee' || this.state === 'getup'; }

  update(dt, threat) {
    this.t += dt;
    this.hitT = Math.max(0, this.hitT - dt);
    if (this.state === 'gone') {
      this.deadT -= dt;
      if (this.deadT <= 0) this.spawn(this.world.spot(threat));
      return;
    }
    if (this.state === 'wander' || this.state === 'flee') this.walk(dt, threat);
    else if (this.state === 'tumble' || this.state === 'dead') this.fall(dt);
    else if (this.state === 'getup') this.getUp(dt);
    // 'held': monster.js moves the body
    if (this.state === 'gone') return;
    // fell off the edge of the world
    if (this.rig.root.position.y < -25) { this.vanish(3); return; }
    this.rig.root.updateMatrixWorld(true);
    this.pose(dt, threat);
    this.bleed(dt);
  }

  walk(dt, threat) {
    const root = this.rig.root, p = root.position;
    const away = v1.subVectors(p, threat).setY(0);
    const dist = away.length();
    if (dist < SCARED) {
      if (this.state !== 'flee') { this.state = 'flee'; this.nextScream = 0; }
    } else if (this.state === 'flee' && dist > CALM) {
      this.state = 'wander';
      this.goal = null;
    }
    const dir = v2;
    if (this.state === 'flee') {
      dir.copy(away).normalize().applyAxisAngle(UP, Math.sin(this.t * 1.9 + this.seed) * 0.6);   // zig-zag
      this.nextScream -= dt;
      if (this.nextScream <= 0) { this.world.sfx.scream(p, this.voice); this.nextScream = 2 + Math.random() * 3; }
    } else {
      this.timer -= dt;
      if (!this.goal || this.timer <= 0 || v3.subVectors(this.goal, p).setY(0).length() < 1) {
        this.goal = this.world.spot();
        this.timer = 5 + Math.random() * 8;
      }
      dir.subVectors(this.goal, p).setY(0).normalize();
    }
    // turn back before the edge of the plate
    const lim = this.world.half - 3;
    if (Math.abs(p.x) > lim) dir.x -= Math.sign(p.x) * 2;
    if (Math.abs(p.z) > lim) dir.z -= Math.sign(p.z) * 2;
    dir.y = 0;
    dir.normalize();
    // turn toward that way, and walk the way it faces
    let dh = Math.atan2(-dir.x, -dir.z) - this.heading;
    dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    this.heading += THREE.MathUtils.clamp(dh, -5 * dt, 5 * dt);
    const arms = (this.gore.attached.has('armL') ? 1 : 0) + (this.gore.attached.has('armR') ? 1 : 0);
    const want = (this.state === 'flee' ? RUN : WALK) * (arms === 2 ? 1 : 0.55) * (Math.abs(dh) > 1.6 ? 0.4 : 1);
    this.speed += (want - this.speed) * Math.min(1, dt * 4);
    const fx = -Math.sin(this.heading), fz = -Math.cos(this.heading);
    p.x += fx * this.speed * dt;
    p.z += fz * this.speed * dt;
    pushOut(p, 0.35, null, this.world.colliders);
    this.phase += dt * (2 + this.speed * 2.6);
    p.y = this.rig.groundOffset + Math.abs(Math.sin(this.phase)) * 0.025 * this.speed;
    root.quaternion.setFromAxisAngle(UP, this.heading);
    this.body.vel.set(fx * this.speed, 0, fz * this.speed);   // a hit or a grab carries on from this
  }

  fall(dt) {
    const b = this.body, p = this.rig.root.position;
    b.step(dt, this.world.groundAt(b.c.x, b.c.z), this.world.colliders);
    if (this.state === 'tumble' && b.still > 0.4) {
      // back up onto its knuckles, facing the way its body points
      const fwd = v1.set(0, 0, -1).applyQuaternion(this.rig.root.quaternion);
      this.heading = Math.atan2(-fwd.x, -fwd.z);
      this.upFrom = this.rig.root.quaternion.clone();
      this.upPos = p.clone();
      this.upT = 0;
      this.state = 'getup';
    }
    if (this.state === 'dead') {
      this.deadT -= dt;
      if (this.deadT <= 0) this.vanish(3);
    }
  }

  getUp(dt) {
    this.upT = Math.min(1, this.upT + dt / 0.7);
    const k = this.upT * this.upT * (3 - 2 * this.upT);
    const root = this.rig.root;
    root.quaternion.slerpQuaternions(this.upFrom, q1.setFromAxisAngle(UP, this.heading), k);
    root.position.lerpVectors(this.upPos, v1.set(this.upPos.x, this.rig.groundOffset, this.upPos.z), k);
    if (this.upT >= 1) { this.state = 'flee'; this.speed = 0; }
  }

  pose(dt, threat) {
    const r = this.rig, alive = this.health > 0;
    for (const side of ['L', 'R']) {
      if (!this.gore.attached.has('arm' + side)) continue;
      const held = this.holds.find(h => h.region === 'arm' + side);
      if (held) {
        // the arm reaches into the Stalker's fist, stretching when pulled
        r.reach(side, held.hand.pos, r.restHandQuat(side, q1));
        r.grip(side, 0.9);
      } else if (this.upright) {
        // knuckle-walk: each fist swings forward in turn
        const ph = this.phase + (side === 'R' ? Math.PI : 0);
        const k = this.state === 'getup' ? 0 : Math.min(1, this.speed / RUN);
        v1.set(0, 0.03 + Math.max(0, Math.cos(ph)) * 0.2 * k, -Math.sin(ph) * 0.26 * k).applyQuaternion(r.root.quaternion);
        r.reach(side, r.restFist(side, v2).add(v1), r.restHandQuat(side, q1));
        r.grip(side, 0.85);
      } else {
        // flailing (alive) or limp (dead): the arm falls toward the ground
        const A = r.arms[side], sh = A.up.getWorldPosition(v2);
        v1.set(0, -1, 0);
        if (alive) {
          const s = this.seed + (side === 'R' ? 2.1 : 0);
          v1.add(v3.set(Math.sin(this.t * 9 + s), Math.cos(this.t * 7.3 + s) * 0.8 + 1.2, Math.sin(this.t * 11 + s * 2)));
        }
        v1.normalize().multiplyScalar((A.a + A.b) * 0.85).add(sh);
        r.reach(side, v1, r.restHandQuat(side, q1));
        r.grip(side, alive ? 0.2 + 0.4 * Math.abs(Math.sin(this.t * 13 + this.seed)) : 0.35);
      }
    }
    if (!this.gore.attached.has('head')) return;
    // the head turns to watch the Stalker
    let yaw = 0, pitch = alive ? 0 : -0.5;
    if (alive) {
      const d = r.root.worldToLocal(v1.copy(threat)).sub(r.rest.head);
      yaw = THREE.MathUtils.clamp(Math.atan2(-d.x, -d.z), -1.1, 1.1);
      pitch = THREE.MathUtils.clamp(Math.atan2(d.y, Math.hypot(d.x, d.z)), -0.6, 0.6);
      if (this.state === 'wander' && v2.subVectors(threat, r.root.position).length() > CALM) { yaw = 0; pitch = 0; }
    }
    const k = Math.min(1, dt * 8);
    this.lookYaw += (yaw - this.lookYaw) * k;
    this.lookPitch += (pitch - this.lookPitch) * k;
    r.turnHead(this.lookYaw, this.lookPitch);
    // blinking; dead eyes stay shut
    this.nextBlink -= dt;
    if (this.nextBlink <= 0) { this.blinkT = 0.14; this.nextBlink = 2 + Math.random() * 4; }
    this.blinkT = Math.max(0, this.blinkT - dt);
    r.eyesLook(0, 0, !alive ? 1 : this.blinkT > 0 ? Math.sin((this.blinkT / 0.14) * Math.PI) : 0);
    // screaming
    const scared = alive && (this.state === 'flee' || this.state === 'held' || this.state === 'tumble');
    r.mouth(!alive ? 0.3 : scared ? 0.55 + 0.45 * Math.abs(Math.sin(this.t * 17 + this.seed)) : 0);
  }

  bleed(dt) {
    if (!this.stumps.length) return;
    const chest = this.chestBone.getWorldPosition(v3);
    for (const s of this.stumps) {
      if (s.t <= 0) continue;
      s.t -= dt;
      s.acc += dt * 45 * Math.min(1, s.t / 2);
      if (s.acc < 1) continue;
      const at = s.bone.getWorldPosition(v1), out = v2.subVectors(at, chest).normalize();
      this.world.blood.spray(at, out, Math.floor(s.acc), 1.6, 0.45);
      s.acc %= 1;
    }
  }

  // The nearest body part still attached to point p: { region, d } with d measured from its surface.
  nearest(p) {
    if (this.state === 'gone') return null;
    const r = this.rig, g = this.gore.attached;
    let region = null, d = Infinity;
    const test = (name, dist) => { if (dist < d) { d = dist; region = name; } };
    if (g.has('torso')) {
      const a = this.rootBone.getWorldPosition(new THREE.Vector3());
      test('torso', segDist(p, a, r.neck.getWorldPosition(v1)) - 0.24);
    }
    if (g.has('head')) {
      const c = r.eyes[0].getWorldPosition(v1).add(r.eyes[1].getWorldPosition(v2)).multiplyScalar(0.5).lerp(r.head.getWorldPosition(v2), 0.5);
      test('head', c.distanceTo(p) - 0.2);
    }
    for (const side of ['L', 'R']) {
      if (!g.has('arm' + side)) continue;
      const A = r.arms[side];
      const a = A.up.getWorldPosition(new THREE.Vector3()), b = A.fore.getWorldPosition(new THREE.Vector3());
      const c = A.hand.getWorldPosition(new THREE.Vector3()), f = r.fist(side, new THREE.Vector3());
      test('arm' + side, Math.min(segDist(p, a, b), segDist(p, b, c), segDist(p, c, f)) - 0.09);
    }
    return region ? { region, d } : null;
  }

  // Where a region joins the body (world).
  cutPoint(region, out) {
    const b = region === 'head' ? this.rig.head : this.rig.arms[region.slice(3)].up;
    return b.getWorldPosition(out);
  }

  hurt(amount) {
    if (this.health <= 0) return;
    this.health -= amount;
    if (this.health <= 0) this.die();
  }

  die() {
    this.health = 0;
    this.deadT = 30;
    if (this.state !== 'held' && this.state !== 'gone') this.state = 'dead';
  }

  // A body part has just been torn off (gore.rip): bleed from the stump, and it hurts.
  lost(region) {
    this.stumps.push({ bone: region === 'head' ? this.rig.neck : this.rig.arms[region.slice(3)].up, t: 6, acc: 0 });
    if (region === 'head') this.die();
    else this.hurt(45);
    if (!this.gore.attached.has('armL') && !this.gore.attached.has('armR')) this.die();   // can't move without arms
  }

  // Hit by a punch or something thrown.
  knock(vel, spin) {
    if (this.state === 'held' || this.state === 'gone') return;
    this.state = this.health > 0 ? 'tumble' : 'dead';
    this.body.vel.copy(vel);
    this.body.spin.copy(spin);
    this.body.still = 0;
    this.body.centre(this.body.c);
  }

  // A hand takes hold of it: hold = { hand, region, local (grab point in its own frame), age }
  grabbed(hold) {
    if (!this.holds.length) this.body.startHold(1 / 72);
    this.holds.push(hold);
    this.state = 'held';
    if (this.health > 0) this.world.sfx.scream(this.rig.root.position, this.voice * 1.15);
  }

  // A hand lets go; with no hands left it flies off at vel.
  letGo(hold, vel) {
    const i = this.holds.indexOf(hold);
    if (i >= 0) this.holds.splice(i, 1);
    if (this.holds.length) { this.body.startHold(1 / 72); return; }
    if (this.state !== 'held') return;
    this.state = this.health > 0 ? 'tumble' : 'dead';
    if (vel) this.body.vel.copy(vel);
    this.body.spin.set((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6);
    this.body.still = 0;
  }

  // Called by monster.js each frame while held.
  holdStep(dt) {
    const H = this.holds;
    if (H.length === 1) this.body.hold1(dt, H[0].hand.pos, H[0].local);
    else if (H.length >= 2) {
      // with the torso in one hand and a limb in the other, the torso stays put and the limb stretches
      let [a, b] = H;
      if (b.region === 'torso' && a.region !== 'torso') [a, b] = [b, a];
      const pin = a.region === 'torso' && b.region !== 'torso';
      this.body.hold2(dt, a.hand.pos, b.hand.pos, a.local, b.local, pin);
    }
  }

  // Split in half or otherwise done: hidden until it comes back.
  vanish(after = 8) {
    this.state = 'gone';
    this.health = 0;
    this.deadT = after;
    this.holds.length = 0;
    this.stumps.length = 0;
    this.rig.root.visible = false;
  }
}
