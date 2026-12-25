"""Headless Blender 4.0.2 hybrid assembler for seasonal-trees-kit (#88).

Showcases a clean 4-archetype orchard kit built from the sculpted Meshy gnarled hardwood trunk:
  1. Spring Cherry Blossom tree (pink sakura petal cloud clusters)
  2. Lush Summer Green tree (deep jade/emerald layered foliage clusters)
  3. Autumn Crimson-Amber Maple tree (scarlet/ochre foliage clusters)
  4. NW Weeping Willow tree (graceful drooping green frond curtain around arching trunk)
Plus sculpted toggleable SeasonalTreesKit_SnowCore winter snow-laden boughs across all 4 crowns!
"""

import argparse
import math
import os
import struct
import sys
import zlib

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector


def parse_args():
    raw = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--trunk-fbx", required=True)
    p.add_argument("--trunk-tex-dir", required=True)
    p.add_argument("--out-blend", required=True)
    p.add_argument("--out-glb", required=True)
    p.add_argument("--qa-dir", required=True)
    p.add_argument("--samples", type=int, default=14)
    return p.parse_args(raw)


def ensure_col(n):
    c = bpy.data.collections.get(n) or bpy.data.collections.new(n)
    if c.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(c)
    return c


def link_only(o, col):
    for c in list(o.users_collection): c.objects.unlink(o)
    col.objects.link(o)


def stats(o):
    return {"polys": len(o.data.polygons), "est_tris": sum(max(1, len(p.vertices) - 2) for p in o.data.polygons)}


def height_normal(h, s=2.2):
    dx = np.roll(h, -1, 1) - np.roll(h, 1, 1); dy = np.roll(h, -1, 0) - np.roll(h, 1, 0)
    nx, ny, nz = -dx * s, dy * s, np.ones_like(h); ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    o = np.ones((h.shape[0], h.shape[1], 4), np.float32)
    o[..., 0] = (nx / ln) * 0.5 + 0.5; o[..., 1] = (ny / ln) * 0.5 + 0.5; o[..., 2] = (nz / ln) * 0.5 + 0.5
    return o


def pack_img(name, rgba, path, cs="sRGB"):
    h, w, _ = rgba.shape
    u8 = (np.flipud(np.clip(rgba, 0, 1)) * 255 + 0.5).astype(np.uint8)
    raw = b"".join(b"\x00" + u8[y].tobytes() for y in range(h))
    ck = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + ck(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + ck(b"IDAT", zlib.compress(raw, 6)) + ck(b"IEND", b""))
    im = bpy.data.images.load(path); im.name = name; im.colorspace_settings.name = cs; im.pack()
    return im


def value_noise(sz, freq, seed):
    rng = np.random.default_rng(seed)
    grid = rng.random((freq + 1, freq + 1), dtype=np.float32)
    grid[-1, :] = grid[0, :]; grid[:, -1] = grid[:, 0]
    yy, xx = np.mgrid[0:sz, 0:sz].astype(np.float32) * (freq / float(sz))
    ix, iy = np.floor(xx).astype(np.int32), np.floor(yy).astype(np.int32)
    fx, fy = xx - ix, yy - iy
    ux, uy = fx * fx * (3.0 - 2.0 * fx), fy * fy * (3.0 - 2.0 * fy)
    a = grid[iy, ix]; b = grid[iy, ix + 1]; c = grid[iy + 1, ix]; d = grid[iy + 1, ix + 1]
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy


def fbm_quad(hf, seed):
    return (
        0.50 * value_noise(hf, 6, seed + 1)
        + 0.30 * value_noise(hf, 12, seed + 2)
        + 0.20 * value_noise(hf, 24, seed + 3)
    )


def gen_foliage_atlas(tex_dir):
    """4-quadrant smooth painterly botanical leaf/blossom atlas (zero moiré!):
    Q1 (TL): Spring pink sakura cherry blossoms
    Q2 (TR): Summer lush emerald/jade foliage
    Q3 (BL): Autumn crimson/amber maple leaves
    Q4 (BR): Weeping willow chartreuse-jade drooping fronds
    """
    os.makedirs(tex_dir, exist_ok=True)
    sz = 1024; hf = sz // 2
    alb = np.ones((sz, sz, 4), np.float32); rgh = np.full((sz, sz), 0.80, np.float32); hgt = np.full((sz, sz), 0.5, np.float32)

    def paint(ys, xs, c_dark, c_light, seed):
        mix = np.clip(fbm_quad(hf, seed), 0.0, 1.0)
        alb[ys, xs, 0] = c_dark[0] * (1 - mix) + c_light[0] * mix
        alb[ys, xs, 1] = c_dark[1] * (1 - mix) + c_light[1] * mix
        alb[ys, xs, 2] = c_dark[2] * (1 - mix) + c_light[2] * mix
        rgh[ys, xs] = 0.84 - mix * 0.14
        hgt[ys, xs] = 0.35 + mix * 0.40

    paint(slice(hf, sz), slice(0, hf), (0.72, 0.30, 0.46), (0.98, 0.74, 0.84), 10)  # Q1 Spring sakura
    paint(slice(hf, sz), slice(hf, sz), (0.16, 0.39, 0.15), (0.36, 0.65, 0.26), 20) # Q2 Summer emerald
    paint(slice(0, hf), slice(0, hf), (0.62, 0.18, 0.10), (0.92, 0.54, 0.16), 30)   # Q3 Autumn maple
    paint(slice(0, hf), slice(hf, sz), (0.22, 0.44, 0.19), (0.50, 0.69, 0.29), 40)  # Q4 Willow jade

    rgh_c = np.ones((sz, sz, 4), np.float32); rgh_c[..., :3] = rgh[..., None]
    return (
        pack_img("foliage_secondary_alb", alb, os.path.join(tex_dir, "fol_alb.png"), "sRGB"),
        pack_img("foliage_secondary_rgh", rgh_c, os.path.join(tex_dir, "fol_rgh.png"), "Non-Color"),
        pack_img("foliage_secondary_nrm", height_normal(hgt, 1.4), os.path.join(tex_dir, "fol_nrm.png"), "Non-Color"),
    )


def gen_snow(tex_dir):
    sz = 1024
    d = 0.55 * value_noise(sz, 8, 91) + 0.45 * value_noise(sz, 16, 92)
    alb = np.ones((sz, sz, 4), np.float32); alb[..., 0] = 0.78 + d * 0.14; alb[..., 1] = 0.85 + d * 0.10; alb[..., 2] = 0.92 + d * 0.06
    rgh = np.ones((sz, sz, 4), np.float32); rgh[..., :3] = (0.74 - d * 0.16)[..., None]
    return (
        pack_img("snow_albedo", alb, os.path.join(tex_dir, "snow_alb.png"), "sRGB"),
        pack_img("snow_roughness", rgh, os.path.join(tex_dir, "snow_rgh.png"), "Non-Color"),
        pack_img("snow_normal", height_normal(d, 1.4), os.path.join(tex_dir, "snow_nrm.png"), "Non-Color"),
    )


def build_mat(n, alb, rgh=None, met=None, nrm=None):
    m = bpy.data.materials.new(n); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial"); b = nt.nodes.new("ShaderNodeBsdfPrincipled"); nt.links.new(b.outputs["BSDF"], out.inputs["Surface"])
    if alb: t = nt.nodes.new("ShaderNodeTexImage"); t.image = alb; t.image.colorspace_settings.name = "sRGB"; nt.links.new(t.outputs["Color"], b.inputs["Base Color"])
    if met: t = nt.nodes.new("ShaderNodeTexImage"); t.image = met; t.image.colorspace_settings.name = "Non-Color"; nt.links.new(t.outputs["Color"], b.inputs["Metallic"])
    if rgh: t = nt.nodes.new("ShaderNodeTexImage"); t.image = rgh; t.image.colorspace_settings.name = "Non-Color"; nt.links.new(t.outputs["Color"], b.inputs["Roughness"])
    if nrm: t = nt.nodes.new("ShaderNodeTexImage"); t.image = nrm; t.image.colorspace_settings.name = "Non-Color"; nm = nt.nodes.new("ShaderNodeNormalMap"); nm.inputs["Strength"].default_value = 0.55; nt.links.new(t.outputs["Color"], nm.inputs["Color"]); nt.links.new(nm.outputs["Normal"], b.inputs["Normal"])
    return m


def load_trunk(fbx, tex_dir):
    bpy.ops.import_scene.fbx(filepath=fbx)
    obj = [o for o in bpy.context.selected_objects if o.type == "MESH"][0]
    bpy.context.view_layer.update()
    obj.data.transform(obj.matrix_world.copy()); obj.matrix_world = Matrix.Identity(4)
    pts = [v.co.copy() for v in obj.data.vertices]
    h = max(max(v.z for v in pts) - min(v.z for v in pts), 1e-4)
    obj.data.transform(Matrix.Scale(2.55 / h, 4))
    pts = [v.co.copy() for v in obj.data.vertices]
    obj.data.transform(Matrix.Translation(Vector((-0.5 * (min(v.x for v in pts) + max(v.x for v in pts)), -0.5 * (min(v.y for v in pts) + max(v.y for v in pts)), -min(v.z for v in pts)))))
    obj.data.update()
    def lt(n, cs):
        p = os.path.join(tex_dir, n)
        if not os.path.exists(p): return None
        im = bpy.data.images.load(p); im.name = f"trk_{n}"; im.colorspace_settings.name = cs; im.pack(); return im
    m = build_mat("Mat_Tree_Trunk", lt("base_color.png", "sRGB"), lt("roughness.png", "Non-Color"), lt("metallic.png", "Non-Color"), lt("normal.png", "Non-Color"))
    obj.data.materials.clear(); obj.data.materials.append(m)
    for p in obj.data.polygons: p.use_smooth = True
    return obj


def add_canopy_cloud(bm, uvl, cx, cy, cz, rx, ry, rz, uv_rect, seed, droop=False, snow_bm=None, snow_uvl=None):
    rng = np.random.default_rng(seed)
    blobs = [
        (0.0, 0.0, 0.25, 0.72),
        (-0.55, -0.25, 0.02, 0.54),
        (0.55, -0.18, 0.05, 0.52),
        (-0.28, 0.48, 0.12, 0.48),
        (0.32, 0.45, 0.08, 0.46),
        (0.0, -0.52, -0.05, 0.45),
        (-0.68, 0.22, -0.12, 0.40),
        (0.68, 0.26, -0.08, 0.42),
    ]
    u0, v0, u1, v1 = uv_rect
    for bx, by, bz, bs in blobs:
        g = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
        ox, oy, oz = cx + bx * rx, cy + by * ry, cz + bz * rz
        for v in g["verts"]:
            wob = 0.88 + 0.22 * rng.random()
            v.co.x *= rx * bs * 0.85 * wob
            v.co.y *= ry * bs * 0.85 * wob
            if droop and v.co.z < 0:
                v.co.z *= rz * bs * 1.38 * wob
            else:
                v.co.z *= rz * bs * 0.72 * wob
            v.co += Vector((ox, oy, oz))
        for f in {f for v in g["verts"] for f in v.link_faces}:
            f.smooth = True
            for lp in f.loops:
                lp[uvl].uv = (u0 + (u1 - u0) * ((lp.vert.co.x * 0.35 + 0.5) % 1), v0 + (v1 - v0) * ((lp.vert.co.y * 0.35 + 0.5) % 1))
        if snow_bm is not None and bz >= 0.0:
            sg = bmesh.ops.create_icosphere(snow_bm, subdivisions=2, radius=1.0)
            for v in sg["verts"]:
                if v.co.z < -0.05: v.co.z = -0.05
                v.co.x *= rx * bs * 0.72
                v.co.y *= ry * bs * 0.72
                v.co.z *= rz * bs * 0.21
                v.co += Vector((ox, oy, oz + rz * bs * 0.48))
            for f in {f for v in sg["verts"] for f in v.link_faces}:
                f.smooth = True
                for lp in f.loops:
                    lp[snow_uvl].uv = (lp.vert.co.x * 0.4, lp.vert.co.y * 0.4)
    if droop:
        # Organic curved tapered weeping willow vine clusters (4-segment graceful arcs, zero stiff strips!)
        n_vines = 22
        for fi in range(n_vines):
            ang = 2.0 * math.pi * fi / n_vines + (rng.random() - 0.5) * 0.16
            fr = rx * (0.58 + 0.30 * rng.random())
            fx0, fy0 = cx + math.cos(ang) * fr, cy + math.sin(ang) * fr
            fz0 = cz + 0.05 + (rng.random() - 0.5) * 0.28
            total_len = 1.05 + 0.65 * rng.random()
            rad_x, rad_y = math.cos(ang), math.sin(ang)
            tx, ty = -rad_y, rad_x
            rings = []
            for si in range(5):
                t = si / 4.0
                out_arc = 0.22 * math.sin(t * math.pi * 0.72)
                sway = 0.06 * math.sin(t * math.pi + fi * 1.3)
                px = fx0 + rad_x * out_arc + tx * sway
                py = fy0 + rad_y * out_arc + ty * sway
                pz = fz0 - total_len * (t ** 1.08)
                w = 0.09 * (1.0 - 0.80 * t)
                rings.append((
                    bm.verts.new((px - tx * w, py - ty * w, pz)),
                    bm.verts.new((px + rad_x * w * 0.7, py + rad_y * w * 0.7, pz)),
                    bm.verts.new((px + tx * w, py + ty * w, pz)),
                ))
            for si in range(4):
                r0, r1 = rings[si], rings[si + 1]
                for ei in range(3):
                    ej = (ei + 1) % 3
                    f = bm.faces.new((r0[ei], r0[ej], r1[ej], r1[ei]))
                    f.smooth = True
                    for lp in f.loops:
                        lp[uvl].uv = (u0 + (u1 - u0) * (0.3 + 0.4 * (si / 4.0)), v0 + (v1 - v0) * (0.2 + 0.6 * (ei / 3.0)))


def stitch(paths, cols, rows, cw, ch, out_p):
    sh = np.full((rows * ch, cols * cw, 4), 0.38, np.float32); sh[..., 3] = 1.0
    for i, vp in enumerate(paths):
        r, c = i // cols, i % cols
        im = bpy.data.images.load(vp); px = np.empty(cw * ch * 4, np.float32); im.pixels.foreach_get(px)
        sh[(rows - r) * ch - ch:(rows - r) * ch, c * cw:(c + 1) * cw] = px.reshape((ch, cw, 4))
        bpy.data.images.remove(im)
    o = bpy.data.images.new(os.path.basename(out_p), width=cols * cw, height=rows * ch, alpha=True)
    o.pixels.foreach_set(sh.ravel()); o.filepath_raw = out_p; o.file_format = "PNG"; o.save(); bpy.data.images.remove(o)


def render_qa(vis, all_o, views, cw, ch, cols, rows, out_p, pre, samples):
    sc = bpy.context.scene; sc.render.engine = "CYCLES"; sc.cycles.device = "CPU"; sc.cycles.samples = samples; sc.cycles.use_denoising = False
    sc.view_settings.view_transform = "Standard"; sc.view_settings.exposure = 0.25
    if not sc.world:
        w = bpy.data.worlds.new("W"); sc.world = w; w.use_nodes = True; w.node_tree.nodes["Background"].inputs["Color"].default_value = (0.38, 0.41, 0.46, 1)
    if not [o for o in bpy.data.objects if o.type == "LIGHT"]:
        for n, rot, e in [("K", (50, 0, -35), 2.8), ("F", (65, 0, 145), 1.6), ("R", (40, 0, 15), 1.2)]:
            ld = bpy.data.lights.new(n, "SUN"); ld.energy = e; lo = bpy.data.objects.new(n, ld); lo.rotation_euler = tuple(math.radians(a) for a in rot); sc.collection.objects.link(lo)
    cam = sc.camera
    if not cam:
        cd = bpy.data.cameras.new("C"); cd.type = "ORTHO"; cam = bpy.data.objects.new("C", cd); sc.collection.objects.link(cam); sc.camera = cam
    for o in all_o: o.hide_render = o not in vis
    pts = [o.matrix_world @ Vector(c) for o in vis for c in o.bound_box]
    bmin = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    bmax = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    ctr = 0.5 * (bmin + bmax); span = max(bmax.x - bmin.x, bmax.y - bmin.y, bmax.z - bmin.z)
    sc.render.resolution_x = cw; sc.render.resolution_y = ch; ps = []
    for lbl, dvec, sm in views:
        cam.data.ortho_scale = span * sm; cam.location = ctr + dvec.normalized() * (span * 2.5)
        cam.rotation_euler = (ctr - cam.location).to_track_quat("-Z", "Y").to_euler()
        vp = f"{pre}_{lbl}.png"; sc.render.filepath = vp; bpy.ops.render.render(write_still=True); ps.append(vp)
    stitch(ps, cols, rows, cw, ch, out_p)


def dup_dec_tri(src, name, target, parent):
    d = src.copy(); d.data = src.data.copy(); d.name = name; d.data.name = f"{name}_Mesh"; bpy.context.scene.collection.objects.link(d)
    ct = stats(d)["est_tris"]
    if target and ct > target:
        m = d.modifiers.new("D", "DECIMATE"); m.decimate_type = "COLLAPSE"; m.ratio = max(0.06, min(0.99, target / float(ct)))
        bpy.ops.object.select_all(action="DESELECT"); d.select_set(True); bpy.context.view_layer.objects.active = d; bpy.ops.object.modifier_apply(modifier=m.name)
    t = d.modifiers.new("T", "TRIANGULATE"); t.quad_method = "SHORTEST_DIAGONAL"
    bpy.ops.object.select_all(action="DESELECT"); d.select_set(True); bpy.context.view_layer.objects.active = d; bpy.ops.object.modifier_apply(modifier=t.name)
    d.data.validate(clean_customdata=False); d.parent = parent; d.matrix_parent_inverse = parent.matrix_world.inverted()
    return d


def main():
    args = parse_args()
    os.makedirs(os.path.dirname(os.path.abspath(args.out_blend)), exist_ok=True)
    os.makedirs(args.qa_dir, exist_ok=True)
    tex_dir = os.path.join(args.qa_dir, "generated_textures")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    col_core = ensure_col("Core"); col_snow = ensure_col("SnowCore")

    f_alb, f_rgh, f_nrm = gen_foliage_atlas(tex_dir)
    mat_fol = build_mat("Mat_Trees_Secondary_Foliage", f_alb, f_rgh, None, f_nrm)
    s_alb, s_rgh, s_nrm = gen_snow(tex_dir)
    mat_snow = build_mat("Mat_Trees_Snow", s_alb, s_rgh, None, s_nrm)

    trunk_proto = load_trunk(args.trunk_fbx, args.trunk_tex_dir)
    # 4 seasonal archetypes arranged cleanly side-by-side (easy runtime mesh extraction or scenic row!)
    specs = [
        ("Tree_Spring_Sakura", (-5.4, 0.0, 0.0), 0.0, (1.0, 1.0, 1.0), (0.02, 0.52, 0.48, 0.98), False, 10),
        ("Tree_Summer_Jade", (-1.8, 0.0, 0.0), 90.0, (1.06, 1.06, 1.10), (0.52, 0.52, 0.98, 0.98), False, 20),
        ("Tree_Autumn_Maple", (1.8, 0.0, 0.0), 180.0, (0.98, 0.98, 1.04), (0.02, 0.02, 0.48, 0.48), False, 30),
        ("Tree_Willow_NW", (5.4, 0.0, 0.0), -65.0, (0.95, 0.95, 1.12), (0.52, 0.02, 0.98, 0.48), True, 40),
    ]
    trunks = []
    fbm_mesh = bmesh.new(); fuvl = fbm_mesh.loops.layers.uv.new("UVMap")
    sbm = bmesh.new(); suvl = sbm.loops.layers.uv.new("UVMap")

    for idx, (nm, pos, rz, sc, uv_rect, droop, seed) in enumerate(specs):
        t = trunk_proto if idx == 0 else trunk_proto.copy()
        if idx > 0: t.data = trunk_proto.data.copy()
        t.name = nm; t.location = pos; t.rotation_euler = (0, 0, math.radians(rz)); t.scale = sc
        link_only(t, col_core); trunks.append(t)
        add_canopy_cloud(fbm_mesh, fuvl, pos[0], pos[1], 2.35 * sc[2], 1.68 * sc[0], 1.60 * sc[1], 1.18 * sc[2], uv_rect, seed, droop=droop, snow_bm=sbm, snow_uvl=suvl)

    bmesh.ops.recalc_face_normals(fbm_mesh, faces=fbm_mesh.faces)
    fme = bpy.data.meshes.new("SeasonalTrees_Canopies_Mesh"); fbm_mesh.to_mesh(fme); fbm_mesh.free()
    fobj = bpy.data.objects.new("SeasonalTrees_Canopies", fme); fobj.data.materials.append(mat_fol); link_only(fobj, col_core)

    bmesh.ops.recalc_face_normals(sbm, faces=sbm.faces)
    sme = bpy.data.meshes.new("SeasonalTrees_SnowCore_Mesh"); sbm.to_mesh(sme); sbm.free()
    sobj = bpy.data.objects.new("SeasonalTrees_SnowCore", sme); sobj.data.materials.append(mat_snow); link_only(sobj, col_snow)

    bpy.ops.file.pack_all(); bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(args.out_blend))
    core_o = trunks + [fobj]; all_o = core_o + [sobj]
    render_qa(core_o, all_o, [("front", Vector((0, -1, 0.22)), 1.15), ("back", Vector((0, 1, 0.22)), 1.15), ("left", Vector((-1, 0, 0.22)), 1.15), ("right", Vector((1, 0, 0.22)), 1.15), ("top", Vector((0, -0.01, 1)), 1.12), ("iso", Vector((-0.75, -1, 0.50)), 1.25)], 460, 340, 3, 2, os.path.join(args.qa_dir, "qa_seasonal_trees_kit_snow_off.png"), os.path.join(args.qa_dir, "_off"), args.samples)
    render_qa(all_o, all_o, [("iso", Vector((-0.75, -1, 0.50)), 1.25), ("iso_ne", Vector((0.75, 1, 0.50)), 1.25), ("front", Vector((0, -1, 0.18)), 1.15), ("top", Vector((0, -0.01, 1)), 1.12)], 512, 384, 2, 2, os.path.join(args.qa_dir, "qa_seasonal_trees_kit_winter_full.png"), os.path.join(args.qa_dir, "_win"), args.samples)

    for o in list(bpy.data.objects):
        if o.type in ("CAMERA", "LIGHT"): bpy.data.objects.remove(o, do_unlink=True)
    copies = []
    for o in core_o:
        c = o.copy(); c.data = o.data.copy(); bpy.context.scene.collection.objects.link(c)
        c.data.transform(o.matrix_world.copy()); c.matrix_world = Matrix.Identity(4); copies.append(c)
    bpy.ops.object.select_all(action="DESELECT")
    for c in copies: c.select_set(True)
    bpy.context.view_layer.objects.active = copies[0]; bpy.ops.object.join(); joined = bpy.context.view_layer.objects.active

    exp = []
    for ln, (bc, bs) in [("LOD0_High", (24000, 3600)), ("LOD1_Medium", (11000, 1600)), ("LOD2_Low", (4200, 650))]:
        e = bpy.data.objects.new(ln, None); bpy.context.scene.collection.objects.link(e); exp.append(e)
        cl = dup_dec_tri(joined, f"{ln}_Core", bc, e); sl = dup_dec_tri(sobj, f"{ln}_SnowCore", bs, e)
        print(f"LOD {ln}: Core={stats(cl)['est_tris']}, SnowCore={stats(sl)['est_tris']}")
        exp.extend([cl, sl])
    for o in all_o + [joined]: bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in exp: o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.abspath(args.out_glb), export_format="GLB", use_selection=True, export_yup=True, export_apply=True, export_texcoords=True, export_normals=True, export_materials="EXPORT", export_lights=False, export_cameras=False)


if __name__ == "__main__":
    main()
