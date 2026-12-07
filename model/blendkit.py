"""Shared Blender helpers for the character build scripts (build_stalker.py).

Shapes are built from simple primitives, fused into one closed skin with a voxel remesh,
softened, then decimated to a faceted low-poly mesh like the concept sheets.
"""
import math
import os

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def make_material(name, hex_color, roughness, emission=0.0):
    """Principled material. With emission > 0 the colour also glows (exported as glTF emissive)."""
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
        if emission > 0:
            bsdf.inputs['Emission Color'].default_value = (*rgb, 1.0)
            bsdf.inputs['Emission Strength'].default_value = emission
    m.diffuse_color = (*rgb, 1.0)   # used by the preview renders
    m.roughness = roughness
    return m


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
    """Smooth tapered mass from bottom to top, squashed across (x) and front-to-back (y)."""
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


def mesh_object(coll, name, bm, material):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    me.materials.append(material)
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


def mx(p, s):
    """Mirror a point to one side: s = +1 is the character's left (+X), s = -1 its right."""
    return (p[0] * s, p[1], p[2])


def bind_rigid(ob, bone, arm):
    """Weight a whole mesh to one bone, so it moves rigidly with it."""
    vg = ob.vertex_groups.new(name=bone)
    vg.add(list(range(len(ob.data.vertices))), 1.0, 'REPLACE')
    mod = ob.modifiers.new('Armature', 'ARMATURE')
    mod.object = arm
    ob.parent = arm


def set_smooth(meshes, on):
    for ob in meshes:
        me = ob.data
        me.polygons.foreach_set('use_smooth', [on] * len(me.polygons))
        me.update()


def render_sheet(scene, coll, views, path, center, size=(480, 560), scale=1.6, world=(0.2, 0.19, 0.22)):
    """Workbench renders from several angles, stitched side by side into one PNG.
    views: (degrees around the model, camera height above center)."""
    import numpy as np
    scene.render.engine = 'BLENDER_WORKBENCH'
    sh = scene.display.shading
    sh.light = 'STUDIO'
    sh.color_type = 'MATERIAL'
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    if scene.world is None:
        scene.world = bpy.data.worlds.new('World')
    scene.world.color = world
    cam = scene.camera
    if cam is None:
        cd = bpy.data.cameras.new('Cam')
        cd.type = 'ORTHO'
        cam = bpy.data.objects.new('Cam', cd)
        coll.objects.link(cam)
        scene.camera = cam
    cam.data.ortho_scale = scale
    cam.data.clip_end = 100
    tiles = []
    folder = os.path.dirname(path)
    for i, (deg, elev) in enumerate(views):
        a = math.radians(deg)
        eye = center + Vector((math.sin(a) * 6, -math.cos(a) * 6, elev))
        cam.location = eye
        cam.rotation_euler = (center - eye).to_track_quat('-Z', 'Y').to_euler()
        tmp = os.path.join(folder, f'_tile{i}.png')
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
