"""Headless Blender 4.0.2 hybrid assembler for cliffs-and-karst kit (#87).

Combines clustered/rotated Meshy mossy limestone karst cliff peaks with sculpted closed-back
360° mountain massing, tall northern waterfall cliff notch, NE stalactite cave grotto alcove,
SE craggy rocky outcrops, and distant NW misty karst silhouettes (NO baked water/sky!).
Saves quad .blend, Cycles CPU 6-view + winter QA sheets, exports 3-LOD raw GLB.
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
    p.add_argument("--peak-fbx", required=True)
    p.add_argument("--peak-tex-dir", required=True)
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


def height_normal(h, s=2.6):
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
    # smoothstep interpolation
    ux, uy = fx * fx * (3.0 - 2.0 * fx), fy * fy * (3.0 - 2.0 * fy)
    a = grid[iy, ix]; b = grid[iy, ix + 1]; c = grid[iy + 1, ix]; d = grid[iy + 1, ix + 1]
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy


def fbm_grid(sz, seed=0):
    return (
        0.48 * value_noise(sz, 6, seed + 1)
        + 0.28 * value_noise(sz, 12, seed + 2)
        + 0.15 * value_noise(sz, 24, seed + 3)
        + 0.09 * value_noise(sz, 48, seed + 4)
    )


def gen_rock_pbr(tex_dir):
    os.makedirs(tex_dir, exist_ok=True)
    sz = 1024
    yy, xx = np.mgrid[0:sz, 0:sz].astype(np.float32); u, v = xx / sz, yy / sz
    n1 = fbm_grid(sz, 10)
    n2 = fbm_grid(sz, 30)
    # Soft organic geological bedding planes (zero high-freq periodic moiré!)
    strata = np.sin(v * 10.0 + n1 * 5.2) * 0.5 + 0.5
    moss = np.clip((v - 0.58) * 2.0 + (n1 - 0.5) * 1.15, 0.0, 1.0)
    rock_l = 0.30 + strata * 0.10 + (n2 - 0.5) * 0.14
    r = rock_l * (1 - moss * 0.42) + moss * 0.15
    g = (rock_l + 0.01) * (1 - moss * 0.18) + moss * 0.26
    b = (rock_l + 0.02) * (1 - moss * 0.48) + moss * 0.11
    alb = np.ones((sz, sz, 4), np.float32); alb[..., :3] = np.stack([r, g, b], -1)
    rgh = np.ones((sz, sz, 4), np.float32); rgh[..., :3] = np.clip(0.84 + (n2 - 0.5) * 0.14, 0.68, 0.96)[..., None]
    nrm = height_normal(strata * 0.35 + n2 * 0.65, 2.2)
    return (
        pack_img("karst_secondary_alb", alb, os.path.join(tex_dir, "karst_alb.png"), "sRGB"),
        pack_img("karst_secondary_rgh", rgh, os.path.join(tex_dir, "karst_rgh.png"), "Non-Color"),
        pack_img("karst_secondary_nrm", nrm, os.path.join(tex_dir, "karst_nrm.png"), "Non-Color"),
    )


def gen_snow(tex_dir):
    sz = 1024
    d = fbm_grid(sz, 77)
    alb = np.ones((sz, sz, 4), np.float32); alb[..., 0] = 0.78 + d * 0.14; alb[..., 1] = 0.85 + d * 0.10; alb[..., 2] = 0.92 + d * 0.06
    rgh = np.ones((sz, sz, 4), np.float32); rgh[..., :3] = (0.74 - d * 0.16)[..., None]
    return (
        pack_img("snow_albedo", alb, os.path.join(tex_dir, "snow_alb.png"), "sRGB"),
        pack_img("snow_roughness", rgh, os.path.join(tex_dir, "snow_rgh.png"), "Non-Color"),
        pack_img("snow_normal", height_normal(d, 1.5), os.path.join(tex_dir, "snow_nrm.png"), "Non-Color"),
    )


def build_mat(n, alb, rgh=None, met=None, nrm=None):
    m = bpy.data.materials.new(n); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial"); b = nt.nodes.new("ShaderNodeBsdfPrincipled"); nt.links.new(b.outputs["BSDF"], out.inputs["Surface"])
    if alb: t = nt.nodes.new("ShaderNodeTexImage"); t.image = alb; t.image.colorspace_settings.name = "sRGB"; nt.links.new(t.outputs["Color"], b.inputs["Base Color"])
    if met: t = nt.nodes.new("ShaderNodeTexImage"); t.image = met; t.image.colorspace_settings.name = "Non-Color"; nt.links.new(t.outputs["Color"], b.inputs["Metallic"])
    if rgh: t = nt.nodes.new("ShaderNodeTexImage"); t.image = rgh; t.image.colorspace_settings.name = "Non-Color"; nt.links.new(t.outputs["Color"], b.inputs["Roughness"])
    if nrm: t = nt.nodes.new("ShaderNodeTexImage"); t.image = nrm; t.image.colorspace_settings.name = "Non-Color"; nm = nt.nodes.new("ShaderNodeNormalMap"); nm.inputs["Strength"].default_value = 0.80; nt.links.new(t.outputs["Color"], nm.inputs["Color"]); nt.links.new(nm.outputs["Normal"], b.inputs["Normal"])
    return m


def add_karst_crag(bm, uvl, cx, cy, z0, rx, ry, h, seed=0, stalactite=False):
    rng = np.random.default_rng(seed)
    segs = 12; rings = 7
    vert_rings = []
    for ri in range(rings):
        t = ri / (rings - 1)
        if stalactite:
            scale = max(0.06, (1.0 - t) ** 0.85)
            z = z0 - t * h
        else:
            # Natural rounded/tapered Guilin karst pinnacle (no flat truncated cone top!)
            scale = max(0.14, ((1.0 - t) ** 0.62) * (1.0 + 0.14 * math.sin(t * math.pi * 2.2)))
            z = z0 + t * h
        ring = []
        for si in range(segs):
            a = 2 * math.pi * si / segs
            jit = 0.72 + 0.48 * rng.random()
            vx = cx + math.cos(a) * rx * scale * jit
            vy = cy + math.sin(a) * ry * scale * jit
            ring.append(bm.verts.new((vx, vy, z)))
        vert_rings.append(ring)
    for ri in range(rings - 1):
        r0, r1 = vert_rings[ri], vert_rings[ri + 1]
        for si in range(segs):
            sj = (si + 1) % segs
            f = bm.faces.new((r0[si], r0[sj], r1[sj], r1[si]) if not stalactite else (r0[sj], r0[si], r1[si], r1[sj]))
            f.smooth = True
            for lp in f.loops:
                lp[uvl].uv = ((lp.vert.co.x * 0.11) % 1.0, max(0.0, min(1.0, lp.vert.co.z / max(h, 1.0))))
    # Cap bottom flat & top raised organically to craggy rounded summit
    for ring, is_top in ((vert_rings[0], False), (vert_rings[-1], True)):
        ctr = sum((v.co for v in ring), Vector((0, 0, 0))) / len(ring)
        if is_top and not stalactite:
            ctr += Vector(((rng.random() - 0.5) * rx * 0.16, (rng.random() - 0.5) * ry * 0.16, h * 0.08))
        elif is_top and stalactite:
            ctr += Vector((0.0, 0.0, -h * 0.06))
        c = bm.verts.new(ctr)
        flip = (not is_top) if not stalactite else is_top
        for si in range(0, segs, 2):
            sj, sk = (si + 1) % segs, (si + 2) % segs
            vs = (ring[sk], ring[sj], ring[si], c) if flip else (ring[si], ring[sj], ring[sk], c)
            f = bm.faces.new(vs); f.smooth = True
            for lp in f.loops: lp[uvl].uv = (0.5, 0.9 if is_top else 0.1)


def load_peak(fbx, tex_dir):
    bpy.ops.import_scene.fbx(filepath=fbx)
    obj = [o for o in bpy.context.selected_objects if o.type == "MESH"][0]
    bpy.context.view_layer.update()
    obj.data.transform(obj.matrix_world.copy()); obj.matrix_world = Matrix.Identity(4)
    pts = [v.co.copy() for v in obj.data.vertices]
    h = max(max(v.z for v in pts) - min(v.z for v in pts), 1e-4)
    obj.data.transform(Matrix.Scale(1.0 / h, 4))
    pts = [v.co.copy() for v in obj.data.vertices]
    obj.data.transform(Matrix.Translation(Vector((-0.5 * (min(v.x for v in pts) + max(v.x for v in pts)), -0.5 * (min(v.y for v in pts) + max(v.y for v in pts)), -min(v.z for v in pts)))))
    obj.data.update()
    def lt(n, cs):
        p = os.path.join(tex_dir, n)
        if not os.path.exists(p): return None
        im = bpy.data.images.load(p); im.name = f"peak_{n}"; im.colorspace_settings.name = cs; im.pack(); return im
    m = build_mat("Mat_Karst_Peak", lt("base_color.png", "sRGB"), lt("roughness.png", "Non-Color"), lt("metallic.png", "Non-Color"), lt("normal.png", "Non-Color"))
    obj.data.materials.clear(); obj.data.materials.append(m)
    return obj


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

    r_alb, r_rgh, r_nrm = gen_rock_pbr(tex_dir)
    mat_rock = build_mat("Mat_Karst_Secondary_Rock", r_alb, r_rgh, None, r_nrm)
    s_alb, s_rgh, s_nrm = gen_snow(tex_dir)
    mat_snow = build_mat("Mat_Karst_Snow", s_alb, s_rgh, None, s_nrm)

    # 1. Clustered Meshy mossy karst hero peaks forming the dramatic closed-back northern & eastern range
    peak_proto = load_peak(args.peak_fbx, args.peak_tex_dir)
    peak_specs = [
        ("Peak_N_Main_L", (-11.5, 13.5, 0.0), (8.2, 7.2, 13.5), 18),
        ("Peak_N_Main_C", (-2.0, 15.0, 0.0), (9.5, 8.0, 15.2), -24),
        ("Peak_N_WF_R", (7.8, 14.2, 0.0), (8.5, 7.0, 13.8), 115),
        ("Peak_NE_Cave", (16.2, 11.2, 0.0), (7.5, 7.2, 11.8), 210),
        ("Peak_NW_Ridge", (-19.2, 9.8, 0.0), (7.2, 6.2, 10.6), -62),
    ]
    hero_peaks = []
    for idx, (nm, pos, sc, rz) in enumerate(peak_specs):
        p = peak_proto if idx == 0 else peak_proto.copy()
        if idx > 0: p.data = peak_proto.data.copy()
        p.name = nm; p.location = pos; p.scale = sc; p.rotation_euler = (0, 0, math.radians(rz))
        link_only(p, col_core); hero_peaks.append(p)

    # 2. Procedural solid closed-back cliff wall mass, NE stalactite cave grotto, SE crags & distant NW karst spires
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new("UVMap")
    # Grounded NE cave stalactite grotto (two solid rock pillars z0=0..8.8 flanking dark recess + overhanging arch cap)
    add_karst_crag(bm, uvl, 11.4, 9.6, 0.0, 2.5, 2.8, 8.8, seed=2)
    add_karst_crag(bm, uvl, 16.0, 9.6, 0.0, 2.6, 2.8, 9.2, seed=3)
    add_karst_crag(bm, uvl, 13.7, 10.8, 0.0, 4.2, 2.6, 9.6, seed=4)
    add_karst_crag(bm, uvl, 13.7, 9.2, 4.4, 3.6, 2.4, 4.8, seed=1)
    for si, (sx, sy, sr, sh) in enumerate([
        (12.6, 8.3, 0.34, 1.8), (13.3, 8.1, 0.40, 2.2), (14.1, 8.1, 0.36, 1.9), (14.8, 8.3, 0.42, 2.1),
    ]):
        add_karst_crag(bm, uvl, sx, sy, 5.9, sr, sr, sh, seed=20 + si, stalactite=True)

    # SE craggy rocky outcrops framing Dinh Phủ / SE meadow
    for si, (cx, cy, rx, ry, h) in enumerate([
        (17.5, 1.5, 2.8, 2.4, 5.2), (18.8, -3.5, 2.4, 2.1, 4.0), (16.5, -6.2, 2.2, 1.8, 3.4), (19.5, 5.8, 3.0, 2.5, 6.0),
    ]):
        add_karst_crag(bm, uvl, cx, cy, 0.0, rx, ry, h, seed=40 + si)

    # Distant NW misty Guilin karst spire silhouettes (river backdrop!)
    for si, (cx, cy, rx, ry, h) in enumerate([
        (-25.5, 12.0, 3.5, 2.8, 12.0), (-29.0, 7.2, 2.8, 2.4, 9.2), (-23.0, 15.5, 3.2, 2.6, 10.8),
    ]):
        add_karst_crag(bm, uvl, cx, cy, 0.0, rx, ry, h, seed=70 + si)

    # Rear closing ridge skirts so 360° orbit never sees thin back edges or seam gaps
    for si, (cx, cy, rx, ry, h) in enumerate([
        (-15.5, 15.8, 6.2, 4.6, 10.2), (-6.8, 16.8, 6.8, 4.8, 12.2), (2.8, 16.5, 7.0, 4.8, 11.8), (11.8, 15.2, 6.4, 4.6, 10.4),
    ]):
        add_karst_crag(bm, uvl, cx, cy, 0.0, rx, ry, h, seed=90 + si)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    cm = bpy.data.meshes.new("CliffsAndKarst_Mass_Mesh"); bm.to_mesh(cm); bm.free()
    cobj = bpy.data.objects.new("CliffsAndKarst_Mass", cm); cobj.data.materials.append(mat_rock); link_only(cobj, col_core)

    core_o = hero_peaks + [cobj]

    # 3. Sculpted winter snowcaps via upward-normal raycast across rock peaks & ledges!
    sbm = bmesh.new(); suvl = sbm.loops.layers.uv.new("UVMap")
    for obj in core_o:
        bpy.context.view_layer.update()
        mat_inv = obj.matrix_world.inverted()
        pts = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
        x0, x1 = min(p.x for p in pts), max(p.x for p in pts)
        y0, y1 = min(p.y for p in pts), max(p.y for p in pts)
        z0, z1 = min(p.z for p in pts), max(p.z for p in pts)
        nx, ny = 12, 10; dx, dy = (x1 - x0) / nx, (y1 - y0) / ny
        grid = [[None for _ in range(nx + 1)] for _ in range(ny + 1)]
        for iy in range(ny + 1):
            for ix in range(nx + 1):
                wx, wy = x0 + ix * dx, y0 + iy * dy
                ol = mat_inv @ Vector((wx, wy, z1 + 4.0))
                dl = (mat_inv.to_3x3() @ Vector((0, 0, -1))).normalized()
                ok, ll, nl, _ = obj.ray_cast(ol, dl, distance=(z1 - z0) + 8.0)
                if not ok: continue
                loc = obj.matrix_world @ ll
                nrm = (obj.matrix_world.to_3x3() @ nl).normalized()
                if nrm.z >= 0.56 and loc.z > z0 + (z1 - z0) * 0.28:
                    grid[iy][ix] = (loc, nrm)
        tv = {}
        for iy in range(ny):
            for ix in range(nx):
                cs = [grid[iy][ix], grid[iy][ix + 1], grid[iy + 1][ix + 1], grid[iy + 1][ix]]
                if any(c is None for c in cs): continue
                zs = [c[0].z for c in cs]
                if max(zs) - min(zs) > 2.2: continue
                ring = []
                for vx, vy in ((ix, iy), (ix + 1, iy), (ix + 1, iy + 1), (ix, iy + 1)):
                    if (vx, vy) not in tv:
                        loc, nrm = grid[vy][vx]
                        tv[(vx, vy)] = sbm.verts.new(loc + nrm * 0.14)
                    ring.append(tv[(vx, vy)])
                f = sbm.faces.new(ring); f.smooth = True
                for lp in f.loops: lp[suvl].uv = (lp.vert.co.x * 0.12, lp.vert.co.y * 0.12)
    bmesh.ops.recalc_face_normals(sbm, faces=sbm.faces)
    sme = bpy.data.meshes.new("CliffsAndKarst_SnowCore_Mesh"); sbm.to_mesh(sme); sbm.free()
    snow_o = bpy.data.objects.new("CliffsAndKarst_SnowCore", sme); snow_o.data.materials.append(mat_snow); link_only(snow_o, col_snow)

    bpy.ops.file.pack_all(); bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(args.out_blend))
    all_o = core_o + [snow_o]
    render_qa(core_o, all_o, [("front", Vector((0, -1, 0.25)), 1.15), ("back", Vector((0, 1, 0.25)), 1.15), ("left", Vector((-1, 0, 0.25)), 1.15), ("right", Vector((1, 0, 0.25)), 1.15), ("top", Vector((0, -0.01, 1)), 1.15), ("iso", Vector((-0.82, -1, 0.58)), 1.25)], 460, 340, 3, 2, os.path.join(args.qa_dir, "qa_cliffs_and_karst_snow_off.png"), os.path.join(args.qa_dir, "_off"), args.samples)
    render_qa(all_o, all_o, [("iso", Vector((-0.82, -1, 0.58)), 1.25), ("iso_ne", Vector((0.82, 1, 0.58)), 1.25), ("front", Vector((0, -1, 0.22)), 1.15), ("top", Vector((0, -0.01, 1)), 1.15)], 512, 384, 2, 2, os.path.join(args.qa_dir, "qa_cliffs_and_karst_winter_full.png"), os.path.join(args.qa_dir, "_win"), args.samples)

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
    for ln, (bc, bs) in [("LOD0_High", (28000, 3200)), ("LOD1_Medium", (12500, 1500)), ("LOD2_Low", (4800, 620))]:
        e = bpy.data.objects.new(ln, None); bpy.context.scene.collection.objects.link(e); exp.append(e)
        cl = dup_dec_tri(joined, f"{ln}_Core", bc, e); sl = dup_dec_tri(snow_o, f"{ln}_SnowCore", bs, e)
        print(f"LOD {ln}: Core={stats(cl)['est_tris']}, SnowCore={stats(sl)['est_tris']}")
        exp.extend([cl, sl])
    for o in all_o + [joined]: bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in exp: o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.abspath(args.out_glb), export_format="GLB", use_selection=True, export_yup=True, export_apply=True, export_texcoords=True, export_normals=True, export_materials="EXPORT", export_lights=False, export_cameras=False)


if __name__ == "__main__":
    main()
