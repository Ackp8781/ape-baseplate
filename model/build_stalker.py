"""Build the Stalker monster and its rig, then export models/stalker.glb.

Design: the user's "The Stalker" sheet. A big hunched creature on all fours: a large lumpy head
hanging low in front of the shoulders, two glowing eyes and no mouth, a high back hump, very
long heavy arms with club-like forearms and big long-fingered hands planted on the ground, and
short bent hind legs. Dark maroon skin, faceted low-poly look.

Rig: root > spine > chest > neck > head (> eye_L, eye_R),
     chest > shoulder > upperarm > forearm > hand > index1-2 / middle1-2 / pinky1-2 / thumb1-2,
     root > thigh > shin > foot, both sides.

Run with Blender 5.x:
  blender --background --factory-startup --python build_stalker.py -- <out.glb> [preview_dir]

Blender axes: Z is up and the Stalker faces -Y. The glTF file is Y-up and faces +Z.
"""
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from blendkit import (add_egg, add_ellipsoid, add_limb, bind_rigid, fuse_and_reduce,  # noqa: E402
                      make_material, mesh_object, mx, render_sheet, set_smooth)
from glb_to_js import write_js  # noqa: E402

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = os.path.abspath(argv[0]) if argv else os.path.join(HERE, '..', 'models', 'stalker.glb')
PREVIEW = os.path.abspath(argv[1]) if len(argv) > 1 else None

SCALE = 1.15   # the layout below is drawn at 1.0; the Stalker stands about 2.2 m to the top of its hump

for ob in list(bpy.data.objects):
    bpy.data.objects.remove(ob, do_unlink=True)
scene = bpy.context.scene
coll = scene.collection

MAT = {
    'Skin': make_material('Skin', '#563341', 1.0),            # dark maroon from the sheet
    'Glow': make_material('Glow', '#fff3ec', 0.4, emission=4.0),   # the eyes: the only thing you see in the dark
}


def lerp(a, b, t):
    return tuple(Vector(a).lerp(Vector(b), t))


# ---------------------------------------------------------------- layout (metres, before SCALE)
HIPS = (0.0, 0.48, 0.82)
SHOULDER = (0.44, -0.04, 1.52)
ELBOW = (0.62, -0.34, 0.95)
WRIST = (0.66, -0.66, 0.26)
KNUCKLES = (0.68, -0.90, 0.09)
FINGERS = {   # huge hands: long thick fingers spread on the ground, two joints each
    'index': [(0.56, -0.92, 0.085), (0.53, -1.06, 0.055), (0.51, -1.19, 0.04)],
    'middle': [(0.68, -0.94, 0.085), (0.68, -1.09, 0.055), (0.68, -1.23, 0.04)],
    'pinky': [(0.80, -0.91, 0.085), (0.83, -1.04, 0.055), (0.85, -1.15, 0.04)],
    'thumb': [(0.53, -0.76, 0.12), (0.46, -0.85, 0.08), (0.42, -0.94, 0.05)],
}
FINGER_R = {'index': (0.062, 0.052), 'middle': (0.064, 0.054), 'pinky': (0.056, 0.048), 'thumb': (0.062, 0.052)}
HIP_JOINT = (0.22, 0.50, 0.78)
KNEE = (0.36, 0.26, 0.42)
ANKLE = (0.33, 0.56, 0.13)
TOE = (0.33, 0.32, 0.04)
HEAD_C = (0.0, -0.52, 1.38)
EYE = (0.115, -0.755, 1.37)

# ---------------------------------------------------------------- body: torso, neck, arms, hands, legs
bm = bmesh.new()
add_egg(bm, (0, 0.45, 0.80), (0, 0.0, 1.45), 0.21, 0.36, squash=(1.15, 0.9))   # hunched trunk
add_ellipsoid(bm, (0, 0.10, 1.66), (0.47, 0.37, 0.30))                         # huge back hump
add_ellipsoid(bm, (0, -0.02, 1.58), (0.45, 0.30, 0.26))                        # hump rolling into the shoulders
add_ellipsoid(bm, (0, -0.12, 1.34), (0.36, 0.27, 0.28))                        # deep chest
add_ellipsoid(bm, (0, 0.50, 0.82), (0.30, 0.22, 0.20))                         # haunches
add_limb(bm, (0, -0.06, 1.54), (0, -0.38, 1.44), 0.17, 0.16)                   # thick neck into the head
for s in (1, -1):
    add_ellipsoid(bm, mx((0.40, -0.04, 1.54), s), (0.22, 0.22, 0.21))         # shoulder
    add_limb(bm, mx(SHOULDER, s), mx(ELBOW, s), 0.15, 0.11)                    # upper arm
    mid = lerp(mx(ELBOW, s), mx(WRIST, s), 0.6)
    add_limb(bm, mx(ELBOW, s), mid, 0.12, 0.215)                               # forearm swells like a club
    add_limb(bm, mid, mx(WRIST, s), 0.215, 0.16)
    add_ellipsoid(bm, lerp(mx(WRIST, s), mx(KNUCKLES, s), 0.5), (0.19, 0.19, 0.085), (0.6, 0, 0))   # big palm
    add_ellipsoid(bm, mx((0.68, -0.90, 0.09), s), (0.19, 0.075, 0.075))       # knuckles
    for f, pts in FINGERS.items():
        r1, r2 = FINGER_R[f]
        add_limb(bm, mx(pts[0], s), mx(pts[1], s), r1, (r1 + r2) / 2, seg=16)
        add_limb(bm, mx(pts[1], s), mx(pts[2], s), (r1 + r2) / 2, r2, seg=16)
    add_limb(bm, mx(HIP_JOINT, s), mx(KNEE, s), 0.17, 0.12)                    # short thick thigh
    add_limb(bm, mx(KNEE, s), mx(ANKLE, s), 0.11, 0.085)                       # shin
    add_limb(bm, mx(ANKLE, s), mx(TOE, s), 0.085, 0.075)                       # foot
    add_ellipsoid(bm, mx((0.33, 0.44, 0.065), s), (0.11, 0.19, 0.065))        # sole
body = mesh_object(coll, 'Body_Skin', bm, MAT['Skin'])
body_faces = fuse_and_reduce(body, 0.016, 3400, smooth_iterations=6)

# ---------------------------------------------------------------- head (its own mesh so the game can hide it in first person)
bm = bmesh.new()
add_ellipsoid(bm, HEAD_C, (0.31, 0.27, 0.29))
add_ellipsoid(bm, (0, -0.47, 1.58), (0.23, 0.21, 0.15))     # lumpy crown
for s in (1, -1):
    add_ellipsoid(bm, mx((0.17, -0.47, 1.50), s), (0.15, 0.15, 0.13))   # bumps at the temples
    add_ellipsoid(bm, mx((0.20, -0.52, 1.28), s), (0.13, 0.14, 0.12))   # heavy cheeks
add_ellipsoid(bm, (0, -0.38, 1.48), (0.22, 0.19, 0.17))     # back of the skull into the neck
add_ellipsoid(bm, (0, -0.62, 1.22), (0.22, 0.16, 0.13))     # heavy lower face, no mouth
head = mesh_object(coll, 'Head_Skin', bm, MAT['Skin'])
head_faces = fuse_and_reduce(head, 0.012, 1100, smooth_iterations=5)


def part(name, material, shapes, seg=20, rings=12):
    bm = bmesh.new()
    for center, radii, rot in shapes:
        add_ellipsoid(bm, center, radii, rot, seg, rings)
    return mesh_object(coll, name, bm, material)


# tall glowing ovals, tops leaning out
eye_l = part('Head_EyeL', MAT['Glow'], [(mx(EYE, 1), (0.052, 0.03, 0.082), (0, 0.2, 0))])
eye_r = part('Head_EyeR', MAT['Glow'], [(mx(EYE, -1), (0.052, 0.03, 0.082), (0, -0.2, 0))])

MESHES = [body, head, eye_l, eye_r]
for ob in MESHES:
    ob.data.transform(Matrix.Scale(SCALE, 4))
    ob.data.update()


def S(p):
    return tuple(c * SCALE for c in p)


# ---------------------------------------------------------------- armature
arm_data = bpy.data.armatures.new('Rig')
arm = bpy.data.objects.new('Rig', arm_data)
coll.objects.link(arm)
bpy.context.view_layer.objects.active = arm
arm.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')

BONES = [   # (name, head, tail, parent, connected)
    ('root', HIPS, (0, 0.32, 1.06), None, False),
    ('spine', (0, 0.32, 1.06), (0, 0.14, 1.34), 'root', True),
    ('chest', (0, 0.14, 1.34), (0, -0.04, 1.56), 'spine', True),
    ('neck', (0, -0.04, 1.56), (0, -0.36, 1.46), 'chest', True),
    ('head', (0, -0.36, 1.46), (0, -0.78, 1.38), 'neck', True),
    ('eye_L', mx(EYE, 1), (EYE[0], -0.84, EYE[2]), 'head', False),
    ('eye_R', mx(EYE, -1), (-EYE[0], -0.84, EYE[2]), 'head', False),
]
for side, s in (('L', 1), ('R', -1)):
    BONES += [
        (f'shoulder_{side}', mx((0.08, -0.02, 1.56), s), mx(SHOULDER, s), 'chest', False),
        (f'upperarm_{side}', mx(SHOULDER, s), mx(ELBOW, s), f'shoulder_{side}', True),
        (f'forearm_{side}', mx(ELBOW, s), mx(WRIST, s), f'upperarm_{side}', True),
        (f'hand_{side}', mx(WRIST, s), mx(KNUCKLES, s), f'forearm_{side}', True),
        (f'thigh_{side}', mx(HIP_JOINT, s), mx(KNEE, s), 'root', False),
        (f'shin_{side}', mx(KNEE, s), mx(ANKLE, s), f'thigh_{side}', True),
        (f'foot_{side}', mx(ANKLE, s), mx(TOE, s), f'shin_{side}', True),
    ]
    for f, pts in FINGERS.items():
        BONES.append((f'{f}1_{side}', mx(pts[0], s), mx(pts[1], s), f'hand_{side}', False))
        BONES.append((f'{f}2_{side}', mx(pts[1], s), mx(pts[2], s), f'{f}1_{side}', True))

for name, h, t, parent, connected in BONES:
    eb = arm_data.edit_bones.new(name)
    eb.head = S(h)
    eb.tail = S(t)
    eb.roll = 0.0
    if parent:
        eb.parent = arm_data.edit_bones[parent]
        eb.use_connect = connected
bpy.ops.object.mode_set(mode='OBJECT')

FACE_BONES = ('eye_L', 'eye_R')   # these only move the eyes; keep them out of the body weights
for n in FACE_BONES:
    arm_data.bones[n].use_deform = False
bpy.ops.object.select_all(action='DESELECT')
body.select_set(True)
arm.select_set(True)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.parent_set(type='ARMATURE_AUTO')
for n in FACE_BONES:
    arm_data.bones[n].use_deform = True
for ob, bone in ((head, 'head'), (eye_l, 'eye_L'), (eye_r, 'eye_R')):
    bind_rigid(ob, bone, arm)

unweighted = sum(1 for v in body.data.vertices if sum(g.weight for g in v.groups) < 1e-4)


# ---------------------------------------------------------------- preview renders (faceted, like the sheet)
def pose(name, axis, deg):
    pb = arm.pose.bones[name]
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = Quaternion(axis, math.radians(deg))


if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    set_smooth(MESHES, False)
    c = Vector(S((0, -0.25, 0.9)))
    render_sheet(scene, coll, [(0, 0.6), (35, 0.8), (90, 0.4), (180, 0.6)], os.path.join(PREVIEW, 'stalker_turnaround.png'),
                 center=c, size=(460, 520), scale=2.7 * SCALE, world=(0.16, 0.14, 0.17))
    render_sheet(scene, coll, [(0, 0.1), (25, 0.2)], os.path.join(PREVIEW, 'stalker_head.png'),
                 center=Vector(S((0, -0.55, 1.4))), size=(460, 460), scale=0.8 * SCALE, world=(0.16, 0.14, 0.17))
    pose('upperarm_L', (1, 0, 0), 75)
    pose('forearm_L', (1, 0, 0), 40)
    for f in ('index', 'middle', 'pinky'):
        pose(f'{f}1_R', (1, 0, 0), 60)
        pose(f'{f}2_R', (1, 0, 0), 70)
    pose('thumb1_R', (1, 0, 0), 30)
    pose('head', (0, 0, 1), 25)
    pose('thigh_R', (1, 0, 0), -30)
    bpy.context.view_layer.update()
    render_sheet(scene, coll, [(0, 0.6), (35, 0.8), (300, 0.5)], os.path.join(PREVIEW, 'stalker_rig_test.png'),
                 center=c, size=(460, 520), scale=2.7 * SCALE, world=(0.16, 0.14, 0.17))
    for pb in arm.pose.bones:
        pb.rotation_quaternion = Quaternion()
    bpy.context.view_layer.update()

# ---------------------------------------------------------------- export
set_smooth(MESHES, True)   # the game picks faceted or smooth shading at runtime
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.object.select_all(action='DESELECT')
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', use_selection=False,
    export_animations=False, export_skins=True, export_yup=True, export_apply=False,
    export_cameras=False, export_lights=False, export_texcoords=False, export_normals=True)
write_js(OUT)   # the viewer's copy of the model

print('STALKER_REPORT ' + json.dumps({
    'out': OUT, 'bytes': os.path.getsize(OUT),
    'body_faces': body_faces, 'head_faces': head_faces,
    'unweighted_body_verts': unweighted, 'body_verts': len(body.data.vertices),
    'bones': [b.name for b in arm_data.bones],
    'groups_on_body': sorted(g.name for g in body.vertex_groups),
}))
