// sfx.js: little synthesized sound effects (no audio files): punches, rips, splits and screams.
// Each one plays from where it happens; the listener follows the camera.
// Browsers only allow sound after a click or key press: call startAudio() from one.
let ctx = null, out = null, noise = null;

export function startAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  try { ctx = new AudioContext(); } catch (e) { return; }
  out = ctx.createGain();
  out.gain.value = 0.9;
  out.connect(ctx.destination);
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

// keep the listener on the camera: m is the camera's matrixWorld
export function listen(m) {
  if (!ctx) return;
  const L = ctx.listener, e = m.elements;
  const fx = -e[8], fy = -e[9], fz = -e[10], ux = e[4], uy = e[5], uz = e[6];
  if (L.positionX) {
    L.positionX.value = e[12]; L.positionY.value = e[13]; L.positionZ.value = e[14];
    L.forwardX.value = fx; L.forwardY.value = fy; L.forwardZ.value = fz;
    L.upX.value = ux; L.upY.value = uy; L.upZ.value = uz;
  } else {
    L.setPosition(e[12], e[13], e[14]);
    L.setOrientation(fx, fy, fz, ux, uy, uz);
  }
}

function at(pos) {
  const p = ctx.createPanner();
  p.panningModel = 'equalpower';
  p.distanceModel = 'inverse';
  p.refDistance = 1.5;
  p.rolloffFactor = 1.2;
  if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; }
  else p.setPosition(pos.x, pos.y, pos.z);
  p.connect(out);
  return p;
}

function burst(dest, t, dur, type, freq, q, gain) {
  const n = ctx.createBufferSource();
  n.buffer = noise;
  n.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  n.connect(f).connect(g).connect(dest);
  n.start(t, Math.random() * 0.5);
  n.stop(t + dur + 0.02);
  return { f, g };
}

function thump(dest, t, from, to, dur, gain) {
  const o = ctx.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(dest);
  o.start(t);
  o.stop(t + dur + 0.02);
}

// wet tearing: noise through a sweeping band, crackling on and off
function tear(dest, t, dur, gain) {
  const { f, g } = burst(dest, t, dur, 'bandpass', 350, 2.5, gain);
  f.frequency.exponentialRampToValueAtTime(2400, t + dur);
  for (let i = 0; i < dur / 0.014; i++) g.gain.setValueAtTime(gain * (0.15 + Math.random()) * (1 - i * 0.014 / dur), t + i * 0.014);
}

export const sfx = {
  punch(pos, speed) {
    if (!ctx) return;
    const t = ctx.currentTime, d = at(pos), k = Math.min(1, speed / 10);
    thump(d, t, 150, 45, 0.18, 0.45 + 0.5 * k);
    burst(d, t, 0.08, 'lowpass', 1600 + 1800 * k, 0.7, 0.3 + 0.3 * k);
  },
  rip(pos) {
    if (!ctx) return;
    const t = ctx.currentTime, d = at(pos);
    tear(d, t, 0.38, 0.7);
    thump(d, t + 0.02, 90, 40, 0.25, 0.4);
  },
  split(pos) {
    if (!ctx) return;
    const t = ctx.currentTime, d = at(pos);
    tear(d, t, 0.55, 0.85);
    tear(d, t + 0.08, 0.4, 0.5);
    thump(d, t, 110, 35, 0.4, 0.7);
  },
  // a short, high, frightened cry; pitch around 1
  scream(pos, pitch) {
    if (!ctx) return;
    const t = ctx.currentTime, d = at(pos), dur = 0.35 + Math.random() * 0.25;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(620 * pitch, t);
    o.frequency.exponentialRampToValueAtTime(980 * pitch, t + dur * 0.3);
    o.frequency.exponentialRampToValueAtTime(700 * pitch, t + dur);
    const vib = ctx.createOscillator(), vg = ctx.createGain();
    vib.frequency.value = 16;
    vg.gain.value = 35 * pitch;
    vib.connect(vg).connect(o.frequency);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 2600;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f).connect(g).connect(d);
    o.start(t); vib.start(t);
    o.stop(t + dur + 0.02); vib.stop(t + dur + 0.02);
  },
};
