// physics.js: a small rigid-body integrator for thrown survivors and torn-off pieces.
// A body has no real shape: a handful of sample points stop at the ground, and the ground pushes up
// at the lowest one, so things bounce, tip over and settle. A held body hangs from its grab point
// like a pendulum, or is held between two hands.
import * as THREE from 'three';

export const GRAVITY = -9.8;
const TOPPLE = 45;     // how hard the ground tips a body over the point it rests on

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();
const q1 = new THREE.Quaternion();

// Push point p (world) out of the round colliders (trees, pillars: { x, z, r, h }), sideways.
// vel, if given, loses the part that runs into the collider.
export function pushOut(p, radius, vel, colliders) {
  for (const k of colliders) {
    if (p.y > k.h) continue;
    const dx = p.x - k.x, dz = p.z - k.z, min = k.r + radius;
    const d2 = dx * dx + dz * dz;
    if (d2 >= min * min || d2 < 1e-8) continue;
    const d = Math.sqrt(d2), push = (min - d) / d;
    p.x += dx * push;
    p.z += dz * push;
    if (vel) {
      const n = (vel.x * dx + vel.z * dz) / d;
      if (n < 0) { vel.x -= 1.3 * n * dx / d; vel.z -= 1.3 * n * dz / d; }
    }
  }
}

export class Rigid {
  // obj: the Object3D it moves; com: centre of mass in obj's own frame; points: ground sample points
  // in obj's frame; radius: its width, for the colliders
  constructor(obj, com, points, radius) {
    this.obj = obj;
    this.com = com.clone();
    this.points = points;
    this.radius = radius;
    this.vel = new THREE.Vector3();
    this.spin = new THREE.Vector3();      // angular velocity (rad/s, world axes)
    this.c = new THREE.Vector3();         // centre of mass in the world, kept up to date
    this.prev = new THREE.Vector3();      // ... and where it was last frame, for the pendulum
    this.grounded = false;
    this.still = 0;                       // seconds it has been lying still
  }

  centre(out = new THREE.Vector3()) {
    return out.copy(this.com).applyQuaternion(this.obj.quaternion).add(this.obj.position);
  }

  // Move obj so its centre of mass is at c.
  place(c) {
    this.obj.position.copy(this.com).applyQuaternion(this.obj.quaternion).negate().add(c);
  }

  // Free flight under gravity, landing on the ground at groundY (-Infinity: no ground, it falls).
  step(dt, groundY, colliders) {
    const o = this.obj;
    const c = this.centre(v1);
    this.vel.y += GRAVITY * dt;
    c.addScaledVector(this.vel, dt);
    const w = this.spin.length();
    if (w > 1e-5) o.quaternion.premultiply(q1.setFromAxisAngle(v2.copy(this.spin).divideScalar(w), w * dt)).normalize();
    if (colliders) pushOut(c, this.radius, this.vel, colliders);
    this.place(c);

    // the lowest sample point stops on the ground
    let low = Infinity, lowP = null;
    for (const p of this.points) {
      const y = v3.copy(p).applyQuaternion(o.quaternion).y + o.position.y;
      if (y < low) { low = y; lowP = p; }
    }
    this.grounded = low < groundY + 0.02;
    if (low < groundY) {
      o.position.y += groundY - low;
      if (this.vel.y < 0) this.vel.y = this.vel.y < -3 ? -this.vel.y * 0.25 : 0;   // a hard landing bounces
      const f = Math.max(0, 1 - 6 * dt);
      this.vel.x *= f;
      this.vel.z *= f;
      // the ground pushes up there, which tips the body over that point until it lies flat
      const r = v4.copy(lowP).sub(this.com).applyQuaternion(o.quaternion);
      this.spin.x -= r.z * TOPPLE * dt;
      this.spin.z += r.x * TOPPLE * dt;
      this.spin.multiplyScalar(Math.max(0, 1 - 5 * dt));
    }
    this.still = this.grounded && this.vel.lengthSq() < 0.04 && this.spin.lengthSq() < 0.3 ? this.still + dt : 0;
    this.centre(this.c);
  }

  // Call when a hand takes hold, so a one-hand hold swings on smoothly from the current motion.
  startHold(dt) {
    this.centre(this.c);
    this.prev.copy(this.c).addScaledVector(this.vel, -dt);
    this.spin.set(0, 0, 0);
    this.still = 0;
  }

  // One hand: hang from `local` (a point in obj's frame) held at world position `hand`.
  // The centre of mass swings below it like a pendulum on a rod.
  hold1(dt, hand, local) {
    const o = this.obj, c = this.c, prev = this.prev;
    v1.subVectors(c, prev).multiplyScalar(0.98);    // keeps its swing, a little damped
    prev.copy(c);
    c.add(v1);
    c.y += GRAVITY * dt * dt;
    const arm = v2.subVectors(local, this.com);
    const L = arm.length();
    if (L > 0.03) {
      v3.subVectors(c, hand).setLength(L);
      const cur = arm.applyQuaternion(o.quaternion).normalize();
      o.quaternion.premultiply(q1.setFromUnitVectors(cur, v3.negate().normalize())).normalize();
    }
    o.position.copy(local).applyQuaternion(o.quaternion).negate().add(hand);
    this.centre(c);
    this.vel.subVectors(c, prev).divideScalar(Math.max(dt, 1e-3));
  }

  // Two hands: the body is turned so its two grab points line up with the hands. With pin, the first
  // grab point stays exactly in the first hand (the other one can be pulled away from the body);
  // without, the body sits halfway between the hands.
  hold2(dt, hA, hB, lA, lB, pin) {
    const o = this.obj;
    const cur = v1.subVectors(lB, lA).applyQuaternion(o.quaternion);
    const want = v2.subVectors(hB, hA);
    if (cur.lengthSq() > 1e-4 && want.lengthSq() > 1e-4) {
      o.quaternion.premultiply(q1.setFromUnitVectors(cur.normalize(), want.normalize())).normalize();
    }
    if (pin) o.position.copy(lA).applyQuaternion(o.quaternion).negate().add(hA);
    else {
      const mid = v3.addVectors(hA, hB).multiplyScalar(0.5);
      o.position.copy(v4.addVectors(lA, lB).multiplyScalar(0.5)).applyQuaternion(o.quaternion).negate().add(mid);
    }
    this.prev.copy(this.c);
    this.centre(this.c);
    this.vel.subVectors(this.c, this.prev).divideScalar(Math.max(dt, 1e-3));
  }
}
