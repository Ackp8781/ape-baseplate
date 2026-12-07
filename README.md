# Ape Baseplate VR

A WebXR gorilla arm-swing movement prototype built with Three.js.

Open the GitHub Pages link in the Meta Quest Browser and press ENTER VR.

## Two ways to play

Pick a character on the start card, or open the page with `?as=survivor` or `?as=stalker`.
The game remembers your last pick.

- **Survivor**: the monkey on the daytime baseplate. Push your hands against the ground and sweep
  them back to move.
- **Stalker**: the monster, in a foggy purple forest with ruins and six survivor bots that wander
  and run from you. Your arms reach twice as far as your real ones. Squeeze grip next to a survivor
  to grab it and let go to throw it. Yank an arm or the head hard to rip it off. Hold the body in
  one hand and pull a limb away with the other, or pull two limbs apart, to split a survivor in
  half. Swing a fist into one to punch it. Survivors bleed, tumble, get back up and flee.

The start card lists the desktop controls for each character. Add `?debug` to the address to get
`window.game` in the browser console for testing.

## The models

- `models/monkey.glb`: the survivor monkey from the creator's sketch, rigged with 34 bones
  (spine, neck, head, jaw, eyes, arms and three-joint fingers).
- `models/stalker.glb`: the Stalker from the creator's concept sheet, rigged with 37 bones
  (spine, neck, head, glowing eyes, arms, two-joint fingers and legs).
- `rig.js`: loads the models and poses them: eyes on the camera, arm IK to the controllers,
  finger curl from the buttons, jaw or eye glow from the mic, blinking and glancing, and for the
  Stalker, legs that step to keep its feet planted. The game, the bots and the viewer share it.
- `viewer.html`: a turntable viewer for both characters with poses, sliders and a bone view.
  `viewer.html?as=stalker` opens the Stalker.
- `model/build_monkey.py` and `model/build_stalker.py`: rebuild the models in Blender 5.x.
  Each also writes the `models/*-glb.js` copy the viewer loads. `model/blendkit.py` holds the
  Stalker build's shared Blender helpers.

```
blender --background --factory-startup --python model/build_monkey.py -- models/monkey.glb
blender --background --factory-startup --python model/build_stalker.py -- models/stalker.glb
```

## The game code

- `index.html`: the start card, player movement, VR controllers, desktop controls and the mirror.
- `world.js`: the Stalker's night forest, ruins and their colliders.
- `bots.js`: the survivor bots: wander, flee, tumble, get up, bleed and die.
- `monster.js`: the Stalker's hands: grab, throw, punch, rip off limbs and split survivors.
- `gore.js`: cuts a survivor's mesh into pieces with red cut faces, plus blood drops and stains.
- `physics.js`: the small rigid-body simulation for thrown survivors and torn-off pieces.
- `sfx.js`: synthesized 3D sound effects.
