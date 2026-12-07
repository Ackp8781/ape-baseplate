// monster.js: what the Stalker's hands do to survivors.
//  - Grip near a survivor to grab it by the nearest body part; let go to throw it.
//  - Yank hard on an arm or the head held in one hand: it rips off and stays in your hand.
//  - Hold the body in one hand and pull a limb away with the other: the limb tears off.
//  - Hold two limbs (or the body with both hands) and pull your hands apart: it splits in half.
//  - A fast fist punches. A hard enough punch to the head knocks it clean off.
//  - Torn pieces can be picked up and thrown; anything thrown hard knocks survivors over.
// The game feeds it hands every frame, from the VR controllers or from desktop keys (index.html).
import * as THREE from 'three';
import { Piece } from './gore.js';

const PUNCH = 3.0;       // fist speed that counts as a punch (m/s)
const YANK = 5.5;        // hand speed that tears off a limb held in one hand (m/s)
const HEADPOP = 8.5;     // punch speed that knocks the head off (m/s)
const TEAR = 0.3;        // how far a limb is pulled out of place before it tears off (m)
const SPLIT = 0.35;      // how much further apart two hands pull before the body splits (m)
const THROW = 1.15;      // let-go speed multiplier
const MAX_PIECES = 40;   // torn pieces lying around; the oldest go first

const UP = new THREE.Vector3(0, 1, 0);
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), punchDir = new THREE.Vector3();
const rnd = s => (Math.random() * 2 - 1) * s;

export class Monster {
  // world: { scene, bots, pieces, blood, sfx, stats: { limbs, splits, punches } }
  constructor(world) {
    this.w = world;
  }

  // hands: [{ pos, vel (world, m/s), grip, wasGrip, hold, reach (how close to grab, m),
  //           sticky (keeps trying to grab while grip is held), canPunch, haptic(strength, ms) }]
  update(dt, hands) {
    for (const h of hands) {
      if (h.hold && !h.grip) this.drop(h);
      else if (h.grip && !h.hold && (h.sticky || !h.wasGrip)) this.grab(h, hands);
      h.wasGrip = h.grip;
      if (h.hold) h.hold.age += dt;
    }
    // carry what the hands hold
    const moved = new Set();
    for (const h of hands) {
      const g = h.hold;
      if (!g) continue;
      if (g.bot) {
        if (!moved.has(g.bot)) { moved.add(g.bot); g.bot.holdStep(dt); }
      } else g.piece.body.hold1(dt, h.pos, g.local);
    }
    this.tear(hands);
    for (const h of hands) if (h.canPunch && !h.hold) this.punch(h);
    this.impacts();
  }

  // Take hold of the nearest survivor body part or loose piece within reach.
  grab(h, hands) {
    let best = null, bd = h.reach;
    for (const bot of this.w.bots) {
      if (bot.state === 'gone') continue;
      const z = bot.nearest(h.pos);
      if (z && z.d < bd) { bd = z.d; best = { bot, region: z.region }; }
    }
    for (const p of this.w.pieces) {
      if (p.holder) continue;
      const d = p.body.centre(v1).distanceTo(h.pos) - p.radius;
      if (d < bd) { bd = d; best = { piece: p }; }
    }
    if (!best) return;
    if (best.bot) {
      const root = best.bot.rig.root;
      root.updateMatrixWorld(true);
      h.hold = { bot: best.bot, region: best.region, local: root.worldToLocal(h.pos.clone()), hand: h, age: 0, d0: 0 };
      // the other hand holds it too: remember how far apart the hands started
      const other = hands.find(o => o !== h && o.hold && o.hold.bot === best.bot);
      if (other) h.hold.d0 = other.hold.d0 = other.pos.distanceTo(h.pos);
      best.bot.grabbed(h.hold);
    } else this.attach(h, best.piece);
    h.haptic(0.5, 40);
  }

  attach(h, piece) {
    piece.group.updateMatrixWorld(true);
    h.hold = { piece, local: piece.group.worldToLocal(h.pos.clone()), hand: h, age: 0 };
    piece.holder = h;
    piece.body.startHold(1 / 72);
  }

  drop(h) {
    const g = h.hold;
    h.hold = null;
    const vel = v1.copy(h.vel).multiplyScalar(THROW);
    if (g.bot) g.bot.letGo(g, vel);
    else {
      g.piece.holder = null;
      g.piece.body.vel.copy(vel);
      g.piece.body.spin.set(rnd(8), rnd(8), rnd(8));
    }
  }

  tear(hands) {
    for (const h of hands) {
      const g = h.hold;
      if (!g || !g.bot) continue;
      const bot = g.bot;
      const o = hands.find(x => x !== h && x.hold && x.hold.bot === bot);
      if (o) {
        if (hands.indexOf(o) < hands.indexOf(h)) continue;    // each pair once
        const a = g, b = o.hold;
        const limbA = a.region !== 'torso', limbB = b.region !== 'torso';
        if (limbA !== limbB) {
          // body in one hand, a limb in the other: the limb tears off once pulled far enough
          const limb = limbA ? a : b;
          const stretch = limb.hand.pos.distanceTo(bot.rig.root.localToWorld(v1.copy(limb.local)));
          if (stretch > TEAR) this.rip(bot, limb.region, limb.hand);
        } else if (a.hand.pos.distanceTo(b.hand.pos) - a.d0 > SPLIT) {
          this.split(bot, [a.hand, b.hand]);
        }
      } else if (g.region !== 'torso' && g.age > 0.2 && h.vel.length() > YANK) {
        this.rip(bot, g.region, h);
      }
    }
  }

  addPiece(parts, cut, kind) {
    const p = new Piece(this.w.scene, parts, cut, kind);
    const list = this.w.pieces;
    list.push(p);
    if (list.length > MAX_PIECES) {
      const i = list.findIndex(x => !x.holder);
      if (i >= 0) list.splice(i, 1)[0].dispose();
    }
    return p;
  }

  // Tear a body part off a survivor. With a hand, that hand keeps hold of the torn piece.
  rip(bot, region, hand) {
    const cut = bot.cutPoint(region, new THREE.Vector3());
    const parts = bot.gore.rip(region);
    if (!parts) return null;
    const piece = this.addPiece(parts, cut, region);
    if (hand && hand.hold && hand.hold.bot === bot) {
      const g = hand.hold;
      hand.hold = null;
      bot.letGo(g, null);
    }
    bot.lost(region);
    piece.body.vel.copy(bot.body.vel);
    const out = v2.subVectors(piece.body.c, cut).normalize();
    this.w.blood.spray(cut, out, 60, 3, 0.6);
    this.w.blood.spray(cut, out.negate(), 25, 2, 0.8);
    this.w.sfx.rip(cut);
    this.w.stats.limbs++;
    if (hand) {
      this.attach(hand, piece);
      hand.haptic(1, 140);
    }
    return piece;
  }

  // Split a survivor down the middle. Each of the hands given keeps the half nearest to it.
  split(bot, hands) {
    const halves = bot.gore.split();
    const cut = bot.body.centre(new THREE.Vector3());
    const vel = bot.body.vel.clone();
    for (const h of hands) if (h.hold && h.hold.bot === bot) h.hold = null;
    bot.vanish(8 + Math.random() * 6);
    const pieces = halves.map(parts => this.addPiece(parts, cut, 'half'));
    for (const p of pieces) p.body.vel.copy(vel);
    if (hands.length === 2 && pieces.length === 2) {
      const [h1, h2] = hands, [p1, p2] = pieces;
      const swap = p1.body.c.distanceTo(h1.pos) + p2.body.c.distanceTo(h2.pos) > p1.body.c.distanceTo(h2.pos) + p2.body.c.distanceTo(h1.pos);
      this.attach(h1, swap ? p2 : p1);
      this.attach(h2, swap ? p1 : p2);
      h1.haptic(1, 200);
      h2.haptic(1, 200);
    }
    const across = pieces.length === 2 ? v1.subVectors(pieces[1].body.c, pieces[0].body.c).normalize() : v1.set(1, 0, 0);
    this.w.blood.spray(cut, across, 70, 3, 0.7);
    this.w.blood.spray(cut, across.negate(), 70, 3, 0.7);
    this.w.blood.spray(cut, UP, 40, 2.5, 0.8);
    this.w.sfx.split(cut);
    this.w.stats.splits++;
    return pieces;
  }

  punch(h) {
    const sp = h.vel.length();
    if (sp < PUNCH) return;
    const dir = punchDir.copy(h.vel).divideScalar(sp);
    for (const bot of this.w.bots) {
      if (bot.hitT > 0 || bot.state === 'gone' || bot.state === 'held') continue;
      const z = bot.nearest(h.pos);
      if (!z || z.d > 0.08) continue;
      bot.hitT = 0.35;
      if (z.region === 'head' && sp > HEADPOP) {
        const head = this.rip(bot, 'head', null);
        if (head) {
          head.body.vel.copy(h.vel).multiplyScalar(1.1).addScaledVector(UP, 2);
          head.body.spin.set(rnd(12), rnd(12), rnd(12));
        }
      }
      bot.hurt(sp * 9);
      bot.knock(v1.copy(h.vel).multiplyScalar(0.7).addScaledVector(UP, 1.5 + sp * 0.25), v3.crossVectors(UP, dir).multiplyScalar(sp * 0.9));
      this.w.blood.spray(h.pos, dir, Math.round(6 + sp * 3), sp * 0.35, 0.5);
      this.w.sfx.punch(h.pos, sp);
      h.haptic(Math.min(1, 0.35 + sp / 12), 60);
      this.w.stats.punches++;
    }
    for (const p of this.w.pieces) {
      if (p.holder || p.hitT > 0) continue;
      if (p.body.centre(v1).distanceTo(h.pos) > p.radius + 0.06) continue;
      p.hitT = 0.3;
      p.body.vel.copy(h.vel).multiplyScalar(0.9).addScaledVector(UP, 1);
      p.body.spin.set(rnd(10), rnd(10), rnd(10));
      this.w.sfx.punch(h.pos, sp * 0.5);
      h.haptic(0.4, 30);
    }
  }

  // Anything flying fast (a thrown survivor, a torn arm) knocks over the survivors it hits.
  impacts() {
    const fast = [];
    for (const b of this.w.bots) if ((b.state === 'tumble' || b.state === 'dead') && b.body.vel.lengthSq() > 20) fast.push([b.body, b]);
    for (const p of this.w.pieces) if (!p.holder && p.body.vel.lengthSq() > 20) fast.push([p.body, null]);
    for (const [body, self] of fast) {
      for (const bot of this.w.bots) {
        if (bot === self || !bot.upright || bot.hitT > 0) continue;
        const z = bot.nearest(body.c);
        if (!z || z.d > body.radius * 0.8) continue;
        bot.hitT = 0.4;
        bot.hurt(30);
        bot.knock(v1.copy(body.vel).multiplyScalar(0.6).setY(2.5), v2.set(rnd(5), rnd(5), rnd(5)));
        body.vel.multiplyScalar(0.5);
        this.w.blood.spray(body.c, UP, 12, 2, 0.6);
        this.w.sfx.punch(body.c, 6);
      }
    }
  }

  // Desktop: rip a limb off the survivor this hand holds and fling it along `away`.
  ripHeld(h, away) {
    const g = h.hold;
    if (!g || !g.bot) return;
    const bot = g.bot;
    const free = ['armL', 'armR', 'head'].filter(r => bot.gore.attached.has(r) && r !== g.region);
    if (free.length) {
      const p = this.rip(bot, free[Math.floor(Math.random() * free.length)], null);
      if (p) {
        p.body.vel.copy(away).multiplyScalar(4).addScaledVector(UP, 2.5);
        p.body.spin.set(rnd(9), rnd(9), rnd(9));
      }
    } else if (g.region !== 'torso') this.rip(bot, g.region, h);   // its last limb: the body drops, the limb stays in hand
  }

  // Desktop: split the survivor this hand holds; the halves fly apart.
  splitHeld(h) {
    const g = h.hold;
    if (!g || !g.bot) return;
    const pieces = this.split(g.bot, []);
    if (pieces.length !== 2) return;
    const mid = v3.addVectors(pieces[0].body.c, pieces[1].body.c).multiplyScalar(0.5);
    for (const p of pieces) {
      const out = v1.subVectors(p.body.c, mid).setY(0).normalize();
      p.body.vel.copy(out).multiplyScalar(3.5).addScaledVector(UP, 2);
      p.body.spin.copy(v2.crossVectors(UP, out).multiplyScalar(-4));
    }
  }
}
