"""Headless Blender 4.0.2 hybrid assembler for ceremonial-spine environment kit (#84).

Combines:
- Procedural high-precision white imperial marble & carved balustrade geometry aligned to citadelLayout.ts:
  * SW Gate Plaza (with stone lanterns & twin bronze Qilin guardian statues)
  * Cruciform Lotus Canal Bridge (hub hosts Tướng Đài) + NW/SE arched side bridges + canal curb walls
  * EMPTY Central Circular Dais (hosts Tháp Thí Luyện — replaces procedural Đình Bát Giác)
  * Gilded Dragon-Runner Arched Bridge spanning the twin-waterfall gorge
  * Sunken Forecourt with side stairs, crimson imperial banner poles & twin Meshy war drums
  * Crimson-carpeted Ngự Đạo Ceremonial Staircase rising to Upper Imperial Terrace
- Meshy T3 Preview quad Qilin statue (x2 mirrored/symmetrical) + War Drum (x2)
- Crisp 1024x1024 procedural marble/carpet/gold/stone/lantern PBR atlas + snow PBR maps
- Sculpted toggleable CeremonialSpine_SnowCore (leaves crimson carpet & gilded dragon runner visible!)
- Saves editable quad .blend, renders Cycles CPU 6-view + winter QA sheets, exports 3-LOD raw GLB.

Local axial coordinates relative to kit center (citadelLocal = [lx, y, lz + 2.0]):
  SW = glTF +Z (Blender -Y), NE = glTF -Z (Blender +Y), NW = -X, SE = +X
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


def parse_cli_args():
    argv = sys.argv
    raw = argv[argv.index("--") + 1:] if "--" in argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--qilin-fbx", required=True)
    parser.add_argument("--qilin-tex-dir", required=True)
    parser.add_argument("--drum-fbx", required=True)
    parser.add_argument("--drum-tex-dir", required=True)
    parser.add_argument("--out-blend", required=True)
    parser.add_argument("--out-glb", required=True)
    parser.add_argument("--qa-dir", required=True)
    parser.add_argument("--samples", type=int, default=16)
    parser.add_argument("--skip-export", action="store_true")
    return parser.parse_args(raw)


def ensure_collection(name):
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def link_exclusively(obj, col):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)


def mesh_poly_stats(obj):
    me = obj.data
    q = sum(1 for p in me.polygons if len(p.vertices) == 4)
    t = sum(1 for p in me.polygons if len(p.vertices) == 3)
    n = sum(1 for p in me.polygons if len(p.vertices) > 4)
    tris = sum(max(1, len(p.vertices) - 2) for p in me.polygons)
    return {"polys": len(me.polygons), "quads": q, "tris": t, "ngons": n, "est_tris": tris}


def compute_heightfield_normal(height, strength=2.4):
    dx = np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)
    dy = np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)
    nx, ny, nz = -dx * strength, dy * strength, np.ones_like(height)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    rgba = np.ones((height.shape[0], height.shape[1], 4), dtype=np.float32)
    rgba[..., 0] = (nx / ln) * 0.5 + 0.5
    rgba[..., 1] = (ny / ln) * 0.5 + 0.5
    rgba[..., 2] = (nz / ln) * 0.5 + 0.5
    return rgba


def write_png_rgba(filepath, rgba_float):
    h, w, _ = rgba_float.shape
    u8 = (np.flipud(np.clip(rgba_float, 0.0, 1.0)) * 255.0 + 0.5).astype(np.uint8)
    raw = b"".join(b"\x00" + u8[y].tobytes() for y in range(h))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, level=6)) + chunk(b"IEND", b"")
    with open(filepath, "wb") as f:
        f.write(png)


def save_img(name, rgba, filepath, cs="sRGB"):
    write_png_rgba(filepath, rgba)
    img = bpy.data.images.load(filepath)
    img.name = name
    img.colorspace_settings.name = cs
    img.pack()
    return img


def fbm(px, py, seed=0.0):
    return (
        0.45 * np.sin(px * 13.7 + py * 7.3 + seed)
        + 0.30 * np.cos(px * 27.1 - py * 19.3 + seed * 1.7)
        + 0.15 * np.sin(px * 53.9 + py * 41.2 - seed * 0.9)
        + 0.10 * np.cos(px * 101.3 - py * 89.7 + seed * 2.3)
    ) * 0.5 + 0.5


def generate_spine_atlas_pbr(tex_dir):
    """1024x1024 imperial marble/relief/crimson-carpet/gold-dragon PBR atlas."""
    os.makedirs(tex_dir, exist_ok=True)
    size = 1024
    half = size // 2
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    u, v = xx / size, yy / size

    alb = np.ones((size, size, 4), dtype=np.float32)
    rgh = np.full((size, size), 0.65, dtype=np.float32)
    met = np.zeros((size, size), dtype=np.float32)
    hgt = np.full((size, size), 0.5, dtype=np.float32)

    # Q1 (TL): Pale warm imperial marble flagstones
    lu, lv = u[half:, :half] * 2.0, (v[half:, :half] - 0.5) * 2.0
    n1 = fbm(lu * 6.0, lv * 6.0, 1.2)
    n2 = fbm(lu * 20.0, lv * 18.0, 3.8)
    mort = (((lu * 6.0) % 1.0 < 0.035) | ((lu * 6.0) % 1.0 > 0.965) | ((lv * 6.0) % 1.0 < 0.035) | ((lv * 6.0) % 1.0 > 0.965)).astype(np.float32)
    vein = np.exp(-((np.sin(lu * 14.0 + n1 * 3.0)) ** 2) * 32.0) * 0.07
    st = 0.82 + (n1 - 0.5) * 0.08 + (n2 - 0.5) * 0.04 - vein - mort * 0.20
    alb[half:, :half, :3] = np.stack([st * 0.99, st * 0.97, st * 0.93], axis=-1)
    rgh[half:, :half] = 0.56 + (1.0 - n2) * 0.14 + mort * 0.22
    hgt[half:, :half] = 0.60 - mort * 0.36 + (n2 - 0.5) * 0.08

    # Q2 (TR): Carved balustrade / dais granite rim relief
    ru, rv = (u[half:, half:] - 0.5) * 2.0, (v[half:, half:] - 0.5) * 2.0
    nr = fbm(ru * 8.0, rv * 8.0, 2.4)
    border = ((ru < 0.10) | (ru > 0.90) | (rv < 0.14) | (rv > 0.86)).astype(np.float32)
    groove = ((np.abs(ru - 0.5) < 0.30) & (np.abs(rv - 0.5) < 0.28) & ((np.abs(ru - 0.5) > 0.24) | (np.abs(rv - 0.5) > 0.22))).astype(np.float32)
    rv_col = 0.78 + (nr - 0.5) * 0.08 + border * 0.05 - groove * 0.20
    alb[half:, half:, :3] = np.stack([rv_col * 0.98, rv_col * 0.96, rv_col * 0.93], axis=-1)
    rgh[half:, half:] = 0.64 + groove * 0.18
    hgt[half:, half:] = 0.54 + border * 0.22 - groove * 0.26

    # Q3 (BL): Royal crimson silk Ngự Đạo carpet with ornate gold borders
    cu, cv = u[:half, :half] * 2.0, v[:half, :half] * 2.0
    nc = fbm(cu * 24.0, cv * 24.0, 4.9)
    gold_b = ((cu > 0.04) & (cu < 0.12)) | ((cu > 0.88) & (cu < 0.96)) | ((cu > 0.15) & (cu < 0.18)) | ((cu > 0.82) & (cu < 0.85))
    motif = (np.abs(cu - 0.5) < 0.17) & (np.abs(((cv * 5.0) % 1.0) - 0.5) < 0.09)
    cr = np.where(gold_b, 0.86, np.where(motif, 0.76, 0.60 + (nc - 0.5) * 0.06))
    cg = np.where(gold_b, 0.68, np.where(motif, 0.48, 0.10 + (nc - 0.5) * 0.02))
    cb = np.where(gold_b, 0.22, np.where(motif, 0.15, 0.11 + (nc - 0.5) * 0.02))
    alb[:half, :half, :3] = np.stack([cr, cg, cb], axis=-1)
    rgh[:half, :half] = np.where(gold_b | motif, 0.40, 0.86)
    met[:half, :half] = np.where(gold_b, 0.48, 0.0)
    hgt[:half, :half] = np.where(gold_b | motif, 0.66, 0.50)

    # Q4 (BR): Left = gilded bronze dragon runner relief, Right = dark weathered embankment stone / timber
    wu, wv = (u[:half, half:] - 0.5) * 2.0, v[:half, half:] * 2.0
    nw = fbm(wu * 18.0, wv * 18.0, 7.1)
    is_gold_panel = wu < 0.52
    scroll = np.sin(wu * 36.0 + np.cos(wv * 28.0) * 1.4) * 0.5 + 0.5
    gr = np.where(is_gold_panel, 0.72 + scroll * 0.18, 0.42 + (nw - 0.5) * 0.10)
    gg = np.where(is_gold_panel, 0.56 + scroll * 0.15, 0.40 + (nw - 0.5) * 0.09)
    gb = np.where(is_gold_panel, 0.20 + scroll * 0.08, 0.37 + (nw - 0.5) * 0.08)
    alb[:half, half:, :3] = np.stack([gr, gg, gb], axis=-1)
    rgh[:half, half:] = np.where(is_gold_panel, 0.34 + (1.0 - scroll) * 0.14, 0.76)
    met[:half, half:] = np.where(is_gold_panel, 0.62, 0.0)
    hgt[:half, half:] = np.where(is_gold_panel, 0.45 + scroll * 0.35, 0.50 + (nw - 0.5) * 0.18)

    rgh_rgba = np.ones((size, size, 4), dtype=np.float32)
    rgh_rgba[..., :3] = rgh[..., None]
    met_rgba = np.ones((size, size, 4), dtype=np.float32)
    met_rgba[..., :3] = met[..., None]
    nrm_rgba = compute_heightfield_normal(hgt, 2.8)
    return (
        save_img("spine_atlas_secondary_albedo", alb, os.path.join(tex_dir, "spine_albedo.png"), "sRGB"),
        save_img("spine_atlas_secondary_rough", rgh_rgba, os.path.join(tex_dir, "spine_rough.png"), "Non-Color"),
        save_img("spine_atlas_secondary_metal", met_rgba, os.path.join(tex_dir, "spine_metal.png"), "Non-Color"),
        save_img("spine_atlas_secondary_normal", nrm_rgba, os.path.join(tex_dir, "spine_normal.png"), "Non-Color"),
    )


def generate_snow_pbr(tex_dir):
    os.makedirs(tex_dir, exist_ok=True)
    size = 1024
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    u, v = xx / size, yy / size
    drift = (
        0.45 * np.sin(u * 4.0 * math.pi + v * 2.0 * math.pi)
        + 0.35 * np.cos(u * 6.0 * math.pi - v * 8.0 * math.pi + 1.1)
        + 0.20 * np.sin(u * 14.0 * math.pi + v * 12.0 * math.pi - 0.5)
    ) * 0.5 + 0.5
    alb = np.ones((size, size, 4), dtype=np.float32)
    alb[..., 0] = 0.78 + drift * 0.14
    alb[..., 1] = 0.85 + drift * 0.10
    alb[..., 2] = 0.92 + drift * 0.06
    rgh = np.ones((size, size, 4), dtype=np.float32)
    rgh[..., :3] = (0.74 - drift * 0.16)[..., None]
    nrm = compute_heightfield_normal(drift, 1.8)
    return (
        save_img("snow_albedo", alb, os.path.join(tex_dir, "snow_albedo.png"), "sRGB"),
        save_img("snow_roughness", rgh, os.path.join(tex_dir, "snow_roughness.png"), "Non-Color"),
        save_img("snow_normal", nrm, os.path.join(tex_dir, "snow_normal.png"), "Non-Color"),
    )


def build_pbr_mat(name, alb, rgh=None, met=None, nrm=None, nrm_str=0.9, spec=0.45):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = spec
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    if alb:
        t = nt.nodes.new("ShaderNodeTexImage"); t.image = alb; t.image.colorspace_settings.name = "sRGB"
        nt.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])
    if met:
        t = nt.nodes.new("ShaderNodeTexImage"); t.image = met; t.image.colorspace_settings.name = "Non-Color"
        nt.links.new(t.outputs["Color"], bsdf.inputs["Metallic"])
    if rgh:
        t = nt.nodes.new("ShaderNodeTexImage"); t.image = rgh; t.image.colorspace_settings.name = "Non-Color"
        nt.links.new(t.outputs["Color"], bsdf.inputs["Roughness"])
    if nrm:
        t = nt.nodes.new("ShaderNodeTexImage"); t.image = nrm; t.image.colorspace_settings.name = "Non-Color"
        nm = nt.nodes.new("ShaderNodeNormalMap"); nm.inputs["Strength"].default_value = nrm_str
        nt.links.new(t.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def load_tex(tex_dir, name, cs, prefix):
    p = os.path.join(tex_dir, name)
    if not os.path.exists(p):
        return None
    img = bpy.data.images.load(p)
    img.name = f"{prefix}_{name}"
    img.colorspace_settings.name = cs
    img.pack()
    return img


def import_meshy(fbx_path, tex_dir, mat_name, prefix, target_height, yaw_deg=0.0):
    bpy.ops.import_scene.fbx(filepath=fbx_path)
    meshes = [o for o in bpy.context.selected_objects if o.type == "MESH"]
    for o in list(bpy.context.selected_objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    if len(meshes) > 1:
        bpy.ops.object.select_all(action="DESELECT")
        for o in meshes:
            o.select_set(True)
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.object.join()
        obj = bpy.context.view_layer.objects.active
    else:
        obj = meshes[0]
    bpy.context.view_layer.update()
    obj.data.transform(obj.matrix_world.copy())
    obj.matrix_world = Matrix.Identity(4)
    if yaw_deg != 0.0:
        obj.data.transform(Matrix.Rotation(math.radians(yaw_deg), 4, "Z"))
    pts = [v.co.copy() for v in obj.data.vertices]
    h = max(max(v.z for v in pts) - min(v.z for v in pts), 1e-4)
    obj.data.transform(Matrix.Scale(target_height / h, 4))
    pts = [v.co.copy() for v in obj.data.vertices]
    cx = 0.5 * (min(v.x for v in pts) + max(v.x for v in pts))
    cy = 0.5 * (min(v.y for v in pts) + max(v.y for v in pts))
    z0 = min(v.z for v in pts)
    obj.data.transform(Matrix.Translation(Vector((-cx, -cy, -z0))))
    obj.data.update()

    mat = build_pbr_mat(
        mat_name,
        load_tex(tex_dir, "base_color.png", "sRGB", prefix),
        load_tex(tex_dir, "roughness.png", "Non-Color", prefix),
        load_tex(tex_dir, "metallic.png", "Non-Color", prefix),
        load_tex(tex_dir, "normal.png", "Non-Color", prefix),
    )
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


UV_MARBLE = (0.02, 0.52, 0.48, 0.98)
UV_RELIEF = (0.52, 0.52, 0.98, 0.98)
UV_CARPET = (0.01, 0.02, 0.49, 0.48)
UV_GOLD = (0.52, 0.02, 0.74, 0.48)
UV_STONE = (0.78, 0.02, 0.98, 0.48)


def add_uv_box(bm, uv_layer, center, size, rect):
    cx, cy, cz = center
    sx, sy, sz = size
    u0, v0, u1, v1 = rect
    g = bmesh.ops.create_cube(bm, size=1.0)
    verts = g["verts"]
    bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=verts)
    bmesh.ops.translate(bm, vec=(cx, cy, cz), verts=verts)
    for f in {f for v in verts for f in v.link_faces}:
        for lp in f.loops:
            n = f.normal
            co = lp.vert.co
            if abs(n.z) > 0.7:
                tu = (co.x - (cx - sx * 0.5)) / max(sx, 1e-4)
                tv = (co.y - (cy - sy * 0.5)) / max(sy, 1e-4)
            elif abs(n.y) > 0.7:
                tu = (co.x - (cx - sx * 0.5)) / max(sx, 1e-4)
                tv = (co.z - (cz - sz * 0.5)) / max(sz, 1e-4)
            else:
                tu = (co.y - (cy - sy * 0.5)) / max(sy, 1e-4)
                tv = (co.z - (cz - sz * 0.5)) / max(sz, 1e-4)
            lp[uv_layer].uv = (u0 + (u1 - u0) * max(0.0, min(1.0, tu)), v0 + (v1 - v0) * max(0.0, min(1.0, tv)))


def add_balustrade(bm, uv_layer, p0, p1, z_base, snow_list=None, h=0.32):
    x0, y0 = p0
    x1, y1 = p1
    dx, dy = x1 - x0, y1 - y0
    ln = math.hypot(dx, dy)
    if ln < 0.2:
        return
    is_x = abs(dx) >= abs(dy)
    n_p = max(1, int(round(ln / 0.85)))
    for i in range(n_p):
        t = (i + 0.5) / n_p
        px, py = x0 + dx * t, y0 + dy * t
        pl = ln / n_p - 0.09
        add_uv_box(bm, uv_layer, (px, py, z_base + h * 0.44), (pl, 0.08, h * 0.88) if is_x else (0.08, pl, h * 0.88), UV_RELIEF)
        add_uv_box(bm, uv_layer, (px, py, z_base + h + 0.025), (pl + 0.03, 0.13, 0.05) if is_x else (0.13, pl + 0.03, 0.05), UV_MARBLE)
    for i in range(n_p + 1):
        t = i / n_p
        px, py = x0 + dx * t, y0 + dy * t
        add_uv_box(bm, uv_layer, (px, py, z_base + h * 0.62), (0.13, 0.13, h * 1.24), UV_MARBLE)
        add_uv_box(bm, uv_layer, (px, py, z_base + h * 1.32), (0.10, 0.10, 0.08), UV_RELIEF)
    if snow_list is not None:
        snow_list.append((p0, p1, z_base + h + 0.05, 0.13, 0.03))


def add_stone_lantern(bm, uv_layer, x, y, z0):
    add_uv_box(bm, uv_layer, (x, y, z0 + 0.12), (0.28, 0.28, 0.24), UV_STONE)
    add_uv_box(bm, uv_layer, (x, y, z0 + 0.40), (0.16, 0.16, 0.34), UV_RELIEF)
    add_uv_box(bm, uv_layer, (x, y, z0 + 0.63), (0.19, 0.19, 0.14), UV_GOLD)
    add_uv_box(bm, uv_layer, (x, y, z0 + 0.74), (0.30, 0.30, 0.08), UV_STONE)
    add_uv_box(bm, uv_layer, (x, y, z0 + 0.82), (0.10, 0.10, 0.09), UV_STONE)


def add_circular_dais(bm, uv_layer, cx, cy, z_top=0.56, r_top=1.82, segs=32, snow_list=None):
    """Build EMPTY flat-topped Central Circular Dais (hosts Tháp Thí Luyện) with carved rim & pedestal pier."""
    # Fluted stone base column down into lotus pond (z=0.0..z_top-0.14)
    for r0, r1, zb, zt, rect in [
        (r_top * 0.44, r_top * 0.36, 0.0, z_top - 0.18, UV_STONE),
        (r_top * 0.78, r_top * 0.96, z_top - 0.22, z_top - 0.08, UV_STONE),
        (r_top, r_top, z_top - 0.08, z_top, UV_RELIEF),
    ]:
        ring_b = [bm.verts.new((cx + r0 * math.cos(2 * math.pi * i / segs), cy + r0 * math.sin(2 * math.pi * i / segs), zb)) for i in range(segs)]
        ring_t = [bm.verts.new((cx + r1 * math.cos(2 * math.pi * i / segs), cy + r1 * math.sin(2 * math.pi * i / segs), zt)) for i in range(segs)]
        for i in range(segs):
            j = (i + 1) % segs
            f = bm.faces.new((ring_b[i], ring_b[j], ring_t[j], ring_t[i]))
            f.smooth = True
            u0, v0, u1, v1 = rect
            for lp, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                lp[uv_layer].uv = uv
    # Flat clean circular top deck (exact flat landing for Tháp Thí Luyện!)
    top_ring = [bm.verts.new((cx + (r_top - 0.04) * math.cos(2 * math.pi * i / segs), cy + (r_top - 0.04) * math.sin(2 * math.pi * i / segs), z_top)) for i in range(segs)]
    c_v = bm.verts.new((cx, cy, z_top))
    for i in range(0, segs, 2):
        j, k = (i + 1) % segs, (i + 2) % segs
        f = bm.faces.new((top_ring[i], top_ring[j], top_ring[k], c_v))
        u0, v0, u1, v1 = UV_MARBLE
        for lp in f.loops:
            lp[uv_layer].uv = (u0 + (u1 - u0) * ((lp.vert.co.x - cx + r_top) / (2 * r_top)), v0 + (v1 - v0) * ((lp.vert.co.y - cy + r_top) / (2 * r_top)))
    # Bottom cap so orbiting below is closed
    bot_ring = [bm.verts.new((cx + (r_top * 0.44) * math.cos(2 * math.pi * i / segs), cy + (r_top * 0.44) * math.sin(2 * math.pi * i / segs), 0.0)) for i in range(segs)]
    cb = bm.verts.new((cx, cy, 0.0))
    for i in range(0, segs, 2):
        j, k = (i + 1) % segs, (i + 2) % segs
        f = bm.faces.new((bot_ring[k], bot_ring[j], bot_ring[i], cb))
        for lp in f.loops:
            lp[uv_layer].uv = ((UV_STONE[0] + UV_STONE[2]) * 0.5, (UV_STONE[1] + UV_STONE[3]) * 0.5)
    # Subtle raised outer rim ring snow
    if snow_list is not None:
        snow_list.append(("ring", (cx, cy), r_top - 0.14, r_top - 0.02, z_top, 0.03))


def add_arched_bridge(bm, uv_layer, p0, p1, width, z_end, z_crown, axis="X", gold_runner=False, snow_list=None):
    n_seg = 10
    x0, y0 = p0
    x1, y1 = p1
    for i in range(n_seg):
        t0, t1 = i / n_seg, (i + 1) / n_seg
        tm = 0.5 * (t0 + t1)
        arch = math.sin(tm * math.pi)
        z_top = z_end + (z_crown - z_end) * arch
        z_bot = max(0.0, z_top - (0.34 - 0.16 * arch))
        cx = x0 + (x1 - x0) * tm
        cy = y0 + (y1 - y0) * tm
        sx = abs(x1 - x0) / n_seg + 0.02 if axis == "X" else width
        sy = width if axis == "X" else abs(y1 - y0) / n_seg + 0.02
        add_uv_box(bm, uv_layer, (cx, cy, 0.5 * (z_top + z_bot)), (sx, sy, max(0.14, z_top - z_bot)), UV_MARBLE)
        if gold_runner:
            gsx = sx if axis == "X" else width * 0.42
            gsy = width * 0.42 if axis == "X" else sy
            add_uv_box(bm, uv_layer, (cx, cy, z_top + 0.015), (gsx, gsy, 0.03), UV_GOLD)
        # Side balustrades stepped cleanly along arch
        for s in (-1.0, 1.0):
            bx = cx if axis == "X" else cx + s * (width * 0.5 - 0.06)
            by = cy + s * (width * 0.5 - 0.06) if axis == "X" else cy
            bsx = sx if axis == "X" else 0.10
            bsy = 0.10 if axis == "X" else sy
            add_uv_box(bm, uv_layer, (bx, by, z_top + 0.16), (bsx, bsy, 0.30), UV_RELIEF)
            if snow_list is not None and i % 2 == 0:
                snow_list.append(((bx - bsx * 0.4, by), (bx + bsx * 0.4, by), z_top + 0.32, 0.11, 0.028))


def add_banner_pole(bm, uv_layer, x, y, z0):
    add_uv_box(bm, uv_layer, (x, y, z0 + 0.10), (0.20, 0.20, 0.20), UV_STONE)
    add_uv_box(bm, uv_layer, (x, y, z0 + 1.02), (0.06, 0.06, 1.75), UV_STONE)
    add_uv_box(bm, uv_layer, (x, y, z0 + 1.94), (0.11, 0.11, 0.11), UV_GOLD)
    add_uv_box(bm, uv_layer, (x + 0.34, y, z0 + 1.66), (0.64, 0.03, 0.28), UV_CARPET)


def build_snow_overlay(snow_list, mat_snow):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for entry in snow_list:
        if entry[0] == "ring":
            _, (cx, cy), r_in, r_out, zb, thick = entry
            segs = 28
            for i in range(segs):
                a0, a1 = 2 * math.pi * i / segs, 2 * math.pi * (i + 1) / segs
                p0 = bm.verts.new((cx + r_in * math.cos(a0), cy + r_in * math.sin(a0), zb + 0.008))
                p1 = bm.verts.new((cx + r_out * math.cos(a0), cy + r_out * math.sin(a0), zb + 0.008))
                p2 = bm.verts.new((cx + r_out * math.cos(a1), cy + r_out * math.sin(a1), zb + 0.008))
                p3 = bm.verts.new((cx + r_in * math.cos(a1), cy + r_in * math.sin(a1), zb + 0.008))
                f = bm.faces.new((p0, p1, p2, p3))
                f.smooth = True
                for lp in f.loops:
                    lp[uv_layer].uv = (lp.vert.co.x * 0.3, lp.vert.co.y * 0.3)
        elif len(entry) == 5 and isinstance(entry[0], tuple):
            p0, p1, zb, w, thick = entry
            x0, y0 = p0
            x1, y1 = p1
            dx, dy = x1 - x0, y1 - y0
            ln = max(1e-4, math.hypot(dx, dy))
            nx, ny = -dy / ln * w * 0.5, dx / ln * w * 0.5
            v0 = bm.verts.new((x0 - nx, y0 - ny, zb))
            v1 = bm.verts.new((x1 - nx, y1 - ny, zb))
            v2 = bm.verts.new((x1 + nx, y1 + ny, zb))
            v3 = bm.verts.new((x0 + nx, y0 + ny, zb))
            v4 = bm.verts.new((x0 - nx * 0.85, y0 - ny * 0.85, zb + thick))
            v5 = bm.verts.new((x1 - nx * 0.85, y1 - ny * 0.85, zb + thick))
            v6 = bm.verts.new((x1 + nx * 0.85, y1 + ny * 0.85, zb + thick))
            v7 = bm.verts.new((x0 + nx * 0.85, y0 + ny * 0.85, zb + thick))
            for fverts in ((v4, v5, v6, v7), (v0, v1, v5, v4), (v2, v3, v7, v6)):
                f = bm.faces.new(fverts)
                f.smooth = True
                for lp in f.loops:
                    lp[uv_layer].uv = (lp.vert.co.x * 0.35, lp.vert.co.y * 0.35)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("CeremonialSpine_SnowCore_Mesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("CeremonialSpine_SnowCore", me)
    obj.data.materials.append(mat_snow)
    return obj


def stitch_sheet(paths, cols, rows, cw, ch, out_path):
    sheet = np.full((rows * ch, cols * cw, 4), 0.38, dtype=np.float32)
    sheet[..., 3] = 1.0
    for idx, vp in enumerate(paths):
        r, c = idx // cols, idx % cols
        img = bpy.data.images.load(vp)
        px = np.empty(cw * ch * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        y_end = (rows - r) * ch
        sheet[y_end - ch:y_end, c * cw:(c + 1) * cw, :] = px.reshape((ch, cw, 4))
        bpy.data.images.remove(img)
    out = bpy.data.images.new(os.path.basename(out_path), width=cols * cw, height=rows * ch, alpha=True)
    out.pixels.foreach_set(sheet.ravel())
    out.filepath_raw = out_path
    out.file_format = "PNG"
    out.save()
    bpy.data.images.remove(out)


def setup_qa(samples):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = samples
    sc.cycles.use_denoising = False
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.exposure = 0.25
    w = bpy.data.worlds.new("QAWorld"); sc.world = w; w.use_nodes = True
    w.node_tree.nodes["Background"].inputs["Color"].default_value = (0.38, 0.41, 0.46, 1.0)
    lights = []
    for n, rot, e in [("K", (50, 0, -35), 2.8), ("F", (65, 0, 145), 1.6), ("R", (40, 0, 15), 1.2)]:
        ld = bpy.data.lights.new(n, "SUN"); ld.energy = e
        lo = bpy.data.objects.new(n, ld); lo.rotation_euler = tuple(math.radians(a) for a in rot)
        sc.collection.objects.link(lo); lights.append(lo)
    cd = bpy.data.cameras.new("QACam"); cd.type = "ORTHO"
    co = bpy.data.objects.new("QACam", cd); sc.collection.objects.link(co); sc.camera = co
    return co, lights


def render_sheet(cam, vis, all_o, views, cw, ch, cols, rows, out_p, pre):
    for o in all_o:
        o.hide_render = o not in vis
    pts = [o.matrix_world @ Vector(c) for o in vis for c in o.bound_box]
    bmin = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    bmax = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    ctr = 0.5 * (bmin + bmax)
    span = max(bmax.x - bmin.x, bmax.y - bmin.y, bmax.z - bmin.z)
    sc = bpy.context.scene; sc.render.resolution_x = cw; sc.render.resolution_y = ch
    ps = []
    for lbl, dvec, sm in views:
        cam.data.ortho_scale = span * sm
        cam.location = ctr + dvec.normalized() * (span * 2.5)
        cam.rotation_euler = (ctr - cam.location).to_track_quat("-Z", "Y").to_euler()
        vp = f"{pre}_{lbl}.png"
        sc.render.filepath = vp
        bpy.ops.render.render(write_still=True)
        ps.append(vp)
    stitch_sheet(ps, cols, rows, cw, ch, out_p)


def dup_dec_tri(src, name, target, parent):
    d = src.copy(); d.data = src.data.copy(); d.name = name; d.data.name = f"{name}_Mesh"
    bpy.context.scene.collection.objects.link(d)
    ct = mesh_poly_stats(d)["est_tris"]
    if target and ct > target:
        m = d.modifiers.new("Dec", "DECIMATE"); m.decimate_type = "COLLAPSE"; m.ratio = max(0.06, min(0.99, target / float(ct)))
        bpy.ops.object.select_all(action="DESELECT"); d.select_set(True); bpy.context.view_layer.objects.active = d
        bpy.ops.object.modifier_apply(modifier=m.name)
    t = d.modifiers.new("Tri", "TRIANGULATE"); t.quad_method = "SHORTEST_DIAGONAL"
    bpy.ops.object.select_all(action="DESELECT"); d.select_set(True); bpy.context.view_layer.objects.active = d
    bpy.ops.object.modifier_apply(modifier=t.name)
    d.data.validate(clean_customdata=False)
    d.parent = parent; d.matrix_parent_inverse = parent.matrix_world.inverted()
    return d


def main():
    args = parse_cli_args()
    os.makedirs(os.path.dirname(os.path.abspath(args.out_blend)), exist_ok=True)
    os.makedirs(args.qa_dir, exist_ok=True)
    tex_dir = os.path.join(args.qa_dir, "generated_textures")
    bpy.ops.wm.read_factory_settings(use_empty=True)

    col_core = ensure_collection("Core")
    col_snow = ensure_collection("SnowCore")

    a_alb, a_rgh, a_met, a_nrm = generate_spine_atlas_pbr(tex_dir)
    mat_spine = build_pbr_mat("Mat_Spine_Secondary_Atlas", a_alb, a_rgh, a_met, a_nrm)
    s_alb, s_rgh, s_nrm = generate_snow_pbr(tex_dir)
    mat_snow = build_pbr_mat("Mat_Spine_Snow", s_alb, s_rgh, None, s_nrm, 0.65, 0.52)

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    snow_list = []

    # Shifted cleanly so kit center (0, 0) corresponds to citadelLocal [0, 0, +2.0] (Blender y_off=+2.0)
    # 1. SW Gate Plaza (y: -6.2 .. -3.8)
    add_uv_box(bm, uv_layer, (0.0, -5.0, 0.12), (5.6, 2.4, 0.24), UV_MARBLE)
    add_balustrade(bm, uv_layer, (-2.75, -6.1), (-1.45, -6.1), 0.24, snow_list)
    add_balustrade(bm, uv_layer, (1.45, -6.1), (2.75, -6.1), 0.24, snow_list)
    add_stone_lantern(bm, uv_layer, -1.35, -5.8, 0.24)
    add_stone_lantern(bm, uv_layer, 1.35, -5.8, 0.24)
    add_stone_lantern(bm, uv_layer, -1.45, -4.0, 0.24)
    add_stone_lantern(bm, uv_layer, 1.45, -4.0, 0.24)
    # Snow wings on gate plaza leaving central walk clear
    snow_list.append(((-2.5, -5.0), (-1.2, -5.0), 0.24, 1.8, 0.03))
    snow_list.append(((1.2, -5.0), (2.5, -5.0), 0.24, 1.8, 0.03))

    # 2. Cruciform Lotus Canal Bridge (hub centered at (0, -2.6) -> hosts Tướng Đài!)
    add_uv_box(bm, uv_layer, (0.0, -2.6, 0.14), (2.6, 2.4, 0.28), UV_MARBLE)
    add_uv_box(bm, uv_layer, (0.0, -3.95, 0.13), (1.7, 0.30, 0.26), UV_MARBLE)
    add_uv_box(bm, uv_layer, (0.0, -1.3, 0.20), (1.6, 0.8, 0.40), UV_MARBLE)
    # NW & SE arched side bridges over lotus canal
    add_arched_bridge(bm, uv_layer, (-4.5, -2.6), (-1.25, -2.6), 1.35, 0.24, 0.62, axis="X", gold_runner=False, snow_list=snow_list)
    add_arched_bridge(bm, uv_layer, (1.25, -2.6), (4.5, -2.6), 1.35, 0.24, 0.62, axis="X", gold_runner=False, snow_list=snow_list)
    # Canal embankment stone curbs framing the lotus canal
    for cy_c in (-3.85, -1.35):
        for sx0, sx1 in ((-4.6, -1.35), (1.35, 4.6)):
            add_uv_box(bm, uv_layer, (0.5 * (sx0 + sx1), cy_c, 0.11), (abs(sx1 - sx0), 0.26, 0.22), UV_STONE)
            add_balustrade(bm, uv_layer, (sx0, cy_c), (sx1, cy_c), 0.22, snow_list, h=0.22)

    # 3. EMPTY Central Circular Dais (center (0, +0.3), flat top z=0.56 -> hosts Tháp Thí Luyện!)
    add_circular_dais(bm, uv_layer, 0.0, 0.3, z_top=0.56, r_top=1.82, segs=32, snow_list=snow_list)

    # 4. Gilded Dragon-Runner Arched Bridge (from Dais y=+2.0 to Sunken Forecourt y=+3.5)
    add_arched_bridge(bm, uv_layer, (0.0, 1.85), (0.0, 3.65), 1.65, 0.54, 0.96, axis="Y", gold_runner=True, snow_list=snow_list)

    # 5. Sunken Forecourt (x: -3.2..+3.2, y: 3.5..5.0, z=0.84) + side retaining walls + banners
    add_uv_box(bm, uv_layer, (0.0, 4.25, 0.42), (6.4, 1.55, 0.84), UV_MARBLE)
    add_uv_box(bm, uv_layer, (0.0, 3.48, 0.42), (6.6, 0.14, 0.84), UV_STONE)
    add_balustrade(bm, uv_layer, (-3.15, 3.55), (-0.90, 3.55), 0.84, snow_list)
    add_balustrade(bm, uv_layer, (0.90, 3.55), (3.15, 3.55), 0.84, snow_list)
    add_banner_pole(bm, uv_layer, -1.25, 3.85, 0.84)
    add_banner_pole(bm, uv_layer, 1.25, 3.85, 0.84)
    snow_list.append(((-3.0, 4.35), (-1.45, 4.35), 0.84, 1.2, 0.03))
    snow_list.append(((1.45, 4.35), (3.0, 4.35), 0.84, 1.2, 0.03))

    # 6. Crimson-carpeted Ngự Đạo Ceremonial Staircase rising from z=0.84 (y=4.1) to Upper Terrace z=1.44 (y=5.65)
    n_steps = 8
    for i in range(n_steps):
        frac = (i + 1) / n_steps
        sz = 0.84 + 0.60 * frac
        sy = 4.10 + 1.55 * ((i + 0.5) / n_steps)
        sd = 1.55 / n_steps + 0.03
        add_uv_box(bm, uv_layer, (0.0, sy, 0.5 * (0.84 + sz)), (2.25, sd, max(0.05, sz - 0.84)), UV_MARBLE)
        # Royal crimson carpet overlay (kept snow-free in winter!)
        add_uv_box(bm, uv_layer, (0.0, sy, sz + 0.015), (1.08, sd + 0.01, 0.03), UV_CARPET)
    # Carved marble flanking cheek walls
    for side in (-1.0, 1.0):
        add_uv_box(bm, uv_layer, (side * 1.24, 4.88, 1.18), (0.22, 1.65, 0.72), UV_RELIEF)
        snow_list.append(((side * 1.24, 4.10), (side * 1.24, 5.65), 1.54, 0.20, 0.032))
    # Upper flanking terrace stair landings connecting smoothly to side wings
    for side in (-1.0, 1.0):
        for j in range(4):
            sz = 0.84 + 0.60 * ((j + 1) / 4.0)
            sy = 4.35 + 1.30 * ((j + 0.5) / 4.0)
            add_uv_box(bm, uv_layer, (side * 2.72, sy, 0.5 * (0.84 + sz)), (0.95, 0.36, max(0.05, sz - 0.84)), UV_MARBLE)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    spine_me = bpy.data.meshes.new("CeremonialSpine_Arch_Mesh")
    bm.to_mesh(spine_me); bm.free()
    spine_obj = bpy.data.objects.new("CeremonialSpine_Arch", spine_me)
    spine_obj.data.materials.append(mat_spine)
    link_exclusively(spine_obj, col_core)

    # 7. Import Meshy twin Bronze Qilin guardian statues (SW Gate Plaza flanking ±1.85, -4.55)
    qilin_l = import_meshy(args.qilin_fbx, args.qilin_tex_dir, "Mat_Spine_Qilin", "qilin", target_height=1.18, yaw_deg=180.0)
    qilin_l.name = "Qilin_NW"
    qilin_l.location = (-1.85, -4.65, 0.24)
    link_exclusively(qilin_l, col_core)

    qilin_r = qilin_l.copy(); qilin_r.data = qilin_l.data.copy()
    qilin_r.name = "Qilin_SE"
    qilin_r.location = (1.85, -4.65, 0.24)
    qilin_r.scale = (-1.0, 1.0, 1.0)
    link_exclusively(qilin_r, col_core)
    bpy.ops.object.select_all(action="DESELECT"); qilin_r.select_set(True); bpy.context.view_layer.objects.active = qilin_r
    bpy.ops.object.transform_apply(scale=True)

    # 8. Import Meshy twin Imperial War Drums (flanking sunken forecourt ±2.05, 4.15)
    drum_l = import_meshy(args.drum_fbx, args.drum_tex_dir, "Mat_Spine_Secondary_WarDrum", "drum", target_height=0.82, yaw_deg=180.0)
    drum_l.name = "WarDrum_NW"
    drum_l.location = (-2.05, 4.15, 0.84)
    link_exclusively(drum_l, col_core)

    drum_r = drum_l.copy(); drum_r.data = drum_l.data.copy()
    drum_r.name = "WarDrum_SE"
    drum_r.location = (2.05, 4.15, 0.84)
    link_exclusively(drum_r, col_core)

    snow_obj = build_snow_overlay(snow_list, mat_snow)
    link_exclusively(snow_obj, col_snow)

    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(args.out_blend))
    print(f"Saved editable quad .blend: {args.out_blend}")

    cam, lights = setup_qa(args.samples)
    core_objs = [spine_obj, qilin_l, qilin_r, drum_l, drum_r]
    all_objs = core_objs + [snow_obj]
    render_sheet(cam, core_objs, all_objs, [
        ("front", Vector((0, -1, 0.42)), 1.18),
        ("back", Vector((0, 1, 0.42)), 1.18),
        ("left", Vector((-1, 0, 0.42)), 1.18),
        ("right", Vector((1, 0, 0.42)), 1.18),
        ("top", Vector((0, -0.01, 1.0)), 1.32),
        ("iso", Vector((-0.85, -1.0, 0.72)), 1.30),
    ], 460, 340, 3, 2, os.path.join(args.qa_dir, "qa_ceremonial_spine_snow_off.png"), os.path.join(args.qa_dir, "_off"))
    render_sheet(cam, all_objs, all_objs, [
        ("iso", Vector((-0.85, -1.0, 0.72)), 1.30),
        ("iso_ne", Vector((0.85, 1.0, 0.72)), 1.30),
        ("front", Vector((0, -1, 0.35)), 1.20),
        ("top", Vector((0, -0.01, 1.0)), 1.32),
    ], 512, 384, 2, 2, os.path.join(args.qa_dir, "qa_ceremonial_spine_winter_full.png"), os.path.join(args.qa_dir, "_win"))

    if args.skip_export:
        return
    bpy.data.objects.remove(cam, do_unlink=True)
    for lo in lights:
        bpy.data.objects.remove(lo, do_unlink=True)

    copies = []
    for o in core_objs:
        c = o.copy(); c.data = o.data.copy(); bpy.context.scene.collection.objects.link(c)
        c.data.transform(o.matrix_world.copy()); c.matrix_world = Matrix.Identity(4)
        copies.append(c)
    bpy.ops.object.select_all(action="DESELECT")
    for c in copies:
        c.select_set(True)
    bpy.context.view_layer.objects.active = copies[0]
    bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active

    export_objs = []
    for lname, (bc, bs) in [
        ("LOD0_High", (28000, 1200)),
        ("LOD1_Medium", (12500, 600)),
        ("LOD2_Low", (4800, 260)),
    ]:
        e = bpy.data.objects.new(lname, None); bpy.context.scene.collection.objects.link(e); export_objs.append(e)
        cl = dup_dec_tri(joined, f"{lname}_Core", bc, e)
        sl = dup_dec_tri(snow_obj, f"{lname}_SnowCore", bs, e)
        print(f"LOD {lname}: Core={mesh_poly_stats(cl)['est_tris']}, SnowCore={mesh_poly_stats(sl)['est_tris']}")
        export_objs.extend([cl, sl])

    for o in all_objs + [joined]:
        bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in export_objs:
        o.select_set(True)
    os.makedirs(os.path.dirname(os.path.abspath(args.out_glb)), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(args.out_glb), export_format="GLB", use_selection=True,
        export_yup=True, export_apply=True, export_texcoords=True, export_normals=True,
        export_materials="EXPORT", export_lights=False, export_cameras=False,
    )
    print(f"Exported raw 3-LOD GLB: {args.out_glb}")


if __name__ == "__main__":
    main()
