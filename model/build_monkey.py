"""Build the survivor monkey model and its upper-body rig, then export models/monkey.glb.

Design: the user's survivor sketch (legless, hunched, broad shoulders, long heavy arms,
big fists, mauve fur, faceted low-poly look). Face: eyes set in the fur, a light snout
around the nose and mouth only, light ears. Chest is plain fur.

Rig: root > spine > chest > neck > head (> jaw, eye_L, eye_R),
     chest > shoulder > upperarm > forearm > hand > index1-3 / pinky1-3 / thumb1-3, both sides.

Run with Blender 5.x:
  blender --background --factory-startup --python build_monkey.py -- <out.glb> [preview_dir]

Blender axes: Z is up and the monkey faces -Y. The glTF file is Y-up and faces +Z.
"""
import bpy
import bmesh
import json
import math
import os
import sys
from mathutils import Euler, Matrix, Quaternion, Vector

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.abspath(argv[0]) if argv else os.path.join(HERE, '..', 'models', 'monkey.glb')
PREVIEW = os.path.abspath(argv[1]) if len(argv) > 1 else None

# ---------------------------------------------------------------- scene reset
for ob in list(bpy.data.objects):
    bpy.data.objects.remove(ob, do_unlink=True)
scene = bpy.context.scene
coll = scene.collection


# ---------------------------------------------------------------- materials
def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def make_material(name, hex_color, roughness):
    h = hex_color.lstrip('#')
    rgb = [srgb_to_linear(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4)]
    m = bpy.data.materials.new(name)
    if m.node_tree is None:
        try:
            m.use_nodes = True
        except Exception:
            pass
    nt = m.node_tree
    if nt is not None:
        bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if bsdf is None:
            bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
            out = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'), None) or nt.nodes.new('ShaderNodeOutputMaterial')
            nt.links.new(bsdf.outputs[0], out.inputs[0])
        bsdf.inputs['Base Color'].default_value = (*rgb, 1.0)
        bsdf.inputs['Roughness'].default_value = roughness
        bsdf.inputs['Metallic'].default_value = 0.0
    m.diffuse_color = (*rgb, 1.0)   # used by the preview renders
    m.roughness = roughness
    return m


MAT = {
    'Fur': make_material('Fur', '#6e4a52', 1.0),        # mauve-brown fur from the sketch
    'Light': make_material('Light', '#d8cdc8', 0.9),    # snout, jaw and ears
    'EyeWhite': make_material('EyeWhite', '#f4efe8', 0.35),
    'Pupil': make_material('Pupil', '#141012', 0.25),
    'MouthInside': make_material('MouthInside', '#3a1a20', 0.9),
    'Tongue': make_material('Tongue', '#c26a74', 0.6),
}


# ---------------------------------------------------------------- geometry helpers
def add_ellipsoid(bm, center, radii, rot=(0.0, 0.0, 0.0), seg=40, rings=24):
    ret = bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1.0)
    m = (Matrix.Translation(Vector(center)) @ Euler(rot).to_matrix().to_4x4()
         @ Matrix.Diagonal((radii[0], radii[1], radii[2], 1.0)))
    bmesh.ops.transform(bm, matrix=m, verts=ret['verts'])


def add_limb(bm, p, q, r1, r2, seg=20):
    """Tapered capsule from p (radius r1) to q (radius r2)."""
    p, q = Vector(p), Vector(q)
    d = q - p
    ret = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg,
                                radius1=r1, radius2=r2, depth=d.length)
    rot = d.normalized().to_track_quat('Z', 'Y').to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation((p + q) / 2) @ rot, verts=ret['verts'])
    add_ellipsoid(bm, p, (r1, r1, r1), seg=seg, rings=max(10, seg // 2))
    add_ellipsoid(bm, q, (r2, r2, r2), seg=seg, rings=max(10, seg // 2))


def add_egg(bm, bottom, top, r_bottom, r_top, squash=(1.0, 1.0), seg=40):
    """Smooth tapered body mass from bottom to top, squashed across (x) and front-to-back (y)."""
    p, q = Vector(bottom), Vector(top)
    d = q - p
    tmp = bmesh.new()
    bmesh.ops.create_cone(tmp, cap_ends=True, cap_tris=False, segments=seg,
                          radius1=r_bottom, radius2=r_top, depth=d.length)
    for c, r in (((0, 0, -d.length / 2), r_bottom), ((0, 0, d.length / 2), r_top)):
        ret = bmesh.ops.create_uvsphere(tmp, u_segments=seg, v_segments=seg // 2, radius=r)
        bmesh.ops.translate(tmp, vec=Vector(c), verts=ret['verts'])
    rot = d.normalized().to_track_quat('Z', 'Y').to_matrix().to_4x4()
    m = Matrix.Translation((p + q) / 2) @ rot @ Matrix.Diagonal((squash[0], squash[1], 1.0, 1.0))
    bmesh.ops.transform(tmp, matrix=m, verts=tmp.verts)
    me = bpy.data.meshes.new('_egg')
    tmp.to_mesh(me)
    tmp.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)


def mesh_object(name, bm, material):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    me.materials.append(MAT[material])
    return ob


def bake_modifiers(ob):
    deps = bpy.context.evaluated_depsgraph_get()
    new = bpy.data.meshes.new_from_object(ob.evaluated_get(deps))
    old = ob.data
    ob.modifiers.clear()
    ob.data = new
    new.name = ob.name
    if not new.materials:
        for m in old.materials:
            new.materials.append(m)
    bpy.data.meshes.remove(old)


def fuse_and_reduce(ob, voxel, target_tris, smooth_iterations=8):
    """Fuse overlapping parts into one closed skin, soften the seams, then cut it down to a low-poly mesh."""
    rm = ob.modifiers.new('Remesh', 'REMESH')
    rm.mode = 'VOXEL'
    rm.voxel_size = voxel
    rm.adaptivity = 0.0
    sm = ob.modifiers.new('Smooth', 'SMOOTH')
    sm.factor = 0.7
    sm.iterations = smooth_iterations
    bake_modifiers(ob)
    faces = len(ob.data.polygons)
    dec = ob.modifiers.new('Decimate', 'DECIMATE')
    dec.decimate_type = 'COLLAPSE'
    dec.ratio = min(1.0, target_tris / max(1, 2 * faces))   # voxel remesh gives quads, collapse counts triangles
    dec.use_symmetry = True
    dec.symmetry_axis = 'X'
    bake_modifiers(ob)
    return faces, len(ob.data.polygons)


def lerp(a, b, t):
    return Vector(a).lerp(Vector(b), t)


def mx(p, s):
    """Mirror a point to one side: s = +1 is the monkey's left (+X), s = -1 its right."""
    return (p[0] * s, p[1], p[2])


# ---------------------------------------------------------------- layout (metres)
SHOULDER = (0.28, 0.0, 0.71)
ELBOW = (0.45, -0.07, 0.33)
WRIST = (0.50, -0.16, -0.01)
KNUCKLES = (0.50, -0.285, -0.04)
FINGERS = {   # fat two-part mitten plus thumb, like the big fists in the sketch
    'index': [(0.475, -0.285, -0.04), (0.475, -0.32, -0.046), (0.475, -0.355, -0.052), (0.475, -0.385, -0.058)],
    'pinky': [(0.53, -0.28, -0.04), (0.53, -0.312, -0.046), (0.53, -0.343, -0.052), (0.53, -0.37, -0.058)],
    'thumb': [(0.44, -0.205, -0.05), (0.418, -0.24, -0.058), (0.404, -0.27, -0.064), (0.396, -0.295, -0.067)],
}
FINGER_R = {'index': (0.04, 0.035), 'pinky': (0.037, 0.032), 'thumb': (0.033, 0.029)}
HEAD_C = (0.0, -0.075, 0.985)
EYE = (0.06, -0.19, 1.02)
JAW_PIVOT = (0.0, -0.14, 0.915)

# ---------------------------------------------------------------- body fur: torso, neck, arms, hands
bm = bmesh.new()
add_egg(bm, (0, 0.10, 0.38), (0, -0.01, 0.63), 0.16, 0.235, squash=(1.12, 0.9))   # hunched barrel torso
add_ellipsoid(bm, (0, 0.10, 0.66), (0.21, 0.13, 0.15))                             # back hump
add_limb(bm, (0, -0.01, 0.72), (0, -0.06, 0.85), 0.11, 0.10)                       # neck, tucked under the head
for s in (1, -1):
    add_ellipsoid(bm, mx((0.25, 0.01, 0.72), s), (0.13, 0.12, 0.12))    # shoulder mass
    add_ellipsoid(bm, mx((0.13, 0.04, 0.79), s), (0.12, 0.10, 0.075))   # trapezius
    add_limb(bm, mx(SHOULDER, s), mx(ELBOW, s), 0.092, 0.07)            # upper arm
    mid = tuple(lerp(mx(ELBOW, s), mx(WRIST, s), 0.45))
    add_limb(bm, mx(ELBOW, s), mid, 0.074, 0.098)                       # heavy forearm
    add_limb(bm, mid, mx(WRIST, s), 0.098, 0.07)
    add_ellipsoid(bm, mx((0.50, -0.225, -0.03), s), (0.092, 0.09, 0.058))    # palm
    add_ellipsoid(bm, mx((0.50, -0.29, -0.035), s), (0.088, 0.045, 0.052))   # knuckle ridge
    for f, pts in FINGERS.items():
        r1, r2 = FINGER_R[f]
        for i in range(3):
            add_limb(bm, mx(pts[i], s), mx(pts[i + 1], s), r1 + (r2 - r1) * i / 2, r1 + (r2 - r1) * (i + 1) / 2, seg=20)
body = mesh_object('Body_Fur', bm, 'Fur')
body_faces = fuse_and_reduce(body, 0.009, 3200, smooth_iterations=6)

# ---------------------------------------------------------------- head fur (its own mesh so the game can hide it in first person)
bm = bmesh.new()
add_ellipsoid(bm, HEAD_C, (0.155, 0.15, 0.155))
add_ellipsoid(bm, (0, -0.085, 1.075), (0.105, 0.10, 0.075))         # soft crown
for s in (1, -1):
    add_ellipsoid(bm, mx((0.075, -0.15, 0.935), s), (0.065, 0.06, 0.055))   # cheeks framing the snout
head_fur = mesh_object('Head_Fur', bm, 'Fur')
head_faces = fuse_and_reduce(head_fur, 0.007, 900, smooth_iterations=6)


# ---------------------------------------------------------------- face parts (simple low-poly shapes)
def part(name, material, shapes, seg=16, rings=10):
    bm = bmesh.new()
    for center, radii, rot in shapes:
        add_ellipsoid(bm, center, radii, rot, seg, rings)
    return mesh_object(name, bm, material)


snout = part('Head_Snout', 'Light', [((0, -0.205, 0.93), (0.075, 0.05, 0.045), (0, 0, 0))])
jaw = part('Head_Jaw', 'Light', [((0, -0.19, 0.882), (0.064, 0.05, 0.03), (0, 0, 0))])
ears = part('Head_Ears', 'Light', [
    (mx((0.158, -0.07, 0.99), s), (0.022, 0.046, 0.055), (0, 0, -s * 0.35)) for s in (1, -1)])
mouth = part('Head_Mouth', 'MouthInside', [
    ((0, -0.195, 0.903), (0.055, 0.042, 0.022), (0, 0, 0)),
    ((0.017, -0.252, 0.94), (0.009, 0.006, 0.007), (0, 0, 0)),      # nostrils
    ((-0.017, -0.252, 0.94), (0.009, 0.006, 0.007), (0, 0, 0))])
tongue = part('Head_Tongue', 'Tongue', [((0, -0.2, 0.893), (0.036, 0.036, 0.011), (0, 0, 0))])
eye_l = part('Head_EyeL', 'EyeWhite', [(mx(EYE, 1), (0.034, 0.034, 0.034), (0, 0, 0))], 20, 14)
eye_r = part('Head_EyeR', 'EyeWhite', [(mx(EYE, -1), (0.034, 0.034, 0.034), (0, 0, 0))], 20, 14)
pupil_l = part('Head_PupilL', 'Pupil', [((0.06, -0.218, 1.02), (0.019, 0.009, 0.02), (0, 0, 0))], 16, 10)
pupil_r = part('Head_PupilR', 'Pupil', [((-0.06, -0.218, 1.02), (0.019, 0.009, 0.02), (0, 0, 0))], 16, 10)

# ---------------------------------------------------------------- armature
arm_data = bpy.data.armatures.new('Rig')
arm = bpy.data.objects.new('Rig', arm_data)
coll.objects.link(arm)
bpy.context.view_layer.objects.active = arm
arm.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')

BONES = []   # (name, head, tail, parent, connected)
BONES += [
    ('root', (0, 0.10, 0.30), (0, 0.07, 0.44), None, False),
    ('spine', (0, 0.07, 0.44), (0, 0.03, 0.58), 'root', True),
    ('chest', (0, 0.03, 0.58), (0, -0.01, 0.72), 'spine', True),
    ('neck', (0, -0.01, 0.72), (0, -0.06, 0.86), 'chest', True),
    ('head', (0, -0.06, 0.86), (0, -0.07, 1.14), 'neck', True),
    ('jaw', JAW_PIVOT, (0, -0.245, 0.87), 'head', False),
    ('eye_L', mx(EYE, 1), (0.06, -0.25, 1.02), 'head', False),
    ('eye_R', mx(EYE, -1), (-0.06, -0.25, 1.02), 'head', False),
]
for side, s in (('L', 1), ('R', -1)):
    BONES += [
        (f'shoulder_{side}', mx((0.05, 0.02, 0.72), s), mx(SHOULDER, s), 'chest', False),
        (f'upperarm_{side}', mx(SHOULDER, s), mx(ELBOW, s), f'shoulder_{side}', True),
        (f'forearm_{side}', mx(ELBOW, s), mx(WRIST, s), f'upperarm_{side}', True),
        (f'hand_{side}', mx(WRIST, s), mx(KNUCKLES, s), f'forearm_{side}', True),
    ]
    for f, pts in FINGERS.items():
        for i in range(3):
            parent = f'hand_{side}' if i == 0 else f'{f}{i}_{side}'
            BONES.append((f'{f}{i + 1}_{side}', mx(pts[i], s), mx(pts[i + 1], s), parent, i > 0))

for name, head, tail, parent, connected in BONES:
    eb = arm_data.edit_bones.new(name)
    eb.head = head
    eb.tail = tail
    eb.roll = 0.0
    if parent:
        eb.parent = arm_data.edit_bones[parent]
        eb.use_connect = connected
bpy.ops.object.mode_set(mode='OBJECT')

# face bones only move the face parts; keep them out of the automatic body weights
FACE_BONES = ('jaw', 'eye_L', 'eye_R')
for n in FACE_BONES:
    arm_data.bones[n].use_deform = False

# ---------------------------------------------------------------- skinning
bpy.ops.object.select_all(action='DESELECT')
body.select_set(True)
arm.select_set(True)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.parent_set(type='ARMATURE_AUTO')
for n in FACE_BONES:
    arm_data.bones[n].use_deform = True


def bind_rigid(ob, bone):
    vg = ob.vertex_groups.new(name=bone)
    vg.add(list(range(len(ob.data.vertices))), 1.0, 'REPLACE')
    mod = ob.modifiers.new('Armature', 'ARMATURE')
    mod.object = arm
    ob.parent = arm


for ob, bone in ((head_fur, 'head'), (snout, 'head'), (ears, 'head'), (mouth, 'head'),
                 (jaw, 'jaw'), (tongue, 'jaw'),
                 (eye_l, 'eye_L'), (pupil_l, 'eye_L'), (eye_r, 'eye_R'), (pupil_r, 'eye_R')):
    bind_rigid(ob, bone)

# check that every body vertex got weights
unweighted = 0
for v in body.data.vertices:
    if sum(g.weight for g in v.groups) < 1e-4:
        unweighted += 1

ALL_MESHES = [body, head_fur, snout, jaw, ears, mouth, tongue, eye_l, eye_r, pupil_l, pupil_r]


def set_smooth(on):
    for ob in ALL_MESHES:
        me = ob.data
        me.polygons.foreach_set('use_smooth', [on] * len(me.polygons))
        me.update()


# ---------------------------------------------------------------- preview renders (faceted, like the sketch)
def render_sheet(views, path, center=Vector((0, -0.05, 0.5)), size=(480, 560), scale=1.6):
    import numpy as np
    scene.render.engine = 'BLENDER_WORKBENCH'
    sh = scene.display.shading
    sh.light = 'STUDIO'
    sh.color_type = 'MATERIAL'
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    if scene.world is None:
        scene.world = bpy.data.worlds.new('World')
    scene.world.color = (0.2, 0.19, 0.22)
    cam = scene.camera
    if cam is None:
        cd = bpy.data.cameras.new('Cam')
        cd.type = 'ORTHO'
        cam = bpy.data.objects.new('Cam', cd)
        coll.objects.link(cam)
        scene.camera = cam
    cam.data.ortho_scale = scale
    tiles = []
    for i, (deg, elev) in enumerate(views):
        a = math.radians(deg)
        eye = center + Vector((math.sin(a) * 3, -math.cos(a) * 3, elev))
        cam.location = eye
        cam.rotation_euler = (center - eye).to_track_quat('-Z', 'Y').to_euler()
        tmp = os.path.join(PREVIEW, f'_tile{i}.png')
        scene.render.filepath = tmp
        bpy.ops.render.render(write_still=True)
        im = bpy.data.images.load(tmp)
        w, h = im.size
        px = np.empty(w * h * 4, dtype=np.float32)
        im.pixels.foreach_get(px)
        tiles.append(px.reshape(h, w, 4))
        bpy.data.images.remove(im)
        os.remove(tmp)
    sheet = np.concatenate(tiles, axis=1)
    hh, ww = sheet.shape[:2]
    out = bpy.data.images.new('sheet', ww, hh)
    out.pixels.foreach_set(sheet.ravel())
    out.filepath_raw = path
    out.file_format = 'PNG'
    out.save()
    bpy.data.images.remove(out)


def pose(name, axis, deg):
    pb = arm.pose.bones[name]
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = Quaternion(axis, math.radians(deg))


if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    set_smooth(False)
    render_sheet([(0, 0.5), (35, 0.5), (90, 0.4), (180, 0.5), (0, 3.0)], os.path.join(PREVIEW, 'turnaround.png'))
    render_sheet([(0, 0.2), (30, 0.2)], os.path.join(PREVIEW, 'face.png'),
                 center=Vector((0, -0.12, 0.97)), size=(520, 520), scale=0.5)
    # rig test: left arm raised, right fist, jaw open, head turned
    pose('upperarm_L', (1, 0, 0), 70)
    pose('forearm_L', (1, 0, 0), 45)
    for f in ('index', 'pinky'):
        for i in (1, 2, 3):
            pose(f'{f}{i}_R', (1, 0, 0), 70)
    for i in (1, 2, 3):
        pose(f'thumb{i}_R', (1, 0, 0), 35)
    pose('jaw', (1, 0, 0), 22)
    pose('head', (0, 1, 0), 25)
    bpy.context.view_layer.update()
    render_sheet([(0, 0.5), (35, 0.5), (300, 0.3)], os.path.join(PREVIEW, 'rig_test.png'))
    for pb in arm.pose.bones:
        pb.rotation_quaternion = Quaternion()
    bpy.context.view_layer.update()

# ---------------------------------------------------------------- export
set_smooth(True)   # the game picks faceted or smooth shading at runtime
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.object.select_all(action='DESELECT')
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', use_selection=False,
    export_animations=False, export_skins=True, export_yup=True, export_apply=False,
    export_cameras=False, export_lights=False, export_texcoords=False, export_normals=True)

sys.path.insert(0, HERE)
from glb_to_js import write_js   # noqa: E402  (the viewer's copy of the model)
write_js(OUT)

report = {
    'out': OUT,
    'bytes': os.path.getsize(OUT),
    'body_faces': body_faces, 'head_faces': head_faces,
    'unweighted_body_verts': unweighted, 'body_verts': len(body.data.vertices),
    'bones': [b.name for b in arm_data.bones],
    'groups_on_body': sorted(g.name for g in body.vertex_groups),
}
print('MONKEY_REPORT ' + json.dumps(report))
