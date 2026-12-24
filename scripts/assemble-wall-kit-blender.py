"""Headless Blender 4.0.2 hybrid Concept B 4-sided curtain wall kit assembler.

Combines:
- Meshy T3 quad SW Thành Môn double-tier gatehouse (full hero mesh)
- Meshy T3 quad side gatehouse upper crimson pavilion + cobalt roof (seated atop crisp solid
  procedural ashlar stone arched gate piers for NW Harbor, SE Meadow, and NE Rear gates)
- Coordinate-accurate freestanding 4-sided crenellated stone curtain wall (28.0 × 22.0),
  battered ashlar walls, battlements/merlons, walkway, corner & flanking cobalt-roofed
  watchtowers (with taller N corner 2-tier bastion), NW moat water arch, crimson pennants
- Procedural tileable 1024×1024 wall/roof/wood/flag PBR atlas + snow PBR maps
- Toggleable WallKit4Sided_SnowCore covering all roof slopes, merlons, walkways, and tower caps
- Saves clean editable quad .blend, renders Cycles CPU 6-view + winter QA contact sheets,
  and exports 3-tier triangulated GLB (LOD0_High / LOD1_Medium / LOD2_Low).

Coordinate frame (glTF Y-up after export):
  +Z (Blender -Y) = SW Front Wall (Thành Môn)
  -Z (Blender +Y) = NE Rear Wall (Rear Gatehouse)
  -X (Blender -X) = NW Left Wall (Harbor Gate + Moat Water Arch)
  +X (Blender +X) = SE Right Wall (Meadow Gate)
"""

import argparse
import math
import os
import struct
import sys
import zlib
from collections import deque

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector


def parse_cli_args():
    argv = sys.argv
    raw = argv[argv.index("--") + 1:] if "--" in argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--sw-fbx", required=True)
    parser.add_argument("--sw-tex-dir", required=True)
    parser.add_argument("--side-fbx", required=True)
    parser.add_argument("--side-tex-dir", required=True)
    parser.add_argument("--out-blend", required=True)
    parser.add_argument("--out-glb", required=True)
    parser.add_argument("--qa-dir", required=True)
    parser.add_argument("--samples", type=int, default=16)
    parser.add_argument("--skip-export", action="store_true")
    return parser.parse_args(raw)


def ensure_collection(name, parent=None):
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    target = parent if parent is not None else bpy.context.scene.collection
    target.children.link(col)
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
    nx = -dx * strength
    ny = dy * strength
    nz = np.ones_like(height)
    length = np.sqrt(nx * nx + ny * ny + nz * nz)
    rgba = np.ones((height.shape[0], height.shape[1], 4), dtype=np.float32)
    rgba[..., 0] = (nx / length) * 0.5 + 0.5
    rgba[..., 1] = (ny / length) * 0.5 + 0.5
    rgba[..., 2] = (nz / length) * 0.5 + 0.5
    return rgba


def write_png_rgba(filepath, rgba_float):
    h, w, _ = rgba_float.shape
    flipped = np.flipud(np.clip(rgba_float, 0.0, 1.0))
    u8 = (flipped * 255.0 + 0.5).astype(np.uint8)
    raw = b"".join(b"\x00" + u8[y].tobytes() for y in range(h))

    def chunk(tag, data):
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw, level=6))
        + chunk(b"IEND", b"")
    )
    with open(filepath, "wb") as f:
        f.write(png)


def save_blender_image(name, rgba, filepath, colorspace="sRGB"):
    write_png_rgba(filepath, rgba)
    img = bpy.data.images.load(filepath)
    img.name = name
    img.colorspace_settings.name = colorspace
    img.pack()
    return img


def fbm(px, py, seed=0.0):
    val = (
        0.45 * np.sin(px * 13.7 + py * 7.3 + seed)
        + 0.30 * np.cos(px * 27.1 - py * 19.3 + seed * 1.7)
        + 0.15 * np.sin(px * 53.9 + py * 41.2 - seed * 0.9)
        + 0.10 * np.cos(px * 101.3 - py * 89.7 + seed * 2.3)
    )
    return val * 0.5 + 0.5


def generate_wall_atlas_pbr(tex_out_dir):
    """Generate crisp 1024x1024 PBR atlas:
    Q1 (u<0.5, v>=0.5): Warm pale gray granite ashlar masonry (matches Meshy gate-sw!)
    Q2 (u>=0.5, v>=0.5): Deep cobalt-blue glazed ceramic roof tiles with ridges
    Q3 (u<0.5, v<0.5): Charcoal plinth stone & carved arch trim / flagstone walkway
    Q4 (u>=0.5, v<0.5): Crimson lacquer wood & banner cloth (left half) + aged gold trim (right half)
    """
    os.makedirs(tex_out_dir, exist_ok=True)
    size = 1024
    half = size // 2
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    u = xx / size
    v = yy / size

    albedo = np.ones((size, size, 4), dtype=np.float32)
    rough = np.full((size, size), 0.72, dtype=np.float32)
    metal = np.zeros((size, size), dtype=np.float32)
    height = np.full((size, size), 0.5, dtype=np.float32)

    # Q1: Ashlar granite masonry (row half..size, col 0..half)
    lu = u[half:, :half] * 2.0
    lv = (v[half:, :half] - 0.5) * 2.0
    n1 = fbm(lu * 5.0, lv * 5.0, 1.3)
    n2 = fbm(lu * 22.0, lv * 18.0, 3.7)
    rows = 12.0
    cols = 6.0
    row_idx = np.floor(lv * rows)
    bx = (lu * cols + (row_idx % 2) * 0.5) % 1.0
    by = (lv * rows) % 1.0
    mortar = ((bx < 0.045) | (bx > 0.955) | (by < 0.07) | (by > 0.93)).astype(np.float32)
    # Per-block tone variation matching pale warm gray granite of gate-sw
    block_hash = np.sin(np.floor(lu * cols + (row_idx % 2) * 0.5) * 12.9898 + row_idx * 78.233) * 43758.5453
    block_var = (block_hash - np.floor(block_hash) - 0.5) * 0.10
    weather = (1.0 - lv) * 0.09  # subtle darker ground weathering near base
    stone = 0.72 + block_var + (n1 - 0.5) * 0.09 + (n2 - 0.5) * 0.05 - mortar * 0.24 - weather
    albedo[half:, :half, 0] = stone * 1.01
    albedo[half:, :half, 1] = stone * 0.99
    albedo[half:, :half, 2] = stone * 0.94
    rough[half:, :half] = 0.72 + (1.0 - n2) * 0.15 + mortar * 0.20
    height[half:, :half] = 0.62 - mortar * 0.42 + block_var * 0.5 + (n2 - 0.5) * 0.10

    # Q2: Deep cobalt-blue glazed ceramic roof tiles (row half..size, col half..size)
    ru = (u[half:, half:] - 0.5) * 2.0
    rv = (v[half:, half:] - 0.5) * 2.0
    nr = fbm(ru * 12.0, rv * 12.0, 2.1)
    ribs = np.sin(ru * 2.0 * math.pi * 16.0) * 0.5 + 0.5
    course = (rv * 12.0) % 1.0
    lap = (course < 0.10).astype(np.float32)
    tile_shade = 0.72 + 0.28 * ribs - lap * 0.25 + (nr - 0.5) * 0.10
    albedo[half:, half:, 0] = 0.10 * tile_shade + 0.03
    albedo[half:, half:, 1] = 0.22 * tile_shade + 0.06
    albedo[half:, half:, 2] = 0.48 * tile_shade + 0.10
    rough[half:, half:] = 0.30 + (1.0 - ribs) * 0.16 + lap * 0.28
    metal[half:, half:] = 0.08
    height[half:, half:] = 0.40 + ribs * 0.45 - lap * 0.26

    # Q3: Dark charcoal plinth trim + granite walkway flagstones (row 0..half, col 0..half)
    cu = u[:half, :half] * 2.0
    cv = v[:half, :half] * 2.0
    nc = fbm(cu * 14.0, cv * 14.0, 5.2)
    # Bottom half dark charcoal curb stone, top half pale walkway flagstone
    is_walk = (cv >= 0.5).astype(np.float32)
    fx = (cu * 8.0) % 1.0
    fy = ((cv - 0.5) * 8.0) % 1.0
    fmort = ((fx < 0.05) | (fx > 0.95) | (fy < 0.05) | (fy > 0.95)).astype(np.float32)
    dark_st = 0.31 + (nc - 0.5) * 0.08 - (((cu * 6.0) % 1.0) < 0.04).astype(np.float32) * 0.09
    walk_st = 0.67 + (nc - 0.5) * 0.08 - fmort * 0.18
    s_val = is_walk * walk_st + (1.0 - is_walk) * dark_st
    albedo[:half, :half, 0] = s_val * 0.99
    albedo[:half, :half, 1] = s_val * 0.98
    albedo[:half, :half, 2] = s_val * 0.96
    rough[:half, :half] = 0.68 + (1.0 - nc) * 0.16 + is_walk * fmort * 0.18
    height[:half, :half] = 0.55 - is_walk * fmort * 0.25 + (nc - 0.5) * 0.12

    # Q4: Left half crimson lacquer wood/banner, right half antique gold ridge trim & dark timber
    wu = (u[:half, half:] - 0.5) * 2.0
    wv = v[:half, half:] * 2.0
    nw = fbm(wu * 24.0, wv * 10.0, 8.4)
    is_crimson = (wu < 0.55)
    is_gold = (wu >= 0.55) & (wv >= 0.5)
    # Subtle woodgrain & cloth weave
    grain = np.sin(wv * 60.0 + nw * 4.0) * 0.04
    r_c = np.where(is_crimson, 0.62 + (nw - 0.5) * 0.10 + grain, np.where(is_gold, 0.78 + (nw - 0.5) * 0.08, 0.24 + (nw - 0.5) * 0.05))
    g_c = np.where(is_crimson, 0.14 + (nw - 0.5) * 0.03, np.where(is_gold, 0.64 + (nw - 0.5) * 0.07, 0.15 + (nw - 0.5) * 0.03))
    b_c = np.where(is_crimson, 0.12 + (nw - 0.5) * 0.02, np.where(is_gold, 0.36 + (nw - 0.5) * 0.05, 0.11 + (nw - 0.5) * 0.02))
    albedo[:half, half:, 0] = r_c
    albedo[:half, half:, 1] = g_c
    albedo[:half, half:, 2] = b_c
    rough[:half, half:] = np.where(is_crimson, 0.58 + (1.0 - nw) * 0.16, np.where(is_gold, 0.38, 0.72))
    metal[:half, half:] = np.where(is_gold, 0.55, 0.0)
    height[:half, half:] = 0.5 + grain * 2.0 + (nw - 0.5) * 0.12

    rough_rgba = np.ones((size, size, 4), dtype=np.float32)
    rough_rgba[..., :3] = rough[..., None]
    metal_rgba = np.ones((size, size, 4), dtype=np.float32)
    metal_rgba[..., :3] = metal[..., None]
    nrm_rgba = compute_heightfield_normal(height, strength=2.6)

    return (
        save_blender_image("wall_atlas_secondary_albedo", albedo, os.path.join(tex_out_dir, "wall_atlas_albedo.png"), "sRGB"),
        save_blender_image("wall_atlas_secondary_rough", rough_rgba, os.path.join(tex_out_dir, "wall_atlas_rough.png"), "Non-Color"),
        save_blender_image("wall_atlas_secondary_metal", metal_rgba, os.path.join(tex_out_dir, "wall_atlas_metal.png"), "Non-Color"),
        save_blender_image("wall_atlas_secondary_normal", nrm_rgba, os.path.join(tex_out_dir, "wall_atlas_normal.png"), "Non-Color"),
    )


def generate_snow_pbr_maps(tex_out_dir):
    os.makedirs(tex_out_dir, exist_ok=True)
    size = 1024
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    u = xx / size
    v = yy / size
    drift = (
        0.45 * np.sin(u * 2.0 * math.pi * 2.0 + v * 2.0 * math.pi * 1.0)
        + 0.30 * np.cos(u * 2.0 * math.pi * 3.0 - v * 2.0 * math.pi * 4.0 + 1.2)
        + 0.15 * np.sin(u * 2.0 * math.pi * 7.0 + v * 2.0 * math.pi * 6.0 - 0.5)
        + 0.10 * np.cos(u * 2.0 * math.pi * 13.0 - v * 2.0 * math.pi * 11.0 + 2.1)
    ) * 0.5 + 0.5
    rng = np.random.default_rng(77)
    glint = (rng.random((size, size)).astype(np.float32) > 0.992).astype(np.float32)

    albedo = np.ones((size, size, 4), dtype=np.float32)
    albedo[..., 0] = 0.78 + drift * 0.14
    albedo[..., 1] = 0.85 + drift * 0.10
    albedo[..., 2] = 0.92 + drift * 0.06
    rough = np.clip(0.75 - drift * 0.15 - glint * 0.42, 0.22, 0.85)
    rough_rgba = np.ones((size, size, 4), dtype=np.float32)
    rough_rgba[..., :3] = rough[..., None]
    nrm_rgba = compute_heightfield_normal(drift, strength=1.8)
    return (
        save_blender_image("snow_albedo", albedo, os.path.join(tex_out_dir, "snow_albedo.png"), "sRGB"),
        save_blender_image("snow_roughness", rough_rgba, os.path.join(tex_out_dir, "snow_roughness.png"), "Non-Color"),
        save_blender_image("snow_normal", nrm_rgba, os.path.join(tex_out_dir, "snow_normal.png"), "Non-Color"),
    )


def build_pbr_material(name, img_albedo, img_rough=None, img_metal=None, img_normal=None, normal_strength=0.85, spec_ior=0.45):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (450, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (100, 0)
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = spec_ior
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    if img_albedo is not None:
        t = nt.nodes.new("ShaderNodeTexImage")
        t.location = (-320, 260)
        t.image = img_albedo
        t.image.colorspace_settings.name = "sRGB"
        nt.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])
    if img_metal is not None:
        t = nt.nodes.new("ShaderNodeTexImage")
        t.location = (-320, 20)
        t.image = img_metal
        t.image.colorspace_settings.name = "Non-Color"
        nt.links.new(t.outputs["Color"], bsdf.inputs["Metallic"])
    if img_rough is not None:
        t = nt.nodes.new("ShaderNodeTexImage")
        t.location = (-320, -220)
        t.image = img_rough
        t.image.colorspace_settings.name = "Non-Color"
        nt.links.new(t.outputs["Color"], bsdf.inputs["Roughness"])
    if img_normal is not None:
        t = nt.nodes.new("ShaderNodeTexImage")
        t.location = (-460, -460)
        t.image = img_normal
        t.image.colorspace_settings.name = "Non-Color"
        nrm = nt.nodes.new("ShaderNodeNormalMap")
        nrm.location = (-160, -460)
        nrm.inputs["Strength"].default_value = normal_strength
        nt.links.new(t.outputs["Color"], nrm.inputs["Color"])
        nt.links.new(nrm.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def load_tex_packed(tex_dir, filename, colorspace, prefix):
    p = os.path.join(tex_dir, filename)
    if not os.path.exists(p):
        return None
    img = bpy.data.images.load(p)
    img.name = f"{prefix}_{filename}"
    img.colorspace_settings.name = colorspace
    img.pack()
    return img


def import_meshy_fbx(fbx_path, tex_dir, mat_name, prefix, yaw_deg=0.0):
    bpy.ops.import_scene.fbx(filepath=fbx_path)
    # Remove any non-mesh objects created specifically by this import (lights/cams/empties)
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
    obj.data.update()

    img_b = load_tex_packed(tex_dir, "base_color.png", "sRGB", prefix)
    img_m = load_tex_packed(tex_dir, "metallic.png", "Non-Color", prefix)
    img_r = load_tex_packed(tex_dir, "roughness.png", "Non-Color", prefix)
    img_n = load_tex_packed(tex_dir, "normal.png", "Non-Color", prefix)
    mat = build_pbr_material(mat_name, img_b, img_r, img_m, img_n, normal_strength=0.85, spec_ior=0.45)
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    if hasattr(obj.data, "use_auto_smooth"):
        obj.data.use_auto_smooth = True
        obj.data.auto_smooth_angle = math.radians(48)
    return obj


def crop_upper_pavilion(obj, z_frac_keep=0.50):
    """Trim off the hollow stone base from Meshy gate-side, preserving its crisp crimson pavilion + cobalt roof."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    verts = list(bm.verts)
    z_min = min(v.co.z for v in verts)
    z_max = max(v.co.z for v in verts)
    z_cut = z_min + (z_max - z_min) * z_frac_keep
    # Keep faces whose average Z is >= z_cut (cleanly keeps parapet top/pavilion/roof)
    kill_faces = [f for f in bm.faces if (sum(v.co.z for v in f.verts) / len(f.verts)) < z_cut]
    bmesh.ops.delete(bm, geom=kill_faces, context="FACES")
    loose = [v for v in bm.verts if not v.link_faces]
    if loose:
        bmesh.ops.delete(bm, geom=loose, context="VERTS")
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


# --- UV regions in wall_atlas_pbr (u0, v0, u1, v1) ---
UV_ASHLAR = (0.02, 0.52, 0.48, 0.98)
UV_COBALT = (0.52, 0.52, 0.98, 0.98)
UV_WALK = (0.02, 0.27, 0.48, 0.48)
UV_CURB = (0.02, 0.02, 0.48, 0.23)
UV_CRIMSON = (0.52, 0.02, 0.76, 0.48)
UV_GOLD = (0.79, 0.27, 0.98, 0.48)
UV_TIMBER = (0.79, 0.02, 0.98, 0.23)


def add_uv_box(bm, uv_layer, center, size, uv_rect, tile_scale=0.0):
    cx, cy, cz = center
    sx, sy, sz = size
    u0, v0, u1, v1 = uv_rect
    geom = bmesh.ops.create_cube(bm, size=1.0)
    verts = geom["verts"]
    bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=verts)
    bmesh.ops.translate(bm, vec=(cx, cy, cz), verts=verts)
    faces = list({f for v in verts for f in v.link_faces})
    for f in faces:
        n = f.normal
        for loop in f.loops:
            co = loop.vert.co
            if abs(n.z) > 0.7:
                tu = (co.x - (cx - sx * 0.5)) / max(sx, 1e-4)
                tv = (co.y - (cy - sy * 0.5)) / max(sy, 1e-4)
                if tile_scale > 0:
                    tu = ((co.x - (cx - sx * 0.5)) / tile_scale) % 1.0
                    tv = ((co.y - (cy - sy * 0.5)) / tile_scale) % 1.0
            elif abs(n.y) > 0.7:
                tu = (co.x - (cx - sx * 0.5)) / max(sx, 1e-4)
                tv = (co.z - (cz - sz * 0.5)) / max(sz, 1e-4)
                if tile_scale > 0:
                    tu = ((co.x - (cx - sx * 0.5)) / tile_scale) % 1.0
                    tv = ((co.z - (cz - sz * 0.5)) / tile_scale) % 1.0
            else:
                tu = (co.y - (cy - sy * 0.5)) / max(sy, 1e-4)
                tv = (co.z - (cz - sz * 0.5)) / max(sz, 1e-4)
                if tile_scale > 0:
                    tu = ((co.y - (cy - sy * 0.5)) / tile_scale) % 1.0
                    tv = ((co.z - (cz - sz * 0.5)) / tile_scale) % 1.0
            loop[uv_layer].uv = (u0 + (u1 - u0) * max(0.0, min(1.0, tu)), v0 + (v1 - v0) * max(0.0, min(1.0, tv)))
    return faces


def add_battered_wall_box(bm, uv_layer, p0_xy, p1_xy, z0, z1, thick_bot, thick_top, uv_side, uv_top):
    """Build a single battered stone wall segment running from p0_xy to p1_xy with crisp UVs."""
    x0, y0 = p0_xy
    x1, y1 = p1_xy
    dx, dy = x1 - x0, y1 - y0
    length = math.hypot(dx, dy)
    if length < 0.05:
        return
    ux, uy = dx / length, dy / length
    nx, ny = -uy, ux  # perpendicular normal

    hb = thick_bot * 0.5
    ht = thick_top * 0.5

    v0 = bm.verts.new((x0 - nx * hb, y0 - ny * hb, z0))
    v1 = bm.verts.new((x1 - nx * hb, y1 - ny * hb, z0))
    v2 = bm.verts.new((x1 + nx * hb, y1 + ny * hb, z0))
    v3 = bm.verts.new((x0 + nx * hb, y0 + ny * hb, z0))

    v4 = bm.verts.new((x0 - nx * ht, y0 - ny * ht, z1))
    v5 = bm.verts.new((x1 - nx * ht, y1 - ny * ht, z1))
    v6 = bm.verts.new((x1 + nx * ht, y1 + ny * ht, z1))
    v7 = bm.verts.new((x0 + nx * ht, y0 + ny * ht, z1))

    quads = [
        ((v0, v1, v5, v4), uv_side, length, z1 - z0),
        ((v2, v3, v7, v6), uv_side, length, z1 - z0),
        ((v1, v2, v6, v5), uv_side, thick_bot, z1 - z0),
        ((v3, v0, v4, v7), uv_side, thick_bot, z1 - z0),
        ((v4, v5, v6, v7), uv_top, length, thick_top),
        ((v3, v2, v1, v0), uv_top, length, thick_bot),
    ]
    # Note: keep single UV patch clamped inside uv_rect (subdivided by segments for crisp tiling)
    for verts, rect, _, _ in quads:
        f = bm.faces.new(verts)
        u0, vv0, u1, vv1 = rect
        uvs = [(u0, vv0), (u1, vv0), (u1, vv1), (u0, vv1)]
        for loop, uv in zip(f.loops, uvs):
            loop[uv_layer].uv = uv


def add_wall_segment_with_battlements(bm, uv_layer, p0_xy, p1_xy, wall_h=2.45, t_bot=1.22, t_top=0.98, snow_items=None):
    """Subdivided battered stone curtain wall segment with charcoal base curb, parapet stringcourse, merlons, walkway, and optional pennants."""
    x0, y0 = p0_xy
    x1, y1 = p1_xy
    dx, dy = x1 - x0, y1 - y0
    seg_len = math.hypot(dx, dy)
    if seg_len < 0.25:
        return
    ux, uy = dx / seg_len, dy / seg_len
    nx, ny = -uy, ux  # outward perpendicular when ordered CCW!

    # Subdivide long walls into ~3.0 m bays so ashlar masonry repeats crisply without stretching!
    n_bays = max(1, int(round(seg_len / 3.0)))
    for i in range(n_bays):
        a0 = i / n_bays
        a1 = (i + 1) / n_bays
        pa = (x0 + dx * a0, y0 + dy * a0)
        pb = (x0 + dx * a1, y0 + dy * a1)
        # Charcoal base plinth curb
        add_battered_wall_box(bm, uv_layer, pa, pb, 0.0, 0.26, t_bot + 0.14, t_bot + 0.08, UV_CURB, UV_CURB)
        # Main battered ashlar stone curtain wall
        add_battered_wall_box(bm, uv_layer, pa, pb, 0.26, wall_h, t_bot, t_top, UV_ASHLAR, UV_WALK)
        # Crisp projecting upper stringcourse ledge (0.02m below walkway top to prevent coplanar z-fighting)
        add_battered_wall_box(bm, uv_layer, pa, pb, wall_h - 0.14, wall_h - 0.02, t_top + 0.14, t_top + 0.16, UV_CURB, UV_CURB)

    # Outer & inner parapet coping walls + crenellated merlons on BOTH sides for full 360° realism
    parapet_t = 0.20
    parapet_h = 0.24
    merlon_h = 0.26
    merlon_w = 0.42
    pitch = 0.72
    for side in (-1.0, 1.0):
        off = side * (t_top * 0.5 - parapet_t * 0.5)
        pa = (x0 + nx * off, y0 + ny * off)
        pb = (x1 + nx * off, y1 + ny * off)
        # Low parapet wall base
        add_battered_wall_box(bm, uv_layer, pa, pb, wall_h, wall_h + parapet_h, parapet_t, parapet_t, UV_ASHLAR, UV_WALK)
        if side < 0:
            # Outer side: crenellated merlons
            n_merlons = max(1, int((seg_len - 0.2) / pitch))
            span_used = (n_merlons - 1) * pitch
            start_s = 0.5 * (seg_len - span_used)
            for m in range(n_merlons):
                s = start_s + m * pitch
                mx0 = max(0.0, s - merlon_w * 0.5)
                mx1 = min(seg_len, s + merlon_w * 0.5)
                if mx1 - mx0 < 0.15:
                    continue
                ma = (x0 + ux * mx0 + nx * off, y0 + uy * mx0 + ny * off)
                mb = (x0 + ux * mx1 + nx * off, y0 + uy * mx1 + ny * off)
                add_battered_wall_box(bm, uv_layer, ma, mb, wall_h + parapet_h, wall_h + parapet_h + merlon_h, parapet_t + 0.02, parapet_t, UV_ASHLAR, UV_WALK)
                if snow_items is not None:
                    snow_items.append(("line", ma, mb, wall_h + parapet_h + merlon_h, parapet_t + 0.04, 0.045))
        else:
            # Inner low rail cap snow
            if snow_items is not None:
                snow_items.append(("line", pa, pb, wall_h + parapet_h, parapet_t + 0.03, 0.035))

    # Central walkway snow strip
    if snow_items is not None and seg_len > 0.6:
        snow_items.append(("line", p0_xy, p1_xy, wall_h, t_top - parapet_t * 2.1, 0.055))


def add_upturned_hip_roof(bm, uv_layer, cx, cy, z_base, w, d, h, tiers=1, snow_items=None):
    """Build crisp multi-tiered upturned cobalt-blue ceramic imperial hip roof with gold ridge caps."""
    for ti in range(tiers):
        scale = 1.0 - ti * 0.24
        rw = w * scale
        rd = d * scale
        rh = h * (0.68 if tiers == 2 and ti == 0 else (0.58 if tiers == 2 else 1.0))
        zb = z_base + ti * (h * 0.56)

        if ti > 0:
            # Crimson intermediate clerestory drum
            add_uv_box(bm, uv_layer, (cx, cy, zb - rh * 0.16), (rw * 0.70, rd * 0.70, rh * 0.40), UV_CRIMSON)

        # Sweeping concave hip roof using 3 vertical rings (eave flared upturned corners -> mid -> ridge)
        hw, hd = rw * 0.5, rd * 0.5
        eave_z = zb
        mid_z = zb + rh * 0.42
        top_z = zb + rh
        ridge_hw = max(0.06, hw - hd * 0.78) if hw >= hd else 0.06
        ridge_hd = max(0.06, hd - hw * 0.78) if hd > hw else 0.06

        def ring_8(rx, ry, z, corner_lift):
            pts = [
                (-rx, -ry, z + corner_lift),
                (0.0, -ry, z),
                (rx, -ry, z + corner_lift),
                (rx, 0.0, z),
                (rx, ry, z + corner_lift),
                (0.0, ry, z),
                (-rx, ry, z + corner_lift),
                (-rx, 0.0, z),
            ]
            return [bm.verts.new((cx + px, cy + py, pz)) for px, py, pz in pts]

        r0 = ring_8(hw, hd, eave_z, rh * 0.16)
        r1 = ring_8(hw * 0.62, hd * 0.62, mid_z, rh * 0.06)
        r2 = ring_8(ridge_hw, ridge_hd, top_z, 0.0)

        for ra, rb in ((r0, r1), (r1, r2)):
            for i in range(8):
                j = (i + 1) % 8
                f = bm.faces.new((ra[i], ra[j], rb[j], rb[i]))
                f.smooth = True
                u0, v0, u1, v1 = UV_COBALT
                for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                    loop[uv_layer].uv = uv

        # Eave soffit underside cap (dark timber) so orbiting below never sees open roof
        c_bot = bm.verts.new((cx, cy, eave_z + 0.02))
        for i in range(0, 8, 2):
            j = (i + 1) % 8
            k = (i + 2) % 8
            f = bm.faces.new((r0[k], r0[j], r0[i], c_bot))
            u0, v0, u1, v1 = UV_TIMBER
            for loop in f.loops:
                loop[uv_layer].uv = ((u0 + u1) * 0.5, (v0 + v1) * 0.5)

        # Gold top ridge beam & end finials
        add_uv_box(bm, uv_layer, (cx, cy, top_z + 0.045), (ridge_hw * 2.15, ridge_hd * 2.15, 0.09), UV_GOLD)
        if ridge_hw > ridge_hd:
            for sx in (-1.0, 1.0):
                add_uv_box(bm, uv_layer, (cx + sx * ridge_hw, cy, top_z + 0.14), (0.10, 0.08, 0.15), UV_GOLD)
        else:
            for sy in (-1.0, 1.0):
                add_uv_box(bm, uv_layer, (cx, cy + sy * ridge_hd, top_z + 0.14), (0.08, 0.10, 0.15), UV_GOLD)

        # Central gold lotus finial on square/tall towers
        if abs(ridge_hw - ridge_hd) < 0.15:
            add_uv_box(bm, uv_layer, (cx, cy, top_z + 0.15), (0.14, 0.14, 0.18), UV_GOLD)
            add_uv_box(bm, uv_layer, (cx, cy, top_z + 0.28), (0.07, 0.07, 0.14), UV_GOLD)

        if snow_items is not None:
            snow_items.append(("roof", (cx, cy), (hw, hd), (ridge_hw, ridge_hd), eave_z, top_z, rh * 0.16))


def add_watchtower(bm, uv_layer, cx, cy, base_w=1.85, stone_h=3.05, tiers=1, snow_items=None):
    """Square battered stone bastion tower topped with crimson timber gallery & cobalt upturned roof."""
    # Charcoal plinth base
    add_uv_box(bm, uv_layer, (cx, cy, 0.16), (base_w + 0.22, base_w + 0.22, 0.32), UV_CURB)
    # Stone shaft
    add_uv_box(bm, uv_layer, (cx, cy, 0.32 + (stone_h - 0.32) * 0.5), (base_w, base_w, stone_h - 0.32), UV_ASHLAR)
    # Projecting upper stone deck cornice
    add_uv_box(bm, uv_layer, (cx, cy, stone_h + 0.08), (base_w + 0.24, base_w + 0.24, 0.16), UV_CURB)
    # Compact crimson watch pavilion
    pav_w = base_w * 0.72
    pav_h = 0.78 if tiers == 1 else 0.92
    add_uv_box(bm, uv_layer, (cx, cy, stone_h + 0.16 + pav_h * 0.5), (pav_w, pav_w, pav_h), UV_CRIMSON)
    # Corner timber pillars
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            add_uv_box(
                bm, uv_layer,
                (cx + sx * pav_w * 0.51, cy + sy * pav_w * 0.51, stone_h + 0.16 + pav_h * 0.5),
                (0.11, 0.11, pav_h + 0.04),
                UV_TIMBER,
            )
    # Upturned cobalt roof (1 or 2 tiers — N corner uses grand 2-tier tower matching Concept B!)
    roof_w = base_w + (0.68 if tiers == 2 else 0.42)
    roof_h = 1.65 if tiers == 2 else 0.95
    add_upturned_hip_roof(
        bm, uv_layer, cx, cy, stone_h + 0.16 + pav_h, roof_w, roof_w, roof_h, tiers=tiers, snow_items=snow_items
    )


def add_flag(bm, uv_layer, x, y, z_base, dir_xy, height=1.35):
    dx, dy = dir_xy
    ln = max(1e-4, math.hypot(dx, dy))
    ux, uy = dx / ln, dy / ln
    # Dark timber flagpole
    add_uv_box(bm, uv_layer, (x, y, z_base + height * 0.5), (0.045, 0.045, height), UV_TIMBER)
    # Gold finial ball
    add_uv_box(bm, uv_layer, (x, y, z_base + height + 0.04), (0.08, 0.08, 0.08), UV_GOLD)
    # Fluttering crimson banner quad
    f_len = 0.72
    f_h = 0.34
    z_top = z_base + height - 0.05
    p0 = bm.verts.new((x, y, z_top))
    p1 = bm.verts.new((x + ux * f_len, y + uy * f_len, z_top - 0.07))
    p2 = bm.verts.new((x + ux * (f_len * 0.88), y + uy * (f_len * 0.88), z_top - f_h - 0.03))
    p3 = bm.verts.new((x, y, z_top - f_h))
    # Double-sided thin flag (two oppositely wound quads offset slightly)
    nx, ny = -uy * 0.012, ux * 0.012
    f1 = bm.faces.new((p0, p1, p2, p3))
    u0, v0, u1, v1 = UV_CRIMSON
    for loop, uv in zip(f1.loops, ((u0, v1), (u1, v1), (u1, v0), (u0, v0))):
        loop[uv_layer].uv = uv
    q0 = bm.verts.new((x + nx, y + ny, z_top))
    q1 = bm.verts.new((x + ux * f_len + nx, y + uy * f_len + ny, z_top - 0.07))
    q2 = bm.verts.new((x + ux * (f_len * 0.88) + nx, y + uy * (f_len * 0.88) + ny, z_top - f_h - 0.03))
    q3 = bm.verts.new((x + nx, y + ny, z_top - f_h))
    f2 = bm.faces.new((q3, q2, q1, q0))
    for loop, uv in zip(f2.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
        loop[uv_layer].uv = uv


def add_arched_gate_pier(bm, uv_layer, cx, cy, span_along_wall, depth_thick, deck_z, arch_w, arch_h, axis="X", snow_items=None):
    """Build a crisp solid ashlar stone arched gate pier with TRUE open vaulted passage along perpendicular axis."""
    # Local frame: u runs along wall, v runs through gate passage
    def wpos(u, v, z):
        if axis == "X":
            return (cx + u, cy + v, z)
        return (cx + v, cy + u, z)

    half_s = span_along_wall * 0.5
    half_d = depth_thick * 0.5
    half_a = arch_w * 0.5
    spring_z = arch_h - half_a * 0.88
    # Left & right solid stone abutments flanking open passage
    wing_w = half_s - half_a
    for side in (-1.0, 1.0):
        uc = side * (half_a + wing_w * 0.5)
        sx, sy = (wing_w, depth_thick) if axis == "X" else (depth_thick, wing_w)
        p = wpos(uc, 0.0, deck_z * 0.5)
        add_uv_box(bm, uv_layer, p, (sx, sy, deck_z), UV_ASHLAR)
        # Charcoal base plinth skirt
        pc = wpos(uc, 0.0, 0.16)
        add_uv_box(bm, uv_layer, pc, (sx + (0.08 if axis == "X" else 0.16), sy + (0.16 if axis == "X" else 0.08), 0.32), UV_CURB)

    # Vaulted arch lintel block above passage (solid top deck + curved dark arch voussoir segments!)
    lintel_h = max(0.35, deck_z - spring_z)
    n_arch = 8
    # Build arch ring from u = -half_a to +half_a
    for i in range(n_arch):
        t0 = math.pi * i / n_arch
        t1 = math.pi * (i + 1) / n_arch
        u_in0, z_in0 = -math.cos(t0) * half_a, spring_z + math.sin(t0) * (arch_h - spring_z)
        u_in1, z_in1 = -math.cos(t1) * half_a, spring_z + math.sin(t1) * (arch_h - spring_z)
        # Outer vertices push up straight to deck_z
        p_f0 = bm.verts.new(wpos(u_in0, -half_d, z_in0))
        p_f1 = bm.verts.new(wpos(u_in1, -half_d, z_in1))
        p_ft1 = bm.verts.new(wpos(u_in1, -half_d, deck_z))
        p_ft0 = bm.verts.new(wpos(u_in0, -half_d, deck_z))
        p_b0 = bm.verts.new(wpos(u_in0, half_d, z_in0))
        p_b1 = bm.verts.new(wpos(u_in1, half_d, z_in1))
        p_bt1 = bm.verts.new(wpos(u_in1, half_d, deck_z))
        p_bt0 = bm.verts.new(wpos(u_in0, half_d, deck_z))
        # Front, Back, Vault underside (dark trim), Top deck
        faces = [
            ((p_f0, p_f1, p_ft1, p_ft0), UV_ASHLAR),
            ((p_b1, p_b0, p_bt0, p_bt1), UV_ASHLAR),
            ((p_f1, p_f0, p_b0, p_b1), UV_CURB),
            ((p_ft0, p_ft1, p_bt1, p_bt0), UV_WALK),
        ]
        for fverts, rect in faces:
            f = bm.faces.new(fverts)
            u0, v0, u1, v1 = rect
            for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                loop[uv_layer].uv = uv

    # Upper cornice trim slab
    csx, csy = (span_along_wall + 0.24, depth_thick + 0.24) if axis == "X" else (depth_thick + 0.24, span_along_wall + 0.24)
    add_uv_box(bm, uv_layer, wpos(0.0, 0.0, deck_z + 0.08), (csx, csy, 0.16), UV_CURB)
    # Crenellated low parapet around gate deck (leaves inner space for Meshy crimson pavilion!)
    par_t = 0.18
    for v_side in (-1.0, 1.0):
        vp = v_side * (half_d + 0.02 - par_t * 0.5)
        n_m = max(3, int(span_along_wall / 0.7))
        for i in range(n_m):
            uu = -half_s + (i + 0.5) * (span_along_wall / n_m)
            msx, msy = (0.38, par_t) if axis == "X" else (par_t, 0.38)
            add_uv_box(bm, uv_layer, wpos(uu, vp, deck_z + 0.29), (msx, msy, 0.26), UV_ASHLAR)
            if snow_items is not None:
                p_a = wpos(uu - 0.19, vp, deck_z + 0.42)[:2] if axis == "X" else wpos(uu, vp - 0.19, deck_z + 0.42)[:2]
                p_b = wpos(uu + 0.19, vp, deck_z + 0.42)[:2] if axis == "X" else wpos(uu, vp + 0.19, deck_z + 0.42)[:2]
                snow_items.append(("line", p_a, p_b, deck_z + 0.42, par_t + 0.03, 0.035))


def build_snow_from_items(snow_items, gate_objs, mat_snow):
    """Build crisp sculpted quad snow overlays on walls/merlons/towers + raycasted snowdrifts onto Meshy gatehouse roofs."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    # 1. Procedural wall parapet, merlon, walkway, and tower roof snow caps
    for item in snow_items:
        if item[0] == "line":
            _, p0, p1, z_base, width, thick = item
            x0, y0 = p0
            x1, y1 = p1
            dx, dy = x1 - x0, y1 - y0
            ln = math.hypot(dx, dy)
            if ln < 0.08:
                continue
            ux, uy = dx / ln, dy / ln
            nx, ny = -uy, ux
            hw = width * 0.5
            n_seg = max(1, int(round(ln / 1.8)))
            for i in range(n_seg):
                a0, a1 = i / n_seg, (i + 1) / n_seg
                sx0, sy0 = x0 + dx * a0, y0 + dy * a0
                sx1, sy1 = x0 + dx * a1, y0 + dy * a1
                v0 = bm.verts.new((sx0 - nx * hw, sy0 - ny * hw, z_base - 0.01))
                v1 = bm.verts.new((sx1 - nx * hw, sy1 - ny * hw, z_base - 0.01))
                v2 = bm.verts.new((sx1 + nx * hw, sy1 + ny * hw, z_base - 0.01))
                v3 = bm.verts.new((sx0 + nx * hw, sy0 + ny * hw, z_base - 0.01))
                v4 = bm.verts.new((sx0 - nx * hw * 0.85, sy0 - ny * hw * 0.85, z_base + thick))
                v5 = bm.verts.new((sx1 - nx * hw * 0.85, sy1 - ny * hw * 0.85, z_base + thick))
                v6 = bm.verts.new((sx1 + nx * hw * 0.85, sy1 + ny * hw * 0.85, z_base + thick))
                v7 = bm.verts.new((sx0 + nx * hw * 0.85, sy0 + ny * hw * 0.85, z_base + thick))
                for fverts in ((v4, v5, v6, v7), (v0, v1, v5, v4), (v2, v3, v7, v6), (v1, v2, v6, v5), (v3, v0, v4, v7)):
                    f = bm.faces.new(fverts)
                    f.smooth = True
                    for loop in f.loops:
                        loop[uv_layer].uv = (loop.vert.co.x * 0.25, loop.vert.co.y * 0.25)
        elif item[0] == "roof":
            _, (cx, cy), (hw, hd), (rhw, rhd), eave_z, top_z, corner_lift = item
            # Lower eave-hugging snow mantle covering outer ~42% of cobalt hip roof (rich cobalt clearly gleaming!)
            mid_frac = 0.42
            off = 0.055
            mhw = hw * (1.0 - mid_frac) + rhw * mid_frac
            mhd = hd * (1.0 - mid_frac) + rhd * mid_frac
            mz = eave_z + (top_z - eave_z) * (mid_frac * 0.90) + off

            def rr(rx, ry, z, cl):
                pts = [
                    (-rx, -ry, z + cl), (0.0, -ry, z),
                    (rx, -ry, z + cl), (rx, 0.0, z),
                    (rx, ry, z + cl), (0.0, ry, z),
                    (-rx, ry, z + cl), (-rx, 0.0, z),
                ]
                return [bm.verts.new((cx + px, cy + py, pz)) for px, py, pz in pts]

            b0 = rr(hw + 0.02, hd + 0.02, eave_z + off * 0.65, corner_lift)
            b1 = rr(mhw, mhd, mz, corner_lift * 0.45)
            for i in range(8):
                j = (i + 1) % 8
                f = bm.faces.new((b0[i], b0[j], b1[j], b1[i]))
                f.smooth = True
                for loop in f.loops:
                    loop[uv_layer].uv = (loop.vert.co.x * 0.35, loop.vert.co.y * 0.35)

    # 2. Raycasted sculpted snow caps onto every Meshy gatehouse roof/parapet
    for gobj in gate_objs:
        bpy.context.view_layer.update()
        mat_inv = gobj.matrix_world.inverted()
        pts = [gobj.matrix_world @ Vector(c) for c in gobj.bound_box]
        x0 = min(p.x for p in pts) - 0.04
        x1 = max(p.x for p in pts) + 0.04
        y0 = min(p.y for p in pts) - 0.04
        y1 = max(p.y for p in pts) + 0.04
        z_min = min(p.z for p in pts)
        z_max = max(p.z for p in pts)
        h = max(z_max - z_min, 0.5)
        nx, ny = 36, 30
        dx, dy = (x1 - x0) / nx, (y1 - y0) / ny
        grid = [[None for _ in range(nx + 1)] for _ in range(ny + 1)]
        for iy in range(ny + 1):
            wy = y0 + iy * dy
            for ix in range(nx + 1):
                wx = x0 + ix * dx
                orig_l = mat_inv @ Vector((wx, wy, z_max + 2.0))
                dir_l = (mat_inv.to_3x3() @ Vector((0, 0, -1))).normalized()
                ok, loc_l, nrm_l, _ = gobj.ray_cast(orig_l, dir_l, distance=h + 4.0)
                if not ok:
                    continue
                loc = gobj.matrix_world @ loc_l
                nrm = (gobj.matrix_world.to_3x3() @ nrm_l).normalized()
                if nrm.z >= 0.58 and loc.z > z_min + h * 0.48:
                    grid[iy][ix] = (loc, nrm)
        tverts = {}
        for iy in range(ny):
            for ix in range(nx):
                cs = [grid[iy][ix], grid[iy][ix + 1], grid[iy + 1][ix + 1], grid[iy + 1][ix]]
                if any(c is None for c in cs):
                    continue
                zs = [c[0].z for c in cs]
                if max(zs) - min(zs) > 0.42:
                    continue
                # Scalloped mask favoring lower eave edges while leaving upper cobalt ridges gleaming
                cx_w = sum(c[0].x for c in cs) * 0.25
                cy_w = sum(c[0].y for c in cs) * 0.25
                cz_w = sum(c[0].z for c in cs) * 0.25
                wave = math.sin(cx_w * 1.9 + cy_w * 1.6) + 0.45 * math.cos(cx_w * 2.8 - cy_w * 2.4)
                if cz_w > z_min + h * 0.80 and wave < 0.35:
                    continue
                if wave < -0.75:
                    continue
                ring = []
                for vx, vy in ((ix, iy), (ix + 1, iy), (ix + 1, iy + 1), (ix, iy + 1)):
                    key = (vx, vy)
                    if key not in tverts:
                        loc, nrm = grid[vy][vx]
                        tverts[key] = bm.verts.new(loc + nrm * 0.048)
                    ring.append(tverts[key])
                f = bm.faces.new(ring)
                f.smooth = True
                for loop in f.loops:
                    loop[uv_layer].uv = (loop.vert.co.x * 0.35, loop.vert.co.y * 0.35)

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.002)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("WallKit4Sided_SnowCore_Mesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("WallKit4Sided_SnowCore", me)
    obj.data.materials.append(mat_snow)
    print(f"Built WallKit4Sided_SnowCore: {mesh_poly_stats(obj)}")
    return obj


def stitch_contact_sheet(paths, cols, rows, cell_w, cell_h, out_path):
    sheet = np.full((rows * cell_h, cols * cell_w, 4), 0.38, dtype=np.float32)
    sheet[..., 3] = 1.0
    for idx, vp in enumerate(paths):
        r, c = idx // cols, idx % cols
        img = bpy.data.images.load(vp)
        px = np.empty(cell_w * cell_h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        px = px.reshape((cell_h, cell_w, 4))
        y_end = (rows - r) * cell_h
        sheet[y_end - cell_h:y_end, c * cell_w:(c + 1) * cell_w, :] = px
        bpy.data.images.remove(img)
    out = bpy.data.images.new(os.path.basename(out_path), width=cols * cell_w, height=rows * cell_h, alpha=True)
    out.pixels.foreach_set(sheet.ravel())
    out.filepath_raw = out_path
    out.file_format = "PNG"
    out.save()
    bpy.data.images.remove(out)
    print(f"Saved QA sheet: {out_path}")


def setup_qa_studio(samples=16):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.exposure = 0.25

    world = bpy.data.worlds.new("QAWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.38, 0.40, 0.44, 1.0)
        bg.inputs["Strength"].default_value = 1.0

    lights = []
    for name, rot_deg, energy in [
        ("QA_Key", (50, 0, -35), 2.8),
        ("QA_Fill", (65, 0, 145), 1.6),
        ("QA_Rim", (42, 0, 15), 1.2),
        ("QA_Top", (10, 0, 0), 1.1),
    ]:
        ld = bpy.data.lights.new(name, type="SUN")
        ld.energy = energy
        lo = bpy.data.objects.new(name, ld)
        lo.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        scene.collection.objects.link(lo)
        lights.append(lo)

    cam_data = bpy.data.cameras.new("QACam")
    cam_data.type = "ORTHO"
    cam_obj = bpy.data.objects.new("QACam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    return cam_obj, lights


def render_qa_sheet(cam_obj, visible_objs, all_objs, views, cell_w, cell_h, cols, rows, out_path, tmp_prefix):
    for o in all_objs:
        o.hide_render = o not in visible_objs
    pts = [o.matrix_world @ Vector(c) for o in visible_objs for c in o.bound_box]
    bmin = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    bmax = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    center = 0.5 * (bmin + bmax)
    span = max(bmax.x - bmin.x, bmax.y - bmin.y, bmax.z - bmin.z)

    scene = bpy.context.scene
    scene.render.resolution_x = cell_w
    scene.render.resolution_y = cell_h
    dist = span * 2.5

    paths = []
    for label, direction_vec, scale_mult in views:
        cam_obj.data.ortho_scale = span * scale_mult
        cam_obj.location = center + direction_vec.normalized() * dist
        aim = center - cam_obj.location
        cam_obj.rotation_euler = aim.to_track_quat("-Z", "Y").to_euler()
        vp = f"{tmp_prefix}_{label}.png"
        scene.render.filepath = vp
        bpy.ops.render.render(write_still=True)
        paths.append(vp)
    stitch_contact_sheet(paths, cols, rows, cell_w, cell_h, out_path)


def join_objects_preserve_materials(objs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    joined.data.name = f"{name}_Mesh"
    return joined


def duplicate_decimate_triangulate(src_obj, new_name, target_tris, parent_empty):
    dup = src_obj.copy()
    dup.data = src_obj.data.copy()
    dup.name = new_name
    dup.data.name = f"{new_name}_Mesh"
    bpy.context.scene.collection.objects.link(dup)

    cur_tris = mesh_poly_stats(dup)["est_tris"]
    if target_tris is not None and cur_tris > target_tris:
        ratio = max(0.06, min(0.99, target_tris / float(cur_tris)))
        mod = dup.modifiers.new("Decimate", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = ratio
        bpy.ops.object.select_all(action="DESELECT")
        dup.select_set(True)
        bpy.context.view_layer.objects.active = dup
        bpy.ops.object.modifier_apply(modifier=mod.name)

    tri = dup.modifiers.new("Triangulate", type="TRIANGULATE")
    tri.quad_method = "SHORTEST_DIAGONAL"
    tri.ngon_method = "BEAUTY"
    bpy.ops.object.select_all(action="DESELECT")
    dup.select_set(True)
    bpy.context.view_layer.objects.active = dup
    bpy.ops.object.modifier_apply(modifier=tri.name)
    dup.data.validate(clean_customdata=False)
    dup.parent = parent_empty
    dup.matrix_parent_inverse = parent_empty.matrix_world.inverted()
    return dup


def main():
    args = parse_cli_args()
    os.makedirs(os.path.dirname(os.path.abspath(args.out_blend)), exist_ok=True)
    os.makedirs(args.qa_dir, exist_ok=True)
    tex_out_dir = os.path.join(args.qa_dir, "generated_textures")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    col_core = ensure_collection("Core")
    col_snow = ensure_collection("SnowCore")

    # 1. Generate wall/roof/wood/flag atlas + snow PBR textures
    a_alb, a_rgh, a_met, a_nrm = generate_wall_atlas_pbr(tex_out_dir)
    mat_wall = build_pbr_material(
        "Mat_WallKit_Secondary_Atlas", a_alb, a_rgh, a_met, a_nrm, normal_strength=0.90, spec_ior=0.45
    )
    s_alb, s_rgh, s_nrm = generate_snow_pbr_maps(tex_out_dir)
    mat_snow = build_pbr_material(
        "Mat_WallKit_Snow", s_alb, s_rgh, None, s_nrm, normal_strength=0.65, spec_ior=0.52
    )

    # 2. Import Hero Meshy SW Thành Môn Gatehouse (keep full mesh; clean ground pivot z=0!)
    sw_gate = import_meshy_fbx(args.sw_fbx, args.sw_tex_dir, "Mat_WallKit_SWGate", "swgate", yaw_deg=0.0)
    sw_pts = [v.co.copy() for v in sw_gate.data.vertices]
    sw_w = max(v.x for v in sw_pts) - min(v.x for v in sw_pts)
    sw_scale = 6.9 / max(sw_w, 1e-4)  # heroic SW gatehouse width ~6.9 m (height ~5.1 m)
    sw_gate.data.transform(Matrix.Scale(sw_scale, 4))
    sw_pts = [v.co.copy() for v in sw_gate.data.vertices]
    sw_cx = 0.5 * (min(v.x for v in sw_pts) + max(v.x for v in sw_pts))
    sw_cy = 0.5 * (min(v.y for v in sw_pts) + max(v.y for v in sw_pts))
    sw_z0 = min(v.z for v in sw_pts)
    sw_gate.data.transform(Matrix.Translation(Vector((-sw_cx, -sw_cy, -sw_z0))))
    sw_gate.location = (0.0, -11.0, 0.0)
    sw_gate.name = "SW_ThanhMon_Gate"
    link_exclusively(sw_gate, col_core)
    print(f"Placed SW_ThanhMon_Gate: {mesh_poly_stats(sw_gate)}")

    # 3. Import Meshy Side Gatehouse & slice off hollow base -> keep crisp crimson pavilion + cobalt roof!
    side_template = import_meshy_fbx(
        args.side_fbx, args.side_tex_dir, "Mat_WallKit_Secondary_SideGate", "sidegate", yaw_deg=0.0
    )
    crop_upper_pavilion(side_template, z_frac_keep=0.50)
    st_pts = [v.co.copy() for v in side_template.data.vertices]
    st_w = max(v.x for v in st_pts) - min(v.x for v in st_pts)
    st_scale = 3.85 / max(st_w, 1e-4)
    side_template.data.transform(Matrix.Scale(st_scale, 4))
    st_pts = [v.co.copy() for v in side_template.data.vertices]
    st_cx = 0.5 * (min(v.x for v in st_pts) + max(v.x for v in st_pts))
    st_cy = 0.5 * (min(v.y for v in st_pts) + max(v.y for v in st_pts))
    st_z0 = min(v.z for v in st_pts)
    side_template.data.transform(Matrix.Translation(Vector((-st_cx, -st_cy, -st_z0))))
    side_template.data.update()

    # Place 3 side gate pavilions atop solid procedural arched stone gate piers:
    # NE Rear (y=+11.0, x=0), NW Harbor (x=-14.0, y=-1.2), SE Meadow (x=+14.0, y=-2.0)
    side_placements = [
        ("NE_Rear_Gate_Pav", (0.0, 11.0, 2.74), 180.0),
        ("NW_Harbor_Gate_Pav", (-14.0, -1.2, 2.74), -90.0),
        ("SE_Meadow_Gate_Pav", (14.0, -2.0, 2.74), 90.0),
    ]
    gate_objs = [sw_gate]
    for idx, (pname, pos, rot_z) in enumerate(side_placements):
        if idx == 0:
            pav = side_template
        else:
            pav = side_template.copy()
            pav.data = side_template.data.copy()
        pav.name = pname
        pav.location = pos
        pav.rotation_euler = (0.0, 0.0, math.radians(rot_z))
        link_exclusively(pav, col_core)
        gate_objs.append(pav)

    # 4. Build Concept B 4-sided crenellated stone curtain wall, piers, watchtowers, water arch & flags
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    snow_items = []

    HW = 14.0  # X half-width (28.0 m total)
    HD = 11.0  # Y half-depth (22.0 m total)
    WALL_H = 2.45

    # Corner watchtowers (W, S, E standard 1-tier; N grand 2-tier matching Concept B!)
    add_watchtower(bm, uv_layer, -HW, -HD, base_w=1.85, stone_h=3.05, tiers=1, snow_items=snow_items)  # W
    add_watchtower(bm, uv_layer, HW, -HD, base_w=1.85, stone_h=3.05, tiers=1, snow_items=snow_items)   # S
    add_watchtower(bm, uv_layer, HW, HD, base_w=1.95, stone_h=3.15, tiers=1, snow_items=snow_items)    # E
    add_watchtower(bm, uv_layer, -HW, HD, base_w=2.15, stone_h=3.35, tiers=2, snow_items=snow_items)   # N (grand!)

    # Intermediate bastion turrets matching Concept B rhythm
    turrets = [
        (-8.6, -HD), (8.6, -HD),    # SW flanking turrets
        (-8.4, HD), (8.4, HD),      # NE flanking turrets
        (-HW, 5.2), (-HW, -5.0),    # NW flanking turrets
        (HW, 4.6), (HW, -6.5),      # SE flanking turrets
    ]
    for tx, ty in turrets:
        add_watchtower(bm, uv_layer, tx, ty, base_w=1.55, stone_h=2.95, tiers=1, snow_items=snow_items)

    # Solid arched stone gate piers for NE, NW, SE gates
    add_arched_gate_pier(bm, uv_layer, 0.0, HD, span_along_wall=4.2, depth_thick=2.4, deck_z=2.70, arch_w=1.75, arch_h=1.95, axis="X", snow_items=snow_items)
    add_arched_gate_pier(bm, uv_layer, -HW, -1.2, span_along_wall=4.2, depth_thick=2.4, deck_z=2.70, arch_w=1.75, arch_h=1.95, axis="Y", snow_items=snow_items)
    add_arched_gate_pier(bm, uv_layer, HW, -2.0, span_along_wall=4.2, depth_thick=2.4, deck_z=2.70, arch_w=1.75, arch_h=1.95, axis="Y", snow_items=snow_items)

    # NW moat water arch near SW corner (allows inner moat canal to flow cleanly under NW wall!)
    add_arched_gate_pier(bm, uv_layer, -HW, -7.8, span_along_wall=2.6, depth_thick=1.32, deck_z=WALL_H, arch_w=1.35, arch_h=1.55, axis="Y", snow_items=snow_items)

    # SW Front wall runs (ordered W -> E so outer normal points -Y / glTF +Z)
    add_wall_segment_with_battlements(bm, uv_layer, (-13.1, -HD), (-9.3, -HD), WALL_H, snow_items=snow_items)
    add_wall_segment_with_battlements(bm, uv_layer, (-7.9, -HD), (-3.1, -HD), WALL_H, snow_items=snow_items)
    add_wall_segment_with_battlements(bm, uv_layer, (3.1, -HD), (7.9, -HD), WALL_H, snow_items=snow_items)
    add_wall_segment_with_battlements(bm, uv_layer, (9.3, -HD), (13.1, -HD), WALL_H, snow_items=snow_items)

    # NE Rear wall runs (ordered E -> W so outer normal points +Y / glTF -Z)
    add_wall_segment_with_battlements(bm, uv_layer, (13.0, HD), (9.1, HD), WALL_H, snow_items=snow_items)
    add_wall_segment_with_battlements(bm, uv_layer, (7.7, HD), (2.0, HD), WALL_H, snow_items=snow_items)
    add_wall_segment_with_battlements(bm, uv_layer, (-2.0, HD), (-7.7, HD), WALL_H, snow_items=snow_items)
    add_wall_segment_with_battlements(bm, uv_layer, (-9.1, HD), (-13.0, HD), WALL_H, snow_items=snow_items)

    # NW Left wall runs (ordered N -> S so outer normal points -X)
    add_wall_segment_with_battlements(bm, uv_layer, (-HW, 10.0), (-HW, 5.9), WALL_H, snow_items=snow_items)
    add_wall_segment_with_battlements(bm, uv_layer, (-HW, 4.5), (-HW, 0.8), WALL_H, snow_items=snow_items)
    add_wall_segment_with_battlements(bm, uv_layer, (-HW, -3.2), (-HW, -4.3), WALL_H, snow_items=snow_items)
    add_wall_segment_with_battlements(bm, uv_layer, (-HW, -5.7), (-HW, -6.5), WALL_H, snow_items=snow_items)
    add_wall_segment_with_battlements(bm, uv_layer, (-HW, -9.1), (-HW, -10.1), WALL_H, snow_items=snow_items)

    # SE Right wall runs (ordered S -> N so outer normal points +X)
    add_wall_segment_with_battlements(bm, uv_layer, (HW, -10.1), (HW, -7.2), WALL_H, snow_items=snow_items)
    add_wall_segment_with_battlements(bm, uv_layer, (HW, -5.8), (HW, -4.0), WALL_H, snow_items=snow_items)
    add_wall_segment_with_battlements(bm, uv_layer, (HW, 0.0), (HW, 3.9), WALL_H, snow_items=snow_items)
    add_wall_segment_with_battlements(bm, uv_layer, (HW, 5.3), (HW, 10.1), WALL_H, snow_items=snow_items)

    # Crimson flags fluttering outward along all 4 curtain walls
    flag_specs = [
        ((-11.2, -HD - 0.35), (1.0, 0.3)), ((-5.5, -HD - 0.35), (1.0, 0.3)),
        ((5.5, -HD - 0.35), (1.0, 0.3)), ((11.2, -HD - 0.35), (1.0, 0.3)),
        ((-5.0, HD + 0.35), (1.0, -0.25)), ((5.0, HD + 0.35), (1.0, -0.25)),
        ((-HW - 0.35, 7.9), (0.3, -1.0)), ((-HW - 0.35, 2.6), (0.3, -1.0)),
        ((HW + 0.35, 7.5), (0.3, 1.0)), ((HW + 0.35, 1.9), (0.3, 1.0)),
    ]
    for (fx, fy), fdir in flag_specs:
        add_flag(bm, uv_layer, fx, fy, WALL_H + 0.22, fdir, height=1.28)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    wall_me = bpy.data.meshes.new("WallKit4Sided_CurtainWall_Mesh")
    bm.to_mesh(wall_me)
    bm.free()
    wall_obj = bpy.data.objects.new("WallKit4Sided_CurtainWall", wall_me)
    wall_obj.data.materials.append(mat_wall)
    link_exclusively(wall_obj, col_core)
    print(f"Built WallKit4Sided_CurtainWall: {mesh_poly_stats(wall_obj)}")

    # 5. Build toggleable snow overlay BEFORE joining core (so raycasts hit gate roofs cleanly!)
    snow_core = build_snow_from_items(snow_items, gate_objs, mat_snow)
    link_exclusively(snow_core, col_snow)

    # Save clean editable quad .blend BEFORE joining/triangulating export LODs!
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(args.out_blend))
    print(f"Saved editable quad .blend: {args.out_blend}")

    # 6. Render QA contact sheets (Cycles CPU)
    cam_obj, qa_lights = setup_qa_studio(samples=args.samples)
    core_objs = [wall_obj] + gate_objs
    all_objs = core_objs + [snow_core]

    views_6 = [
        ("front_sw", Vector((0.0, -1.0, 0.36)), 1.18),
        ("back_ne", Vector((0.0, 1.0, 0.36)), 1.18),
        ("left_nw", Vector((-1.0, 0.0, 0.36)), 1.18),
        ("right_se", Vector((1.0, 0.0, 0.36)), 1.18),
        ("top", Vector((0.0, -0.01, 1.0)), 1.18),
        ("iso_sw", Vector((-0.82, -1.0, 0.68)), 1.38),
    ]
    render_qa_sheet(
        cam_obj, core_objs, all_objs, views_6, 480, 340, 3, 2,
        os.path.join(args.qa_dir, "qa_wall_kit_4sided_snow_off.png"),
        os.path.join(args.qa_dir, "_tmp_off"),
    )

    views_4 = [
        ("iso_sw", Vector((-0.82, -1.0, 0.68)), 1.38),
        ("iso_ne", Vector((0.82, 1.0, 0.68)), 1.38),
        ("front_sw", Vector((0.0, -1.0, 0.32)), 1.18),
        ("top", Vector((0.0, -0.01, 1.0)), 1.18),
    ]
    render_qa_sheet(
        cam_obj, all_objs, all_objs, views_4, 512, 384, 2, 2,
        os.path.join(args.qa_dir, "qa_wall_kit_4sided_winter_full.png"),
        os.path.join(args.qa_dir, "_tmp_win"),
    )

    if args.skip_export:
        print("Skipping GLB export (--skip-export).")
        return

    bpy.data.objects.remove(cam_obj, do_unlink=True)
    for lo in qa_lights:
        bpy.data.objects.remove(lo, do_unlink=True)

    # 7. Join core copies (keeping exact materials/transforms) and build 3 exclusive LOD tiers
    core_export_src = []
    for o in core_objs:
        c = o.copy()
        c.data = o.data.copy()
        bpy.context.scene.collection.objects.link(c)
        c.data.transform(o.matrix_world.copy())
        c.matrix_world = Matrix.Identity(4)
        core_export_src.append(c)
    joined_core = join_objects_preserve_materials(core_export_src, "WallKit4Sided_CoreSrc")

    # Also bake snow world transform
    snow_src = snow_core.copy()
    snow_src.data = snow_core.data.copy()
    bpy.context.scene.collection.objects.link(snow_src)
    snow_src.data.transform(snow_core.matrix_world.copy())
    snow_src.matrix_world = Matrix.Identity(4)

    lod_specs = [
        ("LOD0_High", {"core": 34000, "snow": 4500}),
        ("LOD1_Medium", {"core": 16000, "snow": 2200}),
        ("LOD2_Low", {"core": 6200, "snow": 900}),
    ]
    export_objs = []
    for lod_name, budgets in lod_specs:
        empty = bpy.data.objects.new(lod_name, None)
        bpy.context.scene.collection.objects.link(empty)
        export_objs.append(empty)
        c_lod = duplicate_decimate_triangulate(joined_core, f"{lod_name}_Core", budgets["core"], empty)
        sc_lod = duplicate_decimate_triangulate(snow_src, f"{lod_name}_SnowCore", budgets["snow"], empty)
        t_c = mesh_poly_stats(c_lod)["est_tris"]
        t_s = mesh_poly_stats(sc_lod)["est_tris"]
        print(f"LOD {lod_name}: total={t_c + t_s} tris (Core={t_c}, SnowCore={t_s})")
        export_objs.extend([c_lod, sc_lod])

    for o in all_objs + [joined_core, snow_src]:
        bpy.data.objects.remove(o, do_unlink=True)

    bpy.ops.object.select_all(action="DESELECT")
    for o in export_objs:
        o.select_set(True)

    os.makedirs(os.path.dirname(os.path.abspath(args.out_glb)), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(args.out_glb),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_lights=False,
        export_cameras=False,
    )
    print(f"Exported raw 3-LOD GLB: {args.out_glb}")


if __name__ == "__main__":
    main()
