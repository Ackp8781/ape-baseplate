# Ape Baseplate VR

A WebXR gorilla arm-swing movement prototype built with Three.js.

Open the GitHub Pages link in the Meta Quest Browser and press ENTER VR.

## The player model

- `models/monkey.glb`: the survivor monkey from the creator's sketch, rigged with 34 bones
  (spine, neck, head, jaw, eyes, arms and three-joint fingers).
- `rig.js`: loads the model and poses it: eyes on the camera, arm IK to the controllers,
  finger curl from the buttons, jaw from the mic, blinking and glancing. The game and the viewer share it.
- `viewer.html`: a turntable viewer with poses, sliders and a bone view.
- `model/build_monkey.py`: rebuilds the model in Blender 5.x. It also writes `models/monkey-glb.js`,
  the copy the viewer loads.

```
blender --background --factory-startup --python model/build_monkey.py -- models/monkey.glb
```
